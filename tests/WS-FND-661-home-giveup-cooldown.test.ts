/**
 * WS-FND-661 · stuckfix 车道(F3,M2):家点(REST / CRAFT 的目标)走不到而放弃后进冷却,不再每 5 秒原地重选。
 *
 * ## 口径
 * ```text
 *   修前:家点没有 refId,放弃后不进回避环;放弃的下一次决策又把同一个家点设成目标 ⇒ 居民在闭合屋 / 凹口里
 *         每 ~5 秒放弃一次、原地循环,REST 永远在「走」而不是「歇」,体力一辈子回不来(stuck 车道 M2)。
 *   修后:`actRest` / `actCraft` 在 `approach` 返回 GAVE_UP 时置冷却(`NPC_HOME_COOL_MS`):
 *         · REST 冷却期不再往家走,走 `actRest` 既有的「无目标原地恢复」分支 ⇒ 体力回上来;
 *         · CRAFT 冷却期不可用(`canCraft = false`)⇒ 换去巡逻,**不会**变成「不在家点就合成」;
 *         · 冷却到期后可以再选(同一个字段由 REST 与 CRAFT 共用,到期重试用 CRAFT 钉)。
 *   家点放弃不写回避环(回避环只装有 refId 的目标):`maxAvoid` 恒 0。
 *   夹具:7×7 闭合屋(家点在环心),居民出生在环外东侧贴墙一格;两个哨兵玩家让居民全程近处模式、又不进社交距离。
 * ```
 *
 * 运行:`node tests/WS-FND-661-home-giveup-cooldown.test.ts`(Node 24 直接跑 .ts;树里没有 tsx 时用 NODE_OPTIONS 带上 tsx loader)
 */
import { createHash } from 'node:crypto';

import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { ItemStack, LivingWorldStore, NpcRow, NpcStage } from '../server/src/npc/livingworld_types.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import * as NS from '../server/src/npc/npc_sim.ts';
import type { NpcRecipe, NpcWorldPort } from '../server/src/npc/npc_sim.ts';

/* ═════════════════════ 假世界(同 WS-FND-622 口径,精简;套件自包含,不 import 别的测试) ═════════════════════ */

const ROOM = 'room_sf';

/** 起始 nowMs 远离 0:不让「nowMs - 常数」类的下溢 / 恒真漏过去。 */
const T0 = 1_000_000;

/** 镇子放在 (150,150):离所有场景 ≥ 90 格,居民永远不在镇内(`restSite` 在镇内返回 null,会让休息判据空转)。 */
const TOWN = { x: 150, y: 150, r: 10 };

const FOOD: Readonly<Record<number, number>> = { 121: 0.35, 123: 0.2, 602: 0.6 };

/** 只有 `plank` 能用 `KIT_CRAFT` 合成:合成可用、原料不可食用(不引入进食行为)。 */
const RECIPES: readonly NpcRecipe[] = [
  { recipeId: 'bread', inputs: [{ itemId: 123, count: 2 }, { itemId: 121, count: 1 }], outputs: [{ itemId: 602, count: 1 }], classId: 'ALCHEMIST' },
  { recipeId: 'plank', inputs: [{ itemId: 101, count: 2 }], outputs: [{ itemId: 301, count: 1 }], classId: 'BLACKSMITH' },
];

const KIT_CRAFT: readonly ItemStack[] = [{ itemId: 101, count: 40 }];

interface Pt { x: number; y: number }

interface PlayerSpec { id: string; x: number; y: number }

type Walls = (x: number, y: number) => boolean;

interface WorldOpts {
  walls?: Walls;
  /** 每拍现问;参数是第几拍(从 0 起)。注意内核每 `NPC_LOD_RECHECK_TICKS` 拍才刷新一次玩家快照。 */
  players?: (tick: number) => PlayerSpec[];
}

/**
 * 以格 (cx,cy) 为心、半宽 h 的空心方环:外缘 (2h+1) 格见方、内部全空 ⇒ 闭合屋。
 * h = 3 时外缘 47..53,心 (50.5,50.5) 离外缘 3.5 格 > 社交 2.5 / 休息 1.2 / 合成 1.5 的抵达半径,居民永远到不了心;
 * 环的外侧是凸的,贴墙时总有一个垂直侧移成立 ⇒ 基线上是「每拍都 MOVED」的活锁,不是 STUCK。
 * h = 1 时是围住单格的 8 个邻格:居民在格里朝角落走,会撞上「五个候选全堵」的真 STUCK。
 */
const ring = (cx: number, cy: number, h: number): Walls => (x, y) => Math.max(Math.abs(x - cx), Math.abs(y - cy)) === h;

function mkWorld(o: WorldOpts) {
  const w = { tick: 0, port: undefined as unknown as NpcWorldPort };
  const port: NpcWorldPort = {
    mapSize: () => 200,
    townCenter: () => ({ x: TOWN.x, y: TOWN.y }),
    townRadius: () => TOWN.r,
    players: () => (o.players === undefined ? [] : o.players(w.tick)),
    blocked: (x, y) => o.walls !== undefined && o.walls(x, y),
    nearestResource: () => null,
    harvest: () => null,
    nearestMob: () => null,
    hunt: () => ({ won: false, drops: [], xp: 0, hpLossRatio: 0 }),
    recipes: () => RECIPES,
    foodValue: (id) => FOOD[id] ?? 0,
  };
  w.port = port;
  return w;
}

/**
 * 休息歇好的体力线:REST 分数 (1-e)·1.2 - 0.25 在 e≈0.667 以上就压不过巡逻 0.3(含当前行为的滞回 0.15),
 * 所以一位一直在歇的居民体力最高只到 ≈0.69,够不到 0.9;取 0.6 = 「从 0.15 真的歇上来了」。
 */
const RESTED = 0.6;

const ID = 'npc_t00';

/** 家点(格坐标);居民站位 = 格心 (50.5,50.5)。 */
const HOME: Pt = { x: 50, y: 50 };

/** 闭合屋:心 (50,50)、半宽 3 的空心方环;家点在环心,居民出生在环外东侧贴墙一格。 */
const SEAL = ring(50, 50, 3);

const START: Pt = { x: 54.5, y: 50.5 };

const HOME_CENTER: Pt = { x: 50.5, y: 50.5 };

/** 玩家站在闭合屋的心里:永远够不着。 */
const IN_RING: PlayerSpec = { id: 'pIn', x: 50.5, y: 50.5 };

/** 围住单格 (54,54) 的 8 个邻格;居民站在格心,玩家在西北方,朝角落走会撞上五个候选全堵。 */
const BOX = ring(54, 54, 1);

const BOX_START: Pt = { x: 54.5, y: 54.5 };

const BOX_PLAYER: PlayerSpec = { id: 'pNW', x: 46.5, y: 46.5 };

/** 两个「哨兵」玩家:离家北 / 南 39 格,离居民巡逻圈(家半径 14)任一点都在 25~41 格 ⇒ 全程近处模式、又从不进社交距离 24。 */
const SENT = (): PlayerSpec[] => [{ id: 'sN', x: 50.5, y: 11.5 }, { id: 'sS', x: 50.5, y: 89.5 }];

function patchRow(store: LivingWorldStore, id: string, f: (r: NpcRow) => NpcRow): void {
  const r = store.getNpc(id);
  if (r === null) throw new Error(`测试脚手架:找不到 ${id}`);
  store.upsertNpc(f(r));
}

function setBrain(store: LivingWorldStore, id: string, patch: Record<string, unknown>): void {
  patchRow(store, id, (r) => ({ ...r, state: { ...r.state, brain: { ...(r.state.brain as Record<string, unknown>), ...patch } } }));
}

interface Spec {
  stage: NpcStage;
  /** `createNpcSim` 的第三参;不给 ⇒ 根本不传(原居民口径)。 */
  opts?: { leashAll?: boolean } | undefined;
  start: Pt;
  brain?: Record<string, unknown>;
  kit?: readonly ItemStack[];
  world: WorldOpts;
  ticks: number;
  /** 在第几拍开头对同一房间重新 `load` 一次(重启 / 换房回来)。 */
  reloadAt?: number;
}

/** 同步跑完整段(一位居民):逐拍记录行为 / 体力 / 社交需求 / 位置 / 回避环规模,以及位置 + 行为的哈希与内核状态哈希。 */
function run(o: Spec) {
  const store = createMemoryLivingWorldStore();
  const defs: NpcDef[] = [{ id: ID, name: '测试者', home: HOME, lines: ['甲', '乙', '丙'] }];
  NS.seedNpcsFromDefs(store, defs, ROOM, mulberry32(12), () => o.kit ?? []);
  patchRow(store, ID, (r) => ({ ...r, stage: o.stage, classes: { SWORDSMAN: 9000 } }));
  setBrain(store, ID, { x: o.start.x, y: o.start.y, ...o.brain });
  const w = mkWorld(o.world);
  const sim = o.opts === undefined ? NS.createNpcSim(store, w.port) : NS.createNpcSim(store, w.port, o.opts);
  sim.load(ROOM, T0);
  const rng = mulberry32(14);
  const h = createHash('sha256');
  const beh: string[] = [];
  const energy: number[] = [];
  const social: number[] = [];
  const px: number[] = [];
  const py: number[] = [];
  const avoid: number[] = [];
  let t = T0;
  for (let i = 0; i < o.ticks; i++) {
    t += NS.NPC_TICK_MS;
    w.tick = i;
    if (o.reloadAt === i) sim.load(ROOM, t);
    sim.tick(t, rng);
    const v = sim.agentViews()[0]!;
    beh.push(v.behavior);
    energy.push(v.needs.energy);
    social.push(v.needs.socialNeed);
    px.push(v.x);
    py.push(v.y);
    avoid.push(sim.internalSizes().maxAvoid);
    h.update(`${i}|${v.x}|${v.y}|${v.behavior};`);
  }
  return {
    beh, energy, social, px, py, avoid,
    maxAvoid: Math.max(...avoid),
    crafts: sim.stats().crafts,
    posHash: h.digest('hex').slice(0, 16),
    stateHash: sim.stateHash(),
  };
}

interface Kernel {
  name: string;
  stage: NpcStage;
  opts: { leashAll?: boolean } | undefined;
}

/** 两条内核:原居民(ADULT,不传第三参)与孩子(CHILD + `{ leashAll: true }`,同 `npc_live.ts` 的 kidSim)。 */
const KERNELS: readonly Kernel[] = [
  { name: '原居民内核', stage: 'ADULT', opts: undefined },
  { name: '孩子内核', stage: 'CHILD', opts: { leashAll: true } },
];

/** 行为 `id` 的每一段(连续出现)的起始拍号。 */
const runStarts = (beh: readonly string[], id: string): number[] => beh.flatMap((b, i) => (b === id && (i === 0 || beh[i - 1] !== id) ? [i] : []));

const share = (beh: readonly string[], id: string): number => beh.filter((b) => b === id).length / beh.length;

/** 行为 `id` 第一段结束到第二段开始之间隔了多少拍;不足两段 ⇒ null。 */
const gapBetweenRuns = (beh: readonly string[], id: string): number | null => {
  const s = runStarts(beh, id);
  if (s.length < 2) return null;
  let end = s[0]!;
  while (end < beh.length && beh[end] === id) end++;
  return s[1]! - end;
};

/**
 * 第一次进回避环那一拍,到之后第二段 `id` 起始拍的间隔;没有回避 / 不足两段 ⇒ null。
 * 必须从「放弃那一拍」起算而不是从上一段结束起算:放弃后行为要等下一次决策(最短停留 4 秒)才切走,
 * 从段尾起算会把这段滞后算进回避期,量出来的间隔偏短。
 */
const gapFromFirstAvoid = (r: { beh: readonly string[]; avoid: readonly number[] }, id: string): number | null => {
  const a = r.avoid.findIndex((v) => v >= 1);
  if (a < 0) return null;
  const s = runStarts(r.beh, id).find((i) => i > a);
  return s === undefined ? null : s - a;
};

const distTo = (r: { px: number[]; py: number[] }, p: Pt): number[] => r.px.map((x, i) => Math.hypot(x - p.x, r.py[i]! - p.y));

const minOf = (a: readonly number[]): number => a.reduce((m, v) => Math.min(m, v), Infinity);

/** 家点放弃冷却的时长:基线没有这个导出 ⇒ NaN(判据在基线上红在「导出存在」那一条,而不是整个文件加载失败)。 */
const HOME_COOL_MS: number = ((NS as unknown as Record<string, unknown>)['NPC_HOME_COOL_MS'] as number | undefined) ?? NaN;

const TICKS_R = 1200;
const TICKS_C = 1600;
const COOL_TICKS = HOME_COOL_MS / NS.NPC_TICK_MS;
const REST_BRAIN = { hp: 1, hunger: 0, energy: 0.15, social: 0 };
const CRAFT_BRAIN = { hp: 1, hunger: 0, energy: 1, social: 0 };

/** 连续「一格都没动」的最长拍数。 */
const longestStill = (r: { px: number[]; py: number[] }): number => {
  let best = 0;
  let cur = 0;
  for (let i = 1; i < r.px.length; i++) {
    if (r.px[i] === r.px[i - 1] && r.py[i] === r.py[i - 1]) {
      cur++;
      best = Math.max(best, cur);
    } else {
      cur = 0;
    }
  }
  return best;
};

test('导出 NPC_HOME_COOL_MS:正有限数,与回避环有效期同量级', () => {
  ok(Number.isFinite(HOME_COOL_MS) && HOME_COOL_MS > 0, `NPC_HOME_COOL_MS = ${HOME_COOL_MS}:没有导出或不是正有限数`);
  ok(
    HOME_COOL_MS >= NS.NPC_AVOID_TTL_MS / 2 && HOME_COOL_MS <= NS.NPC_AVOID_TTL_MS * 2,
    `NPC_HOME_COOL_MS = ${HOME_COOL_MS} 不在 NPC_AVOID_TTL_MS(${NS.NPC_AVOID_TTL_MS})的 0.5~2 倍内`,
  );
});

for (const k of KERNELS) {
  const rest = run({ stage: k.stage, opts: k.opts, start: START, brain: REST_BRAIN, world: { walls: SEAL, players: SENT }, ticks: TICKS_R });

  test(`${k.name}·REST 家点闭合:前置 —— 居民想歇、朝家走过、进不了休息半径 1.2`, () => {
    ok(rest.beh.slice(0, 4).every((b) => b === 'REST'), `前置:开头不是 REST:${rest.beh.slice(0, 4).join(',')}`);
    const d = minOf(distTo(rest, HOME_CENTER));
    ok(d < 3.95, `前置:居民没朝家走,最近 ${d.toFixed(2)}(出生离家 4.00)`);
    ok(d > 1.2, `前置:墙圈没挡住人,最近 ${d.toFixed(2)} ≤ 1.2`);
  });

  test(`${k.name}·REST 家点闭合:★ 放弃后原地歇,体力回到 RESTED(0.6)以上`, () => {
    const e = Math.max(...rest.energy);
    ok(e >= RESTED, `体力最高只到 ${e.toFixed(3)}(修前约 0.15 起一路下降:REST 永远在走、从不歇)`);
  });

  test(`${k.name}·REST 家点闭合:★ 放弃后有一段连续不动 ≥ 100 拍(原地歇,不是反复往家走)`, () => {
    const s = longestStill(rest);
    ok(s >= 100, `最长连续不动 ${s} 拍 < 100`);
  });

  test(`${k.name}·REST 家点闭合:家点放弃不写回避环(回避环只装有 refId 的目标)`, () => {
    eq(rest.maxAvoid, 0, '回避环最大规模');
  });
}

/* ── CRAFT:只有原居民会合成(孩子 `canCraft` 恒假) ── */
const craft = run({
  stage: 'ADULT', opts: undefined, start: START, brain: CRAFT_BRAIN, kit: KIT_CRAFT,
  world: { walls: SEAL, players: SENT }, ticks: TICKS_C,
});

test('原居民内核·CRAFT 家点闭合:前置 —— 一开始就想合成、朝家走过、进不了合成半径 1.5', () => {
  ok(runStarts(craft.beh, 'CRAFT')[0] !== undefined && runStarts(craft.beh, 'CRAFT')[0]! <= 8, `前置:CRAFT 首段起于 ${runStarts(craft.beh, 'CRAFT')[0]}`);
  const d = minOf(distTo(craft, HOME_CENTER));
  ok(d < 3.95, `前置:居民没朝家走,最近 ${d.toFixed(2)}`);
  ok(d > 1.5, `前置:墙圈没挡住人,最近 ${d.toFixed(2)} ≤ 1.5`);
});

test('原居民内核·CRAFT 家点闭合:★ 冷却期不越过「走到家点才合成」的旧语义(合成数恒 0)', () => {
  eq(craft.crafts, 0, '合成次数');
});

test('原居民内核·CRAFT 家点闭合:★ 放弃后换去巡逻,CRAFT 占比 < 0.35', () => {
  const s = share(craft.beh, 'CRAFT');
  ok(s < 0.35, `CRAFT 占比 ${s.toFixed(3)}(修前约 1.0:放弃后下一拍又选同一个家点)`);
});

test('原居民内核·CRAFT 家点闭合:★ 冷却期内不再选,到期后可以再选', () => {
  const g = gapBetweenRuns(craft.beh, 'CRAFT');
  ok(g !== null, `${TICKS_C} 拍里只有 ${runStarts(craft.beh, 'CRAFT').length} 段 CRAFT(到期后应当再试)`);
  ok(g! >= COOL_TICKS - 8, `两段 CRAFT 相隔 ${g} 拍 < 冷却 ${COOL_TICKS} 拍:冷却期内又选了家点`);
  ok(g! <= COOL_TICKS + 160, `两段 CRAFT 相隔 ${g} 拍 > ${COOL_TICKS + 160}:到期后迟迟不再试`);
});

test('原居民内核·CRAFT 家点闭合:家点放弃不写回避环', () => {
  eq(craft.maxAvoid, 0, '回避环最大规模');
});

report('WS-FND-661-home-giveup-cooldown');

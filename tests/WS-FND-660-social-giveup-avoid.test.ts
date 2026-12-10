/**
 * WS-FND-660 · stuckfix 车道(F2,M3):够不着的玩家放弃后进回避环,SOCIAL 不再贴墙活锁。
 *
 * ## 口径
 * ```text
 *   修前:居民追一个够不着的玩家(玩家在闭合屋里 / 隔墙):贴墙侧移每拍都 MOVED(stuckTicks 恒 0),
 *         `social` 又只在抵达时下降 ⇒ SOCIAL 永远是最高分,居民一辈子贴着墙转圈(stuck 车道 M3)。
 *   修后:`actSocial` 与 `approach` 同口径放弃(堵死 8 拍 / 沿墙打转 40 拍不更近),放弃时把玩家 id 记进回避环(`NPC_AVOID_TTL_MS`),
 *         `think` 选社交对象时跳过回避环里的玩家 ⇒ 这一分钟内换行为,到期后才会再试。
 *   两条放弃路径各钉一条:7×7 闭合屋(贴墙侧移,靠 stall 放弃)、围住单格的 8 面墙(五个候选全堵,靠 STUCK 放弃)。
 *   原居民内核(ADULT、不传第三参)与孩子内核(CHILD + { leashAll: true },同 `npc_live.ts` 的 kidSim)都跑。
 * ```
 *
 * 运行:`node tests/WS-FND-660-social-giveup-avoid.test.ts`(Node 24 直接跑 .ts;树里没有 tsx 时用 NODE_OPTIONS 带上 tsx loader)
 */
import { createHash } from 'node:crypto';

import { mulberry32, ok, report, test } from '../shared/testing/harness.ts';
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

const TICKS = 2400;
const TTL_TICKS = NS.NPC_AVOID_TTL_MS / NS.NPC_TICK_MS;
/** 很孤独、不饿、精力满:SOCIAL 是唯一高于巡逻的行为。 */
const BRAIN = { hp: 1, hunger: 0, energy: 1, social: 0.9 };

for (const k of KERNELS) {
  const sealed = run({ stage: k.stage, opts: k.opts, start: START, brain: BRAIN, world: { walls: SEAL, players: () => [IN_RING] }, ticks: TICKS });
  const box = run({ stage: k.stage, opts: k.opts, start: BOX_START, brain: BRAIN, world: { walls: BOX, players: () => [BOX_PLAYER] }, ticks: TICKS });

  test(`${k.name}·闭合屋:前置 —— 居民追过玩家、始终进不了抵达半径 2.5`, () => {
    ok(runStarts(sealed.beh, 'SOCIAL').length >= 1, '前置:居民没进 SOCIAL,夹具空转');
    const d = minOf(distTo(sealed, IN_RING));
    ok(d > 2.5, `前置:墙圈没挡住人,最近 ${d.toFixed(2)} ≤ 2.5`);
  });

  test(`${k.name}·闭合屋:★ 贴墙活锁被掐断 —— SOCIAL 占比 < 0.35`, () => {
    const s = share(sealed.beh, 'SOCIAL');
    ok(s < 0.35, `SOCIAL 占比 ${s.toFixed(3)}(修前约 1.0:一辈子贴墙转圈)`);
  });

  test(`${k.name}·闭合屋:★ 放弃时玩家进了回避环(有界)`, () => {
    ok(sealed.maxAvoid >= 1, `回避环最大规模 ${sealed.maxAvoid}:放弃时没记玩家`);
    ok(sealed.maxAvoid <= NS.NPC_AVOID_CAP, `回避环最大规模 ${sealed.maxAvoid} > 容量 ${NS.NPC_AVOID_CAP}`);
  });

  test(`${k.name}·闭合屋:★ 回避期内不再选同一玩家,到期后可以再选`, () => {
    const g = gapFromFirstAvoid(sealed, 'SOCIAL');
    ok(g !== null, `${TICKS} 拍里只有 ${runStarts(sealed.beh, 'SOCIAL').length} 段 SOCIAL:放弃后没有再试(到期后应当再试)`);
    ok(g! >= TTL_TICKS, `放弃后 ${g} 拍就再选了同一玩家 < 回避期 ${TTL_TICKS} 拍`);
    ok(g! <= TTL_TICKS + 160, `放弃后 ${g} 拍才再试 > ${TTL_TICKS + 160}:到期后迟迟不再试`);
  });

  test(`${k.name}·围单格:前置 —— 居民关在单格里追过玩家、没出过格`, () => {
    ok(runStarts(box.beh, 'SOCIAL').length >= 1, '前置:居民没进 SOCIAL,夹具空转');
    const out = box.px.some((x, i) => Math.floor(x) !== 54 || Math.floor(box.py[i]!) !== 54);
    ok(!out, '前置:居民走出了围住的单格');
  });

  test(`${k.name}·围单格:★ 五个候选全堵(STUCK)放弃后也记回避环,SOCIAL 占比 < 0.5`, () => {
    ok(box.maxAvoid >= 1, `回避环最大规模 ${box.maxAvoid}:STUCK 放弃时没记玩家`);
    const s = share(box.beh, 'SOCIAL');
    ok(s < 0.5, `SOCIAL 占比 ${s.toFixed(3)}(修前约 1.0:放弃后下一次决策又选同一玩家)`);
    const g = gapFromFirstAvoid(box, 'SOCIAL');
    ok(g !== null && g >= TTL_TICKS, `放弃后 ${g} 拍就再选了同一玩家 < 回避期 ${TTL_TICKS} 拍`);
  });
}

report('WS-FND-660-social-giveup-avoid');

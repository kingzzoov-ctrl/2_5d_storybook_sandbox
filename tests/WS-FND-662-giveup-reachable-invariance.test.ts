/**
 * WS-FND-662 · stuckfix 车道(F2 + F3 的「不误伤」一侧):可达场景下没有放弃事件,轨迹与基线 `fe1f07b` 逐位相同。
 *
 * ## 口径
 * ```text
 *   F2 / F3 只在「放弃事件」之后改轨迹:够得着的玩家、走得到的家点,抵达前没有放弃 ⇒ 不进任何新分支。
 *   本文件钉这一侧,没有它,「放弃条件放得太宽」(例如玩家踱步就被判成追不上)的改坏会漏过去。
 *   每个场景两层判据:
 *     · 语义:抵达了、社交 / 休息 / 合成真的发生了、回避环为空;
 *     · 轨迹:`位置哈希/内核状态哈希` 等于基线实测的字面量(基线与树都绿;字面量取自在 `fe1f07b` 上跑出的值)。
 *   场景:可达玩家站定 / 来回踱步(慢于居民步速)/ 快踱步(玩家一秒跳 1.2 格,居民连续 4 拍没更近)/ 聊到一半玩家跳到 22 格外(居民连追 ~67 拍,只测原居民:孩子被家点拴绳拴住追不出绳)、
 *   REST 家点可达、CRAFT 家点可达(只有原居民合成)。
 *   后两个场景是变异存活者补的牙:场景里最长追击只有 ~12 拍时,「stall 阈值收紧到 3」「抵达时不重置 stall」「stall 永不重置」都量不出来。
 *   原居民内核(ADULT、不传第三参)与孩子内核(CHILD + { leashAll: true })都跑。
 * ```
 *
 * 运行:`node tests/WS-FND-662-giveup-reachable-invariance.test.ts`(Node 24 直接跑 .ts;树里没有 tsx 时用 NODE_OPTIONS 带上 tsx loader)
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

const TICKS = 1600;

/** `位置哈希/内核状态哈希`,取自基线 `fe1f07b` 的实测;键 = `内核名:场景名`。 */
const GOLD: Record<string, string> = {
  '原居民内核:open': 'c75b51944e2904b0/69451f09',
  '原居民内核:pace': '927b54d6fc0cd307/a4edb070',
  '原居民内核:rest': '825cfc1f5aa22473/21a3f55f',
  '孩子内核:open': 'ccc97fed9ab85d5e/1affaacc',
  '孩子内核:pace': 'a1cde9cf86ff7e1f/83755b17',
  '孩子内核:rest': '6631f5c969c2281a/539dea1a',
  '原居民内核:craft': 'b2a4f654d243086c/62c87c42',
  '原居民内核:pace2': 'e4481a8b8bf188fc/0dfb829d',
  '孩子内核:pace2': '828620f32c610715/0416f23d',
  '原居民内核:leave': '38a98211d44c6b13/8aa03f91',
};

const SOCIAL_BRAIN = { hp: 1, hunger: 0, energy: 1, social: 0.9 };
const REST_BRAIN = { hp: 1, hunger: 0, energy: 0.15, social: 0 };
const CRAFT_BRAIN = { hp: 1, hunger: 0, energy: 1, social: 0 };

const OPEN_PLAYER: PlayerSpec = { id: 'pOpen', x: 56.5, y: 50.5 };

/** 玩家在 x ∈ [56.5, 61.5] 之间来回踱步,每拍 0.05 格(居民步速 0.3 格 / 拍):永远追得上;61.5 仍在孩子的家点拴绳(12 格)之内。 */
const PACE_SPAN = 5;
const PACE_V = 0.05;
const paceOf = (v: number) => (tick: number): PlayerSpec[] => {
  const m = (tick * v) % (2 * PACE_SPAN);
  return [{ id: 'pPace', x: 56.5 + (m <= PACE_SPAN ? m : 2 * PACE_SPAN - m), y: 50.5 }];
};
const pace = paceOf(PACE_V);

/**
 * 快踱步:每拍 0.15 格(仍慢于居民 0.3)。内核每 `NPC_LOD_RECHECK_TICKS`(8)拍才刷新一次玩家快照 ⇒ 玩家一秒跳 1.2 格,
 * 居民在跳变那拍起连续 4 拍「离玩家没比之前最近更近 0.25」(跳变后 +0.9 / +0.6 / +0.3 / 0,第 5 拍才重新更近),
 * 但仍追得上:放弃阈值若被收紧到 4 拍以内会把这位玩家误判成够不着。
 */
const PACE2_V = 0.15;
const pace2 = paceOf(PACE2_V);

/** 聊到一半玩家一步跳到 22 格外(仍在社交距离 24 内):居民连追 (22-2.5)/0.3 ≈ 65 拍,中途一次都不能放弃。 */
const LEAVE_AT = 40;
const LEAVE_FROM_X = 56.5;
const LEAVE_TO_X = 76.5;
const leaver = (tick: number): PlayerSpec[] => [{ id: 'pLeave', x: tick < LEAVE_AT ? LEAVE_FROM_X : LEAVE_TO_X, y: 50.5 }];

const pin = (key: string, r: { posHash: string; stateHash: string }): void => {
  const got = `${r.posHash}/${r.stateHash}`;
  ok(GOLD[key] !== undefined, `${key}:没有基线哈希字面量(本次实测 ${got})`);
  ok(got === GOLD[key], `${key}:位置哈希/状态哈希 ${got} ≠ 基线 ${GOLD[key]}`);
};

for (const k of KERNELS) {
  const open = run({ stage: k.stage, opts: k.opts, start: HOME_CENTER, brain: SOCIAL_BRAIN, world: { players: () => [OPEN_PLAYER] }, ticks: TICKS });
  const pacing = run({ stage: k.stage, opts: k.opts, start: HOME_CENTER, brain: SOCIAL_BRAIN, world: { players: pace }, ticks: TICKS });
  const rest = run({ stage: k.stage, opts: k.opts, start: START, brain: REST_BRAIN, world: { players: SENT }, ticks: TICKS });
  const pacing2 = run({ stage: k.stage, opts: k.opts, start: HOME_CENTER, brain: SOCIAL_BRAIN, world: { players: pace2 }, ticks: TICKS });

  test(`${k.name}·可达玩家站定:正常抵达、社交需求降下来、回避环为空`, () => {
    ok(runStarts(open.beh, 'SOCIAL').length >= 1, '前置:居民没进 SOCIAL,夹具空转');
    ok(minOf(distTo(open, OPEN_PLAYER)) <= 2.5 + 1e-6, `最近 ${minOf(distTo(open, OPEN_PLAYER)).toFixed(3)} > 抵达半径 2.5`);
    ok(minOf(open.social) < 0.2, `社交需求最低只到 ${minOf(open.social).toFixed(3)}:没聊成`);
    eq(open.maxAvoid, 0, '回避环最大规模');
  });

  test(`${k.name}·可达玩家站定:轨迹逐位等于基线`, () => pin(`${k.name}:open`, open));

  test(`${k.name}·可达玩家踱步(慢于居民):照样追上、聊成、不放弃`, () => {
    ok(runStarts(pacing.beh, 'SOCIAL').length >= 1, '前置:居民没进 SOCIAL,夹具空转');
    ok(minOf(distTo({ px: pacing.px, py: pacing.py }, { x: 56.5, y: 50.5 })) <= 6.2, '前置:居民没追到玩家活动区');
    ok(minOf(pacing.social) < 0.2, `社交需求最低只到 ${minOf(pacing.social).toFixed(3)}:没聊成(踱步被误判成追不上?)`);
    eq(pacing.maxAvoid, 0, '回避环最大规模');
  });

  test(`${k.name}·可达玩家踱步:轨迹逐位等于基线`, () => pin(`${k.name}:pace`, pacing));

  test(`${k.name}·可达玩家快踱步(一秒跳 1.2 格,居民连续 4 拍没更近):照样追上、聊成、不放弃`, () => {
    ok(runStarts(pacing2.beh, 'SOCIAL').length >= 1, '前置:居民没进 SOCIAL,夹具空转');
    ok(minOf(pacing2.social) < 0.2, `社交需求最低只到 ${minOf(pacing2.social).toFixed(3)}:没聊成(stall 阈值过紧把玩家误判成追不上?)`);
    eq(pacing2.maxAvoid, 0, '回避环最大规模');
  });

  test(`${k.name}·可达玩家快踱步:轨迹逐位等于基线`, () => pin(`${k.name}:pace2`, pacing2));

  test(`${k.name}·REST 家点可达:走到家、歇好、回避环为空`, () => {
    ok(rest.beh.slice(0, 4).every((b) => b === 'REST'), `前置:开头不是 REST:${rest.beh.slice(0, 4).join(',')}`);
    ok(minOf(distTo(rest, HOME_CENTER)) <= 1.2 + 1e-6, `最近 ${minOf(distTo(rest, HOME_CENTER)).toFixed(3)} > 休息半径 1.2`);
    ok(Math.max(...rest.energy) >= RESTED, `体力最高 ${Math.max(...rest.energy).toFixed(3)}:没歇好`);
    eq(rest.maxAvoid, 0, '回避环最大规模');
  });

  test(`${k.name}·REST 家点可达:轨迹逐位等于基线`, () => pin(`${k.name}:rest`, rest));
}

/* 只测原居民:孩子被家点拴绳(12 格)拴住,玩家跳到绳外后 `think` 不再把他列为社交候选,追不出绳,与 stall 无关。 */
const leave = run({ stage: 'ADULT', opts: undefined, start: HOME_CENTER, brain: SOCIAL_BRAIN, world: { players: leaver }, ticks: 400 });

test('原居民内核·聊到一半玩家跳到 22 格外:前置 —— 先抵达过、跳走时离新位置 ≥ 20 格(要连追 > 40 拍)', () => {
  ok(minOf(distTo({ px: leave.px.slice(0, LEAVE_AT), py: leave.py.slice(0, LEAVE_AT) }, { x: LEAVE_FROM_X, y: 50.5 })) <= 2.5 + 1e-6, '前置:跳走前没抵达玩家');
  ok(LEAVE_TO_X - leave.px[LEAVE_AT - 1]! >= 20, `前置:跳走时离新位置只有 ${(LEAVE_TO_X - leave.px[LEAVE_AT - 1]!).toFixed(2)} 格,追不满 40 拍`);
});

test('原居民内核·聊到一半玩家跳到 22 格外:★ 连追 ~65 拍不放弃,追上、聊成、回避环为空', () => {
  ok(minOf(distTo({ px: leave.px.slice(LEAVE_AT), py: leave.py.slice(LEAVE_AT) }, { x: LEAVE_TO_X, y: 50.5 })) <= 2.5 + 1e-6, '没追到新位置(stall 在抵达后没重置 / 永不重置 ⇒ 40 拍后放弃)');
  ok(minOf(leave.social) < 0.2, `社交需求最低只到 ${minOf(leave.social).toFixed(3)}:没聊成`);
  eq(leave.maxAvoid, 0, '回避环最大规模');
});

test('原居民内核·聊到一半玩家跳到 22 格外:轨迹逐位等于基线', () => pin('原居民内核:leave', leave));

const craft = run({ stage: 'ADULT', opts: undefined, start: START, brain: CRAFT_BRAIN, kit: KIT_CRAFT, world: { players: SENT }, ticks: TICKS });

test('原居民内核·CRAFT 家点可达:走到家点合成、合成数 ≥ 3、回避环为空', () => {
  ok(craft.crafts >= 3, `合成 ${craft.crafts} 次 < 3`);
  eq(craft.maxAvoid, 0, '回避环最大规模');
});

test('原居民内核·CRAFT 家点可达:轨迹逐位等于基线', () => pin('原居民内核:craft', craft));

report('WS-FND-662-giveup-reachable-invariance');

/**
 * WS-FND-663 · stuckfix 车道(F2,M3):放弃够不着的玩家之后真的换了目标;追不上的玩家也按同一口径放弃。
 *
 * ## 口径
 * ```text
 *   660 钉「放弃 + 回避」本身,本文件钉它的两个后果:
 *     · 换目标:闭合屋里有四个够不着的玩家、屋外东侧有一个够得着的玩家;居民依次放弃屋里的玩家后,最终走到屋外那位身边聊成。
 *       修前居民永远贴着墙追第一个够不着的玩家,屋外那位再近也轮不到。回避环有界(≤ NPC_AVOID_CAP)。
 *     · 追不上:玩家以 0.5 格 / 拍跑开(居民 0.3 格 / 拍)。修前居民一路追到行为超时(60 秒)或被降级成摘要模拟;
 *       修后与 `approach` 同口径(40 拍离目标没更近 0.25)放弃并回避该玩家。这是 F2 的 stall 检测的直接后果,不是副作用 —— 钉住它,
 *       一旦有人把 stall 检测拿掉(只留 STUCK 放弃),这里会红。
 *   原居民内核(ADULT、不传第三参)与孩子内核(CHILD + { leashAll: true })都跑。
 * ```
 *
 * 运行:`node tests/WS-FND-663-social-switch-target.test.ts`(Node 24 直接跑 .ts;树里没有 tsx 时用 NODE_OPTIONS 带上 tsx loader)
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
const BRAIN = { hp: 1, hunger: 0, energy: 1, social: 0.9 };

/** 闭合屋心里的四个玩家:落在心的 2×2 范围内,离环外任一点 > 2.5(抵达半径),永远够不着。 */
const IN_RING_4: PlayerSpec[] = [
  { id: 'pA', x: 50.3, y: 50.3 },
  { id: 'pB', x: 50.7, y: 50.3 },
  { id: 'pC', x: 50.3, y: 50.7 },
  { id: 'pD', x: 50.7, y: 50.7 },
];

/** 屋外东侧的玩家:离居民出生点 5 格(比屋里的四位远),离家 9 格(孩子的拴绳 12 格之内)。 */
const OPEN2: PlayerSpec = { id: 'pOpen', x: 59.5, y: 50.5 };

/** 跑开的玩家:每拍 +0.5 格(居民 0.3),停在 190(地图 200 格内)。 */
const RUN_V = 0.5;
const RUN_START = 56.5;
const RUN_MAX = 190;
const runner = (tick: number): PlayerSpec[] => [{ id: 'pRun', x: Math.min(RUN_MAX, RUN_START + RUN_V * tick), y: 50.5 }];

/** 第一段 `id` 行为连续了多少拍;没有 ⇒ -1。 */
const firstRunLen = (beh: readonly string[], id: string): number => {
  const s = runStarts(beh, id)[0];
  if (s === undefined) return -1;
  let e = s;
  while (e < beh.length && beh[e] === id) e++;
  return e - s;
};

for (const k of KERNELS) {
  const sw = run({
    stage: k.stage, opts: k.opts, start: START, brain: BRAIN,
    world: { walls: SEAL, players: () => [...IN_RING_4, OPEN2] }, ticks: TICKS,
  });

  test(`${k.name}·换目标:前置 —— 居民先追过屋里的玩家,且没有一位屋里的玩家进过抵达半径 2.5`, () => {
    ok(runStarts(sw.beh, 'SOCIAL').length >= 1, '前置:居民没进 SOCIAL,夹具空转');
    for (const p of IN_RING_4) {
      const d = minOf(distTo(sw, p));
      ok(d > 2.5, `前置:墙圈没挡住人,离 ${p.id} 最近 ${d.toFixed(2)} ≤ 2.5`);
    }
  });

  test(`${k.name}·换目标:★ 放弃屋里的玩家之后,走到屋外那位身边聊成`, () => {
    const d = minOf(distTo(sw, OPEN2));
    ok(d <= 2.5 + 1e-6, `离屋外玩家最近 ${d.toFixed(2)} > 抵达半径 2.5(修前永远贴墙追屋里的玩家)`);
    ok(minOf(sw.social) < 0.2, `社交需求最低只到 ${minOf(sw.social).toFixed(3)}:没聊成`);
  });

  test(`${k.name}·换目标:回避环有界且确实记了玩家`, () => {
    ok(sw.maxAvoid >= 1, `回避环最大规模 ${sw.maxAvoid}:放弃时没记玩家`);
    ok(sw.maxAvoid <= NS.NPC_AVOID_CAP, `回避环最大规模 ${sw.maxAvoid} > 容量 ${NS.NPC_AVOID_CAP}`);
  });

  /* 孩子被家点拴绳(12 格)拴住:玩家跑出绳外后,`think` 的社交循环就不再把他列为候选,行为在最短停留(4 秒)后自己换走,
     走不到 40 拍的 stall 放弃点 —— 那里没有放弃事件,不属于本组。孩子的 stall 放弃由 660 的闭合屋(玩家在绳内、居民贴墙)钉。 */
  if (k.stage !== 'ADULT') continue;

  const fleeing = run({ stage: k.stage, opts: k.opts, start: HOME_CENTER, brain: BRAIN, world: { players: runner }, ticks: 1200 });

  test(`${k.name}·追不上:前置 —— 居民开头就去追`, () => {
    const s = runStarts(fleeing.beh, 'SOCIAL')[0];
    ok(s !== undefined && s <= 8, `前置:SOCIAL 首段起于 ${s}`);
  });

  test(`${k.name}·追不上:★ 40 拍没更近就放弃,第一段 SOCIAL < 120 拍`, () => {
    const len = firstRunLen(fleeing.beh, 'SOCIAL');
    ok(len > 0 && len < 120, `第一段 SOCIAL 连续 ${len} 拍(修前成年人追到行为超时 480 拍,或追到被降级成摘要模拟)`);
  });

  test(`${k.name}·追不上:★ 放弃时把玩家记进回避环`, () => {
    ok(fleeing.maxAvoid >= 1, `回避环最大规模 ${fleeing.maxAvoid}:放弃时没记玩家`);
    ok(fleeing.maxAvoid <= NS.NPC_AVOID_CAP, `回避环最大规模 ${fleeing.maxAvoid} > 容量 ${NS.NPC_AVOID_CAP}`);
  });
}

report('WS-FND-663-social-switch-target');

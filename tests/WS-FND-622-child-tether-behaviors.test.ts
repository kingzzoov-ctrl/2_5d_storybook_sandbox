/**
 * WS-FND-622 · cr5impl 车道(成年孩子家点拴绳,方案 C):拴绳不连带改变孩子专属行为;被拴的成年人逃得出去、回得了家。
 *
 * ## 口径
 * ```text
 *   「拴绳」(离家点多远)与「孩子专属行为」(不合成 / 不狩猎 / 不逃跑)在内核里原先是同一个旗标 `stage === 'CHILD'`。
 *   方案 C 把它们拆开(拴绳 = `stage === 'CHILD' || opts.leashAll === true`;行为集合仍只看 `stage === 'CHILD'`),本文件钉拆开之后的两个方向:
 *     · 被拴的**成年人**(`createNpcSim` 第三参 `{ leashAll: true }`、阶段 ADULT):仍合成、仍狩猎(只打绳内的怪)、仍逃跑 —— 拴绳只收几何、不收行为集合;
 *     · **CHILD**:不合成、不狩猎(连魔物都不打听)、不逃跑,且第三参 `{ leashAll: true }` / `{ leashAll: false }` / 不传三种口径下位置 + 行为链逐位相同。
 *   被拴的成年人有两个朴素实现会踩的死锁,各钉一条:
 *     · 逃得出去:逃跑目标是镇心,家离镇心 30 格,移动层的硬绳不能在第 12 格把逃跑路线堵死;
 *     · 回得了家:逃进镇子后离家 > 12 格,移动层的硬绳不能把「朝家走」的每一步都当成「离家 > 12」丢掉。
 *   两处放行反过来不能放得太宽,再各钉一条(没有它们,放宽 / 关掉硬绳的改坏都漏过去,见变异第一轮存活者):
 *     · 硬绳确实在拦:被拴的成年人追着玩家跑,移动层也不许把他带出家门 12 格(仿 WS-FND-209-27;不拴的成年人追得出去);
 *     · 载入时已在绳外:被拴的成年人只放行「不更远」的步、走回绳内;CHILD 与改前一样原地不动(回家放行只给成年人)。
 * ```
 *
 * 运行:`node tests/WS-FND-622-child-tether-behaviors.test.ts`(Node 24 直接跑 .ts)
 */
import { createHash } from 'node:crypto';

import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { ItemStack, LivingWorldStore, NpcRow, NpcStage } from '../server/src/npc/livingworld_types.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { NPC_CHILD_HOME_RADIUS, NPC_TICK_MS, createNpcSim, seedNpcsFromDefs } from '../server/src/npc/npc_sim.ts';
import type { NpcRecipe, NpcWorldPort } from '../server/src/npc/npc_sim.ts';

/* ═════════════════════ 假世界(同 WS-FND-209 口径,精简;套件自包含,不 import 别的测试) ═════════════════════ */

const ROOM = 'room_cr5';
/** 起始 nowMs 远离 0:不让「nowMs - 常数」类的下溢 / 恒真漏过去。 */
const T0 = 1_000_000;
const TOWN = { x: 80, y: 80, r: 10 };
const COOLDOWN_MS = 90_000;
const FOOD: Readonly<Record<number, number>> = { 121: 0.35, 123: 0.2, 602: 0.6 };
/** recipeId 字典序:bread < plank;出生物资 KIT 只够 plank。 */
const RECIPES: readonly NpcRecipe[] = [
  { recipeId: 'bread', inputs: [{ itemId: 123, count: 2 }, { itemId: 121, count: 1 }], outputs: [{ itemId: 602, count: 1 }], classId: 'ALCHEMIST' },
  { recipeId: 'plank', inputs: [{ itemId: 101, count: 2 }], outputs: [{ itemId: 301, count: 1 }], classId: 'BLACKSMITH' },
];
const KIT: readonly ItemStack[] = [{ itemId: 121, count: 3 }, { itemId: 101, count: 2 }];

interface Pt { x: number; y: number }
interface ResSpec extends Pt { id: string; itemId: number }
interface MobSpec extends Pt { key: string; level: number }
interface WorldOpts {
  res?: readonly ResSpec[];
  mobs?: readonly MobSpec[];
  players?: (nowMs: number) => { id: string; x: number; y: number }[];
}

function mkWorld(o: WorldOpts) {
  const res = (o.res ?? []).map((r) => ({ ...r, readyAt: 0 }));
  const mobs = (o.mobs ?? []).map((m) => ({ ...m, deadUntil: 0 }));
  const w = {
    now: T0,
    harvested: new Set<string>(),
    hunts: [] as string[],
    mobQueries: 0,
    port: undefined as unknown as NpcWorldPort,
  };
  const port: NpcWorldPort = {
    mapSize: () => 200,
    townCenter: () => ({ x: TOWN.x, y: TOWN.y }),
    townRadius: () => TOWN.r,
    players: () => (o.players === undefined ? [] : o.players(w.now)),
    blocked: () => false,
    nearestResource: (x, y, maxDist, exclude) => {
      let best: (typeof res)[number] | null = null;
      let bd = Infinity;
      for (const r of res) {
        if (r.readyAt > w.now || exclude?.includes(r.id) === true) continue;
        const d = Math.hypot(r.x - x, r.y - y);
        if (d <= maxDist && d < bd) { best = r; bd = d; }
      }
      return best === null ? null : { resourceId: best.id, x: best.x, y: best.y };
    },
    harvest: (id) => {
      const r = res.find((q) => q.id === id);
      if (r === undefined || r.readyAt > w.now) return null;
      r.readyAt = w.now + COOLDOWN_MS;
      w.harvested.add(r.id);
      return { itemId: r.itemId, count: 1 };
    },
    nearestMob: (x, y, maxDist, exclude) => {
      w.mobQueries++;
      let best: (typeof mobs)[number] | null = null;
      let bd = Infinity;
      for (const m of mobs) {
        if (m.deadUntil > w.now || exclude?.includes(m.key) === true) continue;
        const d = Math.hypot(m.x - x, m.y - y);
        if (d <= maxDist && d < bd) { best = m; bd = d; }
      }
      return best === null ? null : { mobKey: best.key, x: best.x, y: best.y, level: best.level };
    },
    hunt: (key) => {
      const m = mobs.find((q) => q.key === key);
      if (m === undefined || m.deadUntil > w.now) return { won: false, drops: [], xp: 0, hpLossRatio: 0 };
      m.deadUntil = w.now + 120_000;
      w.hunts.push(key);
      return { won: true, drops: [{ itemId: 701, count: 1 }], xp: 30, hpLossRatio: 0.05 };
    },
    recipes: () => RECIPES,
    foodValue: (id) => FOOD[id] ?? 0,
  };
  w.port = port;
  return w;
}

const idOf = (i: number): string => `npc_t${String(i).padStart(2, '0')}`;

function patchRow(store: LivingWorldStore, id: string, f: (r: NpcRow) => NpcRow): void {
  const r = store.getNpc(id);
  if (r === null) throw new Error(`测试脚手架:找不到 ${id}`);
  store.upsertNpc(f(r));
}

function setBrain(store: LivingWorldStore, id: string, patch: Record<string, unknown>): void {
  patchRow(store, id, (r) => ({ ...r, state: { ...r.state, brain: { ...(r.state.brain as Record<string, unknown>), ...patch } } }));
}

interface RunSpec {
  homes: readonly Pt[];
  stage: (i: number) => NpcStage;
  world: WorldOpts;
  ticks: number;
  /** 从第几拍起另记一份「晚段」最大离家距离(`maxLate`);不给 ⇒ 晚段 = 整段。 */
  lateFrom?: number;
  /** 出生物资;不给 ⇒ KIT。给 `[]` 可去掉合成 / 进食的干扰。 */
  kit?: readonly ItemStack[];
  prep?: (store: LivingWorldStore) => void;
  /** `createNpcSim` 的第三参;不给 ⇒ 根本不传(缺省路径)。字段放宽成 unknown,才好钉「只认严格的 true」。 */
  opts?: { leashAll?: unknown };
}

/** 同步跑完整段:返回每位居民的最大离家距离 / 行为序列(去连续重复)/ 离镇心最近距离,以及整段位置 + 行为的 sha256。 */
function run(o: RunSpec) {
  const store = createMemoryLivingWorldStore();
  const defs: NpcDef[] = o.homes.map((h, i) => ({ id: idOf(i), name: `测试者${i}`, home: h, lines: ['甲', '乙', '丙'] }));
  seedNpcsFromDefs(store, defs, ROOM, mulberry32(12), () => o.kit ?? KIT);
  o.homes.forEach((_, i) => patchRow(store, idOf(i), (r) => ({ ...r, stage: o.stage(i), classes: { SWORDSMAN: 9000 } })));
  o.prep?.(store);
  const w = mkWorld(o.world);
  const sim = createNpcSim(store, w.port, o.opts as { leashAll?: boolean } | undefined);
  sim.load(ROOM, T0);
  const rng = mulberry32(14);
  const h = createHash('sha256');
  const maxFromHome = o.homes.map(() => 0);
  const maxLate = o.homes.map(() => 0);
  const lateFrom = o.lateFrom ?? 0;
  const minToTown = o.homes.map(() => Infinity);
  const seq: string[][] = o.homes.map(() => []);
  const last = o.homes.map(() => ({ x: 0, y: 0 }));
  let t = T0;
  for (let i = 0; i < o.ticks; i++) {
    t += NPC_TICK_MS;
    w.now = t;
    sim.tick(t, rng);
    for (const v of sim.agentViews()) {
      const k = Number(v.npcId.slice(5));
      maxFromHome[k] = Math.max(maxFromHome[k]!, Math.hypot(v.x - v.homeX, v.y - v.homeY));
      if (i >= lateFrom) maxLate[k] = Math.max(maxLate[k]!, Math.hypot(v.x - v.homeX, v.y - v.homeY));
      minToTown[k] = Math.min(minToTown[k]!, Math.hypot(v.x - TOWN.x, v.y - TOWN.y));
      const s = seq[k]!;
      if (s[s.length - 1] !== v.behavior) s.push(v.behavior);
      last[k] = { x: v.x, y: v.y };
      h.update(`${i}|${v.npcId}|${v.x}|${v.y}|${v.behavior};`);
    }
  }
  const home = (k: number): number => Math.hypot(last[k]!.x - (o.homes[k]!.x + 0.5), last[k]!.y - (o.homes[k]!.y + 0.5));
  return { sim, w, store, maxFromHome, maxLate, minToTown, seq, lastFromHome: o.homes.map((_, k) => home(k)), posHash: h.digest('hex'), stateHash: sim.stateHash() };
}

/* ═════════════════════ 夹具一:身边有资源、怪、配方原料(家 (70,70)) ═════════════════════ */

const HOME: Pt = { x: 70, y: 70 };
const CX = HOME.x + 0.5;
const CY = HOME.y + 0.5;
const EPS = 1e-6;
const RES: readonly ResSpec[] = [
  { id: 'r4', x: CX + 4.5, y: CY, itemId: 101 },
  { id: 'r11', x: CX + 11.5, y: CY, itemId: 121 },
  { id: 'r19', x: CX + 19.5, y: CY, itemId: 123 },
];
/** 怪放在家的西北侧:镇心 (80,80) 在家的东南侧,东南侧 8 格的怪落在镇子安全区内,不是狩猎目标,会让「会打怪」的前置空转。 */
const MOBS: readonly MobSpec[] = [
  { key: 'm8', x: CX - 8, y: CY - 1, level: 1 },
  { key: 'm18', x: CX - 18, y: CY - 1, level: 1 },
];
/** 玩家站在家正南 40 格:近处模式、不进社交距离。 */
const FAR_PLAYER = (): { id: string; x: number; y: number }[] => [{ id: 'p1', x: CX, y: CY + 40 }];
/** 方案 C 的第三参:整个内核实例一刀切。 */
const LEASH = { leashAll: true };

function work(stage: NpcStage, opts?: { leashAll?: unknown }) {
  return run({ homes: [HOME], stage: () => stage, world: { res: RES, mobs: MOBS, players: FAR_PLAYER }, ticks: 4800, opts });
}

/* ═════════════════════ 夹具二:家离镇心 30 格,强敌在家边上,血量低于逃跑线 ═════════════════════ */

const FHOME: Pt = { x: 110, y: 80 };
const FCX = FHOME.x + 0.5;
const FCY = FHOME.y + 0.5;
/** 玩家站在 (85,50):离家 39.7 格(近处)、离居民全程 > 社交距离 24,不触发搭话。 */
const FLEE_PLAYER = (): { id: string; x: number; y: number }[] => [{ id: 'p1', x: 85, y: 50 }];
const BOSS: readonly MobSpec[] = [{ key: 'boss', x: FCX + 3, y: FCY, level: 99 }];
/** 前 3600 拍是「逃出去 + 歇好」,之后看「回得了家」。 */
const LATE_FROM = 3600;

function flee(stage: NpcStage, opts?: { leashAll?: unknown }, brain: Record<string, unknown> = {}) {
  return run({
    homes: [FHOME],
    stage: () => stage,
    world: { mobs: BOSS, players: FLEE_PLAYER },
    opts,
    ticks: 4800,
    lateFrom: LATE_FROM,
    prep: (store) => setBrain(store, idOf(0), { hp: 0.39, ...brain }),
  });
}

test('FND622-1 前置(不传第三参的成年人):会合成、会采、会打绳外的怪;逃跑夹具里会逃进镇子(判据不是空转)', () => {
  const r = work('ADULT');
  ok(r.sim.stats().crafts >= 1, `合成了 ${r.sim.stats().crafts} 次`);
  ok(r.w.hunts.includes('m8') && r.w.hunts.includes('m18'), `近处与家外 18 格的怪都打过:${[...new Set(r.w.hunts)].join(',')}`);
  const f = flee('ADULT');
  ok(f.seq[0]!.includes('FLEE'), `逃跑夹具里出现 FLEE:${f.seq[0]!.join('>')}`);
  ok(f.minToTown[0]! <= 10, `逃进了镇子:离镇心最近 ${f.minToTown[0]!.toFixed(2)} ≤ 镇半径 10`);
});

test('FND622-2 被拴的成年人仍合成、仍狩猎(只打绳内的怪)、仍采绳内的资源:拴绳不收行为集合', () => {
  const r = work('ADULT', LEASH);
  ok(r.sim.stats().crafts >= 1, `★ 被拴的成年人仍合成:${r.sim.stats().crafts} 次`);
  ok(r.w.hunts.includes('m8'), `★ 被拴的成年人仍狩猎绳内(家外 8 格)的怪:${[...new Set(r.w.hunts)].join(',')}`);
  ok(!r.w.hunts.includes('m18'), '★ 家外 18 格的怪在绳外,不打');
  ok(r.w.harvested.has('r4'), '仍采绳内(4.5 格)的资源');
  ok(!r.w.harvested.has('r11') && !r.w.harvested.has('r19'), `★ 绳外(11.5 / 19.5 格)的资源不采:${[...r.w.harvested].join(',')}`);
  ok(r.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `离家最远 ${r.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
});

test('FND622-3 CHILD:不合成、不狩猎、连魔物都不打听;第三参 { leashAll: true } / { leashAll: false } / 不传三种口径下位置 + 行为链逐位相同', () => {
  const none = work('CHILD');
  const off = work('CHILD', { leashAll: false });
  const on = work('CHILD', LEASH);
  for (const [name, r] of [['不传第三参', none], ['{ leashAll: false }', off], ['{ leashAll: true }', on]] as const) {
    eq(r.sim.stats().crafts, 0, `★ CHILD(${name})不合成`);
    eq(r.w.hunts.length, 0, `★ CHILD(${name})不狩猎`);
    eq(r.w.mobQueries, 0, `★ CHILD(${name})连魔物都不打听`);
    ok(r.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `CHILD(${name})离家最远 ${r.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  }
  eq(off.posHash, none.posHash, 'CHILD + { leashAll: false } 与不传第三参:位置 + 行为链相同');
  eq(on.posHash, none.posHash, 'CHILD + { leashAll: true } 与不传第三参:位置 + 行为链相同');
  eq(on.stateHash, none.stateHash, 'CHILD + { leashAll: true } 与不传第三参:stateHash 相同');
});

test('FND622-4 逃得出去:被拴的成年人血量低于逃跑线、强敌在脚边 ⇒ 仍 FLEE,跑出 12 格进镇(离镇心 ≤ 镇半径)', () => {
  const r = flee('ADULT', LEASH);
  ok(r.seq[0]!.includes('FLEE'), `★ 出现 FLEE:${r.seq[0]!.join('>')}`);
  ok(r.minToTown[0]! <= 10, `★ 逃进了镇子:离镇心最近 ${r.minToTown[0]!.toFixed(2)} ≤ 镇半径 10(家离镇心 30 格,硬绳不能把路堵在第 12 格)`);
});

test('FND622-5 回得了家:逃进镇、歇好之后,被拴的成年人又回到家点 12 格以内,且此后不再出来', () => {
  const r = flee('ADULT', LEASH);
  ok(r.maxFromHome[0]! > 20, `前置:确实跑出去过(离家最远 ${r.maxFromHome[0]!.toFixed(2)})`);
  ok(r.lastFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ 最后一拍在家点 12 格内:${r.lastFromHome[0]!.toFixed(2)}`);
  ok(r.maxLate[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ 第 ${LATE_FROM} 拍之后离家最远 ${r.maxLate[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}(回到绳内之后不再出绳)`);
});

test('FND622-6 CHILD 同一夹具不逃跑(血量低于逃跑线、强敌在脚边也不动),第三参 { leashAll: true } / 不传位置链相同', () => {
  const none = flee('CHILD');
  const on = flee('CHILD', LEASH);
  ok(!none.seq[0]!.includes('FLEE'), `★ CHILD 没有 FLEE:${none.seq[0]!.join('>')}`);
  ok(none.minToTown[0]! > 10, `CHILD 没进镇:离镇心最近 ${none.minToTown[0]!.toFixed(2)}`);
  ok(none.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `CHILD 离家最远 ${none.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  eq(on.posHash, none.posHash, 'CHILD + { leashAll: true } 与不传第三参:位置 + 行为链相同');
});

test('FND622-7 CHILD 即使载入时脑状态里是 FLEE(库里留下的旧值),也不被带出绳:对 CHILD 没有「逃跑豁免」', () => {
  const r = flee('CHILD', LEASH, { behavior: 'FLEE' });
  ok(r.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ 离家最远 ${r.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  const none = flee('CHILD', undefined, { behavior: 'FLEE' });
  eq(r.posHash, none.posHash, '第三参 { leashAll: true } 与不传第三参:位置 + 行为链相同');
});

test('FND622-8 移动层硬绳是被拴成年人的最后一道防线:追着玩家跑时也不许被带出家门 12 格(对照:不拴的成年人追得出去)', () => {
  /* 同 WS-FND-209-27 的口径:成年人站在离家 10 格处、玩家在 11.5 格处(仍在绳内,所以会被选为社交目标),随后玩家向东跑远。
     取目标那一层只在「选目标那一刻」看玩家离家多远,追出去之后不再复查,所以只有移动层能拦住他。 */
  const chase = (opts?: { leashAll?: unknown }) => run({
    homes: [{ x: 70, y: 70 }],
    stage: () => 'ADULT',
    kit: [],
    ticks: 200,
    opts,
    world: { players: (nowMs) => [{ id: 'runner', x: 82 + ((nowMs - T0) / 1000) * 3, y: 70.5 }] },
    prep: (store) => setBrain(store, idOf(0), { social: 1, x: 80.5, y: 70.5 }),
  });
  const on = chase(LEASH);
  ok(on.seq[0]!.includes('SOCIAL'), `被拴的成年人确实去追过玩家(判据不是空转):${on.seq[0]!.join('>')}`);
  ok(on.maxFromHome[0]! >= NPC_CHILD_HOME_RADIUS - 1, `追到了绳的边缘(不是原地不动):离家最远 ${on.maxFromHome[0]!.toFixed(2)}`);
  ok(on.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ 追到绳边就停:离家最远 ${on.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  const off = chase();
  ok(off.seq[0]!.includes('SOCIAL'), `对照:不拴的成年人也去追了:${off.seq[0]!.join('>')}`);
  ok(off.maxFromHome[0]! > NPC_CHILD_HOME_RADIUS + 0.5, `★ 对照:不拴的成年人追出了绳外:离家最远 ${off.maxFromHome[0]!.toFixed(2)} > ${NPC_CHILD_HOME_RADIUS}`);
});

test('FND622-9 载入时已在绳外:被拴的成年人走回绳内且从不更远;CHILD 与改前一样原地不动(回家放行只给成年人)', () => {
  const START = { x: 125.5, y: 80.5 };
  const dist0 = Math.hypot(START.x - FCX, START.y - FCY);
  /* 玩家站在正南 40 格:近处模式(≤ 48)、不进社交距离(24);没有怪、没有资源、没有出生物资 ⇒ 只剩巡逻。 */
  const out = (stage: NpcStage, opts?: { leashAll?: unknown }) => run({
    homes: [FHOME],
    stage: () => stage,
    kit: [],
    ticks: 2400,
    opts,
    world: { players: () => [{ id: 'p1', x: START.x, y: START.y + 40 }] },
    prep: (store) => setBrain(store, idOf(0), { x: START.x, y: START.y, hp: 1 }),
  });
  ok(dist0 > NPC_CHILD_HOME_RADIUS + 1, `前置:起点离家 ${dist0.toFixed(2)} 格,在绳外`);
  const adult = out('ADULT', LEASH);
  ok(adult.lastFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ 被拴的成年人走回了绳内:最后一拍离家 ${adult.lastFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(adult.maxFromHome[0]! <= dist0 + EPS, `★ 回家放行只放「不更远」的步:离家最远 ${adult.maxFromHome[0]!.toFixed(2)} ≤ 起点 ${dist0.toFixed(2)}`);
  const child = out('CHILD', LEASH);
  const childNone = out('CHILD');
  ok(child.lastFromHome[0]! >= dist0 - EPS, `★ CHILD 与改前一样原地不动(没有对孩子放行回家):最后一拍离家 ${child.lastFromHome[0]!.toFixed(2)} ≥ ${dist0.toFixed(2)}`);
  ok(child.maxFromHome[0]! <= dist0 + EPS, `CHILD 离家最远 ${child.maxFromHome[0]!.toFixed(2)} ≤ 起点 ${dist0.toFixed(2)}`);
  eq(child.posHash, childNone.posHash, 'CHILD + { leashAll: true } 与不传第三参:位置 + 行为链相同');
});

report('WS-FND-622-child-tether-behaviors');

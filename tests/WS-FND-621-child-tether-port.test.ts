/**
 * WS-FND-621 · cr5impl 车道(成年孩子家点拴绳,方案 C):第三参 `{ leashAll }` 的契约 —— `leashAll: true` 才拴成年人,缺省不拴,孩子阶段恒拴。
 *
 * ## 口径
 * ```text
 *   同一个世界里两位**成年**居民,家点相距 40 格(互不进对方 24 格的拴绳):A = (60,60),B = (100,60)。
 *   方案 C 是「整个内核实例一刀切」:`createNpcSim(store, port, { leashAll: true })` ⇒ 实例里的成年人全被拴;
 *   不传 / `{}` / 非严格 true ⇒ 全不拴。没有逐人口,所以 A、B 在同一次运行里同进同退(与方案 A 的「口只答 A」不同)。
 *   「被拴」要同时管住内核里六处几何约束,本文件按四条路各钉一遍(同一口径、同一夹具,只换玩家位置 / 有无玩家):
 *     · 巡逻(移动层 + 巡逻半径 11):近处、无资源、无玩家搭话 ⇒ 拴着时 A、B 离家 ≤ NPC_CHILD_HOME_RADIUS,不拴时(巡逻半径 14)都会走出 12 格;
 *     · 近处采集(绳长 11 + 采集查询半径):资源按「离家」4.5 / 11.5 / 19.5 格摆放,11.5 比绳长 11 远、比 12 近,
 *       所以它单独分辨绳长:拴着只采 4.5 的,不拴三个都采;
 *     · 社交(目标限家点 12 格内):玩家站在离两家各 20 格处、在社交距离内 ⇒ 拴着不去搭话,不拴去;
 *     · 远处摘要采集(无玩家 ⇒ 远处模式):同一组资源,拴着只采 4.5 的,不拴三个都采。
 *   再钉三件事:第三参的缺省不跨实例串味(同一进程里先建拴着的、再建不拴的,后者与单独跑逐位相同,内核也不改写传进来的对象);
 *   只认严格的 `true`;拴绳的几何部分对被拴的成年人与 CHILD 完全相同。
 * ```
 *
 * 运行:`node tests/WS-FND-621-child-tether-port.test.ts`(Node 24 直接跑 .ts)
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

/* ═════════════════════ 夹具 ═════════════════════ */

const A: Pt = { x: 60, y: 60 };
const B: Pt = { x: 100, y: 60 };
const HOMES: readonly Pt[] = [A, B];
/** 方案 C 的第三参:整个内核实例一刀切。 */
const LEASH = { leashAll: true };
const EPS = 1e-6;

/** 沿家点 +y 方向摆三个资源点:离家中心 4.5 / 11.5 / 19.5 格(两家的资源互相够不着:最近的跨家距离 > 40)。 */
function ring(prefix: string, h: Pt): ResSpec[] {
  const cx = h.x + 0.5;
  const cy = h.y + 0.5;
  return [
    { id: `${prefix}4`, x: cx, y: cy + 4.5, itemId: 101 },
    { id: `${prefix}11`, x: cx, y: cy + 11.5, itemId: 121 },
    { id: `${prefix}19`, x: cx, y: cy + 19.5, itemId: 123 },
  ];
}
const RES: readonly ResSpec[] = [...ring('a', A), ...ring('b', B)];

/** 玩家离两家各 28.3 格:近处模式(≤ 48)、不进社交距离(24)。 */
const PLAYER_NEAR = (): { id: string; x: number; y: number }[] => [{ id: 'p1', x: 80.5, y: 40.5 }];
/** 玩家站在两家正中:离各家 20 格(在社交距离内)、离家 > 12 格。 */
const PLAYER_SOCIAL = (): { id: string; x: number; y: number }[] => [{ id: 'p1', x: 80.5, y: 60.5 }];

function two(world: WorldOpts, opts?: { leashAll?: unknown }, ticks = 4800) {
  return run({ homes: HOMES, stage: () => 'ADULT', world, ticks, opts });
}
const got = (w: { harvested: Set<string> }, prefix: string): string[] => [...w.harvested].filter((id) => id.startsWith(prefix)).sort();

test('FND621-1 对照(不传第三参):两位成年人都不被拴 —— 巡逻都会走出 12 格(判据不是在一个谁都走不远的世界里空转)', () => {
  const r = two({ players: PLAYER_NEAR });
  ok(r.maxFromHome[0]! > NPC_CHILD_HOME_RADIUS + 0.5, `A 不传第三参:离家最远 ${r.maxFromHome[0]!.toFixed(2)} > ${NPC_CHILD_HOME_RADIUS}`);
  ok(r.maxFromHome[1]! > NPC_CHILD_HOME_RADIUS + 0.5, `B 不传第三参:离家最远 ${r.maxFromHome[1]!.toFixed(2)} > ${NPC_CHILD_HOME_RADIUS}`);
});

test('FND621-2 巡逻:{ leashAll: true } ⇒ A、B 离家都 ≤ 12;不传第三参 ⇒ 都走出 12 格(整个实例一刀切,没有逐人口)', () => {
  const on = two({ players: PLAYER_NEAR }, LEASH);
  ok(on.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ A 被拴:离家最远 ${on.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(on.maxFromHome[0]! > 2, 'A 确实在走(不是原地不动)');
  ok(on.maxFromHome[1]! <= NPC_CHILD_HOME_RADIUS + EPS, `★ B 同被拴:离家最远 ${on.maxFromHome[1]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(on.maxFromHome[1]! > 2, 'B 确实在走(不是原地不动)');
  const off = two({ players: PLAYER_NEAR });
  ok(off.maxFromHome[0]! > NPC_CHILD_HOME_RADIUS + 0.5, `★ 对照:A 不传第三参,离家最远 ${off.maxFromHome[0]!.toFixed(2)} > ${NPC_CHILD_HOME_RADIUS}`);
  ok(off.maxFromHome[1]! > NPC_CHILD_HOME_RADIUS + 0.5, `★ 对照:B 不传第三参,离家最远 ${off.maxFromHome[1]!.toFixed(2)} > ${NPC_CHILD_HOME_RADIUS}`);
});

test('FND621-3 近处采集:{ leashAll: true } ⇒ A、B 都只采家外 4.5 格的(11.5 格的比绳长 11 远);不传第三参 ⇒ 都三个都采', () => {
  const on = two({ res: RES, players: PLAYER_NEAR }, LEASH);
  eq(got(on.w, 'a'), ['a4'], '★ A 被拴:只采到 a4');
  eq(got(on.w, 'b'), ['b4'], '★ B 同被拴:只采到 b4');
  ok(on.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `A 离家最远 ${on.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(on.maxFromHome[1]! <= NPC_CHILD_HOME_RADIUS + EPS, `B 离家最远 ${on.maxFromHome[1]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  const off = two({ res: RES, players: PLAYER_NEAR });
  eq(got(off.w, 'a'), ['a11', 'a19', 'a4'], '对照:A 不传第三参,三个都采到');
  eq(got(off.w, 'b'), ['b11', 'b19', 'b4'], '对照:B 不传第三参,三个都采到');
});

test('FND621-4 社交:玩家在离家 20 格处 ⇒ 拴着的 A、B 都不去搭话(行为序列里没有 SOCIAL),不传第三参的都去了', () => {
  const on = two({ players: PLAYER_SOCIAL }, LEASH, 9600);
  ok(!on.seq[0]!.includes('SOCIAL'), `★ A 被拴:没有 SOCIAL(${on.seq[0]!.join('>')})`);
  ok(!on.seq[1]!.includes('SOCIAL'), `★ B 同被拴:没有 SOCIAL(${on.seq[1]!.join('>')})`);
  ok(on.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `A 离家最远 ${on.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(on.maxFromHome[1]! <= NPC_CHILD_HOME_RADIUS + EPS, `B 离家最远 ${on.maxFromHome[1]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  const off = two({ players: PLAYER_SOCIAL }, undefined, 9600);
  ok(off.seq[0]!.includes('SOCIAL'), `★ 对照:A 不传第三参,去搭话了(${off.seq[0]!.join('>')})`);
  ok(off.seq[1]!.includes('SOCIAL'), `★ 对照:B 不传第三参,去搭话了(${off.seq[1]!.join('>')})`);
  ok(off.maxFromHome[1]! > NPC_CHILD_HOME_RADIUS + 0.5, `对照:B 离家最远 ${off.maxFromHome[1]!.toFixed(2)} > ${NPC_CHILD_HOME_RADIUS}`);
});

test('FND621-5 远处摘要采集:无玩家 ⇒ 远处模式;{ leashAll: true } 时 A、B 都只采 4.5 格的,不传第三参时三个都采', () => {
  const on = two({ res: RES }, LEASH, 9600);
  ok(on.sim.stats().farHarvests > 0, `摘要采集确实在产出(${on.sim.stats().farHarvests} 次)`);
  eq(on.sim.stats().harvests, on.sim.stats().farHarvests, '全部采集都是摘要采集(判据确实走的是远处路径)');
  eq(got(on.w, 'a'), ['a4'], '★ A 被拴:只采到 a4');
  eq(got(on.w, 'b'), ['b4'], '★ B 同被拴:只采到 b4');
  const off = two({ res: RES }, undefined, 9600);
  eq(got(off.w, 'a'), ['a11', 'a19', 'a4'], '对照:A 不传第三参,三个都采到');
  eq(got(off.w, 'b'), ['b11', 'b19', 'b4'], '对照:B 不传第三参,三个都采到');
});

test('FND621-6 第三参的缺省不跨实例串味:同一进程里先建拴着的实例、再建不传第三参的实例,后者与单独跑逐位相同;内核不改写传进来的对象', () => {
  const solo = two({ res: RES, players: PLAYER_NEAR }, undefined, 2400);
  const leashed = two({ res: RES, players: PLAYER_NEAR }, LEASH, 2400);
  const after = two({ res: RES, players: PLAYER_NEAR }, undefined, 2400);
  ok(leashed.posHash !== solo.posHash, '前置:拴着的实例轨迹确实与不拴的不同(夹具对第三参敏感)');
  eq(after.posHash, solo.posHash, '★ 拴着的实例建过之后,不传第三参的实例位置 + 行为链与单独跑相同');
  eq(after.stateHash, solo.stateHash, '★ 同上:stateHash 相同');
  const opts = Object.freeze({ leashAll: true });
  const frozen = two({ res: RES, players: PLAYER_NEAR }, opts, 2400);
  eq(frozen.posHash, leashed.posHash, '冻结的第三参对象照样生效(内核只读它,不写它)');
  eq(opts, { leashAll: true }, '内核没有改写传进来的第三参对象');
});

test('FND621-7 第三参只认严格的 true:1 / "yes" / "true" / null / undefined / 0 / false / {} 都不算被拴,与不传第三参的位置 + 行为链逐位相同;对照 true 则不同', () => {
  const none = two({ res: RES, players: PLAYER_NEAR }, undefined, 2400);
  const odd: [string, { leashAll?: unknown }][] = [
    ['1', { leashAll: 1 }], ['"yes"', { leashAll: 'yes' }], ['"true"', { leashAll: 'true' }], ['null', { leashAll: null }],
    ['undefined', { leashAll: undefined }], ['0', { leashAll: 0 }], ['false', { leashAll: false }], ['{}', {}],
  ];
  for (const [name, o] of odd) {
    const r = two({ res: RES, players: PLAYER_NEAR }, o, 2400);
    eq(r.posHash, none.posHash, `★ leashAll = ${name}:不算被拴,与不传第三参相同`);
  }
  const on = two({ res: RES, players: PLAYER_NEAR }, LEASH, 2400);
  ok(on.posHash !== none.posHash, '对照:leashAll = true 时轨迹确实不同(夹具对第三参敏感)');
});

/** 几何对照夹具:只有 123 号资源(合成原料凑不齐、也不是配方输入的组合)、出生物资为空、没有怪 ⇒ 成年人与 CHILD 的行为集合在这里相同(不合成、无怪可打、无敌可逃)。 */
const GEO_RES: readonly ResSpec[] = ring('a', A).map((r) => ({ ...r, itemId: 123 }));
function geo(stage: NpcStage, opts: { leashAll?: unknown } | undefined, players: WorldOpts['players']) {
  return run({ homes: [A], stage: () => stage, world: { res: GEO_RES, players }, ticks: 6000, kit: [], opts });
}

test('FND621-8 拴绳的几何部分对被拴的成年人与 CHILD 完全相同(巡逻半径 / 绳长 / 采集半径 / 社交限制 / 远处摘要):同夹具位置 + 行为链逐位相同', () => {
  const players: [string, WorldOpts['players']][] = [['玩家在远处(近处模式)', PLAYER_NEAR], ['玩家在离家 20 格处(社交距离内)', PLAYER_SOCIAL], ['没有玩家(远处摘要模式)', undefined]];
  for (const [name, p] of players) {
    const child = geo('CHILD', undefined, p);
    const adult = geo('ADULT', LEASH, p);
    eq(adult.posHash, child.posHash, `★ ${name}:被拴的成年人 ≡ CHILD(位置 + 行为链)`);
    eq([...adult.w.harvested].sort(), [...child.w.harvested].sort(), `★ ${name}:采到的资源集合相同`);
    eq(adult.sim.stats().harvests, child.sim.stats().harvests, `★ ${name}:采集次数相同`);
    ok(child.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + EPS, `${name}:CHILD 在绳内(离家最远 ${child.maxFromHome[0]!.toFixed(2)})`);
    ok(!child.w.harvested.has('a11') && !child.w.harvested.has('a19'), `${name}:绳外(11.5 / 19.5 格)的资源不采:${[...child.w.harvested].join(',')}`);
    /* 远处摘要模式不移动位置(离家恒 0),「在走」只对近处模式成立;摘要模式靠上面的采集集合与次数分辨。 */
    if (p !== undefined) ok(child.maxFromHome[0]! > 2, `${name}:CHILD 确实在走(离家最远 ${child.maxFromHome[0]!.toFixed(2)})`);
    else ok(child.sim.stats().harvests > 0, `${name}:摘要模式确实在采集(${child.sim.stats().harvests} 次)`);
  }
  const free = geo('ADULT', undefined, PLAYER_NEAR);
  ok(free.maxFromHome[0]! > NPC_CHILD_HOME_RADIUS + 0.5, `对照:没被拴的成年人走出了 12 格(${free.maxFromHome[0]!.toFixed(2)}),夹具能分辨拴不拴`);
  const freeFar = geo('ADULT', undefined, undefined);
  ok(freeFar.w.harvested.has('a11') && freeFar.w.harvested.has('a19'), `对照:没被拴的成年人在摘要模式下采到绳外的资源:${[...freeFar.w.harvested].sort().join(',')}`);
});

report('WS-FND-621-child-tether-port');

/**
 * WS-FND-620 · cr5impl 车道(成年孩子家点拴绳,方案 C):缺省路径与改前逐位相同。
 *
 * ## 口径
 * ```text
 *   `createNpcSim(store, port, opts = {})` 多一个可选第三参 `opts.leashAll`:缺省(不传 / `{}` / 非严格 true)⇒ 成年人恒不被拴;
 *   孩子阶段(`stage === 'CHILD'`)恒被拴,与 `leashAll` 无关。原居民内核不传第三参,所以逐位不变。
 *   本文件钉「缺省 = 旧行为」:
 *     · 同一夹具(一位居民、身边有三个资源点与两只一级怪、一位远处的玩家)跑 4800 拍:
 *       ADULT / CHILD 各一遍,「不传第三参」与「传 `{}` / `{ leashAll: false }`」的位置 + 行为链、stateHash 逐位相同;
 *     · 「不传第三参」的两条哈希与**改前代码实测的常量**逐位相同(PIN,取自基线树 /tmp/cr5impl_base@3ff132c,不是补丁树);
 *     · CHILD 的口径不被第三参改写:`leashAll: false` 解不开 CHILD,`leashAll: true` 对 CHILD 是恒等 ——
 *       「拴绳」是 `stage === 'CHILD' || leashAll === true` 的并集,不是由第三参说了算。
 *   本文件在基线树上是**绿**的(钉旧行为:基线内核不读第三参),牙在变异里:谁把缺省改成非恒不拴、或让 `leashAll` 压过 CHILD,这里变红。
 * ```
 *
 * 运行:`node tests/WS-FND-620-child-tether-default.test.ts`(Node 24 直接跑 .ts)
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

/* ═════════════════════ 夹具:一位居民、家在 (70,70),身边有三个资源点与两只一级怪 ═════════════════════ */

const HOME: Pt = { x: 70, y: 70 };
const CX = HOME.x + 0.5;
const CY = HOME.y + 0.5;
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
/** 玩家站在家正南 40 格:离居民 > 社交距离 24、< 近处距离 48 ⇒ 居民走近处逐拍模拟,但不会去搭话。 */
const PLAYERS = (): { id: string; x: number; y: number }[] => [{ id: 'p1', x: CX, y: CY + 40 }];

function scenario(stage: NpcStage, opts?: { leashAll?: unknown }) {
  return run({ homes: [HOME], stage: () => stage, world: { res: RES, mobs: MOBS, players: PLAYERS }, ticks: 4800, opts });
}

/** 改前代码(基线树 /tmp/cr5impl_base@3ff132c)实测的哈希:不传第三参时的 ADULT / CHILD 位置 + 行为链与 stateHash。
 *  adultPos 在 2c1517fa(含主干 7682af72)上重钉:e00995b 有意修了「到家开工后重新计时」,ADULT 走位随之改变;
 *  撤掉那处修复 ⇒ 旧值 5cae3fd2… 复原。其余三项未变。 */
const PIN = {
  adultPos: '94783c49ad9f8f8aa8aa899d3b23cc267fa827ec39f6afccd9e5698ce7a9f06c',
  adultState: '59d3d929',
  childPos: '89fd13fa99cef6cf8e60d4292e34767dc0e3b73705a51c6e0f6ff45559791522',
  childState: 'a88a5d56',
};

test('FND620-1 前置:家点中心 = 家格 + 0.5;ADULT 在这个夹具里会采集也会狩猎(判据不是在一个无事可做的世界里空转)', () => {
  const r = scenario('ADULT');
  const v = r.sim.agentViews()[0]!;
  eq([v.homeX, v.homeY], [CX, CY], '家点中心');
  ok(r.w.harvested.size >= 1, `ADULT 采到了资源:${[...r.w.harvested].join(',')}`);
  ok(r.w.hunts.length >= 1, `ADULT 打了怪:${r.w.hunts.join(',')}`);
});

test('FND620-2 缺省 = 恒不拴:ADULT / CHILD 各一遍,不传第三参与传 {} / { leashAll: false } 的位置 + 行为链、stateHash 逐位相同', () => {
  for (const stage of ['ADULT', 'CHILD'] as const) {
    const none = scenario(stage);
    const variants: [string, { leashAll?: unknown }][] = [['{}', {}], ['{ leashAll: false }', { leashAll: false }]];
    for (const [name, opts] of variants) {
      const off = scenario(stage, opts);
      eq(off.posHash, none.posHash, `${stage}:${name} 与不传第三参的位置 + 行为链相同`);
      eq(off.stateHash, none.stateHash, `${stage}:${name} 与不传第三参的 stateHash 相同`);
    }
  }
});

test('FND620-3 缺省路径与改前逐位相同:不传第三参时的 ADULT / CHILD 哈希 = 基线实测常量', () => {
  const adult = scenario('ADULT');
  const child = scenario('CHILD');
  eq(adult.posHash, PIN.adultPos, 'ADULT 位置 + 行为链与改前相同');
  eq(adult.stateHash, PIN.adultState, 'ADULT stateHash 与改前相同');
  eq(child.posHash, PIN.childPos, 'CHILD 位置 + 行为链与改前相同');
  eq(child.stateHash, PIN.childState, 'CHILD stateHash 与改前相同');
});

test('FND620-4 CHILD 的口径不被第三参改写:{ leashAll: false } 解不开 CHILD、{ leashAll: true } 对 CHILD 是恒等', () => {
  const none = scenario('CHILD');
  const off = scenario('CHILD', { leashAll: false });
  const on = scenario('CHILD', { leashAll: true });
  eq(off.posHash, none.posHash, 'CHILD + { leashAll: false }:与不传第三参相同(第三参不能把孩子放出绳外)');
  eq(on.posHash, none.posHash, 'CHILD + { leashAll: true }:与不传第三参相同(CHILD 本来就被拴)');
  eq(on.stateHash, none.stateHash, 'CHILD + { leashAll: true }:stateHash 相同');
  ok(off.maxFromHome[0]! <= NPC_CHILD_HOME_RADIUS + 1e-6, `CHILD + { leashAll: false } 离家最远 ${off.maxFromHome[0]!.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(none.maxFromHome[0]! > 2, `CHILD 确实在活动(离家最远 ${none.maxFromHome[0]!.toFixed(2)})`);
});

report('WS-FND-620-child-tether-default');

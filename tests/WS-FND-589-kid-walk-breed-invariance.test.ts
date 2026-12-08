/**
 * WS-FND-589 · walk 车道:孩子走起来之后,同种子下的繁衍与席位更替结果与改前逐位相同。
 *
 * ## 口径
 * ```text
 *   繁衍调度者的输入(`residents()`、名册、随机流 `seed ^ 0x62726564`)全都只来自原居民那个内核与持久库的行,
 *   孩子内核既不进 `residents()`、也不碰调度者的随机流,所以孩子走不走都不该改变:
 *     出生时刻、谁和谁生、孩子 id、床位、双亲、性状 / 基因、成年时刻、退隐时刻、谁继任与何时更替、学徒、史册与归档
 *   夹具:六位居民(同 WS-FND-586)、一间带两张床的屋、持久库(内存实现)+ breed、没有采集 / 狩猎口
 *     ⇒ 孩子与大人之间没有共享状态,孩子走动只多写每个孩子行的 `state.brain`(摘要里剔除它)。
 *   每个游戏日一个周期,跑 DAYS 个游戏日;每个周期之后对「全库」取摘要并滚进一条哈希链:
 *     在世行(剔除 `state.brain`)、各自库存、最新一条史册、最新一条归档、调度者计数;轨迹末尾再取一次全量快照。
 *   常量(`PIN`)是**改前代码(基线 1ff5069)实测**的:同一份夹具在没有孩子内核的代码上跑出来的读数。
 *   有采集口且孩子与大人争同一格时,原居民轨迹不可能与改前逐位相同(共用预订表),那一支不在本文件范围,见 findings。
 * ```
 *
 * ## 守的是
 *   1  ★ 轨迹与改前逐位相同:逐周期摘要链、末尾全量快照、调度者的出生 / 成年 / 退隐 / 更替计数都等于改前实测常量;
 *      且轨迹里真的有出生、成年、退隐与席位更替(防「轨迹空」的空判据)
 *   2  同种子两次逐位相同(含孩子的位置链);换种子轨迹就不同;孩子真的进过位置表、真的在走(防「孩子没走」的空判据)
 *   3  调度者的 residents() 只看原居民内核:孩子长成大人、孩子内核已知他成年之后,他不进同住分组,
 *      与任何人都没有亲密度行(1 里的摘要不含关系行,孩子误进分组只会多写亲密度行,看不见;变异 W33 钉它)
 *
 * 运行:`node tests/WS-FND-589-kid-walk-breed-invariance.test.ts`(Node 24 直接跑 .ts)
 */

import { createHash } from 'node:crypto';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { AFFINITY_PER_CYCLE, BREED_DRIVER_INTERVAL_MS } from '../server/src/npc/breed_driver.ts';
import { BREED_FOOD_COST, GAME_DAY_MS, withBreedState } from '../server/src/npc/npc_breed.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';

const ROOM = 'r_walk_589';
const SEED = 589;
const OTHER_SEED = 5890;
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;
const BERRY = 121;
const BED1 = 517;
const BED2 = 518;
/** 游戏日数:够长到出生、成年(3 日)、退隐(30 日)与席位更替(最早约 270 日)都发生。 */
const DAYS = 1500;
/** 每个周期之间走多少个内核拍(孩子在这期间巡逻;调度者只在第一拍到点)。 */
const BEATS = 20;

type Cell = { x: number; y: number };

/** 六位居民,家点同 WS-FND-586(五位在屋子 16 格以内,npc_w_p 在镇上)。 */
const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
const IN_HOUSE = ['npc_w_a', 'npc_w_b', 'npc_w_c', 'npc_w_d', 'npc_w_e'];

/** 极简世界:只有越界即阻挡;一位玩家站在居民堆里;没有采集 / 狩猎口。 */
function mkWorld(): NpcLiveWorld {
  return {
    mapSize: () => WSIZE,
    townCenter: () => ({ x: 20, y: 20 }),
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE;
    },
  };
}

function rect(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}
/** 内部 13×13、左上内角 (100,100) ⇒ 民居 `room@100,100`;床位 `bed@104,104#0`、`bed@108,104#0`、`bed@108,104#1`。 */
const HOUSE = rect(100, 100, 112, 112);
const BEDS = new Map<string, number>([['104,104', BED1], ['108,104', BED2]]);

/**
 * 键序规范化的 JSON(每层对象的键按名字排序,数组顺序不动)。内存库保持插入顺序,
 * 判据拿它做逐字节比对时不依赖键的插入次序。
 */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x !== null && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
    : x));
}

/** 剔除 `state.brain`:孩子走动之后每个孩子行多一份脑状态,这是「孩子走起来」的直接后果,不属于繁衍结果。 */
function withoutBrain(r: NpcRow): NpcRow {
  const state: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r.state)) if (k !== 'brain') state[k] = v;
  return { ...r, state };
}

/** 全库快照(剔除脑状态):在世行、库存、全部归档、全部史册。 */
function fullSnap(store: LivingWorldStore): string {
  return canon({
    rows: store.listNpcs(ROOM).map((r) => ({ r: withoutBrain(r), items: store.npcItems(r.npcId) })),
    gen: store.listGenealogy(ROOM, 1_000_000),
    chron: store.listChronicle(ROOM, 1_000_000),
  });
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 24);

interface Trace {
  /** 逐周期摘要链(只含繁衍 / 更替的结果,不含孩子的位置)。 */
  digest: string;
  /** 轨迹末尾的全量快照摘要。 */
  final: string;
  stats: { births: number; grown: number; retired: number; successions: number; errors: number };
  /** 逐周期位置表的链(含孩子的位置):只用来判「同种子两次相同」,不与改前比。 */
  posChain: string;
  /** 位置表曾经出现过的最大人数(原居民 6 + 同时在世的孩子)。 */
  maxPositions: number;
  /** 孩子位置在相邻两个周期之间变过几次。 */
  kidMoves: number;
}

function runTrajectory(seed: number): Trace {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const live = createNpcLive(mkWorld(), DEFS, ROOM, seed, store, {
    houses: () => [HOUSE],
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: () => { /* 判据只看库与位置表 */ },
  });
  let frame = 0;
  const walk = (n: number): void => {
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
  };
  for (const d of DEFS) store.adjustNpcItem(d.id, BERRY, BREED_FOOD_COST * 400);
  for (const a of IN_HOUSE) {
    for (const b of IN_HOUSE) {
      if (a !== b) store.upsertRelation({ npcId: a, targetId: b, targetType: 'NPC', affinity: 80, trust: 0, memorySummary: '' });
    }
  }
  walk(1);
  const h = createHash('sha256');
  const pc = createHash('sha256');
  let maxPositions = 0;
  let kidMoves = 0;
  let prev = new Map<string, string>();
  for (let d = 0; d < DAYS; d += 1) {
    clock.t += GAME_DAY_MS;
    walk(BEATS);
    const s = live.breedStats()!;
    h.update(canon([
      { births: s.births, grown: s.grown, retired: s.retired, successions: s.successions, errors: s.errors },
      store.listNpcs(ROOM).map((r) => ({ r: withoutBrain(r), items: store.npcItems(r.npcId) })),
      store.listChronicle(ROOM, 1),
      store.listGenealogy(ROOM, 1),
    ]));
    const pos = live.positions();
    pc.update(JSON.stringify(pos));
    if (pos.length > maxPositions) maxPositions = pos.length;
    const cur = new Map(pos.slice(DEFS.length).map((p) => [p.id, `${p.x},${p.y}`]));
    for (const [id, at] of cur) {
      const before = prev.get(id);
      if (before !== undefined && before !== at) kidMoves += 1;
    }
    prev = cur;
  }
  const s = live.breedStats()!;
  return {
    digest: h.digest('hex').slice(0, 24),
    final: sha(fullSnap(store)),
    stats: { births: s.births, grown: s.grown, retired: s.retired, successions: s.successions, errors: s.errors },
    posChain: pc.digest('hex').slice(0, 24),
    maxPositions,
    kidMoves,
  };
}

/** 改前代码(基线 1ff5069)实测:同一份夹具、种子 589、没有孩子内核。 */
const PIN = {
  digest: '3f7abf5664c8162881579a64',
  final: 'c051f7d17136c62891b352b0',
  stats: { births: 47, grown: 47, retired: 46, successions: 10, errors: 0 },
};

/* ---------- 断言 ---------- */

test('FND589-1 同种子的繁衍与更替轨迹与改前逐位相同:逐周期摘要链、全量快照、出生 / 成年 / 退隐 / 更替计数;且轨迹里真有这些事', () => {
  const t = runTrajectory(SEED);
  eq(t.stats.errors, 0, '前置:调度者没有出错');
  ok(t.stats.births >= 10, `前置:轨迹里出生 ≥ 10(实测 ${t.stats.births})`);
  ok(t.stats.grown >= 5, `前置:有孩子长成大人 ≥ 5(实测 ${t.stats.grown})`);
  ok(t.stats.retired >= 3, `前置:有孩子满龄退隐 ≥ 3(实测 ${t.stats.retired})`);
  ok(t.stats.successions >= 1, `前置:有席位更替 ≥ 1(实测 ${t.stats.successions})`);
  eq(t.stats, PIN.stats, '出生 / 成年 / 退隐 / 更替 / 错误计数与改前相同');
  eq(t.digest, PIN.digest, '逐周期摘要链与改前逐位相同');
  eq(t.final, PIN.final, '轨迹末尾的全量快照与改前逐位相同');
});

test('FND589-2 同种子两次逐位相同(含孩子的位置链);换种子轨迹就不同;孩子真的进过位置表、真的在走', () => {
  const a = runTrajectory(SEED);
  const b = runTrajectory(SEED);
  eq(b.digest, a.digest, '同种子两次:逐周期摘要链逐位相同');
  eq(b.final, a.final, '同种子两次:全量快照逐位相同');
  eq(b.posChain, a.posChain, '同种子两次:含孩子的位置链逐位相同');
  const c = runTrajectory(OTHER_SEED);
  ok(c.digest !== a.digest, '换种子:摘要链就不同(摘要不是恒定值)');
  ok(c.posChain !== a.posChain, '换种子:位置链就不同');
  ok(a.maxPositions > DEFS.length, `孩子进过位置表(最多 ${a.maxPositions} 位 > 原居民 ${DEFS.length})`);
  ok(a.kidMoves >= 100, `孩子在走:相邻周期之间位置变过 ${a.kidMoves} 次(≥ 100)`);
});

test('FND589-3 调度者的 residents() 只看原居民内核:库里已成年的孩子入册走动后,不进同住分组,与任何人都没有亲密度行', () => {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const KID = 'npc_kid_adult';
  /* 直接种成年的孩子:孩子内核载入时他的视图阶段就是 ADULT、家点是屋里的床格,误进 `housingGroups` 就会被当成同住成年人。 */
  store.upsertNpc({
    npcId: KID, roomId: ROOM, name: '成年孩子', stage: 'ADULT', level: 1, xp: 0,
    classes: {}, traits: [], parents: [], homeRoomId: null,
    state: withBreedState({}, { bornAtMs: T0 - 5 * GAME_DAY_MS, bed: { homeRoomId: 'room@100,100', bedKey: 'bed@104,104#0' } }),
  });
  const live = createNpcLive(mkWorld(), DEFS, ROOM, SEED, store, {
    houses: () => [HOUSE],
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: () => { /* 判据只看库 */ },
  });
  let frame = 0;
  const walk = (n: number): void => {
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
  };
  eq(live.positions().map((p) => p.id), [...DEFS.map((d) => d.id), KID], '前置:成年的孩子在位置表里(孩子内核认他)');
  walk(1);
  const CYCLES = 5;
  for (let i = 0; i < CYCLES; i += 1) { clock.t += BREED_DRIVER_INTERVAL_MS; walk(1); }
  walk(40);
  const s = live.breedStats()!;
  eq([s.cycles, s.births, s.errors], [CYCLES, 0, 0], '前置:跑了 5 个周期、没有出生、没有错误');
  eq(store.getRelation('npc_w_a', 'npc_w_b')?.affinity, CYCLES * AFFINITY_PER_CYCLE, '正对照:屋里的原居民同住,每周期互加亲密度(分组确实形成了)');
  for (const d of DEFS) {
    eq(store.getRelation(KID, d.id), null, `孩子 → ${d.id}:没有亲密度行`);
    eq(store.getRelation(d.id, KID), null, `${d.id} → 孩子:没有亲密度行`);
  }
});

report('WS-FND-589-kid-walk-breed-invariance');

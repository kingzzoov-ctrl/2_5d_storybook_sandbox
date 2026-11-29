/**
 * WS-FND-212 · 受控繁衍(`server/src/npc/npc_breed.ts` 的 `tryBreed`)。
 *
 * 守的是「繁衍不能刷人口、不能刷物资」:
 *  - 七道闸各有「差一点就合规」的边界反例(人口 / 亲密度 79 / 冷却差 1 毫秒 / 食物差 1 件 …);
 *  - 一切 store 写入在同一个事务里,床位预订在事务外却「全成或全不成」(故障注入逐步验证);
 *  - 子代不发出生物资,双亲的食物真实扣除;`state.brain`(快脑)绝不被覆盖;
 *  - 同种子同输入 ⇒ 结果哈希相同。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-212-npc-breed.test.ts`
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import type { ItemStack, LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { ITEM_LIST } from '../shared/constants/items.ts';
import { ItemCategory } from '../shared/types/entities.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import {
  BREED_CLASS_INHERIT_XP, BREED_COOLDOWN_MS, BREED_FOOD_COST, BREED_GATE_OF, BREED_GENE_MUTATION_SPAN,
  BREED_MIN_AFFINITY, BREED_TRAIT_POOL, GAME_DAY_MS, activePopulation, estateHolderId, isFoodDef, isFoodItem,
  readBreedState, tryBreed,
  type BedRef, type BreedRejectReason, type BreedResult, type BreedWorldPort,
} from '../server/src/npc/npc_breed.ts';

/* ═════════════════════ 夹具:确定性假世界 + 小村落 ═════════════════════ */

const ROOM = 'room_a';
/** 露水甜莓(value 10):最便宜的育儿食物。 */
const BERRY = 121;
/** 暖松原木:不是食物,用来证明「非食物不能抵育儿消耗」。 */
const LOG = 101;
const T0 = 100 * 1_200_000;

interface FakeBed { roomId: string; homeRoomId: string; bedKey: string; taken: boolean }

/**
 * 假世界:床位按 bedKey 字典序给出第一张空床(确定性);健康 / 战斗 / 互动时间全由测试摆放。
 * 它放在测试里而不是产品代码里 —— 产品侧的端口实现是第二波接线的事。
 */
class FakeWorld implements BreedWorldPort {
  readonly beds: FakeBed[];
  readonly unhealthy = new Set<string>();
  readonly fighting = new Set<string>();
  readonly interaction = new Map<string, number>();
  reserveCalls = 0;
  releaseCalls = 0;

  constructor(roomId: string, bedCount: number) {
    this.beds = Array.from({ length: bedCount }, (_, i) => ({
      roomId, homeRoomId: `house_${i % 3}`, bedKey: `bed_${String(i).padStart(3, '0')}`, taken: false,
    }));
  }

  findFreeBed(roomId: string): BedRef | null {
    const b = this.beds.find((x) => x.roomId === roomId && !x.taken);
    return b === undefined ? null : { homeRoomId: b.homeRoomId, bedKey: b.bedKey };
  }
  reserveBed(bed: BedRef): boolean {
    const b = this.beds.find((x) => x.bedKey === bed.bedKey);
    if (b === undefined || b.taken) return false;
    b.taken = true;
    this.reserveCalls++;
    return true;
  }
  releaseBed(bed: BedRef): void {
    const b = this.beds.find((x) => x.bedKey === bed.bedKey);
    if (b !== undefined) b.taken = false;
    this.releaseCalls++;
  }
  isHealthy(npcId: string): boolean { return !this.unhealthy.has(npcId); }
  isInCombat(npcId: string): boolean { return this.fighting.has(npcId); }
  lastPlayerInteractionMs(npcId: string): number | null { return this.interaction.get(npcId) ?? null; }

  freeBeds(): number { return this.beds.filter((b) => !b.taken).length; }
}

function mkNpc(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 5, xp: 0,
    classes: { SWORDSMAN: 100 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

function relate(store: LivingWorldStore, from: string, to: string, affinity: number): void {
  store.upsertNpc(store.getNpc(from) ?? mkNpc(from));
  store.upsertRelation({ npcId: from, targetId: to, targetType: 'NPC', affinity, trust: 0, memorySummary: '' });
}

/** 一对合规的双亲:亲密度双向 80,食物合计刚好 `BREED_FOOD_COST` 件(A 多一件时向上取整)。 */
function seedCouple(store: LivingWorldStore): void {
  store.upsertNpc(mkNpc('npc_a'));
  store.upsertNpc(mkNpc('npc_b'));
  relate(store, 'npc_a', 'npc_b', 80);
  relate(store, 'npc_b', 'npc_a', 80);
  store.adjustNpcItem('npc_a', BERRY, Math.ceil(BREED_FOOD_COST / 2));
  store.adjustNpcItem('npc_b', BERRY, Math.floor(BREED_FOOD_COST / 2));
}

/** 补路人甲到房内活跃人口恰为 `total`(双亲已计入)。 */
function fillTo(store: LivingWorldStore, total: number): void {
  let i = 0;
  while (activePopulation(store, ROOM) < total) {
    store.upsertNpc(mkNpc(`npc_f${String(i++).padStart(3, '0')}`));
  }
}

function snapshotOf(store: LivingWorldStore): string {
  const npcs = store.listNpcs(ROOM);
  const gen = store.listGenealogy(ROOM, 10_000);
  const holders = [...new Set([...npcs.map((n) => n.npcId), ...gen.map((g) => g.npcId), estateHolderId(ROOM)])].sort();
  return JSON.stringify({
    npcs,
    genealogy: gen,
    items: holders.map((h) => [h, store.npcItems(h)]),
    rel: [store.getRelation('npc_a', 'npc_b'), store.getRelation('npc_b', 'npc_a')],
  });
}

function sha(s: string): string { return createHash('sha256').update(s).digest('hex'); }

function input(over: Partial<{ nowMs: number; seed: number; aId: string; bId: string }> = {}) {
  return {
    roomId: ROOM, aId: over.aId ?? 'npc_a', bId: over.bId ?? 'npc_b',
    nowMs: over.nowMs ?? T0, rng: mulberry32(over.seed ?? 1),
  };
}

/* ═════════════════════ 闸 1:人口余量 ═════════════════════ */

test('FND212-1 人口边界:23 → 24 放行,24 → 25 拒绝;RETIRED 行不占名额', () => {
  const cap = LIVING_NPC_MAX_ACTIVE;

  /* 差 1 个名额就满:房内 cap-1 人(含双亲)⇒ 放行,繁衍后恰好 cap 人。 */
  const s1 = createMemoryLivingWorldStore();
  const w1 = new FakeWorld(ROOM, 4);
  seedCouple(s1);
  fillTo(s1, cap - 1);
  eq(activePopulation(s1, ROOM), cap - 1, '前置:cap-1 人');
  const r1 = tryBreed(s1, w1, input());
  ok(r1.ok, `cap-1 人应放行,实得 ${JSON.stringify(r1)}`);
  eq(activePopulation(s1, ROOM), cap, '繁衍后恰好满额');

  /* 满额:cap 人 ⇒ 拒绝,原因是人口,闸序号 1,store 与床位原样。 */
  const s2 = createMemoryLivingWorldStore();
  const w2 = new FakeWorld(ROOM, 4);
  seedCouple(s2);
  fillTo(s2, cap);
  const before = snapshotOf(s2);
  const r2 = tryBreed(s2, w2, input());
  eq(r2.ok, false, '满额必须拒绝');
  if (!r2.ok) eq(r2.reason, 'POPULATION_FULL');
  eq(snapshotOf(s2), before, '拒绝后 store 逐字节不变');
  eq(w2.freeBeds(), 4, '拒绝后没有任何床位被占');
  eq(w2.reserveCalls, 0, '人口闸在床位预订之前,不许碰床位');

  /* RETIRED 行不占名额:cap 行里有一行是 RETIRED ⇒ 活跃只有 cap-1 ⇒ 放行。 */
  const s3 = createMemoryLivingWorldStore();
  const w3 = new FakeWorld(ROOM, 4);
  seedCouple(s3);
  fillTo(s3, cap - 1);
  s3.upsertNpc(mkNpc('npc_retired', { stage: 'RETIRED' }));
  eq(s3.listNpcs(ROOM).length, cap, '前置:总行数 = cap');
  eq(activePopulation(s3, ROOM), cap - 1, 'RETIRED 不计入活跃');
  ok(tryBreed(s3, w3, input()).ok, 'RETIRED 行不占名额,应放行');
});

/* ═════════════════════ 通用小工具 ═════════════════════ */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function scene(beds = 4): { store: LivingWorldStore; world: FakeWorld } {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(ROOM, beds);
  seedCouple(store);
  return { store, world };
}

/** 断言被拒:原因与闸序号都对。 */
function expectReject(r: BreedResult, reason: BreedRejectReason, msg: string): void {
  if (r.ok) throw new Error(`${msg}:应被拒绝(${reason}),实得放行 ${r.child.npcId}`);
  eq(r.reason, reason, `${msg}:拒绝原因`);
  eq(r.gate, BREED_GATE_OF[reason], `${msg}:闸序号`);
}

/** 拒绝必须不留痕:store 逐字节不变,床位一张没动。 */
function expectNoTrace(store: LivingWorldStore, world: FakeWorld, before: string, beds: number, msg: string): void {
  eq(snapshotOf(store), before, `${msg}:拒绝后 store 逐字节不变`);
  eq(world.reserveCalls, 0, `${msg}:拒绝不许碰床位`);
  eq(world.freeBeds(), beds, `${msg}:床位原样`);
}

/** 物品总账:房内所有 NPC(含已归档者名下)与遗产池,itemId → 件数。 */
function ledger(store: LivingWorldStore): Map<number, number> {
  const holders = new Set<string>([estateHolderId(ROOM)]);
  for (const n of store.listNpcs(ROOM)) holders.add(n.npcId);
  for (const g of store.listGenealogy(ROOM, 100_000)) holders.add(g.npcId);
  const out = new Map<number, number>();
  for (const h of [...holders].sort()) {
    for (const s of store.npcItems(h)) out.set(s.itemId, (out.get(s.itemId) ?? 0) + s.count);
  }
  return out;
}

/** 总账只因"被扣的食物"而减少,任何物品都没有凭空增加。 */
function expectConserved(
  before: Map<number, number>, after: Map<number, number>, consumed: readonly ItemStack[], msg: string,
): void {
  const gone = new Map(consumed.map((s): [number, number] => [s.itemId, s.count]));
  for (const id of new Set([...before.keys(), ...after.keys(), ...gone.keys()])) {
    eq((before.get(id) ?? 0) - (after.get(id) ?? 0), gone.get(id) ?? 0, `${msg}:物品 ${id} 的账`);
  }
}

/* ═════════════════════ 闸 1 补充:孩童占名额、别房不占 ═════════════════════ */

test('FND212-1b CHILD 也占名额;别的房间的人口不挤占本房', () => {
  const { store, world } = scene();
  for (let i = 0; i < LIVING_NPC_MAX_ACTIVE - 2; i++) {
    store.upsertNpc(mkNpc(`npc_c${String(i).padStart(3, '0')}`, { stage: 'CHILD' }));
  }
  eq(activePopulation(store, ROOM), LIVING_NPC_MAX_ACTIVE, '前置:满额');
  const before = snapshotOf(store);
  expectReject(tryBreed(store, world, input()), 'POPULATION_FULL', '孩童占名额');
  expectNoTrace(store, world, before, 4, '孩童占名额');

  const other = scene();
  for (let i = 0; i < LIVING_NPC_MAX_ACTIVE + 5; i++) {
    other.store.upsertNpc(mkNpc(`npc_o${i}`, { roomId: 'room_other' }));
  }
  ok(tryBreed(other.store, other.world, input()).ok, '别的房间的人口不挤占本房');
});

/* ═════════════════════ 闸 2:双亲资格 ═════════════════════ */

test('FND212-2 闸 2 双亲资格:同一人 / 缺席 / 他房 / 未成年 / 近亲 一律拒绝;半血缘与祖孙不拦', () => {
  {
    const { store, world } = scene();
    const before = snapshotOf(store);
    expectReject(tryBreed(store, world, input({ bId: 'npc_a' })), 'SAME_NPC', '自己配自己');
    expectReject(tryBreed(store, world, input({ bId: 'npc_ghost' })), 'PARENT_NOT_FOUND', '对方不存在');
    expectReject(tryBreed(store, world, input({ aId: 'npc_ghost' })), 'PARENT_NOT_FOUND', '己方不存在');
    expectNoTrace(store, world, before, 4, '缺席');
  }
  {
    const { store, world } = scene();
    store.upsertNpc(mkNpc('npc_b', { roomId: 'room_other' }));
    expectReject(tryBreed(store, world, input()), 'PARENT_NOT_FOUND', '对方在别的房间');
  }
  for (const stage of ['CHILD', 'RETIRED'] as const) {
    for (const who of ['npc_a', 'npc_b']) {
      const { store, world } = scene();
      store.upsertNpc(mkNpc(who, { stage }));
      expectReject(tryBreed(store, world, input()), 'PARENT_NOT_ADULT', `${who} 是 ${stage}`);
    }
  }
  /* 近亲 1:父母—子女,两个方向 */
  {
    const { store, world } = scene();
    store.upsertNpc(mkNpc('npc_a', { parents: ['npc_b', 'npc_x'] }));
    expectReject(tryBreed(store, world, input()), 'CLOSE_KIN', 'B 是 A 的双亲');
    expectReject(tryBreed(store, world, input({ aId: 'npc_b', bId: 'npc_a' })), 'CLOSE_KIN', '参数对调结果相同');
  }
  /* 近亲 2:同父同母(双亲次序不同也算) */
  {
    const { store, world } = scene();
    store.upsertNpc(mkNpc('npc_a', { parents: ['npc_p', 'npc_q'] }));
    store.upsertNpc(mkNpc('npc_b', { parents: ['npc_q', 'npc_p'] }));
    expectReject(tryBreed(store, world, input()), 'CLOSE_KIN', '同父同母');
  }
  /* 差一点的反例:只共一位双亲(半血缘)不拦 —— 设计决定,汇报里列为待确认 */
  {
    const { store, world } = scene();
    store.upsertNpc(mkNpc('npc_a', { parents: ['npc_p', 'npc_q'] }));
    store.upsertNpc(mkNpc('npc_b', { parents: ['npc_p', 'npc_r'] }));
    ok(tryBreed(store, world, input()).ok, '半血缘不拦(设计决定)');
  }
  /* 祖孙不拦(同上):A 的双亲之一 m 是 B 的子女 */
  {
    const { store, world } = scene();
    store.upsertNpc(mkNpc('npc_m', { parents: ['npc_b', 'npc_w'] }));
    store.upsertNpc(mkNpc('npc_a', { parents: ['npc_m', 'npc_n'] }));
    ok(tryBreed(store, world, input()).ok, '祖孙不拦(设计决定)');
  }
  /* 完全无亲缘放行 */
  {
    const { store, world } = scene();
    store.upsertNpc(mkNpc('npc_a', { parents: ['npc_p', 'npc_q'] }));
    store.upsertNpc(mkNpc('npc_b', { parents: ['npc_y', 'npc_z'] }));
    ok(tryBreed(store, world, input()).ok, '无亲缘应放行');
  }
});

/* ═════════════════════ 闸 3:亲密度 ═════════════════════ */

test('FND212-3 闸 3 亲密度:79 拒绝、80 放行;双向都要够;缺行按 0', () => {
  eq(BREED_MIN_AFFINITY, 80, '门槛取自设计文档 §3.4');
  const cases: Array<[number, number, boolean, string]> = [
    [80, 80, true, '双向 80 刚好'],
    [100, 95, true, '高于门槛'],
    [79, 80, false, 'A→B 差 1'],
    [80, 79, false, 'B→A 差 1'],
    [79, 79, false, '双向差 1'],
    [0, 80, false, '单向有感情不算'],
  ];
  for (const [ab, ba, expectOk, label] of cases) {
    const { store, world } = scene();
    relate(store, 'npc_a', 'npc_b', ab);
    relate(store, 'npc_b', 'npc_a', ba);
    const before = snapshotOf(store);
    const r = tryBreed(store, world, input());
    if (expectOk) ok(r.ok, `${label} 应放行,实得 ${JSON.stringify(r)}`);
    else {
      expectReject(r, 'AFFINITY_TOO_LOW', label);
      expectNoTrace(store, world, before, 4, label);
    }
  }
  /* 缺关系行按 0:完全没有往来 / 只有一个方向的行 */
  {
    const store = createMemoryLivingWorldStore();
    const world = new FakeWorld(ROOM, 4);
    store.upsertNpc(mkNpc('npc_a'));
    store.upsertNpc(mkNpc('npc_b'));
    store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
    expectReject(tryBreed(store, world, input()), 'AFFINITY_TOO_LOW', '没有任何关系行');
    relate(store, 'npc_a', 'npc_b', 99);
    expectReject(tryBreed(store, world, input()), 'AFFINITY_TOO_LOW', '只有 A→B 一行');
  }
});

/* ═════════════════════ 闸 4:健康与战斗 ═════════════════════ */

test('FND212-4 闸 4 状态:任一方不健康 / 战斗中都拒绝', () => {
  for (const who of ['npc_a', 'npc_b']) {
    {
      const { store, world } = scene();
      world.unhealthy.add(who);
      const before = snapshotOf(store);
      expectReject(tryBreed(store, world, input()), 'NOT_HEALTHY', `${who} 不健康`);
      expectNoTrace(store, world, before, 4, `${who} 不健康`);
    }
    {
      const { store, world } = scene();
      world.fighting.add(who);
      const before = snapshotOf(store);
      expectReject(tryBreed(store, world, input()), 'IN_COMBAT', `${who} 在战斗`);
      expectNoTrace(store, world, before, 4, `${who} 在战斗`);
    }
  }
  const { store, world } = scene();
  ok(tryBreed(store, world, input()).ok, '健康且不战斗应放行');
});

/* ═════════════════════ 闸 5:冷却 ═════════════════════ */

test('FND212-5 闸 5 冷却:差 1 毫秒拒绝、刚好满期放行;任一方在冷却都拒绝;从未繁衍不受限', () => {
  eq(BREED_COOLDOWN_MS, 7 * GAME_DAY_MS, '冷却 = 游戏内 7 天');
  const last = T0;
  for (const who of ['npc_a', 'npc_b']) {
    for (const [dt, expectOk] of [[BREED_COOLDOWN_MS - 1, false], [BREED_COOLDOWN_MS, true]] as const) {
      const { store, world } = scene();
      const row = store.getNpc(who);
      if (row === null) throw new Error('前置:双亲应存在');
      store.upsertNpc({ ...row, state: { ...row.state, breed: { lastBredAtMs: last } } });
      const before = snapshotOf(store);
      const r = tryBreed(store, world, input({ nowMs: last + dt }));
      if (expectOk) ok(r.ok, `${who} 冷却满 ${dt}ms 应放行,实得 ${JSON.stringify(r)}`);
      else {
        expectReject(r, 'COOLDOWN', `${who} 冷却差 1 毫秒`);
        expectNoTrace(store, world, before, 4, `${who} 冷却差 1 毫秒`);
      }
    }
  }
  const { store, world } = scene();
  ok(tryBreed(store, world, input({ nowMs: 0 })).ok, '从未繁衍过的双亲不受冷却限制(nowMs=0 也放行)');
});

/* ═════════════════════ 闸 6:居住 ═════════════════════ */

class RacyWorld extends FakeWorld {
  /** 模拟"查询与占位之间世界变了":查得到床,订不上。 */
  reserveBed(_bed: BedRef): boolean { return false; }
}

test('FND212-6 闸 6 居住:没有空床拒绝;被人抢先订走也拒绝且不放走别人的床', () => {
  {
    const { store, world } = scene(0);
    const before = snapshotOf(store);
    expectReject(tryBreed(store, world, input()), 'NO_BED', '一张床都没有');
    expectNoTrace(store, world, before, 0, '一张床都没有');
  }
  /* 差一张床:1 张床够生一个;第二个(冷却已过、食物补足)就没床了 */
  {
    const { store, world } = scene(1);
    const first = tryBreed(store, world, input());
    ok(first.ok, '只剩 1 张床也应放行');
    eq(world.freeBeds(), 0, '床被子代占住');
    store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
    const before = snapshotOf(store);
    expectReject(tryBreed(store, world, input({ nowMs: T0 + BREED_COOLDOWN_MS })), 'NO_BED', '床已被第一个子代占住');
    eq(snapshotOf(store), before, '拒绝后 store 不变');
  }
  {
    const store = createMemoryLivingWorldStore();
    const world = new RacyWorld(ROOM, 4);
    seedCouple(store);
    const before = snapshotOf(store);
    expectReject(tryBreed(store, world, input()), 'NO_BED', '预订被抢');
    eq(snapshotOf(store), before, '预订失败后 store 不变');
    eq(world.releaseCalls, 0, '没订成就不许 release —— 否则会把别人订下的床放走');
  }
});

/* ═════════════════════ 闸 7:食物 ═════════════════════ */

function foodScene(aN: number, bN: number): { store: LivingWorldStore; world: FakeWorld } {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(ROOM, 4);
  store.upsertNpc(mkNpc('npc_a'));
  store.upsertNpc(mkNpc('npc_b'));
  relate(store, 'npc_a', 'npc_b', 80);
  relate(store, 'npc_b', 'npc_a', 80);
  if (aN > 0) store.adjustNpcItem('npc_a', BERRY, aN);
  if (bN > 0) store.adjustNpcItem('npc_b', BERRY, bN);
  return { store, world };
}

test('FND212-7 闸 7 食物:差 1 件拒绝;非食物不抵数;刚好够放行并真实扣除(先 A 后 B,便宜的先用)', () => {
  /* 差 1 件:全在 A / 均分两种分法都拒绝 */
  for (const [aN, bN] of [[BREED_FOOD_COST - 1, 0], [Math.ceil((BREED_FOOD_COST - 1) / 2), Math.floor((BREED_FOOD_COST - 1) / 2)]]) {
    const { store, world } = foodScene(aN, bN);
    const before = snapshotOf(store);
    expectReject(tryBreed(store, world, input()), 'INSUFFICIENT_FOOD', `差 1 件(A=${aN},B=${bN})`);
    expectNoTrace(store, world, before, 4, `差 1 件(A=${aN},B=${bN})`);
  }
  /* 非食物凑数不算:原木、滑溜溜香蕉皮(带"水果"标签的恶作剧道具) */
  {
    const { store, world } = foodScene(BREED_FOOD_COST - 1, 0);
    store.adjustNpcItem('npc_a', LOG, 50);
    store.adjustNpcItem('npc_b', 225, 50);
    expectReject(tryBreed(store, world, input()), 'INSUFFICIENT_FOOD', '非食物凑数');
  }
  /* 刚好够:A 先扣光,不足部分由 B 补;子代不发物资;总账只因扣食物而减少 */
  {
    const aHas = BREED_FOOD_COST - 2;
    const bHas = BREED_FOOD_COST;
    const { store, world } = foodScene(aHas, bHas);
    const before = ledger(store);
    const r = tryBreed(store, world, input());
    if (!r.ok) throw new Error(`刚好够应放行,实得 ${r.reason}`);
    eq(store.npcItems('npc_a'), [], 'A 的食物先被扣光');
    eq(store.npcItems('npc_b'), [{ itemId: BERRY, count: bHas - 2 }], '不足部分由 B 补');
    eq(r.consumed, [{ itemId: BERRY, count: BREED_FOOD_COST }], 'consumed 清单');
    eq(store.npcItems(r.child.npcId), [], '子代库存为空(不发任何出生物资)');
    expectConserved(before, ledger(store), r.consumed, '扣食物');
  }
  /* A 一人够用 ⇒ B 一件不动 */
  {
    const { store, world } = foodScene(BREED_FOOD_COST, BREED_FOOD_COST);
    const r = tryBreed(store, world, input());
    ok(r.ok, 'A 一人够用应放行');
    eq(store.npcItems('npc_b'), [{ itemId: BERRY, count: BREED_FOOD_COST }], 'A 够用时 B 不动');
  }
  /* 便宜的先用:A 同时有甜莓与庆典蛋糕(value 260),蛋糕留着 */
  {
    const { store, world } = foodScene(BREED_FOOD_COST, 0);
    store.adjustNpcItem('npc_a', 613, 1);
    ok(tryBreed(store, world, input()).ok, '放行');
    eq(store.npcItems('npc_a'), [{ itemId: 613, count: 1 }], '先用便宜的食材,贵重料理留着');
  }
});

/* ═════════════════════ 闸序 ═════════════════════ */

test('FND212-8 闸序:多道闸同时不过时报序号最小的一道;逐道修好后原因依次后移', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(ROOM, 0);
  store.upsertNpc(mkNpc('npc_a', { state: { breed: { lastBredAtMs: T0 } } }));
  store.upsertNpc(mkNpc('npc_b', { stage: 'CHILD' }));
  world.unhealthy.add('npc_a');
  world.fighting.add('npc_b');
  fillTo(store, LIVING_NPC_MAX_ACTIVE);

  const seen: number[] = [];
  const step = (nowMs: number, reason: BreedRejectReason, msg: string): void => {
    const r = tryBreed(store, world, input({ nowMs }));
    expectReject(r, reason, msg);
    seen.push(BREED_GATE_OF[reason]);
  };

  step(T0 + 1, 'POPULATION_FULL', '七道闸全不过 ⇒ 先报人口');
  store.upsertNpc(mkNpc('npc_f000', { stage: 'RETIRED' }));
  step(T0 + 1, 'PARENT_NOT_ADULT', '人口过了 ⇒ 报 B 未成年');
  store.upsertNpc(mkNpc('npc_b'));
  step(T0 + 1, 'AFFINITY_TOO_LOW', '双亲过了 ⇒ 报亲密度');
  relate(store, 'npc_a', 'npc_b', 80);
  relate(store, 'npc_b', 'npc_a', 80);
  step(T0 + 1, 'NOT_HEALTHY', '亲密度过了 ⇒ 报不健康');
  world.unhealthy.delete('npc_a');
  step(T0 + 1, 'IN_COMBAT', '健康过了 ⇒ 报战斗');
  world.fighting.delete('npc_b');
  step(T0 + 1, 'COOLDOWN', '状态过了 ⇒ 报冷却');
  step(T0 + BREED_COOLDOWN_MS, 'NO_BED', '冷却过了 ⇒ 报没床');
  world.beds.push({ roomId: ROOM, homeRoomId: 'house_0', bedKey: 'bed_000', taken: false });
  step(T0 + BREED_COOLDOWN_MS, 'INSUFFICIENT_FOOD', '有床了 ⇒ 报食物');
  store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
  ok(tryBreed(store, world, input({ nowMs: T0 + BREED_COOLDOWN_MS })).ok, '七道闸全过 ⇒ 放行');

  for (let i = 1; i < seen.length; i++) ok(seen[i] >= seen[i - 1], `闸序号单调不减:${seen.join(',')}`);
  eq(seen, [1, 2, 3, 4, 4, 5, 6, 7], '"便宜的先查"的完整顺序');
});

/* ═════════════════════ 子代与记账 ═════════════════════ */

test('FND212-9 子代与记账:CHILD / Lv1 / 空库存 / 双亲 / 家 / 职业 / 词条 / 基因;双亲记冷却与子女', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(ROOM, 4);
  store.upsertNpc(mkNpc('npc_a', { classes: { MAGE: 50, SWORDSMAN: 20 }, traits: ['慷慨', '精明'] }));
  store.upsertNpc(mkNpc('npc_b', { classes: { BLACKSMITH: 80 }, traits: ['好战'] }));
  relate(store, 'npc_a', 'npc_b', 90);
  relate(store, 'npc_b', 'npc_a', 85);
  store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
  store.adjustNpcItem('npc_b', BERRY, BREED_FOOD_COST);
  const parentsBefore = [store.getNpc('npc_a'), store.getNpc('npc_b')];
  const relBefore = [store.getRelation('npc_a', 'npc_b'), store.getRelation('npc_b', 'npc_a')];

  const r = tryBreed(store, world, input({ seed: 7 }));
  if (!r.ok) throw new Error(`应放行,实得 ${r.reason}`);
  const kid = r.child;
  eq(kid.stage, 'CHILD', '出生是 CHILD');
  eq(kid.level, 1, '出生 Lv.1');
  eq(kid.xp, 0, '出生 0 经验');
  eq(store.getNpc(kid.npcId), kid, '返回的子代与落库的逐字段一致');
  eq(store.npcItems(kid.npcId), [], '子代不发任何出生物资(经济守恒)');
  eq(kid.parents, ['npc_a', 'npc_b'], 'parents 填双亲 npcId');
  eq(kid.roomId, ROOM, '子代与双亲同房');
  eq(kid.homeRoomId, r.bed.homeRoomId, 'homeRoomId 取床位所在民居');
  ok(kid.name.length > 0, '有名字');
  eq(kid.classes, { MAGE: BREED_CLASS_INHERIT_XP, BLACKSMITH: BREED_CLASS_INHERIT_XP }, '各继承双亲的主职业');
  ok(kid.traits.length >= 1 && kid.traits.length <= 2, `词条 1–2 个,实得 ${kid.traits.length}`);
  eq(new Set(kid.traits).size, kid.traits.length, '词条不重复');
  for (const t of kid.traits) ok(BREED_TRAIT_POOL.includes(t), `词条 ${t} 应在词条池里`);

  const kb = readBreedState(kid.state);
  eq(kb.bornAtMs, T0, '出生时间记在 state.breed.bornAtMs');
  const g = kb.genes;
  if (g === undefined) throw new Error('子代应有外貌配色基因');
  for (const v of [g.skin, g.hair, g.outfit]) ok(Number.isInteger(v) && v >= 0 && v <= 255, `基因通道应为 0..255 整数,实得 ${v}`);
  eq(kb.bed, { homeRoomId: r.bed.homeRoomId, bedKey: r.bed.bedKey }, '床位记在子代名下,退隐时才放得回去');
  eq(world.freeBeds(), 3, '床位被占住');

  for (const [i, id] of ['npc_a', 'npc_b'].entries()) {
    const after = store.getNpc(id);
    const prev = parentsBefore[i];
    if (after === null || prev === null) throw new Error('双亲应仍在世');
    eq({ ...after, state: {} }, { ...prev, state: {} }, `${id} 除 state 外原样`);
    const pb = readBreedState(after.state);
    eq(pb.lastBredAtMs, T0, `${id} 记下冷却起点`);
    eq(pb.children, [kid.npcId], `${id} 记下子女`);
  }
  eq([store.getRelation('npc_a', 'npc_b'), store.getRelation('npc_b', 'npc_a')], relBefore, '亲密度不因繁衍改变');

  /* 冷却从第一胎起算;第二胎 id 不同,子女表按出生先后追加 */
  expectReject(
    tryBreed(store, world, input({ nowMs: T0 + BREED_COOLDOWN_MS - 1, seed: 8 })), 'COOLDOWN', '第一胎后差 1 毫秒',
  );
  const r2 = tryBreed(store, world, input({ nowMs: T0 + BREED_COOLDOWN_MS, seed: 8 }));
  if (!r2.ok) throw new Error(`第二胎应放行,实得 ${r2.reason}`);
  ok(r2.child.npcId !== kid.npcId, '第二胎 id 与第一胎不同');
  const aNow = store.getNpc('npc_a');
  if (aNow === null) throw new Error('A 应仍在世');
  eq(readBreedState(aNow.state).children, [kid.npcId, r2.child.npcId], '子女表按出生先后追加');
});

test('FND212-9b 性状分布:词条会继承也会变异、1 与 2 个都出现;基因混合双亲且在 0..255', () => {
  let one = 0;
  let two = 0;
  let mutated = 0;
  let inherited = 0;
  let nearA = 0;
  let nearB = 0;
  let geneDrift = 0;
  let fromA = 0;
  let fromB = 0;
  const SPAN = BREED_GENE_MUTATION_SPAN;
  for (let seed = 1; seed <= 300; seed++) {
    const store = createMemoryLivingWorldStore();
    const world = new FakeWorld(ROOM, 4);
    store.upsertNpc(mkNpc('npc_a', { traits: ['慷慨', '精明'], state: { breed: { genes: { skin: 10, hair: 100, outfit: 200 } } } }));
    store.upsertNpc(mkNpc('npc_b', { traits: ['好战'], state: { breed: { genes: { skin: 240, hair: 100, outfit: 30 } } } }));
    relate(store, 'npc_a', 'npc_b', 80);
    relate(store, 'npc_b', 'npc_a', 80);
    store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
    const r = tryBreed(store, world, input({ seed }));
    if (!r.ok) throw new Error(`seed ${seed} 应放行`);
    const traits = r.child.traits;
    if (traits.length === 1) one++;
    else if (traits.length === 2) two++;
    else throw new Error(`词条数应为 1–2,实得 ${traits.length}`);
    eq(new Set(traits).size, traits.length, '词条不重复');
    if (traits.some((t) => !['好战', '慷慨', '精明'].includes(t))) mutated++;
    else inherited++;
    if (traits.includes('慷慨') || traits.includes('精明')) fromA++;
    if (traits.includes('好战')) fromB++;
    const g = readBreedState(r.child.state).genes;
    if (g === undefined) throw new Error('应有基因');
    for (const v of [g.skin, g.hair, g.outfit]) ok(Number.isInteger(v) && v >= 0 && v <= 255, `基因越界 ${v}`);
    if (Math.abs(g.skin - 10) <= SPAN) nearA++;
    else if (Math.abs(g.skin - 240) <= SPAN) nearB++;
    else throw new Error(`skin=${g.skin} 既不近 A(10)也不近 B(240):基因不是由双亲混合来的`);
    ok(Math.abs(g.hair - 100) <= SPAN, `双亲 hair 同为 100,子代应在 ±${SPAN} 内,实得 ${g.hair}`);
    if (g.hair !== 100) geneDrift++;
  }
  ok(one >= 50 && two >= 50, `1 个与 2 个词条都应常见:one=${one} two=${two}`);
  ok(mutated >= 10, `词条应会变异:mutated=${mutated}`);
  ok(inherited >= 100, `词条应以继承为主:inherited=${inherited}`);
  /* 并集必须真取自双方:只取 A 时 B 独有的"好战"只能靠变异出现(约 2%),远低于这里的门槛 */
  ok(fromA >= 120 && fromB >= 60, `词条应取自双亲并集:fromA=${fromA}(A 的慷慨/精明) fromB=${fromB}(B 的好战)`);
  ok(nearA >= 50 && nearB >= 50, `基因应来自双方:nearA=${nearA} nearB=${nearB}`);
  ok(geneDrift >= 5, `基因应会变异:geneDrift=${geneDrift}`);

  /* 双亲都没有词条:子代也有性格(从词条池补) */
  const bare = createMemoryLivingWorldStore();
  bare.upsertNpc(mkNpc('npc_a', { traits: [] }));
  bare.upsertNpc(mkNpc('npc_b', { traits: [] }));
  relate(bare, 'npc_a', 'npc_b', 80);
  relate(bare, 'npc_b', 'npc_a', 80);
  bare.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
  const rb = tryBreed(bare, new FakeWorld(ROOM, 4), input({ seed: 3 }));
  if (!rb.ok) throw new Error('无词条的双亲应放行');
  ok(rb.child.traits.length >= 1, '双亲都没词条时子代也应有性格');
  ok(rb.child.traits.every((t) => BREED_TRAIT_POOL.includes(t)), '补出来的词条来自词条池');
});

/* ═════════════════════ 不覆盖快脑状态 ═════════════════════ */

test('FND212-10 state.brain 保留:快脑状态与 breed 内未知键在繁衍后原样保留;脏 breed 不崩', () => {
  const brainA = { need: { hunger: 0.3, social: 0.8 }, action: 'WANDER', plan: [1, 2, 3] };
  const brainB = { goal: 'FORAGE', target: { x: 3, y: 4 } };
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(ROOM, 4);
  store.upsertNpc(mkNpc('npc_a', { state: { brain: brainA, note: 'x', breed: { futureKey: 42 } } }));
  store.upsertNpc(mkNpc('npc_b', { state: { brain: brainB } }));
  relate(store, 'npc_a', 'npc_b', 80);
  relate(store, 'npc_b', 'npc_a', 80);
  store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);

  const r = tryBreed(store, world, input());
  if (!r.ok) throw new Error(`应放行,实得 ${r.reason}`);
  const a = store.getNpc('npc_a');
  const b = store.getNpc('npc_b');
  if (a === null || b === null) throw new Error('双亲应仍在世');
  eq(a.state.brain, brainA, 'A 的 state.brain 必须原样保留(覆盖它就是 bug)');
  eq(b.state.brain, brainB, 'B 的 state.brain 必须原样保留');
  eq(a.state.note, 'x', 'state 的其它顶层键保留');
  const abreed = a.state.breed as Record<string, unknown>;
  eq(abreed.futureKey, 42, 'state.breed 内本文件不认识的键保留');
  eq(abreed.lastBredAtMs, T0, '同时写入了冷却起点');
  eq(r.child.state.brain, undefined, '子代出生时快脑状态留给 N 车道初始化,这里不替它编');

  /* 脏值:state.breed 不是对象 / 字段类型不对 ⇒ 当没有记录,不崩 */
  for (const dirty of ['oops', 7, null, { lastBredAtMs: 'x', children: 5, bornAtMs: NaN }]) {
    const s = createMemoryLivingWorldStore();
    const w = new FakeWorld(ROOM, 4);
    s.upsertNpc(mkNpc('npc_a', { state: { brain: brainA, breed: dirty } }));
    s.upsertNpc(mkNpc('npc_b'));
    relate(s, 'npc_a', 'npc_b', 80);
    relate(s, 'npc_b', 'npc_a', 80);
    s.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
    const rr = tryBreed(s, w, input());
    ok(rr.ok, `脏 state.breed(${JSON.stringify(dirty)})应当没有记录而放行`);
    const after = s.getNpc('npc_a');
    if (after === null) throw new Error('A 应仍在世');
    eq(after.state.brain, brainA, '脏 breed 时 state.brain 仍保留');
    eq(readBreedState(after.state).lastBredAtMs, T0, '脏 breed 被规整成合法记录');
  }
});

/* ═════════════════════ 故障注入 ═════════════════════ */

interface FaultOpts {
  /** 第 k 次写(adjustNpcItem / upsertNpc,按调用先后数)出事。 */
  failWriteAt?: number;
  /** before = 这次写之前抛;after = 这次写已生效之后才抛(逼 atomic 真的回滚)。 */
  mode?: 'before' | 'after';
  /** `store.atomic` 入口就抛。 */
  failAtomicEntry?: boolean;
  /** `getGenealogy` 抛 —— 它只在预订床位之后、进事务之前(查子代 id)才会被调到。 */
  failGenealogy?: boolean;
}

function faultyStore(real: LivingWorldStore, opts: FaultOpts, counter: { writes: number }): LivingWorldStore {
  const step = <R>(fn: () => R): R => {
    counter.writes++;
    const hit = counter.writes === opts.failWriteAt;
    if (hit && opts.mode === 'before') throw new Error('INJECTED_BEFORE_WRITE');
    const out = fn();
    if (hit && opts.mode === 'after') throw new Error('INJECTED_AFTER_WRITE');
    return out;
  };
  return {
    ...real,
    atomic: <T>(fn: () => T): T => {
      if (opts.failAtomicEntry) throw new Error('INJECTED_ATOMIC_ENTRY');
      return real.atomic(fn);
    },
    adjustNpcItem: (npcId, itemId, delta) => step(() => real.adjustNpcItem(npcId, itemId, delta)),
    upsertNpc: (row) => step(() => real.upsertNpc(row)),
    getGenealogy: (npcId) => {
      if (opts.failGenealogy) throw new Error('INJECTED_READ');
      return real.getGenealogy(npcId);
    },
  };
}

test('FND212-11 故障注入:每一步之后抛错 ⇒ store 快照逐字节回到调用前、床位已释放、可重试', () => {
  /* 先数成功路径一共几次写,免得把步数写死后实现一改判据就变空 */
  const probe = scene();
  const probeCounter = { writes: 0 };
  const good = tryBreed(faultyStore(probe.store, {}, probeCounter), probe.world, input());
  if (!good.ok) throw new Error('探针应成功');
  const totalWrites = probeCounter.writes;
  ok(totalWrites >= 4, `写步骤应不少于 4(扣食物 + 子代 + 双亲 2),实得 ${totalWrites}`);

  const expectRolledBack = (label: string, run: (store: LivingWorldStore, world: FakeWorld) => void): void => {
    const { store, world } = scene();
    const before = snapshotOf(store);
    let threw = false;
    try {
      run(store, world);
    } catch (e) {
      threw = true;
      ok(e instanceof Error && e.message.startsWith('INJECTED'), `${label}:应原样上抛注入的错误,实得 ${String(e)}`);
    }
    ok(threw, `${label}:注入的错误必须上抛,不许被吞`);
    eq(snapshotOf(store), before, `${label}:store 快照逐字节回到调用前`);
    eq(world.freeBeds(), 4, `${label}:床位已释放`);
    eq(world.reserveCalls, 1, `${label}:确实走到了预订(否则这条判据没测到东西)`);
    eq(world.releaseCalls, world.reserveCalls, `${label}:预订与释放成对`);
    /* 失败不留残渣:同一个 store 与世界上重试,得到与干净环境一致的子代 */
    const retry = tryBreed(store, world, input());
    if (!retry.ok) throw new Error(`${label}:重试应成功,实得 ${retry.reason}`);
    eq(retry.child, good.child, `${label}:重试结果与干净环境一致`);
  };

  for (const mode of ['before', 'after'] as const) {
    for (let k = 1; k <= totalWrites; k++) {
      expectRolledBack(`第 ${k}/${totalWrites} 次写之${mode === 'before' ? '前' : '后'}抛错`, (store, world) => {
        tryBreed(faultyStore(store, { failWriteAt: k, mode }, { writes: 0 }), world, input());
      });
    }
  }
  expectRolledBack('预订之后、进事务之前(查子代 id)抛错', (store, world) => {
    tryBreed(faultyStore(store, { failGenealogy: true }, { writes: 0 }), world, input());
  });
  expectRolledBack('事务入口抛错', (store, world) => {
    tryBreed(faultyStore(store, { failAtomicEntry: true }, { writes: 0 }), world, input());
  });
  expectRolledBack('掷骰抛错(rng 在预订之后才被消耗)', (store, world) => {
    tryBreed(store, world, { ...input(), rng: () => { throw new Error('INJECTED_RNG'); } });
  });
});

/* ═════════════════════ 确定性 ═════════════════════ */

test('FND212-12 确定性:同种子同输入 ⇒ 结果哈希相同;换种子 ⇒ 性状会变', () => {
  const run = (seed: number): string => {
    const { store, world } = scene();
    const r = tryBreed(store, world, input({ seed }));
    return sha(JSON.stringify({ r, snap: snapshotOf(store), beds: world.beds }));
  };
  eq(run(5), run(5), '同种子两次运行哈希相同');
  const hashes = new Set<string>();
  for (let seed = 1; seed <= 20; seed++) hashes.add(run(seed));
  ok(hashes.size >= 10, `20 个种子应产生明显不同的结果,实得 ${hashes.size} 种`);
});

/* ═════════════════════ 口径对账 ═════════════════════ */

test('FND212-13 口径对账:一天长度 / 食物口径 / 词条池 / 人口帽来源 / 源码里没有墙钟与 Math.random', () => {
  eq(GAME_DAY_MS, WorldSim.WORLD_DAY_SEC * 1000, '一天 = WorldSim.WORLD_DAY_SEC 秒(世界的一天改了,这里必须跟着改)');

  const foods = ITEM_LIST.filter((i) => isFoodItem(i.id));
  eq(foods.length, 12, '育儿食物口径 12 件(BREED_FOOD_COST 的依据注释写的就是 12)');
  ok(foods.every((f) => f.value > 0), '食物 value 都 > 0(排除温泉橘这类"待平衡"占位物)');
  for (const id of [121, 122, 123, 125, 601, 602, 603, 604, 605, 606, 612, 613]) ok(isFoodItem(id), `${id} 应算食物`);
  for (const id of [101, 163, 164, 225, 529, 607, 614, 615, 747]) ok(!isFoodItem(id), `${id} 不应算食物`);

  /* 合成条目逐分支钉住 isFoodDef:冻结表现状里 `整蛊料理` / `饲料` 不与 `料理` 同现,
     只靠真实物品测不到这两条排除;条目是测试里临时造的,不碰冻结表。 */
  const FOOD = ItemCategory.FOOD;
  const NAT = ItemCategory.NATURAL;
  const def = <C>(category: C, tags: string[], value = 10) => ({ category, tags, value });
  ok(isFoodDef(def(FOOD, ['料理'])), '基准:料理类 + 料理标签 + value>0 算食物');
  ok(!isFoodDef(def(FOOD, ['料理', '整蛊料理'])), '同时带整蛊料理标签的不算(恶作剧锅不是饭)');
  ok(!isFoodDef(def(FOOD, ['料理', '驯养道具'])), '同时带驯养道具标签的不算(喂动物的)');
  ok(!isFoodDef(def(FOOD, ['料理', '饲料'])), '同时带饲料标签的不算');
  ok(!isFoodDef(def(FOOD, ['饱腹'])), '料理类但没有料理标签不算');
  ok(!isFoodDef(def(FOOD, ['料理'], 0)), 'value=0 的占位物不算');
  ok(isFoodDef(def(NAT, ['水果'])), '自然采集类的水果算食物');
  ok(isFoodDef(def(NAT, ['谷物'])), '自然采集类的谷物算食物');
  ok(!isFoodDef(def(NAT, ['木材'])), '自然采集类的非水果非谷物不算');
  ok(!isFoodDef(def(NAT, ['水果'], 0)), '自然采集类 value=0 不算(温泉橘)');
  ok(!isFoodDef(def(ItemCategory.PRANK_TOY, ['水果'])), '恶作剧道具带水果标签不算(滑溜溜香蕉皮)');
  ok(!isFoodDef(def(ItemCategory.FURNITURE, ['谷物'])), '家具带谷物标签不算(饲育槽)');

  ok(BREED_TRAIT_POOL.length >= 8, `词条池至少 8 个,实得 ${BREED_TRAIT_POOL.length}`);
  eq(new Set(BREED_TRAIT_POOL).size, BREED_TRAIT_POOL.length, '词条池无重复');
  for (const t of ['慷慨', '精明', '好战', '好奇']) ok(BREED_TRAIT_POOL.includes(t), `词条池含 ${t}`);

  const src = readFileSync(join(ROOT, 'server/src/npc/npc_breed.ts'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(/import\s*\{[^}]*LIVING_NPC_MAX_ACTIVE[^}]*\}\s*from\s*'\.\/livingworld_limits\.ts'/.test(code), '人口帽必须 import 自 livingworld_limits.ts');
  ok(/activePopulation\([^)]*\)\s*>=\s*LIVING_NPC_MAX_ACTIVE/.test(code), '人口闸必须拿 LIVING_NPC_MAX_ACTIVE 比,不许另写一份数字');
  ok(!/Date\.now\s*\(/.test(code), '内核不许读 Date.now()');
  ok(!/new Date\s*\(/.test(code), '内核不许 new Date()');
  ok(!/Math\.random\s*\(/.test(code), '内核不许用 Math.random()');
});

const failed = report('WS-FND-212');
process.exit(failed > 0 ? 1 : 0);

/**
 * WS-FND-213 · 成长与退隐冷归档(`server/src/npc/npc_breed.ts` 的 `advanceStages` / `retireDue`)。
 *
 * 守的是「退隐不能弄丢物资、不能留下半截状态」:
 *  - CHILD 满成长期才转 ADULT(差 1 毫秒不转),一批转换同一个事务;
 *  - 退隐只认年龄(满 `RETIRE_AGE_MS`,差 1 毫秒有反例),互动记录对结果没有任何影响;每次最多退隐 `MAX_RETIRE_PER_CALL` 个;
 *  - 遗赠 = 先减后加:继承人顺序(在世成年子女 → 在世双亲或兄弟姐妹 → 房间遗产池),
 *    余数给字典序最前者;任何一步抛错 ⇒ 整体回滚且床位不放;
 *  - 托管未结 ⇒ 跳过且不占名额;退隐释放人口名额与床位;
 *  - 固定种子(11 / 22 / 33)各跑 200 个游戏日的繁衍 / 成长 / 退隐混合序列,每一步都对账:物品只因扣食物而减少、
 *    活跃人口不超硬帽、在世 + 已归档 = 初始 + 累计出生、床位无孤儿、快脑状态不被覆盖。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-213-npc-retire-archive.test.ts`
 */
import { createHash } from 'node:crypto';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import {
  BREED_COOLDOWN_MS, BREED_FOOD_COST, BREED_MIN_AFFINITY, CHILD_GROWTH_MS, GAME_DAY_MS, MAX_RETIRE_PER_CALL,
  RETIRE_AGE_MS,
  activePopulation, advanceStages, estateHolderId, isFoodItem, readBreedState, retireDue, tryBreed,
  type BedRef, type BreedRejectReason, type BreedWorldPort, type RetireReason, type RetireResult,
} from '../server/src/npc/npc_breed.ts';

/* ═════════════════════ 夹具:确定性假世界(与 212 同语义,测试文件各自一份,因为 212 的文件有副作用不能 import) ═════════════════════ */

const ROOM = 'room_a';
/** 露水甜莓(最便宜的育儿食物)/ 暖松原木(非食物)。 */
const BERRY = 121;
const LOG = 101;
const NOW = 100 * GAME_DAY_MS;

interface FakeBed { homeRoomId: string; bedKey: string; taken: boolean }

class FakeWorld implements BreedWorldPort {
  readonly beds: FakeBed[];
  readonly unhealthy = new Set<string>();
  readonly fighting = new Set<string>();
  readonly interaction = new Map<string, number>();
  reserveCalls = 0;
  releaseCalls = 0;

  constructor(bedCount: number) {
    this.beds = Array.from({ length: bedCount }, (_, i) => ({
      homeRoomId: `house_${i % 3}`, bedKey: `bed_${String(i).padStart(3, '0')}`, taken: false,
    }));
  }

  findFreeBed(_roomId: string): BedRef | null {
    const b = this.beds.find((x) => !x.taken);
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
  isTaken(bedKey: string): boolean { return this.beds.find((b) => b.bedKey === bedKey)?.taken === true; }
}

function mkNpc(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 5, xp: 0,
    classes: { SWORDSMAN: 100 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

/** 年龄刚好到期(满 `RETIRE_AGE_MS`)的成年 NPC。 */
function agedNpc(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return mkNpc(npcId, { state: { breed: { bornAtMs: NOW - RETIRE_AGE_MS } }, ...over });
}

function relate(store: LivingWorldStore, from: string, to: string, affinity: number): void {
  store.upsertRelation({ npcId: from, targetId: to, targetType: 'NPC', affinity, trust: 0, memorySummary: '' });
}

/** 一对合规的双亲:亲密度双向 80,食物合计刚好 `BREED_FOOD_COST` 件。 */
function seedCouple(store: LivingWorldStore): void {
  store.upsertNpc(mkNpc('npc_a'));
  store.upsertNpc(mkNpc('npc_b'));
  relate(store, 'npc_a', 'npc_b', 80);
  relate(store, 'npc_b', 'npc_a', 80);
  store.adjustNpcItem('npc_a', BERRY, Math.ceil(BREED_FOOD_COST / 2));
  store.adjustNpcItem('npc_b', BERRY, Math.floor(BREED_FOOD_COST / 2));
}

/** 补路人甲到房内活跃人口恰为 `total`。 */
function fillTo(store: LivingWorldStore, total: number): void {
  let i = 0;
  while (activePopulation(store, ROOM) < total) store.upsertNpc(mkNpc(`npc_f${String(i++).padStart(3, '0')}`));
}

function snapshotOf(store: LivingWorldStore): string {
  const npcs = store.listNpcs(ROOM);
  const gen = store.listGenealogy(ROOM, 100_000);
  const holders = [...new Set([...npcs.map((n) => n.npcId), ...gen.map((g) => g.npcId), estateHolderId(ROOM)])].sort();
  return JSON.stringify({ npcs, genealogy: gen, items: holders.map((h) => [h, store.npcItems(h)]) });
}

function sha(s: string): string { return createHash('sha256').update(s).digest('hex'); }

function expectThrows(fn: () => unknown, prefix: string, msg: string): void {
  let err: unknown = null;
  try { fn(); } catch (e) { err = e; }
  ok(err instanceof Error && err.message.startsWith(prefix), `${msg}:应抛 ${prefix},实得 ${String(err)}`);
}

function retiredIds(r: RetireResult): string[] { return r.retired.map((x) => x.npcId); }

/* ── 故障注入:第 n 次调用某个写方法时在它之前 / 之后抛错 ── */

type FaultMethod = 'adjustNpcItem' | 'upsertNpc' | 'archiveNpc';
interface Fault { method: FaultMethod; nth: number; mode: 'before' | 'after' }

function faultyStore(
  real: LivingWorldStore, fault: Fault | undefined, calls: Record<FaultMethod, number>,
): LivingWorldStore {
  const hit = <R>(method: FaultMethod, fn: () => R): R => {
    calls[method]++;
    const mode = fault !== undefined && fault.method === method && fault.nth === calls[method] ? fault.mode : undefined;
    if (mode === 'before') throw new Error('INJECTED_BEFORE');
    const out = fn();
    if (mode === 'after') throw new Error('INJECTED_AFTER');
    return out;
  };
  return {
    ...real,
    adjustNpcItem: (npcId, itemId, delta) => hit('adjustNpcItem', () => real.adjustNpcItem(npcId, itemId, delta)),
    upsertNpc: (row) => hit('upsertNpc', () => real.upsertNpc(row)),
    archiveNpc: (row) => hit('archiveNpc', () => real.archiveNpc(row)),
  };
}

const newCalls = (): Record<FaultMethod, number> => ({ adjustNpcItem: 0, upsertNpc: 0, archiveNpc: 0 });

/* ═════════════════════ 成长 ═════════════════════ */

test('FND213-1 成长:满期才转 ADULT(差 1 毫秒不转);只动到期的 CHILD;stage 之外一字不改', () => {
  const store = createMemoryLivingWorldStore();
  const born = NOW - CHILD_GROWTH_MS;
  const brain = { need: { hunger: 0.5 }, action: 'IDLE' };
  const kid = (id: string, bornAtMs: number | undefined, over: Partial<NpcRow> = {}): NpcRow => mkNpc(id, {
    stage: 'CHILD', level: 1, xp: 3, classes: { MAGE: 10 }, traits: ['好奇'], parents: ['npc_p', 'npc_q'],
    state: bornAtMs === undefined ? { brain } : { brain, breed: { bornAtMs, futureKey: 'k' } }, ...over,
  });
  store.upsertNpc(kid('npc_k2_due', born));
  store.upsertNpc(kid('npc_k1_due', born - 5));
  store.upsertNpc(kid('npc_k3_almost', born + 1));
  store.upsertNpc(kid('npc_k4_nobirth', undefined));
  store.upsertNpc(kid('npc_k5_other_room', born - 1000, { roomId: 'room_other' }));
  store.upsertNpc(mkNpc('npc_adult'));
  store.upsertNpc(mkNpc('npc_retired', { stage: 'RETIRED' }));
  const before = new Map(['npc_k1_due', 'npc_k2_due', 'npc_k3_almost', 'npc_k4_nobirth', 'npc_k5_other_room', 'npc_adult', 'npc_retired']
    .map((id): [string, NpcRow] => [id, store.getNpc(id) as NpcRow]));

  const changed = advanceStages(store, ROOM, NOW);
  eq(changed, ['npc_k1_due', 'npc_k2_due'], '只转到期的,返回 npcId 字典序');
  for (const id of changed) {
    const after = store.getNpc(id);
    const prev = before.get(id);
    if (after === null || prev === undefined) throw new Error(`${id} 应仍在 npcs`);
    eq(after.stage, 'ADULT', `${id} 已成年`);
    eq({ ...after, stage: 'CHILD' }, prev, `${id} 除 stage 外一字不改(state.brain / breed 内未知键都在)`);
  }
  for (const id of ['npc_k3_almost', 'npc_k4_nobirth', 'npc_k5_other_room', 'npc_adult', 'npc_retired']) {
    eq(store.getNpc(id), before.get(id), `${id} 不该被动到(差 1 毫秒 / 无出生时间 / 别的房间 / 非 CHILD)`);
  }
  eq(advanceStages(store, ROOM, NOW), [], '幂等:再调一次没有新的转换');
  eq(advanceStages(store, ROOM, NOW + 1), ['npc_k3_almost'], '差 1 毫秒的那个,再过 1 毫秒就转');
  eq(store.getNpc('npc_k4_nobirth')?.stage, 'CHILD', '没有 bornAtMs 的 CHILD 算不出年龄,永远保持原状');
  eq(advanceStages(store, 'room_other', NOW), ['npc_k5_other_room'], '别的房间要用它自己的 roomId 调');
});

test('FND213-2 成长是原子的:一批里任何一次写入抛错 ⇒ 谁都没转;故障排除后一并转完', () => {
  for (const mode of ['before', 'after'] as const) {
    for (const nth of [1, 2, 3]) {
      const store = createMemoryLivingWorldStore();
      for (const id of ['npc_k1', 'npc_k2', 'npc_k3']) {
        store.upsertNpc(mkNpc(id, { stage: 'CHILD', state: { breed: { bornAtMs: NOW - CHILD_GROWTH_MS } } }));
      }
      const before = snapshotOf(store);
      expectThrows(
        () => advanceStages(faultyStore(store, { method: 'upsertNpc', nth, mode }, newCalls()), ROOM, NOW),
        'INJECTED', `第 ${nth} 次写之${mode === 'before' ? '前' : '后'}抛错`,
      );
      eq(snapshotOf(store), before, `第 ${nth} 次写之${mode}抛错:三个孩子都还是 CHILD`);
      eq(advanceStages(store, ROOM, NOW), ['npc_k1', 'npc_k2', 'npc_k3'], '故障排除后一并转完');
    }
  }
});

test('FND213-2b 全流程:tryBreed 出生 → 满 CHILD_GROWTH_MS 成年(床位不放)→ 成年后可再繁衍', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(3);
  seedCouple(store);
  const r = tryBreed(store, world, { roomId: ROOM, aId: 'npc_a', bId: 'npc_b', nowMs: NOW, rng: mulberry32(1) });
  if (!r.ok) throw new Error(`应放行,实得 ${r.reason}`);
  eq(advanceStages(store, ROOM, NOW + CHILD_GROWTH_MS - 1), [], '出生后差 1 毫秒还是孩子');
  eq(store.getNpc(r.child.npcId)?.stage, 'CHILD', '仍是 CHILD');
  eq(advanceStages(store, ROOM, NOW + CHILD_GROWTH_MS), [r.child.npcId], '满期转 ADULT');
  eq(world.isTaken(r.bed.bedKey), true, '成年不放床位:它还住在家里');
  const grown = store.getNpc(r.child.npcId);
  if (grown === null) throw new Error('子代应在世');
  eq(readBreedState(grown.state).bornAtMs, NOW, '出生时间保留');
  eq(readBreedState(grown.state).bed, { homeRoomId: r.bed.homeRoomId, bedKey: r.bed.bedKey }, '床位记录保留');
});

/* ═════════════════════ 退隐门槛 ═════════════════════ */

test('FND213-3 门槛·年龄:满 RETIRE_AGE_MS 退隐(原因 AGE),差 1 毫秒不退;没有 bornAtMs 的名册 NPC 不按年龄退', () => {
  for (const [age, due] of [[RETIRE_AGE_MS - 1, false], [RETIRE_AGE_MS, true], [RETIRE_AGE_MS + 5 * GAME_DAY_MS, true]] as const) {
    const store = createMemoryLivingWorldStore();
    const world = new FakeWorld(2);
    store.upsertNpc(mkNpc('npc_old', { state: { breed: { bornAtMs: NOW - age } } }));
    world.interaction.set('npc_old', 0); /* 互动记录是「再旧不过」的 0:互动已不参与退隐判定,这里只测年龄 */
    const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
    if (due) {
      eq(retiredIds(r), ['npc_old'], `年龄 ${age} 应退隐`);
      eq(r.retired[0].reason, 'AGE', '原因是 AGE');
      eq(store.getNpc('npc_old'), null, '已离开 npcs');
      ok(store.getGenealogy('npc_old') !== null, '进了冷归档');
    } else {
      eq(r, { retired: [], skipped: [] }, `年龄差 1 毫秒不退(${age})`);
      eq(store.getNpc('npc_old')?.stage, 'ADULT', '仍是 ADULT');
    }
  }
  /* 初始名册没有出生时间:再老也不按年龄退(宁可不退,也不误退任务发布者) */
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  store.upsertNpc(mkNpc('npc_roster'));
  world.interaction.set('npc_roster', NOW + 5000 * GAME_DAY_MS);
  eq(retireDue(store, world, ROOM, NOW + 5000 * GAME_DAY_MS, mulberry32(1)), { retired: [], skipped: [] }, '无 bornAtMs 不按年龄退');
});

test('FND213-4 门槛·互动无关:没有「无人搭话即退隐」规则 —— 互动记录再旧、从未互动、刚互动过,孩子都只在满 RETIRE_AGE_MS 才退(原因 AGE)', () => {
  /* 旧规则的空闲线是 14 个游戏日;下面的出生年龄跨过它,并停在满龄前 1 毫秒。 */
  const OLD_IDLE_LINE_MS = 14 * GAME_DAY_MS;
  const regimes: ReadonlyArray<{ name: string; interaction: number | undefined }> = [
    { name: '从未互动', interaction: undefined },
    { name: '互动记录是 0(再旧不过)', interaction: 0 },
    { name: '刚互动过', interaction: NOW },
  ];
  const ages = [2 * GAME_DAY_MS, OLD_IDLE_LINE_MS - 1, OLD_IDLE_LINE_MS, OLD_IDLE_LINE_MS + 1, RETIRE_AGE_MS - 1, RETIRE_AGE_MS];
  for (const age of ages) {
    for (const g of regimes) {
      const store = createMemoryLivingWorldStore();
      const world = new FakeWorld(2);
      store.upsertNpc(mkNpc('npc_x', { state: { breed: { bornAtMs: NOW - age } } }));
      if (g.interaction !== undefined) world.interaction.set('npc_x', g.interaction);
      const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
      if (age >= RETIRE_AGE_MS) {
        eq(retiredIds(r), ['npc_x'], `出生 ${age} 毫秒前、${g.name}:满龄退隐`);
        eq(r.retired[0].reason, 'AGE', `${g.name}:原因是 AGE`);
      } else {
        eq(r, { retired: [], skipped: [] }, `出生 ${age} 毫秒前、${g.name}:未满龄不退`);
      }
    }
  }
  /* 没有 bornAtMs:没有起点,不退,与互动记录无关(内核契约另在 WS-FND-580 直接钉在 retireDue 上) */
  {
    const store = createMemoryLivingWorldStore();
    store.upsertNpc(mkNpc('npc_z'));
    eq(retireDue(store, new FakeWorld(1), ROOM, NOW + 9999 * GAME_DAY_MS, mulberry32(1)), { retired: [], skipped: [] }, '没有 bornAtMs 不退');
  }
  /* 只有 ADULT 才会退隐:CHILD / RETIRED 即使互动记录再旧也不碰 */
  {
    const store = createMemoryLivingWorldStore();
    const world = new FakeWorld(1);
    store.upsertNpc(mkNpc('npc_child', { stage: 'CHILD', state: { breed: { bornAtMs: NOW - 100 * GAME_DAY_MS } } }));
    store.upsertNpc(mkNpc('npc_gone', { stage: 'RETIRED' }));
    world.interaction.set('npc_child', 0);
    world.interaction.set('npc_gone', 0);
    eq(retireDue(store, world, ROOM, NOW, mulberry32(1)), { retired: [], skipped: [] }, 'CHILD / RETIRED 不退隐');
  }
});

test('FND213-5 限流:每次调用最多退隐 MAX_RETIRE_PER_CALL 个,按 npcId 字典序;其余下一轮接着退', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  const ids = ['npc_r5', 'npc_r3', 'npc_r1', 'npc_r4', 'npc_r2'];
  for (const id of ids) store.upsertNpc(agedNpc(id));
  const sorted = [...ids].sort();
  const first = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(first), sorted.slice(0, MAX_RETIRE_PER_CALL), '第一轮退字典序最前的 MAX 个');
  eq(store.listNpcs(ROOM).length, ids.length - MAX_RETIRE_PER_CALL, '其余的还在');
  const second = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(second), sorted.slice(MAX_RETIRE_PER_CALL, 2 * MAX_RETIRE_PER_CALL), '第二轮接着退');
  const third = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(third), sorted.slice(2 * MAX_RETIRE_PER_CALL), '最后一轮退剩下的');
  eq(retireDue(store, world, ROOM, NOW, mulberry32(1)), { retired: [], skipped: [] }, '没有到期的就什么都不做');
  eq(store.listGenealogy(ROOM, 100).length, ids.length, '全部进了冷归档');
});

/* ═════════════════════ 遗赠:继承人顺序 ═════════════════════ */

function adultsFrom(store: LivingWorldStore, ids: string[], over: Partial<NpcRow> = {}): void {
  for (const id of ids) store.upsertNpc(mkNpc(id, over));
}

test('FND213-6 遗赠·在世成年子女优先:件数均分,余数给字典序最前;孩童与其它亲属不分', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  store.upsertNpc(agedNpc('npc_p', { parents: ['npc_g', 'npc_h'] }));
  adultsFrom(store, ['npc_k2', 'npc_k1'], { parents: ['npc_p', 'npc_q'] });
  store.upsertNpc(mkNpc('npc_k3', { stage: 'CHILD', parents: ['npc_p', 'npc_q'] }));
  adultsFrom(store, ['npc_g', 'npc_u']);
  store.adjustNpcItem('npc_p', BERRY, 7);
  store.adjustNpcItem('npc_p', LOG, 3);
  store.adjustNpcItem('npc_p', 122, 1);

  const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(r), ['npc_p'], '只退 npc_p');
  eq(r.retired[0].heirs, ['npc_k1', 'npc_k2'], '继承人 = 在世的成年子女(字典序),孩童 npc_k3 不算');
  eq(r.retired[0].toEstate, false, '没进遗产池');
  eq(r.retired[0].bequest, [{ itemId: LOG, count: 3 }, { itemId: BERRY, count: 7 }, { itemId: 122, count: 1 }], '遗赠清单按 itemId 升序');
  eq(store.npcItems('npc_k1'), [{ itemId: LOG, count: 2 }, { itemId: BERRY, count: 4 }, { itemId: 122, count: 1 }], '余数给字典序最前的 npc_k1');
  eq(store.npcItems('npc_k2'), [{ itemId: LOG, count: 1 }, { itemId: BERRY, count: 3 }], '均分的底数');
  for (const id of ['npc_k3', 'npc_g', 'npc_u', estateHolderId(ROOM)]) eq(store.npcItems(id), [], `${id} 一件都不该有`);
  eq(store.npcItems('npc_p'), [], '逝者名下清空');
  const g = store.getGenealogy('npc_p');
  if (g === null) throw new Error('npc_p 应进冷归档');
  eq(g.bequest, r.retired[0].bequest, '归档行的遗赠清单与返回一致');
  eq(g.children, ['npc_k1', 'npc_k2', 'npc_k3'], '归档行的子女表取自在世者的 parents 字段(含孩童)');
});

test('FND213-6b 继承人顺序与余数归属不依赖存储的列表顺序:把 listNpcs 整个倒过来,结果不变(子女 / 兄弟姐妹两条路径)', () => {
  const reversing = (real: LivingWorldStore): LivingWorldStore => ({
    ...real,
    listNpcs: (roomId, stage) => real.listNpcs(roomId, stage).reverse(),
  });
  const scenarios: Array<[string, string[], Partial<NpcRow>]> = [
    ['子女', ['npc_k1', 'npc_k2', 'npc_k3'], { parents: ['npc_p', 'npc_q'] }],
    ['兄弟姐妹', ['npc_s1', 'npc_s2', 'npc_s3'], { parents: ['npc_g1', 'npc_zz'] }],
  ];
  for (const [label, heirIds, over] of scenarios) {
    const run = (wrap: (s: LivingWorldStore) => LivingWorldStore): { heirs: string[][]; items: unknown[] } => {
      const store = createMemoryLivingWorldStore();
      store.upsertNpc(agedNpc('npc_p', { parents: ['npc_g1', 'npc_g2'] }));
      adultsFrom(store, [...heirIds].reverse(), over);
      store.adjustNpcItem('npc_p', LOG, 5);
      const r = retireDue(wrap(store), new FakeWorld(1), ROOM, NOW, mulberry32(1));
      return { heirs: r.retired.map((x) => x.heirs), items: heirIds.map((id) => store.npcItems(id)) };
    };
    const straight = run((s) => s);
    eq(straight.heirs, [heirIds], `${label}:继承人按字典序`);
    eq(straight.items, [[{ itemId: LOG, count: 3 }], [{ itemId: LOG, count: 1 }], [{ itemId: LOG, count: 1 }]],
      `${label}:5 件 ÷ 3 人,余数 2 整份给字典序最前`);
    eq(run(reversing), straight, `${label}:存储列表倒序时结果不变(余数给字典序最前,不是列表里最前)`);
  }
});

test('FND213-7 遗赠·没有在世成年子女 ⇒ 在世双亲与兄弟姐妹(含半血缘);已归档的子女不继承', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  store.upsertNpc(agedNpc('npc_p', {
    parents: ['npc_g1', 'npc_g2'], state: { breed: { bornAtMs: NOW - RETIRE_AGE_MS, children: ['npc_dead_kid'] } },
  }));
  /* 子女已归档:行不在 npcs,只在冷归档里 */
  store.upsertNpc(mkNpc('npc_dead_kid', { parents: ['npc_p', 'npc_q'] }));
  store.archiveNpc({
    npcId: 'npc_dead_kid', roomId: ROOM, name: 'x', level: 1, classes: {}, parents: ['npc_p', 'npc_q'],
    children: [], bequest: [], archivedAt: NOW - 1, epitaph: 'e',
  });
  adultsFrom(store, ['npc_g1']);                                           /* 在世的双亲之一 */
  store.upsertNpc(mkNpc('npc_s1', { parents: ['npc_g1', 'npc_zz'] }));      /* 半血缘兄弟:共一位双亲 */
  store.upsertNpc(mkNpc('npc_s2', { stage: 'CHILD', parents: ['npc_g1', 'npc_g2'] })); /* 未成年的兄弟 */
  store.upsertNpc(mkNpc('npc_u', { parents: ['npc_x', 'npc_y'] }));         /* 外人 */
  store.adjustNpcItem('npc_p', BERRY, 5);

  const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(r.retired[0].heirs, ['npc_g1', 'npc_s1'], '继承人 = 在世成年的双亲与兄弟姐妹(字典序)');
  eq(store.npcItems('npc_g1'), [{ itemId: BERRY, count: 3 }], '余数给字典序最前');
  eq(store.npcItems('npc_s1'), [{ itemId: BERRY, count: 2 }], '另一位继承人');
  for (const id of ['npc_dead_kid', 'npc_s2', 'npc_u', estateHolderId(ROOM)]) eq(store.npcItems(id), [], `${id} 不该有东西`);
  eq(store.getGenealogy('npc_p')?.children, ['npc_dead_kid'], '归档行保留已归档子女的 id(家谱要能查)');
});

test('FND213-8 遗赠·既无子女也无双亲兄弟 ⇒ 整叠转入房间遗产池 estate:<roomId>;多人退隐累加', () => {
  eq(estateHolderId('room_a'), 'estate:room_a', '遗产池持有者 id 口径');
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  store.upsertNpc(agedNpc('npc_o1', { parents: ['npc_x', 'npc_y'] }));
  store.upsertNpc(agedNpc('npc_o2'));
  store.upsertNpc(mkNpc('npc_u', { parents: ['npc_m', 'npc_n'] }));
  store.adjustNpcItem('npc_o1', BERRY, 4);
  store.adjustNpcItem('npc_o1', LOG, 2);
  store.adjustNpcItem('npc_o2', BERRY, 3);

  const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(r), ['npc_o1', 'npc_o2'], '两位都退');
  for (const rec of r.retired) {
    eq(rec.heirs, [], `${rec.npcId} 没有继承人`);
    eq(rec.toEstate, true, `${rec.npcId} 转入遗产池`);
  }
  eq(store.npcItems(estateHolderId(ROOM)), [{ itemId: LOG, count: 2 }, { itemId: BERRY, count: 7 }], '遗产池累加两人的库存');
  eq(store.npcItems('npc_u'), [], '无亲缘的在世者拿不到遗产');
  eq(store.npcItems('npc_o1'), [], '逝者名下清空');
  /* 没有库存的人退隐:不动遗产池,也不抛错 */
  store.upsertNpc(agedNpc('npc_o3'));
  eq(retiredIds(retireDue(store, world, ROOM, NOW, mulberry32(1))), ['npc_o3'], '空手退隐');
  eq(store.npcItems(estateHolderId(ROOM)), [{ itemId: LOG, count: 2 }, { itemId: BERRY, count: 7 }], '遗产池不变');
});

test('FND213-9 遗赠·件数少于继承人数:余数整份给字典序最前,其余人没有行(不产生 0 件的叠)', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  store.upsertNpc(agedNpc('npc_p'));
  adultsFrom(store, ['npc_k3', 'npc_k1', 'npc_k2'], { parents: ['npc_p', 'npc_q'] });
  store.adjustNpcItem('npc_p', BERRY, 1);
  store.adjustNpcItem('npc_p', LOG, 5);
  retireDue(store, world, ROOM, NOW, mulberry32(1));
  /* 5 件原木 ÷ 3 人 = 底数 1、余数 2;1 件甜莓 ÷ 3 人 = 底数 0、余数 1。规格是"余数整份给字典序最前" ⇒ 原木 3+1+1,甜莓只有 npc_k1 有。 */
  eq(store.npcItems('npc_k1'), [{ itemId: LOG, count: 3 }, { itemId: BERRY, count: 1 }], '余数整份给字典序最前的 npc_k1:原木 1+2、甜莓 0+1');
  eq(store.npcItems('npc_k2'), [{ itemId: LOG, count: 1 }], 'npc_k2 只有原木底数,没有 0 件甜莓的行');
  eq(store.npcItems('npc_k3'), [{ itemId: LOG, count: 1 }], 'npc_k3 只有原木底数,没有 0 件甜莓的行');
});

/* ═════════════════════ 遗赠原子性与托管 ═════════════════════ */

test('FND213-10 退隐是原子的(故障注入):遗赠 / 归档任一步前后抛错 ⇒ store 逐字节回到调用前、床位不放;排除故障后可重试', () => {
  const build = (): { store: LivingWorldStore; world: FakeWorld } => {
    const store = createMemoryLivingWorldStore();
    const world = new FakeWorld(2);
    world.reserveBed({ homeRoomId: 'house_0', bedKey: 'bed_000' });
    store.upsertNpc(agedNpc('npc_p', {
      state: { brain: { keep: 'me' }, breed: { bornAtMs: NOW - RETIRE_AGE_MS, bed: { homeRoomId: 'house_0', bedKey: 'bed_000' } } },
    }));
    adultsFrom(store, ['npc_k1', 'npc_k2'], { parents: ['npc_p', 'npc_q'] });
    store.adjustNpcItem('npc_p', BERRY, 5);
    store.adjustNpcItem('npc_p', LOG, 3);
    return { store, world };
  };
  const clean = build();
  const cleanCalls = newCalls();
  const cleanResult = retireDue(faultyStore(clean.store, undefined, cleanCalls), clean.world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(cleanResult), ['npc_p'], '探针:无故障时退隐成功');
  ok(cleanCalls.adjustNpcItem >= 6, `两叠 × (1 减 + 2 加)= 6 次库存调整,实得 ${cleanCalls.adjustNpcItem}`);
  eq(cleanCalls.archiveNpc, 1, '探针:归档只调一次');
  eq(clean.world.isTaken('bed_000'), false, '探针:成功退隐释放床位');

  const faults: Fault[] = [];
  for (const mode of ['before', 'after'] as const) {
    for (let nth = 1; nth <= cleanCalls.adjustNpcItem; nth++) faults.push({ method: 'adjustNpcItem', nth, mode });
    faults.push({ method: 'archiveNpc', nth: 1, mode });
  }
  for (const f of faults) {
    const label = `第 ${f.nth} 次 ${f.method} 之${f.mode === 'before' ? '前' : '后'}抛错`;
    const { store, world } = build();
    const before = snapshotOf(store);
    expectThrows(() => retireDue(faultyStore(store, f, newCalls()), world, ROOM, NOW, mulberry32(1)), 'INJECTED', label);
    eq(snapshotOf(store), before, `${label}:store 逐字节回到调用前(遗赠一并撤销,逝者仍在 npcs)`);
    eq(world.isTaken('bed_000'), true, `${label}:退隐没成功,床位不许放`);
    eq(world.releaseCalls, 0, `${label}:一次 release 都不该发生`);
    const retry = retireDue(store, world, ROOM, NOW, mulberry32(1));
    eq(retry, cleanResult, `${label}:排除故障后重试,结果与干净环境一致`);
    eq(world.isTaken('bed_000'), false, `${label}:重试成功后床位释放`);
  }
});

test('FND213-11 托管未结:跳过并写明 ESCROW_OUTSTANDING,不占名额,遗赠随事务回滚,床位不放;撤单后下一轮才退', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(2);
  world.reserveBed({ homeRoomId: 'house_0', bedKey: 'bed_000' });
  store.upsertNpc(agedNpc('npc_r1', {
    state: { breed: { bornAtMs: NOW - RETIRE_AGE_MS, bed: { homeRoomId: 'house_0', bedKey: 'bed_000' } } },
  }));
  for (const id of ['npc_r2', 'npc_r3', 'npc_r4']) store.upsertNpc(agedNpc(id));
  store.upsertNpc(mkNpc('npc_c1', { parents: ['npc_r1', 'npc_x'] }));
  store.adjustNpcItem('npc_r1', BERRY, 5);
  store.putEscrow({ escrowId: 'esc_1', questId: 'quest_1', npcId: 'npc_r1', items: [{ itemId: LOG, count: 1 }], gold: 10, lockedAt: NOW - 1 });

  const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(r.skipped, [{ npcId: 'npc_r1', reason: 'ESCROW_OUTSTANDING' }], '字典序最前的 npc_r1 因托管被跳过,原因写明');
  eq(retiredIds(r), ['npc_r2', 'npc_r3'], '被跳过的不占名额:后面两个照常退满 MAX_RETIRE_PER_CALL');
  eq(r.retired.length, MAX_RETIRE_PER_CALL, '退满限额');
  eq(store.getNpc('npc_r1')?.stage, 'ADULT', 'npc_r1 原样在世');
  eq(store.npcItems('npc_r1'), [{ itemId: BERRY, count: 5 }], '遗赠随事务回滚:库存原样');
  eq(store.npcItems('npc_c1'), [], '继承人没拿到任何东西');
  eq(world.isTaken('bed_000'), true, '没退成,床位不放');
  ok(store.getEscrowByQuest('quest_1') !== null, '托管行原样(任务撤单属于 Q 车道,这里不碰)');

  store.deleteEscrow('esc_1');
  const r2 = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(r2), ['npc_r1', 'npc_r4'], '撤单后下一轮才退');
  eq(r2.skipped, [], '没有托管就没有跳过');
  eq(store.npcItems('npc_c1'), [{ itemId: BERRY, count: 5 }], '这回遗赠到了继承人手里');
  eq(world.isTaken('bed_000'), false, '退隐成功释放床位');
});

/* ═════════════════════ 归档行、名额与床位 ═════════════════════ */

test('FND213-12 归档行:等级 / 职业 / 双亲 / 子女 / 遗赠 / 时间 / 墓志;关系行保留;同种子同墓志', () => {
  const build = (): LivingWorldStore => {
    const store = createMemoryLivingWorldStore();
    store.upsertNpc(agedNpc('npc_p', {
      name: '老铁匠', level: 12, classes: { BLACKSMITH: 300, MAGE: 20 }, parents: ['npc_g1', 'npc_g2'],
      state: { breed: { bornAtMs: NOW - RETIRE_AGE_MS, children: ['npc_gone', 'npc_c1'] } },
    }));
    store.upsertNpc(mkNpc('npc_c1', { parents: ['npc_p', 'npc_q'] }));
    store.adjustNpcItem('npc_p', LOG, 4);
    relate(store, 'npc_p', 'npc_c1', 90);
    store.upsertRelation({ npcId: 'npc_c1', targetId: 'npc_p', targetType: 'NPC', affinity: 70, trust: 5, memorySummary: '父亲教我打铁' });
    return store;
  };
  const store = build();
  const relBefore = [store.getRelation('npc_p', 'npc_c1'), store.getRelation('npc_c1', 'npc_p')];
  retireDue(store, new FakeWorld(1), ROOM, NOW, mulberry32(9));
  const g = store.getGenealogy('npc_p');
  if (g === null) throw new Error('应进冷归档');
  eq({ ...g, epitaph: '' }, {
    npcId: 'npc_p', roomId: ROOM, name: '老铁匠', level: 12, classes: { BLACKSMITH: 300, MAGE: 20 },
    parents: ['npc_g1', 'npc_g2'], children: ['npc_gone', 'npc_c1'], bequest: [{ itemId: LOG, count: 4 }],
    archivedAt: NOW, epitaph: '',
  }, '归档行字段');
  ok(g.epitaph.length > 0, '有一句话生平');
  eq(store.listNpcs(ROOM).map((n) => n.npcId), ['npc_c1'], '归档者不再出现在 listNpcs');
  eq([store.getRelation('npc_p', 'npc_c1'), store.getRelation('npc_c1', 'npc_p')], relBefore, '关系行保留(它们是别人对这位 NPC 的记忆)');

  const again = build();
  retireDue(again, new FakeWorld(1), ROOM, NOW, mulberry32(9));
  eq(again.getGenealogy('npc_p')?.epitaph, g.epitaph, '同种子 ⇒ 同墓志');
});

test('FND213-13 退隐释放名额与床位:满额时繁衍被拒,退隐一个后重新放行,再满再拒', () => {
  const cap = LIVING_NPC_MAX_ACTIVE;
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(2);
  seedCouple(store);
  fillTo(store, cap);
  /* 路人甲 npc_f000 住在 bed_000,年龄到期;双亲与其余路人没有出生时间 ⇒ 不会被退 */
  world.reserveBed({ homeRoomId: 'house_0', bedKey: 'bed_000' });
  const oldF = store.getNpc('npc_f000');
  if (oldF === null) throw new Error('前置:npc_f000 应存在');
  store.upsertNpc({ ...oldF, state: { breed: { bornAtMs: NOW - RETIRE_AGE_MS, bed: { homeRoomId: 'house_0', bedKey: 'bed_000' } } } });
  eq(activePopulation(store, ROOM), cap, '前置:满额');
  eq(world.freeBeds(), 1, '前置:2 张床占 1 张');

  const full = tryBreed(store, world, { roomId: ROOM, aId: 'npc_a', bId: 'npc_b', nowMs: NOW, rng: mulberry32(1) });
  eq(full.ok, false, '满额拒绝');
  if (!full.ok) eq(full.reason, 'POPULATION_FULL');
  eq(world.freeBeds(), 1, '被拒的繁衍没碰床位');

  const r = retireDue(store, world, ROOM, NOW, mulberry32(1));
  eq(retiredIds(r), ['npc_f000'], '只有到期的路人甲退隐');
  eq(activePopulation(store, ROOM), cap - 1, '退隐释放一个人口名额');
  eq(world.freeBeds(), 2, '退隐把床位还给世界');

  const born = tryBreed(store, world, { roomId: ROOM, aId: 'npc_a', bId: 'npc_b', nowMs: NOW, rng: mulberry32(1) });
  ok(born.ok, `退隐后繁衍重新放行,实得 ${JSON.stringify(born)}`);
  eq(activePopulation(store, ROOM), cap, '重新满额');
  eq(world.freeBeds(), 1, '新生儿占一张床');
  fillTo(store, cap);
  const again = tryBreed(store, world, { roomId: ROOM, aId: 'npc_a', bId: 'npc_b', nowMs: NOW + 8 * GAME_DAY_MS, rng: mulberry32(2) });
  eq(again.ok, false, '再满额再拒绝');
  if (!again.ok) eq(again.reason, 'POPULATION_FULL');
});

/* ═════════════════════ 守恒性质:固定种子的繁衍 / 成长 / 退隐混合序列 ═════════════════════ */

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

/** 测试自己的近亲判定(与内核实现各写一份):父母—子女,或同父同母。内核判错时这里才对得上账。 */
function isKinPair(a: NpcRow, b: NpcRow): boolean {
  if (a.parents.includes(b.npcId) || b.parents.includes(a.npcId)) return true;
  return a.parents.length === 2 && b.parents.length === 2
    && [...a.parents].sort().join('|') === [...b.parents].sort().join('|');
}

interface MixedStats {
  hash: string;
  births: number;
  grown: number;
  retiredBy: Record<RetireReason, number>;
  toEstate: number;
  toHeirs: number;
  escrowSkips: number;
  rejects: Partial<Record<BreedRejectReason, number>>;
  maxActive: number;
}

/** 一步 = 半个游戏日;400 步 = 200 个游戏日(冷却 7 天、成长 3 天、年龄退隐 30 天都会走到)。 */
const MIXED_STEP_MS = GAME_DAY_MS / 2;
const MIXED_STEPS = 400;
const FOOD_POOL = [121, 122, 123, 601];

/**
 * 跑一整段混合序列,每一步之后**独立对账**(不信内核自报的数):
 *  1 物品总账 = 初始 + 外部进项 − 内核报告扣掉的食物(进项只有测试自己发,所以凭空出现 / 消失都会对不上);
 *  2 归档者名下没有库存;子代没有库存;
 *  3 活跃人口 ≤ 硬帽;
 *  4 在世 + 已归档 = 初始 + 累计出生,且 id 不复用;
 *  5 床位:世界里被占的床 = 在世者记录的床(没有孤儿预订,也没有"住着人没占床");
 *  6 快脑(测试模拟它在两次内核调用之间不断改写 `state.brain`)的写入从不被覆盖;
 *  7 每次出生当场核:双亲亲密度双向 ≥ 80、不是近亲、距各自上次出生 ≥ 冷却;
 *  8 到期的 CHILD 当步就转成年。
 */
function runMixed(seed: number): MixedStats {
  const rng = mulberry32(seed);
  const rand = (n: number): number => Math.floor(rng() * n);
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(30);
  const expected = new Map<number, number>();
  const brains = new Map<string, unknown>();
  const lastBirthAt = new Map<string, number>();
  const stats: MixedStats = {
    hash: '', births: 0, grown: 0, retiredBy: { AGE: 0 }, toEstate: 0, toHeirs: 0,
    escrowSkips: 0, rejects: {}, maxActive: 0,
  };
  const credit = (holder: string, itemId: number, n: number): void => {
    store.adjustNpcItem(holder, itemId, n);
    expected.set(itemId, (expected.get(itemId) ?? 0) + n);
  };
  const toggle = (s: Set<string>, id: string): void => { if (!s.delete(id)) s.add(id); };

  const ROSTER = 16;
  /* 无亲孤老:带出生记录、已满龄、没有在世的子女 / 双亲 / 兄弟姐妹。「无人搭话」规则与原居民退隐删除之后,
     孩子的双亲(原居民)永远在世,混合序列里再没有任何一行会走到「遗赠进遗产池」;补这两位是为了让这条分支仍被走到
     (人为条件,见 lifea_findings.md),`agg.estate >= 1` 的断言一个字没放宽。 */
  const ORPHANS = 2;
  const orphanId = (i: number): string => `npc_o${String(i).padStart(2, '0')}`;
  const rosterId = (i: number): string => `npc_r${String(i).padStart(2, '0')}`;
  for (let i = 0; i < ROSTER; i++) {
    const brain = { init: rosterId(i), n: 0 };
    store.upsertNpc(mkNpc(rosterId(i), { state: { brain } }));
    brains.set(rosterId(i), brain);
    credit(rosterId(i), FOOD_POOL[i % FOOD_POOL.length], 3);
    credit(rosterId(i), LOG, 2);
  }
  for (let i = 0; i < ORPHANS; i++) {
    store.upsertNpc(mkNpc(orphanId(i), { state: { breed: { bornAtMs: NOW - RETIRE_AGE_MS } } }));
    credit(orphanId(i), FOOD_POOL[i % FOOD_POOL.length], 2);
    credit(orphanId(i), LOG, 1);
  }
  for (let i = 0; i < ROSTER; i += 2) {
    relate(store, rosterId(i), rosterId(i + 1), 90);
    relate(store, rosterId(i + 1), rosterId(i), 90);
  }

  const escrowAt = new Map<string, number>();
  let escrowSeq = 0;
  let nowMs = NOW;
  let h = '';
  for (let step = 1; step <= MIXED_STEPS; step++) {
    nowMs += MIXED_STEP_MS;
    const where = `seed ${seed} 第 ${step} 步`;
    const living = store.listNpcs(ROOM);
    const adults = living.filter((r) => r.stage === 'ADULT');

    /* 外部事件:全由测试驱动,总账的"进项"只有这里 */
    if (adults.length > 0 && rng() < 0.8) credit(adults[rand(adults.length)].npcId, FOOD_POOL[rand(FOOD_POOL.length)], 1 + rand(3));
    if (adults.length > 0 && rng() < 0.2) credit(adults[rand(adults.length)].npcId, LOG, 1 + rand(3));
    for (const r of living) {
      const popular = r.npcId.charCodeAt(r.npcId.length - 1) % 3 === 0;
      /* 互动记录照旧随机写:退隐已不看它,写它是为了证明它不改变结果。整段序列因「无人搭话」退隐消失,本就与改前不同,不求与改前逐位对齐。 */
      if (rng() < (popular ? 0.35 : 0.04)) world.interaction.set(r.npcId, nowMs);
    }
    if (adults.length >= 2 && rng() < 0.25) {
      const x = adults[rand(adults.length)];
      const y = adults[rand(adults.length)];
      if (x.npcId !== y.npcId) {
        relate(store, x.npcId, y.npcId, 70 + rand(25));
        relate(store, y.npcId, x.npcId, 70 + rand(25));
      }
    }
    if (living.length > 0 && rng() < 0.1) toggle(world.unhealthy, living[rand(living.length)].npcId);
    if (living.length > 0 && rng() < 0.1) toggle(world.fighting, living[rand(living.length)].npcId);
    for (const [id, at] of [...escrowAt]) {
      if (step - at >= 10) {
        store.deleteEscrow(id);
        escrowAt.delete(id);
      }
    }
    if (adults.length > 0 && rng() < 0.05) {
      escrowSeq++;
      store.putEscrow({
        escrowId: `esc_${escrowSeq}`, questId: `quest_${escrowSeq}`, npcId: adults[rand(adults.length)].npcId,
        items: [], gold: 0, lockedAt: nowMs,
      });
      escrowAt.set(`esc_${escrowSeq}`, step);
    }

    /* 内核:繁衍 → 成长 → 退隐 */
    for (let k = 0; k < 3; k++) {
      const pool = store.listNpcs(ROOM, 'ADULT');
      if (pool.length < 2) break;
      const a = pool[rand(pool.length)];
      const partners = pool.filter((x) => x.npcId !== a.npcId
        && (store.getRelation(a.npcId, x.npcId)?.affinity ?? 0) >= BREED_MIN_AFFINITY);
      const b = partners.length > 0 && rng() < 0.8 ? partners[rand(partners.length)] : pool[rand(pool.length)];
      const r = tryBreed(store, world, { roomId: ROOM, aId: a.npcId, bId: b.npcId, nowMs, rng });
      if (!r.ok) {
        stats.rejects[r.reason] = (stats.rejects[r.reason] ?? 0) + 1;
        continue;
      }
      stats.births++;
      eq(r.consumed.reduce((s, x) => s + x.count, 0), BREED_FOOD_COST, `${where}:育儿消耗件数`);
      for (const c of r.consumed) {
        ok(isFoodItem(c.itemId), `${where}:被扣的 ${c.itemId} 必须是食物`);
        expected.set(c.itemId, (expected.get(c.itemId) ?? 0) - c.count);
      }
      ok((store.getRelation(a.npcId, b.npcId)?.affinity ?? 0) >= BREED_MIN_AFFINITY
        && (store.getRelation(b.npcId, a.npcId)?.affinity ?? 0) >= BREED_MIN_AFFINITY,
      `${where}:出生时双亲亲密度双向都应 ≥ ${BREED_MIN_AFFINITY}`);
      ok(!isKinPair(a, b), `${where}:近亲 ${a.npcId} / ${b.npcId} 不许生育`);
      for (const p of [a.npcId, b.npcId]) {
        const prev = lastBirthAt.get(p);
        ok(prev === undefined || nowMs - prev >= BREED_COOLDOWN_MS, `${where}:${p} 距上次出生不足冷却`);
        lastBirthAt.set(p, nowMs);
      }
    }
    stats.grown += advanceStages(store, ROOM, nowMs).length;
    const rr = retireDue(store, world, ROOM, nowMs, rng);
    for (const x of rr.retired) {
      /* 退隐的只能是「带出生记录且已满龄」的行:没有出生记录的原居民、没满龄的孩子都不许进来(「无人搭话」规则已删)。 */
      const was = living.find((r) => r.npcId === x.npcId);
      const bornAt = was === undefined ? undefined : readBreedState(was.state).bornAtMs;
      ok(bornAt !== undefined && nowMs - bornAt >= RETIRE_AGE_MS, `${where}:${x.npcId} 退隐时必须带出生记录且已满 RETIRE_AGE_MS`);
      stats.retiredBy[x.reason]++;
      if (x.toEstate) stats.toEstate++;
      else stats.toHeirs++;
    }
    stats.escrowSkips += rr.skipped.length;

    /* 快脑在两次内核调用之间改写自己的 state.brain(只动 brain,保留其它键) */
    for (let k = 0; k < 2; k++) {
      const all = store.listNpcs(ROOM);
      if (all.length > 0 && rng() < 0.4) {
        const row = all[rand(all.length)];
        const brain = { tick: step, v: rand(1_000_000) };
        store.upsertNpc({ ...row, state: { ...row.state, brain } });
        brains.set(row.npcId, brain);
      }
    }

    /* 对账 */
    const nowLiving = store.listNpcs(ROOM);
    const archived = store.listGenealogy(ROOM, 1_000_000);
    const actual = ledger(store);
    for (const id of new Set([...actual.keys(), ...expected.keys()])) {
      eq(actual.get(id) ?? 0, expected.get(id) ?? 0, `${where}:物品 ${id} 的总量只许因扣食物而减少,不许凭空出现或消失`);
    }
    for (const g of archived) eq(store.npcItems(g.npcId), [], `${where}:${g.npcId} 已归档,名下不许有库存`);
    for (const r of nowLiving) {
      if (r.stage === 'CHILD') {
        eq(store.npcItems(r.npcId), [], `${where}:孩童 ${r.npcId} 不许有库存(出生不发物资)`);
        const born = readBreedState(r.state).bornAtMs;
        ok(born !== undefined && nowMs - born < CHILD_GROWTH_MS, `${where}:${r.npcId} 已满成长期,本步就该转成年`);
      }
      if (brains.has(r.npcId)) eq(r.state.brain, brains.get(r.npcId), `${where}:${r.npcId} 的 state.brain 被覆盖了`);
      if (r.parents.length > 0) {
        eq(r.parents.length, 2, `${where}:${r.npcId} 双亲应为两位`);
        ok(r.parents[0] < r.parents[1] && !r.parents.includes(r.npcId), `${where}:${r.npcId} 的双亲应是两位不同的人`);
      }
    }
    const active = activePopulation(store, ROOM);
    ok(active <= LIVING_NPC_MAX_ACTIVE, `${where}:活跃人口 ${active} 超过硬帽 ${LIVING_NPC_MAX_ACTIVE}`);
    stats.maxActive = Math.max(stats.maxActive, active);
    eq(nowLiving.length + archived.length, ROSTER + ORPHANS + stats.births, `${where}:在世 + 已归档 = 初始 + 累计出生`);
    eq(new Set([...nowLiving.map((n) => n.npcId), ...archived.map((g) => g.npcId)]).size, nowLiving.length + archived.length,
      `${where}:id 不许复用,在世与已归档也不许重叠`);
    const bedKeys = nowLiving.map((r) => readBreedState(r.state).bed?.bedKey).filter((k): k is string => k !== undefined);
    eq(new Set(bedKeys).size, bedKeys.length, `${where}:一张床不许住两个人`);
    eq(world.beds.filter((b) => b.taken).map((b) => b.bedKey).sort(), [...bedKeys].sort(),
      `${where}:世界里被占的床 = 在世者记录的床(无孤儿预订)`);

    h = sha(h + snapshotOf(store) + JSON.stringify(world.beds));
  }
  stats.hash = h;
  return stats;
}

test('FND213-14 守恒性质:固定种子跑 200 个游戏日的繁衍 / 成长 / 退隐混合序列,每一步独立对账', () => {
  const agg = { births: 0, grown: 0, age: 0, estate: 0, heirs: 0, escrow: 0, full: 0, kin: 0, cooldown: 0, maxActive: 0 };
  for (const seed of [11, 22, 33]) {
    const s = runMixed(seed);
    console.log(`  [WS-FND-213] seed ${seed}:出生 ${s.births} 成年 ${s.grown} 退隐 AGE ${s.retiredBy.AGE}`
      + ` 进遗产池 ${s.toEstate} 有继承人 ${s.toHeirs} 托管跳过 ${s.escrowSkips} 峰值活跃 ${s.maxActive} 拒绝 ${JSON.stringify(s.rejects)}`);
    agg.births += s.births;
    agg.grown += s.grown;
    agg.age += s.retiredBy.AGE;
    agg.estate += s.toEstate;
    agg.heirs += s.toHeirs;
    agg.escrow += s.escrowSkips;
    agg.full += s.rejects.POPULATION_FULL ?? 0;
    agg.kin += s.rejects.CLOSE_KIN ?? 0;
    agg.cooldown += s.rejects.COOLDOWN ?? 0;
    agg.maxActive = Math.max(agg.maxActive, s.maxActive);
  }
  /* 序列真的走过了每条路径,否则上面每步对账都是空转 */
  ok(agg.births >= 1, `应有出生:${agg.births}`);
  ok(agg.grown >= 1, `应有孩童成年:${agg.grown}`);
  ok(agg.age >= 1, `应有按年龄退隐:${agg.age}`);
  ok(agg.estate >= 1, `应有遗赠进遗产池:${agg.estate}`);
  ok(agg.heirs >= 1, `应有遗赠给继承人:${agg.heirs}`);
  ok(agg.escrow >= 1, `应有因托管被跳过:${agg.escrow}`);
  ok(agg.full >= 1, `应有被人口闸拒绝:${agg.full}`);
  ok(agg.cooldown >= 1, `应有被冷却闸拒绝:${agg.cooldown}`);
  eq(agg.maxActive, LIVING_NPC_MAX_ACTIVE, '活跃人口真的顶到过硬帽(否则"从不超过"没被逼过)');
});

test('FND213-15 确定性:同种子同输入 ⇒ 整段混合序列的哈希相同;换种子 ⇒ 哈希不同', () => {
  const first = runMixed(11);
  eq(runMixed(11).hash, first.hash, '同种子两次运行哈希相同');
  ok(runMixed(12).hash !== first.hash, '换种子哈希应不同');
});

const failed = report('WS-FND-213');
process.exit(failed > 0 ? 1 : 0);

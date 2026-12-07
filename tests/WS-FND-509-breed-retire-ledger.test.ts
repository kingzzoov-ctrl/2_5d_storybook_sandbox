/**
 * WS-FND-509 · a7impl 步 2:繁衍调度者的退隐与人口账 —— 原居民永不退、孩子按年龄 / 久无人理退隐并放回床位、
 * 每周期限流、「在世 + 已归档 = 初始 + 累计出生」逐轮对得上。
 *
 * ## 为什么要单独钉这一层
 * ```text
 *   内核的退隐规则(npc_breed.ts retireReasonOf):
 *     有 bornAtMs 且年龄 ≥ RETIRE_AGE_MS            ⇒ 'AGE'
 *     互动墙钟(没有就取 bornAtMs)距今 ≥ RETIRE_IDLE_MS ⇒ 'IDLE'
 *     端口回 null 且没有 bornAtMs                    ⇒ 豁免(服务器刚启动时所有人「从未互动」,不能一夜退光整个镇子)
 *   调度者把互动墙钟接到端口上时只认「它认识的孩子」:原居民永远回 null ⇒ 永不退。
 *   这道守卫一旦丢了,被玩家搭过话的原居民会在 14 个游戏日后退隐 —— 507 里原居民没被记墙钟,钉不到它,所以这里单独钉。
 * ```
 *
 * ## 守的是
 *   1  原居民永不退:无出生记录的成年居民跑到 1000 × RETIRE_AGE_MS 之后仍是 ADULT,没有任何归档
 *   2  搭过话的原居民闲置满 RETIRE_IDLE_MS 也不退(noteEngage 只记名册里的孩子)
 *   3  孩子 IDLE 退隐边界:差 1 毫秒仍在,满 RETIRE_IDLE_MS 退隐;族谱留档;名册回调为空
 *   4  搭过话的孩子留下、没搭话的退隐;搭话之后满 RETIRE_IDLE_MS 才退(差 1 毫秒仍在)
 *   5  AGE 退隐:不断被搭话的孩子也在 born + RETIRE_AGE_MS 退隐(差 1 毫秒仍在)
 *   6  退隐放床:三张床被占满时不出生且食物不动;其中无人理的那个退隐的同一周期,新孩子占回那张床
 *   7  每周期至多退 MAX_RETIRE_PER_CALL 个,剩下的下一周期接着退
 *   8  人口账:逐轮「在世 + 已归档 = 2 + 累计出生」,且出生 ≥ 5、退隐 ≥ 3(免得判据空转),在世的孩子不超过床位数
 *
 * 夹具与 WS-FND-506 同形(假房子 + 假居民视图 + 内存居民库);时钟由测试自拨,`runCycle(nowMs)` 给显式时刻。
 *
 * 运行:`tsx tests/WS-FND-509-breed-retire-ledger.test.ts`
 */

import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import type { NpcAgentView } from '../server/src/npc/npc_sim.ts';
import type { BreedChild } from '../server/src/npc/breed_driver.ts';
import {
  BREED_COOLDOWN_MS, BREED_FOOD_COST, BREED_MIN_AFFINITY, GAME_DAY_MS, MAX_RETIRE_PER_CALL,
  RETIRE_AGE_MS, RETIRE_IDLE_MS, readBreedState, withBreedState,
} from '../server/src/npc/npc_breed.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const drvMod = await import('../server/src/npc/breed_driver.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}
const IV = (): number => need(drvMod, 'breed_driver.ts').BREED_DRIVER_INTERVAL_MS;

const ROOM = 'r_a7impl_509';
/** 露水甜莓:最便宜的育儿食物(同 WS-FND-212)。 */
const BERRY = 121;
const T0 = 100 * GAME_DAY_MS;
const BED1 = 517;
const BED2 = 518;
const HOUSE_ID = 'room@4,4';

type Cell = { x: number; y: number };
interface HouseDef { cells: Cell[]; beds: { id: number; x: number; y: number }[] }

function rect(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}

/** 内部 7×7、左上内角 (4,4) ⇒ 民居 id `room@4,4`;三个床位依字典序:`bed@6,6#0`、`bed@8,6#0`、`bed@8,6#1`。 */
const house1 = (): HouseDef => ({ cells: rect(4, 4, 10, 10), beds: [{ id: BED1, x: 6, y: 6 }, { id: BED2, x: 8, y: 6 }] });
/** 远处另一间,一张单人床 `bed@62,62#0`。 */
const house2 = (): HouseDef => ({ cells: rect(60, 60, 66, 66), beds: [{ id: BED1, x: 62, y: 62 }] });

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

/** 预置 `ids` 两两亲密度 80,省得攒周期。 */
function preseedAll(s: LivingWorldStore, ids: string[]): void {
  for (const a of ids) for (const b of ids) if (a !== b) relate(s, a, b, BREED_MIN_AFFINITY);
}

const bornOf = (r: NpcRow): number => readBreedState(r.state).bornAtMs ?? 0;
const bedOf = (r: NpcRow): string => readBreedState(r.state).bed?.bedKey ?? '?';
/** 库里繁衍出来的孩子(有出生记录),按出生时刻升序。 */
const bred = (s: LivingWorldStore): NpcRow[] =>
  s.listNpcs(ROOM).filter((r) => readBreedState(r.state).bornAtMs !== undefined).sort((a, b) => bornOf(a) - bornOf(b));
const berries = (s: LivingWorldStore, id: string): number => s.npcItems(id).find((x) => x.itemId === BERRY)?.count ?? 0;
const archivedCount = (s: LivingWorldStore): number => s.listGenealogy(ROOM, 10_000).length;

function mkView(npcId: string, homeX: number, homeY: number): NpcAgentView {
  return {
    npcId, stage: 'ADULT', level: 5, x: homeX, y: homeY, homeX, homeY,
    behavior: 'PATROL', mode: 'NEAR',
    needs: { hpRatio: 1, hunger: 0.3, energy: 0.9, wealth: 0.5, goalProgress: 0, socialNeed: 0.3 },
  };
}

function mkRig(houses: HouseDef[] = [house1()]) {
  const { createBreedDriver } = need(drvMod, 'breed_driver.ts');
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const views: NpcAgentView[] = [];
  const rosters: BreedChild[][] = [];
  const beds = new Map<string, number>();
  for (const h of houses) for (const b of h.beds) beds.set(`${b.x},${b.y}`, b.id);
  const mkDriver = () => createBreedDriver({
    store, roomId: ROOM, rng: mulberry32(509), residents: () => views,
    options: {
      houses: (): Cell[][] => houses.map((h) => h.cells),
      objAt: (x: number, y: number): number => beds.get(`${x},${y}`) ?? 0,
      nowMs: (): number => clock.t,
      onRoster: (c: BreedChild[]): void => { rosters.push(c); },
    },
  });
  let driver = mkDriver();
  /** 模拟进程重启:同一个库、同一份世界读口,重建调度者(进程内存里的互动墙钟随之清空)。 */
  const restart = (): void => { driver = mkDriver(); };
  /** 加一位成年居民:库里一行 + 视图一条 + 育儿食物(缺省自带够出生一次的量)。 */
  const add = (id: string, x: number, y: number, food = BREED_FOOD_COST): void => {
    store.upsertNpc(mkNpc(id));
    if (food > 0) store.adjustNpcItem(id, BERRY, food);
    views.push(mkView(id, x, y));
  };
  /** 往后走 k 个调度间隔,每个间隔推一个周期。 */
  const cycles = (k: number): void => {
    for (let i = 0; i < k; i += 1) {
      clock.t += IV();
      driver.runCycle(clock.t);
    }
  };
  /** 把墙钟拨到 `at`,再让这些孩子被搭话一次。 */
  const engage = (at: number, ids: readonly string[]): void => {
    clock.t = at;
    for (const id of ids) driver.noteEngage(id);
  };
  return { store, clock, rosters, get driver() { return driver; }, restart, add, cycles, engage };
}

/* ---------- 1~2 原居民永不退 ---------- */

test('FND509-1 原居民永不退:无出生记录的成年居民跑到天荒地老仍是 ADULT', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7, 0); r.add('npc_b', 8, 8, 0);
  for (const at of [T0 + RETIRE_IDLE_MS, T0 + RETIRE_AGE_MS, T0 + 1000 * RETIRE_AGE_MS]) {
    r.clock.t = at;
    r.driver.runCycle(at);
    eq(r.store.getNpc('npc_a')?.stage, 'ADULT', `t = T0 + ${at - T0}:npc_a 仍在`);
    eq(r.store.getNpc('npc_b')?.stage, 'ADULT', `t = T0 + ${at - T0}:npc_b 仍在`);
  }
  eq(r.driver.stats().retired, 0, '一个都没退');
  eq(archivedCount(r.store), 0, '族谱里没有归档');
});

test('FND509-2 搭过话的原居民闲置满 RETIRE_IDLE_MS 也不退(noteEngage 只记名册里的孩子)', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7, 0); r.add('npc_b', 8, 8, 0);
  r.engage(T0, ['npc_a', 'npc_b']);
  r.driver.runCycle(T0 + RETIRE_IDLE_MS);
  eq(r.store.getNpc('npc_a')?.stage, 'ADULT', '满 RETIRE_IDLE_MS:npc_a 没被当成「久无人理」');
  eq(r.store.getNpc('npc_b')?.stage, 'ADULT', '满 RETIRE_IDLE_MS:npc_b 没被当成「久无人理」');
  r.driver.runCycle(T0 + 3 * RETIRE_IDLE_MS);
  eq(r.store.getNpc('npc_a')?.stage, 'ADULT', '三倍闲置期之后仍在');
  eq(r.store.getNpc('npc_b')?.stage, 'ADULT', '三倍闲置期之后仍在');
  eq(r.driver.stats().retired, 0, '一个都没退');
});

/* ---------- 3~5 孩子的退隐 ---------- */

test('FND509-3 孩子 IDLE 退隐边界:差 1 毫秒仍在,满 RETIRE_IDLE_MS 退隐;族谱留档;名册回调为空', () => {
  const r = mkRig();
  /* 食物恰好够出生一次:之后没有第二个孩子来搅局。 */
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8, 0);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  r.cycles(1);
  const kid = bred(r.store)[0]!;
  const born = bornOf(kid);
  eq(born, T0 + IV(), '出生在第一个周期');
  eq(r.rosters.length, 1, '出生回调了一次名册');

  r.driver.runCycle(born + RETIRE_IDLE_MS - 1);
  eq(r.store.getNpc(kid.npcId)?.stage, 'ADULT', '差 1 毫秒:仍在,且已长成成年(退隐只看成年行)');
  eq(r.driver.stats().retired, 0, '差 1 毫秒:没退');
  eq(r.rosters.length, 1, '长成成年不改名册 ⇒ 不回调');

  r.driver.runCycle(born + RETIRE_IDLE_MS);
  eq(r.store.getNpc(kid.npcId), null, '满 RETIRE_IDLE_MS 无人搭话:退隐(行已归档)');
  ok(r.store.getGenealogy(kid.npcId) !== null, '族谱里留了档');
  eq(r.driver.stats().retired, 1, 'stats().retired = 1');
  eq(r.rosters.length, 2, '退隐回调了一次名册');
  eq(r.rosters[1], [], '回调的名册为空');
  eq(r.driver.children(), [], 'children() 同步清空');
  eq(r.store.getNpc('npc_a')?.stage, 'ADULT', '双亲还在');
  eq(r.store.getNpc('npc_b')?.stage, 'ADULT', '双亲还在');
});

test('FND509-4 搭过话的孩子留下、没搭话的退隐;搭话之后满 RETIRE_IDLE_MS 才退', () => {
  const r = mkRig([house1(), house2()]);
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8, 0);
  r.add('npc_c', 63, 63); r.add('npc_d', 64, 64, 0);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  preseedAll(r.store, ['npc_c', 'npc_d']);
  r.cycles(2);
  const kidA = bred(r.store).find((k) => k.parents.includes('npc_a'));
  const kidB = bred(r.store).find((k) => k.parents.includes('npc_c'));
  ok(kidA !== undefined && kidB !== undefined, '前置:两间屋各出生一个孩子');
  eq(r.driver.stats().births, 2, '前置:出生 2 次');
  const a = kidA!.npcId;
  const b = kidB!.npcId;
  const bornA = bornOf(kidA!);
  const bornB = bornOf(kidB!);

  /* A 在自己的退隐线前 10 毫秒被搭话一次;B 始终无人理。 */
  const tE = bornA + RETIRE_IDLE_MS - 10;
  r.engage(tE, [a]);

  r.driver.runCycle(bornB + RETIRE_IDLE_MS - 1);
  ok(r.store.getNpc(b) !== null, 'B 差 1 毫秒:仍在');
  ok(r.store.getNpc(a) !== null, 'A 仍在');

  r.driver.runCycle(bornB + RETIRE_IDLE_MS);
  eq(r.store.getNpc(b), null, 'B 无人搭话,满 RETIRE_IDLE_MS 退隐');
  ok(r.store.getGenealogy(b) !== null, 'B 族谱留档');
  ok(r.store.getNpc(a) !== null, 'A 搭过话:留下(从出生起算早该退了,是搭话把它续住的)');
  eq(r.driver.children().map((c) => c.npcId), [a], '名册只剩 A');

  r.driver.runCycle(tE + RETIRE_IDLE_MS - 1);
  ok(r.store.getNpc(a) !== null, 'A 搭话后差 1 毫秒:仍在');
  r.driver.runCycle(tE + RETIRE_IDLE_MS);
  eq(r.store.getNpc(a), null, 'A 搭话后满 RETIRE_IDLE_MS:退隐');
  eq(r.driver.children(), [], '名册清空');
  eq(r.driver.stats().retired, 2, '共退 2 个');
});

test('FND509-5 AGE 退隐:不断被搭话的孩子也在 born + RETIRE_AGE_MS 退隐', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8, 0);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  r.cycles(1);
  const kid = bred(r.store)[0]!;
  const id = kid.npcId;
  const born = bornOf(kid);

  /* 每一步之前都搭话一次:互动墙钟永远是新的,IDLE 永远不会触发。 */
  const stepTo = (at: number): void => {
    r.engage(at, [id]);
    r.driver.runCycle(at);
  };
  for (let k = 1; k <= 4; k += 1) stepTo(born + k * BREED_COOLDOWN_MS);
  stepTo(born + RETIRE_AGE_MS - 1);
  eq(r.store.getNpc(id)?.stage, 'ADULT', '差 1 毫秒满龄:仍在(一路被搭话,没有 IDLE)');
  eq(r.driver.stats().retired, 0, '没退');

  stepTo(born + RETIRE_AGE_MS);
  eq(r.store.getNpc(id), null, '满 RETIRE_AGE_MS:即使刚被搭话也退隐(AGE 与 IDLE 无关)');
  ok(r.store.getGenealogy(id) !== null, '族谱留档');
  eq(r.driver.stats().retired, 1, 'stats().retired = 1');
});

/* ---------- 6 退隐放床 ---------- */

test('FND509-6 退隐放床:三张床占满时不出生且食物不动;无人理的那个退隐的同一周期,新孩子占回那张床', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  const topUp = (): void => { r.store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST); };
  const idsOf = (): string[] => bred(r.store).map((k) => k.npcId);

  r.cycles(1);
  let t = T0 + IV();
  /* 第 2、3 个孩子:每轮出生前先搭话在世的孩子,免得被 IDLE 退掉。 */
  for (let round = 2; round <= 3; round += 1) {
    topUp();
    t += BREED_COOLDOWN_MS;
    r.engage(t, idsOf());
    r.driver.runCycle(t);
  }
  const [kid1, kid2, kid3] = bred(r.store);
  eq(bred(r.store).map(bedOf), ['bed@6,6#0', 'bed@8,6#0', 'bed@8,6#1'], '前置:三个孩子占满三张床');
  eq(r.driver.stats().births, 3, '前置:出生 3 次');

  /* 第 4 轮:床满。只搭话 kid1 / kid3(kid2 自第 3 轮起无人理)。 */
  topUp();
  t += BREED_COOLDOWN_MS;
  r.engage(t, [kid1!.npcId, kid3!.npcId]);
  const foodBefore = berries(r.store, 'npc_a') + berries(r.store, 'npc_b');
  r.driver.runCycle(t);
  eq(r.driver.stats().births, 3, '床满 ⇒ 不出生');
  eq(berries(r.store, 'npc_a') + berries(r.store, 'npc_b'), foodBefore, '没床的试探没吞食物');
  ok(r.store.getNpc(kid2!.npcId) !== null, 'kid2 还没到退隐线');

  /* 第 5 轮:kid2 距上次被搭话恰满 RETIRE_IDLE_MS ⇒ 退隐,同一周期里新孩子占回它的床。 */
  topUp();
  t += BREED_COOLDOWN_MS;
  r.engage(t, [kid1!.npcId, kid3!.npcId]);
  r.driver.runCycle(t);
  eq(r.store.getNpc(kid2!.npcId), null, 'kid2 退隐');
  eq(r.driver.stats().retired, 1, '退 1 个');
  eq(r.driver.stats().births, 4, '腾出床位的同一周期里出生第 4 个');
  const kid4 = bred(r.store).find((k) => ![kid1!.npcId, kid3!.npcId].includes(k.npcId));
  eq(kid4 === undefined ? null : bedOf(kid4), 'bed@8,6#0', '新孩子占回 kid2 腾出的那张床');
  eq(bred(r.store).map(bedOf).sort(), ['bed@6,6#0', 'bed@8,6#0', 'bed@8,6#1'], '三张床仍恰好各有一个主人');
  eq(readBreedState(kid4!.state).bed?.homeRoomId, HOUSE_ID, '床位所在民居不变');
});

/* ---------- 7 限流 ---------- */

test('FND509-7 每周期至多退 MAX_RETIRE_PER_CALL 个,剩下的下一周期接着退', () => {
  const r = mkRig();
  const KIDS = 5;
  for (let i = 1; i <= KIDS; i += 1) {
    r.store.upsertNpc(mkNpc(`npc_kid_${i}`, {
      state: withBreedState({}, { bornAtMs: T0, bed: { homeRoomId: HOUSE_ID, bedKey: `bed@${i},${i}#0` } }),
    }));
  }
  const left = (): string[] => r.store.listNpcs(ROOM).map((x) => x.npcId);
  const at = T0 + RETIRE_IDLE_MS;
  eq(MAX_RETIRE_PER_CALL, 2, '前置:内核每次最多退 2 个(判据按这个数写)');

  r.driver.runCycle(at);
  eq(left(), ['npc_kid_3', 'npc_kid_4', 'npc_kid_5'], '第 1 周期:退 2 个(npcId 字典序在前的)');
  eq(r.driver.stats().retired, 2, 'stats().retired = 2');
  r.driver.runCycle(at + 1);
  eq(left(), ['npc_kid_5'], '第 2 周期:再退 2 个');
  r.driver.runCycle(at + 2);
  eq(left(), [], '第 3 周期:退完');
  eq(archivedCount(r.store), KIDS, '五个都留了档');
  eq(r.driver.stats().retired, KIDS, 'stats().retired = 5');
});

/* ---------- 8 人口账 ---------- */

test('FND509-8 人口账:逐轮「在世 + 已归档 = 2 + 累计出生」,出生 ≥ 5、退隐 ≥ 3,在世的孩子不超过床位数', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7, 0); r.add('npc_b', 8, 8, 0);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  const ROUNDS = 14;
  const bad: string[] = [];
  let t = T0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    t = round === 1 ? T0 + IV() : t + BREED_COOLDOWN_MS;
    r.clock.t = t;
    if (berries(r.store, 'npc_a') + berries(r.store, 'npc_b') < BREED_FOOD_COST) {
      r.store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
    }
    r.driver.runCycle(t);
    const alive = r.store.listNpcs(ROOM).length;
    const archived = archivedCount(r.store);
    const st = r.driver.stats();
    if (alive + archived !== 2 + st.births) bad.push(`第 ${round} 轮:在世 ${alive} + 归档 ${archived} ≠ 2 + 出生 ${st.births}`);
    if (st.retired !== archived) bad.push(`第 ${round} 轮:stats().retired ${st.retired} ≠ 归档 ${archived}`);
    if (alive - 2 > 3) bad.push(`第 ${round} 轮:在世的孩子 ${alive - 2} 超过床位数 3`);
  }
  eq(bad, [], '每一轮的账都对得上');
  const st = r.driver.stats();
  ok(st.births >= 5, `出生足够多,免得判据空转(实测 ${st.births})`);
  ok(st.retired >= 3, `退隐足够多,免得判据空转(实测 ${st.retired})`);
  eq(r.store.getNpc('npc_a')?.stage, 'ADULT', '双亲始终在');
  eq(r.store.getNpc('npc_b')?.stage, 'ADULT', '双亲始终在');
});

/* ---------- 9 重启宽限 ---------- */

test('FND509-9 重启宽限:重启后孩子的空闲起点从重启那一刻算,不因「互动墙钟清空」被当场按 IDLE 退隐;宽限有限', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8, 0);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  r.cycles(1);
  const kid = bred(r.store)[0];
  ok(kid !== undefined, '前置:出生一个孩子');
  const id = kid!.npcId;
  const born = bornOf(kid!);

  /* 出生后即将满 RETIRE_IDLE_MS 时进程重启:互动墙钟是进程内存,重启即清。 */
  const tRestart = born + RETIRE_IDLE_MS - 1000;
  r.clock.t = tRestart;
  r.restart();

  /* 重启后才过 2 秒,但距出生已超过 RETIRE_IDLE_MS:不许在重启后的第一个周期退隐。 */
  r.driver.runCycle(born + RETIRE_IDLE_MS + 1000);
  ok(r.store.getNpc(id) !== null, '重启后第一个周期:孩子仍在(空闲起点从重启算,不从出生算)');
  eq(r.driver.stats().retired, 0, '重启后新调度者一个都没退');

  /* 宽限有限:从重启起算差 1 毫秒仍在,满 RETIRE_IDLE_MS 退隐。 */
  r.driver.runCycle(tRestart + RETIRE_IDLE_MS - 1);
  ok(r.store.getNpc(id) !== null, '距重启差 1 毫秒:仍在');
  r.driver.runCycle(tRestart + RETIRE_IDLE_MS);
  eq(r.store.getNpc(id), null, '距重启满 RETIRE_IDLE_MS 且始终无人搭话:退隐(宽限不是永生)');
  ok(r.store.getGenealogy(id) !== null, '族谱留档');
});

report('WS-FND-509-breed-retire-ledger');

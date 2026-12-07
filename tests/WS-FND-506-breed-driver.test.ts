/**
 * WS-FND-506 · a7impl 步 2:繁衍调度者(`server/src/npc/breed_driver.ts`)。
 *
 * ## 调度者做什么
 * ```text
 *   每个周期(墙钟 BREED_DRIVER_INTERVAL_MS 一次)依次:
 *     advanceStages → retireDue → 同住累积亲密度(α)→ 至多一次出生 → 刷新孩子名册(变了才回调)
 *   亲密度只来自「同住」:成年居民的家点离某间含床的闭合房间不超过 HOUSING_RADIUS_CELLS,
 *   同一间里两两每周期互加 AFFINITY_PER_CYCLE(双向,封顶 AFFINITY_CAP,已高于封顶的不降)。
 *   闸 3(BREED_MIN_AFFINITY)一个字不改:到闸要 ceil(80 / 每周期增量) 个周期,不许直接写到阈值(β 已否决)。
 * ```
 *
 * ## 守的是
 *   1  常量不变量:每周期增量 < 闸 3(不许一次到阈值);封顶 ≥ 闸 3;间隔与半径为正
 *   2  同住累积:同屋互加、不同屋不串、无床的屋不算、孤立的居民没有;不抹掉已有关系行的 trust / 摘要
 *   3  距离口径:恰好 HOUSING_RADIUS_CELLS 算同住,多 1 格不算
 *   4  封顶:接近封顶只加到封顶;已高于封顶的不降
 *   5  闸 3 真生效:差一个周期不出生(亲密度仍 < 80),到点才出生
 *   6  床位绑定:出生的孩子占字典序第一张空床;占用从库里现算(成年孩子仍占床);床用完不再出生,食物不被吞
 *   7  每周期至多一次出生,逐对按 npcId 字典序试
 *   8  逐对试到第一个成功:不健康 / 饿 / 逃跑 / 狩猎中的被闸挡下,下一对照样出生
 *   9  健康口径边界:恰好 HEALTHY_MIN_HP_RATIO / HEALTHY_MAX_HUNGER 算健康,差一点不算
 *  10  人口满 ⇒ 收手且不报错;空出一个名额后照常出生
 *  11  成长:差 1 毫秒仍是 CHILD,满 CHILD_GROWTH_MS 转 ADULT
 *  12  名册:出生后回调一次(含站位 = 床格);没变不回调;`listBredChildren` 只认带出生记录的在世孩子;重建调度者即得名册
 *  13  tick 节拍:首拍不跑,满一个间隔才跑一次;钟不走永不跑
 *  14  永不外抛:世界读口抛错只进 stats().lastError,之后恢复照常
 *
 * 运行:`tsx tests/WS-FND-506-breed-driver.test.ts`
 */

import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import type { NpcAgentView, NpcBehaviorId } from '../server/src/npc/npc_sim.ts';
import {
  BREED_COOLDOWN_MS, BREED_FOOD_COST, BREED_MIN_AFFINITY, CHILD_GROWTH_MS, GAME_DAY_MS,
  activePopulation, readBreedState, withBreedState,
} from '../server/src/npc/npc_breed.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const drvMod = await import('../server/src/npc/breed_driver.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}

const ROOM = 'r_a7impl_506';
/** 露水甜莓:最便宜的育儿食物(同 WS-FND-212)。 */
const BERRY = 121;
const T0 = 100 * GAME_DAY_MS;
const BED1 = 517;
const BED2 = 518;

type Cell = { x: number; y: number };
interface HouseDef { cells: Cell[]; beds: { id: number; x: number; y: number }[] }

function rect(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}

/** 内部 7×7、左上内角 (4,4) ⇒ 民居 id `room@4,4`;三个床位:`bed@6,6#0`、`bed@8,6#0`、`bed@8,6#1`。 */
const houseWithBeds = (): HouseDef => ({ cells: rect(4, 4, 10, 10), beds: [{ id: BED1, x: 6, y: 6 }, { id: BED2, x: 8, y: 6 }] });
const HOUSE_ID = 'room@4,4';

function mkNpc(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 5, xp: 0,
    classes: { SWORDSMAN: 100 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

function relate(store: LivingWorldStore, from: string, to: string, affinity: number, trust = 0, memorySummary = ''): void {
  store.upsertNpc(store.getNpc(from) ?? mkNpc(from));
  store.upsertRelation({ npcId: from, targetId: to, targetType: 'NPC', affinity, trust, memorySummary });
}

const aff = (s: LivingWorldStore, from: string, to: string): number | null => s.getRelation(from, to)?.affinity ?? null;
const berries = (s: LivingWorldStore, id: string): number => s.npcItems(id).find((x) => x.itemId === BERRY)?.count ?? 0;
const byBorn = (a: NpcRow, b: NpcRow): number => (readBreedState(a.state).bornAtMs ?? 0) - (readBreedState(b.state).bornAtMs ?? 0);
const bred = (s: LivingWorldStore): NpcRow[] =>
  s.listNpcs(ROOM).filter((r) => readBreedState(r.state).bornAtMs !== undefined).sort(byBorn);

function mkView(npcId: string, homeX: number, homeY: number, over: { hp?: number; hunger?: number; behavior?: NpcBehaviorId } = {}): NpcAgentView {
  return {
    npcId, stage: 'ADULT', level: 5, x: homeX, y: homeY, homeX, homeY,
    behavior: over.behavior ?? 'PATROL', mode: 'NEAR',
    needs: { hpRatio: over.hp ?? 1, hunger: over.hunger ?? 0.3, energy: 0.9, wealth: 0.5, goalProgress: 0, socialNeed: 0.3 },
  };
}

function mkRig(houses: HouseDef[] = [houseWithBeds()]) {
  const { createBreedDriver } = need(drvMod, 'breed_driver.ts');
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const views: NpcAgentView[] = [];
  const rosters: ReturnType<ReturnType<typeof createBreedDriver>['children']>[] = [];
  const flags = { throwHouses: false };
  const beds = new Map<string, number>();
  for (const h of houses) for (const b of h.beds) beds.set(`${b.x},${b.y}`, b.id);
  const options = {
    houses: (): Cell[][] => {
      if (flags.throwHouses) throw new Error('房间扫描炸了');
      return houses.map((h) => h.cells);
    },
    objAt: (x: number, y: number): number => beds.get(`${x},${y}`) ?? 0,
    nowMs: (): number => clock.t,
    onRoster: (c: ReturnType<ReturnType<typeof createBreedDriver>['children']>): void => { rosters.push(c); },
  };
  const driver = createBreedDriver({ store, roomId: ROOM, rng: mulberry32(506), options, residents: () => views });
  /** 加一位成年居民:库里一行 + 视图一条 + 默认自带够用的育儿食物。 */
  const add = (id: string, x: number, y: number, over: Parameters<typeof mkView>[3] = {}, food = BREED_FOOD_COST): void => {
    store.upsertNpc(mkNpc(id));
    if (food > 0) store.adjustNpcItem(id, BERRY, food);
    views.push(mkView(id, x, y, over));
  };
  /** 往后走 k 个周期(每个周期推进一个调度间隔)。 */
  const cycles = (k: number): void => {
    for (let i = 0; i < k; i += 1) {
      clock.t += need(drvMod, 'breed_driver.ts').BREED_DRIVER_INTERVAL_MS;
      driver.runCycle(clock.t);
    }
  };
  return { store, clock, views, rosters, flags, driver, add, cycles };
}

/** 到闸 3 需要的周期数。 */
function cyclesToGate(): number {
  const { AFFINITY_PER_CYCLE } = need(drvMod, 'breed_driver.ts');
  return Math.ceil(BREED_MIN_AFFINITY / AFFINITY_PER_CYCLE);
}

/* ---------- 1 常量不变量 ---------- */

test('FND506-1 常量不变量:增量 < 闸 3、封顶 ≥ 闸 3、间隔与半径为正', () => {
  const m = need(drvMod, 'breed_driver.ts');
  ok(m.AFFINITY_PER_CYCLE >= 1, '每周期至少加 1');
  ok(m.AFFINITY_PER_CYCLE < BREED_MIN_AFFINITY, '每周期增量必须远小于闸 3,不许一次到阈值(β 已否决)');
  ok(m.AFFINITY_CAP >= BREED_MIN_AFFINITY, '封顶不低于闸 3,否则永远到不了');
  ok(m.BREED_DRIVER_INTERVAL_MS > 0, '间隔为正');
  ok(m.HOUSING_RADIUS_CELLS > 0, '同住半径为正');
  ok(cyclesToGate() >= 10, '到闸 3 至少要十来个周期:亲密度是靠日子攒出来的');
});

/* ---------- 2~3 同住累积 ---------- */

test('FND506-2 同住累积:同屋互加、不同屋不串、无床的屋 / 孤立者没有;不抹掉已有关系行', () => {
  const m = need(drvMod, 'breed_driver.ts');
  const h1 = houseWithBeds();
  const h2: HouseDef = { cells: rect(60, 60, 66, 66), beds: [{ id: BED1, x: 62, y: 62 }] };
  const bedless: HouseDef = { cells: rect(120, 120, 126, 126), beds: [] };
  const r = mkRig([h1, h2, bedless]);
  /* 食物给 0:本条只看亲密度,不让出生掺进来。 */
  r.add('npc_a', 7, 7, {}, 0); r.add('npc_b', 8, 8, {}, 0);
  r.add('npc_c', 63, 63, {}, 0); r.add('npc_d', 64, 64, {}, 0);
  r.add('npc_e', 123, 123, {}, 0); r.add('npc_f', 124, 124, {}, 0);
  r.add('npc_g', 300, 300, {}, 0);
  relate(r.store, 'npc_a', 'npc_b', 0, 7, '旧事');
  r.cycles(1);
  eq(aff(r.store, 'npc_a', 'npc_b'), m.AFFINITY_PER_CYCLE, 'a → b 加了一个增量');
  eq(aff(r.store, 'npc_b', 'npc_a'), m.AFFINITY_PER_CYCLE, 'b → a 也加了(双向)');
  eq(aff(r.store, 'npc_c', 'npc_d'), m.AFFINITY_PER_CYCLE, '另一间屋里的 c → d');
  eq(aff(r.store, 'npc_d', 'npc_c'), m.AFFINITY_PER_CYCLE, 'd → c');
  eq(aff(r.store, 'npc_a', 'npc_c'), null, '不同屋不串');
  eq(aff(r.store, 'npc_e', 'npc_f'), null, '无床的屋不算住处');
  eq(aff(r.store, 'npc_g', 'npc_a'), null, '孤立居民没有');
  const row = r.store.getRelation('npc_a', 'npc_b');
  eq(row?.trust, 7, '已有关系行的 trust 原样保留');
  eq(row?.memorySummary, '旧事', '已有关系行的记忆摘要原样保留');
  eq(row?.targetType, 'NPC', '关系类型是 NPC');
  r.cycles(2);
  eq(aff(r.store, 'npc_a', 'npc_b'), 3 * m.AFFINITY_PER_CYCLE, '三个周期 = 三个增量');
});

test('FND506-3 距离口径:恰好 HOUSING_RADIUS_CELLS 算同住,多 1 格不算', () => {
  const m = need(drvMod, 'breed_driver.ts');
  const r = mkRig();
  r.add('npc_anchor', 7, 7, {}, 0);
  /* 屋内最靠东的格是 x = 10;家点放在同一行 y = 7 上,距离就是 x 差。 */
  r.add('npc_edge', 10 + m.HOUSING_RADIUS_CELLS, 7, {}, 0);
  r.add('npc_out', 10 + m.HOUSING_RADIUS_CELLS + 1, 7, {}, 0);
  r.cycles(1);
  eq(aff(r.store, 'npc_anchor', 'npc_edge'), m.AFFINITY_PER_CYCLE, '恰好在半径上:同住');
  eq(aff(r.store, 'npc_edge', 'npc_anchor'), m.AFFINITY_PER_CYCLE, '双向');
  eq(aff(r.store, 'npc_anchor', 'npc_out'), null, '多 1 格:不同住');
  eq(aff(r.store, 'npc_edge', 'npc_out'), null, '边上的与屋外的也不互加');
  /* y 方向:屋内最靠南的一行是 y = 10,x 取屋内的 7,使 x 方向距离为 0,只有 y 方向能区分同住与否
     (只比 x 的实现会把 npc_south_out 也当成同住)。 */
  r.add('npc_south', 7, 10 + m.HOUSING_RADIUS_CELLS, {}, 0);
  r.add('npc_south_out', 7, 10 + m.HOUSING_RADIUS_CELLS + 1, {}, 0);
  r.cycles(1);
  eq(aff(r.store, 'npc_anchor', 'npc_south'), m.AFFINITY_PER_CYCLE, '南向恰好在半径上:同住(第 2 个周期才加入,累计 1 个增量)');
  eq(aff(r.store, 'npc_anchor', 'npc_south_out'), null, '南向多 1 格:不同住');
  eq(aff(r.store, 'npc_edge', 'npc_south_out'), null, '边上的与南向屋外的也不互加');
});

test('FND506-4 封顶:接近封顶只加到封顶;已高于封顶的不降', () => {
  const m = need(drvMod, 'breed_driver.ts');
  const r = mkRig();
  r.add('npc_a', 7, 7, {}, 0); r.add('npc_b', 8, 8, {}, 0); r.add('npc_c', 9, 9, {}, 0);
  relate(r.store, 'npc_a', 'npc_b', m.AFFINITY_CAP - 1);
  relate(r.store, 'npc_b', 'npc_a', m.AFFINITY_CAP + 50);
  r.cycles(1);
  eq(aff(r.store, 'npc_a', 'npc_b'), m.AFFINITY_CAP, '差 1 封顶 ⇒ 只加到封顶,不越过');
  eq(aff(r.store, 'npc_b', 'npc_a'), m.AFFINITY_CAP + 50, '别处写出来的高值不被拉低');
});

/* ---------- 5 闸 3 真生效 ---------- */

test('FND506-5 闸 3 真生效:差一个周期不出生,到点才出生', () => {
  const m = need(drvMod, 'breed_driver.ts');
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  const n = cyclesToGate();
  r.cycles(n - 1);
  eq(bred(r.store).length, 0, `${n - 1} 个周期:亲密度还不够,不出生`);
  const before = aff(r.store, 'npc_a', 'npc_b') ?? -1;
  eq(before, (n - 1) * m.AFFINITY_PER_CYCLE, '亲密度正好是攒出来的,没被一步写到阈值');
  ok(before < BREED_MIN_AFFINITY, '且仍低于闸 3');
  eq(berries(r.store, 'npc_a') + berries(r.store, 'npc_b'), 2 * BREED_FOOD_COST, '被闸挡下的试探没动食物');
  r.cycles(1);
  eq(bred(r.store).length, 1, `第 ${n} 个周期出生`);
  eq(r.driver.stats().births, 1, 'stats().births = 1');
  ok((aff(r.store, 'npc_a', 'npc_b') ?? 0) >= BREED_MIN_AFFINITY, '此刻双向都 ≥ 闸 3');
});

/* ---------- 6 床位绑定 ---------- */

test('FND506-6 床位绑定:孩子占字典序第一张空床;占用从库里现算;床用完不再出生且不吞食物', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  r.cycles(cyclesToGate());
  const bedsOf = (): string[] => bred(r.store).map((c) => readBreedState(c.state).bed?.bedKey ?? '?');
  eq(readBreedState(bred(r.store)[0]!.state).bed, { homeRoomId: HOUSE_ID, bedKey: 'bed@6,6#0' }, '第一个孩子:第一张床');
  /* 内核的 IDLE 规则(npc_breed.ts retireReasonOf):有出生时刻的孩子满 RETIRE_IDLE_MS 无人搭话就退隐、床位放回。
     本条只看床位绑定,所以每轮出生前先把时钟拨到该轮时刻、搭话所有在世的孩子;退隐放床另在 509 单独钉。 */
  const engageKids = (at: number): void => {
    r.clock.t = at;
    for (const c of r.driver.children()) r.driver.noteEngage(c.npcId);
  };
  for (let round = 2; round <= 3; round += 1) {
    r.store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
    const last = Math.max(...bred(r.store).map((c) => readBreedState(c.state).bornAtMs ?? 0));
    const at = last + BREED_COOLDOWN_MS;
    engageKids(at);
    r.driver.runCycle(at);
  }
  eq(bedsOf(), ['bed@6,6#0', 'bed@8,6#0', 'bed@8,6#1'], '三个孩子依次占三张床(成年了的前一个孩子仍占着床)');
  const stages = bred(r.store).map((c) => c.stage);
  ok(stages[0] === 'ADULT' && stages[1] === 'ADULT', '前两个孩子已长成成年,床还在他们名下');
  /* 第四次:床用完。 */
  r.store.adjustNpcItem('npc_a', BERRY, BREED_FOOD_COST);
  const foodBefore = berries(r.store, 'npc_a') + berries(r.store, 'npc_b');
  const last = Math.max(...bred(r.store).map((c) => readBreedState(c.state).bornAtMs ?? 0));
  r.driver.runCycle(last + BREED_COOLDOWN_MS);
  eq(bred(r.store).length, 3, '床用完 ⇒ 不再出生');
  eq(berries(r.store, 'npc_a') + berries(r.store, 'npc_b'), foodBefore, '没床的试探没吞食物');
  eq(r.store.getNpc('npc_a')?.stage, 'ADULT', '双亲还在(原居民没被退隐)');
  eq(r.store.getNpc('npc_b')?.stage, 'ADULT', '双亲还在');
});

/* ---------- 7~9 逐对试 ---------- */

/** 预置 `ids` 两两亲密度 80,省得攒周期。 */
function preseedAll(s: LivingWorldStore, ids: string[]): void {
  for (const a of ids) for (const b of ids) if (a !== b) relate(s, a, b, BREED_MIN_AFFINITY);
}

test('FND506-7 每周期至多一次出生,逐对按 npcId 字典序试', () => {
  const r = mkRig();
  const ids = ['npc_a', 'npc_b', 'npc_c', 'npc_d'];
  /* 乱序加入(d、b、c、a):居民视图的顺序与 npcId 字典序不同,不排序的实现会先试 d / b。 */
  for (const id of ['npc_d', 'npc_b', 'npc_c', 'npc_a']) r.add(id, 7 + ids.indexOf(id), 7);
  preseedAll(r.store, ids);
  r.cycles(1);
  const kids = bred(r.store);
  eq(kids.length, 1, '四位合格的成年同住,一个周期也只出生一个');
  eq([...kids[0]!.parents].sort(), ['npc_a', 'npc_b'], '字典序第一对');
  eq(r.driver.stats().births, 1, 'stats().births = 1');
});

test('FND506-8 逐对试到第一个成功:不健康 / 饿 / 逃跑 / 狩猎中的被闸挡下', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7, { hp: 0.2 });
  r.add('npc_b', 8, 7, { hunger: 0.95 });
  r.add('npc_c', 9, 7, { behavior: 'FLEE' });
  r.add('npc_d', 7, 8, { behavior: 'HUNT' });
  r.add('npc_e', 8, 8); r.add('npc_f', 9, 8);
  preseedAll(r.store, ['npc_a', 'npc_b', 'npc_c', 'npc_d', 'npc_e', 'npc_f']);
  r.cycles(1);
  const kids = bred(r.store);
  eq(kids.length, 1, '前面四位都被闸挡下,e / f 这一对出生');
  eq([...kids[0]!.parents].sort(), ['npc_e', 'npc_f'], '双亲是 e 与 f');
  for (const id of ['npc_a', 'npc_b', 'npc_c', 'npc_d']) eq(berries(r.store, id), BREED_FOOD_COST, `${id} 的食物原封不动`);
});

test('FND506-9 健康口径边界:恰好 HEALTHY_MIN_HP_RATIO / HEALTHY_MAX_HUNGER 算健康,差一点不算', () => {
  const m = need(drvMod, 'breed_driver.ts');
  const trial = (over: { hp?: number; hunger?: number }): number => {
    const r = mkRig();
    r.add('npc_g', 7, 7, over); r.add('npc_h', 8, 8);
    preseedAll(r.store, ['npc_g', 'npc_h']);
    r.cycles(1);
    return bred(r.store).length;
  };
  eq(trial({ hp: m.HEALTHY_MIN_HP_RATIO, hunger: m.HEALTHY_MAX_HUNGER }), 1, '两个边界值恰好都算健康');
  eq(trial({ hp: m.HEALTHY_MIN_HP_RATIO - 0.001 }), 0, '血量差一点 ⇒ 不健康');
  eq(trial({ hunger: m.HEALTHY_MAX_HUNGER + 0.001 }), 0, '饥饿差一点 ⇒ 不健康');
  eq(trial({ behavior: 'FLEE' } as { hp?: number }), 0, '逃跑中 ⇒ 在战斗');
});

/* ---------- 10 人口满 ---------- */

test('FND506-10 人口满 ⇒ 收手且不报错;空出一个名额后照常出生', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  let i = 0;
  while (activePopulation(r.store, ROOM) < LIVING_NPC_MAX_ACTIVE) r.store.upsertNpc(mkNpc(`npc_f${String(i++).padStart(3, '0')}`));
  r.cycles(1);
  eq(bred(r.store).length, 0, '人口满 ⇒ 不出生');
  eq(r.driver.stats().errors, 0, '人口满不是错误');
  const filler = r.store.getNpc('npc_f000')!;
  r.store.upsertNpc({ ...filler, stage: 'RETIRED' });
  r.cycles(1);
  eq(bred(r.store).length, 1, '空出一个名额 ⇒ 出生');
});

/* ---------- 11 成长 ---------- */

test('FND506-11 成长:差 1 毫秒仍是 CHILD,满 CHILD_GROWTH_MS 转 ADULT', () => {
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  r.cycles(1);
  const kid = bred(r.store)[0]!;
  const born = readBreedState(kid.state).bornAtMs!;
  eq(kid.stage, 'CHILD', '刚出生是 CHILD');
  r.driver.runCycle(born + CHILD_GROWTH_MS - 1);
  eq(r.store.getNpc(kid.npcId)?.stage, 'CHILD', '差 1 毫秒仍是 CHILD');
  eq(r.driver.stats().grown, 0, '还没有成长记录');
  r.driver.runCycle(born + CHILD_GROWTH_MS);
  eq(r.store.getNpc(kid.npcId)?.stage, 'ADULT', '满期转 ADULT');
  eq(r.driver.stats().grown, 1, 'stats().grown = 1');
});

/* ---------- 12 名册 ---------- */

test('FND506-12 名册:出生后回调一次(站位 = 床格);没变不回调;重建调度者即得名册', () => {
  const { listBredChildren, createBreedDriver } = need(drvMod, 'breed_driver.ts');
  const r = mkRig();
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  preseedAll(r.store, ['npc_a', 'npc_b']);
  eq(r.driver.children(), [], '没出生之前名册为空');
  eq(r.rosters.length, 0, '没变 ⇒ 不回调');
  r.cycles(1);
  const kid = bred(r.store)[0]!;
  eq(r.rosters.length, 1, '出生 ⇒ 回调一次');
  eq(r.rosters[0], [{ npcId: kid.npcId, name: kid.name, home: { x: 6, y: 6 } }], '名册项:id、名字、站位 = 床格');
  eq(r.driver.children(), r.rosters[0]!, 'children() 与回调同一份');
  r.cycles(1);
  eq(r.rosters.length, 1, '名册没变 ⇒ 不再回调');
  eq(listBredChildren(r.store, ROOM), r.rosters[0]!, '纯函数与调度者同口径');
  /* 重建调度者(重启):立刻拿到名册,且不触发回调。 */
  const reborn = createBreedDriver({
    store: r.store, roomId: ROOM, rng: mulberry32(1), residents: () => [],
    options: { houses: () => [], objAt: () => 0, nowMs: () => T0, onRoster: () => { throw new Error('重建时不该回调'); } },
  });
  eq(reborn.children(), r.rosters[0]!, '重启后名册立刻重建');
  /* 不是繁衍出来的 CHILD 与已退隐的都不在名册里。 */
  r.store.upsertNpc(mkNpc('npc_seed_kid', { stage: 'CHILD' }));
  /* 有床位、没有出生时刻:不是繁衍内核的产物(出生记录与床位成对写入),不许进名册。 */
  r.store.upsertNpc(mkNpc('npc_bedonly_kid', {
    stage: 'CHILD', state: withBreedState({}, { bed: { homeRoomId: HOUSE_ID, bedKey: 'bed@8,6#0' } }),
  }));
  const retired = r.store.getNpc(kid.npcId)!;
  r.store.upsertNpc({ ...retired, stage: 'RETIRED' });
  eq(listBredChildren(r.store, ROOM), [], '无出生记录的 CHILD、有床位无出生时刻的行、已退隐的孩子都不算');
});

/* ---------- 13~14 节拍与兜底 ---------- */

test('FND506-13 tick 节拍:首拍不跑,满一个间隔才跑一次;钟不走永不跑', () => {
  const { BREED_DRIVER_INTERVAL_MS: IV } = need(drvMod, 'breed_driver.ts');
  const r = mkRig();
  r.add('npc_a', 7, 7, {}, 0); r.add('npc_b', 8, 8, {}, 0);
  r.driver.tick();
  eq(r.driver.stats().cycles, 0, '首拍只起算,不跑');
  r.clock.t += IV - 1;
  r.driver.tick();
  eq(r.driver.stats().cycles, 0, '差 1 毫秒不跑');
  r.clock.t += 1;
  r.driver.tick();
  eq(r.driver.stats().cycles, 1, '满一个间隔跑一次');
  r.driver.tick();
  r.clock.t += IV - 1;
  r.driver.tick();
  eq(r.driver.stats().cycles, 1, '跑过之后重新计时');
  r.clock.t += 1;
  r.driver.tick();
  eq(r.driver.stats().cycles, 2, '又一个间隔');
  const frozen = mkRig();
  for (let i = 0; i < 50; i += 1) frozen.driver.tick();
  eq(frozen.driver.stats().cycles, 0, '钟不走(定时钟的测试)永不到点');
});

test('FND506-14 永不外抛:世界读口抛错只进 stats().lastError,之后恢复照常', () => {
  const { BREED_DRIVER_INTERVAL_MS: IV, AFFINITY_PER_CYCLE } = need(drvMod, 'breed_driver.ts');
  const r = mkRig();
  r.add('npc_a', 7, 7, {}, 0); r.add('npc_b', 8, 8, {}, 0);
  r.driver.tick();
  r.flags.throwHouses = true;
  r.clock.t += IV;
  let threw = false;
  try { r.driver.tick(); } catch { threw = true; }
  eq(threw, false, 'tick 不外抛');
  eq(r.driver.stats().errors, 1, '错误数 1');
  ok((r.driver.stats().lastError ?? '').includes('房间扫描炸了'), 'lastError 留下原因');
  r.flags.throwHouses = false;
  r.clock.t += IV;
  r.driver.tick();
  eq(aff(r.store, 'npc_a', 'npc_b'), AFFINITY_PER_CYCLE, '恢复后照常累积');
  eq(r.driver.stats().errors, 1, '错误数不再增加');
});

test('FND506-15 含床房间按民居 id 排序:两间屋倒序交给 houses(),出生在 id 较小的那间', () => {
  const h1 = houseWithBeds();
  const h2: HouseDef = { cells: rect(60, 60, 66, 66), beds: [{ id: BED1, x: 62, y: 62 }] };
  /* 倒序交:h2(id room@60,60)在前、h1(id room@4,4)在后;字典序 room@4,4 < room@60,60。 */
  const r = mkRig([h2, h1]);
  r.add('npc_c', 63, 63); r.add('npc_d', 64, 64);
  r.add('npc_a', 7, 7); r.add('npc_b', 8, 8);
  preseedAll(r.store, ['npc_a', 'npc_b', 'npc_c', 'npc_d']);
  r.cycles(1);
  const kids = bred(r.store);
  eq(kids.length, 1, '两间屋各有一对合格双亲,一个周期也只出生一个');
  eq([...kids[0]!.parents].sort(), ['npc_a', 'npc_b'], '出生在民居 id 较小的那间(与 houses() 的交付顺序无关)');
  eq(readBreedState(kids[0]!.state).bed?.homeRoomId, HOUSE_ID, '床位在 room@4,4');
});

report('WS-FND-506-breed-driver');

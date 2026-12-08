/**
 * WS-FND-581 · LIFE-A:没有「无人搭话即退隐」之后,孩子的行为。
 *
 * 背景:用户 12-07 第五批裁决要求「初始居民也不隐退」,LIFE-A 把「无人搭话即退隐」(RETIRE_IDLE_MS / noteEngage / 重启宽限)
 * 整体删除。此前孩子有两条退隐线:满 30 游戏日(AGE)与 14 游戏日无人搭话(IDLE)。删掉 IDLE 之后,孩子只剩 AGE 一条线,
 * 而且这条线必须原样不动(AGE 由下一步 LIFE-B 整体替换,本步不碰),人口硬帽与繁衍冷却的读数也必须与改前逐位相同。
 *
 * 判据:
 *   1 ★ 不动的常量:AGE / 成长期 / 冷却 / 人口硬帽 / 亲密度闸 / 育儿食物 / 每次退隐上限 全部钉成字面值(改任何一个都红)
 *   2 ★ 孩子在 AGE 之前不管有没有人搭话都不退隐,逐毫秒的边界(14 游戏日旧线前后、满龄前后一毫秒)与三种互动口径各扫一遍;满龄恰好退隐、原因 AGE
 *   3 ★ 退隐日程:五个孩子在不同日子出生、互动口径各异,逐日推进 advanceStages + retireDue,
 *     每个孩子恰好在 born + RETIRE_AGE_MS 当天退隐,此前一个都不退;同期的原居民一个不动
 *   4 ★ 人口帽读数:满员拒绝(闸 1)→ 满龄孩子退隐腾出一个名额 → 出生一次 → 又满员拒绝;食物只在真出生时扣(与改前逐位相同)
 *   5 ★ 冷却读数:出生 → 差 1 毫秒满冷却被拒(闸 5)→ 满冷却放行(与改前逐位相同)
 *
 * 第 4、5 条的字面读数是在改前基线上实测得到的,改前改后都绿;第 2、3 条在改前基线上是红的(孩子 14 游戏日无人搭话即退隐)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-581-no-idle-retire-child-behavior.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import {
  BREED_COOLDOWN_MS, BREED_FOOD_COST, BREED_MIN_AFFINITY, CHILD_GROWTH_MS, GAME_DAY_MS, MAX_RETIRE_PER_CALL,
  RETIRE_AGE_MS, activePopulation, advanceStages, retireDue, tryBreed,
  type BedRef, type BreedResult, type BreedWorldPort,
} from '../server/src/npc/npc_breed.ts';

const ROOM = 'room_581';
const T0 = 100 * GAME_DAY_MS;
/** 露水甜莓:最便宜的育儿食物。 */
const BERRY = 121;
/** 已删除的「无人搭话即退隐」规则的旧门槛(14 个游戏日);只用来钉「越过旧线也不退」。 */
const OLD_IDLE_LINE_MS = 14 * GAME_DAY_MS;

class FakeWorld implements BreedWorldPort {
  readonly beds: Array<{ homeRoomId: string; bedKey: string; taken: boolean }>;
  readonly interaction = new Map<string, number>();
  reserveCalls = 0;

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
    this.reserveCalls += 1;
    return true;
  }
  releaseBed(bed: BedRef): void {
    const b = this.beds.find((x) => x.bedKey === bed.bedKey);
    if (b !== undefined) b.taken = false;
  }
  isHealthy(_npcId: string): boolean { return true; }
  isInCombat(_npcId: string): boolean { return false; }
  lastPlayerInteractionMs(npcId: string): number | null { return this.interaction.get(npcId) ?? null; }
}

function mkNpc(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 5, xp: 0,
    classes: { SWORDSMAN: 100 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

function kid(npcId: string, bornAtMs: number, stage: NpcRow['stage'] = 'ADULT'): NpcRow {
  return mkNpc(npcId, { stage, state: { breed: { bornAtMs } } });
}

function relate(store: LivingWorldStore, from: string, to: string, affinity: number): void {
  store.upsertRelation({ npcId: from, targetId: to, targetType: 'NPC', affinity, trust: 0, memorySummary: '' });
}

function seedCouple(store: LivingWorldStore, berries: number): void {
  store.upsertNpc(mkNpc('npc_a'));
  store.upsertNpc(mkNpc('npc_b'));
  relate(store, 'npc_a', 'npc_b', BREED_MIN_AFFINITY);
  relate(store, 'npc_b', 'npc_a', BREED_MIN_AFFINITY);
  store.adjustNpcItem('npc_a', BERRY, berries);
}

const berriesOf = (store: LivingWorldStore): number =>
  ['npc_a', 'npc_b'].reduce((s, id) => s + (store.npcItems(id).find((x) => x.itemId === BERRY)?.count ?? 0), 0);

/** 把繁衍结果压成一个可直接比字面值的标签。 */
const tag = (r: BreedResult): string => (r.ok ? 'OK' : `${r.reason}/${r.gate}`);

/* ───────── 1 不动的常量 ───────── */

test('FND581-1 不动的常量:AGE / 成长期 / 冷却 / 人口硬帽 / 亲密度闸 / 育儿食物 / 每次退隐上限 钉成字面值', () => {
  eq(GAME_DAY_MS, 1_200_000, '一个游戏日 = 1_200_000 毫秒');
  eq(RETIRE_AGE_MS, 30 * 1_200_000, 'AGE 退隐线 = 30 游戏日');
  eq(CHILD_GROWTH_MS, 3 * 1_200_000, '成长期 = 3 游戏日');
  eq(BREED_COOLDOWN_MS, 7 * 1_200_000, '繁衍冷却 = 7 游戏日');
  eq(LIVING_NPC_MAX_ACTIVE, 24, '活跃居民硬帽 = 24');
  eq(BREED_MIN_AFFINITY, 80, '繁衍亲密度闸 = 80');
  eq(BREED_FOOD_COST, 6, '育儿食物 = 6 件');
  eq(MAX_RETIRE_PER_CALL, 2, '每次 retireDue 至多退 2 个');
});

/* ───────── 2 AGE 之前不退,满龄退隐 ───────── */

test('FND581-2 孩子在 AGE 之前不管有没有人搭话都不退隐(旧 14 游戏日线前后、满龄前后各差 1 毫秒),满龄恰好退隐且原因 AGE', () => {
  const regimes: ReadonlyArray<readonly [string, number | undefined]> = [
    ['从未被搭话', undefined], ['互动记录是 0(再旧不过)', 0], ['刚被搭话', T0],
  ];
  const ages = [
    0, 1, 2 * GAME_DAY_MS, OLD_IDLE_LINE_MS - 1, OLD_IDLE_LINE_MS, OLD_IDLE_LINE_MS + 1, 2 * OLD_IDLE_LINE_MS,
    RETIRE_AGE_MS - 1, RETIRE_AGE_MS, RETIRE_AGE_MS + 1,
  ];
  let checked = 0;
  for (const age of ages) {
    for (const [label, interaction] of regimes) {
      const store = createMemoryLivingWorldStore();
      const world = new FakeWorld(1);
      store.upsertNpc(kid('npc_k', T0 - age));
      if (interaction !== undefined) world.interaction.set('npc_k', interaction);
      const r = retireDue(store, world, ROOM, T0, mulberry32(1));
      const where = `出生 ${age} 毫秒前 / ${label}`;
      if (age >= RETIRE_AGE_MS) {
        eq(r.retired.map((x) => x.npcId), ['npc_k'], `${where}:满龄退隐`);
        eq(r.retired[0]!.reason, 'AGE', `${where}:原因是 AGE`);
      } else {
        eq(r, { retired: [], skipped: [] }, `${where}:未满龄不退`);
        eq(store.getNpc('npc_k')?.stage, 'ADULT', `${where}:仍在`);
      }
      checked += 1;
    }
  }
  eq(checked, ages.length * regimes.length, '所有组合都真的跑了(防空转)');
});

/* ───────── 3 退隐日程 ───────── */

test('FND581-3 退隐日程:五个孩子在不同日子出生、互动口径各异,逐日推进,每个都恰在 born + RETIRE_AGE_MS 当天退隐,此前一个不退;原居民不动', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(1);
  store.upsertNpc(mkNpc('npc_roster_a'));
  store.upsertNpc(mkNpc('npc_roster_b', { state: { brain: { n: 1 } } }));
  world.interaction.set('npc_roster_a', 0);

  /* 出生日(相对 T0 的游戏日数)与互动口径:从未 / 再旧不过 / 每天都搭话。 */
  const births: ReadonlyArray<readonly [string, number, 'never' | 'ancient' | 'daily']> = [
    ['npc_k0', 0, 'never'], ['npc_k1', 1, 'ancient'], ['npc_k2', 4, 'daily'], ['npc_k3', 9, 'never'], ['npc_k4', 13, 'daily'],
  ];
  const retiredAt = new Map<string, number>();
  const lastDay = 13 + 31;
  for (let day = 0; day <= lastDay; day += 1) {
    const now = T0 + day * GAME_DAY_MS;
    for (const [id, bornDay, regime] of births) {
      if (day === bornDay) {
        store.upsertNpc(kid(id, now, 'CHILD'));
        if (regime === 'ancient') world.interaction.set(id, 0);
      }
      if (regime === 'daily' && day >= bornDay) world.interaction.set(id, now);
    }
    advanceStages(store, ROOM, now);
    const r = retireDue(store, world, ROOM, now, mulberry32(day + 1));
    for (const x of r.retired) {
      eq(x.reason, 'AGE', `第 ${day} 天:${x.npcId} 的退隐原因只能是 AGE`);
      retiredAt.set(x.npcId, now);
    }
  }
  const want = new Map(births.map(([id, bornDay]) => [id, T0 + bornDay * GAME_DAY_MS + RETIRE_AGE_MS] as const));
  eq([...retiredAt].sort(), [...want].sort(), '每个孩子都恰在 born + RETIRE_AGE_MS 当天退隐(此前没有任何提前退隐)');
  eq(store.getNpc('npc_roster_a')?.stage, 'ADULT', '原居民 a(互动记录再旧不过)一直在');
  eq(store.getNpc('npc_roster_b')?.stage, 'ADULT', '原居民 b 一直在');
  eq(store.listGenealogy(ROOM, 100).map((g) => g.npcId).sort(), births.map(([id]) => id).sort(), '冷归档里只有这五个孩子');
});

/* ───────── 4 人口帽读数 ───────── */

test('FND581-4 人口帽读数:满员拒绝(闸 1)→ 满龄孩子退隐腾出名额 → 出生一次 → 又满员拒绝;食物只在真出生时扣', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(3);
  for (let i = 0; i < LIVING_NPC_MAX_ACTIVE - 3; i += 1) store.upsertNpc(mkNpc(`npc_f${String(i).padStart(2, '0')}`));
  seedCouple(store, BREED_FOOD_COST);
  store.upsertNpc(kid('npc_kid_old', T0 - RETIRE_AGE_MS));
  eq(activePopulation(store, ROOM), 24, '前置:恰好满员 24');
  const input = { roomId: ROOM, aId: 'npc_a', bId: 'npc_b', nowMs: T0, rng: mulberry32(1) };

  eq(tag(tryBreed(store, world, input)), 'POPULATION_FULL/1', '满员:闸 1 拒绝');
  eq(berriesOf(store), BREED_FOOD_COST, '被拒:食物没动');
  eq(world.reserveCalls, 0, '被拒:没订床');

  const r = retireDue(store, world, ROOM, T0, mulberry32(1));
  eq(r.retired.map((x) => [x.npcId, x.reason]), [['npc_kid_old', 'AGE']], '满龄孩子退隐,原因 AGE');
  eq(activePopulation(store, ROOM), 23, '腾出一个名额');

  eq(tag(tryBreed(store, world, input)), 'OK', '有名额:出生');
  eq(berriesOf(store), 0, '出生:恰好扣掉 BREED_FOOD_COST 件食物');
  eq(world.reserveCalls, 1, '出生:订了一张床');
  eq(activePopulation(store, ROOM), 24, '又满员');

  eq(tag(tryBreed(store, world, input)), 'POPULATION_FULL/1', '又满员:闸 1 先于冷却拒绝');
  eq(berriesOf(store), 0, '再被拒:食物仍没动');
});

/* ───────── 5 冷却读数 ───────── */

test('FND581-5 冷却读数:出生 → 差 1 毫秒满冷却被拒(闸 5)→ 满冷却放行', () => {
  const store = createMemoryLivingWorldStore();
  const world = new FakeWorld(3);
  seedCouple(store, 3 * BREED_FOOD_COST);
  const at = (nowMs: number) => ({ roomId: ROOM, aId: 'npc_a', bId: 'npc_b', nowMs, rng: mulberry32(7) });

  eq(tag(tryBreed(store, world, at(T0))), 'OK', '第一次出生');
  const afterFirst = berriesOf(store);
  eq(afterFirst, 2 * BREED_FOOD_COST, '第一次扣一份食物');

  eq(tag(tryBreed(store, world, at(T0 + BREED_COOLDOWN_MS - 1))), 'COOLDOWN/5', '差 1 毫秒满冷却:闸 5 拒绝');
  eq(berriesOf(store), afterFirst, '被拒:食物没动');
  eq(world.reserveCalls, 1, '被拒:没再订床');

  eq(tag(tryBreed(store, world, at(T0 + BREED_COOLDOWN_MS))), 'OK', '满冷却:放行');
  eq(berriesOf(store), BREED_FOOD_COST, '第二次又扣一份食物');
  eq(activePopulation(store, ROOM), 4, '两个孩子 + 双亲');
});

report('WS-FND-581-no-idle-retire-child-behavior');

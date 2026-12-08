/**
 * WS-FND-584 · LIFE-B:候补孩子池目标限制出生;稳态人口恒 ≤ 席位数 + 池目标,人口硬帽(闸 1)在稳态下不触发。
 *
 * 背景:今天的规模控制只靠闸 1(CHILD + ADULT ≥ 24 拒绝 `POPULATION_FULL`):19 位原居民占 19,孩子最多 5 个,
 * 满了就卡死在 24。LIFE-B 在驱动层加「在世的繁衍孩子(不含席位)达到 `LIVING_HEIR_POOL_TARGET` 就不再出生」,
 * 稳态人口 = 席位数 + 池目标 = 22,硬帽 24 只当最后一道保险丝。不在 `tryBreed` 里加第 8 道闸(闸序号被 WS-FND-212 钉着)。
 *
 * 判据:
 *   1 常量:池目标 3(占位,待用户裁);席位数 19 + 池目标 < 人口硬帽 24(硬帽本身没改)
 *   2 ★ 池满不生:6 位席位、3 对双亲各出生一个 ⇒ 池 = 目标;此后即使双亲冷却已过、亲密度够、食物够、床位有空(5 个床位)也不再出生;
 *     挪走一个孩子(池 < 目标)后同一周期内恢复出生 —— 证明前面不生的原因就是池目标,而不是冷却 / 床位 / 食物
 *   3 ★ 稳态:19 位席位 + 繁衍 + 到寿更替跑 2000 个游戏日,每个周期人口 ≤ 19 + 池目标 < 24、池 ≤ 目标;
 *     出生 / 更替 / 孩子退隐都真的发生过,每位席位至少换过一代、席位行一个没少,调度者没有任何错误
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-584-heir-pool-cap.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import {
  AFFINITY_PER_CYCLE, BREED_DRIVER_INTERVAL_MS, createBreedDriver,
} from '../server/src/npc/breed_driver.ts';
import * as limits from '../server/src/npc/livingworld_limits.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../server/src/npc/livingworld_limits.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import {
  BREED_FOOD_COST, BREED_MIN_AFFINITY, GAME_DAY_MS, activePopulation, readBreedState,
} from '../server/src/npc/npc_breed.ts';
import type { NpcAgentView } from '../server/src/npc/npc_sim.ts';

/* 改前代码没有这个常量:用命名空间读,缺失时红在具名断言上(而不是 import 失败整进程崩);行为判据用 3 当预期值,改前同样会红。 */
const POOL_TARGET_RAW = (limits as { LIVING_HEIR_POOL_TARGET?: number }).LIVING_HEIR_POOL_TARGET;
const T: number = POOL_TARGET_RAW ?? 3;

const ROOM = 'r_584';
/** 露水甜莓:最便宜的育儿食物。 */
const BERRY = 121;
const T0 = 100 * GAME_DAY_MS;

type Cell = { x: number; y: number };

/** 内部 7×7、左上内角 (4,4);床位 5 个:(6,6)#0、(8,6)#0 与 #1、(6,8)#0 与 #1 —— 比池目标多,床位不是限制因素。 */
const HOUSE_CELLS: Cell[] = [];
for (let y = 4; y <= 10; y += 1) for (let x = 4; x <= 10; x += 1) HOUSE_CELLS.push({ x, y });
const BED_OBJ = new Map<string, number>([['6,6', 517], ['8,6', 518], ['6,8', 518]]);
const BED_SLOTS_COUNT = 5;

function mkSeat(npcId: string): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 5, xp: 0,
    classes: { SWORDSMAN: 100 }, traits: ['慷慨'], parents: [], homeRoomId: null, state: {},
  };
}

function mkView(npcId: string, homeX: number, homeY: number): NpcAgentView {
  return {
    npcId, stage: 'ADULT', level: 5, x: homeX, y: homeY, homeX, homeY,
    behavior: 'PATROL', mode: 'NEAR',
    needs: { hpRatio: 1, hunger: 0.3, energy: 0.9, wealth: 0.5, goalProgress: 0, socialNeed: 0.3 },
  };
}

/** 在世的繁衍孩子数(CHILD + ADULT 且带出生记录);席位不算。自己数,不借 `npc_life.ts`,所以改前代码上也能跑。 */
function pool(store: LivingWorldStore): number {
  return store.listNpcs(ROOM)
    .filter((r) => (r.stage === 'CHILD' || r.stage === 'ADULT') && readBreedState(r.state).bornAtMs !== undefined).length;
}

function rig(seatIds: readonly string[], food: number) {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const views: NpcAgentView[] = [];
  const driver = createBreedDriver({
    store,
    roomId: ROOM,
    rng: mulberry32(584),
    options: {
      houses: (): Cell[][] => [HOUSE_CELLS],
      objAt: (x: number, y: number): number => BED_OBJ.get(`${x},${y}`) ?? 0,
      nowMs: (): number => clock.t,
      onRoster: (): void => {},
    },
    residents: () => views,
  });
  seatIds.forEach((id, i) => {
    store.upsertNpc(mkSeat(id));
    store.adjustNpcItem(id, BERRY, food);
    views.push(mkView(id, 5 + (i % 5), 5 + Math.floor(i / 5)));
  });
  /** 往后走:`days` 为 0 ⇒ 一个调度间隔;否则 `days` 个游戏日。 */
  const step = (days = 0): void => {
    clock.t += days === 0 ? BREED_DRIVER_INTERVAL_MS : days * GAME_DAY_MS;
    driver.runCycle(clock.t);
  };
  return { store, clock, driver, step };
}

/* ───────── 1 常量 ───────── */

test('FND584-1 常量:池目标 3(占位,待用户裁);席位数 19 + 池目标 < 人口硬帽 24,硬帽本身没改', () => {
  eq(POOL_TARGET_RAW, 3, '池目标 LIVING_HEIR_POOL_TARGET = 3(设计稿 58.2 的倾向值,占位)');
  eq(LIVING_NPC_MAX_ACTIVE, 24, '人口硬帽仍是 24(判据常量不许改)');
  eq(OVERWORLD_NPCS.length, 19, '席位数 = OVERWORLD_NPCS 19 位(STORY 的 16 位没有 npcs 行)');
  ok(OVERWORLD_NPCS.length + T < LIVING_NPC_MAX_ACTIVE, `席位 ${OVERWORLD_NPCS.length} + 池目标 ${T} < 硬帽 ${LIVING_NPC_MAX_ACTIVE}:闸 1 在稳态下永远不触发`);
  ok(T < BED_SLOTS_COUNT, `夹具床位 ${BED_SLOTS_COUNT} 个比池目标 ${T} 多:判据 2 里床位不是限制因素`);
});

/* ───────── 2 池满不生 ───────── */

test('FND584-2 池满不生:3 对双亲各生一个 ⇒ 池 = 目标;冷却已过 / 亲密度够 / 食物够 / 床位有空也不再生;挪走一个孩子后同周期恢复出生', () => {
  const r = rig(['npc_a', 'npc_b', 'npc_c', 'npc_d', 'npc_e', 'npc_f'], BREED_FOOD_COST * 50);
  const toGate = Math.ceil(BREED_MIN_AFFINITY / AFFINITY_PER_CYCLE);
  for (let i = 0; i < toGate + 8; i += 1) r.step();
  eq(r.driver.stats().births, 3, '到闸后 3 对双亲各生一个(冷却 7 日,分钟级周期里不可能再生)');
  eq(pool(r.store), T, '池 = 目标');
  eq(r.store.listNpcs(ROOM, 'ADULT').filter((x) => readBreedState(x.state).bornAtMs === undefined).length, 6, '6 位席位都在、不计入池');

  /* 双亲的冷却过了(+8 个游戏日 > 7 日冷却),孩子还没到退隐线(30 日):没有池目标就一定会再生一个。 */
  r.step(8);
  for (let i = 0; i < 4; i += 1) r.step();
  r.step(8);
  eq(r.driver.stats().births, 3, '★ 池满:冷却过了、床位有空、食物够,也不再出生');
  eq(pool(r.store), T, '池仍是目标');
  eq(r.driver.stats().errors, 0, '不生不是错误');
  eq(r.driver.stats().retired, 0, '前提:没有孩子退隐(池满是因为池目标,不是巧合)');
  ok(r.store.npcItems('npc_a').find((s) => s.itemId === BERRY)!.count >= BREED_FOOD_COST * 40, '前提:食物仍然充足');

  /* 挪走一个孩子 ⇒ 池 < 目标 ⇒ 同一批闸放行,出生恢复:证明前面不生的原因就是池目标。 */
  const gone = r.store.listNpcs(ROOM).find((x) => readBreedState(x.state).bornAtMs !== undefined)!;
  r.store.archiveNpc({
    npcId: gone.npcId, roomId: ROOM, name: gone.name, level: gone.level, classes: { ...gone.classes }, parents: [...gone.parents],
    children: [], bequest: [], archivedAt: r.clock.t, epitaph: '判据挪走',
  });
  eq(pool(r.store), T - 1, '挪走一个后池 = 目标 - 1');
  r.step();
  eq(r.driver.stats().births, 4, '★ 池 < 目标:同一周期恢复出生');
  eq(pool(r.store), T, '又补满');
  r.step();
  eq(r.driver.stats().births, 4, '补满后再次停生');
});

/* ───────── 3 稳态 ───────── */

test('FND584-3 稳态:19 位席位 + 繁衍 + 更替跑 2000 个游戏日,每周期人口 ≤ 19 + 池目标 < 硬帽、池 ≤ 目标;每位席位至少换过一代', () => {
  const seatIds = OVERWORLD_NPCS.map((n) => n.id);
  const r = rig(seatIds, BREED_FOOD_COST * 400);
  const cap = seatIds.length + T;
  let maxPop = 0;
  let maxPool = 0;
  let overCap = 0;
  const DAYS = 2000;
  for (let d = 1; d <= DAYS; d += 1) {
    r.step(d === 1 ? 0 : 1);
    const pop = activePopulation(r.store, ROOM);
    const kids = pool(r.store);
    maxPop = Math.max(maxPop, pop);
    maxPool = Math.max(maxPool, kids);
    if (pop > cap || kids > T) overCap += 1;
  }
  const st = r.driver.stats();
  eq(overCap, 0, `没有任何一个周期人口超过 ${cap} 或池超过 ${T}`);
  ok(maxPop <= cap && maxPop < LIVING_NPC_MAX_ACTIVE, `人口峰值 ${maxPop} ≤ ${cap} < 硬帽 ${LIVING_NPC_MAX_ACTIVE}:闸 1 从未触发`);
  ok(maxPool >= 1 && maxPool <= T, `池峰值 ${maxPool} 在 1..${T}(繁衍真的在补池)`);
  eq(st.errors, 0, `调度者没有错误(${st.lastError ?? '无'})`);
  ok(st.births >= 10, `出生真的发生过:${st.births} 次`);
  ok(st.successions >= seatIds.length, `更替真的发生过:${st.successions} 次(≥ 席位数)`);
  ok(st.retired >= 1, `孩子退隐真的发生过:${st.retired} 个`);
  const seats = r.store.listNpcs(ROOM, 'ADULT').filter((x) => readBreedState(x.state).bornAtMs === undefined);
  eq(seats.map((x) => x.npcId).sort(), [...seatIds].sort(), '席位行一个没少、始终 ADULT');
  const gens = seats.map((x) => (x.state.life as { generation: number }).generation);
  ok(gens.every((g) => g >= 1), `每位席位至少换过一代,实得最小 ${Math.min(...gens)}`);
  eq(r.store.listChronicle(ROOM, 100000).length, st.successions, '史册行数 = 更替次数');
});

report('WS-FND-584-heir-pool-cap');

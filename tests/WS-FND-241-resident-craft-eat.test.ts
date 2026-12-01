/**
 * WS-FND-241 · 居民合成 + 进食端口(活态世界 G4 的一块):镇里的居民会把采来的料做成半成品 / 料理,饿了会吃东西。
 *
 * 此前 `npc_live.ts` 对内核的 `recipes()` 永远答「没有配方」、`foodValue()` 永远答「0」,
 * 所以内核里的 CRAFT / EAT 两个行为从来选不中 —— 居民只会走路和砍树,饿了也不吃。
 * 做法照 232(采集口)的写法:世界把两个**可选**的端口交给 `createNpcLive`,给了才接通,
 * 不给 ⇒ 与此前逐位相同(所以 221 / 232 的假世界判据不受影响)。
 *
 * 守的是「物品守恒」与「口径不漂」:
 *   1 配方表:居民能做的就是「内容表里有配方、输入全是居民自己拿得到的东西」那 18 件,
 *     输入 / 产出件数与内容表逐项一致;不含要留白槽(`recipeAnyTag`)的、不含居民凑不齐的
 *   2 食物表:能吃的是甜莓 / 蜜桃 / 果酱 / 几样料理;整蛊锅、不认识的物品、坏数一律 0
 *   3 不给端口 ⇒ 内核的合成 / 进食次数恒为 0(与 232 的假世界逐位相同)
 *   4 给了配方 ⇒ 居民真的合成;逐种物品对账:库存 = 采集 + 掉落 + 合成产出 − 合成消耗 − 吃掉
 *   5 给了食物表 ⇒ 饿到一定程度居民真的吃;吃的都是食物表里有的
 *   6 同种子同拍数 ⇒ 状态哈希与库存逐字一致
 *   7 主世界(`WorldSim.npcLiveWorld()`)真的把两个端口交出来,且端到端守恒、玩家背包 0 变化
 *
 * ⚠️ 期望值不从被测实现取:18 件配方的产物号、五六个代表性配方的输入输出、食物表的数都是本文件里的字面量
 * (另一端是内容表 `ITEM_BY_ID`,用来证明字面量没有漂离内容表)。
 *
 * 运行:`tsx tests/WS-FND-241-resident-craft-eat.test.ts`(Node 22 不能直接跑 .ts)
 */
import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { RESIDENT_RECIPES, residentFoodValue } from '../server/src/npc/resident_economy.ts';
import { createNpcLive, type NpcLive, type NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcSimStats } from '../server/src/npc/npc_sim.ts';
import { assemble } from '../server/src/index.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { NPCS, setActiveNpcs, type NpcDef } from '../server/src/npc/defs.ts';
import { SPAWN_POINT } from '../shared/world/overworld.ts';

/** 居民凑得齐的 18 件产物(字面量;抄自内容表的配方 + 居民可采集合的闭包)。 */
const EXPECT_OUT = [151, 152, 154, 160, 161, 162, 163, 164, 165, 166, 167, 168, 170, 601, 602, 603, 604, 612];
/** 居民采得到的自然物(字面量;稀有物与要镐 / 铲才能采的不在其中)。 */
const HARVESTABLE = [101, 102, 103, 104, 105, 106, 108, 118, 119, 121, 122, 123, 124, 125, 126, 129, 746, 747, 752, 753];

/** 代表性配方(字面量):产物 → [输入, 产出件数]。 */
const SAMPLE: Record<number, readonly [Record<number, number>, number]> = {
  151: [{ 101: 1 }, 2],
  165: [{ 108: 1 }, 3],
  162: [{ 121: 1, 124: 1 }, 1],
  170: [{ 118: 3, 163: 1 }, 1],
  603: [{ 122: 2, 163: 2, 164: 1 }, 1],
  604: [{ 104: 1, 121: 2, 124: 2 }, 1],
};

test('FND241-1 配方表:18 件,与内容表逐项一致;输入全是居民拿得到的东西;不含留白槽配方', () => {
  eq(RESIDENT_RECIPES.map((r) => r.outputs[0]!.itemId).sort((a, b) => a - b), EXPECT_OUT, '产物号 = 字面量(不多不少)');
  eq(new Set(RESIDENT_RECIPES.map((r) => r.recipeId)).size, RESIDENT_RECIPES.length, 'recipeId 互不相同');
  for (const r of RESIDENT_RECIPES) {
    const out = r.outputs[0]!.itemId;
    eq(r.recipeId, `craft_${out}`, `${out}:recipeId 的写法`);
    eq(r.outputs.length, 1, `${out}:只有一种产物`);
    const def = ITEM_BY_ID.get(out)!;
    ok(def !== undefined, `前提:内容表里有 ${out}`);
    ok(def.recipeAnyTag === undefined, `${out}:不含要留白槽的配方`);
    eq(Object.fromEntries(r.inputs.map((s) => [s.itemId, s.count])), def.recipe, `${out}:输入 = 内容表的配方`);
    eq(r.outputs[0]!.count, def.output ?? 1, `${out}:产出件数 = 内容表的 output(缺省 1)`);
    for (const s of r.inputs) ok(Number.isSafeInteger(s.count) && s.count > 0, `${out}:输入件数是正整数`);
  }
  for (const [outStr, [inputs, n]] of Object.entries(SAMPLE)) {
    const r = RESIDENT_RECIPES.find((x) => x.outputs[0]!.itemId === Number(outStr))!;
    ok(r !== undefined, `前提:代表性配方 ${outStr} 在表里`);
    eq(Object.fromEntries(r.inputs.map((s) => [s.itemId, s.count])), inputs, `${outStr}:输入 = 字面量`);
    eq(r.outputs[0]!.count, n, `${outStr}:产出件数 = 字面量`);
  }
  /* 闭包:每个输入要么是居民采得到的自然物,要么是另一条居民配方的产物 */
  const makeable = new Set<number>([...HARVESTABLE, ...EXPECT_OUT]);
  for (const r of RESIDENT_RECIPES) for (const s of r.inputs) ok(makeable.has(s.itemId), `${r.recipeId}:输入 ${s.itemId} 居民拿得到`);
  /* 稀有物 / 要镐才能采的东西做的配方(寒铁锭 156、秘银锭 157、黄铜锭 155 等)居民凑不齐 ⇒ 不在表里 */
  for (const id of [153, 155, 156, 157, 158, 159, 169]) ok(!EXPECT_OUT.includes(id) && !RESIDENT_RECIPES.some((r) => r.outputs[0]!.itemId === id), `${id}:居民凑不齐,不进表`);
});

test('FND241-2 食物表:甜莓 / 蜜桃 / 果酱 / 几样料理能吃;整蛊锅、不认识的物品、坏数一律 0', () => {
  const EXPECT: Record<number, number> = { 121: 0.15, 122: 0.2, 164: 0.3, 601: 0.4, 602: 0.5, 603: 0.6, 604: 0.5, 612: 0.4 };
  for (const [id, v] of Object.entries(EXPECT)) eq(residentFoodValue(Number(id)), v, `${id}:回复量 = 字面量`);
  for (const id of [607, 608, 609, 610, 611]) eq(residentFoodValue(id), 0, `${id}:整蛊锅不给居民吃`);
  for (const id of [101, 123, 126, 151, 732, 999999, 0, -1]) eq(residentFoodValue(id), 0, `${id}:不能吃`);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 121.5]) eq(residentFoodValue(bad), 0, `${String(bad)}:不是整数物品号 ⇒ 0`);
  for (const id of Object.keys(EXPECT)) {
    const v = residentFoodValue(Number(id));
    ok(v > 0 && v <= 1, `${id}:回复量在 (0,1]`);
    ok(ITEM_BY_ID.get(Number(id)) !== undefined, `${id}:内容表里有这件`);
  }
});

/* ═══════════════════════ 假世界夹具 ═══════════════════════ */

const WSIZE = 200;
const WTOWN = { x: 20, y: 20 };
/** 树(实心):居民不穿过;其余(灌木 / 野果 / 麦子)是可走的。 */
const SOLID = new Set([101, 102, 103, 104, 105]);
const WIDS = [101, 118, 121, 102, 123, 108, 122, 124, 103, 104, 121, 129];
const GRID: [number, number, number][] = [];
for (let i = 0; i < 20; i += 1) {
  for (let j = 0; j < 20; j += 1) GRID.push([100 + 2 * i, 100 + 2 * j, WIDS[(i * 20 + j) % WIDS.length]!]);
}
/** 居民的家都在奇数坐标(格间的巷子里),离资源 24 格以内。 */
const WDEFS: readonly NpcDef[] = [
  ['npc_e_a', 101, 101], ['npc_e_b', 111, 111], ['npc_e_c', 121, 121],
  ['npc_e_d', 131, 101], ['npc_e_e', 101, 131], ['npc_e_f', 137, 137],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));

function mkWorld(ports: { recipes: boolean; food: boolean }): { world: NpcLiveWorld; cells: Map<string, number> } {
  const cells = new Map<string, number>();
  for (const [x, y, o] of GRID) cells.set(`${x},${y}`, o);
  const world: NpcLiveWorld = {
    mapSize: () => WSIZE,
    townCenter: () => WTOWN,
    townRadius: () => 20,
    /* 一名玩家站在居民群中间:没有玩家时所有居民都离得太远(> 48 格),内核走「摘要模拟」,
       那条路径只采集和进食、不决策也不合成 ⇒ 合成要有人在近处才会发生(内核的 LOD 规则,不是本刀的限制)。 */
    players: () => [{ id: 'p1', x: 111, y: 111 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE || SOLID.has(cells.get(`${cx},${cy}`) ?? 0);
    },
    resourceAt: (x, y) => cells.get(`${x},${y}`) ?? 0,
    harvestCell: (x, y) => {
      const k = `${x},${y}`;
      const o = cells.get(k);
      if (o === undefined) return { ok: false };
      cells.delete(k);
      return { ok: true, objId: o };
    },
    ...(ports.recipes ? { recipes: () => RESIDENT_RECIPES } : {}),
    ...(ports.food ? { foodValue: (id: number) => residentFoodValue(id) } : {}),
  };
  return { world, cells };
}

const FPS = 32;

function run(live: NpcLive, seconds: number): void {
  for (let f = 1; f <= FPS * seconds; f += 1) live.tick(f);
}

/** 账上应有的库存:采集 + 掉落 + 合成产出 − 合成消耗 − 吃掉(只留非零项,便于逐项比对)。 */
function expectedInventory(st: NpcSimStats): Record<number, number> {
  const m = new Map<number, number>();
  const add = (id: number, n: number): void => { m.set(id, (m.get(id) ?? 0) + n); };
  for (const [id, n] of Object.entries(st.harvested)) add(Number(id), n);
  for (const [id, n] of Object.entries(st.dropped)) add(Number(id), n);
  for (const [rid, runs] of Object.entries(st.craftRuns)) {
    const r = RESIDENT_RECIPES.find((x) => x.recipeId === rid);
    ok(r !== undefined, `合成账里的配方 ${rid} 必须在居民配方表里`);
    for (const s of r!.inputs) add(s.itemId, -s.count * runs);
    for (const s of r!.outputs) add(s.itemId, s.count * runs);
  }
  for (const [id, n] of Object.entries(st.eaten)) add(Number(id), -n);
  return Object.fromEntries([...m.entries()].filter(([, n]) => n !== 0).sort((a, b) => a[0] - b[0]));
}

function actualInventory(live: NpcLive, defs: readonly NpcDef[]): Record<number, number> {
  const m = new Map<number, number>();
  for (const d of defs) for (const s of live.inventoryOf(d.id)) m.set(s.itemId, (m.get(s.itemId) ?? 0) + s.count);
  return Object.fromEntries([...m.entries()].filter(([, n]) => n !== 0).sort((a, b) => a[0] - b[0]));
}

test('FND241-3 不给配方也不给食物表 ⇒ 内核的合成 / 进食次数恒为 0,库存 = 采集所得(与 232 的假世界逐位相同)', () => {
  const w = mkWorld({ recipes: false, food: false });
  const live = createNpcLive(w.world, WDEFS, 'r_fnd241', 7);
  run(live, 1500);
  const st = live.stats();
  ok(st.harvests > 0, '前提:居民确实在采集');
  eq(st.crafts, 0, '没有配方 ⇒ 一次合成都没有');
  eq(st.meals, 0, '没有食物表 ⇒ 一次进食都没有');
  eq(actualInventory(live, WDEFS), expectedInventory(st), '库存恰好 = 采集所得');
  eq(st.badPortOutputs, 0, '端口没给过坏数');
});

test('FND241-4 给了配方 ⇒ 居民真的合成;逐种物品对账:库存 = 采集 + 掉落 + 产出 − 消耗 − 吃掉', () => {
  const w = mkWorld({ recipes: true, food: false });
  const live = createNpcLive(w.world, WDEFS, 'r_fnd241', 7);
  run(live, 300);
  const st = live.stats();
  ok(st.harvests > 0, '前提:居民确实在采集');
  ok(st.crafts > 0, '给了配方 ⇒ 居民真的合成了');
  eq(Object.values(st.craftRuns).reduce((a, b) => a + b, 0), st.crafts, '合成账的总数 = 合成次数');
  eq(st.meals, 0, '没给食物表 ⇒ 不进食');
  eq(actualInventory(live, WDEFS), expectedInventory(st), '逐种物品对账');
  ok(Object.keys(actualInventory(live, WDEFS)).some((id) => EXPECT_OUT.includes(Number(id))), '库存里真的出现了产物(半成品 / 料理)');
  eq(st.badPortOutputs, 0, '配方都通过了内核的验货');
});

test('FND241-5 给了食物表 ⇒ 饿了居民真的吃;吃的都是食物表里有的;库存对账', () => {
  const w = mkWorld({ recipes: false, food: true });
  const live = createNpcLive(w.world, WDEFS, 'r_fnd241', 7);
  run(live, 1500);
  const st = live.stats();
  ok(st.harvests > 0, '前提:居民确实在采集');
  ok(st.meals > 0, '1500 秒内饿到该吃了 ⇒ 真的吃了');
  eq(Object.values(st.eaten).reduce((a, b) => a + b, 0), st.meals, '进食账的总数 = 进食次数');
  for (const id of Object.keys(st.eaten)) ok(residentFoodValue(Number(id)) > 0, `吃掉的 ${id} 必须在食物表里`);
  eq(st.crafts, 0, '没给配方 ⇒ 不合成');
  eq(actualInventory(live, WDEFS), expectedInventory(st), '逐种物品对账');
  eq(st.badPortOutputs, 0, '端口没给过坏数');
});

test('FND241-6 配方与食物表一起给:长时间运行后仍然守恒;同种子同拍数 ⇒ 状态哈希与库存逐字一致', () => {
  const runOnce = (seed: number) => {
    const w = mkWorld({ recipes: true, food: true });
    const live = createNpcLive(w.world, WDEFS, 'r_fnd241', seed);
    run(live, 1500);
    return { live, st: live.stats(), hash: live.stateHash(), inv: WDEFS.map((d) => live.inventoryOf(d.id)), left: [...w.cells.keys()].sort() };
  };
  const a = runOnce(7);
  ok(a.st.crafts > 0, '前提:合成过');
  ok(a.st.meals > 0, '前提:进食过');
  eq(actualInventory(a.live, WDEFS), expectedInventory(a.st), '逐种物品对账');
  eq(a.st.badPortOutputs, 0, '端口没给过坏数');
  const b = runOnce(7);
  eq({ hash: b.hash, inv: b.inv, left: b.left }, { hash: a.hash, inv: a.inv, left: a.left }, '同种子 ⇒ 全部一致');
  const c = runOnce(8);
  ok(c.hash !== a.hash, '换种子 ⇒ 状态哈希应不同(否则种子没进居民的决策)');
});

test('FND241-7 主世界:`npcLiveWorld()` 交出配方与食物表;挂着活居民推进 90 秒,居民真的合成,逐种物品对账,玩家背包 0 变化', () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  try {
    const sim = a.host as unknown as WorldSim;
    const w = sim.npcLiveWorld();
    ok(typeof w.recipes === 'function', '世界交出了配方口');
    ok(typeof w.foodValue === 'function', '世界交出了食物口');
    eq(w.recipes!().map((r) => r.outputs[0]!.itemId).sort((x, y) => x - y), EXPECT_OUT, '主世界的配方 = 那 18 件');
    eq(w.foodValue!(121), 0.15, '主世界的食物表:甜莓 0.15');
    eq(w.foodValue!(607), 0, '主世界的食物表:整蛊锅 0');

    a.runtime.join({ userId: 'p1' });
    const live = createNpcLive(w, OVERWORLD_NPCS, 'r_fnd241', 7);
    sim.attachNpcLive(live);
    sim.setPlayerPos('p1', SPAWN_POINT.x + 0.5, SPAWN_POINT.y + 0.5);
    const bag0 = JSON.stringify(a.runtime.inventoryOf('p1'));
    for (let s = 0; s < 90; s += 1) sim.advance(32);
    const st = live.stats();
    ok(st.harvests > 0, '前提:居民在主世界里采集');
    ok(st.crafts > 0, '主世界里居民真的合成了');
    eq(actualInventory(live, OVERWORLD_NPCS), expectedInventory(st), '逐种物品对账');
    eq(st.badPortOutputs, 0, '端口没给过坏数');
    eq(JSON.stringify(a.runtime.inventoryOf('p1')), bag0, '玩家背包 0 变化');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND241-8 食物口原样透传:世界给一个极大的有限回复量居民照样吃;适配层放大它(翻倍 ⇒ 无穷)内核就当「不能吃」', () => {
  /* 内核 `foodOf` 只认有限的正数:MAX_VALUE / 1.5 是有限数,乘 2 就溢出成 Infinity。
     所以「适配层不许改世界给的回复量」可以不靠读源码、不靠钉死某个次数来证明。 */
  const huge = Number.MAX_VALUE / 1.5;
  ok(Number.isFinite(huge) && !Number.isFinite(huge * 2), '前提:huge 本身有限,翻倍会溢出');
  const w = mkWorld({ recipes: false, food: false });
  const world: NpcLiveWorld = { ...w.world, foodValue: (id: number) => (id === 121 ? huge : 0) };
  const live = createNpcLive(world, WDEFS, 'r_fnd241', 7);
  run(live, 1500);
  const st = live.stats();
  ok(st.harvests > 0, '前提:居民确实在采集(甜莓 121 在可采清单里)');
  ok(st.meals > 0, '回复量原样交给内核 ⇒ 饿了真的吃(翻倍成无穷会被内核拒收,一口也不吃)');
  eq(Object.keys(st.eaten).map(Number), [121], '只吃了食物口认的那一种');
  eq(st.badPortOutputs, 0, '内核没有收到过非法数');
  eq(actualInventory(live, WDEFS), expectedInventory(st), '逐种物品对账');
});

report('WS-FND-241');

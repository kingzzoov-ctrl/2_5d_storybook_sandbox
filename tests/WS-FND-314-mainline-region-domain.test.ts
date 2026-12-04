/**
 * WS-FND-314 · G27:主线第 4 步「出发」认的区 id,与生产世界的区 id 值域对齐。
 *
 * ## 这套判据在守什么
 *
 * 第 4 步(travel)只认 `enterRegion` 事件里 `regionId ∈ MAINLINE_REGION_IDS`。修前这份名单只由设计图的
 * `REGIONS`(camp / meadow / grove / farm / mine / ruins / lake / spring / track / marsh / highland / dunes)派生;
 * 而生产世界(`assemble({ overworld: true })`)注入世界的 `regionAt` 是 `index.ts#regionIdAt`,返回的是
 * `shared/world/overworld.ts#REGION_DEFS` 的 id(town / meadow / valley / sakura / bamboo / cavern / oasis /
 * dessert / skysea / ruins / islet,海面 = null)。两个值域只交 meadow 与 ruins ⇒ 玩家被传送 / 乘坐类手段直接带进
 * valley / sakura / bamboo / cavern / oasis / dessert / skysea / islet 时,事件发出了,第 4 步却不认,
 * HUD 永远停在「出发」(真页面实测:代放进 oasis / valley / sakura / dessert 都不推进,只有进 meadow 才推进)。
 *
 * ## 取舍(写进判据,不靠口头约定)
 *
 * ```text
 * 第 4 步认的区 = 设计图的区(含 camp)∪ 生产世界的区,**去掉生产世界的出生区 town**
 * ```
 *
 * - 「出发」的语义是离开家。生产世界的家 = town:出生点 `SPAWN_POINT` 就在 town,返回 town 不应算出发 ⇒ **不认**。
 * - 设计图世界的家 = camp,但 `WS-FND-187`(FND187-13)按 `MAINLINE_REGION_IDS` 逐个断言「都被认」,camp 在名单里,
 *   这是既有行为、旧断言不能改 ⇒ camp 照旧认;town 的排除放在**新增的生产值域这一侧**。
 * - 名单从两张权威表派生(`REGIONS` / `REGION_DEFS`),不手抄第二份;表里加一个区,第 4 步自动认(FND314-5c / 5d 用「往表里
 *   塞探针区 → 带查询串重载 `mainline.ts`」证明,而不是拿名单对名单)。
 *
 * ## 判据表
 *
 * | 判据 | 内容 | 修前 |
 * | :--- | :--- | :--- |
 * | FND314-1.<区> | 生产世界每个非出生区(REGION_DEFS 去掉 town):第 4 步认,且 completed=3 → step 5 | 8 条红(只有 meadow / ruins 绿) |
 * | FND314-2 | 生产 town 不认:不推进;回家后再进 meadow 才推进 | 绿(守「不过度认」) |
 * | FND314-3 | 设计图世界的区仍全部被认(含 camp),旧行为不退 | 绿 |
 * | FND314-4 | 未知 id / 空串 / 非字符串 / null / undefined / 大小写不符 ⇒ 拒 | 绿 |
 * | FND314-5a | 名单 = 设计图 ∪ 生产 − town,且无重复 | 红 |
 * | FND314-5b | `town` 就是生产出生点所在区(排除常量与现实对得上) | 绿 |
 * | FND314-5c | 往 REGION_DEFS 塞探针区 → 重载 `mainline.ts` → 第 4 步自动认(值域从生产权威表派生) | 红 |
 * | FND314-5d | 往 REGIONS 塞探针区 → 重载 → 自动认(值域从设计图权威表派生);探针已还原 | 绿 |
 * | FND314-6.<区> | ★★ 真房间(生产世界):在 valley 走完前三步 → 回 town(不推进)→ 传进该区 ⇒ `mainlineOf` 4 → 5 | 8 条红 |
 * | FND314-7 | 真房间:town 不推进;海不发事件、不推进;从海面进区照常算 | 绿 |
 *
 * 复跑:`node tests/WS-FND-314-mainline-region-domain.test.ts`(仓里统一用 tsx 的车道:`tsx tests/WS-FND-314-mainline-region-domain.test.ts`)。
 * 不起端口、不起浏览器。真房间夹具沿用 `WS-FND-310` 的 `assemble()` + 总线读数,纯函数部分沿用 `WS-FND-187` 的写法。
 */

import { test, ok, eq, report, mulberry32 } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';
import {
  MAINLINE_REGION_IDS,
  applyEvent,
  createMainline,
  mainlineAccepts,
  mainlineState,
  onCraft,
  onEnterRegion,
  onGather,
  onPlace,
  type MainlineState,
} from '../server/src/quests/mainline.ts';
import { REGIONS, type RegionSpec } from '../shared/world/design.ts';
import { REGION_DEFS, REGION_SEA, SPAWN_POINT, overworld, type RegionDef } from '../shared/world/overworld.ts';

const ME = 'p1';
/** 101 暖松原木:NATURAL(第 1 步认),也是建材(第 3 步认)。 */
const LOG = 101;
/** 201 暖松石刃斧:TOOL,配方 101×2 + 106×2(第 2 步认它)。 */
const AXE = 201;
/** 106:AXE 配方的另一种材料。 */
const MAT_B = 106;

/** 生产世界的家:出生点所在区。第 4 步不认它(「出发」= 离开家)。 */
const HOME = 'town';
/** 在这里把前三步做完(valley 不是出生区,也不是 meadow ⇒ 修前它在第 4 步不被认,最能暴露缺口)。 */
const BASE_REGION = 'valley';

const PROD_IDS: readonly string[] = REGION_DEFS.map((r) => r.id);
const PROD_TARGETS: readonly string[] = PROD_IDS.filter((id) => id !== HOME);
const DESIGN_IDS: readonly string[] = REGIONS.map((r) => r.id);

/** 把 state 推到「已完成前三步」(正在第 4 步)。 */
function atStep4(): MainlineState {
  let s = createMainline();
  for (const ev of [onGather(LOG, 1), onCraft(AXE), onPlace(LOG)]) s = applyEvent(s, ev);
  return s;
}

const stepAfter = (s: MainlineState, regionId: string): number =>
  mainlineState(applyEvent(s, onEnterRegion(regionId))).step;

/* ═══════════════════════════ 纯函数部分 ═══════════════════════════ */

ok(PROD_TARGETS.length === PROD_IDS.length - 1, '前置:生产区表里恰有一个 town 被排除');
for (const id of PROD_TARGETS) {
  test(`FND314-1.${id} 生产世界的区 ${id}:第 4 步认,completed=3 → step 5`, () => {
    ok(mainlineAccepts('travel', onEnterRegion(id)), `区 ${id} 被第 4 步认`);
    eq(mainlineState(atStep4()).step, 4, '前置:前三步走完,正在第 4 步');
    eq(stepAfter(atStep4(), id), 5, `进 ${id} ⇒ 第 4 步完成、走到第 5 步`);
  });
}

test('FND314-2 生产 town 不认:返回家不算出发;回家后再进 meadow 才推进', () => {
  ok(!mainlineAccepts('travel', onEnterRegion(HOME)), 'town 不被第 4 步认');
  ok(!MAINLINE_REGION_IDS.includes(HOME), 'town 不在名单里');
  eq(stepAfter(atStep4(), HOME), 4, '在第 4 步进 town ⇒ 仍在第 4 步');
  const home = applyEvent(atStep4(), onEnterRegion(HOME));
  eq(stepAfter(home, 'meadow'), 5, '回家之后再进 meadow ⇒ 推进');
});

test('FND314-3 设计图世界的区仍全部被认(含 camp),旧行为不退', () => {
  ok(DESIGN_IDS.length >= 10, `设计图里的区 ≥ 10 个(实测 ${DESIGN_IDS.length})`);
  for (const id of DESIGN_IDS) {
    ok(mainlineAccepts('travel', onEnterRegion(id)), `设计图的区 ${id} 被第 4 步认`);
    eq(stepAfter(atStep4(), id), 5, `进设计图的区 ${id} ⇒ 第 5 步`);
    ok(MAINLINE_REGION_IDS.includes(id), `${id} 在名单里`);
  }
  ok(DESIGN_IDS.includes('camp'), '前置:设计图世界的家 camp 在表里');
  ok(mainlineAccepts('travel', onEnterRegion('camp')), 'camp 照旧认(FND187-13 既有行为,不改)');
});

test('FND314-4 未知 id / 空串 / 非字符串 / null / undefined / 大小写不符 ⇒ 一律拒', () => {
  for (const bad of ['atlantis', '', ' ', 'zz_probe', 'Town', 'Meadow', 'MEADOW', 'valley ', 'sea']) {
    ok(!mainlineAccepts('travel', onEnterRegion(bad)), `「${bad}」被拒`);
    eq(stepAfter(atStep4(), bad), 4, `「${bad}」不推进`);
  }
  for (const bad of [null, undefined, 7, NaN, {}, [], true]) {
    const ev = { kind: 'enterRegion', regionId: bad } as never;
    ok(!mainlineAccepts('travel', ev), `regionId=${String(bad)} 被拒`);
    eq(mainlineState(applyEvent(atStep4(), ev)).step, 4, `regionId=${String(bad)} 不推进`);
  }
  ok(!mainlineAccepts('travel', { kind: 'enterRegion' } as never), '缺 regionId 被拒');
});

test('FND314-5a 名单 = 设计图 ∪ 生产 − town,且无重复', () => {
  const expected = [...new Set([...DESIGN_IDS, ...PROD_TARGETS])].sort();
  eq([...MAINLINE_REGION_IDS].sort(), expected, '名单恰是两张权威表之并去掉 town');
  eq(new Set(MAINLINE_REGION_IDS).size, MAINLINE_REGION_IDS.length, '名单无重复(meadow / ruins 两表共有,只记一次)');
  for (const id of PROD_TARGETS) ok(MAINLINE_REGION_IDS.includes(id), `生产区 ${id} 在名单里`);
});

test('FND314-5b town 就是生产出生点所在区(排除常量与现实对得上)', () => {
  const ow = overworld();
  const idx = ow.region[Math.floor(SPAWN_POINT.y) * ow.size + Math.floor(SPAWN_POINT.x)]!;
  ok(idx !== REGION_SEA, '出生点不在海上');
  eq(REGION_DEFS[idx]!.id, HOME, '出生点所在区 = town');
});

/**
 * 往一张权威表里塞探针区、带查询串重载 `mainline.ts`(得到另一个模块实例,它在求值时重新读表),再把探针原样撤掉。
 * 手抄清单看不见表里新加的区 ⇒ 重载后的名单不含探针 ⇒ 判据变红;从表派生的名单一定含它。
 */
const PROBE_PROD = 'zz_probe_prod_region';
const PROBE_DESIGN = 'zz_probe_design_region';

type MainlineMod = typeof import('../server/src/quests/mainline.ts');

async function reloadWithProbe(table: 'prod' | 'design'): Promise<{ mod: MainlineMod; restored: boolean }> {
  const defs = REGION_DEFS as RegionDef[];
  const specs = REGIONS as RegionSpec[];
  const lenBefore = table === 'prod' ? defs.length : specs.length;
  if (table === 'prod') defs.push({ id: PROBE_PROD, name: '探针区', biome: 'MEADOW', intent: 'probe' });
  else specs.push({ ...specs[0]!, id: PROBE_DESIGN });
  let mod: MainlineMod;
  try {
    const spec = new URL(`../server/src/quests/mainline.ts?probe314=${table}`, import.meta.url).href;
    mod = (await import(spec)) as MainlineMod;
  } finally {
    if (table === 'prod') defs.pop();
    else specs.pop();
  }
  return { mod, restored: (table === 'prod' ? defs.length : specs.length) === lenBefore };
}

const reloadedProd = await reloadWithProbe('prod');
const reloadedDesign = await reloadWithProbe('design');

test('FND314-5c 往生产区表(REGION_DEFS)加一个区 ⇒ 第 4 步自动认(值域从生产权威表派生,不是手抄清单)', () => {
  ok(reloadedProd.mod.MAINLINE_REGION_IDS !== MAINLINE_REGION_IDS, '前置:重载得到的是另一个模块实例');
  ok(reloadedProd.mod.MAINLINE_REGION_IDS.includes(PROBE_PROD), '重载后的名单含生产探针区');
  ok(reloadedProd.mod.mainlineAccepts('travel', reloadedProd.mod.onEnterRegion(PROBE_PROD)), '重载后第 4 步认生产探针区');
  ok(!MAINLINE_REGION_IDS.includes(PROBE_PROD), '原模块实例不受影响(探针只活在重载那一份里)');
});

test('FND314-5d 往设计图区表(REGIONS)加一个区 ⇒ 第 4 步自动认;两张表的探针都已还原', () => {
  ok(reloadedDesign.mod.MAINLINE_REGION_IDS.includes(PROBE_DESIGN), '重载后的名单含设计图探针区');
  ok(reloadedDesign.mod.mainlineAccepts('travel', reloadedDesign.mod.onEnterRegion(PROBE_DESIGN)), '重载后第 4 步认设计图探针区');
  ok(reloadedProd.restored && reloadedDesign.restored, '两张表的长度都回到加探针之前');
  ok(!REGION_DEFS.some((r) => r.id === PROBE_PROD) && !REGIONS.some((r) => r.id === PROBE_DESIGN), '探针区已撤出两张表');
});

/* ═══════════════════════════ 真房间部分(生产世界) ═══════════════════════════ */

/** 总线与房间夹具里用到的最小形状(只为读,不改行为)。 */
type BusLike = {
  history(limit?: number): readonly { event: { kind: string; source: string; payload?: unknown } }[];
};
type RoomSim = {
  addPlayer(id: string, x: number, y: number): unknown;
  setPlayerPos(id: string, x: number, y: number): void;
  advance(n: number): number;
  setCell(x: number, y: number, f: { obj?: number }): void;
  bus: BusLike;
};
type RoomRt = ReturnType<typeof assemble>['runtime'];

/** 每个生产区的首个陆地格,以及首个海格。 */
const ow = overworld();
const CELL_OF = new Map<string, readonly [number, number]>();
let SEA_CELL: readonly [number, number] | null = null;
for (let i = 0; i < ow.region.length; i += 1) {
  const r = ow.region[i]!;
  const at: readonly [number, number] = [i % ow.size, Math.floor(i / ow.size)];
  if (r === REGION_SEA) {
    if (SEA_CELL === null) SEA_CELL = at;
    continue;
  }
  const id = REGION_DEFS[r]!.id;
  if (!CELL_OF.has(id)) CELL_OF.set(id, at);
}

let giveSeq = 0;

/** 塞东西进背包 —— 走生产同一条路(先 `grantItemSource` 再 `applyInventory`)。 */
function give(rt: RoomRt, itemId: number, n: number): void {
  giveSeq += 1;
  const src = `g314:${giveSeq}`;
  rt.grantItemSource(ME, src);
  const r = rt.applyInventory(ME, { ops: [{ itemId, delta: n, source: src }] });
  ok(r.allowed, `测试前置:应能塞进 ${n} 件 ${itemId}`);
}

function makeProdRoom(): { rt: RoomRt; sim: RoomSim } {
  const a = assemble({
    overworld: true,
    memory: true,
    db: null,
    archiveSink: null,
    roomId: 'r_g314',
    ownerId: 'u_owner',
    clock: { nowMs: () => 0 },
    mobs: false,
    rng: mulberry32(5),
  });
  a.runtime.join({ userId: ME, asGuest: false });
  /* 入场发起始背包(占容量)⇒ 以「空背包」为前提,先清掉。 */
  for (const id of a.runtime.authoritativeItemIds(ME)) {
    a.runtime.applyInventory(ME, { ops: [{ itemId: id, delta: -a.runtime.authoritativeItemCount(ME, id) }] });
  }
  a.runtime.step(null);
  return { rt: a.runtime, sim: a.host as unknown as RoomSim };
}

const enterRegionRecords = (sim: RoomSim): ReturnType<BusLike['history']> =>
  sim.bus.history().filter((r) => r.event.kind === MAINLINE_BUS_KIND.enterRegion);

/** 传送(与 `applyPlayerMove` 共用同一个换区判定)并投递当帧事件。 */
function hop(sim: RoomSim, cell: readonly [number, number]): void {
  sim.setPlayerPos(ME, cell[0] + 0.5, cell[1] + 0.5);
  sim.advance(1);
}

/** 走真入口(`dispatchAction`)在 valley 把前三步做完,返回正停在第 4 步的房间。 */
function roomAtStep4(): { rt: RoomRt; sim: RoomSim } {
  const { rt, sim } = makeProdRoom();
  const [bx, by] = CELL_OF.get(BASE_REGION)!;
  /* `addPlayer` 不发换区事件(出生所在区不发):玩家直接站在 valley,第 4 步还没轮到,事件也不会被前三步误吞。 */
  sim.addPlayer(ME, bx + 0.5, by + 0.5);
  rt.step(null);

  sim.setCell(bx + 1, by, { obj: LOG });
  ok(rt.dispatchAction(ME, RoomAction.BREAK_BLOCK, { x: bx + 1, y: by }).ok, '前置:采集成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 2, '前置:采集后第 2 步');

  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  ok(rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE }).ok, '前置:合成工具成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 3, '前置:合成后第 3 步');

  give(rt, LOG, 1);
  ok(rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, { x: bx + 1, y: by + 1, itemId: LOG }).ok, '前置:放置成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 4, '前置:放置后停在第 4 步');
  eq(rt.mainlineOf(ME)?.stepId, 'travel', '前置:第 4 步 = travel');
  return { rt, sim };
}

for (const id of PROD_TARGETS) {
  test(`FND314-6.${id} ★★ 真房间:valley 走完前三步 → 回 town(不推进)→ 传进 ${id} ⇒ mainlineOf 4 → 5`, () => {
    const { rt, sim } = roomAtStep4();
    hop(sim, CELL_OF.get(HOME)!);
    eq(rt.mainlineOf(ME)?.step, 4, '回到 town ⇒ 仍在第 4 步(返回家不算出发)');

    const before = enterRegionRecords(sim).length;
    hop(sim, CELL_OF.get(id)!);
    const recs = enterRegionRecords(sim);
    eq(recs.length, before + 1, `进 ${id} 发了一条 enterRegion`);
    eq((recs[recs.length - 1]!.event.payload as { regionId: string }).regionId, id, '事件的 regionId 就是生产区 id');
    eq(rt.mainlineOf(ME)?.step, 5, `★ 进 ${id} ⇒ 第 4 步完成,走到第 5 步(修前:第 4 步不认,卡住)`);
    eq(rt.mainlineOf(ME)?.stepId, 'hunt');
  });
}

test('FND314-7 真房间:town 不推进;海不发事件、不推进;从海面进区照常算', () => {
  ok(SEA_CELL !== null, '前置:生产世界有海格');
  const { rt, sim } = roomAtStep4();

  hop(sim, CELL_OF.get(HOME)!);
  eq(rt.mainlineOf(ME)?.step, 4, 'town ⇒ 不推进');

  const beforeSea = enterRegionRecords(sim).length;
  hop(sim, SEA_CELL!);
  eq(enterRegionRecords(sim).length, beforeSea, '海面(regionAt = null)⇒ 不发 enterRegion');
  eq(rt.mainlineOf(ME)?.step, 4, '海面 ⇒ 不推进');

  hop(sim, CELL_OF.get('oasis')!);
  eq(rt.mainlineOf(ME)?.step, 5, '从海面进 oasis ⇒ 照常推进(before = null 不挡 after)');
});

report('WS-FND-314');

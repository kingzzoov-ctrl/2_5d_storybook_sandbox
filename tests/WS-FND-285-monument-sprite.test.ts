/**
 * WS-FND-285 / `obj` 层里「图集没有这个 id 的格」:纪念碑 750 与地标 760~777 补画
 *
 * ## 这份套件要抓的缺陷
 *
 * `planObjSprites` 取格号只查 `assembly_math.cellIndexFromId`,而号段表里 701 段只到 745,
 * 746~754(含 750 纯金通关纪念碑)与地标 760~799 根本不在图集的号段里 ⇒ `atlasCell = -1`
 * ⇒ `admitPropItem` 判 `noCell` ⇒ 装配层不画。结果:设计图广场北 7 格的纪念碑、
 * 主世界 8 座 Boss 祭坛(玩家得找到它才能献祭唤醒 Boss)与另外 16 种地标,玩家屏幕上一个都没有。
 * 183 的判据不抓它,因为 183 只钉「未知 id ⇒ -1」这条规则本身,不看真世界里**哪些**id 落进了 -1。
 *
 * ## 真数据读数(2026-12-02 探针 `.tools/monument_probe*.mts`,不是估的)
 *
 * | 世界 | obj 非空格 | 修前 atlasCell=-1 | 修后 atlasCell=-1 | 修后能画(非建筑) |
 * |------|-----------|-------------------|-------------------|-------------------|
 * | 设计图 144 块 | 214 | 1(只有 750) | 0 | 144(其中新增 1) |
 * | 主世界 1024 块 | 20596 | 1887(750 + 17 种地标) | 1592(12 种) | 18658(其中新增 295) |
 *
 * ## 判据口径(每条为什么不是恒真)
 *
 * | # | 判据 | 为什么有牙 |
 * |---|------|------------|
 * | 1 | 两个世界里仍没有图的 id 全表(id / 格数)逐项精确,另加总条数 = 原始 obj 格数 | 多补一个(把没图的也借图)⇒ 表对不上;漏补 ⇒ 表里多一项 |
 * | 2 | 其余每个 id 的格号 ∈ [0, 358) 且是图集 JSON 里**真有画**的那一格;JSON 帧数 = `ATLAS_SPRITE_COUNT` | 借图指到范围外 / 指到空格 ⇒ 红;格数常量改小 ⇒ 与 JSON 对不上 |
 * | 3 | 12 个「需要美术、暂不借图」的 id 逐个钉 -1(两条路径:`objAtlasCellOf` 与真 `planObjSprites`),且不在借图表里 | 谁手快把它们也补上 ⇒ 红 |
 * | 4 | 借图表 6 项:id→借谁逐项精确;借来的格号逐项精确;JSON 里那一格的**名字**逐项精确;每项理由里写明「猜的」 | 删项 / 格号差一 / 指到别的有效格 ⇒ 红(名字对不上) |
 * | 5 | 扫 id 0..1000:有自家图的 id,补画前后格号**逐个相同**;没图的只有借图表里那 6 个变成 ≥0 | 边界写错(`>= 0` 改 `> 0`)把 id 101(格 0)也弄丢 ⇒ 红 |
 * | 6 | 设计图纪念碑真块 (6,5):位置 / z / 高度 / 格号 / 准入 / 批计划逐字段精确,z 与同块同类立牌同一口径 | 过滤条件改反 / 不走补画函数 ⇒ 红 |
 * | 7 | 设计图世界:能画的立牌 144,新增 1,新增只在块 (6,5) | 新增数量漂了(多借 / 少借)⇒ 红 |
 * | 8 | 主世界纪念碑与 8 座祭坛:块 / 世界格 / z / 格号逐条精确 | 祭坛漏补 / z 取错 ⇒ 红 |
 * | 9 | 主世界代价读数:能画 18658、新增 295(按 id 拆开)、有新增的块 120、单块新增最坏 12 | 这是交给主代理判断绘制调用成本的数,漂了就红 |
 * | 10 | 坏 id(NaN / 负 / 非整数 / 超大)⇒ -1 且不抛 | 借图表查找写成 `Map.get(...)!.donor` 之类 ⇒ 抛 |
 *
 * ## 判据的来源
 *
 * 期望值不从被测实现取:格数从**原始 tile 字节**数;借图的格号用图集 JSON 里的帧坐标
 * `(y/64)*20 + x/64` 独立算一遍(不经 `cellIndexFromId`);12 个没图 id 的名字取自
 * `shared/world/landmarks.ts`。
 *
 * 运行:`node tests/WS-FND-285-monument-sprite.test.ts`
 */

import { readFileSync } from 'node:fs';

import { test, eq, ok, near, report } from '../shared/testing/harness.ts';
import { overworld, WORLD_SIZE } from '../shared/world/overworld.ts';
import { unpackTile } from '../shared/types/tile.ts';
import { buildDesignChunks } from '../client/src/stage/design_world.ts';
import {
  ATLAS_PX_PER_CELL,
  ATLAS_SPRITE_COUNT,
  SPRITE_CELL_WORLD,
  cellIndexFromId,
} from '../client/src/stage/assembly_math.ts';
import { isBuildingObj } from '../client/src/stage/building_boxes.ts';
import { CHUNK_SIZE, ELEV_TO_Z, type ChunkInput } from '../client/src/stage/tile_mesh.ts';
/* 命名空间导入:本文件要用的新符号(`objAtlasCellOf` / `OBJ_ATLAS_STANDINS`)在补画前不存在,
   命名导入会让整份套件在加载期就崩(没有汇总行),看不到「哪几条判据红」。 */
import * as SPR from '../client/src/stage/obj_sprites.ts';

/* ───────────────────────── 图集 JSON(独立算格号) ───────────────────────── */

interface AtlasFrame { id: number; name: string; frame: { x: number; y: number; w: number; h: number } }
const atlasJson = JSON.parse(
  readFileSync(new URL('../assets/atlas_sprites.json', import.meta.url), 'utf8'),
) as { meta: { size: { w: number; h: number }; cellSize: { w: number; h: number } }; frames: Record<string, AtlasFrame> };
const JSON_COLS = atlasJson.meta.size.w / atlasJson.meta.cellSize.w;
/** 图集 JSON 里「真有画」的格 → 名字(格号由帧坐标算,不经 cellIndexFromId) */
const JSON_CELL_NAME = new Map<number, string>();
for (const f of Object.values(atlasJson.frames)) {
  JSON_CELL_NAME.set((f.frame.y / atlasJson.meta.cellSize.h) * JSON_COLS + f.frame.x / atlasJson.meta.cellSize.w, f.name);
}
const nameOfAtlasId = (id: number): string | undefined => atlasJson.frames[`id_${id}`]?.name;

/* ───────────────────────── 期望表(读数写死) ───────────────────────── */

/** 借图表:id → 借的图集实体 id → 该实体在 JSON 里的格号与名字 */
const STANDIN_EXPECT: readonly (readonly [number, number, number, string])[] = [
  [750, 531, 238, 'Boss荣耀战利品金雕像'],
  [760, 535, 242, '岛主领地守护图腾'],
  [765, 615, 259, '森灵最爱彩虹糖'],
  [775, 526, 233, '露天温泉石灯笼'],
  [776, 158, 37, '精密发条齿轮'],
  [777, 615, 259, '森灵最爱彩虹糖'],
];

/**
 * 「漏画 · 需要美术 · 暂不借图」:图集里没有语义相近、又不会误导玩家的格,宁缺勿错借。
 * 逐个钉 -1;哪天美术补了图,必须**有意**把这里的期望和借图表一起改,不会被悄悄带过。
 * 每项:[id, 主世界格数, 名字(landmarks.ts), 为什么不借]
 */
const NO_ART: readonly (readonly [number, number, string, string])[] = [
  [761, 4, '路标', '图集无路标;516 是「任务板」,语义不同,借了会被当成能接任务'],
  [762, 7, '帐篷', '图集无帐篷'],
  [763, 144, '残破石柱', '图集无残柱;535 已借给 760 祭坛,再借会让两种地标长一个样'],
  [764, 150, '仙人掌', '图集无仙人掌'],
  [766, 283, '云团', '119 云朵棉花是「可采集物」的图,借来会让玩家以为能采;且是最大头之一(283 格)'],
  [767, 136, '钟乳石', '图集无钟乳石;113 寒铁矿 / 116 魔晶簇是可采矿,借来会被当成能挖'],
  [768, 2, '水井', '图集无水井'],
  [769, 19, '干草垛', '123 黄金小麦是可采物的小图,体量与语义都不对'],
  [770, 2, '鸟居', '图集无鸟居'],
  [772, 23, '树桩', '101 暖松原木是可砍的树,借来会被当成能砍(地标不可拆)'],
  [773, 821, '花丛', '图集无花丛;这是格数最大的一项(821),需要美术优先级最高'],
  [774, 1, '灯塔', '418 无线信号发射塔是电路物件,语义不同'],
];

/* ───────────────────────── 世界夹具(惰性,首次用到才建) ───────────────────────── */

interface WorldFx {
  name: string;
  chunks: ChunkInput[];
  /** 原始 tile 字节里 obj 非空的格数(不经被测代码) */
  rawObjCells: number;
  rawCountById: Map<number, number>;
}

function tallyRaw(chunks: readonly ChunkInput[]): { cells: number; byId: Map<number, number> } {
  const byId = new Map<number, number>();
  let cells = 0;
  for (const c of chunks) {
    for (let i = 0; i < CHUNK_SIZE * CHUNK_SIZE; i += 1) {
      const obj = unpackTile(c.tiles[i] ?? 0).obj;
      if (obj === 0) continue;
      cells += 1;
      byId.set(obj, (byId.get(obj) ?? 0) + 1);
    }
  }
  return { cells, byId };
}

let designMemo: WorldFx | null = null;
function design(): WorldFx {
  if (designMemo !== null) return designMemo;
  const chunks = buildDesignChunks() as ChunkInput[];
  const t = tallyRaw(chunks);
  designMemo = { name: '设计图', chunks, rawObjCells: t.cells, rawCountById: t.byId };
  return designMemo;
}

let mainMemo: WorldFx | null = null;
function main(): WorldFx {
  if (mainMemo !== null) return mainMemo;
  const OW = overworld();
  const per = WORLD_SIZE / CHUNK_SIZE;
  const chunks: ChunkInput[] = [];
  for (let cy = 0; cy < per; cy += 1) {
    for (let cx = 0; cx < per; cx += 1) {
      const tiles = new Uint32Array(CHUNK_SIZE * CHUNK_SIZE);
      for (let by = 0; by < CHUNK_SIZE; by += 1) {
        for (let bx = 0; bx < CHUNK_SIZE; bx += 1) {
          tiles[by * CHUNK_SIZE + bx] = OW.tiles[(cy * CHUNK_SIZE + by) * WORLD_SIZE + cx * CHUNK_SIZE + bx]!;
        }
      }
      chunks.push({ key: `${cx},${cy}`, cx, cy, tiles });
    }
  }
  const t = tallyRaw(chunks);
  mainMemo = { name: '主世界', chunks, rawObjCells: t.cells, rawCountById: t.byId };
  return mainMemo;
}

/** 一个世界里所有块的真 `planObjSprites` 结果(逐块) */
const planMemo = new Map<string, { chunk: ChunkInput; items: SPR.ObjSpriteInput[] }[]>();
function plans(w: WorldFx): { chunk: ChunkInput; items: SPR.ObjSpriteInput[] }[] {
  let p = planMemo.get(w.name);
  if (p === undefined) {
    p = w.chunks.map((chunk) => ({ chunk, items: SPR.planObjSprites(chunk) }));
    planMemo.set(w.name, p);
  }
  return p;
}
const allItems = (w: WorldFx): SPR.ObjSpriteInput[] => plans(w).flatMap((p) => p.items);

/** 装配层的入场口径(`boot.ts`:budget = PROP_SPRITE_BUDGET = 600,vegCap = 150);这里只数「能不能画」,逐项用 total=0 判 */
const LIMITS = { budget: 600, vegCap: 150 };
const drawable = (it: SPR.ObjSpriteInput): boolean => SPR.admitPropItem(it, 0, 0, LIMITS, isBuildingObj) === 'ok';

const STANDIN_IDS = new Set(STANDIN_EXPECT.map((r) => r[0]));
const NO_ART_IDS = new Set(NO_ART.map((r) => r[0]));
const sortedEntries = (m: Map<number, number>): [number, number][] => [...m.entries()].sort((a, b) => a[0] - b[0]);

/* ───────────────────────── 判据 ───────────────────────── */

test('FND285-1 两个世界里仍没有图的 id 全表精确:设计图 0 种,主世界 12 种共 1592 格;条数 = 原始 obj 格数(不丢项);771 小木船没有被放进任何世界', () => {
  for (const w of [design(), main()]) {
    const its = allItems(w);
    eq(its.length, w.rawObjCells, `${w.name}:planObjSprites 条数必须等于原始 obj 非空格数(只产出、不静默丢)`);
    const noCell = new Map<number, number>();
    for (const it of its) if (it.atlasCell < 0) noCell.set(it.id, (noCell.get(it.id) ?? 0) + 1);
    const want = w.name === '设计图' ? [] : NO_ART.map((r) => [r[0], r[1]] as [number, number]);
    eq(sortedEntries(noCell), want, `${w.name}:atlasCell=-1 的 id 与格数`);
    eq(w.rawCountById.get(771) ?? 0, 0, `${w.name}:771 小木船在世界里 0 格(若有了,要给它定「借图 / 需要美术」)`);
  }
  eq(NO_ART.reduce((s, r) => s + r[1], 0), 1592, '12 种合计 1592 格(占主世界 obj 非空格 7.7%)');
});

test('FND285-2 其余每个 id 的格号 ∈ [0, 358) 且是图集 JSON 里真有画的那一格;JSON 帧数 = ATLAS_SPRITE_COUNT', () => {
  eq(JSON_CELL_NAME.size, ATLAS_SPRITE_COUNT, '图集 JSON 的帧数必须等于 ATLAS_SPRITE_COUNT(格数常量改小 / 改大都对不上)');
  eq(ATLAS_SPRITE_COUNT, 358, '前置事实:图集 358 帧');
  for (const w of [design(), main()]) {
    const bad: string[] = [];
    const seen = new Set<number>();
    for (const it of allItems(w)) {
      if (NO_ART_IDS.has(it.id) || seen.has(it.id)) continue;
      seen.add(it.id);
      const c = it.atlasCell;
      if (!Number.isInteger(c) || c < 0 || c >= ATLAS_SPRITE_COUNT || !JSON_CELL_NAME.has(c)) bad.push(`${it.id}→${c}`);
    }
    eq(bad, [], `${w.name}:应该看得见的 id 必须有合法格号`);
    eq(seen.size, w.name === '设计图' ? 17 : 83 - NO_ART.length, `${w.name}:被检的 id 种类数(设计图 17;主世界 83 − 12 没图的)`);
  }
});

test('FND285-3 12 个「需要美术、暂不借图」的 id 逐个钉 -1:objAtlasCellOf 与真 planObjSprites 两条路径都是 -1,且不在借图表里', () => {
  const tableIds = new Set(SPR.OBJ_ATLAS_STANDINS.map((s) => s.id));
  const inPlan = new Map<number, Set<number>>();
  for (const it of allItems(main())) {
    if (!NO_ART_IDS.has(it.id)) continue;
    let s = inPlan.get(it.id);
    if (s === undefined) { s = new Set(); inPlan.set(it.id, s); }
    s.add(it.atlasCell);
  }
  for (const [id, , name, why] of NO_ART) {
    eq(SPR.objAtlasCellOf(id), -1, `${id} ${name}:objAtlasCellOf 必须是 -1(${why})`);
    eq(cellIndexFromId(id), -1, `${id} ${name}:号段表本来就没有它`);
    ok(!tableIds.has(id), `${id} ${name}:不许出现在借图表里`);
    eq([...(inPlan.get(id) ?? [])], [-1], `${id} ${name}:真 planObjSprites 产出的格号只有 -1`);
  }
});

test('FND285-4 借图表 6 项逐项精确:id→借谁、格号、JSON 里那一格的名字;理由里写明「猜的」;被借的 id 自己没有图', () => {
  const table = SPR.OBJ_ATLAS_STANDINS;
  eq(table.map((s) => [s.id, s.donor]).sort((a, b) => a[0]! - b[0]!), STANDIN_EXPECT.map((r) => [r[0], r[1]]), '借图表的 (id, 借谁)');
  for (const [id, donor, cell, name] of STANDIN_EXPECT) {
    eq(SPR.objAtlasCellOf(id), cell, `${id}:格号`);
    eq(cellIndexFromId(donor), cell, `${id}:被借的图集实体 ${donor} 的号段表格号`);
    eq(JSON_CELL_NAME.get(cell), name, `${id}:JSON 里第 ${cell} 格的名字(独立于号段表,由帧坐标算)`);
    eq(nameOfAtlasId(donor), name, `${id}:被借实体 ${donor} 在 JSON 里的名字`);
    eq(cellIndexFromId(id), -1, `${id}:号段表自己没有它(哪天有了,借图表项必须删,免得盖住自家图)`);
    const s = table.find((t) => t.id === id)!;
    ok(s.why.includes('猜的'), `${id}:理由里必须写明「猜的」`);
    ok(s.why.length >= 20, `${id}:理由要写清借它的依据,不是一两个字`);
  }
});

test('FND285-5 扫 id 0..1000:有自家图的 id 补画前后格号逐个相同;没图的只有借图表里那 6 个变成 ≥0', () => {
  const changed: number[] = [];
  for (let id = 0; id <= 1000; id += 1) {
    const own = cellIndexFromId(id);
    const now = SPR.objAtlasCellOf(id);
    if (own >= 0) eq(now, own, `id ${id}:自家有图,格号不许变`);
    else if (now !== -1) changed.push(id);
  }
  eq(changed, [750, 760, 765, 775, 776, 777], '号段表之外、被借图补上的 id 全集');
  eq(SPR.objAtlasCellOf(101), 0, 'id 101 的格号 0(边界:格号 0 不能被当成「没图」)');
  eq(SPR.objAtlasCellOf(858), 357, 'id 858 的格号 357(最后一格)');
});

test('FND285-6 设计图纪念碑真块 (6,5):位置 / z / 高度 / 格号 / 准入 / 批计划逐字段精确,z 与同块同类立牌同一口径', () => {
  const D = design();
  const chunk = D.chunks.find((c) => c.key === '6,5')!;
  const monument = SPR.planObjSprites(chunk).filter((i) => i.id === 750);
  eq(monument.length, 1, '块 (6,5) 里只有 1 个 750');
  const it = monument[0]!;
  const tile = unpackTile(chunk.tiles[9 * CHUNK_SIZE + 0]!);
  eq(tile.obj, 750, '原始字节:块内 (0,9) 就是 750');
  eq({ kind: it.kind, x: it.x, y: it.y, z: it.z, heightPx: it.heightPx, atlasCell: it.atlasCell },
    { kind: 'obj', x: 96, y: 89, z: 0, heightPx: 18, atlasCell: 238 }, '纪念碑的规划值');
  eq(it.z, ELEV_TO_Z[tile.elev], 'z = 该格地形高程(与地形面同一口径)');

  /* 同类立牌:邻块 (6,6) 的篝火 501(同一家具档、同一取 z 口径) */
  const camp = D.chunks.find((c) => c.key === '6,6')!;
  const fire = SPR.planObjSprites(camp).filter((i) => i.id === 501)[0]!;
  const fireTile = unpackTile(camp.tiles[7 * CHUNK_SIZE + 0]!);
  eq(fire.z, ELEV_TO_Z[fireTile.elev], '篝火的 z 同一口径');
  eq({ x: fire.x, y: fire.y, heightPx: fire.heightPx, atlasCell: fire.atlasCell }, { x: 96, y: 103, heightPx: 20, atlasCell: 208 }, '篝火的规划值(对照)');

  /* 准入:修前是 noCell(没画),修后 ok;同一条把格号改回 -1 又是 noCell ⇒ 这条裁决真的在看格号 */
  eq(SPR.admitPropItem(it, 0, 0, LIMITS, isBuildingObj), 'ok', '纪念碑准入 ok(修前是 noCell)');
  eq(SPR.admitPropItem({ ...it, atlasCell: -1 }, 0, 0, LIMITS, isBuildingObj), 'noCell', '对照:格号 -1 ⇒ noCell');

  /* 批计划:一个 238 号格的批,实例 1,落在 (96.5, 89.5, 0),高度 = 18px 的世界高度 */
  const batches = SPR.planPropBatches([it]);
  eq(batches.length, 1, '一个批');
  const b = batches[0]!;
  eq({ cell: b.atlasCell, count: b.count, ox: b.originX, oy: b.originY, oz: b.originZ }, { cell: 238, count: 1, ox: 96.5, oy: 89.5, oz: 0 }, '批的格号 / 实例数 / 原点');
  near(b.heights[0]!, SPR.objSpriteHeightWorld(18), 1e-6, '批里的高度 = objSpriteHeightWorld(18)');
  near(SPR.objSpriteHeightWorld(18), (18 / ATLAS_PX_PER_CELL) * SPRITE_CELL_WORLD, 1e-12, '与 boot.ts 的 (heightPx / 41) × (64/41) 同一个乘式');
});

test('FND285-7 设计图世界:能画的立牌 144(修前 143),新增 1 个且只在块 (6,5)', () => {
  const D = design();
  const drawn = allItems(D).filter(drawable);
  eq(drawn.length, 144, '设计图能画的立牌总数');
  const added = drawn.filter((i) => STANDIN_IDS.has(i.id));
  eq(added.map((i) => `${i.id}@${i.x},${i.y}`), ['750@96,89'], '新增的立牌');
  eq(drawn.length - added.length, 143, '修前能画的立牌数');
  const chunksWithAdded = plans(D).filter((p) => p.items.some((i) => STANDIN_IDS.has(i.id) && drawable(i))).map((p) => p.chunk.key);
  eq(chunksWithAdded, ['6,5'], '有新增的块');
});

test('FND285-8 主世界纪念碑与 8 座祭坛:块 / 世界格 / z / 格号逐条精确', () => {
  const rows: string[] = [];
  for (const p of plans(main())) {
    for (const i of p.items) {
      if (i.id === 750 || i.id === 760) rows.push(`${i.id}|${p.chunk.key}|${i.x},${i.y}|z${i.z}|h${i.heightPx}|cell${i.atlasCell}`);
    }
  }
  rows.sort();
  eq(rows, [
    '750|16,15|263,249|z0|h18|cell238',
    '760|13,19|212,312|z1|h16|cell242',
    '760|17,4|282,72|z2|h16|cell242',
    '760|19,27|306,440|z2|h16|cell242',
    '760|25,24|402,396|z2|h16|cell242',
    '760|25,6|412,100|z2|h16|cell242',
    '760|27,17|440,276|z2|h16|cell242',
    '760|5,16|84,270|z0|h16|cell242',
    '760|6,26|104,416|z0|h16|cell242',
  ].sort(), '纪念碑 1 + 祭坛 8');
});

test('FND285-9 主世界代价读数:能画 18658(修前 18363),新增 295 按 id 拆开,有新增的块 120,单块新增最坏 12(块 16,27)', () => {
  const M = main();
  const drawn = allItems(M).filter(drawable);
  const added = drawn.filter((i) => STANDIN_IDS.has(i.id));
  eq(drawn.length, 18658, '主世界能画的立牌总数(非建筑、有格号)');
  eq(drawn.length - added.length, 18363, '修前能画的立牌总数');
  const byId = new Map<number, number>();
  for (const i of added) byId.set(i.id, (byId.get(i.id) ?? 0) + 1);
  eq(sortedEntries(byId), [[750, 1], [760, 8], [765, 118], [775, 25], [776, 64], [777, 79]], '新增按 id');
  eq(added.length, 295, '新增总数');
  const perChunk = new Map<string, number>();
  for (const p of plans(M)) {
    const n = p.items.filter((i) => STANDIN_IDS.has(i.id) && drawable(i)).length;
    if (n > 0) perChunk.set(p.chunk.key, n);
  }
  eq(perChunk.size, 120, '有新增的块数');
  eq(Math.max(...perChunk.values()), 12, '单块新增最坏');
  eq(perChunk.get('16,27'), 12, '最坏的块:(16,27)');
  eq([...perChunk.entries()].filter(([, n]) => n === 12).map(([k]) => k), ['16,27'], '没有第二个块也是 12');
  /* 去重后的图集格数 = 批绘制接线后新增的 draw call 上限:6 项只用 5 个不同的格(765 与 777 共用 259) */
  eq(new Set(STANDIN_EXPECT.map((r) => r[2])).size, 5, '新增涉及的不同图集格数');
});

test('FND285-10 坏 id(NaN / 负 / 非整数 / 超大 / 0)⇒ -1 且不抛;未知 id 1000 仍是 -1', () => {
  for (const bad of [Number.NaN, Infinity, -Infinity, -1, 0, 0.5, 750.5, 1000, 99999]) {
    eq(SPR.objAtlasCellOf(bad), -1, `objAtlasCellOf(${bad})`);
  }
});

report('WS-FND-285');

/**
 * WS-FND-308 · G24:`boot.ts` 的屋顶掩码 / 屋顶淡出是废弃 demo 世界(64×64)的遗留,已整条摘除
 *
 * ## 修前的现状(基底 da6dfeb)
 * - `roofMask` 以 `WORLD_CELLS`(= `demo_world.ts` 的 64)为宽,把设计图占位块铺进去;写侧不检查 `gx < 64`,按 64 宽回绕。
 * - `ROOF_ORIGIN = (44,44)` 周围 9×9 写入人造 `obj = 372` 印章(81 格),`roof_plane` 画 81 个红色四边形。
 * - `componentAt(roofComponents, 玩家格, 64)` 读标签图时不检查 `x < 64`,在 192 / 512 世界里按 64 宽别名读 ⇒ 误触「屋顶淡出」。
 * - 真屋顶是 `building_boxes.ts` 的不透明实心盒子,从不淡出;`applyTerrainChunks` 也不重建 `roofMask`。
 *
 * ## 做法
 * 1~5 源码钉(过 `strip` 去注释,否则「把代码注释掉」也能让它过):印章 / `roof_plane` / 人造掩码 / 淡出驱动 / 导入,全部不得在 boot.ts 的**代码**里出现。
 * 6~8 行为判据:从 boot.ts **摘真源码**(`roofMask` 到 `roofFades`、`roofActive` 到 `roofAlphaOf`、`roofMesh` 到 `roofVertexCount` 三段),
 *   `typescript.transpileModule` 去类型 + `new Function` 执行,喂**真块**(设计图 192、主世界 512)与**真玩家格**(逐格站一遍),断言屋顶透明度恒为 1、`roof_plane` 没有顶点。
 *   ⚠️ 诚实说明:修后三段锚点不存在 ⇒ `makeRig` 返回 `null` ⇒ 读数按「没有淡出」计 0。所以 6~8 在**修后**的牙来自 1~5 的源码钉,
 *   以及改坏验证里的「整文件回退到修前」变异(旧链路重新出现时 6~8 必红);6~8 在**修前**是真执行旧链路读出误触格数,红因就是 G24。
 * 9 summary 不再有假 `roof` 字段 / `roofCells`(用 TypeScript AST 取 `summary: () => ({…})` 的顶层键,不靠正则)。
 * 10 `roof_transparency.ts` 纯函数文件逐字节未变(sha256 钉;`stage/roof_fade.ts` 复用它的 `advanceFade` / `fadeAlpha`)。
 * 11 其余 boot.ts 行为不被误伤:299 的 `tileAt` 真源码仍可摘出执行、301 的 `summary` cells 锚点、298 的相机 / 轮廓锚点、299 的 `applyTerrainChunks` 锚点。
 * 12 图集立牌与别的 `WORLD_CELLS` 读者不在本车道范围 ⇒ 原文一律不动。
 *
 * ## WS-FND-420 之后(2026-12-04,G24「屋顶透明做成真功能」)
 * 屋顶淡出已作为真功能回来,但**不是**把上面那条人造 demo 链路装回来:1~12 一条不删、一条不放宽,
 * 「人造 demo 掩码 / 印章 / roof_plane / 64 宽别名读」仍然整条摘除。本文件新增 13、14a、14b 三条,把「回来的东西是另一个东西」钉死:
 * 13 全仓 `client/src` 的**代码**里(去注释后)任何文件都不许再有人造印章 / `roof_plane` / 暖红屋顶平面色 / 人造屋顶掩码与淡出驱动的标识
 *    (不只看 boot.ts:否则有人把旧链路搬进别的 stage 文件就漏了;`readdirSync` 就用在这次全目录遍历上);
 *    且新模块 `stage/roof_fade.ts` 不依赖 demo 世界、不含写死的 64。检测器先自检(每个标识单独出现都抓得到、注释里的字样不算命中)。
 * 14a 新模块基于真世界数据:喂**设计图 192 与主世界 512 的真块表**(走生产的 `putBlueprintChunks`)、玩家逐格站一遍,
 *    触发格集合与一份独立判法逐格一致(误触 0、漏触 0;旧链路在同样的扫描里 192 世界误触 243 格、512 世界误触 648 格,其中大半是 64 宽回绕),
 *    触发格数 > 0 且等于独立判法的格数(不是「什么都不淡」的恒真),且一格也不落在旧人造印章 (40..48,40..48) 里。
 * 14b boot.ts 接线读口:每帧推进驱动的读口恰是真块表 `bpTable`(启动占位块与服务器块落地都写这一张)、玩家格取权威 `playerGx / playerGy`。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 WS-FND-243 / 256 / 276 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile, unpackTile } from '../shared/types/tile.ts';
import { overworld } from '../shared/world/overworld.ts';
import { buildDesignChunks, DESIGN_WORLD_CELLS } from '../client/src/stage/design_world.ts';
import { CHUNK_SIZE, ELEV_TO_Z, type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import { WORLD_CELLS } from '../client/src/stage/demo_world.ts';
import {
  advanceFade, buildRoofMask, componentAt, isRoofTile, labelRoofComponents, ROOF_MIN_ALPHA,
} from '../client/src/stage/roof_transparency.ts';
import { blueprintTileAt, putBlueprintChunks, type BlueprintTileTable } from '../client/src/stage/blueprint_tiles.ts';
import { findHouseRoof, houseRoofTileAt } from '../client/src/stage/roof_fade.ts';

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
/** 去注释后的 boot.ts:源码钉只看代码。 */
const CODE = strip(bootSrc);
const has = (needle: string): boolean => CODE.includes(needle);

/** 从 `start` 摘到 `end`(含 `end`),任一锚点失效返回空串。 */
function between(start: string, end: string): string {
  const a = bootSrc.indexOf(start);
  const b = a < 0 ? -1 : bootSrc.indexOf(end, a);
  return b > a ? bootSrc.slice(a, b + end.length) : '';
}

/* ───────────────────── 摘旧链路的三段真源码(修后不存在 ⇒ 空串) ───────────────────── */

const BLOCK_A = between('  const roofMask = (() => {', '    entering: false,\n  }));\n');
const BLOCK_B = between('  let roofActive = -1;\n', '    return 1 - (1 - ROOF_MIN_ALPHA) * s;\n  };\n');
const BLOCK_C = between(
  '  const roofMesh = (() => {',
  "  const roofVertexCount = roofMesh.geometry.getAttribute('position').count;\n",
);

const RIG_PARAMS = [
  'chunks', 'WORLD_CELLS', 'CHUNK_SIZE', 'ELEV_TO_Z', 'packTile', 'unpackTile', 'buildRoofMask',
  'labelRoofComponents', 'componentAt', 'advanceFade', 'isRoofTile', 'ROOF_MIN_ALPHA', 'THREE', 'scene',
];

interface Rig {
  stand(x: number, y: number): void;
  updateRoof(dtSec: number): void;
  roofOpacity(): number;
  /**
   * 任一屋顶分片的 alpha ≠ 1。⚠️ 旧链路的 `roofOpacity()` 取**所有分片的最大值**:有 ≥ 2 个连通域时,
   * 站进其中一片,别的片仍是 1 ⇒ 最大值恒为 1,只看它会漏掉多连通域下的误触(V02 变异实测漏过)。
   */
  anyFade(): boolean;
  roofVertexCount: number;
  components: number;
  planeNames: string[];
}

/** 链路不完整 / 已不存在 ⇒ `null`(「没有屋顶淡出」)。 */
function makeRig(chunks: ChunkInput[]): Rig | null {
  if (BLOCK_A === '' || BLOCK_B === '' || BLOCK_C === '') return null;
  const wrapped = `function __rig(${RIG_PARAMS.join(', ')}) {\n`
    + 'let playerGx = 0;\nlet playerGy = 0;\n'
    + `${BLOCK_A}${BLOCK_B}${BLOCK_C}`
    + 'return { stand: (x, y) => { playerGx = x; playerGy = y; }, updateRoof, roofOpacity, roofVertexCount,'
    + ' anyFade: () => roofFades.some((f) => roofAlphaOf(f.component) !== 1),'
    + ' components: roofComponents.count, roofMeshName: roofMesh.name };\n}';
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as (...a: unknown[]) => {
    stand: Rig['stand']; updateRoof: Rig['updateRoof']; roofOpacity: Rig['roofOpacity']; anyFade: Rig['anyFade'];
    roofVertexCount: number; components: number; roofMeshName: string;
  };
  const added: string[] = [];
  const scene = { add: (o: { name: string }): void => { added.push(o.name); } };
  const r = factory(
    chunks, WORLD_CELLS, CHUNK_SIZE, ELEV_TO_Z, packTile, unpackTile, buildRoofMask,
    labelRoofComponents, componentAt, advanceFade, isRoofTile, ROOF_MIN_ALPHA, THREE, scene,
  );
  return {
    stand: r.stand, updateRoof: r.updateRoof, roofOpacity: r.roofOpacity, anyFade: r.anyFade,
    roofVertexCount: r.roofVertexCount, components: r.components, planeNames: added,
  };
}

/** 玩家逐格站一遍(格心),返回会让屋顶透明度 ≠ 1 的格数与前几个样例;`null` = 旧链路已不存在。 */
function fadeTriggeredCells(chunks: ChunkInput[], side: number): { n: number; sample: string[] } | null {
  const rig = makeRig(chunks);
  if (rig === null) return null;
  let n = 0;
  const sample: string[] = [];
  for (let gy = 0; gy < side; gy += 1) {
    for (let gx = 0; gx < side; gx += 1) {
      rig.stand(gx + 0.5, gy + 0.5);
      rig.updateRoof(0.5); /* 淡出时长 0.22 s ⇒ 一步到位 */
      if (rig.roofOpacity() !== 1 || rig.anyFade()) {
        n += 1;
        if (sample.length < 4) sample.push(`(${gx},${gy})`);
        rig.stand(-1, -1); /* 走出去让它回落,别把上一格的淡出带到下一格 */
        rig.updateRoof(0.5);
      }
    }
  }
  return { n, sample };
}

/** 把一张 `side × side` 的 packTile 行主序数组切成 16×16 块(与 `design_world.ts` 同口径)。 */
function chunksOfTiles(tiles: ArrayLike<number>, side: number): ChunkInput[] {
  const per = Math.ceil(side / CHUNK_SIZE);
  const out: ChunkInput[] = [];
  for (let cy = 0; cy < per; cy += 1) {
    for (let cx = 0; cx < per; cx += 1) {
      const t = new Uint32Array(CHUNK_SIZE * CHUNK_SIZE);
      for (let y = 0; y < CHUNK_SIZE; y += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const gx = cx * CHUNK_SIZE + x;
          const gy = cy * CHUNK_SIZE + y;
          if (gx >= side || gy >= side) continue;
          t[y * CHUNK_SIZE + x] = tiles[gy * side + gx]!;
        }
      }
      out.push({ key: `${cx},${cy}`, cx, cy, tiles: t });
    }
  }
  return out;
}

const DESIGN = buildDesignChunks();
const MAIN_SIDE = 512;

/* ───────────────────── 1~5 源码钉 ───────────────────── */

test('FND308-1 印章:boot.ts 代码里不再有 ROOF_ORIGIN / ROOF_HALF / obj: 372 的人造屋顶写入', () => {
  ok(!has('ROOF_ORIGIN'), '不许再有 ROOF_ORIGIN((44,44) 人造印章原点)');
  ok(!has('ROOF_HALF'), '不许再有 ROOF_HALF(9×9 印章半宽)');
  ok(!/obj:\s*372\b/.test(CODE), '不许再往 boot.ts 的本地掩码里写 obj: 372');
});

test('FND308-2 roof_plane:不再创建红色屋顶平面 mesh、不再有 roofMesh', () => {
  ok(!has('roof_plane'), '不许再给任何 mesh 起名 roof_plane');
  ok(!has('roofMesh'), '不许再有 roofMesh');
  ok(!/0xc4674a/i.test(CODE), '不许再有那块屋顶平面的暖红材质色 0xc4674a');
});

test('FND308-3 人造掩码:不再有 roofMask / 连通域建表', () => {
  ok(!has('roofMask'), '不许再有 roofMask(64 宽本地拷贝)');
  ok(!has('buildRoofMask'), '不许再调 buildRoofMask');
  ok(!has('labelRoofComponents'), '不许再调 labelRoofComponents');
  ok(!has('componentAt'), '不许再调 componentAt(按 64 宽别名读标签图是误触的来源)');
  ok(!has('roofComponents'), '不许再有 roofComponents');
});

test('FND308-4 淡出驱动:不再有 updateRoof / roofFades / roofOpacity 等屋顶淡出状态', () => {
  for (const name of [
    'updateRoof', 'roofFades', 'roofActive', 'roofVersion', 'roofOpacity', 'roofAlphaOf', 'roofVertexCount',
    'advanceFade', 'RoofFadeState', 'RoofComponents', 'ROOF_MIN_ALPHA', 'isRoofTile',
  ]) ok(!has(name), `不许再有 ${name}`);
});

test('FND308-5 导入:boot.ts 不再导入 stage/roof_transparency.ts', () => {
  ok(!has('roof_transparency'), '代码里不许再引用 roof_transparency(文件保留在 stage/,只是 boot.ts 不再装配它)');
});

/* ───────────────────── 6~8 行为判据(修前真执行旧链路) ───────────────────── */

test('FND308-6 设计图 192:玩家逐格站一遍,屋顶透明度恒为 1(旧链路在这里误触)', () => {
  const r = fadeTriggeredCells(DESIGN, DESIGN_WORLD_CELLS);
  console.log(`[308 读数] 设计图 ${DESIGN_WORLD_CELLS}:旧链路${r === null ? '已不存在' : `触发淡出的格数 = ${r.n},样例 ${r.sample.join(' ')}`}`);
  eq(r === null ? 0 : r.n, 0, `192 世界不许有任何一格触发屋顶淡出(null = 旧链路已不存在);样例 ${r?.sample.join(' ') ?? '无'}`);
});

test('FND308-7 主世界 512:真块 + 玩家逐格站一遍,屋顶透明度恒为 1', () => {
  const ow = overworld();
  eq(ow.size, MAIN_SIDE, '主世界边长 512(手写,不借被测常量)');
  const r = fadeTriggeredCells(chunksOfTiles(ow.tiles, MAIN_SIDE), MAIN_SIDE);
  console.log(`[308 读数] 主世界 ${MAIN_SIDE}:旧链路${r === null ? '已不存在' : `触发淡出的格数 = ${r.n},样例 ${r.sample.join(' ')}`}`);
  eq(r === null ? 0 : r.n, 0, `512 世界不许有任何一格触发屋顶淡出(null = 旧链路已不存在);样例 ${r?.sample.join(' ') ?? '无'}`);
});

test('FND308-8 屋顶平面:不再往场景里加 roof_plane,也没有人造屋顶顶点', () => {
  const rig = makeRig(DESIGN);
  console.log(`[308 读数] 设计图:旧链路${rig === null ? '已不存在' : `roof_plane 顶点数 = ${rig.roofVertexCount}(81 格 × 4 = 324),入场景的 mesh = ${rig.planeNames.join(',')}`}`);
  eq(rig === null ? 0 : rig.roofVertexCount, 0, 'roof_plane 顶点数必须为 0(修前 324 = 81 个人造印章四边形;null = 旧链路已不存在)');
  eq(rig === null ? 0 : rig.planeNames.length, 0, '不许再往场景里加任何屋顶平面');
});

/* ───────────────────── 9 summary ───────────────────── */

/**
 * 用 AST 取 `summary: () => ({ … })` 的顶层键名、其中 `wiring: { … }` 的键名与整个对象去注释后的文本;找不到返回 null。
 * ⚠️ 修前的 `roof` 键**嵌在 `wiring` 里**(与 `audio` / `easel` / `blueprint` / `pitch` 同级),不是 summary 顶层键 ——
 * 只查顶层的话,「不许有 roof 键」在修前也成立,是没有牙的断言。
 */
function summaryShape(src: string): { keys: string[]; wiringKeys: string[] | null; code: string } | null {
  const sf = ts.createSourceFile('boot.ts', src, ts.ScriptTarget.ESNext, true);
  let found: { keys: string[]; wiringKeys: string[] | null; code: string } | null = null;
  const visit = (n: ts.Node): void => {
    if (found !== null) return;
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === 'summary' && ts.isArrowFunction(n.initializer)) {
      let body: ts.Node = n.initializer.body;
      while (ts.isParenthesizedExpression(body)) body = body.expression;
      if (ts.isObjectLiteralExpression(body)) {
        let wiringKeys: string[] | null = null;
        for (const p of body.properties) {
          if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'wiring' && ts.isObjectLiteralExpression(p.initializer)) {
            wiringKeys = p.initializer.properties.map((q) => (q.name !== undefined ? q.name.getText(sf) : '...spread'));
          }
        }
        found = {
          keys: body.properties.map((p) => (p.name !== undefined ? p.name.getText(sf) : '...spread')),
          wiringKeys,
          code: strip(body.getText(sf)),
        };
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

test('FND308-9 summary():wiring 里不再有假 roof 块 / roofCells,wiring 与顶层别的键一个没少', () => {
  const s = summaryShape(bootSrc);
  ok(s !== null, '摘不到 boot.ts 的 summary: () => ({ … })');
  ok(s!.wiringKeys !== null, '摘不到 summary 里的 wiring: { … }');
  const w = s!.wiringKeys!;
  ok(!w.includes('roof'), `summary().wiring 不许再有 roof 块(实测键:${w.join(',')})`);
  ok(!s!.keys.includes('roof'), `summary 顶层也不许有 roof 键(实测键:${s!.keys.join(',')})`);
  ok(!/roofCells/.test(s!.code), 'summary 里不许再有 roofCells(它读的是 64 宽人造掩码)');
  for (const k of ['stateMachine', 'inventory', 'entities', 'audio', 'easel', 'blueprint', 'pitch']) {
    ok(w.includes(k), `summary().wiring 必须还有 ${k}(不误伤别的读数;实测键:${w.join(',')})`);
  }
  for (const k of ['cells', 'chunks', 'wiring', 'playerGx', 'playerGy', 'cameraFocus']) {
    ok(s!.keys.includes(k), `summary 顶层必须还有 ${k}(不误伤别的读数)`);
  }
});

/* ───────────────────── 10 纯函数文件逐字节未变 ───────────────────── */

const ROOF_TRANSPARENCY_SHA256 = '23c93c78450db134f6739e0397c0216f79ffb8ba0a95cd9c900112d50db1b45e';

test('FND308-10 stage/roof_transparency.ts 逐字节未变(stage/roof_fade.ts 复用它的 advanceFade / fadeAlpha,本车道不许动)', () => {
  const bytes = readFileSync(new URL('../client/src/stage/roof_transparency.ts', import.meta.url));
  const sha = createHash('sha256').update(bytes).digest('hex');
  eq(sha, ROOF_TRANSPARENCY_SHA256, 'roof_transparency.ts 的 sha256 与基底 da6dfeb 不一致');
});

/* ───────────────────── 11 其余 boot.ts 行为不被误伤 ───────────────────── */

/** 299 的 `tileAt` 原文摘取(含 `{}` 体)。 */
const TILEAT_RE = / {2}const tileAt = [\s\S]*?\n {2}\};/;
const SIDE = DESIGN_WORLD_CELLS;
const designTile = (x: number, y: number): number => {
  const c = DESIGN.find((k) => k.cx === (x >> 4) && k.cy === (y >> 4))!;
  return (c.tiles as Uint32Array)[(y & 15) * 16 + (x & 15)]!;
};

test('FND308-11a 299:boot.ts 真 tileAt 仍可摘出执行,读真块表、按 z 取层', () => {
  const m = TILEAT_RE.exec(bootSrc);
  ok(m !== null, '摘不到 boot.ts 的 tileAt 原文');
  const wrapped = `function __f(bpTable, blueprintTileAt) {\n${m![0]}\nreturn tileAt;\n}`;
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const table: BlueprintTileTable = new Map();
  putBlueprintChunks(table, DESIGN);
  const tileAt = (new Function(`${js}\nreturn __f;`)() as (t: BlueprintTileTable, f: typeof blueprintTileAt) => (x: number, y: number, z: number) => number)(
    table, blueprintTileAt,
  );
  eq(tileAt.length, 3, 'tileAt 必须是三参 (gx, gy, z)');
  let bad = 0;
  let cells = 0;
  for (let y = 88; y <= 104; y += 1) {
    for (let x = 88; x <= 104; x += 1) {
      const t = designTile(x, y);
      const z = unpackTile(t).elev - 1; /* 手写 elev − 1,不借 ELEV_TO_Z */
      cells += 1;
      if (tileAt(x, y, z) !== t) bad += 1;
      if (tileAt(x, y, z + 1) !== 0) bad += 1;
    }
  }
  eq(cells, 289, '营地 17×17 = 289 格');
  eq(bad, 0, 'tileAt 逐格:本层返回整格值、相邻层返回 0');
  ok(SIDE === 192, '设计图 192');
});

test('FND308-11b 301:summary() 的 cells 锚点仍在,且 cells 仍与 HUD 同源', () => {
  const SUM_A = '    summary: () => ({\n';
  const SUM_B = '      chunks: meshes.size,\n';
  eq(count(bootSrc, SUM_A), 1, '`summary: () => ({` 必须恰好一处');
  eq(count(bootSrc, SUM_B), 1, '`chunks: meshes.size,` 必须恰好一处');
  const block = between(SUM_A, SUM_B);
  ok(block !== '', '301 的 summary cells 摘取区间失效');
  ok(block.includes('cells: terrainFromServer ? terrainCellsNow() : worldCells,'), 'cells 必须仍读 terrainCellsNow() / worldCells');
});

test('FND308-11c 298:相机 / 蓝图轮廓摘取锚点各恰好一处,且摘出的原文语法完整', () => {
  for (const a of [
    'function cameraAtFocus(): IsoCamera {',
    'function syncCamera(): void {',
    'const onUiPointerUp = (): void => {',
    'st.blueprintOutline = dragOutlineScreen(',
    'ui.draw(st);',
    'if (bpDrag !== null && uiFsm.transitionSeq !== bpDragSeq) bpDrag = null;',
    'bpDragSeq = uiFsm.transitionSeq;',
  ]) eq(count(bootSrc, a), 1, `锚点必须恰好一处:${a}`);
  const seg = between('function cameraAtFocus(): IsoCamera {', '    camera.updateProjectionMatrix();\n  }\n');
  ok(seg !== '', '298 的 cameraAtFocus / syncCamera 摘取区间失效');
  const out = ts.transpileModule(`function __r(){\n${seg}\n}`, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ESNext } });
  eq((out.diagnostics ?? []).length, 0, `摘出的相机函数语法必须完整:${(out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join(';')}`);
});

test('FND308-11d 299:applyTerrainChunks 与块表的锚点仍在', () => {
  const APPLY_START = '  const applyTerrainChunks = (';
  const APPLY_END = '    return { rebuilt: plan.rebuild.length, total: meshes.size, full: plan.full, fallback: false };\n  };';
  eq(count(bootSrc, APPLY_START), 1, 'applyTerrainChunks 起点必须恰好一处');
  eq(count(bootSrc, APPLY_END), 1, 'applyTerrainChunks 终点必须恰好一处');
  ok(between(APPLY_START, APPLY_END) !== '', '299 的 applyTerrainChunks 摘取区间失效');
  eq(count(CODE, 'const bpTable: BlueprintTileTable = new Map();'), 1, '块表只声明一次');
  eq(count(CODE, 'putBlueprintChunks(bpTable, chunks);'), 1, '启动时用设计图占位块建表,只一句');
});

/* ───────────────────── 12 不在本车道范围的 WORLD_CELLS 读者原文不动 ───────────────────── */

test('FND308-12 图集立牌与其余 WORLD_CELLS 读者原文不动(不属于屋顶链路)', () => {
  for (const a of [
    "import { makeDemoWorld, WORLD_CELLS, WORLD_CHUNKS } from '../stage/demo_world.ts';",
    '    const mid = Math.floor(WORLD_CELLS / 2);',
    '      for (let gy = 0; gy < WORLD_CELLS; gy += 1) {',
    '        for (let x0 = 0; x0 + (ATLAS_SAMPLE_IDS.length - 1) * step < WORLD_CELLS; x0 += 1) {',
    '  let cells = world?.cells ?? WORLD_CELLS;',
    '  let chunkCount = world?.chunks ?? WORLD_CHUNKS ** 2;',
    '      return makeDemoWorld();',
  ]) eq(count(bootSrc, a), 1, `原文必须恰好一处、不许被顺手改动:${a}`);
});

/* ───────────────────── 13 人造 demo 掩码仍整条摘除(WS-FND-420 之后) ───────────────────── */

/** 旧人造链路的标识。全仓 `client/src` 的代码(去注释后)里一个都不许再有:屋顶淡出回来了,但回来的不是它。 */
const LEGACY_MARKERS: readonly string[] = [
  'ROOF_ORIGIN', 'ROOF_HALF', 'roof_plane', '0xc4674a', 'roofMask', 'roofMesh', 'roofFades', 'roofComponents',
  'roofActive', 'roofVersion', 'roofOpacity', 'roofAlphaOf', 'roofVertexCount', 'updateRoof',
];
/** 在一段**已去注释**的代码里找旧链路标识;`obj: 372` 是 (44,44) 印章往本地掩码里写屋顶格的写法。 */
const legacyHitsIn = (code: string): string[] => {
  const hits = LEGACY_MARKERS.filter((m) => code.includes(m));
  if (/obj:\s*372\b/.test(code)) hits.push('obj: 372');
  return hits;
};
const CLIENT_SRC = fileURLToPath(new URL('../client/src', import.meta.url));
const walkTs = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
    e.isDirectory() ? walkTs(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []
  ));

test('FND308-13 人造 demo 掩码仍整条摘除:全仓 client/src 去注释后的代码里没有印章 / roof_plane / 人造掩码 / 淡出驱动的任何标识(屋顶淡出回来了,但回来的不是它)', () => {
  /* 检测器自检:每个标识单独出现都必须被抓到;注释里的字样不算命中(否则判据是恒真) */
  for (const m of LEGACY_MARKERS) ok(legacyHitsIn(`const x = ${m};`).includes(m), `检测器抓不到 ${m}(检测器自己失效)`);
  ok(legacyHitsIn('stamp.push({ x: 1, y: 2, obj: 372 });').includes('obj: 372'), '检测器抓不到印章写法 obj: 372');
  eq(legacyHitsIn(strip('/* roofMask ROOF_ORIGIN */\n// roof_plane\nconst a = 1;')), [], '注释里的字样不算命中');
  const files = walkTs(CLIENT_SRC).sort();
  ok(files.length >= 80, `client/src 只扫到 ${files.length} 个 .ts,扫描范围不对`);
  const rel = files.map((f) => relative(CLIENT_SRC, f).replace(/\\/g, '/'));
  ok(rel.includes('three/boot.ts') && rel.includes('stage/roof_fade.ts') && rel.includes('stage/roof_transparency.ts'),
    '扫描必须覆盖 boot.ts、新模块与保留的纯函数文件');
  const bad: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const hits = legacyHitsIn(strip(readFileSync(files[i]!, 'utf8')));
    if (hits.length > 0) bad.push(`${rel[i]}: ${hits.join(' / ')}`);
  }
  eq(bad, [], '旧人造链路的标识回来了');
  /* 旧链路的读者(建掩码、连通域、按 64 宽读标签图)boot.ts 仍然一个都不调 */
  ok(!has('buildRoofMask(') && !has('labelRoofComponents(') && !has('componentAt('), 'boot.ts 不许再调旧链路的建表 / 查表函数');
  /* 新模块自己也不许走回 demo 世界:不读 demo_world、不含写死的 64(旧链路的 64 宽别名就是 G24 的根因) */
  const fadeCode = strip(readFileSync(new URL('../client/src/stage/roof_fade.ts', import.meta.url), 'utf8'));
  ok(fadeCode.length > 0, 'stage/roof_fade.ts 读不到或为空');
  for (const bad of ['demo_world', 'WORLD_CELLS', 'WORLD_CHUNKS']) ok(!fadeCode.includes(bad), `roof_fade.ts 不许引用 demo 世界的 ${bad}`);
  ok(!/\b64\b/.test(fadeCode), 'roof_fade.ts 的代码里不许出现写死的 64(demo 世界宽度)');
});

/* ───────────────────── 14 新模块基于真世界数据 ───────────────────── */

/** 块表:走**生产**的 `putBlueprintChunks`(写读两侧同一个键口径,不是测试自己造的一张)。 */
const realTable = (chunks: readonly ChunkInput[]): BlueprintTileTable => {
  const t: BlueprintTileTable = new Map();
  putBlueprintChunks(t, chunks);
  return t;
};
/** 块拼回行主序整图:独立判法读它,不走块表读口(不借被测的读法)。 */
function flatOfChunks(chunks: readonly ChunkInput[], side: number): Uint32Array {
  const flat = new Uint32Array(side * side);
  for (const c of chunks) {
    for (let y = 0; y < CHUNK_SIZE; y += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const gx = c.cx * CHUNK_SIZE + x;
        const gy = c.cy * CHUNK_SIZE + y;
        if (gx < side && gy < side) flat[gy * side + gx] = c.tiles[y * CHUNK_SIZE + x]!;
      }
    }
  }
  return flat;
}
/** 独立判法:格 (x,y) 该触发 ⇔ Chebyshev ≤ 1 内有屋顶成员(372..376 / 384),或 Chebyshev ≤ 2 内有门格(363..369)且该门 4 邻里有屋顶成员。 */
function expectedZone(flat: ArrayLike<number>, side: number): Uint8Array {
  const objAt = (x: number, y: number): number => (x < 0 || y < 0 || x >= side || y >= side ? 0 : unpackTile(flat[y * side + x]!).obj);
  const isMemberObj = (o: number): boolean => (o >= 372 && o <= 376) || o === 384;
  const zone = new Uint8Array(side * side);
  const mark = (cx: number, cy: number, r: number): void => {
    for (let y = Math.max(0, cy - r); y <= Math.min(side - 1, cy + r); y += 1) {
      for (let x = Math.max(0, cx - r); x <= Math.min(side - 1, cx + r); x += 1) zone[y * side + x] = 1;
    }
  };
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const o = objAt(x, y);
      if (isMemberObj(o)) mark(x, y, 1);
      else if (o >= 363 && o <= 369 && (isMemberObj(objAt(x, y - 1)) || isMemberObj(objAt(x + 1, y)) || isMemberObj(objAt(x, y + 1)) || isMemberObj(objAt(x - 1, y)))) mark(x, y, 2);
    }
  }
  return zone;
}
/** 玩家逐格站一遍(格心):触发格数、独立判法格数、误触 / 漏触样例、落在旧印章 (40..48,40..48) 里的触发格数。 */
function scanWorld(chunks: readonly ChunkInput[], side: number): {
  triggered: number; zone: number; falsePos: string[]; falseNeg: string[]; inOldStamp: number;
} {
  const table = realTable(chunks);
  const zone = expectedZone(flatOfChunks(chunks, side), side);
  const read = (x: number, y: number): number | undefined => houseRoofTileAt(table, x, y);
  let triggered = 0;
  let zoneCells = 0;
  let inOldStamp = 0;
  const falsePos: string[] = [];
  const falseNeg: string[] = [];
  for (let gy = 0; gy < side; gy += 1) {
    for (let gx = 0; gx < side; gx += 1) {
      const fired = findHouseRoof(read, gx + 0.5, gy + 0.5).cells.length > 0;
      const want = zone[gy * side + gx] === 1;
      if (want) zoneCells += 1;
      if (fired) {
        triggered += 1;
        if (gx >= 40 && gx <= 48 && gy >= 40 && gy <= 48) inOldStamp += 1;
      }
      if (fired && !want && falsePos.length < 4) falsePos.push(`(${gx},${gy})`);
      if (!fired && want && falseNeg.length < 4) falseNeg.push(`(${gx},${gy})`);
    }
  }
  return { triggered, zone: zoneCells, falsePos, falseNeg, inOldStamp };
}

test('FND308-14a 新模块基于真世界数据:喂设计图 192 / 主世界 512 的真块表、玩家逐格站一遍 ⇒ 触发格与独立判法逐格一致(误触 0、漏触 0)、触发 > 0、一格也不在旧印章上', () => {
  const d = scanWorld(DESIGN, DESIGN_WORLD_CELLS);
  const m = scanWorld(chunksOfTiles(overworld().tiles, MAIN_SIDE), MAIN_SIDE);
  console.log(`[308 读数] 新实现(真块表):设计图 ${DESIGN_WORLD_CELLS} 触发 ${d.triggered} 格(独立判法 ${d.zone} 格,误触 ${d.falsePos.length}、漏触 ${d.falseNeg.length}、旧印章内 ${d.inOldStamp});`
    + `主世界 ${MAIN_SIDE} 触发 ${m.triggered} 格(独立判法 ${m.zone} 格,误触 ${m.falsePos.length}、漏触 ${m.falseNeg.length}、旧印章内 ${m.inOldStamp})`);
  eq(d.falsePos, [], '设计图 192:不该触发的格触发了(旧链路在这张图上误触 243 格)');
  eq(d.falseNeg, [], '设计图 192:该触发的格没触发');
  eq(m.falsePos, [], '主世界 512:不该触发的格触发了(旧链路在这张图上误触 648 格)');
  eq(m.falseNeg, [], '主世界 512:该触发的格没触发');
  ok(d.triggered > 0 && d.triggered === d.zone, `设计图触发格数 ${d.triggered} 必须 > 0 且等于独立判法 ${d.zone}(不是「什么都不淡」的恒真)`);
  ok(m.triggered > 0 && m.triggered === m.zone, `主世界触发格数 ${m.triggered} 必须 > 0 且等于独立判法 ${m.zone}`);
  eq([d.inOldStamp, m.inOldStamp], [0, 0], '触发格里没有一格落在旧人造印章 (40..48,40..48) 里');
});

test('FND308-14b boot.ts 接线读口:每帧推进驱动的读口恰是真块表 bpTable(启动占位块与服务器块落地都写这一张)、玩家格取权威值,不是人造掩码 / 本地拷贝', () => {
  const STEP = 'houseRoofFader.step(findHouseRoof((x, y) => houseRoofTileAt(bpTable, x, y), playerGx, playerGy), frameDtSec);';
  eq(count(CODE, STEP), 1, '每帧推进:读口 = bpTable、玩家格 = 权威 playerGx / playerGy、dt = frameDtSec');
  eq(count(CODE, 'houseRoofTileAt('), 1, '屋顶读格只有这一处,且读的就是 bpTable');
  eq(count(CODE, 'const bpTable: BlueprintTileTable = new Map();'), 1, '块表只声明一次(不许再造第二张屋顶专用的拷贝)');
  eq(count(CODE, 'putBlueprintChunks(bpTable, chunks);'), 1, '启动:设计图占位块入这张表');
  eq(count(CODE, 'putBlueprintChunks(bpTable, plan.rebuild);'), 1, '服务器块落地:本次重建的块整块覆盖这张表(与 fillGroundZ 同一份 plan.rebuild)');
  const iDecl = CODE.indexOf('const bpTable: BlueprintTileTable = new Map();');
  const iStep = CODE.indexOf(STEP);
  ok(iDecl > 0 && iStep > iDecl, '块表先声明、每帧推进在其后(tick 内读的是已存在的表)');
});

report('WS-FND-308');

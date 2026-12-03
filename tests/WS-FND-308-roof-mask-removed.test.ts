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
 * 10 `roof_transparency.ts` 纯函数文件逐字节未变(sha256 钉;日后做成真功能时要复用它)。
 * 11 其余 boot.ts 行为不被误伤:299 的 `tileAt` 真源码仍可摘出执行、301 的 `summary` cells 锚点、298 的相机 / 轮廓锚点、299 的 `applyTerrainChunks` 锚点。
 * 12 图集立牌与别的 `WORLD_CELLS` 读者不在本车道范围 ⇒ 原文一律不动。
 */
import { readFileSync } from 'node:fs';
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

test('FND308-10 stage/roof_transparency.ts 逐字节未变(日后做成真功能时要复用,本车道不许动)', () => {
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

report('WS-FND-308');

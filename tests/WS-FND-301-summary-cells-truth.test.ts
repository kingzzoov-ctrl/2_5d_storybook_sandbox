/**
 * WS-FND-301 · `summary().cells`(= `__stageReady().cells`)读的是已废弃 demo 世界的 64,与 HUD 不是同一来源
 *
 * ## 缺陷
 * 修前 `boot.ts` 的 `summary: () => ({ cells: WORLD_CELLS, ... })` 读 `stage/demo_world.ts` 的常量
 * (`WORLD_CHUNKS` 4 × `CHUNK_SIZE` 16 = 64),而 HUD 那行读的是:
 *   启动 / 回落  `worldCells`(设计图块范围,192);
 *   服务器块落地 `terrainCellsNow()`(已建 mesh 的最右 / 最下边,主世界 512)。
 * 真浏览器取证(evid-post-a)读到 `__stageReady().cells` 恒为 64 而 HUD 显示 512 —— 这是 w85 同类的「标签与实际不符」。
 *
 * ## 修法
 * `cells` 与 HUD 同一来源、不造第二份状态,逐分支镜像 HUD 的写入:
 *   `terrainFromServer ? terrainCellsNow() : worldCells`。
 *
 * ## 判据的做法(boot() 在 node 里跑不了:顶层 import three 且碰 document)
 * 从 `boot.ts` 摘**真源码**放进一个夹具函数里执行(与 WS-FND-290 / 293 / 299 同一写法):
 *   - `worldCells` 的真算式(设计图块范围);
 *   - 状态声明块(`meshes` / `terrainStats` / `terrainFromServer` 等的真声明与初值);
 *   - 真 `addTerrainMesh` / `removeTerrainMesh`(几何、three、场景用桩;`terrainStats` 的读写是真的);
 *   - 启动时「设计图占位块入表」那一句;
 *   - 真 `terrainCellsNow`;
 *   - 真 `applyTerrainChunks`(HUD 在它里面被写,夹具里的 `hud.setWorld` 只记录入参);
 *   - `summary` 对象字面量里 `cells` 那一段(从 `summary: () => ({` 到 `chunks: meshes.size,` 之间)。
 * 块字节走真 `encodeTerrainFrames` → 真 `ClientChunkStore`,调用顺序照 `main.ts`:
 * `dirty()` → `applyTerrainChunks(chunks(), dirty)` → `clearDirty()`。
 *
 * ## 读数口径(不是「世界总边长」)
 * `terrainCellsNow()` 是**已落地块的最大边**:512 世界按 8 块 / 帧、行优先下行时,前 4 帧读 192、256、384、512
 * (设计图占位块在被同键块替换前一直在表里,所以第 1 帧读 192 而不是 128)。HUD 同口径,「与 HUD 同值」成立;
 * 「等于世界总边长」只在首行 32 块到齐后成立。FND301-4 把这条过渡读数逐帧钉死。
 *
 * ## 判据的牙
 * 修前 1 ~ 6 红(读 64)、7 与 8 绿(7 是声明顺序的事实钉、8 是用修前形态对夹具的负对照,本来就该绿)。
 * 改坏验证见 `/root/review/.tools/mutate_summarycells.py`。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import { encodeTerrainFrame, encodeTerrainFrames } from '../shared/net/terrain.ts';
import { WORLD_SIZE } from '../shared/world/overworld.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { buildDesignChunks, DESIGN_WORLD_CELLS } from '../client/src/stage/design_world.ts';
import { WORLD_CELLS as DEMO_WORLD_CELLS } from '../client/src/stage/demo_world.ts';
import { CHUNK_SIZE } from '../client/src/stage/tile_mesh.ts';
import { fillGroundZ, regroundItemsZ } from '../client/src/stage/ground_height.ts';
import { putBlueprintChunks } from '../client/src/stage/blueprint_tiles.ts';
import {
  planPropApply, planTerrainRebuild, TERRAIN_SOURCE_DESIGN, TERRAIN_SOURCE_SERVER,
} from '../client/src/three/boot.ts';

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 独立真值(不走被测代码) ───────────────────── */

/** 设计图规模与主世界规模:字面量与各自的真常量互相钉,避免两头一起漂。 */
const DESIGN_SIDE = 192;
const MAIN_SIDE = 512;
const MAIN_CHUNKS = 32;                 /* 512 / 16,手写,不借 CHUNK_SIZE */
const FILL = packTile({ elev: 1, base: 4, floor: 0, wire: 0, obj: 0, meta: 0 });

/* ───────────────────── 摘 boot.ts 真源码 ───────────────────── */

/** 从 `start` 摘到 `end`(含 `end`),任一锚点失效返回空串。 */
function between(start: string, end: string): string {
  const a = bootSrc.indexOf(start);
  const b = a < 0 ? -1 : bootSrc.indexOf(end, a);
  return b > a ? bootSrc.slice(a, b + end.length) : '';
}

const WORLDCELLS_SRC = between(
  '  const worldCells = chunks.length === 0',
  '    : Math.max(...chunks.map((c) => (c.cx + 1) * CHUNK_SIZE));\n',
);
const STATE_SRC = between('  const meshes = new Map<string, THREE.Mesh>();', '  let designFallbackWarned = false;\n');
const MESH_SRC = between(
  '  const addTerrainMesh = (chunk: ChunkInput): void => {',
  '    terrainDisposedGeoms += 1;\n    return true;\n  };\n',
);
/* 启动时「设计图占位块入表」那一句:同样摘 boot.ts 原文(从 `  for (const chunk of chunks` 摘到紧随其后的
   `addTerrainMesh(chunk);` 行尾),且必须恰好是**一行**,否则算锚点失效 ——
   这样把那一句改坏(少入块、不入表)会真的改变夹具的执行结果,而不是测试自己手抄的一份在替它说话。 */
const INIT_SRC = ((): string => {
  const s = between('  for (const chunk of chunks', 'addTerrainMesh(chunk);\n');
  return s.split('\n').length === 2 ? s : '';
})();
const NOW_SRC = between('  const terrainCellsNow = (): number => {', '    return max;\n  };\n');
const APPLY_SRC = between(
  '  const applyTerrainChunks = (',
  '    return { rebuilt: plan.rebuild.length, total: meshes.size, full: plan.full, fallback: false };\n  };\n',
);
const SUM_A = '    summary: () => ({\n';
const SUM_B = '      chunks: meshes.size,\n';
const sA = bootSrc.indexOf(SUM_A);
const sB = sA < 0 ? -1 : bootSrc.indexOf(SUM_B, sA);
/** `summary` 对象字面量里 `cells` 那一段(含紧邻的注释,若有)。 */
const CELLS_BLOCK = sB > sA ? bootSrc.slice(sA + SUM_A.length, sB) : '';

const MISSING = ([
  ['worldCells', WORLDCELLS_SRC], ['状态声明块', STATE_SRC], ['addTerrainMesh/removeTerrainMesh', MESH_SRC],
  ['设计图占位块入表一句', INIT_SRC], ['terrainCellsNow', NOW_SRC], ['applyTerrainChunks', APPLY_SRC], ['summary 的 cells 段', CELLS_BLOCK],
] as const).filter(([, s]) => s === '').map(([n]) => n);

/* ───────────────────── 夹具 ───────────────────── */

const RIG_PARAMS = [
  'chunks', 'CHUNK_SIZE', 'WORLD_CELLS', 'THREE', 'scene', 'mat', 'buildChunkGeometry', 'addBuildingMesh', 'removeBuildingMesh',
  'planTerrainRebuild', 'planPropApply', 'hud', 'propChunks', 'removePropsForChunk', 'addPropsForChunk',
  'fillGroundZ', 'zAt', 'regroundItemsZ', 'planGroundSprites', 'groundList', 'groundSprites',
  'CAMERA_BOUNDS', 'TERRAIN_SOURCE_DESIGN', 'TERRAIN_SOURCE_SERVER', 'putBlueprintChunks', 'bpTable', 'console',
] as const;

interface Rig {
  /** 真 `summary().cells` 读数 */
  cells: () => number;
  /** 真 `worldCells`(摘自 boot.ts 的算式) */
  worldCells: number;
  apply: (next: ReturnType<ClientChunkStore['chunks']>, dirty: string[]) => { rebuilt: number; fallback: boolean };
  /** 喂一帧线上字节(顺序照 main.ts:dirty → apply → clearDirty) */
  feed: (bytes: Uint8Array) => { rebuilt: number; fallback: boolean };
  /** HUD 最近一次被 `hud.setWorld` 写入的规模(没写过 = `null`) */
  hudLast: () => number | null;
  store: ClientChunkStore;
  stats: () => number;
}

function makeRig(cellsBlock: string = CELLS_BLOCK): Rig {
  ok(MISSING.length === 0, `摘不到 boot.ts 原文(起止锚点失效):${MISSING.join('、')}`);
  const wrapped = `function __rig(${RIG_PARAMS.join(', ')}) {\n`
    + 'let propFocusDirty = false;\n'
    + `${WORLDCELLS_SRC}${STATE_SRC}${MESH_SRC}${INIT_SRC}${NOW_SRC}${APPLY_SRC}`
    + `const summary = () => ({\n${cellsBlock}});\n`
    + 'return { applyTerrainChunks, summary, worldCells, terrainStats };\n}';
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as (...a: unknown[]) => {
    applyTerrainChunks: Rig['apply']; summary: () => { cells: unknown }; worldCells: number; terrainStats: Map<string, unknown>;
  };
  const hudCalls: number[] = [];
  const geom = { getAttribute: () => ({ count: 24 }), getIndex: () => ({ count: 36 }), dispose: (): void => {} };
  /* 不用构造器参数属性(`public x`):tsconfig 开着 `erasableSyntaxOnly`,那种写法会报 TS1294。 */
  class FakeMesh {
    name = '';
    geometry: typeof geom;
    material: unknown;
    constructor(geometry: typeof geom, material: unknown) { this.geometry = geometry; this.material = material; }
  }
  const env: Record<string, unknown> = {
    chunks: buildDesignChunks(), CHUNK_SIZE, WORLD_CELLS: DEMO_WORLD_CELLS,
    THREE: { Mesh: FakeMesh }, scene: { add: (): void => {}, remove: (): void => {} }, mat: {},
    buildChunkGeometry: () => geom, addBuildingMesh: (): void => {}, removeBuildingMesh: (): void => {},
    planTerrainRebuild, planPropApply,
    hud: { setWorld: (c: number): void => { hudCalls.push(c); } },
    propChunks: new Map(), removePropsForChunk: (): void => {}, addPropsForChunk: (): void => {},
    fillGroundZ, zAt: new Map<string, number>(), regroundItemsZ,
    planGroundSprites: (): [] => [], groundList: [], groundSprites: new Map(),
    CAMERA_BOUNDS: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    TERRAIN_SOURCE_DESIGN, TERRAIN_SOURCE_SERVER,
    putBlueprintChunks, bpTable: new Map(),
    console: { warn: (): void => {}, error: (): void => {} },
  };
  const r = factory(...RIG_PARAMS.map((n) => env[n]));
  const store = new ClientChunkStore();
  const apply: Rig['apply'] = (next, dirty) => r.applyTerrainChunks(next, dirty);
  return {
    cells: () => r.summary().cells as number,
    worldCells: r.worldCells,
    apply,
    feed: (bytes) => {
      store.applyWire(bytes);
      const dirty = store.dirty();
      const out = apply(store.chunks(), dirty);
      store.clearDirty();
      return out;
    },
    hudLast: () => (hudCalls.length === 0 ? null : hudCalls[hudCalls.length - 1]!),
    store,
    stats: () => r.terrainStats.size,
  };
}

/** 一整张 512 世界的块(版本 1);`row` = 行优先(cy 外层),`col` = 列优先(cx 外层)。 */
function worldFrames(order: 'row' | 'col'): Uint8Array[] {
  const cells: { cx: number; cy: number; version: number; tiles: Uint32Array }[] = [];
  for (let a = 0; a < MAIN_CHUNKS; a += 1) {
    for (let b = 0; b < MAIN_CHUNKS; b += 1) {
      const cx = order === 'row' ? b : a;
      const cy = order === 'row' ? a : b;
      cells.push({ cx, cy, version: 1, tiles: new Uint32Array(256).fill(FILL) });
    }
  }
  return encodeTerrainFrames(cells);
}

/** 把整张世界逐帧喂进去;返回每帧后的 summary 读数与 HUD 读数。 */
function feedWorld(rig: Rig, order: 'row' | 'col'): { reads: number[]; huds: Array<number | null> } {
  const reads: number[] = [];
  const huds: Array<number | null> = [];
  for (const bytes of worldFrames(order)) {
    rig.feed(bytes);
    reads.push(rig.cells());
    huds.push(rig.hudLast());
  }
  return { reads, huds };
}

const deltaFrame = (keys: ReadonlyArray<readonly [number, number]>, version: number): Uint8Array =>
  encodeTerrainFrame(keys.map(([cx, cy]) => ({ cx, cy, version, tiles: new Uint32Array(256).fill(FILL) })));

/* ───────────────────── 判据 ───────────────────── */

test('FND301-1 ★ 缺陷复现:启动、一块服务器块都没到 ⇒ summary().cells = 设计图规模 192(修前读 demo 的 64)', () => {
  eq(DESIGN_WORLD_CELLS, DESIGN_SIDE, '设计图规模真常量 = 192(独立字面量)');
  eq(DEMO_WORLD_CELLS, 64, 'demo 常量 = 64(这就是修前 cells 读到的数)');
  const rig = makeRig();
  eq(rig.worldCells, DESIGN_SIDE, '真 worldCells 算式(摘自 boot.ts)读设计图块范围 = 192');
  eq(rig.stats(), 144, '真「设计图占位块入表」一句跑完:12×12 = 144 块');
  eq(rig.cells(), DESIGN_SIDE, '启动期 summary().cells 必须是设计图规模(与 HUD 初值 worldCells 同源),不是 demo 的 64');
});

test('FND301-2 空帧回落(一块服务器块都没有):summary().cells 仍是 192,且与 HUD 的回落写入同值', () => {
  const rig = makeRig();
  const r = rig.apply([], []);
  eq(r.fallback, true, '空来源且屏幕还是设计图占位 ⇒ 走回落分支');
  eq(rig.hudLast(), DESIGN_SIDE, '回落分支 HUD 写的是 worldCells = 192');
  eq(rig.cells(), rig.hudLast(), '回落后 summary().cells 与 HUD 同值');
});

test('FND301-3 ★ 收到 512 世界(行优先 8 块/帧共 128 帧):逐帧 summary().cells === HUD 最近写入,终值 512', () => {
  eq(WORLD_SIZE, MAIN_SIDE, '主世界规模真常量 = 512(独立字面量)');
  const rig = makeRig();
  const { reads, huds } = feedWorld(rig, 'row');
  eq(reads.length, 128, '1024 块 / 8 = 128 帧');
  const bad = reads.map((c, i) => (c === huds[i] ? '' : `第 ${i + 1} 帧 summary=${c} HUD=${String(huds[i])}`)).filter((s) => s !== '');
  eq(bad, [], '每一帧 summary().cells 都与 HUD 同值(同一来源)');
  eq(reads[reads.length - 1], MAIN_SIDE, '整张 512 世界到齐后 summary().cells = 512');
  eq(rig.hudLast(), MAIN_SIDE, '整张 512 世界到齐后 HUD = 512');
  eq(rig.stats(), 1024, '1024 块全部在表');
});

test('FND301-4 过渡期读数逐帧钉死:行优先与列优先前 5 帧都是 192、256、384、512、512(口径 = 已落地块的最大边)', () => {
  const want = [192, 256, 384, 512, 512];
  const row = feedWorld(makeRig(), 'row');
  eq(row.reads.slice(0, 5), want, '行优先前 5 帧(第 1 帧 192:设计图占位块还在表里)');
  eq(row.huds.slice(0, 5), want, '行优先前 5 帧 HUD 同读数');
  const col = feedWorld(makeRig(), 'col');
  eq(col.reads.slice(0, 5), want, '列优先前 5 帧(y 方向先到边;只算 cx 或只算 cy 的实现在这里读不对)');
  eq(col.huds.slice(0, 5), want, '列优先前 5 帧 HUD 同读数');
});

test('FND301-5 增量帧只脏几块、重连空帧:summary().cells 不跳变(仍 512)', () => {
  const rig = makeRig();
  feedWorld(rig, 'row');
  eq(rig.cells(), MAIN_SIDE, '前提:整张世界到齐 = 512');
  const a = rig.feed(deltaFrame([[5, 5], [31, 31], [0, 0]], 2));
  eq(a.rebuilt, 3, '增量帧只重建 3 块(真 applyTerrainChunks)');
  eq(rig.cells(), MAIN_SIDE, '3 块增量后 summary().cells 不变');
  eq(rig.hudLast(), MAIN_SIDE, '3 块增量后 HUD 不变');
  const b = rig.feed(deltaFrame([[0, 0]], 3));
  eq(b.rebuilt, 1, '只脏最小角块 (0,0):重建 1 块');
  eq(rig.cells(), MAIN_SIDE, '只重建角块时不许掉回该块自己的边长 16');
  rig.feed(deltaFrame([[20, 3]], 2));
  eq(rig.cells(), MAIN_SIDE, '中间块增量后不变');
  rig.store.reset();
  const r = rig.apply(rig.store.chunks(), rig.store.dirty());
  eq(r.fallback, false, '吃过服务器块之后遇到空来源(重连 reset)⇒ 保持现状、不回落');
  eq(rig.cells(), MAIN_SIDE, '重连空帧后 summary().cells 不跳回设计图规模');
  eq(rig.hudLast(), MAIN_SIDE, '重连空帧后 HUD 同值');
});

test('FND301-6 源码钉:summary 的 cells 不再引用 WORLD_CELLS,且与 HUD 同源;HUD 初值仍是 worldCells', () => {
  eq(count(bootSrc, SUM_A), 1, '`summary: () => ({` 在 boot.ts 里只出现一次');
  const code = strip(CELLS_BLOCK).trim();
  ok(!/WORLD_CELLS/.test(code), `summary 的 cells 行不许再读 demo 常量,现为:${code}`);
  eq(code, 'cells: terrainFromServer ? terrainCellsNow() : worldCells,',
    'cells 逐分支镜像 HUD 的写入:服务器块已落地读 terrainCellsNow(),否则读 worldCells');
  eq(count(bootSrc, 'const hud = makeHud(container, { cells: worldCells, chunks: chunks.length });'), 1,
    'HUD 初值取 worldCells(启动期 summary 与它同值的前提)');
  eq(count(bootSrc, 'hud.setWorld(terrainCellsNow(), meshes.size, TERRAIN_SOURCE_SERVER);'), 1,
    'HUD 在服务器块落地后读 terrainCellsNow()(summary 要镜像的那一处)');
  eq(count(bootSrc, 'hud.setWorld(worldCells, meshes.size, TERRAIN_SOURCE_DESIGN);'), 1,
    'HUD 在回落时读 worldCells(summary 要镜像的另一处)');
});

test('FND301-7 声明顺序的事实钉(无 TDZ):worldCells、terrainFromServer、terrainCellsNow 都声明在 summary 之前', () => {
  const iW = bootSrc.indexOf('  const worldCells = chunks.length === 0');
  const iT = bootSrc.indexOf('  let terrainFromServer = false;');
  const iN = bootSrc.indexOf('  const terrainCellsNow = (): number => {');
  const iS = bootSrc.indexOf(SUM_A);
  ok(iW >= 0 && iT >= 0 && iN >= 0 && iS >= 0, `锚点缺失:worldCells=${iW} terrainFromServer=${iT} terrainCellsNow=${iN} summary=${iS}`);
  ok(iW < iT && iT < iN && iN < iS,
    `声明顺序必须是 worldCells(${iW}) < terrainFromServer(${iT}) < terrainCellsNow(${iN}) < summary(${iS})`);
});

test('FND301-8 负对照:把 cells 换回修前形态 `cells: WORLD_CELLS,` ⇒ 同一夹具读 64,既不是 192 也不是 HUD 的 512(夹具对缺陷有牙)', () => {
  const rig = makeRig('      cells: WORLD_CELLS,\n');
  eq(rig.cells(), 64, '修前形态启动期读 64');
  ok(rig.cells() !== DESIGN_SIDE, '修前形态与设计图规模 192 不符');
  const { reads, huds } = feedWorld(rig, 'row');
  eq(reads[reads.length - 1], 64, '修前形态整张 512 世界到齐后仍读 64');
  eq(huds[huds.length - 1], MAIN_SIDE, '同时 HUD 读 512 ⇒ 标签与实际不符');
});

report('WS-FND-301');

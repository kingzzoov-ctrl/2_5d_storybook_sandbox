/**
 * WS-FND-305(c) · `applyTerrainChunks` 改写 `CAMERA_BOUNDS` + 拖动夹界读它 的行为判据(给 WS-FND-293 的 FND293-6 / 7 与 WS-FND-290 的 FND290-8 补牙)
 *
 * ## 为什么要补
 * FND293-6 / 7 与 FND290-8 钉的是 `onPointerMove` / `pan` 初值的文本,外加一条
 * `BOOT.includes('CAMERA_BOUNDS.maxX = cells; CAMERA_BOUNDS.maxY = cells;')`。
 * 把这句改写挪进 `if (false) { … }` / 永不满足的分支(文本一字不变),或写成只改 maxX 不改 maxY,文本钉仍绿,
 * 而「服务端块落地后夹界不跟着变」「x 与 y 夹界不同口」已经回来了(code-review「判据缺牙清单」· FND293-6 / 7 与 FND290-8)。
 * 现有 FND293-5 的夹具是**自己**手写 `CAMERA_BOUNDS.maxX = 512` 去驱动夹界(见该文件第 346 行),并没有跑真 `applyTerrainChunks`。
 *
 * ## 做法(与 WS-FND-299 / 301 / 305(a)(b) 同一写法:摘真源码 + `typescript.transpileModule` 去类型 + `new Function` 执行)
 * 从 `boot.ts` 摘**真的**三段:
 *   - `terrainCellsNow`            `terrainStats` 里已建块的最大边(HUD 与夹界共同的真值);
 *   - `applyTerrainChunks`         整个函数(含改写 `CAMERA_BOUNDS` 的那一句);
 *   - `onPointerMove` 里的夹界三行  `const clamped = clampPanToWorld(pan.x, pan.y, CAMERA_BOUNDS.maxX); pan.x = …; pan.y = …;`。
 * 块字节走真 `encodeTerrainFrames`(每帧 ≤ `TERRAIN_CHUNKS_PER_FRAME` 块)→ 真 `ClientChunkStore` → 真 `planTerrainRebuild` / `planPropApply`;
 * 地面高度表 / 蓝图块表 / 立牌 / HUD 换成空桩(与本判据无关)。`addTerrainMesh` / `removeTerrainMesh` 换成只维护 `terrainStats` 的桩
 * (boot.ts 里这两个函数对 `terrainStats` 的写法由 FND305-10 钉住为同形)。启动态与 boot.ts 一致:设计图 144 个占位块已建、
 * `CAMERA_BOUNDS.maxX = worldCells = 192`。
 *
 * ★ 独立真值:`ref` 由**判据自己**按送进去的块坐标累计 `max(cx + 1, cy + 1) × 16`(边长 16 手写,不借 `CHUNK_SIZE`),不读 `terrainCellsNow`。
 *
 * ## 判据
 *  FND305-10 夹具自检:三段真源码都摘得到(锚点各恰好 1 处);桩与 boot.ts 的 `terrainStats` 写法同形;启动态 terrainCellsNow = 192、maxX = 192;
 *            空仓(回落)⇒ 不改写 `CAMERA_BOUNDS`;
 *  FND305-11 192→512「壳序」(先设计图那 12×12 块,再一圈一圈外扩)逐帧:`CAMERA_BOUNDS.maxX` 与 `maxY` 都等于 `terrainCellsNow()` 也等于独立真值,
 *            终值 512、单调不降、恰好 21 个不同取值(192, 208, … , 512);
 *  FND305-12 逐帧夹界:真夹界三行在 pan = ±1e6 时上限恰为 `maxX + 8`、下限 −8(x、y 同口径);与真 `clampPanToWorld(x, y, maxX)` 逐点相同;
 *  FND305-13 「围绕玩家」序(玩家在块 (25,25),块按到玩家的切比雪夫距离下发,G22 的场景):同样的逐帧等式与夹界上限;读数见 `FND305_TRACE=1`
 *            (本条只断言等式,**不判**「块没到齐时夹界偏紧」好坏,那是 G22 遗留,量化读数贴在 findings);
 *  FND305-14 增量里「没有新字节」的帧(脏 key 为空)与「首帧前的空仓」都不让 `CAMERA_BOUNDS` 倒退;已吃过服务器块之后再遇空仓,保持现状。
 *  FND305-19 非方形:只有一条纵向 / 横向长条落地(设计图占位仍在)时,terrainCellsNow 与夹界取两个方向的较大者(只看 cx 或只看 cy 都会错)。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import { encodeTerrainFrames, TERRAIN_CHUNKS_PER_FRAME } from '../shared/net/terrain.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { buildDesignChunks, DESIGN_WORLD_CELLS } from '../client/src/stage/design_world.ts';
import { CHUNK_SIZE, type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import { clampPanToWorld } from '../client/src/stage/iso_camera.ts';
import {
  planPropApply, planTerrainRebuild, TERRAIN_SOURCE_DESIGN, TERRAIN_SOURCE_SERVER,
} from '../client/src/three/boot.ts';

const BOOT = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 摘 boot.ts 真源码(惰性:锚点失效时在判据里变红,不让整套件加载崩) ───────────────────── */

/** 摘 [start, end) 或 [start, end] 的原文;起点锚点必须恰好 1 处,终点锚点必须在起点之后 */
function cut(label: string, start: string, end: string, includeEnd: boolean): string {
  eq(count(BOOT, start), 1, `boot.ts 里「${label}」起点锚点必须恰好 1 处:${JSON.stringify(start)}`);
  const a = BOOT.indexOf(start);
  const b = BOOT.indexOf(end, a + start.length);
  ok(b > a, `boot.ts 里「${label}」终点锚点必须在起点之后:${JSON.stringify(end)}`);
  return BOOT.slice(a, includeEnd ? b + end.length : b);
}

interface Segs { cells: string; apply: string; clamp: string }
let segCache: Segs | null = null;
function segs(): Segs {
  if (segCache !== null) return segCache;
  const cells = cut('terrainCellsNow', '  const terrainCellsNow = (): number => {\n', '\n  };', true);
  const apply = cut('applyTerrainChunks', '  const applyTerrainChunks = (',
    '    return { rebuilt: plan.rebuild.length, total: meshes.size, full: plan.full, fallback: false };\n  };', true);
  const clamp = cut('onPointerMove 夹界三行', '    const clamped = clampPanToWorld(pan.x, pan.y, CAMERA_BOUNDS.maxX);\n', '    pan.y = clamped.y;\n', true);
  segCache = { cells, apply, clamp };
  return segCache;
}

/* ───────────────────── 夹具:真源码 + 真块仓库 / 真计划函数 + 空桩 ───────────────────── */

type Pt = { x: number; y: number };
interface Bounds { minX: number; minY: number; maxX: number; maxY: number }
interface ApplyResult { rebuilt: number; full: boolean; fallback: boolean }
interface Raw {
  apply: (next: readonly ChunkInput[], dirty: readonly string[]) => ApplyResult;
  cellsNow: () => number;
  clampAt: (x: number, y: number) => Pt;
}
interface Rig extends Raw { readonly bounds: Bounds; readonly store: ClientChunkStore; readonly stats: Map<string, { cx: number; cy: number }> }

const PARAMS = [
  'planTerrainRebuild', 'planPropApply', 'hud', 'meshes', 'propChunks', 'removePropsForChunk', 'addPropsForChunk',
  'fillGroundZ', 'zAt', 'regroundItemsZ', 'planGroundSprites', 'groundList', 'groundSprites',
  'removeTerrainMesh', 'addTerrainMesh', 'CAMERA_BOUNDS', 'worldCells',
  'TERRAIN_SOURCE_DESIGN', 'TERRAIN_SOURCE_SERVER', 'putBlueprintChunks', 'bpTable', 'console',
  'CHUNK_SIZE', 'terrainStats', 'clampPanToWorld',
] as const;

function makeRig(): Rig {
  const s = segs();
  const wrapped = [
    `function __rig(${PARAMS.join(', ')}) {`,
    'let terrainApplyCalls = 0; let terrainFromServer = false; let designFallbackWarned = false;',
    'let propFocusDirty = false; let terrainRebuiltChunks = 0;',
    s.cells,
    s.apply,
    'const pan = { x: 0, y: 0 };',
    'const clampAt = (x, y) => {',
    'pan.x = x; pan.y = y;',
    s.clamp,
    'return { x: pan.x, y: pan.y };',
    '};',
    'return { apply: applyTerrainChunks, cellsNow: terrainCellsNow, clampAt };',
    '}',
  ].join('\n');
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as (...a: unknown[]) => Raw;

  /* `addTerrainMesh` / `removeTerrainMesh` 的桩只维护 `terrainStats` 与 `meshes`(与 boot.ts 同形,见 FND305-10) */
  const meshes = new Map<string, object>();
  const terrainStats = new Map<string, { cx: number; cy: number; verts: number; faces: number }>();
  const addTerrainMesh = (chunk: ChunkInput): void => {
    meshes.set(chunk.key, {});
    terrainStats.set(chunk.key, { cx: chunk.cx, cy: chunk.cy, verts: 0, faces: 0 });
  };
  const removeTerrainMesh = (key: string): boolean => {
    if (!meshes.has(key)) return false;
    meshes.delete(key);
    terrainStats.delete(key);
    return true;
  };
  /* 启动态:设计图占位块已建(boot.ts 启动时对 `chunks` 逐块 addTerrainMesh) */
  for (const c of buildDesignChunks()) addTerrainMesh(c);

  const bounds: Bounds = { minX: 0, minY: 0, maxX: DESIGN_WORLD_CELLS, maxY: DESIGN_WORLD_CELLS };
  const env: Record<(typeof PARAMS)[number], unknown> = {
    planTerrainRebuild, planPropApply,
    hud: { setWorld: (): void => {} },
    meshes, propChunks: new Map(),
    removePropsForChunk: (): void => {}, addPropsForChunk: (): void => {},
    fillGroundZ: (): void => {}, zAt: new Map(), regroundItemsZ: (): [] => [],
    planGroundSprites: (): [] => [], groundList: [], groundSprites: new Map(),
    removeTerrainMesh, addTerrainMesh,
    CAMERA_BOUNDS: bounds, worldCells: DESIGN_WORLD_CELLS,
    TERRAIN_SOURCE_DESIGN, TERRAIN_SOURCE_SERVER,
    putBlueprintChunks: (): void => {}, bpTable: new Map(),
    console: { warn: (): void => {}, error: (): void => {} },
    CHUNK_SIZE, terrainStats, clampPanToWorld,
  };
  const raw = factory(...PARAMS.map((n) => env[n]));
  return { ...raw, bounds, store: new ClientChunkStore(), stats: terrainStats };
}

/* ───────────────────── 块序列:192 → 512(32 × 32 块) ───────────────────── */

const GRID = 32;
/** 独立真值的块边长:手写 16,不借 `CHUNK_SIZE`(FND305-10 另钉 `CHUNK_SIZE === 16`) */
const SIDE = 16;
const WORLD_EDGE = GRID * SIDE;
const TILES = new Uint32Array(256).fill(packTile({ elev: 1, base: 1, floor: 0, wire: 0, obj: 0, meta: 0 }));

interface Reading {
  frame: number; stored: number; cellsNow: number; maxX: number; maxY: number; ref: number;
  /** 拖到 (+1e6, +1e6) 时 pan 的落点(x / y) */
  hiX: number; hiY: number;
  /** 拖到 (−1e6, −1e6) 时 pan 的落点 */
  loX: number;
}

function coordsBy(order: (cx: number, cy: number) => number[]): { cx: number; cy: number }[] {
  const coords: { cx: number; cy: number }[] = [];
  for (let cy = 0; cy < GRID; cy += 1) for (let cx = 0; cx < GRID; cx += 1) coords.push({ cx, cy });
  const keyOf = new Map(coords.map((c) => [c, order(c.cx, c.cy)] as const));
  coords.sort((a, b) => {
    const ka = keyOf.get(a)!;
    const kb = keyOf.get(b)!;
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i]! - kb[i]!;
    return 0;
  });
  return coords;
}

/** 按给定顺序一帧一帧喂真块仓库 → 真 applyTerrainChunks,每帧读一次夹界相关读数 */
function walk(coords: { cx: number; cy: number }[]): { rig: Rig; readings: Reading[] } {
  const rig = makeRig();
  const frames = encodeTerrainFrames(coords.map((c) => ({ cx: c.cx, cy: c.cy, version: 1, tiles: TILES })));
  const readings: Reading[] = [];
  let ref = DESIGN_WORLD_CELLS;
  for (let f = 0; f < frames.length; f += 1) {
    rig.store.applyWire(frames[f]!);
    for (const c of coords.slice(f * TERRAIN_CHUNKS_PER_FRAME, (f + 1) * TERRAIN_CHUNKS_PER_FRAME)) {
      ref = Math.max(ref, (c.cx + 1) * SIDE, (c.cy + 1) * SIDE);
    }
    const chunks = rig.store.chunks();
    rig.apply(chunks, rig.store.dirty());
    rig.store.clearDirty();
    const hi = rig.clampAt(1e6, 1e6);
    const lo = rig.clampAt(-1e6, -1e6);
    readings.push({
      frame: f + 1, stored: chunks.length, cellsNow: rig.cellsNow(), maxX: rig.bounds.maxX, maxY: rig.bounds.maxY,
      ref, hiX: hi.x, hiY: hi.y, loX: lo.x,
    });
  }
  return { rig, readings };
}

const memo = new Map<string, { rig: Rig; readings: Reading[] }>();
/** 壳序:先 12×12 设计图那一块,再一圈一圈外扩(圈 k = max(cx, cy) = k) */
function shellWalk(): { rig: Rig; readings: Reading[] } {
  if (!memo.has('shell')) memo.set('shell', walk(coordsBy((cx, cy) => [Math.max(cx, cy), cy, cx])));
  return memo.get('shell')!;
}
/** 围绕玩家:玩家在块 (25, 25),块按到玩家的切比雪夫距离下发(服务端「块是围绕玩家下发的」) */
const PLAYER_CHUNK = { cx: 25, cy: 25 };
function playerWalk(): { rig: Rig; readings: Reading[] } {
  if (!memo.has('player')) {
    memo.set('player', walk(coordsBy((cx, cy) => [Math.max(Math.abs(cx - PLAYER_CHUNK.cx), Math.abs(cy - PLAYER_CHUNK.cy)), cy, cx])));
  }
  return memo.get('player')!;
}

/** `FND305_TRACE=1` 时打印读数表(只给 findings 取数用,不参与判据):取值变化的帧 + 首帧 + 末帧 */
function trace(name: string, readings: Reading[]): void {
  if (process.env.FND305_TRACE !== '1') return;
  console.log(`# ${name}:帧 | 已落块 | terrainCellsNow | CAMERA_BOUNDS.maxX/maxY | 独立真值 | 夹界上限 | 离真实世界上限(${WORLD_EDGE}+8)还差`);
  let last = -1;
  for (const r of readings) {
    if (r.frame !== 1 && r.frame !== readings.length && r.maxX === last) continue;
    last = r.maxX;
    console.log(`  ${String(r.frame).padStart(3)} | ${String(r.stored).padStart(4)} | ${r.cellsNow} | ${r.maxX}/${r.maxY} | ${r.ref} | ${r.hiX} | ${WORLD_EDGE + 8 - r.hiX}`);
  }
}

/* ───────────────────── 判据 ───────────────────── */

test('FND305-10 夹具自检:三段真源码都摘得到;桩与 boot.ts 的 terrainStats 写法同形;启动态 192;空仓(回落)不改写 CAMERA_BOUNDS', () => {
  const s = segs();
  for (const [k, v] of Object.entries(s)) ok(v.length > 30, `摘出的「${k}」段不应为空`);
  eq(CHUNK_SIZE, SIDE, '独立真值手写的块边长 16 与真 CHUNK_SIZE 相同(否则独立真值失去意义)');
  eq(count(BOOT, 'terrainStats.set(chunk.key, { cx: chunk.cx, cy: chunk.cy, verts, faces });'), 1,
    'boot.ts 的 addTerrainMesh 对 terrainStats 的写法必须与夹具的桩同形(恰好 1 处)');
  eq(count(BOOT, 'terrainStats.delete(key);'), 1, 'boot.ts 的 removeTerrainMesh 对 terrainStats 的写法必须与夹具的桩同形(恰好 1 处)');
  eq(DESIGN_WORLD_CELLS, 192, '设计图边长 192');
  const rig = makeRig();
  eq(rig.stats.size, 144, '启动态:设计图 12×12 = 144 个占位块已建');
  eq(rig.cellsNow(), 192, '启动态:terrainCellsNow() = 192(真源码按 terrainStats 算)');
  eq(rig.bounds.maxX, 192, '启动态:CAMERA_BOUNDS.maxX = worldCells = 192');
  const r = rig.apply(rig.store.chunks(), rig.store.dirty());
  eq(r.fallback, true, '空仓 ⇒ 回落(真 planTerrainRebuild)');
  eq(rig.bounds.maxX, 192, '回落时 CAMERA_BOUNDS.maxX 不被改写');
  eq(rig.bounds.maxY, 192, '回落时 CAMERA_BOUNDS.maxY 不被改写');
  eq(rig.clampAt(1e6, 1e6).x, 200, '夹界三行真源码在启动态:上限 = 192 + 8');
});

test('FND305-11 192→512 壳序逐帧:CAMERA_BOUNDS.maxX 与 maxY 都等于 terrainCellsNow() 也等于独立真值;终值 512、单调不降、恰好 21 个不同取值', () => {
  const { readings } = shellWalk();
  trace('壳序 192→512', readings);
  eq(readings.length, (GRID * GRID) / TERRAIN_CHUNKS_PER_FRAME, '1024 块 / 每帧 8 块 = 128 帧');
  for (const r of readings) {
    eq(r.maxX, r.cellsNow, `帧 ${r.frame}:CAMERA_BOUNDS.maxX 必须等于 terrainCellsNow()(applyTerrainChunks 必须每帧改写夹界)`);
    eq(r.maxY, r.cellsNow, `帧 ${r.frame}:CAMERA_BOUNDS.maxY 必须等于 terrainCellsNow()(x、y 同口径)`);
    eq(r.cellsNow, r.ref, `帧 ${r.frame}:terrainCellsNow() 必须等于判据自己按块坐标累计的独立真值`);
  }
  eq(readings[0]!.maxX, 192, '前 18 帧都在设计图 12×12 块里 ⇒ 夹界仍是 192');
  eq(readings[readings.length - 1]!.maxX, 512, '全部落地后夹界 = 512(主世界真实边长)');
  let mono = true;
  for (let i = 1; i < readings.length; i += 1) if (readings[i]!.maxX < readings[i - 1]!.maxX) mono = false;
  eq(mono, true, '外扩序列下夹界单调不降');
  eq(new Set(readings.map((r) => r.maxX)).size, 21, '取值恰为 192, 208, … , 512 共 21 个(每圈外扩都被改写进夹界,不是只在首帧改一次)');
});

test('FND305-12 壳序逐帧夹界:真夹界三行在 pan = ±1e6 时上限恰为 maxX + 8、下限 −8(x、y 同口径),与真 clampPanToWorld 逐点相同', () => {
  const { rig, readings } = shellWalk();
  for (const r of readings) {
    eq(r.hiX, r.maxX + 8, `帧 ${r.frame}:拖动夹界上限 = CAMERA_BOUNDS.maxX + 8`);
    eq(r.hiY, r.hiX, `帧 ${r.frame}:y 与 x 同一上限`);
    eq(r.loX, -8, `帧 ${r.frame}:下限 −8`);
  }
  /* 终态逐点对拍真 clampPanToWorld(含界内点原样、一端越界、两端越界) */
  const maxX = rig.bounds.maxX;
  eq(maxX, 512, '终态 maxX = 512');
  for (const [x, y] of [[96, 96], [300, 300], [505, 505], [-20, 600], [maxX + 3, 5], [-8, 520], [1e6, -1e6]] as const) {
    const got = rig.clampAt(x, y);
    const want = clampPanToWorld(x, y, maxX);
    eq(`${got.x},${got.y}`, `${want.x},${want.y}`, `(${x},${y}) 夹界三行真源码与真 clampPanToWorld(x, y, maxX) 一致`);
  }
  eq(rig.clampAt(505, 505).x, 505, '终态下 505 在 [−8, 520] 内,原样保留(夹界上限必须已随块落地放宽到 520)');
});

test('FND305-13 围绕玩家序(G22 场景:玩家在块 (25,25),块按到玩家的切比雪夫距离下发):逐帧等式与夹界上限同样成立;读数见 FND305_TRACE=1', () => {
  const { readings } = playerWalk();
  trace(`围绕玩家 (${PLAYER_CHUNK.cx},${PLAYER_CHUNK.cy})`, readings);
  eq(readings.length, (GRID * GRID) / TERRAIN_CHUNKS_PER_FRAME, '同样 128 帧');
  for (const r of readings) {
    eq(r.maxX, r.cellsNow, `帧 ${r.frame}:maxX = terrainCellsNow()`);
    eq(r.maxY, r.cellsNow, `帧 ${r.frame}:maxY = terrainCellsNow()`);
    eq(r.cellsNow, r.ref, `帧 ${r.frame}:terrainCellsNow() = 独立真值`);
    eq(r.hiX, r.maxX + 8, `帧 ${r.frame}:夹界上限 = maxX + 8`);
    eq(r.hiY, r.hiX, `帧 ${r.frame}:y 与 x 同一上限`);
  }
  eq(readings[0]!.maxX, 432, '首帧:玩家周围 8 块里最靠外的是块 (26,24) ⇒ (26 + 1) × 16 = 432(此刻夹界上限 440,小于真实世界 520;这是 G22 的读数,不判好坏)');
  eq(readings[readings.length - 1]!.maxX, 512, '全部落地后 512');
});

test('FND305-14 没有新字节的帧(脏 key 为空)不让夹界倒退;已吃过服务器块之后再遇空仓保持现状', () => {
  const rig = makeRig();
  const coords = coordsBy((cx, cy) => [Math.max(cx, cy), cy, cx]).slice(0, 8 * 30);
  const frames = encodeTerrainFrames(coords.map((c) => ({ cx: c.cx, cy: c.cy, version: 1, tiles: TILES })));
  for (const f of frames) {
    rig.store.applyWire(f);
    rig.apply(rig.store.chunks(), rig.store.dirty());
    rig.store.clearDirty();
  }
  /* 前 240 块 = 壳序前 15 圈中的一部分:最大圈号 = 该序列最后一块的 max(cx, cy) */
  const last = coords[coords.length - 1]!;
  const want = (Math.max(last.cx, last.cy) + 1) * SIDE;
  eq(rig.bounds.maxX, want, '喂完 30 帧:夹界 = 已落块的真实最大边');
  const again = rig.apply(rig.store.chunks(), rig.store.dirty());
  eq(again.rebuilt, 0, '没有新字节:一块都不重建');
  eq(rig.bounds.maxX, want, '没有新字节的帧:夹界保持(不倒退、不清零)');
  eq(rig.bounds.maxY, want, '没有新字节的帧:maxY 同样保持');
  const empty = rig.apply(new ClientChunkStore().chunks(), []);
  eq(empty.fallback, false, '已吃过服务器块之后再遇空仓:不回落(保持现状)');
  eq(rig.bounds.maxX, want, '空仓:夹界保持现状');
  eq(rig.clampAt(1e6, 1e6).x, want + 8, '空仓之后夹界上限仍是 maxX + 8');
});

test('FND305-19 非方形世界:只有一条纵向 (0,20) / 横向 (20,0) 长条落地(设计图占位仍在)时,terrainCellsNow、maxX、maxY、夹界上限都取两个方向的较大者', () => {
  for (const [name, cx, cy] of [['纵向长条 (0,20)', 0, 20], ['横向长条 (20,0)', 20, 0]] as const) {
    const rig = makeRig();
    rig.store.applyWire(encodeTerrainFrames([{ cx, cy, version: 1, tiles: TILES }])[0]!);
    rig.apply(rig.store.chunks(), rig.store.dirty());
    rig.store.clearDirty();
    /* 独立真值:设计图占位 192 与长条 (max(cx, cy) + 1) × 16 取大(边长手写,不借 terrainCellsNow) */
    const want = Math.max(DESIGN_WORLD_CELLS, (Math.max(cx, cy) + 1) * SIDE);
    eq(want, 336, `${name}:独立真值 = max(192, 21 × 16) = 336`);
    eq(rig.cellsNow(), want, `${name}:terrainCellsNow() 取 cx / cy 两个方向的较大者(只看 cx 或只看 cy ⇒ 192)`);
    eq(rig.bounds.maxX, want, `${name}:CAMERA_BOUNDS.maxX 跟到 336`);
    eq(rig.bounds.maxY, want, `${name}:CAMERA_BOUNDS.maxY 跟到 336`);
    eq(rig.clampAt(1e6, 1e6).x, want + 8, `${name}:夹界上限 = 336 + 8`);
  }
});

report('WS-FND-305-camera-bounds');

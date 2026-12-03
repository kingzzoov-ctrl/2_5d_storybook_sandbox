/**
 * WS-FND-293 · 单指拖动视角的夹界(`boot.ts#onPointerMove`)还在用已废弃 demo 世界的 64 格
 *
 * ## 缺陷(复核读数见 `/root/review/.tools/dragclamp_findings.md`,本套件独立复核并把它钉成判据)
 * 修前 `onPointerMove` 末尾(逐字):
 *   pan.x = Math.max(-8, Math.min(WORLD_CELLS + 8, pan.x));   // y 同
 * `WORLD_CELLS` 来自 `stage/demo_world.ts`(`WORLD_CHUNKS` 4 × `CHUNK_SIZE` 16 = 64 格)⇒ 夹到 [−8, 72];
 * 而客户端实际渲染的是设计图(192 格)或服务端下发的主世界(512 格)。
 * 相机跟随写 `pan` 时不走这条夹界 ⇒ 玩家站在 x 或 y > 72 的地方时,**第一次拖 1 像素** `pan` 被夹回 72,
 * 镜头瞬间跳到世界一角:站 (150,150) 跳 ≈110 格、站设计图中点(真实出生点)(96,96) 跳 ≈33.9 格(屏幕上 311~1518 px)。
 * 设计图世界里出生点就是 96 > 72 ⇒ 任何一次拖动都触发。
 *
 * ## 修法
 * 夹界抽成 `stage/iso_camera.ts#clampPanToWorld(x, y, worldCells)`(保留 ±8 边距),
 * `boot.ts` 拖动调用它,边长取 `CAMERA_BOUNDS.maxX` —— 那是「客户端当前真实渲染的世界边长」:
 * 启动时按设计图块范围建(192),`applyTerrainChunks` 每次服务端块落地后按已建块的真实范围改写(主世界 512)。
 * `pan` 的初值同为 demo 遗留(`WORLD_CELLS / 2` = 32,而相机初值 `isoCam.focus` 是设计图中点 96)⇒ 改成 `worldCells / 2`。
 *
 * ## 判据(接口红 + 行为红 + 源码钉)
 *  FND293-1 复现:站 (150,150) / 设计图中点 (96,96),zoom {1, 1.5},拖 1~3 px,`pan` 变化量 = `screenDeltaToPanDelta` 的结果(不被夹回),
 *           且玩家站的格在屏幕上的位移 = 手指位移(真 three 相机);
 *  FND293-2 世界内任意点附近拖动都不被夹:设计图 192 与主世界 512 两种边长,内部随机点 + 四角 / 四边 1 px 拖动;
 *  FND293-3 clamp 没被删:世界边界外 ±8 边距处仍被夹住(两种边长 × 四个方向 + 对角),边距恰为 8;
 *  FND293-4 接口红因:`iso_camera.ts` 导出纯函数 `clampPanToWorld`,表驱动(x、y 取不对称值,抓「x 与 y 用错边界」);
 *  FND293-5 边长取实时值:`CAMERA_BOUNDS` 在会话中从 192 改到 512(服务端块落地),同一台相机的夹界跟着变;
 *  FND293-6 源码钉:`onPointerMove` 不再引用 demo 世界的 `WORLD_CELLS`、不再有内联夹界、调用形状固定、import 来自 `iso_camera.ts`;
 *  FND293-7 源码钉:`pan` 初值不再是 demo 的 `WORLD_CELLS / 2`。
 *
 * 夹具与 WS-FND-290 同一写法:从 `boot.ts` 摘**真的** `cameraAtFocus` / `syncCamera` / `onPointerMove` 原文,
 * `typescript.transpileModule` 去类型后配真 `createCamera` / `buildOrthographicCamera` / 真 three 相机执行。
 * 视口 390×844;固定种子 `mulberry32(293)`。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 243 / 281 / 288 / 290 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import * as ISO from '../client/src/stage/iso_camera.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import { WORLD_CELLS } from '../client/src/stage/demo_world.ts';
import { DESIGN_WORLD_CELLS } from '../client/src/stage/design_world.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 夹具:真相机与摘取 ───────────────────── */

const W = 390;
const H = 844;
const FZ = 0.75;
/** 拖动起点(屏幕像素,只用来给 `drag` 赋初值;换算只看差) */
const START_X = 200;
const START_Y = 300;
/** 两种真实世界边长:设计图(与 `DESIGN_WORLD_CELLS` 同值)与服务端主世界(`shared/world/overworld.ts#WORLD_SIZE`) */
const DESIGN = 192;
const OVERWORLD = 512;
const WORLDS = [DESIGN, OVERWORLD] as const;
/** 夹界边距(格):修前就是 ±8,本轮保留 */
const MARGIN = 8;

const BOOT = src('client/src/three/boot.ts');

const ATFOCUS_START = 'function cameraAtFocus(): IsoCamera {';
const SYNC_START = 'function syncCamera(): void {';
const FN_END = '\n  }\n';
const MOVE_START = 'const onPointerMove = (e: PointerEvent): void => {';
const ARROW_END = '\n  };\n';

function cameraFnSources(): string {
  eq(count(BOOT, ATFOCUS_START), 1, `boot.ts 里 ${ATFOCUS_START} 必须恰好一处`);
  eq(count(BOOT, SYNC_START), 1, `boot.ts 里 ${SYNC_START} 必须恰好一处`);
  const a = BOOT.indexOf(ATFOCUS_START);
  const atFocusEnd = BOOT.indexOf(FN_END, a);
  const s = BOOT.indexOf(SYNC_START);
  const syncEnd = BOOT.indexOf(FN_END, s);
  ok(a >= 0 && atFocusEnd > a && s > atFocusEnd && syncEnd > s, '摘取区间不自洽:cameraAtFocus 必须在 syncCamera 之前且各自闭合');
  return BOOT.slice(a, syncEnd + FN_END.length);
}

/** 摘出 `onPointerMove` 整个箭头函数(含内部注释)的原文;锚点必须恰好一处 */
function onPointerMoveSource(): string {
  eq(count(BOOT, MOVE_START), 1, `boot.ts 里 ${MOVE_START} 必须恰好一处`);
  const m = BOOT.indexOf(MOVE_START);
  const end = BOOT.indexOf(ARROW_END, m);
  ok(end > m, 'onPointerMove 摘取区间不闭合');
  return BOOT.slice(m, end + ARROW_END.length);
}

interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

type MoveRigFactory = (
  createCameraFn: unknown,
  buildOrthographicCameraFn: unknown,
  screenDeltaToPanDeltaFn: unknown,
  clampPanToWorldFn: unknown,
  pan: { x: number; y: number },
  cameraFocusZ: number,
  isoCam: unknown,
  camera: unknown,
  win: { innerWidth: number; innerHeight: number },
  demoWorldCells: number,
  worldCells: number,
  designWorldCells: number,
  cameraBounds: Bounds,
  onUiPointerMove: (e: unknown) => void,
  startDrag: { x: number; y: number } | null,
) => {
  onPointerMove: (e: { clientX: number; clientY: number }) => void;
  syncCamera: () => void;
};

let rigFactory: MoveRigFactory | null = null;
function compileRig(): MoveRigFactory {
  if (rigFactory !== null) return rigFactory;
  /* 参数名与 boot.ts 闭包里的自由变量同名(含 demo 的 `WORLD_CELLS`、启动时的 `worldCells` 常量、`DESIGN_WORLD_CELLS`、
     可变的 `CAMERA_BOUNDS`):改坏验证把夹界的边长换成任何一个别的来源时,是「读数不对」而不是「ReferenceError」。
     `drag` 是闭包里的 let,这里在包装函数里声明 */
  const wrapped =
    'function __rig(createCamera: any, buildOrthographicCamera: any, screenDeltaToPanDelta: any, clampPanToWorld: any, pan: any, cameraFocusZ: any, isoCam: any, camera: any, window: any, WORLD_CELLS: any, worldCells: any, DESIGN_WORLD_CELLS: any, CAMERA_BOUNDS: any, onUiPointerMove: any, startDrag: any) {\n' +
    'let drag: any = startDrag;\n' +
    `${cameraFnSources()}\n${onPointerMoveSource()}\n` +
    'return { onPointerMove, syncCamera };\n}';
  const js = ts.transpileModule(wrapped, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  rigFactory = new Function(`${js}\nreturn __rig;`)() as MoveRigFactory;
  return rigFactory;
}

const boundsOf = (cells: number): Bounds => ({ minX: 0, minY: 0, maxX: cells, maxY: cells });

interface DragRig {
  pan: { x: number; y: number };
  camera: any;
  /** 与 boot.ts 里的 `CAMERA_BOUNDS` 同一个可变对象:服务端块落地后 `applyTerrainChunks` 会改写它 */
  bounds: Bounds;
  /** 手指移到屏幕绝对位置 (x, y):真的走一遍 boot.ts 的 onPointerMove,并刷新相机矩阵 */
  moveTo: (x: number, y: number) => void;
}

function makeDragRig(zoom: number, panX: number, panY: number, worldCells: number): DragRig {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1024, 4096);
  const pan = { x: panX, y: panY };
  const isoCam = ISO.createCamera(W, H);
  isoCam.zoom = zoom;
  const bounds = boundsOf(worldCells);
  const fns = compileRig()(
    ISO.createCamera,
    buildOrthographicCamera,
    ISO.screenDeltaToPanDelta,
    (ISO as any).clampPanToWorld,
    pan,
    FZ,
    isoCam,
    camera,
    { innerWidth: W, innerHeight: H },
    WORLD_CELLS,
    DESIGN,
    DESIGN_WORLD_CELLS,
    bounds,
    () => {},
    { x: START_X, y: START_Y },
  );
  fns.syncCamera();
  camera.updateMatrixWorld(true);
  return {
    pan,
    camera,
    bounds,
    moveTo: (x, y) => {
      fns.onPointerMove({ clientX: x, clientY: y });
      camera.updateMatrixWorld(true);
    },
  };
}

/** 世界点 → 视口像素(真 three 相机 `project`) */
function screenOf(camera: any, gx: number, gy: number, gz: number): { x: number; y: number } {
  const v = new THREE.Vector3(gx, gy, gz).project(camera);
  return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
}

/** 一次拖动:返回 pan 的实际变化、期望变化(`screenDeltaToPanDelta`)、站位格与高处点的屏幕位移 */
function dragOnce(zoom: number, px: number, py: number, worldCells: number, fx: number, fy: number) {
  const r = makeDragRig(zoom, px, py, worldCells);
  const isoScale = ISO.createCamera(W, H).scale;
  const want = ISO.screenDeltaToPanDelta(fx, fy, zoom, isoScale);
  const before = [screenOf(r.camera, px, py, 0), screenOf(r.camera, px, py, FZ + 2.5)];
  r.moveTo(START_X + fx, START_Y + fy);
  const after = [screenOf(r.camera, px, py, 0), screenOf(r.camera, px, py, FZ + 2.5)];
  const screenErr = Math.max(
    ...before.map((b, i) => Math.hypot(after[i]!.x - b.x - fx, after[i]!.y - b.y - fy)),
  );
  return { got: { x: r.pan.x - px, y: r.pan.y - py }, want, screenErr };
}

/* ───────────────────── 1 复现:站 (150,150) / 出生点,第一次拖 1 像素 ───────────────────── */

test('FND293-1 复现:站 (150,150) 与设计图中点 (96,96)、zoom {1, 1.5} 拖 1~3 像素,pan 变化量 = screenDeltaToPanDelta(不被夹回),站位格屏幕位移 = 手指位移', () => {
  const fingers: Array<readonly [number, number]> = [[1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-3, 2]];
  let n = 0;
  for (const [px, py] of [[150, 150], [96, 96]] as const) {
    for (const zoom of [1, 1.5]) {
      for (const [fx, fy] of fingers) {
        const r = dragOnce(zoom, px, py, DESIGN, fx, fy);
        const tag = `站 (${px},${py}) zoom=${zoom} 手指 (${fx},${fy})`;
        near(r.got.x, r.want.x, 1e-9, `${tag}:pan.x 变化量应 = 换算值(修前被夹到 72,差 ${(r.got.x - r.want.x).toFixed(2)} 格)`);
        near(r.got.y, r.want.y, 1e-9, `${tag}:pan.y 变化量应 = 换算值(修前被夹到 72,差 ${(r.got.y - r.want.y).toFixed(2)} 格)`);
        ok(r.screenErr < 1e-6, `${tag}:内容屏幕位移与手指位移残差 ${r.screenErr.toFixed(3)} px ≥ 1e-6`);
        n += 1;
      }
    }
  }
  eq(n, 24, '样本数:2 站位 × 2 zoom × 6 手指');
});

/* ───────────────────── 2 世界内任意点附近拖动都不被夹 ───────────────────── */

test('FND293-2 世界内任意点附近拖动都不被夹:设计图 192 / 主世界 512 × (内部随机点 ±150 px + 四角四边中点 1~4 px),pan 变化量 = 换算值', () => {
  const rng = mulberry32(293);
  const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  let interior = 0;
  let edge = 0;
  for (const w of WORLDS) {
    /* 内部点:离边界 ≥ 40 格 ⇒ ±150 px 在 zoom = 0.5 下最多推走 36.4 格,也碰不到 [−8, w + 8] */
    for (let i = 0; i < 40; i += 1) {
      const px = 40 + rng() * (w - 80);
      const py = 40 + rng() * (w - 80);
      const zoom = ZOOMS[Math.floor(rng() * ZOOMS.length)]!;
      const fx = rng() * 300 - 150;
      const fy = rng() * 300 - 150;
      const r = dragOnce(zoom, px, py, w, fx, fy);
      const tag = `world=${w} 站 (${px.toFixed(2)},${py.toFixed(2)}) zoom=${zoom} 手指 (${fx.toFixed(1)},${fy.toFixed(1)})`;
      near(r.got.x, r.want.x, 1e-9, `${tag}:pan.x 被夹了`);
      near(r.got.y, r.want.y, 1e-9, `${tag}:pan.y 被夹了`);
      ok(r.screenErr < 1e-6, `${tag}:屏幕位移残差 ${r.screenErr.toExponential(2)} px`);
      interior += 1;
    }
    /* 四角 + 四边中点,1~4 px:最多推走 4 / (sin45°·sin35°·8) ≈ 1.2 格(zoom = 0.5),远小于 8 格边距 */
    const spots: Array<readonly [number, number]> = [
      [0, 0], [w, 0], [0, w], [w, w], [w / 2, 0], [w / 2, w], [0, w / 2], [w, w / 2],
    ];
    for (const [px, py] of spots) {
      for (const zoom of [0.5, 1.5]) {
        for (const [fx, fy] of [[1, 0], [0, 1], [-1, -1], [4, -3]] as const) {
          const r = dragOnce(zoom, px, py, w, fx, fy);
          const tag = `world=${w} 边点 (${px},${py}) zoom=${zoom} 手指 (${fx},${fy})`;
          near(r.got.x, r.want.x, 1e-9, `${tag}:pan.x 被夹了`);
          near(r.got.y, r.want.y, 1e-9, `${tag}:pan.y 被夹了`);
          edge += 1;
        }
      }
    }
  }
  eq(interior, 80, '内部样本数');
  eq(edge, 128, '边点样本数:2 世界 × 8 点 × 2 zoom × 4 手指');
});

/* ───────────────────── 3 clamp 没被删:边界外 ±8 边距处仍被夹住 ───────────────────── */

test('FND293-3 clamp 没被删:超大手指位移把 pan 夹在 [−8, w + 8](w = 192 / 512 × 五个方向);站在边距上朝外拖仍原地、朝里拖放行;边距恰为 8', () => {
  for (const w of WORLDS) {
    const lo = -MARGIN;
    const hi = w + MARGIN;
    /* 手指位移取 1e5 px:512 世界从中点出发,单向要走 ≥ 264 格,5000 px 不够(zoom = 1 时只推 221 格) */
    const BIG = 1e5;
    const cases: Array<{ name: string; dx: number; dy: number; x: number; y: number }> = [
      { name: '右拖', dx: BIG, dy: 0, x: hi, y: lo },
      { name: '左拖', dx: -BIG, dy: 0, x: lo, y: hi },
      { name: '上拖', dx: 0, dy: -BIG, x: hi, y: hi },
      { name: '下拖', dx: 0, dy: BIG, x: lo, y: lo },
      { name: '右下拖', dx: BIG, dy: BIG, x: lo, y: lo },
    ];
    for (const c of cases) {
      const r = makeDragRig(1, w / 2, w / 2, w);
      r.moveTo(START_X + c.dx, START_Y + c.dy);
      eq(r.pan.x, c.x, `w=${w} ${c.name}:pan.x 应夹在边界`);
      eq(r.pan.y, c.y, `w=${w} ${c.name}:pan.y 应夹在边界`);
    }
    /* 站在 (hi, lo) 这个角上:右拖(x 增、y 减)一像素 ⇒ 仍是 (hi, lo);左拖一像素 ⇒ x 回头了、y 回头了 */
    const out = makeDragRig(1, hi, lo, w);
    out.moveTo(START_X + 1, START_Y);
    eq(out.pan.x, hi, `w=${w} 站在上边距朝外拖:pan.x 应原地`);
    eq(out.pan.y, lo, `w=${w} 站在下边距朝外拖:pan.y 应原地`);
    const back = makeDragRig(1, hi, lo, w);
    const want = ISO.screenDeltaToPanDelta(-1, 0, 1, ISO.createCamera(W, H).scale);
    back.moveTo(START_X - 1, START_Y);
    near(back.pan.x, hi + want.x, 1e-9, `w=${w} 站在上边距朝里拖:pan.x 应放行`);
    near(back.pan.y, lo + want.y, 1e-9, `w=${w} 站在下边距朝里拖:pan.y 应放行`);
    /* 边距恰为 8:离上边距 0.01 格处朝外拖 1 像素(推 0.044 格)⇒ 落在 hi,不是 hi + 0.034 */
    const near_ = makeDragRig(1, hi - 0.01, lo + 0.01, w);
    near_.moveTo(START_X + 1, START_Y);
    eq(near_.pan.x, hi, `w=${w} 距上边距 0.01 格朝外拖:pan.x 应落在 w + 8 = ${hi}`);
    eq(near_.pan.y, lo, `w=${w} 距下边距 0.01 格朝外拖:pan.y 应落在 −8`);
  }
});

/* ───────────────────── 4 接口:纯函数,表驱动 ───────────────────── */

test('FND293-4 接口红因:iso_camera.ts 导出纯函数 clampPanToWorld(x, y, worldCells),世界内原样、越过 ±8 边距夹住;x 与 y 取不对称值', () => {
  const fn = (ISO as any).clampPanToWorld as (x: number, y: number, worldCells: number) => { x: number; y: number };
  eq(typeof fn, 'function', 'iso_camera.ts 必须导出 clampPanToWorld');
  const table: Array<{ w: number; x: number; y: number; ex: number; ey: number }> = [
    /* 设计图 192:夹到 [−8, 200] */
    { w: 192, x: 96, y: 96, ex: 96, ey: 96 },
    { w: 192, x: 150, y: 150, ex: 150, ey: 150 },
    { w: 192, x: 200, y: 200, ex: 200, ey: 200 },
    { w: 192, x: -8, y: -8, ex: -8, ey: -8 },
    { w: 192, x: 200.5, y: 300, ex: 200, ey: 200 },
    { w: 192, x: -8.5, y: -9, ex: -8, ey: -8 },
    { w: 192, x: -3, y: 210, ex: -3, ey: 200 },
    { w: 192, x: 210, y: -3, ex: 200, ey: -3 },
    { w: 192, x: 73, y: 72.5, ex: 73, ey: 72.5 },
    /* 主世界 512:夹到 [−8, 520] */
    { w: 512, x: 300, y: 300, ex: 300, ey: 300 },
    { w: 512, x: 520, y: 520, ex: 520, ey: 520 },
    { w: 512, x: 520.1, y: 100, ex: 520, ey: 100 },
    { w: 512, x: 100, y: 520.1, ex: 100, ey: 520 },
    { w: 512, x: -20, y: 530, ex: -8, ey: 520 },
    { w: 512, x: 530, y: -20, ex: 520, ey: -8 },
    /* 同一对 (x, y) 在两种边长下结果不同(边长真的参与) */
    { w: 64, x: 150, y: 150, ex: 72, ey: 72 },
  ];
  for (const c of table) {
    const r = fn(c.x, c.y, c.w);
    eq(r.x, c.ex, `clampPanToWorld(${c.x}, ${c.y}, ${c.w}).x`);
    eq(r.y, c.ey, `clampPanToWorld(${c.x}, ${c.y}, ${c.w}).y`);
  }
  /* 不改入参(返回新对象):调用方可以直接拿它与旧值比 */
  const a = { x: 999, y: 999 };
  const b = fn(a.x, a.y, 192);
  eq(a.x, 999, '入参不应被改');
  ok(b !== (a as unknown), '应返回新对象');
});

/* ───────────────────── 5 边长取实时值 ───────────────────── */

test('FND293-5 边长取实时值:同一台相机的 CAMERA_BOUNDS 在会话中从 192 改到 512(服务端块落地),夹界跟着变;不是 demo 的 64、也不是启动时的常量', () => {
  const r = makeDragRig(1, DESIGN / 2, DESIGN / 2, DESIGN);
  /* 启动态:设计图占位 192 ⇒ 右拖到底 (200, −8) */
  r.moveTo(START_X + 1e5, START_Y);
  eq(r.pan.x, DESIGN + MARGIN, '设计图占位阶段右拖到底:pan.x 应 = 200(修前 72)');
  eq(r.pan.y, -MARGIN, '设计图占位阶段右拖到底:pan.y 应 = −8');
  /* 服务端块落地:`applyTerrainChunks` 把 CAMERA_BOUNDS 改写成已建块的真实范围 */
  r.bounds.maxX = OVERWORLD;
  r.bounds.maxY = OVERWORLD;
  /* 站到 (300, 300) 拖 1 像素:修前(夹到 72)与「启动时常量 192」(夹到 200)都会把它夹回去 */
  const mid = makeDragRig(1, 300, 300, DESIGN);
  mid.bounds.maxX = OVERWORLD;
  mid.bounds.maxY = OVERWORLD;
  const want = ISO.screenDeltaToPanDelta(1, 0, 1, ISO.createCamera(W, H).scale);
  mid.moveTo(START_X + 1, START_Y);
  near(mid.pan.x - 300, want.x, 1e-9, '主世界 (300,300) 拖 1 像素:pan.x 应放行');
  near(mid.pan.y - 300, want.y, 1e-9, '主世界 (300,300) 拖 1 像素:pan.y 应放行');
  /* 同一台相机接着上拖到底:(520, 520) */
  r.moveTo(START_X + 1e5, START_Y - 1e5);
  eq(r.pan.x, OVERWORLD + MARGIN, '主世界上拖到底:pan.x 应 = 520');
  eq(r.pan.y, OVERWORLD + MARGIN, '主世界上拖到底:pan.y 应 = 520');
});

/* ───────────────────── 6 源码钉:onPointerMove ───────────────────── */

test('FND293-6 源码钉:onPointerMove 不再引用 demo 的 WORLD_CELLS、不再有内联夹界、clampPanToWorld 恰好调一次且形状固定、import 来自 iso_camera.ts', () => {
  const move = onPointerMoveSource();
  const code = strip(move);
  ok(!/\bWORLD_CELLS\b/.test(code), 'onPointerMove 里不得再引用 demo 世界的 WORLD_CELLS(64 格)做夹界');
  ok(!code.includes('Math.max(-8'), 'onPointerMove 里不得再有内联的 Math.max(-8, …) 夹界(夹界在 clampPanToWorld 里)');
  ok(!code.includes('Math.min('), 'onPointerMove 里不得再有内联的 Math.min(…) 夹界');
  eq(count(code, 'clampPanToWorld('), 1, 'onPointerMove 里必须恰好调用一次 clampPanToWorld');
  ok(
    /const\s+clamped\s*=\s*clampPanToWorld\(\s*pan\.x\s*,\s*pan\.y\s*,\s*CAMERA_BOUNDS\.maxX\s*\)\s*;\s*pan\.x\s*=\s*clamped\.x\s*;\s*pan\.y\s*=\s*clamped\.y\s*;/.test(code),
    '调用必须是 clampPanToWorld(pan.x, pan.y, CAMERA_BOUNDS.maxX) 且结果写回 pan.x / pan.y',
  );
  /* 顺序:先换算、再夹界、最后同步相机 */
  const iConv = code.indexOf('screenDeltaToPanDelta(');
  const iClamp = code.indexOf('clampPanToWorld(');
  const iSync = code.indexOf('syncCamera();');
  ok(iConv >= 0 && iClamp > iConv && iSync > iClamp, '顺序必须是 screenDeltaToPanDelta → clampPanToWorld → syncCamera');
  /* 夹界的边长来源 `CAMERA_BOUNDS` 是 `applyTerrainChunks` 改写的那一个(同一个对象) */
  ok(BOOT.includes('CAMERA_BOUNDS.maxX = cells; CAMERA_BOUNDS.maxY = cells;'), '`applyTerrainChunks` 必须仍按服务端块的真实范围改写 CAMERA_BOUNDS(夹界读的就是它)');
  /* import */
  ok(
    /import\s*\{[^}]*\bclampPanToWorld\b[^}]*\}\s*from\s*'\.\.\/stage\/iso_camera\.ts'/.test(BOOT),
    "boot.ts 必须从 '../stage/iso_camera.ts' 导入 clampPanToWorld",
  );
});

/* ───────────────────── 7 源码钉:pan 初值 ───────────────────── */

test('FND293-7 源码钉:pan 初值取真实世界(worldCells / 2 = 设计图中点 96,与 isoCam 初焦点同口径),不再是 demo 的 WORLD_CELLS / 2 = 32', () => {
  const code = strip(BOOT);
  eq(count(code, 'const pan = { x: worldCells / 2, y: worldCells / 2 };'), 1, 'pan 初值必须恰好是 { x: worldCells / 2, y: worldCells / 2 }');
  ok(!/const\s+pan\s*=\s*\{[^}]*\bWORLD_CELLS\b/.test(code), 'pan 初值不得再引用 demo 的 WORLD_CELLS');
  /* 第一帧权威值到达前的出生点占位 `playerGx/playerGy` 与 `pan` 同口径(boot.ts 注释写「与 `pan` 初值一致」);
     它若仍是 demo 的 32,`cameraLagCells` 在权威位置到达前会读出 ≈ 90.5 格的假滞后 */
  eq(count(code, 'let playerGx = worldCells / 2;'), 1, 'playerGx 占位初值必须恰好是 worldCells / 2');
  eq(count(code, 'let playerGy = worldCells / 2;'), 1, 'playerGy 占位初值必须恰好是 worldCells / 2');
  ok(!/let\s+player(?:Gx|Gy)\s*=\s*WORLD_CELLS/.test(code), 'playerGx / playerGy 占位初值不得再引用 demo 的 WORLD_CELLS');
  /* 相机初焦点与它同口径:都是设计图中点 */
  ok(code.includes('isoCam.focusX = DESIGN_WORLD_CELLS / 2;'), 'isoCam 初焦点 x 必须仍是设计图中点');
  ok(code.includes('isoCam.focusY = DESIGN_WORLD_CELLS / 2;'), 'isoCam 初焦点 y 必须仍是设计图中点');
  /* `worldCells` 在 `pan` 之前声明(否则是 TDZ) */
  ok(BOOT.indexOf('const worldCells = chunks.length === 0') > 0
    && BOOT.indexOf('const worldCells = chunks.length === 0') < BOOT.indexOf('const pan = {'), 'worldCells 必须在 pan 之前声明');
});

report('WS-FND-293');

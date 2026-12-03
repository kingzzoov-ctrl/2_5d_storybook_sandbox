/**
 * WS-FND-290 · 单指拖动视角(`boot.ts#onPointerMove`)的「屏幕位移 → 焦点位移」换算与玩家真正看到的 three 相机对不上
 *
 * ## 缺陷(复核读数见 `/root/review/.tools/dragpan_findings.md`,本套件独立复核并把它钉成判据)
 * 修前 `onPointerMove` 的换算(逐字):
 *   const k = 1 / (16 * 1.414);  pan.x += (-dx + dy) * k;  pan.y += (-dx - dy) * k;
 * 真 three 正交相机(`stage_assembly.ts#buildOrthographicCamera`,WS-FND-288 已钉)里
 *   sx ∝ (gy − gx)·cos45°、sy ∝ (gx + gy)·sin45°·sin35°。
 * 于是修前有三处互相独立的偏差:
 *  A 轴互换:手指的屏幕 x 位移被映射到世界 (a + b) 方向、屏幕 y 位移被映射到 (a − b) 方向 ⇒
 *    右拖 100 px,地面内容竖直下移 57.4 px(与手指差 90°);上拖 100 px,地面内容横向左移 100 px(差 −90°);
 *  B 比例不随缩放:k 是固定常数,不随 `isoCam.zoom`(触屏默认 1.5)变 ⇒ 内容实际位移随 zoom 线性放大
 *    (纵向手指的幅度比恰为 zoom,横向为 zoom × sin35°);
 *  C 纵向没有 sin35° 的压缩:真相机里地面一格在屏幕纵向只占 sin45°·sin35° 格。
 * 玩家单指拖动视角时,镜头移动方向与手指方向不一致(斜着走)。
 *
 * ## 判据怎么跑(全部在 Node 里,没有浏览器)
 *  - 真相机 = 项目依赖里的真 three(REVISION 169)+ 生产函数 `buildOrthographicCamera`,换算用 `Vector3.project`,**不手写相机公式**;
 *  - 被测的不是另抄一份:`boot.ts` 里**真的** `cameraAtFocus` / `syncCamera` / `onPointerMove` 三个函数从源码摘出来,
 *    `typescript.transpileModule` 去类型后配真 `createCamera` / `buildOrthographicCamera` / 真 `THREE.OrthographicCamera` 执行
 *    (与 WS-FND-288 同一做法)。源码被改,这里读到的就是改后的行为;摘不到锚点 ⇒ 抛错 ⇒ 判据红;
 *  - 判标准 = 手指拖 (dx, dy) 像素后,地面(含高于 / 低于地面)上**任意一点**在屏幕上的位移都等于 (dx, dy)
 *    (相机平移让所有点同量位移,所以与高度无关),残差 < 1e-6 px。
 *
 * ## 人为条件
 *  视口 390×844;固定种子 `mulberry32(290)`;焦点取非整数 (32.5, 31.75)(clamp 区间 [−8, 72] 的中部)且 cameraFocusZ = 0.75,拖动幅度控制在 ±150 px 内
 *  ⇒ 不碰 clamp 边界(clamp 另有 FND290-6 专测)。这是 Node 里真 three 相机对「摘出来的生产函数」的数值对拍,
 *  **不是真浏览器里的手指触摸**,也没有 pointer 事件派发、没有松手回拉(`tick` 的跟随)。
 *
 * 判据分三类,红因分开读:
 *  行为红 = FND290-2 .. 6(方向 / 全象限 / zoom 比例 / 往返与折线 / clamp);
 *  接口红 = FND290-7(`iso_camera.ts` 导出纯函数 `screenDeltaToPanDelta`,直接对拍真相机,含 scale);
 *  源码钉红 = FND290-8(`boot.ts` 不再有裸换算、调用纯函数、clamp / syncCamera 原样、旧注释已改正)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-290-drag-pan-truth.test.ts`
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 243 / 281 / 288 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import * as ISO from '../client/src/stage/iso_camera.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import { WORLD_CELLS } from '../client/src/stage/demo_world.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 夹具:真相机与换算 ───────────────────── */

const W = 390;
const H = 844;
/**
 * 起始焦点取非整数:整数焦点上「少减一个焦点」之类的错误会被抵消。
 * ⚠️ 必须落在 clamp 区间 [−8, WORLD_CELLS + 8](= [−8, 72])的中部:手指位移 ±150 px 在 zoom = 0.5 时
 * 最多把焦点推走 (150 / (sin45°·sin35°·8) + 150 / (cos45°·8)) / 2 ≈ 36.4 格,起点离两侧边界都得 ≥ 38 格,
 * 否则 clamp 会吃掉一部分位移,残差读成「换算错」(FND290-1 把这一条钉成夹具自检)。
 */
const PX = 32.5;
const PY = 31.75;
const FZ = 0.75;
/** 拖动起点(屏幕像素,只用来给 `drag` 赋初值;换算只看差) */
const START_X = 200;
const START_Y = 300;
const ZOOMS = [1, 1.5, 2, 0.5] as const;
/** 相对起始焦点的世界探测点 (ox, oy, oz):地面、偏远、高于地面、低于地面 —— 相机平移对它们的屏幕位移必须一样 */
const PROBES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [3, -7, 0],
  [-12, 5, 2.5],
  [20, 20, -1],
];

/** 世界格 → 真相机屏幕像素(CSS 像素,右 +、下 +) */
function screenOf(rc: any, gx: number, gy: number, gz: number): { x: number; y: number } {
  const v = new THREE.Vector3(gx, gy, gz).project(rc);
  return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
}

/** 玩家看到的那一台:生产函数装配的真 three 正交相机(矩阵已更新) */
function realCamOf(cam: ISO.IsoCamera): any {
  const c = buildOrthographicCamera(cam) as any;
  c.updateMatrixWorld(true);
  return c;
}

function logicCam(zoom: number, fx: number, fy: number, scale?: number): ISO.IsoCamera {
  const c = ISO.createCamera(W, H, scale);
  c.focusX = fx;
  c.focusY = fy;
  c.focusZ = FZ;
  c.zoom = zoom;
  return c;
}

interface Drag {
  dx: number;
  dy: number;
}

/** 140 个手指位移:16 个纯横向 / 纯纵向、4 个对角、120 个随机(含各象限);固定种子 */
function makeDrags(): Drag[] {
  const rng = mulberry32(290);
  const out: Drag[] = [];
  for (const v of [1, 37.5, 100, 150]) {
    out.push({ dx: v, dy: 0 }, { dx: -v, dy: 0 }, { dx: 0, dy: v }, { dx: 0, dy: -v });
  }
  out.push({ dx: 100, dy: 100 }, { dx: -100, dy: -100 }, { dx: 100, dy: -100 }, { dx: -100, dy: 100 });
  for (let i = 0; i < 120; i += 1) out.push({ dx: rng() * 300 - 150, dy: rng() * 300 - 150 });
  return out;
}

/* ───────────────────── 夹具:从 boot.ts 摘真的 cameraAtFocus / syncCamera / onPointerMove ───────────────────── */

const BOOT = src('client/src/three/boot.ts');
const ATFOCUS_START = 'function cameraAtFocus(): IsoCamera {';
const SYNC_START = 'function syncCamera(): void {';
const MOVE_START = 'const onPointerMove = (e: PointerEvent): void => {';
const FN_END = '\n  }\n';
const ARROW_END = '\n  };\n';

/** 摘出 `cameraAtFocus` 与 `syncCamera`(含两者之间的注释)的原文;锚点各必须恰好一处 */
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
  worldCells: number,
  cameraBounds: { minX: number; minY: number; maxX: number; maxY: number },
  onUiPointerMove: (e: unknown) => void,
  startDrag: { x: number; y: number } | null,
) => {
  onPointerMove: (e: { clientX: number; clientY: number }) => void;
  syncCamera: () => void;
  getDrag: () => { x: number; y: number } | null;
};

let rigFactory: MoveRigFactory | null = null;
function compileRig(): MoveRigFactory {
  if (rigFactory !== null) return rigFactory;
  /* 参数名与 boot.ts 闭包里的自由变量同名;`drag` 是闭包里的 let,这里在包装函数里声明并由 getDrag 读出 */
  const wrapped =
    'function __rig(createCamera: any, buildOrthographicCamera: any, screenDeltaToPanDelta: any, clampPanToWorld: any, pan: any, cameraFocusZ: any, isoCam: any, camera: any, window: any, WORLD_CELLS: any, CAMERA_BOUNDS: any, onUiPointerMove: any, startDrag: any) {\n' +
    'let drag: any = startDrag;\n' +
    `${cameraFnSources()}\n${onPointerMoveSource()}\n` +
    'return { onPointerMove, syncCamera, getDrag: () => drag };\n}';
  const js = ts.transpileModule(wrapped, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  rigFactory = new Function(`${js}\nreturn __rig;`)() as MoveRigFactory;
  return rigFactory;
}

interface DragRig {
  pan: { x: number; y: number };
  camera: any;
  getDrag: () => { x: number; y: number } | null;
  /** 手指移到屏幕绝对位置 (x, y):真的走一遍 boot.ts 的 onPointerMove,并刷新相机矩阵 */
  moveTo: (x: number, y: number) => void;
}

function makeDragRig(zoom: number, panX: number, panY: number): DragRig {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1024, 4096);
  const pan = { x: panX, y: panY };
  const isoCam = ISO.createCamera(W, H);
  isoCam.zoom = zoom;
  const fns = compileRig()(
    ISO.createCamera,
    buildOrthographicCamera,
    (ISO as any).screenDeltaToPanDelta,
    (ISO as any).clampPanToWorld,
    pan,
    FZ,
    isoCam,
    camera,
    { innerWidth: W, innerHeight: H },
    WORLD_CELLS,
    { minX: 0, minY: 0, maxX: WORLD_CELLS, maxY: WORLD_CELLS },
    () => {},
    { x: START_X, y: START_Y },
  );
  fns.syncCamera();
  camera.updateMatrixWorld(true);
  return {
    pan,
    camera,
    getDrag: fns.getDrag,
    moveTo: (x, y) => {
      fns.onPointerMove({ clientX: x, clientY: y });
      camera.updateMatrixWorld(true);
    },
  };
}

/** 拖前取一遍探测点的屏幕位置(世界点固定在起始焦点附近,不随 pan 走) */
function probeScreens(camera: any): Array<{ x: number; y: number }> {
  return PROBES.map(([ox, oy, oz]) => screenOf(camera, PX + ox, PY + oy, oz));
}

/** 手指总位移 (tx, ty) 之后,各探测点的屏幕位移与手指位移的最大残差(px) */
function worstResidual(before: Array<{ x: number; y: number }>, camera: any, tx: number, ty: number): number {
  const after = probeScreens(camera);
  let worst = 0;
  for (let i = 0; i < PROBES.length; i += 1) {
    worst = Math.max(worst, Math.hypot(after[i].x - before[i].x - tx, after[i].y - before[i].y - ty));
  }
  return worst;
}

/* ───────────────────── 1 夹具自检 ───────────────────── */

test('FND290-1 夹具自检:three REVISION 169、真相机无 viewOffset、三个生产函数都摘得到、样本 ≥ 100 且覆盖各象限与纯轴向', () => {
  eq(THREE.REVISION, '169', 'three 版本');
  const rc = realCamOf(logicCam(1, PX, PY));
  eq(rc.view, null, '真相机不得有 viewOffset');
  const p = screenOf(rc, PX, PY, FZ);
  near(p.x, W / 2, 1e-9, '真相机焦点屏幕 x');
  near(p.y, H / 2, 1e-9, '真相机焦点屏幕 y');
  /* 三个函数都能摘出并编译(摘不到锚点会抛) */
  ok(typeof compileRig() === 'function', '摘出的 onPointerMove / cameraAtFocus / syncCamera 必须能编译');
  const d = makeDrags();
  ok(d.length >= 100, `手指位移样本 ≥ 100(实际 ${d.length})`);
  for (const [sx, sy, name] of [[1, 1, '右下'], [-1, 1, '左下'], [1, -1, '右上'], [-1, -1, '左上']] as const) {
    ok(d.filter((v) => Math.sign(v.dx) === sx && Math.sign(v.dy) === sy).length >= 20, `象限「${name}」样本 ≥ 20`);
  }
  ok(d.filter((v) => v.dy === 0 && v.dx !== 0).length >= 8, '纯横向样本 ≥ 8');
  ok(d.filter((v) => v.dx === 0 && v.dy !== 0).length >= 8, '纯纵向样本 ≥ 8');
  /* 夹具前提:起始焦点离 clamp 区间 [−8, WORLD_CELLS + 8] 两侧都 ≥ 38 格,±150 px 的位移在 zoom = 0.5 下也不会碰 clamp */
  for (const [name, v] of [['PX', PX], ['PY', PY]] as const) {
    ok(v + 8 >= 38 && WORLD_CELLS + 8 - v >= 38, `${name} = ${v} 离 clamp 边界不足 38 格(WORLD_CELLS = ${WORLD_CELLS}),夹具会让 clamp 吃掉位移`);
  }
});

/* ───────────────────── 2 方向(轴互换) ───────────────────── */

test('FND290-2 行为红因 A·轴互换:纯横向 / 纯纵向手指各 8 个位移 × zoom {1, 1.5, 2, 0.5},地面内容的屏幕位移 = 手指位移,残差 < 1e-6 px', () => {
  const axis = makeDrags().filter((v) => v.dx === 0 || v.dy === 0);
  ok(axis.length >= 16, `纯轴向样本 ≥ 16(实际 ${axis.length})`);
  for (const zoom of ZOOMS) {
    for (const v of axis) {
      const r = makeDragRig(zoom, PX, PY);
      const before = probeScreens(r.camera);
      r.moveTo(START_X + v.dx, START_Y + v.dy);
      const worst = worstResidual(before, r.camera, v.dx, v.dy);
      ok(worst < 1e-6, `zoom=${zoom} 手指 (${v.dx}, ${v.dy}):内容屏幕位移与手指位移残差 ${worst.toExponential(2)} px ≥ 1e-6`);
    }
  }
});

/* ───────────────────── 3 全象限随机 ───────────────────── */

test('FND290-3 行为红因 A / B / C·全象限:140 个手指位移 × zoom {1, 1.5, 2, 0.5} × 4 个探测点,残差 < 1e-6 px', () => {
  const drags = makeDrags();
  let cases = 0;
  let worstAll = 0;
  for (const zoom of ZOOMS) {
    for (const v of drags) {
      const r = makeDragRig(zoom, PX, PY);
      const before = probeScreens(r.camera);
      r.moveTo(START_X + v.dx, START_Y + v.dy);
      const worst = worstResidual(before, r.camera, v.dx, v.dy);
      worstAll = Math.max(worstAll, worst);
      cases += 1;
      ok(worst < 1e-6, `zoom=${zoom} 手指 (${v.dx.toFixed(3)}, ${v.dy.toFixed(3)}):残差 ${worst.toExponential(2)} px ≥ 1e-6`);
    }
  }
  ok(cases >= 400, `对拍组数 ≥ 400(实际 ${cases})`);
  ok(worstAll < 1e-6, `全部组最大残差 ${worstAll.toExponential(2)} px`);
});

/* ───────────────────── 4 zoom 比例 ───────────────────── */

test('FND290-4 行为红因 B·比例随缩放:同一手指位移,焦点位移 ∝ 1 / zoom(zoom 越大一像素对应的世界越少)', () => {
  const finger = { dx: 80, dy: -45 };
  const shiftAt = (zoom: number): { x: number; y: number } => {
    const r = makeDragRig(zoom, PX, PY);
    r.moveTo(START_X + finger.dx, START_Y + finger.dy);
    return { x: r.pan.x - PX, y: r.pan.y - PY };
  };
  const base = shiftAt(1);
  ok(Math.hypot(base.x, base.y) > 1, `zoom=1 的焦点位移应显著非零(实际 ${Math.hypot(base.x, base.y)} 格)`);
  for (const zoom of [0.5, 0.75, 1.25, 1.5, 2]) {
    const s = shiftAt(zoom);
    near(s.x * zoom, base.x, 1e-9, `zoom=${zoom}:pan.x 位移 × zoom 应等于 zoom=1 的位移`);
    near(s.y * zoom, base.y, 1e-9, `zoom=${zoom}:pan.y 位移 × zoom 应等于 zoom=1 的位移`);
  }
});

/* ───────────────────── 5 往返与折线 ───────────────────── */

test('FND290-5 行为红因·累计:拖 d 再拖 −d 回到原点;5 段折线的总位移 = 手指总位移(也钉 drag 起点逐段更新)', () => {
  for (const zoom of ZOOMS) {
    for (const v of [
      { dx: 60, dy: -30 },
      { dx: -90, dy: 120 },
      { dx: 0, dy: 75 },
      { dx: -140, dy: 0 },
    ]) {
      const r = makeDragRig(zoom, PX, PY);
      const before = probeScreens(r.camera);
      r.moveTo(START_X + v.dx, START_Y + v.dy);
      r.moveTo(START_X, START_Y);
      near(r.pan.x, PX, 1e-9, `zoom=${zoom} 往返 (${v.dx}, ${v.dy}):pan.x 应回到起点`);
      near(r.pan.y, PY, 1e-9, `zoom=${zoom} 往返 (${v.dx}, ${v.dy}):pan.y 应回到起点`);
      const worst = worstResidual(before, r.camera, 0, 0);
      ok(worst < 1e-6, `zoom=${zoom} 往返 (${v.dx}, ${v.dy}):内容应回到原屏幕位置,残差 ${worst.toExponential(2)} px`);
    }
    const path: Array<[number, number]> = [
      [START_X + 60, START_Y - 30],
      [START_X + 35, START_Y + 50],
      [START_X + 75, START_Y + 90],
      [START_X - 45, START_Y + 100],
      [START_X - 40, START_Y + 30],
    ];
    const r = makeDragRig(zoom, PX, PY);
    const before = probeScreens(r.camera);
    for (const [x, y] of path) {
      r.moveTo(x, y);
      const d = r.getDrag();
      ok(d !== null && d.x === x && d.y === y, `zoom=${zoom}:每段结束后 drag 起点必须更新为当前指针 (${x}, ${y})`);
    }
    const last = path[path.length - 1];
    const worst = worstResidual(before, r.camera, last[0] - START_X, last[1] - START_Y);
    ok(worst < 1e-6, `zoom=${zoom} 折线:总位移残差 ${worst.toExponential(2)} px ≥ 1e-6`);
  }
});

/* ───────────────────── 6 clamp ───────────────────── */

test('FND290-6 clamp 原样:超大手指位移把 pan 夹在 [−8, WORLD_CELLS + 8],四个方向 + 对角各一次', () => {
  const lo = -8;
  const hi = WORLD_CELLS + 8;
  /* 期望方向由真相机定(右拖 ⇒ 焦点往世界 (−a, +b) 方向走……),这里只看夹后落点;用 zoom = 1,起点在世界中央 */
  const cases: Array<{ name: string; dx: number; dy: number; x: number; y: number }> = [
    { name: '右拖', dx: 5000, dy: 0, x: hi, y: lo },
    { name: '左拖', dx: -5000, dy: 0, x: lo, y: hi },
    { name: '上拖', dx: 0, dy: -5000, x: hi, y: hi },
    { name: '下拖', dx: 0, dy: 5000, x: lo, y: lo },
    { name: '右下拖', dx: 5000, dy: 5000, x: lo, y: lo },
  ];
  for (const c of cases) {
    const r = makeDragRig(1, WORLD_CELLS / 2, WORLD_CELLS / 2);
    r.moveTo(START_X + c.dx, START_Y + c.dy);
    eq(r.pan.x, c.x, `${c.name}:pan.x 应夹在边界`);
    eq(r.pan.y, c.y, `${c.name}:pan.y 应夹在边界`);
  }
});

/* ───────────────────── 7 接口:纯函数直接对拍真相机 ───────────────────── */

test('FND290-7 接口红因:iso_camera.ts 导出纯函数 screenDeltaToPanDelta,直接对拍真相机(默认 scale 与显式 scale 8 / 24),zoom 变比例随之变', () => {
  const fn = (ISO as any).screenDeltaToPanDelta as (dx: number, dy: number, zoom: number, scale?: number) => { x: number; y: number };
  eq(typeof fn, 'function', 'iso_camera.ts 必须导出 screenDeltaToPanDelta');
  const iso = src('client/src/stage/iso_camera.ts');
  eq(count(iso, 'export function screenDeltaToPanDelta('), 1, 'iso_camera.ts 里 screenDeltaToPanDelta 必须恰好一处导出');
  for (const scale of [undefined, 8, 24]) {
    for (const zoom of ZOOMS) {
      for (const v of makeDrags()) {
        const d = scale === undefined ? fn(v.dx, v.dy, zoom) : fn(v.dx, v.dy, zoom, scale);
        const camA = realCamOf(logicCam(zoom, PX, PY, scale));
        const camB = realCamOf(logicCam(zoom, PX + d.x, PY + d.y, scale));
        let worst = 0;
        for (const [ox, oy, oz] of PROBES) {
          const a = screenOf(camA, PX + ox, PY + oy, oz);
          const b = screenOf(camB, PX + ox, PY + oy, oz);
          worst = Math.max(worst, Math.hypot(b.x - a.x - v.dx, b.y - a.y - v.dy));
        }
        ok(worst < 1e-6, `scale=${scale ?? '默认'} zoom=${zoom} 手指 (${v.dx.toFixed(3)}, ${v.dy.toFixed(3)}):残差 ${worst.toExponential(2)} px ≥ 1e-6`);
      }
    }
  }
  /* 默认 scale 就是 TILE_PX */
  const a = fn(77, -33, 1.5);
  const b = fn(77, -33, 1.5, ISO.TILE_PX);
  eq(a.x, b.x, '默认 scale 必须等于 TILE_PX(x)');
  eq(a.y, b.y, '默认 scale 必须等于 TILE_PX(y)');
  /* 零位移不动 */
  const z = fn(0, 0, 1.5);
  near(z.x, 0, 1e-12, '零位移:x');
  near(z.y, 0, 1e-12, '零位移:y');
  /* 反号:手指反向 ⇒ 焦点位移反号;线性:手指翻倍 ⇒ 焦点位移翻倍 */
  const p = fn(40, 25, 1.25);
  const q = fn(-40, -25, 1.25);
  near(p.x + q.x, 0, 1e-12, '反向手指:x 应反号');
  near(p.y + q.y, 0, 1e-12, '反向手指:y 应反号');
  const p2 = fn(80, 50, 1.25);
  near(p2.x, 2 * p.x, 1e-12, '手指翻倍:x 翻倍');
  near(p2.y, 2 * p.y, 1e-12, '手指翻倍:y 翻倍');
});

/* ───────────────────── 8 源码钉 ───────────────────── */

test('FND290-8 源码钉:onPointerMove 不再有裸换算、调用纯函数且只调一次、clamp / syncCamera / drag 更新原样、旧注释已改正、import 来自 iso_camera.ts', () => {
  const move = onPointerMoveSource();
  const code = strip(move);
  ok(!code.includes('(-dx + dy)'), 'onPointerMove 里不得再有裸换算 (-dx + dy)');
  ok(!code.includes('(-dx - dy)'), 'onPointerMove 里不得再有裸换算 (-dx - dy)');
  ok(!code.includes('1 / (16 * 1.414)'), 'onPointerMove 里不得再有固定系数 1 / (16 * 1.414)');
  ok(!/\*\s*k\s*;/.test(code), 'onPointerMove 里不得再有「* k;」形式的裸系数乘法');
  eq(count(code, 'screenDeltaToPanDelta('), 1, 'onPointerMove 里必须恰好调用一次 screenDeltaToPanDelta');
  ok(/screenDeltaToPanDelta\(\s*dx\s*,\s*dy\s*,\s*isoCam\.zoom\s*,\s*isoCam\.scale\s*\)/.test(code), '调用必须传 (dx, dy, isoCam.zoom, isoCam.scale)');
  /* 原样保留的逻辑 */
  ok(code.includes('const clamped = clampPanToWorld(pan.x, pan.y, CAMERA_BOUNDS.maxX);'), 'clamp 必须保留(WS-FND-293 起走 clampPanToWorld,边长取 CAMERA_BOUNDS.maxX)');
  ok(code.includes('pan.x = clamped.x;') && code.includes('pan.y = clamped.y;'), 'clamp 的结果必须写回 pan.x / pan.y');
  ok(code.includes('syncCamera();'), 'onPointerMove 必须仍调 syncCamera()');
  ok(code.includes('drag = { x: e.clientX, y: e.clientY };'), 'drag 起点逐段更新必须保留');
  ok(code.includes('if (!drag) return;'), '「没在拖动就不动」的早退必须保留');
  /* 旧注释已改正 */
  ok(!BOOT.includes('每格约 TILE_PX 像素,斜向除以根号 2'), 'boot.ts 里「每格约 TILE_PX 像素,斜向除以根号 2」的旧说法已与实现不符,必须改正');
  /* import */
  ok(
    /import\s*\{[^}]*\bscreenDeltaToPanDelta\b[^}]*\}\s*from\s*'\.\.\/stage\/iso_camera\.ts'/.test(BOOT),
    "boot.ts 必须从 '../stage/iso_camera.ts' 导入 screenDeltaToPanDelta",
  );
});

report('WS-FND-290');

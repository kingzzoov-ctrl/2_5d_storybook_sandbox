/**
 * WS-FND-288 · `stage/iso_camera.ts` 的纯数学投影与玩家真正看到的 three 相机对不上(三处互相独立的偏差)
 *
 * ## 缺陷(排查员读数,本套件独立复核并把它钉成判据)
 * 渲染相机 = 生产函数 `three/stage_assembly.ts#buildOrthographicCamera`(`boot.ts#syncCamera` 把它的位置 / 四元数 /
 * 视锥原样复制给渲染相机,无 viewOffset);而 Boss 预警圈(`ui/boss_hud.ts`)与蓝图框选(`ui/blueprint.ts`)画在 / 换算在
 * `iso_camera.ts` 的纯数学相机上。两者有三处互相独立的偏差:
 *  A 横向 sx 左右镜像:`projectGridToScreen` / `unprojectScreenToGrid` 的横向符号与真相机相反,纵向 sy 与 Z 项一致;
 *  B 纵向整体偏移:`createCamera` 的 `originY = h × 0.55`,而 three 相机的焦点恒落在视口正中 (W/2, H/2),390×844 下差 42.2 px;
 *  C 缩放:`boot.ts#cameraAtFocus` 没写 `c.zoom`,覆盖层恒按 zoom = 1 算(触屏默认 zoom = 1.5 ⇒ 预警圈半宽只有真值的 2/3)。
 *
 * ## 判据怎么跑(全部在 Node 里,没有浏览器)
 *  - 真相机 = 项目依赖里的真 three(REVISION 169)+ 生产函数 `buildOrthographicCamera`,换算用 `Vector3.project` / `unproject`,
 *    **不手写相机公式**;
 *  - 覆盖层相机、渲染相机的同步不是另抄一份:`boot.ts` 里**真的** `cameraAtFocus` / `syncCamera` 两个函数从源码摘出来,
 *    `typescript.transpileModule` 去类型后配真 `createCamera` / `buildOrthographicCamera` / 真 `THREE.OrthographicCamera` 执行
 *    (与 WS-FND-281 同一做法)。源码被改,这里读到的就是改后的行为;摘不到锚点 ⇒ 抛错 ⇒ 判据红。
 *  - 预警圈 / 蓝图框选走生产纯函数 `buildTelegraph` / `screenRectToWorldRect` + `clampCellRange`。
 *
 * ## 人为条件
 *  视口 390×844(主)、320×568、430×932;固定种子(`mulberry32(288)` 等);焦点取非整数 (256.5, 131.25, 0.75) 以免偶然对齐。
 *  这是 Node 里真 three 相机对生产纯函数的数值对拍,**不是真浏览器像素**。
 *
 * 判据分两类,红因分开读:
 *  行为红 = FND288-2 .. 9(横向 / 纵向 / 反投影 / 焦点 / zoom 圈数 / 预警圈);
 *  源码钉红 = FND288-10 .. 12(`cameraAtFocus` 写了 zoom、`originY` 不再是 `h * 0.55`、旧说法已改正)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-288-iso-camera-truth.test.ts`
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 243 / 281 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import { createCamera, projectGridToScreen, unprojectScreenToGrid, type IsoCamera } from '../client/src/stage/iso_camera.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import { buildTelegraph, type TelegraphSpec } from '../client/src/ui/boss_hud.ts';
import { clampCellRange, screenRectToWorldRect } from '../client/src/ui/blueprint.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const fold = (s: string): string => s.replace(/\s+/g, ' ').trim();
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 夹具:真相机与换算 ───────────────────── */

const VIEWPORTS: ReadonlyArray<readonly [number, number]> = [
  [390, 844],
  [320, 568],
  [430, 932],
];
const W = 390;
const H = 844;
/** 焦点取非整数:整数焦点上「减去焦点」的错误会被抵消 */
const FX = 256.5;
const FY = 131.25;
const FZ = 0.75;

function logicCam(w: number, h: number, zoom: number, fx: number, fy: number, fz: number): IsoCamera {
  const c = createCamera(w, h);
  c.focusX = fx;
  c.focusY = fy;
  c.focusZ = fz;
  c.zoom = zoom;
  return c;
}

/** 玩家看到的那一台:生产函数装配的真 three 正交相机(矩阵已更新,可直接 project / unproject) */
function realCamOf(cam: IsoCamera): any {
  const c = buildOrthographicCamera(cam) as any;
  c.updateMatrixWorld(true);
  return c;
}

/** 世界格 → 真相机屏幕像素(CSS 像素,右 +、下 +) */
function realScreen(rc: any, w: number, h: number, gx: number, gy: number, gz: number): { x: number; y: number } {
  const v = new THREE.Vector3(gx, gy, gz).project(rc);
  return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
}

/** 屏幕点 → 真相机射线与水平面 z = gz 的交点 */
function realGround(rc: any, w: number, h: number, sx: number, sy: number, gz: number): { gx: number; gy: number } {
  const nx = (sx / w) * 2 - 1;
  const ny = -((sy / h) * 2 - 1);
  const a = new THREE.Vector3(nx, ny, -1).unproject(rc);
  const b = new THREE.Vector3(nx, ny, 1).unproject(rc);
  const d = b.clone().sub(a);
  const t = (gz - a.z) / d.z;
  return { gx: a.x + d.x * t, gy: a.y + d.y * t };
}

interface Sample {
  gx: number;
  gy: number;
  gz: number;
}

/** 240 个随机格:含 dx = dy(横向镜像在这些点上看不出)、dx ≠ dy、dz ≠ 0;固定种子 */
function makeSamples(): Sample[] {
  const rng = mulberry32(288);
  const out: Sample[] = [];
  for (let i = 0; i < 240; i += 1) {
    const dx = rng() * 120 - 60;
    const dy = i % 4 === 0 ? dx : rng() * 120 - 60;
    const dz = i % 2 === 0 ? rng() * 6 - 3 : 0;
    out.push({ gx: FX + dx, gy: FY + dy, gz: FZ + dz });
  }
  return out;
}

/* ───────────────────── 夹具:从 boot.ts 摘真的 cameraAtFocus / syncCamera ───────────────────── */

const BOOT = src('client/src/three/boot.ts');
const FN_START = 'function cameraAtFocus(): IsoCamera {';
const SYNC_START = 'function syncCamera(): void {';
const FN_END = '\n  }\n';

/** 摘出 `cameraAtFocus` 与 `syncCamera`(含两者之间的注释)的原文;锚点各必须恰好一处 */
function cameraFnSources(): { atFocus: string; all: string } {
  eq(count(BOOT, FN_START), 1, `boot.ts 里 ${FN_START} 必须恰好一处`);
  eq(count(BOOT, SYNC_START), 1, `boot.ts 里 ${SYNC_START} 必须恰好一处`);
  const a = BOOT.indexOf(FN_START);
  const atFocusEnd = BOOT.indexOf(FN_END, a);
  const s = BOOT.indexOf(SYNC_START);
  const syncEnd = BOOT.indexOf(FN_END, s);
  ok(a >= 0 && atFocusEnd > a && s > atFocusEnd && syncEnd > s, '摘取区间不自洽:cameraAtFocus 必须在 syncCamera 之前且各自闭合');
  return { atFocus: BOOT.slice(a, atFocusEnd + FN_END.length), all: BOOT.slice(a, syncEnd + FN_END.length) };
}

type CameraFns = { cameraAtFocus: () => IsoCamera; syncCamera: () => void };
type RigFactory = (
  createCameraFn: unknown,
  buildOrthographicCameraFn: unknown,
  pan: { x: number; y: number },
  cameraFocusZ: number,
  isoCam: { zoom: number },
  camera: unknown,
  win: { innerWidth: number; innerHeight: number },
) => CameraFns;

let rigFactory: RigFactory | null = null;
function compileRig(): RigFactory {
  if (rigFactory !== null) return rigFactory;
  const { all } = cameraFnSources();
  /* 参数名与 boot.ts 闭包里的自由变量同名:createCamera / buildOrthographicCamera / pan / cameraFocusZ / isoCam / camera / window */
  const wrapped = `function __rig(createCamera: any, buildOrthographicCamera: any, pan: any, cameraFocusZ: any, isoCam: any, camera: any, window: any) {\n${all}\nreturn { cameraAtFocus, syncCamera };\n}`;
  const js = ts.transpileModule(wrapped, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  rigFactory = new Function(`${js}\nreturn __rig;`)() as RigFactory;
  return rigFactory;
}

interface Rig {
  /** 覆盖层(预警圈 / 蓝图框选)用的逻辑相机:boot.ts 里真的 cameraAtFocus() 的返回值 */
  overlay: IsoCamera;
  /** 渲染相机:boot.ts 里真的 syncCamera() 写完的真 THREE.OrthographicCamera(矩阵已更新) */
  real: any;
}

function makeRig(w: number, h: number, panX: number, panY: number, focusZ: number, zoom: number): Rig {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1024, 4096);
  const fns = compileRig()(
    createCamera,
    buildOrthographicCamera,
    { x: panX, y: panY },
    focusZ,
    { zoom },
    camera,
    { innerWidth: w, innerHeight: h },
  );
  const overlay = fns.cameraAtFocus();
  fns.syncCamera();
  camera.updateMatrixWorld(true);
  return { overlay, real: camera };
}

/* ───────────────────── 1 夹具自检 ───────────────────── */

test('FND288-1 夹具自检:three REVISION 169、真相机无 viewOffset、焦点(含高度)恒落在视口正中 —— 后面所有对拍的前提', () => {
  eq(THREE.REVISION, '169', 'three 版本');
  for (const [w, h] of VIEWPORTS) {
    for (const fz of [0, 1.5]) {
      const rc = realCamOf(logicCam(w, h, 1, 256, 256, fz));
      eq(rc.view, null, `${w}×${h}:真相机不得有 viewOffset(有则焦点不在正中,B 的前提不成立)`);
      const p = realScreen(rc, w, h, 256, 256, fz);
      near(p.x, w / 2, 1e-9, `${w}×${h} focusZ=${fz} 真相机焦点屏幕 x`);
      near(p.y, h / 2, 1e-9, `${w}×${h} focusZ=${fz} 真相机焦点屏幕 y`);
    }
  }
});

/* ───────────────────── (a) 投影 / 反投影逐点对拍 ───────────────────── */

test('FND288-2 行为红因 A·横向 sx:240 个随机格(含 dx=dy / dx≠dy / dz≠0)逐点对拍真相机,残差 < 1e-9 px', () => {
  const s = makeSamples();
  ok(s.filter((p) => p.gx - FX === p.gy - FY).length >= 50, '夹具退化:dx = dy 的点太少');
  ok(s.filter((p) => Math.abs(p.gx - FX - (p.gy - FY)) > 1).length >= 150, '夹具退化:dx ≠ dy 的点太少(横向镜像只在这些点上显)');
  ok(s.filter((p) => p.gz !== FZ).length >= 100, '夹具退化:dz ≠ 0 的点太少');
  for (const zoom of [1, 1.5]) {
    const cam = logicCam(W, H, zoom, FX, FY, FZ);
    const rc = realCamOf(cam);
    let worst = 0;
    let agree = 0;
    let nonZero = 0;
    for (const p of s) {
      const c = projectGridToScreen(p.gx, p.gy, p.gz, cam);
      const r = realScreen(rc, W, H, p.gx, p.gy, p.gz);
      worst = Math.max(worst, Math.abs(c.x - r.x));
      if (Math.abs(r.x - W / 2) > 1e-6) {
        nonZero += 1;
        if (Math.sign(c.x - W / 2) === Math.sign(r.x - W / 2)) agree += 1;
      }
    }
    near(worst, 0, 1e-9, `zoom=${zoom} 横向 sx 最大残差(px);非零点符号一致 ${agree}/${nonZero}`);
  }
});

test('FND288-3 行为红因 B·纵向 sy:同一批点逐点对拍真相机(含 Z 项),残差 < 1e-9 px —— 纵向符号与 Z 项一致、原点在视口正中', () => {
  const s = makeSamples();
  for (const zoom of [1, 1.5]) {
    const cam = logicCam(W, H, zoom, FX, FY, FZ);
    const rc = realCamOf(cam);
    let worst = 0;
    for (const p of s) {
      const c = projectGridToScreen(p.gx, p.gy, p.gz, cam);
      const r = realScreen(rc, W, H, p.gx, p.gy, p.gz);
      worst = Math.max(worst, Math.abs(c.y - r.y));
    }
    near(worst, 0, 1e-9, `zoom=${zoom} 纵向 sy 最大残差(px)`);
  }
});

test('FND288-4 行为·反投影:200 个随机屏幕点 × 随机水平面 gz(含 ≠ focusZ),unprojectScreenToGrid 对拍真相机射线交点,残差 < 1e-9 格', () => {
  const rng = mulberry32(2881);
  for (const zoom of [1, 1.5]) {
    const cam = logicCam(W, H, zoom, FX, FY, FZ);
    const rc = realCamOf(cam);
    let worstX = 0;
    let worstY = 0;
    for (let i = 0; i < 200; i += 1) {
      const sx = rng() * (W + 100) - 50;
      const sy = rng() * (H + 100) - 50;
      const gz = rng() * 5 - 2;
      const c = unprojectScreenToGrid(sx, sy, cam, gz);
      const r = realGround(rc, W, H, sx, sy, gz);
      worstX = Math.max(worstX, Math.abs(c.gx - r.gx));
      worstY = Math.max(worstY, Math.abs(c.gy - r.gy));
    }
    near(worstX, 0, 1e-9, `zoom=${zoom} 反投影 gx 最大残差(格)`);
    near(worstY, 0, 1e-9, `zoom=${zoom} 反投影 gy 最大残差(格)`);
  }
});

test('FND288-5 行为·自洽往返:unproject(project(g)) = g(与真相机无关;只改一半公式的变异会让它红)', () => {
  const cam = logicCam(W, H, 1.5, FX, FY, FZ);
  let worst = 0;
  for (const p of makeSamples()) {
    const s = projectGridToScreen(p.gx, p.gy, p.gz, cam);
    const g = unprojectScreenToGrid(s.x, s.y, cam, p.gz);
    worst = Math.max(worst, Math.abs(g.gx - p.gx), Math.abs(g.gy - p.gy));
  }
  near(worst, 0, 1e-9, '往返最大残差(格)');
});

/* ───────────────────── (b) 覆盖层原点 = 真相机焦点 ───────────────────── */

test('FND288-6 行为红因 B·焦点:boot.ts 真的 cameraAtFocus() 的相机,焦点(含高度)经 projectGridToScreen 必须等于视口中心(W/2, H/2)', () => {
  for (const [w, h] of VIEWPORTS) {
    for (const fz of [0, 1.5]) {
      const rig = makeRig(w, h, 256, 256, fz, 1);
      const p = projectGridToScreen(256, 256, fz, rig.overlay);
      const r = realScreen(rig.real, w, h, 256, 256, fz);
      near(r.x, w / 2, 1e-9, `${w}×${h} 真相机焦点 x(夹具)`);
      near(r.y, h / 2, 1e-9, `${w}×${h} 真相机焦点 y(夹具)`);
      near(p.x, w / 2, 1e-9, `${w}×${h} focusZ=${fz} 覆盖层焦点屏幕 x`);
      near(p.y, h / 2, 1e-9, `${w}×${h} focusZ=${fz} 覆盖层焦点屏幕 y(实际与视口中心差 ${(p.y - h / 2).toFixed(2)} px)`);
    }
  }
});

/* ───────────────────── (c) zoom:蓝图圈数与预警圈 ───────────────────── */

interface CellRangeLike {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const cellsOf = (r: CellRangeLike): number => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);

function realCellRange(rc: any, rect: { x0: number; y0: number; x1: number; y1: number }): CellRangeLike {
  const cs = [
    realGround(rc, W, H, rect.x0, rect.y0, 0),
    realGround(rc, W, H, rect.x1, rect.y0, 0),
    realGround(rc, W, H, rect.x0, rect.y1, 0),
    realGround(rc, W, H, rect.x1, rect.y1, 0),
  ];
  return clampCellRange({
    minX: Math.min(...cs.map((c) => c.gx)),
    maxX: Math.max(...cs.map((c) => c.gx)),
    minY: Math.min(...cs.map((c) => c.gy)),
    maxY: Math.max(...cs.map((c) => c.gy)),
  });
}

/** 探针 3 的那一组:真相机下同一屏幕矩形在 zoom = 1 / 1.5 / 2 / 0.5 圈住的格数 */
const ZOOM_CELLS: ReadonlyArray<readonly [number, number]> = [
  [1, 441],
  [1.5, 225],
  [2, 121],
  [0.5, 1764],
];

test('FND288-7 行为红因 C·蓝图框选:同一屏幕矩形,boot.ts 真的覆盖层口径与真相机口径圈住的格数相等(441 / 225 / 121 / 1764);偏心矩形整个格范围一致', () => {
  const rect = { x0: 120, y0: 380, x1: 270, y1: 560 };
  const off = { x0: 260, y0: 380, x1: 380, y1: 500 };
  for (const [zoom, pinned] of ZOOM_CELLS) {
    const rig = makeRig(W, H, 256, 256, 0, zoom);
    const real = realCellRange(rig.real, rect);
    eq(cellsOf(real), pinned, `zoom=${zoom} 真相机圈住格数(夹具读数,与排查员探针 3 一致)`);
    const code = clampCellRange(screenRectToWorldRect(rect, rig.overlay, 0));
    eq(cellsOf(code), cellsOf(real), `zoom=${zoom} 覆盖层圈住 ${cellsOf(code)} 格 / 真相机 ${cellsOf(real)} 格`);
  }
  const rig = makeRig(W, H, 256, 256, 0, 1.5);
  const realOff = realCellRange(rig.real, off);
  const codeOff = clampCellRange(screenRectToWorldRect(off, rig.overlay, 0));
  eq(
    { x0: codeOff.x0, x1: codeOff.x1, y0: codeOff.y0, y1: codeOff.y1 },
    { x0: realOff.x0, x1: realOff.x1, y0: realOff.y0, y1: realOff.y1 },
    '偏心矩形(玩家右侧)zoom=1.5:覆盖层格范围必须与真相机逐格相同(左右镜像在对称矩形上看不出,在这里显)',
  );
});

function extentOf(pts: ReadonlyArray<{ x: number; y: number }>): { cx: number; cy: number; hw: number; hh: number } {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    cx: (Math.min(...xs) + Math.max(...xs)) / 2,
    cy: (Math.min(...ys) + Math.max(...ys)) / 2,
    hw: (Math.max(...xs) - Math.min(...xs)) / 2,
    hh: (Math.max(...ys) - Math.min(...ys)) / 2,
  };
}

test('FND288-8 行为红因 C·预警圈尺寸:圈心 = 玩家的 CIRCLE,zoom = 1 / 1.5 / 2 / 0.5 下覆盖层半宽 / 半高与真相机之比 = 1', () => {
  for (const [zoom] of ZOOM_CELLS) {
    const rig = makeRig(W, H, 256, 256, 0, zoom);
    const spec: TelegraphSpec = { shape: 'CIRCLE', cx: 256, cy: 256, cz: 0, radius: 3, chargeSec: 1.2, danger: 0.85 };
    const g = buildTelegraph(spec, rig.overlay);
    const real = extentOf(g.outer.map((v) => realScreen(rig.real, W, H, v.x, v.y, v.z)));
    const code = extentOf(g.screenOuter);
    near(code.hw / real.hw, 1, 1e-9, `zoom=${zoom} 半宽比(覆盖层/真相机)`);
    near(code.hh / real.hh, 1, 1e-9, `zoom=${zoom} 半高比(覆盖层/真相机)`);
  }
});

test('FND288-9 行为红因 A+B+C·预警圈落点:圈心偏离玩家的 CIRCLE 与 LINE,四档 zoom 下 screenOuter 逐顶点对拍真相机,残差 < 1e-9 px', () => {
  const specs: TelegraphSpec[] = [
    { shape: 'CIRCLE', cx: 262, cy: 254, cz: 0, radius: 3, chargeSec: 1.2, danger: 0.85 },
    { shape: 'CIRCLE', cx: 253, cy: 261, cz: 0, radius: 2.5, chargeSec: 1.2, danger: 0.5 },
    { shape: 'LINE', cx: 256, cy: 256, cz: 0, radius: 4, length: 8, width: 1.2, facing: 0.7, chargeSec: 1.2, danger: 0.6 },
  ];
  for (const [zoom] of ZOOM_CELLS) {
    const rig = makeRig(W, H, 256, 256, 0, zoom);
    for (const spec of specs) {
      const g = buildTelegraph(spec, rig.overlay);
      eq(g.screenOuter.length, g.outer.length, `${spec.shape} 屏幕顶点数与世界顶点数一致`);
      let worst = 0;
      g.outer.forEach((v, i) => {
        const r = realScreen(rig.real, W, H, v.x, v.y, v.z);
        worst = Math.max(worst, Math.abs(g.screenOuter[i].x - r.x), Math.abs(g.screenOuter[i].y - r.y));
      });
      near(worst, 0, 1e-9, `zoom=${zoom} ${spec.shape}(圈心 ${spec.cx},${spec.cy})最大顶点残差(px)`);
    }
  }
});

/* ───────────────────── 源码钉(与上面的行为红分开读) ───────────────────── */

test('FND288-10 源码钉·cameraAtFocus 里写了 zoom(去注释、折空白后含 `c.zoom = isoCam.zoom;`)', () => {
  const body = fold(strip(cameraFnSources().atFocus));
  ok(/\bc\.zoom = isoCam\.zoom;/.test(body), `cameraAtFocus 必须把 isoCam.zoom 写进覆盖层相机。实际:${body}`);
});

test('FND288-11 源码钉·createCamera 的 originY 不再是 `h * 0.55`(去注释、折空白后)', () => {
  const iso = fold(strip(src('client/src/stage/iso_camera.ts')));
  ok(/originY:/.test(iso), '源码里找不到 originY 的写法(锚点失效)');
  ok(!/originY: h \* 0\.55/.test(iso), 'originY 仍是 h * 0.55:覆盖层原点比 three 画面焦点低 0.05H');
});

test('FND288-12 源码钉·旧说法已改正:iso_camera 头注释的 ⚠ 段与反公式、bounty_marks 与 boot.ts 里「iso_camera 横向符号相反 / 反公式」的说法', () => {
  const iso = src('client/src/stage/iso_camera.ts');
  const bounty = src('client/src/stage/bounty_marks.ts');
  const boot = src('client/src/three/boot.ts');
  ok(!iso.includes('目前实现的横向符号是**反的**'), 'iso_camera.ts 头注释的「目前实现的横向符号是反的」已不成立');
  ok(!iso.includes('代码的横向符号归主代理裁决'), 'iso_camera.ts 头注释的「横向符号归主代理裁决」已不成立');
  ok(!iso.includes('ux = (dx − dy)'), 'iso_camera.ts 里不得再留 ux = (dx − dy) 的反公式说法');
  ok(!iso.includes('纵向 0.55'), 'iso_camera.ts 里「纵向 0.55:上方多留 5%」的 createCamera 注释已与实现不符');
  ok(!bounty.includes('横向符号相反,纵向一致'), 'bounty_marks.ts 里「与 iso_camera 横向符号相反」已不成立');
  ok(!bounty.includes('ux = (dx − dy)'), 'bounty_marks.ts 里不得再留 iso_camera 的反公式说法');
  ok(!boot.includes('ux = (dx−dy)'), 'boot.ts 里不得再留投影式 ux = (dx−dy) 的反公式说法');
});

report('WS-FND-288');

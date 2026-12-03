/**
 * WS-FND-298 · 蓝图拖拽框选在屏幕上没有选区轮廓(G23 ①)
 *
 * ## 缺陷(读码 + grep 复核,本套件把它钉成判据)
 * `ui/blueprint.ts#blueprintOutline`(框选边框的世界四角)在该文件之外**零读者**:`boot.ts` 的蓝图拖拽只把
 * `blueprintSummary(bp)` 写进 `bpSummary`,`ui_binding.ts` 只在顶条画文字 `blueprintNote`。
 * 玩家按住拖拽,画面里没有任何选区轮廓,只有「W×H / 格数」文字。
 *
 * ## 修法与口径
 * 覆盖层(2D canvas,Boss 预警圈那一层)已在 288 对齐到真 three 相机(originY = h × 0.5、`cameraAtFocus` 写 zoom)。
 * 轮廓必须走**同一台** `cameraAtFocus()` 相机、同一个 `projectGridToScreen`,不许另起一套相机换算:
 *  - 纯函数 `blueprintOutlineScreen(bounds, cam, z)`:选区世界四角 → 屏幕多边形;空选区 → `[]`;
 *  - 纯函数 `dragOutlineScreen(rect, cam, z)`:拖拽屏幕矩形 → 与抬手时 `collectBlueprint` 同一套
 *    `screenRectToWorldRect` + `clampCellRange` 取格 → 屏幕多边形;没有拖拽 / 只是点击 → `[]`;
 *  - `UiOverlay.drawBlueprintOutline`:半透明填充 + 描边,只 `moveTo / lineTo`,几何不在画布层重算;
 *  - `boot.ts`:`bpDrag` 存在时每帧用本帧相机算轮廓填进 `UiDrawState.blueprintOutline`;抬手 / 取消 / 切面板后清。
 *
 * ## 判据怎么跑(全部在 Node 里,没有浏览器)
 *  - 真相机 = 项目依赖里的真 three(REVISION 169)+ 生产函数 `buildOrthographicCamera`;覆盖层相机 = `boot.ts` 里真的
 *    `cameraAtFocus()`(从源码摘出、去类型后执行,与 WS-FND-288 同一做法)。轮廓顶点逐点对拍真相机投影,残差 < 1e-6 px;
 *  - 覆盖层绘制:用桩 canvas 上下文(记录每次调用)真的跑 `UiOverlay.drawBlueprintOutline`,读 moveTo / lineTo 的坐标;
 *  - boot.ts / ui_binding.ts 的接线(调用、清除时机)是源码钉:去注释、折叠空白后读代码文本。
 *
 * ## 人为条件
 *  视口 390×844(主)、320×568;焦点取非整数 (100.5, 95.25, 0.75);固定输入,无随机。
 *  这是 Node 里真 three 相机对生产纯函数的数值对拍 + 桩上下文的调用记录,**不是真浏览器像素**。
 *
 * 判据分两类,红因分开读:
 *  行为红 = FND298-2 .. 7(投影 / 面积 / 取格 / 退化 / 画布调用);
 *  源码钉红 = FND298-8 .. 13(draw 顺序、boot 接线、清除时机、读者、旧注释)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-298-blueprint-outline-overlay.test.ts`
 */
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 243 / 281 / 288 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { SIN_PITCH, createCamera, pixelScale, projectGridToScreen, unprojectScreenToGrid, type IsoCamera } from '../client/src/stage/iso_camera.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import * as BP from '../client/src/ui/blueprint.ts';
import { UiOverlay } from '../client/src/three/ui_binding.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const fold = (s: string): string => s.replace(/\s+/g, ' ').trim();
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

type Pt = { x: number; y: number };

/* ───────────────────── 夹具:从 boot.ts 摘真的 cameraAtFocus / syncCamera(与 288 同一做法) ───────────────────── */

const BOOT = src('client/src/three/boot.ts');
const FN_START = 'function cameraAtFocus(): IsoCamera {';
const SYNC_START = 'function syncCamera(): void {';
const FN_END = '\n  }\n';

/** 摘出 `cameraAtFocus` 与 `syncCamera`(含两者之间的注释)的原文;锚点各必须恰好一处 */
function cameraFnSources(): string {
  eq(count(BOOT, FN_START), 1, `boot.ts 里 ${FN_START} 必须恰好一处`);
  eq(count(BOOT, SYNC_START), 1, `boot.ts 里 ${SYNC_START} 必须恰好一处`);
  const a = BOOT.indexOf(FN_START);
  const atFocusEnd = BOOT.indexOf(FN_END, a);
  const s = BOOT.indexOf(SYNC_START);
  const syncEnd = BOOT.indexOf(FN_END, s);
  ok(a >= 0 && atFocusEnd > a && s > atFocusEnd && syncEnd > s, '摘取区间不自洽:cameraAtFocus 必须在 syncCamera 之前且各自闭合');
  return BOOT.slice(a, syncEnd + FN_END.length);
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
  const all = cameraFnSources();
  /* 参数名与 boot.ts 闭包里的自由变量同名:createCamera / buildOrthographicCamera / pan / cameraFocusZ / isoCam / camera / window */
  const wrapped = `function __rig(createCamera: any, buildOrthographicCamera: any, pan: any, cameraFocusZ: any, isoCam: any, camera: any, window: any) {\n${all}\nreturn { cameraAtFocus, syncCamera };\n}`;
  const js = ts.transpileModule(wrapped, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  rigFactory = new Function(`${js}\nreturn __rig;`)() as RigFactory;
  return rigFactory;
}

interface Rig {
  /** 覆盖层(预警圈 / 蓝图轮廓)用的逻辑相机:boot.ts 里真的 cameraAtFocus() 的返回值 */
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

/** 世界格 → 真相机屏幕像素(CSS 像素,右 +、下 +) */
function realScreen(rc: any, w: number, h: number, gx: number, gy: number, gz: number): Pt {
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

/** 多边形有向面积(像素²) */
function shoelace(poly: Pt[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** 点是否在凸多边形内(含边界,容差 eps):所有边的叉积同号 */
function insideConvex(poly: Pt[], p: Pt, eps = 1e-6): boolean {
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross > eps) pos += 1;
    else if (cross < -eps) neg += 1;
  }
  return pos === 0 || neg === 0;
}

const VIEWPORTS: ReadonlyArray<readonly [number, number]> = [
  [390, 844],
  [320, 568],
];
const ZOOMS: readonly number[] = [1, 1.5];
/** 焦点取非整数:整数焦点上「减去焦点」的错误会被抵消 */
const PX = 100.5;
const PY = 95.25;
const FZ = 0.75;

/** 选区表:1×1 / 3×2(闭区间格范围,与 `Blueprint.minX..maxY` 同口径) */
const SELECTIONS: ReadonlyArray<{ name: string; b: { minX: number; minY: number; maxX: number; maxY: number }; cols: number; rows: number }> = [
  { name: '1×1', b: { minX: 100, minY: 95, maxX: 100, maxY: 95 }, cols: 1, rows: 1 },
  { name: '3×2', b: { minX: 99, minY: 95, maxX: 101, maxY: 96 }, cols: 3, rows: 2 },
];

/** 选区的世界四角(顺序 = 左上、右上、右下、左下的格角;`maxX + 1` 才是右边界) */
function worldCorners(b: { minX: number; minY: number; maxX: number; maxY: number }): Array<{ gx: number; gy: number }> {
  return [
    { gx: b.minX, gy: b.minY },
    { gx: b.maxX + 1, gy: b.minY },
    { gx: b.maxX + 1, gy: b.maxY + 1 },
    { gx: b.minX, gy: b.maxY + 1 },
  ];
}

/* ───────────────────── 1 夹具自检 ───────────────────── */

test('FND298-1 夹具自检:three REVISION 169、覆盖层相机(boot 里真的 cameraAtFocus)焦点与真相机同落视口正中、zoom 与 isoCam 同值', () => {
  eq(THREE.REVISION, '169', 'three 版本');
  for (const [w, h] of VIEWPORTS) {
    for (const zoom of ZOOMS) {
      const rig = makeRig(w, h, PX, PY, FZ, zoom);
      eq(rig.real.view, null, `${w}×${h}:真相机不得有 viewOffset`);
      eq(rig.overlay.zoom, zoom, `${w}×${h}:覆盖层相机 zoom 必须等于 isoCam.zoom`);
      const c = projectGridToScreen(PX, PY, FZ, rig.overlay);
      const r = realScreen(rig.real, w, h, PX, PY, FZ);
      near(c.x, w / 2, 1e-9, `${w}×${h} zoom=${zoom} 覆盖层相机焦点 x`);
      near(c.y, h / 2, 1e-9, `${w}×${h} zoom=${zoom} 覆盖层相机焦点 y`);
      near(r.x, w / 2, 1e-9, `${w}×${h} zoom=${zoom} 真相机焦点 x`);
      near(r.y, h / 2, 1e-9, `${w}×${h} zoom=${zoom} 真相机焦点 y`);
    }
  }
});

/* ───────────────────── 2 纯函数·世界角点对拍真相机 ───────────────────── */

test('FND298-2 行为·blueprintOutlineScreen:{zoom 1 / 1.5} × {1×1 / 3×2} × 2 视口,4 个顶点逐点对拍真相机投影(顺序 = 世界四角),残差 < 1e-6 px', () => {
  let rows = 0;
  for (const [w, h] of VIEWPORTS) {
    for (const zoom of ZOOMS) {
      const rig = makeRig(w, h, PX, PY, FZ, zoom);
      for (const sel of SELECTIONS) {
        const out = BP.blueprintOutlineScreen(sel.b, rig.overlay, 0);
        eq(out.length, 4, `${w}×${h} zoom=${zoom} ${sel.name}:轮廓必须是 4 个顶点`);
        const corners = worldCorners(sel.b);
        for (let i = 0; i < 4; i += 1) {
          const r = realScreen(rig.real, w, h, corners[i]!.gx, corners[i]!.gy, 0);
          near(out[i]!.x, r.x, 1e-6, `${w}×${h} zoom=${zoom} ${sel.name} 顶点 ${i} 的屏幕 x`);
          near(out[i]!.y, r.y, 1e-6, `${w}×${h} zoom=${zoom} ${sel.name} 顶点 ${i} 的屏幕 y`);
        }
        rows += 1;
      }
    }
  }
  eq(rows, 8, '表驱动应覆盖 2 视口 × 2 zoom × 2 选区 = 8 行');
});

test('FND298-3 行为·面积:轮廓的屏幕面积 = sin35° · (scale·zoom)² · 列 · 行(随 zoom² 缩放,缺顶点 / 用错 zoom 都会偏)', () => {
  for (const zoom of ZOOMS) {
    const rig = makeRig(390, 844, PX, PY, FZ, zoom);
    const k = pixelScale(rig.overlay);
    for (const sel of SELECTIONS) {
      const area = Math.abs(shoelace(BP.blueprintOutlineScreen(sel.b, rig.overlay, 0)));
      near(area, SIN_PITCH * k * k * sel.cols * sel.rows, 1e-6, `zoom=${zoom} ${sel.name} 屏幕面积(px²)`);
    }
  }
  const a1 = Math.abs(shoelace(BP.blueprintOutlineScreen(SELECTIONS[1]!.b, makeRig(390, 844, PX, PY, FZ, 1).overlay, 0)));
  const a15 = Math.abs(shoelace(BP.blueprintOutlineScreen(SELECTIONS[1]!.b, makeRig(390, 844, PX, PY, FZ, 1.5).overlay, 0)));
  near(a15 / a1, 2.25, 1e-9, 'zoom 1 → 1.5 面积应放大 2.25 倍');
});

/* ───────────────────── 4 纯函数·拖拽矩形 → 轮廓 ───────────────────── */

test('FND298-4 行为·dragOutlineScreen:取格与真相机地面交点独立对拍,轮廓顶点落在整数格线上,且把拖拽矩形的 4 个角全包住', () => {
  const rect = { x0: 120, y0: 260, x1: 300, y1: 520 };
  for (const zoom of ZOOMS) {
    const rig = makeRig(390, 844, PX, PY, FZ, zoom);
    /* 独立期望:拖拽矩形 4 角经**真相机**射线落地,取世界 AABB 再向下取整(与抬手时 clampCellRange 同口径,但不经过覆盖层代码) */
    const g = [
      realGround(rig.real, 390, 844, rect.x0, rect.y0, 0),
      realGround(rig.real, 390, 844, rect.x1, rect.y0, 0),
      realGround(rig.real, 390, 844, rect.x0, rect.y1, 0),
      realGround(rig.real, 390, 844, rect.x1, rect.y1, 0),
    ];
    const x0 = Math.floor(Math.min(...g.map((p) => p.gx)));
    const x1 = Math.floor(Math.max(...g.map((p) => p.gx)));
    const y0 = Math.floor(Math.min(...g.map((p) => p.gy)));
    const y1 = Math.floor(Math.max(...g.map((p) => p.gy)));
    ok((x1 - x0 + 1) * (y1 - y0 + 1) <= BP.MAX_SELECT_CELLS, `前提:zoom=${zoom} 这个矩形不触发裁剪`);

    const out = BP.dragOutlineScreen(rect, rig.overlay, 0);
    eq(out.length, 4, `zoom=${zoom}:轮廓必须是 4 个顶点`);
    const want = worldCorners({ minX: x0, minY: y0, maxX: x1, maxY: y1 });
    for (let i = 0; i < 4; i += 1) {
      const back = realGround(rig.real, 390, 844, out[i]!.x, out[i]!.y, 0);
      near(back.gx, want[i]!.gx, 1e-6, `zoom=${zoom} 顶点 ${i} 落地 gx(真相机反投影)`);
      near(back.gy, want[i]!.gy, 1e-6, `zoom=${zoom} 顶点 ${i} 落地 gy(真相机反投影)`);
      const u = unprojectScreenToGrid(out[i]!.x, out[i]!.y, rig.overlay, 0);
      near(u.gx, Math.round(u.gx), 1e-9, `zoom=${zoom} 顶点 ${i} 的 gx 应是整数格线`);
      near(u.gy, Math.round(u.gy), 1e-9, `zoom=${zoom} 顶点 ${i} 的 gy 应是整数格线`);
    }
    for (const c of [{ x: rect.x0, y: rect.y0 }, { x: rect.x1, y: rect.y0 }, { x: rect.x1, y: rect.y1 }, { x: rect.x0, y: rect.y1 }]) {
      ok(insideConvex(out, c), `zoom=${zoom}:拖拽矩形的角 (${c.x},${c.y}) 必须落在轮廓之内(轮廓是世界 AABB,天然包住菱形)`);
    }
  }
});

/* ───────────────────── 5 退化 / 裁剪 ───────────────────── */

test('FND298-5 行为·退化不画:没有拖拽 / 只是点击(< MIN_DRAG_PX)/ 任一轴过小 / 空选区 ⇒ [];有效拖拽非空', () => {
  const rig = makeRig(390, 844, PX, PY, FZ, 1.5);
  eq(BP.dragOutlineScreen(null, rig.overlay, 0).length, 0, 'rect = null(没有拖拽)不画');
  eq(BP.dragOutlineScreen({ x0: 200, y0: 300, x1: 203, y1: 303 }, rig.overlay, 0).length, 0, '3×3 px 的点击不画');
  eq(BP.dragOutlineScreen({ x0: 200, y0: 300, x1: 400, y1: 302 }, rig.overlay, 0).length, 0, '纵向只有 2 px 的横条不画(isDrag 要求两轴都够)');
  eq(BP.dragOutlineScreen({ x0: 200, y0: 300, x1: 202, y1: 500 }, rig.overlay, 0).length, 0, '横向只有 2 px 的竖条不画');
  eq(BP.blueprintOutlineScreen({ minX: 5, minY: 5, maxX: 4, maxY: 5 }, rig.overlay, 0).length, 0, 'maxX < minX 的空选区不画');
  eq(BP.blueprintOutlineScreen({ minX: 5, minY: 5, maxX: 5, maxY: 4 }, rig.overlay, 0).length, 0, 'maxY < minY 的空选区不画');
  eq(BP.dragOutlineScreen({ x0: 100, y0: 100, x1: 160, y1: 160 }, rig.overlay, 0).length, 4, '一个有效拖拽必须画出 4 个顶点');
  /* 反向拖拽(右下 → 左上)与正向同一个轮廓:normalizeScreenRect 在内部 */
  const fwd = BP.dragOutlineScreen({ x0: 100, y0: 100, x1: 260, y1: 300 }, rig.overlay, 0);
  const rev = BP.dragOutlineScreen({ x0: 260, y0: 300, x1: 100, y1: 100 }, rig.overlay, 0);
  eq(fwd, rev, '反向拖拽必须得到同一个轮廓');
});

test('FND298-6 行为·超上限按 clampCellRange 居中裁剪:全屏拖拽(zoom 0.5)的轮廓恰好 64×64 格,面积 = sin35° · k² · 4096', () => {
  const rig = makeRig(390, 844, PX, PY, FZ, 0.5);
  const out = BP.dragOutlineScreen({ x0: 0, y0: 0, x1: 390, y1: 844 }, rig.overlay, 0);
  eq(out.length, 4, '裁剪后仍是 4 个顶点');
  const k = pixelScale(rig.overlay);
  near(Math.abs(shoelace(out)), SIN_PITCH * k * k * 64 * 64, 1e-6, '裁剪成 64×64 格的屏幕面积');
  /* 与抬手时收集的是同一块:同一矩形、同一相机,collectBlueprint 的范围与轮廓一致 */
  const world = BP.screenRectToWorldRect({ x0: 0, y0: 0, x1: 390, y1: 844 }, rig.overlay, 0);
  const range = BP.clampCellRange(world);
  eq(range.clipped, true, '前提:这个矩形确实被裁剪');
  const bp = BP.collectBlueprint(range, () => 0, []);
  eq(bp.area, 4096, '收集到的面积 = 轮廓面积对应的格数');
});

/* ───────────────────── 7 覆盖层绘制(桩上下文) ───────────────────── */

type Call = [string, ...unknown[]];

/** 造一个 UiOverlay:桩 document / window 只在构造期间存在,构造完立刻撤掉;上下文是记录一切调用的 Proxy */
function stubOverlay(): { ui: UiOverlay; calls: Call[] } {
  const calls: Call[] = [];
  const ctx = new Proxy({}, {
    get: (_t: object, name: string | symbol) => (...args: unknown[]): void => { calls.push([String(name), ...args]); },
    set: (_t: object, name: string | symbol, value: unknown): boolean => { calls.push([`set:${String(name)}`, value]); return true; },
  });
  const canvas = { style: { cssText: '', width: '', height: '' }, id: '', width: 0, height: 0, getContext: (): unknown => ctx };
  const g = globalThis as unknown as { document?: unknown; window?: unknown };
  g.document = { createElement: (): unknown => canvas };
  g.window = { innerWidth: 390, innerHeight: 844, devicePixelRatio: 1 };
  try {
    const ui = new UiOverlay({ appendChild: (): void => undefined } as unknown as HTMLElement);
    calls.length = 0;
    return { ui, calls };
  } finally {
    delete g.document;
    delete g.window;
  }
}

function drawOutline(poly: Pt[]): Call[] {
  const { ui, calls } = stubOverlay();
  (ui as unknown as { drawBlueprintOutline: (s: unknown) => void }).drawBlueprintOutline({ blueprintOutline: poly });
  return calls;
}

test('FND298-7 行为·UiOverlay.drawBlueprintOutline:4 点 ⇒ moveTo 首点 + lineTo 其余 + 闭合 + 填充 + 描边(坐标原样),save/restore 配平;< 3 点什么都不画', () => {
  const poly: Pt[] = [{ x: 10.5, y: 20.25 }, { x: 110.5, y: 70.25 }, { x: 60.5, y: 170.25 }, { x: -40.5, y: 120.25 }];
  const calls = drawOutline(poly);
  const names = calls.map((c) => c[0]);
  eq(calls.filter((c) => c[0] === 'moveTo').map((c) => [c[1], c[2]]), [[10.5, 20.25]], '只有一次 moveTo,且是首点');
  eq(calls.filter((c) => c[0] === 'lineTo').map((c) => [c[1], c[2]]), [[110.5, 70.25], [60.5, 170.25], [-40.5, 120.25]], 'lineTo 依次是其余三点,坐标原样');
  ok(names.includes('closePath'), '必须闭合路径');
  ok(names.includes('fill'), '必须有半透明填充');
  ok(names.includes('stroke'), '必须有描边');
  ok(names.indexOf('fill') < names.indexOf('stroke'), '描边在填充之上(先 fill 后 stroke)');
  eq(count(names.join(','), 'save'), count(names.join(','), 'restore'), 'save / restore 必须配平');
  const fillStyle = calls.find((c) => c[0] === 'set:fillStyle');
  ok(fillStyle !== undefined && /^rgba\(/.test(String(fillStyle[1])), '填充必须是半透明 rgba');
  /* 只验 rgba( 前缀会放过「alpha = 0 的看不见的填充」(改坏验证 D05 暴露):解析 alpha,逐个钉死 */
  const alphaOf = (v: unknown): number => {
    const m = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)$/.exec(String(v));
    return m === null ? Number.NaN : Number(m[1]);
  };
  const fillA = alphaOf(fillStyle?.[1]);
  const strokeStyle = calls.find((c) => c[0] === 'set:strokeStyle');
  const strokeA = alphaOf(strokeStyle?.[1]);
  const lineWidth = calls.find((c) => c[0] === 'set:lineWidth');
  ok(fillA > 0 && fillA < 1, `填充 alpha 必须在 (0,1) 之内(半透明且看得见),实际 ${fillA}`);
  ok(strokeA > fillA && strokeA <= 1, `描边 alpha 必须大于填充 alpha 且 ≤ 1(轮廓比填充醒目),实际 描边 ${strokeA} / 填充 ${fillA}`);
  ok(lineWidth !== undefined && Number(lineWidth[1]) >= 1, `描边线宽必须 ≥ 1 px,实际 ${lineWidth === undefined ? '未设置' : String(lineWidth[1])}`);
  for (const small of [[], poly.slice(0, 2)]) {
    const none = drawOutline(small).map((c) => c[0]);
    ok(!none.some((n) => n === 'moveTo' || n === 'lineTo' || n === 'fill' || n === 'stroke'), `${small.length} 个顶点不得有任何绘制调用`);
  }
});

/* ───────────────────── 8-13 源码钉 ───────────────────── */

test('FND298-8 源码钉·ui_binding:UiDrawState 有 blueprintOutline;draw() 在预警圈之后、面板之前调用 drawBlueprintOutline', () => {
  const raw = src('client/src/three/ui_binding.ts');
  const code = strip(raw);
  ok(/blueprintOutline:\s*\{\s*x:\s*number;\s*y:\s*number\s*\}\[\];/.test(code), 'UiDrawState 必须声明 blueprintOutline: { x: number; y: number }[]');
  const start = code.indexOf('draw(s: UiDrawState): void {');
  ok(start >= 0, '找不到 draw()');
  const end = code.indexOf('\n  }\n', start);
  const body = code.slice(start, end);
  const tg = body.indexOf('this.drawTelegraphRing(s, a);');
  const bp = body.indexOf('this.drawBlueprintOutline(s);');
  const inv = body.indexOf('this.drawInventory(s, a);');
  ok(tg >= 0 && bp >= 0 && inv >= 0, 'draw() 必须调用 drawTelegraphRing / drawBlueprintOutline / drawInventory');
  ok(tg < bp && bp < inv, '顺序必须是 预警圈 → 蓝图轮廓 → 面板(轮廓属于世界,画在面板之下)');
  eq(count(code, 'this.drawBlueprintOutline('), 1, 'drawBlueprintOutline 只在 draw() 里调用一次');
});

test('FND298-9 源码钉·boot.ts 接线:每帧用 cameraAtFocus() 与 bpDrag 算轮廓填进 st.blueprintOutline,在 ui.draw(st) 之前;不另起相机;选区不存在时默认空', () => {
  const code = fold(strip(BOOT));
  ok(/import \{[^}]*\bdragOutlineScreen\b[^}]*\} from '\.\.\/ui\/blueprint\.ts';/.test(code), 'boot.ts 必须从 ../ui/blueprint.ts 引入 dragOutlineScreen');
  eq(count(code, 'dragOutlineScreen('), 1, 'dragOutlineScreen 在 boot.ts 里只调用一次');
  ok(/st\.blueprintOutline = dragOutlineScreen\(bpDrag, cameraAtFocus\(\)\);/.test(code), '必须是 st.blueprintOutline = dragOutlineScreen(bpDrag, cameraAtFocus());(同一台覆盖层相机,选区来自 bpDrag)');
  ok(code.indexOf('st.blueprintOutline = dragOutlineScreen(') < code.indexOf('ui.draw(st);'), '轮廓必须在 ui.draw(st) 之前填入');
  eq(count(code, 'createCamera('), 2, 'boot.ts 里 createCamera 只许两处(isoCam 初值 + cameraAtFocus),轮廓不许另起一台相机');
  ok(/blueprintOutline: \[\]/.test(code), 'uiState() 的字面量里 blueprintOutline 默认是 [](没有选区 ⇒ 不画)');
});

test('FND298-10 源码钉·抬手 / 取消清选区:onUiPointerUp 在 if (bpDrag) 块之外无条件 bpDrag = null;pointerup 与 pointercancel 都走 onPointerUp ⇒ onUiPointerUp', () => {
  const start = BOOT.indexOf('const onUiPointerUp = (): void => {');
  ok(start >= 0, '找不到 onUiPointerUp');
  const end = BOOT.indexOf('\n  };\n', start);
  const body = fold(strip(BOOT.slice(start, end)));
  ok(/if \(bpDrag\) \{.*?if \(isDrag\(rect\)\) \{.*?\} \} bpDrag = null;/.test(body), 'bpDrag = null 必须在 if (bpDrag) { … } 之外(点击 / 小拖拽也要清)');
  const code = fold(strip(BOOT));
  ok(/const onPointerUp = \(\): void => \{ onUiPointerUp\(\); drag = null; \};/.test(code), 'onPointerUp 必须先调 onUiPointerUp()');
  ok(code.includes("window.addEventListener('pointerup', onPointerUp);"), 'pointerup 必须走 onPointerUp');
  ok(code.includes("window.addEventListener('pointercancel', onPointerUp);"), 'pointercancel(手势被系统打断)也必须走 onPointerUp');
});

test('FND298-11 源码钉·切面板清选区:落指时记 bpDragSeq = uiFsm.transitionSeq,每帧在算轮廓前若迁移序号变了就 bpDrag = null', () => {
  const code = fold(strip(BOOT));
  eq(count(code, 'bpDragSeq = uiFsm.transitionSeq;'), 1, '落指时必须记下面板迁移序号(恰好一处)');
  ok(/let bpDragSeq = 0;/.test(code), '必须声明 let bpDragSeq');
  const guard = code.indexOf('if (bpDrag !== null && uiFsm.transitionSeq !== bpDragSeq) bpDrag = null;');
  ok(guard >= 0, '缺少「面板迁移过 ⇒ 清选区」的守卫');
  ok(guard < code.indexOf('st.blueprintOutline = dragOutlineScreen('), '守卫必须在算轮廓之前');
  ok(code.indexOf('bpDragSeq = uiFsm.transitionSeq;') < code.indexOf('bpDrag = { x0: e.clientX'), '记序号必须在建 bpDrag 之前或同处的落指分支里');
});

test('FND298-12 源码钉·blueprintOutline 有读者:blueprintOutlineScreen 调它再交 projectGridToScreen,新函数里没有自己的相机公式;全 client/src 的读者 ≥ 1', () => {
  const raw = src('client/src/ui/blueprint.ts');
  const code = strip(raw);
  const start = code.indexOf('export function blueprintOutlineScreen(');
  ok(start >= 0, 'blueprint.ts 必须导出 blueprintOutlineScreen');
  const end = code.indexOf('\n}\n', start);
  const body = fold(code.slice(start, end));
  ok(/blueprintOutline\(bp, z\)/.test(body), 'blueprintOutlineScreen 必须调用 blueprintOutline(bp, z)(它有读者了)');
  ok(body.includes('projectGridToScreen('), '必须走 iso_camera 的 projectGridToScreen(288 对齐过的口径)');
  const dragStart = code.indexOf('export function dragOutlineScreen(');
  ok(dragStart >= 0, 'blueprint.ts 必须导出 dragOutlineScreen');
  const dragBody = fold(code.slice(dragStart, code.indexOf('\n}\n', dragStart)));
  for (const [name, text] of [['blueprintOutlineScreen', body], ['dragOutlineScreen', dragBody]] as const) {
    ok(!/Math\.(sin|cos)|COS_AZ|SIN_AZ|SIN_PITCH|COS_PITCH|originX|originY|viewportW|viewportH/.test(text), `${name} 里不许出现自己的相机公式 / 原点 / 视口`);
  }
  ok(/isDrag\(rect\)/.test(dragBody), 'dragOutlineScreen 必须用 isDrag 滤掉点击');
  ok(/clampCellRange\(/.test(dragBody) && /screenRectToWorldRect\(/.test(dragBody), 'dragOutlineScreen 必须与抬手时同一套 screenRectToWorldRect + clampCellRange 取格');
  /* 全仓读者:去注释后,除定义那一行外还有 blueprintOutline( 的调用 */
  let readers = 0;
  for (const f of readdirSync(new URL('../client/src', import.meta.url), { recursive: true }) as string[]) {
    if (!f.endsWith('.ts')) continue;
    const t = strip(readFileSync(new URL(`../client/src/${f}`, import.meta.url), 'utf8'));
    readers += count(t, 'blueprintOutline(') - count(t, 'function blueprintOutline(');
  }
  ok(readers >= 1, `blueprintOutline 在 client/src 里的读者数 = ${readers},必须 ≥ 1(修前 0)`);
});

test('FND298-13 源码钉·旧说法已改正:blueprint.ts 不再写「装配层画虚线框用」(真正的读者是覆盖层),boot.ts 头注释提到轮廓', () => {
  const bp = src('client/src/ui/blueprint.ts');
  ok(!bp.includes('装配层画虚线框用'), 'blueprint.ts 里「装配层画虚线框用」与现实不符(没有任何装配层读它)');
  ok(bp.includes('覆盖层'), 'blueprint.ts 里 blueprintOutline 的说明必须指向覆盖层这个真实读者');
  /* 只验「全文含选区轮廓」会被 boot.ts 别处的注释喂饱(改坏验证 F02 暴露):必须读头注释里 blueprint 那一行本身 */
  const headLines = BOOT.split('\n').filter((l) => /^ \*\s+blueprint\s+→/.test(l));
  eq(headLines.length, 1, 'boot.ts 头注释里「blueprint      → …」那一行必须恰好一处');
  ok(headLines[0]!.includes('选区轮廓'), `boot.ts 头注释里 blueprint 一行必须提到选区轮廓,实际:${headLines[0]}`);
});

report('WS-FND-298');

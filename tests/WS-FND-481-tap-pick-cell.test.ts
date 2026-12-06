/**
 * WS-FND-481 · 触屏点地:屏幕点 → 格子(G10 剩项「点地放置」的换算那一半)。
 *
 * 纯逻辑在 `client/src/ui/tap_pick.ts`:
 *   `cameraFromSummary(summary)`  用 `boot.summary()` 已有的四项(`cameraFocus` / `zoom` / `cameraFocusZ` / `viewport`)
 *                                还原一台与 `boot.ts#cameraAtFocus()` 同口径的逻辑相机(不改 boot.ts);
 *   `cellAtScreen(sx, sy, cam, groundZOf)`  沿视线从最高一层往下逐层反投影,第一根「地面不低于本层」的地形柱就是被点中的格。
 * 守三件事:
 *   1 相机还原不漏项:漏写 `focusZ` / `zoom` 在 WS-FND-48 / 288 各出过一次(画面与换算差半格到一倍),这里逐项钉;
 *   2 台地 / 深坑上的点按「看到的那一格」算,而不是一律按 gz = 0 反投影(后者在台地上会差约一格对角);
 *   3 换算只复用 `iso_camera.ts` 的 `unprojectScreenToGrid` / `createCamera`,不另写一套三角函数(源码钉)。
 *
 * 改前(基线):`ui/tap_pick.ts` 不存在 ⇒ 本套件红(顶层动态 import 收集,红成 ✗ 行而不是崩溃)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-481-tap-pick-cell.test.ts`
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ZOOM_LEVELS, createCamera, projectGridToScreen, unprojectScreenToGrid, unprojectToGround, type IsoCamera,
} from '../client/src/stage/iso_camera.ts';

interface Cell { x: number; y: number }
interface Api {
  cameraFromSummary: (s: unknown) => IsoCamera | null;
  cellAtScreen: (sx: number, sy: number, cam: IsoCamera, groundZOf: (cx: number, cy: number) => number) => Cell | null;
}
const MOD_PATH = '../client/src/ui/tap_pick.ts';
const mod: Api | null = await import(MOD_PATH).then((m) => m as Api, () => null);
function need(): Api {
  if (mod === null) throw new Error('client/src/ui/tap_pick.ts 不存在(改前代码没有点地换算)');
  return mod;
}
/* 读不到源文件(改前没有这个文件)⇒ null,由 FND481-9 报成 ✗ 行;顶层直接抛 ENOENT 会让整个套件崩溃而没有汇总行。 */
const src: string | null = (() => {
  try { return readFileSync(new URL(MOD_PATH, import.meta.url), 'utf8'); } catch { return null; }
})();

const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const summaryOf = (fx: number, fy: number, zoom: number, fz: number, w: number, h: number) => ({
  cameraFocus: { x: fx, y: fy }, zoom, cameraFocusZ: fz, viewport: [w, h],
});
/** 期望的相机:与 `boot.ts#cameraAtFocus()` 同一写法(createCamera + 三个焦点分量 + zoom),期望值不从实现取。 */
const expectCam = (fx: number, fy: number, zoom: number, fz: number, w: number, h: number): IsoCamera => {
  const c = createCamera(w, h);
  c.focusX = fx; c.focusY = fy; c.focusZ = fz; c.zoom = zoom;
  return c;
};
const flat = (): number => 0;

test('FND481-1 相机还原与 boot 的 cameraAtFocus 同口径:焦点 x / y / z、缩放、视口四项一个不漏(逐字段深比)', () => {
  const m = need();
  const got = m.cameraFromSummary(summaryOf(123.4, 45.6, 1.5, 0.5, 390, 844));
  eq(got, expectCam(123.4, 45.6, 1.5, 0.5, 390, 844), '竖屏触屏默认缩放 1.5、焦点抬高 0.5');
  eq(m.cameraFromSummary(summaryOf(10, 20, 1, 0, 844, 390)), expectCam(10, 20, 1, 0, 844, 390), '横屏、缩放 1、z = 0');
  /* 逐项各改一个值,读数必须跟着变:漏写任何一项的实现会在这里露馅。 */
  const base = m.cameraFromSummary(summaryOf(50, 60, 1.25, 1, 400, 800))!;
  eq(m.cameraFromSummary(summaryOf(51, 60, 1.25, 1, 400, 800))!.focusX, 51, 'focusX 跟着变');
  eq(m.cameraFromSummary(summaryOf(50, 61, 1.25, 1, 400, 800))!.focusY, 61, 'focusY 跟着变');
  eq(m.cameraFromSummary(summaryOf(50, 60, 1.25, 2, 400, 800))!.focusZ, 2, 'focusZ 跟着变');
  eq(m.cameraFromSummary(summaryOf(50, 60, 2, 1, 400, 800))!.zoom, 2, 'zoom 跟着变');
  eq(m.cameraFromSummary(summaryOf(50, 60, 1.25, 1, 500, 800))!.originX, 250, '视口宽跟着变(原点 = 宽 / 2)');
  eq(m.cameraFromSummary(summaryOf(50, 60, 1.25, 1, 400, 900))!.originY, 450, '视口高跟着变(原点 = 高 / 2)');
  eq([base.focusX, base.focusY, base.focusZ, base.zoom], [50, 60, 1, 1.25], '基准读数');
});

test('FND481-2 读数不全 / 不是有限数 / 缩放或视口非正 ⇒ null(不猜相机,调用方退回基线)', () => {
  const m = need();
  const good = summaryOf(50, 60, 1.5, 0, 390, 844);
  const bads: [string, unknown][] = [
    ['undefined', undefined], ['null', null], ['空对象', {}], ['字符串', 'cam'],
    ['缺 cameraFocus', { ...good, cameraFocus: undefined }],
    ['focus.x = NaN', { ...good, cameraFocus: { x: Number.NaN, y: 60 } }],
    ['focus.y = Infinity', { ...good, cameraFocus: { x: 50, y: Number.POSITIVE_INFINITY } }],
    ['缺 zoom', { ...good, zoom: undefined }],
    ['zoom = 0', { ...good, zoom: 0 }],
    ['zoom < 0', { ...good, zoom: -1 }],
    ['zoom = NaN', { ...good, zoom: Number.NaN }],
    ['缺 cameraFocusZ', { ...good, cameraFocusZ: undefined }],
    ['cameraFocusZ = NaN', { ...good, cameraFocusZ: Number.NaN }],
    ['缺 viewport', { ...good, viewport: undefined }],
    ['viewport 只有一项', { ...good, viewport: [390] }],
    ['viewport 宽 = 0', { ...good, viewport: [0, 844] }],
    ['viewport 高 < 0', { ...good, viewport: [390, -5] }],
    ['viewport 含 NaN', { ...good, viewport: [390, Number.NaN] }],
  ];
  for (const [name, s] of bads) eq(m.cameraFromSummary(s), null, `${name} ⇒ null`);
  ok(m.cameraFromSummary(good) !== null, '对照:完整读数不是 null');
});

test('FND481-3 平地往返:格心投影到屏幕再换算回来,13×13 格 × 6 档缩放 × 竖横两种视口全部命中原格', () => {
  const m = need();
  let checked = 0;
  for (const [w, h] of [[390, 844], [844, 390]] as const) {
    for (const zoom of ZOOM_LEVELS) {
      const cam = m.cameraFromSummary(summaryOf(96.3, 96.8, zoom, 0, w, h))!;
      for (let dy = -6; dy <= 6; dy += 1) {
        for (let dx = -6; dx <= 6; dx += 1) {
          const cx = 96 + dx;
          const cy = 96 + dy;
          const p = projectGridToScreen(cx + 0.5, cy + 0.5, 0, cam);
          eq(m.cellAtScreen(p.x, p.y, cam, flat), { x: cx, y: cy }, `${w}×${h} zoom ${zoom} 格 (${cx},${cy})`);
          checked += 1;
        }
      }
    }
  }
  eq(checked, 2 * 6 * 169, '防空转:循环里的断言必须走满');
});

test('FND481-4 相机焦点抬高(跳跃中 focusZ ≠ 0)时仍往返一致:漏写 focusZ 的还原会整体偏格', () => {
  const m = need();
  for (const fz of [0.5, 1, 2, -1]) {
    const cam = m.cameraFromSummary(summaryOf(96.5, 96.5, 1.5, fz, 390, 844))!;
    for (const [cx, cy] of [[96, 96], [99, 94], [93, 100], [97, 97]] as const) {
      const p = projectGridToScreen(cx + 0.5, cy + 0.5, 0, cam);
      eq(m.cellAtScreen(p.x, p.y, cam, flat), { x: cx, y: cy }, `focusZ=${fz} 格 (${cx},${cy})`);
    }
  }
  /* 对照:同一个屏幕点,focusZ 不同给出的格不同 ⇒ 上面的往返不是恒真。 */
  const a = m.cameraFromSummary(summaryOf(96.5, 96.5, 1.5, 0, 390, 844))!;
  const b = m.cameraFromSummary(summaryOf(96.5, 96.5, 1.5, 1, 390, 844))!;
  const pa = projectGridToScreen(99.5, 94.5, 0, a);
  ok(JSON.stringify(m.cellAtScreen(pa.x, pa.y, a, flat)) !== JSON.stringify(m.cellAtScreen(pa.x, pa.y, b, flat)), 'focusZ 0 与 1 对同一屏幕点读数不同');
});

test('FND481-5 台地(z = 1 / 2)上的格按「看到的那一格」算,不是一律按 gz = 0 反投影', () => {
  const m = need();
  const cam = m.cameraFromSummary(summaryOf(100.5, 100.5, 1.5, 0, 390, 844))!;
  for (const z of [1, 2]) {
    const raised = (cx: number, cy: number): number => (cx === 100 && cy === 100 ? z : 0);
    const p = projectGridToScreen(100.5, 100.5, z, cam);
    eq(m.cellAtScreen(p.x, p.y, cam, raised), { x: 100, y: 100 }, `台地 z=${z} 的顶面中心 ⇒ 点中台地那一格`);
    /* 对照:按平地反投影会落到别的格(差约 z 格对角)——没有这条,上面的断言可能被「恰好同格」蒙过去。 */
    const g = unprojectToGround(p.x, p.y, cam);
    ok(Math.floor(g.gx) !== 100 || Math.floor(g.gy) !== 100, `对照:z=${z} 时 gz=0 反投影落在 (${Math.floor(g.gx)},${Math.floor(g.gy)}),不是 (100,100)`);
  }
});

test('FND481-6 深坑(z = -1)里的格:坑够大时点坑底按坑底算;坑沿(z = 0)挡住的点按坑沿算', () => {
  const m = need();
  const cam = m.cameraFromSummary(summaryOf(102.5, 102.5, 1.5, 0, 390, 844))!;
  const pit = (cx: number, cy: number): number => (cx >= 100 && cx <= 104 && cy >= 100 && cy <= 104 ? -1 : 0);
  const p = projectGridToScreen(102.5, 102.5, -1, cam);
  eq(m.cellAtScreen(p.x, p.y, cam, pit), { x: 102, y: 102 }, '5×5 深坑正中 ⇒ 点中坑底中心格');
  /* 一格宽的窄沟:沟底被两侧坑沿的视线挡住,点到的是沿上那一格,不是沟底(与画面一致:看不到的格点不到)。 */
  const ditch = (cx: number, cy: number): number => (cx === 102 && cy === 102 ? -1 : 0);
  const q = projectGridToScreen(102.5, 102.5, -1, cam);
  const got = m.cellAtScreen(q.x, q.y, cam, ditch)!;
  ok(!(got.x === 102 && got.y === 102), `窄沟沟底被沿挡住 ⇒ 不返回沟底格(实得 (${got.x},${got.y}))`);
});

test('FND481-7 遮挡:台地在视线前方挡住的平地格,点它点中的是台地(第一根地形柱)', () => {
  const m = need();
  const cam = m.cameraFromSummary(summaryOf(100.5, 100.5, 1.5, 0, 390, 844))!;
  const target = projectGridToScreen(100.5, 100.5, 0, cam);
  const hit2 = unprojectScreenToGrid(target.x, target.y, cam, 2);
  const blocker = { x: Math.floor(hit2.gx), y: Math.floor(hit2.gy) };
  ok(blocker.x !== 100 || blocker.y !== 100, '前提:z=2 平面上的落点不是目标格本身');
  const world = (cx: number, cy: number): number => (cx === blocker.x && cy === blocker.y ? 2 : 0);
  eq(m.cellAtScreen(target.x, target.y, cam, world), blocker, '视线先穿过 z=2 的台地柱 ⇒ 点中台地');
  /* 对照:没有台地时同一个点点中的是目标格。 */
  eq(m.cellAtScreen(target.x, target.y, cam, flat), { x: 100, y: 100 }, '对照:没有台地 ⇒ 点中目标格');
});

test('FND481-8 坏输入:屏幕坐标非有限 ⇒ null;地面高度读口给 NaN / 无穷按 0 算(块没到的格)', () => {
  const m = need();
  const cam = m.cameraFromSummary(summaryOf(96.5, 96.5, 1.5, 0, 390, 844))!;
  eq(m.cellAtScreen(Number.NaN, 400, cam, flat), null, 'sx = NaN');
  eq(m.cellAtScreen(200, Number.POSITIVE_INFINITY, cam, flat), null, 'sy = Infinity');
  const p = projectGridToScreen(98.5, 95.5, 0, cam);
  const unknown = (): number => Number.NaN;
  eq(m.cellAtScreen(p.x, p.y, cam, unknown), { x: 98, y: 95 }, '高度读口给 NaN ⇒ 按平地(与 boot 里 `zAt.get(..) ?? 0` 同口径)');
  const inf = (): number => Number.POSITIVE_INFINITY;
  eq(m.cellAtScreen(p.x, p.y, cam, inf), { x: 98, y: 95 }, '高度读口给 Infinity ⇒ 同样按平地');
});

test('FND481-9 源码钉:换算只复用 iso_camera 的反投影与建相机,不另写三角函数;不依赖 three / net 之外的层', () => {
  if (src === null) throw new Error('client/src/ui/tap_pick.ts 不存在(改前代码没有点地换算)');
  const code = strip(src);
  ok(code.includes('unprojectScreenToGrid('), '用的是 iso_camera 的 unprojectScreenToGrid');
  ok(code.includes('createCamera('), '相机用 iso_camera 的 createCamera 建');
  ok(!/Math\.(cos|sin|tan|atan2?)\(/.test(code), '不自己算三角函数(第二套投影)');
  ok(!/\bCOS_AZ\b|\bSIN_AZ\b|\bCOS_PITCH\b|\bSIN_PITCH\b/.test(code), '不自己拼投影常量');
  const imports = [...code.matchAll(/from '(\.[^']+)'/g)].map((x) => x[1]!);
  ok(imports.length >= 1, '前提:读得到 import');
  for (const p of imports) ok(/^\.\.\/(stage|net)\/|^\.\//.test(p), `import ${p} 只准落在 stage / net / 本目录(WS-FND-244 边表:ui 不依赖 three)`);
});

report('WS-FND-481');

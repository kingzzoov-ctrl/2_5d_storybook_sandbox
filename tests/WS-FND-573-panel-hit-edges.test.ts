/**
 * WS-FND-573 · 触屏面板命中(`ui/panel_hit.ts`)里「WS-FND-166 只在格子中心点上断言、没碰边界与分支」的部分。
 *
 * 为什么单拎出来测:166 对每个可点部件只点了**中心**,命中矩形的边、标签条按 x 落到第几档、分页条左右半、
 * 页码换算成线上格号、画架的 inBounds 闸、模式面板的 `undefined` 行、`hitUiPanel` 对「没打开的面板」一律 none、
 * `uiConsumesPoint` 的第一道闸(部件命中即算 UI:配方树开着点背包格)没有断言,第二道闸(容器矩形)只有面板内 / 面板外的中心点断言,
 * 边与行数(模式面板)都不碰。它们错了玩家屏幕上就是:
 *   · 点分类标签落到隔壁类别,翻页按钮左右反了;
 *   · 第 2 页点第一格拿到第 1 页的物品(`160` 写成字面量,与 `inventory.ts#SLOTS_PER_PAGE` 碰巧相等);
 *   · 点在画布外一格却画上了像素,点工具条分界线落到错的按钮(撤销 / 重做 / 清空);
 *   · 配方树开着时点背包格,摇杆与世界拖动一起吃掉这一下(单指拖背包 = 一边走)。
 *
 * 守住的是九条语义:
 *   1. `inRect` 是半开区间:含左 / 含上、不含右 / 不含下,共用边只归右邻 / 下邻;
 *   2. 标签条按 x 平分:每档的左缘 / 中点 / 右缘内侧落在自己那一档,条外是 none,档数多到右缘夹取时落在末档;
 *   3. 分页条:左半 -1、右半 +1,正中点归右半;
 *   4. 格子:`slot = trunc(max(0, page)) * SLOTS_PER_PAGE + indexInPage`,列边界归右邻,网格两侧留白与标题栏是 none;
 *   5. 画架:像素下标 = floor(偏移 / 图素边长),`inBounds` 为假就是 none,工具条三等分边界归右邻;
 *   6. 音高砖 / 模式面板行:共用边归后者,末砖右缘与末行下缘是 none;`modeOfRow` 给 `undefined` 就是 none;
 *   7. `hitUiPanel` 只对打开的面板命中;背包与音高吃**绘制缓存**的布局,画架与模式面板按视口现算;
 *   8. `uiConsumesPoint`:部件命中即算 UI(哪怕在容器之外,配方树开着点背包格);容器矩形同样半开;
 *      `recipeNodes` 不给时取保守上界 `RECIPE_MAX_ROWS`。模式面板容器的高度取自 `partyPanel.rows` 的行数。
 *   9. 类别序列为空数组时标签条整条仍是单档「全部」(category: null),不因除以 0 得到非法下标。
 *
 * 读真实导出:布局来自 `ui/panel_layout.ts`,标签序列来自 `three/ui_binding.ts#inventoryTabCategories()`,
 * 断言的期望值由布局矩形的字段与字面量偏移算出,不从 `panel_hit.ts` 取。
 *
 * ⚠️ 本套件不钉的东西:配方树开着时背包标题栏 / 格间空隙算不算 UI。修前它是缺陷(`uiConsumesPoint` 只取配方矩形,返回 false;
 *    钉了就是把缺陷写成期望,见 cg4_findings.md 第 2.7 节);WS-FND-597 已修成「并上背包矩形,返回 true」,并由 WS-FND-597 单独钉住,
 *    本套件的既有断言(含第一道闸「配方树开着点背包格」)不受影响。
 *
 * 运行:`tsx tests/WS-FND-573-panel-hit-edges.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { SLOTS_PER_PAGE, buildView } from '../client/src/ui/inventory.ts';
import { EASEL_SIZE, PALETTE_SIZE, PixelEasel } from '../client/src/ui/pixel_easel.ts';
import { UiPanel } from '../client/src/ui/state_machine.ts';
import {
  PALETTE_COLS,
  RECIPE_MAX_ROWS,
  layoutEaselPanel,
  layoutInventoryPanel,
  layoutPartyPanel,
  layoutPitchPanel,
  panelRectOf,
  slotRect,
} from '../client/src/ui/panel_layout.ts';
import {
  hitEaselPanel,
  hitInventoryPanel,
  hitPartyPanel,
  hitPitchPanel,
  hitUiPanel,
  inRect,
  uiConsumesPoint,
  type UiHit,
  type UiHitArgs,
  type UiHitLayouts,
} from '../client/src/ui/panel_hit.ts';
import { inventoryTabCategories } from '../client/src/three/ui_binding.ts';

/** 视口档:与 WS-FND-166 同一张设计承诺表(320 小屏到 1920 桌面) */
const VIEWPORTS: readonly [number, number][] = [
  [320, 480], [360, 640], [360, 360], [375, 812], [414, 896],
  [640, 360], [768, 1024], [1280, 800], [1920, 1080],
];
/** 边界两侧的偏移(像素):远大于浮点误差、远小于任何格宽(最小格 18px) */
const EPS = 0.01;
const NONE = { kind: 'none' } as const;

function hitArgs(panel: UiPanel, page = 0, partyRows = 4): UiHitArgs {
  return {
    panel,
    view: buildView({ page }),
    easel: new PixelEasel(),
    /* 线上下标刻意取 3、5、7、9:与「行下标」「行下标 + 1」都对不上,混用行下标当模式号会被抓 */
    partyPanel: { rows: Array.from({ length: partyRows }, (_, i) => ({ mode: 2 * i + 3 })) },
    recipeNodes: 20,
  };
}

function layoutsOf(w: number, h: number): UiHitLayouts {
  return { inv: layoutInventoryPanel(w, h), pitch: layoutPitchPanel(w, h) };
}

/** 浮点数的前一个可表示值(只用于正数):取「右缘之内最后一个能点到的坐标」 */
function prevFloat(x: number): number {
  const f = new Float64Array([x]);
  const u = new BigInt64Array(f.buffer);
  u[0] -= 1n;
  return f[0]!;
}

test('FND573-1 inRect 半开区间:含左含上、不含右不含下,共用边只归右邻;零宽矩形什么都不含', () => {
  const r = { x: 10, y: 20, w: 30, h: 40 };
  eq(inRect(r, 10, 20), true, '左上角含');
  eq(inRect(r, 9.999, 30), false, '左缘外一点不含');
  eq(inRect(r, 20, 19.999), false, '上缘外一点不含');
  eq(inRect(r, 39.999, 59.999), true, '右下角内侧含');
  eq(inRect(r, 40, 30), false, '右缘(x + w)不含');
  eq(inRect(r, 20, 60), false, '下缘(y + h)不含');
  eq(inRect({ x: 0, y: 0, w: 0, h: 5 }, 0, 1), false, '宽 0 的矩形不含任何点');
  eq(inRect({ x: 0, y: 0, w: 5, h: 0 }, 1, 0), false, '高 0 的矩形不含任何点');
  const a = { x: 0, y: 0, w: 10, h: 10 };
  const b = { x: 10, y: 0, w: 10, h: 10 };
  eq([inRect(a, 10, 5), inRect(b, 10, 5)], [false, true], '左右相邻的两个矩形:共用的那条竖边只属于右邻');
  const c = { x: 0, y: 10, w: 10, h: 10 };
  eq([inRect(a, 5, 10), inRect(c, 5, 10)], [false, true], '上下相邻的两个矩形:共用的那条横边只属于下邻');
});

test('FND573-2 标签条:按 x 平分,每档的左缘 / 中点 / 右缘内侧都落在自己那一档(9 个视口 × 13 档);条外是 none', () => {
  const tabs = inventoryTabCategories();
  ok(tabs.length >= 2, `前提:标签序列至少 2 档(实得 ${tabs.length})`);
  for (const [w, h] of VIEWPORTS) {
    const L = layoutInventoryPanel(w, h);
    const tabW = L.tabStrip.w / tabs.length;
    const y = L.tabStrip.y + 1;
    for (let i = 0; i < tabs.length; i += 1) {
      for (const dx of [EPS, tabW / 2, tabW - EPS]) {
        eq(hitInventoryPanel(L, L.tabStrip.x + i * tabW + dx, y, 0, tabs),
          { kind: 'tab', category: tabs[i] ?? null },
          `${w}×${h} 第 ${i} 档 dx=${dx.toFixed(2)} 点得中自己`);
      }
    }
    eq(hitInventoryPanel(L, L.tabStrip.x - EPS, y, 0, tabs), NONE, `${w}×${h} 标签条左缘外 = none`);
    eq(hitInventoryPanel(L, L.tabStrip.x + L.tabStrip.w, y, 0, tabs), NONE, `${w}×${h} 标签条右缘(不含)= none`);
  }
});

test('FND573-3 标签条右缘夹取:档数多到「右缘内最后一个点」算出的下标 ≥ 档数时,必须落在末档而不是 null', () => {
  let reachable = 0;
  for (const [w, h] of VIEWPORTS) {
    const L = layoutInventoryPanel(w, h);
    const px = prevFloat(L.tabStrip.x + L.tabStrip.w);
    ok(px >= L.tabStrip.x && px < L.tabStrip.x + L.tabStrip.w, '前提:这个点确实在标签条内');
    for (let n = 2; n <= 60; n += 1) {
      const tabs: (string | null)[] = Array.from({ length: n }, (_, i) => (i === 0 ? null : `T${i}`));
      const rawIndex = Math.floor((px - L.tabStrip.x) / (L.tabStrip.w / n));
      if (rawIndex < n) continue;
      reachable += 1;
      eq(hitInventoryPanel(L, px, L.tabStrip.y + 1, 0, tabs), { kind: 'tab', category: `T${n - 1}` },
        `${w}×${h} 共 ${n} 档:未夹取的下标 ${rawIndex} ≥ ${n},必须夹到末档`);
    }
  }
  ok(reachable >= 1, `前提:穷举里至少有一个组合会触发夹取,否则这条判据没有牙(实得 ${reachable} 个)`);
});

test('FND573-4 分页条:左半 -1、右半 +1,正中点归右半;条外(左右两侧)是 none', () => {
  const tabs = inventoryTabCategories();
  for (const [w, h] of VIEWPORTS) {
    const L = layoutInventoryPanel(w, h);
    const y = L.pager.y + 1;
    const mid = L.pager.x + L.pager.w / 2;
    eq(hitInventoryPanel(L, L.pager.x + EPS, y, 0, tabs), { kind: 'pager', delta: -1 }, `${w}×${h} 左缘 = 上一页`);
    eq(hitInventoryPanel(L, mid - EPS, y, 0, tabs), { kind: 'pager', delta: -1 }, `${w}×${h} 中点左侧 = 上一页`);
    eq(hitInventoryPanel(L, mid, y, 0, tabs), { kind: 'pager', delta: 1 }, `${w}×${h} 正中点 = 下一页(归右半)`);
    eq(hitInventoryPanel(L, L.pager.x + L.pager.w - EPS, y, 0, tabs), { kind: 'pager', delta: 1 }, `${w}×${h} 右缘内侧 = 下一页`);
    eq(hitInventoryPanel(L, L.pager.x - EPS, y, 0, tabs), NONE, `${w}×${h} 分页条左缘外 = none`);
    eq(hitInventoryPanel(L, L.pager.x + L.pager.w, y, 0, tabs), NONE, `${w}×${h} 分页条右缘(不含)= none`);
  }
});

test('FND573-5 格子:线上格号 = trunc(max(0,页)) × SLOTS_PER_PAGE + 页内序号;列 / 行边界归后一格;网格两侧留白与标题栏是 none', () => {
  const tabs = inventoryTabCategories();
  for (const [w, h] of VIEWPORTS) {
    const L = layoutInventoryPanel(w, h);
    eq(L.cols * L.rows, SLOTS_PER_PAGE, `${w}×${h} 一页的格数 = SLOTS_PER_PAGE(命中里的页容量必须与它同源)`);
    const at = (c: number, r: number, dx = EPS, dy = EPS): { x: number; y: number } => ({
      x: L.gridX + c * L.cell + dx,
      y: L.gridY + r * L.cell + dy,
    });
    const slotAt = (p: { x: number; y: number }, page = 0): unknown => hitInventoryPanel(L, p.x, p.y, page, tabs);
    eq(slotAt(at(0, 0)), { kind: 'slot', indexInPage: 0, slot: 0 }, `${w}×${h} 第一格`);
    eq(slotAt(at(1, 0)), { kind: 'slot', indexInPage: 1, slot: 1 }, `${w}×${h} 列边界右侧 = 下一列`);
    eq(slotAt(at(1, 0, -EPS)), { kind: 'slot', indexInPage: 0, slot: 0 }, `${w}×${h} 列边界左侧 = 上一列`);
    eq(slotAt(at(0, 1)), { kind: 'slot', indexInPage: L.cols, slot: L.cols }, `${w}×${h} 行边界下侧 = 下一行`);
    eq(slotAt(at(0, 1, EPS, -EPS)), { kind: 'slot', indexInPage: 0, slot: 0 }, `${w}×${h} 行边界上侧 = 上一行`);
    const last = at(L.cols - 1, L.rows - 1, L.cell - EPS, L.cell - EPS);
    eq(slotAt(last), { kind: 'slot', indexInPage: SLOTS_PER_PAGE - 1, slot: SLOTS_PER_PAGE - 1 }, `${w}×${h} 末格`);
    eq(slotAt(at(0, 0, -EPS, EPS)), NONE, `${w}×${h} 网格左侧留白 = none`);
    const rightGap = at(L.cols, 0);
    ok(rightGap.x < L.panel.x + L.panel.w, `前提:${w}×${h} 网格右侧留白仍在面板内`);
    eq(slotAt(rightGap), NONE, `${w}×${h} 网格右侧留白 = none(列号 = 列数不算格子)`);
    const title = { x: L.title.x + L.title.w / 2, y: L.title.y + L.title.h / 2 };
    eq(slotAt(title), NONE, `${w}×${h} 标题栏 = none(行号为负不算格子)`);
    const titleBottom = { x: L.title.x + L.title.w / 2, y: L.title.y + L.title.h - EPS };
    eq(slotAt(titleBottom), NONE, `${w}×${h} 标题栏下缘内侧 = none(格高 ≥ 25 时这里按格换算的行号是 −1,不是格子)`);
    const belowPager = { x: L.gridX + 1, y: L.pager.y + L.pager.h + EPS };
    ok(belowPager.y < L.panel.y + L.panel.h, `前提:${w}×${h} 分页条之下仍在面板内`);
    eq(slotAt(belowPager), NONE, `${w}×${h} 分页条下方的面板留白 = none(格高 ≥ 23 时行号恰等于行数,不是格子)`);
    eq(slotAt({ x: L.panel.x - EPS, y: L.gridY + 1 }), NONE, `${w}×${h} 面板外 = none`);
  }

  /* 页码换算:一律用字面量期望(页容量取自 inventory.ts,不是被测模块) */
  const L = layoutInventoryPanel(360, 640);
  const p5 = slotRect(L, 5);
  const centre = { x: p5.x + p5.w / 2, y: p5.y + p5.h / 2 };
  const slotOfPage = (page: number): number => {
    const r = hitInventoryPanel(L, centre.x, centre.y, page, tabs);
    ok(r.kind === 'slot', `页 ${page} 应命中格子`);
    return r.kind === 'slot' ? r.slot : -1;
  };
  eq(slotOfPage(0), 5, '第 0 页第 5 格 = 5');
  eq(slotOfPage(1), SLOTS_PER_PAGE + 5, '第 1 页第 5 格 = 页容量 + 5');
  eq(slotOfPage(2), 2 * SLOTS_PER_PAGE + 5, '第 2 页第 5 格 = 2 × 页容量 + 5');
  eq(slotOfPage(-3), 5, '负页按第 0 页算(不出负格号)');
  eq(slotOfPage(1.9), SLOTS_PER_PAGE + 5, '小数页向零截断(1.9 → 第 1 页,不四舍五入成第 2 页)');
  eq(slotOfPage(2.5), 2 * SLOTS_PER_PAGE + 5, '小数页向零截断(2.5 → 第 2 页)');
});

test('FND573-6 画架:像素下标 = floor(偏移 / 图素边长);inBounds 为假 ⇒ none;调色盘与工具条边界归右邻', () => {
  const easel = new PixelEasel();
  const inB = (x: number, y: number): boolean => easel.inBounds(x, y);
  for (const [w, h] of VIEWPORTS) {
    const L = layoutEaselPanel(w, h);
    const tag = `${w}×${h}`;
    eq(hitEaselPanel(L, L.canvas.x + EPS, L.canvas.y + EPS, inB), { kind: 'easel', x: 0, y: 0 }, `${tag} 画布左上像素`);
    eq(hitEaselPanel(L, L.canvas.x + L.canvas.w - EPS, L.canvas.y + L.canvas.h - EPS, inB),
      { kind: 'easel', x: EASEL_SIZE - 1, y: EASEL_SIZE - 1 }, `${tag} 画布右下像素`);
    eq(hitEaselPanel(L, L.canvas.x + L.pixel + EPS, L.canvas.y + 2 * L.pixel + EPS, inB),
      { kind: 'easel', x: 1, y: 2 }, `${tag} 像素 (1,2):x 与 y 各用各的偏移`);
    eq(hitEaselPanel(L, L.canvas.x + L.pixel - EPS, L.canvas.y + 2 * L.pixel - EPS, inB),
      { kind: 'easel', x: 0, y: 1 }, `${tag} 像素边界左 / 上侧归前一个像素`);
    eq(hitEaselPanel(L, L.canvas.x - EPS, L.canvas.y + 1, inB), NONE, `${tag} 画布左缘外 = none`);
    eq(hitEaselPanel(L, L.canvas.x + L.canvas.w, L.canvas.y + 1, inB), NONE, `${tag} 画布右缘(不含)= none`);

    /* 调色盘:行 × 8 + 列;格边界归右邻 / 下邻;盘外右侧空白 none */
    const pc = L.paletteCell;
    eq(hitEaselPanel(L, L.palette.x + EPS, L.palette.y + EPS, inB), { kind: 'palette', index: 0 }, `${tag} 调色盘第 0 格`);
    eq(hitEaselPanel(L, L.palette.x + pc + EPS, L.palette.y + EPS, inB), { kind: 'palette', index: 1 }, `${tag} 调色盘列边界右侧 = 第 1 格`);
    eq(hitEaselPanel(L, L.palette.x + pc - EPS, L.palette.y + EPS, inB), { kind: 'palette', index: 0 }, `${tag} 调色盘列边界左侧 = 第 0 格`);
    eq(hitEaselPanel(L, L.palette.x + EPS, L.palette.y + pc + EPS, inB), { kind: 'palette', index: PALETTE_COLS }, `${tag} 调色盘第二行第一格 = 列数`);
    eq(hitEaselPanel(L, L.palette.x + L.palette.w - EPS, L.palette.y + L.palette.h - EPS, inB),
      { kind: 'palette', index: PALETTE_SIZE - 1 }, `${tag} 调色盘右下角内侧 = 末格(色数 ${PALETTE_SIZE} 与 8 × 4 的盘面一一对应)`);
    eq(hitEaselPanel(L, L.palette.x + L.palette.w + EPS, L.palette.y + 1, inB), NONE, `${tag} 调色盘右侧空白 = none`);

    /* 工具条:三等分,分界点归右邻 */
    const third = L.toolbar.w / 3;
    const ty = L.toolbar.y + 1;
    const actions = ['undo', 'redo', 'clear'] as const;
    for (let k = 0; k < 3; k += 1) {
      eq(hitEaselPanel(L, L.toolbar.x + k * third + EPS, ty, inB), { kind: 'toolbar', action: actions[k]! }, `${tag} 工具条第 ${k} 段左缘`);
      eq(hitEaselPanel(L, L.toolbar.x + (k + 1) * third - EPS, ty, inB), { kind: 'toolbar', action: actions[k]! }, `${tag} 工具条第 ${k} 段右缘内侧`);
    }
    eq(hitEaselPanel(L, L.toolbar.x - EPS, ty, inB), NONE, `${tag} 工具条左缘外 = none`);
    eq(hitEaselPanel(L, L.toolbar.x + L.toolbar.w, ty, inB), NONE, `${tag} 工具条右缘(不含)= none`);
  }

  /* inBounds 闸:画布内的点,谓词说不在范围 ⇒ none(不是一个越界的 easel 事件),谓词收到的是算出的像素下标 */
  const L = layoutEaselPanel(360, 640);
  const calls: [number, number][] = [];
  const p = { x: L.canvas.x + 3.5 * L.pixel, y: L.canvas.y + 5.5 * L.pixel };
  eq(hitEaselPanel(L, p.x, p.y, (x, y) => { calls.push([x, y]); return false; }), NONE, 'inBounds 假 ⇒ none');
  eq(calls, [[3, 5]], 'inBounds 收到的是像素下标 (3,5),不是屏幕坐标');
  eq(hitEaselPanel(L, p.x, p.y, () => true), { kind: 'easel', x: 3, y: 5 }, 'inBounds 真 ⇒ easel 事件');
});

test('FND573-7 音高砖:共用边归后一块;末列右缘与末行下缘是 none;每块的四角内侧都命中自己(9 个视口)', () => {
  for (const [w, h] of VIEWPORTS) {
    const L = layoutPitchPanel(w, h);
    const cols = L.bricks.filter((b) => b.y === L.bricks[0]!.y).length;
    ok(cols >= 2 && L.bricks.length % cols === 0, `前提:${w}×${h} 砖按行排列(每行 ${cols} 块,共 ${L.bricks.length} 块)`);
    const rows = L.bricks.length / cols;
    for (let i = 0; i < L.bricks.length; i += 1) {
      const b = L.bricks[i]!;
      const col = i % cols;
      const row = Math.floor(i / cols);
      eq(hitPitchPanel(L, b.x + EPS, b.y + EPS), { kind: 'brick', pitch: i }, `${w}×${h} 砖 ${i} 左上内侧`);
      eq(hitPitchPanel(L, b.x + b.w - EPS, b.y + b.h - EPS), { kind: 'brick', pitch: i }, `${w}×${h} 砖 ${i} 右下内侧`);
      const right = hitPitchPanel(L, b.x + b.w, b.y + EPS);
      eq(right, col < cols - 1 ? { kind: 'brick', pitch: i + 1 } : NONE,
        `${w}×${h} 砖 ${i} 右缘:共用边归右邻,末列右缘是 none`);
      const below = hitPitchPanel(L, b.x + EPS, b.y + b.h);
      eq(below, row < rows - 1 ? { kind: 'brick', pitch: i + cols } : NONE,
        `${w}×${h} 砖 ${i} 下缘:共用边归下邻,末行下缘是 none`);
    }
    const b0 = L.bricks[0]!;
    eq(hitPitchPanel(L, b0.x - EPS, b0.y + 1), NONE, `${w}×${h} 首砖左缘外 = none`);
    eq(hitPitchPanel(L, b0.x + 1, b0.y - EPS), NONE, `${w}×${h} 首砖上缘外 = none`);
  }
});

test('FND573-8 模式面板:行内点命中 `modeOfRow(行下标)`(不是行下标本身);行共用边归下一行;modeOfRow 给 undefined ⇒ none;标题与页脚是 none', () => {
  const modes = [7, 8, 9, 10];
  for (const [w, h] of VIEWPORTS) {
    const L = layoutPartyPanel(w, h, 4);
    const tag = `${w}×${h}`;
    ok(L.rows.length >= 1, `前提:${tag} 至少有 1 个可见行`);
    const asked: number[] = [];
    const modeOfRow = (i: number): number | undefined => { asked.push(i); return modes[i]; };
    for (let i = 0; i < L.rows.length; i += 1) {
      const r = L.rows[i]!;
      const cx = r.x + r.w / 2;
      eq(hitPartyPanel(L, cx, r.y + EPS, modeOfRow), { kind: 'partyMode', mode: modes[i]! }, `${tag} 第 ${i} 行上缘内侧`);
      eq(hitPartyPanel(L, cx, r.y + r.h - EPS, modeOfRow), { kind: 'partyMode', mode: modes[i]! }, `${tag} 第 ${i} 行下缘内侧`);
      const below = hitPartyPanel(L, cx, r.y + r.h, modeOfRow);
      eq(below, i < L.rows.length - 1 ? { kind: 'partyMode', mode: modes[i + 1]! } : NONE,
        `${tag} 第 ${i} 行下缘:共用边归下一行,末行下缘落在页脚 = none`);
    }
    ok(asked.every((i) => i >= 0 && i < L.rows.length), `${tag} modeOfRow 收到的都是行下标(实得 ${asked.join(',')})`);
    const r0 = L.rows[0]!;
    eq(hitPartyPanel(L, r0.x + r0.w / 2, r0.y + EPS, () => undefined), NONE, `${tag} 行存在但 modeOfRow 给 undefined ⇒ none(不能发出 mode: undefined 的事件)`);
    eq(hitPartyPanel(L, L.title.x + 1, L.title.y + 1, modeOfRow), NONE, `${tag} 标题栏 = none`);
    eq(hitPartyPanel(L, L.footer.x + 1, L.footer.y + 1, modeOfRow), NONE, `${tag} 页脚 = none`);
    eq(hitPartyPanel(L, r0.x + r0.w, r0.y + EPS, modeOfRow), NONE, `${tag} 行右缘(不含)= none`);
  }
});

test('FND573-9 hitUiPanel 分派:背包与配方树同走背包命中(页码取 view.page);只命中打开的面板;背包 / 音高吃缓存布局,画架 / 模式面板按视口现算', () => {
  const [w, h] = [360, 640];
  const layouts = layoutsOf(w, h);
  const tabs = inventoryTabCategories();
  const p5 = slotRect(layouts.inv, 5);
  const slotPt = { x: p5.x + p5.w / 2, y: p5.y + p5.h / 2 };
  const want: UiHit = { kind: 'slot', indexInPage: 5, slot: SLOTS_PER_PAGE + 5 };
  eq(hitUiPanel(hitArgs(UiPanel.INVENTORY, 1), layouts, tabs, w, h, slotPt.x, slotPt.y), want, '背包第 1 页第 5 格');
  eq(hitUiPanel(hitArgs(UiPanel.RECIPE_TREE, 1), layouts, tabs, w, h, slotPt.x, slotPt.y), want, '配方树开着时背包格同样命中(页码也取 view.page)');

  /* 没打开的面板一律 none:每个部件的中心点,在「NONE / BLUEPRINT / BOSS_HUD」下都不命中 */
  const easelL = layoutEaselPanel(w, h);
  const brick = layouts.pitch.bricks[3]!;
  const partyL = layoutPartyPanel(w, h, 4);
  const points = [
    slotPt,
    { x: easelL.canvas.x + easelL.canvas.w / 2, y: easelL.canvas.y + easelL.canvas.h / 2 },
    { x: brick.x + brick.w / 2, y: brick.y + brick.h / 2 },
    { x: partyL.rows[1]!.x + 5, y: partyL.rows[1]!.y + 5 },
  ];
  for (const closed of [UiPanel.NONE, UiPanel.BLUEPRINT, UiPanel.BOSS_HUD]) {
    for (const p of points) {
      eq(hitUiPanel(hitArgs(closed), layouts, tabs, w, h, p.x, p.y), NONE, `${closed} 下 (${p.x},${p.y}) 不命中任何东西`);
    }
  }
  /* 只命中打开的那一个:音高面板开着时,背包格的点不是 slot */
  eq(hitUiPanel(hitArgs(UiPanel.PITCH_EDITOR), layouts, tabs, w, h, slotPt.x, slotPt.y).kind === 'slot', false, '音高面板开着时不命中背包格');

  /* 缓存布局 vs 现算:背包 / 音高吃传进来的那一份(绘制时缓存,与 resize 挂钩) */
  const big = [1280, 800] as const;
  eq(hitUiPanel(hitArgs(UiPanel.INVENTORY, 1), layouts, tabs, big[0], big[1], slotPt.x, slotPt.y), want, '背包:视口参数变了,仍按缓存布局命中');
  eq(hitUiPanel(hitArgs(UiPanel.PITCH_EDITOR), layouts, tabs, big[0], big[1], brick.x + brick.w / 2, brick.y + brick.h / 2),
    { kind: 'brick', pitch: 3 }, '音高:视口参数变了,仍按缓存布局命中');
  /* 画架 / 模式面板按传进来的视口现算 */
  const bigEasel = layoutEaselPanel(big[0], big[1]);
  eq(hitUiPanel(hitArgs(UiPanel.PIXEL_EASEL), layouts, tabs, big[0], big[1],
    bigEasel.canvas.x + 3.5 * bigEasel.pixel, bigEasel.canvas.y + 4.5 * bigEasel.pixel),
  { kind: 'easel', x: 3, y: 4 }, '画架:按传进来的视口现算布局');
  eq(hitUiPanel(hitArgs(UiPanel.PIXEL_EASEL), layouts, tabs, big[0], big[1],
    easelL.canvas.x + easelL.canvas.w / 2, easelL.canvas.y + easelL.canvas.h / 2),
  NONE, '画架:用的不是缓存的小屏布局(小屏画布中心在桌面画架面板之外)');
  const bigParty2 = layoutPartyPanel(big[0], big[1], 2);
  eq(hitUiPanel(hitArgs(UiPanel.PARTY, 0, 2), layouts, tabs, big[0], big[1],
    bigParty2.rows[1]!.x + 5, bigParty2.rows[1]!.y + 5),
  { kind: 'partyMode', mode: 5 }, '模式面板:行数取自 partyPanel.rows.length(2 行布局的第 2 行 = 线上下标 5)');
  const bigParty4 = layoutPartyPanel(big[0], big[1], 4);
  eq(hitUiPanel(hitArgs(UiPanel.PARTY, 0, 2), layouts, tabs, big[0], big[1],
    bigParty4.rows[3]!.x + 5, bigParty4.rows[3]!.y + 5),
  NONE, '模式面板:2 行的布局里,4 行布局的第 4 行位置不命中');

  /* 小屏视口同样现算:把视口参数写死成桌面尺寸的实现,上面几条(都在桌面视口上验)看不出来 */
  eq(hitUiPanel(hitArgs(UiPanel.PIXEL_EASEL), layouts, tabs, w, h,
    easelL.canvas.x + 3.5 * easelL.pixel, easelL.canvas.y + 4.5 * easelL.pixel),
  { kind: 'easel', x: 3, y: 4 }, '画架:小屏视口按小屏布局命中');
  eq(hitUiPanel(hitArgs(UiPanel.PARTY), layouts, tabs, w, h, partyL.rows[1]!.x + 5, partyL.rows[1]!.y + 5),
    { kind: 'partyMode', mode: 5 }, '模式面板:小屏视口按小屏布局命中(第 2 行 = 线上下标 5)');
});

test('FND573-10 uiConsumesPoint:部件命中即算 UI(含配方树开着点背包格);容器半开;recipeNodes 不给取保守上界', () => {
  const [w, h] = [1280, 800];
  const layouts = layoutsOf(w, h);
  const tabs = inventoryTabCategories();

  /* 容器矩形:内侧角算 UI,四条边外一点不算(半开);点落在容器内的空白处(不是部件)也算 */
  const panels = [UiPanel.INVENTORY, UiPanel.RECIPE_TREE, UiPanel.PIXEL_EASEL, UiPanel.PITCH_EDITOR, UiPanel.PARTY];
  for (const panel of panels) {
    const rect = panelRectOf(panel, w, h, 20, 4);
    ok(rect !== null, `${panel}:必须取得到容器矩形`);
    if (rect === null) continue;
    const args = hitArgs(panel);
    const consumes = (x: number, y: number): boolean => uiConsumesPoint(args, layouts, tabs, w, h, x, y);
    eq(consumes(rect.x + 1, rect.y + 1), true, `${panel}:容器左上内侧(空白处)算 UI`);
    eq(consumes(rect.x + rect.w - EPS, rect.y + 1), true, `${panel}:容器右缘内侧算 UI`);
    eq(consumes(rect.x + rect.w, rect.y + 1), false, `${panel}:容器右缘(不含)不算 UI`);
    eq(consumes(rect.x - EPS, rect.y + 1), false, `${panel}:容器左缘外不算 UI`);
    eq(consumes(rect.x + 1, rect.y + rect.h), false, `${panel}:容器下缘(不含)不算 UI`);
    eq(consumes(rect.x + 1, rect.y - EPS), false, `${panel}:容器上缘外不算 UI`);
    eq(consumes(0, 0), false, `${panel}:屏幕左上角(任何面板之外)不算 UI`);
  }

  /* 部件命中即算 UI,哪怕它在 `panelRectOf` 给的容器之外:配方树开着时背包格(背包与配方同屏绘制) */
  const recipeRect = panelRectOf(UiPanel.RECIPE_TREE, w, h, 20, 4)!;
  const p0 = slotRect(layouts.inv, 0);
  const slotPt = { x: p0.x + 1, y: p0.y + 1 };
  ok(!inRect(recipeRect, slotPt.x, slotPt.y), '前提:背包第 0 格不在配方容器内(只能靠「部件命中」那一道闸)');
  eq(uiConsumesPoint(hitArgs(UiPanel.RECIPE_TREE), layouts, tabs, w, h, slotPt.x, slotPt.y), true, '配方树开着:点背包格算 UI(不能被世界拖动 / 摇杆吃掉)');
  eq(uiConsumesPoint({ ...hitArgs(UiPanel.RECIPE_TREE), panel: UiPanel.NONE }, layouts, tabs, w, h, slotPt.x, slotPt.y), false, '面板关着:同一点不算 UI');

  /* recipeNodes 不给 ⇒ 保守上界(RECIPE_MAX_ROWS 行);给小数字 ⇒ 容器随之变矮 */
  const tall = panelRectOf(UiPanel.RECIPE_TREE, w, h, RECIPE_MAX_ROWS, 4)!;
  const short = panelRectOf(UiPanel.RECIPE_TREE, w, h, 3, 4)!;
  const probe = { x: tall.x + 1, y: short.y + short.h + 1 };
  ok(inRect(tall, probe.x, probe.y) && !inRect(short, probe.x, probe.y), '前提:该点在保守容器内、在 3 行容器外');
  const noNodes: UiHitArgs = { ...hitArgs(UiPanel.RECIPE_TREE) };
  delete noNodes.recipeNodes;
  eq(uiConsumesPoint(noNodes, layouts, tabs, w, h, probe.x, probe.y), true, 'recipeNodes 不给 ⇒ 取保守上界,该点算 UI');
  eq(uiConsumesPoint({ ...noNodes, recipeNodes: 3 }, layouts, tabs, w, h, probe.x, probe.y), false, 'recipeNodes = 3 ⇒ 容器变矮,该点不算 UI');

  /* 模式面板:容器高度随 partyPanel.rows 的行数变(与 hitUiPanel 用的是同一份行数);2 行与 4 行的容器不同高 */
  const party4 = panelRectOf(UiPanel.PARTY, w, h, 20, 4)!;
  const party2 = panelRectOf(UiPanel.PARTY, w, h, 20, 2)!;
  const partyProbe = { x: party4.x + 1, y: party4.y + 1 };
  ok(inRect(party4, partyProbe.x, partyProbe.y) && !inRect(party2, partyProbe.x, partyProbe.y),
    '前提:该点在 4 行容器内、在 2 行容器外(两个容器垂直居中,4 行的更高)');
  eq(uiConsumesPoint(hitArgs(UiPanel.PARTY, 0, 4), layouts, tabs, w, h, partyProbe.x, partyProbe.y), true, '4 行的模式面板:该点算 UI');
  eq(uiConsumesPoint(hitArgs(UiPanel.PARTY, 0, 2), layouts, tabs, w, h, partyProbe.x, partyProbe.y), false, '2 行的模式面板:容器变矮,该点不算 UI');
});

test('FND573-11 类别序列为空数组:标签条整条仍是单档「全部」(category: null),不因除以 0 得到非法下标', () => {
  for (const [w, h] of VIEWPORTS) {
    const L = layoutInventoryPanel(w, h);
    for (const dx of [EPS, L.tabStrip.w / 2, L.tabStrip.w - EPS]) {
      eq(hitInventoryPanel(L, L.tabStrip.x + dx, L.tabStrip.y + 1, 0, []), { kind: 'tab', category: null },
        `${w}×${h} 空序列 dx=${dx.toFixed(2)} ⇒ 单档「全部」`);
    }
  }
});

report('WS-FND-573');

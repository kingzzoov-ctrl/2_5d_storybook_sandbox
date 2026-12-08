/**
 * WS-FND-597 · 配方树开着时,背包面板的空白处也算「按在 UI 上」(`ui/panel_hit.ts#uiConsumesPoint`)。
 *
 * 为什么单拎出来测:`ui_binding.draw` 对 `INVENTORY` 与 `RECIPE_TREE` 两种状态都画背包,`hitUiPanel` 也同样认背包的
 * 格 / 标签 / 分页;但修前 `uiConsumesPoint` 的第二道闸(容器矩形)只取 `panelRectOf(RECIPE_TREE)`,即配方矩形。
 * 背包的标题栏、格网两侧留白、底部留白不是部件、也不在配方矩形里 ⇒ 判成「没按在 UI 上」。玩家屏幕上就是:
 *   · 配方树开着时,手指按在背包标题栏或格间空白处往下拖,摇杆与世界拖动一起吃掉这一下(单指拖背包 = 一边走),
 *     这正是 WS-FND-166 想消掉的缺陷,只是发生在配方树打开时(cg4 在 1280×800 实测点 (1008,396) 为 false)。
 *
 * 守住的是五条语义:
 *   1. 配方树开着:背包面板内的空白点(四角 / 四边内侧一像素 / 标题栏 / 格网左右留白 / 底部留白)在 9 个视口都算 UI,
 *      且这些点本身不是部件(`hitInventoryPanel` 为 none)、每个视口至少有一个点落在配方矩形之外(判据有牙的前提);
 *   2. 背包面板外一像素不算 UI(半开区间:左 / 上缘外一像素、右 / 下缘本身都在面板外),配方矩形仍照旧算 UI;
 *   3. 并入与配方树高度无关(`recipeNodes` 取 0 / 3 / 20 / 不给,结论相同);
 *   4. 只有 `RECIPE_TREE` 才并背包:背包开着时配方矩形不并入;画架 / 音高 / 模式面板开着时背包矩形不并入;面板关着一律不吃;
 *   5. 并入的是入参 `layouts.inv`(`boot.uiHitAt` 传的 `ui.invLayout`,与同一次调用里 `hitUiPanel` 的部件命中同一矩形),不是按视口现算的背包矩形。
 *
 * 读真实导出:布局来自 `ui/panel_layout.ts`,标签序列来自 `three/ui_binding.ts#inventoryTabCategories()`,
 * 期望值由布局矩形的字段与字面量偏移算出,不从 `panel_hit.ts` 取。
 *
 * 没有钉住的部分(如实写明):真机上手指是否真的不再带动角色 —— 那要真浏览器;这里只钉纯判定。
 *
 * 运行:`tsx tests/WS-FND-597-inv-panel-consumes-point.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { buildView } from '../client/src/ui/inventory.ts';
import { PixelEasel } from '../client/src/ui/pixel_easel.ts';
import { UiPanel } from '../client/src/ui/state_machine.ts';
import {
  layoutInventoryPanel,
  layoutPitchPanel,
  panelRectOf,
  type InventoryPanelLayout,
  type PanelRect,
} from '../client/src/ui/panel_layout.ts';
import {
  hitInventoryPanel,
  hitUiPanel,
  inRect,
  uiConsumesPoint,
  type UiHitArgs,
  type UiHitLayouts,
} from '../client/src/ui/panel_hit.ts';
import { inventoryTabCategories } from '../client/src/three/ui_binding.ts';

/** 视口档:与 WS-FND-166 / 573 同一张设计承诺表(320 小屏到 1920 桌面) */
const VIEWPORTS: readonly [number, number][] = [
  [320, 480], [360, 640], [360, 360], [375, 812], [414, 896],
  [640, 360], [768, 1024], [1280, 800], [1920, 1080],
];
/** 边界两侧的偏移(像素):远大于浮点误差、远小于任何格宽(最小格 18px) */
const EPS = 0.01;

function hitArgs(panel: UiPanel, recipeNodes: number | undefined = 20): UiHitArgs {
  const args: UiHitArgs = {
    panel,
    view: buildView({ page: 0 }),
    easel: new PixelEasel(),
    partyPanel: { rows: [{ mode: 1 }, { mode: 2 }, { mode: 3 }, { mode: 4 }] },
  };
  if (recipeNodes !== undefined) args.recipeNodes = recipeNodes;
  return args;
}

function layoutsOf(w: number, h: number): UiHitLayouts {
  return { inv: layoutInventoryPanel(w, h), pitch: layoutPitchPanel(w, h) };
}

interface Probe { name: string; x: number; y: number }

/**
 * 背包面板内的**空白点**(都不是部件):由布局字段与字面量偏移算出。
 * 标题栏 = 面板顶到标签条顶;格网左 / 右留白 = 面板边到格网边;底部留白 = 分页条下沿到面板底。
 */
function blankProbes(L: InventoryPanelLayout, cols = L.cols): Probe[] {
  const p = L.panel;
  const gridRight = L.gridX + cols * L.cell;
  const gridMidY = L.gridY + (L.rows * L.cell) / 2;
  const pagerBottom = L.pager.y + L.pager.h;
  return [
    { name: '面板左上角(含)', x: p.x, y: p.y },
    { name: '左缘内侧一像素', x: p.x + 1, y: p.y + p.h / 2 },
    { name: '右缘内侧一像素', x: p.x + p.w - 1, y: p.y + p.h / 2 },
    { name: '上缘内侧一像素', x: p.x + p.w / 2, y: p.y + 1 },
    { name: '下缘内侧一像素', x: p.x + p.w / 2, y: p.y + p.h - 1 },
    { name: '右下角内侧', x: p.x + p.w - EPS, y: p.y + p.h - EPS },
    { name: '标题栏中心', x: p.x + p.w / 2, y: p.y + (L.tabStrip.y - p.y) / 2 },
    { name: '格网左留白', x: p.x + (L.gridX - p.x) / 2, y: gridMidY },
    { name: '格网右留白', x: gridRight + (p.x + p.w - gridRight) / 2, y: gridMidY },
    { name: '底部留白', x: p.x + p.w / 2, y: pagerBottom + (p.y + p.h - pagerBottom) / 2 },
  ];
}

/** 背包面板**外**的第一批点:左 / 上缘外一像素,右 / 下缘本身(半开区间,都在面板外),再加 EPS 档 */
function outsideProbes(L: InventoryPanelLayout): Probe[] {
  const p = L.panel;
  const midX = p.x + p.w / 2;
  const midY = p.y + p.h / 2;
  return [
    { name: '左缘外一像素', x: p.x - 1, y: midY },
    { name: '左缘外 EPS', x: p.x - EPS, y: midY },
    { name: '右缘(不含)', x: p.x + p.w, y: midY },
    { name: '右缘外一像素', x: p.x + p.w + 1, y: midY },
    { name: '上缘外一像素', x: midX, y: p.y - 1 },
    { name: '上缘外 EPS', x: midX, y: p.y - EPS },
    { name: '下缘(不含)', x: midX, y: p.y + p.h },
    { name: '下缘外一像素', x: midX, y: p.y + p.h + 1 },
  ];
}

test('FND597-1 配方树开着:背包面板内的空白点(10 个)在 9 个视口都算 UI;每个视口至少一个点不在配方矩形内', () => {
  const tabs = inventoryTabCategories();
  for (const [w, h] of VIEWPORTS) {
    const layouts = layoutsOf(w, h);
    const recipe = panelRectOf(UiPanel.RECIPE_TREE, w, h, 20, 4)!;
    const args = hitArgs(UiPanel.RECIPE_TREE);
    let onlyViaInv = 0;
    for (const pt of blankProbes(layouts.inv)) {
      eq(hitInventoryPanel(layouts.inv, pt.x, pt.y, 0, tabs), { kind: 'none' },
        `${w}×${h} ${pt.name}:前提 —— 这是空白点,不是部件`);
      eq(uiConsumesPoint(args, layouts, tabs, w, h, pt.x, pt.y), true,
        `${w}×${h} 配方树开着:背包${pt.name}(${pt.x},${pt.y})必须算 UI`);
      if (!inRect(recipe, pt.x, pt.y)) onlyViaInv += 1;
    }
    ok(onlyViaInv >= 1,
      `${w}×${h} 前提:至少一个空白点不在配方矩形内(否则这个视口上的断言对「并入背包矩形」没有牙)`);
  }
});

test('FND597-2 配方树开着:背包面板外一像素不算 UI(半开区间),配方矩形照旧算 UI', () => {
  const tabs = inventoryTabCategories();
  for (const [w, h] of VIEWPORTS) {
    const layouts = layoutsOf(w, h);
    const recipe = panelRectOf(UiPanel.RECIPE_TREE, w, h, 20, 4)!;
    const args = hitArgs(UiPanel.RECIPE_TREE);
    let asserted = 0;
    for (const pt of outsideProbes(layouts.inv)) {
      ok(!inRect(layouts.inv.panel, pt.x, pt.y), `${w}×${h} ${pt.name}:前提 —— 在背包面板外`);
      /* 窄屏上背包与配方矩形重叠,面板外的点可能落在配方矩形里(照旧算 UI),这样的点不下断言 */
      if (inRect(recipe, pt.x, pt.y)) continue;
      eq(uiConsumesPoint(args, layouts, tabs, w, h, pt.x, pt.y), false,
        `${w}×${h} 配方树开着:${pt.name}(${pt.x},${pt.y})不在背包也不在配方矩形内 ⇒ 不算 UI`);
      asserted += 1;
    }
    ok(asserted >= 1, `${w}×${h} 前提:至少一个面板外的点落在配方矩形之外`);
    if (w === 1280 && h === 800) eq(asserted, 8, '1280×800 上 8 个面板外的点全部落在配方矩形之外,全部断言');
    /* 配方矩形本身(含左上角、不含右下缘)照旧算 UI */
    eq(uiConsumesPoint(args, layouts, tabs, w, h, recipe.x, recipe.y), true, `${w}×${h} 配方矩形左上角算 UI`);
    eq(uiConsumesPoint(args, layouts, tabs, w, h, recipe.x + recipe.w / 2, recipe.y + recipe.h / 2), true,
      `${w}×${h} 配方矩形中心算 UI`);
    /* 屏幕左上角在两块矩形之外(9 个视口的布局都是这样)⇒ 不算 UI */
    ok(!inRect(recipe, 0, 0) && !inRect(layouts.inv.panel, 0, 0), `${w}×${h} 前提:(0,0) 在配方与背包矩形之外`);
    eq(uiConsumesPoint(args, layouts, tabs, w, h, 0, 0), false, `${w}×${h} 屏幕左上角 (0,0) 不算 UI`);
  }
  /* 1280×800 点名:cg4 实测的 (1008,396) —— 背包标题栏,修前 false */
  const [w, h] = [1280, 800];
  eq(uiConsumesPoint(hitArgs(UiPanel.RECIPE_TREE), layoutsOf(w, h), inventoryTabCategories(), w, h, 1008, 396), true,
    '1280×800 配方树开着:cg4 实测点 (1008,396)(背包标题栏)必须算 UI');
});

test('FND597-3 并入与配方树高度无关:recipeNodes 取 0 / 3 / 20 / 不给,背包空白点都算 UI', () => {
  const tabs = inventoryTabCategories();
  for (const [w, h] of [[1280, 800], [360, 640]] as const) {
    const layouts = layoutsOf(w, h);
    for (const nodes of [0, 3, 20, undefined]) {
      const args = hitArgs(UiPanel.RECIPE_TREE, nodes);
      for (const pt of blankProbes(layouts.inv)) {
        eq(uiConsumesPoint(args, layouts, tabs, w, h, pt.x, pt.y), true,
          `${w}×${h} recipeNodes=${String(nodes)}:背包${pt.name}算 UI`);
      }
    }
  }
});

test('FND597-4 只有 RECIPE_TREE 才并背包:背包开着不并配方,画架 / 音高 / 模式面板开着不并背包,面板关着一律不吃', () => {
  const tabs = inventoryTabCategories();
  const others = [UiPanel.PIXEL_EASEL, UiPanel.PITCH_EDITOR, UiPanel.PARTY] as const;
  const seen = new Map<UiPanel, number>();
  for (const [w, h] of VIEWPORTS) {
    const layouts = layoutsOf(w, h);

    /* 背包开着:配方矩形里、背包之外的点不算 UI(配方树没开,不画) */
    const recipe = panelRectOf(UiPanel.RECIPE_TREE, w, h, 20, 4)!;
    const rp = { x: recipe.x + 1, y: recipe.y + 1 };
    if (!inRect(layouts.inv.panel, rp.x, rp.y)) {
      eq(uiConsumesPoint(hitArgs(UiPanel.INVENTORY), layouts, tabs, w, h, rp.x, rp.y), false,
        `${w}×${h} 背包开着:配方矩形左上内侧(${rp.x},${rp.y})不算 UI`);
      seen.set(UiPanel.INVENTORY, (seen.get(UiPanel.INVENTORY) ?? 0) + 1);
    }

    /* 其它面板开着:背包面板内、且不在自己的容器里、也不是自己的部件的点,不算 UI */
    for (const panel of others) {
      const own = panelRectOf(panel, w, h, 20, 4)!;
      const args = hitArgs(panel);
      for (const pt of blankProbes(layouts.inv)) {
        if (inRect(own, pt.x, pt.y)) continue;
        if (hitUiPanel(args, layouts, tabs, w, h, pt.x, pt.y).kind !== 'none') continue;
        eq(uiConsumesPoint(args, layouts, tabs, w, h, pt.x, pt.y), false,
          `${w}×${h} ${panel} 开着:背包${pt.name}(${pt.x},${pt.y})不在它自己的容器里 ⇒ 不算 UI`);
        seen.set(panel, (seen.get(panel) ?? 0) + 1);
      }
    }

    /* 面板关着:背包空白点也不吃 */
    for (const pt of blankProbes(layouts.inv)) {
      eq(uiConsumesPoint(hitArgs(UiPanel.NONE), layouts, tabs, w, h, pt.x, pt.y), false,
        `${w}×${h} 面板关着:背包${pt.name}不算 UI`);
    }
  }
  for (const panel of [UiPanel.INVENTORY, ...others]) {
    ok((seen.get(panel) ?? 0) >= 1, `${panel}:前提 —— 至少有一个点真的下了「不并入」断言(否则这条对误并入没有牙)`);
  }
});

test('FND597-5 并入的是入参 layouts.inv(与同一次调用里部件命中同矩形),不是按视口现算的背包矩形', () => {
  const tabs = inventoryTabCategories();
  const [aw, ah] = [1280, 800] as const; // 缓存布局对应的视口
  const [bw, bh] = [360, 640] as const; // 传进来的「当前视口」(与缓存不同,只为把两个矩形分开)
  const cached = layoutInventoryPanel(aw, ah);
  const fresh = layoutInventoryPanel(bw, bh).panel;
  const layouts: UiHitLayouts = { inv: cached, pitch: layoutPitchPanel(aw, ah) };
  const recipeB = panelRectOf(UiPanel.RECIPE_TREE, bw, bh, 20, 4)!;
  const args = hitArgs(UiPanel.RECIPE_TREE);

  const inCached = { x: cached.panel.x + cached.panel.w / 2, y: cached.panel.y + 1 };
  ok(inRect(cached.panel, inCached.x, inCached.y) && !inRect(fresh, inCached.x, inCached.y) && !inRect(recipeB, inCached.x, inCached.y),
    '前提:该点在缓存背包矩形内、在现算背包矩形与配方矩形之外');
  eq(hitInventoryPanel(cached, inCached.x, inCached.y, 0, tabs), { kind: 'none' }, '前提:该点是空白点');
  eq(uiConsumesPoint(args, layouts, tabs, bw, bh, inCached.x, inCached.y), true, '缓存背包矩形内的空白点算 UI');

  const inFresh = { x: fresh.x + 1, y: fresh.y + fresh.h / 2 };
  ok(inRect(fresh, inFresh.x, inFresh.y) && !inRect(cached.panel, inFresh.x, inFresh.y) && !inRect(recipeB, inFresh.x, inFresh.y),
    '前提:该点在现算背包矩形内、在缓存背包矩形与配方矩形之外');
  eq(uiConsumesPoint(args, layouts, tabs, bw, bh, inFresh.x, inFresh.y), false, '只在现算背包矩形内的点不算 UI(部件命中也认缓存那一份)');
});

report('WS-FND-597');

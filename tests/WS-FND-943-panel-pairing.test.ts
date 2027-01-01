/** END-02。量同屏的两块实际几何,再让画布与命中走各自的生产入口。 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { UiOverlay, type UiDrawState } from '../client/src/three/ui_binding.ts';
import { buildView, SLOTS_PER_PAGE } from '../client/src/ui/inventory.ts';
import { partyPanelOf } from '../client/src/ui/party_panel.ts';
import { buildRecipeTree } from '../client/src/ui/recipe_tree.ts';
import { UiPanel } from '../client/src/ui/state_machine.ts';
import { createTouchBar, layoutTouchBar, type TouchBarLayout } from '../client/src/ui/touch_bar.ts';
import {
  layoutInventoryPanel, layoutPartyPanel, layoutRecipePanel, panelRectOf, slotRect, type PanelRect,
} from '../client/src/ui/panel_layout.ts';

const sizes = [[320, 568], [390, 844], [480, 510], [480, 320], [568, 270], [568, 320],
  [667, 375], [740, 360], [844, 390], [932, 430], [1280, 720]] as const;
const overlaps = (a: PanelRect, b: PanelRect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('FND943-1 单开不缩格,同屏不重叠,长树、短树共用同一块背包', () => {
  eq(layoutInventoryPanel(480, 320).cell, 21, '单开仍随原视口高度算格');
  eq(layoutInventoryPanel(480, 320, true).cell, 15, '同屏给详情留足最小宽度');
  for (const [w, h] of sizes) {
    const bag = layoutInventoryPanel(w, h, true);
    for (const n of [1, 4, 99]) {
      const recipe = layoutRecipePanel(w, h, n);
      eq(panelRectOf(UiPanel.RECIPE_TREE, w, h, n), recipe.panel, '点击容器与绘制同源');
      ok(!overlaps(bag.panel, recipe.panel), w + '×' + h + ' 详情不挡背包');
      for (const r of [bag.panel, recipe.panel, bag.pager, ...recipe.rows.map(row => row.rect)]) {
        ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h, '实际行、分页和面板都在屏内');
      }
      if (w < h) ok(recipe.panel.y >= 144, '竖屏让出血量卡');
    }
  }
});

test('FND943-2 关闭键避让两块内容,已经收起的顶栏按钮不吞触点', () => {
  const bar = createTouchBar(() => {});
  const actual = bar as unknown as { layoutFor(w: number, h: number): TouchBarLayout };
  bar.setActivePanel(UiPanel.RECIPE_TREE);
  for (const [w, h] of sizes) {
    const layout = actual.layoutFor(w, h);
    const close = layout.buttons.find(b => b.id === 'close')!.rect;
    if (w <= 640) eq(layout.buttons.map(b => b.id), ['close'], '窄屏收起的按钮退出命中');
    const bag = layoutInventoryPanel(w, h, true);
    for (const r of [bag.title, bag.tabStrip, layoutRecipePanel(w, h, 99).panel]) {
      ok(!overlaps(close, r), w + '×' + h + ' 关闭键不压标题、标签和材料');
    }
  }
  bar.setActivePanel(UiPanel.NONE);
  eq(actual.layoutFor(320, 568), layoutTouchBar(320, 568), '关面板恢复整排按钮');
});

type TextCall = { text: string; x: number; width: number; align: string };
function withCanvas(check: (ui: UiOverlay, calls: TextCall[]) => void) {
  const calls: TextCall[] = [];
  const target = {
    textAlign: 'left',
    fillText(text: string, x: number, _y: number, width: number) {
      calls.push({ text, x, width, align: this.textAlign });
    },
  };
  const ctx = new Proxy(target, { get: (t, k) => k in t ? Reflect.get(t, k) : () => undefined });
  const canvas = { style: {}, isConnected: true, getContext: () => ctx };
  const g = globalThis as unknown as { window?: unknown; document?: unknown };
  const old = { window: g.window, document: g.document };
  try {
    g.document = { createElement: () => canvas };
    g.window = { innerWidth: 320, innerHeight: 568, devicePixelRatio: 1 };
    check(new UiOverlay({ appendChild() {} } as unknown as HTMLElement), calls);
  } finally {
    if (old.window === undefined) delete g.window; else g.window = old.window;
    if (old.document === undefined) delete g.document; else g.document = old.document;
  }
}

const state = (panel: UiPanel, mode = 0): UiDrawState => ({
  panel, openProgress: 1, view: buildView({ page: 1 }), invQuery: '', hoverSlot: -1,
  recipe: buildRecipeTree(351, 4), recipeId: 351, recipeBatches: 4, recipeNote: '',
  partyPanel: partyPanelOf({ partyMode: mode }, 0), partyModeNote: '',
  party: { active: mode > 0, text: '进行中的比分' }, rush: { total: 0 },
  telegraphRing: [], blueprintOutline: [], keysHint: '',
} as unknown as UiDrawState);

test('FND943-3 画过配方后旋转,新首格与末格按原页命中,回单包恢复尺寸', () => {
  withCanvas((ui, calls) => {
    const s = state(UiPanel.RECIPE_TREE);
    ui.draw(s);
    ok(calls.some(c => c.text.includes('#351') && c.width === layoutRecipePanel(320, 568, 1).title.w),
      '标题宽度来自当前配方布局');
    ui.resize(480, 320);
    const bag = layoutInventoryPanel(480, 320, true);
    eq(ui.invLayout, bag, '旋转后到下一次绘制之间也不能退回独立包');
    ui.draw(s);
    eq(ui.invLayout, bag, '重绘后使用同屏布局');
    for (const i of [0, SLOTS_PER_PAGE - 1]) {
      const r = slotRect(bag, i);
      eq(ui.hit(s, r.x + r.w / 2, r.y + r.h / 2), { kind: 'slot', indexInPage: i, slot: SLOTS_PER_PAGE + i }, '第二页命中');
    }
    ui.draw(state(UiPanel.INVENTORY));
    eq(ui.invLayout, layoutInventoryPanel(480, 320), '恢复独立包');
  });
});

test('FND943-4 画布的派对标题和当前档有独立宽度,活动比分不会覆盖选档', () => {
  withCanvas((ui, calls) => {
    for (const [w, h] of sizes) for (const mode of [0, 1]) {
      ui.resize(w, h);
      calls.length = 0;
      const s = state(UiPanel.PARTY, mode);
      ui.draw(s);
      const L = layoutPartyPanel(w, h, s.partyPanel.rows.length);
      const title = calls.find(c => c.text.startsWith('派对 ·'))!;
      const current = calls.find(c => c.text === s.partyPanel.currentText)!;
      eq(current.align, 'right', '当前档靠右');
      ok(title.x + title.width + 8 <= current.x - current.width, '长文案也留缝');
      eq(current.x, L.current.x + L.current.w, '当前档按右侧独立标题栏排版');
      if (w === 568 && h === 270) ok(current.x <= w - 40, '避开挪到右上角的关闭键');
      ok(!calls.some(c => c.text === '进行中的比分'), '比分暂时让位');
    }
    ui.draw(state(UiPanel.NONE, 1));
    ok(calls.some(c => c.text === '进行中的比分'), '关闭菜单恢复比分');
  });
});

test('FND943-5 320 宽开配方,主线卡正文留三行,背包和配方都不被祭坛说明截走点击', () => {
  const page = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const card = /body\.recipe-open #mainline_line\s*\{([^}]*max-width:[^}]*)\}/.exec(page)![1]!;
  ok(/top:\s*env\(safe-area-inset-top, 0px\)/.test(card), '零安全区从顶部起排');
  const height = Number(/max-height:\s*(\d+)px/.exec(card)![1]);
  ok(height - 12 >= 3 * 16 && height <= 62, '三行正文加边框内边距止于血量卡上方');
  const reserved = Number(/max-width:\s*calc\(100vw - (\d+)px/.exec(card)![1]);
  const close = layoutTouchBar(320, 568).buttons.find(b => b.id === 'close')!.rect;
  ok(8 + 320 - reserved <= close.x && 320 - reserved - 24 >= 19 * 12, '正文每行至少 19 字且卡片不压关闭键');
  for (const name of ['bag-open', 'recipe-open']) {
    const after = page.split('body.' + name + ' #gh_bobo_altar_read')[1];
    ok(after !== undefined && /display:\s*none\s*!important/.test(after.split('}')[0]!), '祭坛说明让位');
  }
});
test('FND943-6 真实画布这一帧切换触屏栏与网页标记,无需等诊断读数', () => {
  const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const start = main.indexOf('handle.setPaintedPanelSink((panel) => {');
  const end = main.indexOf('\n  });', start);
  ok(start > 0 && end > start && start < main.indexOf('if (nowMs - lastPollMs >= 500)'), '注册不在慢档里');
  ok(boot.includes('setPaintedPanelSink: (fn) => ui.setPaintedPanelSink(fn)'), '实际画布端口');
  eq(main.split('touchBar.setActivePanel(').length - 1, 1, '诊断轮询不能在稍后改回旧面板');
  ok(main.includes('handle.setPaintedPanelSink(null)'), '卸载时撤销回调');
  const wire = new Function('handle', 'UiPanel', 'document', 'coarsePointer', 'touchBar',
    "let panelNote = '';\n" + main.slice(start, end + '\n  });'.length));
  withCanvas((ui) => {
    const events: UiPanel[] = [];
    const classes = new Set<string>();
    const doc = { body: { classList: { toggle(name: string, show: boolean) {
      if (show) classes.add(name); else classes.delete(name);
    } } } };
    const bar = { setActivePanel(panel: UiPanel) { events.push(panel); } };
    wire(ui, UiPanel, doc, true, bar);
    ui.draw(state(UiPanel.NONE));
    ui.draw(state(UiPanel.INVENTORY));
    eq([...classes], ['bag-open'], '首次画包即避让');
    ui.draw(state(UiPanel.RECIPE_TREE));
    eq([...classes], ['recipe-open'], '切换同一帧清除旧标记');
    ui.draw(state(UiPanel.RECIPE_TREE));
    ui.draw(state(UiPanel.NONE));
    eq(classes.size, 0, '关闭即恢复');
    eq(events, ['NONE', 'INVENTORY', 'RECIPE_TREE', 'NONE'], '只在首次、变化时通知');
    wire(ui, UiPanel, doc, false, bar);
    ui.draw(state(UiPanel.INVENTORY));
    eq(classes.size, 0, '非触屏不挂手机样式');
    ui.setPaintedPanelSink(null);
    ui.draw(state(UiPanel.RECIPE_TREE));
    eq(events.length, 5, '撤销后不再通知');
  });
});

test('FND943-7 触屏重排中断后,下一帧同一面板仍须补齐布局', () => {
  withCanvas((ui) => {
    const bar = createTouchBar(() => {});
    let attempts = 0;
    bar.relayout = () => {
      attempts++;
      if (attempts === 1) throw new Error('一次性重排中断');
    };
    ui.setPaintedPanelSink(panel => bar.setActivePanel(panel));
    const s = state(UiPanel.RECIPE_TREE);
    ui.draw(s);
    eq(attempts, 1, '首次失败仍画完');
    ui.draw(s);
    eq(attempts, 2, '下一帧补排');
    ui.draw(s);
    eq(attempts, 2, '成功后同一面板不再重排');
  });
});

report('WS-FND-943');

/**
 * WS-FND-906:手机上的背包面板 —— 点「背包」/「关闭」关得上、分类标签读得出、格子上没有别的控件压着。
 *
 * 2026-12-28 无头浏览器实拍:点这两个钮后背包仍画在屏幕上。这条路直接调 `transition('CLOSED')`,
 * 状态机没清面板值,而画面板、背包打开时收起其它控件都只看面板值。
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import { UiPanel, UiState, UiStateMachine } from '../client/src/ui/state_machine.ts';

const opened = (): UiStateMachine => {
  const m = new UiStateMachine();
  m.open(UiPanel.INVENTORY);
  return m;
};

test('FND906-1 前提:打开后面板值是背包', () => {
  eq(opened().activePanel, UiPanel.INVENTORY, '打开了背包');
});

test('FND906-2 ★ 触屏关闭走 transition:面板值清掉', () => {
  const m = opened();
  m.transition(UiState.CLOSED, 'touch-close');
  eq(m.activePanel, UiPanel.NONE, '关上后不再是背包');
});

test('FND906-3 关上后能再打开', () => {
  const m = opened();
  m.transition(UiState.CLOSED, 'touch-close');
  m.open(UiPanel.INVENTORY);
  eq(m.activePanel, UiPanel.INVENTORY, '第二次打开');
});

test('FND906-4 开着背包直接换别的面板:新面板不被清掉', () => {
  const m = opened();
  m.open(UiPanel.RECIPE_TREE);
  eq(m.activePanel, UiPanel.RECIPE_TREE, '换到配方');
});

/* 分类标签与收起控件。别名导入:不和上面的名字撞。 */
import { readFileSync as read906 } from 'node:fs';
import { eq as eq906, ok as ok906, test as test906 } from '../shared/testing/harness.ts';
import { inventoryTabCategories as cats906, inventoryTabLabelLines as lines906 } from '../client/src/three/ui_binding.ts';
import { CANVAS_FONT_PX as FONT906 } from '../client/src/ui/a11y.ts';
import { BUCKETS as BUCKETS906 } from '../client/src/ui/inventory.ts';
import { layoutInventoryPanel as layout906 } from '../client/src/ui/panel_layout.ts';

test906('FND906-5 ★ 320 与 390 宽:分类标签每一行都放得进自己那一格,且互不重名', () => {
  const names = ['全部', ...BUCKETS906.map((b) => b.label)];
  eq906(cats906().length, names.length, '标签数');
  for (const [w, h] of [[320, 568], [390, 844]] as const) {
    const tabW = layout906(w, h).tabStrip.w / names.length;
    const drawn = names.map((n) => lines906(n, tabW));
    for (const rows of drawn) for (const row of rows) ok906(row.length * FONT906 < tabW, `${w} 宽: ${row}`);
    eq906(new Set(drawn.map((rows) => rows.join(''))).size, names.length, `${w} 宽: 简称不重名`);
  }
});

test906('FND906-6 格子够宽时仍画全名', () => {
  eq906(lines906('自然矿物', 100), ['自然矿物'], '全名');
});

test906('FND906-7 ★ 背包摊开时收起压着格子的控件,背包钮所在的按钮栏留着', () => {
  const html = read906(new URL('../client/index.html', import.meta.url), 'utf8');
  const from = html.indexOf('body.bag-open');
  ok906(from > 0, '有收起规则');
  const rule = html.slice(from, html.indexOf('{ display: none !important; }', from));
  for (const sel of ['#touch_actions', '#gh_hotbar', '#gh_dismantle', '#alchemy_entry', '#bounty_entry', '[data-action-key="e"]', '[data-action-key="f"]']) {
    ok906(rule.includes(`body.bag-open ${sel}`), sel);
  }
  ok906(!rule.includes('#touch_bar'), '按钮栏不能藏,否则关不上背包');
  const main = read906(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  ok906(main.includes("classList.toggle('bag-open', coarsePointer && panel === UiPanel.INVENTORY)"), '只在手机上、背包开着时收起');
});

/* 背包小格子里的件数(G104)。用真实绘制代码在假画布上记下画出的文字。 */
import { UiOverlay as Overlay906 } from '../client/src/three/ui_binding.ts';
import { buildOwnInventoryView as own906, parseOwnInventory as parse906 } from '../client/src/ui/inventory.ts';

/** 320×568 假画布上只画背包,记下画出的每一段文字(描边与填充分开)。 */
function bagTexts906(hoverSlot: number): { fill: string[]; stroke: string[] } {
  const fill: string[] = [], stroke: string[] = [];
  const store: Record<string, unknown> = {
    measureText: () => ({ width: 0 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    fillText: (t: string) => { fill.push(t); },
    strokeText: (t: string) => { stroke.push(t); },
  };
  const ctx = new Proxy(store, {
    get: (t, k) => (typeof k !== 'string' || k in t ? t[k as string] : () => undefined),
  });
  const canvas = { style: { cssText: '', width: '', height: '' }, id: '', width: 0, height: 0, getContext: (): unknown => ctx };
  const g = globalThis as unknown as { document?: unknown; window?: unknown };
  g.document = { createElement: (): unknown => canvas };
  g.window = { innerWidth: 320, innerHeight: 568, devicePixelRatio: 1 };
  const ui = new Overlay906({ appendChild: (): void => undefined } as unknown as HTMLElement);
  fill.length = 0; stroke.length = 0;
  const snapshot = parse906({ '101': 1, '102': 2, '103': 128 }, 200, {});
  ok906(snapshot !== null, '前提:件数帧可解析');
  (ui as unknown as { drawInventory(s: unknown, a: number): void }).drawInventory(
    { view: own906(snapshot), hoverSlot, dragging: false, dragFrom: -1, activeCategory: null, invQuery: '' }, 1,
  );
  return { fill, stroke };
}

test906('FND906-8 ★ 背包格子:只有 1 件时不画件数,2 件起照画;点按详情仍给精确件数', () => {
  const digits = (xs: string[]): string[] => xs.filter((t) => /^\d+$/.test(t));
  const grid = bagTexts906(-1);
  eq906(digits(grid.fill), ['2', '128'], '填充的件数');
  eq906(digits(grid.stroke), ['2', '128'], '描边的件数');
  ok906(bagTexts906(0).fill.some((t) => t.endsWith(' ×1')), '点中只有 1 件的格子,详情写出 ×1');
});

report('WS-FND-906');

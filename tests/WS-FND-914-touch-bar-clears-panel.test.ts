/**
 * WS-FND-914:手机横着拿时,顶部按钮栏要给打开的背包、配方面板让位(G105 第 4 步)。
 *
 * 改前实拍(2026-12-28,568×320):右上角那一横排盖住背包的件数标题和分类标签。
 * 这条栏的画法和点按判定取同一份布局,所以这里量布局、也量命中:只挪画面不挪判定,
 * 原处照样把点在格子上的手指吞掉。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { layoutInventoryPanel, layoutRecipePanel, type PanelRect } from '../client/src/ui/panel_layout.ts';
import {
  createTouchBar, hitTouchBar, layoutTouchBar, layoutTouchBarClearOf, touchButtons, TOUCH_BUTTON_SIZE_PX,
} from '../client/src/ui/touch_bar.ts';
import { UiPanel } from '../client/src/ui/state_machine.ts';

const LANDSCAPE = [
  [568, 270], [568, 320], [667, 325], [667, 375], [740, 360], [844, 340], [844, 390], [932, 430],
] as const;
const PORTRAIT = [[320, 568], [375, 667], [390, 844]] as const;
/* 配方树节点数决定详情框多高:少、中、多各量一次。 */
const NODE_COUNTS = [1, 8, 99] as const;
const BUTTONS = touchButtons();

const overlaps = (a: PanelRect, b: PanelRect): boolean =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const centre = (r: PanelRect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
const inside = (r: PanelRect, x: number, y: number): boolean =>
  x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const onScreen = (r: PanelRect, w: number, h: number): boolean =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;
const bagAvoid = (w: number, h: number): PanelRect[] => [layoutInventoryPanel(w, h).panel];
/* 配方界面同时画左上的详情框和右侧的背包格子,两块都要让。 */
const recipeAvoid = (w: number, h: number, n: number): PanelRect[] =>
  [layoutRecipePanel(w, h, n).panel, layoutInventoryPanel(w, h).panel];

test('FND914-1 前提:默认那一横排在这些横屏尺寸上确实压着背包面板', () => {
  eq(BUTTONS.length, 7, '手机上是 7 个钮');
  for (const [w, h] of LANDSCAPE) {
    ok(overlaps(layoutTouchBar(w, h, BUTTONS).bar, bagAvoid(w, h)[0]!), `${w}x${h} 应当压着`);
  }
});

test('FND914-2 ★ 横屏开背包:7 个钮一个不少,在屏内,不压面板,彼此不叠', () => {
  for (const [w, h] of LANDSCAPE) {
    const panel = bagAvoid(w, h)[0]!;
    const moved = layoutTouchBarClearOf(w, h, [panel], BUTTONS);
    eq(moved.buttons.map((b) => b.id), BUTTONS.map((b) => b.id), `${w}x${h} 按钮一个不少`);
    moved.buttons.forEach((b, i) => {
      ok(onScreen(b.rect, w, h), `${w}x${h} ${b.id} 在屏内`);
      ok(!overlaps(b.rect, panel), `${w}x${h} ${b.id} 不压面板`);
      for (const other of moved.buttons.slice(i + 1)) {
        ok(!overlaps(b.rect, other.rect), `${w}x${h} ${b.id} 与 ${other.id} 不叠`);
      }
    });
  }
});

test('FND914-3 ★ 横屏开配方:只留「关」,在格子右上角,不压详情框和分类标签', () => {
  for (const [w, h] of LANDSCAPE) {
    for (const n of NODE_COUNTS) {
      const grid = layoutInventoryPanel(w, h);
      const moved = layoutTouchBarClearOf(w, h, recipeAvoid(w, h, n), BUTTONS);
      eq(moved.buttons.map((b) => b.id), ['close'], `${w}x${h} ${n} 节点:只剩「关」`);
      const close = moved.buttons[0]!.rect;
      ok(onScreen(close, w, h), `${w}x${h} 「关」在屏内`);
      eq(close.x + close.w, grid.panel.x + grid.panel.w, `${w}x${h} 靠格子右沿`);
      eq(close.y, grid.panel.y, `${w}x${h} 靠格子上沿`);
      ok(!overlaps(close, grid.tabStrip), `${w}x${h} 不压分类标签`);
      ok(!overlaps(close, layoutRecipePanel(w, h, n).panel), `${w}x${h} 不压详情框`);
    }
  }
});

test('FND914-4 ★ 点按判定跟着画面走:新位置点得中,腾出来的原处不再吞点按', () => {
  for (const [w, h] of LANDSCAPE) {
    for (const avoid of [bagAvoid(w, h), recipeAvoid(w, h, 8)]) {
      const moved = layoutTouchBarClearOf(w, h, avoid, BUTTONS);
      for (const b of moved.buttons) {
        eq(hitTouchBar(moved, ...centre(b.rect)), b.id, `${w}x${h} ${b.id} 新位置点得中`);
      }
      let freed = 0;
      for (const old of layoutTouchBar(w, h, BUTTONS).buttons) {
        const [px, py] = centre(old.rect);
        if (moved.buttons.some((b) => inside(b.rect, px, py))) continue;
        eq(hitTouchBar(moved, px, py), null, `${w}x${h} ${old.id} 的原处不再命中`);
        freed += 1;
      }
      ok(freed > 0, `${w}x${h} 至少腾出一个原位置`);
    }
  }
});

test('FND914-5 竖着拿、没开面板、面板不相交时,按钮栏原样不动', () => {
  const same = (w: number, h: number, avoid: PanelRect[], why: string): void => {
    eq(
      JSON.stringify(layoutTouchBarClearOf(w, h, avoid, BUTTONS)),
      JSON.stringify(layoutTouchBar(w, h, BUTTONS)),
      `${w}x${h} ${why}`,
    );
  };
  /* 竖屏开配方时详情框在按钮栏底下,这一步只改横屏(缺口另记)。 */
  for (const [w, h] of PORTRAIT) same(w, h, recipeAvoid(w, h, 8), '竖屏');
  for (const [w, h] of LANDSCAPE) {
    same(w, h, [], '没开面板');
    same(w, h, [{ x: 0, y: h - 10, w: 10, h: 10 }], '面板在左下角,碰不到按钮栏');
  }
});

/* 够 `TouchBar.mount` 用的最小 DOM:只记样式和子节点。 */
interface FakeEl {
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: FakeEl[];
  textContent: string;
  setAttribute(): void;
  addEventListener(): void;
  appendChild(child: FakeEl): void;
}
const fakeEl = (): FakeEl => ({
  style: {}, dataset: {}, children: [], textContent: '',
  setAttribute() {}, addEventListener() {},
  appendChild(child) { this.children.push(child); },
});

test('FND914-6 ★ 挂上去的按钮栏:开关面板就重排,收起的钮点不中,关掉面板全回来', () => {
  const [vw, vh] = [568, 320];
  const root = Object.assign(fakeEl(), {
    ownerDocument: {
      createElement: fakeEl,
      defaultView: { innerWidth: vw, innerHeight: vh, addEventListener() {}, removeEventListener() {} },
    },
  });
  const bar = createTouchBar(() => {});
  bar.mount(root as unknown as HTMLElement);
  const els = root.children[0]!.children;
  const all: string[] = BUTTONS.map((b) => b.id);
  const shown = (): string[] => els.filter((e) => e.style.visibility !== 'hidden').map((e) => e.dataset.touchId!);
  const at = (id: string): string[] => {
    const e = els.find((x) => x.dataset.touchId === id)!;
    return [e.style.left!, e.style.top!];
  };
  const home = all.map(at);
  eq(shown(), all, '开局 7 个钮');
  const oldAttack = centre(layoutTouchBar(vw, vh, BUTTONS).buttons[0]!.rect);
  eq(bar.hitAt(...oldAttack), 'attack', '开局原位点得中');

  bar.setActivePanel(UiPanel.RECIPE_TREE);
  eq(shown(), ['close'], '开配方只剩「关」');
  const grid = layoutInventoryPanel(vw, vh).panel;
  const left = grid.x + grid.w - TOUCH_BUTTON_SIZE_PX;
  eq(at('close'), [`${left}px`, `${grid.y}px`], '「关」画在格子右上角');
  eq(bar.hitAt(left + 1, grid.y + 1), 'close', '画在哪点在哪');
  eq(bar.hitAt(...oldAttack), null, '收起的钮点不中');

  bar.setActivePanel(UiPanel.INVENTORY);
  eq(shown(), all, '开背包 7 个钮都回来');
  ok(at('attack')[0] !== home[0]![0], '挪到面板旁边');
  eq(bar.hitAt(...oldAttack), null, '原处腾给面板');

  bar.setActivePanel(UiPanel.NONE);
  eq(shown(), all, '关掉面板全在');
  eq(all.map(at), home, '回到原位');
});

report('WS-FND-914');

/**
 * WS-FND-216 · 触屏合成面板(阶段 A:纯逻辑判据)。
 *
 * 守的是「手机上不碰键盘也能合成」:键盘入口是 N(`action_binding.ts` 的 `ENTRY_KEYS.n`),
 * 触屏此前没有入口 ⇒ 玩家背着木头也只能干看。面板的纯逻辑 ——「当前背包能合成哪些 /
 * 点了不能合成的给什么理由」—— 必须与服务端 `CRAFT`(`server/src/net/actions/craft.ts`)
 * 用**同一把尺子**(`matchRecipeByTags`),否则面板亮着、点下去被拒,比没有面板更糟。
 *
 * 后半(FND216-9 起)用最小假 DOM 驱动 DOM 壳 `client/src/ui/touch_actions.ts` 的**真实代码**:
 * 纯函数管不到「点哪里发什么、背包变了才重绘、不让摇杆抢手势、热区与安全区」这些接线。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-216-touch-craft-panel.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID, matchRecipeByTags } from '../shared/constants/items.ts';
import { craftRows, craftSummary, craftTap } from '../client/src/ui/craft_panel.ts';
import { createTouchActions } from '../client/src/ui/touch_actions.ts';
import { createGameHud } from '../client/src/ui/game_hud.ts';
import type { HaveDetail } from '../client/src/net/have_ledger.ts';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 内容表里所有「有配方」的产物 id。 */
const recipeIds = [...ITEM_BY_ID.values()]
  .filter((d) => d.recipe !== undefined || d.recipeAnyTag !== undefined)
  .map((d) => d.id);

/** 配方里出现过的全部材料 id(造随机背包用,保证随机背包真的有机会凑出配方)。 */
const ingredientIds = [...new Set(
  [...ITEM_BY_ID.values()].flatMap((d) => Object.keys(d.recipe ?? {}).map(Number)),
)].sort((a, b) => a - b);

const nameOf = (id: number): string => ITEM_BY_ID.get(id)?.name ?? `#${id}`;

test('FND216-1 空背包:一件都合成不了,面板有话说(不是一片空白)', () => {
  const rows = craftRows({});
  eq(rows.filter((r) => r.craftable).length, 0, '空背包不该有可合成项');
  ok(craftSummary({}).length > 0, '空背包也要给一行说明');
  ok(!craftSummary({}).includes('undefined'), '说明里不许漏出 undefined');
});

test('FND216-2 有 1 块木头:精刨松木板(151)可合成,一次产出 2 件', () => {
  const row = craftRows({ 101: 1 }).find((r) => r.itemId === 151);
  ok(row !== undefined, '151 必须出现在列表里');
  if (row === undefined) return;
  eq(row.craftable, true, '151 只要 101×1,背包够');
  eq(row.output, 2, '151 一次产出 2 件(内容表 output)');
  eq(row.name, nameOf(151), '名字取内容表,不手写');
  eq(row.reason, '', '可合成的行没有"拒绝理由"');
});

test('FND216-3 与服务端同尺:随机背包下「面板说能合成」恒等于「matchRecipeByTags 说 ok」', () => {
  const rng = mulberry32(216);
  let craftableTotal = 0;
  for (let round = 0; round < 60; round++) {
    const have: Record<string, number> = {};
    const kinds = 1 + Math.floor(rng() * 6);
    for (let k = 0; k < kinds; k++) {
      const id = ingredientIds[Math.floor(rng() * ingredientIds.length)];
      have[String(id)] = 1 + Math.floor(rng() * 4);
    }
    const shown = new Set(craftRows(have).filter((r) => r.craftable).map((r) => r.itemId));
    const truth = new Set(recipeIds.filter((id) => matchRecipeByTags(id, have as Record<number, number>).ok));
    eq([...shown].sort((a, b) => a - b), [...truth].sort((a, b) => a - b), `第 ${round} 个背包`);
    craftableTotal += truth.size;
  }
  /* 防空转:60 个随机背包里总得有一批真能合成的,否则上面的相等只是 [] == []。 */
  ok(craftableTotal >= 20, `随机背包至少凑出 20 次可合成(实得 ${craftableTotal})`);
});

test('FND216-4 材料不够:行里写明「还差什么」,用物品名而不是裸编号', () => {
  /* 155 黄铜金属锭 = 112×2 + 101×1;只给 112×1 + 101×1 ⇒ 差 112×1。 */
  const row = craftRows({ 112: 1, 101: 1 }).find((r) => r.itemId === 155);
  ok(row !== undefined, '拥有部分材料的配方要列出来(让玩家知道还差什么)');
  if (row === undefined) return;
  eq(row.craftable, false, '材料不够不能亮');
  ok(row.reason.includes(nameOf(112)), `理由要点名缺的材料「${nameOf(112)}」:${row.reason}`);
  ok(row.reason.includes('×1'), `理由要写差几个:${row.reason}`);
  ok(!/#\d/.test(row.reason), `理由里不许出现裸编号:${row.reason}`);
});

test('FND216-5 点一下的结局:可合成 ⇒ 带账本副本发 CRAFT;不可合成 ⇒ 不发 + 理由', () => {
  const have = { 101: 1 };
  const go = craftTap(151, have);
  eq(go.send, true, '可合成要发');
  if (go.send) {
    eq(go.input.itemId, 151, 'itemId 原样');
    eq(go.input.have, { 101: 1 }, 'have 是账本内容');
    ok(go.input.have !== have, 'have 必须是副本,不能把账本引用递出去让下游改');
  }
  const no = craftTap(155, { 112: 1, 101: 1 });
  eq(no.send, false, '材料不够不发');
  if (!no.send) ok(no.reason.includes(nameOf(112)), `不发时要说理由:${no.reason}`);
  const ghost = craftTap(999999, {});
  eq(ghost.send, false, '内容表里没有的编号不发');
  if (!ghost.send) ok(ghost.reason.length > 0, '未知编号也要有话说');
});

test('FND216-6 排序:可合成的排在前面,组内按编号升序(手指够得着的在最上面)', () => {
  const rows = craftRows({ 101: 3, 112: 1, 118: 2 });
  const firstBlocked = rows.findIndex((r) => !r.craftable);
  if (firstBlocked >= 0) {
    ok(rows.slice(firstBlocked).every((r) => !r.craftable), '可合成项不许夹在置灰项后面');
  }
  const head = rows.filter((r) => r.craftable).map((r) => r.itemId);
  eq(head, [...head].sort((a, b) => a - b), '可合成组按编号升序');
});

test('FND216-7 说明行:空背包 / 只有灰项 / 有可合成项 三种局面各说各的,可合成时带件数', () => {
  const grey: HaveDetail = { 112: 1 };
  ok(craftRows(grey).length > 0 && craftRows(grey).every((r) => !r.craftable), '前提:只有 112×1 时有行但全是灰的');
  const empty = craftSummary({});
  const blockedOnly = craftSummary(grey);
  const some = craftSummary({ 101: 1 });
  eq(new Set([empty, blockedOnly, some]).size, 3, '三种局面的说明必须互不相同');
  const n = craftRows({ 101: 1 }).filter((r) => r.craftable).length;
  ok(n > 0 && some.includes(String(n)), `可合成时要写件数 ${n}:${some}`);
  ok(!blockedOnly.includes('能合成') && !empty.includes('能合成'), `没有可合成项时不许说「能合成」:${blockedOnly} / ${empty}`);
});

test('FND216-8 配方文案:确定件写「名字×数量」,留白槽写「任意染料」且代表件不重复计入;0 件的条目不算「背包里有」', () => {
  eq(craftRows({ 101: 1 }).find((r) => r.itemId === 151)?.needs, '暖松原木×1', '151 配方文案');
  eq(
    craftRows({ 165: 1, 166: 1 }).find((r) => r.itemId === 237)?.needs,
    '陶瓷空药水瓶×1 + 任意染料×1',
    '237 里的 166 是留白槽的代表件,只写一次「任意染料」',
  );
  eq(craftRows({ 112: 0 }).length, 0, '账本里 0 件的条目不能让配方冒出来');
});

/* ═════════════ DOM 壳(client/src/ui/touch_actions.ts)═════════════
 * 纯函数的判据管不到「点哪里发什么、不发时说什么、背包变了才重绘、不让摇杆抢手势」这些接线;
 * 它们全在壳里,而壳一旦接错,玩家看到的就是「按钮亮着、点了没反应」。
 * 这里用最小假 DOM 驱动**真实壳代码**(不是复制一份逻辑来比对)。 */

interface FakeEv {
  target: FakeEl;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
type FakeHandler = (ev: FakeEv) => void;
interface FakeDoc { createElement(tag: string): FakeEl }
interface Rect { left: number; top: number; right: number; bottom: number }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  scrollTop = 0;
  removed = false;
  rect: Rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private handlers = new Map<string, FakeHandler[]>();
  readonly ownerDocument: FakeDoc;
  constructor(ownerDocument: FakeDoc) { this.ownerDocument = ownerDocument; }
  /* 与真 DOM 一致:写 textContent 会清空子节点;内容清空后滚动位置回到顶部。 */
  get textContent(): string { return this.text; }
  set textContent(v: string) {
    this.text = v;
    if (v === '') { this.children = []; this.scrollTop = 0; }
  }
  appendChild(c: FakeEl): FakeEl { c.parent = this; this.children.push(c); return c; }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
  addEventListener(type: string, fn: FakeHandler): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): Rect { return this.rect; }
  remove(): void { this.removed = true; }
  closest(sel: string): FakeEl | null {
    if (sel !== '[data-craft-id]') throw new Error(`假 DOM 只认 [data-craft-id],收到 ${sel}`);
    for (let e: FakeEl | null = this; e !== null; e = e.parent) if (e.dataset.craftId !== undefined) return e;
    return null;
  }
  fire(type: string, target: FakeEl = this): FakeEv {
    const ev: FakeEv = {
      target, defaultPrevented: false, stopped: false,
      preventDefault() { ev.defaultPrevented = true; },
      stopPropagation() { ev.stopped = true; },
    };
    for (const h of this.handlers.get(type) ?? []) h(ev);
    return ev;
  }
}

function find(e: FakeEl, pred: (x: FakeEl) => boolean): FakeEl | null {
  if (pred(e)) return e;
  for (const c of e.children) {
    const hit = find(c, pred);
    if (hit !== null) return hit;
  }
  return null;
}
function must(e: FakeEl | null, what: string): FakeEl {
  if (e === null) throw new Error(`假 DOM 里找不到 ${what}`);
  return e;
}
function rowsOf(root: FakeEl): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (e: FakeEl): void => { if (e.dataset.craftId !== undefined) out.push(e); e.children.forEach(walk); };
  walk(root);
  return out;
}

function makeRig(have0: HaveDetail) {
  const doc: FakeDoc = { createElement: () => new FakeEl(doc) };
  const root = new FakeEl(doc);
  const s = {
    have: have0,
    status: '动作入口:待命',
    craftCalls: [] as { itemId: number; have: Record<string, number> }[],
  };
  const ui = createTouchActions({
    have: () => s.have,
    craft: (input) => { s.craftCalls.push(input); return undefined; },
    status: () => s.status,
    placeView: () => ({ connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 }),
    sendAction: () => true,
    say: () => undefined,
  });
  return { root, ui, s };
}

function mountedRig(have0: HaveDetail) {
  const r = makeRig(have0);
  r.ui.mount(r.root as unknown as HTMLElement);
  const action = (a: string): FakeEl => must(find(r.root, (e) => e.dataset.touchAction === a), `[data-touch-action=${a}]`);
  const panel = must(find(r.root, (e) => e.id === 'touch_craft_panel'), '#touch_craft_panel');
  return {
    ...r, action, panel,
    summary: panel.children[0].children[0],
    list: panel.children[1],
    status: panel.children[2],
    notice: must(find(r.root, (e) => e.id === 'touch_notice'), '#touch_notice'),
  };
}

test('FND216-9 壳:「合成」钮开关面板;面板关着不吃屏幕点,开着才吃;未挂载一律不吃', () => {
  const bare = makeRig({});
  eq(bare.ui.hitAt(280, 640), false, '没挂载时不吃任何点');
  bare.ui.update();
  bare.ui.dispose();
  const r = mountedRig({ 101: 2 });
  r.action('craft').rect = { left: 258, top: 616, right: 314, bottom: 672 };
  r.action('place').rect = { left: 258, top: 684, right: 314, bottom: 740 };
  r.panel.rect = { left: 8, top: 92, right: 250, bottom: 492 };
  ok(r.panel.style.cssText.includes('display:none'), '面板初始是关的');
  eq(r.ui.hitAt(280, 640), true, '点在合成钮上算 UI');
  eq(r.ui.hitAt(258, 616), true, '热区左上角那一点也算(边界含端点,与 game_hud 同口径)');
  eq(r.ui.hitAt(314, 672), true, '热区右下角那一点也算');
  eq(r.ui.hitAt(315, 640), false, '出界一像素不算');
  eq(r.ui.hitAt(280, 700), true, '点在放置钮上算 UI');
  eq(r.ui.hitAt(100, 300), false, '面板关着时那块地方还是游戏画面(摇杆要能在那里起手)');
  eq(r.ui.hitAt(5, 5), false, '空白处不算 UI');
  r.action('craft').fire('pointerdown');
  eq(r.panel.style.display, 'flex', '点一下打开');
  eq(r.ui.hitAt(100, 300), true, '打开后面板吃点击(否则点配方行的同时摇杆也起手了)');
  eq(r.action('craft').style.borderColor, '#ff9f43', '开着时「合成」钮高亮');
  r.action('craft').fire('pointerdown');
  eq(r.panel.style.display, 'none', '再点一下关闭');
  eq(r.action('craft').style.borderColor, '#3e2723', '关了就取消高亮');
  r.action('craft').fire('pointerdown');
  r.action('craft-close').fire('pointerdown');
  eq(r.panel.style.display, 'none', '✕ 也能关');
});

test('FND216-10 壳:钮与面板按下时挡住冒泡与默认行为(否则同一次按下还会起摇杆);热区 ≥44;贴边定位带安全区;列表能自己滚', () => {
  const r = mountedRig({ 101: 2 });
  for (const a of ['craft', 'craft-close']) {
    const ev = r.action(a).fire('pointerdown');
    ok(ev.stopped && ev.defaultPrevented, `${a} 按下必须 stopPropagation + preventDefault`);
  }
  ok(r.panel.fire('pointerdown').stopped, '面板按下也要挡住冒泡(手指落在面板空白处不能起摇杆)');
  for (const a of ['craft', 'place', 'craft-close']) {
    eq(r.action(a).attrs.role, 'button', `${a} 要有 role=button`);
    ok((r.action(a).attrs['aria-label'] ?? '').length > 0, `${a} 要有 aria-label`);
  }
  const px = (css: string, re: RegExp): number => Number(re.exec(css)?.[1] ?? 0);
  for (const a of ['craft', 'place', 'craft-close']) {
    const css = r.action(a).style.cssText;
    ok(px(css, /width:(\d+)px/) >= 44 && px(css, /height:(\d+)px/) >= 44, `${a} 热区不足 44×44:${css}`);
  }
  for (const a of ['craft', 'place']) {
    const css = r.action(a).style.cssText;
    ok(css.includes('touch-action:none'), `${a} 要关掉浏览器自带的触摸手势(双击缩放)`);
    ok(css.includes('env(safe-area-inset-right') && css.includes('env(safe-area-inset-bottom'), `${a} 贴边定位要带安全区:${css}`);
  }
  const pcss = r.panel.style.cssText;
  ok(pcss.includes('env(safe-area-inset-left') && pcss.includes('env(safe-area-inset-top'), `面板贴边定位要带安全区:${pcss}`);
  /* 宽度 / 最大高度的表达式里也出现这两个 env(...),上面的 includes 会放过「定位忘了带安全区」
     (改坏验证里 A55 / A56 实测存活过)⇒ 单独认 left / top 这两条定位声明。 */
  ok(/(?:^|;)left:calc\(\d+px \+ env\(safe-area-inset-left,0px\)\)/.test(pcss), `面板 left 定位要带安全区:${pcss}`);
  ok(/(?:^|;)top:calc\(\d+px \+ env\(safe-area-inset-top,0px\)\)/.test(pcss), `面板 top 定位要带安全区:${pcss}`);
  const ncss = r.notice.style.cssText;
  ok(ncss.includes('env(safe-area-inset-right') && ncss.includes('env(safe-area-inset-bottom'), `提示条贴边定位要带安全区:${ncss}`);
  ok(r.list.style.cssText.includes('overflow-y:auto'), '列表自己要能滚动(手机上行数远超一屏)');
  r.action('craft').fire('pointerdown');
  r.ui.update();
  const rows = rowsOf(r.root);
  ok(rows.length > 0, '前提:面板里有行');
  for (const row of rows) ok(px(row.style.cssText, /min-height:(\d+)px/) >= 44, `配方行热区高度不足 44:${row.style.cssText}`);
});

test('FND216-11 壳:列表 = craftRows;点可合成行发一次 CRAFT(账本副本);点灰行不发、状态行给理由;理由不粘连', () => {
  const have: HaveDetail = { 101: 1, 112: 1 };
  const r = mountedRig(have);
  r.action('craft').fire('pointerdown');
  r.ui.update();
  eq(rowsOf(r.root).map((e) => Number(e.dataset.craftId)), craftRows(have).map((x) => x.itemId), '列表与 craftRows 同序同内容');
  const row151 = must(find(r.root, (e) => e.dataset.craftId === '151'), '行 151');
  const row155 = must(find(r.root, (e) => e.dataset.craftId === '155'), '行 155');
  eq(row151.dataset.craftable, '1', '151 可合成');
  eq(row155.dataset.craftable, '0', '155 缺料是灰的');
  eq(row151.attrs['aria-disabled'], 'false', '可合成行不是 disabled');
  eq(row155.attrs['aria-disabled'], 'true', '灰行要标 aria-disabled');
  eq(row151.children[0].textContent, '精刨松木板 ×2', '标题带产出件数');
  eq(row151.children[1].textContent, '暖松原木×1', '副标题写需要什么');
  ok(row155.children[1].textContent.includes('黄铜矿石'), `灰行副标题写还差什么:${row155.children[1].textContent}`);
  /* 只查「含黄铜矿石」分不出副标题写的是理由还是配方原文(配方原文里也有黄铜矿石),
     改坏验证里这条实测存活过 ⇒ 钉死它就是 craftRows 给的理由,且带「缺」字。 */
  const want155 = craftRows(have).find((x) => x.itemId === 155)?.reason ?? '';
  ok(want155.includes('缺'), `前提:155 的理由要说缺什么:${want155}`);
  eq(row155.children[1].textContent, want155, '灰行副标题 = craftRows 给的理由,不是配方原文');
  r.list.fire('click', row155.children[0]);
  eq(r.s.craftCalls.length, 0, '灰行不许发报文');
  ok(r.status.textContent.includes('黄铜矿石'), `灰行要在状态行说理由:${r.status.textContent}`);
  r.list.fire('click', r.list);
  eq(r.s.craftCalls.length, 0, '点列表空白处不发');
  r.list.fire('click', row151.children[0]);
  eq(r.s.craftCalls.length, 1, '手指落在标题字上也算点了这一行,发一次');
  const call = r.s.craftCalls[0];
  eq(call.itemId, 151, 'itemId');
  eq(call.have, { '101': 1, '112': 1 }, 'have 内容 = 账本');
  ok(call.have !== (r.s.have as Record<string, number>), 'have 必须是副本,不能把账本引用递出去');
  eq(r.status.textContent, '动作入口:待命', '发出后状态行回到入口状态(旧理由被清掉)');
  r.s.status = '合成 ✓ (itemId=151 produced=2)';
  r.ui.update();
  eq(r.status.textContent, '合成 ✓ (itemId=151 produced=2)', '回执文案跟进');
  r.list.fire('click', row155.children[0]);
  r.s.status = '别的状态';
  r.ui.update();
  ok(r.status.textContent.includes('黄铜矿石'), '本地理由优先于入口状态(没发报文就没有回执可读)');
  r.action('craft').fire('pointerdown');
  r.action('craft').fire('pointerdown');
  eq(r.status.textContent, '别的状态', '关了再开,旧理由不许残留');
});

test('FND216-12 壳:账本换了新对象才重算重绘(同一对象不重绘行节点);角标 = 可合成数,为 0 时隐藏;重绘保持滚动位置', () => {
  const r = mountedRig({});
  r.ui.update();
  const badge = r.action('craft').children[0];
  eq(badge.style.display, 'none', '空背包没有可合成项,角标隐藏');
  r.s.have = { 101: 2, 106: 2, 118: 2, 201: 1 };
  r.ui.update();
  const n = craftRows(r.s.have).filter((x) => x.craftable).length;
  ok(craftRows(r.s.have).length > n, '前提:账本里既有可合成行也有灰行(角标数的是前者)');
  eq(badge.textContent, String(n), '角标写可合成的种数');
  eq(badge.style.display, 'flex', '有可合成项就显示角标');
  r.action('craft').fire('pointerdown');
  eq(rowsOf(r.root).map((e) => Number(e.dataset.craftId)), craftRows(r.s.have).map((x) => x.itemId), '面板关着时也在更新,打开时看到的是最新账本');
  const before = rowsOf(r.root)[0];
  r.list.scrollTop = 120;
  r.ui.update();
  r.ui.update();
  ok(rowsOf(r.root)[0] === before, '账本没换就不重绘(重绘会把手指正按着的行换掉,这一下点击就丢了)');
  r.s.have = { 101: 1 };
  r.ui.update();
  ok(rowsOf(r.root)[0] !== before, '账本换了要重绘');
  eq(r.list.scrollTop, 120, '重绘不把列表滚回顶部');
  eq(rowsOf(r.root).map((e) => Number(e.dataset.craftId)), craftRows({ 101: 1 }).map((x) => x.itemId), '重绘后与新账本一致');
  eq(r.summary.textContent, craftSummary({ 101: 1 }), '说明行跟着变');
  r.s.have = {};
  r.ui.update();
  eq(badge.style.display, 'none', '材料用光后角标隐藏');
  eq(rowsOf(r.root).length, 0, '空背包时面板里没有行(说明行告诉玩家去采集)');
  eq(r.summary.textContent, craftSummary({}), '空背包的说明行');
});

test('FND216-13 壳:重复 mount 不叠加;dispose 摘掉节点,之后不再吃点击也不抛', () => {
  const r = mountedRig({ 101: 1 });
  r.ui.mount(r.root as unknown as HTMLElement);
  eq(r.root.children.length, 1, '第二次 mount 不能再叠一层控件');
  const layer = r.root.children[0];
  r.action('place').rect = { left: 258, top: 684, right: 314, bottom: 740 };
  eq(r.ui.hitAt(280, 700), true, '前提:卸载前吃点击');
  r.ui.dispose();
  ok(layer.removed, 'dispose 要把控件根节点摘掉');
  eq(r.ui.hitAt(280, 700), false, '卸载后不吃点击');
  r.ui.update();
});

/* ═════════════ main.ts 接线(代码态)═════════════
 * 壳与纯函数都绿,也可能因为 main.ts 少接一根线而在玩家手机上完全不出现 / 抢摇杆 / 不刷新。
 * main.ts 是装配根、没法在 node 里起来 ⇒ 读**剥掉注释**的源码(注释里写着「修前」的话,
 * 不剥就分不清「改了」与「只写在注释里」;口径与 WS-FND-138 的 stripComments 一致)。 */
const HERE = dirname(fileURLToPath(import.meta.url));
const stripComments = (src: string): string => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const mainCode = stripComments(readFileSync(resolve(HERE, '../client/src/main.ts'), 'utf8'));
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/** 取 `createTouchActions({ ... })` 的实参字面量(到它自己的 `  });` 为止)。 */
function touchActionsLiteral(): string {
  const at = mainCode.indexOf('createTouchActions({');
  if (at < 0) throw new Error('main.ts 里没有 createTouchActions({ ... }) 调用');
  const end = mainCode.indexOf('\n  });', at);
  if (end < 0) throw new Error('找不到 createTouchActions 调用的结尾');
  return mainCode.slice(at, end);
}

test('FND216-14 main.ts 接线:只在触屏挂载;命中并入「UI 先于摇杆」;随 HUD 帧刷新;卸载时释放', () => {
  ok(/import \{ createTouchActions \} from '\.\/ui\/touch_actions\.ts';/.test(mainCode), 'main.ts 要 import createTouchActions(带 .ts 后缀)');
  eq(count(mainCode, 'createTouchActions({'), 1, '恰好创建一次');
  eq(count(mainCode, 'touchActions.mount('), 1, '恰好一处挂载(两处 = 触屏上叠两层控件)');
  ok(/if \(coarsePointer\) touchActions\.mount\(root\);/.test(mainCode),
    '只在触屏挂载:桌面有 N / Q 键,与「采集 / 拾取」圆钮同一条规矩,否则桌面画面上凭空多两个钮');
  const consumed = /function pointerConsumedByUi\([^)]*\)[^{]*\{([\s\S]*?)\n  \}/.exec(mainCode);
  ok(consumed !== null, '找不到 pointerConsumedByUi');
  ok(consumed !== null && consumed[1].includes('touchActions.hitAt(x, y)'),
    '命中要并入 pointerConsumedByUi:漏了它,手指按在「合成」钮 / 面板上的同时摇杆也起手(角色一边走)');
  ok(/\},\s*nowMs\(\)\);\s*touchActions\.update\(\);/.test(mainCode),
    'update 要跟在 gameHud.update 后面(HUD 帧里刷新):漏了它,背包变了面板不跟着变');
  const unload = /addEventListener\('beforeunload', \(\) => \{([\s\S]*?)\n  \}\);/.exec(mainCode);
  ok(unload !== null && unload[1].includes('touchActions.dispose();'), 'beforeunload 里要 dispose(否则第二次 main() 叠加控件)');
});

test('FND216-15 main.ts 接线:合成走与键盘 N 同一个 ActionEntry,账本取 main 的活账本,状态行取入口状态', () => {
  eq(count(mainCode, 'new ActionEntry('), 1, '只有一个 ActionEntry:再造一个,触屏与键盘的「已发 / 回执」状态行就各说各的');
  const lit = touchActionsLiteral();
  ok(/have:\s*\(\) => haveDetail\b/.test(lit), 'have 要取 main 的 haveDetail(每次现读,账本换了对象才跟着变)');
  ok(/craft:\s*\(input\) => actionEntry\.craft\(input\)/.test(lit), 'craft 要走 actionEntry.craft(与键盘 N 同一个出口)');
  ok(/status:\s*\(\) => actionEntry\.status\b/.test(lit), 'status 要取 actionEntry.status(回执文案的唯一来源)');
});

interface Box { right: number; bottom: number; w: number; h: number }

test('FND216-16 留白槽:换一种染料也能合成;1 个染料不能冒充 2 个(用服务端同一把尺,不是面板自己再写一遍)', () => {
  const rowOf = (have: HaveDetail, id: number) => craftRows(have).find((r) => r.itemId === id);
  eq(rowOf({ 165: 1, 167: 1 }, 237)?.craftable, true, '167 也是染料,能顶替 166 占的那个留白槽');
  eq(rowOf({ 165: 1 }, 237)?.craftable, false, '一个染料都没有不行');
  const why = rowOf({ 165: 1 }, 237)?.reason ?? '';
  ok(why.includes('染料'), `理由要点出缺「染料」:${why}`);
  eq(rowOf({ 154: 1, 166: 1 }, 356)?.craftable, false, '356 要两个染料槽,1 个染料不能冒充 2 个');
  eq(rowOf({ 154: 1, 166: 1, 167: 1 }, 356)?.craftable, true, '两种染料各一个,凑满两个留白槽');
  eq(craftTap(237, { 165: 1, 167: 1 }).send, true, '点下去与列表同一个结论:发');
  eq(craftTap(237, { 165: 1 }).send, false, '点下去与列表同一个结论:不发');
});

test('FND216-17 版式:合成 / 放置两钮与既有「采集 / 拾取」圆钮、两钮彼此都不重叠(都锚在右下角,与视口尺寸无关)', () => {
  const doc: FakeDoc = { createElement: () => new FakeEl(doc) };
  const hudRoot = new FakeEl(doc);
  createGameHud().mount(hudRoot as unknown as HTMLElement, { onAction: () => undefined });
  const existing: FakeEl[] = [];
  const walk = (e: FakeEl): void => { if (e.dataset.actionKey !== undefined) existing.push(e); e.children.forEach(walk); };
  walk(hudRoot);
  eq(existing.length, 2, '既有的「采集 / 拾取」两个圆钮');
  const px = (css: string, re: RegExp): number => {
    const m = re.exec(css);
    if (m === null) throw new Error(`解析不出 ${re}:${css}`);
    return Number(m[1]);
  };
  const boxOf = (e: FakeEl): Box => ({
    right: px(e.style.cssText, /right:(?:calc\()?(\d+)px/),
    bottom: px(e.style.cssText, /bottom:(?:calc\()?(\d+)px/),
    w: px(e.style.cssText, /width:(\d+)px/),
    h: px(e.style.cssText, /height:(\d+)px/),
  });
  /* 都锚在右下角 ⇒ 以右下角为原点、向左向上取负,矩形只由 right / bottom / 宽高决定,与视口无关。 */
  const hits = (a: Box, b: Box): boolean =>
    -a.right - a.w < -b.right && -b.right - b.w < -a.right
    && -a.bottom - a.h < -b.bottom && -b.bottom - b.h < -a.bottom;
  const r = mountedRig({ 101: 1 });
  const mine = [r.action('craft'), r.action('place')];
  for (const a of mine) {
    for (const b of existing) {
      ok(!hits(boxOf(a), boxOf(b)), `${a.dataset.touchAction} 钮压到了既有圆钮 ${b.dataset.actionKey}:${JSON.stringify(boxOf(a))} vs ${JSON.stringify(boxOf(b))}`);
    }
  }
  ok(!hits(boxOf(mine[0]), boxOf(mine[1])), '合成钮与放置钮互不重叠');
});

test('FND216-18 只背着「留白槽合格件」(167 琥珀阳光染料,不在 237 的确定件里)时,237 也要列出来并点名还缺什么', () => {
  /* 237 的确定件是 165 + 166;167 不在其中,却能顶替「任意染料」槽。
     列表若只认确定件,背着别种染料的玩家就看不到 237,也就不知道还差个药水瓶。 */
  const row = craftRows({ 167: 1 }).find((r) => r.itemId === 237);
  ok(row !== undefined, '167 能顶替染料槽 ⇒ 237 必须出现在列表里');
  if (row === undefined) return;
  eq(row.craftable, false, '只有染料、没有瓶子不能合成');
  ok(row.reason.includes(nameOf(165)), `理由要点名缺「${nameOf(165)}」:${row.reason}`);
});

test('FND216-19 材料齐备不等于合成保证，配方工位用真实内容名', () => {
  const have = { 101: 1, 121: 2 };
  const rows = craftRows(have);
  const wood = rows.find((r) => r.itemId === 151);
  const dye = rows.find((r) => r.itemId === 166);
  eq(wood?.stationHint, '配方工位：森系木工营造台', '普通工位只说明配方，不猜距离或权限');
  eq(dye?.stationHint, '配方工位：炼金调色染缸 · 需在大师锻造房内', '工位名与服务器的房间条件不是一件事');
  eq(dye?.craftable, true, '本地仍只判断材料，不根据工位阻止发送');
  const ready = rows.filter((r) => r.craftable).length;
  ok(ready > 0);
  eq(craftSummary(have), `${ready} 种配方材料齐备 · 点选尝试合成`);
});

test('FND216-20 手机行展示工位和缺料，通过原入口发送并显示服务器拒绝', () => {
  const have = { 121: 2 };
  const r = mountedRig(have);
  r.action('craft').fire('pointerdown');
  r.ui.update();
  const getDye = () => must(find(r.root, (e) => e.dataset.craftId === '166'), '行 166');
  const hint = '配方工位：炼金调色染缸 · 需在大师锻造房内';
  eq(getDye().children[2]?.textContent, hint, '直接显示在可点行，不藏在提示气泡里');
  eq(getDye().attrs['aria-disabled'], 'false', '材料齐备时仍可点选');
  r.list.fire('click', getDye());
  eq(r.s.craftCalls, [{ itemId: 166, have }], '不改发送的数据或次数');
  r.s.status = '合成 ✗ 未解锁高级锻造';
  r.ui.update();
  eq(r.status.textContent, r.s.status, '服务器回执仍是最终判定');

  r.s.have = { 121: 1 };
  r.ui.update();
  const blocked = getDye();
  eq(blocked.children[2]?.textContent, hint, '缺料时也看得到工位');
  ok(blocked.children[1]?.textContent.includes(nameOf(121)), '缺料理由仍保留');
  eq(blocked.attrs['aria-disabled'], 'true', '缺料仍有无障碍状态');
  r.list.fire('click', blocked);
  eq(r.s.craftCalls.length, 1, '缺料仍不发送');
  r.ui.dispose();
});

report('WS-FND-216');

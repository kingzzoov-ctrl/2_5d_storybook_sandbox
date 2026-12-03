/**
 * WS-FND-296 · 触屏悬赏面板与炼金面板互斥(同一时刻只展开一张)。
 *
 * 修前实测(假 DOM 探针,基底 0e3aaa4):两张卡片的样式都是 `left:8px; top:56px; width:min(340px,calc(100vw - 172px))`,
 * 图层 z-index 同为 22;先点炼金入口再点悬赏入口,两张卡片同为 `display:block`,`hitAt(100,100)` 两边同真,
 * 炼金面板没有对外的 `close` / `isOpen`。真机里是「悬赏盖在炼金上面、被盖住的那张仍 pointer-events:auto」。
 *
 * 修法:两个面板各给一个可选端口 `onOpened`(只在「收起 → 展开」那一刻调一次,收起不调),`main.ts` 接线层互相接 `close()`;
 * 炼金面板补上与悬赏面板同形的 `isOpen()` / `close()`。互斥放在 `main.ts` 接线层(与 `pointerConsumedByUi` 同一层),
 * 面板之间不互相 import,`ui/` 的依赖边不变。
 *
 * 守的是:
 *  1 打开悬赏 ⇒ 炼金被收起(命中区也只剩悬赏一张);
 *  2 打开炼金 ⇒ 悬赏被收起,悬赏的 1 Hz 定时器随之停表,不再发 LIST;
 *  3 只开一个 ⇒ 另一个状态不变(不被打开、不发请求、不起定时器);关闭不通知对方;
 *  4 关闭后各自的入口钮都能再次打开(含来回切换多次);
 *  5 悬赏面板的 1 Hz 定时器与 dispose 行为不回归(任意时刻至多一个活定时器,起停对账,dispose 清零且可重复);
 *  6 源码钉:两个面板的 `onOpened` 只在展开路径上调一次、`main.ts` 里互相关的是**对方**、没有误伤别的面板;
 *  7 炼金面板的 `isOpen` / `close`:幂等、不清未提交的选材、收起后命中区不再算。
 *
 * 假 DOM 自带规范语义的 `insertBefore`(与 282 同一写法);268 / 272 / 226 的假 DOM 没有它,所以本文件不依赖那几份。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createAlchemyPanel, type AlchemyPanel } from '../client/src/ui/alchemy_panel.ts';
import { createBountyPanel, ISSUER_REDRAW_MS, type BountyPanel } from '../client/src/ui/bounty_panel.ts';
import type { BountyRowView } from '../client/src/stage/bounty_marks.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
/** 取 `head` 起、到下一个两格缩进的 `\n  });` 为止的字面量;找不到 ⇒ 空串。 */
function literalOf(code: string, head: string): string {
  const at = code.indexOf(head);
  if (at < 0) return '';
  const end = code.indexOf('\n  });', at);
  return end < 0 ? '' : code.slice(at, end);
}
/** 取 `head` 起、到 `tail` 为止的一段;找不到 ⇒ 空串。 */
function bodyOf(code: string, head: string, tail: string): string {
  const at = code.indexOf(head);
  if (at < 0) return '';
  const end = code.indexOf(tail, at);
  return end < 0 ? '' : code.slice(at, end);
}

/* ───────────── 假 DOM:只留两个面板用得到的部分 ───────────── */
interface Ev { stopPropagation(): void; preventDefault(): void }

class FakeStyle {
  private readonly m = new Map<string, string>();
  get cssText(): string { return [...this.m].map(([k, v]) => `${k}:${v}`).join(';'); }
  set cssText(v: string) {
    this.m.clear();
    for (const d of v.split(';')) {
      const i = d.indexOf(':');
      if (i > 0) this.m.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
  get display(): string { return this.m.get('display') ?? ''; }
  set display(v: string) { this.m.set('display', v); }
  get opacity(): string { return this.m.get('opacity') ?? ''; }
  set opacity(v: string) { this.m.set('opacity', v); }
  /** 取任意样式键的字面值;没写 ⇒ 空串。 */
  read(k: string): string { return this.m.get(k) ?? ''; }
}

class FakeEl {
  id = '';
  readonly style = new FakeStyle();
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private own = '';
  private readonly handlers = new Map<string, Array<(ev: Ev) => void>>();
  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.own = v;
  }
  /** 只算自己这一层的文字(不含子节点):按钮上的字用它找。 */
  get ownText(): string { return this.own; }
  private detach(): void {
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  /** 真 DOM:已有父节点的节点先从原位置摘下再追加(移动,不是复制)。 */
  appendChild(c: FakeEl): FakeEl {
    c.detach();
    c.parent = this;
    this.children.push(c);
    return c;
  }
  insertBefore(c: FakeEl, ref: FakeEl | null): FakeEl {
    /* DOM 规范:参照节点就是它自己时,参照改成它的下一个兄弟,然后照常摘下再放入。 */
    if (ref === c) {
      const i = this.children.indexOf(c);
      if (i < 0) throw new Error('insertBefore:节点不是本节点的子节点');
      ref = this.children[i + 1] ?? null;
    }
    c.detach();
    const at = ref === null ? this.children.length : this.children.indexOf(ref);
    if (at < 0) throw new Error('insertBefore:参照节点不是本节点的子节点');
    this.children.splice(at, 0, c);
    c.parent = this;
    return c;
  }
  replaceChildren(...cs: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...cs);
  }
  remove(): void { this.detach(); }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  /** 派发一个事件:先在自己身上跑,没人 stopPropagation 就冒泡到祖先(路径在派发前定好,与真 DOM 一致)。 */
  fire(type: string): void {
    const path: FakeEl[] = [];
    for (let e: FakeEl | null = this; e !== null; e = e.parent) path.push(e);
    let stopped = false;
    const ev: Ev = { stopPropagation: () => { stopped = true; }, preventDefault: () => undefined };
    for (const e of path) {
      for (const h of e.handlers.get(type) ?? []) h(ev);
      if (stopped) break;
    }
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this;
    for (const c of this.children) {
      const f = c.find(pred);
      if (f !== null) return f;
    }
    return null;
  }
}

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}
const kid = (e: FakeEl, i: number): FakeEl => must(e.children[i], `第 ${i + 1} 个子节点`);
/** 按下(入口钮用 pointerdown)/ 抬起(关钮、材料行用 click)。 */
const tap = (e: FakeEl): void => { e.fire('pointerdown'); };
const click = (e: FakeEl): void => { e.fire('click'); };

/* ───────────── 夹具:两个面板按 main.ts 的接线方式并排挂载 ───────────── */
const BAG = [{ id: 1, count: 3 }, { id: 2, count: 2 }];
const NAMES = new Map<number, string>([[1, '木板'], [2, '铁锭']]);
const bountyRow = (over: Partial<BountyRowView> = {}): BountyRowView => ({
  questId: 'q1', npcId: 'npc_smith', category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 2, minLevel: 1,
  leftMs: 600_000, locked: false, why: '', mine: false, itemId: 1, need: 5, ...over,
});
/** 两张卡片在真机里的同一个矩形(left 8 / top 56 / 宽 340):命中区用它读。 */
const CARD_RECT = { left: 8, top: 56, right: 348, bottom: 400 };

interface Rig {
  readonly root: FakeEl;
  readonly alchemy: AlchemyPanel;
  readonly bounty: BountyPanel;
  /** 计数:悬赏 LIST 请求数 / 发布者重算次数 / 两个面板各自的 `onOpened` 被调了几次。 */
  readonly n: { list: number; issuerOf: number; openedAlchemy: number; openedBounty: number };
  /** 1 Hz 定时器的假实现:`live` 是活着的,`started` / `stopped` 是累计起停,`lastMs` 是最近一次的间隔。 */
  readonly timers: { live: Map<number, () => void>; started: number; stopped: number; lastMs: number; tick(): void };
  alchEntry(): FakeEl;
  alchCard(): FakeEl;
  bountyEntry(): FakeEl;
  bountyCard(): FakeEl;
  /** 炼金卡片里按字找按钮(「投炉 / 取回 / 清空 / 关」)。 */
  alchBtn(text: string): FakeEl;
}

function withRig(fn: (r: Rig) => void): void {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FakeEl() };
  const root = new FakeEl();
  const n = { list: 0, issuerOf: 0, openedAlchemy: 0, openedBounty: 0 };
  const live = new Map<number, () => void>();
  const timers = {
    live, started: 0, stopped: 0, lastMs: 0,
    tick(): void { for (const f of [...live.values()]) f(); },
  };
  let nextHandle = 1;
  /* 与 main.ts 同一接线:炼金展开 ⇒ 关悬赏,悬赏展开 ⇒ 关炼金;`bounty` / `alchemy` 在对方的闭包里按「调用时」读,那时都已初始化。 */
  const alchemy: AlchemyPanel = createAlchemyPanel({
    bag: () => BAG,
    nameOf: (id) => NAMES.get(id),
    brew: () => true,
    collect: () => true,
    say: () => undefined,
    onOpened: () => { n.openedAlchemy += 1; bounty.close(); },
  });
  const bounty: BountyPanel = createBountyPanel({
    list: () => { n.list += 1; return true; },
    accept: () => true,
    turnIn: () => true,
    nameOf: (id) => NAMES.get(id),
    have: () => 0,
    issuerOf: () => { n.issuerOf += 1; return { name: '某位居民', hint: '' }; },
    say: () => undefined,
    setTicker: (f, ms) => { const h = nextHandle; nextHandle += 1; live.set(h, f); timers.started += 1; timers.lastMs = ms; return h; },
    clearTicker: (h) => { if (live.delete(h as number)) timers.stopped += 1; },
    onOpened: () => { n.openedBounty += 1; alchemy.close(); },
  });
  try {
    alchemy.mount(root as unknown as HTMLElement);
    bounty.mount(root as unknown as HTMLElement);
    const alchLayer = kid(root, 0);
    const bountyLayer = kid(root, 1);
    const rig: Rig = {
      root, alchemy, bounty, n, timers,
      alchEntry: () => kid(alchLayer, 0),
      alchCard: () => kid(alchLayer, 1),
      bountyEntry: () => kid(bountyLayer, 0),
      bountyCard: () => kid(bountyLayer, 1),
      alchBtn: (text) => must(rig.alchCard().find((e) => e.ownText === text), `炼金卡片里的「${text}」按钮`),
    };
    rig.alchCard().rect = { ...CARD_RECT };
    rig.bountyCard().rect = { ...CARD_RECT };
    rig.alchEntry().rect = { left: 300, top: 500, right: 356, bottom: 556 };
    rig.bountyEntry().rect = { left: 300, top: 430, right: 356, bottom: 486 };
    fn(rig);
  } finally {
    bounty.dispose();
    alchemy.dispose();
    g.document = saved;
  }
}

/** 此刻展开着的卡片(按名字,顺序固定)。 */
const shown = (r: Rig): string[] => [['炼金', r.alchCard()] as const, ['悬赏', r.bountyCard()] as const]
  .filter(([, c]) => c.style.display === 'block').map(([name]) => name);
/** 炼金卡片里「已选几件」的头部文字。 */
const headerOf = (r: Rig): string => kid(r.alchCard(), 0).textContent;

/* ═════════════════════════ 判据 ═════════════════════════ */

test('FND296-1 打开悬赏面板时炼金面板被关闭(同一时刻只剩悬赏一张,命中区也只剩悬赏)', () => {
  withRig((r) => {
    eq(shown(r), [], '前提:初始两张都收起');
    tap(r.alchEntry());
    eq(shown(r), ['炼金'], '前提:点炼金入口 ⇒ 炼金展开');
    ok(r.alchemy.hitAt(100, 100), '前提:炼金展开 ⇒ 它的矩形吃点击');
    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '★ 点悬赏入口 ⇒ 悬赏展开、炼金收起(修前两张同为 block,完全叠在同一位置)');
    ok(r.bounty.isOpen(), '悬赏面板是展开态');
    ok(r.bounty.hitAt(100, 100), '悬赏的矩形吃点击');
    ok(!r.alchemy.hitAt(100, 100), '★ 炼金收起 ⇒ 它的矩形不再吃点击(修前被盖住的那张 hitAt 仍为真)');
    eq(r.n.list, 1, '悬赏展开恰好请求一次列表');
    eq(r.n.openedBounty, 1, '悬赏的 onOpened 恰好调一次');
  });
});

test('FND296-2 打开炼金面板时悬赏面板被关闭(悬赏的 1 Hz 定时器随之停表,不再发 LIST)', () => {
  withRig((r) => {
    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '前提:点悬赏入口 ⇒ 悬赏展开');
    eq(r.timers.live.size, 1, '前提:悬赏展开 ⇒ 恰好一个活定时器');
    eq(r.n.list, 1, '前提:悬赏展开请求了一次列表');
    tap(r.alchEntry());
    eq(shown(r), ['炼金'], '★ 点炼金入口 ⇒ 炼金展开、悬赏收起');
    ok(!r.bounty.isOpen(), '悬赏面板是收起态');
    ok(r.alchemy.hitAt(100, 100), '炼金的矩形吃点击');
    ok(!r.bounty.hitAt(100, 100), '★ 悬赏收起 ⇒ 它的矩形不再吃点击');
    eq(r.timers.live.size, 0, '★ 悬赏被收起 ⇒ 1 Hz 定时器已停(关着的面板不重画)');
    eq(r.timers.stopped, 1, '定时器恰好停了一次');
    eq(r.n.list, 1, '收起不重发 LIST');
    eq(r.n.openedAlchemy, 1, '炼金的 onOpened 恰好调一次');
  });
});

test('FND296-3 只开一个时另一个状态不变:不被打开、不发请求、不起定时器;关闭不通知对方', () => {
  withRig((r) => {
    /* 只开炼金 */
    tap(r.alchEntry());
    eq(shown(r), ['炼金'], '只开炼金 ⇒ 展开的只有炼金');
    ok(!r.bounty.isOpen(), '悬赏仍收起');
    eq(r.bountyCard().style.display, 'none', '悬赏卡片仍 display:none');
    eq(r.n.list, 0, '悬赏没发过 LIST');
    eq(r.timers.started, 0, '悬赏没起过定时器');
    eq(r.n.openedAlchemy, 1, '炼金的 onOpened 调了一次');
    eq(r.n.openedBounty, 0, '悬赏的 onOpened 没被调');
    /* 点炼金的「关」:收起,不通知任何人 */
    tap(r.alchBtn('关'));
    eq(shown(r), [], '点「关」⇒ 两张都收起');
    eq(r.n.openedAlchemy, 1, '★ 关闭不算展开:onOpened 次数不变');
    eq(r.n.openedBounty, 0, '悬赏的 onOpened 仍没被调');
    eq(r.n.list, 0, '悬赏仍没发过 LIST');
  });
  withRig((r) => {
    /* 只开悬赏:炼金的选材不受影响 */
    tap(r.alchEntry());
    click(kid(kid(r.alchCard(), 1), 0));
    eq(headerOf(r), '已选 1 件(点一行加一件)', '前提:炼金里选了一件');
    tap(r.alchBtn('关'));
    eq(r.n.openedAlchemy, 1, '前提:炼金开过一次');
    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '只开悬赏 ⇒ 展开的只有悬赏');
    eq(r.n.openedBounty, 1, '悬赏的 onOpened 调了一次');
    eq(r.n.openedAlchemy, 1, '炼金的 onOpened 次数不变(悬赏展开不算炼金展开)');
    eq(r.timers.live.size, 1, '悬赏展开 ⇒ 一个活定时器');
    /* 点悬赏的「关」:收起,炼金不被打开 */
    click(kid(r.bountyCard(), 2));
    eq(shown(r), [], '点悬赏的「关」⇒ 两张都收起(不会顺手把炼金打开)');
    eq(r.n.openedBounty, 1, '★ 关闭不算展开:悬赏的 onOpened 次数不变');
    eq(r.timers.live.size, 0, '收起 ⇒ 定时器停');
    eq(r.n.list, 1, '收起不重发 LIST');
  });
});

test('FND296-4 被互斥收起后,各自的入口钮都能再次打开(来回切换多次不卡死)', () => {
  withRig((r) => {
    for (let i = 1; i <= 3; i += 1) {
      tap(r.bountyEntry());
      eq(shown(r), ['悬赏'], `第 ${i} 轮:点悬赏入口 ⇒ 只剩悬赏`);
      eq(r.n.list, i, `第 ${i} 轮:每次重新展开悬赏都重新要一次列表`);
      tap(r.alchEntry());
      eq(shown(r), ['炼金'], `第 ${i} 轮:点炼金入口 ⇒ 只剩炼金(被收起过的炼金能再开)`);
    }
    eq(r.n.openedBounty, 3, '悬赏展开了三次');
    eq(r.n.openedAlchemy, 3, '炼金展开了三次');
    /* 展开着的面板再点自己的入口 = 收起;收起后再点 = 再展开(开合切换没被互斥搞坏) */
    tap(r.alchEntry());
    eq(shown(r), [], '炼金展开时再点入口 ⇒ 收起');
    tap(r.alchEntry());
    eq(shown(r), ['炼金'], '收起后再点入口 ⇒ 再展开');
    tap(r.bountyEntry());
    tap(r.bountyEntry());
    eq(shown(r), [], '悬赏展开时再点入口 ⇒ 收起');
    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '收起后再点入口 ⇒ 再展开,炼金仍收起');
    /* 点「关」收起后也能再开 */
    click(kid(r.bountyCard(), 2));
    eq(shown(r), [], '点悬赏的「关」⇒ 收起');
    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '「关」之后再点入口 ⇒ 再展开');
  });
});

test('FND296-5 悬赏面板的 1 Hz 定时器与 dispose 不回归:至多一个活定时器、起停对账、dispose 清零且可重复', () => {
  withRig((r) => {
    tap(r.bountyEntry());
    r.bounty.setRows([bountyRow()]);
    eq(r.timers.live.size, 1, '展开 ⇒ 恰好一个活定时器');
    eq(r.timers.lastMs, ISSUER_REDRAW_MS, '间隔仍是 ISSUER_REDRAW_MS(1 Hz)');
    const before = r.n.issuerOf;
    r.timers.tick();
    eq(r.n.issuerOf - before, 1, '过 1 秒 ⇒ 一行发布者重算一次');
    tap(r.alchEntry());
    eq(r.timers.live.size, 0, '被炼金互斥收起 ⇒ 定时器停');
    const idle = r.n.issuerOf;
    r.timers.tick();
    eq(r.n.issuerOf, idle, '关着的面板不再重画发布者');
    tap(r.bountyEntry());
    eq(r.timers.live.size, 1, '重新展开 ⇒ 仍是恰好一个活定时器(不叠第二个)');
    /* 来回切换:任何时刻 活 = 起 - 停,且至多 1 */
    for (let i = 0; i < 4; i += 1) {
      tap(r.alchEntry());
      ok(r.timers.live.size <= 1, `切换 ${i}:活定时器 ≤ 1,实得 ${r.timers.live.size}`);
      eq(r.timers.started - r.timers.stopped, r.timers.live.size, `切换 ${i}:起停对账(起 - 停 = 活)`);
      tap(r.bountyEntry());
      ok(r.timers.live.size <= 1, `切换 ${i}':活定时器 ≤ 1,实得 ${r.timers.live.size}`);
      eq(r.timers.started - r.timers.stopped, r.timers.live.size, `切换 ${i}':起停对账(起 - 停 = 活)`);
    }
    eq(r.timers.live.size, 1, '最后一次是展开悬赏 ⇒ 一个活定时器');
    /* dispose:展开着卸载 ⇒ 清零;重复 dispose 不抛、不多停 */
    r.bounty.dispose();
    eq(r.timers.live.size, 0, 'dispose ⇒ 活定时器清零');
    const stoppedAfter = r.timers.stopped;
    r.bounty.dispose();
    eq(r.timers.live.size, 0, '重复 dispose ⇒ 仍是 0');
    eq(r.timers.stopped, stoppedAfter, '重复 dispose 不多停');
    ok(!r.bounty.isOpen(), 'dispose 后面板是收起态');
    ok(!r.bounty.hitAt(100, 100), 'dispose 后命中区不算');
  });
});

test('FND296-6 源码钉:onOpened 只在展开路径上调一次;main.ts 里互相关的是对方;没有误伤别的面板', () => {
  const a = strip(src('client/src/ui/alchemy_panel.ts'));
  const b = strip(src('client/src/ui/bounty_panel.ts'));
  const m = strip(src('client/src/main.ts'));
  const wired = (ac: string, bc: string, mc: string): boolean => {
    const aLit = literalOf(mc, 'createAlchemyPanel({');
    const bLit = literalOf(mc, 'createBountyPanel({');
    const aSet = bodyOf(ac, 'const setOpen = (next: boolean): void => {', '\n  };');
    const iface = bodyOf(ac, 'export interface AlchemyPanel {', '\n}');
    const bSet = bodyOf(bc, 'function setOpen(v: boolean): void {', '\n  }');
    const bClosed = bSet.indexOf('return;', bSet.indexOf('if (!v)'));
    const bCall = bSet.indexOf('ports.onOpened?.();');
    return aLit !== '' && bLit !== '' && aSet !== '' && iface !== '' && bSet !== ''
      /* 炼金:只在 `if (open)` 的展开支路里调一次;接口与实现都有 isOpen / close */
      && count(ac, 'ports.onOpened') === 1
      && aSet.includes('if (open) { hideNotice(); ports.onOpened?.(); }')
      && iface.includes('isOpen(): boolean;') && iface.includes('close(): void;')
      && ac.includes('isOpen: () => open,') && ac.includes('close: () => { setOpen(false); },')
      /* 悬赏:只调一次,且在「收起支路 return 之后、render 之前」(收起路径上不调) */
      && count(bc, 'ports.onOpened') === 1
      && bClosed >= 0 && bCall > bClosed && bCall < bSet.indexOf('render();')
      /* main.ts:各一处,关的是对方,字面量里没有别的 .close() */
      && count(mc, 'onOpened:') === 2
      && count(aLit, 'onOpened: () => { bountyPanel.close(); },') === 1 && count(aLit, '.close()') === 1
      && count(bLit, 'onOpened: () => { alchemyPanel.close(); },') === 1 && count(bLit, '.close()') === 1;
  };
  ok(wired(a, b, m), '已接上:两个面板的 onOpened 只在展开路径调一次,main.ts 互相关对方');
  ok(!wired(a.replace('ports.onOpened?.();', ''), b, m), '注入(炼金展开不通知)后判据必须转红');
  ok(!wired(a, b.replace('ports.onOpened?.();', ''), m), '注入(悬赏展开不通知)后判据必须转红');
  ok(!wired(a, b.replace('stopTicker();\n      return;', 'stopTicker();\n      ports.onOpened?.();\n      return;'), m), '注入(悬赏收起也通知)后判据必须转红');
  ok(!wired(a, b, m.replace('onOpened: () => { bountyPanel.close(); },', 'onOpened: () => { alchemyPanel.close(); },')), '注入(炼金展开时关了自己)后判据必须转红');
  ok(!wired(a, b, m.replace('onOpened: () => { alchemyPanel.close(); },', 'onOpened: () => { bountyPanel.close(); },')), '注入(悬赏展开时关了自己)后判据必须转红');
  ok(!wired(a, b, m.replace('onOpened: () => { bountyPanel.close(); },', 'onOpened: () => { bountyPanel.close(); handle.closePanel(); },')), '注入(互斥顺手关了背包等状态机面板)后判据必须转红');
});

test('FND296-7 炼金面板对外有 isOpen / close(与悬赏同形):close 幂等、不清未提交的选材、收起后命中区不再算', () => {
  withRig((r) => {
    eq(r.alchemy.isOpen(), false, '初始收起');
    r.alchemy.close();
    eq(r.alchCard().style.display, 'none', '关着时 close() 无副作用');
    eq(r.n.openedAlchemy, 0, 'close() 不触发 onOpened');
    tap(r.alchEntry());
    eq(r.alchemy.isOpen(), true, '点入口 ⇒ isOpen 为真');
    click(kid(kid(r.alchCard(), 1), 0));
    eq(headerOf(r), '已选 1 件(点一行加一件)', '前提:选了一件');
    r.alchemy.close();
    eq(r.alchemy.isOpen(), false, 'close() ⇒ isOpen 为假');
    eq(r.alchCard().style.display, 'none', 'close() ⇒ 卡片 display:none');
    ok(!r.alchemy.hitAt(100, 100), '收起后命中区不再算');
    r.alchemy.close();
    eq(r.alchemy.isOpen(), false, '重复 close() ⇒ 仍是收起(幂等)');
    tap(r.alchEntry());
    eq(headerOf(r), '已选 1 件(点一行加一件)', '★ close() 不清选材:重开后仍是「已选 1 件」');
    /* 被悬赏互斥收起也一样不丢 */
    tap(r.bountyEntry());
    eq(r.alchemy.isOpen(), false, '被悬赏互斥收起 ⇒ isOpen 为假');
    tap(r.alchEntry());
    eq(r.alchemy.isOpen(), true, '互斥收起后可再开');
    eq(headerOf(r), '已选 1 件(点一行加一件)', '★ 被互斥收起也不清选材:重开后仍是「已选 1 件」');
  });
});

report('WS-FND-296');

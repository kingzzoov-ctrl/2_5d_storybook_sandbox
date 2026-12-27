/**
 * WS-FND-307 · 触屏合成面板纳入「炼金 / 悬赏」互斥(三张卡片同一时刻只展开一张)。
 *
 * 背景(WS-FND-296 真浏览器取证读数,/root/review/.tools/evidpostc_findings.md §E):
 * 296 只让炼金与悬赏互斥;合成面板(`touch_actions.ts`,`left:8+safe` / `top:92+safe`)不在里面。
 * 390×844 下合成单开矩形 [8,144,250,536],与炼金 [8,56,226,488] / 悬赏 [8,56,226,515] 同时展开时重叠,
 * 且重叠区命中的是后挂载的那张,三者之二同开(修后仍如此)。
 *
 * 修法(与 296 同一个「展开那一刻通知装配根」的机制,互斥放在 `main.ts` 接线层,面板之间不互相 import):
 * 三个面板各补一个同形的 `subscribeOpened(fn)`(只在「收起 → 展开」那一刻同步调订阅者,收起不调);
 * `main.ts` 在 305 摘取段(`createAlchemyPanel({` … `bountyPanel.mount(root)`)**之后**接三行,互关另两张。
 * 为什么不叫 `onOpened`:WS-FND-296 的 FND296-6 钉着 main.ts 里 `onOpened:` 恰好 2 处、两个字面量里各恰好 1 处 `.close()`,
 * WS-FND-305 的摘取段里也不能出现夹具没有的 `touchActions`;新接线放在摘取段之外、换名,才能一条旧断言都不动。
 * 合成面板另补 `isOpen()` / `close()`(与 296 给炼金补的同形):close 幂等,只收起、不动配方行与背包快照。
 *
 * 取源写法与 WS-FND-305(d) 同一族:摘 main.ts 真源码(`createTouchActions({` 起、`handle.setBountyFactsSource(` 前止)
 * + `typescript.transpileModule` 去类型 + `new Function` 执行;三个面板用**真**的,假 DOM 自带规范语义的 `insertBefore`。
 *
 * 判据:
 *  FND307-1  夹具自检:锚点各恰好 1 处;触屏 ⇒ 三层都挂、初始三张收起;非触屏 ⇒ 一层都不挂;
 *  FND307-2  三面板任意顺序切换(6 种全排列 + 6 种有序两两):每一步只剩刚打开的那张,命中区也只剩它;
 *  FND307-3  同一面板再点入口 ⇒ 收起,另两张不被顺手打开;
 *  FND307-4  快速交替 12 次 + 随机 40 步对账互斥模型:每一步恰好一张;
 *  FND307-5  键盘 N:现状是「直接发 CRAFT、不开不关任何面板」(钉住现状:N 路径不碰面板);
 *  FND307-6  被收起的合成面板重开后:配方行 / 摘要 / 徽标逐项与收起前相同,点一行仍发同一个 CRAFT;
 *  FND307-7  悬赏的 1 Hz 定时器:被合成面板收起时停、不重发 LIST,再开才重起;
 *  FND307-8  合成面板的通知口语义:只在展开那一刻调、收起 / 关着时 close() 不调、多个订阅者都收到;
 *  FND307-9  isOpen / close 幂等,不清列表;炼金未提交的选材被合成面板收起后重开仍在;
 *  FND307-10 源码钉:三行接线各恰好 1 处、在 305 摘取段之后、互关的是另两张;三个面板只在展开支路通知;模块之间不互相 import;
 *  FND307-11 灵敏度自证:删掉任一行接线再执行 ⇒ 对应方向的两张卡片能同时展开(FND307-2 不是恒真)。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID as REAL_ITEMS } from '../shared/constants/items.ts';
import { createAlchemyPanel, type AlchemyPanel } from '../client/src/ui/alchemy_panel.ts';
import { createBountyPanel, type BountyPanel } from '../client/src/ui/bounty_panel.ts';
import { createTouchActions, type TouchActions, type TouchActionsPorts } from '../client/src/ui/touch_actions.ts';
import { craftRows } from '../client/src/ui/craft_panel.ts';
import { ENTRY_KEYS } from '../client/src/net/action_binding.ts';

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const MAIN = read('client/src/main.ts');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
/** 取 `head` 起、到 `tail` 为止的一段;找不到 ⇒ 空串。 */
function bodyOf(code: string, head: string, tail: string): string {
  const at = code.indexOf(head);
  if (at < 0) return '';
  const end = code.indexOf(tail, at);
  return end < 0 ? '' : code.slice(at, end);
}

/* ───────────── 假 DOM:与 296 / 305 同一份,另补合成面板要用的 dataset / setAttribute / ownerDocument / scrollTop / closest ───────────── */
interface Ev { target: FakeEl; stopPropagation(): void; preventDefault(): void }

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
  read(k: string): string { return this.m.get(k) ?? ''; }
}

const FAKE_DOC = { createElement: (_tag: string): FakeEl => new FakeEl() };

class FakeEl {
  id = '';
  readonly style = new FakeStyle();
  readonly dataset: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  scrollTop = 0;
  private own = '';
  private readonly attrs = new Map<string, string>();
  private readonly handlers = new Map<string, Array<(ev: Ev) => void>>();
  get ownerDocument(): typeof FAKE_DOC { return FAKE_DOC; }
  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.own = v;
  }
  get ownText(): string { return this.own; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  private detach(): void {
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  appendChild(c: FakeEl): FakeEl {
    c.detach();
    c.parent = this;
    this.children.push(c);
    return c;
  }
  insertBefore(c: FakeEl, ref: FakeEl | null): FakeEl {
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
  /** 只认 `[data-xxx]` 属性选择器(合成面板列表行的点击委托只用这一种)。 */
  closest(sel: string): FakeEl | null {
    const m = /^\[data-([a-z-]+)\]$/.exec(sel);
    if (m === null) throw new Error(`假 DOM 的 closest 只认 [data-xxx]:${sel}`);
    const key = (m[1] ?? '').replace(/-([a-z])/g, (_s, c: string) => c.toUpperCase());
    for (let e: FakeEl | null = this; e !== null; e = e.parent) if (e.dataset[key] !== undefined) return e;
    return null;
  }
  fire(type: string): void {
    const path: FakeEl[] = [];
    for (let e: FakeEl | null = this; e !== null; e = e.parent) path.push(e);
    let stopped = false;
    const ev: Ev = { target: this, stopPropagation: () => { stopped = true; }, preventDefault: () => undefined };
    for (const e of path) {
      for (const h of e.handlers.get(type) ?? []) h(ev);
      if (stopped) break;
    }
  }
}

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}
const kid = (e: FakeEl, i: number): FakeEl => must(e.children[i], `第 ${i + 1} 个子节点`);
const tap = (e: FakeEl): void => { e.fire('pointerdown'); };
const click = (e: FakeEl): void => { e.fire('click'); };

/* ───────────── 摘 main.ts 真源码(惰性:锚点失效时在判据里变红,不让整套件加载崩) ───────────── */

const SEG_START = '  const touchActions = createTouchActions({\n';
const SEG_END = '  handle.setBountyFactsSource(';
/** 三行接线的原文(含缩进与换行):FND307-10 / 11 逐字钉。 */
const WIRE_ALCH = '  alchemyPanel.subscribeOpened(() => { touchActions.close(); });\n';
const WIRE_BOUNTY = '  bountyPanel.subscribeOpened(() => { touchActions.close(); });\n';
const WIRE_TOUCH = '  touchActions.subscribeOpened(() => { alchemyPanel.close(); bountyPanel.close(); });\n';

let segCache: string | null = null;
function segment(): string {
  if (segCache !== null) return segCache;
  eq(count(MAIN, SEG_START), 1, `main.ts 里起点锚点必须恰好 1 处:${JSON.stringify(SEG_START)}`);
  eq(count(MAIN, SEG_END), 1, `main.ts 里终点锚点必须恰好 1 处:${JSON.stringify(SEG_END)}`);
  const a = MAIN.indexOf(SEG_START);
  const b = MAIN.indexOf(SEG_END, a + SEG_START.length);
  ok(b > a, 'main.ts 里终点锚点必须在起点之后');
  segCache = MAIN.slice(a, b);
  return segCache;
}

/* ───────────── 夹具 ───────────── */

/** 一份「恰好能合成至少一件」的背包与那件产物的 id(取内容表里第一个配方,背包 = 配方原料)。 */
function pickCraftable(): { have: Record<string, number>; itemId: number } {
  for (const d of REAL_ITEMS.values()) {
    if (d.recipe === undefined) continue;
    const have: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.recipe)) have[k] = Number(v);
    const row = craftRows(have).find((r) => r.craftable);
    if (row !== undefined) return { have, itemId: row.itemId };
  }
  throw new Error('内容表里找不到一件能用「配方原料」合成出来的产物');
}
const CRAFT = pickCraftable();

const PARAMS = [
  'createTouchActions', 'createAlchemyPanel', 'createBountyPanel', 'originalOvenWelcome', 'bag', 'ITEM_BY_ID', 'actionEntry', 'identityStore',
  'url', 'identity', 'coarsePointer', 'root', 'haveDetail', 'issuerHintOf', 'npcList', 'authoritativeCenter',
  'session', 'handle', 'facing', 'lastItemId',
] as const;

interface Timers { live: Set<number>; started: number; stopped: number }

interface Rig {
  readonly root: FakeEl;
  readonly touch: TouchActions;
  readonly alchemy: AlchemyPanel;
  readonly bounty: BountyPanel;
  /** 悬赏 LIST 请求数 / 合成发出的 CRAFT 数与产物 id */
  readonly n: { list: number; craft: number; craftIds: number[] };
  /** 悬赏面板用的真 `setInterval` / `clearInterval` 在本夹具里被换成记账桩(main.ts 没传 setTicker) */
  readonly timers: Timers;
  touchEntry(): FakeEl;
  touchCard(): FakeEl;
  touchClose(): FakeEl;
  touchList(): FakeEl;
  touchSummary(): FakeEl;
  touchBadge(): FakeEl;
  alchEntry(): FakeEl;
  alchCard(): FakeEl;
  bountyEntry(): FakeEl;
  bountyCard(): FakeEl;
}

type Factory = (...a: unknown[]) => { touchActions: TouchActions; alchemyPanel: AlchemyPanel; bountyPanel: BountyPanel };

/** `edit` 给 FND307-11 用:对摘出的真源码段做一次文本编辑(删某行接线)再执行,默认原样。 */
function withRig(coarse: boolean, fn: (r: Rig) => void, edit: (segmentText: string) => string = (t) => t): void {
  const g = globalThis as unknown as { document?: unknown; setInterval: unknown; clearInterval: unknown };
  const saved = { doc: g.document, si: g.setInterval, ci: g.clearInterval };
  const timers: Timers = { live: new Set<number>(), started: 0, stopped: 0 };
  let nextHandle = 1;
  g.document = { createElement: () => new FakeEl() };
  g.setInterval = (): number => { const h = nextHandle++; timers.live.add(h); timers.started += 1; return h; };
  g.clearInterval = (h: unknown): void => { if (timers.live.delete(h as number)) timers.stopped += 1; };
  let built: ReturnType<Factory> | null = null;
  try {
    const wrapped = [
      `function __rig(${PARAMS.join(', ')}) {`,
      'let lastAction = \'\'; let lastNotice = \'\'; let noticeSeq = 0; let bountyAvailable = true;',
      edit(segment()),
      'return { touchActions, alchemyPanel, bountyPanel };',
      '}',
    ].join('\n');
    const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
    const factory = new Function(`${js}\nreturn __rig;`)() as Factory;
    const n = { list: 0, craft: 0, craftIds: [] as number[] };
    const root = new FakeEl();
    const names = new Map<number, { name: string }>([[1, { name: '木板' }], [2, { name: '铁锭' }]]);
    const env: Record<(typeof PARAMS)[number], unknown> = {
      createTouchActions,
      createAlchemyPanel,
      createBountyPanel,
      /* 原灶复燃不归本套件管:按「不在灶旁」处理。 */
      originalOvenWelcome: () => null,
      bag: [{ id: 1, count: 3 }, { id: 2, count: 2 }],
      ITEM_BY_ID: names,
      actionEntry: {
        status: '',
        craft: (input: { itemId: number }): { sent: boolean } => { n.craft += 1; n.craftIds.push(input.itemId); return { sent: true }; },
        useAlchemyFurnace: (): { sent: boolean } => ({ sent: true }),
        bountyBoard: (req: { op: string }): { sent: boolean } => { if (req.op === 'LIST') n.list += 1; return { sent: true }; },
      },
      identityStore: null, url: null, identity: { userId: 'u307' },
      coarsePointer: coarse, root,
      haveDetail: CRAFT.have,
      issuerHintOf: (): { name: string; hint: string } => ({ name: '某位居民', hint: '' }),
      npcList: [], authoritativeCenter: (): null => null,
      session: null, handle: { store: { state: { players: [] }, localPlayerId: 'u307' } }, facing: 0, lastItemId: 0,
    };
    built = factory(...PARAMS.map((p) => env[p]));
    const layer = (i: number): FakeEl => kid(root, i);
    const rig: Rig = {
      root, touch: built.touchActions, alchemy: built.alchemyPanel, bounty: built.bountyPanel, n, timers,
      touchEntry: () => kid(layer(0), 0),
      touchCard: () => kid(layer(0), 2),
      touchClose: () => kid(kid(kid(layer(0), 2), 0), 1),
      touchList: () => kid(kid(layer(0), 2), 1),
      touchSummary: () => kid(kid(kid(layer(0), 2), 0), 0),
      touchBadge: () => kid(kid(layer(0), 0), 0),
      alchEntry: () => kid(layer(1), 0),
      alchCard: () => kid(layer(1), 1),
      bountyEntry: () => kid(layer(2), 0),
      bountyCard: () => kid(layer(2), 1),
    };
    if (coarse) {
      /* 390×844 真浏览器读数(WS-FND-296 取证 §E):合成 [8,144,250,536]、炼金 [8,56,226,488]、悬赏 [8,56,226,515] */
      rig.touchCard().rect = { left: 8, top: 144, right: 250, bottom: 536 };
      rig.alchCard().rect = { left: 8, top: 56, right: 226, bottom: 488 };
      rig.bountyCard().rect = { left: 8, top: 56, right: 226, bottom: 515 };
      rig.touchEntry().rect = { left: 258, top: 608, right: 314, bottom: 664 };
      rig.alchEntry().rect = { left: 300, top: 500, right: 356, bottom: 556 };
      rig.bountyEntry().rect = { left: 300, top: 430, right: 356, bottom: 486 };
    }
    fn(rig);
  } finally {
    built?.bountyPanel.dispose();
    built?.alchemyPanel.dispose();
    built?.touchActions.dispose();
    g.document = saved.doc;
    g.setInterval = saved.si;
    g.clearInterval = saved.ci;
  }
}

const ORDER = ['合成', '炼金', '悬赏'] as const;
type Name = (typeof ORDER)[number];
const only = (names: Name[]): Name[] => ORDER.filter((n) => names.includes(n));
/** 三张卡片重叠区里的一个点:三张的真浏览器矩形都盖得住它。 */
const OVERLAP = { x: 100, y: 200 };
const OPEN_DISPLAY: Record<Name, string> = { 合成: 'flex', 炼金: 'block', 悬赏: 'block' };
const cardOf = (r: Rig, n: Name): FakeEl => (n === '合成' ? r.touchCard() : n === '炼金' ? r.alchCard() : r.bountyCard());
const entryOf = (r: Rig, n: Name): FakeEl => (n === '合成' ? r.touchEntry() : n === '炼金' ? r.alchEntry() : r.bountyEntry());
const hitterOf = (r: Rig, n: Name): { hitAt(x: number, y: number): boolean } => (n === '合成' ? r.touch : n === '炼金' ? r.alchemy : r.bounty);
/** 此刻展开着的卡片(按 display 读,顺序固定)。只用修前就存在的接口观测,让修前的红因是「三张同开」而不是「缺 API」。 */
const shown = (r: Rig): Name[] => ORDER.filter((n) => cardOf(r, n).style.display === OPEN_DISPLAY[n]);
/** 重叠点上谁吃点击。 */
const hits = (r: Rig): Name[] => ORDER.filter((n) => hitterOf(r, n).hitAt(OVERLAP.x, OVERLAP.y));
/** 展开的卡片与命中区同时等于 names:被收起的那张既不显示、也不再吃点击。 */
function expectOnly(r: Rig, names: Name[], msg: string): void {
  eq(shown(r), only(names), `${msg}(展开的卡片)`);
  eq(hits(r), only(names), `${msg}(命中区:被收起的那张不再吃点击)`);
}
const permutations = (xs: readonly Name[]): Name[][] =>
  xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));

/** 合成面板里可见的东西:配方行(id / 能否合成 / 文字)、摘要、徽标。 */
const snap = (r: Rig): string => JSON.stringify({
  rows: r.touchList().children.map((c) => `${c.dataset.craftId}|${c.dataset.craftable}|${c.textContent}`),
  summary: r.touchSummary().textContent,
  badge: r.touchBadge().textContent,
});

/* ═════════════════════════ 判据 ═════════════════════════ */

test('FND307-1 夹具自检:真源码段摘得到(锚点各恰好 1 处)且含三个面板;触屏 ⇒ 三层都挂、初始三张收起;非触屏 ⇒ 一层都不挂', () => {
  const s = segment();
  ok(s.includes('createTouchActions({') && s.includes('createAlchemyPanel({') && s.includes('createBountyPanel({'), '摘出的段里有三个面板字面量');
  ok(s.includes('if (coarsePointer) touchActions.mount(root);') && s.includes('if (coarsePointer) alchemyPanel.mount(root);')
    && s.includes('if (coarsePointer) bountyPanel.mount(root);'), '三句 mount 都在摘出的段里');
  withRig(true, (r) => {
    eq(r.root.children.length, 3, '触屏:合成 / 炼金 / 悬赏三层都挂到 root');
    expectOnly(r, [], '触屏初始:三张都收起');
  });
  withRig(false, (r) => {
    eq(r.root.children.length, 0, '非触屏:一层都不挂(桌面没有这三张面板)');
  });
});

test('FND307-2 三面板任意顺序切换:每一步只剩刚打开的那张(6 种全排列,覆盖全部 6 种有序两两切换),命中区也只剩它', () => {
  for (const order of permutations(ORDER)) {
    withRig(true, (r) => {
      const tag = order.join('→');
      for (const [i, n] of order.entries()) {
        tap(entryOf(r, n));
        expectOnly(r, [n], `顺序 ${tag} 第 ${i + 1} 步点「${n}」`);
      }
    });
  }
});

test('FND307-3 同一面板再点入口 ⇒ 收起,另两张不被顺手打开', () => {
  for (const n of ORDER) {
    withRig(true, (r) => {
      tap(entryOf(r, n));
      expectOnly(r, [n], `点「${n}」入口 ⇒ 只剩它`);
      tap(entryOf(r, n));
      expectOnly(r, [], `再点「${n}」入口 ⇒ 三张都收起`);
      tap(entryOf(r, n));
      expectOnly(r, [n], `第三次点「${n}」入口 ⇒ 又只剩它`);
    });
  }
});

test('FND307-4 快速交替 12 次(合成→炼金→悬赏循环)终态只剩一张;随机 40 步与互斥模型逐步对账', () => {
  withRig(true, (r) => {
    for (let i = 0; i < 12; i++) {
      const n = ORDER[i % 3]!;
      tap(entryOf(r, n));
      expectOnly(r, [n], `交替第 ${i + 1} 次点「${n}」`);
    }
  });
  withRig(true, (r) => {
    const rnd = mulberry32(307);
    let model: Name[] = [];
    let opens = 0;
    for (let i = 0; i < 40; i++) {
      const n = ORDER[Math.floor(rnd() * 3)]!;
      model = model.includes(n) ? [] : [n];
      if (model.length === 1) opens += 1;
      tap(entryOf(r, n));
      expectOnly(r, model, `随机第 ${i + 1} 步点「${n}」`);
    }
    ok(opens >= 10, `随机序列要真的开合过很多次,否则对账是空转(实际展开 ${opens} 次)`);
  });
});

test('FND307-5 键盘 N 钉现状:N 直接发 CRAFT、不经合成面板(不开也不关任何面板);触屏合成面板的开合与键盘无关', () => {
  eq(ENTRY_KEYS['n']?.slot, 'craft', '键位表 n ⇒ craft 槽位');
  const kb = strip(read('client/src/net/action_binding.ts')) + strip(read('client/src/net/action_entry.ts'));
  for (const name of ['touchActions', 'alchemyPanel', 'bountyPanel', 'touch_craft_panel', 'setOpen']) {
    eq(count(kb, name), 0, `键盘链路(action_binding / action_entry)里不许出现面板名「${name}」`);
  }
  const m = strip(MAIN);
  const at = m.indexOf('createActionBinding({');
  const end = at < 0 ? -1 : m.indexOf('\n  });', at);
  const lit = at < 0 || end < 0 ? '' : m.slice(at, end);
  ok(lit.length > 0 && lit.includes('craft: () => ({ itemId: lastItemId, have: haveDetail }),'), 'main.ts 里 createActionBinding 字面量摘得到,N 的取参原样');
  const clean = (t: string): boolean => lit !== '' && !/touchActions|alchemyPanel|bountyPanel/.test(t);
  ok(clean(lit), 'createActionBinding 字面量里不引用任何面板(N 若要开合成面板,必须改走 touchActions 的开合并补行为判据)');
  ok(!clean(lit.replace('craft: () => ({', 'craft: () => (touchActions.close(), {')), '注入(N 的取参里顺手动合成面板)后这条钉必须转红');
});

test('FND307-6 被收起的合成面板重开后:配方行 / 摘要 / 徽标与收起前逐项相同,点一行仍发同一个 CRAFT', () => {
  withRig(true, (r) => {
    r.touch.update();
    tap(r.touchEntry());
    expectOnly(r, ['合成'], '前提:点合成入口 ⇒ 合成展开');
    const before = snap(r);
    ok(JSON.parse(before).rows.length > 0, '前提:合成面板里有配方行(不是空面板对账)');
    ok(r.touchList().children.some((c) => c.dataset.craftId === String(CRAFT.itemId) && c.dataset.craftable === '1'), '前提:那件产物这一行可合成');
    tap(r.alchEntry());
    expectOnly(r, ['炼金'], '点炼金 ⇒ 合成被收起');
    tap(r.bountyEntry());
    expectOnly(r, ['悬赏'], '点悬赏 ⇒ 炼金收起(合成仍收起)');
    tap(r.touchEntry());
    expectOnly(r, ['合成'], '再点合成 ⇒ 悬赏被收起、合成重开');
    eq(snap(r), before, '★ 被互斥收起后重开:配方行 / 摘要 / 徽标与收起前逐项相同');
    const row = must(r.touchList().children.find((c) => c.dataset.craftId === String(CRAFT.itemId)), '那件产物的配方行');
    click(row);
    eq(r.n.craft, 1, '点可合成的一行 ⇒ 恰好发一次 CRAFT');
    eq(r.n.craftIds, [CRAFT.itemId], '发出的是那一行的产物 id');
  });
});

test('FND307-7 悬赏的 1 Hz 定时器:被合成面板收起时停、不重发 LIST;再开才重起', () => {
  withRig(true, (r) => {
    tap(r.bountyEntry());
    expectOnly(r, ['悬赏'], '前提:点悬赏入口 ⇒ 悬赏展开');
    eq(r.timers.live.size, 1, '前提:悬赏展开 ⇒ 恰好一个活定时器');
    eq(r.n.list, 1, '前提:悬赏展开请求了一次列表');
    tap(r.touchEntry());
    expectOnly(r, ['合成'], '★ 点合成入口 ⇒ 合成展开、悬赏收起');
    eq(r.timers.live.size, 0, '★ 悬赏被合成收起 ⇒ 1 Hz 定时器已停(关着的面板不重画)');
    eq(r.timers.stopped, 1, '定时器恰好停了一次');
    eq(r.n.list, 1, '收起不重发 LIST');
    tap(r.bountyEntry());
    expectOnly(r, ['悬赏'], '再点悬赏 ⇒ 悬赏展开、合成收起');
    eq(r.timers.live.size, 1, '悬赏重开 ⇒ 定时器重起,仍只有一个');
    eq(r.timers.started, 2, '共起过两次');
    eq(r.n.list, 2, '悬赏只在自己展开时发 LIST(两次展开 = 两次 LIST)');
  });
});

/** 只挂合成面板的最小壳:端口全是桩,放置视图不许被碰。 */
function standalone(): { ta: TouchActions; root: FakeEl; entry: FakeEl; card: FakeEl; close: FakeEl } {
  const ports: TouchActionsPorts = {
    have: () => CRAFT.have,
    craft: () => undefined,
    status: () => '',
    placeView: () => { throw new Error('合成面板的开合不该读放置视图'); },
    sendAction: () => false,
    say: () => undefined,
  };
  const ta = createTouchActions(ports);
  const root = new FakeEl();
  ta.mount(root as unknown as HTMLElement);
  const layer = kid(root, 0);
  return { ta, root, entry: kid(layer, 0), card: kid(layer, 2), close: kid(kid(kid(layer, 2), 0), 1) };
}

test('FND307-8 合成面板的通知口:只在「收起 → 展开」那一刻调;收起 / 关着时 close() 不调;多个订阅者都收到', () => {
  const s = standalone();
  let a = 0;
  let b = 0;
  s.ta.subscribeOpened(() => { a += 1; });
  s.ta.subscribeOpened(() => { b += 1; });
  eq([a, b], [0, 0], '订阅 / 挂载不触发通知');
  tap(s.entry);
  eq(s.card.style.display, 'flex', '点入口 ⇒ 展开');
  eq([a, b], [1, 1], '展开一次 ⇒ 两个订阅者各收到 1 次');
  tap(s.entry);
  eq(s.card.style.display, 'none', '再点入口 ⇒ 收起');
  eq([a, b], [1, 1], '★ 收起不通知');
  tap(s.entry);
  eq([a, b], [2, 2], '再展开 ⇒ 再通知一次');
  tap(s.close);
  eq(s.card.style.display, 'none', '点 ✕ ⇒ 收起');
  eq([a, b], [2, 2], '★ ✕ 收起不通知');
  s.ta.close();
  eq([s.card.style.display, a, b], ['none', 2, 2], '关着时 close() 无副作用、不通知');
  tap(s.entry);
  eq([a, b], [3, 3], '第三次展开');
  s.ta.close();
  eq([s.card.style.display, a, b], ['none', 3, 3], '展开时 close() ⇒ 收起,且不通知');
  s.ta.dispose();
});

test('FND307-9 isOpen / close 幂等、不清列表;炼金未提交的选材被合成面板收起后重开仍在', () => {
  withRig(true, (r) => {
    r.touch.update();
    eq(r.touch.isOpen(), false, '初始收起');
    r.touch.close();
    eq(r.touchCard().style.display, 'none', '关着时 close() 无副作用');
    tap(r.touchEntry());
    eq(r.touch.isOpen(), true, '点入口 ⇒ isOpen 为真');
    const before = snap(r);
    r.touch.close();
    eq(r.touch.isOpen(), false, 'close() ⇒ isOpen 为假');
    eq(r.touchCard().style.display, 'none', 'close() ⇒ 卡片 display:none');
    ok(!r.touch.hitAt(OVERLAP.x, OVERLAP.y), '收起后命中区不再算');
    r.touch.close();
    eq(r.touch.isOpen(), false, '重复 close() ⇒ 仍是收起(幂等)');
    tap(r.touchEntry());
    eq(snap(r), before, '★ close() 只收起:重开后配方行 / 摘要 / 徽标不变');
    /* 炼金选材跨三方切换不丢(与 296 的「被悬赏收起不丢」同口径,这里多了合成这一方) */
    const header = (): string => kid(r.alchCard(), 0).textContent;
    tap(r.alchEntry());
    expectOnly(r, ['炼金'], '点炼金 ⇒ 只剩炼金');
    click(kid(kid(r.alchCard(), 1), 0));
    eq(header(), '已选 1 件(点一行加一件)', '前提:炼金里选了一件');
    tap(r.touchEntry());
    expectOnly(r, ['合成'], '被合成互斥收起');
    tap(r.bountyEntry());
    expectOnly(r, ['悬赏'], '合成又被悬赏收起');
    tap(r.alchEntry());
    expectOnly(r, ['炼金'], '炼金重开');
    eq(header(), '已选 1 件(点一行加一件)', '★ 被合成面板互斥收起后重开:未提交的选材仍在');
  });
});

/* 源码钉:接线与各面板里的通知点 */
const WIRE_BLOCK_HEAD = 'if (coarsePointer) bountyPanel.mount(root);';
const WIRE_BLOCK_TAIL = 'handle.setBountyFactsSource(';

function wired(ta: string, ac: string, bc: string, mc: string): boolean {
  const lines = mc.split('\n').map((l) => l.trim());
  const idx = (s: string): number => lines.indexOf(s.trim());
  const once = (s: string): boolean => lines.filter((l) => l === s.trim()).length === 1;
  const head = idx(WIRE_BLOCK_HEAD);
  const tail = lines.findIndex((l) => l.startsWith(WIRE_BLOCK_TAIL));
  const block = head >= 0 && tail > head ? lines.slice(head + 1, tail).join('\n') : '';
  const aSet = bodyOf(ac, 'const setOpen = (next: boolean): void => {', '\n  };');
  const bSet = bodyOf(bc, 'function setOpen(v: boolean): void {', '\n  }');
  const tSet = bodyOf(ta, 'const setOpen = (next: boolean): void => {', '\n  };');
  const bClosed = bSet.indexOf('return;', bSet.indexOf('if (!v)'));
  const bCall = bSet.indexOf('for (const fn of openedSubs) fn();');
  return head >= 0 && tail > head && block !== '' && aSet !== '' && bSet !== '' && tSet !== ''
    /* main.ts:三行接线各恰好 1 处、都在 305 摘取段终点(bountyPanel.mount)之后、头顶标识那句之前;互关的是另两张 */
    && once(WIRE_ALCH) && once(WIRE_BOUNTY) && once(WIRE_TOUCH)
    && idx(WIRE_ALCH) > head && idx(WIRE_BOUNTY) > idx(WIRE_ALCH) && idx(WIRE_TOUCH) > idx(WIRE_BOUNTY) && idx(WIRE_TOUCH) < tail
    && count(block, '.close()') === 4 && count(mc, 'subscribeOpened(') === 3
    /* 不借用 onOpened 名:296-6 钉着 main.ts 里 `onOpened:` 恰好 2 处 */
    && count(mc, 'onOpened:') === 2
    /* 合成:只在展开支路上通知(收起 / ✕ / close() 都不通知) */
    && count(ta, 'for (const fn of openedSubs) fn();') === 1
    && tSet.includes('if (open) { paintList(); paintStatus(); for (const fn of openedSubs) fn(); }')
    && ta.includes('close() { if (open) setOpen(false); },') && ta.includes('isOpen() { return open; },')
    && ta.includes('subscribeOpened(fn) { openedSubs.push(fn); },')
    /* 炼金:`if (open)` 展开支路里、onOpened 之外另起一行通知 */
    && count(ac, 'for (const fn of openedSubs) fn();') === 1
    && aSet.includes('if (open) { for (const fn of openedSubs) fn(); }')
    && ac.includes('subscribeOpened(fn) { openedSubs.push(fn); },')
    /* 悬赏:在收起支路 return 之后、render 之前通知(收起路径上不通知) */
    && count(bc, 'for (const fn of openedSubs) fn();') === 1
    && bClosed >= 0 && bCall > bClosed && bCall < bSet.indexOf('render();')
    && bc.includes('subscribeOpened(fn) { openedSubs.push(fn); },');
}

/** 三个面板模块里 import 语句指向的模块名里不许有另外两个面板。 */
function importsOfPanels(rel: string, others: readonly string[]): string[] {
  const code = strip(read(rel));
  const specs = [...code.matchAll(/^import\s[^;]*?from\s+'([^']+)';/gm)].map((m) => m[1] ?? '');
  return specs.filter((sp) => others.some((o) => sp.includes(o)));
}

test('FND307-10 源码钉:三行接线各恰好 1 处且在 305 摘取段之后;三个面板只在展开支路通知;面板模块之间不互相 import', () => {
  const ta = strip(read('client/src/ui/touch_actions.ts'));
  const ac = strip(read('client/src/ui/alchemy_panel.ts'));
  const bc = strip(read('client/src/ui/bounty_panel.ts'));
  const mc = strip(MAIN);
  ok(wired(ta, ac, bc, mc), '已接上:三面板各有订阅口、只在展开支路通知,main.ts 三行接线互关另两张');
  eq(importsOfPanels('client/src/ui/touch_actions.ts', ['alchemy_panel', 'bounty_panel']), [], '合成面板不 import 炼金 / 悬赏');
  eq(importsOfPanels('client/src/ui/alchemy_panel.ts', ['touch_actions', 'bounty_panel']), [], '炼金面板不 import 合成 / 悬赏');
  eq(importsOfPanels('client/src/ui/bounty_panel.ts', ['touch_actions', 'alchemy_panel']), [], '悬赏面板不 import 合成 / 炼金');
  /* 注入:每条都必须让判据转红 */
  ok(!wired(ta, ac, bc, mc.replace(WIRE_ALCH.trim(), '')), '注入(删炼金→合成那行)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_BOUNTY.trim(), '')), '注入(删悬赏→合成那行)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_TOUCH.trim(), '')), '注入(删合成→另两张那行)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_TOUCH.trim(), 'touchActions.subscribeOpened(() => { alchemyPanel.close(); });')), '注入(合成展开时漏关悬赏)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_ALCH.trim(), 'alchemyPanel.subscribeOpened(() => { touchActions.close(); bountyPanel.close(); });')), '注入(炼金展开通知里多关了悬赏)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_ALCH.trim(), 'alchemyPanel.subscribeOpened(() => { alchemyPanel.close(); });')), '注入(炼金展开时关了自己)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_BOUNTY.trim(), 'bountyPanel.onOpened(() => { touchActions.close(); });')), '注入(把接线换成别的名字)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace(WIRE_ALCH.trim(), '').replace('if (coarsePointer) bountyPanel.mount(root);', `if (coarsePointer) bountyPanel.mount(root);\n${WIRE_ALCH.trim()}`).replace(WIRE_BOUNTY.trim(), `${WIRE_BOUNTY.trim()}\n${WIRE_ALCH.trim()}`)), '注入(同一行接线写两遍)后判据必须转红');
  ok(!wired(ta.replace('for (const fn of openedSubs) fn(); }', ' }'), ac, bc, mc), '注入(合成展开不通知)后判据必须转红');
  ok(!wired(ta.replace('close() { if (open) setOpen(false); },', 'close() { setOpen(false); },'), ac, bc, mc), '注入(合成 close() 不再幂等)后判据必须转红');
  ok(!wired(ta, ac.replace('if (open) { for (const fn of openedSubs) fn(); }', 'for (const fn of openedSubs) fn();'), bc, mc), '注入(炼金收起也通知)后判据必须转红');
  ok(!wired(ta, ac.replace('if (open) { for (const fn of openedSubs) fn(); }', ''), bc, mc), '注入(炼金展开不通知)后判据必须转红');
  ok(!wired(ta, ac, bc.replace('for (const fn of openedSubs) fn();', ''), mc), '注入(悬赏展开不通知)后判据必须转红');
  ok(!wired(ta, ac, bc.replace('stopTicker();\n      return;', 'stopTicker();\n      for (const fn of openedSubs) fn();\n      return;'), mc), '注入(悬赏收起也通知)后判据必须转红');
  ok(!wired(ta, ac, bc, mc.replace('onOpened: () => { bountyPanel.close(); },', 'onOpened: () => { bountyPanel.close(); },\n    onOpened: () => { touchActions.close(); },')), '注入(借用 onOpened 名接合成)后判据必须转红');
});

test('FND307-11 灵敏度自证:三行接线各恰好 1 处在真源码段里;删掉任一行再执行 ⇒ 对应方向的两张卡片能同时展开(FND307-2 对「少接一条边」敏感)', () => {
  const s = segment();
  eq(count(s, WIRE_ALCH), 1, '摘出的段里「炼金展开 ⇒ 关合成」那行必须原样恰好 1 处');
  eq(count(s, WIRE_BOUNTY), 1, '摘出的段里「悬赏展开 ⇒ 关合成」那行必须原样恰好 1 处');
  eq(count(s, WIRE_TOUCH), 1, '摘出的段里「合成展开 ⇒ 关炼金 / 悬赏」那行必须原样恰好 1 处');
  withRig(true, (r) => {
    tap(r.touchEntry());
    tap(r.alchEntry());
    eq(shown(r), ['合成', '炼金'], '没有「炼金展开 ⇒ 关合成」:合成先开、炼金后开 ⇒ 两张同时展开(修前的现象可被观察到)');
    ok(r.touch.hitAt(OVERLAP.x, OVERLAP.y) && r.alchemy.hitAt(OVERLAP.x, OVERLAP.y), '两边命中区同真');
  }, (t) => t.replace(WIRE_ALCH, ''));
  withRig(true, (r) => {
    tap(r.touchEntry());
    tap(r.bountyEntry());
    eq(shown(r), ['合成', '悬赏'], '没有「悬赏展开 ⇒ 关合成」:合成先开、悬赏后开 ⇒ 两张同时展开');
  }, (t) => t.replace(WIRE_BOUNTY, ''));
  withRig(true, (r) => {
    tap(r.alchEntry());
    tap(r.touchEntry());
    eq(shown(r), ['合成', '炼金'], '没有「合成展开 ⇒ 关另两张」:炼金先开、合成后开 ⇒ 两张同时展开');
    tap(r.touchEntry());
    eq(shown(r), ['炼金'], '再点合成入口 ⇒ 合成收起(自己入口的收起不依赖接线),炼金仍开');
    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '悬赏展开 ⇒ 炼金被 296 的「悬赏 ⇒ 关炼金」收起:删掉「合成展开」那一行不影响 296 的这条边');
  }, (t) => t.replace(WIRE_TOUCH, ''));
});

report('WS-FND-307');

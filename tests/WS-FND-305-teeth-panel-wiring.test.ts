/**
 * WS-FND-305(d) · `main.ts` 里炼金 / 悬赏两个面板的 `onOpened` 互关接线的行为判据(给 WS-FND-296 的 FND296-6 补牙)
 *
 * ## 为什么要补
 * FND296-6 对 `main.ts` 只有文本钉(字面量里 `onOpened: () => { bountyPanel.close(); },` 恰好 1 处、`.close()` 恰好 1 处、
 * 全文 `onOpened:` 恰好 2 处)。FND296-1 ~ 5 的行为用例在**测试夹具里自己**接 `onOpened`,并没有跑 main.ts 的接线。
 * 把其中一边的 `onOpened` 搬进同一字面量里的别的嵌套对象(例如 `oddityStore: { …, onOpened: … }`),文本钉全绿
 * (count 不变、字符串原样),而面板拿到的 `ports.onOpened` 已是 undefined ⇒ 两张卡片又能同时展开
 * (code-review `/root/review/.tools/codereview298_findings.md`「判据缺牙清单」· FND296-6)。
 *
 * ## 做法(与 WS-FND-299 / 301 / 305(a)(b)(c) 同一写法:摘真源码 + `typescript.transpileModule` 去类型 + `new Function` 执行)
 * `main.ts` 在 Node 下 import 不了,所以摘**文本**:从 `const alchemyPanel = createAlchemyPanel({` 到 `if (coarsePointer) bountyPanel.mount(root);`
 * 的整段(两个面板字面量、两句 mount,以及中间的注释),放进一个函数夹具;外部名字(背包 / 动作入口 / 身份存储 / 居民表等)由夹具提供,
 * `createAlchemyPanel` / `createBountyPanel` 用**真**的,假 DOM 与 296 同一份(自带规范语义的 `insertBefore`)。
 * 悬赏面板没传 `setTicker`(main.ts 也没传)⇒ 它用真 `setInterval`;每个用例的 finally 里 `dispose()`,不留活定时器。
 *
 * ★ 摘的是 main.ts **真会执行**的那一段:`onOpened` 被搬到别处 / 删掉 / 接错对象 ⇒ 面板的 `ports.onOpened` 变了 ⇒ 行为判据红;文本钉做不到。
 *
 * ## 判据
 *  FND305-15 夹具自检:真源码段摘得到(锚点各恰好 1 处);触屏(coarsePointer)⇒ 两层都挂到 root、初始两张都收起;非触屏 ⇒ 一层都不挂;
 *  FND305-16 互斥:点炼金入口 ⇒ 只剩炼金;再点悬赏入口 ⇒ 只剩悬赏(炼金 isOpen 假、命中区不算);再点炼金入口 ⇒ 只剩炼金、悬赏 isOpen 假;
 *  FND305-17 各自只关对方、不关自己;来回切换 6 次每次恰好一张;悬赏的 LIST 请求只在悬赏展开时发(次数 = 展开次数);
 *  FND305-18 灵敏度自证:两侧的 onOpened 行必须原样、各恰好 1 处在摘出的真源码段里;对段文本分别删掉其中一行再执行 ⇒ 两张卡片能同时展开
 *            (证明 FND305-16 的断言对「只接一边」敏感,不是恒真;行被搬走 / 改写 / 接错对象 ⇒ 行数对不上 ⇒ 这条也红)。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createAlchemyPanel, type AlchemyPanel } from '../client/src/ui/alchemy_panel.ts';
import { createBountyPanel, type BountyPanel } from '../client/src/ui/bounty_panel.ts';

const MAIN = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────── 假 DOM:与 WS-FND-296 同一份(只留两个面板用得到的部分) ───────────── */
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
  get ownText(): string { return this.own; }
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
}

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}
const kid = (e: FakeEl, i: number): FakeEl => must(e.children[i], `第 ${i + 1} 个子节点`);
const tap = (e: FakeEl): void => { e.fire('pointerdown'); };
/** 两张卡片在真机里的同一个矩形(left 8 / top 56 / 宽 340):命中区用它读。 */
const CARD_RECT = { left: 8, top: 56, right: 348, bottom: 400 };

/* ───────────── 摘 main.ts 真源码(惰性:锚点失效时在判据里变红,不让整套件加载崩) ───────────── */

const SEG_START = '  const alchemyPanel = createAlchemyPanel({\n';
const SEG_END = '  if (coarsePointer) bountyPanel.mount(root);\n';

let segCache: string | null = null;
function segment(): string {
  if (segCache !== null) return segCache;
  eq(count(MAIN, SEG_START), 1, `main.ts 里起点锚点必须恰好 1 处:${JSON.stringify(SEG_START)}`);
  eq(count(MAIN, SEG_END), 1, `main.ts 里终点锚点必须恰好 1 处:${JSON.stringify(SEG_END)}`);
  const a = MAIN.indexOf(SEG_START);
  const b = MAIN.indexOf(SEG_END, a + SEG_START.length);
  ok(b > a, 'main.ts 里终点锚点必须在起点之后');
  segCache = MAIN.slice(a, b + SEG_END.length);
  return segCache;
}

/* ───────────── 夹具:真源码 + 真面板 + 假 DOM ───────────── */

const PARAMS = [
  'createAlchemyPanel', 'createBountyPanel', 'bag', 'ITEM_BY_ID', 'actionEntry', 'identityStore', 'url', 'identity',
  'coarsePointer', 'root', 'haveDetail', 'issuerHintOf', 'npcList', 'authoritativeCenter',
] as const;

interface Rig {
  readonly root: FakeEl;
  readonly alchemy: AlchemyPanel;
  readonly bounty: BountyPanel;
  /** 悬赏 LIST 请求数(main.ts 接线里 `list` 走 `actionEntry.bountyBoard({ op: 'LIST' })`) */
  readonly n: { list: number };
  alchEntry(): FakeEl;
  alchCard(): FakeEl;
  bountyEntry(): FakeEl;
  bountyCard(): FakeEl;
}

type Factory = (...a: unknown[]) => { alchemyPanel: AlchemyPanel; bountyPanel: BountyPanel };

/** `edit` 给 FND305-18 用:对摘出的真源码段做一次文本编辑(删某侧的 `onOpened` 行)再执行,默认原样。 */
function withRig(
  coarse: boolean,
  fn: (r: Rig) => void,
  edit: (segmentText: string) => string = (t) => t,
): void {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FakeEl() };
  const wrapped = [
    `function __rig(${PARAMS.join(', ')}) {`,
    'let lastAction = \'\'; let lastNotice = \'\'; let noticeSeq = 0; let bountyAvailable = true;',
    edit(segment()),
    'return { alchemyPanel, bountyPanel };',
    '}',
  ].join('\n');
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as Factory;
  const n = { list: 0 };
  const root = new FakeEl();
  const names = new Map<number, { name: string }>([[1, { name: '木板' }], [2, { name: '铁锭' }]]);
  const env: Record<(typeof PARAMS)[number], unknown> = {
    createAlchemyPanel,
    createBountyPanel,
    bag: [{ id: 1, count: 3 }, { id: 2, count: 2 }],
    ITEM_BY_ID: names,
    actionEntry: {
      useAlchemyFurnace: (): { sent: boolean } => ({ sent: true }),
      bountyBoard: (req: { op: string }): { sent: boolean } => { if (req.op === 'LIST') n.list += 1; return { sent: true }; },
    },
    identityStore: null, url: null, identity: { userId: 'u305' },
    coarsePointer: coarse, root,
    haveDetail: {}, issuerHintOf: (): { name: string; hint: string } => ({ name: '某位居民', hint: '' }),
    npcList: [], authoritativeCenter: (): null => null,
  };
  const built = factory(...PARAMS.map((p) => env[p]));
  try {
    const rig: Rig = {
      root, alchemy: built.alchemyPanel, bounty: built.bountyPanel, n,
      alchEntry: () => kid(kid(root, 0), 0),
      alchCard: () => kid(kid(root, 0), 1),
      bountyEntry: () => kid(kid(root, 1), 0),
      bountyCard: () => kid(kid(root, 1), 1),
    };
    if (coarse) {
      rig.alchCard().rect = { ...CARD_RECT };
      rig.bountyCard().rect = { ...CARD_RECT };
      rig.alchEntry().rect = { left: 300, top: 500, right: 356, bottom: 556 };
      rig.bountyEntry().rect = { left: 300, top: 430, right: 356, bottom: 486 };
    }
    fn(rig);
  } finally {
    built.bountyPanel.dispose();
    built.alchemyPanel.dispose();
    g.document = saved;
  }
}

/** 此刻展开着的卡片(按名字,顺序固定)。 */
const shown = (r: Rig): string[] => [['炼金', r.alchCard()] as const, ['悬赏', r.bountyCard()] as const]
  .filter(([, c]) => c.style.display === 'block').map(([name]) => name);

/* ═════════════════════════ 判据 ═════════════════════════ */

test('FND305-15 夹具自检:真源码段摘得到(锚点各恰好 1 处)且含两侧 onOpened;触屏 ⇒ 两层都挂、初始两张收起;非触屏 ⇒ 一层都不挂', () => {
  const s = segment();
  ok(s.includes('createAlchemyPanel({') && s.includes('createBountyPanel({'), '摘出的段里有两个面板字面量');
  eq(count(s, 'onOpened:'), 2, '摘出的段里恰好两处 onOpened(各一侧)');
  ok(s.includes('if (coarsePointer) alchemyPanel.mount(root);') && s.includes('if (coarsePointer) bountyPanel.mount(root);'), '两句 mount 都在摘出的段里');
  withRig(true, (r) => {
    eq(r.root.children.length, 2, '触屏:炼金层 + 悬赏层都挂到 root(缺一句 mount ⇒ 只剩 1 层)');
    eq(shown(r), [], '初始两张都收起');
    ok(!r.alchemy.isOpen() && !r.bounty.isOpen(), '初始两个面板都是收起态');
  });
  withRig(false, (r) => {
    eq(r.root.children.length, 0, '非触屏:两个面板都不挂(桌面走热键,与 main.ts「只在触屏挂」同一条规矩)');
  });
});

test('FND305-16 互斥(main.ts 真接线):点炼金入口 ⇒ 只剩炼金;点悬赏入口 ⇒ 只剩悬赏、炼金 isOpen 假且命中区不算;再点炼金入口 ⇒ 只剩炼金、悬赏 isOpen 假', () => {
  withRig(true, (r) => {
    tap(r.alchEntry());
    eq(shown(r), ['炼金'], '点炼金入口 ⇒ 炼金展开');
    ok(r.alchemy.isOpen() && !r.bounty.isOpen(), '炼金是展开态、悬赏收起');
    ok(r.alchemy.hitAt(100, 100) && !r.bounty.hitAt(100, 100), '命中区只算炼金');

    tap(r.bountyEntry());
    eq(shown(r), ['悬赏'], '★ 炼金展开时点悬赏入口 ⇒ 悬赏展开、炼金收起(悬赏侧的 onOpened 必须真的关炼金;只接一边 / 搬到别处 ⇒ 这里是 [炼金, 悬赏])');
    ok(r.bounty.isOpen() && !r.alchemy.isOpen(), '悬赏展开态、炼金收起态');
    ok(r.bounty.hitAt(100, 100) && !r.alchemy.hitAt(100, 100), '命中区只算悬赏(被盖住的那张不再吃点击)');

    tap(r.alchEntry());
    eq(shown(r), ['炼金'], '★ 悬赏展开时点炼金入口 ⇒ 炼金展开、悬赏收起(炼金侧的 onOpened 必须真的关悬赏)');
    ok(r.alchemy.isOpen() && !r.bounty.isOpen(), '炼金展开态、悬赏收起态');
    ok(r.alchemy.hitAt(100, 100) && !r.bounty.hitAt(100, 100), '命中区只算炼金');
  });
});

test('FND305-17 各自只关对方、不关自己:来回切换 6 次每次恰好一张;悬赏的 LIST 只在悬赏展开时发', () => {
  withRig(true, (r) => {
    let bountyOpens = 0;
    for (let i = 0; i < 6; i += 1) {
      const wantBounty = i % 2 === 0;
      if (wantBounty) { tap(r.bountyEntry()); bountyOpens += 1; } else { tap(r.alchEntry()); }
      eq(shown(r), [wantBounty ? '悬赏' : '炼金'], `第 ${i + 1} 次切换:恰好展开刚点的那张(不关自己、不留对方)`);
      eq(r.n.list, bountyOpens, `第 ${i + 1} 次切换后:悬赏 LIST 请求数 = 悬赏展开次数 ${bountyOpens}(炼金展开不发 LIST)`);
    }
    /* 自己的入口再点一次 = 收起(入口钮本身的切换语义没被接线弄坏) */
    tap(r.alchEntry());
    eq(shown(r), [], '再点已展开那张自己的入口 ⇒ 收起,两张都收起(接线不拦截自己的收起)');
  });
});

test('FND305-18 灵敏度自证:两侧 onOpened 行各恰好 1 处在真源码段里;删掉任一行再执行 ⇒ 两张卡片能同时展开(FND305-16 对「只接一边」敏感,不是恒真)', () => {
  /* 炼金字面量里的那行:炼金展开 ⇒ 关悬赏;悬赏字面量里的那行:悬赏展开 ⇒ 关炼金 */
  const lineBountyClose = '    onOpened: () => { bountyPanel.close(); },\n';
  const lineAlchemyClose = '    onOpened: () => { alchemyPanel.close(); },\n';
  const s = segment();
  eq(count(s, lineBountyClose), 1, '炼金字面量里「关悬赏」的 onOpened 行必须原样恰好 1 处(被搬走 / 改写 / 接错对象 ⇒ 这里红)');
  eq(count(s, lineAlchemyClose), 1, '悬赏字面量里「关炼金」的 onOpened 行必须原样恰好 1 处');
  withRig(true, (r) => {
    tap(r.bountyEntry());
    tap(r.alchEntry());
    eq(shown(r), ['炼金', '悬赏'], '炼金侧没有 onOpened:悬赏先开、炼金后开 ⇒ 两张同时展开(修前的现象可被观察到)');
    ok(r.alchemy.hitAt(100, 100) && r.bounty.hitAt(100, 100), '两边命中区同真');
  }, (t) => t.replace(lineBountyClose, ''));
  withRig(true, (r) => {
    tap(r.alchEntry());
    tap(r.bountyEntry());
    eq(shown(r), ['炼金', '悬赏'], '悬赏侧没有 onOpened:炼金先开、悬赏后开 ⇒ 两张同时展开');
    ok(r.alchemy.hitAt(100, 100) && r.bounty.hitAt(100, 100), '两边命中区同真');
  }, (t) => t.replace(lineAlchemyClose, ''));
});

report('WS-FND-305-panel-wiring');

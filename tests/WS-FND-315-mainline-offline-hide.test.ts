/**
 * WS-FND-315 · 断线时主线那一行不隐藏(G36,V7)。
 *
 * 修前(`lane/evid-g27` 真浏览器取证,两遍 D + 四遍 D3,共 6 遍一致):杀服务端后页面 session 0.1 秒内变 `closed`,
 * 但主线那一行仍显示旧步数(第 4 步文案),直到重连后收到首个主线帧才被替换;旧页面收到的主线帧序列是 1,2,3,4,**1**。
 * 根因(读码):`main.ts` 逐帧 `mainlineLine.update(mainlineView === null ? null : planMainlineHud(...))` 只看 `mainlineView`,
 * 不看会话状态;而 `mainlineView` 只在 `session.onMainline` 里被写,断线时没人清它。
 *
 * 修后:逐帧里会话不是 `live`(`idle / connecting / closed / failed`,或没有会话 = `offline`)⇒ `mainlineView` 置 `null`,
 * 于是 `update(null)` 把那一行整张隐藏;重连握手后服务端一定先发一帧主线(WS-FND-311:`mainlineSig` 每条连接起手为空串),
 * 首帧到达再显示。
 *
 * ## 做法(与 WS-FND-305 / 307 / 311 同一写法:摘 main.ts 真源码 + `typescript.transpileModule` 去类型 + `new Function` 执行)
 * 摘的是 `alchemyPanel.update();` → `planMainlineHud(mainlineView, { touch: coarsePointer }));` 这一段(HUD 块里逐帧画主线行的那几句),
 * 放进一个小夹具:`st` / `mainlineView` 是夹具里的 `let`,`alchemyPanel` 是计数桩,`mainlineLine` 是**真**的 `createMainlineLine()`(假 DOM),
 * `planMainlineHud` 也是真的。于是「清视图」写在哪、怎么写都由**行为**判:live 有帧 ⇒ 显示;非 live ⇒ 隐藏且视图被清;重连后首帧 ⇒ 显示。
 * 这一段在 296 / 305(`const alchemyPanel = createAlchemyPanel({` → `if (coarsePointer) bountyPanel.mount(root);`)与
 * 307(`const touchActions = createTouchActions({` → `handle.setBountyFactsSource(`)两个摘取段**之外**,本套件另钉了这一点。
 *
 * ⚠️ 诚实边界:全部读数来自 node 内的假 DOM + main.ts 源码摘段;`st` 的真值(`session.state`)由夹具直接赋值,
 *    没有驱动真 WebSocket 断线(那条链 WS-FND-167 / 305-reconnect-fold 已覆盖会话侧),**没有真浏览器画面**。
 * ⚠️ 期望值不从被测实现取:每步文案的开头(「□ 主线 N/6 xx:」)是本文件里的字面量。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-315-mainline-offline-hide.test.ts
 */

import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMainlineLine } from '../client/src/ui/mainline_line.ts';
import { planMainlineHud } from '../client/src/ui/mainline_hud.ts';

const MAIN = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────────── 假 DOM(沿用 311 的 FEl,加一个 display 写入计数) ───────────────────────── */

class FEl {
  id = '';
  style: Record<string, string>;
  children: FEl[] = [];
  parentNode: FEl | null = null;
  attrs: Record<string, string> = {};
  textWrites = 0;
  /** `style.display` 被写了几次(「同一视图不重复写 DOM」「隐藏只写一次」的读数)。 */
  displayWrites = 0;
  private txt = '';
  constructor() {
    this.style = new Proxy({} as Record<string, string>, {
      set: (t, k, v: string): boolean => {
        if (k === 'display') this.displayWrites += 1;
        t[k as string] = v;
        return true;
      },
    });
  }
  get textContent(): string { return this.txt; }
  set textContent(v: string) { this.txt = v; this.textWrites += 1; }
  appendChild(c: FEl): FEl { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c: FEl): FEl { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
}

function withDoc<T>(fn: () => T): T {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FEl() };
  try { return fn(); } finally { g.document = saved; }
}

/* ───────────────────────── 摘 main.ts 真源码(惰性:锚点失效时在判据里变红,不让整套件加载崩) ───────────────────────── */

const SEG_START = 'alchemyPanel.update();';
const SEG_END = 'planMainlineHud(mainlineView, { touch: coarsePointer }));';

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

/* ───────────────────────── 夹具 ───────────────────────── */

interface WireView { step: number; stepId: string; done: boolean; progress: number }
const STEP_IDS = ['gather', 'craft', 'place', 'travel', 'hunt', 'boss'];
const viewOf = (i: number, done = false): WireView => ({ step: i + 1, stepId: STEP_IDS[i]!, done, progress: i / 6 });
/** 每步文案的开头(字面量;键盘与触屏同一个前缀)。 */
const PREFIX = [
  '□ 主线 1/6 采集:', '□ 主线 2/6 合成:', '□ 主线 3/6 建造:', '□ 主线 4/6 出发:', '□ 主线 5/6 狩猎:', '□ 主线 6/6 变强:',
];
const DONE_PREFIX = '✓ 主线六步全通:';

interface Rig {
  /** 跑一遍摘出来的逐帧段(= `paintStatus` 里 HUD 块的那几句)。 */
  frame(): void;
  /** 模拟 `session.onMainline`:`mainlineView = view`。 */
  feed(v: WireView): void;
  /** 模拟 `session.state`(没有会话时是 `'offline'`)。 */
  setState(s: string): void;
  /** 读夹具里的 `mainlineView`(源码里那个 `let`)。 */
  view(): WireView | null;
  readonly card: FEl;
  alchCalls(): number;
}

type Factory = (...a: unknown[]) => {
  frame: () => void; feed: (v: WireView) => void; setState: (s: string) => void; view: () => WireView | null;
};

function withRig(coarse: boolean, fn: (r: Rig) => void): void {
  withDoc(() => {
    const wrapped = [
      'function __rig(createMainlineLine, planMainlineHud, coarsePointer, root, counter) {',
      "let st = 'live'; let mainlineView = null;",
      'const alchemyPanel = { update() { counter.alch += 1; } };',
      'const mainlineLine = createMainlineLine(); mainlineLine.mount(root);',
      'const frame = () => {',
      segment(),
      '};',
      'return { frame, feed(v) { mainlineView = v; }, setState(s) { st = s; }, view() { return mainlineView; } };',
      '}',
    ].join('\n');
    const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
    const factory = new Function(`${js}\nreturn __rig;`)() as Factory;
    const root = new FEl();
    const counter = { alch: 0 };
    const built = factory(createMainlineLine, planMainlineHud, coarse, root, counter);
    const card = root.children[0]!.children[0]!;
    fn({ ...built, card, alchCalls: () => counter.alch });
  });
}

const shown = (c: FEl): boolean => c.style.display === 'block';
const NOT_LIVE = ['idle', 'connecting', 'closed', 'failed', 'offline'];

/* ───────────────────────── 1-7 行为 ───────────────────────── */

for (const coarse of [false, true]) {
  const dev = coarse ? '触屏' : '键盘';

  test(`FND315-1 ${dev}:live 且有帧 ⇒ 那一行显示该步文案;六步逐步推进都跟得上`, () => {
    withRig(coarse, (r) => {
      for (let i = 0; i < 6; i += 1) {
        r.feed(viewOf(i));
        r.frame();
        ok(shown(r.card), `第 ${i + 1} 步:显示`);
        ok(r.card.textContent.startsWith(PREFIX[i]!), `第 ${i + 1} 步文案开头 ${PREFIX[i]}(实得:${r.card.textContent})`);
      }
      r.feed(viewOf(5, true));
      r.frame();
      ok(shown(r.card) && r.card.textContent.startsWith(DONE_PREFIX), `全通:显示收尾文案(实得:${r.card.textContent})`);
      eq(r.view()?.done, true, 'live 时视图原样留着(不被清)');
      eq(r.alchCalls(), 7, '摘出来的段里 alchemyPanel.update() 每帧恰好调一次(夹具读数,证明跑的是真段)');
    });
  });

  test(`FND315-2 ${dev}:从没收到过帧 ⇒ 隐藏,任何会话状态都一样(旧行为不退),且一次 DOM 都不写`, () => {
    for (const st of ['live', ...NOT_LIVE]) {
      withRig(coarse, (r) => {
        r.setState(st);
        for (let i = 0; i < 5; i += 1) r.frame();
        ok(!shown(r.card), `状态 ${st}:没帧 ⇒ 不显示`);
        eq([r.card.textWrites, r.card.displayWrites, r.view()], [0, 0, null], `状态 ${st}:没画过、没写过 display、视图仍是 null`);
      });
    }
  });

  test(`FND315-3 ${dev}:会话从 live 变成 closed / failed / connecting / idle / offline ⇒ 那一行隐藏,且 mainlineView 被清成 null`, () => {
    for (const st of NOT_LIVE) {
      withRig(coarse, (r) => {
        r.feed(viewOf(3));
        r.frame();
        ok(shown(r.card) && r.card.textContent.startsWith(PREFIX[3]!), `前提(${st}):live 时第 4 步文案在屏幕上`);
        r.setState(st);
        r.frame();
        eq(r.card.style.display, 'none', `状态 ${st}:display = none(整张隐藏,不是留着旧步数)`);
        eq(r.view(), null, `状态 ${st}:mainlineView 被清成 null`);
      });
    }
  });

  test(`FND315-4 ${dev}:重连序列(实测旧页面主线帧 1,2,3,4,1):断线隐藏 → 重连中隐藏 → 握手后首帧到之前仍隐藏(旧第 4 步不复活)→ 新帧 step=1 显示第 1 步`, () => {
    withRig(coarse, (r) => {
      const seen: string[] = [];
      const snap = (): void => { seen.push(shown(r.card) ? r.card.textContent.slice(0, PREFIX[0]!.length) : '(隐藏)'); };
      for (let i = 0; i < 4; i += 1) { r.feed(viewOf(i)); r.frame(); snap(); }
      r.setState('closed'); r.frame(); snap();
      r.frame(); snap();                               /* 断线期间再跑几帧:仍隐藏 */
      r.setState('connecting'); r.frame(); snap();
      r.setState('live'); r.frame(); snap();           /* 握手完成、首个主线帧还没到:不许拿旧视图顶替 */
      r.feed(viewOf(0)); r.frame(); snap();            /* 重连后首帧 = 第 1 步(服务端重启后进度从头来) */
      eq(seen, [PREFIX[0]!, PREFIX[1]!, PREFIX[2]!, PREFIX[3]!, '(隐藏)', '(隐藏)', '(隐藏)', '(隐藏)', PREFIX[0]!],
        '屏幕上的序列:1,2,3,4,隐藏×4,1(修前是 1,2,3,4,4,4,4,4,1)');
      eq(r.view(), viewOf(0), '重连后视图 = 新帧');
    });
  });

  test(`FND315-5 ${dev}:全通态同样适用:断线隐藏、重连首帧再显示`, () => {
    withRig(coarse, (r) => {
      r.feed(viewOf(5, true)); r.frame();
      ok(shown(r.card) && r.card.textContent.startsWith(DONE_PREFIX), '前提:全通文案在屏幕上');
      r.setState('failed'); r.frame();
      ok(!shown(r.card), 'failed ⇒ 隐藏全通那一行');
      r.setState('live'); r.frame();
      ok(!shown(r.card), '回到 live 但没有新帧 ⇒ 仍隐藏');
      r.feed(viewOf(5, true)); r.frame();
      ok(shown(r.card) && r.card.textContent.startsWith(DONE_PREFIX), '新帧到达 ⇒ 再显示');
    });
  });

  test(`FND315-6 ${dev}:不闪:live 期间同一视图(同一对象或内容相同的新对象)跑 50 帧,文字与 display 各只写 1 次;断线隐藏只写 1 次;重连再显示再写 1 次`, () => {
    withRig(coarse, (r) => {
      r.feed(viewOf(3));
      for (let i = 0; i < 50; i += 1) { if (i % 2 === 1) r.feed(viewOf(3)); r.frame(); }
      eq([r.card.textWrites, r.card.displayWrites], [1, 1], 'live 50 帧:文字写 1 次、display 写 1 次');
      r.feed(viewOf(4)); r.frame();
      /* `mainline_line.update` 文字变了就整张重画(文字 + 边框色 + display='block' 一起写),所以步数推进时 display 也写一次:这是 DOM 层既有行为(311-17 钉着),不是本修的事。 */
      eq([r.card.textWrites, r.card.displayWrites], [2, 2], '步数推进:文字重画一次、display 随之重写一次');
      r.setState('closed');
      for (let i = 0; i < 50; i += 1) r.frame();
      eq([r.card.textWrites, r.card.displayWrites], [2, 3], '断线 50 帧:隐藏只写 1 次 display(none),文字不动');
      r.setState('live');
      for (let i = 0; i < 10; i += 1) r.frame();
      eq([r.card.textWrites, r.card.displayWrites], [2, 3], '重连握手后、首帧前 10 帧:仍隐藏,不写 DOM');
      r.feed(viewOf(0));
      for (let i = 0; i < 10; i += 1) r.frame();
      eq([r.card.textWrites, r.card.displayWrites], [3, 4], '首帧到达:文字写 1 次、display 写 1 次(block),之后 10 帧不闪');
    });
  });
}

/* ───────────────────────── 8 源码钉 ───────────────────────── */

test('FND315-7 main.ts 源码钉:清视图的写点在 296 / 305 / 307 两个摘取段之外;mainlineView 只有两处赋值(收帧回调 + 清视图);onOpened 仍恰好 2 处;toastActionOf( 仍恰好 1 处;不 import 服务端', () => {
  const main = strip(MAIN);
  const assigns = [...main.matchAll(/\bmainlineView\s*=(?!=)/g)].length;
  eq(assigns, 2, 'mainlineView 的赋值恰好两处:onMainline 里存帧 + 逐帧里非 live 清成 null(声明那一行带类型标注,不在此列)');
  ok(main.includes('onMainline: (view) => { mainlineView = view; },'), '收帧回调不变(311 钉着)');
  /* 296 / 305 摘 `const alchemyPanel = createAlchemyPanel({` → `if (coarsePointer) bountyPanel.mount(root);`;307 摘 `const touchActions = createTouchActions({` → `handle.setBountyFactsSource(`。 */
  const seg = main.slice(main.indexOf('const alchemyPanel = createAlchemyPanel({'), main.indexOf('if (coarsePointer) bountyPanel.mount(root);'));
  ok(seg.length > 500 && !/mainline/i.test(seg), `296 / 305 摘取段(${seg.length} 字符)里没有主线接线(清视图那一句含 mainlineView,落进来会被抓)`);
  const seg307 = main.slice(main.indexOf('const touchActions = createTouchActions({'), main.indexOf('handle.setBountyFactsSource('));
  ok(seg307.length > 500 && !/mainline/i.test(seg307), `307 摘取段(${seg307.length} 字符)里没有主线接线`);
  eq(count(main, 'onOpened:'), 2, 'onOpened: 仍恰好 2 处(296 / 305 钉着)');
  eq(count(main, 'toastActionOf('), 1, '去注释后 toastActionOf( 仍恰好 1 处(249 / 271 / 312 钉着)');
  ok(!/from '\.\.\/server|from '\.\/server|server\/src/.test(main), 'main.ts 不 import 服务端');
  const imports = [...main.matchAll(/^import .*mainline.*$/gm)].map((m) => m[0]);
  eq(imports.length, 3, 'main.ts 里与主线相关的 import 仍是 311 引入的那三行(没有新增 import 边)');
});

report('WS-FND-315');

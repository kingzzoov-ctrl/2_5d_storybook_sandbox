/**
 * WS-FND-312 · 触屏合成面板状态行不被悬赏板轮询回执盖掉(G31)。
 *
 * 现象(取证车道在真浏览器读到,自报):合成面板底部状态行显示 `悬赏板 ✓ (op=LIST n=1 …)`,
 * 而悬赏面板一次也没打开过。
 * 成因:`main.ts` 把原始 `actionEntry.status` 作为 `createTouchActions` 的 `status` 端口
 * (WS-FND-216 用正则钉着那一行,不许改),`touch_actions.ts#paintStatus` 在没有本地理由 `note` 时原样显示它;
 * 悬赏板每 20 秒轮询一次 `LIST`,回执一到 `ActionEntry.statusText` 就被改写,刚才的「合成 ✓」被盖成悬赏板键值串。
 * WS-FND-271 的让位过滤 `toastActionOf` 只在飘字那一处调用,合成面板这条路没经过它。
 *
 * 修法:过滤放在 `touch_actions.ts`(`paintStatus` 读 `ports.status()` 之后),判定函数 `panelStatusOf` 放在
 * `net/action_entry.ts`(纯函数,与 `toastActionOf` 同文件、同一张 `LABELS`)。悬赏板状态串到达时,面板保持
 * 「上一条非悬赏的状态」;从没有过非悬赏状态时显示 `ENTRY_IDLE_STATUS`(`动作入口:待命`,即入口的初始文案)。
 * `main.ts` 与 `toastActionOf` 一字不动。
 *
 * 夹具:真 `ActionEntry`(状态串由真的 `onActionResult` / `bountyBoard` / `craft` 产生,不手写)
 * + 真 `createTouchActions` + 与 WS-FND-216 同形的最小假 DOM。**没有真浏览器画面。**
 *
 * 判据:
 *  FND312-1  主症复现:合成 ✓ 之后来一条悬赏板 LIST ✓ ⇒ 面板状态行仍是合成回执;
 *  FND312-2  悬赏板各种状态串(已发 / ✓ / ✗ BOUNTY_TOO_FAR / 未连接 / 入参被拒的原始动作名)都不出现在面板;
 *  FND312-3  合成 ✗ 照常显示;合成之外的动作串(炼金 / 睡觉 / 采集 / 放置…)在面板里与入口状态逐字相同;
 *  FND312-4  悬赏串之后又来新的合成回执 ⇒ 面板更新为新的;已发 → 悬赏回执 → 合成回执 的穿插顺序也对;
 *  FND312-5  `note`(本地理由)优先于 status 的既有行为不变,悬赏串到达也不抢它;
 *  FND312-6  源码钉:toastActionOf 行为原样、main.ts 里 `toastActionOf(` 恰好一处、216 的正则仍成立、main.ts 不碰面板过滤;
 *  FND312-7  面板关闭 / 重开后状态行不残留悬赏串(关着期间到达的悬赏回执也不行);
 *  FND312-8  从没有过非悬赏状态时,悬赏串到达 ⇒ 面板显示入口初始待命文案,不是空白也不是悬赏串。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-312-craft-status-bounty-yield.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createTouchActions } from '../client/src/ui/touch_actions.ts';
import { ActionEntry, toastActionOf } from '../client/src/net/action_entry.ts';
import type { HaveDetail } from '../client/src/net/have_ledger.ts';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ───────────── 与 WS-FND-216 同形的最小假 DOM(只认 [data-craft-id]) ───────────── */

interface FakeEv {
  target: FakeEl;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
type FakeHandler = (ev: FakeEv) => void;
interface FakeDoc { createElement(tag: string): FakeEl }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  scrollTop = 0;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private handlers = new Map<string, FakeHandler[]>();
  readonly ownerDocument: FakeDoc;
  constructor(ownerDocument: FakeDoc) { this.ownerDocument = ownerDocument; }
  /* 与真 DOM 一致:写 textContent 会清空子节点。 */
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
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  remove(): void { this.parent = null; }
  closest(sel: string): FakeEl | null {
    if (sel !== '[data-craft-id]') throw new Error(`假 DOM 只认 [data-craft-id],收到 ${sel}`);
    for (let e: FakeEl | null = this; e !== null; e = e.parent) if (e.dataset['craftId'] !== undefined) return e;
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
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}

/* ───────────── 夹具:真 ActionEntry + 真 createTouchActions ───────────── */

/** 背包:101×1 + 112×1 ⇒ 151 可合成、155 缺料(与 216 同账)。 */
const HAVE: HaveDetail = { 101: 1, 112: 1 };
const IDLE = '动作入口:待命';
const BOUNTY_LEAK = /悬赏板|BOUNTY_/;

function makeRig(opts: { canSend?: boolean } = {}) {
  const doc: FakeDoc = { createElement: () => new FakeEl(doc) };
  const root = new FakeEl(doc);
  const s = { canSend: opts.canSend ?? true, sent: [] as Array<Record<string, unknown>> };
  const entry = new ActionEntry({
    sendAction: (i) => { s.sent.push(i); return true; },
    canSend: () => s.canSend,
  });
  const ui = createTouchActions({
    have: () => HAVE,
    craft: (input) => entry.craft(input),
    status: () => entry.status,
    placeView: () => ({ connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 }),
    sendAction: () => true,
    say: () => undefined,
  });
  ui.mount(root as unknown as HTMLElement);
  const action = (a: string): FakeEl => must(find(root, (e) => e.dataset['touchAction'] === a), `[data-touch-action=${a}]`);
  const panel = must(find(root, (e) => e.id === 'touch_craft_panel'), '#touch_craft_panel');
  const list = must(panel.children[1], '面板列表');
  const status = must(panel.children[2], '面板状态行');
  const rig = {
    root, ui, entry, s, panel, list, status,
    /** 展开 / 收起合成面板(与手指点「合成」钮同一条 pointerdown)。 */
    toggle(): void { action('craft').fire('pointerdown'); rig.ui.update(); },
    /** 点 ✕。 */
    closeBtn(): void { action('craft-close').fire('pointerdown'); rig.ui.update(); },
    /** 点配方行(手指落在标题字上)。 */
    clickRow(itemId: number): void {
      const row = must(find(root, (e) => e.dataset['craftId'] === String(itemId)), `行 ${itemId}`);
      list.fire('click', must(row.children[0], `行 ${itemId} 的标题`));
    },
    /** 一条服务端回执到达(真 `onActionResult`),随后跑一个 HUD 帧。 */
    receipt(action: string, ok: boolean, reason?: string, effect?: Record<string, unknown>): string {
      const r: { action: string; ok: boolean; kind: string; reason?: string; effect?: Record<string, unknown> } = {
        action, ok, kind: ok ? 'OK' : 'INVALID',
      };
      if (reason !== undefined) r.reason = reason;
      if (effect !== undefined) r.effect = effect;
      const text = entry.onActionResult(r);
      ui.update();
      return text;
    },
    bountyListReceipt(): string { return rig.receipt('BOUNTY_BOARD', true, undefined, { op: 'LIST', n: 1 }); },
  };
  return rig;
}
type Rig = ReturnType<typeof makeRig>;

/** 开面板、跑一帧(让配方行出来)。 */
function openedRig(opts: { canSend?: boolean } = {}): Rig {
  const r = makeRig(opts);
  r.toggle();
  return r;
}

const CRAFT_OK = '合成 ✓ (itemId=151 produced=2)';
const craftOk = (r: Rig): string => r.receipt('CRAFT', true, undefined, { itemId: 151, produced: 2 });

test('FND312-1 主症复现:点一行合成 → 合成 ✓ 回执 → 悬赏板 LIST ✓ 回执 ⇒ 面板状态行仍是合成回执', () => {
  const r = openedRig();
  r.clickRow(151);
  eq(r.s.sent.length, 1, '前提:点可合成行发了一条 CRAFT');
  eq(craftOk(r), CRAFT_OK, '前提:真 describeEntryReceipt 给出的合成回执');
  eq(r.status.textContent, CRAFT_OK, '合成回执到达 ⇒ 面板显示合成回执');
  const bounty = r.bountyListReceipt();
  ok(bounty.startsWith('悬赏板 ✓ (op=LIST n=1'), `前提:入口状态此刻确实被改写成悬赏串(夹具不是空转):${bounty}`);
  eq(r.entry.status, bounty, '前提:ActionEntry.status 现在就是悬赏串(这正是 main.ts 交给面板的端口值)');
  eq(r.status.textContent, CRAFT_OK, '★ 悬赏回执到达后面板状态行仍是合成回执');
  ok(!BOUNTY_LEAK.test(r.status.textContent), `面板上不许出现悬赏串:${r.status.textContent}`);
});

test('FND312-2 悬赏板的各种状态串(已发 / ✓ / ✗ 失败码 / 未连接 / 入参被拒的原始动作名)都不出现在面板', () => {
  const r = openedRig();
  r.clickRow(151);
  craftOk(r);
  const seen: string[] = [];
  const check = (what: string): void => {
    seen.push(r.entry.status);
    r.ui.update();
    eq(r.status.textContent, CRAFT_OK, `${what}:面板仍是合成回执(入口此刻是「${r.entry.status}」)`);
    ok(!BOUNTY_LEAK.test(r.status.textContent), `${what}:面板泄漏悬赏串:${r.status.textContent}`);
  };
  r.entry.bountyBoard({ op: 'LIST' });
  check('LIST 已发');
  r.receipt('BOUNTY_BOARD', true, undefined, { op: 'LIST', n: 1 });
  check('LIST ✓');
  r.receipt('BOUNTY_BOARD', false, 'BOUNTY_TOO_FAR');
  check('✗ BOUNTY_TOO_FAR');
  r.entry.onActionResult({ action: 'BOUNTY_BOARD', ok: false, kind: 'NOT_IMPLEMENTED' });
  check('✗ 服务端还没有执行层');
  r.entry.onActionResult({ action: 'BOUNTY_BOARD', ok: false, kind: 'PERMISSION' });
  check('✗ 没权限');
  r.s.canSend = false;
  r.entry.bountyBoard({ op: 'LIST' });
  check('未连接');
  r.s.canSend = true;
  r.entry.bountyBoard({ op: 'ACCEPT' });
  check('入参被拒(原始动作名 BOUNTY_BOARD 开头)');
  ok(seen.some((t) => t.startsWith('BOUNTY_BOARD ')), `前提:入参被拒这一档确实以原始动作名开头:${seen.join(' | ')}`);
  ok(seen.some((t) => t.includes('BOUNTY_TOO_FAR')), '前提:失败码串确实出现过');
  eq(seen.length, 7, '七档悬赏串都走过');
});

test('FND312-3 合成 ✗ 照常显示;合成之外的动作串在面板里与入口状态逐字相同', () => {
  const r = openedRig();
  const fail = r.receipt('CRAFT', false, '材料不足:黄铜矿石×2');
  eq(fail, '合成 ✗ 材料不足:黄铜矿石×2', '前提:真回执文案');
  eq(r.status.textContent, fail, '合成 ✗ 原样显示');
  const others: Array<[string, boolean, string | undefined, Record<string, unknown> | undefined]> = [
    ['USE_ALCHEMY_FURNACE', true, undefined, { phase: 'brewing', route: 'discovering', jobId: 'j1', itemName: null }],
    ['USE_ALCHEMY_FURNACE', false, '炉子里没有材料', undefined],
    ['SLEEP', false, '只有站在卧室里才能睡觉', undefined],
    ['GATHER', true, undefined, { itemId: 101, n: 1 }],
    ['PLACE_BLOCK', false, '格 (3,4) 已被占用', undefined],
    ['OPEN_CHEST', true, undefined, undefined],
    ['NPC_TALK', true, undefined, { line: '你好,旅人' }],
    ['SOME_UNLISTED_ACTION', false, 'x', undefined],
  ];
  for (const [action, good, reason, effect] of others) {
    const text = r.receipt(action, good, reason, effect);
    eq(r.status.textContent, text, `${action} ${good ? '✓' : '✗'}:面板与入口状态逐字相同`);
  }
  eq(r.status.textContent, 'SOME_UNLISTED_ACTION ✗ x', '没有显示名的动作也原样(只拦悬赏)');
  r.entry.craft({ itemId: 151, have: { ...HAVE } });
  r.ui.update();
  eq(r.status.textContent, r.entry.status, '合成「已发」串原样');
  ok(r.status.textContent.startsWith('合成 → 已发'), `前提:确实是已发串:${r.status.textContent}`);
});

test('FND312-4 悬赏串之后又来新的合成回执 ⇒ 面板更新为新的(已发 → 悬赏回执 → 合成回执的穿插也对)', () => {
  const r = openedRig();
  r.clickRow(151);
  craftOk(r);
  r.bountyListReceipt();
  eq(r.status.textContent, CRAFT_OK, '悬赏回执盖不掉');
  const fail = r.receipt('CRAFT', false, '材料不足:黄铜矿石×2');
  eq(r.status.textContent, fail, '★ 悬赏串之后的新合成 ✗ ⇒ 面板更新');
  r.receipt('BOUNTY_BOARD', false, 'BOUNTY_TOO_FAR');
  eq(r.status.textContent, fail, '悬赏失败码又来 ⇒ 仍是新的合成 ✗');
  craftOk(r);
  eq(r.status.textContent, CRAFT_OK, '再来合成 ✓ ⇒ 更新回 ✓');
  /* 穿插:合成「已发」→ 悬赏回执(合成回执还没到)→ 合成回执 */
  r.clickRow(151);
  const sent = r.entry.status;
  ok(sent.startsWith('合成 → 已发'), `前提:点行后入口是已发串:${sent}`);
  eq(r.status.textContent, sent, '点行后面板显示已发串');
  r.bountyListReceipt();
  eq(r.status.textContent, sent, '合成回执还没到时悬赏回执来了 ⇒ 面板停在合成「已发」,不被悬赏盖');
  craftOk(r);
  eq(r.status.textContent, CRAFT_OK, '合成回执到了 ⇒ 更新');
});

test('FND312-5 `note`(本地理由)优先于 status 的既有行为不变;悬赏串到达也不抢它;清 note 后是上一条非悬赏状态', () => {
  const r = openedRig();
  craftOk(r);
  r.clickRow(155);
  ok(r.status.textContent.includes('黄铜矿石'), `前提:点灰行 ⇒ 状态行给理由:${r.status.textContent}`);
  eq(r.s.sent.length, 0, '灰行不发报文');
  const note = r.status.textContent;
  r.receipt('GATHER', true, undefined, { itemId: 101, n: 1 });
  eq(r.status.textContent, note, 'note 优先:非悬赏回执到达也盖不掉 note(既有行为)');
  r.bountyListReceipt();
  eq(r.status.textContent, note, 'note 优先:悬赏回执到达也盖不掉 note');
  r.clickRow(151);
  eq(r.status.textContent, r.entry.status, '点可合成行 ⇒ note 清掉,回到入口状态');
  ok(r.status.textContent.startsWith('合成 → 已发'), `前提:是已发串:${r.status.textContent}`);
  /* note 清掉的那一刻入口恰是悬赏串:不得露出来,显示上一条非悬赏状态 */
  craftOk(r);
  r.clickRow(155);
  r.bountyListReceipt();
  r.closeBtn();
  r.toggle();
  eq(r.status.textContent, CRAFT_OK, 'note 被开合清掉、入口此刻是悬赏串 ⇒ 显示上一条非悬赏状态,不是悬赏串');
});

test('FND312-6 源码钉:toastActionOf 原样、main.ts 里 toastActionOf( 恰好一处、216 的正则仍成立', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  /* 去注释后再数:与 WS-FND-271 的 strip 同一口径。main.ts 里的注释可以合法地写出 `toastActionOf(…)` 字样(g27hud 的主线行注释就写了),
     只有真调用才算「一处」。 */
  const strip = (s: string): string =>
    s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  const main = strip(readFileSync(resolve(here, '../client/src/main.ts'), 'utf8'));
  const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
  eq(count(main, 'toastActionOf('), 1, 'main.ts 里 toastActionOf( 恰好 1 处(去注释后,249 / 271 钉着)');
  ok(/status:\s*\(\) => actionEntry\.status\b/.test(main), '216 钉的正则仍成立:main.ts 仍把原始 actionEntry.status 交给面板(过滤不在装配根)');
  eq(count(main, 'panelStatusOf'), 0, 'main.ts 不碰面板过滤(过滤只在 touch_actions.ts)');
  /* toastActionOf 行为原样(249 / 271 的核心断言的最小子集,这里再钉一次防本轮误改) */
  const bountyStrs = ['悬赏板 → 已发 (op=LIST)', '悬赏板 ✓ (op=LIST n=1)', '悬赏板 ✗ BOUNTY_TOO_FAR'];
  for (const s of bountyStrs) {
    eq(toastActionOf(s, true), '', `触屏:「${s}」让位`);
    eq(toastActionOf(s, false), '', `桌面:「${s}」让位`);
  }
  const alch = '炼金台 ✓ (phase=brewing)';
  eq(toastActionOf(alch, true), '', '炼金台 ✓ 触屏让位');
  eq(toastActionOf(alch, false), alch, '炼金台 ✓ 桌面照旧');
  eq(toastActionOf('合成 ✓ (itemId=151 produced=2)', true), '合成 ✓ (itemId=151 produced=2)', '合成串触屏一字不变');
  eq(toastActionOf('BOUNTY_BOARD 需要 op(LIST / ACCEPT / TURN_IN)', true), 'BOUNTY_BOARD 需要 op(LIST / ACCEPT / TURN_IN)',
    'toastActionOf 对原始动作名开头的悬赏串不让位(既有行为,本轮不改;记在「发现但没动」)');
});

test('FND312-7 面板关闭 / 重开后状态行不残留悬赏串(关着期间到达的悬赏回执也不行)', () => {
  const r = openedRig();
  r.clickRow(151);
  craftOk(r);
  r.bountyListReceipt();
  r.closeBtn();
  r.toggle();
  eq(r.status.textContent, CRAFT_OK, '开着时悬赏回执到 → ✕ 关 → 重开:仍是合成回执');
  r.closeBtn();
  r.bountyListReceipt();
  r.receipt('BOUNTY_BOARD', false, 'BOUNTY_TOO_FAR');
  r.toggle();
  eq(r.status.textContent, CRAFT_OK, '关着期间悬赏回执到 → 重开:仍是合成回执');
  r.closeBtn();
  const fail = r.receipt('CRAFT', false, '材料不足:黄铜矿石×2');
  r.bountyListReceipt();
  r.toggle();
  eq(r.status.textContent, fail, '关着期间先来合成 ✗、再来悬赏回执 → 重开:显示关着时到的合成 ✗(关着也在记)');
  r.toggle();
  r.toggle();
  eq(r.status.textContent, fail, '再开合一轮,仍不残留悬赏串');
  ok(!BOUNTY_LEAK.test(r.status.textContent), '没有任何一次开合露出悬赏串');
});

test('FND312-8 从没有过非悬赏状态时悬赏串到达 ⇒ 面板显示入口初始待命文案(不是空白也不是悬赏串)', () => {
  const r = makeRig();
  eq(r.entry.status, IDLE, '前提:入口初始文案');
  r.bountyListReceipt();
  ok(r.entry.status.startsWith('悬赏板'), '前提:入口此刻是悬赏串');
  r.toggle();
  eq(r.status.textContent, IDLE, '首次打开时入口已是悬赏串 ⇒ 显示待命文案');
  r.receipt('BOUNTY_BOARD', false, 'BOUNTY_TOO_FAR');
  eq(r.status.textContent, IDLE, '开着时再来悬赏失败码 ⇒ 仍是待命文案');
  const r2 = openedRig();
  eq(r2.status.textContent, IDLE, '没有任何回执时就是待命文案(与修前逐字相同)');
  r2.bountyListReceipt();
  eq(r2.status.textContent, IDLE, '开着面板、从未合成过,悬赏回执来 ⇒ 待命文案');
});

report('WS-FND-312');

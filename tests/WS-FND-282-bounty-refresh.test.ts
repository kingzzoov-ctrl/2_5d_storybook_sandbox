/**
 * WS-FND-282 · 悬赏面板「回执刷新不换节点」(行对账,不再整表重建)。
 *
 * 真浏览器取证员读数:面板打开后「接取」按钮在 3.0 / 4.1 秒时是同一个节点,6.1 秒起已被替换;
 * 列表回执(约每 20 秒一次)到达 4.48 / 24.57 / 44.58 秒,整表重建批次与之逐一对应。
 * 原因是 `render` 每次都 `els.list.textContent = ''` 再整表重建:手指按下到抬起之间恰好遇到回执,按钮就被换成新节点。
 *
 * 守的是「回执刷新时,没变的行屏幕上还是原来的节点;变了的行才换;换了的按钮点下去发的是新的动作」:
 *  1 同一批行内容连续两次 `setRows`(模拟 20 秒轮询回执)⇒ 行节点、按钮、信息列都是同一个对象;
 *  2 内容不变的回执 ⇒ 列表容器上没有任何摘 / 插 / 清空操作(位置对的行一动不动);
 *  3 只有一行内容变 ⇒ 只有那一行的节点被换,其余行(含按钮)是原对象,被换掉的旧行已摘下;
 *  4 行数增减 / 中间插入 / 换序 ⇒ 其余行节点不动,新行落在该在的位置,摘掉的行不残留;
 *  5 按钮动作类型 / questId / 锁 / 材料够不够变了 ⇒ 按钮重建,点击发出的是新动作、新 questId(不留过期闭包);
 *  6 只有「剩余时间」与「发布者方位」变 ⇒ 同一节点改字,不重建;
 *  7 空表 ↔ 有行切换;空表时 1 Hz 定时器无行可刷;
 *  8 定时器刷新的发布者节点与屏幕上真有的节点一致(复用 / 移除 / 新增 / 换发布者后都对得上);
 *  9 dispose 后无残留:定时器清掉、面板摘掉、重挂后是全新节点(不带旧树的节点);
 * 10 同签名的多行(服务端重复发同一张)⇒ 一对一认领,一个旧节点不会被认领两次;
 * 11 手指按住「接取」期间回执到达:按住的那个按钮仍连在屏幕上,抬起时 click 发出 ACCEPT;按钮只监听 click;
 * 12 源码钉:面板不再对列表容器 `textContent = ''` 清空整列。
 *
 * ⚠️ 假 DOM 按真 DOM 的语义写:`append` / `insertBefore` 会把已有子节点移走再放(不会复制一份),`textContent` 赋值会摘掉子节点;
 *    并在每个节点上记录「被摘 / 被插 / 被清空」的操作流水(`ops`),判据靠它量「位置对的行有没有被动过」。
 *    268 / 272 的假 DOM 没有 `insertBefore`,所以本文件自带一份(判据要量「移动」,不能用只会追加的假货)。
 * ⚠️ 期望值不从被测实现取:行数、文案、剩余分钟数都是本文件里的字面量。
 * ⚠️ 诚实边界:假 DOM 没有命中检测,量的是「节点有没有被换 / 连没连在屏幕上 / 点下去发了什么」;
 *    量不到真浏览器里手指按住期间遇到重建的实际表现(那由真浏览器取证车道做)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-282-bounty-refresh.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createBountyPanel, type BountyPanel, type BountyPanelPorts } from '../client/src/ui/bounty_panel.ts';
import type { BountyRowView } from '../client/src/stage/bounty_marks.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────── 假 DOM:按真 DOM 的移动 / 摘除语义写,并记操作流水 ───────────── */
interface Ev { stopPropagation(): void; preventDefault(): void }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  /** 本节点作为「父」时,子节点被摘('remove')/ 被放进来('add')/ 被整体清空('clear')的流水。 */
  ops: string[] = [];
  private text = '';
  private handlers = new Map<string, Array<(ev: Ev) => void>>();
  get textContent(): string { return this.text; }
  /** 真 DOM:给 textContent 赋值会把所有子节点摘掉(它们从此没有父节点)。 */
  set textContent(v: string) {
    if (this.children.length > 0) this.ops.push('clear');
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.text = v;
  }
  private detach(): void {
    if (this.parent !== null) {
      this.parent.ops.push('remove');
      this.parent.children = this.parent.children.filter((c) => c !== this);
    }
    this.parent = null;
  }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  /** 真 DOM:已有父节点的节点会先从原位置摘下再追加(移动,不是复制)。 */
  appendChild(c: FakeEl): FakeEl {
    c.detach();
    c.parent = this;
    this.children.push(c);
    this.ops.push('add');
    return c;
  }
  insertBefore(c: FakeEl, ref: FakeEl | null): FakeEl {
    /* DOM 规范:参照节点就是它自己时,参照改成它的下一个兄弟,然后照常「摘下再放入」(不是什么都不做):
       所以「位置本来就对的行又被 insertBefore 了一遍」在真浏览器里同样会打断按压,假 DOM 必须如实记成 remove + add。 */
    if (ref === c) {
      const i = this.children.indexOf(c);
      if (i < 0) throw new Error('insertBefore:节点不是本节点的子节点,无法取下一个兄弟作参照');
      ref = this.children[i + 1] ?? null;
    }
    c.detach();
    const at = ref === null ? this.children.length : this.children.indexOf(ref);
    if (at < 0) throw new Error('insertBefore:参照节点不是本节点的子节点');
    this.children.splice(at, 0, c);
    c.parent = this;
    this.ops.push('add');
    return c;
  }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } {
    return { left: 0, top: 0, right: 0, bottom: 0 };
  }
  remove(): void { this.detach(); }
  /** 触发处理函数,返回挂了几个(0 = 点了没反应)。 */
  fire(type: string): number {
    const hs = this.handlers.get(type) ?? [];
    for (const h of hs) h({ stopPropagation: () => undefined, preventDefault: () => undefined });
    return hs.length;
  }
  handlerTypes(): string[] { return [...this.handlers.keys()]; }
  allText(): string { return [this.text, ...this.children.map((c) => c.allText())].join('|'); }
  findAll(pred: (e: FakeEl) => boolean): FakeEl[] {
    const out: FakeEl[] = pred(this) ? [this] : [];
    for (const c of this.children) out.push(...c.findAll(pred));
    return out;
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null { return this.findAll(pred)[0] ?? null; }
}

function withDoc<T>(fn: () => T): T {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FakeEl() };
  try { return fn(); } finally { g.document = saved; }
}

function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}
const byId = (root: FakeEl, id: string): FakeEl => must(root.find((e) => e.id === id), `#${id}`);
const kid = (e: FakeEl, i: number): FakeEl => must(e.children[i], `第 ${i + 1} 个子节点`);
/** 列表容器:面板卡片的子节点依次是「状态行 / 列表 / 关钮」。 */
const listOf = (root: FakeEl): FakeEl => kid(byId(root, 'bounty_panel'), 1);
const statusOf = (root: FakeEl): string => kid(byId(root, 'bounty_panel'), 0).textContent;
/** 一行 = 「信息列 / 按钮」两个子节点。 */
const btnOf = (box: FakeEl): FakeEl => kid(box, 1);
/** 信息列四个子节点依次是「标题 / 发布者 / 品阶·剩余时间 / 提示」。 */
const issuerNode = (box: FakeEl): FakeEl => kid(kid(box, 0), 1);
const connected = (e: FakeEl, root: FakeEl): boolean => {
  for (let n: FakeEl | null = e; n !== null; n = n.parent) if (n === root) return true;
  return false;
};

const LOG = 101;
const SMITH = 'npc_smith';
const BAKER = 'npc_baker';
const row = (over: Partial<BountyRowView> = {}): BountyRowView => ({
  questId: 'dyn_r1_00000001', npcId: SMITH, category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 2, minLevel: 1,
  leftMs: 600_000, locked: false, why: '', mine: false, itemId: LOG, need: 5, ...over,
});
const ids = (...xs: string[]): BountyRowView[] => xs.map((id) => row({ questId: id }));
const nameOf = (id: number): string | undefined => (id === LOG ? '暖松原木' : undefined);
const ports = (over: Partial<BountyPanelPorts> = {}): BountyPanelPorts => ({
  list: () => true, accept: () => true, turnIn: () => true, nameOf, have: () => 0, say: () => undefined,
  issuerOf: () => ({ name: '某位居民', hint: '' }),
  /* 默认注入空转的定时器端口:打开面板会起 1 Hz 定时器,用真 `setInterval` 而用例又没卸载,node 进程会挂住不退出。 */
  setTicker: () => 0, clearTicker: () => undefined, ...over,
});
function mounted(over: Partial<BountyPanelPorts> = {}): { panel: BountyPanel; root: FakeEl } {
  const root = new FakeEl();
  const panel = createBountyPanel(ports(over));
  panel.mount(root as unknown as HTMLElement);
  return { panel, root };
}
const openPanel = (root: FakeEl): void => { byId(root, 'bounty_entry').fire('pointerdown'); };

/** 与 272 同一写法的假定时器:`tick()` 相当于过了 1 秒。 */
function fakeTicker() {
  let next = 1;
  const live = new Map<number, () => void>();
  return {
    live,
    tick(): void { for (const fn of [...live.values()]) fn(); },
    setTicker: (fn: () => void, _ms: number): unknown => { const h = next; next += 1; live.set(h, fn); return h; },
    clearTicker: (h: unknown): void => { live.delete(h as number); },
  };
}

test('FND282-1 同一批行内容连续两次 setRows(模拟 20 秒轮询回执):行节点、「接取」按钮、信息列都是同一个对象', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    openPanel(root);
    const batch = (): BountyRowView[] => [row({ questId: 'q1' }), row({ questId: 'q2', need: 2 })];
    panel.setRows(batch());
    const list = listOf(root);
    const boxes = [...list.children];
    const btns = boxes.map(btnOf);
    const infos = boxes.map((b) => must(b.children[0], '信息列'));
    eq(boxes.length, 2, '前提:画出 2 行');
    eq(btns.map((b) => b.textContent), ['接取', '接取'], '前提:两行都是「接取」');
    panel.setRows(batch());
    eq(list.children.length, 2, '回执刷新后仍是 2 行');
    ok(list.children[0] === boxes[0] && list.children[1] === boxes[1], '行节点没被换:手指按着「接取」时回执到了,按钮不能被换成新节点');
    ok(btnOf(kid(list, 0)) === btns[0] && btnOf(kid(list, 1)) === btns[1], '「接取」按钮是同一个对象');
    ok(kid(kid(list, 0), 0) === infos[0] && kid(kid(list, 1), 0) === infos[1], '信息列也是同一个对象');
  });
});

test('FND282-2 内容不变的回执:列表容器上没有任何摘 / 插 / 清空操作(位置对的行一动不动)', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    openPanel(root);
    const batch = (): BountyRowView[] => ids('q1', 'q2', 'q3');
    panel.setRows(batch());
    const list = listOf(root);
    eq(list.ops, ['add', 'add', 'add'], '前提:首次画出 3 行只有 3 次放入');
    const before = list.ops.length;
    panel.setRows(batch());
    panel.setRows(batch());
    eq(list.ops.slice(before), [], '连着两次内容不变的回执:没有任何摘 / 插 / 清空(真浏览器里「摘下再放回」同样会打断正在进行的按压)');
    eq(list.children.length, 3);
  });
});

test('FND282-3 只有一行内容变:只有那一行的节点被换,其余行(含按钮)是原对象,被换掉的旧行已摘下', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    openPanel(root);
    const mk = (needB: number): BountyRowView[] => [row({ questId: 'q1' }), row({ questId: 'q2', need: needB }), row({ questId: 'q3', need: 3 })];
    panel.setRows(mk(2));
    const list = listOf(root);
    const boxes = [...list.children];
    const btns = boxes.map(btnOf);
    eq(boxes.length, 3, '前提:3 行');
    panel.setRows(mk(7));
    eq(list.children.length, 3, '换掉一行后仍是 3 行(旧行不残留)');
    ok(kid(list, 0) === boxes[0] && kid(list, 2) === boxes[2], '没变的第 1、3 行是原节点');
    ok(btnOf(kid(list, 0)) === btns[0] && btnOf(kid(list, 2)) === btns[2], '没变的两行的按钮也是原对象');
    ok(kid(list, 1) !== boxes[1], '变了的第 2 行换成新节点');
    eq(boxes[1]!.parent, null, '被换掉的旧第 2 行已从列表摘下');
    ok(kid(list, 1).allText().includes('交付 暖松原木 ×7'), '新第 2 行画的是新内容');
    ok(!list.allText().includes('交付 暖松原木 ×2'), '旧内容不再出现在屏幕上');
  });
});

test('FND282-4 行数增减 / 中间插入 / 换序:其余行节点不动,新行落在该在的位置,摘掉的行不残留', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    openPanel(root);
    const list = listOf(root);
    panel.setRows(ids('q1', 'q2'));
    const b1 = kid(list, 0);
    const b2 = kid(list, 1);

    /* 末尾新增 2 行:原两行不动,只多 2 次放入 */
    let mark = list.ops.length;
    panel.setRows(ids('q1', 'q2', 'q3', 'q4'));
    eq(list.children.length, 4, '末尾新增后共 4 行');
    ok(kid(list, 0) === b1 && kid(list, 1) === b2, '原有两行是原节点');
    const b3 = kid(list, 2);
    const b4 = kid(list, 3);
    eq(list.ops.slice(mark), ['add', 'add'], '只新增了 2 个节点,没有摘、没有重排');

    /* 从中间移除一行:其余行不动,只多 1 次摘除 */
    mark = list.ops.length;
    panel.setRows(ids('q1', 'q3', 'q4'));
    eq(list.children.length, 3, '移除一行后共 3 行');
    ok(kid(list, 0) === b1 && kid(list, 1) === b3 && kid(list, 2) === b4, '其余行节点不动、顺序对');
    eq(b2.parent, null, '被移除的行已摘下,不残留在列表里');
    eq(list.ops.slice(mark), ['remove'], '只摘了 1 个节点');

    /* 在中间插入一行:新行落在第 2 位,其余行不动 */
    mark = list.ops.length;
    panel.setRows(ids('q1', 'qX', 'q3', 'q4'));
    eq(list.children.length, 4, '中间插入后共 4 行');
    const bx = kid(list, 1);
    ok(kid(list, 0) === b1 && kid(list, 2) === b3 && kid(list, 3) === b4, '原有行节点不动');
    ok(bx !== b1 && bx !== b3 && bx !== b4, '第 2 位是新建的节点');
    eq(list.ops.slice(mark), ['add'], '只放入了 1 个新节点');

    /* 换序:同一批对象按新顺序排列,没有谁被换成新节点 */
    panel.setRows(ids('q3', 'q1', 'qX', 'q4'));
    eq(list.children.length, 4);
    ok(kid(list, 0) === b3 && kid(list, 1) === b1 && kid(list, 2) === bx && kid(list, 3) === b4, '换序后仍是原来那批节点,只是顺序变了');

    /* 缩到 1 行 */
    panel.setRows(ids('q4'));
    eq(list.children.length, 1);
    ok(kid(list, 0) === b4, '留下的那一行是原节点');
    ok(b1.parent === null && b3.parent === null && bx.parent === null, '其余三行都已摘下');
  });
});

test('FND282-5 按钮动作类型 / questId / 锁 / 材料够不够变了:按钮重建,点击发出的是新动作与新 questId(不留过期闭包)', () => {
  withDoc(() => {
    let have = 0;
    const calls: string[] = [];
    const { panel, root } = mounted({
      have: () => have,
      accept: (id) => { calls.push(`accept:${id}`); return true; },
      turnIn: (id) => { calls.push(`turnIn:${id}`); return true; },
    });
    openPanel(root);
    const list = listOf(root);

    /* 接取 → 交付(同一张单,接了、材料也凑够了) */
    panel.setRows([row({ questId: 'q1' })]);
    const acceptBtn = btnOf(kid(list, 0));
    eq(acceptBtn.textContent, '接取');
    eq(acceptBtn.fire('click'), 1, '前提:「接取」点了有处理函数');
    eq(calls, ['accept:q1']);
    have = 5;
    panel.setRows([row({ questId: 'q1', mine: true })]);
    const turnInBtn = btnOf(kid(list, 0));
    ok(turnInBtn !== acceptBtn, '动作类型 ACCEPT → TURN_IN:按钮是新节点,不是拿旧按钮改字');
    eq(turnInBtn.textContent, '交付');
    ok(!connected(acceptBtn, root), '旧的「接取」按钮不在屏幕上(不会留下一个还挂着 ACCEPT 闭包的节点)');
    turnInBtn.fire('click');
    eq(calls, ['accept:q1', 'turnIn:q1'], '「交付」点下去发的是 TURN_IN,不是旧闭包里的 ACCEPT');

    /* 交付 ↔ 材料不够(背包数变了):灰着的按钮没有处理函数 */
    have = 3;
    panel.setRows([row({ questId: 'q1', mine: true })]);
    const short = btnOf(kid(list, 0));
    ok(short !== turnInBtn, '材料从够变不够:按钮重建');
    eq(short.textContent, '材料不够');
    eq(short.handlerTypes(), [], '「材料不够」是灰的,不挂任何处理函数');
    ok(!connected(turnInBtn, root), '旧的「交付」按钮不在屏幕上(灰着的行不会还留着一个能发 TURN_IN 的旧按钮)');
    have = 5;
    panel.setRows([row({ questId: 'q1', mine: true })]);
    const again = btnOf(kid(list, 0));
    ok(again !== short, '材料从不够变够:按钮重建');
    eq(again.textContent, '交付');
    again.fire('click');
    eq(calls, ['accept:q1', 'turnIn:q1', 'turnIn:q1'], '重新变回「交付」后点击有效');

    /* 同标题同提示、只有 questId 不同:点击必须发新 questId */
    have = 0;
    panel.setRows([row({ questId: 'qA' })]);
    const btnA = btnOf(kid(list, 0));
    btnA.fire('click');
    panel.setRows([row({ questId: 'qB' })]);
    const btnB = btnOf(kid(list, 0));
    ok(btnB !== btnA, 'questId 变了:按钮是新节点');
    btnB.fire('click');
    eq(calls.slice(-2), ['accept:qA', 'accept:qB'], '第二次点击发的是 qB,不是旧闭包里的 qA');

    /* 接取 ↔ 接不了(锁) */
    panel.setRows([row({ questId: 'qB', locked: true, why: 'LEVEL_TOO_LOW', minLevel: 10 })]);
    const locked = btnOf(kid(list, 0));
    ok(locked !== btnB, '被锁住:按钮重建');
    eq(locked.textContent, '接不了');
    eq(locked.handlerTypes(), [], '「接不了」不挂处理函数');
    ok(!connected(btnB, root), '旧的「接取」按钮不在屏幕上');
    panel.setRows([row({ questId: 'qB' })]);
    const unlocked = btnOf(kid(list, 0));
    ok(unlocked !== locked, '解锁:按钮重建');
    eq(unlocked.handlerTypes(), ['click'], '解锁后的「接取」挂了点击处理');
  });
});

test('FND282-6 只有「剩余时间」与「发布者方位」变:同一节点改字,不重建', () => {
  withDoc(() => {
    let where = '提示甲';
    const { panel, root } = mounted({ issuerOf: () => ({ name: '铁匠老周', hint: where }) });
    openPanel(root);
    const list = listOf(root);
    panel.setRows([row({ questId: 'q1', leftMs: 600_000 })]);
    const box = kid(list, 0);
    const btn = btnOf(box);
    const issuer = issuerNode(box);
    ok(box.allText().includes('约剩 10 分钟'), '前提:600000ms 画成「约剩 10 分钟」');
    ok(issuer.textContent.endsWith('提示甲'), '前提:发布者行带着方位提示');
    const mark = list.ops.length;

    where = '提示乙';
    panel.setRows([row({ questId: 'q1', leftMs: 540_000 })]);
    ok(kid(list, 0) === box && btnOf(kid(list, 0)) === btn, '时间与方位变了,行与按钮仍是原节点');
    ok(box.allText().includes('约剩 9 分钟'), '剩余时间文字更新为「约剩 9 分钟」');
    ok(!box.allText().includes('约剩 10 分钟'), '旧的剩余时间文字不残留');
    ok(issuerNode(box) === issuer && issuer.textContent.endsWith('提示乙'), '发布者方位按此刻重算,仍是原发布者节点');
    eq(list.ops.length, mark, '列表容器上没有任何操作');

    panel.setRows([row({ questId: 'q1', leftMs: 0 })]);
    ok(kid(list, 0) === box, '到期了也只是改字');
    ok(box.allText().includes('已到期'), '到期文案出现');
  });
});

test('FND282-7 空表 ↔ 有行切换:空表有人话、旧行摘净;空表时 1 Hz 定时器无行可刷;回来后画新节点', () => {
  withDoc(() => {
    const ft = fakeTicker();
    let issuerCalls = 0;
    const { panel, root } = mounted({
      setTicker: ft.setTicker, clearTicker: ft.clearTicker,
      issuerOf: () => { issuerCalls += 1; return { name: '铁匠老周', hint: '' }; },
    });
    openPanel(root);
    const list = listOf(root);
    panel.setRows([row({ questId: 'q1' })]);
    const first = kid(list, 0);
    ok(!statusOf(root).includes('板上暂时没有悬赏'), '前提:有行时状态行不说「没有悬赏」');

    panel.setRows([]);
    eq(list.children.length, 0, '空表:列表里一行不剩');
    eq(first.parent, null, '旧行已摘下');
    ok(statusOf(root).includes('板上暂时没有悬赏'), '空表时状态行有一句人话');
    const calls = issuerCalls;
    ft.tick();
    eq(issuerCalls, calls, '空表时 1 Hz 定时器没有任何一行可刷(不去算已摘下的行)');

    panel.setRows([row({ questId: 'q1' })]);
    eq(list.children.length, 1, '有行回来:画出 1 行');
    ok(kid(list, 0) !== first, '回来的是新建的节点,不是复活的旧节点');
    ok(!statusOf(root).includes('板上暂时没有悬赏'), '有行后状态行清掉那句话');
    panel.setRows([]);
    eq(list.children.length, 0, '再次变空');
  });
});

test('FND282-8 定时器刷新的发布者节点 = 屏幕上真有的节点:复用 / 移除 / 新增 / 换发布者之后都对得上', () => {
  withDoc(() => {
    const ft = fakeTicker();
    let tag = '提示甲';
    let asked: string[] = [];
    const NAMES: Record<string, string> = { [SMITH]: '铁匠老周', [BAKER]: '面包师小满' };
    const { panel, root } = mounted({
      setTicker: ft.setTicker, clearTicker: ft.clearTicker,
      issuerOf: (npcId) => { asked.push(npcId); return { name: NAMES[npcId] ?? '某位居民', hint: tag }; },
    });
    openPanel(root);
    const list = listOf(root);
    panel.setRows([row({ questId: 'q1', npcId: SMITH }), row({ questId: 'q2', npcId: BAKER })]);
    const b1 = kid(list, 0);
    const b2 = kid(list, 1);

    tag = '提示乙';
    ft.tick();
    ok(issuerNode(b1).textContent.includes('铁匠老周') && issuerNode(b1).textContent.endsWith('提示乙'), '定时器刷新第 1 行的发布者');
    ok(issuerNode(b2).textContent.includes('面包师小满') && issuerNode(b2).textContent.endsWith('提示乙'), '定时器刷新第 2 行的发布者');

    /* 复用:回执刷新后,定时器刷的是仍在屏幕上的那个(同一个)节点 */
    panel.setRows([row({ questId: 'q1', npcId: SMITH }), row({ questId: 'q2', npcId: BAKER })]);
    ok(kid(list, 0) === b1 && kid(list, 1) === b2, '前提:回执刷新后复用了原行');
    tag = '提示丙';
    ft.tick();
    ok(issuerNode(b1).textContent.endsWith('提示丙'), '复用之后,定时器仍刷新屏幕上的第 1 行');

    /* 移除第 1 行:定时器不再算它,也不碰已摘下的节点 */
    panel.setRows([row({ questId: 'q2', npcId: BAKER })]);
    eq(b1.parent, null, '前提:第 1 行已摘下');
    const stale = issuerNode(b1).textContent;
    tag = '提示丁';
    asked = [];
    ft.tick();
    eq(asked, [BAKER], '定时器只为还在屏幕上的那一行算发布者(不为已摘下的行算)');
    eq(issuerNode(b1).textContent, stale, '已摘下的旧节点文字没被定时器动过');
    ok(issuerNode(b2).textContent.endsWith('提示丁'), '留下的那一行照常刷新');

    /* 新增一行:定时器也刷新它 */
    panel.setRows([row({ questId: 'q2', npcId: BAKER }), row({ questId: 'q3', npcId: SMITH })]);
    const b3 = kid(list, 1);
    tag = '提示戊';
    ft.tick();
    ok(issuerNode(b3).textContent.includes('铁匠老周') && issuerNode(b3).textContent.endsWith('提示戊'), '新增的行被定时器刷新');

    /* 同一张单换了发布者:定时器按新发布者刷 */
    panel.setRows([row({ questId: 'q2', npcId: BAKER }), row({ questId: 'q3', npcId: BAKER })]);
    tag = '提示己';
    ft.tick();
    ok(issuerNode(kid(list, 1)).textContent.includes('面包师小满') && issuerNode(kid(list, 1)).textContent.endsWith('提示己'),
      '换了发布者的行,定时器按新发布者的名字与方位刷新(不留旧发布者 id)');
  });
});

test('FND282-9 dispose 后无残留:定时器清掉、面板摘掉、重挂后是全新节点(不带旧树的节点)', () => {
  withDoc(() => {
    const ft = fakeTicker();
    const { panel, root } = mounted({ setTicker: ft.setTicker, clearTicker: ft.clearTicker });
    openPanel(root);
    panel.setRows(ids('q1', 'q2'));
    const oldBoxes = [...listOf(root).children];
    eq(ft.live.size, 1, '前提:打开着有一个活定时器');
    panel.dispose();
    eq(ft.live.size, 0, '卸载清掉定时器');
    eq(root.findAll((e) => e.id === 'bounty_panel').length, 0, '面板已从根上摘掉');
    panel.setRows(ids('q1'));
    ok(true, '卸载后收到回执不抛');

    const root2 = new FakeEl();
    panel.mount(root2 as unknown as HTMLElement);
    const list2 = listOf(root2);
    eq(list2.children.length, 1, '重挂后按最新一批行重画');
    ok(!oldBoxes.includes(kid(list2, 0)), '重挂后的行是全新节点,不是上一棵已卸载树里的旧节点');
    ok(oldBoxes.every((b) => b.parent === null || !connected(b, root2)), '旧树的行没有混进新树');
  });
});

test('FND282-10 同签名的多行(服务端重复发同一张):一对一认领,一个旧节点不会被认领两次', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    openPanel(root);
    const list = listOf(root);
    const dup = (): BountyRowView[] => [row({ questId: 'qd' }), row({ questId: 'qd' })];
    panel.setRows(dup());
    const boxes = [...list.children];
    eq(boxes.length, 2, '前提:两行');
    ok(boxes[0] !== boxes[1], '前提:两行是两个不同的节点');
    panel.setRows(dup());
    eq(list.children.length, 2, '回执刷新后仍是两行');
    ok(kid(list, 0) === boxes[0] && kid(list, 1) === boxes[1], '两行各认各的旧节点');
    panel.setRows([row({ questId: 'qd' })]);
    eq(list.children.length, 1, '缩成一行');
    ok(kid(list, 0) === boxes[0], '留下的是第一行的旧节点');
    eq(boxes[1]!.parent, null, '多出来的那行已摘下');
  });
});

test('FND282-11 手指按住「接取」期间回执到达:按住的按钮仍连在屏幕上,抬起时 click 发出 ACCEPT;按钮只监听 click', () => {
  withDoc(() => {
    const calls: string[] = [];
    const { panel, root } = mounted({ accept: (id) => { calls.push(`accept:${id}`); return true; } });
    openPanel(root);
    panel.setRows([row({ questId: 'q1', leftMs: 600_000 })]);
    const held = btnOf(kid(listOf(root), 0));
    eq(held.handlerTypes(), ['click'], '「接取」只监听 click(不是 pointerdown / pointerup):按下与抬起必须落在同一个按钮上点击才成立');
    /* 手指按下 → 回执到达(内容只有剩余时间变)→ 手指抬起 */
    panel.setRows([row({ questId: 'q1', leftMs: 580_000 })]);
    ok(btnOf(kid(listOf(root), 0)) === held, '回执之后屏幕上的按钮还是手指按着的那一个');
    ok(connected(held, root), '按住的按钮仍连在屏幕上(没被摘下)');
    held.fire('click');
    eq(calls, ['accept:q1'], '抬起时点击发出 ACCEPT,恰好一次');
  });
});

test('FND282-12 源码钉:面板不再对列表容器 textContent = \'\' 清空整列;render 按签名认领旧行、摘多余、按位插入', () => {
  const raw = src('client/src/ui/bounty_panel.ts');
  const code = strip(raw);
  eq(count(code, 'list.textContent'), 0, '面板里任何地方都不再对列表容器赋 textContent(无条件清空整列 = 回到整表重建)');
  const start = code.indexOf('function render(): void {');
  const end = code.indexOf('function setOpen(', start);
  ok(start >= 0 && end > start, '找得到 render 函数体');
  const body = code.slice(start, end);
  ok(!/\blist\.(?:textContent|innerHTML)\s*=|\.replaceChildren\(|\.innerHTML\s*=/.test(body), 'render 里没有任何清空整列的写法(list.textContent = / innerHTML = / replaceChildren)');
  ok(body.includes('rowSig('), 'render 按行签名对账');
  ok(body.includes('.remove()'), 'render 摘掉多余的旧行');
  ok(body.includes('insertBefore('), 'render 把新行 / 换位的行插到该在的位置');
});

test('FND282-13 只有提示文字变(还差几件 / 门槛 / 锁的原因):行重建,屏幕上是新提示,旧提示不残留', () => {
  withDoc(() => {
    let have = 3;
    const { panel, root } = mounted({ have: () => have });
    openPanel(root);
    const list = listOf(root);

    /* 已接、材料不够:「还差 N 件」随背包数变,标题与按钮字(材料不够)都没变,只有提示变 */
    panel.setRows([row({ questId: 'q1', mine: true, need: 5 })]);
    ok(list.allText().includes('还差 2 件'), '前提:背包 3 / 需要 5 ⇒ 还差 2 件');
    have = 4;
    panel.setRows([row({ questId: 'q1', mine: true, need: 5 })]);
    ok(list.allText().includes('还差 1 件'), '背包 4 ⇒ 屏幕上是「还差 1 件」');
    ok(!list.allText().includes('还差 2 件'), '旧提示「还差 2 件」不残留');

    /* 可接:门槛等级变,标题与按钮字都没变 */
    panel.setRows([row({ questId: 'q2', minLevel: 1 })]);
    ok(list.allText().includes('门槛 Lv.1'), '前提:门槛 Lv.1');
    panel.setRows([row({ questId: 'q2', minLevel: 3 })]);
    ok(list.allText().includes('门槛 Lv.3'), '门槛变 3 ⇒ 屏幕上是「门槛 Lv.3」');
    ok(!list.allText().includes('门槛 Lv.1'), '旧提示「门槛 Lv.1」不残留');

    /* 锁着:原因变,按钮字都是「接不了」 */
    panel.setRows([row({ questId: 'q3', locked: true, why: 'QUEST_EXPIRED' })]);
    ok(list.allText().includes('这张悬赏过期了'), '前提:锁的原因是过期');
    panel.setRows([row({ questId: 'q3', locked: true, why: 'TOO_MANY_ACTIVE' })]);
    ok(list.allText().includes('手上已经有一张悬赏了,先交付它'), '原因变了 ⇒ 屏幕上是新原因');
    ok(!list.allText().includes('这张悬赏过期了'), '旧原因不残留');

    /* 报酬品阶:同一张单品阶变了,标题 / 提示 / 按钮字都没变,只有「报酬品阶:N 阶」那行字变 */
    panel.setRows([row({ questId: 'q4', rewardTier: 2 })]);
    ok(list.allText().includes('报酬品阶:二阶'), '前提:品阶 2 ⇒ 「报酬品阶:二阶」');
    panel.setRows([row({ questId: 'q4', rewardTier: 3 })]);
    ok(list.allText().includes('报酬品阶:三阶'), '品阶变 3 ⇒ 屏幕上是「报酬品阶:三阶」');
    ok(!list.allText().includes('报酬品阶:二阶'), '旧品阶「二阶」不残留');
  });
});

test('FND282-14 签名字段之间不串味:分隔符在 questId 与 npcId 之间挪位,仍是两行不同的内容,点击发新 questId', () => {
  withDoc(() => {
    const calls: string[] = [];
    const { panel, root } = mounted({ accept: (id) => { calls.push(`accept:${id}`); return true; } });
    openPanel(root);
    const list = listOf(root);
    /* 两行的 questId 与 npcId 拼起来都是 `a|b|c`:若签名用分隔符直接拼接,两张不同的单会撞出同一个签名而被当成「没变」复用。 */
    panel.setRows([row({ questId: 'a', npcId: 'b|c' })]);
    const first = btnOf(kid(list, 0));
    panel.setRows([row({ questId: 'a|b', npcId: 'c' })]);
    const second = btnOf(kid(list, 0));
    ok(second !== first, '内容不同的两张单(字段拼起来恰好相同)不能被当成同一行复用');
    second.fire('click');
    eq(calls, ['accept:a|b'], '点击发出的是新 questId「a|b」,不是旧闭包里的「a」');
  });
});

report('WS-FND-282');

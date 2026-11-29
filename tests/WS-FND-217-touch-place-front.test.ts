/**
 * WS-FND-217 · 触屏「放在面前」(阶段 B:纯逻辑判据)。
 *
 * 守的是「手机上不碰键盘也能放东西」:键盘入口是 Q(`net/action_target.ts` 的 `ACTION_KEYS.q`),
 * 触屏此前没有入口 ⇒ 玩家合成出木板也只能干看。触屏按钮必须与 Q 走**同一把尺子**:
 * 目标格同取 `cellInFront`、请求同形(动作名取自 `ACTION_KEYS.q`)—— 两处各算一遍,
 * 迟早出现「按键盘放在 A 格、点按钮放在 B 格」,而两边都不报错。
 *
 * 后半(FND217-7 起)用最小假 DOM 驱动 DOM 壳 `client/src/ui/touch_actions.ts` 的**真实代码**:
 * 放置钮的接线(发什么、不发时说什么、提示条定时消失)纯函数管不到。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-217-touch-place-front.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ACTION_KEYS, cellInFront, facingLabel, type Facing } from '../client/src/net/action_target.ts';
import { createTouchActions } from '../client/src/ui/touch_actions.ts';
import type { HaveDetail } from '../client/src/net/have_ledger.ts';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { placeTap, type PlaceView } from '../client/src/ui/place_tap.ts';

const base: PlaceView = { connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 };

test('FND217-1 目标格 = 面前那格:四个朝向 × 负数 / 小数坐标,与键盘 Q 同一个 cellInFront', () => {
  const facings: Facing[] = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];
  const spots = [{ x: 12.7, y: 8.3 }, { x: -0.4, y: 3.9 }, { x: 0, y: 0 }, { x: 255.99, y: 256.01 }];
  let checked = 0;
  for (const me of spots) {
    for (const facing of facings) {
      const out = placeTap({ ...base, me, facing });
      eq(out.send, true, `(${me.x},${me.y}) 朝 (${facing.dx},${facing.dy}) 应当能发`);
      if (out.send) eq(out.cell, cellInFront(me, facing), `(${me.x},${me.y}) 朝 (${facing.dx},${facing.dy})`);
      checked += 1;
    }
  }
  /* 防空转:循环里的断言都在 if 里,必须确认真的走满了。 */
  eq(checked, 16, '4 个位置 × 4 个朝向都要走到');
});

test('FND217-2 钉死两个具体格子(判据不跟着实现一起漂):脚下(12,8)朝 +x ⇒ (13,8);脚下(-1,3)朝 -y ⇒ (-1,2)', () => {
  const a = placeTap({ ...base, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 } });
  eq(a.send ? a.cell : null, { x: 13, y: 8 }, '12.7 向下取整是 12,不是四舍五入的 13');
  const b = placeTap({ ...base, me: { x: -0.4, y: 3.9 }, facing: { dx: 0, dy: -1 } });
  eq(b.send ? b.cell : null, { x: -1, y: 2 }, '-0.4 向下取整是 -1,不是截断的 0');
});

test('FND217-3 请求与键盘 Q 同形:动作名取自 ACTION_KEYS.q,x/y 是面前格,itemId 是手持物', () => {
  eq(ACTION_KEYS.q.target, 'front', 'Q 必须仍是「面前那格」;它变了,触屏按钮的语义也得跟着改');
  const out = placeTap(base);
  eq(out.send, true, '基线视图应当能发');
  if (out.send) eq(out.request, { action: ACTION_KEYS.q.action, x: 13, y: 8, itemId: 151 }, '请求形状');
  /* 手持物换几件:写死某个 id 的实现会在这里露馅(基线视图恒为 151,别处看不出来)。 */
  for (const held of [151, 302, 201, 1]) {
    const o = placeTap({ ...base, heldItemId: held });
    eq(o.send ? o.request.itemId : null, held, `手持 ${held} ⇒ 请求里就是 ${held}`);
  }
});

test('FND217-4 不发的三种情形:各自有理由、互不相同,且不漏出 undefined / NaN', () => {
  const cases = {
    未联机: placeTap({ ...base, connected: false }),
    没有自己: placeTap({ ...base, me: null }),
    手上没东西: placeTap({ ...base, heldItemId: 0 }),
  };
  const reasons: string[] = [];
  for (const [name, out] of Object.entries(cases)) {
    eq(out.send, false, `${name} 不该发`);
    if (out.send) continue;
    ok(out.reason.length > 0, `${name} 必须有理由(不许静默)`);
    ok(!/undefined|NaN/.test(out.reason), `${name} 的理由里漏出了 undefined/NaN:${out.reason}`);
    reasons.push(out.reason);
  }
  eq(new Set(reasons).size, 3, '三种情形的理由必须互不相同,否则玩家分不清该做什么');
  const held = cases.手上没东西;
  ok(!held.send && held.reason.includes('快捷栏'), '「手上没东西」要告诉玩家去哪儿拿(快捷栏)');
});

test('FND217-5 检查顺序与键盘一致:未联机 > 快照里没有自己 > 手上没东西', () => {
  const notConnected = placeTap({ ...base, connected: false });
  const noMe = placeTap({ ...base, me: null });
  const allBad = placeTap({ connected: false, me: null, facing: { dx: 0, dy: 1 }, heldItemId: 0 });
  eq(!allBad.send && !notConnected.send ? allBad.reason : null, !notConnected.send ? notConnected.reason : '', '全缺时先报未联机');
  const meAndHeldBad = placeTap({ ...base, me: null, heldItemId: 0 });
  eq(!meAndHeldBad.send && !noMe.send ? meAndHeldBad.reason : null, !noMe.send ? noMe.reason : '', '联机了但没有自己时先报没有自己');
});

test('FND217-6 手持物 id 不是正整数(0 / 负数 / NaN / 小数)一律不发', () => {
  for (const bad of [0, -3, Number.NaN, 1.5, Number.POSITIVE_INFINITY]) {
    const out = placeTap({ ...base, heldItemId: bad });
    eq(out.send, false, `heldItemId=${bad} 不该发`);
  }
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

/* 提示条的定时器换成可观察的假货:不然 3.5 秒的真定时器会让本进程多挂几秒,也没法断言「到点消失 / 先清旧的」。 */
interface FakeTimer { fn: () => void; ms: number; cleared: boolean }
const timers: FakeTimer[] = [];
const g = globalThis as unknown as { setTimeout: unknown; clearTimeout: unknown };
g.setTimeout = (fn: () => void, ms: number): number => { timers.push({ fn, ms, cleared: false }); return timers.length - 1; };
g.clearTimeout = (id: number): void => { const t = timers[id]; if (t !== undefined) t.cleared = true; };

function mountedRig() {
  const doc: FakeDoc = { createElement: () => new FakeEl(doc) };
  const root = new FakeEl(doc);
  const s = {
    view: { connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 } as PlaceView,
    sendOk: true,
    sent: [] as unknown[],
    said: [] as string[],
  };
  const ui = createTouchActions({
    have: () => ({}) as HaveDetail,
    craft: () => undefined,
    status: () => '',
    placeView: () => s.view,
    sendAction: (req) => { s.sent.push(req); return s.sendOk; },
    say: (t) => { s.said.push(t); },
  });
  ui.mount(root as unknown as HTMLElement);
  return {
    root, ui, s,
    place: must(find(root, (e) => e.dataset.touchAction === 'place'), '[data-touch-action=place]'),
    notice: must(find(root, (e) => e.id === 'touch_notice'), '#touch_notice'),
  };
}

test('FND217-7 壳:点「放置」钮 = 与键盘 Q 同形的 PLACE_BLOCK(面前格 + 手持物),并在屏幕上说清放到了哪一格', () => {
  const r = mountedRig();
  const ev = r.place.fire('pointerdown');
  ok(ev.stopped && ev.defaultPrevented, '按下要挡住冒泡与默认行为(否则同一次按下还会起摇杆)');
  const expected = placeTap(r.s.view);
  if (!expected.send) throw new Error('前提:基线视图能放');
  eq(r.s.sent, [expected.request], '恰好发一次,请求与纯函数给的一致');
  eq(r.s.sent, [{ action: 'PLACE_BLOCK', x: 13, y: 8, itemId: 151 }], '钉死具体值:脚下(12.7,8.3)朝东 ⇒ 面前格 (13,8)');
  const line = `${ACTION_KEYS.q.label} → 格(13,8) 朝向 ${facingLabel(r.s.view.facing)}`;
  eq(r.notice.textContent, line, '提示条原文');
  eq(r.notice.style.display, 'block', '提示条要显示出来');
  eq(r.s.said, [line], '同一句话写进 lastAction(调试 HUD 与自检读它)');
});

test('FND217-8 壳:不能放时不发报文,提示条与 lastAction 都说理由;链路没写进去时不假装已发', () => {
  const r = mountedRig();
  r.s.view = { ...r.s.view, heldItemId: 0 };
  r.place.fire('pointerdown');
  eq(r.s.sent.length, 0, '手上没东西不发');
  const why = placeTap(r.s.view);
  if (why.send) throw new Error('前提:手上没东西不能放');
  eq(r.notice.textContent, why.reason, '提示条 = 纯函数给的理由');
  eq(r.s.said, [why.reason], 'lastAction 是同一句');
  eq(r.notice.style.display, 'block', '理由要显示出来,不能静默');
  const off = mountedRig();
  off.s.view = { ...off.s.view, connected: false };
  off.place.fire('pointerdown');
  eq(off.s.sent.length, 0, '未联机不发');
  ok(off.notice.textContent.includes('未联机'), `未联机要说出来:${off.notice.textContent}`);
  const bad = mountedRig();
  bad.s.sendOk = false;
  bad.place.fire('pointerdown');
  eq(bad.s.sent.length, 1, '链路层拒绝时确实尝试发了一次');
  ok(bad.notice.textContent.includes('✗') && !bad.notice.textContent.includes('→ 格'), `没写进去不能说成已发:${bad.notice.textContent}`);
  ok(bad.s.said[0].includes('✗'), `lastAction 也不能说成已发:${bad.s.said[0]}`);
});

test('FND217-9 壳:提示条到点自动消失(2~6 秒);再次出现前先清掉上一个定时器;卸载时也清', () => {
  timers.length = 0;
  const r = mountedRig();
  r.place.fire('pointerdown');
  eq(timers.length, 1, '出现一次提示条就起一个定时器');
  const first = timers[0];
  ok(first.ms >= 2000 && first.ms <= 6000, `停留时长应在 2~6 秒:${first.ms}ms`);
  eq(r.notice.style.display, 'block', '刚出现时是显示的');
  first.fn();
  eq(r.notice.style.display, 'none', '到点自动隐藏');
  r.place.fire('pointerdown');
  r.place.fire('pointerdown');
  eq(timers.length, 3, '三次提示三个定时器');
  ok(timers[1].cleared, '再次出现前先清掉上一个定时器(否则旧定时器会提前把新提示掐掉)');
  ok(!timers[2].cleared, '当前这个定时器还活着');
  r.ui.dispose();
  ok(timers[2].cleared, '卸载要清掉定时器(否则到点回调去碰已摘掉的节点)');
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

test('FND217-10 main.ts 接线:放置端口取与键盘 Q 同一批变量(朝向 facing、手持 lastItemId、会话),不另造一份', () => {
  const lit = touchActionsLiteral();
  ok(/connected:\s*session !== null && session\.state === 'live'/.test(lit), '联机态要读会话:session 非空且 live(与 sessionPorts.canSend 同口径)');
  ok(/me:\s*handle\.store\.state\.players\.find\(\(p\) => p\.id === handle\.store\.localPlayerId\) \?\? null/.test(lit),
    '本机位置取权威快照里的自己(没有就 null,由纯函数报「快照里还没有自己」)');
  ok(/\bfacing,\s*heldItemId:\s*lastItemId\b/.test(lit),
    '朝向取 main 的 facing、手持取 lastItemId:写成常量朝向,就是「点放置永远放在脚下南侧」');
  ok(/sendAction:\s*\(req\) => session\?\.sendAction\(req\) \?\? false/.test(lit), '发送走 session.sendAction(与键盘 Q 同一个出口;没会话 ⇒ false,不抛)');
  ok(/say:\s*\(text\) => \{ lastAction = text; \}/.test(lit), '说明写进 lastAction(调试 HUD 与自检读它)');
  ok(/cellInFront\(me, facing\)/.test(mainCode), '键盘 Q 链路仍用 cellInFront(me, facing)(两边同一把尺子)');
  ok(/needItem && !isPickup \? \{ itemId: lastItemId \}/.test(mainCode), '键盘 Q 链路的物品仍取 lastItemId');
});

test('FND217-11 壳:位置 / 朝向 / 手持物变了,请求与提示条跟着变(不是写死某一格某个朝向)', () => {
  const r = mountedRig();
  r.s.view = { ...r.s.view, me: { x: -0.4, y: 3.9 }, facing: { dx: 0, dy: -1 }, heldItemId: 302 };
  r.place.fire('pointerdown');
  eq(r.s.sent, [{ action: 'PLACE_BLOCK', x: -1, y: 2, itemId: 302 }], '脚下 (-0.4,3.9) 朝 -y ⇒ 面前格 (-1,2),手持 302');
  eq(r.notice.textContent, `${ACTION_KEYS.q.label} → 格(-1,2) 朝向 ${facingLabel(r.s.view.facing)}`, '提示条写的是这一次的格与朝向');
  ok(!r.notice.textContent.includes(facingLabel({ dx: 1, dy: 0 })), '不能还写着上一个朝向');
});

report('WS-FND-217');

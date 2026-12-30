/** WS-FND-942(G95):触屏「丢下」与键盘 G 同一个请求;一次明确点按最多发一次。 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createTouchActions } from '../client/src/ui/touch_actions.ts';
import { ACTION_KEYS } from '../client/src/net/action_target.ts';
import type { PlaceView } from '../client/src/ui/place_tap.ts';
import type { HaveDetail } from '../client/src/net/have_ledger.ts';

(globalThis as unknown as { setTimeout: unknown }).setTimeout = () => 0;
(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = () => {};

class El {
  id = ''; textContent = ''; scrollTop = 0; rect = { left: 0, top: 0, right: 0, bottom: 0 };
  style: Record<string, string> = {}; dataset: Record<string, string> = {}; children: El[] = [];
  readonly handlers = new Map<string, ((ev: unknown) => void)[]>();
  readonly ownerDocument: { createElement(): El };
  constructor(doc: { createElement(): El }) { this.ownerDocument = doc; }
  appendChild(c: El): El { this.children.push(c); return c; }
  append(...cs: El[]): void { this.children.push(...cs); }
  setAttribute(): void {}
  addEventListener(t: string, fn: (ev: unknown) => void): void { this.handlers.set(t, [...(this.handlers.get(t) ?? []), fn]); }
  getBoundingClientRect() { return this.rect; }
  remove(): void {}
  fire(t: string, x = 100, y = 100, pointerId = 1): void {
    for (const h of this.handlers.get(t) ?? []) h({ clientX: x, clientY: y, pointerId, preventDefault() {}, stopPropagation() {} });
  }
}
const find = (e: El, p: (x: El) => boolean): El | null =>
  p(e) ? e : e.children.reduce<El | null>((hit, c) => hit ?? find(c, p), null);

function rig() {
  const doc = { createElement: (): El => new El(doc) };
  const root = new El(doc);
  const s = {
    view: { connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 } as PlaceView,
    have: { '151': 3, '201': 1 } as Record<string, number>, ok: true, sent: [] as unknown[], said: [] as string[],
  };
  const ui = createTouchActions({
    have: () => s.have as HaveDetail, craft: () => undefined, status: () => '', placeView: () => s.view,
    sendAction: (req) => { s.sent.push(req); return s.ok; }, say: (t) => { s.said.push(t); },
  });
  ui.mount(root as unknown as HTMLElement);
  const btn = find(root, (e) => e.dataset.touchAction === 'drop')!;
  const tap = () => { btn.fire('pointerdown'); btn.fire('pointerup'); };
  return { s, ui, btn, tap };
}

test('FND942-1 点一下发一次:脚下那格、手上那件、1 个;按下时不发', () => {
  const r = rig();
  r.btn.fire('pointerdown');
  eq(r.s.sent, [], '按下不发');
  r.btn.fire('pointerup');
  r.btn.fire('pointerup');
  eq(r.s.sent, [{ action: ACTION_KEYS.g.action, x: 12, y: 8, itemId: 151, count: 1 }], '只发一次');
  ok(r.s.said[0]!.includes('原有 3'), '说清数量');
});

test('FND942-2 拖走(拖回来也算)、取消、别的手指抬起都不发', () => {
  const r = rig();
  r.btn.fire('pointerdown'); r.btn.fire('pointermove', 130, 100); r.btn.fire('pointerup');
  r.btn.fire('pointerdown'); r.btn.fire('pointerup', 100, 130);
  r.btn.fire('pointerdown'); r.btn.fire('pointercancel'); r.btn.fire('pointerup');
  r.btn.fire('pointerdown'); r.btn.fire('pointerup', 100, 100, 2);
  r.btn.fire('pointerup');
  eq(r.s.sent, [], '一条都不许发');
});

test('FND942-3 空手、背包里已没有、断线、未同步、没有本人 ⇒ 不发且说原因', () => {
  const r = rig();
  const base = r.s.view;
  for (const view of [{ ...base, heldItemId: 0 }, { ...base, heldItemId: 999 }, { ...base, connected: false },
    { ...base, placementReady: false }, { ...base, me: null }]) {
    r.s.view = view;
    const n = r.s.said.length;
    r.tap();
    ok(r.s.said.length === n + 1 && r.s.said[n]!.includes('✗'), '要说原因');
  }
  eq(r.s.sent, [], '不发');
});

test('FND942-4 切换手持后丢新的那件;没写进链路不谎称丢了', () => {
  const r = rig();
  r.s.view = { ...r.s.view, heldItemId: 201 };
  r.s.ok = false;
  r.tap();
  eq((r.s.sent[0] as { itemId: number }).itemId, 201, '新手持');
  ok(r.s.said[0]!.includes('✗'), '失败要说');
});

test('FND942-5 按钮算 UI 命中区(点它不起摇杆)', () => {
  const r = rig();
  r.btn.rect = { left: 194, top: 600, right: 250, bottom: 656 };
  ok(r.ui.hitAt(220, 620), '命中');
});

report('WS-FND-942-touch-drop');

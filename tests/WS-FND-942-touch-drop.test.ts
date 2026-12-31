/** WS-FND-942(G95):触屏「丢下」与键盘 G 同一个请求;一次明确点按最多发一次。 */
import { readFileSync } from 'node:fs';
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
  fire(t: string, x = 100, y = 100, pointerId = 1, button = 0): void {
    for (const h of this.handlers.get(t) ?? []) h({ clientX: x, clientY: y, pointerId, button, isTrusted: true, isPrimary: pointerId === 1, preventDefault() {}, stopPropagation() {} });
  }
}
const find = (e: El, p: (x: El) => boolean): El | null =>
  p(e) ? e : e.children.reduce<El | null>((hit, c) => hit ?? find(c, p), null);

function rig(withWelcome = true) {
  let hit: El | null = null;
  const doc = {
    createElement: (): El => new El(doc),
    elementFromPoint(x: number, y: number): El | null {
      const r = hit?.rect;
      return r && x >= r.left && x < r.right && y >= r.top && y < r.bottom ? hit : null;
    },
  };
  const root = new El(doc);
  const s = {
    welcome: {} as object | null,
    view: { connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 } as PlaceView,
    have: { '151': 3, '201': 1 } as Record<string, number>, ok: true, sent: [] as unknown[], said: [] as string[],
  };
  const ui = createTouchActions({
    have: () => s.have as HaveDetail, craft: () => undefined, status: () => '', placeView: () => s.view,
    sendAction: (req) => { s.sent.push(req); return s.ok; }, say: (t) => { s.said.push(t); },
  });
  if (withWelcome) ui.setTouchCraftWelcomeSource(() => s.welcome);
  ui.mount(root as unknown as HTMLElement);
  const btn = find(root, (e) => e.dataset.touchAction === 'drop')!;
  btn.rect = { left: 72, top: 72, right: 128, bottom: 128 };
  hit = btn;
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
  // Both points remain inside the button. Movement alone cancels the gesture.
  r.btn.fire('pointerdown'); r.btn.fire('pointermove', 113, 100); r.btn.fire('pointerup');
  r.btn.fire('pointerdown'); r.btn.fire('pointerup', 100, 113);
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

test('FND942-6 按住后自动换手、同量新包、原堆数量变化或走出原格都不能转丢', () => {
  for (const change of ['switch', 'replace', 'amount', 'tile', 'session', 'disconnect', 'dispose']) {
    const r = rig();
    r.btn.fire('pointerdown');
    switch (change) {
      case 'switch': r.s.view = { ...r.s.view, heldItemId: 201 }; break;
      case 'replace': r.s.have = { ...r.s.have }; break;
      case 'amount': r.s.have['151']--; break;
      case 'tile': r.s.view = { ...r.s.view, me: { x: 13, y: 8.3 } }; break;
      case 'session': r.s.welcome = {}; break;
      case 'disconnect': r.s.welcome = null; break;
      case 'dispose': r.ui.dispose(); break;
    }
    r.btn.fire('pointerup');
    eq(r.s.sent, [], change);
    if (change === 'dispose' || change === 'disconnect') continue;
    r.tap();
    eq(r.s.sent.length, 1, '重新点按才按当前物品和站位发出');
  }
});

test('FND942-7 无会话或按下时尚未同步，抬手不能补发。空瓶必须经专用确认', () => {
  const idle = rig(false);
  idle.tap();
  eq(idle.s.sent, []);
  const r = rig();
  r.s.welcome = null;
  r.btn.fire('pointerdown');
  r.s.welcome = {};
  r.btn.fire('pointerup');
  eq(r.s.sent, []);
  r.s.view = { ...r.s.view, heldItemId: 165 };
  r.s.have['165'] = 3;
  r.tap(); r.tap();
  eq(r.s.sent, []);
  ok(r.s.said.at(-1)?.includes('放空瓶'));
});

test('FND942-8 多指抢按、离开与捕获丢失均撤销，同格小步仍可丢一件', () => {
  const r = rig();
  for (const event of ['pointerleave', 'lostpointercapture']) {
    r.btn.fire('pointerdown'); r.btn.fire(event); r.btn.fire('pointerup');
  }
  r.btn.fire('pointerdown');
  r.btn.fire('pointerdown', 100, 100, 2);
  r.btn.fire('pointerup', 100, 100, 2);
  r.btn.fire('pointerup');
  eq(r.s.sent, []);
  r.btn.fire('pointerdown');
  r.s.view = { ...r.s.view, me: { x: 12.2, y: 8.6 } };
  r.btn.fire('pointerup');
  eq(r.s.sent, [{ action: ACTION_KEYS.g.action, x: 12, y: 8, itemId: 151, count: 1 }]);
});

test('FND942-9 横屏丢下在快捷栏保留列内，避开拆除与合成', () => {
  const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
  const drop = /@media \(pointer: coarse\) and \(min-width: 480px\) \{\s*#touch_actions > \[data-touch-action="drop"\] \{\s*right: calc\((\d+)px[^;]*;\s*bottom: (\d+)px !important; width: (\d+)px !important; height: (\d+)px/.exec(html);
  if (!drop) throw Error('missing landscape drop rule');
  const [, right, bottom, width, height] = drop.map(Number);
  const lane = Number(/--hud-dismantle-lane: calc\((\d+)px/.exec(html)?.[1]);
  const above = Number(/#gh_dismantle \{ bottom: (\d+)px/.exec(html)?.[1]);
  ok(right + width + 8 <= lane && width >= 44 && height >= 44);
  ok(bottom + height < above && bottom + height < 152, '包括 480×320 窄横屏');
  const short = /and \(max-height: 291px\) \{\s*#gh_dismantle \{ height: (\d+)px[^}]+\}\s*#touch_actions > \[data-touch-action="drop"\] \{ bottom: (\d+)px !important; height: (\d+)px/.exec(html);
  if (!short) throw Error('missing short landscape drop rule');
  const top = Number(/#gh_dismantle \{ top: calc\((\d+)px/.exec(html)?.[1]);
  ok(Number(short[3]) >= 44 && top + Number(short[1]) < 270 - Number(short[2]) - Number(short[3]));
});

test('FND942-10 窄屏长提示不盖住可点击的丢下钮', () => {
  const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
  const actions = readFileSync(new URL('../client/src/ui/touch_actions.ts', import.meta.url), 'utf8');
  const reserve = Number(/and \(max-width: 479px\) \{\s*#touch_notice \{\s*max-width: calc\(100vw - (\d+)px/.exec(html)?.[1]);
  const right = Number(/dropBtn = desktop \? null : mk\(btnCss\((\d+),/.exec(actions)?.[1]);
  const size = Number(/const btnCss = [\s\S]*?;width:(\d+)px/.exec(actions)?.[1]);
  for (const width of [320, 390, 479]) {
    const noticeEnd = 8 + width - reserve;
    ok(noticeEnd > 8 && noticeEnd + 8 <= width - right - size, String(width));
  }
});

test('FND942-11 隐式捕获且未收到离开事件，滑出六像素、遮盖、第三指及副键都不能丢', () => {
  const r = rig();
  r.btn.fire('pointerdown', 126); r.btn.fire('pointerup', 132);
  r.btn.fire('pointerdown', 126); r.btn.fire('pointermove', 132); r.btn.fire('pointerup', 126);
  r.btn.fire('pointerdown', 100, 100, 1, 2); r.btn.fire('pointerup');
  r.btn.fire('pointerdown'); r.btn.fire('pointerup', 100, 100, 1, 2);
  r.btn.fire('pointerdown');
  r.btn.fire('pointerdown', 100, 100, 2);
  r.btn.fire('pointerdown', 100, 100, 3);
  r.btn.fire('pointerup', 100, 100, 3);
  r.btn.fire('pointerup');
  r.btn.fire('pointerdown');
  r.btn.rect = { left: 0, top: 0, right: 0, bottom: 0 };
  r.btn.fire('pointerup');
  eq(r.s.sent, []);
});

report('WS-FND-942-touch-drop');

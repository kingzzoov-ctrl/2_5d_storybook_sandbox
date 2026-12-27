/**
 * WS-FND-893:手机竖屏上,首领栏不被顶部按钮、血条卡盖住(G93)。
 *
 * 首领栏画在画布上、贴着屏幕顶边(上边距由 WS-09 钉住),界面按钮是盖在画布上层的页面节点,
 * 390×844 下两者同一行。做法是只在画首领栏时整段下移,别的绘制不受影响。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { UiOverlay } from '../client/src/three/ui_binding.ts';
import { shiftBelowCards } from '../client/src/ui/panel_layout.ts';

type Card = { left: number; right: number; top: number; bottom: number };
type Call = { name: string; args: number[] };

const card = (left: number, top: number, right: number, bottom: number): Card => ({ left, right, top, bottom });
const BOX = { x: 45, y: -2, w: 300, h: 46 };
/* 各绘制调用里纵坐标是第几个参数。 */
const Y_ARG: Record<string, number> = {
  fillRect: 1, strokeRect: 1, rect: 1, moveTo: 1, lineTo: 1, arcTo: 1, quadraticCurveTo: 1, fillText: 2,
};
const drawn = (c: Call): boolean => Object.hasOwn(Y_ARG, c.name);
const highest = (calls: Call[]): number => Math.min(...calls.filter(drawn).map((c) => c.args[Y_ARG[c.name]!]!));

/** 在 390×844 的假画布上只画首领栏,记下每一次画布调用。 */
function draw(cards: Card[] | undefined): Call[] {
  const calls: Call[] = [];
  const store: Record<string, unknown> = {
    measureText: () => ({ width: 0 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
  };
  const ctx = new Proxy(store, {
    get: (t, k) => (typeof k !== 'string' || k in t
      ? t[k as string]
      : (...args: number[]) => { calls.push({ name: k, args }); }),
  });
  const canvas = { style: { cssText: '', width: '', height: '' }, id: '', width: 0, height: 0, getContext: (): unknown => ctx };
  const g = globalThis as unknown as { document?: unknown; window?: unknown };
  g.document = { createElement: (): unknown => canvas };
  g.window = { innerWidth: 390, innerHeight: 844, devicePixelRatio: 1 };
  const ui = new UiOverlay({ appendChild: (): void => undefined } as unknown as HTMLElement);
  calls.length = 0;
  (ui as unknown as { drawBoss(s: unknown, a: number): void }).drawBoss(
    { boss: { name: '果冻国王', baseHp: 1000, hp: 500, phases: [], phaseName: '' }, bossGhost: 0.5, bossCards: cards }, 1,
  );
  return calls;
}

test('FND893-1 没压着任何界面块就不动', () => {
  eq(shiftBelowCards(BOX, []), 0, '没有界面块');
  eq(shiftBelowCards(BOX, [card(350, 0, 390, 60)]), 0, '横向错开');
  eq(shiftBelowCards(BOX, [card(0, 200, 390, 260)]), 0, '在下方够远');
});

test('FND893-2 ★ 压着顶部按钮就挪到它下面;挪完又压上下一块就继续挪', () => {
  const top = card(0, 0, 390, 60);
  ok(BOX.y + shiftBelowCards(BOX, [top]) >= top.bottom, '在按钮下面');
  const second = card(0, 70, 200, 120);
  ok(BOX.y + shiftBelowCards(BOX, [second, top]) >= second.bottom, '与给的顺序无关,两块都让开');
});

test('FND893-3 ★ 画布上整段首领栏都落在按钮下面,画完复原', () => {
  const plain = draw(undefined);
  ok(!plain.some((c) => c.name === 'translate'), '没有界面块时不平移');
  ok(highest(plain) < 60, `前提:原位置确实压着按钮,最高处 y=${highest(plain)}`);
  const calls = draw([card(0, 0, 390, 60)]);
  const at = calls.findIndex((c) => c.name === 'translate');
  ok(at > 0, '平移了');
  ok(!calls.slice(0, at).some(drawn), '平移之前没画过东西');
  ok(highest(calls.slice(at)) + calls[at]!.args[1]! >= 60, '整段都在按钮下面');
  eq(calls.at(-1)!.name, 'restore', '画完复原,不带偏后面的绘制');
});

test('FND893-4 接线:界面块赶在 ui.draw 之前交给画布', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const at = boot.search(/bossCards[^\n]*hudCardRects\(/);
  ok(at > 0, '界面块接进了画布状态');
  ok(boot.indexOf('ui.draw(st);', at) > at, '之后才画');
});

report('WS-FND-893');

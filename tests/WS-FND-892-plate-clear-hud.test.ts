/**
 * WS-FND-892:手机竖屏上,名牌不被顶部按钮、血条卡这些界面块盖住。
 *
 * 实测(2026-12-27,390×844):「木匠·阿榫」落在顶部按钮下面,而主线提示正让人去找这位木匠;
 * 邮差的名牌落在左上血条卡下面。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { clearHudY, type PlateBox } from '../client/src/stage/nameplates.ts';

type Card = { left: number; top: number; right: number; bottom: number };
/* 实拍量到的框。 */
const buttons: Card[] = [242, 290, 338].map((left) => ({ left, top: 8, right: left + 44, bottom: 52 }));
const meCard: Card = { left: 10, top: 62, right: 189, bottom: 136 };
const W = 68;
const H = 20;
const NONE: PlateBox[] = [];
const clearOf = (cx: number, y: number, cards: readonly Card[]): boolean =>
  cards.every((c) => cx + W / 2 <= c.left || cx - W / 2 >= c.right || y <= c.top || y - H >= c.bottom);

test('FND892-1 ★ 压在顶部按钮下的名牌让出来', () => {
  const y = clearHudY(312, 34, W, H, buttons, NONE, 800);
  ok(y !== null && clearOf(312, y, buttons), `仍被盖: y=${y}`);
});

test('FND892-2 ★ 压在血条卡下的名牌让出来;不相交的一点不动', () => {
  const cards = [meCard, ...buttons];
  const y = clearHudY(83, 120, W, H, cards, NONE, 800);
  ok(y !== null && clearOf(83, y, cards), `仍被盖: y=${y}`);
  eq(clearHudY(200, 340, W, H, cards, NONE, 800), 340);
});

test('FND892-3 ★ 躲开一块卡片,不许落到排在前面的另一块上', () => {
  const upper: Card = { left: 0, top: 0, right: 100, bottom: 50 };
  const lower: Card = { left: 0, top: 55, right: 100, bottom: 100 };
  const y = clearHudY(50, 40, W, H, [lower, upper], NONE, 800);
  ok(y !== null && clearOf(50, y, [upper, lower]), `落到了另一块上: y=${y}`);
});

test('FND892-4 让位时不压已经摆好的名牌;两侧都没地方就本帧不画', () => {
  const taken: PlateBox = { l: 270, r: 350, t: 56, b: 96 };
  const y = clearHudY(312, 34, W, H, buttons, [taken], 800);
  ok(y !== null && clearOf(312, y, [...buttons, { left: 270, right: 350, top: 56, bottom: 96 }]), `y=${y}`);
  eq(clearHudY(312, 34, W, H, buttons, NONE, 40), null);
});

test('FND892-5 接线:每块名牌在主线卡之后再避一遍界面块', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const mainline = boot.indexOf('y = clearY;');
  ok(mainline > 0 && boot.indexOf('clearHudY(cx, y, w, h, hudCards, placed, nameplateBottomLimit)') > mainline,
    '排布循环里调用');
  for (const sel of ['#gamehud > *', '#touch_bar > *', '#touch_actions > [data-touch-action]',
    '#alchemy_entry', '#bounty_entry']) {
    ok(boot.includes(sel), `界面清单缺 ${sel}`);
  }
});

report('WS-FND-892');

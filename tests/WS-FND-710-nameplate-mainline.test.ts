/**
 * G37：层序保持不变；竖屏上 NPC 在主线卡经过时，文字不能相互覆盖。
 * 以 390×844 真实触屏样本为起点，同时检查滚动后的卡片、无主线及矮屏。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import * as labels from '../client/src/stage/nameplates.ts';

const card = { left: 8, right: 382, top: 144, bottom: 188 };
const avoid = labels.clearMainlineY;

test('FND710-1 邮差名牌原在 y=168..188，移到主线卡下并留阴影间隙', () => {
  eq(avoid(76, 188, 68, 20, card, [], 760), 212, '下缘 212，即上缘 192');
});
test('FND710-2 卡片隐藏、未挂载或横纵无交集时不移动', () => {
  eq(avoid(90, 188, 60, 20, undefined, [], 760), 188, '离线');
  eq(avoid(90, 188, 60, 20, { ...card, bottom: card.top }, [], 760), 188, '不可见');
  eq(avoid(450, 188, 60, 20, card, [], 760), 188, '横向不重叠');
  eq(avoid(90, 112, 60, 20, card, [], 760), 112, '上方');
  eq(avoid(90, 240, 60, 20, card, [], 760), 240, '下方');
});
test('FND710-3 只避让同列已摆的牌，次序无关', () => {
  const one = { l: 70, r: 110, t: 192, b: 212 };
  const two = { l: 55, r: 115, t: 214, b: 234 };
  const other = { l: 220, r: 280, t: 235, b: 280 };
  eq(avoid(90, 170, 60, 20, card, [two, one, other], 760), 256, '越过两块同列名牌');
});
test('FND710-4 让开快捷栏；极矮屏两侧都塞不下时只跳这一张', () => {
  eq(avoid(90, 180, 60, 20, card, [], 200), 140, '下沿不够，放到卡片上方');
  eq(avoid(90, 180, 60, 20, { ...card, top: 10 }, [], 200), null, '没有完整的一行');
});
test('FND710-5 跟随实际卡片位置和名牌高度，不硬编码出生点尺寸', () => {
  const moved = { ...card, top: 74.4, bottom: 100.5 };
  eq(avoid(90, 82, 68, 24, moved, [], 300), 129, '实测位置有小数时仍留白');
});
test('FND710-6 在原统一队列里按帧实测，不在每块牌上反复读主线布局', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const measure = boot.indexOf("document.getElementById('mainline_line')?.getBoundingClientRect()");
  const loop = boot.indexOf('for (const q of nameplateQueue)');
  const resolve = boot.indexOf('clearMainlineY(cx, y, w, h, mainlineRect, placed, nameplateBottomLimit)');
  ok(measure > boot.indexOf('const updateNameplates =') && measure < loop && loop < resolve, '主线矩形在循环外读取，名牌在统一队列内避让');
  ok(boot.slice(resolve, resolve + 400).includes('y = clearY;'), '真正使用避让结果');
});
report('WS-FND-710');

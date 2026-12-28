/**
 * WS-FND-891:怪物名牌不压主角的脸和身体。
 *
 * 实测(2026-12-27,390×844):野猪贴身时,它的名牌正压在主角脸上。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { stackPlateY, type PlateBox } from '../client/src/stage/nameplates.ts';

/* 主角身体框与一块 60×26 的怪牌。 */
const body: PlateBox = { l: 170, r: 220, t: 380, b: 440 };
const W = 60;
const H = 26;
const overlaps = (cx: number, y: number): boolean =>
  cx - W / 2 < body.r && cx + W / 2 > body.l && y - H < body.b && y > body.t;

test('FND891-1 ★ 压在主角身上的怪牌往上让到头顶之上', () => {
  const y = stackPlateY(195, 420, W, H, [body]);
  ok(!overlaps(195, y), `仍压着主角: y=${y}`);
  ok(y <= body.t, '让到了头顶之上');
  eq((420 - y) % (H + 2), 0, '按一格牌高往上错');
});

test('FND891-2 不相交的牌一点不动', () => {
  eq(stackPlateY(300, 420, W, H, [body]), 420, '在旁边');
  eq(stackPlateY(195, 370, W, H, [body]), 370, '本来就在头顶上方');
  eq(stackPlateY(195, 480, W, H, [body]), 480, '在脚下');
});

test('FND891-3 最多错八次,不会无限往上顶', () => {
  const wall: PlateBox = { l: 0, r: 1000, t: -10000, b: 10000 };
  eq(stackPlateY(195, 420, W, H, [wall]), 420 - 8 * (H + 2));
});

test('FND891-4 接线:主角身体只在摆第一块怪牌前算作已占,别的牌子不受影响', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  ok(boot.includes("me: kind === 'me', mob: isMob });"), '入队时标出怪牌');
  const loop = boot.indexOf('for (const q of nameplateQueue)');
  const push = boot.indexOf('if (q.mob && meBody !== null) { placed.push(meBody); meBody = null; }');
  const stack = boot.indexOf('stackPlateY(cx, q.y, w, h, placed)');
  ok(loop > 0 && push > loop && stack > push, '循环内先占位再排布');
});

report('WS-FND-891');

/**
 * WS-FND-844:主游戏里「推哪个方向,角色就往屏幕哪个方向走」。
 *
 * 镜头方位角是 45°,摇杆和方向键原样当地图坐标发出去时,推右角色会往屏幕左下走(浏览器实测过)。
 * 这里用游戏实际用的正交相机投影来判方向,不抄换算公式。
 */
import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 WS-FND-288 同一处理,不是笔误)
import * as THREE from 'three';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import { InputSource } from '../client/src/net/input.ts';
import { AnalogStick } from '../client/src/net/joystick.ts';
import { stripCommentsForAudit } from '../server/src/combat/wiring_ledger.ts';

const camera = buildOrthographicCamera({
  scale: 32, zoom: 1, viewportW: 844, viewportH: 390,
  focusX: 0, focusY: 0, focusZ: 0, originX: 0, originY: 0,
});
camera.updateMatrixWorld();

/** 地图位移在屏幕上的单位方向(右为正、下为正,与指针坐标同向)。 */
function onScreen(x: number, y: number): { x: number; y: number } {
  const a = new THREE.Vector3(0, 0, 0).project(camera);
  const b = new THREE.Vector3(x, y, 0).project(camera);
  const dx = (b.x - a.x) * 422;
  const dy = (a.y - b.y) * 195;
  const len = Math.hypot(dx, dy);
  ok(len > 1e-6, '有位移');
  return { x: dx / len, y: dy / len };
}

function heads(x: number, y: number, wantX: number, wantY: number, what: string): void {
  const got = onScreen(x, y);
  ok(Math.abs(got.x - wantX) < 1e-6 && Math.abs(got.y - wantY) < 1e-6,
    `${what}:屏幕方向应为 (${wantX},${wantY}),实际 (${got.x.toFixed(3)},${got.y.toFixed(3)})`);
}

const WAYS = [
  { key: 'd', x: 1, y: 0, name: '右' },
  { key: 'a', x: -1, y: 0, name: '左' },
  { key: 'w', x: 0, y: -1, name: '上' },
  { key: 's', x: 0, y: 1, name: '下' },
] as const;

test('FND844-1 方向键:打开换算后,角色在屏幕上朝按键方向走', () => {
  for (const way of WAYS) {
    const input = new InputSource();
    input.screenRelative = true;
    input.press(way.key);
    const cmd = input.nextCmd();
    heads(cmd.moveX, cmd.moveY, way.x, way.y, `按${way.name}`);
  }
});

test('FND844-2 摇杆:打开换算后,角色在屏幕上朝推杆方向走,推满仍是满速', () => {
  for (const way of WAYS) {
    const stick = new AnalogStick({ maxRadius: 50 });
    stick.screenRelative = true;
    stick.begin(100, 100);
    stick.moveTo(100 + 50 * way.x, 100 + 50 * way.y);
    const v = stick.vector();
    heads(v.x, v.y, way.x, way.y, `推${way.name}`);
    ok(Math.abs(Math.hypot(v.x, v.y) - 1) < 1e-9, `推${way.name}:长度为 1`);
  }
});

test('FND844-3 两键齐按不超速;没打开换算的场景保持原样', () => {
  const both = new InputSource();
  both.screenRelative = true;
  both.press('w');
  both.press('d');
  const cmd = both.nextCmd();
  ok(Math.hypot(cmd.moveX, cmd.moveY) <= 1 + 1e-9, '两键齐按长度不超过 1');

  const plain = new InputSource();
  plain.press('d');
  const raw = plain.nextCmd();
  eq([raw.moveX, raw.moveY], [1, 0], '默认不换算(键盘)');
  const stick = new AnalogStick({ maxRadius: 50 });
  stick.begin(100, 100);
  stick.moveTo(150, 100);
  const v = stick.vector();
  eq([v.x, v.y], [1, 0], '默认不换算(摇杆)');
});

test('FND844-4 主程序把键盘和摇杆两个换算都打开了', () => {
  const main = stripCommentsForAudit(readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8'));
  ok(/\binput\.screenRelative\s*=\s*true\b/.test(main), '键盘换算要打开');
  ok(/\bstick\.screenRelative\s*=\s*true\b/.test(main), '摇杆换算要打开');
});

report('WS-FND-844-screen-relative-move');

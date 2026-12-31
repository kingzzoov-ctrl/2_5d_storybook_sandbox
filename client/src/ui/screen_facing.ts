/**
 * 八向朝向(G80)。镜头转了 45°,单按一个方向键在地图上走的是斜线,四向朝向会偏到 x 轴上,
 * 挖和放落在画面方向旁边 45° 的那一格。这里补上斜向;入参已经是地图方向,不再做屏幕换算。
 */
import {
  cellUnder, facingLabel as cardinalLabel, FACING_DEFAULT, type Cell, type Facing, type FacingStep,
} from '../net/action_target.ts';

/** tan 22.5°:八个方向各占 45° 扇区,摇杆正推时手指抖动不换格。 */
const SECTOR = Math.SQRT2 - 1;

function octantOf(dx: number, dy: number): Facing | null {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (!(Math.max(ax, ay) > 1e-6)) return null;
  return { dx: ax > ay * SECTOR ? Math.sign(dx) : 0, dy: ay > ax * SECTOR ? Math.sign(dy) : 0 };
}

/** 优先级与 `action_target.nextFacing` 相同:本地输入、权威位移、保持上一次。 */
export function nextFacing(step: FacingStep): Facing {
  const { input, from, to } = step;
  const pushed = input ? octantOf(input.moveX, input.moveY) : null;
  if (pushed !== null) return pushed;
  const moved = from && to ? octantOf(to.x - from.x, to.y - from.y) : null;
  return moved ?? step.prev;
}

export function cellInFront(pos: { x: number; y: number }, facing: Facing = FACING_DEFAULT): Cell {
  const base = cellUnder(pos);
  return { x: base.x + Math.sign(facing.dx), y: base.y + Math.sign(facing.dy) };
}

export function facingLabel(facing: Facing): string {
  const { dx, dy } = facing;
  if (dx === 0 || dy === 0) return cardinalLabel(facing);
  return `${dx > 0 ? '东' : '西'}${dy > 0 ? '南' : '北'}(${dx > 0 ? '+' : '-'}x,${dy > 0 ? '+' : '-'}y)`;
}

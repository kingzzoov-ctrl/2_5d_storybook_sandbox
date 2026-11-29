/**
 * 触屏「放在面前」的纯逻辑(阶段 B)。
 *
 * 键盘入口是 Q(`net/action_target.ts` 的 `ACTION_KEYS.q`),手机没有键盘 ⇒ 玩家合成出木板
 * 也只能干看。本文件回答一个问题:点一下「放在面前」该发什么、发不了时该说什么。
 *
 * ⚠️ 目标格与动作名**只**取 `ACTION_KEYS.q` + `cellInFront`(键盘 Q 用的同一份):
 * 在这里再算一遍「面前那格」,迟早出现「按键盘放在 A 格、点按钮放在 B 格」,而两边都不报错。
 * 检查顺序也与键盘链路(`main.ts` 的 ACTION_KEYS 监听)一致:未联机 > 快照里没有自己 > 手上没东西。
 *
 * ⚠️ 顶层不碰 DOM:判据在 node 里直接 import(`tests/WS-FND-217-*`)。
 */
import { ACTION_KEYS, cellInFront, type Cell, type Facing } from '../net/action_target.ts';

/** 判定所需的最小视图(由装配根从会话 / 快照 / 手持物里取,本文件不读任何全局)。 */
export interface PlaceView {
  /** 会话是否已连上服务端。 */
  connected: boolean;
  /** 本机玩家的权威位置;快照里还没有自己时为 `null`。 */
  me: { x: number; y: number } | null;
  /** 当前朝向(与键盘 Q 共用同一份 `facing`)。 */
  facing: Facing;
  /** 手持物 id;0 = 手上没东西。 */
  heldItemId: number;
}

/** 点一下的结局:要么带着可直接 `sendAction` 的请求去发,要么不发并说清为什么。 */
export type PlaceTapOutcome =
  | { send: true; cell: Cell; request: { action: string; x: number; y: number; itemId: number } }
  | { send: false; reason: string };

export function placeTap(view: PlaceView): PlaceTapOutcome {
  const spec = ACTION_KEYS.q;
  if (!view.connected) return { send: false, reason: `${spec.label} ✗ 未联机` };
  if (view.me === null) return { send: false, reason: `${spec.label} ✗ 快照里还没有自己` };
  /* 手持物必须是正整数 id:0 / 负数 / 小数 / NaN 发出去只会被服务端回「不在内容表」,
     不如在入口就告诉玩家「去快捷栏拿一件」。 */
  if (!Number.isInteger(view.heldItemId) || view.heldItemId <= 0) {
    return { send: false, reason: '手上没有东西可放:先在快捷栏点一件物品拿在手上' };
  }
  const cell = cellInFront(view.me, view.facing);
  return {
    send: true,
    cell,
    request: { action: spec.action, x: cell.x, y: cell.y, itemId: view.heldItemId },
  };
}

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
import { ACTION_KEYS, type Cell, type Facing } from '../net/action_target.ts';
import { cellInFront } from './screen_facing.ts';

/** 判定所需的最小视图(由装配根从会话 / 快照 / 手持物里取,本文件不读任何全局)。 */
export interface PlaceView {
  /** 会话是否已连上服务端。 */
  connected: boolean;
  /** False while the new connection has only old render data (front placement). */
  placementReady?: boolean;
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

/**
 * ★ WS-FND-480:三道前置闸(未联机 > 快照里没有自己 > 手上没东西),「放在面前」与「点地放置」共用这一份。
 * 通过 ⇒ 返回已确认非空的 `me`(调用方不必再断言非空);不通过 ⇒ 返回理由字符串。
 * 抽出来的理由:两个入口各写一遍,迟早出现「同一种失败两句不同的话」,而且检查顺序也会漂。
 */
function gateOf(
  label: string,
  connected: boolean,
  me: { x: number; y: number } | null,
  heldItemId: number,
): { x: number; y: number } | string {
  if (!connected) return `${label} ✗ 未联机`;
  if (me === null) return `${label} ✗ 快照里还没有自己`;
  /* 手持物必须是正整数 id:0 / 负数 / 小数 / NaN 发出去只会被服务端回「不在内容表」,
     不如在入口就告诉玩家「去快捷栏拿一件」。 */
  if (!Number.isInteger(heldItemId) || heldItemId <= 0) {
    return '手上没有东西可放:先在快捷栏点一件物品拿在手上';
  }
  return me;
}

export function placeTap(view: PlaceView): PlaceTapOutcome {
  const spec = ACTION_KEYS.q;
  if (view.connected && view.placementReady === false)
    return { send: false, reason: '放置 ✗ 人物和背包尚未同步，请稍后再点' };
  const gate = gateOf(spec.label, view.connected, view.me, view.heldItemId);
  if (typeof gate === 'string') return { send: false, reason: gate };
  const cell = cellInFront(gate, view.facing);
  return {
    send: true,
    cell,
    request: { action: spec.action, x: cell.x, y: cell.y, itemId: view.heldItemId },
  };
}

/**
 * ★ WS-FND-480(G10 剩项:点地放置):点地放置距离上限(格,量到目标格**格心**,含边界)。
 * ⚠️ 服务端 `placeBlock`(`server/src/sim/world_sim.ts`)只判「世界内 / 该格空 / 无实体」,**没有距离闸**;
 * 这个数是客户端新定的、没有手册依据(取与箱子 `CHEST_REACH = 5` 同量级),只是不让手指一划就把块撒到视野尽头。
 * 键盘 Q 只放相邻一格,不受它影响。
 */
export const TAP_PLACE_REACH = 5;

/** 点地放置的前缀标签:与「放在面前」的 `ACTION_KEYS.q.label` 区分开,其余理由文案同一份(`gateOf`)。 */
const TAP_PLACE_LABEL = '点地放置';

/** 点地放置判定所需的最小视图(由装配根取数,本文件不读任何全局)。 */
export interface PlaceAtView {
  connected: boolean;
  me: { x: number; y: number } | null;
  /** 手持物 id;0 = 手上没东西。 */
  heldItemId: number;
  /** 世界边长(格);`null` = 不知道 ⇒ 只拦负数,上界留给服务端判(不替它猜)。 */
  worldCells: number | null;
  /** 点击格上占着的实体名(玩家 / 怪 / 居民 / Boss);没有 ⇒ `null`。只在前面的闸都过了才问。 */
  entityAt: (cell: Cell) => string | null;
  /** 点击格上的物件 id;0 = 空。只在前面的闸都过了才问。 */
  objAt: (cell: Cell) => number;
}

/**
 * 点地放置的预检:点一格 ⇒ 要么给出与键盘 Q 同形的请求(目标格取**点击格**),要么说清为什么不发。
 *
 * 检查顺序固定:未联机 > 没有自己 > 手上没东西 > 世界外 > 太远 > 有实体 > 有物件。
 * ⚠️ 这只是预检:服务端(世界内 / 该格空 / 无实体)才是裁决者;客户端读到的实体位置可能比服务端晚一拍,
 * 所以预检放行 ≠ 一定放得下,被拒时回执(`describeActionResult`)会把服务端的原因原样显示。
 */
export function placeTapAt(view: PlaceAtView, cell: Cell): PlaceTapOutcome {
  const spec = ACTION_KEYS.q;
  /* 站位含 NaN / 无穷等同于「快照里还没有自己」:算不出距离,也就没法判「太远」。 */
  const me = view.me !== null && Number.isFinite(view.me.x) && Number.isFinite(view.me.y) ? view.me : null;
  const gate = gateOf(TAP_PLACE_LABEL, view.connected, me, view.heldItemId);
  if (typeof gate === 'string') return { send: false, reason: gate };
  /* 非整数 / NaN / 无穷的格子不是格子 ⇒ 与负数同一句「世界外」,理由里不带坐标(带了就会漏出 NaN)。 */
  const outside = !Number.isInteger(cell.x) || !Number.isInteger(cell.y) || cell.x < 0 || cell.y < 0
    || (view.worldCells !== null && (cell.x >= view.worldCells || cell.y >= view.worldCells));
  if (outside) return { send: false, reason: `${TAP_PLACE_LABEL} ✗ 那一格在世界外` };
  const d = Math.hypot(cell.x + 0.5 - gate.x, cell.y + 0.5 - gate.y);
  if (d > TAP_PLACE_REACH) {
    return { send: false, reason: `${TAP_PLACE_LABEL} ✗ 那一格太远(${d.toFixed(1)} 格,上限 ${TAP_PLACE_REACH} 格)` };
  }
  const who = view.entityAt(cell);
  if (who !== null) return { send: false, reason: `${TAP_PLACE_LABEL} ✗ 那一格站着「${who}」` };
  if (view.objAt(cell) > 0) return { send: false, reason: `${TAP_PLACE_LABEL} ✗ 那一格已经有东西了` };
  return {
    send: true,
    cell: { x: cell.x, y: cell.y },
    request: { action: spec.action, x: cell.x, y: cell.y, itemId: view.heldItemId },
  };
}

/**
 * ★ WS-FND-482:点击格上站着谁(`PlaceAtView.entityAt` 的纯部分,装配根把玩家 / 野怪 / Boss 的名字与线上坐标喂进来)。
 * 线上坐标是格角,所属格始终是 `floor(x), floor(y)`(与 `stage/ground_height.ts#groundItemZ` 同口径;负坐标向下取整,不是截断);
 * 非有限坐标不匹配任何格;同格多个 ⇒ 取表里排在前面的。
 */
export function occupantNameAt(cell: Cell, list: readonly { x: number; y: number; name: string }[]): string | null {
  for (const e of list) {
    if (Number.isFinite(e.x) && Number.isFinite(e.y) && Math.floor(e.x) === cell.x && Math.floor(e.y) === cell.y) return e.name;
  }
  return null;
}

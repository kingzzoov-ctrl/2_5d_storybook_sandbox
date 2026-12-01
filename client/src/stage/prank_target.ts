/**
 * 触屏「整蛊」入口的纯函数(WS-FND-242,G10 剩余项):node 里可测。
 *
 * ## 为什么需要它
 * 整蛊玩具(221..255)走 `USE_ITEM`,服务端**必须**带 `targetId`(缺目标不退回「对自己用」,见 `net/actions/use_item.ts`:
 * 那会让一次报文失误变成自伤),而客户端的 `useItem` 此前只传 `itemId` ⇒ 整蛊在键盘 T 上发出去也会被服务端拒,手机上更是没有入口。
 * 本模块做四件事:认出「手里是整蛊玩具、半径内有别的玩家」、给提示卡一句话、给点击一个目标、
 * (★ WS-FND-245)把目标映射成键盘 T 的 `USE_ITEM` 入参(`useItemInputOf`)。
 * 真正发 `USE_ITEM` 是 `main.ts` 的事(走 `ActionEntry.useItem`,与献祭同一个出口,不新增动作);
 * 触屏点提示卡(242)与键盘 T(245)读的是同一个 `prankNow()`,两边不会各判一遍而漂开。
 *
 * ## 为什么客户端带一张 35 行的半径表
 * 作用半径只在服务端 `prank/toys.ts`;客户端从不 import `server/`;`shared/**` 是冻结层不能加。
 * 提示若不看半径,玩家会对着够不着的人点整蛊、被服务端拒(`OUT_OF_RANGE`)。
 * 所以这里抄一份,判据 WS-FND-242 把它与服务端玩具表逐项对账 —— 表一旦漂开,判据就红。
 *
 * ## 有意不做的
 * - 不判「是不是队友 / 对方有没有开和平盾」:客户端没有这两份真值(队伍归属与盾开关只在服务端),
 *   猜出来的提示比没有提示更糟;这两种拒绝由服务端回执(`actionResult`)告诉玩家。
 * - 手持物以「最近碰过的那件」为准(`lastItemId`,与键盘 T 同一口径),不是快照里的 `heldItemId`(目前恒 0)。
 *
 * ## 坐标口径
 * 自己与别人的位置都用权威快照里的坐标(`telegraphCenterOf` / `state.players`),
 * 与服务端 `hostPositionOf` 比的是同一套数。
 */

import { ITEM_BY_ID } from '../../../shared/constants/items.ts';

/** 一个可被整蛊的目标。 */
export interface PrankTarget {
  id: string;
  /** 显示名;没起过名(空串或等于 id)⇒ 「旅人」,与血条同口径。 */
  name: string;
  toyId: number;
  /** 与自己的欧氏距离(格)。 */
  dist: number;
}

/** 35 件整蛊玩具的作用半径(格);半径 0 = 穿戴件(239 / 244),不是「对别人用」的玩具。与服务端 `prank/toys.ts` 对账见 FND242-1。 */
export const PRANK_TOY_RADIUS: ReadonlyMap<number, number> = new Map<number, number>([
  [221, 1], [222, 1.4], [223, 4], [224, 6], [225, 0.8], [226, 1], [227, 5], [228, 2.5], [229, 4], [230, 0.5],
  [231, 0.5], [232, 1.5], [233, 1], [234, 1], [235, 2], [236, 1.5], [237, 1], [238, 4], [239, 0], [240, 6],
  [241, 3], [242, 8], [243, 3], [244, 0], [245, 4], [246, 6], [247, 6], [248, 6], [249, 5], [250, 4],
  [251, 8], [252, 7], [253, 24], [254, 7], [255, 32],
]);

/**
 * 手里是整蛊玩具、且别的玩家在它的作用半径内(含边界)⇒ 返回离得最近的那位;否则 `null`。
 * 距离相同取先出现的;自己不算;坐标不是有限数的人被忽略(不挡住后面的);自己的位置不是有限数 ⇒ `null`(不知道在哪时不猜)。
 */
export function nearestPrankTarget(
  toyId: number,
  selfId: string,
  x: number,
  y: number,
  players: readonly { id: string; name: string; x: number; y: number }[],
): PrankTarget | null {
  const radius = PRANK_TOY_RADIUS.get(toyId);
  if (radius === undefined || !(radius > 0)) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best: PrankTarget | null = null;
  for (const p of players) {
    if (p.id === selfId) continue;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d > radius) continue;
    if (best === null || d < best.dist) {
      best = { id: p.id, name: p.name === '' || p.name === p.id ? '旅人' : p.name, toyId, dist: d };
    }
  }
  return best;
}

/**
 * ★ WS-FND-245:键盘 T 落到 `USE_ITEM` 分支时的入参(`main.ts` 的 `useItem` 端口调它)。
 * 有整蛊目标 ⇒ 带 `targetId`;没有 ⇒ **整个键不出现**(不写 `targetId: undefined`:理由见 `useItemRequest`,
 * 线上会多出 `"targetId":null`,服务端也只认「非空字符串」或「没有这个键」两种形态)。
 * 目标由调用方用 `nearestPrankTarget` 选好再交进来(与提示卡读同一个 `prankNow()`),所以这里不再重判半径、不碰坐标:
 * 手里不是整蛊玩具 / 半径内没人 / 拿不到权威位置 ⇒ 目标是 `null` ⇒ 与修前逐位相同。
 */
export function useItemInputOf(itemId: number, target: PrankTarget | null): { itemId: number; targetId?: string } {
  return target === null ? { itemId } : { itemId, targetId: target.id };
}

/** 提示卡那一行(`null` ⇒ 空串 = 不显示)。点提示卡就是整蛊,所以文案不分键盘 / 触屏。 */
export function prankHintLine(target: PrankTarget | null): string {
  if (target === null) return '';
  const toy = ITEM_BY_ID.get(target.toyId)?.name ?? `物品 ${target.toyId}`;
  return `点这里用「${toy}」整蛊「${target.name}」`;
}

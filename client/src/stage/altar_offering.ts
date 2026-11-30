/**
 * 触屏「使用祭品」入口的纯函数(WS-FND-233,G10 剩余项):node 里可测。
 *
 * ## 为什么需要它
 * 召唤 Boss 的服务端链路(`WS-FND-224`)只认「站在自己群系的祭坛 4 格内,对祭品按使用」。
 * 键盘上有 T(用「最近物品」),手机上没有键,玩家走到祭坛旁既不知道要做什么、也没有地方可点。
 * 本模块只做三件事:认出「背包里有哪件祭品、玩家站在它自己的祭坛旁」、给提示卡一句话、给点击一个目标。
 * 真正发 `USE_ITEM` 是 `main.ts` 的事(走 `ActionEntry.useItem`,与键盘 T 同一个出口,不新增动作)。
 *
 * ## 为什么客户端带一张 8 行的表
 * 下行里没有祭坛;`shared/**` 是冻结层;`overworld()` 是整张主世界的生成器,不该进客户端包。
 * 所以这里抄八座祭坛的坐标,判据 WS-FND-233 把它与世界设计表、内容表 `BOSS_LIST` 逐项对账 ——
 * 表一旦与服务端漂开(提示说能献、服务端说不在祭坛旁),判据就红。
 *
 * ## 坐标口径
 * 玩家位置用权威刚体坐标直接与祭坛格坐标比欧氏距离,与服务端 `useOffering` 比的是同一套数。
 */

import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';

/** 一座祭坛:哪件祭品、召唤谁、祭坛在哪(格坐标,与世界设计表 `ALTARS` 一致)。 */
export interface AltarPlace {
  offeringId: number;
  bossId: string;
  x: number;
  y: number;
}

/** 提示半径(格,含边界)。与服务端 `WorldSim.ALTAR_USE_RADIUS` 同值,判据 FND233-2 互锁。 */
export const ALTAR_USE_RANGE = 4;

/** 八座祭坛,按祭品号升序。与世界设计表 / 内容表的对账见判据 FND233-1。 */
export const ALTAR_PLACES: readonly AltarPlace[] = [
  { offeringId: 734, bossId: 'boss_jelly_king', x: 212, y: 312 },
  { offeringId: 735, bossId: 'boss_beaver_mecha', x: 84, y: 270 },
  { offeringId: 736, bossId: 'boss_fox_kitsune', x: 282, y: 72 },
  { offeringId: 737, bossId: 'boss_crab_kraken', x: 104, y: 416 },
  { offeringId: 738, bossId: 'boss_scorpion_pharaoh', x: 440, y: 276 },
  { offeringId: 739, bossId: 'boss_ginger_troll', x: 306, y: 440 },
  { offeringId: 740, bossId: 'boss_sky_whale', x: 412, y: 100 },
  { offeringId: 741, bossId: 'boss_chronos_colossus', x: 402, y: 396 },
];

/**
 * 背包里有这件祭品、且玩家站在它**自己**的祭坛旁(`range` 格内,含边界)⇒ 返回那座祭坛;否则 `null`。
 * 祭品只认自己群系的祭坛(与服务端一致);背包里有几件祭品、站得离几座祭坛近,取离得最近的,平局取先出现的。
 * 玩家位置或范围不是有限数 ⇒ `null`(不知道玩家在哪时不猜:猜出来的提示会让玩家对着空地点献祭)。
 */
export function nearestAltarOffering(
  bag: readonly { id: number; count: number }[],
  x: number,
  y: number,
  range: number = ALTAR_USE_RANGE,
): AltarPlace | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(range)) return null;
  let best: AltarPlace | null = null;
  let bestD = Infinity;
  for (const p of ALTAR_PLACES) {
    if (!bag.some((b) => b.id === p.offeringId && b.count > 0)) continue;
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= range && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** 提示卡那一行(`null` ⇒ 空串 = 不显示)。点提示卡就是献祭,所以文案不分键盘 / 触屏。 */
export function offeringHintLine(place: AltarPlace | null): string {
  if (place === null) return '';
  const name = BOSS_BY_ID.get(place.bossId)?.name ?? place.bossId;
  return `点这里献上祭品,召唤「${name}」`;
}

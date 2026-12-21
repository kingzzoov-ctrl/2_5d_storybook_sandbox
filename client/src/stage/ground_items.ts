/**
 * 地面掉落物的客户端半边(WS-FND-228,G13):纯函数,node 里可测。
 *
 * ## 为什么需要它
 * 服务端(WS-FND-227)把玩家视野内的掉落物下发成 `{t:'ground', items:[[物品号, 件数, x, y], …]}`。
 * 没有这一半,地上 3 件和拾完 0 件在屏幕上一个像素都没差(真浏览器取证),玩家既不知道有东西,
 * 也不知道要走近去按拾取。本模块只做三件事:解帧、算立牌计划、算「够得着的最近一堆」与提示文案。
 * 摆到场景里 / 接键位是 `three/boot.ts` 与 `main.ts` 的事(它们有注入验证判据)。
 *
 * ## 坐标口径
 * 与野怪 / 玩家立牌同一套:线上给的是格角坐标,立牌画在 +0.5(格心);判距用线上坐标直接比,
 * 与服务端 `PICKUP_RADIUS` 比的也是同一套数(物理刚体坐标)。
 */

import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { cellIndexFromId } from './assembly_math.ts';

/** 线上的一堆地面物品(服务端 `groundItemsOf` 的一项)。 */
export interface GroundItemWire {
  itemId: number;
  count: number;
  x: number;
  y: number;
}

/** 单帧最多收几堆(渲染预算)。与服务端 `RoomRuntime.GROUND_FRAME_MAX` 同值,判据 FND228-1 互锁。 */
export const GROUND_WIRE_MAX = 64;
/** 够得着的半径(格,含边界)。与服务端 `actions/material.ts#PICKUP_RADIUS` 同值,判据 FND228-3 互锁:不一致 ⇒ 提示说能捡、按下去被拒。 */
export const GROUND_PICKUP_RADIUS_CELLS = 2;
/** 拾取键(`KeyboardEvent.key`,小写);判据 FND228-3 要求键位表里它真的是 `PICKUP_ITEM`。 */
export const GROUND_PICKUP_KEY = 'f';
/**
 * 图集里没有图的掉落物(怪的掉落里 751..753 三种抽象奖励)用它的图兜底:
 * 513 分类图标储物箱。「没图就不画」会让玩家看不到那堆东西,比画一个箱子更糟。
 */
export const GROUND_FALLBACK_ITEM_ID = 513;

const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * 解一帧地面下行。形状全对才收;**任何一行不对整帧作废**(返回 `null`,由调用方留痕):
 * 悄悄丢掉坏行 = 屏幕上少画几件、而没有任何东西会红。超过 `GROUND_WIRE_MAX` 堆只取前面的。
 * 不是地面帧(`t` 不是 `'ground'`)也返回 `null`。
 */
export function parseGroundFrame(raw: unknown): GroundItemWire[] | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const f = raw as { t?: unknown; items?: unknown };
  if (f.t !== 'ground' || !Array.isArray(f.items)) return null;
  const rows: unknown[] = f.items.slice(0, GROUND_WIRE_MAX);
  const out: GroundItemWire[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 4) return null;
    const [itemId, count, x, y] = row as unknown[];
    if (!isPosInt(itemId) || !isPosInt(count) || !isFiniteNum(x) || !isFiniteNum(y)) return null;
    out.push({ itemId, count, x, y });
  }
  return out;
}

/** 一条地面立牌计划(纯数据;摆放由装配层做)。 */
export interface GroundSpritePlan {
  /** 立牌的稳定键:只取决于内容与出现的先后 ⇒ 同样的表不会让立牌每帧重建。 */
  key: string;
  itemId: number;
  count: number;
  x: number;
  y: number;
  /** 图集格下标(图集里没有这件 ⇒ 兜底图标的格)。 */
  atlasCell: number;
}

/** 地面表 → 立牌计划。同一点同一物品的几堆靠「第 n 堆」后缀区分,键不撞。 */
export function planGroundSprites(list: readonly GroundItemWire[]): GroundSpritePlan[] {
  const fallback = cellIndexFromId(GROUND_FALLBACK_ITEM_ID);
  const seen = new Map<string, number>();
  return list.map((g) => {
    const base = `${g.itemId}@${g.x},${g.y}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const own = cellIndexFromId(g.itemId);
    return {
      key: n === 0 ? base : `${base}#${n}`,
      itemId: g.itemId,
      count: g.count,
      x: g.x,
      y: g.y,
      atlasCell: own >= 0 ? own : fallback,
    };
  });
}

/**
 * 离 `(x, y)` 最近、且在 `radius`(含边界)以内的一堆;玩家位置或半径不是有限数 ⇒ `null`
 * (不知道玩家在哪时不猜:猜出来的提示会让玩家对着空气按拾取)。平局取先出现的。
 */
export function nearestGroundItem(
  list: readonly GroundItemWire[],
  x: number,
  y: number,
  radius: number = GROUND_PICKUP_RADIUS_CELLS,
): GroundItemWire | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return null;
  let best: GroundItemWire | null = null;
  let bestD = Infinity;
  for (const g of list) {
    const d = Math.hypot(x - g.x, y - g.y);
    if (d <= radius && d < bestD) {
      best = g;
      bestD = d;
    }
  }
  return best;
}

/** HUD 提示卡那一行(`null` ⇒ 空串 = 不显示)。触屏点提示卡就是拾取,键盘按 F。 */
export function groundHintLine(item: GroundItemWire | null, coarsePointer: boolean): string {
  if (item === null) return '';
  const name = ITEM_BY_ID.get(item.itemId)?.name ?? `物品 ${item.itemId}`;
  const qty = item.count > 1 ? `×${item.count}` : '';
  if (coarsePointer && item.count > 1) {
    return `每次拾取最多1件｜地上${item.count}件 ${name}`;
  }
  return coarsePointer
    ? `点这里拾取「${name}」${qty}`
    : `按 ${GROUND_PICKUP_KEY.toUpperCase()} 拾取「${name}」${qty}`;
}

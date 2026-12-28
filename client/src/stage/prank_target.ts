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
import { groundHintLine, nearestGroundItem, type GroundItemWire } from './ground_items.ts';
import { nearestAltarOffering, offeringHintLine, type AltarPlace } from './altar_offering.ts';

/** 一个可被整蛊的目标。 */
export interface PrankTarget {
  id: string;
  /** 显示名;没起过名(空串或等于 id)⇒ 「旅人·id 后四位」,与头顶名牌同口径(人一多才分得清要整蛊谁)。 */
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
      best = { id: p.id, name: p.name === '' || p.name === p.id ? `旅人·${p.id.slice(-4)}` : p.name, toyId, dist: d };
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

/* ═══ ★ WS-FND-257:提示卡与点击的唯一决策 ═══
 *
 * ## 修前的毛病
 * 提示卡(`main.ts` 的 `gameHud.update`)与点击(`onPrompt`)各判了一遍:
 * 卡片的 NPC / 地面 / 祭坛三项读 `paintStatus` 的 `pos`(预测器的**预测位置**),整蛊与点击四项读 `telegraphCenterOf`(**权威位置**)。
 * 优先级两边本来一致(说话 → 拾取 → 献祭 → 整蛊),所以不是「点击有意先让位」;差在位置口径 ——
 * 预测位置在被挡住 / 回弹时会与权威位置差出一两格,卡片写「整蛊」(预测位置在 NPC 半径外)的同一帧,
 * 点击却发 `NPC_TALK`(权威位置在 NPC 半径内)。两边都不报错,屏幕上只是「写的和做的不是一件事」。
 *
 * ## 修后
 * 位置只有一个(`center` = 权威位置),四项判定、卡片文案、点击动作一次算出 `{ text, action }`;
 * `main.ts` 卡片读 `.text`、点击读 `.action`,不再各判一遍。键盘 T 的 NPC 分支也读它(`action.kind === 'talk'`)。
 * 纯函数、零 DOM:NPC 的「够不够近」住在 `three/boot.ts#nearbyNpc`,而 `stage` 不能依赖 `three`,所以以 `npcAt` 注入。
 */

/** 点提示卡会做的那一件事(`none` = 卡片不显示、点了也不发东西)。 */
export type PromptAction =
  | { kind: 'talk'; npcId: string; npcName: string }
  | { kind: 'pickup'; item: GroundItemWire }
  | { kind: 'offer'; place: AltarPlace }
  | { kind: 'prank'; target: PrankTarget }
  | { kind: 'none' };

/** 决策结果:卡片上写什么(`text`)与点它发什么(`action`)必然成对出现。 */
export interface PromptDecision {
  text: string;
  action: PromptAction;
}

/** 决策的全部入参;位置只有一个(`center`),四项判定都用它。 */
export interface PromptInput {
  /** 权威位置;`null` ⇒ 不知道在哪,不猜(一律 `none`)。 */
  center: { x: number; y: number } | null;
  /** 在 `(x, y)` 附近的 NPC(调用方传 `three/boot.ts#nearbyNpc`;stage 不能依赖 three,所以注入)。 */
  npcAt: (x: number, y: number) => { id: string; name: string } | null;
  /** 说话键(小写,如 `t`),只用于键盘文案。 */
  talkKey: string;
  groundList: readonly GroundItemWire[];
  bag: readonly { id: number; count: number }[];
  /** 手持物(最近碰过的那件),整蛊用。 */
  heldItemId: number;
  selfId: string;
  players: readonly { id: string; name: string; x: number; y: number }[];
  coarsePointer: boolean;
}

/**
 * 提示卡与点击的唯一决策:优先级 说话 → 拾取 → 献祭 → 整蛊 → 没有,先中先得。
 * 位置只认 `center`(权威位置):`null` / 非有限数 ⇒ 一律 `none` 且**不去问 NPC**(不知道在哪时不猜)。
 * `text` 与 `action` 在同一个分支里成对写出,所以「写的是整蛊、点下去发的是说话」这种组合在构造上就不存在。
 */
export function decidePrompt(input: PromptInput): PromptDecision {
  const c = input.center;
  if (c === null || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return { text: '', action: { kind: 'none' } };

  const npc = input.npcAt(c.x, c.y);
  if (npc !== null) {
    return {
      text: input.coarsePointer
        ? `点这里与「${npc.name}」说话`
        : `按 ${input.talkKey.toUpperCase()} 与「${npc.name}」说话`,
      action: { kind: 'talk', npcId: npc.id, npcName: npc.name },
    };
  }

  const item = nearestGroundItem(input.groundList, c.x, c.y);
  if (item !== null) {
    return { text: groundHintLine(item, input.coarsePointer), action: { kind: 'pickup', item } };
  }

  const place = nearestAltarOffering(input.bag, c.x, c.y);
  if (place !== null) {
    return { text: offeringHintLine(place), action: { kind: 'offer', place } };
  }

  const target = nearestPrankTarget(input.heldItemId, input.selfId, c.x, c.y, input.players);
  if (target !== null) {
    return { text: prankHintLine(target), action: { kind: 'prank', target } };
  }

  return { text: '', action: { kind: 'none' } };
}

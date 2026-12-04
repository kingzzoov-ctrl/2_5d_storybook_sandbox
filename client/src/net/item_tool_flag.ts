/**
 * 「这件物品是不是工具」的客户端读口(WS-FND-332,G38 的客户端半边)。
 *
 * ## 为什么需要它
 * 主线第 2 步在服务端只认 `ItemCategory.TOOL`(`server/src/quests/mainline.ts#isTool`):合成了精刨松木板(#151,REFINED)不推进,
 * 合成了暖松石刃斧(#201,TOOL)才推进。合成回执的人话(`action_entry.ts#describeEntryReceipt`)要在这种场合说一句「这件不是工具」,
 * 就得在客户端知道产物的类别;客户端本来就读得到冻结内容表,不需要改服务端,也不需要改协议。
 *
 * ## 为什么单开一个文件,而不是放进别的 net 模块
 * - `action_entry.ts` 零 import(「判定不依赖任何东西」的纪律,332-11 钉着),类别信息只能由调用方以入参递进去;
 * - `mainline_feedback.ts` 也钉着零 import(WS-FND-311 的最后一条断言),不能往里加对内容表的引用,更不能放宽那条断言。
 * `net/` 下已有多个文件 import `shared`(`attack_feedback.ts` 引内容表等),所以本文件不新增任何跨目录依赖边(WS-FND-244 的边表不变)。
 *
 * ## 口径
 * 与服务端 `isTool` 同一条:内容表里该 id 的 `category === ItemCategory.TOOL`。服务端不能 import 客户端,所以这里再写一份;口径变了要两处一起改。
 * 与服务端不同的一点:**不认识的物品给 `undefined`,不是 `false`**——不知道是不是工具就不替它说「不是工具」(332-4 / 332-6 钉着)。
 */

import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { ItemCategory } from '../../../shared/types/entities.ts';

/** 工具 ⇒ `true`;内容表里的非工具 ⇒ `false`;非整数 / 内容表里没有 ⇒ `undefined`。 */
export function toolFlagOf(itemId: number): boolean | undefined {
  if (typeof itemId !== 'number' || !Number.isInteger(itemId)) return undefined;
  const def = ITEM_BY_ID.get(itemId);
  if (def === undefined) return undefined;
  return def.category === ItemCategory.TOOL;
}

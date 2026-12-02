/**
 * 炼金材料解析器(WS-FND-253):让「炼出来的奇物」也能当材料。
 *
 * ## 为什么需要它
 * 内容表 `ITEM_BY_ID` 只认手册里的 329 件物品,而未知路线炼出的奇物 id 是
 * `FORGED_ITEM_ID_BASE + fnv1a32(recipeHash) % SPAN`(`forge_jobs.ts`),不在表里。
 * 修前门禁、标签收集、数值算法、提示词四处都只查内容表,奇物当材料会被当成「未知物品」直接拒。
 *
 * ## 取舍
 * - `shared/**` 是冻结层,`itemName / itemTags / itemValue` 不动;反查以**可选**的 `MaterialResolver`
 *   注入,落在 `alchemy/**`。
 * - 内容表优先:id 在表里就一定用表里的名字 / 标签 / 价值,解析器永远碰不到内容表 id,
 *   所以解析器不会改变任何既有物品的行为。
 * - 不注入解析器 ⇒ 每一处都走原来的路径,输出与修前逐位相同。
 * - 本文件是叶子:只依赖内容表,不依赖 `index.ts` / `cache.ts` / `forge_jobs.ts`,不引入文件环。
 */

import { ITEM_BY_ID, itemName } from '../../../shared/constants/items.ts';

/** 一件材料对炼金算法可见的全部信息。 */
export interface MaterialInfo {
  name: string;
  tags: readonly string[];
  /** 价值分:参与 T_eff 幂平均,必须 > 0 才算得了;≤ 0 会被门禁当「非材料」拦下。 */
  value: number;
}

/**
 * 内容表之外的 id 查名字 / 标签 / 价值;认不得就回 `undefined`。必须是纯读、同步。
 *
 * 可选的 `many`(WS-FND-275)是**批量口**:一次传入一批 id,返回「认得的 id → 信息」,认不得的不在结果里。
 * 它存在的理由是单件口每次调用都可能付一次 O(配方数) 的建索引成本(奇物解析器,见 `oddity.ts`),
 * 一批 N 件奇物逐件问就付 N 次;批量口让整批共用一次。语义必须与「对批里每个 id 各调一次单件口」逐项相等。
 * 没有 `many` 的解析器(手搓桩)照旧逐件问,见 `materialInfosOf`。
 */
export interface MaterialResolver {
  (itemId: number): MaterialInfo | undefined;
  many?(itemIds: readonly number[]): Map<number, MaterialInfo>;
}

/** 先查内容表,再问解析器;都不认 ⇒ `undefined`。 */
export function materialInfoOf(itemId: number, resolver?: MaterialResolver): MaterialInfo | undefined {
  const def = ITEM_BY_ID.get(itemId);
  if (def !== undefined) return { name: def.name, tags: def.tags, value: def.value };
  return resolver?.(itemId);
}

/**
 * `materialInfoOf` 的批量版(WS-FND-275):对批里每个 id,内容表优先,内容表之外的整批一次交给解析器。
 * 返回「认得的 id → 信息」,认不得的不在结果里;重复 id 只出现一次;空批 ⇒ 空表。
 * 解析器有 `many` ⇒ 整批只调它一次;没有 ⇒ 逐件调单件口(与逐件 `materialInfoOf` 逐项相等)。
 * 内容表命中的 id 不会被递给解析器,所以全是内容表物品的批不会触发任何配方库读取。
 */
export function materialInfosOf(itemIds: readonly number[], resolver?: MaterialResolver): Map<number, MaterialInfo> {
  const out = new Map<number, MaterialInfo>();
  const rest: number[] = [];
  for (const id of new Set(itemIds)) {
    const def = ITEM_BY_ID.get(id);
    if (def !== undefined) out.set(id, { name: def.name, tags: def.tags, value: def.value });
    else rest.push(id);
  }
  if (resolver === undefined || rest.length === 0) return out;
  if (resolver.many !== undefined) {
    for (const [id, info] of resolver.many(rest)) out.set(id, info);
  } else {
    for (const id of rest) {
      const info = resolver(id);
      if (info !== undefined) out.set(id, info);
    }
  }
  return out;
}

/** 材料名;都不认时与 `itemName` 同口径(`未知物品#id`)。 */
export function materialNameOf(itemId: number, resolver?: MaterialResolver): string {
  return materialInfoOf(itemId, resolver)?.name ?? itemName(itemId);
}

/**
 * 给解析器套一层「本次调用内」的记忆:一次门禁 / forge 会对同一个 id 问很多次(未知判定、标签、
 * 价值、名字),奇物解析要扫配方库,不记忆就是 k × 十几次全表扫描。记忆只活在返回的闭包里,
 * 不跨调用 ⇒ 配方库后来新增的行下一次调用就看得见。不给解析器 ⇒ 仍是 `undefined`(缺省路径不变)。
 */
export function memoResolver(resolver?: MaterialResolver): MaterialResolver | undefined {
  if (resolver === undefined) return undefined;
  const seen = new Map<number, MaterialInfo | undefined>();
  return (itemId) => {
    if (seen.has(itemId)) return seen.get(itemId);
    const info = resolver(itemId);
    seen.set(itemId, info);
    return info;
  };
}

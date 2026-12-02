/**
 * 奇物解析器(WS-FND-253):配方库行 → 奇物当材料时的名字 / 标签 / 价值。
 *
 * ## 数据从哪来(全部是既有口径,没有新造算法)
 * 奇物 id 是 `forgedItemIdOf(recipe_hash)`(`forge_jobs.ts`),它的配方行在 `RecipeStore` 里:
 *   - 名字:`item_name`,玩家在炼成时看到的就是它;
 *   - 标签:这件奇物的**输入材料标签的并集**(`recipe_hash` 本身就是输入 id 串,如 `108_112`)
 *     ∪ `productTags(schema)` ∪ 内容表里 AI 奇物一贯带的「奇物」tag。
 *     这与 `forge()` 当初喂给化学反应判定的 `[...collectTags(materialIds), ...productTags(schema)]` 同口径,
 *     所以载体 / 机制两维不会凭空消失,门禁对「奇物 + 一件材料」的亲和度判定与炼它时是连续的;
 *   - 价值:输入材料价值的 `effectiveValue`(幂平均 × k 协同乘子,`attributes.ts` 第一步的 T_eff)取整。
 *     它恒 > 0(输入都是价值 > 0 的材料),所以奇物不会被门禁当成 NON_ALCHEMABLE 的「开关件」。
 *
 * ## 反查与撞号
 * `fnv1a32` 在 SQL 里算不出来,所以按奇物 id 找配方只能「列键 → 逐个派生 id → 比对」(`RecipeStore.recipeKeys`)。
 * 派生 id 只有约 10 亿个槽位,两个不同配方会撞同一个 id(3 件组合下实测每百万对约 1000 对,见 253 的头注)。
 * 撞号时**谁先入库谁拥有这个 id**:`created_at` 最早者胜,时间相同取 `recipe_hash` 字典序最小者。
 * 选它而不是单纯「字典序最小」,是因为后者会让一个后入库的小 hash 抢走早已在玩家背包里的奇物身份;
 * 「先到先得」下既有奇物的名字永远不变,新来的撞号配方只是认成老的那件。
 * 判定是纯函数(`oddityIdIndex`),与 `recipeKeys()` 的返回顺序无关。
 *
 * ## 认不出就不认
 * 配方行缺失 / schema 坏 / 输入 id 串不合法 / 输入里有认不出的材料 / 链太深 ⇒ 回 `undefined`,
 * 门禁照旧按「未知物品」拒:宁可不放行,也不拿一个残缺的名字 / 空标签 / 0 价值去烧 LLM。
 *
 * 本文件只读配方库:不建表、不写库、不动计数。
 */

import { ALCHEMY_MAX_INPUTS, ALCHEMY_MIN_INPUTS, type LLMAlchemyOutputSchema } from '../../../shared/types/alchemy.ts';
import { effectiveValue } from './attributes.ts';
import type { RecipeKey, RecipeStore } from './cache.ts';
import { FORGED_ITEM_ID_BASE, forgedItemIdOf } from './forge_jobs.ts';
import { productTags } from './index.ts';
import { materialInfoOf, type MaterialInfo, type MaterialResolver } from './materials.ts';

/** 内容表里 AI 炼金奇物一贯带的 tag(`shared/constants/items.ts` 的 729 / 730 等)。 */
export const ODDITY_TAG = '奇物';

/** 「奇物的输入里还有奇物」最多追几层;防御撞号造成的环,正常玩法远到不了。 */
export const MAX_ODDITY_CHAIN_DEPTH = 6;

/** `a` 比 `b` 先到:`created_at` 更早,同刻取 `recipe_hash` 字典序更小。 */
function arrivedBefore(a: RecipeKey, b: RecipeKey): boolean {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at;
  return a.recipe_hash < b.recipe_hash;
}

/** 奇物 id → 拥有它的配方键。撞号按「先到先得」裁决,与输入顺序无关。 */
export function oddityIdIndex(keys: readonly RecipeKey[]): Map<number, RecipeKey> {
  const owner = new Map<number, RecipeKey>();
  for (const k of keys) {
    const id = forgedItemIdOf(k.recipe_hash);
    const cur = owner.get(id);
    if (cur === undefined || arrivedBefore(k, cur)) owner.set(id, k);
  }
  return owner;
}

/** `108_112` → `[108, 112]`;件数不在 2~4 或含非正整数 ⇒ `null`。 */
function inputIdsOf(hash: string): number[] | null {
  const parts = hash.split('_');
  if (parts.length < ALCHEMY_MIN_INPUTS || parts.length > ALCHEMY_MAX_INPUTS) return null;
  const ids: number[] = [];
  for (const p of parts) {
    if (!/^[1-9][0-9]*$/.test(p)) return null;
    ids.push(Number(p));
  }
  return ids;
}

/** 取 `productTags` 要读的四个字段;缺一个就当 schema 坏了。 */
function parseSchema(json: string): LLMAlchemyOutputSchema | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  const s = v as Partial<LLMAlchemyOutputSchema> | null;
  if (s === null || typeof s !== 'object') return null;
  const style = s.visual_style as Partial<LLMAlchemyOutputSchema['visual_style']> | undefined;
  if (
    typeof s.item_category !== 'string' || typeof s.primary_mechanic !== 'string'
    || typeof s.secondary_element !== 'string' || style === null || typeof style !== 'object'
    || typeof style.base_silhouette !== 'string'
  ) return null;
  return s as LLMAlchemyOutputSchema;
}

function resolveOddity(
  store: RecipeStore,
  index: ReadonlyMap<number, RecipeKey>,
  itemId: number,
  chain: ReadonlySet<number>,
): MaterialInfo | undefined {
  const key = index.get(itemId);
  if (key === undefined) return undefined;
  if (chain.has(itemId) || chain.size >= MAX_ODDITY_CHAIN_DEPTH) return undefined;

  const row = store.get(key.recipe_hash);
  if (row === undefined) return undefined;
  const schema = parseSchema(row.llm_schema_json);
  if (schema === null) return undefined;
  const inputIds = inputIdsOf(key.recipe_hash);
  if (inputIds === null) return undefined;

  const next = new Set(chain).add(itemId);
  const inputs: MaterialInfo[] = [];
  for (const id of inputIds) {
    const info = materialInfoOf(id) ?? resolveOddity(store, index, id, next);
    if (info === undefined || !(info.value > 0)) return undefined;
    inputs.push(info);
  }

  const tags = new Set<string>([ODDITY_TAG, ...productTags(schema)]);
  for (const info of inputs) for (const t of info.tags) tags.add(t);
  return {
    name: row.item_name,
    tags: [...tags].sort(),
    value: Math.max(1, Math.round(effectiveValue(inputs.map((i) => i.value)))),
  };
}

/**
 * 以配方库为数据源的奇物解析器。库不支持 `recipeKeys`(旧实现 / 手搓桩)⇒ 什么奇物都不认,与不注入等价。
 * 每次调用只列一次键(一次建好 id 索引),链上递归共用同一份索引。
 *
 * ★ WS-FND-275:另带批量口 `many`。单件口每次调用各付一次「列键 + 逐键 fnv1a32 建索引」(O(配方数)),
 * 背包里 N 件奇物逐件问就付 N 次;批量口整批只列一次键、只建一次索引,再对每个 id 走同一个 `resolveOddity`,
 * 所以撞号裁决 / 链深 / 认不出就不认都与单件口逐项相等(判据:`tests/WS-FND-275`)。
 * 整批里没有一个 ≥ `FORGED_ITEM_ID_BASE` 的 id ⇒ 一次键也不列(与单件口的早退同口径)。
 */
export function createOddityResolver(store: RecipeStore): MaterialResolver {
  const one = (itemId: number): MaterialInfo | undefined => {
    if (itemId < FORGED_ITEM_ID_BASE || store.recipeKeys === undefined) return undefined;
    return resolveOddity(store, oddityIdIndex(store.recipeKeys()), itemId, new Set());
  };
  const many = (itemIds: readonly number[]): Map<number, MaterialInfo> => {
    const out = new Map<number, MaterialInfo>();
    const odd = [...new Set(itemIds)].filter((id) => id >= FORGED_ITEM_ID_BASE);
    if (odd.length === 0 || store.recipeKeys === undefined) return out;
    const index = oddityIdIndex(store.recipeKeys());
    for (const id of odd) {
      const info = resolveOddity(store, index, id, new Set());
      if (info !== undefined) out.set(id, info);
    }
    return out;
  };
  return Object.assign(one, { many });
}

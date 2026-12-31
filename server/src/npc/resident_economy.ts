/**
 * 居民经济表(WS-FND-241):居民能合成什么、能吃什么。
 *
 * ## 配方:只列「居民凑得齐」的 18 件
 * 内核的 `recipes()` 只认 `{ recipeId, inputs, outputs }`,不带工作站。居民没有「站在工作台旁」这回事,
 * 所以这里不照搬玩家的工作站规则,只保证两条:
 *   1 输入全是居民自己拿得到的东西 —— 要么是居民采得到的自然物(`harvest_scan.ts` 排除了稀有物与要镐 / 铲的),
 *     要么是这张表里另一件产物(例如「空白描图纸卷」要用居民自己做的面粉);
 *   2 不含要留白槽的配方(`recipeAnyTag`):内核的配方没有「任选一件带某标签的材料」这种输入。
 * 输入与产出件数一律从内容表 `ITEM_BY_ID` 取,不抄一份 ⇒ 内容表改了配方,居民跟着变,不会漂开。
 * 表里没有的(黄铜锭 / 寒铁锭 / 秘银锭 / 红砖 …)是因为要稀有矿或要镐才采得到的原料,居民凑不齐。
 *
 * ## 食物:取舍,不是平衡裁决
 * 回复量是 (0,1] 里的「饥饿度减少量」(内核 `eatOne`:`hunger -= v`、`hp += v × 0.1`)。
 * 数值只按「生食 < 加工品 < 料理」排个序,没有手册依据;玩家料理的真实强度另有出处(`combat/cooking.ts`),
 * 居民这里不借用它的 buff 数值。整蛊锅(607..611)不给居民吃:它们是用来整人的,不是口粮。
 */
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import type { ItemStack } from './livingworld_types.ts';
import type { NpcRecipe } from './npc_sim.ts';

/** 居民凑得齐的产物号(升序)。新增一件要同时过 `tests/WS-FND-241` 的闭包判据。 */
const RESIDENT_RECIPE_OUTPUTS: readonly number[] = [
  151, 152, 154, 160, 161, 162, 163, 164, 165, 166, 167, 168, 170, 601, 602, 603, 604, 612,
];

function recipeOf(outId: number): NpcRecipe {
  const def = ITEM_BY_ID.get(outId);
  if (!Number.isSafeInteger(outId) || outId <= 0 || def === undefined || def.id !== outId || def.recipe === undefined) {
    throw new Error(`居民配方表:内容表里没有产物 ${outId} 的配方`);
  }
  // 原居民工序只支持确定的实料。不能将玩家留白槽的登记代表件当成实际用料。
  if (def.recipeAnyTag !== undefined) throw new Error(`居民配方表:产物 ${outId} 不是固定原方`);
  const inputs: ItemStack[] = Object.entries(def.recipe).map(([id, n]) => {
    const itemId = Number(id);
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || String(itemId) !== id ||
        !ITEM_BY_ID.has(itemId) || !Number.isSafeInteger(n) || n <= 0) {
      throw new Error(`居民配方表:产物 ${outId} 的原料无合法件数或编号`);
    }
    return Object.freeze({ itemId, count: n });
  });
  const count = def.output ?? 1;
  if (inputs.length === 0 || !Number.isSafeInteger(count) || count <= 0) {
    throw new Error(`居民配方表:产物 ${outId} 缺少合法扣发数量`);
  }
  // 现有作业端持同一目录和原配方引用；只读的著录对象不可被改写成另一份工序。
  return Object.freeze({
    recipeId: `craft_${outId}`,
    inputs: Object.freeze(inputs),
    outputs: Object.freeze([Object.freeze({ itemId: outId, count })]),
  });
}

if (new Set(RESIDENT_RECIPE_OUTPUTS).size !== RESIDENT_RECIPE_OUTPUTS.length) {
  throw new Error('居民配方表:原工序产物重复');
}
export const RESIDENT_RECIPES: readonly NpcRecipe[] = Object.freeze(RESIDENT_RECIPE_OUTPUTS.map(recipeOf));

/** 能吃的东西 → 回复量。 */
const RESIDENT_FOOD_VALUE: ReadonlyMap<number, number> = new Map([
  [121, 0.15], // 露水甜莓(生食)
  [122, 0.2], // 金秋蜜桃(生食)
  [164, 0.3], // 甜莓浓缩果酱
  [601, 0.4], // 暖心甜莓果茶
  [602, 0.5], // 黄金麦香厚吐司
  [603, 0.6], // 绯樱蜜桃果酱派
  [604, 0.5], // 星光萤火蘑菇汤
  [612, 0.4], // 冰爽薄荷净化饮
]);

/** 进食回复量;不能吃 / 不是整数物品号 ⇒ 0。 */
export function residentFoodValue(itemId: number): number {
  return RESIDENT_FOOD_VALUE.get(itemId) ?? 0;
}

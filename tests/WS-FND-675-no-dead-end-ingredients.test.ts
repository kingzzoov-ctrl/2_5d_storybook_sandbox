/**
 * WS-FND-675:预设合成配方「没有死端原料」判据(recfix 车道,判据 a)。
 *
 * 为什么有这条判据:内容表里 746 毛团 / 747 温泉橘 / 752 蓬松彩羽 / 753 稀有树种 是玩家能拿到的
 * 自然物(牧场日结、怪物掉落),可是没有任何一条配方用到它们 ⇒ 玩家背包里躺着一件「不知道拿来干什么」
 * 的材料。用户裁决是「不动结构,补配方」:只把死端原料并入**现有**配方,不加 `recipeAlt`、不改 `ItemDef`。
 *
 * 「原料」的口径:没有配方、没有留白槽,且属于自然物(`NATURAL`)或 701~710 的怪物 / Boss 战利品材料。
 * 终点产物(218 / 225 / 531 / 607~611 / 625~629 / 748~751 / 754)不是原料,不要求被别的配方使用,
 * 但它们的集合被**钉死**:本车道不碰它们(缺的是发放口或计数器,不是配方),集合变了就红,
 * 防止有人顺手改了而没有走裁决。
 *
 * 白名单只有两项,各自带理由,并且理由本身有断言(不是只写在注释里):
 *   - 125 滑溜香蕉:不进配方,但是整蛊料理的触发物(`combat/cooking.ts` 的 `prankTrigger: { 125: 2 }`);
 *   - 755 金币:货币,本来就不该有配方(`COIN_ITEM_ID`)。
 *
 * 期望值全部是本文件里的字面量,不从被测实现取。
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { COIN_ITEM_ID, ITEM_LIST, satisfiesAnyTagSlot } from '../shared/constants/items.ts';
import { FOODS } from '../server/src/combat/cooking.ts';

/** 白名单:id → 为什么它没有配方也不算死端。 */
const RAW_WHITELIST: Readonly<Record<number, string>> = {
  125: '整蛊料理触发物(prankTrigger 125×2),不走 recipe 键',
  755: '货币,不该有配方',
};

/** 被任何一条配方(确定件键或留白槽可顶替的件)用到的 id。 */
function usedByAnyRecipe(): Set<number> {
  const used = new Set<number>();
  for (const d of ITEM_LIST) {
    for (const k of Object.keys(d.recipe ?? {})) used.add(Number(k));
    for (const slot of d.recipeAnyTag ?? []) {
      for (const x of ITEM_LIST) if (satisfiesAnyTagSlot(x.id, slot)) used.add(x.id);
    }
  }
  return used;
}

/** 原料:无配方、无留白槽,自然物或 701~710 战利品材料。 */
function isRawMaterial(d: (typeof ITEM_LIST)[number]): boolean {
  if (d.recipe !== undefined || d.recipeAnyTag !== undefined) return false;
  return String(d.category) === 'NATURAL' || (d.id >= 701 && d.id <= 710);
}

const USED = usedByAnyRecipe();

test('FND675-1 每个原料(白名单除外)至少出现在一条配方里', () => {
  const offenders = ITEM_LIST
    .filter((d) => isRawMaterial(d) && RAW_WHITELIST[d.id] === undefined && !USED.has(d.id))
    .map((d) => `${d.id}${d.name}`);
  eq(offenders, [], '这些原料没有任何用途(死端)');
});

test('FND675-2 本轮补进去的四件(746 / 747 / 752 / 753)各自至少被一条配方使用', () => {
  for (const id of [746, 747, 752, 753]) {
    ok(USED.has(id), `${id} 仍是死端原料`);
  }
});

test('FND675-3 白名单两项确实不在任何配方里,且理由有凭据', () => {
  eq(Object.keys(RAW_WHITELIST).map(Number).sort((a, b) => a - b), [125, 755], '白名单只允许这两项');
  for (const [k, why] of Object.entries(RAW_WHITELIST)) {
    ok(why.length > 0, `${k} 的白名单理由不能为空`);
    ok(!USED.has(Number(k)), `${k} 已经被配方使用,白名单条目陈旧,请删掉`);
  }
  ok(
    FOODS.some((f) => f.prankTrigger !== undefined && f.prankTrigger[125] !== undefined),
    '125 的白名单理由是整蛊料理触发物,但 FOODS 里没有任何料理用 125 触发',
  );
  eq(COIN_ITEM_ID, 755, '755 的白名单理由是货币,但 COIN_ITEM_ID 不是 755');
});

test('FND675-4 非原料的终点产物集合钉死:本车道没有碰它们,也没有新增死端', () => {
  const endpoints = ITEM_LIST
    .filter((d) => d.recipe === undefined && d.recipeAnyTag === undefined && !isRawMaterial(d) && !USED.has(d.id))
    .map((d) => d.id);
  eq(
    endpoints,
    [218, 225, 531, 607, 608, 609, 610, 611, 625, 626, 627, 628, 629, 748, 749, 750, 751, 754],
    '终点产物集合变了:缺的是发放口 / 计数器,不是配方,先走裁决再改',
  );
});

report('WS-FND-675');

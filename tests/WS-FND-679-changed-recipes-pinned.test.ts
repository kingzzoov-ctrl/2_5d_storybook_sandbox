/**
 * WS-FND-679:被改动的五条配方钉死具体值,并钉住「并入的原料玩家真的拿得到」(recfix 车道,判据 c + e)。
 *
 * 为什么有这条判据:并入死端原料的前提是玩家能拿到它。若 752 / 753 没有掉落源、746 / 747 牧场没有产出,
 * 配方里多一个键只会把产物锁死,比「死端原料」更糟。所以这里同时钉:
 *   1 五件的新配方逐键逐量(字面量),工作站与产量不变;
 *   2 `matchRecipeByTags` 的真实行为:材料齐 ⇒ 扣的恰是新配方;缺新并入的那一件 ⇒ 拒,理由点名它;
 *   3 并入的四件原料各有真实来源(怪物掉落 / 牧场产出),来源由内容表与牧场表现算,不抄一份;
 *   4 五件都不在居民可做的 18 件里(WS-FND-241 钉着居民经济,不能被本车道悄悄改变)。
 *
 * 新配方都满足不变量:键都存在、件数为正整数、没有 0 件项、不含留白槽。
 * 期望值全部是本文件里的字面量,不从被测实现取。
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { ITEM_BY_ID, matchRecipeByTags } from '../shared/constants/items.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { resolveItemByName } from '../server/src/systems/ranch.ts';
import { RESIDENT_RECIPES } from '../server/src/npc/resident_economy.ts';

interface Pin {
  id: number;
  name: string;
  recipe: Record<number, number>;
  station: number;
  /** 本轮并入的原料 id。 */
  added: number;
}

/** 五件的新配方(字面量)。名字与工作站取基线原值,一并钉死,防止顺手改名 / 换站。 */
const PINS: readonly Pin[] = [
  { id: 613, name: '庆典三层奶油蛋糕', recipe: { 121: 4, 128: 2, 163: 4, 747: 1 }, station: 508, added: 747 },
  { id: 619, name: '溜冰鞋与护膝套', recipe: { 156: 2, 161: 1, 746: 1 }, station: 504, added: 746 },
  { id: 717, name: '晨露新芽魔杖', recipe: { 104: 3, 116: 2, 753: 1 }, station: 504, added: 753 },
  { id: 730, name: '疾风二段跳羽戒', recipe: { 117: 1, 157: 2, 752: 1 }, station: 504, added: 752 },
  { id: 733, name: '复苏天使羽毛笔', recipe: { 119: 2, 130: 1, 752: 1 }, station: 505, added: 752 },
];

test('FND679-1 五件的配方逐键逐量等于约定值,名字 / 工作站 / 产量不变', () => {
  for (const p of PINS) {
    const def = ITEM_BY_ID.get(p.id);
    ok(def !== undefined, `${p.id} 不在内容表`);
    eq(def!.recipe, p.recipe, `${p.id} 的 recipe`);
    eq(def!.name, p.name, `${p.id} 的名字不该变`);
    eq(def!.station, p.station, `${p.id} 的工作站不该变`);
    eq(def!.output, undefined, `${p.id} 的产量不该变(基线未写 output)`);
    eq(def!.recipeAnyTag, undefined, `${p.id} 不该带留白槽`);
  }
});

test('FND679-2 新配方满足不变量:输入都存在、件数为正整数、没有 0 件项', () => {
  for (const p of PINS) {
    for (const [k, n] of Object.entries(ITEM_BY_ID.get(p.id)!.recipe!)) {
      ok(ITEM_BY_ID.has(Number(k)), `${p.id} 的输入 #${k} 不存在`);
      ok(Number.isInteger(n) && n > 0, `${p.id} 的输入 #${k} 件数 ${n} 不是正整数`);
    }
  }
});

test('FND679-3 材料齐 ⇒ 恰好扣新配方;缺并入的那一件 ⇒ 拒绝并点名它', () => {
  for (const p of PINS) {
    const ok1 = matchRecipeByTags(p.id, { ...p.recipe });
    eq(ok1.ok, true, `${p.id} 材料齐时应能合成`);
    eq(ok1.consumed, p.recipe, `${p.id} 扣的应恰是新配方`);

    const lacking: Record<number, number> = { ...p.recipe };
    delete lacking[p.added];
    const bad = matchRecipeByTags(p.id, lacking);
    eq(bad.ok, false, `${p.id} 缺 #${p.added} 时必须合不成`);
    ok(
      (bad as { reason?: string }).reason?.includes(`#${p.added}`) === true,
      `${p.id} 缺料理由应点名 #${p.added},实际:${(bad as { reason?: string }).reason ?? '无'}`,
    );
  }
});

test('FND679-4 并入的四件原料各有真实来源:752 ← 彩虹陆行鸟、753 ← 大尾花栗鼠、746 / 747 ← 牧场', () => {
  const dropsOf = (mobId: string): Record<number, number> =>
    ((MOB_BY_ID.get(mobId) as unknown as { drops?: Record<number, number> } | undefined)?.drops) ?? {};
  ok(dropsOf('mob_chocobo')[752] !== undefined, '752 蓬松彩羽应由 mob_chocobo 掉落');
  ok(dropsOf('mob_squirrel')[753] !== undefined, '753 稀有树种应由 mob_squirrel 掉落');
  eq(resolveItemByName('毛团'), 746, '牧场产出「毛团」应解析为 746');
  eq(resolveItemByName('温泉橘'), 747, '牧场产出「温泉橘」应解析为 747');
});

test('FND679-5 五件都不在居民可做的 18 件里(居民经济不被悄悄改变)', () => {
  const residentOut = new Set(RESIDENT_RECIPES.flatMap((r) => r.outputs.map((o) => o.itemId)));
  eq(residentOut.size, 18, '居民配方应是 18 件(WS-FND-241 钉着)');
  for (const p of PINS) ok(!residentOut.has(p.id), `${p.id} 不应进居民配方`);
});

report('WS-FND-679');

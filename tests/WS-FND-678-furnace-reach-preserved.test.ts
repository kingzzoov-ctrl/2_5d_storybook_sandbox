/**
 * WS-FND-678:并入原料后,炉子的模板路线可达集合不退化(recfix 车道,判据「不破坏任何既有炉里能出的产物」)。
 *
 * 为什么有这条判据:炼金炉的「固定模板」路线(`use_alchemy_furnace.ts` 的 `templateProducerFor`)是
 * 「玩家投的这组材料恰好是某件产物的配方」才出该产物;一次只能投 2~4 件、不能含梦境露水 130,
 * 同配方多件产物取最小 id。给配方加一个键会改变件数与键集 ⇒ 可能让产物掉出炉子够得着的范围,
 * 也可能(件数变成 2~4 以内时)让它凭空进入。本车道要求:可达集合与基线逐位相同(142 件)。
 *
 * 实现说明:`templateProducerFor` 在 server 里是私有函数,这里照它的判别式复刻
 * (`matchRecipeByTags` 成功 ∧ 实际消耗与投入同表 ∧ 取最小 id)—— 复刻的是三行判别式,
 * 匹配本身仍走内容层同一份 `matchRecipeByTags`,不另写一份。
 * 炉子判别式变了而这里没跟着变,会由 WS-FND-248 与本车道的回归对照发现。
 *
 * 期望值全部是本文件里的字面量,不从被测实现取。
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { ITEM_BY_ID, ITEM_LIST, matchRecipeByTags } from '../shared/constants/items.ts';

/** 基线(起点 ff5d684)里炉子模板路线能出的 142 件产物(不含留白槽配方、不含含 130 的配方)。 */
const BASE_REACH: readonly number[] = [153,154,155,156,157,159,160,161,162,163,164,166,167,168,169,170,201,202,204,205,207,209,210,211,212,213,215,217,221,222,223,226,227,228,229,230,231,232,234,236,238,240,242,243,244,246,247,248,249,250,251,253,255,306,307,308,309,310,312,313,315,316,317,318,319,320,321,322,323,324,325,326,329,330,353,354,357,358,361,362,364,365,369,370,374,376,379,380,381,382,384,401,402,403,404,405,406,407,409,411,412,413,414,415,416,417,418,419,421,422,424,425,426,427,428,430,432,434,513,519,520,522,525,526,527,533,534,602,606,612,614,615,616,618,619,620,622,623,624,730,732,742];

const FORGE_MIN_ITEMS = 2;
const FORGE_MAX_ITEMS = 4;
const DEW_ITEM_ID = 130;

const nz = (m: Record<number, number>): string => Object.entries(m).filter(([, n]) => n > 0)
  .sort((x, y) => Number(x[0]) - Number(y[0])).map(([k, n]) => `${k}:${n}`).join(',');

/** 复刻 `use_alchemy_furnace.ts` 的 `templateProducerFor`。 */
function producerOf(offered: Record<number, number>): number | null {
  let best: number | null = null;
  for (const def of ITEM_BY_ID.values()) {
    if (def.recipe === undefined && def.recipeAnyTag === undefined) continue;
    if (best !== null && def.id > best) continue;
    const m = matchRecipeByTags(def.id, offered);
    if (m.ok && nz(m.consumed) === nz(offered)) best = def.id;
  }
  return best;
}

function reachNow(): number[] {
  const out: number[] = [];
  for (const d of ITEM_LIST) {
    if (d.recipe === undefined || d.recipeAnyTag !== undefined) continue;
    if (Object.keys(d.recipe).map(Number).includes(DEW_ITEM_ID)) continue;
    const n = Object.values(d.recipe).reduce((a, b) => a + b, 0);
    if (n < FORGE_MIN_ITEMS || n > FORGE_MAX_ITEMS) continue;
    if (producerOf(d.recipe) === d.id) out.push(d.id);
  }
  return out;
}

const REACH_NOW = reachNow();

test('FND678-1 炉子可达集合与基线逐位相同(142 件)', () => {
  eq(BASE_REACH.length, 142, '基线可达集自身件数');
  const now = new Set(REACH_NOW);
  const base = new Set(BASE_REACH);
  eq(BASE_REACH.filter((id) => !now.has(id)), [], '基线能出、现在出不来的(被破坏)');
  eq(REACH_NOW.filter((id) => !base.has(id)), [], '基线出不来、现在能出的(凭空进入)');
  eq(REACH_NOW, [...BASE_REACH], '可达集合与顺序');
});

test('FND678-2 被改五件的炉子状态逐个钉死:619、730 仍可达;613、717、733 仍够不着', () => {
  const now = new Set(REACH_NOW);
  ok(now.has(619), '619 并入 746 后 n=4、键集唯一,必须仍可达');
  ok(now.has(730), '730 并入 752 后 n=4、键集唯一,必须仍可达');
  for (const id of [613, 717, 733]) ok(!now.has(id), `${id} 本来就够不着(件数超限或含露水),不该进入`);
  eq(producerOf({ 156: 2, 161: 1, 746: 1 }), 619, '投 619 的新配方,炉子出 619');
  eq(producerOf({ 117: 1, 157: 2, 752: 1 }), 730, '投 730 的新配方,炉子出 730');
});

test('FND678-3 旧配方不再命中炉子模板:619 / 730 的旧输入组合现在没有生产者(有意的行为变化,钉死)', () => {
  eq(producerOf({ 156: 2, 161: 1 }), null, '619 旧组合 {156:2,161:1}');
  eq(producerOf({ 117: 1, 157: 2 }), null, '730 旧组合 {117:1,157:2}');
});

test('FND678-4 撞车组没变:18 组 / 41 件(本车道不碰撞车,另案裁决)', () => {
  const groups = new Map<string, number[]>();
  for (const d of ITEM_LIST) {
    if (d.recipe === undefined && d.recipeAnyTag === undefined) continue;
    const key = `${nz(d.recipe ?? {})}|${JSON.stringify(d.recipeAnyTag ?? null)}`;
    const g = groups.get(key) ?? [];
    g.push(d.id);
    groups.set(key, g);
  }
  const collide = [...groups.values()].filter((g) => g.length > 1);
  eq(collide.length, 18, '撞车组数');
  eq(collide.reduce((a, g) => a + g.length, 0), 41, '撞车件数');
});

report('WS-FND-678');

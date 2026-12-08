/**
 * WS-FND-540 · CR-33 货币内容:755「金币」入表 + 上架物品的 `price`
 *
 * 为什么单拎出来测:CR-33 之前内容表里没有货币物品,`price` 一件都没写,所以
 * `priceOf` 对任何物品都回 `UNPRICED`、买货一次也成交不了(a4b 第 9 节)。本套件钉住内容层的三件事:
 *   1 755 是一件 `value: 0` 的货币物品,并进 §3.11 分表(号段 746~755、10 项),总数 330;
 *   2 价格口径 = 「物品价值用金币衡量」:可上架的 14 件各写 `price = value ÷ 10`,
 *     其它物品一概不写(`depot.ts` 纪律:不发明价格、不把 value 当价格);
 *   3 单件价格不越反作弊闸:一次买 1 件的背包净变化 `1 - price` 的绝对值 ≤ 64
 *     (`MAX_ITEM_DELTA_PER_TICK`,`anticheat.ts:251`),否则买一件就被闸判 BURST 并记违规。
 *
 * 期望值全部手写字面量(来自内容表的 value 手算),不取自被测模块导出的新符号。
 *
 * 运行:`tsx tests/WS-FND-540-coin-content-pricing.test.ts`(Node 22 不能直接跑 .ts)
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID, ITEM_LIST, ITEM_TABLES, TOTAL_ITEM_COUNT } from '../shared/constants/items.ts';
import { listable, priceOf } from '../server/src/systems/depot.ts';

const COIN = 755;

/** 可上架物品(tag `Boss遗物` / `奇物`,实测 14 件)的单价 = 内容表 value ÷ 10。 */
const LISTED_PRICES: Readonly<Record<number, number>> = {
  704: 25, 705: 25, 706: 25, 707: 25, 708: 25,
  719: 46, 720: 47, 721: 50, 722: 51, 723: 65,
  727: 48, 728: 54, 729: 26, 730: 33,
};
const LISTED_IDS: readonly number[] = Object.keys(LISTED_PRICES).map(Number).sort((a, b) => a - b);

/** 反作弊闸的单帧净变化上限(`anticheat.ts` 的 `MAX_ITEM_DELTA_PER_TICK`),这里写字面量对账。 */
const BURST_LIMIT = 64;

test('FND540-1 ★ 755 是「金币」:N 类、value 0、tags 含「货币」,不写 recipe / output / station / price', () => {
  /* 怎么变红:没加 755 ⇒ 取不到;value 写成正数 ⇒ 炼金门禁与悬赏估值把币当有价物;写了 price ⇒ 币可被摊位卖。 */
  const def = ITEM_BY_ID.get(COIN);
  ok(def !== undefined, '内容表里必须有 755');
  eq(def!.name, '金币', '名字');
  eq(def!.category, 'NATURAL', '分类沿用 N(不新增 ItemCategory)');
  eq(def!.value, 0, '★ value 写 0:币本身没有价值分,其他物品的价值用金币衡量');
  ok(def!.tags.includes('货币'), 'tags 含「货币」');
  eq(def!.recipe, undefined, '不写 recipe');
  eq(def!.output, undefined, '不写 output');
  eq(def!.station, undefined, '不写 station');
  eq(def!.price, undefined, '币本身不写 price(不能被摊位当货卖)');
});

test('FND540-2 ★ 总数 330:ITEM_LIST / TOTAL_ITEM_COUNT / 分表 3.11 号段 746~755、10 项、末项 755', () => {
  eq(ITEM_LIST.length, 330, 'ITEM_LIST.length');
  eq(TOTAL_ITEM_COUNT, 330, 'TOTAL_ITEM_COUNT');
  const t311 = ITEM_TABLES.find((t) => t.key === '3.11');
  ok(t311 !== undefined, '分表 3.11 在');
  eq(t311!.range, [746, 755], '号段 746~755');
  eq(t311!.count, 10, '项数 10');
  eq(t311!.ids.length, 10, 'ids 长度与 count 一致');
  eq(t311!.ids[t311!.ids.length - 1], COIN, '末项是 755');
  eq(ITEM_TABLES.reduce((n, t) => n + t.count, 0), 330, '十一张分表合计 330');
  eq(ITEM_TABLES.reduce((n, t) => n + t.ids.length, 0), 330, '十一张分表 ids 合计 330');
});

test('FND540-3 ★ 755 不可上架也无价:listable 拒、priceOf 回 UNPRICED', () => {
  eq(listable(COIN).ok, false, '币不是 Boss 遗物也不是奇物 ⇒ 不上架');
  eq(priceOf(COIN).kind, 'UNPRICED', '币无定价(它是计价单位,不是商品)');
});

test('FND540-4 ★ 可上架的 14 件各有价,且价 = value ÷ 10(手算字面量,不取自被测导出)', () => {
  /* 怎么变红:漏写某件价 ⇒ 对应 id 回 UNPRICED;把价写成 value ⇒ 数不对且越闸(见 FND540-6)。 */
  for (const id of LISTED_IDS) {
    const looked = priceOf(id);
    eq(looked.kind, 'PRICED', `${id} 必须有价`);
    if (looked.kind === 'PRICED') eq(looked.price, LISTED_PRICES[id], `${id} 的单价`);
    const def = ITEM_BY_ID.get(id)!;
    eq(def.price, def.value / 10, `${id} 的价 = value ÷ 10(value=${def.value})`);
  }
});

test('FND540-5 ★ 价只写在可上架物品上:全表写了 price 的恰好是这 14 件,可上架的也恰好是这 14 件', () => {
  const priced = ITEM_LIST.filter((i) => i.price !== undefined).map((i) => i.id).sort((a, b) => a - b);
  eq(priced, [...LISTED_IDS], '写了 price 的物品集合');
  const listed = ITEM_LIST.filter((i) => listable(i.id).ok).map((i) => i.id).sort((a, b) => a - b);
  eq(listed, [...LISTED_IDS], '可上架物品集合(755 不在其中)');
});

test('FND540-6 ★ 单件价格不越闸:每件 |1 - price| ≤ 64(买一件的净变化),且价是正整数', () => {
  for (const id of LISTED_IDS) {
    const price = ITEM_BY_ID.get(id)!.price;
    ok(typeof price === 'number' && Number.isInteger(price) && price > 0, `${id} 的价是正整数`);
    ok(Math.abs(1 - (price as number)) <= BURST_LIMIT, `${id} 买一件的净变化 ${1 - (price as number)} 不得越 ${BURST_LIMIT}`);
  }
  eq(Math.max(...LISTED_IDS.map((id) => ITEM_BY_ID.get(id)!.price as number)), 65, '最贵 65:买一件净变化恰为 -64(闸口边沿)');
});

report('WS-FND-540');

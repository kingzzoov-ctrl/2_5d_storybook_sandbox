/**
 * WS-FND-544 · CR-33 摊位库存播种(S2):`WorldSim` 自己在构造与重置时把百货机库存播成默认货架
 *
 * 为什么单拎出来测:CR-33 之前生产代码里 `setStallStock` 的调用点是 0 个,`depotStock` 初值恒为空表,
 * 就算给上架物品写了价、买货会扣币,玩家在摊位上也什么都买不到(a4b 第 9 节)。S2 的做法是 `WorldSim`
 * 自带一个私有播种方法,构造器末尾与 `rebuildWorld` 清库存之后各调一次:
 *   1 新建世界:库存 = 14 件可上架且有价的物品,每件 5 件,别的物品一概没有(币也不在货架上);
 *   2 播种之后真能买:`purchaseQuote` / `purchaseCommit` 对 704 成交,库存 5 → 3,成本 = 25 × 2;
 *   3 重置世界:买过的库存被换代,回到默认货架(不是保留旧世界的残量,也不是空表);
 *   4 播种不吞外部写入:`setStallStock` 仍是整表替换(读档恢复靠它),播种只发生在构造与重置;
 *   5 币不上货架、没价的 746 买不了:播种口径 = 「可上架 ∧ 有价」的交集。
 *
 * 期望值全部手写字面量(704~708、719~723、727~730,每件 5),不取自被测模块导出的新符号。
 *
 * 运行:`tsx tests/WS-FND-544-stall-seed.test.ts`(Node 22 不能直接跑 .ts)
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

const SIZE = 32;
const SEED = 4242;

/** 默认货架:14 件可上架且有价的物品,每件 5。 */
const SEEDED: Readonly<Record<number, number>> = {
  704: 5, 705: 5, 706: 5, 707: 5, 708: 5,
  719: 5, 720: 5, 721: 5, 722: 5, 723: 5,
  727: 5, 728: 5, 729: 5, 730: 5,
};

function world(): WorldSim {
  return new WorldSim({ sizeCells: SIZE, mobs: false, wiring: false, seed: SEED });
}

test('FND544-1 ★ 新建世界:货架恰好是 14 件可上架且有价的物品,每件 5 件', () => {
  /* 怎么变红:没播种 ⇒ 空表;播错集合(含币 / 含无价物)⇒ 键集合对不上;件数不对 ⇒ 值对不上。 */
  const sim = world();
  eq(sim.stallStockOf(), { ...SEEDED }, '默认货架');
  eq(Object.keys(sim.stallStockOf()).length, 14, '14 种');
});

test('FND544-2 ★ 币不上货架,没价的物品(746)也不上:货架上没有 755 与 746', () => {
  const stock = world().stallStockOf();
  eq(stock[755], undefined, '币是计价单位,不是商品');
  eq(stock[746], undefined, '746 无价 ⇒ 不播');
  eq(stock[515], undefined, '515 摊位本体不是上架物');
});

test('FND544-3 ★ 播种之后真能买:704 × 2 报价 50、提交成交,库存 5 → 3', () => {
  /* 怎么变红:没播种 ⇒ 报价「库存不足」;价没写 ⇒ 报价 UNPRICED;提交不落库存 ⇒ 仍是 5。 */
  const sim = world();
  const quote = sim.purchaseQuote(704, 2);
  eq(quote.ok, true, `报价成立(${quote.reason})`);
  eq(quote.cost, 50, '25 × 2');
  const commit = sim.purchaseCommit(704, 2, { actorId: 'p1', orderId: 'ORD-544-3' });
  eq(commit.ok, true, `提交成交(${commit.reason})`);
  eq(commit.cost, 50, '成交成本 50');
  eq(sim.stallStockOf()[704], 3, '库存 5 → 3');
  eq(sim.stallStockOf()[705], 5, '别的物品库存不动');
});

test('FND544-4 ★ 买超库存被拒:704 × 6 > 5 ⇒ 报价不成立,库存不变', () => {
  const sim = world();
  const quote = sim.purchaseQuote(704, 6);
  eq(quote.ok, false, '库存只有 5');
  eq(sim.stallStockOf()[704], 5, '库存一件不少');
});

test('FND544-5 ★ 重置世界:买过的库存被换代回到默认货架(不是保留残量、也不是空表)', () => {
  /* 怎么变红:重置路径没播 ⇒ 重置后是空表;重置没清 ⇒ 704 仍是 3。 */
  const sim = world();
  sim.purchaseCommit(704, 2, { actorId: 'p1', orderId: 'ORD-544-5' });
  sim.purchaseCommit(729, 5, { actorId: 'p1', orderId: 'ORD-544-5b' });
  eq(sim.stallStockOf()[704], 3, '前提:买过之后 704 剩 3');
  eq(sim.stallStockOf()[729], undefined, '前提:729 被买光 ⇒ 条目消失');
  const r = sim.resetWorld({ seed: SEED + 1, nowMs: 1_700_000_000_000 });
  eq(r.applied, true, '重置生效');
  eq(sim.stallStockOf(), { ...SEEDED }, '★ 重置后货架 = 默认货架');
});

test('FND544-6 ★ 播种不吞外部写入:setStallStock 仍是整表替换(读档恢复靠它),替换之后不被偷偷补回', () => {
  const sim = world();
  sim.setStallStock({ 704: 1 });
  eq(sim.stallStockOf(), { 704: 1 }, '整表替换:只剩 704 × 1');
  sim.setStallStock({});
  eq(sim.stallStockOf(), {}, '显式清空就是空(播种只在构造与重置各一次)');
});

test('FND544-7 ★ 两个世界互不串:一个买光不影响另一个的货架(播种拿到的是新对象,不共享引用)', () => {
  const a = world();
  const b = world();
  a.purchaseCommit(704, 5, { actorId: 'p1', orderId: 'ORD-544-7' });
  eq(a.stallStockOf()[704], undefined, 'a 的 704 被买光');
  eq(b.stallStockOf()[704], 5, '★ b 的 704 仍是 5');
  const first = b.stallStockOf();
  first[705] = 999;
  eq(b.stallStockOf()[705], 5, '读出来的是副本,改它不改世界');
});

ok(true, '头部断言完成');
report('WS-FND-544');

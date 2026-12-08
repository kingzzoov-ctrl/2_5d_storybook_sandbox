/**
 * WS-FND-545 · CR-33 买货端到端:真房间 + 真 `WorldSim` 摊位 + 真反作弊闸
 *
 * 为什么单拎出来测:543 用手搓宿主钉动作层的判序,544 钉 `WorldSim` 的播种,两者拼起来之后「玩家真的
 * 能用币买到货」没有任何一份判据守着。本套件走生产同一条路:`assemble` 出房间与世界,把币经凭证塞进
 * 背包,`dispatchAction(BUY_ITEM)` 走完分派链,读玩家屏幕上会变的三样东西:背包里的货、背包里的币、摊位库存。
 *   1 成交:币 100 买 704 × 2 ⇒ 货 +2、币 -50 ⇒ 剩 50,库存 5 → 3,回执 charged=true;
 *   2 买不起:币 49 买 704 × 2 ⇒ 拒,背包与库存逐字不变;
 *   3 净变化越闸:币 100 买 704 × 3(净 -72)⇒ 拒,背包与库存逐字不变;
 *   4 库存不足:704 × 6 > 5 ⇒ 拒,币不扣;
 *   5 没币的新玩家:起始包没有 755 ⇒ 买不起。
 *
 * 期望值全部手写字面量(704 单价 25 = value 250 ÷ 10)。
 *
 * 运行:`tsx tests/WS-FND-545-coin-buy-e2e.test.ts`(Node 22 不能直接跑 .ts)
 */

import { eq, ok, report, test, mulberry32 } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const COIN = 755;
const RELIC = 704;

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;

let seq = 0;
let grantSeq = 0;

interface Room {
  readonly rt: Rt;
  readonly sim: WorldSim;
}

/** 清掉起始背包(155 之后每个新玩家带 7 件),回到空手起点;走生产同一条路(负 delta)。 */
function clearStartingPack(rt: Rt, userId: string): void {
  const ops = rt.authoritativeItemIds(userId)
    .map((itemId) => ({ itemId, delta: -rt.authoritativeItemCount(userId, itemId) }))
    .filter((op) => op.delta !== 0);
  if (ops.length === 0) return;
  const r = rt.applyInventory(userId, { ops });
  ok(r.allowed, `前置:清空起始背包必须放行(被拒 ${r.rejectCode ?? '?'})`);
}

function makeRoom(tag: string): Room {
  seq += 1;
  const a = assemble({
    roomId: `r_c33_545_${tag}_${seq}`,
    ownerId: 'p1',
    clock: { nowMs: () => 0 },
    sizeCells: 32,
    mobs: false,
    rng: mulberry32(545),
  });
  a.runtime.join({ userId: 'p1' });
  clearStartingPack(a.runtime, 'p1');
  return { rt: a.runtime, sim: a.host as unknown as WorldSim };
}

/** 塞东西进背包:先登记凭证再 `applyInventory`(与 87 套件夹具同一口径)。
 *  单批净变化上限 64(`MAX_ITEM_DELTA_PER_TICK`),所以按 60 一批分批塞(与 380 套件的 `give` 同做法)。 */
function give(rt: Rt, itemId: number, n: number): void {
  for (let left = n; left > 0; left -= 60) {
    const c = Math.min(60, left);
    grantSeq += 1;
    const src = `seed:c33_545:${itemId}:${grantSeq}`;
    rt.grantItemSource('p1', src);
    const r = rt.applyInventory('p1', { ops: [{ itemId, delta: c, source: src }] });
    ok(r.allowed, `前置:塞 ${c} 件 ${itemId} 应放行(被拒 ${r.rejectCode ?? '?'})`);
  }
}

const have = (rt: Rt, itemId: number): number => rt.authoritativeItemCount('p1', itemId);
const buy = (rt: Rt, itemId: number, qty: number): Out =>
  rt.dispatchAction('p1', RoomAction.BUY_ITEM, { itemId, qty });

/** 玩家一侧的账:背包总量与四种相关物品的件数。放行 / 拒绝前后逐字比较用。 */
function purse(rt: Rt): Record<string, number> {
  return {
    total: rt.authoritativeItemTotal('p1'),
    [COIN]: have(rt, COIN),
    [RELIC]: have(rt, RELIC),
  };
}

test('FND545-1 ★ 成交:币 100 买 704 × 2 ⇒ 货 +2、币 -50(剩 50)、库存 5 → 3、回执 charged=true cost=50', () => {
  /* 怎么变红:没播种 / 没写价 ⇒ 被拒;不扣币 ⇒ 币仍是 100;回执写死 charged:false ⇒ 回执那条。 */
  const { rt, sim } = makeRoom('ok');
  give(rt, COIN, 100);
  eq(sim.stallStockOf()[RELIC], 5, '前提:新世界货架 704 × 5');
  const out = buy(rt, RELIC, 2);
  eq(out.ok, true, `成交(${out.kind} / ${out.reason ?? '-'})`);
  eq(have(rt, RELIC), 2, '★ 背包里货 +2');
  eq(have(rt, COIN), 50, '★ 背包里币 100 → 50');
  eq(sim.stallStockOf()[RELIC], 3, '★ 摊位库存 5 → 3');
  const e = (out.effect ?? {}) as Record<string, unknown>;
  eq([e.itemId, e.qty, e.cost, e.charged, e.stock], [RELIC, 2, 50, true, 3], '回执');
});

test('FND545-2 ★ 买不起:币 49 买 704 × 2 ⇒ 拒,拒因提到金币,背包与库存逐字不变', () => {
  const { rt, sim } = makeRoom('poor');
  give(rt, COIN, 49);
  const before = purse(rt);
  const stockBefore = sim.stallStockOf();
  const out = buy(rt, RELIC, 2);
  eq([out.ok, out.kind], [false, 'INVALID'], '买不起 ⇒ INVALID');
  ok(String(out.reason).includes('金币'), `拒因说明金币不够(实际:${String(out.reason)})`);
  eq(purse(rt), before, '★ 背包逐字不变');
  eq(sim.stallStockOf(), stockBefore, '★ 库存逐字不变');
});

test('FND545-3 ★ 净变化越闸:币 100 买 704 × 3(净 3 - 75 = -72)⇒ 拒,背包与库存逐字不变', () => {
  const { rt, sim } = makeRoom('burst');
  give(rt, COIN, 100);
  const before = purse(rt);
  const stockBefore = sim.stallStockOf();
  const out = buy(rt, RELIC, 3);
  eq([out.ok, out.kind], [false, 'INVALID'], '越闸 ⇒ INVALID');
  ok(String(out.reason).includes('64'), `拒因写出上限 64(实际:${String(out.reason)})`);
  eq(purse(rt), before, '★ 背包逐字不变');
  eq(sim.stallStockOf(), stockBefore, '★ 库存逐字不变');
});

test('FND545-4 ★ 库存不足:704 × 6 > 5 ⇒ 拒,币一枚不扣', () => {
  const { rt, sim } = makeRoom('stock');
  give(rt, COIN, 100);
  const before = purse(rt);
  const out = buy(rt, RELIC, 6);
  eq(out.ok, false, '库存只有 5 ⇒ 拒');
  eq(purse(rt), before, '★ 币与货都不动');
  eq(sim.stallStockOf()[RELIC], 5, '库存一件不少');
});

test('FND545-5 ★ 没币:空手玩家买 704 × 1 ⇒ 拒,库存不变', () => {
  const { rt, sim } = makeRoom('broke');
  eq(have(rt, COIN), 0, '前提:账上没有币');
  const out = buy(rt, RELIC, 1);
  eq([out.ok, out.kind], [false, 'INVALID'], '没币 ⇒ INVALID');
  eq(have(rt, RELIC), 0, '没拿到货');
  eq(sim.stallStockOf()[RELIC], 5, '库存一件不少');
});

test('FND545-6 ★ 连买两单:币 100 买 704 × 1 两次(各 25)⇒ 币 50、货 2、库存 3;第三单 × 1 币够但净变化正常也成交', () => {
  const { rt, sim } = makeRoom('twice');
  give(rt, COIN, 100);
  eq(buy(rt, RELIC, 1).ok, true, '第一单');
  eq(buy(rt, RELIC, 1).ok, true, '第二单(同帧第二单不被当重放)');
  eq([have(rt, COIN), have(rt, RELIC), sim.stallStockOf()[RELIC]], [50, 2, 3], '币 / 货 / 库存');
  eq(buy(rt, RELIC, 1).ok, true, '第三单');
  eq([have(rt, COIN), have(rt, RELIC), sim.stallStockOf()[RELIC]], [25, 3, 2], '币 / 货 / 库存');
});

report('WS-FND-545');

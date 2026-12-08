/**
 * WS-FND-543 · CR-33 买货同批扣币(动作层,假宿主桩)
 *
 * 为什么单拎出来测:CR-33 之前 `BUY_ITEM` 成交只收货、不扣任何东西,回执写死 `charged: false`
 * (内容表里没有货币物品)。755「金币」入表之后,成交必须在**同一次** `applyInventory` 里
 * 把货加进背包、把币从背包扣掉,「要么都变、要么都不变」。本套件用手搓宿主与上下文钉住动作层的判序:
 *   1 成交:一批 ops 里货 +qty(带绑定凭证)、币 -cost(负 delta,不带凭证);回执 `charged: true`,
 *     `cost` 与实扣一致;
 *   2 买不起:在调用 `applyInventory` 之前就预判拒绝(闸里的「按件判据」被拒会往违规流水记一笔,
 *     诚实玩家点多了会被累计踢出);拒了零副作用:没铸凭证、没提交库存;
 *   3 没接按件读口:显式 `NOT_IMPLEMENTED`,不把「没接」当成「没钱」;
 *   4 净变化越闸:同批净变化 `qty - cost` 的绝对值不得超 64(`MAX_ITEM_DELTA_PER_TICK`),
 *     越了就在调用前拒并说清,不让闸判 BURST;边沿 64 必须放行;
 *   5 报价金额非法(0 / 小数 / NaN / 负):拒,不往闸里送非整数增量;
 *   6 提交被拒:货与币一起退(货 -qty 无凭证;币 +cost 是产出侧,必须带绑定到 755 的凭证);
 *   7 背包收不下:整批被拒 ⇒ 币也没扣,撤销刚铸的凭证,不提交库存;
 *   8 退款也被拒:如实写进拒因,并撤销币的退款凭证;
 *   9 静态:回执不再写死 `charged: false`。
 *
 * 期望值全部手写字面量;`test()` 回调全部同步。
 *
 * 运行:`tsx tests/WS-FND-543-coin-buy-charge.test.ts`(Node 22 不能直接跑 .ts)
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { buyItem } from '../server/src/net/actions/buy_item.ts';
import { RoomAction } from '../server/src/net/room.ts';
import type { ActionPayload } from '../server/src/net/room.ts';
import { parseItemSourceToken } from '../server/src/net/anticheat.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';

const COIN = 755;
/** 704 果冻王凝露皇冠:可上架的 Boss 遗物(内容表真有的 id,动作层第 4 步要认得它)。 */
const RELIC = 704;

type Op = { itemId: number; delta: number; source?: string };

interface RigOpts {
  qty: number;
  /** 单价;报价 cost = unit × qty,除非显式给 `quoteCost`。 */
  unit: number;
  /** 背包里的币;`null` = 宿主没接按件读口。 */
  coins: number | null;
  /** 覆盖报价 cost(用来喂 0 / 小数 / NaN / 负数)。 */
  quoteCost?: number;
  /** 提交是否成功;默认成功。 */
  commitOk?: boolean;
  /** 第 n 批(1 起)`applyInventory` 是否放行;默认全放行。 */
  gate?: (batchNo: number) => boolean;
  itemId?: number;
}

interface Rig {
  readonly ctx: ActionContext;
  readonly batches: Op[][];
  readonly grants: string[];
  readonly revokes: string[];
  readonly commits: { n: number };
}

function rig(o: RigOpts): Rig {
  const itemId = o.itemId ?? RELIC;
  const batches: Op[][] = [];
  const grants: string[] = [];
  const revokes: string[] = [];
  const commits = { n: 0 };
  const host = {
    purchaseQuote: (id: number, qty: number) => ({
      ok: true, reason: '成交', cost: o.quoteCost ?? o.unit * qty, stock: { [id]: 5 },
    }),
    purchaseCommit: (_id: number, qty: number) => {
      commits.n += 1;
      return o.commitOk === false
        ? { ok: false, cost: 0, reason: '库存被动过' }
        : { ok: true, cost: o.unit * qty, reason: '成交', stockOfItem: 5 - qty };
    },
  };
  const ctx = {
    actorId: 'p1',
    action: RoomAction.BUY_ITEM,
    payload: { itemId, qty: o.qty } as unknown as ActionPayload,
    state: { meta: { tick: 7 }, roomId: 'r_c33_543' },
    host,
    authorize: () => ({ allowed: true }),
    classifyFailure: () => ({ ok: false, kind: 'INVALID', reason: 'x' }),
    materialsOf: () => null,
    hostPositionOf: () => null,
    applyInventory: (_userId: string, input: { ops: readonly Op[] }) => {
      batches.push(input.ops.map((p) => ({ itemId: p.itemId, delta: p.delta, source: p.source })));
      const allowed = o.gate === undefined ? true : o.gate(batches.length);
      return allowed ? { allowed: true, afterTotal: 0 } : { allowed: false, afterTotal: 0, rejectCode: 'OVERFLOW' };
    },
    grantItemSource: (_userId: string, source: string) => { grants.push(source); },
    revokeItemSource: (_userId: string, source: string) => { revokes.push(source); },
    setMemberRole: () => ({ ok: true }),
    kick: () => ({ ok: true }),
    setAccess: () => ({ ok: true }),
    setPartyModeBy: () => ({ ok: true }),
    close: () => true,
    ...(o.coins === null ? {} : { itemCountOf: (_u: string, id: number) => (id === COIN ? (o.coins as number) : 0) }),
  } as unknown as ActionContext;
  return { ctx, batches, grants, revokes, commits };
}

const opOf = (ops: readonly Op[], itemId: number): Op | undefined => ops.find((p) => p.itemId === itemId);

test('FND543-1 ★ 成交:一批 ops = 货 +2(带绑定凭证)+ 币 -50(不带凭证);回执 charged=true、cost=50 与实扣一致', () => {
  /* 怎么变红:不扣币 ⇒ 没有 755 那条;币也塞了 source ⇒ 币那条 source 非 undefined;
     回执仍写死 charged:false ⇒ 回执那条;分成两批 applyInventory ⇒ batches.length 不是 1。 */
  const r = rig({ qty: 2, unit: 25, coins: 100 });
  const out = buyItem(r.ctx);
  eq(out.ok, true, `有价有货有币 ⇒ 成交(${out.reason ?? ''})`);
  eq(r.batches.length, 1, '★ 货与币在同一次 applyInventory(原子)');
  const ops = r.batches[0]!;
  eq(ops.length, 2, '恰好两条 op');
  const goods = opOf(ops, RELIC);
  const coin = opOf(ops, COIN);
  eq(goods?.delta, 2, '货 +2');
  eq(typeof goods?.source, 'string', '货是产出侧,必须带凭证');
  eq(coin?.delta, -50, '币 -50(25 × 2)');
  eq(coin?.source, undefined, '币是消耗侧(负 delta),不带凭证');
  eq(r.grants.length, 1, '只铸了货那一张凭证');
  const tok = parseItemSourceToken(r.grants[0]!);
  eq([tok?.itemId, tok?.actorId, tok?.purpose, tok?.tick], [RELIC, 'p1', 'purchase', 7], '凭证绑 货 / 行为人 / 购买 / 本 tick');
  eq(r.commits.n, 1, '库存提交一次');
  const e = out.effect as Record<string, unknown>;
  eq([e.itemId, e.qty, e.cost, e.charged], [RELIC, 2, 50, true], '回执:charged=true,cost=50');
  eq(-(coin?.delta as number), e.cost, '★ 回执 cost 等于实扣的币');
});

test('FND543-2 ★ 买不起:币 49 < 50 ⇒ 调用 applyInventory 之前就拒,零副作用;币刚好 50 则成交', () => {
  /* 怎么变红:不预判 ⇒ 会进 applyInventory(batches.length 非 0);拒因不提币 ⇒ 玩家看不懂。 */
  const poor = rig({ qty: 2, unit: 25, coins: 49 });
  const out = buyItem(poor.ctx);
  eq([out.ok, out.kind], [false, 'INVALID'], '买不起 ⇒ INVALID');
  ok(String(out.reason).includes('金币'), `拒因要说明是金币不够(实际:${String(out.reason)})`);
  eq(poor.batches.length, 0, '★ 一次 applyInventory 都没调(调了被闸拒会记违规)');
  eq(poor.grants.length, 0, '没铸凭证');
  eq(poor.commits.n, 0, '没提交库存');

  const exact = rig({ qty: 2, unit: 25, coins: 50 });
  eq(buyItem(exact.ctx).ok, true, '币刚好够 ⇒ 成交(边沿)');
  eq(exact.batches.length, 1, '成交走一批');
});

test('FND543-3 ★ 没接按件读口:NOT_IMPLEMENTED,不当成「没钱」,零副作用', () => {
  const r = rig({ qty: 1, unit: 25, coins: null });
  const out = buyItem(r.ctx);
  eq([out.ok, out.kind], [false, 'NOT_IMPLEMENTED'], '读口缺失要如实说「链路没接」');
  eq([r.batches.length, r.grants.length, r.commits.n], [0, 0, 0], '什么都没动');
});

test('FND543-4 ★ 净变化越闸:单价 25 买 3 件(净 -72)与单价 65 买 2 件(净 -128)在调用前拒;单价 65 买 1 件(净恰 -64)放行', () => {
  /* 闸口:同批所有 op 的 delta 代数和的绝对值 ≤ 64(`MAX_ITEM_DELTA_PER_TICK`)。
     怎么变红:不预判 ⇒ 前两个会进 applyInventory;预判写成 ≥ 64 ⇒ 第三个(边沿)被误拒。 */
  const a = rig({ qty: 3, unit: 25, coins: 1000 });
  const outA = buyItem(a.ctx);
  eq([outA.ok, outA.kind], [false, 'INVALID'], '25 × 3:净 3 - 75 = -72 ⇒ 拒');
  ok(String(outA.reason).includes('64'), `拒因要写出上限 64(实际:${String(outA.reason)})`);
  eq([a.batches.length, a.grants.length, a.commits.n], [0, 0, 0], '零副作用');

  const b = rig({ qty: 2, unit: 65, coins: 1000 });
  eq(buyItem(b.ctx).ok, false, '65 × 2:净 2 - 130 = -128 ⇒ 拒');
  eq(b.batches.length, 0, '没进闸');

  const edge = rig({ qty: 1, unit: 65, coins: 65 });
  const outE = buyItem(edge.ctx);
  eq(outE.ok, true, `65 × 1:净 1 - 65 = -64 恰在上限 ⇒ 放行(${outE.reason ?? ''})`);
  eq(opOf(edge.batches[0]!, COIN)?.delta, -65, '币 -65');
});

test('FND543-5 ★ 报价金额非法(0 / 2.5 / NaN / 负数)⇒ 调用前拒,不把非整数增量送进闸', () => {
  for (const bad of [0, 2.5, Number.NaN, -5]) {
    const r = rig({ qty: 1, unit: 25, coins: 100, quoteCost: bad });
    const out = buyItem(r.ctx);
    eq(out.ok, false, `报价 cost=${String(bad)} ⇒ 拒`);
    eq([r.batches.length, r.grants.length, r.commits.n], [0, 0, 0], `cost=${String(bad)} 零副作用`);
  }
});

test('FND543-6 ★ 提交被拒:两批 ops,第二批 货 -2(无凭证)+ 币 +50(带绑到 755 的购买凭证);回执 INVALID', () => {
  /* 怎么变红:只退货不退币 ⇒ 第二批没有 755;退币不带凭证 ⇒ 真闸会按「凭空产出」拒(这里断言 source 存在);
     凭证绑错物品 ⇒ tok.itemId 对不上。 */
  const r = rig({ qty: 2, unit: 25, coins: 100, commitOk: false });
  const out = buyItem(r.ctx);
  eq([out.ok, out.kind], [false, 'INVALID'], '提交被拒 ⇒ INVALID');
  eq(r.batches.length, 2, '先收货扣币,再整体退回');
  const refund = r.batches[1]!;
  eq(refund.length, 2, '退回两条');
  eq(opOf(refund, RELIC)?.delta, -2, '货 -2');
  eq(opOf(refund, RELIC)?.source, undefined, '退货是负 delta,不发凭证');
  eq(opOf(refund, COIN)?.delta, 50, '币 +50 退回');
  const coinSrc = opOf(refund, COIN)?.source;
  eq(typeof coinSrc, 'string', '退币是产出侧,必须带凭证');
  const tok = parseItemSourceToken(coinSrc as string);
  eq([tok?.itemId, tok?.actorId, tok?.purpose], [COIN, 'p1', 'purchase'], '★ 退币凭证绑 755 / 行为人 / 购买');
  eq(r.grants.length, 2, '共两张凭证:货的正向一张 + 币的退款一张(退货侧不多铸)');
  ok(String(out.reason).includes('退回'), '拒因说明已退回');
});

test('FND543-7 ★ 背包收不下:整批被拒 ⇒ 币没扣、凭证撤销、库存不提交', () => {
  const r = rig({ qty: 2, unit: 25, coins: 100, gate: (n) => n !== 1 });
  const out = buyItem(r.ctx);
  eq([out.ok, out.kind], [false, 'INVALID'], '收不下 ⇒ INVALID');
  eq(r.batches.length, 1, '只试了一批(被拒)');
  eq(r.commits.n, 0, '库存没提交');
  eq(r.revokes, [r.grants[0]], '★ 刚铸的凭证被撤销(不留「服务端认可过的来源」)');
});

test('FND543-8 ★ 退款也被拒:拒因如实写出,币的退款凭证被撤销', () => {
  const r = rig({ qty: 2, unit: 25, coins: 100, commitOk: false, gate: (n) => n === 1 });
  const out = buyItem(r.ctx);
  eq(out.ok, false, '失败');
  eq(r.batches.length, 2, '收货一批 + 退回一批');
  ok(String(out.reason).includes('退回也被拒'), `拒因写明退回也被拒(实际:${String(out.reason)})`);
  eq(r.revokes, [r.grants[1]], '★ 被拒的退币凭证被撤销');
});

test('FND543-9 ★ 静态:回执不再写死 charged:false,文件头不再声称「没有货币账本」', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(here, '..', 'server', 'src', 'net', 'actions', 'buy_item.ts'), 'utf8');
  ok(!/charged:\s*false/.test(src), '不得再有 charged: false');
  ok(/charged:\s*true/.test(src), '成交回执写 charged: true');
  ok(!src.includes('本仓没有货币账本'), '过期的「没有货币账本」文案已改正');
});

report('WS-FND-543');

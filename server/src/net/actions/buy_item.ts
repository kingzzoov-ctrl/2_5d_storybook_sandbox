/**
 * `BUY_ITEM` —— **在无人物货摊(515)上买一件东西**。
 *
 * ## 为什么需要这个动作(WS-FND-77 A-4)
 *
 * 手册 §3.8 与内容表 `515 无人自助售货摊` 的原句是「上架自己爆出的**稀有 Boss
 * 材料**或 **AI 炼金奇物**供游客购买」。而 `systems/depot.ts` 的 `buy()` 此前
 * **只有测试在调** —— 全仓没有任何 `RoomAction` 能表达「我要买这一件」。
 * ⇒ 玩家看见摊位、能上架、能查价,**却无法成交**。
 *
 * ## 判序(每一步对应一条判据,见 `tests/WS-FND-77` FND77-5/6)
 *
 * ```
 * 1 越权                       ⇒ PERMISSION(零副作用)
 * 2 没有世界源                 ⇒ NOT_IMPLEMENTED
 * 3 世界源没有摊位能力         ⇒ NOT_IMPLEMENTED(显式能力缺失,不静默放行)
 * 4 itemId / qty 形状不对      ⇒ INVALID
 * 5 报价不成立(无定价/库存不足)⇒ INVALID,库存一件不少
 * 5b 扣币前置(CR-33)          ⇒ 报价金额非正整数 / 读口没接(NOT_IMPLEMENTED)/ 金币不够 /
 *                                同批净变化越单帧上限,一律 INVALID,背包与库存零副作用
 * 5c 本房结算已明确冻结         ⇒ INVALID,未扣币、未发货
 * 6 背包收不下(货 +qty 与币 -cost 同一批)⇒ INVALID,币没扣、库存不动(还没提交)
 * 7 提交被拒                   ⇒ INVALID,按原口同批撤货退币,如实回报结果
 * 8 成交                       ⇒ OK + effect(itemId / qty / cost / 剩余库存 / charged: true)
 * ```
 *
 * ## ★ 同帧多单不再被判重放(审计 P2,见下文 `derivedOrderIdOf`)
 *
 * 修前只把 `{ actorId }` 交给 `purchaseCommit`,幂等键退化成
 * `${actorId}#${itemId}#${frameCount}` ⇒ **同一帧的第二单撞第一单的键**、
 * 回 `replayed: true` 被退回,回执写成 `INVALID`「成交提交被拒」。
 * 现在:报文带 `orderId` 就用它;不带则由服务端派生 `actor#item#tick#序号`。
 *
 * ## 货币:755「金币」是一件背包物品(CR-33)
 *
 * 币就是内容表里的 755(`COIN_ITEM_ID`),没有独立的货币账本,也没有玩家字段:
 * 成交时在**同一次** `applyInventory` 里「货 +qty、币 -cost」,账只有背包按件账这一份。
 * 买得起与否用按件读口 `ownedItemCount` 在碰背包**之前**预判(闸里扣不够会记违规流水)。
 * 回执的 `cost` 是实扣的币数,`charged: true`。
 *
 * ## 零副作用的地基
 *
 * `depot.buy` 是**纯函数**(在库存副本上算,失败原样退回),所以「报价」不会
 * 动世界;成交后才 `purchaseCommit`。这段拆分的唯一理由就是第 6/7 步:
 * 背包与库存必须**要么都变、要么都不变**。
 */
import { COIN_ITEM_ID, ITEM_BY_ID } from '../../../../shared/constants/items.ts';
import { ItemSourcePurpose, MAX_ITEM_DELTA_PER_TICK } from '../anticheat.ts';
import { bindItemSource, missingItemReadPort, ownedItemCount, unbindItemSource } from './item_source.ts';
import type { ActionOutcome } from '../room.ts';
import type { ActionContext, ActionHandler } from './types.ts';
import { listable, readStorefrontRequest, storefrontCatalog } from '../../systems/depot.ts';
import { SETTLEMENT_ROOMS, settleKeyOf } from '../../systems/idempotency.ts';

export interface StorefrontActionContext {
  /** Server-injected for exactly this request from the current ordinary WS seat. */
  readonly admittedStorefront: () => boolean;
}

type LegacyBuyHold = (state: ActionContext['state']) => boolean;
type LegacyBuyColdReplay = (state: ActionContext['state'], actorId: string, key: string,
  itemId:number,qty:number,charge:number,coins:number) => number | null;
const ordinaryV1LegacyBuyHold = new WeakMap<object, LegacyBuyHold>();
const ordinaryV1LegacyBuyColdReplay = new WeakMap<object, LegacyBuyColdReplay>();

/** Installed by the native ordinary overworld owner; never a storefront admission.
 * Only the existing positive cold source, with an exact old forward fit
 * and inverse refund overflow, supplies the optional negative read for a
 * legacy explicit order. No new order, claim or receipt is minted. */
export function bindOrdinaryV1LegacyBuyHold(host: object, read: LegacyBuyHold, coldReplay?: LegacyBuyColdReplay): void {
  if (!ordinaryV1LegacyBuyHold.has(host)) {
    ordinaryV1LegacyBuyHold.set(host, read);
    if (coldReplay !== undefined) ordinaryV1LegacyBuyColdReplay.set(host, coldReplay);
  }
}

/**
 * `WorldSaveHost.purchaseCommit` 的**带幂等键**形态。
 *
 * `net/room.ts` 里那条声明仍是两参,而世界侧
 * `WorldSim.purchaseCommit(itemId, qty, { actorId, orderId })` 早就接受第三参并回
 * `stockOfItem` / `replayed`。⇒ 在本文件收窄一次,只为三件事:
 *   1. 把 `actorId` 传下去 —— 不传则幂等键退化成 `#itemId#frame`,
 *      **两个不同玩家在同一帧买同一件会撞键**(第二个被当重放拒掉);
 *   2. ★ **把显式 `orderId` 传下去**(见下方「同帧多单」);
 *   3. 拿**提交时**的 `stockOfItem`,而不是报价那张旧快照。
 * 字段逐个写出、不用 `any`:契约补进 `room.ts` 之后删掉这个别名即可。
 */
type PurchaseCommitWithKey = (
  itemId: number,
  qty: number,
  opts?: { actorId?: string; orderId?: string },
) => { ok: boolean; cost: number; reason: string; stockOfItem?: number; replayed?: boolean };

/** 从 payload 里取一个有限数;不是数或缺失 ⇒ `null`(调用方显式拒绝)。 */
function numField(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 从 payload 里取**可选的**订单号:缺项 / 非字符串 / 纯空白 ⇒ `null`。
 *
 * 与 `use_alchemy_furnace.ts` 的同名守卫同一口径(空串不是订单号),**不拒绝** ——
 * 它是可选维:老报文没有 `orderId` 仍然合法,由服务端派生(见下)。
 */
function orderIdField(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s === '' ? null : s;
}

/**
 * ## ★ 同帧多单:显式 `orderId` 由谁给(审计 P2:修前第二单被判重放)
 *
 * 修前本文件只把 `{ actorId }` 传给 `purchaseCommit`,世界侧的幂等键退化成
 * `${actorId}#${itemId}#${frameCount}` ⇒ **同一帧的第二单撞上第一单的键**,
 * 回 `replayed: true` 被退回,而回执写成 `INVALID`「成交提交被拒」。玩家的行为
 * 完全合法(同一帧买两单),却被当成重放 —— 这是键**不唯一**,不是玩家重发。
 *
 * 修法(两层,缺一层都还漏):
 *   1 **客户端给了 `orderId` 就用它**(权威身份;重发同单号 ⇒ 世界侧按重放拒,
 *      `stallStock` 一位不动 —— 幂等仍成立);
 *   2 没给 ⇒ **服务端派生** `${actorId}#${itemId}#${tick}#${seq}`,其中 `seq` 是
 *      本房间本 tick 内 `(actor, item)` 的第几单 ⇒ 同帧多单**必可区分**。
 *
 * ⚠️ 如实边界:没有 `orderId` 时这份派生键**不是**幂等键 —— 服务端无法把
 *   「同一单重发」与「同帧第二单」区分开(两者在报文里完全一样)。扣减仍受
 *   摊位库存与背包容量约束,而真正的重发保护要求客户端带 `orderId`。
 *   这一句写在这里,而不是留成「看起来有幂等」的假象。
 *
 * 状态为什么挂在 `ctx.state` 的**对象身份**上(`WeakMap`):它只是「本房间本 tick
 * 第几单」的计数器,不是账本 —— 按房间实例分桶既不会跨房间串号,也不会随
 * 创建过的房间数增长(房间被回收即随 GC 消失)。
 */
type SeqBucket = { tick: number; byItem: Map<number, number> };
const PURCHASE_SEQ = new WeakMap<object, SeqBucket>();
/** `ctx.state` 不是对象的手搓桩(单测夹具)共用一份 —— 同样按 tick 重置。 */
const STUB_SEQ_BUCKET: SeqBucket = { tick: Number.NaN, byItem: new Map<number, number>() };

/** 本房间(或桩)的序号桶;`tick` 变了就整桶重置(序号只在本 tick 内有意义)。 */
function seqBucketOf(ctx: ActionContext, tick: number): SeqBucket {
  const state = ctx.state as unknown;
  let bucket: SeqBucket | undefined;
  if (state !== null && typeof state === 'object') {
    bucket = PURCHASE_SEQ.get(state as object);
    if (bucket === undefined) {
      bucket = { tick, byItem: new Map<number, number>() };
      PURCHASE_SEQ.set(state as object, bucket);
    }
  } else {
    bucket = STUB_SEQ_BUCKET;
  }
  if (bucket.tick !== tick) {
    bucket.tick = tick;
    bucket.byItem.clear();
  }
  return bucket;
}

/** 当前 tick(与 `item_source.ts` 的令牌 tick 同一读数;桩没有 `state` ⇒ 0)。 */
function tickOf(ctx: ActionContext): number {
  const state = ctx.state as unknown as { meta?: { tick?: number } } | null | undefined;
  return typeof state?.meta?.tick === 'number' ? state.meta.tick : 0;
}

/** 本帧第几单 `(actor, item)`;从不重复 ⇒ 同帧多单的派生键必不相同。 */
function nextOrderSeq(bucket: SeqBucket, itemId: number): number {
  const n = (bucket.byItem.get(itemId) ?? 0) + 1;
  bucket.byItem.set(itemId, n);
  return n;
}

/** 本文件里唯一的键形(派生形态):`actor#item#tick#序号`。 */
function derivedOrderIdOf(ctx: ActionContext, itemId: number, tick: number, seq: number): string {
  return `${ctx.actorId}#${itemId}#${tick}#${seq}`;
}

/**
 * 购买(515)。
 *
 * 报文契约:`{ itemId: number, qty: number, orderId?: string }`。
 */
export const buyItem: ActionHandler = (ctx: ActionContext): ActionOutcome => {
  /* 1 权限闸:越权在此返回,且未产生任何副作用。 */
  const gate = ctx.authorize(ctx.actorId, ctx.action);
  if (!gate.allowed) return { ok: false, kind: 'PERMISSION', reason: gate.reason };

  const hasStorefront = Object.hasOwn(ctx.payload, 'storefront');
  const storefront = hasStorefront ? readStorefrontRequest(ctx.payload) : null;
  if (hasStorefront && storefront === null) {
    return { ok: false, kind: 'INVALID', reason: '货架请求格式不正确' };
  }
  const admitted = storefront === null ? undefined : (ctx as ActionContext & Partial<StorefrontActionContext>).admittedStorefront;
  if (storefront !== null && admitted?.() !== true) {
    return { ok: false, kind: 'PERMISSION', reason: '请从当前在席的普通连接打开这间房的货架' };
  }

  /* 2 没有世界源 ⇒ 没有摊位。显式 NOT_IMPLEMENTED(与 `material.ts` 同一取舍)。 */
  if (ctx.host === null) {
    return {
      ok: false, kind: 'NOT_IMPLEMENTED',
      reason: '本房间没有世界源 ⇒ 没有摊位可买(百货店需要世界侧的库存)',
    };
  }
  const host = ctx.host;
  /* 3 能力缺失必须**说出来**:写成 `?.` 之后静默跳过正是本仓反复记的形态。 */
  if (typeof host.purchaseQuote !== 'function' || typeof host.purchaseCommit !== 'function') {
    return {
      ok: false, kind: 'NOT_IMPLEMENTED',
      reason: '世界源没有百货摊位能力(purchaseQuote / purchaseCommit)⇒ 无法成交',
    };
  }

  const roomId = storefront === null ? '' : ctx.state.roomId;
  if (storefront !== null) {
    if (typeof host.readMerchantCounter !== 'function' || typeof host.buyAtMerchantCounter !== 'function') {
      return { ok: false, kind: 'NOT_IMPLEMENTED', reason: '此房间没有正式货架' };
    }
    const at = host.readMerchantCounter(roomId, ctx.actorId, storefront);
    if (at === null) return { ok: false, kind: 'INVALID', reason: '请站在原镇摊位旁同层干地' };
    if (at.settlementBlocked) {
      return { ok: false, kind: 'INVALID', reason: '当前房间的资产结算状态未确认，货架暂不可用' };
    }
    if (at.alreadySettled) {
      return { ok: false, kind: 'INVALID', reason: '这笔订单已处理过，请先核对背包，不要重复购买' };
    }
    if (storefront.op === 'CATALOG') {
      if (admitted?.() !== true) return { ok: false, kind: 'PERMISSION', reason: '当前摊位席位已变更' };
      const coins = ownedItemCount(ctx, COIN_ITEM_ID);
      if (coins === null) return missingItemReadPort(ctx);
      if (!Number.isSafeInteger(coins) || coins < 0) return { ok: false, kind: 'INVALID', reason: '暂不能确认当前金币' };
      const catalog = storefrontCatalog(at.stock);
      return {
        ok: true, kind: 'OK', effect: {
          kind: 'merchant-catalog', basis: 'observed-not-reserved',
          roomId, stallX: storefront.x, stallY: storefront.y, ownGameCoins: coins,
          currencyItemId: COIN_ITEM_ID, rows: catalog.rows, truncated: catalog.truncated,
        },
      };
    }
    if (!listable(storefront.itemId).ok) return { ok: false, kind: 'INVALID', reason: '这件货不在当前货架' };
  }
  const storeBuy = storefront?.op === 'BUY' ? storefront : null;

  /* 4 报文形状:不猜默认值(把 `qty` 缺失当成 1 会让「报文写错」变成一次成交)。 */
  const itemId = storeBuy?.itemId ?? numField(ctx.payload.itemId);
  const qty = storeBuy?.qty ?? numField((ctx.payload as { qty?: unknown }).qty);
  if (itemId === null || !Number.isInteger(itemId)) {
    return { ok: false, kind: 'INVALID', reason: '需要 itemId(整数,内容表里的物品)' };
  }
  if (qty === null || !Number.isInteger(qty) || qty <= 0) {
    return {
      ok: false, kind: 'INVALID',
      reason: `qty 必须是正整数(实得 ${String((ctx.payload as { qty?: unknown }).qty)})`,
    };
  }
  /* 内容表外编号不认(与 `material.ts` 的「编号空投」同一道闸)。 */
  if (ITEM_BY_ID.get(itemId) === undefined) {
    return { ok: false, kind: 'INVALID', reason: `物品 ${itemId} 不在冻结内容表里` };
  }
  /* ★ 可选订单号(见 `derivedOrderIdOf` 上方):给了就原样用,没给由下面派生。 */
  const givenOrderId = orderIdField((ctx.payload as { orderId?: unknown }).orderId);

  /* 5 报价(纯判定,零副作用):无定价 / 库存不足都在这一步被拒。 */
  const quote = host.purchaseQuote(itemId, qty);
  if (!quote.ok) {
    return { ok: false, kind: 'INVALID', reason: quote.reason };
  }

  /* 5b 扣币的前置判定(CR-33)。三项都在碰背包之前做,零副作用:
     ① 报价金额必须是正整数:0 / 小数 / NaN / 负数不许当成扣币增量送进反作弊闸;
     ② 币够不够用**按件读口**预判:闸里负 delta 不够会判 NEGATIVE 并**记违规流水**,
        诚实玩家点多了会被累计踢出,所以买不起必须在调用 `applyInventory` 之前就拒。
        读口没接(`null`)不等于没钱,如实报「链路没接」;
     ③ 同批净变化 = qty - cost,闸口要求 |净变化| ≤ `MAX_ITEM_DELTA_PER_TICK`,
        越了就在这里拒并说清上限,不让闸判 BURST 去记违规。 */
  const charge = quote.cost;
  if (storeBuy !== null && charge !== storeBuy.expectedUnitCoins) {
    return { ok: false, kind: 'INVALID', reason: '价格已变化，请重新查看货架' };
  }
  if (!Number.isInteger(charge) || charge <= 0) {
    return {
      ok: false, kind: 'INVALID',
      reason: `报价金额必须是正整数金币(实得 ${String(charge)})⇒ 未成交`,
    };
  }
  const coins = ownedItemCount(ctx, COIN_ITEM_ID);
  if (coins === null) return missingItemReadPort(ctx);
  if (coins < charge) {
    return {
      ok: false, kind: 'INVALID',
      reason: `金币不够:要 ${charge} 枚,身上只有 ${coins} 枚 ⇒ 未成交`,
    };
  }
  if (Math.abs(qty - charge) > MAX_ITEM_DELTA_PER_TICK) {
    return {
      ok: false, kind: 'INVALID',
      reason: `一次买 ${qty} 件要 ${charge} 枚金币,同批背包净变化 ${qty - charge} 超过单帧上限 ${MAX_ITEM_DELTA_PER_TICK} ⇒ 请少买几件、分次买`,
    };
  }

  /* 5c 原生宿主在冷读台账明确损坏时已经禁止本房结算。纯报价仍可查价；
     真购买则在铸凭证/改背包前拒已知禁结算。保留没这个读口的旧宿主，提交仍有原闸。 */
  if ('roomSystemsReplayBlocked' in host && typeof host.roomSystemsReplayBlocked === 'function') {
    const settlement = host.roomSystemsReplayBlocked() as { blocked?: unknown; reason?: unknown } | null | undefined;
    if (settlement?.blocked === true) {
      const reason = typeof settlement.reason === 'string' && settlement.reason.trim() !== ''
        ? settlement.reason
        : '本房间暂不能结算购买';
      return { ok: false, kind: 'INVALID', reason: `${reason} ⇒ 未成交，金币未扣` };
    }
  }

  if (storefront === null && ordinaryV1LegacyBuyHold.get(host)?.(ctx.state) === true) {
    return { ok: false, kind: 'INVALID', reason: '本房上一笔资产保存未确认，本次购买未执行，金币未扣。' };
  }

  if (storeBuy !== null && admitted?.() !== true) {
    return { ok: false, kind: 'PERMISSION', reason: '当前摊位席位已变更' };
  }

  // The old legacy global buyOnce key loses when its real retained cold
  // settlement is still present. Protect only the original exact case
  // where forward AC would fit but inverse AC would overflow. Never turn
  // the retained value (old cost) into a time or actor/item receipt.
  // A tagged, legal new, generated or otherwise unconfirmed path stays old.
  if (storefront === null && givenOrderId !== null && itemId!==COIN_ITEM_ID &&
      Number.isSafeInteger(itemId)&&Number.isSafeInteger(coins)&&
      Number.isSafeInteger(qty)&&Number.isSafeInteger(charge)) {
    const key = settleKeyOf(SETTLEMENT_ROOMS.CLOUD_DEPOT, { kind: 'ORDER', orderId: givenOrderId });
    const at = key === null ? null : ordinaryV1LegacyBuyColdReplay.get(host)?.(ctx.state,ctx.actorId,key,itemId,qty,charge,coins)??null;
    if (at !== null && Number.isSafeInteger(at) && at > 0) {
      // Verified original forward fit: the old legacy path would reach
      // its per-tick sequence increment for *every* explicit order, too.
      // Keep that same bookkeeping; no source, debit, refund or sale.
      const tick=tickOf(ctx);
      nextOrderSeq(seqBucketOf(ctx,tick),itemId);
      return { ok: false, kind: 'INVALID',
        reason: '该订单号已处理过，且当前背包已超容量。本次未扣币、未发货，无需退款。请先核对背包，不要重复购买。' };
    }
  }
  /* 6 收货并扣币,**同一批**(`applyInventory` 整批放行或整批拒 ⇒ 要么都变、要么都不变)。
     产出侧(货 +qty)必须先铸**绑定凭证**,否则按「凭空产出」拒;币是负 delta,不需要凭证。 */
  const src = bindItemSource(ctx, itemId, ItemSourcePurpose.PURCHASE);
  const gain = ctx.applyInventory(ctx.actorId, {
    ops: [{ itemId, delta: qty, source: src }, { itemId: COIN_ITEM_ID, delta: -charge }],
  });
  if (!gain.allowed) {
    /* 背包收不下 ⇒ 整批被拒,币没扣,库存**还没动**(提交在第 7 步)⇒ 无需回滚,直接拒。
       ★ 审计 P3:这张凭证已经**登记**过了,而它没有被用掉 ⇒ **显式撤销**,
       否则本 tick 内它一直是「服务端认可过的来源」(靠「消耗侧不读」兜是巧合,不是判据)。 */
    unbindItemSource(ctx, src);
    return {
      ok: false, kind: 'INVALID',
      reason: `背包收不下 ${qty} 件(${gain.rejectCode ?? '被拒'})⇒ 未成交,金币与摊位库存都不变`,
    };
  }

  /* 7 提交:成交才写库存。被拒 ⇒ 尝试按原入口撤货并把币退回。
     ★ 幂等键:显式 `orderId`(客户端给的,或本帧第几单派生的)—— 见 `derivedOrderIdOf`。 */
  let orderId: string;
  let commit: ReturnType<PurchaseCommitWithKey>;
  if (storeBuy !== null) {
    if (admitted?.() !== true || typeof host.buyAtMerchantCounter !== 'function') {
      throw new Error('Storefront seat no longer confirmed after inventory application');
    }
    orderId = storeBuy.orderId;
    commit = host.buyAtMerchantCounter(roomId, ctx.actorId, storeBuy);
  } else {
    const tick = tickOf(ctx);
    const seq = nextOrderSeq(seqBucketOf(ctx, tick), itemId);
    orderId = givenOrderId ?? derivedOrderIdOf(ctx, itemId, tick, seq);
    /* The legacy submit must still bind this to the original world. */
    const commitFn = host.purchaseCommit as PurchaseCommitWithKey;
    commit = commitFn.call(host, itemId, qty, { actorId: ctx.actorId, orderId });
  }
  if (!commit.ok) {
    if (storeBuy !== null && admitted?.() !== true) throw new Error('Cannot confirm the seat for a storefront refund');
    /* ★ 审计 P0-2:退货是**负 delta**(把这 qty 件拿回去),不是产出 ⇒
       **不发凭证**。修前这里 `grantItemSource(refundSrc)` ⇒ 一张退款凭证凭空多出来,
       而且和正向那条一样不绑 itemId。负 delta 也不需要 source(凭证链只约束产出侧)。
       CR-33:币要**一起退**。退币是 +charge,属产出侧 ⇒ 必须先铸一张**绑到 755** 的购买凭证
       (与收货那张是两张:令牌绑 行为人 / 物品 / 用途 / tick,换物品即伪造)。 */
    const coinSrc = bindItemSource(ctx, COIN_ITEM_ID, ItemSourcePurpose.PURCHASE);
    const refund = ctx.applyInventory(ctx.actorId, {
      ops: [{ itemId, delta: -qty }, { itemId: COIN_ITEM_ID, delta: charge, source: coinSrc }],
    });
    if (!refund.allowed) unbindItemSource(ctx, coinSrc);
    // A failed reversal is an unknown storefront settlement, not a fresh-buy opportunity.
    if (storeBuy !== null && !refund.allowed) {
      throw new Error('货架成交被拒且退款也被拒，无法确认本次结算');
    }
    return {
      ok: false, kind: 'INVALID',
      reason: refund.allowed
        ? `成交提交被拒(${commit.reason})⇒ 已撤回 ${qty} 件货并退回 ${charge} 枚金币`
        : `成交提交被拒(${commit.reason})⇒ 退回也被拒(${refund.rejectCode ?? '被拒'})，请先核对背包与金币，不要重复购买`,
    };
  }

  if (storeBuy !== null) {
    const stock = commit.stockOfItem;
    if (admitted?.() !== true || commit.replayed !== false || commit.cost !== charge ||
      typeof stock !== 'number' || !Number.isSafeInteger(stock) || stock < 0) {
      throw new Error('Storefront settlement was not confirmed by the native depot');
    }
    return {
      ok: true, kind: 'OK', effect: {
        kind: 'merchant-purchase', roomId, stallX: storeBuy.x, stallY: storeBuy.y,
        itemId, qty: 1, cost: charge, stock, orderId, roomKey: 'CLOUD_DEPOT', charged: true,
      },
    };
  }
  /* 8 成交回执。`cost` 是**实际扣掉**的金币数(与第 6 步那条 -charge 同值),`charged: true`。 */
  return {
    ok: true, kind: 'OK',
    effect: {
      itemId,
      qty,
      cost: charge,
      /* ★ 提交时的实测库存(权威),不是 `quote.stock` 那张报价快照 ——
         两者在「报价之后、提交之前库存又被动过」时会分叉。
         `?? quote...` 只是给**不返回该字段的老世界源/测试桩**兜底:它们连
         第三参都不接,拿不到实测值;权威路径仍是 `commit.stockOfItem`。 */
      stock: commit.stockOfItem ?? quote.stock[itemId] ?? 0,
      /* ★ 本单的幂等键(显式派生或客户端给的)如实回执 —— 「这一单凭什么不被当重放」
         是可判定事实,不该只活在服务端内存里。 */
      orderId,
      roomKey: 'CLOUD_DEPOT',
      charged: true,
    },
  };
};
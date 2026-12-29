/**
 * `USE_ALCHEMY_FURNACE` —— **在炼金台上炼一件东西**。
 *
 * ## ⚠️ 这一版是**本地确定性实现**;LLM 炼金的接线**不在本轮**
 *
 * 炼金台在内容层是 `536`【AI核心】万物奇想炼金炉(`recipe: {157:4,116:4,130:2}`),
 * 手册给它的功能是「自由放入任意 2~4 件非蓝图物品,**调用大模型** + 特定属性算法
 * 生成全新奇物」;`rooms/effects.ts` 的 `ROOM_EFFECT_DECISION.ALCHEMY_LAB` 也写着
 * 「需 LLM 与陈列系统 ⇒ 未实装」;世界侧的 `WorldSim.forgeAlchemy()` 走的正是
 * `alchemy/index.ts` 的 LLM 编排(`createAlchemyService` + `StubLlmClient`)。
 *
 * ⇒ 那条路**不接外部服务**:本文件**不**调用 `forgeAlchemy`,也**不** import
 *   `server/src/alchemy/**`。接上来的是台面的**确定性**语义:
 * ```ts
 *   站在炼金室(ALCHEMY_LAB) + 内容层已有配方的产物  ⇒ 扣材料、给产物
 * ```
 * 「任意材料 → 全新奇物」(自由炼金)仍然是未实装项,留给 LLM 那一轮;
 * 本文件在回执里如实带上 `freeForge: false`,不假装它已经是自由炼金。
 *
 * ## 站位判定读哪里(以及为什么该口不在契约里)
 *
 * 动作**不**自己识别房间 —— 那会是第二份实现。判定读世界源慢帧的产出
 * `lastRoomEffects[].roomKey`,即 `rooms/effects.ts` 的 `stepRoomEffects`
 * **消费过的那个 `roomKey`**(`WorldSim.tickRoomEffects` 逐玩家写入)。
 * 与 `actions/sleep.ts` 读 `roomEffectOf()` 是**同一手法**。
 *
 * 为什么不是直接 `roomEffectOf()`:`RoomEffectState` 只有
 * `inOnsen/inBedroom/inForge/inCanteen` 四个字段,炼金室是
 * `SYSTEM_UNLOCK`(无逐玩家状态位)⇒ 那个口拿不到 `ALCHEMY_LAB`。
 * `lastRoomEffects` 是同一慢帧的**姊妹产物**,`roomKey` 就在它上面。
 *
 * ⚠️ ★ 2026-11-18(第五轮 P2):`lastRoomEffects` **已经**正式写进
 *   `WorldSaveHost`(`net/room.ts` 的可选成员,形状只留 `playerId` / `roomKey`
 *   这两维)⇒ 本文件不再需要局部窄类型 `AlchemyLabReadPort` / `as unknown as`。
 *   缺这一项(老宿主 / 慢帧还没跑到)时动作仍显式回 `INVALID`,不静默跳过。
 *
 * ## 三件必须**在同一处**做的事(照 `craft.ts` / `material.ts` 的纪律)
 *
 *   1 **权限闸**写在这里 —— 世界方法没有「谁」这个参数;权限位以
 *     `ACTION_PERMISSION.USE_ALCHEMY_FURNACE = 'publicStorage'` 为准
 *     ⇒ MEMBER / GUEST 在闸上被拦(`PERMISSION_MATRIX` 里两者都是 `false`),
 *     且**不产生任何副作用**。本文件不发明额外规则。
 *   2 材料扣减与产物入包**都**走 `ctx.applyInventory` —— 反作弊的总量守恒与
 *     凭证链都在那条路上,绕过它 = 绕过了本仓唯一的物品真值来源;
 *     产出侧必须**先** `bindItemSource(…, itemId, CRAFT)` **再** `applyInventory(+n, source)`,
 *     否则 `checkInventory` 会按「凭空产出」拒(`ITEM_FROM_NOTHING`)。
 *   3 事务性:**产物收不下就把材料退回去**(带 source 的 +delta),不吞材料。
 *
 * ## 配方与材料匹配的唯一出处是内容层
 *
 * 只调 `matchRecipeByTags`(`shared/constants/items.ts` 的 CR-17 实现:确定件 +
 * 留白槽逐槽扣减),与 `CRAFT` **同一份**匹配器。这里**不新增配方表**、
 * 不复述留白语义 —— 两份实现今天一致、迟早漂移(`#245` 的「任意染料」)。
 *
 * ⚠️ 材料明细**只认服务端按件账**(审计 P1):报文里的 `have` 不再参与结算
 *   —— 修前它既是**唯一**的配方输入,又只有「总量」兜底 ⇒ 总量够就能拿别的
 *   道具冒充配方材料。现在读 `RoomRuntime.authoritativeItemCount`(与
 *   `use_item.ts:145` 同一口径);缺读口 ⇒ `NOT_IMPLEMENTED`,不退回信客户端。
 *
 * ## 报文契约
 *
 * ```ts
 * { itemId: number, orderId?: string }
 * ```
 *
 * ★ `orderId` 是**请求号**(WS-FND-96 幂等键的一维):同一单号重发 ⇒ 世界侧按
 * 「已结算」拒掉,`craftCount` / 冠名 / 537 陈列一位不动。缺省(老客户端没这个
 * 字段)由世界侧退化成 `(actorId, 材料, 帧)` 派生键 —— 本文件**不发明**订单号。
 *
 * ★ **判重前移**(审计 P2,修前判重在发放之后):`orderId` 现在**先预占**再扣料/发放,
 *   见第 7 步的「订单预占」与 `claimFurnaceOrder`。修前的顺序是
 *   `spend → gain → brewAtFurnace(orderId)` ⇒ 同一单重放会**真的炼出第二炉**,
 *   只有 537 陈列被世界侧拒掉;现在预占失败 ⇒ 直接拒且**零副作用**。
 */
import { ROOM_RECIPES } from '../../../../shared/constants/bosses.ts';
import { ITEM_BY_ID, matchRecipeByTags } from '../../../../shared/constants/items.ts';
import { ALCHEMY_FURNACE_ID, ALCHEMY_GALLERY_ID, DEW_ITEM_ID } from '../../../../shared/types/alchemy.ts';
import { SETTLEMENT_LEDGER_CAPACITY, SETTLEMENT_ROOMS, settleKeyOf } from '../../systems/idempotency.ts';
import { WorldSim } from '../../sim/world_sim.ts';
import { ItemSourcePurpose } from '../anticheat.ts';
import { authoritativeStock, bindItemSource, missingItemReadPort, unbindItemSource } from './item_source.ts';
import type { ActionOutcome, EffectRecord, EffectValue, WorldSaveHost } from '../room.ts';
import type { ActionContext, ActionHandler, AlchemyForgePort, AlchemyForgeSettled } from './types.ts';

/**
 * 炼金实验室的房间 key(内容层 `ROOM_RECIPES` 里 `required: [536, 537]` 的那条)。
 *
 * 写成常量而不是散在理由文本里:`stepRoomEffects` / `ROOM_EFFECT_DECISION`
 * 也按同一个字面量判定,两侧必须逐字一致。
 */
export const ALCHEMY_LAB_ROOM_KEY = 'ALCHEMY_LAB';

/**
 * `effect` 的声明形状:**直接用 `room.ts` 的那一份**(递归 JSON 值)。
 *
 * ★ 2026-11-18(第五轮 P1):修前这里是 `NonNullable<ActionOutcome['effect']>`
 * (值域只允许标量),于是 `consumed` / `certificate` / `gallery` 三个嵌套项只能靠
 * `as unknown as EffectRecord` 绕过。现在契约自己允许嵌套 ⇒ **一个 `as` 都不需要**。
 */

/**
 * `WorldSaveHost.brewAtFurnace` 的**带请求号**形态。
 *
 * `net/room.ts` 的契约仍是 `opts { affinity, suggestedSLogic, at }`(本批只允许改本
 * 文件),而世界侧 `WorldSim.brewAtFurnace` 已接受 `opts.orderId` 并把它当**幂等键**
 * (`ALCHEMY_LAB@ORDER:<订单号>`,见 `systems/idempotency.ts`)。
 * ⇒ 这里收窄一次,只为把请求号透传下去;契约补进 `room.ts` 之后删掉本别名。
 */
type FurnaceBrewWithOrder = (
  actorId: string,
  itemIds: readonly number[],
  opts?: { affinity?: number; suggestedSLogic?: number; at?: number; orderId?: string },
) => ReturnType<NonNullable<WorldSaveHost['brewAtFurnace']>>;

/* ═══════════════ 1'. 订单预占(pre-claim):判重前移的落点 ═══════════════ */

/** 一次预占的结果:`ok:false` ⇒ 这张单**已经结算过**,调用方必须整笔拒绝且零副作用。 */
export type FurnaceClaim =
  | { ok: true; key: string; at: number }
  | { ok: false; key: string; seenAt: number; reason: string };

/**
 * 每个**房间实例**一份预占表(`WeakMap` 的键是 `ctx.state` 的对象身份)。
 *
 * 为什么按实例身份而不是按 `roomId`:它只是「这一单在本房间里有没有结算过」的
 * 在线索引,随房间销毁一起消失即可;按 `roomId` 会让**重建的同 id 房间**继承
 * 上一个世界的订单(判据夹具里同 id 的两个房间会互相污染)。`WeakMap` 同时
 * 保证它不随创建过的房间数增长。
 */
const FURNACE_CLAIMS = new WeakMap<object, Map<string, number>>();

/** Read-only and only bound by the original native file Room for this action. */
export interface NativeBrickOverflowReadPort {
  readExactNativeBrickDoubleOverflow(host: WorldSaveHost): boolean;
}
export interface NativeStoneAxeAlchemyOverflowReadPort {
  readExactNativeStoneAxeAlchemyDoubleOverflow(host: WorldSaveHost): boolean;
}
export interface NativeLegacyBottleAlchemyOverflowReadPort {
  readExactNativeLegacyBottleAlchemyDoubleOverflow(host: WorldSaveHost): boolean;
}
type OriginalColdFurnaceSeenAt = (state: ActionContext['state'], actorId: string, key: string) => number | null;
const ordinaryV1FixedAlchemyLedgerHolds = new WeakMap<WorldSaveHost, {
  readonly brew: NonNullable<WorldSaveHost['brewAtFurnace']>;
  readonly blocked: (state: ActionContext['state']) => boolean;
  readonly coldSeenAt?: OriginalColdFurnaceSeenAt;
}>();

/** Bind only the ordinary native assembly's read of the exact fixed-furnace ledger gate. */
export function bindOrdinaryV1FixedAlchemyLedgerHold(
  host: WorldSaveHost,
  blocked: (state: ActionContext['state']) => boolean,
  coldSeenAt?: OriginalColdFurnaceSeenAt,
): void {
  const brew = host.brewAtFurnace;
  if (typeof brew === 'function') ordinaryV1FixedAlchemyLedgerHolds.set(host, {
    brew, blocked, ...(coldSeenAt === undefined ? {} : { coldSeenAt }),
  });
}
// Display provenance only. An explicitly in-memory ordinary room has no file ledger hold.
const explicitMemoryBrickGallerySources = new WeakMap<WorldSaveHost, {
  readonly brew: NonNullable<WorldSaveHost['brewAtFurnace']>;
  readonly current: (state: ActionContext['state'], actorId: string) => boolean;
}>();

export function bindExplicitMemoryV1BrickGallerySource(
  host: WorldSaveHost,
  current: (state: ActionContext['state'], actorId: string) => boolean,
): void {
  const brew = host.brewAtFurnace;
  if (typeof brew === 'function' && !explicitMemoryBrickGallerySources.has(host)) {
    explicitMemoryBrickGallerySources.set(host, { brew, current });
  }
}

/** `ctx.state` 不是对象的手搓桩(单测夹具)共用一份 —— 只有那些桩会走到这里。 */
const STUB_FURNACE_CLAIMS = new Map<string, number>();

/** 本房间(或桩)的预占表;懒建。 */
function claimLedgerOf(state: unknown): Map<string, number> {
  if (state === null || typeof state !== 'object') return STUB_FURNACE_CLAIMS;
  const key = state as object;
  let m = FURNACE_CLAIMS.get(key);
  if (m === undefined) {
    m = new Map<string, number>();
    FURNACE_CLAIMS.set(key, m);
  }
  return m;
}

/**
 * 这一单的键 = **世界侧那把键**(`ALCHEMY_LAB@ORDER:<命名空间串>`),由
 * `systems/idempotency.ts:settleKeyOf` 归一 —— 本文件不另写一份键格式。
 *
 * ## ★ 两套键必须**不同命名空间 + 转义**(第三轮实测 P2)
 *
 * 修前显式订单号与派生键共用同一形 `ALCHEMY_LAB@ORDER:<串>`:客户端只要自造
 * `orderId = "<别人的 actorId>#<材料>#<帧>"`,就与**别人合法炼金**的派生键**撞同一把**,
 * 把对方那一炉永久判成重放(而且自己还顶了对方的键)。
 *
 * 现在两条路各自加**命名空间前缀**并把内部串 `encodeURIComponent` 转义:
 * ```
 * 显式订单号(报文给了)  ⇒ `req:<percent-encode(orderId)>`
 * 派生键(报文没给)      ⇒ `der:<percent-encode(actor#材料升序#帧)>`
 * ```
 * 前缀不同 ⇒ 显式串**永远**造不出派生键(转义是单射,`#` / `:` / `%` 都被编码);
 * 两个玩家的派生键本来就含 actorId,前缀 + 转义只让它更不可伪造。
 * ⚠️ 这个命名空间串**就是**透传给 `brewAtFurnace` 的 `orderId`(见 `furnaceOrderIdOf`)
 *    —— 动作侧预占键与世界侧台账键必须逐字同形,否则判重前移就失效。
 */

/** 显式订单号那一套键的命名空间前缀(见上)。 */
export const FURNACE_KEY_NS_EXPLICIT = 'req';
/** 派生(报文没给订单号)那一套键的命名空间前缀(见上)。 */
export const FURNACE_KEY_NS_DERIVED = 'der';

/**
 * **这一单透传给世界侧的 `orderId`**:命名空间前缀 + 转义后的串(见上)。
 *
 * 动作侧预占键与 `WorldSim.brewAtFurnace` 的台账键都取它(`settleKeyOf` 再套
 * `ALCHEMY_LAB@ORDER:` 前缀)⇒ 两侧逐字同形。动作侧**一律**显式喂它(即使报文没给
 * 订单号也自己派生),于是世界侧不再走它自己的退化路径,两套键不可能再撞。
 */
export function furnaceOrderIdOf(
  actorId: string,
  consumedIds: readonly number[],
  tick: number,
  orderId: string | null,
): string {
  const sorted = [...consumedIds].sort((a, b) => a - b);
  if (orderId === null) {
    return `${FURNACE_KEY_NS_DERIVED}:${encodeURIComponent(`${actorId}#${sorted.join('_')}#${tick}`)}`;
  }
  return `${FURNACE_KEY_NS_EXPLICIT}:${encodeURIComponent(orderId)}`;
}

/**
 * 这一单的**预占键** = 世界侧那把键。命名空间串由 `furnaceOrderIdOf` 给,这里只套
 * `settleKeyOf` 的房间前缀(与 `WorldSim.brewAtFurnace` 同一处归一)。
 */
export function furnaceClaimKeyOf(
  actorId: string,
  consumedIds: readonly number[],
  tick: number,
  orderId: string | null,
): string {
  const namespaced = furnaceOrderIdOf(actorId, consumedIds, tick, orderId);
  return settleKeyOf(SETTLEMENT_ROOMS.ALCHEMY_LAB, { kind: 'ORDER', orderId: namespaced })
    ?? `${ALCHEMY_LAB_ROOM_KEY}@ORDER:${namespaced}`;
}

/**
 * 占键(判重**前移**的那一步):第一次成功,第二次(以及之后每一次)拒。
 *
 * 与 `claimSettlement` 的语义逐条相同,但台账是**按房间实例**的在线索引
 * (见 `FURNACE_CLAIMS`):权威结算仍在世界侧 `brewAtFurnace`。
 * ⚠️ 失败(材料扣不动 / 产物收不下 / 世界侧拒)必须 `releaseFurnaceOrder` ——
 * 先占键再判成败会把订单永久锁死,那是比重复结算更坏的缺陷。
 *
 * ★ **线上索引也有界**(第三轮实测 P2):键来自客户端可控的 `orderId`,只增不删会让
 *   本房间实例的索引在世代内无界;`Map` 保序 ⇒ 超 `SETTLEMENT_LEDGER_CAPACITY` 就删
 *   **最老插入**的一条(与 `claimSettlement` 同一 FIFO 口径)。
 */
export function claimFurnaceOrder(state: unknown, key: string, at: number): FurnaceClaim {
  const ledger = claimLedgerOf(state);
  const seenAt = ledger.get(key);
  if (seenAt !== undefined) {
    return {
      ok: false, key, seenAt,
      reason: `订单 ${key} 已在 ${seenAt} 结算过(重放)`,
    };
  }
  const t = Number.isFinite(at) ? at : 0;
  ledger.set(key, t);
  while (ledger.size > SETTLEMENT_LEDGER_CAPACITY) {
    const oldest = ledger.keys().next();
    if (oldest.done === true) break;
    ledger.delete(oldest.value);
  }
  return { ok: true, key, at: t };
}

/** 释放预占(失败路径专用;**幂等**)。 */
export function releaseFurnaceOrder(state: unknown, key: string): void {
  claimLedgerOf(state).delete(key);
}

/** 丢弃本房间(实例)的全部预占 —— `RESET_WORLD` 成功回执路径调它。 */
export function forgetFurnaceClaims(state: unknown): void {
  claimLedgerOf(state).clear();
}

/** 当前 tick(与 `item_source.ts` 的令牌 tick 同一读数;桩没有 `state` ⇒ 0)。 */
function tickOf(ctx: ActionContext): number {
  const state = ctx.state as unknown as { meta?: { tick?: number } } | null | undefined;
  return typeof state?.meta?.tick === 'number' ? state.meta.tick : 0;
}

/**
 * 从 payload 里取**可选的**字符串维:缺项 / 非字符串 / 纯空白 ⇒ `null`。
 *
 * 不猜默认值(空串不是订单号),也不拒绝 —— 这是**可选**维,老报文没有它仍合法;
 * 缺省形态由世界侧给(见文件头)。
 */
function orderIdField(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s === '' ? null : s;
}

/** 从 payload 里取一个有限数;不是数或缺失 ⇒ `null`(调用方显式拒绝)。 */
function numField(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 世界侧拒绝是不是「这一单**已经进过世界台账**」(重放)?
 *
 * ⚠️ 本仓的 `WorldSaveHost.brewAtFurnace` 契约里**没有**结构化的 `replayed` 字段
 * (只有 `ok` + `reason`)⇒ 只能按理由里那把幂等键的措辞判。这里的正/负样本是
 * `systems/wiring.ts:brewInLabOnce` 与 `systems/alchemy_lab.ts:brewAndRecord` 的两句:
 *   · 重放:`订单 … 已在 … 结算过(幂等键 …)⇒ 拒绝,陈列不变`;
 *   · 其它(例:确定性配方只放 1 件,而 536 的**自由炼金**路径要求 2~4 件):
 *     `材料件数 1 不在 [2, 4]`。
 * 只有前者才是「静默出货」的形状(重复出第二炉);后者是陈列路径自身的输入约束,
 * 产物该照发。契约补上 `replayed?: boolean` 之后,把这一句换成结构化字段即可。
 */
function worldRejectionLooksLikeReplay(reason: string | undefined): boolean {
  if (typeof reason !== 'string') return false;
  return reason.includes('结算过') || reason.includes('重放') || reason.includes('幂等');
}

/* ⚠️ 修前这里有 `AlchemyPayload` / `stockField`:材料明细取自报文里的 `have`
   (客户端自报)。审计 P1 之后材料只从**按件权威账**读,两个符号已删。 */

/**
 * `USE_ALCHEMY_FURNACE`:站上炼金台,按内容层配方炼一份。
 *
 * 判序与回执(逐条对着判据):
 *   1 越权 ⇒ `PERMISSION`(`publicStorage`:MEMBER / GUEST 都无权),**零副作用**;
 *   2 没有世界源 ⇒ `NOT_IMPLEMENTED`(与 `material.ts` 同一契约:没有世界就没有
 *     可站的地面,更谈不上炼金台 —— 不能报成「你没权限」或「参数不对」);
 *   3 拿不到该玩家的房间归属(不在世界里 / 慢帧还没跑到)⇒ `INVALID`;
 *   4 当前房间不是 `ALCHEMY_LAB` ⇒ `INVALID`(失败路径**不动**背包);
 *   5 报文缺项 / 产物不在内容表 / 产物没有配方 ⇒ `INVALID`;
 *   6 配方不满足(材料不足)⇒ `INVALID`,**一个材料都不扣**;
 *   7 ★ **订单预占失败(同一单已结算过)⇒ `INVALID`,材料没扣、产物没发(判重前移)**;
 *   8 材料扣减被拒 ⇒ `INVALID`(预占已释放);
 *   9 产物收不下 ⇒ **退回材料** + `INVALID`(不吞;产物凭证已撤销,预占已释放);
 *   10 世界侧**判重(重放)** ⇒ `INVALID` + **回滚**(撤产物 / 收产物 / 释预占 / 退材料);非重放的
 *      世界侧拒绝(如 1 件材料进不了 [2,4] 的陈列路径)⇒ 产物照发,只在 `galleryNote` 带因;
 *   11 成功 ⇒ `OK` + `effect`(材料、产物、实际消耗明细)。
 */
export const useAlchemyFurnace: ActionHandler = (ctx: ActionContext): ActionOutcome => {
  /* 1 权限闸:越权在此返回,且**未产生任何副作用**(背包一个数都没动)。 */
  const gate = ctx.authorize(ctx.actorId, ctx.action);
  if (!gate.allowed) return { ok: false, kind: 'PERMISSION', reason: gate.reason };

  /* 2 没有世界源 ⇒ 没有地面、没有房间可判。显式 NOT_IMPLEMENTED,
     不写成 `?.` 之后静默跳过(与 `materialsOf() === null` 同一条纪律)。 */
  if (ctx.host === null) {
    return {
      ok: false, kind: 'NOT_IMPLEMENTED',
      reason: '本房间没有世界源 ⇒ 没有炼金室可确认(也就没有可站的炼金台)',
    };
  }

  /* ★ WS-FND-248 新形态:`{ collect: true }` 取回 / `{ itemIds: [...] }` 材料合成(三层路线)。
     端口可选:宿主没给(老宿主 / 手搓桩)⇒ 这两种报文原样落到下面的旧路径,
     与修前逐位相同(照样回「需要 itemId」)。两者同时出现时 `collect` 优先。
     取回**不**判站位:结果在按玩家的邮箱里,人走出炼金室 / 离线再回来都得取得到。 */
  const forgePort = ctx.alchemyForge;
  if (forgePort !== undefined) {
    const p = ctx.payload as { collect?: unknown; itemIds?: unknown };
    if (p.collect === true) return collectForge(ctx, forgePort);
    if (p.itemIds !== undefined) return submitForge(ctx, ctx.host, forgePort);
  }

  /* 3/4 站位:只认世界源慢帧的房间判定(判定本体与理由见 `labStandingRejection`)。 */
  const standing = labStandingRejection(ctx.host, ctx.actorId, 'legacy');
  if (standing !== null) return standing;

  /* 5 参数:缺项/形状不对一律显式拒绝(不猜默认值)。 */
  const itemId = numField(ctx.payload.itemId);
  if (itemId === null || !Number.isInteger(itemId)) {
    return { ok: false, kind: 'INVALID', reason: '需要 itemId(整数,内容表里的产物)' };
  }
  /* ★ WS-FND-96 请求号(**可选**维):报文给了就透传给世界侧当幂等键
     (`ALCHEMY_LAB@ORDER:<订单号>`);没给由世界侧退化成 `(actorId, 材料, 帧)`。
     它不是必填项 ⇒ 缺了也不拒(老报文的成功路径逐位不变),但**给了就必须原样用**。 */
  const orderId = orderIdField((ctx.payload as { orderId?: unknown }).orderId);
  /* ★ 材料明细只认**服务端按件账**(审计 P1):报文里的 `have` 不再参与结算。
     缺读口 ⇒ 显式 NOT_IMPLEMENTED(不退回"信客户端")。 */
  const stock = authoritativeStock(ctx);
  if (stock === null) return missingItemReadPort(ctx);

  const reply = brewTemplateProduct(ctx, ctx.host, itemId, orderId, stock);
  const effect = reply.effect;
  if (!reply.ok || effect === undefined) return reply;
  const name = typeof effect.itemId === 'number' ? ITEM_BY_ID.get(effect.itemId)?.name : undefined;
  const produced = effect.produced;
  if (!name || typeof produced !== 'number' || !Number.isSafeInteger(produced) || produced <= 0) return reply;
  // The existing HUD line describes paid output, not the gallery or a queued job.
  return { ...reply, effect: { ...effect, line: `已放入背包：${name} ×${produced}` } };
};

/**
 * 内容表(固定模板)路线的整笔事务:产物与配方校验 → 匹配 → 订单预占 → 扣料 → 发货 →
 * 陈列记账,以及每一步失败的回滚。**旧 `{ itemId }` 形态与新 `{ itemIds }` 的模板路线共用这一份**
 * (不抄第二遍 ⇒ 预占 / 回滚 / 重放判重只有一处实现)。
 */
function brewTemplateProduct(
  ctx: ActionContext,
  host: WorldSaveHost,
  itemId: number,
  orderId: string | null,
  stock: Record<number, number>,
  explicitMaterialTemplate = false,
): ActionOutcome {
  /* 5' 产物必须在冻结内容表里、且有配方 —— 「编号空投」与「无配方产物」都拒。 */
  const def = ITEM_BY_ID.get(itemId);
  if (def === undefined) {
    return { ok: false, kind: 'INVALID', reason: `物品 ${itemId} 不在冻结内容表里` };
  }
  if (def.recipe === undefined && def.recipeAnyTag === undefined) {
    return { ok: false, kind: 'INVALID', reason: `#${itemId}(${def.name})没有配方,不是可炼制的产物` };
  }

  /* 6 配方匹配**只走内容层那一份**(`matchRecipeByTags`):先确定件、再逐个填留白槽。
     别在这里再写一遍配方表或留白语义 —— 那就是本仓反复点名的「两份实现」。 */
  const match = matchRecipeByTags(itemId, stock);
  if (!match.ok) {
    /* 材料不足是 **INVALID**(状态不对),**不是** PERMISSION。 */
    return { ok: false, kind: 'INVALID', reason: `材料不足:${match.reason ?? '配方不满足'}` };
  }

  /* 配方里写 0 的登记项(如 `523` 的 `163: 0`)不产生操作:delta 0 不是一次增减。 */
  const spendOps = Object.entries(match.consumed)
    .map(([k, n]) => ({ itemId: Number(k), delta: -n }))
    .filter((op) => op.delta !== 0);

  /* ── 7 ★ **订单预占(判重前移)**:先 claim 订单,再扣料/发放 ──
     审计 P2:修前的顺序是 `spend` → `gain` → `brewAtFurnace(orderId)`,判重发生在
     **发完东西之后** ⇒ 同一单重放时材料被扣、产物被发,**第二炉**已经出来了,
     只有 537 的陈列被世界侧拒掉(回执里那一句 `galleryNote`)。那正是「判重晚一步」。

     现在:预占在本步发生 —— 任何副作用之前。失败 ⇒ 直接拒且**零副作用**
     (材料没扣、产物没发、陈列没动)。预占成功后才扣料/发放;发放失败或产物
     收不下(材料已退回)时**释放预占** —— 那一单并没有结算,补齐条件后同单号仍可炼
     (与 `systems/idempotency.ts` 的纪律 2「只有成功才占键」同口径)。

     ⚠️ 权威结算仍在世界侧 `brewAtFurnace`(它按同一把键 `ALCHEMY_LAB@ORDER:<订单号>`
     记进 `roomSystemsState.settled`)—— 这里**不是第二张结算台账**,而是
     「在扣任何东西之前先确认这单没结算过」的那一步。键由 `settleKeyOf` 归一,
     两侧逐字同形(命名空间 + 转义后的串见 `furnaceOrderIdOf`;动作侧**一律**显式喂它,
     世界侧不再走自己的退化路径 ⇒ 显式串与派生键不可能撞)。 */
  const tick = tickOf(ctx);
  const consumedIds = Object.entries(match.consumed)
    .filter(([, n]) => n > 0)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);
  /* ★ 这一单的**世界侧 orderId**(命名空间 + 转义):预占键与 `brewAtFurnace` 的台账键
     都取它 ⇒ 两侧同形。见 `furnaceOrderIdOf` 上方「两套键必须不同命名空间」。 */
  const claimOrderId = furnaceOrderIdOf(ctx.actorId, consumedIds, tick, orderId);
  const claimKey = furnaceClaimKeyOf(ctx.actorId, consumedIds, tick, orderId);
  const ledgerHold = ordinaryV1FixedAlchemyLedgerHolds.get(host);
  // A real online duplicate keeps its original reply. A corrupt native ledger
  // is not proof of any earlier order; do not reserve, debit or give a product.
  if (ledgerHold !== undefined && ledgerHold.brew === host.brewAtFurnace &&
      FURNACE_CLAIMS.get(ctx.state)?.has(claimKey) !== true && ledgerHold.blocked(ctx.state)) {
    return { ok: false, kind: 'INVALID', reason: '本房炼金账暂无法核对；这次没有扣材料，也没有发成品。' };
  }
  // A proved split debit would succeed, but the same material cannot be
  // returned and the brick cannot enter after this room's real reprojection.
  // Do not evict a prior order from the preclaim window on this safe refusal.
  if (explicitMaterialTemplate && itemId === 153 && def.station === 503 &&
      def.recipeAnyTag === undefined && (def.output ?? 1) === 1 &&
      spendOps.length === 1 && spendOps[0]?.itemId === 107 && spendOps[0]?.delta === -2 &&
      boundOriginalNativeFurnace(host) && FURNACE_CLAIMS.get(ctx.state)?.has(claimKey) !== true &&
      (ctx as ActionContext & Partial<NativeBrickOverflowReadPort>).readExactNativeBrickDoubleOverflow?.(host) === true) {
    return { ok: false, kind: 'INVALID', reason: '背包暂时放不下红砖，请先腾出空间；这次未扣红黏土。' };
  }
  // The original explicit two-pine/two-stone template has the same split
  // transaction. Refuse only when its exact native debit would pass but
  // both its one-tool grant and its four-material refund would overflow.
  if (explicitMaterialTemplate && itemId === 201 && def.station === 502 &&
      def.recipeAnyTag === undefined && (def.output ?? 1) === 1 &&
      spendOps.length === 2 && spendOps[0]?.itemId === 101 && spendOps[0]?.delta === -2 &&
      spendOps[1]?.itemId === 106 && spendOps[1]?.delta === -2 &&
      FURNACE_CLAIMS.get(ctx.state)?.has(claimKey) !== true && boundOriginalNativeFurnace(host) &&
      originalNativeLabStillHere(host,ctx.actorId) === true &&
      (ctx as ActionContext & Partial<NativeStoneAxeAlchemyOverflowReadPort>).readExactNativeStoneAxeAlchemyDoubleOverflow?.(host) === true &&
      originalNativeLabStillHere(host,ctx.actorId) === true) {
    return { ok: false, kind: 'INVALID', reason: '背包暂时放不下暖松石刃斧，请先腾出空间；这次未扣暖松原木和云母圆石。' };
  }
  // The original legacy { itemId: 165 } already makes three bottles from
  // one #108. If its real debit can pass but both the grant and its refund
  // would overflow, keep the old refusal without losing that one material.
  // An existing online preclaim or the old native ledger hold remains first.
  if (!explicitMaterialTemplate && itemId === 165 && def.station === 503 &&
      def.recipeAnyTag === undefined && def.output === 3 &&
      spendOps.length === 1 && spendOps[0]?.itemId === 108 && spendOps[0]?.delta === -1 &&
      FURNACE_CLAIMS.get(ctx.state)?.has(claimKey) !== true && boundOriginalNativeFurnace(host) &&
      originalNativeLabStillHere(host,ctx.actorId) === true &&
      (ctx as ActionContext & Partial<NativeLegacyBottleAlchemyOverflowReadPort>).readExactNativeLegacyBottleAlchemyDoubleOverflow?.(host) === true &&
      originalNativeLabStillHere(host,ctx.actorId) === true) {
    return { ok: false, kind: 'INVALID', reason: '背包暂时放不下陶瓷空药水瓶，请先腾出空间；这次未扣琉璃石英砂。' };
  }
  // Only the already recovered same original explicit #201 order can
  // avoid the old spend/gain/late-replay rollback. V4 proves a room-wide
  // settlement key and its at, not the historical craft's actor or item.
  // Keep the old hot and corrupt/refusal priority and bounded ledger.
  if (explicitMaterialTemplate && itemId === 201 && orderId !== null && def.station === 502 &&
      def.recipeAnyTag === undefined && (def.output ?? 1) === 1 &&
      spendOps.length === 2 && spendOps[0]?.itemId === 101 && spendOps[0]?.delta === -2 &&
      spendOps[1]?.itemId === 106 && spendOps[1]?.delta === -2 &&
      FURNACE_CLAIMS.get(ctx.state)?.has(claimKey) !== true && boundOriginalNativeFurnace(host) &&
      ledgerHold?.coldSeenAt !== undefined && originalNativeLabStillHere(host, ctx.actorId) === true) {
    try {
      const at = ledgerHold.coldSeenAt(ctx.state, ctx.actorId, claimKey);
      if (typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 &&
          host.exportRoomSystemsSnapshot === WorldSim.prototype.exportRoomSystemsSnapshot &&
          host.roomSystemsReplayBlocked === WorldSim.prototype.roomSystemsReplayBlocked &&
          !WorldSim.prototype.roomSystemsReplayBlocked.call(host).blocked) {
        const current = WorldSim.prototype.exportRoomSystemsSnapshot.call(host).keys.filter(e => e.key === claimKey);
        if (current.length === 1 && current[0]?.at === at &&
            originalNativeLabStillHere(host, ctx.actorId) === true) {
          return { ok: false, kind: 'INVALID',
            reason: `订单 ${claimKey} 已在 ${at} 结算过(重放) ⇒ 未消耗任何材料、未产出任何东西` };
        }
      }
    } catch { /* No new refusal without the exact old positive source. */ }
  }
  const claim = claimFurnaceOrder(ctx.state, claimKey, tick);
  if (!claim.ok) {
    return {
      ok: false, kind: 'INVALID',
      reason: `${claim.reason} ⇒ 未消耗任何材料、未产出任何东西`,
    };
  }

  /* 8 **先扣材料**:整批 ops 一次提交 ⇒ 反作弊要么全过要么全拒,
     不存在「扣了一半」。消耗是负 delta,不需要 source(凭证链只约束产出侧)。 */
  const spend = ctx.applyInventory(ctx.actorId, { ops: spendOps });
  if (!spend.allowed) {
    /* 扣料都没成 ⇒ 这一单**没有结算** ⇒ 释放预占(否则一次失败把订单永久锁死)。 */
    releaseFurnaceOrder(ctx.state, claim.key);
    return {
      ok: false, kind: 'INVALID',
      reason: `材料扣减被拒(${spend.rejectCode ?? '被拒'})⇒ 未消耗任何材料`,
    };
  }

  /* 9 **再给产物**:先铸**绑定**凭证再 `applyInventory(+n, source)`,顺序反过来
     会被反作弊按「凭空产出」拒。产出件数取内容表的 `output`(`165` 是 1 → 3 件)。 */
  const made = Math.max(1, Math.trunc(def.output ?? 1));
  const src = bindItemSource(ctx, itemId, ItemSourcePurpose.CRAFT);
  const gain = ctx.applyInventory(ctx.actorId, { ops: [{ itemId, delta: made, source: src }] });
  if (!gain.allowed) {
    /* 10 事务性:产物收不下(容量 ⇒ `ITEM_OVERFLOW`)⇒ **退回材料**,不吞材料。
       退回是正 delta ⇒ **每一件**都要自己的绑定令牌(令牌绑 itemId,不能串用)。
       ★ 审计 P3:产物那张令牌已经登记却没用掉 ⇒ **显式撤销**,不让它留到 tick 末
       变成「服务端认可过的来源」。
       ★ 退回的返回值不再丢弃(与 `craft.ts` 同口径):退回失败必须写进回执。 */
    unbindItemSource(ctx, src);
    releaseFurnaceOrder(ctx.state, claim.key);
    const refundOps = spendOps.map((op) => ({
      itemId: op.itemId,
      delta: -op.delta,
      source: bindItemSource(ctx, op.itemId, ItemSourcePurpose.CRAFT_REFUND),
    }));
    const refundSources = refundOps.map((op) => op.source);
    const refund = ctx.applyInventory(ctx.actorId, { ops: refundOps });
    if (refund.allowed === false) {
      // Revoke only this known refused original refund batch (P3).
      for (const source of refundSources) {
        try { unbindItemSource(ctx, source); } catch { /* Preserve the refund refusal. */ }
      }
    }
    return {
      ok: false, kind: 'INVALID',
      reason: `产物收不下(${gain.rejectCode ?? '被拒'})⇒ `
        + (refund.allowed ? '材料已退回' : `材料退回被拒(${refund.rejectCode ?? '被拒'})，请核对背包。`),
    };
  }

  /* ★ WS-FND-77 A-3:把这一炉记进**首创冠名陈列**(`systems/alchemy_lab.ts` 的
     `brewAndRecord`,经 `WorldSim.brewAtFurnace` 落到世界上),并把 537
     「全服奇物发现博物架」的陈列投影带进回执。

     ## 为什么在**成功之后**才调
     `brewAndRecord` 会在陈列馆里**留下一条记录**(即使材料被拒也只是返回
     `ok:false` 而不写入)。但本动作的纪律是「失败路径零副作用」——
     把「记账」放在产物入包成功之后,材料不足 / 背包满两种失败就都不会
     在 537 上留下"炼过但没出东西"的痕迹。

     ## 材料清单取哪里
     `match.consumed` 是**真的被扣掉的那几件**(含留白槽选中的那件);
     它同时也是 536 要求的「2~4 件材料」的权威来源 —— 不另抄一份报文。 */
  /* `consumedIds` 已在判重之前算好(见第 7 步的「订单预占」)—— 这里不再算第二遍:
     两次各自排序的写法会在留白槽选中项上分叉,而它正是 `brewAtFurnace` 的键的一维。 */
  /* `brewAtFurnace` 是 `WorldSaveHost` 的**可选**成员:老世界源没有它就
     如实标 `gallery: null`(而不是假装陈列已更新)。

     ★ WS-FND-96:把请求号 **透传**下去(第三参 `opts.orderId`,取本文件的
     `claimOrderId` —— 命名空间 + 转义后的串,见 `furnaceOrderIdOf`)—— 世界侧据此
     判重,同一单号重发 ⇒ `ok:false` + 理由,`craftCount` / 冠名 / 陈列一位不动。
     这一层**不做**判重(那会是第二份实现):键的归一与台账都在
     `systems/idempotency.ts` + `WorldSim.brewAtFurnace`。

     ★ **世界侧判重(重放)⇒ 整笔失败 + 回滚**(第三轮实测 P2):修前只把世界侧的理由塞进
     `galleryNote` 而**照旧返回 `ok:true`**(材料已扣、产物已发、预占还滞留在
     `FURNACE_CLAIMS`)—— 一笔**没进世界台账的静默出货**。现在**重放**那一拒就
     撤销产物凭证 ⇒ 收回产物 ⇒ 释放预占 ⇒ 退回材料,并如实返回 `INVALID`。
     ⚠️ **不是所有**世界侧拒绝都算重放:确定性配方只放 1 件(165 = `{108:1}`)时,536 的
     **自由炼金**路径会以「材料件数 1 不在 [2,4]」拒 —— 那只是陈列记不上,不是重复出货,
     产物照发(`galleryNote` 如实带因)。判别见 `worldRejectionLooksLikeReplay`。 */
  /* ★ 第五轮 P1:这两个变量的类型改用**契约自己的**值域(`EffectRecord` / `EffectValue`)。
     修前是 `Record<string, unknown>` / `unknown` —— 它们只能被 `as unknown as` 塞进回执;
     现在回执允许嵌套 ⇒ 声明与写入同一套类型,`unknown` 不再出现在这条路径上。 */
  let certificate: EffectRecord | null = null;
  let display: readonly EffectValue[] = [];
  let brewReason: string | null = null;
  const brew = host.brewAtFurnace as FurnaceBrewWithOrder | undefined;
  if (typeof brew === 'function') {
    const out = brew.call(host, ctx.actorId, consumedIds, { orderId: claimOrderId });
    if (out.ok) {
      certificate = {
        ...(out.entry ?? {}),
        first: out.first === true,
      };
      display = out.display;
    } else {
      brewReason = out.reason ?? '炼金记录被拒';
      if (worldRejectionLooksLikeReplay(out.reason)) {
        /* ★ 世界侧**重放**判重 = 这一炉与旧账重复且没进世界台账 ⇒ 不许出货。
           回滚顺序与第 9 步同构:撤凭证 → 收回产物 → 释放预占 → 退回材料;失败写进回执。 */
        unbindItemSource(ctx, src);
        const takeBack = ctx.applyInventory(ctx.actorId, { ops: [{ itemId, delta: -made }] });
        releaseFurnaceOrder(ctx.state, claim.key);
        const refundOps = spendOps.map((op) => ({
          itemId: op.itemId,
          delta: -op.delta,
          source: bindItemSource(ctx, op.itemId, ItemSourcePurpose.CRAFT_REFUND),
        }));
        const refundSources = refundOps.map((op) => op.source);
        const refund = ctx.applyInventory(ctx.actorId, { ops: refundOps });
        if (refund.allowed === false) {
          // Revoke only this known refused original refund batch (P3).
          for (const source of refundSources) {
            try { unbindItemSource(ctx, source); } catch { /* Preserve the refund refusal. */ }
          }
        }
        return {
          ok: false, kind: 'INVALID',
          reason: `世界侧拒绝这一炉(${brewReason})⇒ `
            + (takeBack.allowed && refund.allowed
              ? '已回滚:产物收回、材料退回、预占释放'
              : (takeBack.allowed ? '产物已收回' : `产物收回被拒:${takeBack.rejectCode ?? '被拒'}`)
                + '；' + (refund.allowed ? '材料已退回' : `材料退回被拒:${refund.rejectCode ?? '被拒'}`)
                + '。请核对背包。'),
        };
      }
      /* 非重放的世界侧拒绝(例:1 件材料的确定性配方进不了 [2,4] 的陈列路径)⇒
         没有「重复出货」这回事,产物照发,只在 `galleryNote` 里如实带因。 */
      display = out.display;
    }
  } else {
    brewReason = '世界源没有炼金陈列能力(brewAtFurnace)⇒ 冠名未记录';
  }

  /* 回执:`consumed` 是**真的被扣掉的那几件**(含留白槽选中的那件),不是配方需求表;
     `certificate` / `gallery` 是 537 陈列(证书行 + 完整投影),`galleryNote` 是记账失败原因。
     `freeForge: false` 如实标明这一版不是 LLM 自由炼金。
     ★ 第五轮 P1:这三个嵌套项现在**就是** `EffectRecord` 允许的值域 ⇒ 不再有
     `as unknown as`(修前那句绕过是「契约说标量、实现塞对象」的产物)。 */
  const effect: EffectRecord = {
    itemId,
    produced: made,
    consumed: match.consumed,
    roomKey: ALCHEMY_LAB_ROOM_KEY,
    freeForge: false,
    certificate,
    gallery: display,
    galleryNote: brewReason,
  };
  /* ★ G27(WS-FND-313):成功点 —— 材料已扣、产物已入包、订单预占已落(上面所有失败 / 回滚分支都在它之前 return 了)。
     模板路线是「用材料合成出内容表里的某件东西」,与 `craft.ts` 同一类事实 ⇒ 同样把「该玩家合成出了 `itemId`」
     推给世界,由主线状态机按内容表判算不算第 2 步(工具类才算)。`itemId` 已过内容表与配方校验,是真产出物,不是材料。
     放在这里而不是 `submitForge`:旧 `{ itemId }` 形态(键盘热键 3)与新 `{ itemIds }` 的模板路线共用这一个出口,
     推送只有一处;只放在 `submitForge` 时旧形态炼出工具照样不推第 2 步(WS-FND-313 的 FND313-12 红过)。
     `host` 与 `ctx.host` 是同一个对象(两个入口都判过非 null 后把 `ctx.host` 传进来),守卫照 `craft.ts` 写 `ctx.host`;
     宿主没有该方法(老世界源)⇒ 跳过,不抛。
     ★ **只推模板路线**:已知 / 未知路线(`submitForge` 下半段)产出的是奇物,id 从 `FORGED_ITEM_ID_BASE`(10_000_000)起,
     而内容表最大 id 约 754,状态机会按「非工具」拒掉 ⇒ 推过去只会发一条指向不存在物品的事件,所以不推。 */
  if (ctx.host !== null && typeof ctx.host.noteCraftSuccess === 'function') {
    ctx.host.noteCraftSuccess(ctx.actorId, itemId);
  }
  return { ok: true, kind: 'OK', effect };
}

/**
 * 站位判定:玩家当前必须在炼金室(`ALCHEMY_LAB`)里;通过 ⇒ `null`,否则返回要原样交出的拒绝回执。
 * 旧 `{ itemId }` 形态与新 `{ itemIds }` 合成共用这一份(取回 `{ collect }` 不判站位)。
 */
function boundOriginalNativeFurnace(host: WorldSaveHost): host is WorldSim {
  const bound = ordinaryV1FixedAlchemyLedgerHolds.get(host);
  return bound !== undefined && bound.brew === host.brewAtFurnace && host instanceof WorldSim;
}

/** Last slow-frame effects can only retain the old restriction. They do
 * not prove this same native actor still stands inside a valid lab when the
 * original raw materials are about to be taken. */
function originalNativeLabStillHere(host:WorldSaveHost,actorId:string):boolean|undefined {
  if(!boundOriginalNativeFurnace(host))return undefined;
  try{
    const {grid,physics,frame}=host,body=physics.bodies.get(actorId);
    const pose=WorldSim.prototype.playerPosition.call(host,actorId);
    if(!pose||!body||body.id!==actorId||![pose.x,pose.y,pose.z].every(Number.isFinite))return false;
    const rooms=WorldSim.prototype.rooms.call(host),cells=host.lastRoomCells;
    if(rooms.length!==cells.length)return false;
    const x=Math.floor(pose.x),y=Math.floor(pose.y);
    // Match the original roomAtCell first non-null classified room and its
    // actual world-cell list. Never accept a nearby or separately typed lab.
    const i=rooms.findIndex((r,index)=>r.key!==null&&cells[index]?.some(c=>c.x===x&&c.y===y));
    const site=cells[i];
    if(i<0||rooms[i]?.key!==ALCHEMY_LAB_ROOM_KEY||!site)return false;
    const contains=(id:number)=>site.some(c=>grid.objIdAt(c.x,c.y)===id);
    return contains(ALCHEMY_FURNACE_ID)&&contains(ALCHEMY_GALLERY_ID)&&
      host.grid===grid&&host.physics===physics&&host.frame===frame&&host.lastRoomCells===cells&&cells[i]===site&&
      physics.bodies.get(actorId)===body&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z;
  }catch{return false;}
}

function labStandingRejection(
  host: WorldSaveHost, actorId: string, input: 'legacy' | 'material',
): ActionOutcome | null {
  // This branch precedes claims, charges, jobs and goods. Keep the old
  // reason and rejection; only the mounted ordinary native producer can
  // certify this operation did not start. These are not collection replies.
  const refused = (reason: string): ActionOutcome => ({
    ok: false, kind: 'INVALID', reason,
    ...(boundOriginalNativeFurnace(host) ? {
      effect: { phase: 'not-started', guard: 'native-alchemy-lab-standing@1', input },
    } : {}),
  });
  /* 3/4 站位:只认世界源慢帧的房间判定,不自己识别房间。
     ★ 第五轮 P2:`lastRoomEffects` 现在**声明在 `WorldSaveHost` 里** ⇒ 直接读宿主的,
     不再 `as unknown as AlchemyLabReadPort`(那个局部窄类型已删:它的存在本身就是
     「接口漏声明」的证据)。能力缺失(宿主没这个成员 / 还没跑到慢帧)仍走下面那条
     显式 `INVALID`,不静默跳过。 */
  const rows = host.lastRoomEffects;
  if (!Array.isArray(rows)) {
    return refused('世界源不提供房间效果判定(lastRoomEffects)⇒ 无法确认是否站在炼金台上');
  }
  const row = rows.find((r) => r.playerId === actorId);
  if (row === undefined) {
    return refused('拿不到该玩家的房间归属(不在世界里,或房间效果慢帧还没跑到)⇒ 无法确认是否站在炼金台上');
  }
  if (row.roomKey !== ALCHEMY_LAB_ROOM_KEY) {
    const required = ROOM_RECIPES.find((recipe) => recipe.key === ALCHEMY_LAB_ROOM_KEY)?.required;
    const fixtures = Array.isArray(required) && required.length === 2
      && required.includes(ALCHEMY_FURNACE_ID) && required.includes(ALCHEMY_GALLERY_ID)
      ? [ALCHEMY_FURNACE_ID, ALCHEMY_GALLERY_ID].map((id) => {
        const name = ITEM_BY_ID.get(id)?.name;
        return (typeof name === 'string' && name.trim()) || `#${id}`;
      }).join('、') : null;
    return refused(fixtures === null
      ? '请进入已识别的炼金室再投料，露天炉旁不算。'
      : `请进入炼金室再投料：在同一间围合房内摆齐${fixtures}。`);
  }

  if(originalNativeLabStillHere(host,actorId)===false){
    return refused('本次未确认你脚下仍是完整的炼金室，未投炉、未扣材料。');
  }
  return null;
}

/* ═══════ 新形态:`{ itemIds }` 材料合成 / `{ collect }` 取回(三层路线,见 `AlchemyForgePort`)═══════ */

/** 一次投炉的材料件数范围(与 536 / `alchemy/gate.ts` 的 2~4 件一致)。 */
const FORGE_MIN_ITEMS = 2;
const FORGE_MAX_ITEMS = 4;

/** 把材料 id 列表数成 `id → 件数`。 */
function countOf(ids: readonly number[]): Record<number, number> {
  const m: Record<number, number> = {};
  for (const id of ids) m[id] = (m[id] ?? 0) + 1;
  return m;
}

/** 两张 `id → 件数` 表是否相同(忽略 0 件项)。 */
function sameCounts(a: Record<number, number>, b: Record<number, number>): boolean {
  const nz = (m: Record<number, number>): string =>
    Object.entries(m).filter(([, n]) => n > 0).sort((x, y) => Number(x[0]) - Number(y[0])).map(([k, n]) => `${k}:${n}`).join(',');
  return nz(a) === nz(b);
}

/**
 * 背包里这几样不够时说清缺哪几件;够 ⇒ `null`。
 * 名字:内容表优先;内容表不认的 id(炼出来的奇物)再问 `nameOf`(WS-FND-253);都不认才写「未知物品」。
 * `nameOf` 缺省 ⇒ 与修前逐位相同。
 */
function shortageOf(
  stock: Record<number, number>,
  need: Record<number, number>,
  nameOf?: (itemId: number) => string | undefined,
): string | null {
  const parts: string[] = [];
  for (const [k, n] of Object.entries(need)) {
    const id = Number(k);
    const have = stock[id] ?? 0;
    if (have < n) parts.push(`${ITEM_BY_ID.get(id)?.name ?? nameOf?.(id) ?? '未知物品'}(#${id})缺 ${n - have} 件`);
  }
  return parts.length === 0 ? null : parts.join('、');
}

/**
 * 路线 1(固定模板):这组材料**恰好**是内容表里某件产物的配方 ⇒ 该产物 id;否则 `null`。
 *
 * 匹配只走内容层那一份 `matchRecipeByTags`(确定件 + 留白槽),再要求「它实际消耗的」与「玩家投的」
 * 是同一张表 —— 多投的料不会被悄悄吞掉。多件产物配方相同时取 id 最小的,结果与遍历顺序无关。
 */
function templateProducerFor(offered: Record<number, number>): number | null {
  let best: number | null = null;
  for (const def of ITEM_BY_ID.values()) {
    if (def.recipe === undefined && def.recipeAnyTag === undefined) continue;
    if (best !== null && def.id > best) continue;
    const m = matchRecipeByTags(def.id, offered);
    if (m.ok && sameCounts(m.consumed, offered)) best = def.id;
  }
  return best;
}

/** 取 `payload.itemIds`:2~4 个正整数,不含梦境露水;升序拷贝(同一组合恒同序)。 */
function forgeIdsField(payload: unknown): { ok: true; ids: number[] } | { ok: false; reason: string } {
  const raw = (payload as { itemIds?: unknown }).itemIds;
  if (!Array.isArray(raw) || raw.length < FORGE_MIN_ITEMS || raw.length > FORGE_MAX_ITEMS) {
    return { ok: false, reason: `itemIds 需要 ${FORGE_MIN_ITEMS}~${FORGE_MAX_ITEMS} 件材料的 id(整数,同 id 重复表示多件)` };
  }
  for (const v of raw) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) {
      return { ok: false, reason: 'itemIds 里每一项都必须是正整数物品 id' };
    }
  }
  if (raw.includes(DEW_ITEM_ID)) {
    return { ok: false, reason: `梦境露水(#${DEW_ITEM_ID})不能当材料投炉:门禁里它走单独的露水登记,这个入口还没接` };
  }
  return { ok: true, ids: (raw as number[]).slice().sort((a, b) => a - b) };
}

/** 玩家在房间里的显示名(冠名首发现用);取不到退回 id。 */
function playerNameOf(ctx: ActionContext): string {
  const state = ctx.state as unknown as { players?: readonly { id: string; name?: string }[] } | null | undefined;
  const found = state?.players?.find((p) => p.id === ctx.actorId);
  return typeof found?.name === 'string' && found.name !== '' ? found.name : ctx.actorId;
}

type ForgedPay = { ok: true } | { ok: false; short: boolean; reason: string };

/**
 * 已知 / 未知路线的**原子结算**:一批 ops 里同时扣料 + 带凭证发产物,要么全过要么全拒,
 * 所以不存在「扣了没发」,也就不需要退料。
 *
 * 先自己查按件账:料不够是**正常的业务结局**(结算时料可能已被花掉),不能走 `applyInventory` 被
 * 反作弊按 `NEGATIVE` 记一笔违规 ⇒ 够才提交。提交仍被拒(例:背包装不下)⇒ 撤销凭证,什么都没动。
 */
function settleForged(ctx: ActionContext, ids: readonly number[], productId: number): ForgedPay {
  const need = countOf(ids);
  const stock = authoritativeStock(ctx);
  if (stock === null) return { ok: false, short: false, reason: '读不到按件背包账' };
  const lack = shortageOf(stock, need);
  if (lack !== null) return { ok: false, short: true, reason: lack };
  const src = bindItemSource(ctx, productId, ItemSourcePurpose.CRAFT);
  const spend = Object.entries(need).map(([k, n]) => ({ itemId: Number(k), delta: -n }));
  const r = ctx.applyInventory(ctx.actorId, { ops: [...spend, { itemId: productId, delta: 1, source: src }] });
  if (!r.allowed) {
    unbindItemSource(ctx, src);
    return { ok: false, short: false, reason: r.rejectCode ?? '被拒' };
  }
  return { ok: true };
}

/** 模板路线的回执改成 §2 的形状(`phase:'done'`);失败回执原样交出。 */
function templateReceipt(out: ActionOutcome, itemId: number, ctx: ActionContext, host: WorldSaveHost): ActionOutcome {
  if (!out.ok || out.effect === undefined) return out;
  const cert = out.effect.certificate;
  const cc = typeof cert === 'object' && cert !== null ? (cert as EffectRecord).craftCount : undefined;
  const rawNote = typeof out.effect.galleryNote === 'string' ? out.effect.galleryNote : null;
  const consumed = out.effect.consumed;
  const paid = consumed !== null && typeof consumed === 'object' && !Array.isArray(consumed)
    ? Object.entries(consumed) : [];
  const [materialId, units] = paid[0] ?? [];
  // This native gallery rejected its one ID even though this exact brick paid two pieces.
  const nativeBrew = ordinaryV1FixedAlchemyLedgerHolds.get(host)?.brew;
  const memorySource = explicitMemoryBrickGallerySources.get(host);
  const exactBrickGalleryMiss = out.kind === 'OK' && out.reason === undefined && itemId === 153 &&
    out.effect.itemId === itemId && out.effect.produced === 1 &&
    out.effect.roomKey === ALCHEMY_LAB_ROOM_KEY && out.effect.freeForge === false &&
    cert === null && paid.length === 1 && materialId === '107' && units === 2 &&
    rawNote === '材料件数 1 不在 [2, 4]';
  const nativeBrickGallerySkipped = exactBrickGalleryMiss &&
    ((nativeBrew !== undefined && nativeBrew === host.brewAtFurnace) ||
      (memorySource !== undefined && memorySource.brew === host.brewAtFurnace &&
        memorySource.current(ctx.state, ctx.actorId)));
  // Use the successful template's own debit, never the request or a gallery count.
  const countedKindsAsUnits = out.kind === 'OK' && out.reason === undefined && out.effect.itemId === itemId &&
    typeof out.effect.produced === 'number' && Number.isSafeInteger(out.effect.produced) && out.effect.produced > 0 &&
    cert === null && (rawNote === '材料件数 1 不在 [2,4]' || rawNote === '材料件数 1 不在 [2, 4]') && paid.length === 1 &&
    typeof materialId === 'string' && /^[1-9]\d*$/.test(materialId) && ITEM_BY_ID.has(Number(materialId)) &&
    typeof units === 'number' && Number.isSafeInteger(units) && units >= FORGE_MIN_ITEMS && units <= FORGE_MAX_ITEMS;
  const effect: EffectRecord = {
    phase: 'done',
    route: 'template',
    itemId,
    itemName: ITEM_BY_ID.get(itemId)?.name ?? '',
    count: typeof out.effect.produced === 'number' ? out.effect.produced : 1,
    /* 世界源没有陈列记账能力时没有计数 ⇒ 0(不编造),原因在 `note`。 */
    craftCount: typeof cc === 'number' ? cc : 0,
    note: nativeBrickGallerySkipped ? '本次用了 2 件河畔红黏土，这炉未记入陈列。'
      : countedKindsAsUnits ? `本次用了 ${units} 件同类材料，陈列记录未确认。` : rawNote,
  };
  return { ok: true, kind: 'OK', effect };
}

/**
 * `{ itemIds, orderId? }`:三层路线的提交。判别顺序固定,**同步判、异步生**:
 *   1 内容表命中  ⇒ 同步出货(`route:'template'`,走旧事务);
 *   2 配方库命中  ⇒ 同步出**同一件**(`route:'known'`),0 次 LLM,`craft_count + 1`;
 *   3 都没有      ⇒ 登记在炉 job 立刻回 `brewing`,**一件料都不预扣**,结算在 `collect` 时做。
 * 订单预占在 2 / 3 的任何副作用之前;失败一律释放(同单号补齐条件后仍可再投)。
 */
function submitForge(ctx: ActionContext, host: WorldSaveHost, port: AlchemyForgePort): ActionOutcome {
  const standing = labStandingRejection(host, ctx.actorId, 'material');
  if (standing !== null) return standing;

  const parsed = forgeIdsField(ctx.payload);
  if (!parsed.ok) return { ok: false, kind: 'INVALID', reason: parsed.reason };
  const ids = parsed.ids;
  const orderId = orderIdField((ctx.payload as { orderId?: unknown }).orderId);
  const stock = authoritativeStock(ctx);
  if (stock === null) return missingItemReadPort(ctx);
  const offered = countOf(ids);
  /* 端口的取名读口是可选成员(`AlchemyForgePort` 在 types.ts,不在本车道;WS-FND-253):
     有 ⇒ 缺料提示能说出奇物真名;没有(老宿主 / 手搓桩)⇒ 与修前逐位相同。
     ⚠ 依赖说明(CR-38 小事 3,2026-12-14 用户裁 B):`itemNameOf` / `itemNamesOf` 不在 `AlchemyForgePort` 里,
     这里和 `net/room.ts` 的取名那段都是靠**转型**读它 ⇒ 编译器不检查这个名字。
     宿主侧改名或删掉它时 tsc 不会报,这里只会取不到读口、按「没有取名读口」走;
     改名要同时改两处(grep `itemNameOf` / `itemNamesOf`),并跑 WS-FND-253 等行为套件。 */
  const namer = port as { itemNameOf?: (itemId: number) => string | undefined };
  const lack = shortageOf(stock, offered, (id) => namer.itemNameOf?.(id));
  if (lack !== null) return { ok: false, kind: 'INVALID', reason: `材料不足:${lack}` };

  const template = templateProducerFor(offered);
  /* 模板路线的主线记账(`noteCraftSuccess`)在 `brewTemplateProduct` 的成功出口里,旧 `{ itemId }` 形态共用同一处。
     已知 / 未知路线(下面)产出的是奇物,不推,理由见那处注释。 */
  // Match and spend only the offered materials now verified against the player's bag.
  if (template !== null) return templateReceipt(brewTemplateProduct(ctx, host, template, orderId, offered, true), template, ctx, host);

  const tick = tickOf(ctx);
  const claim = claimFurnaceOrder(ctx.state, furnaceClaimKeyOf(ctx.actorId, ids, tick, orderId), tick);
  if (!claim.ok) {
    return { ok: false, kind: 'INVALID', reason: `${claim.reason} ⇒ 未消耗任何材料、未产出任何东西` };
  }

  const known = port.lookupKnown(ids);
  if (known !== null) {
    const paid = settleForged(ctx, ids, known.itemId);
    if (!paid.ok) {
      releaseFurnaceOrder(ctx.state, claim.key);
      return { ok: false, kind: 'INVALID', reason: `产物没能入包(${paid.reason})⇒ 材料未扣` };
    }
    // The player's inventory is already settled. The counter update and its
    // readback can fail independently; don't retry it or release this order.
    let craftCount: number | null = null;
    try {
      const counted = port.recordKnownCraft(ids);
      if (Number.isSafeInteger(counted) && counted > 0) craftCount = counted;
    } catch {
      // The write may have succeeded before readback failed. Report no count.
    }
    const effect: EffectRecord = {
      phase: 'done', route: 'known', itemId: known.itemId, itemName: known.itemName,
      count: 1, craftCount, note: craftCount === null ? '成品已入包，配方制作次数暂未确认。' : null,
    };
    return { ok: true, kind: 'OK', effect };
  }

  const sub = port.submitDiscovery({ actorId: ctx.actorId, playerName: playerNameOf(ctx), itemIds: ids, ref: claim.key });
  if (!sub.ok) {
    releaseFurnaceOrder(ctx.state, claim.key);
    return { ok: false, kind: 'INVALID', reason: sub.reason };
  }
  const effect: EffectRecord = { phase: 'brewing', route: 'discovering', jobId: sub.jobId, itemName: null };
  return { ok: true, kind: 'OK', effect };
}

/** 一条已完结 job 的结算:成功 ⇒ 原子扣料发货;失败 / 料不够 / 装不下 ⇒ 不动背包并告知。订单预占随结局释放或保留。 */
function settleCollected(ctx: ActionContext, s: AlchemyForgeSettled): EffectRecord {
  const o = s.outcome;
  if (!o.ok) {
    if (s.ref !== null) releaseFurnaceOrder(ctx.state, s.ref);
    return { jobId: s.jobId, ok: false, route: 'discovered', itemId: null, itemName: '', firstDiscovery: false, message: o.message };
  }
  const paid = settleForged(ctx, s.itemIds, o.itemId);
  if (!paid.ok) {
    if (s.ref !== null) releaseFurnaceOrder(ctx.state, s.ref);
    return {
      jobId: s.jobId, ok: false, route: 'discovered', itemId: null, itemName: o.itemName,
      firstDiscovery: o.firstDiscovery,
      // Only this native branch refused before binding a source or applying the batch.
      ...(paid.short ? { paymentStatus: 'not-applied-missing-materials' } : {}),
      message: paid.short
        ? `材料不够了(${paid.reason}),这一炉没有发货;「${o.itemName}」的配方已记下,备齐材料再投一次即得`
        : `炼成了「${o.itemName}」,但产物没能入包(${paid.reason}),材料没动;腾出位置再投一次即得`,
    };
  }
  return {
    jobId: s.jobId, ok: true, route: 'discovered', itemId: o.itemId, itemName: o.itemName,
    firstDiscovery: o.firstDiscovery,
    message: o.firstDiscovery ? `炼成了「${o.itemName}」,你是它的首发现者!` : `炼成了「${o.itemName}」`,
  };
}

/** `{ collect: true }`:同步取走该玩家邮箱里的全部结果并逐条结算;没有结果时回 `idle` / `brewing`。 */
function collectForge(ctx: ActionContext, port: AlchemyForgePort): ActionOutcome {
  /* 取走即清:读不到按件账就先别取,否则结果会被吞掉而没有结算。 */
  if (authoritativeStock(ctx) === null) return missingItemReadPort(ctx);
  const got = port.collect(ctx.actorId);
  const results = got.results.map((r) => settleCollected(ctx, r));
  const effect: EffectRecord = { phase: got.phase, results };
  return { ok: true, kind: 'OK', effect };
}

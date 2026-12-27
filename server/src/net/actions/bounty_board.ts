/**
 * `BOUNTY_BOARD` —— **悬赏板**:列板 / 接取 / 交付居民发布的悬赏(★ WS-FND-266)。
 *
 * ## 为什么是一条动作带 `op`,而不是三条
 * 三个操作共享同一套前置(权限 / 宿主板口 / 等级口 / 发布者对账),拆成三条就是三份判序;
 * 动作个数又被 18 / 38 / 136 / 154 逐个钉着,多一条是「动作面长了一条」的显式信号。
 * 所以:`payload.op` ∈ `LIST` / `ACCEPT` / `TURN_IN`,`ACCEPT` / `TURN_IN` 再带 `questId`。
 *
 * ## 判序(顺序本身就是契约)
 * ```text
 * 1 权限            authorize(actorId, action)           ⇒ PERMISSION
 * 2 op 形状         不是三种之一                          ⇒ INVALID(不抛)
 * 3 宿主板口        没有宿主 / 没有板端口                 ⇒ NOT_IMPLEMENTED
 * 4 等级口          宿主没有 levelOf                      ⇒ NOT_IMPLEMENTED(不静默当 1 级)
 * 5 LIST            直接返回,不判距离
 * 6 questId 形状    非空字符串且 ≤ 64                      ⇒ INVALID
 * 7 发布者对账      board.issuerOf(questId)               ⇒ 未知单 INVALID
 * 8 距离            权威坐标离发布者本人不超过 NPC_TALK_RADIUS    ⇒ BOUNTY_TOO_FAR
 * 9 读口            仅 TURN_IN:按件账 + 容量口            ⇒ 缺口 NOT_IMPLEMENTED
 * 10 业务           board.accept / board.turnIn
 * ```
 * ⚠️ `op` 校验**必须排在宿主口检查之前**:`WS-FND-18` / `WS-FND-38` 用空 payload 分派全部动作并按回执归类,
 * 空 payload 回 `NOT_IMPLEMENTED` 会被归成「未接线」,而只有 `MOVE` / `ATTACK` 允许是未接线。
 *
 * ## 为什么发布者以板为准、报文里的 `npcId` 不参与
 * 「站在 A 旁边替 B 的单交付」是这条动作最直接的攻击面:发布者取 `board.issuerOf(questId)`,
 * 再在 `npcWirePositions()` 里找到**发布者本人**的线上位置,与权威坐标比距离(`NPC_TALK_RADIUS`,含边界);
 * 发布者本人不在半径内就拒。站在 A 旁边时 B 必然在半径外,攻击面不变(谎报 npcId 没有用,以服务端重算为准)。
 * 半径内还有没有别的居民、谁更近都不看:「最近者」不是安全属性,只会让孩子或别的大人把真在身边的发布者挡住,
 * 而客户端板面(`stage/bounty_marks.ts#issuerHintOf`)问的本来就是「发布者本人在不在半径内」。
 * `NPC_TALK` 搭话仍取最近者(它要选「和谁说话」),两者在「别人更近」时结论不同,是知情的分叉。
 *
 * ## 回执口径
 * 业务拒绝的 `reason` 是机器码 `BOUNTY_<CODE>`(客户端按码翻译);距离 / 载荷 / 位置类拒绝里,
 * 距离用机器码 `BOUNTY_TOO_FAR`(玩家屏幕上不该出现 npc id 与坐标),载荷类是给开发者看的中文长句。
 * `LIST` 回执全是标量、**没有任何报酬字段**(板只给报酬品阶,与内核 `BoardEntry` 同一口径)。
 *
 * ## `PlayerInventoryPort` 适配器(生产里第一个实现)
 * `inventoryPortOf(ctx)` 按 `ctx` 逐次构造,**只服务 `ctx.actorId` 一个人**:
 * 物品读写走 `item_source.ts` 的口径(读 = `ownedItemCount`;发 = 先 `bindItemSource` 铸令牌再 `applyInventory(+, source)`),
 * 发奖被拒就 `unbindItemSource` 撤令牌并**抛错**(内核靠抛错触发 `repairPlayerBag` 把收走的交付物还回包里)。
 * 替别人读 / 扣 / 预检一律拒绝、替别人 `give` 直接抛,且一次 `applyInventory` 都不许发生。
 */
import { NPC_TALK_RADIUS } from '../../npc/defs.ts';
import type { BountyBoardRow } from '../../npc/bounty_port.ts';
import type { ItemStack, PlayerInventoryPort } from '../../npc/livingworld_types.ts';
import { carryOriginalBountyNetActionRead } from '../../quests/native_bounty_recovery.ts';
import { ItemSourcePurpose } from '../anticheat.ts';
import type { ActionOutcome, CarryCapacityPort, ItemReadPort, WorldSaveHost } from '../room.ts';
import {
  bindItemSource, missingItemReadPort, ownedItemCount, ownedItemIds, unbindItemSource,
} from './item_source.ts';
import type { ActionContext, ActionHandler } from './types.ts';

/** `LIST` 回执里最多放几张单(回执是扁平标量,行数封顶,超出带 `trunc = 1`)。 */
export const BOUNTY_LIST_MAX_ROWS = 8;

/** `questId` 的长度上限(任务号是服务端发的短串,超长只可能是乱报)。 */
const QUEST_ID_MAX_LEN = 64;

type BountyOp = 'LIST' | 'ACCEPT' | 'TURN_IN';
type BountyCtx = ActionContext & Partial<ItemReadPort> & Partial<CarryCapacityPort>;

const invalid = (reason: string): ActionOutcome => ({ ok: false, kind: 'INVALID', reason });
const notImplemented = (reason: string): ActionOutcome => ({ ok: false, kind: 'NOT_IMPLEMENTED', reason });

function opOf(ctx: ActionContext): BountyOp | null {
  const v: unknown = ctx.payload.op;
  return v === 'LIST' || v === 'ACCEPT' || v === 'TURN_IN' ? v : null;
}

function questIdOf(ctx: ActionContext): string | null {
  const v: unknown = ctx.payload.questId;
  return typeof v === 'string' && v.length > 0 && v.length <= QUEST_ID_MAX_LEN ? v : null;
}

/**
 * 把板上的行折成**扁平标量**回执(`EffectRecord` 的值域允许嵌套,但悬赏面板按 `q<i>_*` 取键,扁平最省事)。
 * 不放任何报酬字段:板只给 `rewardPreviewTier`(品阶),具体报酬物品不下发。
 */
export function flattenBoardRows(
  rows: readonly BountyBoardRow[],
  nowMs: number,
): Record<string, string | number | boolean> {
  const shown = rows.slice(0, BOUNTY_LIST_MAX_ROWS);
  /* `now` 是服务端当前毫秒:客户端没有服务端的钟,只有绝对到期时间算不出「还剩多久」。 */
  const out: Record<string, string | number | boolean> = {
    op: 'LIST', n: shown.length, trunc: rows.length > shown.length ? 1 : 0, now: nowMs,
  };
  shown.forEach((r, i) => {
    const want = r.objectives[0];
    const deliver = want !== undefined && want.type === 'DELIVER_ITEM' ? want : null;
    out[`q${i}_id`] = r.questId;
    out[`q${i}_npc`] = r.issuerNpcId;
    out[`q${i}_cat`] = r.category;
    out[`q${i}_dt`] = r.difficultyTier;
    out[`q${i}_rt`] = r.rewardPreviewTier;
    out[`q${i}_lv`] = r.minPlayerLevel;
    out[`q${i}_exp`] = r.expiresAt ?? 0;
    out[`q${i}_lock`] = r.locked ? 1 : 0;
    out[`q${i}_why`] = r.reason ?? '';
    out[`q${i}_mine`] = r.mine ? 1 : 0;
    out[`q${i}_item`] = deliver === null ? 0 : deliver.itemId;
    out[`q${i}_n`] = deliver === null ? 0 : deliver.count;
  });
  return out;
}

/**
 * 背包适配器:只服务 `ctx.actorId`。
 *
 * `canReceive` 是**保守预检**:现有总件数 + 奖励总件数 ≤ 容量(含边界)。它只用来在动手前挡住「必然放不下」,
 * 真正的容量闸仍是 `applyInventory`;预检放行而闸拒绝 ⇒ `give` 抛错 ⇒ 内核回滚。
 * 缺按件读口 / 缺容量口 ⇒ 返回 false(不许把「没接」当成「放得下」)。
 */
export function inventoryPortOf(ctx: BountyCtx): PlayerInventoryPort {
  const self = ctx.actorId;
  const port: PlayerInventoryPort = {
    count(playerId: string, itemId: number): number {
      if (playerId !== self) return 0;
      return ownedItemCount(ctx, itemId) ?? 0;
    },
    canReceive(playerId: string, items: readonly ItemStack[]): boolean {
      if (playerId !== self) return false;
      const ids = ownedItemIds(ctx);
      const capacity = ctx.carryCapacityOf?.(self);
      if (ids === null || capacity === undefined) return false;
      let held = 0;
      for (const id of ids) held += ownedItemCount(ctx, id) ?? 0;
      let incoming = 0;
      for (const st of items) incoming += st.count;
      return held + incoming <= capacity;
    },
    take(playerId: string, itemId: number, count: number): boolean {
      if (playerId !== self) return false;
      if ((ownedItemCount(ctx, itemId) ?? 0) < count) return false;
      return ctx.applyInventory(self, { ops: [{ itemId, delta: -count }] }).allowed;
    },
    give(playerId: string, itemId: number, count: number): void {
      if (playerId !== self) throw new Error('BOUNTY_GIVE_FOREIGN');
      const source = bindItemSource(ctx, itemId, ItemSourcePurpose.QUEST_REWARD);
      const res = ctx.applyInventory(self, { ops: [{ itemId, delta: count, source }] });
      if (!res.allowed) {
        unbindItemSource(ctx, source);
        throw new Error(`BOUNTY_GIVE_REFUSED:${res.rejectCode ?? 'UNKNOWN'}`);
      }
    },
  };
  carryOriginalBountyNetActionRead(ctx,port,self);
  return port;
}

/**
 * 发布者够得着吗:**发布者本人**(`issuerId`)的线上位置离玩家权威坐标不超过 `NPC_TALK_RADIUS`(含边界)。
 * 半径内还有没有别的居民、谁更近都不看(理由见头注释「为什么发布者以板为准」)。
 * 够得着 ⇒ `null`;否则返回要回的拒绝。
 */
function issuerOutOfReach(ctx: ActionContext, host: WorldSaveHost, issuerId: string): ActionOutcome | null {
  const wire = host.npcWirePositions?.() ?? null;
  /* 本函数不再调用 `npcNearestWire`,但仍要求它在:`WS-FND-266` 钉着「缺任一口 ⇒ NOT_IMPLEMENTED」,
     `NPC_TALK` 也以这一对口判「活 NPC 已接线」,两处用同一个接线判据,不各立一套。 */
  if (typeof host.npcNearestWire !== 'function' || wire === null) {
    return notImplemented('悬赏需要活 NPC 的权威位置(npcNearestWire / npcWirePositions 未接线)');
  }
  const at = ctx.hostPositionOf(ctx.actorId);
  if (at === null) return invalid('拿不到该玩家的权威位置(不在世界里)');
  const issuer = wire.find((p) => p.id === issuerId);
  /* 写成 `!(d <= R)` 而不是 `d > R`:坐标是 NaN 时距离也是 NaN,两种写法只有前者会拒。 */
  if (issuer === undefined || !(Math.hypot(at.x - issuer.x, at.y - issuer.y) <= NPC_TALK_RADIUS)) {
    /* 机器码:玩家屏幕上不该出现 npc id 与坐标;客户端按码翻译。 */
    return invalid('BOUNTY_TOO_FAR');
  }
  return null;
}

export const bountyBoard: ActionHandler = (ctx: ActionContext): ActionOutcome => {
  const gate = ctx.authorize(ctx.actorId, ctx.action);
  if (!gate.allowed) return { ok: false, kind: 'PERMISSION', reason: gate.reason };
  const op = opOf(ctx);
  if (op === null) return invalid('BOUNTY_BOARD 需要 op(LIST / ACCEPT / TURN_IN)');

  const host = ctx.host ?? null;
  const hostPort = host === null ? null : host.bountyBoardPort?.() ?? null;
  if (host === null || hostPort === null) {
    return notImplemented('这个世界没有悬赏板(只有主世界的居民会发布悬赏)');
  }
  const level = host.levelOf?.(ctx.actorId);
  if (typeof level !== 'number') return notImplemented('宿主没有等级读口(levelOf),悬赏无法判门槛');
  const nowMs = hostPort.nowMs();

  if (op === 'LIST') {
    return { ok: true, kind: 'OK', effect: flattenBoardRows(hostPort.board.list(ctx.actorId, level, nowMs), nowMs) };
  }

  const questId = questIdOf(ctx);
  if (questId === null) return invalid(`BOUNTY_BOARD ${op} 需要 questId(非空字符串,≤ ${QUEST_ID_MAX_LEN} 字符)`);
  const issuerId = hostPort.board.issuerOf(questId);
  if (issuerId === null) return invalid('BOUNTY_QUEST_NOT_FOUND');
  const tooFar = issuerOutOfReach(ctx, host, issuerId);
  if (tooFar !== null) return tooFar;

  if (op === 'ACCEPT') {
    const res = hostPort.board.accept({ questId, playerId: ctx.actorId, playerLevel: level, nowMs });
    if (!res.ok) return invalid(`BOUNTY_${res.reason}`);
    host.npcEngage?.(issuerId);
    return { ok: true, kind: 'OK', effect: { op: 'ACCEPT', questId: res.questId, npcId: issuerId } };
  }

  /* TURN_IN:按件读口与容量口缺任何一个都是「链路没接好」,不是玩家错,更不能猜一个容量。 */
  const ictx: BountyCtx = ctx;
  if (ownedItemIds(ctx) === null) return missingItemReadPort(ctx);
  if (typeof ictx.carryCapacityOf !== 'function') return notImplemented('BOUNTY_BOARD 缺少容量读口(carryCapacityOf)');
  try {
    const res = hostPort.board.turnIn(inventoryPortOf(ictx), { questId, playerId: ctx.actorId, nowMs });
    if (!res.ok) return invalid(`BOUNTY_${res.reason}`);
    host.npcEngage?.(issuerId);
    const d = res.delivered[0];
    const r = res.rewarded[0];
    return {
      ok: true, kind: 'OK',
      effect: {
        op: 'TURN_IN', questId: res.questId, npcId: issuerId,
        delivered_item: d?.itemId ?? 0, delivered_n: d?.count ?? 0,
        rewarded_item: r?.itemId ?? 0, rewarded_n: r?.count ?? 0,
      },
    };
  } catch (e) {
    /* 原生付款有可能仍待核。只交现有失败回执，不猜材料或报酬状态，也不重试。 */
    console.error(`[bounty] TURN_IN 异常 questId=${questId} actor=${ctx.actorId}:${e instanceof Error ? e.message : String(e)}`);
    return invalid('BOUNTY_TURN_IN_FAILED');
  }
};

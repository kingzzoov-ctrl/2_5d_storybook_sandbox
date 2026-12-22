/**
 * 悬赏板端口(WS-FND-265,方案 T2):`npc/bounty_port.ts` 契约的 `quests/` 一侧实现。
 *
 * ## 为什么要有这一层
 * 内核 `dynamic_quest.ts` 的 `listBoard` 只列 `POSTED`,而且不带「要交付什么」。玩家要用得起一张悬赏板,
 * 还缺三样,全由这里补,其余校验一律委托内核、不复制:
 *  1. 板行带 `objectives`(「要交付什么」);
 *  2. 「我已接的单」(`mine`):接取之后任务变成 `ACCEPTED`,从 `POSTED` 的板上消失,不补这条玩家就看不到自己手上有什么;
 *  3. 在手上限 `MAX_ACTIVE_PER_PLAYER`:内核头注释把「同时在手任务数上限」列为「需要主代理 / 用户先定规则」的留白,
 *     规则在端口层定,不往内核里塞。
 *
 * ## 「只给品阶」的口径
 * 板行只有 `rewardPreviewTier`,没有 `rewards` / `rewardValue` / 具体物品:与内核 `BoardEntry`
 * 「报酬只预览品阶,不泄露具体物品」同一口径。`mine` 行同样只给品阶 —— 接了单也不在板面上展开报酬。
 *
 * ## 主线行不归这里管
 * 固定主线(`SCRIPTED_STORY`)由 `mainline.ts` 管,不进板、不占在手名额。「我的单」是端口自己扫 `ACCEPTED` /
 * `READY_TO_TURN_IN` 行,所以这里必须自己按 `sourceType` 过滤(内核的 `asDynamic` 没导出,判据与它保持一致)。
 *
 * ## 拒绝码对齐
 * 契约(`npc/`)不能 import `quests/`,拒绝码联合类型在契约里按字面量重声明了一份;这里在每个出口用 `satisfies`
 * 在编译期对齐:内核哪天多出一个契约没有的拒绝码,`tsc` 在这里红,而不是等动作层在运行时撞上。
 * 反方向(契约多出内核没有的码)由 `tests/WS-FND-265-bounty-board.test.ts` 的 FND265-10 逐字面量对账。
 *
 * ## 次序与副作用
 * 全部同步、纯内存读写:时间由调用方注入 `nowMs`,这里没有 `Date.now()` 与 `Math.random()`。
 * 在手上限在调用内核 `acceptQuest` 之前判:被拒的接取没有任何写入。代价是已在上限时,对不存在的单 /
 * 已被接的单一律先回 `TOO_MANY_ACTIVE`(内核的 `QUEST_NOT_FOUND` / `ALREADY_ACCEPTED` 被遮住),
 * 对玩家无害,且不需要为了「更精确的码」去预演内核的判定。
 * 上限判定与 `acceptQuest` 不在同一个 `store.atomic` 里(存储不许嵌套);这里全是同步调用,中间没有别的写入者。
 */
import type {
  BountyAcceptOutcome, BountyAcceptReason, BountyBoardPort, BountyBoardRow, BountyTurnInOutcome, BountyTurnInReason,
} from '../npc/bounty_port.ts';
import type { LivingWorldStore, PlayerInventoryPort, QuestRow, QuestStatus } from '../npc/livingworld_types.ts';
import { acceptQuest, listBoard, turnIn } from './dynamic_quest.ts';
import { bindNativeBountyOutcome } from './native_bounty_recovery.ts';
import { tierOfValue } from './valuation.ts';

/** 每人同时在手(已接、未结算)的悬赏数上限。 */
export const MAX_ACTIVE_PER_PLAYER = 1;

/** 算「在手」的状态:已接取,以及目标已齐、只差交付。 */
const ACTIVE_STATUSES: readonly QuestStatus[] = ['ACCEPTED', 'READY_TO_TURN_IN'];

type DynamicRow = QuestRow & { issuerNpcId: string };

/** 与内核 `asDynamic` 同一判据:动态悬赏 = `NPC_DYNAMIC` 且有发布者。 */
function isDynamic(q: QuestRow): q is DynamicRow {
  return q.sourceType === 'NPC_DYNAMIC' && q.issuerNpcId !== null;
}

export function createBountyBoard(store: LivingWorldStore, roomId: string): BountyBoardPort {
  const questInRoom = (questId: string): DynamicRow | null => {
    try {
      const q = store.getQuest(questId);
      return q !== null && q.questId === questId && q.roomId === roomId && isDynamic(q) ? q : null;
    } catch {
      return null; // An unreadable row cannot authorize a quest action.
    }
  };
  // The core reads getQuest inside atomic. Scope that read, not just the
  // earlier issuer lookup. These delegates retain the original store and
  // connection for both acceptQuest and turnIn; no second transaction.
  const settlementStore: LivingWorldStore = Object.create(store, {
    atomic: { value: <T>(fn: () => T): T => store.atomic(fn) },
    getQuest: { value: questInRoom },
    upsertQuest: { value: (row: QuestRow) => store.upsertQuest(row) },
    getEscrowByQuest: { value: (id: string) => store.getEscrowByQuest(id) },
    adjustNpcItem: { value: (npcId: string, itemId: number, delta: number) => store.adjustNpcItem(npcId, itemId, delta) },
    deleteEscrow: { value: (id: string) => store.deleteEscrow(id) },
    getRelation: { value: (npcId: string, targetId: string) => store.getRelation(npcId, targetId) },
    upsertRelation: { value: (row: Parameters<LivingWorldStore['upsertRelation']>[0]) => store.upsertRelation(row) },
  });

  /** 此人在手的动态悬赏(主线行不算)。 */
  const activeOf = (playerId: string): DynamicRow[] =>
    ACTIVE_STATUSES.flatMap((st) => store.listQuests(roomId, st))
      .filter((q): q is DynamicRow => isDynamic(q) && q.acceptedBy === playerId);

  return {
    list(playerId: string, playerLevel: number, nowMs: number): BountyBoardRow[] {
      const mine: BountyBoardRow[] = activeOf(playerId).map((q) => ({
        questId: q.questId,
        issuerNpcId: q.issuerNpcId,
        category: q.category,
        minPlayerLevel: q.minPlayerLevel,
        difficultyTier: tierOfValue(q.difficultyValue),
        rewardPreviewTier: q.maxRewardTier,
        expiresAt: q.expiresAt,
        locked: false,
        reason: null,
        objectives: structuredClone(q.objectives),
        mine: true,
      }));
      /* `listBoard` 刚读过这些行,同步执行中间没有写入者,`getQuest` 不会读到 null;
       * 真读到了(存储被外部改了)宁可丢掉这一行,也不展示一张没有「要交付什么」的单。 */
      const open: BountyBoardRow[] = listBoard(store, roomId, playerLevel, nowMs).flatMap((e) => {
        const q = store.getQuest(e.questId);
        if (q === null) return [];
        return [{
          questId: e.questId,
          issuerNpcId: e.issuerNpcId,
          category: e.category,
          minPlayerLevel: e.minPlayerLevel,
          difficultyTier: e.difficultyTier,
          rewardPreviewTier: e.rewardPreviewTier,
          expiresAt: e.expiresAt,
          locked: e.locked,
          reason: e.reason satisfies BountyAcceptReason | null,
          objectives: structuredClone(q.objectives),
          mine: false,
        }];
      });
      return [...mine, ...open];
    },

    accept(req: { questId: string; playerId: string; playerLevel: number; nowMs: number }): BountyAcceptOutcome {
      if (activeOf(req.playerId).length >= MAX_ACTIVE_PER_PLAYER) {
        return { ok: false, reason: 'TOO_MANY_ACTIVE' satisfies BountyAcceptReason };
      }
      const r = acceptQuest(settlementStore, req);
      if (r.ok) return { ok: true, questId: r.quest.questId, issuerNpcId: r.quest.issuerNpcId };
      return {
        ok: false,
        reason: r.reason satisfies BountyAcceptReason,
        ...(r.minPlayerLevel === undefined ? {} : { minPlayerLevel: r.minPlayerLevel }),
        ...(r.issuerNpcId === undefined ? {} : { issuerNpcId: r.issuerNpcId }),
      };
    },

    turnIn(inv: PlayerInventoryPort, req: { questId: string; playerId: string; nowMs: number }): BountyTurnInOutcome {
      const r = turnIn(settlementStore,inv,req,bindNativeBountyOutcome(store,roomId));
      if (r.ok) {
        return { ok: true, questId: r.quest.questId, issuerNpcId: r.quest.issuerNpcId, delivered: r.delivered, rewarded: r.rewarded };
      }
      return {
        ok: false,
        reason: r.reason satisfies BountyTurnInReason,
        ...(r.itemId === undefined ? {} : { itemId: r.itemId }),
      };
    },

    issuerOf(questId: string): string | null {
      return questInRoom(questId)?.issuerNpcId ?? null;
    },
  };
}

/**
 * WS-FND-263 · 悬赏板端口契约(只有类型,没有运行时代码)。
 *
 * ## 为什么放在 `npc/`
 * 动作层在 `net/actions/`,不能 import `quests/`(244 把 `import type` 也算依赖边,会多出 `net → quests` 一条新边)。
 * `npc/` 是 `net` 与 `quests` **共同已有的依赖目录**,把类型放在这里,两边都不增边。
 * 反过来,`npc/` 里的文件不得 import `quests/`(会与 `quests → npc` 成环),所以两个拒绝码联合类型在这里
 * 按字面量重声明一份,由 `quests/` 一侧的实现用 `satisfies` 在编译期对齐。
 *
 * ## 约束(由 `tests/WS-FND-263-bounty-port-contract.test.ts` 看守)
 * - 只 import 同目录的 `./livingworld_types.ts`,且全部是 `import type`;
 * - 没有任何运行时导出;
 * - `BountyBoardPort` 的方法名钉死为 list / accept / turnIn / issuerOf(板端口由 `quests/` 实现、动作层消费,改名会让两边各自漂移);
 * - `BountyHostPort` 只有板端口与毫秒时钟。
 *
 * ## 时钟口径
 * 动作层手里没有时钟,到期泵与动作处理器必须用**同一个** `nowMs`,由装配处(`index.ts`)一处注入;
 * 它是墙钟口径(重启后仍单调),不是居民内核自己数的 `clockMs`。
 */
import type {
  ItemStack, ItemTier, PlayerInventoryPort, QuestCategory, QuestObjective,
} from './livingworld_types.ts';

/** 接单被拒的原因(与 `quests/` 内核的拒绝码按字面量对齐)。 */
export type BountyAcceptReason =
  | 'QUEST_NOT_FOUND' | 'NOT_OPEN' | 'ALREADY_ACCEPTED' | 'QUEST_EXPIRED' | 'LEVEL_TOO_LOW' | 'TOO_MANY_ACTIVE';

/** 交付被拒的原因(与 `quests/` 内核的拒绝码按字面量对齐)。 */
export type BountyTurnInReason =
  | 'QUEST_NOT_FOUND' | 'ALREADY_SETTLED' | 'NOT_ACCEPTED' | 'NOT_ACCEPTER' | 'QUEST_EXPIRED'
  | 'OBJECTIVES_INCOMPLETE' | 'ESCROW_MISSING' | 'MISSING_DELIVERY' | 'INVENTORY_FULL';

/** 板上一行。只给报酬品阶,不给具体物品(与内核 `BoardEntry` 同一口径);`objectives` 是「要交付什么」。 */
export interface BountyBoardRow {
  questId: string;
  issuerNpcId: string;
  category: QuestCategory;
  minPlayerLevel: number;
  difficultyTier: ItemTier;
  rewardPreviewTier: ItemTier;
  expiresAt: number | null;
  locked: boolean;
  reason: BountyAcceptReason | null;
  objectives: readonly QuestObjective[];
  /** 此人已接、尚未结算。 */
  mine: boolean;
}

export type BountyAcceptOutcome =
  | { ok: true; questId: string; issuerNpcId: string | null }
  | { ok: false; reason: BountyAcceptReason; minPlayerLevel?: number; issuerNpcId?: string };

export type BountyTurnInOutcome =
  | { ok: true; questId: string; issuerNpcId: string | null; delivered: readonly ItemStack[]; rewarded: readonly ItemStack[] }
  | { ok: false; reason: BountyTurnInReason; itemId?: number };

export interface BountyBoardPort {
  list(playerId: string, playerLevel: number, nowMs: number): BountyBoardRow[];
  accept(req: { questId: string; playerId: string; playerLevel: number; nowMs: number }): BountyAcceptOutcome;
  turnIn(inv: PlayerInventoryPort, req: { questId: string; playerId: string; nowMs: number }): BountyTurnInOutcome;
  /** 任务的发布者 npcId;任务不存在 ⇒ null。动作层用它与 `npcNearestWire` 的 `hit.id` 对账。 */
  issuerOf(questId: string): string | null;
}

/** 宿主交给动作层的东西:板端口 + 毫秒时钟。 */
export interface BountyHostPort {
  readonly board: BountyBoardPort;
  nowMs(): number;
}

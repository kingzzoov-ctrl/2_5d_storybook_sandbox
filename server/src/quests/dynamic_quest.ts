/**
 * 动态悬赏与 Escrow 托管内核(活态世界 Q 车道 · 阶段二)。
 *
 * 为什么存在:设计文档 §4.3 —— NPC 自主发布的悬赏必须「发布即锁定、交付即原子划转、超时即原路退回」,
 * 否则要么 NPC 开空头支票,要么物品凭空出现或消失。这里是纯确定性内核:对 `LivingWorldStore` 与
 * `PlayerInventoryPort` 编程,不碰 `world_sim`、网络与客户端;时间由调用方注入 `nowMs`(整数毫秒),
 * 内核里没有 `Date.now()` 与 `Math.random()`。估值与阶位校验全部委托 `valuation.ts`。
 *
 * 状态机:`PROPOSED → POSTED → ACCEPTED →(READY_TO_TURN_IN)→ SETTLED`,另有 `EXPIRED` / `CANCELLED`。
 * `PROPOSED` 只存在于调用方手里的 `QuestProposal`:`postQuest` 成功才有行,且直接是 POSTED。
 *
 * 守恒不变量(测试 207 逐步断言):
 *  - 物品只在「NPC 库存 ↔ 托管 ↔ 玩家背包」三处之间流动,同一种物品的三处合计在任何一步之后都不变;
 *  - 每个活跃动态任务(POSTED / ACCEPTED / READY_TO_TURN_IN)恰有一份托管,终态任务没有托管。
 *
 * 事务与玩家端口:
 *  - 每个写入函数自己开一个 `store.atomic`,所以**不能**在调用方的 `atomic` 里嵌套调用(存储会抛 NESTED_ATOMIC);
 *  - 玩家背包由 `PlayerInventoryPort` 管,不在存储事务里。`turnIn` 靠「预检 → 取快照 → 动手 → 失败后按快照修复」
 *    做到全成或全不成:端口调用可能「已生效却抛错」,所以修复不依赖「我记得做过什么」,而是重新观察
 *    `port.count` 与快照的差,多出的收回、缺少的补回。前提:这些函数全是同步的,执行期间没有别的写入者。
 *  - 玩家的交付物只在 `turnIn` 那一刻才离开背包,所以任务过期或被撤时玩家什么都没损失。
 *
 * 交付语义:DELIVER_ITEM / CRAFT_ITEM 交付实物(CRAFT 是「做出来再交」);KILL_MOB / REACH_REGION / BUILD_ROOM
 * 没有实物,靠世界事件调用 `recordProgress` 记进度,全部完成才能 `turnIn`。
 *
 * 到期语义:`nowMs >= expiresAt` 即到期 —— 到期后不能接取、不能记进度、不能交付,只等 `expireDue` 退回托管。
 *
 * 任务 id 方案:`dyn_<roomId>_<8 位零填充序号>`,序号 = 该房间现有同前缀 id 的最大序号 + 1。
 * 只读存储里已有的行,所以同一份存储状态永远得到同一个 id(可回放、重启不丢计数);带房间前缀是因为
 * `getQuest` 是全局主键,两个房间各自的「1 号」不能撞车;零填充让字典序等于创建顺序(存储列表按 id 字典序)。
 * 托管 id = `esc_<questId>`:一个任务至多一份托管,所以由任务 id 直接推出。
 *
 * 第一波不做的事(都落成了明确的拒绝或留白,而不是半截实现):
 *  - 金币 / 经验 / 技能凭证报酬:`valuation.ts` 一律拒绝;
 *  - 玩家放弃已接任务、同时在手任务数上限、违约扣信任:需要主代理 / 用户先定规则;
 *  - 信任度与 `memorySummary`:只写好感度,文案与量纲由 NPC 车道定。
 */

import { MAX_LEVEL } from '../../../shared/types/entities.ts';
import type {
  ItemStack, ItemTier, LivingWorldStore, PlayerInventoryPort, QuestCategory, QuestObjective, QuestRewards, QuestRow,
  QuestStatus,
} from '../npc/livingworld_types.ts';
import {
  estimateDifficulty, minPlayerLevelForDifficulty, normalizeStacks, tierOfValue, validateReward,
  type RewardReject, type ValuationReject,
} from './valuation.ts';
import { fitsOriginalNativeBountyDeliveryNet, nativeBountySettlementPending, requiresOriginalNativeBountyOwnCold,
  originalNativeBountyOwnColdOrder,checkpointOriginalNativeBountyOwnCold,
  type OriginalNativeBountyOwnCold,type NativeBountyAttempt,type NativeBountyOutcome }
  from './native_bounty_recovery.ts';

/* ═════════════════════ 1. 数据口径 ═════════════════════ */

/** 合法的任务类别。慢脑的产出是运行时数据,可能带来类型之外的字符串,所以发布前逐个核对。 */
export const QUEST_CATEGORIES: readonly QuestCategory[] = [
  'GATHER_DELIVER', 'HUNT', 'ESCORT', 'BUILD_ROOM', 'CRAFT', 'EXPLORE',
];

/** 快脑 / 慢脑给出的悬赏提案(PROPOSED)。房间取发布者所在的房间,发布者等级取存储里的真实等级,都不信提案。 */
export interface QuestProposal {
  issuerNpcId: string;
  category: QuestCategory;
  objectives: readonly QuestObjective[];
  rewards: QuestRewards;
  /** 玩家接取门槛;不得低于该难度品阶对应的最低等级(`minPlayerLevelForDifficulty`)。 */
  minPlayerLevel: number;
  /** 截止时间(毫秒),必须晚于发布时刻:没有截止的悬赏会永久锁死 NPC 资产。 */
  expiresAt: number;
}

export type PostReject =
  | 'ISSUER_NOT_FOUND' | 'BAD_CATEGORY' | 'BAD_MIN_LEVEL' | 'BAD_EXPIRY'
  | 'OBJECTIVES_INVALID' | 'MIN_LEVEL_BELOW_DIFFICULTY' | 'REWARD_REJECTED';

export type PostResult =
  | { ok: true; quest: QuestRow }
  | {
    ok: false;
    reason: PostReject;
    /** OBJECTIVES_INVALID:估值拒绝原因;REWARD_REJECTED:报酬拒绝原因。 */
    detail?: ValuationReject | RewardReject;
    /** OBJECTIVES_INVALID:出问题的目标下标。 */
    index?: number;
    /** REWARD_REJECTED:与具体物品有关的拒绝带上它。 */
    itemId?: number;
    /** MIN_LEVEL_BELOW_DIFFICULTY:这个难度至少要多少级。 */
    requiredMinLevel?: number;
  };

export type AcceptReject = 'QUEST_NOT_FOUND' | 'NOT_OPEN' | 'ALREADY_ACCEPTED' | 'QUEST_EXPIRED' | 'LEVEL_TOO_LOW';

export type AcceptResult =
  | { ok: true; quest: QuestRow }
  /** `LEVEL_TOO_LOW` 带上门槛与发布者,内容层据此出「劝退台词」;这里不写文案。 */
  | { ok: false; reason: AcceptReject; minPlayerLevel?: number; issuerNpcId?: string };

/** 公告板的一行:高阶悬赏照常可见,只是 `locked`;报酬只预览品阶,不泄露具体物品。 */
export interface BoardEntry {
  questId: string;
  issuerNpcId: string;
  category: QuestCategory;
  minPlayerLevel: number;
  difficultyValue: number;
  difficultyTier: ItemTier;
  rewardPreviewTier: ItemTier;
  expiresAt: number | null;
  locked: boolean;
  /** 锁定原因;与 `acceptQuest` 同一个判定函数,所以「板上锁着」当且仅当「此刻接取会被拒」。 */
  reason: AcceptReject | null;
}

export type ProgressReject =
  | 'QUEST_NOT_FOUND' | 'NOT_ACTIVE' | 'NOT_ACCEPTER' | 'QUEST_EXPIRED' | 'BAD_AMOUNT' | 'BAD_OBJECTIVE';

export type ProgressResult =
  | { ok: true; quest: QuestRow; done: number; target: number }
  | { ok: false; reason: ProgressReject };

export type TurnInReject =
  | 'QUEST_NOT_FOUND' | 'ALREADY_SETTLED' | 'NOT_ACCEPTED' | 'NOT_ACCEPTER' | 'QUEST_EXPIRED'
  | 'OBJECTIVES_INCOMPLETE' | 'ESCROW_MISSING' | 'MISSING_DELIVERY' | 'INVENTORY_FULL';

export type TurnInResult =
  | { ok: true; quest: QuestRow; delivered: ItemStack[]; rewarded: ItemStack[]; affinityGained: number }
  | { ok: false; reason: TurnInReject; objectiveIndex?: number; itemId?: number };

export type CancelReject = 'QUEST_NOT_FOUND' | 'NOT_ISSUER' | 'ALREADY_ACCEPTED' | 'ALREADY_CLOSED';

export type CancelResult =
  | { ok: true; quest: QuestRow; /** false = 托管本来就不存在(孤儿任务),只关单、没有可退的东西。 */ refunded: boolean }
  | { ok: false; reason: CancelReject };

export interface ExpireResult {
  /** 已关闭为 EXPIRED 且托管全额退回 NPC 的任务 id(升序)。 */
  refunded: string[];
  /** 已关闭为 EXPIRED 但托管早已不存在的任务 id(升序):数据异常,只能关单,交给调用方记日志。 */
  orphaned: string[];
}

/* ═════════════════════ 2. 内部工具 ═════════════════════ */

const OPEN_STATUSES: readonly QuestStatus[] = ['POSTED', 'ACCEPTED', 'READY_TO_TURN_IN'];

/** 任务 id 的序号位宽;超过位宽只会让字典序在极端情况下不再等于创建序,唯一性不受影响。 */
const QUEST_SEQ_WIDTH = 8;

type DynamicQuest = QuestRow & { issuerNpcId: string };

/** 本内核只管 NPC 动态悬赏;固定主线的行(`quests/mainline.ts` 管)一律当作「不存在」。 */
function asDynamic(q: QuestRow | null): DynamicQuest | null {
  return q !== null && q.sourceType === 'NPC_DYNAMIC' && q.issuerNpcId !== null ? (q as DynamicQuest) : null;
}

function loadDynamic(store: LivingWorldStore, questId: string): DynamicQuest | null {
  return asDynamic(store.getQuest(questId));
}

/** 时钟必须是整数毫秒:NaN 的时钟在「到期」比较里恒假,会让过期的悬赏永远不过期,所以入口处就拦。 */
function assertNow(nowMs: number): void {
  if (!Number.isSafeInteger(nowMs)) throw new Error('BAD_NOW');
}

function isDue(q: QuestRow, nowMs: number): boolean {
  return q.expiresAt !== null && nowMs >= q.expiresAt;
}

function isActive(q: QuestRow): boolean {
  return q.status === 'ACCEPTED' || q.status === 'READY_TO_TURN_IN';
}

function isDeliveryObjective(o: QuestObjective): o is Extract<QuestObjective, { type: 'DELIVER_ITEM' | 'CRAFT_ITEM' }> {
  return o.type === 'DELIVER_ITEM' || o.type === 'CRAFT_ITEM';
}

/** 需要靠事件累积的目标的完成量;交付类目标没有进度(交付发生在 `turnIn`),返回 0。 */
function progressTarget(o: QuestObjective): number {
  switch (o.type) {
    case 'KILL_MOB': return o.count;
    case 'REACH_REGION':
    case 'BUILD_ROOM': return 1;
    default: return 0;
  }
}

/** 第一个没完成的进度类目标的下标;全部完成返回 -1。 */
function firstIncompleteObjective(q: QuestRow): number {
  for (let i = 0; i < q.objectives.length; i++) {
    const target = progressTarget(q.objectives[i]);
    if (target > 0 && (q.progress[String(i)] ?? 0) < target) return i;
  }
  return -1;
}

/** 要从玩家手里收走的实物:全部交付类目标按 itemId 合并。 */
function deliveryStacks(q: QuestRow): ItemStack[] {
  const stacks = normalizeStacks(
    q.objectives.filter(isDeliveryObjective).map((o) => ({ itemId: o.itemId, count: o.count })),
  );
  if (stacks === null) throw new Error('CORRUPT_OBJECTIVES');
  return stacks;
}

/** 此刻对这个玩家,这张悬赏能不能接;板上的锁定与 `acceptQuest` 共用,不会两处各判各的。 */
function openRejection(q: QuestRow, playerLevel: number, nowMs: number): AcceptReject | null {
  if (isActive(q)) return 'ALREADY_ACCEPTED';
  if (q.status !== 'POSTED') return 'NOT_OPEN';
  if (isDue(q, nowMs)) return 'QUEST_EXPIRED';
  if (!(playerLevel >= q.minPlayerLevel)) return 'LEVEL_TOO_LOW';
  return null;
}

export function escrowIdOf(questId: string): string {
  return `esc_${questId}`;
}

/** 该房间动态任务 id 的前缀;`nextQuestId` 与提案器读 `dynamicQuestStats` 时共用,两处不会各写各的。 */
export function questIdPrefix(roomId: string): string {
  return `dyn_${roomId}_`;
}

/**
 * 该房间下一个任务 id(只读存储,不改任何东西)。
 * 序号口径:本房间行里 `questId` 以前缀开头、尾巴是纯十进制且在安全整数内的**数值**最大值 + 1。
 * 这个最大值由存储层的 `dynamicQuestStats` 聚合算出(口径与旧的「`listQuests(roomId)` 全读后现算」逐位相同,
 * 207 / 654 钉着),不再把全部历史行读进 JS:`quests` 只增不减,全读随历史线性变慢。
 *
 * ★ WS-FND-697 / D3(用户 2026-12-12 裁决):持久计数万一偏低(例如手改库、迁移回滚后重放),算出来的 id 会撞上
 * 一条历史任务,`upsertQuest` 是整行覆盖 ⇒ 历史任务被静默吃掉。所以算出 id 后再做一次主键存在性核对,
 * 已存在就回到旧的全扫重算(`listQuests(roomId)` 现算最大序号 + 1)。正常路径只多一次主键查找;
 * 全扫只在撞号时发生,不会让读路径重新随行数线性。
 * 全扫的序号解析在本文件里写一份,不去 import `db/quest_counters.ts` 的 `parseQuestSeq`:`quests` 目录不引用 `db`
 * (模块边界,`WS-FND-244` 钉着);两份的口径(前缀开头 + 纯十进制尾巴 + 安全整数)必须一致,由 697 对拍。
 */
export function nextQuestId(store: LivingWorldStore, roomId: string): string {
  const prefix = questIdPrefix(roomId);
  const { maxSeq } = store.dynamicQuestStats(roomId, prefix);
  const candidate = `${prefix}${String(maxSeq + 1).padStart(QUEST_SEQ_WIDTH, '0')}`;
  if (store.getQuest(candidate) === null) return candidate;
  let scanned = 0;
  for (const q of store.listQuests(roomId)) {
    if (!q.questId.startsWith(prefix)) continue;
    const tail = q.questId.slice(prefix.length);
    if (!/^[0-9]+$/.test(tail)) continue;
    const n = Number(tail);
    if (Number.isSafeInteger(n) && n > scanned) scanned = n;
  }
  return `${prefix}${String(scanned + 1).padStart(QUEST_SEQ_WIDTH, '0')}`;
}

/** 托管全额退回发布者库存、删托管、把任务关成终态。托管不存在返回 false(孤儿任务)。 */
function closeWithRefund(store: LivingWorldStore, q: QuestRow, finalStatus: 'EXPIRED' | 'CANCELLED'): boolean {
  const escrow = store.getEscrowByQuest(q.questId);
  if (escrow !== null) {
    for (const s of escrow.items) store.adjustNpcItem(escrow.npcId, s.itemId, s.count);
    store.deleteEscrow(escrow.escrowId);
  }
  store.upsertQuest({ ...q, status: finalStatus });
  return escrow !== null;
}

/* ═════════════════════ 3. 发布 / 接取 / 公告板 ═════════════════════ */

/**
 * PROPOSED → POSTED。同一个事务里先跑完全部校验,再扣发布者库存、写托管、写任务行;
 * 任一步失败整体回滚,发布者库存分毫不动。
 * 报酬校验用 `minPlayerLevel` 当玩家等级:各张阶位表对等级单调,最低接取等级合规则更高等级必合规。
 */
export function postQuest(store: LivingWorldStore, proposal: QuestProposal, nowMs: number): PostResult {
  assertNow(nowMs);
  return store.atomic<PostResult>(() => {
    const npc = store.getNpc(proposal.issuerNpcId);
    if (npc === null) return { ok: false, reason: 'ISSUER_NOT_FOUND' };
    if (!QUEST_CATEGORIES.includes(proposal.category)) return { ok: false, reason: 'BAD_CATEGORY' };
    const minLevel = proposal.minPlayerLevel;
    /* 超过玩家等级上限的门槛没人接得了,托管会一直锁到过期。 */
    if (!Number.isInteger(minLevel) || minLevel < 1 || minLevel > MAX_LEVEL) return { ok: false, reason: 'BAD_MIN_LEVEL' };
    if (!Number.isSafeInteger(proposal.expiresAt) || proposal.expiresAt <= nowMs) return { ok: false, reason: 'BAD_EXPIRY' };

    const difficulty = estimateDifficulty(proposal.objectives);
    if (!difficulty.ok) {
      return { ok: false, reason: 'OBJECTIVES_INVALID', detail: difficulty.reason, index: difficulty.index };
    }
    const requiredMinLevel = minPlayerLevelForDifficulty(difficulty.tier);
    if (minLevel < requiredMinLevel) return { ok: false, reason: 'MIN_LEVEL_BELOW_DIFFICULTY', requiredMinLevel };

    const check = validateReward(proposal.rewards, {
      difficultyValue: difficulty.difficultyValue,
      issuerLevel: npc.level,
      playerLevel: minLevel,
      npcStock: store.npcItems(npc.npcId),
    });
    if (!check.ok) return { ok: false, reason: 'REWARD_REJECTED', detail: check.reason, itemId: check.itemId };

    /* `upsertQuest` 是整行替换:id 万一重复会悄悄覆盖掉别人的任务(连同它的托管),所以先确认没人占用。 */
    const questId = nextQuestId(store, npc.roomId);
    if (store.getQuest(questId) !== null) throw new Error('QUEST_ID_TAKEN');

    for (const s of check.stacks) store.adjustNpcItem(npc.npcId, s.itemId, -s.count);
    store.putEscrow({
      escrowId: escrowIdOf(questId), questId, npcId: npc.npcId, items: check.stacks, gold: 0, lockedAt: nowMs,
    });
    const quest: QuestRow = {
      questId,
      roomId: npc.roomId,
      sourceType: 'NPC_DYNAMIC',
      category: proposal.category,
      issuerNpcId: npc.npcId,
      issuerLevel: npc.level,
      minPlayerLevel: minLevel,
      difficultyValue: difficulty.difficultyValue,
      rewardValue: check.rewardValue,
      maxRewardTier: check.maxTier,
      status: 'POSTED',
      objectives: structuredClone(proposal.objectives) as QuestObjective[],
      rewards: { gold: 0, items: check.stacks, xp: 0, affinity: proposal.rewards.affinity, grants: [] },
      acceptedBy: null,
      progress: {},
      expiresAt: proposal.expiresAt,
    };
    store.upsertQuest(quest);
    return { ok: true, quest };
  });
}

/** POSTED → ACCEPTED。服务端硬校验等级;同一任务只能被一个人接。 */
export function acceptQuest(
  store: LivingWorldStore,
  req: { questId: string; playerId: string; playerLevel: number; nowMs: number },
): AcceptResult {
  assertNow(req.nowMs);
  return store.atomic<AcceptResult>(() => {
    const q = loadDynamic(store, req.questId);
    if (q === null) return { ok: false, reason: 'QUEST_NOT_FOUND' };
    const reason = openRejection(q, req.playerLevel, req.nowMs);
    if (reason === 'LEVEL_TOO_LOW') {
      return { ok: false, reason, minPlayerLevel: q.minPlayerLevel, issuerNpcId: q.issuerNpcId };
    }
    if (reason !== null) return { ok: false, reason };
    const quest: QuestRow = { ...q, status: 'ACCEPTED', acceptedBy: req.playerId };
    store.upsertQuest(quest);
    return { ok: true, quest };
  });
}

type BoardEntryWithObjectives = BoardEntry & { objectives: readonly QuestObjective[] };

/** 公告板:本房间所有 POSTED 的动态悬赏(按 id 升序),高阶的照常返回、标 `locked`。
 *  显式要目标时，目标也取自这次同一条行；板面结果不替接取核验。
 */
export function listBoard(
  store: LivingWorldStore, roomId: string, playerLevel: number, nowMs: number, withObjectives: true,
): BoardEntryWithObjectives[];
export function listBoard(store: LivingWorldStore, roomId: string, playerLevel: number, nowMs: number): BoardEntry[];
export function listBoard(
  store: LivingWorldStore, roomId: string, playerLevel: number, nowMs: number, withObjectives = false,
): BoardEntry[] {
  assertNow(nowMs);
  const entries: BoardEntry[] = [];
  for (const row of store.listQuests(roomId, 'POSTED')) {
    const q = asDynamic(row);
    if (q === null || q.roomId !== roomId || q.status !== 'POSTED') continue;
    const reason = openRejection(q, playerLevel, nowMs);
    const entry: BoardEntry = {
      questId: q.questId,
      issuerNpcId: q.issuerNpcId,
      category: q.category,
      minPlayerLevel: q.minPlayerLevel,
      difficultyValue: q.difficultyValue,
      difficultyTier: tierOfValue(q.difficultyValue),
      rewardPreviewTier: q.maxRewardTier,
      expiresAt: q.expiresAt,
      locked: reason !== null,
      reason,
    };
    if (withObjectives === true) {
      const withGoals: BoardEntryWithObjectives = { ...entry, objectives: structuredClone(q.objectives) };
      entries.push(withGoals);
    } else {
      entries.push(entry);
    }
  }
  return entries;
}

/* ═════════════════════ 4. 进度与交付 ═════════════════════ */

/**
 * 记录击杀 / 抵达 / 修建类目标的进度(世界事件接线在第二波)。完成量封顶在目标值;
 * 全部进度类目标完成时 ACCEPTED → READY_TO_TURN_IN。交付类目标没有进度,传它的下标算 BAD_OBJECTIVE。
 */
export function recordProgress(
  store: LivingWorldStore,
  req: { questId: string; playerId: string; objectiveIndex: number; amount: number; nowMs: number },
): ProgressResult {
  assertNow(req.nowMs);
  return store.atomic<ProgressResult>(() => {
    const q = loadDynamic(store, req.questId);
    if (q === null) return { ok: false, reason: 'QUEST_NOT_FOUND' };
    if (!isActive(q)) return { ok: false, reason: 'NOT_ACTIVE' };
    if (q.acceptedBy !== req.playerId) return { ok: false, reason: 'NOT_ACCEPTER' };
    if (isDue(q, req.nowMs)) return { ok: false, reason: 'QUEST_EXPIRED' };
    if (!Number.isSafeInteger(req.amount) || req.amount <= 0) return { ok: false, reason: 'BAD_AMOUNT' };
    const objective: QuestObjective | undefined = q.objectives[req.objectiveIndex];
    if (objective === undefined || isDeliveryObjective(objective)) return { ok: false, reason: 'BAD_OBJECTIVE' };

    const target = progressTarget(objective);
    const key = String(req.objectiveIndex);
    const done = Math.min(target, (q.progress[key] ?? 0) + req.amount);
    const quest: QuestRow = { ...q, progress: { ...q.progress, [key]: done } };
    if (quest.status === 'ACCEPTED' && firstIncompleteObjective(quest) === -1) quest.status = 'READY_TO_TURN_IN';
    store.upsertQuest(quest);
    return { ok: true, quest, done, target };
  });
}

function describeError(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * 把玩家背包恢复到 `before` 快照。不记「做过什么」,而是重新观察:端口调用可能已生效却抛了错,
 * 记账会漏。先收回多出来的、再补回少掉的 —— 背包有容量,先腾位置才不会因为满了而补不回。
 * 修复自己也失败时无路可退,抛出带原始错误的 TURN_IN_REPAIR_FAILED,让调用方知道需要人工对账。
 */
function repairPlayerBag(
  port: PlayerInventoryPort, playerId: string, before: ReadonlyMap<number, number>, cause: unknown,
): void {
  try {
    const surplus: ItemStack[] = [];
    const deficit: ItemStack[] = [];
    for (const [itemId, was] of before) {
      const now = port.count(playerId, itemId);
      if (now > was) surplus.push({ itemId, count: now - was });
      else if (now < was) deficit.push({ itemId, count: was - now });
    }
    for (const s of surplus) {
      if (!port.take(playerId, s.itemId, s.count)) throw new Error(`收回多出的 ${s.itemId} 被端口拒绝`);
    }
    for (const s of deficit) port.give(playerId, s.itemId, s.count);
  } catch (e) {
    throw new Error(`TURN_IN_REPAIR_FAILED(原始错误:${describeError(cause)};修复错误:${describeError(e)})`);
  }
}

/**
 * 交付即原子划转:扣玩家交付物 → 转入 NPC 库存 → 托管释放给玩家 → 写好感 → SETTLED。
 * 预检(状态、归属、到期、进度、交付物够不够、背包放不放得下报酬)全部通过才动手;
 * 非持久／旧宿主沿旧修复。原生普通文件中的单条采交单只在核到了本次提交或原样回滚后定案；
 * 结果不明先保原单，不凭异常反向改玩家物品，也不自动重发或退款。
 *
 * 普通预检仍在收走交付物之前。仅原生普通文件本人的原单条采交单，在原扣、发两段容量
 * 都确证且仍能取得原托管冷证时，才可越过「扣前放不下」的保守拒绝。
 */
export function turnIn(
  store: LivingWorldStore,
  port: PlayerInventoryPort,
  req: { questId: string; playerId: string; nowMs: number },
  native?:NativeBountyOutcome,
): TurnInResult {
  assertNow(req.nowMs);
  if(native?.held(req.questId))throw Error('NATIVE_BOUNTY_OUTCOME_UNCONFIRMED');
  // Existing original NPC atomic must own its root. A prior asset checkpoint
  // is only for a genuine accepted own single order, never a nested save
  // after a debit. Recheck the same order in the actual atomic below.
  const ownColdRequired=requiresOriginalNativeBountyOwnCold(native);
  let ownCold:OriginalNativeBountyOwnCold|undefined,ownColdOrder:string|undefined;
  if(ownColdRequired&&native){
    const q=loadDynamic(store,req.questId);
    if(q&&isActive(q)&&q.acceptedBy===req.playerId&&!isDue(q,req.nowMs)&&firstIncompleteObjective(q)===-1){
      const escrow=store.getEscrowByQuest(q.questId),delivery=deliveryStacks(q);
      if(escrow&&originalNativeBountyOwnColdOrder(q,escrow,delivery,req.nowMs)&&
         delivery.every(s=>port.count(req.playerId,s.itemId)>=s.count)){
        ownCold=checkpointOriginalNativeBountyOwnCold(native,port,q.roomId,req.playerId,delivery[0]!,escrow.items[0]!,req.nowMs);
        if(!ownCold)throw Error('NATIVE_BOUNTY_OWN_COLD_CHECKPOINT_UNCONFIRMED');
        ownColdOrder=JSON.stringify([q,escrow]);
      }
    }
  }
  const guard:{
    before:Map<number,number>|null; native?:NativeBountyAttempt;
    completed?:Extract<TurnInResult,{ok:true}>;
  }={before:null};
  let result:TurnInResult|undefined,error:unknown;
  try {
    result=store.atomic<TurnInResult>(() => {
      const q = loadDynamic(store, req.questId);
      if (q === null) return { ok: false, reason: 'QUEST_NOT_FOUND' };
      if (q.status === 'SETTLED') return { ok: false, reason: 'ALREADY_SETTLED' };
      if (!isActive(q)) return { ok: false, reason: 'NOT_ACCEPTED' };
      if (q.acceptedBy !== req.playerId) return { ok: false, reason: 'NOT_ACCEPTER' };
      if (isDue(q, req.nowMs)) return { ok: false, reason: 'QUEST_EXPIRED' };
      const open = firstIncompleteObjective(q);
      if (open !== -1) return { ok: false, reason: 'OBJECTIVES_INCOMPLETE', objectiveIndex: open };
      const escrow = store.getEscrowByQuest(q.questId);
      if (escrow === null || escrow.questId !== q.questId || escrow.npcId !== q.issuerNpcId) {
        return { ok: false, reason: 'ESCROW_MISSING' };
      }
      const delivery = deliveryStacks(q);
      for (const s of delivery) {
        if (port.count(req.playerId, s.itemId) < s.count) return { ok: false, reason: 'MISSING_DELIVERY', itemId: s.itemId };
      }
      let originalNetPreflight = false;
      if (escrow.items.length > 0 && !port.canReceive(req.playerId, escrow.items)) {
        // The old refusal stays for all other ports and orders.
        const [objective] = q.objectives, [units] = delivery, [reward] = escrow.items;
        const postedReward = q.rewards?.items?.[0];
        if (q.sourceType !== 'NPC_DYNAMIC' || q.category !== 'GATHER_DELIVER' ||
            !Number.isSafeInteger(q.expiresAt) || !Number.isSafeInteger(escrow.lockedAt) ||
            escrow.lockedAt > req.nowMs || escrow.escrowId !== escrowIdOf(q.questId) ||
            q.objectives.length !== 1 || objective?.type !== 'DELIVER_ITEM' ||
            delivery.length !== 1 || escrow.items.length !== 1 || !units || !reward || !postedReward ||
            escrow.gold !== 0 || q.rewards.gold !== 0 || q.rewards.xp !== 0 || q.rewards.grants?.length !== 0 ||
            q.rewards.items.length !== 1 || postedReward.itemId !== reward.itemId || postedReward.count !== reward.count ||
            units.itemId !== objective.itemId || units.count !== objective.count ||
            !fitsOriginalNativeBountyDeliveryNet(native,port,q.roomId,req.playerId,units,reward))
          return { ok: false, reason: 'INVENTORY_FULL' };
        originalNetPreflight = true;
      }

      const before = new Map<number, number>();
      for (const s of [...delivery, ...escrow.items]) {
        if (!before.has(s.itemId)) before.set(s.itemId, port.count(req.playerId, s.itemId));
      }
      const ownSelected=ownColdRequired&&originalNativeBountyOwnColdOrder(q,escrow,delivery,req.nowMs);
      if((ownColdOrder!==undefined&&ownColdOrder!==JSON.stringify([q,escrow]))||(ownSelected&&!ownCold))
        throw Error('NATIVE_BOUNTY_OWN_COLD_PREIMAGE_UNCONFIRMED');
      guard.native=native?.prepare(q,escrow,delivery,before,ownSelected?ownCold:undefined);
      if(ownSelected&&guard.native===undefined)throw Error('NATIVE_BOUNTY_OWN_COLD_PREIMAGE_UNCONFIRMED');
      // The extra read is not a settlement grant. No fallback or debit
      // for a formerly refused bag without the original native attempt.
      if (originalNetPreflight && guard.native === undefined)
        return { ok: false, reason: 'INVENTORY_FULL' };
      guard.before = before;

      for (const s of delivery) {
        if (!port.take(req.playerId, s.itemId, s.count)) throw new Error('PORT_TAKE_REFUSED');
        store.adjustNpcItem(q.issuerNpcId, s.itemId, s.count);
      }
      store.deleteEscrow(escrow.escrowId);
      for (const s of escrow.items) port.give(req.playerId, s.itemId, s.count);

      const prev = store.getRelation(q.issuerNpcId, req.playerId);
      store.upsertRelation({
        npcId: q.issuerNpcId,
        targetId: req.playerId,
        targetType: 'PLAYER',
        affinity: (prev?.affinity ?? 0) + q.rewards.affinity,
        trust: prev?.trust ?? 0,
        memorySummary: prev?.memorySummary ?? '',
      });
      const quest: QuestRow = guard.native===undefined?{...q,status:'SETTLED'}:
        {...q,status:'SETTLED',progress:guard.native.settlementProgress()};
      store.upsertQuest(quest);
      const complete={ok:true as const,quest,delivered:delivery,rewarded:escrow.items,affinityGained:q.rewards.affinity};
      if(guard.native){
        if(!guard.native.exactWarmAfter(id=>port.count(req.playerId,id)))
          throw Error('NATIVE_BOUNTY_HOT_POSTIMAGE_UNCONFIRMED');
        guard.native.stage();
        guard.completed=complete;
      }
      return complete;
    });
  } catch(e) {
    error=e;
  }
  if(guard.native){
    const settled=guard.native.status();
    if(settled==='committed'&&guard.completed&&guard.native.exactWarmAfter(id=>port.count(req.playerId,id))){
      // This synchronous original call already delivered. Do not compensate
      // or re-run a commit which returned an error after it had taken effect.
      guard.native.release();
      return guard.completed;
    }
    if(settled==='rolled-back'&&result===undefined&&guard.before!==null){
      const before=guard.before;
      if(!guard.native.repairDefiniteOld(()=>{
        repairPlayerBag(port,req.playerId,before,error);
        if([...before].some(([id,n])=>port.count(req.playerId,id)!==n))
          throw Error('Original bounty hot rollback did not match its before image');
      })){
        guard.native.holdOwnCold();
        throw Error('NATIVE_BOUNTY_ROLLBACK_WARM_UNCONFIRMED',{cause:error});
      }
      guard.native.release();
      throw error;
    }
    // No cold/heat agreement: no compensation, normal retry or expiry of
    // this order. Never infer success from a missing row or inactive root.
    guard.native.holdOwnCold();
    throw Error('NATIVE_BOUNTY_OUTCOME_UNCONFIRMED',{cause:error});
  }
  // The selected legacy atomic may fail before prepare yielded a
  // payment attempt (including BEGIN/ROLLBACK). Fence only actual raw
  // phase uncertainty here: no actor debit/hold or new compensation.
  if(ownCold&&!ownCold.rawIdleOrFence())throw Error('NATIVE_BOUNTY_RAW_PHASE_UNCONFIRMED',{cause:error});
  if(result!==undefined)return result;
  if(guard.before!==null)repairPlayerBag(port,req.playerId,guard.before,error);
  throw error;
}

/* ═════════════════════ 5. 到期与撤单 ═════════════════════ */

/**
 * 到期未完成 ⇒ 托管全额退回发布者库存,任务关成 EXPIRED。POSTED / ACCEPTED / READY_TO_TURN_IN 都会到期:
 * 接取者在交付之前没有损失任何东西,所以退回托管对他不构成伤害。
 * 每个任务单独一个事务:某一单的写入失败不会回滚前面已经结清的单,重试从没结清的那一单继续。
 * 已关闭的任务不会再被扫到,所以重复调用是幂等的,不可能二次退还。
 */
export function expireDue(store: LivingWorldStore, roomId: string, nowMs: number): ExpireResult {
  assertNow(nowMs);
  const due: QuestRow[] = [];
  for (const status of OPEN_STATUSES) {
    for (const row of store.listQuests(roomId, status)) {
      const q = asDynamic(row);
      if (q !== null && isDue(q, nowMs) && !nativeBountySettlementPending(store,roomId,q.questId)) due.push(q);
    }
  }
  due.sort((a, b) => (a.questId < b.questId ? -1 : a.questId > b.questId ? 1 : 0));
  const result: ExpireResult = { refunded: [], orphaned: [] };
  for (const q of due) {
    const refunded = store.atomic<boolean|null>(() => nativeBountySettlementPending(store,roomId,q.questId)
      ?null:closeWithRefund(store,q,'EXPIRED'));
    if(refunded!==null)(refunded ? result.refunded : result.orphaned).push(q.questId);
  }
  return result;
}

/**
 * 发布者撤单:仅限还没人接的 POSTED 任务,托管全额退回。已被接取的悬赏是双方约定,
 * 只能等交付或到期 —— 否则 NPC 可以在玩家做完活之后撤单赖账。
 */
export function cancelQuest(store: LivingWorldStore, req: { questId: string; issuerNpcId: string }): CancelResult {
  return store.atomic<CancelResult>(() => {
    const q = loadDynamic(store, req.questId);
    if (q === null) return { ok: false, reason: 'QUEST_NOT_FOUND' };
    if (q.issuerNpcId !== req.issuerNpcId) return { ok: false, reason: 'NOT_ISSUER' };
    if (isActive(q)||nativeBountySettlementPending(store,q.roomId,q.questId))
      return { ok: false, reason: 'ALREADY_ACCEPTED' };
    if (q.status !== 'POSTED') return { ok: false, reason: 'ALREADY_CLOSED' };
    const refunded = closeWithRefund(store, q, 'CANCELLED');
    return { ok: true, quest: { ...q, status: 'CANCELLED' }, refunded };
  });
}

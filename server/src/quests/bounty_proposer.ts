/**
 * 悬赏提案器(WS-FND-264,方案 T1):居民自主发布悬赏的唯一产出方。
 *
 * 为什么存在:`postQuest`(dynamic_quest.ts)只管「提案合不合规、合规就托管」,没有人决定
 * 「谁在什么时候发什么」。这里补上这一环:从居民手里「超出自留量」的物品里挑一叠做报酬,
 * 再挑一件玩家采得到的物品做目标,把提案交给 `postQuest`。物品的流转(库存 → 托管)由 `postQuest`
 * 一个事务做完,本文件不碰库存、不碰托管、不碰居民的 `state`,所以「发布即锁定」的守恒不变量不会被绕过。
 *
 * 设计取舍:
 *  - 无状态:`proposeOne` 是「store 状态 + 入参」的纯函数。「上次发布时间」从已有行的
 *    `expiresAt - BOUNTY_TTL_MS` 反推,所以重启后不会立刻连发,也不需要持久化新字段。
 *  - 自留量:每种物品只托管超出 `KEEP_PER_ITEM` 的部分。居民要拿库存去合成 / 繁衍 / 自用,
 *    全部托管出去会把他的资产锁死到任务过期。
 *  - 自带 PRNG(mulberry32):内核与估值都不许碰 `Date.now()` / `Math.random()`,同一份存储状态加同一个
 *    种子必须得到同一张单,才能回放与测试。随机流种子 = 入参种子 ⊕ 历史动态任务数 ⊕ 时间槽,
 *    这样同一个种子在不同时刻、不同历史下不会永远挑中同一件东西。
 *  - 报酬先定、目标后配:先定报酬,再把目标件数配到「难度 ≥ 报酬估值」,让「报酬 ≤ 难度」恒成立,
 *    被内核拒绝的概率很低;越级(发布者阶位够不到、玩家阶位够不到)由本文件自己筛,
 *    被筛掉的候选不会走到 `postQuest`,内核的校验只作兜底。
 *  - 有效期 `BOUNTY_TTL_MS` 必须有限且远短于居民的高龄退隐线(`RETIRE_AGE_MS`):有未结托管的居民会被挡在
 *    退隐之外(`ESCROW_OUTSTANDING`),悬赏要是活得比退隐线还久,居民就被无限期挡住。判据见测试 264-9。
 *
 * 数值(`BOUNTY_TTL_MS` 等)是设计取值,不是源码里别处的常量。
 *
 * 真实世界里居民出生库存恒为空(npc_live.ts 传 `() => []`),居民自己采集 / 狩猎 / 合成攒出
 * 超过自留量的物品之前,这里只会返回 `NO_CANDIDATE`,属预期。
 */
import { ITEM_LIST, itemValue } from '../../../shared/constants/items.ts';
import type {
  LivingWorldStore, NpcRow, QuestObjective, QuestRewards, QuestRow, QuestStatus,
} from '../npc/livingworld_types.ts';
import { postQuest, questIdPrefix, type QuestProposal } from './dynamic_quest.ts';
import {
  estimateDifficulty, isPricedItem, maxFairRewardValue, minPlayerLevelForDifficulty, npcTierCap, PLAYER_LEVEL_BANDS,
  playerRewardCap, playerTierCap, tierOfValue,
} from './valuation.ts';

/** 悬赏有效期:40 分钟(2 个游戏日)。必须远短于 `RETIRE_AGE_MS`,见文件头。 */
export const BOUNTY_TTL_MS = 2_400_000;
/** 全房两次发布之间的最短间隔。 */
export const MIN_POST_GAP_MS = 120_000;
/** 全房同时在册(未结)的动态悬赏上限。 */
export const MAX_OPEN_PER_ROOM = 3;
/** 每种物品居民自留的件数:库存不超过这个数的物品一件都不托管。 */
export const KEEP_PER_ITEM = 3;

/** 报酬一叠最多几件。 */
const REWARD_COUNT_MAX = 3;
/** 目标一叠最多几件:配平后超过它说明这个组合不合算,换一个。 */
const WANT_COUNT_MAX = 4;
/** 目标物品池:`items.ts` 里 id 101–130 的采集类物品(备注里写着采集地点)。 */
const WANT_ID_MIN = 101;
const WANT_ID_MAX = 130;
/** 一次 `proposeOne` 最多试几个候选组合。 */
const MAX_TRIES = 6;
/** 仍占着托管的任务状态:它们算「在册」。 */
const OPEN_STATUSES: readonly QuestStatus[] = ['POSTED', 'ACCEPTED', 'READY_TO_TURN_IN'];
/** 目标件数在「配到难度 ≥ 报酬估值」之上最多随机多要几件(`buildProposal` 抽 0..此值,保底枚举扫同一区间)。 */
const WANT_EXTRA_MAX = 1;
/**
 * 新手可接的最高门槛 = 玩家等级段表里最低一段的起始等级(`PLAYER_LEVEL_BANDS`,不写字面量:估值表改了段,
 * 「新手」跟着改)。门槛 ≤ 它的单,刚进游戏的玩家就接得了。
 */
const NEWBIE_MIN_LEVEL = Math.min(...PLAYER_LEVEL_BANDS.map((b) => b.fromLevel));

function isNewbieLevel(minPlayerLevel: number): boolean {
  return minPlayerLevel <= NEWBIE_MIN_LEVEL;
}

/**
 * 「板上现在有一张新手接得了的单」:必须还挂在板上(POSTED,已被接走的别的新手看不到)且没到期
 * (到期口径同 `dynamic_quest.ts#isDue`:`nowMs >= expiresAt`,到期后接不了、只等 `expireDue` 退托管)。
 */
function isNewbieQuest(q: QuestRow, nowMs: number): boolean {
  return q.status === 'POSTED' && (q.expiresAt === null || nowMs < q.expiresAt) && isNewbieLevel(q.minPlayerLevel);
}

export type ProposeSkip = 'ROOM_FULL' | 'GAP' | 'NO_ISSUER' | 'NO_CANDIDATE' | 'ALL_REJECTED';
export type ProposeOutcome =
  | { posted: true; quest: QuestRow }
  | { posted: false; skipped: ProposeSkip; rejected: Record<string, number> };

const WANT_POOL: readonly number[] = ITEM_LIST
  .filter((i) => i.id >= WANT_ID_MIN && i.id <= WANT_ID_MAX && isPricedItem(i.id))
  .map((i) => i.id)
  .sort((a, b) => a - b);

/** mulberry32:32 位种子 → [0, 1) 的确定性随机流。 */
function rngOf(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 从非空数组里按随机流取一个;调用方保证数组非空。 */
function pick<T>(items: readonly T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function skip(skipped: ProposeSkip, rejected: Record<string, number> = {}): ProposeOutcome {
  return { posted: false, skipped, rejected };
}

/**
 * 发布者手里的物品分池:可作报酬的(超出自留量、有价,按 id 升序)与可作目标的。
 * 只读存储。随机提案(`buildProposal`)与新手保底的枚举(`newbieCandidates`)共用,两条路的候选空间因此一致。
 */
function poolsOf(store: LivingWorldStore, issuer: NpcRow): { rewardPool: [number, number][]; wantPool: number[] } {
  const held = new Map<number, number>();
  for (const st of store.npcItems(issuer.npcId)) held.set(st.itemId, (held.get(st.itemId) ?? 0) + st.count);
  const rewardPool = [...held.entries()]
    .filter(([id, n]) => n > KEEP_PER_ITEM && isPricedItem(id))
    .sort((a, b) => a[0] - b[0]);
  /* 目标物品自己手里已有足够多的话,就不必悬赏去要。 */
  const wantPool = WANT_POOL.filter((id) => (held.get(id) ?? 0) < KEEP_PER_ITEM);
  return { rewardPool, wantPool };
}

/** 目标件数配到「难度 ≥ 报酬估值」,再多要 `extra`(0..`WANT_EXTRA_MAX`)件让单子有些变化。 */
function wantCountFor(rewardId: number, rewardCount: number, wantId: number, extra: number): number {
  return Math.ceil((itemValue(rewardId) * rewardCount) / itemValue(wantId)) + extra;
}

/**
 * 把已选定的(发布者、报酬、目标)校验成一份提案;件数不合算、估值失败、越级返回 null。
 * 不碰随机流、只读存储:随机路径与保底枚举共用这一处,「越级自己筛」「报酬不超过难度」的约束在两条路上完全相同。
 */
function composeProposal(
  issuer: NpcRow, rewardId: number, rewardCount: number, wantId: number, wantCount: number, nowMs: number,
): QuestProposal | null {
  const rewardValue = itemValue(rewardId) * rewardCount;
  if (wantCount > WANT_COUNT_MAX) return null;
  const objectives: QuestObjective[] = [{ type: 'DELIVER_ITEM', itemId: wantId, count: wantCount }];
  const difficulty = estimateDifficulty(objectives);
  if (!difficulty.ok) return null;
  const minPlayerLevel = minPlayerLevelForDifficulty(difficulty.tier);
  /* 越级自己筛:发布者发不了的阶位、最低接取等级的玩家领不了的阶位,都不提。 */
  if (tierOfValue(itemValue(rewardId)) > Math.min(npcTierCap(issuer.level), playerTierCap(minPlayerLevel))) return null;
  if (rewardValue > Math.min(maxFairRewardValue(difficulty.difficultyValue), playerRewardCap(minPlayerLevel))) return null;
  const rewards: QuestRewards = {
    gold: 0, items: [{ itemId: rewardId, count: rewardCount }], xp: 0, affinity: 0, grants: [],
  };
  return {
    issuerNpcId: issuer.npcId, category: 'GATHER_DELIVER', objectives, rewards, minPlayerLevel,
    expiresAt: nowMs + BOUNTY_TTL_MS,
  };
}

/**
 * 随机提案:按随机流抽报酬、目标、件数,再交给 `composeProposal` 校验成单;配不出返回 null。
 * 只读存储,不写任何东西。随机流的消耗顺序(报酬 → 目标 → 报酬件数 → 多要的件数)是对外契约:
 * 同一个种子必须得到同一张单,改顺序会让既有的回放全部漂移。
 */
function buildProposal(store: LivingWorldStore, issuer: NpcRow, rng: () => number, nowMs: number): QuestProposal | null {
  const { rewardPool, wantPool } = poolsOf(store, issuer);
  if (rewardPool.length === 0 || wantPool.length === 0) return null;
  const [rewardId, rewardHeld] = pick(rewardPool, rng);
  const wantId = pick(wantPool, rng);
  /* 报酬件数:至少 1,至多不动自留量(rewardHeld - KEEP_PER_ITEM ≥ 1 由 rewardPool 的过滤保证)。 */
  const rewardCount = 1 + Math.floor(rng() * Math.min(rewardHeld - KEEP_PER_ITEM, REWARD_COUNT_MAX));
  const wantCount = wantCountFor(rewardId, rewardCount, wantId, Math.floor(rng() * (WANT_EXTRA_MAX + 1)));
  return composeProposal(issuer, rewardId, rewardCount, wantId, wantCount, nowMs);
}

/**
 * 新手保底的枚举路径:把发布者按随机流洗牌,取第一位「配得出新手单」的发布者,返回他全部的新手单候选。
 * 一位发布者都配不出才返回空数组 —— 这是保底唯一的失败口,而且只取决于居民库存,不取决于运气。
 * 候选一律走 `composeProposal`,所以自留量、越级、报酬 ≤ 难度的约束与随机路径逐项相同,没有放松。
 * 只读存储。
 */
function newbieCandidates(
  store: LivingWorldStore, issuers: readonly NpcRow[], rng: () => number, nowMs: number,
): QuestProposal[] {
  const order = [...issuers];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j] as NpcRow, order[i] as NpcRow];
  }
  for (const issuer of order) {
    const { rewardPool, wantPool } = poolsOf(store, issuer);
    const found: QuestProposal[] = [];
    for (const [rewardId, rewardHeld] of rewardPool) {
      for (const wantId of wantPool) {
        for (let rewardCount = 1; rewardCount <= Math.min(rewardHeld - KEEP_PER_ITEM, REWARD_COUNT_MAX); rewardCount += 1) {
          for (let extra = 0; extra <= WANT_EXTRA_MAX; extra += 1) {
            const proposal = composeProposal(
              issuer, rewardId, rewardCount, wantId, wantCountFor(rewardId, rewardCount, wantId, extra), nowMs,
            );
            if (proposal !== null && isNewbieLevel(proposal.minPlayerLevel)) found.push(proposal);
          }
        }
      }
    }
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * 尝试在 `roomId` 发布一张悬赏。成功返回新任务行;不发布时 `skipped` 说明原因:
 *  - `ROOM_FULL`:全房在册悬赏已达 `MAX_OPEN_PER_ROOM`;
 *  - `GAP`:距上一次发布不足 `MIN_POST_GAP_MS`;
 *  - `NO_ISSUER`:没有可发布的成年居民(每人同时只能有 1 张在册单);
 *  - `NO_CANDIDATE`:试了 `MAX_TRIES` 次都配不出提案(库存没有超过自留量的物品、越级等),存储分毫未动;
 *    新手保底生效时,这也包括「居民库存里一张新手单都配不出」(保底宁可不发也不发非新手单);
 *  - `ALL_REJECTED`:配出了提案但全被 `postQuest` 拒绝(`rejected` 按拒绝原因计数)。
 *
 * 新手保底(硬保证,不是概率改善):这次发布若会占掉最后一个空位(在册单数 = `MAX_OPEN_PER_ROOM - 1`),
 * 而板上又没有一张新手现在接得了的单(`isNewbieQuest`),就只发新手单。于是板上凑满 `MAX_OPEN_PER_ROOM` 张时,
 * 其中至少有一张是新手单 —— 除非居民库存连一张新手单都配不出(此时 `NO_CANDIDATE`,板上不会被塞满高阶单)。
 * 其余情况(空位多于一个,或板上已有新手单)的提案、随机流消耗与保底引入之前逐位一致。
 */
export function proposeOne(store: LivingWorldStore, roomId: string, seed: number, nowMs: number): ProposeOutcome {
  /* 取数不读全部历史(`quests` 只增不减,全读随历史线性变慢,而泵每 120 秒在世界 tick 里同步调一次):
     在册行按三个在册状态各读一次(与 `expireDue` 同形),只有它们参与「占用 / 满员 / 新手保底」;
     「历史动态任务数」与「最近一次发布时间」要数终态行,由存储层聚合给出,口径与旧的全读现算逐位相同(650 / 654 钉着)。 */
  const open = OPEN_STATUSES.flatMap((status) => store.listQuests(roomId, status))
    .filter((q) => q.sourceType === 'NPC_DYNAMIC');
  if (open.length >= MAX_OPEN_PER_ROOM) return skip('ROOM_FULL');
  const stats = store.dynamicQuestStats(roomId, questIdPrefix(roomId));
  const lastPostMs = stats.dynamicLastExpiresAt === null
    ? Number.NEGATIVE_INFINITY
    : stats.dynamicLastExpiresAt - BOUNTY_TTL_MS;
  if (nowMs - lastPostMs < MIN_POST_GAP_MS) return skip('GAP');
  /* 每人同时最多 1 张在册单:手里已有在册单的人不再入选。 */
  const busy = new Set(open.map((q) => q.issuerNpcId));
  const issuers = store.listNpcs(roomId, 'ADULT')
    .filter((r) => !busy.has(r.npcId))
    .sort((a, b) => (a.npcId < b.npcId ? -1 : 1));
  if (issuers.length === 0) return skip('NO_ISSUER');
  const needNewbie = open.length === MAX_OPEN_PER_ROOM - 1 && !open.some((q) => isNewbieQuest(q, nowMs));
  const rng = rngOf((seed ^ Math.imul(stats.dynamicCount + 1, 0x9e3779b1) ^ Math.floor(nowMs / MIN_POST_GAP_MS)) >>> 0);
  const rejected: Record<string, number> = {};
  for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
    const issuer = pick(issuers, rng);
    const proposal = buildProposal(store, issuer, rng, nowMs);
    if (proposal === null) continue;
    /* 保底生效时,随机抽到的非新手单在交给 `postQuest` 之前就丢掉,存储不受影响。 */
    if (needNewbie && !isNewbieLevel(proposal.minPlayerLevel)) continue;
    const res = postQuest(store, proposal, nowMs);
    if (res.ok) return { posted: true, quest: res.quest };
    rejected[res.reason] = (rejected[res.reason] ?? 0) + 1;
  }
  if (needNewbie) {
    /* 随机路径没抽中新手单:改走枚举,只要库存里配得出一张就一定发得出。 */
    const pool = newbieCandidates(store, issuers, rng, nowMs);
    for (let attempt = 0; attempt < MAX_TRIES && pool.length > 0; attempt += 1) {
      const [proposal] = pool.splice(Math.floor(rng() * pool.length), 1);
      const res = postQuest(store, proposal as QuestProposal, nowMs);
      if (res.ok) return { posted: true, quest: res.quest };
      rejected[res.reason] = (rejected[res.reason] ?? 0) + 1;
    }
  }
  return skip(Object.keys(rejected).length > 0 ? 'ALL_REJECTED' : 'NO_CANDIDATE', rejected);
}

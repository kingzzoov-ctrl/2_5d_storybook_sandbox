/**
 * 物品估值、任务难度估值与双向阶位封顶(活态世界 Q 车道 · 阶段一)。
 *
 * 为什么存在:设计文档 §4.2 的核心防崩坏机制 —— 报酬必须锚定任务本身的劳动价值(而不是发布者的
 * 等级),并被「NPC 发奖能力」与「玩家等级」两侧同时封顶;否则 90 级的大号 NPC 能用
 * 「拔 5 棵草换传奇法杖」把 1 级新手带飞。全部是纯函数:没有时间、没有随机、不碰存储;
 * 价值的唯一来源是 `shared/constants/items.ts` 的 `value`,禁止 LLM 或手感定价。
 *
 * 第一波的取舍(都落成了拒绝枚举,而不是静默放行):
 *  - 金币 / 经验 / 技能配方凭证:游戏里没有钱包,玩家端口(`PlayerInventoryPort`)也没有发经验、
 *    教技能的入口,收下它们只会开出「空头支票」,所以一律拒绝(见 `RewardReject`)。
 *  - 词条装备 / 炼金造物的词条加成与最低穿戴等级 `reqLevel`:物品表 `ItemDef` 没有这两个字段
 *    (实测:`reqLevel` / `requiredLevel` / `minLevel` 在 shared 与 server/src 里 0 处命中;
 *    词条只出现在炼金产物的运行时结构 `shared/types/alchemy.ts`、`server/src/alchemy/attributes.ts`),
 *    第一波只按基础 `value` 估值,词条加成与 `reqLevel` 留给第二波。
 *  - `value = 0` 的物品(图纸、剧情道具等,实测 10 件)没有标价,既不能当目标也不能当报酬:
 *    否则「报酬估值 0」会让一切等价与封顶校验形同虚设。
 *
 * 所有数值比较都写成 `!(a <= b)` 的形状:任一侧是 NaN 时判定为「不合规」(失败即关闭),
 * 而不是因为 `NaN > x` 恒假而悄悄放行。
 */

import { ROOM_RECIPES } from '../../../shared/constants/bosses.ts';
import { ITEM_BY_ID, itemValue } from '../../../shared/constants/items.ts';
import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { MobBehavior } from '../../../shared/types/entities.ts';
import { REGIONS } from '../../../shared/world/design.ts';
import type { ItemStack, ItemTier, QuestObjective, QuestRewards } from '../npc/livingworld_types.ts';

/* ═════════════════════ 1. 品阶与物品估值 ═════════════════════ */

/**
 * 各品阶的价值下界(T1 从 0 起;边界值本身属于更高一档)。
 *
 * 测量依据(探针 `/tmp/lane_quest_probe/probe_items.ts`、`probe_room.ts`,`tsx` 直接读 items.ts):
 *  - 329 件物品 value:最小 0、p25=40、p50=95、p75=170、p90=300、p95=450、最大 720;
 *    其中 10 件 value=0(图纸 / 剧情道具,没有标价)。
 *  - 阈值 60 / 150 / 300 / 500 取在分布的空档上沿:边界之下最近的物品分别是 58 / 145 / 290 / 480
 *    (距边界 2 / 5 / 10 / 20),边界上的物品(60×10、150×10、300×4、500×2 件)整体划入高一档,
 *    所以不存在「差 1 点价值就跨一整档」的近邻。
 *  - 各档件数(不含 value=0):T1 103 / T2 110 / T3 70 / T4 24 / T5 12;中位数 30 / 100 / 190 / 380 / 540。
 *    T5 只占 3.6%,符合「传奇」应有的稀缺。
 * 改这四个数之前先重跑探针;`tests/WS-FND-206` 钉住「每档非空、T5 最稀有、边界两侧各落一档」。
 */
export const TIER_MIN_VALUE: Readonly<Record<ItemTier, number>> = { 1: 0, 2: 60, 3: 150, 4: 300, 5: 500 };

/** 价值点 → 品阶。物品估值与任务难度共用同一把尺,难度才能直接和报酬品阶比较。 */
export function tierOfValue(valuePoints: number): ItemTier {
  if (valuePoints >= TIER_MIN_VALUE[5]) return 5;
  if (valuePoints >= TIER_MIN_VALUE[4]) return 4;
  if (valuePoints >= TIER_MIN_VALUE[3]) return 3;
  if (valuePoints >= TIER_MIN_VALUE[2]) return 2;
  return 1;
}

export interface ItemValuation {
  valuePoints: number;
  tier: ItemTier;
}

/** 单件物品的价值点与品阶。未知物品与 value=0 的物品都得到 0 点 / T1,是否可用另见 `isPricedItem`。 */
export function evaluateItemValue(itemId: number): ItemValuation {
  const valuePoints = itemValue(itemId);
  return { valuePoints, tier: tierOfValue(valuePoints) };
}

/** 物品表里有这件,并且标了价(value > 0):只有这样的物品才能当任务目标或报酬。 */
export function isPricedItem(itemId: number): boolean {
  return ITEM_BY_ID.has(itemId) && itemValue(itemId) > 0;
}

/** 物品不能估值的原因;可估值返回 null。 */
function itemPriceProblem(itemId: number): 'UNKNOWN_ITEM' | 'UNPRICED_ITEM' | null {
  if (!ITEM_BY_ID.has(itemId)) return 'UNKNOWN_ITEM';
  return itemValue(itemId) > 0 ? null : 'UNPRICED_ITEM';
}

/**
 * 合并同 itemId 的叠并按 itemId 升序;任何一叠不是「整数 itemId + 正安全整数件数」⇒ null。
 * 同一件物品拆成两叠写,不能绕过「库存够不够」的逐叠比较,所以校验与托管都先走这里。
 */
export function normalizeStacks(items: readonly ItemStack[]): ItemStack[] | null {
  const merged = new Map<number, number>();
  for (const s of items) {
    if (!Number.isInteger(s.itemId) || !Number.isSafeInteger(s.count) || s.count <= 0) return null;
    const next = (merged.get(s.itemId) ?? 0) + s.count;
    if (!Number.isSafeInteger(next)) return null;
    merged.set(s.itemId, next);
  }
  return [...merged.entries()].sort((a, b) => a[0] - b[0]).map(([itemId, count]) => ({ itemId, count }));
}

/* ═════════════════════ 2. 任务难度估值 ═════════════════════ */

/** 估值被拒的原因(结构化枚举,文案由内容层出)。 */
export const ValuationReject = {
  EMPTY_OBJECTIVES: 'EMPTY_OBJECTIVES',
  BAD_COUNT: 'BAD_COUNT',
  UNKNOWN_ITEM: 'UNKNOWN_ITEM',
  UNPRICED_ITEM: 'UNPRICED_ITEM',
  NOT_CRAFTABLE: 'NOT_CRAFTABLE',
  UNKNOWN_MOB: 'UNKNOWN_MOB',
  UNKILLABLE_MOB: 'UNKILLABLE_MOB',
  UNKNOWN_REGION: 'UNKNOWN_REGION',
  UNKNOWN_ROOM_KIND: 'UNKNOWN_ROOM_KIND',
  VALUE_OVERFLOW: 'VALUE_OVERFLOW',
} as const;
export type ValuationReject = (typeof ValuationReject)[keyof typeof ValuationReject];

/**
 * 击杀一只怪的劳动价值 = 怪物等级 × 本常量。
 *
 * 测量依据(探针 `probe_kill.ts`):23 种可击杀怪(排除 `PASSIVE_UNKILLABLE` 的 mob_capybara)
 * 的 Σ掉落价值 ÷ Σ等级 = 18.0(单怪中位 16.9、均值 21.0)。即游戏自己的怪物表里「每一级怪」
 * 平均产出 18 点价值;击杀的劳动价值取这个产出率,让「杀怪」与「采集交付」落在同一把价值尺上。
 * 怪物字段实测:`level` 1..25、`hp` 50..1800、`exp` 0..700。选 `level` 而不选 `hp`:
 * 设计文档 §4.2 写的就是「讨伐怪物等级」,等级也是离散单调量,不受个别怪血量设定的影响。
 */
export const KILL_VALUE_PER_MOB_LEVEL = 18;

/**
 * 到达一个区域的劳动价值。
 *
 * 测量依据(探针 `probe_items.ts`):全部 329 件物品 value 的 25 分位 = 40 —— 到达区域按「跑腿采一件
 * 偏便宜的物品」计。刻意压低:`REACH_REGION` 只有 `regionId`,没有路程与危险度输入,给高价会让它
 * 成为最便宜的高阶报酬来源;有危险度的远征由第二波的 EXPLORE 目标承担。
 * 合法 `regionId` = `shared/world/design.ts` 的 `REGIONS`(与 `quests/mainline.ts` 同口径)。
 */
export const REACH_REGION_VALUE = 40;

const REGION_IDS: ReadonlySet<string> = new Set(REGIONS.map((r) => r.id));

/**
 * 修建一种房间的劳动价值 = 该房间配方 `required` 必需件的 value 之和。
 *
 * 测量依据(探针 `probe_room.ts`,读 `shared/constants/bosses.ts#ROOM_RECIPES`):9 种房间必需件合计
 * AUTO_GREENHOUSE 62 / SAKURA_ONSEN 140 / ECO_RANCH 160 / CLOUD_DEPOT 170 / COZY_BEDROOM 180 /
 * ART_GALLERY 270 / COZY_CANTEEN 300 / FORGE_MASTER 390 / ALCHEMY_LAB 820 —— 复杂的魔能工坊自然进入 T5,
 * 与设计文档 §4.2「修建复杂魔能工坊才具备高 difficultyValue」一致。围墙、地板、屋顶不计入:
 * 房间识别没有给出「最少几段墙」的单一事实源,宁可低估难度(报酬跟着变小)也不凭印象加数。
 */
const ROOM_BUILD_VALUE: ReadonlyMap<string, number> = (() => {
  const m = new Map<string, number>();
  for (const r of ROOM_RECIPES) {
    let v = 0;
    for (const id of r.required) v += itemValue(id);
    m.set(r.key, v);
  }
  return m;
})();

/** 单个目标的劳动价值;不能估值则返回拒绝原因。 */
function valueOfObjective(o: QuestObjective): number | ValuationReject {
  switch (o.type) {
    case 'DELIVER_ITEM':
    case 'CRAFT_ITEM': {
      if (!Number.isSafeInteger(o.count) || o.count <= 0) return ValuationReject.BAD_COUNT;
      const problem = itemPriceProblem(o.itemId);
      if (problem !== null) return problem;
      /*
       * 合成品按成品价值计、不另加手工费:267 件有配方且双边有价的物品,「成品价值 ÷ 原料价值」
       * 中位 0.90(p25 0.66、p75 1.13,探针 `probe_ratio.ts`)—— 合成基本保值。
       * 没有配方的物品永远合不出来,这种 CRAFT 目标是做不完的单,锁住报酬直到过期,所以直接拒绝。
       */
      if (o.type === 'CRAFT_ITEM' && ITEM_BY_ID.get(o.itemId)?.recipe === undefined) {
        return ValuationReject.NOT_CRAFTABLE;
      }
      return itemValue(o.itemId) * o.count;
    }
    case 'KILL_MOB': {
      if (!Number.isSafeInteger(o.count) || o.count <= 0) return ValuationReject.BAD_COUNT;
      const mob = MOB_BY_ID.get(o.mobId);
      if (mob === undefined) return ValuationReject.UNKNOWN_MOB;
      if (mob.behavior === MobBehavior.PASSIVE_UNKILLABLE) return ValuationReject.UNKILLABLE_MOB;
      return mob.level * KILL_VALUE_PER_MOB_LEVEL * o.count;
    }
    case 'REACH_REGION':
      return REGION_IDS.has(o.regionId) ? REACH_REGION_VALUE : ValuationReject.UNKNOWN_REGION;
    case 'BUILD_ROOM':
      return ROOM_BUILD_VALUE.get(o.roomKind) ?? ValuationReject.UNKNOWN_ROOM_KIND;
  }
}

export type DifficultyResult =
  | { ok: true; difficultyValue: number; tier: ItemTier }
  | { ok: false; reason: ValuationReject; /** 出问题的目标下标;空列表为 -1。 */ index: number };

/** 任务难度 = 各目标劳动价值之和;品阶用与物品相同的阈值。 */
export function estimateDifficulty(objectives: readonly QuestObjective[]): DifficultyResult {
  if (objectives.length === 0) return { ok: false, reason: ValuationReject.EMPTY_OBJECTIVES, index: -1 };
  let total = 0;
  for (let index = 0; index < objectives.length; index++) {
    const v = valueOfObjective(objectives[index]);
    if (typeof v === 'string') return { ok: false, reason: v, index };
    total += v;
    if (!Number.isSafeInteger(total)) return { ok: false, reason: ValuationReject.VALUE_OVERFLOW, index };
  }
  return { ok: true, difficultyValue: total, tier: tierOfValue(total) };
}

/* ═════════════════════ 3. 双向阶位封顶 ═════════════════════ */

/** 玩家等级段(设计文档 §4.2 的表,逐列落成常量)。玩家等级上限 `MAX_LEVEL = 30`(shared/types/entities.ts)。 */
export interface PlayerLevelBand {
  /** 本段起始等级(含);段尾是下一段起始 − 1,最后一段到 `MAX_LEVEL`。 */
  fromLevel: number;
  /** 「允许接取的任务难度」列的上沿。 */
  maxAcceptDifficultyTier: ItemTier;
  /** 「允许领取的最高报酬品阶」列的上沿(表里写 T1–T2 的取上沿 T2)。 */
  maxRewardTier: ItemTier;
  /** 「单次动态任务报酬价值上限」列:见 `PLAYER_LEVEL_BANDS` 的依据。 */
  rewardValueCap: number;
}

/**
 * 玩家等级段表:Lv.1–5 / 6–12 / 13–22 / 23–30。
 *
 * `rewardValueCap` 设计文档只写了「cap(playerLv)」没给数。取法(测量依据:探针 `probe_room.ts`,
 * 各品阶最贵的一件物品 value:T2 145、T3 290、T4 480、T5 720):
 *   cap = 本段最高报酬品阶里最贵的那一件的 value。
 * 这样本段允许的最高品阶里任何一件都送得出去,但一次送不出两件 —— 报酬预算是「一件压轴 + 零头」,
 * 不是「一把梭哈」。`tests/WS-FND-206` 会对 `ITEM_LIST` 重算并钉住「cap ≥ 该品阶最贵一件」,
 * 物品表改了价就红,提醒回来重估。
 */
export const PLAYER_LEVEL_BANDS: readonly PlayerLevelBand[] = [
  { fromLevel: 1, maxAcceptDifficultyTier: 1, maxRewardTier: 2, rewardValueCap: 145 },
  { fromLevel: 6, maxAcceptDifficultyTier: 2, maxRewardTier: 3, rewardValueCap: 290 },
  { fromLevel: 13, maxAcceptDifficultyTier: 4, maxRewardTier: 4, rewardValueCap: 480 },
  { fromLevel: 23, maxAcceptDifficultyTier: 5, maxRewardTier: 5, rewardValueCap: 720 },
];

/**
 * NPC 发奖能力阶位表(设计文档没给,自拟):发布者等级 → 它能拿出的最高报酬品阶。
 *
 * 依据设计文档 §3.2 的成长阶段与 §4.2.1 的示例(基础剑技 T1、大师附魔 T4、传奇奥术 T5、
 * 「Lv.3 学徒铁匠只能拿 T1–T2」):
 *   Lv.1–5 学徒 → T2;Lv.6–30 常规冒险者 → T3;Lv.31–60 大师阶 → T4;Lv.61+ 传奇 / 隐世阶 → T5。
 * 后果要让主代理知道:初始名册里没有 Lv.31+ / Lv.61+ 的 NPC,玩家就永远拿不到 T4 / T5 报酬。
 * 无上限 —— NPC 等级不受玩家 30 级帽约束(设计文档 §1 公理 1)。
 */
export const NPC_TIER_BANDS: readonly { fromLevel: number; maxRewardTier: ItemTier }[] = [
  { fromLevel: 1, maxRewardTier: 2 },
  { fromLevel: 6, maxRewardTier: 3 },
  { fromLevel: 31, maxRewardTier: 4 },
  { fromLevel: 61, maxRewardTier: 5 },
];

/** 等级归一:非有限数 / 小于 1 一律当 Lv.1(最严的一档),小数向下取整。 */
function normLevel(level: number): number {
  return Number.isFinite(level) ? Math.max(1, Math.trunc(level)) : 1;
}

function playerBandOf(level: number): PlayerLevelBand {
  const lv = normLevel(level);
  let hit = PLAYER_LEVEL_BANDS[0];
  for (const b of PLAYER_LEVEL_BANDS) if (lv >= b.fromLevel) hit = b;
  return hit;
}

/** 该玩家等级最高能领取的报酬品阶。 */
export function playerTierCap(playerLevel: number): ItemTier {
  return playerBandOf(playerLevel).maxRewardTier;
}

/** 该玩家等级单次动态任务能领取的报酬价值上限。 */
export function playerRewardCap(playerLevel: number): number {
  return playerBandOf(playerLevel).rewardValueCap;
}

/** 该发布者等级能拿出的最高报酬品阶。 */
export function npcTierCap(issuerLevel: number): ItemTier {
  const lv = normLevel(issuerLevel);
  let hit = NPC_TIER_BANDS[0];
  for (const b of NPC_TIER_BANDS) if (lv >= b.fromLevel) hit = b;
  return hit.maxRewardTier;
}

/** 某难度品阶的任务,`minPlayerLevel` 至少是多少(防 1 级新手越级接取高阶悬赏)。 */
export function minPlayerLevelForDifficulty(tier: ItemTier): number {
  const band = PLAYER_LEVEL_BANDS.find((b) => b.maxAcceptDifficultyTier >= tier)
    ?? PLAYER_LEVEL_BANDS[PLAYER_LEVEL_BANDS.length - 1];
  return band.fromLevel;
}

/* ═════════════════════ 4. 公平报酬与议价三重硬校验 ═════════════════════ */

/** 紧急度乘数区间(设计文档 §4.2.2)。 */
export const URGENCY_MUL_RANGE = { min: 1.0, max: 1.25 } as const;
/** 好感度乘数区间(设计文档 §4.2.2)。 */
export const AFFINITY_MUL_RANGE = { min: 1.0, max: 1.2 } as const;
/** 议价的绝对上限:报酬估值 ≤ 难度 × 1.5(= 两个乘数同时取满 1.25 × 1.2)。 */
export const REWARD_EQUIVALENCE_MUL = 1.5;

function clampMul(v: number, range: { min: number; max: number }): number {
  return Number.isFinite(v) ? Math.min(range.max, Math.max(range.min, v)) : range.min;
}

/**
 * 公平报酬上限 = 难度 × 紧急度乘数 × 好感度乘数(乘数夹进各自区间)。
 * 乘数先化成整数千分位再相乘:浮点的 1.2 × 1.25 之类不会在边界上多出或少掉 1 点。
 */
export function maxFairRewardValue(difficultyValue: number, urgencyMul = 1, affinityMul = 1): number {
  const u = Math.round(clampMul(urgencyMul, URGENCY_MUL_RANGE) * 1000);
  const a = Math.round(clampMul(affinityMul, AFFINITY_MUL_RANGE) * 1000);
  return Math.floor((difficultyValue * u * a) / 1e6);
}

/** 等价校验的天花板:难度 × 1.5 向下取整(价值点是整数,取整后「≤」与实数比较等价)。 */
export function rewardEquivalenceCeiling(difficultyValue: number): number {
  return Math.floor(difficultyValue * REWARD_EQUIVALENCE_MUL);
}

/** 报酬被拒的原因(结构化枚举)。 */
export const RewardReject = {
  GOLD_NOT_SUPPORTED: 'GOLD_NOT_SUPPORTED',
  XP_NOT_SUPPORTED: 'XP_NOT_SUPPORTED',
  GRANTS_NOT_SUPPORTED: 'GRANTS_NOT_SUPPORTED',
  BAD_AFFINITY: 'BAD_AFFINITY',
  BAD_STACK: 'BAD_STACK',
  UNKNOWN_ITEM: 'UNKNOWN_ITEM',
  UNPRICED_ITEM: 'UNPRICED_ITEM',
  EMPTY_REWARD: 'EMPTY_REWARD',
  /** 所有权:报酬里有 NPC 库存没有(或不够)的物品。 */
  NOT_OWNED: 'NOT_OWNED',
  /** 等价:报酬估值超过 难度 × 1.5。 */
  EXCEEDS_EQUIVALENCE: 'EXCEEDS_EQUIVALENCE',
  /** 阶位:最高品阶超过发布者的发奖能力。 */
  TIER_EXCEEDS_NPC_CAP: 'TIER_EXCEEDS_NPC_CAP',
  /** 阶位:最高品阶超过玩家等级允许领取的品阶。 */
  TIER_EXCEEDS_PLAYER_CAP: 'TIER_EXCEEDS_PLAYER_CAP',
  /** 阶位:报酬估值超过玩家等级的单次报酬上限。 */
  VALUE_EXCEEDS_PLAYER_CAP: 'VALUE_EXCEEDS_PLAYER_CAP',
} as const;
export type RewardReject = (typeof RewardReject)[keyof typeof RewardReject];

export interface RewardContext {
  /** 任务难度(`estimateDifficulty` 的产出)。 */
  difficultyValue: number;
  /** 发布者此刻的真实等级。 */
  issuerLevel: number;
  /**
   * 公告板发布时传 `minPlayerLevel`:它是能接这张单的最低等级,各张表对等级单调,
   * 最低等级合规则更高等级必合规;定向委派 / 接取时传真实玩家等级。
   */
  playerLevel: number;
  /** 发布者此刻真实持有的库存(调用方取 `store.npcItems`)。 */
  npcStock: readonly ItemStack[];
}

export type RewardCheck =
  /** `stacks` 是合并同 id、按 itemId 升序的规范化叠:托管与扣库存直接用它,不必二次归一。 */
  | { ok: true; rewardValue: number; maxTier: ItemTier; stacks: ItemStack[] }
  | { ok: false; reason: RewardReject; /** 与具体物品有关的拒绝带上它,便于 NPC 说「我没有那个」。 */ itemId?: number };

/**
 * 议价三重硬校验(设计文档 §4.3.3),缺一不可;先过「第一波不支持的通道」与结构检查。
 * 顺序固定,所以同一份输入永远得到同一个拒绝原因:
 * 金币 → 经验 → 技能凭证 → 好感度 → 叠结构 → 物品标价 → 空报酬 → 所有权 → 等价 → NPC 阶位 → 玩家阶位 → 玩家报酬上限。
 */
export function validateReward(rewards: QuestRewards, ctx: RewardContext): RewardCheck {
  if (rewards.gold !== 0) return { ok: false, reason: RewardReject.GOLD_NOT_SUPPORTED };
  if (rewards.xp !== 0) return { ok: false, reason: RewardReject.XP_NOT_SUPPORTED };
  if (rewards.grants.length > 0) return { ok: false, reason: RewardReject.GRANTS_NOT_SUPPORTED };
  if (!Number.isInteger(rewards.affinity) || rewards.affinity < 0) {
    return { ok: false, reason: RewardReject.BAD_AFFINITY };
  }

  const stacks = normalizeStacks(rewards.items);
  if (stacks === null) return { ok: false, reason: RewardReject.BAD_STACK };

  let rewardValue = 0;
  let maxTier: ItemTier = 1;
  for (const s of stacks) {
    const problem = itemPriceProblem(s.itemId);
    if (problem !== null) return { ok: false, reason: problem, itemId: s.itemId };
    rewardValue += itemValue(s.itemId) * s.count;
    const tier = tierOfValue(itemValue(s.itemId));
    if (tier > maxTier) maxTier = tier;
  }
  if (stacks.length === 0 && rewards.affinity === 0) return { ok: false, reason: RewardReject.EMPTY_REWARD };

  /* 1. 所有权:先把库存按 itemId 汇总,再逐叠比较(库存行本身不保证已合并)。 */
  const stock = new Map<number, number>();
  for (const s of ctx.npcStock) stock.set(s.itemId, (stock.get(s.itemId) ?? 0) + s.count);
  for (const s of stacks) {
    if (!((stock.get(s.itemId) ?? 0) >= s.count)) {
      return { ok: false, reason: RewardReject.NOT_OWNED, itemId: s.itemId };
    }
  }

  /* 2. 等价:报酬锚定任务本身的劳动价值,与发布者等级无关。 */
  if (!(rewardValue <= rewardEquivalenceCeiling(ctx.difficultyValue))) {
    return { ok: false, reason: RewardReject.EXCEEDS_EQUIVALENCE };
  }

  /* 3. 双向阶位:max 品阶 ≤ min(NPC 能力, 玩家资格),且总价值 ≤ 玩家单次报酬上限。 */
  if (!(maxTier <= npcTierCap(ctx.issuerLevel))) return { ok: false, reason: RewardReject.TIER_EXCEEDS_NPC_CAP };
  if (!(maxTier <= playerTierCap(ctx.playerLevel))) return { ok: false, reason: RewardReject.TIER_EXCEEDS_PLAYER_CAP };
  if (!(rewardValue <= playerRewardCap(ctx.playerLevel))) {
    return { ok: false, reason: RewardReject.VALUE_EXCEEDS_PLAYER_CAP };
  }

  return { ok: true, rewardValue, maxTier, stacks };
}

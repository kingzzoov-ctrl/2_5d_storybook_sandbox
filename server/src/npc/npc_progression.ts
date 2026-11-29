/**
 * NPC 无上限成长内核(纯函数、零状态):经验曲线、升级结算、属性曲线、阶位称号、跨职业兼修。
 *
 * 设计依据 `sword_magic_living_world_plan.md` §3.2:NPC 不套用玩家 Lv.30 天花板 ——
 * 1–30 级复用玩家曲线(`shared/types/entities.ts` 的 `expToNext`、`combat/progression.ts` 的
 * `cumulativeExp`,不复制数字),30 级以后进入开放成长段:大师阶 31–60、传奇阶 61+,
 * 属性成长转为递减曲线("防止数值溢出")。一次大额经验可连升多级,升级前后总经验守恒;
 * 突破 30 / 60 级时产出事件,供未来慢脑触发(§3.1 触发事件白名单第 3 条)。
 *
 * 数值口径:
 *  - 经验一律是非负**安全整数**;会让总经验越过 `Number.MAX_SAFE_INTEGER` 的输入抛 `RangeError`,
 *    宁可拒绝也不静默丢精度 ⇒ 「不丢经验、不多发经验」在整个可表示范围内成立。
 *  - 等级一律是 ≥ 1 的安全整数;非法等级抛 `RangeError`(调用方的等级多半来自库里读出的行,
 *    坏数据要在边界上炸出来,而不是一路传播成 NaN)。
 *  - 内核里没有 `Date.now()` / `Math.random()`:同输入必得同输出。
 */

import { MAX_LEVEL, TALENT_LEVELS, expToNext, statsAtLevel } from '../../../shared/types/entities.ts';
import { cumulativeExp } from '../combat/progression.ts';
import type { NpcClassId } from './livingworld_types.ts';

type NpcClasses = Partial<Record<NpcClassId, number>>;

/* ═════════════════════ 阶位与常量 ═════════════════════ */

/**
 * NPC 软帽 = 玩家天花板(冻结层 `MAX_LEVEL`):NPC 到此转入开放成长段,而不是被截断。
 * 取自冻结层而不是另写一个 30,冻结层若改了天花板,NPC 的分段跟着走。
 */
export const NPC_SOFT_CAP_LEVEL = MAX_LEVEL;

/** 大师阶封顶(设计文档 §3.2:Lv.31–60);61 级起是传奇 / 隐世阶。 */
export const NPC_MASTER_CAP_LEVEL = 60;

export type NpcMasteryTier = 'NORMAL' | 'MASTER' | 'LEGEND';

/** 六个职业 id,**按字典序**排列:所有「平手取字典序」的遍历都从这里走,不依赖对象键序。 */
export const NPC_CLASS_IDS: readonly NpcClassId[] = [
  'ALCHEMIST', 'BLACKSMITH', 'MAGE', 'RANGER', 'SCHOLAR', 'SWORDSMAN',
];

/**
 * 次职业门槛(职业经验点)= 玩家曲线走到首个天赋解锁等级(Lv.5)的累计经验。
 * 依据:玩家在这一级拿到第一项被动天赋,算「入了门」;低于它的零星采集不算兼修,
 * 否则每个常年随手采草药的 NPC 都会挂满六个次职业。
 */
export const NPC_SECONDARY_CLASS_XP = cumulativeExp(TALENT_LEVELS[0]!);

/** 突破大境界的事件:`REACHED_30` = 进阶大师,`REACHED_60` = 大师阶圆满、踏入传奇门槛。 */
export interface NpcXpEvent {
  type: 'REACHED_30' | 'REACHED_60';
  level: number;
}

/** 表驱动:新增境界只加一行,不改结算流程。按等级升序,保证一口气跨多道门槛时事件有序。 */
const REALM_MILESTONES: readonly NpcXpEvent[] = [
  { type: 'REACHED_30', level: NPC_SOFT_CAP_LEVEL },
  { type: 'REACHED_60', level: NPC_MASTER_CAP_LEVEL },
];

/** 传奇称号表(设计文档 §3.2 的两个示例 + 其余四个职业的谱系终点);由**主职业**决定。 */
const LEGEND_TITLES: Readonly<Record<NpcClassId, string>> = {
  ALCHEMIST: '贤者·点石成金',
  BLACKSMITH: '神匠·秘银重铸',
  MAGE: '大魔导师·星陨',
  RANGER: '荒野行者·踏雪无痕',
  SCHOLAR: '大编纂者·万卷归一',
  SWORDSMAN: '传奇剑圣·断岳',
};

function assertLevel(level: number): void {
  if (!Number.isSafeInteger(level) || level < 1) {
    throw new RangeError(`NPC 等级必须是 ≥ 1 的安全整数,实得 ${level}`);
  }
}

function assertCount(name: string, v: number): void {
  if (!Number.isSafeInteger(v) || v < 0) {
    throw new RangeError(`${name} 必须是 ≥ 0 的安全整数,实得 ${v}`);
  }
}

export function masteryTier(level: number): NpcMasteryTier {
  assertLevel(level);
  if (level <= NPC_SOFT_CAP_LEVEL) return 'NORMAL';
  return level <= NPC_MASTER_CAP_LEVEL ? 'MASTER' : 'LEGEND';
}

/* ═════════════════════ 经验曲线 ═════════════════════ */

const NEED_AT_SOFT_CAP = expToNext(NPC_SOFT_CAP_LEVEL);
const CUM_AT_SOFT_CAP = cumulativeExp(NPC_SOFT_CAP_LEVEL);
/**
 * 开放段每级比上一级多要的经验 = 玩家曲线在软帽处的一阶差分(29→30 级的增量)。
 *
 * 为什么 30 级以后取「线性外推」而不继续二次方:二次方的累计经验约 50·L³/3,L ≈ 8 万就越过
 * 安全整数,升级结算会静默丢精度,违背「不丢经验、不多发」;线性外推的累计经验是 L² 量级,
 * 约 240 万级之前都是精确整数,且仍然开放(无上限)、单调不减。
 */
const OPEN_STEP = expToNext(NPC_SOFT_CAP_LEVEL) - expToNext(NPC_SOFT_CAP_LEVEL - 1);

/** 本级升下一级所需经验:1–30 级就是玩家曲线;30 级以后每级多 `OPEN_STEP`。 */
export function xpToNextLevel(level: number): number {
  assertLevel(level);
  if (level <= NPC_SOFT_CAP_LEVEL) return expToNext(level);
  return NEED_AT_SOFT_CAP + OPEN_STEP * (level - NPC_SOFT_CAP_LEVEL);
}

/**
 * Lv.1 → `level` 的累计经验(不含级内进度)。30 级以后用等差数列求和的闭式,O(1)。
 * 超过安全整数的结果只保证有限、单调(`applyNpcXp` 在那之前就会拒绝)。
 */
export function npcCumulativeXp(level: number): number {
  assertLevel(level);
  if (level <= NPC_SOFT_CAP_LEVEL) return cumulativeExp(level);
  const n = level - NPC_SOFT_CAP_LEVEL;
  return CUM_AT_SOFT_CAP + NEED_AT_SOFT_CAP * n + OPEN_STEP * ((n * (n - 1)) / 2);
}

/** 总经验 = 之前各级累计 + 级内进度:守恒性质(升级前后不变)就是对它断言的。 */
export function npcTotalXp(level: number, xp: number): number {
  return npcCumulativeXp(level) + xp;
}

export interface NpcXpResult {
  level: number;
  /** 级内进度,恒有 `0 ≤ xp < xpToNextLevel(level)`。 */
  xp: number;
  events: NpcXpEvent[];
}

/**
 * 结算一笔经验。先换算成总经验再反查等级,所以连升多级是 O(log) 而不是逐级循环,
 * 且「余数 = 总量 − 新等级累计」天然守恒;输入里 `xp` 已 ≥ 本级所需(坏数据)也会被规整。
 */
export function applyNpcXp(level: number, xp: number, gain: number): NpcXpResult {
  assertLevel(level);
  assertCount('xp', xp);
  assertCount('gain', gain);
  const total = npcTotalXp(level, xp) + gain;
  if (!Number.isSafeInteger(total)) throw new RangeError(`NPC 总经验越过安全整数:${total}`);

  /* 先倍增找到上界,再二分:不变量 `cum(lo) ≤ total < cum(hi)`。 */
  let lo = level;
  let step = 1;
  let hi = lo + step;
  while (npcCumulativeXp(hi) <= total) {
    lo = hi;
    step *= 2;
    hi = lo + step;
  }
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (npcCumulativeXp(mid) <= total) lo = mid;
    else hi = mid;
  }

  const events: NpcXpEvent[] = [];
  for (const m of REALM_MILESTONES) {
    if (level < m.level && lo >= m.level) events.push({ type: m.type, level: m.level });
  }
  return { level: lo, xp: total - npcCumulativeXp(lo), events };
}

/* ═════════════════════ 属性曲线 ═════════════════════ */

export interface NpcStats {
  maxHp: number;
  attack: number;
  defense: number;
}

interface StatCurve {
  /** 1 级起点。 */
  base: number;
  /** 1–30 级每级线性增量。 */
  slope: number;
}

/**
 * 生命直接取玩家曲线(起点与斜率都从 `statsAtLevel` 推出,不复制 100 / 15);
 * 攻防的起点与斜率是内核自洽的相对数值,与世界伤害公式的标定留给第二波接线。
 * 攻防斜率取 8 / 6 而不是更小:31 级后的递减是整数阶梯,斜率太小(如 4)会在 61–100 级之间
 * 提前触底而看不到递减(见 FND208-10)。
 */
const STAT_CURVES: Readonly<Record<keyof NpcStats, StatCurve>> = {
  maxHp: { base: statsAtLevel(1).maxHp, slope: statsAtLevel(2).maxHp - statsAtLevel(1).maxHp },
  attack: { base: 10, slope: 8 },
  defense: { base: 5, slope: 6 },
};

/** 30 级以后每过这么多级,边际增量降 1 点:31–60 级三档、61–100 级四档,两个阶位里都看得见递减。 */
export const NPC_STAT_DECAY_PERIOD = 10;

/**
 * 软帽之后走了 `t` 级的累计增量(闭式,O(1))。
 * 第 k 个整块(每块 `NPC_STAT_DECAY_PERIOD` 级)内每级增量为 `max(1, slope - 1 - k)`:
 * 起步比 1–30 级的斜率少 1,逐块再降 1,下限 1 —— 增量逐级不增、永不为 0(越高越强,但增速递减),
 * 所以 1e6 级也只是 1e6 量级的整数,不会溢出。
 */
function tailGain(slope: number, t: number): number {
  const first = slope - 1;
  const q = Math.floor(t / NPC_STAT_DECAY_PERIOD);
  const r = t - q * NPC_STAT_DECAY_PERIOD;
  /* 增量仍 > 1 的整块数;其余整块每级固定 +1。 */
  const dropping = Math.min(q, Math.max(0, first - 1));
  const fullBlocks = NPC_STAT_DECAY_PERIOD * (dropping * first - (dropping * (dropping - 1)) / 2 + (q - dropping));
  return fullBlocks + r * Math.max(1, first - q);
}

function curveAt(c: StatCurve, level: number): number {
  const linear = c.base + c.slope * (Math.min(level, NPC_SOFT_CAP_LEVEL) - 1);
  return level <= NPC_SOFT_CAP_LEVEL ? linear : linear + tailGain(c.slope, level - NPC_SOFT_CAP_LEVEL);
}

/** 1–30 级线性;31 级起边际递减(阶梯式)但仍单调不减;全程整数。 */
export function npcStatsAt(level: number): NpcStats {
  assertLevel(level);
  return {
    maxHp: curveAt(STAT_CURVES.maxHp, level),
    attack: curveAt(STAT_CURVES.attack, level),
    defense: curveAt(STAT_CURVES.defense, level),
  };
}

/* ═════════════════════ 职业兼修与称号 ═════════════════════ */

/**
 * 主职业 = 职业经验最高者;平手取 classId 字典序小者(遍历 `NPC_CLASS_IDS` + 严格大于才替换)。
 * 经验 ≤ 0 视为没有这个职业;一个职业都没有 ⇒ `null`。
 */
export function primaryClass(classes: NpcClasses): NpcClassId | null {
  let best: NpcClassId | null = null;
  let bestXp = 0;
  for (const id of NPC_CLASS_IDS) {
    const v = classes[id];
    if (v !== undefined && v > bestXp) {
      best = id;
      bestXp = v;
    }
  }
  return best;
}

/** 次职业:经验 ≥ `NPC_SECONDARY_CLASS_XP` 且不是主职业;按经验降序,同经验按 classId 字典序。 */
export function secondaryClasses(classes: NpcClasses): NpcClassId[] {
  const primary = primaryClass(classes);
  const out = NPC_CLASS_IDS.filter((id) => id !== primary && (classes[id] ?? 0) >= NPC_SECONDARY_CLASS_XP);
  out.sort((a, b) => ((classes[b] ?? 0) - (classes[a] ?? 0)) || (a < b ? -1 : a > b ? 1 : 0));
  return out;
}

/**
 * 给某职业累加经验,返回**新对象**(不改入参,入参被冻结也不抛)。
 * 输出键按字典序排列:同一内容 ⇒ 同一序列化字节,哈希与落库都稳定。
 * 零收益不会凭空新增一个值为 0 的职业键。
 */
export function accrueClassXp(classes: NpcClasses, classId: NpcClassId, gain: number): NpcClasses {
  if (!NPC_CLASS_IDS.includes(classId)) throw new RangeError(`未知职业 ${String(classId)}`);
  assertCount('gain', gain);
  const next = (classes[classId] ?? 0) + gain;
  if (!Number.isSafeInteger(next)) throw new RangeError(`职业经验越过安全整数:${next}`);
  const out: NpcClasses = {};
  for (const id of NPC_CLASS_IDS) {
    const old = classes[id];
    if (id === classId) {
      if (old !== undefined || gain > 0) out[id] = next;
    } else if (old !== undefined) {
      out[id] = old;
    }
  }
  return out;
}

/** 传奇称号:61 级起才有,由主职业查表;没有任何职业经验则没有称号。 */
export function legendTitle(level: number, classes: NpcClasses): string | null {
  if (masteryTier(level) !== 'LEGEND') return null;
  const primary = primaryClass(classes);
  return primary === null ? null : LEGEND_TITLES[primary];
}

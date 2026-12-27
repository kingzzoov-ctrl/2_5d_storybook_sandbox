/**
 * WS-10-E 欢聚料理与恶作剧锅(server/src/combat/cooking.ts)
 *
 * 覆盖 shared/constants/items.ts §3.9 的 601~615(料理 / 驯养道具)+ 212 大铁铲。
 *
 * 核心机制:八人欢聚大汤锅(506)的双分支投料判定
 *   · 正常投料  → 按 604 的配方 {104:1, 124:2, 121:2} 出锅【星光萤火蘑菇汤 604】
 *   · 有人偷塞  → 命中整蛊投料表则改判为对应整蛊料理 607~611
 * 判定优先级固定为 PRANK_PRIORITY,与投料顺序无关,保证多人并发下可复现。
 */

import { itemName } from '../../../shared/constants/items.ts';

/* ───────────────────────────── 锅具 / 工具 ───────────────────────────── */

export const SOUP_POT_ID = 506;
export const KITCHEN_TABLE_ID = 507;
export const PIZZA_OVEN_ID = 508;
export const BIG_SHOVEL_ID = 212;
/** 212 大铁铲在锅边挥动:料理额外 +1 条战斗增益词条 */
export const SHOVEL_BONUS_KEYWORDS = 1;

/* ───────────────────────────── 分支与 buff 结构 ───────────────────────────── */

export const CookBranch = {
  NORMAL: 'NORMAL',
  PRANK: 'PRANK',
} as const;
export type CookBranch = (typeof CookBranch)[keyof typeof CookBranch];

/** 料理增益的完整数值结构:入场即写入,供战斗管线按帧读取。 */
export interface FoodBuff {
  key: string;
  sourceItemId: number;
  branch: CookBranch;
  /** 总时长(秒) */
  durationSec: number;
  /** 剩余时长(秒) */
  remainingSec: number;
  stacks: number;
  statMods: {
    /** 攻击乘区 */
    atkMul: number;
    /** 生命上限加值 */
    hpFlat: number;
    /** 防御加值 */
    defFlat: number;
    /** 移速乘区 */
    moveMul: number;
    /** 暴击率加值 */
    critRate: number;
    /** 爆伤乘区 */
    critDmg: number;
    /** 重力乘区(609 为 0.30) */
    gravityMul: number;
    /** 摩擦系数覆盖(610 为 0.96) */
    muOverride: number;
    /** 跳跃高度乘区(604 为 1.50) */
    jumpMul: number;
    /** 采集效率乘区 */
    gatherMul: number;
    /** 经验获取乘区(613 为 1.30) */
    expMul: number;
  };
  /** 状态开关类效果 */
  flags: Record<string, number | string | boolean>;
}

export interface FoodDef {
  id: number;
  name: string;
  branch: CookBranch;
  /** 料理站:506 大汤锅 / 508 披萨炉 / 505 炼金染缸 */
  station: number;
  /** 基础持续时间(秒),0 表示即时生效 */
  durationSec: number;
  /** 即时恢复 HP */
  instantHealHp: number;
  statMods: Partial<FoodBuff['statMods']>;
  flags: Record<string, number | string | boolean>;
  /** 整蛊判定所需的投料(仅 PRANK 分支) */
  prankTrigger?: Record<number, number>;
  note: string;
}

/**
 * `muOverride` 的**中性值**(= 这条 buff 不管摩擦,地面 μ 照旧)。
 *
 * ## 为什么 `0` 不能理解成"摩擦为零"
 *
 * 真正的地面 μ 来自地板表:`world/chunk.ts` 的 `muOfSlot`(缺省 = `DEFAULT_MU` = 0.75;
 * 裸地 `BARE_GROUND_MU` = 0.72;冰面 0.98、湿滑 0.40)。所以 `0` 的语义是
 * **"没意见"**,不是"打滑到底"。
 *
 * ⚠️ 将来把它接进物理时**不许**写成
 *   `if (muOverride > 0) mu = muOverride; else mu = 0.75;` ——
 *   那个字面量 `0.75` 就是第二份真值:冰面(0.98)与湿地(0.40)会被它抹平。
 *   "不覆盖"的正确做法是**别动**地板表给的值(读 `muOfSlot`)。
 *   本常量只是给"没意见"一个名字,让上面那句错写无从下笔。
 */
const MU_OVERRIDE_NONE = 0;
/* ═══════════ 料理 5 槽的**保守默认剂量**(★ 已裁(owner,D-20):保留默认值 —— 原「待平衡(owner)」标记作废;WS-FND-152)═══════════
 *
 * ## 为什么这五个数在这里,而不在内容层 `shared/constants/cooking.ts`
 *
 * 那个文件登记的是**中性值**(0 / 1 = 单位元),并明写「手册没给这 6 个槽的任何强度
 * 数值 ⇒ 不发明平衡」。owner 2026-11-19 裁定「全接」:数值仍未给,于是按**保守默认
 * + 具名常量 + 标记**落地(★ owner 2026-11-21 裁定 **D-20:保留默认值** —— 原「待平衡(owner)」标记作废,数值一字未改)。数字放在这里而不是内容层,理由是可执行性:
 * 内容层今天**生产侧零 importer**(它只被门禁与类型反向引用,见 `scripts/verify.ts`
 * 的不可达白名单),把数写过去就又是一个没人读的常量 —— 正是本任务要修的病
 * (「只算不读」)。⇒ 数写在这里,**唯一消费点在 `dishStatMods`**,内容层只留一句指引。
 *
 * ## 触达条件(为什么不会把既有内容改一位)
 *
 * 只有**手册没给任何数值**的料理(`statMods` 全空:606 / 608 / 611 / 615 这一族)
 * 才走本表;给了数值的料理**逐字透传**(601 的 1.15、604 的 1.50、609 的 0.30 ...)。
 * 判据:`tests/WS-FND-152` 的正反两面(608 吃到 ⇒ 五个字段非中性;601 吃到 ⇒ 仍是
 * 它自己那一个字段,其余四个保持中性)。
 */
export const FOOD_PARAM_DEFAULT_DOSE = Object.freeze({
  /** 已裁(owner,D-20):保留默认值 —— 保守默认 +2 点防御(经 `ARMOR_K/(ARMOR_K+2)` 折算成受击乘区) */
  defFlat: 2,
  /** 已裁(owner,D-20):保留默认值 —— 保守默认 +10% 移速(速度**上限**乘区;**不是**地面摩擦 μ) */
  moveMul: 1.10,
  /** 已裁(owner,D-20):保留默认值 —— 保守默认 −10% 重力 */
  gravityMul: 0.90,
  /** 已裁(owner,D-20):保留默认值 —— 保守默认 +5% 起跳高度 */
  jumpMul: 1.05,
  /** 已裁(owner,D-20):保留默认值 —— 保守默认 +5% 经验获取 */
  expMul: 1.05,
});

/** `FOOD_PARAM_DEFAULT_DOSE` 的槽名(顺序即参数表顺序;判据据此逐槽核对)。 */
export const FOOD_PARAM_DEFAULT_SLOTS: readonly (keyof FoodBuff['statMods'])[] = Object.freeze([
  'defFlat', 'moveMul', 'gravityMul', 'jumpMul', 'expMul',
]);

function mods(p: Partial<FoodBuff['statMods']> = {}): FoodBuff['statMods'] {
  return {
    atkMul: 1.0, hpFlat: 0, defFlat: 0, moveMul: 1.0, critRate: 0, critDmg: 1.0,
    gravityMul: 1.0, muOverride: MU_OVERRIDE_NONE, jumpMul: 1.0, gatherMul: 1.0, expMul: 1.0,
    ...p,
  };
}

/**
 * 一道料理的 `statMods` —— **两条构造路径(`foodBuffFrom` / `cookSoup`)的唯一取值处**。
 *
 * ```text
 * 手册给了数值(statMods 非空)⇒ 逐字透传(mods(def.statMods)),一位不动
 * 手册没给任何数值(statMods 全空)⇒ 落 owner 裁定的保守默认剂量 FOOD_PARAM_DEFAULT_DOSE
 * ```
 *
 * 为什么要有这第二条:那几道料理(606 火焰灼烧 / 608 变鸡 / 611 八音盒 / 615 森灵)
 * 在手册里只有**机制**、没有任何 `defFlat/moveMul/gravityMul/jumpMul/expMul` 数值。
 * 修前它们的 5 个槽恒为中性 ⇒ 「接上了但永远看不到」与「没接」在本仓不可区分。
 * owner 裁定「全接」后,这五道菜按保守默认落值,于是**每个槽都能被吃到、也能被反向证明**
 * (`tests/WS-FND-152`)。数值已裁(owner,D-20):**保留默认值**(值一字未改,见 `docs/DECISIONS.md` D-20)。
 */
export function dishStatMods(def: FoodDef): FoodBuff['statMods'] {
  const given = Object.keys(def.statMods).length > 0;
  return mods(given ? def.statMods : FOOD_PARAM_DEFAULT_DOSE);
}


/**
 * 由 `FoodDef` 构造一条**生效中**的料理 buff。
 *
 * 存在的理由:`USE_ITEM`(吃掉一份成品)需要与 `cookSoup` **完全同形**的 buff,
 * 而"同形"必须只有一份声明 —— 默认值表在 `mods()`,key 命名与 stack 语义在这里。
 * ⚠️ `cookSoup` 内部**暂时仍写着自己的字面量**(它多算大铁铲词条与 branch 覆盖);
 *   `tests/WS-FND-39` 有一条断言把两边对同一种料理的结果**逐字段比**,
 *   所以两边一旦漂就会红 —— 这是不直接改 `cookSoup` 的代价,也就是那条断言的存在理由。
 */
export function foodBuffFrom(
  def: FoodDef,
  opts: {
    durationSec?: number;
    statMods?: FoodBuff['statMods'];
    extraFlags?: Record<string, number | string | boolean>;
  } = {},
): FoodBuff {
  const durationSec = opts.durationSec ?? def.durationSec;
  return {
    key: `food_${def.id}`,
    sourceItemId: def.id,
    branch: def.branch,
    durationSec,
    remainingSec: durationSec,
    stacks: 1,
    statMods: opts.statMods ?? dishStatMods(def),
    flags: { ...def.flags, ...(opts.extraFlags ?? {}) },
  };
}

/**
 * 料理乘区 → 战斗 `BuffInput` 的**唯一**换算处。
 *
 * ## 为什么需要一个函数,而不是在调用点直接拼
 *
 * 两侧的**约定不同**,而且差得很隐蔽:
 *   - `FoodBuff.statMods.atkMul` 是**乘区**(中性 `1.0`);`BuffInput.atkMul` 也是乘区(`?? 1.0`)⇒ 直接传;
 *   - `FoodBuff.statMods.critDmg` 是**乘区**(中性 `1.0`),而 `BuffInput.critDmg` 是**加值**
 *     (中性 `0`,`BASE_CRIT_DMG + … + buffs.critDmg`)⇒ 必须 `- 1`;
 *   - `critRate` 两侧都是**加值**(中性 `0`)⇒ 直接传。
 *
 * 第一版在 `world_sim.ts` 的调用点直接传 `food.critDmg`,实测把 `tests/WS-10` 的伤害
 * 从 **14 抬到 24**(等于白送 +100% 爆伤)。单位差在类型上完全看不出来 —— 所以换算要有**一个名字**,
 * 也要有**判据**(见 `tests/WS-FND-39` 的 FND39-11/12)。
 *
 * ⚠️ `hpFlat` **不在这里**:食物给的是**加值**,而 `BuffInput.hpMul` 是乘区 —— 硬塞进去就是第二份语义。
 *   `hpFlat` 走 `WorldSim.maxHpForLevel` 那条路。
 */
export function foodCombatInput(mods: FoodBuff['statMods']): {
  atkMul: number;
  critRate: number;
  critDmg: number;
} {
  return { atkMul: mods.atkMul, critRate: mods.critRate, critDmg: mods.critDmg - 1 };
}

/** 恶作剧判定优先级:列表靠前者优先命中。 */
export const PRANK_PRIORITY: readonly number[] = [607, 608, 609, 610, 611];

/**
 * 汤锅正常投料配方 —— **唯一事实来源**。
 *
 * 为什么单独导出而不是留在 `cookSoup` 里当局部量:出锅时要按「到底用了哪份配方」
 * 从锅里**扣掉**对应材料(总量守恒),而扣料方在编排层。若编排层自己再抄一份,
 * 两处会漂移 —— 改了一处、另一处就静默算错账,且不抛错。
 *
 * `Object.freeze` 是刻意的:它是账目基准,运行时被改写会让守恒核对失去意义。
 */
export const SOUP_NORMAL_RECIPE: Readonly<Record<number, number>> = Object.freeze({
  104: 1, 124: 2, 121: 2,
});

/* ───────────────────────────── 601~615 料理表 ───────────────────────────── */

export const FOODS: readonly FoodDef[] = [
  {
    id: 601, name: itemName(601), branch: CookBranch.NORMAL, station: SOUP_POT_ID,
    durationSec: 600, instantHealHp: 40,
    statMods: { moveMul: 1.15 }, flags: { drink: 1 },
    note: '立即恢复 40 HP,移动速度 +15%,持续 10 分钟。',
  },
  {
    id: 602, name: itemName(602), branch: CookBranch.NORMAL, station: PIZZA_OVEN_ID,
    durationSec: 600, instantHealHp: 0,
    statMods: { hpFlat: 30, gatherMul: 1.20 }, flags: {},
    note: '最大生命值 +30,伐木与采矿速度 +20%,持续 10 分钟。',
  },
  {
    id: 603, name: itemName(603), branch: CookBranch.NORMAL, station: PIZZA_OVEN_ID,
    durationSec: 600, instantHealHp: 0,
    statMods: { critRate: 0.15 }, flags: { dropDoubleChance: 0.35 },
    note: '暴击率 +15%;采集与打怪掉落物数量有 35% 概率翻倍。',
  },
  {
    id: 604, name: itemName(604), branch: CookBranch.NORMAL, station: SOUP_POT_ID,
    durationSec: 600, instantHealHp: 0,
    statMods: { jumpMul: 1.50 }, flags: { glow: true, fallStunImmune: true, soupBase: true },
    note: '全房饮用者散发柔和夜光,跳跃高度 +50% 且免疫跌落眩晕。',
  },
  {
    id: 605, name: itemName(605), branch: CookBranch.NORMAL, station: SOUP_POT_ID,
    durationSec: 600, instantHealHp: 0,
    statMods: { atkMul: 1.25 }, flags: { carryNoSlow: true, throwRangeBonus: 3, meleeOnly: true },
    note: '近战攻击力 +25%;举起队友或炸弹果时移速不衰减且投掷距离 +3 格。',
  },
  {
    id: 606, name: itemName(606), branch: CookBranch.NORMAL, station: PIZZA_OVEN_ID,
    durationSec: 900, instantHealHp: 0,
    statMods: {}, flags: { fireDotPerHit: 15, freezeImmune: true },
    note: '每次武器攻击附带 15 点火焰灼烧伤害,且免疫冰冻状态,持续 15 分钟。',
  },
  {
    id: 607, name: itemName(607), branch: CookBranch.PRANK, station: SOUP_POT_ID,
    durationSec: 300, instantHealHp: 0,
    statMods: { atkMul: 1.25 }, flags: { rocketFart: true, rocketEverySteps: 3, rocketDashTiles: 2 },
    prankTrigger: { 126: 2 },
    note: '+25% 攻击力,同时每走三步向前失控冲刺 2 格并喷出彩虹火苗(还会烧到身后的怪)。',
  },
  {
    id: 608, name: itemName(608), branch: CookBranch.PRANK, station: SOUP_POT_ID,
    durationSec: 60, instantHealHp: 0,
    statMods: {}, flags: { morph: 'CHICKEN', peckGroupAttack: true, chatNoise: true },
    prankTrigger: { 127: 1 },
    note: '全房间喝汤的人集体变成圆滚滚的小肥鸡 60 秒(可用鸡喙集体啄 Boss)。',
  },
  {
    id: 609, name: itemName(609), branch: CookBranch.PRANK, station: SOUP_POT_ID,
    durationSec: 240, instantHealHp: 0,
    statMods: { gravityMul: 0.30 }, flags: { bellyRound: true, floaty: true },
    prankTrigger: { 119: 2 },
    note: '肚子变圆、重力降低 70%,轻轻一跳就能飘在半空躲开地面怪物围攻。',
  },
  {
    id: 610, name: itemName(610), branch: CookBranch.PRANK, station: SOUP_POT_ID,
    durationSec: 240, instantHealHp: 0,
    statMods: { muOverride: 0.96 }, flags: { slide: true, uncontrolled: true },
    prankTrigger: { 125: 2 },
    note: '脚底自带滑冰效果(μ=0.96),全队边滑冰边砍 Boss。',
  },
  {
    id: 611, name: itemName(611), branch: CookBranch.PRANK, station: SOUP_POT_ID,
    durationSec: 300, instantHealHp: 0,
    statMods: {}, flags: { chatScale: 2.0, weaponSfx: 'MUSIC_BOX' },
    prankTrigger: { 124: 3 },
    note: '聊天文字放大抖动,每次挥剑发出清脆八音盒音效。',
  },
  {
    id: 612, name: itemName(612), branch: CookBranch.NORMAL, station: 505,
    durationSec: 0, instantHealHp: 80,
    statMods: {}, flags: { cleanse: true },
    note: '立即恢复 80 HP 并解除滑倒、中毒、变身、灼烧等一切负面/整蛊状态。',
  },
  {
    id: 613, name: itemName(613), branch: CookBranch.NORMAL, station: PIZZA_OVEN_ID,
    durationSec: 1200, instantHealHp: 0,
    statMods: { expMul: 1.30 }, flags: { shareCount: 8, teamBuff: true },
    note: '摆在地上供 8 人分食,全队获得 20 分钟经验获取 +30% 增益。',
  },
  {
    id: 614, name: itemName(614), branch: CookBranch.NORMAL, station: PIZZA_OVEN_ID,
    durationSec: 0, instantHealHp: 0,
    statMods: {}, flags: { tame: true },
    note: '喂给野生温顺动物或残血被击败的精英小怪,可直接驯化为跟随宠物。',
  },
  {
    id: 615, name: itemName(615), branch: CookBranch.NORMAL, station: 505,
    durationSec: 1800, instantHealHp: 0,
    statMods: {}, flags: { spriteEfficiencyMul: 2.0, spriteTarget: 'BOBO_SPIRIT' },
    note: '喂给波波森灵后,该森灵在接下来 30 分钟内收菜与协助捡战利品效率翻倍。',
  },
];

export const FOOD_BY_ID: ReadonlyMap<number, FoodDef> = new Map(FOODS.map((f) => [f.id, f]));

/* ───────────────────────────── 投料判定 ───────────────────────────── */

export interface CookInput {
  /** 投料:物品 ID -> 数量 */
  inputs: Record<number, number>;
  /** 是否使用 212 大铁铲(出锅料理额外 +1 条战斗词条) */
  shovelUsed?: boolean;
  /** 626 金牌大厨高高帽:持续时长翻倍 */
  chefHat?: boolean;
  /** 大锅火候是否被水浇灭(227 水枪/212 铲);true 则本次出锅失败 */
  fireOut?: boolean;
}

export interface CookResult {
  ok: boolean;
  /** 出锅料理(itemId);失败时为 0 */
  itemId: number;
  name: string;
  branch: CookBranch;
  /** 触发整蛊的投料明细 */
  prankTriggeredBy: Record<number, number> | null;
  /** 最终时长(应用 626 翻倍后的值) */
  durationSec: number;
  /** 完整 buff 结构,直接写进角色状态机 */
  buff: FoodBuff | null;
  /** 额外战斗词条(212 大铁铲) */
  bonusKeywords: string[];
  /** 被整蛊的玩家名单(由调用方填充,此处先记录应标记的 flag) */
  prankFlags: Record<string, number | string | boolean>;
  reason: string;
}

/**
 * 212 大铁铲可附加的战斗增益词条池。
 *
 * ## 池的**准入门槛**:每一条都必须有**消费者**(第四轮审计 P2)
 *
 * `cookSoup` 让额外词条落地的方式是**双写**:第 1 步把那一条写进 `statMods`
 * (见 `cookSoup` 里的 if 链,这才是消费者);第 2 步在 `buff.flags[kw_<词条>]`
 * 记一笔账(给诊断看)。**只有第 2 步的词条 = 静默空词条** —— `kw_*` 在全仓
 * 零读取,于是「大铁铲额外 +1 条战斗词条」对那道料理是看不见的 no-op。
 *
 * 修前池里正好有两格只走第 2 步:`dodge_rate`(闪避)与 `knockback_mul`(击退),
 * 而 pick 是确定的 `(id + 1) % 池长` ⇒ **606 恒拿 `dodge_rate`、
 * 607 恒拿 `knockback_mul`**,这两道汤的铲子加成从来没生效过(607/608 的文案
 * 因此与实现不符)。
 *
 * ## 处置:**从池中移除**(而不是接消费者)—— 理由
 *
 * 这两个词条的消费者在**受击方 / 物理写回**侧(`damage.computeDamage` 的
 * `dodgeRoll` 与 `world_sim` 的击退写回),要把料理 buff 喂进去**必须改
 * `world_sim.ts`**(本轮写域之外);在 `cooking.ts` 里自造一份「料理给的闪避 /
 * 击退」= 本仓点名的**第二份真值**,正是要防的形态。
 * ⇒ 池缩到 5 条,**全部**有 `statMods` 消费者;原文案「铲子额外 +1 条战斗词条」
 * 因此逐字成立。将来要接 `dodge_rate`:先在 `world_sim` 接上消费者,
 * 再把键加回本池(判据 `tests/WS-FND-111` FND111-8 会先红)。
 */
export const COMBAT_KEYWORD_POOL: readonly string[] = [
  'atk_pct', 'def_flat', 'hp_flat', 'crit_rate', 'crit_dmg',
];

const BONUS_KEYWORD_VALUE: Record<string, number> = {
  atk_pct: 0.05,
  def_flat: 4,
  hp_flat: 20,
  crit_rate: 0.03,
  crit_dmg: 0.10,
};

function matches(inputs: Record<number, number>, need: Record<number, number>): boolean {
  for (const [k, v] of Object.entries(need)) {
    if ((inputs[Number(k)] ?? 0) < v) return false;
  }
  return true;
}

/**
 * 老汤锅双分支判定。
 * 1 火灭(被 227 泡泡水枪或 212 大铁铲浇灭)→ 出锅失败;
 * 2 按 PRANK_PRIORITY 顺序扫描整蛊投料,命中即改判为整蛊料理;
 * 3 未命中整蛊 → 走正常配方判定,基准为 604 星光萤火蘑菇汤;
 * 4 应用 626 金牌大厨高高帽的时长翻倍与 212 大铁铲的额外战斗词条。
 */
export function cookSoup(input: CookInput): CookResult {
  const empty = (reason: string): CookResult => ({
    ok: false, itemId: 0, name: '', branch: CookBranch.NORMAL, prankTriggeredBy: null,
    durationSec: 0, buff: null, bonusKeywords: [], prankFlags: {}, reason,
  });

  if (input.fireOut === true) return empty('炉火已被浇灭,本次投料作废');

  const positive = Object.entries(input.inputs).filter(([, v]) => v > 0);
  if (positive.length === 0) return empty('投料为空');

  /* 显式标注为 `CookBranch`(而不是让 TS 收窄成字面量 "NORMAL"):
     `CookBranch` 是 `as const` 对象的值联合,不收窄的话下面 `branch = PRANK`
     与 `branch === PRANK` 两处都会被判为「不可能发生」。运行时行为不变,
     但少了标注后这两处判断在类型层面等于**不存在**。 */
  let branch: CookBranch = CookBranch.NORMAL;
  let food = FOOD_BY_ID.get(604)!;
  let prankTriggeredBy: Record<number, number> | null = null;
  let prankFlags: Record<string, number | string | boolean> = {};

  for (const id of PRANK_PRIORITY) {
    const def = FOOD_BY_ID.get(id);
    if (!def || !def.prankTrigger) continue;
    if (matches(input.inputs, def.prankTrigger)) {
      food = def;
      branch = CookBranch.PRANK;
      prankTriggeredBy = { ...def.prankTrigger };
      prankFlags = { ...def.flags };
      break;
    }
  }

  if (branch === CookBranch.NORMAL) {
    const normalRecipe = SOUP_NORMAL_RECIPE;
    if (!matches(input.inputs, normalRecipe)) {
      return empty(`正常投料不足:需要 ${JSON.stringify(normalRecipe)}`);
    }
  }

  const bonusKeywords: string[] = [];
  if (input.shovelUsed === true) {
    /* 用显式三元而不是 `input.shovelUsed * 1`:后者的类型是 `boolean | undefined`,
       参与算术会被 TS 判为可疑表达式。此处已由 `=== true` 收窄,行为等价。 */
    const shovelBonus = SHOVEL_BONUS_KEYWORDS;
    const pick = COMBAT_KEYWORD_POOL[
      (food.id + shovelBonus) % COMBAT_KEYWORD_POOL.length
    ];
    bonusKeywords.push(pick);
  }

  const durationMul = input.chefHat === true ? 2 : 1;
  const durationSec = food.durationSec * durationMul;

  const statMods = dishStatMods(food);
  for (const k of bonusKeywords) {
    const v = BONUS_KEYWORD_VALUE[k] ?? 0;
    if (k === 'atk_pct') statMods.atkMul = Math.round((statMods.atkMul + v) * 1000) / 1000;
    else if (k === 'def_flat') statMods.defFlat += v;
    else if (k === 'hp_flat') statMods.hpFlat += v;
    else if (k === 'crit_rate') statMods.critRate = Math.round((statMods.critRate + v) * 1000) / 1000;
    else if (k === 'crit_dmg') statMods.critDmg = Math.round((statMods.critDmg + v) * 1000) / 1000;
  }

  const buff: FoodBuff = {
    key: `food_${food.id}`,
    sourceItemId: food.id,
    branch,
    durationSec,
    remainingSec: durationSec,
    stacks: 1,
    statMods,
    flags: { ...food.flags, ...Object.fromEntries(bonusKeywords.map((k) => [`kw_${k}`, BONUS_KEYWORD_VALUE[k] ?? 0])) },
  };

  return {
    ok: true,
    itemId: food.id,
    name: food.name,
    branch,
    prankTriggeredBy,
    durationSec,
    buff,
    bonusKeywords,
    prankFlags,
    reason: branch === CookBranch.PRANK
      ? `整蛊投料命中,改判为 ${food.name}`
      : '正常投料,出锅成功',
  };
}

/* ───────────────────── 料理站容器(编排层接线用)───────────────────── */

/**
 * 一个料理站的**锅内状态**。
 *
 * ## 为什么这个容器是必需的
 *
 * `cookSoup` 是纯函数:它只看 `input.inputs`,不持有任何状态。而「做菜」在玩法上
 * 是**累积过程** —— 玩家/机械臂一件件把料丢进锅,够了才出锅。缺一个累积容器,
 * 投进来的料就**无处可去**:这正是本仓此前的实际情形(见下)。
 *
 * ## 它修掉的真实缺陷
 *
 * `wiring/logistics.ts` 的 `ARM_TARGETS` **含 506 大汤锅**(设计上机械臂就该投料进锅),
 * 而编排层接线后机械臂真的会投喂 —— 但投喂只把货**丢掉**(地面 N 件 → 0 件,
 * 什么也不产出)。所以这里不只是「让料理能跑」,还**恢复了物品守恒**:
 * 投进锅的货记在 `inputs` 里,出锅时按配方扣掉,不凭空消失。
 */
export interface KitchenState {
  /** 锅内投料:物品 ID -> 件数。**这是货的暂存处,不是丢弃处**。 */
  inputs: Record<number, number>;
  /** 累计投喂件数(守恒对账用:进锅总量) */
  fedTotal: number;
  /** 累计出锅次数 */
  cooked: number;
  /** 最近一次出锅的料理 ID(0 = 尚未出锅) */
  lastItemId: number;
  /** 最近一次出锅的完整结果(供诊断与断言) */
  lastResult: CookResult | null;
  /** 炉火是否被浇灭(227 水枪 / 212 铲);`true` 时下一次投料作废 */
  fireOut: boolean;
}

export function createKitchenState(): KitchenState {
  return { inputs: {}, fedTotal: 0, cooked: 0, lastItemId: 0, lastResult: null, fireOut: false };
}

/**
 * 往锅里投料。**总是接收**(不丢货),除非锅已灭火 —— 灭火时本次投料作废,
 * 与 `cookSoup` 的 `fireOut` 语义一致:丢进去就烧糊了,不能算料。
 *
 * @returns 实际接收件数(灭火时为 0)
 */
export function feedStation(state: KitchenState, itemId: number, count: number): number {
  const n = Math.max(0, Math.trunc(count));
  if (n === 0) return 0;
  if (state.fireOut) return 0;
  const id = Math.trunc(itemId);
  state.inputs[id] = (state.inputs[id] ?? 0) + n;
  state.fedTotal += n;
  return n;
}

/**
 * 机械臂改投专用:前面的设备拒收后,后面的灶台只收做得出菜的料。
 * 只有汤锅有出锅逻辑,且出锅只扣配方里的料 ⇒ 别的东西改投进去就取不出来,应当留在臂上。
 * 首选设备与玩家手动投料不走这里。
 */
export function takesReroutedItem(deviceId: number, itemId: number): boolean {
  return deviceId === SOUP_POT_ID && (itemId in SOUP_NORMAL_RECIPE
    || PRANK_PRIORITY.some((id) => itemId in (FOOD_BY_ID.get(id)?.prankTrigger ?? {})));
}

/**
 * 试出锅:锅内料够了就出一份料理。
 *
 * ## 判定顺序与「谁被扣掉」
 *
 * `cookSoup` 内部先扫整蛊投料(`PRANK_PRIORITY`)、再退到正常配方。所以扣料必须
 * **按它实际用了哪份配方**来扣,而不是一律扣正常配方 —— 否则做出一道整蛊料理
 * 却把正常配方的料扣了,锅里会留下错料,下一锅跟着错。
 * `prankTriggeredBy` 就是「实际用了哪份」的权威答案。
 *
 * @returns 出锅结果;未出锅返回 `null`(料不够 / 非汤锅 / 已灭火)
 */
export function tryCook(state: KitchenState, stationId: number): CookResult | null {
  /* 只有 506 汤锅有 `cookSoup` 实现。507 切菜台 / 508 披萨炉 / 505 的菜虽有
     数据(`FoodDef.station`),但**没有 cook 入口** —— 这里如实返回 null 并
     把货留在锅内,而不是假装出锅或把货丢掉。缺口已在报告里列出。 */
  if (stationId !== SOUP_POT_ID) return null;
  if (state.fireOut) return null;

  const res = cookSoup({ inputs: state.inputs });
  if (!res.ok) return null;

  /* 扣掉实际用掉的配方料 —— 配方基准取自 `SOUP_NORMAL_RECIPE` / `prankTriggeredBy`,
     不在这里重抄数字 */
  const used: Record<number, number> = res.prankTriggeredBy ?? { ...SOUP_NORMAL_RECIPE };
  for (const [k, v] of Object.entries(used)) {
    const id = Number(k);
    const left = (state.inputs[id] ?? 0) - v;
    if (left > 0) state.inputs[id] = left;
    else delete state.inputs[id];
  }

  state.cooked += 1;
  state.lastItemId = res.itemId;
  state.lastResult = res;
  return res;
}

/**
 * 浇灭炉火(227 泡泡水枪 / 212 大铁铲)。浇灭后锅内的料**保留**,只是不再出锅。
 *
 * ★ 第六轮实测 P2(两份实现):`WorldSim.extinguishStationAt` 曾经**自己**写
 *   `stationState(id).fireOut = true`,与本函数是同一件事的第二份实现。
 *   现在那份改为**委托本函数**(`world_sim.ts#extinguishStationAt`)⇒ 「炉火怎么灭」
 *   只有这一个写点;`relightStationAt` 是它的可逆那一半(复位 `fireOut`)。
 */
export function extinguishStation(state: KitchenState): void {
  state.fireOut = true;
}

/** 锅内当前件数合计(守恒核对用)。 */
export function potCount(state: KitchenState): number {
  let n = 0;
  for (const v of Object.values(state.inputs)) n += v;
  return n;
}

/* ───────────────────────────── buff 计时与清洗 ───────────────────────────── */

export function tickFoodBuff(buff: FoodBuff, dt: number): { buff: FoodBuff; expired: boolean } {
  const remainingSec = Math.max(0, Math.round((buff.remainingSec - dt) * 1000) / 1000);
  return { buff: { ...buff, remainingSec }, expired: remainingSec <= 0 };
}

/**
 * 612 冰爽薄荷净化饮:清空全部整蛊类 buff(`branch === PRANK`)。
 *
 * ★ 第六轮实测 P2:此前**生产零调用** —— 喝 612 只加一条 `cleanse` 标记,
 *   已有的整蛊 buff 一条都不掉。现在接在 `WorldSim.useItem` 的料理分支:
 *   `food.flags.cleanse === true` ⇒ 先过本函数再加新 buff。
 *   判据:`tests/WS-FND-118` FND118-9。
 */
export function cleansePrankBuffs(buffs: readonly FoodBuff[]): FoodBuff[] {
  return buffs.filter((b) => b.branch !== CookBranch.PRANK);
}

/**
 * `hpFlat` 的**叠加律**:不叠加,取**单份最大值**(第四轮审计 P2)。
 *
 * ## 修前是什么病
 *
 * 纯相加 ⇒ 吃 N 份 602(庆典蛋糕,+30)= 上限 **+30N**,无封顶,
 * 再顺着 `world_sim.maxHpForLevel` 一路写进 `vitals.maxHp`。
 * 手册只给了**一人份**的 `+30`,没有「连吃 N 份」的规则;继续相加
 * 就是**凭空发明平衡值**。
 *
 * ## 为什么不是「求和后钳一个 CAP」
 *
 * `tests/WS-FND-17` FND17-3 钉的是「单份字段**原样透传**」(夹具
 * `hpFlat: 40` 必须原样出来)—— 任何小于单份真值的 CAP 都会把那条
 * **既有判据**搞红,而它是对的:合并函数不许篡改单份数值。
 * ⇒ 取「不叠加」:同一时刻只认最强的**一份**,单份值**逐字**透传。
 * 实测数据里 `hpFlat` 的产出方只有两处(602 的 `+30`、铲子词条
 * `hp_flat` 的 `+20`)⇒ 结果恒 ≤ 30,天然有界,且不需要新魔法数字。
 *
 * 判据:`tests/WS-FND-111` FND111-9(三份 602 ⇒ 30,不是 90;
 * 单份 40 ⇒ 仍逐字 40,不被钳)。
 */
export function mergeFoodBuffs(buffs: readonly FoodBuff[]): FoodBuff['statMods'] {
  const out = mods();
  for (const b of buffs) {
    out.atkMul *= b.statMods.atkMul;
    /* ★ 加值**取最大**而不是求和(理由见紧邻的上方注释):602 × N 不再线性
     *   放大生命上限;单份数值原样透传(不钳)。 */
    out.hpFlat = Math.max(out.hpFlat, b.statMods.hpFlat);
    out.defFlat += b.statMods.defFlat;
    out.moveMul *= b.statMods.moveMul;
    out.critRate += b.statMods.critRate;
    out.critDmg *= b.statMods.critDmg;
    out.gravityMul *= b.statMods.gravityMul;
    if (b.statMods.muOverride > MU_OVERRIDE_NONE) out.muOverride = Math.max(out.muOverride, b.statMods.muOverride);
    out.jumpMul *= b.statMods.jumpMul;
    out.gatherMul *= b.statMods.gatherMul;
    out.expMul *= b.statMods.expMul;
  }
  return out;
}

/* ───────────────────────────── 212 大铁铲:灭火 ───────────────────────────── */

export const EXTINGUISH_RADIUS = 3.0;

export interface FireCell {
  x: number;
  y: number;
  /** 火势强度 [0,1],0 表示已熄灭 */
  intensity: number;
}

/**
 * 212 大铁铲/227 水枪灭火:3 格内所有火格强度直接归零。
 * 对高炉与汤锅分别返回「是否降温成功」与「本轮是否继续烹饪」。
 *
 * ⚠️ 第六轮实测 P2:本函数**没有接线对象** —— 全仓**没有 `FireCell[]` 的生产者**
 *   (地形火在 `FluidField`/`rooms/effects` 里都是另一套表示,不提供 `{x,y,intensity}` 表)。
 *   给不存在的火格表接线只会造出一个恒空的调用点,故 `UNWIRED` 并登记在
 *   `combat/wiring_ledger.ts`。别把这里的注释读成「灭火已生效」。
 */
export function extinguishFire(
  cells: readonly FireCell[],
  originX: number,
  originY: number,
): { cells: FireCell[]; extinguished: number } {
  let extinguished = 0;
  const out = cells.map((c) => {
    const dist = Math.hypot(c.x - originX, c.y - originY);
    if (dist <= EXTINGUISH_RADIUS && c.intensity > 0) {
      extinguished += 1;
      return { ...c, intensity: 0 };
    }
    return { ...c };
  });
  return { cells: out, extinguished };
}
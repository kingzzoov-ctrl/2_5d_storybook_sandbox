/**
 * WS-10-B 完整伤害管线(server/src/combat/damage.ts)
 *
 * 公式链(严格按此顺序,每一步均可单独断言):
 *   1 基础   = ATK总 × 等级倍率 × 武器倍率 × 连段倍率 × 技能倍率
 *   2 元素   = 基础 × ELEMENT_COUNTER[攻元素][守元素]
 *   3 破甲   = 有效DEF = max(0, (守DEF − 固定破甲) × (1 − 百分比破甲))
 *   4 破盾   = 护盾伤害 = 元素后伤害 × 晶甲系数 × 破盾倍率;溢出按破盾倍率折算转入 HP
 *   5 暴击   = × 暴击倍率(暴击率判定;爆伤封顶 3.0)
 *   6 减伤   = × ARMOR_K/(ARMOR_K + 有效DEF)  ← 递减曲线,永不归零
 *              × (1 − 词条减伤)   (728 为 0.30)
 *              × 外部乘区(易伤/环境)
 *   7 反伤   = 实际承伤 × 反伤倍率(728 为 1.50),作用于 3 格内攻击者
 *   8 击退   = (武器基础击退 × 武器击退倍率 × 技能击退倍率) ÷ 目标质量
 *
 * 零运行时依赖,仅 import 本工程内部模块(相对路径全部带 .ts)。
 */

import {
  Element,
  MAX_CRIT_DMG,
  MAX_DODGE_RATE,
  PRANK_HAMMER_KNOCKBACK,
  elementMul,
  sanitizeComboMul,
  type CombatantStats,
  type SkillDef,
  type WeaponDef,
} from './weapons.ts';

/* ───────────────────────────── 管线参数(全部可测) ───────────────────────────── */

/** 护甲递减曲线常数:K/(K+DEF),DEF=K 时减伤 50% */
export const ARMOR_K = 120;
/** 晶甲类正面免疫系数:普通刀剑弓箭只打 20% */
export const CRYSTAL_ARMOR_MUL = 0.20;
/** 破盾倍率达到此值即视为「无视晶甲」 */
export const CRYSTAL_BREAK_THRESHOLD = 3.0;
export const MIN_DAMAGE = 1;
export const REFLECT_RADIUS = 3.0;
export const TELEGRAPH_MIN_SEC = 0.6;
/** 命中最长距离容差,超过则本次攻击不结算 */
export const MAX_REACH_TOLERANCE = 1.5;

/* ───────────────── 生物战斗面板的派生系数(冻结层缺这几项)───────────────── */

/**
 * 生物护甲的等级线性派生系数。
 *
 * ## 为什么是「派生」而不是「查表」
 *
 * 冻结层 `MobDef` 只有 `{id,name,biome,behavior,level,hp,exp,drops,note}` ——
 * **没有 `def`、没有 `element`、没有 `crystalArmor`**;手册里也没有怪物的防御表
 * (grep `防御|护甲|晶甲` 命中的全是**物品**数值,如「616 草帽 防御+2」,
 * 没有一条是生物的)。而 `TargetProfile` 这四项都是必需输入。
 * ⇒ 「怪物的防御从哪来」只能由服务端派生,**不能**去改冻结层补字段。
 *
 * ## 为什么刻意与 `vitals.ts` 取同一组系数
 *
 * 本仓「怪打玩家」方向已经是纯等级线性(`vitals.ts`):
 *   `MOB_HIT_BASE + MOB_HIT_PER_LEVEL × (lv − 1)` = `6 + 2/lv`
 * 这里让「玩家打怪」的护甲走**同一形式、同一组数值**,两条伤害方向在
 * **口径上可互相换算**。两个方向**不共用代码**(输入类型无交集:见
 * `docs/DAMAGE-LOOP.md`),能共享的本来就只有口径 —— 另造一套会让同一个
 * 平衡问题在两条路上各说各话。
 *
 * ⚠ **这是派生规则,不是手册硬数值。属平衡决策,待 owner 批准。**
 */
export const MOB_DEF_BASE = 6;
/** 每级增量。与 `vitals.MOB_HIT_PER_LEVEL` 同值同量纲(整数点)。 */
export const MOB_DEF_PER_LEVEL = 2.0;
/** 生物质量默认 1(物理刚体 `physics.spawn` 默认即 1,击退换算按此)。 */
export const MOB_MASS_DEFAULT = 1.0;

/**
 * **空手**(没有武器)时的基础击退量(格/秒)。
 *
 * ## 它是既有数值的**具名化**,不是新数值
 *
 * 第 8 步此前写的是 `const wKnock = weapon ? weapon.knockback : 2.0;` ——
 * 这个 `2.0` 一直存在,只是**没有名字**。D1 需要在「生物打玩家」那条路上
 * 也给出击退量,而那条路**没有武器**(生物没有 `WeaponDef`)。
 * 若不具名,就要在 `world_sim` 里再写一个 `2.0` —— 那就是两份实现,
 * 日后一边改了另一边不会。⇒ 提到这里当**唯一出处**。
 */
export const DEFAULT_UNARMED_KNOCKBACK = 2.0;

/* ═══════════ 受击击退的**完整参数**(mass + 方向;★ D-09 的上界不变,WS-FND-152)═══════════
 *
 * ## 修前是什么样(为什么说「参数不全」)
 *
 * D-09 给的只是**一条算式** `min(2, 实际伤害 / 20)` 格,它写在 `world_sim.ts` 的
 * 受击点里,而「推多远」所需的另外两个输入(**受击者质量**、**方向**)散落在
 * `WorldSim.applyKnockback` 内部自己算 —— 没有一处能把「这一次击退用的是什么参数」
 * 作为**一个东西**拿出来看/断言。⇒ 这里把三者收成一份**请求 → 计划**:
 *
 * ```text
 * 请求  {damage, targetMass, from → to}                ← 受击点收集
 * 计划  {cells, dirX, dirY, applied}                   ← 纯函数算完,调用方只施加
 * ```
 *
 * ## 三条数各自的口径(一个都没改)
 *
 * | 常量 | 值 | 出处 |
 * | :--- | :--- | :--- |
 * | `HIT_KNOCKBACK_DAMAGE_PER_CELL` | 20 | **D-09 裁决原文**(每 20 点伤害推 1 格) |
 * | `HIT_KNOCKBACK_MAX_CELLS` | 2 | **D-09 裁决原文**(上界 2 格;WS-FND-53/98 逐位钉着) |
 * | `HIT_KNOCKBACK_MASS_REF` | 1 | `MASS_PLAYER` 与 `physics.safeMass` 的兜底值(质量 1 ⇒ 位移逐位不变) |
 *
 * ⚠️ 质量归一**只做一次**:`cells` 里**不含**质量(`hitKnockbackOf` 只做 D-09 那一条),
 *    归一在 `massNormalizedCells` 里,由 `WorldSim.applyKnockback` 调一次。
 *    两边都乘就是平方 —— 那会让 20 质量的 Boss 只被推 1/400。
 */
export const HIT_KNOCKBACK_DAMAGE_PER_CELL = 20;
export const HIT_KNOCKBACK_MAX_CELLS = 2;
export const HIT_KNOCKBACK_MASS_REF = 1;

/** 受击点的**全部输入**(伤害、受击者质量、方向的两端)。 */
export interface HitKnockbackRequest {
  /** 实际承伤(格/秒换算的基数,不是武器击退量) */
  damage: number;
  /** 受击者质量(`PhysicsBody.mass`;非法值由 `massNormalizedCells` 退化) */
  targetMass: number;
  /** 攻击者位置(方向 = 受击者远离它) */
  fromX: number;
  fromY: number;
  /** 受击者位置 */
  toX: number;
  toY: number;
}

/** 一次击退的**计划**:位移(格)、单位方向、是否成立。 */
export interface HitKnockbackPlan {
  /** 位移(格),已含 D-09 的上界;质量归一在 `massNormalizedCells` */
  cells: number;
  /** 单位向量(受击者 → 远离攻击者);不成立时为 0 */
  dirX: number;
  dirY: number;
  /** `false` ⇒ 本次不击退(伤害 ≤ 0 / 两点重合) */
  applied: boolean;
}

/**
 * 「受击者 → 远离攻击者」的单位方向。
 *
 * 两点重合时返回 `len = 0`(**没有方向可言**),由调用方判 `applied:false` ——
 * 随便挑一个方向是编造,不是默认值。
 *
 * 非有限几何(任一坐标为 ±Infinity / NaN,或有限坐标相减溢出)同样没有方向:
 * `Math.hypot` 遇到 ±Infinity 返回 Infinity,`Infinity > 0` 为真,只写 `!(len > 0)` 会把它放行成
 * `len = Infinity`、`dirX = NaN`,`hitKnockbackOf` 只看 `len === 0` 就会判 `applied:true` 并把 NaN 位移交给调用方。
 * 所以守卫必须显式要求 `len` 有限。
 */
export function knockbackDirection(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): { dirX: number; dirY: number; len: number } {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || !(len > 0)) return { dirX: 0, dirY: 0, len: 0 };
  return { dirX: dx / len, dirY: dy / len, len };
}

/**
 * 质量归一:`位移 × (基准 / 质量)`,质量为基准值时**逐位不变**。
 *
 * 非有限 / ≤ 0 的质量**退化**为基准值(不是「推无穷远」):那与
 * `physics.safeMass` 的兜底同口径,且保证本函数输出恒有限。
 */
export function massNormalizedCells(cells: number, mass: number): number {
  const m = Number.isFinite(mass) && mass > 0 ? mass : HIT_KNOCKBACK_MASS_REF;
  return cells * (HIT_KNOCKBACK_MASS_REF / m);
}

/**
 * 受击击退的**唯一算式**(D-09):`cells = min(2, 伤害 / 20)`,方向 = 远离攻击者。
 *
 * @returns `applied:false` ⇒ 调用方**不许**施加(零副作用)。
 */
export function hitKnockbackOf(req: HitKnockbackRequest): HitKnockbackPlan {
  const dir = knockbackDirection(req.fromX, req.fromY, req.toX, req.toY);
  const dmg = Number.isFinite(req.damage) && req.damage > 0 ? req.damage : 0;
  const cells = Math.min(HIT_KNOCKBACK_MAX_CELLS, dmg / HIT_KNOCKBACK_DAMAGE_PER_CELL);
  if (!(cells > 0) || dir.len === 0) return { cells: 0, dirX: 0, dirY: 0, applied: false };
  return { cells, dirX: dir.dirX, dirY: dir.dirY, applied: true };
}

/* ═══════════ 连击(普攻连段)窗口 —— ★ 已裁(owner,D-20):保留默认值(原「待平衡(owner)」标记作废),WS-FND-152 ═══════════
 *
 * ## 为什么走**伤害**而不是计分
 *
 * `comboMul` 早就写在八步公式的第 1 步里(`base = ATK × 等级 × 武器 × **连段** × 技能`),
 * 而生产侧**恒传 1.0** —— `attackMobAuthorized` 的注释直说「服务端目前没有连段状态机,
 * 凭空造一个属超范围」。要接的就**是**这个已经存在的乘区;接到计分上则是另造一套
 * 「连击分」口径(比分表里今天没有这一维),等于新玩法而不是接线。
 *
 * ## 口径(三段)
 *
 * ```text
 * 命中(未落空/未闪避)且距上一击 ≤ COMBO_WINDOW_SEC ⇒ 连击数 +1(封顶链长)
 * 超出窗口 / 从未命中过                        ⇒ 连击数回到 1
 * 倍率 = COMBO_CHAIN_MUL[count - 1](1.00 / 1.00 / 1.25)
 * ```
 *
 * 窗口是**闭区间**(恰好 0.6 秒仍算连击):边界值由判据钉住,避免 `>` 与 `>=` 之争。
 * 时间基一律用「世界时钟」(帧序派生),不用挂钟 —— 与 `D-07` 同源。
 */
/** 连击窗口(秒)。**已裁(owner,D-20):保留默认值** —— 手册没给窗口长度,取 0.6 秒(三段的输入节奏);原「待平衡(owner)」标记作废,值一字未改,裁定原文见 `docs/DECISIONS.md` D-20。 */
export const COMBO_WINDOW_SEC = 0.6;

/**
 * 普攻连段倍率链(**手册 §4 的 1.00 / 1.00 / 1.25**)。
 *
 * 第 3 段起维持 1.25(链不再变长):继续放大会让「连打」变成唯一解。
 * 上界仍由 `sanitizeComboMul` / `MAX_COMBO_MUL` 兜住。
 */
export const COMBO_CHAIN_MUL: readonly number[] = Object.freeze([1.0, 1.0, 1.25]);

/** 一个玩家的连击状态(**权威**在编排层,这里只是纯数据)。 */
export interface ComboState {
  /** 连击数,`1..COMBO_CHAIN_MUL.length` */
  count: number;
  /** 上一击的**世界时间**(秒) */
  lastHitSec: number;
}

/**
 * 推进一格连击状态(纯函数)。
 *
 * @param prev   上一击的状态;`null` = 从未命中过
 * @param nowSec 本次命中的世界时间(秒)
 * @returns 新状态 + 这次该用的连段倍率 + 是否落在窗口内
 */
export function nextComboState(
  prev: ComboState | null,
  nowSec: number,
): { state: ComboState; mul: number; index: number; inWindow: boolean } {
  const t = Number.isFinite(nowSec) ? nowSec : 0;
  const inWindow = prev !== null
    && Number.isFinite(prev.lastHitSec)
    && t - prev.lastHitSec <= COMBO_WINDOW_SEC
    && t >= prev.lastHitSec;
  const count = inWindow ? Math.min(COMBO_CHAIN_MUL.length, prev!.count + 1) : 1;
  const index = Math.min(COMBO_CHAIN_MUL.length, Math.max(1, count)) - 1;
  return { state: { count, lastHitSec: t }, mul: COMBO_CHAIN_MUL[index], index, inWindow };
}

/**
 * 生物自身的元素属性表 —— **只收名称/行为里明确带元素语义的生物**。
 *
 * 未列出的生物一律 `Element.NONE`(元素矩阵对 NONE 恒 ×1,即无克制)。
 * 刻意**不**「顺手给每只怪分配一个元素」:元素矩阵是 6×6 的克制关系,
 * 凭空赋值等于凭空发明平衡。
 *
 * 收录依据(逐条可查证):
 * - `mob_lava_elem` 熔炉赤焰火灵 —— 名称含「赤焰火灵」,且 `BeetleAi` 同级
 *   的 `LavaElemAi` 自身每 0.5s 把脚下 3×3 改写为火炭砖、吐 2.6 格火环;
 * - `mob_thunder_sprite` 雷云闪电球 —— 名称含「雷云」;
 * - `mob_slime_green` 甜莓果冻怪 —— 名称含「果冻怪」,`Element.SLIME` 即为其设。
 *
 * ⚠ **待 owner 批准**(平衡决策)。
 */
export const MOB_ELEMENT_BY_ID: ReadonlyMap<string, Element> = new Map<string, Element>([
  ['mob_lava_elem', Element.FIRE],
  ['mob_thunder_sprite', Element.LIGHTNING],
  ['mob_slime_green', Element.SLIME],
]);

export const DamageSource = {
  NORMAL_ATTACK: 'NORMAL_ATTACK',
  SKILL: 'SKILL',
  DOT: 'DOT',
  REFLECT: 'REFLECT',
  ENVIRONMENT: 'ENVIRONMENT',
  PRANK: 'PRANK',
  /**
   * **玩家打玩家**(D3)。单列一个来源而不是并进 `NORMAL_ATTACK`:
   * PvP 的授权(`pvpVerdict`)与「谁吃反伤」两件事都只在 PvP 语义下成立,
   * 混进普攻后 friendly-fire 的判据就只能靠调用方自觉(`docs/DAMAGE-LOOP.md` D3)。
   */
  PVP: 'PVP',
} as const;
export type DamageSource = (typeof DamageSource)[keyof typeof DamageSource];

export const FloatColor = {
  NORMAL: 'FFFFFF',
  CRIT: 'FFD34D',
  SHIELD: '66D9FF',
  REFLECT: 'C08CFF',
  HEAL: '7CF29A',
  NULLIFIED: 'B0B0B0',
} as const;
export type FloatColor = (typeof FloatColor)[keyof typeof FloatColor];

/* ───────────────────────────── 输入结构 ───────────────────────────── */

export interface TargetProfile {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  def: number;
  /** 护盾池(晶甲类怪物专用) */
  shield: number;
  /** 护盾初始值,用于 UI 画护盾条 */
  shieldMax: number;
  /** 目标自身元素属性 */
  element: Element;
  /** 是否晶甲类(正面免疫 80% 普通刀剑与弓箭) */
  crystalArmor: boolean;
  /** 质量,用于击退换算 */
  mass: number;
  /** 结算乘区:易伤 1.2 / 无敌墙或幽灵泡泡 0 表示完全免疫 */
  takenMul: number;
  /** 受击方词条减伤(728 = 0.30) */
  dmgReduce: number;
  /** 受击方反伤倍率(728 = 1.50),作用于攻击者 */
  reflectMul: number;
  dodgeRate: number;
  isBoss: boolean;
}

export function createTarget(patch: Partial<TargetProfile> & { id: string; name: string }): TargetProfile {
  const base: TargetProfile = {
    hp: 100, maxHp: 100, def: 0, shield: 0, shieldMax: 0,
    element: Element.NONE, crystalArmor: false, mass: 1.0, takenMul: 1.0,
    dmgReduce: 0, reflectMul: 0, dodgeRate: 0, isBoss: false, ...patch,
  };
  /* ★ 修前这里有两行**条件完全相同**的 if(第四轮审计顺手清):同一条件、同一赋值,
     只是 `&&` 两侧写法互换 ⇒ 第二行是死代码(删掉行为逐字不变)。
     保留的语义:`shield` 给了而 `shieldMax` 没给 ⇒ 以 `shield` 当初始上限;
     两者都给 ⇒ 显式 `shieldMax` 优先(`...patch` 已经写进去了)。 */
  if (patch.shieldMax === undefined && patch.shield !== undefined) base.shieldMax = patch.shield;
  return base;
}

/** 把玩家/怪物的战斗面板转成「受击方档案」,用于怪物打人的反向结算。 */
export function targetFromStats(
  stats: CombatantStats,
  patch: Partial<TargetProfile> & { id: string; name: string },
): TargetProfile {
  return createTarget({
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    def: stats.def,
    dmgReduce: stats.dmgReduce,
    reflectMul: stats.reflectMul,
    dodgeRate: stats.dodgeRate,
    mass: 1.0,
    ...patch,
  });
}

/**
 * 由冻结层 `MobDef` 派生「受击方档案」—— 「玩家 → 生物」方向的唯一入口。
 *
 * ## 为什么要这个函数(它是 task-33 接线缺的那一环)
 *
 * `computeDamage` 第二参数要 `TargetProfile`(13 个字段),而 `MobDef` 只有
 * `{id,name,biome,behavior,level,hp,exp,drops,note}` —— **只有 4 个能用**
 * (`id`/`name`/`hp`)。冻结层不能改,所以缺的 9 项必须在这里补。
 *
 * ## 职责边界:`computeDamage` 管通用八步,生物 AI 管个体特性
 *
 * 这是本函数**刻意留空**很多字段的理由 —— 不是没做,是**避免双重结算**:
 *
 * | 字段 | 谁负责 | 为什么 |
 * | :--- | :--- | :--- |
 * | `def` / `element` | **本函数**(派生) | 冻结层完全没有这两项 |
 * | `dmgReduce` / `reflectMul` / `dodgeRate` | **留 0,交给 AI** | 见下 |
 * | `shield` / `crystalArmor` | **调用方从 AI 运行时喂**(`patch`) | 见下(第七轮 P1) |
 *
 * 实测:**手册/行为里记载的个体特性,全部已经在各生物的 `onDamage` 里实现了** ——
 * 竹林剑客傀儡的正面 100% 格挡(`samurai_block`)、远古发条重骑的正面减伤
 * (`knight_front_plate`)、温泉卡皮巴拉的反弹爱心(`capybara_heart_reflect`)、
 * 紫晶重甲虫的正面 ±75° 减伤 80%(`beetle_front_armor`)都是。
 *
 * 若这里**再**把 `crystalArmor` 或 `dmgReduce` 也设上,同一次攻击会被减两遍
 * (公式减一次、AI 的 `onDamage` 再减一次)—— 那是**静默的数值错误**:
 * 不抛异常、只是伤害莫名其妙偏低,而且「减伤 80%」会变成 96%。
 *
 * ## 第七轮 P1:`shield` / `crystalArmor` **必须由调用方喂进来**
 *
 * 修前 `WorldSim.attackMob` 只传 `{ hp }` ⇒ 本函数里这两项恒为 0/false,于是
 * 第 4 步的破盾分支(`target.shield > 0`)**永远走不到**、`CRYSTAL_ARMOR_MUL`
 * 与 `ignoresCrystal` 也**永不生效**(204 的 4.0 破盾倍率、712 的 3.0 都是
 * 死数)。这不是「交给 AI」,是**整条规则没有入参**。
 *
 * 现在调用方从 AI 运行时(`MobRuntime.mem`)取真值填进 `patch`:
 * ``` 
 * shield        ← rt.mem.shield(AI 自己的护盾池账本)
 * crystalArmor  ← rt.mem.crystalArmor === 1(AI 声明「全身晶甲」)
 * ``` 
 * ⚠️ **紫晶重甲虫的「正面 80%」仍归 `BeetleAi.onDamage`**(它带朝向扇区,
 * 本字段没有朝向概念)。所以不要按 `MobDef.id` 在这里硬开 `crystalArmor`
 * —— 那会让正面减伤变成全身减伤,并且和 AI 的 0.8 叠成 0.04(双重结算,
 * 正是上一段警告的那件事)。
 *
 * 所以本函数只补**通用、无个体差异**的两项(`def`/`element`),
 * 个体特性一律留给生物自己的 AI。调用链:
 * `computeDamage`(通用八步)→ `mobHost.damage`(个体 `onDamage`)。
 *
 * @param def   冻结层的生物定义
 * @param patch 覆盖(供特例与测试注入受控夹具;缺省则全部走派生)
 */
export function mobCombatProfile(
  def: { id: string; name: string; level: number; hp: number },
  patch: Partial<TargetProfile> = {},
): TargetProfile {
  const level = Math.max(1, Math.trunc(def.level));
  return createTarget({
    id: def.id,
    name: def.name,
    hp: def.hp,
    maxHp: def.hp,
    def: MOB_DEF_BASE + MOB_DEF_PER_LEVEL * (level - 1),
    element: MOB_ELEMENT_BY_ID.get(def.id) ?? Element.NONE,
    mass: MOB_MASS_DEFAULT,
    /* ★ 第七轮 P2:生物**不反伤**(没有 728 那种甲)。写死 0 不只是缺省,
       它还是「反伤单跳不成环」的那道保证:玩家打生物 ⇒ `reflectDamage` 恒 0
       ⇒ 编排层回打玩家的那条腿不会被生物触发(反伤只可能来自玩家侧装备)。 */
    reflectMul: 0,
    /* AI 的护盾池与晶甲声明由调用方喂进来(缺省 0 / false,理由见上面的注释)。 */
    shield: 0,
    shieldMax: 0,
    crystalArmor: false,
    ...patch,
  });
}

export interface AttackInput {
  attacker: CombatantStats;
  target: TargetProfile;
  weapon?: WeaponDef | null;
  skill?: SkillDef | null;
  /** 普攻连段倍率(如 1.00 / 1.00 / 1.25) */
  comboMul?: number;
  /** 可注入随机:暴击判定 [0,1) */
  critRoll: number;
  /** 可注入随机:闪避判定 [0,1) */
  dodgeRoll: number;
  /** 相机抖动/环境易伤等外部乘区 */
  externalMul?: number;
  /**
   * 等级伤害倍率的**权威值**(= `PlayerProgress.dmgMul`,与 `statsAtLevel` 同源)。
   *
   * ## 为什么要有这个入参(第六轮实测 P0:天赋/成长档案无出口)
   *
   * `progression.PlayerProgress.dmgMul` 每级重算并写进档案,但**全仓没有读者** ——
   * 「等级 → 伤害倍率」这条规则在公式里由 `attacker.level` 现算一遍,档案里的那
   * 份于是成了装饰品。两者数值相同(都是 `1 + 0.03(L−1)`)时看不出问题,
   * 一旦有人按档案调数值(天赋/洗练改 `dmgMul`),生产**一点反应都没有**。
   *
   * ⇒ 调用方(编排层)给出权威值时用这里;不给(= `undefined`)则**逐字**走
   * 修前的现算式。两条路不会叠加(它是**替换** `levelMul`,不是再乘一个乘区),
   * 所以「接线」不会让伤害凭空翻倍。
   *
   * 非有限值一律忽略、退回现算式(与 `comboMul` 的消毒同族:`NaN` 会让
   * `finalDamage` 变 `NaN` 并把生物 HP 永久污染)。
   */
  damageMul?: number;
  source?: DamageSource;
  /** 命中时目标与玩家的水平距离(格),用于 reach 校验 */
  distance?: number;
}

export interface DamageStep {
  step: string;
  value: number;
  detail: string;
}

export interface FloatSpec {
  text: string;
  color: FloatColor;
  sizeScale: number;
}

export interface DamageResult {
  targetId: string;
  /** 1 基础伤害 */
  base: number;
  levelMul: number;
  weaponMul: number;
  /** 2 元素克制系数 */
  elementMulValue: number;
  afterElement: number;
  /** 3 破甲后的有效防御 */
  flatPen: number;
  pctPen: number;
  effectiveDef: number;
  /** 4 护盾结算 */
  crystalMul: number;
  shieldBreakMul: number;
  shieldDamage: number;
  shieldBroken: boolean;
  /** 5 暴击 */
  critRolled: boolean;
  critRate: number;
  critMul: number;
  /** 6 减伤 */
  mitigationMul: number;
  takenMul: number;
  externalMul: number;
  finalDamage: number;
  /** 7 反伤(对攻击者) */
  reflectDamage: number;
  /** 8 击退冲量(格/秒) */
  knockbackImpulse: number;
  dodged: boolean;
  outOfReach: boolean;
  source: DamageSource;
  float: FloatSpec;
  steps: DamageStep[];
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

/* ───────────────────────────── 主伤害函数 ───────────────────────────── */

export function computeDamage(input: AttackInput): DamageResult {
  const { attacker, target } = input;
  const weapon = input.weapon ?? null;
  const skill = input.skill ?? null;
  const source = input.source ?? (skill ? DamageSource.SKILL : DamageSource.NORMAL_ATTACK);
  const steps: DamageStep[] = [];
  const externalMul = input.externalMul ?? 1.0;

  const emptyShell = (extra: Partial<DamageResult>): DamageResult => ({
    targetId: target.id, base: 0, levelMul: 1, weaponMul: 1, elementMulValue: 1, afterElement: 0,
    flatPen: 0, pctPen: 0, effectiveDef: 0, crystalMul: 1, shieldBreakMul: 1, shieldDamage: 0,
    shieldBroken: false, critRolled: false, critRate: 0, critMul: 1, mitigationMul: 1,
    takenMul: target.takenMul, externalMul, finalDamage: 0, reflectDamage: 0, knockbackImpulse: 0,
    dodged: false, outOfReach: false, source,
    float: { text: '0', color: FloatColor.NORMAL, sizeScale: 1.0 },
    steps, ...extra,
  } as DamageResult);

  /* 0-a 距离校验:超出 reach 容差不结算 */
  const reach = weapon ? weapon.reach : 1.8;
  const reachLimit = skill && skill.range > 0 ? Math.max(skill.range, reach) + MAX_REACH_TOLERANCE : reach + MAX_REACH_TOLERANCE;
  if (input.distance !== undefined && input.distance > reachLimit) {
    steps.push({ step: '0a 距离校验', value: 0, detail: `距离 ${r2(input.distance)} > 上限 ${r2(reachLimit)},本次攻击落空` });
    return emptyShell({
      outOfReach: true,
      float: { text: '未命中', color: FloatColor.NULLIFIED, sizeScale: 0.85 },
    });
  }

  /* 0-b 闪避判定:闪避率封顶 0.75 */
  const dodgeRate = Math.min(Math.max(target.dodgeRate, 0), MAX_DODGE_RATE);
  if (input.dodgeRoll < dodgeRate) {
    steps.push({ step: '0b 闪避判定', value: 0, detail: `dodgeRoll=${r2(input.dodgeRoll)} < dodgeRate=${r2(dodgeRate)}` });
    return emptyShell({
      dodged: true,
      float: { text: '闪避', color: FloatColor.NULLIFIED, sizeScale: 0.9 },
    });
  }

  /* 1 基础 = ATK总 × 等级倍率 × 武器倍率 × 连段 × 技能倍率 */
  /* ★ 等级倍率的**权威值优先**(`PlayerProgress.dmgMul`):给了就用它,**替换**现算式,
     不叠加。非有限值退回现算式(理由见 `AttackInput.damageMul`)。 */
  const levelMul = Number.isFinite(input.damageMul)
    ? (input.damageMul as number)
    : 1 + 0.03 * (attacker.level - 1);
  const weaponMul = weapon ? weapon.attackMul : 1.0;
  /* 连段倍率消毒 —— 详见 `MAX_COMBO_MUL`。
     ⚠ 这是本公式里**唯一**的自报标量:其余六个乘数都有界
     (`levelMul` 经 MAX_LEVEL、`weaponMul`/`skillMul` 查表、
     `dodgeRate`/`critRate`/`critDmg` 各有 MAX_*)。
     未消毒时 `comboMul: 1e9` 让最终伤害从 14 涨到 1.4e10;
     `comboMul: NaN` 更糟 —— `Math.max(MIN_DAMAGE, NaN)` 得 `NaN`,
     生物 HP 被永久污染,此后**永远打不死**(实测补刀也无效)。
     消毒放在这里而不是调用方:这是唯一消费该值的地方,
     放调用方会漏掉其它调用(也与 `dodgeRate`/`critRate` 的就地钳制同形)。 */
  const comboMul = sanitizeComboMul(input.comboMul);
  const skillMul = skill ? skill.damageMul : 1.0;
  const base = attacker.totalAtk * levelMul * weaponMul * comboMul * skillMul;
  steps.push({
    step: '1 基础伤害', value: r2(base),
    detail: `${r2(attacker.totalAtk)} ATK × ${r2(levelMul)} 等级 × ${weaponMul} 武器 × ${comboMul} 连段 × ${skillMul} 技能`,
  });

  /* 2 元素克制矩阵 */
  const atkElement: Element = skill && skill.element !== Element.NONE
    ? skill.element
    : (weapon ? weapon.element : Element.NONE);
  const eMul = elementMul(atkElement, target.element);
  const afterElement = base * eMul;
  steps.push({ step: '2 元素克制', value: r2(afterElement), detail: `${atkElement} → ${target.element} = ×${eMul}` });

  /* 3 破甲 —— 语义:同源不叠加,异源取最大。
     破甲同源不叠加、异源取 max —— 相加会导致穿透溢出(718 手持 15% + 技能 25% = 40%),故取 max。参见 docs/WS-10-combat-progress.md §4。
     注意 attacker.armorPen 已由 equipSummary 聚合了当前武器,与 weapon.armorPen 同源,
     故三者一律走 max 而非求和;叠加会把同一次攻击的双重计数放大成穿透溢出。
     固定穿透先扣,再乘 (1 − 百分比穿透);有效防御钳制在 0 以上,不允许被穿透成负数去放大伤害。 */
  const weaponFlat = weapon ? weapon.armorPen : 0;
  const weaponPct = weapon ? weapon.armorPenPct : 0;
  const skillFlat = skill ? skill.armorPen : 0;
  const skillPct = skill ? skill.armorPenPct : 0;
  const flatPen = Math.max(weaponFlat, skillFlat, attacker.armorPen);
  const pctPen = Math.min(0.90, Math.max(0, weaponPct, skillPct, attacker.armorPenPct));
  const afterFlat = Math.max(0, target.def - flatPen);
  const effectiveDef = afterFlat * (1 - pctPen);
  steps.push({
    step: '3 破甲', value: r2(effectiveDef),
    detail: `DEF ${target.def} − 固定穿透 ${r2(flatPen)} = ${r2(afterFlat)},再 ×(1−${r2(pctPen)}) = ${r2(effectiveDef)}`,
  });

  /* 4 破盾 */
  const weaponBreak = weapon ? weapon.shieldBreakMul : 1.0;
  const skillBreak = skill ? skill.shieldBreakMul : 1.0;
  const shieldBreakMul = Math.max(weaponBreak, skillBreak, attacker.shieldBreakMul);
  const ignoresCrystal = shieldBreakMul >= CRYSTAL_BREAK_THRESHOLD
    || attacker.flags.weaponId === 204
    || source === DamageSource.ENVIRONMENT;
  const crystalMul = target.crystalArmor && !ignoresCrystal ? CRYSTAL_ARMOR_MUL : 1.0;
  const preShield = afterElement * crystalMul;
  let shieldDamage = 0;
  let shieldBroken = false;
  let carry = preShield;
  if (target.shield > 0) {
    shieldDamage = r2(preShield * shieldBreakMul);
    if (shieldDamage >= target.shield) {
      shieldBroken = true;
      carry = (shieldDamage - target.shield) / shieldBreakMul;
    } else {
      carry = 0;
    }
  }
  steps.push({
    step: '4 破盾', value: r2(carry),
    detail: target.shield > 0
      ? `护盾 ${target.shield};晶甲系数 ×${crystalMul};破盾伤害 = ${r2(preShield)} × ${r2(shieldBreakMul)} = ${shieldDamage} → ${shieldBroken ? `击破,溢出折算 ${r2(carry)} 转入 HP` : '未破,HP 免伤'}`
      : `无护盾;晶甲系数 ×${crystalMul}(破盾倍率 ${r2(shieldBreakMul)} ${ignoresCrystal ? '≥3.0 无视晶甲' : '<3.0 被晶甲削减'})`,
  });

  /* 5 暴击 */
  const critRate = Math.min(1.0, Math.max(0, attacker.critRate + (skill ? skill.critBonus : 0)));
  const critRolled = input.critRoll < critRate;
  const critMul = critRolled ? Math.min(attacker.critDmg, MAX_CRIT_DMG) : 1.0;
  const afterCrit = carry * critMul;
  steps.push({
    step: '5 暴击', value: r2(afterCrit),
    detail: `critRate=${r2(critRate)} roll=${r2(input.critRoll)} → ${critRolled ? `暴击 ×${r2(critMul)}` : '未暴击 ×1'}`,
  });

  /* 6 减伤:护甲递减曲线 + 受击方词条减伤 + 外部乘区 */
  const mitigationMul = ARMOR_K / (ARMOR_K + effectiveDef);
  const keywordMul = 1 - target.dmgReduce;
  const finalDamageRaw = afterCrit * mitigationMul * keywordMul * externalMul * target.takenMul;
  /* 护盾未破时 HP 完全免伤;幽灵泡泡/无敌墙 takenMul=0 时整段归零 */
  let finalDamage: number;
  if (target.takenMul === 0) finalDamage = 0;
  else if (target.shield > 0 && !shieldBroken) finalDamage = 0;
  else finalDamage = Math.round(Math.max(MIN_DAMAGE, finalDamageRaw));
  steps.push({
    step: '6 减伤', value: finalDamage,
    detail: `DEF ${r2(effectiveDef)} → 护甲系数 ${r2(mitigationMul)}(递减曲线,趋近 0 不归零);词条减伤 ${r2(target.dmgReduce)} → ×${r2(keywordMul)};外部 ×${externalMul};易伤 ×${target.takenMul} → 未取整 ${r2(finalDamageRaw)}`,
  });

  /* 7 反伤:受击方反伤倍率(728 = 1.50)作用于 3 格内攻击者。
     ⚠️ 本函数**只算不施加**(纯函数没有攻击者档案)。施加点是编排层的**两条**
     伤害通道,`result.reflectDamage` 是它们唯一取数处:
     ``` 
     PvP   WorldSim.attackPlayerAuthorized  → vitals.applyDamage(attackerId, result.reflectDamage)
     怪打人 WorldSim.resolveMobStrikes       → damageMob(attackerId, reflectFrom(玩家 reflectMul, applied).reflectDamage)
     ```
     第六轮实测(修前):这两处**都没有**这一行 ⇒ 728 反伤甲在生产里等于不存在
     (`reflectDamage` 只在单测里被读过)。判据:`tests/WS-FND-118` FND118-5/6。 */
  const reflectDamage = r2(finalDamage * target.reflectMul);
  steps.push({
    step: '7 反伤', value: reflectDamage,
    detail: `实际承伤 ${finalDamage} × 反伤倍率 ${r2(target.reflectMul)} = ${reflectDamage}(作用半径 ${REFLECT_RADIUS} 格)`,
  });

  /* 8 击退冲量 */
  const wKnock = weapon ? weapon.knockback : DEFAULT_UNARMED_KNOCKBACK;
  const skKnock = skill ? skill.knockbackMul : 1.0;
  const knockbackImpulse = r2((wKnock * attacker.knockbackMul * skKnock) / Math.max(target.mass, 0.1));
  steps.push({
    step: '8 击退', value: knockbackImpulse,
    detail: `${wKnock} 基础击退 × ${r2(attacker.knockbackMul)} 武器倍率 × ${skKnock} 技能倍率 ÷ ${target.mass} 质量 = ${knockbackImpulse} 格/秒`,
  });

  return {
    targetId: target.id,
    base: r2(base),
    levelMul: r2(levelMul),
    weaponMul,
    elementMulValue: eMul,
    afterElement: r2(afterElement),
    flatPen: r2(flatPen),
    pctPen: r2(pctPen),
    effectiveDef: r2(effectiveDef),
    crystalMul,
    shieldBreakMul: r2(shieldBreakMul),
    shieldDamage,
    shieldBroken,
    critRolled,
    critRate: r2(critRate),
    critMul: r2(critMul),
    mitigationMul: r2(mitigationMul),
    takenMul: target.takenMul,
    externalMul,
    finalDamage,
    reflectDamage,
    knockbackImpulse,
    dodged: false,
    outOfReach: false,
    source,
    float: floatText(finalDamage, critRolled, shieldBroken, shieldDamage),
    steps,
  };
}

/**
 * 反伤独立入口:受击方是 728 反伤甲时,把承伤折算回攻击者。
 * 与 computeDamage 第 7 步数值一致,便于双向同步与断言。
 */
export function reflectFrom(
  defenderReflectMul: number,
  incomingFinalDamage: number,
): { reflectDamage: number; radius: number } {
  return { reflectDamage: r2(incomingFinalDamage * defenderReflectMul), radius: REFLECT_RADIUS };
}

/* ───────────────────────────── 伤害数字飘字规则 ───────────────────────────── */

export function floatText(
  damage: number,
  crit: boolean,
  shieldBroken: boolean,
  shieldDamage: number,
): FloatSpec {
  if (damage <= 0 && shieldDamage <= 0) {
    return { text: '免疫', color: FloatColor.NULLIFIED, sizeScale: 0.9 };
  }
  const color = crit ? FloatColor.CRIT : shieldDamage > 0 ? FloatColor.SHIELD : FloatColor.NORMAL;
  const magnitude = Math.log10(Math.max(damage, 1) + 1);
  const sizeScale = crit
    ? r2(1.0 + Math.min(0.80, magnitude * 0.22))
    : r2(1.0 + Math.min(0.40, magnitude * 0.12));
  const prefix = shieldBroken ? '破盾!' : '';
  return { text: `${prefix}${damage}`, color, sizeScale };
}

export function reflectFloat(damage: number): FloatSpec {
  return { text: `-${damage}`, color: FloatColor.REFLECT, sizeScale: 1.15 };
}

export function healFloat(hp: number): FloatSpec {
  return { text: `+${hp}`, color: FloatColor.HEAL, sizeScale: 1.0 };
}

/* ───────────────────────────── 纯函数式应用 ───────────────────────────── */

export interface AppliedDamage {
  target: TargetProfile;
  result: DamageResult;
  /** 目标是否被本次攻击击倒(HP 归零) */
  downed: boolean;
  /**
   * 击破护盾后的护盾余量(**只读回音**)。
   *
   * ⚠️ 第六轮实测:它在 `server/**` 里**没有消费者**(只有测试读它)。不删的理由:
   * 它是「这一刀把盾打剩多少」的唯一出处,删掉会让测试自己再算一遍;
   * 但它**不是**任何一条玩法规则的执行点 —— 已登记在 `combat/wiring_ledger.ts`
   * (`AppliedDamage.shieldLeft`,`RESERVED`)。
   */
  shieldLeft: number;
}

/**
 * 把**已经算好**的伤害落在一份受击方档案上。
 *
 * ⚠️ 两件它**刻意不做**的事(第六轮实测把它们误读成「被丢了」):
 * ``` 
 * 第 7 步反伤  结果只在 `result.reflectDamage` 里 ⇒ 由编排层施加(见 computeDamage 第 7 步注释)
 * shieldLeft   只是回音 ⇒ 没有生产读者(登记在 wiring_ledger)
 * ```
 * 本函数是**纯**的:它拿不到攻击者,施加反伤所需的攻击者档案不在签名里。
 * 「把它丢在纯函数里」与「让纯函数凭空造一个攻击者」都是错的,所以施加点在
 * `WorldSim` 的两条伤害通道(判据:`tests/WS-FND-118` FND118-5/6)。
 */
export function applyDamage(target: TargetProfile, result: DamageResult): AppliedDamage {
  if (result.dodged || result.outOfReach) {
    return { target: { ...target }, result, downed: false, shieldLeft: target.shield };
  }
  const shieldLeft = result.shieldBroken ? 0 : Math.max(0, target.shield - result.shieldDamage);
  const hp = Math.max(0, target.hp - result.finalDamage);
  return { target: { ...target, hp, shield: shieldLeft }, result, downed: hp <= 0, shieldLeft };
}
/**
 * PvP 授权判定(D3)—— **纯函数**,本仓 PvP 的唯一判据。
 *
 * ## 为什么必须是一个具名判定,而不是各调用方 `if (pvpOn)`
 *
 * `docs/DAMAGE-LOOP.md` D3 的两半里,这一半最容易被写成散落的布尔判断:
 * ```
 * 房间层  if (!pvp) 拒绝
 * 结算层  if (!pvp) return
 * 反伤     if (!pvp) 跳过
 * ⇒ 三处各写一遍,改一处就漏两处(本仓陷阱 31/41 的原形)
 * ```
 * ⇒ 判定收在这里,返回**结构化的理由**(不是布尔):「为什么没打中」要能进回执。
 *
 * ## 三档结论
 *
 * | 输入 | allowed | reason |
 * | :--- | :---: | :--- |
 * | 自己打自己 | ✗ | `SELF` |
 * | 房间 PvP 开关为关 | ✗ | `PVP_OFF` |
 * | 空 id / 开关缺失 | ✗ | `PVP_NO_TARGET` / `PVP_OFF`(fail-closed) |
 *
 * ⚠️ **fail-closed**:`pvpEnabled` 缺省即关。D3 之前的行为是「玩家之间根本
 * 打不到」(没有入口),所以「缺省关」与修前语义一致 —— 反过来(缺省开)
 * 会让每个已有房间一上线就变成可互殴。
 */
export const PVP_REJECT = {
  SELF: 'PVP_SELF',
  OFF: 'PVP_OFF',
  NO_TARGET: 'PVP_NO_TARGET',
} as const;

export function pvpVerdict(input: {
  pvpEnabled: boolean;
  attackerId: string;
  targetId: string;
}): { allowed: boolean; reason: (typeof PVP_REJECT)[keyof typeof PVP_REJECT] | null } {
  if (typeof input.targetId !== 'string' || input.targetId === '') {
    return { allowed: false, reason: PVP_REJECT.NO_TARGET };
  }
  if (input.attackerId === input.targetId) return { allowed: false, reason: PVP_REJECT.SELF };
  if (input.pvpEnabled !== true) return { allowed: false, reason: PVP_REJECT.OFF };
  return { allowed: true, reason: null };
}

export function allyPrankHit(target: TargetProfile): DamageResult {
  return {
    targetId: target.id, base: 0, levelMul: 1, weaponMul: 1, elementMulValue: 1, afterElement: 0,
    flatPen: 0, pctPen: 0, effectiveDef: 0, crystalMul: 1, shieldBreakMul: 1, shieldDamage: 0,
    shieldBroken: false, critRolled: false, critRate: 0, critMul: 1, mitigationMul: 1,
    takenMul: target.takenMul, externalMul: 1, finalDamage: 0, reflectDamage: 0,
    knockbackImpulse: PRANK_HAMMER_KNOCKBACK, dodged: false, outOfReach: false,
    source: DamageSource.PRANK,
    float: { text: '0', color: FloatColor.NORMAL, sizeScale: 1.0 },
    steps: [{ step: '整蛊命中', value: 0, detail: '对队友 0 伤害,固定 8 格/秒击退冲量' }],
  };
}

/* ───────────────────────────── DoT / 灼烧 ───────────────────────────── */

export interface DotTask {
  key: string;
  targetId: string;
  element: Element;
  dps: number;
  remainSec: number;
}

export function makeDot(
  targetId: string,
  dot: { element: Element; dps: number; sec: number },
  key: string,
): DotTask {
  return { key, targetId, element: dot.element, dps: dot.dps, remainSec: dot.sec };
}

/* ★ 第十二轮(tick 改 32Hz 后暴露的真回归):DoT 的**余量与入账都不按帧取整**。
 *
 * ## 缺陷(V1 实测)
 *
 * 旧写法 `const remainSec = r2(task.remainSec - used);` —— 每帧把余量截到 2 位小数。
 * 帧长是 0.01s 的整数倍时无损(20Hz `dt = 0.05`);32Hz 的 `dt = 0.03125`
 * **不是** 0.01 的整数倍 ⇒ 每帧只记走 0.03,余量虚高 0.00125s/帧。
 * 同一把 713(`dot = 8/s × 3s`)实测:
 * ```text
 * 20Hz  dt = 0.05     ⇒  60 帧 / 总伤害 24.00
 * 32Hz  dt = 0.03125  ⇒ 100 帧 / 总伤害 24.99,任务多活 0.12s
 * ```
 * ⇒ **总伤害随 tick 率变**,而设计值是 `dps × 秒`(时长语义不许随帧率漂)。
 *
 * ## 口径
 * ```text
 * 余量  只减不取整(内部账本,不是给人看的读数)
 * 入账  dps × elapsed(同样不按帧取整)
 * ```
 * 取整若需要,归**展示 / 回执**层 —— 把 `r2` 压在账本上等于每帧改时长。
 * ⚠️ 收敛必须干净:余量进 `DOT_EPS` 以内一律记 0,否则
 *   `4 - 80 × 0.05` 这类浮点尾差会让任务多跑一帧「近 0 伤害」的跳。
 */
const DOT_EPS = 1e-9;

export function tickDot(task: DotTask, dt: number): { task: DotTask; damage: number; expired: boolean } {
  const remainBefore = Math.max(0, task.remainSec);
  const elapsed = Math.min(Math.max(0, dt), remainBefore);
  const remainRaw = remainBefore - elapsed;
  const expired = remainRaw <= DOT_EPS;
  return {
    task: { ...task, remainSec: expired ? 0 : remainRaw },
    damage: task.dps * elapsed,
    expired,
  };
}

/* ───────────────────────────── 技能命中解析(713/716/718/723) ───────────────────────────── */

export interface SkillHitPlan {
  /** 每个结算帧的偏移秒数(0 或 delaySec 表示立即) */
  ticks: number[];
  /** 每帧伤害倍率 */
  perTickMul: number;
  /** 是否带预警 */
  telegraphSec: number;
  /** 命中区域描述 */
  area: string;
  /** 总伤害倍率(段数 × 每段) */
  totalMul: number;
}

export function planSkillHits(skill: SkillDef): SkillHitPlan {
  const hits = Math.max(1, skill.hits);
  const interval = skill.tickSec > 0 ? skill.tickSec : 0;
  const ticks: number[] = [];
  for (let i = 0; i < hits; i += 1) ticks.push(r2(skill.delaySec + i * interval));
  let area: string;
  if (skill.shape === 'RECT') area = `${r2(skill.range)}×${r2(skill.radius * 2)} 矩形`;
  else if (skill.shape === 'LINE') area = `${r2(skill.range)} 格直线(宽 ${r2(skill.radius * 2)})`;
  else if (skill.shape === 'AREA') area = String(skill.extras.areaSize ?? `半径 ${r2(skill.radius)}`);
  else if (skill.shape === 'CONE') area = `${skill.extras.coneDeg ?? 45}° 扇形(射程 ${r2(skill.range)})`;
  else if (skill.shape === 'SELF' || skill.shape === 'HOLD') area = `自身(半径 ${r2(skill.radius)})`;
  else area = `半径 ${r2(skill.radius)} 圆`;
  return {
    ticks,
    perTickMul: skill.damageMul,
    telegraphSec: skill.telegraphSec,
    area,
    totalMul: r2(skill.damageMul * hits),
  };
}

/* ────────────────── 技能时序(第七轮 P2:telegraphSec / tickSec 的落点)────────────────── */

/**
 * 一次技能施放的**时序**(纯数据)。
 *
 * ## 为什么需要它(第七轮 P2)
 *
 * `planSkillHits` 一直返回 `ticks` / `telegraphSec`,但编排层只读了
 * `ticks.length`(段数)与 `area`,**时序两半都被丢掉** ⇒ 716 箭雨的
 * 「每 0.5 秒 0.55 倍率,共 6 段」在**同一帧**全部结算(实测 3.3 倍率瞬发),
 * 718 的「1 秒地面预警」也从来没有前摇。段数对、节奏错 —— 数值上像,
 * 玩起来完全不是那个东西。
 *
 * ## 口径
 *
 * `impactAtSec[i]` 是**第 i 段相对施法瞬间**的生效时刻,前摇已经加进去:
 *
 * | 技能 | 参数 | impactAtSec |
 * | :--- | :--- | :--- |
 * | 715 三连散射 | hits 3 / tick 0 / 无前摇 | `[0, 0, 0]` |
 * | 716 箭雨天降 | hits 6 / tick 0.5 / 无前摇 | `[0, 0.5, 1.0, 1.5, 2.0, 2.5]` |
 * | 718 陨石星落 | hits 1 / 无 tick / 前摇 1.0 | `[1.0]` |
 *
 * 段间距仍只由 `planSkillHits` 算(不在这里再写一遍 i × tickSec)。
 */
export interface SkillTiming {
  /** 前摇秒数:第一段生效前的地面预警时间(0 = 瞬发) */
  telegraphSec: number;
  /** 每段生效时刻(相对施法瞬间的秒数,含前摇) */
  impactAtSec: readonly number[];
}

export function skillTiming(skill: SkillDef): SkillTiming {
  const plan = planSkillHits(skill);
  const telegraphSec = Math.max(0, skill.telegraphSec);
  return { telegraphSec, impactAtSec: plan.ticks.map((t) => r2(telegraphSec + t)) };
}

/** 时序号差容限:防浮点在边界上抖动。 */
const SKILL_TICK_EPS = 1e-9;

/**
 * 施法后 `elapsedSec` 秒时**已经到期**的段下标(升序)。
 *
 * 编排层按此把「本帧该结算的段」挑出来,其余排队 —— 由此
 * 716 的 6 段分布在 2.5 秒里而不是同帧、718 的 1 秒前摇真的存在。
 * 判据:`impactAtSec[i] <= elapsedSec + ε`。
 */
export function dueSkillTicks(timing: SkillTiming, elapsedSec: number): number[] {
  const elapsed = Number.isFinite(elapsedSec) ? elapsedSec : 0;
  const out: number[] = [];
  timing.impactAtSec.forEach((t, i) => {
    if (t <= elapsed + SKILL_TICK_EPS) out.push(i);
  });
  return out;
}

/**
 * 「本段不落伤害」的零伤害结果(辅助技 / 前摇未到 / 多段未走完)。
 *
 * ## 为什么必须有它(第七轮 P2)
 *
 * 倍率为 0 的辅助技(717 治愈春风圈 / 720 落英幻境 / 721 绝对防御紫晶盾)
 * 修前**照样走 `computeDamage`**:`skillMul = 0` ⇒ 基础 0 ⇒ 第 6 步
 * `Math.max(MIN_DAMAGE, 0)` 把它抬成 **1 点真实伤害**,再经 `damageMob`
 * 落账 —— 于是「治疗 60 HP 的辅助技」会补刀、会挂灼烧、会结算击杀经验。
 * 1 点伤害在血条上看不见,在账上(击杀/DoT/DPS)却是真事件。
 *
 * ⇒ 辅助技不进伤害管线:返回本对象(`finalDamage = 0`、`source = SKILL`、
 * `steps` 写明原因),由编排层只施加 `healHp` / `stunSec` / `freezeSec`。
 */
export function skillZeroResult(target: TargetProfile, skill: SkillDef, detail: string): DamageResult {
  return {
    targetId: target.id, base: 0, levelMul: 1, weaponMul: 1, elementMulValue: 1, afterElement: 0,
    flatPen: 0, pctPen: 0, effectiveDef: 0, crystalMul: 1, shieldBreakMul: 1, shieldDamage: 0,
    shieldBroken: false, critRolled: false, critRate: 0, critMul: 1, mitigationMul: 1,
    takenMul: target.takenMul, externalMul: 1, finalDamage: 0, reflectDamage: 0,
    knockbackImpulse: 0, dodged: false, outOfReach: false, source: DamageSource.SKILL,
    float: { text: '0', color: FloatColor.NULLIFIED, sizeScale: 0.9 },
    steps: [{ step: `技能 ${skill.key}`, value: 0, detail }],
  };
}

/* ───────────────────────────── 治疗与护盾工具 ───────────────────────────── */

export function healTarget(target: TargetProfile, hp: number): { target: TargetProfile; healed: number } {
  const healed = Math.min(Math.max(0, hp), Math.max(0, target.maxHp - target.hp));
  return { target: { ...target, hp: target.hp + healed }, healed };
}

export function shieldPercent(target: TargetProfile): number {
  const maxShield = target.shieldMax > 0 ? target.shieldMax : target.shield;
  if (maxShield <= 0) return 0;
  return r2(target.shield / maxShield);
}

/**
 * 活态 NPC 快脑内核(8Hz):效用评分 + 有限状态机,纯确定性、零网络、零全局状态。
 *
 * 设计依据 `sword_magic_living_world_plan.md` §3.1(快脑)与 §3.3(经济守恒)。
 *
 * 边界(为什么这样切):
 *  - 内核只对 `LivingWorldStore`(持久化口径)与 `NpcWorldPort`(世界端口)编程,不 import world_sim、
 *    不碰网络与客户端;接线是第二波。端口的每个方法都在注释里写明「谁保证守恒」。
 *  - 时间 `nowMs` 与随机 `rng` 全部由调用方注入:内核里没有 `Date.now()` / `Math.random()`,
 *    同种子同输入 ⇒ 同一串状态(确定性回放是本项目的硬要求)。
 *  - 物品只有四个来源:出生物资(播种回调)、端口采集、端口掉落、配方产出;
 *    两个去处:合成输入、进食。内核里没有第五条路 —— 逐物品对账判据就是对这句话的断言。
 *
 * 写回规则(跨车道实测结论):
 *  - 繁衍车道出生的孩子,`state` 里只有 `breed`、没有 `brain`:快脑懒初始化 `state.brain`;
 *  - 写回永远先 `getNpc` 重读最新行,只替换 `state.brain`(并在其内部再合并一层),保留 `state` 其它键;
 *  - 等级 / 经验 / 职业不用缓存值覆盖,而是把「尚未写回的增量」叠加到最新行上,别的车道改过也不丢;
 *  - 读到 null(已归档)或 stage 为 RETIRED ⇒ 不写、退出模拟:`upsertNpc` 不看家谱表,
 *    写回一个已退隐的 NPC 会让它「复活」且再也归档不掉(`archiveNpc` 永远先报 ALREADY_ARCHIVED);
 *  - 动手改库存 / 调用世界之前同样先确认它还活着:否则世界已经消耗了资源点,物品却落进一个已归档的库存;
 *  - 只用 `getNpc / listNpcs / upsertNpc / npcItems / adjustNpcItem`,不开 `atomic`(它不可嵌套,
 *    宿主 / 繁衍车道很可能已经在事务里);多步库存变更(合成)自带反向补偿。
 *
 * 经验口径:采集 ⇒ RANGER、狩猎 ⇒ SWORDSMAN、合成 ⇒ 配方指定的职业(缺省 BLACKSMITH);
 * 同一笔经验同时累计个人与职业两项；原真出生继任已提交归零后，只有已确认的前任个人待写增量不再入新任账。
 */

import type { NpcDef } from './defs.ts';
import type { HarvestSettlement } from './harvest_scan.ts';
import type { OriginalIncumbentHuntContact, OriginalIncumbentHuntHold } from './hunt_scan.ts';
import { LIVING_NPC_FAR_DISTANCE, LIVING_NPC_FAR_RATE_HZ, LIVING_NPC_MAX_ACTIVE } from './livingworld_limits.ts';
import type { ItemStack, LivingWorldStore, NpcClassId, NpcRow, NpcStage } from './livingworld_types.ts';
import type { CommittedOrdinarySeatXp, LifeState, OriginalMarkedApprenticeWarmPin } from './npc_life.ts';
import type { NativeMixedBreedRoster } from './breed_driver.ts';
import type { OrdinaryNativeComponentStamp, OriginalBornExitProgress } from './npc_breed.ts';
import {
  NPC_CLASS_IDS,
  accrueClassXp,
  applyNpcXp,
  npcCumulativeXp,
  primaryClass,
  xpToNextLevel,
} from './npc_progression.ts';

type NpcClasses = Partial<Record<NpcClassId, number>>;

/* ═════════════════════ 常量 ═════════════════════ */

export const NPC_TICK_HZ = 8;
/** 每 tick 的模拟时长(毫秒)。快脑固定步长:一次 `tick` 恰好推进一步。 */
export const NPC_TICK_MS = 1000 / NPC_TICK_HZ;
/** 同一行为最短停留:防止效用分数在边界附近来回抖动(滞回的第一道闸)。 */
export const NPC_MIN_DWELL_MS = 4000;
/** 滞回的第二道闸:当前行为在重新评分时的加成,小于它的领先不足以让 NPC 改主意。 */
export const NPC_STICKINESS = 0.15;
/** 决策间隔:每个 NPC 最多每 500ms 重新评分一次(决策会查库存、问端口,比步进贵)。 */
export const NPC_THINK_MS = 500;
/**
 * 玩家搭话成功后的通常驻足时长(毫秒),再搭话从该次重新计时,不叠加。
 * 驻足期间不发起新行为,但尚在退避的成年居民可以沿现有目标离开。
 */
export const NPC_TALK_HOLD_MS = 8000;
/** 目标等级 − NPC 等级 ≥ 此值,且血量低于下一条,就必须逃回镇子安全半径内。 */
export const NPC_FLEE_LEVEL_GAP = 5;
export const NPC_FLEE_HP_RATIO = 0.4;
/** 写回节流:升级 / 位置漂移 ≥ NPC_PERSIST_DRIFT 格 / 每 NPC_PERSIST_INTERVAL_MS 才写。 */
export const NPC_PERSIST_INTERVAL_MS = 60000;
export const NPC_PERSIST_DRIFT = 8;
/** 漂移触发的写回之间的最小间隔:否则一个持续赶路的 NPC 每走 8 格就写一次(约每 3 秒)。 */
export const NPC_PERSIST_MIN_GAP_MS = 15000;
/** 被家点拴绳拴住者的活动半径(格,以家为圆心):孩子阶段恒被拴;`createNpcSim` 第三参 `leashAll` 为真时,实例里的成年人也被拴。 */
export const NPC_CHILD_HOME_RADIUS = 12;
/** 事件环形缓冲上限:日志类集合必须有界(判据钉住)。 */
export const NPC_EVENT_LOG_CAP = 64;
/** 每隔多少个 tick 重新划分一次近处 / 远处(1 秒):`players()` 每秒只问一次。 */
export const NPC_LOD_RECHECK_TICKS = NPC_TICK_HZ;
/**
 * 「够不着 / 已枯竭 / 太强」目标的回避环:容量与有效期都有界,过期自动忘掉(世界会变)。
 * 容量必须装得下「一整簇」够不着的目标(湖心 / 围墙里的一簇资源):容量小于簇 ⇒ 最早记下的被挤出环外,
 * NPC 又回头去撞它,永远轮不到岸上可采的资源(判据 FND209-23 钉住;曾取 4,簇一大就原地耗死)。
 */
export const NPC_AVOID_CAP = 16;
export const NPC_AVOID_TTL_MS = 60000;
/**
 * 「家点」(REST / CRAFT 的目标,同一个点)走不到而放弃后的冷却。家点没有 `refId`,进不了回避环;
 * 没有冷却时,放弃的下一次决策又把同一个家点设成目标,居民在凹口 / 闭合屋里每 ~5 秒放弃一次、原地循环(stuck 车道 M2)。
 * 冷却期内:REST 不再往家走,改走「无目标」的原地恢复(`actRest` 既有分支);CRAFT 不可用(必须走到家点才合成的旧语义不变)。
 * 取值与 `NPC_AVOID_TTL_MS` 同量级:世界会变(门被开、墙被拆),太长居民久不回家,太短等于没修;
 * 60 秒也够原地恢复体力(energy 由 0 回满约 40 秒),冷却结束时 REST 分数已落下去,PATROL / GATHER 早已接手。
 */
export const NPC_HOME_COOL_MS = 60000;
/** 血量地板:快脑里的 NPC 不会死(死亡与遗产是繁衍 / 慢脑车道的事),只会虚弱。 */
export const NPC_HP_FLOOR = 0.05;
/**
 * 成人 NPC 的「拴绳」:狩猎 / 采集目标必须落在以家为圆心这么多格之内(孩子,以及 `leashAll` 实例里的成年人,用 `NPC_CHILD_HOME_RADIUS`)。
 * 没有它,NPC 每次都挑「离自己最近」的资源点,沿着资源一路漂出家园:漂到玩家 48 格之外就被降级成
 * 摘要模拟,远近 LOD 的划分随之失真(判据 FND209-19 钉住)。24 = 与探测半径同量级,一个村子的地盘。
 */
export const NPC_WORK_LEASH = 24;

const NPC_WALK_STEP = 2.4 / NPC_TICK_HZ;
const NPC_RUN_STEP = 4 / NPC_TICK_HZ;
const NPC_ARRIVE_EPS = 0.6;
const NPC_PATROL_RADIUS = 14;
/** 比半格小，回到岗点时脚要在该格内。 */
const NPC_NIGHT_POST_EPS = 0.25;
/** 四个方向全被堵满这么多 tick ⇒ 放弃目标。 */
const NPC_STUCK_TICKS = 8;
/** 一直在动却离目标没有更近(沿墙打转)这么多 tick ⇒ 放弃目标(5 秒)。 */
const NPC_STALL_TICKS = 40;
const NPC_BEHAVIOR_TIMEOUT_MS = 60000;
const NPC_WEALTH_TARGET_ITEMS = 40;
/** 离拴绳边缘不足这么多格就不再向世界查询目标(查询半径太小没有意义,还白耗端口调用)。 */
const NPC_MIN_REACH = 1;
const NPC_GATHER_RANGE = 24;
const NPC_HUNT_RANGE = 24;
const NPC_THREAT_RANGE = 14;
const NPC_SOCIAL_RANGE = 24;
const NPC_SOCIAL_CONTACT_REACH = 2.5;
const NPC_HUNT_REACH = 1.6;
/** 只猎不比自己高出两级以上的魔物;更强的留给逃跑判据兜底。 */
const NPC_HUNT_MAX_LEVEL_GAP = 2;
/** 血量低于一半不出去打。 */
const NPC_HUNT_MIN_HP = 0.5;
const NPC_GATHER_XP = 12;
export const NPC_CRAFT_XP = 25;
const ORIGINAL_BORN_JAM_STAMP = '["craft_164",[[121,3]],[[164,1]],"BLACKSMITH"]';
const NPC_CRAFT_REACH = 1.5;
const NPC_CRAFT_WORK_MS = 2000;
const NPC_GATHER_PAUSE_MS = 600;
const NPC_HUNT_PAUSE_MS = 1500;
const NPC_EAT_GAP_MS = 1000;
/** 吃到饥饿度低于它就放下筷子。 */
const NPC_FULL_HUNGER = 0.25;
/** 摘要模拟每累计这么久的「在岗时间」,走一次真实端口采集。 */
const NPC_SUMMARY_WORK_MS = 20000;
const NPC_SUMMARY_MAX_MEALS = 6;

/* ═════════════════════ 世界端口 ═════════════════════ */

export interface NpcRecipe {
  recipeId: string;
  inputs: readonly ItemStack[];
  outputs: readonly ItemStack[];
  /** 合成给哪个职业记经验;缺省 BLACKSMITH。 */
  classId?: NpcClassId;
}

interface NpcGatherProbe {
  npcId: string;
  previousResourceId?: string;
}

type NativePursuit = Readonly<OriginalIncumbentHuntHold & { retained: boolean; ownerBound?: true }>;

interface NpcGatherTarget {
  resourceId: string;
  x: number;
  y: number;
  reservedFor?: string;
  replacedResourceId?: string;
  originalSeat?: string;
}

/**
 * 世界端口:快脑对世界的全部认知。每个方法标明「谁保证守恒」。
 * 内核对返回值一律只读、不缓存引用;坐标是格坐标(可为小数),`blocked` 收整数格坐标。
 */
export interface NpcWorldPort {
  /** 地图边长(格);NPC 不许出图。 */
  mapSize(): number;
  townCenter(): { x: number; y: number };
  /** 镇子安全半径:狩猎目标不许在其中,逃跑必须回到其中。 */
  townRadius(): number;
  /** 玩家位置:只用于 LOD 与社交,内核不改玩家。 */
  players(): readonly { id: string; x: number; y: number }[];
  /** 地形探针:true = 走不过去(墙 / 水)。 */
  blocked(x: number, y: number): boolean;
  /**
   * `exclude`:跳过这些 id(内核把够不着 / 刚枯竭的目标放进来,免得反复挑中它而挡住次近的)。
   * 返回的点必须在图内、且离 (x, y) 不超过 `maxDist`:内核对不合格的返回值一律拒收并计入 `badPortOutputs`。
   * 只有原生预约端口才提供本人证据；不明的旧预约不能被标为已替换。
   */
  nearestResource(
    x: number,
    y: number,
    maxDist: number,
    exclude?: readonly string[],
    probe?: NpcGatherProbe,
  ): NpcGatherTarget | null;
  /**
   * 采集:NPC 库存里「采集物」的**唯一**来源。调用即消耗世界资源点,
   * 守恒由**世界**保证(同一资源点不会被采两次);已枯竭 / 不存在 ⇒ 返回 null。
   */
  harvest(resourceId: string): ItemStack | null;
  /** Current in-flight native ordinary work only; not the legacy/far harvest port. */
  harvestOwnReservation?(
    npcId: string, x: number, y: number, resourceId: string, originalSeat?: string,
  ): HarvestSettlement;
  /** Existing near-child gathering, only when the actual native child core
   * supplies this port. Never an adult-seat or summary reservation. */
  bornChildGather?: {
    nearest(x: number, y: number, maxDist: number, exclude: readonly string[],
      probe: NpcGatherProbe, bornAtMs: number): NpcGatherTarget | null;
    harvest(npcId: string, x: number, y: number, resourceId: string,
      originalSeat: string, bornAtMs: number): HarvestSettlement;
  };
  /** Reject only a known other original child's live ticket in the old
   * coordinate-based hot-grown adult near path. Never selects or renews. */
  rejectsWrongBornAdultGather?(npcId: string, x: number, y: number, bornAtMs: number, resourceId?: string): boolean;
  /** 同 `nearestResource` 的约定(`exclude`、返回点必须在图内且在 `maxDist` 之内,`level` 必须是有限数)。 */
  nearestMob(
    x: number,
    y: number,
    maxDist: number,
    exclude?: readonly string[],
  ): { mobKey: string; x: number; y: number; level: number } | null;
  /** Current ordinary original near body only. No coordinate alias, alternate scan or new action. */
  nearestMobForActiveBody?(npcId: string, x: number, y: number, maxDist: number,
    exclude?: readonly string[]): ReturnType<NpcWorldPort['nearestMob']>;
  /** Read only the marked original pursuit at contact; never select or renew. */
  currentOriginalHuntTarget?(npcId: string, x: number, y: number, maxDist: number, mobKey: string,
    ticket: OriginalIncumbentHuntHold): OriginalIncumbentHuntContact;
  /**
   * 狩猎:结算一场战斗。`drops` 是 NPC 库存里「战利品」的**唯一**来源,守恒由**世界**保证
   * (掉落表与魔物的生死在世界手里);失败 ⇒ `won=false`、`drops` 为空。
   */
  hunt(
    mobKey: string,
    npcLevel: number,
    hpRatio: number,
  ): { won: boolean; drops: ItemStack[]; xp: number; hpLossRatio: number };
  /**
   * 配方表:合成时由**内核**扣 inputs、加 outputs,守恒由**内核**保证(先查够料、
   * 逐项变更、任一步失败反向补偿);「成品出现」只可能来自这张表。
   * inputs 为空的配方 = 凭空造物,内核一律拒绝。
   */
  recipes(): readonly NpcRecipe[];
  /**
   * 进食回复量(0 = 不能吃)。内核不写死任何物品 id;吃掉的那 1 件由**内核**从库存扣除并记入对账。
   */
  foodValue(itemId: number): number;
}

/* ═════════════════════ 行为与需求 ═════════════════════ */

export type NpcBehaviorId = 'CRAFT' | 'EAT' | 'FLEE' | 'GATHER' | 'HUNT' | 'PATROL' | 'REST' | 'SOCIAL';

/** 按字典序排列:「平手取字典序」靠遍历顺序,不靠对象键序。拾取战利品并入狩猎结算(掉落立即入库)。 */
export const NPC_BEHAVIOR_IDS: readonly NpcBehaviorId[] = [
  'CRAFT', 'EAT', 'FLEE', 'GATHER', 'HUNT', 'PATROL', 'REST', 'SOCIAL',
];

/**
 * 需求向量,全部在 [0,1]。方向各不相同,按名字读:
 * hpRatio 1 = 满血;hunger 1 = 饿到极限;energy 1 = 精力充沛;
 * wealth 1 = 库存充裕;goalProgress 1 = 即将升级;socialNeed 1 = 极度孤独。
 */
export interface NpcNeeds {
  hpRatio: number;
  hunger: number;
  energy: number;
  wealth: number;
  goalProgress: number;
  socialNeed: number;
}

/** `state.brain` 的落库形状:只放会随时间变化、重启后值得续上的东西(目标 / 计时器不落库,重启后重新决策)。 */
export interface NpcBrainState {
  v: 1;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  hp: number;
  hunger: number;
  energy: number;
  social: number;
  behavior: NpcBehaviorId;
}

export interface NpcScoreContext {
  stage: NpcStage;
  /** 身在镇外,且附近有够得上逃跑门槛(等级差 ≥ NPC_FLEE_LEVEL_GAP)的强敌;血量条件由评分自己判。 */
  threatened: boolean;
  canEat: boolean;
  canGather: boolean;
  canHunt: boolean;
  canCraft: boolean;
  canSocial: boolean;
  /** 主职业是战斗职业:更爱狩猎。 */
  combatBias: boolean;
}

export interface BehaviorScore {
  id: NpcBehaviorId;
  score: number;
}

/**
 * 给每个行为打效用分(纯函数)。分数 ≤ 0 视为「此刻不可用」。
 * 公式刻意朴素:疲劳折扣 `(0.4 + 0.6·energy)` 让精力见底时 REST 压过 GATHER / HUNT / CRAFT;
 * 受伤折扣 `(0.5 + 0.5·hp)` 让带伤的 NPC 先休息而不是接着干活;REST 的血量项权重取 1.5:
 * 血量落到逃跑线(0.4)以下时休息分 ≥ 0.65,压过巡逻 0.3 与采集 / 合成的上限,
 * 否则「刚逃进镇子、血还没回」的 NPC 会因巡逻分略高而转身走回危险处;
 * FLEE 取 10 是「压倒一切」而不是效用量级,且血量必须**严格小于**逃跑线才逃。
 */
export function scoreBehaviors(n: NpcNeeds, c: NpcScoreContext): BehaviorScore[] {
  const tired = 0.4 + 0.6 * n.energy;
  const fit = 0.5 + 0.5 * n.hpRatio;
  const poor = 1 - n.wealth;
  const child = c.stage === 'CHILD';
  return [
    { id: 'CRAFT', score: c.canCraft && !child ? 0.7 * tired * fit : 0 },
    { id: 'EAT', score: c.canEat && n.hunger >= 0.5 ? 0.4 + (n.hunger - 0.5) * 2 : 0 },
    { id: 'FLEE', score: c.threatened && n.hpRatio < NPC_FLEE_HP_RATIO ? 10 : 0 },
    { id: 'GATHER', score: c.canGather ? (0.5 + 0.3 * poor) * tired * fit : 0 },
    {
      id: 'HUNT',
      score: c.canHunt && !child ? (0.45 + 0.3 * poor) * n.hpRatio * tired + (c.combatBias ? 0.2 : 0) : 0,
    },
    { id: 'PATROL', score: 0.3 },
    { id: 'REST', score: Math.max(0, (1 - n.energy) * 1.2 + (1 - n.hpRatio) * 1.5 - 0.25) },
    { id: 'SOCIAL', score: c.canSocial ? n.socialNeed * 0.9 : 0 },
  ];
}

/**
 * 选行为:先按行为 id 字典序排序,再用**严格大于**取最大 ⇒ 平手一律取字典序小者,
 * 与入参顺序无关;当前行为享受 `stickiness` 加成(滞回)。全部不可用 ⇒ `null`。
 */
export function chooseBehavior(
  scores: readonly BehaviorScore[],
  current: NpcBehaviorId | null,
  stickiness: number,
): NpcBehaviorId | null {
  const sorted = [...scores].sort((a, b) => cmpStr(a.id, b.id));
  let best: NpcBehaviorId | null = null;
  let bestScore = 0;
  for (const s of sorted) {
    const v = s.score + (s.id === current ? stickiness : 0);
    if (s.score > 0 && v > bestScore) {
      best = s.id;
      bestScore = v;
    }
  }
  return best;
}

/* ═════════════════════ 小工具 ═════════════════════ */

/** 不用 `localeCompare`:它随区域设置变,会破坏确定性。 */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function bump<K extends string | number>(rec: Record<K, number>, key: K, n: number): void {
  rec[key] = (rec[key] ?? 0) + n;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** FNV-1a 32 位:确定性哈希(判据与 `stateHash` 共用),不依赖运行环境。 */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 端口 / 回调交来的东西不信任:不是对象(undefined / null)也算非法叠,而不是让 `s.itemId` 抛 TypeError。 */
function isStack(s: ItemStack): boolean {
  return typeof s === 'object' && s !== null && Number.isSafeInteger(s.itemId) && Number.isSafeInteger(s.count) && s.count > 0;
}

/** 用 id 哈希在圆内确定性取点:不耗 rng,孩子懒初始化与休息点都用它,同一个 NPC 永远落在同一处。 */
function scatterAround(id: string, cx: number, cy: number, radius: number): { x: number; y: number } {
  const h = fnv1a(id);
  const ang = ((h & 0xffff) / 0xffff) * Math.PI * 2;
  const rad = (((h >>> 16) & 0xffff) / 0xffff) * radius;
  return { x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad };
}

/** 读 `state.brain`;缺失或任何字段不合法 ⇒ `null`(调用方走懒初始化,不信任坏数据)。 */
export function readBrain(state: Record<string, unknown>): NpcBrainState | null {
  const b = state.brain;
  if (!isRecord(b) || b.v !== 1) return null;
  const num = (k: string): number | null => (typeof b[k] === 'number' && Number.isFinite(b[k]) ? (b[k] as number) : null);
  const x = num('x'), y = num('y'), homeX = num('homeX'), homeY = num('homeY');
  const hp = num('hp'), hunger = num('hunger'), energy = num('energy'), social = num('social');
  if (x === null || y === null || homeX === null || homeY === null) return null;
  if (hp === null || hunger === null || energy === null || social === null) return null;
  const behavior = NPC_BEHAVIOR_IDS.find((id) => id === b.behavior) ?? 'PATROL';
  return {
    v: 1, x, y, homeX, homeY,
    hp: clamp01(hp), hunger: clamp01(hunger), energy: clamp01(energy), social: clamp01(social),
    behavior,
  };
}

/* ═════════════════════ 对外视图 / 事件 / 统计 ═════════════════════ */

export interface NpcAgentView {
  npcId: string;
  stage: NpcStage;
  level: number;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  behavior: NpcBehaviorId;
  mode: 'NEAR' | 'FAR';
  needs: NpcNeeds;
}

/** Spatial proof from an actual loaded, live agent. No inventory or display fallback. */
export type NpcActiveBody = Readonly<Pick<NpcAgentView, 'npcId' | 'stage' | 'x' | 'y'>>;

export interface NpcSimEvent {
  type: 'LEVEL_UP' | 'REACHED_30' | 'REACHED_60';
  npcId: string;
  atMs: number;
  level: number;
}

export interface NpcSimStats {
  ticks: number;
  nearSteps: number;
  farSteps: number;
  harvests: number;
  /** 其中由摘要模拟(远处)完成的采集次数。 */
  farHarvests: number;
  hunts: number;
  huntWins: number;
  crafts: number;
  meals: number;
  behaviorSwitches: number;
  persists: number;
  /** 端口给出了非法物品叠 / 数值(非正整数等),内核拒收并计数,而不是让坏数据进库存。 */
  badPortOutputs: number;
  eventsEmitted: number;
  /** 对账用:内核自己记的流水,与世界的出货记录、库存终值做三方核对。键集合受物品 / 配方全集约束。 */
  harvested: Record<number, number>;
  dropped: Record<number, number>;
  eaten: Record<number, number>;
  craftRuns: Record<string, number>;
}

export interface NpcLoadReport {
  roomId: string;
  loaded: number;
  /** 超过人口硬帽、被挡下的活跃 NPC 数量。 */
  blocked: number;
  blockedIds: string[];
  /** RETIRED 不加载(也不占名额)。 */
  retired: number;
}

export type HotAdultCraftCompletion = Readonly<{
  roomId: string;
  birthNpcId: string;
  bornAtMs: number;
  recipeId: 'craft_164';
  finishedAtMs: number;
}>;

/** Current cold-loaded original birth identity, private to the native
 * exit checkpoint. Never a warm growth, component, work or role mark. */
export type OrdinaryColdBornExitIdentity = Readonly<{
  roomId: string; birthNpcId: string; bornAtMs: number; personKey: string;
}>;

export interface NpcSim {
  /** (重新)加载一个房间:只加载 CHILD + ADULT,超过硬帽只取 npcId 字典序前 N 个。会先写回已加载者。 */
  load(roomId: string, nowMs: number): NpcLoadReport;
  /** A selected native child's unresolved meal blocks its generic reload or
   * terminal flush, not another healthy resident's original tick. */
  hasUnconfirmedOriginalChildMeal?(room: string): boolean;
  /** Only the native original adult final bite, never another old meal. */
  hasUnconfirmedOriginalAdultFinalBite?(room: string, npcId?: string): boolean;
  hasUnconfirmedOriginalMarkedApprentice?(room:string,npcId?:string):boolean;
  hasUnconfirmedOriginalMarkedJam?(room:string,npcId?:string):boolean;
  /** Current known warm predecessor only; undefined means no loaded body. */
  pinOriginalMarkedApprenticeProgress?(row:NpcRow,life:Readonly<LifeState>):OriginalMarkedApprenticeWarmPin|null|undefined;
  /** Only the native child roster can append once without reloading the already-proven bodies. */
  appendOrdinaryNewborn?(
    roomId: string, nowMs: number, kept: readonly string[], newbornId: string,
    originalBrainOf: (row: NpcRow) => NpcBrainState | null,
  ): boolean;
  /** Internal checkpoint draft of already-earned progress for the exact
   * original born person, not an exit decision or a public XP grant. */
  pinOriginalBornExitProgress?(row: NpcRow): Readonly<{
    progress: OriginalBornExitProgress; current(): boolean; coldLoaded?: true;
  }> | null | undefined;
  /** Remove just the proven retired adult; never enter a new body or flush a survivor. */
  removeOrdinaryRetired?(
    roomId: string, retiredId: string, kept: readonly string[], confirmsArchive: (bornAtMs: number) => boolean,
  ): boolean;
  /** One roster publication can contain two independently confirmed original retirements. */
  removeOrdinaryRetiredPair?(
    roomId: string, retired: readonly [string, string], kept: readonly string[],
    confirmsArchive: (npcId: string, bornAtMs: number) => boolean,
  ): boolean;
  /** Install one proven newborn and remove one genuine retirement in one memory projection only. */
  exchangeOrdinaryRetiredForNewborn?(
    roomId: string, nowMs: number, proof: NativeMixedBreedRoster, kept: readonly string[],
    confirmsArchive: (npcId: string, bornAtMs: number) => boolean,
    confirmsNewborn: () => boolean,
    originalBrainOf: (row: NpcRow) => NpcBrainState | null,
  ): boolean;
  /** 推进一个 8Hz tick。`nowMs` 必须是调用方的单调时间,`rng` 是调用方注入的随机源。 */
  tick(nowMs: number, rng: () => number): void;
  /**
   * 玩家搭话成功:从 `nowMs` 起设置通常驻足期 `NPC_TALK_HOLD_MS`。再次搭话重新计时,不阻断已开始的成年退避。
   * 没有这个居民 ⇒ `false` 且什么都不改。
   */
  engage(npcId: string, nowMs: number): boolean;
  /** 仅接收普通子代调度器在原走动名册更新后读到的已提交成年；不写档或重载。 */
  projectCommittedChildAdult(room: string, birthNpcId: string, confirmed?: (bornAtMs: number) => boolean): void;
  /** 原出生继任或另经实际原学徒根正读的本房成年席位已提交回执；不写档或重载。 */
  projectCommittedOrdinarySeatXp(progress: CommittedOrdinarySeatXp): void;
  /** 把所有已加载 NPC 的进度写回(关服 / 换房前调用)。 */
  flush(nowMs: number): void;
  agentViews(omitHeldOriginalAdult?: true): NpcAgentView[];
  activeBodyOf(npcId: string): NpcActiveBody | null;
  /** Internal load-time modular identity; does not authorize a viewer. */
  pinOriginalOrdinaryComponentBody?(npcId: string): Readonly<{
    stamp: OrdinaryNativeComponentStamp; stage: 'CHILD' | 'ADULT'; current(): boolean;
  }> | null;
  /** 仅普通子代内核原以 CHILD 载入、已成年且仍有实际身体的同一出生 ID。 */
  hotAdultBirthBodyOf(room: string, npcId: string): NpcActiveBody | null;
  /** Native child hook seals only results from its fully successful attached tick. */
  acceptHotCraftFrame?(room: string, nowMs: number): void;
  hotAdultCraftCompletionOf?(room: string, npcId: string): HotAdultCraftCompletion | null;
  stats(): NpcSimStats;
  /** 取走并清空待处理事件(最多 `NPC_EVENT_LOG_CAP` 条,溢出丢最旧的)。 */
  drainEvents(): NpcSimEvent[];
  /** 内部集合规模:判据用它钉住「没有无界增长」。 */
  internalSizes(): { agents: number; events: number; maxAvoid: number };
  /** 内存状态的确定性哈希(位置 / 需求 / 行为 / 等级 / 经验)。 */
  stateHash(): string;
}

/* ═════════════════════ 内核 ═════════════════════ */

interface Target {
  x: number;
  y: number;
  /** 资源点 id / 魔物 key / 玩家 id;巡逻、回镇等无引用目标为 null。 */
  refId: string | null;
  /** 仅采集目标，用于核对起初是否真由本人预订。 */
  gatherReservedFor?: string;
  /** Original incumbent at the decision, private and never written to the save. */
  gatherOriginalSeat?: string;
  /** 临时夜岗路，不是岗位回执，也不写进脑存档。 */
  nightPost?: true;
}

/** Optional route for a sealed adult roster. It supplies a point, never
 * coordinates to write into a body. Only the original near PATROL can report
 * arrival. Other behaviors, holds and far simulation do not count. */
export interface ResidentPath {
  next(body: NpcActiveBody): Readonly<{ x: number; y: number }> | null;
  arrived(body: NpcActiveBody): void;
}

type NightWatch = Readonly<{ npcId: string; x: number; y: number; isNight: () => boolean | null }>;

/** 原生适配器只为这一次原恐惧查询核被玩家挡下的实物；不选猎物或推进退避。 */
export type NpcGuardedThreatRead = (
  query: Readonly<{ npcId: string; x: number; y: number; maxDist: number; npcLevel: number; levelGap: number }>,
  readOriginal: () => boolean,
) => boolean;

type ArrivalEntry = boolean | 'CRAFT_HOME' | 'SOCIAL_CONTACT' | 'GATHER_FOOT';

interface AvoidEntry {
  id: string;
  untilMs: number;
}

interface Agent {
  npcId: string;
  /** 只在原生子代装载行有前向出生证时记本人；不是席位、名字或床。 */
  confirmedBirthNpcId: string | null;
  name: string;
  stage: NpcStage;
  level: number;
  xp: number;
  classes: NpcClasses;
  /** 尚未写回的增量:写回时叠加到最新行上,而不是用缓存值覆盖。 */
  pendingXp: number;
  /** 非空表示整笔个人待写经验同属当前精确旧任；缺证或混任不删。 */
  pendingSeatLife: Readonly<LifeState> | null;
  /** Lifetime corresponding to this fast brain's last proven personal progress projection. */
  projectedSeatLife: Readonly<LifeState> | null;
  pendingClassXp: NpcClasses;
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  hp: number;
  hunger: number;
  energy: number;
  social: number;
  behavior: NpcBehaviorId;
  behaviorSinceMs: number;
  lastThinkMs: number;
  target: Target | null;
  /** 当前行为的这一轮干完了:下一次决策立刻重新评分(同一行为则换新目标)。 */
  done: boolean;
  waitUntilMs: number;
  /** 仅普通文件档本轮实到家工时，不落档；换目标或取消即作废。 */
  craftHomeWork: Readonly<{
    x: number; y: number; untilMs: number; recipeStamp?: string; openedUnderSeatLife?: Readonly<LifeState>;
    originalNamedPerson?: string|null;
  }> | null;
  stuckTicks: number;
  stallTicks: number;
  bestDist: number;
  avoid: AvoidEntry[];
  /** 家点(REST / CRAFT 的目标)放弃后的冷却截止时刻(毫秒,内核钟);0 = 没在冷却。见 `NPC_HOME_COOL_MS`。 */
  homeCoolUntilMs: number;
  nightPostRetryMs: number;
  mode: 'NEAR' | 'FAR';
  lastSummaryMs: number;
  /** 自上次远景摘要以来有未完成的退避;途中到达、放弃也不补算这段做工。 */
  summaryRetreated: boolean;
  /** 本次真的跑进安全圈，低血近景不为向圈外招呼而折返；不落档。 */
  shelteredAfterFlee: boolean;
  workAccumMs: number;
  lastPersistMs: number;
  persistedX: number;
  persistedY: number;
  levelUpDirty: boolean;
  /** 被玩家搭话后的通常驻足截止时刻(毫秒,内核钟);0 = 没被搭话。 */
  holdUntilMs: number;
  /** 真实驻足打断的原社交目标；只让恢复后的第一拍核续步，不落档。 */
  talkSocialTarget: Target | null;
  gone: boolean;
}

function newStats(): NpcSimStats {
  return {
    ticks: 0, nearSteps: 0, farSteps: 0, harvests: 0, farHarvests: 0, hunts: 0, huntWins: 0, crafts: 0, meals: 0,
    behaviorSwitches: 0, persists: 0, badPortOutputs: 0, eventsEmitted: 0,
    harvested: {}, dropped: {}, eaten: {}, craftRuns: {},
  };
}

/** 把一组叠按 itemId 合并;重复 id 的两叠必须按总量判断「够不够料」。 */
function mergeStacks(stacks: readonly ItemStack[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const s of stacks) m.set(s.itemId, (m.get(s.itemId) ?? 0) + s.count);
  return m;
}

/** 配方合法:有 id、有输入(空输入 = 凭空造物)、有输出,且每一叠都合法。 */
function validRecipe(r: NpcRecipe): boolean {
  return (
    typeof r.recipeId === 'string' && r.recipeId.length > 0 &&
    r.inputs.length > 0 && r.outputs.length > 0 &&
    r.inputs.every(isStack) && r.outputs.every(isStack)
  );
}

/**
 * 第三参 `opts.leashAll`(**整个内核实例**一刀切,不是逐人):严格为 `true` 时,实例里的成年人也被家点拴绳拴住
 * (巡逻 / 采集 / 社交都限在家点 `NPC_CHILD_HOME_RADIUS` 以内);缺省(不传 / `{}` / 非严格 `true`)⇒ 成年人恒不被拴,
 * 与没有这个参数之前逐位相同 —— 原居民内核不传它。孩子阶段(`stage === 'CHILD'`)恒被拴,与 `leashAll` 无关。
 * 它只管「离家多远」,不管「做什么」:合成 / 狩猎 / 逃跑仍只由 `stage === 'CHILD'` 决定,
 * 所以被拴的成年人照样合成、照样在绳内狩猎、照样逃跑。内核只读 `opts`,不改写它。
 */
export function createNpcSim(
  store: LivingWorldStore, port: NpcWorldPort,
  opts: {
    leashAll?: boolean;
    ordinaryCraftHomeRoom?: string;
    ordinaryGuardedThreat?: NpcGuardedThreatRead;
    nightWatch?: NightWatch;
    residentPath?: ResidentPath;
    ordinaryComponents?: {
      roomId: string;
      stampOf(row: NpcRow): OrdinaryNativeComponentStamp | null;
    };
    ordinarySeatXp?: {
      roomId: string;
      lifeOf(row: NpcRow): Readonly<LifeState> | undefined;
    };
    ordinaryMarkedJam?: {
      roomId:string;
      /** undefined is proved legacy; null is unknown original native identity. */
      seatOf(npcId:string):string|null|undefined;
      commit(row:NpcRow,seat:string,finishedAtMs:number,recipe:NpcRecipe,
        sameBody:()=>boolean):boolean|'unconfirmed';
    };
    ordinaryOriginalMeal?: {
      roomId: string;
      seatOf(npcId: string): string | null;
      countsOf(npcId: string): ReadonlyMap<number, number> | null;
      /** undefined = proved original legacy; null = unknown native incumbent. */
      eatSeatOf?(npcId:string):string|null|undefined;
      commitEatBite?(npcId:string,seat:string,dueAtMs:number,expected:ReadonlyMap<number,number>,
        meal:Readonly<{itemId:number;count:number;value:number}>,brain:Readonly<NpcBrainState>,
        sameBody:()=>boolean):boolean|'unconfirmed';
      commitFinalBite?(npcId: string, seat: string, dueAtMs: number, expected: ReadonlyMap<number, number>,
        meal: Readonly<{ itemId: number; count: number; value: number }>, brain: Readonly<NpcBrainState>,
        sameBody: () => boolean): boolean | 'unconfirmed';
    };
    ordinaryBirthStage?: {
      roomId: string;
      birthOf(row: NpcRow): Readonly<{ roomId: string; birthNpcId: string }> | undefined;
      /** Native load proof only; the old root must recheck the same person at exit. */
      coldExit?: Readonly<{
        capture(row: NpcRow): OrdinaryColdBornExitIdentity | null;
        identityOf(row: NpcRow): OrdinaryColdBornExitIdentity | null;
      }>;
      canReadHotCraft?: () => boolean;
      readHotCraftCounts?(npcId: string): ReadonlyMap<number, number> | null;
      readBornWorkPreference?(npcId: string, bornAtMs: number): 'GATHER' | 'CRAFT' | null;
      commitHotAdultJam?(npcId: string, bornAtMs: number, expected: ReadonlyMap<number, number>,
        sameBody: () => boolean): Readonly<{ berries: number; jam: number }> | null;
      /** Only the native child core's current near meal. A true result is
       * the already committed original one-item debit and actual brain. */
      commitHotChildMeal?(npcId: string, bornAtMs: number,
        meal: Readonly<{ itemId: number; count: number; value: number }>,
        brain: Readonly<NpcBrainState>, sameBody: () => boolean): boolean | 'unconfirmed';
      /** Existing home REST leg only, not a new sleep or housing decision. */
      confirmsHotChildHomeRest?(npcId: string, bornAtMs: number,
        x: number, y: number, homeX: number, homeY: number, sameBody: () => boolean): boolean;
      /** Existing autonomous social arrival only, not a conversation or a new action. */
      confirmsHotChildSocialBody?(npcId: string, bornAtMs: number,
        x: number, y: number, player: Readonly<{ id: string; x: number; y: number }>,
        sameBody: () => boolean): boolean;
      /** Read only at the old tethered grown adult's apparent contact.
       * Can disprove stale relief, never creates a contact or interaction. */
      confirmsHotAdultSocialBody?(npcId: string, bornAtMs: number,
        x: number, y: number, player: Readonly<{ id: string; x: number; y: number }>,
        sameBody: () => boolean): boolean;
    };
  } = {},
): NpcSim {
  const ordinaryCraftHomeRoom = opts.ordinaryCraftHomeRoom;
  const ordinaryGuardedThreat = opts.ordinaryGuardedThreat;
  const nightWatch = opts.nightWatch;
  const residentPath = !opts.leashAll && !ordinaryCraftHomeRoom && !nightWatch ? opts.residentPath : undefined;
  const ordinarySeatXp = opts.leashAll === true ? undefined : opts.ordinarySeatXp;
  const ordinaryBirthStage = opts.leashAll === true ? opts.ordinaryBirthStage : undefined;
  const ordinaryMarkedJam=opts.leashAll===true?undefined:opts.ordinaryMarkedJam;
  const ordinaryMeal = opts.leashAll === true ? undefined : opts.ordinaryOriginalMeal;
  const ordinaryComponents = opts.ordinaryComponents;
  const componentStamps = ordinaryComponents === undefined ? null : new WeakMap<Agent, OrdinaryNativeComponentStamp>();
  type MealTicket = Readonly<{ seat: string; beganAt: number; untilMs: number }>;
  const originalMeal = ordinaryMeal === undefined ? null : new WeakMap<Agent, MealTicket>();
  // Known idle but unresolved durable meal belongs to this actual Agent,
  // not another person, a future load, or the old ordinary resident core.
  const unconfirmedChildMeals = ordinaryBirthStage?.commitHotChildMeal === undefined ? null : new WeakSet<Agent>();
  // Both original native adult meal boundaries use the same existing
  // per-body stale-brain fence; the old final-bite observer remains valid.
  const unconfirmedAdultFinalBites = ordinaryMeal?.commitFinalBite === undefined &&
    ordinaryMeal?.commitEatBite === undefined ? null : new WeakSet<Agent>();
  const unconfirmedMarkedApprentices = new WeakSet<Agent>();
  const unconfirmedMarkedJam=new WeakSet<Agent>();
  const originalAdultHeld=(a:Agent)=>unconfirmedAdultFinalBites?.has(a)===true||unconfirmedMarkedApprentices.has(a)||unconfirmedMarkedJam.has(a);
  let roomId = '';
  let agents: Agent[] = [];
  let lodAtTick = -1;
  let playerSnap: { id: string; x: number; y: number }[] = [];
  let contactPlayers: { tick: number; snapshot: ReturnType<NpcWorldPort['players']> } | null = null;
  const stats = newStats();
  let events: NpcSimEvent[] = [];
  // 仅本子代内核持有：原出生证用来取消旧归家工路，不赋给重载后的身体。
  type CraftBirthMark = Readonly<{ roomId: string; birthNpcId: string; bornAtMs: number; cancelled: boolean }>;
  const craftBirthMarks = ordinaryBirthStage === undefined ? null : new WeakMap<Agent, CraftBirthMark>();
  // A newly loaded adult can carry an independent original birth reference
  // for exit progress only. Do not re-key the existing hot-child mark.
  const coldExitBirthMarks = ordinaryBirthStage?.coldExit === undefined ? null :
    new WeakMap<Agent, OrdinaryColdBornExitIdentity>();
  const sameColdExitBirth = (a: OrdinaryColdBornExitIdentity, b: OrdinaryColdBornExitIdentity | null): boolean =>
    b !== null && a.roomId === b.roomId && a.birthNpcId === b.birthNpcId &&
    a.bornAtMs === b.bornAtMs && a.personKey === b.personKey;
  const hotCraft = ordinaryBirthStage === undefined || ordinaryBirthStage.canReadHotCraft === undefined ||
    ordinaryBirthStage.readHotCraftCounts === undefined ? null : {
    staged: new WeakMap<Agent, HotAdultCraftCompletion>(),
    done: new WeakMap<Agent, HotAdultCraftCompletion>(),
  };

  // Only the already-selected ordinary hot-child path may keep one genuine
  // committed growth proof per original Agent, never by a recycled ID.
  type HotGrowthProof = { mark: CraftBirthMark; confirms: (bornAtMs: number) => boolean; retries: number; retryTick: number };
  const hotGrowth = hotCraft === null ? null : new WeakMap<Agent, HotGrowthProof>();
  const HOT_GROWTH_RETRIES = 16;

  function craftBirthClock(birth: object | undefined): number | null {
    return birth !== undefined && 'bornAtMs' in birth && typeof birth.bornAtMs === 'number' &&
      Number.isFinite(birth.bornAtMs) ? birth.bornAtMs : null;
  }

  function ordinaryBirthRow(npcId: string) {
    const origin = ordinaryBirthStage;
    if (origin === undefined || origin.roomId !== roomId) return null;
    const row = store.getNpc(npcId);
    if (row === null || row.roomId !== roomId || row.npcId !== npcId ||
        (row.stage !== 'ADULT' && row.stage !== 'CHILD') || store.getGenealogy(npcId) !== null) return null;
    const birth = origin.birthOf(row), bornAtMs = craftBirthClock(birth);
    return birth?.roomId === roomId && birth.birthNpcId === npcId && bornAtMs !== null &&
      Number.isSafeInteger(bornAtMs) && bornAtMs >= 0 ? { row, bornAtMs } : null;
  }

  /** Read-only publication of the already returned growth receipt. The
   * original row matches this birth; the callback checks the live roster too. */
  function acceptHotGrowth(a: Agent, proof: HotGrowthProof): boolean {
    const live = agents, mark = proof.mark;
    const current = () => agents === live && live.includes(a) && hotGrowth?.get(a) === proof &&
      craftBirthMarks?.get(a) === mark && mark.roomId === roomId && mark.birthNpcId === a.npcId &&
      a.confirmedBirthNpcId === a.npcId && a.stage === 'CHILD' && !a.gone && a.hp > 0;
    if (!current()) return false;
    try {
      const same = ordinaryBirthRow(a.npcId);
      if (same === null || same.row.stage !== 'ADULT' || same.bornAtMs !== mark.bornAtMs ||
          !current() || !proof.confirms(mark.bornAtMs) || !current()) return false;
    } catch { return false; }
    a.stage = 'ADULT';
    return true;
  }

  /* ── 世界几何(每次现问端口,不缓存:地图 / 镇子由世界说了算)── */
  const limit = (): number => port.mapSize();
  const inTown = (x: number, y: number, circle?: { x: number; y: number; radius: number }): boolean => {
    const c = circle ?? port.townCenter();
    return Math.hypot(x - c.x, y - c.y) <= (circle?.radius ?? port.townRadius());
  };

  function canSocialWhileSheltered(a: Agent, x: number, y: number): boolean {
    return !a.shelteredAfterFlee || inTown(x, y);
  }

  function emit(type: NpcSimEvent['type'], a: Agent, atMs: number): void {
    stats.eventsEmitted++;
    events.push({ type, npcId: a.npcId, atMs, level: a.level });
    if (events.length > NPC_EVENT_LOG_CAP) events = events.slice(events.length - NPC_EVENT_LOG_CAP);
  }

  function sameSeatLife(previous: Readonly<LifeState> | null, current: Readonly<LifeState> | undefined): boolean {
    return previous !== null && current !== undefined && previous.generation === current.generation &&
      previous.bornAtMs === current.bornAtMs && previous.spanMs === current.spanMs;
  }

  function projectLocalXp(a: Agent, r: ReturnType<typeof applyNpcXp>, atMs: number): void {
    if (r.level > a.level) {
      a.level = r.level;
      a.levelUpDirty = true;
      emit('LEVEL_UP', a, atMs);
      for (const e of r.events) emit(e.type, a, atMs);
    }
    a.xp = r.xp;
  }

  /** 经验入账:本地立刻升级(决策要用),同时记入「待写回增量」。 */
  function grantXp(a: Agent, gain: number, classId: NpcClassId, atMs: number, active?: NpcRow): void {
    if (gain <= 0) return;
    if (ordinarySeatXp?.roomId === roomId) {
      // 只用本次原动作已有的活行，不按姓名、坐标或下次存盘时的在位者认领。
      const life = active !== undefined && active.npcId === a.npcId && active.roomId === roomId
        ? ordinarySeatXp.lifeOf(active) : undefined;
      if (a.pendingXp === 0) a.pendingSeatLife = life ?? null;
      else if (!sameSeatLife(a.pendingSeatLife, life)) a.pendingSeatLife = null;
    }
    projectLocalXp(a, applyNpcXp(a.level, a.xp, gain), atMs);
    a.pendingXp += gain;
    a.pendingClassXp[classId] = (a.pendingClassXp[classId] ?? 0) + gain;
    a.classes = accrueClassXp(a.classes, classId, gain);
  }

  /* ── 回避环 ── */
  function addAvoid(a: Agent, id: string, nowMs: number): void {
    a.avoid = a.avoid.filter((e) => e.id !== id);
    a.avoid.push({ id, untilMs: nowMs + NPC_AVOID_TTL_MS });
    while (a.avoid.length > NPC_AVOID_CAP) a.avoid.shift();
  }

  function pruneAvoid(a: Agent, nowMs: number): void {
    if (a.avoid.some((e) => e.untilMs <= nowMs)) a.avoid = a.avoid.filter((e) => e.untilMs > nowMs);
  }

  /* ── 需求 ── */
  function needsOf(a: Agent, invTotal: number): NpcNeeds {
    return {
      hpRatio: clamp01(a.hp),
      hunger: clamp01(a.hunger),
      energy: clamp01(a.energy),
      wealth: clamp01(invTotal / NPC_WEALTH_TARGET_ITEMS),
      goalProgress: clamp01(a.xp / xpToNextLevel(a.level)),
      socialNeed: clamp01(a.social),
    };
  }

  function invTotalOf(npcId: string): number {
    let n = 0;
    for (const s of store.npcItems(npcId)) n += s.count;
    return n;
  }

  function foodOf(itemId: number): number {
    const v = port.foodValue(itemId);
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  /**
   * 端口交来的目标要验货再用:坐标必须是有限数、落在图内,且确实在查询半径之内。
   * NaN 坐标一旦成了赶路目标,NPC 的位置就变成 NaN —— 写回时被 SQLite 入口拒绝,整个 tick 跟着抛;
   * 图外或半张图之外的目标会让 NPC 走出拴绳甚至出图。验不过 ⇒ 计数、有 id 就记进回避环,当作没找到。
   */
  function sanePoint(x: number, y: number): boolean {
    const lim = limit();
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= lim && y <= lim;
  }

  function rejectBadTarget(a: Agent, id: unknown, nowMs: number): null {
    stats.badPortOutputs++;
    if (typeof id === 'string' && id.length > 0) addAvoid(a, id, nowMs);
    return null;
  }

  /** Only this original Agent's native birth mark can opt into the
   * near-child reservation. No coordinate alias or an inferred parent. */
  function selectedBornChildGather(a: Agent): boolean {
    return port.bornChildGather !== undefined && ordinaryBirthStage?.roomId === roomId &&
      ordinaryBirthStage.canReadHotCraft !== undefined && a.mode === 'NEAR' && a.stage === 'CHILD' &&
      a.confirmedBirthNpcId === a.npcId;
  }

  function bornChildGatherAt(a: Agent): number | undefined {
    const mark = craftBirthMarks?.get(a);
    return selectedBornChildGather(a) && !a.gone && a.hp > 0 && mark !== undefined &&
      mark.roomId === roomId && mark.birthNpcId === a.npcId && Number.isSafeInteger(mark.bornAtMs) &&
      mark.bornAtMs >= 0 && !mark.cancelled ? mark.bornAtMs : undefined;
  }

  /** The original live CHILD-to-ADULT mark only. The private cold exit
   * identity, unrelated named seat and unmarked ADULT never select this guard. */
  function bornAdultGatherAt(a: Agent): number | undefined {
    const mark = craftBirthMarks?.get(a);
    return port.rejectsWrongBornAdultGather !== undefined && ordinaryBirthStage?.roomId === roomId &&
      ordinaryBirthStage.canReadHotCraft !== undefined && a.mode === 'NEAR' && a.stage === 'ADULT' &&
      !a.gone && a.hp > 0 && a.confirmedBirthNpcId === a.npcId && mark !== undefined &&
      mark.roomId === roomId && mark.birthNpcId === a.npcId && Number.isSafeInteger(mark.bornAtMs) &&
      mark.bornAtMs >= 0 && !mark.cancelled ? mark.bornAtMs : undefined;
  }

  function findResource(
    a: Agent,
    maxDist: number,
    exclude: readonly string[],
    nowMs: number,
    probe?: NpcGatherProbe,
    childBornAt?: number,
  ): NpcGatherTarget | null {
    const adultBornAt = probe?.npcId === a.npcId ? bornAdultGatherAt(a) : undefined;
    // The old fallback would ask under the other body at this exact point.
    // Do not let this query take, replace or release that body's live ticket.
    if (adultBornAt !== undefined &&
        port.rejectsWrongBornAdultGather?.(a.npcId, a.x, a.y, adultBornAt) === true) return null;
    const raw: unknown = childBornAt !== undefined
      ? probe === undefined ? null : port.bornChildGather?.nearest(a.x, a.y, maxDist, exclude, probe, childBornAt) ?? null
      : probe === undefined ? port.nearestResource(a.x, a.y, maxDist, exclude)
        : port.nearestResource(a.x, a.y, maxDist, exclude, probe);
    if (raw === null) return null;
    if (
      isRecord(raw) && typeof raw.resourceId === 'string' && typeof raw.x === 'number' && typeof raw.y === 'number' &&
      sanePoint(raw.x, raw.y) && Math.hypot(raw.x - a.x, raw.y - a.y) <= maxDist + 1e-6
    ) {
      const target = { resourceId: raw.resourceId, x: raw.x, y: raw.y };
      if (childBornAt !== undefined &&
          (raw.reservedFor !== a.npcId || typeof raw.originalSeat !== 'string' || raw.originalSeat.length === 0)) return null;
      if (probe === undefined || raw.reservedFor !== a.npcId) return target;
      const previous = probe.previousResourceId;
      return {
        ...target,
        reservedFor: a.npcId,
        ...(typeof raw.originalSeat === 'string' && raw.originalSeat.length > 0 ? { originalSeat: raw.originalSeat } : {}),
        ...(previous !== undefined && previous !== target.resourceId &&
          raw.replacedResourceId === previous ? { replacedResourceId: previous } : {}),
      };
    }
    return rejectBadTarget(a, isRecord(raw) ? raw.resourceId : undefined, nowMs);
  }

  const pursuitMarks = new WeakMap<Target, NativePursuit>();
  function refreshTrackedPrey(a: Agent, next: Target): void {
    const t = a.target;
    if (a.behavior !== 'HUNT' || a.done || !t || t.refId === null || next.refId !== t.refId) return;
    const previous = pursuitMarks.get(t), observed = pursuitMarks.get(next);
    if (previous === undefined || observed?.retained !== true || previous.incumbent !== observed.incumbent ||
        previous.untilMs !== observed.untilMs || previous.lease !== observed.lease ||
        (previous.ownerBound === true && observed.ownerBound !== true)) return;
    // Only the original point moves. No new target/timer or fresh stall/avoidance budget.
    t.x = next.x;
    t.y = next.y;
  }

  function findMob(
    a: Agent,
    maxDist: number,
    exclude: readonly string[] | undefined,
    nowMs: number,
  ): { mobKey: string; x: number; y: number; level: number; nativePursuit?: NativePursuit } | null {
    const native = ordinaryCraftHomeRoom === roomId && a.mode === 'NEAR' && a.stage === 'ADULT' &&
      !a.gone && a.hp > 0 && !tethered(a) && port.nearestMobForActiveBody !== undefined;
    const raw: unknown = native
      ? port.nearestMobForActiveBody!(a.npcId, a.x, a.y, maxDist, exclude)
      : port.nearestMob(a.x, a.y, maxDist, exclude);
    return readMobTarget(a,maxDist,raw,nowMs,native);
  }

  function readMobTarget(a: Agent, maxDist: number, raw: unknown, nowMs: number, native: boolean):
    ReturnType<typeof findMob> {
    if (raw === null) return null;
    if (
      isRecord(raw) && typeof raw.mobKey === 'string' && typeof raw.x === 'number' && typeof raw.y === 'number' &&
      typeof raw.level === 'number' && Number.isFinite(raw.level) &&
      sanePoint(raw.x, raw.y) && Math.hypot(raw.x - a.x, raw.y - a.y) <= maxDist + 1e-6
    ) {
      const mark = native ? raw.nativePursuit : undefined;
      const proven = isRecord(mark) && typeof mark.incumbent === 'string' && mark.incumbent.length > 0 &&
        typeof mark.untilMs === 'number' && Number.isSafeInteger(mark.untilMs) && mark.untilMs > nowMs &&
        typeof mark.retained === 'boolean' && mark.lease !== null && typeof mark.lease === 'object' && Object.isFrozen(mark.lease)
        ? { incumbent: mark.incumbent, untilMs: mark.untilMs, retained: mark.retained, lease: mark.lease,
          ...(mark.ownerBound === true ? { ownerBound: true as const } : {}) } : undefined;
      return { mobKey: raw.mobKey, x: raw.x, y: raw.y, level: raw.level,
        ...(proven === undefined ? {} : { nativePursuit: proven }) };
    }
    return rejectBadTarget(a, isRecord(raw) ? raw.mobKey : undefined, nowMs);
  }

  /** 动世界 / 动库存之前确认它还活着:已归档(行没了)或 RETIRED ⇒ 退出模拟,调用方立刻放弃本次动作。 */
  function alive(a: Agent): NpcRow | null {
    if (a.gone) return null;
    const row = store.getNpc(a.npcId);
    if (row === null || row.stage === 'RETIRED') {
      a.gone = true;
      return null;
    }
    return row;
  }

  /* ── 加载 / 写回 ── */
  function brainOf(a: Agent): NpcBrainState {
    return {
      v: 1, x: r2(a.x), y: r2(a.y), homeX: r2(a.homeX), homeY: r2(a.homeY),
      hp: r2(clamp01(a.hp)), hunger: r2(clamp01(a.hunger)), energy: r2(clamp01(a.energy)), social: r2(clamp01(a.social)),
      behavior: a.behavior,
    };
  }

  function componentStampOf(row: NpcRow): OrdinaryNativeComponentStamp | null {
    if (!ordinaryComponents || ordinaryComponents.roomId !== roomId || row.roomId !== roomId) return null;
    try {
      const stamp = ordinaryComponents.stampOf(row);
      return stamp?.roomId === roomId && stamp.npcId === row.npcId ? stamp : null;
    } catch { return null; }
  }

  function agentFromRow(row: NpcRow, nowMs: number, prev: Agent | undefined): Agent {
    const brain = readBrain(row.state);
    const c = port.townCenter();
    // 懒初始化:孩子由繁衍车道落库,`state` 里只有 `breed`;位置取镇心附近的确定性散点
    const spot = scatterAround(row.npcId, c.x, c.y, Math.max(1, port.townRadius() * 0.5));
    const b: NpcBrainState = brain ?? {
      v: 1, x: r2(spot.x), y: r2(spot.y), homeX: r2(spot.x), homeY: r2(spot.y),
      hp: 1, hunger: 0.3, energy: 0.9, social: 0.3, behavior: 'PATROL',
    };
    const lim = limit();
    const keep = prev !== undefined;
    const x = Math.min(Math.max(b.x, 0.5), lim - 0.5);
    const y = Math.min(Math.max(b.y, 0.5), lim - 0.5);
    const birth = ordinaryBirthStage !== undefined && ordinaryBirthStage.roomId === roomId &&
      row.roomId === roomId && row.stage === 'CHILD' ? ordinaryBirthStage.birthOf(row) : undefined;
    const confirmedBirthNpcId = birth !== undefined && birth.roomId === roomId && birth.birthNpcId === row.npcId
      ? birth.birthNpcId : null;
    const agent: Agent = {
      npcId: row.npcId, confirmedBirthNpcId, name: row.name, stage: row.stage,
      level: Math.max(1, row.level), xp: Math.max(0, row.xp), classes: { ...row.classes },
      pendingXp: 0, pendingSeatLife: null, pendingClassXp: {},
      projectedSeatLife: ordinarySeatXp?.roomId === roomId && row.roomId === roomId
        ? ordinarySeatXp.lifeOf(row) ?? null : null,
      x, y, homeX: b.homeX, homeY: b.homeY,
      hp: b.hp, hunger: b.hunger, energy: b.energy, social: b.social,
      behavior: keep ? prev.behavior : b.behavior,
      behaviorSinceMs: keep ? prev.behaviorSinceMs : nowMs - NPC_MIN_DWELL_MS,
      lastThinkMs: nowMs - 1e9,
      target: null, done: false,
      waitUntilMs: 0, craftHomeWork: null,
      stuckTicks: 0, stallTicks: 0, bestDist: Infinity, avoid: keep ? prev.avoid : [],
      homeCoolUntilMs: keep ? prev.homeCoolUntilMs : 0,
      nightPostRetryMs: 0,
      mode: 'NEAR', lastSummaryMs: nowMs, summaryRetreated: false, shelteredAfterFlee: false, workAccumMs: 0,
      lastPersistMs: nowMs, persistedX: x, persistedY: y, levelUpDirty: false, holdUntilMs: keep ? prev.holdUntilMs : 0,
      talkSocialTarget: null, gone: false,
    };
    const componentStamp = componentStamps === null ? null : componentStampOf(row);
    if (componentStamp !== null) componentStamps?.set(agent, componentStamp);
    const bornAtMs = craftBirthClock(birth);
    if (confirmedBirthNpcId !== null && bornAtMs !== null) {
      craftBirthMarks?.set(agent, { roomId, birthNpcId: confirmedBirthNpcId, bornAtMs, cancelled: false });
    }
    if (coldExitBirthMarks !== null && prev === undefined && row.stage === 'ADULT' &&
        row.roomId === roomId && confirmedBirthNpcId === null) {
      // Only a fresh Agent loaded from the positive original native ADULT
      // row. A surviving body reloaded under the old route is not re-keyed.
      try {
        const mark = ordinaryBirthStage?.coldExit?.capture(row);
        if (mark && mark.roomId === roomId && mark.birthNpcId === row.npcId &&
            Number.isSafeInteger(mark.bornAtMs) && mark.bornAtMs >= 0)
          coldExitBirthMarks.set(agent, mark);
      } catch { /* No positive load proof, preserve the old cold path. */ }
    }
    return agent;
  }

  /**
   * 写回:重读最新行,把待写回经验增量叠加上去,只替换 `state.brain`(再在其内部合并一层,
   * 别人往 brain 里加的键也保留)。行不在了或已 RETIRED ⇒ 本 NPC 退出模拟,不写。
   */
  function persist(a: Agent, nowMs: number): void {
    if (unconfirmedAdultFinalBites?.has(a)) throw Error('Original adult final bite brain outcome is unconfirmed');
    if (unconfirmedMarkedApprentices.has(a)) throw Error('Original marked apprentice progress is unconfirmed');
    if(unconfirmedMarkedJam.has(a))throw Error('Original marked jam outcome is unconfirmed');
    const latest = store.getNpc(a.npcId);
    if (latest === null || latest.stage === 'RETIRED') {
      a.gone = true;
      return;
    }
    if (unconfirmedChildMeals?.has(a)) throw Error('Original child meal brain outcome is unconfirmed');
    let level = latest.level;
    let xp = latest.xp;
    if (a.pendingXp > 0) {
      const r = applyNpcXp(level, xp, a.pendingXp);
      level = r.level;
      xp = r.xp;
    }
    let classes: NpcClasses = latest.classes;
    for (const id of NPC_CLASS_IDS) {
      const g = a.pendingClassXp[id];
      if (g !== undefined && g > 0) classes = accrueClassXp(classes, id, g);
    }
    const prevBrain = isRecord(latest.state.brain) ? latest.state.brain : {};
    store.upsertNpc({
      ...latest,
      level,
      xp,
      classes,
      state: { ...latest.state, brain: { ...prevBrain, ...brainOf(a) } },
    });
    a.level = level;
    a.xp = xp;
    a.classes = classes;
    // Persist owns brain/experience, not proof of the native hot birth's
    // promotion. Legacy or newly cold-loaded adults keep their old path.
    if (!(hotGrowth !== null && a.confirmedBirthNpcId === a.npcId &&
        a.stage === 'CHILD' && latest.stage === 'ADULT')) a.stage = latest.stage;
    a.projectedSeatLife = ordinarySeatXp?.roomId === roomId && latest.roomId === roomId
      ? ordinarySeatXp.lifeOf(latest) ?? null : null;
    a.pendingXp = 0;
    a.pendingSeatLife = null;
    a.pendingClassXp = {};
    a.lastPersistMs = nowMs;
    a.persistedX = a.x;
    a.persistedY = a.y;
    a.levelUpDirty = false;
    stats.persists++;
  }

  function maybePersist(a: Agent, nowMs: number): void {
    const since = nowMs - a.lastPersistMs;
    if (
      a.levelUpDirty ||
      since >= NPC_PERSIST_INTERVAL_MS ||
      (since >= NPC_PERSIST_MIN_GAP_MS && Math.hypot(a.x - a.persistedX, a.y - a.persistedY) >= NPC_PERSIST_DRIFT)
    ) {
      persist(a, nowMs);
    }
  }

  /* ── 移动:不出图、不进 blocked 格、不斜穿两个被堵的角 ── */
  function canEnter(fx: number, fy: number, nx: number, ny: number): boolean {
    const lim = limit();
    if (nx < 0.5 || ny < 0.5 || nx > lim - 0.5 || ny > lim - 0.5) return false;
    const cx = Math.floor(nx), cy = Math.floor(ny);
    const ox = Math.floor(fx), oy = Math.floor(fy);
    if (cx === ox && cy === oy) return true;
    if (port.blocked(cx, cy)) return false;
    if (cx !== ox && cy !== oy && (port.blocked(cx, oy) || port.blocked(ox, cy))) return false;
    return true;
  }

  /** 合成用原家点；canEnter 只负责一格步进，不能用它跨过中间未知的一格。 */
  function canEnterCraftHome(a: Agent, x: number, y: number): boolean {
    if (x !== a.homeX || y !== a.homeY) return false;
    const fx = Math.floor(a.x), fy = Math.floor(a.y);
    if (Math.abs(Math.floor(x) - fx) > 1 || Math.abs(Math.floor(y) - fy) > 1) return false;
    /* canEnter 允许同格调整步子，即使这里刚变成障碍；原地合成也必须实有可站的脚格。 */
    return canEnter(a.x, a.y, x, y) && !port.blocked(fx, fy);
  }

  /** 被家点拴绳拴住:孩子阶段恒被拴;其余人只在本实例的 `opts.leashAll` 严格为 `true` 时才被拴(缺省 ⇒ 不被拴,与旧行为逐位相同)。 */
  function tethered(a: Agent): boolean {
    return a.stage === 'CHILD' || opts.leashAll === true;
  }

  /**
   * 自主社交的原 2.5 格抵达圈才用。格线把线段分成格内区间；只探实际经过的中间格，
   * 不看双方脚格，也不把仅碰到一个角算成挡路。这个距离最多跨五条格线。
   */
  function socialSpanBlocked(a: Agent, x: number, y: number): boolean {
    const fx = Math.floor(a.x), fy = Math.floor(a.y);
    const tx = Math.floor(x), ty = Math.floor(y);
    if (fx === tx && fy === ty) return false;
    const dx = x - a.x, dy = y - a.y;
    const cuts = [0, 1];
    for (let col = Math.min(fx, tx) + 1; col <= Math.max(fx, tx); col++) {
      const t = (col - a.x) / dx;
      if (t > 0 && t < 1) cuts.push(t);
    }
    for (let row = Math.min(fy, ty) + 1; row <= Math.max(fy, ty); row++) {
      const t = (row - a.y) / dy;
      if (t > 0 && t < 1) cuts.push(t);
    }
    cuts.sort((left, right) => left - right);
    const onColumnEdge = dx === 0 && Number.isInteger(a.x);
    const onRowEdge = dy === 0 && Number.isInteger(a.y);
    for (let i = 1; i < cuts.length; i++) {
      const enter = cuts[i - 1]!, exit = cuts[i]!;
      if (exit - enter <= 1e-9) continue; // 数值上擦角，不当作一段实挡。
      const at = (enter + exit) / 2;
      const cx = Math.floor(a.x + dx * at), cy = Math.floor(a.y + dy * at);
      if ((cx === fx && cy === fy) || (cx === tx && cy === ty) || !port.blocked(cx, cy)) continue;
      /* 恰贴格线时，只有线的两侧都挡才确认隔开。 */
      if (onColumnEdge && !port.blocked(cx - 1, cy)) continue;
      if (onRowEdge && !port.blocked(cx, cy - 1)) continue;
      return true;
    }
    return false;
  }

  /**
   * 朝目标走一步:直行 → 轴向滑动 → 垂直侧移;全被堵 ⇒ STUCK。不做 A*:逐步贪心 + 超时放弃。
   * 硬绳(被拴的人不许走到家点 `NPC_CHILD_HOME_RADIUS` 以外)有两处放行,都只对「被拴的成年人」生效,孩子阶段的判断与旧写法字面相同:
   *  - 逃跑中不受绳约束:逃跑目标是镇心,家在镇外 12 格以上时,绳会把逃跑路线堵死在绳的边缘;
   *  - 已在绳外的成年人,朝家(不更远)的步放行:逃进镇之后他离家 > 12 格,「离家 > 12」的步一律丢弃会把回家的每一步都丢掉。
   * 孩子阶段从不逃跑(`think` 里孩子的威胁恒为 false),所以第一条放行对孩子不触发(判据 WS-FND-622 钉住);
   * 第二条对孩子也不放行:孩子出生在床格、步步不出绳,不会在绳外。
   */
  function moveToward(
    a: Agent, tx: number, ty: number, step: number, eps: number, checkArrivalEntry: ArrivalEntry = false,
  ): 'ARRIVED' | 'MOVED' | 'STUCK' {
    const dx = tx - a.x, dy = ty - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= eps) {
      const arrived = checkArrivalEntry === 'CRAFT_HOME' ? canEnterCraftHome(a, tx, ty) :
        checkArrivalEntry === 'SOCIAL_CONTACT' ? !socialSpanBlocked(a, tx, ty) :
        checkArrivalEntry === 'GATHER_FOOT' ? !port.blocked(Math.floor(a.x), Math.floor(a.y)) :
        (!checkArrivalEntry ||
          (Math.floor(a.x) === Math.floor(tx) && Math.floor(a.y) === Math.floor(ty)) ||
          canEnter(a.x, a.y, tx, ty));
      if (arrived) return 'ARRIVED';
      /* 已站在刚变为障碍的家点：按原堵路计数，不能归一化零长度向量。 */
      if (dist === 0) {
        a.stuckTicks++;
        return 'STUCK';
      }
    }
    const s = Math.min(step, dist);
    const ux = dx / dist, uy = dy / dist;
    const cands: [number, number][] = [[ux, uy]];
    if (Math.abs(ux) > 1e-6) cands.push([Math.sign(ux), 0]);
    if (Math.abs(uy) > 1e-6) cands.push([0, Math.sign(uy)]);
    cands.push([-uy, ux], [uy, -ux]);
    const leashed = tethered(a);
    const adult = a.stage !== 'CHILD';
    const fleeing = adult && a.behavior === 'FLEE';
    const homeNow = Math.hypot(a.x - a.homeX, a.y - a.homeY);
    for (const [cx, cy] of cands) {
      const nx = a.x + cx * s, ny = a.y + cy * s;
      if (!canEnter(a.x, a.y, nx, ny)) continue;
      if (leashed && !fleeing) {
        const homeNext = Math.hypot(nx - a.homeX, ny - a.homeY);
        if (homeNext > NPC_CHILD_HOME_RADIUS && !(adult && homeNext <= homeNow)) continue;
      }
      a.x = nx;
      a.y = ny;
      a.stuckTicks = 0;
      return 'MOVED';
    }
    a.stuckTicks++;
    return 'STUCK';
  }

  function setTarget(a: Agent, t: Target): void {
    a.target = t;
    a.stuckTicks = 0;
    a.stallTicks = 0;
    a.bestDist = Infinity;
  }

  /**
   * 带放弃条件的赶路:堵死(STUCK)或沿墙打转(一直在动却离目标没更近)超过上限就放弃,
   * 并把有引用的目标记进回避环 —— 否则贪心寻路会在够不着的资源点前耗到行为超时。
   */
  function approach(
    a: Agent, t: Target, step: number, eps: number, nowMs: number, checkArrivalEntry: ArrivalEntry = false,
  ): 'ARRIVED' | 'MOVING' | 'GAVE_UP' {
    const r = moveToward(a, t.x, t.y, step, eps, checkArrivalEntry);
    if (r === 'ARRIVED') return 'ARRIVED';
    if (r === 'MOVED') {
      const d = Math.hypot(t.x - a.x, t.y - a.y);
      if (d < a.bestDist - 0.25) {
        a.bestDist = d;
        a.stallTicks = 0;
      } else {
        a.stallTicks++;
      }
    }
    if (a.stuckTicks >= NPC_STUCK_TICKS || a.stallTicks >= NPC_STALL_TICKS) {
      if (t.refId !== null) addAvoid(a, t.refId, nowMs);
      a.target = null;
      a.done = true;
      return 'GAVE_UP';
    }
    return 'MOVING';
  }

  function pickPatrolTarget(a: Agent, rng: () => number): Target {
    const radius = tethered(a) ? NPC_CHILD_HOME_RADIUS - 1 : NPC_PATROL_RADIUS;
    const ang = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * radius;
    const lim = limit();
    return {
      x: Math.min(Math.max(a.homeX + Math.cos(ang) * r, 0.5), lim - 0.5),
      y: Math.min(Math.max(a.homeY + Math.sin(ang) * r, 0.5), lim - 0.5),
      refId: null,
    };
  }

  /**
   * 休息点:已经身在镇子安全区里就原地歇(返回 null)—— 刚从强敌那儿逃进镇子的 NPC 不能转身走回家
   * (家可能就在强敌脚边);否则回家歇(设计文档「回民居休息」)。
   * 不让家在镇外的 NPC 长途跋涉进镇里歇:世界里没有魔物主动袭击 NPC,跋涉只会让它离开自己的地盘,
   * 并被白白降级成摘要模拟(判据 FND209-13 的近处组钉住)。
   */
  function restSite(a: Agent): Target | null {
    if (inTown(a.x, a.y)) return null;
    return { x: a.homeX, y: a.homeY, refId: null };
  }

  /**
   * 离拴绳边缘还剩多少格(≥ 0)。把它当作查询半径,端口返回的目标就必然落在绳内
   * (目标离 NPC ≤ reach ⇒ 离家 ≤ 离家距离 + reach = 拴绳),不必靠回避环兜底。
   */
  function leashReach(a: Agent): number {
    const leash = tethered(a) ? NPC_CHILD_HOME_RADIUS - 1 : NPC_WORK_LEASH;
    return Math.max(0, leash - Math.hypot(a.x - a.homeX, a.y - a.homeY));
  }

  /* ── 需求衰减(近处每 tick)── */
  function decayNeeds(a: Agent, dtSec: number): void {
    a.hunger = clamp01(a.hunger + dtSec / 1800);
    a.energy = clamp01(a.energy - dtSec / 2400);
    a.social = clamp01(a.social + dtSec / 1200);
    if (a.hunger >= 1) a.hp = Math.max(NPC_HP_FLOOR, a.hp - dtSec / 900);
  }

  /* ── 物品进出:全部走存储口径,且只有这几个口子 ── */

  /** 端口交付的物品入库:非法叠拒收并计数(坏数据不进库存);成功返回 true。 */
  function receive(a: Agent, s: ItemStack, ledger: Record<number, number>): boolean {
    if (!isStack(s)) {
      stats.badPortOutputs++;
      return false;
    }
    store.adjustNpcItem(a.npcId, s.itemId, s.count);
    bump(ledger, s.itemId, s.count);
    return true;
  }

  type MealChoice = Readonly<{ itemId: number; count: number; value: number }>;
  /** Same original choice: highest food value, order ties on original inventory order. */
  function pickMeal(items: readonly ItemStack[]): MealChoice | null {
    let best: MealChoice | null = null;
    for (const s of items) {
      const value = foodOf(s.itemId);
      if (value > (best?.value ?? 0)) best = { itemId: s.itemId, count: s.count, value };
    }
    return best;
  }

  function creditMeal(a: Agent, meal: MealChoice): number {
    const { itemId, value } = meal;
    bump(stats.eaten, itemId, 1);
    stats.meals++;
    a.hunger = clamp01(a.hunger - value);
    a.hp = clamp01(a.hp + value * 0.1);
    return value;
  }

  function eatOne(a: Agent, observedDebit?: (meal: MealChoice, after: number) => void): number {
    const meal = pickMeal(store.npcItems(a.npcId));
    if (meal === null) return 0;
    const after = store.adjustNpcItem(a.npcId, meal.itemId, -1);
    const value = creditMeal(a, meal);
    observedDebit?.(meal, after);
    return value;
  }

  function pickRecipe(npcId: string, onlyStamp?: string): NpcRecipe | null {
    const recipes = port.recipes();
    if (recipes.length === 0) return null;
    const stock = new Map<number, number>();
    for (const s of store.npcItems(npcId)) stock.set(s.itemId, s.count);
    let best: NpcRecipe | null = null;
    for (const r of recipes) {
      if (!validRecipe(r) || (onlyStamp !== undefined && craftRecipeStamp(r) !== onlyStamp)) continue;
      let ok = true;
      for (const [id, need] of mergeStacks(r.inputs)) if ((stock.get(id) ?? 0) < need) ok = false;
      if (!ok) continue;
      if (onlyStamp !== undefined) return r;
      if (best === null || cmpStr(r.recipeId, best.recipeId) < 0) best = r;
    }
    return best;
  }

  function craftXpClass(recipe: NpcRecipe): NpcClassId {
    return recipe.classId ?? 'BLACKSMITH';
  }

  /** 工票只记配方的有效内容；不留目录对象引用，也不把材料顺序当成新配方。 */
  function craftRecipeStamp(recipe: NpcRecipe): string | null {
    const counts = (stacks: readonly ItemStack[]) => [...mergeStacks(stacks)].sort(([x], [y]) => x - y);
    const inputs = counts(recipe.inputs), outputs = counts(recipe.outputs);
    if ([...inputs, ...outputs].some(([, count]) => !Number.isSafeInteger(count))) return null;
    return JSON.stringify([recipe.recipeId, inputs, outputs, craftXpClass(recipe)]);
  }

  type HotCraftObservation = {
    readonly completion: HotAdultCraftCompletion;
    readonly expected: ReadonlyMap<number, number>;
    seen: number;
    matched: boolean;
  };

  function nativeCraftBirth(a: Agent): CraftBirthMark | null {
    const stage = ordinaryBirthStage, mark = craftBirthMarks?.get(a);
    if (stage === undefined || stage.roomId !== roomId || mark === undefined || mark.cancelled ||
        mark.roomId !== roomId || mark.birthNpcId !== a.npcId ||
        !Number.isSafeInteger(mark.bornAtMs) || mark.bornAtMs < 0 ||
        a.stage !== 'ADULT' || a.mode !== 'NEAR' || a.gone || !(a.hp > 0) ||
        a.confirmedBirthNpcId !== a.npcId || stage.canReadHotCraft?.() !== true) return null;
    const row = store.getNpc(a.npcId);
    if (row?.stage !== 'ADULT' || row.roomId !== roomId || row.npcId !== a.npcId ||
        store.getGenealogy(a.npcId) !== null) return null;
    const birth = stage.birthOf(row);
    return birth?.roomId === roomId && birth.birthNpcId === a.npcId &&
      craftBirthClock(birth) === mark.bornAtMs ? mark : null;
  }

  function hotCraftCounts(a: Agent): Map<number, number> | null {
    const raw = ordinaryBirthStage?.readHotCraftCounts?.(a.npcId);
    if (raw == null) return null;
    const projection = store.npcItems(a.npcId);
    const seen = new Set<number>();
    for (const { itemId, count } of projection) {
      if (seen.has(itemId) || raw.get(itemId) !== count) return null;
      seen.add(itemId);
    }
    return seen.size === raw.size ? new Map(raw) : null;
  }

  function observeHotCraftStart(
    a: Agent, work: NonNullable<Agent['craftHomeWork']>, nowMs: number, recipe: NpcRecipe,
  ): HotCraftObservation | undefined {
    if (hotCraft === null) return undefined;
    hotCraft.staged.delete(a);
    hotCraft.done.delete(a);
    try {
      if (recipe.recipeId !== 'craft_164' || work.recipeStamp === undefined ||
          work.recipeStamp !== craftRecipeStamp(recipe) || nowMs < work.untilMs) return undefined;
      const input = mergeStacks(recipe.inputs), output = mergeStacks(recipe.outputs);
      if (input.size !== 1 || input.get(121) !== 3 || output.size !== 1 || output.get(164) !== 1) return undefined;
      const birth = nativeCraftBirth(a);
      const expected = birth === null ? null : hotCraftCounts(a);
      if (birth === null || expected === null) return undefined;
      const berries = (expected.get(121) ?? 0) - 3, jam = (expected.get(164) ?? 0) + 1;
      if (berries < 0 || !Number.isSafeInteger(jam)) return undefined;
      if (berries === 0) expected.delete(121);
      else expected.set(121, berries);
      expected.set(164, jam);
      return { completion: Object.freeze({ roomId, birthNpcId: birth.birthNpcId, bornAtMs: birth.bornAtMs,
        recipeId: 'craft_164', finishedAtMs: nowMs }), expected, seen: 0, matched: true };
    } catch {
      return undefined;
    }
  }

  function observeHotCraftWrite(observed: HotCraftObservation, itemId: number, delta: number, count: number): void {
    observed.seen++;
    if (!(observed.seen === 1 ? itemId === 121 && delta === -3 : observed.seen === 2 && itemId === 164 && delta === 1) ||
        count !== (observed.expected.get(itemId) ?? 0)) observed.matched = false;
  }

  function stageHotCraftResult(a: Agent, observed: HotCraftObservation): void {
    if (hotCraft === null || !observed.matched || observed.seen !== 2) return;
    try {
      if (nativeCraftBirth(a)?.bornAtMs !== observed.completion.bornAtMs) return;
      const after = hotCraftCounts(a);
      if (after === null || after.size !== observed.expected.size ||
          [...observed.expected].some(([id, count]) => after.get(id) !== count) ||
          ordinaryBirthStage?.canReadHotCraft?.() !== true) return;
      hotCraft.staged.set(a, observed.completion);
    } catch {
      // Unknown reads never certify, refund or retry an original craft.
    }
  }

  /**
   * 合成:先扣输入、再加输出,任一步抛错就把已生效的变更反向冲掉再重抛 ——
   * 没有 `atomic` 可用(不可嵌套),所以「要么全成、要么库存原样」由这里自己保证。
   */
  function craftNow(
    a: Agent, nowMs: number, recipe: NpcRecipe | null = pickRecipe(a.npcId), active?: NpcRow,
    observation?: HotCraftObservation,
  ): void {
    if (recipe === null) return;
    const applied: { itemId: number; delta: number }[] = [];
    try {
      for (const [itemId, n] of mergeStacks(recipe.inputs)) {
        const count = store.adjustNpcItem(a.npcId, itemId, -n);
        applied.push({ itemId, delta: -n });
        if (observation !== undefined) observeHotCraftWrite(observation, itemId, -n, count);
      }
      for (const [itemId, n] of mergeStacks(recipe.outputs)) {
        const count = store.adjustNpcItem(a.npcId, itemId, n);
        applied.push({ itemId, delta: n });
        if (observation !== undefined) observeHotCraftWrite(observation, itemId, n, count);
      }
    } catch (e) {
      for (let i = applied.length - 1; i >= 0; i--) {
        const u = applied[i]!;
        store.adjustNpcItem(a.npcId, u.itemId, -u.delta);
      }
      throw e;
    }
    stats.crafts++;
    bump(stats.craftRuns, recipe.recipeId, 1);
    grantXp(a, NPC_CRAFT_XP, craftXpClass(recipe), nowMs, active);
  }

  /** 只问原本在近景推进的成年守卫；未知时钟或封住的原脚格不安排夜岗。 */
  function openNightWatch(a: Agent, nowMs: number): NightWatch | null {
    const watch = nightWatch;
    if (ordinaryCraftHomeRoom !== roomId || watch === undefined || a.npcId !== watch.npcId ||
        a.stage !== 'ADULT' || a.hp <= 0 || a.gone || tethered(a)) return null;
    if (watch.isNight() !== true) {
      a.nightPostRetryMs = 0;
      return null;
    }
    return nowMs >= a.nightPostRetryMs && !port.blocked(watch.x, watch.y) ? watch : null;
  }

  /** 只保留原驻足后同一目标的一次续步机会；脚和障碍仍由原 actSocial 实步判。 */
  function hasResumableTalkTarget(a: Agent, nowMs: number, exclude: readonly string[]): boolean {
    const t = a.target;
    if (t === null || t.refId === null || t !== a.talkSocialTarget || a.behavior !== 'SOCIAL' || a.done ||
        nowMs < a.waitUntilMs || nowMs - a.behaviorSinceMs > NPC_BEHAVIOR_TIMEOUT_MS || exclude.includes(t.refId)) return false;
    const p = playerSnap.find(player => player.id === t.refId);
    return p !== undefined && Math.hypot(p.x - a.x, p.y - a.y) <= NPC_SOCIAL_RANGE &&
      canSocialWhileSheltered(a, p.x, p.y) && Math.hypot(p.x - t.x, p.y - t.y) >= NPC_ARRIVE_EPS;
  }

  /**
   * A narrow decision for the same living native-born adult, not a new job.
   * Consume the two choices that the current original thinking step already scored.
   */
  function nativeWorkPreference(
    a: Agent, nowMs: number, ordered: readonly BehaviorScore[], original: NpcBehaviorId,
  ): NpcBehaviorId {
    const ready = ordinaryBirthStage?.canReadHotCraft;
    const readPreference = ordinaryBirthStage?.readBornWorkPreference;
    if (ready === undefined || readPreference === undefined || ordinaryBirthStage?.roomId !== roomId ||
        (original !== 'CRAFT' && original !== 'GATHER') || a.mode !== 'NEAR' || a.stage !== 'ADULT' ||
        a.gone || !(a.hp >= NPC_FLEE_HP_RATIO) || a.shelteredAfterFlee || !a.done || a.target !== null ||
        a.craftHomeWork !== null || a.talkSocialTarget !== null ||
        !(nowMs >= Math.max(a.holdUntilMs, a.waitUntilMs, a.behaviorSinceMs + NPC_MIN_DWELL_MS))) return original;
    const other: NpcBehaviorId = original === 'CRAFT' ? 'GATHER' : 'CRAFT';
    const runner = ordered.find((entry) => entry.id === other);
    const first = ordered.find((entry) => entry.id === original);
    const ranked = (entry: BehaviorScore) => entry.score + (entry.id === a.behavior ? NPC_STICKINESS : 0);
    if (first === undefined || runner === undefined || !(runner.score > 0) || !(first.score > 0) ||
        !(Math.abs(ranked(first) - ranked(runner)) <= 0.03) ||
        ordered.some((entry) => entry.id !== original && entry.id !== other &&
          entry.score > 0 && ranked(entry) >= ranked(runner))) return original;
    const mark = craftBirthMarks?.get(a);
    const live = agents;
    if (!mark || mark.cancelled || mark.roomId !== roomId || mark.birthNpcId !== a.npcId ||
        a.confirmedBirthNpcId !== a.npcId || !live.includes(a)) return original;
    try {
      if (!ready()) return original;
      const preference = readPreference(a.npcId, mark.bornAtMs);
      if ((preference !== 'GATHER' && preference !== 'CRAFT') || !ready() ||
          live !== agents || craftBirthMarks?.get(a) !== mark || a.gone || a.stage !== 'ADULT') return original;
      return preference;
    } catch {
      return original;
    }
  }

  /* ── 决策 ── */
  function think(a: Agent, nowMs: number, watch: Pick<NightWatch, 'x' | 'y'> | null): MealTicket | undefined {
    const previousThinkMs = a.lastThinkMs;
    a.lastThinkMs = nowMs;
    pruneAvoid(a, nowMs);
    const child = a.stage === 'CHILD';
    /* 拴绳(离家多远)与孩子专属行为(不威胁 / 不狩猎 / 不合成)是两件事:前者看 `leashed`,后者仍只看 `child`。 */
    const leashed = tethered(a);
    const exclude = a.avoid.map((e) => e.id);
    /* 家点放弃后的冷却(`NPC_HOME_COOL_MS`):REST 与 CRAFT 的目标是同一个家点,冷却期内两者都不再往那里走。 */
    const homeCooling = nowMs < a.homeCoolUntilMs;
    let total = 0;
    let edible = false;
    for (const s of store.npcItems(a.npcId)) {
      total += s.count;
      if (!edible && foodOf(s.itemId) > 0) edible = true;
    }
    const needs = needsOf(a, total);

    // 正常近景沿未完的原路线继续；不用谈话和远景的成人续步门槛。
    // 失去目标或超时后，旧退避标签本身不是新的威胁凭据。
    const continuingRetreat = a.behavior === 'FLEE' && a.target !== null && !a.done &&
      nowMs - a.behaviorSinceMs <= NPC_BEHAVIOR_TIMEOUT_MS;
    if (a.behavior === 'FLEE' && !continuingRetreat) {
      a.target = null;
      a.done = true;
    }
    let threatened = false;
    if (!child && a.hp < NPC_FLEE_HP_RATIO && !inTown(a.x, a.y)) {
      if (continuingRetreat) {
        threatened = true;
      } else {
        const readOriginal = (): boolean => {
          const m = findMob(a, NPC_THREAT_RANGE, undefined, nowMs);
          return m !== null && m.level - a.level >= NPC_FLEE_LEVEL_GAP;
        };
        threatened = ordinaryGuardedThreat !== undefined && ordinaryCraftHomeRoom === roomId && a.mode === 'NEAR' &&
          a.stage === 'ADULT' && !a.gone && !leashed && a.hp > 0
          ? ordinaryGuardedThreat({
            npcId: a.npcId, x: a.x, y: a.y, maxDist: NPC_THREAT_RANGE, npcLevel: a.level, levelGap: NPC_FLEE_LEVEL_GAP,
          }, readOriginal)
          : readOriginal();
      }
    }

    // 原退避、正在做的合成及原吃饭/休养评分仍可优先；候夜岗不再为闲活另圈资源。
    const nightPost = watch !== null && !continuingRetreat &&
      !(a.behavior === 'CRAFT' && !a.done && a.target === null && a.craftHomeWork !== null) ? watch : null;

    // 狩猎 / 采集目标都在拴绳之内(孩子 = 家附近 11 格,不狩猎、不远采);查询半径取「离绳边缘的余量」
    const reach = leashReach(a);

    // 狩猎目标:不在镇子安全区内、不比自己强太多;不合格的记进回避环,下次问世界会跳过它
    let huntTarget: Target | null = null;
    if (nightPost === null && !child && a.hp >= NPC_HUNT_MIN_HP && reach >= NPC_MIN_REACH) {
      const m = findMob(a, Math.min(NPC_HUNT_RANGE, reach), exclude, nowMs);
      if (m !== null) {
        if (inTown(m.x, m.y) || m.level - a.level > NPC_HUNT_MAX_LEVEL_GAP) addAvoid(a, m.mobKey, nowMs);
        else huntTarget = { x: m.x, y: m.y, refId: m.mobKey };
        if (huntTarget !== null && m.nativePursuit !== undefined) pursuitMarks.set(huntTarget, m.nativePursuit);
      }
    }

    let gatherTarget: Target | null = null;
    let replacedResourceId: string | undefined;
    if (nightPost === null && reach >= NPC_MIN_REACH) {
      const target = a.target;
      const previousResourceId = a.behavior === 'GATHER' && target !== null && target.gatherReservedFor === a.npcId
        ? target.refId ?? undefined : undefined;
      const childBornAt = bornChildGatherAt(a);
      const probe: NpcGatherProbe | undefined = a.stage === 'ADULT' || childBornAt !== undefined
        ? { npcId: a.npcId, ...(previousResourceId === undefined ? {} : { previousResourceId }) }
        : undefined;
      const res = selectedBornChildGather(a) && childBornAt === undefined ? null :
        findResource(a, Math.min(leashed ? NPC_CHILD_HOME_RADIUS : NPC_GATHER_RANGE, reach),
          exclude, nowMs, probe, childBornAt);
      if (res !== null) {
        gatherTarget = {
          x: res.x, y: res.y, refId: res.resourceId,
          ...(res.reservedFor === undefined ? {} : { gatherReservedFor: res.reservedFor }),
          ...(res.originalSeat === undefined ? {} : { gatherOriginalSeat: res.originalSeat }),
        };
        replacedResourceId = res.replacedResourceId;
      }
    }

    const recipe = child || nightPost !== null ? null : pickRecipe(a.npcId);

    let socialTarget: Target | null = null;
    const priorSocialId = a.behavior === 'SOCIAL' && a.stage === 'ADULT' && !leashed
      ? a.target?.refId ?? null : null;
    /* 旧目标没出现、读数无效或重复 ID，均不能证明已离开范围。 */
    let priorSocialDistance: number | null | undefined;
    let nearest = Infinity;
    for (const p of nightPost === null ? playerSnap : []) {
      /* 够不着的玩家(隔墙 / 屋内)放弃后记进回避环:否则贴墙侧移每拍都成功,SOCIAL 永远是最高分(stuck 车道 M3)。 */
      if (exclude.includes(p.id)) continue;
      const d = Math.hypot(p.x - a.x, p.y - a.y);
      if (priorSocialId !== null && p.id === priorSocialId) {
        priorSocialDistance = priorSocialDistance === undefined && Number.isFinite(d) ? d : null;
      }
      if (d > NPC_SOCIAL_RANGE || d >= nearest || !canSocialWhileSheltered(a, p.x, p.y)) continue;
      if (leashed && Math.hypot(p.x - a.homeX, p.y - a.homeY) > NPC_CHILD_HOME_RADIUS) continue;
      nearest = d;
      socialTarget = { x: p.x, y: p.y, refId: p.id };
    }

    const pc = primaryClass(a.classes);
    const scoreContext: NpcScoreContext = {
      stage: a.stage,
      threatened,
      canEat: edible,
      canGather: gatherTarget !== null,
      canHunt: huntTarget !== null,
      canCraft: recipe !== null && !homeCooling,
      canSocial: socialTarget !== null,
      combatBias: pc === 'SWORDSMAN' || pc === 'MAGE',
    };
    const scores = scoreBehaviors(needs, scoreContext);
    const original = chooseBehavior(scores, a.behavior, NPC_STICKINESS) ?? 'PATROL';
    const best = watch === null && !threatened ? nativeWorkPreference(a, nowMs, scores, original) : original;
    if (nightPost !== null && best === 'PATROL' && hasResumableTalkTarget(a, nowMs, exclude) &&
        chooseBehavior(scoreBehaviors(needs, { ...scoreContext, canSocial: true }), a.behavior, NPC_STICKINESS) === 'SOCIAL') {
      // 不抢旧路的这一步，也不新开一轮驻足。原 actSocial 只走一次；次拍可正常重新决定是否夜巡。
      a.lastThinkMs = previousThinkMs;
      return;
    }

    /* 只续这次已到家开工的成年居民；重评分不能把同一轮当成再次到家。 */
    if (best === 'CRAFT' && a.behavior === best && a.stage === 'ADULT' &&
        (!tethered(a) || (a.craftHomeWork !== null && checksCraftHome(a))) &&
        !a.done && a.target === null && a.waitUntilMs > 0) return;

    let dueMeal: MealTicket | undefined;
    if (best !== a.behavior) {
      // 紧急逃跑不受最短停留约束;其它切换必须停留满 NPC_MIN_DWELL_MS
      if (best !== 'FLEE' && nowMs - a.behaviorSinceMs < NPC_MIN_DWELL_MS) return;
      if (a.behavior === 'EAT' && originalMeal !== null) {
        const meal = originalMeal.get(a);
        originalMeal.delete(a);
        if (meal !== undefined && best === 'PATROL' && nightPost === null && watch === null && edible &&
            a.mode === 'NEAR' && a.stage === 'ADULT' && !leashed && !a.gone && a.hp > 0 &&
            !a.done && a.target === null && nowMs >= a.holdUntilMs &&
            nowMs - a.behaviorSinceMs <= NPC_BEHAVIOR_TIMEOUT_MS &&
            a.hunger >= NPC_FULL_HUNGER && a.hunger < 0.5 &&
            meal.beganAt === a.behaviorSinceMs && meal.untilMs === nowMs && a.waitUntilMs === nowMs) dueMeal = meal;
      }
      a.behavior = best;
      a.behaviorSinceMs = nowMs;
      a.waitUntilMs = 0;
      a.craftHomeWork = null;
      a.target = null;
      a.done = false;
      stats.behaviorSwitches++;
    } else if (a.done) {
      a.target = null;
      a.done = false;
    }

    if (nightPost !== null && best === 'PATROL') {
      if (a.target?.nightPost !== true) setTarget(a, { x: nightPost.x, y: nightPost.y, refId: null, nightPost: true });
      return;
    }

    if (a.target !== null) {
      if (best === 'GATHER' && (a.stage === 'ADULT' || bornChildGatherAt(a) !== undefined) && a.target.refId !== null &&
          a.target.gatherReservedFor === a.npcId && replacedResourceId === a.target.refId &&
          gatherTarget !== null && gatherTarget.gatherReservedFor === a.npcId && gatherTarget.refId !== a.target.refId &&
          gatherTarget.gatherOriginalSeat === a.target.gatherOriginalSeat) {
        /* 只换失效目标的路，不切行为或重计原时限。 */
        setTarget(a, gatherTarget);
      } else if (best === 'SOCIAL' && a.target.refId === priorSocialId &&
          typeof priorSocialDistance === 'number' && priorSocialDistance > NPC_SOCIAL_RANGE &&
          socialTarget !== null && socialTarget.refId !== priorSocialId) {
        /* 另一个人够近不代表原来那位还够近；只换已确认超距的目标。 */
        setTarget(a, socialTarget);
      } else if (best === 'HUNT' && huntTarget !== null) refreshTrackedPrey(a, huntTarget);
      return;
    }
    switch (best) {
      case 'GATHER':
        if (gatherTarget !== null) setTarget(a, gatherTarget);
        break;
      case 'HUNT':
        if (huntTarget !== null) setTarget(a, huntTarget);
        break;
      case 'FLEE': {
        // 现有目标已结束；本次核到威胁后才重开路线并重计时限。
        a.behaviorSinceMs = nowMs;
        const c = port.townCenter();
        setTarget(a, { x: c.x, y: c.y, refId: null });
        break;
      }
      case 'REST': {
        const site = homeCooling ? null : restSite(a);
        if (site !== null) setTarget(a, site);
        break;
      }
      case 'CRAFT':
        setTarget(a, { x: a.homeX, y: a.homeY, refId: null });
        break;
      case 'SOCIAL':
        if (socialTarget !== null) setTarget(a, socialTarget);
        break;
      default:
        break;
    }
    return dueMeal;
  }

  /* ── 行为执行 ── */
  function actGather(a: Agent, nowMs: number): void {
    if (a.target === null || a.target.refId === null) {
      a.done = true;
      return;
    }
    const t = a.target;
    const childBornAt = bornChildGatherAt(a);
    // 只核本人原生预订这条路线的实际脚格；采集目标本身可以是实心。
    const checkGatherFoot = (ordinaryCraftHomeRoom === roomId && a.mode === 'NEAR' &&
      a.stage === 'ADULT' && !a.gone && a.hp > 0 && !tethered(a) ||
      childBornAt !== undefined && t.gatherOriginalSeat !== undefined) && t.gatherReservedFor === a.npcId;
    const r = approach(a, t, NPC_WALK_STEP, NPC_ARRIVE_EPS, nowMs, checkGatherFoot ? 'GATHER_FOOT' : false);
    if (r !== 'ARRIVED') return;
    a.target = null;
    a.done = true;
    a.waitUntilMs = nowMs + NPC_GATHER_PAUSE_MS;
    const active = alive(a);
    if (active === null) return;
    const harvestOwn = port.harvestOwnReservation;
    let got: ItemStack | null;
    if (selectedBornChildGather(a)) {
      if (childBornAt === undefined || !checkGatherFoot || t.gatherOriginalSeat === undefined || !port.bornChildGather) return;
      const settled = port.bornChildGather.harvest(a.npcId, a.x, a.y, t.refId!, t.gatherOriginalSeat, childBornAt);
      if (settled.kind === 'no-current-reservation') return;
      got = settled.item;
    } else if (checkGatherFoot && harvestOwn !== undefined) {
      const settled = harvestOwn(a.npcId, a.x, a.y, t.refId!, t.gatherOriginalSeat);
      // A reservation lapse is not a resource loss. Let the next normal
      // decision reselect without poisoning the old cell or renewing here.
      if (settled.kind === 'no-current-reservation') return;
      got = settled.item;
    } else {
      if (t.gatherOriginalSeat !== undefined) return;
      const adultBornAt = t.gatherReservedFor !== a.npcId ? bornAdultGatherAt(a) : undefined;
      // An ownerless target from the old alias is not the other person's
      // actual current reservation. No world break, material, XP or avoid
      // entry for this known mismatch; the old next-decision pause remains.
      if (adultBornAt !== undefined &&
          port.rejectsWrongBornAdultGather?.(a.npcId, a.x, a.y, adultBornAt, t.refId!) === true) return;
      got = port.harvest(t.refId!);
    }
    if (got === null) {
      addAvoid(a, t.refId!, nowMs);
      return;
    }
    if (receive(a, got, stats.harvested)) {
      stats.harvests++;
      grantXp(a, NPC_GATHER_XP, 'RANGER', nowMs, active);
    }
  }

  function actHunt(a: Agent, nowMs: number): void {
    if (a.target === null || a.target.refId === null) {
      a.done = true;
      return;
    }
    const target = a.target, key = target.refId!;
    const pursuit = pursuitMarks.get(target);
    const r = approach(a, target, NPC_WALK_STEP, NPC_HUNT_REACH, nowMs);
    if (r !== 'ARRIVED') return;
    a.target = null;
    a.done = true;
    a.waitUntilMs = nowMs + NPC_HUNT_PAUSE_MS;
    const active = alive(a);
    if (active === null) return;
    // 交手前复核:怪可能已走进安全区、已被别人打死、已不是当初那只
    let m: ReturnType<typeof findMob>;
    if (pursuit?.ownerBound === true) {
      // A stale incumbent or lease is not a lost prey. In particular, don't
      // re-enter nearest() (which may grant a fresh hold) at this old contact.
      const read = port.currentOriginalHuntTarget, live = agents;
      const {x,y} = a;
      const current = () => ordinaryCraftHomeRoom === roomId && agents === live && live.includes(a) &&
        a.mode === 'NEAR' && a.stage === 'ADULT' && !a.gone && a.hp > 0 && !tethered(a) &&
        a.behavior === 'HUNT' && a.done && a.target === null && a.x === x && a.y === y &&
        pursuitMarks.get(target) === pursuit;
      if (!read || !current()) return;
      let contact: unknown;
      try { contact = read(a.npcId,x,y,NPC_HUNT_REACH+1.5,key,pursuit); } catch { return; }
      if (!current() || !isRecord(contact) || contact.kind !== 'checked') return;
      m = readMobTarget(a,NPC_HUNT_REACH+1.5,contact.target,nowMs,false);
    } else m = findMob(a, NPC_HUNT_REACH + 1.5, undefined, nowMs);
    if (m === null || m.mobKey !== key || inTown(m.x, m.y) || m.level - a.level > NPC_HUNT_MAX_LEVEL_GAP) {
      addAvoid(a, key, nowMs);
      return;
    }
    // 战斗结算的每个字段都当作不可信输入:非法的拒收并计数,合法的照常入账(坏掉的字段不拖累好的)
    const raw: unknown = port.hunt(key, a.level, clamp01(a.hp));
    stats.hunts++;
    if (!isRecord(raw)) {
      stats.badPortOutputs++;
      return;
    }
    const hpLoss = raw.hpLossRatio;
    if (typeof hpLoss === 'number' && Number.isFinite(hpLoss)) a.hp = Math.max(NPC_HP_FLOOR, clamp01(a.hp - Math.max(0, hpLoss)));
    else stats.badPortOutputs++;
    if (raw.won !== true) return;
    stats.huntWins++;
    if (Array.isArray(raw.drops)) for (const d of raw.drops) receive(a, d, stats.dropped);
    else stats.badPortOutputs++;
    const xp = raw.xp;
    if (typeof xp === 'number' && Number.isSafeInteger(xp) && xp >= 0) {
      if (xp > 0) grantXp(a, xp, 'SWORDSMAN', nowMs, active);
    } else {
      stats.badPortOutputs++;
    }
  }

  function actFlee(a: Agent, nowMs: number): void {
    const target = a.target;
    const canWitnessEntry = target !== null && ordinaryCraftHomeRoom === roomId && a.mode === 'NEAR' &&
      a.stage === 'ADULT' && !a.gone && !tethered(a) && a.hp > 0 && a.hp < NPC_FLEE_HP_RATIO;
    // 用这一步同一个原生安全圈判前后：只有脚真从外跨进，不能拿旧 FLEE 标签或圈变大当实步。
    const circle = canWitnessEntry ? { ...port.townCenter(), radius: port.townRadius() } : undefined;
    if (target === null || inTown(a.x, a.y, circle)) {
      a.target = null;
      a.done = true;
      return;
    }
    const x = a.x, y = a.y;
    const r = approach(a, target, NPC_RUN_STEP, NPC_ARRIVE_EPS, nowMs);
    if (circle !== undefined && (a.x !== x || a.y !== y) && inTown(a.x, a.y, circle)) a.shelteredAfterFlee = true;
    if (r === 'ARRIVED') {
      a.target = null;
      a.done = true;
    }
  }

  function hasRetreatTarget(a: Agent): boolean {
    return !a.gone && a.stage === 'ADULT' && a.hp > 0 && a.behavior === 'FLEE' && a.target !== null && !a.done;
  }

  /** 只推进内核现有的具身退避,不查询存档或重选目标;true 也包括本拍刚结束的退避。 */
  function continueRetreat(a: Agent, nowMs: number): boolean {
    if (!hasRetreatTarget(a)) return false;
    if (nowMs - a.behaviorSinceMs > NPC_BEHAVIOR_TIMEOUT_MS) {
      a.target = null;
      a.done = true;
    } else if (nowMs >= a.waitUntilMs) {
      actFlee(a, nowMs);
    }
    return true;
  }

  function actRest(a: Agent, nowMs: number): void {
    if (a.target !== null) {
      const target = a.target;
      /* 常住成人已走回本人家点时，跨格隔墙靠近不算抵达；仍沿原步进与放弃冷却。 */
      const checkArrivalEntry = a.stage === 'ADULT' && a.hp > 0 && !a.gone && !tethered(a) &&
        target.refId === null && target.x === a.homeX && target.y === a.homeY;
      const childBed = ordinaryBirthStage?.confirmsHotChildHomeRest;
      const originalChildHome = childBed !== undefined && ordinaryBirthStage?.roomId === roomId &&
        a.mode === 'NEAR' && a.stage === 'CHILD' && a.confirmedBirthNpcId === a.npcId &&
        !a.gone && a.hp > 0 && target.refId === null && target.x === a.homeX && target.y === a.homeY;
      // The existing selected child is already going home to REST. A
      // nearby blocked wall, adjacent cell, or the other bunk's identical
      // coordinate does not prove arrival at this original bed slot.
      const r = approach(a, target, NPC_WALK_STEP, originalChildHome ? .05 : 1.2, nowMs,
        originalChildHome ? 'CRAFT_HOME' : checkArrivalEntry);
      if (r === 'ARRIVED') {
        if (!originalChildHome) a.target = null;
        else {
          const mark = craftBirthMarks?.get(a), live = agents;
          const { x, y, homeX, homeY } = a;
          const sameBody = () => agents === live && live.includes(a) &&
            craftBirthMarks?.get(a) === mark && a.mode === 'NEAR' && a.stage === 'CHILD' &&
            a.confirmedBirthNpcId === a.npcId && !a.gone && a.hp > 0 &&
            a.behavior === 'REST' && !a.done && a.target === target &&
            a.x === x && a.y === y && a.homeX === homeX && a.homeY === homeY &&
            nowMs >= a.holdUntilMs && nowMs >= a.waitUntilMs;
          let confirmed = false;
          try {
            confirmed = !!mark && mark.roomId === roomId && mark.birthNpcId === a.npcId &&
              Number.isSafeInteger(mark.bornAtMs) && mark.bornAtMs >= 0 && !mark.cancelled &&
              sameBody() && childBed(a.npcId, mark.bornAtMs, x, y, homeX, homeY, sameBody) && sameBody();
          } catch { /* Unknown is not the original home arrival. */ }
          a.target = null;
          if (!confirmed) {
            // The old failed-home route and cooling remain the fallback.
            // No new sleep/need rule, bed, owner or replacement destination.
            a.done = true;
            a.homeCoolUntilMs = nowMs + NPC_HOME_COOL_MS;
          }
        }
      }
      else if (r === 'GAVE_UP') a.homeCoolUntilMs = nowMs + NPC_HOME_COOL_MS;
      return;
    }
    const dt = NPC_TICK_MS / 1000;
    a.energy = clamp01(a.energy + dt / 40);
    a.hp = clamp01(a.hp + dt / 90);
    if (a.energy >= 0.95 && a.hp >= 0.9) a.done = true;
  }

  function mealSeat(a: Agent): string | null {
    if (ordinaryMeal === undefined || ordinaryMeal.roomId !== roomId || a.mode !== 'NEAR' ||
        a.stage !== 'ADULT' || a.gone || !(a.hp > 0) || tethered(a)) return null;
    try { return ordinaryMeal.seatOf(a.npcId); } catch { return null; }
  }

  function mealCounts(a: Agent): ReadonlyMap<number, number> | null {
    try { return ordinaryMeal?.countsOf(a.npcId) ?? null; } catch { return null; }
  }

  function exactMealDebit(
    a: Agent, seat: string, before: ReadonlyMap<number, number>, itemId: number, had: number, count: number,
  ): boolean {
    if (!Number.isSafeInteger(had) || had <= 0 || before.get(itemId) !== had || count !== had - 1) return false;
    const after = mealCounts(a);
    if (after === null || after.size !== before.size - (count === 0 ? 1 : 0) ||
        (count === 0 ? after.has(itemId) : after.get(itemId) !== count)) return false;
    return [...before].every(([id, n]) => id === itemId || after.get(id) === n) && mealSeat(a) === seat;
  }

  /** No old adult/far/unmarked meal is routed through this native commit. */
  function selectedHotChildMeal(a: Agent): boolean {
    return ordinaryBirthStage?.roomId === roomId && ordinaryBirthStage.commitHotChildMeal !== undefined &&
      a.mode === 'NEAR' && a.stage === 'CHILD' && a.confirmedBirthNpcId === a.npcId;
  }

  function eatOneHotChild(a: Agent, nowMs: number): number {
    const mark = craftBirthMarks?.get(a), commit = ordinaryBirthStage?.commitHotChildMeal;
    if (!commit || !mark || mark.cancelled || mark.roomId !== roomId || mark.birthNpcId !== a.npcId ||
        !Number.isSafeInteger(mark.bornAtMs) || mark.bornAtMs < 0) return 0;
    const live = agents, { x, y, homeX, homeY, hp, hunger, energy, social,
      target, behaviorSinceMs, waitUntilMs, holdUntilMs, done } = a;
    const sameBody = () => selectedHotChildMeal(a) && agents === live && live.includes(a) &&
      craftBirthMarks?.get(a) === mark && !a.gone && a.hp > 0 && a.behavior === 'EAT' &&
      a.x === x && a.y === y && a.homeX === homeX && a.homeY === homeY &&
      a.hp === hp && a.hunger === hunger && a.energy === energy && a.social === social &&
      a.target === target && a.behaviorSinceMs === behaviorSinceMs && a.waitUntilMs === waitUntilMs &&
      a.holdUntilMs === holdUntilMs && nowMs >= holdUntilMs && nowMs >= waitUntilMs && a.done === done && !done;
    if (!sameBody()) return 0;
    const meal = pickMeal(store.npcItems(a.npcId));
    if (meal === null || !sameBody()) return 0;
    // The old periodic encoder rounds the real brain; keep exactly that
    // snapshot but with the original post-meal HP/hunger. No new field.
    const brain = Object.freeze({ ...brainOf(a), hp: r2(clamp01(hp + meal.value * 0.1)),
      hunger: r2(clamp01(hunger - meal.value)) });
    if (!sameBody()) return 0;
    const settled = commit(a.npcId, mark.bornAtMs, meal, brain, sameBody);
    if (settled === 'unconfirmed') {
      unconfirmedChildMeals?.add(a);
      return 0;
    }
    if (settled !== true) return 0;
    // Durable positive first; the already existing hot/stat credit once.
    return creditMeal(a, meal);
  }

  /** Existing ordinary marked near adult's original EAT bite. The old
   * dish, count, HP/hunger and subsequent gap are unchanged. Only the
   * real current incumbent can durably settle its own bag and brain. */
  function eatOneOriginalAdult(a:Agent,nowMs:number,seat:string):boolean|'unconfirmed'{
    const commit=ordinaryMeal?.commitEatBite, before=mealCounts(a);
    if(!commit||before===null||mealSeat(a)!==seat)return false;
    const live=agents,{x,y,homeX,homeY,hp,hunger,energy,social,
      target,behaviorSinceMs,waitUntilMs,holdUntilMs,done}=a;
    const sameBody=()=>ordinaryMeal?.roomId===roomId&&agents===live&&live.includes(a)&&
      !originalAdultHeld(a)&&!a.gone&&a.hp>0&&a.mode==='NEAR'&&a.stage==='ADULT'&&!tethered(a)&&
      a.behavior==='EAT'&&a.x===x&&a.y===y&&a.homeX===homeX&&a.homeY===homeY&&
      a.hp===hp&&a.hunger===hunger&&a.energy===energy&&a.social===social&&
      hunger>=NPC_FULL_HUNGER&&a.target===target&&a.behaviorSinceMs===behaviorSinceMs&&
      a.waitUntilMs===waitUntilMs&&a.holdUntilMs===holdUntilMs&&
      nowMs>=holdUntilMs&&nowMs>=waitUntilMs&&a.done===done&&!done&&originalMeal?.get(a)===undefined;
    let meal:MealChoice|null;
    try{
      if(!sameBody())return false;
      const positive=store.npcItems(a.npcId),seen=new Set<number>();
      for(const {itemId,count} of positive){
        if(seen.has(itemId)||before.get(itemId)!==count)return false;
        seen.add(itemId);
      }
      if(seen.size!==before.size)return false;
      meal=pickMeal(positive);
      if(meal===null||mealSeat(a)!==seat||!sameBody())return false;
    }catch{return false;}
    const brain=Object.freeze({...brainOf(a),hp:r2(clamp01(hp+meal.value*0.1)),
      hunger:r2(clamp01(hunger-meal.value))});
    if(!sameBody())return false;
    const settled=commit(a.npcId,seat,nowMs,before,meal,brain,sameBody);
    if(settled==='unconfirmed'){
      unconfirmedAdultFinalBites?.add(a);
      return 'unconfirmed';
    }
    if(settled!==true)return false;
    creditMeal(a,meal);
    return true;
  }

  function actEat(a: Agent, nowMs: number): void {
    const prev = originalMeal?.get(a);
    originalMeal?.delete(a);
    if (!alive(a)) return;
    if (a.hunger < NPC_FULL_HUNGER) {
      a.done = true;
      return;
    }
    if (selectedHotChildMeal(a)) {
      const eaten = eatOneHotChild(a, nowMs);
      if (eaten === 0) a.done = true;
      else a.waitUntilMs = nowMs + NPC_EAT_GAP_MS;
      return;
    }
    // Only the actual native marked incumbent takes the new transaction.
    // Proved unmarked original adults retain their exact old EAT writer;
    // an unknown person on this selected native core must not debit it.
    if(ordinaryMeal?.roomId===roomId&&ordinaryMeal.commitEatBite!==undefined&&
        ordinaryMeal.eatSeatOf!==undefined&&a.mode==='NEAR'&&a.stage==='ADULT'&&!tethered(a)){
      let nativeSeat:string|null|undefined;
      try{nativeSeat=ordinaryMeal.eatSeatOf(a.npcId);}catch{nativeSeat=null;}
      if(nativeSeat!==undefined){
        const sameOldTicket=nativeSeat!==null&&(a.waitUntilMs===0||
          (prev?.seat===nativeSeat&&prev.beganAt===a.behaviorSinceMs&&prev.untilMs===a.waitUntilMs&&nowMs===prev.untilMs));
        const ate=nativeSeat===null?false:eatOneOriginalAdult(a,nowMs,nativeSeat);
        if(ate!==true){a.done=true;return;}
        a.waitUntilMs=nowMs+NPC_EAT_GAP_MS;
        if(sameOldTicket&&nativeSeat!==null)
          originalMeal?.set(a,{seat:nativeSeat,beganAt:a.behaviorSinceMs,untilMs:a.waitUntilMs});
        return;
      }
    }
    const seat = originalMeal === null ? null : mealSeat(a);
    const before = seat !== null && (a.waitUntilMs === 0 ||
      (prev?.seat === seat && prev.beganAt === a.behaviorSinceMs && prev.untilMs === a.waitUntilMs && nowMs === prev.untilMs))
      ? mealCounts(a) : null;
    let verified = false;
    const eaten = eatOne(a, seat === null || before === null ? undefined : (meal, count) => {
      // Keep the already completed original meal even if the optional evidence fails.
      try { verified = exactMealDebit(a, seat, before, meal.itemId, meal.count, count); } catch { /* Unknown. */ }
    });
    if (eaten === 0) {
      a.done = true;
      return;
    }
    a.waitUntilMs = nowMs + NPC_EAT_GAP_MS;
    if (verified && seat !== null) originalMeal?.set(a, { seat, beganAt: a.behaviorSinceMs, untilMs: a.waitUntilMs });
  }

  function finishOneOriginalBite(
    a: Agent, nowMs: number, due: MealTicket | undefined,
  ): 'not-attempted' | 'confirmed' | 'unconfirmed' {
    if (due === undefined || due.untilMs !== nowMs || a.behavior !== 'PATROL' || a.behaviorSinceMs !== nowMs ||
        a.target !== null || a.hunger < NPC_FULL_HUNGER || a.hunger >= 0.5 ||
        nowMs < a.holdUntilMs || mealSeat(a) !== due.seat) return 'not-attempted';
    const before = mealCounts(a);
    if (before === null) return 'not-attempted';
    let meal: MealChoice | null;
    try {
      const positive = store.npcItems(a.npcId), unique = new Set<number>();
      for (const { itemId, count } of positive) {
        if (unique.has(itemId) || before.get(itemId) !== count) return 'not-attempted';
        unique.add(itemId);
      }
      if (unique.size !== before.size) return 'not-attempted';
      meal = pickMeal(positive);
    } catch {return 'not-attempted';}
    if (meal === null || mealSeat(a) !== due.seat) return 'not-attempted';
    const commit = ordinaryMeal?.commitFinalBite;
    if (commit !== undefined) {
      // The old switch consumed this exact prior meal ticket; no later
      // tick, newly selected dish or incumbent may restart this supplement.
      const live = agents, { x, y, homeX, homeY, hp, hunger, energy, social,
        target, behaviorSinceMs, waitUntilMs, holdUntilMs, done } = a;
      const sameBody = () => ordinaryMeal?.roomId === roomId && agents === live && live.includes(a) &&
        !unconfirmedAdultFinalBites?.has(a) && !a.gone && a.hp > 0 && a.mode === 'NEAR' && a.stage === 'ADULT' &&
        !tethered(a) && a.behavior === 'PATROL' && !done && a.done === done && a.target === target && target === null &&
        a.behaviorSinceMs === behaviorSinceMs && behaviorSinceMs === nowMs && a.waitUntilMs === waitUntilMs &&
        a.holdUntilMs === holdUntilMs && nowMs >= holdUntilMs && nowMs >= waitUntilMs && due.untilMs === nowMs &&
        originalMeal?.get(a) === undefined && a.x === x && a.y === y && a.homeX === homeX && a.homeY === homeY &&
        a.hp === hp && a.hunger === hunger && a.energy === energy && a.social === social &&
        hunger >= NPC_FULL_HUNGER && hunger < 0.5;
      if (!sameBody()) return 'not-attempted';
      const brain = Object.freeze({ ...brainOf(a), hp: r2(clamp01(hp + meal.value * 0.1)),
        hunger: r2(clamp01(hunger - meal.value)) });
      if (!sameBody()) return 'not-attempted';
      const settled = commit(a.npcId,due.seat,nowMs,before,meal,brain,sameBody);
      if (settled === 'unconfirmed') {
        unconfirmedAdultFinalBites?.add(a);
        return 'unconfirmed';
      }
      if (settled !== true) return 'not-attempted';
      creditMeal(a,meal);
      return 'confirmed';
    }
    // The old ticket was already consumed by the normal switch. The actual
    // writer can throw as before, but an optional readback cannot fail a room.
    const remaining = store.adjustNpcItem(a.npcId, meal.itemId, -1);
    try {
      if (!exactMealDebit(a, due.seat, before, meal.itemId, meal.count, remaining)) return 'unconfirmed';
    } catch {return 'unconfirmed';}
    creditMeal(a, meal);
    return 'confirmed';
  }

  function checksCraftHome(a: Agent): boolean {
    if (a.stage !== 'ADULT') return false;
    if (ordinaryCraftHomeRoom === roomId && !tethered(a)) return true;
    // 只核仍保留热成长本人证的同房活体，冷开时已成年或仅在名册者不借证。
    return ordinaryBirthStage?.roomId === roomId && a.mode === 'NEAR' &&
      !a.gone && a.hp > 0 && a.confirmedBirthNpcId === a.npcId;
  }

  /** 同一热成年活体的原家锚：开工照旧选一件，收尾只验原件。 */
  function pickHotCraftRecipe(a: Agent, anchor: Pick<Target, 'x' | 'y'>, recipeStamp?: string): NpcRecipe | null {
    const birthStage = ordinaryBirthStage;
    if (birthStage === undefined || birthStage.roomId !== roomId || a.confirmedBirthNpcId !== a.npcId ||
        anchor.x !== a.homeX || anchor.y !== a.homeY) return null;
    const row = store.getNpc(a.npcId);
    if (row === null || row.stage === 'RETIRED') {
      if (recipeStamp !== undefined) a.gone = true; // 只在原收尾口保留退隐处理。
      return null;
    }
    if (row.roomId !== roomId || row.npcId !== a.npcId || row.stage !== 'ADULT') return null;
    const birth = birthStage.birthOf(row);
    if (birth === undefined || birth.roomId !== roomId || birth.birthNpcId !== a.confirmedBirthNpcId ||
        store.getGenealogy(a.npcId) !== null) return null;
    return pickRecipe(a.npcId, recipeStamp);
  }

  /** 每个实际近景拍至多查一次正在用的开工票；驻足时不结算，仍可发现脚位被堵。 */
  function recheckCraftHomeWork(a: Agent): void {
    const work = a.craftHomeWork;
    if (work === null || a.behavior !== 'CRAFT') return;
    if (checksCraftHome(a) && !a.done && a.target === null && work.untilMs === a.waitUntilMs &&
        Math.hypot(work.x - a.x, work.y - a.y) <= NPC_CRAFT_REACH &&
        canEnterCraftHome(a, work.x, work.y)) return;
    /* 作废后只能从原靠近逻辑重开一轮，不能重用旧截止。 */
    a.craftHomeWork = null;
    a.waitUntilMs = 0;
    a.done = true;
  }

  function actualSeatLifeAtCraftOpen(a: Agent): Readonly<LifeState> | undefined {
    if (ordinarySeatXp?.roomId !== roomId || ordinaryCraftHomeRoom !== roomId ||
        a.mode !== 'NEAR' || a.stage !== 'ADULT' || a.gone || tethered(a)) return undefined;
    try {
      const row = store.getNpc(a.npcId);
      if (row === null || row.roomId !== roomId || row.npcId !== a.npcId || row.stage !== 'ADULT' ||
          store.getGenealogy(a.npcId) !== null) return undefined;
      const life = ordinarySeatXp.lifeOf(row);
      return life === undefined ? undefined : { ...life };
    } catch {
      // An unconfirmed optional owner must not change the original craft.
      return undefined;
    }
  }

  function originalNamedCraftPerson(a:Agent):string|null|undefined {
    try{return ordinaryMarkedJam?.seatOf(a.npcId);}catch{return null;}
  }

  /** The existing named craft due has already consumed its old work ticket.
   * Only the exact current original berry jam settles its old new gain here. */
  function finishOriginalMarkedJam(a:Agent,work:NonNullable<Agent['craftHomeWork']>,
      active:NpcRow,recipe:NpcRecipe,nowMs:number):boolean {
    const port=ordinaryMarkedJam;
    if(port?.roomId!==roomId||ordinaryCraftHomeRoom!==roomId||a.mode!=='NEAR'||a.stage!=='ADULT'||tethered(a)||
        craftRecipeStamp(recipe)!==ORIGINAL_BORN_JAM_STAMP)return false;
    const current=originalNamedCraftPerson(a),opened=work.originalNamedPerson;
    // Only confirmed legacy both at open and now retains the old direct writer.
    if(current===undefined&&opened===undefined)return false;
    if(typeof current!=='string'||opened!==current||ordinarySeatXp?.roomId!==roomId)return true;
    const life=ordinarySeatXp.lifeOf(active);
    if(!life||!sameSeatLife(work.openedUnderSeatLife??null,life)||!sameSeatLife(a.projectedSeatLife,life)||
        !Number.isSafeInteger(a.pendingXp)||a.pendingXp<0||
        (a.pendingXp===0?a.pendingSeatLife!==null:!sameSeatLife(a.pendingSeatLife,life)))return true;
    const live=agents,{x,y,homeX,homeY,level,xp,classes,pendingXp,pendingSeatLife,pendingClassXp,projectedSeatLife}=a;
    const sameBody=()=>agents===live&&live.includes(a)&&!originalAdultHeld(a)&&!a.gone&&a.hp>0&&
      a.mode==='NEAR'&&a.stage==='ADULT'&&!tethered(a)&&a.npcId===active.npcId&&active.roomId===roomId&&
      a.behavior==='CRAFT'&&a.done&&a.target===null&&a.craftHomeWork===null&&a.waitUntilMs===work.untilMs&&
      nowMs>=work.untilMs&&nowMs>=a.holdUntilMs&&a.x===x&&a.y===y&&a.homeX===homeX&&a.homeY===homeY&&
      work.x===homeX&&work.y===homeY&&a.level===level&&a.xp===xp&&a.classes===classes&&a.pendingXp===pendingXp&&
      a.pendingSeatLife===pendingSeatLife&&a.pendingClassXp===pendingClassXp&&a.projectedSeatLife===projectedSeatLife;
    let next:ReturnType<typeof applyNpcXp>,nextClasses:NpcClasses;
    try{
      const old=applyNpcXp(active.level,active.xp,pendingXp);
      let oldClasses=active.classes;
      if(Object.entries(pendingClassXp).some(([id,n])=>!NPC_CLASS_IDS.includes(id as NpcClassId)||
          typeof n!=='number'||!Number.isSafeInteger(n)||n<0))return true;
      for(const id of NPC_CLASS_IDS){const n=pendingClassXp[id];if(n!==undefined&&n>0)oldClasses=accrueClassXp(oldClasses,id,n);}
      const classesEqual=(a:NpcClasses,b:NpcClasses)=>Object.keys(a).length===Object.keys(b).length&&
        Object.entries(a).every(([id,n])=>Object.hasOwn(b,id)&&b[id as NpcClassId]===n);
      if(old.level!==level||old.xp!==xp||!classesEqual(oldClasses,classes))return true;
      next=applyNpcXp(level,xp,NPC_CRAFT_XP);
      nextClasses=accrueClassXp(classes,'BLACKSMITH',NPC_CRAFT_XP);
      // Cold gets only this original earned gain; the old pending earlier
      // personal/vocational gains remain queued and must still project once.
      const cold=applyNpcXp(active.level,active.xp,NPC_CRAFT_XP),combined=applyNpcXp(cold.level,cold.xp,pendingXp);
      let combinedClasses=accrueClassXp(active.classes,'BLACKSMITH',NPC_CRAFT_XP);
      for(const id of NPC_CLASS_IDS){const n=pendingClassXp[id];if(n!==undefined&&n>0)combinedClasses=accrueClassXp(combinedClasses,id,n);}
      if(combined.level!==next.level||combined.xp!==next.xp||!classesEqual(combinedClasses,nextClasses)||!sameBody())return true;
    }catch{return true;}
    let committed:boolean|'unconfirmed';
    try{committed=port.commit(active,current,nowMs,recipe,sameBody);}
    catch(e){unconfirmedMarkedJam.add(a);throw e;}
    if(committed==='unconfirmed'||committed===true&&!sameBody()){
      unconfirmedMarkedJam.add(a);return true;
    }
    if(committed===true){
      stats.crafts++;
      bump(stats.craftRuns,recipe.recipeId,1);
      projectLocalXp(a,next,nowMs);
      a.classes=nextClasses;
    }
    return true;
  }

  function actCraft(a: Agent, nowMs: number): void {
    const checkHome = checksCraftHome(a);
    const bindRecipe = checkHome && ordinaryBirthStage?.roomId === roomId;
    if (a.target !== null) {
      const target = a.target;
      a.craftHomeWork = null;
      const r = approach(a, target, NPC_WALK_STEP, NPC_CRAFT_REACH, nowMs, checkHome ? 'CRAFT_HOME' : false);
      if (r === 'ARRIVED') {
        const untilMs = nowMs + NPC_CRAFT_WORK_MS;
        let recipeStamp: string | undefined;
        if (bindRecipe) {
          // 附加读取抛错时让原故障节拍处理；未验成前不清目标、不启动计时。
          const recipe = pickHotCraftRecipe(a, target);
          const stamp = recipe === null ? null : craftRecipeStamp(recipe);
          if (stamp === null) {
            a.done = true;
            a.waitUntilMs = 0;
            return;
          }
          recipeStamp = stamp;
        }
        a.target = null;
        a.waitUntilMs = untilMs;
        if (checkHome) {
          const openedUnderSeatLife = recipeStamp === undefined ? actualSeatLifeAtCraftOpen(a) : undefined;
          const originalNamedPerson=recipeStamp===undefined&&ordinaryMarkedJam?.roomId===roomId
            ?originalNamedCraftPerson(a):undefined;
          const work = { x: target.x, y: target.y, untilMs,
            ...(openedUnderSeatLife === undefined ? {} : { openedUnderSeatLife }),
            ...(originalNamedPerson===undefined?{}:{originalNamedPerson}) };
          a.craftHomeWork = recipeStamp === undefined ? work : { ...work, recipeStamp };
        }
      } else if (r === 'GAVE_UP') {
        a.homeCoolUntilMs = nowMs + NPC_HOME_COOL_MS;
      }
      return;
    }
    a.done = true;
    const work = a.craftHomeWork;
    a.craftHomeWork = null;
    /* 近景拍已在 act 前查过实脚；结算只消费这次未作废的票，不再重复读地形。 */
    if ((checkHome || work !== null) && (!checkHome || work === null || work.untilMs !== a.waitUntilMs)) {
      a.waitUntilMs = 0;
      return;
    }
    if (bindRecipe) {
      const recipe = work === null || work.recipeStamp === undefined
        ? null : pickHotCraftRecipe(a, work, work.recipeStamp);
      if (recipe === null) {
        a.waitUntilMs = 0;
        return;
      }
      const observation = work === null ? undefined : observeHotCraftStart(a, work, nowMs, recipe);
      const commitJam = ordinaryBirthStage?.commitHotAdultJam;
      if (commitJam !== undefined && work?.recipeStamp === ORIGINAL_BORN_JAM_STAMP) {
        if (observation === undefined) return;
        const mark = craftBirthMarks?.get(a), originalAgents = agents;
        const x = a.x, y = a.y, homeX = a.homeX, homeY = a.homeY;
        const currentLevel = a.level, currentXp = a.xp, currentClasses = a.classes;
        const sameBody = () =>
          mark !== undefined && !mark.cancelled && mark.roomId === roomId &&
          mark.birthNpcId === a.npcId && mark.bornAtMs === observation.completion.bornAtMs &&
          a.confirmedBirthNpcId === a.npcId && agents === originalAgents && originalAgents.includes(a) &&
          craftBirthMarks?.get(a) === mark && a.mode === 'NEAR' && a.stage === 'ADULT' && !a.gone && a.hp > 0 &&
          a.behavior === 'CRAFT' && a.target === null && a.done && a.craftHomeWork === null &&
          x === a.x && y === a.y && homeX === a.homeX && homeY === a.homeY &&
          homeX === work.x && homeY === work.y && nowMs >= a.holdUntilMs &&
          a.waitUntilMs === work.untilMs && nowMs >= work.untilMs &&
          a.level === currentLevel && a.xp === currentXp && a.classes === currentClasses;
        if (!sameBody()) return;
        // Prepare pure local credit before the write, but never queue this
        // already durable work in pendingXp or pendingClassXp.
        const xp = applyNpcXp(currentLevel, currentXp, NPC_CRAFT_XP);
        const classes = accrueClassXp(currentClasses, 'BLACKSMITH', NPC_CRAFT_XP);
        const committed = commitJam(a.npcId, observation.completion.bornAtMs, observation.expected, sameBody);
        if (committed === null || !sameBody()) return;
        observeHotCraftWrite(observation, 121, -3, committed.berries);
        observeHotCraftWrite(observation, 164, 1, committed.jam);
        stats.crafts++;
        bump(stats.craftRuns, recipe.recipeId, 1);
        projectLocalXp(a, xp, nowMs);
        a.classes = classes;
        stageHotCraftResult(a, observation);
        return;
      }
      craftNow(a, nowMs, recipe, undefined, observation);
      if (observation !== undefined) stageHotCraftResult(a, observation);
      return;
    }
    const active = alive(a);
    if(active!==null&&work!==null&&ordinaryMarkedJam?.roomId===roomId&&a.mode==='NEAR'){
      const recipe=pickRecipe(a.npcId);
      if(recipe!==null&&finishOriginalMarkedJam(a,work,active,recipe,nowMs))return;
      craftNow(a,nowMs,recipe,active);
      return;
    }
    if (active !== null) craftNow(a, nowMs, undefined, active);
  }

  /** 只在原生儿童看清原来在家绳内的同一自主目标已越界时收路，不另选人。 */
  function childSocialLeftHome(
    a: Agent, target: Target, player: Readonly<{ id: string; x: number; y: number }>,
  ): boolean {
    if (ordinaryBirthStage === undefined || ordinaryBirthStage.roomId !== roomId ||
        a.mode !== 'NEAR' || a.stage !== 'CHILD' || a.confirmedBirthNpcId !== a.npcId || a.gone || !(a.hp > 0) ||
        target.refId !== player.id) return false;
    const before = Math.hypot(target.x - a.homeX, target.y - a.homeY);
    const after = Math.hypot(player.x - a.homeX, player.y - a.homeY);
    if (!(before <= NPC_CHILD_HOME_RADIUS && Number.isFinite(after) && after > NPC_CHILD_HOME_RADIUS) ||
        playerSnap.some(p => p !== player && p.id === player.id)) return false;
    try {
      if (!sanePoint(a.homeX, a.homeY) || !sanePoint(target.x, target.y) || !sanePoint(player.x, player.y)) return false;
      // 仅在真看到越界时点读本行，避免成长已提交但内核阶段还没跟上。
      const row = store.getNpc(a.npcId);
      if (row === null || row.npcId !== a.npcId || row.roomId !== roomId || row.stage !== 'CHILD') return false;
      const birth = ordinaryBirthStage.birthOf(row);
      return birth !== undefined && birth.roomId === roomId && birth.birthNpcId === a.confirmedBirthNpcId;
    } catch {
      return false;
    }
  }

  /** 已到步才核这位玩家的当前身体；同一拍已有 LOD 读数时用原表，不再问世界。 */
  function confirmsAdultSocialContact(a: Agent, before: { id: string; x: number; y: number }): boolean {
    let snapshot: ReturnType<NpcWorldPort['players']> = playerSnap;
    if (lodAtTick !== stats.ticks) {
      if (contactPlayers === null || contactPlayers.tick !== stats.ticks) {
        contactPlayers = { tick: stats.ticks, snapshot: port.players() };
      }
      snapshot = contactPlayers.snapshot;
    }
    let current: typeof before | null = null;
    for (const p of snapshot) {
      if (p.id !== before.id) continue;
      if (current !== null || !sanePoint(p.x, p.y)) return false;
      current = p;
    }
    return current !== null && Math.hypot(current.x - a.x, current.y - a.y) <= NPC_SOCIAL_CONTACT_REACH &&
      canSocialWhileSheltered(a, current.x, current.y) &&
      ((current.x === before.x && current.y === before.y) || !socialSpanBlocked(a, current.x, current.y));
  }

  /** Positive stale or original intermediate-blocked contact only. No
   * missing-player, path or range policy is changed for the same hot-grown
   * adult; this only refuses false relief and never overwrites the cache. */
  function rejectsStaleHotAdultSocialContact(a: Agent, target: Target,
      before: { id: string; x: number; y: number }, nowMs: number): boolean {
    const read = ordinaryBirthStage?.confirmsHotAdultSocialBody;
    if (read === undefined || ordinaryBirthStage?.roomId !== roomId || a.stage !== 'ADULT' ||
        a.mode !== 'NEAR' || !tethered(a) || a.confirmedBirthNpcId !== a.npcId ||
        a.gone || !(a.hp > 0) || target.refId !== before.id) return false;
    try {
      const { x, y } = a;
      if (!sanePoint(x, y) || !sanePoint(before.x, before.y) ||
          playerSnap.filter(p => p.id === before.id).length !== 1 ||
          Math.hypot(before.x - x, before.y - y) > NPC_SOCIAL_CONTACT_REACH) return false;
      const atLod = lodAtTick === stats.ticks, prior = contactPlayers;
      const snapshot = atLod ? playerSnap :
        prior !== null && prior.tick === stats.ticks ? prior.snapshot : port.players();
      const matches = snapshot.filter(p => p.id === before.id), current = matches[0];
      if (matches.length !== 1 || !current || !sanePoint(current.x, current.y)) return false;
      const distance = Math.hypot(current.x - x, current.y - y);
      // Preserve the original #1170 stale-range branch, including its
      // non-LOD requirement. Within the original range, only the same
      // original intermediate-cell LOS blocker can disprove contact.
      const knownAway = !atLod && (current.x !== before.x || current.y !== before.y) &&
        distance > NPC_SOCIAL_CONTACT_REACH;
      const knownBlocked = distance <= NPC_SOCIAL_CONTACT_REACH && socialSpanBlocked(a,current.x,current.y);
      if (!knownAway && !knownBlocked) return false;
      const mark = nativeCraftBirth(a), live = agents;
      if (mark === null) return false;
      const player = Object.freeze({ id: before.id, x: current.x, y: current.y });
      const sameBody = () => agents === live && live.includes(a) && craftBirthMarks?.get(a) === mark &&
        !mark.cancelled && a.mode === 'NEAR' && a.stage === 'ADULT' && tethered(a) &&
        a.confirmedBirthNpcId === a.npcId && !a.gone && a.hp > 0 && a.behavior === 'SOCIAL' &&
        !a.done && a.target === target && target.refId === before.id && target.x === before.x && target.y === before.y &&
        a.x === x && a.y === y && nowMs >= a.holdUntilMs && nowMs >= a.waitUntilMs;
      if (!sameBody() || !read(a.npcId, mark.bornAtMs, x, y, player, sameBody) || !sameBody()) return false;
      // The native proof rechecks the actual same player/body. Re-read only
      // the existing obstruction for the new positive blocked branch; an
      // unknown or changed wall cannot become a new reason to deny relief.
      return knownAway || (knownBlocked && socialSpanBlocked(a,player.x,player.y) && sameBody());
    } catch { return false; } // Unknown evidence keeps the original grown-adult path.
  }

  /**
   * 追玩家搭话。放弃口径与 `approach` 对齐(堵死 / 沿墙打转),放弃时把玩家 id 记进回避环:
   * 玩家在屋内 / 隔墙时贴墙侧移每拍都成功(`stuckTicks` 恒 0),`social` 又只在抵达时下降,
   * 没有 stall 检测 SOCIAL 就永远是最高分(stuck 车道 M3)。
   * 抵达时必须重置 `bestDist` / `stallTicks`:目标不清,玩家走开后追上去的第一拍不能拿「抵达时的距离」当基准,
   * 否则追得上的玩家会被误判成够不着。
   */
  function actSocial(a: Agent, nowMs: number, talkTarget: Target | null): void {
    const target = a.target;
    if (target === null || target.refId === null) {
      a.done = true;
      return;
    }
    const playerId = target.refId;
    const p = playerSnap.find((q) => q.id === playerId);
    // 旧圈内目标后来出圈也不追；不记回避，手动搭话照旧。
    if (p === undefined || !canSocialWhileSheltered(a, p.x, p.y)) {
      a.target = null;
      a.done = true;
      return;
    }
    if (childSocialLeftHome(a, target, p)) {
      a.target = null;
      a.done = true;
      return;
    }
    const checkArrivalEntry = a.stage === 'ADULT' && a.hp > 0 && !a.gone && !tethered(a) ? 'SOCIAL_CONTACT' : false;
    const childBody = ordinaryBirthStage?.confirmsHotChildSocialBody;
    const originalChildSocial = childBody !== undefined && ordinaryBirthStage?.roomId === roomId &&
      a.mode === 'NEAR' && a.stage === 'CHILD' && a.confirmedBirthNpcId === a.npcId && !a.gone && a.hp > 0;
    // 恢复时仍是同一条路、同一位玩家的本次读数；旧位置的最短距离不适用于新脚位。
    const resumeFrom = checkArrivalEntry && talkTarget === target && Math.hypot(p.x - target.x, p.y - target.y) >= NPC_ARRIVE_EPS
      ? Math.hypot(p.x - a.x, p.y - a.y) : null;
    target.x = p.x;
    target.y = p.y;
    const r = moveToward(a, p.x, p.y, NPC_WALK_STEP, NPC_SOCIAL_CONTACT_REACH,
      originalChildSocial ? 'SOCIAL_CONTACT' : checkArrivalEntry);
    if (r === 'MOVED') {
      const d = Math.hypot(p.x - a.x, p.y - a.y);
      const closerAfterTalk = resumeFrom !== null && resumeFrom <= NPC_SOCIAL_RANGE && d < resumeFrom - 0.25;
      if (d < a.bestDist - 0.25 || closerAfterTalk) {
        a.bestDist = d;
        a.stallTicks = 0;
      } else {
        a.stallTicks++;
      }
    }
    if ((r === 'STUCK' && a.stuckTicks >= NPC_STUCK_TICKS) || a.stallTicks >= NPC_STALL_TICKS) {
      addAvoid(a, playerId, nowMs);
      a.target = null;
      a.done = true;
      return;
    }
    if (r === 'ARRIVED') {
      // 本房成年真正接触原目标后，旧追路的连续堵拍不带到下一段。
      if (ordinaryCraftHomeRoom === roomId && checkArrivalEntry === 'SOCIAL_CONTACT' &&
          nightWatch?.npcId !== a.npcId && a.stuckTicks > 0) {
        a.stuckTicks = 0;
      }
      a.bestDist = Infinity;
      a.stallTicks = 0;
      // 只阻止把过时站位算成已接触；旧路、驻足和重选仍沿原节拍。
      if (ordinaryCraftHomeRoom === roomId && checkArrivalEntry === 'SOCIAL_CONTACT' &&
          !confirmsAdultSocialContact(a, p)) return;
      if (originalChildSocial) {
        const mark = craftBirthMarks?.get(a), live = agents;
        const { x, y, homeX, homeY } = a;
        const sameBody = () => agents === live && live.includes(a) && craftBirthMarks?.get(a) === mark &&
          a.mode === 'NEAR' && a.stage === 'CHILD' && a.confirmedBirthNpcId === a.npcId && !a.gone && a.hp > 0 &&
          a.behavior === 'SOCIAL' && !a.done && a.target === target && target.refId === playerId &&
          a.x === x && a.y === y && a.homeX === homeX && a.homeY === homeY &&
          nowMs >= a.holdUntilMs && nowMs >= a.waitUntilMs;
        try {
          if (!mark || mark.cancelled || mark.roomId !== roomId || mark.birthNpcId !== a.npcId ||
              !Number.isSafeInteger(mark.bornAtMs) || mark.bornAtMs < 0 || !sameBody() ||
              !sanePoint(x,y) || !sanePoint(homeX,homeY) || !sanePoint(p.x,p.y) ||
              Math.hypot(x-homeX,y-homeY) > NPC_CHILD_HOME_RADIUS) return;
          // One original native list per successful brain tick, never a
          // stale LOD position or another player at this target's old point.
          if (contactPlayers === null || contactPlayers.tick !== stats.ticks) {
            contactPlayers = { tick: stats.ticks, snapshot: port.players() };
          }
          const current = contactPlayers.snapshot.filter(q => q.id === playerId);
          if (current.length !== 1 || !sanePoint(current[0]!.x,current[0]!.y)) return;
          const player = Object.freeze({ id: playerId, x: current[0]!.x, y: current[0]!.y });
          const atContact = () => sameBody() &&
            Math.hypot(player.x-x,player.y-y) <= NPC_SOCIAL_CONTACT_REACH &&
            Math.hypot(player.x-homeX,player.y-homeY) <= NPC_CHILD_HOME_RADIUS &&
            canSocialWhileSheltered(a,player.x,player.y) && !socialSpanBlocked(a,player.x,player.y);
          if (!atContact() || !childBody(a.npcId,mark.bornAtMs,x,y,player,sameBody) || !atContact()) return;
        } catch { return; } // Unknown contact cannot relieve the child's social need.
      }
      // The same hot-grown adult may still have arrived at the old LOD
      // point. A positively current player outside the old contact reach
      // disproves only this tick's relief, not the original route.
      if (rejectsStaleHotAdultSocialContact(a, target, p, nowMs)) return;
      a.social = clamp01(a.social - NPC_TICK_MS / 1000 / 10);
      if (a.social < 0.2) {
        a.target = null;
        a.done = true;
      }
    }
  }

  function act(
    a: Agent, nowMs: number, rng: () => number, talkTarget: Target | null, dueMeal: MealTicket | undefined,
  ): void {
    if (a.done || nowMs < a.waitUntilMs) return;
    // 同一 CRAFT 中不拦新路和完工；真正执行别的行为才收走重载负牌。
    if (a.behavior !== 'CRAFT' && craftBirthMarks !== null &&
        craftBirthMarks.get(a)?.cancelled === true) craftBirthMarks.delete(a);
    switch (a.behavior) {
      case 'PATROL': {
        if (a.target?.nightPost === true) {
          if (approach(a, a.target, NPC_WALK_STEP, NPC_NIGHT_POST_EPS, nowMs, true) === 'GAVE_UP') {
            a.nightPostRetryMs = nowMs + NPC_HOME_COOL_MS;
          }
          return;
        }
        if (finishOneOriginalBite(a, nowMs, dueMeal) !== 'not-attempted') return;
        if (a.target === null) setTarget(a, pickPatrolTarget(a, rng));
        const r = approach(a, a.target!, NPC_WALK_STEP, NPC_ARRIVE_EPS, nowMs);
        if (r === 'ARRIVED') {
          a.target = null;
          a.waitUntilMs = nowMs + 1000 + Math.floor(rng() * 2000);
          a.done = true;
        }
        return;
      }
      case 'GATHER': return actGather(a, nowMs);
      case 'HUNT': return actHunt(a, nowMs);
      case 'FLEE': return actFlee(a, nowMs);
      case 'REST': return actRest(a, nowMs);
      case 'EAT': return actEat(a, nowMs);
      case 'CRAFT': return actCraft(a, nowMs);
      case 'SOCIAL': return actSocial(a, nowMs, talkTarget);
    }
  }

  function nearStep(a: Agent, nowMs: number, rng: () => number): void {
    stats.nearSteps++;
    decayNeeds(a, NPC_TICK_MS / 1000);
    if (a.shelteredAfterFlee && (a.stage !== 'ADULT' || a.hp >= NPC_FLEE_HP_RATIO || !inTown(a.x, a.y))) {
      a.shelteredAfterFlee = false;
    }
    if (nowMs < a.holdUntilMs) {
      recheckCraftHomeWork(a);
      continueRetreat(a, nowMs);
      return;
    }
    const point = residentPath && a.stage === 'ADULT' && !a.gone && a.hp > 0
      ? residentPath.next({ npcId: a.npcId, x: a.x, y: a.y, stage: a.stage }) : null;
    const watch = point ?? openNightWatch(a, nowMs);
    if (watch === null && a.target?.nightPost === true) {
      a.target = null;
      a.done = true;
    }
    const sinceThink = nowMs - a.lastThinkMs;
    const interval = a.hp < NPC_FLEE_HP_RATIO ? NPC_THINK_MS : NPC_MIN_DWELL_MS;
    const dueMeal = sinceThink >= NPC_THINK_MS && (a.done || sinceThink >= interval) ? think(a, nowMs, watch) : undefined;
    if (nowMs - a.behaviorSinceMs > NPC_BEHAVIOR_TIMEOUT_MS) {
      a.behaviorSinceMs = nowMs;
      a.target = null;
      a.craftHomeWork = null;
      a.done = true;
    }
    recheckCraftHomeWork(a);
    const talkTarget = a.talkSocialTarget;
    a.talkSocialTarget = null;
    if (point && residentPath && a.behavior === 'PATROL' && !a.done && nowMs >= a.waitUntilMs) {
      // Re-evaluate the next cell every step, including at a shift change.
      // A collision may delay a walk but can never count as an arrival.
      a.target = null;
      if (sanePoint(point.x, point.y) && !port.blocked(Math.floor(point.x), Math.floor(point.y)) &&
          moveToward(a, point.x, point.y, NPC_WALK_STEP, 0.05, true) === 'ARRIVED') {
        residentPath.arrived({ npcId: a.npcId, x: a.x, y: a.y, stage: a.stage });
      }
      return;
    }
    act(a, nowMs, rng, talkTarget, dueMeal);
  }

  /**
   * 摘要模拟(离所有玩家很远):不选择动作或目标,按「在岗时间」走真实端口采集。
   * 遇到对话驻足或退避的这一段只推进需求,不能拿来进食或累计做工。孩子不远采。
   */
  function summaryStep(a: Agent, nowMs: number): void {
    stats.farSteps++;
    const dt = (nowMs - a.lastSummaryMs) / 1000;
    // 先看整个摘要区间:即使驻足或退避在本拍结算前结束,也不能补算这一段。
    const paused = a.lastSummaryMs < a.holdUntilMs || a.summaryRetreated;
    a.lastSummaryMs = nowMs;
    a.summaryRetreated = false;
    a.hunger = clamp01(a.hunger + dt / 1800);
    a.social = clamp01(a.social + dt / 1200);
    if (a.hunger >= 1) a.hp = Math.max(NPC_HP_FLOOR, a.hp - dt / 900);
    if (paused) return;
    if (a.hunger >= 0.5) {
      if (!alive(a)) return;
      for (let i = 0; i < NPC_SUMMARY_MAX_MEALS && a.hunger >= NPC_FULL_HUNGER; i++) {
        if (eatOne(a) === 0) break;
      }
    }
    a.workAccumMs += dt * 1000;
    if (a.workAccumMs < NPC_SUMMARY_WORK_MS) return;
    a.workAccumMs = 0;
    pruneAvoid(a, nowMs);
    const reach = leashReach(a);
    if (reach < NPC_MIN_REACH) return;
    const res = findResource(
      a, Math.min(tethered(a) ? NPC_CHILD_HOME_RADIUS : NPC_GATHER_RANGE, reach), a.avoid.map((e) => e.id), nowMs,
    );
    if (res === null) return;
    const active = alive(a);
    if (active === null) return;
    const got = port.harvest(res.resourceId);
    if (got === null) {
      addAvoid(a, res.resourceId, nowMs);
      return;
    }
    if (receive(a, got, stats.harvested)) {
      stats.harvests++;
      stats.farHarvests++;
      grantXp(a, NPC_GATHER_XP, 'RANGER', nowMs, active);
    }
  }

  function classify(nowMs: number): void {
    playerSnap = [];
    for (const p of port.players()) {
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) playerSnap.push({ id: p.id, x: p.x, y: p.y });
      else stats.badPortOutputs++;
    }
    for (const a of agents) {
      if (originalAdultHeld(a)) continue;
      let d = Infinity;
      for (const p of playerSnap) d = Math.min(d, Math.hypot(p.x - a.x, p.y - a.y));
      const mode = d > LIVING_NPC_FAR_DISTANCE ? 'FAR' : 'NEAR';
      if (mode !== a.mode) {
        originalMeal?.delete(a);
        a.mode = mode;
        a.talkSocialTarget = null;
        a.shelteredAfterFlee = false;
        if (!hasRetreatTarget(a) || nowMs - a.behaviorSinceMs > NPC_BEHAVIOR_TIMEOUT_MS) {
          a.target = null;
          a.done = true;
          a.waitUntilMs = 0;
          a.craftHomeWork = null;
        }
        a.lastSummaryMs = nowMs;
        a.summaryRetreated = false;
      }
    }
  }

  function removeConfirmedOrdinaryRetired(
    room: string, retiredIds: readonly [string] | readonly [string, string], kept: readonly string[],
    confirmsArchive: (npcId: string, bornAtMs: number) => boolean,
    newborn?: Readonly<{ id: string; bornAtMs: number; nowMs: number;
      confirms: () => boolean; brainOf: (row: NpcRow) => NpcBrainState | null }>,
  ): boolean {
    const readNative = ordinaryBirthStage?.canReadHotCraft;
    if (readNative === undefined || room !== roomId || kept.length === 0 ||
        (retiredIds.length !== 1 && retiredIds.length !== 2) || kept.length + retiredIds.length !== agents.length) return false;
    const original = agents, expected = new Set(kept), missing = new Set(retiredIds);
    if (expected.size !== kept.length || missing.size !== retiredIds.length || retiredIds.some((id) => expected.has(id))) return false;
    if (newborn !== undefined && (retiredIds.length !== 1 || agents.length > LIVING_NPC_MAX_ACTIVE ||
        !Number.isFinite(newborn.nowMs) || !Number.isSafeInteger(newborn.bornAtMs) ||
        original.some(a => a.npcId === newborn.id))) return false;
    if (!original.some((a) => expected.has(a.npcId) && a.stage === 'ADULT' && a.mode === 'NEAR')) return false;
    const retained: Array<{ actor: Agent; mark: CraftBirthMark }> = [];
    const departed: typeof retained = [];
    try {
      if (!readNative()) return false;
      for (const a of original) {
        const mark = craftBirthMarks?.get(a);
        if (a.gone || !(a.hp > 0) || a.confirmedBirthNpcId !== a.npcId || mark === undefined ||
            mark.cancelled || mark.roomId !== roomId || mark.birthNpcId !== a.npcId ||
            !Number.isSafeInteger(mark.bornAtMs) || mark.bornAtMs < 0) return false;
        if (missing.delete(a.npcId)) {
          if (a.stage !== 'ADULT') return false;
          departed.push({ actor: a, mark });
        } else {
          if (!expected.delete(a.npcId)) return false;
          retained.push({ actor: a, mark });
        }
      }
      const liveOnSameHome = ({ actor: a, mark }: (typeof retained)[number]): boolean => {
        const live = ordinaryBirthRow(a.npcId);
        const brain = live === null ? null : readBrain(live.row.state);
        return !a.gone && a.hp > 0 && craftBirthMarks?.get(a) === mark && live !== null &&
          live.row.stage === a.stage && live.row.name === a.name && live.bornAtMs === mark.bornAtMs &&
          brain !== null && brain.homeX === a.homeX && brain.homeY === a.homeY;
      };
      const stillRetired = ({ actor: a, mark }: (typeof departed)[number]): boolean =>
        !a.gone && a.hp > 0 && a.stage === 'ADULT' && craftBirthMarks?.get(a) === mark &&
        confirmsArchive(a.npcId, mark.bornAtMs);
      if (expected.size > 0 || missing.size > 0 || departed.length !== retiredIds.length || // 用 > 0:TS 不跟踪 delete,以为 size 还停在前面比过的 1 | 2
          !retained.every(liveOnSameHome) || !departed.every(stillRetired) || !readNative() || agents !== original) return false;
      let arrival: { agent: Agent; source: NpcRow } | null = null;
      if (newborn !== undefined) {
        if (!newborn.confirms()) return false;
        const live = ordinaryBirthRow(newborn.id);
        if (live === null || live.bornAtMs !== newborn.bornAtMs || live.row.stage !== 'CHILD' ||
            Object.hasOwn(live.row.state, 'brain')) return false;
        const anchor = newborn.brainOf(live.row);
        if (anchor === null) return false;
        const row = { ...live.row, state: { ...live.row.state, brain: anchor } };
        const agent = agentFromRow(row, newborn.nowMs, undefined);
        if (agent.confirmedBirthNpcId !== newborn.id || !(agent.hp > 0)) return false;
        arrival = { agent, source: live.row };
      }
      if (!retained.every(liveOnSameHome) || !departed.every(stillRetired)) return false;
      if (newborn !== undefined) {
        const current = ordinaryBirthRow(newborn.id);
        if (arrival === null || current === null || current.bornAtMs !== newborn.bornAtMs ||
            JSON.stringify(current.row) !== JSON.stringify(arrival.source) || newborn.brainOf(current.row) === null ||
            !newborn.confirms()) return false;
      }
      if (!readNative() || agents !== original) return false;
      // Keep every existing survivor object; the two durable operations still
      // belong to their own original transactions, never to this publication.
      const survivors = retained.map(({ actor }) => actor);
      agents = arrival === null ? survivors : [...survivors, arrival.agent].sort((a,b) => cmpStr(a.npcId,b.npcId));
      lodAtTick = -1;
      return true;
    } catch {
      return false;
    }
  }

  function view(a: Agent): NpcAgentView {
    return {
      npcId: a.npcId, stage: a.stage, level: a.level, x: a.x, y: a.y, homeX: a.homeX, homeY: a.homeY,
      behavior: a.behavior, mode: a.mode, needs: needsOf(a, invTotalOf(a.npcId)),
    };
  }

  return {
    hasUnconfirmedOriginalChildMeal(room: string): boolean {
      return room === roomId && agents.some(a => unconfirmedChildMeals?.has(a) === true);
    },
    hasUnconfirmedOriginalAdultFinalBite(room: string, npcId?: string): boolean {
      return room === roomId && agents.some(a => (npcId === undefined || a.npcId === npcId) &&
        unconfirmedAdultFinalBites?.has(a) === true);
    },

    hasUnconfirmedOriginalMarkedApprentice(room:string,npcId?:string):boolean{
      return room===roomId&&agents.some(a=>(npcId===undefined||a.npcId===npcId)&&unconfirmedMarkedApprentices.has(a));
    },

    hasUnconfirmedOriginalMarkedJam(room:string,npcId?:string):boolean{
      return room===roomId&&agents.some(a=>(npcId===undefined||a.npcId===npcId)&&unconfirmedMarkedJam.has(a));
    },

    pinOriginalMarkedApprenticeProgress(row:NpcRow,previous:Readonly<LifeState>){
      if(ordinarySeatXp?.roomId!==roomId||row.roomId!==roomId||row.stage!=='ADULT'||componentStamps===null)return null;
      const live=agents,a=live.find(actor=>actor.npcId===row.npcId);
      if(a===undefined)return undefined;
      if(a.gone||a.stage!=='ADULT'||originalAdultHeld(a)||!sameSeatLife(a.projectedSeatLife,previous)||
          !sameSeatLife(previous,ordinarySeatXp.lifeOf(row)))return null;
      const gain=a.pendingXp,seatLife=a.pendingSeatLife,projected=a.projectedSeatLife,
        classes=a.classes,pendingClasses=a.pendingClassXp,level=a.level,xp=a.xp,
        {x,y,behavior,done,target,craftHomeWork:work,waitUntilMs,holdUntilMs}=a;
      if(!Number.isSafeInteger(gain)||gain<0||(gain===0?seatLife!==null:!sameSeatLife(seatLife,previous)))return null;
      const oldProjected=applyNpcXp(row.level,row.xp,gain);
      if(oldProjected.level!==level||oldProjected.xp!==xp)return null;
      const own=()=>agents===live&&live.includes(a)&&a.npcId===row.npcId&&a.stage==='ADULT'&&!a.gone;
      const current=()=>own()&&!originalAdultHeld(a)&&a.pendingXp===gain&&a.pendingSeatLife===seatLife&&
        a.projectedSeatLife===projected&&a.classes===classes&&a.pendingClassXp===pendingClasses&&a.level===level&&a.xp===xp&&
        a.x===x&&a.y===y&&a.behavior===behavior&&a.done===done&&a.target===target&&
        a.craftHomeWork===work&&a.waitUntilMs===waitUntilMs&&a.holdUntilMs===holdUntilMs;
      const oldWork=work!==null&&work.recipeStamp===undefined&&a.mode==='NEAR'&&behavior==='CRAFT'&&!done&&target===null&&
        work.untilMs===waitUntilMs&&sameSeatLife(work.openedUnderSeatLife??null,previous);
      const oldHunt=behavior==='HUNT'&&!done&&target!==null&&pursuitMarks.get(target)?.ownerBound===true;
      if(!current())return null;
      return Object.freeze({
        current,
        applied(progress:CommittedOrdinarySeatXp){
          // The existing private committed callback owns the actual numeric
          // projection and its old marked work/lease cleanup. Never mint
          // new XP, inherit the old component stamp or clear class gains.
          return own()&&!originalAdultHeld(a)&&progress.roomId===roomId&&progress.seatId===row.npcId&&
            sameSeatLife(previous,progress.previousLife)&&sameSeatLife(a.projectedSeatLife,progress.currentLife)&&
            a.level===progress.level&&a.xp===progress.xp&&a.pendingXp===0&&a.pendingSeatLife===null&&
            a.classes===classes&&a.pendingClassXp===pendingClasses&&componentStamps.get(a)===undefined&&
            (!oldWork||a.craftHomeWork===null&&a.waitUntilMs===0&&a.done)&&(!oldHunt||a.target===null&&a.done);
        },
        hold(){if(own())unconfirmedMarkedApprentices.add(a);},
      });
    },

    load(room: string, nowMs: number): NpcLoadReport {
      if (agents.some(a=>unconfirmedMarkedApprentices.has(a)))throw Error('Original marked apprentice progress is unconfirmed; cannot reload');
      if(agents.some(a=>unconfirmedMarkedJam.has(a)))throw Error('Original marked jam outcome is unconfirmed; cannot reload');
      if (agents.some(a => unconfirmedAdultFinalBites?.has(a) === true))
        throw Error('Original adult final bite outcome is unconfirmed; cannot reload its brain');
      if (agents.some(a => unconfirmedChildMeals?.has(a) === true))
        throw Error('Original child meal outcome is unconfirmed; cannot reload its brain');
      // 写回会同步阶段；先认原来的身体、实际归家路或尚未重选的取消负牌。
      const interruptedHotCraftRoutes = craftBirthMarks !== null && room === roomId &&
        ordinaryBirthStage?.roomId === room ? new Map<Agent, CraftBirthMark>() : null;
      if (interruptedHotCraftRoutes !== null && craftBirthMarks !== null) {
        for (const a of agents) {
          const mark = craftBirthMarks.get(a);
          if (mark === undefined || mark.roomId !== room || mark.birthNpcId !== a.npcId ||
              a.stage !== 'ADULT' || a.gone || !(a.hp > 0) || a.behavior !== 'CRAFT') continue;
          const target = a.target;
          const outbound = !a.done && a.mode === 'NEAR' && a.confirmedBirthNpcId === a.npcId &&
            a.craftHomeWork === null && target !== null && target.refId === null &&
            target.x === a.homeX && target.y === a.homeY;
          if (mark.cancelled || outbound) interruptedHotCraftRoutes.set(a, mark);
        }
      }
      for (const a of agents) persist(a, nowMs);
      const prev = new Map(agents.filter((a) => !a.gone).map((a) => [a.npcId, a]));
      const active: NpcRow[] = [];
      let retired = 0;
      for (const r of store.listNpcs(room)) {
        if (r.stage === 'RETIRED') retired++;
        else active.push(r);
      }
      active.sort((p, q) => cmpStr(p.npcId, q.npcId));
      const take = active.slice(0, LIVING_NPC_MAX_ACTIVE);
      const blockedIds = active.slice(LIVING_NPC_MAX_ACTIVE).map((r) => r.npcId);
      const sameRoom = room === roomId;
      roomId = room;
      agents = take.map((r) => {
        const prior = prev.get(r.npcId);
        const loaded = agentFromRow(r, nowMs, prior);
        // 重载不续这张工票；旧 CRAFT 标签不能在等最短停留时把已作废的工时当成完工。
        if (sameRoom && ordinaryBirthStage !== undefined && ordinaryBirthStage.roomId === room &&
            r.roomId === room && r.stage === 'ADULT' && loaded.hp > 0 && prior !== undefined &&
            prior.stage === 'ADULT' && prior.mode === 'NEAR' && !prior.gone && prior.hp > 0 &&
            prior.confirmedBirthNpcId === r.npcId && prior.behavior === 'CRAFT' && !prior.done &&
            prior.target === null && prior.craftHomeWork !== null &&
            prior.craftHomeWork.untilMs === prior.waitUntilMs && prior.waitUntilMs > 0) {
          const birth = ordinaryBirthStage.birthOf(r);
          if (birth !== undefined && birth.roomId === room && birth.birthNpcId === r.npcId) loaded.done = true;
        }
        const mark = prior === undefined ? undefined : interruptedHotCraftRoutes?.get(prior);
        if (mark !== undefined && ordinaryBirthStage !== undefined && r.roomId === mark.roomId &&
            r.npcId === mark.birthNpcId && r.stage === 'ADULT' && loaded.hp > 0) {
          const birth = ordinaryBirthStage.birthOf(r);
          if (birth?.roomId === mark.roomId && birth.birthNpcId === mark.birthNpcId &&
              craftBirthClock(birth) === mark.bornAtMs) {
            loaded.done = true;
            craftBirthMarks?.set(loaded, { ...mark, cancelled: true });
          }
        }
        return loaded;
      });
      lodAtTick = -1;
      return { roomId, loaded: agents.length, blocked: blockedIds.length, blockedIds, retired };
    },

    appendOrdinaryNewborn(
      room: string, nowMs: number, kept: readonly string[], newbornId: string,
      originalBrainOf: (row: NpcRow) => NpcBrainState | null,
    ): boolean {
      // The already-pinned ordinary native store and the same attached child world.
      // This path neither seeds SQLite nor flushes an older body's pending experience.
      const readNative = ordinaryBirthStage?.canReadHotCraft;
      if (readNative === undefined || room !== roomId || !Number.isFinite(nowMs) ||
          kept.length !== agents.length || agents.length === 0 || agents.length >= LIVING_NPC_MAX_ACTIVE) return false;
      const original = agents, expected = new Set(kept);
      if (expected.size !== kept.length || expected.has(newbornId) || !original.some((a) => a.stage === 'ADULT')) return false;
      const retained = new Map<Agent, Readonly<{ stage: NpcStage; bornAtMs: number }>>();
      try {
        if (!readNative()) return false;
        for (const a of original) {
          if (!expected.delete(a.npcId) || a.gone || !(a.hp > 0) || a.confirmedBirthNpcId !== a.npcId) return false;
          const mark = craftBirthMarks?.get(a), live = ordinaryBirthRow(a.npcId);
          const brain = live === null ? null : readBrain(live.row.state);
          if (mark === undefined || mark.cancelled || mark.roomId !== roomId || mark.birthNpcId !== a.npcId ||
              live === null || live.bornAtMs !== mark.bornAtMs || live.row.stage !== a.stage ||
              brain === null || brain.homeX !== a.homeX || brain.homeY !== a.homeY) return false;
          retained.set(a, { stage: a.stage, bornAtMs: mark.bornAtMs });
        }
        const newborn = ordinaryBirthRow(newbornId);
        if (expected.size !== 0 || newborn === null || newborn.row.stage !== 'CHILD') return false;
        const anchor = originalBrainOf(newborn.row), saved = readBrain(newborn.row.state);
        if (anchor === null || (saved === null ? Object.hasOwn(newborn.row.state, 'brain') :
            saved.homeX !== anchor.homeX || saved.homeY !== anchor.homeY)) return false;
        const row = saved === null ? { ...newborn.row, state: { ...newborn.row.state, brain: anchor } } : newborn.row;
        const arrived = agentFromRow(row, nowMs, undefined);
        if (arrived.confirmedBirthNpcId !== newbornId || agents !== original || !readNative()) return false;
        const current = ordinaryBirthRow(newbornId);
        if (current === null || current.bornAtMs !== newborn.bornAtMs ||
            JSON.stringify(current.row) !== JSON.stringify(newborn.row)) return false;
        for (const a of original) {
          const prior = retained.get(a), mark = craftBirthMarks?.get(a), live = ordinaryBirthRow(a.npcId);
          if (a.gone || prior === undefined || mark === undefined || live === null || a.stage !== prior.stage ||
              live.row.stage !== prior.stage || mark.bornAtMs !== prior.bornAtMs || live.bornAtMs !== prior.bornAtMs) return false;
        }
        if (!readNative() || agents !== original) return false;
        agents = [...original, arrived].sort((a, b) => cmpStr(a.npcId, b.npcId));
        lodAtTick = -1;
        return true;
      } catch {
        // No original writes occurred in this branch; the old reload remains the fallback.
        return false;
      }
    },

    pinOriginalBornExitProgress(row) {
      // Keep the old hot-child path; optionally recognize only a separate
      // proved ADULT load, never an unmarked cold row or a recycled seat.
      if (ordinaryBirthStage?.roomId !== roomId || ordinaryBirthStage.canReadHotCraft === undefined ||
          row.roomId !== roomId || row.stage !== 'ADULT') return undefined;
      const live = agents, matches = live.filter(a => a.npcId === row.npcId);
      if (matches.length === 0) return undefined;
      if (matches.length !== 1) return null;
      const a = matches[0]!;
      const hot = a.confirmedBirthNpcId === a.npcId;
      const cold = a.confirmedBirthNpcId === null ? coldExitBirthMarks?.get(a) : undefined;
      if (!hot && cold === undefined) return undefined;
      const gain = a.pendingXp, pending = a.pendingClassXp, deltas = Object.entries(pending);
      if (gain === 0 && deltas.every(([, n]) => n === 0)) return undefined;
      const mark = craftBirthMarks?.get(a);
      const birth = ordinaryBirthStage.birthOf(row);
      const sameBirth = cold === undefined
        ? !!mark && !mark.cancelled && mark.roomId === roomId && mark.birthNpcId === a.npcId &&
          birth?.roomId === roomId && birth.birthNpcId === a.npcId && craftBirthClock(birth) === mark.bornAtMs &&
          Number.isSafeInteger(mark.bornAtMs) && mark.bornAtMs >= 0
        : a.stage === 'ADULT' && a.confirmedBirthNpcId === null && a.pendingSeatLife === null &&
          a.projectedSeatLife === null && !originalAdultHeld(a) && cold.roomId === roomId &&
          cold.birthNpcId === a.npcId && birth?.roomId === roomId && birth.birthNpcId === a.npcId &&
          craftBirthClock(birth) === cold.bornAtMs &&
          sameColdExitBirth(cold, ordinaryBirthStage.coldExit?.identityOf(row) ?? null);
      if (!sameBirth || !Number.isSafeInteger(gain) || gain <= 0 ||
          !deltas.every(([id,n]) => NPC_CLASS_IDS.includes(id as NpcClassId) &&
            typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) ||
          deltas.reduce((sum,[,n]) => sum + (n ?? 0), 0) !== gain) return null;
      const { stage, x, y, level, xp, classes: warmClasses } = a;
      const warmEntries = Object.entries(warmClasses);
      // The existing hot path can have just durably grown the exact CHILD.
      // The distinct cold pin applies only to this actual loaded ADULT.
      const currentBirth = () => cold === undefined
        ? craftBirthMarks?.get(a) === mark && a.confirmedBirthNpcId === a.npcId
        : coldExitBirthMarks?.get(a) === cold && a.confirmedBirthNpcId === null &&
          stage === 'ADULT' && a.pendingSeatLife === null && a.projectedSeatLife === null && !originalAdultHeld(a);
      const current = () => agents === live && live.includes(a) && currentBirth() &&
        a.npcId === row.npcId &&
        (stage === 'CHILD' || stage === 'ADULT') && a.stage === stage && a.x === x && a.y === y &&
        !a.gone && a.hp > 0 && !unconfirmedChildMeals?.has(a) &&
        a.level === level && a.xp === xp && a.classes === warmClasses &&
        Object.entries(warmClasses).length === warmEntries.length &&
        warmEntries.every(([id,n]) => Object.hasOwn(warmClasses,id) && warmClasses[id as NpcClassId] === n) &&
        a.pendingXp === gain && a.pendingClassXp === pending &&
        Object.entries(pending).length === deltas.length &&
        deltas.every(([id,n]) => Object.hasOwn(pending,id) && pending[id as NpcClassId] === n);
      if (!current()) return null;
      // Exactly the existing persist arithmetic, against the latest cold
      // row. No grant, event, warm clear, write or new inheritance rule.
      const projected = applyNpcXp(row.level, row.xp, gain);
      let classes = row.classes;
      for (const id of NPC_CLASS_IDS) {
        const n = pending[id];
        if (n !== undefined && n > 0) classes = accrueClassXp(classes, id, n);
      }
      // A previously uncertain periodic write or another unaccounted cold
      // change must not make this pending delta count a second time.
      if (projected.level !== level || projected.xp !== xp ||
          Object.entries(classes).length !== warmEntries.length ||
          !warmEntries.every(([id,n]) => Object.hasOwn(classes,id) && classes[id as NpcClassId] === n)) return null;
      const progress = Object.freeze({ level: projected.level, xp: projected.xp,
        classes: Object.freeze({ ...classes }) });
      return current() ? Object.freeze({ progress, current,
        ...(cold === undefined ? {} : { coldLoaded: true as const }) }) : null;
    },

    removeOrdinaryRetired(room, retiredId, kept, confirmsArchive): boolean {
      return removeConfirmedOrdinaryRetired(room, [retiredId], kept, (_npcId, bornAtMs) => confirmsArchive(bornAtMs));
    },

    removeOrdinaryRetiredPair(room, retired, kept, confirmsArchive): boolean {
      return removeConfirmedOrdinaryRetired(room, retired, kept, confirmsArchive);
    },

    exchangeOrdinaryRetiredForNewborn(room, nowMs, proof, kept, confirmsArchive, confirmsNewborn, originalBrainOf): boolean {
      if (proof.retiredId === proof.newbornId) return false;
      return removeConfirmedOrdinaryRetired(room, [proof.retiredId], kept, confirmsArchive,
        { id: proof.newbornId, bornAtMs: proof.wallMs, nowMs, confirms: confirmsNewborn, brainOf: originalBrainOf });
    },

    tick(nowMs: number, rng: () => number): void {
      if (!Number.isFinite(nowMs)) throw new RangeError(`nowMs 必须是有限数,实得 ${nowMs}`);
      stats.ticks++;
      if (lodAtTick < 0 || stats.ticks - lodAtTick >= NPC_LOD_RECHECK_TICKS) {
        classify(nowMs);
        lodAtTick = stats.ticks;
      }
      const farPeriodMs = 1000 / LIVING_NPC_FAR_RATE_HZ;
      for (const a of agents) {
        if (unconfirmedChildMeals?.has(a) || originalAdultHeld(a)) continue;
        const pending = hotGrowth?.get(a);
        if (pending !== undefined) {
          if (a.gone || a.stage !== 'CHILD' || craftBirthMarks?.get(a) !== pending.mark) hotGrowth?.delete(a);
          else if (stats.ticks >= pending.retryTick) {
            // Bounded read retries at most once per eight real NPC ticks;
            // no clock jump, extra simulation tick, or database stage write.
            pending.retries--;
            pending.retryTick = stats.ticks + NPC_TICK_HZ;
            if (acceptHotGrowth(a, pending) || pending.retries === 0) hotGrowth?.delete(a);
          }
        }
        if (a.gone) continue;
        if (a.mode === 'NEAR') nearStep(a, nowMs, rng);
        else {
          if (continueRetreat(a, nowMs)) a.summaryRetreated = true;
          if (nowMs - a.lastSummaryMs >= farPeriodMs) summaryStep(a, nowMs);
        }
        if (!a.gone && !unconfirmedChildMeals?.has(a) && !originalAdultHeld(a)) maybePersist(a, nowMs);
      }
      if (agents.some((a) => a.gone)) agents = agents.filter((a) => !a.gone);
    },

    engage(npcId: string, nowMs: number): boolean {
      if (!Number.isFinite(nowMs)) return false;
      const a = agents.find((x) => x.npcId === npcId && !x.gone);
      if (a === undefined || unconfirmedChildMeals?.has(a) || originalAdultHeld(a)) return false;
      const socialTarget = a.target;
      // 该房键只从已核普通文件档的原居民内核来；不借其他实例或新目标的状态。
      a.talkSocialTarget = ordinaryCraftHomeRoom === roomId && a.stage === 'ADULT' && a.hp > 0 &&
        !tethered(a) && a.mode === 'NEAR' && a.behavior === 'SOCIAL' && !a.done &&
        socialTarget !== null && socialTarget.refId !== null ? socialTarget : null;
      const holdUntilMs = nowMs + NPC_TALK_HOLD_MS;
      const work = a.craftHomeWork;
      const heldThroughMs = Math.max(nowMs, a.holdUntilMs);
      if (work !== null && ordinaryBirthStage?.roomId === roomId && a.confirmedBirthNpcId === a.npcId &&
          a.mode === 'NEAR' && a.hp > 0 && checksCraftHome(a) && a.behavior === 'CRAFT' && !a.done && a.target === null &&
          work.untilMs === a.waitUntilMs && work.untilMs > heldThroughMs && holdUntilMs > heldThroughMs) {
        /* 只顺延本次新增加的驻足区间，保留本人这轮已完成的时间。 */
        const untilMs = holdUntilMs + (work.untilMs - heldThroughMs);
        a.craftHomeWork = { ...work, untilMs };
        a.waitUntilMs = untilMs;
      }
      /* 赋值而不是取最大:再次搭话从**那一刻**重新计时,连点也只会多站 `NPC_TALK_HOLD_MS`。 */
      a.holdUntilMs = holdUntilMs;
      return true;
    },

    projectCommittedChildAdult(room: string, birthNpcId: string, confirmed?: (bornAtMs: number) => boolean): void {
      if (ordinaryBirthStage?.roomId !== room || roomId !== room) return;
      const live = agents;
      const a = live.find(actor => actor.npcId === birthNpcId && actor.confirmedBirthNpcId === birthNpcId &&
        actor.stage === 'CHILD' && !actor.gone && actor.hp > 0);
      if (a === undefined) return;
      if (hotGrowth !== null) {
        const mark = craftBirthMarks?.get(a);
        if (confirmed === undefined || mark === undefined || mark.roomId !== room || mark.birthNpcId !== birthNpcId ||
            hotGrowth.has(a)) return;
        const proof: HotGrowthProof = { mark, confirms: confirmed, retries: HOT_GROWTH_RETRIES, retryTick: stats.ticks + NPC_TICK_HZ };
        hotGrowth.set(a, proof);
        if (acceptHotGrowth(a, proof)) hotGrowth.delete(a);
        return;
      }
      if (confirmed !== undefined) {
        const mark = craftBirthMarks?.get(a);
        if (mark === undefined || mark.roomId !== room || mark.birthNpcId !== birthNpcId ||
            !confirmed(mark.bornAtMs) || agents !== live || craftBirthMarks?.get(a) !== mark ||
            a.stage !== 'CHILD' || a.gone || !(a.hp > 0)) return;
      }
      a.stage = 'ADULT';
    },

    projectCommittedOrdinarySeatXp(progress: CommittedOrdinarySeatXp): void {
      if (ordinarySeatXp?.roomId !== progress.roomId || roomId !== progress.roomId) return;
      const a = agents.find(actor => actor.npcId === progress.seatId && actor.stage === 'ADULT' && !actor.gone);
      if (a === undefined || originalAdultHeld(a)) return;
      const clean = a.pendingXp === 0 && a.pendingSeatLife === null;
      const priorProjection = clean && sameSeatLife(a.projectedSeatLife, progress.previousLife);
      // The original pending-XP handover can already prove the outgoing
      // person's lifetime twice, without a current craft timer. For this
      // selected stored component path only, that permits the same exact
      // incoming cold-row confirmation below; it does not change XP or work.
      const priorPendingComponent = componentStamps !== null && a.pendingXp > 0 &&
        sameSeatLife(a.pendingSeatLife, progress.previousLife) &&
        sameSeatLife(a.projectedSeatLife, progress.previousLife);
      const work = a.craftHomeWork;
      const priorWork = work !== null && work.recipeStamp === undefined &&
        a.mode === 'NEAR' && a.behavior === 'CRAFT' && !a.done && a.target === null &&
        work.untilMs === a.waitUntilMs &&
        sameSeatLife(work.openedUnderSeatLife ?? null, progress.previousLife);
      // A same-seat ID or an old work timer alone cannot prove either person.
      const incoming = progress.currentLife;
      let confirmed = false;
      let incomingComponent: OrdinaryNativeComponentStamp | null = null;
      if ((priorProjection || priorWork || priorPendingComponent) && incoming !== undefined &&
          incoming.generation === progress.previousLife.generation + 1 &&
          incoming.bornAtMs > progress.previousLife.bornAtMs) {
        try {
          const live = store.getNpc(progress.seatId);
          confirmed = live !== null && live.npcId === a.npcId && live.roomId === roomId && live.stage === 'ADULT' &&
            live.level === progress.level && live.xp === progress.xp && sameSeatLife(incoming, ordinarySeatXp.lifeOf(live));
          if (confirmed && live !== null && componentStamps !== null) incomingComponent = componentStampOf(live);
        } catch {
          // Do not cancel or re-key an original craft on an unconfirmed handover read.
        }
      }
      if (priorWork && confirmed && work !== null && a.craftHomeWork === work &&
          !a.done && a.target === null && work.untilMs === a.waitUntilMs) {
        // Recipe inputs and outputs were not touched; only retire this predecessor's work timer.
        a.craftHomeWork = null;
        a.waitUntilMs = 0;
        a.done = true;
      }
      // This native handover committed synchronously before the next AI
      // turn. Its successor cannot resume a known outgoing hunt ticket.
      if (confirmed && a.behavior === 'HUNT' && !a.done && a.target !== null &&
          pursuitMarks.get(a.target)?.ownerBound === true) {
        a.target = null;
        a.done = true;
      }
      if (clean) {
        if (!priorProjection || !confirmed) return;
      } else {
        if (a.pendingXp <= 0 || !sameSeatLife(a.pendingSeatLife, progress.previousLife)) return;
        // 原明确属于前任的个人增量照旧清除；职业和其他快脑事项原样。
        a.pendingXp = 0;
        a.pendingSeatLife = null;
      }
      a.projectedSeatLife = progress.currentLife ?? null;
      a.level = progress.level;
      a.xp = progress.xp;
      // Do not re-key an old body's cosmetic data on an XP-only fallback.
      // Only the already-confirmed incoming original person can replace it.
      if (componentStamps !== null) {
        if (confirmed && incoming !== undefined && incomingComponent && incomingComponent.seatGeneration === incoming.generation &&
            incomingComponent.seatTransferAtMs === incoming.bornAtMs) componentStamps.set(a, incomingComponent);
        else componentStamps.delete(a);
      }
    },

    flush(nowMs: number): void {
      if (agents.some(a=>unconfirmedMarkedApprentices.has(a)))throw Error('Original marked apprentice progress is unconfirmed; cannot flush');
      if(agents.some(a=>unconfirmedMarkedJam.has(a)))throw Error('Original marked jam outcome is unconfirmed; cannot flush');
      if (agents.some(a => unconfirmedAdultFinalBites?.has(a) === true))
        throw Error('Original adult final bite outcome is unconfirmed; cannot flush its brain');
      if (agents.some(a => unconfirmedChildMeals?.has(a) === true))
        throw Error('Original child meal outcome is unconfirmed; cannot flush its brain');
      for (const a of agents) persist(a, nowMs);
      agents = agents.filter((a) => !a.gone);
    },

    agentViews(omitHeldOriginalAdult?: true): NpcAgentView[] {
      // Only original decision callers opt in. Do not read a held body's
      // uncertain inventory just to remove it after constructing its view.
      const visible = omitHeldOriginalAdult === true
        ? agents.filter(a => !originalAdultHeld(a)) : agents;
      return visible.map(view);
    },

    activeBodyOf(npcId: string): NpcActiveBody | null {
      const a = agents.find(agent => agent.npcId === npcId && !agent.gone && agent.hp > 0 && agent.stage !== 'RETIRED' &&
        !unconfirmedChildMeals?.has(agent) && !originalAdultHeld(agent));
      return a ? { npcId: a.npcId, stage: a.stage, x: a.x, y: a.y } : null;
    },

    pinOriginalOrdinaryComponentBody(npcId: string) {
      if (componentStamps === null || ordinaryComponents?.roomId !== roomId) return null;
      const live = agents;
      const a = live.find(actor => actor.npcId === npcId && !actor.gone && actor.hp > 0 &&
        !unconfirmedChildMeals?.has(actor) && !originalAdultHeld(actor));
      if (!a || (a.stage !== 'CHILD' && a.stage !== 'ADULT')) return null;
      const stamp = componentStamps.get(a);
      if (!stamp || stamp.npcId !== npcId || stamp.roomId !== roomId) return null;
      const { stage, x, y } = a;
      const current = () => agents === live && live.includes(a) && componentStamps.get(a) === stamp &&
        a.npcId === npcId && a.stage === stage && a.x === x && a.y === y && !a.gone && a.hp > 0 &&
        !unconfirmedChildMeals?.has(a) && !originalAdultHeld(a);
      return current() ? Object.freeze({ stamp, stage, current }) : null;
    },

    hotAdultBirthBodyOf(room: string, npcId: string): NpcActiveBody | null {
      if (ordinaryBirthStage?.roomId !== room || roomId !== room) return null;
      const a = agents.find(actor => actor.npcId === npcId && actor.confirmedBirthNpcId === npcId &&
        actor.stage === 'ADULT' && !actor.gone && actor.hp > 0 && !unconfirmedChildMeals?.has(actor));
      return a === undefined ? null : { npcId: a.npcId, stage: a.stage, x: a.x, y: a.y };
    },

    acceptHotCraftFrame(room: string, nowMs: number): void {
      if (hotCraft === null || room !== roomId) return;
      for (const a of agents) {
        const staged = hotCraft.staged.get(a);
        if (staged === undefined) continue;
        hotCraft.staged.delete(a);
        if (staged.finishedAtMs !== nowMs) continue;
        try {
          if (nativeCraftBirth(a)?.bornAtMs === staged.bornAtMs) hotCraft.done.set(a, staged);
        } catch {
          // A successful outer resident frame still needs the same original live birth.
        }
      }
    },

    hotAdultCraftCompletionOf(room: string, npcId: string): HotAdultCraftCompletion | null {
      if (hotCraft === null || room !== roomId) return null;
      const a = agents.find((actor) => actor.npcId === npcId);
      const found = a === undefined ? undefined : hotCraft.done.get(a);
      if (a === undefined || found === undefined) return null;
      try {
        return nativeCraftBirth(a)?.bornAtMs === found.bornAtMs ? found : null;
      } catch {
        return null;
      }
    },

    stats(): NpcSimStats {
      return stats;
    },

    drainEvents(): NpcSimEvent[] {
      const out = events;
      events = [];
      return out;
    },

    internalSizes() {
      return { agents: agents.length, events: events.length, maxAvoid: agents.reduce((m, a) => Math.max(m, a.avoid.length), 0) };
    },

    stateHash(): string {
      let s = '';
      for (const a of agents) {
        s += `${a.npcId}|${a.stage}|${a.level}|${a.xp}|${r2(a.x)}|${r2(a.y)}|${r2(a.hp)}|${r2(a.hunger)}|${r2(a.energy)}|${r2(a.social)}|${a.behavior}|${a.mode};`;
      }
      return fnv1a(s).toString(16).padStart(8, '0');
    },
  };
}

/* ═════════════════════ 名册播种 ═════════════════════ */

/**
 * 名册 id → 职业。静态名册(`NpcDef`)没有独立的「角色」字段,稳定的角色键就是 id
 * (`npc_smith`、`npc_miner` …);表里没有的 id 用 id 哈希确定性散列到六个职业,新增名册条目不会漏。
 */
const ROSTER_CLASS: Readonly<Record<string, NpcClassId>> = {
  npc_alchemist: 'ALCHEMIST', npc_baker: 'ALCHEMIST', npc_cook: 'ALCHEMIST', npc_innkeeper: 'ALCHEMIST',
  npc_carpenter: 'BLACKSMITH', npc_miner: 'BLACKSMITH', npc_smith: 'BLACKSMITH',
  npc_hermit: 'MAGE', npc_miko: 'MAGE',
  npc_caravan: 'RANGER', npc_farmer: 'RANGER', npc_fisher: 'RANGER', npc_tamer: 'RANGER',
  npc_geologist: 'SCHOLAR', npc_mayor: 'SCHOLAR', npc_merchant: 'SCHOLAR', npc_scholar: 'SCHOLAR',
  npc_captain: 'SWORDSMAN', npc_ruins_guard: 'SWORDSMAN',
};

export function rosterClassOf(npcId: string): NpcClassId {
  return ROSTER_CLASS[npcId] ?? NPC_CLASS_IDS[fnv1a(npcId) % NPC_CLASS_IDS.length]!;
}

/** 名册 NPC 的初始等级区间:Lv.5–8,比新手玩家略强、远低于玩家软帽 30。 */
const NPC_SEED_LEVEL_MIN = 5;
const NPC_SEED_LEVEL_SPAN = 4;

export interface NpcSeedReport {
  created: string[];
  skipped: string[];
  /** 本次实际发放的出生物资合计(判据用它做库存对账的起点)。 */
  issued: ItemStack[];
}

/**
 * 把静态名册落成初始 `NpcRow`(幂等:已有行不覆盖,也不会重复发放出生物资)。
 * 已在家谱表里的 id(退隐 / 殁世)同样跳过:`upsertNpc` 不看家谱表,重播种会把已归档的 NPC 写活。
 * 出生物资只来自调用方注入的 `starterKitOf`(世界生态预算);内核里不写死任何物品。
 * 先校验整份物资(回调拿到的是尚未入库的行),再写行、再发物资:校验失败什么都不留;
 * 写行之后才失败的后果是「少发」而不是「重复发」(重跑时该行已在 ⇒ 跳过),宁可欠发也不让重跑刷物。
 * 初始职业经验 = 该等级的累计总经验,于是「主职业」从第一天就确定。
 */
export function seedNpcsFromDefs(
  store: LivingWorldStore,
  defs: readonly NpcDef[],
  room: string,
  rng: () => number,
  starterKitOf: (def: NpcDef, row: NpcRow) => readonly ItemStack[],
): NpcSeedReport {
  const created: string[] = [];
  const skipped: string[] = [];
  const issued = new Map<number, number>();
  for (const def of defs) {
    if (store.getNpc(def.id) !== null || store.getGenealogy(def.id) !== null) {
      skipped.push(def.id);
      continue;
    }
    const level = NPC_SEED_LEVEL_MIN + Math.floor(rng() * NPC_SEED_LEVEL_SPAN);
    const x = r2(def.home.x + 0.5), y = r2(def.home.y + 0.5);
    const brain: NpcBrainState = {
      v: 1, x, y, homeX: x, homeY: y,
      hp: 1, hunger: r2(0.1 + rng() * 0.3), energy: r2(0.7 + rng() * 0.3), social: r2(rng() * 0.4),
      behavior: 'PATROL',
    };
    const row: NpcRow = {
      npcId: def.id, roomId: room, name: def.name, stage: 'ADULT',
      level, xp: 0,
      classes: accrueClassXp({}, rosterClassOf(def.id), npcCumulativeXp(level)),
      traits: [], parents: [], homeRoomId: null,
      state: { brain },
    };
    // 整份物资先校验完再动存储:非法叠不会留下半截 NPC 或半份物资
    const kit = starterKitOf(def, row);
    for (const s of kit) {
      if (!isStack(s)) throw new RangeError(`出生物资叠非法:${JSON.stringify(s)}`);
    }
    store.upsertNpc(row);
    for (const s of kit) {
      store.adjustNpcItem(def.id, s.itemId, s.count);
      issued.set(s.itemId, (issued.get(s.itemId) ?? 0) + s.count);
    }
    created.push(def.id);
  }
  return {
    created,
    skipped,
    issued: [...issued.entries()].sort((p, q) => p[0] - q[0]).map(([itemId, count]) => ({ itemId, count })),
  };
}

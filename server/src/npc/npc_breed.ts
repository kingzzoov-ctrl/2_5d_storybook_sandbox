/**
 * 受控繁衍、血脉传承与退隐冷归档内核(设计文档 §3.4;活态世界扩展 Phase 2 的服务端内核之二)。
 *
 * ## 为什么是"纯确定性内核 + 世界端口"
 * 繁衍是服务器内存与实体数量的最大风险点(设计文档 §3.4):人口硬帽、食物扣除、床位占用任何一环
 * 漏了就是刷人口或刷物资。所以这里只对 `LivingWorldStore`(事务与库存不透支由存储机制保证)与
 * `BreedWorldPort`(世界侧事实:床位 / 健康 / 战斗)编程;不读 `Date.now()`、不用
 * `Math.random()` —— 时间 `nowMs` 与随机 `rng` 都由调用方注入,同种子同输入逐字节同结果。
 * 接线(把端口绑到房间系统与 world_sim)是第二波的事,本文件不碰网络、不碰客户端。
 *
 * ## 与快脑(npc_sim / npc_progression)的分工
 * `NpcRow.state` 是共享的自由字段:快脑用 `state.brain`,本文件只读写 `state.breed`,
 * 并且写的时候一律「展开旧 state 再覆盖 breed」,绝不整体替换 —— 覆盖 `state.brain` 就是 bug
 * (tests/WS-FND-212 有判据钉住)。
 *
 * ## 守恒
 * 子代出生**不发任何物资**;双亲的育儿食物走 `store.adjustNpcItem` 真实扣除(经济只出不进);
 * 退隐时库存全部遗赠给继承人或房间遗产池 `estate:<roomId>`,总量不变。
 */

import { createHash } from 'node:crypto';
import { ITEM_BY_ID, itemValue, type ItemDef } from '../../../shared/constants/items.ts';
import { ItemCategory } from '../../../shared/types/entities.ts';
import { LIVING_NPC_MAX_ACTIVE } from './livingworld_limits.ts';
import { BED_SLOTS, parseBedKey } from './bed_scan.ts';
import { canFenceOriginalOrdinaryNpcJamConnection, fenceOriginalOrdinaryNpcJamConnection, hasOriginalNodeSqliteAdapter,
  originalOrdinaryManagedSqlScope, readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from '../db/driver.sqlite.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import { isLazyLivingWorldStoreOf } from '../db/livingworld_lazy_store.ts';
import { LIVING_WORLD_DDL, LIVING_WORLD_MIGRATION_NAME } from '../db/livingworld_schema.ts';
import { checksumOf, LIVING_WORLD_MIGRATION_VERSION } from '../db/repo.ts';
import type { ChronicleRow, ItemStack, LivingWorldStore, NpcClassId, NpcGenealogyRow, NpcRow } from './livingworld_types.ts';
import {
  makeOrdinaryBornComponentCandidates, readOrdinaryBornComponentCandidates, type OrdinaryBornComponentCandidates,
} from './ordinary_born_component_candidates.ts';

/* ═════════════════════ 时间与阈值常量 ═════════════════════ */

/**
 * 世界一天的毫秒数 = `WorldSim.WORLD_DAY_SEC`(1200 秒,world_sim.ts 的 D-07:20 分钟现实时间一天)× 1000。
 * 为什么不直接 import WorldSim:它是 7000+ 行的整个世界模拟,纯函数内核不该为一个常量拖进整棵依赖树;
 * tests/WS-FND-212 有「与 WorldSim.WORLD_DAY_SEC 对账」的判据,防止世界的一天改了而这里没跟着改。
 */
export const GAME_DAY_MS = 1_200_000;

/** 繁衍冷却:游戏内 7 天(设计文档 §3.4)= 7 × 1_200_000 = 8_400_000 毫秒(约 2 小时 20 分钟现实时间)。 */
export const BREED_COOLDOWN_MS = 7 * GAME_DAY_MS;

/**
 * CHILD → ADULT 的成长期:游戏内 3 天(现实约 1 小时)。
 * 取值依据:冷却是 7 天,所以成长期必须明显短于冷却 —— 否则双亲再次繁衍时上一个孩子还没长大,
 * 人口名额被"童年"长期占着,硬帽 24 下的世代更替会慢到玩家看不见变化。
 */
export const CHILD_GROWTH_MS = 3 * GAME_DAY_MS;

/**
 * 高龄退隐年龄:游戏内 30 天(现实约 10 小时),从 `state.breed.bornAtMs` 起算。
 * 取值依据:成年后(第 3 天起)到 30 天共 27 天,足够一位双亲走完约 3–4 个冷却周期的繁衍,
 * 又不会让一个房间的活跃名额被同一批老 NPC 占满一整个周末。
 * 没有 `bornAtMs` 的初始名册 NPC 没有"年龄"可算,**不按年龄退隐**(宁可不退,也不误退任务发布者)。
 */
export const RETIRE_AGE_MS = 30 * GAME_DAY_MS;

/**
 * 每次 `retireDue` 最多退隐几个。
 * 为什么要限流:退隐 = 一次事务 + 库存遗赠 + 一行归档;调用方通常每个慢帧调一次,
 * 若一次性退隐整批老 NPC,既是一次性的写放大,也会让玩家看到"一夜之间镇子空了一半"。
 * 被跳过的 NPC(如托管未结)不占名额,否则卡住的那个会永远堵住队伍。
 */
export const MAX_RETIRE_PER_CALL = 2;

/** 繁衍所需的最低亲密度(双向都要 ≥ 此值;缺关系行按 0)。设计文档 §3.4。 */
export const BREED_MIN_AFFINITY = 80;

/**
 * 育儿食物消耗(件数,双亲合计)。
 * 实测依据:冻结表 `ITEM_LIST` 经 `isFoodItem` 过滤后共 12 件,`itemValue` 升序为
 * 10(露水甜莓)、14、18、24、28、34(厚吐司),以及 110、120、130、160、180、260(庆典蛋糕),中位数 72。
 * 取 6 件 ⇒ 全用最便宜的甜莓折价 60,全用 34 的厚吐司折价 204,按中位数折价 432
 * (扣除时便宜的先用,见 `foodStacksOf`)。这是玩法取舍,不是产出实测:
 *  - 不取 1–2 件:否则硬帽以内的繁衍门槛实质上只剩冷却,育儿不再是一次需要攒物资的决定;
 *  - 不取 20 件:两位只会采集的新手 NPC 凑不齐,世代更替就停摆。
 * 它是玩法旋钮,判据按常量计算而不写死 6,调整只改这一处。
 */
export const BREED_FOOD_COST = 6;

/** 子代从双亲各自主职业继承的起始熟练经验(小额:只够"有这个职业的苗头")。 */
export const BREED_CLASS_INHERIT_XP = 10;

/** 子代每个性格词条槽位发生变异(不再从双亲词条里挑,改从整个词条池里抽;可能碰巧抽到双亲也有的词条)的概率。 */
export const BREED_TRAIT_MUTATION_CHANCE = 0.15;

/** 子代继承 2 个词条(而不是 1 个)的概率。 */
export const BREED_TWO_TRAITS_CHANCE = 0.5;

/** 外貌配色基因每条通道的变异概率与变异幅度(±)。 */
export const BREED_GENE_MUTATION_CHANCE = 0.1;
export const BREED_GENE_MUTATION_SPAN = 24;

/** 性格词条池(变异与"双亲都没词条"时的来源)。含设计文档点名的四个。 */
export const BREED_TRAIT_POOL: readonly string[] = [
  '慷慨', '精明', '好战', '好奇', '胆小', '乐天', '勤勉', '慵懒', '固执', '机敏',
];

/** 子代起名用的名字池;名字只是装饰,允许重名。 */
export const BREED_NAME_POOL: readonly string[] = [
  '小满', '阿禾', '青桔', '团子', '雾灯', '铃兰', '麦穗', '竹影',
  '松果', '晴川', '红豆', '暮雪', '栗子', '星子', '云苔', '芥末',
];

/* ═════════════════════ 数据口径 ═════════════════════ */

/** 外貌配色基因:三条通道,各是 0..255 的整数(调色板下标),渲染侧自行映射。 */
export interface BreedGenes {
  skin: number;
  hair: number;
  outfit: number;
}

/**
 * `NpcRow.state.breed` 子对象。读取时容忍缺失与脏值(缺失 = 没有这条记录),写入时只覆盖
 * 本文件拥有的键,保留 `breed` 内其它未知键与 `state` 的其它顶层键(如快脑的 `brain`)。
 */
export interface BreedState {
  /** 上次繁衍(作为双亲)的毫秒时间;从未繁衍 = 缺失。 */
  lastBredAtMs?: number;
  /** 子女 npcId,按出生先后追加(含已归档的)。 */
  children?: string[];
  /** 出生毫秒时间(只有繁衍出来的子代有)。 */
  bornAtMs?: number;
  genes?: BreedGenes;
  /** 子代占用的床位(世界侧给的 `BedRef` 原样存下);退隐时据此 `releaseBed`,否则每次出生都永久吃掉一张床。 */
  bed?: BedRef;
}

/** 一张床位。`homeRoomId` 是床所在民居(rooms 系统的房间 id),`bedKey` 由世界侧定义,内核只原样回传。 */
export interface BedRef {
  homeRoomId: string;
  bedKey: string;
}

/**
 * 世界端口:第二波绑到房间系统与 world_sim;内核只通过它读世界事实,不实现它。
 *
 * 守恒与确定性的分工:
 *  - 床位占用的**守恒由世界侧保证**:同一张床在 `releaseBed` 之前不得被第二次 `reserveBed` 成功;
 *    内核保证每次 `reserveBed` 成功之后,要么提交成功(床归子代,记入 `state.breed.bed`),
 *    要么调用 `releaseBed`(store 写入失败),不会留下孤儿预订。
 *  - **确定性由世界侧保证**:同一世界状态下 `findFreeBed` 必须返回同一张床(例如按 bedKey 字典序取
 *    第一张空床);内核不挑床。`isHealthy` / `isInCombat` / `lastPlayerInteractionMs` 必须是
 *    世界状态的纯函数(不读墙钟、不掷骰)。
 *  - 全部同步;端口方法不得回调 store(内核正处在 store 的调用链上)。
 */
export interface BreedWorldPort {
  /** 纯查询:房间 `roomId` 里当前一张空闲的民居床位;没有 ⇒ null。不得产生任何占位副作用。 */
  findFreeBed(roomId: string): BedRef | null;
  /** 占住这张床;它已被占 ⇒ false 且不改动(查询与占位之间世界可能变了,所以要返回值)。 */
  reserveBed(bed: BedRef): boolean;
  /** 释放一次预订;幂等 —— 释放没被占的床不抛错。必须不抛错(失败回滚路径上不能再出新错)。 */
  releaseBed(bed: BedRef): void;
  /** 此刻是否健康(未受伤 / 未患病 / 未饿到虚弱)。 */
  isHealthy(npcId: string): boolean;
  /** 此刻是否在战斗中。 */
  isInCombat(npcId: string): boolean;
  /**
   * 最近一次被玩家互动的毫秒时间;从未被互动 ⇒ null。**内核不再读它**:「无人搭话即退隐」规则已整体删除
   * (用户 12-07 第五批裁决)。口子留着只因 `bed_port.ts` 转发它、WS-FND-505 钉着转发,与它们同轮移除。
   */
  lastPlayerInteractionMs(npcId: string): number | null;
}

/** 繁衍被拒的结构化原因;一个原因对应一道闸,按"便宜的先查"排序,见 `BREED_GATE_OF`。 */
export type BreedRejectReason =
  | 'POPULATION_FULL'
  | 'SAME_NPC'
  | 'PARENT_NOT_FOUND'
  | 'PARENT_NOT_ADULT'
  | 'CLOSE_KIN'
  | 'AFFINITY_TOO_LOW'
  | 'NOT_HEALTHY'
  | 'IN_COMBAT'
  | 'COOLDOWN'
  | 'NO_BED'
  | 'INSUFFICIENT_FOOD';

/** 拒绝原因 → 闸门序号(1 人口 · 2 双亲资格 · 3 关系 · 4 状态 · 5 冷却 · 6 居住 · 7 食物)。 */
export const BREED_GATE_OF: Readonly<Record<BreedRejectReason, number>> = {
  POPULATION_FULL: 1,
  SAME_NPC: 2,
  PARENT_NOT_FOUND: 2,
  PARENT_NOT_ADULT: 2,
  CLOSE_KIN: 2,
  AFFINITY_TOO_LOW: 3,
  NOT_HEALTHY: 4,
  IN_COMBAT: 4,
  COOLDOWN: 5,
  NO_BED: 6,
  INSUFFICIENT_FOOD: 7,
};

export interface BreedInput {
  roomId: string;
  aId: string;
  bId: string;
  nowMs: number;
  rng: () => number;
}

export type BreedResult =
  | { ok: true; child: NpcRow; consumed: ItemStack[]; bed: BedRef }
  | { ok: false; reason: BreedRejectReason; gate: number };

const ordinaryBirthColourRooms = new WeakMap<LivingWorldStore, string>();

/** 普通文件档装配绑定实际调度用的同一库对象；不读写存档，也不将另一房绑定到它。 */
export function bindOrdinaryBirthColourRoom(store: LivingWorldStore, roomId: string): void {
  const bound = ordinaryBirthColourRooms.get(store);
  if (bound === roomId) return;
  if (bound !== undefined) throw new Error('ORDINARY_BIRTH_COLOUR_ROOM_CONFLICT');
  ordinaryBirthColourRooms.set(store, roomId);
}

/** 仅表示已经核过普通文件库的同对象、同房，不是亲缘或行为许可。 */
export function isBoundOrdinaryFileNpcRoom(store: LivingWorldStore, roomId: string): boolean {
  return ordinaryBirthColourRooms.get(store) === roomId;
}

/** 退隐原因。目前只有高龄一种:「无人搭话」规则已删除,见 `retireReasonOf`。 */
export type RetireReason = 'AGE';

export interface RetiredRecord {
  npcId: string;
  reason: RetireReason;
  /** 受赠者 npcId(按字典序);进了遗产池则为空数组。 */
  heirs: string[];
  /** 没有任何继承人 ⇒ 库存转入 `estate:<roomId>`。 */
  toEstate: boolean;
  /** 实际遗赠的清单(itemId 升序)。 */
  bequest: ItemStack[];
}

export interface RetireSkip {
  npcId: string;
  reason: 'ESCROW_OUTSTANDING';
}

export interface RetireResult {
  retired: RetiredRecord[];
  skipped: RetireSkip[];
}

/* ═════════════════════ 纯辅助 ═════════════════════ */

/** 房间遗产池的库存持有者 id:没有 NPC 行的库存持有者(内存参考存储允许;库存行不要求 NPC 行存在)。 */
export function estateHolderId(roomId: string): string {
  return `estate:${roomId}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finiteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function readGenes(v: unknown): BreedGenes | undefined {
  if (!isRecord(v)) return undefined;
  const skin = finiteNum(v.skin);
  const hair = finiteNum(v.hair);
  const outfit = finiteNum(v.outfit);
  if (skin === undefined || hair === undefined || outfit === undefined) return undefined;
  return { skin, hair, outfit };
}

function readBed(v: unknown): BedRef | undefined {
  if (!isRecord(v)) return undefined;
  if (typeof v.homeRoomId !== 'string' || typeof v.bedKey !== 'string') return undefined;
  return { homeRoomId: v.homeRoomId, bedKey: v.bedKey };
}

/** 读 `state.breed`;缺失或脏值一律当"没有这条记录",绝不抛错(state 是自由字段,别人可能写过奇怪的东西)。 */
export function readBreedState(state: Record<string, unknown>): BreedState {
  const raw = state.breed;
  if (!isRecord(raw)) return {};
  const out: BreedState = {};
  const last = finiteNum(raw.lastBredAtMs);
  if (last !== undefined) out.lastBredAtMs = last;
  if (Array.isArray(raw.children)) out.children = raw.children.filter((c): c is string => typeof c === 'string');
  const born = finiteNum(raw.bornAtMs);
  if (born !== undefined) out.bornAtMs = born;
  const genes = readGenes(raw.genes);
  if (genes !== undefined) out.genes = genes;
  const bed = readBed(raw.bed);
  if (bed !== undefined) out.bed = bed;
  return out;
}

/**
 * 返回新的 `state`:展开旧 state、再展开旧 `breed`、最后覆盖 `patch`。
 * 为什么必须展开而不是整体替换:`state.brain`(快脑)与 `breed` 内本文件不认识的键都要原样保留。
 */
export function withBreedState(state: Record<string, unknown>, patch: BreedState): Record<string, unknown> {
  const prev = isRecord(state.breed) ? state.breed : {};
  return { ...state, breed: { ...prev, ...patch } };
}

/**
 * 近亲判定(不得配对)。近亲禁令来自任务书(设计文档 §3.4 没有近亲条款),口径取最小,只拦两种:
 *  - 父母—子女:一方的 `parents` 含另一方的 id;
 *  - 同父同母的兄弟姐妹:双方都恰有两位双亲且双亲集合相同(半血缘只共一位双亲,不算)。
 * 祖孙、叔侄、半血缘均**不拦** —— 这是设计决定,已在汇报里列为需要主代理或用户确认。
 * 双亲已归档(行不在 npcs)也照样判得出,因为靠的是 `parents` 里存的 id,不是活人名单。
 */
export function isCloseKin(a: NpcRow, b: NpcRow): boolean {
  if (a.parents.includes(b.npcId) || b.parents.includes(a.npcId)) return true;
  if (a.parents.length !== 2 || b.parents.length !== 2) return false;
  const pa = [...a.parents].sort();
  const pb = [...b.parents].sort();
  return pa[0] === pb[0] && pa[1] === pb[1];
}

/**
 * 什么算"育儿食物"。口径取自冻结表 `shared/constants/items.ts` 的 `category` 与 `tags`(不是名字匹配):
 *  - 料理类(`ItemCategory.FOOD`)且带 `料理` 标签,并排除 `整蛊料理`(恶作剧锅,效果是变形 / 浮空,
 *    不是能喂孩子的饭)、`驯养道具` 与 `饲料`(喂动物的);
 *  - 自然采集类(`ItemCategory.NATURAL`)且带 `水果` 或 `谷物` 标签(甜莓、蜜桃、小麦、香蕉);
 *  - 价值 ≤ 0 的占位物一律不算(温泉橘 value=0,手册标注"用途与数值待平衡"):没有价值的东西抵不了育儿消耗。
 * 冻结表现状里只有 `驯养道具` 与 `料理` 同时出现(森林百果驯兽饼干);`整蛊料理`、`饲料` 目前不与 `料理` 同现,
 * 对它们的排除是防表日后给同一件物品打两个标签。判定拆成纯函数 `isFoodDef`(只看 category / tags / value),
 * 才能用合成条目把每个分支逐条钉住(tests/WS-FND-212),不必等冻结表里恰好出现对应的物品。
 * 只看 tags 会误判:`滑溜溜香蕉皮`(恶作剧道具)带 `水果` 标签,`牧场动物自动饲育槽`(家具)带 `谷物`
 * 标签,所以必须先限定 category。半成品食材(面粉、果酱)留给料理配方,不当育儿食物。
 */
export function isFoodDef(def: Pick<ItemDef, 'category' | 'tags' | 'value'>): boolean {
  if (def.value <= 0) return false;
  const tags = def.tags;
  if (def.category === ItemCategory.FOOD) {
    return tags.includes('料理') && !tags.includes('整蛊料理')
      && !tags.includes('驯养道具') && !tags.includes('饲料');
  }
  if (def.category === ItemCategory.NATURAL) return tags.includes('水果') || tags.includes('谷物');
  return false;
}

/** 按 itemId 查冻结表再判 `isFoodDef`;表里没有的 id 一律不算食物。 */
export function isFoodItem(itemId: number): boolean {
  const def = ITEM_BY_ID.get(itemId);
  return def !== undefined && isFoodDef(def);
}

/** 活跃人口 = 房间内 CHILD + ADULT 行数(RETIRED 不占名额)。 */
export function activePopulation(store: LivingWorldStore, roomId: string): number {
  let n = 0;
  for (const r of store.listNpcs(roomId)) if (r.stage === 'CHILD' || r.stage === 'ADULT') n++;
  return n;
}

/* ═════════════════════ 繁衍 ═════════════════════ */

function reject(reason: BreedRejectReason): BreedResult {
  return { ok: false, reason, gate: BREED_GATE_OF[reason] };
}

/** 单向亲密度;缺关系行按 0(没有往来就谈不上亲密,设计文档 §3.4)。 */
function affinityOf(store: LivingWorldStore, fromId: string, toId: string): number {
  return store.getRelation(fromId, toId)?.affinity ?? 0;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** 等概率挑一个;`Math.min` 兜住 rng 恰为 1 的越界(约定 rng ∈ [0,1))。 */
function pickOne<T>(items: readonly T[], rng: () => number): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

interface FoodTake {
  holderId: string;
  itemId: number;
  count: number;
}

/** 某位双亲名下的食物叠:便宜的在前、同价按 itemId 升序 —— 先用普通食材,把贵重料理留给自己。 */
function foodStacksOf(store: LivingWorldStore, npcId: string): ItemStack[] {
  return store.npcItems(npcId)
    .filter((s) => isFoodItem(s.itemId))
    .sort((x, y) => (itemValue(x.itemId) - itemValue(y.itemId)) || (x.itemId - y.itemId));
}

/**
 * 规划育儿食物的扣除:先扣 A、再扣 B,各自按 `foodStacksOf` 的顺序,凑满 `BREED_FOOD_COST` 为止。
 * 凑不满 ⇒ null,**不做部分扣除**(闸 7 在预订床位之前判,所以拒绝时世界与存储都没动过)。
 */
function planFoodTakes(store: LivingWorldStore, aId: string, bId: string): FoodTake[] | null {
  const takes: FoodTake[] = [];
  let need = BREED_FOOD_COST;
  for (const holderId of [aId, bId]) {
    for (const s of foodStacksOf(store, holderId)) {
      if (need === 0) break;
      const count = Math.min(s.count, need);
      takes.push({ holderId, itemId: s.itemId, count });
      need -= count;
    }
  }
  return need === 0 ? takes : null;
}

/** 把扣除计划按 itemId 升序合并成一份清单(`BreedResult.consumed`),不区分谁出的。 */
function mergeTakes(takes: readonly FoodTake[]): ItemStack[] {
  const byItem = new Map<number, number>();
  for (const t of takes) byItem.set(t.itemId, (byItem.get(t.itemId) ?? 0) + t.count);
  return [...byItem.entries()].sort((p, q) => p[0] - q[0]).map(([itemId, count]) => ({ itemId, count }));
}

/**
 * 子代 npcId:由 (房间, 双亲, 出生时刻) 哈希而来 —— 确定性,且不消耗 rng(rng 留给性状);
 * 双亲按字典序排,所以 (A,B) 与 (B,A) 同一时刻得到同一个 id。撞上已有 id(含已归档)才加盐重算,
 * 因为「在世 + 已归档 = 初始 + 累计出生」要求 id 永不复用。
 */
function newChildId(store: LivingWorldStore, roomId: string, aId: string, bId: string, nowMs: number): string {
  const [p, q] = [aId, bId].sort();
  for (let salt = 0; ; salt++) {
    const id = `npc_kid_${sha256Hex(`${roomId}|${p}|${q}|${nowMs}|${salt}`).slice(0, 12)}`;
    if (store.getNpc(id) === null && store.getGenealogy(id) === null) return id;
  }
}

/** 主职业 = 熟练经验最高的职业;同分取字典序靠前者(先排序再严格大于才替换)。没有任何职业 ⇒ null。 */
function mainClassOf(row: NpcRow): NpcClassId | null {
  let best: NpcClassId | null = null;
  let bestXp = -Infinity;
  for (const id of (Object.keys(row.classes) as NpcClassId[]).sort()) {
    const xp = row.classes[id] ?? 0;
    if (xp > bestXp) {
      best = id;
      bestXp = xp;
    }
  }
  return best;
}

/** 双亲各把自己的主职业传下去 `BREED_CLASS_INHERIT_XP` 点;两人主职业相同则叠加。 */
function inheritClasses(a: NpcRow, b: NpcRow): Partial<Record<NpcClassId, number>> {
  const out: Partial<Record<NpcClassId, number>> = {};
  for (const parent of [a, b]) {
    const main = mainClassOf(parent);
    if (main !== null) out[main] = (out[main] ?? 0) + BREED_CLASS_INHERIT_XP;
  }
  return out;
}

/**
 * 词条:取双亲词条并集(字典序,保证确定性)里的 1–2 个;每个槽位以 `BREED_TRAIT_MUTATION_CHANCE`
 * 变异成词条池里别的词条。并集不够填满槽位时从词条池补 —— 双亲都没词条的子代也该有性格。
 * rng 抽取顺序固定:先「几个」,再每个槽位依次「是否变异」「挑哪个」。
 */
function inheritTraits(a: NpcRow, b: NpcRow, rng: () => number): string[] {
  const union = [...new Set([...a.traits, ...b.traits])].sort();
  const want = rng() < BREED_TWO_TRAITS_CHANCE ? 2 : 1;
  const picked: string[] = [];
  for (let slot = 0; slot < want; slot++) {
    const mutate = rng() < BREED_TRAIT_MUTATION_CHANCE;
    const fresh = (from: readonly string[]): string[] => from.filter((t) => !picked.includes(t));
    let candidates = fresh(mutate ? BREED_TRAIT_POOL : union);
    if (candidates.length === 0) candidates = fresh(BREED_TRAIT_POOL);
    picked.push(pickOne(candidates, rng));
  }
  return picked;
}

const GENE_CHANNELS = ['skin', 'hair', 'outfit'] as const;

/** 初始名册没有基因记录:由 npcId 哈希出一组稳定的基因,避免"没有基因的人生不出有基因的孩子"。 */
function baseGenesOf(npcId: string): BreedGenes {
  const h = createHash('sha256').update(`genes|${npcId}`).digest();
  return { skin: h[0], hair: h[1], outfit: h[2] };
}

function genesOf(row: NpcRow): BreedGenes {
  return readBreedState(row.state).genes ?? baseGenesOf(row.npcId);
}

/** 只为这次新生取三槽样本：每槽用三段 32 位值，不读进程时钟，不要求配色唯一。 */
function birthColourSamples(roomId: string, npcId: string): (word: number) => number {
  const digest = createHash('sha512').update(JSON.stringify(['v1-ordinary-birth-colour@1', roomId, npcId])).digest();
  return (word) => digest.readUInt32BE(word * 4) / 0x100000000;
}

/** 每条通道:取双亲之一，再以小概率 ± 变异，钳到 0..255。 */
function mixGenes(
  a: BreedGenes, b: BreedGenes, rng: () => number, samples?: (word: number) => number,
): BreedGenes {
  const out: BreedGenes = { skin: 0, hair: 0, outfit: 0 };
  let word = 0;
  for (const ch of GENE_CHANNELS) {
    /* 新骰只挑配色；原流仍按原变异判定决定是否额外抽一次。 */
    const legacyFromA = rng() < 0.5;
    const legacyMutates = rng() < BREED_GENE_MUTATION_CHANCE;
    const legacyDelta = legacyMutates ? rng() : 0;
    const fromA = samples === undefined ? legacyFromA : samples(word) < 0.5;
    const mutates = samples === undefined ? legacyMutates : samples(word + 1) < BREED_GENE_MUTATION_CHANCE;
    let v = fromA ? a[ch] : b[ch];
    if (mutates) {
      const delta = samples === undefined ? legacyDelta : samples(word + 2);
      v += Math.round((delta * 2 - 1) * BREED_GENE_MUTATION_SPAN);
    }
    out[ch] = Math.max(0, Math.min(255, Math.round(v)));
    word += 3;
  }
  return out;
}

/** 原 rng 抽取顺序固定:名字 → 词条 → 基因。 */
function buildChild(
  a: NpcRow, b: NpcRow, npcId: string, bed: BedRef, nowMs: number, rng: () => number, keyedColour: boolean,
): NpcRow {
  const name = pickOne(BREED_NAME_POOL, rng);
  const traits = inheritTraits(a, b, rng);
  const samples = keyedColour ? birthColourSamples(a.roomId, npcId) : undefined;
  const genes = mixGenes(genesOf(a), genesOf(b), rng, samples);
  return {
    npcId,
    roomId: a.roomId,
    name,
    stage: 'CHILD',
    level: 1,
    xp: 0,
    classes: inheritClasses(a, b),
    traits,
    parents: [a.npcId, b.npcId].sort(),
    homeRoomId: bed.homeRoomId,
    state: withBreedState({}, { bornAtMs: nowMs, genes, bed: { homeRoomId: bed.homeRoomId, bedKey: bed.bedKey } }),
  };
}

/**
 * 繁衍。七道闸按"便宜的先查"依次判,第一道不过的给出结构化原因;全过才动手:
 *  1 预订床位(事务外,可回滚)→ 2 一个 `store.atomic` 写完所有行 → 3 失败则释放床位并原样重抛。
 * 为什么床位先订、store 后写:床位在世界侧,无法并入 store 事务;先订后写,写失败还能放回去,
 * 反过来(先写后订)订不上时就得手工回滚一整个事务。
 */
type NativeBirthReservation = 'ready' | 'POPULATION_FULL' | 'NO_BED' | 'id-taken' | 'unknown';
const originalMaxBedSlots = Math.max(...Object.values(BED_SLOTS));

function nativeBedSlot(bed: BedRef) {
  const slot = parseBedKey(bed.bedKey);
  return slot !== null && bed.homeRoomId.length > 0 && [slot.x,slot.y,slot.slot].every(Number.isSafeInteger) &&
    slot.x >= 0 && slot.y >= 0 && slot.slot >= 0 && slot.slot < originalMaxBedSlots ? slot : null;
}

/** Recheck this exact original berth, capacity and new ID after the original
 * native BEGIN IMMEDIATE, never relaxing a prior world decision. */
function nativeBirthReservation(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, childId: string, bed: BedRef,
): NativeBirthReservation {
  try {
    const schema = originalNativeRetireSchema(store, conn, roomId, true);
    const chosen = nativeBedSlot(bed);
    if (schema === 'unknown' || chosen === null ||
        bed.bedKey !== 'bed@' + chosen.x + ',' + chosen.y + '#' + chosen.slot) return 'unknown';
    if (conn.get('SELECT 1 FROM main.npcs WHERE npc_id=?', [childId]) !== undefined ||
        conn.get('SELECT 1 FROM main.npc_genealogy WHERE npc_id=?', [childId]) !== undefined ||
        (schema === 'current' && conn.get('SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=?', [childId]) !== undefined))
      return 'id-taken';
    const live = conn.all("SELECT state_json FROM main.npcs WHERE room_id=? AND stage IN ('CHILD','ADULT')", [roomId]);
    if (live.length >= LIVING_NPC_MAX_ACTIVE) return 'POPULATION_FULL';
    for (const row of live) {
      if (typeof row.state_json !== 'string') return 'unknown';
      const state: unknown = JSON.parse(row.state_json);
      if (!isRecord(state)) return 'unknown';
      if (!Object.hasOwn(state, 'breed')) continue;
      const breed = state.breed;
      if (!isRecord(breed)) return 'unknown';
      if (!Object.hasOwn(breed, 'bed')) {
        // Authored adults need not have a brood bed; a born resident without
        // its original slot cannot establish that the proposed bed is free.
        if (Object.hasOwn(breed, 'bornAtMs') || Object.hasOwn(breed, 'nativeBirthV1')) return 'unknown';
        continue;
      }
      const reservation = readBed(breed.bed);
      const slot = reservation === undefined ? null : nativeBedSlot(reservation);
      if (slot === null) return 'unknown';
      if (slot.x === chosen.x && slot.y === chosen.y && slot.slot === chosen.slot) return 'NO_BED';
    }
    return conn.isTransactionActive?.() === true ? 'ready' : 'unknown';
  } catch { return 'unknown'; }
}

export function tryBreed(store: LivingWorldStore, port: BreedWorldPort, input: BreedInput): BreedResult {
  const { roomId, aId, bId, nowMs, rng } = input;

  /* 闸 1 人口余量 */
  if (activePopulation(store, roomId) >= LIVING_NPC_MAX_ACTIVE) return reject('POPULATION_FULL');

  /* 闸 2 双亲资格 */
  if (aId === bId) return reject('SAME_NPC');
  const a = store.getNpc(aId);
  const b = store.getNpc(bId);
  if (a === null || b === null || a.roomId !== roomId || b.roomId !== roomId) return reject('PARENT_NOT_FOUND');
  if (a.stage !== 'ADULT' || b.stage !== 'ADULT') return reject('PARENT_NOT_ADULT');
  if (isCloseKin(a, b)) return reject('CLOSE_KIN');

  /* 闸 3 关系:双向都要够 */
  if (affinityOf(store, aId, bId) < BREED_MIN_AFFINITY || affinityOf(store, bId, aId) < BREED_MIN_AFFINITY) {
    return reject('AFFINITY_TOO_LOW');
  }

  /* 闸 4 状态 */
  if (!port.isHealthy(aId) || !port.isHealthy(bId)) return reject('NOT_HEALTHY');
  if (port.isInCombat(aId) || port.isInCombat(bId)) return reject('IN_COMBAT');

  /* 闸 5 冷却:满 `BREED_COOLDOWN_MS` 即放行(与 advanceStages "满期即转"同口径);双方都要满 */
  for (const parent of [a, b]) {
    const last = readBreedState(parent.state).lastBredAtMs;
    if (last !== undefined && nowMs - last < BREED_COOLDOWN_MS) return reject('COOLDOWN');
  }

  /* 闸 6 居住 */
  const freeBed = port.findFreeBed(roomId);
  if (freeBed === null) return reject('NO_BED');

  /* 闸 7 食物 */
  const takes = planFoodTakes(store, aId, bId);
  if (takes === null) return reject('INSUFFICIENT_FOOD');

  /* 预订:查询与占位之间世界可能变了,订不上按没床处理,此时 store 与世界都没动过 */
  if (!port.reserveBed(freeBed)) return reject('NO_BED');

  /*
   * 预订后的步骤都在 try 里；原失败仍释放本拍预订。实际原生批若外根退出不明，
   * 先冻结同一连接，不把本拍预订当成已回滚。正常提交并确认原根退出后才置 committed。
   */
  let committed = false;
  let strictBirth: SqlConnection | undefined;
  let nativeAttempted = false;
  const birthPhase = (active: boolean): boolean => strictBirth === undefined ||
    sameBoundOrdinaryBirthPhase(store, roomId, strictBirth, active);
  const requireOriginalBirthActive = (): void => {
    if (!birthPhase(true)) throw Error('Original native birth root is unavailable');
  };
  try {
    const childId = newChildId(store, roomId, aId, bId, nowMs);
    const ordinaryFile = isBoundOrdinaryFileNpcRoom(store, roomId);
    const conn = ordinaryFile ? birthArchiveConnection(store, roomId) : undefined;
    if (conn !== undefined && ordinaryBornArchivePorts.get(store)?.strictNativeNode === true) {
      strictBirth = conn;
      if (!canFenceOriginalOrdinaryNpcJamConnection(conn) || !birthPhase(false))
        throw Error('Original native birth root is not idle');
    }
    if (conn !== undefined && originalNativeRetireSchema(store, conn, roomId, false) === 'unknown')
      throw Error('ORDINARY_BIRTH_RESERVATION_UNKNOWN');
    let child = buildChild(a, b, childId, freeBed, nowMs, rng, ordinaryFile);
    const consumed = mergeTakes(takes);
    if (!birthPhase(false)) throw Error('Original native birth root changed before opening');
    nativeAttempted = strictBirth !== undefined;
    const refused = store.atomic((): 'POPULATION_FULL' | 'NO_BED' | null => {
      requireOriginalBirthActive();
      let parents: [NpcRow, NpcRow] = [a, b];
      if (ordinaryFile) {
        const nextA = store.getNpc(aId);
        const nextB = store.getNpc(bId);
        /* 同一事务里的当前父母必须就是通过原七道闸的那两行；不拿新在位者替代。 */
        if (nextA === null || nextB === null || JSON.stringify(nextA) !== JSON.stringify(a) ||
            JSON.stringify(nextB) !== JSON.stringify(b)) throw new Error('ORDINARY_BIRTH_PARENTS_CHANGED');
        if (store.getNpc(childId) !== null || store.getGenealogy(childId) !== null) throw new Error('ORDINARY_BIRTH_ID_TAKEN');
        if (conn !== undefined) {
          const reservation = nativeBirthReservation(store, conn, roomId, childId, freeBed);
          requireOriginalBirthActive();
          if (reservation === 'POPULATION_FULL' || reservation === 'NO_BED') return reservation;
          if (reservation === 'id-taken') throw Error('ORDINARY_BIRTH_ID_TAKEN');
          if (reservation !== 'ready') throw Error('ORDINARY_BIRTH_RESERVATION_UNKNOWN');
        }
        const forward = recordForwardBirth(store, nextA, nextB, child, nowMs);
        // Optional historical evidence may fail while the root is healthy;
        // a real automatic rollback is never the legacy birth fallback.
        requireOriginalBirthActive();
        child = forward?.child ?? child;
        parents = forward?.parents ?? [nextA, nextB];
      }
      for (const t of takes) {
        requireOriginalBirthActive();
        store.adjustNpcItem(t.holderId, t.itemId, -t.count);
        requireOriginalBirthActive();
      }
      requireOriginalBirthActive();
      store.upsertNpc(child);
      requireOriginalBirthActive();
      for (const parent of parents) {
        const children = [...(readBreedState(parent.state).children ?? []), childId];
        requireOriginalBirthActive();
        store.upsertNpc({ ...parent, state: withBreedState(parent.state, { lastBredAtMs: nowMs, children }) });
        requireOriginalBirthActive();
      }
      return null;
    });
    if (!birthPhase(false)) throw Error('Unknown original native birth outcome');
    if (refused !== null) return reject(refused);
    committed = true;
    return { ok: true, child, consumed, bed: freeBed };
  } finally {
    // A truly unknown native exit may not release this attempt's bed as
    // though it were known rolled back, nor let another writer use this raw.
    // The ordinary driver reconstructs subsequent occupied beds from the
    // actual store once that same original adapter is known idle again.
    if (nativeAttempted && strictBirth !== undefined && !birthPhase(false)) {
      fenceOriginalOrdinaryNpcJamConnection(strictBirth);
      throw Error('Unknown original native birth exit');
    }
    if (!committed) port.releaseBed(freeBed);
  }
}

const FORWARD_PERSON_RULE = 'ordinary-forward-person@1';

interface ForwardBirthParent {
  seatId: string;
  personId: string;
}

type ColdParentBirthRef = Readonly<{
  side: 0 | 1;
  birthNpcId: string;
  bornAtMs: number;
  seatTransferAtMs: number;
}>;

export interface ForwardResidentBirth {
  rule: typeof FORWARD_PERSON_RULE;
  roomId: string;
  birthNpcId: string;
  bornAtMs: number;
  parents: [ForwardBirthParent, ForwardBirthParent];
  readonly componentCandidates?: OrdinaryBornComponentCandidates;
  /** Optional same-room birth anchors, never a second identity or a family-tree grant. */
  readonly coldParentBirthRefsV1?: readonly ColdParentBirthRef[];
}

export interface ForwardSeatPerson {
  rule: typeof FORWARD_PERSON_RULE;
  roomId: string;
  seatId: string;
  personId: string;
  origin?: ForwardResidentBirth;
  /** 仅记录实际交接中读证成功的前任，不把新观测键不同当成换过人。 */
  predecessorPersonId?: string;
}

const birthNpcIdPattern = /^npc_kid_[0-9a-f]{12}$/;
const observedPersonPattern = /^observed@(npc_kid_[0-9a-f]{12})#([01])$/;
const bornPersonPattern = /^birth@npc_kid_[0-9a-f]{12}$/;
const bornPersonId = (birthNpcId: string): string => `birth@${birthNpcId}`;

function isForwardPersonId(value: unknown): value is string {
  return typeof value === 'string' && (bornPersonPattern.test(value) || observedPersonPattern.test(value));
}

function readForwardBirthParent(raw: unknown): ForwardBirthParent | undefined {
  if (!isRecord(raw) || typeof raw.seatId !== 'string' || raw.seatId.length === 0 ||
      !isForwardPersonId(raw.personId)) return undefined;
  return { seatId: raw.seatId, personId: raw.personId };
}

function readColdParentBirthRefs(
  raw: unknown, parents: readonly [ForwardBirthParent, ForwardBirthParent], childBornAt: number,
): readonly ColdParentBirthRef[] | undefined {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 2 ||
      !Number.isSafeInteger(childBornAt) || childBornAt <= 0) return undefined;
  const refs: ColdParentBirthRef[] = [];
  let lastSide = -1;
  for (const item of raw) {
    if (!isRecord(item) || Object.keys(item).length !== 4) return undefined;
    const { side, birthNpcId, bornAtMs, seatTransferAtMs } = item;
    if ((side !== 0 && side !== 1) || side <= lastSide ||
        typeof birthNpcId !== 'string' || !birthNpcIdPattern.test(birthNpcId) ||
        parents[side].personId !== bornPersonId(birthNpcId) ||
        typeof bornAtMs !== 'number' || !Number.isSafeInteger(bornAtMs) || bornAtMs < 0 ||
        typeof seatTransferAtMs !== 'number' || !Number.isSafeInteger(seatTransferAtMs) ||
        seatTransferAtMs - bornAtMs < CHILD_GROWTH_MS || seatTransferAtMs >= childBornAt) return undefined;
    refs.push(Object.freeze({ side, birthNpcId, bornAtMs, seatTransferAtMs }));
    lastSide = side;
  }
  return Object.freeze(refs);
}

function parseForwardBirth(raw: unknown, roomId: string): ForwardResidentBirth | undefined {
  if (!isRecord(raw) || raw.rule !== FORWARD_PERSON_RULE || raw.roomId !== roomId ||
      typeof raw.birthNpcId !== 'string' || !birthNpcIdPattern.test(raw.birthNpcId) ||
      !Array.isArray(raw.parents) || raw.parents.length !== 2) return undefined;
  const bornAtMs = finiteNum(raw.bornAtMs);
  const a = readForwardBirthParent(raw.parents[0]);
  const b = readForwardBirthParent(raw.parents[1]);
  const own = bornPersonId(raw.birthNpcId);
  if (bornAtMs === undefined || a === undefined || b === undefined ||
      a.seatId >= b.seatId || a.seatId === raw.birthNpcId || b.seatId === raw.birthNpcId ||
      a.personId === b.personId || a.personId === own || b.personId === own) return undefined;
  const birth = { roomId, birthNpcId: raw.birthNpcId, bornAtMs };
  const parents: ForwardResidentBirth['parents'] = [a, b];
  const componentCandidates = readOrdinaryBornComponentCandidates(birth, raw.componentCandidates);
  const coldParentBirthRefsV1 = readColdParentBirthRefs(raw.coldParentBirthRefsV1, parents, bornAtMs);
  return { rule: FORWARD_PERSON_RULE, ...birth, parents,
    ...(componentCandidates === undefined ? {} : { componentCandidates }),
    ...(coldParentBirthRefsV1 === undefined ? {} : { coldParentBirthRefsV1 }) };
}

/** 解读原生出生行的前向证；调用方仍须先核真普通文件库的同房范围。 */
export function readForwardResidentBirth(row: NpcRow): ForwardResidentBirth | undefined {
  if (row.stage !== 'CHILD' && row.stage !== 'ADULT') return undefined;
  const breed = row.state.breed;
  if (!isRecord(breed)) return undefined;
  const birth = parseForwardBirth(breed.nativeBirthV1, row.roomId);
  if (birth === undefined || birth.birthNpcId !== row.npcId ||
      birth.bornAtMs !== readBreedState(row.state).bornAtMs || row.parents.length !== 2 ||
      !birth.parents.every((p, i) => p.seatId === row.parents[i])) return undefined;
  return birth;
}

function forwardSeatLife(row: NpcRow): Record<string, unknown> | undefined {
  const life = row.state.life;
  if (row.stage !== 'ADULT' || readBreedState(row.state).bornAtMs !== undefined || !isRecord(life) ||
      typeof life.generation !== 'number' || !Number.isSafeInteger(life.generation) || life.generation < 0 ||
      finiteNum(life.bornAtMs) === undefined || !(typeof life.spanMs === 'number' &&
      Number.isFinite(life.spanMs) && life.spanMs > 0)) return undefined;
  return life;
}

function readForwardSeatPerson(store: LivingWorldStore, seat: NpcRow): ForwardSeatPerson | undefined {
  const raw = forwardSeatLife(seat)?.nativePersonV1;
  if (!isRecord(raw) || raw.rule !== FORWARD_PERSON_RULE || raw.roomId !== seat.roomId ||
      raw.seatId !== seat.npcId || typeof raw.personId !== 'string') return undefined;
  const base: ForwardSeatPerson = {
    rule: FORWARD_PERSON_RULE, roomId: seat.roomId, seatId: seat.npcId, personId: raw.personId,
  };
  if (raw.origin !== undefined) {
    const origin = parseForwardBirth(raw.origin, seat.roomId);
    if (origin === undefined || origin.birthNpcId === seat.npcId ||
        raw.personId !== bornPersonId(origin.birthNpcId) || store.getNpc(origin.birthNpcId) !== null) return undefined;
    const archived = store.getGenealogy(origin.birthNpcId);
    if (archived === null || archived.npcId !== origin.birthNpcId || archived.roomId !== seat.roomId ||
        archived.parents.length !== 2 ||
        !origin.parents.every((parent, i) => parent.seatId === archived.parents[i])) return undefined;
    const predecessor = raw.predecessorPersonId;
    if (predecessor === undefined) return { ...base, origin };
    if (!isForwardPersonId(predecessor) || predecessor === base.personId) return undefined;
    return { ...base, origin, predecessorPersonId: predecessor };
  }
  const observed = observedPersonPattern.exec(raw.personId);
  if (observed === null || raw.predecessorPersonId !== undefined) return undefined;
  const anchorId = observed[1]!;
  const side = observed[2] === '0' ? 0 : 1;
  const anchor = store.getNpc(anchorId);
  if (anchor !== null) {
    const birth = readForwardResidentBirth(anchor);
    if (birth === undefined || birth.birthNpcId !== anchorId || birth.roomId !== seat.roomId ||
        birth.parents[side].seatId !== seat.npcId || birth.parents[side].personId !== raw.personId ||
        store.getGenealogy(anchorId) !== null) return undefined;
  } else {
    /* 旧冷档只对照原出生行仍在同房；本人键来自上面真出生时提交的活在位标记。 */
    const archived = store.getGenealogy(anchorId);
    if (archived === null || archived.npcId !== anchorId || archived.roomId !== seat.roomId ||
        archived.parents.length !== 2 || archived.parents[side] !== seat.npcId) return undefined;
  }
  return base;
}

/** 继任事务在调用前已核当前活席没有同 ID 冷档，不能仅因旧标记存在就读成现任。 */
export function forwardSeatPerson(store: LivingWorldStore, seat: NpcRow): ForwardSeatPerson | undefined {
  return isBoundOrdinaryFileNpcRoom(store, seat.roomId) ? readForwardSeatPerson(store, seat) : undefined;
}

/** 在已确认的交接中承接出生本人；前任只留为更替证，不是新在位人的键。 */
export function withForwardSeatOrigin(
  seat: NpcRow, state: NpcRow['state'], origin: ForwardResidentBirth, predecessorPersonId?: string,
): NpcRow['state'] {
  if (!isRecord(state.life) || origin.roomId !== seat.roomId || origin.birthNpcId === seat.npcId) return state;
  const personId = bornPersonId(origin.birthNpcId);
  const nativePersonV1: ForwardSeatPerson = {
    rule: FORWARD_PERSON_RULE, roomId: seat.roomId, seatId: seat.npcId, personId, origin,
    ...(predecessorPersonId !== undefined && predecessorPersonId !== personId ? { predecessorPersonId } : {}),
  };
  return { ...state, life: { ...state.life, nativePersonV1 } };
}

/* ═════ 私有普通文件档的出生冷证；不改 npc_genealogy 的行或公开读取。 ═════ */

type BornArchiveExit = 'retired' | 'seat-transfer';
type BornArchiveRead = { kind: 'unrecorded' } | { kind: 'unknown' } |
  { kind: 'confirmed'; birth: ForwardResidentBirth; archivedAt: number; exit: BornArchiveExit };

const BORN_ARCHIVE = 'npc_ordinary_born_archive_v1';
const BORN_ARCHIVE_SQL = `CREATE TABLE ${BORN_ARCHIVE} (
  birth_npc_id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  born_at_ms INTEGER NOT NULL CHECK(born_at_ms>=0),
  archived_at_ms INTEGER NOT NULL CHECK(archived_at_ms>=born_at_ms),
  exit_kind TEXT NOT NULL CHECK(exit_kind IN ('retired','seat-transfer')),
  parent_a_seat TEXT NOT NULL, parent_a_person TEXT NOT NULL,
  parent_b_seat TEXT NOT NULL, parent_b_person TEXT NOT NULL,
  FOREIGN KEY (birth_npc_id) REFERENCES npc_genealogy(npc_id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID`;

type OrdinaryBornArchivePort = {
  roomId: string;
  conn: SqlConnection;
  strictNativeNode: boolean;
  readInitialRosterWallMs?: () => number | undefined;
};
const ordinaryBornArchivePorts = new WeakMap<LivingWorldStore, OrdinaryBornArchivePort>();

/** Only the ordinary self-opened file assembly supplies the lazy store's native connection. */
export function bindOrdinaryBornArchive(
  store: LivingWorldStore, roomId: string, conn: SqlConnection, originalDefaultRosterWall?: () => number,
): void {
  if (isBoundOrdinaryFileNpcRoom(store, roomId) && isLazyLivingWorldStoreOf(store, conn) &&
      conn.nativeTransactionStatusSupported === true && !ordinaryBornArchivePorts.has(store)) {
    // Only the real original default assembler opts in. Share one lazy
    // current wall sample between the two old cold entry reads; do not
    // introduce an extra clock observation for healthy or other rooms.
    let sampled = false;
    let sampledAt: number | undefined;
    const readInitialRosterWallMs = originalDefaultRosterWall === undefined ? undefined : () => {
      if (!sampled) {
        sampled = true;
        try {
          const at = originalDefaultRosterWall();
          if (Number.isSafeInteger(at) && at >= 0) sampledAt = at;
        } catch { /* Unknown original wall is not a retirement confirmation. */ }
      }
      return sampledAt;
    };
    ordinaryBornArchivePorts.set(store, { roomId, conn, strictNativeNode: hasOriginalNodeSqliteAdapter(conn),
      ...(readInitialRosterWallMs === undefined ? {} : { readInitialRosterWallMs }) });
  }
}

function birthArchiveConnection(store: LivingWorldStore, roomId: string): SqlConnection | undefined {
  const port = ordinaryBornArchivePorts.get(store);
  return port !== undefined && port.roomId === roomId && isBoundOrdinaryFileNpcRoom(store, roomId) ? port.conn : undefined;
}

/** Native phase proof for the previously bound, actual Node file only.
 * Once recognized, a missing native identity may not fall back to JS depth. */
function sameBoundOrdinaryBirthPhase(store: LivingWorldStore, roomId: string, conn: SqlConnection, active: boolean): boolean {
  const port = ordinaryBornArchivePorts.get(store);
  if (port === undefined || port.roomId !== roomId || port.conn !== conn || birthArchiveConnection(store, roomId) !== conn) return false;
  try {
    return conn.isTransactionActive?.() === active &&
      (!port.strictNativeNode || readOriginalNodeSqliteNativeTransactionActive(conn) === active);
  } catch { return false; }
}

function birthArchiveSchema(conn: SqlConnection): 'missing' | 'current' | 'unknown' {
  // Ordinary lookups also use the two original tables. A TEMP shadow or
  // trigger leaves their native provenance unconfirmed for the optional proof.
  if (conn.get(`SELECT 1 FROM temp.sqlite_schema
    WHERE name COLLATE NOCASE IN (?,?,?) OR (type='trigger' AND tbl_name COLLATE NOCASE IN (?,?,?)) LIMIT 1`,
    [BORN_ARCHIVE, 'npcs', 'npc_genealogy', BORN_ARCHIVE, 'npcs', 'npc_genealogy']) !== undefined) return 'unknown';
  const originals = conn.all(`SELECT name,type FROM main.sqlite_schema
    WHERE name COLLATE NOCASE IN ('npcs','npc_genealogy')
      OR (type='trigger' AND tbl_name COLLATE NOCASE IN ('npcs','npc_genealogy'))`, []);
  if (originals.length !== 2 || !['npcs','npc_genealogy'].every(name => {
    if (!originals.some(row => row.name === name && row.type === 'table')) return false;
    const table = conn.get(`PRAGMA main.table_list('${name}')`, []);
    return table !== undefined && table.schema === 'main' && table.name === name && table.type === 'table';
  })) return 'unknown';

  // The explicit WITHOUT ROWID primary key has no separate schema record.
  // Every additional object on or colliding with this table is out of scope.
  const rows = conn.all(`SELECT name,type,tbl_name,sql FROM main.sqlite_schema
    WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?`, [BORN_ARCHIVE, BORN_ARCHIVE]);
  if (rows.length === 0) return 'missing';
  const row = rows[0];
  return rows.length === 1 && row.name === BORN_ARCHIVE && row.type === 'table' &&
    row.tbl_name === BORN_ARCHIVE && row.sql === BORN_ARCHIVE_SQL ? 'current' : 'unknown';
}

function mayArchiveBirthAt(birth: ForwardResidentBirth, archivedAt: unknown, exit: BornArchiveExit): archivedAt is number {
  return Number.isSafeInteger(birth.bornAtMs) && birth.bornAtMs >= 0 &&
    typeof archivedAt === 'number' && Number.isSafeInteger(archivedAt) &&
    archivedAt - birth.bornAtMs >= (exit === 'retired' ? RETIRE_AGE_MS : CHILD_GROWTH_MS);
}

function sameResidentBirth(a: ForwardResidentBirth, b: ForwardResidentBirth): boolean {
  return a.roomId === b.roomId && a.birthNpcId === b.birthNpcId && a.bornAtMs === b.bornAtMs &&
    a.parents.every((p, i) => p.seatId === b.parents[i].seatId && p.personId === b.parents[i].personId);
}

function birthMatchesColdRow(birth: ForwardResidentBirth, archivedAt: number, row: NpcGenealogyRow | null): boolean {
  return row !== null && row.npcId === birth.birthNpcId && row.roomId === birth.roomId &&
    row.archivedAt === archivedAt && Array.isArray(row.parents) && row.parents.length === 2 &&
    birth.parents.every((p, i) => p.seatId === row.parents[i]);
}

/** Internal read: only a matching cold row and private original proof, never a new live identity. */
function readBornArchive(
  store: LivingWorldStore, roomId: string, birthNpcId: string, nowMs: number,
  transaction: 'active' | 'idle' = 'active',
): BornArchiveRead {
  const conn = birthArchiveConnection(store, roomId);
  if (conn === undefined) return { kind: 'unrecorded' };
  try {
    if (conn.isTransactionActive?.() !== (transaction === 'active') || !birthNpcIdPattern.test(birthNpcId)) return { kind: 'unknown' };
    const schema = birthArchiveSchema(conn);
    if (schema === 'missing') return { kind: 'unrecorded' };
    if (schema !== 'current') return { kind: 'unknown' };
    const row = conn.get(`SELECT born_at_ms,archived_at_ms,exit_kind,parent_a_seat,parent_a_person,parent_b_seat,parent_b_person
      FROM main.${BORN_ARCHIVE} WHERE birth_npc_id=? AND room_id=?`, [birthNpcId, roomId]);
    if (row === undefined) {
      const other = conn.get(`SELECT 1 FROM main.${BORN_ARCHIVE} WHERE birth_npc_id=?`, [birthNpcId]);
      return { kind: other === undefined ? 'unrecorded' : 'unknown' };
    }
    const exit = row.exit_kind;
    const archivedAt = row.archived_at_ms;
    const birth = parseForwardBirth({
      rule: FORWARD_PERSON_RULE, roomId, birthNpcId, bornAtMs: row.born_at_ms,
      parents: [
        { seatId: row.parent_a_seat, personId: row.parent_a_person },
        { seatId: row.parent_b_seat, personId: row.parent_b_person },
      ],
    }, roomId);
    if (birth === undefined || (exit !== 'retired' && exit !== 'seat-transfer') ||
        !mayArchiveBirthAt(birth, archivedAt, exit) || !Number.isSafeInteger(nowMs) || archivedAt > nowMs) {
      return { kind: 'unknown' };
    }
    if (transaction === 'idle') {
      // A read-only roster choice must not prime the lazy writer or migration.
      const live = conn.get('SELECT 1 FROM main.npcs WHERE npc_id=?', [birthNpcId]);
      const cold = conn.get('SELECT npc_id,room_id,archived_at,parents_json FROM main.npc_genealogy WHERE npc_id=?', [birthNpcId]);
      if (live !== undefined || cold?.npc_id !== birthNpcId || cold.room_id !== roomId ||
          cold.archived_at !== archivedAt || typeof cold.parents_json !== 'string') return { kind: 'unknown' };
      const parents: unknown = JSON.parse(cold.parents_json);
      if (!Array.isArray(parents) || parents.length !== 2 || !birth.parents.every((parent, i) => parent.seatId === parents[i]) ||
          conn.isTransactionActive?.() !== false) return { kind: 'unknown' };
    } else if (store.getNpc(birthNpcId) !== null || !birthMatchesColdRow(birth, archivedAt, store.getGenealogy(birthNpcId))) {
      return { kind: 'unknown' };
    }
    return { kind: 'confirmed', birth, archivedAt, exit };
  } catch {
    return { kind: 'unknown' };
  }
}

/** Positive, settled dual-row conflict for a not-yet-admitted original born resident.
 * This private ordinary-file roster read must not retire a body, begin a root,
 * write or release a bed. A mere genealogy row (including a parent's) is not
 * a current proof, and the old exclusive archive reader keeps its absent-live rule. */
export function confirmsOrdinaryBornRosterRetiredConflict(
  store: LivingWorldStore, roomId: string, live: NpcRow, wall: 'initial' | number,
): boolean {
  if (roomId !== 'play' || live.roomId !== roomId) return false;
  const conn = birthArchiveConnection(store, roomId), port = ordinaryBornArchivePorts.get(store);
  if (conn === undefined || port?.strictNativeNode !== true || port.readInitialRosterWallMs === undefined) return false;
  const readInitialWall = port.readInitialRosterWallMs;
  const phase = () => ordinaryBornArchivePorts.get(store) === port &&
    originalOrdinaryManagedSqlScope(conn) === null && sameBoundOrdinaryBirthPhase(store, roomId, conn, false);
  try {
    if (!phase() || Object.hasOwn(live.state, 'life')) return false;
    const birth = readForwardResidentBirth(live), bed = readBreedState(live.state).bed;
    if (birth === undefined || bed === undefined || live.homeRoomId !== bed.homeRoomId) return false;
    const slot = nativeBedSlot(bed);
    if (slot === null || bed.bedKey !== 'bed@' + slot.x + ',' + slot.y + '#' + slot.slot) return false;
    const dataVersion = conn.get('PRAGMA main.data_version', [])?.data_version;
    const schemaVersion = conn.get('PRAGMA main.schema_version', [])?.schema_version;
    if (typeof dataVersion !== 'number' || !Number.isSafeInteger(dataVersion) ||
        typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion) ||
        originalNativeRetireSchema(store, conn, roomId, false) !== 'current') return false;
    // One native image must contain the exact original live row, its own
    // exclusive cold genealogy row and the private committed retirement proof.
    // No lazy writer, old archive reader or parent's genealogy is consulted.
    const select = () => conn.get(`SELECT n.npc_id,n.room_id,n.stage,n.name,n.home_room_id,n.state_json,n.parents_json,
      g.room_id AS cold_room,g.name AS cold_name,g.archived_at AS cold_at,g.parents_json AS cold_parents,
      a.room_id AS proof_room,a.born_at_ms,a.archived_at_ms,a.exit_kind,
      a.parent_a_seat,a.parent_a_person,a.parent_b_seat,a.parent_b_person
      FROM main.npcs n JOIN main.npc_genealogy g ON g.npc_id=n.npc_id
      JOIN main.${BORN_ARCHIVE} a ON a.birth_npc_id=n.npc_id
      WHERE n.npc_id=? AND n.room_id=?`, [live.npcId, roomId]);
    const row = select(), archivedAt = row?.archived_at_ms;
    if (row === undefined || row.npc_id !== live.npcId || row.room_id !== roomId ||
        row.stage !== live.stage || row.name !== live.name || row.home_room_id !== bed.homeRoomId ||
        row.state_json !== encodeOriginalLivingWorldNpcState(live.state) ||
        row.parents_json !== JSON.stringify(live.parents) ||
        row.cold_room !== roomId || row.cold_name !== live.name || row.cold_parents !== row.parents_json ||
        row.proof_room !== roomId || row.born_at_ms !== birth.bornAtMs ||
        row.exit_kind !== 'retired' || row.cold_at !== archivedAt ||
        !mayArchiveBirthAt(birth, archivedAt, 'retired')) return false;
    const [a, b] = birth.parents;
    if (row.parent_a_seat !== a.seatId || row.parent_a_person !== a.personId ||
        row.parent_b_seat !== b.seatId || row.parent_b_person !== b.personId) return false;
    // Same original clock rule as readBornArchive: a future archive,
    // an invalid clock or a clock not supplied by this cold path is unknown.
    const nowMs = wall === 'initial' ? readInitialWall() : wall;
    if (typeof nowMs !== 'number' || !Number.isSafeInteger(nowMs) || nowMs < 0 || archivedAt > nowMs || !phase())
      return false;
    const again = select();
    return again !== undefined && Object.keys(again).length === Object.keys(row).length &&
      Object.keys(row).every(key => again[key] === row[key]) &&
      originalNativeRetireSchema(store, conn, roomId, false) === 'current' &&
      conn.get('PRAGMA main.data_version', [])?.data_version === dataVersion &&
      conn.get('PRAGMA main.schema_version', [])?.schema_version === schemaVersion && phase();
  } catch { return false; } // An uncertain or other archive is not a positive conflict.
}

/** Private existing archive only; neither a retirement writer nor a succession proof. */
export function confirmsCommittedOrdinaryBornRetirement(
  store: LivingWorldStore, roomId: string, npcId: string, bornAtMs: number, atMs: number,
): boolean {
  if (!Number.isSafeInteger(bornAtMs) || bornAtMs < 0) return false;
  const fact = readBornArchive(store, roomId, npcId, atMs, 'idle');
  return fact.kind === 'confirmed' && fact.exit === 'retired' && fact.birth.bornAtMs === bornAtMs;
}

/** Confirm the original current live newborn and both absent cold rows.
 * This never starts a transaction or primes the lazy writer. */
export function confirmsCurrentOrdinaryNewborn(
  store: LivingWorldStore, roomId: string, birthNpcId: string, bornAtMs: number,
): boolean {
  const conn = birthArchiveConnection(store, roomId);
  if (conn === undefined || !birthNpcIdPattern.test(birthNpcId) || !Number.isSafeInteger(bornAtMs) || bornAtMs < 0) return false;
  try {
    if (!isLazyLivingWorldStoreOf(store, conn) || conn.isTransactionActive?.() !== false) return false;
    const schema = originalNativeRetireSchema(store, conn, roomId, false);
    if (schema === 'unknown') return false;
    const cold = schema === 'current'
      ? ' AND NOT EXISTS (SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=n.npc_id)' : '';
    // One native read compares the live row and its cold counterparts.
    const raw = conn.get("SELECT n.npc_id,n.room_id,n.stage,n.state_json,n.parents_json FROM main.npcs n" +
      " WHERE n.npc_id=? AND n.room_id=? AND n.stage='CHILD'" +
      ' AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)' + cold, [birthNpcId,roomId]);
    if (raw === undefined || raw.npc_id !== birthNpcId || raw.room_id !== roomId || raw.stage !== 'CHILD' ||
        typeof raw.state_json !== 'string' || typeof raw.parents_json !== 'string') return false;
    const state: unknown = JSON.parse(raw.state_json), parents: unknown = JSON.parse(raw.parents_json);
    if (!isRecord(state) || !isRecord(state.breed) || Object.hasOwn(state, 'brain') || !Array.isArray(parents) ||
        parents.length !== 2 || readBreedState(state).bornAtMs !== bornAtMs) return false;
    const birth = parseForwardBirth(state.breed.nativeBirthV1, roomId);
    if (birth === undefined || birth.birthNpcId !== birthNpcId || birth.bornAtMs !== bornAtMs) return false;
    return birth.parents.every((parent,i) => parent.seatId === parents[i]) && originalNativeRetireSchema(store, conn, roomId, false) === schema &&
      conn.isTransactionActive?.() === false;
  } catch { return false; }
}

/** Confirm the same already-born child for the original near-world gathering
 * reservation only. It may already have a saved brain. Never turn a parent,
 * seat successor, archived ID, or an unreadable native file into a worker. */
export function confirmsOriginalOrdinaryBornChildGather(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, npcId: string, bornAtMs: number,
): boolean {
  return confirmsOriginalOrdinaryBornChildPhase(store, conn, roomId, npcId, bornAtMs, false);
}

/** The existing #802 named incumbent, not a child or a merely matching seat.
 * Checks exactly the old current-person token in its real native root phase. */
export function confirmsOriginalOrdinaryAdultFinalBite(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, npcId: string, seat: string, active: boolean,
): boolean {
  const phase = () => ordinaryBornArchivePorts.get(store)?.strictNativeNode === true &&
    sameBoundOrdinaryBirthPhase(store, roomId, conn, active);
  try {
    if (roomId !== 'play' || !phase()) return false;
    const schema = originalNativeRetireSchema(store, conn, roomId, active);
    if (schema === 'unknown') return false;
    const dataVersion = conn.get('PRAGMA main.data_version', [])?.data_version;
    const schemaVersion = conn.get('PRAGMA main.schema_version', [])?.schema_version;
    if (typeof dataVersion !== 'number' || !Number.isSafeInteger(dataVersion) ||
        typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return false;
    const cold = schema === 'current'
      ? ' AND NOT EXISTS (SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=n.npc_id)' : '';
    const select = () => conn.get("SELECT n.npc_id,n.room_id,n.stage,n.state_json,n.parents_json FROM main.npcs n" +
      " WHERE n.npc_id=? AND n.room_id=? AND n.stage='ADULT'" +
      ' AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)' + cold, [npcId,roomId]);
    const row = select(), actual = store.getNpc(npcId);
    if (!row || row.npc_id !== npcId || row.room_id !== roomId || row.stage !== 'ADULT' ||
        typeof row.state_json !== 'string' || typeof row.parents_json !== 'string' ||
        !actual || actual.npcId !== npcId || actual.roomId !== roomId || actual.stage !== 'ADULT' ||
        !isRecord(actual.state) || JSON.stringify(actual.state) !== JSON.stringify(JSON.parse(row.state_json)) ||
        JSON.stringify(actual.parents) !== JSON.stringify(JSON.parse(row.parents_json))) return false;
    const breed = actual.state.breed, life = forwardSeatLife(actual);
    if (Object.hasOwn(actual.state,'breed') && (!isRecord(breed) || Object.hasOwn(breed,'bornAtMs') ||
        Object.hasOwn(breed,'nativeBirthV1')) || !life ||
        !Number.isSafeInteger(life.bornAtMs) || !Number.isSafeInteger(life.spanMs)) return false;
    const person = forwardSeatPerson(store,actual);
    if (!person || person.roomId !== roomId || person.seatId !== npcId ||
        JSON.stringify([person.personId,life.generation,life.bornAtMs,life.spanMs]) !== seat) return false;
    const again = select();
    return again !== undefined && again.npc_id === row.npc_id && again.room_id === row.room_id &&
      again.stage === row.stage && again.state_json === row.state_json && again.parents_json === row.parents_json &&
      originalNativeRetireSchema(store,conn,roomId,active) === schema &&
      conn.get('PRAGMA main.data_version',[])?.data_version === dataVersion &&
      conn.get('PRAGMA main.schema_version',[])?.schema_version === schemaVersion && phase();
  } catch { return false; }
}

/** The same original child proof in the native meal's actual root phase.
 * This is only a reader; neither it nor the gather proof begins a root. */
export function confirmsOriginalOrdinaryBornChildMeal(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, npcId: string, bornAtMs: number, active: boolean,
): boolean {
  return confirmsOriginalOrdinaryBornChildPhase(store, conn, roomId, npcId, bornAtMs, active);
}

function confirmsOriginalOrdinaryBornChildPhase(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, npcId: string, bornAtMs: number, active: boolean,
): boolean {
  const phase = () => ordinaryBornArchivePorts.get(store)?.strictNativeNode === true &&
    sameBoundOrdinaryBirthPhase(store, roomId, conn, active);
  try {
    if (!birthNpcIdPattern.test(npcId) || !Number.isSafeInteger(bornAtMs) || bornAtMs < 0 || !phase()) return false;
    const schema = originalNativeRetireSchema(store, conn, roomId, active);
    if (schema === 'unknown') return false;
    const dataVersion = conn.get('PRAGMA main.data_version', [])?.data_version;
    const schemaVersion = conn.get('PRAGMA main.schema_version', [])?.schema_version;
    if (typeof dataVersion !== 'number' || !Number.isSafeInteger(dataVersion) ||
        typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return false;
    const cold = schema === 'current'
      ? ' AND NOT EXISTS (SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=n.npc_id)' : '';
    const select = () => conn.get("SELECT n.npc_id,n.room_id,n.stage,n.state_json,n.parents_json FROM main.npcs n" +
      " WHERE n.npc_id=? AND n.room_id=? AND n.stage='CHILD'" +
      ' AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)' + cold, [npcId, roomId]);
    const row = select();
    if (row === undefined || row.npc_id !== npcId || row.room_id !== roomId || row.stage !== 'CHILD' ||
        typeof row.state_json !== 'string' || typeof row.parents_json !== 'string') return false;
    const state: unknown = JSON.parse(row.state_json), parents: unknown = JSON.parse(row.parents_json);
    if (!isRecord(state) || !isRecord(state.breed) || !Array.isArray(parents) || parents.length !== 2 ||
        readBreedState(state).bornAtMs !== bornAtMs) return false;
    const birth = parseForwardBirth(state.breed.nativeBirthV1, roomId);
    if (!birth || birth.birthNpcId !== npcId || birth.bornAtMs !== bornAtMs ||
        !birth.parents.every((p, i) => p.seatId === parents[i])) return false;
    const again = select();
    return again !== undefined && again.npc_id === row.npc_id && again.room_id === row.room_id &&
      again.stage === row.stage && again.state_json === row.state_json && again.parents_json === row.parents_json &&
      originalNativeRetireSchema(store, conn, roomId, active) === schema &&
      conn.get('PRAGMA main.data_version', [])?.data_version === dataVersion &&
      conn.get('PRAGMA main.schema_version', [])?.schema_version === schemaVersion && phase();
  } catch { return false; }
}

/** Read the same original birth's current adult in the claimed native phase.
 * Both original cold stores must be absent. Asking for traits is optional. */
function readCurrentOrdinaryBornAdult(
  store: LivingWorldStore, roomId: string, birthNpcId: string, bornAtMs: number, includeTraits: boolean, active = false,
): Record<string, unknown> | null {
  const conn = birthArchiveConnection(store, roomId);
  if (conn === undefined || !birthNpcIdPattern.test(birthNpcId) || !Number.isSafeInteger(bornAtMs) || bornAtMs < 0) return null;
  try {
    if (ordinaryBornArchivePorts.get(store)?.strictNativeNode === true && !sameBoundOrdinaryBirthPhase(store, roomId, conn, active)) return null;
    const schema = originalNativeRetireSchema(store, conn, roomId, active);
    if (schema === 'unknown') return null;
    const cold = schema === 'current'
      ? ' AND NOT EXISTS (SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=n.npc_id)' : '';
    const columns = "n.npc_id,n.room_id,n.stage,n.state_json,n.parents_json";
    const raw = conn.get("SELECT " + columns + (includeTraits ? ",n.traits_json" : "") + " FROM main.npcs n" +
      " WHERE n.npc_id=? AND n.room_id=? AND n.stage='ADULT'" +
      ' AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)' + cold, [birthNpcId,roomId]);
    if (raw === undefined || raw.npc_id !== birthNpcId || raw.room_id !== roomId || raw.stage !== 'ADULT' ||
        typeof raw.state_json !== 'string' || typeof raw.parents_json !== 'string') return null;
    const state: unknown = JSON.parse(raw.state_json), parents: unknown = JSON.parse(raw.parents_json);
    if (!isRecord(state) || !isRecord(state.breed) || !Array.isArray(parents) || parents.length !== 2 ||
        readBreedState(state).bornAtMs !== bornAtMs) return null;
    const birth = parseForwardBirth(state.breed.nativeBirthV1, roomId);
    return birth !== undefined && birth.birthNpcId === birthNpcId && birth.bornAtMs === bornAtMs &&
      birth.parents.every((parent,i) => parent.seatId === parents[i]) &&
      originalNativeRetireSchema(store, conn, roomId, active) === schema &&
      (ordinaryBornArchivePorts.get(store)?.strictNativeNode === true
        ? sameBoundOrdinaryBirthPhase(store, roomId, conn, active) : conn.isTransactionActive?.() === active) ? raw : null;
  } catch { return null; }
}

/** The original file's same adult inside a caller-owned native work root.
 * A read pin only; the original NpcLive decides when to start that root. */
export function confirmsOriginalOrdinaryBornHotWork(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, birthNpcId: string, bornAtMs: number, active: boolean,
): boolean {
  return birthArchiveConnection(store, roomId) === conn &&
    readCurrentOrdinaryBornAdult(store, roomId, birthNpcId, bornAtMs, false, active) !== null;
}

/** Optional confirmation of the original, just-committed adult still in
 * its own birth row. No ordinary boot, transaction or cold restoration. */
export function confirmsCurrentOrdinaryGrownAdult(
  store: LivingWorldStore, roomId: string, birthNpcId: string, bornAtMs: number, growthAtMs: number,
): boolean {
  return Number.isSafeInteger(bornAtMs) && bornAtMs >= 0 && Number.isSafeInteger(growthAtMs) &&
    growthAtMs - bornAtMs >= CHILD_GROWTH_MS &&
    readCurrentOrdinaryBornAdult(store, roomId, birthNpcId, bornAtMs, false) !== null;
}

/** Original native durable traits become only a private leisure choice, not
 * public traits, a new age check, a role or a task. */
export function readCurrentOrdinaryBornWorkPreference(
  store: LivingWorldStore, roomId: string, birthNpcId: string, bornAtMs: number,
): 'GATHER' | 'CRAFT' | null {
  const raw = readCurrentOrdinaryBornAdult(store, roomId, birthNpcId, bornAtMs, true);
  if (raw === null || typeof raw.traits_json !== 'string') return null;
  try {
    const traits: unknown = JSON.parse(raw.traits_json);
    if (!Array.isArray(traits) || traits.length < 1 || traits.length > 2 ||
        traits.some((trait) => typeof trait !== 'string' || trait.trim() === '') ||
        new Set(traits).size !== traits.length) return null;
    const curious = traits.includes('好奇'), industrious = traits.includes('勤勉');
    return curious === industrious ? null : curious ? 'GATHER' : 'CRAFT';
  } catch { return null; }
}

/** Private load-time identity for already stored, unbound modular data.
 * A body ID is not a person ID after a seat transfer. Never mint a recipe
 * here, even for an otherwise valid original birth. */
export type OrdinaryNativeComponentStamp = Readonly<{
  roomId: string; npcId: string; birthNpcId: string; bornAtMs: number;
  seatGeneration: number | null; seatTransferAtMs: number | null;
}>;
type ComponentRow = Pick<NpcRow, 'npcId' | 'roomId' | 'stage' | 'parents' | 'state'>;
function storedOrdinaryComponentSource(row: ComponentRow, strictLookRead = false) {
  if (row.stage !== 'CHILD' && row.stage !== 'ADULT') return null;
  const state = row.state, breed = state.breed;
  // The extra guard belongs only to the committed native read. Keep the
  // original load-time marker/capture semantics used by the Agent and XP.
  if (strictLookRead && Object.hasOwn(state, 'breed') && !isRecord(breed)) return null;
  if (isRecord(breed)) {
    const explicitBirthMarker = strictLookRead && (Object.hasOwn(breed, 'nativeBirthV1') || Object.hasOwn(breed, 'bornAtMs'));
    if (explicitBirthMarker && isRecord(state.life) && Object.hasOwn(state.life, 'nativePersonV1')) return null;
    const birth = parseForwardBirth(breed.nativeBirthV1, row.roomId);
    if (birth && birth.componentCandidates && birth.birthNpcId === row.npcId &&
        Number.isSafeInteger(birth.bornAtMs) && birth.bornAtMs >= 0 &&
        birth.bornAtMs === readBreedState(state).bornAtMs && row.parents.length === 2 &&
        birth.parents.every((p, i) => p.seatId === row.parents[i])) {
      return { birth, stamp: Object.freeze({ roomId: row.roomId, npcId: row.npcId,
        birthNpcId: birth.birthNpcId, bornAtMs: birth.bornAtMs,
        seatGeneration: null, seatTransferAtMs: null } satisfies OrdinaryNativeComponentStamp) };
    }
    // An explicit damaged birth may not fall through to read as a seat.
    if (explicitBirthMarker) return null;
  }
  // Only a genuine recorded birth of the current incoming person can
  // carry its old basis into an adult seat. An observed@ founder, a
  // predecessor label, or the seat's own ID supplies no modular selection.
  const life = state.life;
  if (row.stage !== 'ADULT' || readBreedState(state).bornAtMs !== undefined ||
      !isRecord(life) || typeof life.generation !== 'number' || !Number.isSafeInteger(life.generation) || life.generation < 1 ||
      typeof life.bornAtMs !== 'number' || !Number.isSafeInteger(life.bornAtMs) || !(typeof life.spanMs === 'number' &&
      Number.isFinite(life.spanMs) && life.spanMs > 0)) return null;
  const rawPerson = life.nativePersonV1;
  if (!isRecord(rawPerson) || rawPerson.rule !== FORWARD_PERSON_RULE ||
      rawPerson.roomId !== row.roomId || rawPerson.seatId !== row.npcId) return null;
  const birth = parseForwardBirth(rawPerson.origin, row.roomId);
  const seatTransferAtMs = life.bornAtMs;
  if (!birth || !birth.componentCandidates || birth.birthNpcId === row.npcId ||
      !Number.isSafeInteger(birth.bornAtMs) || birth.bornAtMs < 0 ||
      rawPerson.personId !== bornPersonId(birth.birthNpcId) ||
      (rawPerson.predecessorPersonId !== undefined &&
        (!isForwardPersonId(rawPerson.predecessorPersonId) || rawPerson.predecessorPersonId === rawPerson.personId)) ||
      !mayArchiveBirthAt(birth, seatTransferAtMs, 'seat-transfer')) return null;
  if (strictLookRead) {
    // The real handOver writes the incoming birth's parent seats in order,
    // removing only the receiving seat itself. This checks the stored row
    // shape, not relatedness to whoever occupies those seats now.
    const expectedTransferParents = birth.parents.map(p => p.seatId).filter(id => id !== row.npcId);
    if (row.parents.length !== expectedTransferParents.length ||
        expectedTransferParents.some((id, i) => id !== row.parents[i])) return null;
  }
  return { birth, stamp: Object.freeze({ roomId: row.roomId, npcId: row.npcId,
    birthNpcId: birth.birthNpcId, bornAtMs: birth.bornAtMs,
    seatGeneration: life.generation, seatTransferAtMs } satisfies OrdinaryNativeComponentStamp) };
}

/** Pure capture from the original row that the native Agent actually loads.
 * This stamp is private, not the room wire's NPC appearance. */
export function captureOriginalOrdinaryComponentStamp(row: ComponentRow): OrdinaryNativeComponentStamp | null {
  try { return storedOrdinaryComponentSource(row)?.stamp ?? null; }
  catch { return null; }
}

function sameOrdinaryComponentStamp(a: OrdinaryNativeComponentStamp, b: OrdinaryNativeComponentStamp): boolean {
  return a.roomId === b.roomId && a.npcId === b.npcId &&
    a.birthNpcId === b.birthNpcId && a.bornAtMs === b.bornAtMs &&
    a.seatGeneration === b.seatGeneration && a.seatTransferAtMs === b.seatTransferAtMs;
}

/** The existing eight slots, never an art catalogue or an appearance grant.
 * Read-only native file proof; no lazy migration, seed creation or recovery. */
export function readOriginalOrdinaryComponentBasis(
  store: LivingWorldStore, conn: SqlConnection, stamp: OrdinaryNativeComponentStamp,
  stage: 'CHILD' | 'ADULT',
): OrdinaryBornComponentCandidates | null {
  const port = ordinaryBornArchivePorts.get(store);
  const idle = () => port?.strictNativeNode === true &&
    sameBoundOrdinaryBirthPhase(store, stamp.roomId, conn, false);
  try {
    if (!idle()) return null;
    const schema = originalNativeRetireSchema(store, conn, stamp.roomId, false);
    if (schema === 'unknown') return null;
    const version = conn.get('PRAGMA main.data_version', [])?.data_version,
      schemaVersion = conn.get('PRAGMA main.schema_version', [])?.schema_version;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) ||
        typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return null;
    const cold = schema === 'current'
      ? ' AND NOT EXISTS (SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=n.npc_id)' : '';
    const select = () => conn.get("SELECT n.npc_id,n.room_id,n.stage,n.state_json,n.parents_json FROM main.npcs n" +
      " WHERE n.npc_id=? AND n.room_id=? AND n.stage=?" +
      ' AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)' + cold,
      [stamp.npcId, stamp.roomId, stage]);
    const row = select();
    if (!row || row.npc_id !== stamp.npcId || row.room_id !== stamp.roomId ||
        row.stage !== stage || typeof row.state_json !== 'string' || typeof row.parents_json !== 'string') return null;
    const state: unknown = JSON.parse(row.state_json), parents: unknown = JSON.parse(row.parents_json);
    if (!isRecord(state) || !Array.isArray(parents) || !parents.every(p => typeof p === 'string')) return null;
    const origin = storedOrdinaryComponentSource({ npcId: stamp.npcId, roomId: stamp.roomId, stage, parents, state }, true);
    if (!origin || !origin.birth.componentCandidates || !sameOrdinaryComponentStamp(origin.stamp, stamp)) return null;
    const transferSourceStillMatches = () => {
      if (stamp.seatTransferAtMs === null) return true;
      const archived = readBornArchive(store, stamp.roomId, stamp.birthNpcId, stamp.seatTransferAtMs, 'idle');
      return archived.kind === 'confirmed' && archived.exit === 'seat-transfer' &&
        archived.archivedAt === stamp.seatTransferAtMs && sameResidentBirth(archived.birth, origin.birth);
    };
    if (!transferSourceStillMatches()) return null;
    const last = select();
    if (!last || last.npc_id !== row.npc_id || last.room_id !== row.room_id || last.stage !== row.stage ||
        last.state_json !== row.state_json || last.parents_json !== row.parents_json || !transferSourceStillMatches() ||
        originalNativeRetireSchema(store, conn, stamp.roomId, false) !== schema ||
        conn.get('PRAGMA main.data_version', [])?.data_version !== version ||
        conn.get('PRAGMA main.schema_version', [])?.schema_version !== schemaVersion || !idle()) return null;
    return origin.birth.componentCandidates;
  } catch { return null; }
}

/** Recorded family source for the SAME existing native person. A cold
 * ancestry anchor proves identity only, never the old appearance recipe.
 * A parent's eight candidates are available only from its original,
 * still-current adult seat holding that exact born person and stamp. */
export type OrdinaryNativeComponentParentBasis = Readonly<{
  side: 0 | 1; seatId: string; personId: string;
  archivedOrigin: ColdParentBirthRef | null;
  components: OrdinaryBornComponentCandidates | null;
}>;
export type OrdinaryNativeComponentFamilyBasis = Readonly<{
  stamp: OrdinaryNativeComponentStamp; stage: 'CHILD' | 'ADULT';
  components: OrdinaryBornComponentCandidates;
  parents: readonly [OrdinaryNativeComponentParentBasis, OrdinaryNativeComponentParentBasis];
}>;

/** Read only the original current born person's stored eight candidates
 * and twice-observed same-room parent provenance. No migration, component
 * generation, inheritance mutation, stage decision or new birth. An old
 * observed@ founder, a later person taking the same seat, or a mere cold
 * archive identity supplies no parent component indices. */
export function readOriginalOrdinaryComponentFamilyBasis(
  store: LivingWorldStore, conn: SqlConnection, stamp: OrdinaryNativeComponentStamp,
  stage: 'CHILD' | 'ADULT',
): OrdinaryNativeComponentFamilyBasis | null {
  const port = ordinaryBornArchivePorts.get(store);
  const idle = () => port?.strictNativeNode === true &&
    sameBoundOrdinaryBirthPhase(store, stamp.roomId, conn, false);
  try {
    if (!idle()) return null;
    const schema = originalNativeRetireSchema(store, conn, stamp.roomId, false);
    if (schema === 'unknown') return null;
    const version = conn.get('PRAGMA main.data_version', [])?.data_version,
      schemaVersion = conn.get('PRAGMA main.schema_version', [])?.schema_version;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) ||
        typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return null;
    const select = (npcId: string) => conn.get(
      'SELECT npc_id,room_id,stage,state_json,parents_json FROM main.npcs WHERE npc_id=? AND room_id=?',
      [npcId, stamp.roomId]);
    type Row = ReturnType<typeof select>;
    const decode = (row: Row, npcId: string, s: 'CHILD' | 'ADULT') => {
      if (!row || row.npc_id !== npcId || row.room_id !== stamp.roomId || row.stage !== s ||
          typeof row.state_json !== 'string' || typeof row.parents_json !== 'string') return null;
      try {
        const state: unknown = JSON.parse(row.state_json), parents: unknown = JSON.parse(row.parents_json);
        if (!isRecord(state) || !Array.isArray(parents) || !parents.every(p => typeof p === 'string')) return null;
        return storedOrdinaryComponentSource({ npcId, roomId: stamp.roomId, stage: s, state, parents }, true);
      } catch { return null; }
    };
    const sameRow = (a: Row, b: Row) => a === undefined ? b === undefined : !!b &&
      a.npc_id === b.npc_id && a.room_id === b.room_id && a.stage === b.stage &&
      a.state_json === b.state_json && a.parents_json === b.parents_json;
    const row = select(stamp.npcId), own = decode(row, stamp.npcId, stage),
      components = readOriginalOrdinaryComponentBasis(store, conn, stamp, stage);
    if (!own || !components || !sameOrdinaryComponentStamp(own.stamp, stamp) || !idle()) return null;
    const birth = own.birth;
    // Record exactly the real native seat row even when that seat has since
    // changed occupants. Reading another person's same seat never grants a hint.
    const rows = birth.parents.map(p => select(p.seatId));
    function parent(side: 0 | 1): OrdinaryNativeComponentParentBasis {
      const p = birth.parents[side], ref = birth.coldParentBirthRefsV1?.find(r => r.side === side);
      let archivedOrigin: ColdParentBirthRef | null = null;
      let parentComponents: OrdinaryBornComponentCandidates | null = null;
      if (ref && p.personId === bornPersonId(ref.birthNpcId)) {
        const old = readBornArchive(store, stamp.roomId, ref.birthNpcId, birth.bornAtMs, 'idle');
        if (old.kind === 'confirmed' && old.exit === 'seat-transfer' && old.archivedAt === ref.seatTransferAtMs &&
            old.birth.bornAtMs === ref.bornAtMs) {
          archivedOrigin = Object.freeze({ ...ref });
          // Identity archived at original parent entry is NOT source art.
          // The archived birth rows deliberately hold no component bytes.
          const actual = decode(rows[side], p.seatId, 'ADULT');
          if (actual && actual.stamp.seatGeneration !== null &&
              actual.stamp.birthNpcId === ref.birthNpcId && actual.stamp.bornAtMs === ref.bornAtMs &&
              actual.stamp.seatTransferAtMs === ref.seatTransferAtMs &&
              sameResidentBirth(old.birth, actual.birth)) {
            parentComponents = readOriginalOrdinaryComponentBasis(store, conn, actual.stamp, 'ADULT');
          }
          const again = readBornArchive(store, stamp.roomId, ref.birthNpcId, birth.bornAtMs, 'idle');
          if (again.kind !== 'confirmed' || again.exit !== 'seat-transfer' ||
              again.archivedAt !== old.archivedAt || !sameResidentBirth(again.birth, old.birth)) {
            archivedOrigin = null;
            parentComponents = null;
          }
        }
      }
      return Object.freeze({ side, seatId: p.seatId, personId: p.personId,
        archivedOrigin, components: parentComponents });
    }
    const parents = Object.freeze([parent(0), parent(1)] as const);
    if (!sameRow(row, select(stamp.npcId)) ||
        !birth.parents.every((p, i) => sameRow(rows[i], select(p.seatId))) ||
        originalNativeRetireSchema(store, conn, stamp.roomId, false) !== schema ||
        conn.get('PRAGMA main.data_version', [])?.data_version !== version ||
        conn.get('PRAGMA main.schema_version', [])?.schema_version !== schemaVersion || !idle()) return null;
    return Object.freeze({ stamp: own.stamp, stage, components, parents });
  } catch { return null; }
}

/** Already earned progress which the original attached child has not yet
 * checkpointed. Undefined means no selected warm pending progress, null is
 * an unresolved original person; neither is a new grant or a live-row write. */
export type OriginalBornExitProgress = Readonly<Pick<NpcRow, 'level' | 'xp' | 'classes'>>;
export type OriginalBornExitProjection = (row: NpcRow) => OriginalBornExitProgress | null | undefined;

/** Consume the internal original child's checkpoint projection only inside a
 * real selected ordinary marked ADULT exit. The original archive (and its
 * outer transaction) owns any change to history; never clear the warm delta. */
export function originalBornExitProgress(
  store: LivingWorldStore, row: NpcRow, projection?: OriginalBornExitProjection,
): OriginalBornExitProgress {
  if (projection === undefined || row.stage !== 'ADULT') return row;
  const conn = birthArchiveConnection(store, row.roomId), birth = readForwardResidentBirth(row);
  if (conn === undefined || birth === undefined || ordinaryBornArchivePorts.get(store)?.strictNativeNode !== true)
    return row;
  const progress = projection(row);
  if (progress === undefined) return row;
  if (progress === null || !confirmsOriginalOrdinaryBornHotWork(store, conn, row.roomId,
      row.npcId, birth.bornAtMs, true)) throw Error('Original born exit progress unresolved');
  return progress;
}

/** The two existing transitions still use the original archive operation in their outer transaction. */
export function archiveOrdinaryResidentBirth(
  store: LivingWorldStore, source: NpcRow, cold: NpcGenealogyRow, exit: BornArchiveExit,
): void {
  const conn = birthArchiveConnection(store, source.roomId);
  const birth = conn === undefined || source.stage !== 'ADULT' ? undefined : readForwardResidentBirth(source);
  if (conn === undefined || birth === undefined || !mayArchiveBirthAt(birth, cold.archivedAt, exit)) {
    store.archiveNpc(cold);
    return;
  }
  if (conn.isTransactionActive?.() !== true || !birthMatchesColdRow(birth, cold.archivedAt, cold)) {
    throw new Error('ORDINARY_BIRTH_ARCHIVE_SCOPE_CHANGED');
  }
  const schema = birthArchiveSchema(conn);
  if (schema === 'unknown') {
    // An incompatible optional table cannot block the original archive.
    store.archiveNpc(cold);
    return;
  }
  const live = store.getNpc(source.npcId);
  const original = live?.stage === 'ADULT' ? readForwardResidentBirth(live) : undefined;
  if (original === undefined || !sameResidentBirth(original, birth)) throw new Error('ORDINARY_BIRTH_ARCHIVE_SOURCE_CHANGED');
  store.archiveNpc(cold);
  if (conn.isTransactionActive?.() !== true || store.getNpc(source.npcId) !== null ||
      !birthMatchesColdRow(birth, cold.archivedAt, store.getGenealogy(source.npcId))) {
    throw new Error('ORDINARY_BIRTH_ARCHIVE_NOT_CONFIRMED');
  }
  if (schema === 'missing') {
    conn.exec(BORN_ARCHIVE_SQL);
    if (birthArchiveSchema(conn) !== 'current') throw new Error('ORDINARY_BIRTH_ARCHIVE_SCHEMA_UNKNOWN');
  }
  const [a, b] = birth.parents;
  if (conn.run(`INSERT INTO main.${BORN_ARCHIVE}
    (birth_npc_id,room_id,born_at_ms,archived_at_ms,exit_kind,parent_a_seat,parent_a_person,parent_b_seat,parent_b_person)
    VALUES (?,?,?,?,?,?,?,?,?)`, [birth.birthNpcId, birth.roomId, birth.bornAtMs, cold.archivedAt, exit,
    a.seatId, a.personId, b.seatId, b.personId]).changes !== 1) {
    throw new Error('ORDINARY_BIRTH_ARCHIVE_NOT_CONFIRMED');
  }
  const saved = readBornArchive(store, birth.roomId, birth.birthNpcId, cold.archivedAt);
  if (saved.kind !== 'confirmed' || saved.archivedAt !== cold.archivedAt || saved.exit !== exit ||
      !sameResidentBirth(saved.birth, birth)) throw new Error('ORDINARY_BIRTH_ARCHIVE_NOT_CONFIRMED');
}

/** An older, independently confirmed born person held this same seat
 * before the current born person. Different observed labels alone are not
 * proof of different people. This read changes only the existing candidate tier. */
export function confirmsKnownEarlierBornSeatParent(
  store: LivingWorldStore, seat: NpcRow, candidate: NpcRow,
  proof: { verifyExit?: () => void },
): boolean {
  const conn = birthArchiveConnection(store, seat.roomId);
  if (conn === undefined || candidate.roomId !== seat.roomId || !hasOriginalNodeSqliteAdapter(conn)) return false;
  if (!canFenceOriginalOrdinaryNpcJamConnection(conn)) throw Error('Original native seat proof has no phase fence');
  // The caller verifies the outer atomic exit, including the old ESCROW
  // retry path, using only the exact raw that took this optional proof.
  proof.verifyExit = () => {
    let idle = false;
    try {
      idle = conn.isTransactionActive?.() === false && readOriginalNodeSqliteNativeTransactionActive(conn) === false;
    } catch { /* Unknown native exit must not admit another write. */ }
    if (!idle) {
      fenceOriginalOrdinaryNpcJamConnection(conn);
      throw Error('Unknown original native seat proof exit');
    }
  };
  try {
    if (readOriginalNodeSqliteNativeTransactionActive(conn) !== true ||
        originalNativeRetireSchema(store, conn, seat.roomId, true) !== 'current') return false;
    const liveSeat = store.getNpc(seat.npcId), liveCandidate = store.getNpc(candidate.npcId);
    if (liveSeat === null || liveCandidate === null || JSON.stringify(liveSeat) !== JSON.stringify(seat) ||
        JSON.stringify(liveCandidate) !== JSON.stringify(candidate) || store.getGenealogy(seat.npcId) !== null) return false;
    const person = readForwardSeatPerson(store, liveSeat), origin = person?.origin;
    const birth = readForwardResidentBirth(liveCandidate);
    const tookSeatAt = finiteNum(forwardSeatLife(liveSeat)?.bornAtMs);
    if (origin === undefined || person === undefined || birth === undefined ||
        birth.parents.some(parent => parent.personId === person.personId) ||
        tookSeatAt === undefined || !Number.isSafeInteger(tookSeatAt) || birth.bornAtMs >= tookSeatAt ||
        readCurrentOrdinaryBornAdult(store, seat.roomId, birth.birthNpcId, birth.bornAtMs, false, true) === null)
      return false;
    const current = readBornArchive(store, seat.roomId, origin.birthNpcId, tookSeatAt);
    if (current.kind !== 'confirmed' || current.exit !== 'seat-transfer' ||
        current.archivedAt !== tookSeatAt || !sameResidentBirth(origin, current.birth)) return false;
    for (const ref of birth.coldParentBirthRefsV1 ?? []) {
      const parent = birth.parents[ref.side];
      if (parent.seatId !== seat.npcId || parent.personId !== bornPersonId(ref.birthNpcId) ||
          ref.birthNpcId === origin.birthNpcId || ref.seatTransferAtMs >= tookSeatAt) continue;
      const previous = readBornArchive(store, seat.roomId, ref.birthNpcId, birth.bornAtMs);
      if (previous.kind === 'confirmed' && previous.exit === 'seat-transfer' &&
          previous.archivedAt === ref.seatTransferAtMs && previous.birth.bornAtMs === ref.bornAtMs &&
          originalNativeRetireSchema(store, conn, seat.roomId, true) === 'current' &&
          readOriginalNodeSqliteNativeTransactionActive(conn) === true) return true;
    }
    return false;
  } catch { return false; }
  finally {
    if (readOriginalNodeSqliteNativeTransactionActive(conn) !== true || conn.isTransactionActive?.() !== true)
      throw Error('Original native seat proof lost its active root');
  }
}

/** Existing named marked adult -> original no-origin apprentice only.
 * Private proof of the same old already-open native root and exact own row;
 * neither this reader nor its warm projection creates a transaction/person. */
export type OriginalMarkedApprenticeSeatProof = Readonly<{
  requireActive():void;
  captureAfter(expected:NpcRow):void;
  exactIdle(image:'before'|'after'):boolean;
  rawIdleOrFence():boolean;
}>;

export function pinOriginalMarkedApprenticeSeat(store:LivingWorldStore,seat:NpcRow,event:ChronicleRow,
    proof:{verifyExit?:()=>void}):OriginalMarkedApprenticeSeatProof|null {
  const roomId=seat.roomId,conn=birthArchiveConnection(store,roomId);
  if(roomId!=='play'||conn===undefined||ordinaryBornArchivePorts.get(store)?.strictNativeNode!==true||
      !canFenceOriginalOrdinaryNpcJamConnection(conn))return null;
  const rawIdleOrFence=()=>{
    let idle=false;
    try{idle=hasOriginalNodeSqliteAdapter(conn)&&conn.isTransactionActive?.()===false&&
      readOriginalNodeSqliteNativeTransactionActive(conn)===false;}catch{/* Unknown raw phase. */}
    if(!idle)fenceOriginalOrdinaryNpcJamConnection(conn);
    return idle;
  };
  proof.verifyExit??=()=>{
    if(!rawIdleOrFence())throw Error('Original marked apprentice handover exit unconfirmed');
  };
  const phase=(active:boolean)=>hasOriginalNodeSqliteAdapter(conn)&&sameBoundOrdinaryBirthPhase(store,roomId,conn,active);
  if(!phase(true))throw Error('Original marked apprentice did not enter its native root');
  try{
    if(originalOrdinaryManagedSqlScope(conn)!==null||seat.stage!=='ADULT')return null;
    const life=forwardSeatLife(seat),breed=seat.state.breed,person=forwardSeatPerson(store,seat);
    if(!life||!person||person.seatId!==seat.npcId||person.roomId!==roomId||
        !Number.isSafeInteger(life.bornAtMs)||!Number.isSafeInteger(life.spanMs)||
        Object.hasOwn(seat.state,'breed')&&(!isRecord(breed)||Object.hasOwn(breed,'bornAtMs')||
          Object.hasOwn(breed,'nativeBirthV1')))return null;
    // The actual old apprentice writes the NPC and one old chronicle event.
    // The latter is an unqualified INSERT. Prove just its own original
    // MAIN table/indexes and no TEMP shadow/trigger here.
    if(event.roomId!==roomId||event.era!=='LIFE'||event.actors.length!==1||event.actors[0]!==seat.npcId||
        !Number.isSafeInteger(event.createdAt)||event.createdAt<0||event.eventId.length===0)return null;
    const ddls=LIVING_WORLD_DDL.replace(/\r\n/g,'\n').split(';').map(x=>
      x.trim().replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /,'CREATE $1 '));
    const tableSql=ddls.find(x=>x.startsWith('CREATE TABLE world_chronicle (')),
      indexSql=ddls.find(x=>x.startsWith('CREATE INDEX idx_world_chronicle_room_created ON world_chronicle ('));
    const specs=[
      {name:'world_chronicle',type:'table',sql:tableSql},
      {name:'idx_world_chronicle_room_created',type:'index',sql:indexSql},
      {name:'sqlite_autoindex_world_chronicle_1',type:'index',sql:null},
    ] as const;
    const names=specs.map(x=>x.name);
    const scope="name COLLATE NOCASE IN (?,?,?) OR tbl_name COLLATE NOCASE='world_chronicle'";
    const chronicleSchema=()=>{
      if(!tableSql||!indexSql||conn.get('SELECT 1 FROM temp.sqlite_schema WHERE '+scope+' LIMIT 1',names)!==undefined)
        return false;
      const rows=conn.all('SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+scope,names);
      return rows.length===specs.length&&specs.every(o=>rows.some(r=>r.name===o.name&&r.type===o.type&&
        r.tbl_name==='world_chronicle'&&typeof r.rootpage==='number'&&Number.isSafeInteger(r.rootpage)&&r.rootpage>0&&
        (typeof r.sql==='string'?r.sql.replace(/\r\n/g,'\n'):r.sql)===o.sql));
    };
    const totalChanges=()=>conn.get('SELECT total_changes() AS n',[])?.n;
    const beforeChanges=totalChanges();
    if(typeof beforeChanges!=='number'||!Number.isSafeInteger(beforeChanges)||beforeChanges<0||
        !Number.isSafeInteger(beforeChanges+2)||!chronicleSchema())return null;
    const schema=originalNativeRetireSchema(store,conn,roomId,true);
    const dataVersion=conn.get('PRAGMA main.data_version',[])?.data_version,
      schemaVersion=conn.get('PRAGMA main.schema_version',[])?.schema_version;
    if(schema==='unknown'||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion)||
        typeof schemaVersion!=='number'||!Number.isSafeInteger(schemaVersion))return null;
    const source=(active:boolean)=>phase(active)&&originalOrdinaryManagedSqlScope(conn)===null&&
      originalNativeRetireSchema(store,conn,roomId,active)===schema&&chronicleSchema()&&
      conn.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
      conn.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&phase(active);
    const cold=schema==='current'?' AND NOT EXISTS (SELECT 1 FROM main.'+BORN_ARCHIVE+' WHERE birth_npc_id=n.npc_id)':'';
    const read=()=>conn.get("SELECT n.* FROM main.npcs n WHERE n.npc_id=? AND n.room_id=? AND n.stage='ADULT'"+
      ' AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)'+cold,[seat.npcId,roomId]);
    type Row=NonNullable<ReturnType<typeof read>>;
    const equal=(a:Row|undefined,b:Row)=>a!==undefined&&Object.keys(a).length===Object.keys(b).length&&
      Object.keys(b).every(k=>Object.hasOwn(a,k)&&Object.is(a[k],b[k]));
    const readBag=()=>{
      const rows=conn.all("SELECT npc_id,item_id,count,meta_json,typeof(item_id) AS item_type,typeof(count) AS count_type FROM main.npc_inventory WHERE npc_id=? ORDER BY item_id",[seat.npcId]);
      const ids=new Set<number>();
      for(const r of rows){
        if(r.npc_id!==seat.npcId||r.item_type!=='integer'||r.count_type!=='integer'||
           typeof r.item_id!=='number'||!Number.isSafeInteger(r.item_id)||r.item_id<=0||ids.has(r.item_id)||
           typeof r.count!=='number'||!Number.isSafeInteger(r.count)||r.count<=0||typeof r.meta_json!=='string')return null;
        ids.add(r.item_id);
      }
      const old=store.npcItems(seat.npcId);
      return old.length===rows.length&&old.every((r,i)=>r.itemId===rows[i]?.item_id&&r.count===rows[i]?.count)?rows:null;
    };
    const readEvent=()=>conn.get('SELECT * FROM main.world_chronicle WHERE event_id=?',[event.eventId]);
    const expectedEvent={event_id:event.eventId,room_id:event.roomId,era:event.era,
      summary:event.summary,actors_json:JSON.stringify(event.actors),created_at:event.createdAt};
    const before=read(),bag=readBag(),live=store.getNpc(seat.npcId);
    const encode=(r:NpcRow)=>encodeOriginalLivingWorldNpcState({row:r});
    if(!before||!bag||!live||encode(live)!==encode(seat)||readEvent()!==undefined||totalChanges()!==beforeChanges||
        before.state_json!==encodeOriginalLivingWorldNpcState(seat.state)||!source(true))return null;
    let after:Row|undefined;
    const matches=(active:boolean,expected:Row,image:'before'|'after')=>{
      if(!source(active))return false;
      const items=readBag(),record=readEvent();
      // total_changes counts statements which later roll back. Require +2
      // only for the exact positive image, not a proven old rollback.
      const chronicle=image==='after'?equal(record,expectedEvent)&&totalChanges()===beforeChanges+2:
        record===undefined;
      return chronicle&&equal(read(),expected)&&items!==null&&items.length===bag.length&&
        items.every((r,i)=>equal(r,bag[i]!))&&source(active)&&
        (image==='before'||totalChanges()===beforeChanges+2);
    };
    if(!matches(true,before,'before')||totalChanges()!==beforeChanges)return null;
    return Object.freeze({
      requireActive(){
        if(!source(true))throw Error('Original marked apprentice lost its native root');
      },
      captureAfter(expected:NpcRow){
        const nextLife=forwardSeatLife(expected),actual=store.getNpc(seat.npcId),row=read();
        if(after!==undefined||!source(true)||!nextLife||Object.hasOwn(nextLife,'nativePersonV1')||
            Number(nextLife.generation)!==Number(life.generation)+1||
            Number(nextLife.bornAtMs)<=Number(life.bornAtMs)||expected.xp!==0||expected.parents.length!==0||
            expected.npcId!==seat.npcId||expected.roomId!==roomId||expected.stage!=='ADULT'||
            !row||!actual||encode(actual)!==encode(expected)||row.state_json!==encodeOriginalLivingWorldNpcState(expected.state)||
            row.classes_json!==before.classes_json||row.home_room_id!==before.home_room_id||row.name!==before.name||
            !matches(true,row,'after'))throw Error('Original marked apprentice postimage unconfirmed');
        after=row;
      },
      exactIdle(image:'before'|'after'){
        try{
          const expected=image==='before'?before:after;
          return expected!==undefined&&rawIdleOrFence()&&matches(false,expected,image);
        }catch{return false;}
      },
      rawIdleOrFence,
    });
  }catch{
    if(!phase(true))throw Error('Original marked apprentice native phase lost before handover');
    return null;
  }
}

/** Existing ordinary marked incoming handover only. This is the same
 * original active/exit phase, never a transaction, recipient or new seat. */
export function pinOriginalMarkedSeatHandoverPhase(
  store: LivingWorldStore, roomId: string, incoming: NpcRow, proof: { verifyExit?: () => void },
): (() => void) | undefined {
  const conn = birthArchiveConnection(store, roomId);
  const tagged = isRecord(incoming.state) && isRecord(incoming.state.breed) &&
    Object.hasOwn(incoming.state.breed, 'nativeBirthV1');
  if (!tagged || conn === undefined || ordinaryBornArchivePorts.get(store)?.strictNativeNode !== true) return undefined;
  if (incoming.roomId !== roomId || incoming.stage !== 'ADULT' || !canFenceOriginalOrdinaryNpcJamConnection(conn))
    throw Error('Original marked seat handover source unavailable');
  // The original ranking proof, if already attempted, owns this same bound
  // connection's exit; otherwise capture it for this old handover itself.
  proof.verifyExit ??= () => {
    if (!sameBoundOrdinaryBirthPhase(store, roomId, conn, false)) {
      fenceOriginalOrdinaryNpcJamConnection(conn);
      throw Error('Unknown original marked seat handover exit');
    }
  };
  const active = () => {
    if (!sameBoundOrdinaryBirthPhase(store, roomId, conn, true))
      throw Error('Original marked seat handover lost its native root');
  };
  active();
  return active;
}

/** Called after the incoming child's original archive in the same native handover root. */
export function recheckColdParentBirthRefsForHandover(
  store: LivingWorldStore, birth: ForwardResidentBirth, handedOverAt: number,
): ForwardResidentBirth {
  const { coldParentBirthRefsV1: refs, ...origin } = birth;
  if (refs === undefined) return birth;
  const child = readBornArchive(store, birth.roomId, birth.birthNpcId, handedOverAt);
  if (child.kind !== 'confirmed' || child.exit !== 'seat-transfer' ||
      child.archivedAt !== handedOverAt || !sameResidentBirth(child.birth, birth)) return origin;
  const verified = refs.filter((ref) => {
    const parent = readBornArchive(store, birth.roomId, ref.birthNpcId, birth.bornAtMs);
    return parent.kind === 'confirmed' && parent.exit === 'seat-transfer' &&
      parent.archivedAt === ref.seatTransferAtMs && parent.birth.bornAtMs === ref.bornAtMs &&
      child.birth.parents[ref.side].personId === bornPersonId(parent.birth.birthNpcId);
  });
  return verified.length === 0 ? origin : { ...origin, coldParentBirthRefsV1: Object.freeze(verified) };
}

function readForwardParentArchiveBasis(
  store: LivingWorldStore, person: ForwardSeatPerson, nowMs: number,
): { cold?: Omit<ColdParentBirthRef, 'side'> } | undefined {
  const origin = person.origin;
  const observed = origin === undefined ? observedPersonPattern.exec(person.personId) : null;
  const anchorId = origin?.birthNpcId ?? observed?.[1];
  if (anchorId === undefined) return undefined;
  const proof = readBornArchive(store, person.roomId, anchorId, nowMs);
  if (proof.kind === 'unrecorded') return {}; // Keep the old live marker without a new cold reference.
  if (proof.kind !== 'confirmed') return undefined;
  if (origin !== undefined) {
    if (proof.exit !== 'seat-transfer' || proof.archivedAt > nowMs ||
        !sameResidentBirth(origin, proof.birth)) return undefined;
    return { cold: { birthNpcId: proof.birth.birthNpcId, bornAtMs: proof.birth.bornAtMs, seatTransferAtMs: proof.archivedAt } };
  }
  const side = observed?.[2] === '0' ? 0 : 1;
  const parent = proof.birth.parents[side];
  // An observed anchor is that person's earlier child, not the person’s own birth.
  return parent.seatId === person.seatId && parent.personId === person.personId ? {} : undefined;
}

function markForwardBirthParent(
  store: LivingWorldStore, parent: NpcRow, child: NpcRow, side: 0 | 1, nowMs: number,
): { row: NpcRow; personId: string; coldParentBirthRef?: ColdParentBirthRef } | undefined {
  const life = forwardSeatLife(parent);
  /* 普通慢拍先取健康快照、再换位；本拍接位者不借前任快照签新出生证。 */
  if (life === undefined || life.bornAtMs === nowMs) return undefined;
  /* 冷活同 ID 的在位者不能签前向出生证；原出生仍可按旧规则，不补半套本人键。 */
  if (store.getGenealogy(parent.npcId) !== null) return undefined;
  const current = readForwardSeatPerson(store, parent);
  if (current !== undefined) {
    const basis = readForwardParentArchiveBasis(store, current, nowMs);
    if (basis === undefined) return undefined;
    const cold = basis.cold;
    // Only the earlier archive from this actual incumbent's time of taking the seat counts.
    const coldParentBirthRef = cold !== undefined && cold.seatTransferAtMs === life.bornAtMs
      ? { side, ...cold } : undefined;
    return { row: parent, personId: current.personId, ...(coldParentBirthRef === undefined ? {} : { coldParentBirthRef }) };
  }
  if (Object.prototype.hasOwnProperty.call(life, 'nativePersonV1')) return undefined;
  const nativePersonV1: ForwardSeatPerson = {
    rule: FORWARD_PERSON_RULE, roomId: parent.roomId, seatId: parent.npcId, personId: `observed@${child.npcId}#${side}`,
  };
  return { row: { ...parent, state: { ...parent.state, life: { ...life, nativePersonV1 } } }, personId: nativePersonV1.personId };
}

function recordForwardBirth(
  store: LivingWorldStore, a: NpcRow, b: NpcRow, child: NpcRow, nowMs: number,
): { child: NpcRow; parents: [NpcRow, NpcRow] } | undefined {
  const [first, second] = a.npcId < b.npcId ? [a, b] : [b, a];
  const left = markForwardBirthParent(store, first, child, 0, nowMs);
  const right = markForwardBirthParent(store, second, child, 1, nowMs);
  const breed = child.state.breed;
  if (left === undefined || right === undefined || left.personId === right.personId || !isRecord(breed)) return undefined;
  const birth = { roomId: child.roomId, birthNpcId: child.npcId, bornAtMs: nowMs };
  const componentCandidates = makeOrdinaryBornComponentCandidates(birth);
  const parents: ForwardResidentBirth['parents'] = [
    { seatId: first.npcId, personId: left.personId }, { seatId: second.npcId, personId: right.personId },
  ];
  const knownRefs = [left.coldParentBirthRef, right.coldParentBirthRef].filter((ref) => ref !== undefined);
  const coldParentBirthRefsV1 = readColdParentBirthRefs(knownRefs, parents, nowMs);
  const nativeBirthV1: ForwardResidentBirth = {
    rule: FORWARD_PERSON_RULE, ...birth, parents,
    ...(componentCandidates === undefined ? {} : { componentCandidates }),
    ...(coldParentBirthRefsV1 === undefined ? {} : { coldParentBirthRefsV1 }),
  };
  return {
    child: { ...child, state: { ...child.state, breed: { ...breed, nativeBirthV1 } } },
    parents: first === a ? [left.row, right.row] : [right.row, left.row],
  };
}

/* ═════════════════════ 成长 ═════════════════════ */

/**
 * CHILD 满 `CHILD_GROWTH_MS`(从 `state.breed.bornAtMs` 起算)转 ADULT,返回转换的 npcId(字典序)。
 * 没有 `bornAtMs` 的 CHILD 算不出年龄,保持原状 —— 繁衍内核不会产生这种行,出现说明是别处手写的。
 * 存在原生出生证的当前行进原事务后再核；获准的阶段更新仍同批提交或回滚。
 */
export function advanceStages(store: LivingWorldStore, roomId: string, nowMs: number): string[] {
  const due = store.listNpcs(roomId, 'CHILD').filter((r) => {
    const born = readBreedState(r.state).bornAtMs;
    return born !== undefined && nowMs - born >= CHILD_GROWTH_MS;
  });
  if (due.length === 0) return [];
  const conn = birthArchiveConnection(store, roomId);
  const hasForwardTag = (r: NpcRow) => isRecord(r.state) && isRecord(r.state.breed) && Object.hasOwn(r.state.breed, 'nativeBirthV1');
  if (conn === undefined || !due.some(hasForwardTag)) {
    store.atomic(() => {
      for (const r of due) store.upsertNpc({ ...r, stage: 'ADULT' });
    });
    return due.map((r) => r.npcId);
  }
  const ddls = LIVING_WORLD_DDL.replace(/\r\n/g, '\n').split(';').map(s =>
    s.trim().replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /, 'CREATE $1 '));
  const originals = ([
    ['table', 'npcs', 'npcs', ddls.find(s => s.startsWith('CREATE TABLE npcs ('))],
    ['table', 'npc_genealogy', 'npc_genealogy', ddls.find(s => s.startsWith('CREATE TABLE npc_genealogy ('))],
    ['index', 'idx_npcs_room_stage', 'npcs', ddls.find(s => s.startsWith('CREATE INDEX idx_npcs_room_stage ON npcs ('))],
    ['index', 'idx_npc_genealogy_room_archived', 'npc_genealogy',
      ddls.find(s => s.startsWith('CREATE INDEX idx_npc_genealogy_room_archived ON npc_genealogy ('))],
    ['index', 'sqlite_autoindex_npcs_1', 'npcs', null],
    ['index', 'sqlite_autoindex_npc_genealogy_1', 'npc_genealogy', null],
  ] as const);
  const names = originals.map(([,name]) => name);
  const originalScope = 'name COLLATE NOCASE IN (' + names.map(() => '?').join(',') + ") OR tbl_name COLLATE NOCASE IN ('npcs','npc_genealogy')";
  const awake: string[] = [];
  // Only the trusted, originally bound Node file with a tagged batch gets
  // the additional native phase stop. Legacy-only batches stay on their old path.
  const strictNative = ordinaryBornArchivePorts.get(store)?.strictNativeNode === true;
  const phase = (active: boolean) => sameBoundOrdinaryBirthPhase(store, roomId, conn, active);
  const requireOriginalActive = () => {
    if (strictNative && !phase(true)) throw Error('Original native growth root is unavailable');
  };
  if (strictNative && (!canFenceOriginalOrdinaryNpcJamConnection(conn) || !phase(false))) {
    throw Error('Original native growth root is not idle');
  }
  try {
    store.atomic(() => {
      requireOriginalActive();
      let schema: ReturnType<typeof birthArchiveSchema> = 'unknown';
      try {
        const files = conn.all('PRAGMA database_list', []);
        if (isLazyLivingWorldStoreOf(store, conn) && conn.isTransactionActive?.() === true &&
            files.filter(r => r.name === 'main').length === 1 && files.every(r => r.name === 'main' || r.name === 'temp') &&
            conn.get('SELECT 1 FROM temp.sqlite_schema WHERE ' + originalScope + ' LIMIT 1', names) === undefined) {
          const rows = conn.all('SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE ' + originalScope, names);
          if (rows.length === originals.length && originals.every(([type,name,table,sql]) => sql !== undefined &&
              rows.some(r => r.type === type && r.name === name && r.tbl_name === table &&
                typeof r.rootpage === 'number' && Number.isSafeInteger(r.rootpage) && r.rootpage > 0 &&
                (typeof r.sql === 'string' ? r.sql.replace(/\r\n/g, '\n') : r.sql) === sql))) schema = birthArchiveSchema(conn);
        }
      } catch { /* Optional native maturity proof unavailable; never promote its cached row. */ }
      // A swallowed optional read failure can also have ended the actual root.
      // No later legacy or tagged row may become its own autocommit write.
      requireOriginalActive();
      const noCold = (id: string) => schema !== 'unknown' &&
        conn.get('SELECT 1 FROM main.npc_genealogy WHERE npc_id=?', [id]) === undefined &&
        (schema === 'missing' || conn.get('SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=?', [id]) === undefined);
      for (const r of due) {
        requireOriginalActive();
        if (!hasForwardTag(r)) {
          const current = store.getNpc(r.npcId);
          if (current === null || current.roomId !== roomId || current.stage !== 'CHILD' || hasForwardTag(current)) continue;
          requireOriginalActive();
          store.upsertNpc({ ...r, stage: 'ADULT' });
          requireOriginalActive();
          awake.push(r.npcId);
          continue;
        }
        const origin = schema === 'unknown' ? undefined : readForwardResidentBirth(r);
        if (origin === undefined || !Number.isSafeInteger(nowMs) || nowMs - origin.bornAtMs < CHILD_GROWTH_MS ||
            conn.isTransactionActive?.() !== true || !noCold(r.npcId)) continue;
        const current = store.getNpc(r.npcId);
        const currentBirth = current === null || !hasForwardTag(current) ? undefined : readForwardResidentBirth(current);
        const before = conn.get('SELECT * FROM main.npcs WHERE npc_id=?', [r.npcId]);
        if (current === null || current.npcId !== r.npcId || current.roomId !== roomId || current.stage !== 'CHILD' ||
            currentBirth === undefined || !sameResidentBirth(origin, currentBirth) || before === undefined ||
            before.npc_id !== r.npcId || before.room_id !== roomId || before.stage !== 'CHILD' ||
            typeof before.state_json !== 'string' || typeof before.parents_json !== 'string' ||
            conn.isTransactionActive?.() !== true) continue;
        // Keep the original root, and change just the original stage column; no delete/replace or old field rewrite.
        const coldSide = schema === 'current' ? ' AND NOT EXISTS (SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=?)' : '';
        requireOriginalActive();
        const changed = conn.run("UPDATE main.npcs SET stage='ADULT' WHERE npc_id=? AND room_id=? AND stage='CHILD'"+
          ' AND state_json IS ? AND parents_json IS ? AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=?)' + coldSide,
          [r.npcId,roomId,before.state_json,before.parents_json,r.npcId,...(schema === 'current' ? [r.npcId] : [])]);
        const after = conn.get('SELECT * FROM main.npcs WHERE npc_id=?', [r.npcId]);
        if (changed.changes !== 1 || !after || Object.keys(before).length !== Object.keys(after).length ||
            !Object.entries(before).every(([k,v]) => Object.hasOwn(after,k) && Object.is(after[k], k === 'stage' ? 'ADULT' : v)) ||
            !noCold(r.npcId) || conn.isTransactionActive?.() !== true) throw Error('Unconfirmed original native growth');
        requireOriginalActive();
        awake.push(r.npcId);
      }
      requireOriginalActive();
    });
    if (strictNative ? !phase(false) : conn.isTransactionActive?.() !== false)
      throw Error('Unknown original native growth outcome');
    return awake;
  } finally {
    // A real unknown outer exit is held on the exact same adapter, not
    // rolled back or replayed here; proven idle is not a success receipt.
    if (strictNative && !phase(false)) {
      fenceOriginalOrdinaryNpcJamConnection(conn);
      throw Error('Unknown original native growth exit');
    }
  }
}

/* ═════════════════════ 退隐 ═════════════════════ */

const EPITAPHS: Readonly<Record<RetireReason, readonly string[]>> = {
  AGE: [
    '年事已高,归隐田园,看云卷云舒',
    '走遍了群岛,在海边小屋安度晚年',
    '把一生的故事讲给了每个过路人,然后安静地隐退了',
  ],
};

/**
 * 退隐原因:**只有带 `state.breed.bornAtMs` 的行(繁衍出的孩子)才可能退隐**,且只因高龄(满 `RETIRE_AGE_MS`)。
 * 没有 `bornAtMs` 的行(初始名册的原居民)无论多老都返回 null —— 这是内核契约,不靠端口回 null 来豁免
 * (用户 12-07 第五批裁决「初始居民也不隐退」)。
 * 「无人搭话即退隐」规则已整体删除;它当年需要互动墙钟,而服务器刚启动时所有人"从未互动",
 * 按 0 起算会一夜退光整个镇子,所以曾靠端口回 null 豁免 —— 规则没了,这层依赖也跟着没了。
 */
function retireReasonOf(row: NpcRow, nowMs: number): RetireReason | null {
  const born = readBreedState(row.state).bornAtMs;
  if (born === undefined) return null;
  return nowMs - born >= RETIRE_AGE_MS ? 'AGE' : null;
}

/**
 * 继承人(npcId 字典序),同房间、在世的 ADULT —— 孩童不持有财产;已归档者不在 `npcs` 里,自然不算。
 *  1 仍在世的子女;
 *  2 没有 ⇒ 在世的双亲 + 兄弟姐妹(与本人至少共一位双亲;继承按"家人"从宽,与繁衍的近亲禁令无关);
 *  3 都没有 ⇒ 空数组,调用方转入遗产池。
 * 亲缘一律取自在世者自己的 `parents` 字段(出身的唯一事实来源),不读逝者身上的 `state.breed.children`:
 * 那只是繁衍时追加的缓存,初始名册里手写的亲子关系没有它,缓存与现实漂移时它还会指向不存在的人。
 * 结果显式 sort:`listNpcs` 的契约虽已按 npcId 排序,但"余数给字典序最前"决定谁拿到物资,
 * 不该依赖某个存储实现的排序细节(tests/WS-FND-213 用一个把列表倒过来的存储钉住这一点)。
 */
function findHeirs(store: LivingWorldStore, row: NpcRow): string[] {
  const adults = store.listNpcs(row.roomId, 'ADULT').filter((r) => r.npcId !== row.npcId);
  const kids = adults.filter((r) => r.parents.includes(row.npcId)).map((r) => r.npcId);
  if (kids.length > 0) return kids.sort();
  const kin = adults
    .filter((r) => row.parents.includes(r.npcId) || r.parents.some((p) => row.parents.includes(p)))
    .map((r) => r.npcId);
  return kin.sort();
}

/**
 * 归档行里的子女表:先取繁衍时记下的出生顺序缓存(含已归档的子女),再补上缓存里没有、
 * 但在世者 `parents` 里写着本人的(初始名册手写的亲子关系)。
 */
function childrenOf(store: LivingWorldStore, row: NpcRow): string[] {
  const cached = readBreedState(row.state).children ?? [];
  const extra = store.listNpcs(row.roomId)
    .filter((r) => r.parents.includes(row.npcId) && !cached.includes(r.npcId))
    .map((r) => r.npcId);
  return [...cached, ...extra];
}

/**
 * 遗赠:每个叠都是"先从逝者减、再给继承人加"。件数均分,余数整份给字典序最前的继承人;
 * 没有继承人 ⇒ 整叠转入 `estate:<roomId>`。总量只在持有者之间搬动,不增不减。
 */
function bequeath(store: LivingWorldStore, row: NpcRow, heirs: readonly string[], bequest: readonly ItemStack[],
  requireOriginalActive?: () => void): void {
  for (const s of bequest) {
    requireOriginalActive?.();
    store.adjustNpcItem(row.npcId, s.itemId, -s.count);
    requireOriginalActive?.();
    if (heirs.length === 0) {
      store.adjustNpcItem(estateHolderId(row.roomId), s.itemId, s.count);
      requireOriginalActive?.();
      continue;
    }
    const base = Math.floor(s.count / heirs.length);
    const remainder = s.count - base * heirs.length;
    heirs.forEach((heirId, i) => {
      const share = base + (i === 0 ? remainder : 0);
      if (share > 0) {
        requireOriginalActive?.();
        store.adjustNpcItem(heirId, s.itemId, share);
        requireOriginalActive?.();
      }
    });
  }
}

type RetireInputs = Readonly<{ row: NpcRow; heirs: string[]; bequest: ItemStack[] }>;
const nativeRetireDdl = LIVING_WORLD_DDL.replace(/\r\n/g, '\n').split(';').map(s =>
  s.trim().replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /, 'CREATE $1 '));
const nativeRetireTables = ['npcs', 'npc_inventory', 'npc_genealogy', 'quest_escrow'] as const;
const nativeRetireObjects = [
  ...nativeRetireTables.map(name => ({ type: 'table', name, table: name,
    sql: nativeRetireDdl.find(s => s.startsWith('CREATE TABLE ' + name + ' (')) })),
  ...([
    ['idx_npcs_room_stage', 'npcs'], ['idx_npc_genealogy_room_archived', 'npc_genealogy'],
    ['idx_quest_escrow_npc', 'quest_escrow'],
  ] as const).map(([name,table]) => ({ type: 'index', name, table,
    sql: nativeRetireDdl.find(s => s.startsWith('CREATE INDEX ' + name + ' ON ' + table + ' (')) })),
  ...([
    ['sqlite_autoindex_npcs_1','npcs'], ['sqlite_autoindex_npc_genealogy_1','npc_genealogy'],
    ['sqlite_autoindex_quest_escrow_1','quest_escrow'], ['sqlite_autoindex_quest_escrow_2','quest_escrow'],
  ] as const).map(([name,table]) => ({ type: 'index', name, table, sql: null })),
];
// The original WITHOUT ROWID inventory has no separate automatic index row.
const nativeRetireNames = nativeRetireObjects.map(o => o.name);
const nativeRetireScope = 'name COLLATE NOCASE IN (' + nativeRetireNames.map(() => '?').join(',') +
  ") OR tbl_name COLLATE NOCASE IN ('npcs','npc_inventory','npc_genealogy','quest_escrow')";
const nativeRetireMigration = "name COLLATE NOCASE='schema_migrations' OR (type='trigger' AND tbl_name COLLATE NOCASE='schema_migrations')";
const nativeRetireChecksum = checksumOf(LIVING_WORLD_DDL);

function originalNativeRetireSchema(store: LivingWorldStore, conn: SqlConnection, roomId: string,
  active: boolean): ReturnType<typeof birthArchiveSchema> {
  try {
    if (birthArchiveConnection(store, roomId) !== conn || !isLazyLivingWorldStoreOf(store, conn) ||
        conn.isTransactionActive?.() !== active || conn.get('PRAGMA foreign_keys', [])?.foreign_keys !== 1 ||
        conn.get('PRAGMA writable_schema', [])?.writable_schema !== 0 ||
        conn.get('PRAGMA ignore_check_constraints', [])?.ignore_check_constraints !== 0) return 'unknown';
    const files = conn.all('PRAGMA database_list', []);
    if (files.filter(r => r.name === 'main' && typeof r.file === 'string' && r.file.length > 0 && r.file !== ':memory:').length !== 1 ||
        files.some(r => r.name !== 'main' && r.name !== 'temp') ||
        conn.get('SELECT 1 FROM temp.sqlite_schema WHERE ' + nativeRetireScope + ' OR ' +
          nativeRetireMigration + ' LIMIT 1', nativeRetireNames) !== undefined) return 'unknown';
    const rows = conn.all('SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE ' +
      nativeRetireScope, nativeRetireNames);
    if (rows.length !== nativeRetireObjects.length || !nativeRetireObjects.every(o => o.sql !== undefined &&
        rows.some(r => r.name === o.name && r.tbl_name === o.table && r.type === o.type &&
          typeof r.rootpage === 'number' && Number.isSafeInteger(r.rootpage) && r.rootpage > 0 &&
          (typeof r.sql === 'string' ? r.sql.replace(/\r\n/g, '\n') : r.sql) === o.sql))) return 'unknown';
    const migrations = conn.all('SELECT name,type FROM main.sqlite_schema WHERE ' + nativeRetireMigration, []);
    if (migrations.length !== 1 || migrations[0]?.name !== 'schema_migrations' || migrations[0].type !== 'table' ||
        conn.get("PRAGMA main.table_list('schema_migrations')", [])?.type !== 'table') return 'unknown';
    const originalMigration = conn.get('SELECT name,checksum FROM main.schema_migrations WHERE version=?',
      [LIVING_WORLD_MIGRATION_VERSION]);
    return originalMigration?.name === LIVING_WORLD_MIGRATION_NAME && originalMigration.checksum === nativeRetireChecksum &&
      conn.isTransactionActive?.() === active ? birthArchiveSchema(conn) : 'unknown';
  } catch { return 'unknown'; }
}

function nativeRetirementInputs(
  store: LivingWorldStore, conn: SqlConnection, roomId: string, previous: NpcRow, nowMs: number,
): RetireInputs | null {
  try {
    const schema = originalNativeRetireSchema(store, conn, roomId, true);
    if (schema === 'unknown' || !Array.isArray(previous.parents)) return null;
    const noneCold = (id: string) => conn.get('SELECT 1 FROM main.npc_genealogy WHERE npc_id=?', [id]) === undefined &&
      (schema === 'missing' || conn.get('SELECT 1 FROM main.' + BORN_ARCHIVE + ' WHERE birth_npc_id=?', [id]) === undefined);
    const birth = readForwardResidentBirth(previous), row = store.getNpc(previous.npcId);
    if (birth === undefined || !mayArchiveBirthAt(birth, nowMs, 'retired') || row === null ||
        row.npcId !== previous.npcId || row.roomId !== roomId || row.stage !== 'ADULT' ||
        typeof row.name !== 'string' || !Number.isSafeInteger(row.level) ||
        !isRecord(row.classes) || !isRecord(row.state) || !Array.isArray(row.parents)) return null;
    const currentBirth = readForwardResidentBirth(row);
    if (currentBirth === undefined || !sameResidentBirth(birth, currentBirth) || !noneCold(row.npcId)) return null;
    // Reject malformed parent projections before the original heir and children rules inspect them.
    const peers = store.listNpcs(roomId);
    if (peers.some(peer => peer.roomId !== roomId || typeof peer.npcId !== 'string' ||
        !Array.isArray(peer.parents) || peer.parents.some(id => typeof id !== 'string' || id.length === 0))) return null;
    const heirs = findHeirs(store, row);
    if (new Set(heirs).size !== heirs.length || !heirs.every(id =>
        peers.some(peer => peer.npcId === id && peer.stage === 'ADULT') && noneCold(id))) return null;
    // npcItems deliberately hides non-positive rows; a real retiring bag
    // must not mistake an unrecognized row for a known empty inventory.
    const rawBag = conn.all([
      'SELECT npc_id,item_id,count,typeof(item_id) AS item_type,typeof(count) AS count_type',
      'FROM main.npc_inventory WHERE npc_id=? ORDER BY item_id',
    ].join(' '), [row.npcId]);
    const bequest = store.npcItems(row.npcId), seen = new Set<number>();
    if (rawBag.length !== bequest.length || !rawBag.every((item,i) => {
      const id = item.item_id, count = item.count, original = bequest[i];
      if (item.npc_id !== row.npcId || item.item_type !== 'integer' || item.count_type !== 'integer' ||
          typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || seen.has(id) ||
          typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0 ||
          original === undefined || original.itemId !== id || original.count !== count) return false;
      seen.add(id);
      return true;
    }) || conn.isTransactionActive?.() !== true) return null;
    return { row, heirs, bequest };
  } catch { return null; } // Before any retirement item/cold write, never fall back for an uncertain marked resident.
}

/**
 * 退隐到期的 ADULT,每次最多 `MAX_RETIRE_PER_CALL` 个(按 npcId 字典序挑)。
 * **只处理带 `bornAtMs` 的行**(见 `retireReasonOf`):原居民没有出生记录,无论多老、多久没人搭话都不归档。
 * 每个人各自一个 `store.atomic`:遗赠 + `archiveNpc` 要么全成要么全不成,互不牵连。
 * 名下有未结托管 ⇒ `archiveNpc` 抛 `ESCROW_OUTSTANDING`,事务回滚(遗赠随之撤销),
 * 记入 `skipped` 且**不占名额**,免得一个卡住的 NPC 永远堵住队伍;任务撤单属于 Q 车道。
 * 床位在提交成功之后才释放:回滚的退隐不该让床位被别人占走。
 */
export function retireDue(
  store: LivingWorldStore, port: BreedWorldPort, roomId: string, nowMs: number, rng: () => number,
  originalExitProjection?: OriginalBornExitProjection,
): RetireResult {
  const result: RetireResult = { retired: [], skipped: [] };
  const nativeRoom = birthArchiveConnection(store, roomId);
  for (const candidate of store.listNpcs(roomId, 'ADULT')) {
    if (result.retired.length >= MAX_RETIRE_PER_CALL) break;
    const reason = retireReasonOf(candidate, nowMs);
    if (reason === null) continue;
    const epitaph = pickOne(EPITAPHS[reason], rng);
    const native = isRecord(candidate.state) && isRecord(candidate.state.breed) &&
      Object.hasOwn(candidate.state.breed, 'nativeBirthV1') ? nativeRoom : undefined;
    // Only this original, previously authenticated Node file with a marked
    // resident uses the additional true native phase proof.
    const strictNative = native !== undefined && ordinaryBornArchivePorts.get(store)?.strictNativeNode === true;
    const phase = (active: boolean) => !strictNative || (native !== undefined &&
      sameBoundOrdinaryBirthPhase(store, roomId, native, active));
    const requireOriginalActive = () => {
      if (!phase(true)) throw Error('Original native retirement lost its active root');
    };
    if (strictNative && (native === undefined || !canFenceOriginalOrdinaryNpcJamConnection(native) || !phase(false)))
      throw Error('Original native retirement root is unavailable');
    if (native !== undefined && originalNativeRetireSchema(store, native, roomId, false) === 'unknown') {
      if (!phase(false)) throw Error('Original native retirement root changed');
      continue;
    }
    const legacy = native === undefined
      ? { row: candidate, heirs: findHeirs(store, candidate), bequest: store.npcItems(candidate.npcId) } : null;
    let confirmed: RetireInputs | null;
    if (!phase(false)) throw Error('Original native retirement root changed before opening');
    try {
      try {
        confirmed = store.atomic(() => {
          requireOriginalActive();
          const current = native === undefined ? legacy : nativeRetirementInputs(store, native, roomId, candidate, nowMs);
          // Optional preflight failure cannot let the active root disappear.
          requireOriginalActive();
          if (current === null) return null;
          const { row, heirs, bequest } = current;
          const progress = strictNative ? originalBornExitProgress(store, row, originalExitProjection) : row;
          requireOriginalActive();
          bequeath(store, row, heirs, bequest, strictNative ? requireOriginalActive : undefined);
          if (native !== undefined && (native.isTransactionActive?.() !== true ||
              native.get('SELECT 1 FROM main.npc_inventory WHERE npc_id=? LIMIT 1', [row.npcId]) !== undefined)) {
            throw Error('Unconfirmed original retired inventory transfer');
          }
          const cold = {
            npcId: row.npcId,
            roomId: row.roomId,
            name: row.name,
            level: progress.level,
            classes: { ...progress.classes },
            parents: [...row.parents],
            children: childrenOf(store, row),
            bequest,
            archivedAt: nowMs,
            epitaph,
          };
          requireOriginalActive();
          archiveOrdinaryResidentBirth(store, row, cold, 'retired');
          requireOriginalActive();
          return current;
        });
        if (!phase(false)) throw Error('Unknown original native retirement outcome');
      } finally {
        // Do this after the original outer cleanup, before any old ESCROW
        // retry or bed release. Known idle alone is not a retirement receipt.
        if (strictNative && native !== undefined && !phase(false)) {
          fenceOriginalOrdinaryNpcJamConnection(native);
          throw Error('Unknown original native retirement exit');
        }
      }
    } catch (e) {
      if (e instanceof Error && e.message === 'ESCROW_OUTSTANDING') {
        result.skipped.push({ npcId: candidate.npcId, reason: 'ESCROW_OUTSTANDING' });
        continue;
      }
      throw e;
    }
    if (confirmed === null) continue;
    if (native !== undefined && native.isTransactionActive?.() !== false) throw Error('Unknown original retirement outcome');
    const { row, heirs, bequest } = confirmed;
    const bed = readBreedState(row.state).bed;
    if (bed !== undefined) port.releaseBed(bed);
    result.retired.push({ npcId: row.npcId, reason, heirs, toEstate: heirs.length === 0, bequest });
  }
  return result;
}

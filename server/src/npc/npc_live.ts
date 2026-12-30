/**
 * 活 NPC 适配器(第二波第一刀,WS-FND-221):把快脑内核(`npc_sim.ts`)接到世界的**最窄一层**。
 *
 * ## 世界口:五个读口 + 两个可选的采集口 + 两个可选的经济口 + 三个可选的狩猎口
 * 内核对世界的全部认知是 `NpcWorldPort`(十一个方法)。居民会走动只需要五样东西:
 * 地图边长、镇心、镇半径、玩家位置、阻挡(WS-FND-221)。
 * ★ WS-FND-232 起,世界还可以再给两个**可选**的采集口(`resourceAt` / `harvestCell`):
 * 两个都给 ⇒ 居民真的去砍树 / 采集(目标选择、预订、出货见 `harvest_scan.ts`),物品经内核的
 * `receive` 进居民库存;少给任何一个 ⇒ 采集端口回答「没有」,与 WS-FND-221 逐位相同。
 * ★ WS-FND-241 起,世界还可以再给两个**可选**的经济口(`recipes` / `foodValue`,表见 `resident_economy.ts`):
 * 各自独立 —— 给了 `recipes` ⇒ 居民会把库存里的料合成半成品 / 料理(内核扣料、加成品,守恒由内核保证);
 * 给了 `foodValue` ⇒ 饿了会吃库存里能吃的东西;不给 ⇒ 各自回答「没有配方」/「0」,与此前逐位相同。
 * ★ WS-FND-240 起,世界还可以再给三个**可选**的狩猎口(`mobsWithin` / `mobOf` / `slayMob`,目标选择、预订与胜负见 `hunt_scan.ts`):
 * 三个都给 ⇒ 居民会去打怪,战利品经内核的 `receive` 进居民库存;少给任何一个 ⇒ 狩猎端口回答「没有」(找不到怪),
 * 与此前逐位相同。采集那一类的资源会不会被采空,由世界的再生队列(WS-FND-229)兜住;怪被居民打死后由营地补员
 * (45 秒后补一只)兜住,所以居民不会把一个营地打光。
 *
 * ## 谁来调、多久调一次
 * 调用方每个**快帧**(32Hz)调一次 `tick(frame)`;本层用 `mobs/host.ts#tickDueAtRate`
 * (全仓唯一的速率量化器)只在每 4 帧放行一次 ⇒ 内核真正跑 8Hz(设计文档的快脑频率)。
 * 不放行的帧里位置**逐字不变**:下行与对话判距读的都是同一份缓存,两边永远是同一个位置。
 *
 * ## 为什么位置走缓存
 * `NpcSim.agentViews()` 每次对每个居民读一次库存,只供观测;下行与对话判距每帧都要位置,
 * 所以在内核真的走过一步之后刷新一次缓存(8Hz),其余时间只读缓存。
 *
 * ## 确定性
 * 不读 `Date.now` / `Math.random`:随机 = 由 `seed` 播的 mulberry32;时间 = 本层自己数的拍数 × `NPC_TICK_MS`。
 * 钟不取帧号:世界重置 / 读档会把帧号清零,快脑的最短停留、写回间隔都按「已过去多久」算,钟倒流就会卡住。
 * 同种子同拍数 ⇒ 位置与内核状态哈希逐字一致(读档 / 回放对得上)。

 * ## 两套坐标
 * 内核坐标是**格心**(出生点 = `home + 0.5`);线上下行与对话判距沿用名册口径(`home` 是整数格角,立牌画在 +0.5)。
 * `positions()` / `nearestTo()` 是内核口径;`wirePositions()` / `nearestWire()` 是线上口径(内核 − 0.5,再落到下行编码的
 * 1/1024 定点格上:服务端判距读的数与客户端解码出的数逐位相同,2.5 格的边界两端不会差半个量化格)。
 * 下行和对话判距只许用线上这一对,两端才在同一个半径上:提示能说话、按下去不被拒。
 *
 * ## 存储(WS-FND-255)
 * 第五个参数 `store` 是**可选**的居民库:
 * - 不给 ⇒ 内存参考实现(`createMemoryLivingWorldStore`),进程内续跑、重启后从名册重来,与存档接线之前逐位相同
 *   (连「库抛错就从 `tick` 冒出去」的行为也不变:内存库没有 I/O,抛出来的只会是真 bug,不该被吞);
 * - 给了(装配层在手里的库是 `SqliteDb` 时给 `db/livingworld_lazy_store.ts` 的惰性居民库)⇒ 居民的行与库存落进同一个档案库,
 *   重启后位置 / 等级 / 经验 / 库存接着用。播种幂等(已有行不覆盖、不重发物资),所以重开不会把居民打回出生点。
 *   快脑写进库的脑状态里只有位置与需求、**没有绝对时间**,所以本层的钟每次进程启动从 0 数起也不会把居民卡住。
 * 写回节奏仍由内核的节流常量定(`NPC_PERSIST_*`),本层不另加写。
 *
 * ## 孩子也在走(WALK:用户裁决「要让孩子走动」)
 * 持久库与 `breed` 齐备(= 有调度者)时,繁衍出的孩子(`listBredChildren`:CHILD 与 ADULT)由**第二个内核实例**带着走:
 * 同一份 `createNpcSim`、同一个世界口与同一对采集 / 狩猎扫描器(预订表共用,大人与孩子不抢同一格),
 * 名册视图只放此刻入册的孩子,随机流与原居民那一条分开(种子异或常量)。孩子走起来的样子全由内核既有逻辑决定:
 * 孩子巡逻 / 采集限在家点(= 床格)`NPC_CHILD_HOME_RADIUS` 以内、不合成、不狩猎;成年的孩子合成 / 狩猎 / 逃跑同大人,
 * 但仍被拴在床格 `NPC_CHILD_HOME_RADIUS` 以内:孩子内核以 `createNpcSim(kidStore, port, { leashAll: true })` 建成(名册里全是孩子),
 * 原居民内核不传第三参 ⇒ 成年人恒不被拴(CR 草案 `docs/CR-DRAFT-CHILD-TETHER.md`,方案 C)。
 * 为什么是第二个实例而不是把孩子并进原居民那个内核:内核增减居民只有 `load` 一条路,重载会让每位居民丢掉当前目标,
 * 而且 19 位原居民与孩子共用内核的一条随机流 —— 孩子一入册,原居民的随机序列与路径都会变。拆开之后原居民的内核一字不动。
 *  - 出生当下:调度者的名册回调先到这里(再转给装配层的静态名册),孩子的 `state.brain` 先落在床格(不掷骰、不动任何随机流),
 *    再重载孩子内核;重启后构造时就按库里的孩子建名册。被世代更替归档 / 退隐的孩子随同一次回调离开名册。
 *  - 只在入册的孩子集合变了才重载孩子内核;没有孩子(内存库路径 / 没有 `breed` / 库里没有孩子)时一次都不载、不 tick,
 *    原居民的内核、随机流、位置缓存与改前逐位相同。
 *  - 人口硬帽:孩子的名额 = `LIVING_NPC_MAX_ACTIVE` − 原居民数,两个内核的在册人数合计不超硬帽,**原居民优先**;
 *    多出来的孩子留在床格站桩(位置缓存里仍有他们,对话照常)。
 *  - 繁衍调度者的 `residents()` 仍只给原居民的视图:同住分组、亲密度、双亲候选、健康 / 战斗读口与孩子走动之前同一口径。
 *    对外的 `livingStore()` 也仍只列原居民(悬赏发布者取自它);孩子作双亲 / 作悬赏发布者都是新玩法,未裁。
 *
 * ## 库出错时(只对注入的持久库生效)
 * `world_sim.ts` 的 `tick()` 外面没有 try/catch,库的一次 I/O 错误若从这里冒出去就会拖垮整个世界帧。所以持久库路径上
 * `tick` 捕获存储抛出的错误:居民**冻结在最后一次成功读数上**(位置缓存不动),计一次失败、记下原因,
 * 之后每 `NPC_STORE_RETRY_TICKS` 拍重试一次(退避,不逐拍砸库),重试成功即恢复并接着走。读 `storeHealth()` 看现状;
 * 进入 / 退出故障态各 `console.warn` 一行,不会逐拍刷屏。启动期(构造里播种)的错误**不吞**,原样抛给装配层去降级。
 */

import { canFenceOriginalOrdinaryNpcJamConnection, fenceOriginalOrdinaryNpcJamConnection,
  hasOriginalNodeSqliteAdapter, originalOrdinaryManagedSqlScope, readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from '../db/driver.sqlite.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import { carryOriginalLivingBountyRead, isLazyLivingWorldStoreOf } from '../db/livingworld_lazy_store.ts';
import { LIVING_WORLD_DDL } from '../db/livingworld_schema.ts';
import { createMemoryLivingWorldStore } from '../db/livingworld_memory_store.ts';
import { tickDueAtRate } from '../mobs/host.ts';
import { dequantizePos, quantizePos } from '../../../shared/net/delta.ts';
import { parseBedKey,scanHouseBeds } from './bed_scan.ts';
import {
  createBreedDriver, listBredChildren,
  type BreedChild, type BreedChildDialogue, type BreedDriverOptions, type BreedDriverStats, type NativeMixedBreedRoster,
} from './breed_driver.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { NpcDef } from './defs.ts';
import { createHarvestScanner, type HarvestRead, type HarvestReservation, type HarvestSettlement } from './harvest_scan.ts';
import { createHuntScanner, HUNT_PLAYER_KEEPOUT, isResidentPrey, type HuntMobView, type HuntRead, type HuntReservation,
  type OriginalIncumbentHuntContact, type OriginalIncumbentHuntHold, type OriginalIncumbentHuntSelection } from './hunt_scan.ts';
import { LIVING_NPC_MAX_ACTIVE } from './livingworld_limits.ts';
import type { ItemStack, LivingWorldStore, NpcClassId, NpcRow } from './livingworld_types.ts';
import { NPC_CLASS_IDS, accrueClassXp, applyNpcXp } from './npc_progression.ts';
import {
  confirmsCommittedOrdinaryBornRetirement, confirmsCurrentOrdinaryGrownAdult, confirmsCurrentOrdinaryNewborn, forwardSeatPerson,
  confirmsOriginalOrdinaryBornHotWork, confirmsOriginalOrdinaryBornChildGather, confirmsOriginalOrdinaryBornChildMeal,
  confirmsOriginalOrdinaryAdultFinalBite,
  isBoundOrdinaryFileNpcRoom, readBreedState, readCurrentOrdinaryBornWorkPreference,
  readForwardResidentBirth, captureOriginalOrdinaryComponentStamp, readOriginalOrdinaryComponentBasis,
  readOriginalOrdinaryComponentFamilyBasis, type OrdinaryNativeComponentFamilyBasis, type OriginalBornExitProjection,
} from './npc_breed.ts';
import type { OrdinaryBornComponentCandidates } from './ordinary_born_component_candidates.ts';
import { RESIDENT_RECIPES } from './resident_economy.ts';
import { readLifeState, type CommittedOrdinarySeatXp, type OriginalMarkedApprenticeProjection } from './npc_life.ts';
import {
  NPC_CRAFT_XP, NPC_TICK_HZ, NPC_TICK_MS, createNpcSim, readBrain, seedNpcsFromDefs,
  type ResidentPath, type HotAdultCraftCompletion, type NpcActiveBody, type NpcAgentView, type NpcBrainState, type NpcGuardedThreatRead, type NpcRecipe, type NpcSim, type NpcSimStats, type NpcWorldPort, type OrdinaryColdBornExitIdentity,
} from './npc_sim.ts';

/** 快脑的运行频率(Hz);与内核的 `NPC_TICK_HZ` 同值,在这里再导出一份是因为调用方只认本模块。 */
export const NPC_LIVE_TICK_HZ = NPC_TICK_HZ;

/**
 * 持久库故障态下,每隔多少个**到点的拍**重试一次(WS-FND-255)。8 拍 = 1 秒(内核 8Hz):
 * 库好了最多 1 秒就接着走;库一直坏时每秒只多试一次,不逐拍砸一个已经在报错的库。
 */
export const NPC_STORE_RETRY_TICKS = 8;

/** 居民库的健康读数(只对注入的持久库有意义;内存库恒为 `{ failing: false, failures: 0, lastError: null }`)。 */
export interface NpcStoreHealth {
  /** 此刻是否处在故障态(居民冻结在最后一次好读数上,按 `NPC_STORE_RETRY_TICKS` 重试)。 */
  failing: boolean;
  /** 累计失败的拍数(只增不减;重试成功不清零,运维要看「出过几次」)。 */
  failures: number;
  /** 最近一次失败的原因文本;从没失败过 ⇒ `null`。 */
  lastError: string | null;
}

/**
 * 世界要提供的五个读口(`NpcWorldPort` 的子集),外加两个**可选**的采集口(WS-FND-232):
 * 两个都给 ⇒ 采集端口接通;少给任何一个 ⇒ 采集端口回答「没有」。
 * 再加两个**可选**的经济口(WS-FND-241):`recipes` / `foodValue` 各自独立,不给 ⇒ 回答「没有配方」/「0」。
 * 再加三个**可选**的狩猎口(WS-FND-240):`mobsWithin` / `mobOf` / `slayMob` 三个都给 ⇒ 狩猎端口接通;
 * 少给任何一个 ⇒ 狩猎端口回答「没有」(找不到怪、打不赢)。
 */
export type NpcLiveWorld =
  & Pick<NpcWorldPort, 'mapSize' | 'townCenter' | 'townRadius' | 'players' | 'blocked'>
  & Partial<Pick<HarvestRead, 'resourceAt' | 'harvestCell'>>
  & Partial<Pick<NpcWorldPort, 'recipes' | 'foodValue'>>
  & Partial<Pick<HuntRead, 'mobsWithin' | 'mobOf' | 'slayMob'>>;

export interface NpcLivePosition {
  id: string;
  x: number;
  y: number;
}

export interface NpcLive {
  /** 每个快帧调一次;只在 8Hz 的整拍上真的推进内核。 */
  tick(frame: number): void;
  /** 居民当前位置,**按名册顺序**(下行按它编码、客户端按它对号)。返回副本,改它不会改到内部。 */
  positions(): NpcLivePosition[];
  /** 离 `(x, y)` 最近、且在 `radius`(含边界)以内的居民;读数不是有限数 ⇒ `null`。 */
  nearestTo(x: number, y: number, radius: number): NpcLivePosition | null;
  /** 同 `positions()`,但是**线上口径**(格角:内核 − 0.5);下行按它编码。 */
  wirePositions(): NpcLivePosition[];
  /** 同 `nearestTo()`,但按线上口径判距、返回线上坐标;对话判距用它。 */
  nearestWire(x: number, y: number, radius: number): NpcLivePosition | null;
  /** 玩家搭话成功:这位居民站住 `NPC_TALK_HOLD_MS`;没有这个居民 ⇒ `false`。 */
  engage(npcId: string): boolean;
  /** 内核状态哈希(确定性判据用)。 */
  stateHash(): string;
  /** 内核统计的只读副本:判据用它数「内核真的推进了几拍」「端口有没有出过货」。 */
  stats(): NpcSimStats;
  /**
   * 某位居民的库存(★ WS-FND-232 只读口):按 itemId 升序的副本,没有这个居民 / 空库存 ⇒ `[]`。
   * 库存跟着居民库走(WS-FND-255):注入了持久库 ⇒ 重启后仍在;没注入(内存库)⇒ 进程重启即清空。判据与观测靠它对账。
   */
  inventoryOf(npcId: string): ItemStack[];
  /**
   * 居民库的出口(★ WS-FND-263,悬赏板的前置):返回内核自己读写的那个**名册视图**,不是新建的库。
   * 悬赏提案器要从居民库存里托管报酬、板端口要在到期时退还,必须与居民内核看到的是同一个库,
   * 否则泵与居民各看各的(板永远 `NO_CANDIDATE`、托管物凭空消失)。名册视图只让调用方看见名册里的人,
   * 库里名册外的行不可见;每次调用返回同一个对象。注入了持久库 ⇒ 写进去的东西落在注入的库里。
   */
  livingStore(): LivingWorldStore;
  /** 居民库的健康读数(WS-FND-255):内存库恒为健康;持久库出过错时看这里的失败计数与原因。 */
  storeHealth(): NpcStoreHealth;
  /** 采集预订表的只读副本((y, x) 升序;没接采集口 ⇒ `[]`):判据用它证明「两位居民不挑同一格」。 */
  harvestReservations(): HarvestReservation[];
  /** 狩猎预订表的只读副本(按 mobKey 升序;没接狩猎口 ⇒ `[]`):判据用它证明「两位居民不挑同一只」与到期点跟着内核的钟走。 */
  huntReservations(): HuntReservation[];
  /**
   * 终存(只给优雅关服用,`index.ts` 的 `shutdownServer` 在 `runtime.close()` 之前调):
   * 把内核里每位在世居民的位置 / 经验 / 库存无条件落库一次,不看 `NPC_PERSIST_*` 的节拍 ——
   * 否则最后一个节拍落盘点之后走过的路、攒下的经验在重启后全丢。用本层 `clockMs`,不读墙钟。
   * **不吞错**:库抛错原样冒出去,由停机序列记进回执;关服时没有 `tick` 的退避可兜。
   */
  flush(): void;
  /**
   * 繁衍调度者的统计副本:只有「持久库 + breed 选项」两者齐备才有调度者,否则 `null`。
   * 调度者的错误被吞(不许拖垮快脑那一帧),判据与观测靠这里的 `errors / lastError` 看见它。
   */
  breedStats(): BreedDriverStats | null;
}

/** Server-private reusable component basis. Not a visual binding or wire field. */
export type OrdinaryNativeComponentBasisView = Readonly<{
  npcId: string; stage: 'CHILD' | 'ADULT'; components: OrdinaryBornComponentCandidates;
}>;

/** Private actual born-person/parent basis only; no public visual or family permission. */
export type OrdinaryNativeComponentFamilyBasisView = Readonly<{
  npcId: string; stage: 'CHILD' | 'ADULT'; family: OrdinaryNativeComponentFamilyBasis;
}>;

type NativeSource = Readonly<{
  roomId: string;
  world: NpcLiveWorld;
  store: LivingWorldStore;
  lastStepFrame(): number;
  bodyOf(npcId: string): NpcActiveBody | null;
  hotAdultBirthBodyOf(npcId: string): NpcActiveBody | null;
  heldOriginalAdultMatchesWire(npcId: string, raw: SqlConnection, x: number, y: number): boolean;
  bindCraftAttachment(current: () => boolean): void;
  hotAdultCraftOf(npcId: string): HotAdultCraftCompletion | null;
  ordinaryComponentOf?(npcId: string, inFrame: () => boolean): OrdinaryNativeComponentBasisView | null;
  ordinaryComponentFamilyOf?(npcId: string, inFrame: () => boolean): OrdinaryNativeComponentFamilyBasisView | null;
}>;
const nativeSources = new WeakMap<NpcLive, NativeSource>();
const hotCraftStore = new WeakMap<LivingWorldStore, Readonly<{ roomId: string; conn: SqlConnection }>>();
const HOT_CRAFT_TABLES = ['npcs', 'npc_inventory', 'npc_genealogy'] as const;

/** Ordinary self-opened native file assembly only. A read boundary, not a new inventory writer. */
export function bindOrdinaryHotCraftRead(store: LivingWorldStore, roomId: string, conn: SqlConnection): void {
  if (isBoundOrdinaryFileNpcRoom(store, roomId) && isLazyLivingWorldStoreOf(store, conn) &&
      conn.nativeTransactionStatusSupported === true && !hotCraftStore.has(store)) {
    hotCraftStore.set(store, { roomId, conn });
  }
}

const ORIGINAL_HOT_CRAFT_DDL = LIVING_WORLD_DDL.replace(/\r\n/g, '\n').split(';').map((sql) =>
  sql.trim().replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /, 'CREATE $1 '));
const HOT_CRAFT_OBJECTS = [
  ...HOT_CRAFT_TABLES.map((name) => ({
    name, table: name, type: 'table', sql: ORIGINAL_HOT_CRAFT_DDL.find((ddl) => ddl.startsWith(`CREATE TABLE ${name} (`)),
  })),
  ...([
    ['idx_npcs_room_stage', 'npcs'], ['idx_npc_genealogy_room_archived', 'npc_genealogy'],
  ] as const).map(([name, table]) => ({
    name, table, type: 'index', sql: ORIGINAL_HOT_CRAFT_DDL.find((ddl) => ddl.startsWith(`CREATE INDEX ${name} ON ${table} `)),
  })),
  ...['npcs', 'npc_genealogy'].map((table) => ({ name: `sqlite_autoindex_${table}_1`, table, type: 'index', sql: null })),
];
const CRAFT_SCHEMA_KEYS = [...HOT_CRAFT_OBJECTS.map((o) => o.name), ...HOT_CRAFT_TABLES];
const CRAFT_SCHEMA_SCOPE = 'name COLLATE NOCASE IN (' + HOT_CRAFT_OBJECTS.map(() => '?').join(',') +
  ') OR tbl_name COLLATE NOCASE IN (?,?,?)';

function originalHotCraftTablesReadIdle(conn: SqlConnection): boolean {
  if (conn.isTransactionActive?.() !== false) return false;
  const files = conn.all('PRAGMA database_list', []);
  if (files.filter((r) => r.name === 'main').length !== 1 ||
      files.some((r) => r.name !== 'main' && r.name !== 'temp') ||
      conn.get('SELECT 1 FROM temp.sqlite_schema WHERE ' + CRAFT_SCHEMA_SCOPE + ' LIMIT 1', CRAFT_SCHEMA_KEYS) !== undefined) return false;
  const originals = conn.all('SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE ' +
    CRAFT_SCHEMA_SCOPE, CRAFT_SCHEMA_KEYS);
  // WITHOUT ROWID npc_inventory has no separate primary-key index row.
  return originals.length === HOT_CRAFT_OBJECTS.length && HOT_CRAFT_OBJECTS.every((object) =>
    object.sql !== undefined && originals.some((row) => row.name === object.name && row.tbl_name === object.table &&
      row.type === object.type && typeof row.rootpage === 'number' && Number.isSafeInteger(row.rootpage) && row.rootpage > 0 &&
      (typeof row.sql === 'string' ? row.sql.replace(/\r\n/g, '\n') : row.sql) === object.sql)) &&
    conn.isTransactionActive?.() === false;
}

/** Actual body lookups only for the real factory hook, exact resident store,
 * and geometry epoch actually driving it. Body readers never use wire caches.
 * The separate old held-target guard reads its passive display only to refuse. */
export function bindNativeNpcPresence(live: NpcLive, world: WorldSim, store: LivingWorldStore) {
  const source = nativeSources.get(live);
  if (!source || source.store !== store || source.roomId !== world.roomId) return null;
  const attachment = world.captureNpcLiveAttachment(live, source.world);
  if (!attachment) return null;
  source.bindCraftAttachment(attachment.current);
  const inFrame = (frame: number) => attachment.ranInFrame(frame, source.lastStepFrame());
  return Object.freeze({
    inFrame,
    bodyOf: (npcId: string, frame: number) => inFrame(frame) ? source.bodyOf(npcId) : null,
    ...(source.ordinaryComponentOf === undefined ? {} : {
      ordinaryComponentBasisOf(npcId: string, frame: number): OrdinaryNativeComponentBasisView | null {
        return inFrame(frame) ? source.ordinaryComponentOf?.(npcId, () => inFrame(frame)) ?? null : null;
      },
    }),
    ...(source.ordinaryComponentFamilyOf === undefined ? {} : {
      ordinaryComponentFamilyBasisOf(npcId: string, frame: number): OrdinaryNativeComponentFamilyBasisView | null {
        return inFrame(frame) ? source.ordinaryComponentFamilyOf?.(npcId, () => inFrame(frame)) ?? null : null;
      },
    }),
    // This is a positive negative-interaction proof, not an on-duty body
    // or a claim that the frozen resident has run in the current frame.
    heldOriginalAdultMatchesWire(npcId: string, frame: number, raw: SqlConnection, x: number, y: number): boolean {
      try {
        const current=()=>nativeSources.get(live)===source && source.store===store &&
          world.roomId===source.roomId && frame===world.frame && attachment.current();
        return current() && source.heldOriginalAdultMatchesWire(npcId,raw,x,y) && current();
      } catch { return false; }
    },
    hotAdultBirthMatchesWire(npcId: string, frame: number, x: number, y: number): boolean {
      if (!attachment.ranInFrame(frame, source.lastStepFrame())) return false;
      const body = source.hotAdultBirthBodyOf(npcId);
      return body !== null && body.npcId === npcId &&
        onWireGrid(body.x - WIRE_OFFSET) === x && onWireGrid(body.y - WIRE_OFFSET) === y;
    },
  });
}

/**
 * 确定性 PRNG(mulberry32)。与 `shared/testing/harness.ts`、`sim/world_sim.ts` 的实现位级一致;
 * 这里自带一份:生产代码不 import 测试桩,也不为八行函数去 import 一万多行的编排层(接线后会成环)。
 */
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

const NO_RECIPES: readonly NpcRecipe[] = [];
const VERIFIED_LEGACY_GATHER_SEAT = 'original-ordinary-legacy-near@1';
const originalStateRecord = (raw: unknown): raw is Record<string, unknown> =>
  raw !== null && typeof raw === 'object' && Object.getPrototypeOf(raw) === Object.prototype;

/** 内核坐标(格心)到线上坐标(格角)的偏移。 */
const WIRE_OFFSET = 0.5;

/** 落到下行编码的定点格上(`quantizePos` / `dequantizePos` 与 NPC 帧同一口径,不另立一种取整)。 */
function onWireGrid(v: number): number {
  return dequantizePos(quantizePos(v));
}

/** 离 `(x, y)` 最近、且在 `radius`(含边界)以内的一项;读数不是有限数 ⇒ `null`。返回副本。 */
function nearestIn(list: readonly NpcLivePosition[], x: number, y: number, radius: number): NpcLivePosition | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return null;
  let best: NpcLivePosition | null = null;
  let bestD = Infinity;
  for (const p of list) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= radius && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best === null ? null : { ...best };
}

function initialKidBrain(child: BreedChild): NpcBrainState {
  const x = child.home.x + WIRE_OFFSET;
  const y = child.home.y + WIRE_OFFSET;
  return { v: 1, x, y, homeX: x, homeY: y, hp: 1, hunger: 0.3, energy: 0.9, social: 0.3, behavior: 'PATROL' };
}

/**
 * 孩子第一次入册:给还没有 `state.brain` 的孩子在**床格**落一份脑状态(家点 = 床格)。
 * 为什么不让内核自己懒初始化:内核对没有脑状态的行取「镇心附近的确定性散点」当位置与家点,孩子会一出生就被传送到镇子中央,
 * 还把「家」安在那里(孩子的活动半径以家为圆心)。这里不掷骰、不取任何随机流:需求取值与内核懒初始化的缺省相同。
 * 已有脑状态的(重启后、被挤出名额又回来)原样不动;只替换 `state.brain`,`state.breed` 等其它键展开保留。
 */
function seedKidBrains(store: LivingWorldStore, kids: readonly BreedChild[]): void {
  for (const c of kids) {
    const row = store.getNpc(c.npcId);
    if (row === null || readBrain(row.state) !== null) continue;
    store.upsertNpc({ ...row, state: { ...row.state, brain: initialKidBrain(c) } });
  }
}

export function createNpcLive(
  world: NpcLiveWorld,
  defs: readonly NpcDef[],
  roomId: string,
  seed: number,
  persistentStore?: LivingWorldStore,
  /** 繁衍调度者的世界读口(房间格集 / 格内物品 / 墙钟 / 名册回调);只有与 `persistentStore` 同时给才建调度者,缺省 ⇒ 与不接繁衍逐位相同。 */
  breed?: BreedDriverOptions,
  /** Server clock for the ordinary file world's original night watch only. */
  nightClock?: () => boolean | null,
  residentPath?: ResidentPath,
): NpcLive {
  /* 给了持久库才走「库出错不拖垮 tick」的兜底;不给 ⇒ 内存库,tick 的行为与存档接线之前逐位相同(见头注释「存储」)。 */
  const persistent = persistentStore !== undefined;
  const base = persistentStore ?? createMemoryLivingWorldStore();
  /* 名册视图:内核 `load` 用 `listNpcs(room)` 取「这个房间的全部居民」,而持久库里可能躺着名册已经拿掉的人
     (改名册 / 回滚了代码)。放着不管,他们会作为看不见的幽灵继续走、继续拆世界格子、把东西装进库存;
     所以内核只看得到名册里的人。库里的行不删不改(名册改回来就接着用)。内存库里本来只有名册里的人,这一层是恒等。 */
  const roster = new Set(defs.map((d) => d.id));
  const store: LivingWorldStore = {
    ...base,
    listNpcs: (room, stage) => base.listNpcs(room, stage).filter((r) => roster.has(r.npcId)),
  };
  /* WALK:孩子由**另一个**内核实例带着走(见头注释「孩子也在快脑里」),它的名册视图只放此刻入册的孩子。
     `store`(上面这份)仍是对外视图:`livingStore()`、悬赏发布者、`inventoryOf` 都读它,名册恒为 `defs`,孩子不在里面 ——
     孩子当悬赏发布者是新玩法,未裁。 */
  const kidRoster = new Set<string>();
  const kidStore: LivingWorldStore = {
    ...base,
    listNpcs: (room, stage) => base.listNpcs(room, stage).filter((r) => kidRoster.has(r.npcId)),
  };
  /* 孩子入册的名额 = 人口硬帽 − 原居民数(19 位时是 5):两个内核的在册人数合计不超过 `LIVING_NPC_MAX_ACTIVE`,
     硬帽是 1GB 服务器与 32Hz 广播的保险丝,拆成两个内核不能让它变松。多出来的孩子留在床格站桩(位置缓存里仍有他们)。 */
  const kidSlots = Math.max(0, LIVING_NPC_MAX_ACTIVE - defs.length);
  /** 库里全部的孩子(位置缓存按它出位置:没名额走动的留在床格);只有调度者在位才会非空。 */
  let kids: readonly BreedChild[] = [];
  /** 入了孩子内核、真在走的那一批(`kids` 的前 `kidSlots` 个,npcId 升序)。 */
  let walkers: readonly BreedChild[] = [];
  /** 孩子内核上一次成功载入时的名册指纹;载入抛错时不更新,下一次回调会再试一遍。 */
  let walkersKey = '';
  const rng = rngOf(seed);
  /* 孩子内核自己的随机流(种子异或常量):与原居民那一条互不相干,孩子入册 / 出册不挪动原居民的随机序列。 */
  const kidRng = rngOf(seed ^ 0x6b696473);
  seedNpcsFromDefs(store, defs, roomId, rng, () => []);

  /* 本层自己数的钟(毫秒):内核 8Hz 一拍加一拍的时长;采集预订的到期点按它算(不读墙上时钟,保持确定性)。 */
  let clockMs = 0;

  /* 采集口:世界两个都给才接通;少一个 ⇒ `scanner === null`,采集端口回答「没有」(与 WS-FND-221 逐位相同)。 */
  const { resourceAt, harvestCell } = world;
  const scanner = resourceAt !== undefined && harvestCell !== undefined
    ? createHarvestScanner({
      mapSize: () => world.mapSize(),
      townCenter: () => world.townCenter(),
      blocked: (x, y) => world.blocked(x, y),
      resourceAt,
      harvestCell,
    })
    : null;

  /* 狩猎口(WS-FND-240):世界三个都给才接通;少一个 ⇒ `hunter === null`,狩猎端口回答「没有」(与 240 之前逐位相同)。
     玩家位置沿用五个读口里的 `players`:狩猎扫描器拿它避让「玩家身边的怪」。 */
  const { mobsWithin, mobOf, slayMob } = world;
  const huntRead: HuntRead | null = mobsWithin !== undefined && mobOf !== undefined && slayMob !== undefined
    ? { mobsWithin, mobOf, slayMob, players: () => world.players() }
    : null;
  type ThreatSample = {
    query: Parameters<NpcGuardedThreatRead>[0];
    inQuery: boolean;
    missed: boolean;
    mobs?: readonly HuntMobView[] | null;
    players?: ReturnType<HuntRead['players']> | null;
  };
  let threatSample: ThreatSample | undefined;
  const hunter = huntRead === null ? null : createHuntScanner({
    ...huntRead,
    mobsWithin(x, y, maxDist) {
      const mobs = huntRead.mobsWithin(x, y, maxDist);
      const sample = threatSample;
      if (sample?.inQuery === true) sample.mobs = sample.mobs === undefined ? mobs : null;
      return mobs;
    },
    players() {
      const players = huntRead.players();
      const sample = threatSample;
      if (sample?.inQuery === true) sample.players = sample.players === undefined ? players : null;
      return players;
    },
  });

  /** 旁听原扫描的同一拍，不另扫一圈，不碰预约。证据不全时沿用原答案。 */
  const readGuardedThreat: NpcGuardedThreatRead = (query, readOriginal) => {
    if (hunter === null || threatSample !== undefined) return readOriginal();
    const active = hunter.reservations().filter(r => r.untilMs > clockMs);
    if (active.some(r => r.owner === query.npcId)) return readOriginal();
    const sample: ThreatSample = { query, inQuery: false, missed: false };
    threatSample = sample;
    try {
      if (readOriginal()) return true;
    } finally {
      threatSample = undefined;
    }
    if (!sample.missed || !Array.isArray(sample.mobs) || !Array.isArray(sample.players)) return false;
    const players = sample.players;
    const taken = new Set(active.map(r => r.mobKey));
    // 原始 null 没走内核的点校验；只现取同世界的真实边长，不重新问玩家或怪。
    const lim = world.mapSize();
    if (!Number.isSafeInteger(lim) || lim <= 0) return false;
    const finiteNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
    const inWorldPoint = (p: { x: number; y: number }): boolean =>
      finiteNumber(p?.x) && finiteNumber(p?.y) && p.x >= 0 && p.y >= 0 && p.x < lim && p.y < lim;
    if (!inWorldPoint(query) || !finiteNumber(query.npcLevel) || !finiteNumber(query.levelGap) ||
        !finiteNumber(query.maxDist) || query.maxDist <= 0 || query.levelGap <= 0 ||
        !players.every(inWorldPoint)) return false;
    let found = false;
    for (const m of sample.mobs) {
      // 坐标全按原数字口径核；坏采样不能靠算术强转参与证明，也不能当作没见过。
      if (!inWorldPoint(m) || typeof m.mobId !== 'string' || m.mobId.length === 0 ||
          typeof m.behavior !== 'string' || !finiteNumber(m.level) || !finiteNumber(m.exp)) return false;
      if (taken.has(m.mobId) || !isResidentPrey(m.behavior, m.exp) ||
          !(Math.hypot(m.x - query.x, m.y - query.y) <= query.maxDist)) continue;
      // 不重演挑最近的规则：只有原本能选的候选全都够强且被玩家挡，才能补肯定。
      if (!(m.level - query.npcLevel >= query.levelGap) ||
          !players.some(p => Math.hypot(p.x - m.x, p.y - m.y) < HUNT_PLAYER_KEEPOUT)) return false;
      found = true;
    }
    return found;
  };

  /**
   * 无法核实普通成年采集 probe 的当前活体时,仍按问话点 `(x, y)` 反查。两位居民同点时,
   * 旧反查只认名册靠前的那位;远景、儿童与未接原生本人钩子的旧狩猎入口保留这一策略。
   * 不能缓存位置:内核一拍之内居民是逐个走的,缓存会在拍中失效。
   * (`sim` 在下面才创建:这里只在端口被调用时才读它,而端口只会在 `sim.tick` 里被调用。)
   */
  const askerIn = (viewsOf: () => readonly NpcAgentView[]) => (x: number, y: number): string | null => {
    for (const v of viewsOf()) if (v.x === x && v.y === y) return v.npcId;
    return null;
  };

  /**
   * 一个内核实例的世界口。两个实例(原居民 / 孩子)共用同一份读口、同一对扫描器 ⇒ 采集 / 狩猎的预订表也共用,
   * 大人与孩子不会挑中同一格、同一只;只有「谁在问」的反查各读各自实例的视图(孩子与大人的 id 互不相交)。
   */
  /** Only the real original file, not the structural / older pursuit port. */
  function originalIncumbentHuntCurrent(): boolean {
    try {
      return originalIncumbentHuntSource && craftConn !== undefined && craftOwner?.() === true &&
        hasOriginalNodeSqliteAdapter(craftConn) && originalOrdinaryManagedSqlScope(craftConn) === null &&
        craftConn.isTransactionActive?.() === false && readOriginalNodeSqliteNativeTransactionActive(craftConn) === false;
    } catch { return false; }
  }
  /** One original read with an already resolved owner. Keeps the original threat sample. */
  function nearestHuntFor(owner: string, x: number, y: number, maxDist: number, exclude?: readonly string[],
    observeOwnHold?: true, selection?: OriginalIncumbentHuntSelection) {
    if (hunter === null) return null;
    const sample = threatSample;
    const query = sample?.query;
    const witness = sample !== undefined && query !== undefined && query.npcId === owner && query.x === x && query.y === y &&
      query.maxDist === maxDist && exclude === undefined ? sample : undefined;
    if (witness !== undefined) witness.inQuery = true;
    try {
      const found = observeOwnHold === true
        ? selection === undefined
          ? hunter.nearest(owner, x, y, maxDist, exclude, clockMs, true)
          : hunter.nearest(owner, x, y, maxDist, exclude, clockMs, true, selection)
        : selection === undefined
          ? hunter.nearest(owner, x, y, maxDist, exclude, clockMs)
          : hunter.nearest(owner, x, y, maxDist, exclude, clockMs, undefined, selection);
      if (witness !== undefined) witness.missed = found === null;
      return found;
    } finally {
      if (witness !== undefined) witness.inQuery = false;
    }
  }

  const portOf = (
    askerOf: (x: number, y: number) => string | null,
    gatherBodyOf?: (npcId: string) => NpcActiveBody | null,
    gatherSeatOf?: (npcId: string) => string | null,
    protectOriginalNearPlaced = false,
  ): NpcWorldPort => ({
    mapSize: () => world.mapSize(),
    townCenter: () => world.townCenter(),
    townRadius: () => world.townRadius(),
    players: () => world.players(),
    blocked: (x, y) => world.blocked(x, y),
    nearestResource: (x, y, maxDist, exclude, probe) => {
      if (scanner === null) return null;
      /* 原近景决策的内部 ID 和本内核当前活体的脚同证,同点也不改订到另一人。 */
      const body = probe === undefined ? null : gatherBodyOf?.(probe.npcId) ?? null;
      const ownBody = body !== null && body.npcId === probe?.npcId && body.stage === 'ADULT' &&
        body.x === x && body.y === y ? body : null;
      // A native near probe never substitutes another body or an unreadable incumbent.
      const originalSeat = probe !== undefined && gatherSeatOf !== undefined
        ? ownBody === null ? null : gatherSeatOf(probe.npcId) : undefined;
      if (originalSeat === null) return null;
      const owner = ownBody?.npcId ?? askerOf(x, y);
      if (owner === null) return null;
      const previous = probe?.npcId === owner ? probe.previousResourceId : undefined;
      const found = protectOriginalNearPlaced && ownBody!==null && originalSeat!==undefined
        ? scanner.nearest(owner,x,y,maxDist,exclude??[],clockMs,previous,originalSeat,true)
        : scanner.nearest(owner, x, y, maxDist, exclude ?? [], clockMs, previous, originalSeat);
      if (found === null || probe?.npcId !== owner) return found;
      const { resourceId, x: targetX, y: targetY, lostHeld } = found;
      /* 只认可扫描器同次实判的本人旧格，不从另一格、过期或缩半径推断。 */
      return {
        resourceId, x: targetX, y: targetY, reservedFor: owner,
        ...(originalSeat === undefined ? {} : { originalSeat }),
        ...(previous !== undefined && lostHeld?.resourceId === previous ? { replacedResourceId: previous } : {}),
      };
    },
    harvest: (resourceId) => (scanner === null ? null : scanner.harvest(resourceId)),
    ...(gatherSeatOf === undefined ? {} : {
      harvestOwnReservation(npcId: string, x: number, y: number, resourceId: string, originalSeat?: string): HarvestSettlement {
        const body = gatherBodyOf?.(npcId);
        if (gatherSeatOf === undefined || scanner === null || !body || body.stage !== 'ADULT' ||
            body.npcId !== npcId || body.x !== x || body.y !== y)
          return { kind: 'no-current-reservation' };
        const current = gatherSeatOf(npcId);
        if (current === null || current !== originalSeat) return { kind: 'no-current-reservation' };
        // No native person record is a checked original legacy case, not an unreadable guarded ticket.
        if(protectOriginalNearPlaced)return current===VERIFIED_LEGACY_GATHER_SEAT
          ? {kind:'attempted',item:scanner.harvest(resourceId,true)}
          : scanner.harvestCurrent(npcId,resourceId,clockMs,current,true);
        return current === VERIFIED_LEGACY_GATHER_SEAT ? { kind: 'attempted', item: scanner.harvest(resourceId) } :
          scanner.harvestCurrent(npcId, resourceId, clockMs, current);
      },
    }),
    nearestMob: (x, y, maxDist, exclude) => {
      if (hunter === null) return null;
      const owner = askerOf(x, y);
      return owner === null ? null : nearestHuntFor(owner, x, y, maxDist, exclude);
    },
    ...(gatherBodyOf === undefined || gatherSeatOf === undefined ? {} : {
      nearestMobForActiveBody(npcId: string, x: number, y: number, maxDist: number, exclude?: readonly string[]) {
        if (hunter === null || craftOwner?.() !== true) return null;
        const body = gatherBodyOf?.(npcId) ?? null;
        if (body === null || body.npcId !== npcId || body.stage !== 'ADULT' || body.x !== x || body.y !== y) return null;
        // Only the old named target decision uses a pursuit witness; threat and contact stay as before.
        let incumbent: string | null = null;
        if (exclude !== undefined) {
          try { incumbent = gatherSeatOf?.(npcId) ?? null; }
          catch { /* Optional provenance never changes the existing scan. */ }
        }
        const track = incumbent !== null && incumbent !== VERIFIED_LEGACY_GATHER_SEAT ? incumbent : null;
        const nativeNamed = originalIncumbentHuntSource && exclude !== undefined;
        // A genuinely native named query must not turn an uncertain person or
        // lost native phase into a legacy hold (including after a handover).
        if (nativeNamed && (incumbent === null || !originalIncumbentHuntCurrent())) return null;
        const selection: OriginalIncumbentHuntSelection | undefined = !nativeNamed ? undefined :
          track === null ? { kind: 'legacy' } : { kind: 'incumbent', incumbent: track };
        const found = nearestHuntFor(npcId, x, y, maxDist, exclude, track === null ? undefined : true, selection);
        if (nativeNamed) {
          const again = gatherBodyOf?.(npcId) ?? null;
          if (!originalIncumbentHuntCurrent() || again === null || again.npcId !== npcId ||
              again.stage !== 'ADULT' || again.x !== x || again.y !== y || gatherSeatOf?.(npcId) !== incumbent ||
              !originalIncumbentHuntCurrent()) return null;
          if (track === null) return found; // A confirmed legacy person, not an unknown fallback.
          const hold = found?.originalHold;
          if (found === null || hold === undefined || hold.incumbent !== track) return null;
          return { ...found, nativePursuit: { ...hold, incumbent: track, ownerBound: true } };
        }
        // The old optional movement witness is not a native owner-bound ticket.
        return found !== null && track !== null && found.originalHold !== undefined && craftOwner?.() === true
          ? { ...found, nativePursuit: { incumbent: track, untilMs: found.originalHold.untilMs,
              retained: found.originalHold.retained, lease: found.originalHold.lease } } : found;
      },
      currentOriginalHuntTarget(npcId: string, x: number, y: number, maxDist: number, mobKey: string,
        ticket: OriginalIncumbentHuntHold): OriginalIncumbentHuntContact {
        const refuse = { kind: 'no-current-reservation' } as const;
        if (hunter === null) return refuse;
        const now = clockMs;
        const current = () => {
          const body = gatherBodyOf?.(npcId) ?? null;
          return clockMs === now && originalIncumbentHuntCurrent() && body !== null &&
            body.npcId === npcId && body.stage === 'ADULT' && body.x === x && body.y === y &&
            ticket.incumbent !== VERIFIED_LEGACY_GATHER_SEAT && gatherSeatOf?.(npcId) === ticket.incumbent &&
            originalIncumbentHuntCurrent();
        };
        try {
          if (!current()) return refuse;
          const observed = hunter.currentOwnedTarget(npcId,mobKey,x,y,maxDist,now,ticket);
          return current() ? observed : refuse;
        } catch { return refuse; }
      },
    }),
    hunt: (mobKey, npcLevel, hpRatio) =>
      (hunter === null ? { won: false, drops: [], xp: 0, hpLossRatio: 0 } : hunter.hunt(mobKey, npcLevel, hpRatio)),
    recipes: () => (world.recipes === undefined ? NO_RECIPES : world.recipes()),
    foodValue: (itemId) => (world.foodValue === undefined ? 0 : world.foodValue(itemId)),
  });
  /* 类型标注不能省:两个实例的「谁在问」反查都引用自己(惰性,只在 tick 里被调用),没有标注 TS 推不出类型。 */
  const ordinaryFile = isBoundOrdinaryFileNpcRoom(base, roomId);
  const componentPort = ordinaryFile ? hotCraftStore.get(base) : undefined;
  const componentConn = componentPort !== undefined && componentPort.roomId === roomId && hasOriginalNodeSqliteAdapter(componentPort.conn)
    ? componentPort.conn : undefined;
  // Only the existing original default play file. Once attached, this
  // #802 final bite does not fall back to an old debit if native proof fails.
  const originalAdultFinalBiteSource = roomId === 'play' && componentConn !== undefined &&
    originalOrdinaryManagedSqlScope(componentConn) === null;
  const ordinaryComponents = componentConn === undefined ? undefined : {
    roomId, stampOf: captureOriginalOrdinaryComponentStamp,
  };
  const hasOriginalFileSeat = ordinaryFile && hotCraftStore.get(base)?.roomId === roomId;
  const guards = ordinaryFile && nightClock !== undefined ? defs.filter(d => d.id === 'npc_ruins_guard') : [];
  const guard = guards.length === 1 ? guards[0] : undefined;
  const ordinaryOpts = ordinaryFile ? {
    ordinaryCraftHomeRoom: roomId,
    ...(ordinaryComponents === undefined ? {} : { ordinaryComponents }),
    ordinarySeatXp: {
      roomId,
      lifeOf: (row: NpcRow) => row.roomId === roomId && row.stage === 'ADULT' && roster.has(row.npcId)
        ? readLifeState(row.state) : undefined,
    },
    ...(originalAdultFinalBiteSource?{
      ordinaryMarkedJam:{
        roomId,
        seatOf(npcId:string){
          const seat=readOrdinaryGatherSeat(npcId);
          return seat===VERIFIED_LEGACY_GATHER_SEAT?undefined:seat;
        },
        commit:commitOriginalMarkedJam,
      },
    }:{}),
    ...(hasOriginalFileSeat ? {
      ordinaryOriginalMeal: {
        roomId,
        seatOf(npcId: string) {
          const seat = readOrdinaryGatherSeat(npcId);
          return seat === VERIFIED_LEGACY_GATHER_SEAT ? null : seat;
        },
        countsOf: (npcId: string) => readHotCraftCounts?.(npcId) ?? null,
        ...(originalAdultFinalBiteSource ? {
          eatSeatOf(npcId:string){
            const seat=readOrdinaryGatherSeat(npcId);
            return seat===VERIFIED_LEGACY_GATHER_SEAT?undefined:seat;
          },
          commitEatBite:commitAdultEatBite,
          commitFinalBite:commitAdultFinalBite,
        } : {}),
      },
    } : {}),
    ...(hunter === null ? {} : { ordinaryGuardedThreat: readGuardedThreat }),
    ...(guard !== undefined && nightClock !== undefined && Number.isSafeInteger(guard.home.x) && Number.isSafeInteger(guard.home.y) ? {
      nightWatch: { npcId: guard.id, x: guard.home.x + WIRE_OFFSET, y: guard.home.y + WIRE_OFFSET, isNight: nightClock },
    } : {}),
  } : undefined;
  const sim: NpcSim = createNpcSim(store, portOf(
    // A held older brain stays visually present, not the coordinate
    // authority for another live resident's original unbound question.
    askerIn(() => sim.agentViews(true)),
    ordinaryFile ? (id) => sim.activeBodyOf(id) : undefined,
    hasOriginalFileSeat ? readOrdinaryGatherSeat : undefined,
    // Only the true original self-open ordinary file adult core qualifies.
    roomId==='play'&&hasOriginalFileSeat&&componentConn!==undefined&&originalOrdinaryManagedSqlScope(componentConn)===null,
  ), ordinaryOpts ?? (persistent && residentPath ? { residentPath } : undefined));
  sim.load(roomId, 0);
  const nativeDialogue = ordinaryFile ? breed?.onDialogueRoster : undefined;
  const craftPort = ordinaryFile ? hotCraftStore.get(base) : undefined;
  let craftOwner: (() => boolean) | undefined;
  let nativeJamWriteHeld = false;
  let nativeChildMealHeld = false;
  let nativeAdultFinalBiteHeld = false;
  let nativeMarkedJamRootHeld=false;
  const craftConn = craftPort !== undefined && craftPort.roomId === roomId ? craftPort.conn : undefined;
  // The real original connection's selection is sticky. A later lost native
  // phase/identity cannot silently move its named decisions to the legacy port.
  const originalIncumbentHuntSource = roomId === 'play' && craftConn !== undefined &&
    hasOriginalNodeSqliteAdapter(craftConn) && originalOrdinaryManagedSqlScope(craftConn) === null;
  // Only the existing self-open ordinary source plus its installed native
  // WorldSim attachment, never an injected, design, sword or child view.
  if(craftConn!==undefined)carryOriginalLivingBountyRead(base,store,craftConn,roomId,()=>craftOwner?.()===true);
  const canReadHotCraft = craftConn === undefined ? undefined : () => {
    if (craftConn === undefined || craftOwner?.() !== true) return false;
    return isLazyLivingWorldStoreOf(base, craftConn) &&
      originalHotCraftTablesReadIdle(craftConn) && craftOwner?.() === true;
  };
  // Used only by the original adult core, after its native attachment is bound.
  // The legacy sentinel is explicit: an omitted seat belongs to the FAR/old ports.
  function readOrdinaryGatherSeat(npcId: string): string | null {
    try {
      const ready = canReadHotCraft;
      if (!roster.has(npcId) || ready === undefined || !ready()) return null;
      const row = base.getNpc(npcId);
      if (row === null || row.npcId !== npcId || row.roomId !== roomId || row.stage !== 'ADULT' ||
          !originalStateRecord(row.state) || base.getGenealogy(npcId) !== null) return null;
      const state = row.state, breed = state.breed;
      if (Object.hasOwn(state, 'breed') && (!originalStateRecord(breed) || Object.hasOwn(breed, 'bornAtMs') ||
          Object.hasOwn(breed, 'nativeBirthV1'))) return null;
      if (!Object.hasOwn(state, 'life')) return ready() ? VERIFIED_LEGACY_GATHER_SEAT : null;
      const raw = state.life, life = readLifeState(state);
      if (life === undefined || !originalStateRecord(raw) ||
          !Number.isSafeInteger(life.generation) || !Number.isSafeInteger(life.bornAtMs) || !Number.isSafeInteger(life.spanMs))
        return null;
      if (!Object.hasOwn(raw, 'nativePersonV1')) return ready() ? VERIFIED_LEGACY_GATHER_SEAT : null;
      const person = forwardSeatPerson(base, row);
      return person !== undefined && person.roomId === roomId && person.seatId === npcId && ready()
        ? JSON.stringify([person.personId, life.generation, life.bornAtMs, life.spanMs]) : null;
    } catch {
      return null;
    }
  }
  function rawHotCraftCounts(npcId: string) {
    if (craftConn === undefined) return null;
    const raw = craftConn.all(`SELECT npc_id,item_id,count,typeof(item_id) AS item_type,typeof(count) AS count_type
      FROM main.npc_inventory WHERE npc_id=? ORDER BY item_id`, [npcId]);
    const counts = new Map<number, number>();
    for (const row of raw) {
      const { item_id: id, count } = row;
      if (row.npc_id !== npcId || row.item_type !== 'integer' || row.count_type !== 'integer' ||
          typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || counts.has(id) ||
          typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) return null;
      counts.set(id, count);
    }
    return counts;
  }
  const readHotCraftCounts = craftConn === undefined ? undefined : (npcId: string) => {
    if (canReadHotCraft?.() !== true) return null;
    const counts = rawHotCraftCounts(npcId);
    return canReadHotCraft?.() === true ? counts : null;
  };

  /** Commit only the native resident's own original berry jam, not any
   * player's recipe, another workshop or an ambient savepoint. */
  function commitHotAdultJam(npcId: string, bornAtMs: number, expected: ReadonlyMap<number, number>,
      sameBody: () => boolean): Readonly<{ berries: number; jam: number }> | null {
    if (nativeJamWriteHeld || craftConn === undefined || !canFenceOriginalOrdinaryNpcJamConnection(craftConn) ||
        canReadHotCraft?.() !== true) return null;
    const raw = craftConn;
    const recordIdle = (): boolean => {
      try {
        if (isLazyLivingWorldStoreOf(base, raw) && raw.nativeTransactionStatusSupported === true &&
            raw.isTransactionActive?.() === false) return true;
      } catch { /* An unknown native transaction must not keep the same writer running. */ }
      // NPC, bounty and room callers share this raw adapter. Mark that exact
      // root before the ordinary tick can catch the original exception.
      fenceOriginalOrdinaryNpcJamConnection(raw);
      nativeJamWriteHeld = true;
      return false;
    };
    const canWrite = (active: boolean) =>
      sameBody() && craftOwner?.() === true && kidRoster.has(npcId) && !roster.has(npcId) &&
      confirmsOriginalOrdinaryBornHotWork(base, raw, roomId, npcId, bornAtMs, active) &&
      sameBody() && craftOwner?.() === true && kidRoster.has(npcId) && !roster.has(npcId);
    const after = new Map(expected);
    const berries = after.get(121) ?? 0, jam = after.get(164);
    if (!Number.isSafeInteger(berries) || berries < 0 || !Number.isSafeInteger(berries + 3) ||
        typeof jam !== 'number' || !Number.isSafeInteger(jam) || jam < 1) return null;
    const before = new Map(after);
    before.set(121, berries + 3);
    if (jam === 1) before.delete(164);
    else before.set(164, jam - 1);
    function sameBag(want: ReadonlyMap<number, number>) {
      const actual = rawHotCraftCounts(npcId);
      if (actual === null || actual.size !== want.size || [...want].some(([id, n]) => actual.get(id) !== n)) return false;
      const original = base.npcItems(npcId);
      return original.length === want.size && new Set(original.map(r => r.itemId)).size === want.size &&
        original.every(row => want.get(row.itemId) === row.count);
    }
    const where = "npc_id=? AND room_id=? AND stage='ADULT'";
    const progress = () => raw.get('SELECT level,xp,classes_json FROM main.npcs WHERE ' + where, [npcId, roomId]);
    const sameProgress = (row: ReturnType<typeof progress>, level: number, xp: number, classesJson: string) =>
      row?.level === level && row?.xp === xp && row?.classes_json === classesJson;
    if (!canWrite(false) || !sameBag(before) || !canWrite(false)) return null;
    try {
      const settled = base.atomic(() => {
        if (!canWrite(true) || !sameBag(before) || !canWrite(true)) throw Error('Unknown original native jam before write');
        const row = progress();
        if (row === undefined || typeof row.level !== 'number' || !Number.isSafeInteger(row.level) || row.level < 1 ||
            typeof row.xp !== 'number' || !Number.isSafeInteger(row.xp) || row.xp < 0 || typeof row.classes_json !== 'string')
          throw Error('Unknown original native jam XP');
        const classes = JSON.parse(row.classes_json) as unknown;
        if (!originalStateRecord(classes) || Object.entries(classes).some(([id, n]) =>
            !NPC_CLASS_IDS.includes(id as NpcClassId) || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0))
          throw Error('Unknown original native jam class XP');
        const { level, xp } = applyNpcXp(row.level, row.xp, NPC_CRAFT_XP);
        const classesJson = JSON.stringify(accrueClassXp(classes as Partial<Record<NpcClassId, number>>, 'BLACKSMITH', NPC_CRAFT_XP));
        if (base.adjustNpcItem(npcId, 121, -3) !== berries || base.adjustNpcItem(npcId, 164, 1) !== jam ||
            raw.run('UPDATE main.npcs SET level=?,xp=?,classes_json=? WHERE ' + where +
              ' AND level=? AND xp=? AND classes_json=?',
              [level, xp, classesJson, npcId, roomId, row.level, row.xp, row.classes_json]).changes !== 1 ||
            !canWrite(true) || !sameBag(after) || !sameProgress(progress(), level, xp, classesJson) || !canWrite(true))
          throw Error('Unconfirmed original native jam commit');
        return { level, xp, classesJson };
      });
      // Positive original idle is mandatory before anything in the NPC frame may continue.
      if (!recordIdle()) throw Error('Original native jam transaction outcome is unknown');
      if (!canWrite(false) || !sameBag(after) ||
          !sameProgress(progress(), settled.level, settled.xp, settled.classesJson) || !canWrite(false))
        throw Error('Unconfirmed native jam commit readback');
      return Object.freeze({ berries, jam });
    } catch (error) {
      // The original atomic already tried rollback. Do not retry or repair it here.
      // A proved-idle rejection keeps the original ordinary error and retry behavior.
      recordIdle();
      throw error;
    }
  }

  /** One original named current incumbent jam. This is not the hot-born
   * #874 observer, any new recipe, or a generic private workshop. */
  function commitOriginalMarkedJam(row:NpcRow,seat:string,finishedAtMs:number,recipe:NpcRecipe,
      sameBody:()=>boolean):boolean|'unconfirmed' {
    if(!originalAdultFinalBiteSource||nativeMarkedJamRootHeld||nativeJamWriteHeld||nativeChildMealHeld||
        nativeAdultFinalBiteHeld||craftConn===undefined||craftConn!==componentConn||
        !canFenceOriginalOrdinaryNpcJamConnection(craftConn))return false;
    const raw=craftConn,npcId=row.npcId;
    const nativeIdle=()=>{
      try{return hasOriginalNodeSqliteAdapter(raw)&&raw.isTransactionActive?.()===false&&
        readOriginalNodeSqliteNativeTransactionActive(raw)===false;}catch{return false;}
    };
    const rawUnknown=(e:unknown):never=>{
      nativeMarkedJamRootHeld=true;fenceOriginalOrdinaryNpcJamConnection(raw);
      throw e instanceof Error?e:Error('Original native marked jam phase unknown');
    };
    if(!nativeIdle())return rawUnknown(Error('Original native marked jam root not idle'));
    const initial=sim.activeBodyOf(npcId);
    const currentBody=()=>{
      const now=sim.activeBodyOf(npcId);
      return !nativeMarkedJamRootHeld&&!nativeJamWriteHeld&&!nativeChildMealHeld&&!nativeAdultFinalBiteHeld&&
        sameBody()&&craftOwner?.()===true&&hotCraftStore.get(base)===componentPort&&craftPort===componentPort&&
        clockMs===finishedAtMs&&roster.has(npcId)&&!kidRoster.has(npcId)&&!!initial&&!!now&&
        now.npcId===npcId&&initial.stage==='ADULT'&&now.stage==='ADULT'&&initial.x===now.x&&initial.y===now.y;
    };
    // Reuse the exact same genuine named person/MAIN table reader; its old
    // #802 name does not grant food, work or material authority.
    const canWrite=(active:boolean)=>currentBody()&&isLazyLivingWorldStoreOf(base,raw)&&
      originalOrdinaryManagedSqlScope(raw)===null&&
      (active||canReadHotCraft?.()===true&&readOrdinaryGatherSeat(npcId)===seat)&&
      confirmsOriginalOrdinaryAdultFinalBite(base,raw,roomId,npcId,seat,active)&&currentBody();
    const readRow=()=>raw.get("SELECT * FROM main.npcs WHERE npc_id=? AND room_id=? AND stage='ADULT'",[npcId,roomId]);
    type Raw=NonNullable<ReturnType<typeof readRow>>;
    const equal=(a:Raw|undefined,b:Raw)=>a!==undefined&&Object.keys(a).length===Object.keys(b).length&&
      Object.keys(b).every(k=>Object.hasOwn(a,k)&&Object.is(a[k],b[k]));
    const readBag=()=>{
      const entries=raw.all("SELECT npc_id,item_id,count,meta_json,typeof(item_id) AS item_type,typeof(count) AS count_type FROM main.npc_inventory WHERE npc_id=? ORDER BY item_id",[npcId]);
      const seen=new Set<number>();
      for(const r of entries){
        if(r.npc_id!==npcId||r.item_type!=='integer'||r.count_type!=='integer'||typeof r.item_id!=='number'||
            !Number.isSafeInteger(r.item_id)||r.item_id<=0||seen.has(r.item_id)||typeof r.count!=='number'||
            !Number.isSafeInteger(r.count)||r.count<=0||typeof r.meta_json!=='string')return null;
        seen.add(r.item_id);
      }
      const original=base.npcItems(npcId);
      return original.length===entries.length&&original.every((r,i)=>r.itemId===entries[i]?.item_id&&r.count===entries[i]?.count)?entries:null;
    };
    // Re-read the old resident catalog and its existing lexical first
    // affordable recipe against this very own bag before debit.
    const originalRecipe=(bag:readonly Raw[])=>{
      const catalog=world.recipes?.();
      if(catalog!==RESIDENT_RECIPES||recipe.recipeId!=='craft_164'||recipe.inputs.length!==1||
          recipe.inputs[0]?.itemId!==121||recipe.inputs[0]?.count!==3||recipe.outputs.length!==1||
          recipe.outputs[0]?.itemId!==164||recipe.outputs[0]?.count!==1||
          (recipe.classId??'BLACKSMITH')!=='BLACKSMITH')return false;
      const stock=new Map(bag.map(r=>[Number(r.item_id),Number(r.count)]));
      let best:NpcRecipe|undefined;
      for(const candidate of catalog){
        if(typeof candidate.recipeId!=='string'||!candidate.recipeId||!candidate.inputs.length||!candidate.outputs.length||
            [...candidate.inputs,...candidate.outputs].some(r=>!Number.isSafeInteger(r.itemId)||r.itemId<=0||
              !Number.isSafeInteger(r.count)||r.count<=0))return false;
        const needs=new Map<number,number>();
        for(const r of candidate.inputs)needs.set(r.itemId,(needs.get(r.itemId)??0)+r.count);
        if([...needs].some(([id,n])=>!Number.isSafeInteger(n)||(stock.get(id)??0)<n))continue;
        if(best===undefined||candidate.recipeId<best.recipeId)best=candidate;
      }
      return best===recipe;
    };
    let matches=(_active:boolean,_after:boolean):boolean=>false;
    let nextLevel=0,nextXp=0,classesJson='',oldLevel=0,oldXp=0,oldClassesJson='',berries=0,jam=0;
    try{
      if(!initial||!Number.isSafeInteger(finishedAtMs)||finishedAtMs<0||row.roomId!==roomId||row.stage!=='ADULT'||
          !canWrite(false)||seat===VERIFIED_LEGACY_GATHER_SEAT)return false;
      const dataVersion=raw.get('PRAGMA main.data_version',[])?.data_version,
        schemaVersion=raw.get('PRAGMA main.schema_version',[])?.schema_version,
        initialChanges=raw.get('SELECT total_changes() AS n',[])?.n;
      if(typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion)||typeof schemaVersion!=='number'||
          !Number.isSafeInteger(schemaVersion)||typeof initialChanges!=='number'||!Number.isSafeInteger(initialChanges)||
          initialChanges<0||!Number.isSafeInteger(initialChanges+3))return false;
      const before=readRow(),beforeBag=readBag(),actual=base.getNpc(npcId);
      if(!before||!beforeBag||!actual||encodeOriginalLivingWorldNpcState({row:actual})!==encodeOriginalLivingWorldNpcState({row})||
          before.state_json!==encodeOriginalLivingWorldNpcState(row.state)||before.level!==row.level||before.xp!==row.xp||
          typeof before.classes_json!=='string'||!originalRecipe(beforeBag))return false;
      const oldClasses:unknown=JSON.parse(before.classes_json);
      if(!originalStateRecord(oldClasses)||Object.entries(oldClasses).some(([id,n])=>
          !NPC_CLASS_IDS.includes(id as NpcClassId)||typeof n!=='number'||!Number.isSafeInteger(n)||n<0)||
          Object.keys(row.classes).length!==Object.keys(oldClasses).length||
          Object.entries(row.classes).some(([id,n])=>!Object.hasOwn(oldClasses,id)||oldClasses[id]!==n))return false;
      oldLevel=row.level;oldXp=row.xp;oldClassesJson=before.classes_json;
      const xp=applyNpcXp(oldLevel,oldXp,NPC_CRAFT_XP);
      nextLevel=xp.level;nextXp=xp.xp;
      classesJson=JSON.stringify(accrueClassXp(row.classes,'BLACKSMITH',NPC_CRAFT_XP));
      const input=beforeBag.find(r=>r.item_id===121),output=beforeBag.find(r=>r.item_id===164);
      if(!input||typeof input.count!=='number'||input.count<3)return false;
      berries=input.count-3;jam=Number(output?.count??0)+1;
      if(!Number.isSafeInteger(jam)||jam<1)return false;
      const afterBag=beforeBag.flatMap(r=>r.item_id===121?(berries===0?[]:[{...r,count:berries}]):
        r.item_id===164?[{...r,count:jam}]:[r]);
      if(output===undefined)afterBag.push({npc_id:npcId,item_id:164,count:jam,meta_json:'{}',item_type:'integer',count_type:'integer'});
      afterBag.sort((a,b)=>Number(a.item_id)-Number(b.item_id));
      const afterRow={...before,level:nextLevel,xp:nextXp,classes_json:classesJson};
      matches=(active,after)=>{
        if(!canWrite(active)||raw.get('PRAGMA main.data_version',[])?.data_version!==dataVersion||
            raw.get('PRAGMA main.schema_version',[])?.schema_version!==schemaVersion)return false;
        const items=readBag(),want=after?afterBag:beforeBag;
        return equal(readRow(),after?afterRow:before)&&items!==null&&items.length===want.length&&
          items.every((r,i)=>equal(r,want[i]!))&&(after?raw.get('SELECT total_changes() AS n',[])?.n===initialChanges+3:
            originalRecipe(items)&&(!active||raw.get('SELECT total_changes() AS n',[])?.n===initialChanges))&&
          canWrite(active)&&raw.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
          raw.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&
          (!after||raw.get('SELECT total_changes() AS n',[])?.n===initialChanges+3);
      };
      if(!matches(false,false)||raw.get('SELECT total_changes() AS n',[])?.n!==initialChanges)return false;
    }catch(e){if(!nativeIdle())return rawUnknown(e);return false;}
    finally{if(!nativeMarkedJamRootHeld&&!nativeIdle())rawUnknown(Error('Original marked jam preflight phase lost'));}
    try{
      base.atomic(()=>{
        if(!matches(true,false))throw Error('Original native marked jam preimage changed');
        if(base.adjustNpcItem(npcId,121,-3)!==berries||!canWrite(true)||
            base.adjustNpcItem(npcId,164,1)!==jam||!canWrite(true))throw Error('Original marked jam materials unconfirmed');
        if(raw.run("UPDATE main.npcs SET level=?,xp=?,classes_json=? WHERE npc_id=? AND room_id=? AND stage='ADULT' AND level=? AND xp=? AND classes_json=?",
            [nextLevel,nextXp,classesJson,npcId,roomId,oldLevel,oldXp,oldClassesJson]).changes!==1||
            !matches(true,true))throw Error('Original marked jam progress unconfirmed');
      });
      if(!matches(false,true))throw Error('Original marked jam committed image unconfirmed');
      return true;
    }catch(e){
      try{if(nativeIdle()&&matches(false,false))return false;}catch{/* Unknown own image. */}
      return nativeIdle()?'unconfirmed':rawUnknown(e);
    }
  }

  /** Only the already selected, one-time #802 supplemental original bite.
   * The actual resident's original highest-value food order and original state codec commit
   * the old one-item decrement and existing warm brain in one native root. */
  // The concrete native EAT action shares the exact old one-item/full
  // incumbent brain transaction; it has its own behavior precondition.
  function commitAdultEatBite(npcId:string,seat:string,dueAtMs:number,expected:ReadonlyMap<number,number>,
      meal:Readonly<{itemId:number;count:number;value:number}>,
      brain:Readonly<NpcBrainState>,sameBody:()=>boolean):boolean|'unconfirmed'{
    return commitAdultFinalBite(npcId,seat,dueAtMs,expected,meal,brain,sameBody,'EAT');
  }
  function commitAdultFinalBite(npcId: string, seat: string, dueAtMs: number, expected: ReadonlyMap<number, number>,
      meal: Readonly<{ itemId: number; count: number; value: number }>,
      brain: Readonly<NpcBrainState>, sameBody: () => boolean, expectedBehavior:'PATROL'|'EAT'='PATROL'): boolean | 'unconfirmed' {
    if (!originalAdultFinalBiteSource || nativeAdultFinalBiteHeld || nativeChildMealHeld || nativeJamWriteHeld ||
        craftConn === undefined || craftConn !== componentConn || !canFenceOriginalOrdinaryNpcJamConnection(craftConn)) return false;
    const raw = craftConn;
    const nativeIdle = () => {
      try {
        // Phase alone here; lost source authority with a proved idle raw
        // cannot become a whole-connection fence.
        return hasOriginalNodeSqliteAdapter(raw) && raw.isTransactionActive?.() === false &&
          readOriginalNodeSqliteNativeTransactionActive(raw) === false;
      } catch { return false; }
    };
    function retainUnknown(error: unknown): never {
      nativeAdultFinalBiteHeld = true;
      if (!nativeIdle()) fenceOriginalOrdinaryNpcJamConnection(raw);
      throw error instanceof Error ? error : Error('Original native adult final bite unconfirmed');
    }
    if (!nativeIdle()) return retainUnknown(Error('Original native adult final bite root is not idle'));
    const initialBody = sim.activeBodyOf(npcId);
    const bodyCurrent = () => {
      const current = sim.activeBodyOf(npcId);
      return !nativeAdultFinalBiteHeld && !nativeChildMealHeld && !nativeJamWriteHeld && sameBody() &&
        craftOwner?.() === true && hotCraftStore.get(base) === componentPort && craftPort === componentPort &&
        clockMs === dueAtMs && roster.has(npcId) && !kidRoster.has(npcId) &&
        !!initialBody && !!current && current.npcId === npcId && initialBody.stage === 'ADULT' &&
        current.stage === 'ADULT' && current.x === initialBody.x && current.y === initialBody.y &&
        Math.round(current.x * 100) / 100 === brain.x && Math.round(current.y * 100) / 100 === brain.y;
    };
    const canWrite = (active: boolean) => bodyCurrent() && isLazyLivingWorldStoreOf(base,raw) &&
      originalOrdinaryManagedSqlScope(raw) === null &&
      (active || canReadHotCraft?.() === true && readOrdinaryGatherSeat(npcId) === seat) &&
      confirmsOriginalOrdinaryAdultFinalBite(base,raw,roomId,npcId,seat,active) && bodyCurrent();
    const readRow = () => raw.get("SELECT * FROM main.npcs WHERE npc_id=? AND room_id=? AND stage='ADULT'",[npcId,roomId]);
    type RawRow = NonNullable<ReturnType<typeof readRow>>;
    const sameRow = (a: ReturnType<typeof readRow>, b: RawRow) => a !== undefined &&
      Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(k => Object.hasOwn(a,k) && Object.is(a[k],b[k]));
    const readBag = () => {
      const rows = raw.all(`SELECT npc_id,item_id,count,meta_json,typeof(item_id) AS item_type,typeof(count) AS count_type
        FROM main.npc_inventory WHERE npc_id=? ORDER BY item_id`,[npcId]);
      const unique = new Set<number>();
      for (const r of rows) {
        if (r.npc_id !== npcId || r.item_type !== 'integer' || r.count_type !== 'integer' ||
            typeof r.item_id !== 'number' || !Number.isSafeInteger(r.item_id) || r.item_id <= 0 ||
            typeof r.count !== 'number' || !Number.isSafeInteger(r.count) || r.count <= 0 ||
            typeof r.meta_json !== 'string' || unique.has(r.item_id)) return null;
        unique.add(r.item_id);
      }
      const original = base.npcItems(npcId);
      return original.length === rows.length && original.every((r,i) =>
        r.itemId === rows[i]?.item_id && r.count === rows[i]?.count) ? rows : null;
    };
    let matches = (_active: boolean,_after: boolean): boolean => false;
    let oldStateJson = '', afterStateJson = '';
    try {
      if (!canWrite(false) || !initialBody || brain.behavior !== expectedBehavior ||
          !Number.isSafeInteger(dueAtMs) || dueAtMs < 0 || seat === VERIFIED_LEGACY_GATHER_SEAT ||
          !Number.isSafeInteger(meal.itemId) || meal.itemId <= 0 || !Number.isSafeInteger(meal.count) || meal.count <= 0 ||
          !Number.isFinite(meal.value) || meal.value <= 0 ||
          JSON.stringify(readBrain({brain})) !== JSON.stringify(brain)) return false;
      const dataVersion = raw.get('PRAGMA main.data_version',[])?.data_version;
      const schemaVersion = raw.get('PRAGMA main.schema_version',[])?.schema_version;
      if (typeof dataVersion !== 'number' || !Number.isSafeInteger(dataVersion) ||
          typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return false;
      const before = readRow(), beforeBag = readBag();
      if (!before || before.npc_id !== npcId || before.room_id !== roomId || before.stage !== 'ADULT' ||
          typeof before.state_json !== 'string' || !beforeBag || expected.size !== beforeBag.length ||
          !beforeBag.every(r => expected.get(Number(r.item_id)) === r.count)) return false;
      const state: unknown = JSON.parse(before.state_json);
      if (!originalStateRecord(state) || encodeOriginalLivingWorldNpcState(state) !== before.state_json) return false;
      const saved = readBrain(state);
      if (saved === null ? Object.hasOwn(state,'brain') : saved.homeX !== brain.homeX || saved.homeY !== brain.homeY) return false;
      let food: { itemId: number; count: number; value: number } | null = null;
      for (const row of beforeBag) {
        const id = Number(row.item_id), value = world.foodValue?.(id) ?? 0;
        if (Number.isFinite(value) && value > (food?.value ?? 0)) food = { itemId: id, count: Number(row.count), value };
      }
      if (!food || food.itemId !== meal.itemId || food.count !== meal.count || food.value !== meal.value) return false;
      oldStateJson = before.state_json;
      const prevBrain = originalStateRecord(state.brain) ? state.brain : {};
      afterStateJson = encodeOriginalLivingWorldNpcState({ ...state, brain: { ...prevBrain, ...brain } });
      const afterRow = { ...before, state_json: afterStateJson };
      const afterBag = beforeBag.flatMap(r => r.item_id !== meal.itemId ? [r] :
        meal.count === 1 ? [] : [{ ...r, count: meal.count - 1 }]);
      matches = (active,after) => {
        if (!canWrite(active) || raw.get('PRAGMA main.data_version',[])?.data_version !== dataVersion ||
            raw.get('PRAGMA main.schema_version',[])?.schema_version !== schemaVersion) return false;
        const actualBag = readBag(), expectedBag = after ? afterBag : beforeBag;
        return sameRow(readRow(),after ? afterRow : before) && actualBag !== null &&
          actualBag.length === expectedBag.length && actualBag.every((row,i) => sameRow(row,expectedBag[i]!)) &&
          canWrite(active) && raw.get('PRAGMA main.data_version',[])?.data_version === dataVersion &&
          raw.get('PRAGMA main.schema_version',[])?.schema_version === schemaVersion && canWrite(active);
      };
      if (!matches(false,false)) return false;
    } catch (error) {
      if (!nativeIdle()) return retainUnknown(error);
      return false; // No original bite entered.
    } finally {
      if (!nativeAdultFinalBiteHeld && !nativeIdle()) retainUnknown(Error('Original native adult final bite preflight phase lost'));
    }
    try {
      base.atomic(() => {
        if (!matches(true,false)) throw Error('Original native adult final bite preimage changed');
        if (base.adjustNpcItem(npcId,meal.itemId,-1) !== meal.count - 1 || !canWrite(true))
          throw Error('Original native adult final bite debit unconfirmed');
        if (raw.run("UPDATE main.npcs SET state_json=? WHERE npc_id=? AND room_id=? AND stage='ADULT' AND state_json=?",
            [afterStateJson,npcId,roomId,oldStateJson]).changes !== 1 || !matches(true,true))
          throw Error('Original native adult final bite brain unconfirmed');
      });
      if (!matches(false,true)) throw Error('Original native adult final bite postimage unconfirmed');
      return true;
    } catch (error) {
      try { if (nativeIdle() && matches(false,false)) return false; } catch { /* Unknown. */ }
      // A proved idle root with neither exact preimage nor a positive
      // committed postimage holds this body; never persist its stale brain.
      return nativeIdle() ? 'unconfirmed' : retainUnknown(error);
    }
  }

  /** The original near child chooses its own original food and actual
   * post-bite brain in the inner Agent. Only this same genuine attached
   * native file may settle both existing columns in its original outer root.
   * Unknown completion never authorizes a replacement bite or stale brain. */
  function commitHotChildMeal(npcId: string, bornAtMs: number,
      meal: Readonly<{ itemId: number; count: number; value: number }>,
      brain: Readonly<NpcBrainState>, sameBody: () => boolean): boolean | 'unconfirmed' {
    if (nativeChildMealHeld || nativeJamWriteHeld || craftConn === undefined ||
        !canFenceOriginalOrdinaryNpcJamConnection(craftConn)) return false;
    const raw = craftConn;
    const nativeIdle = () => {
      try {
        return isLazyLivingWorldStoreOf(base, raw) && hasOriginalNodeSqliteAdapter(raw) &&
          raw.isTransactionActive?.() === false && readOriginalNodeSqliteNativeTransactionActive(raw) === false;
      } catch { return false; }
    };
    function retainUnknown(error: unknown): never {
      nativeChildMealHeld = true;
      // A true original idle preimage is handled below. Only unknown
      // actual native phase needs the existing same-raw #874 writer fence.
      if (!nativeIdle()) fenceOriginalOrdinaryNpcJamConnection(raw);
      throw error instanceof Error ? error : Error('Original native child meal unconfirmed');
    }
    if (!nativeIdle()) return retainUnknown(Error('Original native child meal root is not idle'));
    const initialBody = kidSim.activeBodyOf(npcId);
    const bodyCurrent = () => {
      const current = kidSim.activeBodyOf(npcId);
      return !nativeChildMealHeld && !nativeJamWriteHeld && sameBody() &&
        craftOwner?.() === true && kidRoster.has(npcId) && !roster.has(npcId) &&
        !!initialBody && !!current && current.npcId === npcId && initialBody.stage === 'CHILD' &&
        current.stage === 'CHILD' && current.x === initialBody.x && current.y === initialBody.y &&
        Math.round(current.x * 100) / 100 === brain.x && Math.round(current.y * 100) / 100 === brain.y;
    };
    const canWrite = (active: boolean) => bodyCurrent() &&
      (active || canReadHotCraft?.() === true) &&
      confirmsOriginalOrdinaryBornChildMeal(base, raw, roomId, npcId, bornAtMs, active) && bodyCurrent();
    const readRow = () => raw.get("SELECT * FROM main.npcs WHERE npc_id=? AND room_id=? AND stage='CHILD'", [npcId, roomId]);
    type RawRow = NonNullable<ReturnType<typeof readRow>>;
    const sameRow = (a: ReturnType<typeof readRow>, b: RawRow) => a !== undefined &&
      Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(k => Object.hasOwn(a, k) && Object.is(a[k], b[k]));
    const readBag = () => {
      const rows = raw.all(`SELECT npc_id,item_id,count,meta_json,typeof(item_id) AS item_type,typeof(count) AS count_type
        FROM main.npc_inventory WHERE npc_id=? ORDER BY item_id`, [npcId]);
      const unique = new Set<number>();
      for (const r of rows) {
        if (r.npc_id !== npcId || r.item_type !== 'integer' || r.count_type !== 'integer' ||
            typeof r.item_id !== 'number' || !Number.isSafeInteger(r.item_id) || r.item_id <= 0 ||
            typeof r.count !== 'number' || !Number.isSafeInteger(r.count) || r.count <= 0 ||
            typeof r.meta_json !== 'string' || unique.has(r.item_id)) return null;
        unique.add(r.item_id);
      }
      const original = base.npcItems(npcId);
      return original.length === rows.length && original.every((r,i) =>
        r.itemId === rows[i]?.item_id && r.count === rows[i]?.count) ? rows : null;
    };
    let matches = (_active: boolean, _after: boolean): boolean => false;
    let oldStateJson = '', afterStateJson = '';
    try {
      if (!canWrite(false) || !initialBody || brain.behavior !== 'EAT' ||
          !Number.isSafeInteger(meal.itemId) || meal.itemId <= 0 || !Number.isSafeInteger(meal.count) || meal.count <= 0 ||
          !Number.isFinite(meal.value) || meal.value <= 0 ||
          JSON.stringify(readBrain({brain})) !== JSON.stringify(brain)) return false;
      const dataVersion = raw.get('PRAGMA main.data_version', [])?.data_version;
      const schemaVersion = raw.get('PRAGMA main.schema_version', [])?.schema_version;
      if (typeof dataVersion !== 'number' || !Number.isSafeInteger(dataVersion) ||
          typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return false;
      const before = readRow(), beforeBag = readBag();
      if (!before || before.npc_id !== npcId || before.room_id !== roomId || before.stage !== 'CHILD' ||
          typeof before.state_json !== 'string' || !beforeBag) return false;
      const state: unknown = JSON.parse(before.state_json);
      if (!originalStateRecord(state) || encodeOriginalLivingWorldNpcState(state) !== before.state_json) return false;
      const bed = readBreedState(state).bed, slot = bed === undefined ? null : parseBedKey(bed.bedKey);
      if (bed === undefined || slot === null || before.home_room_id !== bed.homeRoomId ||
          bed.bedKey !== 'bed@' + slot.x + ',' + slot.y + '#' + slot.slot ||
          slot.x + WIRE_OFFSET !== brain.homeX || slot.y + WIRE_OFFSET !== brain.homeY) return false;
      const saved = readBrain(state);
      if (saved === null ? Object.hasOwn(state, 'brain') : saved.homeX !== brain.homeX || saved.homeY !== brain.homeY) return false;
      // Do not infer a new food choice or use the parents' bag. Check the
      // same existing highest-food-value original order against the quote.
      let food: { itemId: number; count: number; value: number } | null = null;
      for (const row of beforeBag) {
        const id = Number(row.item_id), value = world.foodValue?.(id) ?? 0;
        if (Number.isFinite(value) && value > (food?.value ?? 0)) food = { itemId: id, count: Number(row.count), value };
      }
      if (!food || food.itemId !== meal.itemId || food.count !== meal.count || food.value !== meal.value) return false;
      oldStateJson = before.state_json;
      const prevBrain = originalStateRecord(state.brain) ? state.brain : {};
      afterStateJson = encodeOriginalLivingWorldNpcState({ ...state, brain: { ...prevBrain, ...brain } });
      const afterRow = { ...before, state_json: afterStateJson };
      const afterBag = beforeBag.flatMap(r => r.item_id !== meal.itemId ? [r] :
        meal.count === 1 ? [] : [{ ...r, count: meal.count - 1 }]);
      matches = (active, after) => {
        if (!canWrite(active) || raw.get('PRAGMA main.data_version', [])?.data_version !== dataVersion ||
            raw.get('PRAGMA main.schema_version', [])?.schema_version !== schemaVersion) return false;
        const actualBag = readBag(), expectedBag = after ? afterBag : beforeBag;
        return sameRow(readRow(), after ? afterRow : before) && actualBag !== null &&
          actualBag.length === expectedBag.length && actualBag.every((row,i) => sameRow(row, expectedBag[i]!)) &&
          canWrite(active) && raw.get('PRAGMA main.data_version', [])?.data_version === dataVersion &&
          raw.get('PRAGMA main.schema_version', [])?.schema_version === schemaVersion && canWrite(active);
      };
      if (!matches(false, false)) return false;
    } catch (error) {
      if (!nativeIdle()) return retainUnknown(error);
      return false; // No original material operation was entered.
    } finally {
      if (!nativeChildMealHeld && !nativeIdle()) retainUnknown(Error('Original native child meal preflight phase lost'));
    }
    try {
      base.atomic(() => {
        if (!matches(true, false)) throw Error('Original native child meal preimage changed');
        if (base.adjustNpcItem(npcId, meal.itemId, -1) !== meal.count - 1 || !canWrite(true))
          throw Error('Original native child meal debit unconfirmed');
        // The original state codec and field only, not a REPLACE that could
        // discharge another part of the NPC row or its pending experience.
        if (raw.run("UPDATE main.npcs SET state_json=? WHERE npc_id=? AND room_id=? AND stage='CHILD' AND state_json=?",
            [afterStateJson,npcId,roomId,oldStateJson]).changes !== 1 || !matches(true, true))
          throw Error('Original native child meal brain unconfirmed');
      });
      if (!matches(false, true)) throw Error('Original native child meal postimage unconfirmed');
      return true;
    } catch (error) {
      // The original atomic already attempted its own rollback. A truly
      // proved exact unchanged idle preimage is harmless; never re-debit
      // a possibly committed meal with an older warm brain.
      try { if (nativeIdle() && matches(false, false)) return false; } catch { /* Unknown. */ }
      // A proved idle root with neither exact preimage nor a positive
      // committed postimage can freeze just this original Agent. No
      // later warm persist may overwrite its possibly durable brain.
      return nativeIdle() ? 'unconfirmed' : retainUnknown(error);
    }
  }

  /** The old existing near-born child's REST arrival must be at the
   * current original assigned bed, not just another body on its cell.
   * This reader runs only at the end of an already chosen home REST leg.
   * It cannot reserve, repair, reassign, add a bed or change needs. */
  function confirmsHotChildHomeRest(npcId: string, bornAtMs: number,
      x: number, y: number, homeX: number, homeY: number, sameBody: () => boolean): boolean {
    if (!breed || !craftConn || nativeJamWriteHeld || nativeChildMealHeld ||
        !hasOriginalNodeSqliteAdapter(craftConn) || !sameBody() ||
        ![x,y,homeX,homeY].every(Number.isFinite) || Math.hypot(x-homeX,y-homeY) > .05 ||
        Math.floor(x) !== Math.floor(homeX) || Math.floor(y) !== Math.floor(homeY)) return false;
    const raw = craftConn;
    const current = () => {
      const body = kidSim.activeBodyOf(npcId);
      return !nativeJamWriteHeld && !nativeChildMealHeld && sameBody() &&
        craftOwner?.() === true && kidRoster.has(npcId) && !roster.has(npcId) &&
        body?.npcId === npcId && body.stage === 'CHILD' && body.x === x && body.y === y &&
        !world.blocked(Math.floor(x), Math.floor(y));
    };
    const phase = () => current() && canReadHotCraft?.() === true &&
      readOriginalNodeSqliteNativeTransactionActive(raw) === false;
    try {
      if (!phase() || !confirmsOriginalOrdinaryBornChildGather(base,raw,roomId,npcId,bornAtMs)) return false;
      const version = raw.get('PRAGMA main.data_version',[])?.data_version;
      const schema = raw.get('PRAGMA main.schema_version',[])?.schema_version;
      if (typeof version !== 'number' || !Number.isSafeInteger(version) ||
          typeof schema !== 'number' || !Number.isSafeInteger(schema)) return false;
      const readRows = () => raw.all("SELECT npc_id,room_id,stage,home_room_id,state_json FROM main.npcs" +
        " WHERE room_id=? AND stage IN ('CHILD','ADULT') ORDER BY npc_id", [roomId]);
      const rows = readRows(), own = rows.filter(r => r.npc_id === npcId);
      const saved = base.getNpc(npcId);
      if (own.length !== 1 || !saved || saved.npcId !== npcId || saved.roomId !== roomId || saved.stage !== 'CHILD' ||
          own[0]!.stage !== 'CHILD' || own[0]!.home_room_id !== saved.homeRoomId ||
          typeof own[0]!.state_json !== 'string' || !originalStateRecord(saved.state) ||
          encodeOriginalLivingWorldNpcState(saved.state) !== own[0]!.state_json) return false;
      const bed = readBreedState(saved.state).bed, slot = bed === undefined ? null : parseBedKey(bed.bedKey);
      if (!bed || !slot || !Number.isSafeInteger(slot.x) || !Number.isSafeInteger(slot.y) ||
          !Number.isSafeInteger(slot.slot) || bed.homeRoomId !== saved.homeRoomId ||
          bed.bedKey !== 'bed@' + slot.x + ',' + slot.y + '#' + slot.slot ||
          homeX !== slot.x + WIRE_OFFSET || homeY !== slot.y + WIRE_OFFSET) return false;
      const oldBrain = readBrain(saved.state);
      if (oldBrain === null ? Object.hasOwn(saved.state,'brain') : oldBrain.homeX !== homeX || oldBrain.homeY !== homeY)
        return false;
      for (const row of rows) {
        if (row.room_id !== roomId || typeof row.npc_id !== 'string' ||
            typeof row.state_json !== 'string') return false;
        const state: unknown = JSON.parse(row.state_json);
        if (!originalStateRecord(state)) return false;
        if (!Object.hasOwn(state,'breed')) continue;
        if (!originalStateRecord(state.breed)) return false;
        if (!Object.hasOwn(state.breed,'bed')) {
          if (Object.hasOwn(state.breed,'bornAtMs') || Object.hasOwn(state.breed,'nativeBirthV1')) return false;
          continue;
        }
        const other = readBreedState(state).bed;
        if (!other || other.homeRoomId !== row.home_room_id ||
            (row.npc_id !== npcId && other.bedKey === bed.bedKey)) return false;
      }
      const matchesBed = () => {
        if (!current()) return false;
        const houses = breed.houses().filter(cells => cells.some(c => c.x === slot.x && c.y === slot.y));
        if (houses.length !== 1) return false;
        const spots = scanHouseBeds(houses[0]!, (bx,by) => breed.objAt(bx,by));
        return spots.filter(s => s.homeRoomId === bed.homeRoomId && s.bedKey === bed.bedKey &&
          s.x === slot.x && s.y === slot.y).length === 1 && current();
      };
      if (!matchesBed() || !confirmsOriginalOrdinaryBornChildGather(base,raw,roomId,npcId,bornAtMs) ||
          !phase() || !matchesBed()) return false;
      const after = readRows();
      return after.length === rows.length && after.every((r,i) => Object.keys(r).length === Object.keys(rows[i]!).length &&
        Object.keys(r).every(k => Object.hasOwn(rows[i]!,k) && Object.is(r[k],rows[i]![k]))) &&
        raw.get('PRAGMA main.data_version',[])?.data_version === version &&
        raw.get('PRAGMA main.schema_version',[])?.schema_version === schema && phase() && current();
    } catch { return false; }
  }

  /** A current birth/Agent read for an existing autonomous social contact.
   * The Sim checks the same actual current player position and original
   * blocking span. No dialogue, reward, relation or store write is issued. */
  function confirmsHotChildSocialBody(npcId: string, bornAtMs: number,
      x: number, y: number, player: Readonly<{ id: string; x: number; y: number }>,
      sameBody: () => boolean): boolean {
    const raw = craftConn;
    if (!raw || !hasOriginalNodeSqliteAdapter(raw) || !Number.isSafeInteger(bornAtMs) || bornAtMs < 0 ||
        ![x,y,player.x,player.y].every(Number.isFinite)) return false;
    const samePlayer = () => {
      const matches = world.players().filter(p => p.id === player.id);
      return matches.length === 1 && matches[0]!.x === player.x && matches[0]!.y === player.y;
    };
    const current = () => {
      const body = kidSim.activeBodyOf(npcId);
      return !nativeJamWriteHeld && !nativeChildMealHeld && sameBody() && craftOwner?.() === true &&
        hotCraftStore.get(base) === craftPort && isLazyLivingWorldStoreOf(base,raw) &&
        readOriginalNodeSqliteNativeTransactionActive(raw) === false && raw.isTransactionActive?.() === false &&
        kidRoster.has(npcId) && !roster.has(npcId) && body?.npcId === npcId && body.stage === 'CHILD' &&
        body.x === x && body.y === y && !world.blocked(Math.floor(x),Math.floor(y)) && samePlayer();
    };
    try {
      if (!current()) return false;
      // One selected live-row proof at actual contact, not a new archive /
      // catalogue scan each 8Hz step. This is only a hot need observation.
      const saved = base.getNpc(npcId);
      if (!saved || saved.npcId !== npcId || saved.roomId !== roomId || saved.stage !== 'CHILD') return false;
      const birth = readForwardResidentBirth(saved);
      if (!birth || birth.roomId !== roomId || birth.birthNpcId !== npcId || birth.bornAtMs !== bornAtMs) return false;
      const actual = raw.get("SELECT n.npc_id,n.room_id,n.stage,n.state_json,n.parents_json FROM main.npcs n"+
        " WHERE n.npc_id=? AND n.room_id=? AND n.stage='CHILD'"+
        " AND NOT EXISTS (SELECT 1 FROM main.npc_genealogy WHERE npc_id=n.npc_id)",[npcId,roomId]);
      return actual?.npc_id === npcId && actual.room_id === roomId && actual.stage === 'CHILD' &&
        actual.state_json === encodeOriginalLivingWorldNpcState(saved.state) &&
        actual.parents_json === JSON.stringify(saved.parents) && current();
    } catch { return false; }
  }

  /** Read only the same existing original hot-grown adult and the same
   * currently present player. The Sim is responsible for the old range. */
  function confirmsHotAdultSocialBody(npcId: string, bornAtMs: number,
      x: number, y: number, player: Readonly<{ id: string; x: number; y: number }>,
      sameBody: () => boolean): boolean {
    const raw = craftConn;
    if (!ordinaryFile || !originalIncumbentHuntSource || nativeDialogue === undefined || !raw ||
        !Number.isSafeInteger(bornAtMs) || bornAtMs < 0 || ![x,y,player.x,player.y].every(Number.isFinite)) return false;
    const samePlayer = () => {
      const matches = world.players().filter(p => p.id === player.id);
      return matches.length === 1 && matches[0]!.x === player.x && matches[0]!.y === player.y;
    };
    const current = () => {
      const body = kidSim.hotAdultBirthBodyOf(roomId,npcId), active = kidSim.activeBodyOf(npcId);
      return !nativeJamWriteHeld && !nativeChildMealHeld && !nativeAdultFinalBiteHeld && !nativeMarkedJamRootHeld &&
        !health.failing && sameBody() && craftOwner?.() === true && hotCraftStore.get(base) === craftPort &&
        body?.npcId === npcId && active?.npcId === npcId && body.stage === 'ADULT' && active.stage === 'ADULT' &&
        body.x === x && body.y === y && active.x === x && active.y === y &&
        kidRoster.has(npcId) && !roster.has(npcId) && !world.blocked(Math.floor(x),Math.floor(y)) && samePlayer();
    };
    try {
      return current() && canReadHotCraft?.() === true &&
        confirmsOriginalOrdinaryBornHotWork(base,raw,roomId,npcId,bornAtMs,false) &&
        canReadHotCraft?.() === true && current();
    } catch { return false; }
  }

  // The two actual occupants of a bunk may have identical coordinates.
  // Only the child's own original birth and live body may hold this ticket.
  // The grown child, old unmarked rows, and FAR still use their old port;
  // a positively known hot-grown near alias may not consume this live ticket.
  function currentBornChildGatherSeat(npcId: string, x: number, y: number, bornAtMs: number): string | null {
    const current = () => {
      const body = kidSim.activeBodyOf(npcId);
      return !nativeJamWriteHeld && craftOwner?.() === true && kidRoster.has(npcId) && !roster.has(npcId) &&
        body !== null && body.npcId === npcId && body.stage === 'CHILD' && body.x === x && body.y === y;
    };
    return craftConn !== undefined && current() && canReadHotCraft?.() === true &&
      confirmsOriginalOrdinaryBornChildGather(base, craftConn, roomId, npcId, bornAtMs) &&
      canReadHotCraft?.() === true && current()
      ? JSON.stringify(['born-child', roomId, npcId, bornAtMs]) : null;
  }

  const bornChildGather: NonNullable<NpcWorldPort['bornChildGather']> = {
    nearest(x, y, maxDist, exclude, probe, bornAtMs) {
      const owner = probe.npcId;
      const seat = currentBornChildGatherSeat(owner, x, y, bornAtMs);
      if (seat === null || scanner === null) return null;
      const found = scanner.nearest(owner, x, y, maxDist, exclude, clockMs, probe.previousResourceId, seat);
      if (found === null) return null;
      return { resourceId: found.resourceId, x: found.x, y: found.y, reservedFor: owner, originalSeat: seat,
        ...(found.lostHeld !== undefined && found.lostHeld.resourceId === probe.previousResourceId
          ? { replacedResourceId: found.lostHeld.resourceId } : {}) };
    },
    harvest(npcId, x, y, resourceId, originalSeat, bornAtMs) {
      const seat = currentBornChildGatherSeat(npcId, x, y, bornAtMs);
      if (seat === null || scanner === null || seat !== originalSeat ||
          world.blocked(Math.floor(x), Math.floor(y))) return { kind: 'no-current-reservation' };
      return scanner.harvestCurrent(npcId, resourceId, clockMs, seat);
    },
  };

  /** The old grown child's gather port still selects and harvests as before.
   * This reads only a different, actually current original child's ticket.
   * A known mismatch rejects the old alias; uncertainty is the old path. */
  function rejectsWrongBornAdultGather(npcId: string, x: number, y: number, bornAtMs: number, resourceId?: string): boolean {
    if (!ordinaryFile || !originalIncumbentHuntSource || nativeDialogue === undefined ||
        craftConn === undefined || scanner === null || scanner.hasCurrentOriginalReservation === undefined) return false;
    try {
      const nowMs = clockMs;
      const otherAtPoint = resourceId === undefined ? askerIn(() => kidSim.agentViews())(x, y) : null;
      if (resourceId === undefined && (otherAtPoint === null || otherAtPoint === npcId)) return false;
      const currentAdult = () => {
        const body = kidSim.hotAdultBirthBodyOf(roomId, npcId), active = kidSim.activeBodyOf(npcId);
        return Number.isFinite(nowMs) && clockMs === nowMs && !nativeJamWriteHeld && !health.failing &&
          craftOwner?.() === true && kidRoster.has(npcId) && !roster.has(npcId) &&
          body !== null && active !== null && body.npcId === npcId && active.npcId === npcId &&
          body.stage === 'ADULT' && active.stage === 'ADULT' &&
          body.x === x && body.y === y && active.x === x && active.y === y;
      };
      const tickets = scanner.reservations().filter(ticket => ticket.owner !== npcId && ticket.untilMs > nowMs &&
        (resourceId === undefined ? ticket.owner === otherAtPoint : ticket.resourceId === resourceId));
      if (tickets.length === 0 || !currentAdult() || canReadHotCraft?.() !== true ||
          !confirmsOriginalOrdinaryBornHotWork(base, craftConn, roomId, npcId, bornAtMs, false) ||
          !currentAdult() || canReadHotCraft?.() !== true) return false;
      for (const ticket of tickets) {
        const child = kidSim.activeBodyOf(ticket.owner);
        if (!child || child.npcId !== ticket.owner || child.stage !== 'CHILD' ||
            (resourceId === undefined && (child.x !== x || child.y !== y))) continue;
        const row = base.getNpc(ticket.owner);
        if (!row || row.npcId !== ticket.owner || row.roomId !== roomId || row.stage !== 'CHILD') continue;
        const birth = readForwardResidentBirth(row);
        if (!birth || birth.roomId !== roomId || birth.birthNpcId !== ticket.owner) continue;
        const seat = currentBornChildGatherSeat(ticket.owner, child.x, child.y, birth.bornAtMs);
        if (seat === null || !scanner.hasCurrentOriginalReservation(ticket.owner, ticket.resourceId, nowMs, seat) ||
            !currentAdult() || canReadHotCraft?.() !== true) continue;
        // At query time the very same old coordinate alias must still be
        // this child. At contact the same existing typed ticket must still
        // protect the actual requested cell, not a historical reservation.
        if ((resourceId !== undefined || askerIn(() => kidSim.agentViews())(x, y) === ticket.owner) &&
            currentBornChildGatherSeat(ticket.owner, child.x, child.y, birth.bornAtMs) === seat &&
            scanner.hasCurrentOriginalReservation(ticket.owner, ticket.resourceId, nowMs, seat) &&
            currentAdult()) return true;
      }
    } catch { /* Unknown source or ticket keeps the original grown-child port. */ }
    return false;
  }

  // Only the same existing self-open ordinary Node file. Load proof can
  // precede the attachment during boot; the old exit proof below still
  // requires its actual current attachment and active native root.
  const originalColdExitSource = originalIncumbentHuntSource && nativeDialogue !== undefined;
  function coldExitIdentityOf(row: NpcRow): OrdinaryColdBornExitIdentity | null {
    try {
      if (!originalColdExitSource || row.roomId !== roomId || row.stage !== 'ADULT' ||
          roster.has(row.npcId) || !kidRoster.has(row.npcId) || Object.hasOwn(row.state, 'life')) return null;
      const birth = readForwardResidentBirth(row);
      if (!birth || birth.roomId !== roomId || birth.birthNpcId !== row.npcId ||
          !Number.isSafeInteger(birth.bornAtMs) || birth.bornAtMs < 0) return null;
      // Parent person keys come from the actual original forward birth,
      // not a name, visual component, or current incumbent of their seats.
      return Object.freeze({ roomId, birthNpcId: birth.birthNpcId, bornAtMs: birth.bornAtMs,
        personKey: JSON.stringify([birth.rule, birth.parents.map(p => [p.seatId, p.personId])]) });
    } catch { return null; }
  }
  function captureColdExitBirth(row: NpcRow): OrdinaryColdBornExitIdentity | null {
    const raw = craftConn;
    if (!originalColdExitSource || raw === undefined) return null;
    try {
      const mark = coldExitIdentityOf(row);
      if (mark === null) return null;
      const idle = () => hotCraftStore.get(base) === craftPort && isLazyLivingWorldStoreOf(base, raw) &&
        originalOrdinaryManagedSqlScope(raw) === null && canFenceOriginalOrdinaryNpcJamConnection(raw) &&
        raw.isTransactionActive?.() === false && readOriginalNodeSqliteNativeTransactionActive(raw) === false;
      if (!idle() || !confirmsOriginalOrdinaryBornHotWork(base, raw, roomId, row.npcId, mark.bornAtMs, false)) return null;
      const stamp = () => {
        if (!idle()) return null;
        const values = [raw.get('PRAGMA main.data_version', [])?.data_version,
          raw.get('PRAGMA main.schema_version', [])?.schema_version, raw.get('SELECT total_changes() AS n', [])?.n];
        return values.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) && idle()
          ? JSON.stringify(values) : null;
      };
      const select = () => raw.get("SELECT * FROM main.npcs WHERE npc_id=? AND room_id=? AND stage='ADULT'",
        [row.npcId, roomId]);
      const before = stamp(), saved = select();
      if (before === null || !saved || saved.npc_id !== row.npcId || saved.room_id !== roomId || saved.stage !== 'ADULT' ||
          saved.level !== row.level || saved.xp !== row.xp || saved.classes_json !== JSON.stringify(row.classes) ||
          saved.state_json !== encodeOriginalLivingWorldNpcState(row.state) || saved.parents_json !== JSON.stringify(row.parents) ||
          JSON.stringify(base.getNpc(row.npcId)) !== JSON.stringify(row) || !idle() ||
          !confirmsOriginalOrdinaryBornHotWork(base, raw, roomId, row.npcId, mark.bornAtMs, false)) return null;
      const again = select(), latest = coldExitIdentityOf(row);
      return again && Object.keys(again).length === Object.keys(saved).length &&
        Object.entries(saved).every(([k,v]) => Object.hasOwn(again,k) && Object.is(again[k],v)) &&
        latest?.birthNpcId === mark.birthNpcId && latest.roomId === mark.roomId &&
        latest.bornAtMs === mark.bornAtMs && latest.personKey === mark.personKey && stamp() === before && idle()
        ? mark : null;
    } catch { return null; }
  }

  /* 孩子内核:名册视图 `kidStore` 一开始是空的,所以这里不 `load`;孩子入册(`admit`)才载入,没有孩子就一拍都不跑。 */
  const kidSim: NpcSim = createNpcSim(kidStore, {
    ...portOf(askerIn(() => kidSim.agentViews())),
    ...(nativeDialogue !== undefined && craftConn !== undefined && hasOriginalNodeSqliteAdapter(craftConn) ? {
      bornChildGather,
    } : {}),
    ...(ordinaryFile && originalIncumbentHuntSource && nativeDialogue !== undefined ? {
      rejectsWrongBornAdultGather,
    } : {}),
  }, {
    leashAll: true,
    ...(ordinaryComponents === undefined ? {} : { ordinaryComponents }),
    ...(nativeDialogue === undefined ? {} : {
      ordinaryBirthStage: { roomId, birthOf: readForwardResidentBirth,
        ...(originalColdExitSource ? {
          coldExit: { capture: captureColdExitBirth, identityOf: coldExitIdentityOf },
        } : {}),
        ...(canReadHotCraft === undefined || readHotCraftCounts === undefined ? {} : {
          canReadHotCraft, readHotCraftCounts, commitHotAdultJam,
          ...(craftConn !== undefined && hasOriginalNodeSqliteAdapter(craftConn) ? {
            commitHotChildMeal, confirmsHotChildHomeRest, confirmsHotChildSocialBody,
            ...(originalIncumbentHuntSource ? { confirmsHotAdultSocialBody } : {}),
          } : {}),
          readBornWorkPreference(npcId: string, bornAtMs: number) {
            if (craftOwner?.() !== true || roster.has(npcId) || !kidRoster.has(npcId)) return null;
            const preference = readCurrentOrdinaryBornWorkPreference(base, roomId, npcId, bornAtMs);
            return craftOwner?.() === true && !roster.has(npcId) && kidRoster.has(npcId) ? preference : null;
          },
        }) },
    }),
  });

  /**
   * 孩子名册变了通常照旧重载；仅真原生出生、退隐或同拍一退一生的独立证明不换原其余身体。
   * 名册指纹没变就什么都不做(孩子内核一次都不重载);载入抛错时 `walkersKey` / `kids` 不更新,
   * 调度者的 `delivered` 也因回调抛错而不更新,下个周期会再来一遍。
   * 只重载孩子内核:原居民的内核、随机流、目标一概不动。
   */
  const admitKids = (children: readonly BreedChild[], mixed?: NativeMixedBreedRoster): void => {
    const next = children.slice(0, kidSlots);
    const key = next.map((c) => c.npcId).join('|');
    if (key !== walkersKey) {
      let exchanged = false;
      if (mixed !== undefined && canReadHotCraft !== undefined && children.length === kids.length &&
          next.length === walkers.length && next.length >= 2) {
        const previous = new Map(kids.map(c => [c.npcId,c]));
        const current = new Set(children.map(c => c.npcId));
        const walking = new Set(walkers.map(c => c.npcId));
        const added = children.find(c => c.npcId === mixed.newbornId);
        if (previous.size === kids.length && current.size === children.length && walking.size === walkers.length &&
            added !== undefined && !previous.has(added.npcId) && previous.has(mixed.retiredId) &&
            !current.has(mixed.retiredId) && walking.has(mixed.retiredId) && next.some(c => c === added) &&
            next.every(c => c === added || walking.has(c.npcId)) &&
            children.every(c => {
              if (c === added) return true;
              const old = previous.get(c.npcId);
              return old !== undefined && old.name === c.name && old.home.x === c.home.x && old.home.y === c.home.y;
            })) {
          exchanged = kidSim.exchangeOrdinaryRetiredForNewborn?.(roomId, clockMs, mixed,
            next.filter(c => c !== added).map(c => c.npcId),
            (id,bornAtMs) => confirmsCommittedOrdinaryBornRetirement(base, roomId, id, bornAtMs, mixed.wallMs),
            () => confirmsCurrentOrdinaryNewborn(base, roomId, mixed.newbornId, mixed.wallMs),
            (row) => {
              const bed = readBreedState(row.state).bed, actual = bed === undefined ? null : parseBedKey(bed.bedKey);
              if (row.roomId !== roomId || row.npcId !== added.npcId || row.name !== added.name ||
                  actual === null || actual.x !== added.home.x || actual.y !== added.home.y) return null;
              const brain = initialKidBrain(added);
              return world.blocked(brain.homeX, brain.homeY) ? null : brain;
            }) === true;
        }
      }
      // Require the FULL roster to add exactly one person, and that same
      // newborn to enter the walking roster without evicting anyone.
      let appended = false;
      if (canReadHotCraft !== undefined && walkers.length > 0 && children.length === kids.length + 1 &&
          next.length === walkers.length + 1 && new Set(children.map((c) => c.npcId)).size === children.length) {
        const previous = new Map(kids.map((c) => [c.npcId, c]));
        const missing = children.filter((c) => !previous.has(c.npcId));
        const added = missing.length === 1 ? missing[0] : undefined;
        const kept = new Set(walkers.map((c) => c.npcId));
        if (previous.size === kids.length && added !== undefined && next.some((c) => c.npcId === added.npcId) &&
            kept.size === walkers.length && walkers.every((old) => next.some((c) => c.npcId === old.npcId)) &&
            children.every((c) => {
              const old = previous.get(c.npcId);
              return old === undefined || old.name === c.name && old.home.x === c.home.x && old.home.y === c.home.y;
            })) {
          appended = kidSim.appendOrdinaryNewborn?.(roomId, clockMs, [...kept], added.npcId, (row) => {
            const bed = readBreedState(row.state).bed;
            const actual = bed === undefined ? null : parseBedKey(bed.bedKey);
            return row.roomId === roomId && row.npcId === added.npcId && row.name === added.name && actual !== null &&
              actual.x === added.home.x && actual.y === added.home.y ? initialKidBrain(added) : null;
          }) === true;
        }
      }
      let removed = false;
      const retiredCount = kids.length - children.length;
      if (!appended && canReadHotCraft !== undefined && breed !== undefined && next.length > 0 &&
          (retiredCount === 1 || retiredCount === 2) && next.length + retiredCount === walkers.length) {
        const remaining = new Map(children.map((c) => [c.npcId, c]));
        const previous = new Map(kids.map((c) => [c.npcId, c]));
        const walking = new Set(walkers.map((c) => c.npcId));
        const missing = kids.filter((c) => !remaining.has(c.npcId));
        if (remaining.size === children.length && previous.size === kids.length && walking.size === walkers.length &&
            missing.length === retiredCount && missing.every((c) => walking.has(c.npcId)) &&
            next.every((c) => walking.has(c.npcId)) && children.every((c) => {
              const old = previous.get(c.npcId);
              return old !== undefined && old.name === c.name && old.home.x === c.home.x && old.home.y === c.home.y;
            })) {
          try {
            const wallMs = breed.nowMs();
            const [first, second] = missing;
            if (first !== undefined && Number.isSafeInteger(wallMs)) {
              const keep = next.map((c) => c.npcId);
              const confirmed = (id: string, bornAtMs: number) =>
                confirmsCommittedOrdinaryBornRetirement(base, roomId, id, bornAtMs, wallMs);
              if (retiredCount === 1) {
                removed = kidSim.removeOrdinaryRetired?.(roomId, first.npcId, keep, (bornAtMs) =>
                  confirmed(first.npcId, bornAtMs)) === true;
              } else if (second !== undefined) {
                removed = kidSim.removeOrdinaryRetiredPair?.(roomId, [first.npcId, second.npcId], keep, confirmed) === true;
              }
            }
          } catch { /* Keep the original roster reload as the fallback. */ }
        }
      }
      if (!exchanged && !appended && !removed) {
        if (kidSim.hasUnconfirmedOriginalChildMeal?.(roomId) === true)
          throw Error('Original child meal outcome is unconfirmed; cannot seed its brain');
        seedKidBrains(base, next);
      }
      kidRoster.clear();
      for (const c of next) kidRoster.add(c.npcId);
      if (!exchanged && !appended && !removed) kidSim.load(roomId, clockMs);
      walkers = next;
      walkersKey = key;
    }
    kids = children;
    refresh();
  };

  // Private actual selected source; called by the existing slow writer only
  // after it chose the original incoming/retiring ADULT row in its own root.
  const originalExitProjection: OriginalBornExitProjection = (row) => {
    const raw = craftConn;
    if (raw === undefined || !ordinaryFile || nativeDialogue === undefined ||
        !hasOriginalNodeSqliteAdapter(raw) || row.roomId !== roomId) return undefined;
    const pin = kidSim.pinOriginalBornExitProgress?.(row);
    if (pin === undefined) return undefined;
    if (pin === null) return null;
    const current = () => !nativeJamWriteHeld && !nativeChildMealHeld &&
      craftOwner?.() === true && kidRoster.has(row.npcId) && !roster.has(row.npcId) &&
      isLazyLivingWorldStoreOf(base, raw) && canFenceOriginalOrdinaryNpcJamConnection(raw) &&
      raw.isTransactionActive?.() === true && readOriginalNodeSqliteNativeTransactionActive(raw) === true &&
      (pin.coldLoaded !== true || originalColdExitSource && !nativeAdultFinalBiteHeld && !nativeMarkedJamRootHeld &&
        hotCraftStore.get(base) === craftPort && originalOrdinaryManagedSqlScope(raw) === null) && pin.current();
    try {
      if (!current() || row.stage !== 'ADULT') return null;
      const birth = readForwardResidentBirth(row);
      if (!birth || birth.roomId !== roomId || birth.birthNpcId !== row.npcId ||
          !confirmsOriginalOrdinaryBornHotWork(base, raw, roomId, row.npcId, birth.bornAtMs, true)) return null;
      const dataVersion = raw.get('PRAGMA main.data_version', [])?.data_version;
      const schemaVersion = raw.get('PRAGMA main.schema_version', [])?.schema_version;
      if (typeof dataVersion !== 'number' || !Number.isSafeInteger(dataVersion) ||
          typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion)) return null;
      const select = () => raw.get("SELECT * FROM main.npcs WHERE npc_id=? AND room_id=? AND stage='ADULT'",
        [row.npcId,roomId]);
      const saved = select();
      if (!saved || saved.npc_id !== row.npcId || saved.room_id !== roomId || saved.stage !== 'ADULT' ||
          saved.level !== row.level || saved.xp !== row.xp || saved.classes_json !== JSON.stringify(row.classes) ||
          saved.state_json !== encodeOriginalLivingWorldNpcState(row.state) ||
          saved.parents_json !== JSON.stringify(row.parents) ||
          JSON.stringify(base.getNpc(row.npcId)) !== JSON.stringify(row) || !current() ||
          !confirmsOriginalOrdinaryBornHotWork(base, raw, roomId, row.npcId, birth.bornAtMs, true)) return null;
      const again = select();
      return again && Object.keys(again).length === Object.keys(saved).length &&
        Object.entries(saved).every(([k,v]) => Object.hasOwn(again,k) && Object.is(again[k],v)) &&
        raw.get('PRAGMA main.data_version', [])?.data_version === dataVersion &&
        raw.get('PRAGMA main.schema_version', [])?.schema_version === schemaVersion && current()
        ? pin.progress : null;
    } catch { return null; }
  };

  /** Warm pin for the same original current marked named predecessor only.
   * The native original life root independently pins the row/phase. */
  const originalApprenticeProjection:OriginalMarkedApprenticeProjection=(row,life)=>{
    try{
      if(!roster.has(row.npcId))return undefined;
      const raw=craftConn;
      if(!originalIncumbentHuntSource||raw===undefined||kidRoster.has(row.npcId)||
          row.roomId!==roomId||row.stage!=='ADULT'||craftOwner?.()!==true||
          hotCraftStore.get(base)!==craftPort||!isLazyLivingWorldStoreOf(base,raw)||
          originalOrdinaryManagedSqlScope(raw)!==null||raw.isTransactionActive?.()!==true||
          readOriginalNodeSqliteNativeTransactionActive(raw)!==true)return null;
      const pin=sim.pinOriginalMarkedApprenticeProgress;
      return pin===undefined?null:pin.call(sim,row,life);
    }catch{return null;}
  };

  /* 繁衍调度者:只有持久库与 `breed` 两者齐备才建。它拿**未过滤的 `base` 库**(要看见孩子);`residents()` 仍只读原居民那个内核的视图
     (同住 / 亲密度 / 双亲候选 / 健康读口的口径与孩子走动之前相同),孩子由 `kidSim` 带着走。名册回调先进本层(孩子入册),再转给装配层;
     随机流自带一条(种子异或常量),不动内核的 `rng`,缺省时内核逐位不变。 */
  const driver = persistent && breed !== undefined
    ? createBreedDriver({
      store: base,
      roomId,
      rng: rngOf(seed ^ 0x62726564),
      options: {
        ...breed, onRoster: (children) => { admitKids(children); breed.onRoster(children); },
        ...(nativeDialogue === undefined ? {} : {
          onDialogueRoster(children: readonly BreedChildDialogue[]) {
            // The real ordinary native store can project a live promotion
            // only through onCommittedOrdinaryGrowth below. A dialogue list
            // also includes unloaded/legacy rows, not an original live vote.
            if (canReadHotCraft === undefined) {
              for (const child of children) {
                if (child.stage === 'ADULT' && kidRoster.has(child.npcId) && !roster.has(child.npcId)) {
                  kidSim.projectCommittedChildAdult(roomId, child.npcId);
                }
              }
            }
            nativeDialogue.call(this, children);
          },
        }),
      },
      residents: () => sim.agentViews(true),
      ...(originalAdultFinalBiteSource ? {
        // Only the affected original named seat: a cold possibly committed
        // meal cannot use its stale warm health or transfer that old brain.
        holdsOriginalAdultFinalBite: (npcId: string) => roster.has(npcId) &&
          sim.hasUnconfirmedOriginalAdultFinalBite?.(roomId,npcId) === true,
      } : {}),
      ...(nativeDialogue !== undefined && canReadHotCraft !== undefined ? {
        onNativeMixedRoster(children: BreedChild[], proof: NativeMixedBreedRoster) {
          admitKids(children, proof);
          breed.onRoster(children);
        },
      } : {}),
      ...(ordinaryFile ? {
        onCommittedOrdinarySeatXp: (progress: CommittedOrdinarySeatXp) => sim.projectCommittedOrdinarySeatXp(progress),
      } : {}),
      ...(originalIncumbentHuntSource?{
        originalApprenticeProjection,
        holdsOriginalMarkedApprenticeProgress:(npcId:string)=>roster.has(npcId)&&
          sim.hasUnconfirmedOriginalMarkedApprentice?.(roomId,npcId)===true,
      }:{}),
      ...(originalAdultFinalBiteSource?{
        holdsOriginalMarkedJam:(npcId:string)=>roster.has(npcId)&&sim.hasUnconfirmedOriginalMarkedJam?.(roomId,npcId)===true,
      }:{}),
      ...(ordinaryFile && nativeDialogue !== undefined && canReadHotCraft !== undefined ? {
        originalExitProjection,
        onCommittedOrdinaryGrowth(ids: readonly string[], growthAtMs: number) {
          for (const id of ids) {
            if (kidRoster.has(id) && !roster.has(id)) kidSim.projectCommittedChildAdult(roomId, id, (bornAtMs) =>
              kidRoster.has(id) && !roster.has(id) && craftOwner?.() === true &&
              confirmsCurrentOrdinaryGrownAdult(base, roomId, id, bornAtMs, growthAtMs) &&
              craftOwner?.() === true && kidRoster.has(id) && !roster.has(id));
          }
        },
      } : {}),
      /* 核同一个真实普通文件库后，沿用孩子入册时床格正中脚位的原生挡格口。 */
      ...(isBoundOrdinaryFileNpcRoom(base, roomId)
        ? { newbornBedBlocked: (x: number, y: number) => world.blocked(x + WIRE_OFFSET, y + WIRE_OFFSET) }
        : {}),
    })
    : null;

  let cache: NpcLivePosition[] = [];
  let wireCache: NpcLivePosition[] = [];
  // Private negative proof only in the old default adult core. A home
  // placeholder or an unprojected half-frame must never become a held-body
  // observation. Other editions keep their original cache behavior.
  let lastOriginalAdultWire: ReadonlyMap<string,NpcLivePosition> | null =
    originalAdultFinalBiteSource ? new Map<string,NpcLivePosition>() : null;
  const refresh = (): void => {
    const previousWire = lastOriginalAdultWire;
    const projected = previousWire === null ? null : new Set<string>();
    const views = new Map(sim.agentViews(true).map((v) => [v.npcId, v]));
    cache = defs.map((d) => {
      const v = views.get(d.id);
      // Passive display only: retain this held body's last successfully
      // projected position, never read or use its uncertain warm needs.
      if (v === undefined && (sim.hasUnconfirmedOriginalAdultFinalBite?.(roomId,d.id) === true||
          sim.hasUnconfirmedOriginalMarkedApprentice?.(roomId,d.id) === true||
          sim.hasUnconfirmedOriginalMarkedJam?.(roomId,d.id)===true)) {
        const previous = cache.find(p => p.id === d.id);
        if (previous !== undefined) {
          const pin = previousWire?.get(d.id);
          if(pin && Number.isFinite(previous.x) && Number.isFinite(previous.y) &&
             onWireGrid(previous.x-WIRE_OFFSET)===pin.x && onWireGrid(previous.y-WIRE_OFFSET)===pin.y)
            projected?.add(d.id);
          return { ...previous };
        }
      }
      if(v?.stage==='ADULT'&&Number.isFinite(v.x)&&Number.isFinite(v.y))projected?.add(d.id);
      /* 没载入内核的居民(超人口硬帽)留在出生点:内核口径 = home + 0.5。 */
      return v === undefined ? { id: d.id, x: d.home.x + WIRE_OFFSET, y: d.home.y + WIRE_OFFSET } : { id: d.id, x: v.x, y: v.y };
    });
    if (kids.length > 0) {
      /* 孩子排在原居民之后(名册顺序 = 原居民、孩子 npcId 升序)。没名额走动的孩子留在床格:口径同原居民的「超人口硬帽」那一支。 */
      const kidViews = new Map(kidSim.agentViews().map((v) => [v.npcId, v]));
      for (const c of kids) {
        const v = kidViews.get(c.npcId);
        cache.push(v === undefined ? { id: c.npcId, x: c.home.x + WIRE_OFFSET, y: c.home.y + WIRE_OFFSET } : { id: c.npcId, x: v.x, y: v.y });
      }
    }
    wireCache = cache.map((p) => ({ id: p.id, x: onWireGrid(p.x - WIRE_OFFSET), y: onWireGrid(p.y - WIRE_OFFSET) }));
    if(projected!==null)lastOriginalAdultWire=new Map(wireCache.filter(p=>projected.has(p.id)).map(p=>[p.id,p] as const));
  };
  refresh();
  /* 重启后库里已有的孩子立刻入册,不等第一个调度周期(与装配层 `applyRoster(listBredChildren(...))` 同一时刻)。 */
  if (driver !== null) admitKids(driver.children());

  /* 持久库的故障态(只在注入了持久库时才会被改动;内存库路径永远是初值)。 */
  const health: NpcStoreHealth = { failing: false, failures: 0, lastError: null };
  /** 故障态下还要跳过几个到点的拍才重试一次。 */
  let retrySkip = 0;
  let lastStepFrame = -1;

  /** 跑一个内核拍并刷新位置缓存。持久库路径上,拍内任何一次库读写抛错都会从这里冒出去(由 `tick` 兜)。
   *  孩子内核排在原居民内核之后、各用各的随机流;没有孩子入册就一拍都不跑(不碰 `kidRng`、不读库)。 */
  const step = (): void => {
    sim.tick(clockMs, rng);
    if (walkers.length > 0) kidSim.tick(clockMs, kidRng);
    refresh();
    if (canReadHotCraft !== undefined && walkers.length > 0) kidSim.acceptHotCraftFrame?.(roomId, clockMs);
  };

  const live: NpcLive = {
    tick(frame: number): void {
      if (nativeJamWriteHeld || nativeChildMealHeld || nativeAdultFinalBiteHeld || nativeMarkedJamRootHeld || !tickDueAtRate(frame, NPC_LIVE_TICK_HZ)) return;
      clockMs += NPC_TICK_MS;
      if (!persistent) {
        step();
        return;
      }
      if (health.failing && retrySkip > 0) {
        retrySkip -= 1;
        return;
      }
      try {
        step();
        lastStepFrame = frame;
        if (health.failing) {
          health.failing = false;
          console.warn(`[npc_live] 居民库恢复,居民接着走(累计失败 ${health.failures} 拍)`);
        }
      } catch (e) {
        /* 位置缓存没刷新:居民冻结在最后一次成功读数上。内核内部可能已经走了半拍,恢复后的下一次 `refresh` 会对齐。 */
        health.failures += 1;
        health.lastError = e instanceof Error ? e.message : String(e);
        retrySkip = NPC_STORE_RETRY_TICKS;
        if (!health.failing) {
          health.failing = true;
          console.warn(`[npc_live] 居民库出错,居民冻结在最后位置并每 ${NPC_STORE_RETRY_TICKS} 拍重试:${health.lastError}`);
        }
      }
      /* 繁衍调度者与内核写同一个库:本拍内核没出错才驱动它(故障态里连同「跳过的拍」一起不驱动)。它自己永不外抛。 */
      if (driver !== null && !health.failing) driver.tick();
    },
    positions(): NpcLivePosition[] {
      return cache.map((p) => ({ ...p }));
    },
    nearestTo(x: number, y: number, radius: number): NpcLivePosition | null {
      return nearestIn(cache, x, y, radius);
    },
    wirePositions(): NpcLivePosition[] {
      return wireCache.map((p) => ({ ...p }));
    },
    nearestWire(x: number, y: number, radius: number): NpcLivePosition | null {
      return nearestIn(wireCache, x, y, radius);
    },
    engage(npcId: string): boolean {
      if (nativeChildMealHeld || nativeAdultFinalBiteHeld || nativeMarkedJamRootHeld) return false;
      // 普通文件房最后一拍已失败时，不把展示缓存或半拍位置当成原成年居民当前可驻足的身体。
      if (ordinaryFile && health.failing && sim.activeBodyOf(npcId)?.stage === 'ADULT') return false;
      /* 用本层自己数的钟:与 `tick` 喂给内核的是同一条时间线(不读墙上时钟,保持确定性)。
         先问原居民内核,再问孩子内核:搭话成功的孩子也原地站住 `NPC_TALK_HOLD_MS`(内核既有逻辑)。
         没入册走动的孩子(超名额站桩)两个内核都不认,回 false。 */
      return sim.engage(npcId, clockMs) || kidSim.engage(npcId, clockMs);
    },
    stateHash(): string {
      return sim.stateHash();
    },
    stats(): NpcSimStats {
      return structuredClone(sim.stats());
    },
    inventoryOf(npcId: string): ItemStack[] {
      return store.npcItems(npcId).map((s) => ({ itemId: s.itemId, count: s.count }));
    },
    livingStore(): LivingWorldStore {
      return store;
    },
    storeHealth(): NpcStoreHealth {
      return { ...health };
    },
    harvestReservations(): HarvestReservation[] {
      return scanner === null ? [] : scanner.reservations();
    },
    huntReservations(): HuntReservation[] {
      return hunter === null ? [] : hunter.reservations();
    },
    flush(): void {
      if (nativeJamWriteHeld) throw Error('Original native jam writer held; cannot flush NPCs');
      if(nativeMarkedJamRootHeld||sim.hasUnconfirmedOriginalMarkedJam?.(roomId)===true)
        throw Error('Original native marked jam held; cannot flush uncertain materials/progress');
      if(sim.hasUnconfirmedOriginalMarkedApprentice?.(roomId)===true)
        throw Error('Original marked apprentice held; cannot flush uncertain progress');
      if (nativeAdultFinalBiteHeld || sim.hasUnconfirmedOriginalAdultFinalBite?.(roomId) === true)
        throw Error('Original native adult final bite held; cannot flush an uncertain brain');
      if (nativeChildMealHeld || kidSim.hasUnconfirmedOriginalChildMeal?.(roomId) === true)
        throw Error('Original native child meal held; cannot flush an uncertain brain');
      sim.flush(clockMs);
      /* 孩子内核也要终存:没有孩子入册时 `agents` 为空,这一步什么都不写。 */
      kidSim.flush(clockMs);
    },
    breedStats(): BreedDriverStats | null {
      return driver === null ? null : driver.stats();
    },
  };
  if (persistentStore) nativeSources.set(live, {
    roomId, world, store: persistentStore,
    lastStepFrame: () => lastStepFrame,
    bodyOf(npcId) {
      if (health.failing) return null;
      const original = sim.activeBodyOf(npcId);
      const younger = kidRoster.has(npcId) ? kidSim.activeBodyOf(npcId) : null;
      return original && younger ? null : original ?? younger;
    },
    hotAdultBirthBodyOf(npcId) {
      if (!ordinaryFile || nativeDialogue === undefined || health.failing || roster.has(npcId)) return null;
      return kidSim.hotAdultBirthBodyOf(roomId, npcId);
    },
    heldOriginalAdultMatchesWire(npcId,raw,x,y) {
      try {
        // Only the already selected original default incumbent core, its
        // own native adapter and attached World. A known hold must not ask
        // the fenced database for a new row or revive its old body.
        const current=()=>originalAdultFinalBiteSource && roomId==='play' &&
          componentConn===raw && craftConn===raw && craftPort===componentPort &&
          hotCraftStore.get(base)===componentPort && isBoundOrdinaryFileNpcRoom(base,roomId) &&
          isLazyLivingWorldStoreOf(base,raw) && hasOriginalNodeSqliteAdapter(raw) &&
          originalOrdinaryManagedSqlScope(raw)===null && craftOwner?.()===true &&
          roster.has(npcId) && !kidRoster.has(npcId);
        const held=()=>sim.hasUnconfirmedOriginalAdultFinalBite?.(roomId,npcId)===true ||
          sim.hasUnconfirmedOriginalMarkedApprentice?.(roomId,npcId)===true ||
          sim.hasUnconfirmedOriginalMarkedJam?.(roomId,npcId)===true;
        if(!Number.isFinite(x)||!Number.isFinite(y)||!current()||!held())return false;
        const pins=lastOriginalAdultWire,pin=pins?.get(npcId),cache=wireCache;
        if(!pin||pin.id!==npcId||pin.x!==x||pin.y!==y)return false;
        const displayed=cache.filter(p=>p.id===npcId);
        return displayed.length===1 && displayed[0]===pin && held() && current() &&
          lastOriginalAdultWire===pins && wireCache===cache;
      } catch { return false; }
    },
    bindCraftAttachment(current) {
      if (canReadHotCraft !== undefined && craftOwner === undefined) craftOwner = current;
    },
    hotAdultCraftOf(npcId) {
      if (canReadHotCraft === undefined || health.failing || roster.has(npcId) || !kidRoster.has(npcId)) return null;
      return kidSim.hotAdultCraftCompletionOf?.(roomId, npcId) ?? null;
    },
    ...(componentConn === undefined ? {} : {
      ordinaryComponentOf(npcId: string, inFrame: () => boolean): OrdinaryNativeComponentBasisView | null {
        try {
          const original = roster.has(npcId), younger = kidRoster.has(npcId);
          if (original === younger || nativeJamWriteHeld || health.failing || !inFrame() ||
              craftOwner?.() !== true || hotCraftStore.get(base) !== componentPort) return null;
          const brain = original ? sim : kidSim;
          const body = brain.pinOriginalOrdinaryComponentBody?.(npcId);
          if (!body) return null;
          const current = () => !nativeJamWriteHeld && !health.failing && inFrame() &&
            craftOwner?.() === true && hotCraftStore.get(base) === componentPort &&
            roster.has(npcId) === original && kidRoster.has(npcId) === younger && body.current();
          if (!current()) return null;
          const components = readOriginalOrdinaryComponentBasis(base, componentConn, body.stamp, body.stage);
          return components && current() ? Object.freeze({ npcId, stage: body.stage, components }) : null;
        } catch { return null; }
      },
      ordinaryComponentFamilyOf(npcId: string, inFrame: () => boolean): OrdinaryNativeComponentFamilyBasisView | null {
        try {
          const original = roster.has(npcId), younger = kidRoster.has(npcId);
          if (original === younger || nativeJamWriteHeld || health.failing || !inFrame() ||
              craftOwner?.() !== true || hotCraftStore.get(base) !== componentPort) return null;
          const brain = original ? sim : kidSim;
          const body = brain.pinOriginalOrdinaryComponentBody?.(npcId);
          if (!body) return null;
          const current = () => !nativeJamWriteHeld && !health.failing && inFrame() &&
            craftOwner?.() === true && hotCraftStore.get(base) === componentPort &&
            roster.has(npcId) === original && kidRoster.has(npcId) === younger && body.current();
          if (!current()) return null;
          const family = readOriginalOrdinaryComponentFamilyBasis(base, componentConn, body.stamp, body.stage);
          return family && current() ? Object.freeze({ npcId, stage: body.stage, family }) : null;
        } catch { return null; }
      },
    }),
  });
  return live;
}

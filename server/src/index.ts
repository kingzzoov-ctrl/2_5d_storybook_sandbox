/**
 * 生产装配入口 —— 本仓**唯一**的「把世界装进房间」的地方。
 *
 * ## 为什么需要这个文件(task-57 的根因)
 *
 * `RoomRuntime` 有一个可选契约字段 `worldSaveHost`(见 `./net/room.ts` 的
 * `WorldSaveHost` 接口)。实测它在本文件出现之前的状况:
 *
 * ```
 * server/src/** 里 `worldSaveHost = ...` 赋值:**0 处**
 * 全部 6 处赋值在:scripts/_us2_*.ts (5) + tests/WS-FND-02.test.ts (1)
 * ⇒ 运行期恒为 null ⇒ room.ts 里所有 `if (this.worldSaveHost)` 整段不进
 * ⇒ 「世界状态低频落盘」与「等级投影」运行期从不发生
 * ```
 *
 * 而这**不是**「忘了接一行」:契约、字段、构造参数(`RoomRuntimeOptions.host`)
 * 全都齐备,**只差有人真的构造它**。没有人构造,就没有任何东西会报错 ——
 * `worldSaveHost` 是结构化接口 + 装配处用了 `?? null` ⇒ 漏掉是**静默**的。
 *
 * 这是本仓「测试全绿 + 生产零消费」家族的第 9 例,也是前 8 例共同的形状:
 * **检验的是「类能不能工作」,而不是「生产里它被装上了没有」。**
 *
 * ## 本文件的定位:装配的**单一定义点**
 *
 * ⚠️ 关键纪律:`assemble()` 产出的 `rtOpts` 与 `NetPersistRoom.onCreate` 里
 * 构造的那一份**是同一份记录**,见 `./net/room.colyseus.ts` 的 `rtOpts` 字面量
 * (在那里的行号会漂移,以字段名为准,共 9 个):
 *
 * ```
 *   roomId / ownerId / clock / name / accessMode /
 *   passwordHash / maxPlayers / worldSeed / host
 * ```
 *
 * **两边字段必须逐一对齐**。若在此处新增字段而不改房间那一份(或反之),
 * 会出现**两份装配并存** —— 那正是第 9 例的成因,不是它的解法。
 *
 * ## 为什么不直接 import `./net/room.colyseus.ts`
 *
 * 它**当前无法被 Node 加载**,有两个独立原因(均已实测):
 *
 * 1. 命名导入自 CommonJS:`import { Room, Client } from 'colyseus'` →
 *    `SyntaxError: Named export 'Client' not found.`
 * 2. 传递依赖 `./net/schema.colyseus.ts` 含 **44** 处 `@type` 装饰器
 *    (Colyseus 运行时必需,而 Node strip-only 无法擦除装饰器)
 *
 * ⇒ 本入口**刻意只装到 `RoomRuntime` 这一层**,不依赖 Colyseus 包。
 *   于是「世界被装进运行时」这件事今天就能被**加载、构造、断言**。
 *
 * ## ⚠️ 但「本文件能装」≠「生产链装上了」——本仓有**两条**装配路径(task-76)
 *
 * 本文件是 **A 路**;另一条是 **B 路**:`./net/room.colyseus.ts` 的 `onCreate`。
 * 两者各写一份 `rtOpts`、各自 `new RoomRuntime(...)` —— **「两条路」这一点没变**。
 *
 * ```
 * A 路 本文件 assemble()             rtOpts.host = host          ★ 已接上
 * B 路 room.colyseus.ts:onCreate()   rtOpts.host = resolveRoomHost(this.deps)
 *                                    无 deps / 无 host 键 ⇒ createHost()
 *                                    显式 `host: null`   ⇒ 保持 null(负对照入口)
 * ```
 *
 * ★ 2026-11-14:**B 路也接上了**。此前那行是 `this.deps?.host ?? null`,而 `deps`
 *   只由 `withDeps()` 注入、调用点 0 处 ⇒ 「B 路 host 恒为 null」成立。
 *   但**解法原本想错了**:缺的不是注入者,是**没人构造** ——
 *   而 `createHost()` 就在本文件里,且本文件不依赖 Colyseus
 *   ⇒ `room.colyseus.ts` 可以**单向** import 本文件。这就是本轮的修法。
 *
 * ⚠️ 所以「生产装配路径已存在 / host 不再是恒 null」这句现在对**两条路都成立**,
 *   但**仍必须带口径**:它们是**两条**路径,不是一条(各自构造一份 `RoomRuntime`)。
 *   `tests/WS-FND-12-wiring-paths.test.ts` 把这一点变成断言 —— 想合成一句就会红。
 *
 * ⚠️ 而**反方向**仍然不许:本文件一旦 import `./net/room.colyseus.ts`
 *   (**任何**形式,哪怕只为复用装配),本文件立刻变成**不可加载**(实测,见下节第 2 条),
 *   而它是 `PROD_ENTRIES` 成员 ⇒ 门禁的「入口可加载性」当场红。
 *   ⇒ 可行方向**只有** `room.colyseus.ts → 本文件` 这一条;那正是本轮用的方向。
 *
 * ## 为什么不直接 import `./net/room.colyseus.ts`
 *
 * 它**当前无法被 Node 加载**,有两个独立原因(均已实测):
 *
 * 1. 命名导入自 CommonJS:`import { Room, Client } from 'colyseus'` →
 *    `SyntaxError: Named export 'Client' not found.`
 * 2. 传递依赖 `./net/schema.colyseus.ts` 含 **44** 处 `@type` 装饰器
 *    (Colyseus 运行时必需,而 Node strip-only 无法擦除装饰器)
 *
 * ★ task-76 实测(把第 2 条从「据说」变成「量过」):构造一个只做
 *   `import './server/src/net/room.colyseus.ts'` 的临时模块,用 `verify.ts`
 *   `entryLoadable()` **同一判据**跑子进程:
 * ```
 * 基线 index.ts 本身            ⇒ ✓ 可加载
 * 闭包里多一个 room.colyseus.ts ⇒ ★ SyntaxError: Invalid or unexpected token
 * ```
 *   ⇒ 即「不可加载」这件事**会经由 import 边传染给 A 路**,不是只影响 B 路自己。
 *
 * ## 可擦除语法铁律(本仓)
 *
 * 禁 `enum` / 构造参数属性 / `namespace` / 装饰器;相对 import **必须带 `.ts`**。
 * 本文件遵守上述全部约束,由 `scripts/verify.ts` 的「可擦除语法」一节守着。
 */

import { WorldSim, bindOrdinaryV1BasicWhiffGuard, bindOrdinaryV1ProgressionRead, bindOrdinaryV1TouchReviveContinuity,
  bindOriginalOrdinaryValleyCrabPinch,bindOriginalOrdinaryNativeAutoSoil,bindOriginalOrdinarySpawnLightGrid,
  bindOriginalOrdinaryTerrainGenerationWorld } from './sim/world_sim.ts';
/* ★ D-06:归档口要接给世界 —— 只 import **类型**与那一个写入函数;
   世界的归档回执形状(`WorldArchiveReceipt`)与 `repo.ts` 的
   `WorldArchiveSummary` 由下面 `makeArchiveSink` 的**字段搬运**对齐
   (对接错误 = 编译期红,而不是运行期一个空 id)。 */
import type { WorldArchiveRequest, WorldArchiveReceipt, WorldArchiveSink } from './sim/world_sim.ts';
/* ★ w85:设计过的世界。放在这里而不是 `net/room.ts`:装配层是**唯一**知道
   「本房间的世界该长什么样」的地方(与 `restoreWorldFromDb` 同处一地 ——
   盖图与读档的**顺序**是语义的一部分,分开写迟早漂移)。
   ⚠️ 文件在 `shared/**` 而不是 `server/**`:客户端要画**同一张图**
   (`client/src/stage/design_world.ts`),而客户端不许 import server。 */
import { applyWorldDesign, DESIGN_CENTER } from '../../shared/world/design.ts';
import {
  overworld, overworldCell, REGION_DEFS, REGION_SEA, SPAWN_POINT, TOWN_RADIUS, WORLD_CENTER, WORLD_SIZE,
} from '../../shared/world/overworld.ts';
import { setActiveNpcs } from './npc/defs.ts';
import { OVERWORLD_NPCS } from './npc/overworld_npcs.ts';
import { STORY_NPCS, STORY_NPC_SPOTS } from './npc/story_npcs.ts';
import { STORY_QUESTS } from './npc/story_quest_data.ts';
import { setStoryWiring } from './npc/story_wiring.ts';
import { bindNativeNpcPresence, bindOrdinaryHotCraftRead, createNpcLive } from './npc/npc_live.ts';
import { bindOrdinaryBirthColourRoom, bindOrdinaryBornArchive, isBoundOrdinaryFileNpcRoom } from './npc/npc_breed.ts';
import { breedChildDef, listBredChildDialogue } from './npc/breed_driver.ts';
import type { BreedChildDialogue, BreedDriverOptions } from './npc/breed_driver.ts';
import { addScore, partyStateOf } from './net/actions/start_party.ts';
import { scoreOfPartyEvent } from './party/scoring.ts';
import { sleepStateOf } from './net/actions/sleep.ts';
import { setTownRadiusProvider } from './mobs/spawner.ts';
import { planCamps } from './mobs/camps.ts';
/* ★ w97:主线订阅器 —— 见下方装配处那条长注释(为什么必须有人调、以及 rebuildWorld 的缺口)。 */
import { attachMainline } from './quests/mainline_wiring.ts';
import { createBountyService } from './quests/bounty_pump.ts';
import { questIdPrefix } from './quests/dynamic_quest.ts';
import { bindOrdinaryV1LegacyBuyHold } from './net/actions/buy_item.ts';
import { SETTLEMENT_LEDGER_CAPACITY } from './systems/idempotency.ts';
import { COIN_ITEM_ID } from '../../shared/constants/items.ts';
import { prepareOriginalNativeDepotCold,pinOriginalNativeDepotTerrainRoot,type OriginalNativeDepotTerrain } from './net/original_native_depot_cold.ts';
import { mountOriginalTownStorageGeneration } from './net/original_town_storage_generation.ts';
import { bindOrdinaryV1FlourBatch } from './net/actions/craft.ts';
import { bindOrdinaryV1LiveAdultPlacement, bindOrdinaryV1ObjectOnlyPlacement } from './net/actions/material.ts';
import { bindOrdinaryV1PolePrankNoop } from './net/actions/use_item.ts';
import { bindOrdinaryV1LightPlateHold } from './net/actions/place_automation.ts';
import { bindExplicitMemoryV1BrickGallerySource, bindOrdinaryV1FixedAlchemyLedgerHold } from './net/actions/use_alchemy_furnace.ts';
import { townSafeRadiusProvider } from './net/actions/modify_town.ts';
import { attachStoryWitness, bindOrdinaryV1HotAdultTalkEnd, bindOrdinaryV1NpcLedgerScope } from './net/actions/npc_talk.ts';
import { RoomRuntime, bindOrdinaryV1FinaleTownReturn, bindOrdinaryV1PickupFullRead, bindOriginalOrdinaryTerrainGenerationRoom,
  type RoomRuntimeOptions, type WorldSaveHost } from './net/room.ts';
import { AccessMode, RoomStatus, archiveWorldSnapshot, createUser, getUser,observePlayerLedger,peekItemTotalOf,
  unpackChunkBlob } from './db/repo.ts';
import type { DbLike } from './db/repo.ts';
/* ★ task-70:生产入口终于有了 `driver.sqlite.ts` 的**消费者**。
   接线前实测:`db/driver.sqlite.ts` 与 `db/memory_db.ts` 都只被**测试**引用
   (`memory_db` 由测试直接 new,`driver` 亦然)⇒ 生产跑起来永远纯内存
   ⇒ 与「读档恢复」直接冲突(没有库就没有档)。
   ⇒ 见 `AssembleDeps.dbPath` 与 `resolveDb`。 */
import { allocateFreshOriginalOrdinaryPlaySqlite, assertOrdinaryR2RegionalDb,claimMountedOriginalOrdinaryPlayWriter,
  isV1SwordNativeDb, openNodeSqlite, openPrivateSwordNodeSqlite,originalOrdinaryPlayFormationIsCurrent,
  hasOriginalNodeSqliteAdapter,SqliteDb,
  type FreshOriginalOrdinaryPlayAllocation,type OriginalOrdinaryPlayWriterView } from './db/driver.sqlite.ts';
import { bindOriginalOrdinaryPlayWriterRoom,originalOrdinaryPlayWriterRoom } from './net/original_ordinary_play_writer_mount.ts';
import { openSwordSourceWriter, type SwordSaveMode, type SwordSourceWriter } from './db/v1_sword_issues.ts';
import { createLazyLivingWorldStore } from './db/livingworld_lazy_store.ts';
/* ★ WS-FND-252:炼金服务的生产装配(配方库落 SQLite + LLM 走环境变量)。依赖方向 `index → alchemy`,
   alchemy 自己不 import `db/`:连接以结构类型传进去。 */
import { alchemySummary, assembleAlchemy, beginSqliteAlchemyShutdown, type AlchemyDrainReport } from './alchemy/assembly.ts';
import { AntiCheatRoom,InventoryReject,type Clock } from './net/anticheat.ts';
/* ★ owner 裁定 2026-11-20(自动存档):默认文件库**先建目录再开库** ——
   `node:sqlite` 的 `DatabaseSync(path)` 不会替调用方建父目录,而默认路径
   `./.data/world.db` 的父目录在全新克隆里并不存在(开库当场 ENOENT)。
   只 import 两个 `node:` 内建:模块加载期**不碰文件系统**(见文件末尾的
   `invokedDirectly`,以及 `tests/WS-FND-09` 的 FND9-11)。 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * **服务端默认存档文件**(owner 裁定 2026-11-20:像 Minecraft 一样自动保存)。
 *
 * ## 为什么是相对路径
 * `scripts/play.ts` 用 `process.cwd()` 解析它 ⇒ 在仓根跑 `npm run play`,
 * 存档就落在 `<仓根>/.data/world.db`(`*.db` 已在 `.gitignore` 里)。
 * 换目录跑 = 另一个世界,这是**刻意的**:「我这一局的档在哪」由启动目录回答,
 * 不需要额外的配置项去记。
 *
 * ## 为什么不是 `:memory:`
 * 内存库的存档在进程退出时**全部消失** —— 那正是 owner 这次裁定要修的东西
 * (「像 Minecraft 一样自动保存」的前提是**有地方存**)。内存模式保留为
 * **显式**选项(`--memory` / `AssembleDeps.memory`),不是默认值。
 */
export const DEFAULT_DB_PATH = '.data/world.db';

/** 装配一次世界 + 运行时所需的全部外部依赖。 */
/** 主世界里自然资源被采走后多久长回来(秒)。 */
export const OVERWORLD_REGROW_SEC = 120;

export interface AssembleDeps {
  /** 房间 id(落盘时用作主键)。 */
  roomId?: string;
  /** 房间归属者 id(权限判定用)。 */
  ownerId?: string;
  /** 注入时钟;省略则用 `Date.now()`。测试应传 `fixedClock` 以消除时间不确定性。 */
  clock?: Clock;
  /** 数据库;`null` = 纯内存(测试默认)。 */
  db?: DbLike | null;
  /**
   * ★ D-06:**世界归档口**(重置时把旧世界写成一份可回滚快照行)。
   *
   * 缺省时由 `db` **派生**(见下面的 `makeArchiveSink`):给了库就有归档能力,
   * 没给库就是"没有库"(重置会如实回 `archiveError`)。
   *
   * 显式注入这一条存在两个用途:
   *   1 **负对照**:`tests/WS-FND-62` 注入一个抛错的 sink,证明"归档失败
   *      ⇒ `applied` 仍是 true + `archiveError` 非空"。没有这个口就只能在
   *      测试里手动改装配后的对象 —— 而本仓的纪律是"别让测试手动装"。
   *   2 将来的网关/对象存储实现:归档不一定落在 SQLite 上。
   */
  archiveSink?: WorldArchiveSink | null;
  /**
   * SQLite 存档文件路径。**给出它就自动开真库**(task-70)。
   *
   * ## 为什么需要这个字段(而不是让调用方自己 `new SqliteDb(...)`)
   *
   * 实测:`db/driver.sqlite.ts` 与 `db/memory_db.ts` 在**生产入口里零消费者** ——
   * 两者都是「按 `DbLike` 结构化类型注入」的设计,而**注入点只有测试**。
   * ⇒ 表现为:生产路径跑起来永远是**纯内存**,重启即丢档,
   *   而这与「读档恢复」直接冲突(没有库就没有档)。
   * ⇒ 故这里给一个**生产入口自己开库**的路径。
   *
   * ## 与 `db` 的关系:`db` 优先
   *
   * `deps.db` 显式给了就用它(测试要注内存库);否则若给了 `dbPath` 就开真库;
   * 两者都没有 ⇒ `null`(纯内存,现状不变)。
   * ⇒ 顺序是「**显式注入 > 显式内存模式 > 文件路径 > 环境变量 > 默认文件库**」,不猜。
   *
   * ⚠️ 最后那一段(默认文件库)**只在服务端入口 `createServer()` 生效**,
   *   `assemble()` / `resolveAssembly()` 的零参默认仍是 `null`:
   *   `tests/WS-FND-37` 把「零参默认 = null」钉成 **B 路/A 路一致性**的判据,
   *   在那条判据改写之前,把默认值下沉到 `resolveDb` 会让两条既有断言变红。
   *   ⇒ 裁决落在**入口**(知道自己在跑服务的那一层),而不是解析器 —— 见 `createServer`。
   */
  dbPath?: string;
  /**
   * ★ **显式内存模式**(owner 裁定 2026-11-20):`true` = 不落盘,进程退出即丢。
   *
   * 存在的理由:自动存档成为默认之后,「我不想在磁盘上留东西」必须有**一条明确
   * 的声明路径**,而不是靠「忘了配路径」。CLI 侧对应 `node scripts/play.ts --memory`。
   *
   * 优先级:它只输给显式的 `db`(注对象时调用方自己负责语义),
   * 但**赢过** `dbPath` / `PI_DB_PATH` / 默认文件库 —— 显式关掉就是关掉,
   * 不许被环境变量静默推翻(与 `db: null` 的负对照同一纪律)。
   */
  memory?: boolean;
  /**
   * ★ WS-FND-252:炼金 LLM 的环境变量(`ALCHEMY_LLM_BASE_URL` / `ALCHEMY_LLM_MODEL` / `ALCHEMY_LLM_API_KEY`,可选 `ALCHEMY_LLM_TIMEOUT_MS`)。
   * 缺省读 `process.env`;测试传字面量,免得环境里碰巧有这些变量时套件去外呼。三个必需项缺任一 ⇒ Stub(不外呼;新组合的炼金明确失败、不扣料,G73)。
   */
  alchemyEnv?: Readonly<Record<string, string | undefined>>;
  /** 世界边长(格),直接透传给 `WorldSim`。 */
  sizeCells?: number;
  /** 模拟随机流;注入后同种子完全可复现(测试用)。 */
  rng?: () => number;
  /** 战斗随机流(与 `rng` 独立,见 `WorldSim` 的 `combatRng` 注释)。 */
  combatRng?: () => number;
  /** 是否生成野生动物(不传 = `WorldSim` 自己的默认)。 */
  mobs?: boolean;
  /**
   * 世界群系(刷怪配表 `BIOME_SPAWN` 的键)。不传 = `WorldSim` 自己的默认 `MEADOW`。
   * 本仓没有每格群系,见 `WorldSim.biomeName` 的注释。
   */
  /**
   * ★ 2026-11-26(w85):**盖上设计过的世界**(`server/src/world/design.ts`)。
   *
   * 不传 / `false` ⇒ **一格都不铺**,与改前逐字不变(世界是空的)。
   * 传 `true`    ⇒ 在 `restoreWorldFromDb` **之前**盖 192×192 的设计图
   * (11 个区 / 环形主干道 + 四条主路 / 跨海栈桥 / 地标)。
   *
   * ⚠️ 为什么必须**在读档之前**:读档的语义是「库里有的块覆盖、缺的块按新世界
   * 默认格」⇒ 先盖设计图,存档里玩家改过的地形才盖得住它。反过来就变成
   * 「每次开服都把玩家动过的地图推平」—— 那种缺陷只在**重启之后**才看得见。
   */
  design?: boolean;
  /**
   * 主世界(`shared/world/overworld.ts`,512×512 的晨曦群岛)。给了它:
   * 边长固定为 512,地形碰撞、围绕玩家刷怪、资源再生一并打开,NPC 名册换成主世界那 19 位,
   * 出生点在镇广场。与 `design` 互斥(两个都给以本项为准)。
   */
  overworld?: boolean;
  biome?: string;
  /** 房间名与准入方式,与 `NetPersistRoom.onCreate` 的同名字段一一对应。 */
  name?: string;
  accessMode?: AccessMode;
  passwordHash?: string | null;
  maxPlayers?: number;
  /**
   * 世界随机种子 —— **房间参数**,由 `rtOpts` 承载,不传给 `WorldSim`。
   *
   * ## 本字段是 task-76 补上的,补的是一个**静默失效**
   *
   * 接线前的实测:`assemble()` 的 `rtOpts` 里写着 `worldSeed: deps.worldSeed`(L174),
   * 而 `AssembleDeps` **没有** `worldSeed` 这个键。两个后果:
   *
   * ```
   * 1 类型层:`tsc --noEmit` 报 TS2339 `Property 'worldSeed' does not exist`
   *    ⇒ 但本仓用 Node 原生类型擦除,**不做类型检查** ⇒ 这条错误从不生效;
   * 2 运行层:调用方传 `assemble({ worldSeed: 7 })`,那 7 **确实**流进了
   *    `rtOpts.worldSeed` —— 因为对象字面量的键在运行期不看类型。
   * ```
   *
   * ⇒ 这不是「坏了」,而是「**类型与实现不一致**」:类型说没有,实现说有,
   *   于是任何**按类型**书写的调用方(以及 IDE 补全)都不会想到可以传种子,
   *   而 `tests/WS-FND-09-wiring.test.ts` 的 FND9-9 一直在传 —— 它踩得到,
   *   只是因为传的是**多余键**,类型擦除后无害。
   * ⇒ 补上声明后,类型与实现一致;这条也是「类型擦除仓里,类型错误
   *   只能靠 `npm run typecheck`(可选步骤)发现」的一个实例。
   */
  worldSeed?: number;
}

/** `assemble()` 的产物。`rtOpts` 可直接喂给 `new RoomRuntime(...)`。 */
export interface Assembled {
  /** 构造出来的世界存档源(结构化满足 `WorldSaveHost`)。 */
  host: WorldSaveHost;
  /** 房间运行时的构造参数 —— 与房间那一份**同一份记录**。 */
  rtOpts: RoomRuntimeOptions;
  /** 已装配好的运行时(测试与 `createServer` 都用它)。 */
  runtime: RoomRuntime;
  /**
   * 居民库终存口(优雅关服时传给 `shutdownServer` 的第 4 参,在 `runtime.close()` 之前调)。
   * 没有居民库的装配(设计图 / 空世界)⇒ 恒为可调用的空函数,调用方不必判空。抛错原样冒出,由停机序列记进回执。
   */
  npcFlush: () => void;
}

/**
 * `createHost()` 的返回形状不能改(`net/room.colyseus.ts` 的 `resolveRoomHost()` 也调它),
 * 所以居民终存口按「世界对象 → 口」登记在模块内,`assemble()` 查表后放进 `Assembled`。
 */
const npcFlushOf = new WeakMap<object, () => void>();
// Same actual native terrain read, never exposed as a new assembly option.
const originalDepotTerrainOf = new WeakMap<WorldSim,OriginalNativeDepotTerrain>();
type OrdinaryTerrainAssemblyRead = Readonly<{
  db: DbLike | null; authored: WorldSim['grid']; restored: ReturnType<WorldSim['restoreWorldFromDb']>;
}>;
const ordinaryTerrainAssemblyReads = new WeakMap<WorldSim, OrdinaryTerrainAssemblyRead>();

/** Positive exact native packed-page readback. No missing row or failed
 * restore turns into a display blank. Sparse checkpoint readback is allowed
 * only immediately after the live, accepted reset: old cold saves do not
 * carry an independent sparse membership witness. */
function ordinaryTerrainReadback512(db: SqliteDb, host: WorldSim, grid: WorldSim['grid'],
  pin: NonNullable<ReturnType<typeof pinOriginalNativeDepotTerrainRoot>>, requireFull: boolean): boolean {
  try {
    const current = () => host.roomId === 'play' && host.sizeCells === 512 && host.grid === grid &&
      db.connection() === pin.raw && pin.stillTerrainRead();
    if (!current() || grid.chunks.size > 1024 || (requireFull && grid.chunks.size !== 1024)) return false;
    const frame = host.frame, seed = host.worldSeed;
    const state = pin.raw.all('SELECT room_id,size_cells,seed,frame FROM main.room_world_state WHERE room_id=? LIMIT 2', ['play']);
    const row = state[0];
    if (state.length !== 1 || !row || row.room_id !== 'play' || row.size_cells !== 512 ||
        row.seed !== seed || row.frame !== frame) return false;
    const rows = pin.raw.all('SELECT chunk_x,chunk_y,tiles_blob FROM main.room_chunks WHERE room_id=? LIMIT 1025', ['play']);
    if (rows.length !== grid.chunks.size) return false;
    const seen = new Set<number>();
    for (const { chunk_x: x, chunk_y: y, tiles_blob: blob } of rows) {
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y) ||
          x < 0 || x >= 32 || y < 0 || y >= 32 || seen.has(y * 32 + x) || !(blob instanceof Uint8Array)) return false;
      const chunk = grid.getChunk(x, y);
      if (chunk === undefined || chunk.cx !== x || chunk.cy !== y || chunk.cells.length !== 256) return false;
      const tiles = unpackChunkBlob(blob);
      for (let index = 0; index < 256; index += 1) if (tiles[index] !== chunk.cells[index]) return false;
      seen.add(y * 32 + x);
    }
    return current() && host.frame === frame && host.worldSeed === seed && grid.chunks.size === rows.length;
  } catch { return false; }
}

function ordinaryTerrainFreshFile512(db: SqliteDb, host: WorldSim, read: OrdinaryTerrainAssemblyRead,
  pin: NonNullable<ReturnType<typeof pinOriginalNativeDepotTerrainRoot>>): boolean {
  try {
    if (read.db !== db || read.restored.applied || read.restored.reason !== 'no-save' ||
        host.grid !== read.authored || host.grid.chunks.size !== 1024 || db.connection() !== pin.raw || !pin.current()) return false;
    const raw = pin.raw;
    if (raw.get('SELECT 1 FROM main.room_chunks WHERE room_id=? LIMIT 1', ['play']) !== undefined ||
        raw.get('SELECT 1 FROM main.room_players WHERE room_id=? LIMIT 1', ['play']) !== undefined) return false;
    const rooms = raw.all('SELECT world_tick,saved_at FROM main.rooms WHERE id=? LIMIT 2', ['play']);
    if (rooms.length !== 1 || rooms[0]?.world_tick !== 0 || rooms[0]?.saved_at !== null) return false;
    const catalog = raw.all("SELECT type,name FROM main.sqlite_schema WHERE name COLLATE NOCASE='room_world_state' LIMIT 2", []);
    if (catalog.length > 1 || (catalog.length === 1 && (catalog[0]?.type !== 'table' ||
        catalog[0]?.name !== 'room_world_state' ||
        raw.get('SELECT 1 FROM main.room_world_state WHERE room_id=? LIMIT 1', ['play']) !== undefined))) return false;
    return pin.current() && host.grid === read.authored;
  } catch { return false; }
}

/**
 * 构造世界存档源。
 *
 * 返回类型**显式写成 `WorldSaveHost`**(而不是 `WorldSim`):这样若 `WorldSim`
 * 哪天丢了 `saveToDb` / `attackMobAuthorized` / `levelOf` 中任何一个,
 * **本文件编译期就会报错**,而不是等到运行期在房间的 `if (host === null)` 里静默跳过。
 * ⇒ 让「契约被满足」成为编译期事实,而不是注释里的承诺。
 *
 * ⚠️ 但这条纪律的**代价**在 task-70 实测到了,值得写在这里:
 * `WorldSaveHost` 里**可选**(`?`)的成员,若 `WorldSim` 有而接口没声明,
 * 就会被**结构化裁掉** —— 即 `const h: WorldSaveHost = sim` 之后
 * `h.<该方法>` 在类型上**不存在**,而运行期它在。
 * ⇒ 本仓形态:「**能力存在而通路缺失**」(与陷阱 89 同族)。
 * ⇒ 故新增任何 `WorldSim` 能力并打算让房间用时,**必须同时**在
 *    `WorldSaveHost` 里声明,否则这行 `return sim` 会把它悄悄藏起来。
 */

/**
 * 把**世界侧读口**装到 host 上(全部注入的**唯一**落点)。
 *
 * ## 为什么必须是"唯一落点"(这条是审查抓出来的真缺陷)
 *
 * 第一版把这几行写在 `assemble()` 里 ⇒ **生产(Colyseus)路径全空**:
 * `room.colyseus.ts` 走 `resolveRoomHost()` → `createHost()`,**不经过 `assemble()`**
 * ⇒ 赛局分数恒 0、`lastRoomEffects[].sleeping` 恒 0、城镇半径永远退回 24,
 * 而 `WS-FND-43/44/45` 三条套件**全绿**(它们都用 `assemble()`)。
 * 这正是本仓点名的「测试手动装、生产没装」形态。
 * ⇒ 装在这里:`createHost()` 是**两条路共同的**造世界入口。
 *
 * ⚠️ `roomId` 必须与运行时用的是**同一个值**;否则世界问的是**别人的**配置
 * (审查 A2:世界拿 `''`、运行时拿 `'room_main'` ⇒ 配置写在 `room_main`、
 * 世界去问 `''` 拿回出厂 24 —— 数值上恰好与"没配"相同,所以没有断言会红)。
 */
function wireHost(host: WorldSaveHost, roomId: string): void {
  /* 1 赛局计分:世界报告事实 → 规则换算 → `addScore`。 */
  const partyHost = host as unknown as {
    attachPartyScoreSink?: (fn: (ev: { kind: string; source?: string }) => void) => void;
  };
  partyHost.attachPartyScoreSink?.((ev) => {
    const st = partyStateOf(roomId);
    if (st === null) return; /* 没开局 ⇒ 不计分(没有"分数"这个对象) */
    if (ev.source === undefined || ev.source === '') return; /* 无归属 ⇒ 不猜谁得分 */
    const award = scoreOfPartyEvent(st.mode, ev);
    if (award.points > 0) addScore(roomId, ev.source, award.points);
  });

  /* 2 城镇配置 → 刷怪器(装配层是唯一同时认识两边的地方,依赖单向)。 */
  setTownRadiusProvider(townSafeRadiusProvider);

  /* 3 睡眠读口:只**读**事实,不改任何回血数值(平衡性是产品裁决,不是接线)。 */
  const sleepHost = host as unknown as { attachSleepSource?: (fn: (u: string) => boolean) => void };
  sleepHost.attachSleepSource?.((userId: string) => sleepStateOf(roomId, userId).sleeping);
}
/**
 * 把 `repo.archiveWorldSnapshot` 适配成世界侧的**归档口**(★ D-06)。
 *
 * 为什么适配住在装配层:`WorldSim` 的 `WorldArchiveRequest` 刻意不 import 存储层
 * 类型(见那边的注释),`repo.ts` 也不认识世界 —— 本文件是**唯一**同时认识两侧的
 * 地方 ⇒ 形状对齐在这里发生,**错了是编译期红**(`archived_at` 拼成 `archivedAt`
 * 会当场 `TS2339`),而不是运行期一个 `undefined` 混进回执。
 *
 * ⚠️ 只搬四个字段:回执要的是"可判定的句柄 + 可显示的摘要",
 * 把整个 `WorldArchiveWriteResult`(含 `pruned` / BLOB)摊给世界没有消费者,
 * 却会把存储层的形状泄漏进模拟层。
 */
function makeArchiveSink(db: DbLike): WorldArchiveSink {
  return (req: WorldArchiveRequest): WorldArchiveReceipt => {
    const r = archiveWorldSnapshot(db, {
      roomId: req.roomId,
      seed: req.seed,
      snapshot: req.snapshot,
      nowMs: req.nowMs,
      worldTick: req.worldTick,
      reason: req.reason,
    });
    const receipt: WorldArchiveReceipt = {
      id: r.archived.id,
      seed: r.archived.seed,
      archived_at: r.archived.archived_at,
      bytes: r.archived.bytes,
    };
    /* ★ B / D-19 第 5 条:**裁剪四件不许丢**。
       此前这里只搬四个字段,于是 `repo.archiveWorldSnapshot` 辛苦算出的
       `trim`(裁了几块 / 多少字节 / 为什么)在装配层**第一次**被丢掉,
       `WorldSim.archiveBeforeReset` 又会再丢一次 —— 结果是「归档成功了」
       与「归档是裁过的」在回执里完全一样,而回滚恰恰要读这个事实
       (`world/archive.ts:planRestore` 的 `missingChunks`)。

       映射是**逐字段原样搬运**:本层不重写原因文本、不算新的计数
       (`reason` / `rule` 都来自 `ArchiveTrimReport`,那是唯一事实源)。
       `status` 在这里恒为 `TRIMMED` —— 没裁过时 `r.trim` 是 `undefined`,
       键**直接缺席**(与 `WorldArchiveTrimReceipt` 的三态纪律一致)。 */
    if (r.trim !== undefined) {
      receipt.trim = {
        status: 'TRIMMED',
        droppedChunks: r.trim.droppedChunks,
        droppedBytes: r.trim.droppedBytes,
        reason: r.trim.reason,
        rule: r.trim.rule,
      };
    }
    return receipt;
  };
}

/**
 * @param db 本房间**正在用的**那个库(由 `assemble` / `resolveAssembly` 解析一次
 *           后传进来)。**不在这里调 `resolveDb`** —— 那会为同一个 `dbPath`
 *           开第二条连接,而 `:memory:` 下那会是**另一个库**:
 *           归档写进 A、房间读 B,于是"重置归档成功但列表里没有" —— 静默错。
 *           缺省 `null` ⇒ 世界没有归档口(重置**如实**回 `archiveError`)。
 */
export function createHost(
  deps: AssembleDeps = {},
  db: DbLike | null = null,
  ordinaryAssetTransactionActive?: (candidate: DbLike) => boolean | undefined,
  originalOrdinaryFormation?:FreshOriginalOrdinaryPlayAllocation,
): WorldSaveHost {
  /* ★ 房间号的**唯一**默认值:`createHost` 与 `assemble` 的 `rtOpts` 必须同源,
     否则世界与运行时问的是两个房间(A2)。 */
  const roomId = deps.roomId ?? 'room_main';
  /* ★ D-06 归档口:显式注入优先(`deps.archiveSink`),否则由**库**派生。
     `deps.db` 也认(调用方显式给了同一个库对象时,不必再传第二遍)。 */
  const archiveDb = db ?? deps.db ?? null;
  if(originalOrdinaryFormation===undefined)assertOrdinaryR2RegionalDb(archiveDb);
  else if(!(db instanceof SqliteDb)||roomId!=='play'||deps.db!==undefined||
      !originalOrdinaryPlayFormationIsCurrent(originalOrdinaryFormation,db,deps.ownerId??''))
    throw Error('Original ordinary play host has no confirmed new same-file formation');
  const archiveSink: WorldArchiveSink | null =
    deps.archiveSink ?? (archiveDb === null ? null : makeArchiveSink(archiveDb));
  /* ⚠️ `WorldSimOptions` 透传的口子见那边的 interface。**没有 `worldSeed`**:
     `worldSeed` 是**房间参数**(由 `rtOpts` 承载,见 `assemble()`),而世界侧
     对应的是 `seed`(随机流的**身份**,见 `WorldSimOptions.seed`)。
     ⇒ 两者**同源**但不共用一个名字:房间的 `worldSeed` 是「这一局的世界身份」,
     世界的 `seed` 是「这条随机流的身份」;装配层把它们接成同一个值
     (`seed: deps.worldSeed`),世界内部不再第二份推导。
     ★ 加 `biome` 的理由:本仓没有每格群系,「世界群系」只能是一个**显式选择**,
       而它是刷怪配表的键 ⇒ 不透传就等于让刷怪永远只走兜底。 */
  const ow = deps.overworld === true ? overworld() : null;
  const regionIdAt = (x: number, y: number): string | null => {
    if (ow === null || x < 0 || y < 0 || x >= ow.size || y >= ow.size) return null;
    const r = ow.region[y * ow.size + x]!;
    return r === REGION_SEA ? null : REGION_DEFS[r]!.id;
  };
  /* ★ WS-FND-252:炼金服务的生产装配。此前 `WorldSim` 缺省是内存配方库 + Stub,「首次合成之后路线固定」只在进程内成立。
     手里的库是 `SqliteDb` ⇒ 配方落进同一条连接(同一个文件、同一个事务域;`:memory:` 下另开连接会是另一个库);
     注入的 `MemoryDb` / `null`(内存模式)没有底层连接 ⇒ 内存配方库,与接线前逐位相同。装配本身零副作用(不建表)。 */
  const alchemyAssembly = assembleAlchemy({
    conn: archiveDb instanceof SqliteDb ? archiveDb.connection() : null,
    env: deps.alchemyEnv ?? process.env,
  });
  const sim = new WorldSim({
    ordinaryAssetTransactionActive,
    /* 键**总是出现**(与房间侧 rtOpts 同一纪律:不靠条件展开省键)。 */
    sizeCells: ow === null ? deps.sizeCells : WORLD_SIZE,
    ...(ow === null ? {} : {
      regionAt: regionIdAt,
      biomeAt: (x: number, y: number): string | null => {
        const r = ow.region[y * ow.size + x];
        return r === undefined || r === REGION_SEA || x < 0 || y < 0 || x >= ow.size ? null : REGION_DEFS[r]!.biome;
      },
      townCenter: { x: WORLD_CENTER, y: WORLD_CENTER },
      collision: true,
      /* 野怪住在营地里:玩家走近才刷、打死隔一阵才补、走远整营撤场(见 `mobs/camps.ts`)。
         取代此前「围着玩家 13..34 格现刷」—— 那样怪没有地盘,一级玩家刚出镇就被围殴
         (2026-11-27 真浏览器实测倒地复活 4 次,一只绵羊都没打到)。 */
      camps: planCamps(ow),
      /* 祭坛:祭品在自己群系的祭坛旁「使用」才能召出那个群系的 Boss(`WorldSim.useOffering`)。 */
      altars: ow.sites
        .filter((s) => s.kind === 'altar')
        .map((s) => ({ id: s.id, x: s.x, y: s.y, biome: REGION_DEFS.find((r) => r.id === s.region)!.biome })),
      soloRespawnSec: 5,
      respawnPoint: { x: SPAWN_POINT.x + 0.5, y: SPAWN_POINT.y + 0.5 },
      regrowSec: OVERWORLD_REGROW_SEC,
      nativeObjAt: (x: number, y: number): number => overworldCell(ow, x, y)?.obj ?? 0,
    }),
    rng: deps.rng,
    combatRng: deps.combatRng,
    /* ★ 2026-11-14:`mobs` 透传。此前这里只传 sizeCells/rng/combatRng ⇒
       `assemble()` 造出来的世界里**没有怪**,而 `applyAttack` 需要 mobId ⇒
       「能玩」这条路上打怪永远空转。启动器(`scripts/play.ts`)用它把世界填满。 */
    mobs: deps.mobs,
    /* ★ 2026-11-14:`biome` 透传。它与 `mobs` 是一对:不传 `mobs` 世界里没怪,
       不传 `biome` 刷怪只会走 `?? BIOME_SPAWN.MEADOW` 的兜底 ——
       而那个兜底**没有任何地方会显示出来**。 */
    biome: deps.biome,
    /* ★ 房间号透传给世界:刷怪要靠它去问「本房间的安全区半径」
       (`modify_town.ts` 的配置从此真的生效;没给 ⇒ 退回常量 24)。 */
    roomId,
    /* ★ D-06:世界的**种子身份**。没给 ⇒ 世界用它自己的默认 `0x5eed`
       (那确实就是它那条流的种子,如实记,不猜)。 */
    seed: deps.worldSeed,
    /* ★ D-06:归档口。`null` = 没有库 ⇒ 重置回 `archiveError`(如实)。 */
    archiveSink,
    /* ★ WS-FND-252:炼金服务(配方库落盘 + 真 LLM 客户端),见上面 `assembleAlchemy` 的注释。
       ★ WS-FND-248:`alchemyStore` 必须是 `alchemy` 背后的**同一个**配方库实例 ——
       世界靠它同步命中「已知路线」;只给 `alchemy` 不给它,世界就没有已知路线,每次都走异步 `forge()`。 */
    alchemy: alchemyAssembly.service,
    alchemyStore: alchemyAssembly.recipes,
  } as ConstructorParameters<typeof WorldSim>[0]);
  /* ★ WS-FND-164(B1 审计 P0):**库里有本房间的世界 ⇒ 读回来**,不按 seed 重生成。
   *
   * ## 为什么挂在这里
   * `createHost()` 是**两条路共同的**造世界入口(`assemble()` 与
   * `room.colyseus.ts` 的 `resolveRoomHost()`),读档必须和造世界同处一地 ——
   * 挂在其中一条路上,另一条路上的进程就会得到一张空地图,而那种缺陷不报错。
   *
   * ## 三态(都由宿主自己判定,这里不替它猜)
   * ```text
   * archiveDb === null  ⇒ 没有库 ⇒ 不读(applied:false, reason:'no-db')
   * 库里没有本房间存档   ⇒ 按 seed 新建(applied:false, reason:'no-save')
   * 库里有存档          ⇒ 逐块读回并重建(applied:true;缺的块按新世界默认格)
   * ```
   * 「读不回来」与「按 seed 新建」都是**正常路径**,所以这里不抛错;
   * 读档口自己会把块数 / 缺块 / 水位格数报出来(`restoreWorldFromDb` 的回执),
   * 需要断言的调用方直接读那个方法即可(它就在返回的 host 上)。
   *
   * ⚠️ 放在 `wireHost()` **之前**:`rebuildWorld` 会换掉世界子系统(地形 / 流体 /
   * 物理 / 生物),而 `wireHost` 挂的是与世代无关的接线(归档口 / 计分 sink /
   * 睡眠读口 / 城镇半径 provider)。先读档再接线 ⇒ 不存在"接线挂在已被换掉的对象上"。
   * `archiveDb` 是「本房间正在用的那个库」(名字来自 D-06,值 = `db ?? deps.db`)。 */
  /* ★ 2026-11-26(w85):设计图 —— **必须**在 `restoreWorldFromDb` 之前盖。
     理由见 `AssembleDeps.design` 的注释(读档只覆盖库里有的块)。 */
  if (ow !== null) {
    /* 主世界整张铺上去(与设计图同一条顺序纪律:先铺图,再读档,存档里改过的块才盖得住它)。 */
    for (let y = 0; y < ow.size; y += 1) {
      for (let x = 0; x < ow.size; x += 1) {
        const c = overworldCell(ow, x, y)!;
        sim.setCell(x, y, { elev: c.elev, base: c.base, floor: c.floor, obj: c.obj });
      }
    }
    /* ★ WS-FND-380 故事激活:名册并成 35 位(旧 19 在前,顺序决定下行帧顺序),差事表与站位表同处灌入。
       两个调用必须相邻:只并名册不灌表,新居民搭话没有差事可办;只灌表不并名册,`knownQuestIds` 只认「发布者与收话人都在名册里」的差事,
       存档读回会把新差事码当垃圾静默清掉。`createNpcLive` 仍只收 `OVERWORLD_NPCS`:新居民是静态站桩,
       活态内核的上限 `LIVING_NPC_MAX_ACTIVE = 24` 也装不下 35 位。 */
    setActiveNpcs([...OVERWORLD_NPCS, ...STORY_NPCS]);
    setStoryWiring({ table: STORY_QUESTS, spots: STORY_NPC_SPOTS });
  } else if (deps.design === true) applyWorldDesign(sim, { size: sim.sizeCells });
  // Pin the same physical native read before restoring actual terrain.
  // Own NPC schema creation later does not excuse a changed data_version.
  const depotTerrainRoot=roomId==='play'&&ow!==null&&archiveDb instanceof SqliteDb&&
    ordinaryAssetTransactionActive!==undefined?pinOriginalNativeDepotTerrainRoot(archiveDb):null;
  const authoredOrdinaryTerrain = roomId === 'play' && ow?.size === 512 && deps.design !== true &&
    deps.db === undefined && originalOrdinaryFormation === undefined ? sim.grid : null;
  const restoredTerrain=sim.restoreWorldFromDb(archiveDb, roomId);
  if (authoredOrdinaryTerrain !== null)
    ordinaryTerrainAssemblyReads.set(sim, { db: archiveDb, authored: authoredOrdinaryTerrain, restored: restoredTerrain });
  if(depotTerrainRoot!==null&&archiveDb instanceof SqliteDb&&depotTerrainRoot.stillTerrainRead())
    originalDepotTerrainOf.set(sim,Object.freeze({db:archiveDb,world:sim,grid:sim.grid,fluid:sim.fluid,
      restored:restoredTerrain,root:depotTerrainRoot}));
  if (ow !== null) bindOrdinaryV1ObjectOnlyPlacement(sim);
  if (ow !== null) bindOrdinaryV1PolePrankNoop(sim);
  wireHost(sim, roomId);
  /* 主世界的镇子比小地图大:安全区至少盖住整个镇区(房主把半径调得更大时以他的为准)。 */
  if (ow !== null) setTownRadiusProvider((id) => Math.max(TOWN_RADIUS, townSafeRadiusProvider(id)));

  /* ★ w97:**主线订阅**。`world_sim` 在六个成功点(采集/合成/放置/换区/击杀/Boss)把事件发到
     自己的 `bus` 上,这里把状态机挂上去 —— 不挂的话 `applyEvent` 永远不被调用,
     主线会**静静停在第一步**(没有任何报错,玩家也看不出)。
     ★ G27:`WorldSim.rebuildWorld()` 不再 `new EventBus()`,而是 `bus.reset()`(只清队列 / 日志 / 统计,
     **不清订阅**)⇒ 这里挂的订阅跨重置 / 读档存活,账本(订阅器闭包里的 `Map`)也不会被清,
     所以这一处只挂一次就够,不需要在换代时重挂(重挂会新建一份账本、清掉玩家已有进度)。
     返回值**不再丢弃**:账本在它的闭包里,交给世界(`attachMainlineView`)之后,房间才能经
     `mainlineOf` 把某玩家的进度读出来给 HUD。 */
  sim.attachMainlineView(attachMainline(sim.bus));
  attachStoryWitness(sim.bus, roomId);
  /* ★ WS-FND-222:主世界的居民会走动 —— 快脑内核(`npc/npc_live.ts`)接在世界的五个读口上,
     由 `tick()` 每快帧喂一次(内部量化成 8Hz);位置经 `npcWirePositions()` 进下行与对话判距。
     只接主世界:设计图 / 空世界的居民仍是静态表(判据 FND222-4 钉着)。
     种子 = 世界种子异或一个常量:居民的随机流与怪的随机流互不相关,同种子仍可复现。
     ★ WS-FND-255:手里的库是 `SqliteDb` ⇒ 居民的行与库存落进**同一个档案库**(惰性居民库 `db/livingworld_lazy_store.ts`:
       装配本身零副作用,第一次写居民才就地建七张表并登记 v7,所以 156 / 165 / 168 钉的库表数不受影响),
       重启后位置 / 等级 / 经验 / 库存接着用;注入的 `MemoryDb` / `null`(没有底层连接)⇒ 内存居民,
       与接线前逐位相同(进程重启后回到名册出生点)。世界重置(`rebuildWorld`)不动他们。
     ⚠️ 居民存档与世界存档**各走各的钟**:居民采集会真的拆世界格子,库存每次入账即时落居民库,而世界存档按自己的节奏落盘。
       进程被杀(没走 `close()` 的那次存档)后,世界回到上一次存档、居民库存不回滚 ⇒ 存档之后被采走的资源格会重新长出来,
       而居民已经收进库存的东西还在(2026-12-02 实测:崩溃序列下 55 格长回、居民多留 73 件;正常关服序列两边一致)。
       落库只改变了这件事的形态(接线之前是居民库存整体丢失),没有消掉它。
     ⚠️ 启动期居民库不可用(只读 / 损坏 / 迁移漂移 / I/O 错)⇒ 不拖垮装配:降级为内存居民并 `console.warn` 如实说明
       (这一轮居民不落盘;库修好后下次启动自然恢复)。运行期的库故障由 `createNpcLive` 的 tick 自己兜(见它的头注释)。 */
  if (ow !== null) {
    const npcSeed = (sim.worldSeed ^ 0x6e7063) >>> 0;
    let live: ReturnType<typeof createNpcLive>;
    let nativeNpcStore: ReturnType<typeof createLazyLivingWorldStore> | undefined;
    /* 繁衍出来的孩子:只进静态名册(对话认人靠 `npcById`、下行帧序都读它);会走动由 `createNpcLive` 里的孩子内核管(用户裁决「要让孩子走动」),
       位置经 `npcWirePositions()` 下行,搭话按内核里的**实时位置**判距(`npc_talk.ts#nearbyNpc` 的 `npcNearestWire`)。
       ★ WS-FND-600:孩子**不进站位表**。站位表是 WS-FND-360 为「活态内核不收新居民」加的静态兜底,孩子进了孩子内核之后,
       把床格写进去只剩副作用 —— 孩子走开后玩家站到空床格旁仍能搭上看不见的孩子(幽灵)。站位表只留 `STORY_NPC_SPOTS`。
       两个调用必须相邻、且每次都从「旧 35 位 + 全量孩子」重算(同 WS-FND-380 的纪律);启动与台词名册实际变化时共用这一个函数。
       `setStoryWiring` 保持多行写法:WS-FND-405 钉着启动期那一行单行字面恰出现一次。 */
    const applyRoster = (children: readonly BreedChildDialogue[]): void => {
      setActiveNpcs([...OVERWORLD_NPCS, ...STORY_NPCS, ...children.map(breedChildDef)]);
      setStoryWiring({
        table: STORY_QUESTS,
        spots: STORY_NPC_SPOTS,
      });
    };
    /* 繁衍调度者的世界读口:房间格集与 `rooms()` 按下标一一对应(先 `rooms()` 触发重算,再取同下标的格集)。 */
    const breedOptions: BreedDriverOptions = {
      houses: () => {
        const n = Math.min(sim.rooms().length, sim.lastRoomCells.length);
        return sim.lastRoomCells.slice(0, n);
      },
      objAt: (x, y) => sim.blockAt(x, y),
      nowMs: () => deps.clock?.nowMs() ?? Date.now(),
      /* NpcLive 仍用原 onRoster 入册。阶段变化只更新普通搭话名册，不调入册。 */
      onRoster: () => {},
      onDialogueRoster: applyRoster,
    };
    if (archiveDb instanceof SqliteDb) {
      /* ★ WS-FND-697:注入 `questIdPrefix`,动态任务持久计数(db/quest_counters.ts)的 `max_seq` 要它;
         db 层不 import quests 目录,约定只有 `dynamic_quest.ts` 这一个来源。 */
      const lazyStore = createLazyLivingWorldStore(archiveDb, () => deps.clock?.nowMs() ?? Date.now(), { questIdPrefix });
      try {
        let mainFile: unknown;
        try {
          mainFile = archiveDb.connection().all('PRAGMA database_list', []).find((row) => row.name === 'main')?.file;
        } catch {
          /* 文件身份无法核实时继续用旧骰，不因为这个读失败而降级居民库。 */
        }
        let nightClock: (() => boolean | null) | undefined;
        if (typeof mainFile === 'string' && mainFile.length > 0 && mainFile !== ':memory:') {
          bindOrdinaryBirthColourRoom(lazyStore, roomId);
          const birthArchiveConn = archiveDb.connection();
          if (deps.overworld === true && deps.design !== true && deps.db === undefined &&
              ordinaryAssetTransactionActive !== undefined && !isV1SwordNativeDb(archiveDb)) {
            bindOrdinaryBornArchive(lazyStore, roomId, birthArchiveConn,
              roomId === 'play' && originalOrdinaryFormation === undefined ? breedOptions.nowMs : undefined);
            bindOrdinaryHotCraftRead(lazyStore, roomId, birthArchiveConn);
          }
          const grid = sim.grid;
          // Use the same live night boundary as sensors and spawns; an old hook cannot keep a new world's watch.
          nightClock = () => sim.grid === grid && sim.roomId === roomId ? sim.isNightNow() : null;
        }
        live = createNpcLive(sim.npcLiveWorld(), OVERWORLD_NPCS, roomId, npcSeed, lazyStore, breedOptions, nightClock);
        /* 重启后不必等第一个调度周期:库里已有的孩子立刻进名册。 */
        applyRoster(listBredChildDialogue(lazyStore, roomId));
        if (isBoundOrdinaryFileNpcRoom(lazyStore, roomId)) nativeNpcStore = lazyStore;
      } catch (e) {
        console.warn(`[index] 居民库不可用,居民降级为内存存档(本次启动不落盘):${e instanceof Error ? e.message : String(e)}`);
        live = createNpcLive(sim.npcLiveWorld(), OVERWORLD_NPCS, roomId, npcSeed);
      }
    } else {
      live = createNpcLive(sim.npcLiveWorld(), OVERWORLD_NPCS, roomId, npcSeed);
    }
    sim.attachNpcLive(live);
    if (nativeNpcStore !== undefined) {
      const presence = bindNativeNpcPresence(live, sim, nativeNpcStore);
      if (presence !== null) {
        bindOrdinaryV1LiveAdultPlacement(sim, roomId, (gx, gy) => {
          const frame = sim.frame;
          // 只看同世代确实推进过的原成年居民，不取对话名册站位或孩子内核。
          return OVERWORLD_NPCS.some(({ id }) => {
            const body = presence.bodyOf(id, frame);
            return body?.stage === 'ADULT' && Math.floor(body.x) === gx && Math.floor(body.y) === gy;
          });
        });
        if (deps.overworld === true && deps.design !== true && deps.db === undefined &&
            archiveDb instanceof SqliteDb && ordinaryAssetTransactionActive !== undefined) {
          const conn = archiveDb.connection();
          const readTransaction = ordinaryAssetTransactionActive;
          bindOrdinaryV1HotAdultTalkEnd(sim, (talkRoomId, npcId, x, y) => {
            if (talkRoomId !== roomId || sim.roomId !== roomId) return false;
            // The old default incumbent may retain a passive wire point
            // while a genuine native operation is held. Do not query SQL
            // for this negative proof; the original retirement read below
            // remains a separate old path for a born adult.
            try {
              if (roomId==='play' && originalOrdinaryFormation===undefined &&
                  SqliteDb.prototype.connection.call(archiveDb)===conn &&
                  presence.heldOriginalAdultMatchesWire(npcId,sim.frame,conn,x,y)) return 'held-original-adult';
            } catch { /* Unknown held proof does not replace the old retirement path. */ }
            if (!presence.hotAdultBirthMatchesWire(npcId, sim.frame, x, y)) return false;
            try {
              if (readTransaction(archiveDb) !== false) return false;
              const archived = conn.get(
                'SELECT g.npc_id, g.room_id FROM main.npc_genealogy AS g ' +
                'WHERE g.npc_id = ? AND g.room_id = ? AND NOT EXISTS ' +
                '(SELECT 1 FROM main.npcs AS n WHERE n.npc_id = g.npc_id)',
                [npcId, roomId],
              );
              return archived !== undefined && archived.npc_id === npcId && archived.room_id === roomId &&
                readTransaction(archiveDb) === false;
            } catch {
              return false;
            }
          });
        }
      }
    }
    npcFlushOf.set(sim, () => live.flush());
    /* ★ WS-FND-267 悬赏板接线:与居民**同一个** store(`live.livingStore()`;三条装配路径都经它),
       时钟是墙钟口径(与惰性居民库同源),**不是**居民内核自己数的 clockMs —— 后者重启归零,
       已发布悬赏的 expiresAt 会变成「遥远的未来」永不过期。种子与居民的随机流互不相关。 */
    sim.attachBounty(createBountyService(
      live.livingStore(), roomId, (sim.worldSeed ^ 0x626f756e) >>> 0, () => deps.clock?.nowMs() ?? Date.now(),
    ));
  }
  return sim;
}

/**
 * **生产装配路径**。把世界、运行时参数、运行时三件一起产出。
 *
 * ⚠️ 这是本仓唯一被断言覆盖的装配入口。测试**不应**写
 * `rt.worldSaveHost = sim`(那是手动装配,绕过了本函数,也绕过了断言)——
 * 本仓 8 例「测试全绿 + 生产零消费」的共同形态正是:测试手动装,生产没装。
 */
export function assemble(deps: AssembleDeps = {}): Assembled {
  return assembleWithPrivateSword(deps);
}

/** Only the existing local play command calls this explicit author entry. No injected paths or world dependencies. */
export function assemblePrivateSwordSource(file: string, mode: SwordSaveMode): Assembled {
  const configured=process.env['PI_DB_PATH'];
  if (!file || resolve(file)===resolve(DEFAULT_DB_PATH) || (configured && resolve(file)===resolve(configured))) {
    throw Error('Private V1 sword source cannot use an ordinary configured save path');
  }
  const roomId='play';
  const {db,resumedEpoch}=openPrivateSwordNodeSqlite(file,mode,roomId);
  try {
    const now=Date.now();
    db.bootstrap(now);
    db.bootstrapWorldArchives(now);
    const writer=openSwordSourceWriter(db,roomId,resumedEpoch);
    return assembleWithPrivateSword({roomId,ownerId:'u_host',overworld:true,mobs:true},writer);
  } catch (error) {
    try { db.close(); } catch { /* Keep the original initialization error. */ }
    throw error;
  }
}

type SelectedOriginalOrdinaryFormation=Readonly<{db:SqliteDb;allocation:FreshOriginalOrdinaryPlayAllocation}>;
/** Optional real ORIGINAL normal play assembly, not a private game mode.
 * No default path, existing file, credential, listener, or automatic install
 * is supplied. Its selected storage cannot attach to the old /ws adapter. */
export function assembleFreshOriginalOrdinaryPlay(directory:string,selected:Readonly<{
  actorId:string;displayName:string;
}>):Assembled&Readonly<{originalOrdinaryWriter:OriginalOrdinaryPlayWriterView}>{
  const ownerId=selected.actorId,now=Date.now(),displayName=selected.displayName;
  const source=allocateFreshOriginalOrdinaryPlaySqlite(directory,{id:ownerId,displayName,nowMs:now});
  try{
    const assembled=assembleWithPrivateSword({roomId:'play',ownerId,overworld:true,mobs:true},undefined,source);
    const {runtime,host,npcFlush}=assembled;
    if(!(host instanceof WorldSim)||runtime.worldSaveHost!==host||runtime.db!==source.db||
       runtime.id!=='play'||runtime.ownerId!==ownerId||host.roomId!=='play'||
       !runtime.requireJoinToken||runtime.members.size!==0||runtime.state.players.length!==0||host.playerCount!==0)
      throw Error('Original ordinary play did not construct its actual first owned room');
    const lease=claimMountedOriginalOrdinaryPlayWriter(source.allocation,source.db,'play',ownerId);
    const view=lease&&bindOriginalOrdinaryPlayWriterRoom(runtime,host,source.db,lease,npcFlush);
    if(!view)throw Error('Original ordinary play native room cannot claim its frozen writer');
    return Object.freeze({...assembled,originalOrdinaryWriter:view});
  }catch(error){
    try{source.db.close();}catch{/* Preserve the original error; the marked file cannot be taken over. */}
    throw error;
  }
}

function assembleWithPrivateSword(deps: AssembleDeps, swordSource?: SwordSourceWriter,
    originalOrdinary?:SelectedOriginalOrdinaryFormation): Assembled {
  /* ★ 库**只解析一次**,同一个对象交给 host(归档口)与运行时(落盘/读档)。
     分两次解析在 `dbPath` 下会开两条连接、在 `:memory:` 下会是**两个库** ——
     于是"重置归档了一行,房间里读不到"这种静默错就有了入口。 */
  const db = originalOrdinary?.db ?? swordSource?.db ?? resolveDb(deps);
  /* ★ owner 裁定 2026-11-20(自动存档):**我们自己开的**文件库必须先有房主。
     `Repo.createRoom` 对不存在的房主**直接抛**(「房主不存在」),而
     `RoomRuntime` 的构造器第一步就是 `createRoom` ⇒ 一个全新的
     `./.data/world.db` 上,`assemble({ dbPath })` **根本走不过去**
     (实测:`npm run play` 第一次运行就停在装配那一步)。
     ⇒ 装配层补这一行。它不替**注入的**库做(`deps.db` 由调用方自己负责 ——
       那正是 `tests/**` 里那些夹具的既有语义,不该被这里静默改掉)。
     ⚠️ 只补**房主**:其他用户由 `room.join()` 按需建(`room.ts` 的既有行为)。 */
  if (db !== null && deps.db === undefined) ensureOwnerUser(db, deps.ownerId ?? 'u_owner', deps.clock?.nowMs() ?? Date.now());
  const ownConnection = deps.db === undefined && db instanceof SqliteDb ? db.connection() : null;
  const nativeStatus = ownConnection?.nativeTransactionStatusSupported;
  /* 仅明确缺少原生状态的旧运行时沿旧轨。已绑定后，未知或忙不能降级成旧保存。 */
  const host = createHost(deps, db, ownConnection === null || nativeStatus === false ? undefined :
    (candidate) => candidate === db && nativeStatus === true ? ownConnection.isTransactionActive?.() : undefined,
      originalOrdinary?.allocation);
  const roomId = deps.roomId ?? 'room_main';



  /* 与 `./net/room.colyseus.ts` 的 `rtOpts` 字面量**逐字段对齐**。
     ⚠️ 对齐的是**键集**,不只是「有这些语义」:房间那一份里 9 个键**总是出现**
     (`name` / `maxPlayers` / `worldSeed` 的值可能是 `undefined`,但键在)。
     我第一版用了条件展开 `...(x === undefined ? {} : { x })`,键会缺席 ——
     被 `tests/WS-FND-09-wiring.test.ts` 的 FND9-9 当场抓出。
     ⇒ 这里全部**显式列出**,让两份的键集逐字相等。按键集相等来防分叉,
       比靠人读注释可靠(**这正是「两份装配并存」的检测手段**)。 */
  const rtOpts: RoomRuntimeOptions = {
    roomId,
    ownerId: deps.ownerId ?? 'u_owner',
    clock: deps.clock ?? { nowMs: () => Date.now() },
    ...(originalOrdinary===undefined?{}:{requireJoinToken:true}),
    name: deps.name,
    accessMode: deps.accessMode ?? AccessMode.PUBLIC,
    passwordHash: deps.passwordHash ?? null,
    maxPlayers: deps.maxPlayers,
    worldSeed: deps.worldSeed,
    /* ★ w85:设计过的世界出生点在地图中心(原点是海)。缺省 `undefined`
       ⇒ `spawnPoint()` 与改前逐字相同。⚠️ 这个键**必须**与
       `room.colyseus.ts` 的 rtOpts 键集一致(FND9-9 守两侧)。 */
    spawnOrigin: deps.design === true ? { x: DESIGN_CENTER, y: DESIGN_CENTER } : undefined,
    /* 主世界的出生点在镇广场(键写在后面 ⇒ 覆盖上一行;两个开关都没给时两行都是 undefined)。 */
    ...(deps.overworld === true ? { spawnOrigin: { x: SPAWN_POINT.x, y: SPAWN_POINT.y } } : {}),
    /* ★ 本行就是第 9 例的修复点:host **在此被真正赋给**运行时契约字段。
       此前全仓 `server/src/**` 里没有任何地方做这件事。
       房间侧对应行是 `host: resolveRoomHost(this.deps)` —— 同一个 seam,
       而它**也已接上**(2026-11-14),所以这块不再是「两条路分叉」,
       只剩「两条路各写一份」这个结构性事实(见 `WS-FND-12`)。 */
    host,
  };

  if(originalOrdinary!==undefined&&(!originalOrdinaryPlayFormationIsCurrent(originalOrdinary.allocation,
      originalOrdinary.db,rtOpts.ownerId)||!(host instanceof WorldSim)||host.roomId!=='play'))
    throw Error('Original ordinary play formation changed before constructing its true room');
  // Only the existing self-opened default file play assembler. No new
  // product/entry and no generic V6 restore. Old intentional absence can
  // remain unavailable without seeding; nonempty mixed/unknown stock is held.
  let depotCold:ReturnType<typeof prepareOriginalNativeDepotCold>|undefined;
  if(roomId==='play'&&deps.overworld===true&&deps.design!==true&&deps.db===undefined&&
     deps.memory!==true&&deps.dbPath!==':memory:'&&originalOrdinary===undefined&&swordSource===undefined&&
     db instanceof SqliteDb&&host instanceof WorldSim&&ownConnection!==null&&nativeStatus===true){
    try{depotCold=prepareOriginalNativeDepotCold(db,host,originalDepotTerrainOf.get(host));}
    catch(e){try{db.close();}catch{/* preserve original refusal */}throw e;}
  }
  const runtime = new RoomRuntime(rtOpts, db);
  let coldFurnaceRecovered:Readonly<{
    terrain:OriginalNativeDepotTerrain; report:NonNullable<RoomRuntime['lastRoomSystemsRestore']>;
    physics:WorldSim['physics']; state:RoomRuntime['state']; keys:ReadonlyMap<string,number>;
  }>|undefined;
  if(depotCold!==undefined){
    try{depotCold.finish(runtime);}
    catch(e){
      // Never runtime.close() here: that would save the not-confirmed stock.
      if(db instanceof SqliteDb)try{db.close();}catch{/* preserve original refusal */}
      throw e;
    }
    // finish() above proved the original canonical V4 row and the actual
    // restored native snapshot against the same cold terrain/file. Capture
    // only a positive existing replay ledger, without another restore.
    try{
      if(host instanceof WorldSim&&Object.getPrototypeOf(host)===WorldSim.prototype&&
         db instanceof SqliteDb&&ownConnection!==null&&runtime.worldSaveHost===host&&runtime.db===db&&
         host.exportRoomSystemsSnapshot===WorldSim.prototype.exportRoomSystemsSnapshot){
        const terrain=originalDepotTerrainOf.get(host),report=runtime.lastRoomSystemsRestore;
        if(terrain&&terrain.db===db&&terrain.world===host&&terrain.root.raw===ownConnection&&terrain.root.current()&&
           host.grid===terrain.grid&&host.fluid===terrain.fluid&&host.frame===terrain.restored.frame&&
           report?.applied===true&&report.reason==='ok'&&report.dropped===0&&report.added===report.keys&&report.keys>0){
          const snap=WorldSim.prototype.exportRoomSystemsSnapshot.call(host);
          const keys=new Map(snap.keys.map(e=>[e.key,e.at] as const));
          if(snap.keys.length===report.keys&&keys.size===report.keys&&snap.dayIndex===report.dayIndex&&
             snap.keys.every(e=>typeof e.key==='string'&&e.key!==''&&Number.isSafeInteger(e.at)&&e.at>=0)&&
             runtime.lastRoomSystemsRestore===report&&terrain.root.current())
            coldFurnaceRecovered=Object.freeze({terrain,report,physics:host.physics,state:runtime.state,keys});
        }
      }
    }catch{/* The original action remains unchanged without positive cold proof. */}
  }
  // Explicitly selected normal default file play. Designate the genuine
  // Room even if its optional native source is unavailable; an absent or
  // failed proof must not route the fixed town drawer to the old warm Map.
  const townStoragePath=typeof deps.dbPath==='string'&&deps.dbPath!==''?deps.dbPath:process.env.PI_DB_PATH;
  if(roomId==='play'&&deps.overworld===true&&deps.design!==true&&deps.db===undefined&&deps.memory!==true&&
     typeof townStoragePath==='string'&&townStoragePath!==''&&townStoragePath!==':memory:'&&
     originalOrdinary===undefined&&swordSource===undefined)
    mountOriginalTownStorageGeneration(runtime,host,db,host instanceof WorldSim?originalDepotTerrainOf.get(host):undefined);
  if (swordSource !== undefined) {
    if (!(host instanceof WorldSim)) throw Error('V1 sword source requires its native overworld');
    runtime.bindNativeSwordSource(swordSource, host);
  }
  if (deps.overworld === true && deps.design !== true && host instanceof WorldSim) {
    bindOrdinaryV1TouchReviveContinuity(host);
    if (swordSource === undefined) {
      // Only the actual original default assembler (self-opened Node file
      // or its explicit no-DB play --memory path), never an injected DbLike.
      const originalTimedLife=roomId==='play'&&originalOrdinary===undefined&&deps.db===undefined&&
        ((deps.memory===true&&db===null)||(ownConnection!==null&&hasOriginalNodeSqliteAdapter(ownConnection)));
      bindOrdinaryV1BasicWhiffGuard(host,originalTimedLife);
    }
  }
  // Only the already installed original ordinary play overworld. The
  // selected writer, sword, regional rooms and injected adapters cannot opt in.
  if (roomId === 'play' && deps.overworld === true && deps.design !== true && deps.db === undefined &&
      originalOrdinary === undefined && swordSource === undefined && host instanceof WorldSim &&
      Object.getPrototypeOf(host) === WorldSim.prototype && runtime.worldSaveHost === host &&
      runtime.db === db && host.sizeCells === 512) {
    const read = ordinaryTerrainAssemblyReads.get(host);
    if (read !== undefined && read.db === db && deps.memory === true && db === null && !read.restored.applied &&
        read.restored.reason === 'no-db' && host.grid === read.authored && host.grid.chunks.size === 1024) {
      bindOriginalOrdinaryTerrainGenerationWorld(host, db, read.authored);
      bindOriginalOrdinaryTerrainGenerationRoom(runtime, host, db, null);
    } else if (db instanceof SqliteDb && ownConnection !== null && hasOriginalNodeSqliteAdapter(ownConnection) &&
        deps.memory !== true && deps.dbPath !== ':memory:') {
      const terrain = originalDepotTerrainOf.get(host);
      const restored = read?.restored;
      const pin = terrain?.root;
      let initial: WorldSim['grid'] | null = null;
      if (read !== undefined && read.db === db && terrain !== undefined && pin !== undefined &&
          pin.raw === ownConnection && terrain.grid === host.grid && terrain.world === host &&
          terrain.db === db && pin.current()) {
        if (ordinaryTerrainFreshFile512(db, host, read, pin)) initial = host.grid;
        else if (restored?.applied === true && restored.reason === 'ok' && restored.chunksMissing === 0 &&
                 restored.chunksLoaded === 1024 && restored.fluidUnreadable === 0 && restored.fluidSkippedSolid === 0) {
          // Subsequent original assembly may add unrelated NPC DDL. Re-pin
          // schema for this read, while retaining the old root's data witness.
          const readPin = pinOriginalNativeDepotTerrainRoot(db);
          if (readPin?.raw === ownConnection && ordinaryTerrainReadback512(db, host, terrain.grid, readPin, true) &&
              pin.current()) initial = host.grid;
        }
      }
      bindOriginalOrdinaryTerrainGenerationWorld(host, db, initial);
      bindOriginalOrdinaryTerrainGenerationRoom(runtime, host, db, grid => {
        if (runtime.db !== db || runtime.worldSaveHost !== host || db.connection() !== ownConnection) return false;
        const afterSave = pinOriginalNativeDepotTerrainRoot(db);
        return afterSave?.raw === ownConnection && ordinaryTerrainReadback512(db, host, grid, afterSave, false);
      });
    }
  }
  // The existing play --memory overworld has a real original room, but no file-settlement guard.
  if (roomId === 'play' && deps.memory === true && deps.db === undefined && db === null &&
      deps.overworld === true && deps.design !== true && swordSource === undefined && host instanceof WorldSim &&
      host.brewAtFurnace === WorldSim.prototype.brewAtFurnace) {
    bindExplicitMemoryV1BrickGallerySource(host, (state, actorId) => {
      const member = runtime.members.get(actorId);
      return runtime.worldSaveHost === host && runtime.db === null && runtime.status === RoomStatus.OPEN &&
        runtime.id === roomId && host.roomId === roomId && runtime.state === state && state.roomId === roomId &&
        member?.connected === true && member.userId === actorId &&
        runtime.playerState(actorId)?.id === actorId && host.physics.bodies.get(actorId)?.id === actorId;
    });
  }
  if (deps.overworld === true && deps.design !== true && ownConnection !== null &&
      nativeStatus === true && db instanceof SqliteDb && host instanceof WorldSim) {
    bindOrdinaryV1PickupFullRead(runtime, host, db);
    if (swordSource === undefined) {
      // An unconfirmed file or authored site does not affect ordinary assembly.
      try {
        const file = ownConnection.all('PRAGMA database_list', []).find(row => row.name === 'main')?.file;
        if (typeof file === 'string' && file !== '' && file !== ':memory:') {
          // Only the existing self-opened ordinary file's own new plants;
          // no selection for managed, sword, memory or injected worlds.
          if(roomId==='play'&&originalOrdinary===undefined&&deps.db===undefined&&deps.memory!==true&&
             deps.dbPath!==':memory:'&&hasOriginalNodeSqliteAdapter(ownConnection)){
            bindOriginalOrdinaryNativeAutoSoil(host);
            bindOriginalOrdinarySpawnLightGrid(host);
          }
          bindOrdinaryV1NpcLedgerScope(runtime.state, host, host.bus);
          if(roomId==='play'&&originalOrdinary===undefined&&hasOriginalNodeSqliteAdapter(ownConnection))
            bindOriginalOrdinaryValleyCrabPinch(host);
        }
        const hai = STORY_NPC_SPOTS['npc_lighthouse'], painter = STORY_NPC_SPOTS['npc_painter'];
        if (typeof file === 'string' && file !== '' && file !== ':memory:' && hai !== undefined && painter !== undefined) {
          const origin = overworld('v1'), island = REGION_DEFS.findIndex(r => r.id === 'islet');
          const town = REGION_DEFS.findIndex(r => r.id === 'town');
          const nativeRegion = (at: number) => (x: number, y: number) => at >= 0 && Number.isInteger(x) &&
            Number.isInteger(y) && x >= 0 && y >= 0 && x < origin.size && y < origin.size &&
            origin.region[y * origin.size + x] === at;
          bindOrdinaryV1FinaleTownReturn(runtime, file, {
            origin: { x: hai.x, y: hai.y, inRegion: nativeRegion(island) },
            return: { x: painter.x, y: painter.y, inRegion: nativeRegion(town) },
          });
        }
      } catch { /* Unconfirmed original save or map: retain only the existing talks. */ }
    }
    bindOrdinaryV1ProgressionRead(host, (candidateDb, actorId) => {
      const member = runtime.members.get(actorId);
      return candidateDb === db && runtime.db === db && runtime.worldSaveHost === host &&
        runtime.status === RoomStatus.OPEN && runtime.id === roomId &&
        runtime.state.roomId === roomId && host.roomId === roomId &&
        member !== undefined && member.userId === actorId && member.connected &&
        runtime.playerState(actorId)?.id === actorId;
    });
    // Only below the original cap can the complete retained FIFO prefix
    // positively exclude eviction in this unchanged native generation.
    const recoveredBuy=coldFurnaceRecovered!==undefined&&
      coldFurnaceRecovered.keys.size<SETTLEMENT_LEDGER_CAPACITY?coldFurnaceRecovered:undefined;
    bindOrdinaryV1LegacyBuyHold(host, (state) =>
      runtime.status === RoomStatus.OPEN && runtime.db === db && runtime.worldSaveHost === host &&
      runtime.id === roomId && state === runtime.state && state.roomId === roomId &&
      host.ordinaryAssetCommitUnknownFor(db, roomId),
      recoveredBuy===undefined?undefined:(state,actorId,key,itemId,qty,charge,coins)=>{
        try{
          // finish() already proved the original default native V4/cold
          // depot. This observes its exact existing key again; the legacy
          // buy key is global and does not name an original buyer or item.
          const at=recoveredBuy.keys.get(key);
          const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
          if(!positive(at)||!positive(itemId)||itemId===COIN_ITEM_ID||!positive(qty)||!positive(charge)||
             !positive(coins)||coins<charge||qty>=charge||
             typeof actorId!=='string'||actorId===''||Buffer.from(actorId,'utf8').toString('utf8')!==actorId)return null;
          const {terrain,report,physics}=recoveredBuy,member=runtime.members.get(actorId),
            player=runtime.playerState(actorId),body=physics.bodies.get(actorId),
            frame=host.frame,tick=runtime.state.meta.tick,role=member?.role,
            ac=runtime.ac;
          if(Object.getPrototypeOf(ac)!==AntiCheatRoom.prototype||ac.get!==AntiCheatRoom.prototype.get||
             ac.inventory!==AntiCheatRoom.prototype.inventory||
             ac.readInventoryBounds!==AntiCheatRoom.prototype.readInventoryBounds)return null;
          const source=AntiCheatRoom.prototype.get.call(ac,actorId),used=source?.usedSourceTokens;
          if(!source||source.id!==actorId||!(used instanceof Set)||Object.getPrototypeOf(used)!==Set.prototype||
             !Number.isSafeInteger(source.usedSourceTick)||source.usedSourceTick< -1)return null;
          const usedTick=source.usedSourceTick,usedSize=used.size;
          // With no already used token in this tick, the normal original
          // bound source could not be rejected as reused. Do not issue one.
          if(usedTick===tick&&usedSize!==0)return null;
          if(!body||![body.x,body.y,body.z].every(Number.isFinite)||
             !Number.isSafeInteger(frame)||frame<0||!Number.isSafeInteger(tick)||tick<0)return null;
          const pose=Object.freeze({x:body.x,y:body.y,z:body.z});
          const current=()=>originalOrdinary===undefined&&swordSource===undefined&&
            roomId==='play'&&runtime.id===roomId&&host.roomId===roomId&&
            Object.getPrototypeOf(runtime)===RoomRuntime.prototype&&Object.getPrototypeOf(host)===WorldSim.prototype&&
            runtime.status===RoomStatus.OPEN&&runtime.db===db&&runtime.worldSaveHost===host&&
            runtime.state===recoveredBuy.state&&state===runtime.state&&state.roomId===roomId&&
            runtime.lastRoomSystemsRestore===report&&report.applied&&report.reason==='ok'&&report.dropped===0&&
            terrain.db===db&&terrain.world===host&&terrain.root.raw===ownConnection&&
            SqliteDb.prototype.connection.call(db)===ownConnection&&terrain.root.current()&&
            host.grid===terrain.grid&&host.fluid===terrain.fluid&&host.physics===physics&&
            host.worldSeed===terrain.restored.seed&&host.frame===frame&&runtime.state.meta.tick===tick&&
            host.purchaseQuote===WorldSim.prototype.purchaseQuote&&host.purchaseCommit===WorldSim.prototype.purchaseCommit&&
            host.exportRoomSystemsSnapshot===WorldSim.prototype.exportRoomSystemsSnapshot&&
            host.roomSystemsReplayBlocked===WorldSim.prototype.roomSystemsReplayBlocked&&
            !WorldSim.prototype.roomSystemsReplayBlocked.call(host).blocked&&
            host.ordinaryAssetCommitUnknownFor===WorldSim.prototype.ordinaryAssetCommitUnknownFor&&
            !host.ordinaryAssetCommitUnknownFor(db,roomId)&&
            member?.connected===true&&member.userId===actorId&&member.role===role&&runtime.members.get(actorId)===member&&
            runtime.playerState===RoomRuntime.prototype.playerState&&
            runtime.authoritativeItemCount===RoomRuntime.prototype.authoritativeItemCount&&
            runtime.authoritativeItemIds===RoomRuntime.prototype.authoritativeItemIds&&
            runtime.authoritativeItemTotal===RoomRuntime.prototype.authoritativeItemTotal&&
            runtime.carryCapacityOf===RoomRuntime.prototype.carryCapacityOf&&runtime.applyInventory===RoomRuntime.prototype.applyInventory&&
            runtime.projectInventoryTotalFor===RoomRuntime.prototype.projectInventoryTotalFor&&
            runtime.grantItemSource===RoomRuntime.prototype.grantItemSource&&
            host.inventoryDetailOf===WorldSim.prototype.inventoryDetailOf&&host.inventoryDetailOf(actorId)===null&&
            db.get===SqliteDb.prototype.get&&db.select===SqliteDb.prototype.select&&
            runtime.ac===ac&&ac.get===AntiCheatRoom.prototype.get&&ac.get(actorId)===source&&
            ac.inventory===AntiCheatRoom.prototype.inventory&&ac.readInventoryBounds===AntiCheatRoom.prototype.readInventoryBounds&&
            source.id===actorId&&source.usedSourceTick===usedTick&&source.usedSourceTokens===used&&used.size===usedSize&&
            !!player&&player.id===actorId&&runtime.playerState(actorId)===player&&
            body.id===actorId&&physics.bodies.get(actorId)===body&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
            terrain.root.current();
          if(!current())return null;
          const retained=()=>{
            if(!current())return false;
            const old=[...recoveredBuy.keys],live=WorldSim.prototype.exportRoomSystemsSnapshot.call(host).keys;
            if(old.length===0||old.length>=SETTLEMENT_LEDGER_CAPACITY||live.length>=SETTLEMENT_LEDGER_CAPACITY||
                live.length<old.length||new Set(live.map(e=>e.key)).size!==live.length||
                !live.every(e=>typeof e.key==='string'&&e.key!==''&&Number.isSafeInteger(e.at)&&e.at>=0))return false;
            // Actual same World can only append or evict when full; any
            // reset replaces all three physical identities already pinned.
            // No current cap/evicted/reappeared key can borrow this receipt.
            return old.every(([k,v],n)=>live[n]?.key===k&&live[n]?.at===v)&&
              live.some(e=>e.key===key&&e.at===at)&&current();
          };
          if(!retained())return null;
          const readRow=()=>ownConnection.all('SELECT id,inventory_json FROM main.users WHERE id=? LIMIT 2',[actorId]),
            first=readRow(),stored=first[0];
          if(first.length!==1||!stored||stored.id!==actorId||typeof stored.inventory_json!=='string')return null;
          const cold=observePlayerLedger(db,actorId);
          if(cold.kind!=='canonical-positive'||cold.ledger.drift||!positive(cold.ledger.total)||
             ![...cold.ledger.counts].every(([id,n])=>positive(id)&&positive(n)))return null;
          const total=cold.ledger.total,cap=runtime.carryCapacityOf(actorId),what=cold.ledger.counts;
          // Both actual old room items must be positive; a hidden malformed
          // or zero-count alias cannot be evidence of the original AC legs.
          const bought=what.get(itemId),money=what.get(COIN_ITEM_ID),net=qty-charge;
          if(!positive(cap)||!positive(bought)||!Number.isSafeInteger(bought+qty)||money!==coins||
             total<=cap||!Number.isSafeInteger(total+net)||total+net<0)return null;
          const warm=()=>{
            const ids=runtime.authoritativeItemIds(actorId);
            return ids.length===what.size&&new Set(ids).size===ids.length&&
              ids.every(id=>what.get(id)===runtime.authoritativeItemCount(actorId,id))&&
              runtime.authoritativeItemCount(actorId,COIN_ITEM_ID)===coins&&
              runtime.authoritativeItemCount(actorId,itemId)===bought&&
              peekItemTotalOf(db,actorId)===0&&runtime.authoritativeItemTotal(actorId)===total;
          };
          if(!warm()||!current())return null;
          const forward=ac.readInventoryBounds(actorId,total,net,cap),
            reverse=ac.readInventoryBounds(actorId,total+net,-net,cap);
          if(forward?.code!==null||forward.afterTotal!==total+net||
             reverse?.code!==InventoryReject.OVERFLOW||reverse.afterTotal!==total)return null;
          const quote=host.purchaseQuote(itemId,qty),later=readRow();
          if(!quote.ok||quote.cost!==charge||later.length!==1||later[0]?.id!==actorId||
             later[0].inventory_json!==stored.inventory_json||runtime.carryCapacityOf(actorId)!==cap||
             !warm()||!retained()||!current())return null;
          // Native positive original replay AND a known old forward fit /
          // inverse overflow. A possible abnormal AC or an ordinary safe
          // duplicate follows the original branch instead.
          return at;
        }catch{return null;}
      });
    bindOrdinaryV1FlourBatch(host, (state) =>
      runtime.status === RoomStatus.OPEN && runtime.db === db && runtime.worldSaveHost === host &&
      runtime.id === roomId && state === runtime.state && state.roomId === roomId);
    bindOrdinaryV1LightPlateHold(host, (state) =>
      runtime.status === RoomStatus.OPEN && runtime.db === db && runtime.worldSaveHost === host &&
      runtime.id === roomId && host.roomId === roomId && state === runtime.state && state.roomId === roomId);
    const readNativeLedgerBlock = WorldSim.prototype.roomSystemsReplayBlocked;
    if (host.brewAtFurnace === WorldSim.prototype.brewAtFurnace) {
      const recovered=coldFurnaceRecovered;
      bindOrdinaryV1FixedAlchemyLedgerHold(host, (state) =>
        runtime.status === RoomStatus.OPEN && runtime.db === db && runtime.worldSaveHost === host &&
        host.roomId === roomId && runtime.id === roomId && state === runtime.state && state.roomId === roomId &&
        host.roomSystemsReplayBlocked === readNativeLedgerBlock && readNativeLedgerBlock.call(host).blocked === true,
        recovered===undefined?undefined:(state,actorId,key)=>{
          try{
            const at=recovered.keys.get(key);
            if(at===undefined)return null;
            const {terrain,report,physics}=recovered,member=runtime.members.get(actorId),
              player=runtime.playerState(actorId),body=physics.bodies.get(actorId),
              frame=host.frame,tick=runtime.state.meta.tick,role=member?.role;
            if(!body||![body.x,body.y,body.z].every(Number.isFinite)||
               !Number.isSafeInteger(frame)||frame<0||!Number.isSafeInteger(tick)||tick<0)return null;
            const pose=Object.freeze({x:body.x,y:body.y,z:body.z});
            const current=()=>roomId==='play'&&runtime.id===roomId&&host.roomId===roomId&&
              Object.getPrototypeOf(runtime)===RoomRuntime.prototype&&Object.getPrototypeOf(host)===WorldSim.prototype&&
              runtime.status===RoomStatus.OPEN&&runtime.db===db&&runtime.worldSaveHost===host&&
              runtime.state===recovered.state&&state===runtime.state&&state.roomId===roomId&&
              runtime.lastRoomSystemsRestore===report&&report.applied&&report.reason==='ok'&&report.dropped===0&&
              terrain.db===db&&terrain.world===host&&terrain.root.raw===ownConnection&&
              SqliteDb.prototype.connection.call(db)===ownConnection&&terrain.root.current()&&
              host.grid===terrain.grid&&host.fluid===terrain.fluid&&host.physics===physics&&
              host.worldSeed===terrain.restored.seed&&host.frame===frame&&runtime.state.meta.tick===tick&&
              host.brewAtFurnace===WorldSim.prototype.brewAtFurnace&&
              host.exportRoomSystemsSnapshot===WorldSim.prototype.exportRoomSystemsSnapshot&&
              host.ordinaryAssetCommitUnknownFor===WorldSim.prototype.ordinaryAssetCommitUnknownFor&&
              !host.ordinaryAssetCommitUnknownFor(db,roomId)&&
              member?.connected===true&&member.userId===actorId&&member.role===role&&runtime.members.get(actorId)===member&&
              runtime.playerState===RoomRuntime.prototype.playerState&&
              !!player&&player.id===actorId&&runtime.playerState(actorId)===player&&
              body.id===actorId&&physics.bodies.get(actorId)===body&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
              terrain.root.current();
            if(!current())return null;
            const matches=WorldSim.prototype.exportRoomSystemsSnapshot.call(host).keys.filter(e=>e.key===key);
            // Old FIFO eviction, reset and unknown current state do not
            // gain a new permanent reservation from the captured key.
            return matches.length===1&&matches[0]?.at===at&&current()?at:null;
          }catch{return null;}
        });
    }
  }

  /* ★ 把**睡眠读口**接进世界:装配层是唯一知道"本房间 id"的地方,
     而 `WorldSim` 不 import `net/actions/**`(那会让 sim 依赖 net)⇒ 在这里注入闭包,依赖单向。
     ⚠️ 只**读**事实("这人正在睡吗"),不改变任何回血数值 —— 平衡性改动是产品裁决,不是接线。 */
  const sleepHost = host as unknown as { attachSleepSource?: (fn: (u: string) => boolean) => void };
  sleepHost.attachSleepSource?.((userId: string) => sleepStateOf(rtOpts.roomId, userId).sleeping);
  return { host, rtOpts, runtime, npcFlush: npcFlushOf.get(host) ?? (() => {}) };
}

/**
 * **打开一个可直接用的文件库**(建目录 → 开库 → 建表/迁移)。
 *
 * ## 为什么这三步必须一起做(而不是只 `openNodeSqlite`)
 * 实测过的两个坑,都是「开得开、但一写就炸」:
 * ```
 * 1 `DatabaseSync('./.data/world.db')` 的父目录不存在 ⇒ ENOENT(开库当场抛)
 * 2 开得开但**没建表** ⇒ 第一次 `saveToDb` 抛 `no such table: users`
 *   ⇒ 而那正是自动存档第一次触发时(离场 / 30 秒 / 销毁)才发生的事,
 *     表现为「玩了几分钟,退出时控制台一条错,档没了」
 * ```
 * ⇒ `bootstrap()`(migrate + 归档 checksum 校验)与 `bootstrapWorldArchives()`
 *   (建第 10 张表,`RESET_WORLD` 的归档要有地方写)都在这里做一次。
 *
 * ⚠️ **只对我们自己开的库**做:注入的 `deps.db`(测试的 `MemoryDb` 等)
 *   由调用方自己 `migrate` —— 在装配层替它建表会掩盖「测试漏了 migrate」。
 */
function openDbFile(path: string, nowMs: number): DbLike {
  /* `:memory:` 没有目录可言(`dirname(':memory:')` = '.',建它无害但没意义)。 */
  if (path !== ':memory:') {
    const dir = dirname(path);
    if (dir !== '' && dir !== '.') mkdirSync(dir, { recursive: true });
  }
  const db = openNodeSqlite(path, 'ordinary-world');
  /* 初始化失败时尝试关闭本次自开的连接，不返回半初始化的句柄。 */
  try {
    db.bootstrap(nowMs);
    db.bootstrapWorldArchives(nowMs);
  } catch (bootstrapError) {
    try {
      db.close();
    } catch {
      /* 关闭失败不等于仍开着或已关闭；日志也不得盖过原初始化错误。 */
      try { console.warn('[index] SQLite 初始化失败后，未能确认自开的连接已关闭。'); } catch { /* 保留原错误 */ }
    }
    throw bootstrapError;
  }
  return db;
}

/**
 * 确保 `ownerId` 在 `users` 里存在(**只对**装配层自己开的库调用)。
 *
 * 为什么需要它:`repo.createRoom` 有一条守卫「房主不存在」,而
 * `RoomRuntime` 的构造器第一步就是 `createRoom`。于是「默认文件库」这件事
 * 在**全新**路径上第一次就会撞上它 —— 而报错发生在装配,离「存档」很远,
 * 容易被当成两件不相干的事(实测就是如此)。
 *
 * 幂等:已存在就什么都不做(`getUser` 先查)。显示名取 id —— 本仓没有
 * 「真实昵称」这一格,也不该在装配层编一个。
 */
function ensureOwnerUser(db: DbLike, ownerId: string, nowMs: number): void {
  if (ownerId === '' || getUser(db, ownerId) !== undefined) return;
  createUser(db, { id: ownerId, displayName: ownerId, nowMs });
}

/**
 * 解析 `deps` 里的数据库来源(task-70;owner 裁定 2026-11-20 起有**内存模式**)。
 *
 * ## 为什么把它抽成一个函数
 *
 * 「显式注入 > 内存模式 > 文件路径 > 环境变量 > 无」这个**优先级**本身是一条规则,
 * 散在 `assemble()` 里会与 `rtOpts` 的构造纠缠,看不清。
 * 抽出来之后它有一个**可单测的单一入口**,也便于将来加第五来源。
 *
 * ## 为什么开库放在这里而不是模块顶层
 *
 * 模块顶层开库会在**任何** import 本文件的场合(包括
 * `scripts/verify.ts` 的「入口可加载性」子进程检查)都去碰文件系统 ——
 * 那会让一个只读的加载性检查产生副作用。故只在**真的装配**时开。
 *
 * ## 为什么零参默认仍是 `null`(而不是 `DEFAULT_DB_PATH`)
 *
 * `tests/WS-FND-37` 把「`resolveAssembly()` 零参 ⇒ `db === null`」钉成
 * **A 路/B 路一致性 + 负对照入口**的判据。默认文件库是 **owner 的裁决**,
 * 它落在**知道自己在跑服务**的那一层(`createServer` / `scripts/play.ts`),
 * 不落在解析器 —— 否则那两条断言会把「默认值变了」误报成「两条路分叉了」。
 */
function resolveDb(deps: AssembleDeps): DbLike | null {
  const now = deps.clock?.nowMs() ?? Date.now();
  /* 1 显式注入优先 —— 测试与别处已有连接都走这条,行为与接线前**逐字一致**。 */
  if (deps.db !== undefined) {
    if (isV1SwordNativeDb(deps.db)) throw Error('V1 sword source file cannot supply another assembly');
    assertOrdinaryR2RegionalDb(deps.db);
    return deps.db;
  }
  /* 2 显式内存模式 —— 赢过下面所有「会落盘」的来源(见 `AssembleDeps.memory`)。 */
  if (deps.memory === true) return null;
  /* 3 给了路径 ⇒ 开真库(建目录 + 建表,见 `openDbFile`)。 */
  if (typeof deps.dbPath === 'string' && deps.dbPath !== '') {
    return openDbFile(deps.dbPath, now);
  }
  /* 4 **部署开关**:`PI_DB_PATH`。
   *
   * 为什么要有这一条:在此之前,`assemble()` 与 B 路(`net/room.colyseus.ts`)在生产
   * 都拿不到库 ⇒ 「落盘 / 读档」两条路**永不执行**,而写代码的人以为它们在跑。
   * `PI_DB_PATH=:memory:` 也能用(内存库:路径会真的执行,但不留文件)。
   */
  const fromEnv = typeof process !== 'undefined' ? process.env?.PI_DB_PATH : undefined;
  if (typeof fromEnv === 'string' && fromEnv !== '') {
    return openDbFile(fromEnv, now);
  }
  /* 5 都没有 ⇒ `null`(不落盘)。**入口**会在需要时补上 `DEFAULT_DB_PATH`,
     见 `createServer` —— 这里不补,理由见上。 */
  return null;
}

/**
 * A/B 两路**共用**的「世界 + 库」解析 —— 存在的唯一理由是**防分叉**。
 *
 * `assemble()`(A 路)与 `net/room.colyseus.ts`(B 路)各自 `new RoomRuntime`,
 * 但两者取 host 与 db 的**规则必须一致**。此前 B 路自己写 `this.deps?.db ?? null`,
 * 于是 deps 缺省时:A 路按 `resolveDb` 走(给了 `dbPath` 就开真库),B 路直接 `null`
 * —— 同一个装配语义有两种答案,而两者都"看起来合理"。
 *
 * 规则与 `resolveDb` 逐条相同:
 *   1 显式 `db` 优先;2 `memory: true` ⇒ `null`;3 给了 `dbPath` ⇒ 开真库;
 *   4 `PI_DB_PATH`;5 都没有 ⇒ `null`(**不落盘** —— 落到**入口**去补默认值)。
 *
 * ⚠️ 第 3 条是**刻意的现状**,不是遗漏:生产里至今没有任何地方给 B 路提供库
 *   (`withDeps` 零调用点,Colyseus 也不会把 deps 传给 `onCreate`),
 *   所以「落盘 / 读档永不发生」是一条**已知边界**,不是 bug。
 *   要让它真的发生,缺的**不是接线**,而是「库从哪来」的裁决(文件路径?env 变量?存哪?)。
 */
export function resolveAssembly(
  deps: AssembleDeps = {},
): { host: WorldSaveHost; db: DbLike | null } {
  /* ★ D-06:库**只解析一次**并同时交给 host(归档口)与房间(落盘/读档)——
     见 `assemble()` 里的同一条注释。 */
  const db = resolveDb(deps);
  return { host: createHost(deps, db), db };
}

/** `createServer()` 的产物。刻意不 `listen`,便于 CI 与测试零副作用地检查装配。 */
export interface AssembledServer {
  assembled: Assembled;
  /** 房间名 → 装配好的运行时。将来接 colyseus 时,这里换成 `Server` 实例。 */
  rooms: Map<string, RoomRuntime>;
  /** 装配摘要(供直接执行本文件时打印,不含任何密钥)。 */
  summary: string;
}

/**
 * ★ **服务端默认存档路径的落点**(owner 裁定 2026-11-20:像 Minecraft 一样自动保存)。
 *
 * ## 为什么补默认值的动作在**入口**,不在 `resolveDb`
 *
 * 「默认落盘」是 owner 对**生产服务**的裁决;而 `resolveDb` 是**两条装配路共用**
 * 的解析器,`tests/WS-FND-37` 在那里钉着「零参默认 = `null`」这条
 * A/B 一致性与负对照的判据。把默认值下沉进去,红的是那两条断言 ——
 * 而它们红的时候**看起来像「两条路分叉了」**,不是「默认值变了」。
 * ⇒ 裁决放在唯一知道「我在跑服务」的那一层:`createServer()` 与 `scripts/play.ts`。
 *
 * ## 谁**赢**过这个默认值
 * ```
 * deps.db 有键       ⇒ 用它(含 null:调用方显式接管语义)
 * deps.memory        ⇒ 不落盘(显式内存模式)
 * deps.dbPath        ⇒ 用它
 * PI_DB_PATH 有值    ⇒ 用它(env 是**部署**开关,该盖过默认值,否则线上没法定制路径)
 * 都没有             ⇒ DEFAULT_DB_PATH
 * ```
 */
function withServerDbDefaults(deps: AssembleDeps): AssembleDeps {
  if (deps.db !== undefined) return deps;
  if (deps.memory === true) return deps;
  if (typeof deps.dbPath === 'string' && deps.dbPath !== '') return deps;
  const fromEnv = typeof process !== 'undefined' ? process.env?.PI_DB_PATH : undefined;
  if (typeof fromEnv === 'string' && fromEnv !== '') return deps;
  return { ...deps, dbPath: DEFAULT_DB_PATH };
}

/**
 * 装配一个可用的服务端(**只装配,不监听端口**)。
 *
 * 为什么不在本函数里 `listen`:`scripts/verify.ts` 的「入口可加载性」检查会在
 * **子进程**里加载本文件,若是这里起了服务,CI 会挂住。⇒ 监听留给显式的
 * CLI 分支(见文件末尾的 `isMain` 段)。
 *
 * ★ 2026-11-20:本入口**默认落盘**(`DEFAULT_DB_PATH`),除非调用方显式给
 *   `memory: true`。这是 owner「像 Minecraft 一样自动保存」裁定的**装配侧**一半;
 *   另一半是房间的周期/离场/销毁/重置自动存档(见 `net/room.ts` 的 `saveWorldNow`)。
 */
export function createServer(deps: AssembleDeps = {}): AssembledServer {
  const assembled = assemble(withServerDbDefaults(deps));
  const rooms = new Map<string, RoomRuntime>();
  rooms.set(assembled.runtime.id, assembled.runtime);

  const summary = [
    `装配完成:房间 ${assembled.runtime.id}`,
    `  世界存档源:${assembled.host === null ? 'null(异常)' : '已装配'}`,
    `  契约方法:saveToDb=${typeof assembled.host.saveToDb}`
      + ` / attackMobAuthorized=${typeof assembled.host.attackMobAuthorized}`
      + ` / levelOf=${typeof assembled.host.levelOf}`,
    /* ★ 自动存档的**可观测前提**:没有库就没有档 —— 摘要里必须一眼看出来。 */
    `  数据库:${assembled.runtime.db === null
      ? 'null(内存模式:不落盘,退出即丢)'
      : '已开库(周期/离场/销毁/重置自动存档生效)'}`,
    `  运行时字段 worldSaveHost:${assembled.runtime.worldSaveHost === null ? 'null(异常)' : '非 null'}`,
    /* ★ WS-FND-252:配方库落在哪、LLM 是网关还是 Stub —— 一眼看出「路线固定」跨不跨重启(不含 key)。 */
    alchemySummary(assembled.runtime.db instanceof SqliteDb, deps.alchemyEnv ?? process.env),
  ].join('\n');

  return { assembled, rooms, summary };
}

/* ═══════════════════════ 停机序列(WS-FND-322 · G35)═══════════════════════
 *
 * 为什么要有一条「序列」,而不是在入口里随手 `runtime.close()`:
 * 修前 `scripts/play.ts` 的 shutdown 是「`close()` 终存 → `void srv.close()` → 50ms 后 `process.exit`」,
 *   1 传输层没人等:socket 的 `'close'` 事件会走 `room.disconnect()`(写重连快照),它赶不赶得上 `exit`
 *     全靠那 50ms 的赛跑 —— 321 在基底上位置恰好赢了,多人 / 机器忙时没有任何东西保证它赢;
 *   2 库连接没关:WAL 尾巴靠进程退出时由 OS 收,不是一次受控的 checkpoint;
 *   3 没有防重入:SIGINT + SIGTERM 连发会把 `close()` 与收尾日志打两遍。
 *
 * 顺序是硬约束(换序会静默出错):
 *   ⓪ 对同一 SQLite 连接的炼金服务同步停收新探索，不碰已经受理的炉次。
 *   ① 停传输层并等它收尾(失败/超时会留回执，不等于冻结了所有连接或世界);
 *      被摘掉的连接通过 `disconnect()` 写重连快照。
 *   ①¼ 有界等待已受理的后台炼金，然后同步封住配方库读写。超时或等待中断表示仍有结果未知；
 *      不补发、不自动领取，也不回滚此前已提交的配方。
 *   ①½ 居民终存 `npcFlush` —— 把快脑里每位居民的位置 / 经验 / 库存无条件落库一次(平时只按 `NPC_PERSIST_*` 节拍落,
 *      最后一个节拍之后走过的路会丢)。居民库与世界存档在同一个文件里,所以必须在 ③ 关库之前;放在 ② 之后则
 *      「世界已终存、居民还停在更早位置」的两本账在优雅关服时仍然错开。它抛错只进回执,不拦 ② ③;
 *   ② 再 `runtime.close()` —— 终存世界账、玩家快照、在线成员的重连快照(`close()` 自己负责,不依赖 ① 的 disconnect);
 *   ③ 最后关库 —— 库关在 ② 之前会让终存整个落空。
 *
 * 本函数**接管** `runtime.db` 的生命周期(只关 `SqliteDb`;内存库 / 外部注入的非 sqlite 实现不动),
 * 所以只该由「自己开库的入口」(`scripts/play.ts` 以 `dbPath` 装配)调用,不要对测试里别人传进来的库调用。
 */

/** 等传输层关完的上限(毫秒)。socket 迟迟不收尾也不能把停机卡死 —— 终存比等它更重要,超时照做 ②③。 */
export const SHUTDOWN_TRANSPORT_TIMEOUT_MS = 5_000;

/** 一次停机的回执:每一步成没成都留读数,调用方据此打日志,判据据此断言。 */
export interface ShutdownReport {
  /** ① 传输层在上限内收完(false = 超时或抛错;② ③ 照做)。 */
  readonly transportClosed: boolean;
  readonly transportError: string | null;
  /** ①¼ 已封住实际装配的配方库；null 表示该连接上没有这条后台写路径。 */
  readonly alchemyDrain: AlchemyDrainReport | null;
  /** ①½ 居民终存 `npcFlush` 抛了什么(null = 没抛,或调用方没传;抛了不拦 ② ③)。 */
  readonly npcFlushError: string | null;
  /** ② 关房异常，或这次最终世界存档未确认。null 不代表逐人数据已落盘。 */
  readonly closeError: string | null;
  /** ③ 库连接真的关了(内存模式 / 非 sqlite ⇒ false)。 */
  readonly dbClosed: boolean;
  readonly dbError: string | null;
}

const shutdownInFlight = new WeakMap<RoomRuntime, Promise<ShutdownReport>>();
/**
 * 关服各步 catch 里取错因的口,**对任何被抛出的值都不抛**,输出截到 160 字。
 *
 * 为什么不能直接 `String(e)`:`runShutdown` 的承诺是「从不 reject、每一步失败都进回执」,而它的四个 catch
 * 都调本函数 —— 这里自己抛,后面的 `runtime.close()`(世界终存)就不会执行。`String(Object.create(null))`
 * (没有 toString)、toString 抛错的对象、message 的 getter 抛错的 Error、被撤销的 Proxy 都能触发。
 * 取不出文本就退到 `Object.prototype.toString`(只给类型标签),它也抛才给固定占位串;message 不是字符串同样当取不出。
 */
export const errorText = (e: unknown): string => {
  let text: string;
  try {
    const raw: unknown = e instanceof Error ? e.message : String(e);
    if (typeof raw !== 'string') throw new TypeError('错因不是字符串');
    text = raw;
  } catch {
    try {
      text = Object.prototype.toString.call(e);
    } catch {
      text = '[无法取得错因]';
    }
  }
  return text.slice(0, 160);
};

async function runShutdown(
  runtime: RoomRuntime,
  stopTransport: () => Promise<void>,
  transportTimeoutMs: number,
  npcFlush: (() => void) | undefined,
): Promise<ShutdownReport> {
  const db = runtime.db;
  if(originalOrdinaryPlayWriterRoom(runtime)){
    // A generic stopTransport callback is not the selected transport's
    // private exact-C drain, even if it resolves and no player has attached.
    return {transportClosed:false,transportError:null,alchemyDrain:null,npcFlushError:null,
      closeError:'原普通房还须由选择的可信入口确认停收与终存。',dbClosed:false,dbError:null};
  }
  const finishAlchemy = db instanceof SqliteDb ? beginSqliteAlchemyShutdown(db.connection()) : null;
  let transportClosed = false;
  let transportError: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`传输层 ${transportTimeoutMs}ms 内没关完`)), transportTimeoutMs);
    });
    // 同步抛出的 transport 也先成为拒绝的 Promise；封口不能插进调用者当前的同步写栈。
    const stopping = (async () => stopTransport())();
    await Promise.race([stopping, timeout]);
    /* 让 socket 的 `'close'` 事件(它们排在 nextTick 里)全部跑完 ⇒ 被摘连接的 `disconnect()` 落在 ② 之前。 */
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    transportClosed = true;
  } catch (e) {
    transportError = errorText(e);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  /* ①¼ 已有异步炼金并不属于 socket 生命周期：无论传输收尾结果如何，先封住它再让主库退出。 */
  const alchemyDrain = finishAlchemy === null ? null : await finishAlchemy();

  /* ①½ 居民终存:先于 `runtime.close()` 与关库;抛错只记回执,不拦后面两步。没传 ⇒ 不做(回执 null)。 */
  let npcFlushError: string | null = null;
  if (npcFlush !== undefined) {
    try {
      npcFlush();
    } catch (e) {
      npcFlushError = errorText(e);
    }
  }

  let closeError: string | null = null;
  try {
    const closedNow = runtime.close();
    if (closedNow && runtime instanceof RoomRuntime) {
      const issue = runtime.lastDisposeWorldSaveIssue;
      if (issue === 'failed') closeError = '最后一轮世界存档未确认，请检查服务端存档日志。';
      else if (issue === 'in-flight') closeError = '已有世界存档在进行，未执行最后一轮存档，最新进度未确认。';
    }
  } catch (e) {
    closeError = errorText(e);
  }

  let dbClosed = false;
  let dbError: string | null = null;
  if (db instanceof SqliteDb) {
    try {
      db.close();
      dbClosed = true;
    } catch (e) {
      dbError = errorText(e);
    }
  }
  return { transportClosed, transportError, alchemyDrain, npcFlushError, closeError, dbClosed, dbError };
}

/**
 * 优雅停机:停收炼金探索 → 传输收尾 → 等待并封住配方读写 → 居民、房间终存 → 关库。
 * **从不 reject**(每一步的失败都进回执)。
 * 防重入:同一个 `runtime` 重复调用返回**同一个** promise,不会二次终存、二次关库。
 *
 * @param stopTransport 停传输层的口(`scripts/play.ts` 传 `() => srv.close()`);必须在连接全部摘掉后才 resolve。
 * @param npcFlush 居民终存的口(`Assembled.npcFlush`);不传 ⇒ 不做居民终存,回执 `npcFlushError` 为 null。
 */
export function shutdownServer(
  runtime: RoomRuntime,
  stopTransport: () => Promise<void>,
  transportTimeoutMs: number = SHUTDOWN_TRANSPORT_TIMEOUT_MS,
  npcFlush?: () => void,
): Promise<ShutdownReport> {
  const running = shutdownInFlight.get(runtime);
  if (running !== undefined) return running;
  // 先登记回执；stopTransport 的同步开头也可能重入，不允许再启动一轮关库。
  let adopt!: (result: Promise<ShutdownReport>) => void;
  const started = new Promise<ShutdownReport>((resolve) => { adopt = resolve; });
  shutdownInFlight.set(runtime, started);
  adopt(runShutdown(runtime, stopTransport, transportTimeoutMs, npcFlush));
  return started;
}

/* ═══════════════════════ 直接执行时:只打印摘要,不监听 ═══════════════════════
 *
 * `process.argv[1]` 与 `import.meta.filename` 比较是 Node 里判断
 * 「本模块是否被直接运行」的标准做法。用 `endsWith` 而非 `===`,
 * 以兼容 Windows 的路径分隔符与大小写差异。
 *
 * ⚠️ 这里**不调用 `listen`**:本仓铁律是「CI 里不该起真服务」。
 * 将来若要真监听,应放在 `package.json` 的显式脚本里,并复用 `createServer()`。
 */
const invokedDirectly = ((): boolean => {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || entry === '') return false;
  const self = new URL(import.meta.url).pathname;
  return decodeURIComponent(self).endsWith(entry.replace(/\\/g, '/').split('/').slice(-3).join('/'));
})();

if (invokedDirectly) {
  const { summary } = createServer();
  console.log(`[server/src/index.ts] 装配入口(不监听端口)\n${summary}`);
}

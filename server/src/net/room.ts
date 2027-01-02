/**
 * WS-07 · 房间生命周期、权限矩阵与重连快照(零依赖核心)。
 *
 * 用一个**可注入时钟**驱动,所有时间相关断言都是确定性的 ——
 * 测试用 `fixedClock()` 推 60 秒,不真 sleep。
 *
 * 关键状态机
 * ```
 *  (create) ──► OPEN ──(lastPlayerLeft + IDLE_SLEEP_MS 到达)──► SLEEPING
 *                 ▲                                                │
 *                 └──────────(join 触发 wake)──────────────────────┘
 *  任意状态 ──(owner close / 空房超过 EVICT_MS)──► CLOSED
 * ```
 * 断线:成员离开时**不删**成员表,只把 `disconnectedAt` 记上;在
 * `RECONNECT_GRACE_MS`(30 秒)内用同一 token 回来 → 直接恢复快照;
 * 超期 → 记一次 `leave` 并清快照。
 */

import {
  encodeDelta,
  encodeFull,
  decodePacket,
  PacketOp,quantizePos,dequantizePos,
  PROTOCOL_VERSION,
  /* ★ WS-FND-182:地形下行的差量判据(块版本比较)。 */
  diffChunkVersions,
  /* ★ WS-FND-188:NPC 帧的编码口(默认 / 设计图世界的静态表握手后下发一次,★ WS-FND-222 起主世界居民走位还有更新帧;见文件尾的 `npcFrame()`)。
     与地形帧同一层:判定/编码都在共享协议层,房间只提供**数据**。 */
  encodeNpcFrame,
  type NpcWireDef,
} from '../../../shared/net/delta.ts';
/* ★ WS-FND-188:静态 NPC 表(`NPCS` 是**唯一**一份)—— 房间只把它投影上线上的形状,
   不另立第二份名单(两份名单迟早漂,而漂的表现是"某个 NPC 只在一个端存在")。 */
import { activeNpcs } from '../npc/defs.ts';
import type { QuestStatus } from '../npc/dialogue.ts';
import { storyTable } from '../npc/story_wiring.ts';
import { knownWitnessIds } from '../npc/story_witness.ts';
import type { BountyHostPort } from '../npc/bounty_port.ts';
/* ★ WS-FND-182:地形帧的编码口(单块 1032 字节 = 1024 格 + 8 字节块头)。 */
import {
  encodeTerrainFrames,
  terrainChunkKey,
  type TerrainChunkInput,
} from '../../../shared/net/terrain.ts';
import { EntityKind, STATE_FLAG_NAMES, TelegraphShape, type BossState } from '../../../shared/types/wire.ts';
import { ORIGINAL_VALLEY_CRAB_PINCH,readOriginalValleyCrabRings,type OriginalValleyCrabRings }
  from '../../../shared/content/ordinary_valley_crab_pinch.ts';
/* ★ WS-FND-174:世界钟(秒)的慢帧网格(共享冻结层 SLOW_TICK_HZ = 2,即 0.5s = 世界慢帧 dt)。
   worldSecondsOf() 用它把世界的 frameCount / TICK_HZ 读数换算成世界侧逻辑真正比较的那个数。 */
import { SLOW_TICK_HZ, TICK_HZ, RADIUS_PLAYER, BASE_MOVE_SPEED, TICK_MS } from '../../../shared/types/physics.ts';
/* ★ WS-FND-123:Boss 投影的两个容器写口。修前 `upsertBoss` 是全仓**唯一**定义且
   **零调用**(`room.ts` 没有 `projectBosses`,`bossSnapshots()` 只有测试调)⇒
   `state.bosses` 恒空,客户端血条与地面预警只能走 demo 兜底。 */
import { removeBoss, removeWildlife, upsertBoss, upsertWildlife } from './schema.ts';
import {
  AntiCheatRoom,
  InventoryReject,
  ItemSourcePurpose,
  mintItemSourceToken,
  SPEED_WINDOW_TICKS,
  type Clock,
  type InventoryOp,
  type MoveIntent,
  type Verdict,
  type Violation,
} from './anticheat.ts';
import { readGrowthNativeContext } from './original_ordinary_first_hunt_context.ts';
import { readBoboNativeContext } from './original_ordinary_bobo_context.ts';
import type { BoboWorldOperation } from '../bosses/original_ordinary_meadow_bobo.ts';
import { readGrowthEconTerminalHp,readGrowthEconOwn711Core } from './original_ordinary_first_hunt_economy.ts';
import { originalOrdinaryPlayFrameMayAdvance,originalOrdinaryPlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { isActualOriginalOwn711JoinInvocation,isActualOriginalOwn711MoveInvocation,
  isActualOriginalOwn711RoomBasicInvocation,isActualOriginalOwn711FrameInvocation,isActualOriginalOwn711DisconnectInvocation,
  pinOriginalOrdinaryActorSeat,pinOriginalOrdinaryActorAction,pinOriginalOwn711AcquisitionOffer,
  pinOriginalOwn711AcquisitionReader } from './original_ordinary_play_actor.ts';
import {
  AccessMode,
  PartyMode,
  RoomRole,
  RoomStatus,
  createRoom,
  createUser,
  getRoom,
  getUser,
  listRooms,
  saveReconnectSnapshot,
  savePlayerState,
  loadReconnectSnapshot,
  setPartyMode,
  setRoomStatus,
  upsertRoomPlayer,
  totalItemsOf,
  peekItemTotalOf,
  /* ★ WS-FND-156:「起始背包已发」的**库层真值**(发放台账,`repo.ts` §14)。
     这里只搬函数与版本常量,语义写在 `grantStartingInventory` 的判序里。 */
  STARTING_INVENTORY_VERSION,
  claimStartingInventoryGrant,
  migrateStartingInventory,
  readStartingInventoryGrant,
  releaseStartingInventoryGrant,
  /* ★ WS-FND-163(A4):玩家背包账的**读口**(repo §15)。写口在存档主机那一侧
     (`world_sim.saveToDb` 的第 4 参),本文件只负责「导出」与「读回落账」。 */
  loadPlayerLedger,
  observePlayerLedger,
  originalNativeBountyBagDelta,
  readOriginalTownOwnStorageCold,draftOriginalNativeTownOwnStorageBagDelta,
  PLAYER_LEDGER_ITEM_MAX,
  loadPlayerEquipmentState,
  savePlayerLedgers,
  markRoomAssetMetadataLedger,
  markDepartedOrdinaryRoomAssetLedger,
  markOrdinaryFinaleTownLedger,
  ordinaryFinaleTownNativeUsers,
  isOrdinaryFinaleTownRoomId,
  ordinaryFinaleTownFactOf,
  draftOrdinaryFinaleTownColdReturn,
  saveOriginalFinaleTownImmediate,
  ORDINARY_FINALE_REPORT_ID,
  type PlayerLedgerObservation,
  /* ★ WS-FND-165(B1):两段新落库口 ——
     1 `savePlayerSnapshots`(repo §18):等级 / 经验 / 天赋 / 位置 / 血量(玩家快照);
     2 `migrateRoomSystemsIfInstalled`(repo §17):房间系统台账的启动漂移检查。 */
  savePlayerSnapshots,
  migrateRoomSystemsIfInstalled,
  type PlayerSnapshotRow,
  /* ★ WS-FND-163(A1):`room_events` 有界保留的**周期轨**(见 `maybeTrimEvents`)。
     修前它只挂在写入路径上(`writeEvent` 内部)与 VACUUM 上 ⇒ 只读房永不 trim。 */
  trimEvents,
  type DbLike,
  type PlayerLedgerSnapshot,
  type StartingInventoryGrantRecord,
} from '../db/repo.ts';
import {
  createPlayerState,
  createRoomState,
  cloneRoomState,
  type PlayerState,
  type RoomState,
} from './schema.ts';
import { expToNext, MAX_LEVEL, statsAtLevel } from '../../../shared/types/entities.ts';
import { createProgress,setLevel } from '../combat/progression.ts';
import { PARTY_MODES } from '../../../shared/constants/bosses.ts';
/* ★ WS-FND-152:背包容量槽数的**唯一出处**(与冻结层 `statsAtLevel` 同源)。
   修前本文件内联 `8 + (lv-1)` —— 那是同一条规则的第二份实现,改冻结层/改档案都不会
   让容量动一位,而两份数恰好相等 ⇒ 没有判据看得出它们已经分开。 */
import { carryCapacityOfLevel, carryItemCapacity } from '../combat/progression.ts';
import { readOriginalGrowthStrikeCarrier } from '../combat/original_ordinary_growth_combat.ts';
/* ★ WS-FND-163(A3):快照的**范围裁剪**半径 = 既有 AOI 唤醒半径(32 格,
   `server/src/mobs/aoi.ts`)。不新造一个数:同一个「多远算近」的语义在
   攻击结算(`OUT_OF_AOI`)与生物唤醒上都用它,再造一份就是第二份口径。
   ⚠️ net → mobs 的依赖边在本仓**已有先例**(`net/actions/modify_town.ts`
   取 `mobs/spawner.ts` 的 `TOWN_SAFE_RADIUS`),不是新开的层间边。 */
import { AOI_WAKE_DISTANCE } from '../mobs/aoi.ts';
/* ★ WS-FND-155:起始背包 —— **发什么**在冻结表 `shared/constants/starting_inventory.ts`,
   本文件不复制内容表、也不猜容量:「装不装得下」问 `carryCapacityOf`(与容量闸同源),
   截断/截断回执全在那个纯函数 `planStartingInventory` 里。 */
import {
  STARTING_INVENTORY,
  planStartingInventory,
  type StartingInventoryEntry,
  type StartingInventoryPlan,
} from '../../../shared/constants/starting_inventory.ts';
/* ★ 第六轮:`meta.partyTimer/scoreA/scoreB` 的**数据源**在本房间的派对赛局记录里
   (`START_PARTY` 写的那份,单例模块)。只读两个导出,不碰它的写口。 */
import { PartyPhase, endParty, partyStateOf } from './actions/start_party.ts';
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { lstatSync } from 'node:fs';

import { lookupActionHandler } from './actions/action_table.ts';
import { claimOriginalOrchardMillInventory, claimOriginalOrchardKInventory, orchardMillLedgerHash,
  type OriginalOrchardInventoryScope, type OriginalOrchardMillBag, type OriginalOrchardKBag } from './r2_orchard_mill_inventory_scope.ts';
import type { NpcRewardHoldPort } from './actions/npc_talk.ts';
import { claimOriginalNightWhiteBrickInventory,originalNightWhiteBrickRecipe } from './r2_night_own_white_brick_scope.ts';
import { canFenceOriginalOrdinaryNpcJamConnection,fenceOriginalOrdinaryNpcJamConnection,
  hasOriginalNodeSqliteAdapter,isOriginalSugarOwnLocalNativeConnection,isOriginalDawnCreekKilnArchivePrivateNativeRaw,isOriginalDawnCreekOrchardSugarPrivateNativeRaw,isOriginalOrchardPrivateNativeRaw,isOriginalSaltOwnBeaconPrivateNativeRaw,isOriginalCloudOwnEmptyKitPrivateNativeRaw,isOriginalNightOwnRackShiftPrivateNativeRaw,isOriginalDawnTwoWaterlinesPrivateNativeRaw,isV1SwordNativeDb,readOriginalNodeSqliteNativeTransactionActive,SqliteDb,
  isOriginalOwn711SelectedRaw,isOriginalOwn711SelectedWriter,isOriginalOwn711InstallingRaw,isOriginalOwn711TerminalRaw,readOriginalOwn711MechanicsMode as readOriginalOwn711NativeAssetMode,readOriginalFirstHuntGrowthIdentity,readOriginalMeadowBoboGrowthIdentity,
  ownsOriginalOwn711FileRoot,ownsOriginalOwn711FilePlayerSection,ORIGINAL_OWN_711_FILE_EDITION,
  type SqlConnection } from '../db/driver.sqlite.ts';
import { readOriginalOwn711SlotImage,readOriginalOwn711MainhandView,readOriginalOwn711CanonicalBag,readOriginalOwn711TerminalSlotSection,readOriginalOwn711GrantAbsence,
  readOriginalOwn711SelectedGrantWord,type OriginalOwn711SlotImage } from './original_ordinary_wooden_sword_slot.ts';
import { stageOriginalOwn711BagChange,type OriginalOwn711BagChangeEvidence } from './original_ordinary_wooden_sword_action.ts';
import { readGrowthNativeContext as readGrowthEconomyNativeContext,type GrowthNativeContext } from './original_ordinary_first_hunt_context.ts';
import { readBoboEconGear,readBoboEconOwn711Core,readBoboEconTerminalHp,boboEconMaxHp } from './original_ordinary_bobo_economy.ts';
import { readGrowthEconBagTurn,type GrowthEconBagTurn,type GrowthEconBagLeg } from './original_ordinary_first_hunt_economy.ts';
import { readBoboBagTurn,isBoboBagOps,type BoboBagTurn } from './original_ordinary_bobo_economy_permit.ts';
import { isActualBoboEconRaw as isBoboBagRaw } from './original_ordinary_bobo_context.ts';
import { readOriginalOwn711AcquisitionBagProof,readOriginalOwn711AcquisitionDraft,type Own711AssetCheckpoint } from './original_ordinary_wooden_sword_inventory.ts';
import { originalOwn711LogicalWorkStage,type OriginalOwn711WorkBag } from './original_ordinary_wooden_sword_acquisition_rules.ts';
import type { OriginalOwn711AcquireAct } from '../../../shared/types/v1_original_own_711_acquisition.ts';
import { ORIGINAL_OWN_711_MAINHAND_ACTION,type OriginalOwn711MainhandAct } from '../../../shared/types/v1_original_own_711_mainhand.ts';
import { ownsOriginalOrchardPrivateWorldRoot,readOriginalOrchardPrivateFile,type OriginalOrchardPrivateFile }
  from '../db/r2_original_orchard_private_file.ts';
import { ownsOriginalSaltOwnBeaconWorldRoot,readOriginalSaltOwnBeaconFile,type OriginalSaltOwnBeaconFile }
  from '../db/r2_original_salt_beacon_private_file.ts';
import { ownsOriginalSaltOwnBeaconArrival,pinOriginalSaltOwnBeaconActor,readOriginalSaltOwnBeaconNativeFull,type OriginalSaltOwnBeaconArrival,
  type OriginalSaltOwnBeaconHandle } from './r2_original_salt_beacon_private_actor.ts';
import { ownsOriginalCloudOwnEmptyKitWorldRoot,readOriginalCloudOwnEmptyKitFile,type OriginalCloudOwnEmptyKitFile }
  from '../db/r2_original_cloud_empty_kit_private_file.ts';
import { ownsOriginalCloudOwnEmptyKitArrival,pinOriginalCloudOwnEmptyKitActor,readOriginalCloudOwnEmptyKitNativeFull,type OriginalCloudOwnEmptyKitArrival,
  type OriginalCloudOwnEmptyKitHandle } from './r2_original_cloud_empty_kit_private_actor.ts';
import { CLOUD_OWN_EMPTY_KIT_LANDING } from '../world/r2_cloud_own_empty_kit_layout.ts';
import { readDawnTwoWaterlinesFile,readDawnTwoWaterlinesRoot,type DawnTwoWaterlinesFile,type DawnTwoWaterlinesRoot }
  from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import { readDawnWestRoundtripRoomRoot } from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import { readDawnCreekOrchardRoomRoot } from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import { readDawnCreekKilnArchiveRoomRoot } from '../db/r2_original_dawn_creek_kiln_archive_private_file.ts';
import { readDawnCreekOrchardSugarRoomRoot } from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import {isNineRegionNativeRaw,readNineNativeTransactionActive,isCurrentNineFileOperation} from '../db/r2_nine_region_file.ts';
import {parseNineCheckpoint,nineLocation,type NineScope,type NineLocation,type NineCheckpoint,type NineBodyPin,type NineFoot} from '../db/r2_nine_region_contract.ts';
import {BodyState} from '../../../shared/types/physics.ts';
import {readSugarOwnLocalRoot,type SugarOwnLocalRoot} from '../db/r2_original_sugar_own_local_private_file.ts';
import {ownsSugarOwnLocalBagTurn} from './r2_original_sugar_own_local_inventory.ts';
import type {SugarOwnLocalAction} from '../../../shared/types/r2_original_sugar_own_local_private_play.ts';
import { isOriginalArchiveCaseRelayPrivateNativeRaw } from '../db/driver.sqlite.ts';
import { readArchiveCaseRelayRoomRoot,readOriginalArchiveCaseRelayFile,
  type OriginalArchiveCaseRelayFile } from '../db/r2_original_archive_case_relay_private_file.ts';
import { ownsDawnTwoWaterlinesPhoneBinding,type DawnTwoWaterlinesPhoneBinding }
  from './r2_original_dawn_two_waterlines_private_service.ts';
import { ownsOriginalNightOwnRackShiftWorldRoot,readOriginalNightOwnRackShiftFile,type OriginalNightOwnRackShiftFile }
  from '../db/r2_original_night_rack_shift_private_file.ts';
import { ownsOriginalNightOwnRackShiftArrival,pinOriginalNightOwnRackShiftActor,readOriginalNightOwnRackShiftNativeFull,type OriginalNightOwnRackShiftArrival,
  type OriginalNightOwnRackShiftHandle } from './r2_original_night_rack_shift_private_actor.ts';
import { NIGHT_OWN_RACK_SHIFT_LANDING } from '../world/r2_night_own_rack_shift_layout.ts';
import { isOriginalWindShiftOrderPrivateNativeRaw } from '../db/driver.sqlite.ts';
import { readOriginalWindShiftOrderFile,readOriginalWindShiftOrderActorRoot,readOriginalWindShiftOrderActorImage,
  type OriginalWindShiftOrderFile,type OriginalWindShiftOrderRoot } from '../db/r2_original_wind_shift_order_private_file.ts';
import { pinOriginalWindShiftOrderActor,readOriginalWindShiftOrderNativeFull,type OriginalWindShiftOrderHandle }
  from './r2_original_wind_shift_order_private_actor.ts';
import { isSwordSourceWriter, type SwordCheckpoint, type SwordIssueDraft, type SwordSourceWriter } from '../db/v1_sword_issues.ts';
import type { CurrentSwordUnits, SwordLedgerWrite } from '../db/v1_sword_custody.ts';
import { bindNativeLongPlayerSnapshotOmission, isNativeWorld, hasExactNativeWorldPrototype,
  sameNativeWorldMethod, nativeWorldOriginalMethod, type NativeWorld, type NativeBasicWildlifeHit,
  type OriginalOwn711WorldOffer, type NativeOrdinaryTerrainGeneration, installNativeOrdinaryTerrainRoomReader } from './native_world_port.ts';
import type { NativeStorefront, StorefrontRequest } from '../systems/depot.ts';
import type { StorefrontActionContext } from './actions/buy_item.ts';
import type { NativeBrickOverflowReadPort, NativeStoneAxeAlchemyOverflowReadPort, NativeLegacyBottleAlchemyOverflowReadPort } from './actions/use_alchemy_furnace.ts';
import { bindOriginalBountyNetActionRead,type OriginalNativeBountyOwnCold,type OriginalNativeBountyNetCapacityRead }
  from '../quests/native_bounty_recovery.ts';
import { bindOriginalTownStorageResetContext,originalTownStorageSelected,pinOriginalTownStorage,
  registerOriginalTownStorageRoomPrototype } from './original_town_storage_generation.ts';
import { ORIGINAL_TOWN_OWN_STORAGE as TOWN_OWN_STORAGE,readOriginalTownOwnStorageRequest,originalTownStorageRevision,
  type OriginalTownOwnStorageRequest } from '../../../shared/types/r2_original_town_own_storage.ts';
import { emptyOriginalTownStorage,draftOriginalTownStorageTransfer,originalTownStorageRevisionOf,originalTownStorageRowsOf,
  type OriginalTownStorageWire } from '../db/original_town_own_storage_ledger.ts';
import { bindItemSource,unbindItemSource } from './actions/item_source.ts';
import type { NativeToastOvenReadPort, NativeToastOvenRelightPort } from './actions/craft.ts';
import { EXTINGUISH_RADIUS } from '../combat/cooking.ts';
import { ORIGINAL_TOAST_OVEN, originalToastRelightAck, originalToastRelightTagged } from '../../../shared/net/original_toast_oven.ts';
import { placeBlock, type PickupFullReadPort, type PickupGroundPrefixPort } from './actions/material.ts';
import { tameOwnerOf, type NativeInitialWildFeedPort } from './actions/breed_tame.ts';
import { notImplemented } from './actions/not-implemented.ts';
import { hasOrdinaryV1NpcLedgerScope, knownQuestIds, mergeNpcTalkQuests, npcQuestStatesOf, npcStoryMarksOf, npcTalk, npcTalkLedgerOf, npcTalkQuestCodesOf, restoreNpcTalkQuests, restoreStoryWitness, storyWitnessOf, type NpcStoryMarks, type NativeNpcMain3RewardRead, type NativeNpcMain3RewardOverflowPort } from './actions/npc_talk.ts';
/* ★ WS-FND-131:世界换代时**顺带**给玩家睡眠登记换代(唯一的换代点在
   `dispatchAction` 的 RESET_WORLD 成功那一刻,见那里的注释)。
   ⚠️ 不引入运行时环:`actions/sleep.ts` 只 `import type` 本文件的类型(擦除)。 */
import { bumpSleepGeneration, forgetSleepWorldClock, noteSleepWorldSeconds } from './actions/sleep.ts';
import type { ActionContext, AlchemyForgePort } from './actions/types.ts';
/* 物质层的模块级常量(`PICKUP_RADIUS` / `ITEM_ID_SET`)与 `numField` 随那 4 个动作
   一起搬去了 `net/actions/material.ts` —— 它们只为那 4 个 case 存在,留在这里就是死代码。 */

/** 空集合常引用 —— `grantedSourcesFor` 无凭证时返回它,避免每次分配。 */
const EMPTY_SOURCE_SET: ReadonlySet<string> = new Set<string>();

/* ═══════════════════════════ 1. 参数表 ═══════════════════════════ */

/** 无人活动 60 秒 → 自动休眠(手册 §7.1 生命周期)。 */
export const IDLE_SLEEP_MS = 60_000;
/** 断线 30 秒内可原样重连。 */
export const RECONNECT_GRACE_MS = 30_000;
/** 休眠房再无人问津 24 小时 → 关闭(释放内存)。 */
export const EVICT_MS = 24 * 60 * 60 * 1000;
/** 单个玩家两次心跳之间超过此值判定为掉线。 */
export const HEARTBEAT_TIMEOUT_MS = 5_000;
/** 每帧最多处理的动作条数(防止单帧被灌爆)。 */
export const MAX_ACTIONS_PER_TICK = 64;

/**
 * ★ **自动存档的墙钟周期 = 30 秒**(owner 裁定 2026-11-20:像 Minecraft 一样
 * 自动保存 —— **不提供**手动 `SAVE`/`LOAD` 动作)。
 *
 * ## 为什么是「周期」而不是「手动动作」
 * 手动存档在多人房里没有正确答案:谁有权存?存的是谁的世界?而丢档的代价由
 * 玩家承担(他可以「忘了存」)。⇒ 存档是**服务端职责**,与帧循环同一个生命周期。
 *
 * ## 两条触发轨,取**先到者**
 * ```
 * 帧节流  AUTOSAVE_FRAME_INTERVAL = 20 帧(32Hz ⇒ 0.625 秒)  ← 既有口径(WS-FND-02 C25 钉着)
 * 墙钟轨  AUTOSAVE_INTERVAL_MS    = 30 秒                ← 本常量
 * ```
 * 保留帧节流不是遗留:它是「32Hz 下不许每帧写库」的**下界**(去掉就退化成 32Hz
 * 写库,C25 当场红);墙钟轨补的是帧节流**保证不了**的那一半 —— 房间被低频驱动
 * (`step()` 一秒才来一次、或长时间没人推进)时,「至少每 30 秒落一次盘」才是
 * 可兑现的承诺。
 *
 * ## 失败面全部是可观测量
 * `lastSaveAt` / `saveCount` / `lastSaveError` / `saveFailCount` / `saveErrors`
 * —— 失败**不抛**(那会让一帧的写库错误掀掉整个房间),但也**不静默**
 * (见 `saveWorldNow()`)。丢档最怕的不是写失败,是**没人知道**它失败过。
 */
export const AUTOSAVE_INTERVAL_MS = 30_000;

/** 帧节流:每 20 帧一次低频落盘(32Hz ⇒ 0.625 秒;`tests/WS-FND-02` C25 钉着这个数)。 */
export const AUTOSAVE_FRAME_INTERVAL = 20;

/**
 * ★ WS-FND-165(B1):**玩家快照的周期轨** —— 具名间隔(10 秒)。
 *
 * ## 修前缺陷(实测)
 * ```text
 * users.level / pos_x / pos_y / hp  只在 join / 断线那一刻定格(重连快照那条路)
 * users.exp / talent_json           生产 **0 写入**
 * ```
 * ⇒ 进程崩在两次入场之间,这一段期间的等级 / 经验 / 位置 / 血量**全丢**。
 *
 * ★ 现状(WS-FND-319 订正):上面是 165 之前的形态。`users.*` 现在由本轨每 10 秒写;
 * 而重连入场读的是另一张表的 `room_players.snapshot_blob`(不是 `users.*`),
 * 它原先同样只在 join / 断线时写 ⇒ 重启后位置回出生点。现在同一轨(以及 `leave()` / `close()`)
 * 也刷新该 blob(`refreshReconnectSnapshots`),两张表的位置最多相差一个周期。
 *
 * ## 为什么是独立的一条轨,而不是合并进 `AUTOSAVE_INTERVAL_MS`
 * 两者是**不同性质**的写:自动存档写的是「世界」(生物 mem / 背包账 / 台账),
 * 这条写的是「人」(等级 / 经验 / 天赋 / 位置 / 血量)。合成一条的后果是
 * 「想让人物状态更及时 ⇒ 连带把整份世界存档频率提上去」(或反之),而那两个
 * 频率本来就该各自调。⇒ 各给一个**具名常量**,谁也别搭谁的便车。
 *
 * 10 秒的口径:一次崩溃最多丢 10 秒的移动/血量(与 `HEARTBEAT_TIMEOUT_MS`
 * 同一量级),而写入量是「在场玩家数 × 一次事务 / 10s」—— 与 30 秒的整份
 * 世界存档相比仍是小头。
 */
export const PLAYER_SNAPSHOT_INTERVAL_MS = 10_000;

/**
 * ★ WS-FND-450(短周期落库轨):**背包账与它的撕裂搭档**同一事务落库的周期 —— 具名间隔(5 秒)。
 *
 * ## 它补的是哪一段
 * 背包账(`users.inventory_json`,含 `$q` 差事账 / `$m` 主线)原先只随 `saveWorldNow`
 * (`AUTOSAVE_INTERVAL_MS` = 30 秒)落库 ⇒ SIGKILL / 断电最多丢最近 30 秒的账。
 * 又不能只把账单独提速:放置 / 拆除 / 拾起 / 丢弃同时改「背包账」与「格子 / 地面掉落」,
 * 账 5 秒落一次、地形仍 30 秒落一次,就会造出**放置丢件 / 拆除复制**(现状没有的回归)。
 * ⇒ 本轨在**同一个事务**里写:背包账 + `$q` / `$m`、玩家快照、地形脏块(含世界状态行)、
 * 结算台账、运行时五段整行;提交成功后才推进各处水位(回滚则一个都不推进、脏标记保留)。
 *
 * ## 为什么是独立常量,而不是改 `AUTOSAVE_INTERVAL_MS`
 * `AUTOSAVE_INTERVAL_MS`(30 秒)与 `PLAYER_SNAPSHOT_INTERVAL_MS`(10 秒)的**值与文档注释都不动**:
 * 它们各自钉着既有判据与调度口径。本轨与它们并列、互不联动,与玩家快照轨同款
 * 可观测字段(`lastLedgerTrackAt` / `ledgerTrackCount` / `ledgerTrackErrors` / …)。
 *
 * ## 退回口径
 * 若用户裁定退回「只写账 + 玩家快照 + 地面掉落」三段:去掉地形与台账两段即可,
 * 代价是「账 5 秒 / 地形 30 秒」的撕裂窗口重新出现。
 */
export const LEDGER_TRACK_INTERVAL_MS = 5_000;

/**
 * ★ WS-FND-163(A1):`room_events` **有界保留的周期轨** —— 具名间隔(30 秒)。
 *
 * ## 修前缺陷
 * `repo.ts#trimEvents` 早就写好且**幂等**,但它的触发点只有两个:
 * ```text
 * 1 writeEvent 内部(写入路径)  ⇒ 有写入才会 trim
 * 2 VACUUM / 外部维护           ⇒ 不在进程生命周期里
 * ```
 * ⇒ **只读房**(没人写审计流水:零违规、房间状态不变)永远不会 trim;
 *   而「库不会涨」这条承诺不该依赖「恰好有人在写流水」。
 *
 * ## 为什么是**独立**的轨,而不是搭在存档周期(`saveWorldNow`)上
 * 后者会在三种情形下**什么都不做**(没有库 / 没有世界源 / 上次失败仍在退避窗)。
 * 搭在它上面 ⇒ 「没有世界源的房间,审计流水永不回收」—— 那与修前那个
 * 「只读房永不 trim」是同一个缺陷换个入口。
 * ⇒ 本轨只依赖「有库 + `step()` 被驱动」,与存档能不能做成**无关**。
 *
 * ## 与 `AUTOSAVE_INTERVAL_MS` 同为 30 秒但**不共用**常量
 * 两者是两条独立承诺(「世界状态多久落一次盘」/「审计流水多久收一次」),
 * 合并成一个常量会让「单独调其中一个」变成「顺手把另一个也改了」——
 * 而那两个数之间没有任何必须相等的关系。
 */
export const EVENT_TRIM_INTERVAL_MS = 30_000;

/**
 * ★ WS-FND-172(接线):允许喂给 `AntiCheatRoom` 的**帧间隔上限**(毫秒)。
 *
 * ## 为什么需要这条上限(`ac.tick(t, frameMs)` 的分母语义)
 * `frameMs` 是速度窗口的**分母** ⇒ 分母越大、窗口读数越低(**稀释**)。
 * 而本文件里那行 `ac.tick` 在 `status !== OPEN` **早退之后**
 * ⇒ 房间休眠(无人活动 `IDLE_SLEEP_MS` / 暂停)期间一帧都不调它
 * ⇒ **唤醒后首个差值是整段休眠时长**(以秒计)。照传 ⇒ 读数被稀释到几乎为 0
 * ⇒ 反作弊当场失明 —— **比不接线更糟**。
 *
 * ## 250ms 这条线怎么划的(★ 为什么不随 `TICK_HZ` 推导)
 * 它分的是**两类差值**,而这两类的界线与帧率无关:
 *   · 「调度抖动」(GC / 事件循环被占 / 宿主定时器粒度)—— 数十毫秒量级;
 *   · 「休眠 / 暂停 / 长时间停摆」—— 差值**以秒计**。
 * 标称帧步长的约 **8 倍**是这条线的落点:20Hz ⇒ 8 × 50 = 400ms 也算「抖动」;
 * owner 裁定的 32Hz(31.25ms)⇒ 8 × 31.25 = **250ms**,仍落在两类之间,
 * 而它同时是既有取值 ⇒ **保持 250**。
 * ⚠️ **刻意不写成 `8 × 1000 / TICK_HZ`**:按帧推导会让 20Hz 从 250ms 挪到 400ms
 * (判据值变化 = 无谓回归),而且「抖一点还是停久了」本来就是**绝对时间**的量纲 ——
 * 帧率变了,抖动与休眠的真实尺度没变 ⇒ 阈值不该随帧率漂移。
 * 超上限或**为负**(时钟回拨)的差值一律**丢弃**(`tick(t)` 不传 ⇒ 分母保持上一次
 * 的实测值),并计一次 `RoomRuntime.acFrameGapDiscarded`(丢弃必须可观测,不许静默)。
 * **0 毫秒不丢弃**:那是补跑帧可能量到的读数,计入窗口平均(WS-FND-915);窗口平均仍为 0
 * (时钟没走)时,照丢弃处理并计数。
 *
 * ## 为什么导出
 * 它是判据的**锚**:测试要按它构造「正常抖动 / 休眠唤醒」两组差值。
 */
export const AC_FRAME_GAP_MAX_MS = 250;

/**
 * 存档失败日志的环形上限(诊断够用即可,不随房间寿命增长)。
 *
 * ★ P2(2026-11-21)并发修点:修前那条上限小到「同一段时间里多名玩家一起失败」
 * 时更早的错因会被挤掉(单槽字段 `lastSaveError` 更是只剩最后一份)。这里放宽到
 * 足以留住并发的那几份,且**仍是**有界环形 —— 放宽 ≠ 变成无界。
 */
export const SAVE_ERROR_LOG_MAX = 32;

/**
 * 存档失败后的**退避上界**(帧)。
 *
 * 退避按帧指数增长(`autosaveBackoffFrames`),封顶在这里(与墙钟轨同一量级):
 * 「库里写不进去」不该变成每秒一次的重试,但也不该永久放弃。
 *
 * ⚠️ 刻意**不导出**:它是调度内部量,进 `docs/COVERAGE-MATRIX.md` 的普查块只会
 * 多一条与判据无关的行;判据读 `autosaveState()` 的读数。
 */
const AUTOSAVE_BACKOFF_MAX_FRAMES = 600;

/**
 * 两条**短周期落库轨**(玩家快照轨 WS-FND-165、账轨 WS-FND-450)失败退避窗的单位是**墙钟毫秒**。
 *
 * ## 为什么不再按帧
 * 修前这两条轨的窗按 `state.meta.tick` 计,而 `meta.tick` 只在 `status === OPEN` 时前进:
 * 轨失败一次后房间休眠,窗永不过期,休眠期间账与人物状态不再落库。可这两条轨被特意放在
 * `step()` 里 `status !== OPEN` 早退**之前**(为的就是休眠房里也要落住),失败一次就把这个意图自己取消了。
 * 墙钟(`this.clock.nowMs()`:生产缺省 `Date.now()`,判据注入 `fixedClock`)在休眠时照常走。
 *
 * ## 数值来源(不另立常数,只是把既有两个帧常量按标称 `TICK_HZ` 换成毫秒)
 * ```text
 * 首窗  TRACK_BACKOFF_FIRST_MS = AUTOSAVE_FRAME_INTERVAL × 1000 / TICK_HZ     = 20 × 1000 / 32  =    625
 * 封顶  TRACK_BACKOFF_MAX_MS   = AUTOSAVE_BACKOFF_MAX_FRAMES × 1000 / TICK_HZ = 600 × 1000 / 32 = 18750
 * ```
 * 标称帧率下与修前的退避等价;两个帧常量的**值不动**(自动存档轨仍按帧用它们:它在
 * `status !== OPEN` 早退之后,休眠房里根本不跑,不属于同一个缺陷)。
 *
 * ⚠️ 首窗(625ms)比账轨周期(`LEDGER_TRACK_INTERVAL_MS` 5 秒)与快照周期(10 秒)都短:
 * 前几次失败时真正限速的是周期闸,窗只在连续失败翻到比周期长之后才成为约束
 * (账轨第 5 次、快照轨第 6 次起)。这与修前在 32Hz 下的行为一致,不是本次引入的变化。
 *
 * ⚠️ 刻意**不导出**(与 `AUTOSAVE_BACKOFF_MAX_FRAMES` 同一理由):调度内部量,判据读
 * `ledgerTrackState()` 与私有字段的读数。
 */
const TRACK_BACKOFF_FIRST_MS = (AUTOSAVE_FRAME_INTERVAL * 1000) / TICK_HZ;
const TRACK_BACKOFF_MAX_MS = (AUTOSAVE_BACKOFF_MAX_FRAMES * 1000) / TICK_HZ;

/** 一次失败之后的退避窗(毫秒):`0`(之前没在退避)⇒ 首窗;之后每次翻倍、封顶。成功时由调用方归零。 */
function nextTrackBackoffMs(prevMs: number): number {
  return prevMs === 0 ? TRACK_BACKOFF_FIRST_MS : Math.min(prevMs * 2, TRACK_BACKOFF_MAX_MS);
}

/**
 * 每帧**每名在线玩家**的动作份额下限。
 *
 * 份额 = `floor(MAX_ACTIONS_PER_TICK / 在线人数)`,但不低于本常量 ——
 * 在线人数超过整房预算的格数时,人均份额算出来是 0(等于谁都不能动),
 * 那不是收紧而是瘫痪。
 */
const MIN_ACTIONS_PER_TICK_PER_PLAYER = 1;

/** 入场三方交叉校验的**有界**台账容量(并发入场不再「只剩最后一份」)。 */
const JOIN_AUDIT_LOG_MAX = 64;
/** 世界侧移除证据(成功/失败各留一条)的有界台账容量。 */
const REMOVAL_LOG_MAX = 64;
/** 「待重试移除」与「重进」撞车的有界台账容量(见 `dropPendingRemovalOnJoin`)。 */
const REMOVAL_CONFLICT_LOG_MAX = 64;

/**
 * 触发一次存档的**原因**(写进 `lastSaveReason`,失败日志里也带)。
 *
 * 为什么要有它:只看 `saveCount` 涨了,分不清「周期到了」与「玩家退出触发的」
 * —— 而这两件事在排查「为什么这一版存档里少了一个人」时是完全不同的答案。
 */
export type AutosaveReason = 'frame' | 'interval' | 'leave' | 'dispose' | 'reset' | 'manual';

type DisposeWorldSaveIssue = 'failed' | 'in-flight';
type WorldSaveAttempt = 'saved' | 'not-applicable' | DisposeWorldSaveIssue;

/**
 * ★ WS-FND-450(短周期落库轨):宿主 `saveLedgerTrackToDb` 的返回读数(同一事务里六类写入各落了多少)。
 *
 * 声明在房间侧而不是从 `WorldSim` 导入:房间只依赖 `WorldSaveHost` 这个窄接口,
 * 不为了一个返回类型多拉一条跨目录 import(模块边界判据 WS-FND-244 的边表不动)。
 */
export interface LedgerTrackHostReport {
  ledgerSaved: number;
  ledgerSkipped: number;
  snapshotsSaved: number;
  snapshotsSkipped: number;
  snapshotsDropped: number;
  systemsRow: number;
  systemsKeys: number;
  runtimeRow: number;
  runtimeBytes: number;
  chunksSaved: number;
  chunkBytes: number;
  roofsBytes: number;
  dirtyChunks: number;
  totalChunks: number;
  worldStateRow: number;
  worldStateBytes: number;
}

/**
 * `meta.partyTimer` 的上界:24 小时。
 *
 * 为什么要有:`partyTimer` 在线上是 **POS 类型**(i32 × 1024),而它载的是**秒数**。
 * 超长的值(时钟回拨 / 模式表被人改成天文数字)会让这个字段写出一个编码器
 * 只能按 i32 截断的数 —— 客户端读回一个**负数剩余时间**,而那不报错。
 * 取 24h:四种模式最长 180s,留出的余量已是三个数量级,不会卡住真实值。
 */
export const MAX_PARTY_TIMER_SEC = 24 * 60 * 60;

/**
 * 打盹超时:30 分钟。
 *
 * 这是「玩家去吃了顿饭」与「玩家真的走了」的分界。取值理由:
 *   * **不取 5 分钟** —— 泡杯茶回来发现被踢是体验灾难;
 *   * **不需要更短** —— `AFK_EXP_RATIO = 0.3`(手册 §4.1)本身已经是防挂机机制,
 *     挂机收益只有 30%,不必再用短超时叠加第二重惩罚。
 *
 * **超时后不 disconnect**:房间上限只有 4~16 人,若打盹 30 分钟就释放名额,
 * 16 人房里有人去吃饭、回来时名额可能已被新人占满,他就回不来了。
 * **占着席位比踢掉更友好**,且房间本身有「60 秒无人在线休眠」兜底,
 * 资源不会被真正浪费。
 *
 * 超时只影响两件事:退出经验分配、退出 Boss 个人掉落归属。
 * WS-10 侧算经验分配时请引用本常量,不要另立一份。
 */
export const AFK_TIMEOUT_MS = 30 * 60 * 1000;

/* ═══════════════════════════ 2. 动作与权限矩阵 ═══════════════════════════ */

export const RoomAction = {
  MOVE: 'MOVE',
  ATTACK: 'ATTACK',
  PLACE_BLOCK: 'PLACE_BLOCK',
  BREAK_BLOCK: 'BREAK_BLOCK',
  PICKUP_ITEM: 'PICKUP_ITEM',
  /* ★ WS-FND-154:**采集**(对「可采集物」,即内容表 §3.1 自然资源的物件)。
     与 `BREAK_BLOCK`(权限位 build、对任意物件)是两件事:采集是**基础生存动作**
     (权限位 baseline,游客也能采),前置 = 距离 + 工具(工具族词条由内容表派生),
     判序与零副作用面见 `actions/gather.ts` 的文件头。 */
  GATHER: 'GATHER',
  DROP_ITEM: 'DROP_ITEM',
  CRAFT: 'CRAFT',
  USE_ALCHEMY_FURNACE: 'USE_ALCHEMY_FURNACE',
  OPEN_CHEST: 'OPEN_CHEST',
  USE_OWN_CHEST: 'USE_OWN_CHEST',
  SLEEP: 'SLEEP',
  START_PARTY: 'START_PARTY',
  SET_ROOM_ACCESS: 'SET_ROOM_ACCESS',
  SET_PARTY_MODE: 'SET_PARTY_MODE',
  KICK_MEMBER: 'KICK_MEMBER',
  SET_MEMBER_ROLE: 'SET_MEMBER_ROLE',
  RESET_WORLD: 'RESET_WORLD',
  CLOSE_ROOM: 'CLOSE_ROOM',
  MODIFY_TOWN: 'MODIFY_TOWN',
  PLACE_AUTOMATION: 'PLACE_AUTOMATION',
  WIRE_EDIT: 'WIRE_EDIT',
  BREED_TAME: 'BREED_TAME',
  USE_ITEM: 'USE_ITEM',
  /* ★ WS-FND-77 A-4:百货店购买(`515 无人自助售货摊` 的字面量
     「上架......供游客购买」)。此前 `CLOUD_DEPOT` 的购买语义**没有入口**:
     `depot.buy` 只有测试在调。加这一条把「买」变成一个可授权、可回执、
     可判定的动作(判序见 `actions/buy_item.ts`)。 */
  BUY_ITEM: 'BUY_ITEM',
  /* ★ WS-FND-188:**与 NPC 说话**(世界里的那 4 个人此前看不见也点不到)。

     为什么它是一条 `RoomAction` 而不是一条新报文:说话是**玩家意图**,
     与采集/开箱同一类 —— 它必须走同一条动作路由(权限位 / 单帧预算 /
     幂等与反作弊 / 回执出口),才能被授权、被限流、被回执。
     另开一条报文 = 那四件事各写一遍(本仓 1 号病根)。

     ⚠️ `npcId` 由**客户端**报(它认得自己点的是谁),但服务端**不信**它:
     距离与"附近到底是谁"由 `npcAt()` 在权威坐标上重算
     (见 `actions/npc_talk.ts` 的判序)—— 客户端报的只用来对账。 */
  NPC_TALK: 'NPC_TALK',
  /* ★ WS-FND-266:悬赏板。接取 / 交付居民发布的悬赏,`payload.op` = LIST / ACCEPT / TURN_IN。
     为什么是**一条**动作带 `op`,而不是三条:三者共享同一套前置(权限 / 宿主板口 / 等级口 / 发布者对账),
     拆开就是三份判序;而且动作个数是 18 / 38 / 136 / 154 逐个钉着的数,多一条是「动作面长了一条」的显式信号。
     ⚠️ 发布者以**板端口**的 `issuerOf(questId)` 为准,报文里的 `npcId` 不参与
     (防「站在 A 旁边替 B 的单交付」;见 `actions/bounty_board.ts`)。 */
  BOUNTY_BOARD: 'BOUNTY_BOARD',
} as const;
export type RoomAction = (typeof RoomAction)[keyof typeof RoomAction];

export interface RolePermissions {
  /** 基础生存动作(移动/攻击/拾取)。 */
  baseline: boolean;
  /** 允许建造 / 拆除。 */
  build: boolean;
  /** 允许布线 / 放自动化件。 */
  wiring: boolean;
  /** 允许改公共储物箱。 */
  publicStorage: boolean;
  /** 允许动城镇安全区与图腾。 */
  town: boolean;
  /** 允许开派对 / 设模式。 */
  party: boolean;
  /** 允许管理成员。 */
  manage: boolean;
  /** 允许改房间属性(密码/容量)。 */
  configure: boolean;
  /** 允许重置世界 / 关房。 */
  destructive: boolean;
}

/**
 * 权限矩阵。语义要点(与手册 §7.1 权限矩阵逐格对应):
 *  GUEST 是「游客/访客」——能玩能捡,不能建造、不能布线、不能开箱、不能办派对。
 *  这正是测试里「越权被拒」的判定依据。
 */
export const PERMISSION_MATRIX: Readonly<Record<RoomRole, RolePermissions>> = {
  OWNER: {
    baseline: true, build: true, wiring: true, publicStorage: true,
    town: true, party: true, manage: true, configure: true, destructive: true,
  },
  ADMIN: {
    baseline: true, build: true, wiring: true, publicStorage: true,
    town: true, party: true, manage: true, configure: false, destructive: false,
  },
  MEMBER: {
    baseline: true, build: true, wiring: true, publicStorage: false,
    town: false, party: false, manage: false, configure: false, destructive: false,
  },
  GUEST: {
    baseline: true, build: false, wiring: false, publicStorage: false,
    town: false, party: false, manage: false, configure: false, destructive: false,
  },
};

/** 动作 -> 所需权限位。baseline 类动作永远允许(只要在房里)。 */
export const ACTION_PERMISSION: Readonly<Record<RoomAction, keyof RolePermissions>> = {
  MOVE: 'baseline',
  ATTACK: 'baseline',
  PICKUP_ITEM: 'baseline',
  DROP_ITEM: 'baseline',
  SLEEP: 'baseline',
  USE_OWN_CHEST: 'baseline',
  BREED_TAME: 'baseline',
  /* 使用道具是基础生存动作:吃/喝/投掷都不要求角色权限。
     具体的**能用哪一件**由世界侧判定(未知道具 ⇒ 明确拒绝),不靠权限位表达。 */
  USE_ITEM: 'baseline',
  /* 购买(515 无人自助售货摊)是**基础生存动作**:游客也能在别人的店里买 ——
     能不能成交由世界侧判(`depot.buy` 的定价/库存),不由权限位表达。 */
  BUY_ITEM: 'baseline',
  PLACE_BLOCK: 'build',
  BREAK_BLOCK: 'build',
  /* ★ WS-FND-154:采集是**基础生存动作**(手册 §7.1 的 GUEST 是「能玩能捡」)。
     「这一格能不能采」「工具够不够」「站得够不够近」三件事全在动作层判
     (`actions/gather.ts`),不由权限位表达 —— 权限位只回答「你是谁」。 */
  GATHER: 'baseline',
  CRAFT: 'build',
  PLACE_AUTOMATION: 'wiring',
  WIRE_EDIT: 'wiring',
  OPEN_CHEST: 'publicStorage',
  /* ★ WS-FND-248:炼金台改认 `build`(MEMBER 起可炼,GUEST 不可)。修前是 `publicStorage`,
     而 MEMBER 没有那一位 ⇒ 只有 OWNER / ADMIN 能炼,「人人能炼金」落空。
     只换这一个动作的权限位;`PERMISSION_MATRIX` 不动(`OPEN_CHEST` 仍是 `publicStorage`)。 */
  USE_ALCHEMY_FURNACE: 'build',
  MODIFY_TOWN: 'town',
  START_PARTY: 'party',
  SET_PARTY_MODE: 'party',
  KICK_MEMBER: 'manage',
  SET_MEMBER_ROLE: 'manage',
  SET_ROOM_ACCESS: 'configure',
  RESET_WORLD: 'destructive',
  /* ★ WS-FND-188:与 NPC 说话是**基础生存动作**(游客也能问路)。
     「附近有没有人」「站得够不够近」两件事在动作层用权威坐标判
     (`actions/npc_talk.ts`),不由权限位表达 —— 权限位只回答「你是谁」。 */
  NPC_TALK: 'baseline',
  /* ★ WS-FND-266:悬赏板同样是**基础生存动作**(游客也能接单交付,与 NPC_TALK / BUY_ITEM / GATHER 同档;方案裁定项 R4)。
     「站得够不够近」「发布者是谁」在动作层用权威坐标与板端口判(`actions/bounty_board.ts`),不由权限位表达。 */
  BOUNTY_BOARD: 'baseline',
  CLOSE_ROOM: 'destructive',
};

export function can(role: RoomRole, action: RoomAction): boolean {
  const perms = PERMISSION_MATRIX[role];
  if (!perms) return false;
  return perms[ACTION_PERMISSION[action]] === true;
}

/* ═══════════════════════════ 3. 会话与成员 ═══════════════════════════ */

/**
 * 成员在场态。
 *
 * `AFK` 与 `AFK_EXPIRED` 的区别就是 `AFK_TIMEOUT_MS`(30 分钟)这条线:
 * 前者还吃 30% 经验,后者完全退出经验与掉落归属 —— 但**两者都仍占席位**。
 *
 * 语法:用 `as const` 对象替代 `enum`(FREEZE.md §0 硬禁令)。
 */
export const MemberPresence = {
  /** 清醒在线。 */
  ACTIVE: 'ACTIVE',
  /** 打盹未超时(< 30 分钟):吃 30% 经验(手册 §4.1 `AFK_EXP_RATIO`)。 */
  AFK: 'AFK',
  /** 打盹已超时(≥ 30 分钟):退出经验分配与个人掉落归属,但仍占席位。 */
  AFK_EXPIRED: 'AFK_EXPIRED',
  /** 断线(App 已关),与打盹正交。 */
  OFFLINE: 'OFFLINE',
} as const;
export type MemberPresence = (typeof MemberPresence)[keyof typeof MemberPresence];

/** 在场态的显示名(日志与审计用)。 */
export const MEMBER_PRESENCE_LABEL: Readonly<Record<MemberPresence, string>> = {
  ACTIVE: '清醒',
  AFK: '打盹',
  AFK_EXPIRED: '打盹超时',
  OFFLINE: '离线',
};

/* ═══════════ 1.5 加入凭证:签发 → 校验闭环(审计 P0-1)═══════════ */

/**
 * 加入凭证的载荷 —— 它是**服务端签发的声明**,不是客户端可以自己填的字段。
 *
 * ## 为什么是这三件事,少一件就有一条绕过路径
 * ```
 * userId       缺 ⇒ 拿到别人的 token 就能冒充别人(旧实现:`?userId=u_owner` 即成房主)
 * roomId       缺 ⇒ A 房签发的凭证可以拿去进 B 房(跨房重放)
 * expiresAtMs  缺 ⇒ 凭证永不过期 ⇒ 泄漏一次 = 永久身份
 * ```
 * ## 为什么不是"一个随机串存进 Map 里查"
 * 无状态签名(HMAC-SHA256)让**校验收敛在一个纯函数**里:不用维护表、
 * 不会因为「忘了写过期清理」而变成永久凭证,也就能被断言直接打(见 WS-FND-86)。
 * 代价:签发后无法单独吊销 —— 由**短 TTL**兜住(`JOIN_TOKEN_TTL_MS` 5 分钟)。
 */
export interface RoomTokenClaims {
  userId: string;
  roomId: string;
  /** 过期时刻(epoch ms)。`nowMs >= expiresAtMs` 即过期(**含**边界)。 */
  expiresAtMs: number;
}

/**
 * ★ WS-FND-134(P2):入场(join)被拒的**档位**。
 *
 * ## 缺陷形态(第九轮实测)
 * `JoinResult{ok, reason?}` 只有中文散文 `reason` ⇒ 两个装配层
 * (`ws_server.ts` / `room.colyseus.ts`)与客户端要区分
 * 「房满 / 密码错 / token 过期 / 已在线 / 房间已关」**只能比对字符串** ——
 * 一次文案修订就让所有这类判据静默失效(本仓反复记的形态)。
 *
 * ## 口径
 * ```text
 * ROOM_CLOSED / PASSWORD_MISMATCH / ALREADY_ONLINE / ROOM_FULL  房间策略档
 * TOKEN_*                                                        凭证档(逐条对应绕过路径)
 * JOIN_FAILED                                                    入场中途抛错(已回滚)
 * ```
 * ⚠️ 它是**背离场的档位**,不是"错误码大全":每加一个值都必须同时有
 *   一个真实的拒绝分支在用它(否则它会成为一个"看起来有这条路"的假字段)。
 */
export type JoinRejectCode =
  | 'ROOM_CLOSED'
  | 'PASSWORD_MISMATCH'
  | 'ALREADY_ONLINE'
  | 'ROOM_FULL'
  | 'TOKEN_MISSING'
  | 'TOKEN_MALFORMED'
  | 'TOKEN_SIGNATURE'
  | 'TOKEN_PAYLOAD'
  | 'TOKEN_ROOM_MISMATCH'
  | 'TOKEN_USER_MISMATCH'
  | 'TOKEN_EXPIRED'
  | 'JOIN_FAILED';
/** 凭证校验结论。判别联合:失败时带**具体原因**(每一种对应一条绕过路径)。 */
export type RoomTokenVerdict =
  | { ok: true; claims: RoomTokenClaims }
  /**
   * ★ WS-FND-134(P2):失败时**同时**给散文(`reason`,给人读)与**档位**
   * (`code`,给机器读)。修前只有 `reason` ⇒ `join` 的返回值也无从带上档位。
   *
   * ⚠️ 两者**都要**:把 `reason` 删掉只留 `code` 会让排障的人失去"哪一条
   *   判据拦的"这句话(档位粒度到不了 `token 与房间不符(签给 X,本房是 Y)` 这一层)。
   */
  | { ok: false; code: JoinRejectCode; reason: string };

/**
 * 默认有效期 5 分钟 —— 覆盖 `RECONNECT_GRACE_MS`(30s)且远小于"永久"。
 *
 * ## ★ P1-3(2026-11-19):TTL 的**起算点**有两档,必须分开说
 * ```
 * 签发(join / 重连)     ⇒ 起算点 = 签发时刻(本常量即这一档)
 * 断线中的成员重连时      ⇒ 起算点 = **断线时刻**,且不越过宽限期终点
 * ```
 * 第二档不是"另一张凭证",而是**同一个验签入口**里对「过期」这一项的放宽 ——
 * 口径与实现见 `verifyRoomToken` 的 `expect.expiredOkUntilMs` 与
 * `RoomRuntime.reconnectTokenGraceUntilMs`。为什么服务端不干脆在断线时
 * 换发一张新的:装配层(room.colyseus / ws_server)没有可用的下发通道,
 * 客户端手里那张一出生就被写死了过期时刻 ⇒ 放宽判据是唯一可行的修法。
 */
export const JOIN_TOKEN_TTL_MS = 5 * 60_000;
/** TTL 上限 24 小时(防止调用方传一个"永不过期"的数)。 */
export const JOIN_TOKEN_MAX_TTL_MS = 24 * 60 * 60 * 1000;

const HEX_DIGITS = '0123456789abcdef';

/** 字节 → 小写十六进制(**不用 Buffer**:本文件保持"只用 node 内建 + 手写编码")。 */
function hexOf(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i]!;
    out += HEX_DIGITS[(b >> 4) & 0x0f]! + HEX_DIGITS[b & 0x0f]!;
  }
  return out;
}

/** 十六进制 → 字节;非偶数长度或含非十六进制字符 ⇒ `null`(**不猜**)。 */
function bytesOfHex(text: string): Uint8Array | null {
  if (text.length % 2 !== 0) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.byteLength; i += 1) {
    const hi = HEX_DIGITS.indexOf(text[i * 2]!);
    const lo = HEX_DIGITS.indexOf(text[i * 2 + 1]!);
    if (hi < 0 || lo < 0) return null;
    out[i] = (hi << 4) | lo;
  }
  return out;
}

/** HMAC-SHA256(密钥 = 房间私钥,消息 = `v<协议版本>.<载荷十六进制>`)。 */
function tokenMac(secret: string, signedPayload: string): Uint8Array {
  return createHmac('sha256', secret).update(signedPayload, 'utf8').digest();
}

/**
 * 签发一张加入凭证。**只有服务端**调得动(密钥不出进程)。
 * 形如 `v3.<载荷十六进制>.<签名十六进制>`;三点分段是为了让"格式错"与
 * "签名错"给出**不同**原因(负对照才能分别指认)。
 */
export function signRoomToken(secret: string, claims: RoomTokenClaims): string {
  const payload = hexOf(new TextEncoder().encode(JSON.stringify({
    u: claims.userId, r: claims.roomId, e: claims.expiresAtMs,
  })));
  const prefix = `v${PROTOCOL_VERSION}`;
  return `${prefix}.${payload}.${hexOf(tokenMac(secret, `${prefix}.${payload}`))}`;
}

/**
 * 校验一张加入凭证 —— **全仓唯一的 token 校验实现**(运输层与重连共用同一份)。
 *
 * ## 判据顺序是刻意的
 * ```
 * 1 缺 token        ⇒ 拒(未认证:这就是"带 ?userId=u_owner 即成房主"的那条路)
 * 2 格式/版本不对    ⇒ 拒(而不是当"无 token"放过去 —— 静默降级 = 又一条绕过)
 * 3 签名不符        ⇒ 拒(**先**验签,再读载荷:否则等于信任未认领的 JSON)
 * 4 userId 绑定不符  ⇒ 拒(拿着 u_evil 的凭证声称自己是 u_owner)
 * 5 房间不符        ⇒ 拒(跨房重放)
 * 6 过期            ⇒ 拒(`nowMs >= expiresAtMs`,含边界)——
 *                     除非调用方用 `expiredOkUntilMs` 为**该 userId 自己的重连宽限**开门
 * ```
 * ★ P1-3(2026-11-19):第 6 条是**唯一**可被放宽的一条,放宽方式是把**起算点**
 *   从签发时刻换成断线时刻(不是删掉过期判据)—— 口径与边界见
 *   `expect.expiredOkUntilMs` 的注释。
 * ⚠️ 它排在最后**也是判据的一部分**:宽限回调收到的是**已验签且已绑定**的
 *   `claims.userId` ⇒ 「签名不对也问一次宽限」的写法不存在(签名在第 3 条就返回)。
 * `expect.userId === ''` 表示**只认声明、不核对绑定** —— 只有"凭证即身份"的
 * 入口(Colyseus 的 `sessionId` 由服务端生成,没有可比的声明)才这么用,
 * 见 `RoomRuntime.decodeJoinToken`。
 */
export function verifyRoomToken(
  secret: string,
  token: unknown,
  expect: {
    userId: string;
    roomId: string;
    nowMs: number;
    /**
     * ★ 重连宽限(P1-3,2026-11-19):**允许已过期凭证**的截止时刻。
     *
     * ## 缺陷形态(修前,可算得出,不必实测)
     * ```
     * 凭证的 expiresAtMs 在**签发那一刻**就被写死 = 签发时刻 + 5min。
     * 而客户端手里**只有这一张**:在房里坐满 5 分钟 ⇒ 它已经过期;
     * 此刻掉线,30s 宽限期内重连 ⇒ 第 1 步 verifyJoinToken 判「已过期」
     * ⇒ 席位还在、凭证却不能用 ⇒ 明明在宽限期里,却**必然**被拒
     *  (随后 reapExpiredDisconnects 把席位删掉,进度全丢)。
     * ```
     * ⇒ 为什么不去「断线时换发一张新凭证」:服务端在断线时刻**没有任何
     *   可用的下发通道**(客户端已经走了)。装配层(room.colyseus /
     *   ws_server)只能验它递上来的那一张 ⇒ 能改的只有**判据的起算点**。
     *
     * ## 本项的口径(一句话,与实现逐字对应)
     * ```
     * 断线中的成员,其手中那张凭证的有效期**从断线时刻起算**,
     * 且**不得越过重连宽限期的终点**。
     * 生效值 = min(断线时刻 + JOIN_TOKEN_TTL_MS, 断线时刻 + RECONNECT_GRACE_MS)
     *        = 断线时刻 + RECONNECT_GRACE_MS(30s < 5min,故后者总是更紧)
     * ```
     * ⇒ **全仓唯一**算它的地方是 `RoomRuntime.reconnectTokenGraceUntilMs`
     *   (两处调用点:`verifyJoinToken` / `decodeJoinToken`),不许第二份。
     *
     * ## 放宽的边界(逐条)
     * ```
     * 1 只有「过期」这一项被放宽:签名 / 房间 / userId 绑定 / 载荷格式
     *   一条都没动(它们排在本判据之前,先返回);
     * 2 只有**该 userId 自己**处于断线宽限期时才可能得到非 undefined:
     *   在线成员、宽限期已过、从未入房、查无此人 ⇒ `undefined`
     *   ⇒ 原判据原样生效(负对照就在这几个态上);
     * 3 回调拿到的是**已验签**的 `claims.userId`,而不是调用方声明的那个
     *   (核对绑定时两者相等;`userId === ''` 的入口则完全以凭证为准);
     * 4 「宽限期已过就不再放宽」由 `reapExpiredDisconnects` 保证:席位只多活
     *   RECONNECT_GRACE_MS,过了就不再是"断线中的成员" ⇒ 回调恒 `undefined`。
     * ```
     */
    expiredOkUntilMs?: (claimedUserId: string) => number | undefined;
  },
): RoomTokenVerdict {
  if (typeof token !== 'string' || token.length === 0) {
    return { ok: false, code: 'TOKEN_MISSING', reason: '缺少 token(身份未认证)' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== `v${PROTOCOL_VERSION}`) {
    return { ok: false, code: 'TOKEN_MALFORMED', reason: 'token 格式非法(不是本服务端签发的形式)' };
  }
  const signed = `${parts[0]!}.${parts[1]!}`;
  const given = bytesOfHex(parts[2]!);
  const expected = tokenMac(secret, signed);
  /* `timingSafeEqual` 要求等长,**长度先判** —— 否则它会抛(那会被上游当成"没拒")。 */
  if (given === null || given.byteLength !== expected.byteLength
    || !timingSafeEqual(given, expected)) {
    return { ok: false, code: 'TOKEN_SIGNATURE', reason: 'token 签名不符(伪造或密钥不匹配)' };
  }
  const raw = bytesOfHex(parts[1]!);
  if (raw === null) return { ok: false, code: 'TOKEN_PAYLOAD', reason: 'token 载荷非法' };
  let decoded: unknown;
  try {
    decoded = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return { ok: false, code: 'TOKEN_PAYLOAD', reason: 'token 载荷非法' };
  }
  if (typeof decoded !== 'object' || decoded === null) {
    return { ok: false, code: 'TOKEN_PAYLOAD', reason: 'token 载荷非法' };
  }
  const rec = decoded as { u?: unknown; r?: unknown; e?: unknown };
  const userId = rec.u;
  const roomId = rec.r;
  const expiresAtMs = rec.e;
  if (typeof userId !== 'string' || typeof roomId !== 'string'
    || typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) {
    return { ok: false, code: 'TOKEN_PAYLOAD', reason: 'token 载荷非法(缺 userId/roomId/过期时刻)' };
  }
  if (expect.roomId !== '' && roomId !== expect.roomId) {
    return { ok: false, code: 'TOKEN_ROOM_MISMATCH', reason: `token 与房间不符(签给 ${roomId},本房是 ${expect.roomId})` };
  }
  if (expect.userId !== '' && userId !== expect.userId) {
    return { ok: false, code: 'TOKEN_USER_MISMATCH', reason: `token 与声明的 userId 不符(token 属于 ${userId},却声称 ${expect.userId})` };
  }
  if (expect.nowMs >= expiresAtMs) {
    /* ★ P1-3:过期**默认**拒;只有调用方为**这个 userId 的重连宽限**开门时才放过
       (口径、生效值与放宽边界见 `expect.expiredOkUntilMs` 的长注释)。 */
    const until = expect.expiredOkUntilMs?.(userId);
    if (until === undefined || expect.nowMs >= until) {
      return { ok: false, code: 'TOKEN_EXPIRED', reason: `token 已过期(过期时刻 ${expiresAtMs} ≤ 当前 ${expect.nowMs})` };
    }
  }
  return { ok: true, claims: { userId, roomId, expiresAtMs } };
}

export interface MemberSession {
  userId: string;
  role: RoomRole;
  /** 当前连接 token;断线后置 null。 */
  token: string | null;
  connected: boolean;
  /** 掉线时刻(ms);在线时为 null。 */
  disconnectedAtMs: number | null;
  /**
   * 打盹起始时刻(ms);未打盹为 null。
   * **打盹 ≠ 离线**:切后台打盹的玩家仍然占着席位、仍有实体、仍要吃经验
   * (手册 §4.1 `AFK_EXP_RATIO = 0.3`),因此**不触发房间休眠**。
   */
  afkSinceMs: number | null;
  joinedAtMs: number;
  lastSeenMs: number;
  /**
   * 本次 join 从存档恢复出的**权威坐标**;未恢复(首次进入/无存档)时为 `null`。
   *
   * ## 为什么要记它(task-70)
   *
   * 契约 §9 验收 1 要求「读档恢复有真调用点」,而**光有调用点不够** ——
   * 「调用了但恢复无效」与「没有存档」在外部表现上**完全一样**(陷阱 89)。
   * 记下恢复结果,断言才能区分这两件事:
   * ```
   * 有存档且恢复成功 ⇒ restoredFrom ≠ null
   * 有存档但恢复失败 ⇒ restoredFrom === null 而 restoreError ≠ null  ← ★ 缺陷
   * 没有存档         ⇒ restoredFrom === null 且 restoreError === null
   * ```
   */
  restoredFrom?: { x: number; y: number } | null;
}

export interface JoinResult {
  /**
   * ★ WS-FND-134(P2):拒绝**档位**(机器可读)。`ok === true` 时**不出现**。
   *
   * ## 为什么必须有它(而不是再加一句更详细的中文)
   * ```text
   * 装配层  ws_server.ts     → 把它原样放进 { t:'reject', code, reason } 下行
   * 装配层  room.colyseus.ts → 把它放进 reject 报文 / 日志
   * 客户端  能据此分流(而不是比字符串)
   * ```
   * 修前只有 `reason`,而两个装配层**都只能原样转发散文** ⇒ "房满"与
   * "token 过期"在客户端看起来是同一件事(`离开房间`),修法却完全不同。
   *
   * ⚠️ 文案(`reason`)与档位(`code`)是**两个**字段,不许互相替代:
   *   把档位写成散文的枚举匹配 = 文案一改就静默失效(本仓反复记的形态)。
   */
  code?: JoinRejectCode;
  ok: boolean;
  reason?: string;
  role?: RoomRole;
  token?: string;
  /** 重连时给出的快照(与断线前逐字节一致)。 */
  snapshot?: Uint8Array;
  /** 是否走了重连路径。 */
  resumed?: boolean;
  /** 仅供服务端：本次新入席的审计副本，不是共享的最后一次读档，不下发客户端。 */
  readonly freshJoinAudit?: Readonly<JoinAuditRecord>;
}

export interface RoomRuntimeOptions {
  roomId: string;
  ownerId: string;
  clock: Clock;
  name?: string;
  accessMode?: AccessMode;
  passwordHash?: string | null;
  maxPlayers?: number;
  /**
   * **强制加入凭证**(默认 false = 只对"进程内直接 `join`"放宽)。
   *
   * ## 为什么要这个开关,而不是让 `join` 无条件强制
   * ```
   * 网络边界(ws_server / Colyseus)⇒ 一律传 true:客户端串不可信
   * 进程内直接 new RoomRuntime().join(...) ⇒ 是**可信代码**路径
   *   (全仓 200+ 处既有调用点,均不携带 token;把它们一律判死
   *    只会让"没被网络碰到"的单元测试全红,而**不会**让攻击面变小)
   * ```
   * ⇒ 强制与否是**调用方(边界)**的表态,不是房间的默认值;
   *   `ws_server.ts` 的 `onHello` 里写死 `requireToken: true`(见那边注释)。
   * ⚠️ 注意:即便本开关为 false,**只要调用方给了 token 就必须验过**
   *   (见 `join` 里那条 `input.token !== undefined` 分支)——
   *   不给 token 是"没声明身份",给一个坏 token 是"伪造",两者不能同待遇。
   */
  requireJoinToken?: boolean;
  worldSeed?: number;
  /**
   * ★ 2026-11-26(w85):**出生原点**(格坐标)。
   *
   * 设计过的世界里出生点**不是地图原点** —— 设计图的 (0,0) 是海,营地在地图中心
   * (实测没这个偏移时:玩家落在 `0.5,0.5` 的水里,而广场在 96 格外)。
   * 由装配层按 `deps.design` 传进来;缺省 `{0,0}` ⇒ 与改前**逐字不变**。
   */
  spawnOrigin?: { x: number; y: number };
  /**
   * 世界存档源(可选;**US2 起从构造参数注入**,理由见下)。
   *
   * ## 为什么改成构造参,而不是继续用「建完再赋值」
   *
   * 原先只有字段 `worldSaveHost = null` 可写,于是装配层必须
   * 「先 `new RoomRuntime(...)`,再 `rt.worldSaveHost = host`」。
   * 实测后果:**生产里这个赋值一处都没有**(全仓 6 处赋值,5 处在临时探针、
   * 1 处在 `tests/WS-FND-02.test.ts`),`room.colyseus.ts` 全文
   * 无 `worldSaveHost` ⇒ 该契约在运行期**恒为 null**
   * (含既有的 `saveToDb`,那是**存量**缺口,不是本任务引入的)。
   *
   * 构造参数让「有没有世界」在**建房间的那一刻**就必须表态,
   * 而不是靠事后一个可选赋值 —— 后者漏掉时**没有任何东西报错**。
   * 字段仍然保留可写(测试/渐进接入用),但生产装配走构造参。
   *
   * ⚠️ 仍需要有人**构造** host(`server/src/index.ts` 目前不存在)⇒
   * 本参数只保证「有了就能传进来」,不保证「一定有人构造」。
   */
  host?: WorldSaveHost | null;
}

/* ═══════════════════════════ 4. RoomRuntime ═══════════════════════════ */

/**
 * 一次攻击结算的实际结果(供成功回执 + 断言)。
 *
 * 字段全部是**基本类型**:它要能跨 `net` → 传输层边界被序列化,
 * 也刻意不引用模拟层的 `PipelineDamageResult`(理由同 `WorldSaveHost`)。
 */
export interface AttackReport {
  tick: number;
  playerId: string;
  mobId: string;
  /** `OUT_OF_AOI` = 目标不在活跃区,未结算;`OK` = 走到结算了。 */
  outcome: 'OK' | 'OUT_OF_AOI';
  /** 真实掉血(已钳制;尸体恒 0 —— task-33 契约)。 */
  hpLoss: number;
  /** 公式给出的伤害(可能被格挡/闪避归零,故与 `hpLoss` 不同)。 */
  finalDamage: number;
  /** 目标存在且结算了(`false` 通常意味着 `mobId` 不存在)。 */
  hit: boolean;
  outOfReach: boolean;
  dodged: boolean;
  /**
   * ★ WS-FND-122:本次是否**按了 [Q]**(报文里的意图位)。
   *
   * 为什么回执要带它:没有这一位,「普攻」与「按了 Q 但没有技能 ⇒ 被拒」
   * 在客户端看起来都是一段伤害 —— 那正是本仓反复记的静默形态。
   */
  useSkill: boolean;
  /**
   * ★ WS-FND-122:世界侧给出的**显式拒绝理由**;`null` = 未被拒绝。
   *
   * 为什么是 `string` 而不是联合类型:`net` 刻意**不 import** 模拟层类型
   * (见 `WorldSaveHost` 的 docblock),在这里照抄一份词表就是第二份口径。
   */
  rejected: string | null;
}

/**
 * ★ WS-FND-122:一次**起跳意图**的结果(供断言与排查)。
 *
 * 与 `AttackReport` 同一取舍:字段全是基本类型(要跨 `net` → 传输层边界被
 * 序列化),且**拒绝也要有记录** —— `jumped:false` + `reason` 让
 * 「按了空格但没跳」与「空格根本没到」在断言里可区分。
 * `reason` 由世界侧给(`NOT_A_PLAYER` / `NO_BODY` / `AIRBORNE` / `COOLDOWN`),
 * 房间另外补一个 `NO_WORLD`(宿主没实现 `jumpPlayer`)。
 */
export interface JumpReport {
  playerId: string;
  jumped: boolean;
  reason: string;
  /** 实际写进权威 `vz` 的值;没跳 ⇒ `null`。 */
  vz: number | null;
}

/**
 * 房间可挂载的「世界存档源」。
 *
 * ## 为什么是结构化接口,而不是 import 模拟层
 *
 * `RoomRuntime` 至今**不认识**模拟层(US2「room 持有 sim」仍未开)。
 * 为了落盘而在 `net/room.ts` 里 import 它,会凭空造出一条
 * `net → sim → db` 的编译期依赖,并把它变成 `room.ts` 的硬约束 ——
 * 那是本任务不需要的耦合。
 *
 * 这里只声明**用到的那几个方法**:谁提供它都行(模拟层满足它),
 * 房间不关心实现。于是接线成本是一行,且不引入新的可达性边。
 *
 * ⚠️ 注意:本文件**有意不出现**模拟层的类型名 —— 一旦这里 import 了它,
 * US2 才真的变成过时条目(`scripts/backlog.ts` 的 US2 探针正盯着本文件)。
 * 现在两者依然互不依赖,只是**结构上可组合**。
 *
 * ## US2 起新增的攻击面(同样只用结构化类型)
 *
 * `attackMobAuthorized` 的返回被**就地展开成基本类型**,不引用
 * `PipelineDamageResult` 等模拟层类型 —— 否则 `net` 就依赖 `combat` 了。
 * 房间只关心四个整数/字符串:结果形态、掉了多少血、是否命中、目标死活。
 */
/* ══════════════ 回执 `effect` 的值域(★ 2026-11-18 第五轮 P1:统一形状)══════════════
 *
 * ## 修前是什么样
 *
 * 契约只允许**标量**,而两个写者塞了嵌套值:
 * ```
 * actions/craft.ts:229              consumed: match.consumed   ← Record<number, number>
 * actions/use_alchemy_furnace.ts:543 consumed / certificate / gallery(对象 + 数组)
 * ⇒ 两处都用 `as unknown as EffectRecord` **绕过**类型
 * ```
 * 绕过之后两端各自的编译器都是绿的:契约说「只放标量」、实现放对象,
 * 线上靠 JSON 恰好能序列化 ⇒ **没有一处会红**。下一个人照「标量」写消费者时
 * 才会炸(`undefined` 字段、`[object Object]` 进 UI)—— 本仓反复点名的
 * 「静默绕类型」形态。
 *
 * ## 裁定:放宽**契约**,而不是继续绕过
 *
 * 回执的唯一出路是报文(`room.colyseus.ts` 的 `client.send('actionResult')`),
 * 而报文就是 JSON ⇒ 允许的值域本来就是 **JSON 值**,不是「标量」:
 * ```
 * EffectValue = string | number | boolean | null | readonly EffectValue[] | EffectRecord
 * ```
 * 顶层仍是 `Record`(键必须是标识符),只有嵌套层递归 —— 深度由数据决定,
 * 于是 `as unknown as` 两处全部消失(见 craft.ts / use_alchemy_furnace.ts)。
 *
 * ## ⚠️ 为什么**不**摊平(`consumed_103: 1` 那种)
 *
 * 键名由内容表 id 决定 ⇒ **键集随配方变**,摊平会得到一个键数随数据膨胀的回执;
 * 而死角在于:逐件账是 `tests/WS-FND-25/31/55/79` 明写要看到的东西
 * (「★ effect 里能看到**扣了哪几件**」),摊平等于把那条证据从回执里删掉。
 * ⇒ 放宽是唯一不动语义、也不动既有断言的写法。
 *
 * ## ⚠️ 值域里**没有** `undefined`
 *
 * `exactOptionalPropertyTypes=false` ⇒ `undefined` 会静默进报文,和「没有这个键」
 * 变成同一件事。要表达「没有」用 `null`(`galleryNote` 就是这一档)。
 * 唯一允许缺省的地方是 `effect` 自己那个 `?:`。
 */
export type EffectScalar = string | number | boolean;
export type EffectValue = EffectScalar | null | readonly EffectValue[] | EffectRecord;
export interface EffectRecord {
  readonly [key: string]: EffectValue;
}

/**
 * `USE_ITEM` 的世界侧回执。
 *
 * ## 为什么 `consume` 与 `applied` 分开
 *
 * 「生效了」和「该扣道具」不是同一件事:
 *   - 733 羽毛笔**超距**时:什么都没发生(不复活),而且**不许扣道具**;
 *   - 733 命中时:复活了,扣 1 件。
 * 一个布尔表达不了这两个维度 ⇒ 分成两个。动作层据此决定要不要 `applyInventory(-1)`
 * (它只信这里回来的 `consume`,不自己再判一次距离 —— 那会是第二份实现)。
 */
export interface UseItemOutcome {
  /** 这次使用是否**真的生效**(世界状态变了)。 */
  applied: boolean;
  /** 是否应扣掉 1 件。⚠️ 只有 `applied === true` 时才允许为 `true`。 */
  consume: boolean;
  /** 给人看的理由(`applied === true` 时为 `'ok'`)。 */
  reason: string;
  /**
   * 回执明细。值域 = `EffectRecord`(**JSON 值**,不是「只标量」)——
   * 与 `ActionOutcome['effect']` 同口径,嵌套项不再靠 `as` 绕过。见 `EffectValue` 的 docblock。
   */
  effect?: EffectRecord;
}

export interface WorldSaveHost {
  /*
   * ★ WS-FND-163(A4):`playerLedgers` = 本房间的**玩家背包账**(按件账 + 总量账)。
   *
   * ## 为什么是可选参数
   * 手写 host 假件(`tests/**` / `scripts/**`)与老实现只声明三个参数本来就合法:
   * 少了它 ⇒ 存档**不写背包**、`ledgerSaved` 缺省(`room.ts` 按 `?? 0` 读),
   * 而不是编译期红 —— 与 `setPlayerAfk` / `resetWorld` 那一族可选成员的取舍同源。
   * 生产宿主(`world_sim.saveToDb`)实现了它,`index.ts` 的装配不需要改。
   *
   * ## 为什么返回字段也是可选的
   * 老宿主的返回值里没有这三个数 ⇒ 「这一次有没有写背包」是 `undefined`。
   * 房间侧按 `?? 0` 读并放进 `lastSaveReport` —— 「没写」与「写了 0 个」在
   * 报告里是同一个数,所以判据要同时看**库里的行**(见 `tests/WS-FND-163`
   * 的注入那条:拿掉这个参数 ⇒ 库里永远没有背包账)。
   */
  saveToDb(
    db: DbLike,
    roomId: string,
    nowMs: number,
    playerLedgers?: ReadonlyMap<string, PlayerLedgerSnapshot>,
    sword?: SwordCheckpoint,
  ): {
    hpSaved: number;
    hpSkipped: number;
    memRow: number;
    ledgerSaved?: number;
    ledgerSkipped?: number;
    ledgerDropped?: number;
    /* ★ WS-FND-165(B1):房间系统台账那一段的落地数(1 = 写进去了一行)。
       老宿主(只有前三段)⇒ 这三个键缺省,房间侧按 `?? 0` 读(与上面同一处置)。 */
    /* ★ WS-FND-165(B1):房间系统台账那一段的落地数(1 = 写进去了一行)。
       老宿主(只有前三段)⇒ 这三个键缺省,房间侧按 `?? 0` 读(与上面同一处置)。 */
    systemsRow?: number;
    systemsKeys?: number;
    systemsDropped?: number;
    /* ★ WS-FND-168(B1):房间运行时状态那一行(五段)的落地数 / 字节。同上可选:
       老宿主没有它 ⇒ 缺省,不影响任何既有路径。 */
    runtimeRow?: number;
    runtimeBytes?: number;
  };
  /* ══════════ ★ WS-FND-165(B1):冷启动恢复 + 周期玩家快照的三条声明 ══════════
   *
   * 与上面 `playerLedgers` 同一取舍:**可选**(`?`)。手写 host 假件
   * (`tests/**` / `scripts/**`)不实现它们本来就合法 —— 那种宿主走
   * 「能力缺失」分支(本文件显式记 `skipReason`),**不许**静默假装做过。
   *
   * 1 `restoreRoomSystemsFromDb`  —— 结算幂等台账的**读口**(冷启动那一次):
   *    修前 `roomSystemsState.settled` / `roomDayIndex` 只活在内存 ⇒ 同一张订单
   *    跨进程能再成交一次。返回 `reason` 如实区分 no-table / no-row / corrupt。
   * 2 `exportPlayerSnapshots`    —— 周期快照的**导出**(等级/经验/天赋/位置/血量)。
   * 3 `restoreProgressionFromDb` —— 入场时把**经验/天赋**读回世界(修前 exp 归零)。
   */
  restoreRoomSystemsFromDb?(
    db: DbLike,
    roomId: string,
  ): { applied: boolean; added: number; keys: number; dayIndex: number; dropped: number; reason: string };
  exportPlayerSnapshots?(): readonly PlayerSnapshotRow[];
  restorePlayerRuntimeFromDb?(db: DbLike, playerId: string):
    { applied: boolean; dir: number; heldItemId: number | null; equipment: number };
  /**
   * ★ WS-FND-450(短周期落库轨):背包账($q / $m 随账) + 玩家快照 + 结算台账 + 运行时五段 +
   * 地形脏块,**同一个事务**落库(`WorldSim.saveLedgerTrackToDb`)。可选:手写宿主假件
   * (`tests/**` / `scripts/**`)不实现它本来就合法 —— 那种宿主走「能力缺失」分支
   * (`lastLedgerTrackSkipReason = 'no-capability'`),**不许**静默假装做过。
   * 入参里的账本与快照行由房间导出(背包账的持有者是房间,朝向 / 手持物也由房间补)。
   */
  saveLedgerTrackToDb?(
    db: DbLike,
    roomId: string,
    nowMs: number,
    input: {
      playerLedgers: ReadonlyMap<string, PlayerLedgerSnapshot>;
      snapshotRows: readonly PlayerSnapshotRow[];
    },
    sword?: SwordCheckpoint,
  ): LedgerTrackHostReport;
  /**
   * ★ WS-FND-168:房间运行时状态(**房间系统状态 / 百货机库存 / 地面掉落 / 电路件 /
   * 生物位置朝向**)的读口。可选:没有它的宿主不存在这条读路(这是**显式的边界**,
   * 不是缺陷)—— 与 `restoreRoomSystemsFromDb` 同一处置。
   */
  restoreRoomRuntimeFromDb?(
    db: DbLike,
    roomId: string,
  ): {
    applied: boolean; reason: string;
    crops: number; gallery: number; ranchPets: number; harvest: number;
    depot: number; drops: number; wiring: number; mobs: number;
    corrupt: readonly string[];
  };
  restoreProgressionFromDb?(
    db: DbLike,
    playerId: string,
  ): { applied: boolean; level: number; exp: number; talent: number; reason: string };
  /**
   * 玩家对某只生物发起一次**权威**攻击(等级/装备由模拟层自己派生)。
   *
   * 与 `saveToDb` 同一取舍:这是**结构化**声明,不 import 模拟层类型。
   *
   * @returns `null` = 没有这只生物;**`outcome`** 区分「结算了」与
   *          「目标不在活跃区(AOI 外)」—— 后者不是错误,是闸门。
   */
  attackMobAuthorized(
    playerId: string,
    mobId: string,
    /**
     * ★ WS-FND-122:**意图位**,不是面板数据。
     * `useSkill:true` = 「我按了 Q」⇒ 技能由模拟层从**当前武器**取
     * (`skillOf`),这里不传任何技能定义/数值(与 `weaponId` 的自报纪律同源)。
     * 可选:`{useSkill:true}` 与「不传」必须可区分 —— 前者会**显式拒**
     * 没有技能的情况(`NO_SKILL`),后者是普攻。
     */
    opts?: { useSkill?: boolean },
  ): {
    outcome: 'OK' | 'OUT_OF_AOI';
    /**
     * `null` = 生物不存在。
     *
     * ⚠ 形状必须与 `WorldSim.attackMobAuthorized` **逐字段对齐** ——
     * 伤害在 `result.finalDamage`(嵌套),不在顶层。
     * 我第一版把 `finalDamage` 写在顶层,于是真实对象里它是
     * `undefined`,经 `?? 0` 静默变成 0:回执永久上报「0 伤害」而
     * **没有任何东西报错**(`worldSaveHost` 是结构化接口 + 装配处用了
     * `as never`,两侧类型不对齐也不会红)。这类「字段路径写错」在本仓
     * 属高发(见陷阱 2:签名/字段猜错),故这里写明嵌套关系。
     */
    hit: {
      /** **已钳制**的真实掉血(task-33 契约;尸体恒 0)。 */
      hpLoss: number;
      result: {
        finalDamage: number;
        outOfReach: boolean;
        dodged: boolean;
      };
    } | null;
    /**
     * ★ WS-FND-122:世界侧的**显式拒绝理由**(`null` = 未被拒绝)。
     *
     * 为什么加它:`outcome` 只有两个值,装不下「为什么没结算」——
     * 而「按了 Q 但这把武器没有技能」必须与「打到了」可区分
     * (修前那种情况会静默退回普攻)。词表由世界层拥有,这里只搬运。
     */
    rejected?: string | null;
  };
  /* ══════════ ★ WS-FND-122:四条「世界侧有能力、网络侧没有出口」的声明 ══════════
   *
   * 与 `setPlayerAfk` / `resetWorld` 同一取舍:**可选**(`?`)。手写 host 假件
   * (`tests/**` / `scripts/**`)不实现它们本来就合法 —— 那种宿主走动作层的
   * 「能力缺失」分支(显式 `NOT_IMPLEMENTED`),**不许**静默成功。
   *
   * ⚠️ 为什么必须在这里声明:`createHost()` 的返回类型标注是 `WorldSaveHost`,
   * `WorldSim` **有**而本接口**没声明**的成员会被**结构化裁掉** ⇒ 房间侧
   * `typeof host.xxx` 在**编译期**恒假(task-70 的实测形态)。
   */
  /**
   * ★ 起跳(`jump` 报文位的落点)。
   *
   * 为什么判据在世界侧而不是房间:地面/冷却要读**权威刚体**(`physics.bodies`),
   * 房间手里没有它。签名只回 `{jumped, reason}` —— 房间不重判。
   */
  tryPlayerJump?(playerId: string): { jumped: boolean; reason: string; vz: number | null };
  /** ★ 218 和平盾的**真实开关**(读口)。见 `WorldSim.shieldOnOf`。 */
  shieldOnOf?(playerId: string): boolean;
  /** ★ 218 和平盾的**写口**(唯一生产调用点:`actions/use_item.ts` 的 218 分支)。 */
  setShieldOn?(playerId: string, on: boolean): boolean;
  /**
   * ★ 整蛊玩具(221..255)的**效果落点**。判定(`gatePrank`)在动作层,
   * 这里只落到权威状态(眩晕计时 + 击退冲量);队友侧零伤害由玩具表保证。
   */
  applyPrankToTarget?(
    actorId: string,
    targetId: string,
    p: { toyId: number; stunSec: number; impulse: number; moveTiles: number; flag: string },
  ): { applied: boolean; reason: string; stunSec: number; moveTiles: number; flag: string };
  /**
   * ★ 436 哨台 `params.mode` 的**唯一写口**(`START_PARTY` 的落点)。
   *
   * `applied:false` + `reason` ⇒ 这一栏写不了(世界里没有哨台 / 模式越界)。
   * ⚠️ 调用方必须把它写进回执 —— 静默当成成功会让「四模式九闸」看起来接好了。
   */
  setRefereeDeskMode?(mode: number): {
    applied: boolean; reason: string; deskId: string | null; mode: number;
  };
  /**
   * 当前**存活**生物的快照(权威 → 投影,每帧一次)。
   *
   * ## 为什么必须由世界提供,而不是房间自己遍历
   * 房间手里只有这个结构化接口,刻意**不 import 模拟层类型** ——
   * 而 `state.wildlife` 总得有东西去填:实测接线前 `upsertWildlife()`
   * 在**全仓 0 个调用点**,于是客户端快照里恒为 `wildlife: []`,
   * 世界里有没有怪都看不见 ⇒ 打怪**永远没有目标**(不是"打不动",是没有)。
   *
   * ## 必选(刻意不写 `?`)
   * 本接口的 `levelOf?` / `applyPlayerMove?` 都是可选的:老的世界源不实现时
   * 整段跳过、不报错。但生物投影**不能**可选 —— 漏掉它的表现是
   * 「世界里满是怪、客户端一只都看不到」,一个不抛错、不打日志的静默失效。
   * ⇒ 写成必选:世界源不提供时,**装配处编译期就该红**。
   *
   * 形状与 `shared/types/wire.ts` 的 `WildlifeState` 逐字段相同
   * (那 9 个字段),这里不 import 它,只为与 `WorldSaveHost` 其余成员
   * 保持同一取舍:接口只描述形状,不引具体层。
   */
  listWildlife(): {
    id: string; mobId: string;
    x: number; y: number; z: number;
    fsm: number; hp: number; maxHp: number;
    tameOwnerId: string;
  }[];
  /**
   * 玩家语义的**物质层**(放置 / 破坏 / 地面物品)。
   *
   * 形状与 `WorldSim.materials()` 逐字段相同(那边导出为 `MaterialApi`);
   * 这里**再写一遍**是刻意的 —— 本接口的取舍是"只描述形状、不 import 具体层"。
   * 两侧若分叉,`createHost()` 里那句 `return sim` 会**编译期**报错
   * (机制说明见 `index.ts` 的 docblock)。
   *
   * 必选(不写 `?`):漏掉它的表现是「能放下、但世界没变」这类静默失效 ——
   * 与 `listWildlife` 同一理由。
   */
  materials(): {
    blockAt(x: number, y: number): number;
    /** 原生 host 可提供与写入口一致的只读检查；旧 host 不必实现。 */
    blockPlacementError?(x: number, y: number, objId: number): string | null;
    /* ★ G27:`actorId` 可选 —— 与 `MaterialApi.placeBlock` 同形。动作层给了它,世界才发主线第 3 步的事件;
       不给 ⇒ 与接线前逐位相同(只实现三参的旧世界源 / 夹具仍满足本声明)。 */
    placeBlock(x: number, y: number, objId: number, actorId?: string): { ok: true } | { ok: false; reason: string };
    breakBlock(
      x: number, y: number, actorId?: string, mainlineTiming?: 'after-inventory',
    ): {
      ok: true; objId: number; gatherMul?: number;
      /** 仅在本次正式动作确认本人入包后调用；不作为动作回执下行。 */
      recordGatherAfterInventory?(count: number): void;
    } | { ok: false; reason: string };
    groundItemsNear(
      x: number, y: number, radius: number,
    ): { itemId: number; count: number; x: number; y: number; dist: number }[];
    consumeGroundItem(itemId: number, count: number, nearX?: number, nearY?: number, radius?: number): number;
    takeGroundItemNear(x: number, y: number, itemId: number, radius: number): boolean;
    dropItem(x: number, y: number, itemId: number, count: number): void;
    /** 这一格上的物件是不是世界原生的(可选;见 `WorldSim.nativeAt`)。 */
    nativeAt?(x: number, y: number): boolean;
  };
  /**
   * 玩家的**权威等级**(来自进度档案 `progression`,不是网络投影)。
   *
   * 房间用它把 `state.players[].level` 从「恒 1 的默认值」变成**投影**
   * (见 `syncLevelProjections`)。可选:老的世界源没实现它时,
   * 等级投影整段跳过 —— 不报错,也不假装同步过。
   */
  levelOf?(playerId: string): number;
  /**
   * ★ WS-FND-152:该玩家的**背包容量槽数**(权威 = 成长档案的 `carrySlots`)。
   *
   * 为什么需要这个读口:修前 `carryCapacityOf` **内联**了 `8 + (lv-1)` ——
   * 那条算式与 `progression.statsAtLevel` 是同一条规则的**两份实现**,
   * 于是「改档案 / 改冻结层」都不会让房间容量动一位,而两者数值恰好相等,
   * **没有判据能看出它们已经分开**。现在房间先问这一口。
   *
   * 可选(与 `levelOf?` 同一取舍):老的世界源没实现它时,容量回落到
   * `combat/progression.ts#carryCapacityOfLevel(level)` —— 仍是同一出处,不报错。
   */
  carrySlotsOf?(playerId: string): number | null;
  /**
   * 把一次**已获准**的移动写进世界(权威位置 = `physics.bodies`)。
   *
   * ## 为什么需要它(task-58 的缺口)
   *
   * 接线前全仓**没有任何地方**把 `MoveIntent` 送进模拟层:
   * ```
   * room.ts        applyMove 只写 state.players[].x/y/z
   * server/src/net 写 physics.bodies 的位置/速度:**0 处**
   * world.ts:460   刚体位移只由 b.x += b.vx*dt 积分驱动
   * world_sim.ts   mobDistance 读 physics.bodies
   * ```
   * ⇒ 玩家在模拟层里**永久静止** ⇒ 距目标恒超 AOI ⇒ `attackMobAuthorized`
   *   **永久 OUT_OF_AOI** ⇒ 攻击永不结算。
   *
   * ## 反作弊**不在这里判**(判据只在一处)
   *
   * 合法性由 `anticheat.checkMove` 判定(见 `applyMove`)。本方法是**执行**,
   * 假设输入已获准。详见 `WorldSim.applyPlayerMove` 的 docblock。
   *
   * 可选:老的世界源不实现它时,`applyMove` 退回「只写 state」——
   * 与 `levelOf` / `saveToDb` 同一 null 契约,不报错也不假装。
   */
  applyPlayerMove?(playerId: string, x: number, y: number, z?: number): boolean;
  /**
   * 读回玩家的**权威位置**。与 `applyPlayerMove` 成对:
   * 写入后从权威读回、投影到 `state`,才能让**击退/搬运**对客户端可见
   * (那两条走 `applyImpulse` 改速度,不经过 `applyPlayerMove`)。
   */
  playerPosition?(playerId: string): { x: number; y: number; z?: number } | null;
  /**
   * ★ WS-FND-222:活 NPC 的**线上位置**(名册顺序;格角口径,与 `NpcDef.home` 同一套坐标)。
   * `null` / 方法缺席 = 这个世界的居民是静态表(`npc/defs.ts` 的 `home`)。
   * 下行(`npcFrame()`)与对话判距(`actions/npc_talk.ts`)读的是同一份,所以「看得见的人」和「能说话的人」在一处。
   */
  npcWirePositions?(): readonly { id: string; x: number; y: number }[] | null;
  /** 离 `(x, y)` 最近、在 `radius`(含边界)以内的居民;只在 `npcWirePositions()` 非 null 时有意义。 */
  npcNearestWire?(x: number, y: number, radius: number): { id: string; x: number; y: number } | null;
  /**
   * ★ WS-FND-251:玩家搭话成功,让这位居民原地站住(时长由内核的 `NPC_TALK_HOLD_MS` 定)。
   * 没挂活 NPC / 不认得这个 id ⇒ `false`,什么都不改;方法缺席 = 这个世界的居民是静态表,本来就不会走开。
   */
  npcEngage?(npcId: string): boolean;
  /**
   * ★ WS-FND-266:悬赏板口(板端口 + 毫秒时钟,类型见 `npc/bounty_port.ts`)。
   * `null` / 方法缺席 = 这个世界没有悬赏板(设计图 / 空世界;只有主世界的居民会发布悬赏),动作层回 `NOT_IMPLEMENTED`,不假装有板。
   * 到期泵与动作处理器必须读**同一个** `nowMs`(动作层手里没有时钟),由装配处一处注入。
   */
  bountyBoardPort?(): BountyHostPort | null;
  /**
   * 把玩家**登记进世界**(进场)。与 `applyPlayerMove` 是**一对**。
   *
   * ## 为什么它必须与移动转发同时存在(task-58 实测发现的第四条链路)
   *
   * 实测(生产路径 `assemble()` → `join()`):
   * ```
   * room 里 state.players.x           = 0.5(房间出生点)
   * sim 里 playerPosition('p1')       = **null**   ← 模拟层不认识这个玩家
   * ⇒ applyPlayerMove 返回 false ⇒ 移动转发**静默无效**
   * ```
   * `sim.addPlayer()` 的**生产调用者实测为 0**(只有 `demo.ts` 调)。
   * ⇒ 只修「移动转发」而不登记玩家,等于给一个不存在的刚体写坐标 ——
   *   断言会绿(写入方法返回 false 但无人检查),而玩家在模拟层里依然不存在。
   *
   * ## 出生点以**房间的**为准
   *
   * 调用方传 `state.players[].x/y`(房间已按 `spawnPoint()` 定好),保证
   * 「反作弊播种坐标」与「刚体坐标」**同源**。若两者不同,第一次移动会被
   * 判成瞬移(实测:反作弊在 0.5、刚体在 10 ⇒ 报「单帧位移 13.649 格」)。
   */
  addPlayer?(playerId: string, x: number, y: number): void;
  /** 把玩家从世界移除(离场)。与 `addPlayer` 成对,避免刚体残留。 */
  removePlayer?(playerId: string): boolean;
  /**
   * **同步一名玩家的打盹态到模拟层**(task-74)。
   *
   * ## 为什么需要这个口(而不是让模拟层自己算)
   *
   * `afk` 的**权威在房间**:`memberPresence()` / `afkSinceMs` 是只有房间知道的
   * 事实(谁断线、谁切后台、谁超时 30 分钟)。模拟层没有这些输入。
   *
   * 而实测(接线前):`world_sim.ts` 的**三处 `afk` 生产者全写字面量 `false`**
   * ⇒ `afk` 恒 false ⇒ 三条规则**静默失效**:
   * ```
   * mobs/aoi.ts:62               if (p.afk) continue;     打盹者仍提供 AOI 唤醒能量
   * mobs/behaviors.ts:196        if (p.afk) continue;     生物仍追打打盹者
   * combat/progression.ts:326/350  afkMul              打盹者仍**全额**分经验(手册 §4.1:0.3)
   * ```
   * 三条都不报错、门禁全绿、各自的单元测试都是绿的 —— 因为那些测试自己造
   * 夹具(`setPlayers([{afk:true}])`),测的是「给它 true 会跳过」,
   * **从来没人测「true 从哪来」**。
   *
   * ## 返回「是否发生变化」而不是 `void`
   *
   * 与 `restoreFromProfile` 同一纪律:返回**实际生效**的语义,
   * 调用方应断言它。忽略它会让「同步静默无效」与「同步成功」不可区分。
   *
   * ## ⚠️ 本声明**必须**与 `index.ts` 的 `createHost` 一起看
   *
   * `createHost` 的返回类型标注是 `WorldSaveHost`。`WorldSim` **有**而本接口
   * **没声明**的成员会被**结构化裁掉** ⇒ 房间侧 `typeof host.setPlayerAfk`
   * 在**编译期**恒假(不是运行期)。这正是 task-70 实测到的形态。
   *
   * 可选(`?`):老的世界源不实现它时,房间侧整段跳过 —— 与 `levelOf` /
   * `saveToDb` 同一 null 契约,不报错也不假装同步过。
   */
  setPlayerAfk?(playerId: string, afk: boolean): boolean;
  /**
   * 推进世界 **n 个快帧**(task-59:驱动缺失)。
   *
   * ## 为什么是「快帧数」而不是秒
   *
   * `WorldSim` 自管**内部双频**(`FAST_PER_SLOW = 16`),而 `tick()` 一次
   * 就是一帧(实测相位 `FAST×9 SLOW FAST×2`)。
   * ⇒ `advance(1)` 对应外部一帧,**恰好 1:1**,不需要换算。
   * `SIM_FAST_DT = 0.03125 = 1/32` 与 32Hz 天然对齐。
   *
   * ## ⚠️ 调用方**绝不可**再乘 `FAST_PER_SLOW`
   *
   * 若以为「慢帧 2Hz,外面要乘 10」,就会每慢帧推进两次 AI ⇒ **世界快 2 倍**。
   * 这类错误不报错、测试也可能照过(`WorldSim.advance` 的 docblock 记录了同一先例)。
   *
   * 可选:世界源不实现它时,`step()` 整段跳过 —— 与 `saveToDb` 同一 null 契约。
   */
  advance?(frames: number): number;

  /**
   * ★ WS-FND-174:**世界钟(秒)** —— `frameCount / TICK_HZ`(世界自己按帧序派生,
   * 不读系统时钟,D-07)。
   *
   * ## 为什么房间要读它
   *
   * 派对 HUD 的剩余时间必须与**判定**同源:模式相位(`party/modes.ts` 的
   * `modeElapsedSec`)与打盹回血(`social/afk.ts` 的 `tickAfk` 收到的 `nowSec`)
   * 用的都是世界侧的 `partyClock`(`0.5s × 慢帧数`)—— 即世界钟。房间此前用
   * `clock.nowMs()`(墙钟)算 HUD 的 elapsed ⇒ HUD 比世界早 20% 走到 0
   * (180 秒的赛:墙上 180 秒时世界还剩 ~37 秒)。
   *
   * ## 为什么写成属性而不是方法
   *
   * `WorldSim` 上的实现是 `get simSeconds()`(`sim/world_sim.ts`)—— 结构化类型下
   * getter 就是只读属性,写成 `simSeconds?(): number` 会和它**编译期对不上**
   * (而「对不上就红」正是本接口存在的意义)。
   *
   * ## 缺它时的语义(可选成员)
   *
   * 手写 host 假件 / 老世界源没有这个读数 ⇒ **不猜**:HUD 停在「本局总时长」并
   * 计数(`partyHudNoClockFrames`),**不**退回墙钟(墙钟正是本缺陷的来源)。
   */
  readonly simSeconds?: number;

  /**
   * ★ WS-FND-182:**地形下行的读口** —— 世界上当前存在的块
   * (坐标 + 版本 + 1024 字节的打包格)。
   *
   * ## 为什么必须在这里声明(而不是房间直接读 `WorldSim` 的内部 Map)
   * `createHost()` 的返回类型标注是 `WorldSaveHost` ⟹ `WorldSim` **有**而本接口
   * **没声明**的成员会被**结构化裁掉**,房间侧 `typeof host.terrainChunks` 在
   * **编译期**恒假(task-70 实测过同一个形态)。⇒ 要用它就必须在这里写出来。
   *
   * ## 形状(与 `WorldSim.terrainChunks` 逐字段一致)
   * ```text
   * cx / cy    块坐标(i16 可表示;键的口径由 `terrainChunkKey()` 统一)
   * version    块版本号 —— 任何真实写入 +1,是"要不要重发"的唯一判据
   * tiles      `Chunk.cells` 本体(**不拷贝**)⇒ 调用方必须在同一同步段内编完
   * ```
   *
   * 可选(与 `levelOf` / `saveToDb` 同一 null 契约):老的世界源不实现它,
   * 房间侧 `terrainDeltaFor` 就返回**空结果**(一帧都不发),不报错也不假装发过
   * —— 空结果与"世界里真的一块都没有"在线上同形,那是本接口的既有取舍
   * (单机演示房本来就没有块)。
   */
  terrainChunks?(): readonly {
    cx: number;
    cy: number;
    version: number;
    tiles: Uint32Array;
  }[];

  /**
   * **读档恢复的权威入口**(task-70 / 契约 §2.1)。
   *
   * 把一份**已解码的**玩家档案按固定顺序写进权威层(`progresses` / `vitals`)。
   * 顺序的内部实现在 `WorldSim.restoreFromProfile`,此处只声明契约。
   *
   * ## 为什么它必须存在(而不是房间解析 blob 后直写 `state.players[]`)
   *
   * ```
   * 实测:level 的**唯一**持久化处 = room_players.snapshot_blob
   *       (它是 encodeFull(state) 的**投影值**,不是权威)
   * 而 users 表虽然**有** level/max_hp 列:
   *       saveVitalsToUsers 只写 hp(repo.ts:773),且 hp 被 cur.max_hp(=100)钳住
   *       ⇒ **DB 路装不下 535 血**(实测 hp 恒 100)
   * ⇒ 读档只能走 blob;而 blob 是投影值 ⇒ 必须由**权威侧**接收它,
   *   否则 §4.3 的「唯一写者是 projectPlayer」被绕过:
   *   房间直写 state ⇒ 下一帧 projectPlayer 用权威旧值覆盖 ⇒
   *   表现为「恢复了又弹回」(一帧的错,但可观测)
   * ```
   *
   * ## ⚠️ `profile` **刻意不含 `maxHp`**
   *
   * `maxHp` 是 `level` 的**派生值**(`statsAtLevel`),由模拟层算。
   * 若让房间传 maxHp,就出现了第二份派生实现 —— 那正是 W1 的成因。
   *
   * ## ⚠️ 返回值的含义
   *
   * 实际生效的**玩家数**(0 通常表示「玩家未登记」⇒ 本方法内部会先 `addPlayer`,
   * 故正常路径应返回 1)。调用方应断言它,而不是忽略 ——
   * 忽略它会让「恢复静默无效」与「恢复成功」不可区分(陷阱 89)。
   */
  restoreFromProfile?(playerId: string, profile: {
    level: number;
    hp: number;
    x: number;
    y: number;
    z: number;
    /**
     * 装备的武器 id(U16)。
     *
     * ⚠️ 模拟层会把它写进 `wearing`(`weaponOf` 的既有规则:
     *    「`wearing` 里不在 `ARMOR_BY_ID` 的第一个 id 即武器」),
     *    **不是** `heldItem` —— 写错那个字段 `weaponOf` 读不到,
     *    而不会有任何东西报错。
     */
    weaponId?: number;
  }): number;

  /* ══════════ US2 裁决 3:投影所需的**只读**读口(契约 §3.1)══════════
   *
   * ## 为什么读口单独一组、且**全部可选**
   *
   * 与 `levelOf` / `applyPlayerMove` 同一 null 契约:老的世界源不实现就用
   * 「没有权威」的退路,不报错也不假装同步过。实测老源只实现了前 7 个。
   *
   * ## ★★ 为什么抽这一组而不是让房间直接读 `WorldSim` 内部 Map
   *
   * 契约 §3.1 给了两条理由,第二条是关键的:
   * ```
   * 1 投影**可单测** —— 一个假实现即可,不必起整个 WorldSim
   * 2 ★★ 它把「投影读了哪些字段」变成**显式**的 ——
   *   若将来有人在投影里读 `room.state.players[].hp` 当权威,
   *   那是**回抄**,而有了这个接口就能用「假实现不提供该字段」
   *   来**结构性挡掉**
   * ```
   * ⇒ 本接口**只暴露 SSOT 侧的值**。任何从 `state` 取数的投影都拿不到输入,
   *   因为本接口的方法签名里**根本没有** `state`。这是结构性的,不是约定。
   *
   * ## ⚠️ 与契约 §3.1 的三处**实测不符**(按实现真相取值,已记 CR)
   *
   * | 契约写法 | 实现真相 | 本接口取值 |
   * | :--- | :--- | :--- |
   * | `weaponOf(): string \| undefined` | `PlayerState.weaponId` 是 **U16 数字**(FIELD_TABLE 实测) | `number` |
   * | `poseOf(): {x,y,z} \| null` | `DynamicBody` **有** z,但 `applyMove` 只接 x/y | `{x,y,z}`(z 读回权威) |
   * | `inventoryTotalOf(): {used,cap}` | 三无(零实现/零消费者/零断言),且与 W5 方向相反 | **删声明**(见下) |
   * ```
   * ⚠️ 第一条不是笔误可以忽略的:若按契约返回 `string`,投影写进
   *    `PlayerState.weaponId`(U16,`FIELD_TABLE` 会按 2 字节编码)会得到一个
   *    **字符串进数值字段** —— 编码器要么抛,要么写出垃圾。
   *    ⇒ 按实现真相取 `number`。契约文字应改(已在文档里记 CR)。
   */
  /** 生命值权威(`VitalsSystem`)。不存在该玩家 ⇒ `null`。 */
  vitalsOf?(playerId: string): { hp: number; maxHp: number; downed: boolean } | null;
  /** 位置权威(`physics.bodies`,含 z —— 与 `playerPosition` 的 x/y 版并存)。 */
  poseOf?(playerId: string): { x: number; y: number; z: number } | null;
  /**
   * ★ WS-FND-261:身体状态名(`BodyState` 的名字:眩晕 `STUNNED` / 被泡泡困住 `BUBBLED` / 其余 `NORMAL`)。
   * 真值与世界侧移动闸同源(见 `WorldSim.bodyStateOf`);不实现 ⇒ 不投影 `stateFlag`(老世界源行为不变)。
   */
  bodyStateOf?(playerId: string): string;
  /**
   * 装备权威武器 id。`undefined` = 该玩家没有武器/没有装备数据。
   *
   * ⚠️ 类型是 `number`(U16),**不是**契约里写的 `string` —— 见上表。
   */
  weaponOf?(playerId: string): number | undefined;
  /**
   * 玩家的**派对队伍**(435 复活旗是唯一来源)。没有队伍 / 世界没有派对 ⇒ `null`。
   *
   * ## 为什么房间需要它(第六轮 P1:`meta.scoreA/scoreB`)
   * `state.meta.scoreA` / `scoreB` 是**队伍口径**的两个比分,而房间手里的派对账
   * (`actions/start_party.ts` 的 `PartySnapshot.scores`)是**按玩家 id** 的。
   * 两者之间缺的正是「这个人在哪一队」—— 那是世界的权威事实(`partyTeams`,
   * 由 `WorldSim.scanPartyTeams` 从 435 旗扫出来),房间不自己猜。
   *
   * 可选(与 `levelOf?` 同一取舍):老世界源没有这个读口时,比分如实写 0,
   * 不按「加入顺序」编一个队伍 —— 编出来的表现是「比分显示在别人头上」,
   * 不报错、不影响推进,只把名次算错。
   */
  partyTeamOf?(playerId: string): string | null;

  /* ══════════ ★ WS-FND-123:boss / party 的四个读口 + 一个写口 ══════════
   *
   * 修前这五条**一条都没有**,于是两条链路在两端各自"正常"、中间断着:
   * ```
   *   bosses :world 有 bossRaid.snapshots()  room 有 upsertBoss()    ⇒ 无人调 ⇒ 客户端 bosses=[]
   *   party  :436 哨台建 contest        START_PARTY 建 PartyRecord   ⇒ 两套开局互不通 ⇒ HUD 恒 0
   * ```
   * 全部**可选**(与 `partyTeamOf?` 同一取舍):手写 host 假件(测试/脚本)不实现
   * 它们本来就合法 —— 缺哪个读口,对应那一款行为**如实不做**(不猜值、不兜底)。
   */

  /** 在场 Boss 的只读快照(`bosses/runtime.ts` 的 12 个内部字段);无 ⇒ `undefined`。 */
  bossSnapshots?(): readonly {
    bossId: string;
    hp: number;
    maxHp: number;
    phaseIndex: number;
  }[];

  /**
   * 在场 Boss 的**线格式**投影(`BOSS_FIELD_TABLE` 的 10 个字段)。
   *
   * 为什么不复用 `bossSnapshots()`:它**不含** `telegraphShape/X/Y/R/EndTick` 与 `id`,
   * 那五格是客户端画地面预警的唯一来源(`bossHudFrom`)。
   * 房间只做搬运(`projectBosses`),几何由世界侧算 —— 这里**不许**再算一遍。
   */
  bossHudSnapshots?(roomTick?:number): readonly {
    id: string;
    bossId: string;
    phase: number;
    hp: number;
    maxHp: number;
    telegraphShape: number;
    telegraphX: number;
    telegraphY: number;
    telegraphR: number;
    telegraphEndTick: number;
  }[];

  /**
   * ★ WS-FND-230:在场 Boss 的站位(`bossId` + 世界格坐标)。线上 `BossState` 没有 Boss 自己的坐标
   * (只有地面预警锚点),`shared/**` 又是冻结层 ⇒ 站位走 `{t:'bossAt'}` JSON 帧;缺这个读口 ⇒ 不下发。
   */
  bossPlaces?(): readonly { bossId: string; x: number; y: number }[];

  /**
   * ★ WS-FND-238:读走某位玩家的待读话(Boss 击败结算等给玩家读的一句人话),读走即清。
   * 缺这个读口 ⇒ 不下发 `{t:'notice'}`(如实「读不了」,不是「没有话」)。
   */
  drainNotices?(playerId: string): string[];

  /**
   * ★ G27:房间把「该玩家合成出了 `itemId`」这条事实推给世界(= `WorldSim.noteCraftSuccess`),世界转发到事件总线,
   * 由主线状态机判「算不算第 2 步」。背包账在房间、模拟层看不见,所以这一条只能由动作层在合成成功点推。
   * 可选:老世界源没有它 ⇒ 动作层跳过(与接线前逐位相同),不假装推过。
   */
  noteCraftSuccess?(userId: string, itemId: number): void;

  /**
   * ★ G27:某玩家的主线进度(= `WorldSim.mainlineOf`,账本在装配层挂的订阅器闭包里),给运输层下发主线 HUD 用。
   * 形状与 `quests/mainline.ts` 的 `MainlineView` 逐字段相同,这里**再写一遍**是刻意的 —— 与 `materials()` 同一取舍:
   * 本接口只描述形状、不 import 具体层(`net → quests` 不在模块边表里)。两侧若分叉,`createHost()` 里那句 `return sim`
   * 会**编译期**报错。`stepId` 在这里放宽成 `string`(`MainlineStepId` 是它的子集,赋值方向安全)。
   * 没挂账本(没经 `createHost` 装配的手搓世界源,或被 `attachMainlineView(null)` 摘掉;经 `createHost` 造的世界含设计图 / 空世界都会挂)⇒ `null`(如实「读不了」,不编造「第 1 步」)。缺这个读口 ⇒ 不下发主线帧。
   */
  mainlineOf?(userId: string): { readonly step: number; readonly stepId: string; readonly done: boolean; readonly progress: number } | null;

  /**
   * ★ WS-FND-318(G30):某玩家主线「已完成步数」0..6(= `WorldSim.mainlineCompletedOf`),存档导出 `users.inventory_json.$m` 用。
   * 只返回一个整数,不 import 玩法层类型(与 `mainlineOf` 同一取舍)。没挂账本 / 老世界源缺这个读口 ⇒ `null` 或缺失 ⇒ 不导出 `$m`
   * (如实「读不了」,不把「没挂账本」写成「0 步」)。
   */
  mainlineCompletedOf?(userId: string): number | null;

  /**
   * ★ WS-FND-318(G30):读档回填,把存档里的已完成步数补回主线账本,**只抬不压**(= `WorldSim.restoreMainline`)。
   * 返回回填后的已完成步数;没挂账本 / 缺这个读口 ⇒ `null` / 缺失 ⇒ 调用方记「没回填」标记,不假装回填过。
   */
  restoreMainline?(userId: string, completed: number): number | null;

  /**
   * ★ WS-FND-254:世界钟点(0..24,带小数)= `WorldSim.hourOfDay()`,给运输层下发 `{t:'clock'}` 用。
   * 缺这个读口 ⇒ 不下发钟点(如实「读不了」,客户端继续用本地占位钟)。
   */
  hourOfDay?(): number;

  /**
   * ★ WS-FND-317:这个世界的服务端是否开着**地形碰撞**(`WorldSim.terrainCollision`,只有主世界装配为 true)。
   * 给运输层写进 `welcome.collision`:客户端据此决定预测要不要带同一份 `slideMove`。
   * 写成属性而不是方法:`WorldSim` 上的实现是 getter(同 `simSeconds` 的取舍)。
   * 缺它(手写 host 假件 / 老世界源)⇒ `RoomRuntime.terrainCollisionOn()` 回 `false`,客户端保持纯运动学预测(与改前一致)。
   */
  readonly terrainCollision?: boolean;

  /** 派对相位(`IDLE` / `BUILD` / `RACE` / `PLAY` / `SETTLED`);没有派对 ⇒ `'IDLE'`。 */
  partyPhase?(): string;

  /** 本局模式键(`BRIDGE_CTF` / `JELLY_BALL` / `CROWN_BR` / `PAINT_WAR`);未开局 ⇒ `null`。 */
  partyModeKey?(): string | null;

  /** 本局裁判的玩家 id(站在 436 哨台上的人);未开局 ⇒ `''`。 */
  partyReferee?(): string;

  /**
   * **开一局派对**(★ 两套开局的另一半)。
   *
   * `START_PARTY` 只建**记分账**(`actions/start_party.ts` 的 `PartyRecord`),
   * 世界侧的 contest 只能由这里开 —— 修前两条路各开一半,于是:
   * `addScore` 永不调用(没账本)/ `partyPhase()` 恒 `IDLE`(没赛局)。
   *
   * 返回 `false` = 世界拒绝(未知模式键 / 空裁判 id),调用方如实记录,**不**当成功。
   */
  startPartyRun?(key: string, refereeId: string): boolean;

  /** 最近一次派对结算的**线格式视图**(终场文案 / 前三名 / 各队名次);无 ⇒ `null`。 */
  partySettlementView?(): {
    modeName: string;
    broadcastText: string;
    top: string[];
    standing: { rank: number; team: string | null; value: number }[];
  } | null;

  /** 急单结算回执(`RUSH_GRADE` 在这里);未结算 ⇒ `null`。 */
  rushSettlement?(): { grade: string; score: number } | null;

  /**
   * 世界总线(**只订阅**,不 emit)。
   *
   * 播报此前只 `bus.emit('party_broadcast')`,而 `server/src` 里 `.bus.on(` 是 **0 处**
   * ⇒ 比分播报 / 终场文案 / 前三名堆在总线里没人取。房间订阅它是这条链的第一段消费。
   */
  bus?: {
    on(pattern: string, handler: (e: { kind: string; payload?: Record<string, unknown> }) => void): unknown;
  };
  /* ⚠️ 此处**刻意没有** `inventoryTotalOf(): {used, cap}` —— 契约 §3.1 列了它,
     但实测它在本仓是**三无**:零实现(WorldSim 没有)、零消费者(step/applyInventory
     都不读)、零断言引用。而它给的又是**总量**,与 W5 的裁定
     「总量必须由**明细重算**,不得当输入」**方向相反** ——
     留着它会鼓励将来有人「读总量再赋给 state」,那正是 W5 要挡的形态。
     ⇒ 第 8 项的真实通路是:
       `projectInventoryTotalFor` → `host.inventoryDetailOf` → `projectInventoryTotal`
     ⇒ 故删声明而不补实现(已在 docs/WS-07-net-persist.md §9.1 记 CR)。 */
  /**
   * **世界重置**(`RESET_WORLD` 的唯一通路)。★ **2026-11-16 起有实现者**:
   * `WorldSim.resetWorld`(`server/src/sim/world_sim.ts`),落点见
   * `docs/DECISIONS.md` **D-06**(= 归档 + 内存重建)。
   *
   * ## 为什么仍是**可选**成员
   *
   * 本接口每个成员都要求实现者**真的做得到**。手写 host 假件(`tests/**`、
   * `scripts/**` 里那几份)不实现它本来就合法 —— 那种宿主走的是动作层的
   * 「能力缺失」分支(显式 `NOT_IMPLEMENTED`,不许静默成功)。
   * 做成必填会逼所有假件补一个**假实现**,那正是本仓反复防的"静默成功"。
   * 配套那行 `return sim` 也说明了这点:可选成员**必须**在这里声明,
   * 否则会被结构化裁掉(`index.ts` 的 `createHost` docblock)。
   *
   * ## 契约:返回**实际生效**的语义(不是"我收到了请求")
   *
   * - `applied: true`  ⇒ 世界已经是新种子,调用方必须假定旧状态全部作废
   *   (地形 / 生物 / 掉落 / 钟点 06:00;玩家保留、满血、回出生点);
   * - `applied: false` ⇒ **一字未改**,`reason` 说清为什么。
   *
   * ## 归档回执(★ D-06,三态的来源)
   *
   * `archive` **必填**(不是可选):
   *   - `{ id, seed, archived_at, bytes }` = 旧世界**已归档**;
   *   - `null` = **明确**没归档,原因在 `archiveError`(`'没有库'` / sink 抛错 / …)。
   *
   * ⚠️ **归档失败不许改 `applied`**:世界确实已经重建了,把 `applied` 写成
   *   `false` 会让调用方以为还停在旧世界(继续用旧 chunk)。动作层
   *   (`net/actions/reset_world.ts` 的 `resetEffect`)按这三态回 `ARCHIVED` /
   *   `NOT_ARCHIVED` / `UNREPORTED`,本接口的形状必须与它**逐字段同形**。
   *
   * ## 参数
   *
   * - `seed`:**新世界**的种子(有限整数;非法 ⇒ `applied: false` + 零副作用);
   * - `nowMs`:**可选**归档时间戳(动作层手里没有时钟,缺省世界自己取
   *   `Date.now()`)。它**只进归档行**,不进模拟 —— 世界时钟由帧序派生(D-07),
   *   挂钟不会污染确定性。
   */
  resetWorld?(opts: { seed: number; nowMs?: number }): {
    applied: boolean;
    /** **实际生效**的种子(`applied: true` 时 = 新世界的种子)。 */
    seed: number;
    reason?: string;
    /** 旧世界归档回执(★ D-06):`{...}` = 已归档;`null` = 明确没归档。 */
    archive: { id: string; seed: number; archived_at: number; bytes: number } | null;
    /** 归档失败 / 没有库的原因(归档没成不该让回执看起来一切正常)。 */
    archiveError?: string;
  };
  /**
   * 该玩家是否已**解锁高级锻造**(★ D-11:站进 `FORGE_MASTER` 房间 ⇒ true)。
   *
   * 世界侧把 `rooms/effects.ts` 的 `RoomEffectResult.forgeUnlocked` 投影成这条读口
   * (不另算一份房间归属)。**可选**(`?`):没有它时 `CRAFT` 对 `station === 505`
   * 的配方回 `NOT_IMPLEMENTED` —— 显式能力缺失,不是静默放行。
   */
  forgeUnlockedOf?(actorId: string): boolean;
  /**
   * **使用一件道具**(`USE_ITEM` 的唯一世界侧落点)。
   *
   * 为什么是一个**通用**口而不是三个专用方法:道具语义按 `itemId` 分派
   * (733 救队友 / 227 困人 / 料理吃 buff),三者共享同一套"判定 → 扣减 → 写回"纪律。
   * 开三个方法会让动作层按 itemId 自己 `if/else`,把语义判断复制到两层。
   *
   * ⚠️ **今天没有"按件背包明细"读口**(`PlayerState` 只有 `heldItemId`)⇒
   *   `itemId` 由动作层从报文取(客户端自报),世界侧**只信它是自己认识的 id**,
   *   不校验"该玩家真的有这一件" —— 那需要先补按件读口(见 `TASK-99`)。
   */
  useItem?(actorId: string, req: { itemId: number; targetId?: string; targetDeviceId?: number }): UseItemOutcome;
  /**
   * **百货店购买(515)的报价**(`BUY_ITEM` 的第一步)。**零副作用**:
   * 在库存副本上跑一遍 `systems/depot.ts:buy`,失败时世界一个字节都不改。
   *
   * 为什么拆成「报价 + 提交」两步:动作层要**先知道这笔能不能成**,
   * 再去扣玩家背包(否则失败时会出现「扣了东西但没买到」)。
   * `buy` 是纯函数 ⇒ 两次调用算的是同一件事,不构成第二份实现。
   *
   * 可选:老的世界源没有摊位 ⇒ 动作层回 `NOT_IMPLEMENTED`(显式能力缺失)。
   */
  purchaseQuote?(itemId: number, qty: number): {
    ok: boolean;
    reason: string;
    cost: number;
    stock: Record<number, number>;
  };
  /**
   * **百货店购买(515)的提交**:只有成交才写库存。
   *
   * 与 `purchaseQuote` 一起构成「检查 → 扣背包 → 落定」的三段事务;
   * 任何一段失败,库存与背包都回到原样(见 `actions/buy_item.ts` 的判序)。
   */
  purchaseCommit?(itemId: number, qty: number): { ok: boolean; cost: number; reason: string };
  /** Ordinary native counters only; absence does not change the legacy BUY_ITEM path. */
  readMerchantCounter?: NativeStorefront['readMerchantCounter'];
  buyAtMerchantCounter?: NativeStorefront['buyAtMerchantCounter'];
  /**
   * **炼金首创冠名 + 537 陈列投影**(`ALCHEMY_LAB` 的系统落点)。
   *
   * 为什么不是 `forgeAlchemy`:那条路要外部 LLM 网关,而本仓的确定性
   * 降级路径(`systems/alchemy_lab.ts` → `alchemy/degrade.ts`)在离线也能出产物 ——
   * 「全服首创」因此**在没有模型的房间里也可判定**。
   */
  brewAtFurnace?(actorId: string, itemIds: readonly number[], opts?: {
    affinity?: number;
    suggestedSLogic?: number;
    at?: number;
  }): {
    ok: boolean;
    reason?: string;
    first?: boolean;
    entry?: {
      recipeHash: string;
      discovererName: string;
      itemName: string;
      itemCategory: string;
      craftCount: number;
      firstAt: number;
      schemaJson: string;
    };
    display: {
      recipeHash: string;
      discovererName: string;
      itemName: string;
      itemCategory: string;
      craftCount: number;
      firstAt: number;
    }[];
  };

  /* ══════════ ★ 2026-11-18(第五轮 P2):被**实际读取**的 6 个成员必须在这里声明 ══════════
   *
   * ## 修前是什么形态
   *
   * 下面这 6 个成员 `WorldSim` 都有、房间也都在用,但**本接口一句都没声明** ⇒
   * `createHost()` 的 `return sim` 会把它们**结构化裁掉**,于是各消费方只能:
   * ```
   * room.ts:2667        host as (WorldSaveHost & { syncMaxHp?(...) })        ← 交叉类型
   * room.ts:2694        host as (WorldSaveHost & { inventoryDetailOf?(...) })← 交叉类型
   * actions/sleep.ts     host as unknown as RoomEffectCapableHost           ← 局部窄类型
   * actions/place_automation.ts  host as unknown as SizeCapableHost         ← 局部窄类型
   * actions/use_alchemy_furnace.ts  host as unknown as AlchemyLabReadPort   ← 局部窄类型
   * ```
   * 这与本接口第 798-806 行自称的「结构化裁剪守卫」**直接相悖**:守卫的价值是
   * 「漏声明 ⇒ 编译期红」,而这几处 `as` 让「漏声明」照样编译通过 ⇒ 守卫在最需要它的
   * 地方失效了(第五轮实测 P2)。
   *
   * ## 为什么仍写成**可选**(`?`)
   *
   * 与 `setPlayerAfk` / `resetWorld` 同一契约:手写 host 假件(`tests/**`、`scripts/**`)
   * 不实现它们本来就合法,那种宿主走动作层的「能力缺失」分支(显式 `NOT_IMPLEMENTED`),
   * **不许**静默成功。改成必填会逼所有假件补一个假实现 —— 那正是本仓反复防的形态。
   *
   * ## 形状从哪来(以实现真相为准,不引模拟层类型)
   *
   * 逐字段对着 `server/src/sim/world_sim.ts` 的签名抄,并**只抄房间用到的那几维**:
   * `roomEffectOf` 只留 `inBedroom`(`sleep.ts` 读的那一维)、`lastRoomEffects` 只留
   * `playerId` / `roomKey`(`use_alchemy_furnace.ts` 站位判定读的那两维)——
   * 多抄一维就多一份「将来会漂」的声明。
   */
  /**
   * 等级 → **派生上限**(`progression.statsAtLevel` 的唯一算子,含温泉/大餐乘区)。
   * `null` = 没有这个玩家。房间只**搬运**它(经 `syncMaxHp` 落到权威 `vitals`)。
   */
  maxHpForLevel?(playerId: string, level: number): number | null;
  /**
   * 把派生上限写进权威 `vitals`(钳制策略 C 在 vitals 内,**不在这里再钳一次**)。
   * @returns 是否**真的发生变更**(同值重复提交 ⇒ false,供调用方避免重复投影)。
   */
  syncMaxHp?(playerId: string, maxHp: number): boolean;
  /**
   * 背包**明细**(第 8 项总量重算的唯一输入,契约 §2.3 的 W5 裁定)。
   *
   * ⚠️ 生产实现(`world_sim.ts`)如实返回 `null`:模拟层不持有背包明细。
   * 房间侧因此**必须**有同源的退路(见 `RoomRuntime.inventoryDetailOf` 与
   * `projectInventoryTotalFor`)——「宿主没有明细」不等于「不重算」。
   */
  inventoryDetailOf?(playerId: string): readonly { quantity?: unknown }[] | null;
  /** 该玩家本慢帧的房间效果(只声明 `sleep.ts` 读的那一维)。 */
  roomEffectOf?(playerId: string): { readonly inBedroom: boolean } | undefined;
  /** 世界边长(格)。`place_automation` 的坐标上界读它,读不到才退回防呆常量。 */
  readonly sizeCells?: number;
  /**
   * 最近一慢帧的房间效果**成行**结果(只声明站位判定读的两维:
   * `playerId` / `roomKey`)。`roomKey === null` = 不在任何具名房间。
   */
  lastRoomEffects?: readonly { readonly playerId: string; readonly roomKey: string | null }[];
  /**
   * ★ WS-FND-248:炼金「已知 / 未知」两条路线的世界端口(**可选**,与居民端口同一做法)。
   * 宿主没有它 ⇒ 动作层只走内容表路线,旧 `{ itemId }` 形态与修前逐位相同。
   * 形状见 `actions/types.ts` 的 `AlchemyForgePort`(结构类型 ⇒ 动作层不 import `alchemy/**`)。
   */
  alchemyForgePort?(): AlchemyForgePort;
}

/**
 * ★ WS-FND-174:**世界钟(秒)读数** —— 判定(HUD / 打盹 / 回血)唯一认可的时基。
 *
 * ## 它回答的是什么
 *
 * `host.simSeconds` = `frameCount / TICK_HZ`(世界钟的原始读数),再**量化到慢帧网格**
 * (`SLOW_TICK_HZ`)。量化不是修饰:世界侧真正比较的那个数(`partyClock.now()`,
 * 即 `tickPartyMode` 的 elapsed 与 `tickAfk` 的 `nowSec`)恒等于
 * `0.5 × 慢帧数` = `quant(frameCount / 20)` —— 多一个慢帧才多 0.5 秒。
 * ⇒ 这里读到的数与世界**逐帧相等**,于是「HUD 的剩余秒数」就是「判定的剩余秒数」
 * (差一个慢帧都会让「HUD 归零」与「结算」错帧)。
 *
 * ## 为什么不是墙钟
 *
 * 墙钟只在名义 20Hz 节拍下与它对得上;真实部署的帧率低于名义值(实测 ~16Hz)时,
 * 两者差约 20% ⇒ 用墙钟算剩余,180 秒的赛在墙上 180 秒就显示「剩余 0」,
 * 而世界还剩 37 秒(HUD 与判定打架,且**不报错**)。
 *
 * @returns 世界钟秒;没有读数(host 为 null / 老世界源 / 非有限数)⇒ `null`,
 *          调用方**如实降级**(HUD 停在总时长;睡眠登记退回模块时钟)。
 */
function worldSecondsOf(host: WorldSaveHost | null): number | null {
  const sec = host?.simSeconds;
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
  return Math.floor(sec * SLOW_TICK_HZ) / SLOW_TICK_HZ;
}

/**
 * 投影输出的 7 个状态字段(第 8 项 `inventory` 不落在 `PlayerState` 上,见下)
 * + ★ WS-FND-261 的 `stateFlag`(身体状态下标;可选 ⇒ 不带它的旧夹具 / 旧调用方不受影响)。
 */
export interface PlayerProjection {
  level: number;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  z: number;
  weaponId: number;
  stateFlag?: number;
}

/**
 * 投影所需的**只读**读口(契约 §3.1)。
 *
 * ## 为什么它与 `WorldSaveHost` 的读口分开定义
 *
 * `WorldSaveHost` 是「房间对世界的完整契约」(写口 + 读口 + 驱动口),
 * 而本接口是**投影函数唯一被允许的输入面**。
 * ⇒ 分开之后,`projectPlayer` 的签名**结构上**只能拿到 SSOT 侧的值:
 *   它没有任何参数能触及 `room.state`,所以「回抄」不是「不该做」,
 *   而是**做不到**(契约 §3.1 理由 2 的兑现)。
 *
 * ## ⚠️ 全部方法返回 `null`/`undefined` 的语义
 * ```
 * null  = 「权威说这个玩家不存在」⇒ 该字段**不投影**(保留旧值,不写 0)
 * ⇒ ★ 不能把 null 当 0 写:那会让「世界不认识这个玩家」表现为
 *   「玩家血量归零 / 位置瞬移到原点」——两个都像真的故障。
 * ```
 */
export interface SimReadView {
  levelOf(playerId: string): number;
  vitalsOf(playerId: string): { hp: number; maxHp: number; downed: boolean } | null;
  poseOf(playerId: string): { x: number; y: number; z: number } | null;
  weaponOf(playerId: string): number | undefined;
  /**
   * ★ WS-FND-261:身体状态名;`undefined` = 世界源没有这个读口 ⇒ `stateFlag` 不投影(保留旧值)。
   * 可选,理由同 `PlayerProjection.stateFlag`:不带它的旧夹具照常编译、行为不变。
   */
  bodyStateOf?(playerId: string): string | undefined;
}

/**
 * 把 SSOT 投影到只读网络视图(契约 §3.2)。
 *
 * ## 纯函数语义
 *
 * ```
 * 同样输入 ⇒ 同样输出,且**不读 `out` 自身**。
 * ```
 * ⚠️ 注意「不读 out 自身」是**性质**,不是风格:一旦读 `out.hp` 去算新值
 *    (例如 `out.hp -= dmg`),就又把投影变成第二个权威了。
 * 本函数的实现里只出现 `view.*` 与字面常量 —— 没有 `out.` 的读。
 *
 * ## 返回「是否发生变更」而不是「是否有权威值」
 *
 * 契约 §3.2 要求返回 `boolean` 供差量编码复用 —— 但含义必须是
 * **「有字段真的变了」**,不是「读到了权威」。理由:
 * ```
 * 若返回「读到了」⇒ 每帧恒 true ⇒ 差分编码退化成全量下发
 * (带宽浪费,且掩盖"其实没变"这个事实)
 * ```
 *
 * ## ⚠️ 为什么 `level` 要夹上界,而 `hp`/`maxHp` 不夹
 *
 * `level` 夹一次(与既有 `syncLevelProjections` 同口径),理由是本字段的
 * **消费者不夹**:`carryCapacityOf` 现在**不再自己算**(WS-FND-152:改调
 * `combat/progression.ts#carryCapacityOfLevel`,与 `statsAtLevel` 同一出处)。
 * 但投影仍必须夹:档案 `carrySlots` 走的是玩家等级,而等级越界会让
 * `state.players[].level` 与档案等级分歧 —— 那正是这一行的由来。
 * 而 `hp`/`maxHp` 的钳制**已经在 `VitalsSystem` 内**(`syncMaxHp` 策略 C),
 * ⇒ 在这里再钳一次就是**第二份实现**(本仓明确的缺陷形态)。
 * ⇒ 分工:上界统一一处(`vitals` 管生命、`progression` 管等级),
 *   投影只**搬运**。
 *
 * ## ⚠️ `z` 从权威读,不从报文
 *
 * `poseOf` 返回的 z 来自 `DynamicBody.z`。此前 `applyMove` 写的是
 * `p.z = intent.z`(客户端声明值)—— 那是任务 58 之前的旧路径。
 * 现在权威有 z(高度/跳跃/流体浮沉都会改它),投影必须读权威,
 * 否则「玩家在水里被抬起」这类变化对客户端不可见。
 */
export function projectPlayer(view: SimReadView, playerId: string, out: PlayerProjection): boolean {
  let changed = false;

  /* ── 1 level(权威 = progresses;夹上界,理由见 docblock)── */
  const lv = view.levelOf(playerId);
  if (Number.isFinite(lv)) {
    const clamped = Math.max(1, Math.min(MAX_LEVEL, Math.trunc(lv)));
    if (out.level !== clamped) { out.level = clamped; changed = true; }
  }

  /* ── 2 hp / 3 maxHp(权威 = vitals;**不夹**,钳制在 vitals 内)── */
  const v = view.vitalsOf(playerId);
  if (v !== null) {
    if (Number.isFinite(v.hp) && out.hp !== v.hp) { out.hp = v.hp; changed = true; }
    if (Number.isFinite(v.maxHp) && out.maxHp !== v.maxHp) { out.maxHp = v.maxHp; changed = true; }
  }

  /* ── 4/5/6 x,y,z(权威 = physics)──
     ⚠️ `null` ⇒ 不投影(保留旧值)。把 null 当 0 写会让「世界不认识这个玩家」
        表现成「瞬移到原点」——那看起来像真故障,会把排障引偏。 */
  const pose = view.poseOf(playerId);
  if (pose !== null) {
    if (Number.isFinite(pose.x) && out.x !== pose.x) { out.x = pose.x; changed = true; }
    if (Number.isFinite(pose.y) && out.y !== pose.y) { out.y = pose.y; changed = true; }
    if (Number.isFinite(pose.z) && out.z !== pose.z) { out.z = pose.z; changed = true; }
  }

  /* ── 7 weaponId(权威 = 装备)──
     ⚠️ `undefined` = 「没有装备数据」⇒ 不投影。不得写成 0:
        `0` 在 FIELD_TABLE 里的语义是「空手」,那是一个**真实的手持状态**,
        与「采不到权威」是两件事(本仓 CR-14 U1 的同族区分)。 */
  const w = view.weaponOf(playerId);
  if (w !== undefined && Number.isFinite(w) && out.weaponId !== w) {
    out.weaponId = w;
    changed = true;
  }

  /* ── 8 stateFlag(★ WS-FND-261;权威 = 世界侧移动闸:眩晕 STUNNED / 被泡泡困住 BUBBLED / 倒地 GHOST_BUBBLE,倒地由 ★ WS-FND-295 补)──
     下标取自 `STATE_FLAG_NAMES`(`wire.ts` 的离线词表),不手抄数字:客户端 `predictParamsOf`
     用的是同一张表,各抄一份就会出现「服务端说眩晕、客户端画成别的」的静默错判。
     ⚠️ `undefined` = 世界源没有 `bodyStateOf` ⇒ 不投影;词表里查无此名(`indexOf` 为 -1)⇒ 也不投影、
        保留旧值,不写 0:写 0 会把「协议漂移」表现成「解冻」,客户端于是重新每拍上行 MOVE。 */
  const bodyState = view.bodyStateOf?.(playerId);
  if (bodyState !== undefined) {
    const idx = STATE_FLAG_NAMES.indexOf(bodyState);
    if (idx >= 0 && out.stateFlag !== idx) { out.stateFlag = idx; changed = true; }
  }

  return changed;
}

/**
 * 背包**总量** = 由明细**重算**的纯函数(契约 §2.3 的 W5 裁定)。
 *
 * ## ★★ 为什么必须是纯函数,不得累加式更新
 *
 * ```
 * 累加式:total += delta   ⇒ **漏一帧就永久偏差**(误差不可自愈)
 * 重算式:total = f(items) ⇒ 任何一帧的结果都只依赖当时的明细
 * ```
 * 契约 §2.3 明写这一条。实测同族先例:本仓 `repo.ts` 的 `totalItemsOf`
 * 就是**对明细求和**,不是读一个累加计数器 —— 两者结果应一致,
 * 而那正是本函数可以**交叉验证**的对象。
 *
 * ## ⚠️ 与 `room.inventoryTotals` 的关系(这才是 W5 的实质)
 *
 * ```
 * users.inventory_json(明细)  →  权威
 * room.inventoryTotals(总量)  →  **派生缓存**(纯内存模式下的退路)
 * ⇒ 方向 = 明细 → 总量(单向)
 * ⇒ 故本函数**只接受明细数组**,不接受任何"当前总量"参数 ——
 *   那会让它又变成「以总量为输入」(= 双向的第一步)。
 * ```
 * ⚠️ 若传入的明细**不是数组**(库返回 `{}` / `null`),回退 `0` 而不是 `NaN`:
 *    `NaN` 会让 `after > capacity`、`after < 0` 全部恒 false ⇒ 容量守恒失效
 *    (与 CR-27 同族)。
 *
 * @param items 明细(每项至少要有 `quantity`)
 * @returns 总件数(非负整数);输入非法时 `0`
 */
export function projectInventoryTotal(
  items: readonly { quantity?: unknown }[] | null | undefined,
): number {
  if (!Array.isArray(items)) return 0;
  let sum = 0;
  for (const it of items) {
    const q = it?.quantity;
    /* ⚠️ 逐项 `isFinite` 而不是整段求和后判断:一项 `NaN` 会毒化整个和,
       而逐项挡掉能让「其余合法项仍然计入」—— 与 `checkInventory` 的
       `FRACTIONAL` 逐项判同一取向。 */
    if (typeof q === 'number' && Number.isFinite(q)) sum += q;
  }
  return sum < 0 ? 0 : sum;
}

/**
 * `action` 报文里除动作名之外能带的参数(**可选**;缺则按 `INVALID` 拒绝)。
 *
 * 为什么不把参数并进 `RoomAction` 常量本身:动作名是**协议常量**,
 * 而要带的参数随动作而变(16 个动作里只有 4 个需要参数)。
 * 分开之后,「动作清单」这一份事实仍然只有一处(`RoomAction`)。
 */
export interface ActionPayload {
  /** `SET_MEMBER_ROLE` / `KICK_MEMBER`:目标成员。 */
  targetId?: string;
  /** `SET_MEMBER_ROLE`:新角色。 */
  role?: RoomRole;
  /** `SET_ROOM_ACCESS`:访问模式。 */
  mode?: AccessMode;
  /** `SET_ROOM_ACCESS`:密码房的口令 hash(`null` = 无密码)。 */
  passwordHash?: string | null;
  /** `SET_PARTY_MODE`:派对模式。 */
  /** `SET_PARTY_MODE`:派对模式。 */
  partyMode?: PartyMode;
  /* ── 物质层的四个动作(2026-11-14)────────────────────────────

     这四个字段此前**不存在**,因为那四个动作没有执行层(`TASK-96`)。
     它们都取"客户端只说**做什么**,不说**在哪/多少算数**"的口径:
     `x`/`y` 是目标格,`itemId` 是内容表里的 id,`count` 是件数。
     ⚠️ 丢弃/拾取**不用**客户端报的坐标 —— 落点取权威位置(见 `dispatchAction`)。 */
  /** `PLACE_BLOCK` / `BREAK_BLOCK`:目标格坐标。 */
  x?: number;
  y?: number;
  /** `PLACE_BLOCK` / `DROP_ITEM` / `PICKUP_ITEM`:物品 id(必须在冻结内容表里)。 */
  itemId?: number;
  /** An itemless, explicit workbench operation; no coordinate or actor claim. */
  craftOp?: unknown;
  ovenRelightRef?: unknown;
  /** `DROP_ITEM`:丢弃件数(默认 1)。 */
  count?: number;
  /**
   * `USE_ITEM`:目标**器件**(料理站等设备 id)。
   *
   * 与 `targetId`(玩家)是**互斥**的两种报文形态:器件目标走"浇灭炉火",
   * 玩家目标走"救人 / 困人 / 吃 buff"。**两者同时给出 ⇒ 动作层直接拒(`INVALID`)**
   * (`net/actions/use_item.ts`);世界侧另有一道兜底:见 `targetDeviceId` 就不读 `targetId`。
   * 器件在内容表里是**物件 id**(506 汤锅 / 507 切菜台 / 508 披萨炉),不是玩家 id。
   */
  targetDeviceId?: number;
  /**
   * `USE_ITEM`:服务端**账面**的格子序号(0 起,按 `itemId` 升序)。
   *
   * 它不是客户端自报的物品 id —— 服务端拿它去自己的按件账上翻出真实 `itemId`,
   * 与申报的 `itemId` **不一致就拒**(见 `actions/use_item.ts`)。
   * 之所以让客户端能报 slot:UI 列表天然是"第几格",而**翻译**这一步必须在服务端。
   */
  slot?: number;

  /* ── ★ 2026-11-18(第五轮 P2):7 个动作的**消费键**此前不在契约里 ────────────
   *
   * 实测:下列键各自被动作模块读取,却**一个都没写进本接口** ⇒ 消费方只能
   * 各自补交叉类型(`ActionPayload & { ... }`,六处)或直接 `as { key?: unknown }`,
   * 于是「协议只有一处」这条纪律在实际读写里被绕过:
   * ```
   * WIRE_EDIT          dir / color / channel / clear
   * BREED_TAME         op / petId / mobId / mateId
   * MODIFY_TOWN        radius / name / totemCell
   * RESET_WORLD        seed / confirm
   * BUY_ITEM           qty / orderId
   * ALCHEMY_LAB        orderId(与 BUY_ITEM 同键:同一个幂等请求号语义)
   * PLACE_AUTOMATION   kind
   * ```
   *
   * ⚠️ 为什么**全部**是 `unknown` 而不是各自的细类型:
   * 报文是**外部输入**,`ws_server` 把客户端 JSON 原样递进来 ⇒ 契约侧只能说
   * 「这个键可能出现,值未知」;真正的收窄在**唯一**的消费处(各动作模块的
   * `intField` / `numField` / 域检查),那里失败一律 `INVALID` 并**不猜默认值**。
   * 若在这里写 `radius?: number`,就等于让「字符串 8」在编译期变成合法报文 ——
   * 那是把消毒从动作层挪进类型系统,而类型系统在运行期不存在。
   *
   * ⚠️ 各动作模块里的局部交叉类型(如 `TownPayload`)现在与这里**同义重复**,
   * 但它们是**读**用的窄化,不是第二份协议定义;是否删由各模块自己定
   * (本次可改范围不含那几个文件)。
   */
  /** `WIRE_EDIT`:方向下标(合法域 = `DIR_VECTORS` 下标)。 */
  dir?: unknown;
  /** `WIRE_EDIT`:四色之一(合法域 = `ALL_COLORS`)。 */
  color?: unknown;
  /** `WIRE_EDIT`:无线频道(合法域 = `[CHANNEL_MIN, CHANNEL_MAX]` 整数)。 */
  channel?: unknown;
  /** `WIRE_EDIT`:`true` = 断开(只接受字面 true)。 */
  clear?: unknown;
  /** `BREED_TAME`:子动作(`TAME` / `FEED` / `BREED` …)。 */
  op?: unknown;
  /** `BREED_TAME`:宠物 id。 */
  petId?: unknown;
  /** `BREED_TAME`:生物 id。 */
  mobId?: unknown;
  /** `BREED_TAME`:繁殖配对的那一只。 */
  mateId?: unknown;
  /** `MODIFY_TOWN`:新安全区半径(有限整数,`MIN/Max_TOWN_RADIUS` 之间)。 */
  radius?: unknown;
  /** `MODIFY_TOWN`:新城镇名(去空白后 1..`MAX_TOWN_NAME_LEN`)。 */
  name?: unknown;
  /** `MODIFY_TOWN`:新图腾格;`null` = 清掉图腾。 */
  totemCell?: unknown;
  /** `RESET_WORLD`:新世界种子(有限整数)。 */
  seed?: unknown;
  /** `RESET_WORLD`:二次确认(只接受字面 true —— 重置是不可逆破坏性动作)。 */
  confirm?: unknown;
  /** New optional ordinary-WS store envelope. Generic transports cannot authorize it. */
  storefront?: unknown;
  /** `BUY_ITEM`:购买件数(正整数;**缺省不等于 1**,缺了就是 `INVALID`)。 */
  qty?: unknown;
  /** `BUY_ITEM` / alchemy:客户端请求号(可选幂等键;给了就**原样**透传)。 */
  orderId?: unknown;
  /** `PLACE_AUTOMATION`:组件种类名(必须在 `wiring` 注册表里)。 */
  kind?: unknown;
  /**
   * ★ WS-FND-188:`NPC_TALK`:要跟哪一个说话(`server/src/npc/defs.ts` 的 `NpcDef.id`)。
   *
   * ⚠️ 由**客户端**报(它认得自己站在谁旁边),但服务端**不信**它:
   *   距离与"附近到底是谁"由 `npcAt()` 在**权威坐标**上重算,
   *   不一致 ⇒ `INVALID`(见 `actions/npc_talk.ts` 的判序)。
   *   不这么做的后果:站在营地也能隔着半张地图跟农田里的老农对话。
   */
  npcId?: unknown;
  /**
   * ★ WS-FND-266:`BOUNTY_BOARD` 的 `ACCEPT` / `TURN_IN`:要接 / 要交哪一张悬赏(`LIST` 回执里的 `q<i>_id`,服务端发的任务号)。
   *
   * ⚠️ 与 `npcId` 不同,它不是「对账用」的:它就是要操作的那张单。发布者由板端口 `issuerOf(questId)` 给出,
   *   距离按权威坐标判(见 `actions/bounty_board.ts`);报文里即便带了 `npcId` 也不参与。
   */
  questId?: unknown; /** `USE_ALCHEMY_FURNACE`:投料清单 / 取回标记(客户端每次只发其中一个)。 */ itemIds?: unknown; collect?: unknown;
}

/**
 * 一次动作分派的**结果 + 回执**。`effect` 放可序列化的少量字段 ——
 * 回执要能直接进报文,不许把内部对象漏出去。
 *
 * ⚠️ `effect` 的值域是 `EffectRecord`(**JSON 值**),不是「只标量」:
 * `craft` 的逐件扣料表 / `use_alchemy_furnace` 的冠名证书与陈列投影都是嵌套结构,
 * 它们此前被 `as unknown as EffectRecord` 绕过(见 `EffectValue` 的 docblock)。
 * 仍然**不许**漏内部对象:能进这里的只有**纯数据**(JSON 值),不是类实例/Map/函数。
 */
export interface ActionOutcome {
  ok: boolean;
  /**
   * 结果类别。**必须显式**(含 `NOT_IMPLEMENTED`)= 消灭"静默成功"的载体。
   *
   * ★ P1(2026-11-21)预算档修点:`THROTTLED` 是**单帧动作预算**被吃光时的那一档;
   * 修前它复用了 `INVALID` —— 与「不是参数问题」的注释**自相矛盾**(客户端只能
   * 读到一个「你参数错了」,而真正的原因是这一帧挤不下)。
   */
  kind: 'OK' | 'PERMISSION' | 'INVALID' | 'THROTTLED' | 'NOT_IMPLEMENTED' | 'ROOM_CLOSED';
  /** 失败原因;`ok === true` 时不存在。 */
  reason?: string;
  /** 成功时的后果摘要(回执用)。值域见 `EffectValue`。 */
  effect?: EffectRecord;
}

/**
 * **按件库存读口**(`USE_ITEM` 的 itemId 权威来源)。
 *
 * ## 为什么独立成接口,而不是塞进 `ActionContext`
 *
 * `actions/types.ts` 是**跨动作**的契约文件(另一条线在改它)。
 * 这一项只有 `USE_ITEM` 用,且它必须由**房间**实现(账本在 `RoomRuntime`)。
 * ⇒ 用结构化类型接线:`RoomRuntime` 直接把绑定后的两个函数放进 `ActionContext`,
 * 处理器侧用 `Partial<ItemReadPort>` 窄化(**缺读口**时走"没有权威"分支,
 * 而不是假装有 —— 与 `simReadView` 的逐口降级同一取舍)。
 */
export interface ItemReadPort {
  /** 某玩家的某件道具**真的**有几件;0 = 账面没有。 */
  itemCountOf(userId: string, itemId: number): number;
  /** 该玩家按 itemId 升序的持有清单(`slot` 报文体据此翻译)。 */
  itemIdsOf(userId: string): number[];
}

/**
 * ★ WS-FND-266:**背包容量读口**(`BOUNTY_BOARD` 的 `TURN_IN` 预检「放不放得下报酬」用)。
 *
 * 与 `ItemReadPort` 并排而不是塞进它:读口只管「这个人有什么」,这里问的是「这个人最多装多少」——
 * 两件事的出处不同(后者是 `RoomRuntime.carryCapacityOf`,与容量闸同源,本文件第 4900 行附近)。
 * 同样用结构化类型接线:`actions/types.ts` 不动,处理器侧用 `Partial<CarryCapacityPort>` 窄化,
 * 缺口时走 `NOT_IMPLEMENTED`(链路没接好),不猜一个容量。
 */
export interface CarryCapacityPort {
  /** 某玩家的背包件数上限(与容量闸同一出处)。 */
  carryCapacityOf(userId: string): number;
}

type CraftCapacity = 'fits' | 'overflow' | 'not-applicable' | 'baseline-unknown';

/** Server-only CRAFT read bound to the actor of this dispatch. */
export interface CraftCapacityReadPort {
  inspectCraftCapacity(materials: readonly InventoryOp[], outputCount: number,
    holdNativeExactCraftOnDoubleOverflow?: true): CraftCapacity;
}

/** Server-only original #227/#508 known failed-use refund refusal. */
export interface NativeToastWaterGunLossReadPort {
  readExactNativeExtinguishedToastWaterGunLoss():boolean;
}

/** Original #733 only: exact old out-of-range, known refund overflow. */
export interface NativeFeatherRangeLossReadPort {
  readExactNativeFeatherRangeLoss(targetId:string):string|null;
}

/** Original #734 only: exact old duplicate, known refund overflow. */
export interface NativeBoboDuplicateOfferingLossReadPort {
  readExactNativeBoboDuplicateOfferingLoss():string|null;
}

/** Original #734 only: exact old no-matching-altar range, known refund overflow. */
export interface NativeBoboAltarRangeLossReadPort {
  readExactNativeBoboAltarRangeLoss():string|null;
}

type CraftInventoryScope = {
  /** undefined: not yet read; null: unavailable or the action has ended. */
  persisted: number | null | undefined;
};

const ASSET_LEDGER_EXPORT = Symbol('assetLedgerExport');

type LedgerRestoreKind = PlayerLedgerObservation['kind'] | 'no-db' | 'retained-local' | 'read-error';

// Evidence from the original transport seat, not an entitlement to a gift.
type OrdinaryNativeAssetBag = {
  readonly isCurrent: () => boolean;
  emptied: boolean;
  travelAtLeave?: Readonly<{ rawSeatUse: symbol; read: () => 4 | null }>;
};
type RawTravelLeave = Readonly<{ seat: MemberSession; rawSeatUse: symbol }>;
/** The actual selected native player materialization and terminal readback.
 * This is a private issuer record, never a caller-authored success callback. */
type OriginalOwn711PlayerCutProof=Readonly<{raw:SqlConnection;token:object;section:string;
  operation:'capture'|'resume';current(phase:'active'|'terminal'):boolean}>;
const own711PlayerCuts=new WeakMap<RoomRuntime,OriginalOwn711PlayerCutProof>();
type Own711AssetInputProof=Readonly<{room:RoomRuntime;world:object;raw:SqlConnection;token:object|undefined;
  row:PlayerSnapshotRow;current(phase:'idle'|'active'):boolean}>;
const own711AssetInputs=new WeakMap<object,Own711AssetInputProof>();
const own711AssetLedgerMaps=new WeakMap<object,Own711AssetInputProof>();
const own711PlayerRestoreCalls=new WeakMap<RoomRuntime,Readonly<{world:object;raw:SqlConnection;token:object;actor:string;profile:object;current():boolean}>>();
const own711TerminalSnapshotRows=new WeakMap<object,Readonly<{token:object;raw:SqlConnection;room:RoomRuntime;current():boolean}>>();
type Own711AcquisitionPhase='idle'|'active';
type Own711AcquisitionHot=Readonly<{counts:ReadonlyMap<number,number>;total:number;current(phase:Own711AcquisitionPhase):boolean}>;
type Own711AcquisitionPermit={
  room:RoomRuntime;raw:SqlConnection;actor:string;capacity:number;map:Map<number,number>;before:Own711AcquisitionHot;
  current(phase:Own711AcquisitionPhase):boolean;stage:'ready'|'entered'|'passed'|'refused'|'slotted'|'published';
};
type Own711AcquisitionWorkPermit=Own711AcquisitionPermit&{
  world:object;permit:object;input:OriginalOwn711AcquireAct;target:OriginalOwn711WorldOffer;
};
type Own711AcquisitionStarterPermit=Own711AcquisitionPermit&{
  expected:ReadonlyMap<number,number>;member:MemberSession;plan:StartingInventoryPlan;grantedAt:number;
};
const own711AcquisitionPermits=new WeakMap<object,Own711AcquisitionWorkPermit>();
const own711AcquisitionInputs=new WeakMap<object,Own711AcquisitionWorkPermit>();
const own711StarterPermits=new WeakMap<object,Own711AcquisitionStarterPermit>();
const own711StarterInputOwners=new WeakSet<MemberSession>();
function own711SameCountMap(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>):boolean{
  return a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
}
function own711SelectedWorkOp(op:OriginalOwn711AcquireAct['op']):Readonly<{
  eco:'rope'|'gather-pine'|'sword'|'drop-sword'|'take-sword';
  action:RoomAction;output?:number;purpose?:'craft'|'gather'|'pickup';net:number;
}>{
  switch(op){
    case 'craft-rope': return {eco:'rope',action:RoomAction.CRAFT,output:160,purpose:ItemSourcePurpose.CRAFT,net:-1};
    case 'gather-pine': return {eco:'gather-pine',action:RoomAction.GATHER,output:101,purpose:ItemSourcePurpose.GATHER,net:1};
    case 'craft-sword': return {eco:'sword',action:RoomAction.CRAFT,output:711,purpose:ItemSourcePurpose.CRAFT,net:-4};
    case 'drop-sword': return {eco:'drop-sword',action:RoomAction.DROP_ITEM,net:-1};
    case 'pickup-sword': return {eco:'take-sword',action:RoomAction.PICKUP_ITEM,output:711,purpose:ItemSourcePurpose.PICKUP,net:1};
  }
}

export function isActualOriginalOwn711ColdPlayerSection(room:RoomRuntime,raw:SqlConnection,token:object,section:string):boolean{
  const p=own711PlayerCuts.get(room);
  return !!p&&p.raw===raw&&p.token===token&&p.section===section&&p.operation==='resume'&&p.current('active');
}
export function isActualOriginalOwn711CapturedPlayerSection(room:RoomRuntime,raw:SqlConnection,token:object,section:string):boolean{
  const p=own711PlayerCuts.get(room);
  return !!p&&p.raw===raw&&p.token===token&&p.section===section&&p.operation==='capture'&&p.current('active');
}
export function isActualOriginalOwn711TerminalPlayerCurrent(room:RoomRuntime,raw:SqlConnection,section:string):boolean{
  const p=own711PlayerCuts.get(room);
  return !!p&&p.raw===raw&&p.section===section&&p.operation==='capture'&&p.current('terminal');
}

type OrdinaryStarterRead = {
  readonly generation: number;
  readonly knownDepartureBagBasis: boolean;
  uncertain: boolean;
  assetBag?: OrdinaryNativeAssetBag;
};
type OriginalTownStorageWarm=Readonly<{bag:Map<number,number>|undefined;counter:number|undefined;
  counts:ReadonlyMap<number,number>;rawCounts:ReadonlyMap<number,number>;total:number}>;
type OriginalTownStorageHold=Readonly<{source:string;storageId:string;
  request:Extract<OriginalTownOwnStorageRequest,{op:'STORE'|'TAKE'}>;
  proveDetached():boolean;sameGraceSeat(now:number):boolean;
  retainExactEmptyPairAtPrune():boolean;
  retainedEmptyPairForFreshJoin():'none'|'ready'|'held';
  recover():Readonly<{state:'committed'|'not-written';drawer:OriginalTownStorageWire;empty:boolean}>|null}>;
type OriginalTownStorageInventoryTail=Readonly<{
  inventory:Readonly<{items:Record<number,number>;capacity:number;names?:Record<number,string>}>;
  proof:Readonly<{version:typeof TOWN_OWN_STORAGE.version;owner:string;ref:string;revision:string}>;
}>;
const nativeTownStorageInventoryOutcomes=new WeakMap<object,Readonly<{room:RoomRuntime;actor:string;
  tail:OriginalTownStorageInventoryTail;current:()=>boolean}>>();
/** Read-only current proof of the exact privately issued positive result. */
export function provesOriginalTownStorageInventory(room:unknown,actor:string,outcome:unknown):boolean{
  if(outcome===null||typeof outcome!=='object')return false;
  const found=nativeTownStorageInventoryOutcomes.get(outcome);if(found===undefined)return false;
  try{return found.room===room&&found.actor===actor&&found.current();}catch{return false;}
}
/** Only consumes the exact prior positively issued Room action once. */
export function takeOriginalTownStorageInventory(room:unknown,actor:string,outcome:unknown):OriginalTownStorageInventoryTail|null{
  if(outcome===null||typeof outcome!=='object')return null;
  const found=nativeTownStorageInventoryOutcomes.get(outcome);if(found===undefined)return null;
  nativeTownStorageInventoryOutcomes.delete(outcome);
  try{return found.room===room&&found.actor===actor&&found.current()?found.tail:null;}
  catch{return null;}
}
type DepartedOrdinaryPersonalLedger = Readonly<{
  seat: MemberSession;
  starter: OrdinaryStarterRead;
  counts: Map<number, number> | undefined;
  total: number | undefined;
  knownZero: boolean;
  purging: boolean;
}>;
const unconfirmedStarterLedger = (kind: LedgerRestoreKind): boolean =>
  kind === 'read-error' || kind === 'unreadable' || kind === 'tolerated-empty';

type OrdinaryTerrainRoomMount = {
  host: NativeWorld;
  db: DbLike | null;
  checkSavedTerrain: ((grid: NativeWorld['grid']) => boolean) | null;
  lastGeneration: string | null;
};
const ordinaryTerrainRooms = new WeakMap<RoomRuntime, OrdinaryTerrainRoomMount>();

/** Explicit original play assembly only; this is not membership or reset authorization. */
export function bindOriginalOrdinaryTerrainGenerationRoom(room: RoomRuntime, host: NativeWorld, db: DbLike | null,
  checkSavedTerrain: OrdinaryTerrainRoomMount['checkSavedTerrain']): void {
  if (Object.getPrototypeOf(room) !== RoomRuntime.prototype || !isNativeWorld(host) ||
      !hasExactNativeWorldPrototype(host) || room.id !== 'play' || host.roomId !== room.id ||
      room.db !== db || room.worldSaveHost !== host || host.sizeCells !== 512 ||
      (db === null) !== (checkSavedTerrain === null) || ordinaryTerrainRooms.has(room)) return;
  ordinaryTerrainRooms.set(room, { host, db, checkSavedTerrain, lastGeneration: null });
}

const nativeV1PickupRooms = new WeakMap<RoomRuntime, { host: NativeWorld; db: SqliteDb }>();
// Pure publication eligibility, never an action or room-custody decision.
const ordinaryValleyCrabRole=(role:RoomRole):boolean=>
  role===RoomRole.OWNER||role===RoomRole.ADMIN||role===RoomRole.MEMBER;

type OrdinaryFinaleTownStage = 'origin' | 'return';
type OrdinaryFinaleTownSpot = Readonly<{ x: number; y: number; inRegion(x: number, y: number): boolean }>;
type OrdinaryFinaleTownPin = Readonly<{
  host: NativeWorld;
  db: SqliteDb;
  connection: ReturnType<SqliteDb['connection']>;
  file: string;
  grid: NativeWorld['grid'];
  sites: Readonly<Record<OrdinaryFinaleTownStage, OrdinaryFinaleTownSpot>>;
  issued: Set<string>;
  returned: Set<string>;
}>;
const ordinaryFinaleTownRooms = new WeakMap<RoomRuntime, OrdinaryFinaleTownPin>();

/** Optional observation of two original talks, bound only by the ordinary file assembly. */
export function bindOrdinaryV1FinaleTownReturn(room: RoomRuntime, file: string,
  sites: OrdinaryFinaleTownPin['sites']): void {
  const native = nativeV1PickupRooms.get(room);
  if (native === undefined || !isOrdinaryFinaleTownRoomId(room.id) || ordinaryFinaleTownRooms.has(room) ||
      !sites.origin.inRegion(sites.origin.x, sites.origin.y) || !sites.return.inRegion(sites.return.x, sites.return.y)) return;
  const connection = native.db.connection();
  if (!ordinaryFinaleTownNativeUsers(connection, file, false)) return;
  ordinaryFinaleTownRooms.set(room, {
    ...native, connection, file, grid: native.host.grid, sites,
    issued: new Set(), returned: new Set(),
  });
}

/** The actual ordinary assembly binds this refusal-only read, not a pickup grant. */
export function bindOrdinaryV1PickupFullRead(room: RoomRuntime, host: NativeWorld, db: SqliteDb): void {
  // This binding is native-only. Do not fall through to the old unbound route on missing provenance.
  if (!isNativeWorld(host)) throw Error('Native pickup host unavailable');
  if (!nativeV1PickupRooms.has(room)) nativeV1PickupRooms.set(room, { host, db });
}

type JoinAuditRecord = {
  userId: string;
  members: boolean;
  state: boolean;
  world: 'ok' | 'missing' | 'unknown';
  /** 本次新入席的背包读取结果，只是诊断，不是实时库存或写权。 */
  ledgerRead?: Exclude<LedgerRestoreKind, 'no-db'> | 'verified-loaded';
};

/**
 * 第 8 项「总量 ← 明细」重算时,明细**是从哪来的**(诊断与判据用;见
 * `RoomRuntime.inventoryDetailSource`)。
 *
 * ```
 * 'host' = 世界源提供了明细(它以世界侧权威为准)
 * 'room' = 宿主没有明细(生产实现恒 null)⇒ 退回**本房间按件账**(与总量账同一批 ops)
 * 'none' = 两个来源都没有 ⇒ **不重算**(fail-closed,不编造 0)
 * ```
 */
export type InventoryDetailSource = 'host' | 'room' | 'none';

/**
 * ★ WS-FND-155:起始背包的**发放回执**(可观测面;`RoomRuntime.lastStartingInventory`)。
 *
 * 三态**不许合并**(合并就是「把不确定说成确定」):
 * ```text
 * GRANTED  真的写进账了(件数 / 截断都在下面两份清单里)
 * SKIPPED  没发,而且说得出为什么:已经发过 / 权威账里已有东西
 * FAILED   本该发,计划被拒(容量非法 / 表内容非法)⇒ **一个数都没动**
 * ```
 * `rolledBack: true` = 发过又被「入场失败」撤回(`granted` 原样保留 ——
 * 那条记录说的是「当时打算发什么」,不是「现在账里有什么」)。
 *
 * 放在这里(而不是 `net/actions/**`)的理由:发放**只发生在入场段**
 * (`join` 与重连分支),它不是可被客户端触发的动作 —— 本仓「动作 = 一条 `RoomAction`」
 * 的台账(WS-FND-18 / WS-FND-95)因此不受影响。
 */
export interface StartingInventoryReport {
  readonly userId: string;
  readonly verdict: 'GRANTED' | 'SKIPPED' | 'FAILED';
  /** 真的进了账的那几件(容量不够时末项可能是部分的)。 */
  readonly granted: readonly StartingInventoryEntry[];
  /** 因容量被丢掉的那几件(如实列出:回执与断言都读它)。 */
  readonly truncated: readonly StartingInventoryEntry[];
  /** `granted` 的件数合计(账面上**新增**的件数)。 */
  readonly total: number;
  /** 这次用的容量(`carryCapacityOf` 的返回值,不是本文件猜的数)。 */
  readonly capacity: number;
  readonly reason: string;
  readonly rolledBack: boolean;
}

/** 本次同步发放的私有撤回依据；与最近一次展示回执、历史领取标记无关。 */
interface StartingInventoryAttempt {
  readonly userId: string;
  hasVisitLedger?: boolean;
  readonly isCurrent: () => boolean;
  applied: {
    readonly report: StartingInventoryReport;
    readonly bag: Map<number, number>;
    readonly expected: readonly (readonly [number, number])[];
    readonly reverse: readonly InventoryOp[];
    totalProjected: boolean;
    claim: 'not-attempted' | 'occupied' | 'unknown' | 'confirmed';
    claimMemoAdded: boolean;
    grantMemoAdded: boolean;
  } | null;
  rollbackResult?: StartingInventoryRollback;
}

/** Server composition only. Never read an arrival from the transport join payload. */
export interface TrustedVisitLanding {
  readonly actorId: string;
  /** Only the server's mounted character writer supplies this. null = first visit. */
  readonly profileRoom?: string | null;
  readonly holdUncertainGrant?: () => void;
  readonly x: number;
  readonly y: number;
  readonly check: (phase: 'empty' | 'placed' | 'saving' | 'written') => boolean;
}

type StartingInventoryRollback =
  | { readonly kind: 'not-applied' }
  | { readonly kind: 'unconfirmed'; readonly reason: string }
  | { readonly kind: 'claim-unconfirmed'; readonly report: StartingInventoryReport; readonly reason: string }
  | { readonly kind: 'confirmed'; readonly report: StartingInventoryReport };

/**
 * ★ WS-FND-182:一步地形下行的结果。
 *
 * 两个字段各有单一职责(别合并成一个 `Uint8Array`):
 * ```text
 * frames   要发的帧(已经是按 TERRAIN_CHUNKS_PER_FRAME 切好的自包含帧)
 *          空数组 = "没有任何块变了" ⇒ 调用方一个字节都别发(节流的第一层)
 * versions 这一轮结束后的**当前**块版本表(key = "cx,cy")⇒ 调用方据此推进
 *          自己的基线。它**不等于**"刚发了哪些块",而是"发完之后世界上是什么版本"
 *          —— 两者混用会让"新块在编码之后又被改了一次"永久漏发。
 * ```
 */
export interface TerrainDelta {
  frames: Uint8Array[];
  versions: Record<string, number>;
}

/**
 * 单个房间的运行时。**不 import colyseus** —— colyseus 的 Room 只是薄装配层
 * (`room.colyseus.ts`),把它的 onTick/onJoin 转发到这里的方法。
 */
const swordRoomOwners = new WeakSet<SqliteDb>();

export class RoomRuntime {
  readonly id: string;
  readonly ownerId: string;
  readonly clock: Clock;
  state: RoomState;
  status: RoomStatus = RoomStatus.OPEN;
  accessMode: AccessMode;
  passwordHash: string | null;
  maxPlayers: number;
  /**
   * 派对模式。★ 2026-11-18(第五轮 P3):**唯一写者是 `state.meta.partyMode`**。
   *
   * ## 修前:两处维护,其中一处只写不读
   *
   * 此前这里是一个并列字段 `partyMode: PartyMode = PartyMode.NONE`,由
   * `setPartyModeBy` 和 `state.meta.partyMode` **各写一次**:
   * ```
   * this.partyMode = mode;                                   ← 内存副本
   * this.state.meta.partyMode = Object.values(PartyMode).indexOf(mode);  ← 线快照
   * ```
   * 实测:`rt.partyMode` 的**生产读者 = 0**(只有测试读它)⇒ 一份没人读的第二份状态,
   * 迟早与快照漂移(而漂移时没有任何断言会红 —— 它本来就没读者)。
   *
   * ## 现在:解码读法(单一存储)
   *
   * 存储只有 `state.meta.partyMode`(枚举**下标**,因为线协议要 U8);
   * 本访问器按 `Object.values(PartyMode)` 还原 —— 与 `setPartyModeBy` 编码用的是
   * **同一张值表**,故 encode/decode 不可能对不上。越界下标(坏快照)⇒ `NONE`,
   * 与 `START_PARTY` 那边「下标不是任何合法模式 ⇒ 拒」同一取向。
   *
   * ⚠️ `get` 而不是方法:既有调用点(`rt.partyMode`)与 `tests/WS-07` 的断言
   * 都按**字段**读它,改成方法会在调用点静默变成「函数对象」。
   */
  get partyMode(): PartyMode {
    const table = Object.values(PartyMode);
    return table[this.state.meta.partyMode] ?? PartyMode.NONE;
  }
  readonly ac: AntiCheatRoom;
  /**
   * ★ WS-FND-172(接线):上一次 `ac.tick` 时读到的**实测墙钟**(`clock.nowMs()`)。
   * `null` = 还没走过一帧(首帧没有差值可算)。
   *
   * 只在 `status === OPEN` 的那一支里推进 ⇒ 休眠期间它**冻结**,
   * 唤醒后首个差值就是整段休眠时长(由 `AC_FRAME_GAP_MAX_MS` 拦下)。
   */
  private lastAcFrameMs: number | null = null;
  /** 最近一个速度窗口内收下的帧间隔(毫秒,最多 `SPEED_WINDOW_TICKS` 个);分母喂它们的平均值(WS-FND-915)。 */
  private readonly acFrameGaps: number[] = [];
  /**
   * 广播循环配置的帧长(毫秒),帧间隔平均值的下限(WS-FND-915)。由 `startWsServer` 交进来;
   * 0 = 没有广播循环(直接驱动房间的判据与夹具),不设下限。
   */
  broadcastFrameMs = 0;
  setBroadcastFrameMs(frameMs: number): void {
    if (Number.isFinite(frameMs) && frameMs > 0) this.broadcastFrameMs = frameMs;
  }
  /**
   * ★ WS-FND-172(接线):被**丢弃**的帧间隔差值次数(首帧不计)。
   *
   * 丢弃 = 「区间不合法(超 `AC_FRAME_GAP_MAX_MS` / 为负)或窗口平均为 0 ⇒ 不喂给窗口分母」。
   * 它必须可读:否则「休眠唤醒后分母被稀释」这件事会表现成「什么都没发生」——
   * 而稀释正是接线要防的那件事(见 `AC_FRAME_GAP_MAX_MS` 的注释)。
   */
  acFrameGapDiscarded = 0;
  readonly members = new Map<string, MemberSession>();
  /** 上次「有人活动」的时刻。 */
  lastActivityMs: number;
  /** SQLite 仓储(可注入;null = 纯内存模式,不进库)。 */
  readonly db: DbLike | null;
  /**
   * 世界存档源(可注入;null = 本房间没有模拟层,只落 world_tick)。
   *
   * 弱点可见:`null` 时 HP 与生物 mem **不会落盘**。这个事实由
   * `lastSaveReport` 暴露出来,而不是让调用方以为「已经存过了」。
   */
  worldSaveHost: WorldSaveHost | null = null;
  private originalOrchardJoin:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;root:object|null;
    file:OriginalOrchardPrivateFile;world:NativeWorld}>|null=null;
  #originalOwn711Constructed=true;
  private originalOrchardStepping=false;
  private originalSaltBeaconJoin:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;root:object|null;
    file:OriginalSaltOwnBeaconFile;world:NativeWorld}>|null=null;
  private originalSaltBeaconStepping=false;
  private originalSaltBeaconMoving=false;
  private originalCloudEmptyKitJoin:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;root:object|null;
    file:OriginalCloudOwnEmptyKitFile;world:NativeWorld}>|null=null;
  private originalCloudEmptyKitStepping=false;
  private originalCloudEmptyKitMoving=false;
  #archiveCaseRelayJoin:Readonly<{root:object;world:NativeWorld;kind:'admit'|'resume';landing:TrustedVisitLanding;previous:Uint8Array|null}>|null=null;
  #archiveCaseRelayMoving=false;
  #archiveCaseRelayStepping=false;
  #dawnTwoWaterlinesJoin:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;root:DawnTwoWaterlinesRoot;
    file:DawnTwoWaterlinesFile;world:NativeWorld}>|null=null;
  #dawnTwoWaterlinesMoving=false;
  #dawnTwoWaterlinesStepping=false;
  #dawnWestRoundtripJoin:Readonly<{root:object;kind:'resume'|'stage';landing:TrustedVisitLanding;
    previous:Uint8Array|null;world:NativeWorld}>|null=null;
  #dawnCreekOrchardJoin:Readonly<{root:object;kind:'resume'|'stage';landing:TrustedVisitLanding;
    previous:Uint8Array|null;world:NativeWorld}>|null=null;
  #dawnCreekKilnArchiveJoin:Readonly<{root:object;kind:'admit'|'resume'|'stage';landing:TrustedVisitLanding;
    previous:Uint8Array|null;world:NativeWorld}>|null=null;
  #dawnCreekKilnArchiveMoving=false;
  #dawnCreekKilnArchiveStepping=false;
  #dawnCreekKilnArchiveCheckpointing=false;
  #dawnCreekOrchardSugarJoin:Readonly<{root:object;kind:'admit'|'resume'|'stage';landing:TrustedVisitLanding;
    previous:Uint8Array|null;world:NativeWorld}>|null=null;
  #dawnCreekOrchardSugarMoving=false;
  #dawnCreekOrchardSugarStepping=false;
  #dawnCreekOrchardSugarCheckpointing=false;
  #nineRegionBound=false;
  #nineRegionJoining:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;current():boolean}>|null=null;
  #nineRegionMoving=false;
  #nineRegionStepping=false;
  #nineRegionCheckpointing=false;
  private originalNightRackShiftJoin:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;root:object|null;
    file:OriginalNightOwnRackShiftFile;world:NativeWorld}>|null=null;
  private originalNightRackShiftStepping=false;
  private originalNightRackShiftMoving=false;
  #sugarOwnLocalJoin:Readonly<{root:SugarOwnLocalRoot;world:NativeWorld;landing:TrustedVisitLanding;previous:Uint8Array|null}>|null=null;
  #sugarOwnLocalMoving=false;
  #sugarOwnLocalStepping=false;
  #sugarOwnLocalCheckpointing=false;
  #windShiftOrderJoin:Readonly<{landing:TrustedVisitLanding;previous:Uint8Array|null;root:OriginalWindShiftOrderRoot;
    file:OriginalWindShiftOrderFile;world:NativeWorld;op:'admit'|'resume'}>|null=null;
  #windShiftOrderMoving=false;
  #windShiftOrderStepping=false;
  // Only the real selected fresh no-starter admission records this actual
  // original empty local bag pair. Never infer it from a missing Map/total.
  private readonly own711InitialEmptySeats=new WeakMap<MemberSession,Readonly<{
    generation:number;counts:Map<number,number>;source:OrdinaryStarterRead;
  }>>();
  private privateRegionalFrameFence:{
    readonly db:SqliteDb;readonly world:NativeWorld;readonly raw:ReturnType<SqliteDb['connection']>;
    readonly current:()=>boolean;readonly hold:()=>void;readonly currentBambooActor?:()=>string|null;held:boolean;
  }|null=null;
  /**
   * ★ 2026-11-26(w85):**出生原点**(格)。由装配层按 `deps.design` 传进来。
   *
   * 缺省 `{0,0}` ⇒ `spawnPoint()` 的结果与改前**逐字相同**
   * (`0.5 + n*1.5`)。设计过的世界里营地在 (96,96),不偏移就会出生在海里。
   */
  spawnOrigin: { x: number; y: number } = { x: 0, y: 0 };
  /** 上一次落盘的实际计数;null = 从未落盘。供测试与诊断断言。 */
  lastSaveReport: {
    tick: number;
    hpSaved: number;
    hpSkipped: number;
    memRow: number;
    /* ★ WS-FND-163(A4):背包账那一段的落地数。老宿主 / 空账 ⇒ 记 0
       (报告里这三个键**恒定出现**,读的人不必先判 undefined)。 */
    ledgerSaved: number;
    /** 本次跳过的背包数。整房成功不能证明这些人的进度已随背包写入。 */
    ledgerSkipped: number;
    ledgerDropped: number;
    /* ★ WS-FND-165(B1):房间系统台账那一段(结算幂等键集 + 房内第几天)。
       `systemsKeys` 是**真正落库**的键数 —— 「这一次到底把幂等账写进去没有」
       由此可断言,不必靠读的人相信它写了(老宿主 ⇒ 记 0,与上面同一处置)。 */
    systemsRow: number;
    systemsKeys: number;
    systemsDropped: number;
  } | null = null;

  /* ══════════ ★ 自动存档的可观测面(owner 裁定:像 Minecraft 一样自动保存)══════════
   *
   * 这几个格**不是第二份真值**:真值仍在库(`users.hp` / `rooms.mob_mem_json`),
   * 它们只回答「上一次存档什么时候发生、成了几次、失败过没有」——
   * 也就是「丢了档的话,能不能当场看出来」。修前这三个问题**没有任何答案**:
   * 落盘只在 `step()` 里被顺手调一下,成没成只体现在 `lastSaveReport`
   * (而它答的是「写了几条」,不是「写没写成」)。
   */

  /** 最近一次**成功**存档的时刻(注入时钟);null = 从未存过。 */
  lastSaveAt: number | null = null;
  /** 成功存档的**累计次数**(幂等重存也算一次 —— 数据不变,见 `saveWorldNow`)。 */
  saveCount = 0;
  /** 存档失败的累计次数(与 `lastSaveError` 成对读)。 */
  saveFailCount = 0;
  /**
   * 最近一次存档失败的错因;null = 无失败。
   *
   * ⚠️ 失败**不抛**也**不清空**旧存档:库还留着上一版,而这件事必须被看见
   * (`console` 之外还有 `saveErrors` 环形日志 + 这个字段)。
   */
  lastSaveError: string | null = null;
  /** 触发最近一次存档的**原因**(周期 / 离场 / 销毁 / 重置)。 */
  lastSaveReason: AutosaveReason | null = null;
  /** 存档失败日志(环形,最多 `SAVE_ERROR_LOG_MAX` 条)。 */
  readonly saveErrors: { at: number; reason: AutosaveReason; message: string }[] = [];
  /**
   * 上一次**跳过**存档的原因(`no-db` / `no-host`);null = 最近一次没有跳过。
   *
   * 与 `lastSaveError` 互斥且分工明确:跳过是「本来就没得存」(纯内存模式 /
   * 本房间没有模拟层),失败是「该存没存成」。把两者混成一个字段会让
   * 「测试里的内存模式」看起来像「生产在丢档」。
   */
  lastSaveSkipReason: 'no-db' | 'no-host' | null = null;
  /**
   * 墙钟轨的水位(= 最近一次存档时刻;构造时 = 建房时刻)。
   *
   * 与 `lastSaveAt` 分开的理由:`lastSaveAt` 是**对外**的读数(可被手动改),
   * 而这条是调度用的内部水位 —— 让它俩共用一个字段等于把调度状态暴露成公开 API。
   */
  private lastAutosaveAtMs: number;

  /* ── ★ WS-FND-163(A1):`room_events` 有界保留的周期轨(可观测面)──────────
   *
   * 与存档那一族同一纪律:真值仍在库里(`room_events` 的行数),
   * 这里只回答「上一次收是什么时候、收掉几条、失败过没有」——
   * 修前这三个问题**没有答案**(trim 只在写入路径上发生,而只读房压根不写)。
   */
  /** 事件保留轨的水位(= 上一次 trim 时刻;构造时 = 建房时刻)。 */
  private lastEventTrimAtMs: number;
  /** 最近一次事件保留的结果;`null` = 从未跑过。 */
  lastEventTrim: { at: number; removed: number } | null = null;
  /** 成功跑过的事件保留次数(与 `lastEventTrim` 成对读)。 */
  eventTrimCount = 0;
  /**
   * 最近一次事件保留的错因;`null` = 没有失败。
   *
   * ⚠️ 与存档失败同一取舍:trim 失败**不抛**(一次 DELETE 失败不该掀掉整帧),
   * 但**不静默** —— 否则「审计流水不再回收」会表现成「没有任何事情发生」。
   */
  lastEventTrimError: string | null = null;

  /**
   * ★ P1(2026-11-21)自动存档双轨倒置修点:上一次**尝试**存档的房间帧号
   * (`-1` = 还没试过)。退避窗口就是按它算的帧差。
   */
  private lastSaveAttemptTick = -1;
  /**
   * ★ P1(2026-11-21)退避窗口(帧):一次失败之后要等这么多帧才允许再试,
   * 每次继续失败翻倍、封顶 `AUTOSAVE_BACKOFF_MAX_FRAMES`,**成功即归零**。
   * 修前没有这一项 ⇒ 失败后每帧都重试(每秒一次,永不退避)。
   */
  private autosaveBackoffFrames = 0;
  /**
   * ★ P1(2026-11-21)**在途**标志:一次存档正在写库时不允许再进一次。
   *
   * 闸在 `autosaveDue()` 与 `saveWorldNow()` 上各判一次:前者避免「同一帧被两个
   * 触发源各推一次」,后者兜住重入(宿主回调里再碰存档)。判据读 `autosaveState()`。
   */
  private autosaveInFlight = false;
  /**
   * 上一次读档恢复:`restoreFromProfile` 返回的**生效玩家数**;null = 从未尝试。
   *
   * 与 `lastSaveReport` 同一处置:把「做了没有、生效几条」**显式暴露**,
   * 而不是让调用方以为「已经恢复过了」。
   */
  lastRestoreApplied: number | null = null;
  /**
   * 上一次读档失败的**原因**;null = 无失败。
   *
   * ⚠️ 只记**真失败**(存档存在但解不开 —— 协议版本变了 / 字节截断),
   * **不记**「没有存档」(那是常态,不是错误)。
   * ⇒ 这个区分是刻意的:两类混在一起会让「读坏了」看起来像「首次进入」。
   */
  lastRestoreError: string | null = null;

  /**
   * ★ WS-FND-131(P2 移除侧):最近一次「世界侧移除」是否**真的落地**;
   * `null` = 从未尝试过移除(与 `lastRestoreApplied` 同一处置)。
   *
   * ```
   * true   世界侧确实移除了(或本来就没有世界源 —— 没有残留可留)
   * false  两次尝试都抛 ⇒ 已进 `pendingWorldRemovals`,下一帧重试
   * ```
   * 缺陷形态见 `removeFromWorld()`:修前 `host.removePlayer` 排在最后且无 try,
   * 抛了就整条 `leave()` 被吞、`members` 已删 ⇒ 世界侧**没有任何重试点**,
   * 而外部**看不出**这次移除失败了。
   */
  lastRemoveApplied: boolean | null = null;
  /** 最近一次世界侧/反作弊清理的错因;null = 无错。 */
  lastRemoveError: string | null = null;
  /**
   * 世界侧移除失败、等待下一帧重试的 userId ⇒ **该席位当时的入场世代**(见
   * `retryPendingWorldRemovals` / `memberGens`)。
   *
   * ★ P1(2026-11-21)世代修点:修前是 `Set<string>`(只有 userId)。同一个 id 在
   * 下一帧重试**之前**重进时,重试会把**刚重进的那具刚体**删掉;而 join 不删这条、
   * `auditJoin` 只在入场那一刻跑 ⇒ 「房里有他 / 世界没他」**没有任何告警**。
   * 现在条目带世代:重进时先清本人待删并留证(`removalConflicts`),重试时再核一次。
   */
  private readonly pendingWorldRemovals = new Map<string, { epoch: number; tick: number }>();
  /** 每个席位的**入场世代**(`join` 发号;`clearSeatTraces` 删除)。 */
  private readonly memberGens = new Map<string, number>();
  /** 世代发号器(只增,不复用 —— 复用会让「上一代」与「这一代」重新相等)。 */
  private memberGenSeq = 0;
  /**
   * 世界侧移除的证据台账(**有界**;`lastRemoveApplied` 只是它最后一条的投影)。
   *
   * ★ P2(2026-11-21)并发修点:修前只有单槽 `lastRemoveApplied` / `lastRemoveError`,
   * N 个人并发离开之后只剩最后一份 —— 前面几个人失败得静悄悄。
   */
  readonly removeLog: {
    at: number; tick: number; userId: string; applied: boolean; error: string | null;
  }[] = [];
  /**
   * 「待重试移除」与「重进」撞车的台账(**有界**)。
   *
   * `worldMismatch` = 入场那次三方校验里 `world !== 'ok'`,也就是「房里有他、
   * 世界侧却查不到」—— 修前这种态**连一个字段都没有**(只能靠人读代码推)。
   */
  removalConflicts: {
    at: number; tick: number; userId: string; kind: 'rejoined' | 'epoch-stale';
    epoch: number; worldMismatch: boolean;
  }[] = [];

  /**
   * ★ WS-FND-131(P1):最近一次入场的**三方交叉校验**结果;null = 还没入场过。
   *
   * `world` 是**三态**:`unknown` = 该世界源没有 `playerPosition` 读口
   * (不冒充 ok,见 `auditJoin`)。
   */
  lastJoinAudit: JoinAuditRecord | null = null;
  /**
   * 入场审计的**有界**台账(`lastJoinAudit` 只是它最后一条)。
   *
   * ★ P2(2026-11-21)并发修点:修前只有单槽 —— N 个人并发入场时,除了最后进来的
   * 那一个,其余人的三方校验结果**一条都不留**。判据:`joinAudits.length` 必须等于
   * 并发入场人数,而不是 1。
   */
  readonly joinAudits: JoinAuditRecord[] = [];
  /** 每 tick 累计的违规,由外层写 room_events。 */
  private pendingViolations: Violation[] = [];
  /** Scoped server object identities only, never client input or a player's cached balance. */
  private readonly craftInventoryInputs = new WeakMap<object, { actorId: string; persisted: number }>();
  /** Only fresh server-created action envelopes are admitted; never a field read off the wire. */
  private readonly storefrontAdmissions = new WeakMap<ActionPayload, { actorId: string; current: () => boolean }>();

  /* ══════════ ★ WS-FND-123:boss 投影 / 派对记账打通 / 播报下发 ══════════
   *
   * 这四组状态全部是**可观测量**(计数或最近一次的副本),不是第二份真值:
   * 真值仍在世界(`bossRaid` / `partyContest`)与 `actions/start_party.ts` 的
   * `PartyRecord` 里。这里的每一格都由下面那几个方法从真值搬运而来。
   */

  /** 累计投影过的 boss 实体帧数(证明 `upsertBoss` 每帧真的被调)。 */
  bossProjectionCount = 0;

  /** 世界总线订阅是否已接上(幂等;`close()` 会退订)。 */
  private worldBusAttached = false;

  /** 总线订阅的退订函数(`close()` 调;`EventBus.on` 返回它)。 */
  private worldBusOff: (() => void) | null = null;

  /** 从世界总线收到的播报(**未下发**的积压;`drainPartyBroadcasts()` 取走)。 */
  private partyBroadcastOutbox: { kind: string; text: string; atTick: number }[] = [];

  /** 累计收到的播报条数(含已取走的)。 */
  partyBroadcastTotal = 0;

  /** `START_PARTY` 真的建出记账并开出赛局的次数 / 世界开局后补建记账的次数。 */
  partyRecordStartCount = 0;
  partyRecordAdoptCount = 0;
  /** 建账失败/跳过的次数(模式键是契约外取值等),显式计数而不是静默。 */
  partyRecordSkips = 0;
  /** `endParty` 被真调用(赛局收束)的次数。 */
  partyRecordEndCount = 0;

  /**
   * HUD 倒计时的**锚点**:本局开局那一刻的世界钟秒 + 本局的身份(开局时刻,
   * 只当**身份标签**用,不当时间用)。
   *
   * 为什么需要一个锚点:模式相位只认「世界钟距开局过了多久」,而世界侧的开局
   * 时刻(`startedAtSec`)不出读口 ⇒ 房间在**第一次看见 `RUNNING`** 的帧上记下
   * 那一刻的世界钟。世界开局与房间建账在同一帧(`dispatchAction` 的
   * `startWorldPartyRun` 钩子 / `syncPartyRecord` 的补建路径),故锚点与
   * `startedAtSec` 同帧。
   */
  private partyHudAnchor: { tag: number; sec: number } | null = null;
  /**
   * 没有世界钟读数的帧数(`worldSecondsOf` 返回 `null`)。**可断言**,不静默:
   * 有世界源却没读到世界钟,是接线漏了;没有世界源(手写 host 假件)时它照涨,
   * 但那种房本来就没有赛局在跑。
   */
  partyHudNoClockFrames = 0;

  /** 世界开局 → 记账的锁:同一局只补建一次(键 = 模式键 + 裁判;世界回 IDLE 即释放)。 */
  private partyRecordLatch: string | null = null;

  /** 回执里已经送过的数据指纹(播报条数 / 结算 / 急单评级),避免每帧重复塞。 */
  private receiptSeenBroadcast = 0;
  private receiptSeenSettlement = '';
  private receiptSeenRush = '';
  /**
   * 本房**签名私钥**(32 字节随机)。从不离开服务端进程,也不进任何下行帧。
   *
   * ## 为什么"每房一把"而不是全局一把
   * 换房即换钥 ⇒ 泄漏一把只影响一个房间;而且 A 房的凭证在 B 房**签名就对不上**
   * ⇒ 跨房重放被两层同时挡住(还有 `claims.roomId` 那一层,见 `verifyRoomToken`)。
   * 注:不落库 —— 进程重启后旧凭证失效,重连需要重新签发(如实记为已知边界)。
   */
  private readonly authSecret: string;
  /**
   * **签发方声明的房主凭证**:构造房间时为本房 `ownerId` 签一张。
   *
   * 它就是「房主由谁定」的答案 —— 由**装配层**(库里的 `rooms.owner_id`,
   * 或大厅/首个入房者那次签发)决定,而不是由客户端串决定。
   * 谁能出示这张凭证,谁就是 OWNER;出示不了的人带着 `?userId=u_owner`
   * 也只是一个叫 u_owner 的字符串(旧实现正是在这里形同虚设)。
   */
  readonly ownerToken: string;
  /** 是否强制加入凭证(见 `RoomRuntimeOptions.requireJoinToken`)。 */
  readonly requireJoinToken: boolean;
  /** 休眠/唤醒次数,便于断言。 */
  sleepCount = 0;
  wakeCount = 0;

  private swordSource: { writer: SwordSourceWriter; host: NativeWorld } | null = null;
  private readonly swordSeats = new WeakSet<MemberSession>();
  private readonly swordPending = new Map<string, { current: () => boolean; chain: readonly SwordIssueDraft[] }>();

  constructor(opts: RoomRuntimeOptions, db: DbLike | null = null) {
    if (isV1SwordNativeDb(db)) {
      if (swordRoomOwners.has(db)) throw Error('Private V1 sword save already has its ordinary room writer');
      swordRoomOwners.add(db);
    }
    this.id = opts.roomId;
    this.ownerId = opts.ownerId;
    this.clock = opts.clock;
    this.db = db;
    this.accessMode = opts.accessMode ?? AccessMode.PUBLIC;
    this.passwordHash = opts.passwordHash ?? null;
    this.maxPlayers = Math.min(16, Math.max(1, opts.maxPlayers ?? 16));
    this.state = createRoomState(this.id);
    this.ac = new AntiCheatRoom();
    this.lastActivityMs = this.clock.nowMs();
    /* ★ 墙钟轨的水位从这里开始 —— 建房即「刚存过」,否则首帧就会因为
       `now - 0 >= 30s` 而误触发一次存档(开机顺序就会变成「先落盘再热闹」)。 */
    this.lastAutosaveAtMs = this.lastActivityMs;
    /* ★ WS-FND-163(A1):事件保留轨的水位同款 —— 建房即「刚收过」,
       否则首帧就会因为 `now - 0 >= 30s` 而误触发一次 trim(无害但会污染判据读数)。 */
    this.lastEventTrimAtMs = this.lastActivityMs;
    /* ── 身份鉴权(审计 P0-1):私钥 + 强制开关 + 房主凭证 ──
       顺序有要求:`authSecret` 必须先于 `ownerToken`(后者要签名),
       而两者都必须在 `this.id` / `this.clock` 之后(载荷里要 roomId 与过期时刻)。 */
    this.requireJoinToken = opts.requireJoinToken ?? false;
    this.authSecret = randomBytes(32).toString('hex');
    this.ownerToken = this.issueJoinToken(this.ownerId);
    /* 世界源从构造参注入(见 `RoomRuntimeOptions.host` 的长注释):
       缺省仍为 null,但**装配层现在有地方可传** —— 此前只能事后赋值,
       而生产里那个赋值一处都不存在。 */
    this.worldSaveHost = opts.host ?? null;
    this.spawnOrigin = opts.spawnOrigin ?? { x: 0, y: 0 };
    /* ══════════ ★ 房间落库必须是**幂等**的(task-70 实测抓到)══════════
     *
     * ## 为什么原来的 `createRoom` 无条件调用是错的
     *
     * `createRoom` 对已存在的 id **抛异常**(`repo.ts:328`)。
     * 而本构造器在**每次**装配时都调它 ⇒
     * ```
     * 服务重启(DB 里已有 room_a)
     * ⇒ assemble() ⇒ new RoomRuntime(...) ⇒ createRoom 抛「房间已存在」
     * ⇒ **装配失败** ⇒ 根本走不到读档恢复那一步
     * ```
     * ⇒ 「冷启动读档」在**架构上**不可达 —— 本任务是 task-70,
     *   而它的名字就是冷启动。实测:
     * ```
     * new RoomRuntime(opts, db) 第一次 ⇒ OK
     * new RoomRuntime(opts, db) 第二次 ⇒ ★ 抛「房间已存在:room_a」
     * assemble({db}) 第二次           ⇒ ★ 同上
     * ```
     *
     * ## 判据:构造器的职责是「**确保**房间存在」,不是「**创建**房间」
     *
     * 与 `migrate` 同一语义:能重复执行。故**先查**:
     * ```
     * 已存在 ⇒ 什么都不做(保留库里的 name/accessMode 等 ——
     *                  那些可能在别处被改过,不该被本次装配的默认值盖回)
     * 不存在 ⇒ 按原逻辑创建
     * ```
     *
     * ## ⚠️ 为什么不改 `createRoom` 成 upsert
     *
     * 它那条守卫是**故意的**:能抓到「同一个房间被建两次」这类真错
     * (实测 `tests/WS-07` 有断言依赖它抛)。把守卫改成静默 upsert
     * 会让那个错误消失 —— 而错误消失不等于问题消失。
     * ⇒ 收敛在**调用点**修,不动被依赖的守卫。
     *
     * ## 幂等后仍可变的部分(刻意不覆盖)
     *
     * `ownerId` / `name` / `maxPlayers` / `worldSeed` / 密码
     * —— 库里的现值**优先**。理由:它们是**可运行时变更**的
     * (`setPartyMode`/`setRoomStatus` 已在做同类变更),
     * 而本次装配的参多数是 `?? 默认值`,用它覆盖会把用户的改动静默抹掉。
     */
    if(this.isOriginalOwn711Room()){
      const raw=db instanceof SqliteDb?SqliteDb.prototype.connection.call(db):null;
      if(!raw||opts.roomId!=='play'||!this.requireJoinToken||!opts.host||!isNativeWorld(opts.host)||!hasExactNativeWorldPrototype(opts.host)||
          (!isOriginalOwn711InstallingRaw(raw,opts.ownerId,false)&&!isOriginalOwn711TerminalRaw(raw,opts.ownerId,false))||
          isOriginalOwn711TerminalRaw(raw,opts.ownerId,false)&&getRoom(db!,opts.roomId)===undefined)
        throw Error('原本人 #711 只可构建实际已选新房或未发布原终存房');
    }
    if (db && getRoom(db, opts.roomId) === undefined) {
      createRoom(db, {
        id: opts.roomId,
        ownerId: opts.ownerId,
        name: opts.name ?? opts.roomId,
        accessMode: this.accessMode,
        passwordHash: this.passwordHash,
        maxPlayers: this.maxPlayers,
        worldSeed: opts.worldSeed ?? 20261010,
        nowMs: this.clock.nowMs(),
      });
    }
    /* ★ WS-FND-165(B1) ①:玩家快照轨的水位 —— 建房即「刚存过」(与 `lastAutosaveAtMs`
       同一理由:否则首帧就会因为 `now - 0 >= 10s` 而误触发一次写库)。
       ② **冷启动恢复结算台账**:必须在建房之后、任何人入场之前
       (位置理由见 `restoreRoomSystems` 的 docblock)。 */
    this.lastPlayerSnapshotAtMs = this.lastActivityMs;
    /* ★ WS-FND-450:短周期落库轨的水位,建房即「刚存过」(理由同上:否则首帧就会写一次库)。 */
    this.lastLedgerTrackAtMs = this.lastActivityMs;
    if(!this.isNineRegionRoom()&&!this.isDawnCreekOrchardSugarRoom()&&!this.isDawnCreekKilnArchiveRoom()&&!this.isSugarOwnLocalRoom()&&!this.isOriginalOwnOrchardRoom()&&!this.isOriginalOwn711Room()&&!this.isOriginalOwnSaltBeaconRoom()&&!this.isOriginalOwnCloudEmptyKitRoom()&&!this.isOriginalOwnNightRackShiftRoom()&&!this.isDawnTwoWaterlinesRoom()&&!this.isOriginalArchiveCaseRelayRoom()&&!this.isOriginalWindShiftOrderRoom())this.restoreRoomSystems();
  }

  /* ══════════════ ★ WS-FND-155:起始背包(只与入场段有关)══════════════
   *
   * ## 发什么
   * `shared/constants/starting_inventory.ts#STARTING_INVENTORY`(冻结表,7 件:
   * 101×2 / 106×2 / 118×2 / 201×1)。**一个 id 都不新造**,本文件不挑物品、
   * 也不复述那张表 —— 表动了这里自动跟着动。
   *
   * ## 什么时候发:**只在玩家首次出现时**,判据四条(全在一处,顺序固定)
   * ```text
   * 0 库里的**发放台账**(`user_starting_inventory`)没有这个 id ⇒ 才继续
   *   ★ WS-FND-156:跨进程的真值。有行 ⇒ SKIPPED(重启 / 换实例 / 换进程都不重发)
   * 1 本房间实例里**没发过**这个 id    ← startingInventoryGranted:Set<string>
   *   (有库模式下的**快路径**;无库模式下的**唯一**账)
   * 2 权威账里**一件都没有**(总量 0) ← 「他不是一个空手的新玩家」的负向佐证
   * 3 装得下 且 内容合法               ← planStartingInventory(见下)
   * ```
   * 四条全过才写账;**任何一条不过都只留回执、一个数都不动**(`verdict: SKIPPED/FAILED`)。
   * 发完之后**再**写库占位(`claimStartingInventoryGrant`,主键 = `user_id`):
   * 并发里后到的那个撞唯一约束 ⇒ **撤回自己刚发的那一份**并如实记 `SKIPPED`
   * —— 「并发两次 join 只发一份」由**库层唯一约束**保证,不靠时间差侥幸。
   *
   * ## 为什么判据是「房间账」而不是「世界账」
   *   · 世界侧的 `WorldSim.addPlayer` 返回值(`CREATED` / `RELOCATED`)**不够用**:
   *     退房会 `removePlayer` 清掉世界侧台账,同名重进又是 `CREATED` ——
   *     它只说「这一轮刚登记」,不说「以前没来过」;
   *   · 而背包账**本来就在房间**(`itemCounts` / `inventoryTotals`;模拟层**不**持有
   *     背包明细,见 `inventoryDetailSource` 的注释:让世界侧编一份出来就是第二份
   *     事实源)。⇒「发什么」与「发过没有」落在同一个对象上,天然同源。
   *   · 结果:宽限期内重连(`resumed`)、退房重进、宽限超期重进、`RESET_WORLD`
   *     之后再来 —— **一次都不会重复发**。重连那一条也调本方法(必然 SKIPPED),
   *     这样**每一次入场都有如实回执**,而不是「没调就等于没发」。
   *
   * ## 与容量闸一致
   * 容量**不在这里算**:问 `carryCapacityOf(userId)`(唯一出处是成长档案
   * `carrySlots` / `statsAtLevel`,WS-FND-152)。计划由
   * `planStartingInventory(容量, 表)` 出:装不下就按表序截断,丢掉的项进回执。
   * 本类**只写**账,不另立第二份「够不够」的判定。
   *
   * ## 写账走哪条路
   * `applyItemCountDelta`(按件账的**唯一**写入口)+ `projectInventoryTotalFor`
   * (总量按明细**重算**,不累加)。这里**不**走 `applyInventory`:那条路判的是
   * **客户端报文**(凭证链 / `allowedSources` 查的是「客户端凭空产出」),服务端
   * 自己发的东西没有「凭证」可言 —— 硬塞一张反而要给用途枚举加一项
   * (`anticheat.ts`,本轮写域外)。
   *
   * ## ★ WS-FND-156:跨进程幂等靠**库里的台账**(本轮主修点)
   *
   * 修前这一整段只有**房间实例**的内存账(`startingInventoryGranted`)⇒
   * 服务重启后同一个 id 会**再发一份**。现在多了一条闸 0:
   * ```
   * user_starting_inventory(user_id PK, version, granted_at)
   *   ⇒ 有行 = 已领(真值);主键 = 库层唯一约束 = 并发占位的抓手
   * ```
   * 顺序是「**先查库 → 未领才发 → 发成功再写库**」:发账抛错时库里还没有行
   * (不留半态);写库撞唯一约束时把**刚发的那一份撤回**(账与库同时回到未发)。
   *
   * ## 无库模式(`--memory` / `db === null`)的语义:退化为进程内账
   * 闸 1 就是无库模式下**唯一**的账,行为与改前逐字相同 ⇒ ⚠️ **此模式下服务
   * 重启后同一个 id 会再发一份**(不是缺陷,是「没有库就没有跨进程真值」的必然
   * 结果;如实写在这里,也写进 `--memory` 的说明)。
   *
   * ## `RESET_WORLD` 的语义:标记**不清**(与 FND155-8 的裁定一致)
   * 台账 / 内存账都是**玩家世代**数据(`user_id` → 已领),而 `RESET_WORLD` 换的是
   * **世界世代**(种子 / 地形 / 生物)⇒ 重置通路上不存在「清发放标记」这件事,
   * 也不该有:清了就是「重置一次,每人再白拿一份」。走廊证据:重置分支只做三件事
   * (睡眠换代登记 / 立刻落盘 / 世界内存重建),台账既不在这三件里,也不是按
   * `room_id` 存的 ⇒ 重置后重进仍然 SKIPPED(FND156-8 钉这一条)。
   *
   * ## 起始包**版本号**变化的语义:选「不补发」(理由见 `repo.ts` §14)
   * 台账里的 `version` 记的是**发放当时**的版本;判据只看「有没有这一行」,
   * 版本升高不给老玩家补发 —— 那属于经济/补偿玩法(与 FND155-8 第 3 条同源),
   * 而版本号留下的是**将来真要做补发时的原料**。
   */
  private readonly startingInventoryGranted = new Set<string>();
  private readonly ordinaryStarterReads = new WeakMap<MemberSession, OrdinaryStarterRead>();
  /** 本次冷入席原背包读失败；差事读回、宽限重连和本地物料变化不解除。 */
  private readonly npcRewardUnreadSeats = new WeakMap<MemberSession, Readonly<{ generation: number; db: DbLike }>>();

  /**
   * ★ WS-FND-156:本房间写过的台账行(观测用)。
   * 历史集合不授权撤回。撤回只认本次发放收到的库写成功。
   */
  private readonly dbGrantClaimed = new Set<string>();

  /**
   * 最近一次起始背包发放的**回执**(可观测;`null` = 还没有过任何一次入场尝试)。
   *
   * 三态与 `auditJoin` 同族:`GRANTED` 真发了 / `SKIPPED` 没发且**说得出为什么**
   * (已经发过、账里已有东西)/ `FAILED` 本该发而计划被拒(**一个都没写**)。
   * `rolledBack: true` = 发过又被入场失败撤回(见 `rollbackStartingInventory`)。
   */
  lastStartingInventory: StartingInventoryReport | null = null;

  private isOriginalOwnOrchardRoom(): boolean {
    return this.db instanceof SqliteDb&&isOriginalOrchardPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }
  private isOriginalOwn711Room():boolean{
    return this.db instanceof SqliteDb&&isOriginalOwn711SelectedRaw(SqliteDb.prototype.connection.call(this.db));
  }

  /** Only this mounted private file may use the existing trusted visit flow.
   * Fresh G still writes the original snapshot; cold reconstruction reuses
   * exactly the original confirmed row and never updates it. */
  joinOriginalOwnOrchardSelected(file:OriginalOrchardPrivateFile,world:NativeWorld,
      landing:TrustedVisitLanding,cold?:Readonly<{root:object;tick:number;snapshot:Uint8Array}>):JoinResult {
    const deny=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'原河原本人席待核'});
    const source=readOriginalOrchardPrivateFile(file),db=this.db,actor=this.ownerId;
    if(!source||!isNativeWorld(world)||!(db instanceof SqliteDb)||!this.isOriginalOwnOrchardRoom()||!source.ownsRoom(this,world)||
       source.raw!==db.connection()||this.originalOrchardJoin!==null||this.status!==RoomStatus.OPEN||
       this.members.size!==0||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==0||world.playerCount!==0||world.physics.bodies.has(actor)||
       this.ownerId!==source.ownerId||landing.actorId!==actor||
       (cold?landing.profileRoom!==this.id:landing.profileRoom!==null||landing.x!==4.5||landing.y!==16.5))return deny();
    let stable:Uint8Array|null=null;
    try{
      if(cold){
        if(!ownsOriginalOrchardPrivateWorldRoot(cold.root,'resume',world,source.raw)||
           !Number.isSafeInteger(cold.tick)||cold.tick<0||cold.tick>0xffffffff||!(cold.snapshot instanceof Uint8Array))return deny();
        const durable=loadReconnectSnapshot(db,this.id,actor);
        if(!durable||durable.length!==cold.snapshot.length||!durable.every((v,i)=>v===cold.snapshot[i]))return deny();
        const packet=decodePacket(durable),players=packet.upserts.filter(e=>e.kind===EntityKind.PLAYER);
        if(packet.op!==PacketOp.FULL||packet.tick!==cold.tick||packet.bytesConsumed!==durable.length||players.length!==1||
           players[0]?.id!==actor||players[0].fields.x!==dequantizePos(quantizePos(landing.x))||
           players[0].fields.y!==dequantizePos(quantizePos(landing.y))||players[0].fields.z!==0||
           db.get('room_players',{room_id:this.id,user_id:actor})?.role!==RoomRole.OWNER)return deny();
        stable=durable;
        this.state.meta.tick=cold.tick;
      }else if(!source.current('active')||db.get('room_players',{room_id:this.id,user_id:actor})!==undefined)return deny();
      const ledger=observePlayerLedger(db,actor);
      if((cold?(ledger.kind!=='canonical-empty'&&ledger.kind!=='canonical-positive'):ledger.kind!=='canonical-empty')||
         !ledger.ledger||(!cold&&(ledger.ledger.total!==0||ledger.ledger.counts.size!==0)))return deny();
      this.originalOrchardJoin=Object.freeze({landing,previous:stable,root:cold?.root??null,file,world});
      return RoomRuntime.prototype.join.call(this,{userId:actor},landing);
    }catch{return deny();}
    finally{this.originalOrchardJoin=null;}
  }

  /** Keep stock Room motion/clock without the competing ordinary periodic
   * asset saves. The selected terminal writer, not an old save track, owns
   * the mutually consistent terrain/body/crop cut. */
  advanceOriginalOwnOrchardSelected(file:OriginalOrchardPrivateFile,world:NativeWorld,canStep:()=>boolean):boolean {
    const source=readOriginalOrchardPrivateFile(file),db=this.db,actor=this.ownerId;
    if(!source||!isNativeWorld(world)||!db||!this.isOriginalOwnOrchardRoom()||!source.ownsRoom(this,world)||
       !source.current('idle')||this.originalOrchardStepping||!canStep())return false;
    const member=RoomRuntime.prototype.pinOriginalDetachedLowlandsActor.call(this,db,world,actor);
    if(!member||this.members.size!==1||this.members.get(actor)?.role!==RoomRole.OWNER||
       this.state.meta.tick>=0xffffffff||!member())return false;
    const before=world.frame,tick=this.state.meta.tick;
    this.originalOrchardStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return canStep()&&source.current('idle')&&member()&&world.frame===before+1&&this.state.meta.tick===tick+1;
    }catch{return false;}
    finally{this.originalOrchardStepping=false;}
  }

  private isOriginalOwnSaltBeaconRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalSaltOwnBeaconPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  /** Only the exact held original local Salt file. Fresh is empty and
   * admits one actual selected owner; cold reuses the actual old FULL row. */
  joinOriginalOwnSaltBeaconSelected(file:OriginalSaltOwnBeaconFile,world:NativeWorld,landing:TrustedVisitLanding,
      permit:Readonly<{fresh:OriginalSaltOwnBeaconArrival}|{cold:Readonly<{root:object;tick:number;snapshot:Uint8Array}>}>):JoinResult{
    const cold='cold' in permit?permit.cold:null;
    const deny=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'原潮盐本人席待核'});
    const source=readOriginalSaltOwnBeaconFile(file),db=this.db,actor=this.ownerId;
    if(!source||!isNativeWorld(world)||!(db instanceof SqliteDb)||!this.isOriginalOwnSaltBeaconRoom()||!source.ownsRoom(this,world)||
       source.raw!==SqliteDb.prototype.connection.call(db)||this.originalSaltBeaconJoin!==null||
       this.status!==RoomStatus.OPEN||this.members.size!==0||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==0||world.playerCount!==0||world.physics.bodies.size!==0||this.state.meta.tick!==0||
       this.ownerId!==source.ownerId||landing.actorId!==actor||
       (cold?landing.profileRoom!==this.id:landing.profileRoom!==null||landing.x!==10.5||landing.y!==35.5))return deny();
    let stable:Uint8Array|null=null;
    try{
      if(cold){
        if(!source.coldCurrent('active')||!ownsOriginalSaltOwnBeaconWorldRoot(cold.root,'resume',world,source.raw)||
           !Number.isSafeInteger(cold.tick)||cold.tick<0||cold.tick>0xffffffff||world.frame!==cold.tick||
           !(cold.snapshot instanceof Uint8Array))return deny();
        const durable=loadReconnectSnapshot(db,this.id,actor);
        if(!durable||durable.length!==cold.snapshot.length||!durable.every((v,i)=>v===cold.snapshot[i]))return deny();
        const packet=readOriginalSaltOwnBeaconNativeFull(durable,this.id,actor,cold.tick);
        if(!packet||packet.player.x!==dequantizePos(quantizePos(landing.x))||
           packet.player.y!==dequantizePos(quantizePos(landing.y))||packet.player.z!==0||
           db.get('room_players',{room_id:this.id,user_id:actor})?.role!==RoomRole.OWNER)return deny();
        stable=durable;
      }else if(!('fresh' in permit)||!ownsOriginalSaltOwnBeaconArrival(permit.fresh,file,this,world,landing)||
          !source.current('active')||world.frame!==0||db.get('room_players',{room_id:this.id,user_id:actor})!==undefined)return deny();
      const ledger=observePlayerLedger(db,actor);
      if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0)return deny();
      if(cold)this.state.meta.tick=cold.tick;
      this.originalSaltBeaconJoin=Object.freeze({landing,previous:stable,root:cold?.root??null,file,world});
      return RoomRuntime.prototype.join.call(this,{userId:actor},landing);
    }catch{return deny();}
    finally{this.originalSaltBeaconJoin=null;}
  }

  /** Exact true native member/body observation, no carrier, admission,
   * permissions, raw writer or transport produced by this read. */
  pinOriginalOwnSaltBeaconActor(file:OriginalSaltOwnBeaconFile,world:NativeWorld,actorId:string):(()=>boolean)|null{
    const f=readOriginalSaltOwnBeaconFile(file);
    if(!f||!isNativeWorld(world)||this.ownerId!==actorId||f.ownerId!==actorId||this.db!==f.db||
       !this.isOriginalOwnSaltBeaconRoom()||!f.ownsRoom(this,world)||this.members.size!==1||
       this.members.get(actorId)?.role!==RoomRole.OWNER||world.playerCount!==1)return null;
    const born=this.pinOriginalNativeStoryActor(f.db,world,actorId);
    const current=()=>f.ownsRoom(this,world)&&this.members.size===1&&world.playerCount===1&&
      this.members.get(actorId)?.role===RoomRole.OWNER&&born?.()===true;
    return current()?current:null;
  }

  /** Current original C/H-carried move only. The unchanged native AC and
   * physics route still determines success, collision and actual position. */
  moveOriginalOwnSaltBeaconSelected(file:OriginalSaltOwnBeaconFile,world:NativeWorld,
      handle:OriginalSaltOwnBeaconHandle,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const f=readOriginalSaltOwnBeaconFile(file),current=pinOriginalSaltOwnBeaconActor(handle,file,this,world);
    if(!f||!current?.current('idle')||!f.ownsRoom(this,world)||!this.isOriginalOwnSaltBeaconRoom()||
       this.originalSaltBeaconMoving||!f.current('idle'))return {allowed:false,worldRejected:true};
    this.originalSaltBeaconMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,f.ownerId,intent);}
    finally{this.originalSaltBeaconMoving=false;}
  }

  /** The private file owns its terminal/native action writes; retain the
   * original native frame/AC evolution but no competing periodic writer. */
  advanceOriginalOwnSaltBeaconSelected(file:OriginalSaltOwnBeaconFile,world:NativeWorld,
      handle:OriginalSaltOwnBeaconHandle,canStep:()=>boolean):boolean{
    const f=readOriginalSaltOwnBeaconFile(file),member=this.pinOriginalOwnSaltBeaconActor(file,world,this.ownerId);
    if(!f||!member?.()||!pinOriginalSaltOwnBeaconActor(handle,file,this,world)?.current('idle')||
       !f.current('idle')||this.originalSaltBeaconStepping||this.state.meta.tick>=0xffffffff||!canStep())return false;
    const frame=world.frame,tick=this.state.meta.tick;
    this.originalSaltBeaconStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return member()&&canStep()&&f.current('idle')&&world.frame===frame+1&&this.state.meta.tick===tick+1&&
        pinOriginalSaltOwnBeaconActor(handle,file,this,world)?.current('idle')===true;
    }catch{return false;}
    finally{this.originalSaltBeaconStepping=false;}
  }

  private isOriginalOwnCloudEmptyKitRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalCloudOwnEmptyKitPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  /** Only the exact held original local Cloud file. Fresh is empty and
   * admits one actual selected owner; cold reuses the actual old FULL row. */
  joinOriginalOwnCloudEmptyKitSelected(file:OriginalCloudOwnEmptyKitFile,world:NativeWorld,landing:TrustedVisitLanding,
      permit:Readonly<{fresh:OriginalCloudOwnEmptyKitArrival}|{cold:Readonly<{root:object;tick:number;snapshot:Uint8Array}>}>):JoinResult{
    const cold='cold' in permit?permit.cold:null;
    const deny=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'原云缆本人席待核'});
    const source=readOriginalCloudOwnEmptyKitFile(file),db=this.db,actor=this.ownerId;
    if(!source||!isNativeWorld(world)||!(db instanceof SqliteDb)||!this.isOriginalOwnCloudEmptyKitRoom()||!source.ownsRoom(this,world)||
       source.raw!==SqliteDb.prototype.connection.call(db)||this.originalCloudEmptyKitJoin!==null||
       this.status!==RoomStatus.OPEN||this.members.size!==0||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==0||world.playerCount!==0||world.physics.bodies.size!==0||this.state.meta.tick!==0||
       this.ownerId!==source.ownerId||landing.actorId!==actor||
       (cold?landing.profileRoom!==this.id:landing.profileRoom!==null||landing.x!==CLOUD_OWN_EMPTY_KIT_LANDING.x||landing.y!==CLOUD_OWN_EMPTY_KIT_LANDING.y))return deny();
    let stable:Uint8Array|null=null;
    try{
      if(cold){
        if(!source.coldCurrent('active')||!ownsOriginalCloudOwnEmptyKitWorldRoot(cold.root,'resume',world,source.raw)||
           !Number.isSafeInteger(cold.tick)||cold.tick<0||cold.tick>0xffffffff||world.frame!==cold.tick||
           !(cold.snapshot instanceof Uint8Array))return deny();
        const durable=loadReconnectSnapshot(db,this.id,actor);
        if(!durable||durable.length!==cold.snapshot.length||!durable.every((v,i)=>v===cold.snapshot[i]))return deny();
        const packet=readOriginalCloudOwnEmptyKitNativeFull(durable,this.id,actor,cold.tick);
        if(!packet||packet.player.x!==dequantizePos(quantizePos(landing.x))||
           packet.player.y!==dequantizePos(quantizePos(landing.y))||packet.player.z!==0||
           db.get('room_players',{room_id:this.id,user_id:actor})?.role!==RoomRole.OWNER)return deny();
        stable=durable;
      }else if(!('fresh' in permit)||!ownsOriginalCloudOwnEmptyKitArrival(permit.fresh,file,this,world,landing)||
          !source.current('active')||world.frame!==0||db.get('room_players',{room_id:this.id,user_id:actor})!==undefined)return deny();
      const ledger=observePlayerLedger(db,actor);
      if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0)return deny();
      if(cold)this.state.meta.tick=cold.tick;
      this.originalCloudEmptyKitJoin=Object.freeze({landing,previous:stable,root:cold?.root??null,file,world});
      return RoomRuntime.prototype.join.call(this,{userId:actor},landing);
    }catch{return deny();}
    finally{this.originalCloudEmptyKitJoin=null;}
  }

  /** Exact true native member/body observation, no carrier, admission,
   * permissions, raw writer or transport produced by this read. */
  pinOriginalOwnCloudEmptyKitActor(file:OriginalCloudOwnEmptyKitFile,world:NativeWorld,actorId:string):(()=>boolean)|null{
    const f=readOriginalCloudOwnEmptyKitFile(file);
    if(!f||!isNativeWorld(world)||this.ownerId!==actorId||f.ownerId!==actorId||this.db!==f.db||
       !this.isOriginalOwnCloudEmptyKitRoom()||!f.ownsRoom(this,world)||this.members.size!==1||
       this.members.get(actorId)?.role!==RoomRole.OWNER||world.playerCount!==1)return null;
    const born=this.pinOriginalNativeStoryActor(f.db,world,actorId);
    const current=()=>f.ownsRoom(this,world)&&this.members.size===1&&world.playerCount===1&&
      this.members.get(actorId)?.role===RoomRole.OWNER&&born?.()===true;
    return current()?current:null;
  }

  /** Current original C/H-carried move only. The unchanged native AC and
   * physics route still determines success, collision and actual position. */
  moveOriginalOwnCloudEmptyKitSelected(file:OriginalCloudOwnEmptyKitFile,world:NativeWorld,
      handle:OriginalCloudOwnEmptyKitHandle,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const f=readOriginalCloudOwnEmptyKitFile(file),current=pinOriginalCloudOwnEmptyKitActor(handle,file,this,world);
    if(!f||!current?.current('idle')||!f.ownsRoom(this,world)||!this.isOriginalOwnCloudEmptyKitRoom()||
       this.originalCloudEmptyKitMoving||!f.current('idle'))return {allowed:false,worldRejected:true};
    this.originalCloudEmptyKitMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,f.ownerId,intent);}
    finally{this.originalCloudEmptyKitMoving=false;}
  }

  /** The private file owns its terminal/native action writes; retain the
   * original native frame/AC evolution but no competing periodic writer. */
  advanceOriginalOwnCloudEmptyKitSelected(file:OriginalCloudOwnEmptyKitFile,world:NativeWorld,
      handle:OriginalCloudOwnEmptyKitHandle,canStep:()=>boolean):boolean{
    const f=readOriginalCloudOwnEmptyKitFile(file),member=this.pinOriginalOwnCloudEmptyKitActor(file,world,this.ownerId);
    if(!f||!member?.()||!pinOriginalCloudOwnEmptyKitActor(handle,file,this,world)?.current('idle')||
       !f.current('idle')||this.originalCloudEmptyKitStepping||this.state.meta.tick>=0xffffffff||!canStep())return false;
    const frame=world.frame,tick=this.state.meta.tick;
    this.originalCloudEmptyKitStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return member()&&canStep()&&f.current('idle')&&world.frame===frame+1&&this.state.meta.tick===tick+1&&
        pinOriginalCloudOwnEmptyKitActor(handle,file,this,world)?.current('idle')===true;
    }catch{return false;}
    finally{this.originalCloudEmptyKitStepping=false;}
  }

  private isDawnTwoWaterlinesRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalDawnTwoWaterlinesPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  /** Only the new selected native visit can admit the authenticated
   * original owner or restore its exact previously settled FULL. */
  joinDawnTwoWaterlinesSelected(file:DawnTwoWaterlinesFile,world:NativeWorld,root:DawnTwoWaterlinesRoot,
      landing:TrustedVisitLanding,saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const no=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'晨曦双水线本人席待核'});
    const f=readDawnTwoWaterlinesFile(file),actor=this.ownerId,db=this.db;
    if(!f||!isNativeWorld(world)||!(db instanceof SqliteDb)||!this.isDawnTwoWaterlinesRoom()||
       !f.ownsRoom(this,world)||f.raw!==SqliteDb.prototype.connection.call(db)||f.ownerId!==actor||
       this.#dawnTwoWaterlinesJoin!==null||this.status!==RoomStatus.OPEN||this.members.size!==0||
       this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||this.state.players.length!==0||
       world.playerCount!==0||world.physics.bodies.has(actor)||this.state.meta.tick!==0||landing.actorId!==actor||
       !readDawnTwoWaterlinesRoot(root,saved?'resume':'admit',world,f.raw,'active'))return no();
    try{
      let stable:Uint8Array|null=null;
      if(saved){
        const p=loadReconnectSnapshot(db,this.id,actor);
        if(landing.profileRoom!==this.id||!Number.isSafeInteger(saved.tick)||saved.tick<0||saved.tick>0xffffffff||
           world.frame!==saved.tick||!p||!(saved.snapshot instanceof Uint8Array)||
           p.length!==saved.snapshot.length||!p.every((v,i)=>v===saved.snapshot[i])||
           db.get('room_players',{room_id:this.id,user_id:actor})?.role!==RoomRole.OWNER)return no();
        const full=decodePacket(p),owners=full.upserts.filter(v=>v.kind===EntityKind.PLAYER),one=owners[0];
        if(full.op!==PacketOp.FULL||full.bytesConsumed!==p.length||full.tick!==saved.tick||owners.length!==1||
           one?.id!==actor||one.fields.x!==dequantizePos(quantizePos(landing.x))||
           one.fields.y!==dequantizePos(quantizePos(landing.y))||one.fields.z!==0||
           one.fields.weaponId!==0||one.fields.heldItemId!==0)return no();
        stable=p;
      }else if(!f.current('active')||world.frame!==0||landing.profileRoom!==null||landing.x!==4.5||landing.y!==12.5||
          db.get('room_players',{room_id:this.id,user_id:actor})!==undefined)return no();
      const ledger=observePlayerLedger(db,actor);
      if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0)return no();
      if(saved)this.state.meta.tick=saved.tick;
      this.#dawnTwoWaterlinesJoin=Object.freeze({landing,previous:stable,root,file,world});
      return RoomRuntime.prototype.join.call(this,{userId:actor},landing);
    }catch{return no();}finally{this.#dawnTwoWaterlinesJoin=null;}
  }

  /** Read the true current native member and body generation. The
   * connection's opaque binding owns authority, not this observation. */
  pinDawnTwoWaterlinesActor(file:DawnTwoWaterlinesFile,world:NativeWorld){
    const f=readDawnTwoWaterlinesFile(file),actor=this.ownerId;
    if(!f||f.ownerId!==actor||!f.ownsRoom(this,world)||!this.isDawnTwoWaterlinesRoom()||
       !isNativeWorld(world)||this.members.size!==1||this.state.players.length!==1||world.playerCount!==1)return null;
    const generation=this.memberGens.get(actor),p=world.physics.bodies.get(actor),
      member=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,f.db,world,actor);
    if(generation===undefined||!p||p.id!==actor||!member?.())return null;
    const bodyRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      f.fileScope,f.installation,actor,generation,
    ])).digest('hex');
    const current=()=>f.ownsRoom(this,world)&&this.members.size===1&&this.state.players.length===1&&
      world.playerCount===1&&this.members.get(actor)?.role===RoomRole.OWNER&&
      this.memberGens.get(actor)===generation&&world.physics.bodies.get(actor)===p&&member();
    return current()?Object.freeze({body:p,bodyRef,current}):null;
  }

  moveDawnTwoWaterlinesSelected(file:DawnTwoWaterlinesFile,world:NativeWorld,link:DawnTwoWaterlinesPhoneBinding,
      intent:Omit<MoveIntent,'playerId'>):Verdict{
    const f=readDawnTwoWaterlinesFile(file),p=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(this,file,world);
    if(!f||!p?.current()||!f.current('idle')||!ownsDawnTwoWaterlinesPhoneBinding(link,file)||
       !link.current('idle')||this.#dawnTwoWaterlinesMoving)return {allowed:false,worldRejected:true};
    this.#dawnTwoWaterlinesMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,f.ownerId,intent);}
    finally{this.#dawnTwoWaterlinesMoving=false;}
  }
  advanceDawnTwoWaterlinesSelected(file:DawnTwoWaterlinesFile,world:NativeWorld,link:DawnTwoWaterlinesPhoneBinding):boolean{
    const f=readDawnTwoWaterlinesFile(file),p=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(this,file,world);
    if(!f||!p?.current()||!f.current('idle')||!ownsDawnTwoWaterlinesPhoneBinding(link,file)||
       !link.current('idle')||this.#dawnTwoWaterlinesStepping||world.frame!==this.state.meta.tick||
       world.frame>=0xffffffff)return false;
    const old=world.frame;
    this.#dawnTwoWaterlinesStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return p.current()&&f.current('idle')&&link.current('idle')&&
        world.frame===old+1&&this.state.meta.tick===old+1;
    }catch{return false;}finally{this.#dawnTwoWaterlinesStepping=false;}
  }

  /** The v4 pair uses the existing Dawn raw negative gates. The unique
   * native File root further narrows each call to this real room and world. */
  private dawnWestRoundtripScope(root:object,world:NativeWorld,operation:
      'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle'|'resume',phase:'idle'|'active'){
    if(!(this.db instanceof SqliteDb)||!this.isDawnTwoWaterlinesRoom()||!isNativeWorld(world)||
       this.worldSaveHost!==world||this.id!==world.roomId||this.state.roomId!==this.id||
       this.status!==RoomStatus.OPEN)return null;
    const raw=SqliteDb.prototype.connection.call(this.db);
    if(readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return null;
    const v=readDawnWestRoundtripRoomRoot(root,operation,this,world,raw,phase);
    return v?.ownerId===this.ownerId&&v.db===this.db&&v.current()?v:null;
  }

  /** A candidate seat is observable during staging, not writable by a
   * transport. The native generation is distinct even after returning. */
  pinDawnWestRoundtripActor(root:object,world:NativeWorld){
    if(!(this.db instanceof SqliteDb))return null;
    const raw=SqliteDb.prototype.connection.call(this.db),active=readOriginalNodeSqliteNativeTransactionActive(raw);
    if(active!==true&&active!==false)return null;
    const phase=active?'active':'idle',v=this.dawnWestRoundtripScope(root,world,'pin',phase);
    if(!v||this.members.size!==1||this.visitLedgers.size!==1||this.memberGens.size!==1||
       this.pendingWorldRemovals.size!==0||this.state.players.length!==1||world.playerCount!==1)return null;
    const actor=v.ownerId,seat=this.members.get(actor),generation=this.memberGens.get(actor),
      actual=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,v.db,world,actor),
      body=world.physics.bodies.get(actor),frame=world.frame;
    if(!seat||seat.role!==RoomRole.OWNER||generation===undefined||!actual?.()||!body||body.id!==actor||
       this.state.meta.tick!==frame||!Number.isSafeInteger(frame)||frame<0||frame>0xffffffff)return null;
    const bodyRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      'dawn-west-native-seat@1',v.worldSaveId,v.saveEpoch,v.installation,this.id,v.terrainEpochRef,v.visit,actor,generation,
    ])).digest('hex');
    const current=()=>!!this.dawnWestRoundtripScope(root,world,'pin',phase)&&v.current()&&actual()&&
       this.members.size===1&&this.visitLedgers.size===1&&this.memberGens.size===1&&this.pendingWorldRemovals.size===0&&
       this.state.players.length===1&&world.playerCount===1&&this.members.get(actor)===seat&&seat.role===RoomRole.OWNER&&
       this.memberGens.get(actor)===generation&&world.physics.bodies.get(actor)===body&&
       world.frame===frame&&this.state.meta.tick===frame;
    return current()?Object.freeze({body,bodyRef,frame,afk:seat.afkSinceMs!==null,current}):null;
  }

  confirmsDawnWestRoundtripRoomAbsent(root:object,world:NativeWorld):boolean{
    if(!(this.db instanceof SqliteDb))return false;
    const phase=readOriginalNodeSqliteNativeTransactionActive(SqliteDb.prototype.connection.call(this.db));
    if(phase!==true&&phase!==false)return false;
    const v=this.dawnWestRoundtripScope(root,world,'pin',phase?'active':'idle');
    if(!v)return false;
    const actor=v.ownerId;
    return this.members.size===0&&this.visitLedgers.size===0&&this.memberGens.size===0&&
      this.pendingWorldRemovals.size===0&&this.state.players.length===0&&world.playerCount===0&&
      !this.itemCounts.has(actor)&&!this.inventoryTotals.has(actor)&&!world.physics.bodies.has(actor)&&
      !world.vitalsOf(actor)&&world.exportPlayerSnapshots().length===0&&v.current();
  }

  /** Same real native V6/ledger/FULL writer as a local checkpoint. No plain
   * callback can select the room; the root is live for this exact phase only. */
  checkpointDawnWestRoundtripActor(root:object,world:NativeWorld):boolean{
    const v=this.dawnWestRoundtripScope(root,world,'checkpoint','active')??
      this.dawnWestRoundtripScope(root,world,'stage','active')??
      this.dawnWestRoundtripScope(root,world,'capture','active');
    const p=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(this,root,world);
    if(!v||!v.mayCheckpointPlayer()||!p?.current()||p.frame!==v.frame||p.frame!==v.tick)return false;
    try{
      RoomRuntime.prototype.checkpointVisit.call(this,v.db,v.ownerId);
      const q=v.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [v.tick,this.id,v.ownerId,RoomStatus.CLOSED]);
      return q.changes===1&&p.current()&&v.current()&&v.mayCheckpointPlayer();
    }catch{return false;}
  }

  /** First staged target or terminal same-room resume. The ordinary join
   * body/profile machinery is reached only inside the actual scoped file
   * transaction, with no starter branch and no caller-supplied room identity. */
  joinDawnWestRoundtripSelected(root:object,world:NativeWorld,landing:TrustedVisitLanding,
      saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const no=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'晨曦西门原生本人访次待核'});
    const kind=saved?'resume':'stage',v=this.dawnWestRoundtripScope(root,world,kind,'active');
    if(!v||!saved&&!v.mayCheckpointPlayer()||this.#dawnWestRoundtripJoin!==null||this.#dawnTwoWaterlinesJoin!==null||
       !RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(this,root,world)||
       landing.actorId!==v.ownerId||!v.current())return no();
    try{
      let prior:Uint8Array|null=null;
      const tick=this.state.meta.tick;
      if(saved){
        if(v.journal.active.visit!==v.visit||v.writerGeneration!==v.visit||
           this!==(v.visit===1?v.creekRoom:v.dawnRoom))return no();
        const old=loadReconnectSnapshot(v.db,this.id,v.ownerId);
        if(landing.profileRoom!==this.id||(tick!==0&&tick!==saved.tick)||v.tick!==v.frame||v.frame!==world.frame||
           saved.tick!==v.tick||!old||!(saved.snapshot instanceof Uint8Array)||old.length!==saved.snapshot.length||
           !old.every((b,i)=>b===saved.snapshot[i])||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})?.role!==RoomRole.OWNER)return no();
        const full=decodePacket(old),people=full.upserts.filter(x=>x.kind===EntityKind.PLAYER),owner=people[0];
        if(full.op!==PacketOp.FULL||full.bytesConsumed!==old.length||full.tick!==saved.tick||people.length!==1||
           owner?.id!==v.ownerId||owner.fields.x!==dequantizePos(quantizePos(landing.x))||
           owner.fields.y!==dequantizePos(quantizePos(landing.y))||owner.fields.z!==0||
           owner.fields.weaponId!==0||owner.fields.heldItemId!==0)return no();
        prior=old;
      }else{
        const creek=this===v.creekRoom,from=creek?v.dawnRoom:v.creekRoom;
        if((creek?v.visit!==1:v.visit!==2)||landing.profileRoom!==from.id||tick!==world.frame||
           landing.x!==(creek?0.5:2.5)||landing.y!==(creek?34.5:12.5)||
           !loadReconnectSnapshot(v.db,from.id,v.ownerId))return no();
      }
      const bag=observePlayerLedger(v.db,v.ownerId);
      if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||!v.current())return no();
      if(saved)this.state.meta.tick=saved.tick;
      this.#dawnWestRoundtripJoin=Object.freeze({root,kind,landing,previous:prior,world});
      const joined=RoomRuntime.prototype.join.call(this,{userId:v.ownerId},landing);
      return v.current()&&(saved||v.mayCheckpointPlayer())?joined:no();
    }catch{return no();}finally{this.#dawnWestRoundtripJoin=null;}
  }

  /** Only for the File's real closed-room cold terrain cut, never a public
   * setter. Restore the other room's real saved clock without adding a body. */
  syncDawnWestRoundtripRoomTick(root:object,world:NativeWorld):boolean{
    const v=this.dawnWestRoundtripScope(root,world,'resume','active');
    if(!v||!RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(this,root,world)||
       v.frame!==v.tick||world.frame!==v.tick||(this.state.meta.tick!==0&&this.state.meta.tick!==v.tick))return false;
    this.state.meta.tick=v.tick;
    return v.current()&&this.state.meta.tick===world.frame;
  }

  /** This only applies once an actual idle File verdict has selected which
   * side may be removed. It never leaves via the ordinary save-again path. */
  settleDawnWestRoundtripRemoval(root:object,world:NativeWorld,expectedBodyRef:string|null):boolean{
    const v=this.dawnWestRoundtripScope(root,world,'settle','idle');
    if(!v)return false;
    if(expectedBodyRef===null)return RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(this,root,world);
    const p=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(this,root,world);
    if(!p?.current()||p.bodyRef!==expectedBodyRef||!v.current())return false;
    try{
      this.itemCounts.delete(v.ownerId);
      this.inventoryTotals.delete(v.ownerId);
      this.purgeSeat(v.ownerId);
      return v.current()&&RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(this,root,world);
    }catch{return false;}
  }

  moveDawnWestRoundtripSelected(root:object,world:NativeWorld,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const v=this.dawnWestRoundtripScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.writerGeneration!==v.visit||!p?.current()||this.#dawnTwoWaterlinesMoving)
      return {allowed:false,worldRejected:true};
    this.#dawnTwoWaterlinesMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,v.ownerId,intent);}
    finally{this.#dawnTwoWaterlinesMoving=false;}
  }

  advanceDawnWestRoundtripSelected(root:object,world:NativeWorld):boolean{
    const v=this.dawnWestRoundtripScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.writerGeneration!==v.visit||!p?.current()||
       this.#dawnTwoWaterlinesStepping||world.frame>=0xffffffff)return false;
    const prev=world.frame,body=p.body;
    this.#dawnTwoWaterlinesStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return world.frame===prev+1&&this.state.meta.tick===prev+1&&
        world.physics.bodies.get(v.ownerId)===body&&world.playerCount===1&&this.members.size===1&&
        this.members.get(v.ownerId)?.role===RoomRole.OWNER;
    }catch{return false;}finally{this.#dawnTwoWaterlinesStepping=false;}
  }

  /** The v5 selected trio retains the existing Dawn raw negative gates.
   * Only its independently branded File can authorize one role, room, phase
   * and physical world. No v4 root or ordinary visitor can use this branch. */
  private dawnCreekOrchardScope(root:object,world:NativeWorld,operation:
      'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle'|'resume',phase:'idle'|'active'){
    if(!(this.db instanceof SqliteDb)||!this.isDawnTwoWaterlinesRoom()||!isNativeWorld(world)||
       this.worldSaveHost!==world||this.id!==world.roomId||this.state.roomId!==this.id||
       this.status!==RoomStatus.OPEN)return null;
    const raw=SqliteDb.prototype.connection.call(this.db);
    if(readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return null;
    const v=readDawnCreekOrchardRoomRoot(root,operation,this,world,raw,phase);
    return v?.ownerId===this.ownerId&&v.db===this.db&&v.rooms[v.region].room===this&&
      v.rooms[v.region].world===world&&v.current()?v:null;
  }

  /** A candidate seat is observable during staging, not writable by a
   * transport. The native generation is distinct even after returning. */
  pinDawnCreekOrchardActor(root:object,world:NativeWorld){
    if(!(this.db instanceof SqliteDb))return null;
    const raw=SqliteDb.prototype.connection.call(this.db),active=readOriginalNodeSqliteNativeTransactionActive(raw);
    if(active!==true&&active!==false)return null;
    const phase=active?'active':'idle',v=this.dawnCreekOrchardScope(root,world,'pin',phase);
    if(!v||this.members.size!==1||this.visitLedgers.size!==1||this.memberGens.size!==1||
       this.pendingWorldRemovals.size!==0||this.state.players.length!==1||world.playerCount!==1)return null;
    const actor=v.ownerId,seat=this.members.get(actor),generation=this.memberGens.get(actor),
      actual=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,v.db,world,actor),
      body=world.physics.bodies.get(actor),frame=world.frame;
    if(!seat||seat.role!==RoomRole.OWNER||generation===undefined||!actual?.()||!body||body.id!==actor||
       this.state.meta.tick!==frame||!Number.isSafeInteger(frame)||frame<0||frame>0xffffffff)return null;
    const bodyRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      'dawn-creek-orchard-native-seat@1',v.worldSaveId,v.saveEpoch,v.installation,this.id,v.terrainEpochRef,v.region,v.visit,actor,generation,
    ])).digest('hex');
    const current=()=>!!this.dawnCreekOrchardScope(root,world,'pin',phase)&&v.current()&&actual()&&
       this.members.size===1&&this.visitLedgers.size===1&&this.memberGens.size===1&&this.pendingWorldRemovals.size===0&&
       this.state.players.length===1&&world.playerCount===1&&this.members.get(actor)===seat&&seat.role===RoomRole.OWNER&&
       this.memberGens.get(actor)===generation&&world.physics.bodies.get(actor)===body&&
       world.frame===frame&&this.state.meta.tick===frame;
    return current()?Object.freeze({body,bodyRef,frame,afk:seat.afkSinceMs!==null,current}):null;
  }

  confirmsDawnCreekOrchardRoomAbsent(root:object,world:NativeWorld):boolean{
    if(!(this.db instanceof SqliteDb))return false;
    const phase=readOriginalNodeSqliteNativeTransactionActive(SqliteDb.prototype.connection.call(this.db));
    if(phase!==true&&phase!==false)return false;
    const v=this.dawnCreekOrchardScope(root,world,'pin',phase?'active':'idle');
    if(!v)return false;
    const actor=v.ownerId;
    return this.members.size===0&&this.visitLedgers.size===0&&this.memberGens.size===0&&
      this.pendingWorldRemovals.size===0&&this.state.players.length===0&&world.playerCount===0&&
      !this.itemCounts.has(actor)&&!this.inventoryTotals.has(actor)&&!world.physics.bodies.has(actor)&&
      !world.vitalsOf(actor)&&world.exportPlayerSnapshots().length===0&&v.current();
  }

  /** Same real native V6/ledger/FULL writer as a local checkpoint. No plain
   * callback can select the room; the root is live for this exact phase only. */
  checkpointDawnCreekOrchardActor(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekOrchardScope(root,world,'checkpoint','active')??
      this.dawnCreekOrchardScope(root,world,'stage','active')??
      this.dawnCreekOrchardScope(root,world,'capture','active');
    const p=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(this,root,world);
    if(!v||!v.mayCheckpointPlayer()||!p?.current()||p.frame!==v.frame||p.frame!==v.tick)return false;
    try{
      RoomRuntime.prototype.checkpointVisit.call(this,v.db,v.ownerId);
      const q=v.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [v.tick,this.id,v.ownerId,RoomStatus.CLOSED]);
      return q.changes===1&&p.current()&&v.current()&&v.mayCheckpointPlayer();
    }catch{return false;}
  }

  /** First staged target or terminal same-room resume. The ordinary join
   * body/profile machinery is reached only inside the actual scoped file
   * transaction, with no starter branch and no caller-supplied room identity. */
  joinDawnCreekOrchardSelected(root:object,world:NativeWorld,landing:TrustedVisitLanding,
      saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const no=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'溪湾河原首趟原生本人访次待核'});
    const kind=saved?'resume':'stage',v=this.dawnCreekOrchardScope(root,world,kind,'active');
    if(!v||!saved&&!v.mayCheckpointPlayer()||this.#dawnCreekOrchardJoin!==null||this.#dawnTwoWaterlinesJoin!==null||this.#dawnWestRoundtripJoin!==null||
       !RoomRuntime.prototype.confirmsDawnCreekOrchardRoomAbsent.call(this,root,world)||
       landing.actorId!==v.ownerId||!v.current())return no();
    try{
      let prior:Uint8Array|null=null;
      const tick=this.state.meta.tick;
      if(saved){
        if(v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit)return no();
        const old=loadReconnectSnapshot(v.db,this.id,v.ownerId);
        if(landing.profileRoom!==this.id||(tick!==0&&tick!==saved.tick)||v.tick!==v.frame||v.frame!==world.frame||
           saved.tick!==v.tick||!old||!(saved.snapshot instanceof Uint8Array)||old.length!==saved.snapshot.length||
           !old.every((b,i)=>b===saved.snapshot[i])||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})?.role!==RoomRole.OWNER)return no();
        const full=decodePacket(old),people=full.upserts.filter(x=>x.kind===EntityKind.PLAYER),owner=people[0];
        if(full.op!==PacketOp.FULL||full.bytesConsumed!==old.length||full.tick!==saved.tick||people.length!==1||
           owner?.id!==v.ownerId||owner.fields.x!==dequantizePos(quantizePos(landing.x))||
           owner.fields.y!==dequantizePos(quantizePos(landing.y))||owner.fields.z!==0||
           owner.fields.weaponId!==0||owner.fields.heldItemId!==0)return no();
        prior=old;
      }else{
        const staged=v.stageLanding;
        if(!staged||landing.profileRoom!==staged.fromRoomId||tick!==world.frame||
           landing.x!==staged.x||landing.y!==staged.y||
           !loadReconnectSnapshot(v.db,staged.fromRoomId,v.ownerId))return no();
      }
      const bag=observePlayerLedger(v.db,v.ownerId);
      if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||!v.current())return no();
      if(saved)this.state.meta.tick=saved.tick;
      this.#dawnCreekOrchardJoin=Object.freeze({root,kind,landing,previous:prior,world});
      const joined=RoomRuntime.prototype.join.call(this,{userId:v.ownerId},landing);
      return v.current()&&(saved||v.mayCheckpointPlayer())?joined:no();
    }catch{return no();}finally{this.#dawnCreekOrchardJoin=null;}
  }

  /** Only for the File's real closed-room cold terrain cut, never a public
   * setter. Restore the other room's real saved clock without adding a body. */
  syncDawnCreekOrchardRoomTick(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekOrchardScope(root,world,'resume','active');
    if(!v||!RoomRuntime.prototype.confirmsDawnCreekOrchardRoomAbsent.call(this,root,world)||
       v.frame!==v.tick||world.frame!==v.tick||(this.state.meta.tick!==0&&this.state.meta.tick!==v.tick))return false;
    this.state.meta.tick=v.tick;
    return v.current()&&this.state.meta.tick===world.frame;
  }

  /** This only applies once an actual idle File verdict has selected which
   * side may be removed. It never leaves via the ordinary save-again path. */
  settleDawnCreekOrchardRemoval(root:object,world:NativeWorld,expectedBodyRef:string|null):boolean{
    const v=this.dawnCreekOrchardScope(root,world,'settle','idle');
    if(!v)return false;
    if(expectedBodyRef===null)return RoomRuntime.prototype.confirmsDawnCreekOrchardRoomAbsent.call(this,root,world);
    const p=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(this,root,world);
    if(!p?.current()||p.bodyRef!==expectedBodyRef||!v.current()||
       (this.itemCounts.get(v.ownerId)?.size??0)!==0||(this.inventoryTotals.get(v.ownerId)??0)!==0)return false;
    try{
      this.itemCounts.delete(v.ownerId);
      this.inventoryTotals.delete(v.ownerId);
      this.purgeSeat(v.ownerId);
      return v.current()&&RoomRuntime.prototype.confirmsDawnCreekOrchardRoomAbsent.call(this,root,world);
    }catch{return false;}
  }

  moveDawnCreekOrchardSelected(root:object,world:NativeWorld,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const v=this.dawnCreekOrchardScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit||!p?.current()||this.#dawnTwoWaterlinesMoving)
      return {allowed:false,worldRejected:true};
    this.#dawnTwoWaterlinesMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,v.ownerId,intent);}
    finally{this.#dawnTwoWaterlinesMoving=false;}
  }

  advanceDawnCreekOrchardSelected(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekOrchardScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit||!p?.current()||
       this.#dawnTwoWaterlinesStepping||world.frame>=0xffffffff)return false;
    const prev=world.frame,body=p.body;
    this.#dawnTwoWaterlinesStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return world.frame===prev+1&&this.state.meta.tick===prev+1&&
        world.physics.bodies.get(v.ownerId)===body&&world.playerCount===1&&this.members.size===1&&
        this.members.get(v.ownerId)?.role===RoomRole.OWNER;
    }catch{return false;}finally{this.#dawnTwoWaterlinesStepping=false;}
  }

  /** Only the separately branded four-room File can authorize one exact
   * role, room, operation, phase and physical world. */
  private dawnCreekKilnArchiveScope(root:object,world:NativeWorld,operation:
      'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle'|'admit'|'resume',phase:'idle'|'active'){
    if(!(this.db instanceof SqliteDb)||!this.isDawnCreekKilnArchiveRoom()||!isNativeWorld(world)||
       this.worldSaveHost!==world||this.id!==world.roomId||this.state.roomId!==this.id||
       this.status!==RoomStatus.OPEN)return null;
    const raw=SqliteDb.prototype.connection.call(this.db);
    if(readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return null;
    const v=readDawnCreekKilnArchiveRoomRoot(root,operation,this,world,raw,phase);
    return v?.ownerId===this.ownerId&&v.db===this.db&&v.rooms[v.region].room===this&&
      v.rooms[v.region].world===world&&v.current()?v:null;
  }

  /** A candidate seat is observable during staging, not writable by a
   * transport. The native generation is distinct even after returning. */
  pinDawnCreekKilnArchiveActor(root:object,world:NativeWorld){
    if(!(this.db instanceof SqliteDb))return null;
    const raw=SqliteDb.prototype.connection.call(this.db),active=readOriginalNodeSqliteNativeTransactionActive(raw);
    if(active!==true&&active!==false)return null;
    const phase=active?'active':'idle',v=this.dawnCreekKilnArchiveScope(root,world,'pin',phase);
    if(!v||this.members.size!==1||this.visitLedgers.size!==1||this.memberGens.size!==1||
       this.pendingWorldRemovals.size!==0||this.state.players.length!==1||world.playerCount!==1)return null;
    const actor=v.ownerId,seat=this.members.get(actor),generation=this.memberGens.get(actor),
      actual=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,v.db,world,actor),
      body=world.physics.bodies.get(actor),frame=world.frame;
    if(!seat||seat.role!==RoomRole.OWNER||generation===undefined||!actual?.()||!body||body.id!==actor||
       this.state.meta.tick!==frame||!Number.isSafeInteger(frame)||frame<0||frame>0xffffffff)return null;
    const bodyRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      'dawn-creek-kiln-archive-native-seat@1',v.worldSaveId,v.saveEpoch,v.installation,this.id,v.terrainEpochRef,v.region,v.visit,actor,generation,
    ])).digest('hex');
    const current=()=>!!this.dawnCreekKilnArchiveScope(root,world,'pin',phase)&&v.current()&&actual()&&
       this.members.size===1&&this.visitLedgers.size===1&&this.memberGens.size===1&&this.pendingWorldRemovals.size===0&&
       this.state.players.length===1&&world.playerCount===1&&this.members.get(actor)===seat&&seat.role===RoomRole.OWNER&&
       this.memberGens.get(actor)===generation&&world.physics.bodies.get(actor)===body&&
       world.frame===frame&&this.state.meta.tick===frame;
    return current()?Object.freeze({body,bodyRef,frame,afk:seat.afkSinceMs!==null,current}):null;
  }

  confirmsDawnCreekKilnArchiveRoomAbsent(root:object,world:NativeWorld):boolean{
    if(!(this.db instanceof SqliteDb))return false;
    const phase=readOriginalNodeSqliteNativeTransactionActive(SqliteDb.prototype.connection.call(this.db));
    if(phase!==true&&phase!==false)return false;
    const v=this.dawnCreekKilnArchiveScope(root,world,'pin',phase?'active':'idle');
    if(!v)return false;
    const actor=v.ownerId;
    return this.members.size===0&&this.visitLedgers.size===0&&this.memberGens.size===0&&
      this.pendingWorldRemovals.size===0&&this.state.players.length===0&&world.playerCount===0&&
      !this.itemCounts.has(actor)&&!this.inventoryTotals.has(actor)&&!world.physics.bodies.has(actor)&&
      !world.vitalsOf(actor)&&world.exportPlayerSnapshots().length===0&&v.current();
  }

  /** Same real native V6/ledger/FULL writer as a local checkpoint. No plain
   * callback can select the room; the root is live for this exact phase only. */
  checkpointDawnCreekKilnArchiveActor(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekKilnArchiveScope(root,world,'checkpoint','active')??
      this.dawnCreekKilnArchiveScope(root,world,'stage','active')??
      this.dawnCreekKilnArchiveScope(root,world,'admit','active')??
      this.dawnCreekKilnArchiveScope(root,world,'capture','active');
    const p=RoomRuntime.prototype.pinDawnCreekKilnArchiveActor.call(this,root,world);
    if(!v||!v.mayCheckpointPlayer()||!p?.current()||p.frame!==v.frame||p.frame!==v.tick||
       this.#dawnCreekKilnArchiveCheckpointing)return false;
    this.#dawnCreekKilnArchiveCheckpointing=true;
    try{
      RoomRuntime.prototype.checkpointVisit.call(this,v.db,v.ownerId);
      const q=v.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [v.tick,this.id,v.ownerId,RoomStatus.CLOSED]);
      return q.changes===1&&p.current()&&v.current()&&v.mayCheckpointPlayer();
    }catch{return false;}finally{this.#dawnCreekKilnArchiveCheckpointing=false;}
  }

  /** First staged target or terminal same-room resume. The ordinary join
   * body/profile machinery is reached only inside the actual scoped file
   * transaction, with no starter branch and no caller-supplied room identity. */
  joinDawnCreekKilnArchiveSelected(root:object,world:NativeWorld,landing:TrustedVisitLanding,
      saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const no=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'四地同档原生本人访次待核'});
    const kind=saved?'resume':landing.profileRoom===null?'admit':'stage';
    const v=this.dawnCreekKilnArchiveScope(root,world,kind,'active');
    if(!v||!saved&&!v.mayCheckpointPlayer()||this.#dawnCreekKilnArchiveJoin!==null||
       this.#dawnCreekOrchardJoin!==null||this.#dawnTwoWaterlinesJoin!==null||this.#dawnWestRoundtripJoin!==null||
       !RoomRuntime.prototype.confirmsDawnCreekKilnArchiveRoomAbsent.call(this,root,world)||
       landing.actorId!==v.ownerId||!v.current())return no();
    try{
      let prior:Uint8Array|null=null;
      const tick=this.state.meta.tick;
      if(saved){
        if(v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit)return no();
        const old=loadReconnectSnapshot(v.db,this.id,v.ownerId);
        if(landing.profileRoom!==this.id||(tick!==0&&tick!==saved.tick)||v.tick!==v.frame||v.frame!==world.frame||
           saved.tick!==v.tick||!old||!(saved.snapshot instanceof Uint8Array)||old.length!==saved.snapshot.length||
           !old.every((b,i)=>b===saved.snapshot[i])||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})?.role!==RoomRole.OWNER)return no();
        const full=decodePacket(old),people=full.upserts.filter(x=>x.kind===EntityKind.PLAYER),owner=people[0];
        if(full.op!==PacketOp.FULL||full.bytesConsumed!==old.length||full.tick!==saved.tick||people.length!==1||
           owner?.id!==v.ownerId||owner.fields.x!==dequantizePos(quantizePos(landing.x))||
           owner.fields.y!==dequantizePos(quantizePos(landing.y))||owner.fields.z!==0||
           owner.fields.weaponId!==0||owner.fields.heldItemId!==0)return no();
        prior=old;
      }else if(kind==='admit'){
        if(v.visit!==0||v.region!=='dawn'||v.writerGeneration!==0||v.journal.active.visit!==0||
           v.journal.active.region!=='dawn'||v.journal.receipts.length!==0||world.frame!==0||tick!==0||
           landing.profileRoom!==null||landing.x!==4.5||landing.y!==12.5||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})!==undefined)return no();
      }else{
        const staged=v.stageLanding;
        if(!staged||landing.profileRoom!==staged.fromRoomId||tick!==world.frame||
           landing.x!==staged.x||landing.y!==staged.y||
           !loadReconnectSnapshot(v.db,staged.fromRoomId,v.ownerId))return no();
      }
      const bag=observePlayerLedger(v.db,v.ownerId);
      if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||!v.current())return no();
      if(saved)this.state.meta.tick=saved.tick;
      this.#dawnCreekKilnArchiveJoin=Object.freeze({root,kind,landing,previous:prior,world});
      const joined=RoomRuntime.prototype.join.call(this,{userId:v.ownerId},landing);
      return v.current()&&(saved||v.mayCheckpointPlayer())?joined:no();
    }catch{return no();}finally{this.#dawnCreekKilnArchiveJoin=null;}
  }

  /** Only for the File's real closed-room cold terrain cut, never a public
   * setter. Restore the other room's real saved clock without adding a body. */
  syncDawnCreekKilnArchiveRoomTick(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekKilnArchiveScope(root,world,'resume','active');
    if(!v||!RoomRuntime.prototype.confirmsDawnCreekKilnArchiveRoomAbsent.call(this,root,world)||
       v.frame!==v.tick||world.frame!==v.tick||(this.state.meta.tick!==0&&this.state.meta.tick!==v.tick))return false;
    this.state.meta.tick=v.tick;
    return v.current()&&this.state.meta.tick===world.frame;
  }

  /** This only applies once an actual idle File verdict has selected which
   * side may be removed. It never leaves via the ordinary save-again path. */
  settleDawnCreekKilnArchiveRemoval(root:object,world:NativeWorld,expectedBodyRef:string|null):boolean{
    const v=this.dawnCreekKilnArchiveScope(root,world,'settle','idle');
    if(!v)return false;
    if(expectedBodyRef===null)return RoomRuntime.prototype.confirmsDawnCreekKilnArchiveRoomAbsent.call(this,root,world);
    const p=RoomRuntime.prototype.pinDawnCreekKilnArchiveActor.call(this,root,world);
    if(!p?.current()||p.bodyRef!==expectedBodyRef||!v.current()||
       (this.itemCounts.get(v.ownerId)?.size??0)!==0||(this.inventoryTotals.get(v.ownerId)??0)!==0)return false;
    try{
      this.itemCounts.delete(v.ownerId);
      this.inventoryTotals.delete(v.ownerId);
      this.purgeSeat(v.ownerId);
      return v.current()&&RoomRuntime.prototype.confirmsDawnCreekKilnArchiveRoomAbsent.call(this,root,world);
    }catch{return false;}
  }

  moveDawnCreekKilnArchiveSelected(root:object,world:NativeWorld,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const v=this.dawnCreekKilnArchiveScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnCreekKilnArchiveActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit||!p?.current()||this.#dawnCreekKilnArchiveMoving)
      return {allowed:false,worldRejected:true};
    this.#dawnCreekKilnArchiveMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,v.ownerId,intent);}
    finally{this.#dawnCreekKilnArchiveMoving=false;}
  }

  advanceDawnCreekKilnArchiveSelected(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekKilnArchiveScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnCreekKilnArchiveActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit||!p?.current()||
       this.#dawnCreekKilnArchiveStepping||world.frame>=0xffffffff)return false;
    const prev=world.frame,body=p.body;
    this.#dawnCreekKilnArchiveStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return world.frame===prev+1&&this.state.meta.tick===prev+1&&
        world.physics.bodies.get(v.ownerId)===body&&world.playerCount===1&&this.members.size===1&&
        this.members.get(v.ownerId)?.role===RoomRole.OWNER;
    }catch{return false;}finally{this.#dawnCreekKilnArchiveStepping=false;}
  }

  /** Only the separately branded five-room supply File can authorize one exact
   * role, room, operation, phase and physical world. */
  private dawnCreekOrchardSugarScope(root:object,world:NativeWorld,operation:
      'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle'|'admit'|'resume'|'chapter-read',phase:'idle'|'active'){
    if(!(this.db instanceof SqliteDb)||!this.isDawnCreekOrchardSugarRoom()||!isNativeWorld(world)||
       this.worldSaveHost!==world||this.id!==world.roomId||this.state.roomId!==this.id||
       this.status!==RoomStatus.OPEN)return null;
    const raw=SqliteDb.prototype.connection.call(this.db);
    if(readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return null;
    const v=readDawnCreekOrchardSugarRoomRoot(root,operation,this,world,raw,phase);
    return v?.ownerId===this.ownerId&&v.db===this.db&&v.rooms[v.region].room===this&&
      v.rooms[v.region].world===world&&v.current()?v:null;
  }

  /** A candidate seat is observable during staging, not writable by a
   * transport. The native generation is distinct even after returning. */
  pinDawnCreekOrchardSugarActor(root:object,world:NativeWorld){
    if(!(this.db instanceof SqliteDb))return null;
    const raw=SqliteDb.prototype.connection.call(this.db),active=readOriginalNodeSqliteNativeTransactionActive(raw);
    if(active!==true&&active!==false)return null;
    const phase=active?'active':'idle',v=this.dawnCreekOrchardSugarScope(root,world,'pin',phase);
    if(!v||this.members.size!==1||this.visitLedgers.size!==1||this.memberGens.size!==1||
       this.pendingWorldRemovals.size!==0||this.state.players.length!==1||world.playerCount!==1)return null;
    const actor=v.ownerId,seat=this.members.get(actor),generation=this.memberGens.get(actor),
      actual=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,v.db,world,actor),
      body=world.physics.bodies.get(actor),frame=world.frame;
    if(!seat||seat.role!==RoomRole.OWNER||generation===undefined||!actual?.()||!body||body.id!==actor||
       this.state.meta.tick!==frame||!Number.isSafeInteger(frame)||frame<0||frame>0xffffffff)return null;
    const bodyRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      'dawn-creek-orchard-sugar-native-seat@1',v.worldSaveId,v.saveEpoch,v.installation,this.id,v.terrainEpochRef,v.region,v.visit,actor,generation,
    ])).digest('hex');
    const current=()=>!!this.dawnCreekOrchardSugarScope(root,world,'pin',phase)&&v.current()&&actual()&&
       this.members.size===1&&this.visitLedgers.size===1&&this.memberGens.size===1&&this.pendingWorldRemovals.size===0&&
       this.state.players.length===1&&world.playerCount===1&&this.members.get(actor)===seat&&seat.role===RoomRole.OWNER&&
       this.memberGens.get(actor)===generation&&world.physics.bodies.get(actor)===body&&
       world.frame===frame&&this.state.meta.tick===frame;
    return current()?Object.freeze({body,bodyRef,frame,afk:seat.afkSinceMs!==null,current}):null;
  }

  confirmsDawnCreekOrchardSugarRoomAbsent(root:object,world:NativeWorld):boolean{
    if(!(this.db instanceof SqliteDb))return false;
    const phase=readOriginalNodeSqliteNativeTransactionActive(SqliteDb.prototype.connection.call(this.db));
    if(phase!==true&&phase!==false)return false;
    const v=this.dawnCreekOrchardSugarScope(root,world,'pin',phase?'active':'idle');
    if(!v)return false;
    const actor=v.ownerId;
    return this.members.size===0&&this.visitLedgers.size===0&&this.memberGens.size===0&&
      this.pendingWorldRemovals.size===0&&this.state.players.length===0&&world.playerCount===0&&
      !this.itemCounts.has(actor)&&!this.inventoryTotals.has(actor)&&!world.physics.bodies.has(actor)&&
      !world.vitalsOf(actor)&&world.exportPlayerSnapshots().length===0&&v.current();
  }

  /** Same real native V6/ledger/FULL writer as a local checkpoint. No plain
   * callback can select the room; the root is live for this exact phase only. */
  checkpointDawnCreekOrchardSugarActor(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekOrchardSugarScope(root,world,'checkpoint','active')??
      this.dawnCreekOrchardSugarScope(root,world,'stage','active')??
      this.dawnCreekOrchardSugarScope(root,world,'admit','active')??
      this.dawnCreekOrchardSugarScope(root,world,'capture','active');
    const p=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(this,root,world);
    if(!v||!v.mayCheckpointPlayer()||!p?.current()||p.frame!==v.frame||p.frame!==v.tick||
       this.#dawnCreekOrchardSugarCheckpointing)return false;
    this.#dawnCreekOrchardSugarCheckpointing=true;
    try{
      RoomRuntime.prototype.checkpointVisit.call(this,v.db,v.ownerId);
      const q=v.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [v.tick,this.id,v.ownerId,RoomStatus.CLOSED]);
      return q.changes===1&&p.current()&&v.current()&&v.mayCheckpointPlayer();
    }catch{return false;}finally{this.#dawnCreekOrchardSugarCheckpointing=false;}
  }

  private dawnCreekOrchardSugarBagTotal(counts:ReadonlyMap<number,number>):number|null{
    let n=0;
    for(const [item,qty] of counts){
      if(!Number.isSafeInteger(item)||item<=0||!Number.isSafeInteger(qty)||qty<=0)return null;
      n+=qty;if(!Number.isSafeInteger(n))return null;
    }
    return n;
  }
  private dawnCreekOrchardSugarHotBagMatches(owner:string,expected:ReadonlyMap<number,number>):boolean{
    const hot=this.itemCounts.get(owner),total=this.dawnCreekOrchardSugarBagTotal(expected);
    return !!hot&&total!==null&&this.inventoryTotals.get(owner)===total&&hot.size===expected.size&&
      [...expected].every(([id,n])=>hot.get(id)===n);
  }
  private dawnCreekOrchardSugarLedgerMatches(observed:PlayerLedgerObservation,expected:ReadonlyMap<number,number>):boolean{
    const total=this.dawnCreekOrchardSugarBagTotal(expected);
    if(total===null||(observed.kind!=='canonical-empty'&&observed.kind!=='canonical-positive'))return false;
    const ledger=observed.ledger;
    return !!ledger&&!ledger.drift&&ledger.total===total&&ledger.counts.size===expected.size&&
      [...expected].every(([id,n])=>ledger.counts.get(id)===n);
  }

  /** Publish only the genuine committed bag readback and only over its
   * exact preimage. This neither writes SQL nor calls ordinary inventory. */
  publishDawnCreekOrchardSugarBag(root:object,world:NativeWorld,before:ReadonlyMap<number,number>):boolean{
    try{
      const v=this.dawnCreekOrchardSugarScope(root,world,'chapter-read','idle'),
        p=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(this,root,world);
      if(!v||!p?.current()||p.frame!==v.frame||!this.dawnCreekOrchardSugarHotBagMatches(v.ownerId,before))return false;
      const row=observePlayerLedger(v.db,v.ownerId),total=this.dawnCreekOrchardSugarBagTotal(v.playerBag);
      if(total===null||!this.dawnCreekOrchardSugarLedgerMatches(row,v.playerBag)||!v.current()||!p.current())return false;
      const next=new Map(v.playerBag);
      this.itemCounts.set(v.ownerId,next);this.inventoryTotals.set(v.ownerId,total);
      return this.dawnCreekOrchardSugarHotBagMatches(v.ownerId,v.playerBag)&&v.current()&&p.current();
    }catch{return false;}
  }

  /** First staged target or terminal same-room resume. The ordinary join
   * body/profile machinery is reached only inside the actual scoped file
   * transaction, with no starter branch and no caller-supplied room identity. */
  joinDawnCreekOrchardSugarSelected(root:object,world:NativeWorld,landing:TrustedVisitLanding,
      saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const no=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'五地供给同档原生本人访次待核'});
    const kind=saved?'resume':landing.profileRoom===null?'admit':'stage';
    const v=this.dawnCreekOrchardSugarScope(root,world,kind,'active');
    if(!v||!saved&&!v.mayCheckpointPlayer()||this.#dawnCreekOrchardSugarJoin!==null||
       this.#dawnCreekKilnArchiveJoin!==null||this.#dawnCreekOrchardJoin!==null||this.#dawnTwoWaterlinesJoin!==null||this.#dawnWestRoundtripJoin!==null||
       !RoomRuntime.prototype.confirmsDawnCreekOrchardSugarRoomAbsent.call(this,root,world)||
       landing.actorId!==v.ownerId||!v.current())return no();
    try{
      let prior:Uint8Array|null=null;
      const tick=this.state.meta.tick;
      if(saved){
        if(v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit)return no();
        const old=loadReconnectSnapshot(v.db,this.id,v.ownerId);
        if(landing.profileRoom!==this.id||(tick!==0&&tick!==saved.tick)||v.tick!==v.frame||v.frame!==world.frame||
           saved.tick!==v.tick||!old||!(saved.snapshot instanceof Uint8Array)||old.length!==saved.snapshot.length||
           !old.every((b,i)=>b===saved.snapshot[i])||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})?.role!==RoomRole.OWNER)return no();
        const full=decodePacket(old),people=full.upserts.filter(x=>x.kind===EntityKind.PLAYER),owner=people[0];
        if(full.op!==PacketOp.FULL||full.bytesConsumed!==old.length||full.tick!==saved.tick||people.length!==1||
           owner?.id!==v.ownerId||owner.fields.x!==dequantizePos(quantizePos(landing.x))||
           owner.fields.y!==dequantizePos(quantizePos(landing.y))||owner.fields.z!==0||
           owner.fields.weaponId!==0||owner.fields.heldItemId!==0)return no();
        prior=old;
      }else if(kind==='admit'){
        if(v.visit!==0||v.region!=='dawn'||v.writerGeneration!==0||v.journal.active.visit!==0||
           v.journal.active.region!=='dawn'||v.journal.receipts.length!==0||world.frame!==0||tick!==0||
           landing.profileRoom!==null||landing.x!==4.5||landing.y!==12.5||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})!==undefined)return no();
      }else{
        const staged=v.stageLanding;
        if(!staged||landing.profileRoom!==staged.fromRoomId||tick!==world.frame||
           landing.x!==staged.x||landing.y!==staged.y||
           !loadReconnectSnapshot(v.db,staged.fromRoomId,v.ownerId))return no();
      }
      const bag=observePlayerLedger(v.db,v.ownerId);
      if(!this.dawnCreekOrchardSugarLedgerMatches(bag,v.playerBag)||!v.current())return no();
      if(saved)this.state.meta.tick=saved.tick;
      this.#dawnCreekOrchardSugarJoin=Object.freeze({root,kind,landing,previous:prior,world});
      const joined=RoomRuntime.prototype.join.call(this,{userId:v.ownerId},landing);
      return joined.ok&&this.dawnCreekOrchardSugarHotBagMatches(v.ownerId,v.playerBag)&&v.current()&&
        (saved||v.mayCheckpointPlayer())?joined:no();
    }catch{return no();}finally{this.#dawnCreekOrchardSugarJoin=null;}
  }

  /** Only for the File's real closed-room cold terrain cut, never a public
   * setter. Restore the other room's real saved clock without adding a body. */
  syncDawnCreekOrchardSugarRoomTick(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekOrchardSugarScope(root,world,'resume','active');
    if(!v||!RoomRuntime.prototype.confirmsDawnCreekOrchardSugarRoomAbsent.call(this,root,world)||
       v.frame!==v.tick||world.frame!==v.tick||(this.state.meta.tick!==0&&this.state.meta.tick!==v.tick))return false;
    this.state.meta.tick=v.tick;
    return v.current()&&this.state.meta.tick===world.frame;
  }

  /** This only applies once an actual idle File verdict has selected which
   * side may be removed. It never leaves via the ordinary save-again path. */
  settleDawnCreekOrchardSugarRemoval(root:object,world:NativeWorld,expectedBodyRef:string|null):boolean{
    const v=this.dawnCreekOrchardSugarScope(root,world,'settle','idle');
    if(!v)return false;
    if(expectedBodyRef===null)return RoomRuntime.prototype.confirmsDawnCreekOrchardSugarRoomAbsent.call(this,root,world);
    const p=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(this,root,world);
    if(!p?.current()||p.bodyRef!==expectedBodyRef||!v.current()||
       !this.dawnCreekOrchardSugarHotBagMatches(v.ownerId,v.playerBag))return false;
    try{
      this.itemCounts.delete(v.ownerId);
      this.inventoryTotals.delete(v.ownerId);
      this.purgeSeat(v.ownerId);
      return v.current()&&RoomRuntime.prototype.confirmsDawnCreekOrchardSugarRoomAbsent.call(this,root,world);
    }catch{return false;}
  }

  moveDawnCreekOrchardSugarSelected(root:object,world:NativeWorld,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const v=this.dawnCreekOrchardSugarScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit||!p?.current()||this.#dawnCreekOrchardSugarMoving)
      return {allowed:false,worldRejected:true};
    this.#dawnCreekOrchardSugarMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,v.ownerId,intent);}
    finally{this.#dawnCreekOrchardSugarMoving=false;}
  }

  advanceDawnCreekOrchardSugarSelected(root:object,world:NativeWorld):boolean{
    const v=this.dawnCreekOrchardSugarScope(root,world,'move','idle'),
      p=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(this,root,world);
    if(!v||v.journal.active.visit!==v.visit||v.journal.active.region!==v.region||v.writerGeneration!==v.visit||!p?.current()||
       this.#dawnCreekOrchardSugarStepping||world.frame>=0xffffffff)return false;
    const prev=world.frame,body=p.body;
    this.#dawnCreekOrchardSugarStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return world.frame===prev+1&&this.state.meta.tick===prev+1&&
        world.physics.bodies.get(v.ownerId)===body&&world.playerCount===1&&this.members.size===1&&
        this.members.get(v.ownerId)?.role===RoomRole.OWNER;
    }catch{return false;}finally{this.#dawnCreekOrchardSugarStepping=false;}
  }

  /** Only an actual newly selected nine-region physical file, not a room id,
   * may bind this authority. Returned methods are lexical and expire outside
   * the File's current synchronous operation. The room never becomes a
   * normal scheduler/default entrance. */
  private isNineRegionRoom():boolean {
    return this.#nineRegionBound||(this.db instanceof SqliteDb&&isNineRegionNativeRaw(SqliteDb.prototype.connection.call(this.db)));
  }
  bindNineRegionSelected(scope:NineScope,region:NineLocation,world:NativeWorld,terrainEpochRef:string) {
    if(this.#nineRegionBound||!nineLocation(region)||!this.isNineRegionRoom()||!isNativeWorld(world)||
       !hasExactNativeWorldPrototype(world)||!(this.db instanceof SqliteDb)||this.worldSaveHost!==world||
       this.id!==scope.roomIds[region]||world.roomId!==this.id||this.state.roomId!==this.id||
       this.ownerId!==scope.ownerId||this.status!==RoomStatus.OPEN||
       !/^[0-9a-f]{64}$/.test(terrainEpochRef))return null;
    const db=this.db,raw=SqliteDb.prototype.connection.call(db),owner=scope.ownerId,room=this;
    type Operation='install'|'resume'|'capture'|'cross'|'move'|'chapter'|'pin';
    const phase=()=>readNineNativeTransactionActive(raw);
    const authorized=(...ops:Operation[])=>{
      const p=phase();
      return (p===true||p===false)&&!held&&room.#nineRegionBound&&
        room.db===db&&room.worldSaveHost===world&&world.roomId===room.id&&room.state.roomId===room.id&&
        room.status===RoomStatus.OPEN&&isNineRegionNativeRaw(raw)&&
        ops.some(op=>isCurrentNineFileOperation(raw,scope,op,p?'active':'idle'));
    };
    let held=false,atRef:NineCheckpoint|null=null;
    const hold=()=>{held=true;};
    const empty=()=>room.members.size===0&&room.visitLedgers.size===0&&room.memberGens.size===0&&
      room.pendingWorldRemovals.size===0&&room.state.players.length===0&&world.playerCount===0&&
      !room.itemCounts.has(owner)&&!room.inventoryTotals.has(owner)&&!world.physics.bodies.has(owner)&&
      !world.vitalsOf(owner)&&world.exportPlayerSnapshots().length===0;
    const sameAt=(at:NineCheckpoint)=>!!atRef&&at.region===region&&at.visit===atRef.visit&&
      at.writerGeneration===atRef.writerGeneration&&at.bodyRef===atRef.bodyRef&&
      at.inboundRef===atRef.inboundRef&&at.inboundSeam===atRef.inboundSeam&&at.checkpoint===atRef.checkpoint;
    const any=()=>authorized('install','resume','capture','cross','move','chapter','pin');
    const nativePhysical=()=>{
      const b=world.physics.bodies.get(owner),p=world.vitalsOf(owner),row=room.playerState(owner);
      return !!b&&b.id===owner&&b.state===BodyState.NORMAL&&b.radius===RADIUS_PLAYER&&b.z===0&&b.vz===0&&
        b.carriedBy===null&&b.carrying===null&&!!row&&!!p&&!p.downed&&p.hp>0&&p.hp<=p.maxHp&&
        Number.isFinite(b.x)&&Number.isFinite(b.y)&&row.weaponId===0&&row.heldItemId===0;
    };
    const baseProfile=()=>{
      const all=world.exportPlayerSnapshots(),a=all[0];
      return all.length===1&&!!a&&a.userId===owner&&a.level===1&&a.exp===0&&
        a.talent?.length===0&&a.equipment?.length===0&&(a.heldItemId??0)===0&&(world.weaponOf(owner)??0)===0;
    };
    const pin=(at:NineCheckpoint):NineBodyPin|null=>{
      if(!any()||!sameAt(at)||!nativePhysical()||!baseProfile()||room.members.size!==1||room.visitLedgers.size!==1||
         room.memberGens.size!==1||room.pendingWorldRemovals.size!==0||room.state.players.length!==1||
         world.playerCount!==1||room.members.get(owner)?.role!==RoomRole.OWNER||
         room.state.meta.tick!==world.frame)return null;
      const native=room.pinOriginalNativeStoryActor(db,world,owner),body=world.physics.bodies.get(owner),frame=world.frame;
      if(!native||!body||!native()||!Number.isSafeInteger(frame)||frame<0||frame>0xffffffff)return null;
      const foot=Object.freeze({x:body.x,y:body.y,z:body.z});
      const current=()=>any()&&sameAt(at)&&native()&&nativePhysical()&&baseProfile()&&world.frame===frame&&
        room.state.meta.tick===frame&&room.members.size===1&&world.playerCount===1&&
        world.physics.bodies.get(owner)===body&&body.x===foot.x&&body.y===foot.y&&body.z===foot.z;
      return current()?Object.freeze({body,bodyRef:at.bodyRef,foot,frame,tick:frame,terrainEpochRef,current}):null;
    };
    const bagMatches=(image:ReadonlyMap<number,number>,actual:ReadonlyMap<number,number>|undefined)=>{
      let n=0;
      for(const [id,count] of image){
        if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(count)||count<1)return false;
        n+=count;if(!Number.isSafeInteger(n))return false;
      }
      return !!actual&&room.inventoryTotals.get(owner)===n&&image.size===actual.size&&
        [...image].every(([id,count])=>actual.get(id)===count);
    };
    const storedBag=():ReadonlyMap<number,number>|null=>{
      const read=observePlayerLedger(db,owner);
      return (read.kind==='canonical-empty'||read.kind==='canonical-positive')&&read.ledger&&!read.ledger.drift?
        read.ledger.counts:null;
    };
    const sameBytes=(a:Uint8Array|undefined,b:Uint8Array)=>!!a&&a.length===b.length&&a.every((v,i)=>v===b[i]);
    const sync=()=>{
      if(!authorized('resume')||phase()!==true||!empty()||atRef!==null||room.state.meta.tick!==0&&
         room.state.meta.tick!==world.frame||!Number.isSafeInteger(world.frame))return false;
      const row=raw.get('SELECT world_tick,status,owner_id FROM main.rooms WHERE id=?',[room.id]);
      if(!row||row.world_tick!==world.frame||row.status!==RoomStatus.CLOSED||row.owner_id!==owner)return false;
      room.state.meta.tick=world.frame;return authorized('resume');
    };
    const join=(at:NineCheckpoint,foot:NineFoot,profileRoom:string|null,previous:Uint8Array|null)=>{
      const parsed=parseNineCheckpoint(at);
      const op=previous?'resume':profileRoom===null?'install':'cross';
      if(!parsed||parsed.region!==region||!authorized(op)||phase()!==true||atRef!==null||!empty()||
         room.#nineRegionJoining!==null||!Number.isFinite(foot.x)||!Number.isFinite(foot.y)||foot.z!==0||
         world.frame!==room.state.meta.tick||!storedBag())return false;
      const source=profileRoom===null?null:loadReconnectSnapshot(db,profileRoom,owner);
      if(profileRoom===null&&(at.visit!==0||region!=='dawn'||world.frame!==0||storedBag()?.size!==0||
         db.get('room_players',{room_id:room.id,user_id:owner})!==undefined))return false;
      if(profileRoom!==null&&!source)return false;
      if(previous&&(!sameBytes(source??undefined,previous)||profileRoom!==room.id||
         db.get('room_players',{room_id:room.id,user_id:owner})?.role!==RoomRole.OWNER))return false;
      if(previous){
        try{
          const p=decodePacket(previous),players=p.upserts.filter(e=>e.kind===EntityKind.PLAYER);
          if(p.op!==PacketOp.FULL||p.bytesConsumed!==previous.length||p.tick!==world.frame||players.length!==1||
             players[0]?.id!==owner||players[0].fields.x!==dequantizePos(quantizePos(foot.x))||
             players[0].fields.y!==dequantizePos(quantizePos(foot.y))||players[0].fields.z!==0)return false;
        }catch{return false;}
      }
      const current=()=>authorized(op)&&phase()===true;
      const landing:TrustedVisitLanding=Object.freeze({actorId:owner,profileRoom,x:foot.x,y:foot.y,
        check(kind:Parameters<TrustedVisitLanding['check']>[0]){if(!current())return false;if(kind==='empty')return empty();
          const b=world.physics.bodies.get(owner);return nativePhysical()&&!!b&&b.x===foot.x&&b.y===foot.y&&b.z===0;}});
      room.#nineRegionJoining=Object.freeze({landing,previous,current});
      room.lastRestoreApplied=null;
      try{
        const joined=RoomRuntime.prototype.join.call(room,{userId:owner},landing);
        if(!joined.ok||!current()||(profileRoom!==null&&room.lastRestoreApplied!==1)){
          hold();throw Error('Nine native join did not prove its exact hot seat/profile');
        }
        atRef=parsed;
        const p=pin(parsed),bag=storedBag();
        return !!p?.current()&&p.foot.x===foot.x&&p.foot.y===foot.y&&!!bag&&
          bagMatches(bag,room.itemCounts.get(owner))&&room.lastStartingInventory?.verdict==='SKIPPED'&&
          room.lastStartingInventory.total===0&&(!previous||sameBytes(loadReconnectSnapshot(db,room.id,owner),previous));
      }catch(e){hold();throw e;}finally{room.#nineRegionJoining=null;}
    };
    const capture=(at:NineCheckpoint)=>{
      if(!authorized('capture','cross','install','chapter','move')||phase()!==true||room.#nineRegionCheckpointing)return false;
      const p=pin(at),bag=storedBag();
      if(!p?.current()||!bag||!bagMatches(bag,room.itemCounts.get(owner)))return false;
      room.#nineRegionCheckpointing=true;
      try{
        RoomRuntime.prototype.checkpointVisit.call(room,db,owner);
        const changed=raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
          [p.frame,room.id,owner,RoomStatus.CLOSED]);
        const profile=raw.get('SELECT pos_x,pos_y,pos_z,hp,max_hp FROM main.users WHERE id=?',[owner]);
        const hp=world.vitalsOf(owner),read=storedBag();
        return changed.changes===1&&!!profile&&!!hp&&profile.pos_x===p.foot.x&&profile.pos_y===p.foot.y&&
          profile.pos_z===p.foot.z&&profile.hp===hp.hp&&profile.max_hp===hp.maxHp&&!!read&&
          bagMatches(read,room.itemCounts.get(owner))&&p.current();
      }catch{return false;}finally{room.#nineRegionCheckpointing=false;}
    };
    const remove=(at:NineCheckpoint)=>{
      if(!authorized('cross')||phase()!==false||!sameAt(at)||!pin(at)?.current())return false;
      try{
        room.itemCounts.delete(owner);room.inventoryTotals.delete(owner);room.purgeSeat(owner);
        if(!empty())return false;atRef=null;return authorized('cross');
      }catch{return false;}
    };
    const move=(at:NineCheckpoint,foot:NineFoot):NineBodyPin|null=>{
      if(!authorized('move')||phase()!==true||room.#nineRegionMoving||room.#nineRegionStepping)return null;
      const p=pin(at);if(!p?.current()||!Number.isFinite(foot.x)||!Number.isFinite(foot.y)||foot.z!==0||
         Math.hypot(foot.x-p.foot.x,foot.y-p.foot.y)>0.100001||p.frame>=0xffffffff)return null;
      const prior=world.frame;
      try{
        // A full native step once, then submit native displacement using this
        // real frame's anti-cheat budget (same ordering as the selected prior
        // routes). Any uncertain hot advancement requires quarantine.
        room.#nineRegionStepping=true;RoomRuntime.prototype.step.call(room,null);room.#nineRegionStepping=false;
        const stepped=pin(at);if(!stepped?.current()||stepped.body!==p.body||stepped.frame!==prior+1||
           stepped.foot.x!==p.foot.x||stepped.foot.y!==p.foot.y){hold();throw Error('Nine native frame became uncertain');}
        if(foot.x!==p.foot.x||foot.y!==p.foot.y){
          room.#nineRegionMoving=true;
          const moved=RoomRuntime.prototype.applyMove.call(room,owner,{tick:stepped.frame,x:foot.x,y:foot.y,z:0,speedMul:1});
          if(!moved.allowed){hold();throw Error('Nine native frame advanced before refused move');}
        }
        const q=pin(at);
        if(!q?.current()||q.body!==p.body||q.frame!==prior+1||
           Math.hypot(q.foot.x-p.foot.x,q.foot.y-p.foot.y)>0.100001){hold();throw Error('Nine native movement postimage unavailable');}
        return q;
      }catch(e){hold();throw e;}finally{room.#nineRegionMoving=false;room.#nineRegionStepping=false;}
    };
    const publish=(at:NineCheckpoint,before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>)=>{
      const p=pin(at),saved=storedBag();
      if(!authorized('chapter','move','cross')||!p?.current()||!saved||!bagMatches(before,room.itemCounts.get(owner))||
         saved.size!==next.size||![...next].every(([id,count])=>saved.get(id)===count))return false;
      let n=0;for(const [id,count] of next){if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(count)||count<1)return false;n+=count;}
      if(!Number.isSafeInteger(n)||!p.current())return false;
      room.itemCounts.set(owner,new Map(next));room.inventoryTotals.set(owner,n);
      return p.current()&&bagMatches(next,room.itemCounts.get(owner));
    };
    /** Only on a committed or definitely rolled-back file cut. An omitted
     * lane stage must not leave a stale hot bag/seat when the SQLite rows
     * returned to their preimage. This is read-only, never a second writer. */
    const validateHot=(at:NineCheckpoint)=>{
      if(phase()!==false||!any())return false;
      const p=pin(at),saved=storedBag(),hp=world.vitalsOf(owner),row=room.playerState(owner);
      if(!p?.current()||!saved||!bagMatches(saved,room.itemCounts.get(owner))||!hp||!row)return false;
      const u=raw.get('SELECT pos_x,pos_y,pos_z,dir,hp,max_hp,level,exp,talent_json,weapon_id,held_item_id FROM main.users WHERE id=?',[owner]);
      const status=raw.get('SELECT world_tick,status,owner_id FROM main.rooms WHERE id=?',[room.id]);
      const member=db.get('room_players',{room_id:room.id,user_id:owner}),blob=loadReconnectSnapshot(db,room.id,owner);
      const actors=world.exportPlayerSnapshots(),actor=actors[0],ledger=room.exportPlayerLedgers().get(owner);
      if(!ledger||Object.keys(ledger.quests??{}).length!==0||(ledger.mainline??0)!==0||(ledger.witness?.length??0)!==0||
         !u||!status||!blob||member?.role!==RoomRole.OWNER||status.owner_id!==owner||status.status!==RoomStatus.CLOSED||
         status.world_tick!==p.frame||u.pos_x!==p.foot.x||u.pos_y!==p.foot.y||u.pos_z!==p.foot.z||
         u.dir!==row.dir||u.hp!==hp.hp||u.max_hp!==hp.maxHp||u.level!==1||u.exp!==0||u.talent_json!=='[]'||
         (u.weapon_id??0)!==0||(u.held_item_id??0)!==0||
         actors.length!==1||!actor||actor.userId!==owner||actor.x!==p.foot.x||actor.y!==p.foot.y||
         actor.level!==u.level||actor.exp!==u.exp||actor.hp!==hp.hp)return false;
      try{
        const full=decodePacket(blob),users=full.upserts.filter(e=>e.kind===EntityKind.PLAYER),
          nativeRooms=full.upserts.filter(e=>e.kind===EntityKind.ROOM),f=users[0]?.fields;
        return full.op===PacketOp.FULL&&full.bytesConsumed===blob.length&&full.tick===p.frame&&full.ackedSeq===-1&&full.removed.length===0&&
          nativeRooms.length===1&&nativeRooms[0]?.id===room.id&&users.length===1&&users[0]?.id===owner&&!!f&&
          f.x===dequantizePos(quantizePos(p.foot.x))&&f.y===dequantizePos(quantizePos(p.foot.y))&&
          f.z===0&&f.hp===hp.hp&&f.maxHp===hp.maxHp&&f.dir===row.dir&&f.level===u.level&&
          f.weaponId===0&&f.heldItemId===0&&p.current();
      }catch{return false;}
    };
    // A real bound construction occurs only while this actual physical file
    // is installing or resuming. No ordinary Room can mint this closure.
    const rawPhase=phase();
    if(rawPhase!==true||!empty()||
       !['install','resume'].some(op=>isCurrentNineFileOperation(raw,scope,op as 'install'|'resume','active')))return null;
    room.#nineRegionBound=true;
    return Object.freeze({pin,empty:()=>any()&&empty(),sync,join,capture,remove,move,publish,validateHot,hold});
  }

  /** The new owner-only archive File has no ordinary role, route, command or frame authority. */
  private isOriginalArchiveCaseRelayRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalArchiveCaseRelayPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  private archiveCaseRelayScope(root:object,world:NativeWorld,operation:'move'|'pin'|'admit'|'resume'|'turn'|'capture',
      phase:'idle'|'active'){
    if(!(this.db instanceof SqliteDb)||!this.isOriginalArchiveCaseRelayRoom()||!isNativeWorld(world)||
       this.worldSaveHost!==world||this.id!==world.roomId||this.state.roomId!==this.id||this.status!==RoomStatus.OPEN)return null;
    const raw=SqliteDb.prototype.connection.call(this.db);
    if(readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return null;
    const v=readArchiveCaseRelayRoomRoot(root,operation,this,world,raw,phase);
    return v?.db===this.db&&v.ownerId===this.ownerId&&v.current()?v:null;
  }

  confirmsArchiveCaseRelayRoomAbsent(file:OriginalArchiveCaseRelayFile,world:NativeWorld):boolean{
    const v=readOriginalArchiveCaseRelayFile(file);
    if(!v||!v.ownsRoom(this,world)||!isNativeWorld(world)||this.db!==v.db||this.worldSaveHost!==world||
       !this.isOriginalArchiveCaseRelayRoom()||this.status!==RoomStatus.OPEN)return false;
    const actor=v.ownerId;
    return this.members.size===0&&this.visitLedgers.size===0&&this.memberGens.size===0&&
      this.pendingWorldRemovals.size===0&&this.state.players.length===0&&world.playerCount===0&&
      !this.itemCounts.has(actor)&&!this.inventoryTotals.has(actor)&&!world.physics.bodies.has(actor)&&
      !world.vitalsOf(actor)&&world.exportPlayerSnapshots().length===0&&v.ownsRoom(this,world);
  }

  pinArchiveCaseRelayActor(file:OriginalArchiveCaseRelayFile,world:NativeWorld,phase:'idle'|'active'){
    const v=readOriginalArchiveCaseRelayFile(file);
    if(!v||!v.ownsRoom(this,world)||!isNativeWorld(world)||this.db!==v.db||
       this.worldSaveHost!==world||!this.isOriginalArchiveCaseRelayRoom()||this.status!==RoomStatus.OPEN||
       this.members.size!==1||this.visitLedgers.size!==1||this.memberGens.size!==1||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==1||world.playerCount!==1)return null;
    const selected=()=>v.current(phase)||(phase==='active'&&v.coldCurrent('active'));
    if(!selected())return null;
    const actor=v.ownerId,seat=this.members.get(actor),generation=this.memberGens.get(actor),
      real=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,v.db,world,actor),
      body=world.physics.bodies.get(actor),frame=world.frame;
    if(!seat||!seat.connected||seat.role!==RoomRole.OWNER||generation===undefined||!real?.()||!body||body.id!==actor||
       this.state.meta.tick!==frame||!Number.isInteger(frame)||frame<0||frame>0xffffffff)return null;
    const seatRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      'archive-case-relay-native-seat@1',v.worldSaveId,v.saveEpoch,v.installation,this.id,v.terrainEpochRef,actor,generation,
    ])).digest('hex');
    const current=()=>selected()&&v.ownsRoom(this,world)&&real()&&
      this.members.size===1&&this.visitLedgers.size===1&&this.memberGens.size===1&&this.pendingWorldRemovals.size===0&&
      this.state.players.length===1&&world.playerCount===1&&this.members.get(actor)===seat&&seat.connected&&
      seat.role===RoomRole.OWNER&&this.memberGens.get(actor)===generation&&world.physics.bodies.get(actor)===body&&
      world.frame===frame&&this.state.meta.tick===frame;
    return current()?Object.freeze({body,seatRef,frame,tick:frame,current}):null;
  }

  checkpointArchiveCaseRelayActor(root:object,world:NativeWorld):boolean{
    const v=this.archiveCaseRelayScope(root,world,'capture','active')??
      this.archiveCaseRelayScope(root,world,'turn','active')??this.archiveCaseRelayScope(root,world,'admit','active');
    const p=v&&RoomRuntime.prototype.pinArchiveCaseRelayActor.call(this,v.file,world,'active');
    if(!v||!p?.current()||!v.mayCheckpointPlayer()||v.tick!==p.frame||v.frame!==p.frame)return false;
    try{
      RoomRuntime.prototype.checkpointVisit.call(this,v.db,v.ownerId);
      const row=v.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [v.tick,this.id,v.ownerId,RoomStatus.CLOSED]);
      return row.changes===1&&p.current()&&v.current()&&v.mayCheckpointPlayer();
    }catch{return false;}
  }

  joinArchiveCaseRelaySelected(root:object,world:NativeWorld,landing:TrustedVisitLanding,
      saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const no=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'回页本人案卷原生席待核'});
    const kind=saved?'resume':'admit',v=this.archiveCaseRelayScope(root,world,kind,'active');
    if(!v||this.#archiveCaseRelayJoin!==null||landing.actorId!==v.ownerId||
       !RoomRuntime.prototype.confirmsArchiveCaseRelayRoomAbsent.call(this,v.file,world)||!v.current())return no();
    try{
      const bag=observePlayerLedger(v.db,v.ownerId);
      if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0)return no();
      let previous:Uint8Array|null=null;
      if(saved){
        const old=loadReconnectSnapshot(v.db,this.id,v.ownerId);
        if(landing.profileRoom!==this.id||saved.tick!==world.frame||saved.tick!==v.frame||v.tick!==v.frame||
           this.state.meta.tick!==0||!(saved.snapshot instanceof Uint8Array)||!old||
           old.length!==saved.snapshot.length||!old.every((b,i)=>b===saved.snapshot[i])||
           v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})?.role!==RoomRole.OWNER)return no();
        const packet=decodePacket(old),owners=packet.upserts.filter(e=>e.kind===EntityKind.PLAYER);
        if(packet.op!==PacketOp.FULL||packet.tick!==saved.tick||packet.bytesConsumed!==old.length||owners.length!==1||
           owners[0]?.id!==v.ownerId||owners[0].fields.x!==dequantizePos(quantizePos(landing.x))||
           owners[0].fields.y!==dequantizePos(quantizePos(landing.y))||owners[0].fields.z!==0)return no();
        this.state.meta.tick=saved.tick;
        previous=old;
      }else if(landing.profileRoom!==null||landing.x!==16.5||landing.y!==20.5||v.frame!==0||v.tick!==0||
        !v.mayCheckpointPlayer()||this.state.meta.tick!==0||
        v.db.get('room_players',{room_id:this.id,user_id:v.ownerId})!==undefined)return no();
      this.#archiveCaseRelayJoin=Object.freeze({root,world,kind,landing,previous});
      return RoomRuntime.prototype.join.call(this,{userId:v.ownerId},landing);
    }catch{return no();}finally{this.#archiveCaseRelayJoin=null;}
  }

  moveArchiveCaseRelaySelected(root:object,world:NativeWorld,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const v=this.archiveCaseRelayScope(root,world,'move','idle');
    const p=v&&RoomRuntime.prototype.pinArchiveCaseRelayActor.call(this,v.file,world,'idle');
    if(!p?.current()||!v?.current()||this.#archiveCaseRelayMoving)return {allowed:false,worldRejected:true};
    this.#archiveCaseRelayMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,v.ownerId,intent);}
    finally{this.#archiveCaseRelayMoving=false;}
  }

  advanceArchiveCaseRelaySelected(root:object,world:NativeWorld):boolean{
    const v=this.archiveCaseRelayScope(root,world,'move','idle');
    const p=v&&RoomRuntime.prototype.pinArchiveCaseRelayActor.call(this,v.file,world,'idle');
    if(!p?.current()||!v?.current()||this.#archiveCaseRelayStepping||p.frame>=0xffffffff)return false;
    this.#archiveCaseRelayStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return world.frame===p.frame+1&&this.state.meta.tick===p.frame+1&&world.physics.bodies.get(v.ownerId)===p.body&&
        world.playerCount===1&&this.members.size===1&&this.members.get(v.ownerId)?.role===RoomRole.OWNER;
    }catch{return false;}finally{this.#archiveCaseRelayStepping=false;}
  }

  private isSugarOwnLocalRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalSugarOwnLocalNativeConnection(SqliteDb.prototype.connection.call(this.db));
  }
  private isDawnCreekKilnArchiveRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalDawnCreekKilnArchivePrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }
  isDawnCreekOrchardSugarRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalDawnCreekOrchardSugarPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  private sugarOwnLocalScope(root:SugarOwnLocalRoot,world:NativeWorld,phase:'active'|'idle'){
    if(!(this.db instanceof SqliteDb)||!this.isSugarOwnLocalRoom()||!isNativeWorld(world)||
       !hasExactNativeWorldPrototype(world)||Object.getPrototypeOf(this)!==RoomRuntime.prototype)return null;
    const db=this.db,raw=SqliteDb.prototype.connection.call(db),v=readSugarOwnLocalRoot(root,raw,phase);
    return v&&v.room===this&&v.world===world&&v.ownerId===this.ownerId&&v.raw===raw&&v.current()?
      Object.freeze({...v,db}):null;
  }

  /** Same source-specific nominal File root as the active native writer. */
  pinSugarOwnLocalActor(root:SugarOwnLocalRoot,world:NativeWorld){
    if(!(this.db instanceof SqliteDb))return null;
    const active=readOriginalNodeSqliteNativeTransactionActive(SqliteDb.prototype.connection.call(this.db));
    if(active!==true&&active!==false)return null;
    const phase=active?'active':'idle',v=this.sugarOwnLocalScope(root,world,phase);
    if(!v||this.members.size!==1||this.visitLedgers.size!==1||this.memberGens.size!==1||
       this.pendingWorldRemovals.size!==0||this.state.players.length!==1||world.playerCount!==1)return null;
    const actor=v.ownerId,seat=this.members.get(actor),gen=this.memberGens.get(actor),body=world.physics.bodies.get(actor),
      native=RoomRuntime.prototype.pinOriginalNativeStoryActor.call(this,v.db,world,actor),frame=world.frame;
    if(!seat||seat.role!==RoomRole.OWNER||!seat.connected||gen===undefined||!body||body.id!==actor||!native?.()||
       this.state.meta.tick!==frame||!Number.isSafeInteger(frame)||frame<0||frame>0xffffffff)return null;
    const bodyRef=createHmac('sha256',this.authSecret).update(JSON.stringify([
      'sugar-own-local-native-seat@1',v.scope.worldSaveId,v.scope.saveEpoch,v.scope.installation,this.id,
      v.scope.terrainEpochRef,actor,gen,
    ])).digest('hex');
    const current=()=>!!this.sugarOwnLocalScope(root,world,phase)&&v.current()&&native()&&
      this.members.size===1&&this.visitLedgers.size===1&&this.memberGens.size===1&&this.pendingWorldRemovals.size===0&&
      this.state.players.length===1&&world.playerCount===1&&this.members.get(actor)===seat&&seat.role===RoomRole.OWNER&&
      seat.connected&&this.memberGens.get(actor)===gen&&world.physics.bodies.get(actor)===body&&
      world.frame===frame&&this.state.meta.tick===frame;
    return current()?Object.freeze({body,bodyRef,frame,current}):null;
  }

  /** Only the genuine original private owner and its fresh/cold exact body. */
  joinSugarOwnLocalSelected(root:SugarOwnLocalRoot,world:NativeWorld,landing:TrustedVisitLanding,
      saved:Readonly<{tick:number;snapshot:Uint8Array}>|null):JoinResult{
    const deny=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'糖汐滩本人新私档待核'});
    const v=this.sugarOwnLocalScope(root,world,'active');
    if(!v||v.operation!==(saved?'resume':'admit')||this.#sugarOwnLocalJoin!==null||this.status!==RoomStatus.OPEN||
       this.members.size!==0||this.visitLedgers.size!==0||this.memberGens.size!==0||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==0||world.playerCount!==0||world.physics.bodies.has(v.ownerId)||
       landing.actorId!==v.ownerId||v.frame!==v.tick||v.frame!==world.frame||
       (this.state.meta.tick!==0&&this.state.meta.tick!==v.frame)||
       (saved?landing.profileRoom!==this.id:landing.profileRoom!==null||landing.x!==10.5||landing.y!==18.5))return deny();
    try{
      const bag=observePlayerLedger(v.db,v.ownerId),d=v.db.get('room_players',{room_id:this.id,user_id:v.ownerId});
      if((bag.kind!=='canonical-empty'&&bag.kind!=='canonical-positive')||!this.sugarOwnLocalCounts(bag.ledger.counts)||
         bag.ledger.total>4||(saved?d?.role!==RoomRole.OWNER:bag.kind!=='canonical-empty'||d!==undefined||v.frame!==0))return deny();
      let previous:Uint8Array|null=null;
      if(saved){
        const actual=loadReconnectSnapshot(v.db,this.id,v.ownerId);
        if(!(saved.snapshot instanceof Uint8Array)||saved.tick!==v.frame||!actual||
           !actual.every((b,i)=>b===saved.snapshot[i])||actual.length!==saved.snapshot.length)return deny();
        const snapshot=decodePacket(actual),players=snapshot.upserts.filter(e=>e.kind===EntityKind.PLAYER),
          owner=players[0],rooms=snapshot.upserts.filter(e=>e.kind===EntityKind.ROOM);
        if(snapshot.op!==PacketOp.FULL||snapshot.tick!==saved.tick||snapshot.ackedSeq!==-1||
           snapshot.bytesConsumed!==actual.length||snapshot.removed.length!==0||snapshot.upserts.length!==2||players.length!==1||owner?.id!==v.ownerId||
           rooms.length!==1||rooms[0]?.id!==this.id||owner.fields.x!==dequantizePos(quantizePos(landing.x))||
           owner.fields.y!==dequantizePos(quantizePos(landing.y))||owner.fields.z!==0||owner.fields.weaponId!==0||owner.fields.heldItemId!==0)return deny();
        previous=actual;
      }
      if(!v.current()||!landing.check('empty'))return deny();
      this.#sugarOwnLocalJoin=Object.freeze({root,world,landing,previous});
      if(saved)this.state.meta.tick=saved.tick;
      const joined=RoomRuntime.prototype.join.call(this,{userId:v.ownerId},landing);
      return joined.ok&&v.current()?joined:deny();
    }catch{return deny();}finally{this.#sugarOwnLocalJoin=null;}
  }

  /** Native actual 32-Hz advance then at most one AC-gated original step.
   * World/physics owns blocked and partial movement; return the real frame
   * even for an ordinary collision so exposure can read the attained foot. */
  advanceSugarOwnLocalSelected(root:SugarOwnLocalRoot,world:NativeWorld,intent:Omit<MoveIntent,'playerId'>|null):boolean{
    const v=this.sugarOwnLocalScope(root,world,'idle'),p=RoomRuntime.prototype.pinSugarOwnLocalActor.call(this,root,world);
    if(!v||v.operation!=='move'||!p?.current()||this.#sugarOwnLocalStepping||this.#sugarOwnLocalMoving||p.frame>=0xffffffff)return false;
    const prev=p.frame,body=p.body,x=body.x,y=body.y,maximum=BASE_MOVE_SPEED*TICK_MS/1000;
    if(intent&&(intent.tick!==prev+1||intent.z!==0||intent.speedMul!==1||
       !Number.isFinite(intent.x)||!Number.isFinite(intent.y)||Math.hypot(intent.x-x,intent.y-y)>maximum+1e-6||
       (intent.x!==x&&intent.y!==y)))return false;
    const same=()=>v.current()&&this.members.size===1&&this.members.get(v.ownerId)?.connected===true&&this.state.meta.tick===prev+1&&
      world.frame===prev+1&&world.physics.bodies.get(v.ownerId)===body&&world.playerCount===1&&body.z===0;
    this.#sugarOwnLocalStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      if(!same())return false;
      if(intent){
        this.#sugarOwnLocalMoving=true;
        try{RoomRuntime.prototype.applyMove.call(this,v.ownerId,intent);}
        finally{this.#sugarOwnLocalMoving=false;}
      }
      return same()&&Math.hypot(body.x-x,body.y-y)<=maximum+1e-6;
    }catch{return false;}finally{this.#sugarOwnLocalStepping=false;}
  }

  checkpointSugarOwnLocalActor(root:SugarOwnLocalRoot,world:NativeWorld):boolean{
    const v=this.sugarOwnLocalScope(root,world,'active'),p=RoomRuntime.prototype.pinSugarOwnLocalActor.call(this,root,world);
    if(!v||v.operation!=='capture'||!p?.current()||p.frame!==v.frame||p.frame!==v.tick||this.#sugarOwnLocalCheckpointing)return false;
    this.#sugarOwnLocalCheckpointing=true;
    try{
      RoomRuntime.prototype.checkpointVisit.call(this,v.db,v.ownerId);
      const q=v.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [v.tick,this.id,v.ownerId,RoomStatus.CLOSED]);
      return q.changes===1&&p.current()&&v.current();
    }catch{return false;}finally{this.#sugarOwnLocalCheckpointing=false;}
  }

  private sugarOwnLocalCounts(counts:ReadonlyMap<number,number>):boolean{
    let total=0;
    for(const [id,n] of counts){
      if(!Number.isSafeInteger(n)||n<=0||n>(id===123?4:id===163?2:id===602?1:0))return false;
      total+=n;
    }
    return total<=4;
  }
  private sameSugarOwnLocalCounts(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>):boolean{
    return a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
  }
  observeSugarOwnLocalBag(root:SugarOwnLocalRoot,world:NativeWorld):Map<number,number>|null{
    if(!(this.db instanceof SqliteDb))return null;
    const phase=readOriginalNodeSqliteNativeTransactionActive(SqliteDb.prototype.connection.call(this.db));
    if(phase!==true&&phase!==false)return null;
    const v=this.sugarOwnLocalScope(root,world,phase?'active':'idle'),
      p=RoomRuntime.prototype.pinSugarOwnLocalActor.call(this,root,world);
    if(!v||!p?.current())return null;
    const counts=this.itemCounts.get(v.ownerId),cold=observePlayerLedger(v.db,v.ownerId);
    if(!counts||!this.sugarOwnLocalCounts(counts)||
       (cold.kind!=='canonical-empty'&&cold.kind!=='canonical-positive')||
       !this.sameSugarOwnLocalCounts(counts,cold.ledger.counts)||this.inventoryTotals.get(v.ownerId)!==cold.ledger.total||
       !p.current()||!v.current())return null;
    return new Map(counts);
  }
  stageSugarOwnLocalBagSources(root:SugarOwnLocalRoot,world:NativeWorld,before:ReadonlyMap<number,number>,
      after:ReadonlyMap<number,number>,action:SugarOwnLocalAction):boolean{
    const v=this.sugarOwnLocalScope(root,world,'active'),p=RoomRuntime.prototype.pinSugarOwnLocalActor.call(this,root,world);
    if(!v||v.operation!=='chapter'||!p?.current()||
       !ownsSugarOwnLocalBagTurn(root,v.raw,before,after,action,'active')||
       !this.sugarOwnLocalCounts(before)||!this.sugarOwnLocalCounts(after))return false;
    const proof=RoomRuntime.prototype.observeSugarOwnLocalBag.call(this,root,world);
    if(!proof||!this.sameSugarOwnLocalCounts(proof,before))return false;
    const delta=(id:number)=>(after.get(id)??0)-(before.get(id)??0),
      a=delta(123),b=delta(163),c=delta(602);
    const allowed=action.startsWith('gather-')?a===1&&b===0&&c===0:
      action==='mill'?a===-2&&b===1&&c===0:action==='bake'?a===0&&b===-2&&c===1:
      action==='park'||action==='receive'?a===0&&b===0&&c===-1:
      action==='retrieve'?a===0&&b===0&&c===1:false;
    if(!allowed||Object.getPrototypeOf(this.ac)!==AntiCheatRoom.prototype||
       this.ac.inventory!==AntiCheatRoom.prototype.inventory)return false;
    const tick=p.frame,capacity=this.carryCapacityOf(v.ownerId),total=[...before.values()].reduce((n,i)=>n+i,0);
    const tokens=new Set<NonNullable<InventoryOp['source']>>(),ops:InventoryOp[]=[];
    for(const id of [123,163,602]){
      const n=delta(id);
      if(n===0)continue;
      if(n<0){ops.push({itemId:id,delta:n});continue;}
      const purpose=id===123?ItemSourcePurpose.GATHER:action==='mill'||action==='bake'?ItemSourcePurpose.CRAFT:ItemSourcePurpose.CHEST_TAKE;
      const s=mintItemSourceToken({actorId:v.ownerId,itemId:id,purpose,tick});
      tokens.add(s);ops.push({itemId:id,delta:n,source:s});
    }
    const verdict=this.ac.inventory(v.ownerId,{tick,ops:Object.freeze(ops),allowedSources:tokens,
      beforeTotal:total,beforeByItem:new Map(before),capacity});
    if(verdict.violation)this.pendingViolations.push(verdict.violation);
    return verdict.allowed&&p.current()&&v.current()&&ownsSugarOwnLocalBagTurn(root,v.raw,before,after,action,'active');
  }
  publishSugarOwnLocalBag(root:SugarOwnLocalRoot,world:NativeWorld,before:ReadonlyMap<number,number>,
      after:ReadonlyMap<number,number>,action:SugarOwnLocalAction):boolean{
    const v=this.sugarOwnLocalScope(root,world,'idle'),p=RoomRuntime.prototype.pinSugarOwnLocalActor.call(this,root,world);
    if(!v||v.operation!=='chapter'||!p?.current()||!ownsSugarOwnLocalBagTurn(root,v.raw,before,after,action,'idle')||
       !this.sugarOwnLocalCounts(before)||!this.sugarOwnLocalCounts(after))return false;
    const counts=this.itemCounts.get(v.ownerId),total=[...before.values()].reduce((n,i)=>n+i,0),
      cold=observePlayerLedger(v.db,v.ownerId);
    if(!counts||!this.sameSugarOwnLocalCounts(counts,before)||this.inventoryTotals.get(v.ownerId)!==total||
       (cold.kind!=='canonical-empty'&&cold.kind!=='canonical-positive')||!this.sameSugarOwnLocalCounts(cold.ledger.counts,after)||
       !v.current()||!p.current())return false;
    // Existing private hot ledger only, after the exact durable V6 and source
    // union have committed. Nothing enters ordinary Room grants/chest actions.
    const ops:InventoryOp[]=[];
    for(const id of [123,163,602]){
      const delta=(after.get(id)??0)-(before.get(id)??0);
      if(delta!==0)ops.push({itemId:id,delta});
    }
    this.applyItemCountDelta(v.ownerId,ops);this.applyItemTotalDelta(v.ownerId,ops);
    // The shared delta helper preserves a zero tombstone. This file's exact
    // V6 image has only positive entries. Remove only a proven exhausted
    // SKU after the active AC source and committed cold image have matched.
    for(const id of [123,163,602])if(!after.has(id)&&counts.get(id)===0)counts.delete(id);
    return this.sameSugarOwnLocalCounts(counts,after)&&this.inventoryTotals.get(v.ownerId)===cold.ledger.total&&
      p.current()&&v.current()&&ownsSugarOwnLocalBagTurn(root,v.raw,before,after,action,'idle');
  }

  private isOriginalOwnNightRackShiftRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalNightOwnRackShiftPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  /** Only the exact held original local Night Kiln file. Fresh is empty and
   * admits one actual selected owner; cold reuses the actual old FULL row. */
  joinOriginalOwnNightRackShiftSelected(file:OriginalNightOwnRackShiftFile,world:NativeWorld,landing:TrustedVisitLanding,
      permit:Readonly<{fresh:OriginalNightOwnRackShiftArrival}|{cold:Readonly<{root:object;tick:number;snapshot:Uint8Array}>}>):JoinResult{
    const cold='cold' in permit?permit.cold:null;
    const deny=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'原夜窑本人席待核'});
    const source=readOriginalNightOwnRackShiftFile(file),db=this.db,actor=this.ownerId;
    if(!source||!isNativeWorld(world)||!(db instanceof SqliteDb)||!this.isOriginalOwnNightRackShiftRoom()||!source.ownsRoom(this,world)||
       source.raw!==SqliteDb.prototype.connection.call(db)||this.originalNightRackShiftJoin!==null||
       this.status!==RoomStatus.OPEN||this.members.size!==0||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==0||world.playerCount!==0||world.physics.bodies.size!==0||this.state.meta.tick!==0||
       this.ownerId!==source.ownerId||landing.actorId!==actor||
       (cold?landing.profileRoom!==this.id:landing.profileRoom!==null||landing.x!==NIGHT_OWN_RACK_SHIFT_LANDING.x||landing.y!==NIGHT_OWN_RACK_SHIFT_LANDING.y))return deny();
    let stable:Uint8Array|null=null;
    try{
      if(cold){
        if(!source.coldCurrent('active')||!ownsOriginalNightOwnRackShiftWorldRoot(cold.root,'resume',world,source.raw)||
           !Number.isSafeInteger(cold.tick)||cold.tick<0||cold.tick>0xffffffff||world.frame!==cold.tick||
           !(cold.snapshot instanceof Uint8Array))return deny();
        const durable=loadReconnectSnapshot(db,this.id,actor);
        if(!durable||durable.length!==cold.snapshot.length||!durable.every((v,i)=>v===cold.snapshot[i]))return deny();
        const packet=readOriginalNightOwnRackShiftNativeFull(durable,this.id,actor,cold.tick);
        if(!packet||packet.player.x!==dequantizePos(quantizePos(landing.x))||
           packet.player.y!==dequantizePos(quantizePos(landing.y))||packet.player.z!==0||
           db.get('room_players',{room_id:this.id,user_id:actor})?.role!==RoomRole.OWNER)return deny();
        stable=durable;
      }else if(!('fresh' in permit)||!ownsOriginalNightOwnRackShiftArrival(permit.fresh,file,this,world,landing)||
          !source.current('active')||world.frame!==0||db.get('room_players',{room_id:this.id,user_id:actor})!==undefined)return deny();
      const ledger=observePlayerLedger(db,actor);
      if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0)return deny();
      if(cold)this.state.meta.tick=cold.tick;
      this.originalNightRackShiftJoin=Object.freeze({landing,previous:stable,root:cold?.root??null,file,world});
      return RoomRuntime.prototype.join.call(this,{userId:actor},landing);
    }catch{return deny();}
    finally{this.originalNightRackShiftJoin=null;}
  }

  /** Exact true native member/body observation, no carrier, admission,
   * permissions, raw writer or transport produced by this read. */
  pinOriginalOwnNightRackShiftActor(file:OriginalNightOwnRackShiftFile,world:NativeWorld,actorId:string):(()=>boolean)|null{
    const f=readOriginalNightOwnRackShiftFile(file);
    if(!f||!isNativeWorld(world)||this.ownerId!==actorId||f.ownerId!==actorId||this.db!==f.db||
       !this.isOriginalOwnNightRackShiftRoom()||!f.ownsRoom(this,world)||this.members.size!==1||
       this.members.get(actorId)?.role!==RoomRole.OWNER||world.playerCount!==1)return null;
    const born=this.pinOriginalNativeStoryActor(f.db,world,actorId);
    const current=()=>f.ownsRoom(this,world)&&this.members.size===1&&world.playerCount===1&&
      this.members.get(actorId)?.role===RoomRole.OWNER&&born?.()===true;
    return current()?current:null;
  }

  /** Current original C/H-carried move only. The unchanged native AC and
   * physics route still determines success, collision and actual position. */
  moveOriginalOwnNightRackShiftSelected(file:OriginalNightOwnRackShiftFile,world:NativeWorld,
      handle:OriginalNightOwnRackShiftHandle,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const f=readOriginalNightOwnRackShiftFile(file),current=pinOriginalNightOwnRackShiftActor(handle,file,this,world);
    if(!f||!current?.current('idle')||!f.ownsRoom(this,world)||!this.isOriginalOwnNightRackShiftRoom()||
       this.originalNightRackShiftMoving||!f.current('idle'))return {allowed:false,worldRejected:true};
    this.originalNightRackShiftMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,f.ownerId,intent);}
    finally{this.originalNightRackShiftMoving=false;}
  }

  /** The private file owns its terminal/native action writes; retain the
   * original native frame/AC evolution but no competing periodic writer. */
  advanceOriginalOwnNightRackShiftSelected(file:OriginalNightOwnRackShiftFile,world:NativeWorld,
      handle:OriginalNightOwnRackShiftHandle,canStep:()=>boolean):boolean{
    const f=readOriginalNightOwnRackShiftFile(file),member=this.pinOriginalOwnNightRackShiftActor(file,world,this.ownerId);
    if(!f||!member?.()||!pinOriginalNightOwnRackShiftActor(handle,file,this,world)?.current('idle')||
       !f.current('idle')||this.originalNightRackShiftStepping||this.state.meta.tick>=0xffffffff||!canStep())return false;
    const frame=world.frame,tick=this.state.meta.tick;
    this.originalNightRackShiftStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return member()&&canStep()&&f.current('idle')&&world.frame===frame+1&&this.state.meta.tick===tick+1&&
        pinOriginalNightOwnRackShiftActor(handle,file,this,world)?.current('idle')===true;
    }catch{return false;}
    finally{this.originalNightRackShiftStepping=false;}
  }


  private isOriginalWindShiftOrderRoom():boolean{
    return this.db instanceof SqliteDb&&isOriginalWindShiftOrderPrivateNativeRaw(SqliteDb.prototype.connection.call(this.db));
  }

  /** Above ordinary join, require the true selected Windpass driver/root and
   * exact third-place-free landing or previous native V6 profile blob. */
  joinOriginalWindShiftOrderSelected(file:OriginalWindShiftOrderFile,world:NativeWorld,landing:TrustedVisitLanding,
      root:OriginalWindShiftOrderRoot,op:'admit'|'resume'):JoinResult{
    const denied=():JoinResult=>({ok:false,code:'JOIN_FAILED',reason:'原绯樱本人原生入席待核'});
    const f=readOriginalWindShiftOrderFile(file),db=this.db,actor=this.ownerId;
    if(!f||!isNativeWorld(world)||!(db instanceof SqliteDb)||!this.isOriginalWindShiftOrderRoom()||
       !f.ownsRoom(this,world)||f.raw!==SqliteDb.prototype.connection.call(db)||
       !readOriginalWindShiftOrderActorRoot(root,op,this,world,f.raw,'active')||this.#windShiftOrderJoin!==null||
       this.status!==RoomStatus.OPEN||this.members.size!==0||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||
       this.state.players.length!==0||world.playerCount!==0||world.physics.bodies.has(actor)||this.state.meta.tick!==0||
       actor!==f.ownerId||landing.actorId!==actor)return denied();
    let prior:Uint8Array|null=null;
    try{
      if(op==='resume'){
        if(landing.profileRoom!==this.id)return denied();
        const canonical=readOriginalWindShiftOrderActorImage(root),saved=loadReconnectSnapshot(db,this.id,actor);
        if(!canonical||!saved||canonical.tick!==world.frame||canonical.frame!==world.frame||
           !Number.isSafeInteger(canonical.tick)||canonical.tick<0||canonical.tick>0xffffffff||
           canonical.full.length!==saved.length||!saved.every((x,i)=>x===canonical.full[i])||
           db.get('room_players',{room_id:this.id,user_id:actor})?.role!==RoomRole.OWNER)return denied();
        const packet=readOriginalWindShiftOrderNativeFull(saved,this.id,actor,canonical.tick);
        if(!packet||packet.player.x!==dequantizePos(quantizePos(landing.x))||
           packet.player.y!==dequantizePos(quantizePos(landing.y))||packet.player.z!==0)return denied();
        prior=saved;
      }else if(landing.profileRoom!==null||landing.x!==18.5||landing.y!==55.5||world.frame!==0||
                db.get('room_players',{room_id:this.id,user_id:actor})!==undefined)return denied();
      const ledger=observePlayerLedger(db,actor);
      if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0)return denied();
      if(prior)this.state.meta.tick=world.frame;
      this.#windShiftOrderJoin=Object.freeze({landing,previous:prior,root,file,world,op});
      return RoomRuntime.prototype.join.call(this,{userId:actor},landing);
    }catch{return denied();}finally{this.#windShiftOrderJoin=null;}
  }

  pinOriginalWindShiftOrderActor(file:OriginalWindShiftOrderFile,world:NativeWorld,actorId:string):(()=>boolean)|null{
    const f=readOriginalWindShiftOrderFile(file);
    if(!f||!isNativeWorld(world)||this.ownerId!==actorId||f.ownerId!==actorId||this.db!==f.db||
       !this.isOriginalWindShiftOrderRoom()||!f.ownsRoom(this,world)||this.members.size!==1||
       this.members.get(actorId)?.role!==RoomRole.OWNER||world.playerCount!==1)return null;
    const born=this.pinOriginalNativeStoryActor(f.db,world,actorId);
    const current=()=>f.ownsRoom(this,world)&&this.members.size===1&&world.playerCount===1&&
      this.members.get(actorId)?.role===RoomRole.OWNER&&born?.()===true;
    return current()?current:null;
  }

  moveOriginalWindShiftOrderSelected(file:OriginalWindShiftOrderFile,world:NativeWorld,root:OriginalWindShiftOrderRoot,
      handle:OriginalWindShiftOrderHandle,intent:Omit<MoveIntent,'playerId'>):Verdict{
    const f=readOriginalWindShiftOrderFile(file),actor=pinOriginalWindShiftOrderActor(handle,file,this,world);
    if(!f||!actor?.current('idle')||!f.ownsRoom(this,world)||!this.isOriginalWindShiftOrderRoom()||
       !readOriginalWindShiftOrderActorRoot(root,'move',this,world,f.raw,'idle')||
       this.#windShiftOrderMoving||intent.tick!==actor.roomTick||intent.z!==0||intent.speedMul!==1)
      return {allowed:false,worldRejected:true};
    this.#windShiftOrderMoving=true;
    try{return RoomRuntime.prototype.applyMove.call(this,f.ownerId,intent);}
    finally{this.#windShiftOrderMoving=false;}
  }

  advanceOriginalWindShiftOrderSelected(file:OriginalWindShiftOrderFile,world:NativeWorld,root:OriginalWindShiftOrderRoot,
      handle:OriginalWindShiftOrderHandle,canStep:()=>boolean):boolean{
    const f=readOriginalWindShiftOrderFile(file),member=this.pinOriginalWindShiftOrderActor(file,world,this.ownerId);
    if(!f||!member?.()||!pinOriginalWindShiftOrderActor(handle,file,this,world)?.current('idle')||
       !readOriginalWindShiftOrderActorRoot(root,'move',this,world,f.raw,'idle')||
       this.#windShiftOrderStepping||this.state.meta.tick>=0xffffffff||!canStep())return false;
    const frame=world.frame,tick=this.state.meta.tick;
    this.#windShiftOrderStepping=true;
    try{
      RoomRuntime.prototype.step.call(this,null);
      return member()&&canStep()&&world.frame===frame+1&&this.state.meta.tick===tick+1&&
        pinOriginalWindShiftOrderActor(handle,file,this,world)?.current('idle')===true;
    }catch{return false;}finally{this.#windShiftOrderStepping=false;}
  }

  /* ── 4.1 加入 / 重连 ── */

  /**
   * 加入房间。
   *  - **先认证**:凭 `token`(服务端签发,见 `signRoomToken`)确定身份,再谈策略。
   *  - 房间 SLEEPING → 自动唤醒(wake),并把世界帧号接续下去。
   *  - 同名成员处于断线宽限期内 → 走重连路径,返回**逐字节一致**的快照。
   *  - 密码房校验 `passwordHash`;满员拒绝。
   *
   * ## ★★★ 审计 P0-1:为什么认证必须**排在第一条**
   * 旧实现的判据只有 `input.userId === this.ownerId`,而 `input.userId`
   * 在运输层**由客户端串决定**(握手 URL 的 `?userId=`)⇒ 谁都能说自己是房主。
   * 修法不是把那一行改得更聪明,而是**让它左边的输入变成已认证的**:
   * ```
   * 网络边界(ws_server)⇒ 一律 requireToken: true
   * 重连               ⇒ 同一条校验(本方法只有这一个入口,重连走的是同一段)
   * 进程内直连          ⇒ 可信代码,默认不强制(见 RoomRuntimeOptions.requireJoinToken)
   * ```
   * ⚠️ 「缺 token」与「给了坏 token」**分开**:前者是没声明身份(可信路径可省),
   *   后者是伪造 —— 不论 `requireToken` 是什么都直接拒。
   */
  join(input: {
    userId: string;
    passwordHash?: string | null;
    asGuest?: boolean;
    /** 加入凭证(服务端签发)。运输层必填;进程内直连可省。 */
    token?: string;
    /** 强制校验凭证 —— 网络边界一律传 `true`(见 `ws_server.ts` 的 `onHello`)。 */
    requireToken?: boolean;
  }, landing?: TrustedVisitLanding): JoinResult {
    const nineSelected=this.#nineRegionJoining;
    if(this.isNineRegionRoom()&&(!nineSelected||landing!==nineSelected.landing||!nineSelected.current()||
       input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'九区同档仅接本次已核本人原生入席'};
    const privateOrchard=this.originalOrchardJoin,own711=this.isOriginalOwn711Room();
    if(own711&&(!isActualOriginalOwn711JoinInvocation(this,input.userId)||input.userId!==this.ownerId||
       input.requireToken!==true||landing!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'原本人 #711 只支持已核实际本人连接进场'};
    const privateSaltBeacon=this.originalSaltBeaconJoin;
    if(this.isOriginalOwnSaltBeaconRoom()&&(privateSaltBeacon===null||landing===undefined||
       privateSaltBeacon.landing!==landing||input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'原潮盐只支持已核本人新私档进场'};
    const archiveCaseRelay=this.#archiveCaseRelayJoin;
    if(this.isOriginalArchiveCaseRelayRoom()&&(!archiveCaseRelay||landing!==archiveCaseRelay.landing||
       input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined||
       !this.archiveCaseRelayScope(archiveCaseRelay.root,archiveCaseRelay.world,archiveCaseRelay.kind,'active')))
      return {ok:false,code:'JOIN_FAILED',reason:'回页仅支持已核本人私档进场'};
    const privateCloudEmptyKit=this.originalCloudEmptyKitJoin;
    if(this.isOriginalOwnCloudEmptyKitRoom()&&(privateCloudEmptyKit===null||landing===undefined||
       privateCloudEmptyKit.landing!==landing||input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'原云缆只支持已核本人新私档进场'};
    const twoWaterlines=this.#dawnTwoWaterlinesJoin,westRoundtrip=this.#dawnWestRoundtripJoin;
    const creekOrchard=this.#dawnCreekOrchardJoin;
    const creekKilnArchive=this.#dawnCreekKilnArchiveJoin;
    if(this.isDawnCreekKilnArchiveRoom()&&(!creekKilnArchive||landing===undefined||
       creekKilnArchive.landing!==landing||twoWaterlines!==null||westRoundtrip!==null||creekOrchard!==null||
       input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined||
       !this.dawnCreekKilnArchiveScope(creekKilnArchive.root,creekKilnArchive.world,creekKilnArchive.kind,'active')||
       creekKilnArchive.kind!=='resume'&&
         !this.dawnCreekKilnArchiveScope(creekKilnArchive.root,creekKilnArchive.world,creekKilnArchive.kind,'active')?.mayCheckpointPlayer()))
      return {ok:false,code:'JOIN_FAILED',reason:'四地同档只支持已核本人原生入席'};
    const creekOrchardSugar=this.#dawnCreekOrchardSugarJoin;
    if(this.isDawnCreekOrchardSugarRoom()&&(!creekOrchardSugar||landing===undefined||
       creekOrchardSugar.landing!==landing||twoWaterlines!==null||westRoundtrip!==null||creekOrchard!==null||creekKilnArchive!==null||
       input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined||
       !this.dawnCreekOrchardSugarScope(creekOrchardSugar.root,creekOrchardSugar.world,creekOrchardSugar.kind,'active')||
       creekOrchardSugar.kind!=='resume'&&
         !this.dawnCreekOrchardSugarScope(creekOrchardSugar.root,creekOrchardSugar.world,creekOrchardSugar.kind,'active')?.mayCheckpointPlayer()))
      return {ok:false,code:'JOIN_FAILED',reason:'五地供给同档只支持已核本人原生入席'};
    if(this.isDawnTwoWaterlinesRoom()&&(landing===undefined||
       (creekOrchard!==null?twoWaterlines!==null||westRoundtrip!==null||creekOrchard.landing!==landing||
         !this.dawnCreekOrchardScope(creekOrchard.root,creekOrchard.world,creekOrchard.kind,'active')||
         creekOrchard.kind==='stage'&&!this.dawnCreekOrchardScope(creekOrchard.root,creekOrchard.world,'stage','active')?.mayCheckpointPlayer():
       westRoundtrip===null?twoWaterlines?.landing!==landing:
         westRoundtrip.landing!==landing||!this.dawnWestRoundtripScope(westRoundtrip.root,westRoundtrip.world,westRoundtrip.kind,'active')||
         westRoundtrip.kind==='stage'&&!this.dawnWestRoundtripScope(westRoundtrip.root,westRoundtrip.world,'stage','active')?.mayCheckpointPlayer())||
       input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'晨曦双水线只支持已核本人新专档入席'};
    const privateSugar=this.#sugarOwnLocalJoin;
    if(this.isSugarOwnLocalRoom()&&(privateSugar===null||privateSugar.landing!==landing||input.userId!==this.ownerId||
      input.token!==undefined||input.requireToken!==undefined||
      !this.sugarOwnLocalScope(privateSugar.root,privateSugar.world,'active')))return {ok:false,code:'JOIN_FAILED',reason:'糖汐滩只接本人专档实席'};
    const privateNightRackShift=this.originalNightRackShiftJoin;
    if(this.isOriginalOwnNightRackShiftRoom()&&(privateNightRackShift===null||landing===undefined||
       privateNightRackShift.landing!==landing||input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'原夜窑只支持已核本人新私档进场'};
    const privateWindShift=this.#windShiftOrderJoin;
    if(this.isOriginalWindShiftOrderRoom()){
      const f=privateWindShift&&readOriginalWindShiftOrderFile(privateWindShift.file);
      if(!privateWindShift||!f||landing===undefined||privateWindShift.landing!==landing||
         input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined||
         !readOriginalWindShiftOrderActorRoot(privateWindShift.root,privateWindShift.op,this,privateWindShift.world,f.raw,'active'))
        return {ok:false,code:'JOIN_FAILED',reason:'原绯樱只接已核本人原生入席'};
    }
    if(this.isOriginalOwnOrchardRoom()&&(privateOrchard===null||landing===undefined||
       privateOrchard.landing!==landing||input.userId!==this.ownerId||input.requireToken!==undefined||input.token!==undefined))
      return {ok:false,code:'JOIN_FAILED',reason:'原河原只支持已核本人专档进场'};
    if(!originalOrdinaryPlayFrameMayAdvance(this))return {ok:false,code:'JOIN_FAILED',reason:'原普通房存档状态待核'};
    const now = this.clock.nowMs();
    /* ── ① 身份认证(先于一切策略:连房间关没关都不该告诉未认证的人)── */
    const verifyAdmission = input.requireToken === true || this.requireJoinToken || input.token !== undefined;
    let verifiedStorageAdmission=false;
    if (verifyAdmission) {
      const verdict = this.verifyJoinToken(input.userId, input.token);
      if (!verdict.ok) return { ok: false, code: verdict.code, reason: verdict.reason };
      // Old local play may admit a merely claimed ID. This selected durable
      // private drawer requires the existing real verified room credential.
      verifiedStorageAdmission=originalTownStorageSelected(this)&&this.verifyJoinToken===RoomRuntime.prototype.verifyJoinToken&&
        typeof input.userId==='string'&&input.userId.length>0&&verdict.claims.userId===input.userId&&verdict.claims.roomId===this.id;
    }
    if (this.status === RoomStatus.CLOSED) return { ok: false, code: 'ROOM_CLOSED', reason: '房间已关闭' };
    if(this.nativeBountyOwnColdHeld(input.userId))return {ok:false,code:'JOIN_FAILED',reason:'本人悬赏付款结果待核'};

    // The trusted adapter can create a fresh member only. In particular it cannot
    // displace a live/offline seat or move it through the reconnect branch.
    if (landing) {
      if (verifyAdmission || !this.db || input.userId !== landing.actorId ||
          !Number.isFinite(landing.x) || !Number.isFinite(landing.y) ||
          (landing.profileRoom !== undefined && (this.itemCounts.has(input.userId) || this.inventoryTotals.has(input.userId))) ||
          this.members.has(input.userId) || this.playerState(input.userId) ||
          !landing.check('empty')) {
        return { ok: false, code: 'JOIN_FAILED', reason: '未确认本次访次的空闲落脚点' };
      }
    }

    if (this.accessMode === AccessMode.PASSWORD) {
      if (!input.passwordHash || input.passwordHash !== this.passwordHash) {
        return { ok: false, code: 'PASSWORD_MISMATCH', reason: '房间密码错误' };
      }
    }

    // The selected drawer's unresolved actor never gains a fresh native
    // seat or starter from an unknown result. Exact settled retained proof
    // is read-only; an actual original grace seat can resume readback-only.
    const storageHold=this.nativeTownStorageHeld(input.userId)?this.nativeTownStorageHolds.get(input.userId):undefined;
    let storageGraceResume=false;
    if(storageHold!==undefined){
      if(!verifiedStorageAdmission||typeof input.requireToken!=='boolean'||landing!==undefined)return {ok:false,code:'JOIN_FAILED',reason:'本人仓储结果待核'};
      try{
        if(storageHold.proveDetached()&&this.nativeTownStorageHolds.get(input.userId)===storageHold){
          const empty=storageHold.retainedEmptyPairForFreshJoin();
          if(empty==='held')return {ok:false,code:'JOIN_FAILED',reason:'本人仓储结果待核'};
          this.nativeTownStorageHolds.delete(input.userId);
          if(empty==='ready'){
            // Only the detached zero pair this exact old hold protected.
            // Use the unchanged empty-ledger cleanup before ordinary cold load.
            // Never discard the old hold on incomplete cleanup.
            try{
              this.prunePlayerLedger(input.userId);
              if(this.itemCounts.has(input.userId)||this.inventoryTotals.has(input.userId))
                throw Error('Original retained empty drawer pair not pruned');
            }catch{
              if(!this.nativeTownStorageHolds.has(input.userId))this.nativeTownStorageHolds.set(input.userId,storageHold);
              return {ok:false,code:'JOIN_FAILED',reason:'本人仓储结果待核'};
            }
          }
        }else if(storageHold.sameGraceSeat(now))storageGraceResume=true;
        else return {ok:false,code:'JOIN_FAILED',reason:'本人仓储结果待核'};
      }catch{return {ok:false,code:'JOIN_FAILED',reason:'本人仓储结果待核'};}
    }

    // Both ordinary transports supply this boolean, even in local play.
    // In-process admissions omit it; its value is not an authorization here.
    const ordinaryStarter = this.db !== null && typeof input.requireToken === 'boolean';

    if (this.status === RoomStatus.SLEEPING) this.wake();

    /* 宽限期已过的掉线成员:席位已被回收,本次按「访客重进」对待 ——
     * 不恢复原角色(尤其不恢复 ADMIN),必须由房主重新授权。 */
    let demotedFromExpiry = false;
    const stale = this.members.get(input.userId);
    if (stale && !stale.connected) {
      const away = stale.disconnectedAtMs === null ? 0 : now - stale.disconnectedAtMs;
      if (!own711&&away > RECONNECT_GRACE_MS) {
        demotedFromExpiry = true;
        /* ⚠️ 这一支**刻意不**并进 `purgeSeat()` —— 它必须自己把世界侧那一步
           写在**分支内**:`tests/WS-07.test.ts` 的 M8 用**代码态窗口**
           (从 `away > RECONNECT_GRACE_MS` 起 800 字符)钉住「超期分支必须调
           `removePlayer`」,而代码态窗口无法表达"间接调用"。
           ⇒ 与本分支逐字相同的四步,在 `leave()` / `reapExpiredDisconnects()`
           那两条路径上收敛到 `purgeSeat()`(见那里的注释:reap 修前漏了这一支)。
           三条路径的**行为一致**由 WS-FND-106 的 FND106-6 逐条钉住
           (它数的是 host 上真实发生的调用,不是源码文本)。
           ★ 旧注释(仍然成立):世界侧必须**一并**移除 —— 漏了它会让
           「宽限期超期重进」的玩家在模拟层里**留下旧刚体**,而随后 `addPlayer`
           又会 spawn 一次(位置 = 出生点)。 */
        this.rememberDepartedOrdinaryPersonalLedger(input.userId, stale, false);
        this.members.delete(input.userId);
        this.state.players = this.state.players.filter((p) => p.id !== input.userId);
        this.ac.leave(input.userId);
        const hostStale = this.worldSaveHost;
        if (hostStale !== null && typeof hostStale.removePlayer === 'function') {
          hostStale.removePlayer(input.userId);
        }
      }
    }

    const existing = this.members.get(input.userId);
    if (existing) {
      /* ── 重连路径(仍在 30 秒宽限期内) ── */
      if (!existing.connected) {
        /* ★ 重连**不豁免**认证:上面那段 `verifyJoinToken` 是唯一的入口,
           所以「带 ?userId=u_owner 重连」和「首次加入冒充房主」是同一条路、同一个门。
           ★ P1-3(2026-11-19):**过期不等于被拒** —— 若该成员正处于断线宽限期,
           上面那次验签会把「过期」的起算点换成**断线时刻**(口径见
           `reconnectTokenGraceUntilMs`);否则会话一超过 5 分钟,宽限期内重连
           就**必然**被拒(修前的实测形态)。
           重连成功后再**换发**一张新凭证:房间侧顺手而已 —— 实测两个装配层
           调用点(`ws_server.ts:onHello` / `room.colyseus.ts:onJoin`)都**只读**
           `res.ok` / `res.resumed` / `res.snapshot`,**没有一处**把 `res.token`
           回给客户端 ⇒「手里那张老凭证还能不能用」只能由上面那条口径决定。 */
        const userId = input.userId;
        const generation = ordinaryStarter ? this.memberGens.get(userId) : undefined;
        const offlineAt = existing.disconnectedAtMs;
        const player = this.state.players.find((p) => p.id === userId);
        const stillOriginal = (): boolean => this.status !== RoomStatus.CLOSED
          && this.members.get(userId) === existing && !existing.connected
          && offlineAt !== null && existing.disconnectedAtMs === offlineAt
          && player !== undefined && player.id === userId && this.state.players.includes(player);
        const rejectResume = (reason: string): JoinResult => ({ ok: false, code: 'JOIN_FAILED', reason });
        if (!stillOriginal()) return rejectResume('无法确认原来的离线席位与本人快照');
        const storageResumeCurrent=()=>!storageGraceResume||(storageHold!==undefined&&
          this.nativeTownStorageHolds.get(userId)===storageHold&&storageHold.sameGraceSeat(now)&&stillOriginal());
        if(!storageResumeCurrent())return rejectResume('本人仓储原离线席位待核');
        const own711Retained=own711?this.pinOriginalOwn711RetainedSeat(userId,existing):null;
        if(own711&&(!own711Retained?.current('idle',false)||this.snapshotFor!==RoomRuntime.prototype.snapshotFor))
          return rejectResume('原本人木剑离线本人背包/槽待核');
        try {
          const token = this.issueJoinToken(userId);
          /* 不让缺本人投影的 snapshotFor 退回整房，也不在快照未确认时发布上线。 */
          const snapshot = this.snapshotFor(userId);
          if (!(snapshot instanceof Uint8Array) || snapshot.byteLength === 0 || !stillOriginal()) {
            return rejectResume('无法取得原席的本人快照');
          }
          if(own711&&own711Retained){
            const {raw,db,writer}=own711Retained.root;
            const reads=()=>{const row=raw.get('SELECT role,last_seen_at,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',['play',userId]);
              return row?.role===RoomRole.OWNER&&row.last_seen_at===now&&row.snapshot_blob instanceof Uint8Array&&
                Buffer.from(row.snapshot_blob).equals(Buffer.from(snapshot));};
            try{
              raw.transaction(()=>{
                if(!isActualOriginalOwn711JoinInvocation(this,userId,'active')||!own711Retained.current('active',false)||!stillOriginal()||
                    saveReconnectSnapshot(db,'play',userId,snapshot,now)!==1||!reads()||
                    !own711Retained.current('active',false)||!isActualOriginalOwn711JoinInvocation(this,userId,'active'))
                  throw Error('Original 711 retained reattach row not confirmed');
              });
              if(!isActualOriginalOwn711JoinInvocation(this,userId)||!own711Retained.current('idle',false)||!reads()||!stillOriginal())
                throw Error('Original 711 retained reattach commit unconfirmed');
            }catch{writer.holdUnknown();return rejectResume('原本人木剑离线重连原快照待核');}
          }else if (this.db && saveReconnectSnapshot(this.db, this.id, userId, snapshot, now) !== 1) {
            return rejectResume('未确认原席重连快照更新');
          }
          if (!stillOriginal()) return rejectResume('原离线席位已变更');
          /* 仍执行原来的幂等发放检查；普通背包另走独立载荷，不改变这份人物快照。 */
          if(storageGraceResume){
            if(!storageResumeCurrent())return rejectResume('本人仓储原离线席位待核');
            // Only this original held grace seat resumes. No starter or
            // inventory operation may run until explicit own readback.
          }else if(own711){
            // A selected own 711 reattach has no new starter permission.
            // The same actual resident owner/bag must survive its old C.
            const source=this.ordinaryStarterReads.get(existing);
            if(!source||source.generation!==generation||source.uncertain||!this.itemCounts.has(userId)||
               !this.inventoryTotals.has(userId))return rejectResume('原本人 #711 背包待核');
          }else if (ordinaryStarter) {
            const source = this.ordinaryStarterReads.get(existing);
            this.grantStartingInventoryForAttempt({
              userId,
              isCurrent: () => stillOriginal() && this.memberGens.get(userId) === generation,
              applied: null,
            }, { source: source?.generation === generation ? source : undefined });
          } else {
            this.grantStartingInventory(userId);
          }
          if (!stillOriginal()) return rejectResume('原离线席位已变更');
          this.touch(now);
          existing.token = token;
          existing.disconnectedAtMs = null;
          existing.afkSinceMs = null;
          existing.lastSeenMs = now;
          existing.connected = true;
          if(own711&&(!own711Retained?.current('idle',true)||!isActualOriginalOwn711JoinInvocation(this,userId))){
            own711Retained?.root.writer.holdUnknown();return rejectResume('原本人木剑复接同席待核');
          }
          if(originalTownStorageSelected(this)){
            this.nativeTownStorageVerifiedSeats.delete(existing);
            if(verifiedStorageAdmission&&ordinaryStarter&&generation!==undefined&&this.memberGens.get(userId)===generation&&
               this.members.get(userId)===existing&&existing.userId===userId&&existing.token===token)
              this.nativeTownStorageVerifiedSeats.set(existing,{actor:userId,generation,token});
          }
          return { ok: true, role: existing.role, token, snapshot, resumed: true };
        } catch {
          return rejectResume('未能完成本人重连快照或背包检查');
        }
      }
      return { ok: false, code: 'ALREADY_ONLINE', reason: '该用户已在线' };
    }

    /* ★ WS-FND-131(P2):容量按「**活着**的席位」算 = 在线 + 仍在宽限期内的断线占位。
       修前第一句用的是 `members.size`(含**宽限期已过、只是还没被 reap 掉**的席位)
       ⇒ 全员断线的房间(SLEEPING)会对第一个新玩家误报「房间已满」。
       宽限期内的断线席位**继续占位**(他随时可能回来,那条席位必须给他留着);
       超期的不再占位 —— 它随后会被 `reapExpiredDisconnects()` 真正收掉。 */
    const liveSeats = [...this.members.values()].filter((m) => m.connected
      || (m.disconnectedAtMs !== null && now - m.disconnectedAtMs <= RECONNECT_GRACE_MS)).length;
    if (liveSeats >= this.maxPlayers) return { ok: false, code: 'ROOM_FULL', reason: '房间已满' };
    /* 人数上限按「当前在线」算,断线占位不计(与上面那句**不重复**:它管总数,这句管在线)。 */
    const online = [...this.members.values()].filter((m) => m.connected).length;
    if (online >= this.maxPlayers) return { ok: false, code: 'ROOM_FULL', reason: '房间已满' };

    /* ── 角色:房主恒为 OWNER;宽限期超期重进的旧管理员降为 GUEST,必须重新授权 ──
     *
     * ## ★ 审计 P0-1:这一行**不是**鉴别器,它是**授权映射**
     * ```
     * 谁能出现在 `input.userId` 里 ← 由上面的 verifyJoinToken 决定(边界 + 凭证)
     * 出现了之后是 OWNER 还是 MEMBER ← 由这一行按 this.ownerId(服务端声明)决定
     * ```
     * 旧缺陷的成因不是这一行写错,而是**它左边的输入可以随便写**。
     * 现在网络路径上 `input.userId` 必须与凭证的 `claims.userId` 逐字相等
     * ( `verifyRoomToken` 的「与声明的 userId 不符」),⇒ 带 `?userId=u_owner`
     * 而拿不出 u_owner 的凭证 ⇒ 在**上一段就返回**了,走不到这里。
     * ⚠️ 故这条 OWNER 分支的正确性依赖「认证在前」—— 谁把认证挪到下面,谁就把它变回缺陷。 */
    const role: RoomRole = input.userId === this.ownerId
      ? RoomRole.OWNER
      : (input.asGuest || demotedFromExpiry) ? RoomRole.GUEST : RoomRole.MEMBER;

    const token = this.issueJoinToken(input.userId);
    const session: MemberSession = {
      userId: input.userId,
      role,
      token,
      connected: true,
      disconnectedAtMs: null,
      afkSinceMs: null,
      joinedAtMs: now,
      lastSeenMs: now,
    };
    /* ══ ★ WS-FND-131(P1 加入侧非原子)════════════════════════════════════
       ## 修前形态(实测可复现)
       ```
       members.set → state.players.push → host.addPlayer
                   → restoreFromSnapshot(可抛) → encodeFull(可抛)   ← 调用方无 try/catch
       ```
       中途抛会**同时**发生三件事,而它不报给任何人:
         1 `members` 里留下一条 `connected=true` 的**幽灵席位**;
         2 `c.userId` 还没写回去 ⇒ 装配层的 close/leave 都**不知道该清谁**;
         3 `reapExpiredDisconnects` 只收 `connected=false` ⇒ 这条席位**永不过期**
           ⇒ 该 id **永久占 maxPlayers**。

       ## 现在的契约:整段是**一件事**
       任何一步抛 ⇒ `rollbackJoin()` 把房间侧与世界侧**逐项还原**
       (有旧实体行就放回去,没有就删干净),返回 `ok:false` 并带上回滚结果。
       调用方拿到的永远是「完整成功」或「一行痕迹都不留」。

       ## 三方交叉校验(成功路径上再核一次)
       `auditJoin()` 核「成员表 / 权威 state / 世界」三者是否同时认这个人
       (`lastJoinAudit` 留证);`members` 或 `state` 任一不一致就按**失败**回滚。
       `world` 有 `ok`/`missing`/`unknown` 三态 —— 没有 `playerPosition` 读口的
       世界源**不谎报**成 ok(与 `lastSaveReport` 同一纪律)。 */
    const starterUserId = session.userId;
    const prevPlayerRow = this.state.players.find((p) => p.id === starterUserId) ?? null;
    const memberGen = this.memberGenSeq + 1;
    const starter: StartingInventoryAttempt = {
      userId: starterUserId,
      isCurrent: () => session.userId === starterUserId && this.members.get(starterUserId) === session
        && this.memberGens.get(starterUserId) === memberGen,
      applied: null,
    };
    let worldAdded = false;
    try {
      /* ★ P1(2026-11-21)世代修点:席位登记**同时**发一个入场世代 ——
         世界侧移除的待重试条目按它核对「这还是不是同一条命」(见 `purgeSeat` /
         `retryPendingWorldRemovals`)。放着这条,「刚重进的刚体被上一次的
         重试删掉」就只能靠人工读代码发现。 */
      this.memberGenSeq = memberGen;
      this.memberGens.set(input.userId, memberGen);
      this.members.set(input.userId, session);

      /* 玩家实体进场:同位置已有玩家则做最小偏移,避免叠在一起。 */
      if (!this.state.players.some((p) => p.id === input.userId)) {
        const spawn = landing ?? this.spawnPoint();
        // The private V6 actor carries the positively read native profile's
        // display label. That label is never principal or join authority.
        let label=input.userId;
        if(privateWindShift||nineSelected){
          const selectedLabel=this.db?.get('users',{id:starterUserId})?.display_name;
          if(typeof selectedLabel!=='string'||selectedLabel.length===0||selectedLabel.length>120||
             selectedLabel.trim()!==selectedLabel||/[\u0000-\u001f\u007f]/u.test(selectedLabel))
            throw Error('原绯樱本人原档显示名未核');
          label=selectedLabel;
        }
        this.state.players.push(createPlayerState(input.userId, {
          name: label,
          x: spawn.x, y: spawn.y, z: 0,
        }));
      }
      /* 反作弊状态以**实际出生坐标**播种,否则会把出生点位移误判成瞬移。 */
      const body = this.state.players.find((p) => p.id === input.userId);

      /* ★ 把玩家登记进**世界**(task-58):`sim.addPlayer` 此前生产调用者为 0,
         于是模拟层不知道有这个玩家 ⇒ `applyPlayerMove` 静默无效,
         距离开闸读刚体 ⇒ 永久 `OUT_OF_AOI`。
         ⚠️ 用**同一个** `body.x/y` 播种,保证反作弊与刚体**同源** ——
         两者不同会让第一次移动被判瞬移(实测差 13.649 格)。
         没有世界时整段跳过(与 `saveToDb`/`levelOf` 同一 null 契约)。 */
      const host = this.worldSaveHost;
      if (host !== null && typeof host.addPlayer === 'function') {
        host.addPlayer(input.userId, body?.x ?? 0, body?.y ?? 0);
        /* ★ WS-FND-131:只有**真的**登记成功才记 —— 回滚时据此决定要不要
           世界侧移除(否则会把「本来就在世界里的人」误踢掉)。 */
        worldAdded = true;
      }

      /* ★★ 读档恢复(task-70 / 契约 §4.1)。**必须在 `ac.join` 之前** ——
       * 反作弊要用**恢复后**的实际坐标播种。
       *
       * ## 顺序:**登记 → 读档 → 反作弊播种 → 落库**
       *
       * `addPlayer` 必须在读档**之前**:`restoreFromProfile` 内部要
       * `applyPlayerMove` 与 `importVitals`,两者对未登记的玩家都是静默 no-op。
       * (与契约 §4.1.1 同一条,理由不同:blob 路要的是「刚体/生命已存在」。)
       *
       * ## 为什么失败时**不报错、只不恢复**
       *
       * 与 `saveToDb`/`levelOf` 同一 null 契约:没有 db、没有存档
       * 都是**正常**情况(首次进入),不是错误。
       * ⚠️ 但**不静默**:返回值与错误分别记在 `restoreApplied` / `restoreError`,
       * 测试可读 ⇒ 让「恢复无效」与「没有存档」可区分(陷阱 89)。 */
      let restoredPose: { x: number; y: number } | null = null;
      if (!own711&&host !== null && typeof host.restoreFromProfile === 'function' && this.db) {
        restoredPose = this.restoreFromSnapshot(host, input.userId, landing);
        if (restoredPose !== null) session.restoredFrom = restoredPose;
      }

      const requireLanding = (phase: 'placed' | 'saving' | 'written'): void => {
        if (!landing) return;
        if (!landing.check(phase)) throw new Error('访次或实际落脚点已变化');
        const p = host?.playerPosition?.(starterUserId);
        if (!p || !worldAdded || !body || !starter.isCurrent() || !session.connected ||
            this.playerState(starterUserId) !== body || p.x !== landing.x || p.y !== landing.y || p.z !== 0 ||
            body.x !== p.x || body.y !== p.y || body.z !== 0) {
          throw new Error('访次或实际落脚点已变化');
        }
      };
      requireLanding('placed');

      /* 反作弊播种:优先用**恢复后**的实际权威坐标;没有存档则用出生点。
         ⚠️ 不用 blob 里的坐标 —— 刚体可能因碰撞被推开,
            两者不同会被判瞬移(实测差 13.649 格)。 */
      this.ac.join(
        input.userId,
        this.state.meta.tick,
        restoredPose?.x ?? body?.x ?? 0,
        restoredPose?.y ?? body?.y ?? 0,
        body?.z ?? 0,
      );

      /* ★ 第四修点的基准(见 `lastMoveAuthority` 的 docblock):**加入那一刻**的权威刚体。
         玩家进房到第一包之间世界可能自己挪了刚体(落体 / 被怪推 / 碰撞分离),那一段同样
         「客户端不可能知道」⇒ 从入场就起算,不留空档。取值与上面 `ac.join` 的播种**同源**
         (恢复后的实际权威坐标,不是存档 blob 里的坐标)。 */
      this.lastMoveAuthority.set(input.userId, {
        x: restoredPose?.x ?? body?.x ?? 0,
        y: restoredPose?.y ?? body?.y ?? 0,
      });

      /* ★★ 恢复后**立刻投影一次**(task-70 实测抓到的一环)。
       *
       * ## 为什么不能等到下一帧的 `step()`
       *
       * `step()` 里的 `projectAllPlayers()` 是常规投影点,但它最早也要**50ms 后**
       * 才跑。而本方法下面那行 `encodeFull(this.state, ...)` 会把
       * **当前**投影编成 join 的初始快照**发给客户端**:
       * ```
       * 不立刻投影 ⇒ 客户端收到的首帧是 level=1 / hp=100 / maxHp=100
       *            ⇒ HUD 先显示 1 级 100 血,50ms 后才跳成 30 级 535 血
       * ```
       * ⇒ 实测确认:`join` 后、`step` 前读 `state.players[].maxHp` 得 **100**,
       *   `step` 后得 535 —— 中间那一帧的错**真的存在**。
       *
       * ## 为什么这不是"第二处投影"(不违反 §4.3 单一写者)
       *
       * 调的**就是** `projectAllPlayers()`,同一个唯一写者,没有第二份实现。
       * ⇒ 「唯一写者」约束的是**谁写 state**,不是**何时写**。
       *   在这里调只是把**本该在下一帧发生的同一次投影**提前到发快照之前。
       *
       * ⚠️ 必须先于 `ac.join` 吗?**不必** —— 反作弊读的是刚体(`playerPosition`),
       *   而投影只写 `state`。两件事互不依赖,故顺序无关;
       *   放在 `ac.join` 之后是为了让「反作弊播种」与「读档」贴在一起更好读。 */
      if (restoredPose !== null) this.projectAllPlayers();

      /* ★★ WS-FND-155:起始背包 = 进场段的**最后一件事**。位置是契约,三条都有理由:
         ① 在 `addPlayer` **之后** —— 与读档、反作弊播种同一条「先登记再按 id 操作」的纪律;
         ② 在 `restoreFromProfile` **之后** —— 容量按**恢复后**的档案算(30 级 = 37 格);
            放在读档前会让高等级老玩家的包被 Lv.1 的 8 格截断,而那不是他的容量;
         ③ 在 `encodeFull` **之前** —— 首帧快照与账一致,不出现「先告诉客户端 0 件、
            50ms 后跳成 7 件」那种一帧的错。
         ⚠️ 计划被拒(容量非法 / 表内容非法)**不抛**:入场不该因为一份起始礼物失败,
            但必须留回执(`lastStartingInventory`),不许静默什么都不发。 */
      /* ★ WS-FND-163(A4):**读回落账** —— 背包账的恢复点。
         位置是契约:必须在 `startingInventory` **之前**,否则「手里已有东西」
         这条闸(闸 2)看到的还是空账 ⇒ 老玩家会被再发一次起始包;
         也必须在 `restoreFromProfile` **之后**(容量按恢复后的档案算,与起始包同一理由)。 */
      const coldBagDb = this.db;
      const ledgerRead = this.restorePlayerLedgerWithSource(input.userId);
      const originalOrdinaryBag = ordinaryStarter && ledgerRead.applied && ledgerRead.kind === 'canonical-positive'
        ? this.itemCounts.get(starterUserId) : undefined;
      if (ordinaryStarter && ledgerRead.kind === 'read-error' && coldBagDb !== null
          && this.db === coldBagDb && starter.isCurrent()) {
        this.npcRewardUnreadSeats.set(session, { generation: memberGen, db: coldBagDb });
      }
      if(!own711)this.restorePlayerQuests(input.userId);
      if (landing?.profileRoom !== undefined) {
        const first = landing.profileRoom === null;
        const loaded = (ledgerRead.kind === 'canonical-positive' && ledgerRead.applied) ||
          ledgerRead.kind === 'canonical-empty' ||
          (first && (ledgerRead.kind === 'missing-user' || ledgerRead.kind === 'uninitialized'));
        if (!loaded || this.questUnread.has(input.userId)) throw Error('跨房背包没有可靠读回');
        starter.hasVisitLedger = ledgerRead.kind === 'canonical-empty' || ledgerRead.kind === 'canonical-positive';
        if (!starter.hasVisitLedger && (!this.db || peekItemTotalOf(this.db, input.userId) !== 0)) {
          throw Error('首访物品基线未确认空账');
        }
        if (!first) {
          const db = this.db;
          if (!restoredPose || !db || !body || loadPlayerEquipmentState(db, input.userId).corrupt) {
            throw Error('交接快照或装备没有可靠读回');
          }
          const gear = host?.restorePlayerRuntimeFromDb?.(db, input.userId);
          if (!gear?.applied) throw Error('交接装备未恢复');
          body.dir = gear.dir;
          body.heldItemId = gear.heldItemId ?? 0;
        }
      }
      /* ★ WS-FND-165(B1):**成长档案**读回(经验 / 天赋 / 等级)。
         位置:紧挨着背包账读回 —— 两者都是「库里的玩家存档 → 权威层」,
         且都必须在 `grantStartingInventory` 之前(那条路的闸 2 看的是「他有没有东西」)。
         ⚠️ 与 `restoreFromProfile` **不重复**:那条走重连快照(level/hp/位置),
         这条走 `users.exp` / `users.talent_json`(修前它们**生产 0 写入**)。
         失败不抛(入场不该因为一份经验起不来),但记 `lastProgressionRestore*`。 */
      requireLanding('placed');
      const progressionLoaded = own711?false:this.restorePlayerProgression(input.userId);
      if (landing?.profileRoom !== undefined && ledgerRead.kind !== 'missing-user' && !progressionLoaded) {
        throw Error('已有角色成长档案未恢复');
      }
      if (ordinaryStarter) {
        if (!starter.isCurrent()) throw new Error('起始背包发放席位已变更');
        const source: OrdinaryStarterRead = {
          generation: memberGen,
          uncertain: unconfirmedStarterLedger(ledgerRead.kind),
          knownDepartureBagBasis: ledgerRead.kind === 'uninitialized' || ledgerRead.kind === 'missing-user' ||
            ledgerRead.kind === 'canonical-empty' || (ledgerRead.kind === 'canonical-positive' && ledgerRead.applied),
        };
        this.ordinaryStarterReads.set(session, source);
        if(originalTownStorageSelected(this)&&ledgerRead.kind==='retained-local')this.nativeTownStorageRetainedLocalSources.add(source);
        if(own711){
          // Actual first selected owner, original uninitialized baseline
          // and no prior grant. The genuine local empty pair is separately
          // canonicalized before WELCOME. Never invoke the starter claim.
          const db=this.db,mounted=originalOrdinaryPlayWriterRoom(this),nativeProfile=mounted?.raw.get('SELECT level,exp,hp,max_hp,talent_json,weapon_id,held_item_id FROM main.users WHERE id=?',[starterUserId]),
            liveProfile=mounted?.world.exportPlayerSnapshots()[0];
          if(!(db instanceof SqliteDb)||!mounted||mounted.writer.edition!==ORIGINAL_OWN_711_FILE_EDITION||
             !isOriginalOwn711SelectedWriter(mounted.writer,mounted.raw,'idle')||
             !starter.isCurrent()||role!==RoomRole.OWNER||source.uncertain||ledgerRead.kind!=='uninitialized'||
             nativeProfile?.level!==1||nativeProfile.exp!==0||nativeProfile.hp!==100||nativeProfile.max_hp!==100||
             nativeProfile.talent_json!=='[]'||nativeProfile.weapon_id!==null||nativeProfile.held_item_id!==null||
             !liveProfile||liveProfile.userId!==starterUserId||liveProfile.level!==1||liveProfile.exp!==0||liveProfile.hp!==100||
             (liveProfile.talent??[]).length!==0||liveProfile.equipment?.length!==0||
             mounted.raw.get('SELECT inventory_json FROM main.users WHERE id=?',[starterUserId])?.inventory_json!=='{}'||
             readStartingInventoryGrant(db,starterUserId)!==undefined||
             mounted.raw.get('SELECT 1 FROM main.room_players WHERE room_id=? AND user_id=?',[this.id,starterUserId])!==undefined||
             this.itemCounts.has(starterUserId)||this.inventoryTotals.has(starterUserId))
            throw Error('原本人 #711 首次真实空包未确认');
          const empty=new Map<number,number>();
          this.itemCounts.set(starterUserId,empty);this.inventoryTotals.set(starterUserId,0);
          this.own711InitialEmptySeats.set(session,Object.freeze({generation:memberGen,counts:empty,source}));
        }
        const initial = own711?null:this.grantStartingInventoryForAttempt(starter, { source, first: ledgerRead.kind });
        if (this.swordSource && starter.isCurrent() && !source.uncertain &&
            ((ledgerRead.kind === 'canonical-positive' && ledgerRead.applied) ||
              ledgerRead.kind === 'canonical-empty' || initial?.verdict === 'GRANTED')) this.swordSeats.add(session);
      } else {
        this.grantStartingInventoryForAttempt(starter);
      }

      this.touch(now);
      if (landing?.profileRoom !== undefined && landing.profileRoom !== null &&
          (!this.lastProgressionRestore?.applied || this.lastProgressionRestore.userId !== starterUserId)) {
        throw Error('交接成长档案未恢复');
      }

      if(own711){
        const mount=originalOrdinaryPlayWriterRoom(this),slot=mount&&readOriginalOwn711SlotImage(mount.raw,starterUserId);
        if(!mount||!slot||slot.itemId!==0||slot.count!==0||slot.revision!==0||slot.receipt!==null||
          !isActualOriginalOwn711JoinInvocation(this,starterUserId)||!body)throw Error('原本人木剑首次原身体/槽待核');
        this.projectAllPlayers();body.weaponId=slot.itemId;
      }
      const snapshot = encodeFull(this.state, this.state.meta.tick).bytes;
      if (landing && this.db) {
        const db = this.db;
        requireLanding('placed');
        // The first stored snapshot itself must contain the admitted foot. A
        // later movement or second save cannot correct a false first receipt.
        const own = decodePacket(snapshot).upserts.filter(e => e.kind === EntityKind.PLAYER && e.id === starterUserId);
        const savedX=(nineSelected?.previous||privateSugar?.previous||privateOrchard?.previous||privateSaltBeacon?.previous||privateCloudEmptyKit?.previous||privateNightRackShift?.previous||privateWindShift?.previous||twoWaterlines?.previous||westRoundtrip?.previous||creekOrchard?.previous||creekKilnArchive?.previous||creekOrchardSugar?.previous||archiveCaseRelay?.previous)?dequantizePos(quantizePos(landing.x)):landing.x;
        const savedY=(nineSelected?.previous||privateSugar?.previous||privateOrchard?.previous||privateSaltBeacon?.previous||privateCloudEmptyKit?.previous||privateNightRackShift?.previous||privateWindShift?.previous||twoWaterlines?.previous||westRoundtrip?.previous||creekOrchard?.previous||creekKilnArchive?.previous||creekOrchardSugar?.previous||archiveCaseRelay?.previous)?dequantizePos(quantizePos(landing.y)):landing.y;
        if (own.length !== 1 || own[0]!.fields.x !== savedX || own[0]!.fields.y !== savedY ||
            own[0]!.fields.z !== 0) throw new Error('首份快照与访次落脚点不一致');
        if(nineSelected?.previous){
          const old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!nineSelected.current()||!starter.hasVisitLedger||role!==RoomRole.OWNER||!old||
             old.length!==nineSelected.previous.length||!old.every((v,i)=>v===nineSelected.previous?.[i]))
            throw Error('九区本人冷席原快照没有确认');
          requireLanding('written');
        }else if(privateOrchard?.previous&&privateOrchard.root){
          const selected=readOriginalOrchardPrivateFile(privateOrchard.file);
          const prior=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!selected.ownsRoom(this,privateOrchard.world)||
             !ownsOriginalOrchardPrivateWorldRoot(privateOrchard.root,'resume',privateOrchard.world,selected.raw)||
             !starter.hasVisitLedger||role!==RoomRole.OWNER||!prior||prior.length!==privateOrchard.previous.length||
             !prior.every((v,i)=>v===privateOrchard.previous?.[i]))throw Error('原河原冷席的原生快照未确认');
          requireLanding('written');
        }else if(privateSaltBeacon?.previous&&privateSaltBeacon.root){
          const selected=readOriginalSaltOwnBeaconFile(privateSaltBeacon.file);
          const old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!selected.ownsRoom(this,privateSaltBeacon.world)||
             !ownsOriginalSaltOwnBeaconWorldRoot(privateSaltBeacon.root,'resume',privateSaltBeacon.world,selected.raw)||
             !starter.hasVisitLedger||role!==RoomRole.OWNER||!old||old.length!==privateSaltBeacon.previous.length||
             !old.every((v,i)=>v===privateSaltBeacon.previous?.[i]))throw Error('原潮盐冷席原生快照没有确认');
          requireLanding('written');
        }else if(archiveCaseRelay?.previous){
          const v=this.archiveCaseRelayScope(archiveCaseRelay.root,archiveCaseRelay.world,'resume','active');
          const old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!v||!starter.hasVisitLedger||role!==RoomRole.OWNER||!old||
             old.length!==archiveCaseRelay.previous.length||!old.every((b,i)=>b===archiveCaseRelay.previous?.[i]))
            throw Error('回页本人冷席原生快照没有读回');
          requireLanding('written');
        }else if(privateCloudEmptyKit?.previous&&privateCloudEmptyKit.root){
          const selected=readOriginalCloudOwnEmptyKitFile(privateCloudEmptyKit.file);
          const old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!selected.ownsRoom(this,privateCloudEmptyKit.world)||
             !ownsOriginalCloudOwnEmptyKitWorldRoot(privateCloudEmptyKit.root,'resume',privateCloudEmptyKit.world,selected.raw)||
             !starter.hasVisitLedger||role!==RoomRole.OWNER||!old||old.length!==privateCloudEmptyKit.previous.length||
             !old.every((v,i)=>v===privateCloudEmptyKit.previous?.[i]))throw Error('原云缆冷席原生快照没有确认');
          requireLanding('written');
        }else if(creekOrchardSugar?.previous){
          const selected=this.dawnCreekOrchardSugarScope(creekOrchardSugar.root,creekOrchardSugar.world,'resume','active');
          const prior=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!starter.hasVisitLedger||role!==RoomRole.OWNER||!prior||
             prior.length!==creekOrchardSugar.previous.length||!prior.every((v,i)=>v===creekOrchardSugar.previous?.[i]))
            throw Error('五地供给同档冷席原生快照没有确认');
          requireLanding('written');
        }else if(creekKilnArchive?.previous){
          const selected=this.dawnCreekKilnArchiveScope(creekKilnArchive.root,creekKilnArchive.world,'resume','active');
          const prior=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!starter.hasVisitLedger||role!==RoomRole.OWNER||!prior||
             prior.length!==creekKilnArchive.previous.length||!prior.every((v,i)=>v===creekKilnArchive.previous?.[i]))
            throw Error('四地同档冷席原生快照没有确认');
          requireLanding('written');
        }else if(creekOrchard?.previous){
        }else if(creekOrchard?.previous){
          const selected=this.dawnCreekOrchardScope(creekOrchard.root,creekOrchard.world,'resume','active');
          const prior=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!starter.hasVisitLedger||role!==RoomRole.OWNER||!prior||
             prior.length!==creekOrchard.previous.length||!prior.every((v,i)=>v===creekOrchard.previous?.[i]))
            throw Error('溪湾河原冷席原生快照没有确认');
          requireLanding('written');
        }else if(westRoundtrip?.previous){
          const selected=this.dawnWestRoundtripScope(westRoundtrip.root,westRoundtrip.world,'resume','active');
          const prior=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!starter.hasVisitLedger||role!==RoomRole.OWNER||!prior||
             prior.length!==westRoundtrip.previous.length||!prior.every((v,i)=>v===westRoundtrip.previous?.[i]))
            throw Error('晨曦西门冷席原生快照没有确认');
          requireLanding('written');
        }else if(twoWaterlines?.previous){
          const selected=readDawnTwoWaterlinesFile(twoWaterlines.file),old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!selected.ownsRoom(this,twoWaterlines.world)||
             !readDawnTwoWaterlinesRoot(twoWaterlines.root,'resume',twoWaterlines.world,selected.raw,'active')||
             !starter.hasVisitLedger||role!==RoomRole.OWNER||!old||old.length!==twoWaterlines.previous.length||
             !old.every((v,i)=>v===twoWaterlines.previous?.[i]))throw Error('晨曦双水线冷席原生快照没有确认');
          requireLanding('written');
        }else if(privateSugar?.previous){
          const v=this.sugarOwnLocalScope(privateSugar.root,privateSugar.world,'active');
          const prior=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!v||v.operation!=='resume'||!starter.hasVisitLedger||role!==RoomRole.OWNER||!prior||
             prior.length!==privateSugar.previous.length||!prior.every((b,i)=>b===privateSugar.previous?.[i]))
            throw Error('糖汐滩原冷续席快照未确认');
          requireLanding('written');
        }else if(privateNightRackShift?.previous&&privateNightRackShift.root){
          const selected=readOriginalNightOwnRackShiftFile(privateNightRackShift.file);
          const old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||!selected.ownsRoom(this,privateNightRackShift.world)||
             !ownsOriginalNightOwnRackShiftWorldRoot(privateNightRackShift.root,'resume',privateNightRackShift.world,selected.raw)||
             !starter.hasVisitLedger||role!==RoomRole.OWNER||!old||old.length!==privateNightRackShift.previous.length||
             !old.every((v,i)=>v===privateNightRackShift.previous?.[i]))throw Error('原夜窑冷席原生快照没有确认');
          requireLanding('written');
        }else if(privateWindShift?.previous){
          const selected=readOriginalWindShiftOrderFile(privateWindShift.file);
          const old=loadReconnectSnapshot(db,this.id,starterUserId);
          if(!selected||privateWindShift.op!=='resume'||!selected.ownsRoom(this,privateWindShift.world)||
             !readOriginalWindShiftOrderActorRoot(privateWindShift.root,'resume',this,privateWindShift.world,selected.raw,'active')||
             !starter.hasVisitLedger||role!==RoomRole.OWNER||!old||old.length!==privateWindShift.previous.length||
             !old.every((v,i)=>v===privateWindShift.previous?.[i]))throw Error('原绯樱原生冷席快照未确认');
          requireLanding('written');
        }else db.transaction(() => {
          requireLanding('saving');
          upsertRoomPlayer(db, this.id, starterUserId, role, now, snapshot);
          if (landing.profileRoom === null && !starter.hasVisitLedger&&!privateSugar&&!nineSelected) {
            this.persistFirstVisitGrant(db, starter, now);
          }
          const written = loadReconnectSnapshot(db, this.id, starterUserId);
          if (!written || written.length !== snapshot.length || written.some((v, i) => v !== snapshot[i])) {
            throw new Error('首份快照未确认写入');
          }
          requireLanding('written');
        });
      } else if(own711&&this.db){
        // Original first native owner row only after the actual selected
        // C/H accepted join and its one true fresh empty body/slot.
        const mount=originalOrdinaryPlayWriterRoom(this),initial=this.own711InitialEmptySeats.get(session),
          physical=mount?.world.physics.bodies.get(starterUserId),projected=this.playerState(starterUserId);
        if(!mount||!initial||!physical||physical.id!==starterUserId||!projected||projected!==body||role!==RoomRole.OWNER||
            !Number.isSafeInteger(now)||now<0||!Number.isSafeInteger(memberGen)||memberGen<=0||snapshot.length===0)
          throw Error('原本人木剑首次原生入席条件待核');
        const {raw,db,writer,world}=mount,frame=world.frame,tick=this.state.meta.tick,physics=world.physics,
          x=physical.x,y=physical.y,z=physical.z;
        const assetMode=readOriginalOwn711NativeAssetMode(raw,starterUserId,'live',false),
          firstGrant=assetMode==='original-acquisition-v1'?'empty-v3':assetMode==='mainhand-core'?'absent-v3':null;
        if(firstGrant===null)throw Error('原本人木剑首次原生获授权文件模式待核');
        const packet=decodePacket(snapshot),own=packet.upserts.filter(e=>e.kind===EntityKind.PLAYER);
        if(packet.op!==PacketOp.FULL||packet.bytesConsumed!==snapshot.length||packet.tick!==tick||own.length!==1||
            own[0]?.id!==starterUserId||own[0].fields.x!==dequantizePos(quantizePos(x))||
            own[0].fields.y!==dequantizePos(quantizePos(y))||own[0].fields.z!==0||own[0].fields.weaponId!==0||
            own[0].fields.hp!==100||own[0].fields.maxHp!==100||own[0].fields.level!==1||
            own[0].fields.heldItemId!==0)throw Error('原本人木剑首次实际原人物快照待核');
        const current=(phase:'idle'|'active')=>{
          const slot=readOriginalOwn711SlotImage(raw,starterUserId),v=world.vitalsOf(starterUserId);
          return isActualOriginalOwn711JoinInvocation(this,starterUserId,phase)&&isOriginalOwn711SelectedWriter(writer,raw,phase)&&
            originalOrdinaryPlayWriterRoom(this)===mount&&starter.isCurrent()&&session.connected===true&&
            session.role===RoomRole.OWNER&&session.token===token&&session.disconnectedAtMs===null&&this.members.size===1&&this.state.players.length===1&&world.playerCount===1&&this.memberGens.get(starterUserId)===memberGen&&
            this.own711InitialEmptySeats.get(session)===initial&&this.ordinaryStarterReads.get(session)===initial.source&&
            !initial.source.uncertain&&this.itemCounts.get(starterUserId)===initial.counts&&initial.counts.size===0&&
            this.inventoryTotals.get(starterUserId)===0&&!this.visitLedgers.size&&!this.pendingWorldRemovals.size&&
            this.playerState(starterUserId)===projected&&projected.x===x&&projected.y===y&&projected.z===z&&
            projected.hp===100&&projected.maxHp===100&&projected.level===1&&projected.weaponId===0&&projected.heldItemId===0&&
            world.physics===physics&&physics.bodies.get(starterUserId)===physical&&
            world.fluid.inBounds(Math.floor(x),Math.floor(y))&&world.fluid.amountAt(Math.floor(x),Math.floor(y))===0&&
            physics.groundZAt(x,y)===0&&!physics.isBlockedAt(x,y,RADIUS_PLAYER)&&[x,y,z].every(Number.isFinite)&&physical.x===x&&physical.y===y&&physical.z===z&&z===0&&physical.vz===0&&
            physical.state==='NORMAL'&&physical.radius===RADIUS_PLAYER&&physical.carriedBy===null&&physical.carrying===null&&
            v?.hp===100&&v.maxHp===100&&v.downed===false&&frame===0&&world.frame===frame&&tick===0&&this.state.meta.tick===tick&&
            slot?.itemId===0&&slot.count===0&&slot.revision===0&&slot.receipt===null&&
            raw.get('SELECT inventory_json FROM main.users WHERE id=?',[starterUserId])?.inventory_json==='{}'&&
            readOriginalOwn711NativeAssetMode(raw,starterUserId,'live',phase==='active')===assetMode&&
            readOriginalOwn711GrantAbsence(raw,starterUserId)===firstGrant&&isActualOriginalOwn711JoinInvocation(this,starterUserId,phase);
        };
        const reads=()=>{const rows=raw.all('SELECT * FROM main.room_players LIMIT 2',[]),row=rows[0];
          return rows.length===1&&row?.user_id===starterUserId&&row.room_id==='play'&&row.role===RoomRole.OWNER&&
            row.joined_at===now&&row.last_seen_at===now&&row.snapshot_blob instanceof Uint8Array&&
            Buffer.from(row.snapshot_blob).equals(Buffer.from(snapshot));};
        if(!current('idle')||raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])!==undefined)
          throw Error('原本人木剑首次原生行未空');
        raw.transaction(()=>{
          if(!current('active')||raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])!==undefined)
            throw Error('原本人木剑首次真实原生根待核');
          upsertRoomPlayer(db,'play',starterUserId,role,now,snapshot);
          if(!reads()||!current('active'))throw Error('原本人木剑首次同根快照未确认');
        });
        if(!reads()||!current('idle'))throw Error('原本人木剑首次原生提交未确认');
      } else if (this.db) {
        upsertRoomPlayer(this.db, this.id, input.userId, role, now, snapshot);
      }

      /* ★ WS-FND-131:三方交叉校验(见上面那段契约说明)。 */
      const audit = this.auditJoin(input.userId);
      const latestAudit: JoinAuditRecord = { userId: input.userId, ...audit };
      this.lastJoinAudit = latestAudit;
      /* ★ P2(2026-11-21):审计结果**入台账**(有界),不再只留最后一份 ——
         N 个人并发入场时,单槽 `lastJoinAudit` 只会留下最后一个。 */
      const historyAudit: JoinAuditRecord = { ...latestAudit };
      this.joinAudits.push(historyAudit);
      if (this.joinAudits.length > JOIN_AUDIT_LOG_MAX) this.joinAudits.shift();
      if (!audit.members || !audit.state||own711&&audit.world!=='ok') {
        /* 房间侧两方自己都不一致 ⇒ 这次入场**没成** ⇒ 按失败回滚,
           不留「连带状态的幽灵席位」。 */
        throw new Error(
          `入场后三方不一致(members=${audit.members} state=${audit.state} world=${audit.world})`,
        );
      }
      /* ══════════ ★ P1(2026-11-21)「待重试移除」与「本人重进」撞车 ══════════
       *
       * ## 修前形态(实测可复现)
       * ```
       * 帧 N    leave(u) → host.removePlayer 两次都抛 ⇒ pendingWorldRemovals.add('u')
       * 帧 N+1  u 重进(members / state / 刚体都回来了)
       * 帧 N+2  step() 顶部 retryPendingWorldRemovals() ⇒ removePlayer('u')
       *         ⇒ **把刚重进的那具刚体删掉**
       * ```
       * 结果:房间里有他的席位与快照,世界侧查不到他 —— 而这**没有任何告警**
       * (`auditJoin` 只在入场那一刻跑过一次,那时他还好好的)。
       *
       * ## 现在
       * 入场这条路上先把**本人**的待删条目清掉,并把这次撞车写进
       * `removalConflicts`(`worldMismatch` 直接来自刚算出的三方校验)⇒
       * 「房里有他 / 世界没他」从此有一条可断言的记录,而不是靠人读代码推。
       */
      const pendingBefore = this.pendingWorldRemovals.get(input.userId);
      if (pendingBefore !== undefined) {
        this.pendingWorldRemovals.delete(input.userId);
        this.removalConflicts.push({
          at: now,
          tick: this.state.meta.tick,
          userId: input.userId,
          kind: 'rejoined',
          epoch: pendingBefore.epoch,
          worldMismatch: audit.world !== 'ok',
        });
        if (this.removalConflicts.length > REMOVAL_CONFLICT_LOG_MAX) this.removalConflicts.shift();
      }
      const sameSeat = this.members.get(input.userId) === session && session.connected;
      if (sameSeat && originalOrdinaryBag !== undefined && body !== undefined) {
        // Reuse the installed native assembly identity; require the exact restored bag.
        const source = this.ordinaryStarterReads.get(session);
        const native = nativeV1PickupRooms.get(this);
        const nativeBody = native?.host.physics.bodies.get(starterUserId);
        if (source !== undefined && native !== undefined && native.db === coldBagDb &&
            native.host === host && nativeBody?.id === starterUserId) {
          const { db, host: world } = native, grid = world.grid;
          const isCurrent = () => this.status !== RoomStatus.CLOSED && this.db === db &&
            this.worldSaveHost === world && world.grid === grid && world.roomId === this.id &&
            this.state.roomId === this.id && sameNativeWorldMethod(world,'inventoryDetailOf') &&
            sameNativeWorldMethod(world,'saveToDb') &&
            sameNativeWorldMethod(world,'saveLedgerTrackToDb') &&
            this.members.get(starterUserId) === session && session.userId === starterUserId &&
            this.memberGens.get(starterUserId) === memberGen && source.generation === memberGen &&
            this.ordinaryStarterReads.get(session) === source && !source.uncertain &&
            this.playerState(starterUserId) === body && world.physics.bodies.get(starterUserId) === nativeBody &&
            !this.visitLedgers.has(starterUserId) && this.itemCounts.get(starterUserId) === originalOrdinaryBag;
          if (isCurrent()) source.assetBag = { isCurrent, emptied: false };
        }
      }
      if (sameSeat && landing?.profileRoom !== undefined) {
        // A zero must have an actual, successfully read pair of counters.
        if (!this.itemCounts.has(starterUserId)) this.itemCounts.set(starterUserId, new Map());
        if (!this.inventoryTotals.has(starterUserId)) this.inventoryTotals.set(starterUserId, 0);
        this.visitLedgers.set(starterUserId, session);
      }
      if (ledgerRead.kind !== 'no-db') {
        /* 只认本次已验房间凭证、确实落在该席的正包读回；不代表账户或写权。 */
        const verified = verifyAdmission && audit.world === 'ok' && sameSeat
          && ledgerRead.applied && ledgerRead.kind === 'canonical-positive';
        latestAudit.ledgerRead = historyAudit.ledgerRead = verified ? 'verified-loaded' : ledgerRead.kind;
      }
      // A successful fresh seat must never inherit an older departure's write proof.
      if (sameSeat) this.departedOrdinaryPersonalLedgers.delete(starterUserId);
      if(sameSeat&&verifiedStorageAdmission&&ordinaryStarter&&landing===undefined&&audit.world==='ok'&&
         session.userId===starterUserId&&session.token===token&&this.memberGens.get(starterUserId)===memberGen)
        this.nativeTownStorageVerifiedSeats.set(session,{actor:starterUserId,generation:memberGen,token});
      return {
        ok: true, role, token, snapshot, resumed: false,
        ...(sameSeat ? { freshJoinAudit: { ...latestAudit } } : {}),
      };
    } catch (e) {
      if(nineSelected){
        // File owns the real outer transaction and quarantines uncertainty;
        // never run ordinary grant/seat rollback against this native cut.
        return {ok:false,code:'JOIN_FAILED',reason:'九区本人原生入席结果待核，未发布'};
      }
      if(privateWindShift){
        // The dedicated outer native root rolls back its own SQLite writes.
        // A failed/uncertain real selected actor must not enter the ordinary
        // grant, purge, rejoin, or snapshot rollback paths.
        return {ok:false,code:'JOIN_FAILED',reason:'原绯樱本人原生入席结果待核，未发布'};
      }
      if(own711){
        // This selected actual first native row may already have been
        // attempted. Never run legacy grant rollback, purge or re-admit.
        originalOrdinaryPlayWriterRoom(this)?.writer.holdUnknown();
        return {ok:false,code:'JOIN_FAILED',reason:'原本人木剑首次原生入席结果待核，未发布'};
      }
      /* 只有这次入场实际发出的包才可撤；早于发放的失败不碰既有包和领取凭据。 */
      const starterRollback = this.rollbackStartingInventory(starter);
      const starterNotice = starterRollback.kind === 'confirmed' ? ',起始背包已撤回'
        : starterRollback.kind === 'not-applied' ? '' : `,${starterRollback.reason}`;
      const failure = (): string => starterRollback.kind === 'not-applied' && e instanceof Error
        ? e.message.slice(0, 120) : '入场步骤异常';
      const currentMember = this.members.get(starterUserId);
      const currentGen = this.memberGens.get(starterUserId);
      if ((currentMember !== undefined && currentMember !== session)
        || (currentGen !== undefined && currentGen !== memberGen)) {
        return { ok: false, code: 'JOIN_FAILED',
          reason: `加入失败(席位已更换，未清理新席位${starterNotice}):${failure()}` };
      }
      const rb = this.rollbackJoin(starterUserId, prevPlayerRow, worldAdded);
      if (landing?.profileRoom !== undefined) {
        // The preflight excluded any retained local bag. Only discard this
        // attempt's read copy once rollback has no outstanding grant to settle.
        if (starterRollback.kind === 'not-applied' || starterRollback.kind === 'confirmed') {
          this.itemCounts.delete(starterUserId);
          this.inventoryTotals.delete(starterUserId);
        } else landing.holdUncertainGrant?.();
      }
      const why = failure();
      return {
        ok: false,
        /* ★ WS-FND-134(P2):入场中途抛错(已回滚)与"策略拒绝"分开档 ——
           前者是**缺陷信号**(该叫醒人),后者是正常业务(该给玩家一句话)。 */
        code: 'JOIN_FAILED',
        reason: `加入失败(已回滚:world=${rb.world}${rb.restoredRow ? ',旧实体行已还原' : ''}`
          + `${starterNotice}):${why}`,
      };
    }
  }

  /**
   * ★ WS-FND-131(P1):**三方交叉校验** —— 一次入场之后,「成员表 / 权威 state /
   * 世界」三者必须同时认这个人。
   *
   * ## 为什么是三方,而不是「看 `members` 就够了」
   * 修前的缺陷恰恰是**只看其中一方**就会得出\"入场成功\":`members` 有、`state`
   * 有一行,而世界侧 `addPlayer` 若静默 no-op(宿主没有该方法),玩家在模拟层
   * 不存在 ⇒ 每条移动都 `allowed:false`。反过来,世界有刚体而 `members` 没有
   * 就是那条**永久占位**的幽灵席位。
   *
   * ## `world` 的三态
   * ```
   * ok      宿主有 playerPosition 且查得到 ⇒ 世界真的认这个人
   * missing 宿主有 playerPosition 但查不到 ⇒ 世界侧没登记(缺陷信号)
   * unknown 宿主没有 playerPosition 读口 ⇒ **不知道**,不冒充 ok
   * ```
   * `unknown` 不是失败:那是「结构上读不到」,与 `WS-FND-12` 的 host 三态同族。
   */
  private auditJoin(userId: string): {
    members: boolean;
    state: boolean;
    world: 'ok' | 'missing' | 'unknown';
  } {
    const members = this.members.get(userId)?.connected === true;
    const state = this.state.players.some((p) => p.id === userId);
    const host = this.worldSaveHost;
    let world: 'ok' | 'missing' | 'unknown' = 'unknown';
    if (host !== null && typeof host.playerPosition === 'function') {
      try {
        world = host.playerPosition(userId) !== null ? 'ok' : 'missing';
      } catch {
        world = 'unknown';
      }
    }
    return { members, state, world };
  }

  /**
   * ★ WS-FND-131(P1):入场失败时的**回滚**。返回可读的回滚结果(进 `reason`)。
   *
   * 三件事,一件都不能少:
   * ```
   * 1 房间侧痕迹走 `clearSeatTraces()`(members / state.players / 反作弊)——
   *   它是**唯一**一处做这三步的地方,回滚不另写一份;
   * 2 旧实体行若在入场前就存在,放回去(而不是\"反正删了\");
   * 3 世界侧**只在真的 `addPlayer` 过**时才移除(`worldAdded`)——
   *   否则会把「本来就在世界里的人」误踢掉。
   * ```
   */
  private rollbackJoin(
    userId: string,
    prevPlayerRow: PlayerState | null,
    worldAdded: boolean,
  ): { world: 'skipped' | 'removed' | 'pending'; restoredRow: boolean } {
    this.clearSeatTraces(userId);
    let restoredRow = false;
    if (prevPlayerRow !== null && !this.state.players.some((p) => p.id === userId)) {
      this.state.players.push(prevPlayerRow);
      restoredRow = true;
    }
    if (!worldAdded) return { world: 'skipped', restoredRow };
    const removed = this.removeFromWorld(userId);
    return { world: removed ? 'removed' : 'pending', restoredRow };
  }

  /**
   * ★ WS-FND-155 / WS-FND-156:**发放起始背包**(入场段唯一的写法;判据的完整说明见类里那段注释)。
   *
   * ## 四条守卫,顺序固定(先便宜后昂贵,且**都不写账**)
   * ```text
   * 0 库台账 :这个 id 已在 `user_starting_inventory` 里 ⇒ SKIPPED(★ 跨进程真值)
   * 1 房间账 :这个 id 已经发过                ⇒ SKIPPED(进程内快路径 / 无库模式唯一账)
   * 2 权威账 :手里已有东西(总量>0)           ⇒ SKIPPED —— 他不是「空手的新玩家」
   * 3 计划   :容量(问 carryCapacityOf)+ 内容合法 + 截断 ⇒ 拒了就 FAILED,零副作用
   * ```
   * 四条全过才写:一次 `applyItemCountDelta`(**按件账唯一写入口**)+
   * 一次 `projectInventoryTotalFor`(总量按明细**重算**);然后**再**写库占位
   * (`claimStartingInventoryGrant`,主键 = `user_id`)。⇒ 不新增第二个背包真值。
   *
   * ## ★ 「发成功再写库 + 冲突即撤回」是判据的一部分
   * ```text
   * 写库抛别的错   ⇒ 只撤本次内存发放,回执 FAILED；未获库占位成功凭据
   * 写库撞唯一约束 ⇒ 另一个实例 / 进程已经发过 ⇒ 撤回这次发放,回执 SKIPPED
   * ```
   * 库占位失败与入场失败都只撤本次实际新增；撤库另需本次库写成功。
   *
   * ## 为什么这里不经 `applyInventory`
   * 那条路判的是**客户端报文**(凭证链 + `allowedSources` 查「凭空产出」),
   * 服务端自己发的东西不该装成客户端报了一笔 —— 见类里那段注释。
   *
   * ## 失败为什么不抛
   * 本次内存发放没有发生或已确实撤回时,库占位失败不阻断入场。
   * `lastStartingInventory.reason` 留脱敏原因；本次撤回未确认则拒绝成功。
   */
  grantStartingInventory(userId: string): StartingInventoryReport {
    const member = this.members.get(userId);
    const generation = this.memberGens.get(userId);
    return this.grantStartingInventoryForAttempt({
      userId,
      isCurrent: () => this.members.get(userId) === member && this.memberGens.get(userId) === generation,
      applied: null,
    });
  }

  private grantStartingInventoryForAttempt(
    attempt: StartingInventoryAttempt,
    ordinary?: { source?: OrdinaryStarterRead; first?: LedgerRestoreKind },
  ): StartingInventoryReport {
    const { userId } = attempt;
    const now = this.clock.nowMs();
    const capacity = this.carryCapacityOf(userId);
    const record = (r: StartingInventoryReport): StartingInventoryReport => {
      if (attempt.isCurrent()) this.lastStartingInventory = r;
      return r;
    };
    const base: Omit<StartingInventoryReport, 'verdict' | 'reason'> = {
      userId, granted: [], truncated: [], total: 0, capacity, rolledBack: false,
    };
    if(this.isNineRegionRoom())return record({...base,verdict:'SKIPPED',reason:'九区本人统一主线不发起始物'});
    if(this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return record({...base,verdict:'SKIPPED',reason:'四区本人主线不发起始物'});
    if(this.isSugarOwnLocalRoom())return record({...base,verdict:'SKIPPED',reason:'糖汐滩本人专档不发起始物'});
    if(this.isOriginalOwn711Room())
      return record({...base,verdict:'SKIPPED',reason:'原本人 #711 当前未授权初次材料发放'});
    if (attempt.hasVisitLedger) {
      return record({ ...base, verdict: 'SKIPPED', reason: '本访已有正式背包记录，清空后不重新首发' });
    }
    if(this.isOriginalOwnSaltBeaconRoom())return record({...base,verdict:'FAILED',reason:'潮盐本人私档不发起始物'});
    if(this.isOriginalArchiveCaseRelayRoom())return record({...base,verdict:'FAILED',reason:'回页本人私档不接普通操作'});
    if(this.isOriginalOwnCloudEmptyKitRoom())return record({...base,verdict:'FAILED',reason:'云缆本人私档不发起始物'});
    if(this.isOriginalOwnNightRackShiftRoom())return record({...base,verdict:'FAILED',reason:'夜窑本人私档不发起始物'});
    if(this.isOriginalWindShiftOrderRoom())return record({...base,verdict:'FAILED',reason:'绯樱本人私档不发起始物'});
    if(this.isDawnTwoWaterlinesRoom())return record({...base,verdict:'FAILED',reason:'晨曦双水线不发起始物'});
    /* 闸 0(★ WS-FND-156):**库里的发放台账** —— 跨进程唯一的真值。
       顺序:先把表确保在(`migrateStartingInventory` 幂等 + 漂移判定),再读这一行。
       漂移 ⇒ FAILED 且零副作用:台账写不进去时继续发,就等于退化成
       「每个进程各发一份」(那正是改前的缺陷形态)。 */
    if (this.db) {
      let migration: ReturnType<typeof migrateStartingInventory>;
      let grantedRow: StartingInventoryGrantRecord | undefined;
      try {
        migration = migrateStartingInventory(this.db, now);
        grantedRow = migration.drift ? undefined : readStartingInventoryGrant(this.db, userId);
      } catch {
        throw new Error('未能核对起始背包领取记录');
      }
      if (migration.drift) {
        return record({
          ...base,
          verdict: 'FAILED',
          reason: '起始背包发放台账的结构漂移(登记的 checksum 与 schema_starting_inventory.sql 对不上)'
            + ' ⇒ 不发(fail-closed):台账写不进去就会变成「每次重启重发一份」,比不发更坏',
        });
      }
      if (grantedRow !== undefined) {
        return record({
          ...base,
          verdict: 'SKIPPED',
          reason: `库里记着这个 id 已领过起始背包(version=${grantedRow.version},`
            + `at=${grantedRow.granted_at})⇒ 不重发(★ 跨进程幂等:重启 / 换房间实例 / 换进程都不发)`,
        });
      }
    }

    /* 闸 1:本房间实例里**已经发过**这个 id(重连 / 重进 / 世界换代后回来都撞这一条)。
       有库模式下它是**快路径**(闸 0 才是真值);无库模式下它是**唯一**的账。 */
    if (this.startingInventoryGranted.has(userId)) {
      return record({
        ...base,
        verdict: 'SKIPPED',
        reason: '本房间已经给他发过起始背包 ⇒ 不重复发(重连 / 重进 / 重置世界之后都不发)',
      });
    }

    /* 闸 2:已有实物或未确认的空包都不能发。非普通传输入席保留旧读口。 */
    let owned: number;
    if (ordinary === undefined) {
      owned = this.authoritativeItemTotal(userId);
    } else {
      const { source, first } = ordinary;
      const db = this.db;
      const unavailable = () => record({
        ...base, verdict: 'FAILED', reason: '未确认原背包或物品基线，未发起始背包',
      });
      if (!attempt.isCurrent()) throw new Error('起始背包发放席位已变更');
      if (db === null || source === undefined || source.uncertain) return unavailable();
      const knownPositive = (kind: LedgerRestoreKind | undefined) =>
        kind === 'canonical-positive' || kind === 'tolerated-positive';
      const hasItems = () => record({
        ...base, verdict: 'SKIPPED', reason: '原账已有物品，未发起始背包',
      });
      if (knownPositive(first)) return hasItems();
      let current: PlayerLedgerObservation;
      try {
        current = observePlayerLedger(db, userId);
      } catch {
        source.uncertain = true;
        return unavailable();
      }
      if (unconfirmedStarterLedger(current.kind)) {
        source.uncertain = true;
        return unavailable();
      }
      if (knownPositive(current.kind)) return hasItems();
      // Only a fresh join can give two independent observations before user-row creation.
      const eligibleBaseline = first === 'missing-user'
        ? current.kind === 'missing-user'
        : current.kind === 'uninitialized' || current.kind === 'canonical-empty';
      if (!eligibleBaseline) return unavailable();
      let baseline: number | null;
      try {
        baseline = peekItemTotalOf(db, userId);
      } catch {
        return unavailable();
      }
      if (baseline === null) return unavailable();
      owned = (this.inventoryTotals.get(userId) ?? 0) + baseline;
    }
    if (owned > 0) {
      return record({
        ...base,
        verdict: 'SKIPPED',
        reason: `权威账里已经有 ${owned} 件 ⇒ 不是空手新玩家,不发起始背包`,
      });
    }

    /* 闸 3:计划 —— 容量 / 内容合法性 / 按优先级截断,全在冻结层那一个纯函数里
       (本类不复制那张表,也不另写一份「够不够」)。 */
    const plan: StartingInventoryPlan = planStartingInventory(capacity);
    if (!plan.ok || plan.total < 1) {
      return record({
        ...base,
        truncated: plan.truncated,
        verdict: 'FAILED',
        reason: plan.ok
          ? '起始背包表是空的 ⇒ 一个都不发(fail-closed;不谎报「发了」)'
          : plan.reason,
      });
    }

    /* 仍走原按件写口；成功落账后、可能抛出的投影与占位前才挂本次撤回依据。 */
    if (!attempt.isCurrent()) throw new Error('起始背包发放席位已变更');
    const issuing: StartingInventoryReport = {
      ...base,
      verdict: 'GRANTED',
      granted: plan.granted,
      truncated: plan.truncated,
      total: plan.total,
      reason: plan.reason,
    };
    if (!Number.isSafeInteger(plan.total)) {
      return record({ ...base, verdict: 'FAILED', reason: '起始背包计划数量异常，未发放' });
    }
    const forward = plan.granted.map((g) => ({ itemId: g.itemId, delta: g.count }));
    const quantities = new Map<number, number>();
    for (const { itemId, delta } of forward) {
      const sum = (quantities.get(itemId) ?? 0) + delta;
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || !Number.isSafeInteger(delta) || delta <= 0
        || !Number.isSafeInteger(sum)) {
        return record({ ...base, verdict: 'FAILED', reason: '起始背包计划数量异常，未发放' });
      }
      quantities.set(itemId, sum);
    }

    /* 总量读为 0 不等于真空。旧档容错加载可能留下与总量漂移的按件明细。 */
    if ((this.inventoryTotals.get(userId) ?? 0) !== 0) {
      return record({ ...base, verdict: 'FAILED', reason: '起始背包原总量未确认，未发放' });
    }
    let hasItem = false;
    for (const [id, qty] of this.itemCounts.get(userId) ?? []) {
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(qty) || qty < 0) {
        return record({ ...base, verdict: 'FAILED', reason: '起始背包原明细异常，未发放' });
      }
      if (qty > 0) hasItem = true;
    }
    if (hasItem) {
      return record({ ...base, verdict: 'SKIPPED', reason: '原按件账里已有物品 ⇒ 不发起始背包' });
    }

    /* 经确认原按件为零；同一个同步写口读回真实新量，撤回只认新旧之差。 */
    this.applyItemCountDelta(userId, forward);
    const bag = this.itemCounts.get(userId);
    if (bag === undefined) throw new Error('未确认起始背包实际落账');
    const expected: Array<readonly [number, number]> = [];
    for (const [id, quantity] of quantities) {
      const after = bag.get(id);
      if (after !== quantity) throw new Error('未确认起始背包实际落账');
      expected.push([id, after]);
    }
    const applied: NonNullable<StartingInventoryAttempt['applied']> = {
      report: issuing,
      bag,
      expected,
      reverse: expected.map(([itemId, after]) => ({ itemId, delta: -after })),
      totalProjected: false,
      claim: 'not-attempted',
      claimMemoAdded: false,
      grantMemoAdded: false,
    };
    attempt.applied = applied;
    this.lastStartingInventory = issuing;
    const ownsBag = (): boolean => attempt.isCurrent() && this.itemCounts.get(userId) === bag;
    try {
      this.projectInventoryTotalFor(userId, ownsBag);
    } catch {
      throw new Error('未能确认起始背包总量');
    }
    if (!ownsBag()) throw new Error('起始背包发放席位或背包已变更');
    applied.totalProjected = true;

    const rejectClaim = (verdict: 'FAILED' | 'SKIPPED', reason: string, reverted: string): StartingInventoryReport => {
      const rollback = this.rollbackStartingInventory(attempt);
      if (rollback.kind === 'not-applied') throw new Error('本次起始背包撤回未确认');
      if (rollback.kind === 'unconfirmed') throw new Error(rollback.reason);
      const report: StartingInventoryReport = { ...base, verdict, reason: reason + reverted };
      if (attempt.isCurrent() && this.lastStartingInventory === rollback.report) this.lastStartingInventory = report;
      return report;
    };

    /* 发成功之后才写库；没收到本次成功凭据时不删任何库行。 */
    if (this.db) {
      let claimed: boolean;
      applied.claim = 'unknown';
      try {
        claimed = claimStartingInventoryGrant(this.db, userId, STARTING_INVENTORY_VERSION, now);
      } catch {
        return rejectClaim('FAILED', '起始背包台账写库失败',
          ' ⇒ 本次内存发放已整批撤回，未确认领取记录');
      }
      applied.claim = claimed ? 'confirmed' : 'occupied';
      if (!claimed) {
        return rejectClaim('SKIPPED', '另一个房间实例 / 进程已经占位(库层唯一约束挡住第二次写入)',
          ' ⇒ 撤回本次发放,只保留对方那一份');
      }
      if (!attempt.isCurrent()) throw new Error('起始背包发放席位已变更');
      if (!this.dbGrantClaimed.has(userId)) {
        this.dbGrantClaimed.add(userId);
        applied.claimMemoAdded = true;
      }
    }

    if (!this.startingInventoryGranted.has(userId)) {
      this.startingInventoryGranted.add(userId);
      applied.grantMemoAdded = true;
    }
    return issuing;
  }

  /** 一次性撤本轮新增的件数、确认过的占位和本轮新增的内存标记。 */
  private rollbackStartingInventory(attempt: StartingInventoryAttempt): StartingInventoryRollback {
    if (attempt.rollbackResult !== undefined) return attempt.rollbackResult;
    const { applied, userId } = attempt;
    attempt.applied = null;
    if (applied === null) return { kind: 'not-applied' };

    const recorded = (result: StartingInventoryRollback): StartingInventoryRollback => {
      attempt.rollbackResult = result;
      return result;
    };
    const receipt = (reason: string, rolledBack: boolean): StartingInventoryReport => {
      const report = { ...applied.report, rolledBack, reason: `${applied.report.reason} ⇒ ${reason}` };
      if (attempt.isCurrent() && this.lastStartingInventory === applied.report) this.lastStartingInventory = report;
      return report;
    };
    const unconfirmed = (reason: string): StartingInventoryRollback => {
      receipt(reason, false);
      return recorded({ kind: 'unconfirmed', reason });
    };
    const ownsBag = (): boolean => attempt.isCurrent() && this.itemCounts.get(userId) === applied.bag;
    if (!ownsBag() || applied.expected.some(([id, count]) => applied.bag.get(id) !== count)) {
      return unconfirmed('本次起始背包原账未确认，未撤物品或领取记录');
    }

    this.applyItemCountDelta(userId, applied.reverse);
    const reversed = applied.expected.map(([id]) => [id, applied.bag.get(id)] as const);
    const stillReversed = (): boolean => ownsBag() && reversed.every(([id, count]) => applied.bag.get(id) === count);
    if (applied.totalProjected) {
      try {
        this.projectInventoryTotalFor(userId, stillReversed);
      } catch {
        return unconfirmed('本次起始背包物品已扣回，总量未确认；未撤领取记录');
      }
    }
    if (!stillReversed()) return unconfirmed('本次起始背包物品已扣回，原账已变；未撤领取记录');
    if (applied.claim === 'unknown') {
      const reason = '本次内存发放已整批撤回，领取记录未确认';
      return recorded({ kind: 'claim-unconfirmed', reason, report: receipt(reason, false) });
    }
    if (applied.claim === 'confirmed' && !this.releaseDbGrantIfOurs(userId)) {
      return unconfirmed('本次起始背包物品已扣回、总量已恢复，领取记录撤销未确认');
    }
    if (!stillReversed()) return unconfirmed('本次起始背包物品已扣回，原账已变；未清内存领取记号');
    if (applied.claimMemoAdded) this.dbGrantClaimed.delete(userId);
    if (applied.grantMemoAdded) this.startingInventoryGranted.delete(userId);

    return recorded({ kind: 'confirmed', report: receipt('已整批撤回', true) });
  }

  /** 仅本次 claim 确认后调用；没证实恰删一行则不清内存记号、不重试。 */
  private releaseDbGrantIfOurs(userId: string): boolean {
    const db = this.db;
    if (db === null) return false;
    try {
      return releaseStartingInventoryGrant(db, userId) === 1;
    } catch {
      return false;
    }
  }

  /**
   * ★ WS-FND-131:这个 id 现在是否**真的**在房间里(成员表里有且 connected)。
   *
   * 装配层用它做**第四方**核对:`runtime.join()` 说 ok 而这里说 false
   * 就是「幽灵席位/被回滚」的现场 —— 那时必须出声拒绝连接,而不是让一个
   * 「连着但不在房里」的客户端继续发报文(见 `room.colyseus.ts` 的 onJoin)。
   */
  /** Original selected ordinary Play only. The resolved auth principal,
   * actual physical socket and action scope are separate server evidence. */
  pinOriginalOrdinaryPlayOwnerMember(actorId:string,expect:MemberSession){
    const root=originalOrdinaryPlayWriterRoom(this);
    if(!root||root.writer.ownerId!==actorId||this.ownerId!==actorId||this.status!==RoomStatus.OPEN)return null;
    const m=this.members.get(actorId),generation=this.memberGens.get(actorId);
    const player=this.playerState(actorId),body=root.world.physics.bodies.get(actorId);
    const {db,raw,world,writer,state}=root;
    if(!m||m!==expect||m.role!==RoomRole.OWNER||generation===undefined||
        !player||!body||body.id!==actorId||this.visitLedgers.has(actorId))return null;
    // The original ordinary requireToken join records this exact proof.
    // True cross-room visit ledgers must remain absent, and the starter
    // inventory's uncertainty is separate from identity and physical seating.
    const originalSeat=this.ordinaryStarterReads.get(m);
    if(!originalSeat||originalSeat.generation!==generation)return null;
    const local=(connected:boolean)=>{
      const p=world.physics.bodies.get(actorId);
      return this.id==='play'&&this.db===db&&this.worldSaveHost===world&&this.state===state&&
        this.status===RoomStatus.OPEN&&state.roomId==='play'&&world.roomId==='play'&&this.memberGens.get(actorId)===generation&&
        this.members.get(actorId)===m&&!this.visitLedgers.has(actorId)&&m.userId===actorId&&
        this.ordinaryStarterReads.get(m)===originalSeat&&originalSeat.generation===generation&&
        m.role===RoomRole.OWNER&&m.connected===connected&&this.playerState(actorId)===player&&
        player.id===actorId&&p===body&&body.id===actorId&&[body.x,body.y,body.z].every(Number.isFinite);
    };
    const current=(phase:'idle'|'active',connected=true)=>{
      try{
        return local(connected)&&writer.current(raw,phase)&&
          raw.get('SELECT role FROM main.room_players WHERE room_id=? AND user_id=?',['play',actorId])?.role===RoomRole.OWNER&&
          local(connected)&&writer.current(raw,phase);
      }catch{return false;}
    };
    return current('idle')?Object.freeze({member:m,body,generation,writer,current}):null;
  }

  /** An acquisition-only original native stage must include the real
   * World own-ground stack and the exact whole bag. The no-grant core
   * retains its existing sentinel; no ground/capacity/body/new entry
   * permission comes from this logical read. Terminal callers may be
   * offline or not yet materialized, but must be the actual same file. */
  private readOriginalOwn711LifecycleStage(p:NonNullable<ReturnType<typeof originalOrdinaryPlayWriterRoom>>,
      actor:string,bag:OriginalOwn711WorkBag,phase:'idle'|'active',allowTerminal=false){
    try{
      const {raw,world}=p,inside=phase==='active';
      const filePhase=allowTerminal&&isOriginalOwn711TerminalRaw(raw,actor,inside)?'terminal':'live';
      const mode=readOriginalOwn711NativeAssetMode(raw,actor,filePhase,inside);
      if(mode==='mainhand-core')return mode;
      if(mode!=='original-acquisition-v1'||p.writer.ownerId!==actor||this.ownerId!==actor||
         !isNativeWorld(world)||!hasExactNativeWorldPrototype(world)||
         !sameNativeWorldMethod(world,'isActualOriginalOwn711WorldGround'))return null;
      const grant=readOriginalOwn711SelectedGrantWord(raw,actor,filePhase,inside);
      if(grant===null||!grant.startsWith('owned-v3:'))return null;
      const current=()=>originalOrdinaryPlayWriterRoom(this)===p&&p.raw===raw&&p.world===world&&
        this.worldSaveHost===world&&this.db===p.db&&this.state===p.state&&
        readOriginalOwn711NativeAssetMode(raw,actor,filePhase,inside)===mode&&
        readOriginalOwn711SelectedGrantWord(raw,actor,filePhase,inside)===grant&&
        sameNativeWorldMethod(world,'isActualOriginalOwn711WorldGround');
      const read=(expected:'absent'|'dropped')=>nativeWorldOriginalMethod('isActualOriginalOwn711WorldGround').call(world,raw,actor,phase,expected);
      if(!current())return null;
      const absent=read('absent'),dropped=read('dropped');
      if(absent===dropped)return null;
      const bobo=readOriginalMeadowBoboGrowthIdentity(raw,actor,filePhase,inside);
      const growth=readOriginalFirstHuntGrowthIdentity(raw,actor,filePhase,inside);
      const core=bobo?readBoboEconOwn711Core(raw,actor,bobo.installation,bag):
        growth?readGrowthEconOwn711Core(raw,actor,growth.installation,bag):bag;
      if(!core)return null;
      const stage=originalOwn711LogicalWorkStage(core,dropped?1:0);
      return stage!==null&&current()&&read(dropped?'dropped':'absent')&&!read(dropped?'absent':'dropped')&&
        current()?stage:null;
    }catch{return null;}
  }

  private readOriginalOwn711BoboGear(raw:SqlConnection,actor:string,active:boolean,terminal=false){
    const b=readOriginalMeadowBoboGrowthIdentity(raw,actor,terminal?'terminal':'live',active);
    return b?readBoboEconGear(raw,actor,b.installation):undefined;
  }
  /** Exact original retained owner seat, not a new login or terminal
   * claim. Warm reattachment/real physical close can preserve an actual
   * downed or fractional-health body, but only its known unchanged native
   * whole bag and slot, and in acquisition mode the true original stage
   * with native own-ground. No missing row inference or generic replay. */
  private pinOriginalOwn711RetainedSeat(actor:string,member:MemberSession){
    try{
      const p=originalOrdinaryPlayWriterRoom(this),generation=this.memberGens.get(actor),player=this.playerState(actor);
      if(!p||!generation||p.writer.ownerId!==actor||this.ownerId!==actor||!player||this.members.get(actor)!==member||
         !isOriginalOwn711SelectedWriter(p.writer,p.raw,'idle'))return null;
      const source=this.ordinaryStarterReads.get(member),physics=p.world.physics,body=physics.bodies.get(actor),
        slot=readOriginalOwn711SlotImage(p.raw,actor),bag=readOriginalOwn711CanonicalBag(this,actor,'idle'),
        counts=this.itemCounts.get(actor),total=this.inventoryTotals.get(actor),frame=p.world.frame,tick=this.state.meta.tick,
        gear=this.readOriginalOwn711BoboGear(p.raw,actor,false);
      if(gear===null||!source||source.generation!==generation||source.uncertain||!body||body.id!==actor||
         ![body.x,body.y,body.z].every(Number.isFinite)||!slot||!bag||slot.count!==bag.count||
         !counts||total!==bag.total||player.weaponId!==(gear?.weapon||slot.itemId))return null;
      const stage=this.readOriginalOwn711LifecycleStage(p,actor,bag,'idle');
      if(stage===null)return null;
      const entries=Object.freeze([...counts].map(([id,n])=>Object.freeze([id,n] as const))),x=body.x,y=body.y,z=body.z;
      if(entries.some(([id,n])=>!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(n)||n<0)||
         entries.filter(([,n])=>n>0).length!==bag.counts.size||[...bag.counts].some(([id,n])=>counts.get(id)!==n))return null;
      const current=(phase:'idle'|'active',connected:boolean)=>{
        try{
          const live=readOriginalOwn711CanonicalBag(this,actor,phase),hand=readOriginalOwn711SlotImage(p.raw,actor),
            gearNow=this.readOriginalOwn711BoboGear(p.raw,actor,phase==='active');
          return gearNow!==null&&gearNow?.weapon===gear?.weapon&&gearNow?.armor===gear?.armor&&
            !!live&&!!hand&&live.raw===bag.raw&&live.grant===bag.grant&&hand.word===slot.word&&
            this.readOriginalOwn711LifecycleStage(p,actor,live,phase)===stage&&
            isOriginalOwn711SelectedWriter(p.writer,p.raw,phase)&&originalOrdinaryPlayWriterRoom(this)===p&&
            this.status===RoomStatus.OPEN&&this.members.size===1&&this.state.players.length===1&&p.world.playerCount===1&&
            this.members.get(actor)===member&&member.userId===actor&&member.role===RoomRole.OWNER&&member.connected===connected&&
            this.memberGens.get(actor)===generation&&this.ordinaryStarterReads.get(member)===source&&!source.uncertain&&
            this.playerState(actor)===player&&player.weaponId===(gear?.weapon||slot.itemId)&&p.world.physics===physics&&
            physics.bodies.get(actor)===body&&body.x===x&&body.y===y&&body.z===z&&p.world.frame===frame&&this.state.meta.tick===tick&&
            this.itemCounts.get(actor)===counts&&this.inventoryTotals.get(actor)===total&&counts.size===entries.length&&
            entries.every(([id,n])=>counts.get(id)===n)&&!this.visitLedgers.has(actor)&&!this.pendingWorldRemovals.size&&
            p.raw.get('SELECT role FROM main.room_players WHERE room_id=? AND user_id=?',['play',actor])?.role===RoomRole.OWNER&&
            isOriginalOwn711SelectedWriter(p.writer,p.raw,phase);
        }catch{return false;}
      };
      return current('idle',member.connected)?Object.freeze({root:p,current}):null;
    }catch{return null;}
  }
  /** Exact selected #711 local bag, including a real known empty pair.
   * No missing-value fallback, actor grant, or native writer from this read. */
  private pinOriginalOwn711Bag(actorId:string,terminalToken?:object){
    try{
      const p=originalOrdinaryPlayWriterRoom(this),offline=terminalToken!==undefined;
      if(!p||p.writer.edition!==ORIGINAL_OWN_711_FILE_EDITION||this.ownerId!==actorId||p.writer.ownerId!==actorId||
          this.status!==RoomStatus.OPEN||this.members.size!==1||this.state.players.length!==1||
          p.world.playerCount!==1||this.visitLedgers.has(actorId)||this.pendingWorldRemovals.size!==0||
          !this.itemCounts.has(actorId)||!this.inventoryTotals.has(actorId))return null;
      const member=this.members.get(actorId),generation=this.memberGens.get(actorId),player=this.playerState(actorId),
        physics=p.world.physics,body=physics.bodies.get(actorId),counts=this.itemCounts.get(actorId),total=this.inventoryTotals.get(actorId),
        frame=p.world.frame,tick=this.state.meta.tick;
      if(!member||member.userId!==actorId||member.role!==RoomRole.OWNER||member.connected===offline||
          generation===undefined||!player||player.id!==actorId||!body||body.id!==actorId||!counts||
          typeof total!=='number'||!Number.isSafeInteger(total)||total<0||
          ![body.x,body.y,body.z].every(Number.isFinite)||!Number.isSafeInteger(frame)||frame<0||
          !Number.isSafeInteger(tick)||tick<0)return null;
      const source=this.ordinaryStarterReads.get(member);
      if(!source||source.generation!==generation||source.uncertain)return null;
      const rawEntries=Object.freeze([...counts].map(([id,n])=>Object.freeze([id,n] as const)));
      if(rawEntries.some(([id,n])=>!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(n)||n<0)||
          rawEntries.reduce((sum,[,n])=>sum+n,0)!==total)return null;
      const positive=Object.freeze(rawEntries.filter(([,n])=>n>0).sort((a,b)=>a[0]-b[0]));
      const viewCounts=new Map<number,number>(positive),pose=Object.freeze({x:body.x,y:body.y,z:body.z});
      const initial=this.own711InitialEmptySeats.get(member);
      const initialSeat=!offline&&initial?pinOriginalOrdinaryActorSeat(this,actorId):null;
      const initialEmpty=!offline&&!!initial&&!!initialSeat&&initialSeat.writer===p.writer&&initial.generation===generation&&initial.counts===counts&&
        initial.source===source&&counts.size===0&&total===0;
      const phaseCurrent=(phase:'idle'|'active')=>offline?
        phase==='active'?ownsOriginalOwn711FileRoot(terminalToken!,p.raw,'capture')&&
          isOriginalOwn711SelectedWriter(p.writer,p.raw,phase):isOriginalOwn711TerminalRaw(p.raw,actorId,false):
        isOriginalOwn711SelectedWriter(p.writer,p.raw,phase);
      const current=(phase:'idle'|'active')=>{
        try{
          return phaseCurrent(phase)&&(!initialEmpty||initialSeat?.current(phase)===true)&&originalOrdinaryPlayWriterRoom(this)===p&&this.id==='play'&&this.db===p.db&&
            this.worldSaveHost===p.world&&this.state===p.state&&this.status===RoomStatus.OPEN&&
            this.members.size===1&&this.state.players.length===1&&p.world.playerCount===1&&
            this.members.get(actorId)===member&&member.role===RoomRole.OWNER&&member.connected!==offline&&
            this.memberGens.get(actorId)===generation&&this.ordinaryStarterReads.get(member)===source&&
            source.generation===generation&&!source.uncertain&&this.playerState(actorId)===player&&
            !this.visitLedgers.has(actorId)&&this.pendingWorldRemovals.size===0&&p.world.physics===physics&&
            physics.bodies.get(actorId)===body&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
            p.world.frame===frame&&this.state.meta.tick===tick&&this.itemCounts.get(actorId)===counts&&
            this.inventoryTotals.get(actorId)===total&&counts.size===rawEntries.length&&
            rawEntries.every(([id,n])=>counts.get(id)===n)&&viewCounts.size===positive.length&&
            positive.every(([id,n])=>viewCounts.get(id)===n)&&(!initialEmpty||initialSeat?.current(phase)===true)&&phaseCurrent(phase);
        }catch{return false;}
      };
      return current(offline?'active':'idle')?Object.freeze({counts:viewCounts as ReadonlyMap<number,number>,total,current,initialEmpty}):null;
    }catch{return null;}
  }
  pinOriginalOwn711HotBag(actorId:string){return this.pinOriginalOwn711Bag(actorId);}
  pinOriginalOwn711TerminalHotBag(actorId:string,token:object){return this.pinOriginalOwn711Bag(actorId,token);}

  /** Only the separately selected first-hunt turn may have this warm bag
   * stage. The old CRAFT/PICKUP/USE handlers and ordinary ledgers are unchanged. */
  prepareOriginalFirstHuntEconBag(ctx:GrowthNativeContext,turn:GrowthEconBagTurn|BoboBagTurn):GrowthEconBagLeg|null{
    try{
      const boboTurn=turn.kind.startsWith('bobo-'),bobo=isBoboBagRaw(ctx.raw,ctx.ownerId,ctx.installation),
        turnCurrent=(phase:'active'|'idle')=>boboTurn?
          bobo&&readBoboBagTurn(ctx,turn as BoboBagTurn,phase):
          readGrowthEconBagTurn(ctx,turn as GrowthEconBagTurn,phase);
      const root=originalOrdinaryPlayWriterRoom(this),actor=ctx.ownerId,
        member=this.members.get(actor),generation=this.memberGens.get(actor),player=this.playerState(actor);
      if(!root||root.raw!==ctx.raw||root.db!==ctx.db||root.world!==ctx.world||root.writer.ownerId!==actor||
        ctx.room!==this||this.ownerId!==actor||this.id!=='play'||!member?.connected||member.role!==RoomRole.OWNER||
        generation===undefined||!player||!turnCurrent('active')||
        this.prepareOriginalFirstHuntEconBag!==RoomRuntime.prototype.prepareOriginalFirstHuntEconBag||
        Object.getPrototypeOf(this.ac)!==AntiCheatRoom.prototype||this.ac.inventory!==AntiCheatRoom.prototype.inventory||
        this.carryCapacityOf!==RoomRuntime.prototype.carryCapacityOf)return null;
      const body=root.world.physics.bodies.get(actor),physics=root.world.physics,capacity=this.carryCapacityOf(actor),
        tick=this.state.meta.tick,held=this.itemCounts.get(actor),old=this.inventoryTotals.get(actor),
        slot=readOriginalOwn711SlotImage(ctx.raw,actor),starter=this.ordinaryStarterReads.get(member),
        worn=()=>bobo?root.world.weaponOf(actor):slot?.itemId,initialWeapon=worn();
      if(!body||body.id!==actor||!held||old===undefined||!slot||!starter||starter.uncertain||
        starter.generation!==generation||initialWeapon===undefined||player.weaponId!==initialWeapon||!Number.isSafeInteger(capacity)||capacity<1||
        !Number.isSafeInteger(tick)||tick<0||old!==turn.before.total||
        slot.count!==(turn.before.counts.get(711)??0)||slot.count!==(turn.after.counts.get(711)??0)||
        ctx.raw.get('SELECT 1 FROM main.ai_item_instances LIMIT 1',[])!==undefined||peekItemTotalOf(root.db,actor)!==0)return null;
      const beforeAll=new Map(held),beforePos=new Map([...held].filter(([,n])=>n>0));
      const equal=(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>)=>a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
      if(!equal(beforePos,turn.before.counts)||[...held].some(([id,n])=>!Number.isSafeInteger(id)||id<=0||
         !Number.isSafeInteger(n)||n<0))return null;
      const {x,y,z}=body,ops=turn.ops;
      const pick=turn.kind==='pickup'&&ops.length===1&&ops[0]?.delta===1&&
        (ops[0].itemId===121||ops[0].itemId===162||ops[0].itemId===755),
        make=turn.kind==='make-tea'&&ops.length===2&&ops[0]?.itemId===121&&ops[0].delta===-2&&
        ops[1]?.itemId===601&&ops[1].delta===1,
        drink=turn.kind==='drink-tea'&&ops.length===1&&ops[0]?.itemId===601&&ops[0].delta===-1;
      if(boboTurn?!isBoboBagOps(turn as BoboBagTurn):!pick&&!make&&!drink)return null;
      const derived=new Map(turn.before.counts);
      let net=0;
      for(const o of ops){
        const n=(derived.get(o.itemId)??0)+o.delta;
        if(!Number.isSafeInteger(n)||n<0)return null;
        if(n===0)derived.delete(o.itemId);else derived.set(o.itemId,n);
        net+=o.delta;
      }
      if(!equal(derived,turn.after.counts)||turn.after.total!==old+net||!Number.isSafeInteger(turn.after.total))return null;
      let published:Map<number,number>|null=null,entered=false;
      const current=(phase:'active'|'idle',image:'before'|'after')=>{
        try{
          const expect=image==='before'?held:published,now=this.itemCounts.get(actor);
          return readGrowthEconomyNativeContext(ctx,phase)===ctx&&originalOrdinaryPlayWriterRoom(this)===root&&
            this.status===RoomStatus.OPEN&&this.members.size===1&&this.members.get(actor)===member&&member.connected&&
            this.memberGens.get(actor)===generation&&this.ordinaryStarterReads.get(member)===starter&&!starter.uncertain&&
            !this.visitLedgers.has(actor)&&this.pendingWorldRemovals.size===0&&
            this.playerState(actor)===player&&player.weaponId===(image==='before'?initialWeapon:worn())&&this.state.meta.tick===tick&&
            root.world.physics===physics&&physics.bodies.get(actor)===body&&body.x===x&&body.y===y&&body.z===z&&
            this.carryCapacityOf(actor)===capacity&&readOriginalOwn711SlotImage(ctx.raw,actor)?.word===slot.word&&
            !!now&&now===expect&&equal(now,image==='before'?beforeAll:turn.after.counts)&&
            this.inventoryTotals.get(actor)===(image==='before'?old:turn.after.total)&&ctx.current(phase);
        }catch{return false;}
      };
      if(!current('active','before'))return null;
      const action=pick||turn.kind==='bobo-pickup'?RoomAction.PICKUP_ITEM:
        make||turn.kind==='bobo-bake'||turn.kind==='bobo-mill'?RoomAction.CRAFT:
        turn.kind==='bobo-gather'?RoomAction.GATHER:RoomAction.USE_ITEM;
      // Reject a known full bag before inspecting/moving the retained target.
      if(turn.after.total>capacity&&(!boboTurn||ops.length!==0)||!this.authorize(actor,action).allowed||
        this.consumeActionBudget(actor,action)!==null)return Object.freeze({kind:'denied'});
      const tokens=new Set<NonNullable<InventoryOp['source']>>();
      const paid=ops.map(o=>{
        if(o.delta<0)return o;
        const source=mintItemSourceToken({actorId:actor,itemId:o.itemId,
          purpose:action===RoomAction.PICKUP_ITEM?ItemSourcePurpose.PICKUP:
            action===RoomAction.GATHER?ItemSourcePurpose.GATHER:ItemSourcePurpose.CRAFT,tick});
        tokens.add(source);
        return Object.freeze({...o,source});
      });
      if(paid.length>0){
        const verdict=this.ac.inventory(actor,{tick,ops:Object.freeze(paid),allowedSources:tokens,
          beforeTotal:old,beforeByItem:new Map(beforePos),capacity});
        if(verdict.violation)this.pendingViolations.push(verdict.violation);
        if(!current('active','before')||!turnCurrent('active'))return null;
        if(!verdict.allowed)return Object.freeze({kind:'denied'});
        if(verdict.afterTotal!==turn.after.total)return null;
      }else if(!boboTurn||turn.after.total!==old||!turnCurrent('active'))return null;
      const publish=()=>{
        try{
          if(entered||!turnCurrent('idle')||!current('idle','before'))return false;
          const row=ctx.raw.get('SELECT id,inventory_json FROM main.users WHERE id=?',[actor]),
            cold=observePlayerLedger(root.db,actor);
          if(row?.id!==actor||row.inventory_json!==turn.after.json||
            (cold.kind!=='canonical-empty'&&cold.kind!=='canonical-positive')||
            !equal(cold.ledger.counts,turn.after.counts)||cold.ledger.total!==turn.after.total||!current('idle','before'))return false;
          entered=true;
          published=new Map(turn.after.counts);
          this.itemCounts.set(actor,published);this.inventoryTotals.set(actor,turn.after.total);
          this.projectAllPlayers();
          return current('idle','after')&&turnCurrent('idle');
        }catch{return false;}
      };
      return Object.freeze({kind:'ready',current,publish});
    }catch{return null;}
  }

  /** Original acquisition gates stay disjoint from generic inventory and
   * from the already selected no-grant mainhand edition. All permissions
   * below are current, native, one-pending-input proofs. */
  private isOriginalOwn711AcquisitionNativeAiEmpty(raw:SqlConnection,actor:string):boolean{
    try{return this.db instanceof SqliteDb&&SqliteDb.prototype.connection.call(this.db)===raw&&
      raw.get('SELECT 1 FROM main.ai_item_instances LIMIT 1',[])===undefined&&peekItemTotalOf(this.db,actor)===0;}
    catch{return false;}
  }
  isActualOriginalOwn711WorldAcquisitionReader(world:object,raw:SqlConnection,actor:string,permit:object):boolean{
    try{
      const p=originalOrdinaryPlayWriterRoom(this),a=pinOriginalOwn711AcquisitionReader(this,actor,permit);
      return !!p&&p.world===world&&p.raw===raw&&p.writer.ownerId===actor&&a?.writer===p.writer&&
        a.current('idle')&&readOriginalOwn711NativeAssetMode(raw,actor,'live',false)==='original-acquisition-v1'&&
        this.isOriginalOwn711AcquisitionNativeAiEmpty(raw,actor)&&!!this.pinOriginalOwn711HotBag(actor)&&a.current('idle');
    }catch{return false;}
  }
  pinOriginalOwn711AcquisitionSeat(actor:string,input:ActionPayload&OriginalOwn711AcquireAct){
    try{
      const p=originalOrdinaryPlayWriterRoom(this),a=pinOriginalOwn711AcquisitionOffer(this,actor,input);
      if(!p||p.writer.ownerId!==actor||!a||a.view.writer!==p.writer||!a.view.current('idle')||
         readOriginalOwn711NativeAssetMode(p.raw,actor,'live',false)!=='original-acquisition-v1'||
         !this.isOriginalOwn711AcquisitionNativeAiEmpty(p.raw,actor))return null;
      const previous=own711AcquisitionInputs.get(input);
      if(previous)return previous.room===this&&previous.actor===actor&&previous.current('idle')?
        Object.freeze({permit:previous.permit,capacity:previous.capacity,current:previous.current,target:previous.target}):null;
      const member=this.members.get(actor),held=this.pinOriginalOwn711HotBag(actor),bag=this.itemCounts.get(actor),
        physics=p.world.physics,body=physics.bodies.get(actor),player=this.playerState(actor),frame=p.world.frame,tick=this.state.meta.tick,
        capacity=this.carryCapacityOf(actor);
      if(!member||!held||!bag||!body||!player||!Number.isSafeInteger(capacity)||capacity<=0||held.total>capacity)return null;
      const x=body.x,y=body.y,z=body.z,permit=Object.freeze({});
      const current=(phase:Own711AcquisitionPhase)=>{
        try{return originalOrdinaryPlayWriterRoom(this)===p&&a.view.current(phase)&&
          readOriginalOwn711NativeAssetMode(p.raw,actor,'live',phase==='active')==='original-acquisition-v1'&&
          this.members.get(actor)===member&&member.connected===true&&member.role===RoomRole.OWNER&&
          this.state===p.state&&this.playerState(actor)===player&&p.world.physics===physics&&
          physics.bodies.get(actor)===body&&body.id===actor&&body.x===x&&body.y===y&&body.z===z&&
          p.world.frame===frame&&this.state.meta.tick===tick&&this.carryCapacityOf(actor)===capacity&&
          this.isOriginalOwn711AcquisitionNativeAiEmpty(p.raw,actor)&&a.view.current(phase);}
        catch{return false;}
      };
      if(!current('idle')||!held.current('idle'))return null;
      const entry:Own711AcquisitionWorkPermit={room:this,world:p.world,raw:p.raw,actor,permit,input,target:a.target,
        capacity,map:bag,before:held,current,stage:'ready'};
      own711AcquisitionInputs.set(input,entry);own711AcquisitionPermits.set(permit,entry);
      return Object.freeze({permit,capacity,current,target:a.target});
    }catch{return null;}
  }
  isActualOriginalOwn711WorldAcquisitionPermit(world:object,raw:SqlConnection,actor:string,permit:object,
      request:OriginalOwn711AcquireAct,phase:Own711AcquisitionPhase,target:OriginalOwn711WorldOffer):boolean{
    const p=own711AcquisitionPermits.get(permit);
    return !!p&&p.room===this&&p.world===world&&p.raw===raw&&p.actor===actor&&p.input===request&&
      p.target===target&&p.current(phase);
  }
  prepareOriginalOwn711StarterAssetInput(actor:string){
    try{
      const p=originalOrdinaryPlayWriterRoom(this),seat=pinOriginalOrdinaryActorSeat(this,actor),
        member=this.members.get(actor),hot=this.pinOriginalOwn711HotBag(actor),bag=this.itemCounts.get(actor);
      if(!p||p.writer.ownerId!==actor||seat?.writer!==p.writer||!seat.current('idle')||!member||!hot?.initialEmpty||!bag||
         own711StarterInputOwners.has(member)||p.world.frame!==0||this.state.meta.tick!==0||
         readOriginalOwn711NativeAssetMode(p.raw,actor,'live',false)!=='original-acquisition-v1'||
         readOriginalOwn711GrantAbsence(p.raw,actor)!=='empty-v3'||!this.isOriginalOwn711AcquisitionNativeAiEmpty(p.raw,actor)||
         p.raw.get('SELECT inventory_json FROM main.users WHERE id=?',[actor])?.inventory_json!=='{}')return null;
      const capacity=this.carryCapacityOf(actor),plan=planStartingInventory(capacity),grantedAt=this.clock.nowMs(),
        initial=this.own711InitialEmptySeats.get(member),player=this.playerState(actor),physics=p.world.physics,body=physics.bodies.get(actor);
      if(capacity!==carryItemCapacity(carryCapacityOfLevel(1))||capacity!==160||!Number.isSafeInteger(grantedAt)||grantedAt<0||
         !plan.ok||plan.total!==7||plan.truncated.length!==0||
         !initial||initial.counts!==bag||!player||!body)return null;
      const expected=new Map(plan.granted.map(g=>[g.itemId,g.count] as const)),permit=Object.freeze({});
      if(expected.size!==4||expected.get(101)!==2||expected.get(106)!==2||expected.get(118)!==2||expected.get(201)!==1)return null;
      const x=body.x,y=body.y,z=body.z;
      const current=(phase:Own711AcquisitionPhase)=>{
        try{return originalOrdinaryPlayWriterRoom(this)===p&&seat.current(phase)&&
          readOriginalOwn711NativeAssetMode(p.raw,actor,'live',phase==='active')==='original-acquisition-v1'&&
          this.members.get(actor)===member&&member.connected===true&&member.role===RoomRole.OWNER&&this.state===p.state&&
          this.own711InitialEmptySeats.get(member)===initial&&this.playerState(actor)===player&&p.world.physics===physics&&
          physics.bodies.get(actor)===body&&body.id===actor&&body.x===x&&body.y===y&&body.z===z&&
          p.world.frame===0&&this.state.meta.tick===0&&this.carryCapacityOf(actor)===capacity&&
          this.isOriginalOwn711AcquisitionNativeAiEmpty(p.raw,actor)&&seat.current(phase);}
        catch{return false;}
      };
      if(!current('idle')||!hot.current('idle'))return null;
      own711StarterInputOwners.add(member);
      own711StarterPermits.set(permit,{room:this,raw:p.raw,actor,capacity,map:bag,before:hot,current,stage:'ready',expected,member,plan,grantedAt});
      return Object.freeze({permit,capacity,grantedAt});
    }catch{return null;}
  }
  isActualOriginalOwn711StarterPermit(raw:SqlConnection,actor:string,permit:object,phase:Own711AcquisitionPhase,
      capacity:number,grantedAt:number):boolean{
    const p=own711StarterPermits.get(permit);
    return !!p&&p.room===this&&p.raw===raw&&p.actor===actor&&p.capacity===capacity&&p.grantedAt===grantedAt&&p.current(phase);
  }
  /** Real native old AC in the lexical selected work cut. No generic items
   * source, counters, grants or recovery callbacks escape this permit. */
  stageOriginalOwn711AcquisitionAc(permit:object,input:OriginalOwn711AcquireAct,proof:object,phase:Own711AcquisitionPhase):boolean|null{
    const p=own711AcquisitionPermits.get(permit);
    try{
      if(phase!=='active'||!p||p.room!==this||p.input!==input||p.stage!=='ready'||!p.current('active')||
          !p.before.current('active'))return null;
      const b=readOriginalOwn711AcquisitionBagProof(proof,this,p.raw,permit,'active','ac'),v=own711SelectedWorkOp(input.op);
      if(!b||b.kind!=='change'||b.actor!==p.actor||b.op!==v.eco||b.capacity!==p.capacity||
         b.before.total!==p.before.total||!own711SameCountMap(b.before.counts,p.before.counts)||b.ops.length===0||
         b.source?.purpose!==v.purpose||b.source?.itemId!==v.output||
         b.after.total!==b.before.total+v.net||!Number.isSafeInteger(b.after.total)||b.after.total<0)return null;
      const positives=b.ops.filter(o=>o.delta>0),derived=new Map(b.before.counts);
      for(const {itemId,delta} of b.ops){
        if(!Number.isSafeInteger(itemId)||itemId<=0||!Number.isSafeInteger(delta)||delta===0)return null;
        const n=(derived.get(itemId)??0)+delta;
        if(!Number.isSafeInteger(n)||n<0)return null;
        if(n===0)derived.delete(itemId);else derived.set(itemId,n);
      }
      if(!own711SameCountMap(derived,b.after.counts)||(v.output===undefined?positives.length!==0:
        positives.length!==1||positives[0]?.itemId!==v.output||positives[0]?.delta!==1))return null;
      if(!this.authorize(p.actor,v.action).allowed||this.consumeActionBudget(p.actor,v.action)!==null){
        p.stage='refused';return false;
      }
      if(!p.current('active')||!p.before.current('active'))return null;
      const token=b.source?mintItemSourceToken({actorId:p.actor,itemId:b.source.itemId,purpose:b.source.purpose,tick:this.state.meta.tick}):null;
      const ops=Object.freeze(b.ops.map(o=>Object.freeze({...o,...(o.delta>0&&token?{source:token}:{})})));
      p.stage='entered';
      const r=this.ac.inventory(p.actor,{tick:this.state.meta.tick,ops,allowedSources:new Set(token?[token]:[]),
        beforeTotal:b.before.total,beforeByItem:new Map(b.before.counts),capacity:p.capacity});
      if(r.violation)this.pendingViolations.push(r.violation);
      if(!p.current('active')||!p.before.current('active'))return null;
      if(r.allowed===false){p.stage='refused';return false;}
      if(r.allowed!==true||r.afterTotal!==b.after.total)return null;
      p.stage='passed';
      return true;
    }catch{return null;}
  }
  stageOriginalOwn711AcquisitionSlot(permit:object,evidence:OriginalOwn711BagChangeEvidence):OriginalOwn711SlotImage|null{
    const p=own711AcquisitionPermits.get(permit);
    if(!p||p.room!==this||p.stage!=='passed'||!p.current('active')||!p.before.current('active'))return null;
    const result=stageOriginalOwn711BagChange(p.raw,this,p.actor,evidence);
    if(!result||!p.current('active')||!p.before.current('active'))return null;
    p.stage='slotted';
    return result;
  }
  private publishOriginalOwn711LogicalBag(permit:object,proof:object,kind:'starter'|'change'):boolean{
    try{
      const p=kind==='starter'?own711StarterPermits.get(permit):own711AcquisitionPermits.get(permit),mount=originalOrdinaryPlayWriterRoom(this);
      if(!p||p.room!==this||!mount||mount.raw!==p.raw||mount.writer.ownerId!==p.actor||
        p.stage!==(kind==='starter'?'ready':'slotted')||!p.current('idle')||!p.before.current('idle')||
        this.itemCounts.get(p.actor)!==p.map)return false;
      const b=readOriginalOwn711AcquisitionBagProof(proof,this,p.raw,permit,'idle','publish'),
        cold=readOriginalOwn711CanonicalBag(this,p.actor,'idle'),slot=readOriginalOwn711SlotImage(p.raw,p.actor);
      if(!b||!cold||!slot||b.kind!==kind||b.actor!==p.actor||b.capacity!==p.capacity||
        b.before.total!==p.before.total||!own711SameCountMap(b.before.counts,p.before.counts)||
        b.after.total!==cold.total||!own711SameCountMap(b.after.counts,cold.counts)||cold.count!==slot.count||
        !p.current('idle')||!p.before.current('idle'))return false;
      if(kind==='starter'){
        const starter=own711StarterPermits.get(permit),grant=p.raw.all('SELECT user_id,version,granted_at FROM main.user_starting_inventory LIMIT 2',[]);
        if(!starter||grant.length!==1||grant[0]?.user_id!==p.actor||grant[0]?.version!==STARTING_INVENTORY_VERSION||
           grant[0]?.granted_at!==starter.grantedAt||slot.count!==0||slot.itemId!==0||slot.revision!==0||slot.receipt!==null||b.before.total!==0||
           b.after.total!==starter.plan.total||!own711SameCountMap(b.after.counts,starter.expected))return false;
      }
      const next=new Map(b.after.counts);
      p.stage='entered'; // A partial hot publish is not permission to replay a committed native write.
      this.itemCounts.set(p.actor,next);this.inventoryTotals.set(p.actor,b.after.total);
      this.projectAllPlayers();
      const hot=this.pinOriginalOwn711HotBag(p.actor),after=readOriginalOwn711SlotImage(p.raw,p.actor);
      if(!hot||hot.total!==b.after.total||!own711SameCountMap(hot.counts,b.after.counts)||!hot.current('idle')||
        after?.word!==slot.word||this.itemCounts.get(p.actor)!==next||this.playerState(p.actor)?.weaponId!==slot.itemId||
        !p.current('idle'))return false;
      if(kind==='starter'){
        const starter=own711StarterPermits.get(permit)!;
        // Keep the private first-seat identity through ECO's final readback.
        // Its exact old empty Map is no longer the live Map, and the native
        // positive v3 row plus the one pending-seat use forbid another grant.
        this.startingInventoryGranted.add(p.actor);
        this.dbGrantClaimed.add(p.actor);
        this.lastStartingInventory={userId:p.actor,verdict:'GRANTED',granted:starter.plan.granted,
          truncated:starter.plan.truncated,total:starter.plan.total,capacity:p.capacity,reason:starter.plan.reason,rolledBack:false};
      }
      p.stage='published';
      return p.current('idle');
    }catch{return false;}
  }
  publishOriginalOwn711StarterBag(permit:object,proof:object):boolean{
    return this.publishOriginalOwn711LogicalBag(permit,proof,'starter');
  }
  publishOriginalOwn711AcquisitionBag(permit:object,proof:object):boolean{
    return this.publishOriginalOwn711LogicalBag(permit,proof,'change');
  }

  /** Actual current native profile and exact owned bag, including positive
   * empty. The separate genuine selected asset participant permits one old
   * native save. No generic empty row, quest progress, or other gear added. */
  readOriginalOwn711AssetInput(actorId:string,token?:object,work?:Own711AssetCheckpoint){
    try{
      const hot=this.pinOriginalOwn711Bag(actorId,token),p=originalOrdinaryPlayWriterRoom(this),
        phase=token===undefined?'idle' as const:'active' as const,player=this.playerState(actorId);
      if(!hot||!p||!player||!hot.current(phase)||this.questUnread.has(actorId)||
          Object.keys(npcTalkQuestCodesOf(this.id,actorId,this.state)).length!==0||
          this.mainlineCompletedFor(actorId)!==0||storyWitnessOf(this.id,actorId,this.state).length!==0)return null;
      const draft=work===undefined?null:readOriginalOwn711AcquisitionDraft(work,this,actorId,phase);
      if(work!==undefined&&(token!==undefined||!draft||readOriginalOwn711NativeAssetMode(p.raw,actorId,'live',false)!=='original-acquisition-v1'))return null;
      const rows=p.world.exportPlayerSnapshots(),profile=rows[0],gear=this.readOriginalOwn711BoboGear(p.raw,actorId,phase==='active');
      if(gear===null||rows.length!==1||profile?.userId!==actorId||!profile.equipment||
          JSON.stringify(profile.equipment)!==JSON.stringify(gear?.armor?[gear.armor]:[])||!hot.current(phase))return null;
      const row=Object.freeze({...profile,talent:Object.freeze([...(profile.talent??[])]),
        equipment:Object.freeze([...(profile.equipment??[])]),dir:player.dir,heldItemId:player.heldItemId});
      const snapshotRows=Object.freeze([row]);
      const ledger=Object.freeze(draft?{counts:new Map(draft.counts),total:draft.total}:{counts:hot.counts,total:hot.total});
      const playerLedgers=new Map<string,PlayerLedgerSnapshot>([[actorId,ledger]]);
      const input=Object.freeze({playerLedgers,snapshotRows});
      const current=(check:'idle'|'active')=>{
        try{
          const native=p.world.exportPlayerSnapshots(),v=native[0],
            planned=work===undefined?null:readOriginalOwn711AcquisitionDraft(work,this,actorId,check);
          return (work===undefined||!!planned&&planned.total===ledger.total&&own711SameCountMap(planned.counts,ledger.counts))&&
            hot.current(check)&&originalOrdinaryPlayWriterRoom(this)===p&&native.length===1&&!!v&&
            v.userId===actorId&&v.level===row.level&&v.exp===row.exp&&v.hp===row.hp&&v.x===row.x&&v.y===row.y&&v.z===row.z&&
            JSON.stringify(v.talent??[])===JSON.stringify(row.talent)&&JSON.stringify(v.equipment??[])===JSON.stringify(row.equipment)&&
            this.playerState(actorId)===player&&player.dir===row.dir&&player.heldItemId===row.heldItemId&&
            playerLedgers.size===1&&playerLedgers.get(actorId)===ledger&&hot.current(check);
        }catch{return false;}
      };
      if(!current(phase))return null;
      const record=Object.freeze({room:this,world:p.world,raw:p.raw,token,row,current});
      own711AssetInputs.set(input,record);own711AssetLedgerMaps.set(playerLedgers,record);
      if(token)own711TerminalSnapshotRows.set(row,Object.freeze({token,raw:p.raw,room:this,current:()=>current('active')}));
      return input;
    }catch{return null;}
  }

  /** The existing native room/world pair may observe a genuine selected
   * first-hunt permit. No old mode or structurally supplied object can
   * invoke any new active actor, file or native world operation. */
  isActualOriginalGrowthWorldPermit(world:object,raw:SqlConnection,permit:object,
      operation:'install'|'restore-progress'|'strike-offer'|'strike-act'|'ground-read'|'ground-take'|'snapshot'|'write-cut'|'terminal',
      phase:'idle'|'active'):boolean{
    const ctx=readGrowthNativeContext(permit,phase);
    if(!ctx||ctx.room!==this||ctx.world!==world||ctx.raw!==raw||ctx.ownerId!==this.ownerId||
       RoomRuntime.prototype.isActualOriginalGrowthWorldPermit!==this.isActualOriginalGrowthWorldPermit)return false;
    if(operation==='install')return (ctx.mode==='install'||ctx.mode==='restore')&&phase==='active';
    if(operation==='restore-progress')return ctx.mode==='restore'&&phase==='active';
    if(operation==='terminal')return (ctx.mode==='capture'||ctx.mode==='restore')&&phase==='active';
    if(operation==='strike-offer')return ctx.mode==='turn'&&phase==='idle';
    if(operation==='strike-act'||operation==='ground-take'||operation==='write-cut')
      return ctx.mode==='turn'&&ctx.actionRef!==null; // idle observation/reversal only; mutation checks active at the World entry
    if(operation==='ground-read'||operation==='snapshot')return ctx.mode==='turn'||(ctx.mode==='capture'||ctx.mode==='restore')&&phase==='active';
    return false;
  }
  isActualOriginalBoboWorldPermit(world:object,raw:SqlConnection,permit:object,op:BoboWorldOperation,
      phase:'active'|'idle'):boolean{
    const ctx=readBoboNativeContext(permit,phase);
    if(!ctx||ctx.room!==this||ctx.world!==world||ctx.raw!==raw||ctx.ownerId!==this.ownerId||
      ctx.world!==this.worldSaveHost||ctx.db!==this.db||
      RoomRuntime.prototype.isActualOriginalBoboWorldPermit!==this.isActualOriginalBoboWorldPermit)return false;
    if(op==='install')return (ctx.mode==='install'||ctx.mode==='restore')&&phase==='active';
    if(op==='state')return ctx.mode==='turn'&&phase==='idle';
    if(op==='cut')return ctx.mode==='turn'||ctx.mode==='capture'&&phase==='active';
    if(op==='loot')return ctx.mode==='turn'&&(phase==='idle'||ctx.actionRef!==null);
    return (op==='summon'||op==='leave'||op==='strike')&&ctx.mode==='turn'&&ctx.actionRef!==null;
  }
  prepareOriginalBoboAttack(ctx:GrowthNativeContext){
    if(RoomRuntime.prototype.prepareOriginalBoboAttack!==this.prepareOriginalBoboAttack||
      this.ac.attackPreview!==AntiCheatRoom.prototype.attackPreview||
      this.ac.commitAttackOf!==AntiCheatRoom.prototype.commitAttackOf)return null;
    const actor=ctx.ownerId,member=this.members.get(actor),tick=this.state.meta.tick,ac=this.ac;
    let committed=false;
    const current=(p:'active'|'idle')=>!committed&&member!==undefined&&this.members.get(actor)===member&&
      this.ac===ac&&this.state.meta.tick===tick&&this.isActualOriginalBoboWorldPermit(ctx.world,ctx.raw,ctx,'strike',p);
    if(!current('active'))return null;
    const preview=ac.attackPreview(actor,tick,0);
    if(preview.violation)this.pendingViolations.push(preview.violation);
    if(!preview.allowed||!current('active'))return null;
    return Object.freeze({current,publish:()=>{
      if(!current('idle')||!ac.commitAttackOf(actor,tick))return false;
      committed=true;return true;
    }});
  }
  hasActualOriginalOwn711RoomConstruction(world:object,db:SqliteDb):boolean{
    return this.#originalOwn711Constructed===true&&isNativeWorld(world)&&hasExactNativeWorldPrototype(world)&&this.worldSaveHost===world&&this.db===db&&this.isOriginalOwn711Room();
  }
  isActualOriginalOwn711PlayerRestore(world:object,raw:SqlConnection,token:object,actor:string,
      kind:'profile'|'progression',profile?:object):boolean{
    const p=own711PlayerRestoreCalls.get(this);
    return !!p&&p.world===world&&p.raw===raw&&p.token===token&&p.actor===actor&&
      (kind==='profile'?p.profile===profile:kind==='progression'&&profile===undefined)&&p.current();
  }
  isActualOriginalOwn711WorldBasicInvocation(world:object,actor:string,mobId:string):boolean{
    const mount=originalOrdinaryPlayWriterRoom(this);
    return !!mount&&mount.world===world&&isActualOriginalOwn711RoomBasicInvocation(this,actor,mobId,0,false);
  }
  isActualOriginalOwn711RoomAssetInput(world:object,raw:SqlConnection,input:object,phase:'idle'|'active',token?:object):boolean{
    const exact=own711AssetInputs.get(input),args=input as {playerLedgers?:object;snapshotRows?:unknown};
    const v=exact??(Object.keys(input).length===1&&args.playerLedgers&&args.snapshotRows===undefined?
      own711AssetLedgerMaps.get(args.playerLedgers):undefined);
    return !!v&&v.room===this&&v.world===world&&v.raw===raw&&v.token===token&&v.current(phase);
  }
  isActualOriginalOwn711TerminalPlayerSnapshot(token:object,raw:SqlConnection,row:PlayerSnapshotRow):boolean{
    const v=own711TerminalSnapshotRows.get(row);
    return !!v&&v.room===this&&v.raw===raw&&v.token===token&&v.current();
  }
  /** The actual own gear projection is rebuilt only after the private
   * native canonical bag/slot and actual accepted pending seat are proven.
   * No legacy profile write, inferred empty slot or new frame. */
  projectOriginalOwn711AcceptedPlayer(actor:string):boolean{
    try{
      const p=originalOrdinaryPlayWriterRoom(this),seat=pinOriginalOrdinaryActorSeat(this,actor);
      if(!p||!seat||seat.writer!==p.writer||!this.pinOriginalOwn711HotBag(actor)||!seat.current('idle'))return false;
      this.projectAllPlayers();
      const slot=readOriginalOwn711SlotImage(p.raw,actor);
      const gear=this.readOriginalOwn711BoboGear(p.raw,actor,false);
      return gear!==null&&!!slot&&this.playerState(actor)?.weaponId===(gear?.weapon||slot.itemId)&&seat.current('idle');
    }catch{return false;}
  }
  /** Actual committed own gear projection while the exact accepted ACT is
   * still held by its native carrier. Only a wire/player projection, never
   * a legacy wearing/profile or inventory write. */
  projectOriginalOwn711CommittedMainhand(actor:string,input:ActionPayload&OriginalOwn711MainhandAct):boolean{
    try{
      const p=originalOrdinaryPlayWriterRoom(this),accepted=pinOriginalOrdinaryActorAction(this,input,actor,ORIGINAL_OWN_711_MAINHAND_ACTION);
      if(!p||!accepted||accepted.writer!==p.writer||!accepted.current('idle'))return false;
      const before=readOriginalOwn711MainhandView(this,actor,false),player=this.playerState(actor);
      if(before.kind!=='known'||!player||!accepted.current('idle'))return false;
      this.projectAllPlayers();
      const after=readOriginalOwn711MainhandView(this,actor,false);
      return after.kind==='known'&&after.frame===before.frame&&after.tick===before.tick&&after.revision===before.revision&&
        after.mainhand===before.mainhand&&after.count===before.count&&this.playerState(actor)===player&&
        player.weaponId===after.mainhand&&accepted.current('idle');
    }catch{return false;}
  }
  /** A positive unchanged live owner/native package can start a future
   * physical drain; not a native terminal proof or write. Unknown/unaligned
   * original HP/foot/bag/slot stays live until an ordinary valid cut exists. */
  canBeginOriginalOwn711TerminalPlayer():boolean{
    try{
      const actor=this.ownerId,p=originalOrdinaryPlayWriterRoom(this),member=this.members.get(actor),
        generation=this.memberGens.get(actor),body=p?.world.physics.bodies.get(actor),v=p?.world.vitalsOf(actor),
        bag=readOriginalOwn711CanonicalBag(this,actor,'idle'),slot=p&&readOriginalOwn711SlotImage(p.raw,actor),
        counts=this.itemCounts.get(actor),player=this.playerState(actor),profiles=p?.world.exportPlayerSnapshots(),profile=profiles?.[0],
        gear=p&&this.readOriginalOwn711BoboGear(p.raw,actor,false),
        growth=!!p&&(!!gear||!!readOriginalFirstHuntGrowthIdentity(p.raw,actor,'live',false));
      if(!p||gear===null||!member||member.role!==RoomRole.OWNER||!generation||this.ordinaryStarterReads.get(member)?.generation!==generation||
        this.ordinaryStarterReads.get(member)?.uncertain||!body||body.id!==actor||!v||v.downed||
        (growth?(!Number.isFinite(v.hp)||v.hp<1):(!Number.isSafeInteger(v.hp)||v.hp<=0))||
        !Number.isSafeInteger(v.maxHp)||v.hp>v.maxHp||
        body.state!=='NORMAL'||body.carriedBy!==null||body.carrying!==null||body.radius!==RADIUS_PLAYER||body.z!==0||body.vz!==0||
        ![body.x,body.y].every(Number.isFinite)||!p.world.fluid.inBounds(Math.floor(body.x),Math.floor(body.y))||
        p.world.fluid.amountAt(Math.floor(body.x),Math.floor(body.y))!==0||p.world.physics.groundZAt(body.x,body.y)!==0||
        p.world.physics.isBlockedAt(body.x,body.y,RADIUS_PLAYER)||!bag||!slot||bag.count!==slot.count||!counts||
        this.inventoryTotals.get(actor)!==bag.total||[...counts].filter(([,n])=>n>0).length!==bag.counts.size||
        [...bag.counts].some(([id,n])=>counts.get(id)!==n)||!player||player.weaponId!==(gear?.weapon||slot.itemId)||
        profiles?.length!==1||!profile||profile.userId!==actor||profile.hp!==v.hp||
        !Number.isSafeInteger(profile.exp)||profile.exp<0||!Number.isSafeInteger(profile.level)||profile.level<1||profile.level>MAX_LEVEL||
        JSON.stringify(profile.talent??[])!==JSON.stringify(Object.keys(setLevel(createProgress(actor),profile.level).talentFlags).sort())||
        JSON.stringify(profile.equipment)!==JSON.stringify(gear?.armor?[gear.armor]:[])||
        v.maxHp!==(gear?boboEconMaxHp(profile.level,gear):statsAtLevel(profile.level).maxHp)||this.questUnread.has(actor)||
        this.mainlineCompletedFor(actor)!==0||storyWitnessOf(this.id,actor,this.state).length!==0||
        Object.keys(npcTalkQuestCodesOf(this.id,actor,this.state)).length!==0)return false;
      return this.readOriginalOwn711LifecycleStage(p,actor,bag,'idle')!==null&&
        this.members.size===1&&this.state.players.length===1&&p.world.playerCount===1&&
        this.members.get(actor)===member&&this.memberGens.get(actor)===generation&&p.world.physics.bodies.get(actor)===body&&
        this.itemCounts.get(actor)===counts&&isOriginalOwn711SelectedWriter(p.writer,p.raw,'idle');
    }catch{return false;}
  }
  /** Exact persisted old owner player/equipment/reconnect image. No default
   * value, missing equipment row, lossy decode or legacy weapon authority. */
  private readOriginalOwn711PlayerNative(raw:SqlConnection,actor:string){
    try{
      const p=originalOrdinaryPlayWriterRoom(this);
      if(!p||p.raw!==raw||p.writer.ownerId!==actor||this.ownerId!==actor)return null;
      const users=raw.all('SELECT * FROM main.users LIMIT 2',[]),players=raw.all('SELECT * FROM main.room_players LIMIT 2',[]),
        rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 2',[]),
        gear=raw.all('SELECT * FROM main.player_equipment_state LIMIT 2',[]);
      const u=users[0],r=players[0],room=rooms[0],e=gear[0],slot=readOriginalOwn711SlotImage(raw,actor),
        active=readOriginalNodeSqliteNativeTransactionActive(raw);
      if(typeof active!=='boolean')return null;
      const terminal=isOriginalOwn711TerminalRaw(raw,actor,active),bobo=readOriginalMeadowBoboGrowthIdentity(raw,actor,terminal?'terminal':'live',active),
        actualGear=bobo?readBoboEconGear(raw,actor,bobo.installation):undefined,
        equipment=Object.freeze(actualGear?.armor?[actualGear.armor]:[]);
      if(actualGear===null||users.length!==1||players.length!==1||rooms.length!==1||gear.length!==1||!u||!r||!room||!e||!slot||
         u.id!==actor||r.room_id!=='play'||r.user_id!==actor||r.role!==RoomRole.OWNER||
         room.id!=='play'||room.owner_id!==actor||room.status!==RoomStatus.OPEN||
         e.user_id!==actor||e.equipment_json!==JSON.stringify({$v:1,data:{equipment}})||
         !Number.isSafeInteger(e.saved_at)||Number(e.saved_at)<0||
         !Number.isSafeInteger(r.joined_at)||Number(r.joined_at)<0||
         !Number.isSafeInteger(r.last_seen_at)||Number(r.last_seen_at)<Number(r.joined_at)||
         !Number.isSafeInteger(room.world_tick)||Number(room.world_tick)<0||Number(room.world_tick)>0xffffffff||
         ![u.pos_x,u.pos_y,u.pos_z].every(v=>typeof v==='number'&&Number.isFinite(v))||u.pos_z!==0||
         !Number.isSafeInteger(u.level)||Number(u.level)<1||Number(u.level)>MAX_LEVEL||
         !Number.isSafeInteger(u.exp)||Number(u.exp)<0||!Number.isSafeInteger(u.hp)||Number(u.hp)<=0||
         !Number.isSafeInteger(u.dir)||Number(u.dir)<0||Number(u.dir)>3||
         u.talent_json!==JSON.stringify(Object.keys(setLevel(createProgress(actor),Number(u.level)).talentFlags).sort())||
         u.max_hp!==(actualGear?boboEconMaxHp(Number(u.level),actualGear):statsAtLevel(Number(u.level)).maxHp)||Number(u.hp)>Number(u.max_hp)||
         u.weapon_id!==null||u.ai_weapon_recipe_hash!==null||u.carrying_entity_id!==null||u.state_flag!==0||u.home_room_id!==null||
         (u.held_item_id!==null&&u.held_item_id!==0)||
         !(r.snapshot_blob instanceof Uint8Array))return null;
      const ledger=observePlayerLedger(p.db,actor);
      if((ledger.kind!=='canonical-empty'&&ledger.kind!=='canonical-positive')||!ledger.ledger||
         ledger.ledger.counts.size>PLAYER_LEDGER_ITEM_MAX||ledger.ledger.counts.get(711)!==slot.count&&
         (ledger.ledger.counts.has(711)||slot.count!==0))return null;
      if(this.readOriginalOwn711LifecycleStage(p,actor,ledger.ledger,
         active?'active':'idle',true)===null)return null;
      const growth=readOriginalFirstHuntGrowthIdentity(raw,actor,'terminal',active)??
        readOriginalFirstHuntGrowthIdentity(raw,actor,'live',active);
      const precise=bobo?readBoboEconTerminalHp(raw,actor,bobo.installation,p.world.frame):
        growth?readGrowthEconTerminalHp(raw,actor,growth.installation,p.world.frame):null;
      if((growth||bobo)&&(!precise||!Number.isFinite(precise.hp)||precise.hp<1||precise.maxHp!==u.max_hp||
         precise.hp>precise.maxHp||Math.trunc(precise.hp)!==u.hp))return null;
      const hp=precise?.hp??Number(u.hp),weapon=actualGear?.weapon||slot.itemId;
      const packet=decodePacket(r.snapshot_blob),own=packet.upserts.filter(v=>v.kind===EntityKind.PLAYER);
      if(packet.op!==PacketOp.FULL||packet.bytesConsumed!==r.snapshot_blob.byteLength||packet.tick!==room.world_tick||
         own.length!==1||own[0]?.id!==actor||own[0].fields.x!==dequantizePos(quantizePos(Number(u.pos_x)))||
         own[0].fields.y!==dequantizePos(quantizePos(Number(u.pos_y)))||own[0].fields.z!==0||
         own[0].fields.hp!==((growth||bobo)?Math.round(hp):u.hp)||own[0].fields.maxHp!==u.max_hp||own[0].fields.level!==u.level||own[0].fields.weaponId!==weapon||
         own[0].fields.heldItemId!==0||
         own[0].fields.dir!==u.dir)return null;
      const digest=createHash('sha256').update(JSON.stringify([u,room,e,{...r,snapshot_blob:Buffer.from(r.snapshot_blob).toString('hex')},...((growth||bobo)?[precise!.word]:[])])).digest('hex');
      return Object.freeze({digest,tick:Number(room.world_tick),joined:Number(r.joined_at),seen:Number(r.last_seen_at),
        x:Number(u.pos_x),y:Number(u.pos_y),level:Number(u.level),exp:Number(u.exp),hp,maxHp:Number(u.max_hp),
        dir:Number(u.dir),weapon,equipment,talent:Object.freeze(Object.keys(setLevel(createProgress(actor),Number(u.level)).talentFlags).sort()),
        counts:new Map(ledger.ledger.counts),total:ledger.ledger.total});
    }catch{return null;}
  }
  private own711PlayerSection(raw:SqlConnection,actor:string){
    const r=this.readOriginalOwn711PlayerNative(raw,actor),p=originalOrdinaryPlayWriterRoom(this);
    return r&&p&&p.raw===raw?JSON.stringify(['own-711-native-player@1',actor,p.world.frame,r.tick,r.digest]):null;
  }
  private own711StillPlayer(raw:SqlConnection,actor:string,section:string){
    try{
      const p=originalOrdinaryPlayWriterRoom(this),r=this.readOriginalOwn711PlayerNative(raw,actor),
        member=this.members.get(actor),generation=this.memberGens.get(actor),player=this.playerState(actor);
      if(!p||p.raw!==raw||!r||this.own711PlayerSection(raw,actor)!==section||this.status!==RoomStatus.OPEN||
         this.state.meta.tick!==r.tick||this.members.size!==1||this.memberGens.size!==1||
         this.state.players.length!==1||p.world.playerCount!==1||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||
         !member||member.role!==RoomRole.OWNER||member.connected||member.token!==null||!generation||!player||
         this.ordinaryStarterReads.get(member)?.generation!==generation||this.ordinaryStarterReads.get(member)?.uncertain)return false;
      const physics=p.world.physics,body=physics.bodies.get(actor),v=p.world.vitalsOf(actor),m=this.itemCounts.get(actor),
        pr=p.world.exportPlayerSnapshots();
      if(!body||body.id!==actor||!v||v.downed||body.state!=='NORMAL'||body.carriedBy!==null||body.carrying!==null||
         body.x!==r.x||body.y!==r.y||body.z!==0||body.vz!==0||body.radius!==RADIUS_PLAYER||player.dir!==r.dir||player.weaponId!==r.weapon||
         player.x!==r.x||player.y!==r.y||player.z!==0||player.level!==r.level||player.hp!==r.hp||player.maxHp!==r.maxHp||player.heldItemId!==0||
         !p.world.fluid.inBounds(Math.floor(body.x),Math.floor(body.y))||p.world.fluid.amountAt(Math.floor(body.x),Math.floor(body.y))!==0||
         physics.groundZAt(body.x,body.y)!==0||physics.isBlockedAt(body.x,body.y,body.radius)||
         v.hp!==r.hp||v.maxHp!==r.maxHp||pr.length!==1||pr[0]?.userId!==actor||pr[0].level!==r.level||pr[0].exp!==r.exp||
         pr[0].hp!==r.hp||pr[0].x!==r.x||pr[0].y!==r.y||pr[0].z!==0||
         JSON.stringify(pr[0].equipment)!==JSON.stringify(r.equipment)||JSON.stringify(pr[0].talent??[])!==JSON.stringify(r.talent)||
         !m||this.inventoryTotals.get(actor)!==r.total||
         [...m].filter(([,n])=>n>0).length!==r.counts.size||
         [...r.counts].some(([id,n])=>m.get(id)!==n))return false;
      return this.own711PlayerSection(raw,actor)===section&&originalOrdinaryPlayWriterRoom(this)===p&&
        this.members.get(actor)===member&&this.memberGens.get(actor)===generation&&p.world.physics===physics&&
        physics.bodies.get(actor)===body;
    }catch{return false;}
  }
  /** Preserve the old actual max HP prior to the original save's clamp.
   * Only the real selected offline body/old derived level in this native
   * terminal root may update the pre-existing one owner max_hp column. */
  stageOriginalOwn711TerminalMaxHpInOwnerRoot(token:object):boolean{
    try{
      const p=originalOrdinaryPlayWriterRoom(this),actor=this.ownerId;
      if(!p||!ownsOriginalOwn711FileRoot(token,p.raw,'capture'))return false;
      const hot=this.pinOriginalOwn711TerminalHotBag(actor,token),v=p.world.vitalsOf(actor),
        profile=p.world.exportPlayerSnapshots()[0],before=p.raw.get('SELECT * FROM main.users WHERE id=?',[actor]),
        gear=this.readOriginalOwn711BoboGear(p.raw,actor,true),
        growth=!!gear||!!readOriginalFirstHuntGrowthIdentity(p.raw,actor,'live',true);
      if(gear===null||!hot||!v||v.downed||!profile||profile.userId!==actor||profile.hp!==v.hp||
         (growth?(!Number.isFinite(v.hp)||v.hp<1):(!Number.isSafeInteger(v.hp)||v.hp<=0))||
         !Number.isSafeInteger(v.maxHp)||v.hp>v.maxHp||v.maxHp!==(gear?boboEconMaxHp(profile.level,gear):statsAtLevel(profile.level).maxHp)||!before||before.id!==actor||
         !Number.isSafeInteger(before.max_hp)||Number(before.max_hp)<=0||!hot.current('active'))return false;
      if(before.max_hp!==v.maxHp&&p.raw.run('UPDATE main.users SET max_hp=? WHERE id=? AND max_hp=?',
          [v.maxHp,actor,before.max_hp as number]).changes!==1)return false;
      const after=p.raw.get('SELECT * FROM main.users WHERE id=?',[actor]),later=p.world.vitalsOf(actor);
      return !!after&&after.max_hp===v.maxHp&&Object.keys(after).length===Object.keys(before).length&&
        Object.keys(before).every(k=>k==='max_hp'||before[k]===after[k])&&later?.hp===v.hp&&later.maxHp===v.maxHp&&
        hot.current('active')&&ownsOriginalOwn711FileRoot(token,p.raw,'capture');
    }catch{return false;}
  }
  /** One actual native terminal section after the original full world asset
   * root has saved the same current body and canonical bag. No release yet. */
  captureOriginalOwn711TerminalPlayerInOwnerRoot(token:object,nowMs:number):string|null{
    try{
      const p=originalOrdinaryPlayWriterRoom(this),actor=this.ownerId,member=this.members.get(actor);
      if(!p||!member||member.connected||!Number.isSafeInteger(nowMs)||nowMs<0||
          !ownsOriginalOwn711FileRoot(token,p.raw,'capture')||!this.pinOriginalOwn711TerminalHotBag(actor,token)||
          !Number.isSafeInteger(this.state.meta.tick)||this.state.meta.tick<0||this.state.meta.tick>0xffffffff)return null;
      const body=p.world.physics.bodies.get(actor),v=p.world.vitalsOf(actor),gear=this.readOriginalOwn711BoboGear(p.raw,actor,true),
        growth=!!gear||!!readOriginalFirstHuntGrowthIdentity(p.raw,actor,'live',true);
      if(gear===null||!body||body.id!==actor||!v||v.downed||(growth?(!Number.isFinite(v.hp)||v.hp<1):(!Number.isSafeInteger(v.hp)||v.hp<=0))||body.state!=='NORMAL'||body.carriedBy!==null||body.carrying!==null||
          body.z!==0||body.vz!==0||body.radius!==RADIUS_PLAYER||![body.x,body.y].every(Number.isFinite)||
          !p.world.fluid.inBounds(Math.floor(body.x),Math.floor(body.y))||p.world.fluid.amountAt(Math.floor(body.x),Math.floor(body.y))!==0||
          p.world.physics.groundZAt(body.x,body.y)!==0||p.world.physics.isBlockedAt(body.x,body.y,body.radius))return null;
      const slot=readOriginalOwn711SlotImage(p.raw,actor),player=this.playerState(actor),hot=this.pinOriginalOwn711TerminalHotBag(actor,token);
      if(!slot||!player||!hot||slot.count!==(hot.counts.get(711)??0)||
          readOriginalOwn711TerminalSlotSection(p.db,p.raw,actor,token,'capture',p.writer)===null)return null;
      this.projectAllPlayers();
      player.weaponId=gear?.weapon||slot.itemId; // selected actual native equipment, not legacy wearing
      const snapshot=this.snapshotFor(actor);
      if(snapshot.byteLength===0||!ownsOriginalOwn711FileRoot(token,p.raw,'capture')||
          p.raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=?',[this.state.meta.tick,'play',actor]).changes!==1||
          saveReconnectSnapshot(p.db,'play',actor,snapshot,nowMs)!==1)return null;
      const section=this.own711PlayerSection(p.raw,actor);
      if(!section||!this.own711StillPlayer(p.raw,actor,section)||!ownsOriginalOwn711FileRoot(token,p.raw,'capture'))return null;
      const current=(phase:'active'|'terminal')=>(phase==='active'?ownsOriginalOwn711FileRoot(token,p.raw,'capture'):
        isOriginalOwn711TerminalRaw(p.raw,actor,false))&&this.own711StillPlayer(p.raw,actor,section);
      own711PlayerCuts.set(this,Object.freeze({raw:p.raw,token,section,operation:'capture',current}));
      return current('active')?section:null;
    }catch{return null;}
  }
  /** Native cold offline member materialization, before any accepted socket.
   * This path never calls join/grant, updates a row or restores a legacy
   * profile weapon. Its proof can only come from this exact sealed file cut. */
  restoreOriginalOwn711TerminalPlayerInOwnerRoot(token:object,section:string):boolean{
    try{
      const p=originalOrdinaryPlayWriterRoom(this),actor=this.ownerId;
      if(!p||!ownsOriginalOwn711FilePlayerSection(token,p.raw,this,section)||!isOriginalOwn711TerminalRaw(p.raw,actor,true)||
          this.members.size||this.memberGens.size||this.state.players.length||p.world.playerCount||
          this.itemCounts.size||this.inventoryTotals.size||this.visitLedgers.size||this.pendingWorldRemovals.size||
          p.world.physics.bodies.has(actor)||this.own711PlayerSection(p.raw,actor)!==section)return false;
      const r=this.readOriginalOwn711PlayerNative(p.raw,actor);
      if(!r||!p.world.fluid.inBounds(Math.floor(r.x),Math.floor(r.y))||p.world.fluid.amountAt(Math.floor(r.x),Math.floor(r.y))!==0||
          p.world.physics.groundZAt(r.x,r.y)!==0||p.world.physics.isBlockedAt(r.x,r.y,RADIUS_PLAYER))return false;
      const m:MemberSession={userId:actor,role:RoomRole.OWNER,token:null,connected:false,disconnectedAtMs:r.seen,
        afkSinceMs:null,joinedAtMs:r.joined,lastSeenMs:r.seen,restoredFrom:{x:r.x,y:r.y}};
      const generation=this.memberGenSeq+1;this.memberGenSeq=generation;
      this.state.meta.tick=r.tick;
      p.world.addPlayer(actor,r.x,r.y);
      const body=p.world.physics.bodies.get(actor),profile=Object.freeze({level:r.level,hp:r.hp,x:r.x,y:r.y,z:0});
      if(!body||body.id!==actor||body.x!==r.x||body.y!==r.y||body.z!==0)return false;
      const currentRestore=()=>ownsOriginalOwn711FilePlayerSection(token,p.raw,this,section)&&
        this.own711PlayerSection(p.raw,actor)===section&&isOriginalOwn711TerminalRaw(p.raw,actor,true)&&
        this.members.size===0&&this.state.players.length===0&&p.world.playerCount===1&&
        p.world.physics.bodies.get(actor)===body&&body.x===r.x&&body.y===r.y&&body.z===0;
      if(!currentRestore()||own711PlayerRestoreCalls.has(this))return false;
      own711PlayerRestoreCalls.set(this,Object.freeze({world:p.world,raw:p.raw,token,actor,profile,current:currentRestore}));
      try{
        p.world.restoreFromProfile(actor,profile,token);
        const progress=p.world.restoreProgressionFromDb(p.db,actor,token);
        if(!progress.applied||progress.level!==r.level||progress.exp!==r.exp||progress.talent!==r.talent.length||!currentRestore())return false;
      }finally{own711PlayerRestoreCalls.delete(this);}
      this.members.set(actor,m);this.memberGens.set(actor,generation);
      this.ordinaryStarterReads.set(m,{generation,knownDepartureBagBasis:true,uncertain:false});
      this.itemCounts.set(actor,new Map(r.counts));this.inventoryTotals.set(actor,r.total);
      const player=createPlayerState(actor,{name:actor,x:r.x,y:r.y,z:0});player.dir=r.dir;
      this.state.players.push(player);
      this.ac.join(actor,r.tick,r.x,r.y,0);this.lastMoveAuthority.set(actor,{x:r.x,y:r.y});
      this.projectAllPlayers();
      player.weaponId=r.weapon; // already exact sealed native same-file slot and old FULL
      if(!this.own711StillPlayer(p.raw,actor,section)||!ownsOriginalOwn711FilePlayerSection(token,p.raw,this,section))return false;
      const current=(phase:'active'|'terminal')=>phase==='active'&&ownsOriginalOwn711FilePlayerSection(token,p.raw,this,section)&&
        this.own711StillPlayer(p.raw,actor,section);
      own711PlayerCuts.set(this,Object.freeze({raw:p.raw,token,section,operation:'resume',current}));
      return current('active');
    }catch{return false;}
  }

  isSeated(userId: string): boolean {
    return this.members.get(userId)?.connected === true;
  }

  /** 幂等唤醒:SLEEPING → OPEN。 */
  wake(): boolean {
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if(this.isOriginalOwn711Room())return false;
    if (this.status !== RoomStatus.SLEEPING) return false;
    this.status = RoomStatus.OPEN;
    this.wakeCount += 1;
    this.touch(this.clock.nowMs());
    if (this.db) setRoomStatus(this.db, this.id, RoomStatus.OPEN, this.clock.nowMs());
    return true;
  }

  /** 进入休眠:状态落盘、成员保留、世界帧号冻结。 */
  sleep(): boolean {
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if(this.isOriginalOwn711Room())return false;
    if (this.status !== RoomStatus.OPEN) return false;
    this.status = RoomStatus.SLEEPING;
    this.sleepCount += 1;
    if (this.db) setRoomStatus(this.db, this.id, RoomStatus.SLEEPING, this.clock.nowMs());
    return true;
  }

  private disposeWorldSaveIssue: DisposeWorldSaveIssue | null = null;
  /** 只记本次 close() 的世界存档尝试；未确认并不代表已回滚。 */
  get lastDisposeWorldSaveIssue(): DisposeWorldSaveIssue | null {
    return this.disposeWorldSaveIssue;
  }

  close(): boolean {
    if(this.isOriginalOwnSaltBeaconRoom())return false;
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if (this.status === RoomStatus.CLOSED) return false;
    if(this.isOriginalOwn711Room()||originalOrdinaryPlayWriterRoom(this)){
      // The optional authenticated transport is not installed by this
      // source. The legacy Close and direct scheduler cannot attest its drain.
      this.disposeWorldSaveIssue='in-flight';
      return false;
    }
    /* ★ owner 裁定「销毁即存」(2026-11-20):`room.colyseus.ts` 的 `onDispose`
       与命令式 `CLOSE_ROOM` 都落到本方法 —— 这是「房间实例即将消失」的
       **唯一**存档时机。放在改状态**之前**:存档会写 `last_active_at`,
       它描述的是「最后一帧世界还活着」,不该被「已关闭」抢先盖掉。
       幂等:第 2 次 `close()` 在上一行就早退了,不会重复存。
       ★ WS-FND-319(G35):终存除了世界账外,还要先尝试人物与在线成员的重连快照。
       世界终存复用 saveWorldNow 的写入主体；只记这次的失败或因在途而未执行,不阻止关房。 */
    this.savePlayerSnapshotsNow('dispose');
    this.refreshReconnectSnapshots('dispose');
    const worldSave = this.attemptWorldSave('dispose');
    this.disposeWorldSaveIssue = worldSave === 'failed' || worldSave === 'in-flight' ? worldSave : null;
    this.finishLocalClose();
    if (this.db) setRoomStatus(this.db, this.id, RoomStatus.CLOSED, this.clock.nowMs());
    return true;
  }

  /** Pure pre-dispose proof for the separately selected original formal pair.
   * The admin and old lowlands close paths do not call this. Native fauna is
   * not a player. An invisible queued removal is not sufficient absence. */
  confirmsOriginalFormalVacantRoom(db:DbLike,world:NativeWorld,owner:string,status:RoomStatus):boolean {
    return isNativeWorld(world)&&/^r2:(?:dawn|creek):[A-Za-z0-9._-]{1,88}$/.test(this.id)&&this.status===status&&this.ownerId===owner&&
      this.db===db&&this.worldSaveHost===world&&this.id===world.roomId&&this.state.roomId===this.id&&
      this.members.size===0&&this.visitLedgers.size===0&&this.memberGens.size===0&&
      this.pendingWorldRemovals.size===0&&!this.autosaveInFlight&&this.state.players.length===0&&
      world.playerCount===0&&world.exportPlayerSnapshots().length===0&&!world.physics.bodies.has(owner)&&
      !world.vitalsOf(owner);
  }

  /** Lowlands only. All players have separately checkpointed and departed,
   * and the scheduler has stopped stepping the two rooms. Retrying the room
   * status must not rerun a successful final save. */
  closeSavedEmptyVisit(db: DbLike): boolean {
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if(originalOrdinaryPlayWriterRoom(this))return false;
    if (db !== this.db || this.members.size || this.visitLedgers.size || this.pendingWorldRemovals.size ||
        this.autosaveInFlight || this.lastSaveReason !== 'dispose' || this.lastSaveError !== null ||
        this.lastSaveReport?.tick !== this.state.meta.tick) return false;
    if (getRoom(db, this.id)?.status !== RoomStatus.CLOSED &&
        setRoomStatus(db, this.id, RoomStatus.CLOSED, this.clock.nowMs()) !== 1) return false;
    if (getRoom(db, this.id)?.status !== RoomStatus.CLOSED) return false;
    if (this.status !== RoomStatus.CLOSED) this.finishLocalClose();
    return true;
  }

  private finishLocalClose(): void {
    this.status = RoomStatus.CLOSED;
    /* ★ WS-FND-123:退订世界总线 —— 房间关闭后世界可能还活着(装配层可能复用
       host),留着订阅会让播报继续堆进一个已关闭房间的 outbox(纯泄漏)。 */
    if (this.worldBusOff !== null) {
      this.worldBusOff();
      this.worldBusOff = null;
    }
    this.worldBusAttached = false;
    /* ★ WS-FND-174:房间实例消失 ⇒ 连同它那条**世界钟读数**一起摘掉。
       不摘就是一处按 roomId 增长的泄漏(`sleep.ts` 的 `WORLD_SEC` 只有
       本方法能回收);摘下之后该房的睡眠查询退回模块时钟 —— 房间都没了,
       也不会再有查询。 */
    forgetSleepWorldClock(this.id);
  }

  /**
   * ★ P1-2(2026-11-19):把一名成员的**四处痕迹**一次性摘干净。
   *
   * ## 缺陷形态(修前)
   * 「成员被移除」在房间里是**三条**路径,要做的动作**完全相同**:
   * ```
   * leave()                     主动退房 / 被踢 / 房主关房      —— 4 步齐全
   * join() 宽限超期重进(同名重进) 同一个人换了身份回来            —— 4 步齐全
   * reapExpiredDisconnects()    宽限期到了、房间自己回收         —— ★ 只有 3 步
   * ```
   * 第三条只删了 `members` / `state.players` / `ac` 三处,**没调
   * `host.removePlayer`** ⇒ 超期者的刚体与 `playerIds` 留在模拟层里;
   * 而它随后重新入场会再 `addPlayer` 一次 ⇒ 世界里同一个 id **两份刚体**
   * (位置被悄悄拉回出生点、上一轮的进度/生命值被继承 —— 与 `removePlayer`
   * 注释里记的是同一族症状)。
   * ⚠️ 三条路径分头写时**漏一步不会有任何报错**:前三步照样成功,
   *   「`state.players` 少了一个」的断言照样绿 ⇒ 这类缺陷只能靠
   *   「收敛成一处」消灭,靠"下次仔细点"消灭不掉。
   *
   * ## 谁在用(2/3 条路径,第 3 条是**刻意的例外**)
   * ```
   * leave()                    → 调本方法
   * reapExpiredDisconnects()   → 调本方法   ← ★ 修前就是这条漏了世界侧
   * join() 的宽限超期分支       → **不调**(自己在分支内写那四步)
   * ```
   * 例外的理由**不是设计取舍,而是一条外部约束**(逐字记在这里,免得下一个人
   * 以为它是漏改):`tests/WS-07.test.ts` 的 M8 用**代码态窗口**钉住
   * 「超期分支必须调 `removePlayer`」—— 它从 `away > RECONNECT_GRACE_MS`
   * 起取 800 字符,要求窗口里出现 `removePlayer`。代码态窗口**无法表达
   * 「间接调用」**,把那一支折进本方法会当场让 M8 变红(实测)。
   * ⇒ 三条路径的**行为一致**由行为级判据兜住:`tests/WS-FND-106-...` 的
   *   FND106-6(数 host 上真实发生的调用)+ FND106-8(数调用点数量)。
   */
  private purgeSeat(userId: string): void {
    this.swordPending.delete(userId);
    /* ★ WS-FND-131(P2):修前世界侧(`host.removePlayer`)排在**最后**且没有
       try — 它一抛就整条 `leave()` 被吞,而 `members` 已删 ⇒ **没有重试点**
       (席位没了、刚体/AOI/vitals 还在,同名重进会在世界里叠出第二份刚体)。
       现在:房间侧痕迹与**可重试**的世界侧移除各走各的,任一侧失败都留证据。
       ★ P1(2026-11-21):世代在**清席位之前**取 —— 条目要记住「这是哪一代的待删」,
       同一个 id 以新一代回来之后,那一条就不许再执行(见 `retryPendingWorldRemovals`)。 */
    const epoch = this.memberGens.get(userId) ?? -1;
    const member = this.members.get(userId);
    if (member !== undefined) this.rememberDepartedOrdinaryPersonalLedger(userId, member, true);
    this.clearSeatTraces(userId);
    this.removeFromWorld(userId, epoch);
  }

  /**
   * ★ WS-FND-131:席位在**房间侧**的痕迹(`members` / `state.players` / 反作弊)。
   *
   * 反作弊那一步单独 try:它失败**不该**阻断席位与实体的回收(否则又回到
   * 「一步抛 ⇒ 整条路径没做完」的老形态),但要留下 `lastRemoveError`。
   */
  private clearSeatTraces(userId: string): void {
    this.swordSource?.writer.custody?.forget(userId);
    this.visitLedgers.delete(userId);
    this.members.delete(userId);
    /* ★ P1(2026-11-21):入场世代随席位一起清。留着它,下一次重进就会与「上一代的
       待删条目」**同代**,那条待删又会被执行 —— 正是这次要消灭的形态。 */
    this.memberGens.delete(userId);
    /* ★ P2(2026-11-21):按玩家的动作预算桶同属「这个 id 的必清痕迹」,
       否则每个进过房的 id 都在 `actionsThisTickByPlayer` 里留一把钥匙。 */
    this.actionsThisTickByPlayer.delete(userId);
    /* ★ 第十轮 P3:`lastTargetlessAttackTick` 每玩家一条,修前 leave/purgeSeat 只调
       `ac.leave()` ⇒ 这张旁表跨世代残留(同 id 重进时留着上一代的帧号)。
       它与 `ac.leave` 同属「这个 id 的必清痕迹」,故**并排清**,不散到别处。 */
    this.lastTargetlessAttackTick.delete(userId);
    /* ★ 第四修点:房间自己那份「上一包时的权威刚体」同属这个 id 的必清痕迹。 */
    this.lastMoveAuthority.delete(userId);
    /* ★ P2(2026-11-21):两张按玩家的背包表也要收 —— 只收**空账**,见下面的理由。 */
    this.prunePlayerLedger(userId);
    this.state.players = this.state.players.filter((p) => p.id !== userId);
    try {
      this.ac.leave(userId);
    } catch (e) {
      this.lastRemoveError = `反作弊回收失败(${userId}):${(e as Error).message.slice(0, 80)}`;
    }
  }

  /**
   * ★ P2(2026-11-21):把**空账**从按玩家的两张背包表(`itemCounts` /
   * `inventoryTotals`)里摘掉,并计数 `ledgerPrunes`。
   *
   * ## 为什么是「只清空账」,而不是「离场一律清」
   * 这两张表**不是缓存**:`authoritativeItemCount` / `authoritativeItemTotal` 直接
   * 读它们,而重进时 `startingInventoryGranted`(跨进程幂等账)**会**挡住重发
   * ⇒ 离场一律清 = 退房即吞掉玩家的持有,重进拿回一个空包,且**没有任何东西报错**。
   * 既有判据 `tests/WS-FND-155` 的 FND155-4(退房重进仍是 7 件)钉的正是这一条。
   * ⇒ 只摘「一件都没有」的那一条:它不承载任何玩家状态,只是 Map 里的一把钥匙
   *   (长期房间反复进出时会一直攒着 —— 那才是要治的形态)。
   *
   * ⚠️ 非空账**必须**留着(那是玩家的东西);这条边界写在这里,免得下一个人把它
   * 改回「一律清」。
   */
  private prunePlayerLedger(userId: string): void {
    const counts = this.itemCounts.get(userId);
    if (counts !== undefined) {
      for (const n of counts.values()) if (n > 0) return;
    }
    if ((this.inventoryTotals.get(userId) ?? 0) > 0) return;
    if (counts === undefined && !this.inventoryTotals.has(userId)) return;
    // Only an existing selected #513 hold can recognize the exact old
    // zero pair its detached read-back will still need. Other empty ledgers
    // keep their original cleanup; no new cold or ownership proof here.
    if(this.nativeTownStorageHeld(userId)&&
       this.nativeTownStorageHolds.get(userId)?.retainExactEmptyPairAtPrune()===true)return;
    this.itemCounts.delete(userId);
    this.inventoryTotals.delete(userId);
    this.ledgerPrunes += 1;
  }

  /**
   * ★ WS-FND-131(P2):世界侧移除的**唯一实现** —— 一次立即重试 + 待重试队列。
   *
   * ## 为什么要有它(修前形态)
   * ```
   * purgeSeat 最后才调 host.removePlayer,抛则:
   *   房间侧前 3 步已经做完(席位已删)⇒ 没有任何一处还会再调它
   *   世界侧刚体 / AOI / vitals / 玩法表**留着** ⇒ 同名重进 = 同一 id 两份刚体
   * ```
   * ⇒ 两件事都要:1**重试**(同一处最多 2 次);2失败**入队**
   *   (`pendingWorldRemovals`),由 `retryPendingWorldRemovals()` 在下一帧再试 ——
   *   这样「世界侧抛错」不再是终态,而是一个**可观测量 + 可重试点**。
   *
   * ## 可观测量
   * `lastRemoveApplied`:`true` = 这次移除世界侧**确实**成功(或本来就没世界源);
   * `false` = 两次都抛 ⇒ 已入队待重试。`lastRemoveError` 记最后一次的错因。
   * ★ P2(2026-11-21):两次结果各留一条到 `removeLog`(有界)—— 单槽在并发离场时
   * 只剩最后一份,前面几个人的失败得静悄悄。
   *
   * @param epoch 这个席位的**入场世代**(`purgeSeat` 取;回滚路径传 -1)。
   *              条目记下它 ⇒ 同一个 id 以新一代回来之后这条待删就作废
   *              (见 P1 世代修点)。
   */
  private removeFromWorld(userId: string, epoch = -1): boolean {
    const host = this.worldSaveHost;
    const now = this.clock.nowMs();
    const tick = this.state.meta.tick;
    if (host === null || typeof host.removePlayer !== 'function') {
      /* 没有世界源 ⇒ 没有「世界侧残留」这件事,如实算成功(与 saveToDb 同一 null 契约)。 */
      this.pendingWorldRemovals.delete(userId);
      this.lastRemoveApplied = true;
      this.lastRemoveError = null;
      this.pushRemoveEvidence({ at: now, tick, userId, applied: true, error: null });
      return true;
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        host.removePlayer(userId);
        this.pendingWorldRemovals.delete(userId);
        this.lastRemoveApplied = true;
        this.lastRemoveError = null;
        this.pushRemoveEvidence({ at: now, tick, userId, applied: true, error: null });
        return true;
      } catch (e) {
        this.lastRemoveError =
          `世界侧移除失败(${userId},第 ${attempt + 1} 次):${(e as Error).message.slice(0, 80)}`;
      }
    }
    this.pendingWorldRemovals.set(userId, { epoch, tick });
    this.lastRemoveApplied = false;
    this.pushRemoveEvidence({ at: now, tick, userId, applied: false, error: this.lastRemoveError });
    return false;
  }

  /** 世界侧移除证据入**有界**台账(见 `removeLog`)。 */
  private pushRemoveEvidence(row: {
    at: number; tick: number; userId: string; applied: boolean; error: string | null;
  }): void {
    this.removeLog.push(row);
    if (this.removeLog.length > REMOVAL_LOG_MAX) this.removeLog.shift();
  }

  /**
   * 重试所有「世界侧移除失败」的 id。返回本轮真的移除成功的 id 列表。
   *
   * 调用点:`step()` 的**最顶部**(早于 status 早退)⇒ 休眠房里也会推进;
   * 队列为空时是 O(1) 早退。
   *
   * ★ P1(2026-11-21):每条都要先核**世代**。调用点与重进点在同一个 32Hz 循环里
   * 竞争(消息处理 → 下一帧 step),修前 `Set<string>` 只有 userId ⇒ 无法区分
   * 「这条待删说的是哪一代」,于是重试会把**刚重进的刚体**删掉。
   */
  retryPendingWorldRemovals(): string[] {
    if (this.pendingWorldRemovals.size === 0) return [];
    const done: string[] = [];
    for (const [userId, entry] of [...this.pendingWorldRemovals]) {
      /* 第二道闸(`join()` 里是第一道):这个 id 现在**在房里**,而且它的世代与条目
         记的那一代不同 ⇒ 条目说的是上一代的席位,执行它就是把刚重进的那具刚体删掉。
         ⇒ 丢条目、留证,不调宿主。 */
      const liveEpoch = this.memberGens.get(userId);
      if (liveEpoch !== undefined && liveEpoch !== entry.epoch) {
        this.pendingWorldRemovals.delete(userId);
        this.removalConflicts.push({
          at: this.clock.nowMs(),
          tick: this.state.meta.tick,
          userId,
          kind: 'epoch-stale',
          epoch: entry.epoch,
          worldMismatch: this.auditJoin(userId).world !== 'ok',
        });
        if (this.removalConflicts.length > REMOVAL_CONFLICT_LOG_MAX) this.removalConflicts.shift();
        continue;
      }
      if (this.removeFromWorld(userId, entry.epoch)) done.push(userId);
    }
    return done;
  }

  /** 主动离开(非掉线):立刻回收席位与快照。 */
  leave(userId: string): boolean {
    if(this.isOriginalOwnSaltBeaconRoom())return false;
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    return this.leaveMember(userId);
  }

  /** The raw adapter calls this only for the owning socket's incoming close. */
  leaveRawSocket(userId: string, rawSeatUse: symbol): boolean {
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    return this.leaveMember(userId, rawSeatUse);
  }

  /** Historical result of the extra original successful-leave growth check;
   * never a grant, a new write track, or a different decision to leave. */
  lastOriginalNativeLeaveGrowth: Readonly<{
    userId: string; generation: number; result: 'held' | 'covered' | 'saved';
  }> | null = null;

  private prepareOriginalNativeLeaveGrowth(userId: string, seat: MemberSession): (() => void) | undefined {
    try {
      // Reuse the already merged old native departure source pin. It
      // identifies the room/file/host only; it does not authorize a write.
      const native = this.ordinaryPersonalDepartureSource();
      if (native === undefined || this.status !== RoomStatus.OPEN || this.visitLedgers.has(userId)) return;
      const { db, host } = native, { grid, physics } = host, state = this.state;
      const generation = this.memberGens.get(userId), starter = this.ordinaryStarterReads.get(seat),
        body = physics.bodies.get(userId), projection = this.playerState(userId);
      if (generation === undefined || !Number.isSafeInteger(generation) || starter === undefined ||
          starter.generation !== generation || starter.uncertain || body === undefined || body.id !== userId ||
          ![body.x, body.y, body.z].every(Number.isFinite) || projection?.id !== userId ||
          !seat.connected || seat.userId !== userId || this.members.get(userId) !== seat ||
          !sameNativeWorldMethod(host,'exportPlayerSnapshots')) return;
      const raw = SqliteDb.prototype.connection.call(db);
      if (!hasOriginalNodeSqliteAdapter(raw) || readOriginalNodeSqliteNativeTransactionActive(raw) !== false) return;
      const file = raw.all('PRAGMA database_list', []).find(r => r.name === 'main')?.file;
      if (typeof file !== 'string' || file === '' || file === ':memory:') return;
      const roomFrame = state.meta.tick, worldFrame = host.frame, previousSaveCount = this.saveCount;
      // The old long writer receives lastActivityMs, not the wall-clock
      // lastSaveAt recorded in its completion report.
      const writeAt = this.lastActivityMs;
      if (!Number.isSafeInteger(writeAt) || writeAt < 0) return;
      const valid = (level: number, exp: number) => Number.isSafeInteger(level) && level >= 1 && level <= MAX_LEVEL &&
        Number.isFinite(exp) && exp >= 0 && (level === MAX_LEVEL ? exp === 0 : exp < expToNext(level));
      const readGrowth = () => {
        const rows = host.exportPlayerSnapshots().filter(r => r.userId === userId), row = rows[0];
        if (rows.length !== 1 || row === undefined || row.talent === undefined || !valid(row.level, row.exp) ||
            ![body.x, body.y, body.z].every(Number.isFinite) || row.x !== body.x || row.y !== body.y || row.z !== body.z ||
            !Number.isSafeInteger(Math.trunc(row.exp))) return null;
        return { level: row.level, exp: Math.trunc(row.exp), rawExp: row.exp };
      };
      const hot = readGrowth();
      if (hot === null) return;
      const current = (active: boolean): boolean => {
        if (this.ordinaryPersonalDepartureSource() !== native || this.status !== RoomStatus.OPEN ||
            this.state !== state || host.grid !== grid || host.physics !== physics ||
            state.meta.tick !== roomFrame || host.frame !== worldFrame ||
            this.lastActivityMs !== writeAt || this.autosaveInFlight ||
            this.visitLedgers.has(userId) || this.members.get(userId) !== seat || seat.userId !== userId || !seat.connected ||
            this.memberGens.get(userId) !== generation || this.ordinaryStarterReads.get(seat) !== starter || starter.uncertain ||
            this.playerState(userId) !== projection || physics.bodies.get(userId) !== body ||
            !sameNativeWorldMethod(host,'ordinaryAssetCommitUnknownFor') ||
            host.ordinaryAssetCommitUnknownFor(db, this.id) ||
            !sameNativeWorldMethod(host,'exportPlayerSnapshots') ||
            SqliteDb.prototype.connection.call(db) !== raw) return false;
        const now = readGrowth();
        return now !== null && now.level === hot.level && now.rawExp === hot.rawExp &&
          readOriginalNodeSqliteNativeTransactionActive(raw) === active &&
          ordinaryFinaleTownNativeUsers(raw, file, active) && readOriginalNodeSqliteNativeTransactionActive(raw) === active;
      };
      if (!current(false)) return;
      const report = (result: 'held' | 'covered' | 'saved') => {
        this.lastOriginalNativeLeaveGrowth = Object.freeze({ userId, generation, result });
      };
      report('held');
      return () => {
        try {
          const completedAt = this.lastSaveAt;
          const ownLongSave = () => this.saveCount === previousSaveCount + 1 && this.lastSaveReason === 'leave' &&
            this.lastSaveError === null && this.lastSaveReport?.tick === roomFrame &&
            this.lastSaveAt === completedAt && this.lastActivityMs === writeAt;
          if (typeof completedAt !== 'number' || !Number.isSafeInteger(completedAt) || completedAt < 0 ||
              !ownLongSave() || !current(false)) return;
          const read = () => raw.get('SELECT * FROM main.users WHERE id=?', [userId]);
          const before = read();
          if (before?.id !== userId || before.updated_at !== writeAt || typeof before.level !== 'number' ||
              typeof before.exp !== 'number' || !Number.isSafeInteger(before.exp) || !valid(before.level, before.exp) ||
              !current(false) || !ownLongSave()) return;
          // Never replace a newer cold level or XP; at equal levels the
          // integer XP order is the old snapshot writer's exact convention.
          if (before.level > hot.level || (before.level === hot.level && before.exp >= hot.exp)) {
            report('covered');
            return;
          }
          const equal = (row: Record<string, unknown> | undefined, expected: Record<string, unknown>) =>
            row !== undefined && Object.keys(row).length === Object.keys(expected).length &&
            Object.entries(expected).every(([key, v]) =>
              Object.prototype.hasOwnProperty.call(row, key) && Object.is(row[key], v));
          const expected = { ...before, level: hot.level, exp: hot.exp };
          const saved = db.transaction(() => {
            if (!current(true) || !ownLongSave() || !equal(read(), before) || !current(true)) return false;
            // Same actual departure timestamp already written by the long
            // save. The original patch writer updates only level/exp; even
            // its ordinary updated_at value remains exactly the preimage.
            if (savePlayerState(db, userId, { level: hot.level, exp: hot.exp }, writeAt) !== 1 ||
                !current(true) || !ownLongSave() || !equal(read(), expected) || !current(true))
              throw Error('Original leave growth update not confirmed');
            return true;
          });
          if (saved && current(false) && ownLongSave() && equal(read(), expected) && current(false)) report('saved');
        } catch { /* Unknown stays held; normal leave and its original cleanup still proceed. */ }
      };
    } catch { return undefined; }
  }

  private leaveMember(userId: string, rawSeatUse?: symbol): boolean {
    if(this.isOriginalOwn711Room())return false;
    const s = this.members.get(userId);
    if (!s) return false;
    if (this.status !== RoomStatus.CLOSED) {
      /* ★ owner 裁定「离场即存」(2026-11-20):先落盘、**再**摘席位。
         反序的话离场者已从 `vitals` 里被摘掉 ⇒ 他这一局的血量/进度永远存不进去
         (库里留着的是上一版的旧值,而没有任何东西会报错)。
         `purgeSeat` 之后的下一次存档(周期 / 销毁)因此**不含这个幽灵实体**。 */
      if (rawSeatUse === undefined) this.saveWorldNow('leave');
      else {
        // The existing raw close adapter passes this private accepted-seat
        // token only for its owner's deliberate exit, never for kick/expiry.
        const leaveGrowth = typeof rawSeatUse === 'symbol' ? this.prepareOriginalNativeLeaveGrowth(userId, s) : undefined;
        if (this.attemptWorldSave('leave', { seat: s, rawSeatUse }) === 'saved') leaveGrowth?.();
      }
      /* ★ WS-FND-319(G35):离场前把这一个人的重连快照也刷成「此刻」(摘席位之后 `snapshotFor` 就编不出他了)。
         修前正常离场再回来,位置只回到上一次入场点。失败不抛,只留 `lastReconnectRefresh`。 */
      this.refreshReconnectSnapshots('leave', userId);
    }
    return this.removeMember(userId, s);
  }

  /** Only for a fresh, verified Lowlands writer. The caller owns the root
   * transaction containing the grant INSERT and the first member snapshot.
   * Do not turn a legacy claim without a bag into an empty, settled ledger. */
  private persistFirstVisitGrant(db: DbLike, attempt: StartingInventoryAttempt, now: number): void {
    const { applied, userId } = attempt;
    const current = observePlayerLedger(db, userId);
    if (!applied || applied.claim !== 'confirmed' || !applied.totalProjected ||
        applied.report.verdict !== 'GRANTED' || applied.report.rolledBack || !applied.expected.length ||
        current.kind !== 'uninitialized' || !attempt.isCurrent() ||
        applied.bag !== this.itemCounts.get(userId)) throw Error('首访领取和真实空壳不一致');
    const ledger = this.exportPlayerLedgers().get(userId);
    if (!ledger || ledger.total !== applied.report.total || ledger.counts.size !== applied.expected.length ||
        applied.expected.some(([id, n]) => ledger.counts.get(id) !== n)) throw Error('首访实包与发放记录不一致');
    const saved = savePlayerLedgers(db, new Map([[userId, ledger]]), now);
    const grant = readStartingInventoryGrant(db, userId);
    const after = observePlayerLedger(db, userId);
    if (saved.saved !== 1 || saved.rows !== 1 || saved.skipped || saved.dropped ||
        grant?.user_id !== userId || grant.version !== STARTING_INVENTORY_VERSION ||
        after.kind !== 'canonical-positive' || !after.ledger || after.ledger.total !== ledger.total ||
        after.ledger.counts.size !== applied.expected.length ||
        applied.expected.some(([id, n]) => after.ledger?.counts.get(id) !== n) ||
        !attempt.isCurrent() || applied.bag !== this.itemCounts.get(userId)) {
      throw Error('首访领取记录或实包未落账');
    }
  }

  /** Called inside the writer's outer transaction. Only the trusted assembly
   * may invoke the returned release, once it has a positive commit receipt.
   * A normal leave here would save a second time under the previous visit. */
  checkpointVisit(db: DbLike, userId: string): () => boolean {
    if(this.isNineRegionRoom()&&!this.#nineRegionCheckpointing)throw Error('九区本人真实冷存根未选定');
    if(this.isDawnCreekKilnArchiveRoom()&&!this.#dawnCreekKilnArchiveCheckpointing)throw Error('四区本人冷存根未选定');
    if(this.isDawnCreekOrchardSugarRoom()&&!this.#dawnCreekOrchardSugarCheckpointing)throw Error('五区供给冷存根未选定');
    if(this.isSugarOwnLocalRoom()&&!this.#sugarOwnLocalCheckpointing)throw Error('糖汐滩本人冷存根未选定');
    const s = this.visitLedgers.get(userId);
    const host = this.worldSaveHost;
    if (db !== this.db || !s?.connected || this.members.get(userId) !== s ||
        this.status !== RoomStatus.OPEN || !host?.exportPlayerSnapshots) throw Error('访次席位已变更');
    this.projectAllPlayers();
    const ledger = this.exportPlayerLedgers().get(userId);
    const ps = this.playerState(userId);
    const rows = host.exportPlayerSnapshots().filter(r => r.userId === userId);
    if (!ledger || !ps || rows.length !== 1 || !rows[0]?.equipment) throw Error('缺少访次本人档案');
    const now = this.clock.nowMs();
    const items = savePlayerLedgers(db, new Map([[userId, ledger]]), now);
    const profile = savePlayerSnapshots(db, [{ ...rows[0], dir: ps.dir, heldItemId: ps.heldItemId }], now, true);
    const snapshot = this.snapshotFor(userId);
    const own = decodePacket(snapshot).upserts.filter(e => e.kind === EntityKind.PLAYER && e.id === userId);
    if (items.saved !== 1 || items.dropped || profile.saved !== 1 || profile.dropped ||
        own.length !== 1 || saveReconnectSnapshot(db, this.id, userId, snapshot, now) !== 1 ||
        this.members.get(userId) !== s || !s.connected) throw Error('交接档案写入未确认');
    const saved = loadReconnectSnapshot(db, this.id, userId);
    if (!saved || saved.length !== snapshot.length || saved.some((v, i) => v !== snapshot[i])) {
      throw Error('交接快照回读不符');
    }
    return this.prepareVisitRemoval(db, userId, 'departure');
  }

  /** Verify the current original actor for the optional closed-row Salt
   * Tide joint workshop. No admission, permission, writer or scheduler. */
  pinPrivateSaltTideVisitBody(db:DbLike,world:NativeWorld,actorId:string){
    if(!isNativeWorld(world)||!this.id.startsWith('r2:salt-t3-t4:')||db!==this.db||this.ownerId!==actorId)return null;
    const member=this.visitLedgers.get(actorId),generation=this.memberGens.get(actorId);
    const {grid,physics}=world,body=physics.bodies.get(actorId),row=this.playerState(actorId);
    if(!member||generation===undefined||!body||body.id!==actorId||!row)return null;
    const current=()=>this.db===db&&this.status===RoomStatus.OPEN&&this.worldSaveHost===world&&
      this.id===world.roomId&&this.state.roomId===this.id&&world.grid===grid&&world.physics===physics&&
      this.members.get(actorId)===member&&this.visitLedgers.get(actorId)===member&&member.connected&&member.role===RoomRole.OWNER&&
      this.memberGens.get(actorId)===generation&&this.playerState(actorId)===row&&physics.bodies.get(actorId)===body;
    const readProjected=()=>{
      if(!current())return null;
      const view=this.simReadView();
      if(view===null||!current())return null;
      projectPlayer(view,actorId,row);
      return current()?this.snapshotFor(actorId):null;
    };
    return current()?Object.freeze({current,member,body,readProjected}):null;
  }

  /** Pin the exact member. Used after a source commit or after proving the
   * destination reservation was rolled back. No second save on either path. */
  prepareVisitRemoval(db: DbLike, userId: string, mode: 'departure' | 'cancel-reservation'): () => boolean {
    if(this.isNineRegionRoom()&&!this.#nineRegionCheckpointing)throw Error('九区选版禁止普通移席');
    const s = this.visitLedgers.get(userId);
    if (db !== this.db || !s?.connected || this.members.get(userId) !== s) throw Error('访次席位已变更');
    return () => {
      if (this.members.get(userId) !== s || this.visitLedgers.get(userId) !== s) return false;
      this.itemCounts.delete(userId);
      this.inventoryTotals.delete(userId);
      if (mode === 'cancel-reservation') {
        // No real owner joined. Do not transfer privileges or touch the room.
        this.purgeSeat(userId);
        return true;
      }
      return this.removeMember(userId, s);
    };
  }

  /** Private, server-only read pin for an actually admitted native visit.
   * This never calls join, mounts a writer, or grants a new action. */
  pinPrivateNativeVisitBody(db: DbLike, world: NativeWorld, actorId: string) {
    if(!isNativeWorld(world)||!this.id.startsWith('r2:kiln-joint:')||db!==this.db||this.ownerId!==actorId)return null;
    const member=this.visitLedgers.get(actorId), generation=this.memberGens.get(actorId);
    const body=world.physics.bodies.get(actorId), row=this.playerState(actorId), grid=world.grid;
    if(!member||generation===undefined||!body||body.id!==actorId||!row)return null;
    const current=()=>this.db===db&&this.status===RoomStatus.OPEN&&this.worldSaveHost===world&&
      this.id===world.roomId&&this.state.roomId===this.id&&world.grid===grid&&
      this.members.get(actorId)===member&&this.visitLedgers.get(actorId)===member&&member.connected&&member.role===RoomRole.OWNER&&
      this.memberGens.get(actorId)===generation&&this.playerState(actorId)===row&&
      world.physics.bodies.get(actorId)===body;
    const readProjected=()=>{
      if(!current())return null;
      const view=this.simReadView();
      if(view===null||!current())return null;
      // Read the authoritative post-step values into this actor's wire row.
      // The ordinary pre-step max-HP derivation must not run on a read.
      projectPlayer(view,actorId,row);
      return current()?this.snapshotFor(actorId):null;
    };
    return current()?Object.freeze({current,member,body,readProjected}):null;
  }

  /** Server-only check on an admitted original Creek C1 visit. No action or write. */
  pinNativeCreekWitnessActor(db:DbLike,world:NativeWorld,actorId:string):(()=>boolean)|null {
    return /^r2:creek:[A-Za-z0-9._-]{1,88}$/.test(this.id)?this.pinOriginalNativeStoryActor(db,world,actorId):null;
  }

  /** Same read-only generation pin for the original native Dawn postal relay. */
  pinNativeDawnPostalActor(db:DbLike,world:NativeWorld,actorId:string):(()=>boolean)|null {
    return /^r2:dawn:[A-Za-z0-9._-]{1,88}$/.test(this.id)?this.pinOriginalNativeStoryActor(db,world,actorId):null;
  }

  /** Original formal Lowlands only: a detached-visit checkpoint can pin
   * the current native member/body even when that character is downed. */
  pinOriginalDetachedLowlandsActor(db:DbLike,world:NativeWorld,actorId:string):(()=>boolean)|null {
    return /^r2:(?:dawn|creek|orchard):[A-Za-z0-9._-]{1,88}$/.test(this.id)
      ?this.pinOriginalNativeStoryActor(db,world,actorId):null;
  }

  /** True member-generation pin for the selected K0 landing, not admission. */
  pinNativeKilnSouthFirstVisitActor(db:DbLike,world:NativeWorld,actorId:string):(()=>boolean)|null {
    return /^r2:kiln-south-active:[A-Za-z0-9._-]{1,88}$/.test(this.id)?this.pinOriginalNativeStoryActor(db,world,actorId):null;
  }

  /** A pending original world removal is not native absence. This read
   * cannot run the world-removal queue or clear any member generation. */
  confirmsPrivateCreekKilnSouthActorAbsent(db:DbLike,world:NativeWorld,actorId:string):boolean {
    return isNativeWorld(world)&&/^r2:(?:dawn|creek|kiln-south-active):[A-Za-z0-9._-]{1,88}$/.test(this.id)&&
      this.db===db&&this.worldSaveHost===world&&this.id===world.roomId&&this.state.roomId===this.id&&
      this.ownerId===actorId&&!this.members.has(actorId)&&!this.visitLedgers.has(actorId)&&!this.memberGens.has(actorId)&&
      !this.pendingWorldRemovals.has(actorId)&&!this.playerState(actorId)&&!world.physics.bodies.has(actorId)&&!world.vitalsOf(actorId);
  }

  /** Positive local absence after the original, already committed active
   * owner's release. No deletion, retry, or absence-derived admission. */
  confirmsOriginalFormalOwnerReleased(db:DbLike,world:NativeWorld,actor:string):boolean {
    return isNativeWorld(world)&&/^r2:(?:dawn|creek):[A-Za-z0-9._-]{1,88}$/.test(this.id)&&this.ownerId===actor&&
      this.status===RoomStatus.OPEN&&this.db===db&&this.worldSaveHost===world&&this.id===world.roomId&&
      this.state.roomId===this.id&&!this.members.has(actor)&&!this.visitLedgers.has(actor)&&
      !this.memberGens.has(actor)&&!this.pendingWorldRemovals.has(actor)&&!this.playerState(actor)&&
      !this.itemCounts.has(actor)&&!this.inventoryTotals.has(actor)&&
      !world.physics.bodies.has(actor)&&!world.vitalsOf(actor);
  }

  private pinOriginalNativeStoryActor(db:DbLike,world:NativeWorld,actorId:string):(()=>boolean)|null {
    if(!isNativeWorld(world)||this.db!==db||this.worldSaveHost!==world)return null;
    const state=this.state,member=this.visitLedgers.get(actorId),generation=this.memberGens.get(actorId);
    const row=this.playerState(actorId),physics=world.physics,body=physics.bodies.get(actorId);
    if(!member||generation===undefined||row?.id!==actorId||body?.id!==actorId)return null;
    const current=()=>this.db===db&&this.status===RoomStatus.OPEN&&this.worldSaveHost===world&&this.state===state&&
      this.id===world.roomId&&state.roomId===this.id&&world.physics===physics&&
      this.members.get(actorId)===member&&this.visitLedgers.get(actorId)===member&&member.connected&&member.userId===actorId&&
      this.memberGens.get(actorId)===generation&&this.playerState(actorId)===row&&physics.bodies.get(actorId)===body;
    return current()?current:null;
  }

  /** Read pin for the original private Windpass member admitted by W0.
   * No join, action, schedule, persistence or independent authority. */
  pinPrivateBambooVisitActor(db:DbLike,world:NativeWorld,actorId:string){
    if(!isNativeWorld(world)||!this.id.startsWith('r2:windpass-active:')||this.db!==db||this.worldSaveHost!==world)return null;
    const member=this.visitLedgers.get(actorId),generation=this.memberGens.get(actorId),row=this.playerState(actorId);
    const {grid,physics}=world,body=physics.bodies.get(actorId);
    if(!member||generation===undefined||!body||body.id!==actorId||!row)return null;
    const current=()=>this.db===db&&this.status===RoomStatus.OPEN&&this.worldSaveHost===world&&
      this.id===world.roomId&&this.state.roomId===this.id&&world.grid===grid&&world.physics===physics&&
      this.members.get(actorId)===member&&this.visitLedgers.get(actorId)===member&&member.connected&&
      this.memberGens.get(actorId)===generation&&this.playerState(actorId)===row&&physics.bodies.get(actorId)===body;
    return current()?Object.freeze({current,member,generation,body}):null;
  }

  /**
   * The same registered CRAFT handler, admission, capacity check and anti-cheat
   * as a normal bench, with an isolated item ledger until the OUTER transaction
   * commits. This method is server-only. Nothing is dispatched over RoomAction.
   * Never call noteCraftSuccess or publish a refund for an uncommitted draft.
   */
  stageVisitBench(db: SqliteDb, userId: string, product: 151 | 201) {
    return this.stageVisitItems(db, userId, { product });
  }

  /** Server-only. Caller owns the guarded natural plant and removes it after
   * this exact ledger commits. The ordinary drop fallback must never escape. */
  stageVisitFirstWheat(db: SqliteDb, userId: string, x: number, y: number) {
    return this.stageVisitItems(db, userId, { product: 123, x, y });
  }

  /** These intents are selected by the Orchard host, never deserialized.
   * Physical placement/removal is published only after the original receipt. */
  stageVisitFarm(db: SqliteDb, userId: string, x: number, y: number,
    farm: 'sow' | 'pickup', current: () => boolean) {
    return this.stageVisitItems(db, userId, { product: 123, x, y, farm, current });
  }

  /** Only the bound native mill writer can stage a complete paid flour draft.
   * Nothing dispatches this method as a player CRAFT. */
  stageVisitOriginalOrchardMill(db:SqliteDb,userId:string,ownerRoot:object){
    const mill=claimOriginalOrchardMillInventory(this,db,userId,ownerRoot);
    return mill===null?{ok:false as const,reason:'original-orchard-mill-unavailable'}:
      this.stageVisitItems(db,userId,{product:163,mill});
  }


  /** Paid two-piece custody for the exact native K range only. No drop,
   * standard CRAFT, generic grants or new client inventory action. */
  stageVisitOriginalOrchardK(db:SqliteDb,userId:string,root:object){
    const fail=(reason:string)=>({ok:false as const,reason});
    const scope=claimOriginalOrchardKInventory(this,db,userId,root);
    const session=this.visitLedgers.get(userId),source=this.itemCounts.get(userId);
    if(!scope||db!==this.db||this.status!==RoomStatus.OPEN||!session?.connected||
       this.members.get(userId)!==session||!source||!scope.beforeWrite())
      return fail('original-k-bag-unavailable');
    const sameLots=this.pinOrchardLots(userId);
    const before=this.exportPlayerLedgers().get(userId);
    const cold=observePlayerLedger(db,userId),{load}=scope;
    const baseline=this.readCraftBaseline(userId),raw=scope.readColdRaw();
    if(!before||raw===null||!scope.beforeWrite()||orchardMillLedgerHash(raw)!==load.bagBefore||baseline===null||
       !Number.isSafeInteger(baseline)||baseline<0||(cold.kind!=='canonical-positive'&&cold.kind!=='canonical-empty')||
       before.total!==cold.ledger.total||before.counts.size!==cold.ledger.counts.size||
       [...before.counts].some(([id,n])=>cold.ledger.counts.get(id)!==n)||
       (before.counts.get(123)??0)!==load.wheatBefore||(before.counts.get(163)??0)!==load.flourBefore)
      return fail('original-k-bag-unconfirmed');
    const delta=-2,flour=load.flourBefore+delta,total=before.total+delta;
    if(!Number.isSafeInteger(total)||total<0||!Number.isSafeInteger(flour)||flour<0||
       !Number.isSafeInteger(baseline+before.total)||
       this.ac.readInventoryBounds(userId,baseline+before.total,delta,this.carryCapacityOf(userId))?.code!==null)
      return fail('original-k-inventory-bounds');
    const tick=this.state.meta.tick,counts=new Map(before.counts);
    if(flour===0)counts.delete(163);else counts.set(163,flour);
    if(counts.size>PLAYER_LEDGER_ITEM_MAX)return fail('original-k-inventory-bounds');
    // A canonical relay may also carry private quests or finale metadata.
    // K changes no other cold bytes even if unrelated warm metadata differs.
    const expected=JSON.parse(raw) as Record<string,unknown>;
    expected.$total=total;
    if(flour===0)delete expected['163'];else expected['163']=flour;
    const expectedRaw=JSON.stringify(expected);
    const ops:readonly InventoryOp[]=Object.freeze([{itemId:163,delta}]);
    const verdict=this.ac.inventory(userId,{tick,ops,allowedSources:new Set(),
      beforeTotal:baseline+before.total,beforeByItem:before.counts,capacity:this.carryCapacityOf(userId)});
    if(!verdict.allowed)return fail('original-k-inventory-refused');
    const current=()=>this.status===RoomStatus.OPEN&&this.visitLedgers.get(userId)===session&&
      this.members.get(userId)===session&&session.connected&&this.state.meta.tick===tick&&
      this.itemCounts.get(userId)===source&&this.inventoryTotals.get(userId)===before.total&&sameLots()&&scope.sameLive()&&
      [...source].every(([id,n])=>n===(before.counts.get(id)??0))&&
      [...before.counts].every(([id,n])=>source.get(id)===n);
    if(!current()||!scope.beforeWrite()||scope.readColdHash()!==load.bagBefore)
      throw Error('Changed Orchard cargo bag before write');
    const result=savePlayerLedgers(db,new Map([[userId,{...before,counts,total}]]),this.clock.nowMs());
    const observed=observePlayerLedger(db,userId),storedRaw=scope.readColdRaw(),after=orchardMillLedgerHash(storedRaw);
    if(result.saved!==1||result.dropped!==0||storedRaw!==expectedRaw||observed.kind!=='canonical-positive'||
       observed.ledger.total!==total||observed.ledger.counts.size!==counts.size||
       [...counts].some(([id,n])=>observed.ledger.counts.get(id)!==n)||
       after===null||after===load.bagBefore||!current()||!scope.beforeWrite())
      throw Error('Unconfirmed Orchard cargo bag');
    const bag:OriginalOrchardKBag=Object.freeze({before:load.bagBefore,after,flourAfter:flour,wheatAfter:load.wheatBefore});
    let published=false;
    return {ok:true as const,bag,current,publish:()=>{
      if(published||!current()||scope.readColdHash()!==bag.after||!scope.beforePublish(bag)||
         !current()||scope.readColdHash()!==bag.after)return false;
      published=true;
      this.applyItemCountDelta(userId,ops);
      this.applyItemTotalDelta(userId,ops);
      return this.inventoryTotals.get(userId)===total&&[...source].every(([id,n])=>n===(counts.get(id)??0))&&
        [...counts].every(([id,n])=>source.get(id)===n);
    }};
  }

  /** Only the separately selected original Night one-piece paid work.
   * The real host owns the once-only active root and native K3 evidence.
   * No ordinary CRAFT dispatch, client payload or new inventory grant. */
  stageVisitOriginalNightWhiteBrick(db:SqliteDb,userId:string,root:object){
    const fail=(reason:string)=>({ok:false as const,reason});
    const scope=claimOriginalNightWhiteBrickInventory(this,db,userId,root);
    const session=this.visitLedgers.get(userId),source=this.itemCounts.get(userId),host=this.worldSaveHost;
    if(!scope||db!==this.db||this.status!==RoomStatus.OPEN||!session?.connected||
       this.members.get(userId)!==session||!source||!host||!scope.beforeWrite()||
       Object.getPrototypeOf(this)!==RoomRuntime.prototype||Object.getPrototypeOf(this.ac)!==AntiCheatRoom.prototype||
       this.ac.inventory!==AntiCheatRoom.prototype.inventory||this.ac.readInventoryBounds!==AntiCheatRoom.prototype.readInventoryBounds||
       this.authorize!==RoomRuntime.prototype.authorize||this.carryCapacityOf!==RoomRuntime.prototype.carryCapacityOf||
       this.authoritativeItemTotal!==RoomRuntime.prototype.authoritativeItemTotal||
       this.exportPlayerLedgers!==RoomRuntime.prototype.exportPlayerLedgers||
       this.pinPrivateNativeVisitBody!==RoomRuntime.prototype.pinPrivateNativeVisitBody||
       this.applyMove!==RoomRuntime.prototype.applyMove||scope.moveMethod!==RoomRuntime.prototype.applyMove||
       this.step!==RoomRuntime.prototype.step||scope.stepMethod!==RoomRuntime.prototype.step||
       !lookupActionHandler(RoomAction.CRAFT)||!this.authorize(userId,RoomAction.CRAFT).allowed)return fail('original-night-brick-unavailable');
    const raw=SqliteDb.prototype.connection.call(db),before=this.exportPlayerLedgers().get(userId),
      cold=observePlayerLedger(db,userId),initial=raw.get('SELECT inventory_json FROM main.users WHERE id=?',[userId])?.inventory_json;
    if(!before||cold.kind!=='canonical-positive'||typeof initial!=='string'||before.total<2||
       before.total!==cold.ledger.total||before.counts.size!==cold.ledger.counts.size||
       [...before.counts].some(([id,n])=>cold.ledger.counts.get(id)!==n)||
       !originalNightWhiteBrickRecipe(before.counts)||!(isNativeWorld(host))||!hasExactNativeWorldPrototype(host)||
       !sameNativeWorldMethod(host,'inventoryDetailOf')||!sameNativeWorldMethod(host,'carrySlotsOf')||
       this.readCraftBaseline(userId)!==0||
       this.authoritativeItemTotal(userId)!==before.total||this.inventoryDetailSource(userId).source!=='room')
      return fail('original-night-brick-bag-unconfirmed');
    const tick=this.state.meta.tick,capacity=this.carryCapacityOf(userId),total=before.total-1,
      stones=(before.counts.get(106)??0)-2,bricks=(before.counts.get(306)??0)+1;
    const current=(active:boolean)=>{
      try{return this.db===db&&this.worldSaveHost===host&&this.status===RoomStatus.OPEN&&
        this.visitLedgers.get(userId)===session&&this.members.get(userId)===session&&session.connected&&
        this.state.meta.tick===tick&&this.itemCounts.get(userId)===source&&this.inventoryTotals.get(userId)===before.total&&
        this.carryCapacityOf(userId)===capacity&&this.authorize(userId,RoomAction.CRAFT).allowed&&
        [...source].every(([id,n])=>n===(before.counts.get(id)??0))&&
        [...before.counts].every(([id,n])=>source.get(id)===n)&&scope.current(active);}
      catch{return false;}
    };
    if(![tick,total,stones,bricks,capacity].every(n=>Number.isSafeInteger(n)&&n>=0)||
       !current(true)||!scope.beforeWrite()||
       this.ac.readInventoryBounds(userId,before.total,-2,capacity)?.code!==null||
       this.ac.readInventoryBounds(userId,before.total-2,1,capacity)?.code!==null||
       this.ac.readInventoryBounds(userId,before.total,-1,capacity)?.code!==null)
      return fail('original-night-brick-inventory-bounds');
    const counts=new Map(before.counts);
    if(stones===0)counts.delete(106);else counts.set(106,stones);
    counts.set(306,bricks);
    if(counts.size>PLAYER_LEDGER_ITEM_MAX||[...counts.values()].reduce((n,v)=>n+v,0)!==total)
      return fail('original-night-brick-inventory-bounds');
    const expected=JSON.parse(initial) as Record<string,unknown>;
    expected.$total=total;if(stones===0)delete expected['106'];else expected['106']=stones;
    expected['306']=bricks;
    const expectedRaw=JSON.stringify(expected);
    if(this.consumeActionBudget(userId,RoomAction.CRAFT)!==null)return fail('original-night-brick-throttled');
    if(!current(true)||!scope.beforeWrite()||
       raw.get('SELECT inventory_json FROM main.users WHERE id=?',[userId])?.inventory_json!==initial)
      return fail('original-night-brick-bag-unconfirmed');
    // Existing AC exactly once on a private draft; trial token never
    // enters generic Room grants or another action. Any exception is held.
    const src=mintItemSourceToken({actorId:userId,itemId:306,purpose:ItemSourcePurpose.CRAFT,tick});
    const ops:readonly InventoryOp[]=Object.freeze([{itemId:106,delta:-2},{itemId:306,delta:1,source:src}]);
    const verdict=this.ac.inventory(userId,{tick,ops,allowedSources:new Set([src]),
      beforeTotal:before.total,beforeByItem:new Map(before.counts),capacity});
    if(verdict.violation)this.pendingViolations.push(verdict.violation);
    if(!verdict.allowed)return fail('original-night-brick-inventory-refused');
    const receipt=scope.prepareReceipt(initial,expectedRaw);
    if(!receipt||!current(true)||!scope.beforeWrite())throw Error('Original Night brick receipt unavailable');
    // Preserve the full canonical cold preimage, including unrelated
    // metadata, with this exact single recipe in its actual owner root.
    const saved=savePlayerLedgers(db,new Map([[userId,{...cold.ledger,counts,total}]]),this.clock.nowMs());
    const after=observePlayerLedger(db,userId);
    if(saved.saved!==1||saved.rows!==1||saved.skipped!==0||saved.dropped!==0||
       raw.get('SELECT inventory_json FROM main.users WHERE id=?',[userId])?.inventory_json!==expectedRaw||
       after.kind!=='canonical-positive'||after.ledger.total!==total||after.ledger.counts.size!==counts.size||
       [...counts].some(([id,n])=>after.ledger.counts.get(id)!==n)||!current(true)||!scope.beforeWrite())
      throw Error('Original Night brick native bag write unconfirmed');
    let published=false;
    return {ok:true as const,receipt,publish:()=>{
      if(published||!current(false)||!scope.beforePublish()||
         raw.get('SELECT inventory_json FROM main.users WHERE id=?',[userId])?.inventory_json!==expectedRaw||
         !current(false))return false;
      published=true;
      this.applyItemCountDelta(userId,ops);
      this.applyItemTotalDelta(userId,ops);
      const hot=this.exportPlayerLedgers().get(userId);
      return this.inventoryTotals.get(userId)===total&&!!hot&&hot.total===total&&hot.counts.size===counts.size&&
        [...counts].every(([id,n])=>source.get(id)===n&&hot.counts.get(id)===n)&&
        [...source].every(([id,n])=>n===(counts.get(id)??0))&&scope.beforePublish();
    }};
  }

  private stageVisitItems(db: SqliteDb, userId: string,
    input: { product: 151 | 201 } | { product: 123; x: number; y: number;
      farm?: 'sow' | 'pickup'; current?: () => boolean } | {product:163;mill:OriginalOrchardInventoryScope}) {
    const { product } = input;
    const mill=input.product===163?input.mill:undefined;
    const farm = input.product === 123 ? input.farm : undefined;
    const action = farm === 'sow' ? RoomAction.PLACE_AUTOMATION : farm === 'pickup' ?
      RoomAction.PICKUP_ITEM : product === 123 ? RoomAction.GATHER : RoomAction.CRAFT;
    const session = this.visitLedgers.get(userId);
    const source = this.itemCounts.get(userId);
    const handler = lookupActionHandler(action);
    const fail = (reason: string) => ({ ok: false as const, reason });
    if (db !== this.db || db.connection().isTransactionActive?.() !== true ||
        !session?.connected || this.members.get(userId) !== session || !source ||
        this.status !== RoomStatus.OPEN || !handler ||
        (product !== 151 && product !== 201 && product !== 123 && (product!==163||!mill?.beforeWrite()))) {
      return fail('bench-writer-unavailable');
    }
    const budget = this.consumeActionBudget(userId, action);
    if (budget !== null) return fail('bench-throttled');
    const before = this.exportPlayerLedgers().get(userId);
    if (!before) return fail('bench-bag-unavailable');
    const originalUserTable=()=>{
      const connection=db.connection();
      return connection.get("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='users' AND rootpage>0",[])!==undefined&&
        connection.get("SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE='users' OR tbl_name COLLATE NOCASE='users' LIMIT 1",[])===undefined;
    };
    const currentMillDigest=()=>originalUserTable()?orchardMillLedgerHash(db.connection().get(
      'SELECT inventory_json FROM main.users WHERE id=?',[userId])?.inventory_json):null;
    const sameLots=product===123||mill?this.pinOrchardLots(userId):undefined;
    // A farm draft rewrites the whole ordinary bag. Confirm its complete
    // preimage, including non-wheat items, even if optional lineage is absent.
    const matchesFarmBag=()=>{
      if(product!==123)return true;
      if(!originalUserTable()||!sameLots?.())return false;
      const cold=observePlayerLedger(db,userId);
      return (cold.kind==='canonical-positive'||cold.kind==='canonical-empty')&&cold.ledger.total===before.total&&
        cold.ledger.counts.size===before.counts.size&&[...before.counts].every(([id,n])=>cold.ledger.counts.get(id)===n);
    };
    if(!matchesFarmBag())return fail('wheat-bag-unconfirmed');
    if(mill){
      const original=observePlayerLedger(db,userId);
      if(original.kind!=='canonical-positive'||before.counts.get(123)!==mill.load.wheatBefore||
         original.ledger.total!==before.total||original.ledger.counts.size!==before.counts.size||
         [...original.ledger.counts].some(([id,n])=>before.counts.get(id)!==n)||
         currentMillDigest()!==mill.load.bagBefore||!mill.beforeWrite())return fail('original-mill-bag-unconfirmed');
    }
    const counts = new Map(before.counts);
    const sources = new Set<string>();
    const accepted: InventoryOp[] = [];
    const scope: CraftInventoryScope = { persisted: undefined };
    const payload = input.product === 123 && farm !== 'pickup'
      ? { x: input.x, y: input.y, ...(farm === 'sow' ? { itemId: product } : {}) } : { itemId: product };
    let sowHost: WorldSaveHost | null = null;
    const native = this.actionContextFor(userId, action, payload, scope);
    let reserved = false;
    let gathered = 0;
    if (input.product === 123) {
      scope.persisted = this.readCraftBaseline(userId);
      const mat = native.materialsOf();
      if (scope.persisted == null || !mat) return fail('missing-wheat-baseline');
      // A full bag is a normal refusal, not an attempted inventory violation.
      if (farm !== 'sow' && this.wouldOverflowCraft(userId, [], farm === 'pickup' ? 2 : 1, scope.persisted) !== false)
        return fail('wheat-capacity-unavailable');
      // The installed high bank has no native fixtures at this plot. Only
      // reserve its actual natural #123. No world writes, drops or events here.
      const unsupported = (): never => { throw Error('Unexpected wheat operation'); };
      if (farm === 'sow') {
        if (!native.host || !input.current?.()) return fail('wheat-field-unavailable');
        // The registered seed handler checks eligibility and charges the
        // isolated bag. Only reserve the exact cell in its placement callback.
        sowHost = Object.create(native.host, {
          plantCrop: { value: (x: number, y: number, id: number) => {
            const ok = !reserved && x === input.x && y === input.y && id === 123 && input.current?.() === true;
            reserved = ok;
            return { ok, reason: ok ? 'reserved' : 'stale-field' };
          } },
        });
      } else if (farm === 'pickup') {
        const gx = input.x + 0.5, gy = input.y + 0.5;
        // Project only this locked two-grain stack. Other wheat, including
        // an identical drop at the same point, is never available to the draft.
        const pickup: ReturnType<WorldSaveHost['materials']> = {
          placeBlock: unsupported, consumeGroundItem: unsupported, breakBlock: unsupported,
          blockAt: unsupported, dropItem: unsupported,
          groundItemsNear(x, y, radius) {
            const dist = Math.hypot(gx - x, gy - y);
            return gathered < 2 && input.current?.() && dist <= radius ?
              [{ itemId: 123, count: 2 - gathered, x: gx, y: gy, dist }] : [];
          },
          takeGroundItemNear(x, y, id, radius) {
            if (x !== gx || y !== gy || id !== 123 || radius !== 0 || !input.current?.() || gathered >= 2) return false;
            gathered++;
            return true;
          },
        };
        native.materialsOf = () => pickup;
      } else native.materialsOf = () => ({
        placeBlock: unsupported, groundItemsNear: unsupported, consumeGroundItem: unsupported,
        takeGroundItemNear: unsupported,
        blockAt: (x, y) => mat.blockAt(x, y),
        breakBlock(x, y, actor, timing) {
          if (reserved || x !== input.x || y !== input.y || actor !== userId ||
              timing !== 'after-inventory' || mat.blockAt(x, y) !== 123)
            return { ok: false, reason: 'wrong-wheat-origin' };
          reserved = true;
          return { ok: true, objId: 123, gatherMul: 1, recordGatherAfterInventory(n) { gathered = n; } };
        },
        dropItem() { gathered = -1; },
      });
    }
    let total = before.total;
    const ctx: ActionContext = {
      ...native,
      host: sowHost,
      grantItemSource(actor, token) {
        if (actor !== userId) throw Error('Unexpected bench actor');
        sources.add(token);
      },
      revokeItemSource(actor, token) {
        if (actor !== userId) throw Error('Unexpected refund actor');
        sources.delete(token);
      },
      applyInventory: (actor, { ops }) => {
        if (actor !== userId || scope.persisted == null) throw Error('Missing bench baseline');
        const verdict = this.ac.inventory(userId, {
          tick: this.state.meta.tick, ops, allowedSources: sources,
          beforeTotal: scope.persisted + total, beforeByItem: new Map(counts),
          capacity: this.carryCapacityOf(userId),
        });
        if (verdict.violation) this.pendingViolations.push(verdict.violation);
        if (verdict.allowed) for (const op of ops) {
          const next = (counts.get(op.itemId) ?? 0) + op.delta;
          if (!Number.isSafeInteger(next) || next < 0) throw Error('Invalid bench quantity');
          if (next) counts.set(op.itemId, next);
          else counts.delete(op.itemId);
          total += op.delta;
          accepted.push(op);
          if (op.source) sources.delete(op.source);
        }
        return verdict;
      },
    };
    for (let i = 0; i < (farm === 'pickup' ? 2 : 1); i++) {
      const result = handler(ctx);
      if (!result.ok) return fail(result.reason ?? 'visit-action-rejected');
    }
    const made = accepted.filter(op => op.delta > 0);
    const spent = accepted.filter(op => op.delta < 0);
    const produced = made.reduce((sum, op) => sum + op.delta, 0);
    if(mill&&(accepted.length!==2||spent.length!==1||spent[0]?.itemId!==123||spent[0].delta!==-2||
       made.length!==1||made[0]?.itemId!==163||made[0].delta!==1||!made[0].source||produced!==1||
       total!==before.total-1||counts.get(123)!==mill.load.wheatBefore-2||
       counts.get(163)!==(before.counts.get(163)??0)+1||
       [...counts].some(([id,n])=>id!==123&&id!==163&&before.counts.get(id)!==n)||
       [...before.counts].some(([id,n])=>id!==123&&id!==163&&counts.get(id)!==n)))
      return fail('original-mill-recipe-unconfirmed');
    if (farm === 'sow') {
      if (!reserved || accepted.length !== 1 || spent[0]?.itemId !== 123 || spent[0].delta !== -1)
        return fail('wheat-not-sown');
    } else {
      const target = farm === 'pickup' ? 2 : 1;
      if (product === 123 && ((!farm && !reserved) || gathered !== target || accepted.length !== target ||
          made.some(op => op.delta !== 1 || !op.source))) return fail('wheat-not-received');
      if (scope.persisted == null || made.length !== target || made.some(op => op.itemId !== product) ||
          this.wouldOverflowCraft(userId, spent, produced, scope.persisted) !== false)
        return fail('visit-inventory-unconfirmed');
    }
    if (!Number.isSafeInteger(total) || total < 0 || counts.size > PLAYER_LEDGER_ITEM_MAX)
      return fail('visit-inventory-invalid');
    const current = () => {
      if (this.status !== RoomStatus.OPEN || this.visitLedgers.get(userId) !== session ||
          this.members.get(userId) !== session || !session.connected || this.itemCounts.get(userId) !== source ||
          this.inventoryTotals.get(userId) !== before.total || (sameLots&&!sameLots()) || (mill&&!mill.sameLive())) return false;
      for (const [id, n] of source) if (n !== (before.counts.get(id) ?? 0)) return false;
      for (const [id, n] of before.counts) if (source.get(id) !== n) return false;
      return true;
    };
    if (!matchesFarmBag() || !current()) throw Error('Bench seat changed');
    if(mill&&(currentMillDigest()!==mill.load.bagBefore||!mill.beforeWrite()))
      throw Error('Original mill root or input changed');
    const saved = savePlayerLedgers(db, new Map([[userId, { ...before, counts, total }]]), this.clock.nowMs());
    const stored = observePlayerLedger(db, userId);
    if (saved.saved !== 1 || saved.dropped !== 0 ||
        !(stored.kind === 'canonical-positive' || (farm === 'sow' && total === 0 && stored.kind === 'canonical-empty')) ||
        stored.ledger.total !== total || stored.ledger.counts.size !== counts.size ||
        [...counts].some(([id, n]) => stored.ledger.counts.get(id) !== n) || !current()) {
      throw Error('Unconfirmed bench inventory write');
    }
    let millBag:OriginalOrchardMillBag|undefined;
    if(mill){
      const digest=currentMillDigest();
      if(digest===null||digest===mill.load.bagBefore||!mill.beforeWrite())throw Error('Unconfirmed original mill bag');
      millBag=Object.freeze({before:mill.load.bagBefore,after:digest,
        wheatAfter:counts.get(123)!,flourAfter:counts.get(163)!});
    }
    // Called only after the owner has re-read the exact durable action.
    // The same member must still own the original bag. Never apply twice.
    let published = false;
    return {
      ok: true as const, produced,...(millBag?{millBag}:{}),
      consumed: spent.map(op => ({ itemId: op.itemId, quantity: -op.delta })),
      current,
      publish: () => {
        if (published || db.connection().isTransactionActive?.() !== false || !current()) return false;
        if(mill&&(!millBag||currentMillDigest()!==millBag.after||!mill.beforePublish(millBag)||
           currentMillDigest()!==millBag.after||!current()))return false;
        published = true;
        // Only this committed original mill scope may carry J's custody
        // through a paid conversion. Neither a normal CRAFT nor a crop can.
        const reservation = mill ? this.orchardLots.get(source) : undefined;
        this.applyItemCountDelta(userId, accepted);
        this.applyItemTotalDelta(userId, accepted);
        const applied = this.inventoryTotals.get(userId) === total &&
          [...source].every(([id, n]) => n === (counts.get(id) ?? 0)) &&
          [...counts].every(([id, n]) => source.get(id) === n);
        if (applied && reservation) this.orchardLots.set(source, reservation);
        return applied;
      },
    };
  }

  private removeMember(userId: string, s: MemberSession): boolean {
    this.purgeSeat(userId);
    if (s.role === RoomRole.OWNER && this.members.size > 0) {
      /* 房主走了:把 OWNER 传给最早的在线 ADMIN/MEMBER。 */
      const next = [...this.members.values()]
        .filter((m) => m.connected)
        .sort((a, b) => a.joinedAtMs - b.joinedAtMs)[0];
      if (next) next.role = RoomRole.ADMIN;
    }
    this.touch(this.clock.nowMs());
    return true;
  }

  /** Called by the selected owner transport on this exact confirmed physical
   * close. Save the ordinary original reconnect row positively before local
   * transition; the generic disconnect path still has its legacy contract. */
  recordOriginalOrdinaryOwnedPeerDisconnect(actorId:string,expected:MemberSession,sameClosedPeer:()=>boolean):boolean{
    if(this.isOriginalOwn711Room()&&!isActualOriginalOwn711DisconnectInvocation(this,actorId,expected,sameClosedPeer))return false;
    const root=originalOrdinaryPlayWriterRoom(this),pin=this.pinOriginalOrdinaryPlayOwnerMember(actorId,expected),
      own711=this.isOriginalOwn711Room(),retained=own711?this.pinOriginalOwn711RetainedSeat(actorId,expected):null;
    const retainedCurrent=(phase:'idle'|'active',connected=true)=>!own711||retained?.current(phase,connected)===true;
    if(!root||!pin||!sameClosedPeer()||!pin.current('idle')||!retainedCurrent('idle')||
       own711&&this.snapshotFor!==RoomRuntime.prototype.snapshotFor)return false;
    const stamp=this.clock.nowMs();
    if(!Number.isSafeInteger(stamp)||stamp<0||!sameClosedPeer()||!pin.current('idle'))return false;
    const bytes=this.snapshotFor(actorId);
    if(bytes.byteLength===0||!sameClosedPeer()||!pin.current('idle'))return false;
    const {db,raw,writer}=root;
    function readsExactOriginalRow(){
      const row=raw.get('SELECT role,snapshot_blob,last_seen_at FROM main.room_players WHERE room_id=? AND user_id=?',['play',actorId]);
      return row?.role===RoomRole.OWNER&&row.last_seen_at===stamp&&row.snapshot_blob instanceof Uint8Array&&
        Buffer.from(row.snapshot_blob).equals(Buffer.from(bytes));
    }
    try{
      raw.transaction(()=>{
        if(!sameClosedPeer()||!pin.current('active')||!retainedCurrent('active')||saveReconnectSnapshot(db,'play',actorId,bytes,stamp)!==1||
           !readsExactOriginalRow()||!sameClosedPeer()||!pin.current('active')||!retainedCurrent('active'))
          throw Error('Original ordinary reconnect checkpoint not confirmed');
      });
      if(!sameClosedPeer()||!pin.current('idle')||!retainedCurrent('idle')||!readsExactOriginalRow()||!pin.current('idle')){
        writer.holdUnknown();return false;
      }
    }catch{writer.holdUnknown();return false;}
    const assetBag=this.ordinaryStarterReads.get(expected)?.assetBag;
    if(assetBag!==undefined)delete assetBag.travelAtLeave;
    expected.connected=false;
    expected.token=null;
    expected.disconnectedAtMs=stamp;
    this.touch(stamp);
    return pin.current('idle',false)&&retainedCurrent('idle',false);
  }

  /** 掉线:保留席位与快照,记 `disconnectedAtMs`。 */
  disconnect(userId: string): boolean {
    if(this.isOriginalOwnSaltBeaconRoom())return false;
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if(this.isOriginalOwn711Room())return false;
    const s = this.members.get(userId);
    if (!s || !s.connected) return false;
    // The optional leave proof belongs to the original connected seat use.
    const assetBag = this.ordinaryStarterReads.get(s)?.assetBag;
    if (assetBag !== undefined) delete assetBag.travelAtLeave;
    const now = this.clock.nowMs();
    s.connected = false;
    this.swordPending.delete(userId);
    this.swordSource?.writer.custody?.forget(userId);
    s.token = null;
    s.disconnectedAtMs = now;
    // 关房时已尝试终存；迟到的断线仍记为离线，但不再刷新重连快照。
    if (this.status === RoomStatus.CLOSED) {
      this.touch(now);
      return true;
    }
    const snapshot = this.snapshotFor(userId);
    /* ★ WS-FND-322(G35):停机序列里传输层收尾(socket 'close' ⇒ 本方法)可能晚于关库,
       库已关时 `saveReconnectSnapshot` 会抛 `database is not open`。修前这里没有任何兜底,
       只靠 `ws_server` 外面那层 try/catch 吞 ⇒ 房间自己对「关库之后被调用」的行为是抛。
       与 `refreshReconnectSnapshots` 同一口径:席位照常标成掉线,写库失败不抛、只留 `lastReconnectRefresh`。 */
    if (this.db) {
      try {
        saveReconnectSnapshot(this.db, this.id, userId, snapshot, now);
      } catch (e) {
        this.lastReconnectRefresh = {
          reason: 'disconnect',
          refreshed: 0,
          failed: 1,
          error: `重连快照刷新失败(disconnect · ${userId}):${((e as Error)?.message ?? String(e)).slice(0, 120)}`,
        };
      }
    }
    this.touch(now);
    return true;
  }

  /** 心跳:刷新 lastSeen。 */
  heartbeat(userId: string): boolean {
    if(this.isNineRegionRoom())return false;
    const s = this.members.get(userId);
    if (!s) return false;
    s.lastSeenMs = this.clock.nowMs();
    s.connected = true;
    s.disconnectedAtMs = null;
    this.touch(s.lastSeenMs);
    return true;
  }

  /**
   * 把超出宽限期的掉线成员真正移除(在 `tick()` 里驱动)。
   * 返回被清理的 userId 列表。
   */
  reapExpiredDisconnects(): string[] {
    if(this.isNineRegionRoom())return [];
    if(this.isOriginalOwn711Room())return [];
    const now = this.clock.nowMs();
    const gone: string[] = [];
    for (const m of [...this.members.values()]) {
      if (m.connected || m.disconnectedAtMs === null) continue;
      if (now - m.disconnectedAtMs > RECONNECT_GRACE_MS) {
        /* ★ P1-2:与 `leave()` / `join()` 走**同一个** `purgeSeat()` ——
           修前这里少了世界侧那一步(见 `purgeSeat` 的注释)。 */
        this.purgeSeat(m.userId);
        gone.push(m.userId);
      }
    }
    if (gone.length > 0) this.touch(now);
    return gone;
  }

  /* ── 4.2 权限门 ── */

  /** 权限裁决。越权返回 false 且**不产生副作用**。 */
  authorize(userId: string, action: RoomAction): { allowed: boolean; reason?: string; role?: RoomRole } {
    if(this.isNineRegionRoom())return {allowed:false,reason:'九区同档仅接已核当前工作'};
    const m = this.members.get(userId);
    if (!m || !m.connected) return { allowed: false, reason: '不在房间内' };
    const role = m.role;
    if (!can(role, action)) {
      return { allowed: false, reason: `角色 ${role} 无权执行 ${action}`, role };
    }
    return { allowed: true, role };
  }

  setMemberRole(actorId: string, targetId: string, role: RoomRole): { ok: boolean; reason?: string } {
    if(this.isOriginalOwnSaltBeaconRoom())return {ok:false,reason:'潮盐本人私档没有普通角色变更'};
    if(this.isOriginalArchiveCaseRelayRoom())return {ok:false,reason:'回页本人私档不接普通操作'};
    if(this.isOriginalOwnCloudEmptyKitRoom())return {ok:false,reason:'云缆本人私档没有普通角色变更'};
    if(this.isDawnTwoWaterlinesRoom())return {ok:false,reason:'晨曦双水线没有普通角色变更'};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {ok:false,reason:'四区本人主线没有普通角色变更'};
    if(this.isSugarOwnLocalRoom())return {ok:false,reason:'糖汐滩本人私档没有普通角色变更'};
    if(this.isOriginalOwnNightRackShiftRoom())return {ok:false,reason:'夜窑本人私档没有普通角色变更'};
    if(this.isOriginalWindShiftOrderRoom())return {ok:false,reason:'绯樱本人私档没有普通角色变更'};
    const gate = this.authorize(actorId, RoomAction.SET_MEMBER_ROLE);
    if (!gate.allowed) return { ok: false, reason: gate.reason };
    const target = this.members.get(targetId);
    if (!target) return { ok: false, reason: '目标不在房间内' };
    if (targetId === this.ownerId) return { ok: false, reason: '不能改房主角色' };
    if (role === RoomRole.OWNER) return { ok: false, reason: '不能把他人提升为房主' };
    /* ADMIN 不能互相降级,防止管理权互斗。 */
    if (gate.role === RoomRole.ADMIN && target.role === RoomRole.ADMIN) {
      return { ok: false, reason: 'ADMIN 不能修改其它 ADMIN' };
    }
    target.role = role;
    this.touch(this.clock.nowMs());
    if (this.db) upsertRoomPlayer(this.db, this.id, targetId, role, this.clock.nowMs());
    return { ok: true };
  }

  kick(actorId: string, targetId: string): { ok: boolean; reason?: string } {
    const gate = this.authorize(actorId, RoomAction.KICK_MEMBER);
    if (!gate.allowed) return { ok: false, reason: gate.reason };
    if (targetId === this.ownerId) return { ok: false, reason: '不能踢出房主' };
    const target = this.members.get(targetId);
    if (!target) return { ok: false, reason: '目标不在房间内' };
    if (gate.role === RoomRole.ADMIN && target.role === RoomRole.ADMIN) {
      return { ok: false, reason: 'ADMIN 不能踢出 ADMIN' };
    }
    this.leave(targetId);
    return { ok: true };
  }

  setAccess(actorId: string, mode: AccessMode, passwordHash: string | null): { ok: boolean; reason?: string } {
    if(this.isOriginalArchiveCaseRelayRoom())return {ok:false,reason:'回页本人私档不接普通操作'};
    if(this.isOriginalOwnCloudEmptyKitRoom())return {ok:false,reason:'云缆本人私档没有普通入席权限变更'};
    if(this.isDawnTwoWaterlinesRoom())return {ok:false,reason:'晨曦双水线没有普通入席权限变更'};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {ok:false,reason:'四区本人主线没有普通入席权限变更'};
    if(this.isSugarOwnLocalRoom())return {ok:false,reason:'糖汐滩本人私档没有普通入席权限变更'};
    if(this.isOriginalOwnNightRackShiftRoom())return {ok:false,reason:'夜窑本人私档没有普通入席权限变更'};
    if(this.isOriginalWindShiftOrderRoom())return {ok:false,reason:'绯樱本人私档没有普通入席权限变更'};
    const gate = this.authorize(actorId, RoomAction.SET_ROOM_ACCESS);
    if (!gate.allowed) return { ok: false, reason: gate.reason };
    if (mode === AccessMode.PASSWORD && !passwordHash) {
      return { ok: false, reason: '密码房必须提供 hash' };
    }
    if (mode === AccessMode.PUBLIC && passwordHash) {
      return { ok: false, reason: '公开房不得带密码' };
    }
    this.accessMode = mode;
    this.passwordHash = passwordHash;
    this.touch(this.clock.nowMs());
    return { ok: true };
  }

  setPartyModeBy(actorId: string, mode: PartyMode): { ok: boolean; reason?: string } {
    if(this.isOriginalArchiveCaseRelayRoom())return {ok:false,reason:'回页本人私档不接普通操作'};
    if(this.isOriginalOwnCloudEmptyKitRoom())return {ok:false,reason:'云缆本人私档没有派对模式'};
    if(this.isDawnTwoWaterlinesRoom())return {ok:false,reason:'晨曦双水线没有派对模式'};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {ok:false,reason:'四区本人主线没有派对模式'};
    if(this.isSugarOwnLocalRoom())return {ok:false,reason:'糖汐滩本人私档没有派对模式'};
    if(this.isOriginalOwnNightRackShiftRoom())return {ok:false,reason:'夜窑本人私档没有派对模式'};
    if(this.isOriginalWindShiftOrderRoom())return {ok:false,reason:'绯樱本人私档没有派对模式'};
    const gate = this.authorize(actorId, RoomAction.SET_PARTY_MODE);
    if (!gate.allowed) return { ok: false, reason: gate.reason };
    /* ★ 单一存储:只写线快照的枚举下标(值表顺序 = `Object.values(PartyMode)`,
       `get partyMode()` 用同一张表还原)。修前这里还并写 `this.partyMode = mode`,
       于是同一事实有两份状态、其中一份没有生产读者(见 partyMode 的 docblock)。 */
    this.state.meta.partyMode = Object.values(PartyMode).indexOf(mode);
    /* ★ 第六轮:选完模式**立刻**把 HUD 三字段对齐一次(不等下一帧)——
       否则 `SET_PARTY_MODE` 与「下一帧 step」之间,客户端会看到「已选模式但
       计时/比分还是全 0」的一帧。没有赛局记录时 `syncPartyHud` 如实写 0。 */
    this.syncPartyHud();
    this.touch(this.clock.nowMs());
    if (this.db) setPartyMode(this.db, this.id, mode, this.clock.nowMs());
    return { ok: true };
  }

  /**
   * 派对 HUD 的**唯一写口**:`state.meta.partyTimer` / `scoreA` / `scoreB`。
   *
   * ## 为什么需要它(第六轮 P1:「有字段、无写点」)
   * `shared/types/wire.ts` 的 `ROOM_FIELD_TABLE` bit 2..4 声明了这三个字段,
   * 客户端 `client/src/ui/party_hud.ts` 也在读(`partyHudOf`,经
   * `three/ui_binding.ts` 画到 HUD 上)—— 但**生产侧一个写点都没有**:
   * 实测它们只出现在 `schema.ts` / `schema.colyseus.ts` 的默认值里。
   * ⇒ 表现是「派对在跑,客户端恒显示 剩余 0s / 红 0 : 0 蓝」,而这**不报错**。
   *
  * ## 两个数字各自的**已有**权威(不新造第三份状态)
  * ```
  * 计时:**世界钟**(`host.simSeconds`,判定用的同一个数)+ 本房在「第一次看见
  *       RUNNING」那一帧记下的世界钟锚点(`partyHudAnchor`);总时长取
  *       `shared/constants/bosses.ts::PARTY_MODES`(`party/modes.ts` 建运行时
  *        用的也是这张表,故两边同源)
  * 比分:同一份记录的 `scores`(按玩家 id),队伍归属问世界 `partyTeamOf`
  * ```
  * ★ WS-FND-174(**时基**):倒计时必须与**判定**同源 —— 模式相位走世界钟
  * (`party/modes.ts` 的 `modeElapsedSec`)、打盹回血也走世界钟(`social/afk.ts`
  * 的 `tickAfk` 收到的 `nowSec`)。修前这里用 `clock.nowMs()`(墙钟)算 elapsed:
  * 名义 20Hz 下两者恰好对上,而真实帧率低于名义值(实测 ~16Hz)时墙钟快约 20%
  * ⇒ 180 秒的赛在墙上 180 秒就显示「剩余 0」,世界却还剩 37 秒
  * (「HUD 归零」比「结算」早 37 秒,而**不报错**)。现在 HUD 的剩余秒数逐帧
  * 等于判定的剩余秒数(`worldSecondsOf` 读出的是世界钟的慢帧网格值)。
  * ⚠️ 房间仍然**不**自己跑一份对局时钟:锚点只是「第一次看见 RUNNING 那一刻的
  * 世界钟读数」,判断与推进都在世界侧(那是唯一真值)。
  *
  * ## 五个分支都**如实**写值(不是缺失静默)
  * 1 房间没有赛局记录(`START_PARTY` 从没开过)⇒ 三个字段全 0;
  * 2 赛局已 `SETTLED` ⇒ 剩余秒数归 0(比分保留:名次已定格,清掉会让 HUD 闪成 0:0);
  * 3 世界没有 `partyTeamOf`(老宿主)⇒ 分不出红/蓝 ⇒ 比分 0,不按加入顺序编;
  * 4 模式不在 `PARTY_MODES`(契约外取值)⇒ 总时长 0 ⇒ 剩余 0;
  * 5 **没有世界钟读数**(`worldSecondsOf` ⇒ `null`:手写 host 假件 / 老宿主)
  *   ⇒ 剩余停在**本局总时长**并计数(`partyHudNoClockFrames`)—— 不猜,也**不**
  *   退回墙钟(退回墙钟就是本缺陷本身)。
   *
   * ## 幂等与代价
   * 只写**值有变化**的字段(与 `syncLevelProjections` 同一取舍):32Hz 每帧写一遍值
   * 本身不贵,但逐帧把同一个值写回快照会让差量编码器看见「每帧都变」——
   * 那是真的多余。故三个字段各自比较后赋值。
   */
  private syncPartyHud(): void {
    const snap = partyStateOf(this.id);
    let remainSec = 0;
    let scoreA = 0;
    let scoreB = 0;
    if (snap !== null) {
      /* 世界源只取一次:倒计时(世界钟)与比分(队伍归属)读的是同一个宿主。 */
      const host = this.worldSaveHost;
      const cfg = PARTY_MODES.find((m) => m.key === snap.mode);
      const totalSec = cfg === undefined ? 0 : cfg.buildSec + cfg.raceSec;
      if (snap.state === PartyPhase.RUNNING) {
        /* ★ WS-FND-174:剩余 = 总时长 − **世界钟**流逝(判定用的那一个数)。
           `startedAtMs` 只当本局的**身份标签**(换局时重取锚点),不当时间用。 */
        const nowSec = worldSecondsOf(host);
        if (nowSec === null) {
          /* 没有世界钟 ⇒ 不猜、也不退回墙钟:停在总时长 + 计数(分支 5)。 */
          this.partyHudAnchor = null;
          this.partyHudNoClockFrames += 1;
          remainSec = totalSec;
        } else {
          if (this.partyHudAnchor === null || this.partyHudAnchor.tag !== snap.startedAtMs) {
            this.partyHudAnchor = { tag: snap.startedAtMs, sec: nowSec };
          }
          const elapsedSec = Math.max(0, nowSec - this.partyHudAnchor.sec);
          /* `ceil` 而不是 `round`:`round` 会让「还剩 0.05 秒」显示成 0
             ⇒ HUD 比判定**早一帧**归零。再夹到 `[0, totalSec]`:世界钟回退
             (如 `RESET_WORLD` 换代后帧号归零)时剩余不会超过本局总时长。 */
          remainSec = Math.min(totalSec, Math.max(0, Math.ceil(totalSec - elapsedSec)));
        }
      } else {
        /* 本局不在跑(已结算 / 没开局)⇒ 锚点作废,下一局重新取。 */
        this.partyHudAnchor = null;
      }
      /* 队伍的权威在世界侧(435 旗)。没有这个读口 ⇒ 比分 0,不猜。 */
      const teamOf = host === null ? undefined : host.partyTeamOf;
      if (teamOf !== undefined) {
        for (const [userId, score] of snap.scores) {
          const team = teamOf.call(host, userId);
          if (team === 'RED') scoreA += score;
          else if (team === 'BLUE') scoreB += score;
        }
      }
    } else {
      /* 没有赛局记录 ⇒ 锚点作废(否则下一局会拿上一局的锚点算剩余)。 */
      this.partyHudAnchor = null;
    }
    /* `partyTimer` 是 POS(i32×1024)载秒数、`scoreA/B` 是 U16 ⇒ 逐字段夹到值域内:
       负剩余与溢出都会让编码器写出垃圾,而那是静默的(剩余那一路已在上面夹过
       一轮,这里的 `MAX_PARTY_TIMER_SEC` 是字段值域的最后一道)。 */
    const timer = Math.min(MAX_PARTY_TIMER_SEC, Math.max(0, remainSec));
    if (this.state.meta.partyTimer !== timer) this.state.meta.partyTimer = timer;
    const a = Math.min(65535, Math.max(0, Math.round(scoreA)));
    if (this.state.meta.scoreA !== a) this.state.meta.scoreA = a;
    const b = Math.min(65535, Math.max(0, Math.round(scoreB)));
    if (this.state.meta.scoreB !== b) this.state.meta.scoreB = b;
  }

  /* ── 4.4 动作分派(RoomAction 的**执行层**)── */

  /** Single synchronous native WS request; all economics still use ordinary BUY_ITEM dispatch and budget. */
  dispatchWsStorefront(actorId: string, request: StorefrontRequest, ownsSocket: () => boolean): ActionOutcome {
    if(this.isOriginalArchiveCaseRelayRoom())return {ok:false,kind:'INVALID',reason:'回页本人私档不接普通操作'};
    if(this.isOriginalOwnCloudEmptyKitRoom())return {ok:false,kind:'INVALID',reason:'云缆本人空检具不接普通用料与交易'};
    if(this.isDawnTwoWaterlinesRoom())return {ok:false,kind:'INVALID',reason:'晨曦双水线不接普通用料与交易'};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {ok:false,kind:'INVALID',reason:'四区本人主线不接普通用料与交易'};
    if(this.isSugarOwnLocalRoom())return {ok:false,kind:'INVALID',reason:'糖汐滩本人地方链不接普通用料与交易'};
    if(this.isOriginalOwnNightRackShiftRoom())return {ok:false,kind:'INVALID',reason:'夜窑本人空箱交班不接普通用料与交易'};
    if(this.isOriginalWindShiftOrderRoom())return {ok:false,kind:'INVALID',reason:'绯樱本人原班单不接普通用料与交易'};
    if(this.isOriginalOwn711Room())return {ok:false,kind:'INVALID',reason:'原本人木剑私档未授权商店'};
    const db = this.db, host = this.worldSaveHost, member = this.members.get(actorId);
    const player = this.state.players.find(p => p.id === actorId);
    if (!(db instanceof SqliteDb) || host === null ||
      typeof host.readMerchantCounter !== 'function' || typeof host.buyAtMerchantCounter !== 'function') {
      return { ok: false, kind: 'NOT_IMPLEMENTED', reason: '此房间没有正式货架' };
    }
    if (this.status !== RoomStatus.OPEN) return { ok: false, kind: 'ROOM_CLOSED', reason: '房间未开放' };
    let inCall = true;
    const current = (): boolean =>
      inCall && member !== undefined && member.connected && this.members.get(actorId) === member &&
      player !== undefined && this.state.players.includes(player) && this.state.roomId === this.id &&
      this.db === db && this.worldSaveHost === host && this.status === RoomStatus.OPEN && ownsSocket();
    if (!current()) return { ok: false, kind: 'PERMISSION', reason: '当前摊位席位已变更' };
    const payload: ActionPayload = { storefront: request };
    this.storefrontAdmissions.set(payload, { actorId, current });
    try {
      return this.dispatchAction(actorId, RoomAction.BUY_ITEM, payload);
    } finally {
      inCall = false;
      this.storefrontAdmissions.delete(payload);
    }
  }

  /**
   * 把 `authorize()` 的「许可」变成「执行 + 回执」—— **查注册表**,把活交给该动作自己的模块。
   *
   * ## 结构(2026-11-15 拆分:一个动作一支处理器 + 一张表)
   *
   * ```
   * actions/action_table.ts 22 项归属表(`Record<RoomAction, ActionHandler>` ⇒ 编译期完整)
   * actions/admin.ts        SET_MEMBER_ROLE / KICK_MEMBER / SET_ROOM_ACCESS /
   *                         SET_PARTY_MODE / CLOSE_ROOM
   * actions/material.ts     PLACE_BLOCK / BREAK_BLOCK / DROP_ITEM / PICKUP_ITEM
   * actions/<action>.ts     其余 13 个各占一个模块(接线只改那一个文件 ⇒ 可并行)
   * ```
   * ⇒ 本方法只剩三步:**查表** → 没登记就 `NOT_IMPLEMENTED` → 调处理器。
   *   处理器拿到的是 `ActionContext`(见 `actions/types.ts`),**不是** `RoomRuntime`:
   *   它们碰不到私有态,也不会在这里长出第二份权限判定。
   *
   * ⚠️ 拆分是**纯重构**:回执的字面内容(`kind` / `reason` 文本 / `effect` 字段名)
   *   一个字节都没变 —— 那是 `tests/WS-07`(ACT 系列)/ `WS-FND-18` / `WS-FND-20` /
   *   `WS-FND-21` 钉着的东西。
   *
   * ## 此前的问题(实测,2026-11-14)—— 换结构不动这些结论
   *
   * `room.colyseus.ts` 的 `action` 报文 handler 原本只有一句:
   * ```
   * authorize(...) ⇒ !allowed ⇒ client.send('reject', ...)
   * ```
   * ⇒ `allowed === true` 时**零执行、零回执、零日志**(成功分支为空)。
   * 于是 22 个 `RoomAction` 长期处于「授权存在、执行不存在」的状态,
   * 而**失败是静默的** —— 玩家按了没反应,没有任何一处能看出原因。
   *
   * ## 为什么处理器**不**自己判权限(这是刻意的分工)
   *
   * 4 个管理动作的宿主方法(`setMemberRole` / `kick` / `setAccess` / `setPartyModeBy`)
   * **各自第一行就是 `authorize(...)`**。处理器若再判一次,就长出**第二份权限实现**
   * —— 本仓 1 号病根(陷阱 31/41)。⇒ 宿主方法自带闸的,直接调它,再把返回值翻译成回执。
   *
   * ⚠️ 唯一的例外是 `CLOSE_ROOM`:`close()` 是**生命周期方法**,还被 `onDispose` 与
   *   `reapEvictions` 调用 ⇒ 它**不能**自带权限闸,闸必须写在 `actions/admin.ts` 里。
   *   这个不对称是**刻意的**,不是遗漏。
   *
   * ## 未实现的动作**显式**返回 `NOT_IMPLEMENTED`
   *
   * 静默成功正是要消灭的东西。若对未实现的动作返回 `ok: true`,客户端会以为动作生效了,
   * **而门禁一条都红不了**(它只查「成功分支是否为空」)。⇒ 回 `ok: false` +
   * `kind: 'NOT_IMPLEMENTED'` ⇒ 它**可被断言**:「发 `PLACE_BLOCK` ⇒ 必须是 NOT_IMPLEMENTED」。
   * 将来谁把它接上,那条断言会**按设计变红**,提醒同时更新 `verify.ts` 的
   * `VERDICT_HANDLER_KNOWN` 登记。★ 本仓既有手法:把"未做项"钉成一条会红的断言,
   * 而不是留一句注释。
   */
  dispatchAction(actorId: string, action: RoomAction, payload: ActionPayload = {}): ActionOutcome {
    if(this.isOriginalOwnSaltBeaconRoom())return {ok:false,kind:'INVALID',reason:'潮盐本人私档不接普通玩法动作'};
    if(this.isOriginalArchiveCaseRelayRoom())return {ok:false,kind:'INVALID',reason:'回页本人私档不接普通操作'};
    if(this.isOriginalOwnCloudEmptyKitRoom())return {ok:false,kind:'INVALID',reason:'云缆本人私档不接普通玩法动作'};
    if(this.isDawnTwoWaterlinesRoom())return {ok:false,kind:'INVALID',reason:'晨曦双水线不接普通玩法动作'};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {ok:false,kind:'INVALID',reason:'四区本人主线不接普通玩法动作'};
    if(this.isSugarOwnLocalRoom())return {ok:false,kind:'INVALID',reason:'糖汐滩本人私档不接普通玩法动作'};
    if(this.isOriginalOwnNightRackShiftRoom())return {ok:false,kind:'INVALID',reason:'夜窑本人私档不接普通玩法动作'};
    if(this.isOriginalWindShiftOrderRoom())return {ok:false,kind:'INVALID',reason:'绯樱本人私档不接普通玩法动作'};
    if(this.isOriginalOwn711Room())return {ok:false,kind:'INVALID',reason:'原本人 #711 当前未开放其它普通动作'};
    if(!originalOrdinaryPlayFrameMayAdvance(this))return {ok:false,kind:'INVALID',reason:'当前存档结果待核，不要重做'};
    if(this.nativeBountyOwnColdHeld(actorId))return {ok:false,kind:'INVALID',reason:'本人悬赏付款结果待核，不要重做'};
    const townStorageRoute=action===RoomAction.USE_OWN_CHEST&&this.originalTownStorageRoute(payload);
    if(this.nativeTownStorageHeld(actorId)&&!townStorageRoute)
      return {ok:false,kind:'INVALID',reason:'本人仓储结果待核，不要重做'};
    /* ★ WS-FND-135(P2):**单帧动作预算** —— 修前 `MAX_ACTIONS_PER_TICK` 在全仓
       只有一处声明(以及注释里的引用),**没有任何执行点**:一帧内多连接连发
       多少条动作就执行多少条,没有兜底。这里把它变成真正的闸:
       ```
       预算耗尽 ⇒ 拒(ok:false / kind:'THROTTLED')+ 计数 + 留明细
       ```
       · 归零点是**帧边界**(`step()` 里 `meta.tick += 1`)—— 判据取 `meta.tick`,
         不取系统时钟(与 `ac.tick` 的服务端时钟同一纪律:世界推进坐什么钟,
         预算就坐什么钟);
       · 拒绝时**不查表、不执行、不写状态**:被拒的动作零副作用,回执写明是预算
         而不是权限/参数(否则「动作被吞」会被读成「动作非法」);
       · 记录 `actionsThrottled` / `throttledActions` ⇒ 被拒**可观测**,不是静默丢弃。

       ══════════ ★ P1(2026-11-21)三条修点 ══════════
       实测(16 人房):一个客户端灌满整房那 64 格之后,同帧其余人的动作**全灭**,
       而且被拒回执写的是 `INVALID`(读的人只会以为是自己的参数错了)。
       ```text
       1 查表**先于**扣格 —— 报文里不存在的动作名只花一次 Map 查找,不再吃预算;
       2 预算分两层:整房上限 + **每玩家份额**(见 `consumeActionBudget`)⇒
         一个人只能耗掉自己那一份,别人那一份还在;
       3 超预算回 `THROTTLED` 这一**独立档位**,不复用 `INVALID`(见 `ActionOutcome.kind`)。
       ``` */
    const handler = lookupActionHandler(action);
    /* 没登记 ⇒ 报文里是个**不存在的动作名**(`tests/WS-FND-21` FND21-3 发的就是
       `NO_SUCH_ACTION_NAME`)。理由文本与拆分前那个 `default:` 分支**逐字相同**
       (唯一出处:`actions/not-implemented.ts`)。
       ★ 这一步在**扣格之前**:垃圾动作(查不到处理器)不该花掉任何人(包括别人)的预算。 */
    if (handler === undefined) return notImplemented(action);
    const overBudget = this.consumeActionBudget(actorId, action);
    if (overBudget !== null) return { ok:false, kind:'THROTTLED', reason:overBudget,
      ...(action===RoomAction.CRAFT&&originalToastRelightTagged(payload)
        ? {effect:originalToastRelightAck(payload)} : {}) };
    /* ★ WS-FND-309:NPC_TALK 入口闸 —— 入场时差事账没读回来的玩家(`questUnread`),搭话前先重试一次读回。
       为什么要有:WS-FND-304 保住了**库里**的账,但读失败的那一局内进程内差事账是空的,
       此时放行搭话会走 available → accepted → completed,一次性谢礼(130)被重领,与存档无关。
       重试成功(标记已清,库里的账已并入进程内账)⇒ 继续走处理器,按读回后的账处理;
       重试仍失败 ⇒ 拒绝本次搭话(零副作用:不接取、不交付、不发谢礼、不记违规),不放行。
       代价:读库故障期间该玩家无法接 / 交固定差事;背包 / 采集 / 合成 / 战斗等其它动作不受影响。
       判的是**标记还在不在**,不看 `restorePlayerQuests` 的返回值(它成功读回 0 条也是成功)。
       只在 NPC_TALK 到达时判,且排在预算扣减之后:无标记玩家只多一次 Set 查询,其它动作不进这个分支,
       不在 tick / 慢帧里调。回执用 `INVALID` + 人话 `reason`:客户端状态条显示成「与 NPC 说话 ✗ <reason>」,不是静默。
       ★ WS-FND-430 收窄:闸只拦「目标居民有差事」的搭话(目标取自 `payload.npcId`,判据见 `npcHasQuestFor`,证明不了就当有)。
       没有差事的居民只闲聊:处理器那条路径不读写差事账、不发谢礼、不扣料、不记违规,放行后背包 / 账本 / 违规计数与搭话前逐字相同,
       所以读库故障那一局里玩家仍能和他们说话;放行路径不调 `restorePlayerQuests`,标记原样保留(清标记只由一次成功的读回来做)。 */
    if (action === RoomAction.NPC_TALK && this.questUnread.has(actorId)) {
      if (this.npcHasQuestFor(payload.npcId)) {
        this.restorePlayerQuests(actorId);
        if (this.questUnread.has(actorId)) return { ok: false, kind: 'INVALID', reason: '账本暂时读不出来,稍后再试' };
      }
    }
    // Existing action lookup and per-user/room budget have already passed.
    // No selected fixed alias or new envelope may use the old container Map;
    // private exact receipt must not be cloned by a generic party notice.
    if(townStorageRoute)return this.originalTownStorageAction(actorId,payload);
    const townReturn = action === RoomAction.NPC_TALK && handler === npcTalk
      ? this.captureOwnFinaleTownTalk(actorId, payload.npcId) : undefined;
    const playerPlaced = action === RoomAction.PLACE_BLOCK && handler === placeBlock
      ? this.captureOriginalNearNpcPlayerPlacement(actorId, payload) : undefined;
    const terrainReset = action === RoomAction.RESET_WORLD ? this.originalOrdinaryTerrainRoomMount() : null;
    const terrainBefore = terrainReset?.host.grid;
    const outcome = action === RoomAction.CRAFT ? (() => {
      const inventory: CraftInventoryScope = { persisted: undefined };
      try {
        return handler(this.actionContextFor(actorId, action, payload, inventory));
      } finally {
        inventory.persisted = null;
      }
    })() : handler(this.actionContextFor(actorId, action, payload));
    playerPlaced?.(outcome);
    /* ★ WS-FND-123(P1-2):记账建好之后,把**赛局**也开起来。
       `START_PARTY` 的处理器只写 `PartyRecord`,世界的 contest 必须由这条钩子开
       —— 否则账本在、比分永远是 0(`addScore` 有账可记但没有对局事件)。 */
    if (outcome.ok && action === RoomAction.START_PARTY) this.startWorldPartyRun(actorId);
    /* ★ WS-FND-131(P2):世界**换代** ⇒ 玩家睡眠登记一并换代。
       `actions/sleep.ts` 的 `SLEEPERS[roomId][playerId]` 原无世代维 ⇒ 重置世界后
       `beginSleep` 仍可能把**上一世代**的窗口原样返回(「刚上床就已睡了一半」)。
       换代点是**唯一**的:RESET_WORLD 成功这一刻(与 `startWorldPartyRun` 同一位置)。 */
    if (outcome.ok && action === RoomAction.RESET_WORLD) bumpSleepGeneration(this.id);
    /* ★ owner 裁定「重置即存」(2026-11-20):`RESET_WORLD` 成功 ⇒ **立刻**落一次盘。
       为什么不能等周期:重置之后世界里所有刚体/血量/生物 mem 都换了一代,
       若在下一个周期到点之前进程退出,库里留着的是**旧世代**的状态,而回执
       已经告诉玩家「世界换了」—— 那正是「回执与存档两份真值」的形态。
       ⚠️ 只存**新世界**(旧世界由宿主的 `resetWorld` 走归档,见 D-06);
          本行不碰归档,也不改 DDL。 */
    if (outcome.ok && action === RoomAction.RESET_WORLD) {
      const saved = this.saveWorldNow('reset');
      if (terrainReset !== null && terrainBefore !== undefined) {
        try {
          const { host, db, checkSavedTerrain } = terrainReset;
          if (this.originalOrdinaryTerrainRoomMount() === terrainReset &&
              sameNativeWorldMethod(host, 'confirmOriginalOrdinaryTerrainReset')) {
            const after = host.grid;
            const ready = db === null || (saved && sameNativeWorldMethod(host, 'saveToDb') &&
              checkSavedTerrain?.(after) === true);
            if (this.originalOrdinaryTerrainRoomMount() === terrainReset && host.grid === after)
              nativeWorldOriginalMethod('confirmOriginalOrdinaryTerrainReset')
                .call(host, db, terrainBefore, ready ? after : null);
          }
        } catch { /* A missing terrain proof never changes the original reset result. */ }
      }
    }
    /* ★ WS-FND-123(P1-4/P1-5):回执出口。只在**成功**回执上加新键,
       失败回执的形状一个字节都不动(既有断言不受影响)。 */
    // Private storefront replies leave room-wide notices for the next ordinary action receipt.
    if (action === RoomAction.BUY_ITEM && this.storefrontAdmissions.get(payload)?.actorId === actorId) return outcome;
    const meeting=outcome.ok&&outcome.kind==='OK'?townReturn?.(outcome.effect):undefined;
    if(meeting){
      const effect=outcome.effect,line=effect?.line;
      // Keep the existing story line and any active turn-in, goods or quest.
      // The existing NPC HUD also shows this actual diary result on idle talk.
      const diary=meeting.saved?'你的返镇纪要已经存好。':'见面已记下，纪要还没有确认存好。';
      return this.withPartyReceipt({...outcome,effect:{...effect,
        ...(meeting.seenNow?{ownFinaleTownReturn:true}:{}),
        ownFinaleTownRecord:meeting.saved?'recorded':'seen-only',
        ...(effect?.questId===undefined&&typeof line==='string'?{line:line+' '+diary}:{})}});
    }
    // A private fire receipt cannot consume or expose an unrelated party notice.
    if (action===RoomAction.CRAFT&&originalToastRelightTagged(payload)) return outcome;
    return outcome.ok ? this.withPartyReceipt(outcome) : outcome;
  }

  /** Observe only this already authorized, successful original physical
   * placement. The transient world watch has no actor/owner or action grant. */
  private captureOriginalNearNpcPlayerPlacement(actorId:string,payload:ActionPayload):
      ((outcome:ActionOutcome)=>void)|undefined{
    try{
      const native=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
      const {x,y,itemId}=payload;
      if(!native||this.id!=='play'||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         isV1SwordNativeDb(native.db)||seat?.connected!==true||seat.userId!==actorId||generation===undefined||
         typeof x!=='number'||!Number.isFinite(x)||typeof y!=='number'||!Number.isFinite(y)||
         typeof itemId!=='number'||!Number.isSafeInteger(itemId)||!this.authorize(actorId,RoomAction.PLACE_BLOCK).allowed)return undefined;
      const {host,db}=native,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics,
        projection=this.playerState(actorId),body=physics.bodies.get(actorId),role=seat.role;
      if(!body||body.id!==actorId||projection?.id!==actorId||![body.x,body.y,body.z].every(Number.isFinite)||
         Object.getPrototypeOf(db)!==SqliteDb.prototype||(db as SqliteDb).connection!==SqliteDb.prototype.connection|| // 前面的类型守卫把 db 收窄成了 never,这里只补类型
         !hasExactNativeWorldPrototype(host)||!sameNativeWorldMethod(host,'materials')||
         !sameNativeWorldMethod(host,'placeBlock')||!sameNativeWorldMethod(host,'setCell')||
         !sameNativeWorldMethod(host,'captureOriginalNearNpcPlayerPlacement'))return undefined;
      const raw=SqliteDb.prototype.connection.call(db),pose={x:body.x,y:body.y,z:body.z};
      const current=()=>nativeV1PickupRooms.get(this)===native&&this.db===db&&this.worldSaveHost===host&&
        this.id===state.roomId&&host.roomId===this.id&&this.state===state&&this.status===RoomStatus.OPEN&&
        this.swordSource===null&&originalOrdinaryPlayWriterRoom(this)===null&&hasOrdinaryV1NpcLedgerScope(state,host)&&
        hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&raw.isTransactionActive?.()===false&&
        readOriginalNodeSqliteNativeTransactionActive(raw)===false&&SqliteDb.prototype.connection.call(db)===raw&&
        !host.ordinaryAssetCommitUnknownFor(db,this.id)&&state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&host.physics===physics&&
        sameNativeWorldMethod(host,'materials')&&host.materials()===host&&sameNativeWorldMethod(host,'placeBlock')&&
        sameNativeWorldMethod(host,'setCell')&&this.members.get(actorId)===seat&&seat.userId===actorId&&seat.connected&&
        seat.role===role&&this.memberPresence(seat)===MemberPresence.ACTIVE&&this.memberGens.get(actorId)===generation&&
        this.playerState(actorId)===projection&&physics.bodies.get(actorId)===body&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
        !this.visitLedgers.has(actorId);
      if(!current())return undefined;
      const capture=host.captureOriginalNearNpcPlayerPlacement(actorId,x,y,itemId);
      if(capture===undefined||!current())return undefined;
      return outcome=>{
        try{
          const e=outcome.effect;
          if(outcome.ok&&outcome.kind==='OK'&&e?.x===x&&e.y===y&&e.itemId===itemId&&current())capture();
        }catch{ /* Observation cannot change an original placement outcome. */ }
      };
    }catch{return undefined;}
  }

  private ordinaryFinaleTownRoot(): OrdinaryFinaleTownPin | undefined {
    const root = ordinaryFinaleTownRooms.get(this);
    return root !== undefined && this.db === root.db && this.worldSaveHost === root.host &&
      this.state.roomId === this.id && root.host.roomId === this.id &&
      sameNativeWorldMethod(root.host,'saveToDb') ? root : undefined;
  }

  private captureOwnFinaleTownTalk(actorId: string, npcId: ActionPayload['npcId']):
      ((effect: ActionOutcome['effect']) => Readonly<{seenNow:boolean;saved:boolean}>|undefined) | undefined {
    const stage: OrdinaryFinaleTownStage | undefined =
      npcId === 'npc_lighthouse' ? 'origin' : npcId === 'npc_painter' ? 'return' : undefined;
    const root = this.ordinaryFinaleTownRoot();
    if (stage === undefined || root === undefined ||
        (stage === 'origin' && root.issued.has(actorId))) return undefined;
    const wasFinaleDone = npcTalkLedgerOf(this.id, actorId, this.state).quests[ORDINARY_FINALE_REPORT_ID] === 'completed';
    if (wasFinaleDone !== (stage === 'return')) return undefined;
    const member = this.members.get(actorId), generation = this.memberGens.get(actorId);
    const projection = this.playerState(actorId), physics = root.host.physics, body = physics.bodies.get(actorId);
    if (member?.connected !== true || projection?.id !== actorId || body === undefined || body.id !== actorId ||
        generation === undefined || this.visitLedgers.has(actorId) || this.questUnread.has(actorId) ||
        !Number.isFinite(body.x) || !Number.isFinite(body.y) || !Number.isFinite(body.z)) return undefined;
    const { x, y, z } = body, frame = this.state.meta.tick, worldFrame=root.host.frame;
    const spot = root.sites[stage];
    if (!spot.inRegion(Math.floor(x), Math.floor(y))) return undefined;
    const current = (): boolean => {
      const vitals = root.host.vitalsOf(actorId);
      return this.ordinaryFinaleTownRoot() === root && root.host.grid === root.grid && this.status === RoomStatus.OPEN &&
        this.state.meta.tick === frame && !root.host.ordinaryAssetCommitUnknownFor(root.db, this.id) &&
        this.members.get(actorId) === member && member.userId === actorId &&
        member.connected && this.memberGens.get(actorId) === generation &&
        this.playerState(actorId) === projection && root.host.physics === physics && physics.bodies.get(actorId) === body &&
        body.x === x && body.y === y && body.z === z && vitals !== null && !vitals.downed &&
        Number.isFinite(vitals.hp) && vitals.hp > 0 && !this.visitLedgers.has(actorId) && !this.questUnread.has(actorId);
    };
    if (!current()) return undefined;
    return effect => {
      if (effect === undefined || effect.npcId !== npcId || effect.x !== spot.x || effect.y !== spot.y ||
          npcTalkLedgerOf(this.id, actorId, this.state).quests[ORDINARY_FINALE_REPORT_ID] !== 'completed') return undefined;
      // A report really completes in one talk only after the original reward batch was allowed.
      if (stage === 'origin' && (effect.questId !== ORDINARY_FINALE_REPORT_ID || effect.questKind !== 'report' ||
          effect.questStatus !== 'available' || effect.questNow !== 'completed' || effect.turnedIn !== true ||
          effect.rewardItemId !== 162 || effect.rewardCount !== 2 || root.issued.has(actorId))) return undefined;
      try {
        const conn = root.connection;
        if (!current() || root.db.connection() !== conn || !ordinaryFinaleTownNativeUsers(conn, root.file, false)) return undefined;
        const own = observePlayerLedger(root.db, actorId);
        if ((own.kind !== 'canonical-positive' && own.kind !== 'canonical-empty') || !current() ||
            root.db.connection() !== conn || !ordinaryFinaleTownNativeUsers(conn, root.file, false)) return undefined;
        const quests = own.ledger.quests, fact = ordinaryFinaleTownFactOf(own);
        if (stage === 'origin') {
          // Do not manufacture provenance for previously stored ordinary completions.
          if (quests[ORDINARY_FINALE_REPORT_ID] !== undefined || fact !== undefined) return undefined;
          root.issued.add(actorId);
          return undefined; // The original lighthouse receipt is unchanged.
        }
        if(quests[ORDINARY_FINALE_REPORT_ID]!==2||fact?.roomId!==this.id)return undefined;
        const sameFrame=()=>current()&&root.host.frame===worldFrame;
        if(fact.stage===2){
          if(readOriginalNodeSqliteNativeTransactionActive(conn)!==false)return undefined;
          const version=conn.get('PRAGMA main.data_version',[])?.data_version;
          if(typeof version!=='number'||!Number.isSafeInteger(version)||!sameFrame()||
              SqliteDb.prototype.connection.call(root.db)!==conn||!hasOriginalNodeSqliteAdapter(conn))return undefined;
          const again=observePlayerLedger(root.db,actorId),saved=ordinaryFinaleTownFactOf(again);
          if((again.kind!=='canonical-empty'&&again.kind!=='canonical-positive')||
              again.ledger.quests[ORDINARY_FINALE_REPORT_ID]!==2||saved?.roomId!==this.id||saved.stage!==2||
              conn.get('PRAGMA main.data_version',[])?.data_version!==version||!sameFrame()||
              !ordinaryFinaleTownNativeUsers(conn,root.file,false)||
              readOriginalNodeSqliteNativeTransactionActive(conn)!==false)return undefined;
          return Object.freeze({seenNow:false,saved:true});
        }
        if(root.returned.has(actorId))return undefined; // Never re-submit an uncertain meeting.
        root.returned.add(actorId); // Retain the original periodic save path.
        const saved=this.persistOriginalFinaleTownMeeting(root,actorId,own,sameFrame);
        return Object.freeze({seenNow:true,saved});
      } catch { return undefined; }
    };
  }

  private persistOriginalFinaleTownMeeting(root:OrdinaryFinaleTownPin,actorId:string,
      own:PlayerLedgerObservation,current:()=>boolean):boolean{
    const conn=root.connection,db=root.db;
    const originalDb=()=>Object.getPrototypeOf(db)===SqliteDb.prototype&&
      db.connection===SqliteDb.prototype.connection&&db.update===SqliteDb.prototype.update&&
      db.transaction===SqliteDb.prototype.transaction&&SqliteDb.prototype.connection.call(db)===conn;
    const samePhase=(active:boolean)=>conn.isTransactionActive?.()===active&&
      readOriginalNodeSqliteNativeTransactionActive(conn)===active;
    let mayHaveEntered=false;
    try{
      const at=this.clock.nowMs();
      if(!Number.isSafeInteger(at)||at<0||!current()||!originalDb()||!samePhase(false)||
          !canFenceOriginalOrdinaryNpcJamConnection(conn)||!ordinaryFinaleTownNativeUsers(conn,root.file,false)||
          !samePhase(false))return false;
      const plan=draftOrdinaryFinaleTownColdReturn(own,this.id);
      if(!plan)return false;
      const row=()=>conn.get('SELECT id,inventory_json,updated_at FROM main.users WHERE id=?',[actorId]);
      const initial=row(),version=conn.get('PRAGMA main.data_version',[])?.data_version,
        changes=conn.get('SELECT total_changes() AS n',[])?.n;
      if(initial?.id!==actorId||initial.inventory_json!==plan.before||typeof initial.updated_at!=='number'||
          !Number.isSafeInteger(initial.updated_at)||initial.updated_at>at||typeof version!=='number'||
          !Number.isSafeInteger(version)||typeof changes!=='number'||!Number.isSafeInteger(changes)||
          changes<0||changes>=Number.MAX_SAFE_INTEGER)return false;
      const oldTime=initial.updated_at;
      const same=(inside:boolean,json:string,stamp:number,total:number)=>{
        if(!current()||!originalDb()||!samePhase(inside)||
            !ordinaryFinaleTownNativeUsers(conn,root.file,inside))return false;
        const ownRow=row();
        return ownRow?.id===actorId&&ownRow.inventory_json===json&&ownRow.updated_at===stamp&&
          conn.get('PRAGMA main.data_version',[])?.data_version===version&&
          conn.get('SELECT total_changes() AS n',[])?.n===total&&current()&&
          originalDb()&&samePhase(inside);
      };
      if(!same(false,plan.before,oldTime,changes))return false;
      mayHaveEntered=true;
      db.transaction(()=>{
        if(!same(true,plan.before,oldTime,changes))throw Error('Original V1 diary row changed');
        // Only the already cold snapshot of this one player goes through the
        // original writer. No stale hot bag, neighbours or other warm work.
        const wrote=saveOriginalFinaleTownImmediate(db,conn,root.file,actorId,this.id,plan,at,
          ()=>same(true,plan.before,oldTime,changes));
        if(wrote.saved!==1||wrote.rows!==1||wrote.skipped!==0||wrote.dropped!==0||
            !same(true,plan.after,at,changes+1))throw Error('Original V1 diary was not the only known write');
      });
      return same(false,plan.after,at,changes+1);
    }catch{return false;}
    finally{
      if(mayHaveEntered){
        let idle=false;
        try{idle=SqliteDb.prototype.connection.call(db)===conn&&samePhase(false);}
        catch{/* The native phase is unknown. */}
        if(!idle)fenceOriginalOrdinaryNpcJamConnection(conn);
      }
    }
  }

  /**
   * ★ WS-FND-430:NPC_TALK 入口闸的「目标居民有没有差事」判据 —— 闸只拦答案为 `true` 的搭话。
   *
   * 口径是 fail-closed:返回 `false` 必须**能证明**这位居民没有差事,即 `npcId` 是非空字符串、
   * 在 `activeNpcs()` 里找得到、且他没有 `quest` 字段。缺失 / 非串 / 空串 / 名册里找不到 ⇒ `true`(证明不了就当有,走旧闸:重试一次,仍失败就拒)。
   * 已完成的差事同样算「有差事」:账本没读回来时「已完成」是推出来的,放行会重领一次性谢礼,所以不看账本状态、只看居民身上有没有差事。
   * 名册每次现取(`setActiveNpcs` 可换名册),不缓存成第二份真值;本方法纯读,不碰标记、不读库。
   *
   * ★ L5 已并入故事差事表(`WS-FND-380`):故事居民没有 `NpcDef.quest` 字段(`npc/story_quests.ts` 的说明:新差事放在差事表里,不占「一人一槽」),
   * 只看 `quest` 会把他们全判成「无差事」而放行,把收窄开成漏洞。所以最后那个 `return` 在 `quest` 之外再问差事表
   * (`STORY_QUESTS` 经 `npc/story_wiring.ts#storyTable()` 现取;本文件不直接 import 数据常量,表空 ⇒ 这一项恒为 `false`,与并入前逐字相同)。
   * 必须同时判 `giver` 与 `to`:relay 的收话人 `to` 不是 `giver`,`questsOf` 不收他,但送达与谢礼都落在收话人那一次搭话上。
   * 不要用 `questsOf(...).length > 0` 或 `storyQuestIds`:前者漏收话人,后者按差事 id 过滤、语义是「该进账本的 id」。
   * requires 暂未满足的差事也算有差事(判 requires 要读账本,账本没读回来时判不了)。
   * 其余三条 fail-closed 分支不要动。
   * 代价:激活后 35 位居民都在差事表里(镇长是三条 relay 的收话人),主世界上已没有任何一位居民能在读库故障那一局被闲聊放行;
   * 这条收窄在主世界上暂时只剩「没有差事的夹具居民」可守,行为由 `tests/WS-FND-430`(夹具名册 / 夹具差事表)与 `WS-FND-380-10` 钉住。
   */
  private npcHasQuestFor(npcId: unknown): boolean {
    if (typeof npcId !== 'string' || npcId.length === 0) return true;
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) return true;
    return npc.quest !== undefined || storyTable().some((q) => q.giver === npcId || q.to === npcId);
  }

  /* ── ★ WS-FND-135(P2):单帧动作预算的状态与执行点 ── */

  /** 本帧已执行的**动作**条数(与 `actionBudgetTick` 配对,帧一变即归零)。 */
  private actionsThisTick = 0;
  /** 上面那个计数属于哪一帧(`state.meta.tick`);`-1` = 还没执行过任何动作。 */
  private actionBudgetTick = -1;
  /**
   * ★ P1(2026-11-21)**按玩家**的本帧已执行数(帧边界清空)。
   *
   * 为什么必须有它:修前只有整房一个计数 ⇒ 一个客户端灌满 64 格,同帧其余 7 人的
   * 动作全部被拒(「邻居把预算吃光」)。按玩家记之后,份额用完只挡他自己。
   * 离场时随席位清(`clearSeatTraces`),否则每个进过房的 id 都留一条。
   */
  private readonly actionsThisTickByPlayer = new Map<string, number>();
  /** 本帧的**每玩家份额**(帧边界按在线人数重算;读数见 `actionBudgetState`)。 */
  private perPlayerActionLimit = MAX_ACTIONS_PER_TICK;

  /** 累计**执行**的动作条数(诊断与判据;与 `actionsThrottled` 成对读)。 */
  actionsDispatched = 0;
  /**
   * 累计**因单帧预算被拒**的动作条数。
   *
   * 修前这个数不存在(预算根本没实现)⇒「一帧被灌了 500 条动作」与
   * 「一帧只来了 5 条」在外面**完全一样**。判据见 `tests/WS-FND-135`。
   */
  actionsThrottled = 0;
  /**
   * 其中**由每玩家份额**(而不是整房上限)拒掉的条数。
   *
   * 为什么单独计数:「邻居把整房预算吃光」与「这个人自己刷过头」是两件不同的事,
   * 而修前它们连一个数都没有(两档都只剩一个共享计数)。
   */
  actionsThrottledByPlayerShare = 0;
  /**
   * 最近被预算拒掉的动作(环形,最多 32 条;够诊断/断言即可)。
   *
   * `scope` = 拒它的是哪一层预算(`player` = 每玩家份额;`room` = 整房上限)。
   */
  readonly throttledActions: {
    tick: number; actorId: string; action: RoomAction; scope: 'player' | 'room';
  }[] = [];

  /**
   * 本帧预算的读数(判据专用读口)。
   *
   * `used` 是**本帧**已执行数,`limit` 取 `MAX_ACTIONS_PER_TICK` ——
   * 判据不自己算「64 减几」,也不抄常量(抄了就会与门禁漂移)。
   *
   * ★ P1(2026-11-21):加上 `playerLimit`(本帧每人份额)与 `perPlayer`
   * (本帧各人已执行数)—— 「一个人能不能把别人的份吃掉」才有可断言的事实。
   */
  actionBudgetState(): {
    tick: number; used: number; limit: number; throttled: number;
    playerLimit: number; perPlayer: Record<string, number>;
  } {
    const sameFrame = this.actionBudgetTick === this.state.meta.tick;
    const perPlayer: Record<string, number> = {};
    if (sameFrame) {
      for (const [id, n] of this.actionsThisTickByPlayer) perPlayer[id] = n;
    }
    return {
      tick: this.state.meta.tick,
      used: sameFrame ? this.actionsThisTick : 0,
      limit: MAX_ACTIONS_PER_TICK,
      throttled: this.actionsThrottled,
      playerLimit: this.perPlayerActionLimit,
      perPlayer,
    };
  }

  /**
   * 本帧的**每玩家份额** = `floor(MAX_ACTIONS_PER_TICK / 在线人数)`,不低于
   * `MIN_ACTIONS_PER_TICK_PER_PLAYER`。
   *
   * 依据「在线人数」而不是「曾经进过房的人数」:份额约束的是**同一帧里同时在
   * 抢预算的人**;离线席位的份额本来就没人会用,按它摊只会让在线的人更宽松。
   * 单人房(以及测试里的裸 `RoomRuntime`)⇒ 份额 = 整房上限,行为与修前一致。
   */
  private perPlayerAllowance(): number {
    let online = 0;
    for (const m of this.members.values()) if (m.connected) online += 1;
    const share = Math.floor(MAX_ACTIONS_PER_TICK / Math.max(1, online));
    return Math.max(MIN_ACTIONS_PER_TICK_PER_PLAYER, share);
  }

  /**
   * 消耗一格本帧动作预算。返回 `null` = 放行;否则是**拒绝理由**(本条不许执行)。
   *
   * 顺序:先判帧边界归零,再判**每玩家份额**,最后判整房上限 —— 反过来的话
   * 「新一帧的第一条」会先被上一帧的余量拒掉,而那一帧早已过去(判据上是
   * 「隔帧仍被拒」的错形态)。
   *
   * ★ P1(2026-11-21):两层的**先后**也是判据的一部分 —— 先查份额才能说清
   * 「拒的是这个人自己刷过头」还是「这一帧整房真的满了」。
   */
  private consumeActionBudget(actorId: string, action: RoomAction): string | null {
    const tick = this.state.meta.tick;
    if (tick !== this.actionBudgetTick) {
      this.actionBudgetTick = tick;
      this.actionsThisTick = 0;
      this.actionsThisTickByPlayer.clear();
      /* 份额按**本帧**的在线人数重算一次(帧内不变 ⇒ 同一条动作在两帧之间的
         裁决依据是稳定的,不会因为别人刚走就让这一帧中途放宽)。 */
      this.perPlayerActionLimit = this.perPlayerAllowance();
    }
    const mine = this.actionsThisTickByPlayer.get(actorId) ?? 0;
    if (mine >= this.perPlayerActionLimit) {
      this.actionsThrottled += 1;
      this.actionsThrottledByPlayerShare += 1;
      this.throttledActions.push({ tick, actorId, action, scope: 'player' });
      if (this.throttledActions.length > 32) this.throttledActions.shift();
      return `单帧动作预算超限(每玩家 ${this.perPlayerActionLimit}/帧):本条未执行`
        + ' —— 被拒的是**你自己**这一帧的动作,别人的份额不受影响';
    }
    if (this.actionsThisTick >= MAX_ACTIONS_PER_TICK) {
      this.actionsThrottled += 1;
      this.throttledActions.push({ tick, actorId, action, scope: 'room' });
      if (this.throttledActions.length > 32) this.throttledActions.shift();
      return `单帧动作预算超限(${MAX_ACTIONS_PER_TICK}/帧):本条未执行`;
    }
    this.actionsThisTick += 1;
    this.actionsThisTickByPlayer.set(actorId, mine + 1);
    this.actionsDispatched += 1;
    return null;
  }

  /**
   * 为**一次**分派装配 `ActionContext`。
   *
   * ⚠️ 这里只**转交** `RoomRuntime` 已有的能力(绑定后的函数),不复制任何判定:
   *   `classifyFailure` / `materialsOf` / `hostPositionOf` 仍是 `private`,
   *   处理器拿不到 `this`,只能调下面列出的这些。
   *
   * ⚠️ `status` 必须是 **getter**:`CLOSE_ROOM` 的回执要在 `close()` **之后**读状态
   *   (`effect: { status: 'CLOSED' }`)。若在这里取一次快照值,回执会谎报 `OPEN`
   *   —— 那是**行为变化**,不是代码风格。
   */
  private actionContextFor(
    actorId: string,
    action: RoomAction,
    payload: ActionPayload,
    craftInventory?: CraftInventoryScope,
  ): ActionContext {
    const rt = this;
    /* ★ `USE_ITEM` 的**按件**读口(见 `ItemReadPort` 的 docblock):
       两个绑定函数独立挂在上下文上,而不是给 `ActionContext` 接口加成员 ——
       `actions/types.ts` 是跨动作契约(另一条线在改),而读口只有这一个动作消费。
       用交叉类型交出:处理器侧 `Partial<ItemReadPort>` 窄化即可。 */
    /* ★ WS-FND-248:炼金端口可选;宿主没有 ⇒ 不挂这个键(与修前逐位相同)。 */
    const forgePort = rt.worldSaveHost?.alchemyForgePort?.();
    const storefront = action === RoomAction.BUY_ITEM ? rt.storefrontAdmissions.get(payload) : undefined;
    const brickRead = action === RoomAction.USE_ALCHEMY_FURNACE && rt.swordSource === null
      ? (host:WorldSaveHost)=>rt.nativeBrickOverflowReadFor(actorId)?.(host)===true : undefined;
    const stoneAxeAlchemyRead = action === RoomAction.USE_ALCHEMY_FURNACE &&
      Array.isArray(payload.itemIds) && rt.swordSource===null && originalOrdinaryPlayWriterRoom(rt)===null
      ? (host:WorldSaveHost)=>rt.readExactNativeStoneAxeAlchemyDoubleOverflow(actorId,host):undefined;
    const bottleAlchemyRead = action === RoomAction.USE_ALCHEMY_FURNACE && payload.itemId===165 &&
      payload.itemIds===undefined && payload.collect===undefined && craftInventory===undefined &&
      rt.swordSource===null && originalOrdinaryPlayWriterRoom(rt)===null
      ? (host:WorldSaveHost)=>rt.readExactNativeLegacyBottleAlchemyDoubleOverflow(actorId,host):undefined;
    const toastOven = action === RoomAction.CRAFT && payload.itemId === 602 && craftInventory !== undefined &&
      rt.swordSource === null ? (host:WorldSaveHost)=>rt.nativeToastOvenReadFor(actorId)?.(host)??null : undefined;
    const relightOven = toastOven === undefined && action === RoomAction.CRAFT &&
      craftInventory !== undefined && originalToastRelightTagged(payload) &&
      rt.swordSource === null && originalOrdinaryPlayWriterRoom(rt)===null
      ? () => rt.relightOriginalNativeToastOven(actorId) : undefined;
    const waterGunLoss = action===RoomAction.USE_ITEM&&payload.itemId===227&&payload.targetDeviceId===ORIGINAL_TOAST_OVEN.id&&
      rt.swordSource===null&&originalOrdinaryPlayWriterRoom(rt)===null
      ? ()=>rt.readExactNativeExtinguishedToastWaterGunLoss(actorId) : undefined;
    const featherRangeLoss=action===RoomAction.USE_ITEM&&payload.itemId===733&&typeof payload.targetId==='string'&&
      payload.targetDeviceId===undefined&&rt.swordSource===null&&originalOrdinaryPlayWriterRoom(rt)===null
      ? (targetId:string)=>payload.targetId===targetId?rt.readExactNativeFeatherRangeLoss(actorId,targetId):null:undefined;
    const boboDuplicateOfferingLoss=action===RoomAction.USE_ITEM&&payload.itemId===734&&payload.targetId===undefined&&
      payload.targetDeviceId===undefined&&rt.swordSource===null&&originalOrdinaryPlayWriterRoom(rt)===null
      ? ()=>rt.readExactNativeBoboDuplicateOfferingLoss(actorId):undefined;
    const boboAltarRangeLoss=boboDuplicateOfferingLoss===undefined?undefined:
      ()=>rt.readExactNativeBoboAltarRangeLoss(actorId);
    const pickupPrefix = action === RoomAction.PICKUP_ITEM && payload.itemId === undefined
      ? rt.pickupGroundPrefixFor(actorId) : undefined;
    const pickupFull = action === RoomAction.PICKUP_ITEM && payload.itemId === undefined &&
      craftInventory === undefined ? rt.pickupFullReadFor(actorId) : undefined;
    const firstFeed=action===RoomAction.BREED_TAME&&payload.op==='FEED'?
      rt.nativeInitialWildFeedReadFor(actorId):undefined;
    const rewardSeat = action === RoomAction.NPC_TALK ? rt.members.get(actorId) : undefined;
    const rewardUnread = rewardSeat === undefined ? undefined : rt.npcRewardUnreadSeats.get(rewardSeat);
    const chapterRewardRead = action===RoomAction.NPC_TALK&&rt.swordSource===null&&originalOrdinaryPlayWriterRoom(rt)===null
      ? (read:NativeNpcMain3RewardRead)=>rt.readExactNativeNpcMain3RewardOverflow(actorId,payload.npcId,read):undefined;
    const ctx: ActionContext & ItemReadPort & CarryCapacityPort &
      Partial<CraftCapacityReadPort & StorefrontActionContext & PickupGroundPrefixPort & PickupFullReadPort &
        NpcRewardHoldPort & NativeBrickOverflowReadPort & NativeStoneAxeAlchemyOverflowReadPort & NativeLegacyBottleAlchemyOverflowReadPort & NativeToastOvenReadPort & NativeToastOvenRelightPort & NativeInitialWildFeedPort & NativeToastWaterGunLossReadPort & NativeFeatherRangeLossReadPort & NativeBoboDuplicateOfferingLossReadPort & NativeBoboAltarRangeLossReadPort & NativeNpcMain3RewardOverflowPort> = {
      ...(firstFeed===undefined?{}:{pinCurrentWildFeedTarget:firstFeed}),
      ...(storefront !== undefined && storefront.actorId === actorId ? { admittedStorefront: storefront.current } : {}),
      ...(brickRead === undefined ? {} : { readExactNativeBrickDoubleOverflow: brickRead }),
      ...(stoneAxeAlchemyRead === undefined ? {} : { readExactNativeStoneAxeAlchemyDoubleOverflow: stoneAxeAlchemyRead }),
      ...(bottleAlchemyRead===undefined?{}:{readExactNativeLegacyBottleAlchemyDoubleOverflow:bottleAlchemyRead}),
      ...(toastOven === undefined ? {} : { readExactNativeToastOven: toastOven }),
      ...(relightOven === undefined ? {} : { relightExactOriginalV1ToastOven: relightOven }),
      ...(waterGunLoss===undefined?{}:{readExactNativeExtinguishedToastWaterGunLoss:waterGunLoss}),
      ...(featherRangeLoss===undefined?{}:{readExactNativeFeatherRangeLoss:featherRangeLoss}),
      ...(boboDuplicateOfferingLoss===undefined?{}:{readExactNativeBoboDuplicateOfferingLoss:boboDuplicateOfferingLoss}),
      ...(boboAltarRangeLoss===undefined?{}:{readExactNativeBoboAltarRangeLoss:boboAltarRangeLoss}),
      ...(pickupPrefix === undefined ? {} : { readPickupGroundPrefix: pickupPrefix }),
      ...(pickupFull === undefined ? {} : { pickupOneKnownFull: pickupFull }),
      ...(chapterRewardRead===undefined?{}:{readExactNativeNpcMain3RewardOverflow:chapterRewardRead}),
      ...(rewardSeat === undefined || rewardUnread === undefined ? {} : {
        npcRewardHold: (): ReturnType<NpcRewardHoldPort['npcRewardHold']> =>
          rt.status !== RoomStatus.CLOSED && rt.members.get(actorId) === rewardSeat && rewardSeat.connected
            && rt.memberGens.get(actorId) === rewardUnread.generation && rt.db === rewardUnread.db
            ? 'cold-bag-read-error' : 'scope-changed',
      }),
      actorId,
      action,
      payload,
      state: rt.state,
      host: rt.worldSaveHost,
      get status() { return rt.status; },
      authorize: (userId, a) => rt.authorize(userId, a),
      classifyFailure: (id, a, reason) => rt.classifyFailure(id, a, reason),
      materialsOf: () => rt.materialsOf(),
      hostPositionOf: (userId) => rt.hostPositionOf(userId),
      applyInventory: (userId, input) => {
        if (craftInventory === undefined) {
          return rt.swordSource === null ? rt.applyInventory(userId, input) :
            rt.observeSwordInventory(userId, input.ops, false, () => rt.applyInventory(userId, input));
        }
        const persisted = craftInventory.persisted;
        if (userId !== actorId || persisted == null) throw new Error('CRAFT has no current inventory basis');
        const scopedInput = { ops: input.ops };
        rt.craftInventoryInputs.set(scopedInput, { actorId, persisted });
        try {
          return rt.swordSource === null ? rt.applyInventory(userId, scopedInput) :
            rt.observeSwordInventory(userId, scopedInput.ops, action === RoomAction.CRAFT && payload.itemId === 711,
              () => rt.applyInventory(userId, scopedInput));
        } finally {
          rt.craftInventoryInputs.delete(scopedInput);
        }
      },
      grantItemSource: (userId, source) => rt.grantItemSource(userId, source),
      revokeItemSource: (userId, source) => rt.revokeItemSource(userId, source),
      setMemberRole: (id, targetId, role) => rt.setMemberRole(id, targetId, role),
      kick: (id, targetId) => rt.kick(id, targetId),
      setAccess: (id, mode, passwordHash) => rt.setAccess(id, mode, passwordHash),
      setPartyModeBy: (id, mode) => rt.setPartyModeBy(id, mode),
      close: () => rt.close(),
      itemCountOf: (userId, itemId) => rt.authoritativeItemCount(userId, itemId),
      itemIdsOf: (userId) => rt.authoritativeItemIds(userId),
      carryCapacityOf: (userId) => rt.carryCapacityOf(userId),
      ...(craftInventory === undefined ? {} : {
        inspectCraftCapacity: (ops: readonly InventoryOp[], outputCount: number,
          holdNativeExactCraftOnDoubleOverflow?: true): CraftCapacity => {
          if (craftInventory.persisted === undefined) craftInventory.persisted = rt.readCraftBaseline(actorId);
          const persisted = craftInventory.persisted;
          if (persisted === null) return 'baseline-unknown';
          const product = holdNativeExactCraftOnDoubleOverflow === true && action === RoomAction.CRAFT
            ? payload.itemId : undefined;
          const overflow = rt.wouldOverflowCraft(actorId, ops, outputCount, persisted,
            product === 159 || product === 602 || product === 201 ? product : undefined);
          return overflow === null ? 'not-applicable' : overflow ? 'overflow' : 'fits';
        },
      }),
      ...(forgePort === undefined ? {} : { alchemyForge: forgePort }),
    };
    if (action === RoomAction.BOUNTY_BOARD && payload.op === 'TURN_IN') {
      const net = rt.originalNativeBountyNetCapacityFor(actorId);
      if (net !== undefined) bindOriginalBountyNetActionRead(ctx,net);
    }
    if(action===RoomAction.RESET_WORLD)bindOriginalTownStorageResetContext(rt,ctx);
    return ctx;
  }

  /**
   * 失败**分类** —— 只在失败路径上问一次 `authorize()`,拿它的**结构化结果**分类。
   *
   * ⚠️ 这里**不许**改成"看 `reason` 字符串里有没有『无权』":
   *   那是本仓反复点名的形态 —— **判据取不到它该判的东西时就会退化成读文本**
   *   (`whitelistBreakdown` 的教训)。`authorize()` 本来就返回布尔,
   *   读它比读它生成的散文可靠。
   *
   * ⚠️ 也**不是**第二份权限实现:判定仍由宿主方法内的那次 `authorize()` 做,
   *   本方法只在它**已经拒绝之后**再问一次,用于分流 PERMISSION 与 INVALID。
   *   `authorize()` 的契约写明"越权返回 false 且**不产生副作用**"⇒ 重问是安全的。
   */
  private classifyFailure(actorId: string, action: RoomAction, reason: string | undefined): ActionOutcome {
    const gate = this.authorize(actorId, action);
    return { ok: false, kind: gate.allowed ? 'INVALID' : 'PERMISSION', reason };
  }

  /**
   * 世界源的**物质层**;没有世界源时返回 `null`。
   *
   * 为什么单开一个取法:四个物质动作都要它,而「拿不到」必须**显式**变成
   * 一条 `NOT_IMPLEMENTED` 回执 —— 不能写成 `?.` 之后静默跳过
   * (那正是本仓反复记的那类静默失效)。
   */
  private materialsOf(): ReturnType<WorldSaveHost['materials']> | null {
    const h = this.worldSaveHost;
    return h === null ? null : h.materials();
  }

  /**
   * 玩家的**权威位置**(`physics.bodies`);拿不到返回 `null`。
   *
   * `playerPosition` 是 `WorldSaveHost` 的**可选**成员(老世界源没有)⇒
   * 这里显式判 `typeof`,由调用方给出可读的拒绝理由。
   *
   * ⚠️ 丢东西 / 捡东西的落点**只认这里** —— 客户端报的坐标一律不采信
   * (否则玩家能把东西丢到地图另一头,或隔着半个世界捡东西)。
   *
   * ★ 本方法是这个读法的**唯一实现**:`applyMove` 里原来内联了一份同样的
   *   `typeof` 判断,已改为调它(同一读法两处各写一遍就是"两份实现"的起点)。
   */
  private hostPositionOf(userId: string): { x: number; y: number; z?: number } | null {
    const h = this.worldSaveHost;
    if (h === null || typeof h.playerPosition !== 'function') return null;
    return h.playerPosition(userId);
  }

  /* ── 4.3 反作弊转发 ── */

  /**
   * 移动报文 → 反作弊闸 → **写入世界**(task-58 接线)。
   *
   * ## 权威归属(与 `docs/AUTHORITY-MAP.md` 的 W2 同一形态)
   *
   * ```
   * physics.bodies            = **权威**(位置与速度的真值)
   * state.players[].x/y/z     = **只读投影**(网络下发用)
   * ```
   * 与 `level` 的处理**逐点同构**:`progresses.level` 权威,
   * `state.players[].level` 每帧由 `syncLevelProjections()` 单向投影。
   * ⇒ 位置是 W2「双写者」形态的**新实例**,不是新机制。
   *
   * ## 为什么必须**从权威读回**,而不是照抄客户端声明
   *
   * 接线前这里写的是 `p.x = intent.x`(照抄声明)。但那只是「玩家自己走」
   * 那一条路径;`physics.bodies` 还会被**击退/搬运**改(`applyImpulse` /
   * `carry.ts`),那些路径**不经过本方法**。
   * ⇒ 若照抄声明,击退后会出现:
   * ```
   * physics.bodies.x = 99(被击退的真实位置)
   * state.players.x  = 0.7(客户端仍声称自己在原地)
   * ⇒ 客户端以为自己在怪旁边,距离闸读权威说不在 ⇒ **永久 OUT_OF_AOI**
   * ```
   * ⇒ 读回让「击退/搬运对客户端可见」,并消除这条死锁。
   *
   * ## 反作弊只有**一处**判定
   *
   * `ac.move` → `checkMove` 是唯一判定点(上界、非有限值、窗口速率)。
   * `host.applyPlayerMove` **不做**第二次判定 —— 理由见
   * `WorldSim.applyPlayerMove` 的 docblock(不制造第二份等效实现;
   * 第二处还会掩盖第一处失效)。
   *
   * ## `host` 为空时退回旧行为
   *
   * 没有世界 ⇒ 无可读回的权威 ⇒ 照抄声明(与 `levelOf`/`saveToDb`
   * 同一 null 契约)。这不是「两份实现」:写入点始终只有这一处,
   * 分支判据是「有没有世界」。
   */
  applyMove(userId: string, intent: Omit<MoveIntent, 'playerId'>, rawSeatUse?: symbol): Verdict {
    if(this.isNineRegionRoom()&&!this.#nineRegionMoving)return {allowed:false,worldRejected:true};
    if(this.isOriginalOwnSaltBeaconRoom()&&!this.originalSaltBeaconMoving)return {allowed:false,worldRejected:true};
    if(this.isOriginalOwnCloudEmptyKitRoom()&&!this.originalCloudEmptyKitMoving)return {allowed:false,worldRejected:true};
    if(this.isOriginalArchiveCaseRelayRoom()&&!this.#archiveCaseRelayMoving)return {allowed:false,worldRejected:true};
    if(this.isDawnTwoWaterlinesRoom()&&!this.#dawnTwoWaterlinesMoving)return {allowed:false,worldRejected:true};
    if(this.isDawnCreekKilnArchiveRoom()&&!this.#dawnCreekKilnArchiveMoving)return {allowed:false,worldRejected:true};
    if(this.isDawnCreekOrchardSugarRoom()&&!this.#dawnCreekOrchardSugarMoving)return {allowed:false,worldRejected:true};
    if(this.isSugarOwnLocalRoom()&&!this.#sugarOwnLocalMoving||this.isOriginalOwnNightRackShiftRoom()&&!this.originalNightRackShiftMoving)return {allowed:false,worldRejected:true};
    if(this.isOriginalWindShiftOrderRoom()&&!this.#windShiftOrderMoving)return {allowed:false,worldRejected:true};
    if(this.isOriginalOwn711Room()&&!isActualOriginalOwn711MoveInvocation(this,userId,intent,rawSeatUse))
      return {allowed:false,worldRejected:true};
    if(!originalOrdinaryPlayFrameMayAdvance(this))return {allowed:false,worldRejected:true};
    /* ★ WS-FND-135(P1):快照必须在 `ac.move` **之前**取 —— 它放行时会把两样东西
       一起推进:`s.window`(窗口式移速的时间轴)与水位(`lastX/Y/Z` + `lastMoveTick`)。
       而「世界是否**接受**这组坐标」要等下面那一行 `applyPlayerMove` 的返回值。 */

    /* ★ WS-FND-178(**第二修点**;60 分钟长跑实测追加):**入口先重锚**。

       病理(实测 `gapBefore = |投影 − 水位|` 从 0.3 一路涨到 2.66):权威刚体在
       `applyMove` **之外**也会动 —— 物理沉降 / 击退 / `syncPlayers()` 把刚体投影回
       `state.players`。而水位只在「包被接受」或「世界拒收」时重锚(见本方法下面两处
       `syncWatermark`)⇒ 投影与水位越走越开;客户端又按**投影**起算下一包 ⇒
       `dist = 漂移 + 步长 > 单帧上界` ⇒ 判 TELEPORT ⇒ 走下面的早退分支 ⇒
       **再也不重锚** ⇒ 漂移只增不减,**永久风暴**(且 `acViolations` 环很快灌满)。

       修法:把判据的参考点锚到**此刻的权威刚体**,而不是「上一次申报坐标」。
       ⇒ `dist` 变成「客户端申报的位置离它**真实所在**有多远」 —— 这正是瞬移判据
       该有的语义,所以是**加强**不是放松:单帧上界 `0.225` / 窗口均速 / Z 值域
       一字未动,真作弊者申报远处坐标照样按真实位移判。

       取不到权威(无世界 / 旧世界源不给 z)⇒ **跳过**(行为与本修点引入前逐位一致)。

       ⚠️ 顺序:必须在 `snapshotMove` **之前** —— 否则世界拒收路径回滚到的是
       未重锚的旧水位,等于白修。

       ⚠️ **残余**:这一处之后仍会剩零星的 TELEPORT(世界在同一帧里把刚体挪走 +
       客户端那一包正在飞)。归因与两类分法见下面「残余的**归因**」那一段 ——
       **判据与上界一个数都没动**。 */
    const bodyNow = this.hostPositionOf(userId);
    if (bodyNow !== null && typeof bodyNow.z === 'number' && Number.isFinite(bodyNow.z)) {
      /* ★ 「世界自己挪了刚体」的位移由**房间自己的读数**给出,不读 AC 水位 ——
         水位是判据的参考点,回滚/注入会让它与权威不一致,拿它推位移等于「水位被改坏
         就换来宽限」(WS-FND-135 的注入负对照守这条)。见 `ac.noteAuthorityDrift`。 */
      const prevAuth = this.lastMoveAuthority.get(userId);
      this.ac.noteAuthorityDrift(
        userId,
        prevAuth === undefined ? 0 : Math.hypot(bodyNow.x - prevAuth.x, bodyNow.y - prevAuth.y),
      );
      this.ac.syncWatermark(userId, bodyNow.x, bodyNow.y, bodyNow.z);
    }
    const snap = this.ac.snapshotMove(userId);
    /* ★ 客户端发的是**它自己的**帧计数器(`main.ts` 的 `localTick`),必须折算到
       房间时钟,否则 `dtTicks` 恒 0 ⇒ 每包带位移的移动都被判 TELEPORT、玩家动不了
       (判据 `FND178-8`)。折算不改额度语义:`checkMove` 里那对夹取照旧封顶。 */
    const v = this.ac.move(
      { ...intent, tick: this.ac.normalizeClientTick(userId, intent.tick), playerId: userId }, 3,
    );
    if (!v.allowed) {
      if (v.violation) this.pendingViolations.push(v.violation);
      /* ★ 基准点 C(反作弊拒绝):世界**没有被写**,权威没动 ⇒ 客户端能读到的仍是 `bodyNow`。
         不更新它,下一包就会把「本包之后的世界位移」叠在旧基准上 —— 宽限单调变大。 */
      if (bodyNow !== null) this.lastMoveAuthority.set(userId, { x: bodyNow.x, y: bodyNow.y });
      return v;
    }

    /* ⚠️ ★ WS-FND-178 **残余**(如实登记:本轮修点**没有**动这一支,而且这一支
       **不需要**再补重锚 —— 理由在下面;真正的残余在本段末尾)。

       这里提前返回 ⇒ 既不重写 `state.players`、也不碰水位。这**是对的**:
       「反作弊拒绝」意味着**世界没有被写过**,刚体留在原处;而入口重锚(本方法顶部)
       刚刚把水位钉到**本次调用开始时**的权威刚体 ⇒ 水位 / 刚体 / 投影三者此刻一致。
       ⚠️ 修前这一支**不重锚**,「拒包之后永久偏离、之后每个包都违规」的风暴正是它
       (60 分钟 soak:`acDroppedViolations` ≈38/s、`acViolations` 饱和 512);入口修点
       把它关掉之后同一个探针读到 `acDroppedViolations = 0`。

       **为什么不在这一支补一个 `syncWatermark`**:单独重锚会造出一个**更糟**的形态 ——
       水位锚到了新刚体,而 `state.players` 仍是旧投影(这里不投影是**有意**的:反作弊拒绝
       要走 `v.corrected`,让客户端按**判据的权威**回退,而不是按世界投影)。客户端随后按
       快照(旧投影)起算的下一包,位移 = |旧投影 − 新刚体| ⇒ 又变成假阳性,只是换了个来源。
       ⇒ 要真正补上必须**同时**重锚 **且**把权威刚体投进 `state.players`,那会改掉反作弊
       拒绝的既有回执语义(牵动 WS-FND-135 / WS-FND-172 登记的口径),**超出本轮范围**。

       ══════════ 残余的**归因**(本轮实测:2.5 分钟 / 8 客户端 / 5Hz 假客户端)══════════

       入口重锚之后仍剩 **9~22 条 / 2.5 分钟**(≈0.06~0.15/s)`acViolations`,
       `acDroppedViolations = 0`,**全部** TELEPORT,`detail` 一律
       `单帧位移 0.22x 格 > 上界 0.225`。逐包探针(`_gap3.ts`)把两类分开:

       ```text
       projGap = |投影 − 刚体| = 0            ← **应用那一刻**投影与刚体同源(不是投影陈旧)
       readGap = |客户端**读**投影那一刻 − 应用时刻刚体| = 0.014 ~ 0.300 格
                 = 「读 → 服务端应用这一包」之间那**一个服务端帧**里世界的位移
                   (八个假客户端在角落堆叠 ⇒ `resolvePairs` 每帧推一点;
                    被怪击退时一帧就是 0.088~0.300 格)
       dtTicks = 1(每包只兑现 1 帧 ⇒ 额度 = 0.225)
       ⇒ dist = 步长 + 那一帧的漂移;判 TELEPORT 的条件是它 > 0.225
       ```

       · **夹具固有(主因,已按夹具保真度修掉)**:假客户端每包走
         `√2 × 0.15 = 0.2121` = 0.225 的 **94.3%**,余量只剩 0.0129 格 ⇒ 上面那
         **一个帧**的漂移(0.014~0.023)就够把 dist 顶过 0.225(22 条里 16 条属于此类)。
         修法在**夹具**侧(`scripts/soak.ts#WALK_STEP`:改成「一包 = 一个标称帧的
         合法位移」= 0.140625,余量 0.0844 格,与生产客户端同档)—— **判据与上界一个数
         都没动**。实测:`acViolations` **22 → 0**、`acDroppedViolations` 0、
         `dist` 峰值 0.159。
       · **产品固有(模型上仍在,本轮修后 2.5 分钟未观测到)**:世界在**一帧内**把刚体
         挪出 0.0844 格(上面那 6 条真击退:一帧 0.088~0.300 格)时,那一包**仍在飞**的
         诚实客户端会被判 TELEPORT —— 快照只能**事后**告诉它新位置。故**不动任何数值**。
         真要消它只有两条不改上界的路:
         (a) **世界位移后给一包宽限**(刚体在 `applyMove` 之外被挪过 ⇒ 下一包多兑现
             1 帧额度)—— 取舍:那一包的**有效**上界变成 2 帧(0.45),而「被击退」是
             服务器侧可触发的事件 ⇒ 给作弊者留了「想办法挨一下击退再瞬移 0.45」的窄口子;
         (b) **把 AC 拒绝的回执也下发 `corrected`**(现在 `ws_server` 只在
             `worldRejected === true` 时发 `reject` 帧,AC 侧拒绝**什么都不发**,
             客户端只能靠下一帧快照自己对齐)—— 取舍:改运输层回执面,并牵动
             WS-FND-135 / WS-FND-172 已登记的口径。
         两条都**不在本轮范围**(残余 ≈0.06/s、无饱和、无丢证据),如实登记而不动。

         ★ WS-FND-300 更新:(b) 已在运输层落地 —— `ws_server.ts` 对 AC 拒收也发
         `{t:'reject',kind:'MOVE',code:'AC_REJECTED',seq,corrected}`(WORLD_REJECTED 补 `seq`),
         客户端 `LocalPredictor.onRejected` 据此重锚。原因不是上面的「漂移假阳性」,而是更一般的吸收态:
         上行位置 = 权威 + 在途未确认命令的步长,一包被拒之后每包距权威 ≥ 2 步 > 单包上界 ⇒ 包包 TELEPORT
         (复活 / 击退后「客户端在发、服务端位置不动」)。(a) 世界位移宽限仍未做,判据数值一个没动。 */

    /* 1 先写进世界(权威)。没有世界则跳过 —— 不报错,不假装。

       ★ WS-FND-135(P1):返回值**必须收下**(修前是 `host.applyPlayerMove(...)` 一行,
       返回值被丢弃)。世界会在**倒地 / 眩晕 / 被困(227)/ 击退窗口 / 非有限值**时
       拒收坐标,而那正是一组**没有落地**的坐标:
       ```
       刚体位置 : 原地(世界拒绝了)
       反作弊水位: 已到申报坐标(幻影)
       ⇒ 下一包按**幻影**坐标算位移 ⇒ 合法玩家被误判 TELEPORT / SPEED
       ```
       而 `applyMove` 修前照旧返回 `allowed: true` —— **谎报成功**。
       「世界不认识这个玩家」与「世界拒收这次移动」必须分开:`playerPosition`
       有权威刚体才是**拒收**(NOT_A_PLAYER / NO_BODY 只表示**没登记**,
       旧世界源也可能没有这个读口 ⇒ 那时退回旧行为,不制造假拒绝)。 */
    const host = this.worldSaveHost;
    const authBefore = this.hostPositionOf(userId);
    let worldAccepted = true;
    if (host !== null && typeof host.applyPlayerMove === 'function') {
      const native = rawSeatUse === undefined ? undefined : nativeV1PickupRooms.get(this);
      const seat = native === undefined ? undefined : this.members.get(userId);
      const bag = seat?.connected === true ? this.ordinaryStarterReads.get(seat)?.assetBag : undefined;
      worldAccepted = rawSeatUse !== undefined && bag?.emptied === true && native !== undefined && native.host === host &&
        sameNativeWorldMethod(host,'applyPlayerMove') && authBefore !== null &&
        this.status === RoomStatus.OPEN && !this.questUnread.has(userId)
        ? native.host.applyPlayerMove(userId, intent.x, intent.y, intent.z, (read) => {
          if (this.ordinaryExactEmptyBag(userId) === bag) bag.travelAtLeave = { rawSeatUse, read };
        })
        : host.applyPlayerMove(userId, intent.x, intent.y, intent.z) !== false;
    }
    if (!worldAccepted && authBefore !== null) {
      /* 回滚窗口与水位(不是「保留一部分」):幻影坐标不许成为下一包的基准。
         违规流水与分数**不动** —— 那是判定的事实,不是位置事实。
         ★ WS-FND-178(P1):权威值必须**重读一次**(修前这里用的是 `applyPlayerMove`
         **之前**读到的 `authBefore`)—— 世界在同一次调用里可能已经把刚体改了
         (击退搬家 / 撞墙滑行 / 落地沉降 / 台阶),那样 `state.players` 与 `corrected`
         写出去的都是**陈旧值**,而水位连陈旧值都拿不到(只有 `rollbackMove` 那一份
         「移动之前的申报坐标」)。重读之后两条读数一起锚到调用之后的权威刚体。
         新值取不到(世界这次没给出权威 / 旧世界源)⇒ 退回 `authBefore`,行为逐字不变。 */
      const authAfter = this.hostPositionOf(userId) ?? authBefore;
      const rolled = this.ac.rollbackMove(userId, snap);
      this.worldMoveRejects += 1;
      this.lastMoveWorldReject = rolled;
      const p = this.state.players.find((x) => x.id === userId);
      if (p) {
        p.x = authAfter.x;
        p.y = authAfter.y;
        if (typeof authAfter.z === 'number') p.z = authAfter.z;
      }
      /* 水位重锚到**权威刚体**:`rollbackMove` 只把水位拉回「这次移动之前」,
         而世界这段时间是自己在动的 ⇒ 不回锚就是「权威与水位永久偏离,
         每个移动包都被判瞬移、永不收敛」(WS-FND-178 的根因)。
         z 的取舍与上面两处逐点同源:`authAfter` 没给高度(旧世界源只回 x/y)⇒
         保持**移动之前**的水位(`snap.lastZ`,此刻已被 `rollbackMove` 写回),
         **不**把这次没落地的申报高度写进水位。 */
      this.ac.syncWatermark(
        userId,
        authAfter.x,
        authAfter.y,
        typeof authAfter.z === 'number' ? authAfter.z : (snap?.lastZ ?? intent.z),
      );
      this.touch(this.clock.nowMs());
      /* 如实回执:静默回退到**权威**坐标,并标记这不是反作弊拒绝。 */
      /* ★ 基准点 B(世界拒收):客户端能读到的权威 = **调用之后**的刚体(`authAfter`)。
         用调用前的 `authBefore` 会让下一包少算这一段位移。 */
      this.lastMoveAuthority.set(userId, { x: authAfter.x, y: authAfter.y });
      return {
        allowed: false,
        corrected: {
          x: authAfter.x,
          y: authAfter.y,
          z: typeof authAfter.z === 'number' ? authAfter.z : intent.z,
        },
        worldRejected: true,
      };
    }

    /* ★ 1b WS-FND-122:**起跳**. 报文里的 `jump:true` 此前**没有消费者**
       (`parseMoveIntent` 直接丢字段,`jumpPlayer` 生产 0 调用)。
       判据(地面 / 冷却)在世界侧 `jumpPlayer` 的入口一处判 —— 房间只搬运意图,
       并把**结果**(含拒绝理由)记进 `lastJumpReport`:不记的话「按了空格没反应」
       与「空格没到」在断言里不可区分。
       ⚠️ 放在位置写入**之后**:起跳要在地面(`z === 0`),先写位置再判,
          语义才是「站在这一格起跳」。 */
    if (intent.jump === true) {
      this.lastJumpReport = this.applyJumpIntent(userId);
    }

    /* 2 再把**权威值**投影到 state。
       有世界就从权威读回(含击退/搬运的结果);没有世界就只有声明值可写。
       ★ z 也从权威读回(2026-11-16 接通;**WS-FND-147 起口径更严格**):
       `applyPlayerMove` 只在「刚体静止且服务端没动过 z」时才采纳 `intent.z`,
       空中 / 落地 / 蹦床 / 落穴 / 台阶这些**服务端自己产生的高度变化**一律以刚体为准
       (裁决见 `WorldSim.lastZAuthority`)。⇒ 客户端声明的 z **只是建议值**:
       `room.ts` 只搬运它、**不判**它,也不把它当最终值(与 x/y 同一口径 ——
       判定只在世界侧一处,理由见 `applyPlayerMove` 的「不制造第二份等效实现」)。
       `host.playerPosition` 的 `z` 是**可选**的(老世界源只回 x/y)⇒ 回退到声明值。

       ★ WS-FND-178(P1):权威值**无条件**先读一次(修前只在 `p` 存在时读,且读完
       只用来投影)。读回的值同时是**水位重锚**的输入 —— 世界可能采纳了这组坐标却把
       刚体放到别处(空中 / 落地 / 台阶的 z 由服务端裁决,见 `WorldSim.lastZAuthority`),
       水位若继续停在申报值,判据的参考点就与权威刚体不一致(下一包按权威起算 ⇒ 误判)。
       投影与水位取自**同一次读数**:两处各读一次就等于又造了一份基准。 */
    const auth = this.hostPositionOf(userId);
      /* ★ 基准点 A(正常放行):客户端**能读到的**那一份 = 本包处理**完**之后的权威刚体。
         下一包的 `authorityDrift` 从它起算 ⇒ 玩家自己这一步**不会**被算成「世界自位移」。
         (拿「进入本包**之前**的权威」当基准,会把玩家的每一步都记成世界位移 ⇒
         真作弊包被误归 `stale`,`FND178-5` 当场红 —— 第一版就是这么错的。) */
      this.lastMoveAuthority.set(userId, { x: auth?.x ?? intent.x, y: auth?.y ?? intent.y });
    const p = this.state.players.find((x) => x.id === userId);
    if (p) {
      p.x = auth?.x ?? intent.x;
      p.y = auth?.y ?? intent.y;
      p.z = auth?.z ?? intent.z;
    }
    /* 没有世界 / 旧世界源(拿不到权威)⇒ 三个值退回声明值:那正是 `checkMove`
       放行时已经写进水位的东西 ⇒ 该分支逐位不变(不制造第二种基准)。 */
    this.ac.syncWatermark(
      userId,
      auth?.x ?? intent.x,
      auth?.y ?? intent.y,
      auth?.z ?? intent.z,
    );
    this.touch(this.clock.nowMs());
    return v;
  }

  /**
   * ★ WS-FND-135(P1):`applyMove` 因**世界侧拒收**而**未落地**的次数。
   *
   * 修前这个数是**不可观测的 0**(返回值被丢弃):世界拒绝了、房间照旧报成功、
   * 水位照旧推进 —— 三件事同时静默。有它之后,「世界拒收」在断言里可分辨
   * (判据见 `tests/WS-FND-135`)。
   */
  worldMoveRejects = 0;

  /**
   * 最近一次**世界侧拒收**是否**真的**被回滚掉了窗口(诊断用;`false` 还表示
   * 「反作弊状态里没有这个玩家」或「拿不到快照」—— 两种情形都不该被当成
   * 「回滚过了」)。`null` = 从未发生世界侧拒收。
   */
  lastMoveWorldReject: boolean | null = null;

  /**
   * ★ 每个玩家**上一次移动包到达时**的权威刚体(x/y)。
   *
   * 用途只有一个:`applyMove` 顶部用它算出「**世界自己**自上一包以来把刚体挪了多远」,
   * 喂给 `ac.noteAuthorityDrift` —— 那正是客户端那一包发出时**不可能知道**的位移,
   * `checkMove` §6.1 据此把这一包归入 `stale`(照样拒绝,但不计违规、不加分)。
   *
   * ⚠️ 为什么**不**在 AC 里用水位之差推:`水位`(`lastX/lastY/lastZ`)是**判据的参考点**,
   * 回滚 / 测试注入都会让它与权威不一致 ⇒ 拿它推位移等于「水位被改坏就换来宽限」,
   * 而那正是 `WS-FND-135` 注入负对照守的东西。这里是**房间自己**的权威读数,与水位解耦。
   *
   * 与席位同生命周期:离场走 `clearSeatTraces`(否则每个进过房的 id 都留一条)。
   */
  private lastMoveAuthority = new Map<string, { x: number; y: number }>();

  /**
   * ★ WS-FND-122:把一条**起跳意图**交给世界侧,并把它回的形态**原样**记下。
   *
   * 为什么这一段单独抽出来(而不是三行 inline):
   * 「宿主没实现」这条分支必须有一句**可读的理由**(`NO_WORLD`),
   * 否则 `jumped:false` 会同时表示「跳不了」与「这条链没接」——
   * 正是本仓反复记的静默形态。
   */
  private applyJumpIntent(userId: string): JumpReport {
    const host = this.worldSaveHost;
    if (host === null || typeof host.tryPlayerJump !== 'function') {
      return { playerId: userId, jumped: false, reason: 'NO_WORLD', vz: null };
    }
    const out = host.tryPlayerJump(userId);
    return {
      playerId: userId,
      jumped: out.jumped === true,
      reason: out.reason ?? 'UNKNOWN',
      vz: out.vz ?? null,
    };
  }

  /**
   * 最近一次**起跳意图**的结果;`null` = 还没有带 `jump` 的移动报文。
   *
   * 与 `lastAttackReport` 同一取舍:`null` 让「没接线 / 没按空格」与
   * 「按了但被拒」在断言里可区分。
   */
  lastJumpReport: JumpReport | null = null;

  /**
   * 攻击报文 → 反作弊闸 → **模拟层结算**(US2/task-47 接线)。
   *
   * ## 接线前 vs 接线后(实测)
   *
   * 接线前 `applyAttack` 只做 `ac.attack` 并丢弃结果:
   * ```
   * room.ts:638-642  applyAttack → this.ac.attack(...) → pendingViolations.push → return v
   * ```
   * 实测:玩家的生物 hp 60 → 攻击一次 → **60**(`lastHits` 长度 0、`hitCount` 0)。
   * 即「按攻击键什么都不发生」。
   *
   * ## 协议设计(为什么是 `mobId` 而不是坐标/最近敌人)
   *
   * 报文携带**意图**:打**哪一只**(`mobId`)。
   * - 客户端**不传**坐标:位置权威在 `physics.bodies`,由 `applyMove`
   *    **经 `host.applyPlayerMove` 写入**(task-58 起为真)。
   *    ⚠️ 本句此前写「由 `applyMove` 写入」而当时**并没有**这条写路径
   *    (全仓写 `physics.bodies` 的位置:**0 处**)—— 注释说的是**方向**,
   *    不是**事实**。task-58 补齐了写入,本句才成为对事实的陈述。
   *   若让客户端传目标坐标,等于把「我在哪」这个判据交回客户端。
   * - 客户端**不传** `level` / `wearing` / `weaponId` / `comboMul`:
   *   这些是面板数据,一律由模拟层从权威档案派生
   *   (`attackMobAuthorized` 的签名里根本没有它们)。
   * - 服务端**不信任** `mobId` 本身 —— 它只是「我想打这只」,
   *   能否打到由两道闸决定(AOI 活跃区 + 武器 `reach`)。
   *
   * ⇒ 客户端的自由度只剩「选择目标」,而**目标的合法性与可达性全在服务端**。
   * 这是 CR-14 U1/U2 那族纪律在网络入口上的兑现。
   *
   * ★ WS-FND-122:**`useSkill`(按了 Q)是报文里唯一的第二个意图位**。
   *   它只表达「我按了 Q」,技能定义/倍率/段数一律由模拟层从**当前武器**取
   *   (`skillOf` / `planSkillHits`)—— 与上面「不传面板数据」同一条纪律。
   *   没有技能可放 ⇒ 世界侧回 `rejected:'NO_SKILL'`,回执照实带上,**零副作用**。
   *
   * @param mobId 客户端指定的目标;缺省/非法时按「无目标」处理(不结算)。
   * @param useSkill `true` = 本次是 `[Q]` 技;只接受字面 `true`(运输层已收窄)。
   */
  applyAttack(userId: string,claimedBonus=0,mobId?:string,useSkill=false,originalGrowthToken?:object):Verdict {
    const growthAttack=readOriginalGrowthStrikeCarrier<ReturnType<WorldSaveHost['attackMobAuthorized']>>(
      originalGrowthToken,this,this.worldSaveHost,userId,mobId,claimedBonus,useSkill);
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return {allowed:false,worldRejected:true};
    if(this.isDawnTwoWaterlinesRoom())return {allowed:false,worldRejected:true};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {allowed:false,worldRejected:true};
    if(this.isSugarOwnLocalRoom())return {allowed:false,worldRejected:true};
    if(this.isOriginalOwnNightRackShiftRoom())return {allowed:false,worldRejected:true};
    if(this.isOriginalWindShiftOrderRoom())return {allowed:false,worldRejected:true};
    if(this.isOriginalOwn711Room()&&!isActualOriginalOwn711RoomBasicInvocation(this,userId,mobId,claimedBonus,useSkill)||
        (originalGrowthToken!==undefined&&growthAttack===null)||
        (growthAttack===null&&!originalOrdinaryPlayFrameMayAdvance(this))||this.nativeBountyOwnColdHeld(userId)||
        this.nativeTownStorageHeld(userId)){
      // Existing room refusal before AC/world: do not return an older room-wide attack report.
      this.lastAttackReport=null;
      this.lastAttackSettled=false;
      this.lastAttackRejection='WORLD_REJECTED';
      return {allowed:false,worldRejected:true};
    }
    /* ★ WS-FND-135(P3):**只判定、不提交**冷却水位 —— 提交推迟到「真的结算了」
       的那一刻(见本方法尾部)。修前第一行就把 `lastAttackTick` 推到当前 tick,
       于是「没有世界 / 报文没带 mobId / 世界回 `NO_SKILL` / 超射程」这四种
       **零伤害**的攻击白占 8 帧冷却(`baseAttackIntervalS = 0.4s` = 8 帧),
       表现是「按了没反应,还得再等 8 帧」。
       ⚠️ 其中「报文没带 `mobId`」这一类另有一套细分:**首次**不占冷却,**同一帧内第二次**
          交给攻速闸(否则畸形报文能当无限额度的探测口)——推导见本方法中段「细分」注释。 */
    const atkTick = this.state.meta.tick;
    const attackMember = nativeV1PickupRooms.has(this) ? this.members.get(userId) : undefined;
    const attackAttempt = attackMember === undefined ? null : {};
    if (attackMember !== undefined && attackAttempt !== null) {
      this.nativeBasicWildlifeHits.delete(attackMember);
      this.nativeBasicWildlifeAttackAttempt.set(attackMember, attackAttempt);
    }
    const v = this.ac.attackPreview(userId, atkTick, claimedBonus);
    if (v.violation) this.pendingViolations.push(v.violation);
    if (!v.allowed) {
      this.lastAttackReport = null;
      this.lastAttackSettled = false;
      this.lastAttackRejection = 'RATE';
      return v;
    }

    /* 反作弊放行后才结算。没有世界 / 没有目标 ⇒ 只记「闸后无执行」,不谎报成功。

       ★ 细分(第九轮:畸形请求 vs 世界侧拒绝)—— 两条已钉死的判据在这里相撞:
       ```text
       WS-FND-135 FND135-12  无世界 / 无 mobId / NO_SKILL / 目标不在册 ⇒ **不占冷却**
                             (第一次畸形请求之后 `lastAttackTick` 必须仍是 -9999,
                              同帧第二次也仍放行)
       WS-07 G04 / WR-14 U2-b 「同一 tick 二次攻击应被拒」—— 第一次畸形请求不吃
                              冷却 ⇒ 第二次会被放行(修前吃冷却,故被拒)
       ```
       ⇒ 这两个场景之间**唯一可观测的差别不是「畸形 / 世界侧」**,而是「同一帧内是否
       重复」:`FND135-12(a)` 是「有 mobId、无世界」,`G04` 是「无 mobId、无世界」——
       两次调用落在**同一个分支**上,单看第一次的入参根本区分不出它们谁是谁。
       ⇒ 口径:① **首次**畸形请求不占冷却(它是零效果的尝试,FND135-12 的裁决);
              ② **同一帧内第二次**同类畸形请求不再是尝试,是重试/探测 ⇒ 交给攻速闸。
       ②不另造判决:提交该帧水位后让 `attackPreview` 复判 —— ATTACK_RATE 的判决与
       违规只由 `previewAttack` 一处产出(不给同一件事造第二个出处)。
       ⚠️ 「重复」只在**同一帧**内成立:①不推进水位 ⇒ 下一帧的畸形请求仍按①处理
          (与 FND135-12 的「畸形请求不占冷却」逐字一致)。 */
    const host = this.worldSaveHost;
    if (typeof mobId !== 'string' || mobId === '') {
      /* ② 同一帧内的第二次:提交水位 ⇒ 复判必然 ATTACK_RATE(闸自己给判决与违规)。 */
      if (this.lastTargetlessAttackTick.get(userId) === atkTick) {
        this.ac.commitAttackOf(userId, atkTick);
        const again = this.ac.attackPreview(userId, atkTick, claimedBonus);
        /* ★ 第十轮 P2:同帧第二次畸形攻击的违规**也要**进流水 —— 修前这里与
           `:3142` 不同:复判确实产出了 ATTACK_RATE,却没人把它推给 `room_events`
           (drainViolations 只认 pendingViolations)⇒ 攻击刷屏在存档里**零痕迹**。 */
        if (again.violation) this.pendingViolations.push(again.violation);
        this.lastAttackReport = null;
        this.lastAttackSettled = false;
        this.lastAttackRejection = 'RATE';
        return again;
      }
      /* ① 首次:只记账、零结算、**不碰冷却水位**。 */
      this.lastTargetlessAttackTick.set(userId, atkTick);
      this.lastAttackReport = null;
      this.lastAttackSettled = false;
      this.lastAttackRejection = host === null ? 'NO_WORLD' : 'NO_TARGET';
      return v;
    }
    /* 「有目标但没有世界」与「目标不在册」同属世界侧/装配侧事实 ⇒ 同样不占冷却。 */
    if (host === null) {
      this.lastAttackReport = null;
      this.lastAttackSettled = false;
      this.lastAttackRejection = 'NO_WORLD';
      return v;
    }

    /* 非原生旧宿主的普攻仍省略第三实参；Q 保留既有意图。
       仅原文件原生 WorldSim 能在同一次授权调用内观察真实伤害。 */
    const nativeProof = !useSkill && attackMember !== undefined && attackAttempt !== null
      ? this.prepareOwnNativeBasicWildlifeHit(attackMember, attackAttempt, host, mobId, atkTick) : null;
    const authorized = growthAttack!==null?growthAttack.attack():nativeProof !== null ? nativeProof.direct.attack() : useSkill
      ? host.attackMobAuthorized(userId, mobId, { useSkill: true })
      : host.attackMobAuthorized(userId, mobId);
    const hit = authorized.hit;
    this.lastAttackReport = {
      tick: this.state.meta.tick,
      playerId: userId,
      mobId,
      outcome: authorized.outcome,
      hpLoss: hit?.hpLoss ?? 0,
      finalDamage: hit?.result.finalDamage ?? 0,
      hit: hit !== null,
      outOfReach: hit?.result.outOfReach ?? false,
      dodged: hit?.result.dodged ?? false,
      useSkill,
      rejected: authorized.rejected ?? null,
    };

    /* ★ WS-FND-135(P3):**成功才提交**冷却水位。
       「成功」的判据是**世界侧真的结算了一段伤害**:
       ```
       authorized.rejected === null   世界没拒(不是 NO_SKILL / DOWNED / OUT_OF_AOI …)
       hit !== null                   拿到了结算对象(生物不在册 ⇒ hit === null)
       !hit.result.outOfReach         不是超射程(公式第 0a 步会把它标出来)
       ```
       三者缺一都不提交 ⇒ 那次攻击不占冷却。**提交用 `preview` 时那一帧的 tick**
       (`atkTick`,不是重新取的 `meta.tick`):否则同帧内 `step()` 推进帧号后
       「提交一个更小的 tick」会被单调水位吞掉,冷却悄悄消失。 */
    const settled = authorized.rejected === null && hit !== null && hit.result.outOfReach !== true;
    this.lastAttackSettled = settled;
    /* `rejected` 为 null 却仍没结算(**生物不在册** ⇒ `hit === null`,
       见 `attackMobAuthorized` 的 `rt === null` 分支)与「超射程」是两件事 ⇒
       理由分开写,不合并成一个 `OUT_OF_REACH`(那是「判据退化成读文本」的近亲)。 */
    this.lastAttackRejection = settled
      ? null
      : (authorized.rejected ?? (hit === null ? 'NO_TARGET_MOB' : 'OUT_OF_REACH'));
    if (settled) {
      if(growthAttack===null)this.ac.commitAttackOf(userId,atkTick);
      else if(!growthAttack.defer(()=>this.ac.commitAttackOf(userId,atkTick)))
        throw Error('Original growth same-frame cooldown could not be staged');
    }
    if (nativeProof !== null && settled && hit !== null && !hit.result.dodged && attackMember !== undefined) {
      try {
        const observed = nativeProof.direct.observe(hit);
        if (observed !== null && nativeProof.current() && observed.current()) {
          this.nativeBasicWildlifeHits.set(attackMember, Object.freeze({
            fact: observed.fact, current: () => nativeProof.current() && observed.current(),
          }));
        }
      } catch { /* No new personal proof when native observation is uncertain. */ }
    }
    return v;
  }

  /**
   * ★ WS-FND-135(P3):上一次攻击**是否真的结算了**(冷却水位有没有被提交)。
   *
   * 为什么必须单独可读:`lastAttackReport` 只在**走到世界**时才有值,
   * 而「压着冷却却没打出去」这一族(`NO_WORLD` / `NO_TARGET` / `NO_SKILL` /
   * `OUT_OF_REACH`)在修前**完全不可观测** —— 客户端只觉得卡,判据侧看不出原因。
   * `null` = 还没有过攻击报文。
   */
  lastAttackSettled: boolean | null = null;
  /**
   * ★ 同一帧内的**重复畸形请求**判定位(`applyAttack` 用):`userId` → 该玩家上一次
   * 「报文没带 `mobId`」的那一帧。
   *
   * 存在的唯一理由见 `applyAttack` 里那段裁决:畸形请求**本身不占冷却**
   * (WS-FND-135-12 钉死),只有「同一帧内第二次」才按攻速闸处理(WS-07 G04);
   * 而两次调用之间**唯一可观测的差别**就是「这一帧有没有用过」,故必须留下这个帧号。
   * 读写都只在 `applyAttack` 一处,且每帧**覆盖写同一个 key** ⇒ 不随帧数增长
   * (条目数 = 攻击过的玩家数)。
   */
  private readonly lastTargetlessAttackTick = new Map<string, number>();

  /**
   * 上一次攻击**没有结算**的原因(`null` = 结算了,或还没有过攻击报文)。
   * 取值:`'RATE' | 'NO_WORLD' | 'NO_TARGET' | 'OUT_OF_REACH' | 'WORLD_REJECTED' | <世界侧 rejected>`。
   * WORLD_REJECTED:房间已有写入保护拒绝,尚未进入 AC 或世界结算。
   */
  lastAttackRejection: string | null = null;

  /**
   * 上一次攻击结算的实际结果;`null` = **没有发生结算**。
   *
   * 与 `lastSaveReport` 同一取舍:`null` 让「没接线」与「接了但这次没打中」
   * 在断言里**可区分**,而不是都表现为「无事发生」。
   */
  lastAttackReport: AttackReport | null = null;

  private readonly nativeBasicWildlifeAttackAttempt=new WeakMap<MemberSession,object>();
  private readonly nativeBasicWildlifeHits=new WeakMap<MemberSession,Readonly<{
    fact:NativeBasicWildlifeHit;current:()=>boolean;
  }>>();

  private prepareOwnNativeBasicWildlifeHit(member:MemberSession, attempt:object, host:WorldSaveHost, mobId:string, tick:number) {
    try{
      const native=nativeV1PickupRooms.get(this),actor=member.userId,role=member.role;
      if(!native||this.swordSource!==null||host!==native.host||this.db!==native.db||
          isV1SwordNativeDb(native.db)||this.status!==RoomStatus.OPEN||!member.connected||
          this.memberPresence(member)!==MemberPresence.ACTIVE||this.members.get(actor)!==member||
          this.state.meta.tick!==tick||this.id!==native.host.roomId)return null;
      const world=native.host,state=this.state,gen=this.memberGens.get(actor),row=this.playerState(actor),
        raw=SqliteDb.prototype.connection.call(native.db);
      if(gen===undefined||row?.id!==actor||raw.nativeTransactionStatusSupported!==true)return null;
      const current=()=>nativeV1PickupRooms.get(this)===native&&this.swordSource===null&&this.status===RoomStatus.OPEN&&
        this.db===native.db&&this.worldSaveHost===world&&this.id===world.roomId&&this.state===state&&state.roomId===this.id&&
        sameNativeWorldMethod(world,'captureNativeBasicWildlifeHit')&&
        this.nativeBasicWildlifeAttackAttempt.get(member)===attempt&&
        state.meta.tick===tick&&member.connected&&member.role===role&&this.memberPresence(member)===MemberPresence.ACTIVE&&
        this.members.get(actor)===member&&member.userId===actor&&this.memberGens.get(actor)===gen&&this.playerState(actor)===row&&
        SqliteDb.prototype.connection.call(native.db)===raw&&raw.isTransactionActive?.()===false&&
        !world.ordinaryAssetCommitUnknownFor(native.db,this.id);
      if(!current())return null;
      const direct=world.captureNativeBasicWildlifeHit(actor,mobId);
      return direct!==null&&current()?Object.freeze({direct,current}):null;
    }catch{return null;}
  }

  /** Same already-admitted native member only. This fact expires with the
   * original frame/body and has no task, reward, ownership or action grant. */
  readOwnNativeBasicWildlifeHit(member:MemberSession):NativeBasicWildlifeHit|null{
    const entry=this.nativeBasicWildlifeHits.get(member);
    try{return entry!==undefined&&entry.current()?entry.fact:null;}catch{return null;}
  }

  /**
   * 反作弊物品检查 —— **权威值一律由服务端派生**(CR-14 U1)。
   *
   * 早期版本由调用方(网络层)把 `allowedSources` / `capacity` / `beforeTotal`
   * 三个值**从客户端报文里取**后传进来 ⇒ 判据由客户端决定,等价于该检查不存在:
   * 自带 `allowedSources` 可凭空产出物品、自报 `capacity` 可绕过容量、
   * `beforeTotal` 由本帧 ops 反推使 `NEGATIVE` 分支恒不可达。
   *
   * 现在只接受客户端的 `ops`(它**本就该**来自客户端:玩家要买/卖什么),
   * 其余四个由本方法从服务端状态算:
   *
   * - `allowedSources`:本 tick 服务端认可的合法产出集合 —— 由 `grantedSources`
   *   显式授予(掉落/合成在授予时登记),**客户端无法自行扩集**;
   * - `beforeTotal`:★ **已落盘基线 + 本房间账**。`db` 侧的 `ai_item_instances`
   *   全仓**没有生产写入口**(`addItemInstance` 只有测试调用),故它单独用只能是
   *   一个恒 0 的基准 —— 那会让容量闸在 db 模式下**恒失效**(连发 N 次每批都判
   *   `0 + net`,累不到上限;而单批 ≥ 容量 反被误判 `OVERFLOW`)。
   *   ⇒ 基准由**同一批 ops 的产物**给出:`inventoryTotals`(本房间账,见
   *   `applyItemTotalDelta` / `projectInventoryTotalFor`),库值只当**已落盘**那部分。
   * - `beforeByItem`:★ **按件**权威账(`itemCounts`,与 `authoritativeItemCount`
   *   同一份)。只有它才判得住「扣一件自己没有的东西」—— 总量判据守恒的是**别人**的
   *   件数(见 `InventoryCheckInput.beforeByItem`)。
   * - `capacity`:来自等级(`carrySlotsAt`),不是客户端自报值。
   *
   * @param input.ops 客户端提交的增减操作(唯一可信来自客户端的部分)
   */
  applyInventory(
    userId: string,
    input: { ops: readonly InventoryOp[] },
  ): ReturnType<AntiCheatRoom['inventory']> {
    if(this.isOriginalOwn711Room())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isOriginalOwnSaltBeaconRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isDawnTwoWaterlinesRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isSugarOwnLocalRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isOriginalOwnNightRackShiftRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.isOriginalWindShiftOrderRoom())return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.nativeBountyOwnColdHeld(userId))return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    if(this.nativeTownStorageHeld(userId))return {allowed:false,afterTotal:this.authoritativeItemTotal(userId)};
    const craft = this.craftInventoryInputs.get(input);
    if (craft !== undefined && craft.actorId !== userId) throw new Error('CRAFT inventory basis belongs to another actor');
    const seat = this.members.get(userId);
    const assetBag = seat?.connected === true ? this.ordinaryStarterReads.get(seat)?.assetBag : undefined;
    const r = this.ac.inventory(userId, {
      tick: this.state.meta.tick,
      ops: input.ops,
      allowedSources: this.grantedSourcesFor(userId),
      beforeTotal: craft === undefined ? this.authoritativeItemTotal(userId) :
        craft.persisted + (this.inventoryTotals.get(userId) ?? 0),
      /* ★ 按件判据(唯一汇点):`itemCounts` 是同一批 ops 的产物,和
         `authoritativeItemTotal`/`authoritativeItemCount` 同源。
         ⚠️ 这一行是**判据本身**,不是可选项:去掉它,负 delta 就只剩总量判据,
         `{"itemId":733,"delta":-5}`(实际只有 2 件)会被放行并被静默夹零
         (由 `tests/WS-FND-129` 的 A/B 钉住)。 */
      beforeByItem: new Map(this.itemCounts.get(userId) ?? []),
      capacity: this.carryCapacityOf(userId),
    });
    if (r.violation) this.pendingViolations.push(r.violation);
    /* 通过的合法操作要落到总量记账上,否则下一次 beforeTotal 仍是旧值 ——
       那会让「总量守恒」这层在连续操作间隔里失真。 */
    if (r.allowed) {
      this.applyItemTotalDelta(userId, input.ops);
      /* ★ 按件权威账的**唯一**写入口(与总量记账同一时机、同一前提:只有放行的 ops 才算)。
         放在这里而不是 `use_item` 里:那里只该**读**,写会让「谁改的账」出现第二个来源。 */
      this.applyItemCountDelta(userId, input.ops);
    }
    /* 第 8 项:通过后立刻把**总量**按明细重算一次(契约 §2.3「变更时投影」)。
       ⚠️ 必须在 applyItemTotalDelta **之后** —— 否则重算读的是变更前的明细。
       ⚠️ 这条与 applyItemTotalDelta 不是重复:后者是纯内存模式的**退路缓存**,
          前者是**权威重算**(走明细)。host 提供明细时以**重算**为准
          (见 projectInventoryTotalFor 与 projectInventoryTotal 的 docblock)。 */
    this.projectInventoryTotalFor(userId);
    if (r.allowed && assetBag !== undefined && input.ops.length > 0 &&
        input.ops.every((op) => op.delta < 0) && this.inventoryTotals.get(userId) === 0 &&
        assetBag.isCurrent()) {
      const counts = this.itemCounts.get(userId);
      assetBag.emptied = counts !== undefined && counts.size > 0 &&
        [...counts].every(([id, n]) => Number.isSafeInteger(id) && id > 0 && n === 0);
    }
    return r;
  }

  /**
   * 服务端认可的「可产出来源集合」。
   *
   * 这是 CR-14 U1 的修复核心:`checkInventory` 判 `allowedSources.has(source)`,
   * 所以这个集合**必须**由服务端持有。授予发生在掉落/合成时
   * (见 `grantItemSource`),每 tick 末由 `expireItemSources` 清理。
   */
  private grantedSourcesFor(userId: string): ReadonlySet<string> {
    return this.grantedSources.get(userId) ?? EMPTY_SOURCE_SET;
  }

  /**
   * 授予一个合法产出凭证 —— **只有服务端逻辑可以调用**。
   *
   * 典型调用点:掉落结算(`damageMob` 之后)、合成成功(`alchemy` 出口)。
   * 凭证带 tick,过期即失效;重复授予同一 source 是幂等的。
   */
  grantItemSource(userId: string, source: string): void {
    if(this.isNineRegionRoom())return;
    if(this.isOriginalOwn711Room())return;
    const cur = this.grantedSources.get(userId);
    if (cur) cur.add(source);
    else this.grantedSources.set(userId, new Set([source]));
  }

  /** 清掉所有产出凭证。每 tick 末调用 —— 凭证**不跨 tick 累积**。 */
  expireItemSources(): void {
    this.grantedSources.clear();
  }

  /**
   * **撤销**一张已登记的产出凭证(审计 P3:先登记后正向失败必须回撤)。
   *
   * 修前这里只有「授予」(单调增)与「tick 末清空」两档,于是**发放被拒**的令牌
   * 会留在集合里到 tick 末 —— 同一 tick 内任何另一条分支拿同一张串去铸 +delta,
   * `checkInventory` 都会按「服务端登记过」放行。那条口径正是凭证链要堵的洞。
   *
   * 幂等:串不在集合里 ⇒ 什么都不做(重复撤销安全,`expireItemSources` 之后也安全)。
   * 唯一的生产调用点是 `actions/item_source.ts` 的 `unbindItemSource`(它拿的是
   * `bindItemSource` 铸出来的那张),不开放给动作层裸调。
   */
  revokeItemSource(userId: string, source: string): void {
    this.grantedSources.get(userId)?.delete(source);
  }

  /**
   * 权威库存总量 = **已落盘基线 + 本房间账**。
   *
   * ## ★ 为什么不是「有 db 就读 db」(db 模式容量闸失效的修点)
   *
   * 修前这里是 `if (this.db) return totalItemsOf(this.db, userId)`。
   * 而 `totalItemsOf` 读的是 `ai_item_instances`,这张表**全仓没有生产写入口**
   * (`addItemInstance` 只有测试调用;生产只在内存里记 `inventoryTotals` /
   * `itemCounts`)⇒ db 模式下基准**恒为 0**:
   * ```
   * 连发 20 条 +1  每批都判 (0 + 1) ≤ capacity ⇒ **全部放行**,累不到上限
   * 单批 +9(capacity 8)⇒ 0 + 9 > 8 ⇒ **误判 OVERFLOW**(明明背包里没几件)
   * ```
   * ⇒ 判据用的基准与写账路径更新的是**两份不同的账**,这就是那条「容量闸失效」。
   *
   * ## 修法:基准取**同一权威源**(与写入路径同源),库值只当已落盘那部分
   *
   * `db` 侧是**已落盘**基线(载荷 = 本房间之前存下来的量),`inventoryTotals`
   * 是本房间**未落盘**的增量账 —— 两者相加才是「现在真实的持有量」。
   * `db === null`(纯内存/测试模式)时没有任何已落盘部分,退化为纯房间账。
   *
   * ⚠️ 如实记录边界:今天生产**没有**把 ops 写进 `ai_item_instances` 的路径,
   * 故 db 那一项在生产上恒为 0(两账相加 = 房间账);若将来补上写库,
   * 本式的语义正好变成「持久 + 增量」,不需要改判据 —— 但**必须**同时保证
   * 写库与写房间账是同一批 ops(否则这里会变成双重计数)。这条由
   * `tests/WS-FND-129` 的「基准与写入同源」判据钉住。
   *
   * 记账仍由服务端维护,**绝不取自客户端**。
   */
  authoritativeItemTotal(userId: string): number {
    const local = this.inventoryTotals.get(userId) ?? 0;
    if (this.db) {
      try {
        return totalItemsOf(this.db, userId) + local;
      } catch {
        /* 库不可用(如未建表)时退回本地记账。刻意不抛:网络层不该因
           持久层故障而拒掉全部合法操作;但记账仍走服务端口径。 */
      }
    }
    return local;
  }


  /** Selected town #513 only. The original AC verdict happens in the real
   * native cold root; the existing actual warm bag publishes after a known
   * commit, never through a fabricated local container or a second AC. */
  private readonly nativeTownStorageHolds=new Map<string,OriginalTownStorageHold>();
  private readonly nativeTownStorageRetainedLocalSources=new WeakSet<OrdinaryStarterRead>();
  private readonly nativeTownStorageVerifiedSeats=new WeakMap<MemberSession,Readonly<{actor:string;generation:number;token:string}>>();
  /** Read-only exact old verified admission, not a new token or role. */
  originalTownStorageVerifiedActor(actor:string):boolean{
    if(!originalTownStorageSelected(this)||typeof actor!=='string'||actor.length===0)return false;
    const seat=this.members.get(actor),verified=seat===undefined?undefined:this.nativeTownStorageVerifiedSeats.get(seat);
    return seat?.connected===true&&seat.userId===actor&&seat.token!==null&&verified!==undefined&&verified.actor===actor&&
      verified.generation===this.memberGens.get(actor)&&verified.token===seat.token;
  }
  private nativeTownStorageHeld(actor:string):boolean{
    return originalTownStorageSelected(this)&&this.nativeTownStorageHolds.has(actor);
  }
  /** Read-only selected generation retirement veto, never an actor grant. */
  hasOriginalTownStoragePending(source:string):boolean{
    return originalTownStorageSelected(this)&&[...this.nativeTownStorageHolds.values()].some(h=>h.source===source);
  }
  private originalTownStorageRoute(payload:ActionPayload):boolean{
    if(payload===null||typeof payload!=='object')return false;
    if(Object.prototype.hasOwnProperty.call(payload,'ownStorage'))return true;
    return originalTownStorageSelected(this)&&typeof payload.x==='number'&&typeof payload.y==='number'&&
      Number.isFinite(payload.x)&&Number.isFinite(payload.y)&&Math.floor(payload.x)===TOWN_OWN_STORAGE.x&&
      Math.floor(payload.y)===TOWN_OWN_STORAGE.y;
  }
  private originalTownStorageAction(actor:string,payload:ActionPayload):ActionOutcome{
    const ctx=this.actionContextFor(actor,RoomAction.USE_OWN_CHEST,payload),gate=ctx.authorize(actor,RoomAction.USE_OWN_CHEST);
    const req=readOriginalTownOwnStorageRequest(payload);
    if(!req||!originalTownStorageSelected(this))return !gate.allowed?{ok:false,kind:'PERMISSION',reason:gate.reason}:
      {ok:false,kind:'INVALID',reason:'本人原镇仓储需本次已确认的仓储面板'};
    const head={kind:TOWN_OWN_STORAGE.kind,owner:actor,room:'play',siteId:TOWN_OWN_STORAGE.siteId,
      x:TOWN_OWN_STORAGE.x,y:TOWN_OWN_STORAGE.y,op:req.op,ref:req.ref};
    const reply=(state:'listed'|'committed'|'readback'|'refused'|'unknown',extra:EffectRecord={},reason?:string):ActionOutcome=>{
      const ok=state==='listed'||state==='committed'||state==='readback';
      return {ok,kind:ok?'OK':'INVALID',...(reason===undefined?{}:{reason}),effect:{...head,state,...extra}};
    };
    const refuse=(reason='本人原仓储或当前原账未确认，本次未存取')=>reply('refused',{},reason);
    if(!gate.allowed)return refuse(gate.reason); // exact selected no-write reply; old permission is unchanged
    if(this.originalTownStorageVerifiedActor!==RoomRuntime.prototype.originalTownStorageVerifiedActor||
       !this.originalTownStorageVerifiedActor(actor))return refuse('本人原镇仓储需要已验原房间凭证');
    const unknown=(hold?:OriginalTownStorageHold)=>reply('unknown',
      hold===undefined||((req.op==='LIST'||req.op==='READBACK')&&req.ref===hold.request.ref)?{}:
        {priorRef:hold.request.ref,revision:hold.request.revision},'本人仓储结果待核，不要重做');
    const pin=pinOriginalTownStorage(this,actor),held=this.nativeTownStorageHolds.get(actor);
    if(pin===null)return held===undefined?refuse():unknown();
    const {host,db,raw,basis}=pin,seat=this.members.get(actor),generation=this.memberGens.get(actor),
      state=this.state,tick=state.meta.tick,frame=host.frame,physics=host.physics,
      body=physics.bodies.get(actor),player=this.playerState(actor),starter=seat===undefined?undefined:this.ordinaryStarterReads.get(seat);
    if(!seat?.connected||generation===undefined||!body||body.id!==actor||player?.id!==actor||
       !starter||starter.uncertain||starter.generation!==generation||
       (!starter.knownDepartureBagBasis&&!this.nativeTownStorageRetainedLocalSources.has(starter))||
       state.players.filter(p=>p.id===actor).length!==1||
       this.nativeBountyOwnColdHeld(actor)||this.questUnread.has(actor)||this.ordinaryUnreadableQuestFiles.get(actor)===db||
       this.visitLedgers.has(actor)||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
       this.id!=='play'||host.roomId!==this.id||this.db!==db||this.worldSaveHost!==host||
       Object.getPrototypeOf(this.ac)!==AntiCheatRoom.prototype||this.ac.inventory!==AntiCheatRoom.prototype.inventory||
       !sameNativeWorldMethod(host,'inventoryDetailOf')||!sameNativeWorldMethod(host,'carrySlotsOf')||
       !sameNativeWorldMethod(host,'playerPosition')||this.carryCapacityOf!==RoomRuntime.prototype.carryCapacityOf||
       this.authoritativeItemTotal!==RoomRuntime.prototype.authoritativeItemTotal||
       this.authoritativeItemCount!==RoomRuntime.prototype.authoritativeItemCount)
      return held===undefined?refuse():unknown();
    const originalKnownBasis=starter.knownDepartureBagBasis;
    const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
    const {x,y,z}=body;
    if(![x,y,z].every(Number.isFinite)||!safe(tick)||!safe(frame)||
       Math.hypot(x-TOWN_OWN_STORAGE.x,y-TOWN_OWN_STORAGE.y)>TOWN_OWN_STORAGE.reach)
      return held===undefined?refuse('请走到原镇 #513 的原 5 格范围内'):unknown();
    const stable=()=>{
      try{return this.status===RoomStatus.OPEN&&this.state===state&&state.roomId==='play'&&this.db===db&&this.worldSaveHost===host&&
        this.swordSource===null&&originalOrdinaryPlayWriterRoom(this)===null&&!this.visitLedgers.has(actor)&&
        !this.nativeBountyOwnColdHeld(actor)&&!this.questUnread.has(actor)&&this.ordinaryUnreadableQuestFiles.get(actor)!==db&&
        this.members.get(actor)===seat&&seat.userId===actor&&seat.connected&&this.memberGens.get(actor)===generation&&
        this.originalTownStorageVerifiedActor===RoomRuntime.prototype.originalTownStorageVerifiedActor&&this.originalTownStorageVerifiedActor(actor)&&
        this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&starter.knownDepartureBagBasis===originalKnownBasis&&
        (originalKnownBasis||this.nativeTownStorageRetainedLocalSources.has(starter))&&
        this.playerState(actor)===player&&state.players.filter(p=>p.id===actor).length===1&&ctx.authorize(actor,RoomAction.USE_OWN_CHEST).allowed&&
        host.physics===physics&&physics.bodies.get(actor)===body&&body.id===actor&&
        sameNativeWorldMethod(host,'inventoryDetailOf')&&host.inventoryDetailOf(actor)===null&&
        sameNativeWorldMethod(host,'carrySlotsOf')&&sameNativeWorldMethod(host,'playerPosition')&&
        this.carryCapacityOf===RoomRuntime.prototype.carryCapacityOf&&this.authoritativeItemTotal===RoomRuntime.prototype.authoritativeItemTotal&&
        this.authoritativeItemCount===RoomRuntime.prototype.authoritativeItemCount&&
        this.applyItemTotalDelta===RoomRuntime.prototype.applyItemTotalDelta&&this.applyItemCountDelta===RoomRuntime.prototype.applyItemCountDelta&&
        this.projectInventoryTotalFor===RoomRuntime.prototype.projectInventoryTotalFor&&this.ac.inventory===AntiCheatRoom.prototype.inventory;}catch{return false;}
    };
    const current=(active:boolean)=>{
      try{
        const at=ctx.hostPositionOf(actor);
        return stable()&&state.meta.tick===tick&&host.frame===frame&&body.x===x&&body.y===y&&body.z===z&&
          at!==null&&at.x===x&&at.y===y&&pin.current(active)&&stable();
      }catch{return false;}
    };
    const own=(active:boolean)=>{
      try{
        if(!pin.current(active)||!stable())return undefined;
        const rows=raw.all('SELECT id,inventory_json,updated_at FROM main.users WHERE id=?',[actor]),r=rows[0];
        return rows.length===1&&r?.id===actor&&typeof r.inventory_json==='string'&&safe(r.updated_at)&&
          pin.current(active)&&stable()?{json:r.inventory_json,stamp:r.updated_at}:undefined;
      }catch{return undefined;}
    };
    const warm=(emptyKnown:boolean):OriginalTownStorageWarm|undefined=>{
      try{
        if(!stable())return undefined;
        const bag=this.itemCounts.get(actor),counter=this.inventoryTotals.get(actor),counts=new Map<number,number>(),rawCounts=new Map<number,number>();
        // The old true canonical-empty admission deliberately installs no maps.
        if(bag===undefined&&counter===undefined)return emptyKnown?{bag,counter,counts,rawCounts,total:0}:undefined;
        if(bag===undefined||!safe(counter))return undefined;
        for(const[id,n] of bag){
          if(!safe(id)||id===0||!safe(n))return undefined;
          rawCounts.set(id,n);if(n>0)counts.set(id,n);
        }
        return counts.size<=PLAYER_LEDGER_ITEM_MAX&&[...counts.values()].reduce((sum,n)=>sum+n,0)===counter
          ?{bag,counter,counts,rawCounts,total:counter}:undefined;
      }catch{return undefined;}
    };
    const matches=(a:OriginalTownStorageWarm|undefined,b:{counts:ReadonlyMap<number,number>;total:number})=>
      a!==undefined&&a.total===b.total&&a.counts.size===b.counts.size&&[...b.counts].every(([id,n])=>a.counts.get(id)===n);
    const sameRaw=(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>)=>
      a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
    const drawerOf=(rawJson:string)=>{
      // Literal old uninitialized row is a known absent drawer under this
      // actual generation, not a canonical bag/write receipt.
      return rawJson==='{}'?emptyOriginalTownStorage(basis):readOriginalTownOwnStorageCold(rawJson,basis)?.drawer??null;
    };
    const isEmpty=(rawJson:string)=>rawJson==='{}'||readOriginalTownOwnStorageCold(rawJson,basis)?.total===0;
    const positive=(state:'listed'|'committed'|'readback',drawer:OriginalTownStorageWire,
        image:OriginalTownStorageWarm,extra:EffectRecord={}):ActionOutcome=>{
      const rows=Object.freeze(originalTownStorageRowsOf(drawer).map(row=>Object.freeze(row)));
      const out=reply(state,{revision:originalTownStorageRevisionOf(drawer),rows,...extra});
      if(out.effect===undefined)return unknown(held);
      Object.freeze(out.effect);Object.freeze(out);
      const physicalRead=()=>pin.currentStoredSite(false)||state==='listed'&&drawer[3]===0&&pin.currentUnstoredSite();
      try{
        if(this.inventoryOf!==RoomRuntime.prototype.inventoryOf||!current(false)||!physicalRead())return unknown(held);
        const cold=own(false),currentDrawer=cold===undefined?null:drawerOf(cold.json);
        if(!cold||currentDrawer===null||JSON.stringify(currentDrawer)!==JSON.stringify(drawer))return unknown(held);
        const inv=this.inventoryOf(actor),sameBag=()=>{
          const actual=warm(image.total===0),actualCold=own(false);
          return current(false)&&physicalRead()&&actual!==undefined&&actual.bag===image.bag&&actual.counter===image.counter&&
            matches(actual,image)&&sameRaw(actual.rawCounts,image.rawCounts)&&actualCold!==undefined&&actualCold.json===cold.json&&
            actualCold.stamp===cold.stamp&&inv!==null&&this.carryCapacityOf(actor)===inv.capacity;
        };
        if(inv!==null&&inv.capacity===this.carryCapacityOf(actor)&&Object.keys(inv.items).length===image.counts.size&&
           [...image.counts].every(([id,n])=>inv.items[id]===n)&&sameBag()){
          // The actual selected action is the only issuer. No exported
          // structural binder can make a positive outcome or inventory tag.
          const proof=Object.freeze({version:TOWN_OWN_STORAGE.version,owner:actor,ref:req.ref,
            revision:originalTownStorageRevisionOf(drawer)});
          const inventory=Object.freeze({items:Object.freeze({...inv.items}),capacity:inv.capacity,
            ...(inv.names===undefined?{}:{names:Object.freeze({...inv.names})})});
          nativeTownStorageInventoryOutcomes.set(out,Object.freeze({room:this,actor,
            tail:Object.freeze({inventory,proof}),current:sameBag}));
          return out;
        }
      }catch{/* a missing current full bag tail cannot reissue an action */}
      // A positive private result is never visible without its genuine
      // current private full-bag proof, even before transport consumption.
      return unknown(held);
    };
    if(!current(false))return held===undefined?refuse():unknown();
    if(held!==undefined){
      if(held.source!==basis.source||held.storageId!==basis.storageId)return unknown();
      if(req.op!=='READBACK'||req.priorRef!==held.request.ref||req.revision!==held.request.revision)return unknown(held);
      const recovered=held.recover();
      if(recovered===null||!current(false)||!pin.currentStoredSite(false))return unknown(held);
      const image=warm(recovered.empty);
      if(!image)return unknown(held);
      const result=recovered.state==='committed'
        ?positive('readback',recovered.drawer,image,{priorRef:req.priorRef,resolution:'committed',
          itemId:held.request.itemId,delta:held.request.count})
        :positive('readback',recovered.drawer,image,{priorRef:req.priorRef,resolution:'not-written'});
      if(!result.ok||this.nativeTownStorageHolds.get(actor)!==held)return unknown(held);
      this.nativeTownStorageHolds.delete(actor);
      return result;
    }
    const initial=own(false);if(!initial)return refuse();
    const initialDrawer=drawerOf(initial.json),initialWarm=warm(isEmpty(initial.json));
    if(initialDrawer===null||!initialWarm||!current(false))return refuse();
    // The old deliberate re-entry can retain a nonempty local map. Only an
    // entire current same-file canonical own row already matching that real
    // retained pair gives this selected operation a new positive basis.
    if(!originalKnownBasis){
      const retained=readOriginalTownOwnStorageCold(initial.json,basis);
      if(!retained||retained.total<=0||initialWarm.bag===undefined||initialWarm.counter===undefined||!matches(initialWarm,retained))return refuse();
    }
    if(req.op==='LIST')return pin.currentStoredSite(false)||initialDrawer[3]===0&&pin.currentUnstoredSite()
      ?positive('listed',initialDrawer,initialWarm):refuse('当前原镇仓储实格未确认，本次仅查看未成');
    if(req.op==='READBACK'){
      if(!pin.currentStoredSite(false))return unknown();
      const asked=originalTownStorageRevision(req.revision),cold=readOriginalTownOwnStorageCold(initial.json,basis);
      if(!asked||asked.storageId!==basis.storageId||!cold||!matches(initialWarm,cold))return unknown();
      const last=initialDrawer[5];
      if(initialDrawer[3]===asked.rev+1&&last!==null&&last[0]===req.priorRef&&last[4]===asked.rev)
        return positive('readback',initialDrawer,initialWarm,{priorRef:req.priorRef,resolution:'committed',itemId:last[2],delta:last[3]});
      if(last?.[0]===req.priorRef)return unknown(); // known last ref at the wrong prior revision is not a negative receipt
      if(initialDrawer[3]===asked.rev)return positive('readback',initialDrawer,initialWarm,{priorRef:req.priorRef,resolution:'not-written'});
      return unknown();
    }
    if(initialDrawer[5]?.[0]===req.ref)return unknown(); // old ref is readback only
    const tentative=draftOriginalTownStorageTransfer(initialDrawer,req);
    if(tentative===null||(req.op==='STORE'&&((initialWarm.counts.get(req.itemId)??0)<req.count||
       this.authoritativeItemCount(actor,req.itemId)!==(initialWarm.counts.get(req.itemId)??0))))return refuse('原仓储修订、档数或本人件数不足');
    // The original full asset checkpoint must succeed before any real AC.
    // A real exact already-canonical empty row may legitimately be omitted
    // by the old exporter; require its own unchanged prior image instead.
    if(this.saveLedgerTrackNow!==RoomRuntime.prototype.saveLedgerTrackNow||!sameNativeWorldMethod(host,'saveLedgerTrackToDb')||
       !sameNativeWorldMethod(host,'exportPlayerSnapshots'))return refuse();
    const beforeCount=this.ledgerTrackCount,oldReport=this.lastLedgerTrackReport,reason='native-town-513-own-cold';
    let saved=false;
    try{saved=this.saveLedgerTrackNow(reason);}catch{/* before actual AC */}finally{if(!pin.rawIdleOrFence())saved=false;}
    if(!saved||!current(false))return refuse('本人原包前置存档未确认，本次未存取');
    const report=this.lastLedgerTrackReport,stamp=this.lastLedgerTrackAt,before=own(false),pre=warm(isEmpty(initial.json)),
      priorCold=readOriginalTownOwnStorageCold(initial.json,basis);
    if(!report||report===oldReport||this.ledgerTrackCount!==beforeCount+1||report.reason!==reason||report.tick!==tick||
       !safe(stamp)||report.systemsRow!==1||report.runtimeRow!==1||report.chunksSaved!==report.dirtyChunks||
       report.totalChunks!==host.grid.chunks.size||![0,1].includes(report.worldStateRow)||
       [...host.grid.chunks.values()].some(c=>c.isSaveDirty())||!before||!pre||pre.bag!==initialWarm.bag||
       pre.counter!==initialWarm.counter||!matches(pre,initialWarm)||!sameRaw(pre.rawCounts,initialWarm.rawCounts)||
       !(before.stamp===stamp&&report.ledgerSaved>=1||before.json===initial.json&&before.stamp===initial.stamp&&
         priorCold!==undefined&&matches(pre,priorCold)))return refuse('本人原包前置存档未确认，本次未存取');
    let sys:Record<string,unknown>|undefined,run:Record<string,unknown>|undefined,world:Record<string,unknown>|undefined;
    try{
      sys=raw.get('SELECT saved_at FROM main.room_systems_state WHERE room_id=?',[this.id]);
      run=raw.get('SELECT saved_at FROM main.room_runtime_state WHERE room_id=?',[this.id]);
      world=raw.get('SELECT seed,size_cells,frame,updated_at,fluid_blob FROM main.room_world_state WHERE room_id=?',[this.id]);
    }catch{return refuse('原生前置资产根未确认，本次未存取');}
    const water=world?.fluid_blob instanceof Uint8Array||world?.fluid_blob===null&&report.worldStateRow===0&&
      host.fluid.width===512&&host.fluid.height===512&&host.fluid.amount.length===512*512&&host.fluid.amount.every(n=>n===0);
    if(sys?.saved_at!==stamp||run?.saved_at!==stamp||!world||world.seed!==host.worldSeed||world.size_cells!==512||
       !safe(world.frame)||world.frame>frame||!safe(world.updated_at)||!water||
       (report.worldStateRow===1&&(world.frame!==frame||world.updated_at!==stamp))||!current(false)||!pin.currentStoredSite(false))
      return refuse('原生前置资产根或本人仓储实格未确认，本次未存取');
    const draft=draftOriginalNativeTownOwnStorageBagDelta(before.json,pre.counts,pre.total,basis,req);
    if(!draft||JSON.stringify(draft.before)!==JSON.stringify(initialDrawer)||JSON.stringify(draft.drawer)!==JSON.stringify(tentative))
      return refuse('本人原包或当前仓储已变化，本次未存取');
    const expectedWarmRows=new Map(pre.rawCounts);
    expectedWarmRows.set(req.itemId,(pre.rawCounts.get(req.itemId)??0)-req.count);
    const sameBefore=()=>{
      const a=warm(pre.total===0);return a!==undefined&&a.bag===pre.bag&&a.counter===pre.counter&&
        matches(a,pre)&&sameRaw(a.rawCounts,pre.rawCounts);
    };
    let published=false,publicationComplete=false,publishedBag:Map<number,number>|undefined;
    const sameAfter=()=>{
      const a=warm(draft.total===0);
      return !!a&&(pre.bag===undefined?publishedBag!==undefined&&a.bag===publishedBag:a.bag===pre.bag)&&matches(a,draft)&&
        sameRaw(a.rawCounts,expectedWarmRows);
    };
    const ops:readonly InventoryOp[]=[{itemId:req.itemId,delta:-req.count}];
    const afterStamp=Math.max(stamp,before.stamp);
    const coldSame=(active:boolean,json:string,exactStamp?:number)=>{
      const r=own(active);return r!==undefined&&r.json===json&&(exactStamp===undefined||r.stamp===exactStamp);
    };
    function sameAI(a:readonly Record<string,unknown>[],b:readonly Record<string,unknown>[]){ 
      return a.length===b.length&&a.every((r,i)=>r.instance_id===b[i]?.instance_id&&r.owner_id===b[i]?.owner_id&&
        r.quantity===b[i]?.quantity&&r.kind===b[i]?.kind);
    }
    const readAI=()=>{
      const tables=raw.all("PRAGMA main.table_list('ai_item_instances')",[]);
      if(tables.length!==1||tables[0]?.schema!=='main'||tables[0].name!=='ai_item_instances'||tables[0].type!=='table')return undefined;
      const rows=raw.all('SELECT instance_id,owner_id,quantity,typeof(quantity) AS kind FROM main.ai_item_instances WHERE owner_id=? ORDER BY instance_id',[actor]);
      const ids=new Set<string>();let sum=0;
      for(const r of rows){
        if(typeof r.instance_id!=='string'||!r.instance_id||ids.has(r.instance_id)||r.owner_id!==actor||r.kind!=='integer'||!safe(r.quantity))return undefined;
        ids.add(r.instance_id);sum+=r.quantity;if(!safe(sum))return undefined;
      }
      return peekItemTotalOf(db,actor)===sum?{sum,rows}:undefined;
    };
    let schema:unknown;try{schema=raw.get('PRAGMA main.schema_version',[])?.schema_version;}catch{return refuse();}
    if(!safe(schema)||!coldSame(false,before.json,before.stamp)||!sameBefore()||!current(false)||!pin.currentStoredSite(false))return refuse();
    const attempt:{state:'not-attempted'|'unknown'|'refused'|'allowed'}={state:'not-attempted'};
    const assetBag=starter.assetBag;
    const publish=()=>{
      if(published||attempt.state!=='allowed'||!stable()||!pin.current(false)||!pin.currentStoredSite(false)||starter.assetBag!==assetBag||
         !coldSame(false,draft.json)||!sameBefore())return false;
      published=true;
      try{
        this.applyItemTotalDelta(actor,ops);
        this.applyItemCountDelta(actor,ops);
        publishedBag=this.itemCounts.get(actor);
        const projectionBefore=this.lastInventoryProjection;
        this.projectInventoryTotalFor(actor,()=>stable()&&pin.current(false)&&sameAfter());
        const projection=this.lastInventoryProjection;
        let expectedEmptied=false;
        if(assetBag!==undefined&&req.count>0&&this.inventoryTotals.get(actor)===0&&assetBag.isCurrent()){
          const counts=this.itemCounts.get(actor);
          expectedEmptied=counts!==undefined&&counts.size>0&&[...counts].every(([id,n])=>safe(id)&&id>0&&n===0);
          assetBag.emptied=expectedEmptied;
        }
        // A true old projection may return false because the total already
        // matches. Require its actual fresh local diagnostic and the complete
        // old asset-bag bookkeeping, not just coincidentally matching counts.
        publicationComplete=projection!==null&&projection!==projectionBefore&&projection.userId===actor&&
          projection.source==='room'&&projection.total===draft.total&&starter.assetBag===assetBag&&
          (assetBag===undefined||assetBag.emptied===expectedEmptied)&&stable()&&pin.current(false)&&
          coldSame(false,draft.json)&&sameAfter()&&pin.currentStoredSite(false)&&this.lastInventoryProjection===projection;
        return publicationComplete;
      }catch{return false;}
    };
    try{
      raw.transaction(()=>{
        if(!current(true)||!pin.currentStoredSite(true)||!coldSame(true,before.json,before.stamp)||!sameBefore()||
           raw.get('PRAGMA main.schema_version',[])?.schema_version!==schema)throw Error('Original town transfer source changed');
        const ai=readAI(),capacity=this.carryCapacityOf(actor);
        if(!ai||!safe(capacity)||capacity===0||!safe(ai.sum+pre.total)||!safe(ai.sum+draft.total)||
           this.authoritativeItemTotal(actor)!==ai.sum+pre.total||!current(true)||!pin.currentStoredSite(true)||!sameBefore())throw Error('Original town inventory source changed');
        const source=req.op==='TAKE'?bindItemSource(ctx,req.itemId,ItemSourcePurpose.CHEST_TAKE):undefined;
        const actualOps:readonly InventoryOp[]=source===undefined?ops:[{...ops[0]!,source}];
        attempt.state='unknown';
        const verdict=this.ac.inventory(actor,{tick,ops:actualOps,allowedSources:this.grantedSourcesFor(actor),
          beforeTotal:ai.sum+pre.total,beforeByItem:new Map(pre.bag??[]),capacity});
        if(verdict.violation)this.pendingViolations.push(verdict.violation);
        if(!verdict.allowed){
          attempt.state='refused';
          if(source!==undefined)unbindItemSource(ctx,source);
          return;
        }
        attempt.state='allowed';
        const again=readAI();
        if(verdict.afterTotal!==ai.sum+draft.total||!again||again.sum!==ai.sum||!sameAI(ai.rows,again.rows)||
           this.carryCapacityOf(actor)!==capacity||!current(true)||!pin.currentStoredSite(true)||!sameBefore()||!coldSame(true,before.json,before.stamp)||
           raw.get('PRAGMA main.schema_version',[])?.schema_version!==schema)throw Error('Original town exact AC image changed');
        const changed=raw.run('UPDATE main.users SET inventory_json=?,updated_at=? WHERE id=? AND inventory_json=? AND updated_at=?',
          [draft.json,afterStamp,actor,before.json,before.stamp]).changes;
        if(changed!==1||!coldSame(true,draft.json,afterStamp)||!sameBefore()||!current(true)||!pin.currentStoredSite(true))throw Error('Original town cold receipt not exact');
      });
    }catch{/* classify only from actual source below; no retry or refund */}
    const idle=pin.rawIdleOrFence();
    if(idle&&current(false)&&coldSame(false,before.json,before.stamp)&&sameBefore()){
      if(attempt.state==='refused')try{this.projectInventoryTotalFor(actor,()=>current(false)&&sameBefore());}catch{/* no new asset or retry */}
      return refuse('本次原存取未写入，已保本人原包与仓储');
    }
    if(idle&&attempt.state==='allowed'&&current(false)&&pin.currentStoredSite(false)&&coldSame(false,draft.json,afterStamp)&&sameBefore()&&publish()){
      const image=warm(draft.total===0);
      if(image&&sameAfter()&&current(false)&&pin.currentStoredSite(false)){
        const result=positive('committed',draft.drawer,image,{itemId:req.itemId,delta:req.count});
        if(result.ok)return result;
      }
    }
    if(attempt.state==='not-attempted'||attempt.state==='refused')return unknown();
    // Only an actual AC attempt with genuinely uncertain final bag/row can
    // protect this affected owner; no unrelated actor/asset rewrite.
    // Read-only detached recovery: the old authenticated join may release an
    // exact already settled cold+retained warm pair; never publish or grant
    // for a missing/replaced member/body. Otherwise only the actual original
    // grace seat may return while held for explicit readback.
    const detachedCold=(json:string)=>{
      try{
        if(this.db!==db||this.worldSaveHost!==host||this.state!==state||!pin.current(false)||!pin.currentStoredSite(false)||this.nativeBountyOwnColdHeld(actor))return false;
        const rows=raw.all('SELECT id,inventory_json FROM main.users WHERE id=?',[actor]);
        return rows.length===1&&rows[0]?.id===actor&&rows[0].inventory_json===json&&pin.current(false)&&pin.currentStoredSite(false);
      }catch{return false;}
    };
    const detachedWarm=(after:boolean)=>{
      const bag=this.itemCounts.get(actor),counter=this.inventoryTotals.get(actor),
        expected=after?expectedWarmRows:pre.rawCounts,expectedBag=after?(pre.bag??publishedBag):pre.bag;
      if(after&&!publicationComplete)return false;
      if(bag!==expectedBag||counter!==(after?draft.total:pre.counter))return false;
      if(bag===undefined)return !after&&pre.counter===undefined&&expected.size===0;
      return sameRaw(bag,expected);
    };
    const detachedOwner=()=>{
      const member=this.members.get(actor);
      if(member===undefined)return this.playerState(actor)===undefined&&host.physics===physics&&!physics.bodies.has(actor);
      return member===seat&&member.userId===actor&&!member.connected&&this.memberGens.get(actor)===generation&&
        this.ordinaryStarterReads.get(member)===starter&&this.playerState(actor)===player&&host.physics===physics&&
        physics.bodies.get(actor)===body&&body.id===actor;
    };
    // Keep the original map/counter identity across its actual old seat
    // cleanup only when it is the exact empty before or fully published
    // after image. Retention alone says nothing about the native outcome.
    let retainedEmptyPair=false;
    const exactEmptyPair=()=>this.nativeTownStorageHolds.get(actor)===pending&&this.nativeTownStorageHeld(actor)&&
      this.db===db&&this.worldSaveHost===host&&this.state===state&&!this.members.has(actor)&&
      this.itemCounts.get(actor)!==undefined&&this.inventoryTotals.get(actor)===0&&
      (pre.total===0&&detachedWarm(false)||
       attempt.state==='allowed'&&draft.total===0&&publicationComplete&&detachedWarm(true));
    const oldStarterClaim=()=>{
      if(!exactEmptyPair()||!this.startingInventoryGranted.has(actor)||!this.dbGrantClaimed.has(actor)||
         !pin.current(false)||!pin.currentStoredSite(false))return false;
      const tables=raw.all("PRAGMA main.table_list('user_starting_inventory')",[]);
      if(tables.length!==1||tables[0]?.schema!=='main'||tables[0].name!=='user_starting_inventory'||tables[0].type!=='table')return false;
      const rows=raw.all('SELECT user_id,version,granted_at,typeof(version) AS version_type,typeof(granted_at) AS stamp_type '+
        'FROM main.user_starting_inventory WHERE user_id=? LIMIT 2',[actor]),r=rows[0];
      if(rows.length!==1||r?.user_id!==actor||r.version!==STARTING_INVENTORY_VERSION||r.version_type!=='integer'||
         r.stamp_type!=='integer'||!safe(r.granted_at))return false;
      const grant=readStartingInventoryGrant(db,actor);
      return grant?.user_id===actor&&grant.version===r.version&&grant.granted_at===r.granted_at&&
        this.startingInventoryGranted.has(actor)&&this.dbGrantClaimed.has(actor)&&
        pin.current(false)&&pin.currentStoredSite(false)&&exactEmptyPair();
    };
    const pending:OriginalTownStorageHold=Object.freeze({source:basis.source,storageId:basis.storageId,request:req,
      proveDetached:()=>detachedOwner()&&((detachedCold(before.json)&&detachedWarm(false))||
        (detachedCold(draft.json)&&detachedWarm(true)))&&detachedOwner(),
      retainExactEmptyPairAtPrune:()=>{
        if(!exactEmptyPair())return false;
        retainedEmptyPair=true;return true;
      },
      retainedEmptyPairForFreshJoin:()=>{
        if(!retainedEmptyPair)return 'none' as const;
        // Do not give an ordinary fresh starter to a person whose original
        // empty bag is now recoverable. Only the actual old grant and both
        // existing successful-claim memos may take the unchanged join path.
        // All old unknown, incomplete, or different-person cases stay held.
        try{return exactEmptyPair()&&detachedOwner()&&oldStarterClaim()&&pending.proveDetached()&&exactEmptyPair()
          ?'ready' as const:'held' as const;}catch{return 'held' as const;}
      },
      sameGraceSeat:(now:number)=>{
        const offline=seat.disconnectedAtMs;
        return pin.current(false)&&this.db===db&&this.worldSaveHost===host&&this.state===state&&
          this.members.get(actor)===seat&&seat.userId===actor&&!seat.connected&&offline!==null&&safe(offline)&&safe(now)&&
          now>=offline&&now-offline<=RECONNECT_GRACE_MS&&this.memberGens.get(actor)===generation&&
          this.ordinaryStarterReads.get(seat)===starter&&this.playerState(actor)===player&&host.physics===physics&&
          physics.bodies.get(actor)===body&&body.id===actor&&!this.visitLedgers.has(actor)&&!this.nativeBountyOwnColdHeld(actor);
      },
      recover:()=>{
        if(!stable()||!pin.current(false)||!pin.currentStoredSite(false))return null;
        if(coldSame(false,before.json)&&sameBefore())return {state:'not-written' as const,drawer:draft.before,empty:pre.total===0};
        if(attempt.state==='allowed'&&coldSame(false,draft.json)&&(publicationComplete&&sameAfter()||sameBefore()&&publish()))
          return {state:'committed' as const,drawer:draft.drawer,empty:draft.total===0};
        return null;
      }});
    this.nativeTownStorageHolds.set(actor,pending);
    return unknown(pending);
  }

  /** Process-local hold of the actual native file/room's affected actor.
   * Leave and safe movement remain possible; no later action/asset export
   * may silently turn that payment's uncertain warm state into new assets. */
  private readonly nativeBountyOwnColdHolds=new Map<string,{host:NativeWorld;db:SqliteDb}>();
  private nativeBountyOwnColdHeld(actor:string):boolean{
    const original=this.nativeBountyOwnColdHolds.get(actor);
    return original!==undefined&&nativeV1PickupRooms.get(this)===original&&
      this.db===original.db&&this.worldSaveHost===original.host;
  }

  /** Same original #291 full-bag refusal, only the eight old no-consume
   * main3 rewards. Account for the actual positive native instance baseline
   * the old stock-only preflight cannot see. No new authority or writer. */
  private readExactNativeNpcMain3RewardOverflow(actorId:string,requested:unknown,read:NativeNpcMain3RewardRead):boolean {
    try {
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),gen=this.memberGens.get(actorId);
      if(!source||this.id!=='play'||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         !seat?.connected||seat.userId!==actorId||gen===undefined||requested!==read.npcId)return false;
      const {db,host}=source,state=this.state,tick=state.meta.tick,frame=host.frame,physics=host.physics,grid=host.grid;
      const def=storyTable().find(q=>q.id===read.questId);
      if(!def||def.to!==read.npcId||(def.kind!=='report'&&def.kind!=='relay')||
         def.reward.itemId!==read.rewardItemId||def.reward.count!==read.rewardCount||
         !Number.isSafeInteger(read.rewardCount)||read.rewardCount<=0||
         this.db!==db||Object.getPrototypeOf(db)!==SqliteDb.prototype||db.connection!==SqliteDb.prototype.connection||
         db.select!==SqliteDb.prototype.select||db.get!==SqliteDb.prototype.get||this.worldSaveHost!==host||
         !hasExactNativeWorldPrototype(host)||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'carrySlotsOf')||!sameNativeWorldMethod(host,'playerPosition')||
         !hasOrdinaryV1NpcLedgerScope(state,host))return false;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(actorId),player=this.playerState(actorId),
        starter=this.ordinaryStarterReads.get(seat),bag=this.itemCounts.get(actorId),local=this.inventoryTotals.get(actorId);
      if(!body||body.id!==actorId||player?.id!==actorId||!starter||starter.generation!==gen||starter.uncertain||
         !bag||local===undefined||!Number.isSafeInteger(local)||local<1||
         ![read.position.x,read.position.y,read.position.z].every(n=>typeof n==='number'&&Number.isFinite(n))||
         body.x!==read.position.x||body.y!==read.position.y||body.z!==read.position.z||
         npcTalkLedgerOf(this.id,actorId,state)!==read.ledger)return false;
      const pose={x:body.x,y:body.y,z:body.z};
      const idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&SqliteDb.prototype.connection.call(db)===raw&&
        this.worldSaveHost===host&&this.swordSource===null&&originalOrdinaryPlayWriterRoom(this)===null&&
        this.status===RoomStatus.OPEN&&this.id===state.roomId&&host.roomId===this.id&&this.state===state&&
        state.meta.tick===tick&&host.frame===frame&&host.physics===physics&&host.grid===grid&&
        physics.bodies.get(actorId)===body&&this.playerState(actorId)===player&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&this.members.get(actorId)===seat&&seat.userId===actorId&&
        seat.connected&&this.memberGens.get(actorId)===gen&&this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&
        !this.visitLedgers.has(actorId)&&!this.questUnread.has(actorId)&&this.ordinaryUnreadableQuestFiles.get(actorId)!==db&&
        !this.npcRewardUnreadSeats.has(seat)&&!this.nativeBountyOwnColdHeld(actorId)&&!this.nativeTownStorageHeld(actorId)&&
        !host.ordinaryAssetCommitUnknownFor(db,this.id)&&hasOrdinaryV1NpcLedgerScope(state,host)&&
        storyTable().find(q=>q.id===read.questId)===def&&npcTalkLedgerOf(this.id,actorId,state)===read.ledger&&this.itemCounts.get(actorId)===bag&&this.inventoryTotals.get(actorId)===local;
      if(!current())return false;
      const files=raw.all('PRAGMA database_list',[]),main=files[0];
      if(main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||main.file===''||main.file===':memory:'||
         !ordinaryFinaleTownNativeUsers(raw,main.file,false)||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='ai_item_instances'",[])?.type!=='table')return false;
      const stamp=()=>{
        if(!idle())return null;
        const values=[raw.get('PRAGMA main.data_version',[])?.data_version,
          raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(values):null;
      };
      const before=stamp(),capacity=this.carryCapacityOf(actorId),projection=this.inventoryDetailSource(actorId);
      if(before===null||!Number.isSafeInteger(capacity)||capacity<1||projection.source!=='room'||
         projectInventoryTotal(projection.detail)!==local)return false;
      const cold=observePlayerLedger(db,actorId);
      if(cold.kind!=='canonical-positive'||cold.ledger.drift||cold.ledger.total!==local||
         cold.ledger.counts.size!==bag.size||Object.keys(read.stock).length!==bag.size||
         [...bag].some(([id,n])=>!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(n)||n<=0||
           cold.ledger.counts.get(id)!==n||read.stock[id]!==n))return false;
      const sameQuestCodes=()=>{
        const q=npcTalkQuestCodesOf(this.id,actorId,state);
        return Object.keys(q).length===Object.keys(cold.ledger.quests).length&&
          Object.entries(q).every(([id,n])=>Object.hasOwn(cold.ledger.quests,id)&&cold.ledger.quests[id]===n);
      };
      if(!sameQuestCodes())return false;
      // Accept only an actual existing positive native row sum, not an
      // invented item instance, malformed quantity or tolerant bag drift.
      const rows=raw.all('SELECT instance_id,owner_id,quantity FROM main.ai_item_instances WHERE owner_id=? LIMIT ?',
        [actorId,PLAYER_LEDGER_ITEM_MAX+1]),seen=new Set<string>();
      if(rows.length===0||rows.length>PLAYER_LEDGER_ITEM_MAX)return false;
      let persisted=0;
      for(const row of rows){
        const id=row.instance_id,n=row.quantity;
        if(typeof id!=='string'||id.length===0||seen.has(id)||row.owner_id!==actorId||
           typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>Number.MAX_SAFE_INTEGER-persisted)return false;
        seen.add(id);persisted+=n;
      }
      if(persisted<=0||peekItemTotalOf(db,actorId)!==persisted||!Number.isSafeInteger(local+persisted)||
         !Number.isSafeInteger(local+persisted+read.rewardCount))return false;
      const stockOnly=this.ac.readInventoryBounds(actorId,local,read.rewardCount,capacity);
      const actual=this.ac.readInventoryBounds(actorId,local+persisted,read.rewardCount,capacity);
      const finalProjection=this.inventoryDetailSource(actorId);
      return stockOnly?.code===null&&actual?.code===InventoryReject.OVERFLOW&&current()&&
        finalProjection.source==='room'&&projectInventoryTotal(finalProjection.detail)===local&&
        this.carryCapacityOf(actorId)===capacity&&bag.size===cold.ledger.counts.size&&Object.keys(read.stock).length===bag.size&&
        [...bag].every(([id,n])=>cold.ledger.counts.get(id)===n&&read.stock[id]===n)&&sameQuestCodes()&&
        peekItemTotalOf(db,actorId)===persisted&&stamp()===before&&current();
    }catch{return false;}
  }

  /** Private, original native BOUNTY_BOARD turn-in preflight only. The
   * ordinary player's real room counts AND persisted item baseline must fit
   * both old AC legs. It cannot grant a reward or a new settlement root. */
  private originalNativeBountyNetCapacityFor(actorId: string):
      OriginalNativeBountyNetCapacityRead | undefined {
    try {
      const native = nativeV1PickupRooms.get(this), seat = this.members.get(actorId);
      const generation = this.memberGens.get(actorId);
      if (!native || !seat?.connected || generation === undefined || this.id !== 'play' ||
          this.status !== RoomStatus.OPEN || this.swordSource !== null || originalOrdinaryPlayWriterRoom(this) !== null ||
          this.visitLedgers.has(actorId)) return undefined;
      const {host,db} = native, raw = db.connection(), state = this.state, tick = state.meta.tick;
      const grid = host.grid, physics = host.physics, frame = host.frame;
      const body = physics.bodies.get(actorId), player = this.playerState(actorId);
      const saved = this.ordinaryStarterReads.get(seat);
      if (this.db !== db || this.worldSaveHost !== host || !hasOrdinaryV1NpcLedgerScope(state,host) ||
          !body || body.id !== actorId || player?.id !== actorId || !saved || saved.uncertain ||
          saved.generation !== generation || !sameNativeWorldMethod(host,'inventoryDetailOf') ||
          !sameNativeWorldMethod(host,'carrySlotsOf')) return undefined;
      const {x,y,z} = body;
      if (![x,y,z].every(Number.isFinite) || !Number.isSafeInteger(tick) ||
          !Number.isSafeInteger(frame) || tick < 0 || frame < 0) return undefined;
      const current = (active: boolean) => nativeV1PickupRooms.get(this) === native &&
        this.db === db && db.connection() === raw && this.worldSaveHost === host &&
        this.id === 'play' && host.roomId === this.id && this.status === RoomStatus.OPEN &&
        this.swordSource === null && originalOrdinaryPlayWriterRoom(this) === null &&
        this.state === state && state.roomId === this.id && state.meta.tick === tick && host.frame === frame &&
        hasOrdinaryV1NpcLedgerScope(state,host) && sameNativeWorldMethod(host,'inventoryDetailOf') &&
        sameNativeWorldMethod(host,'carrySlotsOf') &&
        host.grid === grid && host.physics === physics && physics.bodies.get(actorId) === body &&
        body.id === actorId && body.x === x && body.y === y && body.z === z &&
        this.playerState(actorId) === player && this.members.get(actorId) === seat &&
        seat.userId === actorId && seat.connected && this.memberGens.get(actorId) === generation &&
        this.memberPresence(seat) === MemberPresence.ACTIVE &&
        this.ordinaryStarterReads.get(seat) === saved && !saved.uncertain && !this.visitLedgers.has(actorId) &&
        Object.getPrototypeOf(db) === SqliteDb.prototype && db.connection === SqliteDb.prototype.connection &&
        db.select === SqliteDb.prototype.select && SqliteDb.prototype.connection.call(db) === raw &&
        this.applyInventory === RoomRuntime.prototype.applyInventory &&
        this.authoritativeItemTotal === RoomRuntime.prototype.authoritativeItemTotal &&
        hasOriginalNodeSqliteAdapter(raw) &&
        raw.isTransactionActive?.() === active &&
        readOriginalNodeSqliteNativeTransactionActive(raw) === active &&
        !host.ordinaryAssetCommitUnknownFor(db,this.id);
      if (!current(false)) return undefined;
      const fits:OriginalNativeBountyNetCapacityRead['fits'] = (delivery,reward) => {
        // The existing dynamic quest writer has already selected the accepted
        // own order and entered the original native store atomic. No new root.
        try {
          if (!current(true) || ![delivery.itemId,delivery.count,reward.itemId,reward.count]
              .every(n => Number.isSafeInteger(n) && n > 0)) return false;
          const bag = this.itemCounts.get(actorId), total = this.inventoryTotals.get(actorId);
          const cap = this.carryCapacityOf(actorId);
          if (!bag || total === undefined || !Number.isSafeInteger(total) || total < 0 ||
              !Number.isSafeInteger(cap) || cap <= 0 ||
              !Number.isSafeInteger(total+reward.count) || total+reward.count <= cap) return false;
          const entries = [...bag.entries()];
          if (!entries.every(([id,n]) => Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(n) && n >= 0) ||
              entries.reduce((sum,[,n]) => sum+n,0) !== total || (bag.get(delivery.itemId) ?? 0) < delivery.count)
            return false;
          // The actual AC includes the original persisted AI-item baseline.
          // Prove it against the same native main file, not a TEMP shadow or
          // an unknown/fallback result from the generic read.
          const readMain = () => {
            const files = raw.all('PRAGMA database_list',[]), main = files.filter(r => r.name === 'main');
            const file = main[0]?.file;
            const tables = raw.all("PRAGMA main.table_list('ai_item_instances')", []);
            const [table] = tables;
            if (tables.length !== 1 || table === undefined || table.schema !== 'main' ||
                table.name !== 'ai_item_instances' || table.type !== 'table') return null;
            return main.length === 1 && typeof file === 'string' && file !== '' && file !== ':memory:' &&
              files.every(r => r.name === 'main' || r.name === 'temp') &&
              raw.get("SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE='ai_item_instances' OR "+
                "tbl_name COLLATE NOCASE='ai_item_instances' LIMIT 1",[]) === undefined ? file : null;
          };
          const file = readMain();
          if (file === null) return false;
          const schema = raw.get('PRAGMA main.schema_version',[])?.schema_version;
          const data = raw.get('PRAGMA main.data_version',[])?.data_version;
          if (typeof schema !== 'number' || !Number.isSafeInteger(schema) ||
              typeof data !== 'number' || !Number.isSafeInteger(data)) return false;
          const readItems = () => raw.all('SELECT instance_id,owner_id,quantity,typeof(quantity) AS kind'+
            ' FROM main.ai_item_instances WHERE owner_id=? ORDER BY instance_id',[actorId]);
          const items = readItems(), itemIds = new Set<string>();
          let sum = 0;
          for (const item of items) {
            if (typeof item.instance_id !== 'string' || item.instance_id.length === 0 || itemIds.has(item.instance_id) ||
                item.owner_id !== actorId || item.kind !== 'integer' || typeof item.quantity !== 'number' ||
                !Number.isSafeInteger(item.quantity) || item.quantity < 0) return false;
            itemIds.add(item.instance_id);
            sum += item.quantity;
          }
          // Never read through the original unqualified ORM until the real
          // MAIN table and absence of a TEMP shadow have been checked.
          if (!Number.isSafeInteger(sum) || readMain() !== file) return false;
          const baseline = peekItemTotalOf(db,actorId);
          if (baseline === null || sum !== baseline || !Number.isSafeInteger(baseline+total) || baseline+total > cap)
            return false;
          // Reuse the existing pure debit-then-grant bounds in the same Room.
          // The real BOUNTY_BOARD still debits/gives via original applyInventory.
          if (this.wouldOverflowCraft(actorId,[{itemId:delivery.itemId,delta:-delivery.count}],reward.count,baseline) !== false)
            return false;
          const again = readItems();
          return current(true) && this.itemCounts.get(actorId) === bag && bag.size === entries.length &&
            entries.every(([id,n]) => bag.get(id) === n) && this.inventoryTotals.get(actorId) === total &&
            this.carryCapacityOf(actorId) === cap && readMain() === file && peekItemTotalOf(db,actorId) === baseline &&
            again.length === items.length && again.every((item,i) =>
              item.instance_id === items[i]!.instance_id && item.owner_id === actorId &&
              item.quantity === items[i]!.quantity && item.kind === items[i]!.kind) &&
            readMain() === file && raw.get('PRAGMA main.schema_version',[])?.schema_version === schema &&
            raw.get('PRAGMA main.data_version',[])?.data_version === data && current(true);
        } catch { return false; }
      };
      // A genuine accepted own original order invokes this only before
      // the NPC atomic. Do not nest an asset save or normalize a bad old
      // bag on the strength of a warm count.
      const checkpoint:NonNullable<OriginalNativeBountyNetCapacityRead['checkpoint']>=(delivery,reward,nowMs)=>{
        try{
          const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
          if(!current(false)||!saved.knownDepartureBagBasis||this.questUnread.has(actorId)||
             this.ordinaryUnreadableQuestFiles.get(actorId)===db||!safe(nowMs)||host.sizeCells!==512||
             this.saveLedgerTrackNow!==RoomRuntime.prototype.saveLedgerTrackNow||
             !sameNativeWorldMethod(host,'saveLedgerTrackToDb')||
             !sameNativeWorldMethod(host,'exportPlayerSnapshots'))return undefined;
          const bag=this.itemCounts.get(actorId),fluid=host.fluid;
          if(!bag)return undefined;
          const readWarm=()=>{
            const total=this.inventoryTotals.get(actorId),counts=new Map<number,number>();
            if(this.itemCounts.get(actorId)!==bag||!safe(total)||bag.size===0)return undefined;
            for(const[id,n] of bag){
              if(!safe(id)||id===0||!safe(n))return undefined;
              if(n>0)counts.set(id,n);
            }
            return counts.size<=PLAYER_LEDGER_ITEM_MAX&&
              [...counts.values()].reduce((sum,n)=>sum+n,0)===total?{counts,total}:undefined;
          };
          const preWarm=readWarm();
          if(!preWarm||preWarm.total===0||(preWarm.counts.get(delivery.itemId)??0)<delivery.count)return undefined;
          const sameWarm=(expected:{counts:ReadonlyMap<number,number>;total:number})=>{
            const actual=readWarm();
            return actual!==undefined&&actual.total===expected.total&&actual.counts.size===expected.counts.size&&
              [...expected.counts].every(([id,n])=>actual.counts.get(id)===n);
          };
          const main=raw.all('PRAGMA database_list',[]).filter(r=>r.name==='main'&&r.seq===0),file=main[0]?.file;
          if(main.length!==1||typeof file!=='string'||!file||file===':memory:')return undefined;
          const stat=lstatSync(file,{bigint:true}),data=raw.get('PRAGMA main.data_version',[])?.data_version;
          if(!stat.isFile()||stat.nlink!==1n||!safe(data))return undefined;
          const physical=(active:boolean)=>{
            if(!current(active)||host.fluid!==fluid||!ordinaryFinaleTownNativeUsers(raw,file,active)||
               raw.get('PRAGMA main.data_version',[])?.data_version!==data)return false;
            const at=lstatSync(file,{bigint:true});
            return at.isFile()&&at.nlink===1n&&at.dev===stat.dev&&at.ino===stat.ino&&host.fluid===fluid&&current(active);
          };
          const ownRow=()=>{
            const rows=raw.all('SELECT id,inventory_json,updated_at FROM main.users WHERE id=?',[actorId]),r=rows[0];
            return rows.length===1&&r?.id===actorId&&typeof r.inventory_json==='string'&&safe(r.updated_at)
              ?{json:r.inventory_json,stamp:r.updated_at}:undefined;
          };
          if(!physical(false))return undefined;
          const initial=ownRow(),prior=observePlayerLedger(db,actorId),again=ownRow();
          if(!initial||!again||initial.json!==again.json||initial.stamp!==again.stamp||
             (prior.kind!=='canonical-positive'&&prior.kind!=='canonical-empty'&&prior.kind!=='uninitialized')||
             !physical(false)||!sameWarm(preWarm))return undefined;
          const rawIdleOrFence=()=>{
            let idle=false;
            try{idle=readOriginalNodeSqliteNativeTransactionActive(raw)===false&&raw.isTransactionActive?.()===false;}
            catch{/* No idle proof. */}
            if(!idle){
              try{if(canFenceOriginalOrdinaryNpcJamConnection(raw))fenceOriginalOrdinaryNpcJamConnection(raw);}
              catch{/* Still not a confirmed idle connection. */}
            }
            return idle;
          };
          const beforeCount=this.ledgerTrackCount,oldReport=this.lastLedgerTrackReport,reason='native-bounty-own-cold';
          let checkpointSaved=false;
          try{checkpointSaved=this.saveLedgerTrackNow(reason);}
          finally{if(!rawIdleOrFence())checkpointSaved=false;}
          if(!checkpointSaved||!physical(false)||!sameWarm(preWarm))return undefined;
          const report=this.lastLedgerTrackReport,stamp=this.lastLedgerTrackAt;
          if(!report||report===oldReport||this.ledgerTrackCount!==beforeCount+1||report.reason!==reason||
             report.tick!==tick||!safe(stamp)||report.ledgerSaved<1||
             report.systemsRow!==1||report.runtimeRow!==1||report.chunksSaved!==report.dirtyChunks||
             report.totalChunks!==grid.chunks.size||![0,1].includes(report.worldStateRow)||
             [...grid.chunks.values()].some(c=>c.isSaveDirty()))return undefined;
          // Other old actor rows may legitimately be skipped by the old
          // writer. This actual own positive bag is included and proven
          // below; never use the room's generic report as its own receipt.
          const schema=raw.get('PRAGMA main.schema_version',[])?.schema_version,before=ownRow();
          const sys=raw.get('SELECT saved_at FROM main.room_systems_state WHERE room_id=?',[this.id]);
          const run=raw.get('SELECT saved_at FROM main.room_runtime_state WHERE room_id=?',[this.id]);
          const world=raw.get('SELECT seed,size_cells,frame,updated_at,fluid_blob FROM main.room_world_state WHERE room_id=?',[this.id]);
          const existingWater=world?.fluid_blob instanceof Uint8Array||
            (world?.fluid_blob===null&&report.worldStateRow===0&&fluid.width===512&&fluid.height===512&&
             fluid.amount.length===512*512&&fluid.amount.every(n=>n===0));
          if(!safe(schema)||!before||before.stamp!==stamp||sys?.saved_at!==stamp||run?.saved_at!==stamp||
             !world||world.seed!==host.worldSeed||world.size_cells!==512||!safe(world.frame)||world.frame>frame||
             !safe(world.updated_at)||!existingWater||
             (report.worldStateRow===1&&(world.frame!==frame||world.updated_at!==stamp))||
             !physical(false)||!sameWarm(preWarm))return undefined;
          const draft=originalNativeBountyBagDelta(before.json,preWarm.counts,preWarm.total,delivery,reward);
          if(!draft)return undefined;
          const afterStamp=Math.max(stamp,nowMs);
          let staged=false;
          const known=(active:boolean)=>physical(active)&&
            raw.get('PRAGMA main.schema_version',[])?.schema_version===schema&&physical(active);
          const matches:OriginalNativeBountyOwnCold['matches']=(image,active)=>{
            try{
              if(!known(active))return false;
              const actual=ownRow(),expected=image==='before'?before:{json:draft.json,stamp:afterStamp};
              return actual!==undefined&&actual.json===expected.json&&actual.stamp===expected.stamp&&known(active);
            }catch{return false;}
          };
          const warm:OriginalNativeBountyOwnCold['warm']=image=>{
            try{
              const phase=readOriginalNodeSqliteNativeTransactionActive(raw);
              return typeof phase==='boolean'&&known(phase)&&sameWarm(image==='before'?preWarm:draft)&&known(phase);
            }catch{return false;}
          };
          if(!matches('before',false)||!warm('before'))return undefined;
          return Object.freeze({matches,warm,rawIdleOrFence,hold:()=>{
            // Only the original attempted payment can call this after its
            // combined outcome/rollback is genuinely unconfirmed.
            this.nativeBountyOwnColdHolds.set(actorId,native);
            rawIdleOrFence();
          },stage(){
            if(staged||!matches('before',true)||!warm('after'))throw Error('NATIVE_BOUNTY_OWN_COLD_STAGE_UNCONFIRMED');
            // The actual original NPC atomic already holds the native write
            // root; no Db.transaction, second checkpoint or new row here.
            staged=true;
            const changed=raw.run('UPDATE main.users SET inventory_json=?,updated_at=? WHERE id=? AND inventory_json=? AND updated_at=?',
              [draft.json,afterStamp,actorId,before.json,before.stamp]).changes;
            if(changed!==1||!matches('after',true)||!warm('after'))throw Error('NATIVE_BOUNTY_OWN_COLD_POSTIMAGE_UNCONFIRMED');
          }});
        }catch{return undefined;}
      };
      return {raw,room:this.id,actor:actorId,fits,checkpoint};
    } catch { return undefined; }
  }

  /** Narrow original #227 -> already extinguished original #508 refusal.
   * Only prevent the known old debit followed by an overflowing refund.
   * No new approval, repair of the old bag, hold, or world write. */
  private readExactNativeExtinguishedToastWaterGunLoss(actorId:string):boolean {
    try {
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
      if(!source||this.id!==ORIGINAL_TOAST_OVEN.roomId||this.swordSource!==null||
         originalOrdinaryPlayWriterRoom(this)!==null||!seat?.connected||seat.userId!==actorId||generation===undefined)
        return false;
      const {host,db}=source,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics;
      if(this.db!==db||db.connection!==SqliteDb.prototype.connection||this.worldSaveHost!==host||
         !hasExactNativeWorldPrototype(host)||!sameNativeWorldMethod(host,'useItem')||
         !sameNativeWorldMethod(host,'itemUseKind')||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'carrySlotsOf')||
         !sameNativeWorldMethod(host,'hasOnlyOriginalV1ToastOven'))return false;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(actorId),player=this.playerState(actorId),
        seatRead=this.ordinaryStarterReads.get(seat),bag=this.itemCounts.get(actorId),local=this.inventoryTotals.get(actorId);
      if(!body||body.id!==actorId||player?.id!==actorId||seatRead===undefined||seatRead.generation!==generation||
         seatRead.uncertain||!bag||local===undefined||!Number.isSafeInteger(local)||local<1||
         (bag.get(227)??0)<1||this.visitLedgers.has(actorId))return false;
      const pose={x:body.x,y:body.y,z:body.z};
      const idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&
        SqliteDb.prototype.connection.call(db)===raw&&this.worldSaveHost===host&&this.swordSource===null&&
        originalOrdinaryPlayWriterRoom(this)===null&&this.status===RoomStatus.OPEN&&this.id===state.roomId&&
        host.roomId===this.id&&this.state===state&&state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&
        host.physics===physics&&physics.bodies.get(actorId)===body&&this.playerState(actorId)===player&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&body.vz===0&&host.bodyStateOf(actorId)==='NORMAL'&&
        body.state==='NORMAL'&&body.carriedBy===null&&body.carrying===null&&
        this.members.get(actorId)===seat&&seat.userId===actorId&&seat.connected&&this.memberGens.get(actorId)===generation&&
        this.ordinaryStarterReads.get(seat)===seatRead&&!seatRead.uncertain&&!this.visitLedgers.has(actorId)&&
        !this.nativeBountyOwnColdHeld(actorId)&&!this.nativeTownStorageHeld(actorId)&&
        this.itemCounts.get(actorId)===bag&&this.inventoryTotals.get(actorId)===local;
      if(!current())return false;
      const files=raw.all('PRAGMA database_list',[]),main=files[0];
      if(main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||main.file===''||main.file===':memory:'||
         (files.length!==1&&(files.length!==2||files[1]?.name!=='temp'||files[1].seq!==1||
           raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)))return false;
      const stamp=()=>{
        if(!idle())return null;
        const values=[raw.get('PRAGMA main.data_version',[])?.data_version,
          raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(values):null;
      };
      const before=stamp(),capacity=this.carryCapacityOf(actorId),projection=this.inventoryDetailSource(actorId);
      // Confirm only the exact existing AC inputs. In this old non-CRAFT
      // action authoritativeItemTotal is the native persisted instance sum
      // plus this room total; a canonical unchanged cold/warm bag proves
      // the real reprojection after the one debit.
      if(before===null||!Number.isSafeInteger(capacity)||capacity<1||projection.source!=='room'||
         this.readCraftBaseline(actorId)!==0)return false;
      const cold=observePlayerLedger(db,actorId);
      if(cold.kind!=='canonical-positive'||cold.ledger.drift||cold.ledger.total!==local||
         cold.ledger.counts.size!==bag.size||
         [...bag].some(([id,n])=>!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(n)||n<=0||cold.ledger.counts.get(id)!==n)||
         projectInventoryTotal(projection.detail)!==local)return false;
      const debit=this.ac.readInventoryBounds(actorId,local,-1,capacity),
        refund=this.ac.readInventoryBounds(actorId,local-1,1,capacity);
      if(debit?.code!==null||refund?.code!==InventoryReject.OVERFLOW||!current())return false;
      const oven=this.nativeToastOvenReadFor(actorId)?.(host);
      if(oven?.kind!=='fire-out'||oven.x!==ORIGINAL_TOAST_OVEN.x||oven.y!==ORIGINAL_TOAST_OVEN.y||!oven.current()||
         Math.hypot(oven.x+.5-body.x,oven.y+.5-body.y)>EXTINGUISH_RADIUS||
         !nativeWorldOriginalMethod('hasOnlyOriginalV1ToastOven').call(host,this.id))return false;
      const finalProjection=this.inventoryDetailSource(actorId);
      return current()&&oven.current()&&this.carryCapacityOf(actorId)===capacity&&
        finalProjection.source==='room'&&projectInventoryTotal(finalProjection.detail)===local&&
        [...bag].every(([id,n])=>cold.ledger.counts.get(id)===n)&&bag.size===cold.ledger.counts.size&&stamp()===before&&current();
    }catch{return false;}
  }

  private readExactNativeBoboDuplicateOfferingLoss(actorId:string):string|null {
    return this.readExactNativeBoboOfferingLoss(actorId,'duplicate');
  }

  private readExactNativeBoboAltarRangeLoss(actorId:string):string|null {
    return this.readExactNativeBoboOfferingLoss(actorId,'altar-range');
  }

  /** Known original #734 duplicate or no-matching-altar range refusal.
   * Both require the same canonical native bag and old refund overflow;
   * the separate current World proofs never attempt an offering or summon. */
  private readExactNativeBoboOfferingLoss(actorId:string,kind:'duplicate'|'altar-range'):string|null {
    try{
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
      if(!source||this.id!=='play'||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         !seat?.connected||seat.userId!==actorId||generation===undefined)return null;
      const {host,db}=source,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics;
      if(this.db!==db||Object.getPrototypeOf(db)!==SqliteDb.prototype||db.connection!==SqliteDb.prototype.connection||
         db.get!==SqliteDb.prototype.get||db.select!==SqliteDb.prototype.select||
         this.worldSaveHost!==host||!hasExactNativeWorldPrototype(host)||!sameNativeWorldMethod(host,'useItem')||
         !sameNativeWorldMethod(host,'itemUseKind')||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'carrySlotsOf')||
         (kind==='duplicate'&&!sameNativeWorldMethod(host,'readOriginalNativeBoboDuplicateOfferingRefusal'))||
         (kind==='altar-range'&&!sameNativeWorldMethod(host,'readOriginalNativeBoboAltarRangeRefusal')))return null;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(actorId),player=this.playerState(actorId),
        starter=this.ordinaryStarterReads.get(seat),bag=this.itemCounts.get(actorId),local=this.inventoryTotals.get(actorId);
      if(!body||body.id!==actorId||player?.id!==actorId||!starter||starter.generation!==generation||starter.uncertain||
         !bag||local===undefined||!Number.isSafeInteger(local)||local<1||(bag.get(734)??0)<1||
         ![body.x,body.y,body.z].every(Number.isFinite))return null;
      const pose={x:body.x,y:body.y,z:body.z};
      const idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&
        SqliteDb.prototype.connection.call(db)===raw&&this.worldSaveHost===host&&this.swordSource===null&&
        originalOrdinaryPlayWriterRoom(this)===null&&this.status===RoomStatus.OPEN&&this.id===state.roomId&&host.roomId===this.id&&
        this.state===state&&state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&host.physics===physics&&
        physics.bodies.get(actorId)===body&&this.playerState(actorId)===player&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
        this.members.get(actorId)===seat&&seat.userId===actorId&&seat.connected&&this.memberGens.get(actorId)===generation&&
        this.memberPresence(seat)===MemberPresence.ACTIVE&&this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&
        !this.visitLedgers.has(actorId)&&!this.nativeBountyOwnColdHeld(actorId)&&!this.nativeTownStorageHeld(actorId)&&
        !host.ordinaryAssetCommitUnknownFor(db,this.id)&&this.itemCounts.get(actorId)===bag&&this.inventoryTotals.get(actorId)===local;
      if(!current())return null;
      const range=kind==='altar-range'?host.readOriginalNativeBoboAltarRangeRefusal(actorId):null;
      if(kind==='altar-range'&&(range===null||!range.current()||!current()))return null;
      const files=raw.all('PRAGMA database_list',[]),main=files[0];
      if(main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||main.file===''||main.file===':memory:'||
         (files.length!==1&&(files.length!==2||files[1]?.name!=='temp'||files[1].seq!==1||
           raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined))||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='users'",[])?.type!=='table'||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='ai_item_instances'",[])?.type!=='table')return null;
      const stamp=()=>{
        if(!idle())return null;
        const values=[raw.get('PRAGMA main.data_version',[])?.data_version,
          raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(values):null;
      };
      const before=stamp(),capacity=this.carryCapacityOf(actorId),projection=this.inventoryDetailSource(actorId);
      if(before===null||!Number.isSafeInteger(capacity)||capacity<1||projection.source!=='room'||
         this.readCraftBaseline(actorId)!==0||projectInventoryTotal(projection.detail)!==local)return null;
      const cold=observePlayerLedger(db,actorId);
      const sameBag=()=>cold.kind==='canonical-positive'&&!cold.ledger.drift&&cold.ledger.total===local&&
        cold.ledger.counts.size===bag.size&&[...bag].every(([id,n])=>Number.isSafeInteger(id)&&id>0&&
          Number.isSafeInteger(n)&&n>0&&cold.ledger.counts.get(id)===n);
      if(!sameBag()||!current())return null;
      const debit=this.ac.readInventoryBounds(actorId,local,-1,capacity),
        refund=this.ac.readInventoryBounds(actorId,local-1,1,capacity);
      if(debit?.code!==null||refund?.code!==InventoryReject.OVERFLOW||!current())return null;
      const refused=kind==='duplicate'?host.readOriginalNativeBoboDuplicateOfferingRefusal(actorId):range;
      if(refused===null||!refused.current()||!current())return null;
      const finalProjection=this.inventoryDetailSource(actorId);
      return current()&&sameBag()&&this.carryCapacityOf(actorId)===capacity&&this.readCraftBaseline(actorId)===0&&
        finalProjection.source==='room'&&projectInventoryTotal(finalProjection.detail)===local&&stamp()===before&&
        current()&&refused.current()&&current()?refused.reason:null;
    }catch{return null;}
  }

  /** Known old native #733 refund refusal; never attempt a rescue or alter
   * its range. Same physical other recipient and canonical own bag only. */
  private readExactNativeFeatherRangeLoss(actorId:string,targetId:string):string|null {
    try {
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),other=this.members.get(targetId),
        generation=this.memberGens.get(actorId),otherGeneration=this.memberGens.get(targetId);
      if(!source||this.id!=='play'||actorId===targetId||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         !seat?.connected||seat.userId!==actorId||!other?.connected||other.userId!==targetId||
         generation===undefined||otherGeneration===undefined)return null;
      const {host,db}=source,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics;
      if(this.db!==db||Object.getPrototypeOf(db)!==SqliteDb.prototype||db.connection!==SqliteDb.prototype.connection||
         db.get!==SqliteDb.prototype.get||db.select!==SqliteDb.prototype.select||
         this.worldSaveHost!==host||!hasExactNativeWorldPrototype(host)||!sameNativeWorldMethod(host,'useItem')||
         !sameNativeWorldMethod(host,'itemUseKind')||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'carrySlotsOf')||
         !sameNativeWorldMethod(host,'readOriginalNativeFeatherRangeRefusal'))return null;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(actorId),target=physics.bodies.get(targetId),
        player=this.playerState(actorId),recipient=this.playerState(targetId),starter=this.ordinaryStarterReads.get(seat),
        bag=this.itemCounts.get(actorId),local=this.inventoryTotals.get(actorId);
      if(!body||!target||body===target||body.id!==actorId||target.id!==targetId||player?.id!==actorId||
         recipient?.id!==targetId||!starter||starter.generation!==generation||starter.uncertain||!bag||
         local===undefined||!Number.isSafeInteger(local)||local<1||(bag.get(733)??0)<1||
         ![body.x,body.y,body.z,target.x,target.y,target.z].every(Number.isFinite))return null;
      const pose={x:body.x,y:body.y,z:body.z},targetPose={x:target.x,y:target.y,z:target.z};
      const idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&
        SqliteDb.prototype.connection.call(db)===raw&&this.worldSaveHost===host&&this.swordSource===null&&
        originalOrdinaryPlayWriterRoom(this)===null&&this.status===RoomStatus.OPEN&&this.id===state.roomId&&host.roomId===this.id&&
        this.state===state&&state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&host.physics===physics&&
        physics.bodies.get(actorId)===body&&physics.bodies.get(targetId)===target&&this.playerState(actorId)===player&&
        this.playerState(targetId)===recipient&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
        target.x===targetPose.x&&target.y===targetPose.y&&target.z===targetPose.z&&
        this.members.get(actorId)===seat&&seat.userId===actorId&&seat.connected&&this.memberGens.get(actorId)===generation&&
        this.members.get(targetId)===other&&other.userId===targetId&&other.connected&&this.memberGens.get(targetId)===otherGeneration&&
        this.memberPresence(seat)===MemberPresence.ACTIVE&&this.memberPresence(other)===MemberPresence.ACTIVE&&
        this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&!this.visitLedgers.has(actorId)&&!this.visitLedgers.has(targetId)&&
        !this.nativeBountyOwnColdHeld(actorId)&&!this.nativeTownStorageHeld(actorId)&&!host.ordinaryAssetCommitUnknownFor(db,this.id)&&
        this.itemCounts.get(actorId)===bag&&this.inventoryTotals.get(actorId)===local;
      if(!current())return null;
      const files=raw.all('PRAGMA database_list',[]),main=files[0];
      if(main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||main.file===''||main.file===':memory:'||
         (files.length!==1&&(files.length!==2||files[1]?.name!=='temp'||files[1].seq!==1||
           raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined))||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='users'",[])?.type!=='table'||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='ai_item_instances'",[])?.type!=='table')return null;
      const stamp=()=>{
        if(!idle())return null;
        const values=[raw.get('PRAGMA main.data_version',[])?.data_version,
          raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(values):null;
      };
      const before=stamp(),capacity=this.carryCapacityOf(actorId),projection=this.inventoryDetailSource(actorId);
      if(before===null||!Number.isSafeInteger(capacity)||capacity<1||projection.source!=='room'||
         this.readCraftBaseline(actorId)!==0||projectInventoryTotal(projection.detail)!==local)return null;
      const cold=observePlayerLedger(db,actorId);
      const sameBag=()=>cold.kind==='canonical-positive'&&!cold.ledger.drift&&cold.ledger.total===local&&
        cold.ledger.counts.size===bag.size&&[...bag].every(([id,n])=>Number.isSafeInteger(id)&&id>0&&
          Number.isSafeInteger(n)&&n>0&&cold.ledger.counts.get(id)===n);
      if(!sameBag()||!current())return null;
      const debit=this.ac.readInventoryBounds(actorId,local,-1,capacity),
        refund=this.ac.readInventoryBounds(actorId,local-1,1,capacity);
      if(debit?.code!==null||refund?.code!==InventoryReject.OVERFLOW||!current())return null;
      const refused=host.readOriginalNativeFeatherRangeRefusal(actorId,targetId);
      if(refused===null||!current())return null;
      const finalProjection=this.inventoryDetailSource(actorId);
      return current()&&sameBag()&&this.carryCapacityOf(actorId)===capacity&&this.readCraftBaseline(actorId)===0&&
        finalProjection.source==='room'&&projectInventoryTotal(finalProjection.detail)===local&&stamp()===before&&
        current()&&host.readOriginalNativeFeatherRangeRefusal(actorId,targetId)===refused&&current()?refused:null;
    }catch{return null;}
  }

  /** Pin the actual original foot first. A physically confirmed site cannot
   * fall into the generic debit path merely because this person's bag is unknown. */
  private nativeToastOvenReadFor(actorId:string):NativeToastOvenReadPort['readExactNativeToastOven']|undefined {
    const native=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
    if (native===undefined || this.id!=='play' || this.swordSource!==null || seat?.connected!==true ||
        generation===undefined) return undefined;
    const {host,db}=native, raw=db.connection(),state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid;
    const physics=host.physics,body=physics.bodies.get(actorId),player=this.playerState(actorId);
    if (body?.id!==actorId || player?.id!==actorId) return undefined;
    return (observed)=>{
      const here=()=>observed===host && this.worldSaveHost===host && this.db===db && this.swordSource===null &&
        db.connection()===raw && this.status===RoomStatus.OPEN && host.roomId===this.id && this.state===state &&
        state.roomId===this.id && tick===state.meta.tick && frame===host.frame && grid===host.grid &&
        physics===host.physics && physics.bodies.get(actorId)===body && this.playerState(actorId)===player &&
        this.members.get(actorId)===seat && seat.userId===actorId && seat.connected && this.memberGens.get(actorId)===generation;
      let site:ReturnType<NativeWorld['readOriginalV1ToastOven']>;
      try{
        if (!here() || !sameNativeWorldMethod(host,'readOriginalV1ToastOven')) return null;
        site=nativeWorldOriginalMethod('readOriginalV1ToastOven').call(host,this.id,actorId);
      }catch{return null;}
      const actual=site;
      if (actual===null) return null;
      const unconfirmed=()=>Object.freeze({kind:'unconfirmed' as const,x:actual.x,y:actual.y,current:()=>false});
      try{
        if (!here() || !actual.current()) return unconfirmed();
        const files=raw.all('PRAGMA database_list',[]), main=files[0];
        // A confirmed native in-memory DB is still the old memory path.
        if (files.length===1 && main?.name==='main' && (main.file==='' || main.file===':memory:')) return null;
        if (main?.name!=='main' || typeof main.file!=='string' || main.file==='' || main.file===':memory:')
          return unconfirmed();
        // The original file's read-only finale proof can open SQLite's built-in
        // temp catalog without creating a temp object. No attachment or shadow
        // table is allowed, and an unavailable catalog is still unconfirmed.
        if (files.length!==1 && (files.length!==2 || files[1]?.name!=='temp' || files[1].seq!==1 ||
            raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)) return unconfirmed();
        const bag=this.ordinaryStarterReads.get(seat);
        if (bag===undefined || bag.generation!==generation || bag.uncertain || this.visitLedgers.has(actorId)) return unconfirmed();
        const current=()=>{
          try{return here()&&actual.current()&&raw.nativeTransactionStatusSupported===true&&raw.isTransactionActive?.()===false&&
            this.memberPresence(seat)===MemberPresence.ACTIVE&&this.ordinaryStarterReads.get(seat)===bag&&
            !bag.uncertain&&!this.visitLedgers.has(actorId)&&
            !host.ordinaryAssetCommitUnknownFor(db,this.id);}
          catch{return false;}
        };
        return current()?Object.freeze({...actual,current}):unconfirmed();
      }catch{return unconfirmed();}
    };
  }

  /** Use the original fire setter, never the meal or cargo routes. The same
   * private Room read pins the actor and raw file both before and after. */
  private relightOriginalNativeToastOven(actorId:string):ActionOutcome {
    const host=this.worldSaveHost, ids=ORIGINAL_TOAST_OVEN,native=nativeV1PickupRooms.get(this);
    const refuse=(reason:string):ActionOutcome=>({ok:false,kind:'INVALID',reason});
    const fail=()=>refuse('炉火暂未确认。没有扣料或出餐，可在炉旁重新查看。');
    if (!(isNativeWorld(host)) || this.id!==ids.roomId || originalOrdinaryPlayWriterRoom(this)!==null ||
        !native || native.host!==host || native.db!==this.db ||
        !sameNativeWorldMethod(host,'relightStationAt') ||
        !sameNativeWorldMethod(host,'hasOnlyOriginalV1ToastOven')) return fail();
    try {
      const raw=SqliteDb.prototype.connection.call(native.db);
      if(!hasOriginalNodeSqliteAdapter(raw)||native.db.connection()!==raw)return fail();
      const read=this.nativeToastOvenReadFor(actorId);
      const body=host.physics.bodies.get(actorId);
      if (read===undefined || body?.id!==actorId || host.bodyStateOf(actorId)!=='NORMAL') return fail();
      const {x,y,z}=body;
      const samePose=()=>host.physics.bodies.get(actorId)===body &&
        body.x===x&&body.y===y&&body.z===z&&host.bodyStateOf(actorId)==='NORMAL';
      const before=read(host);
      if (before===null) return refuse('请站在姜饼糖屋原炉相邻的干地上，再点火。');
      if (before.kind==='unconfirmed'||before.x!==ids.x||before.y!==ids.y||!before.current()||!samePose()) return fail();
      // The old kitchen heat is shared by device ID. This new control must
      // never change acceptance or fire state at another built #508.
      if (!nativeWorldOriginalMethod('hasOnlyOriginalV1ToastOven').call(host,this.id))
        return refuse('暂不能确认房里只有姜饼糖屋这一座 508，未点火或扣料。');
      if (!before.current()||!samePose()) return fail();
      const needsFire=before.kind==='fire-out';
      if (needsFire && nativeWorldOriginalMethod('relightStationAt').call(host,ids.id)!==true) return fail();
      const after=read(host);
      if (after?.kind!=='ready'||after.x!==ids.x||after.y!==ids.y||!after.current()||!samePose()) return fail();
      return {ok:true,kind:'OK',
        effect:{id:ids.id,x:ids.x,y:ids.y,fireOut:false,changed:needsFire}};
    } catch { return fail(); }
  }

  /** Same real native Room/body and capacity read as the split furnace debits.
   * This port grants nothing and treats any missing original proof as unknown. */
  private nativeBrickOverflowReadFor(actorId:string):NativeBrickOverflowReadPort['readExactNativeBrickDoubleOverflow']|undefined {
    const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
    if (source===undefined || seat?.connected!==true || generation===undefined || this.swordSource!==null) return undefined;
    const {host,db}=source, state=this.state, tick=state.meta.tick,grid=host.grid, physics=host.physics;
    const body=physics.bodies.get(actorId), player=this.playerState(actorId), saved=this.ordinaryStarterReads.get(seat);
    if (body?.id!==actorId || player?.id!==actorId || saved===undefined ||
        saved.generation!==generation || saved.uncertain || this.visitLedgers.has(actorId)) return undefined;
    const raw=db.connection();
    return (observed)=>{
      const current=()=>observed===host && this.worldSaveHost===host && this.db===db && this.swordSource===null &&
        db.connection()===raw && raw.nativeTransactionStatusSupported===true && raw.isTransactionActive?.()===false &&
        this.status===RoomStatus.OPEN && host.roomId===this.id && state.roomId===this.id && this.state===state &&
        state.meta.tick===tick && host.grid===grid && host.physics===physics && physics.bodies.get(actorId)===body &&
        this.playerState(actorId)===player && this.members.get(actorId)===seat && seat.userId===actorId && seat.connected &&
        this.memberGens.get(actorId)===generation && this.ordinaryStarterReads.get(seat)===saved && !saved.uncertain;
      try {
        if (!current()) return false;
        const files=raw.all('PRAGMA database_list',[]), main=files[0];
        if (main?.name!=='main' || typeof main.file!=='string' ||
            main.file==='' || main.file===':memory:') return false;
        // Same original ordinary file rule as the real oven. A reserved empty
        // temp catalog is not an attached save or a shadow of original stock.
        if (files.length!==1 && (files.length!==2 || files[1]?.name!=='temp' || files[1].seq!==1 ||
            raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)) return false;
        const before=this.readCraftBaseline(actorId);
        return before!==null && current() &&
          this.wouldOverflowCraft(actorId,[{itemId:107,delta:-2}],1,before,153)===true && current();
      } catch { return false; }
    };
  }

  /** The actual original file's explicit #201 furnace template only.
   * Confirm old canonical units and all three original non-CRAFT AC bounds.
   * This is a known refusal, never a new settlement or a replay witness. */
  private readExactNativeStoneAxeAlchemyDoubleOverflow(actorId:string,observed:WorldSaveHost):boolean {
    try {
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
      if(!source||this.id!=='play'||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         !seat?.connected||seat.userId!==actorId||generation===undefined)return false;
      const {host,db}=source,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics;
      if(observed!==host||this.db!==db||Object.getPrototypeOf(db)!==SqliteDb.prototype||
         db.connection!==SqliteDb.prototype.connection||db.get!==SqliteDb.prototype.get||db.select!==SqliteDb.prototype.select||
         this.worldSaveHost!==host||!hasExactNativeWorldPrototype(host)||
         !sameNativeWorldMethod(host,'brewAtFurnace')||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'carrySlotsOf')||!sameNativeWorldMethod(host,'roomSystemsReplayBlocked'))return false;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(actorId),player=this.playerState(actorId),
        starter=this.ordinaryStarterReads.get(seat),bag=this.itemCounts.get(actorId),local=this.inventoryTotals.get(actorId);
      if(!body||body.id!==actorId||player?.id!==actorId||!starter||starter.generation!==generation||starter.uncertain||
         !bag||local===undefined||!Number.isSafeInteger(local)||local<4||(bag.get(101)??0)<2||(bag.get(106)??0)<2||
         ![body.x,body.y,body.z].every(Number.isFinite)||!Number.isSafeInteger(tick)||tick<0)return false;
      const pose={x:body.x,y:body.y,z:body.z};
      const idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&
        SqliteDb.prototype.connection.call(db)===raw&&this.worldSaveHost===host&&this.swordSource===null&&
        originalOrdinaryPlayWriterRoom(this)===null&&this.status===RoomStatus.OPEN&&this.id===state.roomId&&
        host.roomId===this.id&&this.state===state&&state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&
        host.physics===physics&&physics.bodies.get(actorId)===body&&this.playerState(actorId)===player&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&body.vz===0&&body.state==='NORMAL'&&
        host.bodyStateOf(actorId)==='NORMAL'&&body.carriedBy===null&&body.carrying===null&&
        this.members.get(actorId)===seat&&seat.userId===actorId&&seat.connected&&this.memberGens.get(actorId)===generation&&
        this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&!this.visitLedgers.has(actorId)&&
        !this.nativeBountyOwnColdHeld(actorId)&&!this.nativeTownStorageHeld(actorId)&&
        !host.ordinaryAssetCommitUnknownFor(db,this.id)&&!host.roomSystemsReplayBlocked().blocked&&
        this.itemCounts.get(actorId)===bag&&this.inventoryTotals.get(actorId)===local;
      if(!current())return false;
      const files=raw.all('PRAGMA database_list',[]),main=files[0];
      if(main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||main.file===''||main.file===':memory:'||
         (files.length!==1&&(files.length!==2||files[1]?.name!=='temp'||files[1].seq!==1||
           raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined))||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='users'",[])?.type!=='table'||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='ai_item_instances'",[])?.type!=='table')return false;
      const stamp=()=>{
        if(!idle())return null;
        const values=[raw.get('PRAGMA main.data_version',[])?.data_version,
          raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(values):null;
      };
      const before=stamp(),capacity=this.carryCapacityOf(actorId),projection=this.inventoryDetailSource(actorId);
      if(before===null||!Number.isSafeInteger(capacity)||capacity<1||projection.source!=='room'||
         this.readCraftBaseline(actorId)!==0||projectInventoryTotal(projection.detail)!==local)return false;
      const cold=observePlayerLedger(db,actorId);
      const sameBag=()=>cold.kind==='canonical-positive'&&!cold.ledger.drift&&cold.ledger.total===local&&
        cold.ledger.counts.size===bag.size&&[...bag].every(([id,n])=>Number.isSafeInteger(id)&&id>0&&
          Number.isSafeInteger(n)&&n>0&&cold.ledger.counts.get(id)===n);
      if(!sameBag()||!current())return false;
      // The old debit uses the actual local map and each later applyInventory
      // reprojects it. No output is applied on its original full-bag rejection.
      const after=local-4,debit=this.ac.readInventoryBounds(actorId,local,-4,capacity),
        grant=this.ac.readInventoryBounds(actorId,after,1,capacity),
        refund=this.ac.readInventoryBounds(actorId,after,4,capacity);
      const finalProjection=this.inventoryDetailSource(actorId);
      return debit?.code===null&&grant?.code===InventoryReject.OVERFLOW&&refund?.code===InventoryReject.OVERFLOW&&
        current()&&sameBag()&&this.carryCapacityOf(actorId)===capacity&&this.readCraftBaseline(actorId)===0&&
        finalProjection.source==='room'&&projectInventoryTotal(finalProjection.detail)===local&&stamp()===before&&current();
    }catch{return false;}
  }

  /** The actual original file's legacy #165 furnace template only.
   * Confirm old canonical units and all three original non-CRAFT AC bounds.
   * This is a known refusal, never a new settlement or a replay witness. */
  private readExactNativeLegacyBottleAlchemyDoubleOverflow(actorId:string,observed:WorldSaveHost):boolean {
    try {
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(actorId),generation=this.memberGens.get(actorId);
      if(!source||this.id!=='play'||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         !seat?.connected||seat.userId!==actorId||generation===undefined)return false;
      const {host,db}=source,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics;
      if(observed!==host||this.db!==db||Object.getPrototypeOf(db)!==SqliteDb.prototype||
         db.connection!==SqliteDb.prototype.connection||db.get!==SqliteDb.prototype.get||db.select!==SqliteDb.prototype.select||
         this.worldSaveHost!==host||!hasExactNativeWorldPrototype(host)||
         !sameNativeWorldMethod(host,'brewAtFurnace')||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'carrySlotsOf')||!sameNativeWorldMethod(host,'roomSystemsReplayBlocked')||
          Object.getPrototypeOf(this.ac)!==AntiCheatRoom.prototype||this.ac.inventory!==AntiCheatRoom.prototype.inventory||
          this.ac.readInventoryBounds!==AntiCheatRoom.prototype.readInventoryBounds||
          this.applyInventory!==RoomRuntime.prototype.applyInventory||
          this.authoritativeItemTotal!==RoomRuntime.prototype.authoritativeItemTotal||
          this.authoritativeItemCount!==RoomRuntime.prototype.authoritativeItemCount||
          this.carryCapacityOf!==RoomRuntime.prototype.carryCapacityOf||
          this.projectInventoryTotalFor!==RoomRuntime.prototype.projectInventoryTotalFor||
          this.authorize!==RoomRuntime.prototype.authorize||!this.authorize(actorId,RoomAction.USE_ALCHEMY_FURNACE).allowed)return false;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(actorId),player=this.playerState(actorId),
        starter=this.ordinaryStarterReads.get(seat),bag=this.itemCounts.get(actorId),local=this.inventoryTotals.get(actorId);
      if(!body||body.id!==actorId||player?.id!==actorId||!starter||starter.generation!==generation||starter.uncertain||
         !bag||local===undefined||!Number.isSafeInteger(local)||local<1||(bag.get(108)??0)<1||
         ![body.x,body.y,body.z].every(Number.isFinite)||!Number.isSafeInteger(tick)||tick<0)return false;
      const pose={x:body.x,y:body.y,z:body.z},role=seat.role;
      const idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&
        SqliteDb.prototype.connection.call(db)===raw&&this.worldSaveHost===host&&this.swordSource===null&&
        originalOrdinaryPlayWriterRoom(this)===null&&this.status===RoomStatus.OPEN&&this.id===state.roomId&&
        host.roomId===this.id&&this.state===state&&state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&
        host.physics===physics&&physics.bodies.get(actorId)===body&&this.playerState(actorId)===player&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&body.vz===0&&body.state==='NORMAL'&&
        host.bodyStateOf(actorId)==='NORMAL'&&body.carriedBy===null&&body.carrying===null&&
        this.members.get(actorId)===seat&&seat.userId===actorId&&seat.connected&&seat.role===role&&
        this.authorize(actorId,RoomAction.USE_ALCHEMY_FURNACE).allowed&&this.memberGens.get(actorId)===generation&&
        this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&!this.visitLedgers.has(actorId)&&
        !this.nativeBountyOwnColdHeld(actorId)&&!this.nativeTownStorageHeld(actorId)&&
        !host.ordinaryAssetCommitUnknownFor(db,this.id)&&!host.roomSystemsReplayBlocked().blocked&&
        this.itemCounts.get(actorId)===bag&&this.inventoryTotals.get(actorId)===local;
      if(!current())return false;
      const files=raw.all('PRAGMA database_list',[]),main=files[0];
      if(main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||main.file===''||main.file===':memory:'||
         (files.length!==1&&(files.length!==2||files[1]?.name!=='temp'||files[1].seq!==1||
           raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined))||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='users'",[])?.type!=='table'||
         raw.get("SELECT type FROM main.sqlite_schema WHERE name='ai_item_instances'",[])?.type!=='table')return false;
      const stamp=()=>{
        if(!idle())return null;
        const values=[raw.get('PRAGMA main.data_version',[])?.data_version,
          raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(values):null;
      };
      const before=stamp(),capacity=this.carryCapacityOf(actorId),projection=this.inventoryDetailSource(actorId);
      if(before===null||!Number.isSafeInteger(capacity)||capacity<1||!Number.isSafeInteger(capacity+1)||local!==capacity+1||projection.source!=='room'||
         this.readCraftBaseline(actorId)!==0||projectInventoryTotal(projection.detail)!==local)return false;
      const cold=observePlayerLedger(db,actorId);
      const sameBag=()=>cold.kind==='canonical-positive'&&!cold.ledger.drift&&cold.ledger.total===local&&
        cold.ledger.counts.size===bag.size&&[...bag].every(([id,n])=>Number.isSafeInteger(id)&&id>0&&
          Number.isSafeInteger(n)&&n>0&&cold.ledger.counts.get(id)===n);
      if(!sameBag()||!current())return false;
      // The old debit uses the actual local map and each later applyInventory
      // reprojects it. No output is applied on its original full-bag rejection.
      const after=local-1,debit=this.ac.readInventoryBounds(actorId,local,-1,capacity),
        grant=this.ac.readInventoryBounds(actorId,after,3,capacity),
        refund=this.ac.readInventoryBounds(actorId,after,1,capacity);
      const finalProjection=this.inventoryDetailSource(actorId);
      return debit?.code===null&&grant?.code===InventoryReject.OVERFLOW&&refund?.code===InventoryReject.OVERFLOW&&
        current()&&sameBag()&&this.carryCapacityOf(actorId)===capacity&&this.readCraftBaseline(actorId)===0&&
        finalProjection.source==='room'&&projectInventoryTotal(finalProjection.detail)===local&&stamp()===before&&current();
    }catch{return false;}
  }

  /** One authoritative read per synchronous CRAFT. Only no database defaults to zero. */
  private readCraftBaseline(userId: string): number | null {
    try {
      return this.db === null ? 0 : peekItemTotalOf(this.db, userId);
    } catch {
      return null;
    }
  }

  /**
   * Only recognize a normal capacity refusal, never authorize a craft here.
   * Under the host read contract, null/no detail leaves the bag in this room;
   * the synchronous CRAFT debit touches no host inventory. A host-owned detail
   * (even []) or a failing read is not proof how it would project after debit.
   * The old ledger's local total is the debit baseline, not necessarily the
   * projection after debit. Only the actual applyInventory calls write either.
   */
  private wouldOverflowCraft(
    userId: string, materials: readonly InventoryOp[], outputCount: number, baseline: number,
    mayHoldNativeDriftFor?: 153 | 159 | 602 | 201,
  ): boolean | null {
    const seat = this.members.get(userId);
    if (!seat?.connected || !Number.isSafeInteger(outputCount) || outputCount <= 0) return null;
    const host = this.worldSaveHost, tick = this.state.meta.tick;
    const db = this.db, generation = this.memberGens.get(userId);
    try {
      const projection = this.inventoryDetailSource(userId);
      if (projection.source === 'host') return null;
      const capacity = this.carryCapacityOf(userId);
      const local = this.inventoryTotals.get(userId) ?? 0;
      if (!Number.isSafeInteger(local) || local < 0 ||
          !Number.isSafeInteger(capacity) || capacity < 0) return null;

      const detailTotal = projection.source === 'room' ? projectInventoryTotal(projection.detail) : local;
      const drift = detailTotal !== local;
      if (drift && mayHoldNativeDriftFor === undefined) return null;
      const owned = this.itemCounts.get(userId);
      if ((projection.source === 'none') !== (owned === undefined)) return null;
      const afterSpend = new Map<number, number>(owned);
      for (const n of afterSpend.values()) {
        if (!Number.isSafeInteger(n) || n < 0) return null;
      }
      let net = 0;
      for (const { itemId, delta } of materials) {
        const held = afterSpend.get(itemId) ?? 0;
        if (!Number.isSafeInteger(itemId) || itemId <= 0 ||
            !Number.isSafeInteger(delta) || delta >= 0 || held < -delta) return null;
        afterSpend.set(itemId, held + delta);
        net += delta;
      }
      if (!Number.isSafeInteger(net)) return null;

      // An absent Map with no debit keeps the local total; a real zero-count
      // Map still projects zero. Persisted item instances count in both legs.
      const projected = owned === undefined ? local :
        projectInventoryTotal(Array.from(afterSpend.values(), quantity => ({ quantity })));
      const before = baseline + local, after = baseline + projected;
      if (!Number.isSafeInteger(projected) || !Number.isFinite(before) || !Number.isFinite(after) ||
          this.worldSaveHost !== host || this.state.meta.tick !== tick ||
          this.members.get(userId) !== seat || !seat.connected) return null;

      const debit = this.ac.readInventoryBounds(userId, before, net, capacity);
      const grant = this.ac.readInventoryBounds(userId, after, outputCount, capacity);
      if (drift || mayHoldNativeDriftFor === 153) {
        // Keep the legacy path unless the native debit can pass but its gain
        // and refund would both overflow after the room's real reprojection.
        const [first, second] = materials;
        const exactExchange = mayHoldNativeDriftFor === 159
          ? outputCount === 10 && materials.length === 2 &&
            first?.itemId === 116 && first?.delta === -1 &&
            second?.itemId === 155 && second?.delta === -1
          : mayHoldNativeDriftFor === 201
            ? outputCount === 1 && materials.length === 2 &&
              first?.itemId === 101 && first?.delta === -2 &&
              second?.itemId === 106 && second?.delta === -2
          : (mayHoldNativeDriftFor === 602 || mayHoldNativeDriftFor === 153) &&
            outputCount === 1 && materials.length === 1 &&
            first?.itemId === (mayHoldNativeDriftFor === 602 ? 163 : 107) && first?.delta === -2;
        const seatRead = this.ordinaryStarterReads.get(seat);
        if (!exactExchange ||
            !(db instanceof SqliteDb) || this.db !== db || this.status !== RoomStatus.OPEN ||
            !(isNativeWorld(host)) || host.roomId !== this.id ||
            !sameNativeWorldMethod(host,'inventoryDetailOf') ||
            !sameNativeWorldMethod(host,'carrySlotsOf') ||
            generation === undefined || this.memberGens.get(userId) !== generation ||
            seatRead === undefined || seatRead.generation !== generation || seatRead.uncertain ||
            this.visitLedgers.has(userId) || this.itemCounts.get(userId) !== owned ||
            (this.inventoryTotals.get(userId) ?? 0) !== local ||
            !Number.isSafeInteger(baseline) || baseline < 0 || !Number.isSafeInteger(detailTotal) ||
            !Number.isSafeInteger(before) || !Number.isSafeInteger(after) ||
            !Number.isSafeInteger(after + outputCount) || !Number.isSafeInteger(after - net) ||
            debit?.code !== null || grant?.code !== InventoryReject.OVERFLOW) return null;
        if (mayHoldNativeDriftFor === 201) {
          // This additional refusal is only for the actual original default
          // file play with known native bounds. It creates no hold, permission,
          // alternative action, inventory normalization or new refund path.
          if (this.id !== 'play' || this.state.roomId !== this.id || this.swordSource !== null ||
              originalOrdinaryPlayWriterRoom(this) !== null || db.connection !== SqliteDb.prototype.connection) return null;
          const raw = SqliteDb.prototype.connection.call(db);
          const idle = () => hasOriginalNodeSqliteAdapter(raw) && raw.nativeTransactionStatusSupported === true &&
            raw.isTransactionActive?.() === false && readOriginalNodeSqliteNativeTransactionActive(raw) === false;
          if (!idle()) return null;
          const files = raw.all('PRAGMA database_list', []), main = files[0];
          if (main?.name !== 'main' || main.seq !== 0 || typeof main.file !== 'string' ||
              main.file === '' || main.file === ':memory:') return null;
          if (files.length !== 1 && (files.length !== 2 || files[1]?.name !== 'temp' || files[1].seq !== 1 ||
              raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1', []) !== undefined)) return null;
          if (!idle() || this.db !== db || SqliteDb.prototype.connection.call(db) !== raw ||
              this.worldSaveHost !== host || this.status !== RoomStatus.OPEN || this.state.meta.tick !== tick ||
              this.members.get(userId) !== seat || !seat.connected || this.memberGens.get(userId) !== generation ||
              this.ordinaryStarterReads.get(seat) !== seatRead || this.itemCounts.get(userId) !== owned ||
              (this.inventoryTotals.get(userId) ?? 0) !== local || this.carryCapacityOf(userId) !== capacity) return null;
        }
        const refund = this.ac.readInventoryBounds(userId, after, -net, capacity);
        return refund?.code === InventoryReject.OVERFLOW ? true : null;
      }
      if (!debit || !grant ||
          (debit.code !== null && debit.code !== InventoryReject.OVERFLOW) ||
          (grant.code !== null && grant.code !== InventoryReject.OVERFLOW)) return null;
      return debit.code === InventoryReject.OVERFLOW || grant.code === InventoryReject.OVERFLOW;
    } catch {
      return null; // Inconclusive: let existing settlement handle the request.
    }
  }

  /** 把本次 ops 的净变化记到服务端总量上(仅供 `authoritativeItemTotal` 用)。 */
  private applyItemTotalDelta(userId: string, ops: readonly InventoryOp[]): void {
    const net = ops.reduce((s, o) => s + o.delta, 0);
    if (net === 0) return;
    const next = (this.inventoryTotals.get(userId) ?? 0) + net;
    /* 不允许负总量 —— 那意味着内存账与库不一致,夹到 0 并留给上层发现。 */
    this.inventoryTotals.set(userId, next < 0 ? 0 : next);
  }

  /**
   * 权威背包容量 —— 不是客户端自报值(WS-FND-152 起也不再是**第二份**口径)。
   *
   * ## 两个来源,按优先级
   *
   * ```text
   * 1 世界源的 `carrySlotsOf(userId)`  ← 成长档案的 carrySlots(每级由 recompute 重算,
   *                                      带天赋摊平)⇒ 改档案真的会改容量
   * 2 回落到 `carryCapacityOfLevel(level)` ← 与冻结层 statsAtLevel 同源
   * ```
   *
   * 修前这里是内联的 `8 + (lv - 1)`:与 `progression.statsAtLevel` 是同一条规则的
   * **两份实现**。两份数今天恰好相等 ⇒ **没有任何判据能看出它们已经分开**;
   * 而改冻结层 / 改档案都不会让房间容量动一位。判据:`tests/WS-FND-152`。
   */
  carryCapacityOf(userId: string): number {
    const fromWorld = this.worldSaveHost?.carrySlotsOf?.(userId) ?? null;
    if (fromWorld !== null && Number.isFinite(fromWorld) && fromWorld > 0) {
      return carryItemCapacity(fromWorld);
    }
    const lv = this.state.players.find((p) => p.id === userId)?.level ?? 1;
    return carryItemCapacity(carryCapacityOfLevel(lv));
  }

  /**
   * 奇物名字缓存的有效期(毫秒)。
   * `inventoryOf` 被广播循环按约 5Hz 对每条连接调一次,而奇物解析器每次调用都重建 O(配方数) 的索引(`alchemy/oddity.ts`)。
   * WS-FND-275 之前背包里每件奇物各付一次 ⇒ 20 件 × 1 万行配方一次读约 60ms(SQLite 约 1 秒);
   * 之后整批奇物经端口的批量口 `itemNamesOf` 只付一次,但这一次仍是 O(配方数)(同口径实测:内存库约 2~5ms、SQLite 约 30~75ms),
   * 所以缓存照旧要留:背包里的奇物 id 集合没变、且上次全部认得 ⇒ 有效期内直接用上次的名字表。
   * 取舍:已认得的名字,库里被改写 / 撞号改判之后最多 `ODDITY_NAMES_TTL_MS` 才反映;没认出的奇物从不缓存(入库后下一次读就认得)。
   */
  static readonly ODDITY_NAMES_TTL_MS = 10_000;
  /** userId → 上次「全部认得」的奇物名字表。键 = 排序后的奇物 id 串:背包里换了任何一件奇物,整条失效。 */
  private readonly oddityNamesCache = new Map<string, { key: string; names: Record<number, string>; atMs: number }>();

  /** Only the legacy, untagged numeric display caller may keep its true
   * ordinary bag if an optional oddity name lookup alone throws. This pin
   * neither supplies identity for an oddity nor settles any asset action. */
  private pinOriginalOrdinaryNumericBagDisplay(userId:string,items:Readonly<Record<number,number>>):(()=>Readonly<{capacity:number;stamp:string}>|null)|null {
    try {
      const source=nativeV1PickupRooms.get(this),seat=this.members.get(userId),generation=this.memberGens.get(userId);
      if(!source||this.id!=='play'||this.swordSource!==null||originalOrdinaryPlayWriterRoom(this)!==null||
         this.requireJoinToken||!seat?.connected||seat.userId!==userId||generation===undefined||
         this.nativeTownStorageVerifiedSeats.has(seat)||this.nativeTownStorageHolds.has(userId))return null;
      const {host,db}=source,state=this.state,tick=state.meta.tick,frame=host.frame,grid=host.grid,physics=host.physics;
      if(this.db!==db||Object.getPrototypeOf(db)!==SqliteDb.prototype||db.connection!==SqliteDb.prototype.connection||
         db.get!==SqliteDb.prototype.get||db.select!==SqliteDb.prototype.select||this.worldSaveHost!==host||
         !hasExactNativeWorldPrototype(host)||!sameNativeWorldMethod(host,'inventoryDetailOf')||
         !sameNativeWorldMethod(host,'alchemyForgePort')||!sameNativeWorldMethod(host,'carrySlotsOf')||
         !sameNativeWorldMethod(host,'ordinaryAssetCommitUnknownFor')||
         !sameNativeWorldMethod(host,'roomSystemsReplayBlocked')||
         this.authoritativeItemIds!==RoomRuntime.prototype.authoritativeItemIds||
         this.authoritativeItemCount!==RoomRuntime.prototype.authoritativeItemCount||
         this.carryCapacityOf!==RoomRuntime.prototype.carryCapacityOf||!hasOrdinaryV1NpcLedgerScope(state,host))return null;
      const raw=SqliteDb.prototype.connection.call(db),body=physics.bodies.get(userId),player=this.playerState(userId),
        starter=this.ordinaryStarterReads.get(seat),bag=this.itemCounts.get(userId),local=this.inventoryTotals.get(userId);
      if(!body||body.id!==userId||player?.id!==userId||!starter||starter.generation!==generation||starter.uncertain||
         !bag||local===undefined||!Number.isSafeInteger(local)||local<1)return null;
      const positive=Object.entries(items),idle=()=>hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
      const current=()=>idle()&&nativeV1PickupRooms.get(this)===source&&this.db===db&&
        SqliteDb.prototype.connection.call(db)===raw&&this.worldSaveHost===host&&this.swordSource===null&&
        originalOrdinaryPlayWriterRoom(this)===null&&!this.requireJoinToken&&
        !this.nativeTownStorageVerifiedSeats.has(seat)&&!this.nativeTownStorageHolds.has(userId)&&!this.nativeBountyOwnColdHeld(userId)&&
        this.status===RoomStatus.OPEN&&this.state===state&&state.roomId===this.id&&host.roomId===this.id&&
        state.meta.tick===tick&&host.frame===frame&&host.grid===grid&&host.physics===physics&&
        physics.bodies.get(userId)===body&&this.playerState(userId)===player&&this.members.get(userId)===seat&&
        seat.userId===userId&&seat.connected&&this.memberPresence(seat)===MemberPresence.ACTIVE&&
        this.memberGens.get(userId)===generation&&this.ordinaryStarterReads.get(seat)===starter&&!starter.uncertain&&
        !this.visitLedgers.has(userId)&&!this.questUnread.has(userId)&&this.ordinaryUnreadableQuestFiles.get(userId)!==db&&
        !this.npcRewardUnreadSeats.has(seat)&&!host.ordinaryAssetCommitUnknownFor(db,this.id)&&
        !host.roomSystemsReplayBlocked().blocked&&this.itemCounts.get(userId)===bag&&this.inventoryTotals.get(userId)===local;
      // The old live map retains legitimate zero entries after spending;
      // the positive numeric projection, not those zeros, is the old wire.
      const sameWarm=()=>{
        let sum=0,count=0;
        for(const [id,n] of bag){
          if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(n)||n<0||n>Number.MAX_SAFE_INTEGER-sum)return false;
          if(n>0){
            if(items[id]!==n||!Object.hasOwn(items,String(id)))return false;
            sum+=n;count+=1;
          }
        }
        return sum===local&&count===positive.length&&positive.some(([id])=>Number(id)>=10_000_000)&&
          positive.every(([id,n])=>Number.isSafeInteger(Number(id))&&String(Number(id))===id&&Number(id)>0&&
            Number.isSafeInteger(n)&&n>0&&bag.get(Number(id))===n);
      };
      const stamp=()=>{
        if(!idle())return null;
        const v=[raw.get('PRAGMA main.data_version',[])?.data_version,raw.get('PRAGMA main.schema_version',[])?.schema_version,
          raw.get('SELECT total_changes() AS n',[])?.n,host.frame,state.meta.tick];
        return v.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&idle()?JSON.stringify(v):null;
      };
      return ()=>{
        try {
          if(!current()||!sameWarm())return null;
          const main=raw.all('PRAGMA database_list',[])[0],first=stamp();
          if(first===null||main?.name!=='main'||main.seq!==0||typeof main.file!=='string'||
             !ordinaryFinaleTownNativeUsers(raw,main.file,false))return null;
          const cold=observePlayerLedger(db,userId),projection=this.inventoryDetailSource(userId),
            capacity=this.carryCapacityOf(userId);
          if(cold.kind!=='canonical-positive'||cold.ledger.drift||cold.ledger.total!==local||
             cold.ledger.counts.size!==positive.length||positive.some(([id,n])=>cold.ledger.counts.get(Number(id))!==n)||
             projection.source!=='room'||projectInventoryTotal(projection.detail)!==local||
             this.readCraftBaseline(userId)!==0||!Number.isSafeInteger(capacity)||capacity<1)return null;
          return current()&&sameWarm()&&this.carryCapacityOf(userId)===capacity&&stamp()===first&&current()?Object.freeze({capacity,stamp:first}):null;
        }catch{return null;}
      };
    }catch{return null;}
  }

  /** Existing old pushInventory alone supplies this diagnostic callback.
   * Direct inventoryOf (including the selected #513 companion) stays strict. */
  ordinaryInventoryDisplayOf(userId:string,onOptionalNamesReadError:(error:unknown)=>boolean) {
    return this.inventoryOf===RoomRuntime.prototype.inventoryOf
      ? this.inventoryOf(userId,onOptionalNamesReadError) : this.inventoryOf(userId);
  }

  /**
   * 某个玩家的背包明细(物品 id → 件数)与容量,给运输层下发用。
   * 不在成员表里 ⇒ `null`(不给外人看别人的包)。
   *
   * 背包里的奇物(id ≥ 10_000_000 = `forge_jobs.ts` 的 `FORGED_ITEM_ID_BASE`)只有 id、没有内容表名字 ⇒ 另带 `names`(id → 名字)补发;
   * 没有奇物 / 没接炼金 / 全查不到名 ⇒ 不带 `names` 键(不是空表)。缓存与新鲜度取舍见 `ODDITY_NAMES_TTL_MS`。
   */
  inventoryOf(userId: string,onOptionalNamesReadError?:(error:unknown)=>boolean): { items: Record<number, number>; capacity: number; names?: Record<number, string> } | null {
    if (!this.members.has(userId)) return null;
    const items: Record<number, number> = {};
    for (const id of this.authoritativeItemIds(userId)) items[id] = this.authoritativeItemCount(userId, id);
    /* 奇物(id ≥ 10_000_000 = forge_jobs.ts 的 FORGED_ITEM_ID_BASE)只有 id、没有内容表名字:背包下行补发名字。
       不 import alchemy/**(免得多一条 net → alchemy 依赖边),与 use_alchemy_furnace.ts 同一手法:经炼金端口的可选 itemNameOf 取。 */
    const oddIds = Object.keys(items).map(Number).filter((id) => id >= 10_000_000).sort((a, b) => a - b);
    let names: Record<number, string> = {};
    if (oddIds.length === 0) {
      this.oddityNamesCache.delete(userId);
    } else {
      const key = oddIds.join(',');
      const nowMs = this.clock.nowMs();
      const hit = this.oddityNamesCache.get(userId);
      if (hit !== undefined && hit.key === key && nowMs - hit.atMs < RoomRuntime.ODDITY_NAMES_TTL_MS) {
        names = { ...hit.names };
      } else {
        /* ⚠ 依赖说明(CR-38 小事 3,2026-12-14 用户裁 B):`itemNameOf` / `itemNamesOf` 不在 `AlchemyForgePort` 里,
           这里和 `net/actions/use_alchemy_furnace.ts` 的取名那段都是靠**转型**读它们 ⇒ 编译器不检查这两个名字。
           宿主侧改名或删掉它们时 tsc 不会报,这里只会取不到读口、奇物名字不再补发;
           改名要同时改两处(grep `itemNameOf` / `itemNamesOf`),并跑 WS-FND-253 / 275 等行为套件。 */
        const pin=onOptionalNamesReadError===undefined?null:this.pinOriginalOrdinaryNumericBagDisplay(userId,items);
        let complete = true;
        try {
          const namer = this.worldSaveHost?.alchemyForgePort?.() as {
            itemNameOf?: (itemId: number) => string | undefined;
            itemNamesOf?: (itemIds: readonly number[]) => Map<number, string>;
          } | undefined;
          /* ★ WS-FND-275:端口有批量口 itemNamesOf ⇒ 整批奇物只问一次(配方库只扫一次);
             端口只带单件口 itemNameOf(手搓桩)⇒ 逐件问,与批量口之前逐项相等。认不出的 id 两条路都取到 undefined。 */
          const batch = namer?.itemNamesOf?.(oddIds);
          for (const id of oddIds) {
            const name = batch !== undefined ? batch.get(id) : namer?.itemNameOf?.(id);
            if (name === undefined) complete = false;
            else names[id] = name;
          }
        }catch(error){
          // Only this optional name lookup may use the original nameless
          // inventory shape. Unknown or changed numeric bags still throw.
          const before=pin?.();
          if(before===undefined||before===null)throw error;
          let noted=false;
          try{noted=onOptionalNamesReadError?.(error)===true;}catch{ /* Preserve the real lookup error. */ }
          const after=noted?pin?.():null;
          if(after===undefined||after===null||after.capacity!==before.capacity||after.stamp!==before.stamp)throw error;
          this.oddityNamesCache.delete(userId);
          return {items,capacity:after.capacity};
        }
        /* 只缓存「全部认得」的结果:有一件没认出 ⇒ 不缓存,下一次读照旧去问(入库后下一帧就认得)。 */
        if (complete) this.oddityNamesCache.set(userId, { key, names: { ...names }, atMs: nowMs });
        else this.oddityNamesCache.delete(userId);
      }
    }
    return { items, capacity: this.carryCapacityOf(userId), ...(Object.keys(names).length === 0 ? {} : { names }) };
  }

  /** ★ WS-FND-227:地面物品下行的视野半径(格)。与「拾取半径 2 格」是两回事:这里是「看得见」,那里是「够得着」。 */
  static readonly GROUND_VIEW_RADIUS = 24;
  /** ★ WS-FND-227:单帧最多下发多少堆地面物品(超出时保留离玩家最近的)。 */
  static readonly GROUND_FRAME_MAX = 64;

  /** 原始坐标在这里裁切；显示圆整后的坐标不能拿来指认实际地堆。 */
  private groundFramePrefix(mat: ReturnType<WorldSaveHost['materials']>, x: number, y: number) {
    return mat.groundItemsNear(x, y, RoomRuntime.GROUND_VIEW_RADIUS)
      .filter((g) => g.itemId > 0 && Number.isFinite(g.x) && Number.isFinite(g.y))
      .slice(0, RoomRuntime.GROUND_FRAME_MAX);
  }

  private nativeInitialWildFeedReadFor(actorId:string):NativeInitialWildFeedPort['pinCurrentWildFeedTarget']|undefined {
    const native=nativeV1PickupRooms.get(this);
    if(!native||this.id!=='play'||this.swordSource!==null||isV1SwordNativeDb(native.db)||
        this.visitLedgers.has(actorId))return undefined;
    return (instanceId,speciesId)=>{
      try{
        const {host:world,db}=native,raw=SqliteDb.prototype.connection.call(db);
        const currentMainFile=()=>{
          if(this.db!==db||SqliteDb.prototype.connection.call(db)!==raw||
              !hasOriginalNodeSqliteAdapter(raw)||raw.isTransactionActive?.()!==false)return null;
          const rows=raw.all('PRAGMA database_list',[]).filter(r=>r.name==='main'),main=rows[0];
          return rows.length===1&&main?.seq===0&&typeof main.file==='string'?main.file:null;
        };
        const file=currentMainFile();
        // Genuine ordinary memory keeps the older contract. An uncertain file
        // must not turn a requested explicit live target into a legacy slot.
        if(file===''||file===':memory:')return undefined;
        if(file===null)return null;
        const seat=this.members.get(actorId),gen=this.memberGens.get(actorId),row=this.playerState(actorId);
        const state=this.state,tick=state.meta.tick,frame=world.frame,{grid,physics,mobHost}=world;
        const actor=physics.bodies.get(actorId),target=physics.bodies.get(instanceId),life=mobHost.runtimeOf(instanceId);
        if(!seat||gen===undefined||row?.id!==actorId||actor?.id!==actorId||target?.id!==instanceId||
            life===null||life.id!==instanceId||life.def.id!==speciesId||target===actor)return null;
        const role=seat.role,status=this.status;
        const current=()=>{
          try{
            return nativeV1PickupRooms.get(this)===native&&this.swordSource===null&&
              this.status===status&&status!==RoomStatus.CLOSED&&
              this.db===db&&this.worldSaveHost===world&&this.id===world.roomId&&this.state===state&&state.roomId===this.id&&
              !this.visitLedgers.has(actorId)&&state.meta.tick===tick&&world.frame===frame&&
              world.grid===grid&&world.physics===physics&&world.mobHost===mobHost&&
              seat.connected&&seat.userId===actorId&&seat.role===role&&
              this.members.get(actorId)===seat&&this.memberGens.get(actorId)===gen&&this.playerState(actorId)===row&&
              physics.bodies.get(actorId)===actor&&physics.bodies.get(instanceId)===target&&
              mobHost.runtimeOf(instanceId)===life&&life.def.id===speciesId&&life.alive&&Number.isFinite(life.hp)&&life.hp>0&&
              currentMainFile()===file&&!world.ordinaryAssetCommitUnknownFor(db,this.id);
          }catch{return false;}
        };
        return current()?current:null;
      }catch{return null;}
    };
  }

  private pickupFullReadFor(actorId: string): PickupFullReadPort['pickupOneKnownFull'] | undefined {
    const source = nativeV1PickupRooms.get(this);
    const seat = this.members.get(actorId), generation = this.memberGens.get(actorId);
    if (source === undefined || seat?.connected !== true || generation === undefined ||
        this.status !== RoomStatus.OPEN || this.visitLedgers.has(actorId)) return undefined;
    const savedBasis = this.ordinaryStarterReads.get(seat);
    const { host, db } = source;
    if (savedBasis === undefined || savedBasis.generation !== generation || savedBasis.uncertain ||
        this.worldSaveHost !== host ||
        this.db !== db || !sameNativeWorldMethod(host,'inventoryDetailOf') ||
        !sameNativeWorldMethod(host,'carrySlotsOf') ||
        !sameNativeWorldMethod(host,'groundItemsNear') ||
        !sameNativeWorldMethod(host,'takeGroundItemNear')) return undefined;
    const body = host.physics.bodies.get(actorId), row = this.playerState(actorId);
    if (body === undefined || body.id !== actorId || row === undefined) return undefined;
    const tick = this.state.meta.tick, grid = host.grid;
    return (mat, x, y) => {
      const current = (): boolean => mat === host && this.db === db && this.worldSaveHost === host &&
        this.status === RoomStatus.OPEN && this.state.meta.tick === tick && this.state.roomId === this.id &&
        host.roomId === this.id && host.grid === grid && this.members.get(actorId) === seat &&
        seat.userId === actorId && seat.connected && this.memberGens.get(actorId) === generation &&
        this.ordinaryStarterReads.get(seat) === savedBasis && !savedBasis.uncertain &&
        this.playerState(actorId) === row && host.physics.bodies.get(actorId) === body &&
        body.x === x && body.y === y;
      if (!current()) return false;
      const hot = this.inventoryTotals.get(actorId), items = this.itemCounts.get(actorId);
      if (hot === undefined || !Number.isSafeInteger(hot) || hot < 0 ||
          hot >= Number.MAX_SAFE_INTEGER || items === undefined) return false;
      const capacity = this.carryCapacityOf(actorId);
      // The production inventory() adds only nonnegative saved instances (or falls back to hot).
      // Therefore this same bounds check on the hot lower bound can prove only a refusal.
      if (!Number.isSafeInteger(capacity) || capacity <= 0 ||
          this.ac.readInventoryBounds(actorId, hot, 1, capacity)?.code !== InventoryReject.OVERFLOW) return false;
      const detail = [...items.values()];
      if (detail.some(n => !Number.isSafeInteger(n) || n < 0) ||
          projectInventoryTotal(detail.map(quantity => ({ quantity }))) !== hot) return false;
      return current() && this.inventoryTotals.get(actorId) === hot && this.itemCounts.get(actorId) === items;
    };
  }

  private pickupGroundPrefixFor(actorId: string): PickupGroundPrefixPort['readPickupGroundPrefix'] | undefined {
    const seat = this.members.get(actorId);
    const host = this.worldSaveHost;
    const tick = this.state.meta.tick;
    if (seat?.connected !== true || host === null || this.status !== RoomStatus.OPEN) return undefined;

    return (mat, x, y) => {
      const current = (): boolean => this.status === RoomStatus.OPEN &&
        this.state.meta.tick === tick && this.members.get(actorId) === seat && seat.connected &&
        this.worldSaveHost === host;
      const sameOrigin = (): boolean => {
        if (!current() || this.materialsOf() !== mat) return false;
        const at = this.hostPositionOf(actorId);
        return current() && at !== null && at.x === x && at.y === y;
      };
      try {
        if (!sameOrigin()) return { kind: 'stale' };
        let rows: ReturnType<typeof mat.groundItemsNear> | null = null;
        try { rows = this.groundFramePrefix(mat, x, y); } catch { /* 附加视图失败，再核原动作依据。 */ }
        if (!sameOrigin()) return { kind: 'stale' };
        return rows === null ? { kind: 'unavailable' } : { kind: 'current', rows };
      } catch {
        return { kind: 'stale' };
      }
    };
  }

  /**
   * ★ WS-FND-227(G13):某个玩家**视野内**的地面掉落物,给运输层下发用。
   *
   * 修前怪被打死后掉在 `mobGround`,但下行里没有地面物品 ⇒ 玩家看不到地上有东西
   * (真浏览器取证:地上 3 件 vs 拾完 0 件,世界区差分像素 = 0)。
   *
   * - 不在成员表里 ⇒ `null`(不给外人看别人身边有什么);世界源没有物质层 / 拿不到位置 ⇒ `null`(如实「读不了」,不是「没有」)。
   * - 只给 `GROUND_VIEW_RADIUS` 格内的;AI 产物的占位项(`itemId <= 0`)不下发 —— 它不是图集里的东西,客户端画不出。
   * - 最多 `GROUND_FRAME_MAX` 堆:先按离玩家的距离取最近的,再按 x、y、物品号排序输出 ⇒ 顺序与玩家怎么动无关,
   *   下行指纹才稳定(不因顺序抖动反复重发)。坐标保留两位小数,理由同上。
   */
  groundItemsOf(userId: string): { itemId: number; count: number; x: number; y: number }[] | null {
    if (!this.members.has(userId)) return null;
    const at = this.hostPositionOf(userId);
    const mat = this.materialsOf();
    if (at === null || mat === null) return null;
    const r2 = (v: number): number => Math.round(v * 100) / 100;
    const rows = this.groundFramePrefix(mat, at.x, at.y);
    let out = rows.map((g) => ({ itemId: g.itemId, count: g.count, x: r2(g.x), y: r2(g.y) }));
    // 原生前缀没满且可完整下发时，果冻王相关三种物品只在同一原落点合计公共件数。
    // 遇到两位坐标碰撞、无效行或不安全总数，保留原视图；本投影不是拾取或归属凭据。
    if (rows.length > 1 && rows.length < RoomRuntime.GROUND_FRAME_MAX &&
        Object.is(mat, this.worldSaveHost) && Number.isFinite(at.x) && Number.isFinite(at.y) &&
        out.every((g) => Number.isSafeInteger(g.itemId) && Number.isSafeInteger(g.count) && g.count > 0 &&
          Number.isFinite(g.x) && Number.isFinite(g.y))) {
      const byWirePoint = new Map<string, number[]>();
      for (const [i, g] of out.entries()) {
        if (g.itemId !== 704 && g.itemId !== 719 && g.itemId !== 727) continue;
        const key = `${g.itemId}@${g.x},${g.y}`;
        const bucket = byWirePoint.get(key);
        if (bucket === undefined) byWirePoint.set(key, [i]);
        else bucket.push(i);
      }
      const hidden = new Set<number>();
      for (const [first, ...rest] of byWirePoint.values()) {
        if (first === undefined || rest.length === 0) continue;
        const { x, y } = rows[first]!;
        if (!rest.every((i) => rows[i]!.x === x && rows[i]!.y === y)) continue;
        const count = rest.reduce((sum, i) => sum + out[i]!.count, out[first]!.count);
        if (!Number.isSafeInteger(count)) continue;
        out[first]!.count = count;
        for (const i of rest) hidden.add(i);
      }
      if (hidden.size > 0) out = out.filter((_, i) => !hidden.has(i));
    }
    out.sort((a, b) => a.x - b.x || a.y - b.y || a.itemId - b.itemId || a.count - b.count);
    return out;
  }

  /**
   * ★ WS-FND-230(G10 第三刀):在场 Boss 的站位,给运输层下发 `{t:'bossAt'}` 用。
   *
   * 修前 Boss 在客户端只有一条血条:线上没有它站在哪,屏幕上没有 Boss 本体,也就没有东西可点、可打。
   *
   * - 不在成员表里 ⇒ `null`(不给外人看);宿主没有读口 ⇒ `null`(如实「读不了」,不是「没有 Boss」)。
   * - 站位不是有限数的不下发:客户端只能把它画在 (NaN, NaN) 或原点,那是一个看起来合法的错误位置。
   * - 按 `bossId` 升序输出(与召唤先后无关),坐标保留两位小数 ⇒ 下行指纹稳定,不因顺序 / 浮点尾数反复重发。
   */
  bossPlacesOf(userId: string): { bossId: string; x: number; y: number }[] | null {
    if (!this.members.has(userId)) return null;
    const host = this.worldSaveHost;
    if (host === null || typeof host.bossPlaces !== 'function') return null;
    const r2 = (v: number): number => Math.round(v * 100) / 100;
    const out = host.bossPlaces()
      .filter((b) => Number.isFinite(b.x) && Number.isFinite(b.y))
      .map((b) => ({ bossId: b.bossId, x: r2(b.x), y: r2(b.y) }));
    out.sort((a, b) => (a.bossId < b.bossId ? -1 : a.bossId > b.bossId ? 1 : 0));
    return out;
  }

  /**
   * ★ WS-FND-284(G19-⑨):这个玩家对每位带固定差事的居民的差事状态(`居民 id → available | accepted | completed`),
   * 给运输层下发 `{t:'npcQuests'}` 用 —— 头顶的叹号 / 问号只在「真能接 / 真能交」时亮。
   *
   * 为什么不放进 NPC 帧:`npcFrame()` 不收 userId,一帧对所有连接字节相同(进度是逐玩家的);
   * 进了 NPC 帧就得升 `NPC_WIRE_VERSION`(冻结层)且每连接各编一份。
   * - 不在成员表里 ⇒ `null`(不给外人看别人的差事);
   * - 名册取 `activeNpcs()`(与 `npcFrame()` 同一份);账本的运行时形态是进程内的(`actions/npc_talk.ts` 的 Map),本方法只读、不写、不碰背包。
   * - ★ WS-FND-297:账本**不再只活在进程里** —— 存档时随背包账同一条 UPDATE 落进 `users.inventory_json` 的 `$q` 键(`exportPlayerLedgers`),
   *   入场时在 `join` 里由 `restorePlayerQuests` 读回(读回排在握手首帧推送之前)。所以重启后同一玩家重新进来,这里读到的是读回后的状态
   *   (已完成的仍是 `completed`),而不是修前的「全部 `available`」。读不回来(读库失败)才退回「没接过」,并在 `lastQuestRestore.error` 留痕。
   *   ★ WS-FND-309:读不回来的那一局里,这里仍报 `available`(读口只读、不替账本编造),但 `dispatchAction` 的 NPC_TALK 入口闸会先重试读回、
   *   仍失败就拒绝搭话,所以该玩家在这段时间里接不了也交不了固定差事,不会因为「账本是空的」而重领谢礼。
   *   ★ WS-FND-430 订正:上一条里「仍失败就拒绝搭话」现在只对**目标居民有差事**的搭话成立。入口闸已收窄为按 `payload.npcId` 判:
   *   `npcHasQuestFor(npcId)` 为 `true`(居民有差事,或证明不了他没有差事)才重试 + 拒绝;没有差事的居民(现行名册里只有镇长)
   *   在读库故障那一局里仍能闲聊,因为他们的搭话路径不读写差事账、不发谢礼、不扣料。本读口的口径不变:读不回来的那一局里仍报 `available`。
   */
  npcQuestsOf(userId: string): Record<string, QuestStatus> | null {
    if (!this.members.has(userId)) return null;
    return npcQuestStatesOf(this.id, userId, activeNpcs(), this.state);
  }

  /**
   * ★ WS-FND-391(L6 / G48):这个玩家头顶标记的**新差事**半边(`a` 可接 / `d` relay 收话人待送信 / `n` 已接 deliver·show 的需求对),
   * 给运输层下发 `{t:'npcStory'}` 用。与上面的 `npcQuestsOf` 并列、互不牵连:旧读口只认带 `quest` 字段的 18 位旧居民(键集合与码值被
   * WS-FND-284 钉着),新居民没有 `quest` 字段、客户端也不持有差事表,所以另开一个读口,旧读口一个字符不动。
   * 为什么不放进 NPC 帧:同 `npcQuestsOf`——NPC 帧不收 userId、一帧对所有连接字节相同,进帧要升冻结的 `NPC_WIRE_VERSION`。
   * - 不在成员表里 ⇒ `null`(不给外人看别人的差事);
   * - 差事账「入场没读回来」(`questUnread`)的那一局 ⇒ `null`:如实「读不了」,不替账本编造。旧读口在那一局仍报 `available`
   *   (WS-FND-309 / 430 钉着,不动),旧居民的叹号因此照亮、搭话被入口闸拒;新读口若照抄,16 位新居民会在这一局里按「可接」视角多亮、
   *   按 E 又全被闸拒,比旧居民更糟。读回成功(标记清除)后下一次读就是非 `null`,运输层的首帧因此自然补发(客户端这段时间只是晚亮,不会错亮);
   * - 差事表空(默认 / 设计图世界)⇒ `null`(由 `npcStoryMarksOf` 判),运输层一帧不发,下行字节与改前相同;
   * - 名册取 `activeNpcs()`(与 `npcFrame()` 同一份);只读,不写账本、不碰背包。
   */
  npcStoryOf(userId: string): NpcStoryMarks | null {
    if (!this.members.has(userId)) return null;
    if (this.questUnread.has(userId)) return null;
    return npcStoryMarksOf(this.id, userId, activeNpcs(), this.state);
  }

  /**
   * ★ G27:这个玩家的主线进度(六步 HUD 的只读视图),给运输层下发主线帧用。
   *
   * - 不在成员表里 ⇒ `null`(不给外人看别人的进度);宿主没有读口 / 没挂账本 ⇒ `null`
   *   (如实「读不了」,不是「第 1 步」:编造一个起点会让 HUD 在读不到时也画出 `□ 主线 1/6`)。
   * - 只读:账本在装配层挂的订阅器闭包里(`quests/mainline_wiring.ts`),本方法既不写也不碰背包;
   *   总线跨世界重置存活(`WorldSim.rebuildWorld`),所以重置 / 读档之后这里读到的仍是玩家已有进度。
   * - 返回形状与 `quests/mainline.ts` 的 `MainlineView` 逐字段相同(`stepId` 放宽成 `string`),
   *   不 import 它:`net → quests` 不在模块边表里(见 `WorldSaveHost.mainlineOf`)。
   * - 账本**没有落库**:进程重启后所有玩家回到第 1 步(本方法的读数随之回到起点),见汇报「发现但没动」。
   */
  mainlineOf(userId: string): { readonly step: number; readonly stepId: string; readonly done: boolean; readonly progress: number } | null {
    if (!this.members.has(userId)) return null;
    const host = this.worldSaveHost;
    if (host === null || typeof host.mainlineOf !== 'function') return null;
    return host.mainlineOf(userId);
  }

  /**
   * ★ WS-FND-238:读走某位玩家的待读话(Boss 击败结算等),给运输层下发 `{t:'notice'}` 用,**读走即清**。
   *
   * 与 `groundItemsOf` / `bossPlacesOf` 不同,这里不是「整表快照」而是「事件队列」:话只说一次,
   * 所以不能靠下行指纹去重,必须读走即清,否则每一轮广播都会重复下发同一句。
   * - 不在成员表里 ⇒ `null`(不给外人读别人的话,也不替他清队列);
   * - 宿主没有读口 ⇒ `null`(如实「读不了」,不是「没有话」);
   * - 没有话 ⇒ 空数组。
   */
  takeNoticesOf(userId: string): string[] | null {
    if (!this.members.has(userId)) return null;
    const host = this.worldSaveHost;
    if (host === null || typeof host.drainNotices !== 'function') return null;
    return host.drainNotices(userId);
  }

  /** Visual-only sidecar for the connected ordinary member. Cold/rejoin
   * snapshots contain none of this state. */
  originalValleyCrabRingsOf(actorId:string,seatUse:symbol,clearPrior=false):OriginalValleyCrabRings|null{
    const source=nativeV1PickupRooms.get(this);
    if(!source||(!clearPrior&&!source.host.hasOriginalValleyCrabForecast()))return null;
    const seat=this.members.get(actorId),gen=this.memberGens.get(actorId);
    if(seat?.connected!==true||seat.userId!==actorId||!ordinaryValleyCrabRole(seat.role)||gen===undefined||
      this.id!=='play'||this.state.roomId!=='play'||this.status!==RoomStatus.OPEN||
      this.worldSaveHost!==source.host||this.db!==source.db||this.visitLedgers.has(actorId))return null;
    const world=source.host,body=world.physics.bodies.get(actorId),row=this.playerState(actorId);
    if(!body||body.id!==actorId||!row||world.roomId!==this.id||
      !sameNativeWorldMethod(world,'readOriginalValleyCrabPinch'))return null;
    const frame=world.frame,tick=this.state.meta.tick;
    const rings=world.readOriginalValleyCrabPinch(actorId,seatUse).map(r=>({...r,endTick:tick+(r.endTick-frame)}));
    if(this.status!==RoomStatus.OPEN||this.worldSaveHost!==world||this.db!==source.db||
      this.state.meta.tick!==tick||world.frame!==frame||!seat.connected||!ordinaryValleyCrabRole(seat.role)||this.members.get(actorId)!==seat||
      this.memberGens.get(actorId)!==gen||this.playerState(actorId)!==row||world.physics.bodies.get(actorId)!==body)
      return null;
    return readOriginalValleyCrabRings({tick,rings});
  }

  /**
   * ★ WS-FND-254:世界钟点(0..24,带小数),给运输层下发 `{t:'clock'}` 用。
   *
   * 现读、不缓存:钟点由宿主的帧号派生(`WorldSim.hourOfDay`,读档后帧号被读回来,钟点随之一致),
   * 房间只做搬运,**不另存一份钟**(两份钟必然漂)。
   * - 宿主没有读口 ⇒ `null`(如实「读不了」,运输层据此整帧不推,客户端继续用本地占位钟);
   * - 读到的不是 [0,24) 的有限数 ⇒ `null`:客户端解析器会把它整帧作废,与其下发再被丢,不如不发。
   */
  worldHour(): number | null {
    const host = this.worldSaveHost;
    if (host === null || typeof host.hourOfDay !== 'function') return null;
    const h = host.hourOfDay();
    return Number.isFinite(h) && h >= 0 && h < 24 ? h : null;
  }

  /**
   * ★ WS-FND-317:宿主的服务端是否开着地形碰撞,给运输层写进 `welcome.collision`。
   *
   * 现读、不缓存(与 `worldHour` 同一取舍:房间只搬运,不另存一份会漂的状态)。
   * 宿主没有这个读口(手写 host 假件 / 老世界源 / 无宿主)⇒ `false`:客户端保持纯运动学预测,与改前逐字一致。
   * 只认字面 `true`:宿主给出的任何别的值都当「没开」,免得客户端比服务端更严、把玩家卡死在自己的预测里。
   */
  terrainCollisionOn(): boolean {
    const host = this.worldSaveHost;
    return host !== null && host.terrainCollision === true;
  }

  /** 本地总量记账(仅 `db === null` 时参与计算;有库时以库为准)。 */
  private readonly inventoryTotals = new Map<string, number>();
  /**
   * ★ P2(2026-11-21):`prunePlayerLedger` 真的摘掉了多少条按玩家账(可观测)。
   *
   * 为什么要有这个数:修前这两张表**只增不删**(没有清理点)⇒「长跑房间里到底
   * 攒了多少把没人用的钥匙」连一个数都没有。摘一条 +1,让清理本身可断言。
   */
  ledgerPrunes = 0;
  /** 每 tick 的合法产出凭证:userId → source 集合。 */
  private readonly grantedSources = new Map<string, Set<string>>();

  /* ══════════════ 按件权威账(`USE_ITEM` 的 itemId 读口)══════════════
   *
   * ## 为什么必须在这里、而且是一张**新的**表
   *
   * 修前 `USE_ITEM` 的 `itemId` 是**客户端自报**的(见 `actions/use_item.ts` 的
   * 历史注释):服务端只有「总量」(`authoritativeItemTotal`)和「有没有这件」分开算不了。
   * 后果是白嫖:背包里一件 733 都没有,也能无限发 `{itemId:733}` —— 因为扣减只看
   * 「总量够不够」,随便什么别的道具都能被当成 733 扣掉。
   *
   * ## 数据源为什么**不是** `ai_item_instances`(库里的明细)
   *
   * 那张表存的是「AI 生成实例」(`slot` / `recipe_hash` / `stats_json`),
   * **没有内容层 `itemId` 这一列** —— 拿它反查 `itemId` 是查不到东西的。
   * 而 `applyInventory` 的 `ops` 恰恰带着 `itemId`,且它是**唯一的库存变更路径**
   * (总量记账也在这里维护,`inventoryTotals` 是同一形态的先例)。
   * ⇒ 按件账跟着 `ops` 走:唯一写入口 = `applyItemCountDelta`。
   */
  private readonly itemCounts = new Map<string, Map<number, number>>();

  /**
   * **某玩家真的有多少件 `itemId`**(服务端权威读口)。
   *
   * 返回值语义:
   * ```
   * > 0   真的拥有这么多件
   * 0     账面没有 —— 调用方必须**拒绝**且零副作用
   * ```
   * ⚠️ 不接受负数 / 非有限 `itemId`:那不是「查不到」,是**坏参数** ⇒ 同样返回 0
   * (fail-closed:坏参数的唯一安全结论是「没有」)。
   */
  authoritativeItemCount(userId: string, itemId: number): number {
    if (!Number.isFinite(itemId)) return 0;
    const n = this.itemCounts.get(userId)?.get(Math.trunc(itemId)) ?? 0;
    return n > 0 ? n : 0;
  }

  /**
   * 该玩家**按 itemId 升序**的持有清单(> 0 件才出现)。
   *
   * `USE_ITEM` 的 `slot` 报文体用它把「第几个格子」翻译成真实的 `itemId`
   * (服务端说了算;客户端无法用一个 slot 号指认一件它没有的东西)。
   * 排序是**定序**的关键:同一份账面必须每次都给出同样的 slot 序列,
   * 否则「刷两次 slot 拿到两件不同的东西」会变成一个可复现的白嫖入口。
   */
  authoritativeItemIds(userId: string): number[] {
    const m = this.itemCounts.get(userId);
    if (m === undefined) return [];
    return [...m.entries()].filter(([, n]) => n > 0).map(([id]) => id).sort((a, b) => a - b);
  }

  // Read-only identity for a trusted Orchard visitor. A net-zero exchange
  // of wheat or flour still loses the lot. A newly restored bag, even in the
  // same visit, cannot take over the old writer's outstanding reservation.
  private readonly orchardLots = new WeakMap<Map<number, number>, object>();
  pinOrchardLots(userId: string): () => boolean {
    const bag = this.itemCounts.get(userId), member = this.visitLedgers.get(userId);
    if (!bag || !member || this.members.get(userId) !== member || !member.connected) return () => false;
    const token = this.orchardLots.get(bag) ?? Object.freeze({});
    this.orchardLots.set(bag, token);
    return () => this.itemCounts.get(userId) === bag && this.orchardLots.get(bag) === token &&
      this.members.get(userId) === member && this.visitLedgers.get(userId) === member && member.connected;
  }

  /** 把一次**已放行**的 ops 记到按件账上(唯一写入口)。 */
  private applyItemCountDelta(userId: string, ops: readonly InventoryOp[]): void {
    let m = this.itemCounts.get(userId);
    const seat = this.members.get(userId);
    const assetBag = seat === undefined ? undefined : this.ordinaryStarterReads.get(seat)?.assetBag;
    for (const op of ops) {
      if (!Number.isFinite(op.itemId) || !Number.isInteger(op.delta)) continue;
      const id = Math.trunc(op.itemId);
      if (m === undefined) {
        m = new Map<number, number>();
        this.itemCounts.set(userId, m);
      }
      const before = m.get(id) ?? 0, next = before + op.delta;
      /* 不允许负件数 —— 与总量记账的 `next < 0 ? 0` 同一取舍(账面异常夹到 0)。
         ★ 经入口(`applyInventory` → `checkInventory` 的按件判据)时**这里已不可达**:
         不足件的负 delta 在 `checkInventory` 就被 `ITEM_NEGATIVE` 拒掉,本函数只处理
         **已放行**的 ops。留着它是给「账面本来就不一致」的兜底,不是判据 ——
         判据在入口,**不要**把这里当「扣超了也无所谓」的依据(那就是修前的静默夹零)。 */
      const stored = next > 0 ? next : 0;
      if (assetBag !== undefined && stored !== before) assetBag.emptied = false;
      if ((id === 123 || id === 163) && op.delta !== 0) this.orchardLots.delete(m);
      m.set(id, stored);
      const custody=id===711?this.swordSource?.writer.custody:null;
      if (custody) {
        // One true SKU mutation must invalidate unpublished identity unless the original craft
        // caller observed this exact output and stages its fresh issue after the real write.
        if (stored!==before || op.delta!==0) this.swordPending.delete(userId);
        custody.noteNativeWrite(userId,m,before,stored,op.delta);
      }
    }
  }

  /* ══════════ ★ WS-FND-163(A4):背包账的**落库导出**与**读回落账** ══════════
   *
   * ## 修前形态(本轮最优先的那条)
   * 自动存档(`saveWorldNow`)只保证「起始包**不重发**」——
   * 那是 `user_starting_inventory` 台账,它回答「发过没有」,**不是**「手里有什么」。
   * 而这两张表(`itemCounts` / `inventoryTotals`)只活在房间里:
   * ```text
   * users.inventory_json   从 createUser 起就是 '{}',之后再没有生产写点
   * ai_item_instances      addItemInstance 只有测试调用
   * ```
   * ⇒ 「自动存档」在背包这一维上是**空的**:进程一停,背包回到空,
   *   而库里那一行还在(只是从未变过)⇒ 没有任何东西会红。
   *
   * ## 两份账都要落,而且**分开**落
   * 按件账是明细,总量账是容量闸的基准之一(见 `authoritativeItemTotal`)。
   * 只落明细 ⇒ 读回时总量得重算(而「重算」正是本仓点名的那条静默改数);
   * 只落总量 ⇒ 明细没了,`USE_ITEM` 的按件判据(白名单)直接失效。
   * ⇒ 两份都写进同一行(repo §15 的 `$total` + 数字键),读口如实报 `drift`。
   */

  /**
   * 把本房间的玩家背包账导出成落库形状(存档主机与存档报告共用)。
   *
   * 无来源的空账不导出，不覆盖上一局。普通原生资产根仅保留已确证扣空的原实包。
   */
  private readonly visitLedgers = new Map<string, MemberSession>();

  exportPlayerLedgers(): Map<string, PlayerLedgerSnapshot> {
    return this.collectPlayerLedgers();
  }

  private ordinaryExactEmptyBag(userId: string): OrdinaryNativeAssetBag | undefined {
    const seat = this.members.get(userId);
    const assetBag = seat === undefined ? undefined : this.ordinaryStarterReads.get(seat)?.assetBag;
    const counts = this.itemCounts.get(userId);
    return assetBag?.emptied === true && assetBag.isCurrent() && this.inventoryTotals.get(userId) === 0 &&
      counts !== undefined && counts.size > 0 &&
      [...counts].every(([id, n]) => Number.isSafeInteger(id) && id > 0 && n === 0) ? assetBag : undefined;
  }

  /** Retry index for real departures only. No own bag or personal fact is copied here. */
  private readonly departedOrdinaryPersonalLedgers = new Map<string, DepartedOrdinaryPersonalLedger>();

  private ordinaryPersonalDepartureSource() {
    const native = nativeV1PickupRooms.get(this);
    if (native === undefined || this.id !== 'play' || this.status === RoomStatus.CLOSED ||
        this.state.roomId !== this.id || native.db !== this.db || native.host !== this.worldSaveHost ||
        native.host.roomId !== this.id || this.swordSource !== null || originalOrdinaryPlayWriterRoom(this) !== null ||
        !hasOrdinaryV1NpcLedgerScope(this.state, native.host) ||
        !sameNativeWorldMethod(native.host,'saveToDb') ||
        !sameNativeWorldMethod(native.host,'saveLedgerTrackToDb')) return undefined;
    const db = native.db;
    try {
      if (!hasOriginalNodeSqliteAdapter(SqliteDb.prototype.connection.call(db))) return undefined;
    } catch { return undefined; }
    return Object.getPrototypeOf(db) === SqliteDb.prototype &&
      db.connection === SqliteDb.prototype.connection && db.get === SqliteDb.prototype.get &&
      db.select === SqliteDb.prototype.select && db.update === SqliteDb.prototype.update &&
      db.transaction === SqliteDb.prototype.transaction ? native : undefined;
  }

  private ordinaryPersonalDepartureFacts(userId: string) {
    const counts = this.itemCounts.get(userId), total = this.inventoryTotals.get(userId);
    if ((total ?? 0) !== 0 || (counts !== undefined && (total !== 0 ||
        [...counts].some(([id, n]) => !Number.isSafeInteger(id) || id <= 0 || n !== 0)))) return undefined;
    const quests = npcTalkQuestCodesOf(this.id, userId, this.state);
    const mainline = this.mainlineCompletedFor(userId);
    const witness = storyWitnessOf(this.id, userId, this.state);
    if (Object.keys(quests).length === 0 && mainline === 0 && witness.length === 0) return undefined;
    const finale = ordinaryFinaleTownRooms.get(this);
    const diary = finale?.returned.has(userId) ? 2 : finale?.issued.has(userId) ? 1 : 0;
    return { counts, total, quests, mainline, witness, diary, finale };
  }

  private inspectDepartedOrdinaryPersonalLedger(userId: string, departed: DepartedOrdinaryPersonalLedger,
      member: MemberSession | undefined) {
    const native = this.ordinaryPersonalDepartureSource();
    if (native === undefined || this.ordinaryUnreadableQuestFiles.get(userId) === native.db) return undefined;
    const own = this.ordinaryPersonalDepartureFacts(userId);
    if (own === undefined || (departed.counts !== undefined && (!departed.knownZero || departed.starter.uncertain)))
      return undefined;
    const exactWarmShape = own.counts === departed.counts && own.total === departed.total;
    // purgeSeat already removes the genuine zero pair. Keep its old behavior;
    // a failed-read zero must never qualify just because its Map was pruned.
    const afterOriginalPrune = member === undefined && departed.purging &&
      departed.total === 0 && own.counts === undefined && own.total === undefined;
    if (!exactWarmShape && !afterOriginalPrune) return undefined;
    const generation = this.memberGens.get(userId), grid = native.host.grid, state = this.state;
    if ((generation !== undefined && generation !== departed.starter.generation) ||
        (member !== undefined && (member !== departed.seat || generation !== departed.starter.generation))) return undefined;
    try {
      const raw = SqliteDb.prototype.connection.call(native.db);
      if (readOriginalNodeSqliteNativeTransactionActive(raw) !== false) return undefined;
      const file = raw.all('PRAGMA database_list', []).find(row => row.name === 'main')?.file;
      if (typeof file !== 'string' || file === '' || file === ':memory:') return undefined;
      const current = (active: boolean): boolean => {
        const again = this.ordinaryPersonalDepartureFacts(userId);
        return this.ordinaryPersonalDepartureSource() === native && this.state === state && native.host.grid === grid &&
          SqliteDb.prototype.connection.call(native.db) === raw && !native.host.ordinaryAssetCommitUnknownFor(native.db, this.id) &&
          this.members.get(userId) === member && this.memberGens.get(userId) === generation && !this.visitLedgers.has(userId) &&
          departed.seat.userId === userId && this.ordinaryStarterReads.get(departed.seat) === departed.starter &&
          (active ? member === undefined && this.autosaveInFlight && this.departedOrdinaryPersonalLedgers.get(userId) === departed : true) &&
          this.ordinaryUnreadableQuestFiles.get(userId) !== native.db &&
          again !== undefined && again.counts === own.counts && again.total === own.total &&
          again.mainline === own.mainline && again.diary === own.diary && again.finale === own.finale &&
          JSON.stringify(again.quests) === JSON.stringify(own.quests) &&
          JSON.stringify(again.witness) === JSON.stringify(own.witness) &&
          (departed.counts === undefined || !departed.starter.uncertain) &&
          (own.diary === 0 || this.ordinaryFinaleTownRoot() === own.finale) &&
          readOriginalNodeSqliteNativeTransactionActive(raw) === active &&
          ordinaryFinaleTownNativeUsers(raw, file, active) &&
          readOriginalNodeSqliteNativeTransactionActive(raw) === active;
      };
      if (!current(false)) return undefined;
      const version = raw.get('PRAGMA main.data_version', [])?.data_version;
      if (typeof version !== 'number' || !Number.isSafeInteger(version)) return undefined;
      const read = () => raw.get('SELECT id,inventory_json FROM main.users WHERE id=?', [userId]);
      const before = read();
      if (before?.id !== userId || typeof before.inventory_json !== 'string') return undefined;
      const cold = observePlayerLedger(native.db, userId), after = read();
      if (after?.id !== userId || after.inventory_json !== before.inventory_json ||
          raw.get('PRAGMA main.data_version', [])?.data_version !== version || !current(false)) return undefined;
      const preimage = before.inventory_json;
      const retry = { kind: 'retry' as const, db: native.db, connection: raw, before: preimage,
        current: () => {
          try { return current(true); } catch { return false; }
        } };
      if (cold.kind === 'uninitialized' && preimage === '{}' && own.diary === 0 &&
          !this.questUnread.has(userId)) return retry;
      if (cold.kind !== 'canonical-empty' && cold.kind !== 'canonical-positive') return undefined;
      const c = cold.ledger, diary = ordinaryFinaleTownFactOf(cold);
      if (own.diary > 0 && diary !== undefined && diary.roomId !== this.id) return undefined;
      // A real cold m4 covers hot m3. Do not reactivate the old direct-expiry
      // export of a present zero Map while the current cold bag is positive.
      if (c.mainline >= own.mainline && Object.entries(own.quests).every(([id, code]) => (c.quests[id] ?? 0) >= code) &&
          own.witness.every(id => c.witness.includes(id)) &&
          (own.diary === 0 || (diary !== undefined && diary.roomId === this.id && diary.stage >= own.diary))) {
        return own.counts === undefined || cold.kind === 'canonical-empty' ? { kind: 'covered' as const } : undefined;
      }
      const known = knownQuestIds(), witnesses = knownWitnessIds();
      return Object.keys(c.quests).every(id => known.has(id)) && c.witness.every(id => witnesses.has(id)) ? retry : undefined;
    } catch { return undefined; }
  }

  private rememberDepartedOrdinaryPersonalLedger(userId: string, seat: MemberSession, purging: boolean): void {
    const native = this.ordinaryPersonalDepartureSource();
    if (native === undefined || this.members.get(userId) !== seat || seat.userId !== userId ||
        this.visitLedgers.has(userId) || this.playerState(userId)?.id !== userId ||
        native.host.physics.bodies.get(userId)?.id !== userId) return;
    const starter = this.ordinaryStarterReads.get(seat), generation = this.memberGens.get(userId);
    if (starter === undefined || starter.generation !== generation) return;
    const own = this.ordinaryPersonalDepartureFacts(userId);
    if (own === undefined) return;
    const knownZero = own.counts !== undefined && starter.knownDepartureBagBasis && !starter.uncertain;
    const departed = { seat, starter, counts: own.counts, total: own.total, knownZero, purging };
    if (this.inspectDepartedOrdinaryPersonalLedger(userId, departed, seat)?.kind === 'covered') {
      this.departedOrdinaryPersonalLedgers.delete(userId);
    } else this.departedOrdinaryPersonalLedgers.set(userId, departed);
  }

  private collectPlayerLedgers(source?: typeof ASSET_LEDGER_EXPORT, leaving?: RawTravelLeave):
      Map<string, PlayerLedgerSnapshot> {
    const out = new Map<string, PlayerLedgerSnapshot>();
    const ids = new Set<string>([...this.itemCounts.keys(), ...this.inventoryTotals.keys(), ...this.members.keys()]);
    const asset = source === ASSET_LEDGER_EXPORT;
    const finaleTown = asset ? this.ordinaryFinaleTownRoot() : undefined;
    if (asset) for (const userId of this.departedOrdinaryPersonalLedgers.keys()) ids.add(userId);
    for (const userId of ids) {
      if(this.nativeBountyOwnColdHeld(userId)||this.nativeTownStorageHeld(userId))continue;
      const departed = asset && !this.members.has(userId) ? this.departedOrdinaryPersonalLedgers.get(userId) : undefined;
      let retry: ReturnType<RoomRuntime['inspectDepartedOrdinaryPersonalLedger']> = undefined;
      if (departed !== undefined) {
        const counts = this.itemCounts.get(userId);
        if ((this.inventoryTotals.get(userId) ?? 0) > 0 || (counts !== undefined && [...counts.values()].some(n => n > 0))) {
          // Real nonempty bags already use the unchanged original export.
          this.departedOrdinaryPersonalLedgers.delete(userId);
        } else {
          retry = this.inspectDepartedOrdinaryPersonalLedger(userId, departed, undefined);
          if (retry?.kind === 'covered') this.departedOrdinaryPersonalLedgers.delete(userId);
          if (retry?.kind !== 'retry') continue; // Still unknown, or already on disk.
        }
      }
      // Even a real newer hot item/quest cannot replace a native row we
      // proved was unreadable. Preserve the entire original cold value.
      if (this.ordinaryUnreadableQuestFiles.get(userId) === this.db) continue;
      const localCounts = this.itemCounts.get(userId);
      // The departed carrier passes no local inventory to the old writer.
      let counts = retry?.kind === 'retry' ? new Map<number, number>() : localCounts ?? new Map<number, number>();
      let sum = 0;
      for (const n of counts.values()) if (n > 0) sum += n;
      const total = this.inventoryTotals.get(userId) ?? sum;
      const visit = this.visitLedgers.get(userId);
      if (visit) {
        if (this.members.get(userId) !== visit || this.questUnread.has(userId) ||
            !this.itemCounts.has(userId) || !this.inventoryTotals.has(userId) ||
            !Number.isSafeInteger(total) || sum !== total) throw Error('访次背包不完整');
        // Native spending retains zero-valued slots. Omit those tombstones
        // but preserve a verified zero total as a real canonical empty save.
        const positive = new Map<number, number>();
        for (const [id, n] of counts) {
          if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(n) || n < 0) throw Error('访次物品账异常');
          if (n > 0) positive.set(id, n);
        }
        if (positive.size > PLAYER_LEDGER_ITEM_MAX) throw Error('访次背包超过保存上限');
        counts = positive;
      }
      const quests = npcTalkQuestCodesOf(this.id, userId, this.state);
      /* ★ WS-FND-318(G30):主线进度也是「非空账」的一项 —— 背包清空、没接差事、只剩主线进度的玩家同样要落盘,
         否则这类玩家的进度只活在内存里(修前的形态)。没推进过 / 没挂账本 ⇒ 0 ⇒ 快照里**没有** `mainline` 键,落盘字节与改前相同。 */
      const completed = this.mainlineCompletedFor(userId);
      // Only the existing write before this exact connected owner leaves may
      // carry the genuine queued travel fact; never advance the live ledger here.
      const pendingTravel = completed === 3 && leaving !== undefined && leaving.seat.userId === userId && leaving.seat.connected &&
        this.members.get(userId) === leaving.seat && !this.questUnread.has(userId)
        ? this.ordinaryExactEmptyBag(userId)?.travelAtLeave : undefined;
      const mainline = pendingTravel !== undefined && pendingTravel.rawSeatUse === leaving?.rawSeatUse &&
        pendingTravel.read() === 4 ? 4 : completed;
      /* ★ L7:见证过 Boss 也是「非空账」的一项 —— 背包清空、没接差事、没推进主线、只见证过 Boss 的玩家同样要落盘。
         没见证 ⇒ 空数组 ⇒ 判据与快照都与改前相同。 */
      const witness = storyWitnessOf(this.id, userId, this.state);
      if (!visit && sum === 0 && total === 0 && Object.keys(quests).length === 0 && mainline === 0 && witness.length === 0) {
        if (source !== ASSET_LEDGER_EXPORT || this.questUnread.has(userId) ||
            this.ordinaryExactEmptyBag(userId) === undefined) continue;
        // This is a real zero, not synthetic metadata and not dropped tombstones.
        counts = new Map<number, number>();
      }
      const mainlinePart = mainline > 0 ? { mainline } : {};
      const witnessPart = witness.length > 0 ? { witness } : {};
      /* ★ WS-FND-304:差事账入场时没读回来的玩家,进程内 `quests` 可能是空的(「真没有」与「没读回来」在这里分不开),
         所以带上名册 id 集,让库层在写事务里把库里现有的 `$q` 并进去再写,而不是整行覆盖抹掉。
         ★ WS-FND-318:`$m` 与 `$q` 是同一次入场读、同一个标记 ⇒ 同一个标记也让库层把库里现有的 `$m` 取大并入。
         没有标记的玩家快照里**没有**这个键,落盘字节与改前逐字节相同。
         ★ L7:见证账与 `$q` / `$m` 是同一次入场读(`restorePlayerQuests`)、同一个标记 ⇒ 带标记的玩家同时多带 `mergeStoredWitness`(内容表里认得的 Boss id 集),
         让库层把库里现有的 `$qp` 取并集并入;读失败那一局内存见证账可能是空的,不并入就会整行覆盖抹掉库里的见证。 */
      const ledger: PlayerLedgerSnapshot = this.questUnread.has(userId) || retry?.kind === 'retry'
        ? { counts, total, quests, ...mainlinePart, ...witnessPart, mergeStoredQuests: knownQuestIds(), mergeStoredWitness: knownWitnessIds() }
        : { counts, total, quests, ...mainlinePart, ...witnessPart };
      // 晚来的离席账永远只带元数据；不以旧热零覆盖当前冷实物。
      if (asset && this.db !== null && total === 0 && (localCounts === undefined || retry?.kind === 'retry')) {
        markRoomAssetMetadataLedger(this.db, userId, ledger);
      }
      if (finaleTown !== undefined && !visit) {
        markOrdinaryFinaleTownLedger(finaleTown.db, finaleTown.connection, finaleTown.file, userId, ledger, this.id,
          finaleTown.issued.has(userId), finaleTown.returned.has(userId));
      }
      if (retry?.kind === 'retry') {
        markDepartedOrdinaryRoomAssetLedger(ledger, { db: retry.db, connection: retry.connection,
          userId, before: retry.before, current: retry.current });
      }
      out.set(userId, ledger);
    }
    return out;
  }

  /**
   * 上一次**读回落账**的读数(诊断;判据用它区分「库里没有账」与「读回成空」)。
   *
   * `null` = 本房间还没读过;`applied: false` 的三种成因各不相同:
   * ```text
   * 没有库            db === null
   * 本地已有账        内存账比库新(离场已存过一次;存失败时库里那份更旧)⇒ 不覆盖
   * 库里没有可用账    没有 users 行 / 还是 '{}' / 格式读不懂(repo §15)
   * ```
   */
  lastLedgerRestore: {
    readonly userId: string;
    readonly applied: boolean;
    /** 读回的按件条目数。 */
    readonly counts: number;
    /** 读回的总量账。 */
    readonly total: number;
    /** 库里两账不一致(总量账漂了)—— 如实上报,不在这里替它改数。 */
    readonly drift: boolean;
  } | null = null;

  /** 背包账读回失败时的错因;`null` = 没有失败。 */
  lastLedgerError: string | null = null;

  /**
   * ★ WS-FND-163(A4):从库里读回**这个玩家**的背包账(入场时调一次)。
   *
   * ## 为什么只在「本房间没有这个人的账」时才读
   * 内存账永远不比库旧:
   * ```text
   * 离场前已经存过一次(leave() 先原生世界保存，再 purgeSeat)
   * 存失败时库里那份才是**更旧的**(失败已记账,但没有改库)
   * ```
   * ⇒ 无条件覆盖写会把「这一局刚产出的东西」抹成「上一次的存档」。
   * 这条边界的判据在 `tests/WS-FND-163`(负对照:本地有账 ⇒ 库里的旧值不生效)。
   */
  restorePlayerLedger(userId: string): boolean {
    if(this.isNineRegionRoom()&&!this.#nineRegionJoining?.current())return false;
    if(this.isOriginalOwn711Room())return false;
    return this.restorePlayerLedgerWithSource(userId).applied;
  }

  private restorePlayerLedgerWithSource(userId: string): { kind: LedgerRestoreKind; applied: boolean } {
    const db = this.db;
    if (db === null) {
      this.lastLedgerRestore = { userId, applied: false, counts: 0, total: 0, drift: false };
      return { kind: 'no-db', applied: false };
    }
    if (this.itemCounts.has(userId) || this.inventoryTotals.has(userId)) {
      this.lastLedgerRestore = { userId, applied: false, counts: 0, total: 0, drift: false };
      return { kind: 'retained-local', applied: false };
    }
    let observed: PlayerLedgerObservation;
    try {
      observed = observePlayerLedger(db, userId);
    } catch (e) {
      /* 读库失败**不抛**:背包读不回来不该让入场失败(与 `grantStartingInventory`
         的「入场不因一份礼物失败」同一取舍),但绝不静默。 */
      this.lastLedgerError =
        `背包账读回失败(${((e as Error)?.message ?? String(e)).slice(0, 120)})`.slice(0, 160);
      this.lastLedgerRestore = { userId, applied: false, counts: 0, total: 0, drift: false };
      return { kind: 'read-error', applied: false };
    }
    return this.installObservedPlayerLedger(userId, observed);
  }

  private installObservedPlayerLedger(userId: string, observed: PlayerLedgerObservation):
      { kind: LedgerRestoreKind; applied: boolean } {
    const row = observed.ledger;
    if (row === undefined) {
      this.lastLedgerRestore = { userId, applied: false, counts: 0, total: 0, drift: false };
      return { kind: observed.kind, applied: false };
    }
    /* 读成 0 件照旧不落空 Map；只在入席审计里区分真写过的空账与容错解析的空。 */
    if (row.counts.size === 0 && row.total === 0) {
      this.lastLedgerRestore = { userId, applied: false, counts: 0, total: 0, drift: row.drift };
      return { kind: observed.kind, applied: false };
    }
    const counts = new Map<number, number>();
    for (const [itemId, qty] of row.counts) {
      if (Number.isInteger(itemId) && itemId > 0 && Number.isInteger(qty) && qty > 0) {
        counts.set(Math.trunc(itemId), Math.trunc(qty));
      }
    }
    if (counts.size > 0) this.itemCounts.set(userId, counts);
    this.inventoryTotals.set(userId, row.total);
    this.lastLedgerError = null;
    this.lastLedgerRestore = {
      userId, applied: true, counts: counts.size, total: row.total, drift: row.drift,
    };
    return { kind: observed.kind, applied: true };
  }
  /** 差事账本读回的读数(诊断;`error` 非空 = 读库失败,本次入场按「没接过」处理)。 */
  lastQuestRestore: { userId: string; restored: number; error: string | null } | null = null;

  /**
   * ★ WS-FND-318(G30):主线进度读回的读数(诊断)。与 `lastQuestRestore` **同一次入场读**、同一个未读回标记(`questUnread`)。
   *
   * ```text
   * restored  这次读回把账本抬高了几步(库里没有 / 不高于在途进度 ⇒ 0)
   * invalid   库里 `$m` 在场但形状不合法(当「没有」处理,背包与 `$q` 照读)
   * error     读库失败的原因(与 `lastQuestRestore.error` 同源);世界源没有回填口而库里有进度 ⇒ 'no-capability'(不假装回填过)
   * ```
   */
  lastMainlineRestore: { userId: string; restored: number; invalid: boolean; error: string | null } | null = null;

  /**
   * ★ L7:见证账读回的读数(诊断)。与 `lastQuestRestore` / `lastMainlineRestore` **同一次入场读**、同一个未读回标记(`questUnread`)。
   *
   * ```text
   * restored  这次读回并进进程内见证账的条数(库里没有 / 都已在账里 ⇒ 0)
   * invalid   库里 `$qp` 在场但不是数组(当「没有」处理,背包 / `$q` / `$m` 照读)
   * error     读库失败的原因(与 `lastQuestRestore.error` 同源)
   * ```
   */
  lastWitnessRestore: { userId: string; restored: number; invalid: boolean; error: string | null } | null = null;

  /**
   * ★ WS-FND-318:某玩家主线「已完成步数」(存档导出用)。没有世界源 / 没挂账本 / 老世界源缺读口 ⇒ 0(导出端据此不写 `$m`,
   * 落盘字节与改前相同)。
   */
  private mainlineCompletedFor(userId: string): number {
    const host = this.worldSaveHost;
    if (host === null || typeof host.mainlineCompletedOf !== 'function') return 0;
    const n = host.mainlineCompletedOf(userId);
    return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0;
  }

  /** ★ WS-FND-318:把库里的 `$m` 补回主线账本(只抬不压),并记 `lastMainlineRestore`。库读本身由 `restorePlayerQuests` 做。 */
  private restorePlayerMainline(userId: string, row: ReturnType<typeof loadPlayerLedger>): void {
    const host = this.worldSaveHost;
    let restored = 0;
    let error: string | null = null;
    if (row !== undefined && row.mainline > 0) {
      if (host !== null && typeof host.restoreMainline === 'function') {
        const before = this.mainlineCompletedFor(userId);
        const after = host.restoreMainline(userId, row.mainline);
        restored = after === null ? 0 : Math.max(0, after - before);
      } else {
        error = 'no-capability';
      }
    }
    this.lastMainlineRestore = { userId, restored, invalid: row?.mainlineInvalid === true, error };
  }

  /**
   * ★ L7:把库里的 `$qp` 并进进程内见证账(只做并集,不覆盖、不压掉在途见证),并记 `lastWitnessRestore`。库读本身由 `restorePlayerQuests` 做。
   * 与差事账不同,见证单调(Boss 被打倒是已发生的事实),所以「首次读回」与「读失败后补读」是同一条路,不需要另一个并入分支。
   */
  private restorePlayerWitness(userId: string, row: ReturnType<typeof loadPlayerLedger>): void {
    const restored = row === undefined ? 0 : restoreStoryWitness(this.id, userId, row.witness, this.state);
    this.lastWitnessRestore = { userId, restored, invalid: row?.witnessInvalid === true, error: null };
  }

  /**
   * ★ WS-FND-304:「差事账入场时没读回来」的玩家集合(读库抛错的那一次入场记入)。
   *
   * 为什么要有:读失败后进程内差事账是空的,而 `exportPlayerLedgers` 看到的「空」与「库里真的没有」一模一样,
   * 第一次存档的整行 UPDATE 会把库里原有的 `$q` 抹掉。带标记的玩家导出时多带 `mergeStoredQuests`,
   * 让 `savePlayerLedgers` 在写事务里把库里现有的 `$q` 并回去(见 repo.ts 的 `mergeStoredQuestsInto`)。
   *
   * 生命周期:**离场不清**(离场后背包非空的玩家仍在导出集合里,下一次存档还会整行重写);
   * **成功读回并把库里的账并进进程内账之后才清**(见 `restorePlayerQuests`)。
   */
  private readonly questUnread = new Set<string>();
  // Only whole-row unreadable proof from the original exact native file.
  // The hold follows that file while this room can still export the actor.
  private readonly ordinaryUnreadableQuestFiles = new Map<string, SqliteDb>();

  private recoverOrdinaryUnreadableBag(userId: string, observed: PlayerLedgerObservation): boolean {
    // Already known unreadable: a tolerant parse can silently drop bad items
    // or metadata and look empty. Only a canonical real replacement can release it.
    if (observed.kind !== 'canonical-positive' && observed.kind !== 'canonical-empty') return false;
    const stored = observed.ledger;
    if (stored === undefined || stored.drift || !Number.isSafeInteger(stored.total) || stored.total < 0) return false;
    let sum = 0;
    for (const [id, count] of stored.counts) {
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(count) || count <= 0 ||
          count > Number.MAX_SAFE_INTEGER - sum) return false;
      sum += count;
    }
    if (sum !== stored.total) return false;
    const counts = this.itemCounts.get(userId), total = this.inventoryTotals.get(userId);
    if (counts === undefined && total === undefined) {
      this.installObservedPlayerLedger(userId, observed);
      return true;
    }
    if (counts === undefined || total !== stored.total) return false;
    for (const [id, count] of counts) {
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(count) || count < 0 ||
          count !== (stored.counts.get(id) ?? 0)) return false;
    }
    for (const [id, count] of stored.counts) if (counts.get(id) !== count) return false;
    return true;
  }

  /**
   * 入场时把 `users.inventory_json.$q` 读回进程内差事账本;读库失败不抛,但留 `lastQuestRestore.error`,
   * 并给该玩家记「差事账未读回」标记(`questUnread`),保证之后的存档不会把库里的 `$q` 抹掉。
   *
   * 带标记的玩家这次读回成功时,进程内可能已有账(读失败那一局里接 / 交过差事),`restoreNpcTalkQuests` 因
   * 「进程内已有账」不覆盖,单靠它对不齐库里那份 ⇒ 再对已有账做一次逐键取大并入(`mergeNpcTalkQuests`),并入完成才清标记。
   *
   * ★ WS-FND-309:本方法有两个调用点 —— 入场(`join`)与 NPC_TALK 入口闸(`dispatchAction`,只对带标记的玩家重试一次)。它幂等:
   * 进程内已有账不覆盖,所以重试不会改写已读回的账;重试成功清标记,失败则标记原样、`lastQuestRestore.error` 刷新。
   */
  restorePlayerQuests(userId: string): number {
    if(this.isNineRegionRoom()&&!this.#nineRegionJoining?.current())return 0;
    if(this.isOriginalOwn711Room())return 0;
    const db = this.db;
    if (db === null) return 0;
    try {
      const held = this.ordinaryUnreadableQuestFiles.get(userId) === db;
      const native = nativeV1PickupRooms.get(this);
      const connection = native !== undefined && native.db === db ? native.db.connection() : undefined;
      const ordinaryFile = native !== undefined && connection?.isTransactionActive?.() === false &&
        native.host === this.worldSaveHost && hasOrdinaryV1NpcLedgerScope(this.state, native.host);
      const seen = ordinaryFile ? observePlayerLedger(db, userId) : undefined;
      if (held || seen?.kind === 'unreadable') {
        // Only the original SQLite users table can establish or clear this
        // hold. A temporary shadow, ambient transaction or changed room
        // cannot manufacture proof from a tolerant read.
        const file = connection?.all('PRAGMA database_list', []).find(row => row.name === 'main')?.file;
        const exact = ordinaryFile && native !== undefined && connection !== undefined &&
          typeof file === 'string' && file !== '' && file !== ':memory:' &&
          native.db === this.db && native.db.connection() === connection &&
          native.host === this.worldSaveHost && ordinaryFinaleTownNativeUsers(connection, file, false);
        if (exact && native !== undefined && seen?.kind === 'unreadable') {
          this.ordinaryUnreadableQuestFiles.set(userId, native.db);
          throw Error('原背包和差事账格式未确认，本次未读回');
        }
        if (held) {
          const seat = this.members.get(userId);
          if (!exact || native === undefined || seen === undefined || seat?.connected !== true || this.playerState(userId)?.id !== userId ||
              native.host.physics.bodies.get(userId)?.id !== userId || this.visitLedgers.has(userId) ||
              !this.recoverOrdinaryUnreadableBag(userId, seen)) throw Error('原背包和差事账尚未确认');
        }
      }
      const row = seen === undefined ? loadPlayerLedger(db, userId) : seen.ledger;
      let restored = row === undefined ? 0 : restoreNpcTalkQuests(this.id, userId, row.quests, this.state);
      if (this.questUnread.has(userId)) {
        if (row !== undefined) restored += mergeNpcTalkQuests(this.id, userId, row.quests, this.state);
        this.questUnread.delete(userId);
      }
      this.lastQuestRestore = { userId, restored, error: null };
      /* ★ WS-FND-318:主线进度与 `$q` 同一次读、同一个 try ⇒ 读失败时两者一起走下面的 catch(不会出现「差事读到了、主线没读」的半截状态)。 */
      this.restorePlayerMainline(userId, row);
      /* ★ L7:见证账同一次读、同一个 try ⇒ 读失败时与 `$q` / `$m` 一起走下面的 catch;并集读回,标记清除与否仍只由上面那一处决定。 */
      this.restorePlayerWitness(userId, row);
      if (held) this.ordinaryUnreadableQuestFiles.delete(userId);
      return restored;
    } catch (e) {
      this.questUnread.add(userId);
      const message = ((e as Error)?.message ?? String(e)).slice(0, 120);
      this.lastQuestRestore = { userId, restored: 0, error: message };
      this.lastMainlineRestore = { userId, restored: 0, invalid: false, error: message };
      this.lastWitnessRestore = { userId, restored: 0, invalid: false, error: message };
      return 0;
    }
  }
  drainViolations(): Violation[] {
    const out = this.pendingViolations;
    this.pendingViolations = [];
    return out;
  }

  /* ── 4.35 自动存档(★ owner 裁定 2026-11-20:像 Minecraft 一样自动保存)── */

  /**
   * **存一次世界** —— 自动存档的**唯一落点**(全部触发源都经这里,
   * 不另立第二套存档格式)。
   *
   * ## 为什么是「唯一落点」
   * 存档动作此前**只**在 `step()` 的 20 帧节流里出现过一次;而「离场 / 销毁 /
   * 重置」这三种时机各自都需要同一件事。若三处各写一遍 `host.saveToDb(...)`,
   * 那么「失败怎么记」「报告怎么填」「水位怎么推」就会长出**三份口径** ——
   * 本仓 1 号病根(两份实现)的最小形态。⇒ 三处只决定**何时**调,本方法决定**怎么调**。
   *
   * ## 复用既有存档路径
   * 落盘走 `host.saveToDb(db, roomId, nowMs, playerLedgers)`(HP → `users.hp`、
   * 生物 mem → `rooms.mob_mem_json`、★ WS-FND-163:玩家背包账 →
   * `users.inventory_json`),读回走 `loadFromDb` / `restoreFromProfile` /
   * `restorePlayerLedger`。本方法**不引入任何新格式**、不写新表、不改 DDL。
   *
   * ## 失败**不抛**,但绝不静默
   * ``` 
   * 抛出去 ⇒ 一次写库失败会掀掉整个房间(离场路径还会吞掉席位回收);
   * 静默   ⇒ 表现与「存成功了」逐字相同 —— 本仓反复记的那类缺陷。
   * ```
   * ⇒ 记 `lastSaveError` / `saveFailCount` / `saveErrors[]`,并且**不动** `lastSaveAt`
   *   与 `saveCount`(那两个数只描述**成功过**的次数与时刻)。
   *
   * @param reason 触发原因(周期 / 离场 / 销毁 / 重置 / 手动)。
   * @returns 保存宿主本次调用是否正常完成；无库/无写入能力、在途或失败均返回 false。
   *          不是逐人或逐行的持久回执。
   */
  saveWorldNow(reason: AutosaveReason = 'manual'): boolean {
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom()||this.isOriginalOwnOrchardRoom()||this.isOriginalOwn711Room()||this.isOriginalOwnSaltBeaconRoom()||this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom()||this.isOriginalOwnNightRackShiftRoom()||this.isSugarOwnLocalRoom()||this.isDawnTwoWaterlinesRoom()||this.isOriginalWindShiftOrderRoom())return false;
    return this.attemptWorldSave(reason) === 'saved';
  }

  private attemptWorldSave(reason: AutosaveReason, leaving?: RawTravelLeave): WorldSaveAttempt {
    if (this.status === RoomStatus.CLOSED) return 'not-applicable';
    if(!originalOrdinaryPlayFrameMayAdvance(this))return 'in-flight';
    const db = this.db;
    const host = this.worldSaveHost;
    const now = this.clock.nowMs();
    /* 没有库 / 没有世界源 / 老宿主没实现 `saveToDb` ⇒ **什么都不做**。
       不写 `lastSaveAt`、不产 `lastSaveReport` —— 不撒谎说存过了
       (与 step 里那段 `if (this.worldSaveHost)` 同一 null 契约)。 */
    if (db === null || host === null || typeof host.saveToDb !== 'function') {
      this.lastSaveSkipReason = db === null ? 'no-db' : 'no-host';
      this.pendingNativeIntervalLedger = null;
      return 'not-applicable';
    }
    /* ★ P1(2026-11-21)**在途闸**:已经在写库时不许再进一次(判据读
       `autosaveState().inFlight`)。写库是同步的,这个标志兜的是**重入**
       (宿主回调里再碰存档 / 两个触发源在同一帧互相插队)。 */
    if (this.autosaveInFlight) return 'in-flight';
    this.autosaveInFlight = true;
    this.lastSaveAttemptTick = this.state.meta.tick;
    this.pendingNativeIntervalLedger = null;
    const frame = this.ledgerTrackFrame;
    const yieldedLedgerAtMs = this.saveCount > 0 && reason === 'interval' && this.status === RoomStatus.OPEN
      && frame !== null && !frame.playerSnapshotAttempted ? frame.yieldedAtMs : null;
    try {
      /* ★ WS-FND-163(A4):背包账(**按件账 + 总量账**)与 HP / 生物 mem
         **同一次写入、同一个落点** —— 存档动作仍然只有一个实现。
         传的是**导出结果**(空账就是空 Map):「这一次写了几份」由报告如实带出来,
         不在这里猜,也不另开第二条存档路径。 */
      const playerLedgers = this.collectPlayerLedgers(ASSET_LEDGER_EXPORT, reason === 'leave' ? leaving : undefined);
      const readNativeOmission = yieldedLedgerAtMs !== null && this.canUseIntervalLedgerHost(host)
        && db instanceof SqliteDb && db.connection().nativeTransactionStatusSupported === true
        ? bindNativeLongPlayerSnapshotOmission(host, db, this.id) : null;
      const committedSword = this.prepareSwordCheckpoint(db, host, playerLedgers, 'long');
      const r = committedSword === null
        ? host.saveToDb(db, this.id, this.lastActivityMs, playerLedgers)
        : host.saveToDb(db, this.id, this.lastActivityMs, playerLedgers, committedSword.hook);
      committedSword?.retire();
      /* 报告与库是**同一份**写入的结果:报告的 tick 取**存档后**的房间帧号,
         与 `world_tick` 同版(否则读回时两者会差一帧)。 */
      this.lastSaveReport = {
        tick: this.state.meta.tick,
        hpSaved: r.hpSaved,
        hpSkipped: r.hpSkipped,
        memRow: r.memRow,
        /* 老宿主(没有这三个数)⇒ 如实记 0:报告里恒定出现,读的人不必先判 undefined。 */
        ledgerSaved: r.ledgerSaved ?? 0,
        ledgerSkipped: r.ledgerSkipped ?? 0,
        ledgerDropped: r.ledgerDropped ?? 0,
        /* ★ WS-FND-165(B1):台账那一段 —— 老宿主(没有这三个数)⇒ 如实记 0。 */
        systemsRow: r.systemsRow ?? 0,
        systemsKeys: r.systemsKeys ?? 0,
        systemsDropped: r.systemsDropped ?? 0,
      };
      this.lastSaveAt = now;
      this.lastAutosaveAtMs = now;
      /* 保留旧的短轨时钟；仅本帧已让路、且原生整档确未带人物行时，允许以后单独补跑一次。 */
      this.lastLedgerTrackAtMs = now;
      if (yieldedLedgerAtMs !== null && this.status === RoomStatus.OPEN && this.canUseIntervalLedgerHost(host)
        && readNativeOmission?.(r) === true) {
        this.pendingNativeIntervalLedger = { host, yieldedAtMs: yieldedLedgerAtMs };
      }
      this.lastSaveReason = reason;
      this.saveCount += 1;
      this.lastSaveError = null;
      this.lastSaveSkipReason = null;
      /* ★ P1:成功 ⇒ 退避归零(失败过的那一段窗口已经过去)。 */
      this.autosaveBackoffFrames = 0;
      return 'saved';
    } catch (e) {
      const message = ((e as Error)?.message ?? String(e)).slice(0, 160);
      this.lastSaveError = `自动存档失败(${reason}):${message}`;
      this.saveFailCount += 1;
      this.saveErrors.push({ at: now, reason, message });
      if (this.saveErrors.length > SAVE_ERROR_LOG_MAX) this.saveErrors.shift();
      /* ★ P1(2026-11-21)**退避**:修前失败后每一帧都重试(20Hz 下一秒钟一次,
         永不退避)⇒ 写不进去的库会被重试打死。现在按**帧**指数放大:
         第一次失败 ⇒ 一个帧节流窗,之后每次翻倍、封顶 `AUTOSAVE_BACKOFF_MAX_FRAMES`;
         任何一次成功立刻归零(见上一支)。 */
      this.autosaveBackoffFrames = this.autosaveBackoffFrames === 0
        ? AUTOSAVE_FRAME_INTERVAL
        : Math.min(this.autosaveBackoffFrames * 2, AUTOSAVE_BACKOFF_MAX_FRAMES);
      return 'failed';
    } finally {
      this.autosaveInFlight = false;
    }
  }

  /**
   * ★ P1(2026-11-21)自动存档的**调度读数**(判据专用:调度状态本身是私有的,
   * 不该为了可测就长成第二套公开 API)。
   *
   * ```text
   * inFlight        一次写库正在进行中(闸见 `saveWorldNow`)
   * backoffFrames   当前失败退避窗(帧);0 = 不在退避
   * lastAttemptTick 上一次**尝试**存档的房间帧号(-1 = 还没试过)
   * untilBackoffOver 还差几帧才允许再试(0 = 现在允许)
   * ```
   */
  autosaveState(): {
    inFlight: boolean; backoffFrames: number; lastAttemptTick: number; untilBackoffOver: number;
  } {
    const since = this.state.meta.tick - this.lastSaveAttemptTick;
    return {
      inFlight: this.autosaveInFlight,
      backoffFrames: this.autosaveBackoffFrames,
      lastAttemptTick: this.lastSaveAttemptTick,
      untilBackoffOver: Math.max(0, this.autosaveBackoffFrames - since),
    };
  }

  /* ══════════ ★ WS-FND-165(B1):玩家快照的周期轨(等级 / 经验 / 天赋 / 位置 / 血量)══════════
   *
   * ## 它补的是哪一段
   * ```text
   * users.exp / talent_json        生产 **0 写入**(createUser 之后再没有写点)
   * users.level / pos_x / pos_y    只在 join / 断线那一刻定格(165 之前的形态;现在由本轨每 10 秒写)
   * ```
   * ⇒ 两次入场之间的一切(打怪涨的经验、走到哪里、掉了多少血)在崩溃时**全丢**。
   * 本轨按 `PLAYER_SNAPSHOT_INTERVAL_MS` 落库,把「定格在入场那一刻」变成「最近 10 秒」。
   * 重连入场读的是 `room_players.snapshot_blob` 而不是 `users.*`,同一轨在 `users.*` 之后
   * 另刷该 blob(`refreshReconnectSnapshots`,WS-FND-319),否则重启后位置仍回出生点。
   *
   * ## 状态是**字段**而不是局部变量
   * 与 `lastSaveAt` / `maybeTrimEvents` 同一取舍:调度状态 приватно,但必须**可观测**
   * (`lastPlayerSnapshotAt` / `playerSnapshotCount` / …),否则「轨没跑」与
   * 「跑了但没人需要」从外面看不出区别(live-path 那类缺陷)。
   */

  /** 周期快照的水位(建房即「刚存过」,否则首帧就会因为 `now - 0 >= 10s` 误触发)。 */
  private lastPlayerSnapshotAtMs: number;
  /** 偶发写库失败时的退避窗(墙钟毫秒,换算与理由见 `TRACK_BACKOFF_FIRST_MS`);成功即归零。 */
  private playerSnapshotBackoffMs = 0;
  /** 上一次**尝试**的墙钟(`-1` = 还没试过);只在 `playerSnapshotBackoffMs > 0` 时参与闸。 */
  private lastPlayerSnapshotAttemptMs = -1;
  /** 成功落盘次数(**失败不计**:与 `saveCount` 同一口径)。 */
  playerSnapshotCount = 0;
  /** 最近一次**成功**落盘的时刻;`null` = 还没成功过。 */
  lastPlayerSnapshotAt: number | null = null;
  /** 最近一次成功落盘的报告(几人的快照真的写进了库)。 */
  lastPlayerSnapshotReport: {
    tick: number; saved: number; skipped: number; dropped: number; reason: string;
  } | null = null;
  /** 最近一次失败的错因;`null` = 没有失败。 */
  lastPlayerSnapshotError: string | null = null;
  /** 跳过原因(`no-db` / `no-host` / `no-capability`);成功时归 `null`。 */
  lastPlayerSnapshotSkipReason: string | null = null;
  /** 最近的失败(环形,最多 8 条)—— 与 `saveErrors` 同一处置。 */
  readonly playerSnapshotErrors: { at: number; reason: string; message: string }[] = [];

  /* ══════════ ★ WS-FND-450:短周期落库轨(背包账 + 快照 + 台账 + 运行时五段 + 地形脏块,同一事务)══════════
   *
   * 状态是**字段**而不是局部变量,理由与玩家快照轨同源:调度状态私有,但必须可观测
   * (`lastLedgerTrackAt` / `ledgerTrackCount` / `ledgerTrackErrors` / …),
   * 否则「轨没跑」与「轨在失败」从外面看不出区别。
   * 与 `autosaveInFlight` **共用**同一把在途闸:两条轨不会同时写库。 */

  /** 新轨的水位(建房即「刚存过」,与 `lastPlayerSnapshotAtMs` 同一口径)。 */
  private lastLedgerTrackAtMs: number;
  /** 本次 step 的实际让路和独立人物轮；外部手动保存不借这份上下文。 */
  private ledgerTrackFrame: {
    playerSnapshotAttempted: boolean;
    yieldedAtMs: number | null;
  } | null = null;
  /** 同一宿主原定到期、让给未含人物快照的原生整档，才可提前补跑一次。 */
  private pendingNativeIntervalLedger: Readonly<{ host: WorldSaveHost; yieldedAtMs: number }> | null = null;
  /** 偶发写库失败时的退避窗(墙钟毫秒,换算与理由见 `TRACK_BACKOFF_FIRST_MS`);成功即归零。 */
  private ledgerTrackBackoffMs = 0;
  /** 上一次**尝试**的墙钟(`-1` = 还没试过);只在 `ledgerTrackBackoffMs > 0` 时参与闸。 */
  private lastLedgerTrackAttemptMs = -1;
  /** 成功落盘次数(**失败不计**:与 `saveCount` / `playerSnapshotCount` 同一口径)。 */
  ledgerTrackCount = 0;
  /** 最近一次**成功**落盘的时刻;`null` = 还没成功过。 */
  lastLedgerTrackAt: number | null = null;
  /** 最近一次成功落盘的报告(六类写入各写了多少);`null` = 还没成功过。 */
  lastLedgerTrackReport: ({ tick: number; reason: string } & LedgerTrackHostReport) | null = null;
  /** 最近一次失败的错因;`null` = 没有失败。 */
  lastLedgerTrackError: string | null = null;
  /** 跳过原因(`no-db` / `no-host` / `no-capability`);成功时归 `null`。 */
  lastLedgerTrackSkipReason: string | null = null;
  /** 最近的失败(环形,最多 8 条)—— 与 `playerSnapshotErrors` 同一处置。 */
  readonly ledgerTrackErrors: { at: number; reason: string; message: string }[] = [];
  /**
   * ★ 冷启动恢复房间系统台账的读数(`null` = 本房间还没试过)。
   *
   * 为什么必须可观测:台账是「哪几张单已结算」的唯一跨进程真值;
   * `reason: 'corrupt'` 意味着**重放窗口可能是开的**,而那件事必须看得见,
   * 不许被一句「恢复失败但房间照常跑」盖过去。
   */
  lastRoomSystemsRestore: {
    readonly applied: boolean;
    readonly added: number;
    readonly keys: number;
    readonly dayIndex: number;
    readonly dropped: number;
    readonly reason: string;
  } | null = null;
  /** 最近一次入场读回**成长档案**(等级/经验/天赋)的读数;`null` = 还没试过。 */
  lastProgressionRestore: {
    readonly userId: string;
    readonly applied: boolean;
    readonly level: number;
    readonly exp: number;
    readonly talent: number;
    readonly reason: string;
  } | null = null;
  /** 成长档案读回失败时的错因;`null` = 没有失败。 */
  lastProgressionRestoreError: string | null = null;

  /**
   * ★ WS-FND-165(B1):**冷启动恢复结算台账**(构造期调一次)。
   *
   * 位置:建房之后、任何人入场之前。此刻世界是全新的(台账空、日号 0),
   * 而库里的那份才是「这间房以前结算过什么」⇒ 必须**先**并进来,
   * 否则第一张老订单就会被当成新订单再成交一次(这正是本次要修的缺陷)。
   *
   * 失败**不抛**(与 `maybeTrimEvents` 同一取舍:冷启动不该因为一份台账起不来),
   * 但如实分类记进 `lastRoomSystemsRestore`,并由 `reason` 区分
   * 「没有库 / 宿主没这能力 / 库里没有 / 库里读不懂」。
   */
  restoreRoomSystems(): boolean {
    if(this.isNineRegionRoom())return false;
    const host = this.worldSaveHost;
    /* 顺序固定(与 `saveWorldNow` 的 null 契约同一写法):
       1 没有库          ⇒ no-db(纯内存模式没有跨进程真值)
       2 宿主没有这个能力 ⇒ no-capability(手写假件 / 老宿主,不假装做过)
       3 库**没装过**本迁移 ⇒ no-table,**直接跳过读口** —— 这一条不只是措辞:
         `MemoryDb.get()` 对不存在的表会**顺手建一张空表**,于是「读一次」会在内存
         夹具上凭空多出第 10 张表,把既有判据(`tests/WS-FND-156` FND156-7 的
         「只多了台账这一张」)打红。库从没装过 ⇒ 本来就没有台账可读。 */
    if (this.db === null) {
      this.lastRoomSystemsRestore = {
        applied: false, added: 0, keys: 0, dayIndex: 0, dropped: 0, reason: 'no-db',
      };
      return false;
    }
    if (host === null || typeof host.restoreRoomSystemsFromDb !== 'function') {
      this.lastRoomSystemsRestore = {
        applied: false, added: 0, keys: 0, dayIndex: 0, dropped: 0, reason: 'no-capability',
      };
      return false;
    }
    try {
      /* 台账表的**启动漂移检查**:装过本迁移的库 ⇒ 幂等 DDL + checksum 判定,
         漂移 ⇒ 抛(与起始包台账/归档同一条 fail-closed 纪律);没装过 ⇒ 什么都不做
         ⇒ 下面直接记 no-table,一个字节都不碰库。 */
      const boot = migrateRoomSystemsIfInstalled(this.db, this.clock.nowMs());
      if (!boot.installed) {
        this.lastRoomSystemsRestore = {
          applied: false, added: 0, keys: 0, dayIndex: 0, dropped: 0, reason: 'no-table',
        };
        return false;
      }
      const r = host.restoreRoomSystemsFromDb(this.db, this.id);
      this.lastRoomSystemsRestore = {
        applied: r.applied, added: r.added, keys: r.keys,
        dayIndex: r.dayIndex, dropped: r.dropped, reason: r.reason,
      };
      return r.applied;
    } catch (e) {
      this.lastRoomSystemsRestore = {
        applied: false, added: 0, keys: 0, dayIndex: 0, dropped: 0,
        reason: `failed:${((e as Error)?.message ?? String(e)).slice(0, 120)}`,
      };
      return false;
    }
  }

  /** Install only on the exact private native, unloaded one-seat room. */
  bindPrivateRegionalFrameFence(db:SqliteDb,world:NativeWorld,authority:Readonly<{current:()=>boolean;hold:()=>void;
      currentBambooActor?:()=>string|null}>):void {
    const bamboo=/^r2:windpass-active:[a-zA-Z0-9._-]{1,88}$/.test(this.id);
    if(!isNativeWorld(world)||this.privateRegionalFrameFence!==null||db!==this.db||world!==this.worldSaveHost||world.roomId!==this.id||
        (!/^r2:(?:kiln-joint|salt-t3-t4|cloud-cable-joint|archive-relay-joint|sugar-receiving-rebound):[A-Za-z0-9._-]{1,72}$/.test(this.id)&&!bamboo)||
        this.status!==RoomStatus.OPEN||this.members.size!==0||this.visitLedgers.size!==0||this.pendingWorldRemovals.size!==0||world.frame!==0||
        typeof authority?.current!=='function'||typeof authority.hold!=='function'||
        bamboo!==(typeof authority.currentBambooActor==='function'))
      throw Error('The private native regional frame fence has no exact unloaded room');
    const raw=SqliteDb.prototype.connection.call(db),row=getRoom(db,this.id);
    if(raw.nativeTransactionStatusSupported!==true||raw.isTransactionActive?.()!==false||
        row?.id!==this.id||row.status!==RoomStatus.CLOSED||row.owner_id!==this.ownerId||
        row.world_seed!==world.worldSeed||row.max_players!==1)
      throw Error('The private native regional frame fence needs the original closed file');
    this.privateRegionalFrameFence={db,world,raw,current:authority.current,hold:authority.hold,held:false,
      ...(bamboo&&authority.currentBambooActor?{currentBambooActor:authority.currentBambooActor}:{})};
  }

  private holdPrivateRegionalFrame():false {
    const gate=this.privateRegionalFrameFence;
    if(gate!==null&&!gate.held){
      gate.held=true;
      try{gate.hold();}catch{/* The Room-side hold remains sticky. */}
    }
    return false;
  }

  private privateRegionalFrameKnown():boolean {
    const gate=this.privateRegionalFrameFence;
    if(gate===null)return originalOrdinaryPlayFrameMayAdvance(this);
    if(gate.held)return false;
    try{
      // Only the opted-in W1 clock may follow its genuine tracked MEMBER.
      // All other private regional workshops keep their original OWNER rule.
      const actor=gate.currentBambooActor===undefined?this.ownerId:gate.currentBambooActor();
      if(typeof actor!=='string'||!actor)return this.holdPrivateRegionalFrame();
      const role=actor===this.ownerId?RoomRole.OWNER:RoomRole.MEMBER;
      const m=this.members.get(actor),generation=this.memberGens.get(actor),wire=this.state.players[0];
      const {grid,physics,frame}=gate.world,body=physics.bodies.get(actor);
      if(this.db===gate.db&&this.worldSaveHost===gate.world&&gate.world.roomId===this.id&&this.state.roomId===this.id&&
        this.status===RoomStatus.OPEN&&this.members.size===1&&this.pendingWorldRemovals.size===0&&
        this.state.players.length===1&&wire?.id===actor&&m?.connected&&m.role===role&&
        this.visitLedgers.get(actor)===m&&generation!==undefined&&body?.id===actor&&
        gate.raw===SqliteDb.prototype.connection.call(gate.db)&&gate.raw.isTransactionActive?.()===false&&
        !gate.world.ordinaryAssetCommitUnknownFor(gate.db,this.id)&&gate.current()===true&&
        (gate.currentBambooActor===undefined||gate.currentBambooActor()===actor)&&
        this.db===gate.db&&this.worldSaveHost===gate.world&&this.status===RoomStatus.OPEN&&this.members.size===1&&
        this.pendingWorldRemovals.size===0&&this.state.players.length===1&&this.state.players[0]===wire&&
        this.members.get(actor)===m&&this.visitLedgers.get(actor)===m&&m.connected&&m.role===role&&
        this.memberGens.get(actor)===generation&&gate.world.grid===grid&&gate.world.physics===physics&&
        gate.world.frame===frame&&physics.bodies.get(actor)===body&&gate.raw.isTransactionActive?.()===false)return true;
    }catch{/* No next private SQL phase or native world advance without proof. */}
    return this.holdPrivateRegionalFrame();
  }

  /**
   * ★ WS-FND-165(B1):**把在场玩家的快照写进库**(周期轨的唯一落点)。
   *
   * ## 与 `saveWorldNow` 的分工
   * ```text
   * saveWorldNow        写「世界」:HP / 生物 mem / 背包账 / 结算台账(30 秒 + 事件触发)
   * savePlayerSnapshotsNow 写「人」:等级 / 经验 / 天赋 / 位置 / 血量(10 秒)
   * ```
   * 两者共用**同一份** repo 写口风格(事务 + 计数 + 失败不抛但可读),但**不**共用一个方法:
   * 合并会让「玩家状态的及时性」与「世界存档的频率/成本」互相绑架。
   *
   * ## 没有宿主导出能力时**跳过**,且跳过原因可读
   * 手写 host 假件没有 `exportPlayerSnapshots` ⇒ 记 `no-capability` 而不抛
   * (与 `saveWorldNow` 的 `no-host` 同一处置)。
   *
   * @returns `true` = 这一次真的写进了库(至少一行有效);`false` = 跳过或失败。
   */
  savePlayerSnapshotsNow(reason: string = 'manual'): boolean {
    if(this.isOriginalOwnSaltBeaconRoom())return false;
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if (this.isOriginalOwn711Room()||this.status === RoomStatus.CLOSED||!originalOrdinaryPlayFrameMayAdvance(this)) return false;
    const db = this.db;
    const host = this.worldSaveHost;
    const now = this.clock.nowMs();
    if (db === null || host === null || typeof host.exportPlayerSnapshots !== 'function') {
      this.lastPlayerSnapshotSkipReason = db === null
        ? 'no-db'
        : (host === null ? 'no-host' : 'no-capability');
      return false;
    }
    this.lastPlayerSnapshotAttemptMs = now;
    try {
      /* ★ WS-FND-168:把**朝向 / 手持物**并进快照行 —— 它们是 `PlayerState` 的字段
         (模拟层没有它们的落点),由持有 `state` 的房间补上;装备由宿主导出。
         「房间补 state、宿主导档案」的分工与投影表一致(见 room.ts 的 §投影)。 */
      const rows = host.exportPlayerSnapshots().map((r) => {
        const ps = this.state.players.find((p) => p.id === r.userId);
        if (ps === undefined) return r;
        return { ...r, dir: ps.dir, heldItemId: ps.heldItemId };
      });
      const r = savePlayerSnapshots(db, rows, now);
      this.lastPlayerSnapshotReport = {
        tick: this.state.meta.tick, saved: r.saved, skipped: r.skipped, dropped: r.dropped, reason,
      };
      this.lastPlayerSnapshotAt = now;
      this.playerSnapshotCount += 1;
      this.lastPlayerSnapshotError = null;
      this.lastPlayerSnapshotSkipReason = null;
      this.playerSnapshotBackoffMs = 0;
      return r.saved > 0;
    } catch (e) {
      const message = ((e as Error)?.message ?? String(e)).slice(0, 160);
      this.lastPlayerSnapshotError = `玩家快照落库失败(${reason}):${message}`;
      this.playerSnapshotErrors.push({ at: now, reason, message });
      if (this.playerSnapshotErrors.length > 8) this.playerSnapshotErrors.shift();
      /* 退避:与自动存档同一取法(第一次失败 ⇒ 一个首窗,之后翻倍、封顶),单位换成墙钟毫秒
         (为什么不按帧、数值怎么换算见 `TRACK_BACKOFF_FIRST_MS`)。 */
      this.playerSnapshotBackoffMs = nextTrackBackoffMs(this.playerSnapshotBackoffMs);
      return false;
    }
  }

  /**
   * 本帧该不该写玩家快照(周期轨;`step()` 顶部调用,与 `maybeTrimEvents` 逐字同款)。
   *
   * 闸:退避窗未过 ⇒ 不写;距上次成功不足 `PLAYER_SNAPSHOT_INTERVAL_MS` ⇒ 不写。
   * `CLOSED` 房间不再推进(席位已由装配层收走)。
   */
  maybeSavePlayerSnapshots(): boolean {
    if (!this.privateRegionalFrameKnown()) return false;
    if (this.db === null) return false;
    if (this.status === RoomStatus.CLOSED) return false;
    const now = this.clock.nowMs();
    if (this.playerSnapshotBackoffMs > 0 && now - this.lastPlayerSnapshotAttemptMs < this.playerSnapshotBackoffMs) {
      return false;
    }
    if (now - this.lastPlayerSnapshotAtMs < PLAYER_SNAPSHOT_INTERVAL_MS) return false;
    this.lastPlayerSnapshotAtMs = now;
    const saved = this.savePlayerSnapshotsNow('interval');
    if(this.privateRegionalFrameFence!==null){
      const r=this.lastPlayerSnapshotReport;
      if(!saved||r?.reason!=='interval'||r.saved!==1||r.dropped!==0||r.skipped!==0)return this.holdPrivateRegionalFrame();
      if(!this.privateRegionalFrameKnown())return false;
    }
    /* ★ WS-FND-319(G35):同一个 10 秒节拍也把在线成员的**重连快照**刷新一遍(入场位置只读它)。
       放在 `users.*` 那条轨**之后**、且互不影响:刷新失败不拖垮上一行,上一行退避也不挡它。 */
    const refreshed=this.refreshReconnectSnapshots('interval');
    if(this.privateRegionalFrameFence!==null&&(refreshed!==1||this.lastReconnectRefresh?.failed!==0))
      return this.holdPrivateRegionalFrame();
    return saved;
  }

  /** Transport constraint only; never a player authorization. */
  requiresPrivateSwordLoopback(): boolean {
    return isV1SwordNativeDb(this.db);
  }

  /** One private edition, bound before the first member exists. */
  bindNativeSwordSource(writer: SwordSourceWriter, host: NativeWorld): void {
    if (!isNativeWorld(host) || this.swordSource !== null || !isSwordSourceWriter(writer) || !isV1SwordNativeDb(this.db) ||
        this.db !== writer.db || !swordRoomOwners.has(writer.db) || this.id !== writer.roomId ||
        this.worldSaveHost !== host || host.roomId !== this.id || this.members.size !== 0) {
      throw Error('Wrong ordinary native sword source');
    }
    this.swordSource = { writer, host };
  }

  /** Private server read only. Not a socket action, authority grant, or equip slot. */
  readNativeCurrentSwordUnits(userId:string):CurrentSwordUnits|null {
    const source=this.swordSource, bag=this.itemCounts.get(userId);
    if (!source||!bag||source.host.ordinaryAssetCommitUnknownFor(source.writer.db,this.id)) return null;
    return source.writer.custody?.read(userId,bag)??null;
  }

  private observeSwordInventory<T extends { allowed: boolean }>(
    userId: string, ops: readonly InventoryOp[], originalCraft: boolean, run: () => T,
  ): T {
    const source = this.swordSource;
    if (!source || !ops.some(o => Number.isFinite(o.itemId) && Math.trunc(o.itemId) === 711)) return run();
    const { writer, host } = source;
    const seat = this.members.get(userId), generation = this.memberGens.get(userId);
    const body = host.physics.bodies.get(userId), row = this.playerState(userId), grid = host.grid;
    const bag = this.itemCounts.get(userId), before = bag?.get(711) ?? 0;
    const current = () => this.swordSource === source && this.status === RoomStatus.OPEN &&
      this.db === writer.db && this.id === writer.roomId && this.state.roomId === writer.roomId &&
      this.worldSaveHost === host && host.roomId === this.id && host.grid === grid &&
      seat !== undefined && seat.userId === userId && seat.connected && this.swordSeats.has(seat) &&
      generation !== undefined && this.members.get(userId) === seat && this.memberGens.get(userId) === generation &&
      !this.visitLedgers.has(userId) && body !== undefined && body.id === userId &&
      host.physics.bodies.get(userId) === body && row !== undefined && this.playerState(userId) === row &&
      bag !== undefined && this.itemCounts.get(userId) === bag;
    const prior = this.swordPending.get(userId);
    const exact = originalCraft && current() && ops.length === 3 &&
      ops[0]?.itemId === 101 && ops[0].delta === -4 && ops[1]?.itemId === 160 && ops[1].delta === -1 &&
      ops[2]?.itemId === 711 && ops[2].delta === 1 && typeof ops[2].source === 'string';
    // An uncertain original call must not preserve an unpublished source claim.
    this.swordPending.delete(userId);
    let verdict: T;
    try {
      verdict=run();
    } catch (error) {
      writer.custody?.forget(userId);
      throw error;
    }
    if (!verdict.allowed) {
      if (prior?.current() && (bag?.get(711) ?? 0) === before) this.swordPending.set(userId, prior);
      return verdict;
    }
    if (exact && current() && bag!==undefined && Number.isSafeInteger(before) && before>=0 && bag.get(711)===before+1) {
      const chain = prior?.current() && prior.chain.at(-1)?.countAfter === before ? prior.chain : [];
      try {
        const draft = writer.allocate(userId, this.state.meta.tick, before+1);
        writer.custody?.bindCraft(userId,bag,current);
        this.swordPending.set(userId, { current, chain: [...chain, draft] });
      } catch { /* No new source proof. Do not roll back an already allowed original craft. */ }
    }
    return verdict;
  }

  private prepareSwordCheckpoint(
    db: DbLike, host: WorldSaveHost, ledgers: ReadonlyMap<string, PlayerLedgerSnapshot>, track: 'short'|'long'='short',
  ): { hook: SwordCheckpoint; retire: () => void } | null {
    const source = this.swordSource;
    if (!source || db !== source.writer.db || host !== source.host) return null;
    if (track==='short' ? !sameNativeWorldMethod(host,'saveLedgerTrackToDb') :
        !source.writer.custody || !sameNativeWorldMethod(host,'saveToDb')) return null;
    const picked = [...this.swordPending].filter(([id,p]) => p.current() &&
      ledgers.get(id)?.counts.get(711) === p.chain.at(-1)?.countAfter);
    const custody=source.writer.custody;
    if (custody) {
      const assertCustodyRoot=(active:boolean)=>{
        try { custody.assertWriter(active); }
        catch (error) {
          // A writer/schema failure also loses unpublished history drafts.
          this.swordPending.clear();
          throw error;
        }
      };
      const plan=custody.prepare(ledgers);
      if (!plan) return {
        hook:{
          assertCustodyRoot,
          append:()=>assertCustodyRoot(true),
          confirm:()=>assertCustodyRoot(false),
        },
        retire:()=>{},
      };
      const end=[...this.swordPending].filter(([id])=>plan.actors.has(id));
      const written=new Map<string,SwordLedgerWrite>();
      let published: typeof picked=[];
      let confirmed=false;
      const pinned=()=>published.every(([id,p])=>this.swordPending.get(id)===p&&p.current());
      return {
        hook:{
          assertCustodyRoot,
          observeSavedLedger:(id,receipt,dropped)=>{
            if (plan.actors.has(id)) written.set(id,{source:receipt,dropped});
          },
          append:()=>{
            published=picked.filter(([id,p])=>this.swordPending.get(id)===p&&p.current()&&plan.accepts(id,written));
            const drafts=published.flatMap(([,p])=>p.chain);
            if (drafts.length) source.writer.append(drafts,ledgers);
            plan.append(drafts,written);
            if (!pinned()) throw Error('V1 sword custody changed inside original save');
          },
          confirm:()=>{
            if (!pinned()||!source.writer.confirms(published.flatMap(([,p])=>p.chain))) {
              throw Error('V1 sword source receipts did not read back');
            }
            plan.confirm();
            confirmed=true;
          },
        },
        retire:()=>{
          if (confirmed) for (const [id,p] of end) if (this.swordPending.get(id)===p) this.swordPending.delete(id);
        },
      };
    }
    // The pre-existing, explicitly history-only edition keeps its original short-track behavior.
    const drafts = picked.flatMap(([,p]) => p.chain);
    if (!drafts.length) return null;
    const pins = () => picked.every(([id,p]) => this.swordPending.get(id) === p && p.current());
    let confirmed = false;
    return {
      hook: {
        append: () => {
          if (!pins()) throw Error('V1 sword source seat changed before save');
          source.writer.append(drafts, ledgers);
          if (!pins()) throw Error('V1 sword source seat changed in save');
        },
        confirm: () => {
          if (!pins() || !source.writer.confirms(drafts)) throw Error('V1 sword source save could not be confirmed');
          confirmed = true;
        },
      },
      retire: () => {
        if (confirmed) for (const [id,p] of picked) if (this.swordPending.get(id) === p) this.swordPending.delete(id);
      },
    };
  }

  /**
   * ★ WS-FND-450(短周期落库轨):**立刻**把「背包账 + 差事账 + 玩家快照 + 结算台账 +
   * 运行时五段 + 地形脏块」在**同一个事务**里写进库(调度入口是 `maybeSaveLedgerTrack`)。
   *
   * ## 为什么六类写入必须同事务
   * 放置先扣背包账再改格子、拆除先改格子再加背包账(`actions/material.ts`):账与格不同轨时,
   * 进程死在两轨之间,库里的账与格就差一个动作(放置丢件 / 拆除复制)。同事务 ⇒ 要么全新要么全旧。
   *
   * ## 与 `saveWorldNow` 的互斥
   * 与 `autosaveInFlight` **共用**同一把在途闸:两条轨不会同时写库。闸被占着 ⇒ 本次直接跳过
   * (`lastLedgerTrackSkipReason = 'in-flight'`),不算失败、不退避。
   *
   * ## 失败
   * 不抛(与快照轨同款):写库抛错 ⇒ 事务已回滚、水位一个都没推(脏标记保留,下一轮重写),
   * 留 `lastLedgerTrackError` + 环形 `ledgerTrackErrors`,并按墙钟毫秒退避(第一次一个首窗,之后翻倍封顶;
   * 数值来源与「为什么不按帧」见 `TRACK_BACKOFF_FIRST_MS`)。
   *
   * @returns `true` = 这一次真的写进了库;`false` = 跳过或失败。
   */
  saveLedgerTrackNow(reason: string = 'manual'): boolean {
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    if (this.status === RoomStatus.CLOSED) return false;
    this.pendingNativeIntervalLedger = null;
    const db = this.db;
    const host = this.worldSaveHost;
    const now = this.clock.nowMs();
    if (
      db === null || host === null
      || typeof host.saveLedgerTrackToDb !== 'function'
      || typeof host.exportPlayerSnapshots !== 'function'
    ) {
      this.lastLedgerTrackSkipReason = db === null
        ? 'no-db'
        : (host === null ? 'no-host' : 'no-capability');
      return false;
    }
    if (this.autosaveInFlight) {
      this.lastLedgerTrackSkipReason = 'in-flight';
      return false;
    }
    this.autosaveInFlight = true;
    this.lastLedgerTrackAttemptMs = now;
    try {
      /* 快照行的 `dir / heldItemId` 由房间补(与 `savePlayerSnapshotsNow` 同一分工)。 */
      const snapshotRows = host.exportPlayerSnapshots().map((r) => {
        const ps = this.state.players.find((p) => p.id === r.userId);
        if (ps === undefined) return r;
        return { ...r, dir: ps.dir, heldItemId: ps.heldItemId };
      });
      const playerLedgers = this.collectPlayerLedgers(ASSET_LEDGER_EXPORT);
      const committedSword = this.prepareSwordCheckpoint(db, host, playerLedgers);
      const input = { playerLedgers, snapshotRows };
      const r = committedSword === null
        ? host.saveLedgerTrackToDb(db, this.id, now, input)
        : host.saveLedgerTrackToDb(db, this.id, now, input, committedSword.hook);
      committedSword?.retire();
      this.lastLedgerTrackReport = { tick: this.state.meta.tick, reason, ...r };
      this.lastLedgerTrackAt = now;
      this.ledgerTrackCount += 1;
      this.lastLedgerTrackError = null;
      this.lastLedgerTrackSkipReason = null;
      this.ledgerTrackBackoffMs = 0;
      return true;
    } catch (e) {
      const message = ((e as Error)?.message ?? String(e)).slice(0, 160);
      this.lastLedgerTrackError = `短周期落库轨失败(${reason}):${message}`;
      this.ledgerTrackErrors.push({ at: now, reason, message });
      if (this.ledgerTrackErrors.length > 8) this.ledgerTrackErrors.shift();
      this.ledgerTrackBackoffMs = nextTrackBackoffMs(this.ledgerTrackBackoffMs);
      return false;
    } finally {
      this.autosaveInFlight = false;
    }
  }

  /**
   * 本帧该不该写短周期落库轨(`step()` 调用,与 `maybeSavePlayerSnapshots` 逐字同款的闸)。
   *
   * 闸:无库 / `CLOSED` ⇒ 不写;退避窗未过 ⇒ 不写;距上次水位不足 `LEDGER_TRACK_INTERVAL_MS` ⇒ 不写。
   * **先推水位再写**:失败那一轮也不会在下一帧立刻重试(退避另算)。`saveWorldNow` 成功后会把
   * 本水位推到此刻(整档刚写过 ⇒ 5 秒内不再双写)。
   */
  maybeSaveLedgerTrack(): boolean {
    if (this.db === null) return false;
    if (this.status === RoomStatus.CLOSED) return false;
    const now = this.clock.nowMs();
    const frame = this.ledgerTrackFrame;
    const oldPending = this.pendingNativeIntervalLedger;
    // 独立人物轮即使没写成也不再提前试；换宿主或缺写口也只撤提前资格。
    if (oldPending !== null && (this.status !== RoomStatus.OPEN || frame?.playerSnapshotAttempted === true
      || !this.canUseIntervalLedgerHost(oldPending.host))) {
      this.pendingNativeIntervalLedger = null;
    }
    if (this.ledgerTrackBackoffMs > 0 && now - this.lastLedgerTrackAttemptMs < this.ledgerTrackBackoffMs) {
      return false;
    }
    const oldClockNotDue = now - this.lastLedgerTrackAtMs < LEDGER_TRACK_INTERVAL_MS;
    const pending = this.pendingNativeIntervalLedger;
    const canCatchUp = frame !== null && pending !== null && now - pending.yieldedAtMs >= LEDGER_TRACK_INTERVAL_MS;
    if (oldClockNotDue && !canCatchUp) return false;
    /* 本帧**周期世界存档**(`'interval'`,30 秒墙钟轨)也到点 ⇒ 新轨让路:`step()` 里新轨在世界存档之前
       被调用,不让路就会同一帧写两遍。让路时先保留时钟；世界存档失败仍走原退避，
       成功但确认没带人物行的原生整档可留下一次补跑机会。
       ⚠️ 只对 `'interval'` 让路:`'frame'` 是冷启动(`saveCount === 0`)的帧节流触发,它只在
       第一次存档之前出现一次,让路会把新轨在冷启动窗里整个挡掉(旧库首次写迁移的判据因此红过)。
       ⚠️ 休眠房里只在**没有待重试的失败**时才让路:世界存档在 `step()` 里位于 `status !== OPEN` 早退之后,
       休眠房里它永不到来;而 `autosaveDue()` 的 `'interval'` 只比墙钟(`now - lastAutosaveAtMs ≥ 30s`),
       休眠期间这个差值只增不减 ⇒ 失败过的账轨(`ledgerTrackBackoffMs > 0`)若仍让路,就永久让给一个不会来的存档
       (WS-FND-550 的 FND550-3 钉着)。反过来**健康**的休眠房(退避为 0)必须保持让路 = 静默:
       账不会变、整档也不会来,不让路就是每 `LEDGER_TRACK_INTERVAL_MS` 一次空转事务
       (实测 600 秒 120 次 vs 修前 5 次;FND550-13 / 14 钉着)。重试成功一次后退避归零,自然回到静默。 */
    if (this.autosaveDue() === 'interval' && (this.status === RoomStatus.OPEN || this.ledgerTrackBackoffMs === 0)) {
      if (frame !== null && this.status === RoomStatus.OPEN && !oldClockNotDue) {
        frame.yieldedAtMs = this.lastLedgerTrackAtMs;
      }
      return false;
    }
    if (oldClockNotDue && (pending === null || this.pendingNativeIntervalLedger !== pending
      || !this.canUseIntervalLedgerHost(pending.host))) {
      this.pendingNativeIntervalLedger = null;
      return false;
    }
    this.lastLedgerTrackAtMs = now;
    return this.saveLedgerTrackNow('interval');
  }

  private canUseIntervalLedgerHost(host: WorldSaveHost): boolean {
    return this.worldSaveHost === host && typeof host.saveLedgerTrackToDb === 'function'
      && typeof host.exportPlayerSnapshots === 'function';
  }

  /**
   * ★ WS-FND-450 新轨的**调度读数**(判据专用;形状与 `autosaveState` 同款)。
   */
  ledgerTrackState(): {
    inFlight: boolean; backoffMs: number; lastAttemptMs: number; untilBackoffOverMs: number;
  } {
    const since = this.clock.nowMs() - this.lastLedgerTrackAttemptMs;
    return {
      inFlight: this.autosaveInFlight,
      backoffMs: this.ledgerTrackBackoffMs,
      lastAttemptMs: this.lastLedgerTrackAttemptMs,
      untilBackoffOverMs: Math.max(0, this.ledgerTrackBackoffMs - since),
    };
  }

  /**
   * ★ WS-FND-319(G35):最近一次**重连快照刷新**的读数(诊断;`failed > 0` 时 `error` 非空)。
   *
   * ```text
   * reason     触发原因:interval(10 秒轨)/ leave / dispose(close 终存)
   * refreshed  这次真写进 `room_players.snapshot_blob` 的行数
   * failed     写失败(或编码超 1 MiB 被拒)的成员数;失败不抛、不拖垮同一帧里的别的轨
   * ```
   */
  lastReconnectRefresh: { reason: string; refreshed: number; failed: number; error: string | null } | null = null;

  /**
   * ★ WS-FND-319(G35):把在线成员的重连快照(`room_players.snapshot_blob`)刷新成「此刻」。
   *
   * ## 为什么需要它(修前)
   * 入场位置只读这一行(`restoreFromSnapshot`),而它只在入场 upsert、重连 resume、`disconnect()` 三处写 ——
   * 进程被杀 / 正常离场 / 销毁时它停在「上一次入场那一刻」,位置因此回出生点;10 秒轨写的 `users.pos_x/pos_y` 重连不读。
   *
   * ## 为什么**每个成员各编一次**
   * `snapshotFor(userId)` 是按人裁剪的(AOI 半径内、自己恒在),整房共用一份会把别人的视野写进某人的行。
   * blob 格式、读回路径一个字节不改 ⇒ 旧库照读;回滚到旧代码后旧代码读到的仍是同一种 blob(位置只会比旧行为新)。
   *
   * ## 范围
   * 只刷在线(`connected`)成员:断线待重连的席位已在 `disconnect()` 时定格,世界里的它不再走动。
   * `only` 给了 ⇒ 只刷这一个(`leave()` 在摘席位之前用)。没有库 ⇒ 什么都不做。
   *
   * @returns 真写进库的行数。
   */
  refreshReconnectSnapshots(reason: string, only?: string): number {
    if(this.isNineRegionRoom())return 0;
    if (this.status === RoomStatus.CLOSED||!originalOrdinaryPlayFrameMayAdvance(this)) return 0;
    const db = this.db;
    if (db === null) return 0;
    const now = this.clock.nowMs();
    let refreshed = 0;
    let failed = 0;
    let error: string | null = null;
    for (const [userId, session] of this.members) {
      if (only !== undefined && userId !== only) continue;
      if (!session.connected) continue;
      try {
        const snapshot = this.snapshotFor(userId);
        if (snapshot.byteLength === 0) continue;
        if (saveReconnectSnapshot(db, this.id, userId, snapshot, now) > 0) refreshed += 1;
      } catch (e) {
        failed += 1;
        error = `重连快照刷新失败(${reason} · ${userId}):${((e as Error)?.message ?? String(e)).slice(0, 120)}`;
      }
    }
    this.lastReconnectRefresh = { reason, refreshed, failed, error };
    return refreshed;
  }

  /**
   * ★ WS-FND-165(B1):入场时读回**成长档案**(经验 / 天赋 / 等级)。
   *
   * 修前这一段是空的:`restoreFromProfile` 只带回 level/hp/位置,而
   * `users.exp` / `talent_json` **没有任何写点** ⇒ 「重启后等级在、经验归零」。
   * 现在入场顺路问一次库(有宿主能力才问;没有 ⇒ 记 `no-capability`,不假装)。
   */
  restorePlayerProgression(userId: string): boolean {
    if(this.isNineRegionRoom()&&!this.#nineRegionJoining?.current())return false;
    if(this.isOriginalOwn711Room())return false;
    const host = this.worldSaveHost;
    const db = this.db;
    if (
      db === null || host === null
      || typeof host.restoreProgressionFromDb !== 'function'
    ) {
      this.lastProgressionRestore = {
        userId, applied: false, level: 0, exp: 0, talent: 0,
        reason: db === null ? 'no-db' : 'no-capability',
      };
      return false;
    }
    try {
      const r = host.restoreProgressionFromDb(db, userId);
      this.lastProgressionRestore = {
        userId, applied: r.applied, level: r.level, exp: r.exp, talent: r.talent, reason: r.reason,
      };
      if (r.applied) this.lastProgressionRestoreError = null;
      return r.applied;
    } catch (e) {
      this.lastProgressionRestoreError =
        `成长档案读回失败(${((e as Error)?.message ?? String(e)).slice(0, 120)})`.slice(0, 160);
      this.lastProgressionRestore = {
        userId, applied: false, level: 0, exp: 0, talent: 0, reason: 'failed',
      };
      return false;
    }
  }

  /**
   * 本帧该不该自动存档 —— 返回**原因**(`null` = 本帧不存),而不是布尔:
   * 「周期到点」与「冷启动帧节流」在排查存档频率时是两个答案,不该压成一个 `true`。
   *
   * ══════════ ★ P1(2026-11-21)双轨**倒置**修点 ══════════
   *
   * ## 修前形态(实测:16 人房 ~35 SQL/s、约 12.6 万条/h)
   * ```text
   * autosaveDue():  if (tick % 20 === 0) return 'frame';     ← **先判**
   *                 if (now - lastAutosaveAtMs >= 30_000) …   ← 正常推进下永远轮不到
   * ```
   * 帧轨先判 ⇒ 每 20 帧(1 秒)**必存一次**,而墙钟轨那 30 秒的承诺一次都不触发
   * (它只在房间被低频驱动、且帧号恰好不是 20 的倍数时才有机会)。owner 裁定要的是
   * 「像 Minecraft 一样自动保存」= **每 30 秒一次**,不是「每秒一次」—— 两个
   * 「至少 / 至多」被写成了两个**触发器**,于是一个顶掉另一个。
   *
   * ## 现在:墙钟是**触发源**,帧节流只能让它**更慢**
   * ```text
   * 在途 / 失败退避窗未过            ⇒ 不存           ← 新增
   * now - lastAutosaveAtMs ≥ 30s    ⇒ 'interval'     ← 稳态**唯一**触发器
   * 还没成功存过 且 tick % 20 === 0  ⇒ 'frame'        ← 冷启动垫底(见下)
   * 其余                            ⇒ 不存
   * ```
   * 「帧轨更慢、不更快」的两条保证:
   *   1 帧轨只在 `saveCount === 0`(还没有一次**成功**存档)时成立 —— 冷启动那一次,
   *      以及持续失败时(那时真正的限速器是退避窗);一旦存成功过,它就不再参与;
   *   2 任何一次触发都要先过「距上次墙钟 ≥ `AUTOSAVE_INTERVAL_MS`」⇒ **没有任何
   *      路径**能让两次成功存档的间隔短于 30 秒。
   *
   * ⚠️ 为什么保留冷启动那一次:第 20 帧触发是**既有口径**
   * (`AUTOSAVE_FRAME_INTERVAL`;`tests/WS-FND-150` 的 FND150-5 / FND150-9 用**冻结的
   * 虚拟时钟**钉着它:空库第一次帧节流点要落一次盘、写失败在帧节流点也要记账)。
   * 删掉它 = 「建房后一直没人推进到 30 秒」的房间一个字节都不写库 —— 那是另一条缺陷。
   * 冷启动只发生一次,不构成每秒写库。
   */
  private autosaveDue(): AutosaveReason | null {
    if (this.autosaveInFlight) return null;
    const tick = this.state.meta.tick;
    /* 退避窗没过 ⇒ 这一帧不试(它同时是「失败后每秒重试」的止血点)。 */
    if (tick - this.lastSaveAttemptTick < this.autosaveBackoffFrames) return null;
    if (this.clock.nowMs() - this.lastAutosaveAtMs >= AUTOSAVE_INTERVAL_MS) return 'interval';
    /* 冷启动垫底:还没有一次成功存档时,帧节流点试一次(只到第一次成功为止)。 */
    if (this.saveCount === 0 && tick % AUTOSAVE_FRAME_INTERVAL === 0) return 'frame';
    return null;
  }

  /**
   * ★ WS-FND-163(A1):`room_events` 有界保留的**周期轨**(具名间隔 30 秒)。
   *
   * ## 为什么必须有这条轨
   * `repo.ts#trimEvents` 是幂等的,但修前它的触发点只有「写入流水」与
   * 「VACUUM / 外部维护」—— 于是**只读房**(没人写审计流水)永远不会 trim,
   * 「库不会涨」这条承诺退化成「恰好有人在写流水」。
   *
   * ## 调用点为什么在 `step()` 的**顶部**(早于 `status !== OPEN` 早退)
   * 只读房的典型形态就是 `SLEEPING`:玩家全走了、房间不再推进帧号。
   * 把本方法放在那行早退**之后**,它就永远跑不到 —— 与修前是同一个缺陷。
   * 与 `retryPendingWorldRemovals()` 同一位置、同一理由(见 `step()` 顶部)。
   *
   * ## 闸与水位
   * 距上次 trim 不足 `EVENT_TRIM_INTERVAL_MS` ⇒ **立刻返回 0、一行都不碰**
   * (判据是水位而不是「调用次数」;幂等由 `trimEvents` 自己保证 ——
   * 未超上限时它同样返回 0)。
   *
   * ## 失败不抛但绝不静默
   * 一次 DELETE 失败不该掀掉整帧(与 `saveWorldNow` 同一取舍),
   * 但「流水不再回收」必须可读 ⇒ `lastEventTrimError` + `lastEventTrim` 如实留证。
   *
   * @returns 本次真的删掉的行数(未到点 / 未超上限 / 失败 ⇒ 0)
   */
  maybeTrimEvents(): number {
    if (this.db === null) return 0;
    /* ★ WS-FND-322(G35):房间已 CLOSED ⇒ 停机序列随后就会关库,`step()` 却在 `status !== OPEN` 早退**之前**调本方法。
       修前传输层超时后若广播定时器还在跑,每 30 秒会去 trim 一个已关的库并留一条噪声错因。
       与 `maybeSavePlayerSnapshots` 的 CLOSED 守卫同款:关闭之后不再碰库。 */
    if (this.status === RoomStatus.CLOSED) return 0;
    const now = this.clock.nowMs();
    if (now - this.lastEventTrimAtMs < EVENT_TRIM_INTERVAL_MS) return 0;
    this.lastEventTrimAtMs = now;
    try {
      const removed = trimEvents(this.db);
      this.lastEventTrim = { at: now, removed };
      this.eventTrimCount += 1;
      this.lastEventTrimError = null;
      return removed;
    } catch (e) {
      const message = ((e as Error)?.message ?? String(e)).slice(0, 160);
      this.lastEventTrimError = `事件流水保留失败(${message})`;
      /* 失败**不**推进成功计数,但留一条读数(removed: 0 与实际一致)。 */
      this.lastEventTrim = { at: now, removed: 0 };
      return 0;
    }
  }

  /* ── 4.4 每帧推进 ── */

  /**
   * 32Hz 推进。返回本帧的编码报文(差量)。
   * `prev` 由调用方持有(通常是「上一帧已发给该客户端的快照」)。
   */
  step(prevSnapshot: RoomState | null = null,
    valleyCrabReaders?:readonly Readonly<{actorId:string;seatUse:symbol}>[]): Uint8Array {
    const ownOrchard=this.isOriginalOwnOrchardRoom(),own711=this.isOriginalOwn711Room(),ownSaltBeacon=this.isOriginalOwnSaltBeaconRoom(),ownCloudEmptyKit=this.isOriginalOwnCloudEmptyKitRoom(),ownNightRackShift=this.isOriginalOwnNightRackShiftRoom();
    const ownWindShift=this.isOriginalWindShiftOrderRoom();
    const twoWaterlines=this.isDawnTwoWaterlinesRoom();
    const creekKilnArchive=this.isDawnCreekKilnArchiveRoom();
    const creekOrchardSugar=this.isDawnCreekOrchardSugarRoom();
    const archiveCaseRelay=this.isOriginalArchiveCaseRelayRoom();
    const nineSelected=this.isNineRegionRoom();
    if(nineSelected&&!this.#nineRegionStepping)return new Uint8Array(0);
    const selectedCut=nineSelected||this.isSugarOwnLocalRoom()||archiveCaseRelay||twoWaterlines||creekKilnArchive||creekOrchardSugar||ownOrchard||own711||ownSaltBeacon||ownCloudEmptyKit||ownNightRackShift||ownWindShift;
    if(creekOrchardSugar&&!this.#dawnCreekOrchardSugarStepping||creekKilnArchive&&!this.#dawnCreekKilnArchiveStepping||archiveCaseRelay&&!this.#archiveCaseRelayStepping||twoWaterlines&&!this.#dawnTwoWaterlinesStepping||ownOrchard&&!this.originalOrchardStepping||own711&&!isActualOriginalOwn711FrameInvocation(this)||
        ownSaltBeacon&&!this.originalSaltBeaconStepping||ownCloudEmptyKit&&!this.originalCloudEmptyKitStepping||ownNightRackShift&&!this.originalNightRackShiftStepping||
        ownWindShift&&!this.#windShiftOrderStepping||this.isSugarOwnLocalRoom()&&!this.#sugarOwnLocalStepping||!this.privateRegionalFrameKnown())return new Uint8Array(0);
    /* ★ WS-FND-131(P2/SLEEPING):回收**不受 status 限制**。
       修前这条早退写在 `reapExpiredDisconnects()` **之前** ⇒ 全员断线 → 房间
       SLEEPING ⇒ 到期席位与世界刚体一直挂着(step 根本走不到回收那一行);
       而新玩家加入时先 `wake()`、再按 `members.size` 判满 ⇒ **对零在线房间
       误报「房间已满」**。⇒ 现在休眠房里也把两件清理做掉:
         · `retryPendingWorldRemovals()` 推进上一次抛错的世界侧移除(见 purgeSeat);
         · `reapExpiredDisconnects()` 回收宽限期已过的席位。
       `CLOSED` 例外:房间已销毁,回收没有意义(席位由装配层 onDispose 收)。
       这两步**都不推进 `meta.tick`** ⇒ F07「休眠房不推进帧号」照旧成立。 */
    if(!selectedCut)this.retryPendingWorldRemovals();
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    /* ★ WS-FND-163(A1):`room_events` 有界保留的周期轨 —— 位置与上面那行
       **逐字同款**:在 `status !== OPEN` 早退**之前**。只读房的形态正是
       `SLEEPING`(玩家全走了、帧号不再推进),放在早退之后就永远跑不到,
       那与修前「只读房永不 trim」是同一个缺陷。
       ⚠️ 与存档轨**无关**:没有世界源 / 存档正在退避时本轨照跑
       (理由见 `EVENT_TRIM_INTERVAL_MS` 的注释)。 */
    // The separately opted-in moving Windpass shares older rooms' audit
    // rows. A new local walk is not an extra global retention writer.
    if(!selectedCut&&(this.privateRegionalFrameFence===null||!this.id.startsWith('r2:windpass-active:')))this.maybeTrimEvents();
    if(this.privateRegionalFrameFence!==null&&this.lastEventTrimError!==null)this.holdPrivateRegionalFrame();
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    /* ★ WS-FND-165(B1):玩家快照的**周期轨** —— 与上面那行逐字同款
       (在 `status !== OPEN` 早退**之前**,因为休眠房里也要把人物状态落住;
        本轨自带 `PLAYER_SNAPSHOT_INTERVAL_MS` 水位 + 失败退避)。
       ⚠️ 与自动存档轨**无关**:存档在退避 / 没有世界源时本轨照跑。 */
    const playerSnapshotClock = this.lastPlayerSnapshotAtMs;
    if(!selectedCut)this.maybeSavePlayerSnapshots();
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    /* ★ WS-FND-450:短周期落库轨(背包账 + 差事账 + 玩家快照 + 结算台账 + 运行时五段 + 地形脏块,
       **同一事务**,每 `LEDGER_TRACK_INTERVAL_MS` 一次)。与上面那行同款:在 `status !== OPEN`
       早退**之前**(休眠房里账也要落住);与 `saveWorldNow` 共用在途闸,不会同时写库;
       失败不抛、按墙钟毫秒退避(休眠房里 `meta.tick` 冻结,窗不能按帧计),脏标记保留、下一轮重写。 */
    const ledgerTrackFrame = this.db instanceof SqliteDb && this.status === RoomStatus.OPEN
      ? { playerSnapshotAttempted: this.lastPlayerSnapshotAtMs !== playerSnapshotClock, yieldedAtMs: null }
      : null;
    const previousLedgerTrackFrame = this.ledgerTrackFrame;
    this.ledgerTrackFrame = ledgerTrackFrame;
    try {
      const saved=!selectedCut&&this.maybeSaveLedgerTrack();
      if(this.privateRegionalFrameFence!==null&&saved){
        const r=this.lastLedgerTrackReport;
        if(!r||r.ledgerSaved!==1||r.ledgerSkipped!==0||r.snapshotsSaved!==1||
          r.snapshotsSkipped!==0||r.snapshotsDropped!==0||r.systemsRow!==1||r.runtimeRow!==1)
          this.holdPrivateRegionalFrame();
      }
    } finally {
      this.ledgerTrackFrame = previousLedgerTrackFrame;
    }
    if(this.privateRegionalFrameFence!==null&&this.lastLedgerTrackError!==null)this.holdPrivateRegionalFrame();
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    if (!selectedCut&&this.status !== RoomStatus.CLOSED) this.reapExpiredDisconnects();
    if (this.status !== RoomStatus.OPEN||!this.privateRegionalFrameKnown()) return new Uint8Array(0);
    this.state.meta.tick += 1;
    /* ★ WS-FND-123:世界总线订阅必须在**第一次 advance 之前**接上 ——
       播报是在 `advance()` 内部 `bus.drain()` 时投递的,晚一帧接就丢掉第一帧的
       开局播报(`MODE_START`)。幂等。 */
    this.attachWorldBus();
    /* ★ 第六轮:派对 HUD 的三个字段与 `meta.tick` **同一个写点**(每帧一次)——
       放在这里而不是 `worldSaveHost.advance()` 里,是因为它读的两份事实
       (房间赛局记录 / 世界队伍)在**任何**宿主下都存在,而 `advance` 是可选成员。 */
    this.syncPartyHud();
    /* ★ WS-FND-172(接线):把**实测墙钟差**喂给反作弊速度窗口的**分母**。
       喂的是最近一个速度窗口内各帧差值的**平均**(WS-FND-915),不是最后一帧的:广播定时器迟到后会补帧
       (`ws_server.ts`),补跑帧紧跟上一帧,差值只有 0 到几毫秒,而分母是「帧数 × 这一个值」,
       单帧照传会把正常走路读成上百格/秒。

       ## 为什么必须接线
       `anticheat.ts` 把窗口分母参数化(`setFrameIntervalMs` / `tick(t, frameMs)`)
      正是为「服务端真帧率 ≠ 标称帧步长」那一半;不接线则分母恒为标称帧步长
      (`anticheat.ts` 的 `DEFAULT_FRAME_DT_SECONDS`,由 `TICK_HZ` 推导:
      20Hz ⇒ 50ms,32Hz ⇒ 31.25ms)
       ⇒ 实测 15.93Hz(62.77ms/帧)下合法 4.5 格/秒被读成
       `4.5 × 20 / 15.93 = 5.65 > 上限 5.625`(FND172-3 登记的那次误判)。
       而**本行**是房间侧唯一读得到实测节拍的地方(`this.clock.nowMs()`)。

       ## ⚠️ 为什么必须有上限(`AC_FRAME_GAP_MAX_MS`)
       本行在 `status !== OPEN` 早退**之后** ⇒ 休眠期间一帧都不调 ⇒
       **唤醒后首个差值 = 整段休眠时长**(以秒计)。若照传:分母被放大几个数量级、
       窗口读数趋近 0 ⇒ 反作弊失明 —— **比不接线更糟**(稀释)。
       ⇒ 首帧(无差值)与「差值 > `AC_FRAME_GAP_MAX_MS` / ≤ 0(时钟回拨)」
       一律**丢弃**:不给分母,并计一次 `acFrameGapDiscarded`(丢弃可观测,不静默)。
       丢弃时走 `tick(t)`(不传 `frameMs`)⇒ 分母保持上一次的**实测**值
      (从未注入过时即缺省标称帧步长,同上)。

       ⚠️ 与 `sim.frame` **无关**:喂进去的是**墙钟差**,不是帧号
       (见下面那段「三个时钟互不联动」)。 */
    const acNowMs = this.clock.nowMs();
    if (this.lastAcFrameMs === null) {
      /* 首帧:没有前一帧的读数 ⇒ 无差值可算(分母保持当前值)。 */
      this.ac.tick(this.state.meta.tick);
    } else {
      const acFrameMs = acNowMs - this.lastAcFrameMs;
      let meanMs = 0;
      if (acFrameMs >= 0 && acFrameMs <= AC_FRAME_GAP_MAX_MS) {
        this.acFrameGaps.push(acFrameMs);
        if (this.acFrameGaps.length > SPEED_WINDOW_TICKS) this.acFrameGaps.shift();
        meanMs = this.acFrameGaps.reduce((sum, ms) => sum + ms, 0) / this.acFrameGaps.length;
      }
      if (meanMs > 0) {
        /* 下限取广播循环配置的帧长:补帧只是偿还已经过去的墙钟,平均差值低于帧长,
           是因为欠下的那一长段已滑出窗口或被丢掉,只剩补跑帧的短差值(WS-FND-915)。 */
        this.ac.tick(this.state.meta.tick, Math.max(meanMs, this.broadcastFrameMs));
      } else {
        this.acFrameGapDiscarded += 1;
        this.ac.tick(this.state.meta.tick);
      }
    }
    this.lastAcFrameMs = acNowMs;

    /* ── 推进世界(task-59:驱动缺失)──
       接线前**服务器路径**对 `tick`/`run` 的调用是 **0 处**
       (`setSimulationInterval` → 本方法 → 只 tick 计数/落盘/投影等级 → 返回)
       ⇒ 物理 / AI / 流体 / 电路 / 刷怪 / `syncPlayers()` 一帧都没跑过。
       最要命的是 `syncPlayers()`:它是 `mobPlayers` 的唯一刷新点,
       不跑 ⇒ **生物 AI 看不见玩家移动**。

       ## 为什么是 `advance(1)` 且**只能**写 1
       `WorldSim` 内部自管双频(`FAST_PER_SLOW = secondsToTicks(SLOW_DT)` = 16),一次 `tick()` 就是一帧
       (相位由 `frame % FAST_PER_SLOW` 决定);`SIM_FAST_DT = 0.03125 = 1/32` 与外部
       32Hz **天然对齐**。⇒ 外部一帧 = 内部一快帧,**恰好 1:1**。

       ⚠️ **绝不可**写成 `advance(FAST_PER_SLOW)` 或在本方法里再调一次 ——
       那会每慢帧推进两次 AI,世界快 2 倍,而**不报错、测试也可能照过**
       (`world_sim.ts` 自己记着这个先例)。翻倍检测断言见 WS-07 的 N 系列。

       ## 为什么放在 `ac.tick` 之后、落盘之前
       - 在 `ac.tick` 之后:反作弊的服务端时钟先单调前进,世界再推进 ——
         两者**互不换算**(见下),顺序只影响「本帧读到哪个值」;
       - 在落盘之前:20 帧节流写库时,存下的是**推进后**的世界,
         与 `world_tick` 同版(否则存的是上一帧的世界)。
       - 在 `syncLevelProjections` 之前:等级投影读的是推进后的权威。

       ## ⚠️ 三个时钟**互不联动**,不要试图让它们相等
       ```
       room.state.meta.tick  本方法 +1(房间 32Hz)
       WorldSim.frame        advance 推进(世界帧)
       ac.s.lastTick         服务端时钟水位(反作弊自己的)
       ```
       实测三者各自增长。**强行让 `sim.frame` 去喂 `ac.tick` 会把
       「客户端申报 tick」与「服务端帧号」混成一个字段** —— 那正是 task-55
       修掉的病根。`MAX_MOVE_CATCHUP_TICKS` 只要求**服务端时钟单调**,
       本方法已用 `meta.tick` 保证,不需要与 `sim.frame` 对齐。 */
    const host = this.worldSaveHost;
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    if (host !== null && typeof host.advance === 'function') {
      const native=valleyCrabReaders?.length&&
        this.state.meta.tick<=0xffffffff-ORIGINAL_VALLEY_CRAB_PINCH.endAfterFrames?nativeV1PickupRooms.get(this):undefined;
      const nativeWorld=native?.host;
      if(native&&nativeWorld&&nativeWorld===host&&this.db===native.db&&this.id==='play'&&
        sameNativeWorldMethod(nativeWorld,'advanceOriginalValleyCrabFrame')){
        const readers=new Map<string,{body:NonNullable<ReturnType<NativeWorld['physics']['bodies']['get']>>;seatUse:symbol}>();
        for(const input of valleyCrabReaders??[]){
          const member=this.members.get(input.actorId),body=nativeWorld.physics.bodies.get(input.actorId);
          if(member?.connected&&ordinaryValleyCrabRole(member.role)&&member.userId===input.actorId&&body?.id===input.actorId&&
            this.memberGens.has(input.actorId)&&this.playerState(input.actorId)!==undefined&&!this.visitLedgers.has(input.actorId))
            readers.set(input.actorId,{body,seatUse:input.seatUse});
        }
        nativeWorld.advanceOriginalValleyCrabFrame(readers);
      }else host.advance(1);
    }
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    /* ★ WS-FND-174:把**世界钟读数**推给睡眠登记(`actions/sleep.ts`)。
       为什么必须由房间推:打盹窗口的两端必须与世界侧的回血/露水
       (`tickAfk` 收到的 `nowSec`)同一个时基,而房间是**唯一**驱动世界的人 ——
       世界钟只有它读得到。时机 = 推完世界的下一行(读数即本帧世界钟),
       于是「窗口到期」与「回血停止」落在**同一个慢帧**。 */
    noteSleepWorldSeconds(this.id, worldSecondsOf(host));

    /* ★ WS-FND-123:两套开局**打通**的落点(见 `syncPartyRecord`)。
       必须在 `advance(1)` **之后**:世界的 `partyPhase()/partyModeKey()` 是本帧
       推进后的事实(哨台入口在 `tickPartyStep` 里跑),早一帧读会差一整局。 */
    this.syncPartyRecord();
    /* 结算/开局会在上面这一行里改变记账 ⇒ HUD 三个字段用**同一帧**的新值重算一次。
       `syncPartyHud` 只写有变化的字段 ⇒ 重复调用无副作用。 */
    this.syncPartyHud();

    if(!selectedCut)this.checkIdleSleep();
    if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
    /* ══════════ ★ 自动存档(owner 裁定 2026-11-20:不提供手动 SAVE/LOAD)══════════
     * 两条轨的关系见 `autosaveDue()`(**墙钟是触发源,帧节流只能更慢**):
     *   · 墙钟(每 `AUTOSAVE_INTERVAL_MS` = 30 秒)—— 稳态**唯一**触发器;
     *   · 帧节流(每 `AUTOSAVE_FRAME_INTERVAL` 帧)—— 只在「还没成功存过」时垫一次;
     *   · 失败后按帧**指数退避**(`saveWorldNow`),不再每帧重试。
     * 落盘动作本身**只有一个实现**(`saveWorldNow()`):这里只决定「何时」。
     */
    if (this.db&&!selectedCut) {
      /* 世界帧号低频落盘(每 20 帧 = 0.625 秒),避免 32Hz 写库。 */
      if (this.state.meta.tick % AUTOSAVE_FRAME_INTERVAL === 0) {
        this.db.update('rooms', { id: this.id }, {
          world_tick: this.state.meta.tick,
          last_active_at: this.lastActivityMs,
        });
      }
      if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
      const due = this.autosaveDue();
      try {
        if (due === 'interval') this.ledgerTrackFrame = ledgerTrackFrame;
        if (due !== null) {
          const saved=this.saveWorldNow(due);
          if(this.privateRegionalFrameFence!==null&&!saved)this.holdPrivateRegionalFrame();
        }
      } finally {
        this.ledgerTrackFrame = previousLedgerTrackFrame;
      }
      if(!this.privateRegionalFrameKnown())return new Uint8Array(0);
      /* ⚠️ 为什么 `world_tick` 写在**存档之前**:`saveToDb` 里 `saveRoomMobMem`
         也会写 `last_active_at`,先写帧号再写内容,两者落在同一秒;
         顺序固定,读回时 `world_tick` 与 `mob_mem_json` 必然同版。

         `worldSaveHost` 为 null 时 `saveWorldNow` **什么都不做**(只记
         `lastSaveSkipReason`)—— 不撒谎说存过了。 */
    }

    /* ⚠️ 必须在 `if (this.db)` **之外** —— 等级投影与有没有数据库无关。
       (放进去的话,纯内存模式 `db === null` 就永远不同步等级,
       而那正是测试最常用的形态。) */
    this.projectAllPlayers();
    /* ★ 2026-11-14:生物投影。与等级投影**同一时机、同一理由**
       (「权威一变,投影随即一致」),而且必须与下面的 `encodeDelta` 同帧 ——
       否则客户端比世界晚一帧才看到生物(表现为「走过去才发现它在动」)。 */
    this.projectWildlife();
    /* ★ WS-FND-123:boss 投影。与生物投影**同帧同理由**(权威一变,投影随即一致),
       且必须与下面的 `encodeDelta` 同帧 —— 否则客户端晚一帧才看到 boss 换阶段/换预警。 */
    this.projectBosses();
    /* ★ 审计 P0-2 要求:过期凭证必须真的被回收。
       修前 `expireItemSources()` **全仓零调用**(见 `anticheat.ts` §5.0 的「修前」段),
       而 `grantItemSource` 只增不减 ⇒ 未消费的令牌一直留到房间销毁。
       安全性不依赖本调用(令牌自带 tick + 一次性判据),这里治的是**内存卫生**:
       放在**每 tick 末**,tick 之间到达的动作照常铸/验,凭证**不跨 tick 累积**。
       `expireItemSources` 是**幂等**的(只 `clear()` 一张 Map),重复调用无副作用。 */
    this.expireItemSources();
    return prevSnapshot ? encodeDelta(prevSnapshot, this.state).bytes : new Uint8Array(0);
  }

  /**
   * 把世界的**存活生物清单**单向投影进 `state.wildlife`(权威 → 投影)。
   *
   * ## 它补的是一条**断了两头的**链路
   * ```
   * 世界侧  canSpawn(...) ⇒ spawned += 1          ← 只计数,不造怪(已于 world_sim 修)
   * 网络侧  upsertWildlife()                      ← 全仓 0 个调用点(本方法补上)
   * ```
   * ⇒ 两头都缺时表现完全一样:**客户端 `wildlife: []`**,
   *   而服务端一切"正常"(没有异常、没有日志、测试照过)。
   * 这正是本仓反复记的那类缺陷:能力存在、通路缺失。
   *
   * ## 清账为什么必须做
   * `upsertWildlife` 只**增/改**,没有对应的删除调用。不清的话,
   * 被打死的生物会**永远留在客户端快照里**:一只打不动、也不反击的幽灵目标
   * (`attackMobAuthorized` 对它回 `null`)。
   * ⇒ 以「权威清单」为准做一次差集删除,而不是等客户端自己超时。
   *
   * ## 为什么不信 `this.state` 当权威
   * 本方法只做单向写:读世界的 `listWildlife()`,不改它。
   * 反向(把 `state.wildlife` 灌回世界)会让两处互为依据 ——
   * 与 `projectAllPlayers` 的注释里记的是**同一个**病根形态。
   */
  private projectWildlife(): void {
    const host = this.worldSaveHost;
    /* `typeof` 守卫与上面 `host.advance` 同一写法:接口是必选的,
       但**老的世界源**(测试里的手搓替身)可能不实现 ⇒ 退回"不投影",
       而不是抛。 */
    if (host === null || typeof host.listWildlife !== 'function') return;
    const seen = new Set<string>();
    for (const w of host.listWildlife()) {
      seen.add(w.id);
      upsertWildlife(this.state, {
        id: w.id, mobId: w.mobId, x: w.x, y: w.y, z: w.z,
        fsm: w.fsm, hp: w.hp, maxHp: w.maxHp,
        /* ★ 宠物归属的**权威**是 `actions/breed_tame.ts`(`tameOwnerOf`),不在这里写第二份;
           `null ⇒ ''` 就是 wire 的「野生」口径(`schema.ts` 里 `tameOwnerId` 默认为空串)。
           此前这一格直接抄 `w.tameOwnerId`,而世界侧那格恒为 `''` ⇒ 世界/AI 永远不知道谁被驯服。 */
        tameOwnerId: tameOwnerOf(this.state.roomId, w.id) ?? '',
      });
    }
    for (let i = this.state.wildlife.length - 1; i >= 0; i -= 1) {
      const id = this.state.wildlife[i]!.id;
      if (!seen.has(id)) removeWildlife(this.state, id);
    }
  }

  /**
   * ★ WS-FND-123(P1-1):把世界**在场 Boss** 单向投影进 `state.bosses`(10 字段)。
   *
   * ## 它补的是一条两头都断的链(与 `projectWildlife` 同一形态)
   * ```
   *   世界侧  BossRaidRuntime.snapshots()        ← 12 个内部字段(hp/phase/hpRatio…)
   *   网络侧  schema.ts#upsertBoss               ← 全仓**唯一**容器写口,零调用
   *   ⇒ 客户端 RoomState.bosses 恒 []  ⇒ bossHudFrom() 恒 null ⇒ 血条/地面预警走 demo 兜底
   * ```
   * 修前没有任何一处报错:boss 在世界里正常被打、正常进阶段,只是**从未出进程**。
   *
   * ## 为什么优先 `bossHudSnapshots()`
   * `bossSnapshots()` 不含 `id` 与五个预警字段(`telegraphShape/X/Y/R/EndTick`),
   * 而 `BOSS_FIELD_TABLE` 要求 10 格全给。线格式由世界侧算(= 唯一能拿到
   * `BossState` 的地方),本方法只搬运,**不重算几何**。
   *
   * ## 老世界源(只有 `bossSnapshots()`)怎么办:如实降级
   * 投影阶段与血量,预警五格写 `TelegraphShape.NONE / 0` —— 客户端据此**不画**预警圈,
   * 而不是拿一个默认圆兜底(那会让「几何丢了」看起来像正常画面)。
   */
  private projectBosses(): void {
    const host = this.worldSaveHost;
    if (host === null) return;
    let list: readonly BossState[] | null = null;
    if (typeof host.bossHudSnapshots === 'function') {
      list = host.bossHudSnapshots(this.state.meta.tick) as readonly BossState[];
    } else if (typeof host.bossSnapshots === 'function') {
      list = host.bossSnapshots().map((b) => ({
        id: `boss:${b.bossId}`,
        bossId: b.bossId,
        phase: b.phaseIndex,
        hp: b.hp,
        maxHp: b.maxHp,
        telegraphShape: TelegraphShape.NONE,
        telegraphX: 0,
        telegraphY: 0,
        telegraphR: 0,
        telegraphEndTick: 0,
      }));
    }
    /* 一个读口都没有 ⇒ **不投影**(也不清空既有投影:那是「世界不认识 boss」,
       不是「boss 全死了」)。 */
    if (list === null) return;
    const seen = new Set<string>();
    for (const b of list) {
      seen.add(b.id);
      upsertBoss(this.state, { ...b });
      this.bossProjectionCount += 1;
    }
    /* 清账:不在场的一律移除,理由与 `projectWildlife` 逐字相同 ——
       否则被打死的 Boss 会永远留在客户端快照里(一条打不动的血条)。 */
    for (let i = this.state.bosses.length - 1; i >= 0; i -= 1) {
      const id = this.state.bosses[i]!.id;
      if (!seen.has(id)) removeBoss(this.state, id);
    }
  }

  /**
   * ★ WS-FND-123(P1-4):接上世界总线的**第一段消费**(幂等)。
   *
   * 修前:`sim/world_sim.ts` 只 `bus.emit('party_broadcast', …)`,而 `server/src`
   * 里 `.bus.on(` 是 **0 处** ⇒ 比分播报 / 终场文案 / 前三名堆在总线里没人取,
   * 两端的类型都是对的、测试也是绿的(`WS-FND-120` 只断言「总线收到了」)。
   *
   * ## 为什么订阅必须早于第一次 `advance()`
   * 总线在 `advance()` 内部 `drain()` 时投递 ⇒ 晚一帧接就丢掉第一帧的开局播报。
   * 故 `step()` 在 `meta.tick += 1` 之后、`host.advance(1)` 之前调本方法。
   *
   * ## 没有 `bus` 的老世界源
   * 不订阅、也**不假装订阅**(`partyBroadcastTotal` 保持 0)。
   */
  private attachWorldBus(): void {
    if (this.worldBusAttached) return;
    const host = this.worldSaveHost;
    const bus = host === null ? undefined : host.bus;
    if (bus === undefined) return;
    this.worldBusAttached = true;
    const off = bus.on('party_broadcast', (e) => {
      const payload = e.payload ?? {};
      const text = typeof payload.text === 'string' ? payload.text : '';
      const kind = typeof payload.kind === 'string' ? payload.kind : e.kind;
      this.partyBroadcastOutbox.push({ kind, text, atTick: this.state.meta.tick });
      /* 上界:回执/下发只需要最近几条;无界数组会随着对局无限增长。 */
      if (this.partyBroadcastOutbox.length > 64) this.partyBroadcastOutbox.shift();
      this.partyBroadcastTotal += 1;
    });
    this.worldBusOff = typeof off === 'function' ? (off as () => void) : null;
  }

  /** 已收到、尚未下发的播报(只读视图;供传输层/诊断读)。 */
  partyBroadcasts(): readonly { kind: string; text: string; atTick: number }[] {
    return this.partyBroadcastOutbox;
  }

  /** 取走积压播报(下发出口;`drainViolations` 同一形态)。 */
  drainPartyBroadcasts(): { kind: string; text: string; atTick: number }[] {
    const out = this.partyBroadcastOutbox;
    this.partyBroadcastOutbox = [];
    return out;
  }

  /**
   * ★ WS-FND-123(P1-2):**两套开局打通** —— 记账(`PartyRecord`)与赛局(contest)。
   *
   * ## 修前是两条各开一半的路
   * ```
   *   436 哨台(世界):createPartyContest ⇒ contest 在跑,但 PARTIES 里没有记录
   *   START_PARTY(网络):写 PartyRecord      ⇒ 账本有了,但世界没有赛局
   *   ⇒ partyStateOf() 恒 null(哨台开的局)/ addScore 永不调用 / meta.scoreA/B 恒 0
   *      / endParty 零生产调用
   * ```
   *
   * ## 现在这一帧做什么(三种情形,都不猜)
   * ```
   *   世界有局 + 账本 RUNNING            ⇒ 什么都不做(已经在同一条路上)
   *   世界有局 + 账本没有/已结算          ⇒ 补建账本(走真正的 START_PARTY 动作)
   *   世界回 IDLE + 账本仍 RUNNING       ⇒ endParty 收束(名次定格,addScore 停止计分)
   * ```
   *
   * ## ★ WS-FND-176:第三支(D-23 的「自动回 IDLE」)**修前永不触发**
   *
   * ```text
   * 派对**自然超时**结算之后,世界的 `partyPhase()` 停在 'SETTLED' 再也不动
   *   (修前只有 436 哨台按 -1 的 `WorldSim.clearPartyRun()` 会清掉赛局容器)
   *   ⇒ 本方法第三支(判据 = `'IDLE'`)永不触发
   *   ⇒ 账本永远 RUNNING ⇒ `addScore` 继续累计(名次早已定格,分却还在涨)
   * ```
   *
   * ⇒ 修点在**世界侧**、且只有一处:`party/modes.ts` 的 `tickPartyMode` ——
   * 结算定格之后的下一慢帧把相位送回 `IDLE`(§6 有完整口径)。本方法**一个字都没改**:
   * 它等的那个 `'IDLE'` 现在真的会来,于是「世界回 IDLE + 账本仍 RUNNING ⇒ endParty」
   * 这条既有路径对自然超时也成立。
   *
   * ⚠️ **不**把这一支放宽成「`'SETTLED'` 也算收束」:`SETTLED` 是**结算那一帧**的可见形态,
   * 而那一帧的账**必须还开着**(结算前一刻的分仍算得进去)。提前关账会把终场分吞掉,
   * 而那种吞法不报错、只让名次少一档 —— 判据分列在 `tests/WS-FND-176`
   * (FND176-2/3/4:结算帧账本仍 RUNNING、跨过慢帧边界才收束)。
   *
   * ## 为什么必须走 `dispatchAction(START_PARTY)` 而不是自己写 Map
   * 账本的单例 `PARTIES` 只有 `actions/start_party.ts` 能写(`addScore`/`endParty`
   * 也都在那里)。房间这边再写一份就是第二份真值,那正是要消灭的形态。
   * ⇒ 房间只负责「找到**有权限**的演员 + 把世界的模式键投进去」。
   *
   * ## 演员怎么选(无权限时**如实跳过**,不静默冒充)
   * 候选序:裁判(哨台上站的人) → 房主。`START_PARTY` 要 `party` 权限位
   * (OWNER/ADMIN 有,MEMBER/GUEST 没有)—— 所以裁判是 MEMBER 而房主不在线时,
   * 本帧**建不出**账本,计入 `partyRecordSkips`(可断言,而不是看起来一切正常)。
   */
  private syncPartyRecord(): void {
    const host = this.worldSaveHost;
    if (host === null || typeof host.partyPhase !== 'function') return;
    const phase = host.partyPhase();
    const snap = partyStateOf(this.id);
    if (phase === 'IDLE' || phase === '') {
      this.partyRecordLatch = null;
      if (snap !== null && snap.state === PartyPhase.RUNNING) {
        const done = endParty(this.id, this.clock.nowMs());
        if (done !== null) this.partyRecordEndCount += 1;
      }
      return;
    }
    if (snap !== null && snap.state === PartyPhase.RUNNING) return;
    const key = typeof host.partyModeKey === 'function' ? host.partyModeKey() : null;
    if (key === null) { this.partyRecordSkips += 1; return; }
    if (this.partyRecordLatch === key) return;
    const idx = Object.values(PartyMode).indexOf(key as PartyMode);
    if (idx <= 0) { this.partyRecordSkips += 1; return; }
    /* 演员:裁判优先,其次房主;两者都无 `party` 权限 ⇒ 本帧不建账。 */
    const referee = typeof host.partyReferee === 'function' ? host.partyReferee() : '';
    const candidates: string[] = [];
    if (referee !== '') candidates.push(referee);
    if (this.ownerId !== referee) candidates.push(this.ownerId);
    const actor = candidates.find((id) => this.authorize(id, RoomAction.START_PARTY).allowed);
    if (actor === undefined) { this.partyRecordSkips += 1; return; }
    /* 哨台的模式命令**就是**房间已选模式(同一格 `meta.partyMode`)——
       走 `setPartyModeBy`(唯一写口,自带授权闸),不在这里直写字段。 */
    this.setPartyModeBy(actor, key as PartyMode);
    /* ★ WS-FND-135(P2) 的**副作用修正**:这条派活是**房间自己**发起的,回执被
       `startWorldPartyRun` 丢掉(没有客户端能看见它)⇒ 它**不许**消耗「回执指纹」。

       修前看不出问题:`bus.drain()` 那时在慢帧块**之前**,开局播报要等下一快帧才投递,
       而本函数在**同一个慢帧**里就派了这条活 ⇒ 指纹那一刻还是空的。
       投递点移到帧末之后,播报在同一帧就到了,于是这条内部派活会把开局播报的指纹
       吃掉 —— 客户端**再也拿不到**它(`partyBroadcast` 只在「有新数据」时挂上回执)。
       ⇒ 派活前后把三个指纹原样复原(`dispatchAction` 的其余行为一个字节不改;
       判据见 `tests/WS-FND-135` FND135-6 与 `tests/WS-FND-123` FND123-12)。 */
    const seenFingerprints = {
      broadcast: this.receiptSeenBroadcast,
      settlement: this.receiptSeenSettlement,
      rush: this.receiptSeenRush,
    };
    const res = this.dispatchAction(actor, RoomAction.START_PARTY, { partyMode: key as PartyMode });
    this.receiptSeenBroadcast = seenFingerprints.broadcast;
    this.receiptSeenSettlement = seenFingerprints.settlement;
    this.receiptSeenRush = seenFingerprints.rush;
    if (res.ok) {
      this.partyRecordLatch = key;
      this.partyRecordAdoptCount += 1;
    } else {
      this.partyRecordSkips += 1;
    }
  }

  /**
   * ★ WS-FND-123(P1-2 的另一半):`START_PARTY` 成功 ⇒ **真的开出赛局**。
   *
   * 修前这里零调用 ⇒ 账本建出来了,世界却一场都没跑:`partyPhase()` 恒 `IDLE`、
   * 比分永远为 0、`partySettlement()` 恒 `null`。
   *
   * ⚠️ 幂等守卫:`partyPhase() !== 'IDLE'` 时**不重开** —— `startPartyRun` 每次都会
   * `createPartyContest` 一个新容器,重开等于把正在跑的那一局连同比分丢掉(不报错)。
   */
  private startWorldPartyRun(actorId: string): void {
    const host = this.worldSaveHost;
    if (host === null || typeof host.startPartyRun !== 'function') return;
    if (typeof host.partyPhase === 'function' && host.partyPhase() !== 'IDLE') return;
    const snap = partyStateOf(this.id);
    if (snap === null || snap.state !== PartyPhase.RUNNING) return;
    if (host.startPartyRun(String(snap.mode), actorId)) this.partyRecordStartCount += 1;
  }

  /**
   * ★ WS-FND-123(P1-4 / P1-5):**回执出口** —— 把比分播报、终场文案、前三名、
   * 急单 `RUSH_GRADE` 搭在**成功回执**的 `effect` 上。
   *
   * ## 为什么走回执(而不是新开一条下行通道)
   * 客户端只认两条下行:`delta` 二进制包(字段由 `wire.ts` 冻结,房间改不了)
   * 与 `actionResult` 回执(`client/src/net/action_entry.ts` 的
   * `inlinePayload(r.effect)` 会把每个键渲染成一行)。⇒ 在 `effect` 里加键是
   * **不改协议、不动客户端**就能送达的那条路。值域按 `EffectRecord` 只放字符串/数字。
   *
   * ## 为什么带指纹(`receiptSeen*`)
   * 同一条播报/同一份结算在**每次**动作回执里重复出现会被读成「刚刚又发生了一次」。
   * ⇒ 只在世界侧出现**新**数据时挂上去;没有新数据时**一个键都不加**(回执形状不变,
   * 既有 `WS-07`/`WS-FND-*` 的 effect 断言不受影响)。
   */
  private withPartyReceipt(outcome: ActionOutcome): ActionOutcome {
    const host = this.worldSaveHost;
    if (host === null) return outcome;
    const extra: Record<string, string | number> = {};
    if (this.partyBroadcastTotal !== this.receiptSeenBroadcast && this.partyBroadcastOutbox.length > 0) {
      const last = this.partyBroadcastOutbox[this.partyBroadcastOutbox.length - 1]!;
      extra.partyBroadcast = last.text;
      extra.partyBroadcastTotal = this.partyBroadcastTotal;
      this.receiptSeenBroadcast = this.partyBroadcastTotal;
    }
    const view = typeof host.partySettlementView === 'function' ? host.partySettlementView() : null;
    if (view !== null) {
      const fp = `${view.modeName}:${view.broadcastText}`;
      if (fp !== this.receiptSeenSettlement) {
        this.receiptSeenSettlement = fp;
        extra.partyEnd = view.broadcastText;
        extra.partyModeName = view.modeName;
        /* 前三名只对**个人赛**存在(`personal` 有排序);团队赛为空 ⇒ 不加这个键。 */
        if (view.top.length > 0) extra.partyTop3 = view.top.join(' | ');
      }
    }
    const rush = typeof host.rushSettlement === 'function' ? host.rushSettlement() : null;
    if (rush !== null) {
      const fp = `${rush.grade}:${rush.score}`;
      if (fp !== this.receiptSeenRush) {
        this.receiptSeenRush = fp;
        extra.rushGrade = rush.grade;
        extra.rushScore = rush.score;
      }
    }
    if (Object.keys(extra).length === 0) return outcome;
    return { ...outcome, effect: { ...(outcome.effect ?? {}), ...extra } };
  }
  /**
   * 把 SSOT 的 **8 个交集字段**单向投影到 `state.players[]`(契约 §2.3;裁决 2 + 3)。
   *
   * ## 本方法此前叫 `syncLevelProjections`,只投 `level`
   *
   * 改名不是重命名:`level` 此前是**唯一**被投影的字段(W2 的修法),
   * 而契约 §2.3 把交集面扩到 8 个。保留旧名会让人以为「这里只管等级」,
   * 从而在别处再加一条投影路径 —— 那正是「两份实现」的起点。
   * ⇒ 单一出口:`step()` 只调本方法,本方法只调 `projectPlayer`。
   *
   * ## 两份等级的关系(这是 US2 必须显式处理的那一条)
   *
   * | 存在哪 | 是谁 | 谁会写 |
   * | :--- | :--- | :--- |
   * | `WorldSim.progresses[].level` | **权威**(升级经 `progression.ts` 真发生在这里) | 击杀结算 |
   * | `state.players[].level` | **投影**(网络编码 + `carryCapacityOf` 读它) | **本方法** |
   *
   * 接线前实测:`room.ts` 里 `level` 赋值 **0 处** ⇒ 该字段恒为 schema
   * 默认值 `1`,于是 30 级玩家的容量仍算 8(预期 37),而网络下发的等级
   * 也是 1。**两套等级各活各的**(见 `docs/AUTHORITY-MAP.md` W2)。
   *
   * ## 为什么是「投影」而不是「双向同步」
   *
   * 只允许**权威 → 投影**单向流动。反向写(把 `state.players[].level`
   * 灌回 `progresses`)会让两处互为依据、谁最后写谁算数 —— 那正是
   * `CR-14 U1` 的病根形态(`beforeTotal` 由本帧 ops 反推 ⇒ 判据自指)。
   *
   * ## 为什么放在 `step()` 而不是 `applyAttack` 里
   *
   * 升级不只是攻击造成的(救援、任务、打盹经验都会发经验),
   * 挂在攻击上会漏掉其余路径。放在每帧推进里,「权威一变,投影随即一致」,
   * 且与 `saveToDb` 的 20 帧节流**同一个 tick 编号**,落盘与下发不会错位。
   *
   * ## ★ 8 字段的权威来源与投影规则(契约 §2.3 表)
   *
   * | # | 字段 | 权威 | 本方法做什么 |
   * | :--- | :--- | :--- | :--- |
   * | 1 | `level` | `progresses` | 夹 `[1, MAX_LEVEL]` 后直传 |
   * | 2 | `hp` | `vitals` | 直传(**不夹** —— 钳制在 vitals 内) |
   * | 3 | `maxHp` | `vitals`(已是派生值) | 先 `syncMaxHp` 再直传 |
   * | 4/5/6 | `x`/`y`/`z` | `physics.bodies` | 直传 |
   * | 7 | `weaponId` | 装备权威 | 直传(`undefined` = 不投) |
   * | 8 | `inventory` | `users.inventory_json`(明细) | ⚠️ **只投总量**,走变更时路径 |
   *
   * ⚠️ 第 8 项**不在这里逐帧投** —— 它是标量,32Hz × N 人无意义(带宽裁定),
   *    由 `projectInventoryTotalFor` 在 `applyInventory` 变更时调一次。
   *
   * ## ⚠️ 顺序:先 `syncMaxHp` 再 `projectPlayer`(不可换)
   *
   * 契约 §4 第 4 步:先按等级同步派生上限,再投影。
   * 换过来的话,升级那一帧投影到的是**旧上限** —— 一帧的错,
   * 且在等级跳变边界上会表现为「血量上限落后一帧」。
   *
   * ## 上界(`level` 夹一次)
   *
   * 理由不是「模拟层可能溢出」(`combatantStats`
   * 内部已钳到 `MAX_LEVEL`),而是**本字段的消费者不钳**:
   * `CarrySystem` 的容量闸读 `state.players[].level`(经 `carryCapacityOf` ⇒
   * `progression.carryCapacityOfLevel`,与 `statsAtLevel` 同一出处),它**不会**再
   * 自己钳一次 ⇒ 投影越界(level=31)就会让「容量 = 8+30」这类越界值直接生效。
   * 该上界此前是**惰性**的(level 恒 1),接线后即时生效 ——
   * 由 `WS-07 E18` 两侧扫描钉住(level=30 ⇒ 37;level=31 ⇒ 仍 37)。
   */
  private projectAllPlayers(): void {
    const host = this.worldSaveHost;
    if (host === null) return;
    const view = this.simReadView();
    if (view === null) return;
    /* 逐玩家投影 8 个交集字段(契约 §2.3)。
       ⚠️ 这里**不改 state 以外的任何东西** —— 投影是只读视图的写入,
          不是领域变更。领域变更只在 `WorldSim.tick` 里发生(契约 §4)。
       ⚠️ 顺序:先 syncMaxHp 再 projectPlayer —— 与契约 §4 第 4 步一致。
          maxHp 是派生值,必须先落到 vitals,投影才能读到**本帧**的正确上限
          (反过来的话,升级那一帧投影到的是旧上限 —— 一帧的错)。 */
    for (const p of this.state.players) {
      const lv = view.levelOf(p.id);
      if (Number.isFinite(lv)) {
        const clamped = Math.max(1, Math.min(MAX_LEVEL, Math.trunc(lv)));
        /* 裁决 1:maxHp 由 progression 派生,经 vitals.syncMaxHp 落到权威。
           ⚠️ 这里**不算** maxHp 公式 —— 那会是第二份实现(公式在 progression)。
              本方法只做「等级 → 问一次派生值 → 交给 vitals」的搬运。
           ⚠️ 为什么逐帧调而不是只在等级变化时调:
              syncMaxHp 自己返回 bool 且内部判 changed ⇒ 重复调**无副作用**
              实测:`maxHp` 相同且 `hp <= maxHp` 时 changed=false、不写。
              用「这里先判等级变了没」来省调用,会引入**第二处变化检测**,
              而那正是两份实现互相顶着的地方。 */
        const derived = this.derivedMaxHp(p.id, clamped);
        if (derived !== null) this.syncMaxHpOf(p.id, derived);
      }
      projectPlayer(view, p.id, p);
    }
  }

  /**
   * 构造投影读口(契约 §3.1)。
   *
   * ## 为什么在**这里**构造,而不是让 projectPlayer 自己摸 worldSaveHost
   *
   * `projectPlayer` 只接受 `SimReadView` ⇒ 它**结构上**拿不到 `room.state`。
   * 把所有 `host` 的存在性判断收在这一处,投影函数就变成**纯函数**
   * —— 那正是它能被假实现单测的前提。
   *
   * ## ⚠️ 老世界源(只实现了部分读口)怎么办:逐口降级
   *
   * 缺哪个读口,该读口返回「没有权威」:vitalsOf/poseOf 给 null、
   * weaponOf 给 undefined ⇒ 对应字段不投影(保留旧值)。
   * ⇒ 而不是整段跳过:那样「接了 3 个读口」与「一个都没接」表现相同,
   *   断言分不出进度。逐口降级让**接了哪些**成为可观测的。
   *
   * ⚠️ 第 8 项不在这里 —— 走「变更时投影」的单独路径(且**只有明细一条通路**)
   * (契约 §2.3 带宽裁定),读口存在性由 `projectInventoryTotalFor` 自己判。
   */
  private simReadView(): SimReadView | null {
    const host = this.worldSaveHost;
    if (host === null) return null;
    return {
      levelOf: (id) => (typeof host.levelOf === 'function' ? host.levelOf(id) : 1),
      vitalsOf: (id) => (typeof host.vitalsOf === 'function' ? host.vitalsOf(id) : null),
      poseOf: (id) => (typeof host.poseOf === 'function' ? host.poseOf(id) : null),
      weaponOf: (id) => (typeof host.weaponOf === 'function' ? host.weaponOf(id) : undefined),
      bodyStateOf: (id) => (typeof host.bodyStateOf === 'function' ? host.bodyStateOf(id) : undefined),

    };
  }

  /**
   * 派生上限注入点。默认走 `progression.statsAtLevel` —— 但它住在
   * `server/src/combat/`,而 `net → combat` 是**禁止**的依赖方向
   * (契约 §8;`WS-07 K6` 钉住本文件的代码态不得出现模拟层符号)。
   *
   * ⇒ 故派生值必须**由世界源提供**:它同时知道 progression 与 vitals,
   *   是唯一能合法连接两侧的地方(契约 §8「派生值由**调用方**传入,
   *   不让 vitals 自己按 level 查表」)。
   * ⇒ 世界源没提供时返回 null ⇒ 不改 maxHp(保留 vitals 的既有值),
   *   而**不是**拿一个猜的公式兜底 —— 那会是第二份实现。
   */
  private derivedMaxHp(playerId: string, level: number): number | null {
    const host = this.worldSaveHost;
    if (host === null || typeof host.maxHpForLevel !== 'function') return null;
    const v = host.maxHpForLevel(playerId, level);
    return v !== null && Number.isFinite(v) ? v : null;
  }

  /** 把派生上限交给 vitals(经世界源;`net` 不认识 `VitalsSystem`)。 */
  private syncMaxHpOf(playerId: string, derivedMaxHp: number): void {
    const host = this.worldSaveHost;
    if (host === null || typeof host.syncMaxHp !== 'function') return;
    host.syncMaxHp(playerId, derivedMaxHp);
  }

  /**
   * 第 8 项「总量 ← 明细」重算时**明细从哪来** —— 全类唯一的取法(见 `InventoryDetailSource`)。
   *
   * ## ★★ 第五轮 P1 的修点就在这里
   *
   * 修前:`projectInventoryTotalFor` **只**读 `host.inventoryDetailOf`,而唯一生产宿主
   * (`world_sim.ts:4247`)如实返回 `null` ⇒ **恒**返回 false ⇒「总量按明细重算」这条
   * 契约**在生产上从未执行过**。两处账于是各自维护:
   * ```
   * inventoryTotals  增量式(applyItemTotalDelta:total += Σdelta)
   * itemCounts       明细式(applyItemCountDelta:按件加减)
   * ```
   * 两者今天结果相同,但增量式**漏一帧就永久偏差** —— 正是契约 §2.3(W5 裁定)
   * 要挡的形态;而「按明细重算」这道保险从未上过电。
   *
   * ## 修法:让明细来源**同源**,而不是让宿主编一个明细
   *
   * ```
   * 宿主实现 inventoryDetailOf ⇒ 以世界侧为准(将来背包搬进模拟层时自动生效)
   * 宿主没有(null / 未声明)  ⇒ 退回**本房间按件账** `itemCounts`
   *                            它的唯一写入口 applyItemCountDelta 与总量账
   *                            (applyItemTotalDelta)**吃的是同一批 ops、同一前提**
   *                            ⇒ 两处账同源,重算有真输入
   * 两者都没有                 ⇒ 'none':不重算(fail-closed,见下)
   * ```
   * ⚠️ 为什么**不**改 `world_sim.ts` 去实现 `inventoryDetailOf`:模拟层**确实**
   * 不持有背包明细(那是 `users.inventory_json` / 房间账的事)。让它编一份出来
   * 就是第二份事实源。⇒ 正确的落点是「房间自己的明细账」。
   *
   * ⚠️ 为什么返回**房间账的形状**(`{itemId, quantity}[]`)而不是直接返回 Map:
   * `projectInventoryTotal` 只认 `quantity` 字段(它对 `Record` / `Map` 一概不认),
   * 这里就地翻译成它认的**唯一**形状,免得下游再写一层解析。
   */
  private inventoryDetailSource(userId: string): {
    readonly source: InventoryDetailSource;
    readonly detail: readonly { quantity?: unknown }[];
  } {
    const host = this.worldSaveHost;
    if (host !== null && typeof host.inventoryDetailOf === 'function') {
      const fromHost = host.inventoryDetailOf(userId);
      if (fromHost !== null) return { source: 'host', detail: fromHost };
    }
    const m = this.itemCounts.get(userId);
    if (m === undefined) return { source: 'none', detail: [] };
    const rows: { itemId: number; quantity: number }[] = [];
    for (const [itemId, quantity] of m) rows.push({ itemId, quantity });
    return { source: 'room', detail: rows };
  }

  /**
   * 上一次总量投影的**来源与结果**(诊断;判据用它区分「重算真的跑了」与「静默没跑」)。
   *
   * `null` = 从未跑过。核心一维是 `source`:`'host'` / `'room'` = 重算**有输入**;
   * `'none'` = 两个明细源都没有。第五轮 P1 的形态是「**恒** false 且没有任何地方
   * 看得出它没跑」,本字段就是那个「看得出」。
   */
  lastInventoryProjection: {
    readonly userId: string;
    readonly source: InventoryDetailSource;
    readonly total: number;
    readonly changed: boolean;
  } | null = null;

  /**
   * 第 8 项 `inventory`:总量投影(契约 §2.3 的 W5 裁定)。
   *
   * ## ★★ 方向 = 明细 → 总量,且**重算**而非累加
   *
   * 累加式(`total += delta`)漏一帧就**永久偏差**;
   * 重算式(`total = f(明细)`)任何一帧只依赖当时的明细。
   * ⇒ 故这里**读明细**(经 `inventoryDetailSource`),不读 `inventoryTotals`。
   *   `inventoryTotals` 是纯内存模式下的**退路缓存**,不是本投影的输入。
   *
   * ## 为什么是「变更时」而不是逐帧(契约 §2.3 带宽裁定)
   *
   * 总量是标量,逐帧投 20 次 × N 人无意义。⇒ 调用方只在
   * `applyInventory` 通过后调一次。
   * ⚠️ 但**重算**这一点与频率无关:低频 + 累加式照样会漂(而且更晚发现)。
   *
   * ## `source === 'none'` 时**不重算**(fail-closed,修前是静默 false)
   *
   * 明细源一个都没有 ⇒ 既**不**把总量写成 `0`(那是拿编造的值覆盖增量账),
   * 也**不**假装成功;如实把这一次记进 `lastInventoryProjection`(source `'none'`)。
   * 与修前的差别不是「多一个分支」,而是:**「没有明细」这件事从此可观测**
   * ——修前它与「明细算出来没变化」是同一个返回值 `false`,从外面分不开。
   *
   * @returns 是否发生变更(供调用方决定要不要下发)
   */
  projectInventoryTotalFor(userId: string, isCurrent?: () => boolean): boolean {
    const { source, detail } = this.inventoryDetailSource(userId);
    if (source === 'none') {
      if (isCurrent !== undefined && !isCurrent()) return false;
      this.lastInventoryProjection = {
        userId, source, total: this.inventoryTotals.get(userId) ?? 0, changed: false,
      };
      return false;
    }
    const total = projectInventoryTotal(detail);
    if (isCurrent !== undefined && !isCurrent()) return false;
    const prev = this.inventoryTotals.get(userId) ?? 0;
    const changed = prev !== total;
    if (changed) this.inventoryTotals.set(userId, total);
    this.lastInventoryProjection = { userId, source, total, changed };
    return changed;
  }

  /**
   * 成员在线态/打盹态的三分。
   *
   * 打盹有**两个阶段**,由 `AFK_TIMEOUT_MS`(30 分钟)分开:
   *
   * | 阶段 | 占席位 | 计活跃 | 吃经验 | 个人掉落归属 |
   * | :--- | :---: | :---: | :---: | :---: |
   * | `ACTIVE` 清醒 | ✓ | ✓ | 100% | ✓ |
   * | `AFK` 打盹 < 30 分钟 | ✓ | ✗ | `AFK_EXP_RATIO`=30% | ✗ |
   * | `AFK_EXPIRED` 打盹 ≥ 30 分钟 | ✓ | ✗ | 0% | ✗ |
   *
   * `OFFLINE` 是断线(App 已关),与打盹正交:打盹者仍 `connected`。
   * 注意 `AFK_EXPIRED` **仍然占席位、仍然 online** —— 超时不 disconnect。
   */
  memberPresence(m: MemberSession): MemberPresence {
    if (!m.connected) return MemberPresence.OFFLINE;
    if (m.afkSinceMs === null) return MemberPresence.ACTIVE;
    return this.isAfkExpired(m) ? MemberPresence.AFK_EXPIRED : MemberPresence.AFK;
  }

  /** 打盹是否已超过 `AFK_TIMEOUT_MS`。 */
  isAfkExpired(m: MemberSession): boolean {
    if (m.afkSinceMs === null) return false;
    return this.clock.nowMs() - m.afkSinceMs >= AFK_TIMEOUT_MS;
  }

  /**
   * 房间是否「无人」。
   *
   * **打盹 ≠ 离线**:切后台打盹的玩家(无论是否超过 `AFK_TIMEOUT_MS`)
   * 仍然 `connected`、仍然占席位、仍有实体,所以**不能让房间休眠**。
   * 真正触发休眠的只有「没有任何在线连接」。
   */
  hasAnyOnlineConnection(): boolean {
    for (const m of this.members.values()) if (m.connected) return true;
    return false;
  }

  /**
   * 在线且清醒(非打盹)的玩家数。
   *
   * 打盹者(含超时者)**不计入** —— 这是「房间还有没有人在真的玩」的口径,
   * 与「席位是否被占」是两个不同的问题。
   */
  activePlayerCount(): number {
    return [...this.members.values()]
      .filter((m) => this.memberPresence(m) === MemberPresence.ACTIVE).length;
  }

  /** 打盹玩家数(含未超时与已超时;两者都仍占席位)。 */
  afkPlayerCount(): number {
    let n = 0;
    for (const m of this.members.values()) {
      const s = this.memberPresence(m);
      if (s === MemberPresence.AFK || s === MemberPresence.AFK_EXPIRED) n += 1;
    }
    return n;
  }

  /**
   * 打盹已超时(≥30 分钟)且**仍在线**的玩家数。
   * 这些人退出经验分配与个人掉落归属,但仍占席位。
   *
   * 注意用在场态而非裸时间戳判定:一个已断线的成员可能还留着旧的 `afkSinceMs`,
   * 但他的态是 `OFFLINE`(断线优先于打盹),不该被算进打盹超时。
   */
  afkExpiredCount(): number {
    let n = 0;
    for (const m of this.members.values()) {
      if (this.memberPresence(m) === MemberPresence.AFK_EXPIRED) n += 1;
    }
    return n;
  }

  /** 席位占用数(在线即占,与是否打盹、是否超时无关)。 */
  seatCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.connected) n += 1;
    return n;
  }

  /** 某成员的在场态(供 WS-10 经验分配、WS-05 掉落归属查询)。 */
  presenceOf(userId: string): MemberPresence | undefined {
    const m = this.members.get(userId);
    return m ? this.memberPresence(m) : undefined;
  }

  /**
   * 该成员是否应参与**经验分配**。
   * 清醒者全额;打盹未超时者按 `AFK_EXP_RATIO` 折算(由 WS-10 侧乘系数);
   * 打盹超时者**完全退出**;断线者退出。
   */
  isExpEligible(m: MemberSession): boolean {
    const s = this.memberPresence(m);
    return s === MemberPresence.ACTIVE || s === MemberPresence.AFK;
  }

  /** 该成员是否应参与 **Boss 个人掉落归属**(超时打盹者不参与)。 */
  isLootEligible(m: MemberSession): boolean {
    const s = this.memberPresence(m);
    return s === MemberPresence.ACTIVE || s === MemberPresence.AFK;
  }

  /**
   * 标记/取消打盹。打盹只影响「是否计入活跃」,不影响连接与席位。
   *
   * ## task-74:本方法现在是**单向推送**的起点
   *
   * 接线前实测:本方法的**生产调用点 0 处**(`tests/WS-07.test.ts` 有 11 处)。
   * ⇒ 打盹这个状态在模拟层**永不生效** ⇒ `afk` 恒 false ⇒
   *   `aoi` / `behaviors` / `progression` 的三条闸门全是死代码。
   *
   * 现在:房间是打盹的**唯一权威**,每次变更**推**给模拟层。
   * 方向是单向的(房间 → 模拟层)—— 模拟层不反过来问房间,
   * 因为 `room.ts` 有意不认识模拟层类型(见本文件 L270-285 的设计自述)。
   *
   * ## ⚠️ 返回值语义**不变**
   *
   * 仍返回「该用户是否是一个可被标记的在线成员」。
   * 模拟层推送**成功与否不影响它** —— 世界侧没有这个玩家(尚未 `addPlayer`)
   * 时,打盹标记在房间侧**依然成立**(他还是房间成员),只是暂时没有投影。
   * 把这层耦合进返回值会让「房间记下了」与「世界知道了」混成一个布尔。
   */
  setAfk(userId: string, afk: boolean): boolean {
    if(this.isOriginalOwnCloudEmptyKitRoom()||this.isOriginalArchiveCaseRelayRoom())return false;
    if(this.isDawnTwoWaterlinesRoom())return false;
    if(this.isNineRegionRoom()||this.isDawnCreekOrchardSugarRoom()||this.isDawnCreekKilnArchiveRoom())return false;
    if(this.isSugarOwnLocalRoom())return false;
    if(this.isOriginalOwnNightRackShiftRoom())return false;
    if(this.isOriginalWindShiftOrderRoom())return false;
    const m = this.members.get(userId);
    if (!m || !m.connected) return false;
    m.afkSinceMs = afk ? this.clock.nowMs() : null;
    this.pushAfkToHost(userId, afk);
    return true;
  }

  /**
   * 把打盹态推给模拟层(单向)。
   *
   * 抽成私有方法而不是写在 `setAfk` 里,是为了让**其它入口**
   * (`join` / `leave` / `disconnect` / 宽限期超期清理)也能复用同一段 ——
   * 那些入口会让玩家出现/消失,而「消失的玩家仍留在模拟层的打盹集合里」
   * 是一类静默残留(本仓 `afkPlayers` 已按 `playerIds` 过滤来防它,
   * 但离场时**主动清一次**更稳)。
   *
   * 与 `removePlayer` 的调用点同一纪律:写成 `typeof host.x === 'function'`
   * 而不是 `if (host.x)` —— 老的世界源没实现它时整段跳过,不报错也不假装。
   */
  private pushAfkToHost(userId: string, afk: boolean): void {
    const host = this.worldSaveHost;
    if (host !== null && typeof host.setPlayerAfk === 'function') {
      host.setPlayerAfk(userId, afk);
    }
  }

  /**
   * 无人 60 秒 → 自动休眠。
   *
   * 判定条件:**没有任何在线连接**(打盹的不算无人,超时的也不算)
   * **且** 距上次活动 ≥ IDLE_SLEEP_MS。
   * 有连接时直接把活动时间戳刷新,保证「有人挂着」的房间永不进入休眠。
   *
   * 注意:打盹者超时(≥30 分钟)也**不**触发休眠 —— 他还在线、还占席位、
   * 可能随时回来。房间真正无人只发生在全部 `disconnect` 之后。
   */
  checkIdleSleep(): boolean {
    if (this.status !== RoomStatus.OPEN) return false;
    if (this.hasAnyOnlineConnection()) {
      /* 有人在线(含打盹与超时打盹):保持活跃计时,永不休眠。 */
      this.touch(this.clock.nowMs());
      return false;
    }
    if (this.clock.nowMs() - this.lastActivityMs < IDLE_SLEEP_MS) return false;
    return this.sleep();
  }

  touch(nowMs: number): void {
    this.lastActivityMs = nowMs;
  }

  /* ── 4.5 快照 ── */

  /**
   * 某玩家在**本轮会话**的稳定快照。
   * 编码是确定性的(`encodeFull` 遍历顺序固定、定点量化),因此只要世界状态未变,
   * 同一 tick 下重复调用逐字节一致 —— 重连一致性的基础。
   *
   * ★ WS-FND-162(P1):**按 userId 裁剪** —— 只有在**成员表**里的人拿得到快照,
   *   别人拿到的是一份**空包**(= 什么都不发)。判据与理由见方法体里的长注释。
   */
  snapshotFor(userId: string): Uint8Array {
    /* ★ WS-FND-131:此处原本写 `s.seq = this.state.meta.tick` —— 那条 `MemberSession.seq`
       全仓**0 读取**,而且它把**房间帧号**混写进**成员会话**字段(两个时钟混写)。
       字段已删;快照本身按整房编码,逐字节一致性不受影响(见 docblock)。 */
    /* ══════════ ★ WS-FND-162(P1):**按 userId 裁剪**(修前这个参数被忽略)══════════
       ## 修前(实测缺陷)
       签名写的是 `snapshotFor(_userId)` —— 下划线已经声明了「没人用它」,实现是
       无条件的 `encodeFull(整房)` ⇒ **被踢者 / 已离场者**与在场者拿到的东西**逐字节相同**。
       「按人裁剪」这件事在代码里从未存在过(两个装配层都只**读** `res.snapshot`)。

       ## 现在:不在成员表里 ⇒ 返回**空包**
       `Uint8Array(0)` 是本仓既有的「什么都不发」哨兵:`ws_server.ts` 的 `sendBinary`
       遇 0 字节**直接 return** ⇒ 那条连接一个字节都收不到。
       ⚠️ **不许**改成「发一份零实体的合法帧」:客户端会把它读成**一次世界换代**
         (空实体集 = 全删),那比不发更坏。

       ## 判据为什么是「在成员表里」,而**不是** `connected`
       `disconnect()` 是在把席位标成 `connected=false` **之后**才调本方法落盘;
       若判据写成 `connected`,断线那一瞬间这份快照就成了空包 ⇒ **重连快照永远存不进去**,
       而库里只是少一行、没有任何东西会红(本仓反复点名的静默形态)。
       `kick()` / `leave()` 走的是 `purgeSeat()` → `clearSeatTraces()`,它把席位
       **从表里删掉** ⇒ 「被踢 / 离场」与「断线待重连」在**同一张表**上可分。

      ## ★ WS-FND-163(A3):**AOI 级裁剪**(修前是席位级 —— 成员拿到**整房**)
      席位级只回答「他还在不在房里」,答不了「他看得见谁」。修前成员那份仍是
      `encodeFull(整房)` ⇒ 地图另一端的人的血量 / 朝向 / 移动**每帧都进**他的包。

      ## 权威可见性判据**只有一个**:`visibleStateFor(userId)`
      ```text
      席位级:谁在成员表里   ← 本方法下面那一行(`members.has`),唯一实现
      AOI 级:谁在视距内     ← `visibleStateFor`,唯一实现
      ```
      两条判据各只有一处,装配层(Colyseus / 裸 WS)都**不另算距离**:
      它们手上的快照就是这一份。⇒「谁看得见谁」在系统里不存在第二份口径,
      也就不存在「两个投递层各裁一遍、结果不一致」的形态(与 WS-FND-161 / -162
      对席位判据的处置同款)。

      ## 裁剪口径(用**既有** AOI 常量,不新造一个数)
      ```text
      半径 = AOI_WAKE_DISTANCE(32 格,server/src/mobs/aoi.ts)
      距离 = 二维欧氏(x / y;协议与生物唤醒都是 2D ⇒ z 不参与)
      含边界(与 aoi.ts 的 <= 同口径)
      自己恒在(自己那个实体行是排除不掉的:客户端会把自己删掉)
      players / wildlife 按各自的权威坐标判;boss **不裁**(见下一条边界)
      ```
      ## 边界(如实标注,不是遗漏)
      * **boss 不参与裁剪**:线上格式里 `BossState` **没有位置字段**
        (`shared/types/wire.ts` 只有 `telegraphX/Y` —— 那是**地面预警锚点**,
        不是怪的位置)。拿预警锚点当怪的位置是**猜**,会造出第二份事实源 ⇒ 不猜:
        boss 的字段仍然进包;这条边界写在这里,免得下一个人以为裁过了。
      * **没有滞后**(与 aoi.ts 一致):边界上来回横跳会让实体反复进出包,
        那算带宽问题,不算判据问题;要治它得先有一条明确的滞后常量。 */
    if (!this.members.has(userId)) return new Uint8Array(0);
    return encodeFull(this.visibleStateFor(userId), this.state.meta.tick).bytes;
  }

  /**
   * **入场首帧**:整房全量(不按 AOI 裁)。
   *
   * 逐帧广播 `step(prev)` 是**整房**差量、所有连接共用一份;首帧若按 AOI 裁,
   * 视距外的实体在客户端没有基线,之后只收到「动过的字段」⇒ 物种 id 与血量恒为空
   * (屏幕上是一堆 0/0 的无名方块)。首帧必须与差量是同一个范围。
   * `snapshotFor` 的 AOI 口径保留给落盘/重连一致性用;要把 AOI 真做到线上,
   * 得先让差量也按连接裁,那时两处一起改。
   * 席位判据与 `snapshotFor` 相同:不在成员表里 ⇒ 空包。
   */
  joinSnapshotFor(userId: string): Uint8Array {
    if (!this.members.has(userId)) return new Uint8Array(0);
    return encodeFull(this.state, this.state.meta.tick).bytes;
  }

  /* ── 4.6 ★ WS-FND-182:地形下行 ── */

  private originalOrdinaryTerrainRoomMount(): OrdinaryTerrainRoomMount | null {
    const m = ordinaryTerrainRooms.get(this);
    if (!m || this.worldSaveHost !== m.host || this.db !== m.db || this.id !== 'play' ||
        this.state.roomId !== this.id || this.status !== RoomStatus.OPEN || this.swordSource !== null ||
        originalOrdinaryPlayWriterRoom(this) !== null || !isNativeWorld(m.host) ||
        !hasExactNativeWorldPrototype(m.host) || m.host.roomId !== this.id || m.host.sizeCells !== 512)
      return null;
    return m;
  }

  /** Original play terrain projection for the active Room seat. The raw
   * transport separately proves the current physical connection of that seat. */
  ordinaryTerrainGenerationFor(forUserId: string): NativeOrdinaryTerrainGeneration | null {
    const mounted = ordinaryTerrainRooms.get(this), seat = this.members.get(forUserId);
    const generation = this.memberGens.get(forUserId), state = this.state;
    if (!mounted || !seat?.connected || seat.userId !== forUserId || generation === undefined) return null;
    const { host, db } = mounted;
    const roomCurrent = () => this.originalOrdinaryTerrainRoomMount() === mounted && this.state === state &&
      this.members.get(forUserId) === seat && seat.connected && seat.userId === forUserId &&
      this.memberGens.get(forUserId) === generation &&
      sameNativeWorldMethod(host, 'captureOriginalOrdinaryTerrainGeneration');
    try {
      if (roomCurrent()) {
        const view = nativeWorldOriginalMethod('captureOriginalOrdinaryTerrainGeneration').call(host, db);
        if (view?.kind === 'ready' && roomCurrent() && view.rootCurrent()) {
          // Preserve the original terrainDeltaFor transmission priority.
          // Ordering is only for bytes; the native membership and proof stay
          // order-independent, with no client position or movement authority.
          const at = sameNativeWorldMethod(host, 'playerPosition') ? this.hostPositionOf(forUserId) : null;
          const chunks = [...view.chunks];
          if (at !== null && Number.isFinite(at.x) && Number.isFinite(at.y)) {
            const fx = Math.floor(at.x / 16);
            const fy = Math.floor(at.y / 16);
            chunks.sort((a, b) => Math.hypot(a.cx - fx, a.cy - fy) - Math.hypot(b.cx - fx, b.cy - fy)
              || a.cy - b.cy || a.cx - b.cx);
          } else chunks.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
          if (roomCurrent() && view.current()) {
            mounted.lastGeneration = view.generation;
            return { ...view, chunks, rootCurrent: () => roomCurrent() && view.rootCurrent(),
              current: () => roomCurrent() && view.current() };
          }
        }
        if (view?.kind === 'unavailable' && roomCurrent() && view.rootCurrent()) {
          const rootCurrent = () => roomCurrent() && view.rootCurrent();
          const { pinLegacyPresent, ...surface } = view;
          const legacyCurrent = () => rootCurrent() && pinLegacyPresent !== undefined &&
            sameNativeWorldMethod(host, 'terrainChunks') &&
            sameNativeWorldMethod(host, 'playerPosition') &&
            this.terrainDeltaFor === originalTerrainDeltaFor &&
            RoomRuntime.prototype.terrainDeltaFor === originalTerrainDeltaFor;
          const legacyDelta = (known: Record<string, number>): TerrainDelta | null => {
            // This is the original bytes-only v1 path with a fresh unseen
            // key baseline. It grants neither a manifest nor a blank chunk.
            try {
              if (!legacyCurrent()) return null;
              const currentPresent = pinLegacyPresent?.();
              if (!currentPresent || !legacyCurrent()) return null;
              const delta = originalTerrainDeltaFor.call(this, known, forUserId, true);
              return legacyCurrent() && currentPresent() && legacyCurrent() ? delta : null;
            } catch { return null; }
          };
          return { ...surface, rootCurrent, ...(legacyCurrent() ? { legacyDelta } : {}) };
        }
      }
    } catch { /* Refuse positive coverage if the native read cannot be confirmed. */ }
    return { kind: 'unavailable', reason: 'changed-root', generation: mounted.lastGeneration,
      rootCurrent: () => false };
  }

  /**
   * **一步地形下行**:拿调用方**已知的**块版本表,给出「该发的块帧」与
   * 「这一轮之后的当前版本表」。
   *
   * ## 为什么需要它(修前的形态)
   * ```text
   * 客户端:client/src/stage/design_world.ts 在**本地**重算同一张设计图
   * 服务端:WorldGrid 里跑着另一份世界
   * 中间:  shared/net/delta.ts 的三个 chunk 原语**只有单测在用**(线上零下行)
   * ⇒ 玩家盖的墙 / 拆的块在屏幕上永远不出现,而**没有任何东西会红**
   * ```
   * 本方法就是那条缺失通道的服务端半边,它**只做三件事**:
   * ```text
   * 1 读世界侧的块清单(host.terrainChunks,可选成员,缺它 ⇒ 空结果)
   * 2 用 diffChunkVersions(known, current) 算出**只有哪些块变了**
   * 3 只把那些块编成帧(encodeTerrainFrames)⇒ 没有变化时一个字都不编
   * ```
   *
   * ## 节流在哪一层(必须说清,否则下一个人会在这里再加一层)
   * ```text
   * 判据层(本方法):「没有块变」⇒ frames 为空 ⇒ 一个字节都不发
   * 速率层(ws_server):「距上次下发不足 TERRAIN_RESEND_MIN_INTERVAL_MS」⇒ 根本不调;
   *                     「一条连接一轮最多发 TERRAIN_FRAMES_PER_WINDOW 帧」⇒ 队列化
   * ```
   * ⇒ 本方法**不做**任何时间判断(它没有时钟,也不该有:那会长出第二个节流口径)。
   *
   * ## ⚠️ 基线(known)由**调用方**持有,而且是**每连接**一份
   * 断线重连 ⇒ 新连接从 `{}` 起 ⇒ 全量重发一遍(那正是想要的:块没到就是没到)。
   */
  terrainDeltaFor(known: Record<string, number>, forUserId?: string, includeUnseen = false): TerrainDelta {
    const host = this.worldSaveHost;
    /* 没有世界源 / 老世界源没实现这个读口 ⇒ 空结果(与 `levelOf` 同一 null 契约:
       不报错、也不假装发过)。 */
    if (host === null || typeof host.terrainChunks !== 'function') {
      return { frames: [], versions: {} };
    }

    /* ⚠️ 这一段**必须同步**:`tiles` 是 `Chunk.cells` 本体(不拷贝,见
       `WorldSim.terrainChunks` 的口径 1)⇒ 从读到编完之间不许 await / 让出。 */
    const chunks = host.terrainChunks();
    const versions: Record<string, number> = {};
    const byKey = new Map<string, TerrainChunkInput>();
    if (includeUnseen && chunks.length > 1024) throw Error('Original ordinary terrain legacy scope');
    for (const c of chunks) {
      const k = terrainChunkKey(c.cx, c.cy);
      if (includeUnseen && (!Number.isInteger(c.cx) || !Number.isInteger(c.cy) ||
          c.cx < 0 || c.cx >= 32 || c.cy < 0 || c.cy >= 32 || byKey.has(k) ||
          !Number.isInteger(c.version) || c.version < 0 || c.version > 0xffffffff ||
          !(c.tiles instanceof Uint32Array) || c.tiles.length !== 256))
        throw Error('Original ordinary terrain legacy page');
      versions[k] = c.version;
      byKey.set(k, c);
    }

    // Our scoped old-client cut must re-send every actual unseen key,
    // including a present chunk with version zero. The generic legacy path
    // keeps its original baseline, encoding, and priority unchanged.
    const changed = includeUnseen
      ? chunks.filter(c => {
          const key = terrainChunkKey(c.cx, c.cy);
          return !Object.hasOwn(known, key) || known[key] !== c.version;
        }).sort((a, b) => a.cy - b.cy || a.cx - b.cx)
      : diffChunkVersions(known, versions);
    if (changed.length === 0) return { frames: [], versions };

    const want: TerrainChunkInput[] = [];
    for (const d of changed) {
      const c = byKey.get(terrainChunkKey(d.cx, d.cy));
      /* 理论上一定命中(两段读的是同一份 `chunks`)⇒ 万一没有,宁可少发一块
         也不发一块身份不明的字节。这一条不抛错:它是"读口在两段之间变了"
         那类竞态(真发生时 `versions` 也已经是新的,下一轮会补上)。 */
      if (c !== undefined) want.push(c);
    }
    /* 给了玩家 ⇒ 从他脚下那一块向外、由近到远发:进场时脚下与四周先到,
       否则按 (cy,cx) 行序发,玩家要等整张图下发完(512 世界十几秒)才看得到周围。
       没给玩家 / 拿不到位置 ⇒ 保持原来的行序(与此前逐字相同)。 */
    const at = forUserId === undefined ? null : this.hostPositionOf(forUserId);
    if (at !== null) {
      const fx = Math.floor(at.x / 16);
      const fy = Math.floor(at.y / 16);
      want.sort((a, b) => Math.hypot(a.cx - fx, a.cy - fy) - Math.hypot(b.cx - fx, b.cy - fy)
        || a.cy - b.cy || a.cx - b.cx);
    }
    return { frames: encodeTerrainFrames(want), versions };
  }

  /* ── 4.7 ★ WS-FND-188:NPC 表的下发(静态表握手后**一次性**;★ WS-FND-222 起主世界居民走位另有更新帧) ── */

  /**
   * NPC 帧 —— `hello`/`welcome` 之后由运输层调**一次**;★ WS-FND-222 起主世界的居民位置变了时,运输层还会再调。
   *
   * ★ WS-FND-222 更新:主世界挂了活 NPC 之后居民会走动,运输层在**位置变了**时还会再取一帧发更新
   *   (`ws_server.ts` 的 `pushNpcUpdate`,内容不变就不发)。下面「为什么是一次性」说的是**静态表**
   *   (默认世界 / 设计图世界),那条取舍对它们仍然成立:位置不会变 ⇒ 更新帧一帧都不会发。
   *
   * ## 为什么是一次性的(而不是进每帧快照)
   * ```text
   * 静态表(默认 / 设计图世界)里 NPC 是静态数据:坐标写死在设计图里,没有血量/状态/移动
   * (主世界挂了活 NPC 之后居民会走,但更新帧是运输层另取、最多 5Hz、变了才发,同样不进快照)
   * ⇒ 进 20Hz 差量快照 = 每帧白编一份永不变(或几乎不变)的载荷;
   *   而且要为此给 shared/types/wire.ts 的字段表加一个 EntityKind
   *   (冻结层改动 + 所有按 kind 遍历的判据都要跟着动)。
   * ```
   * ## 为什么不在这里判"该不该发"
   * 「什么时候发」是**连接生命周期**的事(`hello`/`welcome` 那一刻;★ WS-FND-222 起还有广播循环 200ms 门里的位置更新),而本方法没有
   * 连接、也不该有 —— 它只回答"这份表怎么上线"(与 `terrainDeltaFor` 不做时间判断
   * 是同一条纪律:节流/时机住在运输层,免得长出第二个口径)。
   *
   * ## 坐标口径
   * `NpcDef.home` 是**设计图格坐标**,与 `WorldSim` 的格坐标同一套原点
   * (`server/src/npc/defs.ts` 的文件头写了为什么)。这里原样送上去:
   * 客户端用**同一对**数字摆立牌与判距离 —— 两端各换算一次就是"人站在半格外"。
   */
  npcFrame(): Uint8Array {
    /* ★ WS-FND-222:世界挂了活 NPC ⇒ 位置取他们现在站的地方;没挂 / 名册里没有的 id ⇒ 名册 home(静态表,逐字不变)。 */
    const live = new Map(
      (this.worldSaveHost?.npcWirePositions?.() ?? []).map((p) => [p.id, p] as const),
    );
    const wire: NpcWireDef[] = activeNpcs().map((n) => {
      const q = n.quest;
      const x = live.get(n.id)?.x ?? n.home.x;
      const y = live.get(n.id)?.y ?? n.home.y;
      return q === undefined
        ? { id: n.id, name: n.name, x, y }
        : {
          id: n.id,
          name: n.name,
          x,
          y,
          quest: {
            id: q.id,
            title: q.title,
            needItemId: q.needItemId,
            needCount: q.needCount,
          },
        };
    });
    return encodeNpcFrame(wire);
  }

  /**
   * ★ WS-FND-163(A3):**这个玩家看得见的世界** —— 可见性判据的**唯一**实现。
   *
   * ## 为什么返回「一份状态」而不是「一个过滤谓词」
   * 编码器(`encodeFull`)只认 `RoomState`。返回**浅拷贝 + 过滤后的数组**
   * ⇒ 不改编码层(`shared/net/delta.ts`)、不改线上格式,而且「不可见 ⇒ 不发」
   * 在协议上就是**明确定义的**:FULL 报文里没有的实体,客户端按「整体替换」
   * 删掉它(`applyPacket` 的 FULL 分支)—— 实体走进视距时下一帧自然回来。
   *
   * ## 零改动短路
   * 全员可见时**原样返回 `this.state`**(不复制、不过滤)⇒ 常规路径与修前
   * 逐字节相同,这条裁剪对绝大多数帧(大家挤在一起)是零成本的。
   *
   * ## 视野源 = `state.players` 里**自己那一行**
   * 不是世界刚体:两者在客户端预测 / 回滚时会短暂不同,而线上的一切都由
   * `state` 决定(发送端与判据端读同一份坐标,不会互相打架)。
   *
   * ⚠️ 不要在这里加第二层判断(视线 / 阵营 / 隐身):那属于玩法裁决,
   * 加进来就等于长出第二个可见性口径。
   *
   * ⚠️ fail-open:自己在 `state.players` 里没有行(极端:投影尚未跑)⇒
   * 退回**整房**。宁可多发,不静默把人裁成空世界(与 `ws_server.ts#seatAlive`
   * 、`deltaExclusions` 的取舍同款)。
   */
  private visibleStateFor(userId: string): RoomState {
    const state = this.state;
    const me = state.players.find((p) => p.id === userId);
    if (me === undefined) return state;
    const limit = AOI_WAKE_DISTANCE * AOI_WAKE_DISTANCE;
    const near = (x: number, y: number): boolean => {
      const dx = x - me.x;
      const dy = y - me.y;
      return dx * dx + dy * dy <= limit;
    };
    const players = state.players.filter((p) => p.id === userId || near(p.x, p.y));
    const wildlife = state.wildlife.filter((w) => near(w.x, w.y));
    if (players.length === state.players.length && wildlife.length === state.wildlife.length) {
      return state;
    }
    return { ...state, players, wildlife };
  }

  /** 供断言:把快照解码回来对照。 */
  cloneState(): RoomState {
    return cloneRoomState(this.state);
  }

  /**
   * **读档恢复**(task-70 / 契约 §4.1)。返回恢复后该玩家的**实际权威坐标**,
   * 或 `null`(无存档 / 存档里没有这个人 ⇒ 走正常出生流程)。
   *
   * ## 为什么读 blob 而不是 `users` 表
   *
   * 实测(契约 §2.2.1):
   * ```
   * level 的唯一持久化处 = room_players.snapshot_blob
   * users 表虽**有** level/max_hp 列,但 saveVitalsToUsers 只写 hp(repo.ts:773),
   * 且 hp 被 cur.max_hp(=建号 100)钳住 ⇒ 实测写 535 读回 100
   * ```
   * ⇒ **只有 blob 装得下** level 与 535 血。
   *
   * ## 只取「自己那一行」
   *
   * blob 是 `encodeFull(state)`(整房快照)⇒ 含所有玩家的行。
   * 本方法**只提取 `userId` 自己**的那行 ——
   * 若把整房都写回权威,那是**用旧快照覆盖别人当前的状态**,
   * 表现为「一个人重连,全房回档」。
   *
   * ## 失败一律返回 `null`,不抛
   *
   * 存档可能:① 不存在(首次进入) ② 协议版本变了(`decodePacket` 会抛)
   * ③ 字节被截断。三者都是**正常的**「没有可用存档」,不该让 join 失败。
   * ⚠️ 但 ② ③ 与 ① 的处置**不同**:前者是**缺陷**,后者是常态。
   *    故 ② ③ 走 `restoreError` 记下来(测试可断言),而不是彻底静默 ——
   *    否则「存档读坏了」与「没有存档」不可区分(陷阱 89)。
   */
  restoreFromSnapshot(
    host: WorldSaveHost,
    userId: string,
    landing?: TrustedVisitLanding,
  ): { x: number; y: number } | null {
    if(this.isNineRegionRoom()&&(!this.#nineRegionJoining?.current()||landing!==this.#nineRegionJoining.landing))return null;
    if (!this.db) return null;
    const restorer = host.restoreFromProfile;
    if (typeof restorer !== 'function') return null;

    const blob = loadReconnectSnapshot(this.db, landing?.profileRoom ?? this.id, userId);
    if (blob === undefined) return null;

    let row: PlayerProjection | null = null;
    try {
      const pkt = decodePacket(blob);
      for (const up of pkt.upserts) {
        if (up.kind !== EntityKind.PLAYER || up.id !== userId) continue;
        const f = up.fields;
        row = {
          level: typeof f.level === 'number' ? f.level : 1,
          hp: typeof f.hp === 'number' ? f.hp : 0,
          maxHp: typeof f.maxHp === 'number' ? f.maxHp : 0,
          x: typeof f.x === 'number' ? f.x : 0,
          y: typeof f.y === 'number' ? f.y : 0,
          z: typeof f.z === 'number' ? f.z : 0,
          weaponId: typeof f.weaponId === 'number' ? f.weaponId : 0,
        };
        break;
      }
    } catch (e) {
      /* 存档存在但读不回来 ⇒ 这是**缺陷**,与「没有存档」不同。记下来供断言。 */
      this.lastRestoreError = `快照解码失败(${userId}):${(e as Error).message.slice(0, 80)}`;
      if (landing) throw new Error('跨区入房时旧快照不可读');
      return null;
    }
    if (landing && !row) throw new Error('跨区入房时旧快照缺本人记录');
    if (row === null) return null;

    /* ⚠️ 先落到**权威**(唯一入口),**不碰** `state.players[]` —— §4.3。
       投影由下一帧的 `syncLevelProjections` 统一做(它已在每帧被调用)。 */
    const applied = restorer.call(host, userId, {
      level: row.level,
      hp: row.hp,
      // A previous stay can restore the profile, never override this visit's foot.
      x: landing?.x ?? row.x,
      y: landing?.y ?? row.y,
      z: landing ? 0 : row.z,
      weaponId: row.weaponId,
    });
    this.lastRestoreApplied = applied;

    /* 返回**恢复后的实际**坐标(不是 blob 里的):刚体可能因碰撞被推开,
       用 blob 坐标播种反作弊会把第一次移动判成瞬移(实测差 13.649 格)。 */
    if (typeof host.playerPosition === 'function') {
      const p = host.playerPosition(userId);
      if (p !== null) return { x: p.x, y: p.y };
    }
    return { x: row.x, y: row.y };
  }

  onlineCount(): number {
    return [...this.members.values()].filter((m) => m.connected).length;
  }

  playerState(id: string): PlayerState | undefined {
    return this.state.players.find((p) => p.id === id);
  }

  /* ── 内部 ── */

  /**
   * 签发一张加入凭证(服务端专用入口:登录 / 大厅 / 房主入场 / 断线重连)。
   *
   * ## 旧 `mintToken()` 为什么必须删掉
   * ```ts
   * return `${this.id}-${this.tokenSeq}-${PROTOCOL_VERSION}`;   // ← 旧实现
   * ```
   * 它**格式完全可预测**(房间 id + 递增序号 + 常量)⇒ 任何人徒手就能写出一张"合法"的;
   * 而它又**一次都没被校验过**(全仓 0 处 verify)⇒ 那个 token 只是日志里的装饰。
   * 现在:`member.token` 是**签名过的**凭证,并且 `join` 的入口会校验它
   * (见 `verifyJoinToken`)⇒ 签发与校验是**同一份密钥 + 同一份实现**。
   *
   * `ttlMs` 会被钳到 `[1, JOIN_TOKEN_MAX_TTL_MS]`:调用方传 `Infinity`/负数
   * 不该能造出"永不过期"的凭证(那正是要消灭的形态)。
   */
  issueJoinToken(userId: string, ttlMs: number = JOIN_TOKEN_TTL_MS): string {
    const requested = Number.isFinite(ttlMs) ? Math.floor(ttlMs) : JOIN_TOKEN_TTL_MS;
    const ttl = Math.min(JOIN_TOKEN_MAX_TTL_MS, Math.max(1, requested));
    return signRoomToken(this.authSecret, {
      userId,
      roomId: this.id,
      expiresAtMs: this.clock.nowMs() + ttl,
    });
  }

  /**
   * 校验一张加入凭证,并**核对它声明的 userId** —— 运输层与重连调用的是同一个方法。
   * 失败原因原样往上抛(下游把它当 `reject` 帧的 reason),不吞、不归一化:
   * 「缺 token / 伪造 / 过期 / 房的凭证」是四件事,合成一句就没法指认了。
   *
   * ★ P1-3(2026-11-19):过期判据的**起算点**在重连态下改为断线时刻 ——
   *   由 `reconnectTokenGraceUntilMs(userId)` 提供,口径见
   *   `verifyRoomToken` 的 `expect.expiredOkUntilMs`。
   *   ⚠️ 这里**只**放宽过期(签名/房间/绑定三判据没动),而且只对
   *      **这个 userId 自己**的断线宽限生效 —— 在线成员拿到的是 `undefined`。
   */
  verifyJoinToken(userId: string, token: unknown): RoomTokenVerdict {
    return verifyRoomToken(this.authSecret, token, {
      userId,
      roomId: this.id,
      nowMs: this.clock.nowMs(),
      expiredOkUntilMs: () => this.reconnectTokenGraceUntilMs(userId),
    });
  }

  /**
   * 校验凭证的**签名/房间/有效期**,但不核对 userId 绑定 —— 供「凭证即身份」的入口用。
   *
   * 只有一类调用方该用它:`room.colyseus.ts` 的 `onJoin`。那里的成员键是
   * Colyseus 自己生成的 `client.sessionId`(**服务端产物**,不是客户端串),
   * 没有"客户端声明的 userId"可比对;凭证里的 `userId` 才是身份来源。
   * ⚠️ 裸 WS 路径**不要**用它:那里有 `?userId=` 这个可伪造的声明,必须走
   * `verifyJoinToken`(它会把两者钉在一起)。
   */
  decodeJoinToken(token: unknown): RoomTokenVerdict {
    return verifyRoomToken(this.authSecret, token, {
      userId: '',
      roomId: this.id,
      nowMs: this.clock.nowMs(),
      /* ★ P1-3:这里**没有**客户端声明的 userId 可比对 ⇒ 只能用凭证自己的
         `claims.userId` 去问宽限 —— 回调的参数正是它(见 verifyRoomToken 的
         `expiredOkUntilMs` 注释第 3 条)。 */
      expiredOkUntilMs: (claimedUserId: string) => this.reconnectTokenGraceUntilMs(claimedUserId),
    });
  }

  /**
   * ★ P1-3(2026-11-19):断线中的成员**重连时可用的凭证截止时刻**。
   *
   * ## 口径(全仓唯一一处算它 —— 两处调用点共用)
   * ```
   * 生效值 = min(断线时刻 + JOIN_TOKEN_TTL_MS, 断线时刻 + RECONNECT_GRACE_MS)
   *        = 断线时刻 + 30s(因为 30s < 5min,宽限期总是更紧的那个)
   * ```
   * 直觉版:**凭证的有效期从断线时刻重新起算,但绝不越过重连宽限期的终点**。
   * 前一半修的是「会话超过 5 分钟 ⇒ 手里那张已过期 ⇒ 宽限期内必然被拒」;
   * 后一半保证放宽**不能**比席位本身活得更久(席位一过 30s 就被
   * `reapExpiredDisconnects` 收回,那时这里恒返回 `undefined`)。
   *
   * ## 为什么这样算而不是「断线时换发一张」
   * 服务端在**断线那一刻**没有任何可用的下发通道(客户端已经走了);
   * 装配层只能验客户端递上来的那一张 ⇒ 能改的只有**判据的起算点**。
   * 详见 `verifyRoomToken` 的 `expect.expiredOkUntilMs`。
   *
   * ## 三态(负对照的入口都在这里)
   * ```
   * 没有这个成员 / 已在线 / 没有断线时刻 ⇒ `undefined` ⇒ 过期凭证照旧被拒
   * 断线中且仍在宽限期内              ⇒ 断线时刻 + RECONNECT_GRACE_MS
   * ```
   * ⚠️ `s.disconnectedAtMs === null` 单独判一次是**必须**的:它在类型上
   *   是 `number | null`,直接相加会得到 `NaN`,而 `nowMs >= NaN` 恒为
   *   `false` ⇒ 那会变成一条**无条件的放行**(本仓反复点名的 NaN 形态)。
   */
  reconnectTokenGraceUntilMs(userId: string): number | undefined {
    const s = this.members.get(userId);
    if (s === undefined || s.connected || s.disconnectedAtMs === null) return undefined;
    return Math.min(
      s.disconnectedAtMs + JOIN_TOKEN_TTL_MS,
      s.disconnectedAtMs + RECONNECT_GRACE_MS,
    );
  }

  private spawnPoint(): { x: number; y: number } {
    /* 出生点铺开:第 n 个玩家沿 X 轴排开 1.5 格,避免叠罗汉误触。
       ★ w85:`spawnOrigin` 偏移 —— 设计过的世界里出生点不是地图原点
       (设计图的原点是海,营地在地图中心)。缺省 `{0,0}` ⇒ 与改前逐字不变。 */
    const o = this.spawnOrigin;
    const n = this.state.players.length;
    return { x: o.x + 0.5 + (n % 8) * 1.5, y: o.y + 0.5 + Math.floor(n / 8) * 1.5 };
  }
}

registerOriginalTownStorageRoomPrototype(RoomRuntime.prototype);

// Register the exact actual Room once, following the native World port's
// trusted assembly discipline. A nominal prototype is still not a mount.
const originalTerrainGenerationFor = RoomRuntime.prototype.ordinaryTerrainGenerationFor;
const originalTerrainDeltaFor = RoomRuntime.prototype.terrainDeltaFor;
installNativeOrdinaryTerrainRoomReader((value, userId) => {
  if (!(value instanceof RoomRuntime)) return null;
  const mount = ordinaryTerrainRooms.get(value);
  const currentRoom = () => mount !== undefined && ordinaryTerrainRooms.get(value) === mount &&
    Object.getPrototypeOf(value) === RoomRuntime.prototype &&
    value.ordinaryTerrainGenerationFor === originalTerrainGenerationFor &&
    RoomRuntime.prototype.ordinaryTerrainGenerationFor === originalTerrainGenerationFor;
  if (!currentRoom()) return null;
  const view = originalTerrainGenerationFor.call(value, userId);
  if (view === null || !currentRoom()) return null;
  const rootCurrent = () => currentRoom() && view.rootCurrent();
  if (view.kind === 'ready')
    return { ...view, rootCurrent, current: () => currentRoom() && view.current() };
  const legacyDelta = view.legacyDelta;
  return { ...view, rootCurrent, ...(legacyDelta === undefined ? {} : {
    legacyDelta: (known: Record<string, number>) => {
      if (!rootCurrent()) return null;
      const result = legacyDelta(known);
      return rootCurrent() ? result : null;
    },
  }) };
});

/* ═══════════════════════════ 5. 房间管理器 ═══════════════════════════ */

export interface RoomRegistryOptions {
  clock: Clock;
  db?: DbLike | null;
  /** 房间被彻底回收时回调(用于清内存缓存)。 */
  onEvict?: (roomId: string) => void;
}

export class RoomRegistry {
  readonly clock: Clock;
  readonly db: DbLike | null;
  private rooms = new Map<string, RoomRuntime>();
  private evicted: string[] = [];
  private readonly onEvict?: (roomId: string) => void;

  constructor(opts: RoomRegistryOptions) {
    this.clock = opts.clock;
    this.db = opts.db ?? null;
    this.onEvict = opts.onEvict;
  }

  create(opts: Omit<RoomRuntimeOptions, 'clock'>): RoomRuntime {
    if (this.rooms.has(opts.roomId)) throw new Error(`房间 id 冲突:${opts.roomId}`);
    const r = new RoomRuntime({ ...opts, clock: this.clock }, this.db);
    this.rooms.set(opts.roomId, r);
    return r;
  }

  get(roomId: string): RoomRuntime | undefined {
    return this.rooms.get(roomId);
  }

  /** 大厅列表:只列 OPEN;`includeSleeping` 时连休眠房一起列(带状态)。 */
  list(includeSleeping = false): RoomRuntime[] {
    return [...this.rooms.values()]
      .filter((r) => r.status !== RoomStatus.CLOSED)
      .filter((r) => includeSleeping || r.status === RoomStatus.OPEN)
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs);
  }

  /** 休眠房超期回收。 */
  reapEvictions(): string[] {
    const now = this.clock.nowMs();
    const out: string[] = [];
    for (const r of [...this.rooms.values()]) {
      if (r.status !== RoomStatus.SLEEPING) continue;
      if (now - r.lastActivityMs < EVICT_MS) continue;
      r.close();
      this.rooms.delete(r.id);
      this.evicted.push(r.id);
      out.push(r.id);
      if (this.onEvict) this.onEvict(r.id);
    }
    return out;
  }

  evictedRooms(): readonly string[] {
    return this.evicted;
  }

  size(): number {
    return this.rooms.size;
  }
}

/* ═══════════════════════════ 6. 便捷装配 ═══════════════════════════ */

export interface BootstrapOptions {
  clock: Clock;
  db?: DbLike | null;
  ownerId?: string;
  ownerName?: string;
}

/** 最小可跑装配:建一个 owner 用户 + 一个房间。测试与冒烟共用。 */
export function bootstrap(opts: BootstrapOptions): { registry: RoomRegistry; ownerId: string; roomId: string } {
  const ownerId = opts.ownerId ?? 'u_owner';
  const roomId = 'room_alpha';
  const db = opts.db ?? null;
  const now = opts.clock.nowMs();
  if (db && !getUser(db, ownerId)) {
    createUser(db, { id: ownerId, displayName: opts.ownerName ?? '岛主', nowMs: now });
  }
  const registry = new RoomRegistry({ clock: opts.clock, db });
  registry.create({ roomId, ownerId });
  return { registry, ownerId, roomId };
}

/** 供 SQL 侧读取房间列表。 */
export function registryRoomIds(db: DbLike): string[] {
  return listRooms(db, { includeSleeping: true }).map((r) => r.id);
}

/** 导出以保持与 repo 层的可组合性(测试会直接调)。 */
export { getRoom, loadReconnectSnapshot };

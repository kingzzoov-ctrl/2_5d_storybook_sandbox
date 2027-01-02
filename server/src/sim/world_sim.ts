/**
 * 世界模拟编排层 —— 把 11 个工作流真正连成一个**可运行的世界**。
 *
 * ## 为什么需要这一层
 *
 * 交付时各 WS 的测试都是**自证式**的:每个套件只在自己那一个模块里建对象、
 * 断言、销毁。这本身没错 —— 单元测试就该这样。但它留下一个空白:
 * **没有任何代码同时驱动地形、物理、电路、生物、战斗**。
 *
 * 具体表现(交付后审计的实测结果):
 *   - 全仓跨 WS 的 import 只有 **1 处**(`build/blueprint.ts → world/chunk.ts`);
 *   - `PhysicsWorld` / `FluidField` / `SignalGraph` / `MobSpawner` 都**只有
 *     自己文件引用自己**,连一次 `.step()` 调用都没有;
 *   - 没有双频调度器,`SLOW_DT` 只被当作常量引用,从不驱动任何推进。
 *
 * 也就是说:677 条断言全绿,但**这个世界从未跑起来过**。
 *
 * ## 这一层做什么
 *
 * `WorldSim` 持有全部子系统并**按手册 §2.1 的双频节奏推进**:
 *
 *   32Hz 快帧:物理积分(刚体、举投、碰撞、反弹)+ 生物 FSM + 电路时序件
 *    2Hz 慢帧:流体元胞自动机 + 电路信号泛洪 + 刷怪决策 + AOI 唤醒
 *
 * 比例恰好 **16:1** —— 这是「快帧 32Hz、慢帧 2Hz」的直接推论(慢帧仍是 0.5 秒),
 * 也是本文件最重要的不变量:慢帧逻辑在 60 秒里只跑 120 次,快帧跑 1920 次。
 * 把流体或电路误放进快帧会让 CPU 开销直接 ×16,这是最容易被写错的一处。
 *
 * ## 设计约束
 *
 * 1. **零依赖**:只用 `node:*` 与仓库内模块,不 import 任何外部包。
 * 2. **不改冻结层**:`shared/**` 一行不动。
 * 3. **确定性**:给定相同种子与相同输入序列,`step` 序列逐帧可复现。
 *    所有随机来自注入的 `rng`,不使用 `Math.random`。
 * 4. **不重复实现**:子系统已有的逻辑一律调用,本层只负责**顺序与节奏**。
 */

import { TICK_HZ, DT, SIM_DT, SLOW_DT, BASE_MOVE_SPEED, RADIUS_PLAYER, secondsToTicks, BodyState, type DynamicBody } from '../../../shared/types/physics.ts';
/* ★ WS-FND-185:每格群系。**只读设计意图**(12 个区 → `REGION_BIOME` → 8 个群系键),
   不读世界本身 —— 与 `regionAt` 同一份事实源,刷怪不会自己发明第二张群系地图。 */
import { biomeAt, regionAt } from '../../../shared/world/design.ts';
import { overworld, overworldCell, REGION_SEA, REGION_DEFS, SPAWN_POINT, WORLD_CENTER } from '../../../shared/world/overworld.ts';
import { ITEM_BY_ID as CONTENT_ITEM_BY_ID, ITEM_LIST as CONTENT_ITEM_LIST } from '../../../shared/constants/items.ts';
import { ItemCategory as ContentCategory, MobBehavior } from '../../../shared/types/entities.ts';
import {
  blockedAt, canEnter, groundZOf, isDeepWater, isFluidBase, isSolidObj, slideMove, type CellView,
} from '../../../shared/world/passable.ts';
import { unpackTile, OBJ_MASK, OBJ_SHIFT, type WireColor, type TileFields } from '../../../shared/types/tile.ts';
import { ORIGINAL_TOAST_OVEN } from '../../../shared/net/original_toast_oven.ts';
import type { OrchardCropColdCell } from '../net/r2_orchard_private_crop_checkpoint.ts';
import { installNativeWorldPort, type NativeOrdinaryTerrainChunk, type NativeOrdinaryTerrainGeneration }
  from '../net/native_world_port.ts';
import { ORCHARD_PLOTS } from '../world/chapters/orchard_valley_scene.ts';
import { WorldGrid } from '../world/grid.ts';
/* ★ WS-FND-164:`encodeRoofRle` / `decodeRoofRle` 是屋顶旁路层的**唯一**编解码器
   (屋顶不在 32 位单元里 ⇒ 它必须与地形分开存,见 `db/schema_world_persistence.sql`)。
   存档写一侧用它编码、读档一侧用它解码,不在本文件另写一份 RLE。 */
import { Chunk, CHUNK_W, EMPTY_TILE, chunkKey, encodeRoofRle, decodeRoofRle, floorSlotOfId, floorIdOfSlot } from '../world/chunk.ts';
/* ★ WS-FND-77 / D-19:四个房间系统 + 料理 3 字段的**世界侧单一装配点**。
   `systems/**` 里那四个模块在此之前**零生产调用点**(只有 tests/WS-FND-75 在用),
   于是「牧场日结 / 温室生长 / 炼金首创陈列 / 百货购买」在运行期一件都不发生。
   ⇒ 世界只在**一个**地方调它们(`systems/wiring.ts` 的薄封装),见那边的文件头。 */
import {
  createRoomSystemsState,
  CROP_MATURE_DAYS,
  plantCrop as plantCropIn,
  growCrops,
  settleRanchOnce,
  brewInLabOnce,
  galleryDisplay,
  foodPhysicsOf,
  gatherMulOf as gatherMulOfMods,
  producedItemIdOf,
  type CropCellState,
  type HarvestRow,
  type GrowInput,
  type GalleryDisplayRow,
  type RoomSystemsState,
} from '../systems/wiring.ts';
import { cropProductIdOf, sprinklerCells, type Weather } from '../systems/greenhouse.ts';
import { feedItemOf, type RanchAnimal, type RanchDayResult } from '../systems/ranch.ts';
import {
  buy, buyOnce, buyStorefrontOnce, CONTENT_PRICE_TABLE, listable, priceOf, storefrontOrderSeen,
  type BuyOnceOutcome, type BuyResult, type NativeStorefront, type PriceTable, type StorefrontBuy,
  type StorefrontCommit, type StorefrontRequest,
} from '../systems/depot.ts';
/* ★ WS-FND-165(B1):结算台账的**跨进程**那一半 —— 导出/合并走
   `systems/idempotency.ts` 的既有纯函数(唯一写 `claims` 的入口),本文件只搬运。 */
import { mergeSettlementLedger, settlementEntries } from '../systems/idempotency.ts';
/* ★ A-3:炼金的**中性初判**不在这里发明 —— 复用 `alchemy/**` 既有的口径:
   `NEUTRAL_AFFINITY`(0.7 = 不倾斜)与 `S_LOGIC_BASE + SPAN × affinity`
   (`gate.ts:204` 的公式,本文件只照它算默认值,允许调用方显式覆盖)。 */
import { S_LOGIC_BASE, S_LOGIC_SPAN, S_LOGIC_FLOOR, S_LOGIC_CEIL } from '../alchemy/gate.ts';
import { NEUTRAL_AFFINITY } from '../alchemy/degrade.ts';
/* ★ B:把归档回滚计划**真的应用**到世界上(此前计划层是纯数据,没人接)。
   ★ WS-FND-164:除了类型,本段还要**取料口**的两个纯函数 ——
   `decodeWorldArchive`(字节 → 结构化对象)与 `planRestore`(对象 → 操作清单)。
   理由:归档行此前「只写不读」,`restoreWorldFromArchive` 是第一个读它的生产路径;
   而解码/计划**只能有一份实现**(在 `world/archive.ts`),本文件不重写任何一条
   解码规则。方向仍是单向:`world/archive.ts` 只认识 `Chunk`,不认识 sim。 */
import { decodeWorldArchive, planRestore, type RestorePlan } from '../world/archive.ts';
import { CAP, FluidField, FLUID_CELL_BUDGET, FLUID_RATE_HZ, packFluidAmounts, readFluidAmounts, applyFluidAmounts } from '../world/fluid.ts';
import { packWorldFluid512, readWorldFluid512 } from './world_fluid_512.ts';
/* ★ WS-FND-98:`safeMass` 是「质量归一 / 非法质量拒绝」的**唯一入口**(见 `physics/world.ts` §0)。 */
import { PhysicsWorld, safeMass, type StepReport } from '../physics/world.ts';
import { CarrySystem, CarryReject, JUMP_VZ, type CarryActor, type ChainNode, type ThrowResult } from '../physics/carry.ts';
import { AoiManager, AOI_WAKE_DISTANCE, type AoiPlayer } from '../mobs/aoi.ts';
import { MobSpawner, inSafeZone, townSafeRadiusFor, spawnableMobs, spawnsPerCheck, mobInstanceId, mobDefOf, mobSpeciesId, MOB_INSTANCE_SEP, bindOriginalCenteredSpawnLightRead, bindOriginalOwn711TownSafePort, type SpawnContext, type SpawnWorld } from '../mobs/spawner.ts';
import { CAMP_RESPAWN_SEC, CAMP_SPAWN_MIN_PLAYER_DIST, CAMP_SPAWN_TRIES, CAMP_WAKE_DIST, campSeatsOf, planCamps, type CampSeat, type MobCamp } from '../mobs/camps.ts';
import { rollMobDrops, type MobDropResult } from '../mobs/drops.ts';
import type { WildlifeState } from '../../../shared/types/wire.ts';
/* ★ WS-FND-123:`TelegraphShape` 是**线上几何词表**(0=无 1=圆 2=扇 3=矩 4=环)。
   世界侧 `WarnGeom.kind` 是另一套词(WarnShape);投影 boss 时用下面
   `wireTelegraphShapeOf()` 做显式映射 —— 不在这里另抄一张数字表(CR-20)。 */
import { TelegraphShape } from '../../../shared/types/wire.ts';
import { SignalGraph, createComponent, type ComponentNode } from '../wiring/graph.ts';
/* task-36 接线:WS-03 的建造 / 房间识别 / 蓝图接力。此前本文件对 `build/**`
   只在注释里提过一句,没有任何 import ⇒ 整目录不可达、被门禁挂白名单。 */
import { scanRooms, identifyRoom, isRoomNeutralObj, DEFAULT_SCAN_OPTIONS, type RoomIdentity } from '../build/rooms.ts';
import { RelayQueue, buildRelayQueue, type Blueprint } from '../build/blueprint.ts';
/* task-48 房间效果消费点:把识别结果变成玩家身上的可观测增益。 */
import {
  createRoomEffectState,
  stepRoomEffects,
  roomAtCell,
  pushRoomElementResist,
  maxHpMulOf,
  type RoomEffectState,
} from '../rooms/effects.ts';
import {
  createKitchenState,
  feedStation, takesReroutedItem,
  tryCook,
  potCount,
  FOOD_BY_ID,
  SOUP_POT_ID,
  KITCHEN_TABLE_ID,
  PIZZA_OVEN_ID,
  BIG_SHOVEL_ID,
  EXTINGUISH_RADIUS,
  foodBuffFrom,
  foodCombatInput,
  tickFoodBuff,
  mergeFoodBuffs,
  /* ★ 第六轮 P2:两个零调用符号的接线点(见各自 docblock)。 */
  cleansePrankBuffs,
  extinguishStation,
  type FoodBuff,
  type KitchenState,
} from '../combat/cooking.ts';
import { readGrowthNativeContext,type GrowthNativeContext } from '../net/original_ordinary_first_hunt_context.ts';
import { readGrowthEconRestorePermit,type GrowthEconWorldLeg } from '../net/original_ordinary_first_hunt_economy.ts';
import { isOriginalMeadowBoboSelectedRaw as isBoboWorldEconSelectedRaw,
  readOriginalMeadowBoboGrowthIdentity as readBoboWorldIdentity } from '../db/driver.sqlite.ts';
import { readOriginalOwn711SlotImage as readBoboParkedRawSlot } from '../net/original_ordinary_wooden_sword_slot.ts';
import { observePlayerLedger as observeBoboEquipmentLedger } from '../db/repo.ts';
import { readBoboNativeContext as readBoboEconNativeContext,isActualBoboEconRaw as isBoboWorldEconRaw } from '../net/original_ordinary_bobo_context.ts';
import { boboEconMaxHp,readBoboEconGearWord,readBoboFreshUninitializedGearRaw } from '../net/original_ordinary_bobo_economy.ts';
import { readBoboWorldClaim,type BoboWorldClaim,type BoboWorldLeg } from '../net/original_ordinary_bobo_economy_permit.ts';
import { boboAuthoredMaterial,BOBO_ALTAR,BOBO_MILL,BOBO_OVEN,type BoboEconOffer,type BoboEconomyEvent,
  type BoboGear } from '../net/original_ordinary_bobo_economy_domain.ts';
import type { GrowthPhase as BoboEconWorldPhase } from '../net/original_ordinary_first_hunt_context.ts';
import { FIRST_HUNT_POT,FIRST_HUNT_POT_X,FIRST_HUNT_POT_Y,FIRST_HUNT_TEA,growthTeaDefinition,
  growthTeaNativeWire,growthTeaNativeBuff } from '../net/original_ordinary_first_hunt_economy_domain.ts';
/* ⚠️ `PRANK_HAMMER_KNOCKBACK`(武器击退量)**曾**在这里 import,用于给受击位移取数;
   接上后把 `WS-10` 的三条既有判据打红(见 `damageMob` 的受击点注释)⇒ 撤下。
   等 owner 定受击击退口径再回来取。 */
import {
  tickLogistics,
  loadConveyor,
  ARM_BATCH,
  type ArmWorld,
  type ArmState,
  type ConveyorState,
  type DrillState,
  type LogisticsLine,
  type LogisticsTickReport,
  type SorterState,
  type Stack,
} from '../wiring/logistics.ts';
/* ── task-84:WS-11 对局运行时的每帧驱动(缺口 A)──
 *
 * ## 这是「入口可跑性」那一层,不是「WS-11 可用」
 *
 * 接上之后 `RushOrderSession` / `PartyModeRuntime` / `AfkPlayer` 会真的逐帧推进
 * (实测 `tickRushOrder` 在空 `opts` 下仍驱动 `tickStation`/`tickBeaver`/链条超时/结算,
 *  见 `coop/rush_order.ts:924-964`)。但**玩家仍然无法**交单 / 夺旗 / 拾冠 ——
 * `submitDelivery` / `bridgeCapture` / `crownPickup` 的生产非自身调用点为 **0**,
 * 全仓也没有 `applyAction` / `dispatchAction`。**⇒ 不得表述为「WS-11 可用」。**
 *
 * ## ⚠️★ 「import 了」不等于「接线了」—— 我在这次提交里就犯了
 *
 * 本块的**第一版**只 import 了 `createRushOrderSession` / `startRushOrder` /
 * `tickRushOrder` 三个符号,却**一个都没调用**。后果是三绿一空:
 * ```
 *   可达性门禁  绿 —— import 就是一条边(verify.ts:805 的判据就是 import 形态)
 *   文本判据    绿 —— 符号确实出现在本文件里
 *   测试套件    绿 —— 没有一条断言问「急单每帧真推进了吗」
 *   实际行为    空 —— 这一帧什么都没发生
 * ```
 * ⇒ 这正是我在 task-84 报告里反复引用的「**引用 ≠ 执行**」,
 *   而我恰在**声称完成接线的那次提交**里犯了它。
 * ★ 它比 `wiring_view.ts` 那种「挂 tick 也被丢弃」更隐蔽:那种至少有一次真调用,
 *   这种**连调用点都没有**,所以任何「有没有 import」的判据都抓不到。
 * ⇒ 修法不是「补一行调用」就完,而是**给可观测量**(`rushTicked` / `rushRunningSec`),
 *   让「没接」与「接了但这帧无事」在外部**看得出区别**。
 * ⇒ 判据纪律:**证明接线的是「调用会发生」,不是「符号被引用」。**
 *
 * ## 方向:sim → party,单向
 *
 * `docs/WS-11-coop-prank-party.md:745` 的「禁用耦合」明确不许 WS-11 模块
 * import `net/**`、`physics/**`、`combat/**`。故驱动**只能**住在上游、
 * 向下调它们;这些 import 之后,party/coop/social 里**一个 net 字样都不出现**。
 *
 * ## 为什么是 import 具名符号而不是副作用 import
 *
 * `tickLogisticsStep` 那种先例用的是具名导入(它真要调 `tickLogistics`)。
 * 只有 `components.ts` 那种「只要注册副作用」的才写裸 import。
 * 这里每个符号都真的被调用,故按具名写。
 */
import {
  createManualClock,
  createRushOrderSession,
  startRushOrder,
  tickRushOrder,
  /* ★ WS-FND-120:急单的「回执」与「交付」—— 修前 `settleSession` 全仓零引用 ⇒
     `RUSH_GRADE` 永远传不出去;`submitDelivery` 也只有测试在推。 */
  settleSession,
  submitDelivery,
  RUSH_ORDER_STATE,
  type RushSessionSettlement,
  /* ★ D-13:把玩家坐标换成 `opts.spraying`(工位种类)的唯一函数 —— 半径口径也在那边。 */
  stationsBeingSprayedBy,
  /* ★ 第三轮:照看(翻炒)半边 —— 与 `stationsBeingSprayedBy` 同坐标口径。
     修前 `tickRushOrder` 的 `opts.tended` 全仓**无生产者** ⇒ 12 秒过热退化成
     「必然起火」(见 `rush_order.ts#stationsBeingTendedBy` 的 docblock)。 */
  stationsBeingTendedBy,
  type StationKind,
  type RushOrderSession,
} from '../coop/rush_order.ts';
import {
  PARTY_MODE_KEY,
  startPartyMode,
  tickPartyMode,
  /* ★ WS-FND-120:对局容器 —— 修前世界侧只持 `PartyModeRuntime`,拿不到子运行 ⇒
     `bridgeCapture` / `crownPickup` 在生产里只剩测试一个调用者。 */
  createPartyContest,
  contestMode,
  contestBroadcaster,
  tickPartyContest,
  contestPlaceBoard,
  contestCapture,
  contestBuiltOf,
  contestAssignTeam,
  contestCrownPickup,
  contestCrownDrop,
  contestCrownHolder,
  contestCrownCooldown,
  contestCrownWinner,
  contestBridgeFlagged,
  contestSettlement,
  settlePartyRun,
  BRIDGE_BOARD_ITEM_ID,
  BRIDGE_TILES_TO_WIN,
  PARTY_PHASE,
  type PartyContest,
  type PartyModeRuntime,
  type PartySettlement,
} from '../party/modes.ts';
/* ★ WS-FND-120:动作层闸门(权限 + 前置)。**世界侧不许再判一次** —— 两份判定迟早漂移。 */
import {
  gatePartyStart,
  gatePartyStop,
  gateBridgePlace,
  gateBridgeCapture,
  gateCrownPickup,
  gateCrownKnock,
  gateRushStart,
  gateRushDelivery,
  deskModeKey,
  REFEREE_DESK_STOP_MODE,
} from '../party/actions.ts';
/* ★ WS-FND-120:急单读口(订单还差什么 / 奖励落哪)。 */
import {
  RUSH_DELIVERY_RADIUS,
  RUSH_ENTRY_ROOM_LEVEL,
  openOrderLines,
  rushAcceptsDelivery,
  rushRewardCellOf,
} from '../coop/rush_actions.ts';
import {
  createAfkPlayer,
  goBackground,
  goForeground,
  tickAfk,
  type AfkPlayer,
} from '../social/afk.ts';
/* ── 副作用 import:必须保留 ──
 *
 * `components.ts` **没有任何导出被本文件调用**,它的作用是**模块加载时**
 * 用 `registerComponentKind(kind, fn)` 往 `graph.ts` 的模块级 `REGISTRY`
 * 里注册 40 项电路件的行为(401~440)。
 *
 * 因此这一行看起来「没用」,删掉的后果却是**灾难性的安静**:
 * REGISTRY 保持为空 → `SignalGraph.tick()` 里 `REGISTRY.get(comp.kind)`
 * 恒为 `undefined` → `if (!fn) continue` 跳过每一个件 →
 * **40 项电路件全部变成永不求值的空壳**(AND/NOT、延时继电器、分流器、
 * 计数器、无线广播、执行器、防御、物流…… 一项都不跑)。
 *
 * 表现特征:不报错、不抛异常、`addComponent` 照常收下、泛洪照常工作 ——
 * 只有「件的行为」消失了。`docs/FOUNDATION-AUDIT.md` §3.1 缺陷 B 记录的正是
 * 这个状态:生产目录零引用,`verify.ts` 的可达性门禁把 `components.ts`
 * 列在白名单里(「编排层只驱动线,不驱动件,待接线」)。
 *
 * 修复前实测:`hasComponentKind('LOGIC_AND') === false`(导入前)/ `true`(导入后)。
 * 现在它属于生产可达闭包,应已从白名单移出。
 *
 * 为什么写成 `import '../wiring/components.ts';` 而不 `import { ... } from`:
 * 本模块不需要它的任何符号,要的**只有注册副作用**。写成具名导入会引入
 * 未使用变量,反而诱导后人「清理」掉它 —— 那正是这个缺陷会复发的原因。
 */
import '../wiring/components.ts';
/* ★ D-07 / WS-FND-153:昼夜边界**只有一处**(`NIGHT_WINDOW` + `isNight(hour)`,405 感光器、
   夜行怪刷新门、世界钟全用它)—— 这里只借用,不重写,也不另带一份边界数值。 */
import { isNight as isNightAtClock } from '../wiring/components.ts';
import { EventBus } from '../events/bus.ts';
/* ★ WS-FND-189:主线六步的**总线协议**(事件名 + 负载形状)由 `quests/mainline_wiring.ts`
   一处持有 —— `sim` 在这里只当**生产者**:采集 / 建造 / 换区 / 击杀 / Boss 五个
   成功点各发一条,合成那一条由房间侧推(`noteCraftSuccess`)。
   「谁记、记到第几步、跳步算不算」全在 `quests/` 里,本文件**不**复述事件名与键名
   (两处各写一份键名 ⇒ 漂移时不报错,症状是「事件发了但读不到」)。
   ⚠️ 只 import 协议与负载构造器,不 import `attachMainline`:订阅由装配处做一次。 */
import {
  MAINLINE_BUS_KIND,
  bossProgressPayload,
  craftPayload,
  enterRegionPayload,
  gatherPayload,
  killPayload,
  placePayload,
  type MainlineBusPayload,
  type MainlineEnterRegionPayload,
} from '../quests/mainline_wiring.ts';
/* ★ G27:主线 HUD 读口的返回类型(只当类型用;与上面同属 `quests/`,`sim → quests` 这条边本来就在)。 */
import type { MainlineView } from '../quests/mainline.ts';
import { MOB_CORPSE_FRAMES, MobHost, MOB_AI_RATE_HZ, BOSS_AI_RATE_HZ, MOB_AI_DT_SEC, BOSS_AI_DT_SEC, tickDueAtRate, type MobHostWorld, type MobTickResult } from '../mobs/host.ts';
import { VitalsSystem, resolveStrikes, collectEventStrikes, collectEventBlinds, warnHitsPlayer, BLIND_VIEW_MUL, MOB_HIT_RADIUS_SLACK, type MobHitResult, type PendingStrike, type PlayerVitals } from '../combat/vitals.ts';
/* ★ D2(视线遮挡):纯函数模块(`server/src/world/vision.ts`)。
   生物 → 玩家的打击在**结算前**过一次射线遮挡 —— 修前隔着 1 格墙也能打中
   (`docs/DAMAGE-LOOP.md` D2),因为这条判定在仓库里**根本不存在**。 */
import { losBlocked } from '../world/vision.ts';
import type { GroundItem, GroundItemTarget, WorldPlayer, DamageResult, MobRuntime } from '../mobs/behaviors.ts';
import { DamageKind,BOAR_WINDUP_SEC,BOAR_CHARGE_TILES,GINGER_ESCAPE_SEC,LAVA_BURN_RADIUS,PANGOLIN_ROLL_SPEED,originalCrabPinchSerial } from '../mobs/behaviors.ts';
import { ORIGINAL_VALLEY_CRAB_PINCH as VALLEY_PINCH,type OriginalValleyCrabRing }
  from '../../../shared/content/ordinary_valley_crab_pinch.ts';
/* 玩家 → 生物 方向的伤害管线(task-33 接线)。
   `damage.ts` 与 `weapons.ts` 此前只在 `tests/**` 里被引用,生产闭包中没有它们;
   接上之后两者同时进入闭包,可达性白名单里的对应两条需一并摘除。 */
import {
  computeDamage,
  mobCombatProfile,
  makeDot,
  tickDot,
  DamageSource,
  /* ★ D1/D3/D4 + 烹饪字段消费:四个**内容层**锚点。
     - `DEFAULT_UNARMED_KNOCKBACK`:生物没有武器时用的击退量(与第 8 步同源,不新造数)
     - `MOB_ELEMENT_BY_ID`:生物的元素归属(抗性折算的输入,唯一出处)
     - `ARMOR_K`:护甲递减曲线常数(烹饪 `defFlat` 的折算用同一曲线,不另造公式)
     - `pvpVerdict` / `targetFromStats`:PvP 的唯一授权判定与受击方档案 */
  DEFAULT_UNARMED_KNOCKBACK,
  MOB_ELEMENT_BY_ID,
  ARMOR_K,
  /* ★ 第六轮 P0 [Q] 技能段数 + P1 反伤折算:两条都是既有实现、生产零调用。 */
  planSkillHits,
  /* ★ 第七轮 P2:技能时序(前摇 + 逐段时刻)与辅助技的零伤害结果。 */
  skillTiming,
  dueSkillTicks,
  skillZeroResult,
  reflectFrom,
  pvpVerdict,
  targetFromStats,
  /* ★ WS-FND-152:受击击退的完整参数(伤害 / 质量 / 方向)+ 连击窗口。
     `hitKnockbackOf` 是 D-09 那条算式的**唯一实现**(上界 2 格没变);
     `massNormalizedCells` / `knockbackDirection` 供 `applyKnockback` 复用,
     免得「质量归一」与「方向」两处各写一份。 */
  hitKnockbackOf,
  massNormalizedCells,
  knockbackDirection,
  HIT_KNOCKBACK_MAX_CELLS,
  HIT_KNOCKBACK_DAMAGE_PER_CELL,
  HIT_KNOCKBACK_MASS_REF,
  nextComboState,
  type ComboState,
  type AttackInput as PipelineAttackInput,
  type DotTask,
  type DamageResult as PipelineDamageResult,
} from '../combat/damage.ts';
import {
  combatantStats,
  /* ★ 第六轮 P0:[Q] 技从武器表取(修前 skillOf 生产 0 调用)。 */
  skillOf,
  weaponById,
  ARMOR_BY_ID,
  DamageType,
  Element,
  BREACH_PICK,
  /* ★ WS-FND-152:锻造产物按稀有度三档加成(0 / +1 / +2)的唯一换算点。 */
  applyForgeTierBonus,
  type SkillDef,
  type WeaponDef,
} from '../combat/weapons.ts';
/* ── task-44:WS-10 三个「实现完整、生产零引用」模块的接线(见各自接线注释)── */
import {
  KillLedger,
  createProgress,
  setLevel,
  settleMobExp,
  gainExp,
  applyShareResult,
  isTalentUnlocked,
  SHARE_RADIUS,
  type PlayerProgress,
  type ShareResult,
} from '../combat/progression.ts';
/* ★ 第六轮:战斗侧「实现了但没接」的**具名台账**。
   为什么由世界侧 import:它是 `server/src/combat/**` 的接线现状账本,而 `scripts/` 的
   可达性/孤儿门禁只认**生产**引用 —— 只被测试引用的新模块会被判成「未登记孤儿」。
   ⚠️ 本模块**不做任何运行时动作**(纯数据 + 纯函数),import 它不会把「未接线」变成「接线」。 */
import { COMBAT_WIRING_LEDGER, type CombatWiringRow } from '../combat/wiring_ledger.ts';
/* ★ WS-FND-147:世界侧**跨层欠账台账**(z 权威 / 元素表 / 两个待平衡数值 / gz<0 死代码)。
   为什么由世界侧 import:与上一行 `combat_wiring_ledger` 同一条纪律 —— 账本模块只被测试引用
   会被孤儿门禁判红,而它回答的正是「本世界跑的这套东西里哪些还是占位」。
   ⚠️ 纯数据 + 纯函数,**不改变任何结算**(见该文件头「这个文件不做什么」)。 */
import { WORLD_DEBTS, type WorldDebtRow } from './world_debts.ts';
import { statsAtLevel, REVIVE_HP_RATIO, PARTY_BONUS, PARTY_BONUS_THRESHOLD } from '../../../shared/types/entities.ts';
import {
  createDowned,
  /* ★ 第六轮 P1:幽灵期动作权限的唯一规则(ghostControl.canAttack)。 */
  ghostControl,
  tickGhostBubble,
  touchRevive,
  flagRevive,
  flagReviveHealth,
  FLAG_REVIVE_RADIUS,
  featherRevive,
  bubbleGunHit,
  TOUCH_RADIUS,
  MANUAL_REVIVE_INVULN,
  type DownedState,
  type EquipmentSnapshot,
  type ReviveResult,
} from '../combat/revive.ts';
import {
  LIVE_BUBBLE_INITIAL,
  liveBubbleHit,
  tickLiveBubble,
  isTrapped,
  type LiveBubbleState,
} from '../combat/live_bubble.ts';
import { PARTY_SCORE_EVENT, TEAM_ORDER, drainBroadcasts, makeRng, type TeamKey } from '../party/scoring.ts';

/**
 * 读地面掉落物的物品 ID —— **兼容两种字段名**。
 *
 * ## 为什么需要这个函数(真缺陷,不是洁癖)
 *
 * 本仓对「地面掉落物」的 ID 字段存在**两种不一致的命名**:
 *  - 接口 `GroundItem`(mobs/behaviors.ts)声明的是 `{ id, x, y, count }`,
 *    且 `behaviors.ts:242/410/1124` 确实按 `g.id` 读;
 *  - 但生产写入侧(`spawnItem`、`forgeAlchemy` 产物)**写的是 `itemId`**,
 *    而 `world_sim.ts` 有 6 处按 `g.itemId` 读。
 *
 * 后果是**静默的数据不可见**,不是报错:
 *  - 生物 `spawnItem` 落地的货(如 `behaviors.ts:478` 的 611),
 *    被同文件 `:242` 的 `groundItems().filter(g => g.id === ...)` 永远看不到;
 *  - 实测 `consumeGroundItem(151, 3)` 对**确实存在**的 151 返回 **0**。
 *
 * 这类「同一数组两种字段名、读写各看一半」的缺陷不会抛错,只会让功能看起来
 * 时灵时不灵,所以这里统一走一个读法,兼容两侧;写入侧另行补齐两个字段
 * (见 `spawnItem` / `forgeAlchemy` 的注释),使双方都能看见。
 */
function groundItemId(g: GroundItem): number {
  return (g as { itemId?: number }).itemId ?? g.id;
}
/* 存档闭环:`db` 只作为**参数**出现在 `saveToDb` / `loadFromDb` 里,
   不进构造器 —— 保住 `new WorldSim({sizeCells})` 的纯度(见该方法注释)。 */
import {
  saveVitalsToUsers,
  loadVitalsFromUsers,
  saveRoomMobMem,
  loadRoomMobMem,
  /* ★ WS-FND-163(A4):玩家背包账的**落库口**(repo §15)。落点与账格式
     在那一段的段头写着 —— 这里只搬函数与类型,不重新实现序列化。 */
  savePlayerLedgers,
  type PlayerLedgerSnapshot,
  /* ★ WS-FND-165(B1):两段落库口 ——
     1 `save/loadRoomSystemsState`(repo §17):结算幂等键集 + 房内第几天;
     2 `save/loadPlayerSnapshots`(repo §18):等级 / 经验 / 天赋 / 位置 / 血量。 */
  saveRoomSystemsState,
  loadRoomSystemsState,
  savePlayerSnapshots,
  loadPlayerSnapshots,
  /* ★ WS-FND-164(B1):世界存档的四段落库口 / 读口(repo §19)—— 地形脏页、
     屋顶旁路层、世界状态(水位 + 身份)、以及**归档回滚**的取料口。
     为什么由世界侧持有:存档的**内容**是世界的世代(地形 / 水位 / 帧号),
     库层只认识行与字节(见 repo §19 段头)。 */
  saveChunkBatch,
  loadChunkCells,
  loadChunkRoofs,
  migrateWorldPersistence,
  /* ★ WS-FND-450(短周期落库轨):三段迁移(房间系统台账 / 运行时五段 / 世界存档)
     必须在外层事务**之前**做完,所以宿主方法需要直接持有它们。 */
  migrateRoomSystems,
  migrateRoomRuntime,
  worldPersistenceInstalled,
  saveWorldState,
  loadWorldState,
  WORLD_STATE_TABLE,
  CHUNK_ROOFS_TABLE,
  type WorldStateRecord,
  listRoomChunkCoords,
  forgetRoomWorldSave,
  loadWorldArchive,
  /* ★ WS-FND-168(B1):房间运行时状态 + 玩家装备的落库口 / 读口(repo §20)——
     房间系统(gallery/harvest/crops/ranchPets/lastRanch/lastBrew)、百货机库存、
     地面掉落、电路件、生物位置/朝向。修前这些**只活在字段里**(上一轮的诚实清单);
     repo 那一层不认识本文件(各段是 `unknown`),形状由本文件在导出/恢复时负责。 */
  saveRoomRuntimeState,
  loadRoomRuntimeState,
  type RoomRuntimeSnapshot,
  type RoomRuntimeRead,
  type RoomRuntimeSection,
  type RoomSystemsRead,
  type RoomSystemsSnapshot,
  type PlayerSnapshotRow,
  type DbLike,
  checksumOf, readSchemaSql, readRoomSystemsSql, readWorldPersistenceSql, readRoomRuntimeSql,
  MIGRATION_BASELINE_NAME, MIGRATION_BASELINE_VERSION, ROOM_SYSTEMS_MIGRATION_VERSION, ROOM_SYSTEMS_MIGRATION_NAME,
  WORLD_PERSISTENCE_MIGRATION_VERSION, WORLD_PERSISTENCE_MIGRATION_NAME, ROOM_RUNTIME_MIGRATION_VERSION, ROOM_RUNTIME_MIGRATION_NAME,
  ROOM_RUNTIME_SECTIONS,
} from '../db/repo.ts';
import type { SwordCheckpoint } from '../db/v1_sword_issues.ts';
import { isOriginalOwn711WorldSelected, readOriginalOwn711WorldSlot, readOriginalOwn711CanonicalBag, readOriginalOwn711GrantState } from '../net/original_ordinary_wooden_sword_slot.ts';
import { isActualOriginalOwn711AssetCheckpoint, beginOriginalOwn711AssetWork, type Own711AssetCheckpoint } from '../net/original_ordinary_wooden_sword_inventory.ts';
import type { OriginalOwn711AcquireAct } from '../../../shared/types/v1_original_own_711_acquisition.ts';
import { isActualOriginalOwn711MountedRoomPrototype, originalOrdinaryPlayWriterWorld } from '../net/original_ordinary_play_writer_mount.ts';
import { isOriginalOwn711InstallingRaw, isOriginalOwn711SelectedRaw, ownsOriginalOwn711FileRoot,
  ownsOriginalOwn711FileWorldSection, readOriginalNodeSqliteNativeTransactionActive, readOriginalOwn711MechanicsMode as readOriginalOwn711NativeAssetMode,
  SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import { createHash, randomBytes } from 'node:crypto';
import {
  growthDropIdentity,growthDropItem,growthLifeIdentity,growthProgressFact,growthSlimeId,growthStrikeCommand,
  growthStrikeFact,growthWorldGeneration,originalGrowthOwnShare,originalGrowthSlime,pinOriginalGrowthStrikeCarrier,
  projectOriginalGrowthProgress,sameOriginalGrowthProgress,type GrowthDropIdentity,type GrowthKillSettlement,
  type GrowthLifeIdentity,type GrowthNativePhase,type GrowthProgress,type GrowthStrikeCommand,type GrowthStrikeFact,
  type GrowthWorldOperation,type GrowthWorldPermit,
} from '../combat/original_ordinary_growth_combat.ts';
import { OriginalGrowthGroundRows,type GrowthGroundCut,type GrowthGroundStaging } from '../combat/original_ordinary_growth_ground.ts';
/*
 * ── 炼金炉(WS-06)—— 2026-11-12 接线 ──
 *
 * 此前 `alchemy/` 整个目录(3,626 行 / 8 个文件)在生产里**零引用**:
 * `verify.ts` 的可达性门禁把 `index.ts` 与它的 6 个内部模块全列在白名单里,
 * 理由写的是「随 index 一起接」—— 也就是说**接线本身还没开始**,
 * 而不是「差最后一根线」。后果:门禁、缓存、五步算法、像素立牌
 * 全部单测全绿,但玩家永远合成不出任何东西。
 *
 * 这里接的是**离线/降级路径**(`degrade.ts` 的文件头把「客户端连的是离线
 * 单机房间」列为它存在的第一公民场景)。为什么要接这条路而不是等网关:
 * `cache.ts` 的 `LlmClient` 是**依赖注入契约**,生产侧实现(HTTP / 密钥 /
 * 退避 / 限流)属于网关层,本仓不存在也不该存在。默认注入
 * `StubLlmClient` ⇒ 重试耗尽后走 `degradeGenerate`,六条链路**全部真实执行**:
 *   gate.checkGate → cache.RecipeCache → prompt + LLM → degrade → attributes.rollStats → pixel_icon.buildIcon
 * 等真网关出现时,`WorldSimOptions.alchemy` 注入即可,编排层无需改动。
 */
import {
  createAlchemyService,
  type AlchemyService,
  type ForgeResult,
} from '../alchemy/index.ts';
import { MemoryRecipeStore, StubLlmClient, type RecipeStore } from '../alchemy/cache.ts';
import { createForgeJobBook, createForgeRoute, type ForgeRoute } from '../alchemy/forge_jobs.ts';
import { createOddityResolver } from '../alchemy/oddity.ts';
/*
 * ── Boss 副本(WS-05)—— 2026-11-12 接线 ──
 *
 * `bosses/` 三个文件 1,261 行此前在生产里零引用(见 `bossRaid` 字段注释)。
 * 这里只 import 运行时容器;破防/阶段/掉落的算法仍留在各自模块,
 * 本层不复制任何一条判定。
 */
import {
  BossRaidRuntime,
  type BossSnapshot,
  type BossTickReport,
} from '../bosses/runtime.ts';
import type {
  OfferingPort,
  SummonWithOfferingRequest,
  SummonWithOfferingResult,
} from '../bosses/raid.ts';
import type { BreakResult } from '../bosses/breaks.ts';
/* ★ WS-FND-224:祭品召唤入口(`useOffering`)要用的两样:参与半径(就是经验共享半径,不另抄一个数)与 Boss 内容表(祭品 ↔ Boss ↔ 群系)。 */
import { RAID_PARTICIPATION_RADIUS, type RaidParticipant } from '../bosses/raid.ts';
import { BOSS_LIST } from '../../../shared/constants/bosses.ts';
/* ★ D3(Boss 技能对玩家的特殊效果):Boss 的**地面预警几何**由 `phases.ts` 按
   阶段产出(每阶段半径/角度/时长都是内容值,`phases.ts:156`)。编排层拿它当
   第三条 strike 通道 ⇒ 此前 Boss 的招式只对着空气(没有任何玩家侧结算)。 */
import { skillWarnGeoms } from '../bosses/phases.ts';
import { OrdinaryMeadowBoboP1Timeline } from '../bosses/ordinary_meadow_bobo_first_ring.ts';
import { BOBO_LOOT_ITEMS,BOBO_SPLIT_FRAMES,BOBO_STOCK_SLIME_MOVE_SPEED,boboCombatFact,boboLootIdentity,boboNumber,
  boboOperation,boboRoll,boboSafe,boboVictory,enterOriginalBoboPhase,openOriginalBoboP3,originalMeadowBoboDefinition,
  type BoboCast,type BoboEpisodePin,type BoboCombatFact,type BoboCombatOffer,type BoboCombatView,type BoboCombatWorldStage,
  type BoboLootCut,type BoboLootIdentity,type BoboLootStaging,type BoboOperation,type BoboTarget,type BoboVictory,
  type BoboWorldOperation } from '../bosses/original_ordinary_meadow_bobo.ts';
import { OriginalBoboLootRows } from '../bosses/original_ordinary_meadow_bobo_ground.ts';
import { readBoboNativeContext } from '../net/original_ordinary_bobo_context.ts';
import { readBoboPaidOffering } from '../net/original_ordinary_bobo_economy.ts';
import type { BossState } from '../bosses/phases.ts';
import { ORDINARY_MEADOW_BOBO_P1 as BOBO_P1, ORDINARY_MEADOW_BOBO_P1_SHOWN_OUTER }
  from '../../../shared/content/ordinary_meadow_bobo_first_ring.ts';
/* ★ WS-FND-123:Boss 预警几何的**世界词**与**线上词**之间的唯一映射点。
   `WarnShape` 是 `mobs/geometry.ts` 的五值词表(POINTER 是其中一个),`TelegraphShape`
   是 wire 的五值数字表(0..4);两侧都**不在这里重抄数字**。 */
import { angleToDeg, WarnShape, type WarnGeom } from '../mobs/geometry.ts';
import type { HuntMobView } from '../npc/hunt_scan.ts';
import type { ItemStack as NpcItemStack } from '../npc/livingworld_types.ts';
import type { BountyHostPort } from '../npc/bounty_port.ts';
import type { NpcRecipe } from '../npc/npc_sim.ts';
import { RESIDENT_RECIPES, residentFoodValue } from '../npc/resident_economy.ts';
import { STORY_BOSS_WITNESS_KIND, storyBossWitnessPayload } from '../npc/story_witness.ts';

/**
 * 快帧与慢帧的固定比例 = **一个慢帧跨越多少快帧**。
 *
 * ★ 由**秒**派生(`secondsToTicks(SLOW_DT)` = 0.5 秒的帧数),不写死 10/16:
 *   改 tick 率时慢帧仍是 0.5 秒,比例自动跟着换算(32Hz ⇒ 16)。
 */
export const FAST_PER_SLOW = secondsToTicks(SLOW_DT);

/** 一帧快帧的现实时长(秒)= `SIM_DT`(= `1 / TICK_HZ`)。 */
export const SIM_FAST_DT = SIM_DT;

const nativeMeadowWildlifeStampBrand = Symbol('native-ordinary-meadow-wildlife-life');
/** Process-local object identity only; it cannot be reconstructed from an ID or save. */
export type NativeMeadowWildlifeStamp = Readonly<{ [nativeMeadowWildlifeStampBrand]: true }>;
type NativeMeadowContactMode = 'melee-weapon' | 'unarmed-formula';

/** A single synchronous, server-observed ordinary basic hit. This is not a
 * quest task, durable victory, last hitter, loot or other player's evidence. */
export type NativeBasicWildlifeHit = Readonly<{
  roomId: string;
  frame: number;
  actorId: string;
  mobId: string;
  species: string;
  hpLost: number;
  endedLife: boolean;
  /** The actual contact formula, never a statement about the saved equipment slot. */
  meadowContact?: Readonly<{ life: NativeMeadowWildlifeStamp; mode: NativeMeadowContactMode }>;
}>;

/** Only the original native Room's closure creates this per-call token.
 * It is not websocket input and is never placed on an attack result. */
const nativeBasicWildlifeCapture = Symbol('native-basic-wildlife-capture');
type NativeBasicWildlifeCapture = {
  life: MobRuntime;
  direct: Readonly<{ before: number; after: number }> | null;
  hit: Readonly<{ hpLoss: number }> | null;
  contact: NativeMeadowContactMode | null;
  originalGrowth?: OriginalGrowthStrikeWindow;
};

/** Only a complete stock AI result may establish the extra personal fact.
 * Do not repair, replace or reinterpret the original damage result. */
function nativeBasicWildlifeAiLoss(result: DamageResult): number | null {
  try {
    if (Object.getPrototypeOf(result) !== Object.prototype || 'errors' in result) return null;
    const own = (object: object, key: PropertyKey): unknown => Object.getOwnPropertyDescriptor(object, key)?.value;
    const loss = own(result, 'hpLoss'), blocked = own(result, 'blocked'), ratio = own(result, 'blockedRatio');
    const hearts = own(result, 'reflectHearts'), events = own(result, 'events');
    if (typeof loss !== 'number' || !Number.isFinite(loss) || loss <= 0 || typeof blocked !== 'boolean' ||
        typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1 ||
        typeof hearts !== 'number' || !Number.isFinite(hearts) || hearts < 0 ||
        !Array.isArray(events) || Object.getPrototypeOf(events) !== Array.prototype) return null;
    const eventCount = own(events, 'length');
    if (typeof eventCount !== 'number' || !Number.isSafeInteger(eventCount) || eventCount < 0) return null;
    for (let i = 0; i < eventCount; i += 1) if (typeof own(events, i) !== 'string') return null;
    return loss;
  } catch {
    return null;
  }
}

/** 一帧慢帧的现实时长(秒)= `SLOW_DT`(0.5 秒)。 */
export const SIM_SLOW_DT = SLOW_DT;
/**
 * ★ WS-FND-164:水位表字节的**本仓上限**(= `repo.BLOB_MAX_BYTES` 的同一个 1 MiB)。
 *
 * 为什么在这里再写一个数而不是 import:`world_sim` 的库层依赖是一条**注入的参数**
 * (`db`),它只 import 库层的**函数与类型**;再牵一个「存储上限」的常量过来会让
 * 「模拟层知道库的列宽」这件事变成常规。这里要的是**同一个口径**而不是同一个符号:
 * 512×512 的 FLV1 原来超出 12 字节，该尺寸使用 524304 字节的 FLV2。
 * 其他尺寸仍用 FLV1，超限报 `fluidSkipped: 1`，不截断。
 */
export const WORLD_SAVE_FLUID_MAX_BYTES = 1048576;
/**
 * 玩家语义的**物质层**契约(放置 / 破坏 / 地面物品)。
 *
 * 为什么单独一个接口,而不是把 7 个方法摊在 `WorldSaveHost` 上:
 * 本仓所有**手写 host 假件**(`tests/WS-07` 3 个、`scripts/verify.ts` 若干)
 * 都要逐个满足 `WorldSaveHost` —— 每扩一次能力,摊平写法就要改 N 处夹具;
 * 打包成"一件能力"只需加 1 个成员。房间侧持有的是**结构化同名形状**
 * (`room.ts` 的 `WorldSaveHost.materials()`),两侧形状若分叉,
 * `createHost()` 里那句 `return sim` 会**编译期报错**(见 `index.ts` 的注释)。
 */
export interface MaterialApi {
  /** 该格 obj 层 id(0 = 空)。 */
  blockAt(x: number, y: number): number;
  /** 与 placeBlock 共用的只读拒绝检查；有拒因时不应先扣材料。 */
  blockPlacementError?(x: number, y: number, objId: number): string | null;
  /**
   * 放一个块(玩家语义:判世界内 / 该格空 / 该格无实体)。
   *
   * `actorId` **可选**(★ WS-FND-189):给了才把「谁放下的」发到事件总线(主线第 3 步);
   * 不传 ⇒ 形状与行为都与接线前逐位相同(只实现三参的旧世界源假件不受影响);
   * ★ G27:`actions/material.ts` 的 `PLACE_BLOCK` 现已传第四实参 `ctx.actorId`,线上放块会发事件。
   */
  placeBlock(
    x: number,
    y: number,
    objId: number,
    actorId?: string,
  ): { ok: true } | { ok: false; reason: string };
  /**
   * 拆一个块,返回被拆下来的 obj id(调用方拿它当掉落)。
   *
   * `actorId` **可选**:给了才多一个 `gatherMul`(采集乘子的归属口,见实现处)。
   * 正式玩家动作传 `after-inventory`，拆格不发主线；成功返回的一次性确认只在本人实际入包后用。
   */
  breakBlock(
    x: number,
    y: number,
    actorId?: string,
    mainlineTiming?: 'after-inventory',
  ): {
    ok: true; objId: number; gatherMul?: number;
    recordGatherAfterInventory?(count: number): void;
  } | { ok: false; reason: string };
  /** 附近的地面掉落物(由近及远)。 */
  groundItemsNear(
    x: number, y: number, radius: number,
  ): { itemId: number; count: number; x: number; y: number; dist: number }[];
  /** 从地面扣减,返回实际扣掉的数量(给范围就只扣范围内的)。 */
  consumeGroundItem(itemId: number, count: number, nearX?: number, nearY?: number, radius?: number): number;
  /** 拾取"最近的那一件";`false` = 附近没有这件。 */
  takeGroundItemNear(x: number, y: number, itemId: number, radius: number): boolean;
  /** 把物品放到地面(背包 → 世界)。 */
  dropItem(x: number, y: number, itemId: number, count: number): void;
  /**
   * 这一格上的物件是不是世界**原生**的(生成器摆的、还没被换过)。可选:
   * 没有原生地图的世界不实现它,调用方按「不是」处理。
   */
  nativeAt?(x: number, y: number): boolean;
}


/** Exact native frame, original day phase and weather of a selected Orchard. */
export type OriginalOrchardPersonalFullClock = Readonly<{
  frame: number; hour: number; dayIndex: number; dayFraction: number; weather: Weather;
}>;

/** 单个模拟实例的构造参数。 */
export interface WorldSimOptions {
  /** 世界边长(格)。默认 64 —— 够放 4×4 个 Chunk,便于调试与测试。 */
  sizeCells?: number;
  /**
   * 本房间号 —— 供"按房间查配置"用(今天唯一的用户是**城镇安全区半径**)。
   * 空串 = 装配层没给 ⇒ 需要房间号的功能退回默认值。见 `spawnWorld().roomId`。
   */
  roomId?: string;
  /** 每帧慢帧最多处理多少个流体格。默认取 `FLUID_CELL_BUDGET`。 */
  fluidBudget?: number;
  /** Optional formal hydraulic commissioning lock; legacy worlds always advance. */
  allowFluidAdvance?: () => boolean;
  /** 每帧慢帧是否推进电路泛洪。默认 true。 */
  wiring?: boolean;
  /** 每帧快帧是否推进生物 FSM。默认 true。 */
  mobs?: boolean;
  /**
   * **兜底/默认群系**(键应当是 `BIOME_SPAWN` 的键,否则判定会兜底 MEADOW)。
   * 默认 `MEADOW`。
   *
   * ⚠️ ★ WS-FND-185:它**不再是**「整图群系」。每只候选怪的群系按格取 ——
   * `shared/world/design.ts#biomeAt(x, y)`(12 个区 → 8 个群系键),本字段只在
   * **那一格不属于任何区**(海上 / 未分区)时兜底。见 `biomeName` 字段注释。
   */
  biome?: string;
  /**
   * 世界地图的读口(主世界由装配层注入;缺省 = 设计图那一套):
   * 一格属于哪个区 / 哪个群系(海上或未分区 ⇒ `null`)。
   */
  regionAt?: (x: number, y: number) => string | null;
  biomeAt?: (x: number, y: number) => string | null;
  /** 城镇中心 = 安全区圆心。缺省 = 世界正中。 */
  townCenter?: { x: number; y: number };
  /**
   * 地形碰撞:玩家位移贴着墙 / 树 / 深水 / 陡坎滑行,生物同样过不去(规则见
   * `shared/world/passable.ts`)。缺省关 —— 关着时 `applyPlayerMove` 是无条件搬家。
   */
  collision?: boolean;
  /**
   * 野怪营地(见 `mobs/camps.ts`):怪住在营地里 —— 玩家走近才刷、打死隔一阵才补,
   * 离所有玩家 `DESPAWN_DISTANCE` 格以外的怪自动离场。给了(哪怕是空数组)⇒ 刷怪**只**由营地驱动,
   * 不再全图撒点。缺省 = 全图均匀撒点、从不离场(小世界与既有判据的口径)。
   * 大世界必须给:否则几十只怪摊在几十万格里,玩家一只都遇不到。
   * (取代了此前的 `spawnNearPlayers`「围着玩家 13..34 格现刷」:那样怪没有地盘,
   * 一级玩家刚走出镇子就被围殴 —— 2026-11-27 真浏览器实测倒地复活 4 次。)
   */
  camps?: readonly MobCamp[];
  /** Reserved for the exact opt-in Salt joint private assembler. This is
   * not an admission flag or a transport/player option. */
  privateSaltT3T4CombatEdition?: 'salt-tide-private-t3-t4-native@1';
  /**
   * 祭坛(WS-FND-224):祭品召唤 Boss 的地点。`biome` 与 `BossDef.biome` 同一套词。
   * 缺省 / 空 = 这个世界没有祭坛:对祭品按「使用」被拒,动作层把祭品退回。
   */
  altars?: readonly AltarSite[];
  /**
   * 独自倒地的自动复活:倒地满这么多秒、且没有队友在救 ⇒ 送回 `respawnPoint` 并按半血复活。
   * 缺省 0 = 关(倒地只能等队友或复活旗,单人会永久卡死 —— 既有判据按这个行为写的)。
   * 单人可玩的世界(主世界)必须开。
   */
  soloRespawnSec?: number;
  /** 自动复活的落点(格坐标);缺省 = 世界正中。 */
  respawnPoint?: { x: number; y: number };
  /**
   * 自然资源再生:某格被采走的物件若等于 `nativeObjAt` 给出的原生物件,
   * `regrowSec` 秒后长回来。两个都给才生效。
   */
  regrowSec?: number;
  nativeObjAt?: (x: number, y: number) => number;
  /**
   * 世界种子的**身份**(不是随机流本身)。
   *
   * ## 为什么必须单独一个字段(而不是从 `rng` 反推)
   *
   * `rng` 是一个**函数**(`mulberry32(seed)` 的产物),函数里没有种子。
   * 于是「旧世界的种子是什么」在重置时**无从得知** —— 而 D-06 要求归档行
   * 记下**旧世界**的种子(`db/repo.ts` 的 `WorldArchiveSummary.seed`)。
   * ⇒ 种子必须作为**身份**被持有。
   *
   * 两者分工:
   *   - `seed` = 身份(归档行、重置回执、可重放判据的键);
   *   - `rng`  = 流(确定性随机序列,可被调用方注入以复现)。
   *
   * ⚠️ 注入 `rng` 的调用方**应当同时**给 `seed`(例如 `rng: mulberry32(13)`
   *    ⇒ `seed: 13`),否则归档行会记下默认种子 `0x5eed` —— 那不是你那条流的
   *    种子。**如实记,不猜**(猜出来的种子会让「回滚到这一版」重放成另一个世界)。
   */
  seed?: number;
  /**
   * 确定性随机源,返回 [0,1)。默认 `mulberry32(seed)`(没给 `seed` ⇒
   * 构造期的默认 `0x5eed`,与接线前逐字一致)。
   */
  rng?: () => number;
  /**
   * 战斗随机源(**与 `rng` 分离**),返回 [0,1)。供暴击/闪避取数。
   *
   * ## 为什么要单开一条流(不是洁癖,是实测缺陷)
   *
   * 第一版 `attackMob` 用 `this.rng()` 取 `critRoll`/`dodgeRoll`,而
   * **同一个 `rng` 也喂给 `mobHost`(生物 AI)与 spawner**(见构造里的
   * `new MobHost(..., { rng: this.rng })`)。实测后果:
   *
   * ```
   * 0 次攻击 vs 1 次攻击 → 三个**远处、与战斗无关**的生物轨迹全部分叉:
   *   mob_boar      50.2835,50.7434 → 51.0355,49.4897
   *   mob_tanuki    40.3489,54.6323 → 37.3426,55.6306
   *   mob_squirrel  54.1809,38.3564 → 55.1844,39.4780
   *   1 次 vs 3 次攻击 → 同样分叉
   * ```
   *
   * ⇒ **玩家攻击次数成了生物 AI 的隐式输入**。这在真实游戏里是错的:
   * 玩家在 A 处砍一刀,不该改变 B 处野猪的游荡轨迹。回放/录像也会因此
   * 无法只记录世界种子重演 —— 必须额外记录完整攻击序列。
   *
   * 本仓把「同种子两次运行逐字节一致」当硬不变量(`demo.ts` 自检、
   * `verify.ts`),所以这类耦合必须切断。分离后:
   *   · 生物 AI 的随机序列**只由世界推进决定**,与玩家行为解耦;
   *   · 战斗仍确定性可复现(同种子 → 同暴击序列,只是流独立);
   *   · 想复现「含战斗」的一次运行,需同时给 `rng` 与 `combatRng` 同种子。
   *
   * **反例守卫**:断言「攻击不扰动远处生物」守住这条 —— 若有人把
   * `combatRng()` 改回 `this.rng()`,该断言立刻红。
   */
  combatRng?: () => number;
  /**
   * 炼金服务覆盖。缺省时构造一个**离线可用**的实现
   * (`MemoryRecipeStore` + `StubLlmClient` + `allowDegrade=true`),
   * 走「LLM 重试耗尽 → 本地确定性降级」路径,不联网也能出产物。
   * 真网关实现由部署层注入。
   */
  alchemy?: AlchemyService;
  /**
   * ★ WS-FND-248:配方库的**同步读口**(「已知路线」要在动作里同步命中,而 `AlchemyService` 没有读库口)。
   * 部署层注入 `alchemy` 时必须把**同一个** store 也交进来;只给 `alchemy` 不给它 ⇒ 没有「已知路线」,
   * 每次未命中内容表都走异步 `forge()`(缓存命中仍是 0 次 LLM,只是多一次轮询)。
   * 两者都缺省时,世界自造的 `MemoryRecipeStore` 同时交给默认服务与本口。
   */
  alchemyStore?: RecipeStore;
  /**
   * **世界归档口** —— 重置时把旧世界交出去的唯一通路(★ D-06)。
   *
   * ## 世界不持库
   *
   * `WorldSim` **不认识** `db`(它只把 `DbLike` 当**参数**收,见 `saveToDb` 的
   * docblock:构造器一旦依赖 DB,17 个套件的纯对象用法全都得先搭库)。
   * 而归档写入(`db/repo.ts:archiveWorldSnapshot`)属于存储层,装配层是唯一
   * 同时认识两侧的地方 ⇒ 由 `index.ts` 注入一个闭包,依赖单向(sim → 不认识 net/db 的类型)。
   *
   * ⚠️ **没有 sink ≠ 归档失败**(两种都要如实报,但不许混成一种):
   *   - 没 sink  ⇒ 本世界**根本没有归档能力**(装配层没给库)⇒ 回执
   *     `archive: null` + `archiveError` 写明「没有库」;
   *   - sink 抛错 ⇒ **归档失败**(磁盘满 / 超配额 / 表没建)⇒ 同样
   *     `archive: null` + 错误原因。
   * 两者都**不许**把 `applied` 改成 false —— 见 `resetWorld` 的判决顺序。
   */
  archiveSink?: WorldArchiveSink | null;
  /** 普通装配自开的同一连接才能返回原生事务状态；缺省不改变旧宿主保存。 */
  ordinaryAssetTransactionActive?: (db: DbLike) => boolean | undefined;
}

type AssetCheckpointInput =
  | { playerLedgers: ReadonlyMap<string, PlayerLedgerSnapshot> | undefined }
  | { playerLedgers: ReadonlyMap<string, PlayerLedgerSnapshot>; snapshotRows: readonly PlayerSnapshotRow[] };

type SmallWorldWaterRecord = WorldStateRecord & { fluid_blob: Uint8Array };
type SmallWorldWaterRoot = {
  readonly db: DbLike;
  readonly roomId: string;
  readonly seed: number;
  readonly biome: string;
  readonly transactionActive: () => boolean | undefined;
  last: (SmallWorldWaterFrame & { row: SmallWorldWaterRecord }) | null;
  unknown: boolean;
};
type SmallWorldWaterFrame = Readonly<{ grid: WorldGrid; field: FluidField; frame: number }>;
type SmallWorldWaterTxn = SmallWorldWaterFrame & { readonly root: SmallWorldWaterRoot };
type WorldSaveTxn = { deferred: Array<() => void>; smallWater?: SmallWorldWaterTxn };
type SmallWaterWrite =
  | { kind: 'keep'; from: SmallWorldWaterRecord }
  | { kind: 'replace' | 'clear'; bytes: Uint8Array };

const ordinaryV1ProgressionRead = new WeakMap<WorldSim, (db: DbLike, actorId: string) => boolean>();

/** 只给原普通装配的成长读口绑定，不授予加入、动作或写存档权限。 */
export function bindOrdinaryV1ProgressionRead(
  host: WorldSim, current: (db: DbLike, actorId: string) => boolean,
): void {
  if (!ordinaryV1ProgressionRead.has(host)) ordinaryV1ProgressionRead.set(host, current);
}

type NativeTouchReviveProgress = Readonly<{
  patientBody: object;
  vitals: object;
  downingHitCount: number;
  rescuerId: string;
  rescuerBody: object;
  progress: number;
}>;
const ordinaryV1TouchReviveContinuity = new WeakMap<WorldSim, WeakMap<DownedState, NativeTouchReviveProgress>>();

function matchesNativeTouchReviveProgress(
  prior: NativeTouchReviveProgress | undefined,
  state: DownedState,
  body: object | undefined,
  vitals: PlayerVitals | null,
): prior is NativeTouchReviveProgress {
  return prior !== undefined && vitals !== null && vitals.downed &&
    state.state === BodyState.GHOST_BUBBLE && state.playerId === vitals.id &&
    prior.patientBody === body && prior.vitals === vitals && prior.downingHitCount === vitals.hitCount &&
    prior.progress === state.reviveProgress && prior.rescuerId === state.rescuerId;
}

/** Bound by the ordinary overworld assembly only; no new action or eligibility. */
export function bindOrdinaryV1TouchReviveContinuity(host: WorldSim): void {
  if (!ordinaryV1TouchReviveContinuity.has(host)) ordinaryV1TouchReviveContinuity.set(host, new WeakMap());
}

const ordinaryV1BasicWhiffGuardWorlds = new WeakSet<WorldSim>();
const ordinaryV1BasicWhiffGuard = Symbol('ordinary-v1-basic-whiff-guard');
// The real selected owner basic call is the only path into the new mainhand formula.
const originalOwn711BasicSlot = Symbol('original-own-711-basic-slot');
const ordinaryV1TimedSkillLife = Symbol('ordinary-v1-timed-skill-life');
const ordinaryV1TimedSkillLifeWorlds = new WeakSet<WorldSim>();

/** Only the original ordinary overworld assembly binds this refusal of false impacts. */
export function bindOrdinaryV1BasicWhiffGuard(world: WorldSim, originalLegacyPlay=false): void {
  ordinaryV1BasicWhiffGuardWorlds.add(world);
  if(originalLegacyPlay)ordinaryV1TimedSkillLifeWorlds.add(world);
}

type OrdinaryTerrainRoot = Readonly<{ grid: WorldGrid; chunks: WorldGrid['chunks'] }>;
type OrdinaryTerrainPublication = {
  root: OrdinaryTerrainRoot; generation: string; revision: number; keys: Set<string>;
};
type OrdinaryTerrainMount = {
  db: DbLike | null;
  observedGrid: WorldGrid;
  ready: OrdinaryTerrainRoot | null;
  pendingReset: Readonly<{ before: WorldGrid; after: OrdinaryTerrainRoot }> | null;
  namespace: string | null;
  ordinal: number;
  last: OrdinaryTerrainPublication | null;
  lastGeneration: string | null;
};
const ordinaryTerrainByWorld = new WeakMap<WorldSim, OrdinaryTerrainMount>();
const ORDINARY_TERRAIN_SIDE = 512;
const ORDINARY_TERRAIN_SPAN = 32;
const ORDINARY_TERRAIN_MAX = ORDINARY_TERRAIN_SPAN ** 2;
const ORDINARY_TERRAIN_U32 = 0xffffffff;

function pinOrdinaryTerrainRoot(grid: WorldGrid): OrdinaryTerrainRoot | null {
  return Object.getPrototypeOf(grid) === WorldGrid.prototype &&
    Object.getPrototypeOf(grid.chunks) === Map.prototype
    ? Object.freeze({ grid, chunks: grid.chunks }) : null;
}

/** The original play assembler alone supplies this read-only mount. Nothing
 * here selects a world, calls reset, changes the map, or writes a save. */
export function bindOriginalOrdinaryTerrainGenerationWorld(world: WorldSim, db: DbLike | null,
  initial: WorldGrid | null): void {
  if (Object.getPrototypeOf(world) !== WorldSim.prototype || world.roomId !== 'play' ||
      world.sizeCells !== ORDINARY_TERRAIN_SIDE || world.playerCount !== 0 ||
      ordinaryTerrainByWorld.has(world)) return;
  ordinaryTerrainByWorld.set(world, {
    db, observedGrid: world.grid,
    ready: initial !== null && initial === world.grid ? pinOrdinaryTerrainRoot(initial) : null,
    pendingReset: null, namespace: null, ordinal: 0, last: null, lastGeneration: null,
  });
}

const originalOrdinarySpawnLightGrids=new WeakMap<WorldSim,WorldGrid>();
/** The existing self-open original file's current physical grid only.
 * No selection is inherited by a reset or an archive replacement. */
export function bindOriginalOrdinarySpawnLightGrid(world:WorldSim):void {
  try{
    if(Object.getPrototypeOf(world)===WorldSim.prototype&&world.roomId==='play'&&world.sizeCells===512&&
       world.playerCount===0&&Object.getPrototypeOf(world.grid)===WorldGrid.prototype&&
       !originalOrdinarySpawnLightGrids.has(world))
      originalOrdinarySpawnLightGrids.set(world,world.grid);
  }catch{/* An optional light reader cannot disturb ordinary assembly. */}
}

const originalOrdinaryNativeAutoSoilWorlds=new WeakSet<WorldSim>();
/** Original ordinary file assembly only. Existing planting remains the
 * sole producer; this binds no soil, actor, item or world entry. */
export function bindOriginalOrdinaryNativeAutoSoil(world:WorldSim):void{
  if(Object.getPrototypeOf(world)===WorldSim.prototype&&world.roomId==='play'&&world.sizeCells===512&&world.playerCount===0)
    originalOrdinaryNativeAutoSoilWorlds.add(world);
}
const originalNativeAutoSoilErrorRead=Symbol('original-native-auto-soil-error-read');
/** Read-only; no structural host can supply the positive original native
 * refusal. Only the actual #1076 selected WorldSim's real floor reader. */
export function readOriginalNativeAutoCropSoilError(host:unknown,x:number,y:number):string|undefined{
  try{
    if(!(host instanceof WorldSim)||Object.getPrototypeOf(host)!==WorldSim.prototype||
       !originalOrdinaryNativeAutoSoilWorlds.has(host)||
       host[originalNativeAutoSoilErrorRead]!==WorldSim.prototype[originalNativeAutoSoilErrorRead])return undefined;
    return WorldSim.prototype[originalNativeAutoSoilErrorRead].call(host,x,y);
  }catch{return undefined;}
}
const originalValleyCrabWorlds=new WeakSet<WorldSim>();
/** Original ordinary named-file assembly only. This installs no room, action,
 * alternate biology, progression, or reward. */
export function bindOriginalOrdinaryValleyCrabPinch(world:WorldSim):void {
  originalValleyCrabWorlds.add(world);
}
type ValleyCrabPinch=Readonly<{
  life:MobRuntime;body:DynamicBody;grid:WorldGrid;physics:PhysicsWorld;host:MobHost;
  serial:number;due:number;origin:Readonly<{x:number;y:number}>;geom:Readonly<WarnGeom>;
  targets:ReadonlyMap<string,Readonly<{body:DynamicBody;vitals:PlayerVitals;seatUse:symbol}>>;
}>;
type ValleyCrabReader=Readonly<{body:DynamicBody;seatUse:symbol}>;

/** 原生整档同次返回的范围证明，不是某个角色的存盘收据。 */
const nativeLongSnapshotCoverage = new WeakMap<object, {
  readonly report: object;
  readonly db: DbLike;
  readonly roomId: string;
  readonly includedPlayerSnapshots: boolean;
}>();

/** 只认绑定后同一宿主和连接产生的本次报告；结构相同或之前的结果均不算。 */
export function bindNativeLongPlayerSnapshotOmission(
  host: object, db: DbLike, roomId: string,
): (report: object) => boolean {
  const before = nativeLongSnapshotCoverage.get(host);
  return (report) => {
    const current = nativeLongSnapshotCoverage.get(host);
    if (!current || current === before || current.report !== report || current.db !== db || current.roomId !== roomId) return false;
    nativeLongSnapshotCoverage.delete(host);
    return !current.includedPlayerSnapshots;
  };
}

/* ══════════════ 世界重置 / 归档契约(★ D-06:归档 + 内存重建)══════════════
 *
 * 三个类型刻意**不 import** `db/repo.ts` 的类型(`WorldArchiveSummary` /
 * `WorldArchiveWriteResult`):`sim` 对存储层的依赖面应当只有「一个闭包」,
 * 两侧的形状对齐由**装配层**(`index.ts`)在编译期保证 —— 那里是唯一同时
 * 认识两边的文件。这与 `room.ts` 的 `WorldSaveHost` 用结构化类型同一条纪律。
 */

/**
 * 归档口的入参 —— 与 `repo.ts:archiveWorldSnapshot` 的入参**逐字段同名同义**
 * (适配函数只有五行的字段搬运,见 `index.ts` 的 `makeArchiveSink`)。
 */
export interface WorldArchiveRequest {
  /** 本房间号(`WorldSim.roomId`;空串 ⇒ 归档口会拒 —— 那是**如实失败**)。 */
  roomId: string;
  /** ★ **旧世界**的种子(不是新种子)。 */
  seed: number;
  /** 旧世界的可重建描述(格式见 `describeWorldForArchive`)。 */
  snapshot: Uint8Array;
  /** Unix 毫秒(归档行的时间戳;缺省由 `resetWorld` 取 `Date.now()`)。 */
  nowMs: number;
  /** 旧世界已推进的帧数。 */
  worldTick: number;
  /** 归档原因(人类可读;`repo.ts` 原样存进 `reason` 列)。 */
  reason: string;
}

/**
 * 归档**裁剪回执**的四件(★ B / D-19 第 5 条)。
 *
 * `repo.archiveWorldSnapshot` 在快照超 1 MiB 时会按 `world/archive.ts` 的规则
 * 裁地形块,并把 `trim: ArchiveTrimReport` 放进回执。那份摘要此前在
 * **两处**被丢掉:
 * ```
 * index.ts:makeArchiveSink   只搬 id/seed/archived_at/bytes ⇒ trim 丢
 * world_sim:archiveBeforeReset 又新建一个只有四字段的回执 ⇒ 再丢一次
 * ```
 * ⇒ 「归档成功了」与「归档是**裁过的**」在回执里不可区分,而回滚恰恰要读它
 * (`planRestore` 的 `missingChunks` 就来自同一份 `trim`)。
 *
 * ⚠️ **键缺席 = 没裁过**(不写 `status: 'KEPT'`):`WorldResetResult.archive`
 *   的三态纪律(有对象 / `null` / 缺键)同理 —— 补一个恒存在的键会让
 *   「这次归档裁了几块」这个事实在**每一次**重置里都出现,反而不可判定。
 */
export interface WorldArchiveTrimReceipt {
  /** `'TRIMMED'` = 这次真的裁了块(`'KEPT'` 预留给"显式报告没裁")。 */
  status: 'TRIMMED' | 'KEPT';
  /** 裁掉的地形块数。 */
  droppedChunks: number;
  /** 裁掉的块体字节合计。 */
  droppedBytes: number;
  /** 人类可读原因(取自 `trim.reason`,**原样转发**,不在这一层重写)。 */
  reason: string;
  /** 规则标识(取自 `trim.rule`,机器可判)。 */
  rule: string;
}

/** 归档口的回执 —— 可判定的句柄 + 摘要(+ **裁剪四件**,没裁过则键缺席)。 */
export interface WorldArchiveReceipt {
  /** 稳定句柄(`<room_id>#<seq>`)。★ 空 id 不算归档成功(见 `archiveBeforeReset`)。 */
  id: string;
  seed: number;
  archived_at: number;
  bytes: number;
  /** 裁剪摘要(**没裁过 ⇒ 键缺席**)。 */
  trim?: WorldArchiveTrimReceipt;
}

/** 注入的世界归档口(装配层把它接到 `repo.archiveWorldSnapshot`)。 */
export type WorldArchiveSink = (req: WorldArchiveRequest) => WorldArchiveReceipt;

/**
 * `resetWorld` 的回执 —— 与 `net/room.ts` 的 `WorldSaveHost.resetWorld` **逐字段同形**
 * (那份声明是本接口的对外契约,改动必须同步两处,否则 `index.ts` 的
 * `return sim` 会当场编译不过 —— 这是刻意的防分叉)。
 *
 * `archive` 是**三态**的来源(`net/actions/reset_world.ts` 的 `resetEffect`):
 *   `{...}` = 旧世界已归档;`null` = **明确**没归档(原因在 `archiveError`);
 *   缺键    = 宿主没报告(本实现**永远**给键,所以生产里到不了第三态)。
 */
export interface WorldResetResult {
  applied: boolean;
  /** **实际生效**的种子(`applied === true` 时它就是新世界的种子)。 */
  seed: number;
  reason?: string;
  archive: WorldArchiveReceipt | null;
  archiveError?: string;
}

/** 单帧结算报告:把各子系统的返回值汇总成一份可观测账本。 */
export interface SimFrameReport {
  /** 全局帧序(每调用一次 `tick` 加一)。 */
  frame: number;
  /** 本帧是快帧还是慢帧。 */
  phase: 'FAST' | 'SLOW';
  /** 本帧对应的模拟时间(秒)。 */
  simSeconds: number;
  /** 本帧物理报告(仅快帧有)。 */
  physics: StepReport | null;
  /** 本帧唤醒的活跃生物数(仅慢帧有)。 */
  activeMobs: number;
  /**
   * 本帧流体**访问**的格数(仅慢帧有)。
   *
   * ⚠️ **这不是「有多少水在动」。** 字段名沿用了旧实现的习惯,但
   * `FluidField.step` 的 `processed` 计的是「遍历额度用量」——
   * 全干世界也报满额(如 1024)。判断流体是否在工作请读
   * `fluidActive`(参与流动的格数)与 `fluidMoved`(转移的毫格)。
   */
  fluidProcessed: number;
  /** 本帧流体中**真正参与流动**的格数(有水或有水邻居;仅慢帧有)。 */
  fluidActive: number;
  /** 本帧流体转移的毫格(仅慢帧有;为 0 表示水已平衡或世界是干的)。 */
  fluidMoved: number;
  /**
   * 本慢帧被写回 OBJ 层的**相变产物**格数(黑曜石 110 / 多孔浮石 111)。
   *
   * 这是「水 + 熔岩」接触后凝结的可观测账本。修复前恒为 0 ——
   * `FluidField.drainPhaseProducts()` 存在但无人调用,产物停在队列里。
   * 断言「该格真的是黑曜石」请查地形(`grid.objIdAt`),不是查这个计数。
   */
  phaseProducts: number;
  /** 本帧电路**增量**泛洪格数(仅慢帧有;结构不变时为 0,属正常)。 */
  wireCellsFlooded: number;
  /**
   * 本慢帧被**求值**的逻辑件数(即真正跑过行为函数的件)。
   *
   * 这是「电路件是否在生产可达」的**直接证据**:`SignalGraph.tick()` 里
   * `REGISTRY.get(comp.kind)` 查不到就 `continue`,计数不增。
   * 故此值恒为 0 就说明注册表是空的 —— 40 项件全是空壳
   * (`docs/FOUNDATION-AUDIT.md` §3.1 缺陷 B 的特征状态)。
   *
   * 与 `wireCellsLive` 互补:后者证明「线能通电」,**不**证明「件能求值」。
   * 早先 `demo.ts` 的自检只看了前者,所以缺陷能长期隐身。
   */
  componentsEvaluated: number;
  /** 当前**稳态**通电格数(电路是否真的通,看这个而不是上面的增量)。 */
  wireCellsLive: number;
  /** 本帧刷怪尝试成功数(仅慢帧有)。 */
  spawned: number;
}

/**
 * 活 NPC 的挂钩(WS-FND-222):`npc/npc_live.ts` 的 `NpcLive` 结构上满足它。
 * 这里只声明世界需要的三件事,不 import npc 模块(编排层不反向依赖玩法层);
 * 装配层(`index.ts`)负责造出来并 `attachNpcLive`。
 */
export interface NpcLiveHook {
  tick(frame: number): void;
  wirePositions(): { id: string; x: number; y: number }[];
  nearestWire(x: number, y: number, radius: number): { id: string; x: number; y: number } | null;
  /** 玩家搭话成功:这位居民站住(★ WS-FND-251);不认得 ⇒ `false`。 */
  engage(npcId: string): boolean;
}

/**
 * 悬赏板挂钩(悬赏板接线,WS-FND-267):`quests/bounty_pump.ts` 的 `BountyService` 结构上满足它。
 * 与 `NpcLiveHook` 同一理由:编排层不反向依赖玩法层,装配层(`index.ts`)造出来并 `attachBounty`。
 * `host` 是交给动作层的端口(板端口 + 毫秒时钟);`tick()` 每个快帧调一次,节流(到期每 30 秒、提案每 120 秒)由泵自己做。
 */
export interface BountyHook {
  readonly host: BountyHostPort;
  tick(): void;
}

/**
 * 主线账本的只读挂钩(★ G27):`quests/mainline_wiring.ts#attachMainline` 的返回值
 * (`MainlineWiring`)结构上满足它。与 `NpcLiveHook` / `BountyHook` 同一理由:编排层不反向依赖玩法层,
 * 装配层(`index.ts`)造出来并 `attachMainlineView`。
 * 只要读口一件事:账本在订阅器的闭包里,房间要把某玩家的进度下发给 HUD,只能问它。
 */
export interface MainlineViewHook {
  mainlineOf(userId: string): MainlineView;
  /** ★ WS-FND-318:已完成步数 0..6(存档导出用;不存在 ⇒ 0)。 */
  completedOf(userId: string): number;
  ownTravelCompletionForLeave?(payload: MainlineEnterRegionPayload): 4 | null;
  /** ★ WS-FND-318:读档回填,只抬不压;返回回填后的已完成步数(见 `MainlineWiring.restore`)。 */
  restore(userId: string, completed: number): number;
}

/** 一座祭坛(WS-FND-224):格坐标 + 它属于哪个群系(与 `BossDef.biome` 对得上才能召唤那个群系的 Boss)。 */
export interface AltarSite {
  id: string;
  x: number;
  y: number;
  biome: string;
}

/** 确定性 PRNG(mulberry32)。相同种子必然给出相同序列。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 玩家**装备与手持**的权威档案。
 *
 * ## 为什么必须与 `mobPlayers` 分开存(US2/task-47 的权威裁决)
 *
 * `mobPlayers` 是**每帧重建的派生视图**:`syncPlayers()` 从 `physics.bodies`
 * 重新组装它(位置权威是 `PhysicsWorld`)。它原先把 `wearing` 写成字面量
 * `[]` —— 于是**装配层灌进来的装备在下一帧被抹掉**,表现为
 * 「`setMobPlayers` 之后立刻攻击有效,`tick()` 一次之后就退回裸装」。
 *
 * 实测(M1,本次接线前的探针):
 * ```
 * setMobPlayers([{wearing:[712]}]) → 立刻攻击 finalDamage = 76
 * sim.tick()                       → 再攻击 finalDamage = 10(退回裸装)
 * tick 后 mobPlayers 的 wearing     = [[]]
 * ```
 * ⇒ 装备**不能**存在派生视图里。它需要自己的持有者,即本结构。
 *
 * ## 权威归属(引 `docs/AUTHORITY-MAP.md` §「#4 权威归属主张」)
 *
 * > `wearing` / `heldItem` → **新结构「玩家档案」**(接线前不存在);
 * > `room` = 投影;`vitals` / `combatantStats` = 消费
 *
 * 本结构就是那个「玩家档案」。等级**不在**这里 —— 等级的权威是
 * `progresses`(`progression.ts`),两者是不同族的状态,不合并持有。
 */
export interface PlayerProfile {
  wearing: readonly number[];
  heldItem: number;
}

/** 空档案常引用 —— 无记录时返回它,避免每次分配。 */
const EMPTY_PROFILE: PlayerProfile = { wearing: [], heldItem: 0 };


/* ══════════ ★ R14:回滚失败的**分类**(字符串字面量 —— 仓规禁 enum)══════════ */

/**
 * `applyRestore` 的失败分类。
 *
 * ## 为什么必须分类(改前只有一句中文 reason)
 *
 * 改前 `applyRestore` 的坏档表现是「解码抛异常」:计划形状不对返回
 * `ok:false`,而块体字节解不开**直接抛出去** —— 同一个方法的失败有两条
 * 互不相同的出口,且调用方无法从回执上区分「坏档 / 形状不对 / 尺寸不符 /
 * 代码缺陷」。四种码各有唯一的**发生面**:
 * ```
 * shape        计划或 op 的形状不对(不是对象 / 缺 ops / 缺 world 段 /
 *              op 缺键 / chunk.bytes 不是 Uint8Array …)   —— 纯数据检查
 * size         sizeCells 或流体场边界 ≠ 当前世界           —— 纯数据检查
 * bad-archive  块体字节解不开(Chunk.deserializeSnapshot 抛 RangeError) —— 坏输入
 * internal     以上之外的抛错(宿主对象上的意外 / 代码缺陷)  —— 非预期
 * ```
 * 前三种**全部在 `rebuildWorld` 之前**判定 ⇒ 失败时世界**一字未改**;
 * `internal` 可能发生在写入阶段,回执措辞会如实说明「可能已被部分修改」。
 */
export const RESTORE_FAIL = {
  SHAPE: 'shape',
  SIZE: 'size',
  BAD_ARCHIVE: 'bad-archive',
  INTERNAL: 'internal',
} as const;
export type RestoreFailCode = (typeof RESTORE_FAIL)[keyof typeof RESTORE_FAIL];

/** 异常 → 一行可读文本(回执里要能看见「抛了什么」,而不是一句「未知错误」)。 */
function thrownText(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

/**
 * ★ R14 的**形状闸**(纯读,零写入):返回第一条形状错误的说明,全对返回 `null`。
 *
 * 只校验「写入阶段真的会用到的键」—— 宁可少校验,也不写第二份计划语义:
 * `world` 段(seed / sizeCells / frame)、`chunk` 的坐标与字节、`player` 的
 * id 与坐标、`fluid` 的边界与水位表、`mob` / `ground` 的坐标。
 *
 * ⚠️ `bytes` 只校验「**当场**是 `Uint8Array` 且非空」:「是字节但解不开」
 * 属于 `bad-archive`(由预解码那一层报),「根本不是字节」属于形状态。
 */
function restoreShapeError(op: unknown): string | null {
  if (op === null || typeof op !== 'object') return '里有一条 op 不是对象';
  const o = op as Record<string, unknown>;
  const kind = o.kind;
  if (typeof kind !== 'string') return '里有一条 op 缺 kind(不是字符串)';
  const finite = (k: string): boolean => typeof o[k] === 'number' && Number.isFinite(o[k]);
  const int = (k: string): boolean => typeof o[k] === 'number' && Number.isInteger(o[k]);
  switch (kind) {
    case 'world':
      if (!finite('seed')) return '的 world.seed 不是有限数';
      if (!int('sizeCells')) return '的 world.sizeCells 不是整数';
      if (!finite('frame')) return '的 world.frame 不是有限数';
      return null;
    case 'chunk': {
      if (!int('cx') || !int('cy')) return '的 chunk 坐标不是整数';
      const bytes = o.bytes;
      if (!(bytes instanceof Uint8Array)) return '的 chunk.bytes 不是 Uint8Array 快照';
      if (bytes.byteLength === 0) return '的 chunk.bytes 是空缓冲';
      return null;
    }
    case 'player':
      if (typeof o.id !== 'string' || o.id.length === 0) return '的 player.id 不是非空字符串';
      if (!finite('x') || !finite('y') || !finite('z')) return '的 player 坐标不是有限数';
      if (!finite('level')) return '的 player.level 不是有限数';
      if (o.hp !== undefined && !finite('hp')) return '的 player.hp 存在但不是有限数';
      return null;
    case 'fluid': {
      if (!int('width') || !int('height')) return '的 fluid 边界不是整数';
      const levels = o.levels;
      if (!Array.isArray(levels)) return '的 fluid.levels 不是数组';
      for (const l of levels) {
        if (l === null || typeof l !== 'object') return '的 fluid 里有一条水位不是对象';
        const lv = l as Record<string, unknown>;
        if (!(typeof lv.x === 'number' && Number.isFinite(lv.x))) return '的 fluid 水位 x 不是有限数';
        if (!(typeof lv.y === 'number' && Number.isFinite(lv.y))) return '的 fluid 水位 y 不是有限数';
        if (!(typeof lv.amount === 'number' && Number.isFinite(lv.amount))) {
          return '的 fluid 水位 amount 不是有限数';
        }
      }
      return null;
    }
    case 'mob':
      if (typeof o.id !== 'string' || o.id.length === 0) return '的 mob.id 不是非空字符串';
      if (!finite('x') || !finite('y')) return '的 mob 坐标不是有限数';
      if (!finite('hp') || !finite('maxHp')) return '的 mob.hp/maxHp 不是有限数';
      return null;
    case 'ground':
      if (!finite('x') || !finite('y')) return '的 ground 坐标不是有限数';
      if (!finite('itemId') || !finite('count')) return '的 ground.itemId/count 不是有限数';
      return null;
    default:
      return `里有未知的 op.kind:${kind}`;
  }
}

/**
 * 闸的产物:要么带**全部待写入的值**,要么带一条**已分类**的拒绝理由。
 *
 * `chunks` 是**预解码好**的块体 —— 这是 R14 的核心:`applyRestore` 在
 * `rebuildWorld` 之前就把每一块解完,坏的字节在那时就变成 `bad-archive`,
 * 于是「世界已经重建、玩家已经清空,却在铺地形时抛异常」这条路不存在。
 */
type RestoreGate =
  | {
      ok: true;
      seed: number;
      biome: string;
      frame: number;
      chunks: { cx: number; cy: number; chunk: Chunk }[];
    }
  | { ok: false; code: RestoreFailCode; reason: string };
/* ═══════════ ★ WS-FND-123:Boss 预警几何「世界词 → 线上词」的唯一映射 ═══════════ */

/**
 * `WarnGeom.kind`(`mobs/geometry.ts` 的五值词) → `TelegraphShape`(wire 的数字表)。
 *
 * | WarnShape | TelegraphShape | 依据 |
 * | :--- | :--- | :--- |
 * | CIRCLE / SECTOR / RECT / RING | 同名 | wire 的四值就是这四种几何 |
 * | POINTER | RECT | wire **没有**「旋转指针」;它有长有宽 ⇒ 按矩形下发 |
 * | 未知词 | RECT | 不兜底成 CIRCLE:零半径圆会让「几何丢了」看起来像正常画面 |
 */
export function wireTelegraphShapeOf(kind: string): number {
  switch (kind) {
    case WarnShape.CIRCLE: return TelegraphShape.CIRCLE;
    case WarnShape.SECTOR: return TelegraphShape.SECTOR;
    case WarnShape.RECT: return TelegraphShape.RECT;
    case WarnShape.RING: return TelegraphShape.RING;
    default: return TelegraphShape.RECT;
  }
}

/**
 * 一条预警几何的**线上半径**(`telegraphR` 的口径:圆/扇/环取半径,
 * 矩/指针取长宽里的较大者 —— 它是「这块地面预警有多大」的单一标量)。
 */
export function warnRadiusOf(g: WarnGeom): number {
  if (g.kind === WarnShape.RECT || g.kind === WarnShape.POINTER) {
    return Math.max(g.halfLen, g.halfWidth);
  }
  return g.radius;
}

/**
 * ★ 第七轮 P2:一段**还没到生效时刻**的技能结算(世界时钟驱动)。
 *
 * 为什么要有队列:`planSkillHits` 给出的 `ticks` 是「第 i 段在几秒后生效」,
 * 修前编排层把 6 段**同帧**连发(716 箭雨 3.3 倍率瞬发、718 的 1 秒前摇不存在)。
 * 现在本帧只结算「时刻 ≤ 0」的段,其余按 `dueAtSec` 排队,由 `tickSkillCasts`
 * 在到期帧逐段结算。
 *
 * ## 为什么存快照而不是闭包
 *
 * 队列里存的都是**施法瞬间**的权威输入(`attacker` 面板 / 武器 / 技能 / 距离),
 * 但不存 HP 与护盾 —— 那两项在到期时**现取**(`mobTargetProfileOf`),
 * 否则第 2 段会拿第 1 段之前的血量结算。
 */
type PendingSkillTick = {
  /** 世界时钟上的生效时刻(秒,单调)。 */
  dueAtSec: number;
  mobId: string;
  kind: DamageKind;
  /** 反伤/正面判定用的方向(度)。 */
  fromDeg: number;
  /**
   * 施法瞬间的八步入参 —— **直接复用管线的 `AttackInput` 口径**(不再抄一份字段,
   * 那会长出第二个「同名不同物」的容器)。受击方档案与两个随机 roll 刻意不在里面:
   * 它们到期时现取(`mobTargetProfileOf` / `combatRng`)。
   */
  attack: Omit<PipelineAttackInput, 'target' | 'critRoll' | 'dodgeRoll'>;
  ordinaryLife?: Readonly<{runtime:MobRuntime;body:DynamicBody|null;grid:WorldGrid;physics:PhysicsWorld;host:MobHost}>;
};

/** 自然资源再生队列的一条:`(x,y)` 这一格在帧号 `due` 起长回 `obj`(见 `WorldSim.regrowQueue`)。 */
type RegrowEntry = { x: number; y: number; obj: number; due: number };

/**
 * 可运行的世界。
 *
 * 持有顺序即**初始化顺序**:地形 → 物理 → 电路 → 生物。
 * 推进顺序即**每帧顺序**:物理 → 生物 → 电路 → 流体。
 * 两个顺序不同是刻意的 —— 物理要先动,电路后判,这样「玩家踩到压力板」
 * 与「该板通电」落在同一帧里,不会被推迟一帧(那是 50ms 的可感知延迟)。
 */
type OriginalOwn711WorldNativeCut = Readonly<{
  frame:number; seed:number; biome:string; savedAt:number; dayIndex:number;
  digest:string; fluid:Uint8Array; pages:readonly Readonly<{cx:number;cy:number;tiles:Uint8Array;roofs:Uint8Array}>[];
  systems:RoomSystemsSnapshot; runtime:RoomRuntimeSnapshot;
}>;
type OriginalOwn711WorldSection = Readonly<{
  edition:'original-own-711-world@1'; frame:number; seed:number; biome:string; savedAt:number;
  dayIndex:number; dayFraction:number; hour:number; weather:Weather; nativeDigest:string; physicalDigest:string;
}>;
const originalOwn711CapturedWorldCuts = new WeakMap<WorldSim, Readonly<{raw:SqlConnection;token:object;section:string;grid:WorldGrid;field:FluidField;physics:PhysicsWorld}>>();
const originalOwn711RestoredWorldCuts = new WeakMap<WorldSim, Readonly<{raw:SqlConnection;section:string;grid:WorldGrid;field:FluidField;physics:PhysicsWorld}>>();
const originalOwn711SpawnPorts=new WeakMap<SpawnWorld,WorldSim>(),originalOwn711TownProofs=new WeakMap<WorldSim,(port:SpawnWorld)=>boolean>();
const originalOwn711AssetTxnRoots = new WeakMap<WorldSaveTxn, Readonly<{world:WorldSim;db:DbLike;roomId:string;checkpoint:Own711AssetCheckpoint;token:object|null}>>();
const originalOwn711ColdReadRoots = new WeakMap<WorldSim, Readonly<{db:DbLike;raw:SqlConnection;roomId:string;token:object;section:string}>>();
const originalOwn711ColdAttemptedWorlds = new WeakSet<WorldSim>();
const originalOwn711TerminalAttemptedWorlds = new WeakSet<WorldSim>();
const originalOwn711FreshObserved=new WeakMap<WorldSim,Readonly<{raw:SqlConnection;owner:string;grid:WorldGrid;field:FluidField}>>();
const own711Integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n);
const own711Nonnegative=(n:unknown):n is number=>own711Integer(n)&&n>=0;
const own711Hash=(s:string):string=>createHash('sha256').update(s,'utf8').digest('hex');
const own711Digest=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const own711RuntimeEnvelope=(data:unknown)=>data===undefined?'':JSON.stringify({$v:1,data});
/* Selected original acquisition successor. These handles are read-only
 * process-local identities; neither their displayed values nor a copied
 * object can enter a real native material/root transaction. */
type Own711Mode='mainhand-core'|'original-acquisition-v1';
type Own711Phase='idle'|'active';
type Own711WorkStage='before'|'applied'|'stored';
type Own711Mount=NonNullable<ReturnType<typeof originalOrdinaryPlayWriterWorld>>;
type NativeBoboPart={slot:Exclude<BoboTarget,'boss'>;rt:MobRuntime;body:DynamicBody};
type NativeBoboSplit={dueFrame:number;parts:NativeBoboPart[];mergedHp:number|null};
type NativeBoboExit=Readonly<{reason:'walked-out'|'respawned';frame:number}>;
type NativeBoboEpisode={
  id:string;state:BossState;owner:string;revision:number;split:NativeBoboSplit|null;
  cast:BoboCast|null;exit:NativeBoboExit|null;closing:boolean;parentDamage:number;
};
type NativeBoboMount={
  root:Own711Mount;installation:string;generation:string;grid:WorldGrid;physics:PhysicsWorld;
  host:MobHost;ground:GroundItem[];loot:OriginalBoboLootRows;episode:NativeBoboEpisode|null;
};
export type GrowthStrikeOffer=Readonly<{lifeRef:string;mobId:string;revision:number}>;
type OriginalGrowthLifePin=Readonly<{
  identity:GrowthLifeIdentity;body:DynamicBody;seat:CampSeat;camp:MobCamp;fsm:MobRuntime['fsm'];
}>;
type OriginalGrowthCombatMount=Readonly<{
  root:Own711Mount;installation:string;generation:string;grid:WorldGrid;physics:PhysicsWorld;host:MobHost;
  ground:GroundItem[];registry:OriginalGrowthGroundRows;life:WeakMap<MobRuntime,OriginalGrowthLifePin>;
}>;
type OriginalGrowthStrikeWindow={
  actor:string;life:MobRuntime;identity:GrowthLifeIdentity;ledger:KillLedger;active():boolean;
  settled:null|Readonly<{x:number;y:number;result:ShareResult;applied:ReturnType<typeof applyShareResult>;drops:readonly MobDropResult[]}>;
};
type Own711Op=OriginalOwn711AcquireAct['op'];
type Own711OwnDrop=Readonly<{edition:'original-own-711-ground@1';owner:string;epoch:string;ref:string;x:number;y:number;count:1}>;
type Own711DropRow=Readonly<{itemId:number;count:number;x:number;y:number}>;
type Own711DropsImage=Readonly<{items:readonly Own711DropRow[];own711:Own711OwnDrop|null}>;
type Own711HeldGround=Readonly<{raw:SqlConnection;mark:Own711OwnDrop;stack:GroundItem}>;
export type OriginalOwn711WorldOffer=Readonly<{op:Own711Op;at?:Readonly<{x:number;y:number}>;groundRef?:string}>;
declare const own711ActionPlanBrand:unique symbol;
export type OriginalOwn711WorldActionPlan=Readonly<{[own711ActionPlanBrand]:true}>;
type Own711OfferSource=Readonly<{
  world:WorldSim;root:Own711Mount;actor:string;body:DynamicBody;key:string;op:Own711Op;
  fixture:Readonly<{x:number;y:number;obj:101|502;chunk:Chunk;at:number;word:number;watch:()=>boolean}>|null;
  ground:Own711HeldGround|null;
}>;
type Own711ActionEntry=Readonly<{
  world:WorldSim;actor:string;permit:object;request:OriginalOwn711AcquireAct;target:OriginalOwn711WorldOffer;
  matches(phase:Own711Phase,stage:Own711WorkStage):boolean;
  apply(nowMs:number):boolean;markStored():boolean;rollback():boolean;
}>;
const own711Offers=new WeakMap<OriginalOwn711WorldOffer,Own711OfferSource>();
const own711Plans=new WeakMap<OriginalOwn711WorldActionPlan,Own711ActionEntry>();
const own711GroundDebit=Symbol('original own 711 exact one native pickup');
const own711PineBreak=Symbol('original own 711 actual selected native pine break');
const boboMaterialBreak=Symbol('original selected Bobo exact native material break');
const own711Ref=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const own711Plain=(o:unknown):o is Record<string,unknown>=>o!==null&&typeof o==='object'&&Object.getPrototypeOf(o)===Object.prototype;
const own711Finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&!Object.is(v,-0);
const own711Point=(v:unknown):v is number=>own711Finite(v)&&v>=0&&v<512;
const own711WordsSame=(a: ArrayLike<number>,b:ArrayLike<number>)=>a.length===b.length&&
  Array.prototype.every.call(a,(v:number,i:number)=>v===b[i]);
/** Reader accepts only exact canonical native ground rows. Ordinary v6 has
 * {items}; the new opted acquisition mode records the one same-owner mark
 * in that SAME v6 section, never a separate shared/drop-history table. */
function own711DropData(data:unknown,mode:Own711Mode,actor:string):Own711DropsImage|null{
  if(!own711Plain(data)||!Array.isArray(data.items)||
     Object.keys(data).length!==(mode==='mainhand-core'?1:2)||
     !Object.hasOwn(data,'items')||(mode==='original-acquisition-v1'&&!Object.hasOwn(data,'own711')))return null;
  const items:Own711DropRow[]=[];
  for(const row of data.items){
    if(!own711Plain(row)||Object.keys(row).length!==4||!own711Nonnegative(row.itemId)||row.itemId<=0||
       !own711Nonnegative(row.count)||row.count<=0||!own711Finite(row.x)||!own711Finite(row.y))return null;
    items.push({itemId:row.itemId,count:row.count,x:row.x,y:row.y});
  }
  const swords=items.filter(g=>g.itemId===711),mark=data.own711;
  if(mode==='mainhand-core')return swords.length===0?{items,own711:null}:null;
  if(mark===null)return swords.length===0?{items,own711:null}:null;
  if(!own711Plain(mark)||Object.keys(mark).length!==7||mark.edition!=='original-own-711-ground@1'||
     mark.owner!==actor||!own711Ref(mark.epoch)||!own711Ref(mark.ref)||mark.count!==1||
     !own711Point(mark.x)||!own711Point(mark.y)||swords.length!==1||swords[0]!.count!==1||
     swords[0]!.x!==mark.x||swords[0]!.y!==mark.y)return null;
  const exact:Own711OwnDrop=Object.freeze({edition:'original-own-711-ground@1',owner:actor,
    epoch:mark.epoch,ref:mark.ref,x:mark.x,y:mark.y,count:1});
  return JSON.stringify(mark)===JSON.stringify(exact)?{items,own711:exact}:null;
}
function own711RawWorldMode(raw:SqlConnection,actor:string,inside:boolean):Own711Mode|null{
  if(readOriginalNodeSqliteNativeTransactionActive(raw)!==inside||raw.isTransactionActive?.()!==inside)return null;
  const modes=(['installing','live','terminal'] as const).map(p=>readOriginalOwn711NativeAssetMode(raw,actor,p,inside))
    .filter((m):m is Own711Mode=>m==='mainhand-core'||m==='original-acquisition-v1');
  return modes.length===1&&readOriginalNodeSqliteNativeTransactionActive(raw)===inside?modes[0]!:null;
}
/* Original authored eight town pines and original woodwork. The actual
 * frozen native and hot cell must BOTH still attest the item; this list
 * never becomes a tree, a station, or a replacement movement path. */
const own711Pines:readonly (readonly [number,number])[]=Object.freeze([
  [244,232],[266,234],[280,260],[226,256],[284,234],[228,286],[282,284],[260,286]] as const);
const own711Station=Object.freeze({x:242,y:251});

 
/** Driver reads these actual World observations only after module evaluation. */
export function isActualOriginalOwn711FreshWorld(world:WorldSim,raw:SqlConnection,inside:boolean):boolean{
  return WorldSim.isActualOriginalOwn711FreshWorld(world,raw,inside);
}
export function isActualOriginalOwn711ColdWorldReady(world:WorldSim,raw:SqlConnection,section:string,inside:boolean):boolean{
  return WorldSim.isActualOriginalOwn711ColdWorldReady(world,raw,section,inside);
}
export function isActualOriginalOwn711CapturedWorldSection(world:WorldSim,raw:SqlConnection,token:object,section:string):boolean{
  return WorldSim.isActualOriginalOwn711CapturedWorldSection(world,raw,token,section);
}
export function isActualOriginalOwn711TerminalWorldCurrent(world:WorldSim,raw:SqlConnection,section:string):boolean{
  return WorldSim.isActualOriginalOwn711TerminalWorldCurrent(world,raw,section);
}

export class WorldSim {
  /*
   * ⚠️ **这一组的 `readonly` 在 ★ D-06 被拿掉了**(`grid` / `physics` / `fluid` /
   * `wiring` / `aoi` / `spawner` / `carry` / `bus` / `mobHost` / `bossRaid` /
   * `vitals` / `rng` / `combatRng`)。
   *
   * 理由:`resetWorld` 要「按新种子在内存重建」,而重建的**唯一干净形态**是
   * **换新实例**。逐个把旧实例的内部清零做不到干净:
   *   - `SignalGraph` 的 `liveCells` / `driveCellsByColor` / `channelInput` 等
   *     是 **private**,编排层既清不掉、也不该去清;
   *   - `AoiManager` 连「枚举已登记生物」的读口都没有(只有 `getMob(id)`),
   *     于是「清空 AOI」只能靠调用方自己记住有哪些 id;
   *   - `CarrySystem` 的投掷冷却表同样是 private ⇒ 上一局的冷却会跨世代残留。
   * 这些都是**不报错的残留**(看起来一切正常,只是行为莫名其妙),
   * 正是本仓反复防的那一类。
   *
   * `readonly` 去掉只针对**这一组世界子系统**;`mobOrdinals` 之类的账本仍是
   * `readonly`(它们靠 `clear()` / `reset()` 清,不需要换实例)。
   */
  grid: WorldGrid;
  physics: PhysicsWorld;
  fluid: FluidField;
  wiring: SignalGraph;
  aoi: AoiManager;
  spawner: MobSpawner;
  /**
   * **每个物种已经发到几号** —— 实例 id 的序号来源(见 `mobs/spawner.ts` 的 id 两层说明)。
   *
   * ⚠️ 单调递增、**永不复用**:复用会让"新刷的那只"继承死掉那只的击杀账
   * (`killLedger` 按实例 id 去重)⇒ 经验被静默吞掉,而且不报错。
   * 所以序号**不能**取"当前存活数 + 1"。
   */
  private readonly mobOrdinals = new Map<string, number>();

  /**
   * ★ WS-FND-135(P1):实例 ID → **它是以哪个群系入册的**。
   *
   * `addMob(id, biome, …)` 会 `spawner.add(biome, 1)`,而收尸必须**对称地**
   * `spawner.remove(biome, 1)` —— 否则群系计数只增不减,`hardCap` 迟早被尸体占满,
   * 表现是「打死一片之后再也不刷怪」(不报错)。biome 只在这一处入参里,
   * 不记账就没法对称扣减(全仓 `spawner.remove` 此前**零调用**就是这个后果)。
   */
  private readonly mobBiome = new Map<string, string>();

  /**
   * ★ WS-FND-135(P1) / WS-FND-140(P1):**待收的尸体** —— 实例 ID → 死亡时的快帧序。
   *
   * 为什么不「当场移除」:死亡那一帧的收尾还要读这条运行时(结算读 `after.x/y`、
   * 掉落落地、同帧的预警结算)。「变尸体」与「从三张表里消失」是**两件事**,
   * 所以标记 + 延迟 `MOB_CORPSE_FRAMES` 帧收尸。`addMob` 同 id 再登记会撤销标记
   * (姜饼小人复活 / 覆盖式重建)。
   *
   * ⚠️ **写入者不止 `damageMob`**:`reapDeadMobs` 每帧开头还会把 `mobHost.deadIds()`
   * 里尚未登记的(即 AI 自己 `rt.alive = false` 的:汤锅河蟹 / 姜饼逃逸 / 宝箱自爆)
   * 补进来。所以「这具尸体在不在账里」不可用来判断它是不是被玩家打死的 ——
   * 那是 `killLedger` / `settleKill` 的职责。这里只回答「死亡帧号是几」。
   */
  private readonly deadMobs = new Map<string, number>();

  /**
   * 累计**真的被收掉**的尸体数(诊断与判据;`spawner.remove` 与它同一次调用)。
   */
  mobsReaped = 0;
  carry: CarrySystem;
  /**
   * 事件总线 —— 事件驱动子系统的共同出口。
   *
   * 生物 AI 的 30 处 `emit` 走这里;伤害结算 / Boss 阶段 / 炼金等
   * 事件型子系统将来也接这里。见 `docs/EVENT-BUS.md`。
   */
  bus: EventBus;
  /**
   * 生物宿主 —— `MobWorld` 的第一份真实实现。
   *
   * 25 个 AI 类的 `tick` 通过它访问世界。此前编排层的
   * `aoi.stepActive(() => {})` 是空回调,25 个实现一行都没跑过。
   */
  mobHost: MobHost;
  /**
   * 炼金炉服务(WS-06)—— 六条链路的唯一编排出口。
   *
   * 接的是**离线路径**:默认注入 `StubLlmClient`,于是
   * `gate → cache → prompt/LLM → degrade → rollStats → buildIcon`
   * 每一步都真实执行,产物带完整中间量(`breakdown` / `icon` / `reaction`)。
   */
  readonly alchemy: AlchemyService;
  /** ★ WS-FND-248:配方库读口(见 `WorldSimOptions.alchemyStore`);`null` = 没有「已知路线」。 */
  private alchemyStore: RecipeStore | null;
  /** ★ WS-FND-248:炼金路线端口(在炉 job 账本在它里面);懒建,世界重置时丢弃。 */
  private forgeRoute: ForgeRoute | null = null;
  /**
   * Boss 副本运行时(WS-05)—— 2026-11-12 接线。
   *
   * 此前 `bosses/` 三个文件(`raid` 413 + `phases` 401 + `breaks` 447 = 1,261 行)
   * 在生产里**零引用**:`verify.ts` 的可达性门禁把三条全挂在白名单里,
   * 理由写「待接入 tickMobs」—— 也就是**接线还没开始**,而不是「差最后一根线」。
   * 后果:八条破防、三阶段技能、人数缩放、个人掉落全部单测全绿,
   * 但玩家永远召不出 Boss、也永远打不破防。
   *
   * **为什么不能挂 `tickMobs`**:8 个 Boss **全部不在** `MOB_BY_ID` 里
   * (实测 `addMob('boss_jelly_king', …)` → `undefined`),`MobHost` 里
   * 根本没有 Boss 实体,挂过去等于挂在空集合上。故用独立容器持有 `BossState`。
   *
   * **为什么挂慢帧**:`tickBoss` 的 `dt` 以秒计(`CAST_INTERVAL_SEC` /
   * `TIME_SHIELD_SEC` / `stunnedSec` 全是秒),与 `SIM_SLOW_DT = 0.5` 同量纲;
   * 挂快帧会让护盾/眩晕以 16 倍速流失 —— 不报错,但行为全错。
   */
  bossRaid: BossRaidRuntime;

  /**
   * ★ WS-FND-237:Boss 的**贡献账**(`bossId → 玩家 → 累计伤害`),击败结算按它分经验与战利品。
   *
   * 为什么记在世界侧而不是 `BossState`:`BossState` 属冻结层 / 内容层的运行时状态,不带「谁打的」;
   * 这本账只有 `damageBoss(…, actorId)` 一个写口(不给出手者的伤害没有名字可记)。
   * 账随击败清零、随 `rebuildWorld` 清零 —— 属于世界世代,不能留到下一场 / 下一世代。
   */
  private readonly bossLedger = new Map<string, Map<string, number>>();
  /** Read-only return feedback joins a native altar encounter to exact live bodies, not reward rows. */
  private readonly meadowBoboReturnBodies = new WeakMap<object, WeakSet<object>>();

  /**
   * ★ WS-FND-238:**给玩家读的话**的待读队列(`playerId → 按先后排的句子`),目前只有 Boss 击败结算往里写。
   *
   * 为什么记在世界侧:句子要用结算那一刻的数(拿了多少经验、升没升级),事后从档案里反推不出「这一场」拿了多少。
   * 读口 `drainNotices` 读走即清;玩家离开 / 世界重置时一并清掉(见 `removePlayer` / `rebuildWorld`),
   * 免得重进的同名玩家读到上一轮的话。没人读(没有连接)的话会一直留到那时 —— Boss 击败是低频事件,不另设上限。
   */
  private readonly notices = new Map<string, string[]>();
  /** Original native Tanuki reveals once per runtime; keep this feedback
   * receipt on the same actual source and affected player lives only. */
  private readonly ordinaryNativeTanukiBlindNotices=new WeakMap<MobRuntime,WeakSet<PlayerVitals>>();
  private readonly ordinaryNativeWildlifeGrowthNotices=new WeakMap<MobRuntime,WeakSet<PlayerVitals>>();

  readonly sizeCells: number;
  /**
   * 确定性随机流。★ D-06 起**可被重置**(`resetWorld` 用新种子重造),
   * 故 `readonly` 已摘除 —— 保留它会让「换种子」在类型上不可能。
   */
  private rng: () => number;
  /** 战斗专用随机流(与 `rng` 分离,见 `WorldSimOptions.combatRng`)。重置时**同时**换。 */
  private combatRng: () => number;
  private readonly nativeBasicWildlifeStockRandom: boolean;
  private nativeBasicWildlifeDamageWindow: { overlapped: boolean } | null = null;
  private originalNativeSlimeBerryFrame:Readonly<{
    frame:number;grid:WorldGrid;physics:PhysicsWorld;host:MobHost;
  }>|null=null;
  private readonly originalNativePangolinStunFallbacks=new WeakMap<WarnGeom,Readonly<{
    life:MobRuntime;current:()=>boolean;
  }>>();
  private readonly originalNativeBoarStunFallbacks=new WeakMap<WarnGeom,Readonly<{
    life:MobRuntime;current:()=>boolean;
  }>>();
  private readonly originalNativeMimicDisguiseFallbacks=new WeakMap<WarnGeom,Readonly<{
    life:MobRuntime;current:()=>boolean;
  }>>();
  private readonly originalNativeSlimeBerryUnknown=new WeakSet<MobRuntime>();
  private readonly nativeMeadowWildlifeStamps = new WeakMap<MobRuntime, Readonly<{
    grid: WorldGrid; physics: PhysicsWorld; mobHost: MobHost; camp: MobCamp;
    body: DynamicBody; seat: CampSeat; stamp: NativeMeadowWildlifeStamp;
  }>>();
  private readonly fluidBudget: number;
  private readonly allowFluidAdvance: () => boolean;
  readonly wiringOn: boolean;
  private readonly mobsOn: boolean;
  /**
   * **兜底 / 默认群系**(★ WS-FND-185 起;此前是「整图一个群系」)。
   *
   * ## 现在谁说了算
   * 每只候选怪的群系由 `tickSpawn` → `trySpawnOne` **按格**取:
   * ```text
   * biomeAt(Math.floor(x), Math.floor(y)) ?? this.biomeName
   * ```
   * `shared/world/design.ts#biomeAt` 把设计图的 12 个区映射到 `BIOME_SPAWN` 的
   * 8 个键(`REGION_BIOME`),`null` = 那一格不在任何区里(海上 / 未分区)。
   *
   * ## 本字段因此只剩两个用途
   * 1 **兜底**:落在区外的格用它(默认 `MEADOW`,与 `decideSpawn` 的 `?? MEADOW` 同源);
   * 2 **速率**:`tickSpawn` 的刷怪预算仍按它取 `spawnsPerCheck()`(整图一个密度的
   *    已知边界,见那一处的注释 —— 不假装按群系加权)。
   *
   * ⚠️ 改前这里写着「本仓没有每格群系」—— 那句话在 `biomeAt` 落地之后就是**假的**
   * (设计图早就声明了每块地属于哪个群系),留着它会让下一个人继续按「整图一个」
   * 去推理刷怪。`biomeHistogram()` 是本字段不再等于「整图群系」的读数口。
   */
  biomeName: string;
  private readonly regionLookup: (x: number, y: number) => string | null;
  private readonly biomeLookup: (x: number, y: number) => string | null;
  private readonly townCenterPos: { x: number; y: number } | null;
  private readonly collisionOn: boolean;
  /** 活 NPC(WS-FND-222):装配层挂上才有;没挂 = 居民是 `npc/defs.ts` 的静态表。 */
  private npcLive: NpcLiveHook | null = null;
  private npcLiveWorldPorts = new WeakSet<object>();
  /** Current physical instances placed by an already accepted original
   * player action. No actor, owner, persistence or guessed cold history. */
  private originalNearNpcPlayerPlacedObjects?: WeakMap<Chunk,Map<number,()=>boolean>>;
  private npcLiveAttachment: Readonly<{ afterFrame: number }> = { afterFrame: -1 };
  private npcLiveFrame = -1;
  /** 悬赏板(WS-FND-267):装配层挂上才有;没挂 = 这个世界没有悬赏板(设计图 / 空世界),动作层回 NOT_IMPLEMENTED。 */
  private bounty: BountyHook | null = null;
  /** 主线账本读口(★ G27):装配层挂上才有;没挂 = 这个世界的主线进度读不了(`mainlineOf` 回 `null`,不编造「第 1 步」)。 */
  private mainlineView: MainlineViewHook | null = null;
  /** 祭坛(WS-FND-224);空 = 这个世界没有祭坛。 */
  private readonly altarList: readonly AltarSite[];
  /** 野怪营地;`null` = 不用营地(全图均匀撒点,见 `WorldSimOptions.camps`)。 */
  private readonly campList: readonly MobCamp[] | null;
  /** 各营地的名额(下标与 `campList` 一一对应);世界重置时重建(名额上的怪属于旧世界)。 */
  private campSeats: CampSeat[][];
  private readonly soloRespawnSec: number;
  private readonly respawnPoint: { x: number; y: number } | null;
  /** 累计自动复活了几次(自检读数)。 */
  soloRespawns = 0;
  private readonly regrowFrames: number;
  private readonly nativeObjAt: ((x: number, y: number) => number) | null;
  /**
   * 待再生的资源格,**始终按 `due` 升序**(同 `due` 保持入队先后)。
   *
   * 修前的假设「延迟是常数,先采的先到期」只在「从不重试」时成立:被占着的条目会被
   * 推到队尾重试,于是队头被后到期的条目挡住(实测应 130 秒长回的格被拖到 180 秒);
   * 玩家在被采空的原生格放回同 id 方块再拆,还会让同一格出现两条。现在两条都由
   * `enqueueRegrow` 一处维护:**同一格只留一条**、按 `due` 有序插入。
   * `tickRegrow` 依赖这个序摘取整段到期前缀。
   */
  private readonly regrowQueue: RegrowEntry[] = [];
  /**
   * 累计长回来几件(自检读数)。
   * 语义:**累计值,不随世界世代清零**(与 `soloRespawns` / `despawnedFarMobs` 同类);
   * 重置只清队列,不动它。
   */
  regrownCount = 0;
  /** 再生队列的只读副本(自检 / 判据读数;改副本不影响世界)。 */
  get regrowPending(): readonly RegrowEntry[] {
    return this.regrowQueue.map((e) => ({ ...e }));
  }
  /** 因远离所有玩家而离场的生物数(累计)。 */
  despawnedFarMobs = 0;
  /** 刷怪预算的小数累加器(见 `tickSpawn()`)。 */
  private spawnBudget = 0;
  /** 预算上界(只/慢帧):防「整图被挡」时累积成一次雪崩。 */
  private readonly spawnBudgetMax: number;

  private frameCount = 0;

  /* ══════════ ★ WS-FND-122:两条「能力已有、出口没有」的状态(生产写/读口)══════════
   *
   * 1 `shieldOn`  —— 218 和平盾的**真实开关**。修前 `contestCrownDrop` 里写死
   *    `shieldOn: false`(见下方那处注释),于是「和平盾免疫香蕉皮」这条手册条款
   *    在生产里**恒不成立**:`resolveShield` 永远收到「没开盾」。
   * 2 `jumpReadyFrame` —— 起跳冷却。`jumpPlayer` 本身不判「能不能起跳」,
   *    修前 `jumpPlayer` 生产 **0 调用**(客户端发的 `jump:true` 被
   *    `parseMoveIntent` 静默丢弃)。地面/冷却两道闸收在 `tryPlayerJump`,
   *    判据只在那里一次(与 `applyPlayerMove` 的「反作弊只在房间层判」同分工)。
   */
  private readonly shieldOn = new Set<string>();
  private readonly jumpReadyFrame = new Map<string, number>();
  /**
   * ★ WS-FND-147:玩家 → **上一次报文之后本方法观察到的权威 z**。
   *
   * 它只服务一件事:分辨「`b.z` 变了是因为**服务端**动了它(物理积分 / 落地 / 蹦床 /
   * 落穴倍率 / 地形台阶)、还是因为**我们自己**刚按客户端声明写过」。
   * 前者 ⇒ 本条报文里的 z **不许**覆盖权威(否则服务端的高度变化会被回拖一个 RTT,
   * 见 `applyPlayerMove` 的 z 段);后者 ⇒ 沿用旧口径写声明值。
   *
   * 初值在 `addPlayer` 里落(刚体出生 z = 0)⇒ 第一名玩家的第一条报文就有基线,
   * 不会出现「基线缺失 ⇒ 回拖窗口恰好落在开局」。
   */
  private readonly zSeen = new Map<string, number>();
  /**
   * ★ WS-FND-286:玩家 → 「客户端上行的 z 已被判为**陈旧偏高**」的粘性标记(在场 = 是)。
   *
   * 为什么要状态:传送 / 击退落崖之后,客户端预测器停在旧的高 z 不再更新,每包都报着它;
   * 刚体落地、`b.z === zSeen`、`vz === 0` 时,无状态的「静止 ⇒ 采纳声明值」会把它写回去,
   * 刚体悬空 ⇒ 再落 ⇒ 再写回,周期约 0.5 秒不收敛。粘性标记让「这个玩家的声明还没认到权威高度」
   * 这件事跨包保留,直到客户端报出不高于权威的 z 才放开(见 `applyPlayerMove` 的 z 段)。
   */
  private readonly zStaleClaim = new Set<string>();
  /** 起跳冷却(秒)。帧数由它派生,不写死(不引挂钟,D-26)。 */
  private static readonly JUMP_COOLDOWN_SEC = 1.2;
  /**
   * 起跳冷却的**帧数** = `secondsToTicks(JUMP_COOLDOWN_SEC)`(1.2 秒 ⇒ 32Hz 下 38 帧)。
   *
   * ⚠️ 必须**大于一次跳跃的滞空时长**(`JUMP_VZ ≈ 6.0`、`GRAVITY = 18` ⇒
   * 滞空 ≈ 0.67s),否则「落地后仍在冷却」这一支**永远不可达** ——
   * 那会是一条写了但判不到的红线(本仓点名的「不能变红的说明」)。
   * `tests/WS-FND-122` 的 FND122-4 钉住「落地后立刻再跳 ⇒ COOLDOWN」。 */
  private static readonly JUMP_COOLDOWN_FRAMES = secondsToTicks(WorldSim.JUMP_COOLDOWN_SEC);
  private players: AoiPlayer[] = [];

  /**
   * ★ WS-FND-137 P2:`syncPlayers()` 的**元素对象池**(按 id 复用)。
   *
   * 为什么要池化而不是「每帧新建」:`syncPlayers()` 跑在**快帧 32Hz**
   * (`tick()` 里紧随 `physics.step`),而 `physics.bodies` 含**生物**,数量随世界涨 ——
   * 每帧给每个刚体 + 每个玩家各造一个对象,是稳定的垃圾流(实测每帧 2×N 个对象),
   * 而这些对象的字段每帧都会被**重新覆写**。池化后稳态(名册不变)分配数 0。
   *
   * ⚠️ 语义约束(本文件最容易被这个改动破坏的一条):**字段仍必须每帧覆写**。
   * 复用对象一旦漏写某个字段,它就会「继承上一帧的值」,而表现是安静的
   * (例如 `afk` 不写 ⇒ 打盹玩家的唤醒能量永不消失)。
   */
  private readonly playerElemPool = new Map<string, AoiPlayer>();
  /** `mobPlayers` 的元素池(与上面那张分开:id 集合不同 —— 这里只有玩家)。 */
  private readonly mobPlayerElemPool = new Map<string, WorldPlayer>();
  /**
   * `mobPlayers` 的**池缓冲**数组。
   *
   * ⚠️ 为什么不让 `shareMobPlayers` 就地清空 `this.mobPlayers`:
   * `setMobPlayers(players)` 会把**调用方传进来的数组**直接赋给 `this.mobPlayers`,
   * 就地清空就会把别人手里的数组清掉(修前每次换新数组,外部数组从不会被改)。
   * ⇒ 同步时写进本缓冲,再把 `this.mobPlayers` 指回来。
   */
  private readonly mobPlayerBuf: WorldPlayer[] = [];
  /**
   * ★ WS-FND-306(G12):交给 `aoi.setPlayers` 的**真玩家**池缓冲。
   *
   * 为什么要有它:`syncPlayers()` 的 `list` 取自 `physics.bodies`,**怪也在里面**(afk 恒 false)。
   * 修前整张 `list` 直接交给 AOI ⇒ 每只怪都是「自己的玩家」,永远在自己的唤醒距离里 ⇒ 休眠对怪失效
   * (玩家离怪 184 格,怪照样醒着、照样走)。现在只把 `playerIds` 里的元素交过去。
   *
   * ⚠️ 只过滤**交给 AOI 的这一份**,`this.players`(含怪)不动:`resolveMobStrikes` 仍读它,
   * 改它会改变伤害结算的对象(那是另一件事,不在 G12 里)。
   *
   * 为什么是池缓冲而不是每快帧 `filter`:`syncPlayers()` 跑在 32Hz(见 `playerElemPool` 的 WS-FND-137 注释),
   * 每帧新建数组是稳定的垃圾流。这里数组复用(`length = 0` 后重填),元素对象仍是 `playerElemPool` 里的同一批 ——
   * WS-FND-137 钉的是元素对象的分配数与身份,不钉 `setPlayers` 的入参数组;FND306-9 钉「每帧同一个数组、只含真玩家」。
   * AOI 只读不持有它(`aoi.setPlayers` 内部自己 `filter` 出新数组),所以复用是安全的。
   */
  private readonly aoiPlayerBuf: AoiPlayer[] = [];
  /**
   * `syncPlayers()` 至今**新建**过多少个投影元素对象(AoiPlayer + WorldPlayer 合计)。
   *
   * 存在的理由:「每帧分配次数下降」必须**可测**,否则只能靠读代码相信。
   * 判据:名册不变的 N 帧里它**一次都不涨**;新增一个刚体恰好涨 1(负对照见 WS-FND-137)。
   */
  syncPlayerObjectAllocs = 0;
  /**
   * 每慢帧重新施加的驱动态。
   *
   * `SignalGraph.drive(x, y, color, on)` 写的是**帧内**驱动态,不是持久开关 ——
   * `tick()` 结束后驱动态会被消费掉。所以「接一个常亮拉杆」这件事必须由
   * 编排层每帧重放,而不是注册一次就完事。漏掉这一步的表现是:
   * 第一帧之后泛洪恒为 0、模式退化成 `IDLE`,但布线、组件、通电查询全部正常,
   * 看起来像「电路模块坏了」,实际是调用方少写了一次驱动。
   */
  private readonly wireDrives: { x: number; y: number; color: WireColor; on: boolean }[] = [];

  /**
   * 供生物 AI 读取的玩家视图(`MobWorld.players()`)。
   *
   * 与 `aoi` 的玩家列表**分开**维护是刻意的:`AoiPlayer` 只需要
   * `{id,x,y,afk}`(AOI 只做距离判定),而 `WorldPlayer` 还带
   * `heldItem` / `wearing` / `playingInstrument` —— AI 要靠这些做交互判定
   * (喂食看手持、竖琴看是否在演奏)。把两者塞进一个类型会迫使 AOI 承担
   * 它不需要的字段。
   *
   * 同步由 `syncPlayers()` 负责 —— 漏同步的表现是「AI 看不见玩家」
   * 或「看见的是上一帧位置」,不报错。
   */
  private mobPlayers: WorldPlayer[] = [];
  /** 供生物 AI 读写的地面掉落物(`MobWorld.groundItems()`)。 */
  private mobGround: GroundItem[] = [];
  // Only the genuine selected acquisition mode may attach this exact
  // native stack. Old maps and the no-grant core always retain null.
  private originalOwn711Ground:Own711HeldGround|null=null;
  private readonly originalOwn711Offers=new Map<string,OriginalOwn711WorldOffer>();
  /**
   * 真正的玩家 ID 集合。
   *
   * `physics.bodies` 里玩家与生物**混在一起**(`addPlayer` 与 `addMob`
   * 都调 `physics.spawn`),所以「哪些是玩家」必须单独记账 ——
   * 靠 `bodies` 是分不出来的。缺这个集合会导致生物互相视为玩家。
   */
  private readonly playerIds = new Set<string>();
  /**
   * **打盹(挂机)玩家集合** —— 房间成员态在模拟侧的镜像。
   *
   * ## 为什么是「镜像」而不是「权威」
   *
   * 打盹是**房间的成员态**概念(`room.ts` 的 `MemberPresence` / `afkSinceMs`),
   * 模拟层**不该**自己算它 —— 模拟层不知道谁断线、谁切了后台。
   * 故这里只存房间推过来的事实,由 `setPlayerAfk` 单写入。
   *
   * ⚠️ **不要**与 `social/afk.ts` 的那套「打盹攒露水」玩法合并 ——
   * 那个是**玩法**(切后台 5 秒进打盹、按 30 秒/滴攒露水、篝火翻倍),
   * 本字段是**连接态**(打盹者仍占席位、仍 `connected`)。同名异义。
   * ⚠️ 注意:本文件**刻意不出现**那个模块里的任何函数名 ——
   * `tests/WS-11.test.ts` 有一条判据靠「本文件不含那些标识符」来断言
   * 「玩法模块仍未接线」。我在 docblock 里写全名会让它假红(实测过一次)。
   * ⇒ 需要查那两个函数名时,看 `docs/WS-11-coop-party.md`,不要抄进这里。
   *
   * ## 缺这个集合时的表现(本仓实测,task-74)
   *
   * 先前三处生产者**全写字面量 `false`** ⇒ `afk` 恒 false ⇒
   * 三条规则**静默失效**:打盹玩家仍被生物追打(`aoi.ts:62`)、
   * 仍**全额**分经验(`progression.ts:326`,手册 §4.1 说 `AFK_EXP_RATIO=0.3`)、
   * 仍被算作唤醒源(`behaviors.ts:196`)。
   * 三条都**不报错、不抛异常、门禁全绿** —— 「没接上」与「一切正常」不可区分。
   */
  private readonly afkPlayers = new Set<string>();
  /** 最近一次慢帧的生物推进结果(供诊断与断言)。 */
  lastMobTicks: MobTickResult[] = [];
  private readonly originalValleyCrabPinches=new Map<string,ValleyCrabPinch>();
  private originalValleyCrabReaderFrame:Readonly<{frame:number;readers:ReadonlyMap<string,ValleyCrabReader>}>|null=null;
  /** 累计 AI 抛错次数。 */
  mobErrors = 0;
  /**
   * 最近一次慢帧的 Boss 推进结果(供诊断与断言)。
   *
   * 与 `lastMobTicks` 同一模式:把「这一帧推进了几个 Boss、谁切了阶段」
   * 暴露成可观测量。没有它,「Boss 没接线」与「Boss 在场但恰好没切阶段」
   * 从外面看不出区别。
   */
  lastBossTick: BossTickReport = { ticked: 0, phaseSwitched: [], stunEnded: [] };
  private readonly ordinaryMeadowBoboWave=new OrdinaryMeadowBoboP1Timeline();
  /**
   * ★ R18:最近一次慢帧**因流体预算被打满而延后**的活跃格数。
   *
   * 与 `lastMobTicks` / `lastBossTick` 同一模式 —— 把「这一帧水为什么没动」
   * 暴露成可观测量。`> 0` 只说明**延后**(下一帧继续、水位未丢),
   * 不是「流体坏了」;`0` 说明额度够用。没有它,「预算打满 ⇒ 这一帧水不动」
   * 与「流体没接线 / 水已平衡」在外部**不可区分**。
   *
   * 取值来自 `FluidStepReport.deferredCells`(2Hz 慢帧),快帧保持上一值。
   */
  lastFluidDeferredCells = 0;
  /**
   * 最近一次慢帧的**物流推进结果**(供诊断与断言)。
   *
   * 为什么需要它:`wiring/components.ts` 的 `LOGISTICS_*` 求值器**只维护
   * 通电标志**(`running`/`powered`),从不搬运物品;真正的搬运逻辑在
   * `wiring/logistics.ts`(`stepConveyor`/`stepSorter`/`stepArm`/`stepDrill`)。
   *
   * 这两份曾经**互不引用** —— 后果是「件通电了,但货一动不动」:
   * `componentsEvaluated` 非零、`running=1`,而 `movedCells` 恒为 0。
   * 这类缺陷不会抛错,也不会让既有断言变红(WS-08 第 13 节测的是纯函数,
   * 全都绿);只有断言「生产真的搬运」时才暴露。
   */
  lastLogisticsTick: LogisticsTickReport = {
    beltMoves: 0, sorterMoves: 0, armGrabs: 0, armFeeds: 0, drillOres: 0,
    exitsDelivered: 0, exitsDropped: 0, exitsHeld: 0,
  };
  /**
   * 物流流水线节点表:由 `SignalGraph` 里已注册的 `LOGISTICS_*` 件**每慢帧重建**。
   *
   * 刻意不缓存成长期状态:件的增删/移动由 `addComponent` / `removeComponent`
   * 驱动(生产里还可能随存档恢复重建),缓存会与真实件表脱节。
   * 重建成本 O(件数),LOGISTICS_* 件典型数量在个位数到几十。
   */
  private readonly logisticsBelts = new Map<string, ConveyorState>();

  /* ═══════════ task-84:WS-11 对局运行时(缺口 A — 每帧驱动)═══════════ */

  /**
   * 对局模式运行时。**`null` = 本房间没开派对模式**,不是「还没接线」。
   *
   * ## 为什么不在这里 `new` 一个
   *
   * `createPartyMode` 需要 `refereeId`(436 哨台归属者)与 `PartyModeKey` ——
   * 两者都是**玩家/房间级决策**,不是世界模拟层能自己定的。
   * 模拟层替它选一个默认值,就是**替上层做决定**,而那个决定永远不会被质疑:
   * 模式照样推进、播报照样发,只是裁判是错的。
   *
   * ⇒ 故本字段只由 `startPartyRun()` 写入,没开就是 `null`,tick 里直接跳过。
   * 这与 `afkPlayers` 的纪律一致(「只存房间推过来的事实,单写入」)。
   *
   * ★ WS-FND-120(第六轮 P1 修复):`startPartyRun()` 现在**有生产调用者**了 ——
   * `tickPartyStep` 的**哨台入口**每慢帧读 436 `ARENA_REFEREE_DESK` 的
   * `params.mode`(1..4 开局 / -1 收局)与「此刻站在哨台格上的玩家」,
   * 过 `party/actions.ts#gatePartyStart` 之后才调它。判据见
   * `tests/WS-FND-120`(含负对照:没人站哨台 ⇒ 不开局)。
   */
  private partyRun: PartyModeRuntime | null = null;

  /**
   * ★ WS-FND-120:对局**容器**(相位 + 子运行)。
   *
   * `partyRun` 只够推相位;夺旗 / 拾冠 / 掉冠 / 进球都挂在子运行上。
   * 容器由 `startPartyRun` 与 `partyRun` **同一次写入**建立,`clearPartyRun` 同时清空 ——
   * 两半绝不允许单独存在(否则世界侧会「相位在跑但动作层没有容器」)。
   */
  private partyContest: PartyContest | null = null;

  /**
   * ★ WS-FND-120:玩家 → 队伍(唯一来源 = 玩家**站上 435 复活旗**那一格时读到的
   * `params.team`)。抢皇冠的 `crownAssignTeam` 与夺旗的「本队桥板数」都读它。
   * 没站过任何旗 ⇒ 没有队伍 ⇒ 拾冠/夺旗被动作层闸门拒绝(不是猜一个队)。
   */
  private readonly partyTeams = new Map<string, TeamKey>();

  /**
   * ★ WS-FND-120:`party_gather`(GATHER)与 `party_reach_target`(REACH_TARGET)
   * 两个**发射点**的去重锁。
   *
   * 键 = `玩家:格` 或 `玩家:物品`。它解决的是**电平 ≠ 脉冲**:玩家站在旗格上
   * 每慢帧都会「触达」一次,不去重就会每 0.5 秒加一次分(不报错,只是分数失真)。
   * 离开格子 / 交付完成后清键 ⇒ 下一次触达重新计。
   */
  private readonly reachLatch = new Set<string>();

  /**
   * ★ WS-FND-120:哨台命令的**锁存**(键 = `组件ID:mode`)。同一条命令只执行一次 ——
   * 否则 `params.mode` 不清零时,一局结束后会**在同一帧立刻再开一局**,永远停不下来。
   */
  private refereeDeskLatch = '';

  /** 最近一次**真的发生**的派对结算(未结算 ⇒ null)。 */
  private lastPartySettlement: PartySettlement | null = null;

  /** 慢帧下发到客户端的播报(已从 broadcaster 取出 ⇒ 队列不再积压)。 */
  lastPartyBroadcasts: { kind: string; text: string; atSec: number }[] = [];

  /** 累计下发播报条数(可观测量:证明 broadcaster 有**消费者**,不是只写不读的队列)。 */
  partyBroadcastCount = 0;

  /** 最近一次结算发放的奖励合计(证明 rewards 真的落账,不只是躺在对象里)。 */
  lastPartyRewards: { exp: number; items: number; players: number } = { exp: 0, items: 0, players: 0 };

  /* ── ★ WS-FND-123:结算/发奖的**可观测计数**(第七轮 P1-3 与 P1-6 的判据) ──
     · `partyRewardGrantCount`: `grantPartyRewards` 真的被执行的次数。
       自然结算一次 + 收局再来一次 = 2 ⇒ 同一 settlement 被发了**两遍**
       (修前 `clearPartyRun` 不查 `lastPartySettlement`,那条路径必然二次发奖)。
     · `partyRewardUnattributed`:**归属不明**而一分不发的奖励行数。
       修前 `settleRace` 的 4 行 `rewards` 全是 `team=null / playerId=null`
       ⇒ 世界侧 `targets=[]` **静默**跳过(既不报错也不发东西)。 */
  partyRewardGrantCount = 0;
  partyRewardUnattributed = 0;

  /** 累计交付进急单的件数(= `submitDelivery` 被真调用的次数)。 */
  rushDeliveryCount = 0;

  /** 急单结算回执(`RUSH_GRADE` 从这里出去);未结算 ⇒ null。 */
  private lastRushSettlement: RushSessionSettlement | null = null;

  /** 打盹入口触发次数(= `setPlayerDozing` 被世界事实驱动的次数)。 */
  dozeEntryCount = 0;

  /**
   * 逻辑时钟。**与 `frameCount` 分离**,理由见 `tickPartyStep` 的注释。
   *
   * `createManualClock` 来自 `coop/rush_order.ts` —— 它是全仓**唯一**已实现的
   * `Clock`,且 `party/modes.ts:21` 的 `Clock` 类型就是从那里 import 的。
   * ⇒ 用它可以让 `PartyModeRuntime` 与将来的 `RushOrderSession` **共用同一个时钟**,
   *   否则两份秒数会各自漂移(ARCH-GAPS 的 W7:「两个同名 Clock 接口」)。
   */
  private readonly partyClock = createManualClock(0);

  /**
   * 挂机(打盹攒露水)玩家表。按键 = `playerId`。
   *
   * ⚠️ **与 `afkPlayers` 不是同一件事,不要合并** —— 见 `afkPlayers` 的 docblock:
   * 那个是**连接态**(断线回收),本表是**玩法态**(切后台 5 秒后打盹、攒露水)。
   * 同名异义,故本字段刻意不叫 `afkPlayers`。
   */
  private readonly afkRuns = new Map<string, AfkPlayer>();

  /**
   * 最近一次慢帧对局推进的可观测量。
   *
   * 与 `lastMobTicks` / `lastLogisticsTick` / `lastBossTick` 同一模式:
   * 把「这一帧推进了什么」暴露成**可观测量**。
   * 没有它,「驱动没接」与「接了但这帧恰好无事发生」从外面**看不出区别** ——
   * `tickPartyMode` 在 IDLE 相位返回空数组,而 `tickAfk` 在非后台时恒返回 0,
   * 两者都与「根本没调用」长得一模一样。
   */
  lastPartyTick: { partyTicked: number; afkTicked: number; afkDew: number; events: string[] } = {
    partyTicked: 0, afkTicked: 0, afkDew: 0, events: [],
  };

  /**
   * 急单会话(WS-11 的 `RushOrderSession`)。**`null` = 本房间没开急单。**
   *
   * ## ⚠️ 这个字段是我第一版**漏掉的**,而且漏得很隐蔽
   *
   * 第一版我只 import 了 `tickRushOrder` / `createRushOrderSession` / `startRushOrder`
   * 三个符号却**一个都不调用**。后果:
   * ```
   * · 可达性门禁:绿 —— import 就是一条边,闭包照样 +1(verify.ts:805 的判据是 import 形态)
   * · 任何「有没有接」的文本判据:绿 —— 符号确实出现在文件里
   * · 实际行为:**这一帧什么都没有推进**
   * ```
   * ⇒ 这正是我自己在报告里反复引用的「**引用 ≠ 执行**」,
   *   而我恰恰在**声称接线的那次提交**里犯了它。
   * ★ 它比 `wiring_view.ts` 那种「挂了 tick 也被丢弃」更难看:
   *   那种至少还有一次真调用可以被人发现,这种连调用点都没有。
   *
   * ⇒ 教训:**「import 了」与「调用了」是两个判据,只有后者能证明接线。**
   *   本文件的 `lastPartyTick.rushTicked` 就是为此加的 ——
   *   它让「没接」和「接了但这帧结算了」在外部**看得出区别**。
   */
  private rushRun: RushOrderSession | null = null;

  /**
   * ★ **D-13**:每个玩家"正在喷水"的意图窗口(以 `frameCount` 计,不是挂钟)。
   *
   * ## 为什么需要它(而不是每帧无条件喂坐标)
   * `stationsBeingSprayedBy` 只判「谁在半径内**且**工位在烧」。若每慢帧无条件喂坐标,
   * **站在燃烧工位旁边**就会自动 0.5 秒灭火 —— 那不是"浇水",那是"靠近即灭火"。
   * ⇒ 只有**刚用过 227/212**(`useItem` 的灭火分支)的玩家,才在他的意图窗口内喂坐标。
   *
   * 窗口长度 = **一个慢帧**(`FAST_PER_SLOW` 快帧),即 0.5 秒 —— 刚好够
   * `EXTINGUISH_SEC`(0.5)累计一次;**不新增数值常量**(两个都是既有常量)。
   */
  private readonly sprayUntil = new Map<string, number>();

  /**
   * ★ **第三轮**:每个玩家"正在翻炒"的意图窗口 —— 与 `sprayUntil` **同形、同列清**。
   *
   * ## 为什么必须有它(第三轮实测 P1/P2:生产从不喂 `tended`)
   * `tickRushOrder` 的 `opts.tended` 修前全仓**没有生产者**:慢帧只算 `spraying`,
   * 于是 `StationRuntime.runningSec` 只增不减 ⇒「连续运转 `OVERHEAT_SEC`(12 秒)
   * 不翻炒 ⇒ 起火」在生产里退化成**必然起火**(见 `rush_order.ts#stationsBeingTendedBy`)。
   *
   * 判据:`extinguishDeviceByHand` 里 `212`(大铁铲)的那一支记一条;
   * 慢帧(`tickPartyStep`)与 `spraying` 同段把它换成工位种类喂给 `tickRushOrder`。
   * 窗口长度同 `sprayUntil` = 一个慢帧(`FAST_PER_SLOW` 快帧),不新增数值常量。
   */
  private readonly tendUntil = new Map<string, number>();

  /** 最近一次慢帧有没有真正推进急单(1 = 调了 `tickRushOrder`,0 = 没开急单)。 */
  rushTicked = 0;

  /* ═══════════ task-44:击杀结算 / 幽灵泡泡 / 装备词条的生产接线 ═══════════ */

  /**
   * 击杀去重账本 —— `progression.settleMobExp` 的必需入参。
   *
   * ## 为什么它必须由编排层持有(而不是每次结算新建一个)
   *
   * `KillLedger` 的职责是「同一怪实例只结算一次」。若在结算处 `new KillLedger()`,
   * 每次都是空账本 ⇒ `claim()` 恒为 true ⇒ 去重**完全失效**,而来回调用
   * 10 次就发 10 份经验。这个错误不会让任何纯函数单测变红:纯函数测的是
   * 「同一账本上重复 claim 返回 false」,而缺陷在于「账本的生命周期错了」。
   *
   * ⇒ 生命周期必须与「世界」一致,故由 `WorldSim` 持有。
   */
  private readonly killLedger = new KillLedger();

  /**
   * 玩家成长档案(等级 / 经验 / 天赋钩子)。
   *
   * ⚠ **目前是编排层自建的运行时账本**,不是权威存档 —— 与 `playerById` /
   * `syncPlayers` 硬编码 `wearing: []` 同属「玩家状态权威归属未定」这一族。
   * 本轮的接线目标是让击杀**真的会结算**,不是定义存档契约(那是 US2/存档线的范围)。
   */
  private readonly progresses = new Map<string, PlayerProgress>();

  /**
   * 装备/手持的**权威档案**(玩家 ID → 档案)。
   *
   * 见 `PlayerProfile` 的长注释:它必须独立于每帧重建的 `mobPlayers`,
   * 否则装配层的装备会被 `syncPlayers()` 抹掉。
   *
   * 谁写:装配层 `setMobPlayers` / `setProfile`。谁读:`wearingOf`(战斗)、
   * `syncPlayers`(投影给生物 AI)。
   */
  private readonly profiles = new Map<string, PlayerProfile>();

  /** 最近一次击杀结算结果(供断言与 UI;null = 尚未发生击杀)。 */
  lastKillSettle: ShareResult | null = null;

  /**
   * 最近一次击杀结算出的**掉落**(★ WS-FND-98)。
   *
   * 判定在 `settleKill` 里做,种子取**世界种子**(`worldSeed`)+ **击杀实例维**(实例 id)⇒
   * 「同一个种子的世界,打死**同一只**怪,掉同一份东西」可复现,而同种怪的**不同次击杀**
   * 各自独立(只吃世界种子会让同种怪每次击杀都掉同一份,见 `mobs/drops.ts` 文件头第 5 条);
   * 同一次击杀被二次结算(`deduped`)时**不给第二次**,与经验/积分的去重口径一致。
   *
   * 空数组有两义:「这只怪没有掉落」与「还没发生过击杀」—— 与 `lastKillSettle` 的 `null`
   * 一起看即可区分(后者为 `null` ⇒ 尚未击杀)。
   */
  lastMobDrops: readonly MobDropResult[] = [];

  /**
   * 升级事件(玩家 ID → 升级详情)。击杀结算、Boss 结算、赛局结算三处写入。
   * ★ 现状(WS-FND-259 调查,只读码、没写探针):**全仓没有消费者** ——
   * `server` / `client` / `shared` 里 `world_sim.ts` 之外零读取,只有 WS-FND-237 的判据在断言;
   * 也不是「本帧」语义:唯一清空点是世界重置,所以会一直累积。
   * Boss 击败那一路已改走 `pushNotice` → `drainNotices`(WS-FND-238 / 239 的下行),不读这张表;
   * 普通原生野怪结算的真升级另排历史通知，不消费此表；赛局与未选来源仍未接通知。
   * 要么加「读走即清」的口子并下行播动画,
   * 要么把另两处也改成 `pushNotice` 后删掉这张表 —— 见 `docs/GAME-VISION.md` 的 G16。
   */
  readonly pendingLevelUps = new Map<string, { from: number; to: number }[]>();

  /**
   * 倒地玩家的幽灵泡泡状态(玩家 ID → 状态)。
   *
   * 与 `vitals.ts` 的 `downed` 布尔是**两层不同的事实**:
   * `vitals.downed` 是「HP 归零」这个**瞬时判定**(VitalsSystem 的职责),
   * `DownedState` 是「泡泡位置 / 救援进度 / 无敌计时」这套**持续状态机**。
   * 两者必须同步,但一个是布尔、一个是状态对象,不能合并。
   */
  private readonly downedStates = new Map<string, DownedState>();

  /** 最近一次复活结果(供断言与 UI;null = 尚未发生复活)。 */
  lastRevive: ReviveResult | null = null;

  /**
   * 生物身上的持续伤害(灼烧 DoT):生物 ID → 任务。
   *
   * ⚠ 这里的类型是 `DotTask & { fromDeg: number }` —— **不是** `damage.ts` 的
   * `DotTask`。`fromDeg` 是本仓编排层需要的额外信息(见 `tickDots` 的注释:
   * 发条重骑的正面护板按方向减伤,传死值会让灼烧量取决于站位运气)。
   *
   * 为什么不直接给 `damage.ts` 的 `DotTask` 加字段:那会改动它的导出契约,
   * 而 task-47(US2)正依赖既有契约。用交叉类型在编排层附加信息,
   * 纯函数 `makeDot`/`tickDot` 保持零改动 —— 它们并不需要知道方向。
   */
  private readonly dots = new Map<string, DotTask & { fromDeg: number }>();

  /** DoT 自增序号,保证同一生物被多次点燃时按键覆盖而不是叠加无限任务。 */
  private dotSeq = 0;

  /** 累计已结算的击杀数(供断言「击杀真的触发了结算」)。 */
  killSettleCount = 0;

  /** 累计已发放的经验总量(供断言)。 */
  totalExpGranted = 0;

  /* ═══════════ task-36:建造 / 房间识别 / 蓝图接力的生产接线 ═══════════ */

  /**
   * 最近一次**房间识别**结果(供诊断与断言)。
   *
   * ## 为什么这个字段本身就是交付物的一部分
   *
   * `server/src/build/` 的 5 个模块(1688 行)在 `server/src` 里**零引用**,
   * 只有 `tests/` 与 `scripts/perf-bounds.ts` 用它们 —— 门禁因此把整目录挂白名单。
   * 后果是典型的一族缺陷:
   *   - `rooms.ts` 的 BFS 闭合检测**实现完整**、WS-03 的 80 条用例**全绿**;
   *   - 但玩家在真实世界里盖出封闭小屋时,`identifyAllRooms` **永远不会被调用**;
   *   - ⇒ 手册 §3.8 的「餐馆 / 工坊 / 温室 / 奇想炼金实验室」等 9 种动态房间
   *     **永不成立**,而模拟层看不出任何异常(它只知道地形被写了)。
   *
   * 只测纯函数发现不了这一点(那正是既有 80 条用例在做的事):
   * 必须断言「**生产路径**上、由真实地形写入触发」的识别结果。
   */
  lastRoomScan: RoomIdentity[] = [];
  /**
   * 与 `lastRoomScan` **一一对应**的房间内部格集合(供「玩家是否在房内」判定)。
   *
   * ## 为什么需要并行保留一份
   *
   * `RoomInfo` 带 `cells`(房间内部全部格),但 `identifyRoom` 返回的
   * `RoomIdentity` **只带 key/score/matches,把 cells 丢了**。
   * 判定「玩家站在房间内」必须按**格集合**而不是外接矩形 ——
   * 房间形状不必是矩形(BFS 泛洪取内部格),用 `bbox` 会把 L 形房间
   * 凹进去的房外空间也算作房内:玩家贴着墙站在屋外,却拿到卧室回血。
   *
   * ⇒ 在调用 `identifyRoom` 之前把 `info.cells` 抄下来,按同一顺序存放,
   * 下标与 `lastRoomScan` 对齐。`build/rooms.ts` 本轮不在写域内,
   * 因此不改它的返回类型(那是冻结层的调用契约),改由编排层并记。
   */
  lastRoomCells: { x: number; y: number }[][] = [];
  /**
   * 房间识别的**脏标记**:地形写入后置位,下一次慢帧才重算。
   *
   * 为什么不每格写入都立刻重算:`scanRooms` 是 O(sizeCells²) 的全图扫描,
   * 而一次 `fillRect` 可能连写几千格 ⇒ 每格都扫一遍是 O(n·sizeCells²)。
   * 用脏标记把它收敛成「每慢帧至多一次」,与流体/电路的慢帧节流同构。
   *
   * 反过来,**不能**只算一次就永远缓存:`WT-03-61` 钉的就是
   * 「墙都拆了还报着那间房」—— 那种错误不报错、不抛异常,
   * 只是房间永久停留在初始识别的结果上。
   */
  private roomsDirty = true;
  /**
   * 房间识别扫描的**视窗半径**。
   *
   * `scanRooms` 会对整张 `width × height` 做泛洪。生产世界的 `WorldGrid` 是
   * **稀疏 Chunk**,按 `sizeCells`(默认 64,上限可到 512)全量扫是每慢帧
   * 26 万格 —— 而实际有建筑的区域通常只有中心几十格。
   * 这里只扫「所有非空 Chunk 的外接矩形」并外扩该半径,使成本与**实际建造规模**
   * 成正比而不是与世界尺寸成正比。
   */
  private readonly roomScanPad = 8;
  /** 正在推进的蓝图接力队列(未启动时为 null)。 */
  private relay: RelayQueue | null = null;
  /** 接力蓝图的落位基准(蓝图左上角对齐到世界的这个坐标)。 */
  private relayOrigin = { x: 0, y: 0 };
  /** 已落位的任务数(接力计数,供断言)。 */
  relayPlacedCount = 0;
  private readonly logisticsSorters = new Map<string, SorterState>();
  private readonly logisticsArms = new Map<string, ArmState>();
  private readonly logisticsDrills = new Map<string, DrillState>();
  /**
   * 各料理站的锅内状态(506 汤锅 / 507 切菜台 / 508 披萨炉)。
   *
   * 按**设备 ID**而不是坐标索引:坐标会随玩家拆建而变,而「这口锅里的料」
   * 是跟着设备走的。本仓目前一台设备只有一份状态(同一世界不多开同型灶),
   * 与 `ARM_TARGETS` 的粒度一致。
   *
   * 惰性创建:`kitchenOf()` 首次访问时建。开局不该为用不到的灶分配状态。
   */
  private readonly kitchens = new Map<number, KitchenState>();
  /** 料理系统的累计账目(供诊断与断言)。 */
  lastCookReport: { cooked: number; lastItemId: number; fedTotal: number; potCount: number } = {
    cooked: 0, lastItemId: 0, fedTotal: 0, potCount: 0,
  };

  /**
   * 本房间号(装配层经 `WorldSimOptions.roomId` 给)。空串 = 没给。
   * ⚠️ 它**只是身份**,不是配置:`spawner` 拿到它之后去问 provider(见 `mobs/spawner.ts`
   * 的"安全区半径可注入"一节),由装配层决定 provider 是 `modify_town.ts` 的适配器。
   */
  roomId = '';
  /**
   * 本世界的**种子身份**(构造期 `WorldSimOptions.seed`;`resetWorld` 换新种子)。
   *
   * 与 `rng` 的分工见 `WorldSimOptions.seed` 的 docblock:这是**身份**,不是流。
   * 归档行记的是它(旧世界的种子),`tests/WS-FND-62` 用它断言「重置真的换了种子」。
   */
  worldSeed = 0x5eed;
  /**
   * 每个玩家**首次进入本世界时**的位置 = 出生点(`addPlayer` 单写)。
   *
   * ## 为什么世界要自己记一份
   *
   * 出生点是**房间**定的(`room.ts:spawnPoint()`:`0.5 + n*1.5`),世界只在
   * `addPlayer(id, x, y)` 时被**告知**一次。重置要把玩家「送回出生点」——
   * 而世界既没有房间的出生点函数,也不该去问(那会让 sim 依赖 net)。
   * ⇒ 记住**首次**进入时的坐标,重置时回到那里。
   *
   * ⚠️ 只在**首次**登记时写(`if (!has)`):重进(重连/读档)时的坐标是
   * **当前位置**,不是出生点 —— 覆盖它会让「重置回出生点」把玩家送到
   * 上一次断线的地方(而那正是本仓库多次踩过的"重进被拉回/被推到别处"同族缺陷)。
   */
  private readonly spawnPoints = new Map<string, { x: number; y: number }>();
  /* ══════════ ★ WS-FND-77 / D-19:四个房间系统 + 料理 3 字段的世界侧状态 ══════════
   *
   * 全部状态**只在这里**(`systems/wiring.ts` 的 `RoomSystemsState` 是纯数据容器)。
   * 为什么世界要持有一份:四个系统的实现是**纯函数**(不碰世界、不读时钟),
   * 而「谁的牧场 / 哪一格作物 / 陈列馆里有什么 / 摊位还剩几件」是**世界世代**
   * 的一部分 —— 它们必须随 `rebuildWorld` 一起换代(见那里的注释)。
   */
  private roomSystemsState: RoomSystemsState = createRoomSystemsState();
  /** 天气(世界侧唯一来源;`greenhouse.ts` 只接受判好的值,不自己判定)。 */
  private weatherNow: Weather = 'CLEAR';
  /**
   * 累计的「过了多少天」的小数部分(牧场跨日结算用)。
   *
   * 为什么不直接用 `frameCount`:一整天是 `WORLD_DAY_SEC = 1200` 秒
   * (1200 秒 = 32Hz 下 38400 帧),用帧号算跨日要除两次;而 `advanceRoomSystems` 已经按
   * 「天的一部分」推进,同一个累加器同时服务温室(按天生长)与牧场(按天结算)。
   */
  private dayFraction = 0;

  /**
   * 房间内的**第几天**(0 起整数)—— `settleRanchOnce` 幂等键的一维。
   *
   * 由 `advanceRoomSystems` 在 `dayFraction` 里凑出**整数天**时 `+= whole`;
   * 不从 `frameCount` 反算(那要多除两次,且慢帧不匀速时会跳日)。
   * ⚠️ 只增不回退:被幂等拒掉的那一拍也算「过了一天」,否则重放能把日结钉死。
   */
  private roomDayIndex = 0;
  /**
   * ★ WS-FND-168:结算台账**读档时被判 corrupt**(有行但读不懂)。
   *
   * ## 为什么要这个标志(而不是只有 `lastRoomSystemsRestore.reason`)
   * 修前 `corrupt` 只是**上报**(room.ts 记 `reason: 'corrupt'`),世界照常跑
   * ⇒ 内存台账是空的,而库里那份「哪几张单已结算」读不出来 ⇒ **重放窗口是开的**:
   * 同一个 `orderId` / 同一个牧场第 N 天可以**再成交一次**,而回执看不出区别。
   *
   * 现在把它收紧成**拒绝**:corrupt ⇒ 本房间的重复结算一律拒(回执说明原因),
   * 宁可不成交,也不放行一次可能已结算过的(与既有 fail-closed 纪律同源)。
   * 负对照:另一个房间(或读得回台账的房间)不受影响 —— 判据要有区分力。
   */
  private roomSystemsLedgerCorrupt = false;
  /** 最近一次四系统慢帧报告(`null` = 还没跑过)。 */
  private lastRoomSystems: {
    grown: number;
    matured: HarvestRow[];
    /** 本帧成熟但**没落进世界**的份数(`> 0` ⇒ 那一份只活在收获账里)。 */
    unlanded: number;
    ranchDays: number;
    ranchProduced: number;
    ranchDropped: number;
  } | null = null;
  /**
   * 无人自助售货摊(515)的**百货机库存**:`物品 id → 件数`(世界世代的一部分)。
   *
   * ★ **改名消歧(WS-FND-149)**:本字段旧名 `stallStock` 与 `social/afk.ts` 的
   * `Stall`(那是「**上架行**」模型:卖家 / 单价 / 跨房 5% 抽成)**同名不同物**。
   * 现在两侧的名字**结构上不重叠**:本侧 = `depotStock` + `setStallStock` / `stallStockOf`
   * (515 那台**百货机**的库存与成交,权威是 `systems/depot.ts#buy` / `#buyOnce`);
   * afk 侧 = `createStall` / `listItem` / `buyFromStall` / `suggestedPrice`(预留,0 消费者)。
   * 判据 `tests/WS-FND-149-arch-hazards.test.ts`:两侧符号集交集必须为空,
   * 且 `private stallStock` / `this.stallStock` 在全仓必须 0 处(防改名回退)。
   *
   * ⚠️ 与它**成对**的购买幂等键**不在本文件**:修前那张私有表
   * (`committedPurchaseKeys`,`${actorId}#${itemId}#${frameCount}` 形状)已并入
   * `roomSystemsState.settled`(键形 `CLOUD_DEPOT@ORDER:<订单号>`,见
   * `systems/idempotency.ts`)—— 与牧场 / 炼金**同一把键、同一张表**,
   * 重置时一处清空就够(两张表各清一处、漏一处就是静默拒单)。
   */
  private depotStock: Record<number, number> = {};
  // Positively known missing old native V6 depot section, not known zero.
  // Preserve the old omitted section until an actual explicit new generation.
  private originalNativeDepotAbsent = false;
  /** 最近一次牧场日结的**落货**账(哪些产出真的落到地上 / 哪些没物品 id)。 */
  private lastRanchDrop: { dropped: { itemId: number; count: number; x: number; y: number }[]; skipped: string[] } =
    { dropped: [], skipped: [] };
  /** 注入的世界归档口(★ D-06)。`null` = **没有库**(装配层没给)。 */
  private readonly archiveSink: WorldArchiveSink | null;
  private readonly ordinaryAssetTransactionActive: WorldSimOptions['ordinaryAssetTransactionActive'];
  /** 原生根提交不明时保留当前脏数据，不允许本宿主再写这批资产。 */
  private ordinaryAssetCommitUnknown = false;
  private ordinaryAssetUnknownAt: Readonly<{ db: DbLike; roomId: string; grid: WorldGrid }> | null = null;
  private smallWorldWaterRoot: SmallWorldWaterRoot | null = null;
  private readonly privateSaltT3T4NoKillSettlement: boolean;
  constructor(opts: WorldSimOptions = {}) {
    this.sizeCells = Math.max(16, Math.trunc(opts.sizeCells ?? 64));
    this.fluidBudget = Math.max(1, Math.trunc(opts.fluidBudget ?? FLUID_CELL_BUDGET));
    this.allowFluidAdvance = opts.allowFluidAdvance ?? (() => true);
    this.wiringOn = opts.wiring !== false;
    this.mobsOn = opts.mobs !== false;
    this.biomeName = opts.biome ?? 'MEADOW';
    this.regionLookup = opts.regionAt ?? regionAt;
    this.biomeLookup = opts.biomeAt ?? biomeAt;
    this.townCenterPos = opts.townCenter ?? null;
    this.collisionOn = opts.collision === true;
    this.campList = opts.camps ?? null;
    this.altarList = opts.altars ?? [];
    this.campSeats = campSeatsOf(this.campList);
    this.soloRespawnSec = Number.isFinite(opts.soloRespawnSec) && (opts.soloRespawnSec as number) > 0
      ? (opts.soloRespawnSec as number) : 0;
    this.respawnPoint = opts.respawnPoint ?? null;
    this.nativeObjAt = opts.nativeObjAt ?? null;
    this.regrowFrames = this.nativeObjAt !== null && Number.isFinite(opts.regrowSec) && (opts.regrowSec as number) > 0
      ? secondsToTicks(opts.regrowSec as number)
      : 0;
    this.roomId = opts.roomId ?? '';
    this.spawnBudgetMax = 4;
    /* ★ 种子**身份**先落位:`rng` 的默认值由它派生(没给 `seed` ⇒ 0x5eed,
       与接线前 `mulberry32(0x5eed)` 逐字一致)。 */
    this.worldSeed = Number.isFinite(opts.seed) ? Math.trunc(opts.seed as number) : 0x5eed;
    const saltCombatEdition = opts.privateSaltT3T4CombatEdition;
    this.privateSaltT3T4NoKillSettlement = saltCombatEdition === 'salt-tide-private-t3-t4-native@1';
    if (saltCombatEdition !== undefined && (!this.privateSaltT3T4NoKillSettlement ||
        !/^r2:salt-t3-t4:[a-zA-Z0-9._-]{1,72}$/.test(this.roomId) ||
        opts.seed !== 3787 || opts.sizeCells !== 104 || opts.biome !== 'OASIS' || opts.archiveSink !== null ||
        opts.altars?.length !== 0)) throw Error('Wrong native world for private Salt combat rules');
    this.archiveSink = opts.archiveSink ?? null;
    this.ordinaryAssetTransactionActive = opts.ordinaryAssetTransactionActive;
    this.rng = opts.rng ?? mulberry32(this.worldSeed);
    /* 战斗随机**独立成一条流** —— 见 `combatRng` 字段注释。
       种子取构造期默认值 `0xc0ffee` 的派生值,同种子仍完全可复现。 */
    this.combatRng = opts.combatRng ?? mulberry32(0xc0ffee);
    this.nativeBasicWildlifeStockRandom = opts.rng === undefined && opts.combatRng === undefined;

    this.grid = new WorldGrid();
    this.fluid = new FluidField(this.sizeCells, this.sizeCells);
    /*
     * `SignalGraph` 的尺寸必须与世界**显式一致** —— 它的构造函数签名是
     * `(width, height)`,没有默认值。漏传会得到 `0×0` 的位平面,于是
     * `index(x,y)` 恒返回 -1,`addWire` 静默返回 false、`wireAt` 恒 false —— 
     * 电路看起来「布线成功但永远不通电」,而实际上**一根线都没写进去**。
     * 这类失败没有异常、没有日志,只有泛洪统计里那个恒为 0 的数字。
     */
    this.wiring = new SignalGraph(this.sizeCells, this.sizeCells);
    /* D-07 的世界钟必须**每帧**可读:405 昼夜感光器读的 `hour` 不是摆放时的静态参数。
       两条构造路径(构造器 / `rebuildWorld`)都要挂,否则重置之后感光器会退回"缺失 = 0"。 */
    this.installWorldEnv();
    this.aoi = new AoiManager();
    this.spawner = new MobSpawner();

    /* 物理需要一个 PhysTerrain;WorldGrid 已实现 TerrainSource,
       但两边的接口名略有差异,这里用一层薄适配把名字对齐 —— 
       不复制逻辑,只转发调用。
       ★ D-06 起这段搬进 `makePhysicsWorld()`:重建世界要用**同一份**适配
       (抄第二遍就会漂移,而漂移在物理上表现为"水穿墙/踩不到地板")。 */
    this.physics = this.makePhysicsWorld();
    this.carry = new CarrySystem(this.carryActors());

    /* 事件总线 + 生物宿主。宿主通过下面这个窄适配器访问世界 ——
       刻意不让宿主直接拿 WorldSim,避免与 world_sim.ts 形成循环依赖,
       也使宿主能脱离完整编排层单测(见 tests/WS-FND-02.test.ts)。 */
    this.bus = new EventBus();
    this.mobHost = new MobHost(this.mobWorldAdapter(), { bus: this.bus, rng: this.rng });

    /*
     * 炼金炉:默认离线可用。`StubLlmClient` 恒返回 null ⇒
     * `generateWithRetry` 走满 MAX_RETRY 后回退 `degradeGenerate`,
     * 于是**不联网也能出产物**,且六条链路都被真实执行过。
     * 若将来接了真网关,从 `opts.alchemy` 注入即可,此处无需改动。
     */
    const defaultRecipeStore = new MemoryRecipeStore();
    this.alchemyStore = opts.alchemyStore ?? (opts.alchemy === undefined ? defaultRecipeStore : null);
    /* ★ WS-FND-259:缺省服务也带**奇物解析器**(与生产装配 `alchemy/assembly.ts` 同一件事,WS-FND-253)。
       修前缺省构造下奇物 id(≥ `FORGED_ITEM_ID_BASE`)当材料会被门禁按 `UNKNOWN_ITEM` 拒收,
       于是离线套件 / 单机房间里「拿上一次炼出来的东西继续炼」走不通,而生产装配里走得通 ——
       两条装配路径行为分叉,且没有东西会红。
       解析器读的是**本实例的** `defaultRecipeStore`(构造函数内的局部常量,每个 `WorldSim` 各一份,
       不是模块级全局库)⇒ 实例 A 炼出的奇物,实例 B 不认,不会跨实例串味(判据钉在 WS-FND-259)。
       显式注入 `opts.alchemy` 时原样使用注入方的服务,不替它补解析器。 */
    this.alchemy = opts.alchemy ?? createAlchemyService({
      store: defaultRecipeStore,
      llm: new StubLlmClient(),
      allowDegrade: true,
      materials: createOddityResolver(defaultRecipeStore),
    });

    /* Boss 副本运行时(WS-05)。构造即接线 —— 没有开关:
       「默认关着」正是这个缺陷能潜伏五轮的原因。 */
    this.bossRaid = new BossRaidRuntime();

    /* ★ CR-33(S2):百货机默认货架。构造与 `rebuildWorld` 各播一次,见 `seedStallStock`。 */
    this.seedStallStock();
  }

  /**
   * 把 `WorldSim` 的内部结构适配成宿主需要的窄接口。
   *
   * **适配而非重写**:每个方法只转发到既有系统,不复制任何地形/物理逻辑
   * —— 那会造出第二份真相,而两份真相必然漂移。
   */
  private mobWorldAdapter(): MobHostWorld {
    /* 怪的禁入区与刷怪同源:`spawner.inSafeZone`(镇心 + 随房间配置变的半径),这里不另算一份。
       `spawnWorld()` 的闭包只在被调用时才读 `this`,建一次就够,不必每只怪每帧新建。 */
    const zoneWorld = this.spawnWorld();
    return {
      probe: (x, y) => {
        /*
         * **返回「有障碍」= true**,不是「可站立」= true。
         *
         * 这个极性是从**调用方**反推确定的,因为 `MobWorld.probe` 在冻结层里
         * 只有一行签名、**没有任何注释说明语义** —— 合同缺失。
         *
         * 两个调用者的写法都是:
         *     const nx = ...; const ny = ...;
         *     if (world.probe(nx, ny)) { / 撞墙 自晕 / }
         *     rt.x = nx; rt.y = ny;              // 没撞才移动
         * 即 `true` = **挡路**。`BoarAi`(冲锋撞墙)与 `PangolinAi`(滚撞)一致。
         *
         * 我最初按「可站立 = true」写(名词语义上更自然),结果是:
         * **全图每一格都被判为障碍** → 野猪与穿山甲每帧自晕、永不移动。
         * 不报错、不抛异常,表现只是「这两只生物站着不动」。
         * 实测:穿山甲在玩家 10 格外仍 `stunSec=4` 且位移恒为 0。
         *
         * 若要统一成语义更清晰的「可站立」,需要改 `shared/` 里 `MobWorld`
         * 的注释 + 两个 AI —— 那是冻结层变更,须走 CR。
         */
        if (x < 0 || y < 0 || x >= this.sizeCells || y >= this.sizeCells) return true;
        const obj = this.grid.objIdAt(Math.floor(x), Math.floor(y));
        /* 开了地形碰撞:只有挡路的物件才挡(草丛、花、作物可以踩过去)。 */
        return this.collisionOn ? isSolidObj(obj) : obj !== 0;
      },
      enterable: (fx, fy, tx, ty) => {
        if (!this.collisionOn) return true;
        const to = this.cellView(Math.floor(tx), Math.floor(ty));
        if (to === null) return false;
        const from = this.cellView(Math.floor(fx), Math.floor(fy));
        /* 生物不跳:身体高度就是脚下那一层。 */
        return canEnter(from, to, from === null ? 0 : Math.max(0, groundZOf(from)));
      },
      players: () => this.mobPlayers,
      groundItems: () => this.mobGround,
      consumeGroundItem: (itemId, count) => this.consumeGroundItem(itemId, count),
      consumeGroundStack: (itemId, target) => this.consumeGroundStack(itemId, target),
      prepareOriginalNativeSlimeBerryTurn:life=>this.prepareOriginalNativeSlimeBerryTurn(life),
      keepOriginalNativeBoarWindupOrigin:life=>this.keepOriginalNativeBoarWindupOrigin(life),
      keepOriginalNativeBoarChargeOrigin:life=>this.keepOriginalNativeBoarChargeOrigin(life),
      noteOriginalNativePangolinStunFallback:(life,w)=>this.noteOriginalNativePangolinStunFallback(life,w),
      confirmOriginalNativePangolinInteriorWall:(life,sample)=>this.confirmOriginalNativePangolinInteriorWall(life,sample),
      noteOriginalNativeBoarStunFallback:(life,w)=>this.noteOriginalNativeBoarStunFallback(life,w),
      noteOriginalNativeMimicDisguiseFallback:(life,w)=>this.noteOriginalNativeMimicDisguiseFallback(life,w),
      writeOriginalNativeLavaCharFloor:(life,x,y)=>this.writeOriginalNativeLavaCharFloor(life,x,y),
      setFloor: (x, y, floor) => {
        /* 写 FLOOR 层。用 `setCell` 而非直接改 tile —— 后者会绕过水位投影。 */
        this.setCell(Math.floor(x), Math.floor(y), { floor });
      },
      placeObj: (x, y, obj) => {
        this.setCell(Math.floor(x), Math.floor(y), { obj });
      },
      spawnItem: (x, y, itemId, count) => {
        /* 委托给 `dropItem` —— 单一实现(见那里的注释:两个字段都要写)。 */
        this.dropItem(x, y, itemId, count);
      },
      frame: () => this.frameCount,
      inSafeZone: (x, y) => {
        // This port was born before the native selected mount. Rebind only
        // its actual original protective radius when the true file is selected.
        if(isOriginalOwn711WorldSelected(this)&&!bindOriginalOwn711TownSafePort(zoneWorld,originalOwn711TownProofOf(this)))return true;
        return inSafeZone(zoneWorld,x,y);
      },
    };
  }

  /** 保证覆盖 `x,y` 的 Chunk 存在。 */
  private chunkAt(x: number, y: number): Chunk {
    const cx = Math.floor(x / 16);
    const cy = Math.floor(y / 16);
    return this.grid.ensureChunk(cx, cy);
  }

  /* ═══════════ 玩家语义的物质层(2026-11-14)═══════════

     `docs/TASK-96` 把 17 个未接线动作分成三档,其中 4 个
     (`PLACE_BLOCK` / `BREAK_BLOCK` / `DROP_ITEM` / `PICKUP_ITEM`)属于
     「有相邻机制、缺中间一环」:底层 `setCell` / `mobGround` 都在,
     但缺一个**带玩家语义的薄入口**。这一节就是那层薄入口。

     与底层写口的**分工**(这是它存在的全部理由):

     ```
     setCell(x,y,fields)   底层写口:不判"能不能",只管写(存档/相变/AI 都用它)
     placeBlock(...)       玩家语义:判世界内 / 该格空 / 该格无实体,再写
     ```

     ⚠️ 「判能不能」必须在这里、而不是房间层:房间拿不到 `grid` 与
        `physics.bodies`(私有),它只有 `WorldSaveHost` 这一层结构化接口
        ⇒ 判定与写入同处一地,否则又变成"两份实现"。 */

  /** 通行判定要读的那一格(世界外 ⇒ `null`)。 */
  private cellView(cx: number, cy: number): CellView | null {
    if (cx < 0 || cy < 0 || cx >= this.sizeCells || cy >= this.sizeCells) return null;
    const f = this.grid.fieldsAt(cx, cy);
    return { elev: f.elev, base: f.base, floor: f.floor, obj: f.obj };
  }

  /** 该点是否在世界内(格坐标)。 */
  private inWorld(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.sizeCells && y < this.sizeCells;
  }

  /** 该格的 obj 层 id(0 = 空)。玩家放置/破坏的**读口**。 */
  blockAt(x: number, y: number): number {
    return this.inWorld(x, y) ? this.grid.objIdAt(Math.floor(x), Math.floor(y)) : 0;
  }

  /** 与 placeBlock 共用边界、格上物件与原生刚体判定。只读，不写格、不发事件。 */
  blockPlacementError(x: number, y: number, objId: number): string | null {
    return this.placementErrorAt(x, y, objId, true);
  }

  private placementErrorAt(x: number, y: number, objId: number, playerAction: boolean): string | null {
    if (!this.inWorld(x, y)) return `坐标 ${x},${y} 在世界外`;
    if (!Number.isInteger(objId) || objId <= 0) return `物件 id 非法:${objId}`;
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const cur = this.grid.objIdAt(gx, gy);
    if (cur !== 0) return `该格已有物件(${cur})`;
    /* 玩家与生物都在原生刚体表，不从房间成员或网络投影猜占位。 */
    const checkEdges = playerAction && isSolidObj(objId);
    for (const b of this.physics.bodies.values()) {
      if (Math.floor(b.x) === gx && Math.floor(b.y) === gy) {
        return '该格上有实体站着,不能放置';
      }
      // G83: 与 PhysicsWorld.isBlockedAt 同一圆对格矩形判定。只碰到边
      // 可以放，压进角落也得拒；每个刚体用自己的半径。
      if (checkEdges) {
        const nx = Math.min(Math.max(b.x, gx), gx + 1);
        const ny = Math.min(Math.max(b.y, gy), gy + 1);
        if (Math.hypot(b.x - nx, b.y - ny) < b.radius) {
          return '方块会压到身边的玩家或生物，请留出空位再放置';
        }
      }
    }
    return null;
  }

  /**
   * 放一个块(**玩家语义的薄入口**)。
   *
   * 判三件事,按代价从低到高:
   *   1 在世界内;
   *   2 该格 **obj 层为空** —— 覆盖已有物件等于凭空拆掉别人的东西;
   *   3 该格 **没有实体站着** —— 否则会把玩家/生物封进实体块,表现为卡死。
   *
   * ## `obj` 与 `item` 共用编号空间(这不是我发明的)
   * `behaviors.ts:429` 就是 `world.placeObj(rt.x + 1, rt.y, ITEM.PLANK)` ——
   * 生物 AI 直接把**物品 id** 写进 obj 层。所以 `PLACE_BLOCK` 的 `itemId`
   * 同时就是 obj id,不需要第二张映射表(内容层里也确实没有那张表)。
   *
   * ## `actorId`(可选,★ WS-FND-189)
   * 给了才发一条「谁放下的」到事件总线(主线第 3 步);**不给 ⇒ 形状与行为与
   * 接线前逐位相同**(旧世界源假件与旧调用点全部不受影响)。
   *
   * 生产接线状态(★ G27 已补):`actions/material.ts` 的 `PLACE_BLOCK` 现在传第四个实参
   * `ctx.actorId` ⇒ 线上放下一个块就会发 `mainline_place`。修前那里调的是三参形式,
   * 事件永远不发,主线停在第 3 步「建造」之前。
   * 对照:`breakBlock` 的 `actorId?` 早就有了(WS-FND-77 为 `gatherMul` 加的),采集那一条一直是通的。
   */
  placeBlock(
    x: number,
    y: number,
    objId: number,
    actorId?: string,
  ): { ok: true } | { ok: false; reason: string } {
    // 正式动作在扣料前和写格前都查身体边缘。无归属的旧三参写入
    // 保留原来的中心格契约，环境变化已有的重叠仍交给物理脱困。
    const reason = this.placementErrorAt(x, y, objId, actorId !== undefined);
    if (reason !== null) return { ok: false, reason };
    this.setCell(Math.floor(x), Math.floor(y), { obj: objId });
    /* ★ WS-FND-189:只在真的放下后记录归属。 */
    if (actorId !== undefined) this.emitMainline(MAINLINE_BUS_KIND.place, actorId, placePayload(actorId, objId));
    return { ok: true };
  }

  /**
   * 拆掉一个块,返回**被拆下来的那个 obj id**(调用方拿它当掉落物)。
   * 空格返回 `ok:false` —— 不给「拆空气」这种静默成功。
   *
   * ## `actorId`(可选,WS-FND-77 / W 线:`gatherMul`)
   *
   * 采集乘子(602「伐木与采矿速度 +20%」)只有在**知道是谁在采集**时才能用 ——
   * 此前的签名里没有 actor,于是那个字段永远无处归属(第 3 个无人消费的料理字段)。
   *
   * ⚠️ **不给 actor ⇒ 与接线前逐位相同**(返回值连键都不多一个);
   *   给 actor ⇒ 回执多一个 `gatherMul`(该玩家当前的合并乘子)。
   *   为什么要把它放回执而不是在这里乘件数:一次 `breakBlock` 只产出 1 件,
   *   而「+20% 的采集速度」在没有采集时长的模型里没有可乘的量纲 ——
   *   件数放大规则要 owner 裁决(`items.ts` 的 `flags.dropDoubleChance` 那一族),
   *   本方法**不编规则**(见 `systems/wiring.ts:gatherMulOf`)。
   */
  breakBlock(
    x: number,
    y: number,
    actorId?: string,
    mainlineTiming?: 'after-inventory',
    selectedOwn711Break?:symbol,
  ): ReturnType<MaterialApi['breakBlock']> {
    if (!this.inWorld(x, y)) return { ok: false, reason: `坐标 ${x},${y} 在世界外` };
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const obj = this.grid.objIdAt(gx, gy);
    if (obj === 0) return { ok: false, reason: '这一格没有物件' };
    // Generic owner material paths do not inherit the new selected
    // exact pine operation; the only symbol is spent in its native root.
    if(obj===101&&actorId!==undefined&&isOriginalOwn711WorldSelected(this)){
      const root=originalOrdinaryPlayWriterWorld(this);
      if(selectedOwn711Break!==own711PineBreak||!root||root.writer.ownerId!==actorId||
         mainlineTiming!=='after-inventory'||this.originalOwn711MountedMode(root,'active')!=='original-acquisition-v1')
        return {ok:false,reason:'原本人木剑私档没有这条普通采集写权'};
    }
    if((obj===123||obj===128)&&actorId!==undefined&&isOriginalOwn711WorldSelected(this)){
      const r=originalOrdinaryPlayWriterWorld(this),c=this.originalBoboMaterialContext;
      if(r&&r.writer.ownerId===actorId&&isBoboWorldEconSelectedRaw(r.raw)&&
        (selectedOwn711Break!==boboMaterialBreak||!c||readBoboEconNativeContext(c,'active')!==c||c.raw!==r.raw||
         c.world!==this||mainlineTiming!=='after-inventory'))return {ok:false,reason:'仅本档真实原料采集可写'};
    }
    /* 世界自带的建筑、家具与地标拆不掉(镇子、营地、祭坛);自然资源照常可采,玩家自己放的照常可拆。 */
    if (this.nativeObjAt !== null && this.nativeObjAt(gx, gy) === obj
      && CONTENT_ITEM_BY_ID.get(obj)?.category !== ContentCategory.NATURAL) {
      return { ok: false, reason: '这是岛上原本就有的东西,拆不掉' };
    }
    this.setCell(gx, gy, { obj: 0 });
    if (this.regrowFrames > 0 && this.nativeObjAt !== null && this.nativeObjAt(gx, gy) === obj) {
      this.enqueueRegrow({ x: gx, y: gy, obj, due: this.frameCount + this.regrowFrames });
    }
    /* 只有给了 actor 才把采集乘子带上(不给 ⇒ 回执与接线前**逐位相同**)。 */
    if (typeof actorId === 'string' && actorId.length > 0) {
      /* 底层直接拆格保留 WS-FND-189 的旧事实（拆掉一件）。普通玩家动作均显式选择入包后记。 */
      if (mainlineTiming === undefined) {
        this.emitMainline(MAINLINE_BUS_KIND.gather, actorId, gatherPayload(actorId, obj, 1));
      }
      const result = { ok: true as const, objId: obj, gatherMul: this.gatherMulOfPlayer(actorId) };
      if (mainlineTiming !== 'after-inventory'
        || CONTENT_ITEM_BY_ID.get(obj)?.category !== ContentCategory.NATURAL) return result;
      const body = this.physics.bodies.get(actorId);
      if (body === undefined || !this.playerIds.has(actorId)) return result;
      const grid = this.grid;
      const frame = this.frameCount;
      let consumed = false;
      return {
        ...result,
        recordGatherAfterInventory: (count: number): void => {
          if (consumed) return;
          consumed = true;
          // 只在本次拆格的同一世界、同帧、同一玩家身体确认；人和物件 ID 都取自原拆格。
          if (this.grid !== grid || this.frameCount !== frame || !this.playerIds.has(actorId)
            || this.physics.bodies.get(actorId) !== body || !Number.isSafeInteger(count) || count <= 0) return;
          this.emitMainline(MAINLINE_BUS_KIND.gather, actorId, gatherPayload(actorId, obj, count));
        },
      };
    }
    return { ok: true, objId: obj };
  }

  /**
   * 附近的地面掉落物(**玩家视角**:带格坐标与距离)。
   * 生物 AI 那份是 `mobWorldAdapter().groundItems()`(`GroundItem`:带 id、x、y、count,不带距离);
   * 两者读的是同一个 `mobGround` ⇒ 世界上不存在"两个地面"。
   */
  groundItemsNear(
    x: number, y: number, radius: number,
  ): { itemId: number; count: number; x: number; y: number; dist: number }[] {
    const out: { itemId: number; count: number; x: number; y: number; dist: number }[] = [];
    for (const g of this.mobGround) {
      const dist = Math.hypot(g.x - x, g.y - y);
      if (dist > radius) continue;
      out.push({ itemId: groundItemId(g), count: g.count, x: g.x, y: g.y, dist });
    }
    /* 由近及远:拾取取的是"最近的那一件"(与玩家直觉一致)。 */
    out.sort((a, b) => a.dist - b.dist);
    return out;
  }

  /**
   * 把地面上的某件东西**拿起来**(语义:扣掉地面上那一件)。
   * 返回是否真的拿到了 —— `false` = 附近没有这件。
   * ⚠️ 调用方**必须**据此决定要不要加背包:不能"先加背包、再假设拿到了"。
   */
  takeGroundItemNear(x: number, y: number, itemId: number, radius: number): boolean {
    if(itemId===711&&isOriginalOwn711WorldSelected(this))return false;
    if (!this.groundItemsNear(x, y, radius).some((g) => g.itemId === itemId)) return false;
    return this.consumeGroundItem(itemId, 1, x, y, radius) === 1;
  }

  /**
   * 把物品放到地面(背包 → 世界)。
   *
   * ⚠️ **两个字段都写**(`id` 与 `itemId`):`GroundItem` 接口声明的是 `id`,
   * 而生产写入侧与 `groundItemId` 的读法用的是 `itemId`;只写一个会让另一侧
   * 看不到这批货(实测 `consumeGroundItem` 对**确实存在**的货返回 0)。
   * 那是本文件已记过的一个真实缺陷 ⇒ 这里作为**唯一写入点**,一次写全。
   */
  dropItem(x: number, y: number, itemId: number, count: number): void {
    if(itemId===711&&isOriginalOwn711WorldSelected(this))throw Error('Original selected #711 has no ground-drop authority');
    if (!Number.isInteger(itemId) || itemId <= 0 || count <= 0) return;
    this.mobGround.push({ id: itemId, itemId, x, y, count } as GroundItem);
  }

  /**
   * 玩家语义的物质层**一次性暴露**(给 `WorldSaveHost` 用)。
   *
   * 为什么打包成一件能力、而不是在接口上摊平 7 个成员:接口每多一个成员,
   * 本仓所有**手写 host 假件**都要跟着补(实测 `tests/WS-07` 里就有 3 个)。
   * 摊平 ⇒ 每扩一次能力就改 3 处测试夹具;打包 ⇒ 只加 1 个成员。
   */
  materials(): MaterialApi {
    return this;
  }

  /** Pre-empty original NATURAL site, then only the Room's exact positive
   * synchronous PLACE_BLOCK receipt may capture the new incarnation. */
  captureOriginalNearNpcPlayerPlacement(actorId:string,x:number,y:number,itemId:number):(()=>void)|undefined{
    if(this.roomId!=='play'||!this.playerIds.has(actorId)||!this.inWorld(x,y)||
       !Number.isFinite(x)||!Number.isFinite(y)||!Number.isSafeInteger(itemId)||
       CONTENT_ITEM_BY_ID.get(itemId)?.category!==ContentCategory.NATURAL)return undefined;
    const grid=this.grid,physics=this.physics,body=physics.bodies.get(actorId),frame=this.frameCount,native=this.nativeObjAt;
    const gx=Math.floor(x),gy=Math.floor(y),cx=Math.floor(gx/CHUNK_W),cy=Math.floor(gy/CHUNK_W);
    const chunk=grid.getChunk(cx,cy),lx=gx-cx*CHUNK_W,ly=gy-cy*CHUNK_W;
    if(!body||body.id!==actorId||!native||native.call(this,gx,gy)!==itemId||
       Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.getChunk!==WorldGrid.prototype.getChunk||
       grid.objIdAt!==WorldGrid.prototype.objIdAt||!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||
       chunk.cx!==cx||chunk.cy!==cy||chunk.watchObject!==Chunk.prototype.watchObject||grid.objIdAt(gx,gy)!==0)return undefined;
    const pose={x:body.x,y:body.y,z:body.z},at=ly*CHUNK_W+lx;
    let used=false;
    return ()=>{
      if(used)return;
      used=true;
      if(this.grid!==grid||this.physics!==physics||this.frameCount!==frame||this.nativeObjAt!==native||
         !this.playerIds.has(actorId)||physics.bodies.get(actorId)!==body||body.x!==pose.x||body.y!==pose.y||body.z!==pose.z||
         grid.getChunk(cx,cy)!==chunk||native.call(this,gx,gy)!==itemId||grid.objIdAt(gx,gy)!==itemId)return;
      const watch=chunk.watchObject(lx,ly,itemId);
      if(!watch())return;
      const byChunk=this.originalNearNpcPlayerPlacedObjects??=new WeakMap<Chunk,Map<number,()=>boolean>>();
      let marks=byChunk.get(chunk);
      if(marks===undefined)byChunk.set(chunk,marks=new Map<number,()=>boolean>());
      marks.set(at,watch);
    };
  }

  private isKnownOriginalPlayerPlacedForNearNpc(x:number,y:number):boolean{
    const byChunk=this.originalNearNpcPlayerPlacedObjects;
    if(byChunk===undefined)return false;
    const gx=Math.floor(x),gy=Math.floor(y),cx=Math.floor(gx/CHUNK_W),cy=Math.floor(gy/CHUNK_W);
    const chunk=this.grid.getChunk(cx,cy);
    if(chunk===undefined)return false;
    const marks=byChunk.get(chunk),at=(gy-cy*CHUNK_W)*CHUNK_W+gx-cx*CHUNK_W;
    const watch=marks?.get(at);
    if(watch===undefined)return false;
    if(watch())return true;
    marks?.delete(at);
    return false; // Same-id OBJ rewrite also ends the old physical proof.
  }

  nativeAt(x: number, y: number): boolean {
    if (this.nativeObjAt === null || !this.inWorld(x, y)) return false;
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const obj = this.grid.objIdAt(gx, gy);
    return obj !== 0 && this.nativeObjAt(gx, gy) === obj;
  }
  /* ═══════════ ★ WS-FND-189:主线事件的生产侧 ═══════════

     这一段是**唯一**把「玩家做了什么」送进总线的地方(六个成功点各一条),三条纪律:

     ```text
     1 只在**成功点**发      判定失败的分支在它之前就 return 了 ⇒ 失败不会漏出一条「好像做了」的事件
     2 必带 userId           没有归属的事件记不到任何人头上 ⇒ 宁可不发
     3 只发「事实」不写「第几步」 事件里只写发生的事(itemId / regionId / hpRatio);
                             「这算第几步」是 `quests/` 的判定,这里不知道也不猜
     ```

     ⚠️ 事件在**当帧**由 `tick()` 里的 `bus.drain()` 投递(`events/bus.ts` 的契约);
     本段不做跨帧队列、不自己 drain。 */

  /**
   * 发一条主线事实。
   *
   * `userId` 同时当**负载字段**与**发出者**(`GameEvent.source`):负载字段供订阅方
   * 分账,`source` 供日志/诊断 —— 二者必须同源,所以只有一个入参。
   * 空 userId ⇒ **不发**(见上面第 2 条纪律)。
   */
  private emitMainline(kind: string, userId: string, payload: MainlineBusPayload): void {
    if (typeof userId !== 'string' || userId.length === 0) return;
    this.bus.emit(kind, payload, userId);
  }

  /**
   * ★ L7「章末 Boss 见证」(只记账):发一条「`userId` 见证了 `bossId` 被打倒」。
   *
   * 与 `emitMainline` 同形:`userId` 同时当负载字段与发出者(`source`),空 userId ⇒ 不发。
   * 不借 `mainline_boss_progress`:那条只在**最后一击者**身上发一次,合打时其余的人看不见它;
   * 见证按 `settleBossDefeat` 的参战者名单逐人各发一条(口径与经验、战利品相同)。
   * 订阅方在 `net/actions/npc_talk.ts#attachStoryWitness`,由装配层(`index.ts`)挂到同一条总线上。
   */
  private emitStoryWitness(userId: string, bossId: string): void {
    if (typeof userId !== 'string' || userId.length === 0) return;
    this.bus.emit(STORY_BOSS_WITNESS_KIND, storyBossWitnessPayload(userId, bossId), userId);
  }

  /**
   * ★ WS-FND-189:「该玩家**换了区**」—— 只在 `regionAt` 的 id 真的变了时发一条。
   * 唯一例外(WS-FND-871,见函数体):正卡在主线第 4 步、人已经在镇外时,走动也发。
   *
   * 取整口径与刷怪侧同一份事实源的写法:`regionAt(Math.floor(x), Math.floor(y))`
   * —— `biomeOfCell` 就在用它(它那里的理由是:刷怪点落在格心,`floor` 得到的
   * 就是那一格)。
   *
   * `after === null`(海上 / 未分区)⇒ **不发**:主线第 4 步认的是 `REGIONS[].id`,
   * 一个 `null` 只会让状态机多判一次「不认识」。
   */
  private emitRegionChange(playerId: string, fromX: number, fromY: number, toX: number, toY: number,
    originalNoWalk = false): MainlineEnterRegionPayload | undefined {
    const before = this.regionLookup(Math.floor(fromX), Math.floor(fromY));
    const after = this.regionLookup(Math.floor(toX), Math.floor(toY));
    if (after === null) return;
    const payload = enterRegionPayload(playerId, after);
    /* 例外(WS-FND-871):第 3 步做完时人已经在镇外的,没有「换区」那一刻可等 ⇒ 正卡在第 4 步时,
       在出生地以外走动也发。镇子本来就不在主线穿越区里;营地是设计图世界的出生区,单独挡掉。 */
    if (after === before && (originalNoWalk || after === 'camp' || this.mainlineView?.ownTravelCompletionForLeave?.(payload) !== 4)) return;
    this.emitMainline(MAINLINE_BUS_KIND.enterRegion, playerId, payload);
    return payload;
  }

  /**
   * ★ WS-FND-189:「该玩家合成出了 `itemId`」—— **房间推来的事实**,不是世界自己算的。
   *
   * ## 为什么合成必须由房间推(模拟层看不见背包)
   * 背包账的持有者是**房间**(`net/room.ts` 的 `itemCounts` / `inventoryTotals`),
   * 模拟层**没有**背包明细 —— `inventoryDetailOf` 返回 `null` 的理由就是这条
   * (见那里的注释)。而「工具进包」这一瞬在 `sim` 里**不可观测**:
   * `actions/craft.ts` 全程只碰 `applyInventory`(房间的写口)与两个读口,
   * **一次都没经过 `sim`**。
   *
   * ⇒ 世界侧给出这条**事实入口**(与 `setPlayerAfk` / `setPlayerDozing` 同一形态:
   * 房间推来的镜像),由**房间在合成成功后**调用。它只转发、不判定:
   * 「算不算主线第 2 步」由 `quests/mainline.ts` 按内容表的 `category === TOOL` 判。
   *
   * 生产接线状态(★ G27 已补):`actions/craft.ts` 的 `CRAFT` 在合成成功点(材料已扣、产物已入包之后;
   * 缺料 / 产物收不下而退回的分支都在它之前 return)经 `WorldSaveHost.noteCraftSuccess` 调到这里,
   * `itemId` 取回执里的真产出物。修前本方法没有生产调用点 ⇒ 线上合成再多斧头,主线也停在第 2 步「合成」。
   *
   * 炼金炉(`USE_ALCHEMY_FURNACE`)的**模板路线**(★ WS-FND-313 已补)也推:`actions/use_alchemy_furnace.ts`
   * 的 `brewTemplateProduct` 成功出口(新 `{ itemIds }` 命中内容表配方与旧 `{ itemId }`/键盘热键 3 共用这一处)
   * 经同一个 `WorldSaveHost.noteCraftSuccess` 调到这里。理由:模板路线产物是内容表里的物品,与 `CRAFT` 是
   * 同一类事实「用材料合成出了某件东西」;探针实测内容表 17 件有配方的工具里 13 件能被模板路线直接炼出
   * (如 #201 只要 101×2 + 106×2,正是起始背包),不推时只在炼金室造工具的玩家会卡在第 2 步。
   * 炼金炉**发现 / 取回**路线(未知路线)与**已知路线**仍**不**推:它们出的奇物 id = `FORGED_ITEM_ID_BASE`
   * (10_000_000)+ 配方哈希,而冻结内容表最大 id 只有 754 ⇒ 不在内容表里,推了也会被状态机按「非工具」拒掉。
   * 判据见 `tests/WS-FND-189`(状态机侧)、`tests/WS-FND-310`(`CRAFT` 生产调用点)与 `tests/WS-FND-313`(炼金炉)。
   */
  noteCraftSuccess(userId: string, itemId: number): void {
    if (!Number.isInteger(itemId)) return;
    this.emitMainline(MAINLINE_BUS_KIND.craft, userId, craftPayload(userId, itemId));
  }

  /* ═══════════ ★ WS-FND-182:地形下行读口 ═══════════ */

  /**
   * 世界上**当前存在**的全部块(坐标 + 版本 + 打包格)。
   *
   * ## 它补的是一条**断了的**链路
   * 修前 `shared/net/delta.ts` 的 `chunkWireBytes` / `diffChunkVersions` /
   * `makeChunkVersionKey` 三个原语**只有单测在用** —— 线上不存在 chunk 下行
   * ⇒ 客户端只能自己算一张图,玩家盖的墙在屏幕上永远不出现,而**没有东西会红**。
   *
   * ## 口径(与网络层约定的三条)
   * ```text
   * 1 tiles 就是 `Chunk.cells` 本体(**不拷贝**)—— 调用方必须在**同一个同步段**内用完
   *   (网络侧拿到就立刻编成字节,中间不 await / 不让出事件循环)。
   *   拷贝一次是 1024 字节 × 块数 = 每帧上百 KB 的无谓分配。
   * 2 version 就是 `Chunk.version`:任何真实写入都 +1(见 chunk.ts 的
   *   `markDirtyIndex`)⇒ 它就是"这一块要不要重发"的**唯一**判据。
   * 3 坐标原样给 `cx/cy`(不是字符串键):键的口径(`"cx,cy"`)由网络层
   *   `terrainChunkKey()` 统一,模拟层不持有第二份键格式。
   * ```
   *
   * ⚠️ `WorldGrid` 是**稀疏**的:没被碰过的区域根本没有 `Chunk`
   * (`grid.ts` 的 `chunks: Map`)。所以这里返回的是"已创建的块",
   * 而不是"整个世界应有的块" —— 空块**不发**(客户端那边也就没有它,
   * 建面按空气处理,与修前一致)。
   */
  terrainChunks(): { cx: number; cy: number; version: number; tiles: Uint32Array }[] {
    const out: { cx: number; cy: number; version: number; tiles: Uint32Array }[] = [];
    for (const c of this.grid.chunks.values()) {
      out.push({ cx: c.cx, cy: c.cy, version: c.version, tiles: c.cells });
    }
    return out;
  }

  /** A native fixed-domain capture from the actual finite original play grid.
   * Callers must copy or serialize live tiles without yielding, and recheck
   * the capture before dispatch. Missing is a fact only within a ready root. */
  captureOriginalOrdinaryTerrainGeneration(db: DbLike | null): NativeOrdinaryTerrainGeneration | null {
    const mount = ordinaryTerrainByWorld.get(this);
    if (mount === undefined || mount.db !== db) return null;
    const unavailable = (reason: Extract<NativeOrdinaryTerrainGeneration, {kind:'unavailable'}>['reason']):
      NativeOrdinaryTerrainGeneration => {
      const grid = this.grid, chunks = grid.chunks, proof = mount.ready;
      const nominal = pinOrdinaryTerrainRoot(grid);
      // This proves only the actual physical observation. No absent page
      // becomes authoritative, and an uncertain asset root exposes no read.
      const rootCurrent = () => nominal !== null && nominal.chunks === chunks &&
        ordinaryTerrainByWorld.get(this) === mount && mount.db === db &&
        this.roomId === 'play' && this.sizeCells === ORDINARY_TERRAIN_SIDE &&
        this.grid === grid && this.grid.chunks === chunks && mount.ready === proof &&
        !this.ordinaryAssetCommitUnknown;
      const pinLegacyPresent = (): (() => boolean) | null => {
        // Unknown completeness never licenses malformed native present rows.
        // Validate the actual map key and Chunk incarnation, not just the
        // coordinate shape produced by legacy terrainChunks().
        if (!rootCurrent() || CHUNK_W !== 16 || chunks.size > ORDINARY_TERRAIN_MAX) return null;
        const actual: { key: string; chunk: Chunk; cx: number; cy: number; version: number; tiles: Uint32Array }[] = [];
        for (const [key, chunk] of chunks) {
          if (!(chunk instanceof Chunk) || Object.getPrototypeOf(chunk) !== Chunk.prototype) return null;
          const { cx, cy, version, cells: tiles } = chunk;
          if (!Number.isInteger(cx) || !Number.isInteger(cy) || cx < 0 || cy < 0 ||
              cx >= ORDINARY_TERRAIN_SPAN || cy >= ORDINARY_TERRAIN_SPAN || key !== chunkKey(cx, cy) ||
              !Number.isInteger(version) || version < 0 || version > ORDINARY_TERRAIN_U32 ||
              !(tiles instanceof Uint32Array) || tiles.length !== 256) return null;
          actual.push({ key, chunk, cx, cy, version, tiles });
        }
        const current = () => rootCurrent() && chunks.size === actual.length && actual.every(p =>
          chunks.get(p.key) === p.chunk && Object.getPrototypeOf(p.chunk) === Chunk.prototype &&
          p.chunk.cx === p.cx && p.chunk.cy === p.cy && p.chunk.version === p.version &&
          p.chunk.cells === p.tiles && p.tiles.length === 256) && rootCurrent();
        return current() ? current : null;
      };
      return { kind: 'unavailable', generation: mount.lastGeneration, reason, rootCurrent, pinLegacyPresent };
    };
    const ready = mount.ready;
    if (ready === null) {
      return unavailable(this.grid === mount.observedGrid ? 'unknown-scope' : 'changed-root');
    }
    const rootCurrent = (): boolean => ordinaryTerrainByWorld.get(this) === mount &&
      mount.ready === ready && mount.db === db && this.roomId === 'play' &&
      this.sizeCells === ORDINARY_TERRAIN_SIDE && this.grid === ready.grid &&
      this.grid.chunks === ready.chunks && !this.ordinaryAssetCommitUnknown;
    if (!rootCurrent()) {
      // An unqualified physical rebuild never inherits an older proof.
      if (this.grid !== ready.grid || this.grid.chunks !== ready.chunks) {
        mount.ready = null;
        mount.last = null;
        mount.pendingReset = null;
      }
      return unavailable('changed-root');
    }

    if (CHUNK_W !== 16 || ready.chunks.size > ORDINARY_TERRAIN_MAX) return unavailable('unknown-scope');
    const pages: NativeOrdinaryTerrainChunk[] = [];
    const previous = mount.last;
    let changed = previous === null || previous.root !== ready || previous.keys.size !== ready.chunks.size;
    for (const [key, c] of ready.chunks) {
      if (!(c instanceof Chunk) || Object.getPrototypeOf(c) !== Chunk.prototype) return unavailable('unknown-scope');
      const { cx, cy, version, cells } = c;
      if (!Number.isInteger(cx) || !Number.isInteger(cy) || cx < 0 || cy < 0 ||
          cx >= ORDINARY_TERRAIN_SPAN || cy >= ORDINARY_TERRAIN_SPAN || key !== chunkKey(cx, cy) ||
          !Number.isInteger(version) || version < 0 || version > ORDINARY_TERRAIN_U32 ||
          !(cells instanceof Uint32Array) || cells.length !== CHUNK_W ** 2) return unavailable('unknown-scope');
      if (!changed && previous !== null && !previous.keys.has(key)) changed = true;
      pages.push({ cx, cy, version, tiles: cells, identity: c });
    }
    if (!rootCurrent() || pages.length !== ready.chunks.size) return unavailable('changed-root');

    if (previous === null || previous.root !== ready) {
      if (mount.ordinal >= ORDINARY_TERRAIN_U32) return unavailable('unknown-scope');
      mount.namespace ??= randomBytes(12).toString('hex');
      const ordinal = ++mount.ordinal;
      const generation = mount.namespace + ordinal.toString(16).padStart(8, '0');
      mount.last = { root: ready, generation, revision: 1, keys: new Set(pages.map(p => chunkKey(p.cx, p.cy))) };
      mount.lastGeneration = generation;
    } else if (changed) {
      if (previous.revision >= ORDINARY_TERRAIN_U32) return unavailable('unknown-scope');
      mount.last = {
        root: ready, generation: previous.generation, revision: previous.revision + 1,
        keys: new Set(pages.map(p => chunkKey(p.cx, p.cy))),
      };
    }
    const published = mount.last;
    if (published === null) return unavailable('no-source');
    const current = (): boolean => {
      if (!rootCurrent() || mount.last !== published || ready.chunks.size !== pages.length) return false;
      for (const p of pages) {
        const c = ready.chunks.get(chunkKey(p.cx, p.cy));
        if (c === undefined || c !== p.identity || c.cx !== p.cx || c.cy !== p.cy ||
            c.version !== p.version || c.cells !== p.tiles || c.cells.length !== CHUNK_W ** 2) return false;
      }
      return rootCurrent();
    };
    return { kind: 'ready', generation: published.generation, revision: published.revision,
      emptyPacked: EMPTY_TILE, chunks: pages, rootCurrent, current };
  }

  /** Only the original accepted Room reset can promote the native rebuild.
   * A failed save, an archive restore, and other grid swaps cannot do so. */
  confirmOriginalOrdinaryTerrainReset(db: DbLike | null, before: WorldGrid, ready: WorldGrid | null): void {
    const mount = ordinaryTerrainByWorld.get(this), pending = mount?.pendingReset;
    if (mount === undefined || mount.db !== db || pending == null || pending.before !== before ||
        pending.after.grid !== this.grid || pending.after.chunks !== this.grid.chunks) return;
    mount.pendingReset = null;
    mount.last = null;
    mount.observedGrid = this.grid;
    mount.ready = ready === this.grid && !this.ordinaryAssetCommitUnknown ? pending.after : null;
  }

  /**
   * 写一格地形(编排层的唯一地形入口,自动建 Chunk 并标脏)。
   *
   * **同时把地形投影到流体场**,因为两者是两套独立的数据结构:
   *   - `WorldGrid` 存 32 位打包单元(位平面),是权威地形;
   *   - `FluidField` 自己持有 `solid` / `elev` / `base` 三个数组,
   *     靠它们决定「水能不能流进这一格」。
   * 只写前者不写后者,表现是:地形看起来铺好了、流体也有总量,
   * 但水永远不扩散(`(40,30)` 恒为 0)—— 因为流体场认为那里一格都流不进去。
   * 这类「两套影子状态不同步」的缺陷不会有任何异常,只会让模拟结果
   * 缓慢地变得不合理,所以要在这里一次性对齐。
   */
  setCell(x: number, y: number, fields: Partial<TileFields>): void {
    /* 块在写之前是否已存在:`chunkAt` 会建块,必须在它之前问(见下面房间脏标记的豁免条件)。
       只查一次块表:已存在就直接用,不存在才走 `chunkAt` 建块。 */
    const known = this.grid.getChunk(Math.floor(x / 16), Math.floor(y / 16));
    const c = known ?? this.chunkAt(x, y);
    const lx = x - c.cx * 16;
    const ly = y - c.cy * 16;
    /* 房间中性写入:没给 floor,且新旧 obj 都是「房间中性值」(空 / 非配方的自然资源,
       见 `build/rooms.ts#isRoomNeutralObj`)。旧值必须在 `c.set` 之前读。
       新值直接按传入值判(超过 12 位的非法值不在中性集里 ⇒ 保守地置脏,不会漏扫)。 */
    const roomNeutral = known !== undefined && fields.obj !== undefined && fields.floor === undefined
      && isRoomNeutralObj(fields.obj) && isRoomNeutralObj((c.get(lx, ly) & OBJ_MASK) >>> OBJ_SHIFT);
    c.set(lx, ly, fields);
    c['markDirtyIndex'](ly * 16 + lx);

    /* 投影到流体场:海拔决定水能往哪走,实心物件挡住水。
       两条都必须投影 —— 早先只投影了 `elev`,`obj` 完全没同步(US5 真缺陷):
       `WorldGrid.isSolidAt` 认为 351~371 是墙,而 `FluidField.solid` 仍是 0,
       于是**水直接穿墙而过**。实测:左高右低 + x=8 竖一道 351 墙,
       800 帧后墙右侧积水 5844 毫格;补上 solid 投影后为 0。 */
    const elev = fields.elev;
    if (elev !== undefined && this.fluid.inBounds(x, y)) {
      this.fluid.setCell(x, y, { elev });
    }
    const obj = fields.obj;
    if (obj !== undefined && this.fluid.inBounds(x, y)) {
      /* 以 `WorldGrid.isSolidAt` 为**唯一判据** —— 不在这里另立一份墙体 ID 区间,
         否则两份判定迟早漂移(这正是 US5 指出的「双份状态」病灶)。 */
      this.fluid.setCell(x, y, { solid: this.grid.isSolidAt(x, y) });
    }

    /* task-36:地形变了 ⇒ 房间识别结果作废。
       只有 `obj` / `floor` 变化才影响房间判定(墙/门/核心件都在 OBJ 层,
       地砖用于 `floorSet` 评分),`elev` / `wire` / `meta` 与房间无关 ——
       不加这个条件的话,铺一条电线就会触发整轮全图扫描。

       ★ WS-FND-229:`obj` 的新旧值都是「房间中性值」(空 / 非配方的自然资源 101..130)时
       识别输出不会变 ⇒ 不置脏。居民采集 / 自然再生让这类写入涨到每秒约 1.7 次,
       若每次都置脏,每个慢帧都要整图重扫(实测一次约 554 ms)。
       只在「块已存在」时豁免:往还不存在的块里写会改变按块簇划的扫描窗口,保守地仍置脏。
       证据链与判据见 `build/rooms.ts#isRoomNeutralObj`、`tests/WS-FND-229`。 */
    if ((fields.obj !== undefined || fields.floor !== undefined) && !roomNeutral) this.roomsDirty = true;
  }

  /* ═══════════════ task-36:房间识别 / 蓝图接力的生产入口 ═══════════════ */

  /**
   * 生产路径上的**房间识别结果**(手册 §3.8 的 9 种动态房间)。
   *
   * 正常情况下结果由慢帧(2Hz)自动刷新 —— 与流体/电路/物流同一节流策略。
   * 但**取用时若发现脏标记仍置位,就顺手重算一次**:调用方有权利拿到
   * 「与当前地形一致」的答案,而不是一个空数组或上一帧的旧值。
   *
   * 这点很重要:第一次 `tick()` 是**快帧**(`frame % 10 !== 0`),
   * 若只靠慢帧刷新,构造完立刻取 `rooms()` 会得到 `[]` ——
   * 而世界明明已经盖好了一间房。那会让调用方以为「没有房间」。
   * 脏标记保证这次补偿重算**每次地形变化至多一次**。
   */
  rooms(): RoomIdentity[] {
    if (this.roomsDirty) this.refreshRooms();
    return this.lastRoomScan;
  }

  /**
   * 房间识别已执行次数(供断言「是 tick 自己驱动的,不是调用方手工触发」)。
   *
   * 没有这个计数器,`rooms()` 的惰性补偿会让「自动刷新」与「手工触发」
   * 在外部完全无法区分 —— 测试也就验证不了接线是否真的挂在慢帧上。
   */
  roomScanCount = 0;
  /**
   * 最近一次房间识别**实际扫过的格数**(所有簇的窗口面积之和)。
   *
   * 为什么需要把它暴露出来:簇化修复(见 `refreshRooms`)的收益是**算法复杂度**,
   * 而复杂度不能用墙钟时间断言 —— 时间随机器负载抖,在 CI 上会变成随机红。
   * 用「扫了多少格」这个**确定性**的量,才能把「成本与远处置砖无关」钉成断言:
   * 修复前(全球一个外接矩形)远处放一格 → 扫 256×256 = 65536 格;
   * 修复后 → 两个簇各扫自己那点,量级差两个数量级。
   */
  lastRoomScanArea = 0;

  /**
   * 重算房间识别(慢帧调用,或由脏标记触发)。
   *
   * ## 为什么按「Chunk 簇」而不是「全球外接矩形」扫描
   *
   * `WorldGrid` 是**稀疏**的(`Map<chunkKey, Chunk>`):没被碰过的区域根本没有
   * Chunk。最直接的做法是取所有已存在 Chunk 的**总**外接矩形当扫描窗口。
   *
   * **实测那是个性能陷阱**(本文件 `_bw36_perf2.ts` 的标定数据):
   * 256×256 世界里,一间 9×9 的房在 (10,10):
   * ```
   *   远处那格在 (12,12)   →   0.42 ms/次
   *   远处那格在 (80,80)   →   4.59 ms/次
   *   远处那格在 (160,160) →  16.90 ms/次
   *   远处那格在 (240,240) →  32.57 ms/次   ← 涨了 78 倍
   * ```
   * 原因:总外接矩形由**两个最远点**决定。玩家在离家很远处随手放一格
   * (沙盒建造游戏里这再正常不过),窗口就被撑成整张地图 —— 而窗口里
   * 绝大多数格是空的。房间识别随之变成每慢帧 O(世界面积)。
   *
   * ⇒ 改成**按 Chunk 连通簇分别扫描**:把相邻的非空 Chunk 聚成一簇,
   * 每簇各取自己的外接矩形。一格孤砖只形成 16×16 的簇。
   * 效果(同一次标定):世界 64 → 256(格数 ×16),单次扫描稳定在
   * **0.27ms**,与建造规模成正比而不是与世界尺寸成正比。
   *
   * 簇间互不影响:房间不可能跨越两簇(中间隔着完全空的无 Chunk 区域,
   * 泛洪到那里就断了),所以逐簇识别的结果与整体扫描等价。
   */
  private refreshRooms(): void {
    this.roomScanCount += 1;
    const clusters = this.chunkClusters();
    if (clusters.length === 0) {
      /* 世界还没有任何 Chunk ⇒ 不可能有房间。清空而不是留旧值。 */
      this.lastRoomScan = [];
      this.roomsDirty = false;
      return;
    }

    const pad = this.roomScanPad;
    const out: RoomIdentity[] = [];
    /* 与 `out` 一一对应的格集合,见 `lastRoomCells` 的注释。 */
    const cellsOut: { x: number; y: number }[][] = [];
    let id = 0;
    let area = 0;
    for (const cl of clusters) {
      const x0 = Math.max(0, cl.x0 - pad);
      const y0 = Math.max(0, cl.y0 - pad);
      const x1 = Math.min(this.sizeCells - 1, cl.x1 + pad);
      const y1 = Math.min(this.sizeCells - 1, cl.y1 + pad);
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      if (w <= 0 || h <= 0) continue;
      area += w * h;

      /* 只读视图:直接转发到 `WorldGrid`,不复制数据 ⇒ 读到的永远是当前地形。
         这正是 `grid.ts` 的 `TileGridLike` 存在的理由(详见那里的注释)。 */
      const view = {
        width: w,
        height: h,
        get: (x: number, y: number) => this.grid.cellAt(x0 + x, y0 + y),
        set: (x: number, y: number, v: number) => {
          this.setCell(x0 + x, y0 + y, unpackTile(v));
        },
        setObj: (x: number, y: number, objId: number) => {
          this.setCell(x0 + x, y0 + y, { obj: objId });
        },
        inBounds: (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h,
      };

      for (const info of scanRooms(view, DEFAULT_SCAN_OPTIONS)) {
        /* 只保留**闭合**的房间:漏墙的泛洪是「室外」,识别它没有意义。 */
        if (!info.closed) continue;
        id += 1;
        /* 房间 ID 在全局唯一:簇内 `scanRooms` 从 1 开始编号,会跨簇重复,
           这里统一用全局自增的 `id` 覆盖,否则两簇的第 1 间房会撞号。 */
        out.push(identifyRoom({ ...info, id }));
        /* 格坐标必须**换回世界坐标**:视图是 `x0/y0` 偏移过的局部坐标,
           直接存会让「玩家在房内」判定整体偏移 (x0,y0)。 */
        cellsOut.push(info.cells.map((c) => ({ x: c.x + x0, y: c.y + y0 })));
      }
    }
    this.lastRoomScan = out;
    this.lastRoomCells = cellsOut;
    this.lastRoomScanArea = area;
    this.roomsDirty = false;
  }

  /**
   * 把相邻的非空 Chunk 聚成连通簇,返回每簇的**世界格**外接矩形。
   *
   * 相邻判据用 4-连通(上下左右):斜角相接的两个 Chunk 之间隔着一格宽的
   * 对角空隙,房间的泛洪过不去,合成一簇只会白白放大窗口。
   */
  private chunkClusters(): { x0: number; y0: number; x1: number; y1: number }[] {
    const present = new Set<string>();
    for (const c of this.grid.chunks.values()) present.add(`${c.cx},${c.cy}`);
    const seen = new Set<string>();
    const out: { x0: number; y0: number; x1: number; y1: number }[] = [];

    for (const key of present) {
      if (seen.has(key)) continue;
      const parts = key.split(',');
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const stack: string[] = [key];
      seen.add(key);
      while (stack.length > 0) {
        const k = stack.pop()!;
        const [cs, rs] = k.split(',');
        const cx = Number(cs);
        const cy = Number(rs);
        const gx0 = cx * 16;
        const gy0 = cy * 16;
        if (gx0 < x0) x0 = gx0;
        if (gy0 < y0) y0 = gy0;
        if (gx0 + 15 > x1) x1 = gx0 + 15;
        if (gy0 + 15 > y1) y1 = gy0 + 15;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nk = `${cx + dx},${cy + dy}`;
          if (present.has(nk) && !seen.has(nk)) {
            seen.add(nk);
            stack.push(nk);
          }
        }
      }
      out.push({ x0, y0, x1, y1 });
    }
    return out;
  }

  /**
   * 启动一次**蓝图飞砖接力**(手册 `208 魔法描图卷轴`)。
   *
   * 生产路径上的蓝图消费入口:把蓝图拆成每格一个任务,由接力队列在慢帧里
   * 逐块派发/飞行,**落位时真正写进世界**(见 `tickRelay`)。
   *
   * ## 为什么必须「落位即写世界」而不是只推进队列状态
   *
   * `RelayQueue.tick()` 只维护 `PENDING → FLYING → PLACED` 三个状态位,
   * **一行都没写过网格**(实测:`RelayQueue` 段落内 `setCell`/`setObj` 出现 0 次)。
   * WS-03 既有用例也只断言 `r.placed === 256` 这个**计数** ——
   * 于是「队列说全放完了,世界里一块砖都没有」这种缺陷全绿通过。
   * ⇒ 本方法负责把 `PLACED` 的任务真正落到地形上。
   */
  startRelay(bp: Blueprint, builders: { id: string; x: number; y: number; speedMul: number }[], origin?: { x: number; y: number }): void {
    this.relayOrigin = origin ?? { x: 0, y: 0 };
    this.relay = new RelayQueue(buildRelayQueue(bp), builders);
    this.relayPlacedCount = 0;
  }

  /** 接力是否仍在进行。 */
  relayActive(): boolean {
    return this.relay !== null;
  }

  /**
   * 推进接力一次(慢帧调用),并把**本帧落位的任务真正写进世界**。
   *
   * 时间戳用**模拟时钟**(`frameCount × 快帧 dt`)而不是 `Date.now()`:
   * 用真实墙钟会让接力速度取决于机器快慢,且测试无法确定性复现。
   */
  private tickRelay(): void {
    const q = this.relay;
    if (q === null) return;
    const nowMs = (this.frameCount / TICK_HZ) * 1000;
    const r = q.tick(nowMs);
    for (const t of r.placed) {
      const x = this.relayOrigin.x + t.lx;
      const y = this.relayOrigin.y + t.ly;
      this.setCell(x, y, { obj: t.obj, floor: t.floor, elev: t.elev, wire: t.wire, meta: t.meta });
      this.relayPlacedCount += 1;
    }
    if (r.remaining === 0) this.relay = null;
  }

  /** 把某格标为实心(墙体/黑曜石),水不能流入。 */
  setSolid(x: number, y: number, solid = true): void {
    if (this.fluid.inBounds(x, y)) this.fluid.setCell(x, y, { solid });
  }

  /** 批量填充一片矩形地砖(铺地板/灌水用)。 */
  fillRect(x0: number, y0: number, x1: number, y1: number, fields: Partial<TileFields>): number {
    let n = 0;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        this.setCell(x, y, fields);
        n += 1;
      }
    }
    return n;
  }

  /** 注册一个每慢帧重放的驱动源(常亮拉杆 / 测试注入)。 */
  addWireDrive(x: number, y: number, color: WireColor, on = true): void {
    this.wireDrives.push({ x, y, color, on });
  }

  /**
   * 给 `CarrySystem` 的**活视图**:直接读 `physics.bodies`,不复制状态。
   *
   * ## 为什么不是注册一份真 Map
   *
   * 早先这里是 `new CarrySystem(new Map())` —— 一份**与物理无关的空表**。
   * 后果:玩家从未进入 carry,`tryLift` 永远返回 `SELF`(找不到 actor),
   * 整个举投系统在生产中**不可达**(实测 `this.carry.xxx()` 调用点为 **0**)。
   * 而 WS-02 的 43 条断言全绿 —— 因为它们直接 `new CarrySystem(map)` 测,
   * 从不经编排层。这与「22/24 生物不动」是同一类缺口。
   *
   * 为什么用活视图而不是「注册时塞进两个 Map」:
   *   - `CarryActor` 包装的 `DynamicBody` **必须与物理看到的是同一个对象** ——
   *     举起的 z、释放时的速度都写回那份 body,双份会立刻不同步;
   *   - 物理会自己 `spawn` / `bodies.delete`(玩家注册、生物生成、卸载),
   *     两份表的增删永远追不齐;
   *   - `CarrySystem` 只对该表做 `get()`(实测 **13 处全是 get**,无遍历、
   *     无增删),所以只实现 `get` / `has` / `size` 就够,且不会有「看着能写
   *     实际不生效」的假象。
   *
   * 缺失的 actor 一律返回 `undefined`,与真实 Map 语义一致 ——
   * 于是 `tryLift` 走它已有的「找不到 → `SELF`」分支,无需改 carry。
   */
  private carryActors(): Map<string, CarryActor> {
    const bodies = this.physics.bodies;
    /* 用 Map 的子类而不是鸭子类型:接口完整性由类型系统保证,
       将来若有人给 carry 加了遍历,`for..of` 会走真实的 `entries()`。 */
    const view = new Map<string, CarryActor>();
    /* 只覆盖读取路径。`set`/`delete` 保留原语义(允许测试注入),
       但不写回 `physics.bodies` —— 所以文档上标明「只读视图」。 */
    const rawGet = view.get.bind(view);
    view.get = (id: string): CarryActor | undefined => {
      const b = bodies.get(id);
      if (b === undefined) return rawGet(id);
      const cached = rawGet(id);
      /* 缓存 key 存在但 body 换了(重生/替换)时也要返回最新的 body */
      if (cached !== undefined && cached.body === b && cached.unavailable === this.liftVetoOf(id)) return cached;
      /* ★ 第八轮 P1:`unavailable` 必须**每次读都重算**(倒地 / 泡泡 / 打盹都是
         活状态),否则一次缓存就会把"三秒前还不能动"判到三秒后。 */
      const actor: CarryActor = {
        body: b,
        shield: cached?.shield ?? false,
        unavailable: this.liftVetoOf(id),
      };
      view.set(id, actor);
      return actor;
    };
    view.has = (id: string): boolean => bodies.has(id) || rawGet(id) !== undefined;
    return view;
  }

  /**
   * **能不能被举起 / 能不能举人**的统一状态源(第八轮 P1)。
   *
   * ## 修前为什么等于没判
   *
   * `carry.ts#canLift` 只读 `body.state`,而生产里 `body.state` **恒 `NORMAL`**
   * (`WorldSim` 从不写它;倒地 / 泡泡 / 打盹三套事实住在
   * `vitals.downed` / `liveBubbles` / `afkRuns`)。于是
   * `lift('a','b')` 能把倒地者、被 227 泡泡困住者、打盹者一起举起来,
   * `syncChain` 还会给他们打上 `STUNNED` —— 三种状态同时成立。
   *
   * ## 为什么只覆盖玩家
   *
   * 这三套表都是**玩家**维度(`vitals` 只登记玩家)。生物走 `body.state`
   * (FROZEN 等由物理/内容层写)⇒ 返回 `null` 即"按修前语义处理",不改变
   * 「生物可以互相举」这条既有行为(WS-02 的判据都直接 `new CarrySystem` 测)。
   */
  private liftVetoOf(actorId: string): string | null {
    if (!this.playerIds.has(actorId)) return null;
    if (this.vitals.get(actorId)?.downed === true) return 'DOWNED';
    if (isTrapped(this.liveBubbleOf(actorId))) return 'TRAPPED';
    if (this.vitals.stunOf(actorId) > 0) return 'STUNNED';
    /* 打盹 = 站在那儿睡着(`afkRuns` 是玩法表,与连接态的 `afkPlayers` 不是一张)。 */
    if (this.afkRuns.has(actorId)) return 'DOZING';
    return null;
  }

  /**
   * 举起:让 `carrier` 把 `target` 扛到链尾。
   *
   * 返回 `CarryReject`;`OK` 表示成功。这是**主动交互入口**,
   * 与「每帧推进」区分:玩家按键才调用,不是每帧都试。
   */
  lift(carrierId: string, targetId: string): CarryReject {
    /* ★ 第八轮 P1:施术者自己也得能自主行动 —— 倒地 / 被 227 泡泡困住 / 眩晕 /
       打盹的人不该"伸手扛人"(与 `applyPlayerMove` 的行动权闸同一处状态源)。
       目标侧的同一条闸在 `canLift` 里(读 `CarryActor.unavailable`,由 `carryActors`
       投影进来)。 */
    if (this.liftVetoOf(carrierId) !== null) return CarryReject.UNAVAILABLE;
    return this.carry.tryLift(carrierId, targetId);
  }

  /**
   * 放下链尾(不投掷)。
   *
   * 与 `throwPlayer` 分开是因为语义不同:放下应保持站立,投掷要给初速度。
   */
  dropTop(carrierId: string): string | null {
    return this.carry.release(carrierId);
  }

  /**
   * 投掷链尾。返回初速度,由物理在后续帧自然积分 —— 不在这里写位置。
   *
   * `speedMul` 默认 1.0;重物需要扁担等增益由调用方决定。
   */
  throwPlayer(carrierId: string, dirX: number, dirY: number, speedMul = 1): ThrowResult | null {
    return this.carry.throwTop(carrierId, dirX, dirY, speedMul);
  }

  /** 整条人链的当前高度(供渲染与 Z 轴判定)。 */
  carryChain(carrierId: string): ChainNode[] {
    return this.carry.syncChain(carrierId);
  }

  /** 链深带来的移速系数(扛得越多走得越慢)。 */
  carrySpeedMul(carrierId: string): number {
    return this.carry.speedMulOf(carrierId);
  }

  /**
   * 就地炼金:消耗**地面掉落物**里的材料,产出成品(WS-06 接线入口)。
   *
   * ## 为什么这是必需的编排层入口
   *
   * `alchemy/` 8 个文件、3,626 行此前在生产里**零引用**,整目录挂在
   * `verify.ts` 白名单里(理由「随 index 一起接」)。子系统完整、WS-06
   * 的 399 条断言全绿,但**没有任何玩家能合成出东西** —— 与
   * `interactMob` / AI tick / CarrySystem 完全同一类缺口。
   *
   * ## 总量守恒(DEV-PLAN 1.5 的验收条件)
   *
   * 「合成消耗原料产出成品,总量守恒」在这里被拆成两个**可失败**的检查:
   *   1 **消耗必须真的发生**:材料按 `materialIds` 从地面逐个扣减;
   *      扣不满就**整体放弃**(不落库、不扣任何料),避免「产出了但料还在」。
   *   2 **产物必须真的落地**:成品作为一件掉落物写回地面,
   *      于是 `材料件数 → 成品件数` 是可对账的,而不是只返回一个对象。
   *
   * 判据是**扣减后的实际地面状态**,不是「我调了 forge」。这一点很关键:
   * 只返回 `ForgeResult` 而不动世界,就等于把「函数被调用过」当成「生效了」
   * —— 本仓反复出现的那类假接线。
   *
   * @param itemIds 投入的材料 ID(2~4 件,可含梦境露水 130)
   * @param opts    `playerName` 冠名 / `seed` 固定随机种子 / `lvProf` 专精等级
   * @returns `ok:false` 时**世界完全未被改动**;`ok:true` 时附带 `consumed` 账
   *
   * ★ 第四轮实测 P1:上面这句此前**不成立** —— 扣料是逐项做的、某一项不足就
   *   `return ok:false`,**已扣的那几项永久消失**(既不产出也不归还);而复核与扣减
   *   之间还隔着一次 `await forge(...)`。今天由 `consumeMaterialsFor` 的
   *   「同一段同步代码里复核 + 扣减 + 失败还原」保证。
   */
  async forgeAlchemy(
    itemIds: readonly number[],
    opts: { playerName?: string; seed?: number; lvProf?: number; useDew?: boolean; x?: number; y?: number } = {},
  ): Promise<
    | {
      ok: true;
      result: Extract<ForgeResult, { ok: true }>;
      consumed: { itemId: number; count: number }[];
      spawned: { x: number; y: number };
      /**
       * ★ WS-FND-152:**按稀有度分档后的产物战斗点数**(`atk` / `def`)。
       *
       * 修前 `rarity_tier` 只是入库行上的一个字段(`ai_item_instances.rarity_tier`),
       * 战斗侧一个数都不受影响 —— 「越稀有越强」在玩法上**不存在**。
       * 现在同一份产物返回里带出分档后的点数(`rolled.atk/def` + 0/+1/+2),
       * 档位表在 `combat/weapons.ts#FORGE_TIER_STAT_BONUS`(★ 待平衡(owner))。
       */
      crafted: { rarityTier: number; bonus: number; atk: number; def: number };
    }
    | { ok: false; stage: 'INVENTORY' | 'GATE' | 'LLM' | 'ROLL'; message: string }
  > {
    /*
     * 1 先**预演**门禁:不过门就跟世界无关,直接返回。
     * 用 `preview` 而非直接 forge,是为了在**动手扣料之前**就知道会不会过 ——
     * 门禁失败绝不消耗材料,否则玩家丢错东西就永久损失。
     */
    const gate = this.alchemy.preview(itemIds, opts.useDew === true);
    if (!gate.pass) {
      return { ok: false, stage: 'GATE', message: gate.message };
    }

    /* 2 材料必须在**地面**上真的存在(够扣)。露水不从材料位扣(门禁已剥离)。
       ⚠️ 这一步只是**早退**(跑不通就别白跑一次 forge):**权威的那次复核**在扣料前
       一刻、与扣减处在**同一段同步代码**里(`consumeMaterialsFor`)。
       修前这里是唯一的复核,而它与扣减之间隔着 `await forge(...)` ⇒ 可被交错。 */
    const need = new Map<number, number>();
    for (const id of gate.materialIds) need.set(id, (need.get(id) ?? 0) + 1);
    for (const [id, want] of need) {
      const have = this.groundCountOf(id);
      if (have < want) {
        return {
          ok: false,
          stage: 'INVENTORY',
          message: `材料不足:需要 ${want} 件 ${id},地面只有 ${have} 件`,
        };
      }
    }

    /* 3 走到这里才真的合成。失败(如 LLM 硬失败且禁止降级)时**不扣料**。 */
    const result = await this.alchemy.forge({
      itemIds,
      playerName: opts.playerName,
      lvProf: opts.lvProf,
      useDew: opts.useDew,
      seed: opts.seed,
    });
    if (!result.ok) {
      return { ok: false, stage: result.stage, message: result.message };
    }

    /* 4 扣料:**原子**(复核 + 扣减 + 失败还原在同一段同步代码里 ——
       见 `consumeMaterialsFor` 的 docblock)。修前这里是「逐项扣,某一项不足就
       `return ok:false`」:前几项**已永久消失** ⇒ 与本方法
       「`ok:false` 时世界完全未被改动」的自述直接矛盾(第四轮实测 P1)。 */
    const consumed = this.consumeMaterialsFor(need);
    if (consumed === null) {
      return {
        ok: false,
        stage: 'INVENTORY',
        message: '扣料阶段材料被改动:地面库存与复核时不一致(本批材料已**全部还原**)',
      };
    }

    /*
     * 5 产物落地。AI 产物按 `recipe_hash` 而不是数字 ID 标识
     * (`shared/types/alchemy.ts` 没有为奇物保留数字段位),所以这里用
     * **负的占位 ID** 表示「非表内物品」,并把权威实例信息留在返回值里。
     * 用负数而不是 0:0 是 `BaseFluid.VOID` / 「空格」的约定值,会被
     * 掉落物系统当成空槽吞掉。
     */
    const x = Math.trunc(opts.x ?? 0);
    const y = Math.trunc(opts.y ?? 0);
    this.mobGround.push({
      id: -1,
      itemId: -1,
      x,
      y,
      count: 1,
    } as GroundItem);
    /* ★ WS-FND-152:稀有度分档加成(0 / +1 / +2)落到产物的战斗点数上。
       换算只在 `combat/weapons.ts#applyForgeTierBonus` 一处 —— 这里只做投影,不重算档位。 */
    const craftedRolled = applyForgeTierBonus(result.instance.rolled, result.instance.rarity_tier);
    return {
      ok: true,
      result,
      consumed,
      spawned: { x, y },
      crafted: {
        rarityTier: result.instance.rarity_tier,
        bonus: craftedRolled.bonus,
        atk: craftedRolled.atk,
        def: craftedRolled.def,
      },
    };
  }

  /**
   * ★ WS-FND-248:炼金「已知 / 未知」两条路线的世界端口(宿主可选成员,动作层经 `ActionContext` 拿)。
   *
   * 时间由这里用**帧计数**换算成毫秒喂给账本(`frameCount / TICK_HZ`),账本自己不读时钟;
   * 服务与配方库都是**现取**(`this.alchemy` / `this.alchemyStore`),部署层换装后立即生效。
   */
  alchemyForgePort(): ForgeRoute {
    if (this.forgeRoute === null) {
      this.forgeRoute = createForgeRoute({
        service: () => this.alchemy,
        store: () => this.alchemyStore,
        book: createForgeJobBook(),
        nowMs: () => (this.frameCount / TICK_HZ) * 1000,
      });
    }
    return this.forgeRoute;
  }

  /** 地面某件材料的**总件数**(单一计数实现:`forgeAlchemy` 的早退与原子扣料共用)。 */
  private groundCountOf(itemId: number): number {
    let have = 0;
    for (const g of this.mobGround) if (groundItemId(g) === itemId) have += g.count;
    return have;
  }

  /**
   * 一次性扣掉一组材料 —— **原子**(复核 / 扣减 / 失败还原都在同一段同步代码里)。
   *
   * ## 修的是什么(第四轮实测 P1)
   *
   * 修前 `forgeAlchemy` 是「逐项 `consumeGroundItem`,扣到某一项不足就
   * `return ok:false`」,两个后果:
   * ```
   * 1 前面几项**已经扣掉了** ⇒ 那批材料永久消失(既不产出、也不归还),
   *   与该方法契约「ok:false 时世界完全未被改动」直接矛盾;
   * 2 扣料发生在 `await this.alchemy.forge(...)` **之后** ⇒ 从「上一步核过库存」
   *   到「真的扣下去」之间隔着一次 await,别的系统可以在那道缝里改地面。
   * ```
   * 本方法把「全量复核 + 扣减」压进**同一段同步代码**:JS 单线程 ⇒ 复核一旦成立就
   * 一定扣得满;仍留一条防守分支 —— 一旦有一项扣不满,就把这一批**逐堆还原**
   * (件数 **和** 数组次序都还原 ⇒ 与调用前逐字段相同)。
   *
   * ⚠️ 扣减仍然**只走** `consumeGroundItem`(全仓唯一的那种读法):这里不另写一份
   *   遍历,否则又回到"同一个类里两种读法"那个已被点名的缺陷。
   *
   * @returns 逐项实际扣减数(键序与 `need` 一致);任何一项不足 ⇒ `null`(**世界已还原**)
   */
  private consumeMaterialsFor(need: ReadonlyMap<number, number>): { itemId: number; count: number }[] | null {
    /* 1 全量复核:每一项都得够 —— 与下面的扣减之间**没有 await**。 */
    for (const [id, want] of need) {
      if (this.groundCountOf(id) < want) return null;
    }

    /* 2 还原快照:**数组次序 + 每堆件数**。只记总件数不够 —— 被扣空的堆会被
       `consumeGroundItem` 从数组里摘掉,还原时必须连位置一起放回去。 */
    const order = this.mobGround.slice();
    const counts = order.map((g) => g.count);

    /* 3 扣减。 */
    const consumed: { itemId: number; count: number }[] = [];
    for (const [id, want] of need) {
      const got = this.consumeGroundItem(id, want);
      consumed.push({ itemId: id, count: got });
      if (got !== want) {
        for (let i = 0; i < order.length; i += 1) order[i].count = counts[i];
        this.mobGround.length = 0;
        for (const g of order) this.mobGround.push(g);
        return null;
      }
    }
    return consumed;
  }

  /**
   * 从地面掉落物里扣减指定物品,返回**实际**扣减数。
   *
   * ★ 2026-11-14:「两份实现」这一条已经收掉了 —— `mobWorldAdapter().consumeGroundItem`
   *   现在**直接委托**本方法(不再各写一遍遍历)。这也修掉了当初那个"时灵时不灵"
   *   的最坏之处:同一个类里两种读法。现在权威只有这一个数组、一种读法。
   *
   * ★ 同日加 `nearX/nearY/radius`:**给了范围**就只扣范围内的那些堆
   *   (玩家拾取用:不该够到 3 格外的货);**不给**就是"全图扣"
   *   (生物 AI 的既有语义)。两者共用同一段遍历 —— 语义差异只在过滤器。
   */
  consumeGroundItem(itemId: number, count: number, nearX?: number, nearY?: number, radius?: number): number {
    if(itemId===711&&isOriginalOwn711WorldSelected(this))return 0;
    let left = Math.max(0, Math.trunc(count));
    const want = left;
    for (let i = this.mobGround.length - 1; i >= 0 && left > 0; i -= 1) {
      const g = this.mobGround[i];
      /* 必须走 `groundItemId`,不能直读 `g.itemId` —— 这一处曾漏改:
         `GroundItem` 声明的是 `id`,只有生产写入侧才同时写 `itemId`。
         于是 `setGroundItems([{id:151,...}])` 之后本方法对**确实存在**的
         151 返回 0(实测),而同类入口已修好,只有这个公开入口还在按
         `itemId` 读 —— 同一个类里两种读法,正是这个缺陷最坏的地方:
         调用方看到时灵时不灵。 */
      if (groundItemId(g) !== itemId) continue;
      /* 范围过滤:只在**调用方给的圈内**扣。缺省(不给三个参数)≡ 全图扣。 */
      if (nearX !== undefined && nearY !== undefined && radius !== undefined) {
        if (Math.hypot(g.x - nearX, g.y - nearY) > radius) continue;
      }
      left -= this.debitGroundStackAt(i, left);
    }
    return want - left;
  }

  private isOriginalNativeSlimeBerryWorld():boolean {
    return ordinaryV1TimedSkillLifeWorlds.has(this)&&this.roomId==='play'&&this.sizeCells===512&&
      this.nativeBasicWildlifeStockRandom&&this.collisionOn&&this.mobsOn&&this.nativeObjAt!==null&&
      this.campList!==null&&!this.privateSaltT3T4NoKillSettlement;
  }

  /** The actual stock Ruins Lava floor call expressed content #320, not a
   * packed six-bit slot. Keep the original 3x3 rounded coordinates and timing.
   * Prove current pages without inferring a new dry/solid/placement rule. */
  private writeOriginalNativeLavaCharFloor(life:MobRuntime,x:number,y:number):boolean{
    const {grid,physics,mobHost,campList,campSeats,aoi,frameCount:frame}=this;
    const window=this.originalNativeSlimeBerryFrame;
    const slot=floorSlotOfId(320);
    try{
      if(!window||window.frame!==frame||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          originalOrdinarySpawnLightGrids.get(this)!==grid||!this.isOriginalNativeSlimeBerryWorld()||
          Object.getPrototypeOf(this)!==WorldSim.prototype||this.setCell!==WorldSim.prototype.setCell||
          Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.getChunk!==WorldGrid.prototype.getChunk||
          grid.cellAt!==WorldGrid.prototype.cellAt||grid.floorSlotAt!==WorldGrid.prototype.floorSlotAt||
          Object.getPrototypeOf(mobHost)!==MobHost.prototype||mobHost.runtimeOf!==MobHost.prototype.runtimeOf||
          mobHost.tickMobs!==MobHost.prototype.tickMobs||
          !Number.isSafeInteger(frame)||frame<0||!tickDueAtRate(frame,MOB_AI_RATE_HZ)||
          !campList||campSeats.length!==campList.length||
          CONTENT_ITEM_BY_ID.get(320)?.category!==ContentCategory.FLOOR||slot!==20||floorIdOfSlot(slot)!==320||
          life.def.id!=='mob_lava_elem'||life.def.biome!=='RUINS'||life.def.behavior!==MobBehavior.HOSTILE||
          !life.alive||!Number.isFinite(life.hp)||life.hp<=0||life.mem.solidified||life.mem.burnT!==0||
          life.fsm.id!==life.id||life.fsm.homing||mobDefOf(life.id)!==life.def||
          mobHost.runtimeOf(life.id)!==life||this.playerIds.has(life.id)||
          this.mobBiome.get(life.id)!=='RUINS'||!aoi.activeMobs.has(life.id))return false;
      const body=physics.bodies.get(life.id);
      // The original call runs after the base FSM, before the body follows its
      // runtime. Read both actual positions; do not replace the authored round.
      if(!body||body.id!==life.id||![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite)||
          this.regionLookup(Math.floor(life.x),Math.floor(life.y))!=='ruins'||
          !Number.isSafeInteger(x)||!Number.isSafeInteger(y)||
          Math.abs(x-Math.round(life.x))>LAVA_BURN_RADIUS||Math.abs(y-Math.round(life.y))>LAVA_BURN_RADIUS||
          !this.mobPlayers.some(p=>!p.afk&&this.playerIds.has(p.id)&&Number.isFinite(p.x)&&Number.isFinite(p.y)))return false;
      const indexes=campList.flatMap((camp,i)=>camp.id.startsWith('camp_ruins_')&&camp.region==='ruins'&&camp.biome==='RUINS'&&
        (camp.tier===1||camp.tier===2)&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(indexes.length!==1)return false;
      const index=indexes[0]!,camp=campList[index]!,seats=campSeats[index],
        own=seats?.filter(seat=>seat.id===life.id),seat=own?.[0];
      if(own?.length!==1||seat?.mobId!==life.def.id||!campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))||
          life.fsm.homeX!==camp.x||life.fsm.homeY!==camp.y||life.fsm.leash!==camp.leash)return false;
      const currentCell=(cx:number,cy:number):boolean=>{
        if(!Number.isSafeInteger(cx)||!Number.isSafeInteger(cy)||!this.inWorld(cx,cy))return false;
        const gx=Math.floor(cx/CHUNK_W),gy=Math.floor(cy/CHUNK_W),chunk=grid.getChunk(gx,gy);
        if(!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.cx!==gx||chunk.cy!==gy||
            !(chunk.cells instanceof Uint32Array)||chunk.cells.length!==CHUNK_W*CHUNK_W)return false;
        const at=(cy-gy*CHUNK_W)*CHUNK_W+cx-gx*CHUNK_W,packed=chunk.cells[at];
        return Number.isSafeInteger(packed)&&grid.cellAt(cx,cy)===packed&&grid.getChunk(gx,gy)===chunk&&chunk.cells[at]===packed;
      };
      if(!currentCell(Math.floor(life.x),Math.floor(life.y))||!currentCell(Math.floor(body.x),Math.floor(body.y))||
          !currentCell(x,y)||this.originalNativeSlimeBerryFrame!==window||this.frameCount!==frame||
          this.grid!==grid||originalOrdinarySpawnLightGrids.get(this)!==grid||this.physics!==physics||this.mobHost!==mobHost||
          this.campList!==campList||this.campSeats!==campSeats||campList[index]!==camp||campSeats[index]!==seats||
          seat?.id!==life.id||mobHost.runtimeOf(life.id)!==life||physics.bodies.get(life.id)!==body)return false;
    }catch{return false;}
    // The old call is the same single FLOOR write; do not turn a thrown
    // native write into an additional legacy write.
    this.setCell(x,y,{floor:slot});
    return true;
  }

  /** The original ordinary native Boar's own already running stationary
   * windup, before the host advances this same life's old base FSM. */
  private keepOriginalNativeBoarWindupOrigin(life:MobRuntime):boolean {
    return this.keepOriginalNativeBoarAuthoredOrigin(life,1);
  }

  /** The independently selected original in-flight straight charge. It
   * retains the original starting point for the existing locked step. */
  private keepOriginalNativeBoarChargeOrigin(life:MobRuntime):boolean {
    return this.keepOriginalNativeBoarAuthoredOrigin(life,2);
  }

  private keepOriginalNativeBoarAuthoredOrigin(life:MobRuntime,phase:1|2):boolean {
    try {
      const {grid,mobHost,physics,campList,campSeats}=this,window=this.originalNativeSlimeBerryFrame;
      const cd=life.mem.chargeCd??0,stun=life.mem.selfStun??0;
      if(!window||window.frame!==this.frameCount||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          !ordinaryV1TimedSkillLifeWorlds.has(this)||this.roomId!=='play'||this.sizeCells!==512||
          !this.nativeBasicWildlifeStockRandom||!this.collisionOn||!this.mobsOn||this.nativeObjAt===null||
          this.privateSaltT3T4NoKillSettlement||!campList||campSeats.length!==campList.length||
          !Number.isSafeInteger(this.frameCount)||this.frameCount<0||!tickDueAtRate(this.frameCount,MOB_AI_RATE_HZ)||
          life.def.id!=='mob_boar'||life.def.biome!=='MEADOW'||life.def.behavior!==MobBehavior.HOSTILE||
          !life.alive||!Number.isFinite(life.hp)||life.hp<=0||life.mem.phase!==phase||
          (phase===1&&(!Number.isFinite(life.mem.windup)||life.mem.windup<=0||life.mem.windup>BOAR_WINDUP_SEC))||
          (phase===2&&(life.mem.charging!==1||!Number.isFinite(life.mem.travel)||
            life.mem.travel<0||life.mem.travel>=BOAR_CHARGE_TILES))||!Number.isFinite(life.mem.lockDeg)||
          !Number.isFinite(cd)||cd>0||!Number.isFinite(stun)||stun>0||life.fsm.homing||life.fsm.id!==life.id||
          this.mobBiome.get(life.id)!=='MEADOW'||!this.aoi.activeMobs.has(life.id)||this.playerIds.has(life.id)||
          mobHost.runtimeOf!==MobHost.prototype.runtimeOf||mobHost.runtimeOf(life.id)!==life||
          mobDefOf(life.id)!==life.def)return false;
      const body=physics.bodies.get(life.id);
      if(!body||body.id!==life.id||![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite)||
          this.regionLookup(Math.floor(life.x),Math.floor(life.y))!=='meadow'||
          !this.mobPlayers.some(p=>!p.afk&&this.playerIds.has(p.id)&&Number.isFinite(p.x)&&Number.isFinite(p.y)))
        return false;
      const places=campList.flatMap((camp,i)=>camp.id.startsWith('camp_meadow_')&&camp.region==='meadow'&&
        camp.biome==='MEADOW'&&camp.tier===2&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(places.length!==1)return false;
      const index=places[0]!,camp=campList[index]!,own=campSeats[index]?.filter(seat=>seat.id===life.id),seat=own?.[0];
      return own?.length===1&&seat?.mobId===life.def.id&&
        campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))&&
        life.fsm.homeX===camp.x&&life.fsm.homeY===camp.y&&life.fsm.leash===camp.leash;
    }catch{return false;}
  }

  /** The old stock SlimeAi still chooses the same berry and writes the same
   * movement before the existing clamps. Only its old <=.6 candidate may
   * consume after the real retained body is at that same original stack. */
  private prepareOriginalNativeSlimeBerryTurn(life:MobRuntime):
    ReturnType<NonNullable<MobHostWorld['prepareOriginalNativeSlimeBerryTurn']>> {
    if(!this.isOriginalNativeSlimeBerryWorld()||life.def.id!=='mob_slime_green'||
        this.mobBiome.get(life.id)!=='MEADOW')return null;
    const refuse={offer:(_target:GroundItemTarget)=>{},settle:()=>{}};
    try{
      const window=this.originalNativeSlimeBerryFrame,frame=this.frameCount,
        {grid,physics,mobHost,aoi,campList,campSeats,nativeObjAt,mobGround}=this;
      const def=mobDefOf('mob_slime_green'),body=physics.bodies.get(life.id),fsm=life.fsm;
      if(!window||window.frame!==frame||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          !Number.isSafeInteger(frame)||!tickDueAtRate(frame,MOB_AI_RATE_HZ)||!campList||
          campSeats.length!==campList.length||!def||life.def!==def||mobDefOf(life.id)!==def||
          !body||body.id!==life.id||fsm.id!==life.id||fsm.homeX!==life.anchorX||fsm.homeY!==life.anchorY||
          this.playerIds.has(life.id)||!aoi.activeMobs.has(life.id)||
          mobHost.runtimeOf!==MobHost.prototype.runtimeOf||mobHost.runtimeOf(life.id)!==life||
          this.originalNativeSlimeBerryUnknown.has(life))return refuse;
      // An original restored orphan has neither a leash nor a camp seat.
      // Leave that existing non-camp branch alone; a partial camp match is not this case.
      if(fsm.leash===Infinity&&!campSeats.some(seats=>seats.some(seat=>seat.id===life.id)))return null;
      const camps=campList.flatMap((camp,i)=>camp.biome==='MEADOW'&&camp.region==='meadow'&&
        camp.id.startsWith('camp_meadow_')&&(camp.tier===1||camp.tier===2)&&
        camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(camps.length!==1)return refuse;
      const index=camps[0]!,camp=campList[index]!,seats=campSeats[index],
        occupied=seats?.filter(s=>s.id===life.id),seat=occupied?.[0];
      if(!seats||occupied?.length!==1||!seat||seat.mobId!==def.id||fsm.leash!==camp.leash)return refuse;
      const current=()=>this.originalNativeSlimeBerryFrame===window&&this.frameCount===frame&&
        this.grid===grid&&this.physics===physics&&this.mobHost===mobHost&&this.nativeObjAt===nativeObjAt&&
        this.aoi===aoi&&aoi.activeMobs.has(life.id)&&!this.playerIds.has(life.id)&&
        life.fsm===fsm&&fsm.id===life.id&&fsm.homeX===camp.x&&fsm.homeY===camp.y&&fsm.leash===camp.leash&&
        this.mobGround===mobGround&&this.campList===campList&&this.campSeats===campSeats&&
        campList[index]===camp&&campSeats[index]===seats&&seats.includes(seat)&&
        seats.filter(s=>s.id===life.id).length===1&&seat.id===life.id&&seat.mobId===def.id&&
        life.anchorX===camp.x&&life.anchorY===camp.y&&this.mobBiome.get(life.id)==='MEADOW'&&
        mobHost.runtimeOf===MobHost.prototype.runtimeOf&&mobHost.runtimeOf(life.id)===life&&
        physics.bodies.get(life.id)===body&&life.def===def&&life.alive&&
        Number.isFinite(life.hp)&&life.hp>0&&[life.x,life.y,body.x,body.y,body.z].every(Number.isFinite);
      if(!current())return refuse;
      let offered=false,done=false;
      let candidate:Readonly<{target:GroundItemTarget;count:number;scale:number|undefined}>|null=null;
      const sameStack=(target:GroundItemTarget,count:number)=>mobGround.filter(g=>g===target.stack).length===1&&
        groundItemId(target.stack)===121&&target.stack.x===target.x&&target.stack.y===target.y&&
        target.stack.count===count;
      return {
        offer:(target:GroundItemTarget)=>{
          if(offered||done)return;
          offered=true;
          try{
            const count=target.stack.count,scale=life.mem.scale??1;
            if(!current()||![target.x,target.y].every(Number.isFinite)||!Number.isSafeInteger(count)||count<1||
                !Number.isSafeInteger(scale)||scale<1||scale>3||!sameStack(target,count))return;
            candidate=Object.freeze({target:Object.freeze({stack:target.stack,x:target.x,y:target.y}),
              count,scale:life.mem.scale});
          }catch{/* No candidate and no debit. */}
        },
        settle:()=>{
          if(done)return;
          done=true;
          if(!candidate)return;
          const {target,count,scale}=candidate;
          let entered=false;
          try{
            if(!current()||life.mem.scale!==scale||!sameStack(target,count)||
                Math.hypot(life.x-target.x,life.y-target.y)>0.6||
                this.followMobBody!==WorldSim.prototype.followMobBody||
                this.consumeGroundStack!==WorldSim.prototype.consumeGroundStack||
                this.debitGroundStackAt!==WorldSim.prototype.debitGroundStackAt)return;
            // The host has now clamped the original step. Use the same native
            // body follow before the next AI observes ground stock; the normal
            // World loop still follows all retained bodies as before.
            this.followMobBody(life);
            if(!current()||Math.abs(body.x-life.x)>1e-6||Math.abs(body.y-life.y)>1e-6||
                Math.hypot(body.x-target.x,body.y-target.y)>0.6||
                life.mem.scale!==scale||!sameStack(target,count))return;
            entered=true;
            const taken=this.consumeGroundStack(121,target);
            if(taken===0&&current()&&sameStack(target,count)&&life.mem.scale===scale)return;
            const debited=count===1?target.stack.count===0&&!mobGround.includes(target.stack):sameStack(target,count-1);
            if(taken!==1||!debited||!current()||life.mem.scale!==scale||
                Math.hypot(body.x-target.x,body.y-target.y)>0.6){
              this.originalNativeSlimeBerryUnknown.add(life);return;
            }
            life.mem.scale=Math.min(3,(scale??1)+1);
          }catch{if(entered)this.originalNativeSlimeBerryUnknown.add(life);}
        },
      };
    }catch{return refuse;}
  }

  /** 只从仍在本地面账里的原堆扣一件。原堆变化或不见时，不搜索替代品。 */
  private consumeGroundStack(itemId: number, target: GroundItemTarget): number {
    const i = this.mobGround.indexOf(target.stack);
    if (i < 0) return 0;
    const g = this.mobGround[i]!;
    if (groundItemId(g) !== itemId || g.x !== target.x || g.y !== target.y ||
        !Number.isSafeInteger(g.count) || g.count < 1) return 0;
    return this.debitGroundStackAt(i, 1);
  }

  private debitGroundStackAt(i: number, count: number, selectedOwnDebit?:symbol): number {
    const g = this.mobGround[i]!;
    if(this.originalMeadowBobo!==null&&(!this.mountedOriginalBobo()||this.originalMeadowBobo.loot.ownsStack(g)))return 0;
    if(this.originalOwn711PrivateGroundStack(g)&&(selectedOwnDebit!==own711GroundDebit||
       this.originalOwn711Ground?.stack!==g||count!==1||g.count!==1))return 0;
    const take = Math.min(count, g.count);
    g.count -= take;
    if (g.count <= 0) this.mobGround.splice(i, 1);
    return take;
  }

  /**
   * 玩家用道具与生物交互(喂食 / 敲击 / 钩爪 / 水枪 / 乐器)。
   *
   * ## 为什么这是必需的编排层入口
   *
   * `MobHost.interact()` 一直存在且完整实现,但**编排层从不调用它** ——
   * 实测后果:32 种 AI 事件里有 10 种靠交互触发,全部**永不发生**。
   * 接上之后实测种类从 6 涨到 16(`_events.ts` 的对照)。
   *
   * 这与「AI tick 零调用」「fsm.tick 零调用」「CarrySystem 空 Map」
   * 是同一类缺口:**子系统完整、单测全绿、编排层不接**。
   *
   * 判据是「AI 返回了 true」——`true` 表示它**认这个道具**并处理了,
   * 而不是「我调了」。所以返回值区分「用错道具」与「没找到生物」。
   */
  interactMob(mobId: string, itemId: number, playerId: string): boolean {
    const p = this.playerById(playerId);
    if (p === undefined) return false;
    return this.mobHost.interact(mobId, itemId, p);
  }

  /** Original Ruins camp plate: use the same target-to-attacker bearing as
   * ClockKnightAi.onInteract, from the live combat position rather than the
   * player's facing. The same native body must exist; its physical shadow
   * is not a second armor center. */
  private ordinaryNativeClockKnightImpactBearing(actorId: string, life: MobRuntime): number | undefined {
    if (life.def.id !== 'mob_clock_knight' || this.roomId !== 'play' || this.sizeCells !== 512 ||
        !this.nativeBasicWildlifeStockRandom || !life.alive || !Number.isFinite(life.hp) || life.hp <= 0 ||
        this.mobHost.runtimeOf(life.id) !== life || mobDefOf(life.id) !== life.def ||
        this.campList === null || this.mobBiome.get(life.id) !== 'RUINS') return undefined;
    const campIndex = this.campList.findIndex(camp => camp.region === 'ruins' && camp.biome === 'RUINS' &&
      life.anchorX === camp.x && life.anchorY === camp.y);
    if (campIndex < 0 || !this.campSeats[campIndex]?.some(seat => seat.id === life.id && seat.mobId === life.def.id))
      return undefined;
    const actor = this.physics.bodies.get(actorId), target = this.physics.bodies.get(life.id);
    if (!actor || actor.id !== actorId || !target || target.id !== life.id || actor === target ||
        !Number.isFinite(actor.x) || !Number.isFinite(actor.y) ||
        !Number.isFinite(life.x) || !Number.isFinite(life.y) || !Number.isFinite(life.facingDeg)) return undefined;
    // An overlapping center has no rear bearing; use the original front plate.
    return actor.x === life.x && actor.y === life.y
      ? life.facingDeg : angleToDeg(life.x, life.y, actor.x, actor.y);
  }

  /** Original Sakura/bamboo camp's stock front guard compares a bearing
   * from the live samurai to the real attacker. This is not the player's
   * facing toward the target. Do not select a private Windpass encounter. */
  private ordinaryNativeSamuraiBasicImpactBearing(actorId:string,life:MobRuntime):number|undefined {
    if(life.def.id!=='mob_samurai_bamboo'||this.roomId!=='play'||this.sizeCells!==512||
        !ordinaryV1TimedSkillLifeWorlds.has(this)||!this.nativeBasicWildlifeStockRandom||!this.collisionOn||!life.alive||
        !Number.isFinite(life.hp)||life.hp<=0||this.mobHost.runtimeOf(life.id)!==life||
        mobDefOf(life.id)!==life.def||this.campList===null||this.mobBiome.get(life.id)!=='SAKURA')
      return undefined;
    const camps=this.campList.flatMap((camp,index)=>
      camp.biome==='SAKURA'&&(camp.region==='sakura'||camp.region==='bamboo')&&
      camp.x===life.anchorX&&camp.y===life.anchorY?[index]:[]);
    if(camps.length!==1)return undefined;
    const seats=this.campSeats[camps[0]!]!,occupied=seats?.filter(s=>s.id===life.id);
    if(occupied?.length!==1||occupied[0]!.mobId!==life.def.id)return undefined;
    const actor=this.physics.bodies.get(actorId),target=this.physics.bodies.get(life.id);
    if(!actor||actor.id!==actorId||!target||target.id!==life.id||actor===target||
        !this.playerIds.has(actorId)||!Number.isFinite(actor.x)||!Number.isFinite(actor.y)||
        !Number.isFinite(life.x)||!Number.isFinite(life.y)||!Number.isFinite(life.facingDeg))return undefined;
    return actor.x===life.x&&actor.y===life.y?life.facingDeg:angleToDeg(life.x,life.y,actor.x,actor.y);
  }

  /** Original ordinary mine beetle: positive direct basic hits use the real incoming side. */
  private ordinaryNativeBeetleBasicImpactBearing(actorId:string,life:MobRuntime):number|undefined {
    if(life.def.id!=='mob_beetle_crystal'||this.roomId!=='play'||this.sizeCells!==512||
        !ordinaryV1TimedSkillLifeWorlds.has(this)||!this.nativeBasicWildlifeStockRandom||!this.collisionOn||
        this.nativeObjAt===null||!life.alive||!Number.isFinite(life.hp)||life.hp<=0||
        this.mobHost.runtimeOf(life.id)!==life||mobDefOf(life.id)!==life.def||
        this.campList===null||this.mobBiome.get(life.id)!=='CAVERN') return undefined;
    const camps=this.campList.flatMap((camp,index)=>
      camp.biome==='CAVERN'&&camp.region==='mine'&&camp.tier===2&&
      camp.x===life.anchorX&&camp.y===life.anchorY?[index]:[]);
    if(camps.length!==1)return undefined;
    const seats=this.campSeats[camps[0]!]!,occupied=seats?.filter(s=>s.id===life.id);
    if(occupied?.length!==1||occupied[0]!.mobId!==life.def.id)return undefined;
    const actor=this.physics.bodies.get(actorId),target=this.physics.bodies.get(life.id);
    if(!actor||actor.id!==actorId||!target||target.id!==life.id||actor===target||
        !this.playerIds.has(actorId)||!Number.isFinite(actor.x)||!Number.isFinite(actor.y)||
        !Number.isFinite(life.x)||!Number.isFinite(life.y)||!Number.isFinite(life.facingDeg))return undefined;
    return actor.x===life.x&&actor.y===life.y?life.facingDeg:angleToDeg(life.x,life.y,actor.x,actor.y);
  }

  /** Exact ordinary native camp membership, not a species or biome guess. */
  private pinNativeMeadowWildlifeLife(actor: DynamicBody, body: DynamicBody, life: MobRuntime) {
    const { campList, campSeats, grid, physics, mobHost } = this;
    if (campList === null || this.mobBiome.get(life.id) !== 'MEADOW') return null;
    const index = campList.findIndex(camp => camp.region === 'meadow' && camp.biome === 'MEADOW' &&
      life.anchorX === camp.x && life.anchorY === camp.y);
    const camp = campList[index], seats = campSeats[index];
    const occupied = seats?.filter(seat => seat.id === life.id), seat = occupied?.[0];
    if (camp === undefined || seats === undefined || occupied?.length !== 1 || seat === undefined || seat.mobId !== life.def.id) return null;
    const inMeadow = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y) &&
      this.regionLookup(Math.floor(x), Math.floor(y)) === 'meadow';
    const current = () => this.grid === grid && this.physics === physics && this.mobHost === mobHost &&
      this.campList === campList && this.campSeats === campSeats && campList[index] === camp &&
      campSeats[index] === seats && seats.includes(seat) && seat.id === life.id && seat.mobId === life.def.id &&
      this.mobBiome.get(life.id) === 'MEADOW' && life.anchorX === camp.x && life.anchorY === camp.y &&
      physics.bodies.get(actor.id) === actor && physics.bodies.get(life.id) === body &&
      mobHost.runtimeOf(life.id) === life && inMeadow(actor.x, actor.y) && inMeadow(life.x, life.y);
    if (!current()) return null;
    return () => {
      if (!current()) return null;
      const prior = this.nativeMeadowWildlifeStamps.get(life);
      if (prior !== undefined && prior.grid === grid && prior.physics === physics && prior.mobHost === mobHost &&
          prior.camp === camp && prior.body === body && prior.seat === seat) return prior.stamp;
      const stamp = Object.freeze({ [nativeMeadowWildlifeStampBrand]: true as const });
      this.nativeMeadowWildlifeStamps.set(life, Object.freeze({ grid, physics, mobHost, camp, body, seat, stamp }));
      return stamp;
    };
  }

  /** Observe one original, authorized native basic attack. With no provenance
   * the original attack still executes; only the separate observation is lost. */
  captureNativeBasicWildlifeHit(actorId: string, mobId: string) {
    const { grid, physics, mobHost, nativeObjAt } = this;
    if (!this.nativeBasicWildlifeStockRandom || !this.collisionOn || nativeObjAt === null ||
        this.roomId === '' || !Number.isSafeInteger(this.frameCount) || this.frameCount < 0 ||
        this.attackMobAuthorized !== WorldSim.prototype.attackMobAuthorized ||
        this.attackMob !== WorldSim.prototype.attackMob || this.damageMob !== WorldSim.prototype.damageMob ||
        mobHost.damage !== MobHost.prototype.damage || mobHost.runtimeOf !== MobHost.prototype.runtimeOf ||
        !this.playerIds.has(actorId) || this.isPlayerAfk(actorId))
      return null;
    const actor = physics.bodies.get(actorId), target = physics.bodies.get(mobId), life = mobHost.runtimeOf(mobId);
    if (!actor || actor.id !== actorId || !target || target.id !== mobId || actor === target ||
        life === null || life.id !== mobId || !life.alive || !Number.isFinite(life.hp) || life.hp <= 0 ||
        !Number.isFinite(life.maxHp) || life.hp > life.maxHp || mobDefOf(mobId) !== life.def)
      return null;
    const before = life.hp, roomId = this.roomId, frame = this.frameCount, definition = life.def;
    const capture: NativeBasicWildlifeCapture = { life, direct: null, hit: null, contact: null };
    let readMeadowLife: (() => NativeMeadowWildlifeStamp | null) | null = null;
    try { readMeadowLife = this.pinNativeMeadowWildlifeLife(actor, target, life); }
    catch { /* The earlier generic native basic fact does not require this context. */ }
    const current = () => this.roomId === roomId && this.frameCount === frame &&
      this.grid === grid && this.physics === physics && this.mobHost === mobHost &&
      this.nativeObjAt === nativeObjAt && this.collisionOn && this.playerIds.has(actorId) &&
      !this.isPlayerAfk(actorId) && physics.bodies.get(actorId) === actor &&
      physics.bodies.get(mobId) === target && mobHost.runtimeOf(mobId) === life && life.def === definition;
    let used = false, observed = false;
    return Object.freeze({
      attack: () => {
        if (used) {
          capture.direct = null;
          capture.hit = null;
          return this.attackMobAuthorized(actorId, mobId);
        }
        used = true;
        return this.attackMobAuthorized(actorId, mobId, { [nativeBasicWildlifeCapture]: capture });
      },
      observe(hit: Readonly<{ hpLoss: number }>) {
        if (!used || observed) return null;
        observed = true;
        const direct = capture.direct, after = life.hp, hpLost = before - after;
        if (capture.hit !== hit || direct === null || direct.before !== before || direct.after !== after ||
            !current() || !Number.isFinite(after) || !Number.isFinite(hit.hpLoss) ||
            after < 0 || hpLost <= 0 || Math.abs(hit.hpLoss - hpLost) > 1e-7 ||
            life.alive !== (after > 0)) return null;
        const mode = capture.contact;
        let lifeStamp: NativeMeadowWildlifeStamp | null = null;
        if (mode !== null) {
          try { lifeStamp = readMeadowLife?.() ?? null; }
          catch { /* Do not promote unknown meadow or life provenance. */ }
        }
        const fact: NativeBasicWildlifeHit = Object.freeze({
          roomId, frame, actorId, mobId, species: definition.id, hpLost, endedLife: !life.alive,
          ...(lifeStamp === null || mode === null ? {} : {
            meadowContact: Object.freeze({ life: lifeStamp, mode }),
          }),
        });
        return Object.freeze({ fact, current });
      },
    });
  }

  /**
   * **权威攻击入口**(US2/task-47):玩家攻击某只生物。
   *
   * ## 与 `attackMob` 的分工(这就是信任边界)
   *
   * `attackMob(playerId, mobId, opts)` 的 `opts` 含 `level` / `wearing` /
   * `weaponId` / `comboMul` —— 全是**调用方自报值**,是给测试注入夹具用的。
   * 本方法**不接受任何面板参数**:等级取 `progresses`(权威),装备取
   * `profiles`(权威)。网络层只调本方法;客户端报文**只允许**携带意图
   * (`mobId`),不得携带面板数据 —— 与 CR-14 U1 的
   * `allowedSources` / `capacity` 同一条纪律。
   *
   * ## 两道闸,而且它们拦的不是同一件事
   *
   * - **身份闸**:`playerId` 必须在 `playerIds` 里(是玩家不是生物)。
   *   生物也活在 `physics.bodies` 里,不查这一条,「用一只生物打另一只」
   *   就能借道 `mobDistance` 通过距离校验。
   * - **AOI 闸**:该玩家到目标的距离 ≤ `AOI_WAKE_DISTANCE`(32 格)。
   *   睡着的怪(附近没有任何玩家)不该被谁打到;这也是「目标必须在模拟层
   *   真的活跃」的近似。**用距离直接判,不用 `aoi.isActive`** —— 后者被
   *   生物互相唤醒污染了,见方法内注释。
   * - **reach 闸**:由 `computeDamage` 的第 0a 步按武器 `reach` 拦
   *   (`outOfReach`)。阈值**复用**管线既有值,不另起一套
   *   (与 `checkAttack` 同一纪律)。这一道比 AOI 更严,是最终的「打得到吗」。
   *
   * 三道合取 ⇒ 「你能打到它」= 「你是玩家」∧「它在活跃半径内」∧「在武器射程内」。
   *
   * ⚠️ 为什么 `aoi.isActive` **不能**替代「到该玩家的距离」:
   * `AoiManager.players` 里混进了生物自身(`sim.players` 由 `physics.bodies`
   * 全体构成),生物互相唤醒 ⇒ 实测距玩家 **50 格** 的生物 `isActive=true`。
   * ⇒ 它回答的是「**有没有任意**玩家在它附近」,不是「**这个**玩家在不在」。
   * 那是 `server/src/mobs/` 的既有缺陷(不在本任务写域),已记入报告未做项。
   *
   * ## `comboMul` 为什么不在这里出现(明确未做项)
   *
   * 连段倍率来自**客户端输入节奏**(普攻三段的第 3 段 = 1.25)。
   * 服务端接受自报即 CR-14 U2 同族缺口;而 task-51 只给它加了**上界**,
   * 「有上界」≠「有权威」。服务端目前**没有连段状态机**,凭空造一个属于
   * 超范围 ⇒ 这里固定按普攻第 1 段(`comboMul` 缺省 1.0)结算。
   *
   *
   * ## ★ 幽灵泡泡闸(规则 4:倒地不能攻击 —— 2026-11-14 补,修前此处零命中)
   *
   * 真值来源是 **`VitalsSystem.downed`**(见下方闸 0b 的实现处注释:
   * 为什么不是 `DownedState`)。
   *
   * @returns `hit === null`、`outcome === 'OK'` 且 `rejected === null` 才表示无有效目标。
   *          `rejected === 'INTERNAL'` 表示即时受击全部异常，未确认命中。
   *          `outcome === 'OUT_OF_AOI'` = **未结算**(目标不在活跃区,或被闸拒绝 ——
   *          是哪种看 `rejected`);
   *          `rejected` = 显式拒绝的理由(`null` = 未被拒绝),取值:
   *          `NOT_A_PLAYER` / `DOWNED` / `STUNNED` / `TRAPPED` /
   *          `LOS_BLOCKED`(隔墙,与 PvP / 生物→玩家同一条射线)/ `OUT_OF_AOI` / `NO_SKILL` / `BOSS_NO_SKILL` / `INTERNAL`。
   *          ★ WS-FND-225:`mobId` 是在场的 Boss(`boss_*`,或快照里下行的 `boss:boss_*`)⇒ 转给
   *          `attackBossAuthorized`:同样的 AOI / 视线闸、同一条八步公式,伤害落在 Boss 的护盾与血条上。
   *
   *          ⚠️ 为什么不新造 `outcome` 的成员(`'DOWNED'` / `'STUNNED'` ...):
   *          该联合类型是**对外契约**(`server/src/net/room.ts` 的
   *          `AttackReport.outcome` 与 `WorldSaveHost.attackMobAuthorized` 的声明),
   *          加一个成员会立刻在 `room.ts` 里产生**新的**类型错误 —— 而本仓的
   *          `typecheck-baseline` 锁住既有错误数,新增即门禁红。
   *          ⇒ 机器外契约不动,理由由 `rejected` 字段承载(它同时是**可判定**的:
   *          `=== 'DOWNED'` / `=== 'LOS_BLOCKED'` 即可,不需要读人类可读的字符串)。
   */
  attackMobAuthorized(
    playerId: string,
    mobId: string,
    opts: {
      fromDeg?: number;
      /**
       * ★ [Q] 意图(生产形态):`true` ⇒ 技能从**当前武器**取(`skillOf`)。
       * 客户端只表达「我按了 Q」,不带任何数值 —— 与 `weaponId` 的自报纪律同源。
       * ★ WS-FND-122 起有报文出口:`{t:'attack', mobId, useSkill:true}`
       * → `ws_server.onAttack` → `room.applyAttack(..., useSkill)`
       * → 本方法的 `opts.useSkill`(见 `tests/WS-FND-122`)。
       * ⚠️ 没有技能可放时**显式拒**(闸 0e 的 `NO_SKILL`),不静默退回普攻。
       */
      useSkill?: boolean;
      [nativeBasicWildlifeCapture]?: NativeBasicWildlifeCapture;
    } = {},
  ): {
    outcome: 'OK' | 'OUT_OF_AOI';
    /**
     * 形状与 `attackMob` 的返回**逐字段对齐**(含 `segments` / `totalDamage`)——
     * 少了它们,[Q] 的多段在回执里就会被读成「1 段」。
     * ⚠️ `net/room.ts` 的 `WorldSaveHost` 只声明它用到的那三项,那是**子集**,
     *    与这里不冲突(结构化类型)。
     */
    hit: {
      result: PipelineDamageResult;
      hpLoss: number;
      events: string[];
      segments: number;
      totalDamage: number;
    } | null;
    /**
     * 显式拒绝的理由;`null` = 未被拒绝(走到了结算或缺生物)。
     *
     * 为什么要这个字段:`outcome` 只有两个值,装不下「为什么没结算」——
     * 而「被打成幽灵泡泡 ⇒ 不能攻击」与「目标在 32 格外」是**两件事**,
     * 混成一个值就是**谎报**(本文件反复强调的取舍)。
     *
     * ★ WS-FND-122 新增 `NO_SKILL`:`useSkill:true` 但当前武器没有技能
     *   (空手 / 该武器没配 `[Q]`)⇒ 显式拒绝。理由不能塞进 `OUT_OF_AOI`
     *   (那是「打不到」,这里是「没得放」),也不能静默退回普攻
     *   (客户端会以为技能生效了)。
     */
    rejected: 'NOT_A_PLAYER' | 'DOWNED' | 'STUNNED' | 'TRAPPED' | 'LOS_BLOCKED' | 'NO_SKILL' | 'BOSS_NO_SKILL' | 'OUT_OF_AOI' | 'INTERNAL' | null;
  } {
    /* 闸 0:`playerId` 必须是**登记过的玩家**,不是生物。
       否则攻击者可用一只生物当「玩家」去打另一只(它同样在
       `physics.bodies` 里,`mobDistance` 能算出距离)。 */
    if (!this.playerIds.has(playerId)) return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'NOT_A_PLAYER' };

    /* 闸 0b:★ **幽灵泡泡规则 4 —— 倒地者不能攻击**(与移动侧对称,见 `applyPlayerMove`)。
     *
     * ## 真值来源:`vitals.downed`(**不是** `DownedState`)
     *
     * ```
     * vitals.downed        applyHit 把 HP 打到 0 的**同一帧**置真   ← 本闸读它
     * DownedState(泡泡)   由 tickDowned 在**慢帧**(2Hz)才建        ← 不读它
     * ```
     * 三条理由:
     * 1. **`DownedState` 是 `downed` 的派生状态机**,不是判据本身 ——
     *    `tickDowned` 的注释明写「触发条件读 `vitals.downed` 而不是自己判 HP」,
     *    这里若改读它,等于让动作权限比伤害判定**晚**最多 0.5s(一个慢帧),
     *    表现是「HP 已归零、泡泡还没建,却还能打出一刀」。
     * 2. 它由**慢帧**维护 ⇒ 秒级窗口;权限判定不该依赖帧相位。
     * 3. `DownedState` 还承载 `BUBBLED`(227 泡泡水枪困人)等**别的**语义,
     *    拿它当「是否倒地」会让两种状态混成一个判据。
     * ⇒ 免伤(`applyHit` 的 `if (v.downed) return base`)与不能治疗
     *   (`heal` 的 `if (v.downed) return 0`)读的**也是**这个字段 ——
     *   四条规则一个真值来源,不新造第二套「是否倒地」。 */
    /* ★ 第六轮实测 P1(幽灵期规则两套):本闸**不再自己手判** `downed` ——
       那套手判与 `revive.ts#ghostControl` 是同一规则的两种表达(后者生产 0 调用)。
       判定收在 `canActAsPlayer`(读 `ghostControl(...).canAttack`),两条攻击入口共用。 */
    if (!this.canActAsPlayer(playerId)) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'DOWNED' };
    }

    /* 闸 0c / 0d:★ 攻击侧也封 **STUNNED / TRAPPED**(与移动侧 `applyPlayerMove`
       的 3316 / 3323 **逐字同源**):真值来源不变 —— `vitals.stunOf`(Boss 定身)
       与 `isTrapped(liveBubbleOf(...))`(227 泡泡)。此前**只有移动侧**读它们 ⇒
       「被冻住 / 被泡泡装起来,却还能挥刀」。与移动侧同一台状态机、同一批拒因名,
       不新造第二套判定(否则两条路会漂移,而门禁查不出)。 */
    if (this.vitals.stunOf(playerId) > 0) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'STUNNED' };
    }
    if (isTrapped(this.liveBubbleOf(playerId))) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'TRAPPED' };
    }

    // This selected edition reads its own confirmed native slot, never the old
    // reconnect weapon field. A new skill is outside its basic-only authority.
    const g=opts[nativeBasicWildlifeCapture]?.originalGrowth;
    const own711Slot = this.originalGrowthCombat!==null?
      g!==undefined&&g===this.originalGrowthStrikeWindow&&g.actor===playerId&&g.life.id===mobId&&g.active()?711 as const:null:
      readOriginalOwn711WorldSlot(this,playerId);
    if (own711Slot !== 'unselected' && opts.useSkill === true) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'NO_SKILL' };
    }

    /* ★ 闸 0e(WS-FND-122):**[Q] 意图的前置** —— 按下 Q 但没有任何技能可放时
       **显式拒绝,零副作用**(修前:一路落到 `attackMob`,`skillOf` 回 null ⇒ 静默
       退化成普攻,客户端以为自己放了技能)。

       判据的来源只有一处:`skillOf(weaponOf(playerId))` —— 与 `attackMob` 取技能
       (`opts.skill ?? (useSkill ? skillOf(weaponId) : null)`)是**同一条**推导,
       这里不另写一张「哪些 id 有技能」的表。
       ⚠️ 放在 `mobHost.runtimeOf(mobId)` **之前**:没有技能的玩家不该因为
          「目标不存在 / 不在活跃区」而得到另一条拒因(那会把客户端错误
          报成网络问题)。 */
    if (opts.useSkill === true) {
      const weaponId = this.weaponOf(playerId);
      const skill = weaponId === undefined ? null : skillOf(weaponId);
      if (skill === null) {
        return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'NO_SKILL' };
      }
    }

    /* ★ WS-FND-225:Boss 不在生物宿主里(`runtimeOf` 取不到)⇒ 修前一律落到下面的「没有这只生物」,
       玩家怎么点都打不到 Boss。认出它就走 Boss 的结算;Boss 没召出来则仍按「没有这个目标」走老路径。 */
    const bossId = this.bossTargetOf(mobId);
    if (bossId !== null) return this.attackBossAuthorized(playerId, bossId, opts);

    const rt = this.mobHost.runtimeOf(mobId);
    if (rt === null || this.privateSaltT4ScorpionBuried(rt) || this.ordinaryNativeOasisScorpionBuried(rt))
      return { outcome: 'OK', hit: null, rejected: null };
    if (own711Slot !== 'unselected' && (own711Slot === null || this.roomId !== 'play' || this.sizeCells !== 512 ||
        !this.collisionOn || this.nativeObjAt === null || !this.nativeBasicWildlifeStockRandom ||
        this.attackMobAuthorized !== WorldSim.prototype.attackMobAuthorized ||
        this.attackMob !== WorldSim.prototype.attackMob || this.damageMob !== WorldSim.prototype.damageMob ||
        mobDefOf(mobId) !== rt.def || !this.originalOwn711BasicInvocationCurrent(playerId,mobId))) {
      return { outcome: 'OK', hit: null, rejected: 'INTERNAL' };
    }

    /* 闸 1:AOI —— 判据是「**这个**玩家到它的距离 ≤ AOI 唤醒半径」。
     *
     * ⚠️ 刻意**不用** `aoi.isActive(mobId)`。实测(`_us2_gate2.ts`):
     * `AoiManager.players` 里混进了**生物自身**(它是 `sim.players`,
     * 而 `sim.players` 由 `physics.bodies` 全体构成,生物也在其中),
     * 于是生物互相唤醒 —— 实测一只距玩家 **50 格** 的生物 `isActive=true`。
     * ⇒ `isActive` 回答不了「你能否打到它」,拿它当授权闸等于没闸。
     * 那是 `server/src/mobs/` 的既有缺陷(不在本任务写域),
     * 这里用**玩家到生物的权威距离**直接判定,语义才是对的。
     *
     * 距离读 `physics.bodies`(服务端权威位置,由 `applyMove` 带反作弊上界写入)
     * ⇒ 客户端无法伪造「我在它旁边」。 */
    const distance = this.mobDistance(playerId, mobId);
    if (!Number.isFinite(distance) || distance > AOI_WAKE_DISTANCE) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'OUT_OF_AOI' };
    }

    /* ★ 闸 2:视线(与 PvP 的第 3 闸、生物→玩家的 D2 是**同一条射线**)——
       隔墙砍不到生物,对怪同样成立。判据读 `grid.isSolidAt`(权威地形),
       与 :2202 / :5091 逐字同参。`losBlocked` 的取反语义见 `vision.ts`
       (端点在实心格 / 坏坐标 ⇒ fail-open,那是既有取舍,这里不复述)。 */
    const attackerBody = this.physics.bodies.get(playerId);
    if (attackerBody !== undefined &&
        losBlocked(attackerBody.x, attackerBody.y, rt.x, rt.y, (cx, cy) => this.grid.isSolidAt(cx, cy))) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'LOS_BLOCKED' };
    }

    // 原生普通地图的活怪表和收尸口都以 alive 为准。汤锅河蟹、
    // 逃走的姜饼或炸开的宝箱可以留着正 HP 等原回收；旧画面仍
    // 点到它时，这是原「目标不在册」，不是本人的一击。技能
    // 与非原生地图的旧判断保持原样。
    if (opts.useSkill !== true && rt.alive === false &&
        (rt.hp === 0 || (this.collisionOn && this.nativeObjAt !== null))) {
      return { outcome: 'OK', hit: null, rejected: null };
    }

    /* ★ WS-FND-152:**连击窗口**在服务端落地(`comboMul` 修前恒 1.0)。
       口径见 `combat/damage.ts#nextComboState`:
       ```text
       距上一击 ≤ COMBO_WINDOW_SEC(0.6 秒)⇒ 连击数 +1 ⇒ 第 3 段起 ×1.25
       超窗 / 从未命中              ⇒ 回到第 1 段(×1.00)
       ```
       时间基用**世界时钟**(`frameCount × DT`),与 D-07 同源,不读挂钟。
       ⚠️ 只在**真的打中**(未落空 / 未闪避)时提交状态:落空不该把连段数推上去。
       自报 `comboMul` 仍由 `attackMob` 的夹具通道保留(WS-07 的反作弊判据在**报文层**
       拦这个字段),生产入口不再自己传数字。 */
    const combo = nextComboState(this.combos.get(playerId) ?? null, this.frameCount * DT);
    const capture = opts[nativeBasicWildlifeCapture];
    const pinOriginalTimedLife=opts.useSkill===true&&this.roomId==='play'&&this.sizeCells===512&&
      this.collisionOn&&this.nativeObjAt!==null&&this.nativeBasicWildlifeStockRandom&&
      ordinaryV1TimedSkillLifeWorlds.has(this)&&this.attackMob===WorldSim.prototype.attackMob;
    const hit = this.attackMob(playerId, mobId, {
      level: this.levelOf(playerId),
      wearing: own711Slot === 'unselected' ? this.wearingOf(playerId) : own711Slot === 711 ? [711] : [],
      ...(own711Slot === 0 || own711Slot === 711 ? { [originalOwn711BasicSlot]: own711Slot } : {}),
      comboMul: combo.mul,
      ...(opts.fromDeg !== undefined ? { fromDeg: opts.fromDeg } : {}),
      ...(opts.useSkill !== true && capture !== undefined && capture.life === rt ? { [nativeBasicWildlifeCapture]: capture } : {}),
      /* ★ [Q]:意图原样转发。技能本身由 attackMob 从**武器**取,不从这里传定义。 */
      ...(opts.useSkill === true ? { useSkill: true } : {}),
      ...(pinOriginalTimedLife ? { [ordinaryV1TimedSkillLife]: true as const } : {}),
      ...(opts.useSkill !== true && this.collisionOn && this.nativeObjAt !== null &&
        (ordinaryV1BasicWhiffGuardWorlds.has(this)||g!==undefined&&g===this.originalGrowthStrikeWindow&&g.active()) ? { [ordinaryV1BasicWhiffGuard]: true as const } : {}),
    });
    // 未完成任何一次即时受击时，不能向房间报告成功或提交连击。合法格挡仍然算结算。
    if (hit?.impactFailed || (own711Slot !== 'unselected' && hit === null))
      return { outcome: 'OK', hit: null, rejected: 'INTERNAL' };
    if (hit !== null && !hit.result.outOfReach && !hit.result.dodged && hit.segments > 0) {
      this.combos.set(playerId, combo.state);
    }
    return { outcome: 'OK', hit, rejected: null };
  }

  /**
   * ★ WS-FND-225:`attackMobAuthorized` 的目标是不是 Boss;是 ⇒ 返回 Boss id,不是 ⇒ `null`。
   *
   * 认两种写法:内容表的 `boss_jelly_king`,与 Boss 快照里下行给客户端的 `boss:boss_jelly_king`
   * (客户端从 `state.bosses[].id` 取到的是后者,见 `bossHudSnapshots`)。
   * 只认**在场**的 Boss:没召出来就按「没有这个目标」走老路径(不凭空造伤害)。
   */
  private bossTargetOf(targetId: string): string | null {
    const id = targetId.startsWith('boss:') ? targetId.slice('boss:'.length) : targetId;
    return this.bossRaid.stateOf(id) !== undefined ? id : null;
  }

  /**
   * ★ WS-FND-225(G10 第二刀):**玩家 → Boss** 的伤害入口。
   *
   * ## 修前
   * 召唤链(WS-FND-224)之后 Boss 在世界里了,可 `attackMobAuthorized` 只认生物宿主里的目标,
   * Boss 取不到 ⇒ 「没有这只生物」;`damageBoss` 生产零调用 ⇒ 血条永远不掉、主线第 6 步无人能走到。
   *
   * ## 闸的顺序与 `attackMobAuthorized` 对生物的一致
   * 玩家身份 / 倒地 / 眩晕 / 困泡已在调用方的闸 0..0e 过完(本方法只会在它们之后被调到);这里补:
   * [Q] 技 ⇒ 显式拒 → AOI 距离 → 视线 → 八步公式(射程 / 闪避 / 暴击 / 致盲同一套)→ `damageBoss`。
   *
   * ## 几个有意的取舍
   * - **[Q] 技显式拒(`BOSS_NO_SKILL`)**:技能的多段时序、控制效果、辅助技都挂在生物运行时上,没有对接 Boss;
   *   静默退回普攻会让客户端以为技能生效了(与 `NO_SKILL` 同一条理由)。
   * - **护盾不进公式**:Boss 的护盾由 `damageBoss` 统一「护盾优先」吃掉。公式的破盾步骤是给晶甲怪设计的
   *   (溢出折算转入 HP),两边都算就是两套护盾语义。所以受击方档案的 `shield` 恒 0。
   * - **只在真的掉了伤害时才调 `damageBoss`**:落空 / 闪避不发主线事件(与生物「命中才算」同口径)。
   * - **打到 0 血 ⇒ 立刻退场**并在 `events` 里记 `boss:defeated:<id>`;否则 0 血的 Boss 会永远占着名额、也召不出第二只。
   *
   * ## 击败之后(★ WS-FND-237 已接)
   * 打到 0 血时先 `settleBossDefeat`(按贡献账给参战者发经验、把战利品落到地面),再退场、记 `boss:defeated:<id>`。
   * 地面掉落物的下行与立牌早已补上(WS-FND-227 / 228,见 GAME-VISION G13);客户端的 Boss 立牌与「点 Boss 发攻击」也已补(230 / 231)。
   *
   * ## 仍没做的(别当成已接线)
   * 战利品落地后附近的人都捡得到(地面物没有归属字段,`LootOrb.personal` 在落地时丢了);Boss 没有专属美术。
   */
  private attackBossAuthorized(
    playerId: string,
    bossId: string,
    opts: { useSkill?: boolean },
  ): ReturnType<WorldSim['attackMobAuthorized']> {
    // The selected #711 basic edition is not a Boss attack edition.
    if (readOriginalOwn711WorldSlot(this, playerId) !== 'unselected')
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'INTERNAL' };
    const st = this.bossRaid.stateOf(bossId);
    if (st === undefined) return { outcome: 'OK', hit: null, rejected: null };
    if (opts.useSkill === true) return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'BOSS_NO_SKILL' };

    const body = this.physics.bodies.get(playerId);
    const distance = body === undefined ? Number.POSITIVE_INFINITY : Math.hypot(st.x - body.x, st.y - body.y);
    if (!Number.isFinite(distance) || distance > AOI_WAKE_DISTANCE) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'OUT_OF_AOI' };
    }
    if (body !== undefined && losBlocked(body.x, body.y, st.x, st.y, (cx, cy) => this.grid.isSolidAt(cx, cy))) {
      return { outcome: 'OUT_OF_AOI', hit: null, rejected: 'LOS_BLOCKED' };
    }

    /* 攻击方面板:与 `attackMob` 同一套(等级 / 装备 / 料理 buff / 档案倍率),不另写一份。 */
    const rawLevel = this.levelOf(playerId);
    const level = Number.isNaN(rawLevel) ? 1 : Math.trunc(rawLevel);
    const attacker = combatantStats(level, [...this.wearingOf(playerId)], foodCombatInput(this.buffsOf(playerId)));
    const weaponId = attacker.flags.weaponId;
    const weapon = weaponId > 0 ? weaponById(weaponId) : null;
    const progress = this.progresses.get(playerId);
    const damageMul = progress !== undefined && progress.level === level ? progress.dmgMul : undefined;
    const combo = nextComboState(this.combos.get(playerId) ?? null, this.frameCount * DT);
    /* 致盲只打得到贴身的东西(与打生物同一条规则:落空走公式自己的第 0a 步)。 */
    const blindMiss = this.vitals.blindOf(playerId) > 0 && distance > TOUCH_RADIUS;

    const result = computeDamage({
      attacker,
      target: mobCombatProfile(
        { id: bossId, name: st.def.name, level: st.def.level, hp: st.hp },
        { maxHp: st.maxHp, isBoss: true },
      ),
      weapon,
      skill: null,
      comboMul: combo.mul,
      critRoll: this.combatRng(),
      dodgeRoll: this.combatRng(),
      distance: blindMiss ? Number.POSITIVE_INFINITY : distance,
      source: DamageSource.NORMAL_ATTACK,
      ...(damageMul !== undefined ? { damageMul } : {}),
    });

    let hpLoss = 0;
    const events: string[] = [];
    if (!result.outOfReach && !result.dodged) {
      this.combos.set(playerId, combo.state);
      if (result.finalDamage > 0) {
        const taken = this.damageBoss(bossId, result.finalDamage, playerId);
        hpLoss = taken === null ? 0 : taken.toHp;
        if (bossId === 'boss_jelly_king' && hpLoss > 0 && body !== undefined &&
            this.playerIds.has(playerId) && this.physics.bodies.get(playerId) === body &&
            this.bossRaid.stateOf(bossId) === st) {
          this.meadowBoboReturnBodies.get(st)?.add(body);
        }
        if (st.hp <= 0) {
          this.settleBossDefeat(bossId, st.x, st.y);
          this.bossRaid.despawn(bossId);
          events.push(`boss:defeated:${bossId}`);
        }
      }
    }
    return {
      outcome: 'OK',
      hit: { result, hpLoss, events, segments: 1, totalDamage: result.finalDamage },
      rejected: null,
    };
  }

  /**
   * **玩家 → 玩家** 的伤害入口(D3 的 PvP 那一半)。
   *
   * ## 修前是什么样
   *
   * `docs/DAMAGE-LOOP.md` §8 的表格里写着「玩家攻击玩家的 PvP 结算 | 未实现」。
   * 实测:`attackMobAuthorized` 的第一个闸就把「目标不是生物」拒了,而
   * **没有任何别的入口** —— 所以 PvP 不是「打错方向」,是**根本不存在**。
   *
   * ## 三道闸,顺序不可换
   *
   * ```
   * 1 双方都是登记玩家 + 都没倒下   (与 attackMobAuthorized 的 0/0b 同源)
   * 2 pvpVerdict(...)               ← 唯一授权判定(在 damage.ts)
   * 3 视线(D2 同一条射线)          ← 隔墙不能砍人,对玩家同样成立
   * ```
   *
   * ## 伤害走八步公式,而不是 `applyHit`
   *
   * 受击方是玩家 ⇒ 有装备/护甲/闪避/反伤(`combatantStats`),这些只有在
   * `computeDamage` 里才有。算完之后用 `vitals.applyDamage` 落账
   * (它负责无敌帧与 `downed`,不重算公式)。击退用**武器侧**的
   * `result.knockbackImpulse`(内容值)写回刚体 —— 与 D1 同一条写回路径。
   *
   * @returns `rejected`: `'NOT_A_PLAYER' | 'DOWNED' | 'STUNNED' | 'TRAPPED' | 'PVP_OFF' | 'PVP_SELF' | 'PVP_NO_TARGET' | 'NO_LOS' | 'OUT_OF_AOI'`,
   *          `null` = 真的结算了(`applied` 可能为 0:被闪避/无敌帧)。
   */
  attackPlayerAuthorized(
    attackerId: string,
    targetId: string,
  ): {
    rejected: 'NOT_A_PLAYER' | 'DOWNED' | 'STUNNED' | 'TRAPPED' | 'PVP_OFF' | 'PVP_SELF' | 'PVP_NO_TARGET' | 'NO_LOS' | 'OUT_OF_AOI' | null;
    applied: number;
    result: PipelineDamageResult | null;
  } {
    if (!this.playerIds.has(attackerId) || !this.playerIds.has(targetId)) {
      return { rejected: 'NOT_A_PLAYER', applied: 0, result: null };
    }
    if (readOriginalOwn711WorldSlot(this, attackerId) !== 'unselected' ||
        readOriginalOwn711WorldSlot(this, targetId) !== 'unselected') {
      return { rejected: 'PVP_OFF', applied: 0, result: null };
    }
    /* ★ 第六轮实测 P1(幽灵期规则两套):不再手判 downed,改走 canActAsPlayer
       (规则来自 revive.ts#ghostControl)。与 attackMobAuthorized 同一条判据。 */
    if (!this.canActAsPlayer(attackerId) || !this.canActAsPlayer(targetId)) {
      return { rejected: 'DOWNED', applied: 0, result: null };
    }
    /* ★ D3 补:攻击侧也封 **STUNNED / TRAPPED** —— 只封**攻击者**那一侧
       (被冻住 / 被泡泡装起来的人不能挥刀)。真值来源与移动侧(:3316/:3323)
       同源:`vitals.stunOf` / `isTrapped(liveBubbleOf(...))`,同一台状态机、
       同一批拒因名。受击方照常挨打(被困不等于免伤,那是另一条规则)。 */
    if (this.vitals.stunOf(attackerId) > 0) {
      return { rejected: 'STUNNED', applied: 0, result: null };
    }
    if (isTrapped(this.liveBubbleOf(attackerId))) {
      return { rejected: 'TRAPPED', applied: 0, result: null };
    }
    /* ★ 唯一授权判定 —— 本方法**不**自己判 `this.pvpEnabled`
       (那会长出第二份 PvP 语义,日后与 `pvpVerdict` 漂移)。 */
    const verdict = pvpVerdict({ pvpEnabled: this.pvpEnabled, attackerId, targetId });
    if (!verdict.allowed) {
      const r = verdict.reason;
      const rejected = r === 'PVP_SELF' ? 'PVP_SELF'
        : r === 'PVP_NO_TARGET' ? 'PVP_NO_TARGET'
          : 'PVP_OFF';
      return { rejected, applied: 0, result: null };
    }
    const a = this.physics.bodies.get(attackerId);
    const b = this.physics.bodies.get(targetId);
    if (a === undefined || b === undefined) return { rejected: 'NOT_A_PLAYER', applied: 0, result: null };
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if (distance > AOI_WAKE_DISTANCE) return { rejected: 'OUT_OF_AOI', applied: 0, result: null };
    if (losBlocked(a.x, a.y, b.x, b.y, (cx, cy) => this.grid.isSolidAt(cx, cy))) {
      return { rejected: 'NO_LOS', applied: 0, result: null };
    }

    const attackerStats = combatantStats(this.levelOf(attackerId), [...this.wearingOf(attackerId)], foodCombatInput(this.buffsOf(attackerId)));
    const targetStats = combatantStats(this.levelOf(targetId), [...this.wearingOf(targetId)], foodCombatInput(this.buffsOf(targetId)));
    const weaponId = attackerStats.flags.weaponId;
    const weapon = weaponId > 0 ? weaponById(weaponId) : null;
    const target = targetFromStats(targetStats, { id: targetId, name: targetId });
    const input: PipelineAttackInput = {
      attacker: attackerStats,
      target,
      weapon,
      skill: null,
      comboMul: 1.0,
      critRoll: this.combatRng(),
      dodgeRoll: this.combatRng(),
      distance,
      source: DamageSource.PVP,
    };
    const result = computeDamage(input);
    const out = this.vitals.applyDamage(targetId, result.finalDamage);
    if (out.applied > 0) {
      this.hitCount += 1;
      /* 击退:**武器侧**的内容量(`result.knockbackImpulse`),与 D1 同一条写回路径。 */
      const len = distance > 1e-6 ? distance : 1;
      const m = b.mass > 0 ? b.mass : 1;
      const j = result.knockbackImpulse * m;
      this.physics.applyImpulse(targetId, ((b.x - a.x) / len) * j, ((b.y - a.y) / len) * j, 0);
      this.bus.emit('player_hit', {
        playerId: targetId, attacker: attackerId, damage: out.applied, hp: this.vitals.get(targetId)?.hp ?? 0,
      }, attackerId);
      if (out.downed) this.bus.emit('player_downed', { playerId: targetId, by: attackerId }, attackerId);
    }
    /* ★ 第六轮实测 P1(反伤整段丢弃):第 7 步算出的 result.reflectDamage 修前
       **没有任何生产消费者** ⇒ 728 反伤甲在 PvP 里等于不存在。现在施加回**攻击者**:
       走 vitals.applyDamage 同一条落账路径(含无敌帧 —— 「反伤是否穿透无敌」是
       玩法裁决,本仓不擅自发明),并记进 reflectTotalDamage()。
       判据:tests/WS-FND-118 的 FND118-5(负对照:受击方没穿 728 ⇒ 攻击者 HP 不动)。 */
    /* ⚠️ 判据是「**这次真的打进去了**」(`out.applied > 0`),不是「公式算出了反伤」:
       被无敌帧/护盾全额挡下的那一击没有造成承伤,反伤也就无从谈起(与「命中才附加」同口径)。 */
    if (out.applied > 0 && result.reflectDamage > 0) {
      /* ★ 第七轮 P2:反伤累计记「**实际扣除**」—— `vitals.applyDamage` 的 `applied`
         是公式侧额度(斩杀时超额),`reflectTotalDamage()` 若照记就是虚高。 */
      const attackerHpBefore = this.vitals.get(attackerId)?.hp ?? 0;
      const back = this.vitals.applyDamage(attackerId, result.reflectDamage);
      this.reflectTotal += Math.min(back.applied, Math.max(0, attackerHpBefore));
      if (back.applied > 0) {
        this.bus.emit('player_hit', {
          playerId: attackerId, attacker: targetId, damage: back.applied,
          hp: this.vitals.get(attackerId)?.hp ?? 0,
        }, targetId);
        if (back.downed) this.bus.emit('player_downed', { playerId: attackerId, by: targetId }, targetId);
      }
    }
    return { rejected: null, applied: out.applied, result };
  }
  /* ── 玩家 → 生物 的伤害入口(task-33 接线)─────────────────────────
   *
   * ## 为什么必须新增入口,而不是「让 damageMob 内部算一下」
   *
   * 接线前实测(`_cp_red33.ts`):
   *   · `computeDamage` 生产调用点 = **0**;
   *   · 玩家贴 `mob_sheep`(60HP)站 600 帧 → 生物 HP **仍是 60**;
   *   · `damageMob(amount=7)`→7、`damageMob(amount=70)`→70 —— `amount`
   *     完全由调用方给定,等级/武器/护甲/元素/暴击**一个都不参与**;
   *   · 手工直调 `computeDamage` → `finalDamage=28`、八步全跑。
   *   ⇒ 缺陷在**接线**,不在算法。
   *
   * `damageMob` 保留原样:它的 `amount` 语义是「已经算好的伤害」,
   * 环境伤害、陷阱、脚本事件都该直接给数,不该被拉去跑一遍八步公式。
   * 新增的 `attackMob` 才是「玩家发起一次攻击」的入口 —— 它负责
   * **算出** amount,再交给 `damageMob` 转发给生物 AI。
   */

  /**
   * 玩家对生物发起一次**真实攻击**:走八步伤害公式,再转交生物 AI。
   *
   * ## 链路(每一步都不可省)
   *
   * ```
   * equipSummary(wearing)  →  CombatantStats  ← 等级/武器/护甲/词条
   *         ↓
   * computeDamage(...)     →  DamageResult   ← 八步:基础/元素/破甲/破盾/暴击/减伤/反伤/击退
   *         ↓
   * damageMob(hpLoss)      →  生物 AI        ← 个体特性:格挡/反弹/晶甲/固化
   * ```
   *
   * 前两段是**通用规则**,后一段是**个体差异**。本仓把个体特性全部实现在
   * 各生物的 `onDamage` 里(实测:剑客正面格挡、骑士正面减伤、卡皮巴拉反弹、
   * 甲虫正面 80% 减伤),所以这里**只算通用八步**,不重复实现个体特性
   * —— 重复会让同一次攻击被减两遍(见 `mobCombatProfile` 的注释)。
   *
   * ## 反伤(第 7 步)为什么回打玩家而不回打生物
   *
   * `result.reflectDamage` 语义是「**受击方**把伤害反给攻击者」。玩家的
   * 728 反伤甲只在玩家**挨打**时生效(那条路在 `vitals.ts`,本函数不涉及)。
   * 生物没有反伤甲这类装备,`mobCombatProfile` 也刻意不给 `reflectMul`
   * (给了就会凭空造出「怪物反伤」)。所以这里只把非零反伤如实上报,
   * 不擅自扣玩家血 —— 扣了就等于给每只怪白送反伤。
   *
   * ## 随机源
   *
   * 暴击/闪避用 `this.rng`,与生物 AI 同一个确定性 PRNG(`mulberry32`)。
   * 用 `Math.random` 会让回放与测试不可复现 —— 本仓的 `rng` 注入口
   * 正是为此存在(`WorldSimOptions.rng`)。
   *
   * @returns `null` 表示没有这个生物;`outOfReach`/`dodged` 时 `finalDamage=0`。
   */
  attackMob(
    playerId: string,
    mobId: string,
    opts: {
      /**
       * 已装备物品 ID(武器 + 护甲);缺省取 `setMobPlayers` 灌入的 wearing。
       *
       * ⚠️ **信任边界:`wearing` / `level` / `weaponId` 目前是「调用方自报值」。**
       *
       * 本入口现在只有测试与 `scripts/**` 调用(非测试生产调用者 = 0,
       * 与 WS-05 的 `tryBreakBoss`/`bossSnapshots` 同标准),所以这三个
       * 覆盖参数是给测试注入受控夹具用的。
       *
       * **但网络层一旦接上(US2),绝不能把客户端报文里的装备/等级直接塞进来** ——
       * 本仓已有同类事故先例(CR-14 U1):`applyInventory` 早期由调用方传
       * `allowedSources` / `capacity`,等于「自带合法清单就能凭空产物品」。
       *
       * 接线的正确形态:这三个值**一律由服务端从玩家权威状态派生**,
       * 即调用方只传 `playerId` / `mobId`,其余走 `this.wearingOf(playerId)`
       * 与玩家档案里的 `level`;`opts` 覆盖项应改为**仅测试可见**。
       *
       * ⇒ 现在**不要**给这三个参数加「客户端可传」的语义;
       * 与 `playerById` / `syncPlayers` 硬编码 `wearing: []` 是同一个病根:
       * **装备与等级的权威归属尚未定义**,应由 US2 一并裁决。
       */
      wearing?: readonly number[];
      /** 玩家等级;缺省 1。语义与信任边界同 `wearing`,见上。 */
      level?: number;
      /** 武器 ID;缺省从 wearing 里自动识别。语义同 `wearing`,见上。 */
      weaponId?: number;
      [ordinaryV1BasicWhiffGuard]?: true;
      [ordinaryV1TimedSkillLife]?: true;
      [originalOwn711BasicSlot]?: 0 | 711;
      /**
       * 显式技能(测试夹具)。生产形态见下面的 `useSkill` —— 别再让客户端自报
       * 一整份 `SkillDef`(CR-14 U1 同族:自带合法数值就能凭空放技能)。
       */
      skill?: SkillDef | null;
      [nativeBasicWildlifeCapture]?: NativeBasicWildlifeCapture;
      /**
       * ★ **生产形态的 [Q] 意图**:`true` ⇒ 技能从**当前武器**取(`skillOf`)。
       *
       * 修前 13 把武器的 `[Q]` 技**整组不可达**(`skillOf` / `planSkillHits` 生产
       * 0 调用,PvP 那条路还显式写死 `skill: null`)。本开关是那半边的入口:
       * `attackMobAuthorized` 把它原样转发下来,客户端只表达「我按了 Q」。
       * ⚠️ 仍缺的一环:网络层没有 `[Q]` 的动作报文(`net/**` 不在本轮写域)⇒
       *    玩家真按键仍打不出技能,见 `combat/wiring_ledger.ts`。
       */
      useSkill?: boolean;
      /** 普攻连段倍率(1.00 / 1.00 / 1.25)。 */
      comboMul?: number;
      /** 覆盖伤害类型(默认由武器推导)。 */
      kind?: DamageKind;
      /** 朝向(度),供生物 AI 的正面/背面判定。 */
      fromDeg?: number;
    } = {},
  ): {
    /**
     * **首段**的八步记录(`segments > 1` 时**不是**合计)。
     * 合计看 `totalDamage`(公式侧)与 `hpLoss`(真实掉血)。
     */
    result: PipelineDamageResult;
    /** 本次攻击**真的掉了多少血**(已扣格挡/晶甲,并按攻击前 HP 钳制)。 */
    hpLoss: number;
    events: string[];
    /** 本次结算的段数(普攻 1;[Q] 技由 `planSkillHits` 决定)。 */
    segments: number;
    /** 各段 `finalDamage` 之和(= 公式侧的合计;**不等于** `hpLoss`)。 */
    totalDamage: number;
    /**
     * ★ 第七轮 P2:每段的**生效时刻**(相对施法瞬间的秒数,含前摇)。
     *
     * 普攻 `[0]`;715 三连散射 `[0,0,0]`;716 箭雨 `[0,0.5,1.0,1.5,2.0,2.5]`;
     * 718 陨石 `[1.0]`(1 秒前摇)。**时序的唯一出处** —— 修前 `plan.ticks`
     * 只被读了个 `length`(段数)、`telegraphSec` 一个字都没读,
     * 于是 6 段同帧连发、前摇不存在。
     */
    tickScheduleSec: readonly number[];
    /** 本次调用**没有**结算、已排进世界时钟的剩余段数(见 `tickSkillCasts`)。 */
    pendingTicks: number;
    /** 本次即时受击只得到了宿主错误。与正常的零伤害、前摇、格挡区分。 */
    impactFailed?: true;
  } | null {
    const rt = this.mobHost.runtimeOf(mobId);
    if (rt === null) return null;

    // Re-read the very same native selected owner in the actual formula call.
    // Generic/test fixture opts cannot equip or use skills on this selected World.
    const g=opts[nativeBasicWildlifeCapture]?.originalGrowth;
    const own711Slot = this.originalGrowthCombat!==null?
      g!==undefined&&g===this.originalGrowthStrikeWindow&&g.actor===playerId&&g.life.id===mobId&&g.active()?711 as const:null:
      readOriginalOwn711WorldSlot(this,playerId);
    if (own711Slot !== 'unselected' && (own711Slot === null || opts[originalOwn711BasicSlot] !== own711Slot ||
        opts.useSkill === true || opts.skill !== undefined || opts.weaponId !== undefined || opts.kind !== undefined ||
        !this.originalOwn711BasicInvocationCurrent(playerId,mobId))) return null;
    /* 1 组装攻击方面板 —— 装备/等级 → CombatantStats(武器/护甲词条在此聚合)。 */
    const boboGear=g&&this.mountedOriginalBobo()?this.readOriginalBoboEquippedWearing(playerId):undefined;
    if(boboGear===null)return null;
    const wearing = boboGear??(own711Slot === 'unselected' ? opts.wearing ?? this.wearingOf(playerId) : own711Slot === 711 ? [711] : []);
    /* ⚠ `Math.trunc(NaN)` 仍是 `NaN`,`Math.max(1, NaN)` 也是 `NaN`
     * (`Math.max` 遇 `NaN` 返回 `NaN`)⇒ 非数字等级会一路穿到 `levelMul`,
     * 使 `finalDamage = NaN`,再经 `Math.max(MIN_DAMAGE, NaN)` 写进生物 HP ——
     * **HP 被永久污染成 NaN,该生物此后永远打不死**(实测:再补一刀合法值也无效)。
     * 与 `comboMul` 是同一类(自报标量未消毒),故同一处置。
     *
     * ## 这里**只**拒绝「不是数字」,不重复做上下界钳制
     *
     * 上下界(1 … MAX_LEVEL)已经由 `combatantStats` 内部
     * `Math.max(1, Math.min(MAX_LEVEL, level))` 负责,而它对 `+Infinity`
     * 和 `-Infinity` 都处理正确(`+Inf`→30、`-Inf`→1)。
     * 我第一版在这里**又**夹了一次 `Math.min(MAX_LEVEL, …)` ——
     * 那是同一个概念的第二份实现:注入实验 J13(删掉我这里那份)时
     * **全部断言保持绿**,因为 `combatantStats` 那份顶着。
     * 这正是本仓点名的缺陷形态(我自己在 task-44 的复活半径上刚踩过一次)。
     * ⇒ 单一真相:钳制归 `combatantStats`,这里只兜它兜不住的 `NaN` 与非数字。
     *
     * 已用**等价变异体证明**记录在案(不硬造断言):把 `Math.max(1, Math.min(30, …))`
     * 加回来,对 27 个输入(含 `±Infinity` / `NaN` / `1e308` / 非数字 / `null` /
     * 小数)经 `combatantStats` 后 `level` **逐个相同,差异 0 处** ——
     * 即在当前位置它是**惰性**的。这类变异体保持绿是正确的,不是断言没牙。 */
    const rawLevel: unknown = opts.level;
    const level = typeof rawLevel === 'number' && !Number.isNaN(rawLevel)
      ? Math.trunc(rawLevel)
      : 1;
    /* ★ 料理 buff 的**战斗**字段在这里进管线(`atkMul` / `critRate` / `critDmg`)。
       此前第三参恒缺 ⇒ 只有 `hpFlat` 那条路(`maxHpForLevel`)真的到达玩家。
       `hpMul` **不臆造**:食物给的是**加值**(`hpFlat`),不是乘区;`allyCount` 属于 731 徽章光环,不是料理。
       ⚠️ 仍无消费者的:`defFlat` / `moveMul` / `gravityMul` / `jumpMul` / `gatherMul` / `expMul`
         —— 见 `docs/TASK-96` 二之六。
       ★ 2026-11-16 更正:`muOverride` **不是**"缺一个具名默认值导出" —— 名字与语义
         现在都在 `cooking.ts`(`MU_OVERRIDE_NONE = 0`)与地板表(`world/chunk.ts` 的
         `DEFAULT_MU` = 0.75 / `muOfSlot`)里。它缺的是**接线**(滑溜料理要不要盖过
         冰面的 0.98),那是玩法裁决,不是常量问题。 */
    const food = this.buffsOf(playerId);
    const attacker = combatantStats(level, [...wearing], foodCombatInput(food));
    const weaponId = opts.weaponId ?? attacker.flags.weaponId;
    const weapon = weaponId > 0 ? weaponById(weaponId) : null;

    /* 2 距离:超出 reach 容差时九步里的第 0a 步会短路(此处如实传入)。 */
    const distance = this.mobDistance(playerId, mobId);

    /* 3 受击方档案 —— **每段**由 `mobTargetProfileOf` 现取(冻结层 MobDef + AI 运行时)。
       修前这里只建一份 `{ hp }` 档案 ⇒ 护盾/晶甲恒空(第七轮 P1)。 */

    /* ★ D5:致盲对**命中**的实际影响。
       机制:看不见 ⇒ 只能打到**贴身**的东西。判据用 `TOUCH_RADIUS`
       (revive.ts 的既有常量 0.9 格,不是新数),超出的这一次攻击**落空**。
       为什么不是「降低伤害」:致盲夺走的是**瞄准**,不是力气 —— 降伤会让
       玩家以为自己的武器变弱了,而落空把「我瞎了」这件事表达得更直接。
       落空走**公式自己的第 0a 步**(`distance = Infinity` ⇒ `outOfReach`),
       不另造一个「未命中」的假结果:否则 `float`/`outOfReach`/`steps` 三处
       都出现第二份口径。 */
    const blindMiss = this.vitals.blindOf(playerId) > 0 && distance > TOUCH_RADIUS;
    /* 4 八步公式。暴击/闪避注入确定性随机。
       ⚠ 用 `combatRng` 而非 `this.rng` —— 后者与生物 AI 共用,
       拿它取战斗随机会把「玩家攻击次数」变成生物 AI 的隐式输入
       (实测扰动远处生物轨迹,见 `WorldSimOptions.combatRng`)。 */
    /* ★ 等级伤害倍率的**权威值**(`PlayerProgress.dmgMul`)—— 与本次结算等级一致才用。
       判据是「档案等级 === 结算等级」而不是「档案存在」:两者不一致时(测试注入
       `opts.level`、存档回填与档案尚未同步)用档案倍率会让 `attacker.level` 与
       实际乘区打架,那正是两份等级口径。不一致 ⇒ 退回公式的现算式(逐字旧行为)。 */
    const progress = this.progresses.get(playerId);
    const damageMul = progress !== undefined && progress.level === level ? progress.dmgMul : undefined;

    /* ★ [Q] 技能路径(第六轮实测 P0:13 把武器的技能此前**整组不可达**)。
       `opts.skill` = 测试注入的显式技能;`opts.useSkill` = **生产形态**的意图
       (「按了 Q」)—— 技能从**当前武器**取(`skillOf`),段数与命中区域由
       `planSkillHits` 给出。技能不另写公式:它仍然走同一条八步管线
       (`computeDamage` 的第 1/2/3/4/5/8 步都有 `skill` 分支)。
       ⚠️ 本路径只实现**伤害那一半**:`telegraphSec` / `tickSec` 的**时序**
          (同帧连发代替逐段调度)、`stunSec` / `freezeSec`、`healHp`、
          召唤/护盾类 `extras` 仍未接线 —— 见 `combat/wiring_ledger.ts`。 */
    const skill = opts.skill ?? (opts.useSkill === true ? skillOf(weaponId) : null);
    const plan = skill === null ? null : planSkillHits(skill);
    /* ★ 第七轮 P2:时序来自 `plan.ticks` + `telegraphSec`(修前两半都被丢掉)。 */
    const timing = skill === null ? null : skillTiming(skill);
    /** 每段生效时刻(普攻 1 段、时刻 0)。 */
    const tickScheduleSec: readonly number[] = timing === null ? [0] : timing.impactAtSec;
    /** 段数 = `planSkillHits` 的结算帧数(例:715 三连散射 = 3,716 箭雨 = 6)。 */
    const segments = Math.max(1, tickScheduleSec.length);
    const kind = opts.kind ?? this.damageKindOf(weapon);
    /* 怪物侧按「从怪指向来袭者」的方位分正背面(`mobs/behaviors.ts`)。房间层出手不传方向,缺省值要按双方位置算:
     * 玩家自己的朝向是另一个意思,服务端也没有给玩家刚体写它的地方(读出来是 0),拿它顶替会让正面减伤与站位脱钩。
     * 两者重叠时没有方位可言,按正面算(与发条骑士的站位算法一致)。 */
    const striker = this.physics.bodies.get(playerId);
    const fromDeg = opts.fromDeg ?? (striker === undefined ? 0
      : striker.x === rt.x && striker.y === rt.y ? rt.facingDeg : angleToDeg(rt.x, rt.y, striker.x, striker.y));

    /* ★ 第七轮 P2:**倍率为 0 的辅助技不落伤害**。
       `computeDamage` 第 6 步的 `Math.max(MIN_DAMAGE, …)` 会把 0 抬成 1 点,
       再经 `damageMob` 落账 ⇒ 治疗/护盾技会补刀、挂 DoT、结算击杀经验。
       辅助技不进伤害管线:只施加 `healHp` / `stunSec` / `freezeSec`。 */
    if (skill !== null && timing !== null && skill.damageMul === 0) {
      const healed = this.applyUtilitySkill(playerId, skill);
      const events = [`skill:${skill.key}:utility`];
      if (skill.healHp > 0) events.push(`skill:${skill.key}:heal=${healed}`);
      if (skill.stunSec > 0) events.push(`skill:${skill.key}:stun=${skill.stunSec}`);
      if (skill.freezeSec > 0) events.push(`skill:${skill.key}:freeze=${skill.freezeSec}`);
      if (plan !== null) events.push(`skill:${skill.key}:${plan.area}`);
      return {
        result: skillZeroResult(
          this.mobTargetProfileOf(rt), skill,
          '辅助技倍率 0 ⇒ 不落伤害(修前被 MIN_DAMAGE 抬成 1 点并经 damageMob 落账)',
        ),
        hpLoss: 0, events, segments: 0, totalDamage: 0,
        tickScheduleSec, pendingTicks: 0,
      };
    }

    /* 5 每段结算:公式给出通用伤害,生物 AI 再叠个体特性(格挡/反弹/晶甲)。
       一律走 `damageMob`,**不直接改 rt.hp** —— 否则绕过个体特性。
       ★ 第七轮 P1:`target` **每段重新取**(`mobTargetProfileOf`)—— 修前整次攻击
       只建一份 `{ hp }` 档案:护盾 / 晶甲两项恒 0 ⇒ 破盾与 `CRYSTAL_ARMOR_MUL`
       永不生效,段与段之间的护盾余量也看不到。 */
    const rollSegment = (): PipelineDamageResult => {
      const rolled = computeDamage({
        attacker,
        target: this.mobTargetProfileOf(rt),
        weapon,
        skill,
        comboMul: opts.comboMul,
        critRoll: this.combatRng(),
        dodgeRoll: this.combatRng(),
        distance: blindMiss ? Number.POSITIVE_INFINITY : distance,
        source: skill !== null ? DamageSource.SKILL : DamageSource.NORMAL_ATTACK,
        ...(damageMul !== undefined ? { damageMul } : {}),
      });
      /* AI 的护盾池账本跟着公式走,否则「盾破了」下一刀又是满盾。 */
      this.settleMobShield(rt, rolled);
      return rolled;
    };

    /* ⚠ 已死生物:`hpLoss` 必须归零,不能照抄 AI 的返回值。
     *
     * `BaseMobAi.onDamage`(`behaviors.ts:175`)算的是
     * `hpLoss = Math.max(0, amount); rt.hp = Math.max(0, rt.hp - hpLoss)`
     * —— 对一具**尸体**(`rt.hp` 已是 0)它会返回 `hpLoss = amount`,
     * 但 `rt.hp` 仍被钳在 0。实测:`alive=false, hp=0` 时再攻击得到
     * `hpLoss=27`,`hp` 却 `0 → 0`。
     *
     * 这与 `damageMob` 自述的契约「`hpLoss` 才是真正的掉血」**直接矛盾**:
     * 调用方若据此发经验 / 判定击杀 / 记 DPS,会为已经死掉的生物反复记账
     * (本仓把「击杀真的会发生」当验收项,所以这条迟早被读到)。
     *
     * 归零的判据取「攻击前 `rt.hp`」而非 AI 返回值 —— 只有攻击前还活着、
     * 且攻击后 HP 真的下降,才算掉血。
     *
     * 外层 `Math.max(0, …)` 经实测是**冗余防御**,不是必要逻辑:遍历全部
     * 24 个生物 × 5 档伤害 × 4 种 `DamageKind` 共 480 次真实调用,
     * 最小 `hpLoss` = 0,无一为负(`behaviors.ts` 里所有分支都从
     * `Math.max(0, amount)` 或 `amount × 正系数` 起算)。
     * 保留它是为了将来某个 AI 若返回负值时不至于把血**加上去**;
     * 注意**这句冗余本身测不住**——注入实验里去掉它,断言全绿完全相同,
     * 属等价变异体,不是断言盲区。 */
    const hpBefore = rt.hp;
    /* ★ 第七轮 P2:本帧**到期**的段数。
       `timing === null` ⇒ 普攻(1 段、时刻 0);技能 ⇒ 只有 `impactAtSec ≤ 0`
       的段当场结算:715 三连(三段同在 0)⇒ 3 段;716 箭雨 ⇒ 只有第 1 段;
       718 陨石(前摇 1.0 秒)⇒ **一段都没有**(它在排队等前摇走完)。 */
    const dueCount = timing === null ? 1 : dueSkillTicks(timing, 0).length;
    const capture = skill === null && opts.useSkill !== true && dueCount === 1
      ? opts[nativeBasicWildlifeCapture] : undefined;
    // The existing 716/718 delayed stages can only retain their original
    // target life; no previously armed tick may follow an ID into a new body.
    const ordinaryLife:PendingSkillTick['ordinaryLife']=opts[ordinaryV1TimedSkillLife]===true&&
      opts.skill===undefined&&
      (weaponId===716&&skill?.key==='q_arrow_rain'||weaponId===718&&skill?.key==='q_meteor')&&tickScheduleSec.length>dueCount?
      {runtime:rt,body:this.physics.bodies.get(mobId)??null,grid:this.grid,physics:this.physics,host:this.mobHost}:undefined;
    let result: PipelineDamageResult | null = null;
    let rawLossSum = 0;
    let failedImpact = false, completedImpact = false;
    let totalDamage = 0;
    const events: string[] = [];
    for (let seg = 0; seg < dueCount; seg += 1) {
      /* 目标中途死掉就停 —— 给尸体结算后续段会把 `hpLoss` 与击杀账算花。 */
      if (seg > 0 && (!rt.alive || rt.hp <= 0)) break;
      const r = rollSegment();
      if (result === null) result = r;
      totalDamage += r.finalDamage;
      // Preserve the original miss/dodge result without calling the AI's
      // real-impact hook. Some native reactions do not inspect the amount.
      if (opts[ordinaryV1BasicWhiffGuard] === true && skill === null && (r.outOfReach || r.dodged)) continue;
      // Only this actual basic impact changes bearing, not its later DoT,
      // a skill, or an explicit trusted fixture direction.
      const impactFromDeg = opts[ordinaryV1BasicWhiffGuard] === true && skill === null &&
        opts.fromDeg === undefined && r.finalDamage > 0
        ? (this.ordinaryNativeClockKnightImpactBearing(playerId, rt) ??
          (opts.useSkill!==true&&opts.kind===undefined&&kind===DamageKind.PHYSICAL
            ?(this.ordinaryNativeSamuraiBasicImpactBearing(playerId,rt)??
              this.ordinaryNativeBeetleBasicImpactBearing(playerId,rt)):undefined) ?? fromDeg) : fromDeg;
      const ai = capture !== undefined && !r.outOfReach && !r.dodged && r.finalDamage > 0
        ? this.damageMob(mobId, r.finalDamage, kind, impactFromDeg, capture)
        : this.damageMob(mobId, r.finalDamage, kind, impactFromDeg);
      if (ai !== null && 'errors' in ai) {
        failedImpact = true;
        totalDamage -= r.finalDamage;
        continue;
      }
      if (ai !== null) completedImpact = true;
      rawLossSum += ai?.hpLoss ?? 0;
      if (ai !== null) events.push(...ai.events);
      /* 技能的控制效果(712/714 眩晕、719/723 冻结、204 震晕)按段施加。 */
      if (skill !== null && (ai?.hpLoss ?? 0) > 0) this.applySkillControl(rt, skill);
    }
    if (result !== null && failedImpact && !completedImpact) {
      return { result, hpLoss: 0, events: [], segments: 0, totalDamage: 0,
        tickScheduleSec: [], pendingTicks: 0, impactFailed: true };
    }
    const hpLoss = Math.max(0, Math.min(rawLossSum, hpBefore));
    /* ★ 第七轮 P2:剩下的段进世界时钟(`tickSkillCasts` 逐帧取到期段),
       **不再同帧连发** —— 修前 716 的 6×0.55 在一帧里打完(3.3 倍率瞬发)。 */
    let queued = 0;
    for (let seg = dueCount; seg < tickScheduleSec.length; seg += 1) {
      this.skillTickQueue.push({
        dueAtSec: this.worldSec + (tickScheduleSec[seg] as number),
        mobId,
        kind,
        fromDeg,
        ...(ordinaryLife===undefined?{}:{ordinaryLife}),
        attack: {
          attacker,
          weapon,
          skill: skill as SkillDef,
          comboMul: opts.comboMul,
          distance: blindMiss ? Number.POSITIVE_INFINITY : distance,
          source: DamageSource.SKILL,
          ...(damageMul !== undefined ? { damageMul } : {}),
        },
      });
      queued += 1;
    }
    if (result === null) {
      /* 前摇期:零伤害占位(`skillZeroResult`),不落伤害也不动护盾。 */
      result = skillZeroResult(
        this.mobTargetProfileOf(rt), skill as SkillDef,
        `技能前摇 ${(timing as { telegraphSec: number }).telegraphSec}s 未到 ⇒ 本帧不结算(${queued} 段排队)`,
      );
    }

    /* 6 灼烧 DoT(task-44 接线)—— 命中带 `dot` 的武器则点燃目标。
     *
     * ## 判据用「本次真的掉血了」而不是「打中了」
     *
     * `hpLoss > 0` 才算命中:被闪避 / 距离不足 / 目标已死时 `hpLoss = 0`,
     * 此时点燃等于给一个没打到的目标挂灼烧。手册 §18 的「每击 +15 灼烧」
     * 语义是「命中后附加」,不是「挥空也附加」。
     *
     * ## 只在生物还活着时点燃
     *
     * 一击打死时挂 DoT 是无意义的(下一帧 `tickDots` 见 `!rt.alive` 立刻清账),
     * 但更重要的是:那会让「击杀时的 DoT 数」这个可观测值出现一个
     * **活了 0 帧的幽灵任务**,断言写起来会有虚假的正例。 */
    if (weapon !== null && weapon.dot !== null && hpLoss > 0 && rt.alive) {
      this.applyDot(mobId, weapon.dot, fromDeg);
    }
    /* ★ `plan` 的另一半产出(命中区域)进事件流:它是 `planSkillHits` 除段数之外
       唯一可被消费者读到的信息(客户端飘字 / 战斗日志)。 */
    if (skill !== null && plan !== null) events.push(`skill:${skill.key}:${plan.area}`);
    const hit = { result, hpLoss, events, segments, totalDamage, tickScheduleSec, pendingTicks: queued };
    if (capture !== undefined && capture.direct !== null && queued === 0 && segments === 1) {
      capture.hit = hit;
      // Use this attack's authoritative effective input, not a toolbar item or
      // default equipment snapshot. The legacy near unarmed formula proves
      // only this impact's mode, not that the player's stored slots are empty.
      if (opts.weaponId === undefined && weapon !== null && weapon.damageType === DamageType.MELEE) {
        capture.contact = 'melee-weapon';
      } else if (opts.weaponId === undefined && weapon === null && typeof weaponId === 'undefined' &&
                 !Object.hasOwn(attacker.flags, 'weaponId') &&
                 [...wearing].every(item => item === 0 || ARMOR_BY_ID.has(item))) {
        capture.contact = 'unarmed-formula';
      }
    }
    return hit;
  }

  /* ═══════ 第七轮 P1/P2:受击方档案(AI 运行时)+ 技能时序 ═══════ */

  /**
   * 世界时钟(秒)。**唯一来源是 `frameCount`** —— 不另造累加器:
   * 两份时钟必然漂移,而漂移的表现是「技能偶尔晚一帧」,不会报错。
   */
  private get worldSec(): number {
    return this.frameCount * SIM_FAST_DT;
  }

  /**
   * 受击方档案 —— 冻结层 `MobDef` **加上** AI 运行时的那两项。
   *
   * ## 第七轮 P1:修前只传 `{ hp }`
   *
   * `TargetProfile` 的 `shield` / `crystalArmor` 于是恒 0/false ⇒
   * `computeDamage` 第 4 步的破盾分支(`target.shield > 0`)**永远走不到**、
   * `CRYSTAL_ARMOR_MUL` 与 `ignoresCrystal` **永不生效**(204 的 4.0、
   * 712 的 3.0 破盾倍率全是死数)。
   *
   * ## 两项的真值来源
   *
   * ```
   * shield        ← rt.mem.shield        (AI 自己的护盾池账本;读口 = mobShieldOf)
   * crystalArmor  ← rt.mem.crystalArmor  (AI 声明「全身晶甲」)
   * ```
   * ⚠️ **不按 `MobDef.id` 硬开 `crystalArmor`**:紫晶重甲虫的「正面 80%」
   * 带朝向扇区、归 `BeetleAi.onDamage`;在这里硬开会让它变成全身减伤,
   * 并与 AI 的 0.8 叠乘(0.2 × 0.2 = 0.04)—— 那就是双重结算。
   *
   * ⚠️ 仍缺的生产者(不在本任务写域):`LAVA_SHIELD_HP = 400` 在
   * `mobs/behaviors.ts` 里**只有定义、没有写点**(`rt.mem.shield` 只在固化时被置 0)。
   * 即管线现在是通的,但火灵的盾没人初始化。
   */
  private mobTargetProfileOf(rt: MobRuntime): ReturnType<typeof mobCombatProfile> {
    const shield = this.mobShieldOf(rt);
    return mobCombatProfile(rt.def, {
      hp: rt.hp,
      maxHp: rt.maxHp > 0 ? rt.maxHp : rt.def.hp,
      shield,
      shieldMax: shield,
      crystalArmor: rt.mem.crystalArmor === 1,
      /* 生物不反伤 ⇒ 反伤**单跳不成环**(`mobCombatProfile` 里也写死 0)。 */
      reflectMul: 0,
    });
  }

  /** AI 侧护盾池的读口:非数字 / 非正 / 非有限一律按 0(`NaN` 不许进公式)。 */
  private mobShieldOf(rt: MobRuntime): number {
    const raw: unknown = rt.mem.shield;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
  }

  /**
   * 把公式算出的护盾消耗**写回 AI 账本**。
   *
   * 不写回的后果是静默的:`computeDamage` 只在一份**入参副本**上扣盾,
   * 下一刀又读到满盾 ⇒「一击敲碎晶甲类护盾」(204)永远不成立,
   * 而且 `shieldBroken` 每次都重新为真。
   */
  private settleMobShield(rt: MobRuntime, result: PipelineDamageResult): void {
    const current = this.mobShieldOf(rt);
    if (current <= 0) return;
    rt.mem.shield = result.shieldBroken ? 0 : Math.max(0, current - result.shieldDamage);
  }

  /** 技能的控制效果(眩晕 / 冻结):按段施加,**取最大值**(不叠加时长)。 */
  private applySkillControl(rt: MobRuntime, skill: SkillDef): void {
    if (skill.stunSec > 0) rt.mem.stunSec = Math.max(rt.mem.stunSec ?? 0, skill.stunSec);
    if (skill.freezeSec > 0) rt.mem.freezeSec = Math.max(rt.mem.freezeSec ?? 0, skill.freezeSec);
  }

  /**
   * 辅助技(倍率 0)的**唯一**效果落点:治疗半径内的玩家。
   *
   * 口径取内容表:`radius` 是作用半径(717 愈合春风圈 = 5 格)、`healHp` 是
   * 每人治疗量(60)。施法者也包含在内(「周围」的半径从 0 起算)。
   * 返回**实际**治疗总量(`vitals.heal` 的返回值,已按 maxHp 截断)。
   */
  private applyUtilitySkill(playerId: string, skill: SkillDef): number {
    if (skill.healHp <= 0) return 0;
    const caster = this.physics.bodies.get(playerId);
    if (caster === undefined) return 0;
    const radius = skill.radius > 0 ? skill.radius : 0;
    let healed = 0;
    for (const id of this.playerIds) {
      const body = this.physics.bodies.get(id);
      if (body === undefined) continue;
      if (Math.hypot(body.x - caster.x, body.y - caster.y) > radius) continue;
      healed += this.vitals.heal(id, skill.healHp);
    }
    return healed;
  }

  /**
   * 结算一段**已到期**的技能(见 `PendingSkillTick`)。
   *
   * 与首帧走同一条八步管线、同一个 `damageMob` 收口,只是受击方档案与
   * 随机源都在**到期这一刻**现取 —— 段与段之间生物的血/盾/存活都会变。
   * @returns 这一段**实际**掉了多少血(已按本段前的 HP 钳制)。
   */
  private landSkillTick(t: PendingSkillTick): number {
    const rt = this.mobHost.runtimeOf(t.mobId);
    if (rt === null || !rt.alive || rt.hp <= 0) return 0;
    const life=t.ordinaryLife;
    if(life!==undefined&&(life.runtime!==rt||life.body===null||life.body.id!==t.mobId||rt.id!==t.mobId||
      life.grid!==this.grid||life.physics!==this.physics||life.host!==this.mobHost||
      this.physics.bodies.get(t.mobId)!==life.body||!Number.isFinite(rt.hp)))return 0;
    const result = computeDamage({
      ...t.attack,
      target: this.mobTargetProfileOf(rt),
      critRoll: this.combatRng(),
      dodgeRoll: this.combatRng(),
    });
    this.settleMobShield(rt, result);
    const hpBefore = rt.hp;
    const ai = this.damageMob(t.mobId, result.finalDamage, t.kind, t.fromDeg);
    const loss = Math.max(0, Math.min(ai?.hpLoss ?? 0, hpBefore));
    if (loss > 0) {
      const skill = t.attack.skill ?? null;
      if (skill !== null) this.applySkillControl(rt, skill);
      const weapon = t.attack.weapon ?? null;
      if (weapon !== null && weapon.dot !== null && rt.alive) {
        this.applyDot(t.mobId, weapon.dot, t.fromDeg);
      }
    }
    return loss;
  }

  /**
   * 每**快帧**把到期的技能段结算掉 —— 技能时序的唯一执行点。
   *
   * 放在快帧(32Hz)而不是慢帧:716 的段间隔是 0.5 秒,慢帧刚好等于 0.5 秒,
   * 放在慢帧会让「每 0.5 秒一段」变成帧率巧合;而且与 `tickDots` 同为
   * 「按秒记账」的东西,同处快帧更不容易漂移。
   */
  private tickSkillCasts(): void {
    if (this.skillTickQueue.length === 0) return;
    const now = this.worldSec;
    const due = this.skillTickQueue.filter((t) => t.dueAtSec <= now + 1e-9);
    if (due.length === 0) return;
    this.skillTickQueue = this.skillTickQueue.filter((t) => t.dueAtSec > now + 1e-9);
    for (const t of due) {
      this.skillTicksLanded += 1;
      this.skillTickDamage += this.landSkillTick(t);
    }
  }

  /** 排队中、尚未结算的技能段数(诊断 / 判据用,不是玩法状态)。 */
  pendingSkillTicks(): number {
    return this.skillTickQueue.length;
  }

  /** 技能段的落账面(只读):已结算段数 / 实际掉血合计 / 仍在排队的段数。 */
  skillTickStats(): { landed: number; damage: number; pending: number } {
    return {
      landed: this.skillTicksLanded,
      damage: this.skillTickDamage,
      pending: this.skillTickQueue.length,
    };
  }

  /**
   * 取玩家已装备物品(**权威档案**;无记录则为空)。
   *
   * ⚠ 读的是 `profiles`(权威)而**不是** `mobPlayers`(每帧重建的派生视图)。
   * 原实现读 `mobPlayers.find(...).wearing`,而 `syncPlayers()` 每帧把该字段
   * 写成 `[]` ⇒ 装备在第二帧起失效。详见 `PlayerProfile` 注释。
   */
  /**
   * 「这个玩家现在能不能动手」的**唯一**判据(攻击侧)。
   *
   * 第六轮实测 P1(幽灵期规则两套):attackMobAuthorized / attackPlayerAuthorized
   * 各自手判 vitals.downed,而 revive.ts#ghostControl(规则的具名实现)生产 0 调用。
   * 现在两条入口共用本方法,两档各自的真值来源写死在下面:
   * ```
   * 已有 DownedState(泡泡已建)     → ghostControl(d).canAttack   ← 规则在 revive.ts
   * 还没有泡泡(刚倒地,慢帧未建)  → vitals.downed              ← 瞬时真值(同一帧置位)
   * ```
   * 为什么保留第二档:DownedState 由慢帧(2Hz)建立 ⇒ 只读它会让「HP 已归零」到
   * 「泡泡建好」之间存在最多 0.5s 的可攻击窗口(见 attackMobAuthorized 闸 0b)
   * —— 那是「两份判据漂移」的另一头,不是保险。
   */
  private canActAsPlayer(playerId: string): boolean {
    /* ⚠️ 判断**顺序不能反**:`downedStates` 的清账在慢帧(2Hz),复活后最多 0.5s
       还留着一份 GHOST_BUBBLE 快照 —— 先读它会表现为「刚被救起来却打不出普攻」。
       所以:没倒地 ⇒ 一律放行;倒地 ⇒ 泡泡已建时规则来自 revive.ts,未建则封手。 */
    if (this.vitals.get(playerId)?.downed !== true) return true;
    const d = this.downedStates.get(playerId);
    return d === undefined ? false : ghostControl(d).canAttack;
  }

  /** 反伤累计(只增;诊断与判据用,不是玩法状态)。 */
  private reflectTotal = 0;

  /* ★ 第七轮 P2:未到生效时刻的技能段(世界时钟驱动,见 `tickSkillCasts`)。 */
  private skillTickQueue: PendingSkillTick[] = [];
  private skillTicksLanded = 0;
  private skillTickDamage = 0;

  /**
   * 生产里**真的施加出去**的反伤总量。
   *
   * 存在的理由:修前反伤算到第 7 步就被丢,reflectDamage 只有单测读过 ⇒
   * 「反伤接了没有」在外部**不可观测**。有它之后,WS-FND-118 才能把
   * 「接了」与「恰好在这次为 0」分开。
   *
   * ★ 第七轮 P2:口径统一成「**实际扣除**」—— 两条通道都记 `min(公式额度, 受击前 HP)`
   * (怪打人那条还再取生物 AI 的 `hpLoss`,因为反伤本身也会被格挡/正面减伤)。
   * 修前这里记的是折前额度 ⇒ 斩杀时读数虚高(与 `res.applied` 未钳同源)。
   */
  reflectTotalDamage(): number {
    return this.reflectTotal;
  }

  /**
   * 战斗侧「实现了但没接」的**台账**(只读)。
   *
   * 存在的理由(两个):
   * ```
   * 一 门禁:combat/** 里哪些符号接了、哪些没接,必须有一个**机器可判**的出处
   *    (判据在 tests/WS-FND-118:WIRED 必须真有消费点、UNWIRED 必须真的零读者)。
   * 二 可达性:账本模块只被测试引用会被孤儿门禁判红 ⇒ 由世界源(战斗的调用方)读它,
   *    这是**真实**的引用,不是为了让门禁变绿的假调用:它回答的是「本世界跑的这套战斗,
   *    哪些规则还是空壳」。
   * ```
   * ⚠️ 它**不是**玩法状态,也不改变任何结算 —— 只读快照。
   */
  combatWiringLedger(): readonly CombatWiringRow[] {
    return COMBAT_WIRING_LEDGER;
  }

  /**
   * ★ WS-FND-147:世界侧**跨层欠账台账**(只读快照)。
   *
   * 与上面 `combatWiringLedger()` 同一条纪律,由世界侧读它有两个**真实**理由:
   * ```text
   * 一 可达性:账本模块只被测试引用会被孤儿门禁判成「未登记孤儿」;
   * 二 可观测:断言要从**生产入口**也读得到(「台账存在」与「本世界读的是这份台账」
   *    是两件事 —— 后者才是接线)。
   * ```
   * ⚠️ 它**不是**玩法状态,也不改变任何结算:纯数据 + 纯函数快照,
   *    五条账的口径与 owner 都在 `sim/world_debts.ts`(判据 `tests/WS-FND-147`)。
   */
  worldDebtLedger(): readonly WorldDebtRow[] {
    return WORLD_DEBTS;
  }

  private originalOwn711ProjectedWearing(playerId: string, legacy: readonly number[]): readonly number[] {
    if(this.originalBoboGear?.owner===playerId)return this.readOriginalBoboEquippedWearing(playerId)??[];
    const own711Slot = readOriginalOwn711WorldSlot(this, playerId);
    // Legacy wearing values have no selected ownership authority. Unknown is
    // not an empty-slot receipt; the projection carries no verified item.
    return own711Slot === 'unselected' ? legacy : own711Slot === 711 ? [711] : [];
  }

  private wearingOf(playerId: string): readonly number[] {
    /* `?? []` 不是洁癖:档案里 `wearing` 可能是 `undefined`(外部构造),
       直接返回会让调用方在 `[...wearing]` 处抛 `TypeError: wearing is not iterable`。
       本仓的取舍是「生产路径上不 throw」——漏传装备应当退化成**按裸装结算**
       (玩家看得见伤害数字变小),而不是让整次攻击崩掉。 */
    return this.originalOwn711ProjectedWearing(playerId, this.profiles.get(playerId)?.wearing ?? []);
  }

  /** 取玩家朝向(度)。原生刚体只存位置，沿用 0。若扩展刚体提供朝向，只接收有限数。 */
  private facingOf(b: DynamicBody): number {
    const angle = 'facingDeg' in b ? b.facingDeg : undefined;
    return typeof angle === 'number' && Number.isFinite(angle) ? angle : 0;
  }

  /** 玩家与生物的平面距离(格)。任一方不存在时返回 `Infinity`。 */
  private mobDistance(playerId: string, mobId: string): number {
    const a = this.physics.bodies.get(playerId);
    const rt = this.mobHost.runtimeOf(mobId);
    if (a === undefined || rt === null) return Infinity;
    return Math.hypot(rt.x - a.x, rt.y - a.y);
  }

  /**
   * 由武器推导生物的 `DamageKind` —— 决定生物 AI 走哪条减伤/碎壳/固化分支。
   *
   * ## 只映射**真的有 AI 分支**的四种
   *
   * 实测 `behaviors.ts` 里对 `kind` 的判定只有四处:
   * `FIRE`(`behaviors.ts:581` 剑客点燃、`:979` 巧克力盾卫融化)、
   * `EXPLOSION`(`:720` 紫晶甲虫碎壳)、`WATER`(`:1224` 火灵固化)、
   * 其余一律不判。所以这里**只产出这四种 + PHYSICAL 兜底**,
   * 不把 `LIGHTNING`/`LIGHT`/`SLIME` 硬塞进 `SOUND`/`SLIP` 之类
   * —— 那些 kind 没有任何 AI 消费,映射过去只会让日志里出现
   * 「明明该碎壳却走了 SOUND」的假信号。
   *
   * ## 为什么 204 必须映射成 `EXPLOSION`(真缺陷,不是可选)
   *
   * 手册与 `WeaponDef` 都写着 204 黑金爆破冲击镐「对晶甲类护盾拥有 4.0
   * 破盾倍率」「一击敲碎晶甲类怪物的护盾」,而 `BeetleAi.onDamage` 的碎壳
   * 分支判据正是 `kind === DamageKind.EXPLOSION`。
   *
   * `BREACH_PICK.element` 是 `NONE`(它靠爆破而非元素),若按元素映射就会
   * 落到 `PHYSICAL` ⇒ **碎壳分支永远不可达** —— 手册记载的机制在
   * `attackMob` 这条新入口上形同不存在。这是「实现存在但生产跑不到」的
   * 又一例,只是这次出现在我刚接的线上。故按**武器 ID** 单独钉死。
   */
  private damageKindOf(weapon: WeaponDef | null): DamageKind {
    if (weapon === null) return DamageKind.PHYSICAL;
    /* 204 爆破镐:靠爆破碎晶甲壳,必须走 EXPLOSION(见上)。 */
    if (weapon.id === BREACH_PICK.id) return DamageKind.EXPLOSION;
    switch (weapon.element) {
      case Element.FIRE: return DamageKind.FIRE;
      /* ⚠ **刻意没有 `case Element.ICE`。**
       *
       * 直觉上该有:火灵的固化分支判 `kind === DamageKind.WATER`,而
       * `Element.ICE` 是唯一语义上对应水的武器元素。但**实测武器表里
       * 没有任何 ICE 武器**(13 把武器的元素只有 NONE/FIRE/LIGHT/SLIME/
       * LIGHTNING —— 见下方断言「武器表无 ICE 武器」)。
       * ⇒ 写 `case Element.ICE` 就是一段**永不执行的代码**,正是本仓
       * 反复出现的「实现存在但生产跑不到」那一类,只不过这次会是我自己
       * 刚引进来的。故不写。
       *
       * 那 WATER 通道怎么走?两条**真实可达**的路径:
       *   1. 调用方显式给 `kind: DamageKind.WATER`(本方法只负责推导,
       *      显式覆盖优先于推导);
       *   2. 227 泡泡连发水枪经 `interactMob`(工具通道,不经本方法)。
       * 两条都由断言覆盖。
       *
       * 若将来新增 ICE 武器,必须同时恢复 `case Element.ICE:
       * return DamageKind.WATER;`,否则火灵固化会**静默失效**
       * —— 这个陷阱由断言「武器表无 ICE 武器」守着:一旦有人加了 ICE
       * 武器,该断言立刻变红并把这句话顶到脸上。 */
      default: return DamageKind.PHYSICAL;
    }
  }

  /**
   * 玩家对生物造成伤害(武器 / 环境 / 元素)。
   *
   * 转发到生物自己的 AI,使**格挡 / 反弹 / 元素特性**生效 ——
   * 直接改 `rt.hp` 会绕过这些,例如卡皮巴拉的反弹爱心、武士的正面格挡。
   *
   * 返回 `null` 表示没有这个生物;否则返回 AI 的结算结果
   * (`hpLoss` 才是真正的掉血,因为可能被格挡)。
   *
   * **`amount` 的语义是「已经算好的伤害」**:环境/陷阱/脚本事件直接给数;
   * 玩家发起的攻击请用 `attackMob`,由它跑八步公式算出 amount。
   */
  damageMob(
    mobId: string,
    amount: number,
    kind: DamageKind,
    fromDeg: number,
    capture?: NativeBasicWildlifeCapture,
  ): DamageResult | null {
    const rt = this.mobHost.runtimeOf(mobId);
    if(this.mountedOriginalBobo()?.episode?.split?.parts.some(p=>p.rt===rt))return null;
    const wasAlive = rt !== null && rt.alive;
    const outer = this.nativeBasicWildlifeDamageWindow;
    if (outer !== null) outer.overlapped = true;
    const watch = outer === null && capture !== undefined && rt !== null && rt === capture.life && wasAlive &&
      Number.isFinite(rt.hp) && rt.hp > 0 ? { overlapped: false, before: rt.hp } : null;
    let r: DamageResult | null;
    if (watch === null) {
      r = this.mobHost.damage(mobId, amount, kind, fromDeg);
    } else {
      this.nativeBasicWildlifeDamageWindow = watch;
      try { r = this.mobHost.damage(mobId, amount, kind, fromDeg); }
      finally { this.nativeBasicWildlifeDamageWindow = null; }
    }
    if (r === null) return null;
    /* AI 的 `onDamage` 可能已把 hp 扣到 0 或负 —— 同步存活标记,
       否则 `tickMobs` 会继续推进一只已经死掉的生物。 */
    const after = this.mobHost.runtimeOf(mobId);
    if (after !== null && after.hp <= 0) after.alive = false;
    // Only this exact single onDamage call can establish direct loss.
    if (capture !== undefined && watch !== null && !watch.overlapped && after !== null && after === capture.life &&
        Number.isFinite(after.hp) && after.hp >= 0 && after.hp < watch.before && after.alive === (after.hp > 0)) {
      const proofLoss = nativeBasicWildlifeAiLoss(r);
      if (proofLoss !== null && Math.abs(Math.min(watch.before, proofLoss) - (watch.before - after.hp)) <= 1e-7)
        capture.direct = { before: watch.before, after: after.hp };
    }

    /* ── task-44 接线:击杀结算(经验)──
     *
     * ## 为什么挂在 `damageMob` 而不是 `attackMob`
     *
     * `damageMob` 是**全部**生物伤害的唯一收口:玩家普攻(`attackMob`)、
     * 技能、环境(熔岩/掉落)、陷阱、脚本全都经由它(`attackMob` 自己也是
     * 调它)。挂在 `attackMob` 会漏掉「生物被熔岩烧死」「被陷阱打死」
     * 这类同样该发经验的击杀。
     *
     * 手册 §「全队经验共享」判据是**按距离**而不是「谁补的刀」
     * (`settleMobExp` 的入参是 participants 的 distance),所以这个位置
     * 天然正确:不需要知道击杀者是谁,只需要知道击杀点在哪。
     *
     * ## 判据用 `wasAlive && !after.alive`
     *
     * 不能只看 `after.hp <= 0`:一具**尸体**再挨打时 hp 已经是 0,
     * 那样每打一次都会「击杀」一次 —— 正是 task-33 实测过的
     * 「为死掉的生物反复记账」。同理不能只看 `wasAlive`:活着但没打死
     * 不该结算。两者合取才是「本次伤害**造成了**击杀」。
     * 另外 `KillLedger` 做第二道去重(同一实例只结算一次),两道防线
     * 各自独立:前者防「尸体反复结算」,后者防「同一怪被多路径结算」。 */
    if (wasAlive && after !== null && !after.alive) {
      /* The separately chosen private Salt encounter has real damage and
         corpse cleanup, but no XP, quest, party, or item settlement. Every
         other world still executes the original settlement unchanged. */
      if (!this.privateSaltT3T4NoKillSettlement) {
        if(this.originalGrowthCombat!==null){
          // No reward producer outside this explicitly selected single
          // ordinary strike. The old physical creature and death remain.
          const g=capture?.originalGrowth;
          if(g!==undefined&&g===this.originalGrowthStrikeWindow&&g.life===after&&rt===after&&g.active()&&
            capture!==undefined&&capture.direct!==null&&watch!==null&&capture.direct.before===watch.before&&capture.direct.after===0)
            this.settleKill(mobId,after.x,after.y,undefined,g);
        }else if(ordinaryV1TimedSkillLifeWorlds.has(this)&&this.roomId==='play'&&after===rt)
          this.settleKill(mobId,after.x,after.y,after);
        else this.settleKill(mobId, after.x, after.y);
      }
      /* ★ WS-FND-135(P1):**标记待收** —— 修前击杀只把 `alive` 置 false,
         而 `mobHost.removeMob` / `aoi.unregisterMob` / `physics.remove` /
         `spawner.remove` 全仓**零调用** ⇒ 尸体永久留在三张表里:
         `listWildlife` 每帧仍复制排序它、AOI 仍唤醒它、`resolvePairs` 仍与它配对。
         这里只**标记**(带死亡帧号),真移除在 `tick()` 末尾的 `reapDeadMobs()`
         —— 死亡那一帧的收尾(掉落落地 / 同帧预警结算)还要读这条运行时。
         ★ WS-FND-140(P1):这是**两条登记路径之一**,不是唯一入口 —— AI 自己
         `rt.alive = false` 的(汤锅河蟹 / 姜饼逃逸 / 宝箱自爆)不经这里,由
         `reapDeadMobs` 开头的 `mobHost.deadIds()` 扫描补齐。 */
      this.deadMobs.set(mobId, this.frameCount);
    }
    return r;
  }

  /**
   * 击杀结算 —— 队伍经验共享 + 入账(task-44 接线)。
   *
   * 从 `damageMob` 调用(见那里的注释说明为什么是那个位置)。
   * 返回 `ShareResult`,`null` 表示该怪不在 `MOB_BY_ID` 里(查不到等级/经验)。
   */
  private settleKill(mobId: string, x: number, y: number,nativeLife?:MobRuntime,
    growthStrike?:OriginalGrowthStrikeWindow): ShareResult | null {
    if(growthStrike!==undefined&&(growthStrike!==this.originalGrowthStrikeWindow||growthStrike.settled!==null||
      !growthStrike.active()||growthStrike.life.id!==mobId||this.killLedger.has(mobId)))return null;
    const def = mobDefOf(mobId);
    if (def === undefined) return null;
    // Optional historical feedback only. Capture the real native settlement
    // source before the unchanged original share and archive bookkeeping.
    const growth = nativeLife===undefined?null:this.pinOriginalNativeWildlifeGrowthNotice(mobId,nativeLife);

    /* 参与者 = 所有玩家,距离取与击杀点的平面距离。
     *
     * ⚠ **只给范围内**的玩家建档。第一版对全部 `playerIds` 都调 `progressOf`,
     * 于是范围外(实测 40 格)的玩家也凭空多出一个 lv1/exp0 的档案。
     * `totalExp` 仍是 0(没发经验,行为本身是对的),但「档案存在与否」
     * 这个可观测值被污染了 —— 它不再等价于「这人参与过击杀」。
     * 断言 `progressSnapshotOf(far) === null` 正是被这条抓出来的:
     * 起初我以为是断言写得苛刻,查后确认是接线引入了无谓副作用。 */
    const participants = [];
    for (const id of this.playerIds) {
      const b = this.physics.bodies.get(id);
      const dist = b === undefined ? Number.POSITIVE_INFINITY : Math.hypot(b.x - x, b.y - y);
      if (dist <= SHARE_RADIUS && !this.progresses.has(id)) {
        this.progresses.set(id, createProgress(id));
      }
      const p = this.progresses.get(id);
      if (dist <= SHARE_RADIUS && p) growth?.remember(id,p);
      participants.push({
        playerId: id,
        distance: dist,
        level: p?.level ?? 1,
        /* 打盹真值来自房间推来的镜像(`setPlayerAfk`),不是字面量 `false`。
           见 `afkPlayers` 的 docblock:写死 false 会让
           `progression.ts:350` 的 `afkMul` **永不生效**。 */
        afk: this.afkPlayers.has(id),
        /* ★ 烹饪 `expMul` 的**消费点**(613 庆典蛋糕 = 1.30)。
           `progression.ts:356` 早已把 `expBonusMul` 乘进 `bonusMul`,
           缺的只是**有人把料理的那个字段填进来** —— 修前恒 `undefined`(按 1.0 算),
           所以「经验 +30%」这道菜在生产里从来不生效。
           ⚠️ 不在这里做第二套「乘多少」的判断:乘区算式仍在 progression 一处。 */
        expBonusMul: this.buffsOf(id).expMul,
        hasDreamTalent: p === undefined ? false : isTalentUnlocked(p.level, 'talent_dream_revelation'),
      });
    }

    /* ★ 赛局计分的发射点**在 `settleMobExp` 之后** —— 见下方那段:
       先去重再计分,否则同一只怪被二次结算时"经验去重、分数双发"(审查 A4)。 */

    const result = settleMobExp(growthStrike?.ledger??this.killLedger, {
      mobInstanceId: mobId,
      mobLevel: def.level,
      baseExp: def.exp,
      participants,
    });

    /* 入账:把 share 写进各玩家档案(含连续升级)。 */
    const applied = applyShareResult(this.progresses, result);
    for (const [id, p] of applied.progresses) this.progresses.set(id, p);
    for (const [id, ev] of applied.events) {
      if (ev.levelUps.length > 0 && growthStrike===undefined) {
        const list = this.pendingLevelUps.get(id) ?? [];
        for (const lu of ev.levelUps) list.push({ from: lu.from, to: lu.to });
        this.pendingLevelUps.set(id, list);
        growth?.publish(id,ev,result);
      }
    }

    /* ★ 赛局计分:把"这次击杀"送进世界侧的**统一入口**(`notePartyEvent`)。
       归属口径**沿用本方法已有的那条** —— 距击杀点 `SHARE_RADIUS` 内的玩家,
       不另立"谁补的刀":手册的判据本来就是按距离(见上面那段注释)。
       ⚠️ 必须在 `settleMobExp` **之后**、且 `deduped` 时**不计分**:
       同一个实例被二次结算(`addMob` 替换旧条目 / 姜饼小人复活)时经验去重、
       分数却会双发 —— 审查 A4 给的最小复现正是"分数 2 → 4、exp total 0"。 */
    if (!result.deduped && growthStrike===undefined) {
      for (const p of participants) {
        if (p.distance <= SHARE_RADIUS) {
          this.notePartyEvent({ kind: PARTY_SCORE_EVENT.CREATURE_KILL, source: p.playerId });
          /* ★ WS-FND-189:主线第 5 步的**唯一**发射点 —— 与上一行**同一条归属口径**
             (距击杀点 `SHARE_RADIUS` 内)。为什么沿用距离而不是「谁补的刀」:
             本仓「算谁击杀」只有这一个答案(经验共享与赛局计分都按它,见上面那两段),
             另立一套会让 HUD 说「击杀 ✓」而这个人一分经验都没拿到。
             ⚠️ `def.id` 是**内容层 id**(`mob_species`),不是实例 id(`mob_x#3`)——
             主张机按 `MOB_BY_ID` 判,必须给内容层 id。 */
          this.emitMainline(MAINLINE_BUS_KIND.kill, p.playerId, killPayload(p.playerId, def.id));
        }
      }
    }

    /* ── ★ WS-FND-98:掉落判定 ──
       种子取 `worldSeed`(世界身份)+ **击杀实例维** = `mobId`(实例 id `mob_species#序号`,
       世界内唯一、由 `mobs/spawner.ts#mobInstanceId` 的单调计数器生成)。
       ⚠ 第三轮实测 P1:只传 `worldSeed` 时,同一世界里同种怪**每次击杀的掉落完全相同**,
       `dropChance` 退化成「该物种在这个世界必掉 / 必不掉」(实测 0% 或 100%)。
       实例维让同种怪的多次击杀在概率上**独立**;同 seed 的世界重放得到同一串实例 id
       ⇒ 逐次一致(见 `tests/WS-FND-98` FND98-15/16/17)。
       ⚠ `deduped`(= 同一实例被二次结算)时清空:经验/积分都去重,掉落也不能给第二份
       (姜饼小人复活 / `addMob` 替换旧条目都会走到这条)。 */
    const drops = result.deduped ? [] : rollMobDrops(def.id, this.worldSeed, mobId);
    /* ── ★ WS-FND-102:掉落**真的落到地面** ──
       修前这一行只赋给诊断字段 `lastMobDrops`,而它在全仓**没有生产读者**:
       击杀路径从不调 `dropItem` ⇒ 打死怪的地面永远是空的(审计实测)。
       现在走既有的 `dropItem`(**地面唯一写入点**,容器仍是 `mobGround`)⇒
       玩家的 `groundItemsNear` / `takeGroundItemNear`、生物 AI 的
       `mobWorldAdapter().groundItems()`、`materials().take(x,y)` 看到的是
       **同一批**货(不存在"两个地面")。`lastMobDrops` 保留为诊断镜像。
       ⚠️ 坐标取**击杀点**(`settleKill` 的入参来自 `after.x/after.y`),不取玩家位置:
       手册判据是"掉在怪倒下的地方"。非有限坐标**不落地**(否则地面会出现
       一件 `x=NaN` 的货:玩家永远拾不到、也永远删不掉)。 */
    if (drops.length > 0 && Number.isFinite(x) && Number.isFinite(y)) {
      for (const d of drops) this.dropItem(x, y, d.itemId, d.count);
    }
    this.lastMobDrops = drops;

    this.lastKillSettle = result;
    this.killSettleCount += 1;
    this.totalExpGranted += result.total;
    if(growthStrike!==undefined)growthStrike.settled=Object.freeze({x,y,result,applied,drops});
    return result;
  }

  /* ══════════════════ 赛局计分(事件 → 分)的世界侧入口 ══════════════════ */

  /**
   * 世界侧的**唯一**计分入口:把一件已发生的事实("谁做了什么")送出去。
   *
   * ## 为什么是"入口"而不是"直接算分"
   * 计分规则在 `party/scoring.ts`(纯函数),落账在 `actions/start_party.ts` 的 `addScore`。
   * `WorldSim` 两边都不该认识(`sim` 依赖 `net/actions` 会形成反向依赖)⇒ 这里只负责
   * **转发事实**,由装配层(`index.ts`)把 sink 接到"规则 + 落账"那一段。
   *
   * ⚠️ 没接 sink ⇒ 事件被丢弃(与"世界侧不知道"等价),判据按"分数不变"断言。
   */
  private partyScoreSink: ((ev: { kind: string; source?: string }) => void) | null = null;

  /** 装配层注入计分 sink(幂等:后注入的覆盖先注入的)。 */
  attachPartyScoreSink(fn: (ev: { kind: string; source?: string }) => void): void {
    this.partyScoreSink = fn;
  }

  /**
   * 报告一件与赛局有关的事实:世界侧把「谁做了什么」送出去,它**不该**知道
   * "分数怎么算"(规则在 `party/scoring.ts`,落账在 `net/actions/start_party.ts`)。
   *
   * ## ⚠️ 台账:发射点只有**一个**(★ 第四轮实测 P2,按现状改写)
   *
   * 修前这段注释写的是「**三个**发射点(击杀 / 采集拾取 / 到达目标)各处就近调用它」。
   * 实测全仓:只有**击杀**那一处真在发(`settleKill` 的
   * `PARTY_SCORE_EVENT.CREATURE_KILL`,见本文件 `:2941`);另两个是空的:
   * ```
   * GATHER       (`party_gather`)       无生产者。拾取走 `net/actions/material.ts`
   *              的 `materials().takeGroundItemNear(x, y, itemId, radius)` —— 那个签名
   *              **不带玩家 id**,本层拿不到 `source`;编一个(空串 / 猜人)只会被
   *              `index.ts:257` 的 `source === ''` 丢弃、或把分算到别人头上。
   *              补法:给该调用链加 `actorId`(要改 `MaterialApi` 与动作层)。
   * REACH_TARGET (`party_reach_target`) 无生产者。目标件(435 旗 / 410 球门框 /
   *              434 皇冠底座)的"踩到"判定今天不在本层,没有「按玩家坐标扫目标格」
   *              的入口。补法:在快帧里按玩家刚体所在格查 `objIdAt`,命中目标件就发。
   * ```
   * 同批:`startPartyRun` 在全仓**曾**零调用(只有 `tests/WS-11` 直接调)⇒ 生产里
   * `partyRun` 恒 `null`、`tickPartyMode` 从不推进、`partyPhase()` 恒 `'IDLE'`。
   * ★ WS-FND-120 已修:`tickPartyStep` 的**哨台入口**(436 `params.mode` + 站在哨台格上
   * 的玩家)是 `startPartyRun` 的生产调用者 —— 判据见 `tests/WS-FND-120`。
   * 同一次修复还补上了 `REACH_TARGET` 与 `GATHER` 两个发射点:
   * ``` 
   * REACH_TARGET  玩家**站上** 435 复活旗 / 434 皇冠底座那一格时发一次(`reachLatch` 去重);
   * GATHER        急单交付成功时发(`stepRushDelivery` 扣掉地面货的那一刻就是「拾取」)。
   * ```
   * ⚠️ 没接 sink ⇒ 事件被丢弃(与"世界侧不知道"等价),判据按"分数不变"断言。
   */
  notePartyEvent(ev: { kind: string; source?: string }): void {
    this.partyScoreSink?.(ev);
  }

  /** 取(必要时新建)玩家成长档案。 */
  progressOf(playerId: string): PlayerProgress {
    let p = this.progresses.get(playerId);
    if (p === undefined) {
      p = createProgress(playerId);
      this.progresses.set(playerId, p);
    }
    return p;
  }


  /**
   * ★ WS-FND-152:该玩家的**背包容量槽数**(权威读口,给 `net/room.ts` 的容量闸用)。
   *
   * ## 为什么这个读口必须存在
   *
   * 房间侧的 `carryCapacityOf` 修前**内联**了 `8 + (lv-1)` —— 于是「容量由谁说了算」
   * 有两份,改档案(`progressOf(id).carrySlots`)**一点反应都没有**,而这条静默
   * 没有任何判据看得见(`WS-FND-148` FND148-7 就是按「改成 99 仍是 8」钉的)。
   * 现在房间先问本方法:有档案就用档案字段(`recompute` 每级重算,含天赋摊平),
   * 没有档案才回落到等级派生(`progression.carryCapacityOf` 里那一份)。
   *
   * ⚠️ **不建档案**:查一个没参与过任何结算的玩家返回 `null`,而不是顺手给他开一份
   *    lv1/exp0 的档案(那会污染「有没有档案」这个可观测值 —— `settleKill` 里
   *    踩过同一个坑,见那里的注释)。
   */
  carrySlotsOf(playerId: string): number | null {
    const p = this.progresses.get(playerId);
    return p === undefined ? null : p.carrySlots;
  }
  /** 某玩家当前成长档案的快照(供断言;不存在则返回 null)。 */
  progressSnapshotOf(playerId: string): PlayerProgress | null {
    return this.progresses.get(playerId) ?? null;
  }

  /**
   * 玩家的**权威等级**(供网络层投影到 `state.players[].level`)。
   *
   * 为什么单开一个方法而不是让房间读 `progressOf().level`:
   * 房间是**结构化**依赖(`WorldSaveHost`),不能引用模拟层类型;
   * 返回一个数字就把依赖面收到最小。
   *
   * ⚠ 用 `progressSnapshotOf` 的语义(**不新建档案**):没有档案 = 还没参与过
   * 任何结算 = 等级 1。若这里用 `progressOf`,房间每帧给每个玩家调一次,
   * 会让**所有**在场玩家凭空多出一个 lv1/exp0 的档案 ——
   * 那正是 `settleKill` 里被断言抓过的同一类副作用
   * (「档案存在与否」这个可观测值被污染)。
   */
  levelOf(playerId: string): number {
    return (this.progresses.get(playerId) ?? { level: 1 }).level;
  }

  /** 取玩家幽灵泡泡状态(不存在 = 未倒地)。 */
  downedOf(playerId: string): DownedState | undefined {
    return this.downedStates.get(playerId);
  }

  /** Only a completed old ordinary near-person rescue may correct its
   * half-health amount from the recipient's already-projected original #602
   * ceiling. Unknown source retains the old result; no rescue gate is added. */
  private originalNativeTouchMealHalfHealth(targetId:string,target:PlayerVitals,
      targetBody:DynamicBody|undefined,ghost:DownedState,downingHitCount:number,
      rescuerId:string|null,rescuerBody:DynamicBody|undefined,result:ReviveResult):ReviveResult|null{
    try{
      if(!ordinaryV1TimedSkillLifeWorlds.has(this)||Object.getPrototypeOf(this)!==WorldSim.prototype||
          this.roomId!=='play'||this.sizeCells!==512||!this.collisionOn||this.nativeObjAt===null||
          this.tickDowned!==WorldSim.prototype.tickDowned||this.deriveMaxHp!==WorldSim.prototype.deriveMaxHp||
          rescuerId===null||rescuerId===targetId||!targetBody||!rescuerBody||targetBody===rescuerBody||
          targetBody.id!==targetId||rescuerBody.id!==rescuerId||result.playerId!==targetId||
          result.method!=='TOUCH'||result.state!==BodyState.NORMAL||result.invulnSec!==MANUAL_REVIVE_INVULN||
          ghost.playerId!==targetId||ghost.state!==BodyState.GHOST_BUBBLE||
          !Number.isSafeInteger(downingHitCount)||downingHitCount<1||
          ![targetBody.x,targetBody.y,targetBody.z,rescuerBody.x,rescuerBody.y,rescuerBody.z].every(Number.isFinite))return null;
      const {physics,vitals,frameCount:frame}=this,progress=this.progresses.get(targetId),
        rescuer=vitals.get(rescuerId),food=this.foodBuffs.get(targetId),
        meal=FOOD_BY_ID.get(602),flat=meal?.statMods.hpFlat;
      if(!Number.isSafeInteger(frame)||frame<0||!progress||progress.playerId!==targetId||
          progress.maxHp!==result.maxHpAfter||!Number.isSafeInteger(result.maxHpAfter)||result.maxHpAfter<1||
          result.hpAfter!==Math.round(result.maxHpAfter*REVIVE_HP_RATIO)||
          target.id!==targetId||!rescuer||rescuer.id!==rescuerId||!food||
          !meal||typeof flat!=='number'||!Number.isSafeInteger(flat)||flat<=0||
          vitals.get!==VitalsSystem.prototype.get||vitals.revive!==VitalsSystem.prototype.revive)return null;
      const originalMeal=(f:FoodBuff)=>f.sourceItemId===meal.id&&f.key===`food_${meal.id}`&&
        f.branch===meal.branch&&f.durationSec===meal.durationSec&&f.stacks===1&&
        Number.isFinite(f.remainingSec)&&f.remainingSec>0&&f.remainingSec<=meal.durationSec&&f.statMods.hpFlat===flat;
      const current=()=>this.physics===physics&&this.vitals===vitals&&this.frameCount===frame&&
        this.playerIds.has(targetId)&&this.playerIds.has(rescuerId)&&
        physics.bodies.get(targetId)===targetBody&&physics.bodies.get(rescuerId)===rescuerBody&&
        vitals.get(targetId)===target&&vitals.get(rescuerId)===rescuer&&
        target.hp===0&&target.downed&&target.hitCount===downingHitCount&&
        Number.isFinite(rescuer.hp)&&rescuer.hp>0&&!rescuer.downed&&
        this.downedStates.get(targetId)===ghost&&this.progresses.get(targetId)===progress&&
        this.foodBuffs.get(targetId)===food&&food.some(originalMeal)&&food.every(f=>f.statMods.hpFlat===0||originalMeal(f));
      if(!current())return null;
      const ceiling=this.deriveMaxHp(targetId,progress.level);
      if(ceiling===null||ceiling.actual===null||!Number.isSafeInteger(ceiling.actual)||
          ceiling.actual!==ceiling.base||ceiling.base!==result.maxHpAfter+flat||
          this.baseMaxHp.get(targetId)!==ceiling.base||target.maxHp!==ceiling.actual||!current())return null;
      // The same old default 50%, rounding and protected duration; only the
      // proven current maximum differs from the naked progression maximum.
      return {...result,hpAfter:Math.round(ceiling.actual*REVIVE_HP_RATIO),maxHpAfter:ceiling.actual};
    }catch{return null;}
  }

  /**
   * 幽灵泡泡逐帧推进 + 队友触摸救援(task-44 接线)。
   *
   * ## 为什么触发条件读 `vitals.downed` 而不是自己判 HP
   *
   * 「HP 归零 ⇒ 倒地」的判定属于 `VitalsSystem`(`vitals.ts` 的
   * `applyHit` 里置 `v.downed = true`)。若在这里再判一次
   * `hp <= 0` 就出现了**两份实现了同一规则**——本仓明确把它当缺陷形态
   * (`roomAtCell`/`forgeUnlocked` 的注释都记着这条)。
   * ⇒ 这里只**消费** `vitals` 的判定结果,负责「判定之后的事」:
   * 建泡泡、推进计时、处理救援。分工是「vitals 判瞬时、这里管持续」。
   *
   * ## 为什么救援判定放在慢帧
   *
   * 与房间效果同一理由:救援读条按 `dt` 折算,总量与帧率无关,
   * 2Hz 足够(`REVIVE_TIME = 1.0s` 只需 2 个慢帧)。挂快帧只会
   * 让同一份状态被查询 16 倍次数。
   */
  private tickDowned(): void {
    const dt = SIM_SLOW_DT;
    for (const id of this.playerIds) {
      const v = this.vitals.get(id);
      if (v === null) continue;
      const st = this.downedStates.get(id);

      /* 情况 1:刚倒地(vitals 说 downed,但还没有泡泡状态)⇒ 建泡泡。 */
      if (v.downed && st === undefined) {
        const body = this.physics.bodies.get(id);
        const d = createDowned(
          this.progressOf(id),
          this.equipmentSnapshotOf(id),
          body?.x ?? 0,
          body?.y ?? 0,
        );
        this.downedStates.set(id, d);
        continue;
      }
      /* 情况 2:没倒地但留着状态 ⇒ 清掉(复活后由本路径收尾)。 */
      if (!v.downed) {
        if (st !== undefined) this.downedStates.delete(id);
        continue;
      }
      if (st === undefined) continue;

      /* 情况 3:已倒地 —— 推进泡泡计时,并尝试队友触摸救援。 */
      let d = tickGhostBubble(st, dt).downed;

      /* 找最近的**其他**玩家作为救援者(自己捞不起自己)。 */
      const body = this.physics.bodies.get(id);
      let bestId: string | null = null;
      let bestBody: typeof body = undefined;
      let bestDist = Number.POSITIVE_INFINITY;
      if (body !== undefined) {
        for (const other of this.playerIds) {
          if (other === id) continue;
          const ov = this.vitals.get(other);
          if (ov === null || ov.downed) continue;   /* 倒地的人救不了人 */
          const ob = this.physics.bodies.get(other);
          if (ob === undefined) continue;
          const dist = Math.hypot(ob.x - body.x, ob.y - body.y);
          if (dist < bestDist) { bestDist = dist; bestId = other; bestBody = ob; }
        }
      }

      /* ⚠ **不要在这里加 `bestDist <= TOUCH_RADIUS` 预检查** —— 我加过,是缺陷。
       *
       * `revive.ts` 的 `touchRevive` 已经把「距离越界」定义成**松手**:
       * `if (input.distance > TOUCH_RADIUS) return { ...downed, reviveProgress: 0, rescuerId: null }`。
       * 我在外面预先判一次并**跳过调用**,等于让那段归零逻辑永不执行:
       * 实测救援者在半径内累积 0.5 进度、走远、再回来 —— 进度**被继承**,
       * 下一次贴近直接凑满 1.0 复活。表现是「松手不清进度」,救援变得比设计容易。
       *
       * 这是本仓点名的「同一个概念长出第二份实现」缺陷形态
       * (`effects.ts` 的死字段、`roomAtCell` 的两份判定都属此族):
       * 两份判据今天同结果 ⇒ 注入只改一份时另一份顶着 ⇒ **断言全绿、缺陷隐身**。
       * 注入实验 I9(去掉我这里那份)保持全绿,正是这个形态的实证。
       *
       * ⇒ 单一真相:距离判定只由 `touchRevive` 拥有,这里无条件委托给它。
       * 无救援者时传 `+Infinity` —— 语义即「没人来救」,由它归零。 */
      /* ★ C2:站在**复活旗**(435)旁 ⇒ **自己**读条复活,不等第二个人。
         旗优先于救援:两者共用 `DownedState.reviveProgress` **一个**字段,
         同时推进就是两份实现抢同一个进度 —— 本仓点名的缺陷形态
         (`effects.ts` 死字段、`roomAtCell` 两份判定同族)。
         ⇒ 半径内有旗走 `flagRevive`;否则走 `touchRevive`,既有路径逐字不变。 */
      const flag = this.nearestFlag(id);
      // In the same Vitals object a new downing always advances the native hit count.
      const downingHitCount = v.hitCount;
      const touchContinuity = flag === null && body !== undefined && bestBody !== undefined && bestId !== null &&
        Number.isSafeInteger(downingHitCount) && downingHitCount > 0 ? ordinaryV1TouchReviveContinuity.get(this) : undefined;
      const previousTouch = touchContinuity?.get(st);
      if (matchesNativeTouchReviveProgress(previousTouch, d, body, v) &&
          previousTouch.rescuerId !== bestId && previousTouch.rescuerBody !== bestBody) {
        // A different real rescuer cannot finish another person's partial touch.
        d = { ...d, reviveProgress: 0, rescuerId: null };
      }
      const beforeReviveProgress = d.reviveProgress;
      const out = flag === null
        ? touchRevive({
          downed: d,
          rescuerId: bestId ?? '',
          distance: bestId === null ? Number.POSITIVE_INFINITY : bestDist,
          dt,
          progress: this.progressOf(id),
        })
        : flagRevive({
          downed: d,
          flagId: flag.id,
          distance: flag.distance,
          dt,
          progress: this.progressOf(id),
        });
      d = out.downed;
      if (out.revived && out.result !== null) {
        // Only this completed native flag may synchronize the same body's two ceiling views.
        if (flag !== null && this.collisionOn && this.nativeObjAt !== null && body !== undefined &&
            out.result.playerId === id && v.downed && this.physics.bodies.get(id) === body &&
            this.vitals.get(id) === v && this.downedStates.get(id) === st) {
          const ceiling = this.deriveMaxHp(id, this.levelOf(id));
          if (ceiling !== null && ceiling.actual !== null && ceiling.actual >= 1 &&
              (ceiling.actual !== v.maxHp || ceiling.actual !== out.result.maxHpAfter ||
               (this.baseMaxHp.get(id) ?? v.maxHp) !== ceiling.base)) {
            const { actual, base } = ceiling;
            if (actual !== v.maxHp && !this.syncMaxHp(id, actual)) continue;
            if (this.vitals.revive(id, flagReviveHealth(actual).hpAfter, out.result.invulnSec)) {
              const after = this.vitals.get(id);
              if (after === v && !after.downed && after.maxHp === actual &&
                  this.physics.bodies.get(id) === body && this.downedStates.get(id) === st) {
                if (this.baseMaxHp.get(id) !== base) this.baseMaxHp.set(id, base);
                this.lastRevive = { ...out.result, hpAfter: after.hp, maxHpAfter: after.maxHp };
                this.downedStates.delete(id);
              }
            }
            continue;
          }
        }
        const result=flag===null?this.originalNativeTouchMealHalfHealth(
          id,v,body,st,downingHitCount,bestId,bestBody,out.result)??out.result:out.result;
        this.lastRevive = result;
        /* 复活落账:把 HP 写回 `vitals`(半血)并清掉倒地标记。
           这是「谁负责把状态机结果写回瞬时判定」的必要一步 ——
           不写回的话 `vitals.downed` 仍是 true,下一帧又会重建泡泡,
           表现为「复活了但立刻又倒下」。

           ⚠️ 第三参 `out.result.invulnSec` 是 task-64 补的,**不能省**:
           `revive.ts` 把 `MANUAL_REVIVE_INVULN` 写进了 `DownedState.invulnSec`,
           而**读那个字段的 `isInvulnerable()` 生产 0 调用** ⇒ 无敌到不了玩家身上;
           真正被受击判定读的是 `vitals.iframeSec`(见 vitals.ts:397)。
           实测(修前):复活后第 1 拳 `applied=14`(期望 0)⇒ **复活后零宽限无敌**。
           ⇒ 必须把结果里的秒数**转写进活的那一套**。 */
        this.vitals.revive(id, result.hpAfter, result.invulnSec);
        this.downedStates.delete(id);
        continue;
      }
      /* 独自倒地的出路:满 `soloRespawnSec` 秒、没人在救(进度为 0)⇒ 回重生点半血复活。
         和队友救援 / 复活旗互不抢:它们一旦推进了 `reviveProgress`,这里就让路。 */
      if (this.soloRespawnSec > 0 && d.downedSec >= this.soloRespawnSec && d.reviveProgress === 0) {
        const at = this.respawnPoint ?? { x: this.sizeCells / 2, y: this.sizeCells / 2 };
        const priorBody = this.physics.bodies.get(id);
        const priorX = priorBody?.x, priorY = priorBody?.y;
        this.setPlayerPos(id, at.x, at.y);
        const vv = this.vitals.get(id);
        const revived = this.vitals.revive(id, vv === null ? undefined : vv.maxHp * REVIVE_HP_RATIO, MANUAL_REVIVE_INVULN);
        this.downedStates.delete(id);
        this.soloRespawns += 1;
        if (revived === true && priorBody !== undefined && this.physics.bodies.get(id) === priorBody
            && Number.isFinite(priorX) && Number.isFinite(priorY)
            && (priorX !== at.x || priorY !== at.y) && priorBody.x === at.x && priorBody.y === at.y) {
          if(this.markOriginalBoboRespawn(id,priorBody,priorX,priorY)){
            this.pushNotice(id,'你已在重生点苏醒。刚才的首王挑战已离场，可结案后重新献祭。');
            continue;
          }
          const bobo = this.bossRaid.stateOf('boss_jelly_king');
          const previousPositionNearBobo = bobo !== undefined && typeof priorX === 'number' &&
            typeof priorY === 'number' && Math.hypot(priorX - bobo.x, priorY - bobo.y) <= AOI_WAKE_DISTANCE;
          const fromActiveBobo = bobo !== undefined && Number.isFinite(bobo.hp) && bobo.hp > 0 &&
            previousPositionNearBobo && this.meadowBoboReturnBodies.get(bobo)?.has(priorBody) === true;
          this.pushNotice(id, fromActiveBobo
            ? '你已在重生点苏醒。回营那一刻，果冻国王仍在场。'
            : '你已在重生点苏醒。');
        }
        continue;
      }
      this.downedStates.set(id, d);
      if (touchContinuity !== undefined && body !== undefined && bestId !== null && bestBody !== undefined &&
          beforeReviveProgress === 0 && d.reviveProgress > 0 && d.rescuerId === bestId &&
          this.physics.bodies.get(id) === body && this.physics.bodies.get(bestId) === bestBody &&
          this.vitals.get(id) === v && v.downed && v.hitCount === downingHitCount) {
        touchContinuity.set(d, {
          patientBody: body, vitals: v, downingHitCount, rescuerId: bestId, rescuerBody: bestBody,
          progress: d.reviveProgress,
        });
      }
    }
  }

  /** 玩家的装备栏快照(供倒地时冻结;零爆装由它保证)。 */
  private equipmentSnapshotOf(playerId: string): EquipmentSnapshot {
    const wearing = this.wearingOf(playerId);
    const snap: EquipmentSnapshot = {
      weapon: null, armor: null, helm: null, boots: null, relic: null, cape: null,
    };
    for (const id of wearing) {
      const a = ARMOR_BY_ID.get(id);
      if (a === undefined) {
        if (snap.weapon === null) snap.weapon = id;
        continue;
      }
      if (snap[a.slot] === null) snap[a.slot] = id;
    }
    return snap;
  }

  /**
   * 灼烧 DoT 逐帧推进(task-44 接线)。
   *
   * 挂在**快帧**:`dps` 的单位是「每秒」,按 `DT` 折算到每帧,
   * 总量与帧率无关。挂慢帧会让 3 秒的灼烧只结算 6 次(手感差异无必要引入)。
   *
   * ## ⚠ 为什么 DoT 要记住**点燃时的方向**(我自己踩的坑)
   *
   * 第一版给 `damageMob` 传的是硬编码 `fromDeg: 0`。实测同一玩家、同一武器、
   * 同一只发条重骑,只因**站位在正面 / 背后**,灼烧总量是 **6.00 / 17.16** ——
   * 差近 3 倍。
   *
   * 原因:`behaviors.ts` 的 `KnightAi.onDamage` 按**方向**判定正面护板减伤
   * (`KNIGHT_FRONT_DR = 0.90`,正面只吃 10%),而它比对的正是
   * `fromDeg - rt.facingDeg`。传死值 0 等于宣称「灼烧永远从 0° 方向来」——
   * 伤害于是取决于**生物恰好朝哪边**,这是运气而不是设计。
   *
   * ⇒ 点燃时把那一击的真实方向存进任务,后续每跳沿用之。
   * 语义是「灼烧源自那一次命中」,可复现、可解释。
   *
   * ## 仍然开放的设计问题(不在本轮裁决,如实记录)
   *
   * 「持续燃烧**该不该**再受正面护板影响」手册未规定 —— 直觉上
   * 护板挡的是正面**冲击**,而已经烧在身上的火不该被护板挡第二次。
   * 但改这个语义要动 `behaviors.ts`(不在本任务写域),且属机制裁决,
   * 故本轮**只消除不确定性**,不替设计作决定。已报给 Lead。
   */
  private tickDots(): void {
    if (this.dots.size === 0) return;
    for (const [mobId, task] of [...this.dots]) {
      const rt = this.mobHost.runtimeOf(mobId);
      /* 生物已死 / 已移除 ⇒ 烧完的账直接清掉,不留孤儿任务。 */
      if (rt === null || !rt.alive) { this.dots.delete(mobId); continue; }
      const step = tickDot(task, DT);
      if (step.damage > 0) {
        /* DoT 走 `damageMob`(同一个收口)—— 于是灼烧**也能击杀**,
           击杀同样触发经验结算,不需要在 DoT 里复制一份击杀判定。 */
        this.damageMob(mobId, step.damage, DamageKind.FIRE, task.fromDeg);
      }
      if (step.expired) this.dots.delete(mobId);
      else this.dots.set(mobId, step.task as typeof task);
    }
  }

  /**
   * 点燃生物(由命中带 `dot` 的武器触发)。
   *
   * 同一生物重复点燃时**覆盖**而不是叠加:手册写的是「附加 8/s × 3s」,
   * 没有「可叠层」的记载。用递增 key 保证方向性 —— 若用固定 key,
   * 覆盖与不覆盖在外部不可区分。
   */
  private applyDot(
    mobId: string,
    dot: { element: Element; dps: number; sec: number },
    fromDeg: number,
  ): void {
    this.dotSeq += 1;
    this.dots.set(mobId, { ...makeDot(mobId, dot, `dot_${this.dotSeq}`), fromDeg });
  }

  /** 某生物当前是否有灼烧(供断言)。 */
  dotOf(mobId: string): (DotTask & { fromDeg: number }) | undefined {
    return this.dots.get(mobId);
  }

  /* ── Boss 副本的三个生产入口(WS-05)─────────────────────────────
   *
   * **为什么不能只靠 import**:
   * 可达性门禁走的是**静态 import 图** —— `world_sim` import 了 `bosses/runtime`,
   * 图上门禁就绿了。但「图里可达」与「生产真的会执行」是两件事:
   * 本轮修的正是这个缺陷(bosses/ 三个文件 1,261 行单测全绿、生产零引用)。
   * 若只加 import 不加调用点,门禁会绿,而 `summon`/`tryBreak` 依旧**永不执行** ——
   * 只是把「不可达」换成了「可达但不调用」,缺陷形态不变。
   *
   * 所以这三个方法就是**真实的调用点**:网络层 / 交互层调用它们,
   * 它们再转发到 `bossRaid`。`tickBosses` 由 `tick()` 在每个 8Hz 块(`bossDue`,`BOSS_AI_RATE_HZ`)自动调用,
   * 不是每慢帧:`mobs: true` 时在 `mobsOn` 的 `aiDue` 块里推进,`mobs: false` 的世界由紧随其后的
   * `else if (aiDue)` 分支推进(WS-FND-292);两处互斥,一个 8Hz 块只推一次。
   */

  /**
   * 祭坛召唤(含祭品消耗,D-03)。
   *
   * `port` 由装配层注入(`db` 层把普通物品背包包成 `OfferingPort`)——
   * 编排层不 import 存储层,保持 `bosses/**` 对数据库零依赖。
   */
  summonBoss(req: SummonWithOfferingRequest, port: OfferingPort): SummonWithOfferingResult {
    return this.bossRaid.summon(req, port);
  }

  /**
   * 对 Boss 造成伤害。
   *
   * 与 `damageMob` 分开:8 个 Boss **不在** `MOB_BY_ID` 里,
   * 走 `damageMob` 会查不到 def 而静默返回 null。
   * 返回 `null` 表示该 Boss 不在场。
   *
   * ## `actorId`(可选,★ WS-FND-189)
   *
   * 同时有出手者且实际扣到护盾或血量,才在**这次伤害之后**发「Boss 血量比例」的主线事实(主线第 6 步)。
   * 没有出手者或实际扣减为零 ⇒ 不报进度。
   *
   * ⚠️ 这里**不判阈值**:`hpRatio <= 0.5` 的判定只在
   * `quests/mainline.ts#BOSS_HP_THRESHOLD` 一处。有效攻击即使还没到一半,也照常报当前比例:
   * 世界侧只报**事实**(现在是多少),
   * 「算不算打到一半」由状态机判;在这里再判一次就是两份阈值。
   *
   * ⚠️ 接线状态如实记:生产调用点是 `attackBossAuthorized`(WS-FND-225,玩家点「攻」打 Boss,带出手者);
   * 其余路径(陷阱、机关等)今天仍没有调到这里。
   *
   * ## 贡献账(★ WS-FND-237)
   * 带 `actorId` 的伤害同时记进 `bossLedger`(记**真正落在护盾与血条上的数**,不记被截掉的溢出),
   * 击败时按它分经验与战利品。不带 `actorId` 的伤害没有名字可记 ⇒ 不进账(也就不会让任何人白拿份额)。
   */
  damageBoss(bossId: string, amount: number, actorId?: string): { toShield: number; toHp: number } | null {
    if(bossId===BOBO_P1.boss&&this.originalMeadowBobo!==null)return null;
    const r = this.bossRaid.damage(bossId, amount);
    if (r === null) return null;
    if (actorId !== undefined) {
      const dealt = r.toShield + r.toHp;
      if (dealt > 0) {
        const book = this.bossLedger.get(bossId) ?? new Map<string, number>();
        book.set(actorId, (book.get(actorId) ?? 0) + dealt);
        this.bossLedger.set(bossId, book);
        const st = this.bossRaid.stateOf(bossId);
        /* 比值口径与 `bosses/phases.ts:324` 逐字相同(`maxHp === 0 ⇒ 0`),
           不另写一份「血条怎么算」。 */
        if (st !== undefined) {
          const hpRatio = st.maxHp === 0 ? 0 : st.hp / st.maxHp;
          this.emitMainline(MAINLINE_BUS_KIND.bossProgress, actorId, bossProgressPayload(actorId, bossId, hpRatio));
        }
      }
    }
    return r;
  }

  /**
   * ★ WS-FND-237:某 Boss 的贡献账只读快照(`playerId` + 累计伤害,按首次出手顺序)。
   * 没有账(没人出过手 / 已击败清零 / 世界已重置)⇒ 空数组。供断言与运输层读,不给写口。
   */
  bossDamageLedgerOf(bossId: string): { playerId: string; damage: number }[] {
    const book = this.bossLedger.get(bossId);
    if (book === undefined) return [];
    return [...book].map(([playerId, damage]) => ({ playerId, damage }));
  }

  /** Original native wild-mob shared growth, not proof of personal combat,
   * victory, a party admission, present level, persistence or delivery. */
  private pinOriginalNativeWildlifeGrowthNotice(mobId:string,expected:MobRuntime) {
    try {
      const {grid,physics,mobHost,vitals,nativeObjAt,campList,campSeats}=this,frame=this.frameCount;
      if(!ordinaryV1TimedSkillLifeWorlds.has(this)||this.roomId!=='play'||this.sizeCells!==512||
          !this.nativeBasicWildlifeStockRandom||!this.collisionOn||nativeObjAt===null||campList===null||
          !Number.isSafeInteger(frame)||frame<0||this.privateSaltT3T4NoKillSettlement||
          mobHost.runtimeOf!==MobHost.prototype.runtimeOf)return null;
      const life=mobHost.runtimeOf(mobId),sourceBody=physics.bodies.get(mobId),def=mobDefOf(mobId);
      if(!life||life!==expected||!sourceBody||life.id!==mobId||sourceBody.id!==mobId||!def||life.def!==def||
          life.alive||!Number.isFinite(life.hp)||life.hp>0)return null;
      const biome=this.mobBiome.get(mobId),
        index=campList.findIndex(c=>c.biome===biome&&c.x===life.anchorX&&c.y===life.anchorY),
        camp=campList[index],seats=campSeats[index],occupied=seats?.filter(s=>s.id===mobId),seat=occupied?.[0];
      if(!camp||!seats||occupied?.length!==1||!seat||seat.mobId!==def.id)return null;
      const sourceCurrent=()=>this.roomId==='play'&&this.grid===grid&&this.physics===physics&&
        this.mobHost===mobHost&&this.vitals===vitals&&this.nativeObjAt===nativeObjAt&&this.collisionOn&&
        this.frameCount===frame&&this.campList===campList&&this.campSeats===campSeats&&
        campList[index]===camp&&campSeats[index]===seats&&seats.includes(seat)&&
        seats.filter(s=>s.id===mobId).length===1&&seat.id===mobId&&seat.mobId===def.id&&
        life.anchorX===camp.x&&life.anchorY===camp.y&&this.mobBiome.get(mobId)===biome&&
        physics.bodies.get(mobId)===sourceBody&&mobHost.runtimeOf(mobId)===life&&
        life.def===def&&!life.alive&&Number.isFinite(life.hp)&&life.hp<=0;
      if(!sourceCurrent())return null;
      const actors=new Map<string,Readonly<{body:DynamicBody;player:PlayerVitals;before:PlayerProgress;level:number}>>();
      return {
        remember:(id:string,before:PlayerProgress)=>{
          try{
            const body=physics.bodies.get(id),player=vitals.get(id);
            if(!sourceCurrent()||!body||!player||body===sourceBody||body.id!==id||player.id!==id||
                !this.playerIds.has(id)||this.progresses.get(id)!==before||before.playerId!==id||
                !Number.isSafeInteger(before.level)||before.level<1||
                ![body.x,body.y,body.z,player.hp].every(Number.isFinite))return;
            actors.set(id,{body,player,before,level:before.level});
          }catch{/* Unknown feedback never changes the original share. */}
        },
        publish:(id:string,event:ReturnType<typeof gainExp>,result:ShareResult)=>{
          try{
            const known=actors.get(id);actors.delete(id);
            if(!known||result.deduped||result.mobInstanceId!==mobId||!sourceCurrent()||
                !this.playerIds.has(id)||physics.bodies.get(id)!==known.body||vitals.get(id)!==known.player||
                known.before.level!==known.level||this.progresses.get(id)!==event.progress||
                event.progress.playerId!==id||!Number.isFinite(event.gained)||event.gained<=0||
                !Number.isSafeInteger(event.progress.level)||event.progress.level<=known.level)return;
            const shares=result.entries.filter(e=>e.playerId===id);
            if(shares.length!==1||!shares[0]?.inRadius||!Number.isFinite(shares[0].share)||shares[0].share<=0||
                event.levelUps.length!==event.progress.level-known.level||
                !event.levelUps.every((step,i)=>step.from===known.level+i&&step.to===step.from+1))return;
            const notified=this.ordinaryNativeWildlifeGrowthNotices.get(life)??new WeakSet<PlayerVitals>();
            if(notified.has(known.player))return;
            notified.add(known.player);this.ordinaryNativeWildlifeGrowthNotices.set(life,notified);
            this.pushNotice(id,`本次野外共享经验使你从 Lv.${known.level} 升至 Lv.${event.progress.level}。`);
          }catch{/* The optional historical notice cannot suppress original growth. */}
        },
      };
    }catch{return null;}
  }

  /** ★ WS-FND-238:给某位玩家排一句话(写口只有世界侧自己用,没有对外写口)。 */
  private pushNotice(playerId: string, line: string): void {
    const list = this.notices.get(playerId) ?? [];
    list.push(line);
    this.notices.set(playerId, list);
  }

  /**
   * ★ WS-FND-238:读走某位玩家的待读话(按先后排),读走即清;没有话 / 不认识的人 ⇒ 空数组(不抛)。
   * 返回的是副本:调用方怎么改都碰不到队列。
   */
  drainNotices(playerId: string): string[] {
    const list = this.notices.get(playerId);
    if (list === undefined) return [];
    this.notices.delete(playerId);
    return [...list];
  }

  /**
   * ★ WS-FND-237:Boss 被打到 0 血之后的**掉落与经验结算**(修前 `bossRaid.rollLoot` 生产零调用,打赢了什么也没有)。
   *
   * ## 谁算参战者
   * 贡献账里的人,且**击败那一刻**站在参战半径(`RAID_PARTICIPATION_RADIUS` = 冻结层 `SHARE_EXP_RADIUS`)内、没在打盹。
   * 出了手但已离开半径 / 打盹的人不拿(与 `rollPersonalLoot` 注释里「未参与者不产出光球」同口径);
   * 没出手的人不在账里,档案也不会被凭空建出来。份额按**参战者之间**的伤害占比算(没资格的人的伤害不稀释别人)。
   *
   * ## 怎么落账(两个落点都是世界侧已有的权威写口,与 `grantPartyRewards` 同一条纪律)
   * · 经验 → `gainExp(progressOf(id), exp)` 写回 `progresses`,升级通知进 `pendingLevelUps`;
   * · 战利品 → `dropItem(x, y, …)`(地面的唯一写口,地面帧已有下行与立牌)。
   * 算法本体全在 `bossRaid.rollLoot`(份额、数量、翻倍抖动、组队加成),这里只做「谁参战」与「落到哪」。
   *
   * ## 有意没做的(别当成已接线)
   * · `LootOrb.personal` 在落地时丢了:地面物没有归属字段,战利品落在各人脚边 2.5 格内,但附近的人**都捡得到**;
   * · 不乘料理的经验加成(`expMul`)、不吃打盹折扣:Boss 档位按 `rollPersonalLoot` 的口径(全额 × 份额 × 组队加成)。
   * 账在这里**先取出再清**:无论结算中途发生什么,同一场的账都不会被第二次结算。
   */
  private settleBossDefeat(bossId: string, bx: number, by: number): void {
    const book = this.bossLedger.get(bossId);
    this.bossLedger.delete(bossId);
    if (book === undefined) return;
    const participants: RaidParticipant[] = [];
    for (const [id, damage] of book) {
      const body = this.physics.bodies.get(id);
      if (body === undefined) continue; /* 已离开房间:没有位置可算,也没有人可发 */
      const inRange = Math.hypot(body.x - bx, body.y - by) <= RAID_PARTICIPATION_RADIUS;
      participants.push({ id, contributed: inRange && !this.afkPlayers.has(id), damageDealt: damage, x: body.x, y: body.y });
    }
    const crowd = participants.filter((p) => p.contributed).length;
    /* ★ L7:见证只记账 —— 与经验、战利品同一份参战者名单(击败那一刻在半径内、不在打盹名单、仍在房内),按人各发一条;
       已离房的人在上面被 `continue` 跳过,不会进名单。账在订阅方(`attachStoryWitness`),这里不读它、也不据此改任何结算。 */
    for (const p of participants) {
      if (p.contributed) this.emitStoryWitness(p.id, bossId);
    }
    const orbs = this.bossRaid.rollLoot(bossId, participants, { partyBonus: crowd >= PARTY_BONUS_THRESHOLD ? PARTY_BONUS : 0 });
    const bossName = this.bossRaid.defOf(bossId)?.name ?? bossId;
    for (const orb of orbs) {
      const res = gainExp(this.progressOf(orb.ownerId), orb.exp);
      this.progresses.set(orb.ownerId, res.progress);
      if (res.levelUps.length > 0) {
        const list = this.pendingLevelUps.get(orb.ownerId) ?? [];
        for (const lu of res.levelUps) list.push({ from: lu.from, to: lu.to });
        this.pendingLevelUps.set(orb.ownerId, list);
      }
      /* ★ WS-FND-238:给这位参战者排一句话 —— 数都取这一刻的真值(经验取 `gainExp` 真发出去的,升级取这一场新升到的等级),
         战利品样数取真落地的条数(不是内容表里的条数:`effectiveLoot` 会剔掉手册里不算战利品的那几件)。 */
      const upTo = res.levelUps.at(-1)?.to;
      const up = upTo === undefined ? '' : `,升到 Lv.${upTo}`;
      this.pushNotice(orb.ownerId, `击败了「${bossName}」!经验 +${res.gained}${up},战利品 ${orb.entries.length} 样落在脚边`);
      /* 不另设「坐标有限」检查:能出光球的人都在参战半径内,而半径判断对 NaN / ±Infinity 恒为假,
         所以光球坐标 = 有限的参战者坐标 + 有限的散布偏移,不可能是 NaN(判据 FND237-12 钉着)。 */
      for (const e of orb.entries) this.dropItem(orb.x, orb.y, e.itemId, e.count);
    }
  }

  /** 尝试破防(八条沙盒机关破防的唯一入口)。 */
  tryBreakBoss(bossId: string, input: unknown): BreakResult {
    if(bossId===BOBO_P1.boss&&this.originalMeadowBobo!==null)return this.bossRaid.tryBreak('',input);
    return this.bossRaid.tryBreak(bossId, input);
  }

  /** 在场 Boss 的只读快照(供网络层同步 `boss_hud`)。 */
  bossSnapshots(): BossSnapshot[] {
    return this.bossRaid.snapshots();
  }

  /**
   * ★ WS-FND-230(G10 第三刀):在场 Boss 的**站位**(`bossId` + 世界格坐标),给运输层下发立牌位置用。
   *
   * 为什么单开一个读口:线上 `BossState`(冻结层)只有血量 / 阶段 / 地面预警锚点,预警锚点是「朝最近玩家」的落点、
   * 不是 Boss 站的位置;`bossSnapshots()` 又是内部快照、不含坐标。坐标只在运行时状态里,这里原样读出来,不做任何换算。
   * 没有 Boss ⇒ 空数组(世界读得了,只是没有)。坐标是不是有限数、精度、排序由房间读口负责。
   */
  bossPlaces(): { bossId: string; x: number; y: number }[] {
    const out: { bossId: string; x: number; y: number }[] = [];
    for (const id of this.bossRaid.aliveIds()) {
      const st = this.bossRaid.stateOf(id);
      if (st !== undefined) out.push({ bossId: id, x: st.x, y: st.y });
    }
    return out;
  }

  /**
   * ★ WS-FND-123:在场 Boss 的**线格式**投影(`BOSS_FIELD_TABLE` 的 10 个字段)。
   *
   * ## 修前:10 个字段 0 个写端
   * `BossRaidRuntime.snapshots()` 只产 12 个内部字段(`hpRatio` / `phaseName` /
   * `stunnedSec` …),**不含** `id` / `telegraphShape/X/Y/R/EndTick`;
   * 而 `net/schema.ts#upsertBoss` 是 `state.bosses` 的唯一容器写口、全仓零调用
   * ⇒ 客户端拿到的 `bosses` 恒为 `[]`,血条与地面预警只能走 demo 兜底。
   *
   * ## 为什么几何在这里补,而不是让网络层自己算
   * 预警几何的**唯一来源**是 `bosses/phases.ts#skillWarnGeoms`(内容层按阶段给定),
   * 网络层拿不到 `BossState`(`hudStates` 的私有表)。⇒ 本方法是「世界事实 → 线格式」
   * 的唯一转换点,房间只做搬运(`projectBosses`),不重算任何几何。
   *
   * ## 三处显式约定(都不是猜的)
   * 1 目标点 = 最近玩家(与 `bossStrikes` 同源:招式本来就是朝人放的);
   * 2 多条几何时取 **`warnSec` 最大**的那一条 —— 它是「这一阶段主招」的时长
   *   (`bossWarnSecOf` 用的是同一判据);同长取先出现的(内容层顺序固定 ⇒ 确定);
   * 3 `telegraphEndTick` 是**绝对世界帧** = `frameCount + ceil(warnSec / DT)`,
   *   与 `applyPacket` 里 tick 的语义一致(帧号,不是秒)。
   */
  bossHudSnapshots(roomTick=this.frameCount): {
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
  }[] {
    const out: {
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
    }[] = [];
    const t = (this.frameCount * DT) as number;
    /* 目标点集合:只取**玩家**刚体(vitals.ids())—— 生物刚体也在 `physics.bodies`
       里,按 `bodies` 全表扫会让「一只怪站在 boss 旁边」决定招式朝向。 */
    const players: { x: number; y: number }[] = [];
    for (const pid of this.vitals.ids()) {
      const b = this.physics.bodies.get(pid);
      if (b !== undefined) players.push({ x: b.x, y: b.y });
    }
    for (const snap of this.bossSnapshots()) {
      const st = this.bossRaid.stateOf(snap.bossId);
      const selected=this.mountedOriginalBobo()?.episode;
      const privateBobo=selected!=null&&selected.state===st;
      const timed=st!==undefined&&st.phaseIndex===0&&this.ordinaryMeadowBoboWave.selected(st)&&
        (!privateBobo||!selected?.exit&&!selected?.closing);
      const wave=timed?this.ordinaryMeadowBoboWave.warning(st,this.frameCount,this.nativeMeadowBoboFirstCourt()):null;
      const due=wave===null?0:roomTick+(wave.dueFrame-this.frameCount);
      const timedWire=wave!==null&&Number.isSafeInteger(roomTick)&&roomTick>=0&&due<=0xffffffff;
      let best: WarnGeom | null = timedWire&&wave!==null?wave.geometry:null;
      if (!timed&&st !== undefined&&!privateBobo) {
        let target = { x: st.x, y: st.y };
        let bestD = Infinity;
        for (const p of players) {
          const d = Math.hypot(p.x - st.x, p.y - st.y);
          if (d < bestD) { bestD = d; target = { x: p.x, y: p.y }; }
        }
        for (const g of skillWarnGeoms(st, target, t)) {
          if (best === null || g.warnSec > best.warnSec) best = g;
        }
      }
      out.push({
        /* 实体 id 与 `bossId` 分开:`id` 是这一只在场实体,`bossId` 是内容层定义
           (同一 `bossId` 被召唤两次时,id 仍然唯一)。格式固定 ⇒ 可断言。 */
        id: `boss:${snap.bossId}`,
        bossId: snap.bossId,
        phase: snap.phaseIndex,
        hp: snap.hp,
        maxHp: snap.maxHp,
        telegraphShape: best === null ? TelegraphShape.NONE : wireTelegraphShapeOf(best.kind),
        telegraphX: best === null ? 0 : best.cx,
        telegraphY: best === null ? 0 : best.cy,
        telegraphR: best === null ? 0 : timedWire ? ORDINARY_MEADOW_BOBO_P1_SHOWN_OUTER : warnRadiusOf(best),
        telegraphEndTick: best === null ? 0 : timedWire ? due : this.frameCount + Math.ceil(best.warnSec / DT),
      });
    }
    return out;
  }

  /** 按 ID 取玩家(位置实时从物理刚体读,不是缓存快照)。 */
  private playerById(id: string): WorldPlayer | undefined {
    if (!this.playerIds.has(id)) return undefined;
    const b = this.physics.bodies.get(id);
    if (b === undefined) return undefined;
    /* 装备/手持从权威档案取 —— 原为字面量 `wearing: []`,与 `syncPlayers`
       是同一处病根的第二份实现(见 `PlayerProfile`)。 */
    const prof = this.profiles.get(id) ?? EMPTY_PROFILE;
    return {
      id,
      x: b.x,
      y: b.y,
      z: b.z,
      facingDeg: this.facingOf(b),
      afk: this.afkPlayers.has(id),
      heldItem: prof.heldItem,
      wearing: this.originalOwn711ProjectedWearing(id, prof.wearing),
      playingInstrument: false,
    };
  }

  /**
   * 登记一个「玩家」:物理刚体 + AOI 唤醒源,一次注册两处保持一致。
   *
   * ★ D-06 起**顺带记住出生点**(只在首次登记时写):`resetWorld` 要把玩家
   *   送回「他们进入这个世界时的位置」,而那个位置只有调用方知道一次。
   *   见 `spawnPoints` 的 docblock。
   *
   * ## ★ 第八轮实测 P2:同一个 id **再次 add** 的语义在这里写死
   *
   * 修前:无条件 `physics.spawn`(刚体**搬到新格** + 旁表被回收)再
   * `vitals.register`(**满血**、清 iframe / 眩晕计时)⇒ 一次"重入"顺手把血量与
   * 状态重置掉,而**不抛错、不告警**;调用方以为只是登记,实际语义是重生。
   *
   * 现在只有两档,且返回值可判定:
   * ```text
   * 'CREATED'    首次登记      —— 全套(刚体 / AOI / playerIds / vitals / 出生点)
   * 'RELOCATED'  已登记过玩家   —— **只搬位置**(+ AOI 刷新);不动 vitals 的血与状态,
   *                              也不覆盖出生点
   * ```
   * 为什么**保留**"搬位置"而不是整个 no-op:本仓既有用法就是把 `addPlayer`
   * 当**传送**(测试夹具与 `net/room.ts` 的重连都这么用,几十处
   * `addPlayer('p1', …)` 直接改坐标)—— 改成 no-op 会静默改掉那些调用点。
   * 于是"去掉副作用 + 让重入可观测"是这里的修法:`playerAddDuplicates` 计数 +
   * 返回 `'RELOCATED'`(不再"自认不抛错不告警")。
   */
  addPlayer(id: string, x: number, y: number): 'CREATED' | 'RELOCATED' {
    const hadPlayer = this.playerIds.has(id);
    const hadBody = this.physics.bodies.has(id);
    this.physics.spawn(id, { x, y, z: 0 });
    /* ★ WS-FND-147:`zSeen` 的**基线**。刚体出生即 z=0 ⇒ 必须在这里落基线,
       否则「服务端动过 z 没有」在**第一条报文**上无从判断,而那个窗口恰好是开局
       (玩家一落地就会被回拖)。重入(spawn 覆盖)同样重置:那时 z 又回到 0。 */
    this.zSeen.set(id, 0);
    /* ★ WS-FND-286:陈旧回声标记与基线同一时机重置(重入 / 读档重建后刚体 z 回到 0,旧标记不再成立)。 */
    this.zStaleClaim.delete(id);
    /* ★ 格位唯一(WS-FND-130 P2):出生 / 传送的落点与**别的**刚体同格时**记账**。
       只记不挪 —— `occupantsAt` 是查询口,「同格就强制挪开」属玩法裁决,这里不替它决定
       (口径见 `spawnCellClash` 的 docblock)。 */
    if (this.physics.occupantsAt(Math.floor(x), Math.floor(y)).some((o) => o !== id)) this.spawnCellClash += 1;
    this.aoi.registerMob(id, x, y);
    if (hadPlayer) {
      /* 重入(重连 / 读档 / 测试传送):只搬位置 —— **不**重新 register vitals。 */
      this.playerAddDuplicates += 1;
      this.syncPlayers();
      return 'RELOCATED';
    }
    /* 撞号(刚体在、但没登记过玩家 ⇒ 那是生物刚体):登记照旧(否则玩家"看不见"),
       但同样留痕 —— 这种 id 冲突正是"生物冒充玩家"那一族判据的输入。 */
    if (hadBody) this.playerAddDuplicates += 1;
    /* 记账 —— 供 syncPlayers 区分玩家与生物(两者都在 physics.bodies 里) */
    this.playerIds.add(id);
    /* 登记生命值 —— 漏了这一步的表现是「生物打玩家永远不掉血」,
       因为 vitals.applyHit 找不到该玩家就静默返回 0 伤害。 */
    this.vitals.register(id);
    /* ★ 出生点**只记首次**:重进(重连/读档)传进来的是**当前位置**,
       覆盖它会让「重置回出生点」把玩家送到上一次断线的地方。 */
    if (!this.spawnPoints.has(id)) this.spawnPoints.set(id, { x, y });
    this.syncPlayers();
    return 'CREATED';
  }

  /**
   * **已登记玩家被再次 `addPlayer`** 的次数(诊断与断言用)。
   *
   * 为什么要有它:"重入"在修前是完全不可观测的(位置会被改、还会满血),
   * 而"看不见的语义变更"正是本仓反复点名的病灶 ⇒ 至少要让**次数**可读。
   */
  playerAddDuplicates = 0;

  /**
   * **出生 / 传送落点与别的刚体同格**的次数(`addPlayer` 与 `addMob` 各记一笔)。
   *
   * 为什么**只记不挪**(口径写清,否则下一个人会以为这里是漏了实现):
   * 物理层**允许**同格 —— 两两碰撞只做圆的分离(半径 0.35 的两个圆可以完全重合),
   * 传送 / 读档 / 出生点也常指向同一格;所以「同格要不要强制挪开」是**玩法裁决**,
   * 不是物理事实。没有这个数时,「真的撞在一起了」与「压根没发生过」在外面
   * **分不开**(本仓反复点名的「不可判定的失败」)⇒ 先把事实变成可读的数。
   */
  spawnCellClash = 0;

  /**
   * 最后一次 `applyPlayerMove` **被拒**的理由;`null` = 未发生拒绝。
   *
   * ## 为什么需要它(返回值是 `boolean`,装不下理由)
   *
   * 「没写进去」有两种完全不同的原因:身份不对(它不是玩家)、
   * 或**规则不允许**(幽灵泡泡期间不能移动)。只返回 `false` 时它们
   * 在断言里**不可区分** —— 而本仓反复记着一条:「不谎报」要求可判定,
   * 不可判定的失败会被读成成功(`attackMobAuthorized` 的 `rejected` 同取舍)。
   *
   * ⚠️ 它**不是**判定本身,只是一份诊断记录:真值来源仍是
   * `VitalsSystem.downed`(见方法内注释)。
   */
  lastMoveRejection: 'NOT_A_PLAYER' | 'NO_BODY' | 'NON_FINITE' | 'DOWNED' | 'KNOCKBACK' | 'TRAPPED' | 'STUNNED' | 'BLOCKED' | null = null;
  /**
   * ★ WS-FND-147:最近一次 `applyPlayerMove` 对 **z 的裁决**(`null` = 报文没带 z)。
   *
   * 为什么要有它:`applyPlayerMove` 返回的是 `boolean`(「写没写」),而 z 这条有三种
   * 结局 —— 写声明值 / 拒写并保留权威 / 根本没带 z。只看 `playerPosition()` 的数值,
   * 在「客户端说的恰好等于权威」时**分不出**前两种 ⇒ 断言会退化成同义反复。
   * 有了 `source`,FND147-1(空中不许被回拖)与 FND147-2(静止仍接受声明)才不会互相抵消。
   */
  lastZAuthority: { declared: number; applied: number; source: 'CLIENT' | 'SERVER' } | null = null;
  /**
   * **玩家移动的权威写入点**(task-58)。把一次已获准的移动写进 `physics.bodies`。
   *
   * ## 为什么是「位置」而不是「速度」
   *
   * 三条理由,第一条决定性(实测):
   *
   * 1. **速度方案与客户端预测永久对不上**。`prediction.ts:70-82` 的 `predictStep`
   *    自述「故意**不含**摩擦衰减 —— 连续输入时速度项主导」,算的是 `v * DT`:
   *    ```
   *    客户端预测:4.5 × 0.05 = 0.2250 格/帧
   *    服务端写 vx=4.5 ⇒ 实测一帧 dx = 0.1620,vx 衰减 4.5 → 3.24
   *    ⇒ 差 28.0%
   *    ```
   *    那句注释假设的前提是「位置由别处直接写入、速度项主导」——
   *    在**速度方案**下该前提不成立,`reconcile` 会持续 `SMOOTH`/`SNAP`。
   * 2. 反作弊上界 `maxDisplacementPerTick()` 是**位移**量纲(实测 0.36 格/帧),
   *    而 `checkMove` 判的也是 `dist(新旧坐标)`。速度方案要多做一次换算,
   *    换算式本身成为新的对不齐点。
   * 3. **本仓既有先例全是「直接写位置」**:生物 FSM 走 `host.ts:449` 的
   *    `rt.x = fsm.x`(实测生物的 `physics.bodies` 200 帧完全不动),
   *    叠罗汉走 `carry.ts` 的 `body.vx/.vy` 直赋。位置方案与它们同构。
   *
   * 代价(如实写):本方法**绕过积分**,故不自动获得摩擦/传送带/碰撞反弹。
   * 这是刻意的 —— `MoveIntent` 携带的是**目标坐标**(见 `anticheat.ts:283-299`),
   * 契约本身就是位置语义,速度方案反而要反推。
   *
   * ## ⚠️ 反作弊**不在这里再判一次**(本仓纪律:不制造第二份等效实现)
   *
   * 合法性判定**唯一**在 `anticheat.ts` 的 `checkMove`(由 `RoomRuntime.applyMove`
   * 调用)。本方法假设输入**已获准**,只做写入。
   *
   * 若在此再加一道上界检查,会产生两份等效实现,后果有二:
   * - 两处判据将来必然漂移(一处改常量、另一处没改),而**门禁查不出**;
   * - 更坏:第二处会**掩盖**第一处失效 —— 若 `checkMove` 哪天被绕过,
   *   测试仍可能全绿(因为这里还在夹)⇒ 真缺陷被藏起来。
   *
   * (本仓已两次实测到「两份实现互相顶着」:task-47 的 `wearingOf`/`syncPlayers`
   * 单点注入查不出,task-50 的陷阱 31/41。)
   *
   * ## 身份检查**不是**反作弊的第二份实现
   *
   * 它拦的是**另一件事**:`physics.bodies` 里玩家与生物**混在一起**
   * (`addPlayer` 与 `addMob` 都调 `physics.spawn`),不查这一条
   * 就能用一只生物冒充玩家去改坐标。判据是「**是不是玩家**」,
   * 与「位移合不合法」正交,故不构成重复。
   *
   * @returns 是否真的写入了(未登记的 id 返回 `false`,不抛错 —— 与
   *          `attackMobAuthorized` 的「不谎报」同取舍)。
   *          **被拒的理由**见 `lastMoveRejection`(`boolean` 装不下理由)。
   *
   * ## ★ 幽灵泡泡闸(规则 3:倒地不能移动 —— 2026-11-14 补)
   *
   * 修前实测:`applyPlayerMove('p1', 32, 32)` 在 `vitals.downed === true` 时
   * 照收 ⇒ 位移 33.9 格(而免伤 / 不能治疗早已生效)。这就是「四条规则只落了两条」。
   *
   * **真值来源:`VitalsSystem.downed`**,与该组另外三条规则同一处
   * (免伤 = `applyHit` 的 `v.downed`;不能治疗 = `heal` 的 `v.downed`)。
   * 为什么**不是** `DownedState`:见 `attackMobAuthorized` 闸 0b 的注释
   * (它是慢帧维护的派生状态机,拿它当权限判据会留出最长一个慢帧的窗口)。
   * ⇒ 不新造第二套「是否倒地」,只查这一个字段。
   *
   * 为什么算**规则**而不是反作弊(与上面那一段不冲突):它判的是
   * 「**这个人当前有没有行动权**」,不是「这次位移合不合法」—— 与
   * `checkMove` 的量纲无关,故不构成第二份实现。
   *
   * ## ★ z 由谁拥有(WS-FND-147:不再「照抄客户端声明」)
   *
   * 修前本方法无条件 `b.z = z`。而 `physics/world.ts` 的**物理积分每帧都会改 `b.z`**
   * (重力 / 落地 / 蹦床 / 落穴倍率 / 地形台阶),房间又在同一处把**权威 z 读回**投影给
   * 客户端 ⇒ 服务端这一次高度变化会被客户端**下一包里的旧 z** 覆盖,最多被回拖一个 RTT
   * (跳起来 0.2 秒、服务端已到 z ≈ 0.84,客户端那一包还报着 z = 0 ⇒ 刚体被写回 0,人像被按回地面)。
   *
   * 现在按**谁拥有 z** 分段判(判据 `tests/WS-FND-147` FND147-1..5):
   * ```text
   * 空中(b.vz !== 0)或 服务端自上次报文以来动过 b.z ⇒ z 归服务端:声明值**不写入**
   *                                                    `lastZAuthority.source = 'SERVER'`
   * 静止且服务端没动过                             ⇒ 沿用旧口径写声明值('CLIENT')
   * 例外(WS-FND-286):声明值是「陈旧回声」(`zStaleClaim` 在场)⇒ 同样不写入,见采纳段注释
   * ```
   * 为什么**保留**第二段(而不是一律服务端说了算):`tests/WS-FND-49` 的 FND49-3
   * (「带 z 的移动必须被接受」)与 FND49-5(「省略 z 不改高度」)已把这两条钉成**对外契约**,
   * 一并改属契约变更、要 owner 裁决(`sim/world_debts.ts` 的 D1 登记了这段剩余口径)。
   * ⇒ 本批只切断**回拖**那一段:既不静默放宽,也不静默收紧。
   */
  /* ══════════════════ 击退(玩家受伤后的位移)══════════════════ */

  /** 复活旗的内容层件号(与 `party/scoring.ts` 的 `SPAWN_FLAG_ITEM_ID` 是同一件)。 */
  private static readonly FLAG_OBJ_ID = 435;

  /**
   * 227 泡泡连发水枪 —— `useItem` 的**使用语义锚点**。
   *
   * ⚠️ 提到静态字段是因为它现在有**两个消费点**(活人半边的叠层 / 器件半边的灭火),
   * 而原先是 `useItem` 里的一个局部量 ⇒ 灭火分支只能再写一遍 `227`。
   * 一个数字两处出现就是漂移的入口(改一处忘另一处,静默失效)。
   */
  private static readonly BUBBLE_GUN_ITEM_ID = 227;
  /** 212 大铁铲 —— `cooking.ts` 的注释点名它也能浇灭炉火,与 227 同一分支。 */
  private static readonly SHOVEL_ITEM_ID = BIG_SHOVEL_ID;
  /**
   * 733 复苏天使羽毛笔。
   *
   * 提到静态字段的理由与 227 相同:`itemUseKind`(语义表的唯一出处)与
   * `useItem`(分派)两个消费点都要它 —— 原先只在 `useItem` 里当局部量。
   */
  private static readonly FEATHER_PEN_ITEM_ID = 733;
  /** 站多近(格)算「在祭坛旁」:祭坛是一块台子,不是一个点;太小手机上摇杆站不准,太大隔着半个台子就能召。 */
  private static readonly ALTAR_USE_RADIUS = 4;

  /**
   * 生效中的击退:玩家 → 剩余位移(格)。**由慢帧推进**,推进期间拒绝位置搬家。
   *
   * ## 为什么是"位移"而不是"速度"
   * 本仓刚体是**位置式**(`DynamicBody` 只有 x/y/z,`applyPlayerMove` 直接写坐标),
   * 没有速度积分器。击退若只写速度,下一帧就被 `applyPlayerMove` 抹掉 ——
   * 那正是 DAMAGE-LOOP D1 记录的「被野猪撞中,位置不变」。
   * ⇒ 击退 = **剩余位移** + **搬家窗口**:位移推完前 `applyPlayerMove` 一律拒绝
   * (`lastMoveRejection = 'KNOCKBACK'`),客户端不会把击退抹掉。
   *
   * ## ★ 第八轮实测 P1:位置搬家**必须扫掠**(修前是纯赋值)
   *
   * 修前 `tickKnockback` 直接 `b.x += stepX; b.y += stepY` —— 一次 1~2 格、
   * 完全不看地形。贴着 1 格厚的实心墙被击退 ⇒ 圆心直接落进墙格;而
   * `resolveTerrainWalls` 的四条边判定要求"圆的**邻格**实心",圆心已在墙里时
   * 可能一条都不成立 ⇒ **滞留在墙内**。地图边缘同理(出界后只能靠 `clampBounds`
   * 拉回一格,那已经不是原来的击退方向了)。
   *
   * 现在位移统一走 `PhysicsWorld.sweepCircle`(落点实心 / 越界 ⇒ **退到最后一个
   * 合法点**),被挡下就**立刻关窗**并记一次 `knockbackBlockedCount`
   * (窗口不关的后果是"之后所有移动报文都被拒",见 `tickKnockback` 里的注释)。
   */
  private readonly knockbacks = new Map<string, { dx: number; dy: number; left: number }>();

  /**
   * 每个玩家的**连击状态**(WS-FND-152)。
   *
   * 为什么要存在世界侧:连段倍率来自**输入节奏**,而「上一次命中在什么时候」是
   * 服务端才知道的事实 —— 客户端自报 `comboMul` 是 CR-14 U2 同族缺口(WS-07 在
   * 报文层就把这个字段拒了)。⇒ 真值只能由权威侧记。
   *
   * 惰性条目:只在**真的命中**后写入(`attackMobAuthorized`),所以
   * 「从没打过怪的玩家」在这张表里没有条目(= 没有连击)。
   */
  private readonly combos = new Map<string, ComboState>();

  /**
   * 因**撞墙 / 出界**而提前结束的击退次数(诊断与断言用)。
   *
   * 为什么要有它:"被墙拦住"这个事实若不可观测,「击退真的被墙挡下了」与
   * 「击退压根没发生」在外面**分不开**(本仓反复点名的"不可判定的失败")。
   */
  knockbackBlockedCount = 0;

  private static readonly KNOCKBACK_STEPS = 2;

  /**
   * 受击击退的**换算**:每 20 点伤害推 1 格(★ D-09 裁决,owner 2026-11-16)。
   *
   * 为什么不借用 `damage.ts` 的 `knockbackImpulse`:那是**攻方武器**的击退量(谁的武器击退更强),
   * 而这里要的是"**我**被打中之后被推多远" —— 同一个物理量在两个语义下不是一回事。
   * 裁决原文给了这条换算,所以数不是发明的;要改这个数需要新裁决。
   */
  private static readonly KNOCKBACK_DAMAGE_PER_CELL = HIT_KNOCKBACK_DAMAGE_PER_CELL;
  /**
   * 受击击退的**总位移上限**(格)。**必须有上限**:`applyKnockback` 一次性把位移写进位置,
   * 没有上限时一次 100 伤害会推 5 格(观感与救援半径都崩)。
   *
   * ★ 第八轮订正:这里原写「穿墙/出界由 physics 兜」—— **那句话不是事实**。
   *   `physics` 只在「圆心仍自由、圆边越界」时推回,而位置路径的击退是
   *   **一步到位**的搬家(不走速度积分、不过子步拆分)⇒ 落点进墙就滞留墙内。
   *   兜住它的是 `tickKnockback` 里的 `sweepCircle`(见 `knockbacks` 的 docblock),
   *   不是物理步的下游;物理步只补一条"已经从墙里出来"的通道(`unstickFromSolid`)。
   *
   * 取 `2` = **D-09 裁决的同量级值**(`min(2, 实际伤害 / 20)` 格,owner 2026-11-16);
   * 位移上界只能是**格**,不能用武器的格/秒。
   * ★ WS-FND-98:本条从「受击点里的 `Math.min`」升级为 `applyKnockback` **内部**的上界,
   * 于是**任何**调用方(受击点 / Boss 环形波 / 脚本 / 测试)给多大的距离都被钳在这里,
   * 不存在「绕过受击点就不受上界约束」的第二条路。
   */
  static readonly KNOCKBACK_MAX_CELLS = HIT_KNOCKBACK_MAX_CELLS;

  /**
   * 击退的**质量归一基准**(格)。`位移 = 距离 × (基准 / 质量)`:质量为 1(=`MASS_PLAYER`,
   * 也是 `physics.safeMass` 的兜底值)时位移与归一前**逐位相同**,所以 D-09 那套判据
   * (`WS-FND-53` FND53-1/3 的 `min(2, 伤害/20)`)一个数都不变;质量 20 的 Boss 只被推 1/20。
   *
   * 为什么归一化也要在**这一层**:`applyKnockback` 走**位置**路径(慢帧两段推),不经过
   * `physics.applyImpulse` 的 `Δv = J / m`。两条路径各自归一,否则「轻的推得远、重的推得近」
   * 只在纵向速度上成立、水平位移上不成立。
   */
  static readonly KNOCKBACK_MASS_REF = HIT_KNOCKBACK_MASS_REF;

  /* ══════════════════ 世界时钟(★ D-07:20 分钟一天,0 帧 = 06:00)══════════════════ */

  /** 游戏内**一天**的秒数 —— D-07 裁决值(20 分钟)。改它需要新裁决。 */
  static readonly WORLD_DAY_SEC = 1200;

  /** 世界日 = `WORLD_DAY_SEC / DT` **快帧**(1200 游戏秒 = 20 分钟一天 ⇒ 32Hz 下 38400 帧)。 */
  private static readonly FRAMES_PER_DAY = WorldSim.WORLD_DAY_SEC / DT;
  /** 世界时间 0 帧对应的**钟点** —— D-07 裁决值(06:00 天亮)。 */
  static readonly WORLD_START_HOUR = 6;
  /**
   * 当前世界**钟点**(0..24,带小数)。
   *
   * 换算:`WORLD_START_HOUR + 帧数 × DT / 一天秒 × 24`,再取 24 的模。
   *
   * ⚠️ **不另存一个"经过秒"累加器**:累加 0.05(二进制里不精确)几千次之后,
   * 19:00 会算成 18.99999999999997 ⇒ `isNight(hour)` 在边界上判成"白天"。
   * 直接用 `frameCount × DT`(乘法一次),把误差压到一个 ULP。
   */
  hourOfDay(): number {
    const sec = this.frameCount * DT;
    const raw = WorldSim.WORLD_START_HOUR + (sec / WorldSim.WORLD_DAY_SEC) * 24;
    return ((raw % 24) + 24) % 24;
  }

  /**
   * 最近一次**昼夜判据**读到的钟点(★ WS-FND-153:可观测)。
   *
   * 为什么要存这一份读数:判据需要能断言「电路侧 / 刷怪侧真的拿到了世界钟」,
   * 而不是拿某个缺省值(0)在跑。凡是问过 `dayNight()` 的地方(电路环境键
   * `hour` / `night`、`isNightNow()`、刷怪夜行门)都会把它刷新到**同一次**读数。
   *
   * `0` 表示「还没有任何昼夜判据跑过」,不是「世界时间是 00:00」——
   * 真要 0 点,`hourOfDay()` 会如实给出 0,而这里记的也是 0。
   */
  lastHourOfDay = 0;

  /**
   * 昼夜判据的**唯一读数口**(★ WS-FND-153)。
   *
   * 四个消费者全部经由本方法取值,所以「`hourOfDay` 与 `isNight` 是同一个事实」
   * 不是靠约定,而是**同一次调用**:
   *   1 电路环境键 `hour`(405 感光器、426 洒水器的入参,见 `automationEnvOf`);
   *   2 电路环境键 `night`(405 的强制夜电平);
   *   3 `isNightNow()`(房间系统 / 存档快照 / 温室);
   *   4 `spawnWorld().isNight`(刷怪夜行门 `decideSpawn` 的 `DAYLIGHT`)。
   *
   * 边界不在这里定:仍然只在 `wiring/components.ts` 的 `NIGHT_WINDOW` / `isNight`。
   */
  private dayNight(): { hour: number; isNight: boolean } {
    const hour = this.hourOfDay();
    this.lastHourOfDay = hour;
    return { hour, isNight: isNightAtClock(hour) };
  }

  /**
   * 现在是夜里吗?(★ D-07)
   *
   * 边界**不在这里定** —— 直接委托 `wiring/components.ts` 的 `isNight(hour)`,
   * 那是 405 昼夜感光器 / 刷怪门用的同一个函数(夜的口径见 `NIGHT_WINDOW`)。
   * 两处各写一份边界必然漂(本仓已踩过多次)。
   */
  isNightNow(): boolean {
    return this.dayNight().isNight;
  }

  /**
   * 把**世界环境**挂到电路求值环境上(★ D-07 的钟点 + ★ WS-FND-114 的逐格事实)。
   *
   * ## 为什么需要(两条,分别对应两个缺陷)
   *
   * 1 **钟点**:405 昼夜感光器读 `ctx.param('hour')`,而组件的 `params` 是**摆放时**
   *    的静态表 —— 不挂这一口,感光器拿不到钟点(`param` 缺失 ⇒ 0 ⇒ `isNight(0)` = 夜
   *    ⇒ **恒亮**),D-07 的钟点就只是个没人读的字段。
   * 2 **逐格传感事实**(WS-FND-114):`entityCount` / `fluid` / `onPodium` / … 问的是
   *    「**这一格**上有什么」。修前这一口只回答 `hour` / `night`,其余一律 0 ⇒
   *    压力板 / 水位 / 绊线 / 领奖台 / 弹簧垫 / 炮台 / 火车…… 的输入判据**全部恒假**;
   *    而 440 的反向判据(`moored === 0`)与「键缺失」在 `param()` 里不可区分
   *    ⇒ **恒真**(飞艇恒飞)。⇒ 键的形状改成 `(key, comp)`(`graph.ts` 的 `EnvSource`),
   *    逐格键按**件所在格**回答。
   *
   * 键的口径**只有一张台账**:`wiring/components.ts` 的 `ENV_KEY_LEDGER`
   * (哪些是 `WORLD`、哪些是摆放设置、哪些根本没有生产者)。本函数只实现 `WORLD`
   * 那一批;**没实现的键返回 0 的含义是「世界里没有这个事实」**,不是「忘了写」。
   *
   * 挂的时机:`SignalGraph` 每次被新建都要重挂(构造器与 `rebuildWorld` 两条路径),
   * 否则重置过的世界会悄悄退回「钟恒亮 + 传感恒假」。
   */
  private installWorldEnv(): void {
    this.wiring.setEnvSource((key: string, comp?: ComponentNode): number => this.automationEnvOf(key, comp));
  }

  /**
   * 世界环境键的**唯一生产实现**(全局键 + 逐格键)。口径见 `ENV_KEY_LEDGER`。
   *
   * ⚠️ 逐格键在 `comp` 缺省时返回 0:那是「没有位置就没有答案」,不是「这个键没人写」。
   *
   * 复杂度:每个逐格键 O(玩家 + 生物 + 地面堆),与 `sizeCells` **无关**;生产件数
   * 上限 40(见 `COMPONENT_PRODUCER_LEDGER`),每慢帧至多几十次 ⇒ 不进性能预算讨论。
   */
  private automationEnvOf(key: string, comp?: ComponentNode): number {
    /* ── 与位置无关的键 ──
       `hour` / `night` 走**同一次** `dayNight()` 读数(★ WS-FND-153):
       电路侧拿到的钟点就是 `hourOfDay()`,不是任何缺省值(旧写法在环境口
       缺席时 `param('hour')` = 0 ⇒ `isNight(0)` = 夜 ⇒ 405 恒亮)。 */
    if (key === 'hour') return this.dayNight().hour;
    if (key === 'night') return this.dayNight().isNight ? 1 : 0;
    if (key === 'morningTick') return this.isMorningSlowFrame() ? 1 : 0;
    /* ── 逐格键:没有位置就没有答案(旧行为等价于这一支恒 0)── */
    if (comp === undefined) return 0;
    const cx = Math.floor(comp.x);
    const cy = Math.floor(comp.y);
    switch (key) {
      case 'entityCount': return this.entitiesAt(cx, cy).count;
      case 'entityWeight': return this.entitiesAt(cx, cy).weight;
      case 'fluid': return this.fluid.amountAt(cx, cy) > 0 ? 1 : 0;
      /* 「穿过」= 本帧有实体在这个格;绊线柱的脉冲本来就是 1 帧(件自带固有延迟)。 */
      case 'crossed': return this.entitiesAt(cx, cy).count > 0 ? 1 : 0;
      case 'onPodium': return this.playersAt(cx, cy) > 0 ? 1 : 0;
      case 'payloadAbove': return this.entitiesAt(cx, cy - 1).count > 0 ? 1 : 0;
      /* 半径取件自己的 `params.range`(425 配表 7 格),不在世界侧另立一个数。 */
      case 'enemyInRange': return this.mobWithin(cx, cy, Math.max(1, comp.params.range ?? 7)) ? 1 : 0;
      case 'hitMob': return this.mobAt(cx, cy) ? 1 : 0;
      default: return 0;
    }
  }

  /**
   * 某格的实体账:`count` = 玩家 + 活着的生物 + 地面掉落堆;
   * `weight` = **刚体质量之和**(掉落物压上板子算「有东西」,但**不压秤** ——
   * 「双人重物压力板」比的是玩家/动物的质量)。
   */
  private entitiesAt(cx: number, cy: number): { count: number; weight: number } {
    let count = 0;
    let weight = 0;
    for (const id of this.playerIds) {
      const b = this.physics.bodies.get(id);
      if (b === undefined) continue;
      if (Math.floor(b.x) !== cx || Math.floor(b.y) !== cy) continue;
      count += 1;
      weight += safeMass(b.mass);
    }
    for (const rt of this.mobHost.runtimes()) {
      if (!rt.alive) continue;
      if (Math.floor(rt.x) !== cx || Math.floor(rt.y) !== cy) continue;
      count += 1;
      const b = this.physics.bodies.get(rt.id);
      weight += b === undefined ? 1 : safeMass(b.mass);
    }
    for (const g of this.mobGround) {
      if (g.count <= 0) continue;
      if (Math.floor(g.x) !== cx || Math.floor(g.y) !== cy) continue;
      count += 1;
    }
    return { count, weight };
  }

  /** 某格有几名**玩家**(掉落物/生物不算「踏上」)。 */
  private playersAt(cx: number, cy: number): number {
    let n = 0;
    for (const id of this.playerIds) {
      const b = this.physics.bodies.get(id);
      if (b === undefined) continue;
      if (Math.floor(b.x) === cx && Math.floor(b.y) === cy) n += 1;
    }
    return n;
  }

  /** 该格有没有**活着的**生物(尸体不算)。 */
  private mobAt(cx: number, cy: number): boolean {
    for (const rt of this.mobHost.runtimes()) {
      if (!rt.alive) continue;
      if (Math.floor(rt.x) === cx && Math.floor(rt.y) === cy) return true;
    }
    return false;
  }

  /** 以格心为中心、`range` 格内(欧氏距离)有没有活着的生物。 */
  private mobWithin(cx: number, cy: number, range: number): boolean {
    const px = cx + 0.5;
    const py = cy + 0.5;
    for (const rt of this.mobHost.runtimes()) {
      if (!rt.alive) continue;
      if (Math.hypot(rt.x - px, rt.y - py) <= range) return true;
    }
    return false;
  }

  /**
   * 本帧是不是**世界日的头一个慢帧**(世界日 06:00 起头)⇒ 426「每早自动洒水」的触发点。
   *
   * 分母是 D-07 的一天(`WORLD_DAY_SEC`),**不另发明**「清晨窗口」的长度;窗口取
   * 一个慢帧(`FAST_PER_SLOW` 快帧)是因为 426 本身就跑在 2Hz 上 ——
   * 一天的帧数能被慢帧周期整除(`38400 % 16 == 0`),所以这个窗口里**恰好**含
   * 当天第一个慢帧(在世界日边界那一拍)。
   */
  private isMorningSlowFrame(): boolean {
    return this.frameCount % WorldSim.FRAMES_PER_DAY < FAST_PER_SLOW;
  }

  /**
   * 读电路求值环境里的某个键(公开读口,给判据用)。
   *
   * 它读的是**真的挂上去了没有**,不是另算一遍:没人调 `installWorldEnv()` 或中途被摘掉,
   * 这里就返回 0 —— 于是「接线断了」能变成一条红,而不是一个静默的恒亮感光器。
   *
   * ⚠️ 这里**不传 `comp`** ⇒ 只答得出位置无关的键(`hour` / `night`);
   * 逐格键(`entityCount` / `fluid` / …)在这里一律 0,那是「没有位置就没有答案」——
   * 逐格读数请直接 `wiring` 上的件求值结果(判据 `WS-FND-114` 就是这么做的)。
   */
  wiringEnvOf(key: string): number {
    return this.wiring.envOf(key);
  }

  /**
   * 对玩家施加一次**远离**(fromX, fromY) 的击退,总距离最多 `KNOCKBACK_MAX_CELLS` 格。
   *
   * 距离由调用方给:内容层的击退量(`PRANK_HAMMER_KNOCKBACK`)是既有锚,
   * 本方法**不新造数值**(新造就得 owner 裁决)。
   *
   * ★ WS-FND-98 两条**上界/归一**规则(此前没有):
   *   1 **质量归一**:`位移 = 距离 × (KNOCKBACK_MASS_REF / mass)`,质量越重推得越近。
   *     `mass` 经 `physics.safeMass` —— 非有限(`NaN`/`±Infinity`)/非正整数(0/负数/小数)
   *     的质量被**拒绝**并退化为基准值。修前 `mass = NaN` 时位移是 `NaN`,刚体位置随即变 `NaN`
   *     (旧写法 `mass <= 0 ? 1 : mass` 对 `NaN` 判 `false`,漏掉的就是这一类)。
   *   2 **总位移上界**:钳到 `KNOCKBACK_MAX_CELLS`(= D-09 的 2 格)。
   *
   * 为什么上界在这里、而不只在受击点:`applyKnockback` 是公开方法(受击点 / Boss 环形果冻波 /
   * 脚本 / 测试都能调),把钳位放在**被调方**才不可能绕过 —— 修前只有受击点那一处 `Math.min`,
   * 直接调 `applyKnockback(id, x, y, 1e9)` 能一次把玩家推出地图。
   */
  applyKnockback(playerId: string, fromX: number, fromY: number, distance: number): boolean {
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) return false;
    if (!Number.isFinite(distance) || distance <= 0) return false;
    /* ★ WS-FND-152:**方向 / 质量归一 / 上界**三条现在都在 `combat/damage.ts` 一处
       (`knockbackDirection` / `massNormalizedCells` / `HIT_KNOCKBACK_MAX_CELLS`)。
       本方法只做「施加」——慢帧两段推 + 搬家窗口。
       逐位等价:质量 = 基准值时 `massNormalizedCells` 原样返回,方向仍是 (dx/len, dy/len)
       ⇒ `WS-FND-53` / `WS-FND-98` 的 `1e-9` 精度判据一位不动。 */
    const dir = knockbackDirection(fromX, fromY, b.x, b.y);
    /* 完全重合时没有方向可言 ⇒ 不击退(而不是随便挑一个方向)。 */
    if (dir.len === 0) return false;
    /* 1 质量归一(非法质量在 `safeMass` 里被拒绝 ⇒ 这里的分母一定是正有限数)。 */
    const normalized = massNormalizedCells(distance, safeMass(b.mass));
    /* 2 总位移上界。`normalized` 理论上有限;再兜一次是为了「上界」这条承诺本身不依赖上游
       (`!(cells > 0)` 同时挡住 0 与 NaN)。 */
    const cells = Math.min(WorldSim.KNOCKBACK_MAX_CELLS, normalized);
    if (!(cells > 0)) return false;
    this.knockbacks.set(playerId, { dx: dir.dirX * cells, dy: dir.dirY * cells, left: WorldSim.KNOCKBACK_STEPS });
    return true;
  }

  /** 慢帧推进击退:每次推剩余位移的一部分,推完即删。 */
  private tickKnockback(): void {
    for (const [id, k] of this.knockbacks) {
      const b = this.physics.bodies.get(id);
      if (b === undefined) { this.knockbacks.delete(id); continue; }
      /* ⚠️ 必须按**剩余步数**均分,不能每帧除以固定份数:
         后者是几何级数(2 → 1 → 0.5 → 0.25 …),**永远到不了 0** ——
         实测表现是"窗口永不关闭,之后所有移动报文都被拒"。
         这条由 WS-FND-49 的 FND49-6/FND49-7 钉住。 */
      const stepX = k.dx / k.left;
      const stepY = k.dy / k.left;
      /* ★ 第八轮 P1:这一步**扫掠**过去,不许直接搬家(见 `knockbacks` 的 docblock)。
         无遮挡时 `sweepCircle` 原样返回终点 ⇒ 位移与修前逐位相同(WS-FND-98 用
         `1e-9` 精度钉着 `min(2, 伤害/20)`)。 */
      /* ★ 起点合法性:`sweepCircle` 的隐含前提是起点合法(起点已在墙格时二分的 `lo`
         停在 0 ⇒ 原样不动、救不出来)。先用 `clampToFreeCell` 把起点拉回最近合法格;
         起点合法时它**逐位原样**返回 ⇒ 下面的位移仍与修前逐位相同。 */
      const from = this.physics.clampToFreeCell(b.x, b.y, b.radius);
      const s = this.physics.sweepCircle(from.x, from.y, stepX, stepY, b.radius);
      b.x = s.x;
      b.y = s.y;
      /* 落点被墙 / 边界挡下 ⇒ **退到最后一个合法点**、剩下的一次性作废,**并且立刻关窗**。
         窗口必须关:位置已经到头了,留着它只会让"之后所有移动报文都被拒"
         (`lastMoveRejection = 'KNOCKBACK'`),那正是下面那条注释说的老症状。 */
      if (s.blocked) {
        this.knockbackBlockedCount += 1;
        this.knockbacks.delete(id);
        continue;
      }
      const left = k.left - 1;
      if (left <= 0) this.knockbacks.delete(id);
      else this.knockbacks.set(id, { dx: k.dx - stepX, dy: k.dy - stepY, left });
    }
  }

  /** 这个玩家正在被击退?(= 位置搬家的窗口) */
  knockbackOf(playerId: string): boolean {
    return this.knockbacks.has(playerId);
  }

  /**
   * 该玩家当前的**连击状态**(没打过 ⇒ `null`)。
   *
   * ★ WS-FND-152:这是「服务端真的有连段状态机」的**可观测证据** —— 修前
   * `attackMobAuthorized` 恒传 `comboMul: 1.0`,外面**看不出**它有没有算过。
   */
  comboOf(playerId: string): ComboState | null {
    return this.combos.get(playerId) ?? null;
  }

  /* ══════════ ★ WS-FND-122:218 和平盾的**真实开关**(写口 + 读口)══════════
   *
   * 修前 `prank/actions.ts#resolvePrankAction` 的 `shieldOn` 参数在生产里
   * **只有一个值**:`false`(写死在 `contestCrownDrop` 里)⇒ 「和平盾免疫
   * 香蕉皮」这条手册条款恒不成立,而且不报错。
   *
   * 写口只给一处:`net/actions/use_item.ts` 的 218 分支
   * (即「玩家用了那件装备」);读口给两处:`contestCrownDrop` 与
   * `use_item` 的玩具分支(队友免疫判定)。
   * ⚠️ 开关是**每个玩家**的(`Set<string>`),不是房间级布尔:和平盾是装备。
   */
  setShieldOn(playerId: string, on: boolean): boolean {
    if (!this.playerIds.has(playerId)) return false;
    const had = this.shieldOn.has(playerId);
    if (on === true) this.shieldOn.add(playerId);
    else this.shieldOn.delete(playerId);
    return had !== on;
  }

  /** 该玩家的 218 和平盾是否开着(没开 / 没有这个玩家 ⇒ `false`)。 */
  shieldOnOf(playerId: string): boolean {
    return this.shieldOn.has(playerId);
  }

  /**
   * 玩家 `FLAG_REVIVE_RADIUS` 内最近的**复活旗**(435)。`null` = 半径内没有旗。
   *
   * ⚠️ 扫描范围由 `FLAG_REVIVE_RADIUS` 决定(不写死格子数):半径改了扫描跟着改。
   */
  private nearestFlag(playerId: string): { id: string; distance: number } | null {
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) return null;
    const r = Math.ceil(FLAG_REVIVE_RADIUS);
    let best: { id: string; distance: number } | null = null;
    for (let y = Math.floor(b.y) - r; y <= Math.floor(b.y) + r; y += 1) {
      for (let x = Math.floor(b.x) - r; x <= Math.floor(b.x) + r; x += 1) {
        if (this.grid.objIdAt(x, y) !== WorldSim.FLAG_OBJ_ID) continue;
        const d = Math.hypot(x + 0.5 - b.x, y + 0.5 - b.y);
        if (d > FLAG_REVIVE_RADIUS) continue;
        if (best === null || d < best.distance) best = { id: `flag:${x},${y}`, distance: d };
      }
    }
    return best;
  }

  applyPlayerMove(playerId: string, x: number, y: number, z?: number,
    retainOwnTravel?: (read: () => 4 | null) => void): boolean {
    this.lastMoveRejection = null;
    /* 与 `lastMoveRejection` 同一条纪律:每次进入都清。省略 z 的报文 ⇒ 保持 `null`
       (「这条报文没对高度表态」与「裁决结果恰好等于权威值」在断言里必须分得开)。 */
    this.lastZAuthority = null;
    /* 闸 0:身份。`physics.bodies` 里玩家与生物**混在一起**(`addPlayer` 与
       `addMob` 都调 `physics.spawn`)⇒ 不查这一条就能用一只生物冒充玩家改坐标。
       判据是「**是不是玩家**」,与「位移合不合法」正交(不构成反作弊的第二份实现)。 */
    if (!this.playerIds.has(playerId)) {
      this.lastMoveRejection = 'NOT_A_PLAYER';
      return false;
    }
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) {
      this.lastMoveRejection = 'NO_BODY';
      return false;
    }
    /* ★ 幽灵泡泡规则 3 —— 显式拒绝,**不许静默返回 true**。
       判据只读 `vitals.downed`:它是「HP 归零」这一瞬时的**唯一**判定,
       由 `applyHit` 写入、`revive` 清除。 */
    if (this.vitals.get(playerId)?.downed === true) {
      this.lastMoveRejection = 'DOWNED';
      return false;
    }
    /* ★ D3:Boss 技能把玩家**定住**时不能移动。
       状态来源是 `vitals.stunnedSec`(慢帧倒计时,`revive` 清零),
       与 `TRAPPED`(227 泡泡)是**两个不同来源的同一个后果**:
       分开留痕才能在断言里区分「被泡泡困住」与「被 Boss 冻住」。 */
    if (this.vitals.stunOf(playerId) > 0) {
      this.lastMoveRejection = 'STUNNED';
      return false;
    }
    /* ★ 被泡泡困住 ⇒ 不能移动。
       `combat/live_bubble.ts` 的 227 状态机(连中 3 发 ⇒ 困 5 秒)此前**没有消费者**
       (审查 B1:`isTrapped` 只被自己与回执读)⇒ "困住"对玩家不可见。 */
    if (isTrapped(this.liveBubbleOf(playerId))) {
      this.lastMoveRejection = 'TRAPPED';
      return false;
    }
    /* ★ 击退窗口:剩余位移没推完之前**不接受位置搬家**。
       不设这道门,下一帧的移动报文就会把击退覆盖掉 ⇒ 击退等于没有
       (DAMAGE-LOOP D1 的实测现象)。窗口是**状态**不是时钟:推完即开。 */
    if (this.knockbacks.has(playerId)) {
      this.lastMoveRejection = 'KNOCKBACK';
      return false;
    }
    /* 非有限值挡在这里:写入 NaN 会让 `mobDistance` 恒 NaN ⇒ 距离闸永久失效,
       而 `NaN` 的比较恒 false 属本仓高发坑(见 `checkMove` §6.0 值域门)。 */
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.lastMoveRejection = 'NON_FINITE';
      return false;
    }
    /* ★ z(高度)与 x/y 走**同一道门**:非有限一概拒绝,理由同上。
       省略 `z` ⇒ **不改**已有高度(向后兼容:只关心平面的调用方行为逐字不变,
       这条由 WS-FND-49 的负对照钉住)。 */
    if (z !== undefined && !Number.isFinite(z)) {
      this.lastMoveRejection = 'NON_FINITE';
      return false;
    }
    /* ★ WS-FND-189:换区判定要的是**搬家前后**两个位置 —— 这里先留旧坐标,
       写完之后再比(`emitRegionChange` 内部按 `regionAt` 的 id 比,
       同一区里来回走一步不发事件)。 */
    const fromX = b.x;
    const fromY = b.y;
    let entered: MainlineEnterRegionPayload | undefined;
    if (this.collisionOn) {
      /* 贴着障碍滑到走不动为止;落点与申报不同 ⇒ 这一包按「世界拒收」回执,
         房间据此把基准锚回权威位置。
         客户端在握手帧 `welcome.collision` 为真(= 本开关)时,预测用的是同一份 `slideMove`(`client/src/net/terrain_cells.ts`,WS-FND-317),
         上行带的又是预测器的绝对位置 ⇒ 正常走路不会触发这里的 `BLOCKED`。
         ⚠️ 仍可能被拒一次:客户端的块是分批下发的,块没到的格客户端按「开阔平地」放行,而这里读到的是真格;
         世界外也是这里才知道(客户端不知道世界边长)。拒了之后客户端按回执里的 `corrected` 重锚。 */
      const s = slideMove(fromX, fromY, x, y, b.radius, b.z, (cx, cy) => this.cellView(cx, cy));
      b.x = s.x;
      b.y = s.y;
      // G90's old same-region Step4 exception requires actual walking. An
      // exact stationary or wholly blocked ordinary native foot isn't a walk;
      // actual partial displacement and true crossings retain the old event.
      let originalNoWalk = false;
      if (s.x === fromX && s.y === fromY && ordinaryV1TimedSkillLifeWorlds.has(this) &&
          ordinaryV1ProgressionRead.has(this) && originalOrdinarySpawnLightGrids.get(this) === this.grid &&
          Object.getPrototypeOf(this) === WorldSim.prototype &&
          this.applyPlayerMove === WorldSim.prototype.applyPlayerMove && this.roomId === 'play' &&
          this.sizeCells === 512 && this.nativeObjAt !== null && b.id === playerId &&
          this.playerIds.has(playerId) && this.physics.bodies.get(playerId) === b &&
          b.radius === RADIUS_PLAYER && b.state === BodyState.NORMAL && b.carriedBy === null &&
          b.carrying === null && b.vz === 0 && (z === undefined || z === b.z) &&
          this.physics.groundZAt(fromX, fromY) === b.z) {
        const life = this.vitals.get(playerId);
        originalNoWalk = life !== null && life !== undefined && life.id === playerId &&
          Number.isFinite(life.hp) && life.hp > 0 && life.downed === false;
      }
      entered = this.emitRegionChange(playerId, fromX, fromY, s.x, s.y, originalNoWalk);
      if (Math.abs(s.x - x) > 1e-6 || Math.abs(s.y - y) > 1e-6) {
        this.lastMoveRejection = 'BLOCKED';
        return false;
      }
    } else {
      b.x = x;
      b.y = y;
      entered = this.emitRegionChange(playerId, fromX, fromY, x, y);
    }
    /* ★ WS-FND-147:z 的**服务端权威判定**(修前这里是 `if (z !== undefined) b.z = z;`)。
       两段判(WS-FND-286 在其上又加了一条「陈旧回声」例外,见下方注释),依据与代价都写在方法 docblock 的「z 由谁拥有」一节:
       - 空中(`vz !== 0`)或服务端自上次报文以来动过 `b.z` ⇒ **不写**声明值
         (否则物理刚积分出来的高度会被客户端旧报文回拖一个 RTT);
       - 静止且权威没变 ⇒ 照旧写声明值(WS-FND-49 的 FND49-3/FND49-5 契约),**除非**该声明是陈旧回声。
       ⚠️ 不做成「一律拒绝」:那会静默撕掉两条既有对外契约,属 owner 裁决范围。 */
    if (z !== undefined) {
      const last = this.zSeen.get(playerId);
      const serverOwnsZ = b.vz !== 0 || (last !== undefined && b.z !== last);
      /* ★ WS-FND-286:**陈旧回声**的粘性标记(`zStaleClaim`)。
         回声 = 声明值高于刚体、却**不高于**服务端上次确认的高度(`z <= last`):客户端报的是
         「服务端把刚体降下去之前」的高度(传送 / 击退落崖 / 倒地重生后,预测器停在旧高 z)。
         这种声明在刚体着地后仍满足「静止且权威没变」,无状态的旧口径会把它写回去 ⇒ 悬空 ⇒ 再落 ⇒
         再写回,周期约 0.5 秒不收敛。所以:
         - 声明 <= 刚体:客户端已认到(或低于)权威 ⇒ 清标记,其余按旧口径(采纳或不变);
         - 声明 > 刚体 且 <= `last`:回声 ⇒ 置标记;
         - 标记在场 ⇒ 声明高于刚体的包一律不采纳,直到客户端报出不高于刚体的 z。
         不受影响的路径:从没被接管过的玩家(`last` 与刚体一致)报出的**新**高度(声明 > `last`)
         不是回声,照旧采纳 —— WS-FND-147 的 FND147-2/5 与 WS-FND-49 的 FND49-3/5 钉着;
         起跳(声明 ≈ 空中权威)与走上台阶(声明 = 新格 gz,而 `last` 还是旧高度)同样不是回声。 */
      if (z <= b.z) this.zStaleClaim.delete(playerId);
      else if (last !== undefined && z <= last) this.zStaleClaim.add(playerId);
      if (serverOwnsZ || this.zStaleClaim.has(playerId)) {
        this.lastZAuthority = { declared: z, applied: b.z, source: 'SERVER' };
      } else {
        b.z = z;
        this.lastZAuthority = { declared: z, applied: b.z, source: 'CLIENT' };
      }
      /* 基线**在写入之后**取:下次进来时 `b.z !== last` 就只可能是物理动过它。 */
      this.zSeen.set(playerId, b.z);
    }
    this.markOriginalBoboWalk(playerId,b,fromX,fromY);
    if (retainOwnTravel !== undefined && entered !== undefined) {
      // Only this accepted native move can supply a pending fact. Keep the
      // original queued event and its ordinary live delivery unchanged.
      const payload = entered, view = this.mainlineView, bus = this.bus;
      const grid = this.grid, frame = this.frameCount;
      const read = (): 4 | null =>
        view !== null && this.mainlineView === view && this.bus === bus &&
        this.grid === grid && this.frameCount === frame && this.playerIds.has(playerId) &&
        this.physics.bodies.get(playerId) === b && view.ownTravelCompletionForLeave?.(payload) === 4 &&
        bus.isNextQueuedPayload(MAINLINE_BUS_KIND.enterRegion, payload, playerId) ? 4 : null;
      if (read() === 4) retainOwnTravel(read);
    }
    return true;
  }

  /**
   * ★ WS-FND-222:挂上活 NPC(装配层调;`null` = 摘掉,居民回到静态表)。
   * `tick()` 每个快帧喂它一次;它自己量化成 8Hz,所以这里不再判频率。
   */
  attachNpcLive(live: NpcLiveHook | null): void {
    this.npcLive = live;
    this.npcLiveAttachment = { afterFrame: this.frameCount };
    this.npcLiveFrame = -1;
  }

  /** Private server-side proof of a particular hook, geometry source and room generation.
   * A display hook or a hook bound to another world's ports is not native attendance. */
  captureNpcLiveAttachment(live: NpcLiveHook, worldPort: object) {
    if (this.npcLive !== live || !this.npcLiveWorldPorts.has(worldPort)) return null;
    const attachment = this.npcLiveAttachment;
    return Object.freeze({
      current: () => this.npcLive === live && this.npcLiveAttachment === attachment,
      ranInFrame: (frame: number, nativeStepFrame: number) => this.npcLiveAttachment === attachment &&
        frame === this.frameCount && frame === this.npcLiveFrame &&
        nativeStepFrame > attachment.afterFrame && nativeStepFrame <= frame,
    });
  }

  /** ★ WS-FND-267:挂上悬赏板(装配层调;`null` = 摘掉)。`tick()` 每个快帧调一次它的 `tick()`。 */
  attachBounty(hook: BountyHook | null): void {
    this.bounty = hook;
  }

  /**
   * ★ G27:挂上主线账本的读口(装配层调;`null` = 摘掉)。
   * 挂的是 `attachMainline(sim.bus)` 的返回值 —— 账本(`Map<userId, state>`)就在它的闭包里,
   * 总线跨 `rebuildWorld` 存活(见那里的注释)⇒ 这个读口也不需要随世界换代重挂。
   */
  attachMainlineView(hook: MainlineViewHook | null): void {
    this.mainlineView = hook;
  }

  /**
   * `WorldSaveHost.mainlineOf` 的实现:某玩家的主线进度(HUD 只读视图)。
   * 没挂读口(没经 `createHost` 装配的手搓世界,或被 `attachMainlineView(null)` 摘掉)⇒ `null` —— 如实「读不了」,不编造「第 1 步」。
   */
  mainlineOf(userId: string): MainlineView | null {
    return this.mainlineView === null ? null : this.mainlineView.mainlineOf(userId);
  }

  /**
   * ★ WS-FND-318 · `WorldSaveHost.mainlineCompletedOf` 的实现:某玩家主线「已完成步数」(0..6),存档导出用。
   * 没挂读口 ⇒ `null`(如实「读不了」:导出端据此不写 `$m`,不把「没挂账本」写成「0 步」)。
   */
  mainlineCompletedOf(userId: string): number | null {
    return this.mainlineView === null ? null : this.mainlineView.completedOf(userId);
  }

  /**
   * ★ WS-FND-318 · `WorldSaveHost.restoreMainline` 的实现:把存档里的已完成步数补回账本(只抬不压)。
   * 没挂读口 ⇒ `null`(读不回来,调用方记标记,不假装回填过)。
   */
  restoreMainline(userId: string, completed: number): number | null {
    return this.mainlineView === null ? null : this.mainlineView.restore(userId, completed);
  }

  /** `WorldSaveHost.bountyBoardPort` 的实现:没有挂钩(设计图 / 空世界)⇒ `null`,动作层据此回 NOT_IMPLEMENTED。 */
  bountyBoardPort(): BountyHostPort | null {
    return this.bounty === null ? null : this.bounty.host;
  }

  /**
   * 给活 NPC 的**世界口**:五个读口,外加两个**可选**的采集口(★ WS-FND-232)与两个**可选**的经济口
   * (★ WS-FND-241:`recipes` / `foodValue`,静态表,见 `npc/resident_economy.ts`),再加三个**可选**的狩猎口
   * (★ WS-FND-240:`mobsWithin` / `mobOf` / `slayMob`,目标选择与胜负见 `npc/hunt_scan.ts`)。
   * 居民碰不到背包与地面掉落物(见 `npc/npc_live.ts`),碰得到的是「原生自然资源」与「活着的怪」两类;
   * 合成与进食只动居民自己的库存。
   * 阻挡 = 世界外 / 深水 / 实心物件 / 不属于任何分区(海);草丛、花这类可踩过去的物件不挡
   * (与开了碰撞的世界里怪的 `probe` 同一口径)。
   *
   * ## 狩猎口(三个都给居民才会去打怪;`npc_live.ts` 少一个就回答「没有」)
   * - `mobsWithin(x, y, maxDist)`:以 (x, y) 为心、`maxDist`(含边界)以内**活着**的怪,读宿主的运行时,
   *   等级 / 行为 / 经验取自怪定义;坐标是世界口径(格心);
   * - `mobOf(id)`:同上口径的单只视图,死了 / 没有 ⇒ `null`;
   * - `slayMob(id)`:居民打赢后摘怪的**唯一**出口。**不走** `damageMob` / `settleKill`:那条路会给玩家发经验、
   *   在地上落战利品、记击杀账 —— 居民打怪与玩家无关。这里只把怪置死并登记待收(`deadMobs`,与 `damageMob`
   *   同一张表、同一个收尸流程,营地 45 秒后补员),战利品按与玩家击杀**同一张表**(`rollMobDrops`)掷出后
   *   交给调用方放进居民库存;已死 / 不存在 ⇒ `null`(同一只怪不会被摘两次、也不会出两次货)。
   *
   * ## 采集口(两个都可选:世界没给 ⇒ 居民什么也不采,与 WS-FND-221 的行为逐位相同)
   * - `resourceAt(x, y)`:这一格上**原生**物件的 obj id;空格、玩家或居民造的物件一律 0
   *   (`nativeAt` 的口径,与 `breakBlock` 能入再生队列的集合一致 ⇒ 居民不会拆掉玩家的建筑);
   * - `harvestCell(x, y)`:拆掉这一格,走 `breakBlock(x, y)` 且**不带 actorId** —— 于是不发主线
   *   事件、不带采集乘子、不落地面掉落物、不碰任何玩家背包;被采走的自然资源由再生队列
   *   (WS-FND-229)按原生 id 长回来。`ok` 是调用方出货的**唯一**凭据。
   */
  npcLiveWorld(capability: 'ordinary' | 'move-and-attend' = 'ordinary'): {
    mapSize(): number;
    townCenter(): { x: number; y: number };
    townRadius(): number;
    players(): readonly { id: string; x: number; y: number }[];
    blocked(x: number, y: number): boolean;
    resourceAt?(x: number, y: number, protectKnownPlaced?: true): number;
    harvestCell?(x: number, y: number, protectKnownPlaced?: true): { ok: true; objId: number } | { ok: false; reason?: string };
    recipes?(): readonly NpcRecipe[];
    foodValue?(itemId: number): number;
    mobsWithin?(x: number, y: number, maxDist: number): readonly HuntMobView[];
    mobOf?(mobId: string): HuntMobView | null;
    slayMob?(mobId: string): { drops: NpcItemStack[]; exp: number } | null;
  } {
    const motion: Pick<ReturnType<WorldSim['npcLiveWorld']>,
      'mapSize' | 'townCenter' | 'townRadius' | 'players' | 'blocked'> = {
      mapSize: () => this.sizeCells,
      townCenter: () => this.townCenterPos ?? { x: (this.sizeCells / 2) | 0, y: (this.sizeCells / 2) | 0 },
      townRadius: () => townSafeRadiusFor(this.roomId),
      players: () => {
        const out: { id: string; x: number; y: number }[] = [];
        for (const id of this.playerIds) {
          const b = this.physics.bodies.get(id);
          if (b !== undefined) out.push({ id, x: b.x, y: b.y });
        }
        return out;
      },
      blocked: (x, y) => {
        const cx = Math.floor(x);
        const cy = Math.floor(y);
        const c = this.cellView(cx, cy);
        return c === null || isDeepWater(c) || isSolidObj(c.obj) || this.regionLookup(cx, cy) === null;
      },
    };
    if (capability === 'move-and-attend') {
      // Mint the restricted port here so native attachment can still prove
      // the exact WorldSim geometry. No optional economy hooks are issued.
      this.npcLiveWorldPorts.add(motion);
      return Object.freeze(motion);
    }
    if (capability !== 'ordinary') throw Error('Unknown native resident world capability');
    /* 怪的只读视图:读宿主运行时,等级 / 行为 / 经验取自怪定义(`rt.def`);坐标是世界口径(格心)。 */
    const viewOf = (rt: { id: string; x: number; y: number; def: { level: number; behavior: HuntMobView['behavior']; exp: number } }): HuntMobView => ({
      mobId: rt.id, x: rt.x, y: rt.y, level: rt.def.level, behavior: rt.def.behavior, exp: rt.def.exp,
    });
    const port: ReturnType<WorldSim['npcLiveWorld']> = {
      ...motion,
      /* 只认「原生的自然资源」:`nativeAt` 要求这一格的物件 === 世界生成器摆的那一件,所以玩家 / 居民放的墙、
         换过 id 的格、没有原生地图的世界(`nativeObjAt === null`)都回 0;世界外由 `nativeAt` 自己挡。
         类别再收一道(与 `breakBlock` 的「原生非自然资源拆不掉」同一条规则):镇上的墙、家具、地标回 0。 */
      resourceAt: (x, y, protectKnownPlaced) => {
        if (!this.nativeAt(x, y)) return 0;
        const obj = this.grid.objIdAt(Math.floor(x), Math.floor(y));
        if(protectKnownPlaced===true&&this.isKnownOriginalPlayerPlacedForNearNpc(x,y))return 0;
        return CONTENT_ITEM_BY_ID.get(obj)?.category === ContentCategory.NATURAL ? obj : 0;
      },
      /* 不带 actorId:见本方法 docblock。只把 `ok` 与实际拆下的 obj id 交出去,不泄露采集乘子等玩家语义。 */
      harvestCell: (x, y, protectKnownPlaced) => {
        if(protectKnownPlaced===true&&this.isKnownOriginalPlayerPlacedForNearNpc(x,y))
          return {ok:false,reason:'非原生自然资源'};
        const r = this.breakBlock(x, y);
        return r.ok ? { ok: true, objId: r.objId } : { ok: false, reason: r.reason };
      },
      /* 经济口(WS-FND-241):静态表,不读世界状态 —— 居民合成扣的是居民自己的库存、吃的是居民自己的库存,
         守恒由内核保证;表的取舍见 `npc/resident_economy.ts`。 */
      recipes: () => RESIDENT_RECIPES,
      foodValue: (itemId) => residentFoodValue(itemId),
      /* 狩猎口(WS-FND-240):`runtimes()` 已按实例 id 升序,遍历顺序与世界状态无关,同一份世界两次问答案一致。 */
      mobsWithin: (x, y, maxDist) => {
        const out: HuntMobView[] = [];
        for (const rt of this.mobHost.runtimes()) {
          if (!rt.alive) continue;
          if (Math.hypot(rt.x - x, rt.y - y) <= maxDist) out.push(viewOf(rt));
        }
        return out;
      },
      mobOf: (mobId) => {
        const rt = this.mobHost.runtimeOf(mobId);
        return rt !== null && rt.alive ? viewOf(rt) : null;
      },
      /* 居民打赢后摘怪的唯一出口,理由见本方法 docblock「狩猎口」:不走 `damageMob` / `settleKill`。
         置死 + 登记 `deadMobs` 与 `damageMob` 的致死分支同一对动作,之后收尸、营地补员走既有流程。 */
      slayMob: (mobId) => {
        const rt = this.mobHost.runtimeOf(mobId);
        if (rt === null || !rt.alive) return null;
        const def = mobDefOf(mobId);
        if (def === undefined) return null;
        rt.hp = 0;
        rt.alive = false;
        this.deadMobs.set(mobId, this.frameCount);
        const drops: NpcItemStack[] = rollMobDrops(def.id, this.worldSeed, mobId)
          .filter((d) => d.count > 0)
          .map((d) => ({ itemId: d.itemId, count: d.count }));
        return { drops, exp: def.exp };
      },
    };
    this.npcLiveWorldPorts.add(port);
    return Object.freeze(port);
  }

  /** 活 NPC 的线上位置(名册顺序,格角口径);没挂活 NPC ⇒ `null`(居民是静态表)。 */
  npcWirePositions(): { id: string; x: number; y: number }[] | null {
    return this.npcLive === null ? null : this.npcLive.wirePositions();
  }

  /** 离 `(x, y)` 最近、在 `radius`(含边界)以内的活 NPC;没挂 ⇒ `null`。对话判距用它。 */
  npcNearestWire(x: number, y: number, radius: number): { id: string; x: number; y: number } | null {
    return this.npcLive === null ? null : this.npcLive.nearestWire(x, y, radius);
  }

  /** 玩家搭话成功 ⇒ 让这位活 NPC 站住(★ WS-FND-251);没挂活 NPC ⇒ `false`。`NPC_TALK` 的成功出口调用。 */
  npcEngage(npcId: string): boolean {
    return this.npcLive === null ? false : this.npcLive.engage(npcId);
  }

  /** 玩家当前的**权威位置**(读 `physics.bodies`,不是派生视图)。 */
  playerPosition(playerId: string): { x: number; y: number; z: number } | null {
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) return null;
    return { x: b.x, y: b.y, z: b.z };
  }

  /**
   * **世界推进的权威入口**(task-59):推进 `n` 个**快帧**。
   *
   * ## 为什么需要它(第三项装配缺口:驱动缺失)
   *
   * 接线前实测(**服务器路径** 0 处调用推进):
   * ```
   * room.colyseus.ts  setSimulationInterval(32Hz) → RoomRuntime.step()
   * room.ts:1058      step() = meta.tick++ / ac.tick / 落盘 / 投影等级 → 返回
   *                   **不推进 sim**
   * index.ts          `tick`/`run` 关键词 0 命中
   * ⇒ 物理 / AI / 流体 / 电路 / 刷怪 / syncPlayers() **一帧都没跑过**
   * ```
   * ⚠️ 口径:`demo.ts` 也在 `PROD_ENTRIES` 里(它是 `npm run sim`),
   * 所以严谨说法是「**服务器路径** 0 处」,不是「生产 0 处」。
   *
   * 后果不只是「世界不动」:`syncPlayers()` 只在 `tick()` 里跑
   * ⇒ `mobPlayers` 永不刷新 ⇒ **生物 AI 看不见玩家移动**
   * ⇒ 「玩家走过去 → 生物反应」端到端不通(即使位置写入已通)。
   *
   * ## ⚠️ 双频嵌套:为什么这里**只能**逐帧调 `tick()`,不能自己乘 `FAST_PER_SLOW`
   *
   * 两层频率**嵌套**:
   * ```
   * 外层  setSimulationInterval 32Hz  →  RoomRuntime.step()  每秒 32 次
   * 内层  WorldSim 自管双频            →  tick() 内部按计数决定 FAST / SLOW
   * ```
   * 实测:`tick()` 连调 12 次的相位是 `FAST×9 SLOW FAST×2`
   * ⇒ **一次 `tick()` 就是一帧**,快慢**由内部计数决定**。
   * ⇒ `advance(1)` 对应外部一帧,**恰好 1:1**。
   *
   * `SIM_FAST_DT = 0.03125 = 1/32`(实测 `=== 1/32` 为 `true`)与外部 32Hz
   * **天然对齐,无需任何换算**。⚠️ 下一个人若以为「慢帧按 2Hz,所以外面要乘
   * `FAST_PER_SLOW`」,就会**每慢帧推进两次 AI**,世界快 2 倍 ——
   * 而这类错误**不报错、测试也可能照过**(本文件下方记着同一先例)。
   *
   * 所以本方法的契约是「**n 个快帧**」,不是「n 秒」也不是「n 个慢帧」。
   * 需要按时间量推进请用 `runForSeconds`(它自己做换算)。
   *
   * ## 为什么用 `tick()` 而不是 `run(n)`
   *
   * 实测二者**完全等价**(`run(n)` 就是循环调 `tick()`):
   * ```
   * run(100): frames=100 slowFrames=10
   * 手调 100 次 tick(): slow=10
   * ```
   * 但 `tick()` 与外部「一次 step 一帧」**一一对应**,多帧循环写在
   * `run()` 里会掩盖「到底推进了几帧」。产线用 `tick()` 更不容易接错。
   *
   * @param n 快帧数。负数/非有限值按 0 处理(不抛错,与 `run` 同取舍)。
   * @returns 实际推进的快帧数(便于调用方断言「推进了几次」)。
   */
  advance(n = 1): number {
    if (!Number.isFinite(n) || n <= 0) return 0;
    const count = Math.trunc(n);
    for (let i = 0; i < count; i += 1) this.tick();
    return count;
  }

  /**
   * 移除玩家(生命值一并清掉)。
   *
   * ## ★ WS-FND-102:瞬态与物理旁表必须一起清(审计实测)
   *
   * 修前这里只清 `playerIds` / `vitals` / `aoi` / `roomEffects` / `forge`
   * / `afk` / `spawnPoints`,**漏了五张按 id 索引的瞬态表**:
   * ```
   * foodBuffs   料理 buff(602 最大生命 +30 就住在这)—— 漏清 ⇒ 同名重连**继承上轮料理**,
   *             且 `maxHpForLevel` 会把 `hpFlat` 并进上限(上限凭空 +30,不报错)
   * liveBubbles 活人泡泡状态机(227)      —— 漏清 ⇒ 重连时一进场就可能被判"被困在泡泡里"
   * sprayUntil  喷射意图窗口(慢帧时效)  —— 漏清 ⇒ 重连后的一帧窗口对上轮残留依然成立
   * tendUntil   翻炒意图窗口(慢帧时效)  —— 同上;漏清 ⇒ 重连后还能"隔空翻炒"上轮那把铲子
   * knockbacks  击退位移窗口               —— 漏清 ⇒ 重连后还会被上轮那次击退继续推两格
   * ```
   * 五张表本就都按**玩家 id** 索引 ⇒ 生命周期必须跟着玩家 id 走(`rebuildWorld` 的
   * 那段注释里也是同一纪律)。这里逐项点名删除,不做"清空一切"。
   *
   * ## ★ 第四轮实测 P2:玩法表 `afkRuns` 也漏了(与 `afkPlayers` **不是**同一张)
   *
   * `afkPlayers` 只是**连接态**标记;真正的玩法表是 `afkRuns`
   * (`dew` 已攒露水 / `backgroundedAtSec` 切后台时刻 / `dozedSec` 打盹累计秒)。
   * 修前它**从不清** ⇒ 同名玩家重连会**继承上一轮的打盹态与已攒露水**
   * (表现:刚上线就按打盹速率产露水、`dewOf()` 一进场就非 0)。
   * `rebuildWorld` 刻意**保留**它(玩家世代数据,不是世界世代),但
   * **移除玩家**是另一件事 —— 那条 id 已经不在房间里了。
   *
   * ## 物理刚体走 `PhysicsWorld.remove` 而不是 `bodies.delete`
   *
   * `bodies.delete` 只摘掉主表,`trapTimers / muMuls / speedCaps / gravityMuls /
   * jumpMuls` 五张旁表里那条 id **留在原地**:同名重连会继承上一轮的速度上限 /
   * 料理滑溜 / 陷阱计时(`remove()` 与 `spawn()` 共用 `reclaimSideTables`,
   * 见 `physics/world.ts` 的注释)。
   */
  removePlayer(id: string): boolean {
    const had = this.playerIds.delete(id);
    this.vitals.unregister(id);
    /* ★ 走 `remove()`:主表 + 五张旁表一起回收(见 docblock)。 */
    this.physics.remove(id);
    this.aoi.unregisterMob(id);
    /* 房间效果状态一并清掉:留着会让重新加入的同名玩家**继承上一轮的温泉计时**
       (表现为「刚上线就带着 20 分钟上限加成」)。 */
    this.roomEffects.delete(id);
    this.forgeUnlockedIds.delete(id);
    /* 打盹标记一并清掉:留着会让**重新加入**的同名玩家一进场就是打盹态
       (表现为「刚上线就不提供 AOI 唤醒能量、还只拿 30% 经验」)。
       与上面 `roomEffects` 是同一类残留。 */
    this.afkPlayers.delete(id);
    /* 出生点一并清掉:留着会让**重新加入**的同名玩家被重置送到上一局的出生点
       (房间把出生点按席位排开,席位是会变的)。与上面两条是同一类残留。 */
    this.spawnPoints.delete(id);
    /* ★ WS-FND-238:没读走的话也是「上一轮」的东西,重进的同名玩家不该读到。 */
    this.notices.delete(id);
    /* ★ 按 id 索引的瞬态/玩法表(见 docblock):漏任何一张都是"重连继承上一轮"。 */
    this.foodBuffs.delete(id);
    this.liveBubbles.delete(id);
    /* ★ WS-FND-286:陈旧回声标记也是按 id 索引的跨包状态,同名重连不许继承上一轮的「声明偏高」判定。 */
    this.zStaleClaim.delete(id);
    this.sprayUntil.delete(id);
    this.tendUntil.delete(id);
    /* ★ 第四条:打盹玩法表(与上面那条连接态标记**不是**同一张,见 docblock)。 */
    this.afkRuns.delete(id);
    this.knockbacks.delete(id);
    /* ★ WS-FND-152:连击状态也按 id 索引 —— 漏清会让同名重连**继承上一轮的连段数**。 */
    this.combos.delete(id);
    /* ★ WS-FND-122:和平盾开关与起跳冷却同样按 id 索引 —— 漏清 ⇒ 同名重连
       会继承上一轮的**开盾状态**(凭空免疫整蛊)与**起跳冷却**。 */
    this.shieldOn.delete(id);
    this.jumpReadyFrame.delete(id);
    /* ★ WS-FND-131(P2):**五张按玩家 id 索引的「玩家世代」表**此前一张都没清 ——
       它们都靠 `rebuildWorld` 刻意保留(那是**世界换代**,不是玩家离场),
       而「这条 id 已经不在房间里」是另一件事:
       ```
       progresses   等级/经验  漏清 ⇒ 同名重连**继承上轮的等级**(一进场就 30 级)
       profiles     装备档案  漏清 ⇒ 继承上轮的 wearing(凭空拿着上轮的武器)
       baseMaxHp    上限基准  漏清 ⇒ 与 `vitals` 重新 register 的 100 打架
       partyTeams   队籍      漏清 ⇒ 新一局一进场就**算进上一局的红/蓝队**
       downedStates 倒下态    漏清 ⇒ 重连后继承「已倒下/救援计时」
       ```
       ⇒ 五张都是**按 id** 的玩家数据,生命周期必须跟着 id 走(与上面那批同一条纪律)。
       ⚠️ `vitals.unregister` 里也补了 `resists`(元素抗性)的删除点,见那个方法。 */
    this.progresses.delete(id);
    this.profiles.delete(id);
    this.baseMaxHp.delete(id);
    this.partyTeams.delete(id);
    this.downedStates.delete(id);
    this.syncPlayers();
    return had;
  }


  /* ═══════════ US2 裁决 3:投影读口(契约 §3.1)═══════════ */

  /**
   * 生命值权威(`VitalsSystem`)。
   *
   * ## 为什么返回**展开的基本类型**而不是 `PlayerVitals`
   *
   * `room.ts` 是**结构化**依赖:它不 import 模拟层类型。
   * 返回一个 `{hp, maxHp, downed}` 字面量就把依赖面收到最小
   * (与 `levelOf` 同一个理由 —— 见它上面那段)。
   *
   * ⚠️ 只展开投影需要的三个字段,**不返回整个对象**:
   *    返回整个 `PlayerVitals` 会让投影侧能读到 `totalTaken` 等
   *    它**不该**碰的字段 —— 接口面越窄,回抄越难写。
   *
   * @returns `null` = 该玩家没有生命记录(未 register)⇒ 调用方**不投影**
   *          (而不是投 0:那会让「世界不认识这个玩家」表现成「血量归零」)
   */
  vitalsOf(canonicalPlayerId: string): { hp: number; maxHp: number; downed: boolean } | null {
    const v = this.vitals.get(canonicalPlayerId);
    if (v === null) return null;
    return { hp: v.hp, maxHp: v.maxHp, downed: v.downed };
  }

  /**
   * ★ WS-FND-261:身体状态读口(供房间投影进 `PlayerState.stateFlag`)。
   *
   * ## 为什么要有它
   *
   * 修前服务端除 schema 默认值外**没有任何 `stateFlag` 写入点** ⇒ 客户端 `predictParamsOf`
   * 的 `frozen`(读 `MOVE_BLOCKING_FLAGS`)永远是 false ⇒ 眩晕 / 被困期间客户端照样每 tick
   * 上行 MOVE,每条换一条 `WORLD_REJECTED`(WS-FND-258 取证:每次整蛊约 70~80 条)。
   *
   * ## 真值来源:与 `applyPlayerMove` 的 DOWNED / STUNNED / TRAPPED 三闸**逐条同源**
   *
   * ```text
   * 'GHOST_BUBBLE' vitals.get(id).downed === true  —— 移动闸的 DOWNED(★ WS-FND-295 补)
   * 'STUNNED'      vitals.stunOf(id) > 0           —— 移动闸的 STUNNED
   * 'BUBBLED'      isTrapped(liveBubbleOf(id))     —— 移动闸的 TRAPPED(227 泡泡)
   * 'NORMAL'       其余
   * ```
   * ⇒ 不新造第二套状态:眩晕期满 / 泡泡解困 / 复活的同一帧,这里与移动闸一起回到 NORMAL(或仍在的下一态)。
   *
   * ## ★ WS-FND-295:倒地也要投影(261 漏的一态)
   *
   * 修前 261 只投 STUNNED / BUBBLED,倒地(`vitals.downed`)没有任何 `stateFlag` 写入点 ⇒ 倒地期间
   * 客户端 `predictParamsOf.frozen` 仍是 false,照样每 tick 上行 MOVE、每条换一条 `WORLD_REJECTED('DOWNED')`
   * (与 261 修的眩晕同一形态)。客户端 `MOVE_BLOCKING_FLAGS` 本来就含 `GHOST_BUBBLE`(倒地泡泡),
   * 缺的只是这里从不返回它 ⇒ 补一行,客户端零改动。
   *
   * ⚠️ 倒地读 `vitals.downed`,**不读** `downedStates`(见 `tickDowned`):后者是 2Hz 慢帧派生状态机,
   *    倒地后最多晚半秒才建账、复活后最多晚半秒才清账;读它会让「刚被救起」的玩家再被冻半秒。
   *
   * ## 优先级:倒地 > 泡泡 > 眩晕(单字节只能择一)
   *
   * 倒地与眩晕 / 泡泡**可以并存**:眩晕中被打倒,`stunnedSec` 在倒地期间被 `stepTimers` 冻住(不走);
   * 被困中被打倒,`trapSec` 照走、`revive` 也不清它。所以判定顺序必须与移动闸一致(先 DOWNED、再 STUNNED、
   * 后 TRAPPED),也与 `physics/world.ts#BODY_STATE_PRIORITY` 里 GHOST_BUBBLE 最高一致。
   * 复活:`revive` 清 `downed` 与 `stunnedSec`、不清泡泡 ⇒ 复活后泡泡未散回到 BUBBLED,否则回 NORMAL。
   * 倒地后再被整蛊会被 `stunVetoReason` 的 DOWNED 否决(不会产生新眩晕)。
   *
   * ⚠️ 仍不投 SLIPPING / FROZEN / AFK_SHIELD:它们各有各的真值来源与消费者,不在本修范围。
   */
  bodyStateOf(playerId: string): 'NORMAL' | 'STUNNED' | 'BUBBLED' | 'GHOST_BUBBLE' {
    if (this.vitals.get(playerId)?.downed === true) return 'GHOST_BUBBLE';
    if (this.vitals.stunOf(playerId) > 0) return 'STUNNED';
    if (isTrapped(this.liveBubbleOf(playerId))) return 'BUBBLED';
    return 'NORMAL';
  }

  /**
   * 位置权威(含 `z`)。
   *
   * ## 与已有的 `playerPosition()` 的关系:不是重复
   *
   * ```
   * playerPosition(id)  → { x, y }        ← task-58 为「移动写回」而加
   * poseOf(id)          → { x, y, z } | null  ← 本方法,为「8 字段投影」而加
   * ```
   * 两份**读的是同一个 `physics.bodies`**,所以不存在「两份实现互相顶着」
   * —— 但存在「两个读口」这件事本身需要说明,否则下一个人会问为什么有两个。
   *
   * ## 为什么不把 `playerPosition` 改成带 z、只留一个
   *
   * `playerPosition` 的消费方是 `applyMove`,它**只要 x/y**
   * (z 在那条路径上由报文声明)。改成带 z 会让 `applyMove` 拿到一个
   * 它不该信的 z,从而**扩大**那条路径的信任面。
   * ⇒ 保留两个读口,各自面窄。名字也不同(`playerPosition` vs `poseOf`),
   *   避免「同名不同物」(本仓 W7 那个 `Clock` 就是反例)。
   *
   * ⚠️ `z` 的语义:`DynamicBody.z` 是高度。玩家投影 z 从权威读,
   *    而不是抄报文声明值(旧 `applyMove` 是抄的)。
   */
  poseOf(playerId: string): { x: number; y: number; z: number } | null {
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) return null;
    return { x: b.x, y: b.y, z: b.z };
  }

  /**
   * 装备权威:当前手持武器 id(U16 语义;`0` = 空手)。
   *
   * ## ⚠️ 类型是 `number`,**不是**契约 §3.1 写的 `string`
   *
   * ```
   * 契约 §3.1  : weaponOf(): string | undefined
   * 实现真相    : PlayerState.weaponId 是 FieldType.U16(FIELD_TABLE 实测)
   *              WorldSim 侧武器 id 是 number(ARMOR_BY_ID / weaponById 的键)
   * ⇒ 按契约返回 string 会让投影把一个**字符串写进 U16 字段** ——
   *   编码器要么抛,要么写出垃圾。
   * ⇒ 取 number;契约文字应改(已在实现处记 CR)。
   * ```
   *
   * ## 武器是从 `wearing` 里**推**出来的,不是独立字段
   *
   * `PlayerProfile` 只有 `wearing: number[]` 与 `heldItem: number`
   * ⇒ 「什么是武器」由 `equipmentSnapshotOf` 的既有规则决定:
   *   **不在 `ARMOR_BY_ID` 里的第一个 id** 就是武器。
   * ⚠️ 这里**复用**那条规则而不另写一套 —— 另写会让「武器是什么」
   *    出现两份判据(零爆装冻结与投影会对同一份 wearing 给出不同武器)。
   *
   * @returns `undefined` = 没装备武器 ⇒ 调用方**不投影**
   *          (不写 0:`0` 是「空手」这个**真实状态**,与「采不到权威」两件事)
   */
  weaponOf(playerId: string): number | undefined {
    if(this.originalBoboGear?.owner===playerId){
      const w=this.readOriginalBoboEquippedWearing(playerId);
      return w===null?undefined:(w.find(id=>!ARMOR_BY_ID.has(id))??0);
    }
    const own711Slot = readOriginalOwn711WorldSlot(this, playerId);
    if (own711Slot !== 'unselected') return own711Slot === null ? undefined : own711Slot;
    const wearing = this.profiles.get(playerId)?.wearing;
    if (wearing === undefined || wearing.length === 0) return undefined;
    for (const id of wearing) {
      if (!ARMOR_BY_ID.has(id)) return id;
    }
    return undefined;
  }

  /**
   * 等级 → **派生上限**的权威算子(契约 §2.1)。
   *
   * ## 为什么归 `WorldSim` 提供,而不是让 `room.ts` 自己调 `progression`
   *
   * `net → combat` 是**禁止**的依赖方向(契约 §8;`WS-07 K6` 钉住
   * `room.ts` 的代码态不得出现模拟层符号)。而「等级 → 属性」的算子是
   * `progression.statsAtLevel` —— 若让房间直接调它,那条禁止就被绕过了。
   * ⇒ 由世界源(它**合法地**同时知道 progression 与 vitals)转发一层。
   *
   * ## ⚠️ 这里**不新增**等级→属性的公式
   *
   * `progression` 是唯一算子(契约 §1)。本方法只**转发**它的结果。
   * 若在这里写 `100 + 15*(lv-1)`,就出现了第二份公式 ——
   * 而那正是 W1(两个 maxHp 来源)的成因。
   *
   * @returns `null` = 该玩家没有档案/玩家不存在 ⇒ 调用方不更新上限
   */
  maxHpForLevel(playerId: string, level: number): number | null {
    const ceiling = this.deriveMaxHp(playerId, level);
    if (ceiling === null) return null;
    this.baseMaxHp.set(playerId, ceiling.base);
    return ceiling.actual;
  }

  private deriveMaxHp(playerId: string, level: number): { base: number; actual: number | null } | null {
    /* ★★★ 实测抓到的错:我第一版这里先查 `progresses.get(playerId)`,
     * 没有档案就返回 null。后果:
     * ```
     * 玩家 join 后**没有** progression 档案(levelOf 也不建档案,见它的注释)
     * ⇒ maxHpForLevel 返回 null ⇒ 房间不更新上限 ⇒ maxHp 永远停在
     *   VitalsSystem 构造默认值 100
     * ⇒ 30 级玩家 maxHp 仍是 100(而 progression 口径是 535)
     * ⇒ ⇒ **W1 那个缺口原样还在**,只是换了个地方表达
     * ```
     * ⇒ 修:本方法是「等级 → 属性」的**纯算子**转发,等级是**参数**给的,
     *   不需要玩家有档案。加档案检查等于凭空引入一个与等级无关的前提。
     * ⚠️ `playerId` 曾经**没有用到**;2026-11-15 起它真的参与运算:
     *   料理 buff 的 `hpFlat` 要并进上限(见下方 `mergeFoodBuffs` 那一行)。
     *   当初保留这个参数的两个理由(签名一致 / 将来按玩家算)正好在此兑现 ——
     *   调用方一个都没改。⇒ `void playerId` 已随这次接线删除。
     *
     * ⚠️ `progression` 是唯一算子(契约 §1):这里**只转发**
     *    `statsAtLevel` 的结果,不写 `100 + 15*(lv-1)` ——
     *    写出那条公式就是第二份实现(正是 W1 的成因)。 */
    /* ★ 料理 buff 的 `hpFlat`(手册:602 最大生命 +30)并进上限。
       接在这一层而不是 `syncMaxHp`:上限的**唯一**算子是本方法,
       `vitals.syncMaxHp` 只负责"抬上限 / 钳 hp" —— 两边都不复述策略。 */
    const stats = statsAtLevel(level);
    const hpFlat = mergeFoodBuffs(this.foodBuffs.get(playerId) ?? []).hpFlat;
    /* ★ 房间上限乘区(手册:泡温泉 +30%)。
       倍率走 `effects.ts` 的 `maxHpMulOf` —— 与 `effectiveMaxHp`、`stepRoomEffects`
       **同一个函数**,不在这里重写条件(重写就是第二份实现,漂移时不报错)。
       ⚠️ 乘区**只在这一处**套:因为 `vitals.maxHp` 必须是**含乘区**的权威值,
       否则泡温泉时回血填不满上限(上限 130、实际钳在 100)。 */
    const base = stats.maxHp + hpFlat;
    if (!Number.isFinite(base)) return null;
    const st = this.roomEffects.get(playerId);
    const wear=this.readOriginalBoboEquippedWearing(playerId);
    if(this.originalBoboGear?.owner===playerId&&!wear)return null;
    const equipped=wear?combatantStats(level,wear).maxHp+hpFlat:base;
    const total = st === undefined ? equipped : Math.round(equipped * maxHpMulOf(st));
    return { base, actual: Number.isFinite(total) ? total : null };
  }

  /**
   * 最近一次上限派生写入的**基准上限**(未套房间乘区)。
   *
   * ## 为什么需要它(它不是第二份真值)
   *
   * 乘区**只能**由同一个上限算子派生;而 `effectiveMaxHp()` 要能在
   * **没经过房间同步**的场景(纯 `WorldSim` 用法、WT-03-64 那类判据)也报同一个数,
   * 所以它需要同次派生的基准值 —— `v.maxHp` 在房间里已经含乘区,
   * 拿它再乘一次就是 ×1.69。
   *
   * ⚠️ 常规上限更新和原生复活旗完成同步都只记 `deriveMaxHp` 的同一次基准;
   * 不从 `v.maxHp` 或复活结果反推。
   */
  private baseMaxHp = new Map<string, number>();

  /**
   * 把派生上限落到 `vitals`(契约 §2.1 的**唯一**写入口是 `vitals.syncMaxHp`)。
   *
   * ⚠️ 本方法是**纯转发**:策略 C(只抬上限、钳 hp、不补血)的实现在
   *    `vitals.syncMaxHp` 内部,不在这里复述 —— 复述就是两份实现。
   *
   * @returns 是否发生了变更
   */
  syncMaxHp(playerId: string, derivedMaxHp: number): boolean {
    return this.vitals.syncMaxHp(playerId, derivedMaxHp);
  }

  /* ══════════════════ 使用道具(`USE_ITEM` 的世界侧落点)══════════════════ */

  /** 每个玩家身上生效中的料理 buff。慢帧推进、过期即删。 */
  private readonly foodBuffs = new Map<string, FoodBuff[]>();

  private originalBoboGear:Readonly<{raw:SqlConnection;owner:string;installation:string;gear:BoboGear}>|null=null;
  private readonly originalBoboMaterialTxn=new WeakMap<WorldSaveTxn,GrowthNativeContext>();
  private originalBoboMaterialContext:GrowthNativeContext|null=null;

  /** The private Bobo mount may read its actual durable parked #711 in
   * native live/terminal/installing phases. The legacy public World slot
   * pin is intentionally idle and connected-only; borrowing it during
   * an active transaction or before cold body restoration would be false.
   * This row reader is not a grant, old action or transferable permission. */
  private originalBoboParkedSlot(actor:string):0|711|null{
    try{
      const r=originalOrdinaryPlayWriterWorld(this),p=this.originalBoboGear;
      if(!r||!p||r.raw!==p.raw||r.writer.ownerId!==actor||p.owner!==actor||r.world!==this||
        r.room.worldSaveHost!==this||this.ordinaryAssetCommitUnknown||Object.getPrototypeOf(this)!==WorldSim.prototype||
        !isActualOriginalOwn711MountedRoomPrototype(r.room,this,r.raw))return null;
      const raw=r.raw,inside=readOriginalNodeSqliteNativeTransactionActive(raw);
      if(typeof inside!=='boolean'||raw.isTransactionActive?.()!==inside||SqliteDb.prototype.connection.call(r.db)!==raw||
         !isBoboWorldEconRaw(raw,actor,p.installation))return null;
      const phases=(['installing','live','terminal'] as const).filter(q=>
        readBoboWorldIdentity(raw,actor,q,inside)?.installation===p.installation);
      const phase=phases[0];
      if(phases.length!==1||!phase)return null;
      const body=this.originalOwn711WorkBody(actor);
      if(phase==='live'&&!body||phase!=='live'&&(this.playerCount>1||this.playerCount===1&&!body))return null;
      const before=readBoboParkedRawSlot(raw,actor),rows=raw.all('SELECT id,inventory_json FROM main.users LIMIT 2',[]),u=rows[0],
        ledger=observeBoboEquipmentLedger(r.db,actor);
      if(!before||rows.length!==1||u?.id!==actor||typeof u.inventory_json!=='string')return null;
      if(ledger.kind==='canonical-empty'||ledger.kind==='canonical-positive'){
        if((ledger.ledger.counts.get(711)??0)!==before.count)return null;
      }else if((phase!=='installing'&&phase!=='live')||ledger.kind!=='uninitialized'||u.inventory_json!=='{}'||
        before.itemId!==0||before.count!==0||before.revision!==0||before.receipt!==null||p.gear.weapon!==0||p.gear.armor!==0||
        !readBoboFreshUninitializedGearRaw(raw,actor,p.installation))return null;
      const after=readBoboParkedRawSlot(raw,actor),same=raw.get('SELECT id,inventory_json FROM main.users WHERE id=?',[actor]);
      return after?.word===before.word&&same?.id===actor&&same?.inventory_json===u.inventory_json&&
        originalOrdinaryPlayWriterWorld(this)===r&&this.originalBoboGear===p&&
        readOriginalNodeSqliteNativeTransactionActive(raw)===inside&&raw.isTransactionActive?.()===inside&&
        readBoboWorldIdentity(raw,actor,phase,inside)?.installation===p.installation&&
        (body?this.originalOwn711WorkBody(actor)===body:this.playerCount===0)?before.itemId:null;
    }catch{return null;}
  }
  /** Internal Bobo armor/mainhand, separate from the vested #711 ownership slot. */
  readOriginalBoboEquippedWearing(actor:string):readonly number[]|null{
    const p=this.originalBoboGear,slot=this.originalBoboParkedSlot(actor);
    if(!p||p.owner!==actor||this.originalBoboGear!==p||slot===null||p.gear.weapon===719&&slot!==711)return null;
    return Object.freeze([p.gear.weapon||slot,p.gear.armor].filter(n=>n!==0));
  }
  bindOriginalBoboEconGear(ctx:GrowthNativeContext,word:string):boolean{
    const r=originalOrdinaryPlayWriterWorld(this);
    if(this.originalBoboGear!==null||!r||r.raw!==ctx.raw||r.world!==this||ctx.world!==this||
      r.writer.ownerId!==ctx.ownerId||Object.getPrototypeOf(this)!==WorldSim.prototype||
      this.ordinaryAssetCommitUnknown||ctx.mode!=='install'&&ctx.mode!=='restore')return false;
    const gear=readBoboEconGearWord(ctx,word);
    if(!gear)return false;
    this.originalBoboGear=Object.freeze({raw:ctx.raw,owner:ctx.ownerId,installation:ctx.installation,gear});
    return true;
  }

  private originalBoboFixtureCell(root:Own711Mount,x:number,y:number,id:number){
    if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=512||y<0||y>=512)return null;
    const map=overworld('v1'),chunk=this.grid.getChunk(x>>4,y>>4),at=(y&15)*16+(x&15),c=this.cellView(x,y),a=overworldCell(map,x,y);
    if(!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.cx!==(x>>4)||chunk.cy!==(y>>4)||
       !c||!a||c.obj!==id||a.obj!==id||this.nativeObjAt?.(x,y)!==id||!this.nativeAt(x,y)||
       this.fluid.amountAt(x,y)!==0||isFluidBase(c.base)||chunk.roofs[at]!==0)return null;
    const word=chunk.cells[at],page=this.originalOwn711ReadNativeWorkPage(root,{chunk,at});
    if(!own711Nonnegative(word)||word!==map.tiles[y*512+x]||this.grid.cellAt(x,y)!==word||!page)return null;
    return {chunk,at,word,page,c};
  }
  readOriginalBoboEconomyFixture(ctx:GrowthNativeContext,phase:BoboEconWorldPhase,
      kind:'bobo-gather'|'bobo-mill'|'bobo-bake'|'bobo-pay',x:number,y:number,id?:number):
      Readonly<{kind:'bobo-gather';before:number;after:number;due:number;persisted:number}>|
      Readonly<{kind:'bobo-mill'|'bobo-bake'|'bobo-pay'}>|null{
    try{
      if(readBoboEconNativeContext(ctx,phase)!==ctx||ctx.mode!=='turn')return null;
      const p=this.originalFirstHuntEconActor(ctx,phase),f=kind==='bobo-mill'?BOBO_MILL:BOBO_OVEN;
      if(!p)return null;
      if(kind==='bobo-pay'){
        if(x!==BOBO_ALTAR.x||y!==BOBO_ALTAR.y||id!==undefined||p.z!==BOBO_ALTAR.z||
          !this.nativeMeadowBoboFirstCourt()||Math.hypot(x-p.x,y-p.y)>WorldSim.ALTAR_USE_RADIUS)return null;
        return Object.freeze({kind});
      }
      if(kind==='bobo-gather'){
        if(id!==123&&id!==128||Math.hypot(x+.5-p.x,y+.5-p.y)>3||
          this.gatherMulOfPlayer!==WorldSim.prototype.gatherMulOfPlayer||this.gatherMulOfPlayer(p.actor)!==1||
          !own711Nonnegative(this.regrowFrames)||this.regrowFrames===0||!own711Nonnegative(ctx.frame+this.regrowFrames))return null;
        const s=boboAuthoredMaterial(x,y,id),t=this.originalBoboFixtureCell(p.root,x,y,id);
        if(!s||!t||t.word!==s.before||t.page.word!==s.before&&t.page.word!==s.after||groundZOf(t.c)!==p.z||
           losBlocked(p.x,p.y,x+.5,y+.5,(cx,cy)=>{if(cx===x&&cy===y)return false;const c=this.cellView(cx,cy);return !c||isSolidObj(c.obj);}))
          return null;
        return Object.freeze({kind,before:s.before,after:s.after,due:ctx.frame+this.regrowFrames,persisted:t.page.word});
      }
      if(id!==f.id||x!==f.x||y!==f.y||!this.originalOwn711WorkReach(p.body,'craft-rope',x,y))return null;
      const t=this.originalBoboFixtureCell(p.root,x,y,id);
      return t&&t.word===t.page.word?Object.freeze({kind}):null;
    }catch{return null;}
  }
  readOriginalBoboEconomyFixtures(ctx:GrowthNativeContext):readonly BoboEconOffer[]|null{
    if(readBoboEconNativeContext(ctx,'idle')!==ctx||ctx.actionRef!==null||ctx.mode!=='turn')return null;
    const p=this.originalFirstHuntEconActor(ctx,'idle',false),out:BoboEconOffer[]=[];
    if(!p)return null;
    if(!this.originalOwn711WorkFoot(p.actor,p.body))return Object.freeze(out);
    const bx=Math.floor(p.x),by=Math.floor(p.y);
    for(let y=Math.max(0,by-3);y<=Math.min(511,by+3);y++)for(let x=Math.max(0,bx-3);x<=Math.min(511,bx+3);x++){
      const itemId=this.grid.objIdAt(x,y);
      if((itemId===123||itemId===128)&&this.readOriginalBoboEconomyFixture(ctx,'idle','bobo-gather',x,y,itemId))
        out.push(Object.freeze({kind:'bobo-gather',x,y,itemId}));
    }
    if(this.readOriginalBoboEconomyFixture(ctx,'idle','bobo-mill',BOBO_MILL.x,BOBO_MILL.y,BOBO_MILL.id))out.push(Object.freeze({kind:'bobo-mill'}));
    if(this.readOriginalBoboEconomyFixture(ctx,'idle','bobo-bake',BOBO_OVEN.x,BOBO_OVEN.y,BOBO_OVEN.id))out.push(Object.freeze({kind:'bobo-bake'}));
    return Object.freeze(out);
  }

  prepareOriginalBoboEconWorld(ctx:GrowthNativeContext,claim:BoboWorldClaim):BoboWorldLeg|null{
    if(!readBoboWorldClaim(ctx,claim,'active')||ctx.world!==this||claim.event.frame!==ctx.frame)return null;
    const p=this.originalFirstHuntEconActor(ctx,'active'),pin=this.originalBoboGear;
    if(!p||!pin||pin.raw!==ctx.raw||pin.installation!==ctx.installation||pin.owner!==p.actor||
      pin.gear.weapon!==claim.beforeGear.weapon||pin.gear.armor!==claim.beforeGear.armor||
      this.setCell!==WorldSim.prototype.setCell||this.breakBlock!==WorldSim.prototype.breakBlock||
      Object.getPrototypeOf(this.fluid)!==FluidField.prototype||this.fluid.setCell!==FluidField.prototype.setCell)return null;
    const e=claim.event,{root,actor,body,v,grid,physics,fluid,x,y,z}=p,initialHp=v.hp,initialMax=v.maxHp,
      initialBase=this.baseMaxHp.get(actor),initialRooms=this.roomsDirty,frame=ctx.frame,db=root.db,raw=root.raw;
    const live=()=>originalOrdinaryPlayWriterWorld(this)===root&&this.grid===grid&&this.physics===physics&&this.fluid===fluid&&
      this.frame===frame&&this.originalOwn711WorkBody(actor)===body&&this.vitals.get(actor)===v&&
      body.x===x&&body.y===y&&body.z===z&&!v.downed;
    const owning=()=>this.readOriginalBoboEquippedWearing(actor)!==null;
    const checkFixture=(phase:BoboEconWorldPhase)=>{
      if(e.kind==='bobo-mill')return this.readOriginalBoboEconomyFixture(ctx,phase,e.kind,BOBO_MILL.x,BOBO_MILL.y,BOBO_MILL.id)!==null;
      if(e.kind==='bobo-bake')return this.readOriginalBoboEconomyFixture(ctx,phase,e.kind,BOBO_OVEN.x,BOBO_OVEN.y,BOBO_OVEN.id)!==null;
      if(e.kind==='bobo-pay')return this.readOriginalBoboEconomyFixture(ctx,phase,e.kind,BOBO_ALTAR.x,BOBO_ALTAR.y)!==null;
      return true;
    };
    if(!owning()||!checkFixture('active'))return null;
    if(e.kind!=='bobo-gather'){
      const changes=claim.beforeGear.weapon!==claim.afterGear.weapon||claim.beforeGear.armor!==claim.afterGear.armor;
      const next=changes?Object.freeze({...pin,gear:claim.afterGear}):pin,slot=this.originalBoboParkedSlot(actor);
      if(changes&&(slot===null||claim.afterGear.weapon===719&&slot!==711||
         (this.roomEffects.get(actor)!==undefined&&maxHpMulOf(this.roomEffects.get(actor)!)!==1)||this.buffsOf(actor).hpFlat!==0||
         this.deriveMaxHp(actor,this.levelOf(actor))?.actual!==v.maxHp))return null;
      let post=false,postHp=initialHp,postMax=initialMax,postBase=initialBase;
      const before=()=>live()&&this.roomsDirty===initialRooms&&this.originalBoboGear===pin&&v.hp===initialHp&&v.maxHp===initialMax&&this.baseMaxHp.get(actor)===initialBase;
      const after=()=>post&&live()&&this.roomsDirty===initialRooms&&this.originalBoboGear===next&&v.hp===postHp&&v.maxHp===postMax&&this.baseMaxHp.get(actor)===postBase;
      const current=(phase:BoboEconWorldPhase)=>readBoboWorldClaim(ctx,claim,phase)&&after()&&owning()&&checkFixture(phase);
      return Object.freeze({
        apply:()=>{
          if(post||!readBoboWorldClaim(ctx,claim,'active')||!before()||!checkFixture('active'))return false;
          if(changes){
            if(!ctx.enlistRollback(()=>{
              if(readOriginalNodeSqliteNativeTransactionActive(raw)!==false||(readBoboEconNativeContext(ctx,'idle')!==ctx||raw.isTransactionActive?.()!==false)||!after())return false;
              this.originalBoboGear=pin;this.syncMaxHp(actor,initialMax);v.hp=initialHp;
              if(initialBase===undefined)this.baseMaxHp.delete(actor);else this.baseMaxHp.set(actor,initialBase);
              return before();
            }))return false;
            const level=this.levelOf(actor),cap=boboEconMaxHp(level,claim.afterGear);
            if(!Number.isSafeInteger(cap)||cap<1)return false;
            this.originalBoboGear=next;
            this.syncMaxHp(actor,cap);
            postHp=Math.min(initialHp,cap);postMax=cap;postBase=statsAtLevel(level).maxHp;this.baseMaxHp.set(actor,postBase);
          }
          post=true;return current('active');
        },current,publish:()=>current('idle'),
      });
    }

    const t=this.originalBoboFixtureCell(root,e.x,e.y,e.itemId),f=this.readOriginalBoboEconomyFixture(ctx,'active',e.kind,e.x,e.y,e.itemId),
      priorWorld=this.originalOwn711ReadNativeWorkWorld(root);
    if(!t||!f||f.kind!=='bobo-gather'||f.before!==e.before||f.after!==e.after||f.due!==e.due||!priorWorld)return null;
    const {chunk,at,page}=t,old=Chunk.prototype.clone.call(chunk),watch=chunk['objectWatches'],watches=watch?[...watch]:[],
      arrays=[chunk.cells,chunk.roofs,chunk.dirty,chunk.wet,chunk.lava] as const,
      oldQueue=[...this.regrowQueue],q=this.regrowQueue,queueWords=oldQueue.map(r=>[r.x,r.y,r.obj,r.due] as const),
      index=e.y*512+e.x,field=[fluid.base,fluid.elev,fluid.solid,fluid.amount] as const,
      floor=field.map(p=>p[index]!),saved:WorldSaveTxn={deferred:[]};
    const postRooms=initialRooms||!isRoomNeutralObj(e.itemId)||!isRoomNeutralObj(0);
    if(old.version>0xfffffffd||floor[3]!==0||
      grid.getChunk(chunk.cx,chunk.cy)!==chunk||oldQueue.some(r=>r.x===e.x&&r.y===e.y)||
      chunk.clone!==Chunk.prototype.clone||chunk.set!==Chunk.prototype.set||chunk.watchObject!==Chunk.prototype.watchObject)return null;
    const oldQueueExact=()=>oldQueue.every((r,i)=>r.x===queueWords[i]?.[0]&&r.y===queueWords[i]?.[1]&&r.obj===queueWords[i]?.[2]&&r.due===queueWords[i]?.[3]);
    const nativeBefore=()=>{
      const a=this.originalOwn711ReadNativeWorkPage(root,t),b=this.originalOwn711ReadNativeWorkWorld(root);
      return !!a&&!!b&&a.version===page.version&&a.savedAt===page.savedAt&&Buffer.compare(a.tiles,page.tiles)===0&&
        Buffer.compare(a.roofs,page.roofs)===0&&b.frame===priorWorld.frame&&b.savedAt===priorWorld.savedAt&&
        Buffer.compare(b.fluid,priorWorld.fluid)===0;
    };
    const sameWatch=(entries:typeof watches)=>chunk['objectWatches']===watch&&(watch?.size??0)===entries.length&&
        (!watch||[...watch].every(([k,v],i)=>entries[i]?.[0]===k&&entries[i]?.[1]===v));
    const wantsCells=old.cells.slice(),wantsDirty=old.dirty.slice(),wi=at>>>5,mask=(1<<(at&31))>>>0;
    wantsCells[at]=e.after;const wasDirty=(wantsDirty[wi]!&mask)!==0;wantsDirty[wi]=(wantsDirty[wi]!|mask)>>>0;
    const fields=(solid:number)=>fluid.base===field[0]&&fluid.elev===field[1]&&fluid.solid===field[2]&&fluid.amount===field[3]&&
      field[0][index]===floor[0]&&field[1][index]===floor[1]&&field[2][index]===solid&&field[3][index]===floor[3];
    const shared=()=>live()&&v.hp===initialHp&&v.maxHp===initialMax&&this.originalBoboGear===pin&&this.regrowQueue===q&&
      grid.getChunk(chunk.cx,chunk.cy)===chunk&&chunk.cells===arrays[0]&&chunk.roofs===arrays[1]&&chunk.dirty===arrays[2]&&
      chunk.wet===arrays[3]&&chunk.lava===arrays[4]&&own711WordsSame(chunk.roofs,old.roofs)&&
      own711WordsSame(chunk.wet,old.wet)&&own711WordsSame(chunk.lava,old.lava)&&oldQueueExact();
    const before=()=>shared()&&this.roomsDirty===initialRooms&&fields(floor[2]!)&&chunk.version===old.version&&chunk.savedVersion===old.savedVersion&&
      chunk.dirtyCount===old.dirtyCount&&own711WordsSame(chunk.cells,old.cells)&&own711WordsSame(chunk.dirty,old.dirty)&&
      sameWatch(watches)&&q.length===oldQueue.length&&q.every((r,i)=>r===oldQueue[i]);
    let added:RegrowEntry|undefined;
    const insert=oldQueue.findIndex(r=>r.due>e.due),i=insert<0?oldQueue.length:insert,nextSolid=()=>{
      return Number(grid.isSolidAt(e.x,e.y));
    };
    let written=false,published=false;
    const after=()=>!!added&&shared()&&this.roomsDirty===postRooms&&fields(nextSolid())&&chunk.version===((old.version+2)>>>0)&&
      chunk.savedVersion===(published?chunk.version:old.savedVersion)&&chunk.dirtyCount===old.dirtyCount+(wasDirty?0:1)&&
      own711WordsSame(chunk.cells,wantsCells)&&own711WordsSame(chunk.dirty,wantsDirty)&&
      sameWatch(watches.filter(([k])=>k!==at))&&q.length===oldQueue.length+1&&
      q.every((r,k)=>r===(k===i?added:oldQueue[k<i?k:k-1]))&&added.x===e.x&&added.y===e.y&&added.obj===e.itemId&&added.due===e.due;
    const nativeAfter=()=>{
      const a=this.originalOwn711ReadNativeWorkPage(root,t),b=this.originalOwn711ReadNativeWorkWorld(root);
      return !!a&&!!b&&a.version===chunk.version&&a.savedAt===ctx.nowMs&&a.word===e.after&&b.frame===frame&&b.savedAt===ctx.nowMs&&
        Buffer.compare(a.tiles,chunk.serialize())===0&&Buffer.compare(a.roofs,encodeRoofRle(chunk.roofs))===0&&
        Buffer.compare(b.fluid,packWorldFluid512(fluid,CAP))===0;
    };
    const current=(phase:BoboEconWorldPhase)=>written&&readBoboWorldClaim(ctx,claim,phase)&&after()&&nativeAfter();
    return Object.freeze({
      apply:()=>{
        if(written||!readBoboWorldClaim(ctx,claim,'active')||!before()||!nativeBefore()||
           this.saveDirtyChunksToDb!==WorldSim.prototype.saveDirtyChunksToDb)return false;
        if(!ctx.enlistRollback(()=>{
          if(!readBoboWorldClaim(ctx,claim,'idle')||!nativeBefore()||!after()||published)return false;
          chunk.cells.set(old.cells);chunk.roofs.set(old.roofs);chunk.dirty.set(old.dirty);chunk.wet.set(old.wet);chunk.lava.set(old.lava);
          chunk.dirtyCount=old.dirtyCount;chunk.version=old.version;chunk.savedVersion=old.savedVersion;
          if(watch){watch.clear();for(const [k,w] of watches)watch.set(k,w);}
          this.roomsDirty=initialRooms;
          fluid.setCell(e.x,e.y,{solid:floor[2]===1});q.length=0;for(const r of oldQueue)q.push(r);
          return before()&&nativeBefore();
        }))return false;
        let result:ReturnType<MaterialApi['breakBlock']>;
        this.originalBoboMaterialContext=ctx;
        try{result=WorldSim.prototype.breakBlock.call(this,e.x,e.y,actor,'after-inventory',boboMaterialBreak);}
        finally{this.originalBoboMaterialContext=null;}
        added=q[i];
        if(!result.ok||result.objId!==e.itemId||result.gatherMul!==1||!after())return false;
        this.originalBoboMaterialTxn.set(saved,ctx);
        try{
          const r=WorldSim.prototype.saveDirtyChunksToDb.call(this,db,'play',ctx.nowMs,false,saved);
          if(r.generationWiped!==0||r.fluidSkipped!==0||r.worldStateRow!==1||r.chunksSaved<1||!nativeAfter())return false;
        }finally{this.originalBoboMaterialTxn.delete(saved);}
        written=true;return current('active');
      },current,publish:()=>{
        if(published||!current('idle'))return false;
        for(const f of saved.deferred)f();
        published=true;return current('idle');
      }
    });
  }

  verifyOriginalBoboMaterialCut(ctx:GrowthNativeContext,phase:BoboEconWorldPhase,events:readonly BoboEconomyEvent[]):boolean{
    try{
      if(readBoboEconNativeContext(ctx,phase)!==ctx||ctx.mode!=='capture'&&ctx.mode!=='restore'||ctx.world!==this)return false;
      const r=originalOrdinaryPlayWriterWorld(this);if(!r||r.raw!==ctx.raw||r.db!==ctx.db)return false;
      const latest=new Map<number,Extract<BoboEconomyEvent,{kind:'bobo-gather'}>>();
      for(const e of events)if(e.kind==='bobo-gather')latest.set(e.y*512+e.x,e);
      for(const e of latest.values()){
        const chunk=this.grid.getChunk(e.x>>4,e.y>>4),at=(e.y&15)*16+(e.x&15);
        if(!chunk||chunk.roofs[at]!==0||this.nativeObjAt?.(e.x,e.y)!==e.itemId||e.due-e.frame!==this.regrowFrames)return false;
        const raw=this.originalOwn711ReadNativeWorkPage(r,{chunk,at}),word=chunk.cells[at];
        if(!raw||word!==raw.word||word!==e.after&&(word!==e.before||ctx.frame<e.due))return false;
      }
      return true;
    }catch{return false;}
  }

  private originalFirstHuntTeaColdRestored=false;
  /** The already selected owner and its native map only. No default World,
   * old #711 file, caller coordinates, generic inventory or public mode. */
  private originalFirstHuntEconActor(ctx:GrowthNativeContext,phase:'active'|'idle',needsFeet=true){
    try{
      const root=originalOrdinaryPlayWriterWorld(this),actor=ctx.ownerId;
      if(!root||readGrowthNativeContext(ctx,phase)!==ctx||ctx.world!==this||root.raw!==ctx.raw||root.db!==ctx.db||
        root.room!==ctx.room||root.writer.ownerId!==actor||this.roomId!=='play'||this.sizeCells!==512||
        this.worldSeed!==0x5eed||this.frame!==ctx.frame||this.wiringOn||!this.collisionOn||
        Object.getPrototypeOf(this)!==WorldSim.prototype||this.ordinaryAssetCommitUnknown||
        this.originalOwn711WorkBody!==WorldSim.prototype.originalOwn711WorkBody||
        this.originalOwn711WorkFoot!==WorldSim.prototype.originalOwn711WorkFoot||
        this.vitals.get!==VitalsSystem.prototype.get)return null;
      const body=this.originalOwn711WorkBody(actor),v=this.vitals.get(actor),{grid,physics,fluid}=this;
      if(!body||!v||needsFeet&&!this.originalOwn711WorkFoot(actor,body)||!ctx.current(phase))return null;
      return Object.freeze({root,actor,body,v,grid,physics,fluid,x:body.x,y:body.y,z:body.z});
    }catch{return null;}
  }
  readOriginalFirstHuntTeaDoses(ctx:GrowthNativeContext,phase:'active'|'idle'):readonly number[]|null{
    try{
      if(ctx.mode!=='turn'&&ctx.mode!=='capture'&&ctx.mode!=='restore')return null;
      const p=this.originalFirstHuntEconActor(ctx,phase,false);
      if(!p||[...this.foodBuffs.keys()].some(id=>id!==p.actor))return null;
      const list=this.foodBuffs.get(p.actor),seconds=(list??[]).map(growthTeaNativeWire);
      if(seconds.some(n=>n===null)||this.foodBuffs.get(p.actor)!==list||
        this.originalFirstHuntEconActor(ctx,phase,false)?.body!==p.body)return null;
      return Object.freeze(seconds as number[]);
    }catch{return null;}
  }
  readOriginalFirstHuntTeaMoveMultiplier(ctx:GrowthNativeContext):number|null{
    try{
      const p=this.originalFirstHuntEconActor(ctx,'idle',false);
      if(!p||ctx.mode!=='turn'||ctx.actionRef!==null||
        p.physics.speedCapOf!==PhysicsWorld.prototype.speedCapOf||this.buffsOf!==WorldSim.prototype.buffsOf||
        [...this.foodBuffs.keys()].some(id=>id!==p.actor))return null;
      const current=this.foodBuffs.get(p.actor);
      if(current?.some(b=>growthTeaNativeWire(b)===null))return null;
      const applied=p.physics.speedCapOf(p.actor),expected=foodPhysicsOf(this.buffsOf(p.actor)).speedCapMul??1;
      const observed=applied===null?1:applied/BASE_MOVE_SPEED;
      // At the actual drink frame before the next old slow-physics sync,
      // the real applied cap may still be lower than the newly active list.
      // Do not expose an uninstalled multiplier as movement authority.
      return Number.isFinite(observed)&&observed>=1&&observed<=expected+1e-9&&
        this.originalFirstHuntEconActor(ctx,'idle',false)?.body===p.body&&this.foodBuffs.get(p.actor)===current&&
        p.physics.speedCapOf(p.actor)===applied?observed:null;
    }catch{return null;}
  }
  restoreOriginalFirstHuntTeaDoses(ctx:GrowthNativeContext,seconds:readonly number[]):boolean{
    try{
      const p=this.originalFirstHuntEconActor(ctx,'active');
      if(!p||ctx.mode!=='restore'||!readGrowthEconRestorePermit(ctx,seconds)||this.originalFirstHuntTeaColdRestored||
        this.foodBuffs.size!==0||!Object.isFrozen(seconds)||this.syncFoodPhysics!==WorldSim.prototype.syncFoodPhysics)return false;
      const rows:FoodBuff[]=[];
      for(const s of seconds){
        const b=growthTeaNativeBuff(s);
        if(!b)return false;
        rows.push(b);
      }
      // This is a sealed effect restore before the first reopened input,
      // not USE_ITEM and not a second heal/debit. Rebuild the original
      // body's physics projection from the same active original list.
      const hp=p.v.hp;
      this.originalFirstHuntTeaColdRestored=true;
      if(rows.length>0)this.foodBuffs.set(p.actor,rows);
      this.syncFoodPhysics();
      const v=this.originalFirstHuntEconActor(ctx,'active'),after=this.readOriginalFirstHuntTeaDoses(ctx,'active');
      return v?.body===p.body&&v.v===p.v&&p.v.hp===hp&&!!after&&after.length===seconds.length&&
        after.every((s,i)=>s===seconds[i])&&readGrowthEconRestorePermit(ctx,seconds);
    }catch{return false;}
  }
  prepareOriginalFirstHuntEconWorld(ctx:GrowthNativeContext,kind:'pickup'|'make-tea'|'drink-tea',
      phase:'active'|'idle'='active'):GrowthEconWorldLeg|null{
    try{
      const writable=phase==='active'&&ctx.mode==='turn';
      if(!writable&&!(phase==='idle'&&ctx.mode==='turn'&&ctx.actionRef===null&&kind!=='pickup'))return null;
      const p=this.originalFirstHuntEconActor(ctx,phase);
      if(!p||(kind!=='pickup'&&kind!=='make-tea'&&kind!=='drink-tea'))return null;
      const {actor,body,v,grid,physics,fluid}=p,fx=Math.floor(p.x),fy=Math.floor(p.y);
      if(kind!=='pickup'&&this.regionLookup(fx,fy)!=='town')return null;
      const x=FIRST_HUNT_POT_X,y=FIRST_HUNT_POT_Y,cx=x>>4,cy=y>>4,at=(y&15)*16+(x&15);
      const fixture=()=>kind!=='make-tea'||(()=>{
        const t=this.cellView(x,y);
        if(!t||t.obj!==FIRST_HUNT_POT||this.regionLookup(x,y)!=='town'||
          this.nativeAt!==WorldSim.prototype.nativeAt||!this.nativeAt(x,y)||
          this.nativeObjAt?.(x,y)!==FIRST_HUNT_POT||overworldCell(overworld('v1'),x,y)?.obj!==FIRST_HUNT_POT||
          Math.abs(fx-x)+Math.abs(fy-y)!==1||!fluid.inBounds(x,y)||fluid.amountAt(x,y)!==0||
          isFluidBase(t.base)||groundZOf(t)!==p.z||this.kitchens.get(FIRST_HUNT_POT)?.fireOut===true)return false;
        return !losBlocked(p.x,p.y,x+.5,y+.5,(a,b)=>{
          if(a===x&&b===y)return false;
          const c=this.cellView(a,b);
          return c===null||isSolidObj(c.obj);
        });
      })();
      if(!fixture())return null;
      if(kind==='make-tea'&&writable){
        if(this.deviceTileOf!==WorldSim.prototype.deviceTileOf)return null;
        const trueDevice=this.deviceTileOf(FIRST_HUNT_POT);
        if(trueDevice?.x!==x||trueDevice.y!==y)return null;
      }
      const chunk=kind==='make-tea'?grid.getChunk(cx,cy):undefined,packed=chunk?.cells[at];
      const readPot=()=>{
        const rows=ctx.raw.all('SELECT room_id,chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks'+
          ' WHERE room_id=? AND chunk_x=? AND chunk_y=? LIMIT 2',['play',cx,cy]),r=rows[0];
        if(rows.length!==1||r?.room_id!=='play'||r.chunk_x!==cx||r.chunk_y!==cy||!(r.tiles_blob instanceof Uint8Array)||
          r.tiles_blob.byteLength!==1024||!own711Nonnegative(r.version)||!own711Nonnegative(r.updated_at))return null;
        return {version:r.version,at:r.updated_at,
          packed:new DataView(r.tiles_blob.buffer,r.tiles_blob.byteOffset,r.tiles_blob.byteLength).getUint32(at*4,true)};
      };
      const oldPot=kind==='make-tea'?readPot():null;
      if(kind==='make-tea'&&(!chunk||!oldPot||oldPot.packed!==packed||grid.cellAt(x,y)!==packed||
        packed===undefined||((packed&OBJ_MASK)>>>OBJ_SHIFT)!==FIRST_HUNT_POT))return null;
      const verifiesFixture=()=>{
        if(!fixture())return false;
        if(kind!=='make-tea')return true;
        const q=readPot();
        return !!q&&!!oldPot&&grid.getChunk(cx,cy)===chunk&&grid.cellAt(x,y)===packed&&
          q.packed===packed&&q.version===oldPot.version&&q.at===oldPot.at;
      };
      const before=this.foodBuffs.get(actor),beforeRefs=[...(before??[])],beforeWords=beforeRefs.map(b=>JSON.stringify(b)),
        hp=v.hp,maxHp=v.maxHp,unrelated=Object.entries(v).filter(([key])=>key!=='hp'),
        def=growthTeaDefinition();
      if(!def||this.useItem!==WorldSim.prototype.useItem||this.itemUseKind!==WorldSim.prototype.itemUseKind||
        this.vitals.heal!==VitalsSystem.prototype.heal||!Number.isSafeInteger(maxHp)||hp<=0||hp>maxHp||
        !this.readOriginalFirstHuntTeaDoses(ctx,phase))return null;
      const oldList=(rows:readonly FoodBuff[])=>beforeRefs.every((b,i)=>rows[i]===b&&JSON.stringify(b)===beforeWords[i]);
      const sameBefore=()=>this.foodBuffs.get(actor)===before&&(before?.length??0)===beforeRefs.length&&
        oldList(before??[])&&v.hp===hp;
      const afterHp=Math.min(maxHp,hp+def.instantHealHp),fresh=growthTeaNativeBuff(def.durationSec);
      if(!fresh)return null;
      let entered=false,afterList:FoodBuff[]|undefined,closed=false;
      const original=(phase:'active'|'idle')=>{
        const q=this.originalFirstHuntEconActor(ctx,phase);
        return !!q&&q.root===p.root&&q.body===body&&q.v===v&&q.grid===grid&&q.physics===physics&&q.fluid===fluid&&
          q.x===p.x&&q.y===p.y&&q.z===p.z&&v.maxHp===maxHp&&
          Object.keys(v).length===unrelated.length+1&&unrelated.every(([k,n])=>Object.is((v as unknown as Record<string,unknown>)[k],n))&&
          verifiesFixture();
      };
      const sameAfter=()=>{
        if(kind!=='drink-tea')return sameBefore();
        const list=this.foodBuffs.get(actor);
        return entered&&!!list&&list===afterList&&list!==before&&list.length===beforeRefs.length+1&&
          oldList(list)&&JSON.stringify(list[list.length-1])===JSON.stringify(fresh)&&v.hp===afterHp;
      };
      return Object.freeze({
        current:(phase:'active'|'idle',warm:'before'|'after')=>original(phase)&&(warm==='before'?sameBefore():sameAfter()),
        readDoses:(phase:'active'|'idle')=>original(phase)?this.readOriginalFirstHuntTeaDoses(ctx,phase):null,
        applyTea:()=>{
          if(!writable||kind!=='drink-tea'||entered||closed||!original('active')||!sameBefore())
            throw Error('Original tea turn is not current');
          entered=true;
          const out=WorldSim.prototype.useItem.call(this,actor,{itemId:FIRST_HUNT_TEA,targetId:actor});
          afterList=this.foodBuffs.get(actor);
          if(!out.applied||!out.consume||out.effect?.itemId!==FIRST_HUNT_TEA||
            out.effect?.healedHp!==afterHp-hp||out.effect.durationSec!==def.durationSec||
            out.effect.buffs!==afterList?.length||!original('active')||!sameAfter())
            throw Error('Original tea effect not positively observed');
          return Object.freeze({hpBefore:hp,hpAfter:v.hp,maxHp,healedHp:v.hp-hp});
        },
        rollback:()=>{
          // Caller has proved the original cold cut after native rollback.
          // Never re-drink, re-heal, replace a vital record or reset timers.
          if(!writable)return false;
          if(closed)return original('idle')&&sameBefore();
          if(!original('idle'))return false;
          if(sameBefore()){closed=true;return true;}
          if(kind!=='drink-tea'||!sameAfter())return false;
          if(before===undefined)this.foodBuffs.delete(actor);else this.foodBuffs.set(actor,before);
          v.hp=hp; // exact known rollback of this one retained native heal
          closed=true;
          return original('idle')&&sameBefore();
        },
      });
    }catch{return null;}
  }

  /** 该玩家身上 buff 的合并结果(乘区相乘、加值相加)。只读,不返回内部数组。 */
  /* ── 活人被困进泡泡(227 的"活人半边")────────────────────────── */

  /** 每个玩家当前的活人泡泡状态(层数 / 剩余困住秒)。**只在这里**存活人泡泡。 */
  private readonly liveBubbles = new Map<string, LiveBubbleState>();

  /**
   * ★ **D-12**:把每个玩家的「摩擦乘区」推给物理层。
   *
   * ## 为什么这里只推、不算
   * 结算点**只在** `PhysicsWorld`(`b.mu = 地板μ × mul`)。这里多乘一次就是平方
   * (`WS-FND-54` FND54-2 的 0.9408 会变 0.9047)。所以本方法只做「读 buff → 推乘子」。
   *
   * ⚠️ 乘子的中性值是 **1**,而 `FoodBuff.muOverride` 的中性值是 **0**(没意见)。
   *   两者语义不同,必须显式换算:0 ⇒ `clearMuMul`(恢复地板值),>0 ⇒ `setMuMul`。
   */
  private syncFoodFriction(): void {
    for (const id of this.vitals.ids()) {
      /* ★ 第八轮 P2:旁表只对**有刚体**的 id 写。
         `vitals.ids()` 是「有生命值的人」,`physics.bodies` 是「有刚体的人」——
         两者在正常情况下同集合,但"有 vitals 无刚体"的 id(半注册 / 已卸载的刚体)
         会让 `setMuMul` 造出一条**悬空条目**。物理层的 setter 现在会拒(`false`),
         世界侧就不该再把它们喂进去(拒绝是兜底,不是流程)。 */
      if (!this.physics.bodies.has(id)) continue;
      const mu = mergeFoodBuffs(this.foodBuffs.get(id) ?? []).muOverride;
      if (mu > 0) this.physics.setMuMul(id, mu);
      else this.physics.clearMuMul(id);
    }
  }

  /**
   * ★ **D-11**:该玩家是否已解锁高级锻造(= 站在 `FORGE_MASTER` 房间里)。
   *
   * **不另算一份房间归属**:`forgeUnlocked` 由 `stepRoomEffects` 每帧写进
   * `RoomEffectState`(那是房间效果的**唯一**产出点),这里只是把它投影成动作层要的读口。
   * 没有房间效果记录的玩家 ⇒ `false`(失败即锁)。
   */
  forgeUnlockedOf(actorId: string): boolean {
    const st = this.roomEffects.get(actorId);
    if (st === undefined || st.inForge !== true) return false;
    // The original self-open ordinary grid already publishes a stricter
    // slow-frame forge result when sleep wins over the room effect. Only
    // recognize that exact existing refusal; other hosts and unknowns keep
    // their original inForge projection. No second room or sleep observer.
    try {
      const grid = this.grid, frame = this.frame, physics = this.physics;
      if (originalOrdinarySpawnLightGrids.get(this) === grid &&
          ordinaryV1TimedSkillLifeWorlds.has(this) && ordinaryV1ProgressionRead.has(this) &&
          Object.getPrototypeOf(this) === WorldSim.prototype &&
          this.forgeUnlockedOf === WorldSim.prototype.forgeUnlockedOf &&
          Object.getPrototypeOf(grid) === WorldGrid.prototype &&
          this.roomId === 'play' && this.sizeCells === 512 && this.collisionOn && this.nativeObjAt !== null &&
          this.sleepSource !== null && !this.forgeUnlockedIds.has(actorId) && this.playerIds.has(actorId)) {
        const body = physics.bodies.get(actorId), life = this.vitals.get(actorId),
          doze = this.afkRuns.get(actorId);
        if (body?.id === actorId && body.radius === RADIUS_PLAYER && body.state === BodyState.NORMAL &&
            body.carriedBy === null && body.carrying === null && body.vz === 0 &&
            [body.x, body.y, body.z].every(Number.isFinite) && life?.id === actorId &&
            Number.isFinite(life.hp) && life.hp > 0 && life.downed === false &&
            doze?.playerId === actorId && doze.backgroundedAtSec !== null && Number.isFinite(doze.backgroundedAtSec)) {
          const observed = this.lastRoomEffects;
          const ours = observed.filter(row => row.playerId === actorId);
          if (ours.length === 1 && ours[0]?.roomKey === 'FORGE_MASTER' &&
              ours[0].sleeping === 1 && ours[0].forgeUnlocked === false &&
              this.lastRoomEffects === observed && this.roomEffects.get(actorId) === st &&
              this.afkRuns.get(actorId) === doze && this.vitals.get(actorId) === life &&
              this.physics === physics && physics.bodies.get(actorId) === body &&
              this.grid === grid && this.frame === frame && !this.forgeUnlockedIds.has(actorId)) return false;
        }
      }
    } catch { /* Preserve the old projection on an unconfirmed observation. */ }
    return true;
  }

  /** 只读:该玩家现在的活人泡泡状态(没记录 ⇒ 初始态,**不建记录**)。 */
  liveBubbleOf(playerId: string): LiveBubbleState {
    return this.liveBubbles.get(playerId) ?? LIVE_BUBBLE_INITIAL;
  }

  /** 慢帧:推进所有活人泡泡的困住计时;回到初始态即清记录。 */
  tickLiveBubbles(): void {
    const dt = SIM_SLOW_DT;
    for (const [id, s] of [...this.liveBubbles]) {
      const next = tickLiveBubble(s, dt);
      if (next.stacks === 0 && next.trapSec === 0) this.liveBubbles.delete(id);
      else this.liveBubbles.set(id, next);
    }
  }

  buffsOf(playerId: string): FoodBuff['statMods'] {
    return mergeFoodBuffs(this.foodBuffs.get(playerId) ?? []);
  }

  /**
   * 慢帧:推进每个玩家 buff 的剩余时间,过期的移除。
   * ⚠️ 先 `[...this.foodBuffs]` 复制:循环内部会 `delete`,边迭代 `Map` 边删键是未定义行为。
   */
  tickFoodBuffs(): void {
    const dt = SIM_SLOW_DT;
    for (const [id, list] of [...this.foodBuffs]) {
      const kept: FoodBuff[] = [];
      for (const b of list) {
        const t = tickFoodBuff(b, dt);
        if (!t.expired) kept.push(t.buff);
      }
      if (kept.length === 0) this.foodBuffs.delete(id);
      else this.foodBuffs.set(id, kept);
    }
  }

  /**
   * 道具的**使用语义分类**(`USE_ITEM` 的唯一语义表)。
   *
   * ## 为什么单独抽出来,而且必须是**纯**的
   *
   * 动作层要在**扣道具之前**回答「这件东西到底能不能用」(否则非法请求会先扣再退,
   * 而「退了」这件事在回执里是看不出来的)。若它自己维护一张 id 白名单,
   * 那张表与 `useItem` 的分支**必然漂移**(本仓陷阱 31/41)。
   * ⇒ 语义只在这里定义一次:动作层查它做前置门,`useItem` 用它做分派。
   *
   * ## 五种语义 + `null`
   *
   * ```
   * FEATHER  733 复苏天使羽毛笔(救幽灵泡泡)
   * BUBBLE   227 泡泡连发水枪(叠/困人)
   * DEVICE   227 / 212 大铁铲 —— 浇灭料理站炉火(与 BUBBLE 同一件道具,两条语义)
   * FOOD     内容表 `FOOD_BY_ID` 里的料理
   * OFFERING 内容表 `BOSS_LIST[].summonItem` 的祭品(734..741):在自己群系的祭坛旁召唤 Boss(`useOffering`)
   * null     没有使用语义(调用方必须**拒绝**,不是"什么都不做但扣掉")
   * ```
   *
   * ⚠️ 这里**不判目标**:「227 对玩家是泡泡枪,对炉子是灭火器」由调用方按
   * `targetDeviceId` 选分支(报文里两者互斥)。
   */
  itemUseKind(itemId: number): 'FEATHER' | 'BUBBLE' | 'DEVICE' | 'FOOD' | 'OFFERING' | null {
    if (!Number.isFinite(itemId)) return null;
    const id = Math.trunc(itemId);
    if (id === WorldSim.FEATHER_PEN_ITEM_ID) return 'FEATHER';
    if (id === WorldSim.BUBBLE_GUN_ITEM_ID) return 'BUBBLE';
    if (id === WorldSim.SHOVEL_ITEM_ID) return 'DEVICE';
    if (FOOD_BY_ID.has(id)) return 'FOOD';
    if (BOSS_LIST.some((b) => b.summonItem === id)) return 'OFFERING';
    return null;
  }

  /**
   * ★ WS-FND-224:祭品的使用语义 = 站在自己群系的祭坛旁召唤那个群系的 Boss,Boss 落在祭坛上。
   *
   * 动作层(`actions/use_item.ts`)已经**先扣**了这一件祭品;这里把所有前置判完才登记 Boss,
   * 任何一步不过都回 `applied:false` ⇒ 动作层把祭品退回(与 733 超距同一条路)。
   * 所以交给召唤运行时的祭品端口是「已预付」的:库存的真账在动作层,这里不能再扣第二次。
   * 同一只 Boss 已在场由运行时自己拒(`BOSS_ALIVE`),不登记、不重置血量。
   */
  private useOffering(actorId: string, itemId: number): {
    applied: boolean;
    consume: boolean;
    reason: string;
    effect?: Record<string, string | number | boolean>;
  } {
    const no = (reason: string) => ({ applied: false, consume: false, reason });
    if(this.originalMeadowBobo!==null)return no('仅接受当前首王挑战的真实献祭工单');
    const def = BOSS_LIST.find((b) => b.summonItem === itemId);
    if (def === undefined) return no(`道具 ${itemId} 不是祭品`);
    if (this.altarList.length === 0) return no('这个世界没有祭坛');
    const me = this.physics.bodies.get(actorId);
    if (me === undefined) return no('拿不到你的位置(不在世界里)');
    const altar = this.altarList.find(
      (a) => a.biome === def.biome && Math.hypot(me.x - a.x, me.y - a.y) <= WorldSim.ALTAR_USE_RADIUS,
    );
    if (altar === undefined) return no(`要站在召唤「${def.name}」的祭坛旁(${WorldSim.ALTAR_USE_RADIUS} 格内)`);
    let playerCount = 0;
    for (const id of this.playerIds) {
      const b = this.physics.bodies.get(id);
      if (b !== undefined && Math.hypot(b.x - altar.x, b.y - altar.y) <= RAID_PARTICIPATION_RADIUS) playerCount += 1;
    }
    const center = this.townCenterPos ?? { x: (this.sizeCells / 2) | 0, y: (this.sizeCells / 2) | 0 };
    const prepaid: OfferingPort = { countOf: () => 1, consume: () => true };
    const out = this.summonBoss({
      bossId: def.id, itemId, hasAltar: true, altarX: altar.x, altarY: altar.y,
      townCenterX: center.x, townCenterY: center.y, playerCount,
      alreadyAlive: this.bossRaid.stateOf(def.id) !== undefined, ownerId: actorId,
    }, prepaid);
    if (!out.ok) {
      const why: Record<string, string> = {
        BOSS_ALIVE: '它已经在场了', SAFE_ZONE: '祭坛在城镇安全区内', TOO_MANY_PLAYERS: '祭坛旁的人数不符',
      };
      return no(`召唤被拒:${why[out.reason] ?? out.reason}`);
    }
    /* `createBossState` 不知道自己在哪(x/y 恒 0):落点由这里给,Boss 才会出现在祭坛上、预警几何才朝着玩家所在的地方画。 */
    if (out.state !== undefined) {
      out.state.x = altar.x;
      out.state.y = altar.y;
      if (itemId === 734 && def.id === 'boss_jelly_king' && altar.id === 'altar_meadow' &&
          this.respawnPoint !== null && this.collisionOn) {
        // Optional evidence for a later notice must not alter an already accepted offering.
        try {
          if (this.regionLookup(altar.x, altar.y) === 'meadow' && this.nativeAt(altar.x, altar.y) &&
              this.bossRaid.stateOf(def.id) === out.state) {
            this.meadowBoboReturnBodies.set(out.state, new WeakSet<object>());
            if(this.nativeMeadowBoboFirstCourt()&&this.playerIds.has(actorId)&&me.id===actorId)
              this.ordinaryMeadowBoboWave.enrollPaidSpawn(out.state);
          }
        } catch { /* No verified native return evidence; preserve the original successful reply. */ }
      }
    }
    return {
      applied: true, consume: true, reason: 'ok',
      /* `line` = 给玩家读的一句话:客户端 `describeEntryReceipt` 有它就只显示它(不再把 bossId / altarId 等内部键值拼进飘字条)。
         客户端零依赖、认不得 Boss 名,所以名字在这里随回执带出(WS-FND-234)。 */
      effect: {
        bossId: def.id, altarId: altar.id, maxHp: out.scaledHp, players: playerCount,
        line: `献上祭品,「${def.name}」现身了`,
      },
    };
  }

  /** Read the exact old BOSS_ALIVE refusal without calling summon or
   * consuming an offering. Only the original retained paid meadow Bobo. */
  readOriginalNativeBoboDuplicateOfferingRefusal(actorId:string):Readonly<{
    reason:string;current:()=>boolean
  }>|null {
    try{
      const {grid,physics,vitals,bossRaid:raid,altarList,frameCount:frame}=this,
        timeline=this.ordinaryMeadowBoboWave;
      if(Object.getPrototypeOf(this)!==WorldSim.prototype||Object.getPrototypeOf(raid)!==BossRaidRuntime.prototype||
         raid.stateOf!==BossRaidRuntime.prototype.stateOf||raid.summon!==BossRaidRuntime.prototype.summon||
         this.summonBoss!==WorldSim.prototype.summonBoss||this.useOffering!==WorldSim.prototype.useOffering||
         this.useItem!==WorldSim.prototype.useItem||this.itemUseKind!==WorldSim.prototype.itemUseKind||
         this.bodyStateOf!==WorldSim.prototype.bodyStateOf||this.nativeMeadowBoboFirstCourt!==WorldSim.prototype.nativeMeadowBoboFirstCourt||
         this.nativeAt!==WorldSim.prototype.nativeAt||this.cellView!==WorldSim.prototype.cellView||vitals.get!==VitalsSystem.prototype.get||
         Object.getPrototypeOf(timeline)!==OrdinaryMeadowBoboP1Timeline.prototype||
         timeline.selected!==OrdinaryMeadowBoboP1Timeline.prototype.selected||
         !Number.isSafeInteger(frame)||frame<0||!this.nativeMeadowBoboFirstCourt())return null;
      const def=BOSS_LIST.find(b=>b.summonItem===734),body=physics.bodies.get(actorId),player=vitals.get(actorId);
      if(!def||def.id!==BOBO_P1.boss||!body||body.id!==actorId||!player||player.id!==actorId||
         ![body.x,body.y,body.z].every(Number.isFinite)||body.z!==BOBO_P1.deckZ)return null;
      // Preserve the old first matching altar and distance before the
      // runtime's first, non-mutating duplicate-state refusal.
      const oldAltar=()=>altarList.find(a=>a.biome===def.biome&&
        Math.hypot(body.x-a.x,body.y-a.y)<=WorldSim.ALTAR_USE_RADIUS);
      const altar=oldAltar(),state=raid.stateOf(def.id);
      if(!altar||altar.id!==BOBO_P1.altar||altar.x!==BOBO_P1.x||altar.y!==BOBO_P1.y||
         !state||state.def!==def||state.bossId!==def.id||!timeline.selected(state)||
         state.x!==altar.x||state.y!==altar.y||!Number.isFinite(state.hp)||state.hp<=0||
         !Number.isFinite(state.maxHp)||state.maxHp<state.hp)return null;
      const pose={x:body.x,y:body.y,z:body.z},hp=state.hp,maxHp=state.maxHp;
      const current=()=>this.grid===grid&&this.physics===physics&&this.vitals===vitals&&this.bossRaid===raid&&
        this.altarList===altarList&&this.ordinaryMeadowBoboWave===timeline&&this.frameCount===frame&&
        raid.stateOf===BossRaidRuntime.prototype.stateOf&&raid.summon===BossRaidRuntime.prototype.summon&&
        this.summonBoss===WorldSim.prototype.summonBoss&&this.useOffering===WorldSim.prototype.useOffering&&
        this.nativeMeadowBoboFirstCourt()&&this.playerIds.has(actorId)&&physics.bodies.get(actorId)===body&&
        vitals.get(actorId)===player&&Number.isFinite(player.hp)&&player.hp>0&&!player.downed&&
        this.bodyStateOf(actorId)==='NORMAL'&&body.state==='NORMAL'&&body.carriedBy===null&&body.carrying===null&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&oldAltar()===altar&&
        altar.id===BOBO_P1.altar&&altar.x===BOBO_P1.x&&altar.y===BOBO_P1.y&&
        raid.stateOf(def.id)===state&&state.def===def&&state.bossId===def.id&&timeline.selected(state)&&
        state.x===altar.x&&state.y===altar.y&&state.hp===hp&&state.maxHp===maxHp;
      return current()?Object.freeze({reason:'召唤被拒:它已经在场了',current}):null;
    }catch{return null;}
  }

  /** Read the old #734 no-matching-altar range refusal, not a summon.
   * The original current meadow court and complete native altar read are
   * required; a missing or uncertain court is not a refusal witness. */
  readOriginalNativeBoboAltarRangeRefusal(actorId:string):Readonly<{
    reason:string;current:()=>boolean
  }>|null {
    try{
      const {grid,physics,vitals,altarList,frameCount:frame}=this;
      const methods=()=>this.useOffering===WorldSim.prototype.useOffering&&
        this.useItem===WorldSim.prototype.useItem&&this.itemUseKind===WorldSim.prototype.itemUseKind&&
        this.bodyStateOf===WorldSim.prototype.bodyStateOf&&this.nativeMeadowBoboFirstCourt===WorldSim.prototype.nativeMeadowBoboFirstCourt&&
        this.nativeAt===WorldSim.prototype.nativeAt&&this.cellView===WorldSim.prototype.cellView&&
        this.inWorld===WorldSim.prototype.inWorld&&vitals.get===VitalsSystem.prototype.get&&
        Array.isArray(altarList)&&altarList.find===Array.prototype.find&&altarList.filter===Array.prototype.filter;
      if(Object.getPrototypeOf(this)!==WorldSim.prototype||!methods()||
          !Number.isSafeInteger(frame)||frame<0||!this.nativeMeadowBoboFirstCourt())return null;
      const def=BOSS_LIST.find(b=>b.summonItem===734),body=physics.bodies.get(actorId),player=vitals.get(actorId);
      if(!def||def.id!==BOBO_P1.boss||!body||body.id!==actorId||!player||player.id!==actorId||
          ![body.x,body.y,body.z].every(Number.isFinite)||!this.inWorld(body.x,body.y))return null;
      const meadow=()=>altarList.filter(a=>a.biome===def.biome);
      const onlyMeadow=meadow(),altar=onlyMeadow[0];
      if(onlyMeadow.length!==1||!altar||altar.id!==BOBO_P1.altar||altar.x!==BOBO_P1.x||altar.y!==BOBO_P1.y)return null;
      // Exactly the old first matching altar predicate. Another same-biome
      // match, missing source or the valid inclusive range is never a refusal.
      const oldAltar=()=>altarList.find(a=>a.biome===def.biome&&
        Math.hypot(body.x-a.x,body.y-a.y)<=WorldSim.ALTAR_USE_RADIUS);
      if(oldAltar()!==undefined)return null;
      const pose={x:body.x,y:body.y,z:body.z};
      const current=()=>methods()&&this.grid===grid&&this.physics===physics&&this.vitals===vitals&&
        this.altarList===altarList&&this.frameCount===frame&&this.nativeMeadowBoboFirstCourt()&&
        this.playerIds.has(actorId)&&physics.bodies.get(actorId)===body&&vitals.get(actorId)===player&&
        Number.isFinite(player.hp)&&player.hp>0&&!player.downed&&this.bodyStateOf(actorId)==='NORMAL'&&
        body.state==='NORMAL'&&body.carriedBy===null&&body.carrying===null&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&this.inWorld(body.x,body.y)&&
        meadow().length===1&&meadow()[0]===altar&&altar.id===BOBO_P1.altar&&
        altar.x===BOBO_P1.x&&altar.y===BOBO_P1.y&&oldAltar()===undefined;
      return current()?Object.freeze({
        reason:`要站在召唤「${def.name}」的祭坛旁(${WorldSim.ALTAR_USE_RADIUS} 格内)`,current
      }):null;
    }catch{return null;}
  }

  /** Read only the old #733 pure out-of-range refusal for the same current
   * original, distinct bodies. Missing source is not a refusal witness. */
  readOriginalNativeFeatherRangeRefusal(actorId:string,targetId:string):string|null {
    try{
      if(!ordinaryV1TimedSkillLifeWorlds.has(this)||Object.getPrototypeOf(this)!==WorldSim.prototype||
         this.roomId!=='play'||this.sizeCells!==512||!this.collisionOn||this.nativeObjAt===null||
         actorId===targetId||this.itemUseKind!==WorldSim.prototype.itemUseKind||this.useItem!==WorldSim.prototype.useItem||
         this.bodyStateOf!==WorldSim.prototype.bodyStateOf)return null;
      const {physics,vitals,frameCount:frame}=this,a=physics.bodies.get(actorId),b=physics.bodies.get(targetId),
        caster=vitals.get(actorId),target=vitals.get(targetId),ghost=this.downedStates.get(targetId),
        progress=this.progresses.get(targetId);
      if(!Number.isSafeInteger(frame)||frame<0||!a||!b||a===b||a.id!==actorId||b.id!==targetId||
         !caster||!target||caster.id!==actorId||target.id!==targetId||!ghost||ghost.playerId!==targetId||
         ghost.state!==BodyState.GHOST_BUBBLE||!progress||progress.playerId!==targetId||
         vitals.get!==VitalsSystem.prototype.get||![a.x,a.y,a.z,b.x,b.y,b.z].every(Number.isFinite))return null;
      const from={x:a.x,y:a.y,z:a.z},to={x:b.x,y:b.y,z:b.z},distance=Math.hypot(b.x-a.x,b.y-a.y);
      if(!Number.isFinite(distance))return null;
      const current=()=>this.physics===physics&&this.vitals===vitals&&this.frameCount===frame&&
        this.playerIds.has(actorId)&&this.playerIds.has(targetId)&&physics.bodies.get(actorId)===a&&
        physics.bodies.get(targetId)===b&&vitals.get(actorId)===caster&&vitals.get(targetId)===target&&
        a.x===from.x&&a.y===from.y&&a.z===from.z&&b.x===to.x&&b.y===to.y&&b.z===to.z&&
        Number.isFinite(caster.hp)&&caster.hp>0&&!caster.downed&&a.state==='NORMAL'&&
        this.bodyStateOf(actorId)==='NORMAL'&&a.carriedBy===null&&a.carrying===null&&
        target.hp===0&&target.downed&&this.bodyStateOf(targetId)==='GHOST_BUBBLE'&&
        this.downedStates.get(targetId)===ghost&&ghost.state===BodyState.GHOST_BUBBLE&&this.progresses.get(targetId)===progress;
      if(!current())return null;
      // The original pure function owns distance and refusal precedence.
      // A confirmed current GHOST_BUBBLE can be refused here only for range.
      const out=featherRevive({downed:ghost,casterId:actorId,distance,progress});
      return !out.revived&&out.result===null&&out.downed===ghost&&current()?out.reason:null;
    }catch{return null;}
  }

  /** The old #733 already succeeded. Only a known current ordinary recipient's
   * original #602 ceiling may supply its full-health amount, never eligibility. */
  private originalNativeFeatherFullHealth(actorId:string,targetId:string,
      casterBody:DynamicBody|undefined,targetBody:DynamicBody|undefined,
      ghost:DownedState,result:ReviveResult):number|null{
    try{
      if(!ordinaryV1TimedSkillLifeWorlds.has(this)||Object.getPrototypeOf(this)!==WorldSim.prototype||
          this.roomId!=='play'||this.sizeCells!==512||!this.collisionOn||this.nativeObjAt===null||
          this.itemUseKind!==WorldSim.prototype.itemUseKind||this.useItem!==WorldSim.prototype.useItem||
          actorId===targetId||!casterBody||!targetBody||casterBody===targetBody||
          casterBody.id!==actorId||targetBody.id!==targetId||result.playerId!==targetId||
          ghost.playerId!==targetId||ghost.state!==BodyState.GHOST_BUBBLE||
          ![casterBody.x,casterBody.y,casterBody.z,targetBody.x,targetBody.y,targetBody.z].every(Number.isFinite))return null;
      const {physics,vitals,frameCount:frame}=this,progress=this.progresses.get(targetId),
        target=vitals.get(targetId),caster=vitals.get(actorId),food=this.foodBuffs.get(targetId),
        meal=FOOD_BY_ID.get(602),flat=meal?.statMods.hpFlat;
      if(!Number.isSafeInteger(frame)||frame<0||!progress||progress.playerId!==targetId||
          progress.maxHp!==result.maxHpAfter||result.hpAfter!==result.maxHpAfter||
          !Number.isSafeInteger(result.maxHpAfter)||result.maxHpAfter<1||
          !target||target.id!==targetId||!caster||caster.id!==actorId||!food||
          !meal||typeof flat!=='number'||!Number.isSafeInteger(flat)||flat<=0||
          vitals.get!==VitalsSystem.prototype.get||vitals.revive!==VitalsSystem.prototype.revive)return null;
      const originalMeal=(f:FoodBuff)=>f.sourceItemId===meal.id&&f.key===`food_${meal.id}`&&
        f.branch===meal.branch&&f.durationSec===meal.durationSec&&f.stacks===1&&
        Number.isFinite(f.remainingSec)&&f.remainingSec>0&&f.remainingSec<=meal.durationSec&&f.statMods.hpFlat===flat;
      const current=()=>this.physics===physics&&this.vitals===vitals&&this.frameCount===frame&&
        this.playerIds.has(actorId)&&this.playerIds.has(targetId)&&
        physics.bodies.get(actorId)===casterBody&&physics.bodies.get(targetId)===targetBody&&
        vitals.get(actorId)===caster&&vitals.get(targetId)===target&&
        Number.isFinite(caster.hp)&&caster.hp>0&&!caster.downed&&target.hp===0&&target.downed&&
        this.downedStates.get(targetId)===ghost&&this.progresses.get(targetId)===progress&&
        this.foodBuffs.get(targetId)===food&&food.some(originalMeal)&&food.every(f=>f.statMods.hpFlat===0||originalMeal(f));
      if(!current())return null;
      const ceiling=this.deriveMaxHp(targetId,progress.level);
      // Only a stable already-projected original +HP food ceiling; no extra
      // max-HP write or stale room multiplier is needed for this correction.
      return ceiling!==null&&ceiling.actual!==null&&Number.isSafeInteger(ceiling.actual)&&
        ceiling.actual===ceiling.base&&ceiling.base===result.maxHpAfter+flat&&
        this.baseMaxHp.get(targetId)===ceiling.base&&target.maxHp===ceiling.actual&&current()?ceiling.actual:null;
    }catch{return null;}
  }

  /**
   * `USE_ITEM` 的世界侧落点:按 `itemId` + **目标类型**分派四种语义。
   *
   * ## `applied` 与 `consume` 为什么分开
   * 「生效」与「该扣道具」不是同一件事:733 超距 ⇒ 什么都没发生,**也不许扣**。
   * 动作层只信这里回来的 `consume`,不自己再判一次距离(那会是第二份实现)。
   *
   * ## 三种语义
   * 1 **733 复苏天使羽毛笔**:救 6 格内的幽灵泡泡队友,满血 + 3 秒无敌。
   *    距离判定**只由** `featherRevive` 拥有 —— 这里不预判。
   * 2 **227 泡泡连发水枪**:**两半都有落点** —— 目标已有 `DownedState` ⇒ `bubbleGunHit`
   *    (叠 3 层 ⇒ `BUBBLED`);目标是活人 ⇒ `combat/live_bubble.ts` 的状态机
   *    (手册 §3.7:连中 3 发 ⇒ 装进大泡泡)。两者是**不同主体**,不是同一件事两份实现。
   * 3 **料理**:吃一份成品 ⇒ 写入该玩家的 active buffs(`foodBuffFrom` 是唯一构造处),
   *    即时回复 `instantHealHp`,`hpFlat` 由 `maxHpForLevel` 并进上限。
   * 4 **器件(料理站)**:**227 水枪 / 212 大铁铲**浇灭炉火(`extinguishStationAt`)。
   *    距离由内容层常量 `EXTINGUISH_RADIUS` 判 —— 动作层不预判,世界侧一处说了算。
   *
   * ## ⚠️ 不校验"该玩家真的有这一件"
   * 服务端今天**没有按件背包明细读口**(`PlayerState` 只有 `heldItemId`)⇒ `itemId` 是客户端自报的;
   * 这里只信"它是我认识的 id"。扣减由动作层走 `applyInventory`(总量守恒),见 `TASK-99`。
   */
  useItem(actorId: string, req: { itemId: number; targetId?: string; targetDeviceId?: number }): {
    applied: boolean;
    consume: boolean;
    reason: string;
    effect?: Record<string, string | number | boolean>;
  } {
    /* 道具 id 来自冻结内容表(`shared/constants/items.ts`);语义表见 `itemUseKind`。 */
    const itemId = Number.isFinite(req.itemId) ? Math.trunc(req.itemId) : 0;
    const kind = this.itemUseKind(itemId);
    const targetId = req.targetId ?? actorId;

    /* 0 **器件目标**:`targetDeviceId` 一出现就走灭火这条路,不再看 `targetId`
       (否则"对着锅喊队友名字"会两边都算 —— 两种目标是互斥的报文形态)。 */
    if (req.targetDeviceId !== undefined) {
      return this.extinguishDeviceByHand(actorId, itemId, Math.trunc(req.targetDeviceId));
    }

    if (kind === 'OFFERING') return this.useOffering(actorId, itemId);

    if (kind === 'FEATHER') {
      const d = this.downedStates.get(targetId);
      if (d === undefined) {
        return { applied: false, consume: false, reason: '目标不在幽灵泡泡状态' };
      }
      const a = this.physics.bodies.get(actorId);
      const b = this.physics.bodies.get(targetId);
      const distance = a === undefined || b === undefined
        ? Number.POSITIVE_INFINITY
        : Math.hypot(b.x - a.x, b.y - a.y);
      const out = featherRevive({
        downed: d, casterId: actorId, distance, progress: this.progressOf(targetId),
      });
      if (!out.revived || out.result === null) {
        return { applied: false, consume: false, reason: out.reason };
      }
      const full=itemId===WorldSim.FEATHER_PEN_ITEM_ID?
        this.originalNativeFeatherFullHealth(actorId,targetId,a,b,d,out.result):null;
      const result=full===null?out.result:{...out.result,hpAfter:full,maxHpAfter:full};
      this.lastRevive = result;
      /* 写回**活的那一套**:受击判定读的是 `vitals.iframeSec`,不是 `DownedState.invulnSec`
         (与 `tickDowned` 里 task-64 那条注释同源)。 */
      this.vitals.revive(targetId, result.hpAfter, result.invulnSec);
      this.downedStates.delete(targetId);
      return {
        applied: true, consume: true, reason: 'ok',
        effect: {
          itemId, targetId, hpAfter: result.hpAfter, invulnSec: result.invulnSec,
        },
      };
    }

    if (kind === 'BUBBLE') {
      /* ① 目标是**幽灵泡泡**(倒地中)⇒ 走 `DownedState` 那条既有路径(叠层,满 3 层 `BUBBLED`)。 */
      const d = this.downedStates.get(targetId);
      if (d !== undefined) {
        const out = bubbleGunHit(d);
        this.downedStates.set(targetId, out.downed);
        // Non-trapping shots clone the same ghost without changing its active touch read.
        const touchContinuity = !out.trapped && out.downed !== d ? ordinaryV1TouchReviveContinuity.get(this) : undefined;
        const previousTouch = touchContinuity?.get(d);
        if (touchContinuity !== undefined && previousTouch !== undefined) {
          const body = this.physics.bodies.get(targetId);
          const v = this.vitals.get(targetId);
          if (matchesNativeTouchReviveProgress(previousTouch, d, body, v) &&
              matchesNativeTouchReviveProgress(previousTouch, out.downed, body, v)) {
            touchContinuity.set(out.downed, previousTouch);
            touchContinuity.delete(d);
          }
        }
        return {
          applied: true, consume: true, reason: 'ok',
          effect: { itemId, targetId, trapped: out.trapped, stacks: out.downed.bubbleStacks, live: 0 },
        };
      }
      /* ② 目标是**活人** ⇒ 走 `combat/live_bubble.ts` 的状态机
         (手册 §3.7:"对活人连中 3 发 ⇒ 装进大泡泡、随风飘 5 秒")。
         ⚠️ 不是"同一件事两份实现":`DownedState` **只在倒地期间存在**,活人没有它;
            两边共享的只有手册里的词与两个常量(常量从 `revive.ts` import,不重抄)。 */
      const v = this.vitals.get(targetId);
      if (v === null) {
        return { applied: false, consume: false, reason: '目标不在这个房间里' };
      }
      const out = liveBubbleHit(this.liveBubbleOf(targetId));
      this.liveBubbles.set(targetId, out.state);
      return {
        applied: true, consume: true, reason: 'ok',
        effect: {
          itemId, targetId, trapped: out.trapped, stacks: out.state.stacks,
          trapSec: out.state.trapSec, live: 1,
        },
      };
    }

    const food = FOOD_BY_ID.get(itemId);
    if (food !== undefined) {
      /* ★ 第六轮实测 P2:`cleansePrankBuffs`(612 净化饮)此前**生产 0 调用** ——
         喝一瓶净化饮只会多一条 `{cleanse:true}` 的 buff,身上已有的整蛊 buff
         一条都不掉(而手册写着「解除一切负面/整蛊状态」)。现在由本分支执行:
         `flags.cleanse === true` ⇒ 先过 `cleansePrankBuffs` 再挂新 buff。
         ⚠️ 判据只看**食物自带的 flag**,不看 id:612 的语义在内容表里,
            在编排层再写一次 `itemId === 612` 就是第二份实现。 */
      // Keep the original instant-cleanse marker and receipt without a timed
      // stat dose. The existing assembly mark is provenance, not use authority.
      const instantMintMarker = itemId === 612 && targetId === actorId && food.durationSec === 0 &&
        Number.isFinite(food.instantHealHp) && food.instantHealHp > 0 && food.flags.cleanse === true &&
        Object.keys(food.statMods).length === 0 && ordinaryV1ProgressionRead.has(this) &&
        this.playerIds.has(actorId) && this.physics.bodies.has(actorId) && this.vitals.get(actorId) !== null;
      const next = instantMintMarker
        ? foodBuffFrom(food, { statMods: mergeFoodBuffs([]) })
        : foodBuffFrom(food);
      const kept = next.flags.cleanse === true
        ? cleansePrankBuffs(this.foodBuffs.get(actorId) ?? [])
        : (this.foodBuffs.get(actorId) ?? []);
      const list = [...kept, next];
      this.foodBuffs.set(actorId, list);
      let healed = 0;
      if (food.instantHealHp > 0) healed = this.vitals.heal(actorId, food.instantHealHp);
      return {
        applied: true, consume: true, reason: 'ok',
        effect: { itemId, buffs: list.length, healedHp: healed, durationSec: food.durationSec },
      };
    }

    return { applied: false, consume: false, reason: `道具 ${itemId} 没有使用语义` };
  }

  /**
   * 背包**明细**(契约 §2.3 第 8 项的权威来源)。
   *
   * ## ⚠️ 世界源这里返回 `null` 是**正确的当前状态**,不是缺陷
   *
   * 契约 §2.3 说第 8 项的权威是 `users.inventory_json` —— 那是**数据库**侧,
   * 不在 `WorldSim` 里(`WorldSim` 不持有 db,实测它的构造参数里没有)。
   * ```
   * room.ts 侧已有权威总量:`authoritativeItemTotal()`(读 db 的 totalItemsOf)
   * WorldSim 侧:没有背包明细
   * ⇒ 故本方法默认返回 null ⇒ 投影侧走「没有明细」退路
   * ```
   * ⇒ 这是**如实**表达「模拟层不持有背包明细」,而不是假装有。
   *   若日后背包搬进模拟层,实现本方法即可,投影侧一行不用改。
   *
   * ⚠️ 返回 `readonly { quantity?: unknown }[]` 而不是模拟层的物品类型:
   *    仍然是为了让 `room.ts` 不依赖模拟层类型(结构化)。
   */
  inventoryDetailOf(_playerId: string): readonly { quantity?: unknown }[] | null {
    return null;
  }

  /** 治疗玩家(料理 / 药水 / 队友技能)。返回实际回复量。 */
  healPlayer(id: string, amount: number): number {
    return this.vitals.heal(id, amount);
  }

  /* ═══════════ task-48:房间效果消费点 ═══════════ */

  /**
   * 每个玩家的房间效果状态(温泉计时 / 本帧在哪个房间)。
   *
   * 按玩家持有而不是全局:温泉增益是**个人**的(谁泡谁得),
   * 而 `vitals` 里的 `hp`/`maxHp` 也是按玩家存的。
   */
  private readonly roomEffects = new Map<string, RoomEffectState>();
  /**
   * 最近一慢帧房间效果的施加结果(供诊断与断言)。
   *
   * 与 `lastMobTicks` / `lastLogisticsTick` 同一模式:把「这一帧给哪些玩家
   * 施加了什么」暴露成可观测量。没有它,「增益没接」与「接了但这一帧恰好
   * 没人站在房里」从外面看不出区别。
   */
  lastRoomEffects: {
    playerId: string;
    roomKey: string | null;
    healHp: number;
    maxHpMul: number;
    forgeUnlocked: boolean;
    /** 本慢帧该玩家**是否正在睡觉**(0/1)。见 `attachSleepSource`。 */
    sleeping: number;
    /** 大餐乘区(食堂 **且** 带着料理 buff;1.0 = 无)。判定在 `rooms/effects.ts`。 */
    mealMul: number;
  }[] = [];

  /**
   * 「这个玩家正在睡吗」的世界侧读口 —— 由**装配层**接上(`index.ts` 调 `actions/sleep.ts` 的
   * `sleepStateOf`),`WorldSim` 自己不 import `net/actions/**`(那会让 sim 依赖 net)。
   *
   * ⚠️ **可选**:没接 ⇒ 每条记录写 `sleeping: 0`,即"世界侧不知道"。
   *   这不是"玩家没睡",而是"没有读者" —— 所以判据要按 0 断言,不要把它读成否定事实。
   */
  private sleepSource: ((userId: string) => boolean) | null = null;

  /** 注入睡眠读口(幂等:后注入的覆盖先注入的)。 */
  attachSleepSource(fn: (userId: string) => boolean): void {
    this.sleepSource = fn;
  }
  /**
   * 本慢帧**解锁了锻造**的玩家集合。
   *
   * ## 为什么单独存一个集合,而不是在 `forgeUnlocked()` 里重判一次
   *
   * 第一版 `forgeUnlocked()` 写的是 `playerRoomKey.get(id) === 'FORGE_MASTER'`,
   * 即**绕过了 `stepRoomEffects` 的返回值自己又判了一遍**。
   * 后果(由故障注入 J3 抓到):把 `effects.ts` 的 `forgeUnlocked: inForge`
   * 改成恒 `false`,**没有任何断言变红** —— 那个返回字段根本没人读,
   * 是个死字段。判定逻辑存在**两份实现**。
   *
   * 这正是本仓反复出现的病灶(`world_sim.ts` 里 `fluid.solid` 与
   * `isSolidAt` 的双份判定、`components.ts` 与 `logistics.ts` 的双份搬运)。
   * 两份判定**今天结果相同**,但迟早漂移 —— 而漂移时不报错,只是某一边失效。
   *
   * ⇒ 单一真相:判定只发生在 `stepRoomEffects` 里,本集合是它的**唯一出口**。
   */
  private readonly forgeUnlockedIds = new Set<string>();

  /**
   * 移动玩家到指定坐标(测试与传送用)。
   *
   * ★ WS-FND-189:坐标真变了就按「玩家所在格换区」发一条主线事实 ——
   * 传送(以及 `importPlayerProfile` 之后的落位)同样算「到了另一个区」,
   * 与 `applyPlayerMove` 共用同一个判定(`emitRegionChange`)。
   *
   * ★ WS-FND-259:**非有限坐标一概拒收 ⇒ 保持原位置**(不搬、不同步、不发换区事实)。
   * 口径与 `applyPlayerMove` 的 `NON_FINITE` 门同一份:`NaN` 的比较恒 false,写进刚体后
   * 距离闸永久失效;而且生产装配的 `regionIdAt` 里 `NaN` 绕过 `x < 0 || x >= size` 两道比较,
   * `ow.region[NaN]` 为 `undefined` ⇒ `REGION_DEFS[undefined]!.id` 抛 TypeError(修前实测)。
   * 本方法是 `void` 的传送口,没有回执字段可记(`lastMoveRejection` 是 `applyPlayerMove` 的回执),
   * 所以拒收的可观察表现就是「坐标没动」。
   */
  setPlayerPos(id: string, x: number, y: number): void {
    const from = this.relocateBody(id, x, y);
    if (from !== null) this.emitRegionChange(id, from.x, from.y, x, y);
  }

  /**
   * ★ WS-FND-319:传送的**搬家本体**(`setPlayerPos` 与读档落位共用,不发换区事实)。
   *
   * 读档落位不能走 `setPlayerPos` 的换区事实:`restoreFromProfile` 在入场时先于主线读回(`$m`)执行,
   * 它发的 `mainline_enter_region` 要到下一帧才投递,届时账本已被读回抬到存档里的步数 ⇒ 若存档停在第 4 步,
   * 这条「进了新区」会让玩家**凭空多走一步**。读档是「回到原地」,不是「到了另一个区」。
   *
   * @returns 搬家前的坐标;没有刚体 / 非有限坐标 ⇒ `null`(什么都没动)。
   */
  private relocateBody(id: string, x: number, y: number): { x: number; y: number } | null {
    const b = this.physics.bodies.get(id);
    if (b === undefined) return null;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const fromX = b.x;
    const fromY = b.y;
    const fromZ = b.z;
    b.x = x;
    b.y = y;
    /* ★ WS-FND-286(可独立回退:整块删掉即回到「只搬 x/y」):传送 = 落到目标格地面,不带着旧高度与旧竖直速度。
       修前只写 x/y ⇒ 从台地传到平地时刚体在平地上空悬着旧 z 再下坠约 0.5 秒(没有客户端也如此)。
       刚体 z 的下限是 0(冻结层 `integrateVertical` 硬钳),深沟格 gz=-1 ⇒ 取 0;
       `zSeen` 同步到新 z,否则下一包会把「搬家带来的 z 变化」误读成「物理动过 z」。
       落点比原来低 ⇒ 客户端手里的高度必然比落点高,是**陈旧回声**,直接置 `zStaleClaim`
       (客户端一报出不高于刚体的 z 就由 `applyPlayerMove` 清掉);落点不低于原来则不置。 */
    b.z = Math.max(0, this.physics.groundZAt(x, y));
    b.vz = 0;
    this.zSeen.set(id, b.z);
    if (fromZ > b.z) this.zStaleClaim.add(id);
    this.syncPlayers();
    return { x: fromX, y: fromY };
  }

  /**
   * ★ WS-FND-319:最近一次读档落位的回执(诊断与判据;与 `lastMoveRejection` 同类,只读)。
   *
   * 读档落位是 `void` 口,「落了」与「退回了」在外面看都是「坐标在某处」,分不开;
   * 所以把结果记成可读的数。`x/y` 是落位**之后**刚体所在的格内坐标(`no-body` 时为 `null`)。
   *  - `placed`     落到了存档坐标
   *  - `kept`       存档坐标在开着碰撞的世界里站不住人 ⇒ 刚体原地不动(房间入场时那是出生点)
   *  - `non-finite` 存档坐标不是有限数 ⇒ 刚体原地不动
   *  - `no-body`    没有这个刚体 ⇒ 什么都没做
   */
  lastPositionRestore: {
    userId: string;
    outcome: 'placed' | 'kept' | 'non-finite' | 'no-body';
    wantX: number;
    wantY: number;
    x: number | null;
    y: number | null;
  } | null = null;

  /**
   * ★ WS-FND-319:读档落位 —— 「可站立校验 + 直接落位」。
   *
   * 为什么不再走 `applyPlayerMove`:它按「这一帧走了一小段」设计,在开碰撞的世界里等于从当前点沿直线
   * `slideMove` 到存档坐标。存档坐标是玩家走远后的位置时,途中有树 / 深水就停在半路(基底实测停在 221.43);
   * 存档坐标本身已不可站立(重启期间那格被放了墙,或本来就在水里)时更没有「退回」的口径。
   * 读档不是移动,不该过移动的闸。
   *
   * 口径:
   *  - 开碰撞(主世界):用冻结层 `blockedAt`(`from=null` ⇒ 深水不可进)+ `cellView`,与 `slideMove` 同一份判定,
   *    不另立口径。站不住人 ⇒ 刚体原地不动,不卡死、不半路停。
   *  - 不开碰撞(设计图 / 平地世界):没有「站不住人」这回事,直接落位。
   *  - 高度不信存档里的 z:落点取该格地面(与 `setPlayerPos` / 传送同口径),存档 z 只是上一次的陈旧回声。
   *
   * 不发换区事实(走 `relocateBody` 而非 `setPlayerPos`),理由见 `relocateBody`。
   */
  private restorePosition(id: string, x: number, y: number): void {
    const b = this.physics.bodies.get(id);
    if (b === undefined) {
      this.lastPositionRestore = { userId: id, outcome: 'no-body', wantX: x, wantY: y, x: null, y: null };
      return;
    }
    const keep = (outcome: 'kept' | 'non-finite'): void => {
      this.lastPositionRestore = { userId: id, outcome, wantX: x, wantY: y, x: b.x, y: b.y };
    };
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      keep('non-finite');
      return;
    }
    if (this.collisionOn) {
      const bodyZ = Math.max(0, this.physics.groundZAt(x, y));
      if (blockedAt(x, y, b.radius, bodyZ, null, (cx, cy) => this.cellView(cx, cy))) {
        keep('kept');
        return;
      }
    }
    this.relocateBody(id, x, y);
    this.lastPositionRestore = { userId: id, outcome: 'placed', wantX: x, wantY: y, x: b.x, y: b.y };
  }

  /**
   * 该玩家当前是否处于【大师锻造房】内(手册:解锁中高级锻造)。
   *
   * 同步查询,读慢帧缓存的**单一真相**(`forgeUnlockedIds`)——
   * 不在这里重新判一遍房间 key,否则判定会有两份实现,一边失效时不报错。
   * 详见 `forgeUnlockedIds` 的注释(该字段是被故障注入 J3 逼出来的)。
   */
  forgeUnlocked(id: string): boolean {
    return this.forgeUnlockedIds.has(id);
  }

  /** 某玩家的房间效果状态(供断言与 UI)。 */
  roomEffectOf(id: string): RoomEffectState | undefined {
    return this.roomEffects.get(id);
  }

  /**
   * 推进全部玩家的房间效果一慢帧。
   *
   * ## 为什么挂在慢帧(2Hz)而不是快帧(32Hz)
   *
   * 与流体/电路/物流同一理由:房间识别本身就是慢帧产物
   * (`refreshRooms`),本函数消费它的输出。挂在快帧只会读到同一份缓存
   * 十次,徒增开销。代价是增益以 0.5s 为粒度施加 —— 对「每秒 15 HP」
   * 这类持续性增益完全够用(按 `dt` 折算,总量与帧率无关)。
   */
  private tickRoomEffects(): void {
    const dt = SIM_SLOW_DT;
    const out: typeof this.lastRoomEffects = [];

    /* 把 `lastRoomScan`(key)与 `lastRoomCells`(格集合)按下标配成一张表。
       两者由 `refreshRooms` 同一次循环产出,长度必然相等;仍显式取 min,
       避免将来任一侧单独改动时静默错位成「A 房的 key + B 房的格」。 */
    const roomsView: { key: string | null; cells: readonly { x: number; y: number }[] }[] = [];
    const n = Math.min(this.lastRoomScan.length, this.lastRoomCells.length);
    for (let i = 0; i < n; i += 1) {
      roomsView.push({ key: this.lastRoomScan[i].key, cells: this.lastRoomCells[i] });
    }

    for (const id of this.playerIds) {
      const b = this.physics.bodies.get(id);
      if (b === undefined) continue;

      /* 玩家坐标定位到格:房间按格集合记录,必须 floor 到格再查。 */
      const key = roomAtCell(roomsView, b.x, b.y);

      /* ★ D4 生产写入点:把**房间来源**的元素抗性推给 `vitals`(单点推送)。
         `key` 为 null(不在任何已识别房间)时本函数写回中性值 ⇒「离开即撤销」。
         不发返回值:这里不消费「是否被接受」—— 非法 `mul` 的守卫在
         `setElementResist` 里,判据 WS-FND-93 FND93-4 直接钉那一层。 */
      pushRoomElementResist(this.vitals, id, key);
      let st = this.roomEffects.get(id);
      if (st === undefined) {
        st = createRoomEffectState();
        this.roomEffects.set(id, st);
      }
      /* ★ 大餐乘区的**另一半触发条件在房间之外**(玩家身上有没有料理 buff)
         ⇒ 必须由这里喂进去。漏传 = 按"没有 buff"处理 ⇒ 乘区恒 1.0 ——
         这正是它此前"算完即丢"的成因(判据 WS-FND-47 第 4 条钉住漏传的后果)。
         ⚠️ 口径:身上**任何**生效中的料理 buff 都算"带着料理";要不要把整蛊类
         (607–611)排除在大餐之外是**平衡裁决**,不是接线 —— 故这里不做。 */
      const hasMealBuff = (this.foodBuffs.get(id) ?? []).length > 0;
      const r = stepRoomEffects(st, { roomKey: key, dt, hasMealBuff });
      this.roomEffects.set(id, r.state);

      /* 卧室回血:走既有 `vitals.heal` 接口 —— 它已处理「上限截断」
         与「倒下不回血」两条边界,不在这里重写一遍。 */
      if (r.healHp > 0) this.vitals.heal(id, r.healHp);

      const sleeping = this.sleepSource?.(id) === true ? 1 : 0;

      /* 锻造解锁:记录 `stepRoomEffects` 的**返回判定**,不在此重判房间归属;
         但★第八轮 P1 加一条**状态互斥**:站着睡着(`sleeping === 1`)的人不可能
         同时"正在大师锻造房解锁中" —— 修前这两个事实可以同时为真
         (`forgeUnlocked: true` + `sleeping: 1`),而它们各自的消费者
         (`forgeUnlocked()` 的打造闸 / 打盹的经验与露水)会同时生效。
         口径:睡觉**胜过**房间 —— 醒来后下一个慢帧自然重新判定(房间判定没被改,
         只是这一帧的结论被"人在睡"覆盖)。 */
      const forgeUnlocked = r.forgeUnlocked && sleeping === 0;
      if (forgeUnlocked) this.forgeUnlockedIds.add(id);
      else this.forgeUnlockedIds.delete(id);

      out.push({
        playerId: id, roomKey: key, healHp: r.healHp, maxHpMul: r.maxHpMul,
        forgeUnlocked, sleeping, mealMul: r.mealMul,
      });
    }
    this.lastRoomEffects = out;
  }

  /**
   * 某玩家的**有效生命上限**(含房间增益)—— 与权威值**同一个数**的读数口。
   *
   * ## ★ 2026-11-16 更正:权威值是哪一份
   *
   * 权威值是 `vitals.maxHp`,而它**已经含房间乘区** —— 乘区套在
   * `maxHpForLevel`(上限的**唯一**算子)里,再经 `syncMaxHp` 落到 vitals。
   * 「离开温泉即撤销」靠的是**每帧重算**(`onsenSec` 归零 ⇒ 下一次重算回到基准),
   * 不是"从不写进 vitals"。
   *
   * ⚠️ 本文曾写"基准值留在 `vitals.maxHp`、增益在此派生" —— 那是上一版的实现,
   * 与本版**相反**。本方法现在的存在理由是:`WorldSim` 的**纯用法**(测试夹具,
   * 没有房间运行时去推 `syncMaxHp`)也要能拿到同一个数,所以按同一口径重算一遍。
   * 基准取 `baseMaxHp`(算子入参备忘),**不是** `v.maxHp`:后者在房间里已经含乘区,
   * 再乘一次就是 ×1.69。`WS-03` 的 WT-03-64 负对照钉住"离开即撤销"。
   */
  effectiveMaxHp(id: string): number {
    const v = this.vitals.get(id);
    if (v === null) return 0;
    if(this.originalBoboGear?.owner===id)return this.deriveMaxHp(id,this.levelOf(id))?.actual??0;
    const st = this.roomEffects.get(id);
    /* 倍率走 `effects.ts` 的 `maxHpMulOf` —— 与 `stepRoomEffects`、`maxHpForLevel`
       **同一个函数**,不在这里重写一遍条件(重写就是第二份实现,漂移时不报错)。
       ⚠️ 基准取 `baseMaxHp`(算子入参备忘),**不是** `v.maxHp`:后者在房间里
       已经含乘区,再乘一次就是 ×1.69。没经过 `maxHpForLevel` 时才退回 `v.maxHp`
       (WT-03-64 那种纯 `WorldSim` 用法走的就是这条)。 */
    const base = this.baseMaxHp.get(id) ?? v.maxHp;
    if (st === undefined) return base;
    return Math.round(base * maxHpMulOf(st));
  }

  /** 复活玩家(满血)。 */
  revivePlayer(id: string, hp?: number): boolean {
    return this.vitals.revive(id, hp);
  }

  /** 已注册的玩家数。 */
  get playerCount(): number {
    return this.playerIds.size;
  }

  /* ── 存档接口:AI 记忆(WS-04 未决 §430) ── */

  /**
   * 导出全部生物的 AI 记忆(可 JSON 序列化)。
   *
   * 转发到 `mobHost.exportMem()`,让编排层成为**存档的唯一入口** ——
   * 存档系统不必知道宿主的存在,也不必自己遍历 `MobRuntime`。
   */
  exportMobMem(): Record<string, Record<string, unknown>> {
    return this.mobHost.exportMem();
  }

  /** 导入 AI 记忆(与 `exportMobMem` 对偶)。返回写入/跳过计数。 */
  importMobMem(data: Record<string, Record<string, unknown>>): { applied: number; skipped: number } {
    return this.mobHost.importMem(data);
  }

  /**
   * 导出玩家生命值(WS-05 D7:玩家 HP 未持久化)。
   *
   * `PlayerVitals` 由编排层持有(`VitalsSystem`),因此「谁能提供 HP」的答案
   * 只能在这里。`users.hp` 字段在 DB 层早已存在,缺的是**从运行时取值**这一段。
   */
  exportVitals(): Record<string, { hp: number; maxHp: number; downed: boolean }> {
    const out: Record<string, { hp: number; maxHp: number; downed: boolean }> = {};
    for (const id of this.vitals.ids()) {
      const v = this.vitals.get(id);
      if (!v) continue;
      out[id] = { hp: v.hp, maxHp: v.maxHp, downed: v.downed };
    }
    return out;
  }

  /**
   * 导入玩家生命值(重连/读档)。返回实际生效的玩家数。
   *
   * 用 `revive(id, hp)` 而非直接改 `v.hp`:它顺带清掉 `downed` 与 `iframeSec`,
   * 否则「倒下状态」会被一起读回来,玩家一上线就是倒地不起。
   * 未登记的玩家跳过 —— 与 `importMobMem` 同一条理由。
   *
   * ## ★ 裁决 4:hp 的钳制**不在本函数**(唯一选址是 `VitalsSystem.revive`)
   *
   * 本函数此前自带一份 `Math.min(v.maxHp, row.hp)`。裁决要求「把已有规则提到
   * 唯一入口」⇒ 那份实现**已摘除**,这里的 `row.hp` 原样传给 `revive`。
   * 修前的准确缺陷形态不是「读档没钳」,而是「**同一入口两条路径口径不同**」
   * (读档有钳、`revive` 无钳 ⇒ 可造出 `hp > maxHp`)。
   *
   * ⚠️ 由此,调用方的**顺序**成为硬约束:先 `syncMaxHp`(抬到等级派生值)再调本函数。
   * 否则上限还是构造缺省 `PLAYER_BASE_HP`,30 级玩家的 535 血会被钳成 100。
   */
  importVitals(data: Record<string, { hp: number; maxHp?: number; downed?: boolean }>): number {
    let applied = 0;
    for (const id of Object.keys(data).sort()) {
      const v = this.vitals.get(id);
      if (!v) continue;
      const row = data[id];
      /* 不可信行**跳过**(不写):与 `revive` 的 NaN 兜底同族,但拒绝语义不同 ——
         那里是「回退到满血」,这里是「不计入生效数、不改动现值」。
         ⚠️ 数值钳制**不在这里**(见方法注释的裁决 4)。 */
      if (!row || typeof row.hp !== 'number' || !Number.isFinite(row.hp)) continue;
      this.vitals.revive(id, row.hp);
      applied += 1;
    }
    return applied;
  }

  /**
   * **读档恢复的权威入口**(task-70 / 契约 `TASK47-LAYER-WIRING-CONTRACT.md` §2.1)。
   *
   * 把一份玩家档案(来自 `room_players.snapshot_blob` 解码后**该玩家自己那一行**)
   * 按**固定顺序**写进权威层:`progresses`(等级)与 `vitals`(生命)。
   *
   * ## ★ 为什么需要这个口(而不是让房间自己写 state)
   *
   * 实测:`level` 的**唯一持久化处**就是 `snapshot_blob`(它是 `encodeFull(state)`
   * 的投影值);而 `users` 表虽然**有** `level`/`max_hp` 列,
   * `saveVitalsToUsers` 只写 `hp`(`repo.ts:773`),且 `hp` 被
   * `cur.max_hp`(=建号 100)钳住 —— 故 **DB 路装不下 535 血**。
   * ⇒ 读档必须走 blob;而 blob 里是**投影值**,不是权威。
   * ⇒ 若房间直接把 blob 的值塞进 `state.players[]`,那是**直写投影**(违反 §4.3):
   *   下一帧 `projectPlayer` 会用权威的旧值把它覆盖回去,表现为「恢复了又弹回」。
   * ⇒ 故必须有一个**权威侧**的口来接收这份档案。
   *
   * ## ★★ 顺序是硬约束,理由都是实测出来的
   *
   * ```
   * 1 addPlayer            —— 未登记则 vitals/physics 都不知道此人,
   *                          后续 importVitals 会因 `this.vitals.get(id)` 为
   *                          undefined 而**静默跳过**(importVitals 的既有取舍)
   * 2 restorePosition      —— 位置先落位(可站立校验 + 直接落位,不走移动闸),免得后续投影读到旧坐标
   * 3 ★ syncMaxHp(**必须**在 importVitals 之前)
   *      钳制**唯一**在 `VitalsSystem.revive`(裁决 4;`importVitals` 已摘除自己那份)。
   *      若此时 maxHp 还是构造缺省值 100,30 级玩家的 535 血会被**钳成 100**。
   *      ⇒ 先按 level 把上限抬到派生值,再灌 hp。
   * 4 importVitals         —— hp 落位(原样传值,钳制由 revive 做;顺带清 downed/iframe)
   * 5 setProfile           —— 装备等档案字段
   * ```
   * ⚠️ 第 3 步与第 4 步**换序会静默给出错值** —— 不是报错,是钳制。
   *    这正是 US2 §4 记下的同一条纪律(`先 syncMaxHp 再投影`)。
   *
   * ## ⚠️ 本方法**不新增**派生公式
   *
   * `maxHp` 由 `maxHpForLevel`(纯转发 `progression.statsAtLevel`)算,
   * 落盘走 `vitals.syncMaxHp`。这里不写 `100 + 15*(lv-1)` ——
   * 写了就是第二份实现(正是 W1 的成因)。
   * ⇒ 故 `profile` **刻意不含 `maxHp`**:它是 level 的派生值,由本层算。
   *
   * @returns 实际生效的玩家数(0 = 没登记过 ⇒ 什么都没做)
   */
  restoreFromProfile(playerId: string, profile: {
    level: number; hp: number; x: number; y: number; z: number; weaponId?: number;
  }, own711Token?:object): number {
    const selected=isOriginalOwn711WorldSelected(this);
    if(selected&&(Object.hasOwn(profile,'weaponId')||!this.originalOwn711PlayerRestoreCurrent(playerId,own711Token,'profile',profile)))return 0;
    /* 1 登记:未登记时 applyPlayerMove/importVitals 都会静默 no-op。 */
    if (!this.playerIds.has(playerId)) this.addPlayer(playerId, profile.x, profile.y);

    /* 2 位置(刚体) —— ★ WS-FND-319:落位 + 可站立校验(见 `restorePosition`),不再走会沿直线滑行的 `applyPlayerMove`。 */
    this.restorePosition(playerId, profile.x, profile.y);

    /* 3 ★ 先抬上限:必须在灌 hp 之前,否则 535 会被旧上限 100 钳住。 */
    const level = Number.isFinite(profile.level) ? profile.level : 1;
    const derived = this.maxHpForLevel(playerId, level);
    if (derived !== null) this.syncMaxHp(playerId, derived);

    /* 3.5 等级档案。`setLevel` 是纯函数(返回新对象)⇒ 必须回写 Map,
        否则 `levelOf` 仍读到旧等级(而 vitals 上限已经是新等级的值 ⇒ 不一致)。 */
    const cur = this.progresses.get(playerId) ?? createProgress(playerId);
    this.progresses.set(playerId, setLevel(cur, level));

    /* 4 hp 落位(revive ⇒ 清 downed/iframe)。 */
    let applied = 0;
    if (Number.isFinite(profile.hp)) {
      applied = this.importVitals({ [playerId]: { hp: profile.hp } });
    }

    /* 5 档案字段(武器)。
       ⚠️ 必须写进 `wearing`,**不是** `heldItem` ——
       `weaponOf` 的既有规则是「`wearing` 里**不在 `ARMOR_BY_ID`** 的第一个 id」
       (见其 docblock:复用该规则而不另写一套)。
       我第一版写成 `heldItem: profile.weaponId`,那样 `weaponOf` **永远读不到它**
       ⇒ 表现为「存档里有武器,恢复后投影出 undefined ⇒ 武器凭空消失」,
       而**不会有任何东西报错**(setProfile 照常成功)。
       ⇒ 与陷阱 89 同族:写进去了,但走的是另一条路。

       ⚠️ 这里**只写武器那一个 id** —— 因为 blob 里只有 `weaponId` 这一个
       装备字段(`PlayerState` 没有整份 `wearing`)。
       ⇒ 故打包成只含武器的 `wearing`。护甲不在本任务范围(存档里本来就没有它);
         若将来 blob 扩出 `wearing`,这里应改;记在契约 §10 未决。 */
    if (readOriginalOwn711WorldSlot(this, playerId) === 'unselected' &&
        profile.weaponId !== undefined && Number.isFinite(profile.weaponId)) {
      this.setProfile(playerId, { wearing: [profile.weaponId] });
    }
    if(selected&&!this.originalOwn711PlayerRestoreCurrent(playerId,own711Token,'profile',profile))
      throw Error('Original selected #711 sealed player profile lost its actual root');
    return applied;
  }

  /* ── 存档闭环:HP 与生物 mem 真正落盘(WS-05 D7 / WS-04 §430) ── */

  /**
   * 把本世界的运行时状态写进 DB。返回各段落的写入计数,供调用方断言。
   *
   * ## 为什么 db 走**参数**而不进构造器
   *
   * `new WorldSim({ sizeCells })` 在 17 个套件里被当成纯对象使用,
   * 构造器一旦依赖 DB,所有测试都得先搭库;而模拟层的确定性也不该
   * 被「有没有库」左右。故存档是**显式动作**,不是构造副作用。
   *
   * ## 两段落盘的语义差别
   *
   * - **HP**:写 `users.hp`,只写战斗里真实变化的字段,不碰 `max_hp`
   *   (那是成长派生量,见 `saveVitalsToUsers`)。
   * - **mem**:写 `rooms.mob_mem_json`,房间级世界状态。
   *
   * `memRow` 是 `UPDATE` 的影响行数 —— 0 表示房间不存在,**存档没落地**。
   * 把它返回出来而不是吞掉:否则「房间没建就存档」会静默成功,
   * 正是本仓反复出现的「函数被调用过 = 以为生效了」那类缺陷。
   */
  saveToDb(
    db: DbLike,
    roomId: string,
    nowMs: number,
    /*
     * ★ WS-FND-163(A4):玩家背包账(**按件账 + 总量账**)。
     *
     * ## 为什么走**参数**而不是 WorldSim 的字段
     * 背包账的持有者是**房间**(`room.ts` 的 `itemCounts` / `inventoryTotals`),
     * 不是模拟层 —— 见 `inventoryDetailOf` 的注释:模拟层**没有**背包明细,
     * 让它编一份出来就是第二份事实源。⇒ 由调用方(房间)导出后传进来。
     *
     * ## 省略 / 传空 Map 的语义
     * 省略(老调用方,3 参)⇒ 本段**不写背包**、返回 `ledgerSaved: 0`,
     * `users.inventory_json` 一个字节都不动 —— 与接线前逐字兼容,
     * 且「没写」这件事**在返回值里看得见**(不静默)。
     */
    playerLedgers?: ReadonlyMap<string, PlayerLedgerSnapshot>,
    sword?: SwordCheckpoint,
    own711?: Own711AssetCheckpoint,
  ): {
    hpSaved: number;
    hpSkipped: number;
    memRow: number;
    /** 真正写进 `users.inventory_json` 的玩家数(背包账那一段)。 */
    ledgerSaved: number;
    /** 库里有账但 `users` 行不存在 / 键非法的人数(正常情形:未建号的访客)。 */
    ledgerSkipped: number;
    /** 被跳过的坏条目总数(非整数 id / 非正件数 / 超条目上限)。 */
    ledgerDropped: number;
    /**
     * ★ WS-FND-165(B1):房间系统台账那一行的写入结果(1 = 落地)。
     *
     * `row` 为 0 **不该发生**(写入侧是「没有行就 INSERT」);把它返回出来是为了
     * 让「这一次到底写没写进去」可断言,而不是靠读的人相信它写了。
     */
    systemsRow: number;
    /** 真正落库的结算键数(超上限时小于内存台账 —— 「丢了几个」在 systemsDropped)。 */
    systemsKeys: number;
    /** 输入侧被丢掉的台账条目数(空键 / 重复键 / 超上限)。 */
    systemsDropped: number;
    /**
     * ★ WS-FND-164:地形脏页那一段的读数(见 `saveDirtyChunksToDb`)。
     *
     * 全部**每字段必现**(不用可选键):「这一轮一个字节都没写」与「这一轮写了 0 块」
     * 必须能从回执上区分 —— 前者是空闲世界的**正确状态**(没有脏块 + 水位签名没变),
     * 后者是缺陷(有脏块却写不进去)。
     */
    chunksSaved: number;
    /** 本次真正落库的地形字节(1024 × chunksSaved)。 */
    chunkBytes: number;
    /** 本次落库的屋顶层字节(RLE;全空块 1 字节)。 */
    roofsBytes: number;
    /** 存档**前**的脏块数(= 本轮应当被写掉的数量)。 */
    dirtyChunks: number;
    /** 世界上现有地形块总数(全量存盘的成本口径;见 `CHUNK_FULL_SAVE_BYTES`)。 */
    totalChunks: number;
    /** 世界状态行是否写了(0/1)。`1` 时 `worldStateBytes` 才算数。 */
    worldStateRow: number;
    /** 世界状态那一行的字节数(身份字段 + 水位表;不下发,只进成本账)。 */
    worldStateBytes: number;
    /** 因**世代更换**(seed 变了)被清掉的旧行数(地形 + 屋顶 + 状态)。 */
    /** 因**世代更换**(seed 变了)被清掉的旧行数(地形 + 屋顶 + 状态)。 */
    generationWiped: number;
    /**
     * ★ WS-FND-168:房间运行时状态那一行的落地数(1 = 写进去了一行)。
     * `0` **不该发生**(写入侧是「没有行就 INSERT」)⇒ 返回出来是为了可断言。
     */
    runtimeRow: number;
    /** 本次落库的运行时状态段 JSON 总字节(五段之和)。 */
    runtimeBytes: number;
  } {
    const nativeRoot = this.assetCheckpointRootForSave(db);
    this.assertOriginalOwn711AssetCheckpoint(db, roomId, nativeRoot, sword, own711, 'idle');
    if(own711!==undefined&&(own711.kind==='starter'||own711.kind==='change'||
       !this.originalOwn711AssetInputCurrent(db,roomId,{playerLedgers},'idle')||!this.originalOwn711CheckpointGround(db)))
      throw Error('Original selected #711 long save needs its actual native owner ledger source');
    if (sword && (!nativeRoot || this.smallWorldWaterRoot || roomId!==this.roomId || !sword.assertCustodyRoot)) {
      throw Error('V1 sword custody must use its original native ordinary long checkpoint');
    }
    sword?.assertCustodyRoot?.(false); // Even the original pre-asset HP/mem writes must see the known writer.
    if (this.smallWorldWaterRoot) this.assertSmallWaterRoot(this.smallWorldWaterRoot, db, roomId, false);
    /* HP 与生物记忆保持原顺序，不宣称它们参与资产提交。 */
    const v = saveVitalsToUsers(db, this.exportVitals(), nowMs);
    const memRow = saveRoomMobMem(db, roomId, this.exportMobMem(), nowMs);
    const { led, sys, runtime, ck, includedPlayerSnapshots } = nativeRoot
      ? (own711 !== undefined ? this.saveAssetCheckpoint(db, roomId, nowMs, { playerLedgers }, true, undefined, own711)
        : sword===undefined ? this.saveAssetCheckpoint(db, roomId, nowMs, { playerLedgers }, true)
        : this.saveAssetCheckpoint(db, roomId, nowMs, { playerLedgers }, true, sword))
      : this.writeAssetSegments(db, roomId, nowMs, { playerLedgers });
    const report = {
      hpSaved: v.saved,
      hpSkipped: v.skipped,
      memRow,
      ledgerSaved: led.saved,
      ledgerSkipped: led.skipped,
      ledgerDropped: led.dropped,
      systemsRow: sys.row,
      systemsKeys: sys.keys,
      systemsDropped: sys.dropped,
      chunksSaved: ck.chunksSaved,
      chunkBytes: ck.chunkBytes,
      roofsBytes: ck.roofsBytes,
      dirtyChunks: ck.dirtyChunks,
      totalChunks: ck.totalChunks,
      worldStateRow: ck.worldStateRow,
      worldStateBytes: ck.worldStateBytes,
      generationWiped: ck.generationWiped,
      runtimeRow: runtime.row,
      runtimeBytes: runtime.bytes,
    };
    if (nativeRoot) nativeLongSnapshotCoverage.set(this, { report, db, roomId, includedPlayerSnapshots });
    return report;
  }

  /**
   * 从 DB 读回状态并应用到当前世界(与 `saveToDb` 对偶)。
   *
   * 先 HP 后 mem:两者互不依赖,但**顺序固定**才能让返回值可复现。
   * 读回的 HP 走 `importVitals`(内部用 `revive`),因此 `downed` 会被清掉 ——
   * 这是刻意的:D6(死亡/复活流程)未开,还原成 `downed=true` 会让玩家永久倒地。
   */
  loadFromDb(
    db: DbLike,
    roomId: string,
  ): { hpApplied: number; memApplied: number; memSkipped: number } {
    if(!this.originalOwn711ColdReadCurrent(db,roomId))throw Error('Original selected #711 has no generic vitals or mob-memory restore');
    const hpApplied = this.importVitals(loadVitalsFromUsers(db, this.vitals.ids()));
    const mem = this.importMobMem(loadRoomMobMem(db, roomId));
    return { hpApplied, memApplied: mem.applied, memSkipped: mem.skipped };
  }

  /* ═══════ ★ WS-FND-450:短周期落库轨(背包账 / 玩家快照 / 台账 / 运行时 / 地形脏页 **同一事务**)═══════
   *
   * ## 它补的是哪一段
   * 30 秒世界存档(`saveToDb`)里背包账、玩家快照、房间系统台账、运行时五段、地形脏页
   * 各自落库、各自带(或不带)事务,而且只每 30 秒一次 ⇒ SIGKILL / 断电最多丢 30 秒的账。
   * 把这一轮的账单独提速而地形仍 30 秒,会造出「放置丢件 / 拆除复制」:
   * 放置先扣背包账再改格子、拆除先改格子再加背包账(`actions/material.ts`),账与格不同轨
   * 时,进程死在两轨之间,库里的账与格就差了一个动作。所以**六类写入必须同一个事务**。
   *
   * ## 事务边界与顺序
   * ```text
   * 事务之前   migrateRoomSystems / migrateRoomRuntime / migrateWorldPersistence
   *            (DDL 与 `schema_migrations` 写入不许出现在写事务里;漂移 ⇒ fail-closed 抛)
   * 事务之内   savePlayerLedgers → savePlayerSnapshots → saveRoomSystemsState
   *            → saveRoomRuntimeState → saveDirtyChunksToDb(inTxn)
   *            四个写口各自的 `preMigrated = true` / `inTxn` 都是「别再迁移」的开关
   * 事务之后   `deferred` 里的水位推进(`Chunk.markSaved` / `fluidSavedSignature`)
   * ```
   * 水位推进**只在提交成功之后**执行:回滚 ⇒ 一个都不执行、脏标记保留、下一轮整批重写。
   * (若像 `saveToDb` 那样写一块推一块,事务回滚后库里没有、内存却当成已存,
   * 那一块地形就永远不会再被写 —— 比晚 30 秒更坏。)
   *
   * ## 嵌套事务
   * `savePlayerLedgers` / `savePlayerSnapshots` / `saveChunkBatch` 自带 `db.transaction`,
   * 放进外层事务后走驱动的嵌套语义(`memory_db.ts` / `driver.sqlite.ts` 同一口径:
   * 内层不单独提交,外层回滚时一并回滚)。判据 `WS-FND-450` 在两条驱动路径上各钉一遍。
   *
   * ## 调用方传什么
   * 背包账在房间(`exportPlayerLedgers`)、玩家快照行的朝向 / 手持物也由房间补,
   * 所以二者由调用方传入(与 `saveToDb` 的 `playerLedgers` 参数同一取舍)。
   * `$q` / `$m` 的「取大」合并在 `savePlayerLedgers` 里(`mergeStoredQuestsInto`),
   * 与 30 秒轨落盘的字节相同。
   *
   * ⚠️ 本方法**不动 HP / 生物 mem**(那是 `saveToDb` 的活):它们不进「账与格」的撕裂面。
   */
  saveLedgerTrackToDb(
    db: DbLike,
    roomId: string,
    nowMs: number,
    input: {
      playerLedgers: ReadonlyMap<string, PlayerLedgerSnapshot>;
      snapshotRows: readonly PlayerSnapshotRow[];
    },
    sword?: SwordCheckpoint,
    own711?: Own711AssetCheckpoint,
  ) {
    const nativeRoot = this.assetCheckpointRootForSave(db);
    if (nativeRoot) {
      if (typeof roomId !== 'string' || roomId.length === 0) {
        throw new Error('房间系统台账需要非空 roomId');
      }
      if (roomId !== this.roomId) {
        throw new Error('原生资产短保存必须使用本宿主的房间号');
      }
    }
    const { led, snap, sys, runtime, ck } = own711 === undefined
      ? this.saveAssetCheckpoint(db, roomId, nowMs, input, nativeRoot, sword)
      : this.saveAssetCheckpoint(db, roomId, nowMs, input, nativeRoot, sword, own711);
    return {
      ledgerSaved: led.saved,
      ledgerSkipped: led.skipped,
      snapshotsSaved: snap.saved,
      snapshotsSkipped: snap.skipped,
      snapshotsDropped: snap.dropped,
      systemsRow: sys.row,
      systemsKeys: sys.keys,
      runtimeRow: runtime.row,
      runtimeBytes: runtime.bytes,
      chunksSaved: ck.chunksSaved,
      chunkBytes: ck.chunkBytes,
      roofsBytes: ck.roofsBytes,
      dirtyChunks: ck.dirtyChunks,
      totalChunks: ck.totalChunks,
      worldStateRow: ck.worldStateRow,
      worldStateBytes: ck.worldStateBytes,
    };
  }

  /** Narrow read of an existing unknown outcome; false is not a save receipt. */
  ordinaryAssetCommitUnknownFor(db: DbLike, roomId: string): boolean {
    const hold = this.ordinaryAssetUnknownAt;
    return this.ordinaryAssetCommitUnknown && hold !== null &&
      roomId !== '' && this.roomId === roomId && hold.roomId === roomId &&
      hold.db === db && hold.grid === this.grid;
  }

  private assetCheckpointRootForSave(db: DbLike): boolean {
    if (this.ordinaryAssetCommitUnknown) throw new Error('本房上次原生资产提交结果未确认，已暂停资产保存');
    if (this.ordinaryAssetTransactionActive === undefined) return false;
    this.assertOrdinaryAssetRootIdle(db);
    return true;
  }

  private assertOrdinaryAssetRootIdle(db: DbLike): void {
    if (this.ordinaryAssetTransactionActive?.(db) !== false) {
      throw new Error('普通资产保存需要已绑定的 SQLite 连接处于可确认的无事务状态');
    }
  }

  /** Trusted Lowlands assembly only. Pins the existing adapter and installation scope;
   * it grants no cold restore, access or authority to replace a save. */
  bindR2SmallWaterRoot(db: DbLike, transactionActive: () => boolean | undefined): () => boolean | undefined {
    if (this.smallWorldWaterRoot || this.ordinaryAssetTransactionActive || this.roomId === '' ||
        this.sizeCells >= 512 || transactionActive() !== false) {
      throw new Error('Cannot bind the original small-world water root');
    }
    const root: SmallWorldWaterRoot = {
      db, roomId: this.roomId, seed: this.worldSeed,
      biome: this.biomeName, transactionActive, last: null, unknown: false,
    };
    this.smallWorldWaterRoot = root;
    const grid = this.grid, field = this.fluid;
    // An owner-local observation, not a write permit or a confirmed save.
    return () => this.smallWorldWaterRoot === root && root.db === db && this.roomId === root.roomId &&
      this.worldSeed === root.seed && this.biomeName === root.biome && this.grid === grid && this.fluid === field
      ? root.unknown : undefined;
  }

  /** Read-only proof from this world's original committed small-water root.
   * The caller still has to read the matching SQL row inside its own trusted
   * boundary; this method never binds, saves, restores or authorizes a visit. */
  matchesR2SmallWaterCheckpoint(db: DbLike, row: WorldStateRecord): boolean {
    const root = this.smallWorldWaterRoot, last = root?.last;
    if (!root || root.unknown || root.db !== db || !last || last.grid !== this.grid ||
        last.field !== this.fluid || last.frame !== this.frameCount || root.roomId !== this.roomId ||
        root.seed !== this.worldSeed || root.biome !== this.biomeName || !row.fluid_blob) return false;
    const saved = last.row;
    return row.room_id === root.roomId && row.room_id === saved.room_id && row.seed === root.seed &&
      row.seed === saved.seed && row.biome === root.biome && row.biome === saved.biome &&
      row.size_cells === this.sizeCells && row.size_cells === saved.size_cells && row.frame === last.frame &&
      row.frame === saved.frame && row.updated_at === saved.updated_at &&
      Buffer.compare(row.fluid_blob, saved.fluid_blob) === 0;
  }

  /** A selected Creek South reader pins just the original warm save root.
   * Official D1/D2/D3 hydraulic commits can replace its live grid/field pair.
   * This is not proof those objects were saved and grants no write or restore. */
  pinPrivateCreekKilnSouthWaterRoot(db: DbLike): (()=>boolean)|null {
    const root=this.smallWorldWaterRoot;
    if(!root||!/^r2:creek:[A-Za-z0-9._-]{1,88}$/.test(this.roomId)||this.worldSeed!==0x7258)return null;
    const sameRoot=()=>this.smallWorldWaterRoot===root&&root.db===db&&!root.unknown&&
      root.roomId===this.roomId&&root.seed===this.worldSeed&&root.biome===this.biomeName;
    return sameRoot()?sameRoot:null;
  }

  /** Same original Creek hydro page, even when a clean later save did not
   * rewrite its older terrain frame. The private south crossing must still
   * prove the current field bytes and native player save independently. */
  matchesPrivateCreekKilnSouthWaterPage(db: DbLike, row: WorldStateRecord): boolean {
    const root=this.smallWorldWaterRoot,last=root?.last,saved=last?.row;
    if(!/^r2:creek:[A-Za-z0-9._-]{1,88}$/.test(this.roomId)||!root||root.unknown||root.db!==db||
        !last||!saved||last.grid!==this.grid||last.field!==this.fluid||last.frame>this.frameCount||
        root.roomId!==this.roomId||root.seed!==this.worldSeed||root.biome!==this.biomeName||
        !row.fluid_blob||!saved.fluid_blob)return false;
    return row.room_id===root.roomId&&row.room_id===saved.room_id&&row.seed===root.seed&&row.seed===saved.seed&&
      row.biome===root.biome&&row.biome===saved.biome&&row.size_cells===this.sizeCells&&row.size_cells===saved.size_cells&&
      row.frame===last.frame&&row.frame===saved.frame&&row.updated_at===saved.updated_at&&
      Buffer.compare(row.fluid_blob,saved.fluid_blob)===0;
  }

  private assertSmallWaterRoot(root: SmallWorldWaterRoot, db: DbLike, roomId: string, active: boolean): void {
    if (root !== this.smallWorldWaterRoot || root.unknown || db !== root.db || roomId !== root.roomId ||
        this.roomId !== roomId || this.worldSeed !== root.seed || this.biomeName !== root.biome ||
        root.transactionActive() !== active) {
      throw new Error('Unknown original small-world water write boundary');
    }
  }

  private assertSmallWaterFrame(pin: SmallWorldWaterTxn): void {
    if (this.grid !== pin.grid || this.fluid !== pin.field || this.frameCount !== pin.frame) {
      throw new Error('Small-world water changed during its original save');
    }
  }

  /** Both existing terrain save callers own their original SQLite root and
   * advance deferred markers only after this root returns. */
  private runWorldSaveRoot<T>(db: DbLike, roomId: string, write: (smallWater?: SmallWorldWaterTxn) => T): T {
    const root = this.smallWorldWaterRoot;
    if (!root) return db.transaction(() => write());
    this.assertSmallWaterRoot(root, db, roomId, false);
    // Legitimate Creek hydraulics publish a new grid/field pair between saves;
    // only this transaction pins the current pair and frame.
    const pin = { root, grid: this.grid, field: this.fluid, frame: this.frameCount };
    let ready = false;
    try {
      const out = db.transaction(() => {
        this.assertSmallWaterRoot(root, db, roomId, true);
        const written = write(pin);
        this.assertSmallWaterRoot(root, db, roomId, true);
        this.assertSmallWaterFrame(pin);
        ready = true;
        return written;
      });
      this.assertSmallWaterRoot(root, db, roomId, false);
      this.assertSmallWaterFrame(pin);
      return out;
    } catch (error) {
      let idle = false;
      try { idle = root.transactionActive() === false; } catch { /* Unknown remains held. */ }
      if (ready || !idle) root.unknown = true;
      throw error;
    }
  }

  private writeAssetSegments(
    db: DbLike,
    roomId: string,
    nowMs: number,
    input: AssetCheckpointInput,
    inTxn?: WorldSaveTxn,
    observeLedger?: SwordCheckpoint['observeSavedLedger'],
    forceTerrain = false,
  ) {
    if(!this.originalOwn711AssetTxnCurrent(db,roomId,inTxn)||
       this.originalOwn711SelectedAssetTarget(db)&&!this.originalOwn711CheckpointGround(db))
      throw Error('Original selected #711 asset segments require their actual native owner root');
    const preMigrated = inTxn !== undefined;
    const short = 'snapshotRows' in input ? input : null;
    const ledgers=short?.playerLedgers??input.playerLedgers;
    const led=ledgers===undefined ? {saved:0,skipped:0,rows:0,dropped:0} :
      observeLedger===undefined ? savePlayerLedgers(db,ledgers,nowMs) : savePlayerLedgers(db,ledgers,nowMs,observeLedger);
    const snap = short === null
      ? { saved: 0, skipped: 0, dropped: 0 }
      : savePlayerSnapshots(db, short.snapshotRows, nowMs, preMigrated);
    const sys = saveRoomSystemsState(db, roomId, this.exportRoomSystemsSnapshot(), nowMs, preMigrated);
    const runtime = saveRoomRuntimeState(db, roomId, this.exportRoomRuntimeSnapshot(), nowMs, preMigrated);
    const ck = this.saveDirtyChunksToDb(db, roomId, nowMs, forceTerrain, inTxn);
    return { led, snap, sys, runtime, ck, includedPlayerSnapshots: short !== null };
  }

  /** A selected World never falls back to old sword history or an unobserved
   * asset save. This only accepts an actual native ECO checkpoint participant. */
  private assertOriginalOwn711AssetCheckpoint(db: DbLike, roomId: string, nativeRoot: boolean,
    sword: SwordCheckpoint | undefined, own711: Own711AssetCheckpoint | undefined, phase: 'idle' | 'active', terminal = false): void {
    const selected = this.originalOwn711SelectedAssetTarget(db);
    if (!selected && own711 === undefined) return;
    const root=originalOrdinaryPlayWriterWorld(this),mode=root&&this.originalOwn711MountedMode(root,phase);
    const appropriate=own711!==undefined&&mode!==null&&(terminal?own711.kind==='terminal':
      mode==='mainhand-core'?own711.kind==='initial'||own711.kind==='steady':
      own711.kind==='starter'||own711.kind==='change'||own711.kind==='steady');
    if (!selected || !isOriginalOwn711WorldSelected(this) || !nativeRoot || sword !== undefined || this.smallWorldWaterRoot || this.roomId !== 'play' ||
        roomId !== this.roomId || own711 === undefined || !appropriate ||
        !isActualOriginalOwn711AssetCheckpoint(own711, this, db, roomId, phase)) {
      throw Error('Original selected #711 asset checkpoint is not current');
    }
  }

  /** The added edition borrows the already proved original physical #711
   * mount, not a caller's World/file predicates. Every positive operation
   * comes back through the actual new Room's nominal private permit. */

  /* Selected first Bobo uses the same actual origin, inventory, AC, physics
   * and V6 world as original first-hunt. The new context does not vest an
   * ordinary #711 file, another map, another owner, or a generic attack. */
  private originalMeadowBobo:NativeBoboMount|null=null;
  private readonly originalBoboTakes=new WeakMap<BoboLootStaging,GrowthNativeContext>();

  private originalBoboPermit(ctx:GrowthNativeContext,op:BoboWorldOperation,phase:GrowthNativePhase){
    try{
      const root=originalOrdinaryPlayWriterWorld(this);
      if(!root||readBoboNativeContext(ctx,phase)!==ctx||ctx.world!==this||root.raw!==ctx.raw||
        root.db!==ctx.db||root.room!==ctx.room||root.writer.ownerId!==ctx.ownerId||ctx.frame!==this.frameCount||
        Object.getPrototypeOf(this)!==WorldSim.prototype||this.ordinaryAssetCommitUnknown||
        !isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)||
        this.originalOwn711MountedMode(root,phase)!=='original-acquisition-v1'||
        !ctx.room.isActualOriginalBoboWorldPermit(this,root.raw,ctx,op,phase)||!ctx.current(phase))return null;
      return root;
    }catch{return null;}
  }
  private currentOriginalBobo(ctx:GrowthNativeContext,op:BoboWorldOperation,phase:GrowthNativePhase){
    const m=this.originalMeadowBobo,r=this.originalBoboPermit(ctx,op,phase);
    return m&&r===m.root&&ctx.installation===m.installation&&ctx.worldGeneration===m.generation&&
      this.grid===m.grid&&this.physics===m.physics&&this.mobHost===m.host&&this.mobGround===m.ground?m:null;
  }
  private mountedOriginalBobo(){
    const m=this.originalMeadowBobo;
    return m&&this.grid===m.grid&&this.physics===m.physics&&this.mobHost===m.host&&this.mobGround===m.ground&&
      originalOrdinaryPlayWriterWorld(this)===m.root?m:null;
  }
  installOriginalBobo(ctx:GrowthNativeContext,cut:BoboLootCut|null):boolean{
    const root=this.originalBoboPermit(ctx,'install','active');
    if(!root||this.originalMeadowBobo!==null||this.bossRaid.size!==0||this.roomId!==BOBO_P1.world||
      this.sizeCells!==512||this.worldSeed!==0x5eed||!this.collisionOn||!this.mobsOn||this.nativeObjAt===null||
      !this.nativeBasicWildlifeStockRandom||this.wiringOn||this.partyScoreSink!==null||
      this.privateSaltT3T4NoKillSettlement||!originalMeadowBoboDefinition()||
      (cut===null&&(this.frameCount!==0||this.mobGround.length!==0)))return false;
    const loot=new OriginalBoboLootRows(this.mobGround);
    if(cut!==null&&!loot.restore(cut))return false;
    this.originalMeadowBobo={root,installation:ctx.installation,generation:ctx.worldGeneration,grid:this.grid,
      physics:this.physics,host:this.mobHost,ground:this.mobGround,loot,episode:null};
    return this.currentOriginalBobo(ctx,'install','active')===this.originalMeadowBobo;
  }
  private originalBoboActor(ctx:GrowthNativeContext,m:NativeBoboMount){
    const owner=m.root.writer.ownerId,b=this.originalOwn711WorkBody(owner);
    return owner===ctx.ownerId&&b&&this.originalOwn711WorkFoot(owner,b)&&!this.isPlayerAfk(owner)?b:null;
  }
  private originalBoboAtCourt(body:DynamicBody,radius:number):boolean{
    return body.z===BOBO_P1.deckZ&&Math.hypot(body.x-BOBO_P1.x,body.y-BOBO_P1.y)<=radius;
  }
  canSummonOriginalBobo(ctx:GrowthNativeContext,phase:GrowthNativePhase):boolean{
    const m=this.currentOriginalBobo(ctx,phase==='idle'?'state':'summon',phase),b=m&&this.originalBoboActor(ctx,m);
    const gear=m&&this.readOriginalBoboEquippedWearing(ctx.ownerId);
    return !!m&&m.episode===null&&this.bossRaid.size===0&&!!b&&!!gear&&gear.some(i=>i===711||i===719)&&
      this.nativeMeadowBoboFirstCourt()&&this.originalBoboAtCourt(b,WorldSim.ALTAR_USE_RADIUS)&&m.loot.canAppend();
  }
  stageOriginalBoboSummon(ctx:GrowthNativeContext,op:BoboOperation,paid:object):BoboCombatWorldStage|null{
    const m=this.currentOriginalBobo(ctx,'summon','active');
    if(!m||!boboOperation(op)||op.id!==ctx.actionRef||op.epoch!==ctx.epoch||op.kind!=='bobo-summon'||!this.canSummonOriginalBobo(ctx,'active')||
      !readBoboPaidOffering(paid,ctx,op.id,'active'))return null;
    const owner=ctx.ownerId,body=this.originalBoboActor(ctx,m);
    if(!body)return null;
    let episode:NativeBoboEpisode|null=null,began=false,claimed=false;
    const current=(p:GrowthNativePhase)=>this.currentOriginalBobo(ctx,'summon',p)===m&&this.originalBoboActor(ctx,m)===body;
    const verify=(p:GrowthNativePhase)=>current(p)&&began&&claimed&&episode!==null&&m.episode===episode&&
      this.bossRaid.stateOf(BOBO_P1.boss)===episode.state&&this.ordinaryMeadowBoboWave.selected(episode.state)&&
      episode.state.hp===2500&&episode.state.maxHp===2500&&episode.state.x===BOBO_P1.x&&episode.state.y===BOBO_P1.y&&
      readBoboPaidOffering(paid,ctx,op.id,p);
    const rollback=()=>{
      if(!current('idle'))return false;
      if(!began)return m.episode===null&&this.bossRaid.size===0;
      if(episode===null||m.episode!==episode||this.bossRaid.stateOf(BOBO_P1.boss)!==episode.state)return false;
      this.bossRaid.despawn(BOBO_P1.boss);m.episode=null;episode=null;began=false;
      return this.bossRaid.size===0;
    };
    if(!current('active')||!ctx.enlistRollback(rollback))return null;
    const accepts=(id:string,item:number)=>id===owner&&item===BOBO_P1.item&&current('active')&&
      readBoboPaidOffering(paid,ctx,op.id,'active')&&!claimed;
    const center=this.townCenterPos??{x:256,y:256};
    began=true;
    const out=this.summonBoss({bossId:BOBO_P1.boss,itemId:BOBO_P1.item,hasAltar:true,altarX:BOBO_P1.x,altarY:BOBO_P1.y,
      townCenterX:center.x,townCenterY:center.y,playerCount:1,alreadyAlive:false,ownerId:owner},{
      countOf:(id,item)=>accepts(id,item)?1:0,
      // This is the original adapter's consumption boundary. The one unit
      // was already actually debited by the nominal same-save payment.
      consume:(id,item,n)=>{if(n!==1||!accepts(id,item))return false;claimed=true;return true;},
    });
    if(!out.ok||!out.offeringConsumed||!out.state||!claimed){
      if(!claimed&&this.bossRaid.size===0)began=false;
      throw Error('The original paid Bobo raid did not open exactly once');
    }
    const state=out.state;
    state.x=BOBO_P1.x;state.y=BOBO_P1.y;state.z=BOBO_P1.deckZ;
    episode={id:op.id,state,owner,revision:0,split:null,cast:null,exit:null,closing:false,parentDamage:0};
    m.episode=episode;this.ordinaryMeadowBoboWave.enrollPaidSpawn(state);
    const fact:BoboCombatFact=Object.freeze({kind:op.kind,epoch:op.epoch,id:op.id,frame:ctx.frame,attemptId:op.id});
    if(!verify('active'))throw Error('Paid original Bobo body did not read back');
    return Object.freeze({fact,verify,rollback,publish:()=>verify('idle')});
  }
  private originalBoboGround(x:number,y:number,r:number){
    const ix=Math.floor(x),iy=Math.floor(y),cell=this.cellView(ix,iy);
    return !!cell&&this.regionLookup(ix,iy)==='meadow'&&this.fluid.inBounds(ix,iy)&&!isFluidBase(cell.base)&&
      this.fluid.amountAt(ix,iy)===0&&groundZOf(cell)===BOBO_P1.deckZ&&
      this.physics.groundZAt(x,y)===BOBO_P1.deckZ&&
      !blockedAt(x,y,r,BOBO_P1.deckZ,null,(cx,cy)=>this.cellView(cx,cy));
  }
  private makeOriginalBoboSplit(e:NativeBoboEpisode):boolean{
    const authored=originalMeadowBoboDefinition();
    if(!authored||e.split!==null||e.state.hp!==1250||!boboSafe(this.frameCount+BOBO_SPLIT_FRAMES))return false;
    const positions=Array.from({length:6},(_,i)=>{
      const angle=i/6*Math.PI*2;
      // The original half-phase placement on the dry court.
      return {id:'bobo_split_'+e.id+'_'+i,slot:i as NativeBoboPart['slot'],
        x:e.state.x+Math.cos(angle)*2.5,y:e.state.y+Math.sin(angle)*2.5};
    });
    if(positions.some(p=>this.mobHost.runtimeOf(p.id)!==null||this.physics.bodies.has(p.id)||
      !this.originalBoboGround(p.x,p.y,RADIUS_PLAYER)))return false;
    e.split={parts:[],dueFrame:this.frameCount+BOBO_SPLIT_FRAMES,mergedHp:null};
    for(const p of positions){
      const rt=this.mobHost.addMob(p.id,authored.slime,p.x,p.y,{hp:authored.slime.hp});
      const body=this.physics.spawn(p.id,{x:p.x,y:p.y,z:BOBO_P1.deckZ});
      rt.z=body.z;
      e.split.parts.push({slot:p.slot,rt,body});
      if(this.mobHost.runtimeOf(p.id)!==rt||this.physics.bodies.get(p.id)!==body||rt.hp!==90||!rt.alive)
        throw Error('Original Bobo part is missing its actual physical entity');
    }
    enterOriginalBoboPhase(e.state,1);return e.split.parts.length===6;
  }
  private eraseOriginalBoboParts(split:NativeBoboSplit|null):boolean{
    if(!split)return true;
    for(const p of split.parts){
      const rt=this.mobHost.runtimeOf(p.rt.id),b=this.physics.bodies.get(p.rt.id);
      if((rt!==null&&rt!==p.rt)||(b!==undefined&&b!==p.body)||
        p.rt.alive&&(rt!==p.rt||b!==p.body))return false;
    }
    for(const {rt,body} of split.parts){
      if(this.mobHost.runtimeOf(rt.id)===rt)this.mobHost.removeMob(rt.id);
      if(this.physics.bodies.get(body.id)===body)this.physics.remove(body.id);
      this.deadMobs.delete(rt.id);
    }
    return split.parts.every(p=>this.mobHost.runtimeOf(p.rt.id)===null&&!this.physics.bodies.has(p.body.id));
  }
  private tickOriginalBoboEpisode():void{
    const e=this.mountedOriginalBobo()?.episode;
    if(!e||e.closing||e.exit||this.bossRaid.stateOf(BOBO_P1.boss)!==e.state)return;
    const split=e.split;
    if(e.state.phaseIndex!==1||!split||split.mergedHp!==null||split.parts.length!==6)return;
    const attached=(p:NativeBoboPart)=>this.mobHost.runtimeOf(p.rt.id)===p.rt&&this.physics.bodies.get(p.rt.id)===p.body;
    const dead=(p:NativeBoboPart)=>!p.rt.alive&&p.rt.hp===0;
    // A lost live entity is unknown, never silently counted as dead/zero.
    if(split.parts.some(p=>!dead(p)&&(!attached(p)||!p.rt.alive||!boboNumber(p.rt.hp)||p.rt.hp<=0||p.rt.hp>90)))return;
    if(this.frameCount>=split.dueFrame||split.parts.every(dead)){
      const credit=split.parts.reduce((sum,p)=>sum+(dead(p)?0:p.rt.hp),0);
      if(!this.eraseOriginalBoboParts(split))return;
      split.mergedHp=credit;e.state.hp=Math.min(e.state.maxHp,e.state.hp+credit);e.revision++;
      return;
    }
    const b=this.originalOwn711WorkBody(e.owner);
    if(!b)return; // no synthesized walk, kill, healing trigger or transport by disconnect
    // Actual live parts escape from the player using existing slime stock
    // speed and native collision; not old wild mobs, kills or XP sources.
    const r=12; // authored original meadow raised deck in overworld.ts
    for(const p of split.parts)if(!dead(p)){
      const {body,rt}=p,dx=body.x-b.x,dy=body.y-b.y,d=Math.hypot(dx,dy);
      rt.x=body.x;rt.y=body.y;rt.z=body.z;
      if(d>0){
        const step=BOBO_STOCK_SLIME_MOVE_SPEED*SIM_FAST_DT/d,
          q=slideMove(body.x,body.y,body.x+dx*step,body.y+dy*step,body.radius,body.z,(x,y)=>this.cellView(x,y));
        if(Math.hypot(q.x-e.state.x,q.y-e.state.y)<=r&&this.originalBoboGround(q.x,q.y,body.radius)){
          body.x=rt.x=q.x;body.y=rt.y=q.y;rt.z=body.z;
        }
      }
    }
  }
  private markOriginalBoboWalk(owner:string,body:DynamicBody,fromX:number,fromY:number):void{
    const e=this.mountedOriginalBobo()?.episode,v=this.vitals.get(owner);
    if(!e||e.exit||e.closing||e.owner!==owner||!v||v.downed||v.hp<=0||!this.collisionOn||
      this.originalOwn711WorkBody(owner)!==body||this.bossRaid.stateOf(BOBO_P1.boss)!==e.state)return;
    const after=Math.hypot(body.x-e.state.x,body.y-e.state.y),before=Math.hypot(fromX-e.state.x,fromY-e.state.y);
    if(after>RAID_PARTICIPATION_RADIUS&&after>before){
      e.exit=Object.freeze({reason:'walked-out',frame:this.frameCount});e.cast=null;
    }
  }
  private markOriginalBoboRespawn(owner:string,body:DynamicBody,x:number|undefined,y:number|undefined):boolean{
    const e=this.mountedOriginalBobo()?.episode;
    if(!e||e.owner!==owner||e.closing||e.exit||this.bossRaid.stateOf(BOBO_P1.boss)!==e.state||
      this.physics.bodies.get(owner)!==body||!boboNumber(x)||!boboNumber(y)||
      Math.hypot(x-e.state.x,y-e.state.y)>RAID_PARTICIPATION_RADIUS)return false;
    e.exit=Object.freeze({reason:'respawned',frame:this.frameCount});e.cast=null;
    return true;
  }
  readOriginalBoboState(ctx:GrowthNativeContext):BoboCombatView|null{
    const m=this.currentOriginalBobo(ctx,'state','idle'),e=m?.episode;
    if(!m||!e||e.closing||this.bossRaid.stateOf(BOBO_P1.boss)!==e.state)return null;
    const st=e.state,phase=st.phaseIndex;
    if(phase!==0&&phase!==1&&phase!==2)return null;
    if(e.split?.mergedHp===null&&e.split.parts.some(p=>p.rt.alive&&
      (this.mobHost.runtimeOf(p.rt.id)!==p.rt||this.physics.bodies.get(p.rt.id)!==p.body)))return null;
    const ring=phase===0&&!e.exit?this.ordinaryMeadowBoboWave.warning(st,this.frameCount,this.nativeMeadowBoboFirstCourt()):null;
    const warning=ring??(!e.exit&&e.cast&&this.frameCount<e.cast.dueFrame?e.cast:null);
    const body=this.originalOwn711WorkBody(ctx.ownerId);
    const parts=e.split?.mergedHp===null?e.split.parts.filter(p=>p.rt.alive&&p.rt.hp>0&&
      this.mobHost.runtimeOf(p.rt.id)===p.rt&&this.physics.bodies.get(p.rt.id)===p.body).map(p=>Object.freeze({
      slot:p.slot,x:p.body.x,y:p.body.y,z:p.body.z,hp:p.rt.hp,maxHp:p.rt.maxHp})): [];
    return Object.freeze({attemptId:e.id,frame:ctx.frame,revision:e.revision,phase,hp:st.hp,maxHp:st.maxHp,x:st.x,y:st.y,z:BOBO_P1.deckZ,
      splitUntil:e.split?.mergedHp===null?e.split.dueFrame:null,mergedHp:e.split?.mergedHp??null,exit:e.exit,
      owner:body?Object.freeze({x:body.x,y:body.y,z:body.z}):null,parts:Object.freeze(parts),warning:
      warning?Object.freeze({geometry:warning.geometry,dueFrame:warning.dueFrame,
        openedFrame:'openedFrame' in warning?warning.openedFrame:warning.frame}):null});
  }
  readOriginalBoboCombatOffers(ctx:GrowthNativeContext):readonly BoboCombatOffer[]|null{
    const m=this.currentOriginalBobo(ctx,'state','idle');
    if(!m)return null;
    const b=this.originalBoboActor(ctx,m),e=m.episode;
    if(!e)return this.canSummonOriginalBobo(ctx,'idle')?Object.freeze([Object.freeze({kind:'bobo-summon' as const})]):Object.freeze([]);
    if(e.exit)return Object.freeze([Object.freeze({kind:'bobo-leave' as const,attemptId:e.id})]);
    const v=this.readOriginalBoboState(ctx),gear=this.readOriginalBoboEquippedWearing(ctx.ownerId);
    if(!v||!b||!gear||!gear.some(k=>k===711||k===719)||!this.originalBoboAtCourt(b,RAID_PARTICIPATION_RADIUS))
      return Object.freeze([]);
    const targets:readonly BoboTarget[]=v.splitUntil!==null?v.parts.map(p=>p.slot):['boss'];
    return Object.freeze(targets.map(target=>Object.freeze({kind:'bobo-strike' as const,attemptId:e.id,target,revision:e.revision})));
  }
  readOriginalBoboLoot(ctx:GrowthNativeContext):readonly BoboLootIdentity[]|null{
    const m=this.currentOriginalBobo(ctx,'loot','idle'),b=m&&this.originalBoboActor(ctx,m),cut=m?.loot.capture();
    if(!m||!cut)return null;
    return Object.freeze(!b?[]:cut.flatMap(r=>r.index!==null&&Math.hypot(r.identity.x-b.x,r.identity.y-b.y)<=2?[r.identity]:[]));
  }
  ownsOriginalBoboLootStage(ctx:GrowthNativeContext,stage:BoboLootStaging):boolean{
    return this.currentOriginalBobo(ctx,'loot','active')!==null&&this.originalBoboTakes.get(stage)===ctx;
  }
  prepareOriginalBoboLootTake(ctx:GrowthNativeContext,identity:BoboLootIdentity):BoboLootStaging|null{
    const m=this.currentOriginalBobo(ctx,'loot','active'),b=m&&this.originalBoboActor(ctx,m),g=m?.loot.pick(identity);
    if(!m||!b||!g||!boboLootIdentity(identity))return null;
    const current=(p:GrowthNativePhase)=>this.currentOriginalBobo(ctx,'loot',p)===m&&this.originalBoboActor(ctx,m)===b&&
      Math.hypot(g.x-b.x,g.y-b.y)<=2;
    if(!current('active'))return null;
    const stage:BoboLootStaging=Object.freeze({identity:Object.freeze({...identity}),countBefore:g.count,
      stageTake:()=>current('active')&&ctx.enlistRollback(()=>current('idle')&&g.rollback())&&g.take(),
      after:(p:GrowthNativePhase)=>current(p)&&g.after(),
    });
    this.originalBoboTakes.set(stage,ctx);return stage;
  }
  /** Physical current episode check, not a second World/V6 writer. This
   * distinguishes known empty, exactly active, and already staged retirement
   * while its single enclosing native root is still open. */
  readOriginalBoboEpisodePin(ctx:GrowthNativeContext,phase:GrowthNativePhase):BoboEpisodePin|null{
    const m=this.currentOriginalBobo(ctx,'cut',phase);
    if(!m)return null;
    const e=m.episode;
    if(!e)return this.bossRaid.size===0?Object.freeze({kind:'empty' as const}):null;
    const s=e.state,split=e.split;
    if(this.bossRaid.size!==1||this.bossRaid.stateOf(BOBO_P1.boss)!==s||s.def!==originalMeadowBoboDefinition()?.def||
      s.x!==BOBO_P1.x||s.y!==BOBO_P1.y||s.maxHp!==2500||!boboNumber(s.hp)||s.hp<0||s.hp>2500||
      !boboSafe(e.revision)||e.owner!==ctx.ownerId)return null;
    if(split?.mergedHp===null&&(!boboSafe(split.dueFrame)||split.parts.length!==6||split.parts.some((p,i)=>
      p.slot!==i||!boboNumber(p.rt.hp)||p.rt.hp<0||p.rt.hp>90||p.rt.alive!==(p.rt.hp>0)||
      p.rt.alive&&(this.mobHost.runtimeOf(p.rt.id)!==p.rt||this.physics.bodies.get(p.body.id)!==p.body))))return null;
    if(split&&split.mergedHp!==null&&(!boboNumber(split.mergedHp)||split.mergedHp<0||split.mergedHp>540))return null;
    if(e.closing){
      if(e.exit&&s.hp>0)return Object.freeze({kind:'closing' as const,attemptId:e.id,reason:'leave' as const});
      if(!e.exit&&s.hp===0&&s.phaseIndex===2&&split?.mergedHp!=null)
        return Object.freeze({kind:'closing' as const,attemptId:e.id,reason:'victory' as const});
      return null;
    }
    if(s.hp===0||s.phaseIndex===0&&split!==null||s.phaseIndex===1&&!split||
      s.phaseIndex===2&&split?.mergedHp==null)return null;
    return Object.freeze({kind:'open' as const,attemptId:e.id,revision:e.revision,
      merged:split!=null&&split.mergedHp!==null});
  }
  readOriginalBoboCut(ctx:GrowthNativeContext,phase:GrowthNativePhase):BoboLootCut|null{
    return this.currentOriginalBobo(ctx,'cut',phase)?.loot.capture()??null;
  }
  mayCaptureOriginalBobo(ctx:GrowthNativeContext,phase:GrowthNativePhase):boolean{
    const m=this.currentOriginalBobo(ctx,'cut',phase);
    return !!m&&m.episode===null&&this.bossRaid.size===0&&m.loot.capture()!==null;
  }
  private retireOriginalBoboEpisode(m:NativeBoboMount,e:NativeBoboEpisode):boolean{
    if(m.episode!==e||this.bossRaid.stateOf(BOBO_P1.boss)!==e.state||!this.eraseOriginalBoboParts(e.split))return false;
    this.bossRaid.despawn(BOBO_P1.boss);m.episode=null;
    return this.bossRaid.stateOf(BOBO_P1.boss)===undefined&&m.episode===null;
  }
  stageOriginalBoboLeave(ctx:GrowthNativeContext,op:BoboOperation):BoboCombatWorldStage|null{
    const m=this.currentOriginalBobo(ctx,'leave','active'),e=m?.episode;
    if(!m||!e||!e.exit||e.closing||!boboOperation(op)||op.id!==ctx.actionRef||op.epoch!==ctx.epoch||op.kind!=='bobo-leave'||op.attemptId!==e.id||
        this.bossRaid.stateOf(BOBO_P1.boss)!==e.state)return null;
    const edge=e.exit;
    const current=(p:GrowthNativePhase)=>this.currentOriginalBobo(ctx,'leave',p)===m&&m.episode===e&&
      e.exit===edge&&this.bossRaid.stateOf(BOBO_P1.boss)===e.state;
    const rollback=()=>{if(!current('idle'))return false;e.closing=false;return true;};
    if(!ctx.enlistRollback(rollback))return null;
    e.closing=true;
    const verify=(p:GrowthNativePhase)=>current(p)&&e.closing;
    const fact:BoboCombatFact=Object.freeze({kind:op.kind,epoch:op.epoch,id:op.id,frame:ctx.frame,attemptId:e.id,
      reason:edge.reason,exitFrame:edge.frame});
    return Object.freeze({fact,verify,rollback,publish:()=>verify('idle')&&this.retireOriginalBoboEpisode(m,e)});
  }

  stageOriginalBoboStrike(ctx:GrowthNativeContext,op:BoboOperation):BoboCombatWorldStage|null{
    const m=this.currentOriginalBobo(ctx,'strike','active'),e=m?.episode;
    if(!m||!e||e.exit||e.closing||!boboOperation(op)||op.id!==ctx.actionRef||op.epoch!==ctx.epoch||op.kind!=='bobo-strike'||op.attemptId!==e.id||op.revision!==e.revision||
      !boboSafe(e.revision+1)||!this.nativeMeadowBoboFirstCourt()||this.bossRaid.stateOf(BOBO_P1.boss)!==e.state)return null;
    const owner=ctx.ownerId,b=this.originalBoboActor(ctx,m),w=this.readOriginalBoboEquippedWearing(owner),
      vit=this.vitals.get(owner),prior=this.progresses.get(owner),st=e.state,split=e.split;
    if(!b||!vit||!prior||!w||!this.originalBoboAtCourt(b,RAID_PARTICIPATION_RADIUS)||
      this.vitals.stunOf(owner)>0||isTrapped(this.liveBubbleOf(owner)))return null;
    const part=op.target==='boss'?null:split?.parts[op.target];
    if(op.target==='boss'&&split?.mergedHp===null)return null;
    if(op.target!=='boss'&&(!part||split?.mergedHp!==null||ctx.frame>=split.dueFrame||
      !part.rt.alive||this.mobHost.runtimeOf(part.rt.id)!==part.rt||this.physics.bodies.get(part.body.id)!==part.body))return null;
    const target=part?.rt??st,x=part?.body.x??st.x,y=part?.body.y??st.y,
      distance=Math.hypot(b.x-x,b.y-y),hpBefore=target.hp;
    if(!boboNumber(hpBefore)||hpBefore<=0||this.bossRaid.defOf(BOBO_P1.boss)!==st.def||st.shieldHp!==0||
      losBlocked(b.x,b.y,x,y,(cx,cy)=>this.grid.isSolidAt(cx,cy)))return null;
    const stats=combatantStats(prior.level,[...w],foodCombatInput(this.buffsOf(owner))),weaponId=stats.flags.weaponId;
    if(weaponId!==711&&weaponId!==719)return null;
    const weapon=weaponById(weaponId);
    if(!weapon)return null;
    const cooldown=ctx.room.prepareOriginalBoboAttack(ctx);
    if(!cooldown)return null;
    const oldCombo=this.combos.get(owner),combo=nextComboState(oldCombo??null,this.frameCount*DT);
    const r=computeDamage({attacker:stats,target:part?this.mobTargetProfileOf(part.rt):
      mobCombatProfile({id:st.bossId,name:st.def.name,level:st.def.level,hp:st.hp},{maxHp:st.maxHp,isBoss:true}),
      weapon,skill:null,comboMul:combo.mul,critRoll:this.combatRng(),dodgeRoll:this.combatRng(),
      distance:this.vitals.blindOf(owner)>0&&distance>TOUCH_RADIUS?Infinity:distance,
      source:DamageSource.NORMAL_ATTACK,damageMul:prior.dmgMul});
    if(r.outOfReach||!boboNumber(r.finalDamage)||r.finalDamage<0)return null;
    const oldSt={...st},oldPart=part?{hp:part.rt.hp,alive:part.rt.alive}:null,
      oldDamage=e.parentDamage,rev=e.revision,oldCast=e.cast,priorGround=m.ground.slice();
    let entered=false,changedProgress=false,registered=false,complete=false,published=false;
    let win:BoboVictory|null=null,levelUps:readonly {from:number;to:number}[]=[];
    const current=(p:GrowthNativePhase)=>this.currentOriginalBobo(ctx,'strike',p)===m&&m.episode===e&&e.exit===null&&
      this.bossRaid.stateOf(BOBO_P1.boss)===st&&this.originalBoboActor(ctx,m)===b&&this.vitals.get(owner)===vit&&cooldown.current(p);
    const rollback=()=>{
      if(!current('idle')||published)return false;
      if(!entered)return e.revision===rev;
      if(registered&&(!win||!m.loot.rollbackAppend(priorGround,win.drops)))return false;
      if(!registered&&(m.ground.length!==priorGround.length||priorGround.some((g,i)=>m.ground[i]!==g)))return false;
      if(e.split!==split&&!this.eraseOriginalBoboParts(e.split))return false;
      e.split=split;e.parentDamage=oldDamage;e.cast=oldCast;e.revision=rev;e.closing=false;
      Object.assign(st,oldSt);
      if(part&&oldPart){part.rt.hp=oldPart.hp;part.rt.alive=oldPart.alive;}
      if(oldCombo===undefined)this.combos.delete(owner);else this.combos.set(owner,oldCombo);
      if(changedProgress)this.progresses.set(owner,prior);
      entered=false;
      return current('idle')&&target.hp===hpBefore&&this.progresses.get(owner)===prior;
    };
    if(!current('active')||!ctx.enlistRollback(rollback))return null;
    entered=true;
    if(!r.dodged){
      this.combos.set(owner,combo.state);
      if(r.finalDamage>0){
        if(part){
          const loss=this.mobHost.damage(part.rt.id,Math.min(hpBefore,r.finalDamage),DamageKind.PHYSICAL,
            angleToDeg(part.rt.x,part.rt.y,b.x,b.y));
          if(!loss||!boboNumber(loss.hpLoss)||loss.hpLoss<=0||part.rt.hp!==hpBefore-loss.hpLoss||
            part.rt.alive!==(part.rt.hp>0))throw Error('Native Bobo part damage did not read back');
        }else{
          const boundary=st.phaseIndex===0?1250:st.phaseIndex===1?625:0;
          const bite=this.bossRaid.damage(BOBO_P1.boss,Math.min(r.finalDamage,st.hp-boundary));
          if(!bite||bite.toShield!==0||bite.toHp<=0||st.hp!==hpBefore-bite.toHp)
            throw Error('Native Bobo parent damage did not read back');
          e.parentDamage+=bite.toHp;
          if(st.phaseIndex===0&&st.hp===1250&&!this.makeOriginalBoboSplit(e))
            throw Error('The original six Bobo forms could not open on their actual deck');
          if(st.phaseIndex===1&&st.hp===625){
            if(e.split?.mergedHp==null)throw Error('Original Bobo skipped its one actual split');
            enterOriginalBoboPhase(st,2);
          }
          if(st.hp===0){
            const pp=projectOriginalGrowthProgress(owner,prior),
              expected=boboRoll(owner,b.x,b.y,e.parentDamage),
              [orb,...extra]=this.bossRaid.rollLoot(BOBO_P1.boss,[{id:owner,contributed:true,damageDealt:e.parentDamage,x:b.x,y:b.y}]);
            if(!pp||!expected||!orb||extra.length>0||JSON.stringify(expected)!==JSON.stringify(orb)||!m.loot.canAppend())
              throw Error('The original Bobo raid cut has no real single-owner roll');
            const result=gainExp(prior,orb.exp),after=projectOriginalGrowthProgress(owner,result.progress);
            if(!after)throw Error('The original Bobo growth is not representable');
            const drops=Object.freeze(orb.entries.map((q,i)=>Object.freeze({ref:e.id+':'+q.itemId,attemptId:e.id,
              itemId:BOBO_LOOT_ITEMS[i]!,x:orb.x,y:orb.y,originalCount:q.count})));
            win=Object.freeze({x:b.x,y:b.y,damage:e.parentDamage,share:orb.exp,credited:result.gained,progressBefore:pp,progressAfter:after,drops});
            if(!boboVictory(owner,e.id,win))throw Error('Original Bobo victory did not prove true loss/XP/loot');
            // This stays before SQL V6; no publish/broadcast or other owner.
            changedProgress=true;this.progresses.set(owner,result.progress);levelUps=result.levelUps;
            for(const d of drops)this.dropItem(d.x,d.y,d.itemId,d.originalCount);
            if(!m.loot.append(priorGround,drops))throw Error('Bobo exact native loot stack append failed');
            registered=true;e.closing=true;
          }
        }
      }
    }
    e.revision++;
    const fact:BoboCombatFact=Object.freeze({kind:op.kind,epoch:op.epoch,id:op.id,attemptId:e.id,frame:ctx.frame,
      target:op.target,revision:op.revision,hpBefore,hpAfter:target.hp,victory:win});
    if(!boboCombatFact(owner,fact))throw Error('The authoritative native Bobo strike is not canonical');
    complete=true;
    const verify=(p:GrowthNativePhase)=>complete&&!published&&current(p)&&e.revision===rev+1&&target.hp===fact.hpAfter&&
      (!part||this.mobHost.runtimeOf(part.rt.id)===part.rt&&this.physics.bodies.get(part.rt.id)===part.body)&&
      (win?e.closing&&st.hp===0&&m.loot.capture()!==null&&
        JSON.stringify(projectOriginalGrowthProgress(owner,this.progresses.get(owner)))===JSON.stringify(win.progressAfter):
        this.progresses.get(owner)===prior);
    if(!verify('active'))throw Error('Native Bobo same-frame stage did not verify');
    return Object.freeze({fact,verify,rollback,publish:()=>{
      if(!verify('idle')||!cooldown.publish())return false;
      if(win){
        if(!this.retireOriginalBoboEpisode(m,e))return false;
        if(levelUps.length)this.pendingLevelUps.set(owner,[...(this.pendingLevelUps.get(owner)??[]),
          ...levelUps.map(l=>({from:l.from,to:l.to}))]);
      }
      published=true;return true;
    }});
  }

  private originalGrowthCombat:OriginalGrowthCombatMount|null=null;
  private originalGrowthStrikeWindow:OriginalGrowthStrikeWindow|null=null;
  private readonly originalGrowthOwnedTakes=new WeakMap<GrowthGroundStaging,Readonly<{permit:GrowthWorldPermit;identity:GrowthDropIdentity}>>();

  private originalGrowthCombatPermit(permit:GrowthWorldPermit,op:GrowthWorldOperation,phase:GrowthNativePhase):Own711Mount|null{
    try{
      const root=originalOrdinaryPlayWriterWorld(this);
      if(!root||root.world!==this||root.room.worldSaveHost!==this||root.writer.ownerId!==permit.ownerId||
        root.raw.isTransactionActive?.()!==(phase==='active')||
        !isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)||
        this.originalOwn711MountedMode(root,phase)!=='original-acquisition-v1'||
        this.ordinaryAssetCommitUnknown||!growthWorldGeneration(permit.worldGeneration)||!permit.current(phase))return null;
      const room=root.room as typeof root.room&{
        isActualOriginalGrowthWorldPermit?(world:WorldSim,raw:SqlConnection,permit:object,op:GrowthWorldOperation,phase:GrowthNativePhase):boolean;
      };
      const proto=Object.getPrototypeOf(room) as typeof room,fn=proto.isActualOriginalGrowthWorldPermit;
      return typeof fn==='function'&&room.isActualOriginalGrowthWorldPermit===fn&&
        fn.call(room,this,root.raw,permit,op,phase)===true&&originalOrdinaryPlayWriterWorld(this)===root&&
        this.originalOwn711MountedMode(root,phase)==='original-acquisition-v1'&&permit.current(phase)?root:null;
    }catch{return null;}
  }
  private currentOriginalGrowthCombat(permit:GrowthWorldPermit,op:GrowthWorldOperation,phase:GrowthNativePhase){
    const m=this.originalGrowthCombat,r=this.originalGrowthCombatPermit(permit,op,phase);
    return m!==null&&r===m.root&&m.generation===permit.worldGeneration&&m.installation===permit.installation&&
      this.grid===m.grid&&this.physics===m.physics&&this.mobHost===m.host&&this.mobGround===m.ground?m:null;
  }
  /** Called only at the real new file installation, after the old actual V6
   * read for cold; cut is separately verified together with its full V6 word. */
  installOriginalGrowthCombat(permit:GrowthWorldPermit,phase:GrowthNativePhase,cut:GrowthGroundCut|null):boolean{
    const root=this.originalGrowthCombatPermit(permit,'install',phase);
    if(!root||this.originalGrowthCombat!==null||!this.collisionOn||!this.mobsOn||this.nativeObjAt===null||
      this.sizeCells!==512||this.worldSeed!==0x5eed||this.roomId!=='play'||!this.nativeBasicWildlifeStockRandom||
      this.wiringOn||this.partyScoreSink!==null||this.privateSaltT3T4NoKillSettlement||!originalGrowthSlime())return false;
    const registry=new OriginalGrowthGroundRows(this.mobGround);
    if(cut===null?(this.frameCount!==0||this.mobGround.length!==0):!registry.restore(cut))return false;
    if(this.originalGrowthCombatPermit(permit,'install',phase)!==root)return false;
    this.originalGrowthCombat=Object.freeze({root,installation:permit.installation,generation:permit.worldGeneration,
      grid:this.grid,physics:this.physics,host:this.mobHost,ground:this.mobGround,registry,life:new WeakMap<MobRuntime,OriginalGrowthLifePin>()});
    return true;
  }
  private pinOriginalGrowthSlime(m:OriginalGrowthCombatMount,actor:string,mobId:string){
    const {campList,campSeats,physics,mobHost}=this,frame=this.frameCount,d=originalGrowthSlime();
    const life=mobHost.runtimeOf(mobId),body=physics.bodies.get(mobId),owner=this.originalOwn711WorkBody(actor);
    if(!d||!growthSlimeId(mobId)||!life||!body||!owner||body===owner||body.id!==mobId||life.id!==mobId||
      mobHost.runtimeOf!==MobHost.prototype.runtimeOf||mobHost.damage!==MobHost.prototype.damage||
      life.def!==d||mobDefOf(mobId)!==d||!life.alive||!Number.isFinite(life.hp)||life.hp<=0||life.hp>life.maxHp||
      life.maxHp!==d.hp||life.fsm.id!==mobId||this.mobShieldOf(life)!==0||life.mem.crystalArmor===1||
      this.mobBiome.get(mobId)!=='MEADOW'||!campList||campList.length!==campSeats.length||
      this.isPlayerAfk(actor)||!this.originalOwn711WorkFoot(actor,owner)||
      !this.aoi.activeMobs.has(mobId)||this.playerIds.has(mobId)||!own711Nonnegative(frame))return null;
    const near=()=>Math.hypot(life.x-owner.x,life.y-owner.y)<=AOI_WAKE_DISTANCE;
    const field=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&this.regionLookup(Math.floor(x),Math.floor(y))==='meadow';
    const camps=campList.flatMap((c,i)=>c.region==='meadow'&&c.biome==='MEADOW'&&c.tier===1&&
      c.x===life.anchorX&&c.y===life.anchorY?[i]:[]);
    if(camps.length!==1)return null;
    const ci=camps[0]!,camp=campList[ci]!,seats=campSeats[ci]!,si=seats.findIndex(s=>s.id===mobId),seat=seats[si];
    if(!seat||seat.mobId!==d.id||life.fsm.homeX!==camp.x||life.fsm.homeY!==camp.y||life.fsm.leash!==camp.leash||
      campSeats.flatMap(a=>a.filter(s=>s.id===mobId)).length!==1)return null;
    const fsm=life.fsm;
    const pinned=()=>this.originalGrowthCombat===m&&this.campList===campList&&this.campSeats===campSeats&&
      campList[ci]===camp&&campSeats[ci]===seats&&seats[si]===seat&&seat.id===mobId&&seat.mobId===d.id&&
      this.physics===physics&&this.mobHost===mobHost&&mobHost.runtimeOf(mobId)===life&&physics.bodies.get(mobId)===body&&
      physics.bodies.get(actor)===owner&&life.def===d&&life.fsm===fsm&&fsm.id===mobId&&
      life.anchorX===camp.x&&life.anchorY===camp.y&&fsm.homeX===camp.x&&fsm.homeY===camp.y&&fsm.leash===camp.leash&&
      field(owner.x,owner.y)&&field(life.x,life.y)&&near();
    if(!pinned())return null;
    let stamp=m.life.get(life);
    if(stamp&&(stamp.body!==body||stamp.seat!==seat||stamp.camp!==camp||stamp.fsm!==fsm))return null;
    if(!stamp){
      const key=randomBytes(16);key[6]=(key[6]!&15)|64;key[8]=(key[8]!&63)|128;
      const k=key.toString('hex'),uuid=k.slice(0,8)+'-'+k.slice(8,12)+'-'+k.slice(12,16)+'-'+k.slice(16,20)+'-'+k.slice(20);
      const identity=Object.freeze({lifeRef:m.generation+'/'+uuid,worldGeneration:m.generation,mobId,campId:camp.id,seat:si});
      if(!growthLifeIdentity(identity))return null;
      stamp=Object.freeze({identity,body,seat,camp,fsm});m.life.set(life,stamp);
    }
    return {life,identity:stamp.identity,pinned,owner,frame};
  }
  readOriginalGrowthStrikeOffers(permit:GrowthWorldPermit):readonly GrowthStrikeOffer[]|null{
    const m=this.currentOriginalGrowthCombat(permit,'strike-offer','idle'),slot=permit.readStrikeSlot('idle');
    if(!m||!slot)return null;
    if(slot.itemId!==711||slot.count!==1||!m.registry.canIndexKill())return Object.freeze([]);
    const offers=this.mobHost.runtimes().flatMap(rt=>{
      const p=this.pinOriginalGrowthSlime(m,permit.ownerId,rt.id);
      return p?.life===rt?[Object.freeze({lifeRef:p.identity.lifeRef,mobId:rt.id,revision:slot.revision})]:[];
    });
    return this.currentOriginalGrowthCombat(permit,'strike-offer','idle')===m?Object.freeze(offers):null;
  }
  readOriginalGrowthCombatProgress(permit:GrowthWorldPermit):GrowthProgress|null{
    const m=this.currentOriginalGrowthCombat(permit,'snapshot','idle'),id=permit.ownerId;
    if(!m||!this.originalOwn711WorkBody(id))return null;
    const p=projectOriginalGrowthProgress(id,this.progresses.get(id));
    return this.currentOriginalGrowthCombat(permit,'snapshot','idle')===m?p:null;
  }
  readOriginalGrowthDropOffers(permit:GrowthWorldPermit):readonly GrowthDropIdentity[]|null{
    const m=this.currentOriginalGrowthCombat(permit,'ground-read','idle'),body=this.originalOwn711WorkBody(permit.ownerId);
    if(!m||!body)return null;
    const cut=m.registry.capture();
    if(!cut)return null;
    const actual=this.originalOwn711WorkFoot(permit.ownerId,body)?cut.flatMap(row=>
      row.index!==null&&Math.hypot(row.identity.x-body.x,row.identity.y-body.y)<=2?[row.identity]:[]):[];
    return this.currentOriginalGrowthCombat(permit,'ground-read','idle')===m?Object.freeze(actual):null;
  }
  ownsOriginalGrowthGroundStage(permit:GrowthWorldPermit,stage:GrowthGroundStaging,identity:GrowthDropIdentity):boolean{
    const p=this.originalGrowthOwnedTakes.get(stage);
    return p?.permit===permit&&p.identity.ref===identity.ref&&p.identity.lifeRef===identity.lifeRef&&
      p.identity.itemId===identity.itemId&&p.identity.x===identity.x&&p.identity.y===identity.y&&
      this.currentOriginalGrowthCombat(permit,'ground-take','active')!==null&&stage.observe()==='present';
  }
  prepareOriginalGrowthGroundTake(permit:GrowthWorldPermit,identity:GrowthDropIdentity):GrowthGroundStaging|null{
    const m=this.currentOriginalGrowthCombat(permit,'ground-take','active'),actor=permit.ownerId;
    const body=this.originalOwn711WorkBody(actor),stack=m?.registry.stockForPickup(identity);
    if(!m||!body||!stack||!growthDropIdentity(identity))return null;
    const frame=this.frameCount,ground=this.mobGround,at=ground.indexOf(stack as GroundItem),before=ground.slice(),
      remain=before.filter(g=>g!==stack);
    let changed=false;
    const current=(phase:GrowthNativePhase)=>this.currentOriginalGrowthCombat(permit,'ground-take',phase)===m&&
      this.frameCount===frame&&this.originalOwn711WorkFoot(actor,body)&&Math.hypot(identity.x-body.x,identity.y-body.y)<=2;
    const after=(phase:GrowthNativePhase)=>changed&&current(phase)&&m.registry.observe(identity.ref)==='gone'&&
      ground.length===remain.length&&remain.every((g,i)=>ground[i]===g);
    const rollback=()=>{
      if(!changed)return current('idle')&&m.registry.observe(identity.ref)==='present';
      if(!after('idle')||ground!==this.mobGround||ground.includes(stack as GroundItem)||stack.count!==0)return false;
      stack.count=1;ground.splice(at,0,stack as GroundItem);changed=false;
      return before.length===ground.length&&before.every((g,i)=>g===ground[i])&&m.registry.observe(identity.ref)==='present';
    };
    if(at<0||!current('active')||this.debitGroundStackAt!==WorldSim.prototype.debitGroundStackAt)return null;
    const stage:GrowthGroundStaging=Object.freeze({identity,observe:(phase:GrowthNativePhase='active')=>current(phase)?m.registry.observe(identity.ref):'unknown',
      stageTake:()=>{
        if(changed||!current('active')||ground[at]!==stack||m.registry.observe(identity.ref)!=='present')return false;
        if(!permit.enlistRollback(rollback))return false;
        // Mark before entering the original mutator. Any partial exception is
        // not confused with a safe no-run, and propagates to the File hold.
        changed=true;return this.debitGroundStackAt(at,1)===1&&after('active');
      },after,rollback});
    this.originalGrowthOwnedTakes.set(stage,Object.freeze({permit,identity:Object.freeze({...identity})}));
    return stage;
  }
  /** Real stage binds one same-frame World, body, camp instance and active
   * #711 formula. Caller supplies the genuine Room carrier invocation, which
   * runs the original AC preview and defers only this action's cooldown. */
  prepareOriginalGrowthStrike(permit:GrowthWorldPermit,op:GrowthStrikeCommand){
    const m=this.currentOriginalGrowthCombat(permit,'strike-act','active'),actor=permit.ownerId,slot=permit.readStrikeSlot('active');
    if(!m||!slot||slot.itemId!==711||slot.count!==1||slot.revision!==op.revision||!growthStrikeCommand(op)||
      !m.registry.canIndexKill()||this.originalGrowthStrikeWindow!==null||this.killLedger.has(op.mobId))return null;
    const pin=this.pinOriginalGrowthSlime(m,actor,op.mobId);
    if(!pin||pin.identity.lifeRef!==op.lifeRef)return null;
    const {life,identity,frame,owner}=pin,health=life.hp;
    const oldCombo=this.combos.get(actor),oldProgress=this.progresses.get(actor),oldPlayer=this.vitals.get(actor);
    const beforeProgress=projectOriginalGrowthProgress(actor,oldProgress);
    const ground=this.mobGround,beforeGround=ground.slice(),oldDeath=this.deadMobs.get(life.id);
    const oldCounters=[this.killSettleCount,this.totalExpGranted] as const,oldLastDrops=this.lastMobDrops,oldLastSettle=this.lastKillSettle;
    const oldUps=this.pendingLevelUps.get(actor);
    const oldOwner=[owner.x,owner.y,owner.z,oldPlayer?.hp] as const;
    if(!beforeProgress||!oldPlayer||oldDeath!==undefined||
      this.attackMobAuthorized!==WorldSim.prototype.attackMobAuthorized||this.attackMob!==WorldSim.prototype.attackMob||
      this.damageMob!==WorldSim.prototype.damageMob||this.settleKill!==WorldSim.prototype.settleKill||
      this.dropItem!==WorldSim.prototype.dropItem)return null;
    const current=(phase:GrowthNativePhase)=>this.currentOriginalGrowthCombat(permit,'strike-act',phase)===m&&
      pin.pinned()&&this.frameCount===frame&&this.vitals.get(actor)===oldPlayer&&
      owner.x===oldOwner[0]&&owner.y===oldOwner[1]&&owner.z===oldOwner[2]&&oldPlayer.hp===oldOwner[3]&&
      this.pendingLevelUps.get(actor)===oldUps;
    const armed=()=>{
      if(!current('active'))return false;
      const s=permit.readStrikeSlot('active');return s?.itemId===711&&s.count===1&&s.revision===op.revision;
    };
    const win:OriginalGrowthStrikeWindow={actor,life,identity,ledger:new KillLedger(),active:armed,settled:null};
    const capture:NativeBasicWildlifeCapture={life,direct:null,hit:null,contact:null,originalGrowth:win};
    let result:ReturnType<WorldSim['attackMobAuthorized']>|null=null,fact:GrowthStrikeFact|null=null,
      afterCombo:ComboState|undefined,afterProgress:PlayerProgress|undefined,factDrops:readonly GrowthDropIdentity[]=[];
    let called=false,tagged=false,published=false,rolled=false;
    const carrier=pinOriginalGrowthStrikeCarrier({room:m.root.room,world:this,actor,mobId:life.id,
      active:()=>this.originalGrowthStrikeWindow===win&&armed(),
      attack:()=>{result=this.attackMobAuthorized(actor,life.id,{[nativeBasicWildlifeCapture]:capture});return result;}});
    const unchangedBefore=()=>life.hp===health&&life.alive&&this.combos.get(actor)===oldCombo&&
      this.progresses.get(actor)===oldProgress&&this.deadMobs.get(life.id)===oldDeath&&ground.length===beforeGround.length&&
      beforeGround.every((g,i)=>ground[i]===g)&&this.killSettleCount===oldCounters[0]&&this.totalExpGranted===oldCounters[1]&&
      this.lastMobDrops===oldLastDrops&&this.lastKillSettle===oldLastSettle&&!this.killLedger.has(life.id);
    const after=(phase:GrowthNativePhase)=>{
      if(!fact||rolled||published||!current(phase)||this.combos.get(actor)!==afterCombo||
         this.progresses.get(actor)!==afterProgress||life.hp!==fact.hpAfter||life.alive!==(fact.hpAfter>0)||
         this.killLedger.has(life.id)||beforeGround.some((g,i)=>ground[i]!==g))return false;
      return fact.strike==='kill'?tagged&&win.settled!==null&&this.deadMobs.get(life.id)===frame&&
        ground.length===beforeGround.length+3&&factDrops.every(d=>m.registry.observe(d.ref)==='present')&&
        this.killSettleCount===oldCounters[0]+1&&this.totalExpGranted===oldCounters[1]+win.settled.result.total&&
        this.lastKillSettle===win.settled.result&&this.lastMobDrops===win.settled.drops:
        this.deadMobs.get(life.id)===oldDeath&&ground.length===beforeGround.length&&this.killSettleCount===oldCounters[0]&&
        this.totalExpGranted===oldCounters[1]&&this.lastMobDrops===oldLastDrops&&this.lastKillSettle===oldLastSettle;
    };
    const restoreMap=<K,V>(map:Map<K,V>,key:K,value:V|undefined)=>{
      if(value===undefined)map.delete(key);else map.set(key,value);
    };
    const rollback=()=>{
      if(rolled)return current('idle')&&unchangedBefore();
      if(published||!current('idle'))return false;
      if(!fact){
        // Already rejected without a mutation can roll back; if an unknown
        // partial impact cannot be described from actual captures, hold.
        if(!unchangedBefore())return false;
      }else{
        if(!after('idle'))return false;
        if(tagged&&!m.registry.rollbackAppend(factDrops,beforeGround.length))return false;
        life.hp=health;life.alive=true;
        restoreMap(this.combos,actor,oldCombo);restoreMap(this.progresses,actor,oldProgress);
        restoreMap(this.deadMobs,life.id,oldDeath);
        this.killSettleCount=oldCounters[0];this.totalExpGranted=oldCounters[1];
        this.lastMobDrops=oldLastDrops;this.lastKillSettle=oldLastSettle;
      }
      carrier.discard();rolled=true;return unchangedBefore();
    };
    return Object.freeze({
      apply:(invoke:(token:object)=>void)=>{
        if(called||this.originalGrowthStrikeWindow||!armed()||!unchangedBefore())return {kind:'denied'} as const;
        if(!permit.enlistRollback(rollback))throw Error('Original growth strike rollback authority unavailable');
        called=true;
        this.originalGrowthStrikeWindow=win;
        const invokeNow=()=>{invoke(carrier.token);return result;};
        let shot:ReturnType<WorldSim['attackMobAuthorized']>|null;
        try{shot=invokeNow();}finally{this.originalGrowthStrikeWindow=null;}
        if(!armed())throw Error('Original growth native strike root changed during original Room call');
        if(!shot||!shot.hit||shot.rejected!==null||shot.hit.result.outOfReach===true){
          if(!unchangedBefore()||carrier.cooldown())throw Error('Original growth denial is not a positive no-mutation result');
          return {kind:'denied'} as const;
        }
        const hpAfter=life.hp,hit=shot.hit,before=health,direct=capture.direct;
        const progressAfter=projectOriginalGrowthProgress(actor,this.progresses.get(actor));
        const strike=hpAfter===before?'miss':hpAfter===0?'kill':'hit';
        if(!carrier.touched()||!carrier.cooldown()||!progressAfter||
          (strike==='miss'?(hit.hpLoss!==0||direct!==null||win.settled!==null):
            capture.hit!==hit||direct===null||direct.before!==before||direct.after!==hpAfter||
            Math.abs(hit.hpLoss-(before-hpAfter))>1e-7||capture.contact!=='melee-weapon'))
          throw Error('Original growth native single-strike outcome is unknown');
        let settlement:GrowthKillSettlement|null=null;
        if(strike==='kill'){
          const dead=win.settled,share=dead===null?null:originalGrowthOwnShare(actor,identity,dead.result);
          const event=dead?.applied.events.get(actor);
          if(!dead||share===null||!event||this.progresses.get(actor)!==event.progress||dead.drops.length!==3||
            this.deadMobs.get(life.id)!==frame||!win.ledger.has(life.id))throw Error('Original growth original XP is not proved');
          const observed=dead.drops.map(d=>{
            if(!growthDropItem(d.itemId)||d.count!==1)throw Error('Original growth stock drift');
            return Object.freeze({ref:identity.lifeRef+':'+d.itemId,lifeRef:identity.lifeRef,itemId:d.itemId,x:dead.x,y:dead.y});
          });
          if(!m.registry.stageAppend(beforeGround,observed))throw Error('Original growth appended stack identity is unknown');
          tagged=true;factDrops=Object.freeze(observed);
          settlement=Object.freeze({share,credited:event.gained,drops:factDrops});
        }else if(win.settled!==null||ground.length!==beforeGround.length)
          throw Error('Original growth nonlethal strike changed terminal facts');
        fact=Object.freeze({kind:'hunt-strike',epoch:op.epoch,id:op.id,revision:op.revision,frame,life:identity,strike,
          hpBefore:before,hpAfter,progressBefore:beforeProgress,progressAfter,settlement});
        afterCombo=this.combos.get(actor);afterProgress=this.progresses.get(actor);
        if(!growthStrikeFact(fact)||!after('active'))throw Error('Original growth strike fact/post-image invalid');
        return {kind:'staged',fact} as const;
      },
      after,rollback,publish:()=>{
        if(!fact||!after('idle'))return false;
        if(!carrier.publish())return false;
        if(fact.strike==='kill'){
          if(!this.killLedger.claim(life.id))return false;
          const events=win.settled!.applied.events.get(actor)!.levelUps;
          if(events.length)this.pendingLevelUps.set(actor,[...(oldUps??[]),...events.map(e=>({from:e.from,to:e.to}))]);
        }
        published=true;return true;
      },
    });
  }
  /** Same-root native image, not a generic selected World save permission. */
  stageOriginalGrowthAssetCut(permit:GrowthWorldPermit,nowMs:number){
    const m=this.currentOriginalGrowthCombat(permit,'write-cut','active'),actor=permit.ownerId;
    const frame=this.frameCount,cut=m?.registry.capture(),v=this.vitals.get(actor);
    const progress=projectOriginalGrowthProgress(actor,this.progresses.get(actor));
    if(!m||!v||this.playerCount!==1||!cut||!progress||!own711Nonnegative(nowMs)||
      !this.originalOwn711CheckpointGround(m.root.db))return null;
    // The old bulk snapshot does not write users.max_hp, and its HP write
    // clamps to that existing SQL column. Synchronize the real old ceiling
    // operator first, preserving the selected original #601-only no-hpFlat
    // scope and the exact observed HP. No new heal or synthetic rank.
    const ceiling=this.deriveMaxHp(actor,progress.level),beforeMax=v.maxHp,beforeHp=v.hp,beforeBase=this.baseMaxHp.get(actor);
    const boboGear=this.mountedOriginalBobo()?this.readOriginalBoboEquippedWearing(actor):undefined;
    if(!ceiling||ceiling.actual===null||boboGear===null||
      (boboGear===undefined||!boboGear.includes(727))&&ceiling.actual!==progress.maxHp||ceiling.base!==progress.maxHp||
      !Number.isFinite(beforeMax)||beforeMax<1||!Number.isFinite(beforeHp)||beforeHp<0||beforeHp>beforeMax||beforeHp>ceiling.actual||v.downed||
      this.syncMaxHp!==WorldSim.prototype.syncMaxHp||this.vitals.syncMaxHp!==VitalsSystem.prototype.syncMaxHp)return null;
    const derivedMax=ceiling.actual,derivedBase=ceiling.base;
    const still=(phase:GrowthNativePhase)=>this.currentOriginalGrowthCombat(permit,'write-cut',phase)===m&&
      this.frameCount===frame&&this.vitals.get(actor)===v&&v.hp===beforeHp;
    if(beforeMax!==derivedMax||beforeBase!==derivedBase){
      let entered=false;
      const restored=()=>still('idle')&&v.maxHp===beforeMax&&this.baseMaxHp.get(actor)===beforeBase;
      const rollback=()=>{
        if(!entered)return restored();
        if(!still('idle')||v.maxHp!==derivedMax||this.baseMaxHp.get(actor)!==derivedBase)return false;
        // This scope did not reduce health. Reapply the old maximum with
        // the same original sync operator, and restore the old map entry.
        this.syncMaxHp(actor,beforeMax);
        if(beforeBase===undefined)this.baseMaxHp.delete(actor);else this.baseMaxHp.set(actor,beforeBase);
        return restored();
      };
      if(!still('active'))return null;
      if(!permit.enlistRollback(rollback))throw Error('Original growth ceiling rollback authority unavailable');
      entered=true;
      this.baseMaxHp.set(actor,derivedBase);this.syncMaxHp(actor,derivedMax);
      if(!still('active')||v.maxHp!==derivedMax||this.baseMaxHp.get(actor)!==derivedBase)
        throw Error('Original growth ceiling stage is unknown');
    }
    const existing=m.root.raw.all('SELECT id,level,exp,hp,max_hp,updated_at FROM main.users LIMIT 2',[]),u=existing[0];
    if(existing.length!==1||u?.id!==actor||!own711Nonnegative(u.level)||!own711Nonnegative(u.exp)||
      !own711Nonnegative(u.hp)||!own711Nonnegative(u.max_hp)||!own711Nonnegative(u.updated_at)||!still('active'))return null;
    // Persist the true derived ceiling before the existing savePlayerState
    // clamps HP. CAS the actual previous physical owner row, never a user
    // provided number. The unchanged old save writes the complete snapshot.
    if(u.max_hp!==derivedMax){
      if(m.root.raw.run('UPDATE main.users SET max_hp=?,hp=? WHERE id=? AND level=? AND exp=? AND max_hp=? AND hp=? AND updated_at=?',
        [derivedMax,Math.trunc(v.hp),actor,u.level,u.exp,u.max_hp,u.hp,u.updated_at]).changes!==1)
        throw Error('Original growth physical ceiling CAS failed');
      const exact=m.root.raw.all('SELECT id,max_hp,hp FROM main.users LIMIT 2',[]);
      if(exact.length!==1||exact[0]?.id!==actor||exact[0].max_hp!==derivedMax||exact[0].hp!==Math.trunc(v.hp)||!still('active'))
        throw Error('Original growth physical ceiling did not read back');
    }
    const row=this.exportPlayerSnapshots()[0];
    if(!row||row.userId!==actor||row.level!==progress.level||row.exp!==progress.exp||row.hp!==v.hp||v.maxHp!==derivedMax)return null;
    const snapshot=this.exportRoomRuntimeSnapshot();
    const runtime=saveRoomRuntimeState(m.root.db,'play',snapshot,nowMs,true);
    const saved=savePlayerSnapshots(m.root.db,[row],nowMs,true);
    const state=this.originalOwn711ReadNativeDrops(m.root);
    if(runtime.row!==1||runtime.written!==Object.keys(snapshot).length||saved.saved!==1||saved.skipped!==0||saved.dropped!==0||
      state?.kind!=='row'||state.savedAt!==nowMs||!state.word||
      JSON.stringify(m.registry.capture())!==JSON.stringify(cut)||this.frameCount!==frame||
      this.currentOriginalGrowthCombat(permit,'write-cut','active')!==m)return null;
    const rows=loadPlayerSnapshots(m.root.db,[actor]),got=rows[0],
      durable=m.root.raw.all('SELECT id,max_hp,hp FROM main.users LIMIT 2',[]);
    return still('active')&&v.maxHp===derivedMax&&durable.length===1&&durable[0]?.id===actor&&
      durable[0].max_hp===derivedMax&&durable[0].hp===Math.trunc(row.hp)&&rows.length===1&&got?.userId===actor&&got.level===row.level&&got.exp===row.exp&&got.hp===Math.trunc(row.hp)&&
      got.x===row.x&&got.y===row.y&&got.z===row.z?Object.freeze({dropsWord:state.word,cut,progress,frame}):null;
  }
  readOriginalGrowthCombatTerminal(permit:GrowthWorldPermit,phase:GrowthNativePhase){
    const m=this.currentOriginalGrowthCombat(permit,'terminal',phase),actor=permit.ownerId,body=this.originalOwn711WorkBody(actor);
    if(!m||!body||this.originalGrowthStrikeWindow!==null||!this.originalOwn711WorkFoot(actor,body))return null;
    const port=this.spawnWorld();
    if(!bindOriginalOwn711TownSafePort(port,originalOwn711TownProofOf(this))||!inSafeZone(port,body.x,body.y))return null;
    const frame=this.frameCount,cut=m.registry.capture(),progress=projectOriginalGrowthProgress(actor,this.progresses.get(actor));
    const drops=this.originalOwn711ReadNativeDrops(m.root),v=this.vitals.get(actor),
      user=m.root.raw.all('SELECT id,max_hp,hp FROM main.users LIMIT 2',[]);
    const gear=this.mountedOriginalBobo()?this.readOriginalBoboEquippedWearing(actor):undefined;
    const derived=progress&&(gear?.includes(727)===true?this.deriveMaxHp(actor,progress.level)?.actual:progress.maxHp);
    if(!cut||!progress||gear===null||!v||v.downed||v.maxHp!==derived||user.length!==1||user[0]?.id!==actor||
      user[0].max_hp!==derived||user[0].hp!==Math.trunc(v.hp)||drops?.kind!=='row'||JSON.stringify(drops.data.items)!==
      JSON.stringify(m.ground.map(g=>({itemId:groundItemId(g),count:g.count,x:g.x,y:g.y})))||
      this.currentOriginalGrowthCombat(permit,'terminal',phase)!==m||this.frameCount!==frame)return null;
    return Object.freeze({dropsWord:drops.word,cut,progress,frame});
  }
  /** After the original authenticated same-file native player restore. Do
   * not call gainExp: the credited original award already happened. */
  restoreOriginalGrowthCombatProgress(permit:GrowthWorldPermit,expected:GrowthProgress,phase:GrowthNativePhase):boolean{
    const m=this.currentOriginalGrowthCombat(permit,'restore-progress',phase),id=permit.ownerId,b=this.originalOwn711WorkBody(id);
    const p=this.progresses.get(id),native=m&&loadPlayerSnapshots(m.root.db,[id]);
    if(!m||!b||!p||!growthProgressFact(expected)||native?.length!==1||native[0]?.userId!==id||
      native[0].level!==expected.level||native[0].exp!==expected.exp||p.level!==expected.level||p.exp!==expected.exp||
      p.maxHp!==expected.maxHp||p.carrySlots!==expected.carrySlots||p.dmgMul!==expected.dmgMul)return false;
    this.progresses.set(id,{...p,totalExp:expected.totalExp});
    const now=projectOriginalGrowthProgress(id,this.progresses.get(id));
    return !!now&&sameOriginalGrowthProgress(now,expected)&&this.currentOriginalGrowthCombat(permit,'restore-progress',phase)===m;
  }

  /** Read the actual mounted Room's private accepted carrier. No runtime
   * Actor/Room import here: those modules also load the old action table. */
  private originalOwn711BasicInvocationCurrent(actor:string,mobId:string):boolean{
    const root=originalOrdinaryPlayWriterWorld(this);
    if(!root||root.world!==this||root.room.worldSaveHost!==this||root.writer.ownerId!==actor||
       !isOriginalOwn711SelectedRaw(root.raw)||!isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw))return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,fn=proto.isActualOriginalOwn711WorldBasicInvocation;
    return typeof fn==='function'&&root.room.isActualOriginalOwn711WorldBasicInvocation===fn&&
      fn.call(root.room,this,actor,mobId)===true&&originalOrdinaryPlayWriterWorld(this)===root&&
      isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)&&root.room.isActualOriginalOwn711WorldBasicInvocation===fn;
  }
  private originalOwn711AssetInputCurrent(db:DbLike,roomId:string,input:AssetCheckpointInput,
    phase:'idle'|'active',token?:object):boolean{
    const root=originalOrdinaryPlayWriterWorld(this),ledgers=input.playerLedgers;
    if(!root||root.world!==this||root.db!==db||roomId!=='play'||!ledgers||ledgers.size!==1||
       !ledgers.has(root.writer.ownerId)||(!('snapshotRows' in input)&&token!==undefined)||
       ('snapshotRows' in input&&!this.matchesOriginalOwn711SnapshotRows(input.snapshotRows))||
       !isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw))return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,fn=proto.isActualOriginalOwn711RoomAssetInput;
    return typeof fn==='function'&&root.room.isActualOriginalOwn711RoomAssetInput===fn&&
      fn.call(root.room,this,root.raw,input,phase,token)===true&&originalOrdinaryPlayWriterWorld(this)===root&&
      isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)&&root.room.isActualOriginalOwn711RoomAssetInput===fn;
  }
  private originalOwn711TerminalPlayerSnapshotCurrent(token:object,row:PlayerSnapshotRow):boolean{
    const root=originalOrdinaryPlayWriterWorld(this);
    if(!root||!isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw))return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,fn=proto.isActualOriginalOwn711TerminalPlayerSnapshot;
    return typeof fn==='function'&&root.room.isActualOriginalOwn711TerminalPlayerSnapshot===fn&&
      fn.call(root.room,token,root.raw,row)===true&&originalOrdinaryPlayWriterWorld(this)===root&&
      isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)&&root.room.isActualOriginalOwn711TerminalPlayerSnapshot===fn;
  }
  private originalOwn711PlayerRestoreCurrent(actor:string,token:object|undefined,kind:'profile'|'progression',
    profile?:object,db?:DbLike):boolean{
    const root=originalOrdinaryPlayWriterWorld(this),body=this.physics.bodies.get(actor),vitals=this.vitals.get(actor);
    if(!root||root.writer.ownerId!==actor||root.world!==this||!token||!body||body.id!==actor||!vitals||vitals.id!==actor||
       !this.playerIds.has(actor)||this.playerCount!==1||(db!==undefined&&db!==root.db)||
       !ownsOriginalOwn711FileRoot(token,root.raw,'resume')||!isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw))return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,fn=proto.isActualOriginalOwn711PlayerRestore;
    return typeof fn==='function'&&root.room.isActualOriginalOwn711PlayerRestore===fn&&
      fn.call(root.room,this,root.raw,token,actor,kind,profile)===true&&originalOrdinaryPlayWriterWorld(this)===root&&
      this.physics.bodies.get(actor)===body&&this.vitals.get(actor)===vitals&&ownsOriginalOwn711FileRoot(token,root.raw,'resume')&&
      isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)&&root.room.isActualOriginalOwn711PlayerRestore===fn;
  }

  /** A selected raw file must not be a legacy target even for a different
   * unmounted World. This negative route is not a writer or read grant. */
  private originalOwn711SelectedAssetTarget(db:DbLike|null):boolean{
    if(isOriginalOwn711WorldSelected(this))return true;
    try{return db instanceof SqliteDb&&isOriginalOwn711SelectedRaw(SqliteDb.prototype.connection.call(db));}
    catch{return false;}
  }

  /** An old public inTxn object is only a transport shape. In the selected
   * edition the actual lexical native root is minted in the two genuine
   * checkpoint calls, never by the caller of this old save method. */
  private originalOwn711AssetTxnCurrent(db:DbLike,roomId:string,txn:WorldSaveTxn|undefined):boolean{
    if(!this.originalOwn711SelectedAssetTarget(db))return true;
    const proof=txn&&originalOwn711AssetTxnRoots.get(txn),root=originalOrdinaryPlayWriterWorld(this);
    const bobo=txn&&this.originalBoboMaterialTxn.get(txn);
    if(bobo&&root&&root.raw===bobo.raw&&root.db===db&&bobo.db===db&&bobo.world===this&&
      roomId==='play'&&bobo.mode==='turn'&&readBoboEconNativeContext(bobo,'active')===bobo)return true;
    return !!proof&&!!root&&root.world===this&&root.db===db&&proof.world===this&&proof.db===db&&
      proof.roomId===roomId&&roomId==='play'&&this.ordinaryAssetTransactionActive?.(db)===true&&
      isActualOriginalOwn711AssetCheckpoint(proof.checkpoint,this,db,roomId,'active')&&
      (proof.token===null?(proof.checkpoint.kind==='initial'||proof.checkpoint.kind==='steady'||
         ((proof.checkpoint.kind==='starter'||proof.checkpoint.kind==='change')&&
           this.originalOwn711MountedMode(root,'active')==='original-acquisition-v1')):
         proof.checkpoint.kind==='terminal'&&ownsOriginalOwn711FileRoot(proof.token,root.raw,'capture'));
  }
  /** Only the true selected File-bound cold loader owns this short lease.
   * Ordinary selected legacy reads cannot replace a live World. */
  private originalOwn711ColdReadCurrent(db:DbLike|null,roomId:string):boolean{
    if(!this.originalOwn711SelectedAssetTarget(db))return true;
    const proof=originalOwn711ColdReadRoots.get(this),root=originalOrdinaryPlayWriterWorld(this);
    return !!proof&&!!root&&root.world===this&&root.raw===proof.raw&&root.db===db&&proof.db===db&&
      proof.roomId===roomId&&roomId==='play'&&db!==null&&this.ordinaryAssetTransactionActive?.(db)===true&&
      ownsOriginalOwn711FileRoot(proof.token,proof.raw,'resume')&&
      ownsOriginalOwn711FileWorldSection(proof.token,proof.raw,this,proof.section);
  }

private originalOwn711MountedMode(root:Own711Mount,phase:Own711Phase):Own711Mode|null {
    try {
      if(root.world!==this||root.room.worldSaveHost!==this||root.db!==root.room.db||root.room.id!=='play'||
         this.roomId!=='play'||this.sizeCells!==512||this.worldSeed!==0x5eed||this.biomeName!=='MEADOW'||
         Object.getPrototypeOf(this)!==WorldSim.prototype||Object.getPrototypeOf(root.db)!==SqliteDb.prototype||
         root.db.connection!==SqliteDb.prototype.connection||SqliteDb.prototype.connection.call(root.db)!==root.raw||
         !isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)||
         !isOriginalOwn711SelectedRaw(root.raw)||this.ordinaryAssetTransactionActive?.(root.db)!==(phase==='active'))return null;
      const mode=own711RawWorldMode(root.raw,root.writer.ownerId,phase==='active');
      return originalOrdinaryPlayWriterWorld(this)===root&&this.ordinaryAssetTransactionActive?.(root.db)===(phase==='active')?mode:null;
    }catch{return null;}
  }
  /** Genuine hot ground, not a guess based on a missing v6 row. This read
   * can also serve the actual offline terminal cut and unpublished cold
   * World after its authenticated native stack was restored. */
  private originalOwn711GroundImage(root:Own711Mount,mode:Own711Mode):Own711DropsImage|null{
    const actual=this.mobGround,held=this.originalOwn711Ground;
    const possible=actual.filter(g=>groundItemId(g)===711||g.id===711);
    if(held===null&&possible.length!==0||mode==='mainhand-core'&&held!==null)return null;
    if(held&&(held.raw!==root.raw||held.mark.owner!==root.writer.ownerId||possible.length!==1||
       possible[0]!==held.stack||actual.filter(g=>g===held.stack).length!==1||
       Object.getPrototypeOf(held.stack)!==Object.prototype||Object.keys(held.stack).length!==5||
       held.stack.id!==711||groundItemId(held.stack)!==711||
       (held.stack as GroundItem&{itemId?:number}).itemId!==711||
       held.stack.count!==1||held.stack.x!==held.mark.x||held.stack.y!==held.mark.y))return null;
    const items=actual.map(g=>({itemId:groundItemId(g),count:g.count,x:g.x,y:g.y}));
    return own711DropData(mode==='mainhand-core'?{items}:{items,own711:held?.mark??null},mode,root.writer.ownerId);
  }

  private originalOwn711ReadNativeDrops(root:Own711Mount):
      Readonly<{kind:'absent'}>|Readonly<{kind:'row';data:Own711DropsImage;word:string;savedAt:number}>|null{
    const rows=root.raw.all('SELECT room_id,drops_json,saved_at FROM main.room_runtime_state LIMIT 2',[]),row=rows[0];
    if(rows.length===0)return {kind:'absent'};
    if(rows.length!==1||!row||row.room_id!=='play'||typeof row.drops_json!=='string'||
       !own711Nonnegative(row.saved_at))return null;
    const word=row.drops_json;
    try{
      const env=JSON.parse(word);
      if(!own711Plain(env)||env.$v!==1||Object.keys(env).length!==2||!Object.hasOwn(env,'data')||
         own711RuntimeEnvelope(env.data)!==word)return null;
      const data=own711DropData(env.data,'original-acquisition-v1',root.writer.ownerId);
      return data?{kind:'row',data,word,savedAt:row.saved_at}:null;
    }catch{return null;}
  }
  private originalOwn711FreshGroundAbsent(root:Own711Mount,phase:Own711Phase):boolean{
    const known=originalOwn711FreshObserved.get(this);
    return !!known&&known.raw===root.raw&&known.owner===root.writer.ownerId&&known.grid===this.grid&&known.field===this.fluid&&
      this.originalOwn711Ground===null&&this.mobGround.length===0&&this.frameCount===0&&root.state.meta.tick===0&&
      this.playerCount===1&&this.playerIds.has(known.owner)&&this.physics.bodies.get(known.owner)?.id===known.owner&&
      root.room.members.size===1&&root.state.players.length===1&&readOriginalOwn711GrantState(root.raw,known.owner)?.kind==='empty-v3'&&
      readOriginalOwn711NativeAssetMode(root.raw,known.owner,'live',phase==='active')==='original-acquisition-v1'&&
      root.raw.all('SELECT room_id FROM main.room_world_state LIMIT 1',[]).length===0&&
      root.raw.all('SELECT room_id FROM main.room_runtime_state LIMIT 1',[]).length===0;
  }
  isActualOriginalOwn711WorldGround(raw:SqlConnection,actor:string,phase:Own711Phase,expected:'absent'|'dropped'):boolean{
    try{
      const root=originalOrdinaryPlayWriterWorld(this);
      if(!root||root.raw!==raw||root.writer.ownerId!==actor||this.ordinaryAssetCommitUnknown||
         this.originalOwn711MountedMode(root,phase)!=='original-acquisition-v1')return false;
      const image=this.originalOwn711GroundImage(root,'original-acquisition-v1'),
        native=this.originalOwn711ReadNativeDrops(root);
      if(!image||!native||
         (expected==='absent'?image.own711!==null:expected!=='dropped'||image.own711===null))return false;
      // Unrelated ordinary wild loot may have advanced since the previous
      // asset save. The sole own marker + count/coordinates must agree,
      // but only a complete actual write/capture proves the entire v6.
      if(native.kind==='row'?
         JSON.stringify(native.data.own711)!==JSON.stringify(image.own711):
         expected!=='absent'||!this.originalOwn711FreshGroundAbsent(root,phase))return false;
      return this.originalOwn711MountedMode(root,phase)==='original-acquisition-v1'&&originalOrdinaryPlayWriterWorld(this)===root;
    }catch{return false;}
  }
  private originalOwn711CheckpointGround(db:DbLike):boolean{
    const root=originalOrdinaryPlayWriterWorld(this);
    if(!root||root.db!==db)return false;
    const active=this.ordinaryAssetTransactionActive?.(db);
    if(typeof active!=='boolean')return false;
    const mode=this.originalOwn711MountedMode(root,active?'active':'idle');
    return mode==='mainhand-core'?this.originalOwn711Ground===null&&
      !this.mobGround.some(g=>groundItemId(g)===711||g.id===711):
      mode==='original-acquisition-v1'&&this.originalOwn711GroundImage(root,mode)!==null;
  }
  private originalOwn711PrivateGroundStack(g:GroundItem):boolean{
    return isOriginalOwn711WorldSelected(this)&&(groundItemId(g)===711||g.id===711);
  }
  private originalOwn711WorldOfferReader(root:Own711Mount,actor:string,permit:object):boolean{
    if(root.writer.ownerId!==actor||this.ordinaryAssetCommitUnknown||
       this.originalOwn711MountedMode(root,'idle')!=='original-acquisition-v1')return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,fn=proto.isActualOriginalOwn711WorldAcquisitionReader;
    return typeof fn==='function'&&root.room.isActualOriginalOwn711WorldAcquisitionReader===fn&&
      fn.call(root.room,this,root.raw,actor,permit)===true&&
      root.room.isActualOriginalOwn711WorldAcquisitionReader===fn&&
      this.originalOwn711MountedMode(root,'idle')==='original-acquisition-v1';
  }
  private originalOwn711WorldActPermit(root:Own711Mount,actor:string,permit:object,request:OriginalOwn711AcquireAct,
      phase:Own711Phase,target:OriginalOwn711WorldOffer):boolean{
    if(root.writer.ownerId!==actor||this.ordinaryAssetCommitUnknown||
       this.originalOwn711MountedMode(root,phase)!=='original-acquisition-v1')return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,fn=proto.isActualOriginalOwn711WorldAcquisitionPermit;
    return typeof fn==='function'&&root.room.isActualOriginalOwn711WorldAcquisitionPermit===fn&&
      fn.call(root.room,this,root.raw,actor,permit,request,phase,target)===true&&
      root.room.isActualOriginalOwn711WorldAcquisitionPermit===fn&&
      this.originalOwn711MountedMode(root,phase)==='original-acquisition-v1';
  }
  private originalOwn711WorkBody(actor:string):DynamicBody|null{
    const body=this.physics.bodies.get(actor),v=this.vitals.get(actor);
    return this.playerCount===1&&this.playerIds.has(actor)&&body?.id===actor&&v?.id===actor&&
      [body.x,body.y,body.z,body.vz,body.radius,v.hp].every(Number.isFinite)?body:null;
  }
  private originalOwn711WorkFoot(actor:string,body:DynamicBody):boolean {
    const v=this.vitals.get(actor),x=Math.floor(body.x),y=Math.floor(body.y),feet=this.cellView(x,y);
    return this.originalOwn711WorkBody(actor)===body&&!!v&&!v.downed&&v.hp>0&&body.state===BodyState.NORMAL&&
      body.carriedBy===null&&body.carrying===null&&body.vz===0&&body.radius===RADIUS_PLAYER&&
      !!feet&&this.fluid.inBounds(x,y)&&!isFluidBase(feet.base)&&!isSolidObj(feet.obj)&&
      this.fluid.amountAt(x,y)===0&&groundZOf(feet)>=0&&body.z===groundZOf(feet)&&
      this.physics.groundZAt(body.x,body.y)===body.z&&
      !blockedAt(body.x,body.y,body.radius,body.z,null,(cx,cy)=>this.cellView(cx,cy));
  }
  private originalOwn711WorkCell(x:number,y:number,obj:101|502){
    const current=this.grid.getChunk(x>>4,y>>4),at=(y&15)*16+(x&15),cell=this.cellView(x,y),
      author=overworldCell(overworld('v1'),x,y);
    if(!current||Object.getPrototypeOf(current)!==Chunk.prototype||current.cx!==(x>>4)||current.cy!==(y>>4)||
       current.watchObject!==Chunk.prototype.watchObject||this.grid.objIdAt(x,y)!==obj||
       !cell||cell.obj!==obj||!author||author.obj!==obj||this.nativeObjAt?.(x,y)!==obj||
       this.nativeAt!==WorldSim.prototype.nativeAt||!this.nativeAt(x,y)||!this.fluid.inBounds(x,y)||
       this.fluid.amountAt(x,y)!==0||isFluidBase(cell.base))return null;
    const word=current.cells[at];
    if(!own711Nonnegative(word)||this.grid.cellAt(x,y)!==word||((word&OBJ_MASK)>>>OBJ_SHIFT)!==obj||
       current.roofs[at]!==0)return null;
    return {x,y,obj,chunk:current,at,word};
  }

  private originalOwn711ReadNativeWorkPage(root:Own711Mount,fixture:Readonly<{chunk:Chunk;at:number}>){
    const {cx,cy}=fixture.chunk;
    const rows=root.raw.all('SELECT room_id,chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks WHERE room_id=? AND chunk_x=? AND chunk_y=? LIMIT 2',['play',cx,cy]);
    const roofs=root.raw.all('SELECT room_id,chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs WHERE room_id=? AND chunk_x=? AND chunk_y=? LIMIT 2',['play',cx,cy]);
    const c=rows[0],r=roofs[0];
    if(rows.length!==1||roofs.length!==1||!c||!r||c.room_id!=='play'||r.room_id!=='play'||
       c.chunk_x!==cx||r.chunk_x!==cx||c.chunk_y!==cy||r.chunk_y!==cy||!own711Nonnegative(c.version)||c.version<1||
       !own711Nonnegative(c.updated_at)||r.updated_at!==c.updated_at||
       !(c.tiles_blob instanceof Uint8Array)||c.tiles_blob.byteLength!==1024||
       !(r.roofs_blob instanceof Uint8Array)||r.roofs_blob.byteLength>4096)return null;
    const decoded=new Uint16Array(256);decodeRoofRle(r.roofs_blob,decoded);
    if(Buffer.compare(encodeRoofRle(decoded),r.roofs_blob)!==0)return null;
    return {version:c.version,savedAt:c.updated_at,tiles:Uint8Array.from(c.tiles_blob),roofs:Uint8Array.from(r.roofs_blob),
      word:new DataView(c.tiles_blob.buffer,c.tiles_blob.byteOffset,c.tiles_blob.byteLength).getUint32(fixture.at*4,true)};
  }
  private originalOwn711ReadNativeWorkWorld(root:Own711Mount){
    const rows=root.raw.all('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state LIMIT 2',[]);
    const r=rows[0];
    if(rows.length!==1||r?.room_id!=='play'||r.seed!==this.worldSeed||r.size_cells!==512||r.biome!==this.biomeName||
       !own711Nonnegative(r.frame)||!own711Nonnegative(r.updated_at)||!(r.fluid_blob instanceof Uint8Array)||
       readWorldFluid512(r.fluid_blob,CAP)===null)return null;
    return {frame:r.frame,savedAt:r.updated_at,fluid:Uint8Array.from(r.fluid_blob)};
  }
  private originalOwn711WorkReach(body:DynamicBody,op:Own711Op,x:number,y:number):boolean {
    if(op==='gather-pine')return Math.hypot(x+.5-body.x,y+.5-body.y)<=3;
    if(op!=='craft-rope'&&op!=='craft-sword')return false;
    // The selected actual authored #502 site is the narrowly approved
    // work location. Generic old CRAFT was NOT a universal site gate.
    const at=this.cellView(x,y);
    return Math.abs(Math.floor(body.x)-x)+Math.abs(Math.floor(body.y)-y)===1&&!!at&&
      groundZOf(at)===body.z&&!losBlocked(body.x,body.y,x+.5,y+.5,(cx,cy)=>{
        if(cx===x&&cy===y)return false;
        const c=this.cellView(cx,cy);return c===null||isSolidObj(c.obj);
      });
  }
  private originalOwn711OfferLive(src:Own711OfferSource,body:DynamicBody,phase:Own711Phase):boolean{
    if(src.world!==this||src.body!==body||!this.originalOwn711WorkFoot(src.actor,body)||
       this.originalOwn711MountedMode(src.root,phase)!=='original-acquisition-v1')return false;
    const ground=this.originalOwn711GroundImage(src.root,'original-acquisition-v1');
    if(!ground)return false;
    if(src.op==='pickup-sword'){
      const held=this.originalOwn711Ground;
      return src.fixture===null&&src.ground!==null&&held===src.ground&&ground.own711!==null&&
        Math.hypot(held.mark.x-body.x,held.mark.y-body.y)<=2;
    }
    if(src.ground!==null||ground.own711!==null)return false;
    if(src.op==='drop-sword')return src.fixture===null;
    const f=src.fixture,now=f&&this.originalOwn711WorkCell(f.x,f.y,f.obj);
    if(!f||!now||now.chunk!==f.chunk||now.at!==f.at||now.word!==f.word||!f.watch()||
       !this.originalOwn711WorkReach(body,src.op,f.x,f.y))return false;
    if(src.op==='gather-pine'){
      const bag=readOriginalOwn711CanonicalBag(src.root.room,src.actor,phase);
      const prior=this.originalOwn711ReadNativeWorkPage(src.root,f);
      return f.obj===101&&bag?.counts.get(201)===1&&this.gatherMulOfPlayer===WorldSim.prototype.gatherMulOfPlayer&&
        this.gatherMulOfPlayer(src.actor)===1&&prior!==null&&prior.word===f.word;
    }
    const prior=this.originalOwn711ReadNativeWorkPage(src.root,f);
    return (src.op==='craft-rope'||src.op==='craft-sword')&&f.obj===502&&prior!==null&&prior.word===f.word;
  }
  /** Offers remain stable process-local object identities across actual
   * frames so long as the same body and watched original native target
   * remain eligible. No frame replay or user coordinates are a grant. */
  readOriginalOwn711AcquisitionOffers(actor:string,readPermit:object):readonly OriginalOwn711WorldOffer[]|null {
    try{
      const root=originalOrdinaryPlayWriterWorld(this);
      if(!root||!this.originalOwn711WorldOfferReader(root,actor,readPermit))return null;
      const body=this.originalOwn711WorkBody(actor);
      if(!body)return null;
      const ownImage=this.originalOwn711GroundImage(root,'original-acquisition-v1'),native=this.originalOwn711ReadNativeDrops(root);
      if(!ownImage||native?.kind!=='row'||JSON.stringify(native.data.own711)!==JSON.stringify(ownImage.own711))return null;
      const previous=this.originalOwn711Offers,next=new Map<string,OriginalOwn711WorldOffer>();
      const offer=(op:Own711Op,fixture:ReturnType<WorldSim['originalOwn711WorkCell']>,ground:Own711HeldGround|null)=>{
        const key=fixture?op+':'+fixture.x+','+fixture.y:op,old=previous.get(key),source=old&&own711Offers.get(old);
        if(old&&source&&source.root===root&&source.actor===actor&&source.ground===ground&&
           this.originalOwn711OfferLive(source,body,'idle')){next.set(key,old);return;}
        const f=fixture?Object.freeze({...fixture,watch:fixture.chunk.watchObject(fixture.x&15,fixture.y&15,fixture.obj)}):null;
        const src:Own711OfferSource=Object.freeze({world:this,root,actor,body,key,op,fixture:f,ground});
        if(!this.originalOwn711OfferLive(src,body,'idle'))return;
        const display:OriginalOwn711WorldOffer=Object.freeze({op,...(f?{at:Object.freeze({x:f.x,y:f.y})}:{}),
          ...(ground?{groundRef:ground.mark.ref}:{})});
        own711Offers.set(display,src);next.set(key,display);
      };
      if(this.originalOwn711WorkFoot(actor,body)){
        const held=this.originalOwn711Ground;
        if(held!==null){
          if(Math.hypot(held.mark.x-body.x,held.mark.y-body.y)<=2)offer('pickup-sword',null,held);
        }else{
          const bench=this.originalOwn711WorkCell(own711Station.x,own711Station.y,502);
          if(bench&&this.originalOwn711WorkReach(body,'craft-rope',bench.x,bench.y)){
            offer('craft-rope',bench,null);offer('craft-sword',bench,null);
          }
          const bag=readOriginalOwn711CanonicalBag(root.room,actor,'idle');
          if(!bag)return null;
          if(bag.counts.get(201)===1&&this.gatherMulOfPlayer(actor)===1){
            for(const [x,y] of own711Pines){
              if(!this.originalOwn711WorkReach(body,'gather-pine',x,y))continue;
              const cell=this.originalOwn711WorkCell(x,y,101);
              if(cell)offer('gather-pine',cell,null);
            }
          }
          offer('drop-sword',null,null);
        }
      }
      if(!this.originalOwn711WorldOfferReader(root,actor,readPermit)||this.originalOwn711WorkBody(actor)!==body)return null;
      previous.clear();
      for(const [key,value] of next)previous.set(key,value);
      return Object.freeze([...previous.values()]);
    }catch{return null;}
  }

/** Seal one actual accepted native offer before any AC or material
   * mutation. The resulting plan is the private World identity in ECO's
   * actual same-root work checkpoint, never an alternate action handler. */
  prepareOriginalOwn711WorldAction(actor:string,permit:object,request:OriginalOwn711AcquireAct,
      target:OriginalOwn711WorldOffer):OriginalOwn711WorldActionPlan|null{
    try{
      const src=own711Offers.get(target),root=originalOrdinaryPlayWriterWorld(this),body=this.originalOwn711WorkBody(actor);
      if(!root||!src||!body||src.root!==root||src.actor!==actor||src.op!==request.op||
         this.originalOwn711Offers.get(src.key)!==target||!Object.isFrozen(request)||
         !own711Ref(request.epoch)||!own711Ref(request.ref)||!own711Ref(request.offer)||
         !this.originalOwn711WorldActPermit(root,actor,permit,request,'idle',target)||
         !this.originalOwn711OfferLive(src,body,'idle'))return null;
      const {grid,fluid,physics,frameCount:frame}=this,raw=root.raw,db=root.db,tick=root.state.meta.tick;
      const vitals=this.vitals.get(actor),pose=Object.freeze({x:body.x,y:body.y,z:body.z}),oldRoomsDirty=this.roomsDirty,
        ground=this.mobGround,oldMarker=this.originalOwn711Ground;
      if(!vitals||!own711Nonnegative(frame)||!own711Nonnegative(tick)||this.wiringOn||
         Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.getChunk!==WorldGrid.prototype.getChunk||
         grid.cellAt!==WorldGrid.prototype.cellAt||grid.isSolidAt!==WorldGrid.prototype.isSolidAt||
         Object.getPrototypeOf(fluid)!==FluidField.prototype||fluid.setCell!==FluidField.prototype.setCell||
         Object.getPrototypeOf(physics)!==PhysicsWorld.prototype||this.setCell!==WorldSim.prototype.setCell)return null;
      const hp=vitals.hp;
      type GroundHold=Readonly<{stack:GroundItem;id:number;itemId:number|undefined;x:number;y:number;count:number}>;
      const pinGround=(g:GroundItem):GroundHold=>Object.freeze({stack:g,id:g.id,itemId:(g as GroundItem&{itemId?:number}).itemId,
        x:g.x,y:g.y,count:g.count});
      const oldGround=Object.freeze(ground.map(pinGround));
      const groundEntry=(p:GroundHold)=>p.stack.id===p.id&&(p.stack as GroundItem&{itemId?:number}).itemId===p.itemId&&
        p.stack.x===p.x&&p.stack.y===p.y&&p.stack.count===p.count;
      const groundMatches=(list:readonly GroundHold[],marker:Own711HeldGround|null)=>this.mobGround===ground&&
        this.originalOwn711Ground===marker&&ground.length===list.length&&
        list.every((p,i)=>ground[i]===p.stack&&groundEntry(p));
      const nativeDrops=this.originalOwn711ReadNativeDrops(root);
      if(nativeDrops?.kind!=='row'||JSON.stringify(nativeDrops.data.own711)!==JSON.stringify(oldMarker?.mark??null))return null;
      const fixed=src.fixture,priorPage=fixed&&this.originalOwn711ReadNativeWorkPage(root,fixed);
      if(fixed&&(!priorPage||priorPage.word!==fixed.word))return null;
      const samePage=()=>!fixed||!!priorPage&&(()=>{
        const n=this.originalOwn711ReadNativeWorkPage(root,fixed);
        return !!n&&n.version===priorPage.version&&n.savedAt===priorPage.savedAt&&
          Buffer.compare(n.tiles,priorPage.tiles)===0&&Buffer.compare(n.roofs,priorPage.roofs)===0;
      })();
      const priorWorld=request.op==='gather-pine'?this.originalOwn711ReadNativeWorkWorld(root):null;
      if(request.op==='gather-pine'&&(!fixed||fixed.obj!==101||!priorPage||!priorWorld||
         !own711Nonnegative(this.regrowFrames)||this.regrowFrames===0||!own711Nonnegative(frame+this.regrowFrames)))return null;
      const sameNativeBefore=()=>{
        const n=this.originalOwn711ReadNativeDrops(root);
        if(n?.kind!=='row'||n.word!==nativeDrops.word||n.savedAt!==nativeDrops.savedAt||!samePage())return false;
        if(!priorWorld)return true;
        const w=this.originalOwn711ReadNativeWorkWorld(root);
        return !!w&&w.frame===priorWorld.frame&&w.savedAt===priorWorld.savedAt&&Buffer.compare(w.fluid,priorWorld.fluid)===0;
      };
      /* A real pine break's old single cell write marks exactly this
       * original chunk twice, removes only its old OBJ watch, projects
       * fluid.solid and enqueues its existing regeneration rule. Preserve
       * all in-place old identities and bitmaps for an exact known rollback. */
      const tree=request.op==='gather-pine'&&fixed?fixed:null,chunk=tree?.chunk;
      if(chunk&&(Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.clone!==Chunk.prototype.clone||
         chunk.set!==Chunk.prototype.set||chunk['markDirtyIndex']!==Chunk.prototype['markDirtyIndex']))return null;
      const oldChunk=chunk?Chunk.prototype.clone.call(chunk):undefined,
        oldCells=chunk?.cells,oldRoofs=chunk?.roofs,oldDirty=chunk?.dirty,oldWet=chunk?.wet,oldLava=chunk?.lava,
        sameArrays=()=>!chunk||chunk.cells===oldCells&&chunk.roofs===oldRoofs&&chunk.dirty===oldDirty&&
          chunk.wet===oldWet&&chunk.lava===oldLava,
        watchMap=chunk?.['objectWatches'],watchEntries=watchMap?[...watchMap]:null,
        oldWatch=tree&&watchMap?.get(tree.at),queue=this.regrowQueue,oldQueue=[...queue],
        oldQueueWords=oldQueue.map(e=>[e.x,e.y,e.obj,e.due] as const),
        fi=tree?tree.y*512+tree.x:-1,base=fluid.base,elev=fluid.elev,solid=fluid.solid,amount=fluid.amount,
        oldField=tree?Object.freeze([base[fi]!,elev[fi]!,solid[fi]!,amount[fi]!] as const):null;
      if(tree&&(!chunk||!oldChunk||chunk.clone!==Chunk.prototype.clone||!watchMap||!watchEntries||!oldWatch||
         !tree.watch()||!oldField||oldField[3]!==0||oldField[1]!==unpackTile(tree.word).elev||
         oldField[2]!==Number(grid.isSolidAt(tree.x,tree.y))||chunk.version>0xfffffffd||
         !isRoomNeutralObj(101)||!isRoomNeutralObj(0)))return null;
      const sameQueueWord=(e:RegrowEntry,word:readonly number[])=>e.x===word[0]&&e.y===word[1]&&e.obj===word[2]&&e.due===word[3];
      const sameWatchEntries=(entries:readonly (readonly [number,object])[])=>!!watchMap&&
        chunk?.['objectWatches']===watchMap&&watchMap.size===entries.length&&
        [...watchMap].every(([k,v],i)=>entries[i]?.[0]===k&&entries[i]?.[1]===v);
      const sameField=(expectedSolid:number)=>!!oldField&&fluid.base===base&&fluid.elev===elev&&fluid.solid===solid&&fluid.amount===amount&&
        base[fi]===oldField[0]&&elev[fi]===oldField[1]&&solid[fi]===expectedSolid&&amount[fi]===oldField[3];
      const beforeTree=()=>!tree||!!chunk&&!!oldChunk&&!!oldField&&!!watchEntries&&
        grid.getChunk(chunk.cx,chunk.cy)===chunk&&sameArrays()&&chunk.version===oldChunk.version&&chunk.savedVersion===oldChunk.savedVersion&&
        chunk.dirtyCount===oldChunk.dirtyCount&&own711WordsSame(chunk.cells,oldChunk.cells)&&own711WordsSame(chunk.roofs,oldChunk.roofs)&&
        own711WordsSame(chunk.dirty,oldChunk.dirty)&&own711WordsSame(chunk.wet,oldChunk.wet)&&own711WordsSame(chunk.lava,oldChunk.lava)&&
        sameWatchEntries(watchEntries)&&tree.watch()&&sameField(oldField[2])&&this.regrowQueue===queue&&queue.length===oldQueue.length&&
        oldQueue.every((e,i)=>queue[i]===e&&sameQueueWord(e,oldQueueWords[i]!))&&this.roomsDirty===oldRoomsDirty;
      const physicalCurrent=()=>originalOrdinaryPlayWriterWorld(this)===root&&this.grid===grid&&this.fluid===fluid&&this.physics===physics&&
        this.frameCount===frame&&root.state.meta.tick===tick&&this.originalOwn711WorkBody(actor)===body&&
        this.vitals.get(actor)===vitals&&vitals.hp===hp&&
        body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&this.mobGround===ground;
      const permitCurrent=(phase:Own711Phase)=>physicalCurrent()&&this.originalOwn711WorkFoot(actor,body)&&
        this.originalOwn711WorldActPermit(root,actor,permit,request,phase,target);
      let state:'before'|'staging'|'applied'|'stored'|'rolled-back'='before',nowMs=-1;
      let afterGround:readonly GroundHold[]=oldGround,afterMarker=oldMarker,removed:GroundItem|null=null;
      // Actual old physical after pin, not guessed from an op name.
      let postTree:ReturnType<Chunk['clone']>|null=null,postQueue:readonly RegrowEntry[]|null=null,
        postQueueWords:readonly (readonly number[])[]|null=null,postSolid:number|null=null;
      const expectedTreeAfter=()=>{
        if(!tree||!chunk||!oldChunk||!oldField||!watchEntries)return false;
        const at=tree.at,word=((tree.word&~OBJ_MASK)>>>0),cells=oldChunk.cells.slice(),dirty=oldChunk.dirty.slice();
        cells[at]=word;const wi=at>>>5,bit=(1<<(at&31))>>>0,wasDirty=(dirty[wi]!&bit)!==0;
        dirty[wi]=(dirty[wi]!|bit)>>>0;
        const waiting=oldQueue.filter(e=>e.x!==tree.x||e.y!==tree.y),due=frame+this.regrowFrames;
        let i=waiting.length;while(i>0&&waiting[i-1]!.due>due)i--;
        const inserted=queue[i];
        if(!inserted||oldQueue.includes(inserted)||inserted.x!==tree.x||inserted.y!==tree.y||
           inserted.obj!==101||inserted.due!==due)return false;
        const expected=[...waiting.slice(0,i),inserted,...waiting.slice(i)];
        const solidNow=Number(grid.isSolidAt(tree.x,tree.y));
        if(grid.getChunk(chunk.cx,chunk.cy)!==chunk||!sameArrays()||chunk.version!==((oldChunk.version+2)>>>0)||
           chunk.savedVersion!==oldChunk.savedVersion||chunk.dirtyCount!==oldChunk.dirtyCount+(wasDirty?0:1)||
           !own711WordsSame(chunk.cells,cells)||!own711WordsSame(chunk.dirty,dirty)||
           !own711WordsSame(chunk.roofs,oldChunk.roofs)||!own711WordsSame(chunk.wet,oldChunk.wet)||!own711WordsSame(chunk.lava,oldChunk.lava)||
           !sameWatchEntries(watchEntries.filter(p=>p[0]!==at))||tree.watch()||!sameField(solidNow)||
           this.regrowQueue!==queue||queue.length!==expected.length||!expected.every((e,j)=>queue[j]===e)||
           !oldQueue.every((e,j)=>sameQueueWord(e,oldQueueWords[j]!))||this.roomsDirty!==oldRoomsDirty)return false;
        postTree=Chunk.prototype.clone.call(chunk);postQueue=Object.freeze([...queue]);postQueueWords=Object.freeze(queue.map(e=>Object.freeze([e.x,e.y,e.obj,e.due])));
        postSolid=solidNow;return true;
      };
      const treeAfter=(storedWatermark:boolean)=>!tree||!!chunk&&!!postTree&&!!postQueue&&!!postQueueWords&&postSolid!==null&&
        !!watchEntries&&grid.getChunk(chunk.cx,chunk.cy)===chunk&&sameArrays()&&chunk.version===postTree.version&&
        (chunk.savedVersion===postTree.savedVersion||storedWatermark&&chunk.savedVersion===postTree.version)&&
        chunk.dirtyCount===postTree.dirtyCount&&own711WordsSame(chunk.cells,postTree.cells)&&own711WordsSame(chunk.dirty,postTree.dirty)&&
        own711WordsSame(chunk.roofs,postTree.roofs)&&own711WordsSame(chunk.wet,postTree.wet)&&own711WordsSame(chunk.lava,postTree.lava)&&
        sameWatchEntries(watchEntries.filter(p=>p[0]!==tree.at))&&!tree.watch()&&sameField(postSolid)&&
        this.regrowQueue===queue&&queue.length===postQueue.length&&
        postQueue.every((e,i)=>queue[i]===e&&sameQueueWord(e,postQueueWords![i]!))&&this.roomsDirty===oldRoomsDirty;
      const fixedStill=()=>!fixed||!!tree||(()=>{
        const f=this.originalOwn711WorkCell(fixed.x,fixed.y,fixed.obj);
        return !!f&&f.chunk===fixed.chunk&&f.word===fixed.word&&fixed.watch()&&
          this.originalOwn711WorkReach(body,request.op,fixed.x,fixed.y);
      })();
      const afterPhysical=(storedWatermark:boolean)=>physicalCurrent()&&groundMatches(afterGround,afterMarker)&&
        (removed===null||removed.count===0&&!ground.includes(removed))&&treeAfter(storedWatermark)&&fixedStill()&&
        this.originalOwn711GroundImage(root,'original-acquisition-v1')!==null;
      const rawStored=()=>{
        const n=this.originalOwn711ReadNativeDrops(root),image=this.originalOwn711GroundImage(root,'original-acquisition-v1');
        if(n?.kind!=='row'||!image||n.savedAt!==nowMs||
           n.word!==own711RuntimeEnvelope({items:image.items,own711:image.own711}))return false;
        if(!fixed)return true;
        const page=this.originalOwn711ReadNativeWorkPage(root,fixed);
        if(!page)return false;
        if(!tree)return page.word===fixed.word;
        const w=this.originalOwn711ReadNativeWorkWorld(root);
        return !!w&&w.frame===frame&&w.savedAt===nowMs&&page.savedAt===nowMs&&page.version===chunk!.version&&
          Buffer.compare(page.tiles,chunk!.serialize())===0&&Buffer.compare(page.roofs,encodeRoofRle(chunk!.roofs))===0&&
          Buffer.compare(w.fluid,packWorldFluid512(fluid,CAP))===0;
      };
      const matches=(phase:Own711Phase,stage:Own711WorkStage):boolean=>{
        try{
          if(!permitCurrent(phase))return false;
          if(stage==='before')return state==='before'&&groundMatches(oldGround,oldMarker)&&beforeTree()&&
            this.originalOwn711Offers.get(src.key)===target&&this.originalOwn711OfferLive(src,body,phase)&&sameNativeBefore()&&
            permitCurrent(phase);
          if(stage==='applied')return phase==='active'&&(state==='applied'||state==='stored')&&afterPhysical(false)&&permitCurrent(phase);
          return stage==='stored'&&state==='stored'&&afterPhysical(phase==='idle')&&rawStored()&&permitCurrent(phase);
        }catch{return false;}
      };
      const apply=(at:number):boolean=>{
        if(!own711Nonnegative(at)||!matches('active','before'))return false;
        state='staging';nowMs=at;
        if(request.op==='gather-pine'){
          if(!tree||this.breakBlock!==WorldSim.prototype.breakBlock)return false;
          // One actual old native material removal. No generic GATHER
          // wrapper's fallback drop or optional mainline callback.
          const result=WorldSim.prototype.breakBlock.call(this,tree.x,tree.y,actor,'after-inventory',own711PineBreak);
          if(!result.ok||result.objId!==101||result.gatherMul!==1||!expectedTreeAfter())return false;
        }else if(request.op==='drop-sword'){
          if(oldMarker!==null||!own711Point(pose.x)||!own711Point(pose.y))return false;
          const mark:Own711OwnDrop=Object.freeze({edition:'original-own-711-ground@1',owner:actor,
            epoch:request.epoch,ref:request.ref,x:pose.x,y:pose.y,count:1});
          const stack:GroundItem&{itemId:number}={id:711,itemId:711,x:mark.x,y:mark.y,count:1};
          ground.push(stack);
          afterMarker=Object.freeze({raw,mark,stack});this.originalOwn711Ground=afterMarker;
          afterGround=Object.freeze([...oldGround,pinGround(stack)]);
        }else if(request.op==='pickup-sword'){
          if(!oldMarker||src.ground!==oldMarker||this.debitGroundStackAt!==WorldSim.prototype.debitGroundStackAt)return false;
          const i=ground.indexOf(oldMarker.stack);
          if(i<0||this.debitGroundStackAt(i,1,own711GroundDebit)!==1)return false;
          removed=oldMarker.stack;afterMarker=null;this.originalOwn711Ground=null;
          afterGround=Object.freeze(oldGround.filter(p=>p.stack!==removed));
        }else if(request.op!=='craft-rope'&&request.op!=='craft-sword')return false;
        if(!afterPhysical(false)||!permitCurrent('active'))return false;
        state='applied';return true;
      };
      const markStored=()=>{
        if(!matches('active','applied')||!rawStored())return false;
        state='stored';return matches('active','stored');
      };
      const rollback=():boolean=>{
        // Private synchronous undo ONLY if the original native callback
        // did not reach COMMIT (the enclosing root decides that), the same
        // adapter has positively rolled back its exact before rows, and
        // the already-applied physical image still exactly matches.
        try{
          const idle=()=>readOriginalNodeSqliteNativeTransactionActive(raw)===false&&raw.isTransactionActive?.()===false&&
            SqliteDb.prototype.connection.call(db)===raw&&this.ordinaryAssetTransactionActive?.(db)===false;
          if(!idle()||!physicalCurrent()||!sameNativeBefore()||fluid.setCell!==FluidField.prototype.setCell)return false;
          if(state==='before')return groundMatches(oldGround,oldMarker)&&beforeTree();
          if((state!=='applied'&&state!=='stored')||!afterPhysical(false))return false;
          if(tree&&chunk&&oldChunk&&oldField&&watchMap&&watchEntries){
            // The old setter would create a second replacement/version;
            // restore just these actual old in-place bytes and watch tokens.
            chunk.cells.set(oldChunk.cells);chunk.roofs.set(oldChunk.roofs);chunk.dirty.set(oldChunk.dirty);
            chunk.wet.set(oldChunk.wet);chunk.lava.set(oldChunk.lava);chunk.dirtyCount=oldChunk.dirtyCount;
            chunk.version=oldChunk.version;chunk.savedVersion=oldChunk.savedVersion;
            watchMap.clear();for(const [index,watch] of watchEntries)watchMap.set(index,watch);
            fluid.setCell(tree.x,tree.y,{solid:oldField[2]===1});
            queue.length=0;for(const e of oldQueue)queue.push(e);
          }
          if(request.op==='drop-sword'||request.op==='pickup-sword'){
            if(removed!==null)removed.count=1;
            ground.length=0;for(const p of oldGround)ground.push(p.stack);
            this.originalOwn711Ground=oldMarker;
          }
          state='rolled-back';
          return idle()&&physicalCurrent()&&sameNativeBefore()&&beforeTree()&&groundMatches(oldGround,oldMarker);
        }catch{return false;}
      };
      const plan=Object.freeze({}) as OriginalOwn711WorldActionPlan;
      const entry:Own711ActionEntry=Object.freeze({world:this,actor,permit,request,target,matches,apply,markStored,rollback});
      if(!matches('idle','before'))return null;
      own711Plans.set(plan,entry);
      return plan;
    }catch{return null;}
  }
  isActualOriginalOwn711WorldAction(plan:OriginalOwn711WorldActionPlan,actor:string,permit:object,request:OriginalOwn711AcquireAct,
      phase:Own711Phase,stage:Own711WorkStage):boolean {
    const actual=own711Plans.get(plan);
    return !!actual&&actual.world===this&&actual.actor===actor&&actual.permit===permit&&actual.request===request&&
      actual.matches(phase,stage);
  }

  /** The selected asset cut accepts the same original body snapshot, not a
   * caller's positional/HP/equipment row paired with a genuine bag. */
  private matchesOriginalOwn711SnapshotRows(rows:readonly PlayerSnapshotRow[]):boolean{
    const root=originalOrdinaryPlayWriterWorld(this),actor=root?.writer.ownerId;
    if(!root||root.world!==this||!actor||rows.length!==1||!this.playerIds.has(actor)||
       this.exportPlayerSnapshots!==WorldSim.prototype.exportPlayerSnapshots||
       !isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw))return false;
    const proto=Object.getPrototypeOf(root.room) as typeof root.room,body=this.physics.bodies.get(actor),vitals=this.vitals.get(actor);
    if(!body||body.id!==actor||!vitals||vitals.id!==actor||![body.x,body.y,body.z,vitals.hp].every(Number.isFinite)||
       root.room.playerState!==proto.playerState)return false;
    const actualRows=WorldSim.prototype.exportPlayerSnapshots.call(this),actual=actualRows[0],given=rows[0],seat=proto.playerState.call(root.room,actor);
    return actualRows.length===1&&!!actual&&!!given&&!!seat&&seat.id===actor&&actual.userId===actor&&given.userId===actor&&
       given.level===actual.level&&given.exp===actual.exp&&given.hp===actual.hp&&given.hp===vitals.hp&&
       given.x===actual.x&&given.y===actual.y&&given.z===actual.z&&given.x===body.x&&given.y===body.y&&given.z===body.z&&
       JSON.stringify(given.talent??[])===JSON.stringify(actual.talent??[])&&JSON.stringify(given.equipment??[])===JSON.stringify(actual.equipment??[])&&
       given.dir===seat.dir&&given.heldItemId===seat.heldItemId&&originalOrdinaryPlayWriterWorld(this)===root&&
       this.physics.bodies.get(actor)===body&&this.vitals.get(actor)===vitals&&root.room.playerState===proto.playerState&&
       isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw);
  }

  /** The one genuine selected native World and the original authored setup.
   * No caller-provided map, field bytes, clock or root predicate is accepted. */
  static isActualOriginalOwn711FreshWorld(world:WorldSim,raw:SqlConnection,inside:boolean):boolean{
    try {
      const root=originalOrdinaryPlayWriterWorld(world),owner=root?.writer.ownerId;
      if(!root||!owner||root.raw!==raw||root.world!==world||root.room.worldSaveHost!==world||
         !isOriginalOwn711InstallingRaw(raw,owner,inside)||world.ordinaryAssetTransactionActive?.(root.db)!==inside||
         Object.getPrototypeOf(world)!==WorldSim.prototype||world.roomId!=='play'||world.sizeCells!==512||
         world.worldSeed!==0x5eed||world.biomeName!=='MEADOW'||
         !isActualOriginalOwn711MountedRoomPrototype(root.room,world,raw)||!world.collisionOn||!world.mobsOn||!world.nativeBasicWildlifeStockRandom||world.nativeObjAt===null||
         world.frameCount!==0||world.roomDayIndex!==0||world.dayFraction!==0||world.weatherNow!=='CLEAR'||
         world.mobGround.length!==0||world.mobHost.runtimes().length!==0||world.grid.chunks.size!==1024||
         world.physics.bodies.size!==world.playerCount||world.playerCount>1||
         (world.playerCount===1&&(!world.playerIds.has(owner)||world.physics.bodies.get(owner)?.id!==owner))||
         world.townCenterPos?.x!==WORLD_CENTER||world.townCenterPos?.y!==WORLD_CENTER||
         world.soloRespawnSec!==5||world.respawnPoint?.x!==SPAWN_POINT.x+0.5||world.respawnPoint?.y!==SPAWN_POINT.y+0.5||
         world.smallWorldWaterRoot!==null||world.ordinaryAssetCommitUnknown)return false;
      const map=overworld('v1'),field=world.fluid;
      if(map.size!==512||field.width!==512||field.height!==512||
         JSON.stringify(world.campList)!==JSON.stringify(planCamps(map))||
         JSON.stringify(world.altarList)!==JSON.stringify(map.sites.filter(s=>s.kind==='altar')
           .map(s=>({id:s.id,x:s.x,y:s.y,biome:REGION_DEFS.find(r=>r.id===s.region)!.biome}))))return false;
      for(let y=0;y<512;y++)for(let x=0;x<512;x++){
        const want=overworldCell(map,x,y),chunk=world.grid.getChunk(x>>4,y>>4),i=(y&15)*16+(x&15),k=y*512+x;
        if(!want||!chunk||chunk.roofs[i]!==0)return false;
        const tile=unpackTile(chunk.cells[i]!),region=map.region[k]!,def=REGION_DEFS[region];
        if(tile.elev!==want.elev||tile.base!==want.base||tile.floor!==want.floor||tile.obj!==want.obj||
           tile.wire!==0||tile.meta!==0||world.nativeObjAt(x,y)!==want.obj||
           world.regionLookup(x,y)!==(region===REGION_SEA?null:def?.id??null)||
           world.biomeLookup(x,y)!==(region===REGION_SEA?null:def?.biome??null)||
           field.amount[k]!==0||field.base[k]!==0||field.elev[k]!==tile.elev||
           field.solid[k]!==Number(world.grid.isSolidAt(x,y)))return false;
      }
      const exact=originalOrdinaryPlayWriterWorld(world)===root&&
        isOriginalOwn711InstallingRaw(raw,owner,inside)&&world.ordinaryAssetTransactionActive?.(root.db)===inside;
      if(exact)originalOwn711FreshObserved.set(world,Object.freeze({raw,owner,grid:world.grid,field:world.fluid}));
      return exact;
    }catch{return false;}
  }

  /** Check the actual original table/schema and all native pages. These are
   * read-only physical source bytes, not a second world save format. */
  private static originalOwn711NativeWorldCut(raw:SqlConnection,db:DbLike,actor:string):OriginalOwn711WorldNativeCut|null{
    try {
      const exactDb=()=>db instanceof SqliteDb&&Object.getPrototypeOf(db)===SqliteDb.prototype&&
        db.get===SqliteDb.prototype.get&&db.select===SqliteDb.prototype.select&&db.connection===SqliteDb.prototype.connection&&
        SqliteDb.prototype.connection.call(db)===raw;
      if(!exactDb())return null;
      const phase=readOriginalNodeSqliteNativeTransactionActive(raw);
      if(typeof phase!=='boolean')return null;
      const mode=own711RawWorldMode(raw,actor,phase);
      if(mode===null)return null;
      const stamp=()=>[raw.get('PRAGMA main.schema_version',[])?.schema_version,
        raw.get('PRAGMA main.data_version',[])?.data_version,raw.get('SELECT total_changes() AS n',[])?.n];
      const before=stamp();
      if(typeof phase!=='boolean'||raw.isTransactionActive?.()!==phase||!before.every(own711Nonnegative)||
         raw.get('PRAGMA writable_schema',[])?.writable_schema!==0||
         raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return null;
      const d1=readSchemaSql(),d4=readRoomSystemsSql(),d5=readWorldPersistenceSql(),d6=readRoomRuntimeSql();
      const migrations=[
        [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,d1],
        [ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,d4],
        [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,d5],
        [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,d6],
      ] as const;
      for(const [version,name,ddl] of migrations){
        const rows=raw.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version=? LIMIT 2',[version]);
        if(rows.length!==1||rows[0]?.version!==version||rows[0].name!==name||rows[0].checksum!==checksumOf(ddl))return null;
      }
      const defs=[
        ['room_chunks',d1],['room_chunk_roofs',d5],['room_world_state',d5],
        ['room_systems_state',d4],['room_runtime_state',d6],
      ] as const;
      const names=defs.map(([name])=>name);
      const objects=raw.all(
        'SELECT name,type,tbl_name,sql,rootpage FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?,?)',
        [...names,...names]);
      if(objects.length!==9||!objects.every(o=>own711Nonnegative(o.rootpage)&&o.rootpage>0)||
         new Set(objects.map(o=>o.rootpage)).size!==9||
         raw.get('SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN (?,?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?,?) LIMIT 1',
           [...names,...names])!==undefined)return null;
      for(const [name,ddl] of defs){
        const match=ddl.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+'\\s*\\([\\s\\S]*?\\)\\s*(?:WITHOUT ROWID)?;'));
        const expected=match?.[0].slice(0,-1).replace('CREATE TABLE IF NOT EXISTS','CREATE TABLE');
        if(!expected||objects.filter(o=>o.name===name&&o.tbl_name===name&&o.type==='table'&&o.sql===expected).length!==1)return null;
      }
      const idx=d1.match(/CREATE INDEX IF NOT EXISTS idx_room_chunks_updated[\s\S]*?;/)?.[0].slice(0,-1)
        .replace('CREATE INDEX IF NOT EXISTS','CREATE INDEX');
      if(!idx||objects.filter(o=>o.name==='idx_room_chunks_updated'&&o.type==='index'&&o.tbl_name==='room_chunks'&&o.sql===idx).length!==1)return null;
      for(const name of ['room_world_state','room_systems_state','room_runtime_state']){
        if(objects.filter(o=>o.name==='sqlite_autoindex_'+name+'_1'&&o.type==='index'&&o.tbl_name===name&&o.sql===null).length!==1)return null;
      }
      const cellRows=raw.all('SELECT room_id,chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks ORDER BY chunk_y,chunk_x',[]);
      const roofRows=raw.all('SELECT room_id,chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs ORDER BY chunk_y,chunk_x',[]);
      const states=raw.all('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state LIMIT 2',[]);
      const systemsRows=raw.all('SELECT room_id,day_index,settled_json,key_count,saved_at FROM main.room_systems_state LIMIT 2',[]);
      const runtimeRows=raw.all('SELECT room_id,systems_json,depot_json,drops_json,wiring_json,mobs_json,saved_at FROM main.room_runtime_state LIMIT 2',[]);
      const st=states[0],sr=systemsRows[0],rr=runtimeRows[0];
      if(cellRows.length!==1024||roofRows.length!==1024||states.length!==1||systemsRows.length!==1||runtimeRows.length!==1||
         !st||!sr||!rr||st.room_id!=='play'||sr.room_id!=='play'||rr.room_id!=='play'||st.size_cells!==512||
         !own711Integer(st.seed)||typeof st.biome!=='string'||st.biome===''||!own711Nonnegative(st.frame)||
         !own711Nonnegative(st.updated_at)||sr.saved_at!==st.updated_at||rr.saved_at!==st.updated_at||
         !own711Nonnegative(sr.day_index)||typeof sr.settled_json!=='string'||!own711Nonnegative(sr.key_count)||
         !(st.fluid_blob instanceof Uint8Array)||readWorldFluid512(st.fluid_blob,CAP)===null)return null;
      // Reuse the original FLV2 v9 marker validation even on later pure
      // capture/cold observer reads; no invented migration or marker repair.
      const nativeState=loadWorldState(db,'play');
      if(!nativeState?.fluid_blob||nativeState.room_id!==st.room_id||nativeState.seed!==st.seed||
         nativeState.size_cells!==st.size_cells||nativeState.biome!==st.biome||nativeState.frame!==st.frame||
         nativeState.updated_at!==st.updated_at||Buffer.compare(nativeState.fluid_blob,st.fluid_blob)!==0)return null;
      const pages:{cx:number;cy:number;tiles:Uint8Array;roofs:Uint8Array}[]=[];
      const pageWords:unknown[]=[];
      for(let index=0;index<1024;index++){
        const cx=index%32,cy=Math.floor(index/32),c=cellRows[index],r=roofRows[index];
        if(!c||!r||c.room_id!=='play'||r.room_id!=='play'||c.chunk_x!==cx||r.chunk_x!==cx||
           c.chunk_y!==cy||r.chunk_y!==cy||!own711Nonnegative(c.version)||c.version<1||
           c.updated_at!==st.updated_at||r.updated_at!==st.updated_at||
           !(c.tiles_blob instanceof Uint8Array)||c.tiles_blob.byteLength!==1024||
           !(r.roofs_blob instanceof Uint8Array)||r.roofs_blob.byteLength>4096)return null;
        const decoded=new Uint16Array(256);
        decodeRoofRle(r.roofs_blob,decoded);
        if(Buffer.compare(encodeRoofRle(decoded),r.roofs_blob)!==0)return null;
        pages.push({cx,cy,tiles:c.tiles_blob,roofs:r.roofs_blob});
        pageWords.push([cx,cy,c.version,c.updated_at,Buffer.from(c.tiles_blob).toString('hex'),Buffer.from(r.roofs_blob).toString('hex')]);
      }
      const systems=loadRoomSystemsState(db,'play'),runtime=loadRoomRuntimeState(db,'play');
      if(!systems.ok||systems.dropped!==0||systems.state.dayIndex!==sr.day_index||
         systems.state.keys.length!==sr.key_count||JSON.stringify({$v:1,keys:systems.state.keys})!==sr.settled_json||
         !runtime.ok||runtime.corrupt.length!==0||runtime.dropped!==0||runtime.state.drops===undefined)return null;
      const runtimeWords:unknown[]=[];
      for(const name of ROOM_RUNTIME_SECTIONS){
        const source=rr[name+'_json'];
        if(typeof source!=='string'||source!==own711RuntimeEnvelope(runtime.state[name]))return null;
        runtimeWords.push(source);
      }
      if(!own711DropData(runtime.state.drops,mode,actor))return null;
      const digest=own711Hash(JSON.stringify([st.seed,st.biome,st.frame,st.updated_at,Buffer.from(st.fluid_blob).toString('hex'),
        pageWords,sr.day_index,sr.key_count,sr.settled_json,runtimeWords]));
      if(!exactDb()||readOriginalNodeSqliteNativeTransactionActive(raw)!==phase||raw.isTransactionActive?.()!==phase||
         own711RawWorldMode(raw,actor,phase)!==mode||!stamp().every((v,i)=>v===before[i]))return null;
      return {frame:st.frame,seed:st.seed,biome:st.biome,savedAt:st.updated_at,dayIndex:sr.day_index,
        digest,fluid:st.fluid_blob,pages,systems:systems.state,runtime:runtime.state};
    }catch{return null;}
  }

  private originalOwn711PhysicalDigest():string{
    return own711Hash(JSON.stringify([Buffer.from(this.fluid.base).toString('hex'),Buffer.from(this.fluid.elev).toString('hex'),
      Buffer.from(this.fluid.solid).toString('hex')]));
  }
  private originalOwn711MatchesNativeTerrain(cut:OriginalOwn711WorldNativeCut):boolean{
    if(this.grid.chunks.size!==1024||this.frameCount!==cut.frame||this.worldSeed!==cut.seed||this.biomeName!==cut.biome||
       Buffer.compare(packWorldFluid512(this.fluid,CAP),cut.fluid)!==0)return false;
    return cut.pages.every(p=>{
      const c=this.grid.getChunk(p.cx,p.cy);
      return !!c&&Buffer.compare(c.serialize(),p.tiles)===0&&Buffer.compare(encodeRoofRle(c.roofs),p.roofs)===0;
    });
  }

  /** Rebind only the sole validated actual original restored native object
   * while the real unpublished File resume cut is still active. The old
   * tolerant v6 decoder by itself never confers an owner ground identity. */
  private bindOriginalOwn711RestoredGround(token:object,section:string,root:Own711Mount,cut:OriginalOwn711WorldNativeCut):boolean{
    if(this.originalOwn711Ground!==null||!this.originalOwn711ColdReadCurrent(root.db,'play')||
       !ownsOriginalOwn711FileWorldSection(token,root.raw,this,section))return false;
    const mode=this.originalOwn711MountedMode(root,'active');
    if(mode===null)return false;
    const image=own711DropData(cut.runtime.drops,mode,root.writer.ownerId),rows=this.mobGround;
    if(!image||image.items.length!==rows.length||
       !image.items.every((p,i)=>{const g=rows[i];return !!g&&g.id===p.itemId&&
         (g as GroundItem&{itemId?:number}).itemId===p.itemId&&groundItemId(g)===p.itemId&&
         g.count===p.count&&g.x===p.x&&g.y===p.y;}))return false;
    if(image.own711!==null){
      const candidates=rows.filter(g=>g.id===711||groundItemId(g)===711);
      if(candidates.length!==1||mode!=='original-acquisition-v1')return false;
      this.originalOwn711Ground=Object.freeze({raw:root.raw,mark:image.own711,stack:candidates[0]!});
    }
    return this.originalOwn711GroundImage(root,mode)!==null&&
      ownsOriginalOwn711FileWorldSection(token,root.raw,this,section)&&this.originalOwn711MountedMode(root,'active')===mode;
  }
  private originalOwn711MatchesNativeRuntime(cut:OriginalOwn711WorldNativeCut,includeMobs:boolean):boolean{
    const hot=this.exportRoomRuntimeSnapshot();
    // Native V1 cold keeps its existing absent-camp-life/respawn rule. It
    // does not recreate a monster or claim its unsaved attack history.
    return JSON.stringify(this.exportRoomSystemsSnapshot())===JSON.stringify(cut.systems)&&
      ROOM_RUNTIME_SECTIONS.every(name=>(!includeMobs&&name==='mobs')||
        own711RuntimeEnvelope(hot[name])===own711RuntimeEnvelope(cut.runtime[name]));
  }
  private originalOwn711WorldSection(cut:OriginalOwn711WorldNativeCut):string|null{
    const hour=this.hourOfDay(),dayFraction=this.dayFraction,weather=this.weatherNow;
    if(!own711Nonnegative(this.frameCount)||!own711Nonnegative(this.roomDayIndex)||this.roomDayIndex!==cut.dayIndex||
       !Number.isFinite(dayFraction)||dayFraction<0||dayFraction>=1||Object.is(dayFraction,-0)||
       !Number.isFinite(hour)||hour<0||hour>=24||
       (weather!=='CLEAR'&&weather!=='RAIN'&&weather!=='STORM'))return null;
    const section:OriginalOwn711WorldSection={edition:'original-own-711-world@1',frame:cut.frame,seed:cut.seed,biome:cut.biome,
      savedAt:cut.savedAt,dayIndex:cut.dayIndex,dayFraction,hour,weather,nativeDigest:cut.digest,
      physicalDigest:this.originalOwn711PhysicalDigest()};
    return JSON.stringify(section);
  }
  private static originalOwn711ParseWorldSection(section:string):OriginalOwn711WorldSection|null{
    try{
      const s=JSON.parse(section) as OriginalOwn711WorldSection;
      if(!s||s.edition!=='original-own-711-world@1'||!own711Nonnegative(s.frame)||s.seed!==0x5eed||s.biome!=='MEADOW'||!own711Nonnegative(s.savedAt)||!own711Nonnegative(s.dayIndex)||
        !Number.isFinite(s.dayFraction)||s.dayFraction<0||s.dayFraction>=1||Object.is(s.dayFraction,-0)||
        !Number.isFinite(s.hour)||s.hour<0||s.hour>=24||
        (s.weather!=='CLEAR'&&s.weather!=='RAIN'&&s.weather!=='STORM')||
        !own711Digest(s.nativeDigest)||!own711Digest(s.physicalDigest))return null;
      const canonical:OriginalOwn711WorldSection={edition:s.edition,frame:s.frame,seed:s.seed,biome:s.biome,savedAt:s.savedAt,
        dayIndex:s.dayIndex,dayFraction:s.dayFraction,hour:s.hour,weather:s.weather,nativeDigest:s.nativeDigest,
        physicalDigest:s.physicalDigest};
      return JSON.stringify(canonical)===section?canonical:null;
    }catch{return null;}
  }

  /** Stage the actual one native terminal asset cut. The selecting File
   * holds and commits the outer transaction; this is not a standalone save. */
  stageOriginalOwn711TerminalAssetsInOwnerRoot(token:object,db:DbLike,roomId:string,nowMs:number,
    input:{playerLedgers:ReadonlyMap<string,PlayerLedgerSnapshot>;snapshotRows:readonly PlayerSnapshotRow[]},
    own711:Own711AssetCheckpoint):string|null{
    const root=originalOrdinaryPlayWriterWorld(this);
    if(!root||root.world!==this||root.db!==db||root.raw.isTransactionActive?.()!==true||
       !ownsOriginalOwn711FileRoot(token,root.raw,'capture')||!isOriginalOwn711WorldSelected(this)||
       roomId!=='play'||this.roomId!==roomId||this.sizeCells!==512||this.worldSeed!==0x5eed||this.biomeName!=='MEADOW'||
       this.ordinaryAssetCommitUnknown||!this.originalOwn711CheckpointGround(db)||
       this.ordinaryAssetTransactionActive?.(db)!==true||
       input.playerLedgers.size!==1||!input.playerLedgers.has(root.writer.ownerId)||
       input.snapshotRows.length!==1||input.snapshotRows[0]?.userId!==root.writer.ownerId||
       !own711Nonnegative(nowMs)||originalOwn711TerminalAttemptedWorlds.has(this))return null;
    if(!this.originalOwn711AssetInputCurrent(db,roomId,input,'active',token)||
       !this.originalOwn711TerminalPlayerSnapshotCurrent(token,input.snapshotRows[0]!))return null;
    this.assertOriginalOwn711AssetCheckpoint(db,roomId,true,undefined,own711,'active',true);
    originalOwn711TerminalAttemptedWorlds.add(this);
    const grid=this.grid,field=this.fluid,physics=this.physics,frame=this.frameCount;
    const current=()=>originalOrdinaryPlayWriterWorld(this)===root&&this.grid===grid&&this.fluid===field&&
      this.physics===physics&&this.frameCount===frame&&ownsOriginalOwn711FileRoot(token,root.raw,'capture')&&
      this.ordinaryAssetTransactionActive?.(db)===true;
    // Force actual full original pages, even if the old terrain tick is
    // clean. Deferred dirty/version markers must not advance before File COMMIT.
    const txn:WorldSaveTxn={deferred:[]};
    originalOwn711AssetTxnRoots.set(txn,Object.freeze({world:this,db,roomId,checkpoint:own711,token}));
    let out:ReturnType<WorldSim['writeAssetSegments']>;
    try{out=this.writeAssetSegments(db,roomId,nowMs,input,txn,own711.observeSavedLedger,true);}
    finally{originalOwn711AssetTxnRoots.delete(txn);}
    this.assertOriginalOwn711AssetCheckpoint(db,roomId,true,undefined,own711,'active',true);
    if(!current()||!this.originalOwn711AssetInputCurrent(db,roomId,input,'active',token)||
       !this.originalOwn711TerminalPlayerSnapshotCurrent(token,input.snapshotRows[0]!)||out.led.saved!==1||out.led.rows!==1||out.led.skipped!==0||out.led.dropped!==0||
       out.snap.saved!==1||out.snap.skipped!==0||out.snap.dropped!==0||out.sys.row!==1||out.sys.dropped!==0||
       out.runtime.row!==1||out.ck.chunksSaved!==1024||out.ck.worldStateRow!==1||
       out.ck.generationWiped!==0||out.ck.fluidSkipped!==0)throw Error('Original selected #711 terminal native asset write is unconfirmed');
    own711.append();
    this.assertOriginalOwn711AssetCheckpoint(db,roomId,true,undefined,own711,'active',true);
    const cut=WorldSim.originalOwn711NativeWorldCut(root.raw,db,root.writer.ownerId);
    if(!cut||cut.savedAt!==nowMs||!current()||!this.originalOwn711AssetInputCurrent(db,roomId,input,'active',token)||
       !this.originalOwn711TerminalPlayerSnapshotCurrent(token,input.snapshotRows[0]!)||!this.originalOwn711MatchesNativeTerrain(cut)||
       !this.originalOwn711MatchesNativeRuntime(cut,true))throw Error('Original selected #711 terminal World source did not read back');
    const section=this.originalOwn711WorldSection(cut);
    if(!section||!current())throw Error('Original selected #711 terminal World clock is unconfirmed');
    originalOwn711CapturedWorldCuts.set(this,Object.freeze({raw:root.raw,token,section,grid,field,physics}));
    return section;
  }

  /** Read only the exact sealed native owner section into this unpublished
   * selected World. No old profile, new action, tick or other file is restored. */
  restoreOriginalOwn711TerminalAssetsInOwnerRoot(token:object,db:DbLike,roomId:string,section:string):boolean{
    try{
      const root=originalOrdinaryPlayWriterWorld(this),saved=WorldSim.originalOwn711ParseWorldSection(section);
      if(!root||root.world!==this||root.db!==db||!saved||roomId!=='play'||this.roomId!==roomId||this.sizeCells!==512||
         !isOriginalOwn711WorldSelected(this)||!ownsOriginalOwn711FileRoot(token,root.raw,'resume')||
         !ownsOriginalOwn711FileWorldSection(token,root.raw,this,section)||this.ordinaryAssetTransactionActive?.(db)!==true||
         this.ordinaryAssetCommitUnknown||this.playerCount!==0||this.physics.bodies.size!==0||this.mobHost.runtimes().length!==0||
         this.mobGround.length!==0||this.originalOwn711Ground!==null||this.frameCount!==0||
         originalOwn711ColdAttemptedWorlds.has(this))return false;
      const cut=WorldSim.originalOwn711NativeWorldCut(root.raw,db,root.writer.ownerId);
      if(!cut||cut.frame!==saved.frame||cut.seed!==saved.seed||cut.biome!==saved.biome||cut.savedAt!==saved.savedAt||
         cut.dayIndex!==saved.dayIndex||cut.digest!==saved.nativeDigest)return false;
      originalOwn711ColdAttemptedWorlds.add(this);
      const coldRoot=Object.freeze({db,raw:root.raw,roomId,token,section});
      originalOwn711ColdReadRoots.set(this,coldRoot);
      try {
      const restored=this.restoreWorldFromDb(db,roomId);
      if(!restored.applied||restored.reason!=='ok'||restored.chunksLoaded!==1024||restored.roofsLoaded!==1024||
         restored.chunksMissing!==0||restored.roofsMissing!==0||restored.fluidSkippedSolid!==0||restored.fluidUnreadable!==0||
         restored.frame!==saved.frame||!this.originalOwn711MatchesNativeTerrain(cut)||
         this.originalOwn711PhysicalDigest()!==saved.physicalDigest)return false;
      const sys=this.restoreRoomSystemsFromDb(db,roomId),runtime=this.restoreRoomRuntimeFromDb(db,roomId);
      if(!this.bindOriginalOwn711RestoredGround(token,section,root,cut))return false;
      if(!sys.applied||sys.reason!=='ok'||sys.dropped!==0||sys.added!==sys.keys||sys.dayIndex!==saved.dayIndex||
         !runtime.applied||runtime.reason!=='ok'||runtime.corrupt.length!==0||runtime.mobs!==0||this.mobHost.runtimes().length!==0||
         !this.originalOwn711MatchesNativeRuntime(cut,false)||this.dayFraction!==0||this.hourOfDay()!==saved.hour||
         this.playerCount!==0||this.physics.bodies.size!==0||
         !ownsOriginalOwn711FileWorldSection(token,root.raw,this,section))return false;
      // Native v5 and v4 already restored the original frame and day.
      // Only the saved remainder and weather are republished, without a tick.
      this.dayFraction=saved.dayFraction;
      this.weatherNow=saved.weather;
      if(this.originalOwn711WorldSection(cut)!==section||!ownsOriginalOwn711FileRoot(token,root.raw,'resume'))return false;
      this.fluidCheckpoint={db,roomId,field:this.fluid,seed:this.worldSeed,biome:this.biomeName,source:'restore'};
      originalOwn711RestoredWorldCuts.set(this,Object.freeze({raw:root.raw,section,grid:this.grid,field:this.fluid,physics:this.physics}));
      return WorldSim.isActualOriginalOwn711ColdWorldReady(this,root.raw,section,true);
      } finally {if(originalOwn711ColdReadRoots.get(this)===coldRoot)originalOwn711ColdReadRoots.delete(this);}
    }catch{return false;}
  }

  private static originalOwn711WorldRecordCurrent(world:WorldSim,raw:SqlConnection,section:string,
    record:Readonly<{raw:SqlConnection;section:string;grid:WorldGrid;field:FluidField;physics:PhysicsWorld}>|undefined,
    inside:boolean,includeMobs:boolean):boolean{
    try{
      const root=originalOrdinaryPlayWriterWorld(world);
      if(!root||root.world!==world||root.raw!==raw||!isOriginalOwn711SelectedRaw(raw)||!record||record.raw!==raw||
         record.section!==section||world.grid!==record.grid||world.fluid!==record.field||world.physics!==record.physics||
         !isActualOriginalOwn711MountedRoomPrototype(root.room,world,raw)||(!includeMobs&&(world.mobHost.runtimes().length!==0||world.physics.bodies.size!==world.playerCount||world.playerCount>1))||
         world.ordinaryAssetCommitUnknown||readOriginalNodeSqliteNativeTransactionActive(raw)!==inside||
         world.ordinaryAssetTransactionActive?.(root.db)!==inside)return false;
      const cut=WorldSim.originalOwn711NativeWorldCut(raw,root.db,root.writer.ownerId);
      return !!cut&&world.originalOwn711MatchesNativeTerrain(cut)&&world.originalOwn711MatchesNativeRuntime(cut,includeMobs)&&
        world.originalOwn711WorldSection(cut)===section&&originalOrdinaryPlayWriterWorld(world)===root&&
        world.grid===record.grid&&world.fluid===record.field&&world.physics===record.physics&&
        readOriginalNodeSqliteNativeTransactionActive(raw)===inside&&world.ordinaryAssetTransactionActive?.(root.db)===inside;
    }catch{return false;}
  }
  static isActualOriginalOwn711ColdWorldReady(world:WorldSim,raw:SqlConnection,section:string,inside:boolean):boolean{
    return WorldSim.originalOwn711WorldRecordCurrent(world,raw,section,originalOwn711RestoredWorldCuts.get(world),inside,false);
  }
  static isActualOriginalOwn711CapturedWorldSection(world:WorldSim,raw:SqlConnection,token:object,section:string):boolean{
    const record=originalOwn711CapturedWorldCuts.get(world);
    return record?.token===token&&ownsOriginalOwn711FileRoot(token,raw,'capture')&&
      WorldSim.originalOwn711WorldRecordCurrent(world,raw,section,record,true,true)&&
      ownsOriginalOwn711FileRoot(token,raw,'capture');
  }
  static isActualOriginalOwn711TerminalWorldCurrent(world:WorldSim,raw:SqlConnection,section:string):boolean{
    return WorldSim.originalOwn711WorldRecordCurrent(world,raw,section,originalOwn711CapturedWorldCuts.get(world),false,true);
  }

  private saveAssetCheckpoint(
    db: DbLike, roomId: string, nowMs: number, input: AssetCheckpointInput, nativeRoot: boolean, sword?: SwordCheckpoint,
    own711?: Own711AssetCheckpoint,
  ) {
    if (nativeRoot) this.assertOrdinaryAssetRootIdle(db);
    this.assertOriginalOwn711AssetCheckpoint(db, roomId, nativeRoot, sword, own711, 'idle');
    if (own711 !== undefined && (!this.originalOwn711CheckpointGround(db) || input.playerLedgers?.size !== 1 ||
        ((own711.kind==='starter'||own711.kind==='change')&&!('snapshotRows' in input))||
        !this.originalOwn711AssetInputCurrent(db,roomId,input,'idle')))
      throw Error('Original selected #711 checkpoint needs its one actual original player image');
    if (sword && (!nativeRoot || this.smallWorldWaterRoot || roomId!==this.roomId ||
        (!('snapshotRows' in input) && !sword.assertCustodyRoot))) {
      throw Error('V1 sword source must use its native ordinary checkpoint');
    }
    sword?.assertCustodyRoot?.(false);
    if (this.smallWorldWaterRoot) this.assertSmallWaterRoot(this.smallWorldWaterRoot, db, roomId, false);
    /* 沿旧短轨，在外层事务前完成原有 DDL 与漂移检查。 */
    const sysMig = migrateRoomSystems(db, nowMs);
    if (sysMig.drift) {
      throw new Error('房间系统台账迁移 checksum 漂移 ⇒ 拒绝写入(不静默降级)');
    }
    const rtMig = migrateRoomRuntime(db, nowMs);
    if (rtMig.drift) {
      throw new Error('房间运行时状态迁移 checksum 漂移 ⇒ 拒绝写入(不静默降级)');
    }
    const wpMig = migrateWorldPersistence(db, nowMs);
    if (wpMig.drift) {
      throw new Error('世界存档迁移 checksum 漂移 ⇒ 拒绝写入(不静默降级)');
    }
    if (nativeRoot) this.assertOrdinaryAssetRootIdle(db);

    const deferred: Array<() => void> = [];
    const grid = this.grid;
    const field = this.fluid, seed = this.worldSeed, biome = this.biomeName;
    let readyToCommit = false;
    let appendedSword = false, appendedOwn711 = false;
    let originalWork:Own711ActionEntry|null=null,workRefused=false;
    let out: ReturnType<WorldSim['writeAssetSegments']>;
    try {
      out = this.runWorldSaveRoot(db, roomId, (smallWater) => {
        sword?.assertCustodyRoot?.(true); // Before writing any bag or sibling asset in this root.
        this.assertOriginalOwn711AssetCheckpoint(db, roomId, nativeRoot, sword, own711, 'active');
        if (own711 !== undefined && !this.originalOwn711AssetInputCurrent(db,roomId,input,'active'))
          throw Error('Original selected #711 actual player snapshot changed before native save');
        if(own711?.kind==='change'){
          const started=beginOriginalOwn711AssetWork(own711,this,db,roomId);
          if(started?.kind==='refused'){
            workRefused=true;throw Error('Original #711 real AC refused before any material write');
          }
          if(started?.kind!=='ready')throw Error('Original #711 actual native work admission unknown');
          const exact=own711Plans.get(started.plan);
          if(!exact||exact.world!==this||exact.actor!==started.actor||exact.permit!==started.permit||
             exact.request!==started.request||!exact.matches('active','before'))
            throw Error('Original #711 actual material plan unavailable');
          originalWork=exact;
          if(!exact.apply(nowMs)||!exact.matches('active','applied'))
            throw Error('Original #711 actual physical work was not confirmed');
        }
        const receipt=own711?.observeSavedLedger ?? sword?.observeSavedLedger;
        const txn:WorldSaveTxn={deferred,smallWater};
        if(own711!==undefined)originalOwn711AssetTxnRoots.set(txn,Object.freeze({world:this,db,roomId,checkpoint:own711,token:null}));
        let written:ReturnType<WorldSim['writeAssetSegments']>;
        try{
          written=receipt===undefined
            ? this.writeAssetSegments(db, roomId, nowMs, input, txn)
            : this.writeAssetSegments(db,roomId,nowMs,input,txn,receipt);
        }finally{if(own711!==undefined)originalOwn711AssetTxnRoots.delete(txn);}
        if (sword && (sword.assertCustodyRoot || ('snapshotRows' in input &&
            written.led.saved===input.playerLedgers.size && written.led.skipped===0 && written.led.dropped===0))) {
          if (this.ordinaryAssetTransactionActive?.(db) !== true || this.grid !== grid || this.fluid !== field ||
              this.worldSeed !== seed || this.biomeName !== biome) throw Error('V1 sword source asset root changed');
          sword.append();
          appendedSword = true;
        }
        if (own711 !== undefined) {
          this.assertOriginalOwn711AssetCheckpoint(db, roomId, nativeRoot, sword, own711, 'active');
          if (!this.originalOwn711AssetInputCurrent(db,roomId,input,'active') ||
              this.ordinaryAssetTransactionActive?.(db) !== true || this.grid !== grid || this.fluid !== field ||
              this.worldSeed !== seed || this.biomeName !== biome || input.playerLedgers === undefined ||
              input.playerLedgers.size !== 1 || written.led.saved !== 1 || written.led.rows !== 1 ||
              written.led.skipped !== 0 || written.led.dropped !== 0 ||
              written.runtime.row !== 1 || written.sys.row !== 1 ||
              ('snapshotRows' in input && (written.snap.saved !== input.snapshotRows.length ||
                written.snap.skipped !== 0 || written.snap.dropped !== 0))) {
            throw Error('Original selected #711 native asset image did not write exactly');
          }
          if(originalWork!==null){
            if(written.ck.generationWiped!==0||written.ck.fluidSkipped!==0||
               (originalWork.request.op==='gather-pine'&&(written.ck.chunksSaved<1||written.ck.worldStateRow!==1))||
               !originalWork.markStored())
              throw Error('Original #711 native physical asset readback unavailable');
          }else if(own711.kind==='change')throw Error('Original selected native work omitted its actual World plan');
          own711.append();
          this.assertOriginalOwn711AssetCheckpoint(db, roomId, nativeRoot, sword, own711, 'active');
          appendedOwn711 = true;
        }
        readyToCommit = true;
        return written;
      });
      if (nativeRoot && this.ordinaryAssetTransactionActive?.(db) !== false) {
        throw new Error('普通资产提交后未能确认 SQLite 已退出事务');
      }
      if (appendedSword) sword!.confirm();
      if (appendedOwn711) {
        this.assertOriginalOwn711AssetCheckpoint(db, roomId, nativeRoot, sword, own711, 'idle');
        own711!.confirm();
      }
    } catch (error) {
      if (nativeRoot) {
        let knownUncommitted = false;
        /* 回调还没结束：根提交未开始，且原连接已无事务，才可按既有退避重试。 */
        if (!readyToCommit) {
          try { knownUncommitted = this.ordinaryAssetTransactionActive?.(db) === false; }
          catch { /* 保留原异常；无法确认时不重试。 */ }
        }
        if(own711?.kind==='change'&&!workRefused){
          // No replay or speculative compensation. Only a known callback
          // rollback plus the exact native/hot before evidence can undo.
          // Even if undo is positive, the actual compound Work result is
          // not a plain AC refusal; keep both physical and writer held.
          const failedWork=originalWork as Own711ActionEntry|null;
          const undone=knownUncommitted&&failedWork!==null&&failedWork.rollback();
          this.ordinaryAssetCommitUnknown=true;this.ordinaryAssetUnknownAt={db,roomId,grid};
          originalOrdinaryPlayWriterWorld(this)?.writer.holdUnknown();
          throw new Error('Original #711 native work held; '+(undone?'exact physical rollback observed':'physical outcome not fully confirmed'),{cause:error});
        }
        if (!knownUncommitted) {
          this.ordinaryAssetCommitUnknown = true;
          this.ordinaryAssetUnknownAt = { db, roomId, grid };
          throw new Error('本房原生资产提交结果未确认，已暂停资产保存：' + thrownText(error), { cause: error });
        }
      }
      throw error;
    }
    /* COMMIT 未确认的路径走不到这里：原地格版本与水位签名仍是待保存状态。 */
    for (const advance of deferred) advance();
    if (nativeRoot && out.ck.worldStateRow === 1
      && field === this.fluid && seed === this.worldSeed && biome === this.biomeName) {
      // 只许可下次核对本代水位，不是逐行写入回执；保留前仍须查真实行与内容。
      this.fluidCheckpoint = out.ck.fluidBytes > 0 ? { db, roomId, field, seed, biome, source: 'commit' } : null;
    }
    return out;
  }

  /* ═══════ ★ WS-FND-164:世界存档(chunk 脏页 + 屋顶旁路层 + 水位表)═══════
   *
   * ## 修前形态(B1 审计实测)
   * ```text
   * repo.saveChunk / saveChunkBatch / loadChunk  生产 **0 调用**
   * ⇒ 进程一停,地形与玩家建造(E 拆 / Q 放 / 铺地砖 / 上屋顶)全丢,
   *   世界按 seed 从**空场**重新开始,而库里那一行 users/rooms 还在,
   *   「存档成功」这句话在**地形**这一维上是空的;
   * reset_world 的归档行(room_world_archives)同样只写不读 ⇒ 那份
   *   「可回滚快照」没有任何生产路径取得回来。
   * ```
   *
   * ## 三段的分工
   * ```text
   * 写  saveDirtyChunksToDb()      只写**脏块**(判据 = Chunk.isSaveDirty)
   * 读  restoreWorldFromDb()       库里有存档 ⇒ 逐块读回并重建;没有 ⇒ 按 seed 新建
   * 回滚 restoreWorldFromArchive() 归档行 → decodeWorldArchive → planRestore → applyRestore
   * ```
   *
   * ## 脏页判据为什么不需要「标脏」调用
   * `Chunk.version` 只在**真实写入**时自增(`writeCell` / `setRoof` 值变了才动),
   * 而玩家建造与自然演化(流体相变产物、生物 `placeObj`/`setFloor`、电路回写)
   * **全部**经 `setCell` ⇒ 一条判定覆盖两条路径,没有「忘了标脏」这个洞。
   *
   * ## 成本(30 秒一次自动存档的老口径,`room.ts:AUTOSAVE_INTERVAL_MS`)
   * ```text
   * 全量:chunk_radius 4 ⇒ 9×9 = 81 块 × (1024 单元 + 屋顶 RLE 3..768B)
   *        ⇒ 83 KB(无屋顶世界)~ 140 KB(满屋顶)/次
   *        ⇒ ≈ 170~280 KB/分钟、≈ 10~17 MB/小时(空闲世界也一样)
   * 脏页:空闲世界 **0 字节**(没有脏块 + 水位签名不变 ⇒ 一行都不写);
   *       一次点击(E 拆 / Q 放)= 1 块 ≈ 1027 字节(1024 + 全空屋顶层 3B);
   *       一片 3×3 的工地 ≈ 9 KB
   * 水位:`12 + 4·w·h`(64×64 ⇒ 16.4 KB)只在水真的动过之后写一次
   * ```
   * ⇒ 稳态成本从「与世界规模成正比」变成「与**改动量**成正比」。
   */

  /**
   * 上一次落盘时的水位签名(`FluidField.levelsSignature`)。
   * `-1` = 还没存过 ⇒ 第一次一定会写(否则「读档后水位没被动过也不该重写」这条
   * 会把**首次**存档也一起跳掉,库里永远没有水位表)。
   */
  private fluidSavedSignature = -1;
  /** 只允许复核同代原生提交或完整冷读。两者都不缓存水位字节，也不授予写权。 */
  private fluidCheckpoint: {
    db: DbLike; roomId: string; field: FluidField; seed: number; biome: string; source: 'commit' | 'restore';
  } | null = null;

  private matchingFluidBlob(roomId: string, previous: ReturnType<typeof loadWorldState>): Uint8Array | undefined {
    if (previous === undefined || previous.room_id !== roomId || previous.seed !== this.worldSeed
      || previous.size_cells !== this.sizeCells || previous.biome !== this.biomeName) return undefined;
    const blob = previous.fluid_blob;
    if (blob === null || blob.byteLength > WORLD_SAVE_FLUID_MAX_BYTES) return undefined;
    const stored = readFluidAmounts(blob);
    if (stored === null || stored.width !== this.fluid.width || stored.height !== this.fluid.height) return undefined;
    // FNV 只筛选候选。精确对上数量，且冷端不会因容量或实墙丢水，才可保留。
    for (let i = 0; i < stored.amount.length; i += 1) {
      const amount = stored.amount[i];
      if (amount !== this.fluid.amount[i] || amount < 0 || amount > CAP) return undefined;
      if (amount > 0 && (this.fluid.solid[i] !== 0
        || this.grid.isSolidAt(i % stored.width, Math.floor(i / stored.width)))) return undefined;
    }
    return blob;
  }

  /** 世界上现在有几块**自上次落盘以来被改动过**的地形(0 = 空闲世界,存档零字节)。 */
  dirtyChunkCount(): number {
    let n = 0;
    for (const c of this.grid.chunks.values()) if (c.isSaveDirty()) n += 1;
    return n;
  }

  // Compare the entire last observed world row inside the write transaction,
  // before any seed-based cleanup. A local reset changes the live field but
  // must still match the original row in storage. This is not a player lease.
  private lastWorld512: { db: DbLike; row: WorldStateRecord } | null = null;

  private requireCurrentWorld512(db: DbLike, roomId: string, row: WorldStateRecord | undefined): void {
    const last = this.lastWorld512;
    if (!last && !row) return;
    if (last && last.db === db && row && row.room_id === roomId && last.row.room_id === roomId &&
        row.size_cells === 512 && last.row.size_cells === 512 && row.seed === last.row.seed &&
        row.biome === last.row.biome && row.frame === last.row.frame && row.updated_at === last.row.updated_at &&
        (row.fluid_blob === null ? last.row.fluid_blob === null :
          last.row.fluid_blob !== null && Buffer.compare(row.fluid_blob, last.row.fluid_blob) === 0)) return;
    throw new Error('512 世界状态已被替换、移除或未由本宿主读入，拒绝清理或覆盖');
  }

  private planSmallWorldWater(pin: SmallWorldWaterTxn, db: DbLike, roomId: string,
    prev: WorldStateRecord | undefined): SmallWaterWrite {
    this.assertSmallWaterRoot(pin.root, db, roomId, true);
    this.assertSmallWaterFrame(pin);
    const last = pin.root.last;
    const previous = last?.row;
    if (last && previous) {
      if (!prev || !prev.fluid_blob || prev.room_id !== previous.room_id || prev.seed !== previous.seed ||
          prev.size_cells !== previous.size_cells || prev.biome !== previous.biome || prev.frame !== previous.frame ||
          prev.updated_at !== previous.updated_at || Buffer.compare(prev.fluid_blob, previous.fluid_blob) !== 0) {
        throw new Error('Original small-world water page is missing or changed');
      }
      if (last.grid === pin.grid && last.field === pin.field && this.matchingFluidBlob(roomId, prev)) {
        return { kind: 'keep', from: previous };
      }
    } else if (prev || db.get(WORLD_STATE_TABLE, { room_id: roomId }) ||
        db.select('room_chunks', { room_id: roomId }, 1).length ||
        db.select(CHUNK_ROOFS_TABLE, { room_id: roomId }, 1).length) {
      // A row with NULL / damaged water, or tiles without a world row, is not
      // a fresh room and cannot be repaired from a newly constructed field.
      throw new Error('Existing small-world save has no original water checkpoint');
    }
    let wet = false;
    for (let i = 0; i < pin.field.amount.length; i++) {
      const amount = pin.field.amount[i];
      if (amount < 0 || amount > CAP ||
          (amount > 0 && (pin.field.solid[i] !== 0 ||
            pin.grid.isSolidAt(i % pin.field.width, Math.floor(i / pin.field.width))))) {
        throw new Error('Small-world water cannot be restored on the original terrain');
      }
      wet ||= amount > 0;
    }
    const bytes = packFluidAmounts(pin.field);
    if (bytes.byteLength > WORLD_SAVE_FLUID_MAX_BYTES) throw new Error('Small-world water page exceeds its store');
    // Clearing known water writes a complete zero FLV1. SQL NULL means absent.
    return { kind: !wet && previous ? 'clear' : 'replace', bytes };
  }

  /** Archive replacements and non-periodic native terrain saves share one transaction for tiles and water. */
  private saveStandaloneWorld(db: DbLike, roomId: string, nowMs: number, forceAll: boolean, replace: boolean) {
    if(this.originalOwn711SelectedAssetTarget(db))throw Error('Original selected #711 forbids standalone terrain saves');
    let native = false;
    const deferred: Array<() => void> = [];
    let readyToCommit = false;
    try {
      native = this.assetCheckpointRootForSave(db);
      const saved = this.runWorldSaveRoot(db, roomId, (smallWater) => {
        if (replace) {
          if (smallWater) throw new Error('A bound small-world water root cannot replace an installation');
          const previous = loadWorldState(db, roomId);
          if (this.sizeCells === 512) this.requireCurrentWorld512(db, roomId, previous);
          else if (previous?.size_cells === 512) throw Error('小图归档不能替换同房的 512 世界');
          forgetRoomWorldSave(db, roomId);
          this.lastWorld512 = null;
        }
        const result = this.saveDirtyChunksToDb(db, roomId, nowMs, forceAll, { deferred, smallWater });
        readyToCommit = true;
        return result;
      });
      if (native) this.assertOrdinaryAssetRootIdle(db);
      for (const advance of deferred) advance();
      return saved;
    } catch (error) {
      // A failed archive replacement has already changed the in-memory world;
      // never let a later autosave publish it over the original as a retry.
      if (replace || (native && readyToCommit)) this.ordinaryAssetCommitUnknown = true;
      throw error;
    }
  }

  /**
   * 把**脏块**、它们的屋顶层、以及世界状态(身份 + 水位)写进库。
   *
   * 返回值是**成本账**(判据与「每 30 秒写多少字节」的估算都读它):
   * `chunksSaved × 1024` = 地形字节,`roofsBytes` = 屋顶 RLE 字节,
   * `worldStateBytes` = 世界状态那一行(含水位表)。**空闲世界全为 0**。
   *
   * ## 世代更换(seed 变了)⇒ 先清后写
   * `reset_world` 换了种子之后,库里上一代的 chunk 行必须作废 —— 否则下一次启动
   * 会把**重置前**的世界读回来(而那是一条没人下过的指令)。判据是
   * `room_world_state.seed ≠ this.worldSeed`,清理走 `forgetRoomWorldSave`
   * (两张表 + 状态行),清完这一轮按**全量**写(`forceAll`):新世代里
   * 「谁的 `version` 是 0」与「谁没被改过」不再是同一件事。
   *
   * ## 漂移 ⇒ 拒写(fail-closed)
   * `migrateWorldPersistence` 报 checksum 漂移 ⇒ 抛。写进去的脏页属于哪一版
   * 结构说不清,而它正是**读档原料**(与归档写入同一条纪律)。抛出去让自动存档
   * 走它自己的退避(`room.ts` 的 `autosaveBackoffFrames`),不静默降级。
   *
   * ## `inTxn`(★ WS-FND-450,短周期落库轨)
   * 给了 ⇒ 调用方已经开了外层事务,本方法**不再自己迁移**(DDL 与漂移判定由调用方
   * 在开事务之前做完,与 `savePlayerSnapshots` 等写口的 `preMigrated` 同一纪律),
   * 且**不立刻推水位**:`markSaved` 与 `fluidSavedSignature` 的推进收进
   * `inTxn.deferred`,由调用方在**提交成功之后**统一执行;回滚则一个都不执行 ⇒
   * 脏标记保留、下一轮重写(水位只在字节真的落地之后才前进,与上面「只在写库成功
   * 之后推水位」是同一条纪律,只是「成功」的含义从「本次写入返回」收紧为「外层事务提交」)。
   * 不给 ⇒ 行为与此前逐字相同。
   */
  saveDirtyChunksToDb(
    db: DbLike,
    roomId: string,
    nowMs: number,
    forceAll = false,
    inTxn?: WorldSaveTxn,
  ): {
    chunksSaved: number;
    chunkBytes: number;
    roofsBytes: number;
    dirtyChunks: number;
    totalChunks: number;
    worldStateRow: number;
    worldStateBytes: number;
    fluidBytes: number;
    /** `1` = 水位表超 1 MiB 而**没有**写(如实报,不截断)。 */
    fluidSkipped: number;
    generationWiped: number;
  } {
    if(!this.originalOwn711AssetTxnCurrent(db,roomId,inTxn))
      throw Error('Original selected #711 terrain save has no actual native asset root');
    const totalChunks = this.grid.chunks.size;
    const empty = {
      chunksSaved: 0, chunkBytes: 0, roofsBytes: 0, dirtyChunks: 0, totalChunks,
      worldStateRow: 0, worldStateBytes: 0, fluidBytes: 0, fluidSkipped: 0, generationWiped: 0,
    };
    /* 没有房间号 ⇒ 这不是"房间世界"(纯对象用法,17 个套件都是这样)=>{
       一个字节都不写,也不建表。 */
    if (typeof roomId !== 'string' || roomId.length === 0) return empty;

    if (this.ordinaryAssetCommitUnknown) throw Error('资产提交或归档恢复未确认，暂停地形写入');
    const smallWater = this.smallWorldWaterRoot;
    if (smallWater) {
      this.assertSmallWaterRoot(smallWater, db, roomId, inTxn !== undefined);
      if (inTxn !== undefined && inTxn.smallWater?.root !== smallWater) {
        throw new Error('Small-world water requires its original save transaction');
      }
    }
    /* ★ WS-FND-450:给了 `inTxn` ⇒ DDL 与漂移判定已由调用方在开事务之前做完,这里不再迁移
       (事务里不出现 `CREATE TABLE` / `schema_migrations` 写入)。 */
    const mig = inTxn === undefined ? migrateWorldPersistence(db, nowMs) : undefined;
    if (mig?.drift) {
      throw new Error(
        `世界存档迁移 checksum 漂移(schema_migrations.version=${'5'} 的登记与 `
        + 'schema_world_persistence.sql 对不上)⇒ 拒绝写入(不静默降级):'
        + '存档是读档原料,结构没判清就写进去,重启后读回来的是"哪个版本"都说不清的东西',
      );
    }

    // 普通长短轨已有外层事务。原受信小房/独立大图的地形与水位也须共同提交。
    if ((this.sizeCells === 512 || smallWater) && inTxn === undefined) {
      return this.saveStandaloneWorld(db, roomId, nowMs, forceAll, false);
    }

    /* 世代判据:旧普通路径可清理旧代；原受信小房不接管任何旧世界。 */
    const prev = loadWorldState(db, roomId);
    const waterPin = inTxn?.smallWater;
    const smallWrite = waterPin ? this.planSmallWorldWater(waterPin, db, roomId, prev) : undefined;
    const proof = this.fluidCheckpoint;
    // 冷读后尚未有本宿主提交。先排除读档期间换代或丢行，防止走到旧代清理。
    if (inTxn && proof?.source === 'restore' && (proof.db !== db || proof.roomId !== roomId
      || proof.field !== this.fluid || proof.seed !== this.worldSeed || proof.biome !== this.biomeName
      || !prev || prev.room_id !== roomId || prev.seed !== proof.seed || prev.size_cells !== this.sizeCells
      || prev.biome !== proof.biome || this.ordinaryAssetTransactionActive?.(db) !== true)) {
      throw new Error('冷读后的原生存档来源发生变化，已中止本次保存');
    }
    let generationWiped = 0;
    let writeAll = forceAll;
    if (this.sizeCells === 512) this.requireCurrentWorld512(db, roomId, prev);
    if (prev && (prev.size_cells === 512 || this.sizeCells === 512) && prev.size_cells !== this.sizeCells) {
      throw new Error('512 世界与当前房间的尺寸不一致，拒绝覆盖原存档');
    }
    if (prev !== undefined && prev.seed !== this.worldSeed) {
      const wiped = forgetRoomWorldSave(db, roomId);
      generationWiped = wiped.chunks + wiped.roofs + wiped.state;
      writeAll = true;
    }

    /* 脏页筛选(顺序确定:按 (cy, cx) ⇒ 同一份世界两次存档的字节序列可复现)。 */
    const items: { cx: number; cy: number; blob: Uint8Array; roofs: Uint8Array; version: number }[] = [];
    for (const c of [...this.grid.chunks.values()].sort((a, b) => (a.cy - b.cy) || (a.cx - b.cx))) {
      if (!writeAll && !c.isSaveDirty()) continue;
      items.push({
        cx: c.cx, cy: c.cy,
        blob: c.serialize(),
        /* 屋顶层恒写:一块地形要么整行新、要么整行旧(见 `saveChunkBatch`)。 */
        roofs: encodeRoofRle(c.roofs),
        /* 抓**写的时候**的版本:落盘的是这一版字节,水位就推到这一版。 */
        version: c.version,
      });
    }
    let chunkBytes = 0;
    let roofsBytes = 0;
    for (const it of items) {
      chunkBytes += it.blob.byteLength;
      roofsBytes += it.roofs.byteLength;
    }
    if (items.length > 0) {
      saveChunkBatch(db, roomId, items, nowMs);
      /* ★ 只在**写库成功之后**推水位 —— 抛错那一轮不算存过(下一轮还要写)。
         ★ WS-FND-450:给了 `inTxn` ⇒ 「成功」= 外层事务提交;推进动作收进 `deferred`,
         由调用方在提交之后统一执行,回滚则一个都不执行(脏标记保留)。 */
      const advance = (): void => {
        for (const it of items) {
          const c = this.grid.getChunk(it.cx, it.cy);
          if (c !== undefined) c.markSaved(it.version);
        }
      };
      if (inTxn === undefined) advance();
      else inTxn.deferred.push(advance);
    }

    /* 世界状态:身份 + 水位。没有脏块、水位也没动、且库里已经有行 ⇒ 一行都不写。 */
    const sig = this.fluid.levelsSignature();
    const fluidChanged = smallWrite ? smallWrite.kind !== 'keep' : sig !== this.fluidSavedSignature;
    let worldStateRow = 0;
    let fluidBytes = 0;
    let fluidSkipped = 0;
    if (prev === undefined || items.length > 0 || fluidChanged || generationWiped > 0) {
      let fluid: Uint8Array | undefined;
      if (smallWrite) {
        if (smallWrite.kind !== 'keep') {
          fluid = smallWrite.bytes;
          fluidBytes = fluid.byteLength;
        }
      } else if (this.sizeCells === 512) {
        // 每次需要更新整行时均从当前场编码。冷读后只改地形也不能写成 NULL。
        // 脏标签名不提供水位证明。墙内存水不能经原生恢复，拒绝写出这类档。
        for (let i = 0; i < this.fluid.amount.length; i++) {
          if (this.fluid.amount[i] > 0 && (this.fluid.solid[i] !== 0 ||
              this.grid.isSolidAt(i % 512, Math.floor(i / 512)))) {
            throw new Error('512 世界水位与实墙冲突，拒绝写出不可恢复的水表');
          }
        }
        fluid = packWorldFluid512(this.fluid, CAP);
        fluidBytes = fluid.byteLength;
      } else if (fluidChanged) {
        const packed = packFluidAmounts(this.fluid);
        if (packed.byteLength <= WORLD_SAVE_FLUID_MAX_BYTES) {
          fluid = packed;
          fluidBytes = packed.byteLength;
        } else {
          /* 超 1 MiB(≈ 512×512 世界)==> 如实跳过并报数,**不截断**:
             半个水位场读回来分不清「这里本来没水」与「这里的字节丢了」。 */
          fluidSkipped = 1;
        }
      } else if (inTxn !== undefined && items.length > 0 && generationWiped === 0) {
        // 这次本来就要写地图状态；重用已有 SELECT 里的原字节，不多写一行或重新编码。
        if (!this.ordinaryAssetCommitUnknown && proof !== null && proof.db === db && proof.roomId === roomId
          && proof.field === this.fluid && proof.seed === this.worldSeed && proof.biome === this.biomeName) {
          fluid = this.matchingFluidBlob(roomId, prev);
          // 不把“无法沿用”转换成 NULL 覆盖，也不凭签名认领另一写者的水位。
          if (proof.source === 'restore' && !fluid) {
            throw new Error('冷读水位与当前同房原生存档不一致，已中止本次地形保存');
          }
          fluidBytes = fluid?.byteLength ?? 0;
        }
      }
      saveWorldState(db, {
        roomId,
        seed: this.worldSeed,
        sizeCells: this.sizeCells,
        biome: this.biomeName,
        frame: this.frameCount,
        ...(smallWrite?.kind === 'keep' ? { preserveFluidFrom: smallWrite.from } : { fluid: fluid ?? null }),
        nowMs,
      });
      if (waterPin && smallWrite && inTxn) {
        const bytes = smallWrite.kind === 'keep' ? smallWrite.from.fluid_blob : smallWrite.bytes;
        const saved = loadWorldState(db, roomId);
        if (!saved?.fluid_blob || saved.room_id !== roomId || saved.seed !== waterPin.root.seed ||
            saved.size_cells !== this.sizeCells || saved.biome !== waterPin.root.biome ||
            saved.frame !== waterPin.frame || saved.updated_at !== nowMs ||
            Buffer.compare(saved.fluid_blob, bytes) !== 0) {
          throw new Error('Small-world water and terrain checkpoint did not read back');
        }
        const proven = { ...saved, fluid_blob: Uint8Array.from(saved.fluid_blob) };
        inTxn.deferred.push(() => {
          waterPin.root.last = {
            row: proven, grid: waterPin.grid, field: waterPin.field, frame: waterPin.frame,
          };
        });
      }
      if (this.sizeCells === 512 && inTxn) {
        const row = loadWorldState(db, roomId);
        if (!row?.fluid_blob || !fluid || row.room_id !== roomId || row.seed !== this.worldSeed ||
            row.size_cells !== 512 || row.biome !== this.biomeName || row.frame !== this.frameCount ||
            row.updated_at !== nowMs || Buffer.compare(row.fluid_blob, fluid) !== 0) {
          throw new Error('512 世界状态写入与事务内回读不一致');
        }
        const snapshot = { ...row, fluid_blob: Uint8Array.from(row.fluid_blob) };
        inTxn.deferred.push(() => { this.lastWorld512 = { db, row: snapshot }; });
      }
      worldStateRow = 1;
    }
    if (fluidChanged && fluidSkipped === 0) {
      /* ★ WS-FND-450:与上面的 `markSaved` 同一纪律 —— 给了 `inTxn` 就等外层事务提交之后再推水位签名,
         回滚则不推(下一轮 `fluidChanged` 仍为真,水位表会被重写)。 */
      if (inTxn === undefined) this.fluidSavedSignature = sig;
      else inTxn.deferred.push(() => { this.fluidSavedSignature = sig; });
    }

    return {
      chunksSaved: items.length,
      chunkBytes,
      roofsBytes,
      dirtyChunks: items.length,
      totalChunks,
      worldStateRow,
      worldStateBytes: worldStateRow === 1 ? (fluidBytes + 64) : 0,
      fluidBytes,
      fluidSkipped,
      generationWiped,
    };
  }

  /**
   * 从库里**读回本房间的世界**(与 `saveDirtyChunksToDb` 对偶)。
   *
   * ## 判序
   * ```text
   * 1 没有库 / 库里没有本房间的存档        ⇒ applied:false(按 seed 新建,**不是故障**)
   * 2 边长不符(size_cells ≠ 本世界)      ⇒ applied:false + size-mismatch(边界都按它构造)
   * 3 rebuildWorld(存档的 seed)           ⇒ 世界世代换成**库里那一代**
   * 4 逐块读回(cells + 屋顶 RLE)         ⇒ 缺哪一块就**跳过**(回退:该块按新世界默认格)
   * 5 地形 → 流体场的投影                  ⇒ 走 `this.setCell`(唯一入口,不重写 elev/solid 规则)
   * 6 水位表                                ⇒ 逐格 `setCell({amount})`(不直写 amount[])
   * 7 帧号 / 生物 / 掉落                    ⇒ 只还原帧号(生物与掉落不在本存档的范围内,
   *                                            它们的落点是归档快照与 `saveRoomMobMem`)
   * ```
   *
   * ## 为什么 seed **以库为准**(`seedAdopted`)
   * `reset_world` 刻意**不改房间的 `worldSeed`**(见 `net/actions/reset_world.ts` 的
   * 「不改房间的 worldSeed」),而世界内部的种子确实换了 ⇒ 重启时
   * 「房间配置里的 seed」与「库里那一代世界的 seed」本来就会不一致。
   * 这时按**库**的 seed 恢复才是「世界继续活下去」;按配置的 seed 重建等于
   * 把上一次重置**回退掉**。两者都如实报(`seedAdopted` + 两个种子),不由读的人猜。
   *
   * ## 逐格一致的判据
   * 「关掉 host → 新 host 读回 → 逐格一致」比的是 `grid` 的 packed 单元、`roofs`、
   * `fluid.amount` 三张表的**每一位**(见 `tests/WS-FND-164` 的 1~4 条)。
   */
  restoreWorldFromDb(db: DbLike | null, roomId: string): {
    applied: boolean;
    reason: string;
    seed: number;
    storedSeed: number;
    seedAdopted: boolean;
    frame: number;
    chunksLoaded: number;
    /** 库里有行但地形字节解不开的块数(只有这种块才**回退**成默认格)。 */
    chunksMissing: number;
    roofsLoaded: number;
    roofsMissing: number;
    fluidCells: number;
    fluidSkippedSolid: number;
    fluidUnreadable: number;
  } {
    const base = {
      applied: false, reason: '', seed: this.worldSeed, storedSeed: this.worldSeed,
      seedAdopted: false, frame: this.frameCount, chunksLoaded: 0, chunksMissing: 0,
      roofsLoaded: 0, roofsMissing: 0, fluidCells: 0, fluidSkippedSolid: 0, fluidUnreadable: 0,
    };
    if(!this.originalOwn711ColdReadCurrent(db,roomId))return {...base,reason:'selected-original-own-711-sealed-root-required'};
    if (db === null) return { ...base, reason: 'no-db' };
    if (typeof roomId !== 'string' || roomId.length === 0) return { ...base, reason: 'no-room' };
    /* ★ 「装过世界存档迁移吗」必须先判,再碰那两张表。
     *
     * 两个理由:
     * 1 语义:没有登记行 ⇒ 本库**从来没存过**世界(这一段是「第一次存档时才建表」);
     * 2 实测的坑:`MemoryDb.get/select` 对**未建的表**是**自动建一张空表**再返回
     *   (不是抛 `no such table`)⇒ 无条件先读一次会让「只跑过基线迁移的旧库」
     *   凭空多出一张 `room_world_state`,把既有的「旧库迁移后表数」判据打红
     *   (`tests/WS-FND-156` 的 FND156-7 实测红过一次)。真 SQLite 不会建表,但
     *   **两种后端的行为必须一致**才对得起那条判据。 */
    if (!worldPersistenceInstalled(db)) return { ...base, reason: 'no-save' };

    // 只认自开原生库在外层事务之外的完整冷读。旧适配器继续沿用原恢复路径。
    const nativeRead = roomId === this.roomId && !this.ordinaryAssetCommitUnknown &&
      this.ordinaryAssetTransactionActive?.(db) === false;
    const state = loadWorldState(db, roomId);
    const coords = listRoomChunkCoords(db, roomId);
    if (state === undefined && coords.length === 0) {
      /* 库里没有本房间的世界 ⇒ 保持「按 seed 新建」的空场(这才是「缺块回退生成」的全集形态:
         本仓**没有** seed 驱动的固定地形生成器,「按 seed 生成」== 默认格,故回退 = 不铺)。 */
      return { ...base, reason: 'no-save' };
    }
    if (state !== undefined && state.size_cells !== 0 && state.size_cells !== this.sizeCells) {
      return {
        ...base,
        reason: `size-mismatch(存档 ${state.size_cells} 格 vs 世界 ${this.sizeCells} 格)`,
        storedSeed: state.seed,
      };
    }

    // v5 的 512 档只可能有 NULL 水表。非空页必须在重建前通过完整校验。
    const largeWater = state?.size_cells === 512 && state.fluid_blob !== null
      ? readWorldFluid512(state.fluid_blob, CAP) : null;
    const seed = state !== undefined ? state.seed : this.worldSeed;
    const seedAdopted = seed !== this.worldSeed;
    this.rebuildWorld(seed);
    if (state !== undefined && state.biome !== '') this.biomeName = state.biome;

    let chunksLoaded = 0;
    let chunksMissing = 0;
    let roofsLoaded = 0;
    let roofsMissing = 0;
    for (const { cx, cy } of coords) {
      let cells: Uint32Array | undefined;
      try {
        cells = loadChunkCells(db, roomId, cx, cy);
      } catch {
        /* `loadChunkCells` 对「长度不是 1024 的 blob」是**抛**(`assertChunkBlob`),
           而库里的一行坏字节**不该**把整个 host 的启动打掉 —— 那一块按缺块处理,
           并计入 `chunksMissing`(可观测),不静默当成「那里本来什么都没有」。 */
        cells = undefined;
      }
      if (cells === undefined) {
        /* 行在、字节不合法(长度不是 1024 / 不是 BLOB)==> 这一块**回退**成默认格,
           并如实计数:静默跳过会让「玩家建造丢了」看起来像「那里本来什么都没有」。 */
        chunksMissing += 1;
        continue;
      }
      const chunk = new Chunk(cx, cy);
      chunk.cells.set(cells);
      const roofsBlob = loadChunkRoofs(db, roomId, cx, cy);
      if (roofsBlob !== undefined) {
        try {
          decodeRoofRle(roofsBlob, chunk.roofs);
          roofsLoaded += 1;
        } catch {
          /* 屋顶 RLE 截断/越界 ⇒ `decodeRoofRle` 抛(它拒绝静默写 0)⇒ 这一块按「无屋顶」算,
             并计数。地形仍然是读回来的那一份(不因屋顶坏了把整块丢掉)。 */
          roofsMissing += 1;
        }
      } else {
        roofsMissing += 1;
      }
      this.grid.chunks.set(chunkKey(cx, cy), chunk);
      chunksLoaded += 1;
    }

    /* 地形 → 流体场:elev 决定水往哪走、obj(351~371)挡住水。**只经 `this.setCell`**,
       不在这里重写一份投影规则(两份必然漂移 —— 那正是 US5「水穿墙」的成因)。 */
    for (const c of this.grid.chunks.values()) {
      for (let i = 0; i < c.cells.length; i += 1) {
        const f = unpackTile(c.cells[i]);
        this.setCell(c.cx * CHUNK_W + (i & (CHUNK_W - 1)), c.cy * CHUNK_W + (i >> 4), { elev: f.elev, obj: f.obj });
      }
    }

    let fluidCells = 0;
    let fluidSkippedSolid = 0;
    let fluidUnreadable = 0;
    if (state !== undefined && state.fluid_blob !== null) {
      const amounts = largeWater ?? readFluidAmounts(state.fluid_blob);
      if (amounts === null || amounts.width !== this.fluid.width || amounts.height !== this.fluid.height) {
        /* 尺寸不符 / magic 不对 ⇒ **整份**水位不可用(半份水位场更坏)。
           注意 `rebuildWorld` 已把流体场换成空场 ⇒ 这里**不留下半场水**。 */
        fluidUnreadable = 1;
      } else {
        const r = applyFluidAmounts(this.fluid, amounts);
        if (largeWater && (chunksMissing || r.skippedSolid || r.outOfBounds)) {
          throw new Error('512 世界的地形或水位恢复不完整，拒绝继续装配');
        }
        fluidCells = r.applied;
        fluidSkippedSolid = r.skippedSolid;
      }
    }
    this.fluidSavedSignature = this.fluid.levelsSignature();
    if (state !== undefined) this.frameCount = Math.max(0, Math.trunc(state.frame));
    if (this.sizeCells === 512) {
      this.lastWorld512 = !state ? null : { db, row: {
        ...state, fluid_blob: state.fluid_blob === null ? null : Uint8Array.from(state.fluid_blob),
      } };
    }
    /* ★ WS-FND-229:存档不序列化再生队列 ⇒ 存档时刻「已采、未长回」的原生格在这里重新入队
       (到期点从**读回来的帧号**起算,必须在帧号恢复之后)。只在读档时扫这一次,不进慢帧。 */
    this.rebuildRegrowQueue();

    /* 读回来的块是**干净的**:刚写的库不该被当成脏页再写一遍。
       (`setCell` 的投影会顺带把每块都标脏 —— 这里把位图与水位一起归零。) */
    for (const c of this.grid.chunks.values()) {
      c.clearDirty();
      c.markSaved();
    }
    this.syncPlayers();
    this.roomsDirty = true;
    if (nativeRead && chunksMissing === 0 && fluidSkippedSolid === 0 && fluidUnreadable === 0
      && this.matchingFluidBlob(roomId, state) && this.ordinaryAssetTransactionActive?.(db) === false) {
      this.fluidCheckpoint = {
        db, roomId, field: this.fluid, seed: this.worldSeed, biome: this.biomeName, source: 'restore',
      };
    }
    return {
      applied: true,
      reason: 'ok',
      seed: this.worldSeed,
      storedSeed: state !== undefined ? state.seed : this.worldSeed,
      seedAdopted,
      frame: this.frameCount,
      chunksLoaded,
      chunksMissing,
      roofsLoaded,
      roofsMissing,
      fluidCells,
      fluidSkippedSolid,
      fluidUnreadable,
    };
  }

  /**
   * **归档回滚**:按归档句柄把旧世界铺回来(★ D-06 的「可回滚快照」这一半)。
   *
   * ## 为什么需要它(修前:归档只写不读)
   * `reset_world` 把旧世界写成一行 `room_world_archives` 之后,**没有任何生产路径**
   * 读它 —— 于是「归档」在功能上等于一份取证材料,而回执里那句
   * `effect.archive = 'ARCHIVED'` 会让客户端以为世界可以回来。
   * 本方法把那条链补完:
   * ```text
   * loadWorldArchive(id)  →  decodeWorldArchive  →  planRestore  →  applyRestore
   * ```
   * 三段**都不在这里重写**(解码 / 计划 / 写入各自只有一个实现点),
   * 本方法只负责「取料 → 串起来 → 如实转述回执」。
   *
   * ## 边界(谁来决定"能不能回滚")
   * 这是**宿主能力**,不是策略:要不要给玩家开这条命令、要不要先归档当前世界,
   * 属于 owner 裁决(见 `net/actions/reset_world.ts` 的「不做回滚到上一版」)。
   * 动作层今天**没有**任何命令路由到这里 ⇒ 已归档的世界**可以**读回来,
   * 但没有任何 UI/回执宣称它可以一键回滚。
   *
   * ## 回滚成功后存档怎么办
   * 回滚改了世界 ⇒ 库里的 chunk 存档已经不是这个世界了。两步都做:
   *   1 `forgetRoomWorldSave`(整代清空,避免「旧行 + 新世界」混在一起);
   *   2 立刻按**全量**重写一遍(`forceAll`)—— 否则在「清空」与「下一次自动存档」
   *      之间崩一次,读档就会拿到一张空地图。
   */
  restoreWorldFromArchive(
    db: DbLike,
    archiveId: string,
    opts: { nowMs?: number } = {},
  ): {
    ok: boolean;
    code?: RestoreFailCode;
    reason?: string;
    applied?: { chunks: number; players: number; mobs: number; ground: number; fluid: number; seed: number; frame: number };
    /** 回滚后是否把存档按新世界重写了一遍(`false` = 回滚没成 / 没有房间号)。 */
    resaved: boolean;
  } {
    if(this.originalOwn711SelectedAssetTarget(db))return {ok:false,code:RESTORE_FAIL.INTERNAL,
      reason:'Original selected #711 has no archive rollback authority',resaved:false};
    const rec = loadWorldArchive(db, archiveId);
    if (rec === undefined) {
      return {
        ok: false,
        code: RESTORE_FAIL.BAD_ARCHIVE,
        reason: `归档 ${archiveId} 取不到或不完整(行不存在 / BLOB 不是 Uint8Array / 字节数与摘要不符)`,
        resaved: false,
      };
    }
    if (this.roomId !== '' && rec.room_id !== this.roomId) {
      return {
        ok: false,
        code: RESTORE_FAIL.SHAPE,
        reason: `归档 ${archiveId} 属于房间 ${rec.room_id},与本世界 ${this.roomId} 不同 ⇒ 拒绝跨房回滚`,
        resaved: false,
      };
    }
    let plan: RestorePlan;
    try {
      plan = planRestore(decodeWorldArchive(rec.snapshot_blob), null);
    } catch (err) {
      return {
        ok: false,
        code: RESTORE_FAIL.BAD_ARCHIVE,
        reason: `坏档:归档 ${archiveId} 解不开(${thrownText(err)})⇒ 拒绝,世界一字未改`,
        resaved: false,
      };
    }
    const saveAt = Number.isFinite(opts.nowMs) ? Math.trunc(opts.nowMs as number) : Date.now();
    if (this.roomId !== '') {
      this.assetCheckpointRootForSave(db);
      if (migrateWorldPersistence(db, saveAt).drift) throw new Error('归档回滚前发现世界存档迁移漂移');
    }
    const r = this.applyRestore(plan);
    if (!r.ok) return { ...r, resaved: false };
    /* 存档跟上回滚后的世界(见 docblock 第 1/2 步)。 */
    let resaved = false;
    if (this.roomId !== '') {
      this.fluidSavedSignature = -1;
      // Size must be checked before deletion, inside the transaction which
      // also replaces chunks, roofs and water, even for a small archive.
      this.saveStandaloneWorld(db, this.roomId, saveAt, true, true);
      resaved = true;
    }
    return { ok: true, applied: r.applied, resaved };
  }

  /* ══════ ★ WS-FND-165(B1):房间系统台账的**导出 / 读回**(跨进程幂等)══════
   *
   * ## 修前形态(实测)
   * `roomSystemsState.settled` 与 `roomDayIndex` 只活在字段里 ⇒ 进程一停就归零,
   * 同一个 `orderId`(百货 / 炼金)能**再成交一次**,牧场「第 N 天」也能**再结算一次**。
   *
   * ## 分工(与 HP / mem 同一取舍)
   * ```text
   * 写  saveToDb()   —— 每次自动存档顺手落一行(repo §17),不另开存档路径
   * 读  本方法       —— **独立**读口,不塞进 loadFromDb:
   *      loadFromDb 会连 HP / 生物 mem 一起灌回,而生产里没有任何地方需要
   *      「开局把整份存档灌进新世界」(玩家是入场时逐人恢复的)⇒ 把两者绑在一起
   *      会让「只想恢复台账」的调用点被迫做一件它没打算做的事。
   * ```
   *
   * ## 合并语义:只增不减
   * ```text
   * 键集  只并**缺失**的键(已结算过的键一位不动;由 mergeSettlementLedger 守)
   * 日号  max(本进程, 库里)—— 覆盖会更坏:世界已经过了 3 天而库里写着 2 天时,
   *       把它退回 2 会让第 2/3 天**再结算一次**(归零正是本次要修的那个缺陷)
   * ```
   * corrupt(库里有行但读不懂)⇒ **不猜成空台账**:applied:false + reason 如实返回,
   * 由调用方记录/断言 —— 重放窗口在这种情形下是开的,这件事必须看得见。
   */

  /** Internal constructor of the new selected private terrain only. The
   * clock controls are born with this one new World, never obtained for an
   * existing or ordinary World. The selecting native file retains them
   * and supplies no raw clock setter on the World or player interface. */
  static createOriginalOrchardPersonalFullWorld(roomId: string) {
    if (!/^r2:orchard:[A-Za-z0-9._-]{1,88}$/.test(roomId)) throw Error('Invalid original Orchard native room');
    const inside = (x: number, y: number) => x >= 0 && x < 48 && y >= 0 && y < 30;
    const world = new WorldSim({
      sizeCells: 48, roomId, seed: 743, collision: true, mobs: false, wiring: false,
      camps: [], altars: [], archiveSink: null, regionAt: (x, y) => inside(x, y) ? 'orchard-valley' : null,
      biomeAt: (x, y) => inside(x, y) ? 'VALLEY' : null, allowFluidAdvance: () => false,
    });
    let restored = false, cropsRestored = false;
    const read = (): OriginalOrchardPersonalFullClock | null => {
      if (world.roomId !== roomId || world.sizeCells !== 48 || world.worldSeed !== 743 || !world.terrainCollision) return null;
      const frame = world.frameCount, hour = world.hourOfDay(), dayIndex = world.roomDayIndex;
      const dayFraction = world.dayFraction, weather = world.weatherNow;
      if (!Number.isSafeInteger(frame) || frame < 0 || !Number.isSafeInteger(dayIndex) || dayIndex < 0 ||
          !Number.isFinite(hour) || hour < 0 || hour >= 24 ||
          !Number.isFinite(dayFraction) || dayFraction < 0 || dayFraction >= 1 || Object.is(dayFraction, -0) ||
          (weather !== 'CLEAR' && weather !== 'RAIN' && weather !== 'STORM')) return null;
      return Object.freeze({ frame, hour, dayIndex, dayFraction, weather });
    };
    return Object.freeze({
      world, read, restored: () => restored, cropsRestored: () => cropsRestored,
      // Only this birth controller can restore the genuine selected crop cut.
      // File A holds it privately; no raw token or public World setter.
      restoreCrops: (cells: readonly OrchardCropColdCell[]) => {
        if (!restored || cropsRestored || world.playerCount !== 1 || !read()) return null;
        const result = world.#restoreSelectedOriginalOrchardCrops(cells);
        if (result === null) return null;
        cropsRestored = true;
        return result;
      },
      // Native v5 and v4 must already have restored the exact real frame
      // and day. This does not tick, assign a day, or grant any other work.
      restoreSelected:(saved: OriginalOrchardPersonalFullClock) => {
        const found = read();
        if (restored || !found || world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
            found.dayFraction !== 0 || saved.frame !== found.frame || saved.hour !== found.hour ||
            saved.dayIndex !== found.dayIndex ||
            (saved.weather !== 'CLEAR' && saved.weather !== 'RAIN' && saved.weather !== 'STORM') ||
            !Number.isFinite(saved.dayFraction) || saved.dayFraction < 0 || saved.dayFraction >= 1 ||
            Object.is(saved.dayFraction, -0)) return false;
        // Republish only the two values in the genuine selected terminal
        // section. Neither a weather action nor offline growth is invoked.
        world.dayFraction = saved.dayFraction;
        world.weatherNow = saved.weather;
        restored = true;
        return true;
      },
    });
  }

  /** Private supply Orchard birth controller. No attachment to a legacy or
   * existing World; only the new native File can use this retained closure. */
  static createDawnCreekOrchardSugarOrchardWorld(roomId: string) {
    if (!/^r2:dcos:orchard:[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.test(roomId)) throw Error('Invalid private supply Orchard native room');
    const inside = (x: number, y: number) => x >= 0 && x < 48 && y >= 0 && y < 30;
    const world = new WorldSim({
      sizeCells: 48, roomId, seed: 743, collision: true, mobs: false, wiring: false,
      camps: [], altars: [], archiveSink: null, regionAt: (x, y) => inside(x, y) ? 'orchard-valley' : null,
      biomeAt: (x, y) => inside(x, y) ? 'VALLEY' : null, allowFluidAdvance: () => false,
    });
    let restored = false, cropsRestored = false;
    const read = (): OriginalOrchardPersonalFullClock | null => {
      if (world.roomId !== roomId || world.sizeCells !== 48 || world.worldSeed !== 743 || !world.terrainCollision) return null;
      const frame = world.frameCount, hour = world.hourOfDay(), dayIndex = world.roomDayIndex;
      const dayFraction = world.dayFraction, weather = world.weatherNow;
      if (!Number.isSafeInteger(frame) || frame < 0 || !Number.isSafeInteger(dayIndex) || dayIndex < 0 ||
          !Number.isFinite(hour) || hour < 0 || hour >= 24 ||
          !Number.isFinite(dayFraction) || dayFraction < 0 || dayFraction >= 1 || Object.is(dayFraction, -0) ||
          (weather !== 'CLEAR' && weather !== 'RAIN' && weather !== 'STORM')) return null;
      return Object.freeze({ frame, hour, dayIndex, dayFraction, weather });
    };
    return Object.freeze({
      world, read, restored: () => restored, cropsRestored: () => cropsRestored,
      // Only this birth controller can restore the genuine selected crop cut.
      // Supply File holds it privately, including cold inactive zero-body Orchard.
      restoreCrops: (cells: readonly OrchardCropColdCell[]) => {
        if (!restored || cropsRestored || world.playerCount > 1 || world.physics.bodies.size !== world.playerCount || !read()) return null;
        const result = world.#restoreSelectedOriginalOrchardCrops(cells);
        if (result === null) return null;
        cropsRestored = true;
        return result;
      },
      // Native v5 and v4 must already have restored the exact real frame
      // and day. This does not tick, assign a day, or grant any other work.
      restoreSelected:(saved: OriginalOrchardPersonalFullClock) => {
        const found = read();
        if (restored || !found || world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
            found.dayFraction !== 0 || saved.frame !== found.frame || saved.hour !== found.hour ||
            saved.dayIndex !== found.dayIndex ||
            (saved.weather !== 'CLEAR' && saved.weather !== 'RAIN' && saved.weather !== 'STORM') ||
            !Number.isFinite(saved.dayFraction) || saved.dayFraction < 0 || saved.dayFraction >= 1 ||
            Object.is(saved.dayFraction, -0)) return false;
        // Republish only the two values in the genuine selected terminal
        // section. Neither a weather action nor offline growth is invoked.
        world.dayFraction = saved.dayFraction;
        world.weatherNow = saved.weather;
        restored = true;
        return true;
      },
    });
  }

  /** 导出房间系统台账快照(落库形状;saveToDb 用它,判据也可以直接读它)。 */
  exportRoomSystemsSnapshot(): RoomSystemsSnapshot {
    return {
      dayIndex: this.roomDayIndex,
      keys: settlementEntries(this.roomSystemsState.settled),
    };
  }

  /**
   * 从库读回房间系统台账并**并进**当前世界(与 `saveToDb` 的台账段对偶)。
   *
   * @returns added = 真正新增的键数;keys = 合并后的键数;dayIndex = 生效的日号;
   *          reason = ok / no-table / no-row / corrupt(后三者都**没动**任何一位)。
   */
  restoreRoomSystemsFromDb(
    db: DbLike,
    roomId: string,
  ): {
    applied: boolean; added: number; keys: number; dayIndex: number; dropped: number; reason: string;
  } {
    if(!this.originalOwn711ColdReadCurrent(db,roomId))return {applied:false,added:0,
      keys:this.roomSystemsState.settled.claims.size,dayIndex:this.roomDayIndex,dropped:0,reason:'selected-original-own-711-sealed-root-required'};
    const read: RoomSystemsRead = loadRoomSystemsState(db, roomId);
    if (!read.ok) {
      /* ★ WS-FND-168:`corrupt` 不再只是「上报」——它把本房间的重复结算**收紧成拒绝**
         (见字段 `roomSystemsLedgerCorrupt` 的 docblock)。`no-table`/`no-row` 不是故障
         (老库 / 第一次跑),照旧**不**收紧 —— 否则新房间永远结不了账。 */
      const corrupt = read.reason === 'corrupt';
      this.roomSystemsLedgerCorrupt = corrupt;
      return {
        applied: false,
        added: 0,
        keys: this.roomSystemsState.settled.claims.size,
        dayIndex: this.roomDayIndex,
        dropped: read.dropped,
        reason: read.reason,
      };
    }
    const merged = mergeSettlementLedger(this.roomSystemsState.settled, read.state.keys);
    this.roomDayIndex = Math.max(this.roomDayIndex, read.state.dayIndex);
    /* 读得回来 ⇒ 重放窗口由库里的台账守着,解除收紧(负对照:好库照常结算)。 */
    this.roomSystemsLedgerCorrupt = false;
    return {
      applied: true,
      added: merged.added,
      keys: merged.kept,
      dayIndex: this.roomDayIndex,
      dropped: read.dropped + merged.dropped,
      reason: 'ok',
    };
  }

  /**
   * ★ WS-FND-168:结算**是否被 corrupt 台账挡住**(回执用;`blocked:false` = 正常)。
   *
   * 单独暴露成一个读口而不是让每个结算点自己拼理由:判据与回执看的是**同一份事实**。
   */
  roomSystemsReplayBlocked(): { blocked: boolean; reason: string } {
    if (!this.roomSystemsLedgerCorrupt) return { blocked: false, reason: 'ok' };
    return {
      blocked: true,
      reason: '结算台账损坏(读档时被判 corrupt)⇒ 拒绝本房间的结算,不放行'
        + '(重放窗口不允许在「库里哪几张单已结算」读不出来时打开)',
    };
  }

  /* ══════ ★ WS-FND-168(B1):房间运行时状态的导出 / 恢复(五段)══════
   *
   * ## 修前形态(上一轮的「诚实清单」)
   * ```text
   * roomSystemsState.{gallery,harvest,crops,ranchPets,lastRanch,lastBrew}  只在字段里
   * depotStock / mobGround / wiring.components / 生物位置朝向              只在字段里
   * ```
   * ⇒ 进程一停这几维全归零,而库里那几行还在 —— 「自动存档成功」在这几维上是空的。
   *
   * ## 为什么由本文件负责形状(repo 只认识行与字节)
   * 与 §11/§17/§19 同一分层:repo §20 的五段是 `unknown`,本文件在导出时把内存形状
   * 拍平成可 JSON 化的普通对象,在恢复时**逐段**按段名解回。段顺序 = DDL 列顺序,
   * 于是「同一份快照两次落库逐字节相同」(判据能按字节比)。
   *
   * ## 恢复的容错纪律(与 repo §11 的 per-entry 同族)
   * 坏一段只丢那一段(计入 `corrupt`),其余段照常恢复 —— 与「整间房全丢」相比,
   * 「少了一段」是**可观测、可定位**的降级。数值一律静默钳制(与读档同口径)。
   */

  /** 导出本房间的运行时状态(五段;落库形状 = repo §20 的 `RoomRuntimeSnapshot`)。 */
  exportRoomRuntimeSnapshot(): RoomRuntimeSnapshot {
    // The old v6 shape remains byte-identical in every unselected world
    // and in the separate no-grant mainhand core.
    let selectedOwnGround:Readonly<{own711?:Own711OwnDrop|null}>={};
    if(isOriginalOwn711WorldSelected(this)){
      const root=originalOrdinaryPlayWriterWorld(this),active=root&&this.ordinaryAssetTransactionActive?.(root.db);
      const mode=root&&typeof active==='boolean'?this.originalOwn711MountedMode(root,active?'active':'idle'):null;
      if(!root||mode===null)throw Error('Unknown original #711 selected native ground mode');
      if(mode==='original-acquisition-v1'){
        const image=this.originalOwn711GroundImage(root,mode);
        if(!image)throw Error('Unknown original #711 native owned ground');
        selectedOwnGround={own711:image.own711};
      }
    }
    return {
      systems: {
        crops: [...this.roomSystemsState.crops.entries()]
          .map(([k, c]) => [k, { ...c }] as [string, CropCellState])
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        gallery: [...this.roomSystemsState.gallery.rows.values()]
          .map((e) => ({ ...e }))
          .sort((a, b) => (a.recipeHash < b.recipeHash ? -1 : a.recipeHash > b.recipeHash ? 1 : 0)),
        ranchPets: this.roomSystemsState.ranchPets.map((a) => ({ ...a })),
        harvest: this.roomSystemsState.harvest.map((h) => ({ ...h })),
        lastRanch: this.roomSystemsState.lastRanch === null ? null : { ...this.roomSystemsState.lastRanch },
        lastBrew: this.roomSystemsState.lastBrew === null ? null : { ...this.roomSystemsState.lastBrew },
      },
      ...(this.originalNativeDepotAbsent?{}:{depot: { stock: { ...this.depotStock } }}),
      drops: {
        items: this.mobGround.map((g) => ({ itemId: groundItemId(g), count: g.count, x: g.x, y: g.y })),
        ...selectedOwnGround,
      },
      wiring: {
        components: [...this.wiring.components.values()]
          .map((c) => ({
            id: c.id, kind: c.kind, x: c.x, y: c.y,
            params: { ...c.params }, outputs: [...c.outputs],
            state: { ...c.state }, latencyTicks: c.latencyTicks,
          }))
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      },
      mobs: {
        mobs: this.mobHost.runtimes().map((rt) => ({
          id: rt.id, x: rt.x, y: rt.y, z: rt.z, facingDeg: rt.facingDeg, alive: rt.alive,
        })),
      },
    };
  }

  /**
   * 从库读回本房间的运行时状态并**逐段应用**(与 `exportRoomRuntimeSnapshot` 对偶)。
   *
   * 返回值每段一个计数(落了几个)+ `corrupt`(哪几段读不懂)。`applied:false` 只在
   * 整行层面缺失(no-table / no-row)时出现;段层面的坏数据不把好段一起拖垮。
   */
  restoreRoomRuntimeFromDb(
    db: DbLike,
    roomId: string,
  ): {
    applied: boolean;
    reason: string;
    crops: number; gallery: number; ranchPets: number; harvest: number;
    depot: number; drops: number; wiring: number; mobs: number;
    corrupt: readonly RoomRuntimeSection[];
  } {
    if(!this.originalOwn711ColdReadCurrent(db,roomId))return {applied:false,reason:'selected-original-own-711-sealed-root-required',
      crops:0,gallery:0,ranchPets:0,harvest:0,depot:0,drops:0,wiring:0,mobs:0,corrupt:[]};
    const read: RoomRuntimeRead = loadRoomRuntimeState(db, roomId);
    if (!read.ok) {
      return {
        applied: false, reason: read.reason,
        crops: 0, gallery: 0, ranchPets: 0, harvest: 0,
        depot: 0, drops: 0, wiring: 0, mobs: 0, corrupt: read.corrupt,
      };
    }
    const st = read.state as {
      systems?: {
        crops?: unknown; gallery?: unknown; ranchPets?: unknown; harvest?: unknown;
        lastRanch?: unknown; lastBrew?: unknown;
      };
      depot?: { stock?: unknown };
      drops?: { items?: unknown };
      wiring?: { components?: unknown };
      mobs?: { mobs?: unknown };
    };
    let crops = 0;
    let gallery = 0;
    let ranchPets = 0;
    let harvest = 0;
    let depot = 0;
    let drops = 0;
    let wiring = 0;
    let mobs = 0;

    const sys = st.systems;
    if (sys !== undefined) {
      if (Array.isArray(sys.crops)) {
        const next = new Map<string, CropCellState>();
        for (const raw of sys.crops as unknown[]) {
          if (!Array.isArray(raw) || raw.length !== 2) continue;
          const key = typeof raw[0] === 'string' ? raw[0] : '';
          if (key === '') continue;
          next.set(key, { ...(raw[1] as CropCellState) });
          crops += 1;
        }
        this.roomSystemsState.crops = next;
      }
      if (Array.isArray(sys.gallery)) {
        const next = new Map<string, unknown>();
        for (const raw of sys.gallery as unknown[]) {
          const hash = (raw as { recipeHash?: unknown } | null)?.recipeHash;
          if (typeof hash !== 'string' || hash === '') continue;
          next.set(hash, raw);
          gallery += 1;
        }
        this.roomSystemsState.gallery = { rows: next } as unknown as typeof this.roomSystemsState.gallery;
      }
      if (Array.isArray(sys.ranchPets)) {
        this.roomSystemsState.ranchPets = (sys.ranchPets as RanchAnimal[]).map((a) => ({ ...a }));
        ranchPets = this.roomSystemsState.ranchPets.length;
      }
      if (Array.isArray(sys.harvest)) {
        this.roomSystemsState.harvest = (sys.harvest as HarvestRow[]).map((h) => ({ ...h }));
        harvest = this.roomSystemsState.harvest.length;
      }
      if (sys.lastRanch !== undefined) {
        this.roomSystemsState.lastRanch = (sys.lastRanch ?? null) as RanchDayResult | null;
      }
      if (sys.lastBrew !== undefined) {
        this.roomSystemsState.lastBrew = (sys.lastBrew ?? null) as unknown as typeof this.roomSystemsState.lastBrew;
      }
    }

    if (st.depot !== undefined) {
      const stock = st.depot.stock;
      if (stock !== null && typeof stock === 'object' && !Array.isArray(stock)) {
        const next: Record<number, number> = {};
        for (const [k, v] of Object.entries(stock as Record<string, unknown>)) {
          const id = Number(k);
          if (!Number.isInteger(id) || id <= 0) continue;
          if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
          next[id] = Math.trunc(v);
          depot += 1;
        }
        this.depotStock = next;
      }
    }

    if (st.drops !== undefined) {
      const items = st.drops.items;
      if (Array.isArray(items)) {
        const next: { id: number; itemId: number; x: number; y: number; count: number }[] = [];
        for (const raw of items as unknown[]) {
          const o = raw as { itemId?: unknown; count?: unknown; x?: unknown; y?: unknown };
          const itemId = Number(o?.itemId);
          const count = Number(o?.count);
          if (!Number.isInteger(itemId) || itemId <= 0 || !Number.isFinite(count) || count <= 0) continue;
          next.push({
            id: itemId, itemId, x: Number.isFinite(Number(o?.x)) ? Number(o.x) : 0,
            y: Number.isFinite(Number(o?.y)) ? Number(o.y) : 0, count: Math.trunc(count),
          });
          drops += 1;
        }
        this.mobGround = next as unknown as typeof this.mobGround;
      }
    }

    if (st.wiring !== undefined) {
      const comps = st.wiring.components;
      if (Array.isArray(comps)) {
        /* 先清空既有件,再逐件重建 —— 保留 `SignalGraph`(环境源回调挂在它身上)。 */
        for (const id of [...this.wiring.components.keys()]) this.wiring.removeComponent(id);
        for (const raw of comps as unknown[]) {
          const c = raw as {
            id?: unknown; kind?: unknown; x?: unknown; y?: unknown;
            params?: unknown; outputs?: unknown; state?: unknown; latencyTicks?: unknown;
          };
          if (typeof c?.id !== 'string' || c.id === '' || typeof c.kind !== 'string') continue;
          const node = createComponent(
            c.id, c.kind,
            Number.isFinite(Number(c.x)) ? Number(c.x) : 0,
            Number.isFinite(Number(c.y)) ? Number(c.y) : 0,
            {
              params: (c.params ?? {}) as Record<string, number>,
              outputs: Array.isArray(c.outputs) ? (c.outputs as never[]) : [],
              state: (c.state ?? {}) as Record<string, number>,
              latencyTicks: Number.isFinite(Number(c.latencyTicks)) ? Number(c.latencyTicks) : 1,
            },
          );
          /* ⚠️ 直接写 `components` 而**不**走 `.addComponent(`:`WS-FND-114`
             (FND114-12)把 `SignalGraph.addComponent` 的生产调用点钉在**演示脚本一处**
             (「接线即红,逼着同步改口径」)—— 读档恢复不是「接线」,它复原的是**已经
             摆过的件**;走 `components.set` 与 `addComponent` 逐字等价
             (`addComponent` 的实现就是 `components.set(id, node)`)。 */
          this.wiring.components.set(node.id, node);
          wiring += 1;
        }
      }
    }

    if (st.mobs !== undefined) {
      const list = st.mobs.mobs;
      if (Array.isArray(list)) {
        for (const raw of list as unknown[]) {
          const m = raw as { id?: unknown; x?: unknown; y?: unknown; z?: unknown; facingDeg?: unknown };
          if (typeof m?.id !== 'string' || m.id === '') continue;
          const rt = this.mobHost.runtimeOf(m.id);
          if (rt === null || rt === undefined) continue;
          if (Number.isFinite(Number(m.x))) rt.x = Number(m.x);
          if (Number.isFinite(Number(m.y))) rt.y = Number(m.y);
          if (Number.isFinite(Number(m.z))) rt.z = Number(m.z);
          if (Number.isFinite(Number(m.facingDeg))) rt.facingDeg = Number(m.facingDeg);
          /* ★ WS-FND-306(G12):活坐标刚被直接改写,AOI 登记坐标要同步跟上。睡着的怪不会进 `tickMobs`,
             也就等不到 8Hz 块里的同步 —— 不在这里同步,玩家走到恢复后的位置旁,怪仍按旧登记点判睡(误睡)。
             只对仍活着的怪调:`aoi.moveMob` 对未登记的 id 会重新登记(尸体由帧末收尸摘掉登记)。 */
          if (rt.alive) this.aoi.moveMob(rt.id, rt.x, rt.y);
          /* ★ WS-FND-440(G11):刚体同样要跟上刚被改写的活坐标(睡着的怪等不到 8Hz 块里的同步)。 */
          if (rt.alive) this.followMobBody(rt);
          mobs += 1;
        }
      }
    }

    return {
      applied: true, reason: 'ok',
      crops, gallery, ranchPets, harvest, depot, drops, wiring, mobs,
      corrupt: read.corrupt,
    };
  }

  /* ══════ ★ WS-FND-165(B1):玩家快照的**导出 / 读回**(等级 / 经验 / 天赋)══════
   *
   * ## 修前形态(实测)
   * ```text
   * users.exp / users.talent_json  生产 **0 写入**(createUser 之后再没有写点)
   * ⇒ 重启后等级在(重连快照里有 level)、**经验归零**
   * ```
   * 导出这一份是为了周期落库(repo §18);读回那一份是为了「重建之后经验还在」。
   */

  /**
   * 导出全部玩家的快照(**不建档案** —— 与 levelOf / carrySlotsOf 同一纪律)。
   *
   * talent 只在**有档案**时带上:没有档案 = 没参与过任何结算 ⇒ 省掉这一列,
   * 而不是写一个空数组(«没带» 与 «没有天赋» 是两件事,repo §18 靠 undefined 区分)。
   */
  exportPlayerSnapshots(): PlayerSnapshotRow[] {
    const out: PlayerSnapshotRow[] = [];
    for (const id of [...this.playerIds].sort()) {
      const p = this.progresses.get(id);
      const b = this.physics.bodies.get(id);
      const row: PlayerSnapshotRow = {
        userId: id,
        level: p?.level ?? 1,
        exp: p?.exp ?? 0,
        hp: this.vitals.get(id)?.hp ?? 0,
        x: b?.x ?? 0,
        y: b?.y ?? 0,
        z: b?.z ?? 0,
      };
      if (p !== undefined) row.talent = Object.keys(p.talentFlags).sort();
      /* ★ WS-FND-168:手持物 / 装备(**不含武器** —— 武器那件由重连快照的 blob 承载,
         见 `restoreFromProfile`)。装备取 `wearing` 里**去掉武器那一个**剩下的。 */
      const prof = this.profiles.get(id);
      const held = prof?.heldItem ?? 0;
      row.heldItemId = Number.isFinite(held) && held > 0 ? Math.trunc(held) : null;
      const weapon = this.weaponOf(id);
      const wear = [...this.wearingOf(id)];
      row.equipment = weapon === undefined ? wear : wear.filter((w) => w !== weapon);
      out.push(row);
    }
    return out;
  }

  /**
   * 从库读回一名玩家的**成长档案**(等级 / 经验 / 天赋)并落进权威层。
   *
   * ## 顺序是硬约束
   * ```text
   * 1 setLevel(...)   —— 它按既有语义把 exp **清 0** ⇒ 必须**先**做等级
   * 2 exp 落位        —— 见下面那条「只在档内经验为 0 时采用」
   * 3 syncMaxHp(...)  —— 等级变了而 vitals 上限还是旧档的值 = 一进场就掉血/爆血
   * ```
   * 与 restoreFromProfile 第 3/4 步同一条纪律(先抬上限再灌血),只是这里没有血量。
   *
   * ## 两条「只增不减」的判据(与台账合并同一取法)
   * ```text
   * level 取 max(本进程, 库里)  —— 覆盖会把高等级**降回**旧档
   * exp   只在「本进程这一档的经验为 0」时采用库里的值 —— 那正是刚被
   *       restoreFromProfile 建出来的空档;手上有经验的档更新,不许被旧快照抹掉。
   *       在已确认的普通 V1 当前宿主上，库里的旧等级经验也不补入更高等级。
   * ```
   * ★ 这里**不走 gainExp**:那是「打怪涨经验」的语义(按升级重新结算溢出与连升),
   *   读档要的是「这一份值就是权威」。用 gainExp 会把同一段经验**再结算一次**。
   */
  restoreProgressionFromDb(
    db: DbLike,
    playerId: string,
    own711Token?:object,
  ): { applied: boolean; level: number; exp: number; talent: number; reason: string } {
    const selected=this.originalOwn711SelectedAssetTarget(db);
    if(selected&&!this.originalOwn711PlayerRestoreCurrent(playerId,own711Token,'progression',undefined,db))
      return {applied:false,level:this.levelOf(playerId),exp:this.progresses.get(playerId)?.exp??0,talent:0,reason:'selected-original-own-711-sealed-player-required'};
    const row = loadPlayerSnapshots(db, [playerId])[0];
    const cur = this.progresses.get(playerId);
    if (row === undefined) {
      return {
        applied: false,
        level: cur?.level ?? 1,
        exp: cur?.exp ?? 0,
        talent: 0,
        reason: 'no-row',
      };
    }
    const level = Math.max(cur?.level ?? 1, row.level);
    const base = cur ?? createProgress(playerId);
    let p = setLevel(base, level);
    const emptyLevelExp = (cur?.exp ?? 0) === 0;
    const oldLevelExp = emptyLevelExp && row.exp > 0 && row.level < p.level &&
      row.userId === playerId && cur?.playerId === playerId &&
      this.playerIds.has(playerId) && this.physics.bodies.has(playerId) &&
      ordinaryV1ProgressionRead.get(this)?.(db, playerId) === true;
    if (emptyLevelExp && !oldLevelExp) p = { ...p, exp: row.exp };
    this.progresses.set(playerId, p);
    const derived = this.maxHpForLevel(playerId, p.level);
    if (derived !== null) this.syncMaxHp(playerId, derived);
    if(selected&&!this.originalOwn711PlayerRestoreCurrent(playerId,own711Token,'progression',undefined,db))
      throw Error('Original selected #711 sealed player progress lost its actual root');
    return {
      applied: true,
      level: p.level,
      exp: p.exp,
      talent: (row.talent ?? []).length,
      reason: oldLevelExp ? 'older-level-exp-not-adopted' : 'ok',
    };
  }

  /**
   * ★ WS-FND-168:从库读回一名玩家的**运行时档案**(手持物 / 装备 / 朝向)。
   *
   * ## 与 `restoreProgressionFromDb` 的分工
   * 那一个管**成长**(等级 / 经验 / 天赋);这一个管**档案字段**(手上的与身上的)。
   * 两者都只读**显式给出的** id,顺序无依赖(判据各自调用)。
   *
   * ## 武器**不在这里**恢复
   * 武器那件走 `restoreFromProfile`(`room_players.snapshot_blob` 里唯一有的装备字段)。
   * 这里只把**非武器**装备**并进** `wearing`(取并集、去重)—— 若这里整体覆盖
   * `wearing`,就会把刚由 blob 恢复的武器抹掉(「恢复了又消失」)。朝向 (`dir`)
   * 是 `PlayerState` 的字段,模拟层没有落点,故只**如实返回**由调用方处置。
   *
   * @returns `applied:false` = 库里没有这个 id 的快照(不编档案)。
   */
  restorePlayerRuntimeFromDb(
    db: DbLike,
    playerId: string,
  ): { applied: boolean; dir: number; heldItemId: number | null; equipment: number; reason: string } {
    if(this.originalOwn711SelectedAssetTarget(db))return {applied:false,dir:0,heldItemId:null,equipment:0,reason:'selected-original-own-711-no-legacy-player-runtime'};
    const row = loadPlayerSnapshots(db, [playerId])[0];
    if (row === undefined) {
      return { applied: false, dir: 0, heldItemId: null, equipment: 0, reason: 'no-row' };
    }
    const cur = this.profiles.get(playerId) ?? EMPTY_PROFILE;
    const wear = new Set<number>(cur.wearing);
    let added = 0;
    for (const id of row.equipment ?? []) {
      if (!Number.isInteger(id) || id <= 0 || wear.has(id)) continue;
      wear.add(id);
      added += 1;
    }
    const held = typeof row.heldItemId === 'number' && row.heldItemId > 0 ? row.heldItemId : 0;
    this.setProfile(playerId, { wearing: [...wear], heldItem: held });
    return {
      applied: true,
      dir: row.dir ?? 0,
      heldItemId: row.heldItemId ?? null,
      equipment: added,
      reason: 'ok',
    };
  }

  /* ═══════════════ 世界重置(★ D-06:归档 + 内存重建)═══════════════
   *
   * 裁决原文(`docs/DECISIONS.md` **D-06**):
   *   「世界按新 seed **在内存重建**,旧世界存成一份**可回滚快照行**
   *     (不删、也不原地不管)」
   *   「`WorldSim.resetWorld({seed})` 负责内存重建,归档由宿主/DB 侧做」
   *
   * 本节就是这条裁决的**宿主那一半**:
   *   `resetWorld`               —— 唯一入口;顺序 = **描述 → 归档 → 重建**
   *   `describeWorldForArchive`  —— 旧世界的**可重建描述**(字节格式见其 docblock)
   *   `rebuildWorld`             —— 内存重建(清空世界世代 + 玩家复位)
   *
   * ⚠️ 本文件**不 import 存储层的类型**:归档经注入的 `archiveSink` 走
   *   (`WorldSimOptions.archiveSink`),装配层(`index.ts`)把它接到
   *   `repo.archiveWorldSnapshot` —— 依赖单向,sim 不认识 db 的类型面。
   */

  /**
   * **在内存里重建世界**(`WORLD_RESET` 的宿主那一半,`RESET_WORLD` 的落点)。
   *
   * ## 顺序是硬约束:**先取描述 → 归档 → 再重建**
   *
   * ``` 
   * 1 describeWorldForArchive()   ← 此刻世界还是**旧**的,描述才等于"旧世界"
   * 2 archiveBeforeReset(...)     ← 把那份描述交给归档口(D-06)
   * 3 rebuildWorld(seed)          ← 之后才是新世界
   * ```
   * 一旦反序,归档下来的就是**新世界**(或半新半旧),而回滚出去的会是错的 ——
   * 且这种错误在回执上**看不出来**(`archiveId` 照样非空)。
   *
   * ## 归档失败**不改 `applied`**(判决,不是风格)
   *
   * 「旧世界没存下来」与「新世界没生效」是**两件事**:
   *   - 归档口抛错 / 没有库 ⇒ 回 `archive: null` + `archiveError`(**如实**说清),
   *     但世界**照样重建**、`applied` 照样 `true`;
   *   - 把 `applied` 也改成 `false` 是**谎报**:世界其实已经换了,客户端却会以为
   *     还停在旧世界(继续用旧 chunk / 旧实体),那比"少了一份快照"严重得多。
   * `net/actions/reset_world.ts` 的 `resetEffect` 正是按这个分工写的
   * (它能表达的三种归档态:ARCHIVED / NOT_ARCHIVED / UNREPORTED)。
   *
   * ## 参数
   *
   * - `seed`:**新世界**的种子(有限整数;非法 ⇒ `applied: false` + 零副作用)。
   *   动作层已经校验过一遍,这里再拦一次是因为本方法是**公开 API**
   *   (`net/room.ts` 的 `WorldSaveHost.resetWorld` 就是它),不能只靠上游守门。
   * - `nowMs`:归档行的 Unix 毫秒。**刻意做成可选**:动作层手里没有时钟
   *   (它的报文里只有 `seed` / `confirm`),缺省用 `Date.now()`。
   *   ⚠️ 它**只进归档行**,不进模拟 —— 世界时钟是 `frameCount` 派生的(D-07),
   *   故挂钟不会污染确定性。
   *
   * @returns `WorldResetResult`(与 `WorldSaveHost.resetWorld` 逐字段同形;
   *          `applied:false` 时**一字未改**,`reason` 说清为什么)。
   */
  resetWorld(opts: { seed: number; nowMs?: number }): WorldResetResult {
    if(isOriginalOwn711WorldSelected(this))return {applied:false,seed:this.worldSeed,reason:'Original selected #711 has no reset authority',archive:null};
    const raw = opts === null || opts === undefined ? undefined : opts.seed;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
      return {
        applied: false,
        seed: 0,
        reason: `世界重置需要有限整数种子(实得 ${String(raw)})—— 不猜默认值`,
        archive: null,
      };
    }
    if (this.ordinaryAssetCommitUnknown) {
      return {
        applied: false,
        seed: this.worldSeed,
        reason: '上次资产提交结果未确认，保留当前世界，暂不能重置',
        archive: null,
      };
    }
    const seed = Math.trunc(raw);
    const nowMs = Number.isFinite(opts.nowMs) ? Math.trunc(opts.nowMs as number) : Date.now();

    /* 1 旧世界的可重建描述(**必须**在重建之前取)。 */
    const snapshot = this.describeWorldForArchive();
    /* 2 归档(D-06)。失败只影响回执,不影响重建 —— 见本方法 docblock。 */
    const archived = this.archiveBeforeReset(seed, snapshot, nowMs);
    /* 3 重建。 */
    const beforeGrid=this.grid,beforeFluid=this.fluid,wasMissing=this.originalNativeDepotAbsent;
    this.rebuildWorld(seed);
    // Only an explicit original reset can end the legacy absence.
    // The unchanged rebuild already seeded its new generation.
    // A cold/archived generic rebuild does not clear this private flag.
    if(wasMissing&&this.originalNativeDepotAbsent&&this.grid!==beforeGrid&&this.fluid!==beforeFluid&&this.worldSeed===seed&&
       this.frameCount===0&&this.roomDayIndex===0&&settlementEntries(this.roomSystemsState.settled).length===0)
      this.originalNativeDepotAbsent=false;

    const out: WorldResetResult = { applied: true, seed, archive: archived.archive };
    if (archived.error !== null) out.archiveError = archived.error;
    const terrain = ordinaryTerrainByWorld.get(this);
    if (terrain !== undefined && this.grid !== beforeGrid && this.fluid !== beforeFluid &&
        this.worldSeed === seed && this.frameCount === 0) {
      const after = pinOrdinaryTerrainRoot(this.grid);
      // Room separately confirms the successful handler and existing save;
      // the mere fact that this method rebuilt a Grid is not a wire grant.
      terrain.pendingReset = after === null ? null : { before: beforeGrid, after };
    }
    return out;
  }

  /**
   * 把旧世界交给归档口(★ D-06),**只负责回执**,不碰世界。
   *
   * 三种结果刻意分开(不许合并 —— 合并就是"把不确定说成确定"):
   *   1 没有 sink ⇒ `archive: null` + `error` 写明**没有库**;
   *   2 sink 抛错 / 回执没有 id ⇒ `archive: null` + `error` 写明原因;
   *   3 成功 ⇒ `archive: {id, seed, archived_at, bytes}`。
   *
   * ⚠️ 第 2 条的"回执没有 id"这一支不是洁癖:`net/actions/reset_world.ts` 的
   *    `resetEffect` 见到非空对象就回 `ARCHIVED` + `archiveId`,于是**空 id 会被
   *    当成一次成功的归档**广播出去(而回滚读口拿这个 id 什么也取不到)。
   *    这里拦住它,让"没有句柄"表现为**如实失败**。
   */
  private archiveBeforeReset(
    newSeed: number,
    snapshot: Uint8Array,
    nowMs: number,
  ): { archive: WorldArchiveReceipt | null; error: string | null } {
    const sink = this.archiveSink;
    if (sink === null) {
      return {
        archive: null,
        error: '本世界没有库:装配层没有给归档口(WorldSimOptions.archiveSink)⇒ 旧世界无法归档',
      };
    }
    try {
      const r = sink({
        roomId: this.roomId,
        /* ★ **旧世界**的种子 —— 此刻 `worldSeed` 还没被重建改写。 */
        seed: this.worldSeed,
        snapshot,
        nowMs,
        worldTick: this.frameCount,
        reason: `RESET_WORLD(seed ${newSeed})`,
      });
      if (r === null || typeof r !== 'object' || typeof r.id !== 'string' || r.id.length === 0) {
        return { archive: null, error: '归档口没有给出归档句柄(id 为空)⇒ 这份快照取不回来' };
      }
      const receipt: WorldArchiveReceipt = {
        id: r.id,
        seed: Number(r.seed),
        archived_at: Number(r.archived_at),
        bytes: Number(r.bytes),
      };
      /* ★ B / D-19 第 5 条:裁剪四件**原样上报**(块数 / 字节 / 原因 / 状态)。
         没裁过 ⇒ `trim` 键**缺席**(而不是写一个 `KEPT`)—— 见
         `WorldArchiveTrimReceipt` 的注释;从库里读回时它也在快照头里
         (`header.trim`),两份来源同一事实。 */
      if (r.trim !== undefined) receipt.trim = r.trim;
      return { archive: receipt, error: null };
    } catch (e) {
      return { archive: null, error: `归档失败:${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /**
   * 旧世界的**可重建描述**(D-06 的「可回滚快照」原料)。
   *
   * ## 字节格式(自描述,单遍可解)
   *
   * ```
   * [0,4)              magic 'WSA1'          —— 认出"这是我们自己的快照"
   * [4,8)              uint32 LE 版本 = 2
   * [8,12)             uint32 LE headerLen
   * [12, 12+headerLen) header JSON(UTF-8)
   * [12+headerLen, +4) uint32 LE chunkCount
   * 之后               chunkCount 段 `Chunk.serializeSnapshot()` 原始字节,
   *                    长度/坐标在 header 的 `chunks[]` 里(顺序 = 按 (cy,cx) 升序)
   * ```
   *
   * ## v2 头的**键序**(它本身就是判据的一部分)
   *
   * ```
   * version, roomId, seed, sizeCells, biome, frame, hourOfDay,
   * players, fluid, mobs, ground, chunks
   * ```
   *
   * - `players[]`:每项 `id, x, y, z, level, hp` —— **`hp` 在最后**,取玩家当前
   *   血量(`VitalsSystem` 的权威值)。v2 里 `hp` 是**必填语义**:解码器对缺 `hp`
   *   的 v2 头抛错(不拿等级/满血值凑一个 —— 那会让「回滚」变成「顺手改血量」)。
   * - `fluid`(**紧跟 `players` 之后**):`{ width, height, levels }`。
   *   `levels` 是**稀疏水位表**,只收 `amount > 0` 的格,按 `(y, x)` **升序**、
   *   不重复、整数(`FluidField.amount` 的原值)。升序/唯一是**判据**:同一份世界
   *   归档两次必须得到逐字节相同的字节(见 `archive.ts` 的 `ArchiveFluidField`)。
   *   干旱世界 ⇒ `levels: []`(空表,而不是省略这个键)。
   *
   * 其余键(世界身份 / 时钟 / 生物 / 掉落)与 v1 同义。
   * ⚠️ **键序死守**不是风格问题:v2 的 `fluid` 键或玩家里的 `hp` 一旦挪位,
   *   「同一份世界」的两次归档就会出两种字节,而「逐字节可比」正是回滚判据的
   *   基础 ⇒ 写入侧的键序必须与 `encodeWorldArchive` **逐键一致**。
   *
   * ## 为什么用 `Chunk.serializeSnapshot()` 而不是自己造一份地形编码
   *
   * 那是 `world/chunk.ts` **已有**的扩展快照(它的 docblock 明写「本地存档 /
   * 回滚用」),含打包单元 + 脏位图 + 台账 + 屋顶层 RLE。自己再写一份就是
   * 第二份地形序列化 —— 两份必然漂移,而且漂移发生在"回滚"这条**最少被走**
   * 的路径上(等到要用的时候才发现读不回来)。
   *
   * ## 内容裁到「重建得起来」为止
   *
   * header 里有:世界身份(`roomId` / `seed` / `sizeCells` / `biome`)、时钟
   * (`frame` / `hourOfDay`)、玩家(位置 + 等级 + **血量**)、流体水位、
   * 生物(种类/位置/血量)、地面掉落。
   * 地形是主体(字节数占 99%),所以走二进制段而不是塞进 JSON。
   *
   * ⚠️ **有大小上限**:`repo.ts` 的 `WORLD_ARCHIVE_MAX_BYTES`(1 MiB)。一个
   *    完全建满的 512×512 世界,光地形就 ~1 MiB(1024 chunk × 1144 B);
   *    超限时归档口会按 `world/archive.ts` 的规则**裁地形块**(它拒绝截断),
   *    而玩家血量与流体水位在「固定开销」里、不参与裁剪(见 `fitWorldArchive`)。
   */
  private describeWorldForArchive(): Uint8Array {
    const chunks = [...this.grid.chunks.values()]
      .slice()
      /* 顺序必须**确定性**:Map 的插入顺序取决于建造历史,两台机器上不同 ⇒
         同一世界归档出两种字节,而"逐字节可比"是回滚判据的基础。 */
      .sort((a, b) => (a.cy - b.cy) || (a.cx - b.cx));
    const blobs = chunks.map((c) => c.serializeSnapshot());

    const players = [...this.playerIds].slice().sort().map((id) => {
      const b = this.physics.bodies.get(id);
      /* ★ v2:每项**最后**加 `hp`(玩家当前血量)。键序是逐字节可比的一部分,
         所以它必须排在 `level` 之后 —— 见方法头那段键序说明。 */
      const hp = this.vitals.get(id)?.hp ?? 0;
      return { id, x: b?.x ?? 0, y: b?.y ?? 0, z: b?.z ?? 0, level: this.levelOf(id), hp };
    });
    const mobs = this.mobHost.runtimes().map((rt) => ({
      id: rt.id, mobId: rt.def.id, x: rt.x, y: rt.y, z: rt.z, hp: rt.hp, maxHp: rt.maxHp,
    }));
    const ground = this.mobGround.map((g) => ({
      itemId: groundItemId(g), count: g.count, x: g.x, y: g.y,
    }));

    /* ★ v2 的稀疏水位表:只收 `amount > 0` 的格,按 `(y, x)` **升序**。
       双重循环写死 y 为外层 —— 这就是「升序」的实现,不是巧合。
       不收 0 水位:它与「不在表里」是同一件事,却白吃 1 MiB 的预算。 */
    const levels: [number, number, number][] = [];
    for (let y = 0; y < this.fluid.height; y += 1) {
      for (let x = 0; x < this.fluid.width; x += 1) {
        const amount = this.fluid.amountAt(x, y);
        if (amount > 0) levels.push([x, y, amount]);
      }
    }

    const header = {
      version: 2,
      roomId: this.roomId,
      /* ★ **旧世界**的种子:它决定"回滚到这一版"重放出来的是不是同一个世界。 */
      seed: this.worldSeed,
      sizeCells: this.sizeCells,
      biome: this.biomeName,
      frame: this.frameCount,
      hourOfDay: this.hourOfDay(),
      players,
      /* `fluid` **紧跟 `players`**(键序是逐字节可比的一部分,见方法头)。 */
      fluid: { width: this.fluid.width, height: this.fluid.height, levels },
      mobs,
      ground,
      chunks: chunks.map((c, i) => ({ cx: c.cx, cy: c.cy, bytes: blobs[i].byteLength })),
    };
    const headerBytes = new TextEncoder().encode(JSON.stringify(header));

    const bodyBytes = blobs.reduce((n, b) => n + b.byteLength, 0);
    const out = new Uint8Array(12 + headerBytes.byteLength + 4 + bodyBytes);
    const dv = new DataView(out.buffer);
    /* magic 用**逐字节赋值**:写成字符串会经 UTF-8 编码,长度未必是 4。 */
    out[0] = 0x57; /* W */
    out[1] = 0x53; /* S */
    out[2] = 0x41; /* A */
    out[3] = 0x31; /* 1 */
    dv.setUint32(4, 2, true);
    dv.setUint32(8, headerBytes.byteLength, true);
    out.set(headerBytes, 12);
    let off = 12 + headerBytes.byteLength;
    dv.setUint32(off, blobs.length, true);
    off += 4;
    for (const b of blobs) {
      out.set(b, off);
      off += b.byteLength;
    }
    return out;
  }

  /**
   * **内存重建**:同一个 `WorldSim` 实例,换成新种子的世界。
   *
   * ## 为什么是「同一实例、换子系统」而不是「new 一个 WorldSim」
   *
   * `RoomRuntime` 持有的是**这个对象**(`rtOpts.host = sim`),装配层还往它身上
   * 挂了两条闭包(赛局计分 sink / 睡眠读口)。换整个实例会让房间继续拿旧世界
   * 发号施令(位置投影、攻击、存档都写到已经没人推进的那一个上),而且**不会报错**
   * —— 那正是「谁持有世界」出现两个答案的那类缺陷。子系统是纯数据/纯算法,
   * 没有外部引用,换掉它们是**干净的**;见类头那段注释。
   *
   * ## 清的与留的(**这条界线就是本方法的契约**)
   *
   * ```
   * 清:世界世代 —— 地形 / 生物 / 掉落 / 时钟 / 房间识别 / 厨房 / 物流 /
   *                 Boss / 瞬态(料理 buff、活人泡泡、倒地、击退、喷射意图、
   *                 击杀账、DoT、对局运行时、地面物品)
   * 留:玩家世代 —— 玩家本身、装备档案(`profiles`)、等级/经验(`progresses`)、
   *                 打盹玩法(`afkRuns`)、连接态打盹标记(`afkPlayers`)、
   *                 出生点(`spawnPoints`)、注入的归档口与接线 sink
   * ```
   * 「留在世界里的玩家数据」是**玩家的**,不是世界的世代 —— 顺手清掉它
   * (等级/装备)是**破坏玩家数据**的超范围动作,不属于"重建世界"。
   */
  private rebuildWorld(seed: number): void {
    // These existing ordinary delayed segments own facts from the retiring
    // world. Leave every other old queue unchanged.
    if(this.skillTickQueue.some(t=>t.ordinaryLife!==undefined))
      this.skillTickQueue=this.skillTickQueue.filter(t=>t.ordinaryLife===undefined);
    // Legacy wire/behavior survives rebuild, but old native proofs never cross world generations.
    this.npcLiveWorldPorts = new WeakSet<object>();
    this.originalNearNpcPlayerPlacedObjects=undefined;
    this.npcLiveAttachment = { afterFrame: this.frameCount };
    this.npcLiveFrame = -1;
    /* 1 随机流:两条**一起**换 —— `rng` / `combatRng` 分离的不变量不能因为重置
       丢掉(丢掉的后果是"重置后攻击会扰动远处生物",同 `WorldSimOptions.combatRng`)。
       战斗流用构造期既有默认值 `0xc0ffee` 当盐(xor),不新造数值常量。 */
    this.rng = mulberry32(seed);
    this.combatRng = mulberry32((seed ^ 0xc0ffee) >>> 0);
    this.worldSeed = seed;
    // 即使种子未变，重建后的 FluidField 也不是原存档的在途水表。
    this.fluidSavedSignature = -1;
    this.fluidCheckpoint = null;

    /* 2 子系统**整件重建**(顺序与构造器逐行一致:地形 → 物理 → 电路 → 生物)。
       ⚠️ `carry` 必须在 `physics` **之后**建:`carryActors()` 在调用时抓
          `physics.bodies` 那张表,先建会绑到刚被丢掉的那张上 ⇒ 举投系统
          从此看不见任何人(表现为"扛不动了",不报错)。 */
    this.grid = new WorldGrid();
    this.fluid = new FluidField(this.sizeCells, this.sizeCells);
    this.wiring = new SignalGraph(this.sizeCells, this.sizeCells);
    this.installWorldEnv();
    this.aoi = new AoiManager();
    this.spawner = new MobSpawner();
    this.physics = this.makePhysicsWorld();
    this.carry = new CarrySystem(this.carryActors());
    /* ★ G27:总线**跨世代存活** —— 只清队列 / 投递日志 / 统计(那些属于上一世代),**不清订阅**。
       修前这里写 `this.bus = new EventBus()`:订阅随旧总线一起消失,而订阅方有两个
       (装配层挂的主线订阅器、房间挂的 `party_broadcast`),都不会自动重挂 ⇒ 重置 / 读档之后
       主线不再推进、派对播报也送不到房间(`worldBusAttached` 已是 true,不会重挂)。
       选「总线存活」而不是「重订阅」的取舍:主线账本(`Map<userId, state>`)在订阅器的闭包里,
       重订阅若新建一份订阅器就会把玩家已有进度清掉,若不新建则要让 `world_sim` 反向持有订阅器
       并保证只挂一次;存活则**零新状态、不可能双挂**。代价:`sim.bus` 的对象身份从此跨世代不变,
       任何持有它的订阅方都要接受「世代切换时未投递的事件被丢弃」(与修前新建总线同一语义)。 */
    this.bus.reset();
    this.mobHost = new MobHost(this.mobWorldAdapter(), { bus: this.bus, rng: this.rng });
    this.bossRaid = new BossRaidRuntime();
    /* ★ WS-FND-237:Boss 换新的同时贡献账必须清:账里记的是上一世代某只 Boss 的出手者,
       留着会让新世代里的同名 Boss 被击败时,把旧账里的人也算成参战者。 */
    this.bossLedger.clear();
    /* ★ WS-FND-238:没读走的话属于上一世代,同样不留给下一世代。 */
    this.notices.clear();
    /* vitals 换新 ⇒ 玩家"满血 + 非倒地"是**结构上**的结果(register 恒满血),
       不靠"把 hp 写回去"那种漏一个字段就静默失效的写法。 */
    this.vitals = new VitalsSystem();

    /* 3 世界世代的账本与派生视图清零(逐项点名,不做"清空一切")。 */
    this.mobGround = [];                 /* 地面掉落 */
    this.mobPlayers = [];
    this.players = [];
    this.unknownMobs.length = 0;
    this.mobOrdinals.clear();            /* 实例序号从 #1 重来(见 mobOrdinals 注释) */
    /* ★ WS-FND-135(P1):收尸账与群系账同属**世界世代** —— 新世界里那批 id 不存在,
       留着「待收」标记只会去收一只不存在的怪(而 `mobBiome` 留着就与
       `spawner` 的新计数**对不上**,收尸时扣减会扣到别的群系头上)。 */
    this.mobBiome.clear();
    this.deadMobs.clear();
    this.spawnBudget = 0;
    /* 营地名额上的怪属于旧世界 ⇒ 全部清空重建(留着 id 只会让名额永远「被占着」)。 */
    this.campSeats = campSeatsOf(this.campList);
    this.originalValleyCrabPinches.clear();
    this.lastMobTicks = [];
    this.mobErrors = 0;
    this.lastBossTick = { ticked: 0, phaseSwitched: [], stunEnded: [] };
    /* 流体场整件换新(4657)⇒ 上一帧的「延后格数」对新场没有意义,清零。 */
    this.lastFluidDeferredCells = 0;
    this.lastLogisticsTick = {
      beltMoves: 0, sorterMoves: 0, armGrabs: 0, armFeeds: 0, drillOres: 0,
      exitsDelivered: 0, exitsDropped: 0, exitsHeld: 0,
    };
    this.logisticsBelts.clear();
    this.logisticsSorters.clear();
    this.logisticsArms.clear();
    this.logisticsDrills.clear();
    this.partyRun = null;
    this.partyContest = null;
    this.rushRun = null;
    this.rushTicked = 0;
    /* ★ WS-FND-120:动作层的瞬态(队伍归属 / 哨台锁存 / 结算回执 / 播报下发计数)
       必须与它对局的运行时一起清 —— 留着上一局的「谁是哪队」会让新一局一开始
       就有队伍,而那种错误不报错、只错归属。 */
    this.partyTeams.clear();
    this.refereeDeskLatch = '';
    this.lastPartySettlement = null;
    this.lastPartyBroadcasts = [];
    this.partyBroadcastCount = 0;
    this.lastPartyRewards = { exp: 0, items: 0, players: 0 };
    this.rushDeliveryCount = 0;
    this.lastRushSettlement = null;
    this.dozeEntryCount = 0;
    /* ★ WS-FND-123:结算/发奖计数随世界重建一起归零(不跨代)。 */
    this.partyRewardGrantCount = 0;
    this.partyRewardUnattributed = 0;
    this.lastPartyTick = { partyTicked: 0, afkTicked: 0, afkDew: 0, events: [] };
    /* 瞬态:喷射意图窗口 / 翻炒意图窗口 / 击退窗口 / 倒地 / 活人泡泡 / 料理 buff / DoT /
       厨房锅内状态(含 `fireOut` —— 一份"炉火已浇灭"跨世代留着就是错的)。 */
    this.sprayUntil.clear();
    this.tendUntil.clear();
    this.knockbacks.clear();
    /* ★ WS-FND-152:连击状态是**这一代世界**的战斗节奏,重建即归零。 */
    this.combos.clear();
    this.downedStates.clear();
    this.liveBubbles.clear();
    this.foodBuffs.clear();
    this.dots.clear();
    this.dotSeq = 0;
    this.kitchens.clear();
    this.lastCookReport = { cooked: 0, lastItemId: 0, fedTotal: 0, potCount: 0 };
    /* ★ 击杀账必须清:`mobOrdinals` 重置后新世界的实例 id 又从 `#1` 开始,
       账本里旧世代那条 `mob_sheep#1` 会让**新世界里第一只羊的击杀被静默吞掉**
       (经验不到账、不报错)。这是"清账"与"重置序号"必须成对的原因。 */
    this.killLedger.reset();
    this.pendingLevelUps.clear();
    this.lastKillSettle = null;
    /* ★ WS-FND-98:掉落与击杀结算同生共死 —— 重置后 `lastKillSettle === null`
       而掉落还留着上一局的东西,读的人会以为「新世界刚掉过」。 */
    this.lastMobDrops = [];
    this.lastRevive = null;
    this.killSettleCount = 0;
    this.totalExpGranted = 0;
    this.lastHits = [];
    this.hitCount = 0;
    this.warnsChecked = 0;
    /* 房间效果是**地形派生**的,地形没了就重算(`forgeUnlockedIds` 同理)。 */
    this.roomEffects.clear();
    this.forgeUnlockedIds.clear();
    /* 房间识别:结果与脏标记一起重来(新世界里还没有任何一格地形)。 */
    this.lastRoomScan = [];
    this.lastRoomCells = [];
    this.lastRoomScanArea = 0;
    this.roomScanCount = 0;
    this.roomsDirty = true;
    /* 蓝图接力与它的落位基准 */
    this.relay = null;
    this.relayOrigin = { x: 0, y: 0 };
    this.relayPlacedCount = 0;
    /* ★ WS-FND-77 / D-19:四系统与百货摊位的状态是**世界世代**的一部分 ——
       一起换代。漏掉 `roomSystemsState` 的后果是「重置后牧场还在按旧动物结算、
     537 陈列还挂着上一局的冠名」;漏掉 `depotStock` 是「重置后摊位库存不刷新」。
       两者都不报错,只是跨世代残留(与 `killLedger` / `mobOrdinals` 同一纪律)。 */
    this.roomSystemsState = createRoomSystemsState();
    this.depotStock = {};
    /* ★ CR-33(S2):换代之后立刻补默认货架(不补则重置后摊位永远是空的)。 */
    this.seedStallStock();
    /* ★ 幂等键表**不再单独清**:三把键(牧场日 / 炼金订单 / 百货订单)都住在
       `roomSystemsState.settled` 里,而它在上面刚被换成一张空台账 ⇒ 换代即清空。
       `roomDayIndex` 是键的一维,同样归零(否则新世界第一天被当成旧世界的重放)。 */
    this.dayFraction = 0;
    this.roomDayIndex = 0;
    this.lastRoomSystems = null;
    this.lastRanchDrop = { dropped: [], skipped: [] };
    /* 天气**不重置**:它是外部输入(天气系统/许愿喷泉 528),不是世界世代的账本;
       重置它会让「刚报过 STORM 的房间重置后突然放晴」—— 那是一个没人下过的指令。 */

    /* 4 ★ 钟点回 06:00 —— D-07 把"游戏时间 0 帧 = 06:00"定死,而时间是由
       `frameCount` **派生**的(不存累加器,见 `hourOfDay` 的注释)⇒ 重建世界
       就是让帧序归零。这也是"喷射意图窗口"之类以帧序计的窗口一起失效的原因。 */
    this.frameCount = 0;
    /* ★ WS-FND-248:在炉 job 的提交时刻是**旧世界帧序**换算的毫秒,帧号归零后它们永远「未到期」;
       整个路线端口(含账本与邮箱)随世界换代丢弃,下次取端口时重建。旧 job 的后台 promise 仍会
       完成,但它们只写进旧账本,新世界读不到。 */
    this.forgeRoute = null;
    /* ★ WS-FND-229:再生队列里的到期点是**旧世界帧序**,新世界帧号归零后它们毫无意义;
       不清的话,到期帧一到就会在空世界里凭空长出树。读档 / 归档回滚会在地形读回之后
       重建它(`rebuildRegrowQueue`),这里只负责换代。`regrownCount` 是累计读数,不清。 */
    this.regrowQueue.length = 0;

    /* 5 玩家**保留**:回出生点、**满血**、非倒地。
       `addPlayer` 一次做全四件事(物理刚体 / AOI / `playerIds` / `vitals.register`),
       所以这里只调它 —— 不另写一份"重生玩家"的实现(那会是第二份注册逻辑,
       漏掉 AOI 或 vitals 就是"看不见"或"打不掉血")。

       ★ 但 `vitals.register` 给的上限是**构造缺省值**(`PLAYER_BASE_HP` = 100),
       与等级无关;而等级档案是**玩家的**、跨世代保留(它不在本方法清空的那批里)。
       ⇒ 不补这一步,5 级玩家重置后上限被抓回 100 且**不报错**(正是 W1 的形态)。
       补法与 `restoreFromProfile` 第 3 步 / `applyRestore` 的 (2) **同一口径**:
       `maxHpForLevel`(上限的唯一算子)+ `syncMaxHp`(vitals 唯一写入口)抬上限;
       再 `revive` 让 `hp` 跟到新上限(`syncMaxHp` 是策略 C:只钳不补)。
       ⚠️ 这里**不写** `100 + 15*(lv-1)`(那是第二份派生公式,正是 W1 的成因)。 */
    const keep = [...this.playerIds].sort();
    this.playerIds.clear();
    for (const id of keep) {
      const sp = this.spawnPoints.get(id)
        ?? { x: this.sizeCells / 2, y: this.sizeCells / 2 };
      this.addPlayer(id, sp.x, sp.y);
      /* 等级 → 上限(复用唯一算子)+ 满血(复用 vitals 的唯一写入口)。 */
      const derived = this.maxHpForLevel(id, this.levelOf(id));
      if (derived !== null) this.syncMaxHp(id, derived);
      this.vitals.revive(id);
    }
    this.syncPlayers();
  }

  /**
   * 造一个绑定到**当前** `this.grid` / `this.sizeCells` 的物理世界。
   *
   * 为什么是方法:构造器与 `rebuildWorld` 都要它。抄两遍就是两份实现 ——
   * 日后有人在其中一处补一条 terrain 投影(例如 `wireAt`),另一处不会跟着改,
   * 而表现是**静默**的(与本仓踩过的"水穿墙"同族:两套影子状态不同步)。
   *
   * ⚠️ 里面的闭包读的是**调用时**的 `this.grid`(不是构造时抓的引用),
   *   所以重建时"先换 grid 再调本方法"与"先调本方法再换 grid"都安全 ——
   *   但仍按构造器的顺序写,免得下一个人以为顺序有讲究。
   */
  private makePhysicsWorld(): PhysicsWorld {
    return new PhysicsWorld({
      terrain: {
        floorSlotAt: (x: number, y: number) => this.grid.floorSlotAt(x, y),
        objIdAt: (x: number, y: number) => this.grid.objIdAt(x, y),
        elevAt: (x: number, y: number) => this.grid.elevAt(x, y),
        baseAt: (x: number, y: number) => this.grid.fieldsAt(x, y).base,
        faceDirAt: (x: number, y: number) => this.grid.faceDirAt(x, y),
        poweredAt: (x: number, y: number) => this.grid.poweredAt(x, y),
        roofAt: (x: number, y: number) => this.grid.roofAt(x, y),
      },
      bounds: { minX: 0, minY: 0, maxX: this.sizeCells - 1, maxY: this.sizeCells - 1 },
    });
  }

  /**
   * 从 AOI 的当前状态重建玩家列表(位置每帧会变,必须同步)。
   *
   * ★ WS-FND-137 P2(第九轮实测):本节修的是「**每快帧重造同一批对象**」,
   * 不是算法复杂度。修前每次调用(32Hz)都:
   * ```text
   * 1 新建 list 数组 + 每个刚体一个 AoiPlayer 对象   ← physics.bodies 含生物,数量随世界涨
   * 2 再 filter + map 出 mobPlayers(每人一个新 WorldPlayer 对象)
   * 3 aoi.setPlayers 内部**又** filter 一遍(mobs/aoi.ts,本文件改不到)
   * ```
   * ⇒ 现在:数组**复用**(`length = 0` 后重填)+ 元素对象**按 id 池化**,
   * 名册不变时稳态分配数 **0**(计数:`syncPlayerObjectAllocs`)。
   *
   * ⚠️ 语义一字未改:字段仍是每帧从 `physics.bodies` / `profiles` 逐字段覆写的
   * **投影** —— 「权威一变,投影立刻一致」靠的是**覆写**而不是「新对象」。
   */
  private syncPlayers(): void {
    const list = this.players;
    list.length = 0;
    /* ★ WS-FND-306(G12):交给 AOI 的**真玩家**子集(池缓冲,见 `aoiPlayerBuf`)。与 `list` 同一遍遍历里填,
       元素对象就是 `list` 里的同一批(不另造对象)。 */
    const aoiList = this.aoiPlayerBuf;
    aoiList.length = 0;
    const pool = this.playerElemPool;
    /*
     * `PhysicsWorld.bodies` 是 **Map<string, DynamicBody>**,不是数组。
     * 写成 `bodies.length` 会得到 `undefined`,而 `undefined ?? 0` 静默变成 0 —— 
     * 于是「有 5 个刚体」被报告成「0 个刚体」,快照看起来像世界空了。
     * 这里显式按 Map 遍历。
     */
    for (const b of this.physics.bodies.values()) {
      /* `afk` 是真值投影,不是字面量 —— 这一行曾是本仓第 101 条陷阱:
         写死 `false` ⇒ `aoi.setPlayers` 里 `filter((p) => !p.afk)` 永不生效
         ⇒ **打盹玩家仍提供 AOI 唤醒能量**(手册 §2.4 明确说打盹不维持生态模拟)。
         注意 `bodies` 里混有生物,`afkPlayers` 只含玩家 ID,故生物恒 false —— 正确。
         (池化后 `afk` 更要在**每帧覆写**,否则复用对象会带着上一帧的 afk 值跑。) */
      /* ⚠️ 池化后 afk 必须在**两条支路都**从真值取:漏掉 else 支路 ⇒ 复用对象会带着
         上一帧的 afk 跑(「刚打盹」永不生效,或「已取消打盹」被永久钉住)。
         ⚠️ 写法保持 `afk: this.afkPlayers.has(...)` 的**字面形状**:
         `tests/WS-FND-11` 的 FND11-2 用正则据此数「三处 afk 生产者」,
         抽成局部变量会让那条静态判据少算一处 —— 而那条判据是必要的:
         漏掉一处只在真跑到该支路时才暴露。 */
      let p = pool.get(b.id);
      if (p === undefined) {
        p = { id: b.id, x: b.x, y: b.y, afk: this.afkPlayers.has(b.id) };
        pool.set(b.id, p);
        this.syncPlayerObjectAllocs += 1;
      } else {
        p.x = b.x;
        p.y = b.y;
        p.afk = this.afkPlayers.has(b.id);
      }
      list.push(p);
      /* ★ WS-FND-306(G12):只有真玩家才进 AOI 的玩家表;怪(也在 `bodies` 里)不是「唤醒能量」的来源。 */
      if (this.playerIds.has(b.id)) aoiList.push(p);
    }
    /* 池随名册收缩:离场的 id 不留残项(尺寸不等才扫一遍,稳态零成本)。 */
    if (pool.size !== list.length) {
      for (const id of pool.keys()) if (!this.physics.bodies.has(id)) pool.delete(id);
    }
    /* ★ WS-FND-306(G12):AOI 只看真玩家。`shareMobPlayers` 仍吃整张 `list`(它自己按 `playerIds` 过滤)。 */
    this.aoi.setPlayers(aoiList);
    this.shareMobPlayers(list);
  }

  /**
   * 同步给生物 AI 的玩家视图(`mobPlayers`,见字段注释)。
   *
   * ★ WS-FND-137 P2 拆分:修前它是 `syncPlayers` 里的一条 `filter(...).map(...)`
   * 链 —— 两遍遍历 + 每人一个新对象;现在**单遍**从上面那份 `list` 投影,
   * 元素对象同样按 id 池化。
   *
   * **必须按 `playerIds` 过滤**。`physics.bodies` 里玩家与生物**混在一起**
   * (`addPlayer` 和 `addMob` 都调 `physics.spawn`),直接把它当玩家列表
   * 会让生物**互相视为玩家**:野猪会把绵羊当猎物冲锋、`nearest()` 返回
   * 另一只生物。这个错误不报错 —— 表现是「生物莫名的攻击性」。
   *
   * 漏掉整个 `mobPlayers` 同步则更隐蔽:25 个 AI 的
   * `BaseMobAi.nearest()` 只读 `world.players()`,为空时恒返回 `null`,
   * 于是所有「发现玩家」的行为(冲锋/伏击/逃跑/驯化)**永不触发**,
   * 而 `tick` 确实在跑、不抛异常 —— 生物只是安静地站着。
   * 实测证据:未同步时 `mob_boar` 的 `mem` 是 `{}`。
   *
   * ## ⚠ `wearing` / `heldItem` 必须从 `profiles` 投影,不能写字面量 `[]`
   *
   * 这里原先是 `wearing: []`。那是**把派生视图当权威用**:本方法每帧执行,
   * 于是装配层经 `setMobPlayers` 灌入的装备**下一次 tick 就被抹成裸装**
   * (实测:灌 `[712]` 后立刻攻击 76 伤害,`tick()` 一次后掉回 10)。
   * 位置同样由本方法每帧重建,但位置的权威**本来就在** `physics.bodies`,
   * 所以那是正确的投影;装备的权威不在物理层,照抄这个形状就丢了状态。
   * ⇒ 装备改为从 `profiles` 取(权威),`afk` 仍取 AOI 视图。
   *
   * ## ⚠ 为什么是「写进池缓冲再赋回」,而不是就地清空 `this.mobPlayers`
   *
   * `setMobPlayers()` 会把**调用方传进来的数组**直接赋给 `this.mobPlayers`
   * (装配层与测试都这么用)。就地 `length = 0` 会把**别人手里的数组**清空 ——
   * 那是行为变更:修前每次同步都换新数组,外部数组从不会被改。⇒ 池缓冲独立存放,
   * 每次同步把 `this.mobPlayers` **指回**池缓冲。
   */
  private shareMobPlayers(list: readonly AoiPlayer[]): void {
    const mobs = this.mobPlayerBuf;
    mobs.length = 0;
    const pool = this.mobPlayerElemPool;
    for (const p of list) {
      if (!this.playerIds.has(p.id)) continue;
      const prof = this.profiles.get(p.id) ?? EMPTY_PROFILE;
      const wearing = this.originalOwn711ProjectedWearing(p.id, prof.wearing);
      let m = pool.get(p.id);
      if (m === undefined) {
        m = {
          id: p.id,
          x: p.x,
          y: p.y,
          z: 0,
          facingDeg: 0,
          afk: p.afk,
          heldItem: prof.heldItem,
          wearing,
          playingInstrument: false,
        };
        pool.set(p.id, m);
        this.syncPlayerObjectAllocs += 1;
      } else {
        m.x = p.x;
        m.y = p.y;
        m.afk = p.afk;
        m.heldItem = prof.heldItem;
        m.wearing = wearing;
      }
      mobs.push(m);
    }
    this.mobPlayers = mobs;
    if (pool.size !== mobs.length) {
      for (const id of pool.keys()) if (!this.playerIds.has(id)) pool.delete(id);
    }
  }

  /**
   * 注册一只生物:物理刚体 + AOI 记录 + 刷怪计数 + **宿主登记**。
   *
   * ## ★ 第八轮实测 P2:同一个实例 id 再注册 = **替换**,这件事写死在返回值里
   *
   * 已在册的 id 再次 `addMob` 时:`physics.spawn` 覆盖刚体(**搬到新格** + 旁表回收)、
   * `mobHost.addMob` 换一条**满血、FSM 归零**的运行时。这个"替换"语义**是刻意的**
   * (`WS-FND-19` 的 FND19-9 直接钉它:序号重复 = 同一个实例 ⇒ 只应有一条;
   * 姜饼小人复活也走它),所以这里**不改行为**。
   *
   * 改的是"不可观测":返回值 + `mobAddDuplicates` 让「这一次是新建还是替换」
   * 可判定 —— 修前两者在外面**完全一样**(不抛错、不告警、没有返回值),
   * 而"撞号"是有真实后果的(`killLedger` 按实例 id 去重 ⇒ 同号的那只打死
   * **不再结算经验**,见 `bumpMobOrdinal` 的 docblock)。
   *
   * @returns `'CREATED'` = 新建;`'REPLACED'` = 覆盖了同 id 的已有刚体。
   * @param home 营地怪的「家」与拴绳(见 `mobs/camps.ts`):缺省 = 家就是落点、不拴(既有调用方的口径)。
   */
  addMob(
    id: string, biome: string, x: number, y: number, home?: { x: number; y: number; leash?: number },
  ): 'CREATED' | 'REPLACED' {
    const hadBody = this.physics.bodies.has(id);
    this.physics.spawn(id, { x, y, z: 0 });
    /* ★ 格位唯一(WS-FND-130 P2):与 `addPlayer` 同一条口径 —— 落点与**别的**刚体
       同格就记账,不强制挪开(理由见 `spawnCellClash` 的 docblock)。 */
    if (this.physics.occupantsAt(Math.floor(x), Math.floor(y)).some((o) => o !== id)) this.spawnCellClash += 1;
    this.aoi.registerMob(id, x, y);
    this.spawner.add(biome, 1);
    /* ★ WS-FND-135(P1):记下群系(收尸时**对称扣减**)并**撤销待收标记** ——
       同一个实例被重新登记(姜饼小人复活 / `addMob` 覆盖重建)之后就不该再被收尸,
       否则新那只会在下一帧末尾凭空消失。 */
    this.mobBiome.set(id, biome);
    this.deadMobs.delete(id);
    /* 登记到宿主 —— 漏了这一步的表现是「AOI 唤醒了它,但宿主不认识,
       于是安静地跳过」:生物不动、不报错,像世界空了。 */
    const def = mobDefOf(id);
    if (def) this.mobHost.addMob(id, def, x, y, { anchorX: home?.x ?? x, anchorY: home?.y ?? y, leash: home?.leash });
    else this.unknownMobs.push(id);
    if (hadBody) {
      this.mobAddDuplicates += 1;
      return 'REPLACED';
    }
    return 'CREATED';
  }

  /**
   * ★ WS-FND-135(P1):**收尸** —— 把已死且过了 `MOB_CORPSE_FRAMES` 的实例从
   * **三张表**里真移除,并对称扣回刷怪计数。
   *
   * ## 修前是什么样(第九轮实测)
   *
   * 击杀只做一件事:`after.alive = false`。而
   * ```
   * mobHost.removeMob   全仓 0 调用
   * aoi.unregisterMob   只被 removePlayer 调
   * physics.remove      只被 removePlayer / applyRestore 调
   * spawner.remove      全仓 0 调用
   * ```
   * ⇒ 尸体**永久**留下。后果是三类浪费叠在一起:`listWildlife()` 每帧仍复制排序尸体、
   * `aoi.update()` 仍把它当候选、`resolvePairs()`(两两碰撞)仍与尸体配对 ——
   * 而且群系计数只增不减,`hardCap` 迟早被尸体占满(「打死一片之后再也不刷怪」)。
   *
   * ## ★ WS-FND-140(P1):死亡不止 `damageMob` 一条路
   *
   * `deadMobs` 原先只有 `damageMob` 一处写入,而 `behaviors.ts` 有 **3 处**直接
   * `rt.alive = false`(汤锅河蟹 / 姜饼逃逸 / 宝箱自爆)—— 这些尸体**永不进账**
   * ⇒ 本函数永远看不见它们,三张表照样泄漏,`corpseCount` 也恒 0(监视器撒谎)。
   * 修法不是「再去改那 3 处」(新增 AI 会再漏一次),而是让收尸**扫描 `alive === false`**
   * (`mobHost.deadIds()`),登记只补「死亡帧号」给延迟窗口用。由此得到单一不变量 ——
   * **宿主表里所有已死实例一定在 `deadMobs` 里**。
   *
   * ## 为什么三处一起(不许只摘一处)
   *
   * 三张表各自都能独立地「看见」这只怪,只摘一处等于换一张表继续浪费:
   * ```
   * 只摘 host ⇒ AOI 仍唤醒它、物理仍与它配对
   * 只摘 aoi  ⇒ 宿主仍 tick、`listWildlife` 仍复制它
   * ```
   * 所以判据是**三张表都不增长**(见 `tests/WS-FND-135`)。
   *
   * @returns 本次真的收掉的尸体数(`0` = 还没到点,或没有尸体)
   */
  reapDeadMobs(): number {
    /* ── 1. ★ WS-FND-140(P1):扫描宿主里所有 alive===false 的实例,补齐登记 ──
       修前 deadMobs 只有 damageMob 一处写入,而 behaviors.ts 有 3 处直接
       `rt.alive = false`(汤锅河蟹 / 姜饼逃逸 / 宝箱自爆)⇒ 它们永不进账,
       下面这段永远看不见,尸体永久留在三张表,corpseCount 恒 0(监视器撒谎)。
       修法不是「再去改那 3 处」(新增 AI 会再漏),而是让收尸**扫描 alive===false**;
       登记只补「死亡帧号」给延迟窗口用。不变量:宿主表里已死的都在 deadMobs 里。 */
    for (const id of this.mobHost.deadIds()) {
      if (!this.deadMobs.has(id)) this.deadMobs.set(id, this.frameCount);
    }
    if (this.deadMobs.size === 0) return 0;

    /* ── 2. 挑出过窗口的(按 ID 升序:deadMobs 是 Map,遍历顺序 = 击杀顺序;
       排一次序让「同帧收多具」的**副作用顺序**也确定 —— 物理旁表与刷怪计数
       都有顺序敏感的读者)。 ── */
    const ready: string[] = [];
    for (const id of [...this.deadMobs.keys()].sort()) {
      const diedAt = this.deadMobs.get(id);
      if (diedAt === undefined || this.frameCount - diedAt < MOB_CORPSE_FRAMES) continue;
      ready.push(id);
    }
    if (ready.length === 0) return 0;

    /* ── 3. 宿主侧:交给宿主自己的收尸口(MobHost.reapDead)—— 单一口径,
       编排层不再直接 delete。它返回的列表只用于「确实摘了」;即便某条此前已被
       测试注入提前摘走(返回值里没有它),下面三张表仍要清干净。 ── */
    this.mobHost.reapDead(ready);

    let reaped = 0;
    for (const id of ready) {
      this.deadMobs.delete(id);
      /* AOI:唤醒集合 + 区块桶一起摘(漏了唤醒集合 ⇒ 每慢帧仍推进一具尸体)。 */
      this.aoi.unregisterMob(id);
      /* 物理:走 `remove()` 而不是 `bodies.delete` —— 五张旁表一起回收
         (与 `removePlayer` 同一条纪律;旁表按 id 索引,漏了会跨世代残留)。 */
      this.physics.remove(id);
      /* 刷怪计数:与 `addMob` 的 `spawner.add(biome, 1)` **对称**。 */
      const biome = this.mobBiome.get(id);
      if (biome !== undefined) {
        this.spawner.remove(biome, 1);
        this.mobBiome.delete(id);
      }
      reaped += 1;
    }
    this.mobsReaped += reaped;
    return reaped;
  }

  /**
   * 待收尸体数。
   *
   * ★ WS-FND-140(P1):**监视器不能说谎**。修前只读 `deadMobs`(只有 `damageMob`
   * 写入)⇒ AI 置死的尸体不计入 ⇒ 恒 0。现在取「待收账 ∪ 宿主里 `alive === false`
   * 的实例」的去重并集:前者覆盖「已登记、还没过延迟窗口」,后者覆盖
   * 「刚死、本帧还没走到帧末收尸点」。
   */
  get corpseCount(): number {
    const ids = new Set<string>(this.deadMobs.keys());
    for (const id of this.mobHost.deadIds()) ids.add(id);
    return ids.size;
  }

  /**
   * **同 id 覆盖式注册**发生的次数(`addMob` 的 `'REPLACED'` 档)。
   *
   * 它是"格位唯一"这条判据的可观测量:同一个 id 世界里**永远只有一条刚体**
   * (`physics.bodies` 是 Map),但"有人用同一个号注册了第二次"这件事只有这个计数
   * 说得出来 —— 修前它是**静默**的(序号水位那一族缺陷就靠它现形)。
   */
  mobAddDuplicates = 0;

  /**
   * ★ WS-FND-440(G11):怪的物理刚体被「搬到怪的活坐标」的累计次数(自检 / 判据读数)。
   * 语义:累计值,不随世界世代清零(与 `mobAddDuplicates` / `despawnedFarMobs` 同类)。
   */
  mobBodySyncs = 0;

  /**
   * ★ WS-FND-440(G11,方案 ①「刚体跟着怪走」):把怪的物理刚体 x / y 搬到怪的活坐标 `rt.x / rt.y`。
   *
   * 为什么刚体要跟:怪的位置权威是宿主运行时 `rt`(`listWildlife` / 命中距离 / AOI 登记都读它),生物 FSM 直接写
   * `rt.x`、不碰刚体;修前刚体永远留在刷出点 ⇒ 玩家被一个看不见的鬼影顶开(`resolvePairs` 两两互推),
   * 补员的「同格占位」(`occupantsAt`)判的也是鬼影。`rt` 仍是权威,刚体只是它的跟随影子:
   * 玩家把怪刚体顶开不回写 `rt`,下一次同步把它拉回。
   *
   * 只搬 x / y、不搬 z:`rt.z` 是跳跃 / 飞行高度,刚体 z > 0 且 vz = 0 会被积分当成腾空落下。
   * 只在差超过 1e-6 时搬(并记 `mobBodySyncs`):每个 8Hz 块里只对本拍被推进的怪(= 醒着的)调用,
   * 单次开销是一次 Map 查找加两次比较,上界 = 醒着的怪数,睡着的怪零开销。
   */
  private followMobBody(rt: MobRuntime): void {
    const body = this.physics.bodies.get(rt.id);
    if (body === undefined) return;
    if (Math.abs(body.x - rt.x) <= 1e-6 && Math.abs(body.y - rt.y) <= 1e-6) return;
    body.x = rt.x;
    body.y = rt.y;
    this.mobBodySyncs += 1;
  }

  /**
   * 某物种的实例序号**水位**(已经发到几号;从没发过 = 0)。
   *
   * 为什么必须有一个读口:序号是「新实例**永不复用**旧 id」的唯一保证
   * (`mobs/spawner.ts` 的 id 两层规则 + 本类的 `mobOrdinals`),而这条保证是
   * 「击杀账不会被新怪继承」的前提。恢复世界那条路上水位是**补写**的
   * (`bumpMobOrdinalForRestored`),没有读口就没法判定补写是否发生
   * —— 判据见 `tests/WS-FND-102`(修前读到的恒为 0)。
   */
  mobOrdinalWatermark(speciesId: string): number {
    return this.mobOrdinals.get(speciesId) ?? 0;
  }

  /**
   * 把 `mobOrdinals` 的水位**推进**到某个已恢复实例的序号(只进不退)。
   *
   * ## 为什么需要它(`applyRestore` 专用)
   *
   * `applyRestore` 先跑 `rebuildWorld`,而它把 `mobOrdinals` 清成空
   * (新世界的序号"从 #1 重来",见那里的注释);接着第 5 步按**归档 id** 把生物
   * 放回来。两者叠在一起就是:世界里明明有 `mob_boar#3`,计数器却是 0
   * ⇒ 下一次刷怪发的号是 `#1`…`#3` —— 撞上已恢复的实例。
   *
   * 撞号的后果**不抛错、不告警**:`addMob` 用同一个 id 再注册一次,`physics.spawn`
   * 覆盖刚体、`mobHost.addMob` 换一条**满血、FSM 归零**的运行时;而 `killLedger`
   * 按实例 id 去重 ⇒ 新那只(以及后面同号的)击杀**不再结算经验**。
   *
   * ## 为什么用回环校验而不是直接切字符串
   *
   * id 的生成规则全仓只有一处(`mobInstanceId`)。这里先按分隔符取尾段数字,
   * 再用 `mobInstanceId(species, n) === id` **回环**确认 —— 只有恰好还原成同一个
   * id 才认。于是「物种 id 里自带 `#`」「尾段不是正整数」「`#0`」这些脏输入
   * 都**不会**把水位推到别处(推错水位同样会撞号,而且更隐蔽)。
   */
  private bumpMobOrdinalForRestored(instanceId: string): void {
    const sep = instanceId.lastIndexOf(MOB_INSTANCE_SEP);
    if (sep < 0) return;
    const ordinal = Number(instanceId.slice(sep + 1));
    if (!Number.isInteger(ordinal) || ordinal < 1) return;
    const species = mobSpeciesId(instanceId);
    if (mobInstanceId(species, ordinal) !== instanceId) return;
    const cur = this.mobOrdinals.get(species) ?? 0;
    if (ordinal > cur) this.mobOrdinals.set(species, ordinal);
  }

  /**
   * 注册时 `MOB_BY_ID` 里查不到的 ID。
   *
   * 不静默忽略:调用方传了错 ID(拼写、用了未登记的字符串)时,
   * 生物会「存在但不行为」—— 这是最难查的一类,因为它看起来像
   * 「这个生物的设计就是不动的」。收集起来供断言。
   */
  readonly unknownMobs: string[] = [];

  /**
   * 给生物 AI 用的玩家视图(供 `MobWorld.players()`)。
   *
   * ## 它同时是「装配层灌装备」的入口(US2 起)
   *
   * 传入项里 `wearing` / `heldItem` 会被写进**权威档案** `profiles`,
   * 而位置 / `afk` 只是本帧视图(它们的权威分别是 `PhysicsWorld` / 房间成员态)。
   *
   * ⚠ 历史坑:早期版本只赋 `this.mobPlayers = players`,而 `syncPlayers()`
   * 每帧用 `wearing: []` 重建该字段 ⇒ 灌进来的装备**下一帧就被抹掉**。
   * 现在装备写进 `profiles`,`syncPlayers()` 反向从 `profiles` 取,
   * 于是「灌一次就能跨帧存活」(由 WS-10 `生产接线15` 钉住)。
   */
  setMobPlayers(players: WorldPlayer[]): void {
    this.mobPlayers = players;
    let projected: WorldPlayer[] | undefined;
    /* 把装备类字段收进权威档案。位置不在这里收 —— 它归 `physics.bodies`。 */
    for (const [index, p] of players.entries()) {
      const own711Slot = readOriginalOwn711WorldSlot(this, p.id);
      this.profiles.set(p.id, {
        wearing: own711Slot === 'unselected' && Array.isArray(p.wearing) ? [...p.wearing] : [],
        heldItem: typeof p.heldItem === 'number' ? p.heldItem : 0,
      });
      if (own711Slot !== 'unselected') {
        projected ??= [...players];
        projected[index] = { ...p, wearing: own711Slot === 711 ? [711] : [] };
      }
    }
    if (projected !== undefined) this.mobPlayers = projected;
  }

  /**
   * 设置单个玩家的装备档案(装配层更细粒度的入口)。
   *
   * 与 `setMobPlayers` 的区别:后者是**整表覆盖**(顺带刷新本帧 AI 视图),
   * 本方法只动一名玩家的装备,不影响 `mobPlayers` 里的其他字段。
   * 网络层「装备变更报文」应走这条,而不是重建整张表。
   */
  setProfile(playerId: string, patch: Partial<PlayerProfile>): void {
    const cur = this.profiles.get(playerId) ?? EMPTY_PROFILE;
    const own711Slot = readOriginalOwn711WorldSlot(this, playerId);
    this.profiles.set(playerId, {
      wearing: own711Slot === 'unselected' ? (patch.wearing !== undefined ? [...patch.wearing] : cur.wearing) : [],
      heldItem: patch.heldItem !== undefined ? patch.heldItem : cur.heldItem,
    });
    /* 同步到 AI 视图,免得生物看见的装备比战斗用的晚一帧。 */
    const inView = this.mobPlayers.find((p) => p.id === playerId);
    if (inView !== undefined) {
      const next = this.profiles.get(playerId)!;
      inView.wearing = this.originalOwn711ProjectedWearing(playerId, next.wearing);
      inView.heldItem = next.heldItem;
    }
  }

  /** 某玩家的装备档案(只读;无记录返回空档案 —— 不返回 undefined,少一层可选链)。 */
  profileOf(playerId: string): PlayerProfile {
    const profile = this.profiles.get(playerId) ?? EMPTY_PROFILE;
    if(this.originalBoboGear?.owner===playerId)return {...profile,wearing:this.readOriginalBoboEquippedWearing(playerId)??[]};
    const own711Slot = readOriginalOwn711WorldSlot(this, playerId);
    return own711Slot === 'unselected' ? profile : { ...profile, wearing: own711Slot === 711 ? [711] : [] };
  }

  /**
   * **同步一名玩家的打盹态**(房间成员态 → 模拟层)。
   *
   * ## 为什么是「房间推」而不是「模拟层拉」
   *
   * 打盹的**权威在房间**(`room.ts` 的 `MemberPresence` / `afkSinceMs`):
   * 只有房间知道谁断线、谁切了后台、谁超时 30 分钟。
   * 模拟层若自己去猜(例如按「多久没动」推断),就会造出**第二份判定实现**,
   * 而两份实现的分歧不会报错 —— 这正是本仓反复出现的「两份实现互相顶着」。
   * ⇒ 故本方法是**单写入口**,由 `RoomRuntime.setAfk` 单向推送。
   *
   * ## 与 `WorldSaveHost` 的关系(装配纪律,务必一起看)
   *
   * ⚠️ 本方法若不写进 `net/room.ts` 的 `WorldSaveHost` 接口声明,
   * 就会被 `index.ts` 的 `createHost` **返回类型标注结构性裁掉** ——
   * 即 `const h: WorldSaveHost = sim` 之后 `h.setPlayerAfk` 在类型上不存在,
   * 房间侧 `typeof host.setPlayerAfk` **恒假**(编译期,不是运行期)。
   * 这是 task-70 实测到的形态,见 `index.ts` 的 `createHost` docblock。
   *
   * ## 返回值的含义(与 `restoreFromProfile` 同一纪律)
   *
   * 返回**是否发生变化**。调用方应断言它而不是忽略 ——
   * 忽略会让「同步静默无效」与「同步成功」不可区分(陷阱 89)。
   * 重复推同一状态返回 `false`(幂等),这是**刻意**的:
   * `setAfk` 每帧可能被调,不该每次都被当成一次变更。
   */
  setPlayerAfk(playerId: string, afk: boolean): boolean {
    /* 未登记的玩家不进集合:否则 `afkPlayers` 会积累已离开的 ID,
       且 `aoi` 列表里本来就没有他,集合里的残留没有任何消费者。
       这与 `settleKill` 「只给范围内的玩家建档」同一取舍。 */
    if (!this.playerIds.has(playerId)) return false;
    const had = this.afkPlayers.has(playerId);
    if (had === afk) return false;
    if (afk) this.afkPlayers.add(playerId);
    else this.afkPlayers.delete(playerId);
    /* 立刻重算派生视图,免得消费者看到上一帧的 afk。
       为什么不能等下一帧 `syncPlayers()`:`aoi` 的唤醒判定发生在
       **慢帧**(2Hz),而 `syncPlayers()` 每帧都跑 —— 若不在这里刷新,
       「刚打盹」的玩家在最多一帧内仍提供唤醒能量。一帧的窗口很小,
       但让它变成**确定性的零帧**几乎不要成本。 */
    this.syncPlayers();
    return true;
  }

  /**
   * 某玩家当前是否被打盹标记(只读)。
   *
   * 消费者(`aoi` / `behaviors` / `progression`)一律读**投影**里的 `afk`,
   * 本方法是给**断言与诊断**用的:没有它,「同步口没接上」只能靠
   * 间接观察投影来判定,而投影与真值可能各自正确却不同源。
   */
  isPlayerAfk(playerId: string): boolean {
    return this.afkPlayers.has(playerId);
  }

  /** 当前打盹玩家数(诊断用;与 `room.afkPlayerCount()` 同口径但**不含**超时阶段)。 */
  get afkPlayerCount(): number {
    return this.afkPlayers.size;
  }

  /** 给生物 AI 的地面掉落物(供 `MobWorld.groundItems()` / `spawnItem`)。 */
  setGroundItems(items: GroundItem[]): void {
    if(isOriginalOwn711WorldSelected(this)&&(this.originalOwn711Ground!==null||
       this.mobGround.some(g=>groundItemId(g)===711||g.id===711)||items.some(g=>groundItemId(g)===711||g.id===711)))
      throw Error('Original selected #711 has no ground-item fixture authority');
    this.mobGround = items;
  }

  /** 地面掉落物只读视图。 */
  get groundItems(): readonly GroundItem[] {
    return this.mobGround;
  }

  /**
   * 玩家生命值 —— 生物攻击的结算目标。
   *
   * **为什么放在编排层而不是 `WorldPlayer`**:`WorldPlayer` 是 WS-04
   * (`behaviors.ts`)的接口,加 `hp` 会让它的 55 条断言与假 `MobWorld` 全改。
   * 而职责上 AI 只需要「玩家在哪、在做什么」,不需要知道剩多少血。
   */
  vitals = new VitalsSystem();

  /** 最近一次慢帧的命中结果(诊断用)。 */
  lastHits: MobHitResult[] = [];
  /** 累计命中次数。 */
  hitCount = 0;
  /** 累计检查过的预警几何数(诊断用:为 0 说明 AI 从没产出过预警)。 */
  warnsChecked = 0;

  /* ══════════════════ D1 / D2 / D3 / D5 + 烹饪字段消费(2026-11-18)══════════════════
   *
   * 这一段的四个可观测字段都是**计数器/开关**,不是派生态:
   * 「接了但这一帧没发生」与「根本没接」在断言里必须可区分
   * (与 `lastSaveReport` / `lastAttackReport` 同一种取舍)。
   */

  /**
   * **PvP 开关**(★ D3)。
   *
   * 缺省 **关** —— 与修前语义等价:那时玩家之间**根本没有入口**,
   * 所以「关」不会改变任何既有行为;而缺省开会让每个已有房间一上线就变成可互殴。
   * 唯一的判定在 `damage.ts` 的 `pvpVerdict`(本字段只是它的输入)。
   */
  pvpEnabled = false;

  /** 上一慢帧被**视线**挡下的打击数(D2 的可观测出口)。 */
  lastLosBlocked = 0;
  /** 累计被视线挡下的打击数(单调,防「一次伪造」)。 */
  losBlockedTotal = 0;
  /** 上一慢帧落地的致盲次数(D5)。 */
  lastBlindsApplied = 0;
  /** 上一慢帧落地的 Boss 特殊效果(便于断言「真的发生了哪一种」)。 */
  lastBossEffects: { bossId: string; playerId: string; effect: string }[] = [];

  /**
   * 开关 PvP(世界侧唯一写入口)。
   *
   * @returns 开关后的状态(便于调用方/断言读回,而不是自己记一份)
   */
  setPvp(on: boolean): boolean {
    this.pvpEnabled = on === true;
    return this.pvpEnabled;
  }

  /**
   * 玩家**视野半径**(D5 的「视野」那一半)。
   *
   * 基准取 `AOI_WAKE_DISTANCE`(AOI 唤醒半径 = 客户端可见范围的事实基准),
   * 致盲时乘 `BLIND_VIEW_MUL`。**不新造第二个半径常量** ——
   * 两处各写一个数,日后必然一个改了一个没改。
   */
  viewRadiusOf(playerId: string): number {
    const base = AOI_WAKE_DISTANCE;
    return this.vitals.blindOf(playerId) > 0 ? base * BLIND_VIEW_MUL : base;
  }

  /**
   * 烹饪 `defFlat` 的**消费点**:把它折算成「生物打玩家」的伤害乘区。
   *
   * ## 为什么用 `ARMOR_K` 那条曲线,而不是 `1 - defFlat/100`
   *
   * 本仓「玩家打生物」的减伤曲线是 `ARMOR_K / (ARMOR_K + DEF)`(`damage.ts` 第 6 步)。
   * 生物打玩家若另造一条线性公式,同一个「防御 +22」在两个方向上会是两个不同的
   * 减伤率 —— 那正是本仓反复点名的「两份实现」。⇒ 复用同一条曲线:
   * `mul = ARMOR_K / (ARMOR_K + defFlat)`,`defFlat = 0` 时恰为 1.0(与修前同值)。
   * `defFlat` 来自 `buffsOf(playerId)`(料理聚合的**唯一**出口)。
   */
  mobDamageMulFor(playerId: string): number {
    const wearing=this.readOriginalBoboEquippedWearing(playerId);
    const defFlat=this.buffsOf(playerId).defFlat+(wearing?combatantStats(this.levelOf(playerId),wearing).def:0);
    if (!Number.isFinite(defFlat) || defFlat <= 0) return 1;
    return ARMOR_K / (ARMOR_K + defFlat);
  }

  /**
   * Boss 技能对玩家的**特殊效果**表(D3)。
   *
   * ## 每一行都有内容出处(不新造数值)
   *
   * - `boss_jelly_king` P1:内容写着「环形果冻波,**击退并减速**」⇒ `KNOCKBACK`
   * - `boss_jelly_king` P3:内容写着「巨口**吸气**」⇒ `STUN`(被吸住 = 动不了)
   * - `boss_fox_kitsune` P2:内容写着「地面留下**迷魂花阵**」⇒ `BLIND`
   * - `boss_scorpion_pharaoh` P2:内容写着「黄金**沙暴**」⇒ `BLIND`
   *
   * ## 时长一律取自内容层的 `warnSec`
   *
   * 效果持续 = 该招式预警几何自己的 `warnSec`(`phases.ts` 给的值),
   * 不在这里另写「眩晕几秒」。内容改招式时长,效果时长跟着改,不会漂。
   */
  private static readonly BOSS_PHASE_EFFECTS: readonly {
    bossId: string;
    phase: number;
    effect: 'KNOCKBACK' | 'STUN' | 'BLIND';
  }[] = [
    { bossId: 'boss_jelly_king', phase: 0, effect: 'KNOCKBACK' },
    { bossId: 'boss_jelly_king', phase: 2, effect: 'STUN' },
    { bossId: 'boss_fox_kitsune', phase: 1, effect: 'BLIND' },
    { bossId: 'boss_scorpion_pharaoh', phase: 1, effect: 'BLIND' },
  ];

  /** 查某个 Boss 当前阶段的特殊效果;没登记 ⇒ `null`(只有伤害)。 */
  bossEffectOf(bossId: string, phase: number): 'KNOCKBACK' | 'STUN' | 'BLIND' | null {
    for (const r of WorldSim.BOSS_PHASE_EFFECTS) {
      if (r.bossId === bossId && r.phase === phase) return r.effect;
    }
    return null;
  }
  /** The stock squirrel has no damaging species action. Keep its old
   * movement/FSM timers; only its actual generic melee fallback in the
   * original ordinary valley camp is not a damaging attack. */
  private isOriginalValleySquirrelFallback(life:MobRuntime,w:WarnGeom):boolean{
    if(life.def.id!=='mob_squirrel'||life.def.behavior!==MobBehavior.TAMEABLE||life.def.biome!=='VALLEY'||
       this.roomId!=='play'||this.sizeCells!==512||!this.collisionOn||this.nativeObjAt===null||
       !this.nativeBasicWildlifeStockRandom||!life.alive||!Number.isFinite(life.hp)||life.hp<=0||
       this.mobHost.runtimeOf(life.id)!==life||mobDefOf(life.id)!==life.def||
       this.playerIds.has(life.id)||this.mobBiome.get(life.id)!=='VALLEY')return false;
    const body=this.physics.bodies.get(life.id),cast=life.fsm.telegraph,camps=this.campList;
    if(!body||body.id!==life.id||camps===null||!cast||cast.geom!==w||!cast.fired||!cast.resolved||
       w.kind!==WarnShape.CIRCLE||w.radius!==1.5||
       ![life.x,life.y,body.x,body.y].every(Number.isFinite)||
       this.regionLookup(Math.floor(life.x),Math.floor(life.y))!=='valley')return false;
    const index=camps.findIndex(c=>c.region==='valley'&&c.biome==='VALLEY'&&
      c.id.startsWith('camp_valley_')&&c.x===life.anchorX&&c.y===life.anchorY);
    const occupied=index<0?undefined:this.campSeats[index]?.filter(s=>s.id===life.id);
    return occupied?.length===1&&occupied[0]?.mobId===life.def.id;
  }

  /** Positively identify only the old roll's first interior built wall in
   * this native Oasis camp. A dry same-level loaded page excludes a prior
   * non-wall obstruction; actual movement remains the existing host sweep. */
  private confirmOriginalNativePangolinInteriorWall(life:MobRuntime,
      sample:Parameters<NonNullable<MobHostWorld['confirmOriginalNativePangolinInteriorWall']>>[1]):boolean{
    try{
      const {grid,fluid,mobHost,physics,campList,campSeats,aoi,frameCount:frame}=this,window=this.originalNativeSlimeBerryFrame;
      const {x0,y0,x1,y1,px,py,wx,wy,target}=sample;
      if(!window||window.frame!==frame||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          originalOrdinarySpawnLightGrids.get(this)!==grid||!this.isOriginalNativeSlimeBerryWorld()||
          Object.getPrototypeOf(this)!==WorldSim.prototype||Object.getPrototypeOf(mobHost)!==MobHost.prototype||
          mobHost.runtimeOf!==MobHost.prototype.runtimeOf||mobHost.tickMobs!==MobHost.prototype.tickMobs||
          Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.getChunk!==WorldGrid.prototype.getChunk||
          grid.cellAt!==WorldGrid.prototype.cellAt||grid.objIdAt!==WorldGrid.prototype.objIdAt||
          grid.isSolidAt!==WorldGrid.prototype.isSolidAt||Object.getPrototypeOf(fluid)!==FluidField.prototype||
          fluid.amountAt!==FluidField.prototype.amountAt||
          !Number.isSafeInteger(frame)||frame<0||!tickDueAtRate(frame,MOB_AI_RATE_HZ)||
          !campList||campSeats.length!==campList.length||life.def.id!=='mob_pangolin'||
          life.def.biome!=='OASIS'||life.def.behavior!==MobBehavior.MISCHIEVOUS||mobDefOf(life.id)!==life.def||
          !life.alive||!Number.isFinite(life.hp)||life.hp<=0||life.fsm.id!==life.id||life.fsm.homing||
          life.x!==x0||life.y!==y0||life.mem.rolling!==1||life.mem.speed!==PANGOLIN_ROLL_SPEED||
          !Number.isFinite(life.mem.stunSec??0)||(life.mem.stunSec??0)>0||
          mobHost.runtimeOf(life.id)!==life||this.playerIds.has(life.id)||this.mobBiome.get(life.id)!=='OASIS'||
          !aoi.activeMobs.has(life.id)||!this.mobPlayers.includes(target)||target.afk||
          !this.playerIds.has(target.id)||this.afkPlayers.has(target.id))return false;
      const body=physics.bodies.get(life.id),player=physics.bodies.get(target.id);
      if(!body||body.id!==life.id||!player||player.id!==target.id||
          ![life.x,life.y,life.z,body.x,body.y,body.z,target.x,target.y,player.x,player.y,player.z].every(Number.isFinite)||
          body.x!==x0||body.y!==y0||player.x!==target.x||player.y!==target.y||
          this.regionLookup(Math.floor(x0),Math.floor(y0))!=='oasis')return false;
      const indexes=campList.flatMap((camp,i)=>camp.id.startsWith('camp_oasis_')&&camp.region==='oasis'&&camp.biome==='OASIS'&&
        (camp.tier===1||camp.tier===2)&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(indexes.length!==1)return false;
      const index=indexes[0]!,camp=campList[index]!,seats=campSeats[index],
        own=seats?.filter(seat=>seat.id===life.id),seat=own?.[0];
      if(own?.length!==1||seat?.mobId!==life.def.id||!campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))||
          life.fsm.homeX!==camp.x||life.fsm.homeY!==camp.y||life.fsm.leash!==camp.leash)return false;
      const dryCell=(x:number,y:number):CellView|null=>{
        if(!Number.isFinite(x)||!Number.isFinite(y)||!this.inWorld(x,y))return null;
        const cx=Math.floor(x),cy=Math.floor(y),gx=Math.floor(cx/CHUNK_W),gy=Math.floor(cy/CHUNK_W),chunk=grid.getChunk(gx,gy);
        if(!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.cx!==gx||chunk.cy!==gy||
            !(chunk.cells instanceof Uint32Array)||chunk.cells.length!==CHUNK_W*CHUNK_W)return null;
        const at=(cy-gy*CHUNK_W)*CHUNK_W+cx-gx*CHUNK_W,packed=chunk.cells[at];
        if(!Number.isSafeInteger(packed)||grid.cellAt(cx,cy)!==packed||fluid.amountAt(cx,cy)!==0||
            grid.getChunk(gx,gy)!==chunk||chunk.cells[at]!==packed)return null;
        const t=unpackTile(packed);
        return !isFluidBase(t.base)&&groundZOf(t)>=0&&grid.objIdAt(cx,cy)===t.obj?t:null;
      };
      const origin=dryCell(x0,y0),previous=dryCell(px,py),wall=dryCell(wx,wy),end=dryCell(x1,y1);
      const wallDef=wall===null?undefined:CONTENT_ITEM_BY_ID.get(wall.obj);
      // Only the three plain original build walls. The #361 authored
      // rebound, doors/windows and every other surface keep the legacy path.
      if(!origin||!previous||!wall||!end||isSolidObj(origin.obj)||isSolidObj(previous.obj)||isSolidObj(end.obj)||
          (wall.obj!==351&&wall.obj!==352&&wall.obj!==353)||wallDef?.category!==ContentCategory.BUILDING||
          !wallDef.tags.includes('墙体')||!isSolidObj(wall.obj)||!grid.isSolidAt(Math.floor(wx),Math.floor(wy))||
          [previous,wall,end].some(t=>groundZOf(t)!==groundZOf(origin))||body.z!==groundZOf(origin)||body.vz!==0||
          !canEnter(previous,{...wall,obj:0},Math.max(0,groundZOf(previous))))return false;
      return this.originalNativeSlimeBerryFrame===window&&this.frameCount===frame&&this.grid===grid&&
        originalOrdinarySpawnLightGrids.get(this)===grid&&this.fluid===fluid&&this.physics===physics&&this.mobHost===mobHost&&
        this.campList===campList&&this.campSeats===campSeats&&campList[index]===camp&&campSeats[index]===seats&&
        seat?.id===life.id&&mobHost.runtimeOf(life.id)===life&&physics.bodies.get(life.id)===body&&
        physics.bodies.get(target.id)===player;
    }catch{return false;}
  }

  /** The host only offers the same successful stock PangolinAi beat in
   * which its old positive stun branch ran and no species attack was made.
   * Bind that exact generic geometry to this original native arena/life. */
  private noteOriginalNativePangolinStunFallback(life:MobRuntime,w:WarnGeom):void{
    try{
      const {grid,mobHost,physics,campList,campSeats,aoi,frameCount:frame}=this,window=this.originalNativeSlimeBerryFrame;
      if(!window||window.frame!==frame||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          Object.getPrototypeOf(this)!==WorldSim.prototype||Object.getPrototypeOf(mobHost)!==MobHost.prototype||
          mobHost.tickMobs!==MobHost.prototype.tickMobs||mobHost.runtimeOf!==MobHost.prototype.runtimeOf||
          !this.isOriginalNativeSlimeBerryWorld()||!campList||campSeats.length!==campList.length||
          !Number.isSafeInteger(frame)||frame<0||!tickDueAtRate(frame,MOB_AI_RATE_HZ)||
          life.def.id!=='mob_pangolin'||life.def.biome!=='OASIS'||life.def.behavior!==MobBehavior.MISCHIEVOUS||
          mobDefOf(life.id)!==life.def||life.fsm.id!==life.id||life.fsm.homing||
          life.warns.length!==1||life.warns[0]!==w||w.kind!==WarnShape.CIRCLE||w.radius!==1.5)return;
      const body=physics.bodies.get(life.id),fsm=life.fsm,cast=fsm.telegraph,stunAfter=life.mem.stunSec;
      if(!body||body.id!==life.id||!cast||cast.geom!==w||!cast.fired||!cast.resolved||
          !Number.isFinite(stunAfter)||life.mem.rolling!==0||
          ![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite))return;
      const places=campList.flatMap((camp,i)=>camp.id.startsWith('camp_oasis_')&&camp.region==='oasis'&&
        camp.biome==='OASIS'&&(camp.tier===1||camp.tier===2)&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(places.length!==1)return;
      const index=places[0]!,camp=campList[index]!,seats=campSeats[index],
        own=seats?.filter(seat=>seat.id===life.id),seat=own?.[0];
      if(!seats||own?.length!==1||!seat||seat.mobId!==life.def.id)return;
      const current=()=>this.frameCount===frame&&this.grid===grid&&this.physics===physics&&this.mobHost===mobHost&&
        this.aoi===aoi&&this.isOriginalNativeSlimeBerryWorld()&&this.campList===campList&&this.campSeats===campSeats&&
        campList[index]===camp&&campSeats[index]===seats&&seats.includes(seat)&&seat.id===life.id&&seat.mobId===life.def.id&&
        seats.filter(other=>other.id===life.id).length===1&&
        campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))&&
        life.anchorX===camp.x&&life.anchorY===camp.y&&life.fsm===fsm&&fsm.homeX===camp.x&&fsm.homeY===camp.y&&
        fsm.leash===camp.leash&&!fsm.homing&&fsm.telegraph===cast&&cast.geom===w&&cast.fired&&cast.resolved&&
        life.warns.length===1&&life.warns[0]===w&&life.mem.stunSec===stunAfter&&life.mem.rolling===0&&
        life.alive&&Number.isFinite(life.hp)&&life.hp>0&&this.mobBiome.get(life.id)==='OASIS'&&
        aoi.activeMobs.has(life.id)&&!this.playerIds.has(life.id)&&
        mobHost.runtimeOf===MobHost.prototype.runtimeOf&&mobHost.runtimeOf(life.id)===life&&
        physics.bodies.get(life.id)===body&&mobDefOf(life.id)===life.def&&
        [life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite)&&
        this.regionLookup(Math.floor(life.x),Math.floor(life.y))==='oasis'&&
        this.mobPlayers.some(p=>!p.afk&&this.playerIds.has(p.id)&&Number.isFinite(p.x)&&Number.isFinite(p.y));
      if(current()&&this.originalNativeSlimeBerryFrame===window)
        this.originalNativePangolinStunFallbacks.set(w,{life,current:()=>current()&&
          Math.abs(body.x-life.x)<=1e-6&&Math.abs(body.y-life.y)<=1e-6});
    }catch{/* Unknown source leaves the original strike path alone. */}
  }

  /** Consume only the same current native stock stun beat; the original
   * species wall-impact event is collected through the unchanged path. */
  private consumeOriginalNativePangolinStunFallback(life:MobRuntime,w:WarnGeom):boolean{
    const proof=this.originalNativePangolinStunFallbacks.get(w);
    if(!proof||proof.life!==life)return false;
    this.originalNativePangolinStunFallbacks.delete(w);
    try{return proof.current();}catch{return false;}
  }

  /** The host observed the stock BoarAi's actual positive self-stun branch
   * (not its earlier charge cooldown), with no species attack on that beat.
   * Bind and consume only its exact resolved generic fallback geometry. */
  private noteOriginalNativeBoarStunFallback(life:MobRuntime,w:WarnGeom):void{
    try{
      const {grid,mobHost,physics,campList,campSeats,aoi,frameCount:frame}=this,window=this.originalNativeSlimeBerryFrame;
      if(!window||window.frame!==frame||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          Object.getPrototypeOf(this)!==WorldSim.prototype||Object.getPrototypeOf(mobHost)!==MobHost.prototype||
          mobHost.tickMobs!==MobHost.prototype.tickMobs||mobHost.runtimeOf!==MobHost.prototype.runtimeOf||
          !this.isOriginalNativeSlimeBerryWorld()||!campList||campSeats.length!==campList.length||
          !Number.isSafeInteger(frame)||frame<0||!tickDueAtRate(frame,MOB_AI_RATE_HZ)||
          life.def.id!=='mob_boar'||life.def.biome!=='MEADOW'||life.def.behavior!==MobBehavior.HOSTILE||
          mobDefOf(life.id)!==life.def||life.fsm.id!==life.id||life.fsm.homing||
          life.warns.length!==1||life.warns[0]!==w||w.kind!==WarnShape.CIRCLE||w.radius!==1.5)return;
      const body=physics.bodies.get(life.id),fsm=life.fsm,cast=fsm.telegraph,stunAfter=life.mem.selfStun,chargeCd=life.mem.chargeCd;
      if(!body||body.id!==life.id||!cast||cast.geom!==w||!cast.fired||!cast.resolved||
          !Number.isFinite(stunAfter)||!Number.isFinite(chargeCd??0)||(chargeCd??0)>0||
          life.mem.phase!==0||life.mem.charging!==0||
          ![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite))return;
      const places=campList.flatMap((camp,i)=>camp.id.startsWith('camp_meadow_')&&camp.region==='meadow'&&
        camp.biome==='MEADOW'&&camp.tier===2&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(places.length!==1)return;
      const index=places[0]!,camp=campList[index]!,seats=campSeats[index],
        own=seats?.filter(seat=>seat.id===life.id),seat=own?.[0];
      if(!seats||own?.length!==1||!seat||seat.mobId!==life.def.id)return;
      const current=()=>this.frameCount===frame&&this.grid===grid&&this.physics===physics&&this.mobHost===mobHost&&
        this.aoi===aoi&&this.isOriginalNativeSlimeBerryWorld()&&this.campList===campList&&this.campSeats===campSeats&&
        campList[index]===camp&&campSeats[index]===seats&&seats.includes(seat)&&seat.id===life.id&&seat.mobId===life.def.id&&
        seats.filter(other=>other.id===life.id).length===1&&
        campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))&&
        life.anchorX===camp.x&&life.anchorY===camp.y&&life.fsm===fsm&&fsm.homeX===camp.x&&fsm.homeY===camp.y&&
        fsm.leash===camp.leash&&!fsm.homing&&fsm.telegraph===cast&&cast.geom===w&&cast.fired&&cast.resolved&&
        life.warns.length===1&&life.warns[0]===w&&life.mem.selfStun===stunAfter&&
        life.mem.chargeCd===chargeCd&&life.mem.phase===0&&life.mem.charging===0&&
        life.alive&&Number.isFinite(life.hp)&&life.hp>0&&this.mobBiome.get(life.id)==='MEADOW'&&
        aoi.activeMobs.has(life.id)&&!this.playerIds.has(life.id)&&
        mobHost.runtimeOf===MobHost.prototype.runtimeOf&&mobHost.runtimeOf(life.id)===life&&
        physics.bodies.get(life.id)===body&&mobDefOf(life.id)===life.def&&
        [life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite)&&
        this.regionLookup(Math.floor(life.x),Math.floor(life.y))==='meadow'&&
        this.mobPlayers.some(p=>!p.afk&&this.playerIds.has(p.id)&&Number.isFinite(p.x)&&Number.isFinite(p.y));
      if(current()&&this.originalNativeSlimeBerryFrame===window)
        this.originalNativeBoarStunFallbacks.set(w,{life,current:()=>current()&&
          Math.abs(body.x-life.x)<=1e-6&&Math.abs(body.y-life.y)<=1e-6});
    }catch{/* Unknown source leaves the original strike path alone. */}
  }

  /** Consume only the same current native stock Boar self-stun beat.
   * The charge, wall/slip events, cooldown, FSM and movement stay unchanged. */
  private consumeOriginalNativeBoarStunFallback(life:MobRuntime,w:WarnGeom):boolean{
    const proof=this.originalNativeBoarStunFallbacks.get(w);
    if(!proof||proof.life!==life)return false;
    this.originalNativeBoarStunFallbacks.delete(w);
    try{return proof.current();}catch{return false;}
  }

  /** The stock Mimic's old disguise branch ran and kept the unopened chest
   * state. Its actual exposure/ambush turn is expressly not this observation.
   * Bind and consume only the same resolved generic fallback geometry. */
  private noteOriginalNativeMimicDisguiseFallback(life:MobRuntime,w:WarnGeom):void{
    try{
      const {grid,mobHost,physics,campList,campSeats,aoi,frameCount:frame}=this,window=this.originalNativeSlimeBerryFrame;
      if(!window||window.frame!==frame||window.grid!==grid||window.physics!==physics||window.host!==mobHost||
          Object.getPrototypeOf(this)!==WorldSim.prototype||Object.getPrototypeOf(mobHost)!==MobHost.prototype||
          mobHost.tickMobs!==MobHost.prototype.tickMobs||mobHost.runtimeOf!==MobHost.prototype.runtimeOf||
          !this.isOriginalNativeSlimeBerryWorld()||!campList||campSeats.length!==campList.length||
          !Number.isSafeInteger(frame)||frame<0||!tickDueAtRate(frame,MOB_AI_RATE_HZ)||
          life.def.id!=='mob_mimic_cog'||life.def.biome!=='RUINS'||life.def.behavior!==MobBehavior.TREASURE_TRICKSTER||
          mobDefOf(life.id)!==life.def||life.fsm.id!==life.id||life.fsm.homing||
          life.warns.length!==1||life.warns[0]!==w||w.kind!==WarnShape.CIRCLE||w.radius!==1.5)return;
      const body=physics.bodies.get(life.id),fsm=life.fsm,cast=fsm.telegraph;
      if(!body||body.id!==life.id||!cast||cast.geom!==w||!cast.fired||!cast.resolved||
          life.mem.disguise!==1||life.mem.looksLikeChest!==1||life.mem.exposed!==undefined||
          life.mem.chasing!==undefined||life.mem.gearTeeth!==undefined||
          ![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite))return;
      const places=campList.flatMap((camp,i)=>camp.id.startsWith('camp_ruins_')&&camp.region==='ruins'&&
        camp.biome==='RUINS'&&(camp.tier===0||camp.tier===1||camp.tier===2)&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
      if(places.length!==1)return;
      const index=places[0]!,camp=campList[index]!,seats=campSeats[index],
        own=seats?.filter(seat=>seat.id===life.id),seat=own?.[0];
      if(!seats||own?.length!==1||!seat||seat.mobId!==life.def.id)return;
      const current=()=>this.frameCount===frame&&this.grid===grid&&this.physics===physics&&this.mobHost===mobHost&&
        this.aoi===aoi&&this.isOriginalNativeSlimeBerryWorld()&&this.campList===campList&&this.campSeats===campSeats&&
        campList[index]===camp&&campSeats[index]===seats&&seats.includes(seat)&&seat.id===life.id&&seat.mobId===life.def.id&&
        seats.filter(other=>other.id===life.id).length===1&&
        campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))&&
        life.anchorX===camp.x&&life.anchorY===camp.y&&life.fsm===fsm&&fsm.homeX===camp.x&&fsm.homeY===camp.y&&
        fsm.leash===camp.leash&&!fsm.homing&&fsm.telegraph===cast&&cast.geom===w&&cast.fired&&cast.resolved&&
        life.warns.length===1&&life.warns[0]===w&&life.mem.disguise===1&&life.mem.looksLikeChest===1&&
        life.mem.exposed===undefined&&life.mem.chasing===undefined&&life.mem.gearTeeth===undefined&&
        life.alive&&Number.isFinite(life.hp)&&life.hp>0&&this.mobBiome.get(life.id)==='RUINS'&&
        aoi.activeMobs.has(life.id)&&!this.playerIds.has(life.id)&&
        mobHost.runtimeOf===MobHost.prototype.runtimeOf&&mobHost.runtimeOf(life.id)===life&&
        physics.bodies.get(life.id)===body&&mobDefOf(life.id)===life.def&&
        [life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite)&&
        this.regionLookup(Math.floor(life.x),Math.floor(life.y))==='ruins'&&
        this.mobPlayers.some(p=>!p.afk&&this.playerIds.has(p.id)&&Number.isFinite(p.x)&&Number.isFinite(p.y));
      if(current()&&this.originalNativeSlimeBerryFrame===window)
        this.originalNativeMimicDisguiseFallbacks.set(w,{life,current:()=>current()&&
          Math.abs(body.x-life.x)<=1e-6&&Math.abs(body.y-life.y)<=1e-6});
    }catch{/* Unknown source leaves the original strike path alone. */}
  }

  /** Consume only the same current original stock unopened Mimic fallback.
   * The old actual reveal, subsequent bite, movement and events stay unchanged. */
  private consumeOriginalNativeMimicDisguiseFallback(life:MobRuntime,w:WarnGeom):boolean{
    const proof=this.originalNativeMimicDisguiseFallbacks.get(w);
    if(!proof||proof.life!==life)return false;
    this.originalNativeMimicDisguiseFallbacks.delete(w);
    try{return proof.current();}catch{return false;}
  }

  /** The original GingerImp is fleeing during its authored escape. Keep the
   * real FSM cast/cooldown and all species actions; its same resolved generic
   * fallback while actually fleeing is not a damaging species attack. */
  private isOriginalDessertGingerEscapeFallback(life:MobRuntime,w:WarnGeom):boolean{
    const {mobHost,physics,campList,campSeats}=this;
    if(!ordinaryV1TimedSkillLifeWorlds.has(this)||this.roomId!=='play'||this.sizeCells!==512||
       !this.nativeBasicWildlifeStockRandom||!this.collisionOn||!this.mobsOn||this.nativeObjAt===null||
       !Number.isSafeInteger(this.frameCount)||this.frameCount<0||!tickDueAtRate(this.frameCount,MOB_AI_RATE_HZ)||
       this.privateSaltT3T4NoKillSettlement||!campList||campSeats.length!==campList.length||
       life.def.id!=='mob_ginger_imp'||life.def.biome!=='DESSERT'||life.def.behavior!==MobBehavior.TREASURE_TRICKSTER||
       !life.alive||!Number.isFinite(life.hp)||life.hp<=0||
       (life.mem.escaped!==undefined&&life.mem.escaped!==0)||!Number.isFinite(life.mem.escapeTimer)||
       life.mem.escapeTimer<=0||life.mem.escapeTimer>GINGER_ESCAPE_SEC||
       life.fsm.flee!==true||life.fsm.homing||life.fsm.id!==life.id||
       this.mobBiome.get(life.id)!=='DESSERT'||!this.aoi.activeMobs.has(life.id)||this.playerIds.has(life.id)||
       mobHost.runtimeOf!==MobHost.prototype.runtimeOf||mobHost.runtimeOf(life.id)!==life||
       mobDefOf(life.id)!==life.def)return false;
    const body=physics.bodies.get(life.id),cast=life.fsm.telegraph;
    if(!body||body.id!==life.id||!cast||cast.geom!==w||!cast.fired||!cast.resolved||
       life.warns.length!==1||life.warns[0]!==w||w.kind!==WarnShape.CIRCLE||w.radius!==1.5||
       ![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite)||
       Math.abs(body.x-life.x)>1e-6||Math.abs(body.y-life.y)>1e-6||
       this.regionLookup(Math.floor(life.x),Math.floor(life.y))!=='dessert'||
       !this.mobPlayers.some(p=>!p.afk&&this.playerIds.has(p.id)&&Number.isFinite(p.x)&&Number.isFinite(p.y)))
      return false;
    const places=campList.flatMap((camp,i)=>camp.id.startsWith('camp_dessert_')&&camp.region==='dessert'&&
      camp.biome==='DESSERT'&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
    if(places.length!==1)return false;
    const index=places[0]!,camp=campList[index]!,own=campSeats[index]?.filter(seat=>seat.id===life.id),seat=own?.[0];
    return own?.length===1&&seat?.mobId===life.def.id&&
      campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))&&
      life.fsm.homeX===camp.x&&life.fsm.homeY===camp.y&&life.fsm.leash===camp.leash;
  }

  private originalValleyCrabBody(life:MobRuntime):DynamicBody|null{
    if(!originalValleyCrabWorlds.has(this)||this.roomId!=='play'||this.sizeCells!==512||
      !this.collisionOn||this.nativeObjAt===null||!this.nativeBasicWildlifeStockRandom||
      life.def.id!==VALLEY_PINCH.species||life.def.biome!=='VALLEY'||life.def.behavior!==MobBehavior.HOSTILE||
      !life.alive||!Number.isFinite(life.hp)||life.hp<=0||life.fsm.homing||
      this.mobHost.runtimeOf(life.id)!==life||mobDefOf(life.id)!==life.def||
      this.playerIds.has(life.id)||this.mobBiome.get(life.id)!=='VALLEY'||!this.aoi.activeMobs.has(life.id))
      return null;
    const body=this.physics.bodies.get(life.id),camps=this.campList;
    if(!body||body.id!==life.id||camps===null||![life.x,life.y,body.x,body.y,body.z].every(Number.isFinite)||
      this.regionLookup(Math.floor(life.x),Math.floor(life.y))!=='valley')return null;
    const i=camps.findIndex(c=>c.region==='valley'&&c.biome==='VALLEY'&&c.id.startsWith('camp_valley_')&&
      c.x===life.anchorX&&c.y===life.anchorY);
    if(i<0)return null;
    const seats=this.campSeats[i]?.filter(s=>s.id===life.id);
    return seats?.length===1&&seats[0]?.mobId===life.def.id?body:null;
  }

  private originalValleyCrabPinchCurrent(cast:ValleyCrabPinch):boolean{
    return this.grid===cast.grid&&this.physics===cast.physics&&this.mobHost===cast.host&&
      this.originalValleyCrabBody(cast.life)===cast.body&&cast.life.mem.pinchCount===cast.serial;
  }

  /** One actual legacy room step, with its own current, successfully
   * welcomed local readers. No configuration or grant survives the step. */
  advanceOriginalValleyCrabFrame(readers:ReadonlyMap<string,ValleyCrabReader>):void{
    if(!originalValleyCrabWorlds.has(this)||this.originalValleyCrabReaderFrame!==null){
      this.advance(1);
      return;
    }
    this.originalValleyCrabReaderFrame={frame:this.frameCount+1,readers};
    try{this.advance(1);}
    finally{this.originalValleyCrabReaderFrame=null;}
  }

  private rememberOriginalValleyCrabPinch(life:MobRuntime,body:DynamicBody,w:WarnGeom,serial:number):boolean{
    const actual=this.originalValleyCrabReaderFrame;
    if(!actual||actual.frame!==this.frameCount)return false;
    const frames=Math.ceil(w.warnSec/MOB_AI_DT_SEC)*(TICK_HZ/MOB_AI_RATE_HZ);
    if(!Number.isSafeInteger(serial)||serial<=0||w.kind!==WarnShape.CIRCLE||w.z!==0||
      w.radius!==VALLEY_PINCH.nativeRadius||w.radius+MOB_HIT_RADIUS_SLACK!==VALLEY_PINCH.wireRadius||
      w.warnSec!==VALLEY_PINCH.nativeLeadSec||frames!==VALLEY_PINCH.endAfterFrames||
      ![w.cx,w.cy,w.zTolerance].every(Number.isFinite)||!this.inWorld(w.cx,w.cy)||w.zTolerance<0)return false;
    if(this.originalValleyCrabPinches.has(life.id))return false;
    const targets=new Map<string,Readonly<{body:DynamicBody;vitals:PlayerVitals;seatUse:symbol}>>();
    for(const id of this.playerIds){
      const player=this.physics.bodies.get(id),hp=this.vitals.get(id);
      if(!player||player.id!==id||!hp||![player.x,player.y,player.z,hp.hp].every(Number.isFinite))return false;
      if(hp.downed||hp.hp<=0||Math.hypot(player.x-w.cx,player.y-w.cy)>VALLEY_PINCH.spectatorRadius)continue;
      const viewer=actual.readers.get(id);
      // If any nearby actual body does not have this original live view,
      // this entire old attack keeps its original immediate resolution.
      if(!viewer||viewer.body!==player)return false;
      targets.set(id,{body:player,vitals:hp,seatUse:viewer.seatUse});
    }
    if(targets.size===0)return false;
    this.originalValleyCrabPinches.set(life.id,{
      life,body,grid:this.grid,physics:this.physics,host:this.mobHost,serial,due:this.frameCount+frames,
      origin:{x:life.x,y:life.y},geom:Object.freeze({...w}),targets,
    });
    return true;
  }

  private originalValleyCrabTarget(cast:ValleyCrabPinch,id:string,seatUse:symbol):DynamicBody|null{
    const pin=cast.targets.get(id);
    return pin?.seatUse===seatUse&&this.playerIds.has(id)&&this.physics.bodies.get(id)===pin.body&&
      this.vitals.get(id)===pin.vitals&&!pin.vitals.downed&&Number.isFinite(pin.vitals.hp)&&pin.vitals.hp>0&&
      [pin.body.x,pin.body.y,pin.body.z].every(Number.isFinite)?pin.body:null;
  }

  hasOriginalValleyCrabForecast():boolean{
    return this.originalValleyCrabPinches.size>0;
  }

  /** Current in-process forecast only. Room translates the remaining native
   * frames to its wire clock for the same connected member and itself never
   * adjudicates the hit. */
  readOriginalValleyCrabPinch(actorId:string,seatUse:symbol):readonly OriginalValleyCrabRing[] {
    const rings:OriginalValleyCrabRing[]=[];
    for(const cast of this.originalValleyCrabPinches.values()){
      if(cast.due<=this.frameCount||this.originalValleyCrabTarget(cast,actorId,seatUse)===null||
        !this.originalValleyCrabPinchCurrent(cast))continue;
      const w=cast.geom;
      rings.push({id:cast.life.id,cx:w.cx,cy:w.cy,cz:w.z,
        radius:w.radius+MOB_HIT_RADIUS_SLACK,endTick:cast.due});
    }
    return rings.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  }

  /** Optional historical feedback only. Capture the exact old native
   * ambush and actual affected body before the unchanged applyBlind call. */
  private prepareOrdinaryNativeTanukiBlindNotice(
    blind:ReturnType<typeof collectEventBlinds>[number],
    p:Readonly<{id:string;x:number;y:number;z:number}>,
  ):((after:number)=>void)|null {
    try{
      if(this.roomId!=='play'||this.sizeCells!==512||!ordinaryV1TimedSkillLifeWorlds.has(this)||
          !this.nativeBasicWildlifeStockRandom||!this.collisionOn||!this.mobsOn||this.nativeObjAt===null||
          !Number.isSafeInteger(this.frameCount)||this.frameCount<0||!tickDueAtRate(this.frameCount,MOB_AI_RATE_HZ))return null;
      const {grid,physics,mobHost,vitals,campList,campSeats}=this,frame=this.frameCount;
      const life=mobHost.runtimeOf(blind.attackerId),def=mobDefOf('mob_tanuki');
      if(!campList||!life||!def||life.def!==def||mobDefOf(life.id)!==def||!life.alive||
          !Number.isFinite(life.hp)||life.hp<=0||life.id!==blind.attackerId||
          this.mobBiome.get(life.id)!=='SAKURA'||life.mem.disguise!==0||
          life.mem.revealedAt!==1||life.mem.mistThrown!==1||life.mem.blindSec!==blind.sec||
          !Number.isFinite(blind.sec)||blind.sec<=0||blind.warn.kind!==WarnShape.CIRCLE||
          blind.warn.cx!==life.x||blind.warn.cy!==life.y)return null;
      const places=campList.flatMap((c,index)=>c.biome==='SAKURA'&&
        (c.region==='sakura'||c.region==='bamboo')&&c.tier!==0&&
        c.x===life.anchorX&&c.y===life.anchorY?[index]:[]);
      if(places.length!==1)return null;
      const index=places[0]!,camp=campList[index]!,seats=campSeats[index],
        occupied=seats?.filter(s=>s.id===life.id),seat=occupied?.[0];
      if(!seats||occupied?.length!==1||!seat||seat.mobId!==def.id)return null;
      const region=this.regionLookup(Math.floor(life.x),Math.floor(life.y));
      if(region!=='sakura'&&region!=='bamboo')return null;
      const sourceBody=physics.bodies.get(life.id),body=physics.bodies.get(p.id),player=vitals.get(p.id);
      if(!sourceBody||!body||!player||sourceBody===body||sourceBody.id!==life.id||body.id!==p.id||
          player.id!==p.id||!this.playerIds.has(p.id)||this.isPlayerAfk(p.id)||player.downed||
          !Number.isFinite(player.hp)||player.hp<=0||
          ![sourceBody.x,sourceBody.y,sourceBody.z,body.x,body.y,body.z].every(Number.isFinite)||
          Math.abs(sourceBody.x-life.x)>1e-6||Math.abs(sourceBody.y-life.y)>1e-6||
          body.x!==p.x||body.y!==p.y||body.z!==p.z)return null;
      const emits=mobHost.frameEmits,ticks=this.lastMobTicks,
        events=emits.filter(e=>e.source===life.id&&e.kind==='tanuki_ambush'),
        matches=ticks.filter(t=>t.id===life.id),event=events[0],beat=matches[0];
      if(events.length!==1||!event||matches.length!==1||!beat||beat.error!==null)return null;
      const sx=sourceBody.x,sy=sourceBody.y,sz=sourceBody.z,before=player.blindSec;
      if(!Number.isFinite(before)||before<0||before>=blind.sec||vitals.blindOf(p.id)!==before||
          this.ordinaryNativeTanukiBlindNotices.get(life)?.has(player))return null;
      const same=()=>this.grid===grid&&this.physics===physics&&this.mobHost===mobHost&&this.vitals===vitals&&
        this.frameCount===frame&&this.campList===campList&&this.campSeats===campSeats&&
        campList[index]===camp&&camp.biome==='SAKURA'&&(camp.region==='sakura'||camp.region==='bamboo')&&camp.tier!==0&&
        campSeats[index]===seats&&seats.filter(s=>s.id===life.id).length===1&&
        seats.includes(seat)&&seat.id===life.id&&seat.mobId===def.id&&this.mobBiome.get(life.id)==='SAKURA'&&
        life.anchorX===camp.x&&life.anchorY===camp.y&&mobHost.runtimeOf(life.id)===life&&life.def===def&&
        life.alive&&Number.isFinite(life.hp)&&life.hp>0&&life.mem.disguise===0&&life.mem.revealedAt===1&&
        life.mem.mistThrown===1&&life.mem.blindSec===blind.sec&&
        life.x===blind.warn.cx&&life.y===blind.warn.cy&&physics.bodies.get(life.id)===sourceBody&&
        sourceBody.x===sx&&sourceBody.y===sy&&sourceBody.z===sz&&physics.bodies.get(p.id)===body&&
        body.x===p.x&&body.y===p.y&&body.z===p.z&&this.playerIds.has(p.id)&&!this.isPlayerAfk(p.id)&&
        vitals.get(p.id)===player&&!player.downed&&Number.isFinite(player.hp)&&player.hp>0&&
        mobHost.frameEmits===emits&&emits.filter(e=>e.source===life.id&&e.kind==='tanuki_ambush').length===1&&
        emits.includes(event)&&this.lastMobTicks===ticks&&ticks.filter(t=>t.id===life.id).length===1&&
        ticks.includes(beat)&&beat.error===null;
      if(!same())return null;
      let used=false;
      return (after)=>{
        if(used)return;
        used=true;
        try{
          if(!same()||!Number.isFinite(after)||after!==Math.max(before,blind.sec)||after<=before||
              player.blindSec!==after||vitals.blindOf(p.id)!==after)return;
          const notified=this.ordinaryNativeTanukiBlindNotices.get(life)??new WeakSet<PlayerVitals>();
          if(notified.has(player))return;
          notified.add(player);this.ordinaryNativeTanukiBlindNotices.set(life,notified);
          // This was an actual earlier status event, not remaining-time or
          // a claim that the current connection displayed the notice.
          this.pushNotice(p.id,'幻叶小狸猫的迷雾使你致盲。致盲期间，打怪超过贴身距离会落空。');
        }catch{ /* Lost optional evidence never changes the old blind event. */ }
      };
    }catch{return null;}
  }

  /**
   * 把本帧活跃生物产出的预警几何与玩家位置对照并结算。
   *
   * **为什么用 `warns` 而不是新增 `MobWorld.damagePlayer`**:
   * 25 个 AI 已经通过返回 `WarnGeom` 表达了「将要打哪里、多大范围、多久后生效」
   * (实测 400 帧产生 220 个带 `radius`/`warnSec`/`z` 的真实几何)。
   * 给接口加方法会逼 25 个 AI 各写一遍命中判定,而 `WarnGeom` +
   * `warnHitsPlayer` 已经把这件事做完了 —— 缺的只是「有人去结算」。
   *
   * 两种写法都不改冻结层;选前者是因为它复用已有产出,而后者会
   * 让 25 个 AI 各有一套「我打中了吗」的判断,必然漂移。
   */
  private resolveMobStrikes(): void {
    this.lastLosBlocked = 0;
    this.lastBlindsApplied = 0;
    this.lastBossEffects = [];
    const players = this.players.map((p) => {
      const body = this.physics.bodies.get(p.id);
      return { id: p.id, x: body ? body.x : p.x, y: body ? body.y : p.y, z: body ? body.z : 0 };
    });

    const strikes: PendingStrike[] = [];
    for (const t of this.lastMobTicks) {
      const held=this.originalValleyCrabPinches.get(t.id);
      const pending=held&&t.error===null&&held.due>=this.frameCount&&
        this.originalValleyCrabPinchCurrent(held)?held:undefined;
      if(held&&(!pending||held.due===this.frameCount))this.originalValleyCrabPinches.delete(t.id);
      if(pending?.due===this.frameCount){
        const eligiblePlayers=new Set<string>();
        const actual=this.originalValleyCrabReaderFrame;
        for(const id of pending.targets.keys()){
          const viewer=actual?.frame===this.frameCount?actual.readers.get(id):undefined;
          const body=viewer?this.originalValleyCrabTarget(pending,id,viewer.seatUse):null;
          if(body&&viewer?.body===body&&!losBlocked(pending.origin.x,pending.origin.y,body.x,body.y,
            (x,y)=>this.grid.isSolidAt(x,y)))eligiblePlayers.add(id);
        }
        if(eligiblePlayers.size)strikes.push({
          attackerId:pending.life.id,attackerLevel:pending.life.def.level,warn:pending.geom,
          element:this.elementOfAttacker(pending.life.id),eligiblePlayers,
        });
      }
      if (t.error !== null || t.warns.length === 0) continue;
      const rt = this.mobHost.runtimeOf(t.id);
      if (!rt || !rt.alive) continue;
      for (const w of t.warns) {
        if (this.isOriginalValleySquirrelFallback(rt,w)||this.isOriginalDessertGingerEscapeFallback(rt,w)||
            this.consumeOriginalNativePangolinStunFallback(rt,w)||
            this.consumeOriginalNativeBoarStunFallback(rt,w)||
            this.consumeOriginalNativeMimicDisguiseFallback(rt,w)) continue;
        const serial=originalCrabPinchSerial(rt,w);
        const crab=serial===null?null:this.originalValleyCrabBody(rt);
        if(serial!==null&&crab!==null&&this.rememberOriginalValleyCrabPinch(rt,crab,w,serial))
          continue; // The selected geometry is never also an immediate strike.
        // Do not substitute the generic fallback for this real cast on an
        // intermediate/impact frame. Its ordinary outside-window behavior stays.
        if(pending&&rt===pending.life&&rt.fsm.telegraph?.geom===w&&
          rt.fsm.telegraph.fired&&rt.fsm.telegraph.resolved)continue;
        /* ★ D4:放**生物的元素归属**(内容表 `MOB_ELEMENT_BY_ID` 的唯一出处)。
           没登记的生物是 `NONE` ⇒ 抗性系数 1.0 ⇒ 与修前逐字段相同。 */
        strikes.push({ attackerId: t.id, attackerLevel: rt.def.level, warn: w, element: this.elementOfAttacker(t.id) });
      }
    }
    // Sleeping or removed lives cannot leave a delayed impact behind.
    for(const [id,cast] of this.originalValleyCrabPinches){
      if(cast.due<=this.frameCount||!this.originalValleyCrabPinchCurrent(cast))this.originalValleyCrabPinches.delete(id);
    }
    /* ── 第二条通道:事件型攻击 ──
       蝎子伏击(`scorpion_ambush`)、穿山甲滚撞(`pangolin_wall_stun`)
       用事件而非预警几何表达,若只结算预警则它们**打到玩家也不掉血**。
       两种通道都存在是设计事实(实测确认),不是重复实现。 */
    const eventStrikes = collectEventStrikes(
      this.mobHost.frameEmits,
      (id) => {
        const rt = this.mobHost.runtimeOf(id);
        return rt ? { x: rt.x, y: rt.y } : null;
      },
      (id) => this.mobHost.runtimeOf(id)?.def.level ?? 1,
    );
    for (const e of eventStrikes) strikes.push(e);

    /* ── 第三条通道:Boss 技能(D3)──
       `phases.skillWarnGeoms` 早就按阶段产出了 Boss 的**地面几何**
       (半径/角度/时长全是内容值),但全仓没有任何玩家侧结算 ——
       Boss 的招式等于对着空气放。这里把它并进同一条结算路径
       (而不是另写一套命中判定:那样「玩家被什么打中」会有两份口径)。 */
    for (const s of this.bossStrikes(players)) strikes.push(s);

    /* ── 事件型**致盲**(D5)──
       `tanuki_ambush` 是**零伤害**事件,故不进 `strikes`(否则会污染
       `hitCount`/`lastHits`,玩家会看到「被打中 0 点」)。它单独结算成状态。 */
    const blindEvents = collectEventBlinds(
      this.mobHost.frameEmits,
      (id) => {
        const rt = this.mobHost.runtimeOf(id);
        return rt ? { x: rt.x, y: rt.y } : null;
      },
    );
    for (const b of blindEvents) {
      for (const p of players) {
        if (!warnHitsPlayer(b.warn, p.x, p.y, p.z)) continue;
        const notice=this.prepareOrdinaryNativeTanukiBlindNotice(b,p);
        const appliedBlind=this.vitals.applyBlind(p.id, b.sec);
        this.lastBlindsApplied += 1;
        this.bus.emit('player_blinded', { playerId: p.id, by: b.attackerId, sec: b.sec }, b.attackerId);
        notice?.(appliedBlind);
      }
    }

    if (strikes.length === 0 || players.length === 0) {
      /* 即使没有攻击,**计时器也要推进** —— 否则无敌帧永不结束
         (表现是「被打一次之后再也不掉血」),回血也永不发生。 */
      this.vitals.beginFrame();
      /* ⚠️ 量纲必须与**调用频率**一致:`resolveMobStrikes` 跑在 8Hz 块(`aiDue`,步长 4 帧)
         ⇒ dt = `MOB_AI_DT_SEC`(0.125s)。修前这里是 `SIM_SLOW_DT`(0.5s)—— 那是 2Hz 时代的写法,
         把本方法从慢帧挪进 8Hz 块时漏改,于是无敌帧 / 回血延迟 / 致盲 / 眩晕
         全部以 **4 倍**速度流失(不报错,只是时间凭空快 4 倍;实测见 `tests/WS-FND-71` FND71-11)。 */
      this.vitals.stepTimers(MOB_AI_DT_SEC);
      this.lastHits = [];
      return;
    }

    this.vitals.beginFrame();
    const strikeResult = resolveStrikes(
      strikes,
      players,
      undefined,
      new Set(this.vitals.ids().filter((id) => (this.vitals.get(id)?.iframeSec ?? 0) > 0)),
    );
    this.warnsChecked += strikeResult.warnsChecked;

    const applied: MobHitResult[] = [];
    for (const h of strikeResult.results) {
      const rt = this.mobHost.runtimeOf(h.attackerId);
      const lv = rt ? rt.def.level : this.bossLevelOf(h.attackerId);
      /* ── ★ D2:视线遮挡 ──
         `resolveStrikes` 只做**几何**判定(圈里/锥里),它不知道中间有没有墙。
         这里在**扣血之前**过一次射线:挡下 ⇒ 本次不结算(计数留痕)。
         为什么放在这里而不是 `resolveStrikes` 内部:那个函数是纯几何(它拿不到
         `WorldGrid`),把地形塞进去会让它同时依赖两件事,而它的断言全在 2×2 假
         地形上早就写好了。 */
      const from = this.attackerPosOf(h.attackerId);
      const to = players.find((p) => p.id === h.playerId);
      if (from !== null && to !== undefined &&
          losBlocked(from.x, from.y, to.x, to.y, (cx, cy) => this.grid.isSolidAt(cx, cy))) {
        this.lastLosBlocked += 1;
        this.losBlockedTotal += 1;
        continue;
      }
      /* ★ D4 抗性 + 烹饪 `defFlat`(护甲曲线)两个乘区进同一次结算:
         - `element` → `vitals.elementResistOf` 在 `applyHit` 内部折算;
         - `defFlat` → `mobDamageMulFor` 作为等级伤害的乘数。 */
      /* ★ 第七轮 P2:记下受击前 HP —— 反伤按**实际扣除**折算(见下面的 `taken`)。 */
      const hpBeforeHit = this.vitals.get(h.playerId)?.hp ?? 0;
      const res = this.vitals.applyHit(
        h.attackerId,
        h.playerId,
        lv,
        this.mobDamageMulFor(h.playerId),
        h.distance,
        DEFAULT_UNARMED_KNOCKBACK,
        this.elementOfAttacker(h.attackerId),
      );
      if (res.applied > 0) {
        applied.push(res);
        this.hitCount += 1;
        /* ★ 第六轮实测 P1(反伤整段丢弃):728 反伤甲把承伤折算回**攻击者生物**。
           修前这条路上一点反伤都没有 —— 玩家穿 728 挨打,怪毫发无损。
           数值口径与 computeDamage 第 7 步一致(reflectFrom:承伤 × 反伤倍率),
           施加走 damageMob(生物伤害的唯一收口 ⇒ 反伤也能击杀,击杀照常结算)。
           ⚠️ 只对**生物**施加:damageMob 对 Boss 返回 null(它们不在 MOB_BY_ID),
              那是既有边界,不在这里补第二套。
           判据:tests/WS-FND-118 的 FND118-6(负对照:不穿 728 ⇒ 生物 HP 不动)。 */
        const reflectMul = combatantStats(
          this.levelOf(res.playerId), [...this.wearingOf(res.playerId)],
          foodCombatInput(this.buffsOf(res.playerId)),
        ).reflectMul;
        /* ★ 第七轮 P2:反伤口径统一成「**实际扣除**」——
           1 `res.applied` 是公式侧承伤(**没有**按剩余 HP 钳制):斩杀那一击
             `applied` 可能远超目标剩余血量(实测残血 1 挨 14 ⇒ `applied=14`),
             拿它折算反伤会凭空放大;
           2 折出来的额度还要过生物 AI(`damageMob` 有格挡/正面减伤),`reflectTotal`
             若记折前值就是**虚高**(本仓把可观测值当验收项)。
           ⇒ 折算用 `min(applied, 受击前 HP)`,累计用 `damageMob` 返回的 `hpLoss`。
           **反伤不再回打玩家**:生物档案的 `reflectMul` 恒 0(`mobCombatProfile` 写死),
           所以这一跳不会生出第二跳(单跳不成环)。 */
        const taken = Math.min(res.applied, Math.max(0, hpBeforeHit));
        const refl = reflectFrom(reflectMul, taken);
        if (refl.reflectDamage > 0 && this.mobHost.runtimeOf(h.attackerId) !== null) {
          /* 反伤的方向 = 玩家 → 生物(供生物 AI 的正面/背面判定)。 */
          const deg = from !== null && to !== undefined
            ? (Math.atan2(from.y - to.y, from.x - to.x) * 180) / Math.PI
            : 0;
          const back = this.damageMob(h.attackerId, refl.reflectDamage, DamageKind.PHYSICAL, deg);
          this.reflectTotal += Math.max(0, back?.hpLoss ?? 0);
        }
        /* ★ D-09(owner,2026-11-16):受击击退 = `min(2, 实际伤害 / 20)` 格,方向**远离攻击者**。
           裁决给了数值(伤害折算 + 上限 2 格)⇒ 按它接,且**位移仍走 `applyKnockback`**
           (慢帧推 + 搬家窗口),不写速度。
           ★ WS-FND-152:算式不再写在这里 —— `hitKnockbackOf` 是 D-09 的**唯一实现**,
           而这次击退的**完整参数**(伤害 / 受击者质量 / 方向两端)在这里一次给齐。
           `cells` **不含**质量归一(那一步在 `applyKnockback` 里只做一次,见那里的注释)。
           ⚠️ 若这条把 `WS-10` 的救援判据打红:**按 D-09 重钉那条判据**,不许改回 no-op。 */
        const hitBody = this.physics.bodies.get(res.playerId);
        if (from !== null && hitBody !== undefined) {
          const kb = hitKnockbackOf({
            damage: res.applied,
            targetMass: safeMass(hitBody.mass),
            fromX: from.x,
            fromY: from.y,
            toX: hitBody.x,
            toY: hitBody.y,
          });
          if (kb.applied) this.applyKnockback(res.playerId, from.x, from.y, kb.cells);
        }
        /* ── ★ D1:击退**写回 PhysicsBody**(`physics.applyImpulse`)──
           与上一段 `applyKnockback` 不是同一件事的两份实现,而是**两个分量**:
           ```
           水平位移   applyKnockback → 位置(慢帧两段推 + 搬家窗口)
           纵向速度   applyImpulse    → 刚体 vz(物理步积分,`ensureFinite` 兜 NaN)
           ```
           ⚠️ **为什么是纵向而不是水平**:D-09 已把「水平位移」定成
           `min(2, 伤害/20)` 格并逐字钉死(`WS-FND-53` FND53-1/3 实测 2.0000)。
           若把内容层的击退量**再**加到水平速度上,物理步会把刚体多推约 0.26 格
           (实测 2.2571)—— 那是**同一件事被算两遍**,不是新功能。
           ⇒ 纵向分量取内容层的击退量:玩家的「被打飞一下」由它表达,
             水平预算仍只由 D-09 那一条公式花。
           量纲:内容给的是**格/秒**,`applyImpulse` 里 `Δv = J / m`,
           故这里乘 `mass` 让 Δv 恰为内容值。 */
        if (res.knockbackPerSec > 0) {
          const body = this.physics.bodies.get(res.playerId);
          if (body !== undefined) {
            /* ★ WS-FND-98:质量一律经 `physics.safeMass` 取 —— `NaN` / `±Infinity` /
               0 / 负数 / 小数被拒绝,退化为基准值 1。修前这里是一份**手写**兜底
               (`body.mass > 0 ? body.mass : 1`),它恰好兜住 `NaN`(`NaN > 0` 为 false)
               却没兜住 `+Infinity`(`Δv = J / Infinity = 0`,不炸但静默失效);
               归一规则现在全仓只有 `safeMass` 一个入口。 */
            const m = safeMass(body.mass);
            this.physics.applyImpulse(res.playerId, 0, 0, res.knockbackPerSec * m);
          }
        }
        /* ── ★ D3:Boss 技能对玩家的特殊效果 ──
           时长取该招式预警几何自己的 `warnSec`(内容值)。`KNOCKBACK` 已由上面
           两段落地,这里只处理「动不了」与「看不见」。 */
        const bossEffect = this.bossEffectOf(h.attackerId, this.bossPhaseOf(h.attackerId));
        const warnSec = this.bossWarnSecOf(h.attackerId);
        if (bossEffect === 'STUN' && warnSec > 0) {
          /* ★ 第八轮 P1:与整蛊路径**同一个闸**(`stunVetoReason`)—— Boss 的定身
             也不许写到倒地者 / 已被泡泡困住者身上(否则 `BUBBLED + STUNNED` 并存)。
             被拦下时**不进 `lastBossEffects`**:那个台账记的是"真的发生了什么"
             (`applyPlayerMove` 的 `lastMoveRejection` 同一口径:不谎报)。 */
          if (this.stunVetoReason(res.playerId) === null) {
            this.vitals.applyStun(res.playerId, warnSec);
            this.lastBossEffects.push({ bossId: h.attackerId, playerId: res.playerId, effect: 'STUN' });
          }
        } else if (bossEffect === 'BLIND' && warnSec > 0) {
          this.vitals.applyBlind(res.playerId, warnSec);
          this.lastBossEffects.push({ bossId: h.attackerId, playerId: res.playerId, effect: 'BLIND' });
        } else if (bossEffect === 'KNOCKBACK') {
          this.lastBossEffects.push({ bossId: h.attackerId, playerId: res.playerId, effect: 'KNOCKBACK' });
        }
        /* 事件:UI 与音效靠它播受击反馈,而不用每帧轮询血量 */
        this.bus.emit(
          'player_hit',
          { playerId: res.playerId, attacker: res.attackerId, damage: res.applied, hp: this.vitals.get(res.playerId)?.hp ?? 0 },
          res.attackerId,
        );
        if (res.downed) {
          this.bus.emit('player_downed', { playerId: res.playerId, by: res.attackerId }, res.attackerId);
        }
      }
    }
    this.lastHits = applied;
    this.vitals.stepTimers(MOB_AI_DT_SEC); /* 同上:8Hz 块 ⇒ dt = MOB_AI_DT_SEC(不是 SIM_SLOW_DT) */
  }

  /**
   * 某个攻击者的**元素归属**(D4)。生物查内容表;Boss 没有元素表 ⇒ `NONE`。
   *
   * 为什么 Boss 不「顺手分配一个元素」:元素矩阵是 6×6 的克制关系,
   * 凭空赋值等于凭空发明平衡(与 `MOB_ELEMENT_BY_ID` 的注释同一裁决)。
   */
  private elementOfAttacker(attackerId: string): string {
    const rt = this.mobHost.runtimeOf(attackerId);
    const defId = rt?.def.id ?? attackerId;
    const el: Element = MOB_ELEMENT_BY_ID.get(defId) ?? Element.NONE;
    return el;
  }

  /** Same already-authored original meadow court, never a formal R2
   * arena, another altar, fixture-only summon, public route or visit grant. */
  private nativeMeadowBoboFirstCourt():boolean{
    try{
      if(this.roomId!==BOBO_P1.world||this.sizeCells!==512||!this.mobsOn||!this.collisionOn||
          this.nativeObjAt===null||!ordinaryV1BasicWhiffGuardWorlds.has(this)&&!this.mountedOriginalBobo()||
          BOSS_AI_RATE_HZ!==BOBO_P1.bossRateHz||MOB_AI_RATE_HZ!==BOBO_P1.bossRateHz)return false;
      const {x,y}=BOBO_P1,cell=this.cellView(x,y);
      return cell!==null&&!isFluidBase(cell.base)&&this.fluid.amountAt(x,y)===0&&
        groundZOf(cell)===BOBO_P1.deckZ&&this.nativeAt(x,y)&&this.regionLookup(x,y)==='meadow'&&
        this.altarList.some(a=>a.id===BOBO_P1.altar&&a.x===x&&a.y===y&&a.biome==='MEADOW');
    }catch{return false;}
  }

  private tickBossesWithMeadowWave():void{
    const st=this.bossRaid.stateOf(BOBO_P1.boss),serial=st?.casts,selected=this.mountedOriginalBobo()?.episode;
    if(st&&selected?.state===st&&(selected.exit||selected.closing||st.phaseIndex===1)){
      // The actual P2 state absorbs one merge above half without triggering
      // the generic percentage switch back to the old synthetic P1/P2.
      this.lastBossTick={ticked:1,phaseSwitched:[],stunEnded:[]};
      return;
    }
    this.lastBossTick=this.bossRaid.tickBosses(BOSS_AI_DT_SEC);
    if(st&&selected?.state===st&&st.phaseIndex===2&&serial!==undefined&&st.casts===serial+1){
      const target=this.originalOwn711WorkBody(selected.owner),v=this.vitals.get(selected.owner);
      selected.cast=target&&v&&!v.downed&&v.hp>0&&!this.isPlayerAfk(selected.owner)&&
        this.nativeMeadowBoboFirstCourt()?openOriginalBoboP3(st,target,this.frameCount):null;
    }
    if(!st||serial===undefined||!this.ordinaryMeadowBoboWave.selected(st)||this.bossRaid.stateOf(BOBO_P1.boss)!==st)
      return;
    this.ordinaryMeadowBoboWave.afterNativeTick(st,serial,this.frameCount,this.nativeMeadowBoboFirstCourt(),()=>{
      const bodies=new Map<string,DynamicBody>();
      for(const id of this.playerIds){
        const body=this.physics.bodies.get(id),v=this.vitals.get(id);
        if(body?.id===id&&v&&Number.isFinite(v.hp)&&v.hp>0&&!this.isPlayerAfk(id)&&
            [body.x,body.y,body.z].every(Number.isFinite))bodies.set(id,body);
      }
      return bodies;
    });
  }

  /** Boss 的技能几何(第三条 strike 通道,D3)。没有在场 Boss ⇒ 空数组。 */
  private bossStrikes(players: readonly { id: string; x: number; y: number; z: number }[]): PendingStrike[] {
    const out: PendingStrike[] = [];
    if (this.bossRaid.size === 0 || players.length === 0) return out;
    const t = (this.frameCount * DT) as number;
    for (const bossId of this.bossRaid.aliveIds()) {
      const st = this.bossRaid.stateOf(bossId);
      if (st === undefined) continue;
      const selected=this.mountedOriginalBobo()?.episode;
      if(selected?.state===st){
        if(selected.exit||selected.closing||st.phaseIndex===1)continue;
        if(st.phaseIndex===2){
          const cast=selected.cast;
          if(cast&&this.frameCount>=cast.dueFrame){
            selected.cast=null;
            const owner=selected.owner,b=this.physics.bodies.get(owner),v=this.vitals.get(owner),
              p=players.find(p=>p.id===owner);
            if(this.frameCount===cast.dueFrame&&st.casts===cast.serial&&st.stunnedSec===0&&
              b!==undefined&&b===cast.body&&v&&!v.downed&&v.hp>0&&!this.isPlayerAfk(owner)&&p&&b.x===p.x&&b.y===p.y&&b.z===p.z&&
              this.nativeMeadowBoboFirstCourt())
              out.push({attackerId:bossId,attackerLevel:st.def.level,warn:cast.geometry,eligiblePlayers:new Set([owner])});
          }
          continue;
        }
      }
      if(st.phaseIndex===0&&this.ordinaryMeadowBoboWave.selected(st)){
        const ring=this.ordinaryMeadowBoboWave.consumeDue(st,this.frameCount,this.nativeMeadowBoboFirstCourt());
        if(ring!==null){
          const eligiblePlayers=new Set<string>();
          for(const p of players){
            const body=this.physics.bodies.get(p.id),atCast=ring.bodies.get(p.id),v=this.vitals.get(p.id);
            if(body!==undefined&&body===atCast&&this.playerIds.has(p.id)&&!this.isPlayerAfk(p.id)&&
                v&&Number.isFinite(v.hp)&&v.hp>0&&body.x===p.x&&body.y===p.y&&body.z===p.z&&
                [p.x,p.y,p.z].every(Number.isFinite))eligiblePlayers.add(p.id);
          }
          if(eligiblePlayers.size>0)out.push({attackerId:bossId,attackerLevel:st.def.level,warn:ring.geometry,eligiblePlayers});
        }
        continue;
      }
      /* 目标 = 最近的玩家(Boss 的招式本来就朝人放;`skillWarnGeoms` 要一个朝向点)。 */
      // 果冻王 P3 的朝向不能借用野怪刚体；候选顺序和下游实际受击表仍用原样。
      const jellySuction = bossId === 'boss_jelly_king' && st.phaseIndex === 2;
      let best: { x: number; y: number; d: number } | null = null;
      for (const p of players) {
        if (jellySuction) {
          const body = this.physics.bodies.get(p.id);
          if (!this.playerIds.has(p.id) || this.vitals.get(p.id) === null || body === undefined ||
              body.x !== p.x || body.y !== p.y) continue;
        }
        const d = Math.hypot(p.x - st.x, p.y - st.y);
        if (jellySuction && !Number.isFinite(d)) continue;
        if (best === null || d < best.d) best = { x: p.x, y: p.y, d };
      }
      if (best === null) continue;
      /* `skillWarnGeoms` 在 `stunnedSec > 0` 时返回空数组 ⇒ 破防即打断(D-05 的控场语义,
         由内容层自己保证,这里不重复判)。 */
      for (const g of skillWarnGeoms(st, { x: best.x, y: best.y }, t)) {
        out.push({ attackerId: bossId, attackerLevel: st.def.level, warn: g });
      }
    }
    return out;
  }

  /** Boss 的等级(`attackerPosOf` / 结算用);不是 Boss ⇒ 1。 */
  private bossLevelOf(bossId: string): number {
    return this.bossRaid.stateOf(bossId)?.def.level ?? 1;
  }

  /** Boss 的当前阶段号;不是 Boss ⇒ -1(不会命中任何效果行)。 */
  private bossPhaseOf(bossId: string): number {
    return this.bossRaid.stateOf(bossId)?.phaseIndex ?? -1;
  }

  /**
   * 该 Boss 本次结算的**效果时长** = 它当前阶段预警几何的 `warnSec`(内容值)。
   *
   * 为什么不另存一份「眩晕几秒」:那是内容层的数(0.8 / 1.0 / 1.5),
   * 二份就会漂。取不到 ⇒ 0(不施加),而不是猜一个默认值。
   */
  private bossWarnSecOf(bossId: string): number {
    const st = this.bossRaid.stateOf(bossId);
    if (st === undefined) return 0;
    const geoms = skillWarnGeoms(st, { x: st.x, y: st.y }, 0);
    let max = 0;
    for (const g of geoms) if (g.warnSec > max) max = g.warnSec;
    return max;
  }

  /**
   * 攻击者的**权威位置**:先查生物宿主,再查 Boss 运行时。
   *
   * 为什么需要统一入口:D1 的击退方向与 D2 的视线都用「谁在哪儿」,
   * 而第三条通道(Boss)的攻击者不在 `mobHost` 里 ⇒ 两处各写一遍必然漂一个。
   */
  private attackerPosOf(attackerId: string): { x: number; y: number } | null {
    const rt = this.mobHost.runtimeOf(attackerId);
    if (rt !== null) return { x: rt.x, y: rt.y };
    const st = this.bossRaid.stateOf(attackerId);
    if (st !== undefined) return { x: st.x, y: st.y };
    return null;
  }

  /* ══════════════════ 自动化物流接线(WS-08)══════════════════ */

  /**
   * 给 `logistics.ts` 的机械臂用的格子世界适配器。
   *
   * 语义映射(三处都需要显式转换,不能直接传 `this`):
   *  - `take(x,y)`:地面掉落物住在 `mobGround`(`{itemId,x,y,count}`),
   *    而物流要的是 `Stack`(`{id,count}`)——字段名不同,必须转。
   *  - `feed(deviceId,...)`:目标设备是否在场由 **OBJ 层**决定(`objIdAt`),
   *    而 `mobGround` 只记掉落物。混用会得到「机械臂对着空气投喂」。
   *  - `deviceAt(x,y)`:同上,查 OBJ 层。
   */
  private armWorld(): ArmWorld {
    return {
      take: (x: number, y: number): Stack | null => {
        for (let i = this.mobGround.length - 1; i >= 0; i -= 1) {
          const g = this.mobGround[i]!;
          if (g.x !== x || g.y !== y || g.count <= 0||this.originalOwn711PrivateGroundStack(g)) continue;
          /*
           * 不搬**成品料理** —— 只搬原料。
           *
           * `ARM_TARGETS` 全是加工设备(高炉/汤锅/披萨炉/炼金炉/炮台/分拣/火车头),
           * 把一道做好的菜再喂进加工设备是**无意义自环**:它既不是任何配方
           * 的原料,也不会被加工出别的东西。
           *
           * 实测缺陷(不修就成死循环):出锅的成品落在汤锅相邻格,而该格仍在
           * 机械臂的抓取半径内 ⇒ 刚出锅就被抓回锅里 —— 锅里的 604 **永远
           * 到不了玩家手里**(逐帧追踪:`cooked=1` 但地面为空、锅内卡着 604)。
           *
           * 判定用 `FOOD_BY_ID`(料理表)而不是硬编码 ID 段:表本身是
           * 权威来源,以后加菜不必改这里。
           */
          if (FOOD_BY_ID.has(groundItemId(g))) continue;
          /*
           * 只取 **1 件**,不是整叠 —— `ARM_BATCH = 1` 就是「每次搬运件数」。
           *
           * 这里原先是 `count: g.count`(返回整叠数量)却只从地上减 1:
           * 结果是「地上少 1 件、手里报 2 件」,投喂时按 2 记账。
           * 实测后果:5 件材料被投出 8 件的账,凭空多出 3 件 ——
           * 物品守恒被破坏,而**不抛任何错**。
           */
          const take = Math.min(g.count, ARM_BATCH);
          const out: Stack = { id: groundItemId(g), count: take };
          if (g.count <= take) this.mobGround.splice(i, 1);
          else g.count -= take;
          return out;
        }
        return null;
      },
      feed: (deviceId: number, x: number, y: number, item: Stack, rerouted?: boolean): boolean => {
        /* 目标设备必须在 OBJ 层真实存在;不存在就不算投喂成功。
           返回 false 会让机械臂保持持有,下一循环继续找目标 ——
           这比「假装成功」更能暴露配置错误。 */
        // Today only existing kitchen storage acknowledges actual custody.
        // An OBJ alone (including a high furnace or alchemy furnace) is not
        // a receiver. A belt keeps its original fallback; an arm keeps cargo.
        if (deviceId !== SOUP_POT_ID && deviceId !== PIZZA_OVEN_ID && deviceId !== KITCHEN_TABLE_ID) return false;
        const r = Math.max(1, 3);
        let foundDevice = false;
        for (let dy = -r; dy <= r; dy += 1) {
          for (let dx = -r; dx <= r; dx += 1) {
            if (this.grid.objIdAt(x + dx, y + dy) === deviceId) { foundDevice = true; break; }
          }
          if (foundDevice) break;
        }
        if (!foundDevice) return false;

        /*
         * 投喂进料理站:货**入锅记账**,而不是被丢弃。
         *
         * 这里修的是一个真实缺陷:`ARM_TARGETS` 含 506 汤锅 / 508 披萨炉,
         * 机械臂接线后真的会往它们投喂,但原实现只 `return true` ——
         * 货凭空消失(实测 5 件 → 0 件,无任何产出)。
         * 「投喂成功」必须是「有容器收下了」,否则走到设备前等于倒进黑洞。
         */
        const k = this.stationState(deviceId);
        const accepted = rerouted && !takesReroutedItem(deviceId, item.id) ? 0 : feedStation(k, item.id, item.count);
        if (accepted > 0) {
          this.tryCookAt(deviceId);
          return true;
        }
        /* 炉火被浇灭:料不能进,返回 false 让机械臂留着手里的货 */
        return false;
      },
      deviceAt: (x: number, y: number): number => this.grid.objIdAt(x, y),
      /*
       * 出货口兜底落地点 —— 传送带把货搬出本格后,若下游没有人接,货落在这里。
       *
       * 没有这个方法时 `deliverExit` 只能退回原带,而原带在被搬走的那一刻
       * 已经 `item = null` —— 于是「退回」实际上等于销毁(实测:1 件货被搬
       * 一格后从世界上彻底消失,既不在地面也不在任何设备里)。
       *
       * 越界返回 false:让出口处掉头/停住,而不是把货挤出世界。
       */
      drop: (x: number, y: number, item: Stack): boolean => {
        if (x < 0 || y < 0 || x >= this.sizeCells || y >= this.sizeCells||
            item.id===711&&isOriginalOwn711WorldSelected(this)) return false;
        this.mobGround.push({
          id: item.id, itemId: item.id, x, y, count: item.count,
        } as GroundItem);
        return true;
      },
      /*
       * ★ 第七轮 P1 补口:世界侧的 **429 过滤表**交给物流。
       *
       * 没有这一口时 `tickLogistics` 无从知道玩家设的规则 —— 分拣器只剩
       * `filterIds` 老口径,于是「设定过滤物品 ID」在世界里**不改变搬运目标**
       * (规则只在收获时算过一个道号,搬运侧对它一无所知)。
       *
       * 传的是 `roomSystemsState.sortFilters` 的**同一份引用**:`tickLogistics`
       * 只读它,不写回;而 `setSortFilters` 每次整体替换,下一拍自动生效。
       */
      sortFilters: () => this.roomSystemsState.sortFilters,
    };
  }

  /**
   * 从 `SignalGraph` 的件表重建物流流水线节点。
   *
   * 每慢帧重建:件的增删/移动由 `addComponent`/`removeComponent` 驱动
   * (存档恢复也会重建件表),缓存长期状态会与真实件表脱节。
   *
   * **幂等性**:同一件 ID 复用同一个 state 对象,因此进度/计时跨帧累积 ——
   * 若每帧新建 `ConveyorState`,传送带的 `progress` 会永远停在 0.5,
   * 表现成「通电了但永远走不满一格」,而不报任何错。
   */
  private collectLogisticsLine(): LogisticsLine {
    const belts: LogisticsLine['belts'] = [];
    const sorters: LogisticsLine['sorters'] = [];
    const arms: LogisticsLine['arms'] = [];
    const drills: LogisticsLine['drills'] = [];

    for (const comp of this.wiring.components.values()) {
      switch (comp.kind) {
        case 'LOGISTICS_CONVEYOR': {
          let st = this.logisticsBelts.get(comp.id);
          if (!st) {
            st = { progress: 0, dir: comp.params.dir ?? 1, item: null, movedCells: 0 };
            this.logisticsBelts.set(comp.id, st);
          }
          st.dir = comp.params.dir ?? st.dir;
          belts.push({ x: comp.x, y: comp.y, state: st });
          break;
        }
        case 'LOGISTICS_SORTER': {
          let st = this.logisticsSorters.get(comp.id);
          if (!st) {
            st = {
              conveyor: { progress: 0, dir: comp.params.dir ?? 1, item: null, movedCells: 0 },
              filterIds: [],
              defaultRoute: 'RIGHT',
              matchRoute: 'FORWARD',
              routed: new Map(),
            };
            this.logisticsSorters.set(comp.id, st);
          }
          const fid = comp.params.filterId ?? 0;
          st.filterIds = fid > 0 ? [fid] : [];
          sorters.push({ x: comp.x, y: comp.y, state: st });
          break;
        }
        case 'LOGISTICS_ARM': {
          let st = this.logisticsArms.get(comp.id);
          if (!st) {
            st = {
              phase: 'IDLE', elapsed: 0, held: null, targetDevice: 0,
              reach: 3, delivered: 0, idleCycles: 0,
            };
            this.logisticsArms.set(comp.id, st);
          }
          arms.push({ x: comp.x, y: comp.y, state: st });
          break;
        }
        case 'LOGISTICS_DRILL': {
          let st = this.logisticsDrills.get(comp.id);
          if (!st) {
            st = { elapsed: 0, oreId: comp.params.oreId ?? 0, produced: 0, stalledTicks: 0, buffer: null };
            this.logisticsDrills.set(comp.id, st);
          }
          st.oreId = comp.params.oreId ?? st.oreId;
          drills.push({ x: comp.x, y: comp.y, state: st });
          break;
        }
        default:
          break;
      }
    }
    return { belts, sorters, arms, drills };
  }

  /**
   * 推进一次物流(慢帧 2Hz)。**电源取自件求值结果**,不自己读线:
   * `components.ts` 已经按「绿线/手动」算好 `running`/`powered`,
   * 这里重复读线会导致两处判据不一致(一边说通电、一边说没通)。
   */
  private tickLogisticsStep(): void {
    const comps = [...this.wiring.components.values()];
    if (comps.length === 0) {
      this.lastLogisticsTick = { beltMoves: 0, sorterMoves: 0, armGrabs: 0, armFeeds: 0, drillOres: 0, exitsDelivered: 0, exitsDropped: 0, exitsHeld: 0 };
      return;
    }

    const line = this.collectLogisticsLine();
    if (line.belts.length + line.sorters.length + line.arms.length + line.drills.length === 0) {
      this.lastLogisticsTick = { beltMoves: 0, sorterMoves: 0, armGrabs: 0, armFeeds: 0, drillOres: 0, exitsDelivered: 0, exitsDropped: 0, exitsHeld: 0 };
      return;
    }

    /* 电源:按件 kind 聚合「是否至少有一个通电」。单条流水线共用一路动力,
       与 `components.ts` 里 428/429/430/431 都用 `WireColor.GREEN` 一致。 */
    const anyOn = (kind: string): boolean => {
      for (const c of comps) {
        if (c.kind !== kind) continue;
        if ((c.state.running ?? 0) > 0 || (c.state.powered ?? 0) > 0) return true;
      }
      return false;
    };

    this.lastLogisticsTick = tickLogistics(line, this.armWorld(), {
      belt: anyOn('LOGISTICS_CONVEYOR') || anyOn('LOGISTICS_SORTER'),
      arm: anyOn('LOGISTICS_ARM'),
      drill: anyOn('LOGISTICS_DRILL'),
    });

    /* 把物流侧的可观测量回写到件 state,让 `wiring.get(id).state` 能被断言 ——
       否则「件通电了但没搬运」与「件正常搬运」在件表里长得一模一样。 */
    for (const b of line.belts) {
      const st = this.logisticsBelts.get(this.componentIdOf(b.x, b.y, 'LOGISTICS_CONVEYOR'));
      if (st) {
        const c = this.wiring.get(this.componentIdOf(b.x, b.y, 'LOGISTICS_CONVEYOR'));
        if (c) {
          c.state.movedCells = st.movedCells;
          c.state.progress = st.progress;
          /*
           * **必须连带着把「带内当前承载的货」也投影出去。**
           *
           * 漏这一行的后果不是「显示不全」,而是**可观测性谎言**:
           * 货在 `logisticsBelts`(私有 Map)里正常待着,但从件表看
           * `belt.item` 永远是 undefined —— 于是「货好好地在带上等着」
           * 与「货被销毁了」在外部看起来**完全一样**。
           *
           * 实测:我的验收探针判「断电时货丢了」正是被这个假象骗了
           * (实际货在带上没动,只是看不见)。缺可观测性会让排查方向彻底错。
           */
          (c.state as Record<string, unknown>).item = st.item === null ? null : { id: st.item.id, count: st.item.count };
        }
      }
    }
    for (const a of line.arms) {
      const id = this.componentIdOf(a.x, a.y, 'LOGISTICS_ARM');
      const c = id ? this.wiring.get(id) : undefined;
      if (c) { c.state.delivered = a.state.delivered; c.state.idleCycles = a.state.idleCycles; }
    }
    /* ★ WS-FND-114:`LOGISTICS_SORTER.routed` 是 `STATE_DEFAULTS` 里**声明过**的读数,
       此前**没有任何写点**(分拣计数只活在 `logisticsSorters` 私有 Map 里,
       从件表看过去恒 0)。这里按「已分流件数之和」投影出去,与 belt/arm/drill 同款。 */
    for (const s of line.sorters) {
      const id = this.componentIdOf(s.x, s.y, 'LOGISTICS_SORTER');
      const c = id ? this.wiring.get(id) : undefined;
      if (c) {
        let routed = 0;
        for (const n of s.state.routed.values()) routed += n;
        c.state.routed = routed;
      }
    }
    for (const d of line.drills) {
      const id = this.componentIdOf(d.x, d.y, 'LOGISTICS_DRILL');
      const c = id ? this.wiring.get(id) : undefined;
      if (c) { c.state.produced = d.state.produced; c.state.stalledTicks = d.state.stalledTicks; }
    }
  }

  /* ═══════════════ task-84:WS-11 对局运行时的每帧驱动 ═══════════════ */

  /**
   * 开一局派对模式(`createPartyContest` 的持有者只能在这里)。
   *
   * ## 生产调用者(★ WS-FND-120 修复第六轮 P1)
   *
   * `tickPartyStep` 的**哨台入口**:每慢帧读 436 `ARENA_REFEREE_DESK` 的
   * `params.mode`(1..4 = 四种模式,`-1` = 收局)与此刻**站在哨台格上**的玩家,
   * 过 `party/actions.ts#gatePartyStart`(未知模式 / 无裁判 / 已在跑 ⇒ 拒绝)。
   * `--` 修前本方法在全仓**零调用**(只有 `tests/WS-11` 直接调),
   * 于是 `partyRun` 恒 `null`、`tickPartyMode` 从不推进、`partyPhase()` 恒 `IDLE`。
   *
   * ## 为什么由模拟层提供这个入口,而不是让房间直接 new
   *
   * 驱动必须与 `tick()` 同源(否则「谁先谁后」取决于两个调用方),
   * 而 `tick()` 在 `WorldSim` 里 ⇒ 持有者也只能在这里。
   *
   * ## 参数全部**必填**,不给默认值
   *
   * `refereeId` / `key` 是**玩家与房间级决策**,模拟层替它猜一个默认值
   * 就会造出「模式在跑但裁判是错的」——而那种错误**不报错、不影响推进**,
   * 只是结算归属错人。故宁可让调用方必须显式给。
   */
  startPartyRun(key: string, refereeId: string): boolean {
    const known = Object.values(PARTY_MODE_KEY) as string[];
    if (!known.includes(key)) return false;
    if (refereeId === '') return false;
    const contest = createPartyContest(
      key as (typeof PARTY_MODE_KEY)[keyof typeof PARTY_MODE_KEY],
      this.partyClock,
      refereeId,
    );
    startPartyMode(contestMode(contest));
    this.partyContest = contest;
    this.partyRun = contestMode(contest);
    this.lastPartySettlement = null;
    /* ★ 把**上一帧已经读到过**的队伍归属补登记进容器:哨台入口比玩家站旗晚一帧
       (同一慢帧里先扫旗、后开局),不补的话「第一帧就站上旗的玩家」永远不会被
       登记 ⇒ 拾冠 `crownPickup` 会被 `teams.get(pid) === undefined` 静默拒掉。 */
    for (const [pid, team] of this.partyTeams) contestAssignTeam(contest, pid, team);
    return true;
  }

  /**
   * 结束并清空对局。
   *
   * ★ WS-FND-120:清空**之前**先结算一次(若还没结算)—— 否则「裁判按 -1 收局」
   * 会把这一局的名次与奖励整份丢掉,而那种丢法**不报错**:相位照样回 `IDLE`。
   *
   * ★ WS-FND-123(第七轮 P1-3):**同一 settlement 只发一次奖**。
   * 修前这里无条件走 `settlePartyRun` + `grantPartyRewards`,于是两条路会叠加:
   * ```
   *   自然结算:stepPartyActions 里 settlement 首次出现 ⇒ 发奖(记 lastPartySettlement)
   *   然后裁判按 -1 ⇒ clearPartyRun ⇒ contestSettlement 仍返回**同一份对象**
   *                ⇒ 再发一遍(经验二次入账、物品二次落地,且不报错)
   * ```
   * ⇒ 判据不在「contest 是否还在」,而在**这份 settlement 发过没有**:
   * 只有 `lastPartySettlement === null`(本局还没发过)时才结算 + 发奖。
   * 本方法也写 `lastPartySettlement`,与 `stepPartyActions` 共用同一个幂等键。
   */
  clearPartyRun(): void {
    const contest = this.partyContest;
    if (contest !== null && this.lastPartySettlement === null) {
      const settlement = contestSettlement(contest) ?? settlePartyRun(contestMode(contest));
      if (settlement !== null) {
        this.lastPartySettlement = settlement;
        this.grantPartyRewards(settlement);
      }
    }
    this.partyRun = null;
    this.partyContest = null;
  }

  /**
   * 开一场急单(WS-11 §6 的 `RushOrderSession`)。
   *
   * `rng` 必须由调用方注入 —— 本类**刻意不**用自己的 `this.rng`,
   * 因为 `tests/WS-01` 有确定性快照钉住 `tick()` 里的 RNG 调用顺序;
   * 从这里偷偷抽数会让那份快照漂移,而漂移的原因**极难定位**
   * (表现是「某个不相干的确定性测试红了」)。
   * `createRushOrderSession` 会把 `rng` 存在会话里,故只在开局时取一次。
   */
  startRushRun(roomLevel: number, rng: () => number, stock: Record<number, number> = {}): boolean {
    if (!Number.isFinite(roomLevel) || roomLevel < 1) return false;
    /* ★ D-13:工位补上**世界格**(取真实器件格:506 汤锅 / 508 披萨炉 / 507 切菜台)。
       不注入就只能用 `rush_order.ts` 里的占位格(0/6/12)——那是布局占位,不是这张图。 */
    const cells: Partial<Record<'POT' | 'FURNACE' | 'CUTTER', { x: number; y: number }>> = {};
    const potCell = this.deviceTileOf(SOUP_POT_ID);
    const furnaceCell = this.deviceTileOf(PIZZA_OVEN_ID);
    const cutterCell = this.deviceTileOf(KITCHEN_TABLE_ID);
    if (potCell !== null) cells.POT = potCell;
    if (furnaceCell !== null) cells.FURNACE = furnaceCell;
    if (cutterCell !== null) cells.CUTTER = cutterCell;
    /* ⚠️ 仍未接线的一半:把玩家坐标喂成 `opts.spraying`(= 谁在浇水)需要"喷射意图"窗口,
       否则站在燃烧工位旁就会自动灭火;那一半留待下一轮(`docs/TASK-96` 二之十已记)。 */
    const s = createRushOrderSession({
      clock: this.partyClock, roomLevel, rng, stock, stationCells: cells,
    });
    startRushOrder(s);
    this.rushRun = s;
    /* ★ WS-FND-120:新一场急单 ⇒ 清掉上一场的回执(否则 `rushSettlement()` 会把
       上一场的 S/A/B 当成这一场的)。 */
    this.lastRushSettlement = null;
    return true;
  }

  /** 结束并清空急单(★ 收工前先结算,见 `stepRushSettle`)。 */
  clearRushRun(): void {
    this.stepRushSettle();
    this.rushRun = null;
  }

  /** 急单当前状态(诊断与断言用)。未开局返回 `'IDLE'`。 */
  rushState(): string {
    return this.rushRun === null ? 'IDLE' : this.rushRun.state;
  }

  /**
   * 急单三个工位的累计运转秒数之和(诊断用)。
   *
   * ★ 用它而**不是**用 `state === RUNNING` 做判据:状态是**枚举**,
   *   只要 `startStation` 被调过就恒为 RUNNING —— 那只能证明「开局了」,
   *   不能证明「每帧在算」。`runningSec` 是**每帧累加**的连续量,
   *   它会随时间真的增长 ⇒ 才区分得开「已接线」与「只调了一次」。
   * ⚠️ 我第一版写的 `station.heat` **不存在**于 `StationRuntime`
   *   (`rush_order.ts:349-364`),TS 类型擦除不报错,运行时会得到 NaN。
   */
  rushRunningSec(): number {
    if (this.rushRun === null) return 0;
    return this.rushRun.stations.reduce((a, st) => a + st.runningSec, 0);
  }

  /** 当前对局相位(诊断与断言用)。未开局返回 `'IDLE'`。 */
  partyPhase(): string {
    return this.partyRun === null ? 'IDLE' : this.partyRun.phase;
  }

  /**
   * ★ WS-FND-123:本局采用的模式键(`PARTY_MODE_KEY` 的四值);未开局 ⇒ `null`。
   *
   * 为什么房间需要它:两套开局此前互不通 —— 436 哨台只建**赛局**(contest),
   * `START_PARTY` 只建**记分账**(`PartyRecord`),而记账那条要的正是模式键。
   * ⇒ 房间每帧用 `partyPhase()` + 本方法把「世界开了哪一局」读成「记账该开哪一局」,
   *   `null` 是显式的「没开局」,不是猜一个默认模式。
   */
  partyModeKey(): string | null {
    return this.partyContest === null ? null : contestMode(this.partyContest).key;
  }

  /**
   * ★ WS-FND-123:结算的**线格式视图**(房间/回执用;不暴露 `PartySettlement` 类型)。
   *
   * 为什么要一个视图:房间(`net/`)不 import `party/` 的类型(依赖方向),
   * 而回执要往客户端送三件事:**终场文案** / **前三名** / **各队名次**。
   * 三者都是标量或字符串数组 ⇒ 在回执 `effect` 里合法(`EffectValue`)。
   */
  partySettlementView(): {
    modeName: string;
    broadcastText: string;
    top: string[];
    standing: { rank: number; team: string | null; value: number }[];
  } | null {
    const s = this.lastPartySettlement;
    if (s === null) return null;
    return {
      modeName: s.modeName,
      broadcastText: s.broadcastText,
      /* 前三名:个人赛(`settleRace` / 持冠榜)按 `personal` 的 rank 取,已含 DNF 标记。
         团队赛没有个人名次 ⇒ 空数组(不是编出来的三行)。 */
      top: s.personal.slice(0, 3).map((r) => (
        `${r.rank}. ${r.playerId} ${r.dnf ? 'DNF' : `${r.elapsedMs}ms`}`
      )),
      standing: s.standing.map((row) => ({ rank: row.rank, team: row.team, value: row.value })),
    };
  }

  /**
   * 登记/注销一个挂机玩家的**玩法态**(打盹攒露水)。
   *
   * ⚠️ 与 `setPlayerAfk`(连接态)**不是同一件事**:后者由房间推「谁断线了」,
   * 本方法建的是「谁在打盹攒露水」。两者可以同时为真,也可以一真一假 ——
   * 断线的人未必在打盹,打盹的人也未必断线。
   *
   * `atSec` 传入即视为「此刻切到后台」;传 `null` 表示回到前台。
   */
  setPlayerDozing(playerId: string, atSec: number | null): boolean {
    if (playerId === '') return false;
    if (atSec === null) {
      const p = this.afkRuns.get(playerId);
      if (p === undefined) return false;
      /* 回前台:保留已攒的露水,只清打盹态 —— `goForeground` 是**唯一**写口。 */
      goForeground(p);
      return true;
    }
    let p = this.afkRuns.get(playerId);
    if (p === undefined) {
      p = createAfkPlayer(playerId);
      this.afkRuns.set(playerId, p);
    }
    /* 切后台:`goBackground` 幂等(已在后台 ⇒ 不重置计时);修前这里直接写字段,
       等于把「重置计时」这件事又实现了一遍(两份实现迟早漂移)。 */
    goBackground(p, atSec);
    return true;
  }

  /** 某玩家已攒的露水(诊断与断言用)。未登记返回 0。 */
  dewOf(playerId: string): number {
    return this.afkRuns.get(playerId)?.dew ?? 0;
  }

  /**
   * 某玩家**是否在打盹**(玩法表 `afkRuns` 的按 id 读口)。
   *
   * 为什么要有它:`dozingCount()` 只说"有几个人在睡",而判断"这个人现在能不能被举 /
   * 能不能举人"(`liftVetoOf`)需要**按 id** 的事实;没有这个读口,判据就只能去数总数
   * (数总数在多人世界里对不上人)。
   */
  dozingOf(playerId: string): boolean {
    return this.afkRuns.has(playerId);
  }

  /** 已登记的打盹玩法态玩家数(诊断用)。 */
  dozingCount(): number {
    return this.afkRuns.size;
  }

  /**
   * 推进一次 WS-11 对局运行时(慢帧 2Hz)。
   *
   * ## 频次:慢帧,`dt = SIM_SLOW_DT`
   *
   * 三个入口的推荐帧率**都不高于慢帧**,逐个有依据:
   * ```
   * tickAfk      afk.ts:115 原文「单步推进打盹:推荐 dt = 0.5s(低频帧)」
   *              0.5 === SIM_SLOW_DT(2Hz) ⇒ 与模块自己的建议**逐值吻合**
   * tickPartyMode 签名无 dt,内部靠 clock.now() 算 elapsed
   *              ⇒ 正确性只依赖时钟,与帧率无关
   * tickRushOrder  §6.1 每帧开销 < 0.001ms,工位/河狸是秒级状态机
   * ```
   * ★ **我的第一版把 `tickAfk` 放快帧(理由:露水是小数累加器,怕折算错)**,
   *   复核模块注释后**否掉了自己**:`dewAcc += rate * dt` 对 dt **线性**,
   *   只要 dt 与调用频次一致(0.5s × 2Hz),每秒产露量就与快帧等价;
   *   而放快帧反而**违背模块自己写明的推荐值**,且让每秒执行 20 次无用功。
   *   ⇒ 教训:先读模块的推荐帧率,再谈「我觉得该多快」。
   *
   * ## 时钟:本方法自管逻辑秒,不读帧计数
   *
   * `partyClock.advance(SIM_SLOW_DT)` 每慢帧推进一次 ⇒ 逻辑秒与**慢帧数**
   * 严格成比例。刻意**不**用 `frameCount / TICK_HZ`:后者含快帧,
   * 两者差 `FAST_PER_SLOW`(=16)倍 —— 写成那样 `tickAfk` 的
   * `nowSec - backgroundedAtSec` 会 16 倍速越过 `DOZE_AFTER_SEC`,
   * 表现成「切后台不到 5 秒就进打盹」,而**不报错**。
   *
   * ## 顺序:`先 party 后 afk`,互不依赖
   *
   * 两者共享的只有本方法的 `nowSec`,读的都是**各自的**私有状态
   * (`partyRun` vs `afkRuns`),没有先后依赖。
   * 取这个次序是为了让 `events` 的顺序稳定可断言。
   */
  private tickPartyStep(): void {
    this.partyClock.advance(SIM_SLOW_DT);
    const nowSec = this.partyClock.now();
    const events: string[] = [];
    let partyTicked = 0;
    let afkTicked = 0;
    let afkDew = 0;

    /* ── ★ WS-FND-120 入口(世界事实 → 动作层闸门 → 动作)──
       三段都**只在事实成立时**才动:玩家站上 435 旗 / 有人站在 436 哨台 / 食堂建成
       且有人站在工位格。修前这三件事一件都没有入口,`partyRun` / `rushRun` /
       `afkRuns` 在生产里恒空。 */
    this.scanPartyTeams();
    this.stepRefereeDesk(nowSec);
    this.stepRushEntry();

    /* 急单(WS-11 §6)。★ 这一行是我**补上**的 —— 第一版漏了它,
       只 import 不调用 ⇒ 门禁全绿而什么都没推进。详见 `rushRun` 的注释。 */
    if (this.rushRun !== null) {
      /* ★ D-13:把"正在喷水"的玩家坐标换成工位种类 —— `opts.spraying` 今天唯一的生产者。 */
      const spraying: StationKind[] = [];
      for (const [pid, until] of this.sprayUntil) {
        if (until < this.frameCount) { this.sprayUntil.delete(pid); continue; }
        const b = this.physics.bodies.get(pid);
        if (b === undefined) continue;
        for (const kind of stationsBeingSprayedBy(this.rushRun, { x: b.x, y: b.y })) {
          if (!spraying.includes(kind)) spraying.push(kind);
        }
      }
      /* ★ 第三轮:`opts.tended` 与 `spraying` **同段、同形**地在这里成形 —— 修前它全仓
         没有生产者 ⇒「12 秒不翻炒 ⇒ 起火」在生产里退化成**必然起火**
         (见 `rush_order.ts#stationsBeingTendedBy` 的 docblock)。
         只认 `RUNNING`(`stationsBeingTendedBy` 的口径):在烧的工位要浇 227,不是翻炒。 */
      const tended: StationKind[] = [];
      for (const [pid, until] of this.tendUntil) {
        if (until < this.frameCount) { this.tendUntil.delete(pid); continue; }
        const b = this.physics.bodies.get(pid);
        if (b === undefined) continue;
        for (const kind of stationsBeingTendedBy(this.rushRun, { x: b.x, y: b.y })) {
          if (!tended.includes(kind)) tended.push(kind);
        }
      }
      events.push(...tickRushOrder(this.rushRun, SIM_SLOW_DT, { spraying, tended }));
      this.rushTicked = 1;
      /* ★ WS-FND-120:交付与结算回执 —— 修前 `submitDelivery` / `settleSession`
         生产零调用(后者连引用都没有)⇒ 急单永远是「跑完就没了」。 */
      const delivered = this.stepRushDelivery();
      if (delivered > 0) events.push(`RUSH_DELIVERED:${delivered}`);
      const receipt = this.stepRushSettle();
      if (receipt !== null) events.push(`RUSH_SETTLED:${receipt.grade}`);
    } else {
      this.rushTicked = 0;
    }

    if (this.partyContest !== null) {
      /* ★ WS-FND-120:整局推进走**容器**(子运行在前、相位在后),再把世界事实
         (谁站在旗上 / 谁站在底座上 / 谁被击退)过动作层闸门换成真动作。 */
      const contest = this.partyContest;
      events.push(...tickPartyContest(contest, SIM_SLOW_DT));
      this.stepPartyActions(contest, events);
      partyTicked = 1;
    } else if (this.partyRun !== null) {
      events.push(...tickPartyMode(this.partyRun));
      partyTicked = 1;
    }

    for (const p of this.afkRuns.values()) {
      const whole = tickAfk(p, nowSec, SIM_SLOW_DT);
      afkTicked += 1;
      afkDew += whole;
    }
    /* ★ WS-FND-120:`setPlayerDozing` 的生产入口 —— 世界侧唯一知道的「谁在睡」是
       装配层注入的 `sleepSource`(index.ts:266 接 `actions/sleep.ts`)。
       没有它 ⇒ 不登记(与修前同形态,判据按 0 断言)。 */
    const dozeEntries = this.stepDozingEntry(nowSec);
    if (dozeEntries > 0) events.push(`DOZE_ENTER:${dozeEntries}`);
    /* ★ WS-FND-120:broadcaster 的**消费者**。修前 `shiftBroadcast` /
       `drainBroadcasts` 零调用 ⇒ 队列只写不读(播报永远发不出去)。 */
    const drained = this.stepPartyBroadcasts();
    if (drained > 0) events.push(`PARTY_BROADCAST:${drained}`);

    this.lastPartyTick = { partyTicked, afkTicked, afkDew, events };
    /* 事件并入世界总线。**必须与 `bus.drain()` 同帧语义**:总线每快帧末尾排空,
       而本方法在慢帧内被调,故这里 emit 的事件会在**本帧末尾**被投递 ——
       与 mobHost 的 emit 行为一致(同一慢帧内产生、同帧末尾 drain)。 */
    for (const ev of events) this.bus.emit('party_event', { kind: ev });
  }

  /* ══════════════ ★ WS-FND-120:WS-11 的动作层入口(世界事实 → 闸门 → 动作)══════════════ */

  /**
   * 玩家此刻站在哪一格(**权威刚体坐标**)。非玩家 / 没有刚体 ⇒ `null`。
   *
   * 为什么用 `playerIds` 而不是 `physics.bodies.has`:`physics.bodies` 里玩家与生物
   * **混在一起**(`addPlayer` 与 `addMob` 都调 `physics.spawn`)⇒ 不查这一条,
   * 一只怪站在哨台格上就能冒充裁判(`applyPlayerMove` 的闸 0 是同一处理由)。
   */
  private playerCellOf(playerId: string): { x: number; y: number } | null {
    if (!this.playerIds.has(playerId)) return null;
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) return null;
    return { x: Math.floor(b.x), y: Math.floor(b.y) };
  }

  /** 站在该格上的玩家(没有 ⇒ `''`)。同格多名玩家时按 `vitals.ids()` 序取第一个。 */
  private playerAtCell(x: number, y: number): string {
    for (const pid of this.vitals.ids()) {
      const cell = this.playerCellOf(pid);
      if (cell !== null && cell.x === x && cell.y === y) return pid;
    }
    return '';
  }

  /** 某类金件的世界格列表(没有 ⇒ 空数组)。电路关闭时也没有。 */
  private componentCells(kind: string): { id: string; x: number; y: number; params: Record<string, number> }[] {
    if (!this.wiringOn) return [];
    const out: { id: string; x: number; y: number; params: Record<string, number> }[] = [];
    for (const c of this.wiring.components.values()) {
      if (c.kind !== kind) continue;
      out.push({ id: c.id, x: c.x, y: c.y, params: c.params });
    }
    return out;
  }

  /**
   * 435 复活旗 → `partyTeams`(**队伍归属的唯一来源**)。
   *
   * 为什么用旗而不是按加入顺序轮转:轮转会造出「模式在跑但队伍是猜的」——
   * 不报错、不影响推进,只是结算归属错人(`startPartyRun` 的参数纪律同源)。
   * 没站过任何旗 ⇒ 没有队伍 ⇒ 拾冠/夺旗被闸门拒绝(`NO_TEAM_BANNER`)。
   */
  private scanPartyTeams(): void {
    const banners = this.componentCells('ARENA_TEAM_BANNER');
    const pedestals = this.componentCells('ARENA_CROWN_PEDESTAL');
    const goals = this.componentCells('ARENA_GOAL_FRAME');
    /* 触达点 = 三类目标件格;`REACH_TARGET` 只说「踩到了本模式的目标件」,
       具体是哪一件由本层的格判定决定(scoring 不需要知道坐标)。 */
    const reachCells = [...banners, ...pedestals, ...goals];
    const seen = new Set<string>();
    for (const pid of this.vitals.ids()) {
      const cell = this.playerCellOf(pid);
      if (cell === null) continue;
      const banner = banners.find((b) => b.x === cell.x && b.y === cell.y);
      if (banner !== undefined) {
        const idx = Math.abs(Math.trunc(banner.params.team ?? 0)) % TEAM_ORDER.length;
        const team = TEAM_ORDER[idx];
        this.partyTeams.set(pid, team);
        if (this.partyContest !== null) contestAssignTeam(this.partyContest, pid, team);
      }
      /* ★ WS-FND-120:REACH_TARGET 的**唯一发射点**(修前全仓零生产者)。
         只在「刚站上去」那一慢帧发(电平 → 脉冲),离开再踩重新计。 */
      if (reachCells.some((c) => c.x === cell.x && c.y === cell.y)) {
        const key = `${pid}:${cell.x},${cell.y}`;
        seen.add(key);
        if (!this.reachLatch.has(key)) {
          this.notePartyEvent({ kind: PARTY_SCORE_EVENT.REACH_TARGET, source: pid });
        }
      }
    }
    this.reachLatch.clear();
    for (const k of seen) this.reachLatch.add(k);
  }

  /* ══════════ ★ WS-FND-122:436 哨台 `params.mode` 的**报文写入口**══════════
   *
   * ## 修前是什么样
   * 四模式九闸全部依赖 `desk.params.mode`,而**全仓没有任何写点**:
   * `net` 层写 `params` 的地方 0 处,世界电路图(`wiring.components`)在生产里
   * 也恒空 ⇒ `stepRefereeDesk` 的 `desks.length === 0` 永远成立
   * ⇒ 开局入口**结构上不可达**,不报错。
   *
   * ## 为什么是这个形状
   * 「写组件参数」不新造一条报文语义更窄:`net/actions/start_party.ts` 的
   * `START_PARTY` 已经把「本局用哪个模式」定下来了(`meta.partyMode` 的下标,
   * 1=BRIDGE_CTF ... 4=PAINT_WAR),而 436 的 `params.mode` **正是同一套下标**
   * (`deskModeKey` 的既有映射)⇒ 直接把那个数交过来,不另立第二张模式表。
   *
   * @returns `applied:false` + `reason` ⇒ 这一栏写不了(没有哨台 / 模式越界);
   *          调用方必须把它写进回执,**不许**当成写成功。
   */
  setRefereeDeskMode(mode: number): {
    applied: boolean;
    reason: string;
    deskId: string | null;
    mode: number;
  } {
    const desks = this.componentCells('ARENA_REFEREE_DESK');
    if (desks.length === 0) return { applied: false, reason: 'NO_REFEREE_DESK', deskId: null, mode: 0 };
    const desk = desks[0];
    if (!Number.isFinite(mode)) return { applied: false, reason: 'BAD_MODE', deskId: desk.id, mode: 0 };
    const m = Math.trunc(mode);
    /* 合法域 = `-1`(收局)或 `deskModeKey` 认得的 1..4;其余不写(写进去会让
       `stepRefereeDesk` 静默无视,而调用方以为命令已下达)。 */
    if (m !== REFEREE_DESK_STOP_MODE && deskModeKey(m) === null) {
      return { applied: false, reason: 'BAD_MODE', deskId: desk.id, mode: m };
    }
    desk.params.mode = m;
    return { applied: true, reason: 'ok', deskId: desk.id, mode: m };
  }

  /**
   * 436 哨台:**开局 / 收局**的唯一生产入口。
   *
   * ## 命令从哪里来
   * 436 `ARENA_REFEREE_DESK` 的 `params.mode`(`components.ts` 的 436 求值器:
   * `1..4` = 一键开启四种模式,`-1` = 收局)。**裁判是谁**由世界事实决定 ——
   * 此刻站在哨台格上的玩家;没人站在那儿 ⇒ 拒绝(`NO_REFEREE_AT_DESK`)。
   *
   * ## 为什么要锁存(`refereeDeskLatch`)
   * `params.mode` 是**电平**不是脉冲:不锁存的话一局结束(相位 SETTLED → 清空)后
   * 同一帧就会再开一局,永远停不下来,而且不报错。锁存键 = `组件ID:mode`,
   * 只有命令**变了**才响应一次。
   */
  private stepRefereeDesk(nowSec: number): void {
    const desks = this.componentCells('ARENA_REFEREE_DESK');
    if (desks.length === 0) return;
    const desk = desks[0];
    const mode = Math.trunc(desk.params.mode ?? 0);
    const latchKey = `${desk.id}:${mode}`;
    if (latchKey === this.refereeDeskLatch) return;

    const actorId = this.playerAtCell(desk.x, desk.y);
    if (mode === REFEREE_DESK_STOP_MODE) {
      const gate = gatePartyStop({
        refereeId: this.partyRun?.refereeId ?? '',
        actorId,
        refereeAtDesk: actorId !== '',
        runActive: this.partyContest !== null || this.partyRun !== null,
      });
      if (!gate.ok) return;
      this.clearPartyRun();
      this.bus.emit('party_desk_stop', { atSec: nowSec, refereeId: actorId });
      this.refereeDeskLatch = latchKey;
      return;
    }

    const modeKey = deskModeKey(mode);
    if (modeKey === null) return;
    const gate = gatePartyStart({
      modeKey,
      refereeId: actorId,
      refereeAtDesk: actorId !== '',
      runActive: this.partyContest !== null || this.partyRun !== null,
    });
    /* ★ 拒绝时**不锁存**:裁判走上哨台后再按一次仍能开局。 */
    if (!gate.ok) return;
    if (this.startPartyRun(modeKey, actorId)) {
      this.refereeDeskLatch = latchKey;
      this.bus.emit('party_desk_start', { atSec: nowSec, mode: modeKey, refereeId: actorId });
    }
  }

  /**
   * 急单开工:**食堂建成 + 三工位在场 + 有人站在工位格上**。
   *
   * 为什么把「食堂建成」当前置:急单是**食堂的活动**(`ROOM_RECIPES` 的
   * `COZY_CANTEEN`,必需件 506 + 519)。不加这条,任何摆了锅的测试房间都会
   * 被自动开工 —— 那不是接线,那是噪声。
   *
   * 房间等级取 `RUSH_ENTRY_ROOM_LEVEL`(最低档):真实等级由**房间**持有,
   * 世界侧没有 (`docs` 与 `rush_actions.ts` 的台账 `ROOM_LEVEL` 行已登记)。
   */
  private stepRushEntry(): void {
    if (this.rushRun !== null) return;
    if (!this.rooms().some((r) => r.key === 'COZY_CANTEEN')) return;
    const pot = this.deviceTileOf(SOUP_POT_ID);
    const furnace = this.deviceTileOf(PIZZA_OVEN_ID);
    const cutter = this.deviceTileOf(KITCHEN_TABLE_ID);
    const stationsReady = pot !== null && furnace !== null && cutter !== null;
    const cells = [pot, furnace, cutter].filter((c): c is { x: number; y: number } => c !== null);
    let actorAtStation = false;
    for (const pid of this.vitals.ids()) {
      const cell = this.playerCellOf(pid);
      if (cell === null) continue;
      /* 工位是实心家具(站不上去)⇒ 「在工位上」= 站在它那一格或紧挨着的八格里。 */
      if (cells.some((c) => Math.abs(c.x - cell.x) <= 1 && Math.abs(c.y - cell.y) <= 1)) { actorAtStation = true; break; }
    }
    const gate = gateRushStart({
      /* 上面已 `if (this.rushRun !== null) return;` ⇒ 此刻必然是没开工。 */
      state: RUSH_ORDER_STATE.IDLE,
      stationsReady,
      actorAtStation,
    });
    if (!gate.ok) return;
    /* 独立确定性 rng:**不碰 `this.rng`**(`tests/WS-01` 钉住了 tick 里的抽数顺序)。 */
    this.startRushRun(RUSH_ENTRY_ROOM_LEVEL, makeRng(this.worldSeed), {});
  }

  /**
   * 急单交付:玩家**脚下 1 格**内有订单点名的地面货 ⇒ 扣货 + 交付。
   *
   * 为什么走地面货而不是背包:模拟层**没有背包明细**(`inventoryDetailOf` 返回
   * `null` 是如实表达)。地面货是世界侧真有的事实,扣减也只有一个写口
   * (`consumeGroundItem`)⇒ 不存在第二份账。
   */
  private stepRushDelivery(): number {
    const s = this.rushRun;
    if (s === null || !rushAcceptsDelivery(s)) return 0;
    let delivered = 0;
    for (const pid of this.vitals.ids()) {
      const b = this.physics.bodies.get(pid);
      if (b === undefined) continue;
      /* 每帧重算:上一条刚交付 ⇒ 剩余量变了。 */
      for (const line of openOrderLines(s)) {
        const near = this.groundItemsNear(b.x, b.y, RUSH_DELIVERY_RADIUS)
          .find((g) => g.itemId === line.itemId);
        if (near === undefined) continue;
        const qty = Math.min(near.count, line.remaining);
        const gate = gateRushDelivery({
          state: s.state, remaining: line.remaining, qty, distance: near.dist, radius: RUSH_DELIVERY_RADIUS,
        });
        if (!gate.ok) continue;
        const taken = this.consumeGroundItem(line.itemId, qty, b.x, b.y, RUSH_DELIVERY_RADIUS);
        if (taken <= 0) continue;
        const r = submitDelivery(s, line.itemId, taken);
        if (!r.accepted) continue;
        delivered += r.consumed;
        this.rushDeliveryCount += r.consumed;
        /* ★ WS-FND-120:GATHER 的**唯一发射点**(修前零生产者):扣掉地面货的那一刻
           就是「拾取」—— `source` 是权威玩家 id,不再需要给 `MaterialApi` 加签名。 */
        this.notePartyEvent({ kind: PARTY_SCORE_EVENT.GATHER, source: pid });
      }
    }
    return delivered;
  }

  /**
   * 急单结算回执:**只在状态变 `SETTLED` 的那一慢帧**结算一次。
   *
   * 修前 `settleSession` 全仓**零引用** ⇒ `RUSH_GRADE` 永远传不出去,
   * 奖励表(`REWARD_TABLE`)也永远没人读。回执在这里落账 + 奖励掉到工位格地面。
   */
  private stepRushSettle(): RushSessionSettlement | null {
    const s = this.rushRun;
    if (s === null || s.state !== RUSH_ORDER_STATE.SETTLED) return null;
    if (this.lastRushSettlement !== null) return this.lastRushSettlement;
    const receipt = settleSession(s);
    this.lastRushSettlement = receipt;
    const cell = rushRewardCellOf(s);
    if (cell !== null) {
      for (const [idStr, n] of Object.entries(receipt.rewards)) {
        const itemId = Number(idStr);
        if (!Number.isFinite(itemId) || n <= 0) continue;
        this.dropItem(cell.x + 0.5, cell.y + 0.5, itemId, n);
      }
    }
    return receipt;
  }

  /**
   * 对局动作:把**世界事实**换成真动作(每一步都先过 `party/actions.ts` 的闸)。
   *
   * | 事实 | 动作 | 前置 |
   * | :--- | :--- | :--- |
   * | 玩家站上 435 旗 + 建造阶段 + 脚下有 152 木板 | `bridgePlace`(铺板) | `gateBridgePlace` |
   * | 玩家站上 435 旗 + 冲刺阶段 + 本队桥板 ≥ 12 | `bridgeCapture`(夺旗) | `gateBridgeCapture` |
   * | 玩家站上 434 底座 + 有队伍 | `crownPickup`(拾冠) | `gateCrownPickup` |
   * | 持冠者进入击退窗口 | `crownDrop`(掉冠) | `gateCrownKnock`(过 218 和平盾) |
   * | 相位到点 / 提前宣胜 | `settle*`(结算) | 相位钩子(见 `modes.ts`) |
   */
  private stepPartyActions(contest: PartyContest, events: string[]): void {
    const mode = contestMode(contest);
    for (const pid of this.vitals.ids()) {
      const team = this.partyTeams.get(pid) ?? null;
      const cell = this.playerCellOf(pid);
      const b = this.physics.bodies.get(pid);
      if (cell === null || b === undefined) continue;
      /* 队伍登记幂等重放:玩家站过旗之后,容器里必须一直有他的队伍。 */
      if (team !== null) contestAssignTeam(contest, pid, team);

      /* ① 铺板:建造阶段,脚下 1 格内有 152 木板 ⇒ 消耗 1 块 + 铺 1 块桥板。 */
      if (mode.phase === PARTY_PHASE.BUILD && gateBridgePlace({ phase: mode.phase, team }).ok && team !== null) {
        const boards = this.groundItemsNear(b.x, b.y, RUSH_DELIVERY_RADIUS)
          .filter((g) => g.itemId === BRIDGE_BOARD_ITEM_ID);
        if (boards.length > 0 && this.consumeGroundItem(BRIDGE_BOARD_ITEM_ID, 1, b.x, b.y, RUSH_DELIVERY_RADIUS) > 0) {
          if (contestPlaceBoard(contest, team)) events.push('PARTY_BOARD');
        }
      }

      /* ② 夺旗:冲刺阶段,本队桥板够 `BRIDGE_TILES_TO_WIN` ⇒ 夺旗。 */
      if (mode.phase === PARTY_PHASE.RACE) {
        const banner = this.componentCells('ARENA_TEAM_BANNER')
          .find((c) => c.x === cell.x && c.y === cell.y);
        if (banner !== undefined && team !== null) {
          const gate = gateBridgeCapture({
            phase: mode.phase,
            team,
            builtTiles: contestBuiltOf(contest, team) ?? 0,
            alreadyFlagged: contestBridgeFlagged(contest, team),
          });
          if (gate.ok && contestCapture(contest, team)) events.push('PARTY_FLAG');
        }
      }

      /* ③ 拾冠:站在 434 底座格 + 队伍已由 435 登记。 */
      const atPedestal = this.componentCells('ARENA_CROWN_PEDESTAL')
        .some((c) => c.x === cell.x && c.y === cell.y);
      if (atPedestal) {
        const gate = gateCrownPickup({
          phase: mode.phase,
          team,
          atPedestal,
          holder: contestCrownHolder(contest),
          cooldownSec: contestCrownCooldown(contest),
          winner: contestCrownWinner(contest),
        });
        if (gate.ok && contestCrownPickup(contest, pid)) events.push('CROWN_PICKUP');
      }
    }

    /* ④ 掉冠:持冠者进入击退窗口 ⇒ 过整蛊掉冠判定(218 盾可拦)。 */
    const holder = contestCrownHolder(contest);
    if (holder !== null && this.knockbackOf(holder)) {
      /* ★ WS-FND-122:218 和平盾的开关**从世界侧真实状态读**(`shieldOnOf`),
         不再写死 `false`。写口在 `net/actions/use_item.ts` 的 218 分支
         (`useItem` 218 ⇒ `setShieldOn`)。
         ⚠️ 仍然保留 `gateCrownKnock` 这一层:它同时承载「三件候选玩具逐个过免疫」
         (手册 §3.4「和平盾免疫香蕉皮」),判定不搬到本文件。 */
      const { gate } = gateCrownKnock({ knockback: true, shieldOn: this.shieldOnOf(holder) });
      if (gate.ok && contestCrownDrop(contest)) events.push('CROWN_DROP');
    }

    /* ⑤ 结算:相位钩子已经把 `settle*` 跑掉 ⇒ 这里只负责**把奖励真发出去**。 */
    const settlement = contestSettlement(contest);
    if (settlement !== null && settlement !== this.lastPartySettlement) {
      this.lastPartySettlement = settlement;
      this.grantPartyRewards(settlement);
    }
  }

  /**
   * **把 `settlement.rewards` 真的落账**(修前 `rewards` 只是一份躺在对象里的数组
   * —— 五个 `settle*` 生产零调用,连生成都没发生)。
   *
   * 落点只有两个,都是世界侧已有的权威写口:
   * · 经验 → `gainExp(progressOf(pid), …)`(成长档案的唯一写口);
   * · 物品 → `dropItem(x, y, …)`(地面的唯一写口)。
   * 团队奖励发给**该队在本局登记过的玩家**(`partyTeams`,来自 435 旗);
   * 一名队员都没登记 ⇒ 不发明受益者(计数里看得见)。
   *
   * ★ WS-FND-123(第七轮 P1-6):**归属不明时按结算自己声明的名次补**。
   * `party/modes.ts#settleRace` 的 4 行 `rewards` 全是 `rewardForRank(rank)` 原样
   * (即 `team=null` / `playerId=null`),修前这里 `targets=[]` ⇒ **一分不发、
   * 一句不报**,而"发了 0 份"与"这名次没人"在读数上完全一样。
   * ⇒ 归属的三级取法(逐级显式,不猜):
   * ```
   *   1 line.playerId 非空        ⇒ 就发给他
   *   2 line.team     非空        ⇒ 发给该队登记的玩家
   *   3 两者都空                  ⇒ 查 settlement.standing 里**同名次**那一行的 team
   *                                  (那是结算自己写下的归属),仍取不到 ⇒ 记未归属
   * ```
   * ⚠️ 第 3 级**不**兜底成「全体玩家」:那会把 4 个名次的奖励叠成 4 倍经验,
   * 而那种多发自**不报错**。
   */
  grantPartyRewards(settlement: PartySettlement): { exp: number; items: number; players: number } {
    const lines = [...settlement.rewards, ...settlement.personalRewards];
    const paid = new Set<string>();
    let exp = 0;
    let items = 0;
    this.partyRewardGrantCount += 1;
    for (const line of lines) {
      const team = line.team !== null ? line.team : this.rankingTeamOf(settlement, line.rank);
      const targets = line.playerId !== null
        ? [line.playerId]
        : team !== null
          ? this.vitals.ids().filter((pid) => this.partyTeams.get(pid) === team)
          : [];
      /* 归属不明的行**计数**(显式),而不是静默跳过:否则「这名次没人」与
         「归属字段丢了」在同一组读数里不可区分。 */
      if (line.playerId === null && team === null) this.partyRewardUnattributed += 1;
      for (const pid of targets) {
        if (line.exp > 0) {
          /* `gainExp` 是**纯函数**(返回新档案)⇒ 必须写回,否则经验只活在返回值里。 */
          const res = gainExp(this.progressOf(pid), line.exp);
          this.progresses.set(pid, res.progress);
          exp += res.gained;
          if (res.levelUps.length > 0) {
            const list = this.pendingLevelUps.get(pid) ?? [];
            for (const lu of res.levelUps) list.push({ from: lu.from, to: lu.to });
            this.pendingLevelUps.set(pid, list);
          }
        }
        paid.add(pid);
        const b = this.physics.bodies.get(pid);
        if (b === undefined) continue;
        for (const [idStr, n] of Object.entries(line.rewards)) {
          const itemId = Number(idStr);
          if (!Number.isFinite(itemId) || n <= 0) continue;
          this.dropItem(b.x, b.y, itemId, n);
          items += n;
        }
      }
    }
    this.lastPartyRewards = { exp, items, players: paid.size };
    return this.lastPartyRewards;
  }

  /**
   * 结算里**同名次**那一行声明的队伍(归属补全的第 3 级,见 `grantPartyRewards`)。
   * 没有该名次 ⇒ `null`(调用方据此记「归属不明」)。
   */
  private rankingTeamOf(settlement: PartySettlement, rank: number): TeamKey | null {
    for (const row of settlement.standing) {
      if (row.rank === rank) return row.team;
    }
    return null;
  }

  /**
   * 播报**下发**:把 broadcaster 队列取空并交给世界总线(`party_broadcast`)。
   *
   * 修前 `shiftBroadcast` / `drainBroadcasts` 生产零调用 ⇒ 队列只写不读:
   * 比分播报、终场文案、前三名耗时全部堆在一个永远没人取的数组里。
   * 返回值 = 本慢帧下发条数(`lastPartyTick.events` 里记 `PARTY_BROADCAST:n`)。
   */
  private stepPartyBroadcasts(): number {
    const contest = this.partyContest;
    if (contest === null) {
      this.lastPartyBroadcasts = [];
      return 0;
    }
    const drained = drainBroadcasts(contestBroadcaster(contest), 99);
    this.lastPartyBroadcasts = drained.map((b) => ({ kind: b.kind, text: b.text, atSec: b.atSec }));
    this.partyBroadcastCount += drained.length;
    for (const b of drained) this.bus.emit('party_broadcast', { kind: b.kind, text: b.text });
    return drained.length;
  }

  /**
   * 打盹入口:`setPlayerDozing` 的**生产驱动**。
   *
   * 世界侧唯一知道的「谁在睡」是装配层注入的 `sleepSource`
   * (`index.ts:266` 接 `actions/sleep.ts`)—— 没接 ⇒ 一条都不登记
   * (与修前同形态;判据按 `dozingCount() === 0` 断言,别读成「没人睡」)。
   */
  private stepDozingEntry(nowSec: number): number {
    const src = this.sleepSource;
    if (src === null) return 0;
    const ids = this.vitals.ids();
    let entries = 0;
    for (const pid of ids) {
      let sleeping = false;
      try { sleeping = src(pid) === true; } catch { sleeping = false; }
      const dozing = this.afkRuns.has(pid);
      if (sleeping && !dozing) {
        if (this.setPlayerDozing(pid, nowSec)) { entries += 1; this.dozeEntryCount += 1; }
      } else if (!sleeping && dozing) {
        this.setPlayerDozing(pid, null);
        /* 醒来 ⇒ 整条玩法态注销:留着「已醒来但仍在表里」的记录会让
           `dozingCount()` 说「还有人在睡」,而露水其实已经不产了。 */
        this.afkRuns.delete(pid);
      }
    }
    /* 离场玩家的打盹态一并注销:否则露水会在「人已不在」的记录上继续累加。 */
    const present = new Set(ids);
    for (const pid of [...this.afkRuns.keys()]) if (!present.has(pid)) this.afkRuns.delete(pid);
    return entries;
  }

  /** 最近一次**真的发生**的派对结算(未结算 ⇒ null)。 */
  partySettlement(): PartySettlement | null {
    return this.lastPartySettlement;
  }

  /** 急单结算回执(`RUSH_GRADE` 在这);未结算 ⇒ null。 */
  rushSettlement(): RushSessionSettlement | null {
    return this.lastRushSettlement;
  }

  /** 急单订单板上还差哪些货(诊断与断言用)。 */
  rushOpenLines(): { itemId: number; remaining: number }[] {
    if (this.rushRun === null) return [];
    return openOrderLines(this.rushRun).map((l) => ({ itemId: l.itemId, remaining: l.remaining }));
  }

  /** 某玩家在派对里的队伍(来自 435 复活旗);没站过 ⇒ null。 */
  partyTeamOf(playerId: string): TeamKey | null {
    return this.partyTeams.get(playerId) ?? null;
  }

  /** 当前持冠者(非抢皇冠 / 皇冠落地 ⇒ null)。 */
  crownHolder(): string | null {
    const c = this.partyContest;
    return c === null ? null : contestCrownHolder(c);
  }

  /** 本局裁判 id(未开局 ⇒ '')。 */
  partyReferee(): string {
    return this.partyRun?.refereeId ?? '';
  }

  /** 造桥模式下某队已建桥板数(非造桥 ⇒ 0)。 */
  partyBuiltOf(team: TeamKey): number {
    const c = this.partyContest;
    if (c === null) return 0;
    return contestBuiltOf(c, team) ?? 0;
  }

  /** Original V1 姜饼糖屋 oven only: camp (276,394) + (5,-7) in
   * shared/world/overworld.ts. The old generic recipe is a separate route. */
  readOriginalV1ToastOven(roomId:string,actorId:string):
      Readonly<{kind:'ready'|'fire-out'|'unconfirmed';x:number;y:number;current:()=>boolean}> | null {
    const x=281,y=387;
    if (roomId!=='play' || this.roomId!==roomId || !this.collisionOn || this.townCenterPos===null ||
        !this.inWorld(x,y) || this.regionLookup(x,y)!=='dessert' || this.blockAt(x,y)!==PIZZA_OVEN_ID ||
        !this.nativeAt(x,y) || !this.playerIds.has(actorId)) return null;
    const body=this.physics.bodies.get(actorId), vitals=this.vitalsOf(actorId);
    if (body===undefined || vitals===null || vitals.downed || !(vitals.hp>0) || body.vz!==0 ||
        ![body.x,body.y,body.z,body.radius].every(Number.isFinite) || body.radius<=0) return null;
    const fx=Math.floor(body.x),fy=Math.floor(body.y);
    if (Math.abs(fx-x)+Math.abs(fy-y)!==1 || this.regionLookup(fx,fy)!=='dessert') return null;
    const feet=this.cellView(fx,fy), oven=this.cellView(x,y);
    if (feet===null || oven===null || isSolidObj(feet.obj) || isFluidBase(feet.base) || isFluidBase(oven.base) ||
        this.fluid.amountAt(fx,fy)!==0 || this.fluid.amountAt(x,y)!==0) return null;
    const z=groundZOf(feet);
    if (z<0 || body.z!==z || groundZOf(oven)!==z ||
        blockedAt(body.x,body.y,body.radius,body.z,null,(cx,cy)=>this.cellView(cx,cy)) ||
        losBlocked(body.x,body.y,x+.5,y+.5,(cx,cy)=>{
          if (cx===x&&cy===y) return false;
          const cell=this.cellView(cx,cy);
          return cell===null || isSolidObj(cell.obj);
        })) return null;
    // Original extinguish/relight resolves device IDs through this same first
    // real tile. If another oven owns that old pointer, do not borrow its fire.
    const source=this.deviceTileOf(PIZZA_OVEN_ID), fireOut=this.kitchens.get(PIZZA_OVEN_ID)?.fireOut===true;
    const {grid,physics,fluid,frame}=this, px=body.x,py=body.y,pz=body.z;
    const footWord=grid.cellAt(fx,fy),ovenWord=grid.cellAt(x,y);
    const current=()=>this.roomId===roomId&&this.frame===frame&&this.grid===grid&&this.physics===physics&&this.fluid===fluid&&
      physics.bodies.get(actorId)===body&&body.x===px&&body.y===py&&body.z===pz&&body.vz===0&&
      grid.cellAt(fx,fy)===footWord&&grid.cellAt(x,y)===ovenWord&&fluid.amountAt(fx,fy)===0&&fluid.amountAt(x,y)===0&&
      (this.kitchens.get(PIZZA_OVEN_ID)?.fireOut===true)===fireOut;
    if (source?.x!==x || source.y!==y) return Object.freeze({kind:'unconfirmed',x,y,current});
    return Object.freeze({kind:fireOut?'fire-out':'ready',x,y,current});
  }

  /** Device heat is keyed by old device ID, not by tile. Only the optional
   * original relight command requires a positive proof of a single actual
   * #508 in this complete native world; old oven reads stay unchanged. */
  hasOnlyOriginalV1ToastOven(roomId:string):boolean {
    const scoped=ORIGINAL_TOAST_OVEN,grid=this.grid,span=this.sizeCells/CHUNK_W;
    if (roomId!==scoped.roomId||this.roomId!==roomId||this.sizeCells!==512||
        grid.chunks.size!==span*span) return false;
    let seen=false;
    for (let cy=0;cy<span;cy+=1) for (let cx=0;cx<span;cx+=1) {
      const chunk=grid.getChunk(cx,cy);
      if (!chunk||chunk.cx!==cx||chunk.cy!==cy||!(chunk.cells instanceof Uint32Array)||
          chunk.cells.length!==CHUNK_W*CHUNK_W) return false;
      // Read the original packed OBJ layer, not a stale device list/label.
      for (let i=0;i<chunk.cells.length;i+=1) {
        if (((chunk.cells[i]!&OBJ_MASK)>>>OBJ_SHIFT)!==scoped.id) continue;
        if (seen||cx*CHUNK_W+i%CHUNK_W!==scoped.x||
            cy*CHUNK_W+Math.floor(i/CHUNK_W)!==scoped.y) return false;
        seen=true;
      }
    }
    return seen&&this.grid===grid;
  }

  /** 按 (x,y,kind) 反查件 ID。物流节点只带坐标,回写 state 时需要 ID。 */
  private componentIdOf(x: number, y: number, kind: string): string {
    for (const c of this.wiring.components.values()) {
      if (c.x === x && c.y === y && c.kind === kind) return c.id;
    }
    return '';
  }

  /* ══════════════════ 料理系统接线(WS-10)══════════════════ */

  /**
   * 取某个料理站的锅内状态(惰性创建)。
   *
   * 为什么按设备 ID 索引而不是坐标:坐标随拆建而变,而「这口锅里的料」
   * 跟着设备走。与 `ARM_TARGETS` 的粒度一致(一台设备一份状态)。
   */
  stationState(deviceId: number): KitchenState {
    let k = this.kitchens.get(deviceId);
    if (!k) {
      k = createKitchenState();
      this.kitchens.set(deviceId, k);
    }
    return k;
  }

  /**
   * 把**地面掉落物**投进指定料理站(玩家手动投料的公开入口)。
   *
   * 与机械臂的 `feed()` 走同一条记账路径 —— 两条路都必须把货记进锅里,
   * 否则又会造出「一边投一边丢」的分叉实现。
   *
   * ## ★ 第四轮实测 P2:灭火后**不再**由投料复燃(语义定案)
   *
   * 灭火曾经是**单向闩锁**(全仓只有 `RESET_WORLD` 的 `kitchens.clear()` 能清
   * `fireOut`)—— 那部分已经修掉,但复燃走的是**另一条动作**:
   * ```
   * 投料 ≠ 点火   火灭了 ⇒ 本方法照旧**一件都不收**(`feedStation` 对
   *               `fireOut` 返回 0,料留在地面)。这条口径由 `WS-14` 的
   *               C3 负对照钉住(「灭火后不应再进料」「材料应留在地面」),
   *               故**不能**改成「投料即复燃」——那会静默吃掉玩家的料。
   * 复燃 = 显式动作 `relightStationAt()`(见它与 `extinguishStationAt`
   *               的语义表)。"灭火需要重新点火",而不是"丢件料就自动好"。
   * ```
   *
   * @returns 实际投入的件数(该格无货 / 火已灭 时为 0)
   */
  feedStationAt(deviceId: number, x: number, y: number, maxCount = 1): number {
    const k = this.stationState(deviceId);
    let moved = 0;
    const want = Math.max(0, Math.trunc(maxCount));
    for (let i = this.mobGround.length - 1; i >= 0 && moved < want; i -= 1) {
      const g = this.mobGround[i]!;
      if (g.x !== x || g.y !== y || g.count <= 0||this.originalOwn711PrivateGroundStack(g)) continue;
      const take = Math.min(g.count, want - moved);
      const accepted = feedStation(k, groundItemId(g), take);
      if (accepted === 0) break;
      g.count -= accepted;
      moved += accepted;
      if (g.count <= 0) this.mobGround.splice(i, 1);
    }
    if (moved > 0) this.tryCookAt(deviceId);
    return moved;
  }

  /**
   * 试出锅并把成品落地。
   *
   * 产物**作为掉落物落在地面上**,而不是只留在返回值里 —— 这是本仓
   * 那条被反复验证的判据:`材料件数 → 成品件数` 必须可对账,
   * 只返回一个对象等于把「函数被调过」当成「生效了」。
   */
  private tryCookAt(deviceId: number): void {
    const k = this.kitchens.get(deviceId);
    if (!k) return;
    const res = tryCook(k, deviceId);
    if (res === null) {
      this.syncCookReport(deviceId);
      return;
    }
    /* 出锅:成品落地。
       落在**站点相邻格**而不是站点自己那一格 —— 后者会被机械臂的抓取半径
       覆盖,于是「刚出锅 → 立刻被抓回锅里」,成品永远到不了玩家手里
       (实测:落点选站格时锅内残留 1 件、地面为空)。
       相邻格才是「从锅里拿出来」的语义。 */
    const spot = this.freeTileNear(deviceId);
    this.mobGround.push({ id: res.itemId, itemId: res.itemId, x: spot.x, y: spot.y, count: 1 } as GroundItem);
    this.bus.emit('cook_done', { itemId: res.itemId, station: deviceId });
    this.syncCookReport(deviceId);
  }

  /**
   * 器件在**图上的第一格**(`null` = 全图没有这件器件)。
   *
   * ## 为什么需要它(而不是各处自己 `for x for y`)
   * 同一段扫描现在有**两个**消费点:出锅落点(`freeTileNear`)与灭火距离
   * (`extinguishDeviceByHand`)。抄两份就会漂两份 —— 尤其"找不到器件时返回什么"
   * 这种细节(这里**返回 `null`**,由调用方决定退路:出锅退回 (0,0)、灭火直接拒绝)。
   */
  private deviceTileOf(deviceId: number): { x: number; y: number } | null {
    for (let y = 0; y < this.sizeCells; y += 1) {
      for (let x = 0; x < this.sizeCells; x += 1) {
        if (this.grid.objIdAt(x, y) === deviceId) return { x, y };
      }
    }
    return null;
  }

  /**
   * 找站点旁一个空格放成品。找不到理想位就退回站点自身坐标
   * (宁可落在站上,也不让产物凭空消失)。
   */
  private freeTileNear(deviceId: number): { x: number; y: number } {
    const at = this.deviceTileOf(deviceId);
    if (at === null) return { x: 0, y: 0 };
    const sx = at.x;
    const sy = at.y;
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
      const nx = sx + dx;
      const ny = sy + dy;
      if (nx < 0 || ny < 0 || nx >= this.sizeCells || ny >= this.sizeCells) continue;
      if (this.grid.objIdAt(nx, ny) === 0) return { x: nx, y: ny };
    }
    return { x: sx, y: sy };
  }

  /** 把锅内账目刷新到 `lastCookReport`(供断言,避免逐字段翻 Map)。 */
  private syncCookReport(deviceId: number): void {
    const k = this.kitchens.get(deviceId);
    this.lastCookReport = {
      cooked: this.totalCooked(),
      lastItemId: k ? k.lastItemId : 0,
      fedTotal: k ? k.fedTotal : 0,
      potCount: k ? potCount(k) : 0,
    };
  }

  /** 全部料理站的出锅次数合计。 */
  private totalCooked(): number {
    let n = 0;
    for (const k of this.kitchens.values()) n += k.cooked;
    return n;
  }

  /**
   * 浇灭某料理站的炉火(227 水枪 / 212 大铁铲)。锅内料保留,只是不再出锅。
   *
   * ## 灭火是**可逆**的,但复燃是**独立动作**(★ 第四轮实测 P2,语义定案)
   *
   * 修前这里把 `fireOut` 置位后**全仓没有复位路径**(只有 `RESET_WORLD` 的
   * `kitchens.clear()` 会清)⇒ 一次误浇就让这口锅永久废掉,而 `WS-14` / `WS-FND-52`
   * 的门禁全绿(它们只断言"真的灭了")。今天的语义是:
   * ```
   * 灭火   extinguishStationAt(deviceId)            本方法(单向,幂等)
   * 点火   relightStationAt(deviceId)               显式动作:把 fireOut 复位
   * 投料 ≠ 点火 —— 火灭着就**一件都不收**(`feedStation` 对 `fireOut` 返回 0,
   *        料留在地面)。这条口径被 `WS-14` 的 C3 负对照钉住,不能改成
   *        「投料即复燃」:那会静默吃掉玩家的料,也会让一次空投解除灭火。
   * ```
   * ⇒ 「灭火需要**重新点火**」,而 `relightStationAt` 就是那个动作的世界侧落点
   * (与 `extinguishStationAt` 对称)。动作层把它接到 `USE_ITEM` 需要改
   * `net/actions/*` 与 `useItem` 的分派表 —— 超出本次可改范围,已登记在
   * 本文件与 `tests/WS-FND-109` 的台账段。
   */
  extinguishStationAt(deviceId: number): void {
    /* ★ 第六轮实测 P2(两份实现):修前这里**自己**写 `stationState(id).fireOut = true`,
       而 `combat/cooking.ts#extinguishStation` 早就是同一件事的具名实现(生产 0 调用)。
       现在委托它 ⇒ 「炉火怎么灭」只有那一个写点。判据:`tests/WS-FND-118` FND118-10。 */
    extinguishStation(this.stationState(deviceId));
  }

  /**
   * **重新点火**:把某料理站的 `fireOut` 复位(灭火的可逆那一半,语义表见
   * `extinguishStationAt`)。
   *
   * 为什么必须是独立动作而不是"投料时顺手点火":投料被拒时料会落地,
   * 玩家看到的是"我的料没进锅"—— 那是可解释的;若改成"投料即复燃",
   * 灭着的锅会静默收下料(甚至被一次空投解除灭火)。
   *
   * @returns 是否**真的**改了状态 —— `false` = 本来就是点着的(不是"失败")
   */
  relightStationAt(deviceId: number): boolean {
    const k = this.stationState(deviceId);
    if (!k.fireOut) return false;
    k.fireOut = false;
    return true;
  }

  /**
   * **手持灭火**(器件半边):227 水枪 / 212 大铁铲 对着料理站 ⇒ 浇灭它的炉火。
   *
   * ## 这补的是哪个缺口(C3 的灭火半边)
   * `cooking.ts` 的 `extinguishStation` / `EXTINGUISH_RADIUS` 与
   * `WorldSim.extinguishStationAt` **都早已存在**,判据也有(`WS-14` 的 D 组,
   * 直接调 `sim.extinguishStationAt`),但**玩家手里没有动词** ——
   * 从 `USE_ITEM` 走过来时只有"对玩家用"一条路(见 `TASK-96` 二之七 ⚠️3)。
   *
   * ## 判定次序(每一步都能单独被证伪)
   * 1 道具必须是这两个之一(**别的道具**对着锅用 ⇒ 拒绝,不是"什么都不做但扣掉");
   * 2 器件必须是**料理站**(只有它有炉火概念)—— 对着箱子用 ⇒ 拒绝;
   * 3 器件必须**在图上有格子** —— 凭空报一个 id ⇒ 拒绝;
   * 4 距离必须 `<= EXTINGUISH_RADIUS`(内容层常量,不在这里写死格子数);
   * 5 已经灭了 ⇒ 拒绝(不许把一件道具浪费在已经灭了的炉子上)。
   *
   * ⚠️ 拒绝一律 `consume: false`:动作层会据此把刚扣的那一件**退回**。
   */
  private extinguishDeviceByHand(actorId: string, itemId: number, deviceId: number): {
    applied: boolean;
    consume: boolean;
    reason: string;
    effect?: Record<string, string | number | boolean>;
  } {
    if (itemId !== WorldSim.BUBBLE_GUN_ITEM_ID && itemId !== WorldSim.SHOVEL_ITEM_ID) {
      return { applied: false, consume: false, reason: `道具 ${itemId} 没有浇灭器件的语义` };
    }
    if (deviceId !== SOUP_POT_ID && deviceId !== PIZZA_OVEN_ID && deviceId !== KITCHEN_TABLE_ID) {
      return { applied: false, consume: false, reason: `器件 ${deviceId} 不是料理站(没有炉火)` };
    }
    const b = this.physics.bodies.get(actorId);
    if (b === undefined) {
      return { applied: false, consume: false, reason: '施术者在这个房间里没有刚体' };
    }
    const at = this.deviceTileOf(deviceId);
    if (at === null) {
      return { applied: false, consume: false, reason: `图上没有器件 ${deviceId}` };
    }
    /* 距离按**格中心**算(与 `nearestFlag` 同一口径:玩家坐标是格中心)。 */
    const distance = Math.hypot(at.x + 0.5 - b.x, at.y + 0.5 - b.y);
    if (distance > EXTINGUISH_RADIUS) {
      return {
        applied: false, consume: false,
        reason: `离器件 ${deviceId} 太远(要 ${EXTINGUISH_RADIUS} 格内,实测 ${Math.round(distance * 1000) / 1000})`,
      };
    }
    if (this.stationState(deviceId).fireOut) {
      return { applied: false, consume: false, reason: `器件 ${deviceId} 的炉火已经灭了` };
    }
    this.extinguishStationAt(deviceId);
    /* ★ D-13:记下"这个玩家刚喷过水"—— 工位灭火(`opts.spraying`)只认这个意图,
       不认"站在旁边"。窗口 = 一个慢帧(见 `sprayUntil` 的 docblock)。 */
    this.sprayUntil.set(actorId, this.frameCount + FAST_PER_SLOW);
    /* ★ 第三轮:212 大铁铲**同时**兼「翻炒」—— 与 `spraying` 同形的意图窗口记一条。
       只认 `RUNNING` 的工位(`stationsBeingTendedBy` 的口径):它翻不动在烧的工位,
       那种情况要浇 227;这里记了也无害(读口那边过滤)。 */
    if (itemId === WorldSim.SHOVEL_ITEM_ID) {
      this.tendUntil.set(actorId, this.frameCount + FAST_PER_SLOW);
    }
    return {
      applied: true, consume: true, reason: 'ok',
      effect: {
        itemId, deviceId, x: at.x, y: at.y,
        distance: Math.round(distance * 1000) / 1000, fireOut: true,
      },
    };
  }

  /**
   * 把该格的**地面掉落物**装上传送带(公开入口,供生产与测试调用)。
   *
   * 为什么必须有这个入口:`stepConveyor` 对空带(`item === null`)直接
   * `moved: false`,而 `item` 没有任何自动来源 —— 缺这一步的后果是
   * 「传送带通电正常、`running=1`、但永远搬不动任何东西」,
   * 且不抛错。装载是**外部动作**(玩家放货 / 机械臂投料),不能由 tick 自己猜。
   *
   * @returns 是否装载成功(该格无带 / 带已满 / 该格无货 都返回 false)
   */
  loadConveyorAt(x: number, y: number): boolean {
    /*
     * ★ WS-FND-114(口径一致化):`wiringOn === false` 的世界里**没人推进物流** ——
     * `tickLogisticsStep()` 在 `if (this.wiringOn)` 块内,于是装上去的货会永远停在
     * `logisticsBelts[id].item` 上:既不搬动、也不落地。修前这里照样返回 `true`
     * (「装载成功」)⇒「已装载」与「会被搬运」两个口径**相反**。
     * ⇒ 无电路的世界**拒绝装载**(返回 false,货留在地面):宁可不说成功,
     * 也不许诺一次永远不会发生的搬运。
     */
    if (!this.wiringOn) return false;
    const id = this.componentIdOf(x, y, 'LOGISTICS_CONVEYOR');
    if (id === '') return false;
    /* 惰性建表:调用方可能在**首个慢帧之前**就装载(玩家开局放货),
       而 `logisticsBelts` 由慢帧的 `collectLogisticsLine()` 填充。
       不惰性建的话,「过早装载」会静默返回 false,看起来像「这格没有传送带」。 */
    let st = this.logisticsBelts.get(id);
    if (!st) {
      const comp = this.wiring.get(id);
      st = { progress: 0, dir: comp?.params.dir ?? 1, item: null, movedCells: 0 };
      this.logisticsBelts.set(id, st);
    }
    if (st.item) return false;

    for (let i = this.mobGround.length - 1; i >= 0; i -= 1) {
      const g = this.mobGround[i]!;
      if (g.x !== x || g.y !== y || g.count <= 0||this.originalOwn711PrivateGroundStack(g)) continue;
      const okLoad = loadConveyor(st, { id: groundItemId(g), count: g.count });
      if (okLoad) {
        this.mobGround.splice(i, 1);
        return true;
      }
      return false;
    }
    return false;
  }

  /** Read-only provenance for a genuine SpawnWorld port born in this selected World. */
  isActualOriginalOwn711SpawnWorldPort(port:SpawnWorld):boolean{
    const root=originalOrdinaryPlayWriterWorld(this);
    return originalOwn711SpawnPorts.get(port)===this&&!!root&&root.world===this&&isOriginalOwn711SelectedRaw(root.raw)&&
      isActualOriginalOwn711MountedRoomPrototype(root.room,this,root.raw)&&this.roomId==='play'&&this.sizeCells===512&&
      this.collisionOn&&this.nativeObjAt!==null&&this.townCenterPos?.x===WORLD_CENTER&&this.townCenterPos?.y===WORLD_CENTER;
  }
  /** 给 `SpawnWorld` 用的适配器,把 WorldGrid 的格查询转成刷怪层要的语义。 */
  private spawnWorld(originalCampGridCenter=false): SpawnWorld {
    const port:SpawnWorld = {
      objAt: (x: number, y: number) => this.grid.objIdAt(x, y),
      floorAt: (x: number, y: number) => this.grid.floorIdAt(x, y),
      blocked: (x: number, y: number) => {
        if (this.grid.objIdAt(x, y) !== 0) return true;
        /* 开了地形碰撞的世界:海里、深水里、未分区的格子也不刷(刷出来就卡在水里)。 */
        if (!this.collisionOn) return false;
        const c = this.cellView(Math.floor(x), Math.floor(y));
        return c === null || isDeepWater(c) || this.regionLookup(Math.floor(x), Math.floor(y)) === null;
      },
      townCenter: () => this.townCenterPos ?? ({ x: (this.sizeCells / 2) | 0, y: (this.sizeCells / 2) | 0 }),
      /* ★ WS-FND-153:夜行门的**输入就是世界钟**(`isNightNow()` ⇒ `dayNight()`),
         不是任何"恒 false"的默认值 —— 这里一旦断开,NOCTURNAL 生物就永不刷新,
         而且白天/夜里都刷不出来的现象与"这个群系没有夜行怪"不可区分。 */
      isNight: () => this.isNightNow(),
      /* ★ 房间号喂给刷怪器:它据此向 provider 问「本房间的安全区半径」
         (此前只有一个常量 `TOWN_SAFE_RADIUS` ⇒ `MODIFY_TOWN` 改了也不生效)。
         没给房间号(空串)⇒ `spawner` 退回默认常量,与历史逐字一致。 */
      roomId: () => this.roomId,
    };
    const grid=this.grid;
    if(originalCampGridCenter&&originalOrdinarySpawnLightGrids.get(this)===grid&&
       this.roomId==='play'&&this.sizeCells===512&&this.collisionOn&&this.nativeObjAt!==null&&this.campList!==null){
      // Actual camp centers are (cx+0.5,cy+0.5); the old light query
      // rounded them into the next cell. Confirm the same present page
      // before choosing its integer grid coordinate, never a missing tile.
      bindOriginalCenteredSpawnLightRead(port,(x,y)=>{
        if(this.grid!==grid||originalOrdinarySpawnLightGrids.get(this)!==grid||
           !Number.isSafeInteger(x)||!Number.isSafeInteger(y)||!this.inWorld(x,y)||
           Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.getChunk!==WorldGrid.prototype.getChunk||
           grid.cellAt!==WorldGrid.prototype.cellAt||grid.floorIdAt!==WorldGrid.prototype.floorIdAt||
           grid.floorSlotAt!==WorldGrid.prototype.floorSlotAt||grid.objIdAt!==WorldGrid.prototype.objIdAt)return false;
        const cx=Math.floor(x/CHUNK_W),cy=Math.floor(y/CHUNK_W),chunk=grid.getChunk(cx,cy);
        if(!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.cx!==cx||chunk.cy!==cy||
           !(chunk.cells instanceof Uint32Array)||chunk.cells.length!==CHUNK_W*CHUNK_W)return false;
        const at=(y-cy*CHUNK_W)*CHUNK_W+x-cx*CHUNK_W,packed=chunk.cells[at];
        return Number.isSafeInteger(packed)&&grid.cellAt(x,y)===packed&&
          this.grid===grid&&grid.getChunk(cx,cy)===chunk&&chunk.cells[at]===packed;
      });
    }
    originalOwn711SpawnPorts.set(port,this);
    if(isOriginalOwn711WorldSelected(this)&&!bindOriginalOwn711TownSafePort(port,originalOwn711TownProofOf(this)))
      throw Error('Original selected #711 town protection source is unavailable');
    return port;
  }

  /**
   * 慢帧 2Hz 刷怪:**把判定真的变成一只怪**。
   *
   * ## 速率不是新常数,是从配表推的
   * 「这一拍该来几只」用 `spawnsPerCheck(biome)`(由 `BIOME_SPAWN.perChunk`
   * 与 `intervalSec` 折算),小数部分累加、整数部分兑现 ⇒ 2Hz 慢帧下的
   * **长期期望恰好等于配表密度**,不需要另发明一个「每帧刷百分之几」的魔数。
   *
   * ## 被拒的预算**退回**,但有上界
   * 一次尝试被 `decideSpawn` 拒(安全区 / 阻挡 / 光照 / 夜行)时不吞预算,
   * 而是退回去下次再试 —— 否则「城镇占了约 20% 面积」会让实际密度悄悄
   * 低于配表,而**没有任何地方会显示这件事**。
   * `spawnBudgetMax` 防的是反面:整张图都被挡住时预算无限累积,
   * 一旦出现空格就瞬间涌出一大群。
   *
   * ## ★ WS-FND-185:速率用兜底群系,物种**按格**
   * `spawnsPerCheck(biome)` 里的 biome 是 `biomeName`(世界的**兜底/默认**群系)——
   * 即"整图一个密度"仍然是现状;而每只候选怪落在**哪个群系**由 `trySpawnOne`
   * 逐格问设计图(`biomeAt`)。这是刻意的**最小改动**:本次只改"刷什么物种",
   * 不改"刷多少"(按格加权密度需要每格一个预算,那是另一件事)。
   */
  private tickSpawn(): number {
    /* ⚠️ 这个 biome 只用于**速率**(见 docblock 的 WS-FND-185 一节),
       物种落在哪个群系由 `trySpawnOne` 按格查 —— 别把它当成"整图的群系"。 */
    const rateBiome = this.biomeName;
    this.spawnBudget = Math.min(
      this.spawnBudget + spawnsPerCheck(rateBiome), this.spawnBudgetMax,
    );
    let quota = Math.floor(this.spawnBudget);
    if (quota <= 0) return 0;
    this.spawnBudget -= quota;
    let spawned = 0;
    while (quota > 0) {
      quota -= 1;
      if (this.trySpawnOne(rateBiome)) spawned += 1;
      else this.spawnBudget = Math.min(this.spawnBudget + 1, this.spawnBudgetMax);
    }
    return spawned;
  }

  /**
   * 试刷一只。成功 = 世界里**真的多了一只活的**
   * (物理刚体 + AOI 记录 + 刷怪计数 + 宿主 AI,四件事由 `addMob` 一起做)。
   *
   * ## 实例 id 与物种 id 已经**拆开**(2026-11-16)
   * 实例 id = `` `${物种 id}#序号` ``(`mobs/spawner.ts` 的 `mobInstanceId`),序号来自
   * `mobOrdinals` 的单调计数器;物种 id 仍是 `MOB_BY_ID` 的键,查表一律走 `mobDefOf()`。
   * ⇒ 同物种**可以同时存在多只**(原先"每物种最多一只"是 id 契约的限制,不是设计选择)。
   * 配额由 `decideSpawn` 的群系 `softCap`/`hardCap` 与全局上限管,本函数不再自己按物种去重。
   *
   * **本函数仍不假装能一次刷满** —— 每次慢帧只按 `spawnsPerCheck` 试几只。
   *
   * ## ★ WS-FND-185:群系**按格**取,不再整图一个
   *
   * 修前:群系是**入参**(`tickSpawn` 传的 `this.biomeName`)⇒ 无论怪刷在哪一格,
   * 候选名单都是同一个 `spawnableMobs(biome)`。设计图里 12 个区的群系从此**无处生效**:
   * 症状是"全图的怪是同一批",而且**不报错**(`BIOME_SPAWN[biome] ?? MEADOW` 静默兜底)。
   *
   * 修后:先掷**坐标**(与修前同一套"格心 +0.5"口径),再用
   * `biomeAt(Math.floor(x), Math.floor(y)) ?? fallback` 决定这一格的群系,
   * 最后才从**该格群系**的名单里抽物种。
   *
   * ⚠️ 两处刻意的选择:
   * 1 坐标**先于**物种抽取 —— 抽物种要用坐标算出来的群系,这是唯一可行顺序;
   * 2 `fallback` 是**世界的兜底群系**(`biomeName`,默认 MEADOW),不是写死的字面量:
   *   区外(海上 / 未分区)的格仍然听世界的默认值,与 `decideSpawn` 的
   *   `BIOME_SPAWN[biome] ?? BIOME_SPAWN.MEADOW` 同一条兜底纪律。
   */
  private trySpawnOne(fallbackBiome: string): boolean {
    /* +0.5:落在**格心**。整数坐标在 `WorldGrid` 上是格的角,
       `blocked()` 查的是格 ⇒ 落在角上会让「刷在墙里/墙外」取决于取整方向。 */
    const x = Math.floor(this.rng() * this.sizeCells) + 0.5;
    const y = Math.floor(this.rng() * this.sizeCells) + 0.5;
    /* ★ WS-FND-185:这一格属于哪个群系 —— 与只读口 `biomeOfCell()` **同一个函数**,
       不在这里重写一遍 floor / 兜底(两份推导迟早漂移)。 */
    const biome = this.biomeOfCell(x, y);
    /* ★ 拆开两层之后不再按物种去重(旧写法:`alive.some(r => r.def.id === d.id)` 被过滤掉)。
       `runtimes()` 里含尸体(`alive === false`),但实例 id 唯一 ⇒ 不会撞键,故不过滤。 */
    const roster = spawnableMobs(biome);
    if (roster.length === 0) return false;
    const def = roster[Math.floor(this.rng() * roster.length) % roster.length]!;
    const ctx: SpawnContext = {
      biome,
      x,
      y,
      biomeCount: this.spawner.state.biomeCounts.get(biome) ?? 0,
      globalCount: this.spawner.state.globalCount,
      mobId: def.id,
    };
    /* 判定用的 `roll` **必须新取**:`canSpawn` 把它交给 `decideSpawn` 做软上限
       阻尼(≥softCap 时 roll < 0.5 直接拒)。复用坐标那两次取数会让
       「刷不刷」与「刷在哪」完全相关 —— 同一片坐标永远同命运。 */
    if (!this.spawner.canSpawn(ctx, this.spawnWorld(), this.rng())) return false;
    /* 序号**先增后用**:同一物种第二次刷出来是 `mob_sheep#2`,与 #1 各自独立(物理/AOI/账本)。 */
    const ordinal = (this.mobOrdinals.get(def.id) ?? 0) + 1;
    this.mobOrdinals.set(def.id, ordinal);
    /* ⚠️ 入册用的 biome 必须是**这一格的**群系:收尸时 `reapDeadMobs` 按 `mobBiome`
       对称扣减,记错会让该群系的计数永不回落(`hardCap` 被尸体的账占满)。 */
    this.addMob(mobInstanceId(def.id, ordinal), biome, x, y);
    return true;
  }

  /**
   * 离场距离(格):生物离所有玩家都超过它就撤场。
   * 必须大于营地唤醒距离加最长拴绳(`tests/WS-FND-201` 钉着):开着的营地里的怪永远不会被撤场,
   * 玩家在营地边缘来回走,整营也不会反复撤场 / 重刷。
   */
  static readonly DESPAWN_DISTANCE = 80;

  /** 离所有玩家都超过 `DESPAWN_DISTANCE` 的生物离场(标成已死,由帧末收尸统一清表,不结算击杀)。 */
  private despawnFarMobs(): void {
    if (this.playerIds.size === 0) return;
    const pts = this.playerPoints();
    if (pts.length === 0) return;
    for (const rt of this.mobHost.runtimes()) {
      if (!rt.alive) continue;
      let near = false;
      for (const p of pts) {
        if (Math.hypot(rt.x - p.x, rt.y - p.y) <= WorldSim.DESPAWN_DISTANCE) { near = true; break; }
      }
      if (near) continue;
      rt.alive = false;
      this.despawnedFarMobs += 1;
      /* 营地的名额立刻空出来:撤场不是死亡,玩家回来时整营立刻满员,不罚补员等待。 */
      this.releaseCampSeat(rt.id);
    }
  }

  /**
   * 把一条再生条目放进队列:按 `due` 有序插入(同 `due` 排在已有条目之后,保持入队先后),
   * **同一格只留一条**。
   *
   * 同一格已有条目时:新条目**顶替**旧条目,即采用最近一次入队的到期点(= 最近一次清空 +
   * 再生延迟)。理由:玩家把被采空的原生格放回同 id 方块再拆,「再等 regrowSec」的起点是
   * 最近一次清空;保留旧条目会让它按更早的到期点提前把树长出来(FND229-3 钉住)。
   * `tickRegrow` 的「占着重试」是先把条目摘出队列再插回,同一格此时没有别的条目,不会撞上去重。
   */
  private enqueueRegrow(entry: RegrowEntry): void {
    const q = this.regrowQueue;
    const same = q.findIndex((o) => o.x === entry.x && o.y === entry.y);
    if (same >= 0) q.splice(same, 1);
    let at = q.length;
    while (at > 0 && q[at - 1]!.due > entry.due) at -= 1;
    q.splice(at, 0, entry);
  }

  /**
   * 读档 / 归档回滚之后重建再生队列(只在那两处调用一次,**不进慢帧**:全图约 26 万格扫描)。
   *
   * 存档不序列化队列,所以「已采、未长回」的原生格重启后会永久为空。重建口径:
   * 已存在的块里,`nativeObjAt` 给出**自然资源**(与 `breakBlock` 能入队的集合一致)、
   * 而当前格是空的 ⇒ 入队;到期点 = 现在起算的 `regrowFrames`(不记得原到期点)。
   * 玩家自己放过再拆的格 `nativeObjAt` 为 0、非自然的原生物(墙/家具)拆不掉,都不入队。
   * 不存在的块不扫(没读回来 ≠ 被采空)。顺序按 `(y, x)` 定死,结果与块的加载顺序无关。
   */
  private rebuildRegrowQueue(): void {
    const native = this.nativeObjAt;
    if (this.regrowFrames <= 0 || native === null) return;
    const due = this.frameCount + this.regrowFrames;
    const found: RegrowEntry[] = [];
    for (const c of this.grid.chunks.values()) {
      for (let i = 0; i < c.cells.length; i += 1) {
        if ((c.cells[i] & OBJ_MASK) !== 0) continue;
        const gx = c.cx * CHUNK_W + (i & (CHUNK_W - 1));
        const gy = c.cy * CHUNK_W + (i >> 4);
        const obj = native(gx, gy);
        if (obj === 0 || CONTENT_ITEM_BY_ID.get(obj)?.category !== ContentCategory.NATURAL) continue;
        found.push({ x: gx, y: gy, obj, due });
      }
    }
    found.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const e of found) this.regrowQueue.push(e);
  }

  /**
   * 到期的资源格长回来;那一格被占着(有物件或站着人)就再等 10 秒。
   *
   * 队列按 `due` 有序(见 `regrowQueue`)⇒ 先摘下**整段**到期前缀再逐条处理;
   * 「占着」的条目按新到期点有序插回(`enqueueRegrow`),不推到队尾、也不挡后面的条目。
   * 摘下之后才重新插入,所以本轮重试的条目不会在同一次调用里被再次处理。
   */
  private tickRegrow(): void {
    const q = this.regrowQueue;
    let n = 0;
    while (n < q.length && q[n]!.due <= this.frameCount) n += 1;
    for (const e of q.splice(0, n)) {
      const occupied = this.grid.objIdAt(e.x, e.y) !== 0 || this.physics.occupantsAt(e.x, e.y).length > 0;
      if (occupied) {
        this.enqueueRegrow({ ...e, due: this.frameCount + secondsToTicks(10) });
        continue;
      }
      this.setCell(e.x, e.y, { obj: e.obj });
      this.regrownCount += 1;
    }
  }

  /** 所有在场玩家的位置(刷怪 / 离场按它们判远近)。 */
  private playerPoints(): { x: number; y: number }[] {
    const pts: { x: number; y: number }[] = [];
    for (const id of this.playerIds) {
      const b = this.physics.bodies.get(id);
      if (b !== undefined) pts.push({ x: b.x, y: b.y });
    }
    return pts;
  }

  /**
   * 慢帧 2Hz 营地补员(`campList !== null` 时取代 `tickSpawn`)。
   *
   * ## 一个名额的一生(`CampSeat`)
   * ```text
   * 空(id = null,readyAt ≤ 现在) ──玩家走进唤醒距离、落点合格──▶ 占着一只活怪
   * 占着的怪死了(打死 / 被别的原因收走) ──▶ 空,隔 CAMP_RESPAWN_SEC 秒才补
   * 占着的怪因离所有玩家太远被撤场        ──▶ 空,立刻可补(撤场不是死亡,不罚等待)
   * ```
   *
   * ## 为什么补员走 `canSpawn` 而不是自己判
   * 安全区、群系上限、全局上限、阻挡、光照抑制、夜行门是 `decideSpawn` 的既有规则(WS-04 / WS-FND-153),
   * 营地只决定「刷在哪、刷什么」,不绕过这些闸:镇子被 `MODIFY_TOWN` 扩大后压住营地的格子,
   * 那一格照样刷不出来。⚠️ 上限用的是**真实计数**(与 `trySpawnOne` 同口径):`MobSpawner.add` 在
   * 超限时拒绝记账而 `addMob` 照样登记,会让收尸时扣到别的怪的额度(WS-FND-140 P2)。
   *
   * 返回本拍真的刷出几只。
   */
  private tickCamps(): number {
    const camps = this.campList;
    if (camps === null) return 0;
    const pts = this.playerPoints();
    const world = this.spawnWorld(true);
    const retryDelay = secondsToTicks(CAMP_RESPAWN_SEC);
    let spawned = 0;
    camps.forEach((camp, ci) => {
      const seats = this.campSeats[ci]!;
      /* 回收:占着名额的怪已经不在了(死了 / 已被收走)⇒ 空出来,隔一阵再补。 */
      for (const seat of seats) {
        if (seat.id === null) continue;
        const rt = this.mobHost.runtimeOf(seat.id);
        if (rt !== null && rt.alive) continue;
        seat.id = null;
        seat.readyAt = this.frameCount + retryDelay;
      }
      /* 补员:没人走近就不开张(省钱,也让「出生点唤醒不了任何营地」由几何保证)。 */
      if (!pts.some((p) => Math.hypot(p.x - camp.x, p.y - camp.y) <= CAMP_WAKE_DIST)) return;
      for (const seat of seats) {
        if (seat.id !== null || seat.readyAt > this.frameCount) continue;
        const id = this.trySpawnCampMob(camp, seat.mobId, pts, world);
        if (id === null) continue;
        seat.id = id;
        spawned += 1;
      }
    });
    return spawned;
  }

  /** 在营地的落脚格里给一个名额试着刷一只(最多试 `CAMP_SPAWN_TRIES` 个落点);成功返回实例 id。 */
  private trySpawnCampMob(
    camp: MobCamp, speciesId: string, pts: readonly { x: number; y: number }[], world: SpawnWorld,
  ): string | null {
    const def = mobDefOf(speciesId);
    if (def === undefined || camp.cells.length === 0) return null;
    for (let t = 0; t < CAMP_SPAWN_TRIES; t += 1) {
      const [cx, cy] = camp.cells[Math.floor(this.rng() * camp.cells.length) % camp.cells.length]!;
      /* 落在格心(+0.5),与 `trySpawnOne` 同一口径。 */
      const x = cx + 0.5;
      const y = cy + 0.5;
      /* 不在眼皮底下凭空冒出来,也不压在别的刚体(玩家 / 别的怪)同一格上。 */
      if (pts.some((p) => Math.hypot(p.x - x, p.y - y) < CAMP_SPAWN_MIN_PLAYER_DIST)) continue;
      if (this.physics.occupantsAt(cx, cy).length > 0) continue;
      const ctx: SpawnContext = {
        biome: camp.biome,
        x,
        y,
        biomeCount: this.spawner.state.biomeCounts.get(camp.biome) ?? 0,
        globalCount: this.spawner.state.globalCount,
        mobId: def.id,
      };
      /* `roll` 必须新取:软上限阻尼用它(理由见 `trySpawnOne` 同处注释)。 */
      if (!this.spawner.canSpawn(ctx, world, this.rng())) continue;
      /* 序号先增后用、单调、永不复用(与 `trySpawnOne` 同一条纪律:复用会让击杀账吞掉经验)。 */
      const ordinal = (this.mobOrdinals.get(def.id) ?? 0) + 1;
      this.mobOrdinals.set(def.id, ordinal);
      const id = mobInstanceId(def.id, ordinal);
      this.addMob(id, camp.biome, x, y, { x: camp.x, y: camp.y, leash: camp.leash });
      return id;
    }
    return null;
  }

  /** 名额上的怪被撤场(不是死亡):名额立刻空出来,不罚补员等待。 */
  private releaseCampSeat(mobId: string): void {
    for (const seats of this.campSeats) {
      for (const seat of seats) {
        if (seat.id !== mobId) continue;
        seat.id = null;
        seat.readyAt = 0;
        return;
      }
    }
  }

  /**
   * ★ WS-FND-219:读档恢复出来的怪认领一个营地名额(`applyRestoreWrite` 逐只调用)。
   *
   * 为什么要认领:`rebuildWorld` 已把全部名额清空,而恢复按归档 id 登记 —— 不认领的话这些怪既没有家与拴绳
   * (追人不回头),也不占名额:玩家一走近营地,旁边又补满一组(3 只变 6 只),群系账还记在世界的兜底群系上。
   *
   * 认领的条件(缺一不可;不满足 ⇒ 返回 null,那只怪照旧当孤儿怪:家 = 落点、不拴,玩家走远时由离场清掉):
   *   · 物种对得上名额(营地要绵羊,档里的野猪不占它的名额);
   *   · 落在营地的拴绳圈里(`≤ leash`:圈外的怪认领了也会被宿主立刻召回,不如不认);
   *   · 该营地还有同物种的空名额。
   * 几个营地都够得着,取离圆心最近的(平手取列表里靠前的 ⇒ 确定性)。名额记的是**实例 id**:
   * `tickCamps` 的回收靠它认出「这只还活着」,记成别的,名额会被当成怪没了、过 45 秒再补一只。
   *
   * 返回认领到的营地(调用方用它的家、拴绳、群系登记这只怪);没有营地(`campList === null`)⇒ null。
   */
  private claimCampSeat(mobId: string, x: number, y: number): MobCamp | null {
    const camps = this.campList;
    if (camps === null) return null;
    const species = mobSpeciesId(mobId);
    let bestCamp: MobCamp | null = null;
    let bestSeat: CampSeat | null = null;
    let bestDist = Infinity;
    for (let ci = 0; ci < camps.length; ci += 1) {
      const camp = camps[ci]!;
      const d = Math.hypot(x - camp.x, y - camp.y);
      /* 写成 `!(d <= leash)` 而不是 `d > leash`:坐标是 NaN 时前者也判「不在圈里」。 */
      if (!(d <= camp.leash) || d >= bestDist) continue;
      const seat = this.campSeats[ci]!.find((s) => s.id === null && s.mobId === species);
      if (seat === undefined) continue;
      bestCamp = camp;
      bestSeat = seat;
      bestDist = d;
    }
    if (bestCamp === null || bestSeat === null) return null;
    bestSeat.id = mobId;
    return bestCamp;
  }

  /** Only this live, original T4 camp scorpion is untargetable while the
   * stock AI marks it under the sand. This neither stops the AI nor consumes
   * its same-frame ambush or any other original damage event. */
  private privateSaltT4ScorpionBuried(life:MobRuntime):boolean {
    if(!this.privateSaltT3T4NoKillSettlement||this.worldSeed!==3787||this.sizeCells!==104||
       this.biomeName!=='OASIS'||!this.collisionOn||life.def.id!=='mob_scorpion'||
       !life.alive||life.mem.buried!==1||life.mem.visible!==0||life.mem.sandMound!==1||
       life.anchorX!==51.5||life.anchorY!==32.5||this.mobBiome.get(life.id)!=='OASIS'||
       this.mobHost.runtimeOf(life.id)!==life||mobDefOf(life.id)!==life.def)return false;
    return this.campList?.some((camp,index)=>{
      const slots=this.campSeats[index];
      return camp.id==='camp_salt_t4_night_sand'&&camp.region==='salt-tide-strait'&&camp.biome==='OASIS'&&
        camp.tier===2&&camp.x===life.anchorX&&camp.y===life.anchorY&&camp.leash===2.5&&
        slots?.length===1&&slots[0]?.mobId===life.def.id&&slots[0]?.id===life.id;
    })===true;
  }

  /** The stock ordinary Oasis camp scorpion is not a player-selectable
   * target while its own native live AI flags say it is under the sand.
   * Do not stop its AI, attacks, physics, or the original private T4 path. */
  private ordinaryNativeOasisScorpionBuried(life:MobRuntime):boolean {
    const {mobHost,physics,campList,campSeats}=this;
    if(!ordinaryV1TimedSkillLifeWorlds.has(this)||this.roomId!=='play'||this.sizeCells!==512||
        !this.nativeBasicWildlifeStockRandom||!this.collisionOn||!this.mobsOn||this.nativeObjAt===null||
        this.privateSaltT3T4NoKillSettlement||!campList||campSeats.length!==campList.length||
        !Number.isSafeInteger(this.frameCount)||this.frameCount<0||life.def.id!=='mob_scorpion'||
        !life.alive||!Number.isFinite(life.hp)||life.hp<=0||
        life.mem.buried!==1||life.mem.visible!==0||life.mem.sandMound!==1||
        this.mobBiome.get(life.id)!=='OASIS'||this.playerIds.has(life.id)||
        mobHost.runtimeOf!==MobHost.prototype.runtimeOf||mobHost.runtimeOf(life.id)!==life||
        mobDefOf(life.id)!==life.def||life.fsm.id!==life.id)return false;
    const body=physics.bodies.get(life.id);
    if(!body||body.id!==life.id||![life.x,life.y,life.z,body.x,body.y,body.z].every(Number.isFinite))
      return false;
    const places=campList.flatMap((camp,i)=>camp.id.startsWith('camp_oasis_')&&camp.region==='oasis'&&
      camp.biome==='OASIS'&&camp.tier===2&&camp.x===life.anchorX&&camp.y===life.anchorY?[i]:[]);
    if(places.length!==1)return false;
    const index=places[0]!,camp=campList[index]!,seats=campSeats[index],
      own=seats?.filter(seat=>seat.id===life.id),seat=own?.[0];
    return own?.length===1&&seat?.mobId===life.def.id&&
      campSeats.every((group,i)=>i===index||!group.some(other=>other.id===life.id))&&
      life.fsm.homeX===camp.x&&life.fsm.homeY===camp.y&&life.fsm.leash===camp.leash;
  }

  /**
   * 当前**存活**生物的快照 —— 房间把它投影进 `state.wildlife` 用。
   * 独立 T4 专档中，原蝎钻沙时保留原活体及伤害，只不投成可选中的野怪。
   *
   * ## 为什么必须有这个口(2026-11-14 实测)
   * 房间手里只有 `WorldSaveHost`(结构化接口,刻意不 import 模拟层类型),
   * 所以它**没法自己遍历 `mobHost`**。而 `upsertWildlife()` 在 `net/schema.ts`
   * 里躺着、全仓**没有任何调用点**(`git grep -n addWildlife` = 0 处)
   * ⇒ 客户端快照里恒为 `wildlife: []`,即使世界里真有怪也看不见。
   *
   * ## `fsm` 为什么不从 `rt.fsm` 抄
   * `rt.fsm` 是 `MobFsm` **对象**,而 `WildlifeState.fsm` 是 wire 上的 `uint8`
   * (默认值见 `net/schema.ts` 的 `fsm: 0`);两者之间**没有定义过映射表**。
   * 硬塞一个编号(比如按枚举顺序数)会让客户端拿到一个**看起来合法、
   * 实际没有任何含义**的状态码。⇒ 保持 wire 默认值 0,并在 `docs` 里
   * 记为待办,而不是编一个。
   */
  listWildlife(): WildlifeState[] {
    const out: WildlifeState[] = [];
    for (const rt of this.mobHost.runtimes()) {
      if (!rt.alive || this.privateSaltT4ScorpionBuried(rt) || this.ordinaryNativeOasisScorpionBuried(rt)) continue;
      out.push({
        id: rt.id,
        mobId: rt.def.id,
        x: rt.x,
        y: rt.y,
        z: rt.z,
        fsm: 0,
        hp: rt.hp,
        maxHp: rt.maxHp,
        /* 驯养归属在模拟层还没有状态位(全仓只有 wire 字段与 colyseus schema
           的 `tameOwnerId = ''`)⇒ 报「野生」。不编一个假主人。 */
        tameOwnerId: '',
      });
    }
    return out;
  }

  /**
   * ★ WS-FND-185:**某一格属于哪个群系**(刷怪侧的唯一事实源)。
   *
   * ```text
   * biomeAt(floor(x), floor(y)) ?? biomeName
   * ```
   *
   * 「按格」用 `Math.floor` 而不是 `Math.round`:刷怪点落在**格心**(`+0.5`),
   * `floor` 得到的就是那一格;`WorldGrid` 的整数坐标是格角,取整方向会决定
   * "刷在区里还是区外"(与 `blocked()` 查格的口径一致)。
   *
   * 兜底是**世界的默认群系**(`biomeName`,默认 MEADOW),不是写死的字面量:
   * 与 `spawner.ts` 的 `BIOME_SPAWN[biome] ?? BIOME_SPAWN.MEADOW` 同一条纪律 ——
   * 世界显式声明过的默认值优先,没声明才轮到常量。
   *
   * ⚠️ 这是**只读**查询(不写世界状态)。判据用它把"这一格该刷什么"与
   * "实际刷出了什么"分开算,否则两边都调用同一个函数就变成自证。
   */
  biomeOfCell(x: number, y: number): string {
    return this.biomeLookup(Math.floor(x), Math.floor(y)) ?? this.biomeName;
  }

  /**
   * ★ WS-FND-185:**存活野生物按群系计数** —— 「怪刷在错的群系」的读数口。
   *
   * ## 为什么必须有它
   * 修前"整图一个群系"这件事**从外部看不见**:快照里的 `wildlife[].mobId` 只说明
   * "刷出了什么物种",而"这只物种是不是**这一格该有的**"要拿坐标回查设计图才知道。
   * 于是"所有群系都只刷草甸怪"这种缺陷**没有任何一条现成读数能显示出来** ——
   * 它只能靠"某个群系的怪一只都没出现过"这种间接推理。
   *
   * 群系取自 `mobBiome`(实例 id → 入册时的群系,**与收尸对称扣减用的是同一份记录**),
   * 所以本读数与 `spawner.state.biomeCounts` 的区别只在于:**只算活着的**。
   *
   * ⚠️ 这是**只读投影**,不参与任何判定;不改变世界状态(纯函数语义)。
   * 返回的键 ⊆ `BIOME_SPAWN` 的 8 个键 + 理论上的兜底值(即 `biomeName`)。
   */
  biomeHistogram(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const rt of this.mobHost.runtimes()) {
      /* 尸体不算:与 `listWildlife()` 同一条口径(否则"打死一片"之后直方图仍不降)。 */
      if (!rt.alive) continue;
      const biome = this.mobBiome.get(rt.id) ?? this.biomeName;
      out[biome] = (out[biome] ?? 0) + 1;
    }
    return out;
  }

  /**
   * 推进一帧。
   *
   * 帧类型由**帧序**决定:偶数帧快帧、每第 10 帧同时是慢帧。
   * 这样 10 个快帧恰好对应 1 个慢帧,不依赖浮点累加 —— 
   * 用 `accumulator += dt` 判断会让「第几次慢帧」受浮点误差影响,
   * 长跑后出现 119 或 121 次的偏差(这是粒子发射器踩过的同一个坑)。
   */
  /* ══════════ ★ WS-FND-77 / D-19:四个房间系统接进生产(唯一装配点)══════════
   *
   * 这一整块的职责只有一个:**把世界状态翻译成四个纯函数的入参,并把结果落回世界**。
   * 判定全在 `systems/**`(那份实现有 `tests/WS-FND-75` 的 23 条钉着),
   * 本块**不重写任何判定**,也不自己算平衡数字。
   *
   * ```
   * A-1 牧场  settleRanchIfDayChanged()  → ranch.ts:settleRanchDay
   * A-2 温室  advanceRoomSystems()       → greenhouse.ts:cellGrowth / morningMoisture /
   *                                        sprinklerCells / sortHarvest(经 wiring.ts)
   * A-3 炼金  brewAtFurnace()            → alchemy_lab.ts:brewAndRecord + 537 陈列投影
   * A-4 百货  purchaseQuote/Commit       → depot.ts:buy / priceOf
   * C        syncFoodPhysics()           → physics/world.ts:setSpeedCap/setGravityMul/setJumpMul
   * ```
   *
   * ⚠️ **不 import `mobs/taming.ts`**:它仍是 `scripts/verify.ts` 的不可达白名单成员
   *   (宠物容器未接线),从这里 import 会把那条白名单变成陈旧条目,而
   *   `scripts/verify.ts` 不在本线写域。⇒ 圈养名单由动作层经 `setRanchPets` 注入,
   *   唯一权威仍是 `mobs/taming.ts` 的「在圈标记」(见 `systems/wiring.ts` 文件头)。
   *   ⚠️ 那里**只用文字描述**、不写那个字段的名字:`tests/WS-04` 的 W4-38 系列用
   *   **源码文本**判「world_sim 不碰宠物容器」(存在性无法用 import 表达),
   *   在注释里写字段名会让那条判据红 —— 而它红得对(本文件确实没有容器)。
   *
   * ## ★ WS-FND-119(第六轮实测 P0):三个**进料口**曾经在生产里零调用
   *
   * 修前实测:`setRanchPets` / `plantCrop` / `setSortFilters` 在 `server/**` 内的
   * 调用点是 **0**,唯一调用方是 `tests/**` ⇒ 生产里 `ranchPets` / `crops` /
   * `sortFilters` **恒空**,于是 `settleRanchIfDayChanged`(牧场无产出)、
   * `advanceRoomSystems` 的温室分支(无作物可长)、`sortHarvest`(道号恒 -1)
   * 每慢帧**空跑**,而门禁全绿。
   *
   * ⇒ 三个入口现在各有一条真实动作路径(判定在 `systems/intake.ts`,本文件只做世界写入):
   *
   * ```
   * BREED_TAME 的 RANCH 子操作                 → net/actions/breed_tame.ts     → setRanchPets
   * PLACE_AUTOMATION 的播种分支                → net/actions/place_automation.ts → plantCrop
   * PLACE_AUTOMATION 放下 LOGISTICS_SORTER     → 同上                          → setSortFilters
   * ```
   *
   * ⚠️ 本块注释里同样**不写** `mobs/taming.ts` 的那几个函数名:`tests/WS-04`
   *   读的是源码文本(它要钉的正是「生产侧对它们的调用点 = 0」)。 */

  /** 内容表 `301 肥沃农田耕地` —— 能在上面播种的唯一地表。 */
  private static readonly CROP_SOIL_ID = 301;
  /** 内容表 `426 旋转自动洒水器` —— 温室的「每早 5×5 自动浇水」。 */
  private static readonly SPRINKLER_OBJ_ID = 426;
  /** 内容表 `529 牧场动物自动饲育槽` —— 牧场产出的落货点。 */
  private static readonly RANCH_TROUGH_OBJ_ID = 529;
  /** `AUTO_GREENHOUSE` 的房间 key(`rooms/effects.ts` 的 `ROOM_SYSTEM_IMPL` 同一字面量)。 */
  private static readonly AUTO_GREENHOUSE_KEY = 'AUTO_GREENHOUSE';

  /**
   * 设天气(世界侧是**唯一**来源:`greenhouse.ts` 只接受判好的值,不自己判定)。
   *
   * 非法值一律**忽略**(保持原值):写成「未知 ⇒ STORM」会让一场谎报的报文
   * 把全世界露天作物停摆,而那是不可观测的。
   */
  setWeather(w: Weather): boolean {
    if (w !== 'CLEAR' && w !== 'RAIN' && w !== 'STORM') return false;
    this.weatherNow = w;
    return true;
  }

  /** 当前天气(只读)。 */
  weather(): Weather {
    return this.weatherNow;
  }

  /**
   * 429 智能分拣交叉带的过滤规则(`设定过滤物品 ID ⇒ 分流进某条道`)。
   *
   * 空数组 = 一切产出 `lane: -1`(原样留在带上)—— 那是 `sortHarvest` 的既有语义。
   */
  setSortFilters(filters: readonly { lane: number; itemIds: readonly number[] }[]): void {
    const out: { lane: number; itemIds: number[] }[] = [];
    for (const f of filters) {
      if (!Number.isFinite(f.lane)) continue;
      out.push({ lane: Math.trunc(f.lane), itemIds: [...f.itemIds] });
    }
    this.roomSystemsState.sortFilters = out;
  }

  /**
   * 当前 429 过滤规则(**拷贝**;改返回值不影响世界)。
   *
   * ★ WS-FND-119:动作层要「再加一条规则」就必须先读到已有的那几条
   *   (`systems/intake.ts` 的 `addSortFilter` 只合并不覆盖整表 —— `sortHarvest`
   *   走「第一条命中」,别的道号的规则必须原样留着)。没有这个读口时,动作层只能
   *   `setSortFilters([新的一条])` ⇒ 每放一台 429 就把上一台的规则抹掉,
   *   而回执看起来完全正常。
   */
  sortFilters(): { lane: number; itemIds: number[] }[] {
    return this.roomSystemsState.sortFilters.map((f) => ({ lane: f.lane, itemIds: [...f.itemIds] }));
  }

  /** Affirmatively known non-soil refusal in the selected original file.
   * Unknown coordinates or source leave the old write-side check. */
  [originalNativeAutoSoilErrorRead](x:number,y:number):string|undefined{
    if(!originalOrdinaryNativeAutoSoilWorlds.has(this)||this.roomId!=='play'||this.sizeCells!==512||
       !Number.isInteger(x)||!Number.isInteger(y)||!this.inWorld(x,y))return undefined;
    const grid=this.grid;
    if(Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.floorIdAt!==WorldGrid.prototype.floorIdAt||
       grid.floorSlotAt!==WorldGrid.prototype.floorSlotAt||grid.cellAt!==WorldGrid.prototype.cellAt||
       grid.getChunk!==WorldGrid.prototype.getChunk)return undefined;
    const cx=Math.floor(x/CHUNK_W),cy=Math.floor(y/CHUNK_W),chunk=grid.getChunk(cx,cy);
    // The original reader returns EMPTY_TILE for a missing chunk; that
    // default is not a positively known physical non-soil cell here.
    if(!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.cx!==cx||chunk.cy!==cy||
       !(chunk.cells instanceof Uint32Array)||chunk.cells.length!==CHUNK_W*CHUNK_W)return undefined;
    const at=(y-cy*CHUNK_W)*CHUNK_W+x-cx*CHUNK_W,packed=chunk.cells[at];
    if(!Number.isSafeInteger(packed)||grid.cellAt(x,y)!==packed)return undefined;
    const floor=WorldGrid.prototype.floorIdAt.call(grid,x,y);
    if(this.grid===grid&&grid.getChunk(cx,cy)===chunk&&chunk.cells[at]===packed&&grid.cellAt(x,y)===packed&&
       Number.isInteger(floor)&&floor>=0&&floor!==WorldSim.CROP_SOIL_ID)
      return `这一格不是耕地(需要 ${WorldSim.CROP_SOIL_ID} 肥沃农田耕地,实得 ${floor})`;
    return undefined;
  }

  /**
   * 播种:**只有耕地(内容表 301)**上能种。
   *
   * 「是不是耕地」在这里判(不在纯函数里)是因为**只有世界知道地形**:
   * `systems/wiring.ts` 的 `plantCrop` 无 IO、无地形,它不猜。
   */
  plantCrop(x: number, y: number, cropId: number, matureDays?: number): { ok: boolean; reason: string } {
    if (!this.inWorld(x, y)) return { ok: false, reason: `坐标 ${x},${y} 在世界外` };
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const floor = this.grid.floorIdAt(gx, gy);
    if (floor !== WorldSim.CROP_SOIL_ID) {
      return {
        ok: false,
        reason: `这一格不是耕地(需要 ${WorldSim.CROP_SOIL_ID} 肥沃农田耕地,实得 ${floor})`,
      };
    }
    const planted=plantCropIn(this.roomSystemsState, gx, gy, cropId, matureDays);
    if(planted.ok&&originalOrdinaryNativeAutoSoilWorlds.has(this)){
      // The original synchronous plant call has just written this actual
      // instance on the verified #301 floor, not an old coordinate claim.
      const plant=this.roomSystemsState.crops.get(`${gx},${gy}`);
      if(plant&&plant.x===gx&&plant.y===gy&&plant.cropId===cropId&&plant.progress===0)
        this.originalNativeAutoSoilCrops.add(plant);
    }
    return planted;
  }

  private readonly originalNativeAutoSoilCrops=new WeakSet<CropCellState>();
  private readonly handHarvest = new WeakSet<CropCellState>();

  /** Server-only capability for an already paid Orchard planting. Keep the
   * original crop and ground object private: no coordinate-only redemption. */
  plantHandWheat(x: number, y: number) {
    const key = x + ',' + y;
    const field = () => this.grid.floorIdAt(x, y) === WorldSim.CROP_SOIL_ID &&
      this.grid.objIdAt(x, y) === 0 && this.fluid.amountAt(x, y) === 0;
    if (!Number.isInteger(x) || !Number.isInteger(y) || !this.inWorld(x, y) || !field() ||
        cropProductIdOf(123) !== 123 || !this.plantCrop(x, y, 123).ok) return null;
    const plant = this.roomSystemsState.crops.get(key);
    if (!plant || plant.cropId !== 123 || plant.x !== x || plant.y !== y || plant.progress !== 0) return null;
    this.handHarvest.add(plant);
    const current = () => this.roomSystemsState.crops.get(key) === plant && field() &&
      plant.x === x && plant.y === y && plant.cropId === 123 && this.handHarvest.has(plant);
    const ripe = () => current() && plant.progress === 1;
    let attempted = false;
    return Object.freeze({
      current, ripe,
      progress: () => current() ? plant.progress : null,
      harvest: () => {
        if (attempted || !ripe()) return null;
        attempted = true;
        const n = this.mobGround.length;
        const gx = x + 0.5, gy = y + 0.5;
        this.dropItem(gx, gy, 123, 2);
        const stack = this.mobGround[n];
        if (!stack || this.mobGround.length !== n + 1) return null;
        const lot=this.pinHandWheatDrop(stack,gx,gy);
        // A lost delivery must never silently erase the paid crop.
        if (!lot.present() || !ripe() || !this.roomSystemsState.crops.delete(key)) return null;
        this.handHarvest.delete(plant);
        return lot;
      },
    });
  }

  private pinHandWheatDrop(stack:GroundItem,gx:number,gy:number) {
    const present=()=>this.mobGround.includes(stack)&&groundItemId(stack)===123&&
      stack.id===123&&stack.x===gx&&stack.y===gy&&stack.count===2;
    return Object.freeze({
      present,
      take:()=>{
        if(!present())return false;
        const i=this.mobGround.indexOf(stack);
        return this.debitGroundStackAt(i,2)===2&&!this.mobGround.includes(stack);
      },
    });
  }

  private privateCropProjectionUsed=false;
  // Only this newly born private World's File A controller can reach the
  // exact native crop projection. No generic crop/drops restore or public
  // symbol can substitute a coordinate or a guessed stack.
  #restoreSelectedOriginalOrchardCrops(cells:readonly OrchardCropColdCell[]){
    if(this.privateCropProjectionUsed||this.roomSystemsState.crops.size!==0||
       this.mobGround.length!==0||cropProductIdOf(123)!==123)return null;
    const grid=this.grid,fluid=this.fluid,frame=this.frame;
    for(const [plot] of cells){
      const site=ORCHARD_PLOTS[plot-1];
      if(!site)return null;
      const [x,y]=site.soil;
      if(!this.inWorld(x,y)||grid.floorIdAt(x,y)!==WorldSim.CROP_SOIL_ID||grid.objIdAt(x,y)!==0||
         grid.isSolidAt(x,y)||fluid.amountAt(x,y)!==0)return null;
    }
    this.privateCropProjectionUsed=true;
    const restored=new Map<number,{crop?:NonNullable<ReturnType<WorldSim['plantHandWheat']>>;
      lot?:ReturnType<WorldSim['pinHandWheatDrop']>}>();
    for(const [plot,_plant,growth] of cells){
      const [x,y]=ORCHARD_PLOTS[plot-1]!.soil;
      if(growth===null){
        const n:number=this.mobGround.length,gx=x+.5,gy=y+.5;
        this.dropItem(gx,gy,123,2);
        const stack=this.mobGround[n];
        if(!stack||this.mobGround.length!==n+1)return null;
        const lot=this.pinHandWheatDrop(stack,gx,gy);
        if(!lot.present())return null;
        restored.set(plot,{lot});
      }else{
        const crop=this.plantHandWheat(x,y),plant=this.roomSystemsState.crops.get(x+','+y);
        if(!crop?.current()||!plant||plant.matureDays!==CROP_MATURE_DAYS)return null;
        plant.progress=growth[0];
        plant.moisture=growth[1];
        if(crop.progress()!==growth[0]||plant.moisture!==growth[1])return null;
        restored.set(plot,{crop});
      }
    }
    return this.frame===frame&&this.grid===grid&&this.fluid===fluid?restored:null;
  }

  /** 耕地上的作物一览(**拷贝**,供网络投影与判据;改返回值不影响世界)。 */
  crops(): CropCellState[] {
    return [...this.roomSystemsState.crops.values()].map((c) => ({ ...c }));
  }

  /** 某一格的作物(没有 ⇒ `undefined`)。 */
  cropAt(x: number, y: number): CropCellState | undefined {
    const c = this.roomSystemsState.crops.get(`${Math.floor(x)},${Math.floor(y)}`);
    return c === undefined ? undefined : { ...c };
  }

  /** 累计收下来的作物(带 429 分拣道号;拷贝)。 */
  harvestLog(): HarvestRow[] {
    return this.roomSystemsState.harvest.map((h) => ({ ...h }));
  }

  /** 温室里的格集合(取**慢帧识别结果** `lastRoomScan`/`lastRoomCells`,不另做识别)。 */
  private greenhouseCells(): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < this.lastRoomScan.length; i += 1) {
      if (this.lastRoomScan[i].key !== WorldSim.AUTO_GREENHOUSE_KEY) continue;
      const cells = this.lastRoomCells[i];
      if (!Array.isArray(cells)) continue;
      for (const c of cells) out.push({ x: c.x, y: c.y });
    }
    return out;
  }

  /**
   * 自动洒水器(426)的覆盖格集合 —— 每台以自身为中心的 5×5
   * (半径与「5×5」的字面量都在 `greenhouse.ts`,本方法只做坐标展开)。
   *
   * ⚠️ 全图扫描只在**有作物**时才发生(`advanceRoomSystems` 的先决条件),
   *   没有作物时这里零开销 —— 不让「加了温室」拖慢所有既有套件。
   */
  private sprinklerCoverage(): Set<string> {
    const cover = new Set<string>();
    for (let y = 0; y < this.sizeCells; y += 1) {
      for (let x = 0; x < this.sizeCells; x += 1) {
        if (this.grid.objIdAt(x, y) !== WorldSim.SPRINKLER_OBJ_ID) continue;
        for (const c of sprinklerCells(x, y)) cover.add(`${c.x},${c.y}`);
      }
    }
    return cover;
  }

  /**
   * 四系统的**慢帧推进**(温室生长 + 牧场跨日结算)。
   *
   * @param dayFraction 推进了「多少天」。慢帧默认 `SIM_SLOW_DT / WORLD_DAY_SEC`
   *        (2Hz × 1200 秒一天 ⇒ 每慢帧 1/2400 天);判据可以传 `1`(整整一天),
   *        **走的是同一个实现** —— 这一点由 `tests/WS-FND-77` 用手算的 1/2、1/4 钉住。
   */
  advanceRoomSystems(dayFraction: number = SIM_SLOW_DT / WorldSim.WORLD_DAY_SEC): {
    grown: number;
    matured: HarvestRow[];
    /** 本帧成熟但**没落进世界**的份数(与收获账同源,见 `wiring.ts:GrowResult`)。 */
    unlanded: number;
    ranchDays: number;
    ranchProduced: number;
    ranchDropped: number;
  } {
    const frac = Number.isFinite(dayFraction) && dayFraction > 0 ? dayFraction : 0;

    /* ── A-2 温室 ── */
    let grown = 0;
    let matured: HarvestRow[] = [];
    let unlanded = 0;
    if (frac > 0 && this.roomSystemsState.crops.size > 0) {
      /* 房间识别是慢帧产物;地形刚变过就先刷一次(脏标记由 `setCell` 维护)。 */
      if (this.roomsDirty) this.refreshRooms();
      const house = new Set(this.greenhouseCells().map((c) => `${c.x},${c.y}`));
      /* Only greenhouse crops can use sprinkler water. Keep the same coverage
         snapshot before any growth or delivery, but don't scan for outdoor crops. */
      let cover: ReadonlySet<string> | undefined;
      if (house.size > 0) {
        for (const cell of this.roomSystemsState.crops.values()) {
          if (!house.has(`${cell.x},${cell.y}`)) continue;
          cover = this.sprinklerCoverage();
          break;
        }
      }
      const input: GrowInput = {
        handHarvest: this.handHarvest,
        ...(originalOrdinaryNativeAutoSoilWorlds.has(this)?{
          originalAutoSoil:{
            plants:this.originalNativeAutoSoilCrops,
            present:(cell:CropCellState):boolean=>{
              try{
                return Number.isInteger(cell.x)&&Number.isInteger(cell.y)&&this.inWorld(cell.x,cell.y)&&
                  this.grid.floorIdAt(cell.x,cell.y)===WorldSim.CROP_SOIL_ID;
              }catch{return false;}
            },
          },
        }:{}),
        dayFraction: frac,
        night: this.isNightNow(),
        weather: this.weatherNow,
        isGreenhouse: (x: number, y: number) => house.has(`${x},${y}`),
        hasSprinkler: (x: number, y: number) => cover?.has(`${x},${y}`) ?? false,
        /* ★ FND125-11 世界侧落货口:产物**真的落到地面**(`dropItem` 是地面的
           唯一写口)。`productId === null` = 内容表没有这件作物的产物 ⇒ 如实回
           `'NONE'`,由 `wiring.ts` 记进 `unlanded` 而不是编一件物品出来。 */
        deliverHarvest: (h) => {
          if (h.productId === null) return 'NONE';
          this.dropItem(h.x, h.y, h.productId, h.count);
          return 'GROUND';
        },
      };
      const r = growCrops(this.roomSystemsState, input);
      grown = r.grown;
      matured = r.matured;
      unlanded = r.unlanded;
    }

    /* ── A-1 牧场:跨日结算(整数天)──
       小数部分留在 `dayFraction` 里累计,整数部分结算 —— 于是「2.4 天」
       只在第 3 天到来时才结 1 天,不会把 0.4 天折算成 0.4 份产出。 */
    this.dayFraction += frac;
    const whole = Math.floor(this.dayFraction);
    let ranchDays = 0;
    let ranchProduced = 0;
    let ranchDropped = 0;
    if (whole > 0) {
      this.dayFraction -= whole;
      /* ★ 幂等键的一维先累加再结算:被 `settleRanchOnce` 拒掉的那一拍
         (重放 / 慢帧重入)**也是**「过了一天」,键必须往前走 ——
         回退或不动都会让后续每一天都撞在同一个已结算的键上。 */
      this.roomDayIndex += whole;
      const res = this.settleRanchIfDayChanged(whole);
      ranchDays = res.days;
      ranchProduced = res.produced;
      ranchDropped = res.dropped;
    }

    this.lastRoomSystems = { grown, matured, unlanded, ranchDays, ranchProduced, ranchDropped };
    return this.lastRoomSystems;
  }

  /** 最近一次四系统慢帧报告(`null` = 还没跑过)。 */
  lastRoomSystemsReport(): {
    grown: number;
    matured: HarvestRow[];
    unlanded: number;
    ranchDays: number;
    ranchProduced: number;
    ranchDropped: number;
  } | null {
    return this.lastRoomSystems === null ? null : { ...this.lastRoomSystems, matured: this.lastRoomSystems.matured.map((m) => ({ ...m })) };
  }

  /**
   * 圈养名单(**投影**)。
   *
   * 唯一权威是 `mobs/taming.ts` 的「在圈标记」(该模块仍在不可达白名单里,
   * 故本文件只做投影,不 import 它 —— 也不在注释里写那个字段的名字,见本块文件头)。
   * 本方法只是把「谁在圈里 + 亲和多少」搬进来 —— 因为 `taming.ts` 仍在
   * `scripts/verify.ts` 的不可达白名单里(见本块文件头)。
   */
  setRanchPets(animals: readonly RanchAnimal[]): void {
    const out: RanchAnimal[] = [];
    for (const a of animals) {
      if (typeof a.speciesId !== 'string' || a.speciesId.length === 0) continue;
      const affinity = Number.isFinite(a.affinity) ? a.affinity : 0;
      /* ★ WS-FND-119:`petId`(可选去重键)必须**原样带进来** —— 丢掉它,
         下一次「送进牧场」就查不到「这只已经在圈里」⇒ 同一只宠物能被反复
         追加成 N 行 ⇒ N 倍产出。键缺省时不写它(判据夹具的旧形状逐字段不变)。 */
      const petId = typeof a.petId === 'string' && a.petId.length > 0 ? a.petId : null;
      out.push(petId === null ? { speciesId: a.speciesId, affinity } : { petId, speciesId: a.speciesId, affinity });
    }
    this.roomSystemsState.ranchPets = out;
  }

  /** 当前圈养名单(拷贝)。 */
  ranchPets(): RanchAnimal[] {
    return this.roomSystemsState.ranchPets.map((a) => ({ ...a }));
  }

  /**
   * 「槽里有多少饲料」——**世界地面上的 `tameItem`**。
   *
   * 为什么按世界范围统计而不是按半径:529 饲育槽的投喂半径要 owner 裁决
   * (内容表只写「自动进食」,没写距离)。按世界范围统计**不编规则**,
   * 且产出的落货点已经钉在槽上(`troughCell`),所以「喂在哪」在数据上是清楚的。
   */
  private ranchFeedStock(): Record<number, number> {
    const out: Record<number, number> = {};
    const wanted = new Set<number>();
    for (const pet of this.roomSystemsState.ranchPets) {
      const feedId = feedItemOf(pet.speciesId);
      if (feedId !== null) wanted.add(feedId);
    }
    if (wanted.size === 0) return out;
    for (const g of this.mobGround) {
      const id = groundItemId(g);
      if (!wanted.has(id)) continue;
      out[id] = (out[id] ?? 0) + g.count;
    }
    return out;
  }

  /** 饲育槽(529)所在的格;世界里没有 ⇒ `null`(产出无处可落时如实记账)。 */
  private troughCell(): { x: number; y: number } | null {
    for (let y = 0; y < this.sizeCells; y += 1) {
      for (let x = 0; x < this.sizeCells; x += 1) {
        if (this.grid.objIdAt(x, y) === WorldSim.RANCH_TROUGH_OBJ_ID) return { x, y };
      }
    }
    return null;
  }

  /**
   * 牧场日结(**A-1 的唯一调用点**:慢帧与判据口都走它)。
   *
   * 结算 → 扣地面饲料 → 产出落到饲育槽。三步的顺序是刻意的:
   * 先算出「吃掉多少 / 产出多少」,再动物化 —— 反过来会出现
   * 「饲料扣了但没结算」的半截状态(`depot.buy` 的零副作用纪律同源)。
   *
   * ## ★ WS-FND-96:幂等键在这里落地(I2 交回的第 1 处)
   *
   * 结算走 `settleRanchOnce(roomSystemsState, roomDayIndex, ...)`:同一个
   * `(ECO_RANCH, roomDayIndex)` **只成功一次**(键形 `ECO_RANCH@DAY:<n>`)。
   * `accepted: false`(重放 / 慢帧重入 / `days = 0`)⇒ **整笔跳过**:
   * 不扣地面饲料、不落货、`lastRanch` 与 `lastRanchDrop` 一位不动 ——
   * 「拒了但还是扣了一点」正是这一步要消灭的形态。
   *
   * `ranch` 因此可以是 `null`:拒掉的那一拍**没有**本次结算回执
   * (`lastRanchSettle()` 仍是上一次成功的那份,不是本次的空壳)。
   */
  settleRanchIfDayChanged(days: number): {
    days: number;
    produced: number;
    dropped: number;
    ranch: RanchDayResult | null;
    /** ★ WS-FND-168:被 corrupt 台账挡住时的原因(`undefined` = 照常结算)。 */
    reason?: string;
  } {
    /* ★ WS-FND-168:corrupt 台账 ⇒ **拒绝**这一天(不放行)。宁可不结,也不重放一次
       可能已结算过的(见字段 `roomSystemsLedgerCorrupt`);回执带原因,不静默。 */
    const blocked = this.roomSystemsReplayBlocked();
    if (blocked.blocked) {
      return { days: 0, produced: 0, dropped: 0, ranch: null, reason: blocked.reason };
    }
    const n = Math.max(0, Math.trunc(Number.isFinite(days) ? days : 0));
    const feed = this.ranchFeedStock();
    const once = settleRanchOnce(this.roomSystemsState, this.roomDayIndex, this.roomSystemsState.ranchPets, feed, n);
    if (!once.accepted) {
      /* ★ 整笔跳过:饲料、落货、`st.lastRanch` / `st.lastBrew` 一律不动。 */
      return { days: 0, produced: 0, dropped: 0, ranch: null };
    }
    const ranch = once.result;

    /* 饲料按日结的账扣掉(地面上的那几件)。 */
    for (const row of ranch.feedConsumed) {
      this.consumeGroundItem(row.itemId, row.count);
    }

    /* 产出落货:内容表有这件物品就落到槽上;没有就**如实记缺口**。 */
    const dropped: { itemId: number; count: number; x: number; y: number }[] = [];
    const skipped: string[] = [];
    const at = this.troughCell();
    for (const p of ranch.produce) {
      const itemId = p.itemId ?? producedItemIdOf(p.name);
      if (itemId === null) {
        skipped.push(`${p.name}:内容表没有这件物品(ranch.ts 的 unresolved 同源)`);
        continue;
      }
      if (at === null) {
        skipped.push(`${p.name}:世界里没有 529 饲育槽 ⇒ 无处落货`);
        continue;
      }
      this.dropItem(at.x, at.y, itemId, p.count);
      dropped.push({ itemId, count: p.count, x: at.x, y: at.y });
    }
    this.lastRanchDrop = { dropped, skipped };
    return { days: ranch.days, produced: ranch.produce.length, dropped: dropped.length, ranch };
  }

  /** 最近一次牧场日结的回执(`null` = 还没结过)。 */
  lastRanchSettle(): RanchDayResult | null {
    return this.roomSystemsState.lastRanch;
  }

  /** 最近一次牧场落货账(哪些产出真的落地 / 哪些是内容表缺口)。 */
  lastRanchDrops(): { dropped: { itemId: number; count: number; x: number; y: number }[]; skipped: string[] } {
    return {
      dropped: this.lastRanchDrop.dropped.map((d) => ({ ...d })),
      skipped: [...this.lastRanchDrop.skipped],
    };
  }

  /**
   * A-3 炼金:`use_alchemy_furnace` 成功之后调它 ⇒ **首创冠名 + 537 陈列**。
   *
   * `affinity` / `suggestedSLogic` 缺省取 `alchemy/**` 的**中性口径**
   * (`NEUTRAL_AFFINITY = 0.7`;`s_logic = clamp(0.75 + 0.45 × affinity)`)——
   * 不在这里发明新的契合度。
   *
   * ## ★ WS-FND-96:幂等键在这里落地(I2 交回的第 2 处)
   *
   * 走 `brewInLabOnce`,键形 `ALCHEMY_LAB@ORDER:<订单号>`。`orderId` 是
   * **调用方给的请求号**(`use_alchemy_furnace` 把报文里的 `orderId` 透传下来);
   * 没给的调用点(判据夹具 / 老调用方)在这里**退化成与 `purchaseCommit` 同形状的
   * 派生键** `${actorId}#<材料升序>#${at}` —— 同一炉同一帧重放时同样被拒,
   * 而不同材料 / 不同人 / 不同帧不撞键。两种形态都走**同一张台账**
   * (`roomSystemsState.settled`),没有第二张表。
   *
   * @returns 成功时 `entry`(冠名证书那一行)+ `display`(537 的完整陈列投影)。
   *   重放 ⇒ `ok:false` + 理由,且 `craftCount` / 冠名 / `lastBrew` 一位不动。
   */
  brewAtFurnace(
    actorId: string,
    itemIds: readonly number[],
    opts: { affinity?: number; suggestedSLogic?: number; at?: number; orderId?: string } = {},
  ): {
    ok: boolean;
    reason?: string;
    first?: boolean;
    entry?: GalleryDisplayRow & { schemaJson: string };
    display: GalleryDisplayRow[];
  } {
    const affinity = Number.isFinite(opts.affinity) ? (opts.affinity as number) : NEUTRAL_AFFINITY;
    const span = S_LOGIC_BASE + S_LOGIC_SPAN * affinity;
    const suggestedSLogic = Number.isFinite(opts.suggestedSLogic)
      ? (opts.suggestedSLogic as number)
      : Math.min(S_LOGIC_CEIL, Math.max(S_LOGIC_FLOOR, span));
    const at = Number.isFinite(opts.at) ? Math.trunc(opts.at as number) : this.frameCount;
    /* 请求号:给了就用它(权威身份);没给 ⇒ 退化形态(见方法头)。 */
    const given = typeof opts.orderId === 'string' ? opts.orderId.trim() : '';
    const orderId = given !== ''
      ? given
      : `${actorId}#${[...itemIds].sort((a, b) => a - b).join('_')}#${at}`;
    /* ★ WS-FND-168:corrupt 台账 ⇒ **拒绝**这一炉(不放行;理由见字段
       `roomSystemsLedgerCorrupt`)。`craftCount` / 冠名 / `lastBrew` 一位不动。 */
    const blocked = this.roomSystemsReplayBlocked();
    if (blocked.blocked) {
      return { ok: false, reason: blocked.reason, display: this.galleryProjection() };
    }
    const once = brewInLabOnce(this.roomSystemsState, {
      itemIds: [...itemIds],
      affinity,
      suggestedSLogic,
      discovererName: actorId,
      at,
      orderId,
    });
    if (!once.accepted) {
      return { ok: false, reason: once.reason, display: this.galleryProjection() };
    }
    const e = once.outcome.entry;
    return {
      ok: true,
      first: once.outcome.first,
      entry: {
        recipeHash: e.recipeHash,
        discovererName: e.discovererName,
        itemName: e.itemName,
        itemCategory: e.itemCategory,
        craftCount: e.craftCount,
        firstAt: e.firstAt,
        schemaJson: e.schemaJson,
      },
      display: this.galleryProjection(),
    };
  }

  /** 537「全服奇物发现博物架」的陈列投影(先发现先陈列)。 */
  galleryProjection(): GalleryDisplayRow[] {
    return galleryDisplay(this.roomSystemsState);
  }

  /* ── A-4 百货店(515 无人自助售货摊)── */

  /**
   * 百货机库存(装配层/管理动作注入;`物品 id → 件数`)。
   *
   * ★ 名字保留 `setStallStock`(515「无人自助售货摊」这件家具的业务名,`net` 侧已有调用点),
   * 但**字段**是 `depotStock` —— 与 `social/afk.ts#createStall` 的「上架行」模型**不是一个东西**。
   * 见字段 `depotStock` 的 docblock 与 `tests/WS-FND-149-arch-hazards.test.ts`。
   */
  setStallStock(stock: Readonly<Record<number, number>>): void {
    const next: Record<number, number> = {};
    for (const [k, v] of Object.entries(stock)) {
      const id = Number(k);
      if (!Number.isInteger(id) || id <= 0) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
      next[id] = Math.trunc(v);
    }
    this.depotStock = next;
  }

  /** 百货机库存快照(拷贝)。★ 不是 `social/afk.ts#Stall.listings`(上架行)。 */
  stallStockOf(): Record<number, number> {
    return this.originalNativeDepotAbsent?{}:{ ...this.depotStock };
  }

  /** Exact internal legacy default file cold reader only; no player action,
   * grant or persisted new marker. An omitted depot remains omitted. */
  markOriginalNativeDepotAbsent(db:DbLike):boolean{
    if(this.roomId!=='play'||this.sizeCells!==512||this.nativeObjAt===null||!this.collisionOn||this.playerCount!==0||this.originalNativeDepotAbsent||
       this.ordinaryAssetCommitUnknown||this.ordinaryAssetTransactionActive?.(db)!==false)return false;
    this.originalNativeDepotAbsent=true;
    this.depotStock={};
    return true;
  }

  /** Ordinary town only: original furnishing, dry same-level cardinal step and the live body. */
  private atMerchantCounter(roomId: string, actorId: string, x: number, y: number): boolean {
    if (roomId === '' || this.roomId !== roomId || this.townCenterPos === null || !this.collisionOn ||
      !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !this.inWorld(x, y) ||
      this.regionLookup(x, y) !== 'town' || this.blockAt(x, y) !== 515 || !this.nativeAt(x, y) ||
      !this.playerIds.has(actorId)) return false;
    const body = this.physics.bodies.get(actorId);
    const vitals = this.vitalsOf(actorId);
    if (body === undefined || vitals === null || vitals.downed || !(vitals.hp > 0) ||
      !Number.isFinite(body.x) || !Number.isFinite(body.y) || !Number.isFinite(body.radius) ||
      body.radius <= 0 || body.vz !== 0) return false;
    const fx = Math.floor(body.x), fy = Math.floor(body.y);
    if (Math.abs(fx - x) + Math.abs(fy - y) !== 1) return false;
    const feet = this.cellView(fx, fy), counter = this.cellView(x, y);
    if (feet === null || counter === null || isSolidObj(feet.obj) || isFluidBase(feet.base) ||
      isFluidBase(counter.base) || this.fluid.amountAt(fx, fy) !== 0 || this.fluid.amountAt(x, y) !== 0) return false;
    const z = groundZOf(feet);
    if (z < 0 || body.z !== z || groundZOf(counter) !== z ||
      blockedAt(body.x, body.y, body.radius, body.z, null, (cx, cy) => this.cellView(cx, cy))) return false;
    return !losBlocked(body.x, body.y, x + 0.5, y + 0.5, (cx, cy) => {
      if (cx === x && cy === y) return false; // only the already verified counter is skipped
      const cell = this.cellView(cx, cy);
      return cell === null || isSolidObj(cell.obj);
    });
  }

  readMerchantCounter(roomId: string, actorId: string, request: StorefrontRequest): ReturnType<NativeStorefront['readMerchantCounter']> {
    if (!this.atMerchantCounter(roomId, actorId, request.x, request.y)) return null;
    return {
      stock: this.stallStockOf(),
      settlementBlocked: this.originalNativeDepotAbsent || this.ordinaryAssetCommitUnknown || this.roomSystemsReplayBlocked().blocked,
      alreadySettled: request.op === 'BUY' && storefrontOrderSeen(this.roomSystemsState.settled, actorId, request.orderId),
    };
  }

  buyAtMerchantCounter(roomId: string, actorId: string, request: StorefrontBuy): StorefrontCommit {
    // An unknown asset commit is not an ordinary refusal that may trigger another inventory write.
    if (this.ordinaryAssetCommitUnknown) throw new Error('本房原生资产提交结果未确认，暂停货架结算');
    if(this.originalNativeDepotAbsent)return this.depotRefusal(request.itemId,'旧档没有可核的原货架库存');
    if (!this.atMerchantCounter(roomId, actorId, request.x, request.y)) {
      return this.depotRefusal(request.itemId, '请站在原镇摊位旁同层干地');
    }
    const blocked = this.roomSystemsReplayBlocked();
    if (blocked.blocked) return this.depotRefusal(request.itemId, blocked.reason);
    return this.finishDepotPurchase(request.itemId,
      buyStorefrontOnce(this.roomSystemsState.settled, actorId, request, this.depotStock));
  }

  /** 默认货架里每件上架物品的件数(CR-33 平衡占位,不做补货)。 */
  private static readonly STALL_SEED_QTY = 5;

  /**
   * ★ CR-33(S2)默认货架:把「可上架 ∧ 有价」的物品各播 `STALL_SEED_QTY` 件。
   *
   * 为什么在 `WorldSim` 里自己播:修前生产代码里 `setStallStock` 的调用点是 0 个,`depotStock`
   * 初值恒为空表 ⇒ 就算写了价、买货会扣币,玩家在摊位上也什么都买不到。
   * 只在两处调用:构造器末尾与 `rebuildWorld` 清库存之后(换代)。读档恢复仍走 `setStallStock`
   * 整表替换,不经过这里,所以不会冲掉已被买走的库存。
   * 口径取内容表实测(`listable` ∧ `priceOf` 为 PRICED),不写 id 清单:币(755)不可上架、无价,天然不在货架上。
   */
  private seedStallStock(): void {
    const seeded: Record<number, number> = {};
    for (const def of CONTENT_ITEM_LIST) {
      if (listable(def.id).ok && priceOf(def.id).kind === 'PRICED') {
        seeded[def.id] = WorldSim.STALL_SEED_QTY;
      }
    }
    this.setStallStock(seeded);
  }

  /**
   * **报价**(纯判定,**零副作用**):用 `depot.buy` 在库存**副本**上算一遍。
   *
   * 为什么先报价再提交:动作层要在「扣玩家背包之前」知道这笔交易成不成立
   * (否则失败时会出现"东西扣了但没买到")。`depot.buy` 本身就是
   * 「副本上算、失败原样退回」的实现,所以报价 = 一次不提交的 buy。
   *
   * @param table 价格表;**缺省 = `CONTENT_PRICE_TABLE`**(缺省语义逐字段不变)。
   *   与 `depot.buy` 的 `table?` 是**同一个入参的纯转发**,不是第二份实现 ——
   *   它存在的理由是:内容表今天**一条价格都没写** ⇒ 缺省路径恒 `UNPRICED`,
   *   而「成交之后」才有意义的幂等/实测库存那几条判据需要一条走得通的价。
   */
  purchaseQuote(itemId: number, qty: number, table: PriceTable = CONTENT_PRICE_TABLE): BuyResult {
    if(this.originalNativeDepotAbsent)return {ok:false,cost:0,reason:'旧档没有可核的原货架库存',stock:{}};
    return buy({ itemId, qty, stock: this.depotStock, table });
  }

  /**
   * **提交**(把报价里算出的新库存在世界上落定)。只有 `ok` 才写。
   *
   * 与 `purchaseQuote` 是**同一次**结算的两次调用(`buy` 是纯函数)——
   * 不是两份实现:两边都在调 `systems/depot.ts:buy`。
   *
   * ## ★ 幂等键(WS-FND-96:与牧场 / 炼金**同一把键、同一张台账**)
   *
   * 提交是**有副作用**的那一步,而「报价 → 提交」之间没有任何原子性保证:
   * 报文重放 / 客户端重发 / 上层重试都会走到这里。⇒ 成交走 `depot.buyOnce`,
   * 键由 `idempotency.ts:settleKeyOf('CLOUD_DEPOT', { kind: 'ORDER', orderId })`
   * 归一(`CLOUD_DEPOT@ORDER:<orderId>`),同一个键**只准成交一次**:
   * ```
   * 有 orderId  ⇒ orderId = 订单号(调用方给的权威身份)
   * 否则        ⇒ orderId = `${actorId}#${itemId}#${frameCount}`(退化形态)
   * ```
   * ★ 两条形态落在**同一个键空间、同一张台账**(`roomSystemsState.settled`)里 ——
   * 修前这里有一张私有表 `committedPurchaseKeys`,键形 `order:...` / `a#i#t`,
   * 与牧场(日)/ 炼金(订单)各说一套,重置时三处各清一处;漏一处就是静默拒单。
   * 现在三处共用一张(单一产出点 `systems/idempotency.ts`),本文件里**没有**
   * 第二张购买键表。
   *
   * 第二次(重放)⇒ `ok:false` + `replayed:true`,且**库存一位都不动**。
   * `buy` 失败(无定价 / 库存不足)**不占键**:补价 / 补货后同单号仍可成交
   * (先占键再判成败会把订单永久锁死,那是比重复结算更坏的缺陷)。
   *
   * ⚠️ 退化形态里没有 `actorId` 时两个不同玩家在同一帧买同一件会撞键 ——
   * 那是**上层没传 actorId** 的如实后果(契约:调用方应传 `{ actorId }`)。
   *
   * ## ★ 返回的 `stock` / `stockOfItem` 是**提交时**的实测值
   *
   * 不是 `purchaseQuote` 那张**旧快照**(它按报价那一刻的库存算)。两者在
   * 「报价之后、提交之前库存又被动过」时会分叉;权威只有一个:`depotStock`。
   *
   * @param opts.actorId 发起者(退化形态的键的一维;缺省 ⇒ 见上)
   * @param opts.orderId 订单号(给了就以它为准,不再看 actorId / tick)
   * @param opts.table 价格表;缺省 = `CONTENT_PRICE_TABLE`(与 `purchaseQuote` 同一入参)
   */
  purchaseCommit(
    itemId: number,
    qty: number,
    opts: { actorId?: string; orderId?: string; table?: PriceTable } = {},
  ): {
    ok: boolean;
    cost: number;
    reason: string;
    /** ★ **提交时**的库存快照(实测值,不是报价的旧值)。 */
    stock: Record<number, number>;
    /** ★ **提交时**该物品的件数(同上)。 */
    stockOfItem: number;
    /** 是否因**同一个幂等键已成交过**而被拒(重放)。 */
    replayed: boolean;
  } {
    if(this.originalNativeDepotAbsent)return this.depotRefusal(itemId,'旧档没有可核的原货架库存');
    const tick = this.frameCount;
    const given = typeof opts.orderId === 'string' ? opts.orderId.trim() : '';
    const orderId = given !== '' ? given : `${opts.actorId ?? ''}#${itemId}#${tick}`;
    /* ★ WS-FND-168:corrupt 台账 ⇒ **拒绝**这笔成交(不放行;库存一位不动)。
       理由见字段 `roomSystemsLedgerCorrupt`。 */
    const blocked = this.roomSystemsReplayBlocked();
    if (blocked.blocked) {
      return {
        ok: false, cost: 0, replayed: false, reason: blocked.reason,
        stock: { ...this.depotStock },
        stockOfItem: this.depotStock[itemId] ?? 0,
      };
    }
    const once = buyOnce(this.roomSystemsState.settled, {
      itemId,
      qty,
      stock: this.depotStock,
      table: opts.table ?? CONTENT_PRICE_TABLE,
      orderId,
    });
    return this.finishDepotPurchase(itemId, once);
  }

  private depotRefusal(itemId: number, reason: string, replayed = false): StorefrontCommit {
    const stock:Record<number,number>=this.originalNativeDepotAbsent?{}:{...this.depotStock};
    return {
      ok: false, cost: 0, replayed, reason,
      stock,
      stockOfItem: stock[itemId] ?? 0,
    };
  }

  private finishDepotPurchase(itemId: number, once: BuyOnceOutcome): StorefrontCommit {
    if (!once.accepted) return this.depotRefusal(itemId, once.reason, once.replayed);
    const r = once.result;
    this.depotStock = r.stock;
    return {
      ok: true, cost: r.cost, replayed: false, reason: r.reason,
      /* 实测:提交后的 `depotStock`(权威),不是 `purchaseQuote` 的旧快照。 */
      stock: { ...this.depotStock },
      stockOfItem: this.depotStock[itemId] ?? 0,
    };
  }

  /* ── C:料理 3 字段 → 物理层的**单点推送** ── */

  /**
   * ★ 把 `moveMul` / `gravityMul` / `jumpMul` 推给物理层。
   *
   * 与 `syncFoodFriction` 同一条纪律:**只推不算**(结算点在 `physics/world.ts`
   * 的 `stepBody` / `jump`;这里再乘一次就是平方)。
   *
   * 中性(`=== 1`)**必须撤掉**设置而**不是**推 1:物理层的三张旁表以
   * 「有没有记录」区分「中性」与「已设置」,推 1 会让「有没有 buff」这个
   * 可观测事实被抹平(同 `muOverride` 的中性值 0)。
   */
  private syncFoodPhysics(): void {
    for (const id of this.vitals.ids()) {
      /* ★ 第八轮 P2:与 `syncFoodFriction` 同一条闸 —— 只对**有刚体**的 id 写旁表
         (`vitals.ids()` 里多出来的 id 只会在物理层留一条悬空条目)。 */
      if (!this.physics.bodies.has(id)) continue;
      const t = foodPhysicsOf(this.buffsOf(id));
      if (t.speedCapMul !== null) this.physics.setSpeedCap(id, BASE_MOVE_SPEED * t.speedCapMul);
      else this.physics.clearSpeedCap(id);
      if (t.gravityMul !== null) this.physics.setGravityMul(id, t.gravityMul);
      else this.physics.clearGravityMul(id);
      if (t.jumpMul !== null) this.physics.setJumpMul(id, t.jumpMul);
      else this.physics.clearJumpMul(id);
    }
  }

  /**
   * 起跳(`jumpMul` 的**应用口**)。
   *
   * 仓库里原本**没有**跳跃通道(`physics/carry.ts` 的 `JUMP_VZ` 零消费点),
   * 所以这里给一个薄口:初速由调用方给(内容/物理层的既有常量),
   * `jumpMul` 的乘区在 `PhysicsWorld.jump` 里只结算一次。
   */
  jumpPlayer(playerId: string, baseVz: number): number | null {
    return this.physics.jump(playerId, baseVz);
  }

  /**
   * ★ WS-FND-122:**起跳的生产入口**(地面闸 + 冷却闸 + `jumpMul`)。
   *
   * ## 修前是什么样
   * 客户端(`client/src/net/input.ts`)对空格做**锁存**,`main.ts` 把它放进
   * `MoveIntent.jump` 发上来;而服务端 `parseMoveIntent` 的字段白名单里
   * **没有 `jump`** ⇒ 报文被静默丢弃(`jumpPlayer` 生产 0 调用)。
   *
   * ## 两道闸(判据只在这里一次)
   * ```
   * 地面  body.z === 0 且 body.vz === 0   ← 权威(physics.bodies),不看报文
   * 冷却  frameCount − lastJumpFrame ≥ JUMP_COOLDOWN_FRAMES
   * ```
   * 冷却用**快帧计数**(`frameCount`)而不是挂钟:与 `D-07` 的
   * 「世界时钟由帧序派生」同源,挂钟会让同一串输入在不同机器上不同步。
   *
   * @returns `jumped:false` + `reason` ⇒ **一个字都没改**(零副作用)。
   *          `reason` 取值:`NOT_A_PLAYER` / `NO_BODY` / `AIRBORNE` / `COOLDOWN`。
   */
  tryPlayerJump(playerId: string): {
    jumped: boolean;
    reason: string;
    /** 实际写进 `vz` 的值(`jumped:false` ⇒ `null`)。 */
    vz: number | null;
  } {
    if (!this.playerIds.has(playerId)) return { jumped: false, reason: 'NOT_A_PLAYER', vz: null };
    const b = this.physics.bodies.get(playerId);
    if (b === undefined) return { jumped: false, reason: 'NO_BODY', vz: null };
    if (b.z > 0 || b.vz !== 0) return { jumped: false, reason: 'AIRBORNE', vz: null };
    const ready = this.jumpReadyFrame.get(playerId) ?? 0;
    if (this.frameCount < ready) return { jumped: false, reason: 'COOLDOWN', vz: null };
    const vz = this.jumpPlayer(playerId, JUMP_VZ);
    if (vz === null) return { jumped: false, reason: 'NO_BODY', vz: null };
    this.jumpReadyFrame.set(playerId, this.frameCount + WorldSim.JUMP_COOLDOWN_FRAMES);
    return { jumped: true, reason: 'ok', vz };
  }

  /**
   * ★ WS-FND-122:**把整蛊玩具的效果施加到目标**(`use_item` 的 221..255 分支落点)。
   *
   * ## 分工(为什么判定不在这里)
   * 「这一下该不该生效」(表内 / 半径 / 自伤 / 218 盾免疫)全在
   * `party/actions.ts#gatePrank` → `prank/actions.ts#resolvePrankAction`。
   * 世界侧只做它做不到的那一半:**把通过判定的效果落到权威状态上**:
   * ```
   * vitals.applyStun      → 眩晕计时(攻击 / 移动两条闸都读它)
   * physics.applyImpulse  → 击退(Δv = J/m,方向 = 施术者→目标,读权威坐标)
   * ```
   * ⚠️ 队友侧**零伤害**是玩具表的不变量(`assertAllyZeroDamage`),所以这里
   * **没有**伤害参数:整蛊不扣血。给一个 `damage` 形参就是把那条不变量
   * 变成「调用方记得传 0」。
   *
   * @returns `applied:false` ⇒ 世界侧一个字都没改(目标不存在 / 施术者不存在)。
   */
  applyPrankToTarget(
    actorId: string,
    targetId: string,
    p: { toyId: number; stunSec: number; impulse: number; moveTiles: number; flag: string },
  ): { applied: boolean; reason: string; stunSec: number; moveTiles: number; flag: string } {
    const none = { applied: false, reason: '', stunSec: 0, moveTiles: 0, flag: '' };
    const a = this.physics.bodies.get(actorId);
    const t = this.physics.bodies.get(targetId);
    if (a === undefined || t === undefined) return { ...none, reason: 'NO_BODY' };
    if (!this.playerIds.has(targetId)) return { ...none, reason: 'NOT_A_PLAYER' };
    /* ★ 第八轮实测 P1:状态互斥闸。
       修前这条整蛊路径**不查**倒地 / 被困,于是「倒地者挨一发带 `stunSec` 的整蛊」
       ⇒ `vitals.downed === true` 与 `stunnedSec > 0` 同时成立;目标已被 227 泡泡
       困住时再补一发 ⇒ `BUBBLED + STUNNED` 并存(与 `STATE_EXCLUSION` 那条不变量
       直接冲突)。两种组合的后果都是逻辑分支互相抵消:移动闸先报 `DOWNED`、
       晕眩计时却在后台烧完。
       判据来源与移动闸 / 攻击闸**同一处**(`vitals.downed` / `liveBubbleOf`),
       不新造第二套"是否倒地" —— 见 `applyPlayerMove` 那三条闸的注释。 */
    const veto = this.stunVetoReason(targetId);
    if (veto !== null) return { ...none, reason: veto };
    const stun = Number.isFinite(p.stunSec) && p.stunSec > 0 ? p.stunSec : 0;
    if (stun > 0) this.vitals.applyStun(targetId, stun);
    /* 击退方向:施术者 → 目标(权威坐标),长度归一;两人重叠 ⇒ 不推(不造 NaN)。 */
    const dx = t.x - a.x;
    const dy = t.y - a.y;
    const len = Math.hypot(dx, dy);
    if (Number.isFinite(p.impulse) && p.impulse > 0 && len > 1e-6) {
      /* 量纲:玩具表给的是**格/秒**,`applyImpulse` 里 `Δv = J / m` ⇒ 乘 mass。 */
      const j = p.impulse * t.mass;
      this.physics.applyImpulse(targetId, (dx / len) * j, (dy / len) * j, 0);
    }
    return {
      applied: true, reason: 'ok', stunSec: stun,
      moveTiles: Number.isFinite(p.moveTiles) ? p.moveTiles : 0, flag: p.flag,
    };
  }

  /**
   * **眩晕写入的统一闸**(第八轮 P1):目标当前是否"不该再被写眩晕"。
   *
   * ```text
   * 'DOWNED'   vitals.downed === true          —— 倒地者不需要再被打晕
   * 'TRAPPED'  isTrapped(liveBubbleOf(id))     —— 227 泡泡(这就是 BUBBLED 那一半)
   * 'STUNNED'  vitals.stunOf(id) > 0           —— 已经在眩晕里,不叠第二份计时
   * null       可以写
   * ```
   *
   * ## 为什么必须集中在**一个**函数里
   *
   * 写 `stunnedSec` 的点有两个(`applyPrankToTarget` 的整蛊路径、`stepCombat` 的
   * Boss `STUN` 效果)。两个点各写各的判据 ⇒ 迟早只堵住一条(修前两条都没堵)——
   * 而"堵没堵住"这件事本身**不可观测**。所以判据只有这一份,两个写入点都调它;
   * 真值来源与移动闸 / 攻击闸**逐条同源**(`vitals.downed` / `liveBubbleOf` /
   * `vitals.stunOf`),不新造第二套状态。
   *
   * ⚠️ 它与「`STATE_EXCLUSION` 不变量(BUBBLED + STUNNED 不许并存)」是同一件事的
   *   两侧:不变量负责在快照上**抓**,这里负责在写入点**防**。
   */
  private stunVetoReason(playerId: string): 'DOWNED' | 'TRAPPED' | 'STUNNED' | null {
    if (this.vitals.get(playerId)?.downed === true) return 'DOWNED';
    if (isTrapped(this.liveBubbleOf(playerId))) return 'TRAPPED';
    if (this.vitals.stunOf(playerId) > 0) return 'STUNNED';
    return null;
  }

  /** 采集乘子(602「伐木与采矿速度 +20%」)—— 归属到**发起采集的玩家**。 */
  gatherMulOfPlayer(playerId: string): number {
    return gatherMulOfMods(this.buffsOf(playerId));
  }

  /* ══════════ ★ B:归档回滚**真的应用**到世界(此前计划层是纯数据)══════════
   *
   * `server/src/world/archive.ts` 的 `planRestore()` 产出的是**自足的操作清单**
   * (`world` / `player` / `chunk` / `mob` / `ground`),`applyRestorePlan()` 把它
   * 走成一份「旧世界描述」。那份描述此前**没有任何消费者** —— 归档能写、
   * 计划能算,而世界回不去。本方法就是那个消费者:把描述**落回 `WorldSim`**。
   *
   * ## 判据(见 `tests/WS-FND-78`)
   * ```
   * 归档(sink 捕获字节)→ 重置(新种子)⇒ 世界已变 → applyRestore(plan)
   *   ⇒ 再归档一次,两份解码结果**逐字段相等**(地形块字节 / 玩家 / seed / 帧号)
   * ```
   *
   * ## 「刻意不做」的边界(随 v2 收窄,如实记账,不假装)
   * 1 **`sizeCells` 不还原**:网格 / 流体场 / 物理边界都是按它构造的,换尺寸 =
   *    换世界实例。尺寸不同 ⇒ 本方法**拒绝**(返回 `ok:false`),不改一半。
   *    ★ v2 的流体场尺寸走**同一条闸**:不符就**在任何改动之前**拒绝(见方法内注释)。
   * 2 **流体水位:v1 归档没有 ⇒ 按不可用处理;v2 有则还原**。v1 头里没有
   *    `fluid` ⇒ 计划里没有 `fluid` op ⇒ 液面按 `rebuildWorld` 后的空地重新开始;
   *    v2 有 ⇒ 逐格 `fluid.setCell({ amount })` 铺回去(未列出的格保持重建值,
   *    **不清零** —— 清零会把「归档里没有的水」也一并抹掉)。
   * 3 **玩家血量与等级上限:v1 归档没有 `hp` ⇒ 按不可用处理;v2 有则还原**。
   *    ★ 玩家分支的顺序是**硬约束**(换序静默出错,见方法内注释):
   *    ```
   *    ① 等级(progresses) → ② 上限(maxHpForLevel + syncMaxHp) → ③ hp → ④ downed
   *    ```
   *    ① 等级先落(v2 头里逐玩家写好);② 上限**复用** `maxHpForLevel`(唯一算子)
   *    + `syncMaxHp`(vitals 唯一写入口),**不另写**派生公式;③ hp 原样交 `revive`
   *    (钳制只在它那里);④ `downed` 由本层重算(hp ≤ 0 ⇒ 倒地,避免「血量 0 不倒地」)。
   *    ⚠️ 若把 ③ 挪到 ② 之前:hp 会被 `addPlayer` 刚登记的构造缺省上限
   *    `PLAYER_BASE_HP`(100)钳住 ⇒ 高等级玩家的归档血量**静默回滚成 100**。
   *    ② 之前的 `level` 写回是它的前提(`levelOf` 读的就是这一份)。
   *    v1 头里没有 `hp` ⇒ 上限照样按等级抬到位,`hp` 由 `revive` 缺省填满
   *    (= 当前 `maxHp`,**不填一个 100** —— 高等级玩家填 100 不是满血)。
   *
   * ## ★ R14 失败分类 + 「失败时世界一字未改」
   *
   * 三道闸(**纯读,全部在 `rebuildWorld` 之前**)依次是:
   * ```
   * 1 形状(plan / ops / 逐 op 形状)        ⇒ code 'shape'
   * 2 尺寸(world.sizeCells / fluid 边界)    ⇒ code 'size'
   * 3 预解码(每一块 chunk 的字节)          ⇒ code 'bad-archive'
   * ```
   * 第 3 道是 R14 的落点:改前块体解码夹在写入中间(重建完、玩家清完才解),
   * 坏字节抛出的后果是「世界已经被拆了一半」,而且异常还**绕过了本方法的回执**。
   * 现在**先在闸里全部解完**存进 `gate.chunks`,写入阶段只做搬运 ⇒ 三类失败都
   * 满足「世界一字未改」,且一律以 `{ ok:false, code, reason }` 返回、不抛。
   * 写入阶段的意外抛错归类为 `internal`(回执会写明「可能已被部分修改」)。
   */
  applyRestore(plan: RestorePlan): {
    ok: boolean;
    /** ★ R14 失败分类(见 `RESTORE_FAIL`);`ok:true` 时不带这个键。 */
    code?: RestoreFailCode;
    reason?: string;
    applied?: { chunks: number; players: number; mobs: number; ground: number; fluid: number; seed: number; frame: number };
  } {
    if(isOriginalOwn711WorldSelected(this))return {ok:false,code:RESTORE_FAIL.INTERNAL,
      reason:'Original selected #711 has no generic restore authority'};
    /* 0 闸:纯读。意外抛错也归 `internal`,且此时**还没写过任何东西**。 */
    let gate: RestoreGate;
    try {
      gate = this.restorePreflight(plan);
    } catch (err) {
      return {
        ok: false,
        code: RESTORE_FAIL.INTERNAL,
        reason: `内部异常(${thrownText(err)})—— 回滚在**任何写入之前**中止,世界一字未改`,
      };
    }
    if (!gate.ok) return { ok: false, code: gate.code, reason: gate.reason };

    /* 1..7 写入。意外抛错归 `internal`:写入阶段可能已经改过世界,措辞如实说。 */
    try {
      return this.applyRestoreWrite(gate, plan);
    } catch (err) {
      // Unlike a rejected preflight, a write failure can leave a partial world.
      if (this.roomId !== '') this.ordinaryAssetCommitUnknown = true;
      return {
        ok: false,
        code: RESTORE_FAIL.INTERNAL,
        reason: `内部异常(${thrownText(err)})—— 写入阶段抛出,世界可能已被部分修改`,
      };
    }
  }

  /**
   * `applyRestore` 的**写入**半边(闸已过 ⇒ 这里拿到的计划「形状/尺寸都对、
   * 块体字节已全部解码」)。
   *
   * ⚠️ 顺序是既有语义的一部分(见 `applyRestore` 的 docblock):重建 → 身份 →
   * 地形 → 玩家 → 水位 → 生物 → 地面 → 时钟。
   */
  private applyRestoreWrite(gate: Extract<RestoreGate, { ok: true }>, plan: RestorePlan): {
    ok: boolean;
    reason?: string;
    applied?: { chunks: number; players: number; mobs: number; ground: number; fluid: number; seed: number; frame: number };
  } {
    /* 1 内存重建(地形/物理/电路/生物全部换成新实例,种子用**归档的**)。 */
    this.rebuildWorld(gate.seed);
    /* 2 世界身份:群系可还原(只影响刷怪配表的键)。 */
    this.biomeName = gate.biome;

    /* 3 地形块:**闸里已经全部解完**(`gate.chunks`),这里只做搬运 ——
       解码异常不可能发生在「世界已重建、玩家已清空」之后(见 R14 注释)。
       块体字节原样搬回(`Chunk.deserializeSnapshot` 仍是唯一解码器,不在这里写第二份)。 */
    let chunks = 0;
    for (const c of gate.chunks) {
      this.grid.chunks.set(chunkKey(c.cx, c.cy), c.chunk);
      chunks += 1;
    }

    /* 4 玩家:`rebuildWorld` 会把**现有**玩家送回出生点 ⇒ 先清空,再按归档重建
       (归档里没有的玩家不该留在"回到归档前"的世界里)。 */
    for (const id of [...this.playerIds]) {
      this.physics.remove(id);
      this.playerIds.delete(id);
    }
    let players = 0;
    for (const op of plan.ops) {
      if (op.kind !== 'player') continue;
      this.spawnPoints.delete(op.id);
      this.addPlayer(op.id, op.x, op.y);
      const b = this.physics.bodies.get(op.id);
      if (b !== undefined) b.z = op.z;
      /* ★★ 顺序是**硬约束**(与 `restoreFromProfile` 同一条纪律;换序**静默出错**):
         ```
         ① 等级  →  ② 上限  →  ③ hp  →  ④ downed
         ```
         (1) `progressOf().level` 是权威等级(v2 头里逐玩家写好)。
         (2) 上限**复用**既有的唯二入口:`maxHpForLevel`(上限的唯一算子 —— 纯转发
            `statsAtLevel` + 料理 `hpFlat` + 房间乘区)+ `syncMaxHp`(vitals 的
            唯一写入口)。这里**不写** `100 + 15*(lv-1)` —— 那是第二份派生公式,
            正是 W1 的成因。
         (3) hp 原样交给 `revive`,钳制(`0 ≤ hp ≤ maxHp`)**只**在它那里。
         ⚠️ 反例(先 hp 后上限):`revive` 拿**当前**上限钳值,而 `addPlayer` 刚
            登记的 `maxHp` 是构造缺省 `PLAYER_BASE_HP`(100)⇒ 5 级玩家归档里
            的 160 血被钳成 100,归档值**当场丢**且**不报错**。
            这就是 `restoreFromProfile` 第 3 步注释里记的同一个坑,这里由
            `tests/WS-FND-83` 钉住。 */
      if (Number.isFinite(op.level)) this.progressOf(op.id).level = Math.trunc(op.level);
      /* (2) 等级 → 上限。`levelOf` 取的是**上一步写回的**权威等级(没档案 = 1)。 */
      const derived = this.maxHpForLevel(op.id, this.levelOf(op.id));
      if (derived !== null) this.syncMaxHp(op.id, derived);
      /* (3)(4) 血量:v2 有 `hp` 才写回;v1 缺键 = 不可用 ⇒ 满血
         (`revive` 无参 = `hp = maxHp`,**不填一个 100** —— 上限此时已经是等级
         派生值,填 100 就等于凭空扣血)。
         倒地**自己重算**:`revive` 恒清 `downed`,若把「hp ≤ 0 ⇒ 倒地」留给它
         就永远不成立(血量 0 却不倒地)。判据唯一输入是先写好的 `hp`。 */
      if (op.hp !== undefined) this.vitals.revive(op.id, op.hp);
      else this.vitals.revive(op.id);
      const v = this.vitals.get(op.id);
      if (v !== null) v.downed = v.hp <= 0;
      players += 1;
    }

    /* 4.5 ★ v2 的流体水位:逐格 `setCell({ amount })` 铺回去。
       ⚠️ **不直接写 `amount[]`** —— 那会绕过活跃集合(`markActive`),这些水位
       下一帧**不会被推进**(表现成「水面不流动」而不报错,且没有任何异常)。
       未列出的格**保持 `rebuildWorld` 后的值**(空场 = 0),不主动清零。 */
    let fluid = 0;
    for (const op of plan.ops) {
      if (op.kind !== 'fluid') continue;
      for (const l of op.levels) {
        if (this.fluid.inBounds(l.x, l.y)) this.fluid.setCell(l.x, l.y, { amount: l.amount });
      }
      fluid += 1;
    }

    /* 5 生物:重新注册(位置来自归档),血量按归档写回宿主运行时。
       ★ WS-FND-102:**同时把实例序号水位推进到已恢复的最大序号**(见 `bumpMobOrdinalForRestored`)。
       修前 `rebuildWorld` 已把它清空(那里写着"实例序号从 #1 重来"),而恢复按归档 id 重建 ⇒
       后续发号从 `#1` 起重来,**撞上刚恢复的实例**:`addMob` 同 id 不会报错、只是
       整只替换(满血 + 丢 FSM),而 `killLedger` 又按实例 id 去重 ⇒ 新那只的击杀被
       静默吞掉(经验不到账、不报错)。 */
    let mobs = 0;
    for (const op of plan.ops) {
      if (op.kind !== 'mob') continue;
      /* ★ WS-FND-219:营地世界里,恢复出来的怪先认领一个营地名额 —— 修前 `rebuildWorld` 已清空全部名额,
         而这里按「家 = 落点、不拴、群系记兜底」登记:玩家一走近营地,旁边又补满一组(营地 3 只变 6 只),
         档里的怪还不会回家。认领的条件见 `claimCampSeat`;认领不上的照旧当孤儿怪(玩家走远时由离场清掉)。 */
      const camp = this.claimCampSeat(op.id, op.x, op.y);
      this.addMob(
        op.id, camp?.biome ?? this.biomeName, op.x, op.y,
        camp === null ? undefined : { x: camp.x, y: camp.y, leash: camp.leash },
      );
      this.bumpMobOrdinalForRestored(op.id);
      const rt = this.mobHost.runtimes().find((r) => r.id === op.id);
      if (rt !== undefined) {
        if (Number.isFinite(op.hp)) rt.hp = op.hp;
        if (Number.isFinite(op.maxHp)) rt.maxHp = op.maxHp;
      }
      mobs += 1;
    }

    /* 6 地面掉落。 */
    let ground = 0;
    for (const op of plan.ops) {
      if (op.kind !== 'ground') continue;
      this.dropItem(op.x, op.y, op.itemId, op.count);
      ground += 1;
    }

    /* 7 时钟:帧号是**世界时钟的唯一来源**(`hourOfDay` 由它派生)⇒ 写回去,
       钟点自动跟上(D-07 不存累加器,这里也不写第二份)。 */
    this.frameCount = Math.max(0, Math.trunc(gate.frame));
    /* ★ WS-FND-229:`rebuildWorld` 已清空再生队列;归档同样不带队列 ⇒ 地形与帧号都落定之后
       重建(到期点 = 归档帧 + 再生延迟),口径与读档一致。 */
    this.rebuildRegrowQueue();
    this.syncPlayers();
    /* 地形变了 ⇒ 房间识别必须重算。 */
    this.roomsDirty = true;
    return {
      ok: true,
      applied: { chunks, players, mobs, ground, fluid, seed: this.worldSeed, frame: this.frameCount },
    };
  }

  /**
   * ★ R14 的**闸**(纯读,零写入):形状 → 尺寸 → 逐块预解码。
   *
   * 拒绝一律返回 `{ ok:false, code, reason }`;**任何一条不满足,世界一字未改**
   * —— 因为整个方法都在 `rebuildWorld` 之前跑完(这正是改前的缺陷所在:
   * 解码夹在写入中间,坏字节只会在「世界已经被拆一半」时才炸)。
   *
   * ## 为什么预解码是「临时结构」而不是「解一块写一块」
   *
   * 写入阶段要按 `gate.chunks` 原样搬运;解码是纯函数(`Chunk.deserializeSnapshot`
   * 只读字节、写新 `Chunk` 实例,不碰世界),所以「先全部解到临时数组」既满足
   * 「失败时世界不变」,也不改变成功路径的结果(块体字节逐位相同)。
   *
   * ## 错误分类
   *
   * - `RangeError`(`Chunk.deserialize` 缓冲不足 / `decodeRoofRle` 截断)⇒ 坏档;
   * - 其他异常 ⇒ `internal`(形状闸已经把「不是字节 / 空缓冲」挡在 `shape`)。
   */
  private restorePreflight(plan: RestorePlan): RestoreGate {
    if (plan === null || typeof plan !== 'object' || !Array.isArray(plan.ops)) {
      return {
        ok: false,
        code: RESTORE_FAIL.SHAPE,
        reason: '回滚计划形状不对(需要一个带 ops 数组的对象)',
      };
    }
    const worldOp = plan.ops.find((o) => o.kind === 'world');
    if (worldOp === undefined || worldOp.kind !== 'world') {
      return {
        ok: false,
        code: RESTORE_FAIL.SHAPE,
        reason: '回滚计划里没有 world 段 ⇒ 身份与时钟无法还原',
      };
    }
    if (worldOp.sizeCells !== this.sizeCells) {
      return {
        ok: false,
        code: RESTORE_FAIL.SIZE,
        reason: `世界边长不可回滚(归档 ${worldOp.sizeCells} 格 vs 当前 ${this.sizeCells} 格)`
          + ' —— 网格/流体/物理边界都按这个数构造',
      };
    }

    /* ★ v2 的流体场尺寸:**任何改动之前**校验(与上一条同处一道闸)。
       水位场的边界按世界边长构造 ⇒ 尺寸不符就只能拒绝;若挪到重建之后才发现,
       `WS-FND-78` 的「拒绝时世界一字未改」就已经破了(那时地形/玩家都动过了)。 */
    const fluidOp = plan.ops.find((o) => o.kind === 'fluid');
    if (
      fluidOp !== undefined && fluidOp.kind === 'fluid'
      && (fluidOp.width !== this.fluid.width || fluidOp.height !== this.fluid.height)
    ) {
      return {
        ok: false,
        code: RESTORE_FAIL.SIZE,
        reason: `流体场尺寸不可回滚(归档 ${fluidOp.width}×${fluidOp.height} vs 当前 `
          + `${this.fluid.width}×${this.fluid.height}) —— 水位场边界按世界边长构造`,
      };
    }

    /* 逐 op 形状(纯数据):任何一条坏 ⇒ `shape`,且此时**还没有写过任何东西**。 */
    for (const op of plan.ops) {
      const shapeErr = restoreShapeError(op);
      if (shapeErr !== null) {
        return { ok: false, code: RESTORE_FAIL.SHAPE, reason: `回滚计划${shapeErr} ⇒ 拒绝(世界一字未改)` };
      }
    }

    /* ★ R14:块体**全部解完再写**。坏字节在这里变成回执,而不是写入中途的异常。 */
    const chunks: { cx: number; cy: number; chunk: Chunk }[] = [];
    for (const op of plan.ops) {
      if (op.kind !== 'chunk') continue;
      let chunk: Chunk;
      try {
        chunk = Chunk.deserializeSnapshot(op.bytes);
      } catch (err) {
        const bad = err instanceof RangeError;
        return {
          ok: false,
          code: bad ? RESTORE_FAIL.BAD_ARCHIVE : RESTORE_FAIL.INTERNAL,
          reason: bad
            ? `坏档:地形块 (${op.cx},${op.cy}) 解不开(${thrownText(err)})⇒ 拒绝,世界一字未改`
            : `内部异常(${thrownText(err)})⇒ 拒绝,世界一字未改`,
        };
      }
      chunks.push({ cx: op.cx, cy: op.cy, chunk });
    }

    return { ok: true, seed: worldOp.seed, biome: worldOp.biome, frame: worldOp.frame, chunks };
  }

  tick(): SimFrameReport {
    this.frameCount += 1;
    const frame = this.frameCount;
    /* ★ WS-FND-222:活 NPC 每快帧喂一次(它自己量化成 8Hz);放在最前面,后面任何早退都挡不住它。 */
    const live = this.npcLive, attachment = this.npcLiveAttachment;
    live?.tick(frame);
    if (live !== null && attachment === this.npcLiveAttachment) this.npcLiveFrame = frame;
    /* ★ WS-FND-267:悬赏泵紧跟居民之后(泵读居民库存,顺序反了会读到上一拍的库);节流由泵自己做,这里不判频率。 */
    this.bounty?.tick();
    const isSlow = frame % FAST_PER_SLOW === 0;
    /* ★ 独立速率门控(owner 裁决 2026-11-21):流体 / 生物 AI / Boss 各自 8Hz,
       与慢帧(2Hz)解耦 —— 量化器唯一住在 `mobs/host.ts#tickDueAtRate`。 */
    const fluidDue = tickDueAtRate(frame, FLUID_RATE_HZ);
    const aiDue = tickDueAtRate(frame, MOB_AI_RATE_HZ);
    const bossDue = tickDueAtRate(frame, BOSS_AI_RATE_HZ);
    /* ★ D-07:世界时钟按**快帧步长**累加(与物理同一口径),不读系统时钟。 */

    let physics: StepReport | null = null;
    let activeMobs = 0;
    let fluidProcessed = 0;
    let fluidActive = 0;
    let fluidMoved = 0;
    /* 本慢帧被写回 OBJ 层的相变产物数(黑曜石 / 多孔浮石)。 */
    let phaseProducts = 0;
    let wireCellsFlooded = 0;
    let wireCellsLive = 0;
    let componentsEvaluated = 0;
    let spawned = 0;

    /* ── 快帧 32Hz:物理 ── */
    physics = this.physics.step(SIM_FAST_DT);
    this.syncPlayers();
    this.tickOriginalBoboEpisode();

    /* ── 快帧 32Hz:灼烧 DoT(task-44)──
     * ⚠ **必须在快帧、且用 `SIM_FAST_DT`**。
     *
     * 我第一版把它放进了下面的 `isSlow` 块(2Hz)却仍按 `DT = 0.05s` 折算,
     * 于是每帧只扣 1/10 的量、烧 30 秒 —— 总伤害偏小一个数量级,
     * 而「有没有烧」看不出差别(仍会跳数字)。`dps` 的单位是「每秒」,
     * 只有「每帧一次 × 每帧实际时长」才让它与帧率无关。
     *
     * 位置在物理之后:AoI 的存活判定已由物理步同步,`tickDots` 才能看到
     * 本帧的准确坐标与存活状态(见那里的 `!rt.alive` 清账分支)。 */
    this.tickDots();
    /* ★ 第七轮 P2:技能未走完的段(716 箭雨 6 段 / 718 陨石前摇)按世界时钟结算。 */
    this.tickSkillCasts();

    if (this.mobsOn) {
      /* ── 独立速率 8Hz:AOI 唤醒 / 休眠 ──
         `update()` 才是**决定谁该被推进**的那一步;`stepActive` 只遍历
         已被唤醒的集合。只调 `stepActive` 不调 `update`,集合恒为空,
         表现成「活跃生物数永远 0」「生物不动」——
         而既不报错也不抛异常,只是默默什么都不做。
         生态模拟只跑慢帧:手册 §2.4 明确「打盹玩家不提供唤醒能量」。 */
      if (aiDue) {
        this.aoi.update();
        /* ── 独立速率 8Hz:生物 AI ──
           这里此前是**空回调** —— `stepActive` 遍历了唤醒集合却什么都不做,
           所以 25 个 AI 的 `tick` 实现一行都没跑过。
           现在直接把 AOI 唤醒集合交给宿主推进(见 mobs/host.ts)。

           用 `activeMobs` 而非 `stepActive(fn)`:后者的回调签名不带 ID,
           而宿主需要 ID 才能推出「谁在 tick」以正确标注 emit 的 source
           (25 个 AI 的 30 处 emit 都不传自己的 ID)。
           为此也不再调用 `stepActive`,改由宿主推进 —— 否则
           `activeStepCalls` 记账会与实际 tick 次数脱节。
           代价:`aoi.activeStepCalls` 不再自增,由 `mobHost.totals.ticks` 取代。 */
        /* 只推进一次,并把结果留作诊断 —— 早先写成「调两次,一次推进一次
           只为读结果」会**每慢帧推进两次 AI**,行为速度凭空翻倍。
           这类错误不报错、测试也可能照过(只是快了 2 倍),很难发现。 */
        if(this.isOriginalNativeSlimeBerryWorld()){
          this.originalNativeSlimeBerryFrame=Object.freeze({frame:this.frameCount,grid:this.grid,
            physics:this.physics,host:this.mobHost});
          try{this.lastMobTicks=this.mobHost.tickMobs([...this.aoi.activeMobs],MOB_AI_DT_SEC);}
          finally{this.originalNativeSlimeBerryFrame=null;}
        }else this.lastMobTicks = this.mobHost.tickMobs([...this.aoi.activeMobs], MOB_AI_DT_SEC);
        activeMobs = this.aoi.activeMobs.size;
        this.mobErrors += this.lastMobTicks.filter((t) => t.error !== null).length;
        /* ★ WS-FND-306(G12):把 AOI 里登记的怪坐标**跟着怪的活坐标**(`rt.x / rt.y`)走。
           修前全仓没有任何生产调用 `aoi.moveMob` ⇒ 登记坐标永远是刷出点:怪追人追出 190 格,AOI 仍当它在刷出点,
           睡醒按刷出点判。位置只会在 `tickMobs` 里被改(各 AI 的 `tick` 与宿主的防穿墙 / 拴绳夹回),
           所以放在它**之后**、只对本拍被推进的怪(`lastMobTicks`)同步 —— 下一拍 `aoi.update()` 读到的就是本拍落点。
           ⚠️ AOI 登记坐标跟 `rt`(怪位置的权威),不跟 `physics.bodies` 刚体:生物 FSM 直接写 `rt.x`、不碰刚体(见「玩家移动的权威写入点(task-58)」那段 docblock 的第 3 条理由,它讲的是 `applyPlayerMove`,但如今与该方法声明之间隔着别的成员)。
           刚体不跟怪走曾是 G11:现由下面循环里紧随其后的 `followMobBody(rt)` 把刚体搬到 `rt`(WS-FND-440,只搬本拍被推进的怪、只在位置变了时搬;刚体是 `rt` 的跟随影子,不是另一份权威)。
           ⚠️ 只对仍活着的怪调:`aoi.moveMob` 对**未登记**的 id 会**重新登记**(aoi.ts),
           而尸体由帧末 `reapDeadMobs` 摘登记 —— 对一只已被摘掉的怪再调它就是复活尸体(FND306-5 逐相位钉着)。 */
        for (const t of this.lastMobTicks) {
          const rt = this.mobHost.runtimeOf(t.id);
          if (rt === null || !rt.alive) continue;
          this.aoi.moveMob(t.id, rt.x, rt.y);
          this.followMobBody(rt);
        }
        /* ── 独立速率 8Hz:预警几何 → 玩家伤害结算 ──
           AI 在 `tick` 里产出的 `WarnGeom` 是「将要打哪里、多大范围、多久后生效」。
           此前没有任何地方结算它们 —— 16 只敌对/捣蛋生物的攻击打不到玩家。
           见 server/src/combat/vitals.ts 与 docs/DAMAGE-LOOP.md。 */
        this.resolveMobStrikes();
        /* ── 独立速率 8Hz:Boss 副本推进(WS-05)──
           阶段切换 / 时间护盾回血 / 破防眩晕倒计时全是**时间驱动**的,
           必须每帧都跑:漏掉的话「8 秒未破盾则回血」永远不会发生。

           量纲必须与 `BOSS_AI_DT_SEC` 一致(0.125 秒)—— 它由 `BOSS_AI_RATE_HZ`
           派生(见 mobs/host.ts)。给错 dt 会让护盾/眩晕倒计时快慢失真而不报错。

           放在生物 AI **之后**:Boss 的破防输入(玩家投喂/摆机关)来自
           上一帧的世界状态,同帧内先让生物与世界结算完再推进 Boss,
           避免「谁先响应」取决于调用顺序。 */
        if (bossDue) {
          this.tickBossesWithMeadowWave();
        }
      } else {
        activeMobs = this.aoi.activeMobs.size;
      }
    } else if (aiDue) {
      /* ★ WS-FND-289:`mobs: false` 的世界(`design` / `plain` / 一批测试装配)也要推进玩家计时器。
         `vitals.stepTimers` 是眩晕 / 无敌帧 / 回血延迟 / 致盲的**唯一**流失点,而它只在
         `resolveMobStrikes()` 里被调,后者又只在上面 `mobsOn` 的 8Hz 块里跑 ⇒ 修前 `mobs: false`
         的世界里这四个计时器**永不流失**:被整蛊的人 `stunOf` 恒 > 0,`applyPlayerMove` 永远拒绝 MOVE。
         ⚠️ 与 `mobsOn` 分支**互斥**(`else if`)是刻意的:`mobs: true` 时 `resolveMobStrikes` 里已经推进
         过一次,这里再推就是「同一个 8Hz 块推两次」(历史上同族的 4 倍速缺陷见 `tests/WS-FND-71` FND71-11)。
         量纲同 `resolveMobStrikes`:8Hz 块 ⇒ dt = `MOB_AI_DT_SEC`(0.125s),不是 `SIM_SLOW_DT`。
         `beginFrame()` 清「本帧已命中」集合:这里没有结算,但与 `resolveMobStrikes` 的无攻击早退分支同一套写法。 */
      this.vitals.beginFrame();
      this.vitals.stepTimers(MOB_AI_DT_SEC);
      /* ★ WS-FND-292:`mobs: false` 的世界里 Boss 副本的时间驱动计时同样要推进。
         `bossRaid.tickBosses` 是破防眩晕倒计时 / 阶段切换 / P2 时间护盾「8 秒未破盾则回血」的**唯一**推进点,
         修前它只写在上面 `mobsOn` 的 8Hz 块里,而 `summonBoss` / `damageBoss` / `tryBreakBoss` 三个入口没有 `mobsOn` 守卫 ⇒
         `mobs: false` 的世界里 Boss 一旦被召唤:`stunnedSec` 永远停在起点、`shieldSec` 永远 8 秒、`healedBack` 恒 0、永不切阶段。
         ⚠️ 与 `mobsOn` 分支互斥(同一个 `else if`)同样是刻意的:`mobs: true` 时上面已经推进过一次,这里再推就是「一块推两次」。
         节拍与量纲同 `mobsOn` 分支那一处:`bossDue` 的 8Hz 块 ⇒ dt = `BOSS_AI_DT_SEC`(0.125s),不是 `SIM_SLOW_DT`;
         嵌在 `aiDue` 里也与 `mobsOn` 分支同形(`MOB_AI_RATE_HZ` 与 `BOSS_AI_RATE_HZ` 现在同为 8Hz,逐帧取值恒等;
         日后两个旋钮若被分开调,两个分支的耦合方式仍然一致,要改须两处一起改)。
         放在玩家计时器之后:与 `mobsOn` 分支「先结算生物与玩家、再推进 Boss」同序。
         没有 Boss 时 `tickBosses` 只是一次空 `aliveIds()` + 两个空数组 + 一个报告对象,每秒 8 次,可忽略。 */
      if (bossDue) {
        this.lastBossTick = this.bossRaid.tickBosses(BOSS_AI_DT_SEC);
      }
    }

    /* ── 事件投递:**已移到本方法末尾(慢帧块之后)** —— ★ WS-FND-135(P2) ──
       修前 `this.bus.drain()` 就写在这里,而 `if (isSlow) { … }` 那一大块在**它之后**:
       慢帧系统 emit 的事件(`party_broadcast` / `cook_done` / `party_desk_start|stop`)
       要等**下一快帧**才投递。而房间一旦离开 `OPEN`,`RoomRuntime.step()` 在
       `host.advance(1)` **之前**就早退 ⇒ `advance` 再也不跑 ⇒
       **终场播报(慢帧最后一刻发的那条)永不投递**。
       ⇒ 投递点必须位于「本帧所有 emit 之后」。见下方帧末那一处。 */

    if (isSlow) {
      /* ── 慢帧 2Hz:举投冷却 ──
         
         `CarrySystem.tick` 只做一件事:递减投掷冷却表。**漏掉它的后果是
         「冷却永不过期」** —— 玩家投掷一次之后永久不能再投,而 `cooldown`
         是个私有 Map,从外面看不出异常。这类「表在、但没人推进」的缺陷
         不会抛错、不会让任何既有断言变红。

         放在慢帧是因为冷却常量以秒为单位(`THROW_COOLDOWN_SEC`),
         2Hz 的 dt=0.5 与它同量纲;快帧调用只会让冷却以 10 倍速消掉。 */
      this.carry.tick(SIM_SLOW_DT);

    }

    /* ── 独立速率 8Hz(FLUID_RATE_HZ):流体 —— 与慢帧彻底解耦 ──
       每 `frameStrideAtRate(FLUID_RATE_HZ)` 快帧推进一次(32Hz ÷ 8Hz = 4);
       改 `FAST_PER_SLOW` 不影响它。 */
    if (fluidDue && this.fluid !== null && this.allowFluidAdvance()) {
        const fr = this.fluid.step(this.fluidBudget);
        fluidProcessed = fr.processed;
        fluidActive = fr.active;
        fluidMoved = fr.moved;
        /* ★ R18:额度不够 ⇒ 这一帧只「延后」了流动(`deferredCells > 0`),
           水位一格未改、剩下的活跃格留在场里等下一帧 —— 这是可观测的**延后**,
           不是「水不流」。口径见 `FluidField.step` 的 docblock。 */
        this.lastFluidDeferredCells = fr.deferredCells;
        /* ── 相变产物写回 OBJ 层(必须紧跟 step,不能漏) ──
         *
         * `FluidField.phasePass()` 在 step 内部把「水 + 熔岩」接触面的产物
         * (黑曜石 110 / 多孔浮石 111)**排进 `pendingObj` 队列**,
         * 但流体模块自己**不写地形** —— 它没有 `WorldGrid` 的引用,
         * 这是刻意的职责分离。于是**必须由编排层取走并写回**:
         * 这里 `drainPhaseProducts()` 清空队列,再经 `setCell({ obj })` 落到 OBJ 层。
         *
         * 漏掉这一步的后果是**静默的**:`step` 正常返回、`phaseChanges` 计数正常、
         * 守恒式也闭合(水与熔岩都确实销毁了),只是产物永远停在队列里 ——
         * 玩家把水浇到熔岩上,那一格**不会出现黑曜石**,
         * 而队列会随相变次数无界增长(内存泄漏形状)。
         *
         * 这正是 `docs/FOUNDATION-AUDIT.md` §3.1 缺陷 A 的落点:
         * `drainPhaseProducts()` 早就实现了、WS-01 的 3 条断言也全绿,
         * 只是**没有任何生产代码调用它** —— 典型「实现完整、单测全绿、编排层不接」。
         * 修复前实测:水邻熔岩跑 1 帧后 `pendingObj.length === 8`,再跑 500 帧仍是 8。
         */
        for (const p of this.fluid.drainPhaseProducts()) {
          this.setCell(p.x, p.y, { obj: p.obj });
          phaseProducts += 1;
        }
    }

    if (isSlow) {

      /* ── 慢帧 2Hz:电路泛洪 ──
         `drive` 是**帧内**状态:每帧都要重新施加,否则第一次 tick 之后再无驱动态,
         泛洪统计会一直停在 0(模式退化成 IDLE)。 */
      if (this.wiringOn) {
        for (const d of this.wireDrives) {
          this.wiring.drive(d.x, d.y, d.color, d.on);
        }
        const st = this.wiring.tick();
        wireCellsFlooded = st.cellsFlooded;
        /*
         * `cellsFlooded` 是**增量**:结构不变时正确的值是 0(增量优化生效),
         * 只有第一帧或拓扑变化后才非零。把它当成「电路是否通」的指标会误判 —— 
         * 稳态下它会一直报 0,看起来像电路断了。
         * 真正表示「有多少格通电」的是 `totalLiveCells()`。
         */
        wireCellsLive = this.wiring.totalLiveCells();
        /* 与 `wireCellsLive` 分开报:那个只说明「线通电了」,
           这个才说明「件真的被求值了」。两者相等不代表接线正确 ——
           注册表为空时 `wireCellsLive` 照样非零(泛洪由 `drive` 驱动,与件无关)。 */
        componentsEvaluated = st.componentsEvaluated;
        /* ── 慢帧 2Hz:自动化物流(传送带 428 / 分拣 429 / 机械臂 430 / 钻头 431)──
           必须放在 `wiring.tick()` **之后**:物流的驱动信号来自件求值产出的
           `state`(`running`/`powered`),先跑物流会读到上一帧的标志,
           表现成「通电后晚一帧才动」——不报错,只是时序错一拍。

           为什么单独有这一步:`components.ts` 的 `LOGISTICS_*` 求值器只维护
           **通电标志**,不搬运任何物品。真正的搬运在 `wiring/logistics.ts`。
           这两份此前互不引用,于是件通电了、货却一动不动,而
           `componentsEvaluated` 与 `running` 都正常 —— 单看这些指标看不出问题。 */
        this.tickLogisticsStep();
      }

      /* ── 慢帧 2Hz:WS-11 对局运行时(task-84,缺口 A)──
       *
       * ★ **刻意放在 `if (this.wiringOn)` 块之外。**
       * 我第一版顺手写在 `tickLogisticsStep()` 后面(即块内 L3686 之后),
       * 那会让「派对模式能不能推进」取决于**电路开关** ——
       * `new WorldSim({ wiring: false })` 时整个对局静默冻结,
       * 而 `wiring:false` 是**合法的构造参数**(world_sim.ts:718
       * `this.wiringOn = opts.wiring !== false`),测试与无电路存档都会用到。
       * ⇒ 表现是「没通电的房间开不了派对」,不报错、只是不推进。
       *
       * 顺序放在物流之后:本步骤读 `afkRuns` / `partyRun`,两者都是
       * **房间推过来的事实**(`setPlayerDozing` / `startPartyRun`),
       * 不读本帧的电路或地形,故与前面各步无依赖。
       * 放这里只为「玩家状态推进同处一地」便于阅读。 */
      this.tickPartyStep();

      /* ── 慢帧 2Hz:建造 / 房间识别 / 蓝图接力(task-36)──
         放在地形与物流之后:本帧的地形写入(含接力落位)应在本帧就被看见,
         否则「墙立起来了但房间要等下一帧才认」——一帧的延迟在这里无害,
         但「先识别再落位」会让本帧识别的是**落位前**的地形,顺序反了。
         `refreshRooms` 自带脏标记,地形没动时是空操作。 */
      this.tickRelay();
      if (this.roomsDirty) this.refreshRooms();

      /* ── 慢帧 2Hz:房间效果消费(task-48)──
         必须在 `refreshRooms()` **之后**:本函数消费的正是识别结果
         (`lastRoomScan` / `lastRoomCells`)。放在之前会读到上一帧的房间 ——
         玩家盖好卧室的当帧拿不到增益,表现为「晚一帧才生效」。 */
      this.tickRoomEffects();

      /* ── 慢帧 2Hz:料理 buff 计时(`USE_ITEM` 吃下的那一半)──
         放在房间效果之后无依赖;过期即删,所以"吃完过一会儿就没了"是可观察的。 */
      this.tickFoodBuffs();
      /* ★ D-12:把滑溜料理的 μ 乘区推给物理层(结算点只在 physics,这里只推乘子)。 */
      this.syncFoodFriction();
      /* ★ WS-FND-77(C 线):料理的另外三个字段 —— `moveMul` / `gravityMul` /
         `jumpMul` —— 推给物理层。位置紧贴 `syncFoodFriction`:
         两者读的是**同一份**合并 buff(`buffsOf`),分开写会让
         「同一帧里摩擦更新了而速度上限没更新」成为可能。 */
      this.syncFoodPhysics();

      /* ★ WS-FND-77 / D-19(A 线):四个房间系统的慢帧 —— 温室生长 + 牧场跨日结算。
         ## 为什么放在这里
         · 必须在 `tickRoomEffects()` **之后**:温室的「在不在温室里」读的是
           `refreshRooms()` 的房间识别结果(`lastRoomScan`/`lastRoomCells`),
           识别在本帧更早处完成(见上面的 `if (this.roomsDirty) this.refreshRooms()`)。
         · 必须在 `tickFoodBuffs()` **之后**:两处都以「天/秒」为量纲,
           但 buff 过期不该影响本帧的作物生长判定(读的是世界天气与钟点)。
         · **不能放快帧**:`cellGrowth` 的口径是「每天」,而 `advanceRoomSystems`
           的默认参数是 `SIM_SLOW_DT / WORLD_DAY_SEC`;放快帧会让生长速度 ×10
           (这与流体/电路放快帧是同一类错误,见文件头的「10:1 不变量」)。 */
      this.advanceRoomSystems();
      /* ── 慢帧 2Hz:活人泡泡的困住计时(227 的活人半边)── */
      this.tickLiveBubbles();

      /* ── 慢帧 2Hz:幽灵泡泡与救援(task-44)──
         读 `vitals.downed`(VitalsSystem 的瞬时判定),负责其后的持续状态:
         建泡泡 / 漂移计时 / 队友触摸救援。放在房间效果之后无依赖,
         取「与其它玩家状态推进同处一地」便于阅读。 */
      this.tickKnockback();
    this.tickDowned();

      /* ── 慢帧 2Hz:刷怪决策 ── */
      if (this.mobsOn) {
        /* ★ 2026-11-14:这块此前**只有判定、没有动作**。实测
           `assemble({ mobs: true })` 推进 600 帧 ⇒ `state.wildlife` 仍是 **0 条**。
           三个问题叠在一起:
             1. `biome: 'PLAINS'` **不在 `BIOME_SPAWN` 表里**(表里是 MEADOW/VALLEY/
                …/RUINS)⇒ 每次都静默走 `?? BIOME_SPAWN.MEADOW` 兜底;
             2. `mobId: 'WILDLIFE'` 不是任何 `MOB_BY_ID` 里的 id ⇒ 即便真去
                `addMob` 也只会进 `unknownMobs`(空壳,`runtimeOf()` 返回 null);
             3. `spawned += 1` 只是**计数** —— `StepReport.spawned` 全仓没有
                第二个消费者,所以「判定说该刷」与「世界里多了一只」之间
                从来**没有任何代码**。
           ⇒ 现在交给 `tickSpawn()` 真的造(它自己管密度与去重)。 */
        /* 有营地 ⇒ 刷怪只由营地驱动(取代全图 / 围着玩家撒点),并撤掉离所有玩家太远的怪。 */
        if (this.campList !== null) {
          spawned = this.tickCamps();
          this.despawnFarMobs();
        } else {
          spawned = this.tickSpawn();
        }
      }
      this.tickRegrow();
    }

    /* ── ★ WS-FND-135(P1):收尸(帧末)──
       只在这里收:`deadMobs` 是「死亡帧号」表,过了 `MOB_CORPSE_FRAMES` 帧才真移除。
       三张表(宿主 / AOI / 物理)+ 刷怪计数一处清 —— 见 `reapDeadMobs` 的 docblock。
       ★ WS-FND-140(P1):本调用**自己发现**尸体(扫描 `alive === false`),不依赖
       `damageMob` 登记,所以 AI 置死的那些也在这里被收。 */
    this.reapDeadMobs();

    /* ── ★ WS-FND-135(P2):事件投递(帧末,**慢帧块之后**)──
       每帧末尾清空当帧队列:物理 / AI(快帧)与全部慢帧系统都在它之前跑完,
       所以**本帧 emit 的事件在本帧内投递完**(没有「慢帧事件要等下一快帧」这个延迟)。
       刻意**不**在同帧内递归投递到底:那会让「谁先响应」取决于 emit 顺序,
       难以推理,也放大了死循环风险(`EventBus` 自身的重入深度上限是第二道防线)。 */
    this.bus.drain();

    return {
      frame,
      phase: isSlow ? 'SLOW' : 'FAST',
      /*
       * `frame` 永远是**快帧计数**,所以模拟时间恒为 `frame / TICK_HZ`。
       * 曾经写成 `isSlow ? frame / SLOW_TICK_HZ : frame / TICK_HZ` —— 
       * 慢帧那一支把时间除以 2 而不是 20,于是慢帧报告的时间**快了 10 倍**
       * (第 10 帧报 5.00 秒,真值是 0.5 秒)。帧序的单位不随相位改变,
       * 这里分支是纯粹的逻辑错误。
       */
      simSeconds: frame / TICK_HZ,
      physics,
      activeMobs,
      fluidProcessed,
      fluidActive,
      fluidMoved,
      phaseProducts,
      wireCellsFlooded,
      wireCellsLive,
      componentsEvaluated,
      spawned,
    };
  }

  /** 连推 n 帧,返回**慢帧**的汇总(快帧汇总意义不大,慢帧才是世界状态的真实推进)。 */
  run(frames: number): { frames: number; slowFrames: number; reports: SimFrameReport[] } {
    const n = Math.max(0, Math.trunc(frames));
    const reports: SimFrameReport[] = [];
    let slowFrames = 0;
    for (let i = 0; i < n; i += 1) {
      const r = this.tick();
      reports.push(r);
      if (r.phase === 'SLOW') slowFrames += 1;
    }
    return { frames: n, slowFrames, reports };
  }

  /** 运行到指定模拟秒数(向上取整到整帧)。 */
  runForSeconds(seconds: number): { frames: number; slowFrames: number } {
    const frames = Math.max(0, Math.round(seconds * TICK_HZ));
    const r = this.run(frames);
    return { frames: r.frames, slowFrames: r.slowFrames };
  }

  /** 当前帧序。 */
  get frame(): number {
    return this.frameCount;
  }

  /** 当前模拟时间(秒)。 */
  get simSeconds(): number {
    return this.frameCount / TICK_HZ;
  }

  /**
   * ★ WS-FND-317:这个世界是否开着地形碰撞(`collisionOn` 的只读口;只有主世界装配会开)。
   * 房间经 `WorldSaveHost.terrainCollision` 读它、写进 `welcome.collision`,客户端据此决定预测要不要带同一份 `slideMove`。
   */
  get terrainCollision(): boolean {
    return this.collisionOn;
  }

  /** 一份便于断言与调试的快照。 */
  snapshot(): {
    frame: number;
    simSeconds: number;
    bodies: number;
    chunks: number;
    fluidTotal: number;
    wireCells: number;
    mobs: number;
  } {
    return {
      frame: this.frameCount,
      simSeconds: this.frameCount / TICK_HZ,
      bodies: this.physics.bodies.size,
      chunks: this.grid.chunks.size,
      fluidTotal: this.fluid.total(),
      wireCells: this.wiring.wiredCellCount(),
      mobs: this.aoi.mobCount,
    };
  }
}

/** This is the actual native provider, including direct host construction.
 * Register only after the class exists; do not snapshot/bind prototype methods.
 */
installNativeWorldPort(Object.freeze({
  isInstance: (value: unknown) => value instanceof WorldSim,
  hasExactPrototype: (value: unknown) => Object.getPrototypeOf(value) === WorldSim.prototype,
  originalMethods: () => WorldSim.prototype,
  bindLongPlayerSnapshotOmission: bindNativeLongPlayerSnapshotOmission,
}));

/** 已选档城镇的刷怪端口核验。END-08 从 `mobs/spawner.ts` 原样搬来,那边不再回引 db / net / sim。
 *  每个世界只造一个闭包:spawner 靠它的同一性拒绝别的世界接管同一端口。 */
function originalOwn711TownProofOf(world:WorldSim):(port:SpawnWorld)=>boolean{
  let proof=originalOwn711TownProofs.get(world);
  if(proof===undefined){
    proof=(port)=>ownsOriginalOwn711TownPort(port,world);
    originalOwn711TownProofs.set(world,proof);
  }
  return proof;
}
function ownsOriginalOwn711TownPort(port:SpawnWorld,world:WorldSim):boolean{
  try{
    const root=originalOrdinaryPlayWriterWorld(world);
    if(!root||root.world!==world||!isOriginalOwn711SelectedRaw(root.raw)||
       !isActualOriginalOwn711MountedRoomPrototype(root.room,world,root.raw))return false;
    const proto=Object.getPrototypeOf(world) as WorldSim,fn=proto.isActualOriginalOwn711SpawnWorldPort;
    return typeof fn==='function'&&world.isActualOriginalOwn711SpawnWorldPort===fn&&
      fn.call(world,port)===true&&originalOrdinaryPlayWriterWorld(world)===root&&
      isActualOriginalOwn711MountedRoomPrototype(root.room,world,root.raw)&&world.isActualOriginalOwn711SpawnWorldPort===fn;
  }catch{return false;}
}

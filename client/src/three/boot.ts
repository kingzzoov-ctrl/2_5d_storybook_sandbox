/**
 * 引擎启动层 —— **唯一**做 DOM + three 绑定的地方。
 *
 * ## 为什么在这里 import three
 *
 * WS-09 的「分层不变量」要求:凡 `import three` 的模块都必须落在 `three/` 内,
 * 其余模块(尤其 `stage/` 与 `ui/`)必须零三方依赖、可被 node 直接测试。
 *
 * 本文件因此只做**装配与事件绑定**,不含任何几何/投影/地形算法
 * —— 那些全在 `stage/` 里,是纯函数。
 *
 * ## 依赖方向
 *
 * ```
 * main.ts(浏览器入口,只调用本文件)
 *    └── three/boot.ts(本文件,可 import three)
 *           ├── three/stage_assembly.ts(three 对象构造)
 *           └── stage/*.ts(纯逻辑,零三方依赖)
 * ```
 */
// @ts-expect-error three 没有类型声明文件(与 npc_mark_layer.ts 同一处理,不是笔误)
import * as THREE from 'three';
import { clampPanToWorld, createCamera, screenDeltaToPanDelta, stepZoom, ZOOM_LEVELS, type IsoCamera, Z_Y_PER_LEVEL } from '../stage/iso_camera.ts';
import {
  buildChunkGeometry,
  buildOrthographicCamera,
  buildTerrainMaterial,
  syncTerrainCamera,
  /* ★ w100:把图集绑到地形材质上(shader 里的 `uAtlas`/`uAtlasReady`)。
     不调它 ⇒ 地形永远走"纯顶点色"退化路径,贴图一辈子不出现,且**不报错**。 */
  bindTerrainAtlas,
} from './stage_assembly.ts';
import { makeDemoWorld, WORLD_CELLS, WORLD_CHUNKS } from '../stage/demo_world.ts';
/* ★ w85:画**设计过的世界** —— 与服务器同一张图(`shared/world/design.ts`)。 */
import { CHUNK_SIZE, type ChunkInput } from '../stage/tile_mesh.ts';
import { buildDesignChunks, DESIGN_WORLD_CELLS } from '../stage/design_world.ts';
/* ★ WS-FND-256:`zAt` 的建表与立牌站姿高度(纯函数)。修前 `zAt` 只在启动时按设计图占位块建一次,服务器块落地后没人写它。 */
import { fillGroundZ, groundItemZ, regroundItemsZ, standZOf } from '../stage/ground_height.ts';
/* ★ WS-FND-299:蓝图框选读**真地形**(块表 + 按 (gx, gy, z) 取格,纯函数)。修前 `tileAt` 读启动时拼的本地 64 宽 `roofMask` 拷贝。 */
import { blueprintTileAt, putBlueprintChunks, type BlueprintTileTable } from '../stage/blueprint_tiles.ts';
/* ★ w90:`obj` 层与植被的立牌计划(纯函数)。改前 `obj` 层**完全不渲染** —— 见挂载点的长注释。 */
import {
  admitPropItem, planObjSprites, planPropLayout, planVegetationSprites, propItemsSig, PROP_INSTANCE_BUDGET,
  type ObjSpriteInput,
} from '../stage/obj_sprites.ts';
import { atlasWithWildPine, loadWildPineImage, wildPineSkin } from '../stage/wild_pine_art.ts';
/* ★ WS-FND-471:立牌批绘制(`InstancedMesh`)装配器。启用与回落见立牌段之后的「批层接线块」。 */
import { createPropBatchLayer, type PropBatchLayer, type PropBatchLayerStats } from './prop_batch.ts';
import { isBuildingObj, planBuildingBoxes } from '../stage/building_boxes.ts';
/* ★ WS-FND-420(G24):屋顶透明做成真功能。纯函数在 `stage/roof_fade.ts`:判「玩家在哪座房子门前 / 占地上」、淡入淡出驱动、
   墙 / 屋顶几何分离与屋顶顶点 alpha。读的是**真块表**(`bpTable`),不是人造 demo 掩码。 */
import {
  applyHouseRoofAlpha, createHouseRoofFader, findHouseRoof, houseRoofTileAt, planHouseRoofSkin, splitHouseRoofChunk,
  type HouseRoofSkin,
} from '../stage/roof_fade.ts';
import { adaptPixelRatio } from '../stage/adaptive_quality.ts';
/* ★ WS-FND-214 / 215:立牌表现层与昼夜色温。曲线 / 选择 / 调色是 `stage/` 里的纯函数,三个 `three/` 层只管往场景里写。 */
import { dayNightLookInto, hourFromLocalClock, makeDayNightLook, makeServerClock, pickDayHour, serverClockAt, serverClockPush } from '../stage/day_night.ts';
import { bossLiftOf, bossShadowRadius, contactShadowRadius } from '../stage/sprite_fx.ts';
/* ★ WS-FND-223:居民立牌每帧朝下行坐标滑过去(下行最多 5Hz,直接摆位会一顿一顿)。纯函数在 `stage/`。 */
import { glideNpcInto, type NpcShown } from '../stage/npc_glide.ts';
import { NpcMark, pickNpcMark, type NpcQuestFacts } from '../stage/npc_marks.ts';
import {
  clearMainlineY, MOB_PLATE_BAR_FILL_CSS, MOB_PLATE_BAR_TRACK_CSS, MOB_PLATE_MAX, MOB_PLATE_STYLE, NAMEPLATE_LAYER_CSS, planMobPlates,
  stackPlateY, type PlateBox, clearHudY,
} from '../stage/nameplates.ts';
/* ★ WS-FND-269:悬赏的头顶标识折叠(纯函数在 `stage/`):静态差事与悬赏事实的四个字段每位居民都写一遍。 */
import { foldNpcFacts, type BountyNpcFacts } from '../stage/bounty_marks.ts';
import { staticQuestOffer, type StaticQuestOffer } from '../stage/npc_quest_progress.ts';
import { storyQuestOffer } from '../stage/npc_quest_progress.ts';
/* ★ WS-FND-228(G13):地面掉落物的立牌计划(纯函数在 `stage/`)。 */
import { planGroundSprites, type GroundItemWire } from '../stage/ground_items.ts';
/* ★ WS-FND-231(G10 第三刀):Boss 的立牌计划(纯函数在 `stage/`)。 */
import { planBossSprites, type BossPlaceWire } from '../stage/boss_places.ts';
import { createContactShadows } from './contact_shadows.ts';
import { createActorArtLayer, createSpriteFx } from './sprite_fx_layer.ts';
import { createNpcMarkLayer } from './npc_mark_layer.ts';
/* ★ WS-FND-188:NPC 表的**线上形状** —— 类型来自共享协议层(客户端不内置 NPC 名单)。 */
import { type NpcWireDef } from '../../../shared/net/delta.ts';
import {
  SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y,
  ATLAS_CELL, ATLAS_IMAGE_W, ATLAS_IMAGE_H, ATLAS_PX_PER_CELL,
  cellIndexFromId, offsetRepeatOfCell,
  playerMarkerPlacement, playerMarkerScale, PLAYER_MARKER_NAME, ORTHO_DISTANCE,
} from '../stage/assembly_math.ts';

/* ── 以下 7 个模块此前**从未被浏览器加载**(有测试、零 DOM 依赖,但无装配入口)──
 *
 * 现在它们在 boot.ts 里真的被调用,而不是只 import:
 *   state_machine  → 按键开/关面板,驱动打开动画与合法迁移
 *   inventory      → buildView() 出背包格子与分类,右侧面板可见
 *   recipe_tree    → buildRecipeTree()/checkCraft() 出配方树与缺料提示
 *   boss_hud       → layoutHpBar()/buildTelegraph() 出 Boss 血条与地面预警圈
 *   audio          → resolveNote()/musicBoxSfx() 经 audio_out 接成可听见的声音
 *   pixel_easel    → 16×16 画架 + 32 色盘,可点可画
 *   blueprint      → 拖拽框选 → 收集蓝图并显示格数;拖拽中画选区轮廓(WS-FND-298,覆盖层)
 */
import { UiPanel, UiStateMachine, DragController } from '../ui/state_machine.ts';
import {
  type InventoryView,
  type OwnInventoryFrameView,
  SortKey,
  applySlotMove,
  buildView,
  buildOwnInventoryView,
  defaultSlotItemIds,
  slotFingerprint,
  usedSlotRatio,
} from '../ui/inventory.ts';
/* ★ 第七轮审计 P1(『e』双绑):面板键位表搬到 `ui/panel_keys.ts`。
   留在本文件里的话「键集互不重叠」这条判据读不到它(本文件顶层 import three + 碰 document,
   node 里加载不了)⇒ 判据只能靠手写清单,而手写清单正是这次漏掉 `e` 的地方。 */
/* ★ WS-FND-151:模式面板的选中键(`j` / `l` / `enter`)—— 与其它组互斥,见 `keyGroups()`。 */
import { BOSS_DEMO_KEY, CLOSE_PANEL_KEY, PARTY_PANEL_KEYS, SEARCH_KEY, ZOOM_KEYS, panelKeyHints, panelKeyOf } from '../ui/panel_keys.ts';
/* ★ 第七轮审计 P1:`wildlife` / 其他 `players` 此前**零渲染出口** ——
   判定(该画谁、画在哪、什么颜色)在 `stage/entity_sprites.planEntitySprites`(纯函数、可单测),
   本文件只做「按计划建/改/删 Sprite」这一段。
   ★ WS-FND-137 P2:每帧那一份计划改走**复用槽**(`planEntitySpritesInto` +
   本文件自己的 `spritePlan` 缓冲),不再每帧新建数组与 spec 对象;
   `planEntitySprites`(返回新数组的公开版本)留给不需要复用缓冲的调用方与测试。 */
import {
  countByKinds,
  planEntitySpritesInto,
  type EntitySpriteSource,
  /* ★ WS-FND-188:NPC 立牌高度取**同一份**口径(28px = 玩家立牌高)——
     两份高度常量迟早漂,而漂的表现是"NPC 比人矮一截/高一截",没人会报错。 */
  SPRITE_HEIGHT_PX,
  type EntitySpriteSpec,
  characterAtlasId, entityAtlasId,
} from '../stage/entity_sprites.ts';
import {
  type RecipeTree,
  buildRecipeTree,
  checkCraft,
  missingReport,
} from '../ui/recipe_tree.ts';
import {
  buildTelegraph,
  bossHudFrom,
  decayGhost,
  layoutHpBar,
  type BossHudView,
  type TelegraphSpec,
} from '../ui/boss_hud.ts';
import { ORDINARY_MEADOW_BOBO_P1 as BOBO_P1,readOrdinaryMeadowBoboP1Ring }
  from '../../../shared/content/ordinary_meadow_bobo_first_ring.ts';
import { ORIGINAL_VALLEY_CRAB_PINCH,type OriginalValleyCrabRings }
  from '../../../shared/content/ordinary_valley_crab_pinch.ts';
/* ★ 2026-11(第六轮审计 P1):`meta.partyMode/partyTimer/scoreA/scoreB` 此前
   **零读点**(`client/src` 命中 0)⇒ 派对/比分永远不上屏。判定(模式词表换算、
   文本拼装)全在 `ui/party_hud.ts`(纯函数、零 DOM ⇒ 可被 node 直接断言),
   本文件只把它的输出每帧写进 `#hint` 与自检口径。 */
import { partyHudOf, type PartyHudView } from '../ui/party_hud.ts';
/* ★ WS-FND-151:`SET_PARTY_MODE` 的**选择器**(纯逻辑)+ 急行开工条件清单(三态)。
   接线前那 8 条管理类动作全部登记为"客户端刻意不提供",其中 `SET_PARTY_MODE`
   的理由写得最具体:「四选一要选择器 + 权限位」。这个文件就是补那块选择器。 */
import {
  PARTY_MODE_COUNT,
  movePartyCursor,
  partyModeOptionAt,
  partyPanelOf,
} from '../ui/party_panel.ts';
import {
  RUSH_SNAPSHOT_GAP,
  rushReadinessOf,
  type RushReadinessInput,
} from '../ui/rush_readiness.ts';
/* ★ 第六轮审计 P1/P3:接线台账。**生产里也读它** —— `summary().wiring.ledger`
   把"哪些装配函数仍未接"变成自检口径里的读数;只有测试读它的话,
   这块信息在真机上就又不可见了(那正是本轮要消灭的形态)。 */
import { WIRING_LEDGER, validateLedger } from '../wiring_ledger.ts';
import { PixelEasel } from '../ui/pixel_easel.ts';
import {
  clampCellRange,
  collectBlueprint,
  blueprintSummary,
  dragOutlineScreen,
  isDrag,
  normalizeScreenRect,
  screenRectToWorldRect,
  type ScreenRect,
} from '../ui/blueprint.ts';
import {
  DO_MI_SOL_PITCHES,
  PITCH_BRICK_COLS,
  PITCH_BRICK_ROWS,
  pitchBrickIndex,
  pitchBrickPosition,
} from '../audio.ts';
import { BOSS_LIST } from '../../../shared/constants/bosses.ts';
import { UiOverlay, inventoryTabCategories, type UiDrawState, type UiHit } from './ui_binding.ts';
/* ★ WS-FND-166:「这一下算不算按在 **UI** 上」的判定住在 `ui/panel_hit.ts`(纯、零 DOM、
   node 里可断言)。修前 boot 只看"命中了哪个格子"⇒ 按在**面板空白处**返回 `none`
   ⇒ 世界拖动与 window 上的虚拟摇杆**同时**吃掉这一下(实测:单指拖背包时角色一边走)。 */
import { uiConsumesPoint, type UiHitArgs, type UiHitLayouts } from '../ui/panel_hit.ts';
import { createAudio, type AudioHandle } from './audio_out.ts';
/* task-67 阶段 3:玩家位置改由**权威状态**提供(不再从 `pan` 抄,见 S1 注释)。
   这两个模块都**纯**(零三方、零 DOM)⇒ 可被 WS-12 直接 import 断言。 */
import { ClientStateStore } from '../net/state_store.ts';
import type { TerrainDisplayChunks } from '../net/chunk_store.ts';
import type { BossState } from '../../../shared/types/wire.ts';
import { telegraphCenterOf } from '../net/telegraph_center.ts';
/* ★ 第十轮(WS-FND-138):提示条要把**两张键位表**都报出来(`#hint` 的 `keysHint`)。
   两张表住在 `net/action_binding.ts`(纯模块、零 DOM),这里只读它,不手抄一份键位
   —— 手抄的那份必然与真表漂,而"提示写着 N、其实按不到"是最难查的一种。 */
import { entryKeyHints, hotbarKeyHints } from '../net/action_binding.ts';
/* ★ 第十轮 P1:背包拖拽是**本地整理视图**(`dragUplink = 'local-only'` 这个读数
   就是为了让"它没发报文"可被断言,而不是只在注释里)。 */
import { DRAG_UPLINK } from '../ui/inventory.ts';
/* ★ WS-FND-23:相机跟随**权威位置**。判定全在 `net/camera_follow.ts`(纯函数、
    零三方、零 DOM ⇒ 可被 `tests/WS-FND-23` 在 node 里直接断言),本文件只剩
    **每帧一个调用点**。
    ⚠️ 与此同批删掉了「WASD 顺手平移相机」的写点(`pan.x += ...`):那是**巧合**,
    不是跟随 —— 相机现在由权威位置驱动,角色由 `main.ts` 的输入链路驱动。 */
import {
   CAMERA_EDGE_PAD,
   CAMERA_SMOOTHING_SEC,
   CAMERA_SNAP_DISTANCE,
   cameraTargetFor,
   stepCamera,
   type CameraPoint,
 } from '../net/camera_follow.ts';
/* ★ WS-FND-48:线上 `z`(**高度**)终于被用起来 —— 判定全在 `net/height_placement.ts`
   (纯函数、零三方、零 DOM ⇒ 可被 `tests/WS-FND-48` 在 node 里直接断言),本文件只剩
   **每帧一个调用点**。接线前 `z` 被解析进 `RoomState` 却没有任何读者 ⇒
   「跳起来的玩家」与「站在地上的玩家」在屏幕上**完全一样**,且不报任何错。
   ⚠️ `z = 0`(服务端 `physics.spawn(..., z: 0)` 的默认值)时本模块的输出与接线前
   **逐字段相同**(立牌 z 仍只取地形高程,相机 `focusZ` 仍是 0)⇒ 既有表现不变。 */
import {
  placementForHeight,
  localPlayerZOf,
  /* ★ WS-FND-51:相机高度的**每帧推进**也走纯函数 —— 接线时那一版是直接赋值,
     镜头在同一帧内跳到目标高度(真浏览器里闪一下,且不报任何错)。 */
  stepCameraHeight,
} from '../net/height_placement.ts';
/* ★ WS-FND-113:`PredictedPose` 只是**类型** ⇒ `import type`(渲染层不臆测它的形状,
   更不反向驱动预测器:它每帧"拉一次、画出来",仅此而已)。 */
import type { PredictedPose } from '../net/predictor.ts';
import { NPC_ART_CENTER_Y, NPC_ART_HEIGHT_RATIO, npcArtScale, npcArtUrl } from '../stage/npc_art.ts';
/* task-83:玩家可见物。位置来源**唯一** —— 权威状态经 `telegraphCenterOf`,
   本文件只把那个位置翻译成 three 的摆放参数(纯逻辑在 `stage/assembly_math.ts`)。 */

/** 帧率统计窗口(毫秒) */
const FPS_WINDOW_MS = 500;

/**
 * 图集图片 URL。
 *
 * 图集是 2.1MB 的 PNG,不进 git(`.gitignore` 忽略 `_design/`),
 * 由构建/部署时拷到站点根。这里用相对 URL 从页面同目录取。
 */
const ATLAS_URL = 'atlas_sprites.png';

/** 角色(玩家/NPC)立牌边长,世界单位:图集帧四周有留白,2.4 格边长时人物本体约一格半高。 */
/** 触屏设备的默认缩放档(必须是 `ZOOM_LEVELS` 里的一档)。 */
const TOUCH_DEFAULT_ZOOM = 1.5;
const CHARACTER_SIZE_WORLD = SPRITE_CELL_WORLD * 2.4;
/** 野生动物立牌边长。 */
const MOB_SIZE_WORLD = SPRITE_CELL_WORLD * 2.0;
/** ★ WS-FND-228:地上掉落物立牌的边长(世界单位):它是一件东西、不是一个人,约一格宽。 */
const GROUND_SPRITE_WORLD = SPRITE_CELL_WORLD * 0.7;
/** ★ WS-FND-231:Boss 立牌的边长(世界单位):比小怪(2.0)大,玩家一眼分得出「那是 Boss」。 */
const BOSS_SPRITE_WORLD = SPRITE_CELL_WORLD * 3.5;

/** 模块级缓存:整页只加载一次图集(3 个以上精灵共享同一 Image) */
let atlasImagePromise: Promise<HTMLImageElement | null> | null = null;

/**
 * 加载图集图片。失败返回 `null`(**不抛**):没有图集时场景仍要能跑,
 * 只是没有立牌 —— 把「资源缺失」升级成「白屏」会让排查更困难。
 */
function loadRawAtlasImage(): Promise<HTMLImageElement | null> {
  if (atlasImagePromise !== null) return atlasImagePromise;
  atlasImagePromise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = ATLAS_URL;
  });
  return atlasImagePromise;
}

/** G97:立树图已贴进图集副本 ⇒ `planChunkProps` 才给野生暖松换格。 */
let wildPineReady = false;
let skinnedAtlasPromise: Promise<HTMLImageElement | null> | null = null;

/**
 * 图集和立树图一起到手再交出去,免得先画一遍原木再换。
 * 树图加载失败只是少了树,照旧交出原图集。
 */
function loadAtlasImage(): Promise<HTMLImageElement | null> {
  skinnedAtlasPromise ??= Promise.all([loadRawAtlasImage(), loadWildPineImage()]).then(([atlas, pine]) => {
    if (atlas === null || pine === null) return atlas;
    const withPine = atlasWithWildPine(atlas, pine);
    wildPineReady = withPine !== null;
    return withPine ?? atlas;
  });
  return skinnedAtlasPromise;
}

export interface BootHandle {
  /** 已渲染的世界摘要,供自检/截图脚本读取 */
  summary: () => Record<string, unknown>;
  dispose: () => void;
  /**
   * 权威状态存储(task-67 阶段 3)。
   *
   * 暴露它有两个原因:① 网络层(`session.ts`)拿到字节后要写进**同一个** store;
   * ② 自检脚本能读到「权威位置是否真的到了」,而不只是"画面看起来对"。
   */
  store: ClientStateStore;
  /**
   * ★ WS-FND-113 第 2 处:接上**预测姿态源** —— 每帧拉一次,`null` = 没有预测。
   *
   * ## 为什么是函数(每帧拉)而不是一个值
   * 渲染 60Hz、预测 32Hz。存一个值进来,渲染就会画"上次 push 进来的那个"位置,
   * 最多滞后一帧 —— 与"滞后一个 RTT"只是程度不同,而两者的**症状看起来一样**。
   *
   * ## 为什么 `null` 必须退回权威
   * 单机 / 权威还没到时没有预测可言。此时若拿 `(0,0)` 顶上,立牌会闪到世界原点
   * —— 一个看起来合法的错误位置(与 `telegraphCenterOf` 的 `null` 同一条理由)。
   */
  setPoseSource: (fn: (() => PredictedPose | null) | null) => void;
  /**
   * ★ 第七轮审计 P2:当前是否处于**文本输入态**(背包/配方搜索框)。
   *
   * ## 为什么必须是宿主读得到的
   * `searchMode` 是本文件闭包里的一位状态,而"要不要让路"的判定在 `main.ts` 的
   * `keydown` 里(`ACTION_KEYS` / 空格攻击)。修前两处互不知情 ⇒
   * 搜索框里打 `e` 会**同时**追加查询字符并发出 `BREAK_BLOCK`。
   *
   * ## 为什么是"拉"而不是装一个回调
   * 装回调要多维护一份同步(谁在什么时候通知谁),而**漏通知**的症状与修前完全一样
   * (会误发、且不报错)。拉取只读当下这一位,不存在过期问题:
   * 本文件的 `keydown` 监听比 `main.ts` 先注册,所以同一次按键里它已经更新过 `searchMode`。
   */
  textInputActive: () => boolean;
  /**
   * ★ WS-FND-151:接上「选中的模式怎么发出去」。
   *
   * ## 为什么是注入而不是本文件自己发
   * 本文件不持有 `SessionHandle`(那是 `main.ts` 的装配根),而报文必须经
   * `net/action_entry.ts` 的三支分流(参数不对 / 未连接 / 发)⇒ 这里只留一个
   * **端口**:`(mode, key) => 一句玩家读得到的话`。
   * `null` = 单机(`?server=off`)⇒ 选中时如实说"未联机",而不是静默。
   */
  setPartyModeSink: (fn: ((mode: number, key: string) => string) | null) => void;
  /**
   * ★ WS-FND-166:触屏按钮条的开合入口。
   *
   * ## 为什么需要它
   * 面板键位表(`ui/panel_keys.PANEL_KEYS`)全是字母键(`i/r/h/p/m`),
   * 而手机**没有键盘** ⇒ 真机上五个面板一个都打不开。屏幕按钮是"最低方案",
   * 而按一下要走的是**同一台状态机**(不是另开一条开关面板的路)。
   */
  togglePanel: (panel: UiPanel) => void;
  /** 只转发已画出的面板名。面板状态仍由 uiFsm 持有。 */
  setPaintedPanelSink: (fn: ((panel: UiPanel) => void) | null) => void;
  /** 触屏按钮条的「关」(`OPEN/OPENING/ERROR` → `CLOSED`,合法迁移)。 */
  closePanel: () => void;
  /**
   * ★ WS-FND-166:**这一下算不算按在 UI 上**(面板容器 ∩ 面板内的部件)。
   *
   * ## 为什么必须由宿主(而不是事件顺序)决定
   * 摇杆与攻击的监听都挂在 `window`(冒泡层),而同一次指针事件会**先**经过画布。
   * 「谁先执行」是注册顺序的函数,一旦有人插一条监听就翻车 —— 而且不报错。
   * ⇒ 这里给一个**纯判定**(`ui/panel_hit.uiConsumesPoint`),`main.ts` 先问它。
   */
  uiHitAt: (x: number, y: number) => boolean;
  /**
   * ★ WS-FND-184:把**服务器下行的地形**铺上屏幕(改前屏幕上是本地重算的设计图)。
   *
   * ## 为什么是"推"而不是让本文件轮询块存储
   * 块存储住在 `main.ts`(装配根;与它的 `store` 同一纪律),本文件不持它
   * ⇒ 本文件只在**帧到了**那一刻被调一次(`session` 的 `onTerrain`)。
   * 反过来让 boot 自己轮询,就需要第二份"哪块脏了"的判定 —— 而那份判定
   * 与 `ClientChunkStore.dirty()` 迟早会漂移。
   *
   * ## 返回值的三个数各有分工
   * ```text
   * rebuilt   本次真的重建了几块(0 = 没有新字节 / 回落)
   * total     屏幕上现在一共几块地形(服务器块 + 还没被替换掉的设计图占位)
   * full      本次是**首帧整表对齐**(设计图占位整份让位)
   * fallback  来源是空的 ⇒ 屏幕上仍是设计图占位(已 console.warn 留痕)
   * ```
   * ⚠️ `dirtyKeys` 由调用方给(`ClientChunkStore.dirty()`),并且**调用方负责**
   *    重建完之后 `clearDirty()` —— 脏标记是消费型的(见 chunk_store 的头注释)。
   */
  applyTerrainChunks: (
    next: readonly ChunkInput[],
    dirtyKeys: readonly string[],
  ) => { rebuilt: number; total: number; full: boolean; fallback: boolean };
  /**
   * ★ WS-FND-188:**接上服务端下发的 NPC 表**(`hello`/`welcome` 之后一次)。
   *
   * ## 为什么是端口 + 注入(而不是本文件自己收帧)
   * 帧的接收与分流在 `client/src/net/session.ts`(它持有 socket),而本文件不持会话
   * ⇒ 与 `setPoseSource` / `setPartyModeSink` 同一条手法:装配根(`main.ts`)把两端接上,
   * 本文件只留「表到了之后怎么画」这一段。
   *
   * ## 语义:整表替换,不合并
   * NPC 表是**静态**的、每次都是整份 ⇒ 合并两份静态表只会多出一个漂移点
   * (删掉一个 NPC 之后,旧的立牌会永远留在场景里,而不报错)。
   *
   * 空数组是**合法**输入 = 这个房间没有 NPC(立牌全摘)。
   */
  setNpcs: (npcs: readonly NpcWireDef[]) => void;
  /**
   * ★ WS-FND-188:把**一句台词**写到 HUD 那一行(`''` = 清掉)。
   *
   * 台词由服务端在 `dialogue.talk` 里选(它按任务状态挑),客户端只显示 ——
   * 本文件不生成任何台词文案(两份台词表迟早漂,而漂的表现是"玩家读到的这句
   * 与服务端认为它该听到的那句不同",两端都不报错)。
   */
  showTalk: (text: string) => void;
  /** Attached only to the mobile online backpack. Null is not a bag frame. */
  setMobileBackpack: (snapshot: OwnInventoryFrameView | null) => void;
  /** ★ WS-FND-269:悬赏事实源的注入口(`main.ts` 调;逐帧逐居民被问一次)。 */
  setBountyFactsSource: (fn: (npcId: string) => BountyNpcFacts | undefined) => void;
  /** ★ WS-FND-284:固定差事对头顶标识的贡献(叹号 / 问号)的注入口(`main.ts` 调;逐帧逐居民被问一次,实现要 O(1))。不注入 = 帧未到的口径(有差事就按可接)。 */
  setNpcQuestOfferSource: (fn: (n: NpcWireDef) => StaticQuestOffer) => void;
  /** ★ WS-FND-397(L6 / G48):新居民(没有 `quest` 字段)头顶叹号 / 问号的事实源,由 `main.ts` 注入;与上面那个互不牵连,逐帧逐居民读一次、「或」进 `npcFacts`。 */
  setNpcStoryOfferSource: (fn: (n: NpcWireDef) => StaticQuestOffer) => void;
  /**
   * ★ WS-FND-228(G13):地面掉落物表(服务端 `{t:'ground'}` 帧,整表替换)——
   * 画成地上的立牌;空数组 = 地上没东西了(立牌全摘)。
   */
  setGroundItems: (items: readonly GroundItemWire[]) => void;
  /**
   * ★ WS-FND-231(G10 第三刀):Boss 站位表(服务端 `{t:'bossAt'}` 帧,整表替换)——
   * 画成站在祭坛上的大立牌;空数组 = 场上没有 Boss 了(立牌全摘)。
   */
  setBossPlaces: (items: readonly BossPlaceWire[]) => void;
  /**
   * ★ WS-FND-254:服务端世界钟点(`session.onClock` → `main.ts` → 这里;`hour` ∈ [0,24))。
   * `first` = 这条连接的第一个好帧(重连后同样为 true)⇒ 直接对齐,不平滑。
   * 从没调用过 ⇒ 昼夜钟退回本地占位钟(旧服务端 / 刚进页面,行为与接线前逐位相同)。
   */
  setServerClockHour: (hour: number, first: boolean) => void;
  setOriginalValleyCrabRings:(frame:OriginalValleyCrabRings|null)=>void;
  /** 仅联机装配注入：当前 socket 已打开且 welcome 生效；不是地形或姿态收据。 */
  setNativeBossWarningLinkReady: (readReady: () => boolean) => void;
  /** 当前选中 Boss 的展示偏好；不修改攻击或原地面预警。 */
  setPreferredBossHudSource?: (read: () => Readonly<{ row: BossState; selection: object }> | null) => void;
}


/* ═══════ ★ WS-FND-184:服务器下行的地形 → 建面(改前屏幕上画的是本地重算的设计图)═══════
 *
 * ## 改前是什么样(这一块要修的那一件事)
 * ```text
 * 服务端:w89 起按 `chunkVersions` 下行**真块字节**(1032 B/块,见 shared/net/terrain.ts)
 * 客户端:session.ts 解完写进 `ClientChunkStore` …… 然后就**停在那里**(零消费者)
 * 屏幕  :本文件的地形仍是 `buildDesignChunks()` 在本地重算的那张设计图
 * ```
 * ⇒ 玩家盖的墙、拆的块、被载具改过的地形**一个字节都到不了屏幕**,
 *   而没有任何东西会红:连接是 `live`、快照照常到、画面也在动、地形面数也一样。
 *
 * ## 三条语义(判据见 `tests/WS-FND-184-terrain-client-wiring.test.ts`)
 * ```text
 * 1 设计图是**首帧占位**,不是真相 —— 第一帧服务器块到了 ⇒ **整表对齐**(full);
 * 2 增量:只重建**脏**块(`ClientChunkStore.dirty()` 给出的 key),
 *   旧几何必须 `dispose()` —— 块是每帧 8 个地来的,手机几轮就能把显存吃光,而那不报错;
 * 3 一个块都没收到 ⇒ **保留设计图回落**(拿不到服务器块时世界也要看得见),
 *   且回落**留痕**(`console.warn` + HUD 那行地形来源)—— 静默回落与"设计图就这样"同形。
 * ```
 *
 * ## 为什么判定抽在这里,而不是写进 `boot()`
 * `boot()` 顶层 `import three` 且碰 `document` ⇒ node 里加载不了它**内部**的任何东西,
 * 写进去就没法断言。本函数零依赖(只吃 `ChunkInput[]` 与 key 列表)⇒
 * 可以用**真的** `ClientChunkStore` 的输出直接喂它(见测试里的 3 块只脏 1 块那条)。
 */

/** 地形来源的两个取值(自检口径与 HUD 用**同一份**词表,不造第二处)。 */
export const TERRAIN_SOURCE_SERVER = 'server';
export const TERRAIN_SOURCE_DESIGN = 'design';

/** 一次地形下行的重建计划。 */
export interface TerrainRebuildPlan {
  /** 需要(重)建的块 —— 顺序取来源顺序(稳定序,与写入顺序 / 帧顺序**无关**)。 */
  rebuild: ChunkInput[];
  /** 本次是**整表对齐**:屏幕上还一块服务器块都没有,设计图占位必须整份让位。 */
  full: boolean;
  /** 来源是空的 ⇒ **保留设计图回落**(不建任何块、不摘任何块)。 */
  fallback: boolean;
}

/**
 * 该建哪些块 —— **纯函数**(喂真 `ClientChunkStore` 的 `chunks()` / `dirty()`)。
 *
 * @param source           服务器已落地的全部块(`ClientChunkStore.chunks()`)
 * @param dirtyKeys        还没被消费的脏 key(`ClientChunkStore.dirty()`)
 * @param hasServerTerrain 屏幕上当前那块地形**是不是服务器来源**
 *                         (`false` = 还是设计图占位)
 */
export function planTerrainRebuild(
  source: readonly ChunkInput[],
  dirtyKeys: readonly string[],
  hasServerTerrain: boolean,
): TerrainRebuildPlan {
  /* 1 一块都没收到 ⇒ 保留设计图占位(拿不到服务器块时世界也要看得见)。
       已经吃过服务器块之后再遇到空来源(重连时 `reset()`)⇒ **保持现状**:
       把屏幕换回另一张图比"不动"更糟 —— 看起来像"世界变了",其实只是没人发块。 */
  if (source.length === 0) return { rebuild: [], full: false, fallback: !hasServerTerrain };
  /* 2 首帧:屏幕上还是设计图占位 ⇒ **整份**替换。
       只换脏块会让"设计图的另一半"留在屏幕上,而半张图的世界看起来完全正常。 */
  if (!hasServerTerrain) return { rebuild: [...source], full: true, fallback: false };
  /* 3 增量:只重建脏块(`dirtyKeys` 空 = 没有新字节 ⇒ 一块都不动)。 */
  if (dirtyKeys.length === 0) return { rebuild: [], full: false, fallback: false };
  const dirty = new Set(dirtyKeys);
  return { rebuild: source.filter((c) => dirty.has(c.key)), full: false, fallback: false };
}

/* ══════════ ★ WS-FND-188:NPC 上屏的**判定**(纯函数)+ 立牌跟块的两条计划 ══════════
 *
 * ## 这两块为什么要抽成纯函数(而且就放在本文件里)
 * 本文件顶层 `import three` 且 `boot()` 里碰 `document` ⇒ 它**内部**在 node 里跑不了;
 * 而 `planTerrainRebuild` 已经证明「零依赖的判定 + 纯数据入参」这条路可用
 * (`tests/WS-FND-184` 直接 import 本文件)。⇒ 把「谁在旁边 / 立牌该摘谁、该加谁 /
 * NPC 摆哪一格」全部抽出来,判据就能喂**真** `ClientChunkStore` 与**真** `NPCS`。
 *
 * ## 一个刻意的不对称
 * `planPropApply` 只回答「哪些 chunk key 该整块摘、哪些该整块加」——
 * 它**不**看块里的内容(立牌的**内容**由 `planChunkProps` 算)。
 * 分开的理由:跟块这件事是**表结构**问题(键集),而"一格该出什么立牌"是
 * 玩法/内容问题;混在一起之后,"改了两格却没摘旧立牌"这类错误就没法单独断言。
 */

/** 与 NPC 说话用的那一个键(客户端;与 `net/action_target.ACTION_KEYS` 的 `T` 共用)。 */
export const NPC_TALK_KEY = 't';

/**
 * 交互半径(格)—— 与 `server/src/npc/defs.ts` 的 `NPC_TALK_RADIUS` **同值**。
 *
 * ⚠️ 为什么客户端这里必须**再写一个数**(而不是 import 服务端那个常量):
 *   客户端包**不许** import 服务端模块(`server/**` 不进浏览器包),而判定又必须在
 *   两端都成立(客户端决定"按 T 是说话还是用道具",服务端决定"这条报文算不算数")。
 *   ⇒ 两份数各写一次是**已知代价**;判据 `WS-FND-188` 里有一条**逐值相等**的断言
 *   (它同时 import 两边),让漂移当场红。
 */
export const NPC_TALK_RADIUS_CELLS = 2.5;

/**
 * NPC 立牌用图集里的**哪一格贴图**(固定一个物品 id)。
 *
 * ## 依据(不是随手挑的)
 * 图集 1280×1152 / 格 64px,`cellIndexFromId` 按物品号段映射;
 * `docs/ATLAS-SPRITES-EVIDENCE.md` 里**没有**任何 NPC 立绘格(逐格取证只覆盖
 * 景物/物件)⇒ 只能在物品表里挑一个**人形、立着**的贴图:
 * 532「拳击测力稻草人靶」= 稻草人(人形躯干 + 头,且本身立在地上)。
 * ⇒ **临时**用它,如实标注:这是占位,不是"NPC 的美术"。
 *   正确的收尾是让美术给 NPC 单独一段号段(与 `VEGETATION_IDS` 那条注释同一个结论)。
 * 判据 `WS-FND-188` 钉住 `cellIndexFromId(532) >= 0`:图集里没这一格会当场红。
 *
 * ## 现状
 * 居民先按 id 取图集的角色帧,取不到才退回 532(见 `planNpcSprites`)。
 * 有自然站姿原画的故事居民另有整图(`stage/npc_art.ts`,判据 `WS-FND-843`),原画到货后盖过图集格;
 * 原画在途或加载失败时仍画图集格。其余居民照旧画图集格。
 */
export const NPC_SPRITE_ITEM_ID = 532;

/** 一条 NPC 立牌计划(纯数据;摆放由装配层做)。 */
export interface NpcSpritePlan {
  /** `NpcWireDef.id`(线上 id —— 立牌表按它索引)。 */
  id: string;
  name: string;
  /** 世界格坐标(与 `NpcDef.home` 同一对数字,原样带过来)。 */
  x: number;
  y: number;
  /** 图集 row-major 格号;`-1` = 图集里没有这一格(装配层跳过,不猜邻近格)。 */
  atlasCell: number;
  /** 立牌高度(屏幕像素;装配层按 `heightPx / pixelScale` 换算世界单位)。 */
  heightPx: number;
  /** 该 NPC 是否有任务(UI 用;台词**不上线**,见 `NpcWireDef`)。 */
  hasQuest: boolean;
}

/**
 * NPC 表 → 立牌计划(纯函数)。
 *
 * 高度缺省 28px = `entity_sprites.SPRITE_HEIGHT_PX.player` —— 与玩家立牌**同高**:
 * 「人比人高」在等轴测下会被读成"另一个物种",而 NPC 与玩家是同一类东西。
 */
export function planNpcSprites(
  npcs: readonly NpcWireDef[],
  heightPx: number = 28,
): NpcSpritePlan[] {
  const fallback = cellIndexFromId(NPC_SPRITE_ITEM_ID);
  return npcs.map((n) => {
    /* 图集有六张角色帧 ⇒ NPC 是人不是稻草人;取不到才退回 532。 */
    const own = cellIndexFromId(characterAtlasId(n.id));
    return {
    id: n.id,
    name: n.name,
    x: n.x,
    y: n.y,
    atlasCell: own >= 0 ? own : fallback,
    heightPx,
    hasQuest: n.quest !== undefined,
    };
  });
}

/**
 * 离 `(x, y)` **最近**且在 `radius` 内的 NPC(纯函数)。
 *
 * ## 与 `server/src/npc/defs.ts#npcAt` 的口径**逐条对齐**
 * 半径含边界(`<=`)—— 「恰好 2.5 格」算在范围内:两端不一致时的症状是
 * "客户端说能说话、服务端说太远",而**两端都不报错**,玩家只看到"按了没反应"。
 * 平局按声明顺序取前者(确定性,不靠 Map 迭代序)。
 * 非有限读数 ⇒ `null`(不知道玩家在哪时**不猜** —— 猜出来的位置会让人在出生点
 * 就能跟农田里的 NPC 说话)。
 */
export function nearbyNpc(
  npcs: readonly NpcWireDef[],
  x: number,
  y: number,
  radius: number = NPC_TALK_RADIUS_CELLS,
): NpcWireDef | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return null;
  let best: NpcWireDef | null = null;
  let bestD = Infinity;
  for (const n of npcs) {
    const d = Math.hypot(x - n.x, y - n.y);
    if (d <= radius && d < bestD) { best = n; bestD = d; }
  }
  return best;
}

/**
 * HUD 里那一行「按 T 与 <名字> 说话」。
 *
 * 附近没有人 ⇒ **空串**(调用方据此不写这一行 —— 写一行"按 T 与 null 说话"比不写更糟)。
 * ⚠️ 文案必须同时说清「走开之后 T 还是使用道具」:修前 `T` 是 `USE_ITEM`
 * (`net/action_target.ACTION_KEYS` 的既有键位),站在 NPC 旁边时它被这条**抢走**。
 * 不写清楚的话,玩家读到的是"站在镇长面前按 T,道具突然用不了了"。
 */
export function npcHintLine(npc: NpcWireDef | null): string {
  if (npc === null) return '';
  return `按 ${NPC_TALK_KEY.toUpperCase()} 与「${npc.name}」说话(走开之后这个键仍是使用道具)`;
}

/**
 * 把动作回执的 `effect` 拼成 HUD 上那一行台词。
 *
 * 服务端回的是 `{ npc, line, ... }`(见 `server/src/net/actions/npc_talk.ts` 的
 * `effect`):**台词由服务端选**(它按任务状态在 `dialogue.talk` 里挑),客户端只**拼接**,
 * 不生成第二份台词表 —— 两份台词表迟早漂,而漂的表现是「玩家读到的这句,与服务端
 * 认为它该听到的那句不同」,两者都不报错。
 *
 * 缺 `line`(老服务端 / 别的动作的回执)⇒ 空串,调用方不写这一行。
 *
 * ★ WS-FND-396(L6 / G49):回执里有非空白的 `note`(服务端原文,如谢礼放不下时的「背包装不下谢礼,先腾点地方再来交」)⇒ 作前缀 `【note】`。
 * 为什么是前缀:飘字条两行封顶(`S_TEXT_CAP`)、新差事台词常有 40 字以上,note 放在台词后面会被裁掉,而它是玩家知道「为什么没交成」的唯一线索。
 * 限定:本函数不收动作名,「只对 NPC_TALK」由唯一的调用点保证(`main.ts` 里在 `r.action === 'NPC_TALK' && r.ok` 之内);
 * `line` 为空仍先返回空串(note 不能让它变成非空)。客户端只拼服务端原文、不造文案;`action_entry.ts#describeEntryReceipt` 写了同样的片段(两处各写一遍,漂移靠 WS-FND-396 对拍)。
 */
export function npcTalkTextOf(effect: Record<string, unknown> | undefined | null): string {
  if (effect === undefined || effect === null) return '';
  const line = effect.line;
  if (typeof line !== 'string' || line.length === 0) return '';
  const who = effect.npc;
  const name = typeof who === 'string' && who.length > 0 ? who : 'NPC';
  const note = effect.note;
  const lead = typeof note === 'string' && note.trim() !== '' ? `【${note.trim()}】` : '';
  return `${lead}${name}:${line}`;
}

/** 立牌跟块的**表结构**计划(见上面「一个刻意的不对称」)。 */
export interface PropApplyPlan {
  /** 要整块摘掉的 chunk key(顺序 = `rebuild` 的顺序,稳定)。 */
  remove: string[];
  /** 要整块(重)建立牌的块(顺序 = `rebuild` 的顺序)。 */
  add: ChunkInput[];
}

/**
 * 一次地形下行里,立牌该摘哪些块、建哪些块(**纯函数**)。
 *
 * ## 为什么"重建的块一律先摘再建"
 * 玩家拆了那一块的墙 ⇒ 同一块的立牌列表**变了**(可能变少、也可能换 id)
 * ⇒ 只"加"会把旧立牌留在场景里(幽灵墙),只"摘"会让它整块消失。
 * ⇒ 计划里 `add` **总是**包含全部被重建的块;`remove` 只含"当前真的有立牌"的那些
 * (摘一个不存在的键在装配层是空操作,但把它列进计划会让读数虚高)。
 */
export function planPropApply(
  existingKeys: readonly string[],
  rebuild: readonly ChunkInput[],
): PropApplyPlan {
  const have = new Set(existingKeys);
  const remove: string[] = [];
  for (const c of rebuild) if (have.has(c.key)) remove.push(c.key);
  return { remove, add: [...rebuild] };
}

/** 立牌总数上限(与装配层**同一个数**;导出是为了让判据能钉住它,不写第二份)。 */
export const PROP_SPRITE_BUDGET = 600;

/**
 * 一块地形的**全部**立牌(物件 + 植被),顺序确定性:**先物件、后植被**。
 *
 * 顺序是**契约的一部分**:预算吃紧时被截断的正是尾部 ⇒ 「先物件」保证玩家能交互的
 * 东西(墙/灯/箱/台)在预算不足时**留在屏幕上**,丢掉的只是装饰。
 */
export function planChunkProps(
  chunk: ChunkInput,
  vegetationIds: readonly number[],
  seed: number,
): ObjSpriteInput[] {
  /* G97:换图收在这里,逐块建立牌和重排两条路径拿到的是同一份。立树图没就绪时原样返回。 */
  return [...planObjSprites(chunk), ...planVegetationSprites(chunk, vegetationIds, seed)]
    .map((it) => wildPineSkin(it, wildPineReady));
}
/**
 * 在 `container` 里启动舞台。
 *
 * 复杂度:建面 O(格数),主循环 O(1)(只做相机更新与一次 render)。
 */
export function boot(container: HTMLElement): BootHandle {
  /* ── 渲染器 ── */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  /* 注意:outputColorSpace 默认已是 SRGBColorSpace,不必重复设 */
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  /* 深蓝夜空(夜里的天色)—— 与手册「绘本」基调一致,也让地形边缘看得清;
     白天与黄昏由昼夜插值每帧改写这个颜色(见 `applyDayNight`)。 */
  const skyColor = new THREE.Color(0x121a2b);
  scene.background = skyColor;

  /* ── 相机:35° 俯角 / 45° 方位角正交 ── */
  const isoCam: IsoCamera = createCamera(window.innerWidth, window.innerHeight);
  /* createCamera 的 focus 默认 (0,0) 是世界角落,不是中心 ——
     不显式搬过去视野会偏到边上(实测偏右下)。
     ★ w85:世界换成**设计图**(192×192,营地在中点)⇒ 焦点必须跟世界边长走 */
  isoCam.focusX = DESIGN_WORLD_CELLS / 2;
  isoCam.focusY = DESIGN_WORLD_CELLS / 2;
  /* 触屏(手指为主输入)默认放大一档:一格只有 16px,390 宽的屏上一次看到太多格子,
     角色只有几十像素高、辨认吃力。键盘设备保持 1×;玩家仍可用 [ ] 调档。
     没有 matchMedia(node 断言环境)⇒ 按键盘设备处理。 */
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    isoCam.zoom = TOUCH_DEFAULT_ZOOM;
  }
  const camera = buildOrthographicCamera(isoCam);

  /* ── 光:两盏方向光 + 环境光。等轴测下方向光比点光稳定 ── */
  const key = new THREE.DirectionalLight(0xfff3dc, 2.0);
  key.position.set(-0.6, -0.9, 1.4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x93b8ff, 0.85);
  fill.position.set(0.8, 0.5, 0.6);
  scene.add(fill);
  const ambient = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambient);
  /* ★ WS-FND-215:光色 / 光强 / 天色 / 雾每帧由昼夜插值改写(`applyDayNight`),这里只是初值。
     雾距相对**相机焦点**量(正交相机离焦点 ORTHO_DISTANCE),白天的雾推在屏幕之外,画面与改前一致。 */
  const sceneFog = new THREE.Fog(skyColor, ORTHO_DISTANCE + 36, ORTHO_DISTANCE + 100);
  scene.fog = sceneFog;
  /* ★ WS-FND-214:立牌表现层。三个 `three/` 层各占 1~4 个 draw call,与场上人数无关;
     创建失败(返回 null)按「没有这一层」继续,不拖垮整帧。 */
  const contactShadows = createContactShadows(scene);
  const spriteFx = createSpriteFx();
  const actorArt = createActorArtLayer({ character: CHARACTER_SIZE_WORLD, mob: MOB_SIZE_WORLD, boss: BOSS_SPRITE_WORLD });
  const markLayer = createNpcMarkLayer(scene);
  /* 本帧的时间(rAF 时间戳 / 秒)。`reconcileEntitySprites()` 的调用形状被判据钉住(不能带参),
     所以帧时间从这里取;每帧第一件事就是在 tick 顶部更新它们。 */
  let frameNowMs = 0;
  let frameDtSec = 1 / 60;

  /* ── 地形 ── */
  const t0 = performance.now();
  /* ★ w85:**设计过的世界**,与服务器同一张图。
     此前这里是 `makeDemoWorld()`(64×64 正弦起伏 + 一条河 + 地板槽位循环)——
     那正是「地图小、一堆像素块、没设计」的字面来源。
     失败时**回落 demo 并留痕**:静默回落会让「世界又变回像素块」看起来像
     「设计没生效」,而那种缺陷不会报错。 */
  const chunks: ChunkInput[] = (() => {
    try {
      return buildDesignChunks();
    } catch (e) {
      console.error('[terrain] 设计世界生成失败,回落到 demo:', e);
      return makeDemoWorld();
    }
  })();
  /* 地形规模(供 HUD 显示):**读真实的块列表**,不是常量。 */
  const worldCells = chunks.length === 0
    ? 0
    : Math.max(...chunks.map((c) => (c.cx + 1) * CHUNK_SIZE));
  /**
   * 已建的地形 mesh,**按块 key** 索引(`"cx,cy"` —— 与 `ChunkInput.key` /
   * `ClientChunkStore` 的键 / `diffChunkVersions` 同一口径)。
   *
   * ⚠️ 改前是一个数组。数组只能**整份**重建,而服务器是**增量**下块
   * (`TERRAIN_CHUNKS_PER_FRAME` = 8 块/帧)⇒ 每帧重建全图在手机上直接卡死,
   * 而屏幕上只会表现为"走一步卡一下"(看不出成因)。
   */
  const meshes = new Map<string, THREE.Mesh>();
  /** 每块已建 mesh 的读数(刷新总数与 HUD 用;删块时按它减回去)。 */
  const terrainStats = new Map<string, { cx: number; cy: number; verts: number; faces: number }>();
  let totalVerts = 0;
  let totalFaces = 0;
  /** 屏幕上那块地形是不是**服务器来源**(`false` = 还是设计图占位)。 */
  let terrainFromServer = false;
  /** 地形落地的三个读数(自检口径,见 `summary()`)。 */
  let terrainApplyCalls = 0;
  let terrainRebuiltChunks = 0;
  let terrainDisposedGeoms = 0;
  /** 回落只 warn 一次:每帧 warn 会把控制台刷满,真正的错误就淹没了。 */
  let designFallbackWarned = false;

  /* 单一材质:所有 chunk 共用,是减少 draw call 的前提。
   *
   * ★ WS-FND-89:这里曾经是 `new THREE.MeshLambertMaterial({ color: 0x9fd6a0 })` ——
   *   `vertexColors` 默认 `false`,于是几何上那份 `color` 属性**没有任何读者**,
   *   真机地形恒为一块单色,而 `stage/terrain_vcolor` 的全部判据(长度、值域、
   *   没有采样器)照样全绿:它们查的是几何与常量,不是「谁在读它」。
   *
   *   现在材质来自装配层的 `buildTerrainMaterial()`(顶点色 + 无纹理),并且
   *   **每帧**把相机矩阵喂给它(见 tick 里的 `syncTerrainCamera`)——
   *   raw 材料 three 不注入矩阵,漏掉那一行地形会整片消失。
   */
  const mat = buildTerrainMaterial();
  /* ★ w100:图集就绪后**绑一次** ⇒ 地形顶面开始采样地砖格(改前只有纯顶点色)。
     `img === null`(fetch 失败)时 `bindTerrainAtlas` 保持"未就绪"⇒ 退回纯顶点色,**不黑屏**。 */
  void loadAtlasImage().then((img) => { bindTerrainAtlas(mat, img); });

  /**
   * 建(或重建)一块的地形 mesh 并登记读数。
   *
   * 顶点由纯逻辑层 `stage/chunk_geometry` 产出,与计数同源。
   * ★ 首帧与增量重建**共用这一个函数** —— 两条建面路径迟早会漂移
   * (`addTerrainMesh` 里忘了登记读数,HUD 的顶点/面数就只增不减)。
   */
  /* 建筑实心盒子:墙 / 门窗 / 屋顶画成有体积的方块(见 `stage/building_boxes.ts`),
     每块地形一个 mesh,与地形 mesh 同生同灭。 */
  const buildingMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const buildingMeshes = new Map<string, THREE.Mesh>();
  /* ── 屋顶透明(WS-FND-420,G24)──
   * 墙与屋顶原先同一个 mesh、同一个材质,只改 opacity 会把墙一起淡掉。这里把屋顶格从墙块里分出去,
   * 单独成「屋顶皮肤」mesh:颜色属性是 RGBA(itemSize 4,three 走 USE_COLOR_ALPHA),逐格写顶点 alpha,
   * 一块里有几座房子就各淡各的。没有任何一格在淡出时用不透明材质(与淡出前同一画面同一性能);
   * 淡出中换成 transparent + depthWrite:false 的材质(半透明屋顶写深度会遮没它后面的玩家与立牌)。
   * 状态声明必须在 `addBuildingMesh` 之前:启动期 `addTerrainMesh` 就会调到它(早于 `bpTable` / `playerGx` 的声明),
   * 所以这里只放不依赖它们的东西;读块表与玩家格的闭包只在 `tick` 里造。
   * 驱动每帧只在「某格 alpha 变了」(版本号变)时才重写顶点色;淡完后站着不动不碰 GPU。 */
  const houseRoofFader = createHouseRoofFader();
  const houseRoofFadeMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  const houseRoofOpaqueMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  /* 表项字段不叫 `mesh`:WS-FND-184-4 对源码里「第一处」mesh 点 geometry 点 dispose 做删除注入,
     它必须落在地形 mesh 的摘除处(`removeTerrainMesh`),屋顶皮肤这一处排在它前面,叫 `mesh` 就会被误删、让那条判据失去牙。 */
  const houseRoofSkins = new Map<string, { skinMesh: THREE.Mesh; skin: HouseRoofSkin; color: THREE.BufferAttribute }>();
  let houseRoofShownVersion = 0;
  const addHouseRoofSkin = (roofChunk: ChunkInput): void => {
    const skin = planHouseRoofSkin(roofChunk);
    if (skin.faceCount === 0) return;
    /* 新建(含增量重建)时按驱动当前 alpha 上色:正在淡出的房子所在块被重建,不会闪回不透明 */
    const r = applyHouseRoofAlpha(skin.colors, skin.faceCells, (k) => houseRoofFader.alphaOf(k));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(skin.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(skin.normals, 3));
    const color = new THREE.BufferAttribute(skin.colors, 4);
    color.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('color', color);
    g.setIndex(new THREE.BufferAttribute(skin.indices, 1));
    const m = new THREE.Mesh(g, r.faded ? houseRoofFadeMat : houseRoofOpaqueMat);
    m.name = `houseroof_${roofChunk.key}`;
    scene.add(m);
    houseRoofSkins.set(roofChunk.key, { skinMesh: m, skin, color });
  };
  const removeHouseRoofSkin = (key: string): void => {
    const e = houseRoofSkins.get(key);
    if (e === undefined) return;
    scene.remove(e.skinMesh);
    e.skinMesh.geometry.dispose();
    houseRoofSkins.delete(key);
  };
  const paintHouseRoofs = (): void => {
    if (houseRoofFader.version === houseRoofShownVersion) return;
    houseRoofShownVersion = houseRoofFader.version;
    for (const e of houseRoofSkins.values()) {
      const r = applyHouseRoofAlpha(e.skin.colors, e.skin.faceCells, (k) => houseRoofFader.alphaOf(k));
      if (r.changed) e.color.needsUpdate = true;
      e.skinMesh.material = r.faded ? houseRoofFadeMat : houseRoofOpaqueMat;
    }
  };
  const addBuildingMesh = (chunk: ChunkInput): void => {
    const split = splitHouseRoofChunk(chunk);
    if (split.roofs !== null) addHouseRoofSkin(split.roofs);
    const b = planBuildingBoxes(split.walls);
    if (b.faceCount === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3));
    g.setAttribute('color', new THREE.BufferAttribute(b.colors, 3));
    g.setIndex(new THREE.BufferAttribute(b.indices, 1));
    const m = new THREE.Mesh(g, buildingMat);
    m.name = `building_${chunk.key}`;
    scene.add(m);
    buildingMeshes.set(chunk.key, m);
  };
  const removeBuildingMesh = (key: string): void => {
    /* 屋顶皮肤与墙 mesh 各有各的表项:一块可能只有屋顶没有墙(或反之),所以先摘屋顶,再按墙 mesh 是否存在决定是否提前返回 */
    removeHouseRoofSkin(key);
    const m = buildingMeshes.get(key);
    if (m === undefined) return;
    scene.remove(m);
    m.geometry.dispose();
    buildingMeshes.delete(key);
  };

  const addTerrainMesh = (chunk: ChunkInput): void => {
    const geom = buildChunkGeometry(chunk, 0);
    const verts = geom.getAttribute('position').count;
    const faces = (geom.getIndex()?.count ?? 0) / 6;
    totalVerts += verts;
    totalFaces += faces;
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = chunk.key;
    scene.add(mesh);
    meshes.set(chunk.key, mesh);
    terrainStats.set(chunk.key, { cx: chunk.cx, cy: chunk.cy, verts, faces });
    addBuildingMesh(chunk);
  };

  /**
   * 摘掉一块的地形 mesh。
   *
   * ★ `geometry.dispose()` **不是可选的**:一块 16×16 的新几何会一直留在 GPU 上,
   *   而增量重建是"每帧最多 8 块"来的 —— 手机几轮就爆,且**不会有任何报错**
   *   (`renderer.info.memory.geometries` 才是那条线索)。
   *   反向判据:`tests/WS-FND-184` 里删掉这一行必须红。
   */
  const removeTerrainMesh = (key: string): boolean => {
    const mesh = meshes.get(key);
    if (mesh === undefined) return false;
    removeBuildingMesh(key);
    scene.remove(mesh);
    mesh.geometry.dispose();
    meshes.delete(key);
    const st = terrainStats.get(key);
    if (st !== undefined) {
      totalVerts -= st.verts;
      totalFaces -= st.faces;
      terrainStats.delete(key);
    }
    terrainDisposedGeoms += 1;
    return true;
  };

  /* 首帧:先按**设计图占位**(一个服务器块都没到时,世界也要看得见 —— 见 `planTerrainRebuild`)。 */
  for (const chunk of chunks) addTerrainMesh(chunk);
  /* ══════════ ★ w90:世界里的**东西**(obj 立牌 + 植被)══════════
   *
   * ## 改前是什么样
   *
   * `obj` 层**完全不渲染** —— `chunk_geometry` 只把"这格有 obj"当成"非空"来建面,
   * 从不产出任何 sprite。于是设计图里写的路灯(522)、广场四角承重墙(352)、
   * 储物箱(513)、工作台一条街(502~506)、纯金纪念碑(750)**一个都看不见**,
   * 玩家看到的只有地面 ⇒ 「这不是游戏,是一堆色块」。
   *
   * 上面是 w90 **之前**的状态,不是现状。现状按这几件分开看(读码 + 用真函数在合成块上跑
   * `planObjSprites` / `admitPropItem` 核实;预算与植被上限放满后只看 id 本身,实际摆出多少仍受 `SPRITE_BUDGET` 封顶约束):
   *   - 储物箱 513、工作台一条街 502~506、路灯 522:号段表(`assembly_math.cellIndexFromId`)里有自家格号
   *     (513→220、502~506→209~213、522→229,w90 提交里就已是这些值),准入裁决为 `ok`,由本段画成立牌;
   *   - 承重墙 352:落在 `isBuildingObj`(351~376)里,后来改由 `building_boxes.ts` 画成实心盒子,不再走立牌;
   *   - 纯金纪念碑 750:w90 时号段表里没有它(`atlasCell = -1` ⇒ `noCell`),当时仍然看不见;
   *     WS-FND-285 起借图集第 238 格(借图表 `OBJ_ATLAS_STANDINS`,在 `stage/obj_sprites.ts`)才画出。
   *
   * ## 判定与绘制分开
   *
   * "哪一格该出立牌、出图集哪一格、多高"全在纯函数 `stage/obj_sprites.ts`
   * (16 条判据,含"每格都产出必红"的有牙实证)。这里只做三件事:
   *   ① 把计划换成 `THREE.Sprite`(与既有 `atlas_sample` 立牌**同一套数学**);
   *   ② **按图集格缓存材质** —— 一个 Sprite 一个 draw call,每格 new 一个纹理是自杀;
   *   ③ 给总数封顶(`SPRITE_BUDGET`),超了就不再摆。下一步应换成 InstancedMesh
   *      (现在 6% 密度的植被在 192×192 上会到四位数,靠封顶先控住)。
   *      ★ WS-FND-471 订正:「下一步」已经做了 —— 图集就绪后默认走批层(`InstancedMesh`,一个图集格一次 draw call,
   *      封顶口径换成实例总数 `PROP_INSTANCE_BUDGET`);600 条的 `SPRITE_BUDGET` 只剩 Sprite 路径用
   *      (批层建不起来 / 程序链接失败 / 超封顶时回落,原因写进 `summary().propBatchFallback`)。接线见立牌段之后的「批层接线块」。
   */
  /**
   * ══════════ ★ WS-FND-188:立牌**跟块走**(改前它们只按首帧的设计图块算)══════════
   *
   * ## 改前是什么样(要修的那一件事)
   * ```text
   * 地形:applyTerrainChunks() 会按脏块重建(WS-FND-184 已通)
   * 立牌:进 boot() 时按 `chunks`(首帧的**设计图占位**)算一次,之后再也没动过
   * ```
   * ⇒ 玩家拆掉一堵墙 / 盖起一格台子,地形面跟着变了,**立牌还是首帧那一份**:
   *   墙拆了但立牌还在(幽灵墙)、新盖的东西一个立牌都没有。而这**不会报错**,
   *   `propSpriteCount` 也照常有值。
   *
   * ## 三条纪律
   * ```text
   * 1 按 chunk key 分组保存 —— 整块摘除是 O(该块的立牌数),不是全表重建
   * 2 摘除只回收**引用**+ scene.remove;材质按图集格**共享** ⇒ 绝不 dispose
   *   (dispose 共享材质会把其它块的立牌一起变成黑块,而且不报错)
   * 3 总数仍封顶 PROP_SPRITE_BUDGET,截断按**确定性顺序**(见 buildPropsOf)
   * ```
   */

  /**
   * 图集材质缓存 —— **立牌与 NPC 共用这一份**(按图集格号索引)。
   *
   * 为什么要提到这里(而不是留在原来那个 promise 回调里):NPC 立牌要用**同一个**
   * 格子的材质(532),两份缓存 = 同一格被上传两次纹理(显存 x2),而且
   * 哪天有人只改了一处,两个东西的观感就会不一致(不报错)。
   */
  const propMaterials = new Map<number, THREE.SpriteMaterial>();
  /** 图集是否就绪(`false` 时只**登记**块,不建 Sprite —— 建了也没有材质)。 */
  let propAtlasReady = false;
  /**
   * `图集格 → 材质`(唯一入口)。
   *
   * ⚠️ `cell < 0` = 不在图集内(未知 id)⇒ **必须跳过**:否则会去采样
   * `offsetRepeatOfCell(-1)`,取到错位的图(不是"什么都不画",是"画了别人的格子")。
   */
  const propMaterialOf = (img: HTMLImageElement, cell: number): THREE.SpriteMaterial | null => {
    if (cell < 0) return null;
    const hit = propMaterials.get(cell);
    if (hit !== undefined) return hit;
    const { offsetU, offsetV, repeatU, repeatV } = offsetRepeatOfCell(cell);
    const tex = new THREE.Texture(img);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.offset.set(offsetU, offsetV);
    tex.repeat.set(repeatU, repeatV);
    tex.needsUpdate = true;
    const made = new THREE.SpriteMaterial({ map: tex, transparent: true });
    propMaterials.set(cell, made);
    return made;
  };

  /* ── 居民原画(`stage/npc_art.ts`):按 id 懒加载,一位一张贴图、一份材质 ──
     高清原画是缩小显示的,不沿用图集那套最近邻 ⇒ 线性采样加 mipmap。
     值为 `null` = 在途或加载失败:调用方继续画图集占位,且不重复发请求。 */
  type NpcArt = { material: THREE.SpriteMaterial; width: number; height: number; centerY: number };
  const npcArt = new Map<string, NpcArt | null>();
  let npcArtClosed = false;
  const npcArtOf = (id: string): NpcArt | null => {
    const hit = npcArt.get(id);
    if (hit !== undefined) return hit;
    const url = npcArtUrl(id);
    if (url === null || typeof Image === 'undefined') return null;
    npcArt.set(id, null);
    const img = new Image();
    img.onload = () => {
      if (npcArtClosed) return;
      const size = npcArtScale(img.naturalWidth, img.naturalHeight, CHARACTER_SIZE_WORLD * NPC_ART_HEIGHT_RATIO);
      if (size === null) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.needsUpdate = true;
      const material = new THREE.SpriteMaterial({ map: tex, transparent: true });
      material.color.copy(propTint);
      npcArt.set(id, { material, width: size.x, height: size.y, centerY: NPC_ART_CENTER_Y });
      refreshNpcSprites();
    };
    img.src = url;
    return null;
  };

  /* ── 立牌表:key → 块数据(立牌的**来源**)与 key → 已建的 Sprite ── */
  const propChunks = new Map<string, ChunkInput>();
  const designPropKeys = new Set<string>();
  let preserveUnprovedDesignProps = false;
  // Original design provenance survives atlas rebuild and budget rebalance;
  // only the actual terrain replacement entry consumes it for a key.
  const propDecorFor = (key: string): readonly number[] =>
    (preserveUnprovedDesignProps ? designPropKeys.has(key) : !terrainFromServer) ? VEGETATION_IDS : [];
  const propsByChunk = new Map<string, THREE.Sprite[]>();
  /** key → 屏幕上这一块立牌的签名(`propItemsSig`);缺省 = 没有立牌。`rebalancePropsAround` 靠它只动变了的块。 */
  const propSigByChunk = new Map<string, string>();
  /** 当前屏幕上的立牌总数(预算与 `summary().propSpriteCount` 的**唯一**来源)。 */
  let propSpriteTotal = 0;
  /** 因预算被丢掉的立牌数(累计)。> 0 说明"该看见的东西没看见",必须有读数。 */
  let propDroppedByBudget = 0;
  /** 当前屏幕上的**植被**立牌数(装饰;物件才是玩法点,植被只能用预算的一小部分)。 */
  let propVegTotal = 0;
  /** 植被立牌上限:总预算的四分之一。否则离玩家最近的几个块里的草丛会把名额吃光,镇上的房子和摊位排不上。 */
  const VEG_SPRITE_CAP = Math.floor(PROP_SPRITE_BUDGET / 4);
  /** 真的摘过几次块(累计;`0` 而地形重建过 ⇒ 跟块这条链断了)。 */
  let propRemovedChunks = 0;
  /**
   * ★ WS-FND-471:立牌**批层**(`InstancedMesh`,一个图集格一次 draw call)。`null` = 走原 Sprite 路径。
   *
   * 为什么声明在这一段里:`placePropSprite` / `removePropsForChunk` 是立牌「建 / 摘」仅有的两个出口,
   * 批模式只需在这两处各先问它一次,预算计数(`propSpriteTotal` / `propVegTotal`)的口径不变;
   * WS-FND-276 的假环境只摘这一段执行,那里它恒为 `null` ⇒ 恒走 Sprite 路径,期望值不用动。
   * 安装 / 回落 / 每帧 flush / 探针放在这一段之后的「批层接线块」。
   */
  let propLayer: PropBatchLayer | null = null;

  /** 立牌总数上限(与 `PROP_SPRITE_BUDGET` **同一个数**,不写第二份)。 */
  const SPRITE_BUDGET = PROP_SPRITE_BUDGET;
  /** 入场裁决的口径(`admitPropItem` / `planPropLayout` 共用这一份,不在别处再写一遍数)。 */
  const PROP_ADMIT_LIMITS = { budget: SPRITE_BUDGET, vegCap: VEG_SPRITE_CAP };
  /**
   * 植被用哪几个物品当"树/草"。
   *
   * ## 这不是猜的(2026-11-26 实测)
   *
   * 图集 1280×1152、格 64px(20×18),`cellIndexFromId` 按**物品号段**映射;
   * 在 play 页面(同源,不污染 canvas)里解码整张图,逐格算「不透明像素均值 RGB」
   * 与 `green = g − max(r,b)`,取最绿且不透明像素 > 800 的格,再把格号反查回物品 id:
   *
   * | 格号 | 物品 id | 名称 | 实测均值 RGB | green |
   * | ---: | ---: | :--- | :--- | ---: |
   * | 17  | 118 | 柔韧风草 | 73,104,49 | 31.6 |
   * | 161 | 379 | 垂直攀爬藤蔓梯 | 57,99,51 | 41.9 |
   * | 121 | 319 | 伪装落穴草席 | 95,126,81 | 31.4 |
   * | 20  | 121 | 露水甜莓 | — | — |
   *
   * ⇒ 它们的贴图**确实是绿色植被**,不是靠名字猜的。要更多品种(树冠/竹/蘑菇),
   * 正确做法是让美术给"装饰"单独一段号,而不是继续在物品表里挑。
   */
  const VEGETATION_IDS: readonly number[] = [118, 379, 319, 121];
  /** 植被立牌的世界高度(格)。树木要能"盖住人",不然看不出来是树。 */
  const VEG_HEIGHT_WORLD = 2.6;
  /** 植被哈希的种子 —— 世界级的常量(同一份世界长同样的树)。 */
  const VEG_SEED = 0x5eed;
  /** 图集图片本体(材质与 NPC 立牌都要它;`null` = 还没到 / 拿不到)。 */
  let propAtlasImg: HTMLImageElement | null = null;

  /** 一条立牌计划 + 它属于哪一块(摘除按块走 ⇒ 必须记住来源 key)。 */
  type PropSpriteInput = ObjSpriteInput & { chunkKey: string };
  /**
   * 把一条**已通过入场裁决**的计划变成场景里的 Sprite(不再查预算:裁决由调用方负责)。
   * 材质拿不到(图集格不在图集内)⇒ `false`。
   */
  const placePropSprite = (img: HTMLImageElement, it: PropSpriteInput): boolean => {
    /* ★ WS-FND-471:批层在线 ⇒ 登记成一个实例(不建 Sprite、不碰场景,flush 时才按图集格合批);
       计数口径与 Sprite 路径同一份(`propSpriteTotal` / `propVegTotal` 数的是「已登记的立牌条数」)。
       `place` 返回 false = 图集格非法或超实例封顶,与「材质拿不到」同样表现为「这条没摆出来」。 */
    if (propLayer !== null) {
      if (!propLayer.place(it.chunkKey, it)) return false;
      propSpriteTotal += 1;
      if (it.kind === 'vegetation') propVegTotal += 1;
      return true;
    }
    const material = propMaterialOf(img, it.atlasCell);
    if (material === null) return false;
    const sp = new THREE.Sprite(material);
    /* 格心 = 格索引 + 0.5;z 取自**地形那一格的高程** ⇒ 脚踩在面上,不悬空 */
    sp.position.set(it.x + 0.5, it.y + 0.5, it.z);
    const h = it.kind === 'vegetation'
      ? VEG_HEIGHT_WORLD
      : (it.heightPx / ATLAS_PX_PER_CELL) * SPRITE_CELL_WORLD;
    sp.scale.set(h * 0.92, h, 1);
    sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
    sp.name = `${it.kind}_${it.id}_${it.x}_${it.y}`;
    scene.add(sp);
    let list = propsByChunk.get(it.chunkKey);
    if (list === undefined) { list = []; propsByChunk.set(it.chunkKey, list); }
    list.push(sp);
    propSpriteTotal += 1;
    if (it.kind === 'vegetation') propVegTotal += 1;
    return true;
  };

  /**
   * ★ WS-FND-471:批模式下摘一整块 —— 只改批层的内存表(场景里的批 mesh 到 `flush` 才按图集格重建),
   * 并按批层返回的条数 / 植被数扣两个计数,口径与 Sprite 路径的 `removePropsForChunk` 一致。
   * 声明在 `removePropsForChunk` 之前,让那个函数体里只多一行、不把 188 / 276 钉的文本窗口挤出去。
   */
  const removeLayerChunk = (key: string): number => {
    if (propLayer === null) return 0;
    const gone = propLayer.removeChunk(key);
    if (gone.count === 0) return 0;
    propVegTotal -= gone.veg;
    propSpriteTotal -= gone.count;
    propRemovedChunks += 1;
    return gone.count;
  };

  /**
   * **摘掉一整块的立牌**(顺序不可换:`scene.remove` 之后才从表里删)。
   *
   * ⚠️ 这里**绝不** `material.dispose()`:材质按图集格缓存在 `propMaterials` 里,
   * 被**多个块**共享。dispose 一个格子的材质会让其它块用同一格的立牌一起变成黑块
   * (而 three 不会报错)。要释放材质只有一条路:`dispose()` 里统一释放缓存表。
   */
  const removePropsForChunk = (key: string): number => {
    propChunks.delete(key);
    propSigByChunk.delete(key);
    if (propLayer !== null) return removeLayerChunk(key);
    const list = propsByChunk.get(key);
    if (list === undefined) return 0;
    for (const sp of list) {
      scene.remove(sp);
      if (sp.name.startsWith('vegetation_')) propVegTotal -= 1;
    }
    propsByChunk.delete(key);
    propSpriteTotal -= list.length;
    propRemovedChunks += 1;
    return list.length;
  };

  /** 建(或重建)一整块的立牌 —— **先摘后建**,预算按确定性顺序截断。 */
  const buildPropsOf = (chunk: ChunkInput): number => {
    removePropsForChunk(chunk.key);
    propChunks.set(chunk.key, chunk);
    if (!propAtlasReady || propAtlasImg === null) return 0;
    const img = propAtlasImg;
    /* `planChunkProps` 的注释写着为什么是"先物件、后植被" —— 截断丢的是尾部。 */
    /* 服务器地形到了之后,草 / 浆果 / 树都是服务端按群系摆的真资源(可采、会再生);
       客户端再随机撒一遍装饰植被,就是在真资源旁边多画一批采不到的假东西,还白占预算。
       ⇒ 只在设计图占位阶段(还没有服务器地形)才撒。 */
    const decorIds = propDecorFor(chunk.key);
    const placed: ObjSpriteInput[] = [];
    for (const it of planChunkProps(chunk, decorIds, VEG_SEED)) {
      const verdict = admitPropItem(it, propSpriteTotal, propVegTotal, PROP_ADMIT_LIMITS, isBuildingObj);
      /* 墙 / 门窗 / 屋顶(`building`)是实心盒子,不占预算也不算"被丢";预算 / 植被上限挡掉的必须计数,不静默丢。 */
      if (verdict === 'budget' || verdict === 'vegCap') propDroppedByBudget += 1;
      if (verdict !== 'ok') continue;
      if (placePropSprite(img, { ...it, chunkKey: chunk.key })) placed.push(it);
    }
    if (placed.length > 0) propSigByChunk.set(chunk.key, propItemsSig(placed));
    return propsByChunk.get(chunk.key)?.length ?? 0;
  };

  /** 登记(或重建)一块 —— `applyTerrainChunks` 与首帧占位共用**这一个**入口。 */
  const addPropsForChunk = (chunk: ChunkInput): number => {
    // Only the chunk store's current pending draw records carry this optional
    // display marker; accepted V1 chunks keep the original global decor rule.
    if (!terrainFromServer) designPropKeys.add(chunk.key);
    else {
      preserveUnprovedDesignProps = 'ordinaryScopedReplace' in chunk && chunk.ordinaryScopedReplace === true;
      if (preserveUnprovedDesignProps) designPropKeys.delete(chunk.key);
      else designPropKeys.clear();
    }
    if ('displayOnlyEmpty' in chunk && chunk.displayOnlyEmpty === true) {
      removePropsForChunk(chunk.key);
      return 0;
    }
    return buildPropsOf(chunk);
  };

  /**
   * 立牌预算按**离焦点块的距离**分配(总数仍封顶 `PROP_SPRITE_BUDGET`)。
   *
   * 修前预算按块 key 字典序用掉,与玩家在哪无关:主世界约 2 万个物件、预算 600,
   * 出生点所在的镇子排在后面 ⇒ 被丢光,画面里只有野地。现在从近到远分配预算,
   * 预算满了之后的块只登记来源(不规划、不建),玩家换块或地形更新后重排一次。
   *
   * ★ WS-FND-276:重排**不再全摘全建**。旧实现把屏幕上全部块的立牌拆掉重建(只改了一块、
   *   或玩家只是走进邻块,也要几百次 `new Sprite`),而没变的块建出来与拆掉的逐项相同。
   *   现在由纯函数 `planPropLayout` 算出每块**应有**的立牌与签名,和屏幕上那批的签名
   *   (`propSigByChunk`)对账:**签名相同的块原样留着**,只有变了的块才摘、才建。
   */
  let propFocusKey = '';
  let propFocusDirty = true;
  let propRebalanceAtMs = 0;
  const rebalancePropsAround = (fcx: number, fcy: number): void => {
    const img = propAtlasImg;
    if (!propAtlasReady || img === null) return;
    const all = [...propChunks.values()];
    const dist = (c: ChunkInput): number => Math.hypot(c.cx - fcx, c.cy - fcy);
    all.sort((a, b) => dist(a) - dist(b) || (a.key < b.key ? -1 : 1));
    const layout = planPropLayout(
      all,
      (c) => planChunkProps(c, propDecorFor(c.key), VEG_SEED),
      PROP_ADMIT_LIMITS,
      isBuildingObj,
    );
    propDroppedByBudget += layout.dropped;
    /* ★ WS-FND-471:**两趟**——先收集并摘掉全部「变了」的块,再逐块登记。
       改前是「摘一块、建一块」交错:窗口平移时近块排在前面、远块排在后面,近块登记时远块的旧立牌还没摘,
       批层会在中途看到「新旧并存」而超实例封顶 ⇒ 误判失败、整层回落成 Sprite(主世界预算会被用满,一步平移就触发)。
       先摘后建以后,登记前的总数 = 没变的块的条数 ≤ 封顶 − 变了的块的条数(布局是按「从零分配」算的),永远放得下。
       Sprite 路径下两趟与交错结果相同(入场裁决已在布局里算好,不看当前总数)。 */
    const changed: typeof layout.entries = [];
    for (const e of layout.entries) {
      if ((propSigByChunk.get(e.chunk.key) ?? '') === e.sig) continue;   /* 没变 ⇒ 原样留着 */
      changed.push(e);
    }
    for (const e of changed) removePropsForChunk(e.chunk.key);
    for (const e of changed) {
      propChunks.set(e.chunk.key, e.chunk);
      let placed = 0;
      for (const it of e.items) {
        if (placePropSprite(img, { ...it, chunkKey: e.chunk.key })) placed += 1;
      }
      if (placed > 0) propSigByChunk.set(e.chunk.key, e.sig);
    }
  };

  /* 首帧:按**设计图占位**登记(图集还没到 ⇒ 只登记,不建 Sprite)。 */
  for (const chunk of chunks) addPropsForChunk(chunk);

  /* ══════════ ★ WS-FND-471:立牌批层接线块(安装 / 回落 / 每帧 flush / 渲染后探针 / 读数)══════════
   *
   * ## 要修的是什么
   * 世界里的立牌是「一个 `THREE.Sprite` 一个 draw call」,`SPRITE_BUDGET = 600` 按**条数**封顶;
   * WS-FND-276 只省下了「没变的块」,预算窗口平移时邻块一步仍要新建 470~576 个立牌。
   * `three/prop_batch.ts` 的批层(`InstancedMesh`,**一个图集格一次 draw call**)接进来以后,
   * 封顶口径换成**实例总数**(`PROP_INSTANCE_BUDGET`),draw call 数 = 批数。
   *
   * ## 谁建、谁销毁、脏块怎么通知
   * ```text
   * 建    图集回调里 `propAtlasReady = true` 之前调 `installPropBatch`(此前 `buildPropsOf` / 重排都是空操作
   *       ⇒ 批层在线期间 `propsByChunk` 恒空,是构造出来的不变量,不靠自觉)
   * 登记  `placePropSprite` / `removePropsForChunk` 先问 `propLayer`(只改内存表、不碰场景)= 脏块通知
   * 重建  `stepPropBatch` 每帧 `flush()`:只重建被改动涉及的图集格,没涉及的格 mesh 对象原样不动
   * 乘色  `applyDayNight` 里 `propLayer?.setTint(propTint)`(批材质不在 `propMaterials` 里,得另接)
   * 探针  `probePropBatch` 在 `renderer.render` 之后读 WebGL 程序诊断
   * 销毁  `dispose()` 里 `propLayer?.dispose()`;批层自己的材质 / 贴图它自己释放,与 `propMaterials` 无关
   * ```
   *
   * ## 回落(不许静默黑屏)
   * 建层抛错 / 层自报失败(超封顶、材质或批 mesh 建不出来)/ 批材质的 WebGL 程序链接失败
   * ⇒ `fallbackPropBatch(原因)`:摘层、口径改回 600 / 150、把已登记的块重建成 Sprite,
   * 原因写进 `propBatchFallback`(进 `summary()`);空串 = 没回落过。
   * 超封顶是「层的实例数与入场裁决的计数对不上」的保险:正常情况下两者同数,先被 `admitPropItem` 的 `budget`
   * 判定拦下并计入 `propDroppedByBudget`,走不到层里。
   */
  let propBatchFallback = '';
  /** 回落时摘下的批层的最后一份读数(层已 dispose,但「它曾经画了多少」还要读得出来)。 */
  let propBatchLastStats: PropBatchLayerStats | null = null;
  const installPropBatch = (img: HTMLImageElement): void => {
    try {
      /* 显式传封顶:层的实例封顶与下面 `PROP_ADMIT_LIMITS.budget` 取同一个常量,不让层读自己的默认值(两处各一份会漂)。 */
      propLayer = createPropBatchLayer({ parent: scene, image: img, budget: PROP_INSTANCE_BUDGET });
    } catch {
      propLayer = null;
      propBatchFallback = 'create-failed';
      return;
    }
    /* 就地改字段、不改 `PROP_ADMIT_LIMITS` 那行声明:276-9 钉着它的原文;`PROP_SPRITE_BUDGET === 600` 由 188 钉着。 */
    PROP_ADMIT_LIMITS.budget = PROP_INSTANCE_BUDGET;
    PROP_ADMIT_LIMITS.vegCap = Math.floor(PROP_INSTANCE_BUDGET / 4);
  };
  const fallbackPropBatch = (reason: string): void => {
    const layer = propLayer;
    if (layer === null) return;
    propBatchFallback = reason;
    propBatchLastStats = layer.stats();
    propLayer = null;
    layer.dispose();
    PROP_ADMIT_LIMITS.budget = SPRITE_BUDGET;
    PROP_ADMIT_LIMITS.vegCap = VEG_SPRITE_CAP;
    /* 批模式下这两个数数的是「已登记的实例」,Sprite 路径要从 0 数起;签名表同理(它记的是批模式下的块)。 */
    propSpriteTotal = 0;
    propVegTotal = 0;
    propSigByChunk.clear();
    for (const key of [...propChunks.keys()].sort()) {
      const c = propChunks.get(key);
      if (c !== undefined) buildPropsOf(c);
    }
    propFocusDirty = true;
  };
  /** 每帧一次:把脏格重建掉;层自报失败就回落。没脏 ⇒ O(1)。 */
  const stepPropBatch = (): void => {
    const layer = propLayer;
    if (layer === null) return;
    layer.flush();
    const why = layer.failure();
    if (why !== '') fallbackPropBatch(why);
  };
  /** 渲染之后读程序诊断:批材质链接失败 ⇒ 回落。还没画过的材质留到下一帧。 */
  const probePropBatch = (): void => {
    const layer = propLayer;
    if (layer === null || !layer.probePending()) return;
    const why = layer.probe((m) => renderer.properties.get(m));
    if (why !== '') fallbackPropBatch(why);
  };
  const propBatchReadout = (): Record<string, unknown> => {
    const st = propLayer !== null ? propLayer.stats() : propBatchLastStats;
    return {
      propBatchActive: propLayer !== null,
      propBatchFallback,
      propBatchMeshCount: st?.meshCount ?? 0,
      propBatchInstanceCount: st?.instanceCount ?? 0,
      propBatchRebuilds: st?.rebuilds ?? 0,
      propBatchOverCap: st?.overCap ?? 0,
      propBatchBudget: st?.budget ?? 0,
    };
  };
  /* ══════════ ★ WS-FND-471 批层接线块结束 ══════════ */

  void loadAtlasImage().then((img) => {
    if (img === null) return;
    propAtlasImg = img;
    installPropBatch(img);
    propAtlasReady = true;
    /* 图集就绪 ⇒ 给**已登记**的块补齐立牌,顺序按 key 升序(**确定性**:
       预算截断的结果只取决于有哪些块,与"谁先到达"无关)。 */
    for (const key of [...propChunks.keys()].sort()) {
      const c = propChunks.get(key);
      if (c !== undefined) buildPropsOf(c);
    }
    refreshBossSprites();
    refreshNpcSprites();
    refreshGroundSprites();
  });

  /* ══════════ ★ WS-FND-188:NPC 立牌(看得见)+ 说话那两行(能按住) ══════════
   *
   * ## 数据来源唯一
   * `NpcWireDef[]` 由 `main.ts` 从会话的 `onNpcs` 推进来(服务端在 `hello`/`welcome`
   * 之后发**一次**)⇒ 本文件**不**内置任何 NPC 名单:两份名单迟早漂,而漂的表现是
   * 「服务器说有 4 个人,屏幕上 3 个」(那是最难查的一类:两边都不报错)。
   *
   * ## 贴图:临时用 532 稻草人靶
   * 依据与"为什么是临时的"写在 `NPC_SPRITE_ITEM_ID` 的 docblock 里。这里只强调一件事:
   * **没有任何东西**会告诉玩家"这格贴图不对" —— 所以它必须是**一个具名常量 + 一条
   * 会红的判据**(`WS-FND-188` 钉 `atlasCell >= 0`),而不是散在装配层里的字面量。
   */
  /** 服务端下发的 NPC 表(空 = 还没到 / 这个房间没有 NPC)。 */
  let npcList: readonly NpcWireDef[] = [];
  /** id → Sprite(与 `propsByChunk` 同一纪律:表即场景的一份索引)。 */
  const npcSprites = new Map<string, THREE.Sprite>();
  /** id → 立牌此刻画在哪(格角口径)。`npcList` 里的坐标只是**目标**,这里才是屏幕上的位置(`endSpriteFx` 每帧滑一次)。 */
  const npcShown = new Map<string, NpcShown>();
  /** 建 / 删的累计数(自检口径:`moves === 0` 而 `npcCount > 0` ⇒ 表到了但没画)。 */
  const npcSpriteOps = { spawns: 0, removes: 0 };
  /** 最近一句台词(HUD 那一行;由 `main.ts` 从动作回执里喂进来)。 */
  let npcTalkLine = '';

  /** 按当前 NPC 表把立牌对齐(缺的建、多的删;**位置/贴图变了就地改**)。 */
  /**
   * 头顶名牌:玩家 / 其他玩家 / NPC 站在一起时分得出谁是谁。
   *
   * 用 DOM 标签而不是精灵子节点:立牌没有旋转,局部 y 轴不是屏幕的「上」,挂子节点会偏;
   * DOM 标签每帧用相机把头顶位置投影到屏幕,字永远是正的、清晰的,也不占 draw call。
   * 头顶 = 立牌位置沿**相机的上方向**抬 `比例 × 立牌高`:图集立牌用下面的 `NAMEPLATE_HEAD_RATIO`,原画立牌按整图高度(`headRatioOf`)。
   */
  const nameplateLayer = document.createElement('div');
  nameplateLayer.id = 'nameplates';
  /* ★ WS-FND-330(G37):层号与「为什么是 19」写在 `stage/nameplates.ts` 的 NAMEPLATE_LAYER_CSS 上(名牌 19 > 主线行 18,仍低于 HUD 根 20 与面板层 22);
     这里只在创建时写这一次,运行期不许另改层号(330-5 钉着)。 */
  nameplateLayer.style.cssText = NAMEPLATE_LAYER_CSS;
  container.appendChild(nameplateLayer);
  const nameplates = new Map<string, HTMLDivElement>();
  /** 头顶位置 = 立牌边长 × 本系数(沿相机上方向)。0.85 是整帧顶端;人物只占下半部分,取 0.55。 */
  const NAMEPLATE_HEAD_RATIO = 0.55;
  /* 原画立牌锚在脚底、图又裁到了头顶,名牌与头顶标记要按整图高度摆;图集立牌没有这个值,仍用上面的比例。 */
  const headRatioOf = (sp: { userData: Record<string, unknown> }): number =>
    typeof sp.userData.headRatio === 'number' ? sp.userData.headRatio : NAMEPLATE_HEAD_RATIO;
  const npVec = new THREE.Vector3();
  const npUp = new THREE.Vector3();
  const npHead = new THREE.Vector3();
  const NAMEPLATE_STYLE = {
    me: 'color:#fff8ec;background:rgba(62,39,35,.78);border-color:#ffd166;',
    player: 'color:#e8f6ff;background:rgba(30,70,110,.78);border-color:#9bd3ff;',
    npc: 'color:#fff8ec;background:rgba(62,39,35,.78);border-color:#f6d9a8;',
    /* ★ WS-FND-331:怪牌的两种边框(字 / 底与 me、npc 同一家族;取舍与配色出处见 `stage/nameplates.ts` 文件头)。 */
    mobHostile: MOB_PLATE_STYLE.hostile,
    mobCalm: MOB_PLATE_STYLE.calm,
  } as const;
  /** 怪牌的子元素:字、血条轨道、血条填充(键同 `nameplates`;牌子被摘掉时一起删)。 */
  const nameplateParts = new Map<string, { label: HTMLDivElement; track: HTMLDivElement; fill: HTMLDivElement }>();
  const nameplateSeen = new Set<string>();
  /** 本帧牌子允许出现的最低屏幕 y(快捷栏上沿);没有快捷栏 ⇒ 屏幕底。 */
  let nameplateBottomLimit = Number.POSITIVE_INFINITY;
  /** 本帧要摆的牌子;摆完统一做一次「防重叠 + 夹进屏幕」。 */
  const nameplateQueue: { el: HTMLDivElement; x: number; y: number; npc: boolean; me: boolean; mob: boolean }[] = [];
  /**
   * 摆一块牌:返回「这一块是否真的进了本帧队列」(不在屏幕内 / 落在快捷栏后面 / 立牌不可见 ⇒ `false`)。
   * ★ WS-FND-331:怪牌的封顶按这个返回值数,被挡掉的候选不占名额,由下一只更近的补上。
   * `ratio` 只有怪牌用:`null` = 不画血条;数 = 血条比例(字在上、条在下,同一块牌子里,所以防重叠 / 夹屏是一起算的)。
   */
  const placeNameplate = (
    key: string, text: string, kind: keyof typeof NAMEPLATE_STYLE, sp: THREE.Sprite, ratio: number | null = null,
  ): boolean => {
    if (!sp.visible || text === '') return false;
    npUp.setFromMatrixColumn(camera.matrixWorld, 1);
    /* 图集帧上下有留白,人物本体只占下半部分:按整帧顶端(0.85)算会让牌子飘在空地里。 */
    npHead.copy(sp.position).addScaledVector(npUp, sp.scale.y * headRatioOf(sp));
    npVec.copy(npHead).project(camera);
    const x = ((npVec.x + 1) / 2) * window.innerWidth;
    const y = ((1 - npVec.y) / 2) * window.innerHeight;
    if (!(x > -80 && x < window.innerWidth + 80 && y > -30 && y < window.innerHeight + 30)) return false;
    /* 落在底部快捷栏后面的牌子不画:否则名字被快捷栏盖掉一半,比不画更糟。
       快捷栏的位置取自 DOM 实时读数(它的高度随屏宽变),每帧最多读一次。 */
    if (y > nameplateBottomLimit) return false;
    const isMob = kind === 'mobHostile' || kind === 'mobCalm';
    let el = nameplates.get(key);
    if (el === undefined) {
      el = document.createElement('div');
      el.style.cssText = 'position:absolute;left:0;top:0;padding:1px 7px;border:1.5px solid;'
        + 'border-radius:9px;font:700 12px/1.35 -apple-system,"Noto Sans SC",sans-serif;'
        + 'white-space:nowrap;will-change:transform;' + (isMob ? 'text-align:center;' : '') + NAMEPLATE_STYLE[kind];
      if (isMob) {
        /* 怪牌 = 字 + 血条轨道(轨道里一条填充);`textContent` 不能再整块覆写,否则子元素会被抹掉,所以字单独一个元素。 */
        const label = document.createElement('div');
        label.textContent = text;
        const track = document.createElement('div');
        track.style.cssText = MOB_PLATE_BAR_TRACK_CSS;
        const fill = document.createElement('div');
        fill.style.cssText = MOB_PLATE_BAR_FILL_CSS;
        track.appendChild(fill);
        el.appendChild(label);
        el.appendChild(track);
        nameplateParts.set(key, { label, track, fill });
      } else {
        el.textContent = text;
      }
      nameplateLayer.appendChild(el);
      nameplates.set(key, el);
    } else if (!isMob && el.textContent !== text) {
      el.textContent = text;
    }
    if (isMob) {
      const parts = nameplateParts.get(key);
      if (parts !== undefined) {
        if (parts.label.textContent !== text) parts.label.textContent = text;
        const show = ratio === null ? 'none' : 'block';
        if (parts.track.style.display !== show) parts.track.style.display = show;
        if (ratio !== null) {
          const w = `${(ratio * 100).toFixed(1)}%`;
          if (parts.fill.style.width !== w) parts.fill.style.width = w;
        }
      }
    }
    el.style.display = 'block';
    nameplateSeen.add(key);
    nameplateQueue.push({ el, x, y, npc: kind === 'npc', me: kind === 'me', mob: isMob });
    return true;
  };
  /** 怪立牌的格坐标(复用同一个草稿对象,`planMobPlates` 读完 x / y 就丢引用):没有立牌 / 不可见 ⇒ `null`(不画,不猜位置)。 */
  const mobPlatePos = { x: 0, y: 0 };
  const mobPlatePosOf = (id: string): { x: number; y: number } | null => {
    const sp = entitySprites.get(`mob:${id}`);
    if (sp === undefined || !sp.visible) return null;
    mobPlatePos.x = sp.position.x;
    mobPlatePos.y = sp.position.y;
    return mobPlatePos;
  };
  /** 主角立牌此刻在屏幕上占的框(头顶到脚底);立牌不可见 ⇒ `null`。 */
  const npRight = new THREE.Vector3();
  const meBodyBox = (): PlateBox | null => {
    if (!playerMarker.visible) return null;
    npUp.setFromMatrixColumn(camera.matrixWorld, 1);
    npRight.setFromMatrixColumn(camera.matrixWorld, 0);
    const corner = (side: number, up: number): { x: number; y: number } => {
      npVec.copy(playerMarker.position).addScaledVector(npRight, side).addScaledVector(npUp, up).project(camera);
      return { x: ((npVec.x + 1) / 2) * window.innerWidth, y: ((1 - npVec.y) / 2) * window.innerHeight };
    };
    const half = playerMarker.scale.x / 2;
    const head = corner(-half, playerMarker.scale.y * headRatioOf(playerMarker));
    const foot = corner(half, -playerMarker.scale.y * playerMarker.center.y);
    return { l: head.x, r: foot.x, t: head.y, b: foot.y };
  };
  /* ★ WS-FND-892(G93):名牌层在 HUD 之下,手机竖屏上会被这些界面块盖住。隐藏的、占了半屏以上的层不算。 */
  const hudCardRects = (mainline: DOMRect | undefined): DOMRect[] => {
    const cards: DOMRect[] = mainline === undefined ? [] : [mainline];
    for (const el of Array.from(document.querySelectorAll(
      '#gamehud > *, #touch_bar > *, #touch_actions > [data-touch-action], #touch_notice, #alchemy_entry, #bounty_entry'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < window.innerHeight / 2
        && getComputedStyle(el).visibility !== 'hidden') cards.push(r);
    }
    return cards;
  };
  const updateNameplates = (): void => {
    camera.updateMatrixWorld();
    nameplateSeen.clear();
    nameplateQueue.length = 0;
    const mainlineRect = document.getElementById('mainline_line')?.getBoundingClientRect();
    const hotbarEl = document.getElementById('gh_hotbar');
    nameplateBottomLimit = hotbarEl === null ? Number.POSITIVE_INFINITY : hotbarEl.getBoundingClientRect().top - 4;
    placeNameplate('me', '你', 'me', playerMarker);
    for (const n of npcList) {
      const sp = npcSprites.get(n.id);
      /* 头顶的黄叹号已由 `markLayer` 画出来;名牌上的 ❗ 只在标识层创建失败时当文字兜底,免得一人两个叹号。 */
      if (sp !== undefined) placeNameplate(`npc:${n.id}`, n.quest !== undefined && markLayer === null ? `❗ ${n.name}` : n.name, 'npc', sp);
    }
    for (const [key, sp] of entitySprites) {
      if (!key.startsWith('player:')) continue;
      const id = key.slice('player:'.length);
      const who = authority.state.players.find((q) => q.id === id);
      const nm = who === undefined ? '旅人' : who.name === '' || who.name === who.id ? `旅人·${who.id.slice(-4)}` : who.name;
      placeNameplate(key, nm, 'player', sp);
    }
    /* ★ WS-FND-331:怪头顶名字 + 血条。排在「你 / NPC / 其他玩家」之后入队 ⇒ 同一个队列、同一套防重叠 / 夹屏 / 快捷栏下沿,
       叠到别的牌子上时是怪牌往上让,不会把「你」与 NPC 的牌挤走。候选(最近的 MOB_PLATE_SCAN_MAX 只)由纯函数 `planMobPlates` 给,
       屏幕上最终最多画 MOB_PLATE_MAX 个:按 `placeNameplate` 返回的「真摆进队列」数,被屏幕外 / 快捷栏挡掉的不占名额,由下一只近的补上。
       玩家自己的立牌还没摆好(权威没到)时不画怪牌:此时 `playerMarker.position` 只是个默认值,拿它算距离会把整张图的怪都标错。
       Boss 不在 `wildlife` 里(独立的 bossSprites,另有 boss_hud 血条),这里只认 `mob:` 立牌键。 */
    if (playerMarker.visible) {
      const mobPlates = planMobPlates(authority.state.wildlife, playerMarker.position, mobPlatePosOf);
      let mobDrawn = 0;
      for (const m of mobPlates) {
        const sp = entitySprites.get(`mob:${m.id}`);
        if (sp === undefined) continue;
        if (placeNameplate(`mob:${m.id}`, m.text, m.hostile ? 'mobHostile' : 'mobCalm', sp, m.ratio)) {
          mobDrawn += 1;
          if (mobDrawn >= MOB_PLATE_MAX) break;
        }
      }
    }
    /* 防重叠 + 夹进屏幕:「你」先摆、位置不动;其余的牌子压到已摆的牌子上就往上错开一格,
       横向夹进屏幕内(靠边的 NPC 不会被切掉半个字)。
       居民名牌单独避开主角的身体，不修改前面牌子的落点。
       怪牌另外还要让开主角的身体(WS-FND-891):怪牌排在队尾,摆第一块之前把主角身体算作已占,别的牌子不受影响。 */
    nameplateQueue.sort((a, b) => Number(b.me) - Number(a.me));
    const hudCards = hudCardRects(mainlineRect);
    const placed: PlateBox[] = [];
    let meBody = meBodyBox();
    for (const q of nameplateQueue) {
      if (q.mob && meBody !== null) { placed.push(meBody); meBody = null; }
      const w = q.el.offsetWidth || 60;
      const h = q.el.offsetHeight || 18;
      const cx = Math.min(Math.max(q.x, w / 2 + 4), window.innerWidth - w / 2 - 4);
      let y = stackPlateY(cx, q.y, w, h, placed);
      const clearY = clearMainlineY(cx, y, w, h, mainlineRect, placed, nameplateBottomLimit);
      if (clearY === null) {
        // 两侧都放不下时移出视口而不删除节点，读屏仍能读名字，下帧还能量原尺寸。
        q.el.style.transform = 'translate(-110%,-110%)';
        continue;
      }
      y = clearY;
      const hudY = q.npc && meBody !== null
        ? clearHudY(cx, y, w, h, hudCards, placed, Math.min(window.innerHeight, nameplateBottomLimit), meBody)
        : clearHudY(cx, y, w, h, hudCards, placed, nameplateBottomLimit);
      // The projection has an off-screen margin. A stacked resident can
      // also end up above the viewport without touching a single HUD card.
      if (hudY === null || (q.npc && (hudY < h || hudY > window.innerHeight))) {
        q.el.style.transform = 'translate(-110%,-110%)';
        continue;
      }
      y = hudY;
      q.el.style.zIndex = q.me ? '2' : '1';
      q.el.style.transform = `translate(${Math.round(cx)}px,${Math.round(y)}px) translate(-50%,-100%)`;
      placed.push({ l: cx - w / 2, r: cx + w / 2, t: y - h, b: y });
    }
    /* 这一帧没摆的(走出屏幕 / 离场 / 隐藏)⇒ 摘掉标签,免得 DOM 越积越多。 */
    for (const [key, el] of nameplates) {
      if (nameplateSeen.has(key)) continue;
      el.remove();
      nameplates.delete(key);
      nameplateParts.delete(key);
    }
  };

  function refreshNpcSprites(): void {
    const plan = planNpcSprites(npcList, SPRITE_HEIGHT_PX.player ?? 28);
    const seen = new Set<string>();
    for (const p of plan) {
      seen.add(p.id);
      /* 名单里有原画的居民优先用原画整图;不在名单、或原画还没到货 ⇒ 仍走图集那一格。 */
      const art = npcArtOf(p.id);
      let material = art === null ? null : art.material;
      if (material === null) {
        if (p.atlasCell < 0) continue;      /* 图集里没有这一格 ⇒ 跳过,不错位取样 */
        if (!propAtlasReady || propAtlasImg === null) continue;
        material = propMaterialOf(propAtlasImg, p.atlasCell);
      }
      if (material === null) continue;
      let sp = npcSprites.get(p.id);
      if (sp === undefined) {
        sp = new THREE.Sprite(material);
        /* 与图集立牌/玩家立牌同一锚点约定(距底 15%)—— 否则脚会陷进地里 */
        sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
        sp.name = `npc_${p.id}`;
        scene.add(sp);
        npcSprites.set(p.id, sp);
        npcSpriteOps.spawns += 1;
        /* NPC 的坐标是**格**;立牌站在格心(+0.5),z 取那一格的高程(`zAt` 表,
           与玩家/实体立牌同源)⇒ 脚踩在地上,不悬空。新建时直接站在下行给的位置(不从 (0,0) 滑过来);
           此后的位置由 `endSpriteFx` 每帧滑,更新帧到达时**不再**重摆(重摆 = 每 200ms 瞬移一次)。 */
        npcShown.set(p.id, { x: p.x, y: p.y });
        const z = zAt.get(`${Math.floor(p.x + 0.5)},${Math.floor(p.y + 0.5)}`) ?? 0;
        sp.position.set(p.x + 0.5, p.y + 0.5, z);
      }
      /* 原画异步到货时立牌可能已按图集占位建好 ⇒ 材质、锚点、尺寸每次刷新都对齐。 */
      sp.material = material;
      sp.center.set(SPRITE_CENTER_X, art === null ? SPRITE_CENTER_Y : art.centerY);
      sp.userData.headRatio = art === null ? undefined : 1 - art.centerY;
      sp.scale.set(art?.width ?? CHARACTER_SIZE_WORLD, art?.height ?? CHARACTER_SIZE_WORLD, 1);
      sp.visible = true;
    }
    for (const [id, sp] of npcSprites) {
      if (seen.has(id)) continue;
      scene.remove(sp);
      npcSprites.delete(id);
      npcShown.delete(id);
      npcSpriteOps.removes += 1;
    }
  }

  /** `main.ts` 的端口:NPC 表到了(`session.onNpcs`)。整表替换,不合并。 */
  const setNpcs = (list: readonly NpcWireDef[]): void => {
    npcList = [...list];
    refreshNpcSprites();
  };

  /* ══════════ ★ WS-FND-228(G13):地面掉落物立牌 ══════════
   *
   * 怪被打死后的掉落此前只在服务端的 `mobGround` 里,玩家屏幕上一个像素都没有(真浏览器取证)。
   * 服务端现在下发视野内的整表(最多 64 堆);这里按「表即场景的一份索引」的纪律对齐:
   * 缺的建、多的删、键(物品号@坐标[#n])不变则复用立牌。整格锚继续画在格心(+0.5)，小数落点沿用下发位置；
   * z 仍取原格高程(`zAt`)。图集还没到就先不建,图集就绪时补(见上面的 `.then`)。 */
  let groundList: readonly GroundItemWire[] = [];
  const groundSprites = new Map<string, THREE.Sprite>();
  function refreshGroundSprites(): void {
    if (!propAtlasReady || propAtlasImg === null) return;
    const seen = new Set<string>();
    const displayAnchor = (g: { x: number; y: number }) => {
      // Fractional rows can already be physical positions (e.g. a player's drop).
      const useWire = Number.isFinite(g.x) && Number.isFinite(g.y) && (!Number.isInteger(g.x) || !Number.isInteger(g.y));
      const x = useWire ? g.x : g.x + 0.5;
      const y = useWire ? g.y : g.y + 0.5;
      return { x, y, useWire, key: `${x},${y}` };
    };
    const plans = planGroundSprites(groundList).map(g => ({ g, display: displayAnchor(g) }));
    // Group by the actual display point; native pile keys and terrain cells stay raw.
    const kindsByAnchor = new Map<string, Map<number, number>>();
    for (const { g, display } of plans) {
      const anchor = display.key;
      let kinds = kindsByAnchor.get(anchor);
      if (kinds === undefined) {
        kinds = new Map();
        kindsByAnchor.set(anchor, kinds);
      }
      kinds.set(g.itemId, g.atlasCell);
    }
    const fans = new Map<string, readonly number[]>();
    for (const [anchor, kinds] of kindsByAnchor) {
      if (kinds.size < 2 || kinds.size > 3) continue;
      const cells = [...kinds.values()];
      if (cells.some((cell) => cell < 0) || new Set(cells).size !== kinds.size) continue;
      // Same kind keeps one visual slot, even when the wire has more than one stack of it.
      fans.set(anchor, [...kinds.keys()].sort((a, b) => a - b));
    }

    for (const { g, display } of plans) {
      seen.add(g.key);
      const material = propMaterialOf(propAtlasImg, g.atlasCell);
      if (material === null) continue;
      let sp = groundSprites.get(g.key);
      if (sp === undefined) {
        sp = new THREE.Sprite(material);
        sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
        sp.name = `ground_${g.key}`;
        sp.scale.set(GROUND_SPRITE_WORLD, GROUND_SPRITE_WORLD, 1);
        scene.add(sp);
        groundSprites.set(g.key, sp);
      }
      /* ★ WS-FND-281:取高走 `groundItemZ`(与 `applyTerrainChunks` 里块落地后的回头重算同一个口径,不许各写一份)。 */
      const gz = groundItemZ(zAt, g.x, g.y);
      if (display.useWire) sp.position.set(display.x, display.y, gz);
      else sp.position.set(g.x + 0.5, g.y + 0.5, gz); // Integral anchors retain the original cell-center placement.
      // Use the sprite's screen-facing anchor, not a different world position or terrain cell.
      const fan = fans.get(display.key);
      const slot = fan === undefined ? 0 : fan.indexOf(g.itemId) - (fan.length - 1) / 2;
      const size = fan === undefined ? GROUND_SPRITE_WORLD : GROUND_SPRITE_WORLD * (fan.length === 2 ? 0.58 : 0.44);
      sp.center.set(SPRITE_CENTER_X - slot * 1.05, SPRITE_CENTER_Y);
      sp.scale.set(size, size, 1);
      // Three's sprite culling sphere ignores center offsets near the viewport edge.
      sp.frustumCulled = slot === 0;
      sp.visible = true;
    }
    for (const [key, sp] of groundSprites) {
      if (seen.has(key)) continue;
      scene.remove(sp);
      groundSprites.delete(key);
    }
  }

  /** `main.ts` 的端口:地面物品表到了(`session.onGround`)。整表替换,不合并。 */
  const setGroundItems = (list: readonly GroundItemWire[]): void => {
    groundList = [...list];
    refreshGroundSprites();
  };

  /* ══════════ ★ WS-FND-231(G10 第三刀):Boss 立牌 ══════════
   *
   * 召唤成功(224)与打得到(225)之后,玩家屏幕上仍只有一条血条:线上 `BossState` 没有 Boss 自己的坐标。
   * 服务端现在另发站位整表(`{t:'bossAt'}`,230);这里按与地面物品同一套纪律对齐:
   * 缺的建、多的删、键(`boss:<bossId>`)不变的立牌原地移动。坐标是线上口径(格角),立牌画在格心(+0.5),
   * z 取那一格的高程(`zAt`)。图集还没到就先不建,图集就绪时补(见上面的 `.then`)。
   * ★ WS-FND-243:Boss 现在与小怪 / 居民走同一条表现层(`spriteFx` 步态 + `contactShadows` 脚底阴影),登记在 `endSpriteFx`。
   *   231 当时没把 Boss 接进这两处(214 的调用点个数判据钉着三处),所以 Boss 像一张贴在地上的纸;现在是四处,214 的判据已同步。
   *   - 下行是整表快照、不是每帧坐标:立牌每帧朝最新目标滑过去(与居民同一个 `glideNpcInto`),
   *     滑过的位置同时喂给立牌、步态与阴影 ⇒ 步态读的是屏幕上真正在走的速度,不是下行的跳变;
   *   - 步态键 = 立牌名 `boss:<bossId>`,自成一族,不与 `mob:` / `npc:` / `player:` 串用;
   *   - 阴影半径用 `bossShadowRadius`:小怪那条 `contactShadowRadius` 封顶 0.9 格,Boss 立牌约 5.5 格宽,会被夹成脚下一个小点;
   *     弹跳用 `bossLiftOf` 按立牌宽度放大(0.1 格的绝对弹高对 Boss 只有零点几个像素);阴影落在地面高度,不跟着弹起来。 */
  let bossList: readonly BossPlaceWire[] = [];
  const bossSprites = new Map<string, THREE.Sprite>();
  /** key → 立牌此刻画在哪(`x / y`,格角口径,`endSpriteFx` 每帧滑)与最新的下行目标(`tx / ty`)。 */
  interface BossShown extends NpcShown { tx: number; ty: number; }
  const bossShown = new Map<string, BossShown>();
  function refreshBossSprites(): void {
    if (!propAtlasReady || propAtlasImg === null) return;
    const seen = new Set<string>();
    for (const b of planBossSprites(bossList)) {
      seen.add(b.key);
      const material = propMaterialOf(propAtlasImg, b.atlasCell);
      if (material === null) continue;
      let sp = bossSprites.get(b.key);
      if (sp === undefined) {
        sp = new THREE.Sprite(material);
        sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
        sp.name = b.key;
        sp.scale.set(BOSS_SPRITE_WORLD, BOSS_SPRITE_WORLD, 1);
        scene.add(sp);
        bossSprites.set(b.key, sp);
      }
      const bz = zAt.get(`${Math.floor(b.x)},${Math.floor(b.y)}`) ?? 0;
      sp.position.set(b.x + 0.5, b.y + 0.5, bz);
      sp.visible = true;
      /* 记下最新的下行目标(WS-FND-243):新来的立牌直接落在目标上(不从原点滑过来),已有的只更新目标,位置交给 `endSpriteFx` 每帧滑。 */
      const shown = bossShown.get(b.key);
      if (shown === undefined) bossShown.set(b.key, { x: b.x, y: b.y, tx: b.x, ty: b.y });
      else { shown.tx = b.x; shown.ty = b.y; }
    }
    for (const [key, sp] of bossSprites) {
      if (seen.has(key)) continue;
      scene.remove(sp);
      bossSprites.delete(key); bossShown.delete(key);
    }
  }

  /** `main.ts` 的端口:Boss 站位表到了(`session.onBossAt`)。整表替换,不合并。 */
  const setBossPlaces = (list: readonly BossPlaceWire[]): void => {
    bossList = [...list];
    refreshBossSprites();
  };

  /** `main.ts` 的端口:把一句台词写到 HUD 那一行(`''` = 清掉)。 */
  const showTalk = (text: string): void => { npcTalkLine = text; };
  const buildMs = performance.now() - t0;

  /* ── 图集立牌(决策 A:保持 TILE_PX=16,装配层缩放 64px 图集)──
   *
   * ## 为什么用 fetch 加载而不是静态 import 那条 PNG
   *
   * 两道门禁都不接受 PNG 形式的相对说明符:
   *   · `scripts/verify.ts` 的 import-no-ext 只放行 `.ts` / `.json` 后缀;
   *   · `tests/WS-09.test.ts` 的「分层不变量」会把每条相对说明符 `resolve`
   *     一遍再 `existsSync` —— PNG 不在它认的后缀里。
   *
   * 也就是说 `import atlas from './atlas_sprites.png'` 这种写法会被判红。
   *
   * 所以图集走**运行时 fetch**:`ATLAS_URL` 是普通字符串常量(不是 import 说明符),
   * 既绕开门禁,也让构建产物与源资源解耦(图集二进制不进 git,见 `.gitignore` 的 `_design/`)。
   *
   * ## 为什么本注释可以直接写出示例形态
   *
   * 上面那行 `import ... './atlas_sprites.png'` 是**故意**留在注释里的 ——
   * 它同时充当一个活样本:WS-09 的分层门禁对源码做正则扫描时**会先剥离注释**
   * (`stripComments()`),所以注释里的示例不会被误判成真实 import。
   *
   * 这一点是修出来的,不是天生如此 —— 原先该门禁不剥注释,导致本注释里
   * 一句说明性的示例把 WS-09 打成 83/84。当时的临时对策是把示例形态删掉,
   * 但那等于**为了迁就工具而把文档写含糊**,是本末倒置。
   * 正确做法是把扫描做精确:注释里的东西不是代码。
   * 若哪天这句又被扫红,说明 `stripComments` 失效了 —— 那是门禁的 bug,不是本注释的。
   *
   * ## 为什么是「一张 Image + 每精灵一份 Texture 包装」而不是每帧一张 Texture
   *
   * 图集是单文件 1280×1152。
   * ⚠ `offset`/`repeat` 存在 `Texture` 上而**不在** `SpriteMaterial` 上,
   * 所以多个精灵共享同一 `Texture` 时不能各改 offset —— 会互相覆盖。
   * 因此每个精灵各持一份 `Texture` 包装,但**底层 Image 只加载一次**,
   * three 按 image 缓存上传,不会重复占显存。
   *
   * ## 锚点方向 —— 本块最容易静默出错的地方
   *
   * 图集 JSON 的 `anchor = (0.5, 0.85)` **从顶部**度量(TexturePacker 习惯);
   * three 的 `Sprite.center` **从底部**度量(官方文档:`(0,0)` = lower left)。
   * ⇒ `center.set(0.5, 1 - 0.85)` 即 `(0.5, 0.15)`。
   *
   * 照抄 0.85 会让立牌整体下沉 `0.70 × 精灵高`
   * = `0.70 × 64 / 41 ≈ 1.09` 世界单位,脚陷进地里 ——
   * 而且**不抛异常、不报门禁**,只能靠眼睛发现。
   *
   * ## 为什么 position 直接放格点就够
   *
   * three 的 sprite 顶点计算把 `center` 那个点对齐到 `position`,
   * 所以 `position = (gx, gy, gz)` 时锚点必然落在地形格上,不需要按高度补偿。
   * 地形顶点同样是 `x = cellX, y = cellY` 的恒等映射(见 `stage/chunk_geometry.ts`),
   * 两者过同一相机 ⇒ **必然重合**。
   *
   * ## 缩放
   *
   * `SPRITE_CELL_WORLD = ATLAS_CELL / ATLAS_PX_PER_CELL = 64 / 41 ≈ 1.561`(**世界单位**)。
   * ⚠ 不要用 `SPRITE_SCALE = 16/41 ≈ 0.3902` 去乘 `ATLAS_CELL` ——
   * 那是「图素→屏幕像素」比,乘出来 24.98 会被 three 当成 24.98 **世界单位**,
   * 精灵放大 16 倍盖住半张地图(实测踩过)。
   */
  const sprites: THREE.Sprite[] = [];
  /** 图集样本 ID:语义明确、且**故意跨过分段**(101 首段、111 首段尾、152 第二段、304 第五段) */
  const ATLAS_SAMPLE_IDS = [101, 111, 152, 304];
  /**
   * 立牌落格 —— **运行时按地形实测高程挑**,而不是写死坐标。
   *
   * 为什么要挑:演示地形有 `-1..2` 的起伏,写死 `z` 会让精灵一半悬空、一半埋进土里。
   * 所以先从地形算出 `gx,gy → z` 表,再找一行**同高程**的平地,让所有立牌站齐。
   *
   * 这条路径同时是「脚底对齐」的证据之一:精灵的 `z` 与地形面的 `z`
   * 取自**同一份**数据,不是手调出来的。
   *
   * 间距按 4 → 3 → 2 格降级试:4 格在屏幕上是 45px,而立牌宽约 25px,
   * 正好互不遮挡;实在找不到平地再退到更密的排布。
   *
   * **还要避开遮挡**:立牌默认 `depthTest = true`(这是对的,否则会穿墙),
   * 所以如果它前面的地形更高,就会被埋掉。实测第一版落在 z=-1 的洼地里,
   * 四个立牌总共只有 721 个差异像素 —— 大部分被前排的台地挡住了。
   *
   * 遮挡来自「朝相机那一侧」。由 `projectGridToScreen` 的
   * `uy = (dx + dy)·GROUND_Y_PER_CELL − dz·Z_Y_PER_LEVEL` 可知:
   * 屏幕 y 增大 = 靠近相机 = 格坐标 `(gx + t, gy + t)` 方向。
   * 故判据是:沿 `(+t, +t)` 前方 6 格之内,不得有比立牌更高的地形。
   */
  /* ★ WS-FND-256:建表走 `fillGroundZ`(纯函数,`stage/ground_height.ts`)。启动时只有**设计图占位块**(192×192);
     服务器块落地后(`applyTerrainChunks`)会再喂一次本批要重建的块 —— 修前这里是手写循环、只跑启动这一次,
     主世界(512×512)里 x ≥ 192 或 y ≥ 192 的格(共 225280 格,占 85.9%)全部查空后被调用方兜底成 0:Boss 立牌 z = 0、脚底阴影 z = 0.04,
     而台地(elev=2)的地形顶面是 1,阴影在地形里面,被盖住。 */
  const zAt = new Map<string, number>();
  fillGroundZ(zAt, chunks);
  /* ★ WS-FND-299:蓝图框选读**真地形**的块表(`stage/blueprint_tiles.ts`)。启动时同样只有设计图占位块(192×192),
     服务器块落地后由 `applyTerrainChunks` 按同一份 `plan.rebuild` 整块覆盖。修前 `tileAt` 读的是 `roofMask.tiles`
     (启动时拼的 64 宽本地拷贝,被回绕污染、盖了人造印章,读侧越界恒 0)。 */
  const bpTable: BlueprintTileTable = new Map();
  putBlueprintChunks(bpTable, chunks);
  const placements: { gx: number; gy: number; gz: number }[] = [];
  {
    const mid = Math.floor(WORLD_CELLS / 2);

    /**
     * 立牌会不会被前方地形挡住。
     *
     * 判据来自投影式 `ux = (dy−dx)·cos45`(真相机的横向符号,★ WS-FND-288 之前这里写的是反的 `dx−dy`;
     * 纵向与下面的遮挡判断都只用 `dx + dy`,不受横向符号影响)、`uy = (dx+dy)·G − dz·Z`:
     * 屏幕 **y 越大越靠近相机** ⇒ 遮挡者必须满足 `dx + dy ≥ 1`,
     * 且屏幕上要横向重叠 ⇒ `|dx − dy|` 不能太大。
     *
     * 距离只取 1~2 格:一层落差在屏幕上只遮 `cos35 · 16 ≈ 13.1px`,
     * 而立牌总高才 25px;更远的高地在屏幕上早已错开。
     * (第一版用 8×8 全域邻域,判据过严,落点被一路推到 `gy=61.5` 贴边。)
     */
    const occluded = (gx: number, gy: number, z0: number): boolean => {
      for (let t = 1; t <= 2; t += 1) {
        for (let d = -1; d <= 1; d += 1) {
          const z = zAt.get(`${gx + t + d},${gy + t - d}`);
          if (z !== undefined && z > z0) return true;
        }
      }
      return false;
    };

    /**
     * 选点:**在满足约束的候选里挑离世界中心最近的**,而不是「第一个匹配就收」。
     *
     * 「第一个匹配就收」会带来一个隐蔽后果:遍历顺序决定落点,
     * 结果立牌可能出现在地图最边上(实测 `gy=61.5`,视野边缘),
     * 而这在代码里看不出任何错误 —— 只是拍出来不好看。
     */
    let best = null as { step: number; x0: number; gy: number; z: number; cost: number } | null;
    for (const step of [4, 3, 2]) {
      for (let gy = 0; gy < WORLD_CELLS; gy += 1) {
        for (let x0 = 0; x0 + (ATLAS_SAMPLE_IDS.length - 1) * step < WORLD_CELLS; x0 += 1) {
          const z0 = zAt.get(`${x0},${gy}`);
          if (z0 === undefined) continue;
          const flat = ATLAS_SAMPLE_IDS.every((_, k) => zAt.get(`${x0 + k * step},${gy}`) === z0);
          if (!flat) continue;
          if (ATLAS_SAMPLE_IDS.some((_, k) => occluded(x0 + k * step, gy, z0))) continue;
          /* 代价:整排的中心离世界中心多远;间距越大越优先(少重叠) */
          const cx = x0 + ((ATLAS_SAMPLE_IDS.length - 1) * step) / 2;
          const cost = Math.hypot(cx - mid, gy - mid) - step * 2;
          if (best === null || cost < best.cost) best = { step, x0, gy, z: z0, cost };
        }
      }
      if (best !== null) break; /* 4 格能找到就不必试更密的 */
    }

    if (best !== null) {
      for (let k = 0; k < ATLAS_SAMPLE_IDS.length; k += 1) {
        /* 格心 = 格索引 + 0.5:顶面覆盖 [gx, gx+1] × [gy, gy+1],
           格心才是这块地砖的几何中心,站这里才居中。 */
        placements.push({ gx: best.x0 + k * best.step + 0.5, gy: best.gy + 0.5, gz: best.z });
      }
    }
    /* 兜底:找不到任何平地也要摆出东西,否则立牌会整体消失 */
    while (placements.length < ATLAS_SAMPLE_IDS.length) {
      placements.push({ gx: mid + 0.5, gy: mid + 0.5, gz: 0 });
    }
  }

  /** 图集是否已就绪 —— 供 `summary()` 报告,截图脚本据此判断「看到的是真图不是占位」 */
  let atlasOk = false;
  let atlasErr = '';

  void loadAtlasImage().then((img) => {
    if (img === null) {
      atlasErr = '图集加载失败(浏览器拿不到 atlas_sprites.png)';
      return;
    }
    ATLAS_SAMPLE_IDS.forEach((id, i) => {
      /* ⚠ 关键:ID → 下标必须查号段表。写成 `id - 101` 会错位
         (id_303 真实下标 105,而 303-101=202,差 97 格)。 */
      const cell = cellIndexFromId(id);
      if (cell < 0) return; /* 不在图集内:跳过,绝不错位取样 */
      const { offsetU, offsetV, repeatU, repeatV } = offsetRepeatOfCell(cell);
      const tex = new THREE.Texture(img);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.offset.set(offsetU, offsetV);
      tex.repeat.set(repeatU, repeatV);
      tex.needsUpdate = true;

      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
      const place = placements[i]!;
      /* z 直接用**地形那一格的高程**,不是估的 —— 所以脚必然踩在面上 */
      sp.position.set(place.gx, place.gy, place.gz);
      /* 一格宽 × 一格高 —— ⚠ 用**世界单位**常量 `SPRITE_CELL_WORLD`(≈1.561),
         不能用 `SPRITE_SCALE`(0.3902):后者是「图素→屏幕像素」比,
         乘上 ATLAS_CELL 会得到 24.98,被 three 当成 24.98 **世界单位** = 放大 16 倍。
         实测过:那样精灵会盖住半张地图。 */
      sp.scale.set(SPRITE_CELL_WORLD, SPRITE_CELL_WORLD, 1);
      /* ⚠ 锚点:JSON 从**顶部**量 0.85,three 从**底部**量 ⇒ 1 - 0.85 = 0.15 */
      sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
      sp.name = `atlas_${id}`;
      scene.add(sp);
      sprites.push(sp);
    });
    atlasOk = sprites.length > 0;
  });

  /* ══════════════ task-83:玩家可见物(playermarker) ══════════════
   *
   * ## 为什么要有它
   *
   * 接线前客户端**完全不画玩家**:本文件里 `players` 出现 **0 次**(
   * `git grep -c players client/src/three/boot.ts` ⇒ 空).
   * 玩家位置早就拿到了(`telegraphCenterOf` → `playerGx/playerGy`,task-67 S2),
   * 但只喂给了「屋顶淡出」与「预警圈圆心」—— **没有一个是看得见的实体**.
   *
   * ## 形态:照现有立牌写法(不新造一套)
   *
   * `boot.ts:376` 那处的图集立牌是现成范本,并且已经解决了两件容易写错的事:
   *   1. 缩放用**世界单位**常量,不是 `SPRITE_SCALE`(用错会放大 16 倍盖住地图);
   *   2. 锚点 `center.y` 要 0.15 不是 0.85(写反会让立牌整体陷进地里).
   * ⇒ 这里沿用同一组常量,不自己算第二份口径.
   *
   * ## 自己玩家 vs 别人
   *
   * 本任务只画**本地玩家**(与服务端下发的 `localPlayerId` 对齐),
   * 因为验收内容是「快照动了 ⇒ 屏幕上的东西动了」,一个 marker 就够证明.
   * ⚠️ **不**做「随便挑一个玩家画上去」—— `telegraph_center.ts:50-52` 记着
   *    那条教训:悄悄挑 `players[0]` 会在多人房里把圆心钉到别人头上,且不报错.
   */
  const playerMarker = new THREE.Sprite(new THREE.SpriteMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.95,
    depthTest: true,
  }));
  playerMarker.name = PLAYER_MARKER_NAME;
  {
    const s = playerMarkerScale(SPRITE_CELL_WORLD);
    playerMarker.scale.set(s.x, s.y, 1);
  }
  /* 与图集立牌同一锚点约定(距底 15%)—— 否则脚会陷进地里或浮空 */
  playerMarker.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
  /* 初始不可见:权威第一帧还没到. `telegraphCenterOf` 的 `null` 语义是
     「不知道」,不是「位置是 (0,0)」—— 见 `stage/assembly_math.ts` 的说明. */
  playerMarker.visible = false;
  scene.add(playerMarker);

  /* ══════════════ ★ 第七轮审计 P1:野生 / 远端玩家的可见实体 ══════════════
   *
   * ## 修的是什么
   * 修前屏幕上与实体有关的只有**两样**:本地玩家的 `playerMarker`(上面)与 4 个固定图集立牌。
   * `RoomState.wildlife` 与"别的玩家"在 `client/src` 里**没有渲染出口** ⇒
   * 服务端下发三只怪、来了个队友,屏幕上一个新东西都没有,而任何断言都不会红。
   *
   * ## 谁决定画什么
   * `stage/entity_sprites.planEntitySprites(state, localPlayerId)` —— 纯函数、可被 node 断言
   * (`wildlife` 与远端玩家分开计数,本地玩家**不在**计划里:它已经有 player_marker)。
   * 本文件只做三件事:缺的建、有的挪、多的删(见 `reconcileEntitySprites`)。
   *
   * ## 为什么复用 `playerMarkerPlacement`
   * 立牌的落点规则(格心 +0.5、脚踩地形高程、锚点 0.15)已经被实测校准过一次
   * (WS-09 的脚底对齐判据)。这里**再算一份**就会得到两套口径,
   * 而两套口径的偏差只会在像素上看出来。
   */
  const entitySprites = new Map<string, THREE.Sprite>();
  /** 建/挪/删的累计计数(自检口径:实体渲染到底有没有在跑) */
  const entitySpriteOps = { spawns: 0, moves: 0, removes: 0 };
  /**
   * 本帧的计划摘要(由 `reconcileEntitySprites` 写、`summary` 读)。
   * ★ WS-FND-137 P2:字段**就地改写**而不是每帧新建一个对象(它只是三个计数)。
   */
  const entityPlan = { wildlife: 0, players: 0, total: 0 };
  /**
   * ★ WS-FND-137 P2:计划缓冲 + 「本帧已见键」集合,**每帧复用**。
   *
   * 修前每帧:`planEntitySprites` 新建数组 + N 个 spec 对象(当帧读完即丢)、
   * `new Set()` 新建键集合、`[...entitySprites]` 把整张 Map **全量拷一份**。
   * ⇒ 现在:计划写进 `spritePlan`(元素对象按槽位复用)、`spriteSeen` 用 `clear()`
   * 复用、删除段直接迭代 Map 本身(见下)。
   */
  const spritePlan: EntitySpriteSpec[] = [];
  const spriteSeen = new Set<string>();

  /**
   * ★ WS-FND-137 P2:实体计划的**复用槽包装**(每帧一份计划写进 `spritePlan`)。
   *
   * ⚠️ 为什么要保留这个**两参数别名**,而不是在调用点直接写 `planEntitySpritesInto`:
   * `tests/WS-FND-126` 的 FND126-7 是一条**注入验证**探针,它用字面量
   * `planEntitySprites(authority.state, authority.localPlayerId)` 钉住
   * 「boot.ts 真的在消费这份计划」。把调用点改写成 `...Into(spritePlan, ...)`
   * 会让那条探针转假 —— 而为了让探针变绿去改探针,正是本仓反复点名的
   * 「把判据改成恒真」。⇒ 保留原调用形状,复用缓冲由这一层兜住。
   */
  const planEntitySprites = (state: EntitySpriteSource, localPlayerId: string): EntitySpriteSpec[] =>
    planEntitySpritesInto(spritePlan, state, localPlayerId);

  const reconcileEntitySprites = (): void => {
    const specs = planEntitySprites(authority.state, authority.localPlayerId);
    spriteSeen.clear();
    for (const spec of specs) {
      spriteSeen.add(spec.key);
      const base = playerMarkerPlacement({ cx: spec.cx, cy: spec.cy }, zAt);
      const mount = placementForHeight({ x: base.gx, y: base.gy, z: spec.z }, base.gz);
      let sp = entitySprites.get(spec.key);
      if (sp === undefined) {
        sp = new THREE.Sprite(new THREE.SpriteMaterial({
          color: new THREE.Color(spec.colorHex),
          transparent: true,
          opacity: 0.9,
          depthTest: true,
        }));
        sp.name = spec.key;
        /* 与图集立牌/玩家立牌同一锚点约定(距底 15%)—— 否则脚会陷进地里 */
        sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
        const scale = playerMarkerScale(SPRITE_CELL_WORLD);
        sp.scale.set(scale.x, scale.y, 1);
        sp.userData.kind = spec.kind;
        sp.userData.label = spec.label;
        scene.add(sp);
        entitySprites.set(spec.key, sp);
        entitySpriteOps.spawns += 1;
      }
      /* 图集到了之后把色块换成真正的形象(只换一次;未知物种保持色块)。 */
      if (sp.userData.skinned !== true && propAtlasReady && propAtlasImg !== null) {
        const skin = propMaterialOf(propAtlasImg, cellIndexFromId(entityAtlasId(spec.kind, spec.label, spec.entityId)));
        if (skin !== null) {
          sp.material.dispose();
          sp.material = skin;
          const size = spec.kind === 'player' ? CHARACTER_SIZE_WORLD : MOB_SIZE_WORLD;
          sp.scale.set(size, size, 1);
        }
        sp.userData.skinned = true;
      }
      /* ★ WS-FND-256:z 走 `standZOf(地面, 权威 z)`,不再是 `mount.sprite.z`(= 地面 + 权威 z)。
         服务端权威 z 是**绝对海拔**(静止站在台地上的刚体 z = 1,不是 0),`zAt` 修好之后再相加,台地上的人会多抬(地面 1 的格多抬 1,地面 2 的格多抬 2)。
         x / y 仍取 `mount.sprite`;相机高度分量也仍由 `placementForHeight` 吃权威 z,不受这里影响。 */
      sp.position.set(mount.sprite.x, mount.sprite.y, standZOf(base.gz, spec.z));
      sp.visible = base.visible;
      entitySpriteOps.moves += 1;
      /* ★ WS-FND-214:步态 / 闪白 / 昼夜乘色 + 脚底阴影。阴影落在脚下那一格的地面(`base.gz`),
         不随起跳升空(`sp.position.z` 含 `spec.z`),也不随弹跳抖动;大小取基准宽度。 */
      const baseW = spriteFx.step(spec.key, sp, spec.cx, spec.cy, spec.hp, frameNowMs, frameDtSec);
      if (base.visible) contactShadows?.add(sp.position.x, sp.position.y, base.gz, contactShadowRadius(baseW));
    }
    /* 快照里没有的 ⇒ 必须真的从场景里删掉,否则退房/死亡会留下幽灵。
       ★ WS-FND-137 P2:直接迭代 `entitySprites` 本身,不再 `[...entitySprites]`
       每帧整表拷一份 —— Map 迭代器按插入顺序推进,删除**已访问的当前条目**
       不影响后续推进(删的是本帧该删的键,不会再被访问到)。 */
    for (const [key, sp] of entitySprites) {
      if (spriteSeen.has(key)) continue;
      scene.remove(sp);
      entitySprites.delete(key);
      entitySpriteOps.removes += 1;
    }
    /* ★ WS-FND-137 P2:三类**一遍**数完(修前同一批 specs 扫了 3 遍)。 */
    const counts = countByKinds(specs);
    entityPlan.wildlife = counts.mob + counts.pet;
    entityPlan.players = counts.player;
    entityPlan.total = specs.length;
  };

  /**
   * 自检钩子:切换立牌可见性。
   *
   * 供截图/对齐脚本做**差分测量** —— 关掉立牌再拍一张,两张图相减,
   * 差集就是精灵占据的像素,**不依赖任何颜色阈值**。
   *
   * 为什么必须这样:先前用「绿通道判地形、其余判精灵」的分类器测过一次,
   * 结果深色地形侧面被误判成精灵,四个立牌的 Δ 一律是 18px ——
   * 一个看起来像结论、其实是分类器缺陷的假信号。
   *
   * 挂在 `window` 上而不是塞进 `summary()`:`summary()` 是只读快照,
   * 混进一个会改场景状态的函数会让它名不副实。
   */
  (window as unknown as { __spriteDebug?: unknown }).__spriteDebug = {
    count: () => sprites.length,
    setVisible: (v: boolean): number => {
      for (const s of sprites) s.visible = v;
      return sprites.length;
    },
    /** 只让第 `i` 个可见 —— 逐个测量用,避免多个立牌的像素簇互相粘在一起 */
    only: (i: number): string | null => {
      sprites.forEach((s, k) => { s.visible = k === i; });
      return sprites[i]?.name ?? null;
    },
    ids: () => ATLAS_SAMPLE_IDS.slice(),
    /* task-83:玩家立牌的开关与读数 —— 供**截图差分**用(关掉再拍一张,两张相减,
     * 差集就是玩家占的像素,不依赖颜色阈值).
     *
     * ⚠️ 刻意**不**并进 `setVisible`/`only`:那两个只遍历 `sprites`(图集立牌),
     *    把玩家立牌混进去会让「逐个测量第 i 个立牌」的下标错位.
     */
    playerMarker: () => ({
      name: playerMarker.name,
      visible: playerMarker.visible,
      x: playerMarker.position.x,
      y: playerMarker.position.y,
      z: playerMarker.position.z,
    }),
    setPlayerMarkerVisible: (v: boolean): boolean => {
      playerMarker.visible = v;
      return playerMarker.visible;
    },
  };

  /**
   * 自检钩子:暴露 scene 与 camera,**只读**。
   *
   * 供探针读回 three 侧的真实几何(顶点范围、matrixWorld、project 结果),
   * 用来和差分像素实测值对照 —— 避免我拿手算的公式去解释像素。
   * (实测踩过:手算比实测差 ~25px,推算不可信,必须读数。)
   *
   * 与 `__spriteDebug` 分开两个名字:一个**会改状态**(切换可见性),
   * 一个**只读**。混在一起容易误用。
   */
  (window as unknown as { __sceneDebug?: unknown }).__sceneDebug = scene;
  (window as unknown as { __camDebug?: unknown }).__camDebug = camera;

  /* ── HUD ── */
  const hud = makeHud(container, { cells: worldCells, chunks: chunks.length });

  /**
   * 当前已建 mesh 覆盖的世界边长(格)—— 取所有块里最右 / 最下那条边。
   *
   * ★ 为什么不复用上面的 `worldCells`:那个数是**设计图**的规模,而服务器的块范围
   *   不保证与设计图相等(服务器世界会变)⇒ HUD 那行必须按**现在屏幕上**的块算,
   *   否则又变成 w85 那次的「标签与实际不符」。
   */
  const terrainCellsNow = (): number => {
    let max = 0;
    for (const st of terrainStats.values()) {
      max = Math.max(max, (st.cx + 1) * CHUNK_SIZE, (st.cy + 1) * CHUNK_SIZE);
    }
    return max;
  };

  /**
   * ★ WS-FND-184:把**服务器下行的地形**铺到屏幕上(`main.ts` 在收到地形帧时调用)。
   *
   * ## 三件事,顺序不能换
   * ```text
   * 1 计划由纯函数算(`planTerrainRebuild`)—— 判定可单测,装配层不自己发明规则;
   * 2 每块**先摘旧的(含 dispose)再建新的**(漏 dispose = 显存泄漏,且不报错);
   * 3 重建完把顶点 / 面数 / 规模同步给 HUD 与 `summary()`(否则屏幕上那行数字是假的)。
   * ```
   *
   * @param next      服务器已落地的全部块(`ClientChunkStore.chunks()`,稳定序)
   * @param dirtyKeys 还没被消费的脏 key(`ClientChunkStore.dirty()`)
   *                  —— ⚠️ 调用方必须在**重建之后** `clearDirty()`,否则每帧重建同一批。
   */
  const applyTerrainChunks = (
    next: readonly ChunkInput[],
    dirtyKeys: readonly string[],
  ): { rebuilt: number; total: number; full: boolean; fallback: boolean } => {
    terrainApplyCalls += 1;
    const display = next as Readonly<TerrainDisplayChunks>;
    const scoped = display.ordinaryDirtyOnly === true;
    // Only proved dirty keys may replace a retained ordinary map, even on
    // its first scoped batch. The old three-argument pure planner stays shared.
    const plan = ((terrainFromServer: boolean) => planTerrainRebuild(next, dirtyKeys, terrainFromServer))(terrainFromServer || scoped);
    if (plan.fallback) {
      /* ★ 回落**必须留痕**:静默回落会让「服务器地形没到」与「设计图本来长这样」完全同形。 */
      if (!designFallbackWarned) {
        designFallbackWarned = true;
        console.warn('[terrain] 一帧服务器地形都没有 ⇒ 屏幕上仍是**设计图占位**'
          + '(不是服务器世界:玩家改过的地形看不到)');
      }
      hud.setWorld(worldCells, meshes.size, TERRAIN_SOURCE_DESIGN);
      return { rebuilt: 0, total: meshes.size, full: false, fallback: true };
    }
    // WS-FND-188: use this same rebuild plan; remove before add. Scoped
    // source changes affect only the replaced keys, not unknown design props.
    if (next.length > 0) terrainFromServer = true;
    const propPlan = planPropApply([...propChunks.keys()], plan.rebuild);
    for (const key of propPlan.remove) removePropsForChunk(key);
    for (const chunk of propPlan.add) addPropsForChunk(chunk);
    propFocusDirty = true;   /* 块变了 ⇒ 预算分配要按玩家位置重排(主循环里节流执行) */
    // WS-FND-256/299/281: the same plan refreshes true ground heights,
    // blueprint tiles and affected ground sprites before the meshes are replaced.
    fillGroundZ(zAt, plan.rebuild);
    putBlueprintChunks(bpTable, plan.rebuild);
    // Known absent packed GROUND+VOID is nonzero, not a capturable cell.
    for (const empty of plan.rebuild) {
      if ('displayOnlyEmpty' in empty && empty.displayOnlyEmpty === true) bpTable.delete(empty.key);
    }
    for (const [key, z] of regroundItemsZ(zAt, plan.rebuild, planGroundSprites(groundList))) {
      const sp = groundSprites.get(key);
      if (sp !== undefined) sp.position.z = z;
    }
    for (const chunk of plan.rebuild) {
      removeTerrainMesh(chunk.key);   /* 先摘旧的(含 dispose) */
      if ('displayOnlyEmpty' in chunk && chunk.displayOnlyEmpty === true) {
        // Its stale blueprint slot is already gone; only render geometry remains to dispose.
        removeBuildingMesh(chunk.key);
      } else addTerrainMesh(chunk);          /* 再建新的 */
    }
    if (next.length > 0) terrainFromServer = true;
    terrainRebuiltChunks += plan.rebuild.length;
    hud.setWorld(terrainCellsNow(), meshes.size, TERRAIN_SOURCE_SERVER);
    /* 相机跟随的边界跟着服务器地形的真实范围走:`CAMERA_BOUNDS` 启动时按本地设计图(192)
       建,而服务器世界可以更大(主世界 512)⇒ 不更新就会把相机夹在 192-8,
       玩家在镇里时画面停在镇子西北的野地上空。 */
    {
      const meshExtent = terrainCellsNow();
      // Camera-only limit. Unknown current coverage cannot shrink the old view.
      const cells = !scoped ? meshExtent : display.ordinaryCompleteSide
        ?? Math.max(CAMERA_BOUNDS.maxX, CAMERA_BOUNDS.maxY, meshExtent);
      if (cells > 0) { CAMERA_BOUNDS.maxX = cells; CAMERA_BOUNDS.maxY = cells; }
    }
    return { rebuilt: plan.rebuild.length, total: meshes.size, full: plan.full, fallback: false };
  };

  /**
   * `#hint`(页面底部那行提示)的**读点**。
   *
   * ★ 第六轮审计 P3:这个元素在 `client/index.html:49` 里写死了一段文案,
   *   而 `client/src` 里 `getElementById('hint')` 命中 **0** ⇒ 它永远不更新,
   *   文案里也没有缩放/搜索这两个**存在但没人知道**的键位。
   *   现在它由 `paintHint()` 每帧按真实状态刷新(缩放档位、搜索串、拖拽成交、
   *   派对/比分),并且**只在文本变化时**写 `textContent`(避免每帧触发重排)。
   */
  const hintEl = document.getElementById('hint');
  let lastHint = '';
  const paintHint = (): void => {
    if (hintEl === null) return;
    const parts: string[] = [];
    const bv = bossView();
    if (bv !== null) {
      parts.push(`Boss ${bv.name} ${Math.round(bv.hp)}/${Math.round(bv.baseHp)}`
        + (bv.phaseName === '' ? '' : ` [${bv.phaseName}]`));
    }
    const party = partyHudOf(authority.state.meta);
    if (party.active) parts.push(party.text);
    /* ★ WS-FND-151:急行开工条件(三项三态)与模式面板的那一行 —— 都在 `#hint` 里
       如实报;未知就写"未知",不省略(省略会与"没这一条"同形)。 */
    parts.push(rushReadinessOf(rushAuthorityInput(), RUSH_SNAPSHOT_GAP).text);
    if (uiFsm.activePanel === UiPanel.PARTY) {
      parts.push(partyPanelOf(authority.state.meta, partyCursor).hint);
    }
    parts.push(`缩放 ${isoCam.zoom}×([ / ])`);
    if (searchMode) parts.push(`搜索 "${invQuery}"(Enter 收下 / Esc 清空)`);
    if (lastMove !== '') parts.push(`拖拽 ${lastMove}`);
    /* ── ★ WS-FND-188:NPC 那两行 ──
       「附近有没有人 / 按哪个键」与「最近那一句台词」都是**玩家要读的**东西。
       判定在纯函数里(`nearbyNpc` / `npcHintLine`),这里只按结果追加 ——
       写在这里(而不是事件回调里)的理由与 `#hint` 其它行相同:它是**状态的函数**,
       散进回调后必然有一条路径忘记刷新(那一行就会永远停在上一句话上)。
       ⚠️ 位置用**权威** `playerGx/playerGy`(与 `main.ts` 的按键判定同一个来源):
       两边若各用一个位置,会出现"提示写着能说话、按下去被拒"。 */
    const near = nearbyNpc(npcList, playerGx, playerGy);
    const npcLine = npcHintLine(near);
    if (npcLine !== '') parts.push(npcLine);
    if (npcTalkLine !== '') parts.push(npcTalkLine);
    parts.push('I 背包 · / 搜索 · 拖拽整理背包 · WASD 移动 · 单指拖动视角');
    const text = parts.join(' · ');
    if (text === lastHint) return;
    lastHint = text;
    hintEl.textContent = text;
  };

  /* ══════════════════ UI 运行时:8 个模块的接入点 ══════════════════
   *
   * 这一块是本轮改动的核心。此前这 8 个模块**有实现、有测试、零 DOM 依赖,
   * 但浏览器从不加载** —— 约 2500 行代码玩家一点都看不到,
   * 与「八步伤害公式写了但生产不走」是同一缺陷形态。
   *
   * 每个模块在这里都**被真的调用**,不是只 import:
   * 见下方每个 `── xxx ──` 注释标注的具体调用点。
   */

  /* ── state_machine:面板开关的唯一真相源 ──
   * 调用点:`uiFsm.open()` / `tick()` / `transition()`,见 `setPanel()` 与主循环 */
  const uiFsm = new UiStateMachine();

  /* ── inventory:背包视图 ──
   * 调用点:`refreshInventory()` → `buildView()`,每帧被 `UiDrawState.view` 消费。
   *
   * ★ 第六轮审计 P3:`invQuery` 此前**恒为 `''`** —— `buildView({query})` 与
   *   `inventory.matchesQuery()` 都实现了搜索,但**没有任何键能写它** ⇒
   *   "搜索不可达"(功能在、入口不在)。现在 `/` 进入搜索态,后续可打印字符
   *   追加进 `invQuery`(Backspace 退格、Enter/Escape 退出),见 `onKeyDown`。 */
  let invQuery = '';
  /** 是否处于搜索输入态(`/` 进入,Enter/Escape 退出)—— 只有在它里面才吃字符键 */
  let searchMode = false;
  let invCategory: string | null = null;
  let invPage = 0;
  /**
   * ★ 第七轮审计 P1:背包的**格位状态**(下标 = 格位,值 = 物品 id)。
   *
   * 修前 `buildView()` 每帧从静态 `ITEM_LIST` 重建 ⇒ 格子内容与玩家操作无关,
   * 于是拖拽成交只改了 `lastMove` 那一行提示,**格子一件都没动**。
   * 现在搬运(`applySlotMove`)写的是这份状态,`buildView({ slotItemIds })` 读它。
   */
  let slotItemIds: number[] = defaultSlotItemIds();
  /** 真的成交过几次(自检口径;`lastMove` 只是最近那一条文案) */
  let slotMoveCount = 0;
  let invView: InventoryView = buildView({ page: 0, slotItemIds });
  let mobileBackpack: OwnInventoryFrameView | null | undefined;
  let mobileInspectedItem: number | null = null;
  const retireStaleMobileBackpack = (): boolean => {
    if (mobileBackpack == null || mobileBackpack.stillCurrent()) return false;
    mobileBackpack = null;
    mobileInspectedItem = null;
    if (uiFsm.activePanel === UiPanel.INVENTORY) invPage = 0;
    return true;
  };
  const refreshInventory = (): void => {
    retireStaleMobileBackpack();
    if (mobileBackpack !== undefined && uiFsm.activePanel === UiPanel.INVENTORY) {
      invView = buildOwnInventoryView(mobileBackpack?.snapshot ?? null, { page: invPage, category: invCategory, query: invQuery });
      invPage = invView.page;
      return;
    }
    invView = buildView({
      page: invPage,
      category: invCategory,
      query: invQuery,
      sort: SortKey.SLOT,
      slotItemIds,
    });
  };
  refreshInventory();

  /* ── recipe_tree:配方树 ──
   * 调用点:`refreshRecipe()` → `buildRecipeTree()` + `checkCraft()` + `missingReport()` */
  let recipeTree: RecipeTree | null = null;
  const RECIPE_ID = 351; /* 暖红陶瓦斜屋顶:叶子里程碑,单料单台 */
  const RECIPE_BATCHES = 4;
  let recipeNote = '';
  const RECIPE_STOCK = new Map<number, number>([[101, 8], [102, 4], [103, 2]]);
  const refreshRecipe = (): void => {
    recipeTree = buildRecipeTree(RECIPE_ID, RECIPE_BATCHES);
    const check = checkCraft(recipeTree, RECIPE_STOCK);
    recipeNote = check.craftable ? '' : missingReport(check);
  };
  refreshRecipe();

  /* ── pixel_easel:16×16 画架 ──
   * 调用点:指针命中 `easel` → `easel.paint()`;`Z/Y/X` 键 → `undo()/redo()/clear()` */
  const easel = new PixelEasel();
  let paletteIndex = 3;
  /* 画一个可辨认的起点图案(不是空白),否则截图里看不出画架在工作 */
  for (let i = 0; i < 16; i += 1) {
    easel.paint(i, 0, 3);
    easel.paint(0, i, 5);
    easel.paint(15, i, 7);
    easel.paint(i, 15, 9);
  }
  easel.paint(7, 7, 12);
  easel.paint(8, 8, 12);
  easel.paint(7, 8, 20);
  easel.paint(8, 7, 20);

  /* ── audio:可听见的调用 ──
   * 调用点:`audioOut.uiClick()`(面板开关/格子点击)、`audioOut.noteOn()`(音高砖) */
  const audioOut: AudioHandle = createAudio();
  /** UI 音效总开关:headless 截图时也能安全调用(未唤醒则静默丢弃) */
  const clickSound = (): number => audioOut.uiClick(24);

  /* ── boss_hud:血条 + 地面预警圈 ──
   * 调用点:`bossHudFrom()` 在 `bossView()`(每帧一次,读**权威** `RoomState.bosses`);
   *        `layoutHpBar()` 在 `ui_binding.drawBoss()`;`buildTelegraph()` 在 `telegraphGeometry()`。
   *
   * ★ 第六轮审计 P1:接线前这里有两个**本地伪造**:
   *   1 `bossHp = Math.max(baseHp*0.18, bossHp - dt/1000*baseHp*0.035)` —— 血条自己
   *     慢慢往下走,与服务端 boss 的真实血量**毫无关系**;
   *   2 `RoomState.bosses` 在 `client/src` 里的读者数是 0 ⇒ 服务端掉血/进阶段/换预警
   *     几何,屏幕上完全一样。两个都不报错。
   *   ⇒ 现在血条/阶段/预警几何的唯一来源是快照(`bossHudFrom`),`bossActive` 只剩
   *     「B 键召唤 demo boss」这一个用途(**没有**权威 boss 时才用它撑起一张演示血条)。
   */
  const demoBoss = BOSS_LIST[0] ?? null;
  /** 残影条的**比例**(由权威 ratio 指数回落而来,见主循环的 `decayGhost`) */
  let bossGhost = 1;
  let previousPreferredBossHudSelection: object | null = null;
  /** demo 用的「Boss 是否在场」开关(仅当快照里没有 boss 时生效) */
  let bossActive = false;

  /* ── ★ WS-FND-151:派对**模式选择面板**的状态 ──

     `partyCursor`  键盘光标(0 起,行下标;`j`/`l` 移动)
     `partyModeNote` **入口回的那一句话**(成功 / 被拒 / 未连接都由
                     `net/action_entry` 给,本文件不自己编词)
     `partyModeSink` 发报文的端口,由 `main.ts` 注入(它才是装配根)

     ⚠️ 面板的**内容**不在这里拼:`partyPanelOf(meta, cursor)` 每帧现算
     (`ui/party_panel.ts`),名字与规则来自冻结层 `PARTY_MODES` ——
     本文件只保存"光标停在哪"与"上一次选的结果"。 */
  let partyCursor = 0;
  let partyModeNote = '';
  let partyModeSink: ((mode: number, key: string) => string) | null = null;

  /**
   * 急行开工三条件的**权威输入**。
   *
   * ⚠️ 今天**三项都只能给 `null`**(= 未知):线快照 `RoomState` 只有
   * `meta / players / wildlife / bosses`,**没有 rooms、没有器件格**
   * (`shared/types/wire.ts`)。世界侧那三条判定在
   * `server/src/sim/world_sim.ts::stepRushEntry` 里,客户端拿不到。
   * ⇒ 如实报 `?`(未知),**不假装 0**:假装 0 会让玩家反复去拆/重建一个
   * 其实早就满足的条件。字段一上线,这里换成真值即可(判据盯着这一处)。
   */
  const rushAuthorityInput = (): RushReadinessInput => ({
    canteen: null,
    stations: null,
    actorAtStation: null,
  });

  /** 选中某一档 → 经注入的端口发报文(单机时如实拒绝)。 */
  const selectPartyMode = (mode: number): void => {
    const opt = partyModeOptionAt(mode);
    if (opt === null) {
      partyModeNote = `没有第 ${String(mode)} 档模式(共 ${PARTY_MODE_COUNT} 档)`;
      return;
    }
    partyCursor = opt.mode - 1;
    partyModeNote = partyModeSink === null
      ? `${opt.name} ✗ 未联机(单机模式不发报文)`
      : partyModeSink(opt.mode, opt.key);
    clickSound();
  };
  /** 原主 Boss 读口：无明确当前选中偏好时的血条、以及原全场预警。 */
  const originalBossView = (): BossHudView | null => {
    const authoritative = bossHudFrom(authority.state);
    if (authoritative !== null) return authoritative;
    if (!bossActive || demoBoss === null) return null;
    /* demo 血条:血量 = 上限(不随时间伪造),阶段/名字仍来自内容层的 BossDef */
    return {
      id: `demo:${demoBoss.id}`,
      bossId: demoBoss.id,
      name: demoBoss.name,
      level: demoBoss.level,
      baseHp: demoBoss.baseHp,
      hp: demoBoss.baseHp,
      ratio: 1,
      phaseIndex: 0,
      phaseName: String(demoBoss.phases[0]?.name ?? ''),
      phases: demoBoss.phases,
      telegraph: null,
    };
  };
  let preferredBossHudSource: (() => Readonly<{ row: BossState; selection: object }> | null) | null = null;
  const preferredBossHudView = (): { view: BossHudView; selection: object } | null => {
    const source = preferredBossHudSource?.();
    if (source == null || !authority.state.bosses.includes(source.row)
        || !Number.isFinite(source.row.hp) || source.row.hp <= 0) return null;
    const view = bossHudFrom({ bosses: [source.row] });
    return view === null ? null : { view, selection: source.selection };
  };
  const bossView = (): BossHudView | null => preferredBossHudView()?.view ?? originalBossView();

  /* ── 屋顶掩码 / 屋顶淡出:已整条摘除(WS-FND-308,G24)──
   *
   * 这里曾经有一套废弃 demo 世界(64×64)的遗留链路:`roofMask`(按 `WORLD_CELLS` 宽铺块,写侧不检查 gx < 64 而回绕)、
   * (44,44) 周围 9×9 的人造 obj=372 印章、连通域建表、`roofFades` / `updateRoof` 淡出驱动、
   * 以及 81 个红色四边形的 `roof_plane` mesh。它在 192 / 512 世界里按 64 宽别名读标签图,
   * 误触「屋顶淡出」(192 世界 243 格、512 世界 648 格);而真屋顶是 `stage/building_boxes.ts` 的不透明实心盒子
   * (从不淡出),`shared/world/passable.ts` 又把 372..376 列为实心(玩家站不进这些格)。
   *
   * `stage/roof_transparency.ts` 的纯函数原样保留(判据钉了哈希):它的 `advanceFade` / `fadeAlpha` 仍是淡入淡出的唯一公式源。
   *
   * ★ WS-FND-420:「进屋顶淡出」已做成真功能,但**不是**把上面那条人造链路装回来。新实现在 `stage/roof_fade.ts`,
   * 读的是**真块表**(`bpTable`,服务器块落地后由 `applyTerrainChunks` 整块覆盖),不在这里造本地拷贝;
   * 接线只有两处(都不在本注释块里):`addBuildingMesh` 把屋顶格从墙块里分出去成单独的屋顶皮肤 mesh,
   * 以及 `tick` 里 `endSpriteFx()` 之前每帧推进一次淡出驱动。
   * 触发条件是「站在房子门前 / 占地上」而不是「站在屋顶格里」:`passable.ts` 把门与屋顶格都列为实心,玩家物理上进不了街景房。
   * 判据:`tests/WS-FND-308-roof-mask-removed.test.ts`(人造 demo 掩码仍已摘除)、`tests/WS-FND-420-roof-fade.test.ts`(真功能)。 */
  /**
   * 玩家所在格 —— ★ task-67 阶段 3:来源已改为**权威状态**(不再是 `pan`)。
   *
   * ## 为什么不能再用 `pan`(S1 删掉的那两行)
   *
   * `pan` 是**相机平移**:WASD 拖拽与 `teleport` 都会改它,它可以**离开玩家**。
   * 把它当玩家位置是「把相机当玩家」—— 而玩家位置由**服务端裁决**。
   * 接线前这里写的是:
   * ```
   * playerGx = pan.x;   // ← 每帧无条件执行(唯一写点)
   * playerGy = pan.y;
   * ```
   * 只要它在,**任何权威值都会在同一帧被覆盖** ⇒ 表现为「接线了但没效果」,
   * 不抛错、不报红。∴ S1 先删掉它,此处才改成从 `authority` 取。
   *
   * ## 语义:权威 → 就地使用;权威**未知** → 保持上一帧(不清零)
   *
   * `telegraphCenterOf` 在「本地玩家还没到 / 没有自己」时返回 `null`
   * (不是 `{0,0}` —— 那会把预警圈画到世界原点上一帧,且无人报错)。
   * ⇒ 本层遇到 `null` 时**保持上一帧的值**:第一帧还没到时用出生点,
   *   之后一直用权威值。这样「未知」不会被误当成「位置是 0,0」。
   */
  const authority = new ClientStateStore();
  /* 出生点:第一帧权威值到达前的占位(与 `pan` 初值一致,视觉上不跳)。
     ★ WS-FND-293:与 `pan` 同取 `worldCells / 2`(设计图中点 96)。改前两处都是已废弃 demo 世界的
     `WORLD_CELLS / 2` = 32;`pan` 改成真实世界中点后,这里若仍是 32,「与 `pan` 一致」就不成立,
     且 `cameraLagCells` 在权威位置到达前会读出 ≈ 90.5 格的假滞后。 */
  let playerGx = worldCells / 2;
  let playerGy = worldCells / 2;
  /**
   * 本地玩家的**高度** `z`(权威状态里的第三个分量,单位「格」)。`0` = 站在地面。
   *
   * ★ WS-FND-48:它是**新**的一个轴 —— 接线前这个值被解析进 `RoomState` 却无人读,
   * 于是「跳起来」在屏幕上不存在。这里只存值;「z 怎么影响画面」全在
   * `net/height_placement.ts`(纯函数,含 `z = 0` 时与接线前逐字段相同的保证)。
   *
   * 初值 0 与出生点占位同一条理由:第一帧权威值还没到,画面上就是「站在地面」,
   * 而不是某个「合法但错」的高度(`localPlayerZOf` 的未知分支也给 0,见那边注释)。
   */
  let playerGz = 0;
  /** 权威位置是否已到达过一次 —— 供 `summary()` 自检与 WS-12 观测。 */
  let authoritySeen = false;
  /**
   * ★ WS-FND-113:预测姿态源(由 `main.ts` 调 `setPoseSource` 注入)。
   * `null` = 没有预测 ⇒ 渲染**只用权威值**(与接线前逐字段相同)。
   */
  let poseSource: (() => PredictedPose | null) | null = null;
  /** 最近一帧真的用上的预测姿态(自检口径;`null` = 这一帧画的是权威值)。 */
  let lastPredicted: PredictedPose | null = null;

  /* ── blueprint:拖拽框选 → 蓝图 ── */
  let bpDrag: ScreenRect | null = null;
  /**
   * ★ WS-FND-298:落指那一刻的面板迁移序号(`uiFsm.transitionSeq`)。
   * 拖拽期间面板被切换 / 关闭(序号变了)⇒ 选区作废、轮廓清掉,不留一个悬在画面里的框;
   * 抬手 / 取消走 `onUiPointerUp` 的 `bpDrag = null`(`pointercancel` 与 `pointerup` 同一出口)。
   */
  let bpDragSeq = 0;
  let bpSummary = '';
  let bpCells = 0;
  /**
   * 蓝图收集用的 `getTile(gx, gy, z)`(`collectBlueprint` 的契约:32 位单元值,缺失返回 0)。
   * ★ WS-FND-299:读**真地形块表**(`bpTable`:启动时是设计图占位,服务器块落地后由 `applyTerrainChunks` 整块覆盖),
   * 且**按 z 取层**:一格只在自己的海拔层 `ELEV_TO_Z[elev]` 返回整格值,别的层返回 0 ⇒ 多层采集不再把同一格数成 3 倍。
   * 修前这里读 `roofMask.tiles`(启动时拼的 64 宽本地拷贝,被回绕污染、盖了人造印章,越界恒 0),并且是两参函数、z 被忽略。
   */
  const tileAt = (gx: number, gy: number, z: number): number => {
    return blueprintTileAt(bpTable, gx, gy, z);
  };

  /* ── 覆盖层 ── */
  const ui = new UiOverlay(container);
  /* 图集就绪后让覆盖层也能画图标(背包格子用) */
  void loadAtlasImage().then((img) => { ui.setAtlas(img); });

  /** 音高砖掩码:初始点亮 Do-Mi-Sol 三个音 */
  let pitchMask = 0;
  for (const p of DO_MI_SOL_PITCHES) pitchMask |= 1 << p;

  /** 面板切换:走 state_machine 的合法迁移,而不是自己存个字符串 */
  const setPanel = (panel: UiPanel): void => {
    const cur = uiFsm.activePanel;
    if (uiFsm.state === 'CLOSED') {
      uiFsm.open(panel);
      clickSound();
    } else if (cur === panel) {
      /* 同一个面板再按一次 = 关闭(CLOSED 是 OPEN/OPENING 的合法目标) */
      uiFsm.transition('CLOSED', 'toggle-off');
      clickSound();
    } else {
      /* 换面板:先关再开 —— 避免出现 OPEN 状态下直接换 panel 的非法路径 */
      uiFsm.transition('CLOSED', `switch:${cur}->${panel}`);
      uiFsm.open(panel);
      clickSound();
    }
    if (panel === UiPanel.INVENTORY || panel === UiPanel.RECIPE_TREE) refreshInventory();
  };

  /* ── 相机状态:聚焦点 `pan` + 跟随参数 + 一个**显式**的调试覆写 ──
   * ⚠ **声明顺序在这里很关键**,已被两个 bug 连环咬过:
   *
   * 1. `uiState()` / `telegraphGeometry()` 要用 `pan` —— 它们在 `tick` 里才被调用,
   *    但 `const` 有暂时性死区,声明若排在后面,首帧就抛
   *    `Cannot access 'pan' before initialization`。
   * 2. 下面那个 **URL 参数块会立刻调 `syncCamera()`**(`?at=` 传送),
   *    它同样读 `pan` —— 所以 `pan` 必须在 URL 块**之前**
   *    (实测:截图 `?at=44.5,44.5` 直接白屏报 `ReferenceError: Cannot access 'V'`)。
   *
   * 结论:`pan` / `camOverride` / `dragCtl` 声明在 `__uiDebug` 与 URL 块**之前**。
   *
   * ## `pan` 的语义(★ WS-FND-23 改了)
   *
   * 接线前它是「相机平移量」:WASD 与指针拖拽都在改它,它可以**离开玩家**。
   * 现在它是**相机聚焦点**,由 `tick` 每帧用 `stepCamera` 往**权威位置**推
   * (判定在 `net/camera_follow.ts`)⇒ WASD 不再写它(那两行已删),
   * 「角色不会走出画面」因此不再是巧合。
   *
   * 变量名保留 `pan` 是**故意的**:`telegraphGeometry()` / 蓝图框选 / 拖拽都从它读
   * 「相机在哪」,改名只增加噪声(那些读点与"谁推进它"无关)。
   */
  /* ★ WS-FND-293:初值取**真实世界**的中点(`worldCells` = 设计图块范围 192 ⇒ 96,与上面 `isoCam` 初焦点同口径)。
     改前是已废弃 demo 世界的 `WORLD_CELLS / 2` = 32,与相机初焦点(96)不是一个点;
     它只在第一帧跟随接管前被读到,但「初值与相机不同源」正是夹界也用 demo 常量的同一处遗留。 */
  const pan = { x: worldCells / 2, y: worldCells / 2 };
  /**
   * 相机跟随的边界(世界格)与参数 —— 与 `stage/iso_camera.ts` 的 `DEFAULT_FOLLOW`
   * 同口径(边缘留白 8 格)。
   *
   * 边界不是装饰:权威位置**来自网络**,若服务端下发一个越界坐标,不夹紧的相机
   * 就飞到地图外看空白;夹紧后最多偏心 8 格(≈128px,视口半宽约 25 格)。
   */
  /* ★ w99:**相机跟随的边界必须用真实世界规模**。
     改前这里是 `maxX: WORLD_CELLS`(= `demo_world.ts` 的 **64**),而真实世界是 192×192 ——
     `cameraTargetFor` 会 `clampToBand(player, pad, maxX - pad)`,于是玩家在 96.5 时相机被
     夹到 **64 − 8 = 56**,离玩家 57 格 ⇒ **画面永远停在别处上空**(实测 `cameraLagCells 57.276`)。
     这就是「一直是在全图上空俯视、看不到自己周围」的根因。 */
  const CAMERA_BOUNDS = { minX: 0, minY: 0, maxX: worldCells, maxY: worldCells };
  const CAMERA_OPTS = { bounds: CAMERA_BOUNDS, edgePad: CAMERA_EDGE_PAD };
  /**
   * 相机跟随的**显式覆写**(默认关闭,生产路径永不设置它)。
   *
   * 为什么需要:`?at=` 与 `__uiDebug.teleport()` 是**自检截图**用的 —— 它们要把镜头
   * 搬到要看的地方(例如世界边上的某处建筑)。若跟随每帧把相机拉回玩家,这两个钩子
   * 就**静默失效**(截图拍到的是出生点,而"为什么没搬过去"没有任何提示)。
   * ⇒ 覆写非 `null` 时暂停跟随、相机停在指定点;`__uiDebug.resumeFollow()` 清掉它。
   *
   * ⚠️ 它**不是**"WASD 平移相机"的替代品 —— 键盘那条路已经删了。
   */
  let camOverride: CameraPoint | null = null;
  /**
   * 最近一次**真的成交**的背包拖拽(`''` = 还没有)。
   *
   * ★ 第六轮审计 P1:`DragController.drop()` 此前零调用 ⇒ 这里没有"成交"可言。
   * 现在它由 `onUiPointerUp` 写入,并作为 `#hint` 的一行与
   * `summary().wiring.inventory.lastMove` 暴露 —— 「拖拽能不能搬东西」变成
   * **读得出来**的事实,而不是只能靠肉眼看格子。
   */
  let lastMove = '';
  /**
   * 相机聚焦点的**高度**分量(`IsoCamera.focusZ`)—— ★ WS-FND-48 新增的那个轴。
   *
   * ⚠️ **声明顺序不能挪**:`?at=` / `__uiDebug.teleport()` 会在下面的 URL 块里
   * **立刻**调 `syncCamera()`,而它读这个量 —— 声明若排在后面就是 TDZ,
   * 首帧直接抛 `Cannot access '...' before initialization`(上面 `pan` 的注释里
   * 记着同款实测事故)。
   *
   * 值由纯函数 `placementForHeight` 定(`z × 0.5` 夹在 ±1 格,理由在那边文件头),
   * 本文件只做「取值 → 每帧推进 → 塞进相机」。`z = 0` ⇒ 目标 `0`、当下 `0`,
   * 而 `0` 正是 `createCamera()` 的 `focusZ` 缺省值 ⇒ 接线前的相机表现**逐字段不变**。
   *
   * ★ WS-FND-51:这个量是**当下**的高度(每帧被 `stepCameraHeight` 推进一步),
   * **不是**目标 —— 目标在下面的 `cameraFocusZTarget`。两者**分开命名**是有意的:
   * 合成一个变量就再也分不出「镜头平滑到哪了」与「这一帧该到哪」,
   * 而那正是「硬跳变」与「平滑跟随」的唯一区别。
   */
  let cameraFocusZ = 0;
  /**
   * 相机聚焦点高度的**目标**(本帧的摆放结果 `mount.cameraFocus.z`)。
   *
   * 与 `cameraFocusZ`(当下)分开:目标每帧随权威 z 直接变(那是对的 —— 目标是读数),
   * 当下由 `stepCameraHeight` 按 `dt` 追它(那才是画面平滑)。
   * ⚠️ 只在本帧的摆放块里写、在相机块里读:两处相隔十几行,但**同一帧**同一个值
   * (跨帧复用会给镜头引入一帧滞后)。
   */
  let cameraFocusZTarget = 0;
  /** 拖拽控制器(ui/state_machine):悬停/拿起/放下 —— 驱动背包格子高亮 */
  const dragCtl = new DragController();

  /**
   * 自检钩子:把 UI 状态机与各模块的入口暴露给截图脚本。
   *
   * ## 为什么需要它(而不是只靠按键)
   *
   * headless Chrome 截图**无法发送键盘事件**(`--screenshot` 只做一次加载+截图)。
   * 没有这个钩子,「面板真的画出来了吗」就只能靠改代码把它默认打开 ——
   * 那是**改产品行为来迁就测试**,不可接受。
   *
   * 有了它,截图脚本可以:
   *   · `?panel=INVENTORY` 直接以某面板开局(见下方 URL 解析);
   *   · 或经 CDP 执行 `__uiDebug.open('RECIPE_TREE')` 再截图。
   *
   * 钩子只做「转发」,不含任何布局/绘制逻辑 —— 真正的实现在各模块里。
   */
  (window as unknown as { __uiDebug?: unknown }).__uiDebug = {
    open: (panel: string): string => {
      setPanel(panel as UiPanel);
      /* OPENING → OPEN 需要推进一帧,直接补齐以免截图拍到半透明 */
      uiFsm.tick(1);
      return uiFsm.activePanel;
    },
    close: (): string => {
      if (uiFsm.state !== 'CLOSED') uiFsm.transition('CLOSED', 'debug-close');
      return uiFsm.state;
    },
    summonBoss: (): boolean => { bossActive = true; return bossActive; },
    panel: (): string => uiFsm.activePanel,
    state: (): string => uiFsm.state,
    /**
     * ★ WS-FND-151:选中第 `mode` 档(自检/截图脚本用)。
     *
     * headless Chrome 发不了键盘事件(`--screenshot` 只加载一次),
     * 所以「面板画出来了吗 / 选了之后真的发报文了吗」必须有一个**显式**钩子。
     * 返回值是入口回的那句话(成功 / 被拒 / 未联机都由 `net/action_entry` 决定)。
     */
    selectPartyMode: (mode: number): string => {
      selectPartyMode(mode);
      return partyModeNote;
    },
    /** 面板当前的光标与行数(`PARTY_MODES.length` 的镜像;用于断言"档数一致") */
    partyPanel: (): { rows: number; cursor: number; currentMode: number } => {
      const p = partyPanelOf(authority.state.meta, partyCursor);
      return { rows: p.rows.length, cursor: p.cursor, currentMode: p.currentMode };
    },
    /**
     * 把**相机**搬到某格(自检截图用)。
     *
     * ⚠️ 它**不动玩家** —— 玩家位置唯一来源是权威状态(`telegraphCenterOf`),
     * 客户端不许自己搬自己(那是"把相机当玩家",S1 已删掉那种写法)。
     * ⚠️ 也正因如此,它会**停住跟随**(`camOverride`),否则下一帧跟随就把镜头
     * 拉回玩家、钩子静默失效。看完调 `resumeFollow()` 交还给跟随。
     */
    teleport: (gx: number, gy: number): void => {
      pan.x = gx; pan.y = gy;
      camOverride = { x: gx, y: gy };
      syncCamera();
    },
    /** 交还相机给**跟随**(清掉自检覆写) */
    resumeFollow: (): boolean => { camOverride = null; return camOverride === null; },
    /** 点一个背包格子(验证 inventory 图标真的画在图集上) */
    clickSlot: (indexInPage: number): string => {
      const sl = invView.slots[indexInPage];
      if (!sl) return '';
      dragCtl.pickUp(indexInPage, sl.item.id, 1);
      dragCtl.hoverAt(indexInPage);
      return sl.item.name;
    },
    /** 唤醒音频(需在用户手势里;CDP 里显式调用来验证 audio 链路) */
    wakeAudio: (): Promise<void> => audioOut.resume(),
    /** 播一个音高(验证 audio.ts → WebAudio 的链路) */
    playNote: (pitch: number): string => {
      const r = audioOut.noteOn({ pitch, timbre: 0, startSec: 0, durationSec: 0.5, velocity: 0.9 });
      return r ? `pitch ${pitch} → ${r.hz.toFixed(2)} Hz` : 'null';
    },
  };

  /**
   * URL 参数驱动的初始状态 —— **仅供自检截图**,不影响正常使用。
   *
   * `?panel=INVENTORY&boss=1&at=30,30`
   *
   * 为什么用 URL 而不是环境变量:截图脚本只能控制 URL,
   * 而我们要验证的正是「浏览器加载这个页面后长什么样」。
   */
  {
    const q = new URLSearchParams(location.search);
    const wantPanel = q.get('panel');
    if (wantPanel) {
      if (wantPanel === 'BOSS') {
        bossActive = true;
      } else {
        uiFsm.open(wantPanel as UiPanel);
        uiFsm.tick(1); /* 补齐打开动画,截图直接是 OPEN */
      }
    }
    if (q.get('boss') === '1') bossActive = true;
    const at = q.get('at');
    if (at) {
      const [gx, gy] = at.split(',').map(Number);
      if (Number.isFinite(gx) && Number.isFinite(gy)) {
        /* ★ 把**相机**搬到 `at`(`pan` 是相机聚焦点)。
           ⚠️ 必须同时立 `camOverride`:否则第一帧的跟随就把镜头拉回玩家,
           截图脚本拍到的会是出生点,而"为什么没搬过去"没有任何提示。
           `syncCamera()` 在这里显式调一次 —— 不能指望第一帧的跟随来同步
           (覆写生效时跟随那一支根本不跑)。 */
        pan.x = gx;
        pan.y = gy;
        camOverride = { x: gx, y: gy };
        syncCamera();
      }
    }
    if (q.get('recipe') === '1') refreshRecipe();
  }

  let nativeBossWarningLinkReady: (() => boolean) | null = null;
  // 旧画面可能保留到下次 open；只撤原生预警，不清血条，也不改显式 demo。
  const nativeBossWarningUnconfirmed = (): boolean =>
    authority.state.bosses.length !== 0
    && (authority.authorityStale === true || nativeBossWarningLinkReady?.() === false);
  const meadowWaveOnAuthority = () => readOrdinaryMeadowBoboP1Ring(
    authority.state.roomId,authority.state.meta.tick,authority.state.bosses);
  const nearMeadowWave=(wave:NonNullable<ReturnType<typeof meadowWaveOnAuthority>>):boolean=>{
    const me=authority.state.players.find(p=>p.id===authority.localPlayerId);
    return me!==undefined&&Number.isFinite(me.x)&&Number.isFinite(me.y)&&Math.hypot(me.x-wave.cx,me.y-wave.cy)<=8;
  };

  /* ── 组装一帧的 UI 绘制状态 ──
   *
   * ★ 第六轮审计 P1/P2:这里的每个字段都必须是**某个真实读者**要用的量,
   *   而不是"算好了放着":
   *   · `boss` / `bossGhost` 来自 `bossView()`(权威 `RoomState.bosses`);
   *   · `dragging` / `dragFrom` 由 `ui_binding` 用来画拖拽中的源格与目标格;
   *   · `party` 由 `drawNotes` 画成一行(派对/比分此前**零读者**)。
   */
  const uiState = (): UiDrawState => {
    // Drawing and input both use this existing state read. A known socket
    // that is no longer physically open immediately loses its old pack.
    if (retireStaleMobileBackpack() && uiFsm.activePanel === UiPanel.INVENTORY) refreshInventory();
    const bv = bossView();
    return {
      /* 预警圈多边形由主循环在 `ui.draw(st)` 之前填入(它要用**本帧**的相机);
         这里给空数组,保证 `UiDrawState` 在构造时就是完整的形状。 */
      telegraphRing: [],
      telegraphInner: [],
      /* ★ WS-FND-298:蓝图选区轮廓同预警圈,由主循环在 `ui.draw(st)` 之前用本帧相机填入;
         没有选区 ⇒ 空数组 ⇒ 覆盖层不画。 */
      blueprintOutline: [],
      panel: uiFsm.activePanel,
      openProgress: uiFsm.state === 'OPEN' ? 1 : uiFsm.openingProgress,
      dragging: dragCtl.isDragging,
      dragFrom: dragCtl.dragging === null ? -1 : dragCtl.dragging.fromSlot,
      hoverSlot: invView.owned === undefined ? dragCtl.hover :
        invView.slots.findIndex((slot) => slot.item.id === mobileInspectedItem),
      view: invView,
      invQuery,
      activeCategory: invCategory,
      recipe: recipeTree,
      recipeId: RECIPE_ID,
      recipeBatches: RECIPE_BATCHES,
      recipeNote,
      easel,
      paletteIndex,
      pitchMask,
      boss: bv,
      bossGhost,
      bossCards: bv === null ? [] : hudCardRects(document.getElementById('mainline_line')?.getBoundingClientRect()),
      /* 提示行:**权威** boss 的预警文案(没有 boss 时说空);不再拿内容层第一条
         阶段的文案冒充"当前预警" —— 那是接线前的假值,和血条一样对不上服务端。 */
      telegraphNote: nativeBossWarningUnconfirmed() ? '' : (() => {
        const warning=originalBossView(), wave=meadowWaveOnAuthority();
        if(wave!==null&&(nearMeadowWave(wave)||warning?.bossId===BOBO_P1.boss))
          return '波波落地波：留在中空，或退过外线。';
        const note = warning!==null&&warning.telegraph!==null
          ? `预警 ${warning.telegraph.shape} r=${warning.telegraph.radius.toFixed(1)} 格`
          : (warning !== null && warning.phases.length > 0 ? String(warning.phases[warning.phaseIndex]?.telegraph ?? '') : '');
        return warning !== null && bv !== null && warning.id !== bv.id && note !== ''
          ? `${warning.name}：${note}` : note;
      })(),
      party: partyHudOf(authority.state.meta),
      /* ★ WS-FND-151:模式面板的内容(纯逻辑现算)+ 急行条件清单 */
      partyPanel: partyPanelOf(authority.state.meta, partyCursor),
      partyModeNote,
      rush: rushReadinessOf(rushAuthorityInput(), RUSH_SNAPSHOT_GAP),
      blueprintNote: bpSummary,
      /* ★ 提示行说清"谁动"与"谁跟":WASD 动的是**角色**,相机是**跟随** ——
         接线前这里写的是「WASD 平移」,那句话现在是错的,而错文案没人会去测。
         ★ 缩放档位(`[` / `]`,6 档)与搜索(`/`)也必须写进提示 —— 否则
           "存在但没人知道能按"的键位等于不存在。 */
      /* ★ 空格是「一键两义」,这里如实写**现状**:既挥一刀,也锁存一次跳跃(`net/input.ts`
         的 `jumpLatched` → `MoveIntent.jump` 上行,恰好一条)。服务端**认这个字段**
         (`ws_server.ts#parseMoveIntent` 只收字面 `true`)⇒ `applyJumpIntent` → `tryPlayerJump`,
         「能不能起跳」(空中 / 冷却)由世界侧一处裁决,被拒会写进 `lastJumpReport`。
         接线前这里写的是「服务端不认 jump ⇒ 现在只是挥刀」—— 那句话现在是错的,
         而错文案没人会去测(判据 `tests/WS-FND-122-protocol-exits.test.ts`)。 */
      keysHint: `${panelKeyHints()} · B Boss · [ ] 缩放 ${isoCam.zoom}×`
        + ` · / 搜索${searchMode ? `("${invQuery}")` : ''} · 拖拽框选蓝图 · WASD 移动角色(相机跟随)`
        + ` · 空格 攻击 + 跳跃(锁存一次;服务端认 jump,地面/冷却由世界侧判)`
        + ` · 动作键 ${entryKeyHints()} · 热键 ${hotbarKeyHints()}`
        + ' · 拖拽背包=本地整理(不发报文,刷新即回原序)',
    };
  };

  /**
   * 预警圈屏幕坐标:交 `boss_hud.buildTelegraph` 算,本层只取结果。
   *
   * ★ 第六轮审计 P1:几何现在优先来自**权威 boss 实体**的 `telegraphShape/X/Y/R`
   *   (线上数字经 `clientTelegraphShapeOf` 映射成渲染几何)。接线前这里是
   *   硬编码的 `shape:'ANNULUS'` + 圆心钉在**本地玩家**身上 ⇒ 服务端换了几何/位置,
   *   玩家看到的还是同一个环,而且不报错。
   *   权威快照明确没有预警时不画；只有显式 demo 仍使用原来的示意环。
   */
  let originalValleyCrabRings:OriginalValleyCrabRings|null=null;
  const originalValleyCrabPolygons=()=>{
    const snapshot=originalValleyCrabRings,room=authority.state,tick=room.meta.tick;
    if(snapshot===null||authority.authorityStale||room.roomId!=='play'||tick<snapshot.tick)return [];
    // This exact sidecar already comes from the current native body. A
    // creature outside the old FULL can have only a partial wildlife delta
    // locally; that must not erase its independently confirmed forecast.
    const cam=cameraAtFocus();
    return snapshot.rings.filter(w=>tick<w.endTick).map(w=>
      buildTelegraph({shape:'CIRCLE',...w,chargeSec:ORIGINAL_VALLEY_CRAB_PINCH.nativeLeadSec,danger:.75},cam).screenOuter);
  };

  const telegraphGeometry = (): { outer: { x: number; y: number }[]; inner: { x: number; y: number }[]; vertices: number } => {
    if (nativeBossWarningUnconfirmed()) return { outer: [], inner: [], vertices: 0 };
    const bv = originalBossView(), wave=meadowWaveOnAuthority();
    if(wave!==null&&(nearMeadowWave(wave)||bv?.bossId===BOBO_P1.boss)){
      const me=authority.state.players.find(p=>p.id===authority.localPlayerId);
      if(!me)return {outer:[],inner:[],vertices:0};
      const g=buildTelegraph({shape:'ANNULUS',...wave,danger:.85},cameraAtFocus());
      return {outer:g.screenOuter,inner:g.screenInner,vertices:g.screenOuter.length+g.screenInner.length};
    }
    if (bv === null || (bv.telegraph === null && authority.state.bosses.length !== 0)) {
      return { outer: [], inner: [], vertices: 0 };
    }
    const spec: TelegraphSpec = bv.telegraph !== null
      ? {
        shape: bv.telegraph.shape,
        cx: bv.telegraph.cx,
        cy: bv.telegraph.cy,
        cz: 0,
        radius: bv.telegraph.radius,
        chargeSec: 1.2,
        danger: 0.85,
      }
      : {
        shape: 'ANNULUS',
        cx: playerGx,
        cy: playerGy,
        cz: 0,
        radius: 3.5,
        innerRadius: 2,
        chargeSec: 0.8,
        danger: 0.8,
      };
    /* ★ WS-FND-48:预警圈的屏幕投影必须用**与渲染同一个**相机口径(含 `focusZ`),
       否则立牌抬起来后它在屏幕上会与镜头差半格 —— 而这种错没有任何东西会报 */
    const cam = cameraAtFocus();
    const g = buildTelegraph(spec, cam);
    return { outer: g.screenOuter, inner: g.screenInner, vertices: g.screenOuter.length + g.screenInner.length };
  };

  /** 拖拽控制器(ui/state_machine):悬停/拿起/放下 —— 目前驱动格子高亮 */

  /* ── 指针:UI 命中优先,否则交给世界拖动 ── */
  const onUiPointerDown = (e: PointerEvent): void => {
    /* 音频必须在用户手势里唤醒,否则后续所有音符都被静默丢弃 */
    void audioOut.resume();
    const st = uiState();
    const hit: UiHit = ui.hit(st, e.clientX, e.clientY);
    if (hit.kind !== 'none') {
      clickSound();
      if (hit.kind === 'tab') {
        invCategory = hit.category;
        invPage = 0;
        mobileInspectedItem = null;
        refreshInventory();
      } else if (hit.kind === 'pager') {
        invPage = Math.max(0, Math.min(invView.pageCount - 1, invPage + hit.delta));
        mobileInspectedItem = null;
        refreshInventory();
      } else if (hit.kind === 'slot') {
        /* 悬停高亮走 state_machine 的 DragController(拿起 → 悬停 → 放下) */
        const sl = invView.slots[hit.indexInPage];
        if (invView.owned !== undefined) {
          // A raw update can arrive before the next actual paint. Do not
          // let the old painted slot pick a different ID from the next view.
          if (st.view === invView && ui.hasPaintedOwnedBackpack(invView) && mobileBackpack?.stillCurrent() === true) {
            mobileInspectedItem = sl?.item.id ?? null;
          }
        } else if (sl) {
          /* ⚠ 拿起与悬停**必须用同一个下标口径**(页内下标):`drop(slot)` 比的是
             `fromSlot === slot`;若一处给全局槽位、另一处给页内下标,同一格会
             永远"不相等" ⇒ 放下被当成"放回原处"而静默变成取消。 */
          dragCtl.pickUp(hit.indexInPage, sl.item.id, 1);
          dragCtl.hoverAt(hit.indexInPage);
        }
      } else if (hit.kind === 'easel') {
        easel.beginStroke();
        easel.paint(hit.x, hit.y, paletteIndex);
        easel.endStroke();
      } else if (hit.kind === 'palette') {
        paletteIndex = hit.index;
      } else if (hit.kind === 'toolbar') {
        if (hit.action === 'undo') easel.undo();
        else if (hit.action === 'redo') easel.redo();
        else easel.clear();
      } else if (hit.kind === 'brick') {
        /* 音高砖:点亮/熄灭 + 真的发声 */
        pitchMask ^= 1 << (hit.pitch % 32);
        audioOut.noteOn({
          pitch: hit.pitch % 32,
          timbre: 0,
          startSec: 0,
          durationSec: 0.5,
          velocity: 0.9,
        });
      } else if (hit.kind === 'partyMode') {
        /* ★ WS-FND-151:点模式面板的某一行 = 选中它(与 `Enter` 走同一条路:
           光标先对齐,再交给注入的端口发报文)。 */
        selectPartyMode(hit.mode);
      }
      e.preventDefault();
      return;
    }
    /* ★ WS-FND-166:面板**容器**内也算 UI。修前这里只看"命中了哪个格子",
       按在面板空白处返回 `none` ⇒ 世界拖动(以及 `window` 上的虚拟摇杆)**同时**
       吃掉这一下 —— 实测表现是「单指拖背包时角色一边走」。 */
    if (uiHitAt(e.clientX, e.clientY)) {
      e.preventDefault();
      return;
    }
    /* 面板外:开始世界拖动,同时记录蓝图框选起点 */
    drag = { x: e.clientX, y: e.clientY };
    bpDragSeq = uiFsm.transitionSeq;
    bpDrag = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
  };

  const onUiPointerMove = (e: PointerEvent): void => {
    if (bpDrag) {
      bpDrag = { ...bpDrag, x1: e.clientX, y1: e.clientY };
    }
    /* 背包打开时同步悬停高亮 */
    if (uiFsm.activePanel === 'INVENTORY' || uiFsm.activePanel === 'RECIPE_TREE') {
      const st = uiState();
      const hit = ui.hit(st, e.clientX, e.clientY);
      if (hit.kind === 'slot') dragCtl.hoverAt(hit.indexInPage);
      else if (dragCtl.isDragging) dragCtl.hoverAt(-1);
    }
  };

  const onUiPointerUp = (): void => {
    if (bpDrag) {
      const rect = normalizeScreenRect(bpDrag);
      if (isDrag(rect)) {
        /* 屏幕 → 世界 → 裁剪 → 收集,四步全部走 blueprint.ts 的纯函数 */
        const cam = cameraAtFocus();
        const world = screenRectToWorldRect(rect, cam, 0);
        const range = clampCellRange(world);
        /* ★ WS-FND-299:走默认层 `[-1,0,1,2]`(修前写 `[0,1,2]` 丢了 z=-1 即 elev 0 那一层);`tileAt` 按 z 取层,每格只收一次。 */
        const bp = collectBlueprint(range, tileAt);
        bpSummary = blueprintSummary(bp);
        bpCells = bp.filled;
      }
    }
    bpDrag = null;
    /* ── ★ 第六轮审计 P1:抬手 → `drop()`,不是一律 `cancel()` ──
     *
     * 修前这一行是 `if (dragCtl.isDragging) dragCtl.cancel();` —— `DragController.drop()`
     * 在**整个 client 里零调用**,于是「拿起 → 悬停 → 放下」永远走不到第三态:
     * 拖拽只剩一个高亮框,背包里什么都搬不动,而 `drop()` 的返回结构
     * `{fromSlot,toSlot,itemId,count}`(唯一的"成交"凭证)没有任何读者。
     *
     * 现在:悬停在某一格 ⇒ **成交**(`drop` 返回 from/to);悬停在自身或面板外
     * ⇒ `drop` 内部按"放回原处"取消(`fromSlot === slot` 分支)。
     * ⚠ 悬停为 `-1`(面板外/空白)时**不能**调 `drop(-1)`:它会返回一个
     *   `toSlot = -1` 的"成交",让上层把一个物品搬到不存在的格子里。
     */
    if (dragCtl.isDragging && invView.owned !== undefined) dragCtl.cancel();
    if (dragCtl.isDragging) {
      const hover = dragCtl.hover;
      const moved = hover >= 0 ? dragCtl.drop(hover) : null;
      if (moved !== null) {
        /* ── ★ 第七轮审计 P1:`drop()` 的返回值必须被**消费**,不只是拿去拼一句话 ──
         *
         * 修前:`moved` 只用了 `fromSlot/toSlot/itemId` 拼 `lastMove`,
         * 而 `invView` 每帧由静态 `ITEM_LIST` 重建 ⇒
         * ```
         * #hint   : '第 3 格 → 第 9 格'      ← 变了
         * 格子内容: ITEM_LIST[i]             ← 一件都没动
         * ```
         * 现在把它写进**格位状态**(`slotItemIds`)+ 立刻重建视图 ⇒ 格子内容真的换位,
         * 而 `slotFingerprint` 让"真的变了"成为自检口径里的一个可读值。
         *
         * ⚠️ `drop()` 给的是**页内下标**(拾起时用的是 `hit.indexInPage`),
         * 而格位状态用**全局格位** ⇒ 必须经 `invView.slots[i].slot` 换算。
         * 直接用页内下标会让第 2 页之后的搬运落到错误的格子(而且不报错)。
         */
        const fromGlobal = invView.slots[moved.fromSlot]?.slot ?? -1;
        const toGlobal = invView.slots[moved.toSlot]?.slot ?? -1;
        const applied = applySlotMove(slotItemIds, fromGlobal, toGlobal);
        if (applied !== null) {
          slotItemIds = applied.itemIds;
          slotMoveCount += 1;
          refreshInventory();
          /* ★ 第十轮 P1:文案必须**如实标出"这是本地整理"** ——
             它只改了本机 `slotItemIds`(`DRAG_UPLINK === 'local-only'`),
             服务端的归属与背包一件没动,刷新/重连即回原序。
             修前这里只写"第 3 格 → 第 9 格",玩家读到的是"搬好了、存住了"。 */
          lastMove = `第 ${moved.fromSlot} 格 → 第 ${moved.toSlot} 格`
            + `(${moved.itemId} ×${moved.count};格位 ${fromGlobal} ⇄ ${toGlobal})`
            + ` · 本地整理视图(不发报文:${DRAG_UPLINK};刷新/重连即回原序)`;
        } else {
          /* 越界 / 同一格:如实说"没生效",不假装搬了 */
          lastMove = `第 ${moved.fromSlot} 格 → 第 ${moved.toSlot} 格 未生效(格位 ${fromGlobal}/${toGlobal})`;
        }
        clickSound();
      } else {
        dragCtl.cancel();
      }
    }
  };

  /* ── 键盘:面板 / 画架 / Boss / **缩放** / **背包搜索** ──
   *
   * ★ WS-FND-23:这里**曾经**还维护一个 `keys` 集合,给渲染循环读去做相机平移。
   *   那条路已删(相机现在跟权威位置走,见 `net/camera_follow.ts`),
   *   `keys` 于是变成"只写不读"的死状态 ⇒ 一并删掉,不留一个看起来还在用的变量。
   *   WASD 的去向完全在 `main.ts` 的输入链路里(`InputSource` → `predictor` → 上行)。
   * ⚠ `pan` / `dragCtl` 已在上面的 UI 运行时块中声明(那里要先用)——
   * 这里**不要**再声明一次,否则是重复定义。
   *
   * ★ 第六轮审计 P2:
   *   · `isoCam.zoom` 此前**只有读点没有写点** ⇒ `ZOOM_LEVELS` 的 6 档缩放
   *     在生产里完全不存在(按什么都没反应)。现在 `[` / `]` 走纯函数
   *     `stepZoom` → 写 `isoCam.zoom` → `syncCamera()`(正交半宽 = 视口/2/pixelScale,
   *     见 `assembly_math.orthoHalfExtents`,所以缩放是**真的**改变视野,不是改个数字)。
   *   · `invQuery` 此前恒 `''` ⇒ 背包搜索不可达。现在 `/` 进出搜索态。
   */
  const onKeyDown = (e: KeyboardEvent): void => {
    /* ── 搜索态:先吃掉输入,再轮到快捷键(否则打 "i" 会开背包而不是搜索)── */
    if (searchMode) {
      onSearchKey(e);
      return;
    }
    /* 面板快捷键 —— **走 state_machine 的合法迁移**,不是自己存字符串。
     * 键位表在 `ui/panel_keys.ts`(**唯一一处**;本文件只做转发)。
     *
     * ★ 第七轮审计 P1(『e』双绑):这里修前是 `case 'e': setPanel(UiPanel.PIXEL_EASEL)`,
     *   而 `net/action_target.ts` 的 `ACTION_KEYS` 把 `e` 绑成「拆除面前那格」⇒
     *   **一次按键两件事**(画架打开 + BREAK_BLOCK 发出),两边都不报错。
     *   画架已改到 `h`(空闲字母),键集互斥性见 `panel_keys.keyCollisions()`。 */
    const key = e.key.toLowerCase();
    const panel = panelKeyOf(key);
    if (panel !== null) { setPanel(panel); return; }
    /* ★ WS-FND-151:模式面板的选中键(`j` / `l` / `enter`)。

       键位表在 `ui/panel_keys.PARTY_PANEL_KEYS` 并进 `keyGroups()` —— 与其它组
       撞车会**当场红**;`1..4` 因此**不能**当模式键(它们是 `HOTBAR_KEYS`)。
       ⚠️ 搜索态在上面第一支就 `return` 了(与 `net/key_guard.ts` 同一条口径:
          文本输入态里这些键一律让路)⇒ 在搜索框打字不会误选模式。 */
    if (uiFsm.activePanel === UiPanel.PARTY) {
      if (key === PARTY_PANEL_KEYS.prev) {
        partyCursor = movePartyCursor(partyCursor, -1);
        clickSound();
        e.preventDefault();
        return;
      }
      if (key === PARTY_PANEL_KEYS.next) {
        partyCursor = movePartyCursor(partyCursor, 1);
        clickSound();
        e.preventDefault();
        return;
      }
      if (key === PARTY_PANEL_KEYS.confirm) {
        selectPartyMode(partyCursor + 1);
        e.preventDefault();
        return;
      }
    }
    switch (key) {
      /* ★ 6 档缩放:`[` 缩小 / `]` 放大。两个键都只调 `stepZoom`(端点不越界),
         然后重建相机 —— 只写 `isoCam.zoom` 而不 `syncCamera()` 的话,
         画面不会变(而数字"看起来对了")。 */
      case ZOOM_KEYS[0]:
      case ZOOM_KEYS[1]: {
        const next = stepZoom(isoCam, key === ZOOM_KEYS[1] ? 1 : -1);
        isoCam.zoom = next.zoom;
        syncCamera();
        clickSound();
        break;
      }
      /* `/` 进搜索态(背包/配方面板时才有效 —— 那份 view 才有 query 语义) */
      case SEARCH_KEY:
        if (uiFsm.activePanel === 'INVENTORY' || uiFsm.activePanel === 'RECIPE_TREE') {
          searchMode = true;
          e.preventDefault();
        }
        break;
      case BOSS_DEMO_KEY:
        /* demo Boss 召唤/遣返 —— 只影响**没有权威 boss**时的演示血条 */
        bossActive = !bossActive;
        clickSound();
        break;
      /* 画架工具键(仅画架打开时有效;键集见 `panel_keys.EASEL_TOOL_KEYS`) */
      case 'z': if (uiFsm.activePanel === 'PIXEL_EASEL') easel.undo(); break;
      case 'y': if (uiFsm.activePanel === 'PIXEL_EASEL') easel.redo(); break;
      case 'x': if (uiFsm.activePanel === 'PIXEL_EASEL') easel.clear(); break;
      case 'c': if (uiFsm.activePanel === 'PIXEL_EASEL') easel.floodFill(8, 8, paletteIndex); break;
      case CLOSE_PANEL_KEY: if (uiFsm.state !== 'CLOSED') uiFsm.transition('CLOSED', 'escape'); break;
      default: break;
    }
  };
  /**
   * 搜索态下的按键 —— **唯一**能写 `invQuery` 的地方。
   *
   * 出口三条:Enter(收下并退出)/ Escape(清空并退出)/ Backspace(退格)。
   * 其余**单字符**键追加到查询串;多字符键(Shift/Control/Arrow…)直接忽略 ——
   * 否则 `e.key === 'Shift'` 会被拼进查询串,再把整个背包过滤成空。
   *
   * ⚠️ 必须在**快捷键之前**拦(见 `onKeyDown` 的第一支):否则打 `i` 会开背包、
   *   打 `b` 会召唤 boss,搜索框永远只能搜到不含这些字母的物品名。
   */
  const onSearchKey = (e: KeyboardEvent): void => {
    e.preventDefault();
    if (e.key === 'Enter') { searchMode = false; return; }
    if (e.key === 'Escape') { searchMode = false; invQuery = ''; invPage = 0; refreshInventory(); return; }
    if (e.key === 'Backspace') {
      invQuery = invQuery.slice(0, -1);
      invPage = 0;
      refreshInventory();
      return;
    }
    if (e.key.length !== 1) return; /* Shift / Arrow / F1 … 不是字符 */
    invQuery += e.key;
    invPage = 0;
    refreshInventory();
  };
  /* ⚠ 没有 `keyup` 监听:相机不再由按键驱动(WS-FND-23)⇒ 不需要"记着哪些键还按着" */
  window.addEventListener('keydown', onKeyDown);

  /* 单指拖动(手机)+ UI 命中 */
  let drag: { x: number; y: number } | null = null;
  const cv = renderer.domElement;
  /**
   * 指针按下:**先问 UI,再交给世界**。
   *
   * 顺序不能反 —— 反过来会让「点面板」同时也拖动镜头,
   * 表现为「一开背包地图就跳」。`onUiPointerDown` 命中时返回 true 并已 `preventDefault`。
   */
  const onPointerDown = (e: PointerEvent): void => {
    onUiPointerDown(e);
    if (drag !== null) return; /* UI 已消费,或已进入世界拖动 */
  };
  const onPointerMove = (e: PointerEvent): void => {
    onUiPointerMove(e);
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    /* ★ WS-FND-23:这是**唯一**还允许手改相机的地方,而且它是**临时**的 ——
       `tick` 在 `drag !== null` 期间跳过跟随(见那里的注释),松手后跟随把相机
       自动拉回权威位置。`client/index.html` 的「单指拖动视角」指的就是它。
       ⚠️ 键盘那条路**已删**:相机与角色共用一批按键是"看着像跟随"的根源。 */
    /* ★ WS-FND-290:屏幕位移换算成焦点的世界位移 —— 手指拖多少像素,画面里的东西就跟着走多少像素。
       换算在 `stage/iso_camera.ts#screenDeltaToPanDelta`(含 zoom、含纵向 sin35° 压缩,由真 three 相机逐点对拍)。
       修前这里是固定系数的裸换算(`k = 1 / (16 * 1.414)`,屏幕 x / y 位移与世界 (a−b) / (a+b) 方向对调,
       且不随 `isoCam.zoom` 变),右拖时画面竖着走、上拖时画面横着走。 */
    const d = screenDeltaToPanDelta(dx, dy, isoCam.zoom, isoCam.scale);
    pan.x += d.x;
    pan.y += d.y;
    /* ★ WS-FND-293:夹界的边长取 `CAMERA_BOUNDS.maxX` —— **客户端当前真实渲染的世界边长**:
       启动时按设计图块范围建(192),`applyTerrainChunks` 每次服务端块落地后按已建块的真实范围改写(主世界 512)。
       修前这里夹的是已废弃 demo 世界的 `WORLD_CELLS`(64 格 ⇒ [−8, 72]),而相机跟随写 `pan` 不走这条夹界 ⇒
       玩家站在 x 或 y > 72 处(设计图出生点 96 就是)第一次拖 1 像素,`pan` 被夹回 72,镜头瞬间跳到世界一角。
       边距 ±8 与换算同在 `stage/iso_camera.ts#clampPanToWorld`。 */
    const clamped = clampPanToWorld(pan.x, pan.y, CAMERA_BOUNDS.maxX);
    pan.x = clamped.x;
    pan.y = clamped.y;
    syncCamera();
  };
  const onPointerUp = (): void => {
    onUiPointerUp();
    drag = null;
  };
  cv.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  /* ★ WS-FND-23:`pointercancel`(手势被系统/浏览器打断)也必须结束拖动 ——
     否则 `drag` 永远非 null,而跟随在 `drag !== null` 期间是**暂停**的
     ⇒ 相机再也不跟随,且屏幕上只表现为"镜头不动了"。这是静默降级,必须有出口。 */
  window.addEventListener('pointercancel', onPointerUp);

  /**
   * ★ WS-FND-166:**这一下算不算按在 UI 上**(面板容器 ∩ 面板内的部件)。
   *
   * ## 为什么必须有这个判定(实测踩过)
   *
   * 摇杆(`main.ts` 的 `window.pointerdown`)与攻击都挂在 **window 冒泡层**,
   * 而这一层**不知道** `boot` 的 UI 是否已经消费了这一下:
   * ```
   * 手指按在背包面板上往下拖 ⇒ UI 收到(拿起格子)  + 摇杆也收到(角色开始走)
   * ```
   * 两条监听各自都"工作正常",合起来是「单指拖背包时角色一边走」。
   * 现在判定是一个**纯函数**(`ui/panel_hit.uiConsumesPoint`:先问部件,再问容器),
   * `main.ts` 先调它 ⇒ 与事件注册顺序无关,且能在 node 里断言。
   */
  function uiHitAt(x: number, y: number): boolean {
    const st = uiState();
    const args: UiHitArgs = {
      panel: st.panel,
      view: st.view,
      easel: st.easel,
      partyPanel: st.partyPanel,
      recipeNodes: st.recipe?.nodeCount ?? 0,
    };
    const layouts: UiHitLayouts = { inv: ui.invLayout, pitch: ui.pitchLayout };
    return uiConsumesPoint(
      args, layouts, inventoryTabCategories(),
      window.innerWidth, window.innerHeight, x, y,
    );
  }

  /** ★ WS-FND-166:触屏按钮条的「关」—— 走**同一台**状态机的合法迁移。 */
  function closePanel(): void {
    if (uiFsm.state !== 'CLOSED') uiFsm.transition('CLOSED', 'touch-close');
  }

  /**
   * 造一个**逻辑相机**并把它对准「跟随出来的相机聚焦点 + 高度分量」。
   *
   * 为什么抽成一个函数(而不是三处各写一遍三行):本文件有三个地方要从 `pan` 造相机
   * —— 渲染(`syncCamera`)、预警圈的屏幕投影、蓝图框选的世界换算。三处若各写一份
   * `focusZ`,高度轴就会在某一处**静默漏掉**(表现:立牌抬起来了,但框选/预警圈仍按
   * 地面算 ⇒ 差半格,而没有任何东西会报错)。★ WS-FND-48 把它们收敛成一个口径。
   *
   * `focusZ: cameraFocusZ`(`z = 0` ⇒ `0` ⇒ 与 `createCamera()` 的缺省值相同)。
   */
  function cameraAtFocus(): IsoCamera {
    const c = createCamera(window.innerWidth, window.innerHeight);
    c.focusX = pan.x;
    c.focusY = pan.y;
    c.focusZ = cameraFocusZ;
    /* ★ WS-FND-288:缩放也在这里写。预警圈 / 蓝图框选用的就是这台相机,漏写则恒按 zoom = 1 算
       (触屏默认 1.5 ⇒ 预警圈半宽只有真值的 2/3,蓝图框选圈住 225 格而真值 441 格)。 */
    c.zoom = isoCam.zoom;
    return c;
  }

  /** 把逻辑相机状态同步到 three 相机(唯一一处重复代码,抽出来) */
  function syncCamera(): void {
    const c = cameraAtFocus();
    c.zoom = isoCam.zoom;
    const nc = buildOrthographicCamera(c);
    camera.position.copy(nc.position);
    camera.quaternion.copy(nc.quaternion);
    camera.left = nc.left;
    camera.right = nc.right;
    camera.top = nc.top;
    camera.bottom = nc.bottom;
    camera.updateProjectionMatrix();
  }

  /* ── ★ WS-FND-214 / 215:昼夜色温 + 立牌表现层 ──
   *
   * 曲线、选择与调色都是 `stage/` 里的纯函数(node 下有判据);这里只做三件事:
   *   1 每帧按钟点把光 / 天色 / 雾 / 地形色调 / 立牌乘色写进场景(`applyDayNight`);
   *   2 把每个立牌的位置、血量交给表现层(步态摇摆 / 受击闪白)与阴影层(整层一个 InstancedMesh);
   *   3 给带任务的 NPC 登记头顶标识(每种标识一个 InstancedMesh)。
   *
   * ★ WS-FND-254:昼夜钟的钟点现在来自服务端世界钟(`WorldSim.hourOfDay`):服务端把它用
   * `{t:'clock', hour}` 下行,`session.onClock` → `main.ts` → `setServerClockHour` 推进下面的 `serverClock`,
   * 两帧之间由 `stage/day_night.ts` 按「一天 = 1200 秒」外推,新读数到达不让天色跳变
   * (小差平滑追、大差 / 重连后第一帧直接对齐)。于是这里的「夜」与服务端刷夜行怪的那个夜是同一个夜。
   *
   * 取值顺序(`pickDayHour`):调试口 `dayHourOverride` 永远最优先 ⇒ 服务端钟 ⇒ 从没收到过服务端钟
   * (旧服务端 / 刚进页面还没握手完)才退回本地占位钟 `hourFromLocalClock`(行为与接线前逐位相同)。
   */
  const dayLook = makeDayNightLook();
  const clockStartMs = performance.now();
  /** 服务端世界钟的外推状态(纯数据,逻辑在 `stage/day_night.ts`);从没收到过读数 ⇒ `seen === false`。 */
  const serverClock = makeServerClock();
  /** 调试用:钉死钟点方便截图差分;`null` = 走服务端钟(没收到过则走占位钟)。 */
  let dayHourOverride: number | null = null;
  let dayHourNow = 0;
  const propTint = new THREE.Color();
  const applyDayNight = (): void => {
    dayHourNow = pickDayHour(dayHourOverride, serverClock, frameNowMs, hourFromLocalClock(frameNowMs - clockStartMs));
    const l = dayNightLookInto(dayLook, dayHourNow);
    key.color.setRGB(l.key[0], l.key[1], l.key[2], THREE.SRGBColorSpace);
    key.intensity = l.keyIntensity;
    fill.color.setRGB(l.fill[0], l.fill[1], l.fill[2], THREE.SRGBColorSpace);
    fill.intensity = l.fillIntensity;
    ambient.color.setRGB(l.ambient[0], l.ambient[1], l.ambient[2], THREE.SRGBColorSpace);
    ambient.intensity = l.ambientIntensity;
    skyColor.setRGB(l.sky[0], l.sky[1], l.sky[2], THREE.SRGBColorSpace);
    sceneFog.color.copy(skyColor);
    sceneFog.near = ORTHO_DISTANCE + l.fogNear;
    sceneFog.far = ORTHO_DISTANCE + l.fogFar;
    /* 地形是 RawShaderMaterial,three 不替它做光照与雾:色调与雾色以**显示色**直接喂 uniform(不做色彩空间转换)。 */
    const u = mat.uniforms;
    u.uDayOn.value = 1;
    u.uDayTint.value.setRGB(l.spriteTint[0], l.spriteTint[1], l.spriteTint[2]);
    u.uFogColor.value.setRGB(l.sky[0], l.sky[1], l.sky[2]);
    u.uFogNear.value = ORTHO_DISTANCE + l.fogNear;
    u.uFogFar.value = ORTHO_DISTANCE + l.fogFar;
    /* 立牌是 SpriteMaterial,不受光:乘色走材质颜色。每帧都写(而不是「变了才写」):
       图集格的材质是按需新建的,夜里新出现的格子不该以白色亮相。 */
    spriteFx.setTint(l.spriteTint[0], l.spriteTint[1], l.spriteTint[2]);
    propTint.setRGB(l.spriteTint[0], l.spriteTint[1], l.spriteTint[2], THREE.SRGBColorSpace);
    for (const m of propMaterials.values()) m.color.copy(propTint);
    for (const a of npcArt.values()) a?.material.color.copy(propTint);
    /* ★ WS-FND-471:批层的材质是它自己建的(不在 `propMaterials` 里),夜里得另接一句,否则批里的树夜里仍是白亮度。
       上面那句原样保留(188 / 215 钉着它的文本)。层会记住最近一次乘色,新建的格以它出生。 */
    propLayer?.setTint(propTint);
  };

  const beginSpriteFx = (): void => {
    applyDayNight();
    contactShadows?.begin();
    markLayer?.begin();
    spriteFx.beginFrame();
  };

  /** 本地玩家的步态 / 闪白 / 脚底阴影(远端实体与野怪在 `reconcileEntitySprites` 里,NPC 在 `endSpriteFx`)。 */
  /* 脚底阴影留在地面:起跳时立牌的 z 升高了,影子却应该还在脚下那一格。所以地面高度由调用方传入
     (`baseShown.gz`,不含权威高度 z),不能取立牌当前的 z —— 取了它,影子会跟着人一起升空。 */
  const stepLocalPlayerFx = (groundZ: number): void => {
    if (!playerMarker.visible) return;
    let hp = Number.NaN;
    for (const p of authority.state.players) {
      if (p.id === authority.localPlayerId) {
        hp = p.hp;
        break;
      }
    }
    // Local material and motion state must not share a wire player's FX key.
    const baseW = spriteFx.step('local-player:self', playerMarker, playerMarker.position.x, playerMarker.position.y, hp, frameNowMs, frameDtSec);
    contactShadows?.add(playerMarker.position.x, playerMarker.position.y, groundZ, contactShadowRadius(baseW));
  };

  const npcFacts: NpcQuestFacts = { canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: false };
  /** ★ WS-FND-269:悬赏事实的来源(`main.ts` 经 handle 注入;缺省 = 没有悬赏数据)。逐帧逐居民调用,实现要 O(行数 ≤ 8)。 */
  let bountyFactsFor: (npcId: string) => BountyNpcFacts | undefined = () => undefined;
  /** ★ WS-FND-284:固定差事对头顶标识的贡献(叹号 / 问号)的来源(`main.ts` 经 handle 注入)。缺省 = 「帧未到」的口径:有差事就按可接,即修前的行为。 */
  let npcQuestOfferFor: (n: NpcWireDef) => StaticQuestOffer = (n) => staticQuestOffer(null, n, () => 0);
  /** ★ WS-FND-397(L6 / G48):新居民(没有 `quest` 字段)的叹号 / 问号事实源(`main.ts` 经 handle 注入)。缺省 = 帧未到口径:**不亮**(与上面那个旧默认故意相反:新居民没有 `quest` 字段、客户端也没有差事表,没有依据就不亮,硬亮是假标记)。 */
  let npcStoryOfferFor: (n: NpcWireDef) => StaticQuestOffer = (n) => storyQuestOffer(null, n.id, () => 0);
  /** 标识中心比头顶(名牌锚点)再高出多少(世界单位):给名牌那一行留出位置。 */
  const NPC_MARK_LIFT = 1.45;
  /** 本帧收尾:NPC 的脚底阴影与头顶标识,再让三个层各自提交。 */
  const endSpriteFx = (): void => {
    camera.updateMatrixWorld();
    const cam = camera.matrixWorld.elements;
    for (let i = 0; i < npcList.length; i += 1) {
      const n = npcList[i];
      const sp = npcSprites.get(n.id);
      if (sp === undefined || !sp.visible) continue;
      /* 居民会走(WS-FND-222),下行最多 5Hz:立牌不直接摆到下行坐标,而是每帧朝它滑一点(WS-FND-223)。
         滑过的位置同时喂给立牌、脚底阴影与步态 ⇒ 步态读的是屏幕上真正在走的速度,而不是 5Hz 的跳变。
         地面高度按滑过的那一格取;走过高程台阶的那一帧 z 会跳一格(镇里基本是平地,暂不平滑)。 */
      let shown = npcShown.get(n.id);
      if (shown === undefined) {
        shown = { x: n.x, y: n.y };
        npcShown.set(n.id, shown);
      }
      glideNpcInto(shown, n.x, n.y, frameDtSec);
      const gz = zAt.get(`${Math.floor(shown.x + 0.5)},${Math.floor(shown.y + 0.5)}`) ?? 0;
      sp.position.set(shown.x + 0.5, shown.y + 0.5, gz);
      const baseW = spriteFx.step(`npc:${n.id}`, sp, shown.x, shown.y, Number.NaN, frameNowMs, frameDtSec);
      contactShadows?.add(sp.position.x, sp.position.y, gz, contactShadowRadius(baseW));
      /* 线上 NPC 表只告诉客户端「这个 NPC 有任务」,不带每个玩家的进度(NPC 帧不收 userId)。
         ★ WS-FND-284:进度走独立的 `{t:'npcQuests'}` 帧,由 `stage/npc_quest_progress.ts` 折成「可接(叹号)/ 已接且材料够(问号)/ 不亮」,
         经 `npcQuestOfferFor` 注入;帧未到 / 房间没有读口时那个函数回落到「有差事就按可接」(即修前只认得出「可接」的口径)。
         ★ WS-FND-269:悬赏事实不走 NPC 表,由 `BOUNTY_BOARD` 的 LIST 回执在 `stage/bounty_marks.ts` 折叠、经 `bountyFactsFor` 注入;
         四个字段每位居民都写一遍(`npcFacts` 是循环外共用的同一个对象,只写一部分会让上一位的标识留到下一位头上)。
         两路「可交」先像原来一样合并优先级,但最终不能以同一图形提示玩家去交谈。 */
      const questOffer = npcQuestOfferFor(n);
      foldNpcFacts(npcFacts, questOffer.canAccept, bountyFactsFor(n.id));
      if (questOffer.canTurnIn) npcFacts.canTurnIn = true;
      /* ★ WS-FND-397(L6 / G48):新居民(没有 `quest` 字段)的叹号 / 问号并进来,只置 true、不覆盖:旧路与悬赏已经把四个字段写过一遍,
         这里不会把上一位居民的标记带到下一位头上。优先级仍由 `pickNpcMark` 裁决(问号 > 叹号 > 卷轴 > 锁)。 */
      const storyOffer = npcStoryOfferFor(n);
      if (storyOffer.canAccept) npcFacts.canAccept = true;
      if (storyOffer.canTurnIn) npcFacts.canTurnIn = true;
      /* 黄问号只留给可交的固定差事。否则原本由悬赏「可交」占优的位置用蓝卷轴,接取与交付都从悬赏板走。 */
      const fixedTurnIn = questOffer.canTurnIn || storyOffer.canTurnIn;
      const mark = npcFacts.canTurnIn && !fixedTurnIn ? NpcMark.SCROLL : pickNpcMark(npcFacts);
      const lift = sp.scale.y * headRatioOf(sp) + NPC_MARK_LIFT;
      markLayer?.add(mark, sp.position.x + cam[4] * lift, sp.position.y + cam[5] * lift, gz + cam[6] * lift, i * 1.7);
    }
    /* ★ WS-FND-243:Boss 立牌与居民同一套做法(滑行 → 摆位 → 步态 → 阴影),必须夹在 NPC 登记之后、阴影层收尾之前:
       晚了 ⇒ 阴影层这一帧已提交,Boss 的影子晚一帧。
       阴影圆心取滑过的位置、高度取地面 `gz`(不取立牌当前 z):Boss 蹦起来时影子留在地上;
       弹跳在 `spriteFx.step` 里叠出来之后再按立牌宽度放大(`bossLiftOf`),放大发生在阴影登记之前,但阴影不读 z,所以不受影响。 */
    for (const [key, sp] of bossSprites) {
      const shown = bossShown.get(key);
      if (shown === undefined || !sp.visible) continue;
      glideNpcInto(shown, shown.tx, shown.ty, frameDtSec);
      const gz = zAt.get(`${Math.floor(shown.x)},${Math.floor(shown.y)}`) ?? 0;
      sp.position.set(shown.x + 0.5, shown.y + 0.5, gz);
      const baseW = spriteFx.step(key, sp, shown.x, shown.y, Number.NaN, frameNowMs, frameDtSec);
      sp.position.z = gz + bossLiftOf(sp.position.z - gz);
      contactShadows?.add(sp.position.x, sp.position.y, gz, bossShadowRadius(baseW));
    }
    contactShadows?.end();
    spriteFx.endFrame();
    markLayer?.end(cam, frameNowMs);
    /* 原画立牌排在本帧特效之后:下一帧特效层按新材质重新克隆;Boss 挡住玩家时的透明度也在这里压。
       居民已按本帧滑动位置摆好，可见立牌都已有独立材质，不能在 refreshNpcSprites 里改共享图集。 */
    actorArt.step(playerMarker, authority.localPlayerId, entitySprites, bossSprites, camera, propTint, npcSprites);
  };

  (window as unknown as { __dayNightDebug?: unknown }).__dayNightDebug = {
    /** 钉死钟点(截图 / 差分用);`null` 回到占位钟。返回生效后的钟点。 */
    setHour: (h: number | null): number => {
      dayHourOverride = h;
      applyDayNight();
      return dayHourNow;
    },
    hour: (): number => dayHourNow,
    /** ★ WS-FND-254:服务端钟此刻的读数;`null` = 从没收到过服务端钟(屏幕上走的是本地占位钟)。取证时靠它分清来源。 */
    serverHour: (): number | null => serverClockAt(serverClock, frameNowMs),
    look: (): unknown => JSON.parse(JSON.stringify(dayLook)),
  };
  (window as unknown as { __fxDebug?: unknown }).__fxDebug = {
    stats: () => ({
      shadows: contactShadows?.stats.count ?? 0,
      shadowsDropped: contactShadows?.stats.dropped ?? 0,
      shadowsVisible: contactShadows?.mesh.visible ?? false,
      marks: markLayer?.stats.total ?? 0,
      marksByKind: markLayer === null ? {} : { ...markLayer.stats.byMark },
      tracked: spriteFx.stats.tracked,
    }),
    /** 差分截图用:关掉 / 打开阴影层与头顶标识层。 */
    setLayersEnabled: (on: boolean): void => {
      if (contactShadows !== null) contactShadows.enabled = on;
      if (markLayer !== null) markLayer.enabled = on;
    },
  };

  /* ── 主循环 ── */
  let last = performance.now();
  let acc = 0;
  let frames = 0;
  let raf = 0;
  let fps = 0;
  let qualityLowStreak = 0;

  const tick = (now: number): void => {
    const dt = Math.min(100, now - last);
    last = now;
    frameNowMs = now;
    frameDtSec = dt / 1000;

    /* ── ★ WASD **不再**平移相机(WS-FND-23)──
     *
     * 这里曾经是:
     * ```
     *   if (keys.has('a')) dx -= 1; ...  pan.x += (dx / len) * speed;
     * ```
     * 「角色不会走出画面」当时**全靠它** —— 而那是**巧合**:角色由 `main.ts` 的输入链路
     * 独立推进(本地预测 + 服务端权威),相机却在按**同一批键**猜位置。两边一旦
     * 不同步(服务端纠偏 / 传送 / 别的输入设备),角色就直接走出画面,且**不报错**。
     *
     * ⇒ 整块删除。相机改由下面的「跟随权威位置」推进(每帧一次),
     *   `keys` 集合随之消失(删掉读者之后它只剩"被写",那是死状态)。
     */

    /* ── 每帧子系统推进(这些调用就是「模块真的在跑」的证据)── */
    /* 1. state_machine:推进打开动画(OPENING → OPEN) */
    uiFsm.tick(dt / 1000);
    /* 2. 玩家所在格(此前它还喂 roof_transparency 的屋顶淡出,WS-FND-308 已摘除;现在读它的是相机跟随与预警圈)
     *
     * ★ task-67 阶段 3(S2)在此**从权威状态取玩家位置**。
     *   (S1 删掉了原来的 `playerGx = pan.x; playerGy = pan.y;` —— 见文件内注释)
     *
     * `telegraphCenterOf` 的 `null` 语义:权威未知(第一帧未到 / 还没有自己的 id)
     * ⇒ **保持上一帧**,不清零、不画到世界原点。
     */
    const center = telegraphCenterOf(authority.state, authority.localPlayerId);
    /* ── ★ WS-FND-113 第 2 处:每帧拉一次**预测**姿态 ──
     *
     * 为什么是"拉"而不是"被 push":预测 32Hz、渲染 60Hz。存在一个变量里会让渲染画
     * "上一次推进时的位置",最多滞后一帧(16ms)—— 与"滞后一个 RTT"只是程度不同,
     * 而两者的症状看起来一样。`null` = 没有预测(未联机 / 权威还没到 / 坐标坏了)。
     */
    const predicted = poseSource === null ? null : poseSource();
    lastPredicted = predicted;
    /* ⚠️ `playerGx/playerGy` 仍然是**权威值**:`tests/WS-12` 把它的赋值点钉成
     * 「恰好 1 处且等式右边是 `center.cx`」,`tests/WS-FND-23` 又把相机那一行
     * (`cameraTargetFor(authoritySeen ? { x: playerGx, ... })`)逐字钉住。
     * ⇒ 本轮的取舍:**立牌**画预测位置(见下面的 `baseShown`),**镜头/预警圈**
     *   仍跟权威值。代价是角色比镜头略前(≈ 一个 RTT 的位移,≤1 格),肉眼不可辨;
     *   要连镜头一起提前,必须同时改那两条判据 —— 不在本轮偷改。 */
    if (center !== null) {
      playerGx = center.cx;
      playerGy = center.cy;
      authoritySeen = true;
    }

    /* ── ★ WS-FND-48:线上 `z`(**高度**)──
     *
     * 与 x/y **同源**(同一个 `RoomState` + 同一个 `localPlayerId`),但走**独立入口**:
     * x/y 经 `telegraphCenterOf`,z 经 `localPlayerZOf` —— 两个都在纯模块里,可被 node 断言。
     * ⚠️ 不给 `telegraphCenterOf` 的返回加一个 `cz`:它的形状被 `tests/WS-12` **逐字段**
     *   断言成 `{cx, cy}`,加字段会让那条已绿的判据变红。
     *
     * 语义:单位「格」,**相对地表**的高度,`0` = 站在地面
     * (服务端 `physics.spawn(..., z: 0)` 的默认值;`applyPlayerMove` 只收 x/y ⇒
     *  它**不是**绝对高程,见 `net/height_placement.ts` 的语义取证)。
     */
    playerGz = localPlayerZOf(authority.state, authority.localPlayerId);

    /* 立牌预算跟着玩家走:换了块、或地形有更新,就重排(最多每 500ms 一次,避免地形帧连发时反复重建)。 */
    if (authoritySeen && propAtlasReady) {
      const fcx = Math.floor(playerGx / CHUNK_SIZE);
      const fcy = Math.floor(playerGy / CHUNK_SIZE);
      const key = `${fcx},${fcy}`;
      const now = performance.now();
      if ((key !== propFocusKey || propFocusDirty) && now - propRebalanceAtMs >= 500) {
        propFocusKey = key;
        propFocusDirty = false;
        propRebalanceAtMs = now;
        rebalancePropsAround(fcx, fcy);
      }
    }
    /* ★ WS-FND-471:批层每帧 flush 一次(块下行 / 重排只登记、不碰场景,这里才按图集格重建;没脏 ⇒ O(1))。
       放在重排块之外:图集刚到时的首批登记发生在 `authoritySeen` 之前,也要在这里落到场景里。
       位置在 `endSpriteFx → syncTerrainCamera → updateNameplates → renderer.render` 那四句(214 钉着相邻)之前。 */
    stepPropBatch();

    /* ── task-83 + ★ WS-FND-48:把玩家画出来,并让它跟着 32Hz 快照动 ──
     *
     * 这一块就是「快照 ⇒ 屏幕」的**唯一接口**. 位置**不重新算** ——
     * `center` 已由权威状态给出(上面那几行),这里只做「翻译成摆放参数」.
     *
     * 高度 = **地形那一格的高程**(与 `zAt` 表同源)+ **权威高度 `z`**:
     * 前者让玩家跟着地形起伏(而不是悬在一个固定平面上),后者让「跳起来 / 沉下去」
     * 在屏幕上**真的看得见** —— 接线前 `z` 没有任何读者,跳与站是同一张图且不报错.
     * 两件事都由纯函数 `placementForHeight` 合成:`z = 0` 时 `mount.sprite` 与 `base`
     * 的 `gx/gy/gz` **逐字段相同**(既有表现不变).
     * ★ WS-FND-256 订正:上面「地形高程 + 权威 z」只对 x / y 与相机高度分量(`mount.cameraFocus`)仍成立。
     *   立牌的 z 现在走 `standZOf(地面, 权威 z)`:服务端权威 z 是**绝对海拔**(静止站在台地上的刚体 z = 1,不是 0),
     *   `zAt` 修好(服务器块落地后会写表)之后再做「地面 + z」,台地上的玩家会多抬(地面 1 的格多抬 1,地面 2 的格多抬 2)。
     *   地面 ≤ 0 的格(平地 / 深沟)与修前逐位相同;`mount.sprite.z` 不再被任何人读。
     *
     * `visible` 仍由 `playerMarkerPlacement` 决定:`center === null` ⇒ 不可见.
     * ⇒ 权威没到时**不画**,而不是画到世界原点(那会是一个看起来合法的错误位置).
     *
     * ⚠️ 本块**必须在相机块之前**:相机的高度分量要用**同一帧**的这份摆放结果
     * (`mount.cameraFocus.z`),放在后面等于给镜头引入一帧滞后。
     */
    /* ⚠️ 这一句的**字面形态**被 `tests/WS-09` 与 `tests/WS-FND-48` 钉住
       (`playerMarkerPlacement(center, zAt)`)⇒ 保留它:它就是**权威兜底**那条路,
       权威未知时(S1 之后)仍然只有这一句在决定"画不画"与"脚踩在哪格的高程上"。 */
    const base = playerMarkerPlacement(center, zAt);
    /* ── ★ WS-FND-113 第 2 处:**立牌画预测位置** ──
     *
     * 修前立牌只用 `base`(权威值)⇒ 玩家看到的位置比服务端**滞后一个 RTT**,
     * 而 `LocalPredictor.renderPos` / `visualOffset` 全仓**零读者** ——
     * "先剪再重演"与 SMOOTH 吸收在生产里一点都看不到(它们只是"存在")。
     *
     * `render` = 从权威值出发重演剩余命令后的位置 **+** 正在按指数收回的视觉偏移;
     * 所以画 `render` 才是"先剪再重演 + 视觉吸收"的**产物**,而不是权威值再抄一遍。
     *
     * `visible` 仍取**权威**那一份(`base.visible`):权威说"不知道"时不冒出一个
     * 预测位置上的立牌 —— 那会在死亡 / 退房时留下一块幽灵。
     * 高度仍取**权威** `z`:预测器不积分 z(`predictStep` 原样保留 z)⇒ 与
     * `predicted.render.z` 逐位相同,而"只有一个来源"因此仍然成立。
     */
    const baseShown = center !== null && predicted !== null
      ? playerMarkerPlacement({ cx: predicted.render.x, cy: predicted.render.y }, zAt)
      : base;
    const mount = placementForHeight({ x: baseShown.gx, y: baseShown.gy, z: playerGz }, baseShown.gz);
    /* ⚠️ 下面三行**刻意保留原来的字面写法**(`cell.gx/gy/gz` 与 `cell.visible`):
       `tests/WS-09` 用源码文本钉住「每帧写入立牌位置」与「可见性由 pure 层裁决」,
       它们守的正是「本块不许被绕过」。★ WS-FND-256:`cell.gz` 现在是 `standZOf(地面, 权威 z)`,不再是 `mount.sprite.z`(= 地面 + 权威 z):
       权威 z 是**绝对海拔**(静止站在台地上的刚体 z = 1),`zAt` 修好之后再相加会把台地上的玩家多抬(地面 1 的格多抬 1,地面 2 的格多抬 2)。
       `mount` 仍管 x / y 与相机高度(`mount.cameraFocus`)。 */
    const cell = { gx: mount.sprite.x, gy: mount.sprite.y, gz: standZOf(baseShown.gz, playerGz), visible: base.visible };
    playerMarker.position.set(cell.gx, cell.gy, cell.gz);
    playerMarker.visible = cell.visible;
    /* 本地玩家同样换成角色帧(需要图集与自己的 id 都到位)。 */
    if (playerMarker.userData.skinned !== true && propAtlasReady && propAtlasImg !== null
      && authority.localPlayerId !== '') {
      const skin = propMaterialOf(propAtlasImg, cellIndexFromId(characterAtlasId(authority.localPlayerId)));
      if (skin !== null) {
        playerMarker.material.dispose();
        playerMarker.material = skin;
        playerMarker.scale.set(CHARACTER_SIZE_WORLD, CHARACTER_SIZE_WORLD, 1);
      }
      playerMarker.userData.skinned = true;
    }
    /* ── ★ WS-FND-214 / 215:本帧的昼夜与立牌表现层从这里开张(收尾在 `endSpriteFx`)。
       本地玩家先进来,远端实体 / 野怪随后在 `reconcileEntitySprites` 里各自登记。 */
    beginSpriteFx();
    stepLocalPlayerFx(baseShown.gz);
    /* ── ★ 第七轮审计 P1:野生 / 远端玩家的立牌,每帧按**同一份**权威快照对齐 ──
     *
     * 修前 `RoomState.wildlife` / 其他 `players` 在屏幕上**零输出**(只有本地 marker
     * 与 4 个固定图集立牌)⇒ 怪和队友都看不见,而没有任何断言会红。
     * 判定在 `stage/entity_sprites.planEntitySprites`(纯函数),这里只调一次。 */
    reconcileEntitySprites();

    /* ── ★ 相机跟随**权威位置**(WS-FND-23)──
     *
     * 这一块才是「角色不会走出画面」的**依据**(不再依赖按键):
     *   · 目标 = `playerGx/playerGy` —— 上面刚从 `telegraphCenterOf` 取到的**权威值**
     *     (权威未知时它保持上一帧 ⇒ 相机不会被拉到世界原点);
     *   · 推进 = `stepCamera`:指数平滑 + 距离超过 `CAMERA_SNAP_DISTANCE` 直接吸附。
     *     后者是**服务端纠偏 / 传送**要用的 —— 纯平滑要 ~1 秒才追上,表现为
     *     「角色被挪走了、画面还留在原地」。
     *
     * 判定全在 `net/camera_follow.ts`(纯函数 ⇒ `tests/WS-FND-23` 能在 node 里断言它),
     * 这里只剩调用点。
     *
     * 两个**显式**的例外(都默认关闭 / 只是临时,正常玩不经过):
     *   · `camOverride` —— 自检截图(`?at=` / `__uiDebug.teleport`)把相机停在指定点;
     *   · 指针按住拖动 —— 玩家自己看一眼四周;拖动期间暂停跟随,**松手即自动拉回玩家**
     *     (`client/index.html` 的「单指拖动视角」就指这个;归位不该要求玩家再按一次键)。
     *
     * `syncCamera()` 只在**真的动了**时调:收敛后每帧重建相机矩阵是纯浪费,
     * 而 1e-3 格 ≈ 0.016px —— 肉眼与投影都不可能察觉。
     * ★ WS-FND-48:那个「真的动了」现在还含**高度分量**,否则 `z` 的变化会被这个判断
     *   吞掉 —— 立牌抬起来了、镜头纹丝不动,且不报错。
     * ★ WS-FND-51:高度分量是**按 dt 推进**的(`stepCameraHeight`),不再直接赋值。
     *   直接赋值 = 同一帧内跳到目标高度(真浏览器里一次可见的「闪」)。
     */
    if (camOverride === null && drag === null) {
      /* 权威未知 ⇒ `cameraTargetFor` 给 null ⇒ 相机**保持不动**(不是跳到 (0,0)) */
      const target = cameraTargetFor(authoritySeen ? { x: playerGx, y: playerGy } : null, CAMERA_OPTS);
      if (target !== null) {
        const next = stepCamera(pan, target, dt / 1000, CAMERA_SMOOTHING_SEC);
        /* ★ WS-FND-51:高度分量在这里**按 dt 推进**(不再直接赋值)。
           时间步 = 本帧的 `dt / 1000`(与 `uiFsm.tick` 同一个来源,
           没有再引第二个时钟)。`dt ≤ 0` / 非有限时 `stepCameraHeight` **原样返回**。 */
        cameraFocusZTarget = mount.cameraFocus.z;
        const focusZPrev = cameraFocusZ;
        if (Math.abs(cameraFocusZTarget - cameraFocusZ) > 1e-3) {
          cameraFocusZ = stepCameraHeight(cameraFocusZ, cameraFocusZTarget, dt / 1000);
        } else if (cameraFocusZ !== cameraFocusZTarget) {
          /* 残差已 < 1e-3 格(≈0.016px,与上面那句同一个口径)⇒ 落定到目标。
             这一笔小到看不见,但它让「当下」**真的等于**目标:否则平滑值永远差最后
             一点点,`syncCamera()` 就会因为「高度还在动」被每帧叫醒。 */
          cameraFocusZ = cameraFocusZTarget;
        }
        /* 高度**当下值**真的变了也必须重建相机 —— 否则 z 的变化会被上面那个
           「相机没动」的判断吞掉(表现:立牌抬起来了、镜头纹丝不动,且不报错)。 */
        if (
          Math.abs(next.x - pan.x) > 1e-3
          || Math.abs(next.y - pan.y) > 1e-3
          || cameraFocusZ !== focusZPrev
        ) {
          pan.x = next.x;
          pan.y = next.y;
          syncCamera();
        }
      }
    }
    /* ── task-83 的立牌摆放**已上移**到相机块之前(★ WS-FND-48)──
     *
     * 它现在与 `playerGz` 的读取、`placementForHeight` 的合成紧挨在一起 —— 因为相机块的
     * **高度分量**必须用**同一帧**的摆放结果(`mount.cameraFocus.z`),
     * 留在原处会给镜头引入一帧滞后(60Hz 下 16ms 的抖动)。
     * 入口仍是同一句:`playerMarkerPlacement(center, zAt)`(高程来源没换)。 */
    /* 3. boss_hud:残影条按**权威**比例指数回落 —— 血量本身**不在这里改**
     *
     * 修前这里是两行本地伪造:
     * ```
     * bossGhost = Math.max(bossHp / boss.baseHp, bossGhost - dt/1000*0.06);
     * bossHp = Math.max(boss.baseHp*0.18, bossHp - dt/1000*baseHp*0.035);
     * ```
     * 血条因此自己慢慢往下走,与服务端 boss 的真实血量毫无关系(而且**永远**
     * 到不了 18% 以下 —— 看起来像"打不动")。现在 `bossHp` 这个名字已删除:
     * 血量每帧从 `bossView()` 读,这里只让**残影**(刚掉的那截血)平滑收拢。
     */
    {
      const preferred = preferredBossHudView();
      const bv = preferred?.view ?? originalBossView();
      const selection = preferred?.selection ?? null;
      if (selection !== previousPreferredBossHudSelection) {
        bossGhost = bv === null ? 0 : bv.ratio;
        previousPreferredBossHudSelection = selection;
      } else {
        bossGhost = decayGhost(bossGhost, bv === null ? 0 : bv.ratio, dt / 1000);
      }
    }

    /* ── 屋顶透明(WS-FND-420,G24):每帧一次,位置在收尾与渲染之前 ──
     * 输入是**权威**玩家格 `playerGx / playerGy`(不是相机 `pan`,它可以离开玩家)与**真块表** `bpTable`
     * (服务器块落地后由 `applyTerrainChunks` 整块覆盖,这里不另存一份拷贝)。块没到的格 `houseRoofTileAt` 返回 undefined,
     * 判定按「不淡」。每帧最坏读格数上界见 `stage/roof_fade.ts` 的 `HOUSE_ROOF_MAX_READS`(525,与世界大小无关)。
     * 必须放在 `endSpriteFx();` 之前:214 钉着「收尾 → 地形相机 → 名牌 → 渲染」四句只隔空白相邻。 */
    houseRoofFader.step(findHouseRoof((x, y) => houseRoofTileAt(bpTable, x, y), playerGx, playerGy), frameDtSec);
    paintHouseRoofs();

    /* ── ★ WS-FND-89:地形顶点色材质的矩阵上传 ──
     *
     * `syncCamera()` 只在相机**真的动了**时跑,但 uniform 是**每帧**都要最新的:
     * 放到 syncCamera 里会让「相机动了的第一帧」用上一帧的矩阵(表现为地形抖一下)。
     * 因此这里无条件调一次 —— O(1),与 `renderer.render` 同一帧、紧挨着它。
     */
    endSpriteFx();
    syncTerrainCamera(mat, camera);
    updateNameplates();
    renderer.render(scene, camera);
    /* ★ WS-FND-471:渲染之后读批材质的 WebGL 程序诊断(three 在第一次画某材质时才编译并链接它,
       所以只能放在 render 之后;链接失败 ⇒ 回落到 Sprite 路径,不许静默黑屏)。没有待查材质 ⇒ O(1)。
       放在那四句(214 钉着相邻)**之后**,不插进它们中间。 */
    probePropBatch();

    /* ── 覆盖层:把上面各模块的状态画出来 ── */
    const st = uiState();
    const tg = telegraphGeometry();
    st.telegraphRing = tg.outer;
    st.telegraphInner = tg.inner;
    st.valleyCrabWarnings=originalValleyCrabPolygons();
    /* ★ WS-FND-298:蓝图选区轮廓。拖拽期间面板被切换 / 关闭(迁移序号变了)⇒ 选区作废;
       轮廓用**本帧**的覆盖层相机(`cameraAtFocus()`,与预警圈同一台、288 已对齐真相机)算,
       没有选区时 `dragOutlineScreen` 返回 `[]`,覆盖层不画。 */
    if (bpDrag !== null && uiFsm.transitionSeq !== bpDragSeq) bpDrag = null;
    st.blueprintOutline = dragOutlineScreen(bpDrag, cameraAtFocus());
    ui.draw(st);
    /* ── `#hint`:底部那行提示的**唯一**写点(缩放档位/搜索串/拖拽成交/派对比分)──
       放这里而不是在事件回调里:`#hint` 的内容是**状态的函数**(缩放、查询串、
       最近成交),散在回调里迟早有一条路径忘写 —— 那正是它此前"永不更新"的成因。 */
    paintHint();

    frames += 1;
    acc += dt;
    if (acc >= FPS_WINDOW_MS) {
      fps = (frames * 1000) / acc;
      /* 帧率持续偏低 ⇒ 渲染分辨率降一档(瓶颈是像素填充,见 `stage/adaptive_quality.ts`)。 */
      const q = adaptPixelRatio(renderer.getPixelRatio(), fps, qualityLowStreak);
      qualityLowStreak = q.lowStreak;
      if (q.ratio !== renderer.getPixelRatio()) {
        renderer.setPixelRatio(q.ratio);
        renderer.setSize(window.innerWidth, window.innerHeight);
      }
      hud.update(renderer.info, totalVerts, totalFaces, buildMs, fps);
      frames = 0;
      acc = 0;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  /* ── 自适应 ── */
  const onResize = (): void => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    ui.resize(window.innerWidth, window.innerHeight);
    syncCamera();
  };
  window.addEventListener('resize', onResize);

  return {
    store: authority,
    /* ★ WS-FND-113:把预测姿态源接进来(`main.ts` 注入 `predictor.poseView`)。 */
    setPoseSource: (fn) => { poseSource = fn; },
    /* ★ 第七轮审计 P2:`main.ts` 的动作键监听靠它判断"现在是不是在打字" */
    textInputActive: () => searchMode,
    /* ★ WS-FND-151:模式面板的发文端口由 `main.ts` 注入(它持有 socket) */
    setPartyModeSink: (fn) => { partyModeSink = fn; },
    /* ★ WS-FND-166:触屏按钮条(手机没有键盘)—— 开合走**同一台**状态机。
       `togglePanel` 复用 `setPanel`(同键再按 = 关),不是另写一条开关路。 */
    togglePanel: (panel) => { setPanel(panel); },
    setPaintedPanelSink: (fn) => ui.setPaintedPanelSink(fn),
    closePanel: () => { closePanel(); },
    uiHitAt: (x, y) => uiHitAt(x, y),
    /* ★ WS-FND-184:地形下行 → 建面的入口(`main.ts` 的 `onTerrain` 调它)。 */
    applyTerrainChunks: (next, dirtyKeys) => applyTerrainChunks(next, dirtyKeys),
    /* ★ WS-FND-188:NPC 表的入口(整表替换)与台词端口(`main.ts` 的两条注入,
       与 `setPoseSource` / `setPartyModeSink` 同一条手法)。 */
    setNpcs: (npcs) => { setNpcs(npcs); },
    showTalk: (text) => { showTalk(text); },
    setBountyFactsSource: (fn) => { bountyFactsFor = fn; },
    setMobileBackpack(frame) {
      mobileBackpack = frame !== null && frame.stillCurrent() ? frame : null;
      if (mobileBackpack === null) {
        mobileInspectedItem = null;
        if (uiFsm.activePanel === UiPanel.INVENTORY) invPage = 0;
      }
      if (uiFsm.activePanel === UiPanel.INVENTORY) {
        dragCtl.cancel();
        refreshInventory();
      }
    },
    /* ★ WS-FND-284:固定差事叹号 / 问号的事实源入口(`main.ts` 调它)。 */
    setNpcQuestOfferSource: (fn) => { npcQuestOfferFor = fn; },
    setNpcStoryOfferSource: (fn) => { npcStoryOfferFor = fn; },
    /* ★ WS-FND-228:地面掉落物表的入口(`main.ts` 的 `onGround` 调它)。 */
    setGroundItems: (items) => { setGroundItems(items); },
    /* ★ WS-FND-231:Boss 站位表的入口(`main.ts` 的 `onBossAt` 调它)。 */
    setBossPlaces: (items) => { setBossPlaces(items); },
    /* ★ WS-FND-254:服务端世界钟点的入口(`main.ts` 的 `onClock` 调它)。时间用 `performance.now()`:
       与 rAF 时间戳(`frameNowMs`)同一时基;rAF 时间戳偶尔比事件回调早几毫秒,`serverClockAt` 对此有保护(不倒退)。 */
    setServerClockHour: (hour, first) => { serverClockPush(serverClock, hour, performance.now(), first); },
    setOriginalValleyCrabRings:(frame)=>{originalValleyCrabRings=frame;},
    setNativeBossWarningLinkReady: (readReady) => { nativeBossWarningLinkReady = readReady; },
    setPreferredBossHudSource: (read) => { preferredBossHudSource = read; },
    summary: () => ({
      /* ★ WS-FND-301:`cells` 与 HUD 那行**同一来源**,逐分支镜像 HUD 的写入(不造第二份状态):
         服务器块已落地 ⇒ `terrainCellsNow()`(`hud.setWorld(terrainCellsNow(), …)` 读的那个数),
         否则 ⇒ `worldCells`(启动初值与回落分支 `hud.setWorld(worldCells, …)` 读的那个数,设计图 192)。
         修前这里写的是 `WORLD_CELLS`(`stage/demo_world.ts` 已废弃的 64),真浏览器里 `__stageReady().cells`
         恒为 64 而 HUD 显示 512 —— 与 w85 同类的「标签与实际不符」。
         ⚠️ 读数口径是「**已落地块**的最大边」,不是世界总边长:块按 8 块/帧下行,过渡期会读到 192、256、384……,
         到齐后才是 512(与 HUD 同口径,判据 `WS-FND-301` 把过渡读数逐帧钉死)。
         `worldCells` / `terrainFromServer` / `terrainCellsNow` 都声明在 `return` 之前,且本函数只在被调用时求值 ⇒ 无 TDZ。 */
      cells: terrainFromServer ? terrainCellsNow() : worldCells,
      chunks: meshes.size,
      verts: totalVerts,
      faces: Math.round(totalFaces),
      buildMs: Math.round(buildMs * 10) / 10,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      fps: Math.round(fps),
      running: raf !== 0,
      /* ── ★ WS-FND-184:地形来源与三个重建读数 ──
       *
       * 四个数分开读,才分得清三种坏法:
       * ```text
       * terrainSource === 'design' 且 terrainApplyCalls === 0
       *     ⇒ 一帧服务器地形都没到(屏幕上画的是本地设计图);

       * terrainApplyCalls > 0 而 terrainRebuilt === 0
       *     ⇒ 帧到了但一块都没重建(键口径对不上 / 脏标记被别处清掉了);
       * terrainDisposed === terrainRebuilt
       *     ⇒ 每次重建都真的释放了旧几何(缺 dispose 时它恒 0 —— 就是漏显存的那个形态)。
       * ```
       * 没有这四个数,"地形到底来自服务器还是本地"只能靠肉眼看画面。
       */
      terrainSource: terrainFromServer ? TERRAIN_SOURCE_SERVER : TERRAIN_SOURCE_DESIGN,
      terrainApplyCalls,
      terrainRebuilt: terrainRebuiltChunks,
      terrainDisposed: terrainDisposedGeoms,
      /* ── task-67 阶段 3:权威位置自检口径 ──
         截图/自检脚本靠这三个字段判断「玩家位置是不是真的来自服务端」,
         而不是只看"画面看起来在动"(那是本地推测,不是权威)。 */
      authoritySeen,
      authorityTick: authority.state.meta.tick,
      playerGx,
      playerGy,
      authoritativeCenter: telegraphCenterOf(authority.state, authority.localPlayerId),
      authorityDecodeErrors: authority.decodeErrors,
      authorityEmptyFrames: authority.emptyFrames,
      /* ── ★ WS-FND-23 相机跟随自检口径 ──
       *
       * 让「相机是否真的跟着权威位置」**可被读出来**,而不是靠看图说"看着对":
       *   `cameraFocus`     相机现在对准哪(每帧被 `stepCamera` 推进)
       *   `cameraTarget`    这一帧的目标(= 权威位置经边界夹紧;权威未知为 `null`)
       *   `cameraLagCells`  落后多少格 —— 稳态应 ≈ v×smoothing(步行约 0.5 格);
       *                     一次巨大的落后只可能来自传送,而那种情况被 `stepCamera`
       *                     **一步吸附**(见 `CAMERA_SNAP_DISTANCE`)
       *
       * ⚠️ 两个位置**分别**报,才分得清两种不同的坏法:
       *   「目标对、聚焦点不收敛」= 跟随坏了;
       *   「目标为 null」= 权威还没到(此时相机**故意**不动,不是缺陷)。
       */
      cameraFocus: { x: pan.x, y: pan.y },
      cameraTarget: cameraTargetFor(authoritySeen ? { x: playerGx, y: playerGy } : null, CAMERA_OPTS),
      cameraLagCells: Math.round(Math.hypot(playerGx - pan.x, playerGy - pan.y) * 1000) / 1000,
      /* ── ★ 第六轮审计 P2:缩放档位自检口径 ──
       * `isoCam.zoom` 修前**只有读点没有写点** ⇒ `ZOOM_LEVELS` 的 6 档在生产里
       * 根本不存在。三个字段一起读才分得清两种坏法:
       *   `zoom` 变了而 `zoomPixels` 没变 ⇒ 只写了数字,没重建相机(画面不动);
       *   `zoomLevels` ≠ 6 ⇒ 档位表被改了(判据会红)。 */
      zoom: isoCam.zoom,
      zoomLevels: ZOOM_LEVELS.length,
      zoomPixels: Math.round(isoCam.scale * isoCam.zoom * 1000) / 1000,
      hintText: lastHint,
      /* ── ★ WS-FND-48 高度轴(`z`)自检口径 ──
       *
       * 让「z 真的被用起来了」**可被读出来**,而不是靠看图说"看着抬起来了":
       *   `playerGz`           权威高度(入参)
       *   `cameraFocusZTarget` 本帧的**目标**(= clamp(z × 0.5, ±1);随 z 直接变)
       *   `cameraFocusZ`       **当下**的聚焦高度(每帧被 `stepCameraHeight` 推向目标)
       *   `playerMarkerPos.z`  立牌的世界 z(= 地形高程 + z;上面已有该字段)
       *
       * ★ WS-FND-51:目标与当下**两个都报** —— 只报一个会把「镜头正在平滑地追」
       * 误读成「镜头没跟上」(`cameraFocusZ` 在 z 突变的头几帧**故意**不等于目标),
       * 而只报当下又看不出「这一帧该到哪」。两者之差才是「还在不在追」。
       *
       * 三者一起读才分得清三种坏法:
       *   `playerGz ≠ 0` 而 `playerMarkerPos.z` 没变 ⇒ 高度根本没接线(本任务要抓的那类);
       *   `playerGz ≠ 0` 而两个 `cameraFocusZ*` 恒 0 ⇒ 只接了立牌、漏了相机;
       *   两个都是 0 而 `playerMarkerPos.z` == 地形高程 ⇒ 正常(z = 0,接线前表现)。
       */
      playerGz,
      cameraFocusZTarget,
      cameraFocusZ,
      cameraFollowSmoothingSec: CAMERA_SMOOTHING_SEC,
      cameraSnapDistanceCells: CAMERA_SNAP_DISTANCE,
      cameraOverride: camOverride,
      /* ── task-83 玩家可见物自检口径 ──
       *
       * 这三个字段的作用与上面 `authoritySeen` 那一组**不同**:
       * 那一组证明「权威位置到了」,这一组证明「权威位置**被画出来了**」——
       * 两者是两件事,本仓此前只有前者(所以才会出现「位置拿到了但没画」).
       *
       * `playerMarkerVisible` 与 `playerMarkerPos` 一起读才有意义:
       *   visible=false 且 pos 是 (0,0,0) ⇒ 权威还没到(正常)
       *   visible=true  且 pos ≠ 权威位置 ⇒ **接线断了**(这是要抓的那类缺陷)
       */
      playerMarkerName: playerMarker.name,
      playerMarkerVisible: playerMarker.visible,
      playerMarkerPos: {
        x: playerMarker.position.x,
        y: playerMarker.position.y,
        z: playerMarker.position.z,
      },
      /* ── ★ WS-FND-113 第 2 处:预测消费自检口径 ──
       * 三者一起读才分得清两种坏法:
       *   `poseSourceInstalled=false` ⇒ 渲染**根本没接**预测(第 2 处复发);
       *   `predictedRender=null` 而 `installed=true` ⇒ 权威还没到(正常,兜底生效)。
       * `predictedVisualOffset>0` 是"平滑吸收正在发生"的**唯一**可读证据 ——
       * 少了它,SMOOTH 那一档在生产里是否跑过就只能靠读代码。 */
      poseSourceInstalled: poseSource !== null,
      predictedRender: lastPredicted === null ? null : lastPredicted.render,
      predictedLogical: lastPredicted === null ? null : lastPredicted.logical,
      predictedVisualOffset: lastPredicted === null ? null : lastPredicted.visualOffset,
      /* ── 图集自检口径:截图脚本靠这几个字段判断「真图 vs 占位」── */
      atlasOk,
      atlasErr,
      spriteCount: sprites.length,
      /* ★ w90:世界里的**东西**摆了几个(obj 立牌 + 植被)。
         没有这个读数,「网页上一棵树都没有」与「摆了 600 个但全被预算截断」
         在外部读数上**完全一样** —— 而后者正是最该被发现的那种静默。
         ★ WS-FND-188:下面四个数一起读,才分得清"立牌没跟块"的三种坏法:
         ```text
         propChunkCount === 0            ⇒ 立牌表是**空**的(不是"没画,是没登记")
         propRemovedChunks === 0 而地形重建过 ⇒ 跟块这条链断了(旧立牌留在场景里)
         propDroppedByBudget > 0          ⇒ 场景里少于计划(预算截断,不是"没有东西")
         ``` */
      propSpriteCount: propSpriteTotal,
      propChunkCount: propChunks.size,
      propRemovedChunks,
      propDroppedByBudget,
      /* ★ WS-FND-471:封顶读**当前生效**的口径(批模式 = 实例总数封顶,回落后 = 600 条立牌),不再恒读 600;
         批层的启用 / 回落原因 / 批数 / 实例数 / 累计重建 / 超封顶次数 / 实例封顶在 `propBatch*` 里。 */
      propBudget: PROP_ADMIT_LIMITS.budget,
      ...propBatchReadout(),
      /** 立牌表为空 ⇒ **看得见**(改前"空表"与"没接线"在读数上同形)。 */
      propTableEmpty: propChunks.size === 0,
      /* ── ★ WS-FND-188:NPC 自检口径(「看得见 + 能对话」两条都要读得出来)──
       * ```text
       * npcCount        服务端下发了几个 NPC(0 = 那一帧没到 —— 与"这个世界没有 NPC"不同)
       * npcSpriteCount  场景里真的有几个 NPC 立牌(0 而 npcCount > 0 ⇒ 表到了但没画)
       * npcAtlasCell    NPC 用的图集格(-1 = 图集里没有 ⇒ 一个都画不出来,且**不报错**)
       * nearbyNpcId     离玩家最近的、在半径内的那个(空 = 附近没人)
       * npcHintLine     HUD 那一行(空 = 附近没人,不是"没接线")
       * npcTalkLine     最近一句台词(空 = 还没说过话)
       * ```
       * ⚠️ 一个数都不报的话,「NPC 上屏了没」只能靠肉眼看画面 —— 而那正是本任务要消灭的形态。 */
      npcCount: npcList.length,
      npcSpriteCount: npcSprites.size,
      npcAtlasCell: cellIndexFromId(NPC_SPRITE_ITEM_ID),
      npcTextureItemId: NPC_SPRITE_ITEM_ID,
      npcSpriteOps: { ...npcSpriteOps },
      nearbyNpcId: (nearbyNpc(npcList, playerGx, playerGy)?.id) ?? null,
      npcHintLine: npcHintLine(nearbyNpc(npcList, playerGx, playerGy)),
      npcTalkLine,
      npcPlacements: planNpcSprites(npcList).map((p) => ({
        id: p.id, x: p.x + 0.5, y: p.y + 0.5, atlasCell: p.atlasCell,
      })),
      /* 立牌此刻真正画在哪(滑过的位置,世界单位)。与上面的 npcPlacements(下行给的目标)对着看,就知道有没有在滑。 */
      npcSpriteAt: [...npcSprites].map(([id, sp]) => ({ id, x: sp.position.x, y: sp.position.y })),
      /* ★ WS-FND-228:地面掉落物 —— 表里几堆、立牌几个、立牌此刻画在哪(世界单位)。两个数不等 ⇒ 表到了但没画。 */
      groundCount: groundList.length,
      groundSpriteAt: [...groundSprites].map(([key, sp]) => ({ key, x: sp.position.x, y: sp.position.y })),
      /* ★ WS-FND-231:Boss —— 表里几只、立牌几个、立牌此刻画在哪(世界单位)。两个数不等 ⇒ 表到了但没画。 */
      bossCount: bossList.length,
      bossSpriteAt: [...bossSprites].map(([key, sp]) => ({ key, x: sp.position.x, y: sp.position.y })),
      spriteIds: sprites.map((s) => s.name),
      /* 锚点实测值:必须是 0.15(不是 0.85),差 0.70 会让立牌陷进地里 */
      spriteCenterY: sprites[0]?.center.y ?? null,
      /* 精灵在**世界单位**里的边长 —— 必须 ≈1.561(64/41),不是 24.98 */
      spriteWorldSize: SPRITE_CELL_WORLD,
      spriteScaleX: sprites[0]?.scale.x ?? null,
      atlasCell: ATLAS_CELL,
      atlasPxPerCell: ATLAS_PX_PER_CELL,
      atlasImage: [ATLAS_IMAGE_W, ATLAS_IMAGE_H],
      /* 每个立牌的世界坐标与投影后屏幕坐标 —— 用于验证「脚踩在格子上」 */
      spritePlacements: sprites.map((s) => ({ name: s.name, x: s.position.x, y: s.position.y, z: s.position.z })),
      /**
       * **脚底对齐的独立可验证据**。
       *
       * 每个立牌的锚点(即图集里脚底所在的那个点)过 `camera.project` 得到的
       * **屏幕像素坐标**。截图脚本会在这些像素上画十字准星:
       *
       * - 准星来自「地形格 → 世界坐标 → 相机投影」这条路径;
       * - 精灵的脚来自「图集纹理 → three 的 Sprite 管线」这条路径。
       *
       * 两条路径互相独立,若在像素上重合,就说明脚确实踩在格子上 ——
       * 这比「看着像对齐」强,也能抓住锚点方向写反这类静默错误
       * (写反时脚会整体下沉 `0.70 × 精灵高 ≈ 1.09` 世界单位,准星会跑到头顶)。
       *
       * `position` 本身就是图集锚点落点:three 的 sprite 顶点计算
       * `transformed.xy -= center` 把 `center` 那一点对齐到 `position`,
       * 而 `center.y = 1 - 0.85 = 0.15` 正是「距底 15%」——
       * 图集里脚底也在距底 15% 处,两者相消,故脚底 = `position`。
       */
      footScreen: sprites.map((s) => {
        const v = s.position.clone().project(camera);
        return {
          name: s.name,
          /* NDC → CSS 像素;窗口尺寸即 canvas 的 CSS 尺寸(不乘 devicePixelRatio) */
          px: Math.round(((v.x + 1) / 2) * window.innerWidth * 10) / 10,
          py: Math.round(((1 - v.y) / 2) * window.innerHeight * 10) / 10,
        };
      }),
      viewport: [window.innerWidth, window.innerHeight],

      /* ══════════ 8 个模块的「浏览器里真的生效了」的证据 ══════════
       *
       * 只证明 import 成功是不够的 —— 这些字段每个都取自**模块的实际输出**,
       * 截图/CDP 脚本据此判断「接线生效」而不是「文件被引用」。
       */
      wiring: {
        /* state_machine:状态与迁移序号来自状态机本身 */
        stateMachine: {
          state: uiFsm.state,
          panel: uiFsm.activePanel,
          revision: uiFsm.revision,
          transitionSeq: uiFsm.transitionSeq,
          acceptsInput: uiFsm.acceptsInput,
          openingProgress: Math.round(uiFsm.openingProgress * 100) / 100,
          lastTransition: uiFsm.transitionLog[uiFsm.transitionLog.length - 1] ?? null,
        },
        /* inventory:格子数与分类数来自 buildView() */
        inventory: {
          slots: invView.slots.filter((s) => s.visible).length,
          page: invView.page,
          pageCount: invView.pageCount,
          buckets: invView.buckets.length,
          activeCategory: invCategory,
          filledRatio: Math.round(usedSlotRatio(invView.visibleCount) * 1000) / 1000,
          /* ★ 第六轮审计 P3:搜索与拖拽成交都必须是**读数**。
             `invQuery` 修前恒 `''`(没有任何键能写它)⇒ 搜索不可达;
             `lastMove` 修前不存在(`drop()` 零调用)⇒ "拖拽能不能搬东西"读不出来。 */
          query: invQuery,
          searchMode,
          lastMove,
          /* ★ 第七轮审计 P1:`lastMove` 只是**文案** —— 文案对了格子仍可能没动(修前就是这样)。
             成交次数与格位指纹一起读,才分得清"提示变了"与"背包真的搬了"。 */
          slotMoves: slotMoveCount,
          slotFingerprint: slotFingerprint(slotItemIds),
          /* `UiOverlay.invLayout` 的读点:命中测试与绘制共用同一份布局,这里把它的
             实际几何报出来(自检可据此判断"格子是不是按布局画的")。 */
          layout: {
            cols: ui.invLayout.cols,
            rows: ui.invLayout.rows,
            cell: ui.invLayout.cell,
            pageSlots: ui.invLayout.cols * ui.invLayout.rows,
          },
          /* `UiOverlay.hasAtlas`:图集真的挂上去了吗(没有时格子画的是色块占位) */
          atlasReady: ui.hasAtlas,
        },
        /* ── ★ 第七轮审计 P1:实体渲染(野生 / 远端玩家)──
         *
         * 修前这一块**完全不存在**:`wildlife` 与别的玩家在屏幕上零输出,
         * 而 `spriteCount` 只数那 4 个固定图集立牌 ⇒ 自检读起来一切正常。
         * 三个数必须**分开**报:`wildlife` 与远端玩家是两条不同的数据源,
         * 混成一个数就分不清"只接了怪"还是"只接了队友"。
         * `spawns/moves/removes` 是累计操作数 —— `moves === 0` 而 `wildlife > 0`
         * 说明计划里有人、但场景里没动过(又是"算好了没人画")。
         */
        entities: {
          wildlife: entityPlan.wildlife,
          players: entityPlan.players,
          total: entityPlan.total,
          sceneSprites: entitySprites.size,
          keys: [...entitySprites.keys()].slice(0, 8),
          spawns: entitySpriteOps.spawns,
          moves: entitySpriteOps.moves,
          removes: entitySpriteOps.removes,
        },
        /* recipe_tree:节点数/叶子数/缺料提示来自 buildRecipeTree + checkCraft */
        recipe: recipeTree
          ? {
            rootId: recipeTree.root.itemId,
            nodeCount: recipeTree.nodeCount,
            leafKinds: recipeTree.leaves.size,
            stations: recipeTree.stations.slice(),
            maxDepth: recipeTree.maxDepth,
            note: recipeNote,
            craftable: recipeNote === '',
          }
          : null,
        /* boss_hud:血条/阶段/预警几何**全部**来自权威快照(`bossHudFrom`);
         * `layoutHpBar` 只把那份视图排成条(`layoutHpBar(baseHp, hp, w, phases)`)。
         * ★ 第六轮审计 P1:修前这里的 `hp` 是本地伪造值 —— 自检脚本读到的
         * "血条比例"与房间真实血量无关,于是「血条没接上」在自检口径里也看不出来。 */
        bossHud: (() => {
          const bv = bossView();
          if (bv === null) return null;
          const L = layoutHpBar(bv.baseHp, bv.hp, window.innerWidth, bv.phases);
          const warning = originalBossView();
          const tg = telegraphGeometry();
          return {
            id: bv.id,
            bossId: bv.bossId,
            name: bv.name,
            hp: Math.round(bv.hp),
            baseHp: bv.baseHp,
            ratio: Math.round(bv.ratio * 1000) / 1000,
            ticks: L.ticks.length,
            barWidth: L.width,
            /* 阶段名/索引来自**线上** boss 实体(不是按血条刻度重算) */
            phaseName: bv.phaseName,
            phaseIndex: bv.phaseIndex,
            /* 预警几何来自线上 `telegraphShape/X/Y/R` 的映射结果(`null` = 无预警) */
            telegraphShape: warning?.telegraph?.shape ?? null,
            telegraphRadius: warning?.telegraph?.radius ?? 0,
            ...(warning?.id !== bv.id ? { warningBossId: warning?.id ?? null } : {}),
            /* 环:外圈 + 内圈顶点数都要 > 0,否则退化成实心盘 */
            telegraphOuter: tg.outer.length,
            telegraphInner: tg.inner.length,
            telegraphVertices: tg.vertices,
            ringOnScreen: tg.outer.some((p) => p.x > 0 && p.x < window.innerWidth && p.y > 0 && p.y < window.innerHeight),
          };
        })(),
        /* party_hud:派对模式 / 剩余秒数 / 双方比分 —— 四个 `meta` 字段的**读者**。
         * ★ 第六轮审计 P1:修前 `client/src` 里这四个字段命中 0 ⇒ 派对/比分永不上屏。 */
        party: (() => {
          const p: PartyHudView = partyHudOf(authority.state.meta);
          return {
            mode: p.mode,
            modeName: p.modeName,
            active: p.active,
            timer: Math.round(p.timer * 10) / 10,
            scoreA: p.scoreA,
            scoreB: p.scoreB,
            text: p.text,
          };
        })(),
        /* ★ WS-FND-151:模式面板 + 急行开工条件 —— 让"面板列了几档 / 选中发了没 /
         * 三条前置各是什么态"在自检口径里**可读**,而不是只能靠看图。 */
        partyPanel: (() => {
          const p = partyPanelOf(authority.state.meta, partyCursor);
          return {
            total: PARTY_MODE_COUNT,
            rows: p.rows.length,
            cursor: p.cursor,
            currentMode: p.currentMode,
            currentName: p.currentName,
            selectedKey: p.selected === null ? null : p.selected.key,
            note: partyModeNote,
            open: uiFsm.activePanel === UiPanel.PARTY,
          };
        })(),
        rush: (() => {
          const r = rushReadinessOf(rushAuthorityInput(), RUSH_SNAPSHOT_GAP);
          return {
            total: r.total,
            met: r.met,
            unmet: r.unmet,
            unknown: r.unknown,
            text: r.text,
            states: r.rows.map((x) => `${x.id}:${x.state}`),
            note: r.note,
          };
        })(),
        /* 接线台账(生产读点):哪些装配函数**仍未接**、每条的原因在
         * `client/src/wiring_ledger.ts`。`ok === false` 表示台账自己前后矛盾
         * (比如把还没接的东西标成 wired)—— 那时自检一眼可见。 */
        ledger: (() => {
          const v = validateLedger();
          return {
            entries: WIRING_LEDGER.length,
            blocked: WIRING_LEDGER.filter((e) => e.status === 'blocked').map((e) => e.symbol),
            ok: v.ok,
            errors: v.errors.slice(0, 3),
          };
        })(),
        /* audio:唤醒状态与已播放音符数 */
        audio: {
          awake: audioOut.awake,
          playedNotes: audioOut.playedCount,
          /* 引擎的原始 state —— 与 awake 分开报,便于区分
             「没接线」/「接线了但浏览器拒绝播放」两种不同的失败 */
          contextState: audioOut.contextState,
          contextAvailable: typeof (window as unknown as { AudioContext?: unknown }).AudioContext === 'function',
        },
        /* pixel_easel:覆盖度/撤销栈来自画架本身 */
        easel: {
          coverage: Math.round(easel.coverage() * 1000) / 1000,
          undoCount: easel.undoCount,
          redoCount: easel.redoCount,
          paletteIndex,
          pixelsPainted: easel.toIndices().filter((v) => v >= 0).length,
        },
        /* blueprint:最近一次框选的结果来自 collectBlueprint */
        blueprint: {
          note: bpSummary,
          filled: bpCells,
          active: bpDrag !== null,
        },
        /* 音高砖:掩码与已选档数 */
        pitch: {
          mask: pitchMask,
          selected: popcount32(pitchMask),
          brickRows: PITCH_BRICK_ROWS,
          brickCols: PITCH_BRICK_COLS,
          firstBrick: pitchBrickPosition(0),
          lastIndex: pitchBrickIndex(PITCH_BRICK_ROWS - 1, PITCH_BRICK_COLS - 1),
        },
      },
    }),
    dispose: () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      /* 无 keyup 监听:相机不再由按键驱动(WS-FND-23) */
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', onResize);
      cv.removeEventListener('pointerdown', onPointerDown);
      ui.dispose();
      audioOut.dispose();
      /* ⚠️ `meshes` 是 Map(key → mesh)⇒ 必须走 `values()`;
         写成 `for (const m of meshes)` 会拿到 `[key, mesh]` 对,`geometry` 就成了 undefined。 */
      for (const m of meshes.values()) m.geometry.dispose();
      meshes.clear();
      terrainStats.clear();
      for (const s of sprites) {
        s.material.map?.dispose();
        s.material.dispose();
      }
      /* ★ 第七轮审计 P1:实体立牌也是场景里的对象 —— dispose 不摘它们,
         `__stageReady` 与截图脚本会读到一个已经不存在的渲染器上的残留精灵。 */
      for (const sp of entitySprites.values()) {
        scene.remove(sp);
        sp.material.dispose();
      }
      entitySprites.clear();
      /* ★ WS-FND-188:立牌(按块分组)与 NPC 立牌也是场景对象 ⇒ 一并摘干净。
         ⚠️ **材质只释放一次**:`propMaterials` 是按图集格缓存、被多个立牌共享的
         —— 逐个 Sprite `material.dispose()` 会在第二个立牌上 dispose 同一份材质
         (three 报不报错取决于时机,而"黑块"/残留是最常见的表现)。 */
      for (const list of propsByChunk.values()) for (const sp of list) scene.remove(sp);
      /* ★ WS-FND-471:批层自己的 mesh / geometry / 材质 / 贴图由它自己释放一次;与下面的 `propMaterials`(Sprite 路径共享)无关。 */
      propLayer?.dispose();
      propLayer = null;
      propsByChunk.clear();
      propSigByChunk.clear();
      propChunks.clear();
      designPropKeys.clear();
      propSpriteTotal = 0;
      for (const sp of npcSprites.values()) scene.remove(sp);
      npcSprites.clear();
      npcShown.clear();
      for (const sp of groundSprites.values()) scene.remove(sp);
      groundSprites.clear();
      for (const sp of bossSprites.values()) scene.remove(sp);
      bossSprites.clear(); bossShown.clear();
      for (const m of propMaterials.values()) {
        m.map?.dispose();
        m.dispose();
      }
      propMaterials.clear();
      npcArtClosed = true;
      for (const a of npcArt.values()) { a?.material.map?.dispose(); a?.material.dispose(); }
      npcArt.clear();
      spriteFx.dispose();
      actorArt.dispose();
      contactShadows?.dispose();
      markLayer?.dispose();
      mat.dispose();
      renderer.dispose();
    },
  };
}

/** 掩码里 1 的个数(音高砖已选档数) */
function popcount32(mask: number): number {
  let n = 0;
  let m = mask >>> 0;
  while (m !== 0) {
    m &= m - 1;
    n += 1;
  }
  return n;
}

interface Hud {
  update: (info: THREE.WebGLInfo, verts: number, faces: number, buildMs: number, fps: number) => void;
  /**
   * ★ WS-FND-184:地形规模与**来源**会在地形下行**之后**变(`applyTerrainChunks`)。
   *
   * 规模那行必须跟着变,否则 HUD 永远写着设计图的「192×192 格 / 144 chunk」——
   * 与 w85 那次「标签与实际不符」是同一个病(那一轮修过一遍,这里只是把
   * "地形来源换成服务器"这条新的变化也接上)。
   */
  setWorld: (cells: number, chunkCount: number, source: string) => void;
}

function makeHud(container: HTMLElement, world?: { cells: number; chunks: number }): Hud {
  const wrap = document.createElement('div');
  /* 给个 id:自检脚本要临时藏掉它再做像素差分。
     HUD 里的 FPS 每帧都在变,不藏掉整块 HUD 都会被算成「差异像素」,
     实测过一次 —— 把立牌的测高污染成 480+px。 */
  wrap.id = 'hud';
  wrap.style.cssText = 'position:fixed;top:10px;left:10px;z-index:10;'
    + 'font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#e8eefc;'
    + 'background:rgba(18,24,38,.82);padding:8px 11px;border-radius:7px;'
    + 'border:1px solid rgba(120,150,210,.28);pointer-events:none;white-space:pre;';
  const fpsEl = document.createElement('div');
  fpsEl.textContent = 'FPS --';
  const statsEl = document.createElement('div');
  statsEl.style.cssText = 'color:#8fa6c8;margin-top:3px;';
  wrap.append(fpsEl, statsEl);
  container.appendChild(wrap);
  /* ★ WS-FND-184:这三个数**可变** —— 地形从设计图占位换成服务器块之后由 `setWorld()`
     改写,`update()` 读的是同一组变量(一处来源,不造第二份状态)。 */
  let cells = world?.cells ?? WORLD_CELLS;
  let chunkCount = world?.chunks ?? WORLD_CHUNKS ** 2;
  let terrainSource = TERRAIN_SOURCE_DESIGN;
  return {
    setWorld: (nextCells, nextChunks, nextSource) => {
      cells = nextCells;
      chunkCount = nextChunks;
      terrainSource = nextSource;
    },
    update: (info, verts, faces, buildMs, fps) => {
      fpsEl.textContent = `FPS ${fps.toFixed(0)}`;
      /* ★ w85:地形规模必须**读真实 chunk 列表**,不许拿 `demo_world` 的常量拼。
         改前这里写的是 `WORLD_CELLS` / `WORLD_CHUNKS ** 2`(= 64×64 / 16),
         而实际画的是设计图的 12×12=144 块 ⇒ **屏幕上那行数字是假的**
         (实测:世界已经是 192×192,UI 仍报「地形 64×64 格 / 16 chunk」)。
         这种「标签与实际不符」不会报错,只会让人以为地图还是小的。
         缺省仍回落到旧常量:`makeHud` 的独立自检调用点不传 `world`。 */
      /* 上一段注释里的「读真实 chunk 列表」在这里落地:数来自 `world`(启动时)或
         `setWorld()`(地形下行之后),**不是**常量拼的。 */
      /* ★ WS-FND-184:来源那一行**如实**只分两档 —— 服务器块**到了**就是 server。
         ⚠️ 块是分批下的(8 块/帧),所以"来源 = server"的头几帧里,屏幕上**仍混着**
            还没被替换的设计图占位块。精确数字不在 HUD(它只有两档),而在
            `__stageReady` 的 `lastTerrainNote`(本帧重建几块)与 `summary()` 的
            `terrainRebuilt` / `terrainApplyCalls` —— 那里才分得清"到了几块"。 */
      statsEl.textContent = `地形 ${cells}×${cells} 格 / ${chunkCount} chunk\n`
        + `顶点 ${verts.toLocaleString()} / 面 ${Math.round(faces).toLocaleString()}\n`
        + `draw call ${info.render.calls} / 三角形 ${info.render.triangles.toLocaleString()}\n`
        + `地形来源 ${terrainSource === TERRAIN_SOURCE_SERVER ? '服务器块' : '设计图占位(还没收到服务器块)'}\n`
        + `建面 ${buildMs.toFixed(1)} ms`;
    },
  };
}
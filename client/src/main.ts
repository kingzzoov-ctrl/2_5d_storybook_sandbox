/**
 * 浏览器入口 —— 极薄。
 *
 * ## 职责边界
 *
 * 本文件**只**做两件事:找到容器、启动引擎。**不含**任何几何/投影/地形算法,
 * 也**不** import three —— 那一切在 `three/boot.ts`。
 *
 * 这样分层不变量得以成立:
 * ```
 * main.ts(无三方依赖) → three/boot.ts(可 import three)→ stage/*.ts(纯逻辑)
 * ```
 *
 * ## 为什么要有这个文件
 *
 * 在此之前 `client/` 有 5546 行代码、17,736 行服务端测试全绿,
 * 但**从来没有任何东西把舞台画出来** —— 没有入口、没有 `index.html`。
 * 「定义存在 ≠ 功能接入」,本文件就是那个接入点。
 */

import { boot, type BootHandle } from './three/boot.ts';
/* ★ WS-FND-188:NPC 那三件纯判定(靠近 / HUD 文案 / 台词拼接)全在 `boot.ts` 里,
   与 `planTerrainRebuild` 同一层(零依赖、node 里可直接断言)。
   ⚠️ 本文件只做**装配**:接上 `session.onNpcs`、把 `T` 交给 NPC 或道具、把台词写进 HUD。 */
import { NPC_TALK_KEY, nearbyNpc, npcTalkTextOf } from './three/boot.ts';
/* ★ WS-FND-228(G13):地面掉落物 —— 离玩家最近的一堆、提示卡文案、拾取键(纯函数在 `stage/`,有判据)。 */
import { GROUND_PICKUP_KEY, type GroundItemWire } from './stage/ground_items.ts';
/* ★ WS-FND-231(G10 第三刀):Boss 站位 —— 点「攻」时在最近的小怪与够得着的 Boss 之间选目标(纯函数在 `stage/`,有判据)。 */
import { BOSS_TARGET_PREFIX, pickAttackTarget, resolveSelection, targetLabelOf, type BossPlaceWire } from './stage/boss_places.ts';
import { selectedMob, setSelectedMob } from './stage/nameplates.ts';
import { ELEV_TO_Z } from './stage/tile_mesh.ts';
import { cameraFromSummary, decideTap, nextPlaceMode, pickableTargets, placeModeOn } from './ui/tap_pick.ts';
import { occupantNameAt, placeTapAt } from './ui/place_tap.ts';
/* ★ WS-FND-233(G10):触屏「使用祭品」—— 背着祭品站在它自己的祭坛旁,提示卡写「点这里献上祭品」,点它就发 USE_ITEM(纯函数在 `stage/`,有判据)。 */
/* ★ WS-FND-257:上一条说的祭坛判定与提示文案(`nearestAltarOffering` / `offeringHintLine`)已并入 `stage/prank_target.ts#decidePrompt`,main.ts 不再直接引用它们。 */
/* ★ WS-FND-242(G10):触屏「整蛊」—— 手里是整蛊玩具、半径内有别的玩家时,提示卡写「点这里用「玩具」整蛊「某人」」,点它就发带 targetId 的 USE_ITEM(纯函数在 `stage/`,有判据)。 */
import { decidePrompt, nearestPrankTarget, useItemInputOf, type PromptAction, type PromptDecision } from './stage/prank_target.ts';
import { ALTAR_PLACES, ALTAR_USE_RANGE, type AltarPlace } from './stage/altar_offering.ts';
/* 攻击反馈只读当前本人的回执；生物与 Boss 的场上血条仍走权威快照。 */
import { describeAttackFeedback, describeAttackSent } from './net/attack_feedback.ts';
import { createFirstAltarTrail } from './ui/first_altar_trail.ts';
import { createFirstPickTrail } from './ui/first_pick_trail.ts';
import { createGameHud, isPhoneSelfMealId, samePhoneTeaPaint, type GameHudOfferPrompt, type GameHudTalkPrompt, type GameHudView, type PhoneSelfMealId, type PhoneTeaPaint } from './ui/game_hud.ts';
import type { GameHudPrankPrompt } from './ui/game_hud.ts';
import { MOB_BY_ID } from '../../shared/constants/mobs.ts';
import { ITEM_BY_ID } from '../../shared/constants/items.ts';
/* NPC 表的**线上形状** —— 与 `boot.setNpcs` 的入参是同一个类型(共享协议层)。 */
import { type NpcWireDef } from '../../shared/net/delta.ts';
import {
  CONNECT_TIMEOUT_MS, HANDSHAKE_TIMEOUT_MS, RECONNECT_FACTOR, RECONNECT_MAX_MS,
  createSession, type InventoryFrame, type SessionEvents, type SessionHandle,
} from './net/session.ts';
/* ★ WS-FND-184:地形块存储 —— 服务端下行的块在客户端这一侧的落点(`net/chunk_store.ts`)。
   与 `store` 同一纪律:**由本文件持有、传给会话**(理由见下面 `createSession` 的接线点)。 */
import { ClientChunkStore } from './net/chunk_store.ts';
import {
  ACTION_KEYS, FACING_DEFAULT, cellUnder, describeActionResult,
  keyHints, type Facing,
} from './net/action_target.ts';
/* ★ 2026-11-15:动作入口层(合成 / 睡觉 / 开箱 / 派对开局)。
   纯逻辑在 `net/action_entry.ts`(0 import、可单测),键位薄绑定在 `net/action_binding.ts`;
   本文件只做**装配根**:把真 `SessionHandle` 注进端口,再挂到 `window`。 */
import { ActionEntry, toastActionOf } from './net/action_entry.ts';
import type { ActionRequest, AlchemySendGate, EntryReceipt, GatherViewBlock } from './net/action_entry.ts';
import { createActionBinding, entryKeyHints, hotbarKeyHints, sessionPorts } from './net/action_binding.ts';
import { toolFlagOf } from './net/item_tool_flag.ts';
/* ★ 第七轮审计 P2:输入避让 —— 搜索框里打字时动作键必须让路。
   判定在 `net/key_guard.ts`(纯、可单测):修前搜索态下打 `e` 会**同时**
   追加查询字符并发出 `BREAK_BLOCK`,两条监听各自都"工作正常"。 */
import { ActionKeyGuard } from './net/key_guard.ts';
/* ★ 第七轮审计 P2:合成(`CRAFT`)的 `have` 明细账本。
   修前 `have: undefined` ⇒ `craftRequest` 必判 INVALID ⇒ 按 N **永远发不出去**。 */
import { applyReceiptToHave, haveEntryCount, type HaveDetail } from './net/have_ledger.ts';
import { InputSource, attachKeyboard } from './net/input.ts';
import { LocalPredictor, predictParamsOf } from './net/predictor.ts';
import { cellReaderOf, terrainSlideOf } from './net/terrain_cells.ts';
/* ★ 2026-11-16(D-08 第一步):虚拟摇杆的**判定**住在这里(零 DOM、可单测)。
   `main.ts` 只把触屏指针喂进去 —— 判定留在事件回调里就没人测得到。 */
import {
  AnalogStick, JOYSTICK_DEAD_ZONE, STICK_RADIUS_PX, mergeCmd,
} from './net/joystick.ts';
/* ★ 2026-11-16(D-08 第二步):把摇杆**画出来**。
   判定在 `net/joystick.ts`,绘制在 `ui/joystick_ui.ts`(纯 DOM、零 three),
   本文件只剩三根线:落指 → `show`、拖动 → `moveTo`、抬手/取消 → `hide`。
   —— 只画不接 = 玩家仍然看不见手柄,而那**不会**让任何断言变红。 */
import { createJoystickUI } from './ui/joystick_ui.ts';
/* 朝向八向(G80):直向沿用 `net/action_target.ts`,单按方向键走的斜线也对得上挖放格。 */
import { cellInFront, facingLabel, nextFacing } from './ui/screen_facing.ts';
import { createBlockedHint } from './ui/blocked_hint.ts';
/* ★ 2026-11-22:进房间要**自带** userId(url query 里没有就 `NO_IDENTITY` 拒连接),
   取法与理由全在模块里 —— 本文件只把结果拼进地址(`serverUrlFromLocation`)。 */
import { resolveUserId, withUserId } from './net/identity.ts';
import { loadAccount, requestAccount, saveAccount } from './net/account.ts';
import { openAccountPanel } from './ui/account_panel.ts';
/* ═══ ★ WS-FND-166:触屏入口(手机没有键盘,而 `PANEL_KEYS` 全是字母键)═══
   判定全在**纯模块**里(可单测),本文件只接线:
   ```
   net/touch_intent.ts  「轻点算不算攻击」(拖动 / 长按 / 非法读数都得说得出话)
   ui/touch_bar.ts      屏幕按钮(攻击 + 每个 `PANEL_KEYS` 面板 + 关)的布局/命中/DOM
   ui/mobile_shell.ts   原生手势抑制(contextmenu/selectstart)+ reduced-motion 判定
   ```
   ⇒ 修前的三件真机事故:①触屏**永远打不出攻击**(摇杆 `preventDefault` 抑制了
   兼容 `mousedown`);②手指按在面板上拖动时摇杆照样开(角色一边走);
   ③手机**打不开任何面板**。 */
import { TAP_MAX_MS, TAP_MAX_TRAVEL_PX, tapAttackVerdict } from './net/touch_intent.ts';
import { createTouchBar, panelOfButtonId, touchButtons, type TouchButtonId } from './ui/touch_bar.ts';
import { createTouchActions } from './ui/touch_actions.ts';
import { originalBoboPrepGoal, originalBoboPrepMaterialStamp, originalBoboPrepRequest, sameOriginalBoboPrepView,
  type OriginalBoboPrepView } from './ui/original_bobo_prep.ts';
import { createPhoneRest, type PhoneRestFoot } from './ui/phone_rest.ts';
import { createAlchemyPanel } from './ui/alchemy_panel.ts';
import { isOwnAlchemyLabRefusal, isOwnAlchemySuccess, type AlchemySentAction } from './ui/alchemy_panel.ts';
import { createBountyPanel } from './ui/bounty_panel.ts';
import { parseOwnInventory, type OwnInventorySnapshot } from './ui/inventory.ts';
import { createMerchantShelf, type MerchantShelfOwner, type MerchantShelfPanel, type MerchantShelfView } from './ui/merchant_shelf.ts';
import { createOriginalTownOwnStorage, type OriginalTownStoragePanel, type OriginalTownStorageView } from './ui/original_town_own_storage.ts';
import { ORIGINAL_TOWN_OWN_STORAGE as TOWN_STORAGE, originalTownOwnStorageIntent,
  isOriginalTownOwnStorageResult,readOriginalTownStorageInventoryProof,type OriginalTownStorageInventoryProof } from '../../shared/types/r2_original_town_own_storage.ts';
/* ★ WS-FND-311(G27):主线指引那一行 —— 文案纯函数在 `ui/mainline_hud.ts`,DOM 在 `ui/mainline_line.ts`,数据来自服务端 `{t:'mainline'}` 帧。 */
import { planMainlineHud } from './ui/mainline_hud.ts';
import { mapToStick } from './stage/assembly_math.ts';
import { createMainlineLine } from './ui/mainline_line.ts';
import { createNpcPanel } from './ui/npc_panel_shell.ts';
import type { MainlineWire } from './net/mainline_feedback.ts';
import { PROGRESS_MEMORY_EMPTY, judgeProgressRegress, type ProgressMemory } from './net/progress_regress.ts';
import { bountyFactsOf, bountyPollDue, bountyReceiptOf, issuerHintOf, type BountyRowView } from './stage/bounty_marks.ts';
import { foldProgressOnWelcome, staticQuestOffer, type NpcQuestProgress } from './stage/npc_quest_progress.ts';
import { storyProgressFor, storyQuestOffer, type NpcStoryProgress } from './stage/npc_quest_progress.ts';
import { SUPPRESSED_GESTURES, suppressNativeGestures } from './ui/mobile_shell.ts';
/* `UiPanel` 在本仓同时是**值**(词表)与**类型**(同名的 `type`)—— 一次 import 都拿得到。 */
import { UiPanel } from './ui/state_machine.ts';
import { telegraphCenterOf } from './net/telegraph_center.ts';
/* ★ 第六轮审计 P1:派对模式的**下标 → 名字**换算(词表来自冻结层 `PARTY_MODES`),
   同时服务于 `#hint`(boot.ts)与 `START_PARTY` 的模式回声(本文件)。 */
/* ★ WS-FND-167:a11y 最低限度层 —— 字号/对比度常量 + 面板的 role/aria-label/Tab 可达镜像。
   修前面板全画在 canvas 上(读屏器零可达、键盘 Tab 一个都到不了),而画布那层不在本文件
   写域内 ⇒ 这里的镜像面板与 DOM HUD 用**同一份**达标口径(`ui/a11y.ts` 的常量 + 对比度判据)。 */
import { MIN_TEXT_PX, a11yStyleProblems, createA11yMirror } from './ui/a11y.ts';
import { partyModeName } from './ui/party_hud.ts';
import { localPlayerZOf } from './net/height_placement.ts';
import { DT } from '../../shared/types/physics.ts';
import { STATE_FLAG_NAMES } from '../../shared/types/wire.ts';
import { terrainChunkKey } from '../../shared/net/terrain.ts';
import { ORIGINAL_TOAST_OVEN, ORIGINAL_TOAST_RELIGHT } from '../../shared/net/original_toast_oven.ts';
import { CHUNK_SIZE, unpackTile } from '../../shared/types/tile.ts';
import { TOWN_RADIUS, WORLD_CENTER } from '../../shared/world/overworld.ts';
import { groundZOf, isFluidBase, isSolidObj } from '../../shared/world/passable.ts';
import { Landmark } from '../../shared/world/landmarks.ts';
import { floorSlotOfId } from '../../shared/world/design.ts';
import { ORDINARY_MEADOW_BOBO_P1 as BOBO_FIRST_COURT } from '../../shared/content/ordinary_meadow_bobo_first_ring.ts';

declare global {
  interface Window {
    /** 供自检/截图脚本读取运行状态 */
    __stageReady?: () => Record<string, unknown>;
    /**
     * ★ WS-FND-167:`client/index.html` 的**非 module** 兜底脚本挂的致命错误出口。
     * 模块脚本自己 404 时,那段代码是唯一还能跑的东西(它先于模块执行)⇒ 两处**同一出口**。
     */
    __fatal?: (msg: string) => void;
    /** ★ WS-FND-167:启动看门狗句柄(`main()` 跑完必须撤掉,否则 8s 后会误报白屏)。 */
    __bootWatchdog?: ReturnType<typeof setTimeout>;
    /** ★ WS-FND-167:兜底脚本已经显示过致命错误(`true` = `#fatal` 里已有内容)。 */
    __fatalShown?: boolean;
  }
}

/**
 * ★ WS-FND-167:致命错误的**唯一出口**。
 *
 * 先走 `window.__fatal`(index.html 的兜底脚本:它做了"只显示一次"的去重,并且
 * 在模块脚本 404 时也活着);它不在(比如单测里直接 import 本模块)才自己写 DOM。
 */
function reportFatal(msg: string): void {
  if (typeof window.__fatal === 'function') { window.__fatal(msg); return; }
  const el = document.getElementById('fatal');
  if (el === null) return;
  el.style.display = 'block';
  el.textContent = String(msg);
}

/**
 * 联机地址 —— 由页面通过 `?server=ws://host:port` 指定。
 *
 * ## 默认连接与离线模式
 *
 * 直接打开游戏就联机。HTTP 开发页面直连试玩端口；HTTPS 页面走同源的
 * 加密 WebSocket，避免浏览器把明文连接当作混合内容拦截。离线开发、
 * 截图自检仍可显式传 `?server=off`，让 `session` 为 `null`。
 *
 * ## 为什么把 `handle.store` **传进** `createSession`
 *
 * `boot()` 内部已经建了一个 `ClientStateStore`(渲染循环每帧读它)。
 * ⇒ `createSession({ store: handle.store })` 让会话写进**同一个**对象。
 * 若让会话自己再建一个,就会出现「字节收到了、画面不动」——
 * 而**没有任何东西会报错**(两个 store 各自都"正常工作")。
 * ⇒ 这是本仓反复出现的形态:两处都对,合起来不对。
 *   ∴ 把「谁持有 store」变成**参数**,而不是运行期约定。
 */
function serverUrlFromLocation(userId: string): string | null {
  const q = new URLSearchParams(window.location.search).get('server');
  if (q !== null && q !== '') return q === 'off' ? null : withUserId(q, userId);
  /* ★ 2026-11-14(`npm run play`):没给 `?server=` 时**默认连本机的 play 服务端** ——
     「打开页面就能玩」就是这一行的目的。端口与 `scripts/play.ts` 的默认值(8791)一致。
     ⚠️ 显式 `?server=off` 关闭联机:离线/截图自检时不能让重连噪音淹没真正的错误。
     ★ 2026-11-22:`userId` **两条路径都要带** —— 服务端没有它就直接 `NO_IDENTITY`
     拒连接(`net/identity.ts` 的头注释写了为什么走地址而不是 hello)。 */
  /* HTTPS 入口由反向代理将 /ws 升级转发到游戏服。host 含非默认端口，
     不能换成 hostname，也不能把浏览器指向后端的明文 8791。 */
  if (window.location.protocol === 'https:') {
    return withUserId(`wss://${window.location.host}/ws`, userId);
  }
  return withUserId(`ws://${window.location.hostname || '127.0.0.1'}:8791/ws`, userId);
}

/** 目标血条只在这个距离(格)内显示:更远的怪与玩家当下无关。 */
const TARGET_SHOW_RANGE = 10;

function main(): void {
  const root = document.getElementById('app');
  if (!root) throw new Error('缺少 #app 容器');

  let handle: BootHandle;
  try {
    handle = boot(root);
  } catch (e) {
    /* 启动失败直接把错误显示出来 —— headless 截图能拍到(fps-probe 判 `#fatal` 非空),
       避免「白屏但控制台里其实有异常」这种查不出来的情况。
       ★ WS-FND-167:走**唯一出口** `reportFatal`(index.html 那段非 module 脚本挂的
       `window.__fatal`;模块脚本自己 404 时这里根本执行不到,由那段兜底)。 */
    reportFatal(`启动失败:\n${(e as Error).stack ?? String(e)}`);
    throw e;
  }

  /* ── 联机:只在给了 `?server=` 时才连 ──
     不给就完全是单机模式,与接线前行为一致(截图自检依赖这一点)。 */
  let session: SessionHandle | null = null;
  let lastHit = '还没打过';
  // A real result can repeat verbatim. Local target/attack previews are not receipts.
  let pendingHit: string | null = null;
  /* ★ WS-FND-239:最近一次服务端「给玩家读的话」与它的序号(飘字条用序号判定有没有新话)。 */
  let lastNotice = '';
  let noticeSeq = 0;
  /** 飘字来源的上一次取值(哪一条变了就飘哪一条)。 */
  const toastSeen = { talk: '', action: '', hit: '', notice: 0 };
  let toastText = '';
  let toastRevision = 0;
  let toastPrimed = false;
  // createSession calls onState synchronously before the first dial returns.
  const retireFeedback = () => {
    pendingHit = null;
    lastHit = '还没打过';
    toastSeen.hit = lastHit;
    toastSeen.notice = noticeSeq;
    toastText = '';
  };
  let onAlchemyLinkLost: (() => void) | undefined;
  let onAlchemyWelcomed: (() => void) | undefined;
  let phoneAlchemySendGate: ((request: Readonly<ActionRequest>) => AlchemySendGate | null) | undefined;
  let phoneAlchemyReceipt: ((receipt: EntryReceipt) => boolean) | undefined;
  let onNpcDialogueLinkLost: (() => void) | undefined;
  let retireOwnFinaleDiary: (()=>void)|undefined;
  let onMobileBackpack: ((inv: InventoryFrame | null) => void) | undefined;
  let observeBoboPrepInventory: ((inv: InventoryFrame) => void) | undefined;
  let boboPrepBag: Readonly<{ welcome: object; have: HaveDetail }> | null = null;
  let boboPrepWaiting: Readonly<{ welcome: object; materials: string }> | null = null;
  let phoneRest: ReturnType<typeof createPhoneRest> | undefined;
  let touchBountyFrames: {
    retire(): void;
    inventory(items: unknown): void;
    listed(rows: readonly BountyRowView[], knownList: boolean): void;
    facts(npcId: string): ReturnType<typeof bountyFactsOf>;
    applied(questId: string, npcId: string): void;
    sendOwnTurnIn(questId:string,send:()=>boolean):boolean;
    rejectedOwnTurnIn(held:boolean):void;
  } | undefined;
  let retireDesktopCraft: ((welcomed: boolean) => void) | undefined;
  let desktopCraftWelcome: Readonly<{ session: SessionHandle; epoch: number; roomId: string; actorId: string }> | null = null;
  let craftLabelLink: Readonly<{ session: SessionHandle; epoch: number; firstWelcome: object | null }> | null = null;
  type OriginalOvenRelightFlight={owner:NonNullable<ReturnType<typeof originalOvenWelcome>>;ref:string;timer?:ReturnType<typeof setTimeout>}; // 不从变量取型:紧跟着 = null,取到的是收窄后的 null,owner 会成 never
  let pendingOriginalOvenRelight: OriginalOvenRelightFlight | null = null;
  let originalOvenRelightSeq=0;
  let merchantShelf: MerchantShelfPanel | undefined;
  let merchantOwner: MerchantShelfOwner | null = null;
  let paintMerchantShelf: (() => void) | undefined;
  let originalTownStorage: OriginalTownStoragePanel | undefined;
  let originalTownStorageWelcome: Readonly<{session:SessionHandle;epoch:number;roomId:string;actorId:string}>|null=null;
  let originalTownStorageBag: Readonly<{owner:object;snapshot:OwnInventorySnapshot;proof:OriginalTownStorageInventoryProof|null;stillCurrent:()=>boolean}>|null=null;
  /* 自己的 playerId —— 只在 `welcome` 里拿得到。预测器要用它去 store 里
     取**权威**位置(`telegraphCenterOf` 的第二个参数)。 */
  let playerId: string | null = null;
  /* ★ 2026-11-22:服务端要「**声明**的 userId」(url query 或 hello),两边都没有就
     `NO_IDENTITY` 拒连接 ⇒ 现象是「画面有、逻辑没有」。取法与优先级在 net/identity.ts。 */
  const identityStore = ((): Storage | null => {
    try { return window.localStorage; } catch { return null; }   /* 手机私密模式会抛 */
  })();
  const identity = resolveUserId(window.location.search, identityStore);
  /* 身份必须**说得出话**:排障第一个问题就是「我是谁 / 为什么我是新号」。 */
  console.info(`[identity] userId=${identity.userId}(来源:${identity.source})`);
  /* G106:本机登录过这台服务器,就以账号的 userId 为准 —— 握手里声明的 userId 和账号会话对不上就进不了房。
     账号按服务器分开存,所以先拼一次联机地址去查(查账号只看协议和主机,不看地址里的 userId)。 */
  const signedIn = loadAccount(identityStore, serverUrlFromLocation(identity.userId));
  if (signedIn !== null) {
    identity.userId = signedIn.userId;
    console.info(`[identity] 本机已登录账号,userId 改用 ${signedIn.userId}`);
  }
  const url = serverUrlFromLocation(identity.userId);
  /* 动作状态**先于** `createSession` 与键处理声明:两处都要用它们
     (声明在后面会 TDZ —— 回执回调是异步的,但键处理不是)。 */
  /* ★ 第十轮:开局那句话把**两张键位表**都报出来 —— 修前只报字母表那六个,
     四个新动作(驯养/购买/炼金/放自动化件)的入口对玩家**不可见**。 */
  let lastAction = `按 ${keyHints()} —— 动作入口 ${entryKeyHints()} · 热键 ${hotbarKeyHints()}`;
  /**
   * ★ 第十轮 P3:最近一条**服务端拒绝原因**(`reject` 报文)。
   *
   * 修前 `session` 已经把拒因放在三处(`onReject` / `lastReject` / `rejectedFrames`),
   * 而本文件**一个都没接**:只在 `onState('failed')` 时 warn 一句,而服务端的拒绝
   * 随即把状态推成 `closed` ⇒ 拒因被"断开"盖掉,现场只剩「连不上」。
   * 现在它同时进 HUD(状态条)与 `__stageReady`(机读),不再被覆盖。
   */
  let lastReject = '';
  /* G106:服务端要求登录后会话已关、不再重连,左上角不能接着写"连接中…"。 */
  let loginRequired = false;
  /**
   * ★ WS-FND-184:最近一次**地形下行**的读数(自检口径;`null` = 还没收到过一帧)。
   *
   * 修前地形通道在客户端**零消费者**:`session` 解完块、写进块存储,然后就没有然后了 ——
   * 屏幕上一直是本地重算的设计图。现在这句话把"这一帧重建了几块 / 是不是首帧对齐 /
   * 是不是回落"变成**读得出来**的字(`__stageReady` 里也有同一个字符串)。
   */
  let lastTerrainNote: string | null = null;
  /* ── ★ WS-FND-188:NPC 的三个读数(「看得见 + 能对话」在装配层也要读得出来)──
   *
   * `npcList`  服务端下发的居民表(`session.onNpcs` → 这里 → `handle.setNpcs`)。握手后一帧,主世界的居民会走,
   *            位置变了服务端再发更新帧(WS-FND-222,最多 5Hz,没变不发),每次都是整表替换 ⇒ 它的坐标是**活的**
   *            (默认 / 设计图世界居民不动,表恒为握手那一份)。
   *            按键判定、`boot` 的 HUD 与悬赏板的发布者方位(WS-FND-272)用**同一份**,不存在第二份名单。
   * `lastNpcNote` 最近一次**表到了**的读数(`null` = 还没到过)。
   * `lastNpcTalk` 最近一句台词(与 `#hint` 上那行是**同一个字符串**)。 */
  let npcList: readonly NpcWireDef[] = [];
  let lastNpcNote: string | null = null;
  /** ★ WS-FND-228:服务端下发的地面掉落物(整表;`session.onGround` → 这里 → `handle.setGroundItems`)。 */
  let groundList: readonly GroundItemWire[] = [];
  /** ★ WS-FND-231:服务端下发的 Boss 站位(整表;`session.onBossAt` → 这里 → `handle.setBossPlaces`)。 */
  let bossList: readonly BossPlaceWire[] = [];
  // 只记本次明确触点选中的可见 Boss 行；不写旧攻击选择或任何服务端状态。
  let bossHudPick: Readonly<{
    session: SessionHandle; epoch: number; welcome: object; actorId: string; roomId: string;
    id: string; x: number; y: number; maxHp: number;
  }> | null = null;
  let lastNpcTalk = '';
  /* ★ WS-FND-269:悬赏板的客户端状态。`bountyRows` 是最近一次 LIST 回执折出来的行(头顶标识与面板共用);
     `bountyAvailable` 为假 = 服务端说这个世界没有板(设计图 / 空世界),轮询停掉;`lastBountyPollMs` 给 `bountyPollDue` 做节拍。 */
  let bountyRows: readonly BountyRowView[] = [];
  let bountyAvailable = true;
  let lastBountyPollMs: number | null = null;
  /* ★ WS-FND-284(G19-⑨):居民固定差事的逐玩家进度(`session.onNpcQuests` → 这里 → boot 逐帧经 `setNpcQuestOfferSource` 读)。
     `null` = 还没收到过好帧(首次进房、握手到第一帧之间 / 重连后 welcome 里判定换了人 / 房间实现没有读口,例如测试桩;三种世界的 `RoomRuntime` 都有读口)⇒ 保持「有差事就亮叹号」。
     ★ WS-FND-294:**同一个玩家**断线 / 重连中不再变回 `null`(旧进度留到握手的 `npcQuests` 帧整表替换它),见 `onWelcome` 与 `onState` 的说明。 */
  let npcQuestProgress: NpcQuestProgress | null = null;
  /* ★ WS-FND-397(L6 / G48):新居民头顶标记(`session.onNpcStory` → 这里 → boot 逐帧经 `setNpcStoryOfferSource` 折叠)。与上面那份是两条互不牵连的通道:
     `null` = 还没收到过好帧(表空的世界 / 差事账读失败的那一局服务端不发这条帧)⇒ 新居民不亮(他们没有 `quest` 字段、客户端也没有差事表,没有依据就不亮)。
     `npcStoryOwner` 是收帧那一刻的 `playerId`:同一玩家重连时 `playerId` 不变 ⇒ 旧标记留到握手首帧整表替换;换了人 ⇒ `storyProgressFor` 立刻判为失效。
     重连裁决落在「读」的闭包上,不进 `onWelcome` 体(那一段被 WS-FND-294 / 305 摘进 `new Function`)。 */
  let npcStoryProgress: NpcStoryProgress | null = null;
  let npcStoryOwner: string | null = null;
  /* ★ WS-FND-311(G27):主线进度视图(`session.onMainline` → 这里 → 逐帧 `planMainlineHud` → `mainlineLine.update`)。
     `null` = 还没收到过好帧(握手到第一帧之间 / 房间实现没有读口)⇒ 主线那一行不显示,不猜「第 1 步」。
     ★ WS-FND-315(G36):会话不是 `live` 时逐帧把它清回 `null`(断线那一行整张隐藏);重连握手后由第一个 `mainline` 帧整份重新写入(服务端握手后第一帧一定有)。 */
  let mainlineView: MainlineWire | null = null;
  /* ★ WS-FND-500 / 501(G36 后半):主线进度「回退」的记忆(上一份视图 / 主人 / 名次)。必须是另一个变量:315 在会话非 live 时把上面那个清成 `null`,
     记忆若跟着清,断线重连就永远比不出「回退」。只在逐帧里读 `mainlineView`、写自己,不碰 `onMainline` 的存帧。刷新页面整份丢失 ⇒ 首帧只记不报(范围边界,不是缺陷)。 */
  let progressMemory: ProgressMemory = PROGRESS_MEMORY_EMPTY;
  /**
   * ★ WS-FND-167:最近一条 `onState` 的 **detail**(状态本身的具名原因)。
   *
   * 修前 `detail` 只在 `failed` / 带拒因的 `closed` 时被 warn 一句,界面上**从不显示**
   * ⇒ "连接超时:8000ms 内未建立连接(地址…)"这种具名原因没人看得到,
   * 玩家读到的仍是 `连接 connecting`。现在它进 HUD 第一行(与状态同一个字符串)。
   * ⚠️ 只在有 detail 时覆盖:状态变 `live` 时不清空 —— 上一轮的失败原因要留着可读。
   */
  let lastStateDetail = '';
  /**
   * 「最近真的碰过的那件」物品 id。
   *
   * ⚠️ ★ 第十轮 P1:**它是 Q/E/G/F 与 N/T 以及四个新动作的前置**,
   *   而新玩家开局**从未碰过任何物品** ⇒ `lastItemId === 0` ⇒ 全部被拒。
   *   客户端的快照里**没有按件背包明细**(`PlayerState` 只有 `heldItemId`,
   *   而它恒 0)⇒ 拿不到"脚下/面前最近一件"这种默认值 —— 凭空编一个 id
   *   只会换来一条 `INVALID`(而且掩盖真正的原因)。
   *   ⇒ 如实说清前置:提示点名「先按 E 拆一块或 F 捡一件」,手册同样写明
   *   (PLAY.md「先拿到一件」一节 + `client/index.html` 的提示条)。
   */
  let lastItemId = 0;
  let npcTalkHeldCode: string | null = null;
  /**
   * ★ 第七轮审计 P1:**朝向**。
   *
   * 修前是 `const facing: Facing = { dx: 0, dy: 1 }` —— 写死的"向下",而且 `const`。
   * 于是 `cellInFront(me, facing)` 恒等于「脚下南侧一格」:
   * **Q 放置与 E 拆除永远作用于同一格**,不管角色朝哪走。
   * 现在它每 tick 由 `nextFacing()` 更新(本地输入优先,其次权威位移)。
   */
  let facing: Facing = { ...FACING_DEFAULT };
  /** 上一帧的权威位置(`nextFacing` 的位移来源;`null` = 还没见过权威值) */
  let lastAuthPos: { x: number; y: number } | null = null;
  /**
   * ★ 第七轮审计 P2:背包**明细**账本(`CRAFT` 的 `have`)。
   *
   * 快照里没有明细,但每条回执都带增量(`gained/produced/consumed/...`)⇒
   * `net/have_ledger.ts` 把它们累成一份估计值。修前这里是常量 `undefined`,
   * 于是 `craftRequest` 必判"需要 have"⇒ 按 N 永远发不出去(死键)。
   */
  let haveDetail: HaveDetail = {};
  /** 服务端下发的背包(按物品 id 升序)、总件数容量、以及「明细是否已由服务端接管」。 */
  let bag: { id: number; count: number }[] = [];
  let bagCapacity = 0;
  let bagFromServer = false;
  // Actual raw current own inventory for the named prank card and the original physical feed key, not an estimated receipt count.
  let rawOwnActionBag: Readonly<{ welcome: object; bag: typeof bag }> | null = null;
  /**
   * ★ 第七轮审计 P2:动作键守卫(搜索框里打字时让路)。
   * 每次按键前用 `handle.textInputActive()` 同步一次 —— 那一头是 `boot.ts` 的 `searchMode`。
   */
  const keyGuard = new ActionKeyGuard();

  function craftProductName(itemId: number): string | undefined {
    const current = session, owner = desktopCraftWelcome;
    if (owner === null || current?.ordinaryActionViewReady !== true || craftLabelLink?.firstWelcome !== owner ||
        owner.session !== current || owner.epoch !== current.epoch || owner.actorId !== handle.store.localPlayerId) {
      return undefined;
    }
    return ITEM_BY_ID.get(itemId)?.name;
  }

  /* ── 动作入口(2026-11-15):让「合成 / 睡觉 / 开箱 / 派对开局」在浏览器里**真能按** ──
     ⚠️ 判定**不在本文件**:构建载荷、三类分支(参数不对 / 未连接 / 发)、回执文案
       全在 `net/action_entry.ts`(零 import、`tests/WS-FND-35-client-entry.test.ts` 有断言);
        键位表在 `net/action_binding.ts`。本文件只做**装配根**:把真会话注进端口。
        —— 把判定留在不可测的入口里,正是本仓反复记的"改坏了没人知道"。 */
  const nativeActionPorts = sessionPorts(() => session);
  const actionEntry = new ActionEntry({
    ...nativeActionPorts,
    sendAction: (intent) => intent.action === 'SLEEP' && phoneRest !== undefined
      ? phoneRest.passSleepSend(() => nativeActionPorts.sendAction(intent))
      : intent.action==='BOUNTY_BOARD'&&intent.op==='TURN_IN'&&typeof intent.questId==='string'&&
        coarsePointer&&touchBountyFrames!==undefined
        ? touchBountyFrames.sendOwnTurnIn(intent.questId,()=>nativeActionPorts.sendAction(intent))
        : nativeActionPorts.sendAction(intent),
    gatherViewBlock: ({ x, y }) => gatherViewBlockAt(x, y),
    seedSowViewBlock: ({ x, y, itemId }) => {
      // Only the original seed form selected by key 4: the content-table
      // markers are the same ones used by the existing phone sow button.
      if (typeof itemId !== 'number' || !/播种|耕种/.test(ITEM_BY_ID.get(itemId)?.note ?? '')) return null;
      const current = session;
      if (current?.state !== 'live') return null; // Keep the old not-connected outcome.
      if (!current.ordinaryActionViewReady || !seeded || handle.store.authorityStale) {
        return '播种：等本次连接的位置和背包同步后再试';
      }
      const foot = authoritativeCenter();
      const target = cellUnder(predictor.pos);
      const own = foot === null ? null : cellUnder(foot);
      // Use the same current foot agreement as the old phone action. The
      // server still owns soil, inventory, permission and placement rules.
      if (own === null || own.x !== target.x || own.y !== target.y || x !== target.x || y !== target.y) {
        return '播种：先在要种的耕地上站稳';
      }
      return null;
    },
    alchemySendGate: (request) => phoneAlchemySendGate?.(request) ?? null,
  }, () => ({ mainlineStep: mainlineView?.step, isTool: toolFlagOf, craftProductName }));
  const actionBinding = createActionBinding({
    entry: actionEntry,
    inputs: {
      /* 合成:`lastItemId` 是"**最近真的碰过的那件**"(回执 `effect` 带回来的)。
         ★ 第七轮审计 P2:`have` 修前恒 `undefined`,而 `craftRequest` 判它**必填**
         (服务端 `craft.ts` 没有按明细的读口)⇒ 「按 N」永远走不到发送 = 死键。
         现在给的是 `net/have_ledger.ts` 按回执增量累出来的**估计值** ——
         漂了就发一条、服务端回 INVALID + 可读理由,总比"按了没有任何反应"强。 */
      craft: () => ({ itemId: lastItemId, have: haveDetail }),
      /* 开箱:取**脚下**那格 —— 箱子是地面实体,站着就能开。 */
      chestCell: () => {
        const me = handle.store.state.players.find((p) => p.id === handle.store.localPlayerId);
        return me === undefined ? { x: undefined, y: undefined } : cellUnder(me);
      },
      /* 派对模式回声:★ 第六轮起**给了** —— `meta.partyMode` 已经有读者
         (`ui/party_hud.ts` 的下标→模式名换算),而服务端 `start_party.ts` 拿它跟
         **模式名**比(`String(declared) !== String(mode)`)⇒ 这里必须回**名字**,
         不能回下标(回下标会被判"不一致")。
         `partyMode === 0`(房间还没选模式)⇒ `undefined` ⇒ 省略这个键 = 不核对
         (不知道就**不声称**,与接线前同一条纪律)。 */
      partyModeEcho: () => partyModeName(handle.store.state.meta.partyMode) ?? undefined,
      /**
       * ★ 第七轮审计 P2:`USE_ITEM`(按 T)此前**没有端口**。
       *
       * `net/action_binding.ts` 的 `EntryInputs.useItem` 是**可选**的,而本文件从没给过它
       * ⇒ 键盘路径按 `{}` 调构建器 ⇒ 恒回"需要 itemId" ⇒ 按 T **永远不发**(死键)。
       * 与 `CRAFT` 同理,物品 id 用「最近真的碰过的那件」(`lastItemId`,来源是回执的 `effect`)。
       * 一件都没有时仍然是"有话说"的拒绝(`actionEntry.status` 会写出来),不是静默。
       *
       * ★ WS-FND-245:手里(最近碰过的那件)是整蛊玩具、半径内有别的玩家时,带上最近那位的 `targetId`
       * (服务端整蛊必须有目标,缺目标不退回「对自己用」)。目标读 `prankNow()`,与提示卡、触屏点击是**同一个**判定,
       * 不各判一遍;不是整蛊玩具 / 半径内没人 / 拿不到权威位置 ⇒ 目标为空 ⇒ 与修前逐位相同(只给 `itemId`)。
       * `prankNow` 在下面才定义:这里是闭包,只在按键时才被调用,那时它早已初始化。
       */
      useItem: () => useItemInputOf(lastItemId, prankNow()),
      ignoreUseItemKeyRepeat: (code) => npcTalkHeldCode === code,
      /*
       * ★ 第十轮(WS-FND-138):四个此前**玩家按不到**的动作,现在有了宿主参数来源。
       * 参数一律取**权威快照**里的东西(最近的生物 / 最近碰过的物品),不编造:
       * - 驯养(`1`):投喂离你最近的那只 —— `petId` 用**实例 id**(`wildlife[].id`),
       *   `mobId` 用**物种 id**;两者是两层,服务端第一次投喂要靠它登记。
       * - 购买(`2`)/ 炼金台(`3`):都用「最近物品」当 itemId(购买 1 件)。
       * - 放自动化件(`4`):走**播种形态**(只给 itemId)——
       *   客户端不持有 `wiring` 的 kind 名单(那是服务端的注册表),编一份就是第二份实现。
       * ⚠️ 给不出参数时**不发**,由入口回一句可读的话(绝不发一条注定被拒的报文)。
       */
      breedTame: () => {
        const me = predictor.pos;
        const w = nearestWildlife(me);
        return { op: 'FEED', petId: w?.id, mobId: w?.mobId, itemId: lastItemId };
      },
      physicalFeedViewBlock: (input) => {
        const current = session, welcome = desktopCraftWelcome, proof = rawOwnActionBag;
        if (current?.state !== 'live') return null; // Keep the ordinary not-connected outcome.
        if (welcome === null || proof === null || proof.welcome !== welcome || proof.bag !== bag ||
            current.store !== handle.store || !current.ordinaryActionViewReady || !current.connectionTerrain.ready ||
            handle.store.authorityStale || !seeded || welcome.session !== current || welcome.epoch !== current.epoch ||
            welcome.roomId !== handle.store.state.roomId || welcome.actorId !== playerId ||
            welcome.actorId !== handle.store.localPlayerId) return '投喂：等本次连接的位置和背包同步后再试';
        if (input.itemId !== lastItemId || !bag.some((b) => b.id === input.itemId && Number.isSafeInteger(b.count) && b.count > 0)) {
          return '投喂：先选当前背包里的物品';
        }
        const own = authoritativeCenter(), pose = predictor.pos;
        if (own === null || ![own.x, own.y, pose.x, pose.y].every(Number.isFinite)) return '投喂：等本人位置同步后再试';
        const near = nearestWildlife(own), predicted = nearestWildlife(pose);
        // PLAY's key 1 names the nearest actual instance, not a different
        // animal chosen from retained authority or a diverging predicted foot.
        if (near === null || predicted === null || ![near.d, predicted.d].every(Number.isFinite) ||
            input.petId !== near.id || input.petId !== predicted.id || input.mobId !== near.mobId || input.mobId !== predicted.mobId ||
            handle.store.state.wildlife.filter((w) => w.id === near.id).length !== 1) {
          return '投喂：等当前最近的生物明确后再试';
        }
        return null; // No new distance, food, taming or server permission rule.
      },
      buyItem: () => ({ itemId: lastItemId, qty: 1 }),
      useAlchemyFurnace: () => ({ itemId: lastItemId }),
      /* ⚠️ 目标格必须是**整数格**:`predictor.pos` 是浮点(如 12.53),直接传会被
         构建器的整数守卫拒掉(`PLACE_AUTOMATION 需要 x / y(整数)`),而玩家看到的是
         "按了 4 没反应" —— 这就是"修好了一半"的典型。用 `cellUnder`(与开箱同一口径)。 */
      placeAutomation: () => {
        const cell = cellUnder(predictor.pos);
        return { x: cell.x, y: cell.y, itemId: lastItemId };
      },
      /* ★ WS-FND-154:采集(`5`)—— 目标是**面前那格**,与 `Q`/`E` 同一个 `cellInFront`
         口径(`net/action_target.ts` 的朝向说明)。客户端**不判**「那一格能不能采」:
         可采集性(内容表 §3.1 自然资源)/ 工具族词条 / 采集半径三件事只在服务端
         `net/actions/gather.ts` 一处判 —— 快照里也没有格子物件数据可判。 */
      gather: () => {
        const me = authoritativeCenter();
        return me === null ? {} : cellInFront(me, facing);
      },
    },
  });
  /* 键位:薄绑定。`window` 满足结构化目标 `KeyEventTarget`,不需要 jsdom 也照样能驱动。 */
  const detachActionKeys = actionBinding.attachKeyboard(window);

  /* ★ WS-FND-151:模式面板选中某一档 ⇒ 发 `SET_PARTY_MODE`。

     本文件是**装配根**(持有 `session` 与 `actionEntry`),而 `three/boot.ts` 两个
     都没有 ⇒ 端口在这里注入(与 `setPoseSource` 同一条手法)。选中的档位来自
     `ui/party_panel.ts`(名字/规则来自冻结层 `PARTY_MODES`),报文由
     `net/action_entry.setPartyMode` 走**同一条**三支分流(参数不对 / 未连接 / 发)。
     ⚠️ 不是开局:`V`(`START_PARTY`)仍只开"房间已选"的模式。 */
  handle.setPartyModeSink((mode: number, key: string): string => {
    const out = actionEntry.setPartyMode({ partyMode: key });
    lastAction = out.status;
    return out.sent ? out.status : `${out.status}(第 ${String(mode)} 档)`;
  });

  /* ═══ ★ WS-FND-184:地形块存储 —— **本文件持有,再传给会话** ═══
   *
   * ## 为什么必须由本文件持有(与会话的 `store` 逐字同一理由)
   * `boot()` 那一侧的建面读的是它**自己**的 mesh 表,而块字节写进的是**这个**对象
   * (`session` 只会把块写给它自己的 `opts.chunks`)。若让会话内部自建一个,症状是
   * 「服务器发了、屏幕上还是本地设计图」—— 而两个存储各自都"正常工作",
   * 没有任何一处会报错。这正是本仓反复记的「两处都对、合起来不对」。
   *
   * ## 为什么单机模式(`?server=off`)也建一个
   * 它零 DOM、零 three,不连服务器时只是一个空 Map(不订阅、不轮询)
   * ⇒ 少一条"联机才有"的分支,也少一个"哪天才初始化"的空指针风险。
   */
  const chunkStore = new ClientChunkStore();
  const firstPick = createFirstPickTrail();
  const firstAltarLeg = createFirstAltarTrail(BOBO_FIRST_COURT, ALTAR_USE_RANGE);
  // Even two welcomes between paints must wait for the next personal step.
  let stepsAtWelcome = 0;
  // Keep the real accepted welcome separate from room/player fields in render snapshots.
  const withDesktopCraftWelcome = (events: SessionEvents): SessionEvents => ({
    ...events,
    onWelcome(w) {
      events.onWelcome?.(w);
      const current = session;
      stepsAtWelcome = current?.mainlineFrames ?? 0;
      // A same-socket welcome can retain the old quest map until its own
      // ledger frame. Do not treat that retained entry as a new acceptance.
      firstPick.reset(bag, npcQuestProgress, npcList);
      desktopCraftWelcome = current !== null && typeof w.roomId === 'string' && w.roomId !== '' &&
        typeof w.playerId === 'string' && w.playerId !== ''
        ? { session: current, epoch: current.epoch, roomId: w.roomId, actorId: w.playerId } : null;
      originalTownStorageWelcome=null; // A repeated welcome is not new physical own storage proof.
      // CRAFT receipts have no welcome tag. A second welcome on this physical socket cannot relabel them.
      if (current !== null && (craftLabelLink === null || craftLabelLink.session !== current ||
          craftLabelLink.epoch !== current.epoch)) {
        craftLabelLink = { session: current, epoch: current.epoch, firstWelcome: desktopCraftWelcome };
        if (desktopCraftWelcome !== null) {
          // Only this new physical first welcome can revisit old board absence.
          bountyAvailable = true;
          lastBountyPollMs = null;
          if(w.originalTownOwnStorage===TOWN_STORAGE.version&&desktopCraftWelcome.roomId==='play')
            originalTownStorageWelcome=desktopCraftWelcome;
        }
      }
    },
    onState(state, detail) {
      if (state !== 'live') { desktopCraftWelcome = null; originalTownStorageWelcome=null; }
      // A new welcome (even on the same wire) or a departure retires prior views.
      onMobileBackpack?.(null);
      touchBountyFrames?.retire();
      events.onState?.(state, detail);
      originalTownStorage?.update();
    },
    onInventory(inv) {
      const owner = desktopCraftWelcome;
      try { events.onInventory?.(inv); }
      finally {
        try { touchBountyFrames?.inventory(inv.items); }
        finally {
          if (desktopCraftWelcome === owner) {
            onMobileBackpack?.(inv);
            if (desktopCraftWelcome === owner) observeBoboPrepInventory?.(inv);
          }
        }
      }
    },
  });

  if (url !== null) {
    session = createSession({
      url,
      /* ★ 复用 boot 的 store —— 别让两个 store 各写各的(见上) */
      store: handle.store,
      /* ★ WS-FND-184:同一个纪律再走一遍 —— **块存储**也必须用本文件这一个。
         选项名就是 `SessionOptions.chunks`(见 `session.ts` 的 `opts.chunks ?? new ...`),
         与类型名 `ClientChunkStore` 不是一回事:写错**选项名** TS 会当场报错,
         而名字写对、传错**对象**则不会(那才是静默形态)。 */
      chunks: chunkStore,
      /* G106:账号会话令牌每次握手(含重连)现取;没登录回 null ⇒ 握手不带它,由服务端回 `AUTH_REQUIRED`。 */
      accountSession: () => loadAccount(identityStore, url)?.session ?? null,
      /* ★ WS-FND-113 第 4 处:被动断开 ⇒ 自动重连(主动 `close()` 不重连)。
         没有它,"重连路径"在生产里根本不存在,那一堆复位也就无从触发。
         ★ WS-FND-167:1500 是**退避基数**(不再是固定间隔)—— 间隔按
         `backoffDelayMs(次数, 基数, 上限 30s, 倍率 2)` 指数增长并封顶,
         死服务不再每 1.5s 无限空转;成功 `open` 后退避计数归零。 */
      autoReconnectMs: 1500,
      /* ★ WS-FND-167 缺口 1:连接 / 握手都**具名超时** —— 黑洞端口连事件都不来,
         不设超时的话状态会永久停在 `connecting`,界面上永远写着"连接中"。 */
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
      handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
      reconnectMaxMs: RECONNECT_MAX_MS,
      reconnectFactor: RECONNECT_FACTOR,
      events: withDesktopCraftWelcome({
        /* 帧到达:渲染循环自己在读 `handle.store`,这里**不需要**触发重画。
           只把"坏包/空帧"留痕,便于自检脚本读。 */
        onFrame: () => {
          if (bossHudPick !== null) readPreferredBossHud();
          /* 渲染循环仍每帧自读 store */
        },
        /* ═══ ★ WS-FND-184:地形块到了 ⇒ **交给 boot 建面**(改前这里没有消费者) ═══
         *
         * ## 改前是什么样
         * `session` 已经解完地形帧、块字节也写进了块存储,然后就**停在那里** ——
         * 屏幕上的地形一直是 `buildDesignChunks()` 在本地重算的那张设计图。
         * ⇒ 玩家盖的墙 / 拆的块**一个字节都到不了屏幕**,而没有任何东西会红。
         *
         * ## 三行的顺序不能换
         * ```text
         * 1 store.dirty()           重建**之前**读(重建完就清,脏标记是消费型的)
         * 2 applyTerrainChunks()    只重建这些脏块(首帧则整表对齐,见 planTerrainRebuild)
         * 3 store.clearDirty()      必须在重建**之后** —— 漏了它表现为"每帧重建同一批"
         * ```
         * ⚠️ 用事件里的 `store` 而不是外层的 `chunkStore`:两者是**同一个对象**
         *   (`session` 只会在 `opts.chunks` 缺省时自建),从事件里取等于顺手证明了接线。
         */
        onTerrain: ({ store }) => {
          const dirty = store.dirty();
          const r = handle.applyTerrainChunks(store.chunks(), dirty);
          store.clearDirty();
          lastTerrainNote = `地形 块 ${store.size}(本帧脏 ${dirty.length})`
            + ` ⇒ 重建 ${r.rebuilt} / 屏上共 ${r.total}`
            + (r.full ? '(首帧整表对齐)' : '')
            + (r.fallback ? '(无块 ⇒ 仍是设计图占位)' : '');
        },
        /* ═══ ★ WS-FND-188:NPC 表到了 ⇒ **交给 boot 摆立牌**,并留在本文件给按键判定 ═══
         *
         * ## 改前是什么样
         * 服务端根本没有这一帧(`NPCS` 只活在自己那个文件里),客户端也一个字段都没收到
         * ⇒ 世界里那 4 个人**看不见、点不到**,而没有任何东西会红(连接是 live、
         * 快照照常到、画面也在动)。
         *
         * ## 两件事必须**同时**做(漏一件的表现各不相同)
         * ```text
         * handle.setNpcs(npcs)  ⇒ 立牌摆出来(看得见)
         * npcList = npcs        ⇒ 按 T 时知道身边是谁(点得到)
         * ```
         * 只做前者:看得见但按 T 判定用一份空表 ⇒ 永远走 `USE_ITEM`(死键);
         * 只做后者:按 T 能发,但屏幕上没有人 ⇒ "我在跟谁说话"没人答得上来。
         *
         * ⚠️ 用事件里的 `npcs` 而不是去问 `session.lastNpcs`:后者不存在 ——
         *   每一帧都是**整表**,推送即事实(握手一帧;主世界居民走位后服务端再发更新帧,见 WS-FND-222,
         *   每次整表替换 `npcList`;与地形"分批"不同,见 `session.onNpcs`)。 */
        onNpcs: (npcs) => {
          npcList = npcs;
          handle.setNpcs(npcs);
          lastNpcNote = `NPC 表到了:${npcs.length} 个`
            + (npcs.length === 0 ? '(这个世界没有人 —— 不是"帧没到")' : '');
        },
        /* ★ WS-FND-228(G13):地面掉落物表到了(整表,含空表)⇒ 记下来给提示卡用,并交给 boot 画立牌。
           漏掉后者:提示卡说「按 F 拾取」、地上却什么都看不见;漏掉前者:地上看得见、却没有任何提示。 */
        onGround: (items) => { groundList = items; handle.setGroundItems(items); },
        /* ★ WS-FND-231(G10):Boss 站位表到了(整表,含空表)⇒ 记下来给「攻」选目标用,并交给 boot 画立牌。
           漏掉后者:Boss 召出来了、屏幕上却只有一条血条;漏掉前者:看得见 Boss、点「攻」却只会去打小怪。 */
        onBossAt: (items) => {
          bossList = items; handle.setBossPlaces(items);
          if (bossHudPick !== null) readPreferredBossHud();
        },
        /* ★ WS-FND-284(G19-⑨):居民固定差事的逐玩家进度到了(整表替换)⇒ 记下,boot 逐帧经 `setNpcQuestOfferSource` 读它折叠头顶的叹号 / 问号。
           漏掉这一行:进度永远到不了头顶,叹号照旧恒亮(完成后、材料不够时都亮)。 */
        onNpcQuests: (progress) => { npcQuestProgress = progress; },
        /* ★ WS-FND-397(L6 / G48):新居民头顶标记到了(整表替换)⇒ 记下并记主人(收帧那一刻的 `playerId`),boot 逐帧经 `setNpcStoryOfferSource` 读它折叠头顶的叹号 / 问号。
           漏掉这一行:16 位新居民头顶永远没有标记,65 条新差事只能靠走近按 E 发现(G48)。 */
        onNpcStory: (p) => { npcStoryProgress = p; npcStoryOwner = playerId; },
        /* ★ WS-FND-311(G27):主线进度视图到了(整份替换)⇒ 记下,逐帧经 `planMainlineHud` 画成 HUD 上的一行字。
           漏掉这一行:服务端的主线进度永远到不了屏幕,玩家看不到「现在该做什么」。 */
        onMainline: (view) => { mainlineView = view; },
        /* ★ WS-FND-254:服务端昼夜钟点到了(握手后第一帧 `first=true`,之后约 5Hz)⇒ 原样交给 boot 的服务端钟。
           漏掉这一行:服务端的钟点永远到不了屏幕,天色仍由本地占位钟走,与服务端夜行怪出没的时段对不上
           (屏幕上是白天、怪却按夜里刷)。`first` 不能丢:boot 靠它在断线重连后的第一帧直接对齐,而不是慢慢追。 */
        onClock: (hour, first) => { handle.setServerClockHour(hour, first); },
        onOriginalValleyCrabRings: (frame) => { handle.setOriginalValleyCrabRings(frame); },
        /* 攻击拒因与本人真扣血都读当前连接的回执，快照只负责场上血条。 */
        onAttackResult: (r) => {
          const line = describeAttackFeedback(r);
          if (line !== '') {
            lastHit = line;
            pendingHit = line;
          }
        },
        /* ★ WS-FND-239(G10):服务端给玩家读的一句话到了(Boss 击败结算:名字 / 经验 / 升级 / 战利品样数)⇒ 记下并把序号加一,
           飘字条按序号判断有没有新话(不比文本:连着两场击败的话可能一字不差,比文本会吞掉第二句)。
           一帧多句用空格连起来(几场击败攒在一起时一次读完)。 */
        onNotice: (lines) => {
          lastNotice = lines.join(' ');
          noticeSeq += 1;
        },
        /* ★ 第十轮 P3:**拒因不许被 close 盖掉**。修前这里只对 `'failed'` 告警,
           而服务端的拒绝随即把状态推成 `'closed'`(带同一条拒因)⇒ 「为什么被拒」
           只留在一次瞬时 `failed` 上,现场只剩「断了」。⇒ `closed` 带 detail 时也打。
           ★ WS-FND-167:同一句话也进 HUD(`lastStateDetail`)—— 超时/拒因/版本不符
           都不再只在控制台里(界面上必须读得到"到底卡在哪一步")。 */
        onState: (s, detail) => {
          retireFeedback();
          // Every actual welcome/link transition retires only this old
          // optional own receipt, even a new welcome on the same socket.
          retireOwnFinaleDiary?.();
          bossHudPick = null;
          handle.setOriginalValleyCrabRings(null);
          if (s === 'live') {
            // A new welcome does not carry the previous connection's resident story marks.
            npcStoryProgress = null;
            npcStoryOwner = null;
          }
          if (s === 'live') stickTap = null; // 新欢迎不沿用上一轮手势的轻点资格。
          // Every accepted welcome, even another on the same socket, retires its painted recipe choices.
          retireDesktopCraft?.(s === 'live');
          if (s === 'live') onAlchemyWelcomed?.();
          if (s === 'closed' || s === 'connecting' || s === 'failed') onAlchemyLinkLost?.();
          // The accepted welcome and every departure from live retire previous ownership.
          merchantOwner = null;
          paintMerchantShelf?.();
          // 收起的是上次对话的回执卡，不清个人差事进度。
          if (s === 'closed' || s === 'connecting' || s === 'failed') onNpcDialogueLinkLost?.();
          /* ★ WS-FND-294(改正 WS-FND-284 的旧说法):断线 / 重连中 / 失败**不再**在这里清空居民差事进度。
             284 当时的理由是「重连(也可能换了人 / 服务端重启)后旧进度不能留着说话,帧到之前回到『有差事就亮叹号』更诚实」;
             实测它的代价是:同一个玩家断线重连的窗口里(断线 → 退避 → 拨号 → welcome → 握手的 `npcQuests` 帧,真浏览器读数约 2 秒),
             已交付的居民全部重新亮起叹号,玩家肉眼可见。现在的裁决挪到 `onWelcome`(见那里):
             同一个 playerId ⇒ 旧进度留到握手帧整表替换它(窗口里显示断线前的进度);换了人 ⇒ 清空。
             断线这一刻还没见到新身份,无从判断是不是同一个人,所以这里一律不动。
             与「取舍②」的关系:帧未到 / 断线 / 无读口 ⇒ 回落成叹号,这一条只收窄「同一玩家的断线重连」;
             首次进房(进度从没到过)与无读口的回落不变。已接受的代价:服务端重启丢账本时,窗口里仍显示断线前的进度,直到握手帧(空表也发)替换它。 */
          if (detail !== undefined && detail !== '') lastStateDetail = detail;
          if (s === 'failed' || (s === 'closed' && detail !== undefined)) {
            console.warn(`[session] ${s}:`, detail);
          }
        },
        /* ★ WS-FND-167:重连排程 ⇒ 界面显示"第几次、多久后"。
           修前只有"断了"这一个事实 ⇒ 状态条永远在转,玩家不知道还要等多久。 */
        onRetryScheduled: ({ attempt, delayMs }) => {
          lastStateDetail = `第 ${attempt} 次重连已排程:${(delayMs / 1000).toFixed(1)}s 后重拨`;
        },
        /* ★ 第十轮 P3:`session` 的 `onReject` / `lastReject` / `rejectedFrames`
           三个出口此前在客户端**零消费者**。现在接上,并做**分档**:
           `WORLD_REJECTED`(世界侧回退权威坐标)是**游戏内事件**——「原地不动」,
           不是连接级失败;其余(反作弊/入场)才按失败告警。 */
        onReject: (r) => {
          /* ★ WS-FND-300:先重锚、再分档(下面的分档分支里有 `return`,放后面就吃不到)。
             `kind:'MOVE'` 的拒收回执(`WORLD_REJECTED` / `AC_REJECTED`)带被拒包的 `seq` 与权威坐标,
             预测器据此把基准拉回权威;否则一包被拒之后上行位置 = 权威 + 在途步长 ≥ 2 步 > 单包上界,
             包包被拒、自我维持(复活 / 击退后「在发、位置不动」的吸收态)。
             其余 reject(握手 / 入场)不带这两个字段,`onRejected` 会当坏帧忽略。 */
          predictor.onRejected(r);
          const code = r.code ?? r.kind ?? 'UNKNOWN';
          if (code === 'WORLD_REJECTED') {
            lastReject = '移动被世界侧拒收 ⇒ 回退权威坐标(非反作弊)';
            return;
          }
          if (code === 'AC_REJECTED') {
            lastReject = '移动被反作弊拒收 ⇒ 回退权威坐标(游戏内事件,不是连接级失败)';
            return;
          }
          if (code === 'AUTH_REQUIRED') {
            /* G106:没登录或会话失效。先关会话停掉自动重连(主动 `close()` 不重连),再弹登录框;
               登录成功后刷新页面,让 userId 和令牌从头走一遍。 */
            lastReject = '要登录账号才能进房';
            loginRequired = true;
            session?.close();
            openAccountPanel(
              async (route, name, password, invite, email) => {
                const reply = await requestAccount(url, route, name, password, invite, email);
                /* 令牌存不下就不能当登录成功:刷新后它就丢了,登录框会一直弹。 */
                if (reply.ok && !saveAccount(identityStore, url, reply.account)) return { ok: false, error: 'NO_STORAGE' };
                return reply;
              },
              () => { window.location.reload(); },
            );
            return;
          }
          lastReject = `服务端拒绝 ${code}:${r.reason ?? '没给理由'}`;
          console.warn('[session] 拒绝:', lastReject);
        },
        /* ★ WS-FND-113 第 4 处:`epoch >= 2` = 这一次 open 是**重连** ⇒
           先把整条本地预测链复位,再让新一代命令从 seq=1 出发。 */
        onOpen: (epoch) => {
          firstPick.reset(bag, npcQuestProgress, npcList);
          if (epoch > 1) resetLocalChain();
        },
        onWelcome: (w) => {
          /* ★ WS-FND-294:重连握手的 welcome 到了 ⇒ 先裁决上一个连接留下的居民差事进度还算不算数,**再**记下新 playerId
             (顺序反了 = 永远拿新 id 比新 id,换人也会留着上个人的进度)。同一个玩家(playerId 没变)⇒ 原样留着,
             直到随后的 `npcQuests` 握手帧整表替换它;换了人 ⇒ 清空,回落成「有差事就亮叹号」。 */
          npcQuestProgress = foldProgressOnWelcome(npcQuestProgress, playerId, w.playerId);
          playerId = w.playerId;
          console.info(`[session] 已加入房间 ${w.roomId}(玩家 ${w.playerId})`);
        },
        /* ★ WS-FND-317:握手帧 `collision` 为真(服务端开着地形碰撞,只有主世界)⇒ 预测带同一份 `slideMove`;否则撤掉(纯运动学)。
           重连后的新 welcome 再调一次,按最新一帧覆盖。刻意放在 `onWelcome` 体外:那一段被 WS-FND-294 / 305 整段摘出执行。 */
        onTerrainCollision: (on) => predictor.setTerrain(on ? terrainSlideOf(cellReaderOf(chunkStore)) : null),
        /* ★ 2026-11-14:动作回执。三件事:
           1 变成玩家能读的一句话(分类不同,话不同 —— 见 `action_target.ts`);
           2 **记下那次动过的物品 id** —— 快照里没有背包明细,而回执的 `effect`
             是唯一"玩家真的碰过这件东西"的真值来源(下一步动作用它);
           3 ★ 2026-11-15:同一份回执也递给**动作入口**(`net/action_entry.ts`)——
             它给五个新动作(CRAFT / SLEEP / OPEN_CHEST / USE_OWN_CHEST / START_PARTY)
             翻出**带动作名**的一句话。四条失败分类在那里是**四句不同的话**,
             而 `action_target.ts` 的键位表里没有这五个动作(它只管建造/拆/丢/捡)
             ⇒ 少这一路,被拒就又是"按了没反应"。 */
        /* 背包以服务端为准:收到明细后,手持物品由玩家在快捷栏上选,
           选中的那件没了才自动换成包里第一件。 */
        onInventory: (inv) => {
          bag = Object.entries(inv.items)
            .map(([k, v]) => ({ id: Number(k), count: v }))
            .filter((b) => Number.isInteger(b.id) && b.id > 0 && b.count > 0)
            .sort((a, b) => a.id - b.id);
          bagCapacity = inv.capacity;
          bagFromServer = true;
          const rawWelcome = desktopCraftWelcome;
          rawOwnActionBag = rawWelcome !== null && parseOwnInventory(inv.items, inv.capacity, inv.names) !== null
            ? Object.freeze({ welcome: rawWelcome, bag }) : null;
          haveDetail = Object.fromEntries(bag.map((b) => [String(b.id), b.count]));
          if (!bag.some((b) => b.id === lastItemId)) lastItemId = bag[0]?.id ?? 0;
          /* 服务端补发的奇物名字表(只含背包里的奇物);`alchemyPanel` 在下面才创建,背包帧是异步到的,那时早已初始化。 */
          if (inv.names !== undefined) alchemyPanel.learnNames(inv.names);
        },
        onActionResult: (r) => {
          // Correlated selected own storage replies are never old anonymous chest actions.
          if(originalTownStorage?.onActionResult(r)===true||isOriginalTownOwnStorageResult(r))return;
          // A failed turn-in or the original own-payment hold is not a
          // confirmed old bounty row. Hide the desktop head facts until a
          // new real LIST; the ordinary inventory stream remains unchanged.
          if (!coarsePointer && r.ok === false && r.kind === 'INVALID' &&
              ((r.action === 'BOUNTY_BOARD' && r.reason === 'BOUNTY_TURN_IN_FAILED') ||
               r.reason === '本人悬赏付款结果待核，不要重做')) {
            touchBountyFrames?.listed([], false);
          }
          // The same actual old no-redo refusal must retire a phone's
          // actionable own row, not just desktop facts. Do not infer a
          // settlement or correlate an arbitrary denied action.
          if(coarsePointer&&r.ok===false&&r.kind==='INVALID'){
            if(r.reason==='本人悬赏付款结果待核，不要重做')touchBountyFrames?.rejectedOwnTurnIn(true);
            else if(r.action==='BOUNTY_BOARD'&&r.reason==='BOUNTY_TURN_IN_FAILED')
              touchBountyFrames?.rejectedOwnTurnIn(false);
          }
          if (r.action==='CRAFT' && r.effect?.worksiteOp===ORIGINAL_TOAST_RELIGHT) {
            const pending=pendingOriginalOvenRelight, effect=r.effect;
            if (pending===null||effect===undefined||pending.owner!==originalOvenWelcome(false)||effect.ovenRelightRef!==pending.ref) return;
            clearOriginalOvenRelight(pending);
            const {id,x,y}=ORIGINAL_TOAST_OVEN;
            const confirmed=r.ok===true&&r.kind==='OK'&&effect.id===id&&effect.x===x&&effect.y===y&&
              effect.fireOut===false&&typeof effect.changed==='boolean';
            lastNotice=confirmed ? (effect.changed===true ? '姜饼糖屋的炉火重新点着了。' : '炉火本来就亮着。') :
              (r.ok===false&&typeof r.reason==='string' ? r.reason : '炉火结果暂未确认，请在炉旁重新查看。');
            lastAction=lastNotice;
            noticeSeq+=1;
            return;
          }
          // An untagged alchemy reply needs the one actual send on this admitted phone link.
          if (r.action === 'USE_ALCHEMY_FURNACE' && phoneAlchemyReceipt?.(r) === false) return;
          // A correlated shelf reply is never an old hotkey buy, a local grant or quest progress.
          if (merchantShelf?.onActionResult(r) === true ||
              (r.action === 'BUY_ITEM' && (r.effect?.kind === 'merchant-catalog' || r.effect?.kind === 'merchant-purchase'))) return;
          lastAction = describeActionResult(r);
          actionEntry.onActionResult(r);
          /* 炼金回执(含被拒)都递给触屏炼金面板:被拒也要让它的轮询停下。`alchemyPanel` 在下面才创建,回执是异步到的,那时早已初始化。 */
          if (r.action === 'USE_ALCHEMY_FURNACE') alchemyPanel.onResult(r);
          if (r.action === 'SLEEP') phoneRest?.receive(r);
          /* ★ WS-FND-269:悬赏回执。LIST 成功 ⇒ 整体替换板面(面板与头顶标识共用 `bountyRows`);「这个世界没有板」⇒ 停轮询;
             ACCEPT / TURN_IN 的话走飘字序号(连续两句相同文案也不会被吞);成功的接取 / 交付要立刻再要一次板面。
             `bountyPanel` 在下面才创建,回执是异步到的,那时早已初始化(与 `alchemyPanel` 同一写法)。 */
          if (r.action === 'BOUNTY_BOARD') {
            const got = bountyReceiptOf(r, (id) => alchemyPanel.nameOf(id));
            const e = r.effect;
            if (got.rows !== null) {
              const rows = got.rows;
              bountyRows = rows;
              if (touchBountyFrames === undefined || !coarsePointer) bountyPanel.setRows(rows);
              if (touchBountyFrames !== undefined) {
                // Reject an incomplete list instead of letting the old general
                // parser turn malformed mine/lock bits into false on a hot button.
                const known = r.ok === true && r.kind === 'OK' && e?.op === 'LIST' && e.n === rows.length &&
                  (e.trunc === 0 || e.trunc === 1) && typeof e.now === 'number' && Number.isFinite(e.now) &&
                  rows.every((row, i) => {
                    const mine = e[`q${i}_mine`], lock = e[`q${i}_lock`], expiry = e[`q${i}_exp`];
                    return (mine === 0 || mine === 1) && (lock === 0 || lock === 1) &&
                      typeof expiry === 'number' && Number.isFinite(expiry) && expiry > 0 &&
                      Number.isFinite(row.leftMs) && row.npcId !== '' && Number.isSafeInteger(row.itemId) &&
                      Number.isSafeInteger(row.need);
                  }) && new Set(rows.map((row) => row.questId)).size === rows.length;
                touchBountyFrames.listed(rows, got.unavailable || known);
              }
            }
            if (r.ok === true && r.kind === 'OK' && (e?.op === 'ACCEPT' || e?.op === 'TURN_IN') &&
                typeof e.questId === 'string' && e.questId.length > 0 && e.questId.length <= 64 &&
                typeof e.npcId === 'string' && e.npcId !== '') {
              touchBountyFrames?.applied(e.questId, e.npcId);
            }
            if (got.unavailable) bountyAvailable = false;
            if (got.text !== '' && (!got.unavailable || bountyPanel.isOpen())) { lastNotice = got.text; noticeSeq += 1; }
            if (got.refreshList) actionEntry.bountyBoard({ op: 'LIST' });
          }
          const e = r.effect;
          if (e !== undefined && !bagFromServer) {
            const id = e.objId ?? e.itemId;
            if (typeof id === 'number' && Number.isFinite(id)) lastItemId = id;
          }
          /* ★ 第七轮审计 P2:回执里的**增量**落进明细账本 —— `CRAFT` 的 `have` 就是它。
             被拒的回执(`ok === false`)不落账:它没有改动背包(见 `have_ledger.ts`)。 */
          if (!bagFromServer) {
            haveDetail = applyReceiptToHave(haveDetail, { action: r.action, ok: r.ok, effect: r.effect });
          }
          /* ── ★ WS-FND-188:`NPC_TALK` 的台词回来 ⇒ 显示在 HUD 一行 ──
           *
           * 台词**不是**客户端拼的文案,而是服务端按任务状态选的(`dialogue.talk`);
           * `npcTalkTextOf` 只把 `{npc, line}` 拼成一行(纯函数,判据直接喂 effect)。
           * ⚠️ 被拒(`ok === false`)时**不**写这一行:那会留下上一句话,
           *   看起来像"这次也说成功了"(与 `have_ledger` 不落被拒回执同一条纪律)。 */
          if (r.action === 'NPC_TALK' && r.ok) {
            if (r.kind === 'OK') firstPick.observeTurnIn(npcPromptWelcome(), r.effect);
            const said = npcTalkTextOf(r.effect);
            if (said !== '') {
              lastNpcTalk = said;
              handle.showTalk(said);
            }
            /* ★ WS-FND-521(pnl):同一条成功回执再喂给任务面板(它自己判断是不是搭话回执、有没有差事;不是就原样不动)。 */
            // An optional original diary result is shown alongside this same
            // receipt only on the currently accepted native owner view. The
            // old per-action dispatcher already received the actual socket
            // response; never infer a diary from quest or inventory progress.
            const ownSession=session,ownWelcome=r.ok===true&&r.kind==='OK'&&r.reason===undefined?npcPromptWelcome():null,
              ownActor=playerId,ownRoom=handle.store.state.roomId,ownEpoch=ownSession?.epoch;
            const ownCurrent=()=>ownSession!==null&&session===ownSession&&ownSession.state==='live'&&
              ownSession.ordinaryActionViewReady&&ownSession.store===handle.store&&ownSession.epoch===ownEpoch&&
              ownWelcome!==null&&npcPromptWelcome()===ownWelcome&&typeof ownActor==='string'&&ownActor!==''&&
              playerId===ownActor&&handle.store.localPlayerId===ownActor&&ownRoom!==''&&handle.store.state.roomId===ownRoom;
            npcPanel.onTalk(r.effect,ownCurrent()?ownCurrent:undefined);
          }
        },
      }),
    });
    handle.setNativeBossWarningLinkReady(() => session?.connectionTerrain.ready === true);
  }

  /* WASD → InputCmd → 本地预测 → 上行(2026-11-14,task-83 选乙)。
     固定 32Hz:`predictStep` 的位移是 `v_max * DT`,而 DT 是服务端权威常数 ——
     跟着渲染帧走会让 60Hz 与 30Hz 的机器角色速度不同,且不报错。

     ★ WS-FND-23 更新:WASD 现在**只**驱角色。相机跟随**权威位置**
     (`three/boot.ts` 每帧一次 `net/camera_follow.ts` 的 `stepCamera`),
     所以「角色不会走出画面」不再依赖按键。旧写法里「WASD 顺手平移相机」那半
     已经删掉(`boot.ts` 的 `pan.x += ...` 没了)—— **别把它加回来**:
     相机与角色共用一批按键时,跟随会重新退化成**巧合**(输入一变就失效、且不报错)。 */
  /* ── 攻击与 HUD(2026-11-14:让「能玩」在屏幕上可见)── */
  const statusEl = document.getElementById('status');
  /* ── ★ WS-FND-167:加载指示 + 面板文本镜像(a11y)──
     修前两件事都不可见:
     ```text
     a 图集加载失败只进 `summary()` ⇒ 屏幕上只是"背包格变色块",**原因读不到**;
     b 面板全画在 canvas 上 ⇒ 读屏器零可达、键盘 Tab 一个面板都到不了。
     ```
     ⇒ 这里各接一条:加载指示读 `summary()`(`atlasOk` / `atlasErr`),镜像面板读
     **同一串** HUD 文本(`ui/a11y.ts` 的 role/aria-label/Tab 可达 + 字号/对比度常量)。 */
  const bootStatusEl = document.getElementById('bootstatus');
  const hintEl = document.getElementById('hint');
  const a11y = createA11yMirror();
  /* ── 玩家 HUD 与诊断面板的开关 ──
     诊断面板(#status / #hint / #hud / 镜像面板 / 画布上的急行清单与键位条)默认收起:
     它们是给排障用的,盖住半个屏幕时玩家看不到世界。` 键或 `?debug=1` 打开。
     收起用的是 `body.debug` 这个类(样式在 index.html),元素与文本照常更新。 */
  /* 排障钩子:控制台里直接读权威快照(与 `__spriteDebug` 同类,只读)。 */
  (window as unknown as { __store?: unknown }).__store = handle.store;
  /* 主输入是触屏(手指)时,提示卡写「点这里」而不是「按 T」:手机上没有 T 键。
     `matchMedia` 不存在(node 断言环境)⇒ 按键盘设备处理。 */
  const coarsePointer = typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;
  if (coarsePointer && session !== null) {
    // Current full on-wire backpack only. No hint counts, catalog defaults
    // or old actor data can enter the existing mobile backpack panel.
    let latestFrame: object | null = null;
    onMobileBackpack = (inv) => {
      const current = session, owner = desktopCraftWelcome, pin = inv === null ? null : {};
      latestFrame = pin;
      const stillCurrent = (): boolean => pin !== null && latestFrame === pin &&
        owner !== null && desktopCraftWelcome === owner && current === session && current?.connectionTerrain.ready === true &&
        craftLabelLink?.firstWelcome === owner && owner.session === current && owner.epoch === current.epoch &&
        owner.actorId === handle.store.localPlayerId;
      const snapshot = inv !== null && stillCurrent() ? parseOwnInventory(inv.items, inv.capacity, inv.names) : null;
      originalTownStorageBag=owner!==null&&owner===originalTownStorageWelcome&&snapshot!==null&&stillCurrent()
        ?Object.freeze({owner,snapshot,proof:readOriginalTownStorageInventoryProof(inv?.originalTownOwnStorage),stillCurrent}):null;
      handle.setMobileBackpack(snapshot !== null && stillCurrent() ? Object.freeze({ snapshot, stillCurrent }) : null);
      // Consume this exact selected tagged full INV before a later ordinary
      // inventory frame can replace the current snapshot; no poll or action.
      const selectedBag=originalTownStorageBag;
      if(selectedBag?.proof&&selectedBag.stillCurrent())originalTownStorage?.update();
    };
    onMobileBackpack(null);
  }
  if (coarsePointer && session !== null) observeBoboPrepInventory = recordOriginalBoboPrepInventory;
  const gameHud = createGameHud();
  /**
   * ★ WS-FND-257:**权威位置**的唯一取数点 —— 提示卡文案、点击动作、键盘 T 的整蛊目标读的都是它,
   * 不再有第二处 `telegraphCenterOf`。修前提示卡的 NPC / 地面 / 祭坛三项读 `paintStatus` 的 `pos`(预测器的预测位置),
   * 点击读权威位置:预测位置在被挡住 / 回弹时与权威位置差出一两格,卡片写「整蛊」的同一帧点击却发 `NPC_TALK`。
   * 拿不到(`null` = 第一帧还没到)⇒ 决策一律 `none`,不猜。
   */
  const authoritativeCenter = (): { x: number; y: number } | null => {
    const c = telegraphCenterOf(handle.store.state, handle.store.localPlayerId);
    return c === null ? null : { x: c.cx, y: c.cy };
  };
  // A current own pose may be displayed over the deliberately retained old
  // world. This is a local map-evidence warning, never a collision or action
  // decision. A missing chunk can also be genuine sparse world data.
  const footTerrainUnconfirmedNow = (): boolean => {
    const current = session, owner = desktopCraftWelcome;
    if (current === null || owner === null || current.state !== 'live' ||
        current.connectionTerrain.ready !== true || owner.session !== current ||
        owner.epoch !== current.epoch || craftLabelLink?.firstWelcome !== owner ||
        owner.roomId !== 'play' || owner.roomId !== handle.store.state.roomId ||
        owner.actorId !== playerId || owner.actorId !== handle.store.localPlayerId ||
        handle.store.authorityStale !== false) return false;
    const me = authoritativeCenter();
    if (me === null || !Number.isFinite(me.x) || !Number.isFinite(me.y)) return false;
    const cx = Math.floor(me.x / CHUNK_SIZE), cy = Math.floor(me.y / CHUNK_SIZE);
    if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy) ||
        cx < -32768 || cx > 32767 || cy < -32768 || cy > 32767) return false;
    const key = terrainChunkKey(cx, cy), block = current.connectionTerrain.get(key);
    // Only a real chunk from this welcome, already handed to the existing
    // renderer, can retire the local warning. No range or empty proof here.
    return block === undefined || block !== chunkStore.get(key) || chunkStore.dirty().includes(key);
  };
  const gatherViewBlockAt = (x: unknown, y: unknown): GatherViewBlock | null => {
    const terrain = session?.connectionTerrain;
    if (terrain?.ready !== true) return 'connection';
    // Only this welcome's own FULL can publish the position; a valid foot may be on a sparse, absent chunk.
    const me = authoritativeCenter();
    if (handle.store.authorityStale !== false || me === null || !Number.isFinite(me.x) || !Number.isFinite(me.y)) return 'position';
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y)) return null;
    const key = terrainChunkKey(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE));
    const target = terrain.get(key);
    // The draw cache can be prewarmed by old sockets; require this welcome's actual target chunk, already applied.
    return target !== undefined && target === chunkStore.get(key) && !chunkStore.dirty().includes(key) ? null : 'terrain';
  };
  /**
   * ★ WS-FND-257:提示卡与点击的**唯一**决策(`stage/prank_target.ts#decidePrompt`):一次算出 `{ text, action }`,
   * 同一份输入下文案和动作成对;网络帧也可能在绘制与点击之间换输入。波波献祭单独核已显示的原意图。
   * 优先级 说话 → 拾取 → 献祭 → 整蛊(WS-FND-242 / 233 / 228 的判据钉着,优先级没变,只是不再各判一遍)。
   * NPC 的「够不够近」住在 `three/boot.ts#nearbyNpc`(stage 不能依赖 three),以 `npcAt` 注入。
   */
  const promptNow = (): PromptDecision => decidePrompt({
    center: authoritativeCenter(),
    npcAt: (x, y) => nearbyNpc(npcList, x, y),
    talkKey: NPC_TALK_KEY,
    groundList,
    bag,
    heldItemId: lastItemId,
    selfId: handle.store.localPlayerId,
    players: handle.store.state.players,
    coarsePointer,
  });
  /**
   * 做 `promptNow().action` 说的那件事;返回是否做了(`none` ⇒ `false`)。四支各自的来历:
   * - 说话(键盘 T 与提示卡点击共用;够不够近用权威位置判):走**同一条**入口(`ActionEntry` 的三支分流):参数不对 / 未连接 / 发。
   * - ★ WS-FND-228(G13)拾取:够不够得着用权威位置判(与服务端 `PICKUP_RADIUS` 同一个数);够得着就派发与键盘 F 相同的 keydown
   *   ⇒ 走既有的动作键位链路(回执文案 / 最近物品登记都不另写一套,与触屏「拾取」圆钮同一手法)。
   * - ★ WS-FND-233(G10)献祭:背着祭品站在它自己的祭坛旁时,点提示卡 = 献上祭品(召唤 Boss)。
   *   够不够近用**权威**位置判(与服务端 `useOffering` 比的是同一套数);发的是 `ActionEntry.useItem`,
   *   与键盘 T 同一个出口(参数不对 / 未连接 / 发,三支分流都在那里),不新增动作。
   * - ★ WS-FND-242(G10)整蛊:点提示卡 = 对那位玩家用手里的整蛊玩具。发的是 `ActionEntry.useItem` 并带 `targetId`
   *   (服务端整蛊必须有目标,缺目标不会退回「对自己用」);队友 / 和平盾 / 超半径等拒绝由服务端回执告诉玩家。
   */
  const performPrompt = (a: PromptAction): boolean => {
    switch (a.kind) {
      case 'talk': {
        const out = actionEntry.npcTalk({ npcId: a.npcId });
        lastAction = `与「${a.npcName}」说话 ${out.sent ? '→ 已发' : `✗ ${out.status}`}`;
        return true;
      }
      case 'pickup':
        window.dispatchEvent(new KeyboardEvent('keydown', { key: GROUND_PICKUP_KEY, bubbles: true, cancelable: true }));
        return true;
      case 'offer': {
        const out = actionEntry.useItem({ itemId: a.place.offeringId });
        lastAction = `献上祭品(${a.place.bossId}) ${out.sent ? '→ 已发' : `✗ ${out.status}`}`;
        return true;
      }
      case 'prank': {
        const out = actionEntry.useItem({ itemId: lastItemId, targetId: a.target.id });
        lastAction = `整蛊「${a.target.name}」${out.sent ? '→ 已发' : `✗ ${out.status}`}`;
        return true;
      }
      case 'none':
        return false;
    }
  };
  /** 与最近的 NPC 说话(键盘 T 的 NPC 分支):决策说「说话」才做,其余一律不动(让 T 回到「使用道具」)。 */
  const talkToNearbyNpc = (): boolean => {
    const a = promptNow().action;
    return a.kind === 'talk' && performPrompt(a);
  };
  /**
   * ★ WS-FND-242(G10):手里(最近碰过的那件)是整蛊玩具、半径内有别的玩家时的整蛊目标;位置用**权威**坐标(与献祭同口径)。
   * 键盘 T 的 `useItem` 端口读它(★ WS-FND-245:带 `targetId`);提示卡与点击读 `promptNow()`,
   * 两者背后是同一个 `nearestPrankTarget` 与同一个 `authoritativeCenter()`,不会各判一遍而漂开。
   */
  const prankNow = () => {
    const center = authoritativeCenter();
    return center === null ? null : nearestPrankTarget(lastItemId, handle.store.localPlayerId, center.x, center.y, handle.store.state.players);
  };
  const currentTouchCraftWelcome = () => {
    const current = session, owner = desktopCraftWelcome;
    // Only the first real welcome on this wire can own an untagged bag.
    return owner !== null && current?.ordinaryActionViewReady === true &&
      craftLabelLink?.firstWelcome === owner && owner.session === current && owner.epoch === current.epoch &&
      owner.actorId === handle.store.localPlayerId ? owner : null;
  };
  // One normal touch objective and one real GATHER action, never a simulated E/BREAK_BLOCK.
  const firstPickNow = () => {
    const terrain = session?.connectionTerrain;
    if (terrain === undefined) return null;
    const me = authoritativeCenter();
    const freshStep = currentTouchCraftWelcome() !== null && session?.state === 'live' &&
      session.mainlineFrames > stepsAtWelcome && mainlineView?.done === false ? mainlineView : null;
    return firstPick.read({ live: terrain.ready, playerId, me,
      npcs: npcList, ledger: npcQuestProgress, bag, chunks: terrain,
      ownNpcWelcome: session?.ordinaryActionViewReady === true ? npcPromptWelcome() : null,
      craftTool: freshStep?.step === 2 && freshStep.stepId === 'craft',
      buildWall: freshStep?.step === 3 && freshStep.stepId === 'place' && me !== null
        ? { held: lastItemId, front: cellInFront(me, facing) } : null,
      town: freshStep?.step === 4 && freshStep.stepId === 'travel'
        ? { center: WORLD_CENTER, radius: TOWN_RADIUS } : null,
      talkTarget: me === null ? null : nearbyNpc(npcList, me.x, me.y)?.id ?? null });
  };
  const jellyAltar = ALTAR_PLACES.find((p) => p.offeringId === 734 && p.bossId === 'boss_jelly_king');
  const sameAltar = (a: AltarPlace, b: AltarPlace): boolean =>
    a.offeringId === b.offeringId && a.bossId === b.bossId && a.x === b.x && a.y === b.y;
  const offerPromptOwner = (): GameHudOfferPrompt['owner'] | null => {
    const current = session;
    if (current?.ordinaryActionViewReady !== true) return null;
    const actorId = handle.store.localPlayerId;
    const roomId = handle.store.state.roomId;
    return actorId === '' || roomId === '' ? null : { session: current, epoch: current.epoch, actorId, roomId };
  };
  // 波波献祭独用原入席证明；不要借渲染房间名或改共用的货架读口。
  const jellyOfferWelcome = (): GameHudOfferPrompt['owner'] | null => {
    const current = session, owner = desktopCraftWelcome;
    return owner !== null && current?.ordinaryActionViewReady === true &&
      craftLabelLink?.firstWelcome === owner && owner.session === current && owner.epoch === current.epoch &&
      owner.actorId === handle.store.localPlayerId ? owner : null;
  };
  /** Read the original altar before obtaining an offering. Never an action or a combat state receipt. */
  const originalBoboAltarRead = (): string => {
    if (!coarsePointer || session === null || session.serverContentClaim !== 'v1-unverified'
        || jellyAltar === undefined || jellyAltar.bossId !== BOBO_FIRST_COURT.boss
        || jellyAltar.offeringId !== BOBO_FIRST_COURT.item || jellyAltar.x !== BOBO_FIRST_COURT.x
        || jellyAltar.y !== BOBO_FIRST_COURT.y) return '';
    const view = readOriginalBoboPrep(), welcome = originalOvenWelcome(false), { x, y, deckZ, boss } = BOBO_FIRST_COURT;
    if (welcome === null || view.welcome !== welcome || view.have === null || view.waiting
        || (view.have[String(BOBO_FIRST_COURT.item)] ?? 0) !== 0) return '';
    // Do not substitute a prep clue for an existing fight, including retained old stand views.
    if (handle.store.state.bosses.some((row) => row.id === `boss:${boss}` || row.bossId === boss)
        || bossList.some((row) => row.bossId === boss)) return '';
    const actors = handle.store.state.players.filter((row) => row.id === welcome.actorId);
    if (actors.length !== 1) return '';
    const me = actors[0]!;
    if (!(me.hp > 0) || STATE_FLAG_NAMES[me.stateFlag] !== 'NORMAL'
        || ![me.x, me.y, me.z].every(Number.isFinite) || me.z !== deckZ
        || Math.hypot(me.x-x, me.y-y) > ALTAR_USE_RANGE) return '';
    const foot = cellUnder(me), pose = cellUnder(predictor.pos);
    if (foot.x !== pose.x || foot.y !== pose.y) return '';
    const tile = (wx: number, wy: number) => {
      const cx = Math.floor(wx / CHUNK_SIZE), cy = Math.floor(wy / CHUNK_SIZE), key = terrainChunkKey(cx, cy);
      const block = welcome.session.connectionTerrain.get(key);
      // Only a block from this welcome already handed to the original map renderer, not an old drawn tile.
      if (block === undefined || block !== chunkStore.get(key) || chunkStore.dirty().includes(key)) return null;
      const word = block.tiles[(wy-cy*CHUNK_SIZE)*CHUNK_SIZE+wx-cx*CHUNK_SIZE];
      return word === undefined ? null : unpackTile(word);
    };
    const altar = tile(x,y), feet = tile(foot.x,foot.y);
    if (altar === null || feet === null || altar.floor !== floorSlotOfId(302) || altar.obj !== Landmark.ALTAR
        || isFluidBase(altar.base) || groundZOf(altar) !== deckZ
        || isFluidBase(feet.base) || isSolidObj(feet.obj) || groundZOf(feet) !== me.z) return '';
    // Fixed authored first-wave instruction, not a statement that a spell is now casting or passage is safe.
    return '草甸坛｜布丁#734\n首相环：留中空／退外线';
  };
  let jellyOfferPaint: { prompt: GameHudOfferPrompt; bag: GameHudView['bag'] } | null = null;
  const jellyOfferToPaint = (me: { id: string; x: number; y: number } | undefined): GameHudOfferPrompt | undefined => {
    jellyOfferPaint = null;
    if (jellyAltar === undefined || me === undefined ||
        !(Math.hypot(me.x - jellyAltar.x, me.y - jellyAltar.y) <= ALTAR_USE_RANGE)) return undefined;
    const owner = jellyOfferWelcome();
    if (owner === null || owner.actorId !== me.id) return undefined;
    const { action, text } = promptNow();
    if (action.kind !== 'offer' || !sameAltar(action.place, jellyAltar)) return undefined;
    const prompt: GameHudOfferPrompt = { text, action: { kind: 'offer', place: { ...action.place } }, owner };
    jellyOfferPaint = { prompt, bag };
    return prompt;
  };
  const guardJellyOfferTap = (painted: GameHudOfferPrompt | null, next: PromptDecision): boolean => {
    // 旧献祭卡也不能在换成拾取、整蛊或其它祭品后替玩家发另一件事。
    if (next.action.kind !== 'offer' || next.action.place.offeringId !== 734) {
      return painted?.action.place.offeringId === 734;
    }
    const owner = jellyOfferWelcome(), proof = jellyOfferPaint;
    // 候选变成 734 不等于玩家点了 734；须仍是画出的同一张卡和同一份本人背包。
    if (owner !== null && painted !== null && proof !== null && proof.prompt === painted &&
        proof.bag === bag && painted.owner === owner &&
        painted.text === next.text && sameAltar(painted.action.place, next.action.place)) {
      performPrompt(next.action);
    }
    return true; // 确认或拒绝都到此为止,不再走旧点击路径。
  };
  const npcPromptWelcome = (): object | null => {
    const proof = session?.npcActionView;
    return proof != null && proof.npcs === npcList ? proof.welcome : null;
  };
  // The original prank card names a particular player and toy. Current accepted
  // WELCOME, own FULL and native inventory are display evidence, not game permission.
  const currentPrankBag = (target: Extract<PromptAction, {kind:'prank'}>['target']): object | null => {
    const current = session, welcome = desktopCraftWelcome, proof = rawOwnActionBag;
    if (current === null || welcome === null || proof === null || proof.welcome !== welcome || proof.bag !== bag ||
        current.store !== handle.store || current.state !== 'live' || !current.ordinaryActionViewReady ||
        !current.connectionTerrain.ready || handle.store.authorityStale || welcome.session !== current ||
        welcome.epoch !== current.epoch || welcome.roomId !== handle.store.state.roomId ||
        welcome.actorId !== playerId || welcome.actorId !== handle.store.localPlayerId ||
        target.id === '' || target.id === welcome.actorId || target.toyId !== lastItemId ||
        !bag.some((b) => b.id === target.toyId && Number.isSafeInteger(b.count) && b.count > 0) ||
        handle.store.state.players.filter((p) => p.id === target.id).length !== 1) return null;
    return proof;
  };
  const touchPromptToPaint = (): Pick<GameHudView, 'prompt' | 'talkPrompt' | 'prankPrompt'> => {
    const { text, action } = promptNow();
    if (session !== null && action.kind === 'prank') {
      const target = action.target;
      // Keep the marker even while current proof is missing, so this painted
      // card can't later fall through to another action.
      return { prompt: text, prankPrompt: { text, targetId: target.id, toyId: target.toyId, bag: currentPrankBag(target) } };
    }
    return action.kind === 'talk'
      ? { prompt: text, talkPrompt: { text, npcId: action.npcId, welcome: npcPromptWelcome() } }
      : { prompt: text };
  };
  const guardPaintedPrank = (painted: GameHudPrankPrompt | null, next: PromptDecision): boolean => {
    if (painted === null && next.action.kind !== 'prank') return false;
    if (next.action.kind === 'prank' && painted !== null && painted.bag !== null &&
        painted.bag === currentPrankBag(next.action.target) && painted.text === next.text &&
        painted.targetId === next.action.target.id && painted.toyId === next.action.target.toyId) {
      performPrompt(next.action);
    }
    // An old prank becoming some other action, or another card becoming a prank,
    // isn't this player's click on the named toy and person. Wait for the normal paint.
    return true;
  };
  const guardTouchedNpc = (painted: GameHudTalkPrompt, next: PromptDecision) => {
    const welcome = npcPromptWelcome();
    if (welcome === null || painted.welcome !== welcome) return 'talk-sync' as const;
    if (next.action.kind !== 'talk' || painted.npcId !== next.action.npcId || painted.text !== next.text)
      return 'talk-changed' as const;
    performPrompt(next.action);
    return true;
  };
  const phoneTeaId = 601;
  let phoneTeaSelection: { welcome: object; bag: typeof bag } | null = null;
  let phoneTeaAttempt: { welcome: object; count: number } | null = null;
  const phoneToastId = 602;
  let phoneToastSelection: { welcome: object; bag: typeof bag } | null = null;
  let phoneToastAttempt: { welcome: object; count: number } | null = null;
  const phoneTeaWelcome = () => {
    const current = session, welcome = desktopCraftWelcome;
    // Untagged USE_ITEM receipts cannot identify a new welcome on the same wire.
    if (current === null || welcome === null || craftLabelLink?.firstWelcome !== welcome ||
        current.state !== 'live' || !current.ordinaryActionViewReady || welcome.session !== current ||
        welcome.epoch !== current.epoch || welcome.actorId !== handle.store.localPlayerId) return null;
    const me = handle.store.state.players.find((p) => p.id === welcome.actorId);
    const flag = me === undefined ? undefined : STATE_FLAG_NAMES[me.stateFlag];
    // FOOD can still spend and buff when downed, even though the real heal would be zero.
    return me === undefined || !Number.isFinite(me.hp) || me.hp <= 0 || flag === undefined ||
      flag === 'GHOST_BUBBLE' ? null : welcome;
  };
  const phoneTeaCount = () => bag.find((b) => b.id === phoneTeaId)?.count ?? 0;
  const readPhoneTea = (): PhoneTeaPaint | null => {
    const welcome = phoneTeaWelcome(), selection = phoneTeaSelection, count = phoneTeaCount();
    if (welcome === null || selection === null || selection.welcome !== welcome || lastItemId !== phoneTeaId ||
        !Number.isSafeInteger(count) || count <= 0) return null;
    if (phoneTeaAttempt?.welcome === welcome) {
      // A changed bag is real inventory, not a receipt for this click. Never re-arm on a frame.
      return count < phoneTeaAttempt.count ? null : { welcome, selection, bag, count, verify: true };
    }
    return selection.bag === bag ? { welcome, selection, bag, count, verify: false } : null;
  };
  const drinkPhoneTea = (painted: PhoneTeaPaint): void => {
    const live = readPhoneTea();
    if (live === null || live.verify || !samePhoneTeaPaint(painted, live) || handle.textInputActive()) return;
    // Disarm before sending. A thrown send is unknown; only an explicit not-sent releases it.
    phoneTeaAttempt = { welcome: live.welcome, count: live.count };
    try {
      if (!actionEntry.useItem({ itemId: phoneTeaId }).sent) phoneTeaAttempt = null;
    } catch {
      // Keep the receipt and backpack on their existing paths; do not refund, retry or claim healing.
    }
  };
  const phoneToastCount = () => bag.find((b) => b.id === phoneToastId)?.count ?? 0;
  const readPhoneToast = (): PhoneTeaPaint | null => {
    const welcome = phoneTeaWelcome(), selection = phoneToastSelection, count = phoneToastCount();
    if (welcome === null || selection === null || selection.welcome !== welcome || lastItemId !== phoneToastId ||
        !Number.isSafeInteger(count) || count <= 0) return null;
    if (phoneToastAttempt?.welcome === welcome) {
      // A lower count permits a new explicit selection, not a success claim about this request.
      const reselect = count < phoneToastAttempt.count;
      return { welcome, selection, bag, count, verify: true, itemId: phoneToastId,
        ...(reselect ? { reselect: true as const } : {}) };
    }
    return selection.bag === bag ? { welcome, selection, bag, count, verify: false, itemId: phoneToastId } : null;
  };
  const eatPhoneToast = (painted: PhoneTeaPaint): void => {
    const live = readPhoneToast();
    if (live === null || live.verify || !samePhoneTeaPaint(painted, live) || handle.textInputActive()) return;
    phoneToastAttempt = { welcome: live.welcome, count: live.count };
    try {
      if (!actionEntry.useItem({ itemId: phoneToastId }).sent) phoneToastAttempt = null;
    } catch {
      // No retry or receipt attribution. An unchanged unknown can be checked after a real reconnect.
    }
  };
  // The chosen mint drink uses the same native touch actor and real bag as
  // the other explicit food controls; selection alone never consumes it.
  const phoneMint = (() => {
    const itemId = 612;
    let selection: { welcome: object; bag: typeof bag } | null = null;
    let pending: { welcome: object; count: number } | null = null;
    const countOf = () => bag.find((b) => b.id === itemId)?.count ?? 0;
    const read = (): PhoneTeaPaint | null => {
      const welcome = phoneTeaWelcome(), picked = selection, count = countOf();
      if (welcome === null || picked === null || picked.welcome !== welcome || lastItemId !== itemId ||
          !Number.isSafeInteger(count) || count <= 0) return null;
      if (pending?.welcome === welcome) {
        // The next real inventory is not a receipt. Only an explicit new
        // selection after a lower visible count can arm a different drink.
        return { welcome, selection: picked, bag, count, verify: true, itemId,
          ...(count < pending.count ? { reselect: true as const } : {}) };
      }
      return picked.bag === bag ? { welcome, selection: picked, bag, count, verify: false, itemId } : null;
    };
    return {
      itemId,
      read,
      select(id: number) {
        const welcome = id === itemId ? phoneTeaWelcome() : null;
        selection = welcome === null ? null : { welcome, bag };
        if (welcome !== null && pending?.welcome === welcome && countOf() < pending.count) pending = null;
      },
      drink(painted: PhoneTeaPaint) {
        const live = read();
        if (live === null || live.verify || !samePhoneTeaPaint(painted, live) || handle.textInputActive()) return;
        pending = { welcome: live.welcome, count: live.count };
        try {
          if (!actionEntry.useItem({ itemId }).sent) pending = null;
        } catch {
          // No inferred payment, heal or cleanse; do not auto-retry an uncertain send.
        }
      },
    };
  })();
  const phoneSelfMeals = (() => {
    let selection: { welcome: object; bag: typeof bag; itemId: PhoneSelfMealId } | null = null;
    const waiting = new Map<PhoneSelfMealId, { welcome: object; count: number }>();
    const ownWelcome = () => {
      const welcome = phoneTeaWelcome();
      return welcome !== null && bagFromServer && welcome.roomId === handle.store.state.roomId ? welcome : null;
    };
    const countOf = (itemId: PhoneSelfMealId) => bag.find((b) => b.id === itemId)?.count ?? 0;
    const read = (): PhoneTeaPaint | null => {
      const welcome = ownWelcome(), picked = selection;
      if (welcome === null || picked === null || picked.welcome !== welcome ||
          picked.itemId !== lastItemId) return null;
      const { itemId } = picked, count = countOf(itemId), pending = waiting.get(itemId);
      if (!Number.isSafeInteger(count) || count <= 0) return null;
      if (pending?.welcome === welcome) {
        return { welcome, selection: picked, bag, count, verify: true, itemId,
          ...(count < pending.count ? { reselect: true as const } : {}) };
      }
      return picked.bag === bag ? { welcome, selection: picked, bag, count, verify: false, itemId } : null;
    };
    return {
      read,
      select(itemId: number, physical: boolean) {
        const welcome = ownWelcome();
        if (!physical || !isPhoneSelfMealId(itemId) || welcome === null) { selection = null; return; }
        const count = countOf(itemId);
        if (!Number.isSafeInteger(count) || count <= 0) { selection = null; return; }
        selection = { welcome, bag, itemId };
        const pending = waiting.get(itemId);
        // Only a fresh physical reselection of the real current bag may arm a new meal.
        // A quantity change is never interpreted as a receipt for the old request.
        if (pending?.welcome === welcome && count < pending.count) waiting.delete(itemId);
      },
      use(painted: PhoneTeaPaint) {
        const live = read(), itemId = painted.itemId;
        if (!isPhoneSelfMealId(itemId) || live === null || live.verify ||
            !samePhoneTeaPaint(painted, live) || handle.textInputActive()) return;
        waiting.set(itemId, { welcome: live.welcome, count: live.count });
        try {
          // No target, no reply rewrite: the ordinary server derives and resolves self-use.
          if (!actionEntry.useItem({ itemId }).sent) waiting.delete(itemId);
        } catch {
          // Unknown delivery does not consume a second meal or promise its buff.
        }
      },
    };
  })();
  const phoneBottleDrop = (() => {
    const itemId = 165;
    type Foot = Readonly<{ x: number; y: number }>;
    let selected: { welcome: object; bag: typeof bag } | null = null;
    let arm: { selection: object; foot: Foot } | null = null;
    let pending: { welcome: object; count: number } | null = null;
    const countOf = () => bag.find((row) => row.id === itemId)?.count ?? 0;
    const sameFoot = (a: Foot, b: Foot) => a.x === b.x && a.y === b.y;
    const read = (): PhoneTeaPaint | null => {
      const owner = phoneTeaWelcome(), pick = selected, me = authoritativeCenter(), count = countOf();
      if (owner === null || pick === null || pick.welcome !== owner || me === null || lastItemId !== itemId ||
          !Number.isSafeInteger(count) || count <= 0) { arm = null; return null; }
      const foot = cellUnder(me);
      if (!Number.isSafeInteger(foot.x) || !Number.isSafeInteger(foot.y)) { arm = null; return null; }
      if (arm !== null && (arm.selection !== pick || pick.bag !== bag || !sameFoot(arm.foot, foot))) arm = null;
      if (pending?.welcome === owner) {
        return { welcome: owner, selection: pick, bag, count, verify: true, itemId, dropFoot: foot,
          ...(count < pending.count ? { reselect: true as const } : {}) };
      }
      return pick.bag === bag ? { welcome: owner, selection: pick, bag, count, verify: false, itemId, dropFoot: foot,
        ...(arm !== null ? { confirmDrop: true as const } : {}) } : null;
    };
    return {
      itemId,
      read,
      select(id: number) {
        const owner = id === itemId ? phoneTeaWelcome() : null;
        arm = null;
        selected = owner === null ? null : { welcome: owner, bag };
        if (owner !== null && pending?.welcome === owner && countOf() < pending.count) pending = null;
      },
      activate(painted: PhoneTeaPaint) {
        const live = read(), owner = phoneTeaWelcome();
        if (live === null || live.verify || live.dropFoot === undefined ||
            owner === null || owner !== live.welcome || !samePhoneTeaPaint(painted, live) || handle.textInputActive()) return;
        if (live.confirmDrop !== true) {
          arm = { selection: live.selection, foot: live.dropFoot };
          lastNotice = '确认会把 1 个空瓶放到脚下，其他玩家也能捡。';
          noticeSeq += 1;
          return;
        }
        arm = null;
        pending = { welcome: owner, count: live.count };
        const { x, y } = live.dropFoot;
        try {
          // The server retains its actual foot, permission and item debit checks.
          if (!owner.session.sendAction({ action: ACTION_KEYS.g!.action, x, y, itemId, count: 1 })) pending = null;
          else lastAction = '放下 1 个空瓶 → 已发送';
        } catch {
          // Do not reactivate a put-down with an unconfirmed result.
        }
      },
    };
  })();
  gameHud.mount(root, {
    readPhoneRest: () => phoneRest?.read() ?? null,
    onPhoneRest: (paint) => phoneRest?.activate(paint),
    onPrompt: () => { performPrompt(promptNow().action); },
    onGuardedPrompt: (offer, talk, prank) => {
      const next = promptNow();
      // 过期的点按不交给其他动作；下一次原 HUD 刷新会画当前目标。
      if (talk != null) return guardTouchedNpc(talk, next);
      if (session !== null && guardPaintedPrank(prank ?? null, next)) return true;
      return guardJellyOfferTap(offer, next) || ((coarsePointer || session !== null) && next.action.kind === 'talk');
    },
    onSelectItem: (id) => { tapPlaceMode = nextPlaceMode(tapPlaceMode, lastItemId, id); lastItemId = id; },
    /* 采集、拾取、拆除是三个独立触屏操作；不根据目标类型自动改发拆除。 */
    ...(coarsePointer ? {
      readTouchHotbar: () => {
        // The current native welcome and verified own FULL/inventory, not the render store's room label.
        const current = session, owner = desktopCraftWelcome;
        return owner !== null && current?.ordinaryActionViewReady === true &&
          owner.session === current && owner.epoch === current.epoch &&
          owner.actorId === handle.store.localPlayerId ? { owner, welcome: owner, bag } : null;
      },
      onSelectTouchItem: (id: number, physicalMeal?: true) => {
        // This phone strip selects only. Re-tapping the same item does not arm a ground placement.
        if (id !== lastItemId) tapPlaceMode = 0;
        lastItemId = id;
        const welcome = id === phoneTeaId ? phoneTeaWelcome() : null;
        phoneTeaSelection = welcome === null ? null : { welcome, bag };
        if (welcome !== null && phoneTeaAttempt?.welcome === welcome &&
            phoneTeaCount() < phoneTeaAttempt.count) phoneTeaAttempt = null;
        const toastWelcome = id === phoneToastId ? phoneTeaWelcome() : null;
        phoneToastSelection = toastWelcome === null ? null : { welcome: toastWelcome, bag };
        if (toastWelcome !== null && phoneToastAttempt?.welcome === toastWelcome &&
            phoneToastCount() < phoneToastAttempt.count) phoneToastAttempt = null;
        phoneMint.select(id);
        phoneBottleDrop.select(id);
        phoneSelfMeals.select(id, physicalMeal === true);
      },
      readPhoneTea: () => lastItemId === phoneBottleDrop.itemId ? phoneBottleDrop.read() :
        lastItemId === phoneMint.itemId ? phoneMint.read() :
        isPhoneSelfMealId(lastItemId) ? phoneSelfMeals.read() :
        lastItemId === phoneToastId ? readPhoneToast() : readPhoneTea(),
      onPhoneTea: (paint) => {
        if (paint.itemId === phoneBottleDrop.itemId) phoneBottleDrop.activate(paint);
        else if (paint.itemId === phoneMint.itemId) phoneMint.drink(paint);
        else if (isPhoneSelfMealId(paint.itemId)) phoneSelfMeals.use(paint);
        else if (paint.itemId === phoneToastId) eatPhoneToast(paint);
        else drinkPhoneTea(paint);
      },
      canPlacePhoneTea: (rect) => {
        if (touchBar.active !== UiPanel.NONE || handle.textInputActive() ||
            touchActions.isOpen() || alchemyPanel.isOpen() || bountyPanel.isOpen() ||
            npcPanel.isOpen() || merchantShelf?.isOpen() === true || originalTownStorage?.isOpen()===true) return false;
        // The real canvas panels may open between the toolbar's slower polls.
        return ![rect.left, rect.right].some((x) => [rect.top, rect.bottom].some((y) => handle.uiHitAt(x, y)));
      },
      onDismantle: () => {
        if (handle.textInputActive()) return;
        const spec = ACTION_KEYS.e!;
        const current = session, owner = desktopCraftWelcome;
        if (current?.state !== 'live') { lastAction = `${spec.label} ✗ 未联机`; return; }
        // A welcome may leave the preceding connection's actor and terrain
        // on screen. Only the current acknowledged own FULL may choose the
        // front cell for this destructive action; no bag or new reach policy.
        if (owner === null || owner.session !== current || owner.epoch !== current.epoch ||
            owner.roomId !== handle.store.state.roomId || owner.actorId !== playerId ||
            owner.actorId !== handle.store.localPlayerId || current.store !== handle.store ||
            !current.connectionTerrain.ready || handle.store.authorityStale) {
          lastAction = `${spec.label} ✗ 本次连接的人物位置尚未同步，请稍后再点`;
          return;
        }
        const me = authoritativeCenter();
        if (!me || !Number.isFinite(me.x) || !Number.isFinite(me.y)) {
          lastAction = `${spec.label} ✗ 快照里还没有自己`; return;
        }
        const cell = cellInFront(me, facing);
        const sent = current.sendAction({ action: spec.action, x: cell.x, y: cell.y });
        lastAction = sent
          ? `${spec.label} → 格(${cell.x},${cell.y}) 朝向 ${facingLabel(facing)}`
          : `${spec.label} ✗ 未发送`;
      },
      onAction: (key: 'e' | 'f') => {
        if (key === 'e') {
          if (session?.state !== 'live') return;
          const me = authoritativeCenter();
          if (me === null) { lastAction = actionEntry.gather().status; return; }
          const cell = firstPickNow()?.gather ?? cellInFront(me, facing);
          lastAction = actionEntry.gather(cell).status;
          return;
        }
        window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      },
    } : {}),
    /* 热键栏的 title / 「手持:」与炼金面板的材料行共用同一个查名函数(奇物的名字只在回执里,面板记着)。
       `alchemyPanel` 在下面才创建:查名发生在逐帧 update,那时早已初始化。 */
    itemName: (id) => alchemyPanel.nameOf(id),
  });
  const setDebugHud = (on: boolean): void => {
    document.body.classList.toggle('debug', on);
    (globalThis as { __debugHud?: boolean }).__debugHud = on;
  };
  setDebugHud(new URLSearchParams(window.location.search).get('debug') === '1');
  window.addEventListener('keydown', (ev) => {
    if (ev.key === '`') setDebugHud(!document.body.classList.contains('debug'));
  });
  /* 挂到 `#app`(与摇杆同一层):`position:fixed` 的镜像面板不参与画布布局。 */
  a11y.mount(root);
  /** 第一份权威数据(或单机)是不是已经到了 —— 隐藏"加载中"的唯一判据。 */
  let readySeen = session === null;
  /** 慢档读数(每 500ms 拉一次 `summary()`;按帧拉太贵 —— 它会投影所有立牌)。 */
  let lastPollMs = 0;
  let atlasNote = '图集 加载中…(格子暂为色块占位)';
  let panelNote = '面板 无';

  /**
   * 最近的怪 —— 从**权威快照**取(`store.state.wildlife`)。
   * ⚠️ 客户端不自己维护怪列表:那是服务端的事,两份列表迟早分叉。
   *
   * ★ 第十轮:`id`(**实例 id**)也一起返回 —— 驯养动作(`BREED_TAME`)的 `petId`
   *   要的是**实例 id**,而 `mobId` 是**物种 id**,两者是两层
   *   (见 `server/src/mobs/spawner.ts` 的 id 规则)。只返回 `mobId` 的话,
   *   驯养那条路只能拿物种 id 当 petId 用 —— 那是两个不同的键。
   */
  const nearestWildlife = (from: { x: number; y: number }):
    { id: string; mobId: string; hp: number; maxHp: number; d: number } | null => {
    let best: { id: string; mobId: string; hp: number; maxHp: number; d: number } | null = null;
    for (const w of handle.store.state.wildlife) {
      const d = Math.hypot(w.x - from.x, w.y - from.y);
      if (best === null || d < best.d) {
        best = { id: w.id, mobId: w.mobId, hp: w.hp, maxHp: w.maxHp, d };
      }
    }
    return best;
  };

  /* ═══ ★ WS-FND-166:触屏按钮条(手机没有键盘 ⇒ 面板一个都打不开)═══
     面板键位表 `PANEL_KEYS` 全是字母键(i/r/h/p/m);真机上**没有任何键盘**。
     屏幕按钮是"最低方案",而它按下去走的是**同一台状态机**(`boot.togglePanel`
     → `setPanel`),不是另开一条开关面板的路。 */
  const detachGestures = suppressNativeGestures(window);
  let lastTouchButton = '还没按过';
  let lastTouchIntent = `还没碰过屏幕(轻点上限 ${TAP_MAX_MS}ms / ${TAP_MAX_TRAVEL_PX}px)`;
  /** 被 UI 吃掉、因而**没有**开摇杆的指针数(自检口径:> 0 = 互斥真生效过) */
  let uiPointerSuppressions = 0;
  /** 轻点被判成攻击的次数(`0` 且一直为 0 ⇒ 触屏攻击这条出口没跑起来) */
  let tapAttacks = 0;
  const nowMs = (): number => (
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now()
  );
  const touchBar = createTouchBar((id: TouchButtonId): void => {
    lastTouchButton = id;
    if (id === 'attack') { attackNearest('button'); return; }
    if (id === 'close') { merchantShelf?.close(); originalTownStorage?.close(); handle.closePanel(); return; }
    const panel = panelOfButtonId(id);
    if (panel !== null) {
      merchantShelf?.close(); originalTownStorage?.close();
      handle.togglePanel(panel);
    }
  });
  touchBar.mount(root);
  /* 触屏合成 / 放置:桌面有 N / Q 键,与「采集 / 拾取」圆钮同一条规矩只在触屏挂;判定在 ui/craft_panel.ts、ui/place_tap.ts(有判据),这里只接端口。 */
  function clearOriginalOvenRelight(flight:OriginalOvenRelightFlight|null):void {
    if (flight===null||pendingOriginalOvenRelight!==flight) return;
    pendingOriginalOvenRelight=null;
    if (flight.timer!==undefined) clearTimeout(flight.timer);
  }
  // This is only display ownership and the last authoritative local foot.
  // The native server rechecks the original body, dry terrain and the fire.
  function originalOvenWelcome(near:boolean):typeof desktopCraftWelcome {
    const current=session,w=desktopCraftWelcome,link=craftLabelLink,{id,x,y,roomId}=ORIGINAL_TOAST_OVEN;
    if (current===null||w===null||current.state!=='live'||!current.ordinaryActionViewReady||
        !current.connectionTerrain.ready||!seeded||handle.store.authorityStale||
        link===null||link.firstWelcome!==w||link.session!==current||link.epoch!==current.epoch||
        w.session!==current||w.epoch!==current.epoch||w.roomId!==roomId||w.roomId!==handle.store.state.roomId||
        w.actorId!==handle.store.localPlayerId) return null;
    if (!near) return w;
    const me=handle.store.state.players.find(p=>p.id===w.actorId);
    if (me===undefined||!(me.hp>0)||STATE_FLAG_NAMES[me.stateFlag]!=='NORMAL'||
        ![me.x,me.y,me.z].every(Number.isFinite)) return null;
    const foot=cellUnder(me),pose=cellUnder(predictor.pos);
    if (Math.abs(foot.x-x)+Math.abs(foot.y-y)!==1||foot.x!==pose.x||foot.y!==pose.y) return null;
    const terrain=current.connectionTerrain;
    const tile=(wx:number,wy:number)=>{
      const cx=Math.floor(wx/CHUNK_SIZE),cy=Math.floor(wy/CHUNK_SIZE);
      const word=terrain.get(terrainChunkKey(cx,cy))?.tiles[(wy-cy*CHUNK_SIZE)*CHUNK_SIZE+wx-cx*CHUNK_SIZE];
      return word===undefined?null:unpackTile(word);
    };
    const oven=tile(x,y),feet=tile(foot.x,foot.y);
    return oven!==null&&feet!==null&&oven.obj===id&&!isFluidBase(oven.base)&&
      !isFluidBase(feet.base)&&!isSolidObj(feet.obj)&&groundZOf(feet)===me.z&&groundZOf(oven)===me.z?w:null;
  }
  // The actual first-welcome raw inventory callback supplies this card;
  // the general haveDetail receipt ledger must not manufacture present stock.
  function recordOriginalBoboPrepInventory(inv: InventoryFrame): void {
    const current = session, welcome = desktopCraftWelcome;
    const ready = current !== null && current.store === handle.store && current.state === 'live'
      && current.connectionTerrain.ready && welcome !== null && craftLabelLink?.firstWelcome === welcome
      && welcome.session === current && welcome.epoch === current.epoch && welcome.roomId === 'play'
      && welcome.actorId === playerId && welcome.actorId === handle.store.localPlayerId;
    const inventory = ready ? parseOwnInventory(inv.items, inv.capacity, inv.names) : null;
    if (welcome === null || inventory === null) { boboPrepBag = null; return; }
    const have: HaveDetail = Object.freeze(Object.fromEntries(inventory.items.map((row) => [String(row.id), row.count])));
    boboPrepBag = Object.freeze({ welcome, have });
    const waiting = boboPrepWaiting;
    if (waiting !== null && (waiting.welcome !== welcome || waiting.materials !== originalBoboPrepMaterialStamp(have))) {
      boboPrepWaiting = null; // Fresh raw quantities; not a receipt for this particular attempt.
    }
  }
  function readOriginalBoboPrep(): OriginalBoboPrepView {
    const welcome = originalOvenWelcome(false), bag = boboPrepBag;
    if (welcome === null || bag === null || bag.welcome !== welcome
        || welcome.actorId !== playerId || welcome.session.store !== handle.store) {
      return { welcome: null, bagFrame: null, have: null, siteKey: null, waiting: false };
    }
    const actors = handle.store.state.players.filter((row) => row.id === welcome.actorId);
    if (actors.length !== 1) return { welcome: null, bagFrame: null, have: null, siteKey: null, waiting: false };
    const me = actors[0]!;
    let siteKey: string | null = null;
    // Same existing original-oven UI foot proof, without its relight command or a new server station gate.
    if (originalOvenWelcome(true) === welcome) {
      const foot = cellUnder(me), terrain = welcome.session.connectionTerrain;
      const wordAt = (x: number, y: number) => {
        const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
        return terrain.get(terrainChunkKey(cx, cy))?.tiles[(y-cy*CHUNK_SIZE)*CHUNK_SIZE+x-cx*CHUNK_SIZE];
      };
      const ovenWord = wordAt(ORIGINAL_TOAST_OVEN.x, ORIGINAL_TOAST_OVEN.y), footWord = wordAt(foot.x, foot.y);
      if (ovenWord !== undefined && footWord !== undefined) {
        // Pin the displayed foot and both raw tile words, not a supposed server permission.
        siteKey = `${foot.x}:${foot.y}:${me.z}:${ovenWord}:${footWord}`;
      }
    }
    return { welcome, bagFrame: bag, have: bag.have, siteKey,
      waiting: boboPrepWaiting?.welcome === welcome };
  }
  function tryOriginalBoboPrep(painted: OriginalBoboPrepView): string {
    const now = readOriginalBoboPrep();
    if (!sameOriginalBoboPrepView(painted, now) || now.welcome === null || now.have === null) {
      return '没有发送：本人背包或炉旁脚位已变化，请重新查看。';
    }
    const input = originalBoboPrepRequest(now);
    if (input === null) return '没有发送：当前备料或原炉脚位未确认。';
    const pending = Object.freeze({ welcome: now.welcome, materials: originalBoboPrepMaterialStamp(now.have) });
    boboPrepWaiting = pending;
    try {
      const out = actionEntry.craft(input);
      if (!out.sent) {
        if (boboPrepWaiting === pending) boboPrepWaiting = null;
        return out.status;
      }
      return '已发送一次原合成尝试；只读本人的实际背包，不自动重发。';
    } catch {
      return '尝试结果未确认；不重发或补料，只等本人真实背包读回。';
    }
  }
  const touchActions = createTouchActions({
    have: () => haveDetail,
    craft: (input) => actionEntry.craft(input),
    ...(coarsePointer && session !== null ? {
      originalBoboPrep: { read: readOriginalBoboPrep, attempt: tryOriginalBoboPrep },
    } : {}),
    originalOven: {
      read: () => originalOvenWelcome(true),
      relight: (painted) => {
        const w=originalOvenWelcome(true);
        if (w===null||w!==painted||originalOvenRelightSeq>=999_999_999) return 'not-sent';
        if (pendingOriginalOvenRelight?.owner===w) return 'waiting';
        clearOriginalOvenRelight(pendingOriginalOvenRelight);
        const flight:OriginalOvenRelightFlight={owner:w,ref:String(++originalOvenRelightSeq)};
        pendingOriginalOvenRelight=flight;
        flight.timer=setTimeout(()=>{
          if (pendingOriginalOvenRelight!==flight) return;
          clearOriginalOvenRelight(flight);
          if (originalOvenWelcome(false)!==w) return;
          lastAction=lastNotice='炉火回执未到，结果未确认。没有耗料，可在炉旁手动查看。';
          noticeSeq+=1;
        },4500);
        try {
          if (!w.session.sendAction({action:'CRAFT',craftOp:ORIGINAL_TOAST_RELIGHT,ovenRelightRef:flight.ref})) {
            clearOriginalOvenRelight(flight);
            return 'not-sent';
          }
          lastAction='重新点火请求已发，等炉火回执。';
          return 'sent';
        } catch {
          lastAction='重新点火结果未确认。没有耗料。';
          // Keep this bounded correlation for a late ack. Never resend by itself.
          return 'unknown';
        }
      },
    },
    sow: () => {
      if (session?.ordinaryActionViewReady !== true || !seeded || handle.store.authorityStale) {
        return { sent: false, status: '播种：等本次连接的位置和背包同步后再试' };
      }
      const foot = authoritativeCenter();
      const target = cellUnder(predictor.pos);
      const current = foot === null ? null : cellUnder(foot);
      if (current === null || current.x !== target.x || current.y !== target.y) {
        return { sent: false, status: '播种：先在要种的耕地上站稳' };
      }
      return actionBinding.trigger('placeAutomation');
    },
    status: () => actionEntry.status,
    placeView: () => ({
      connected: session !== null && session.state === 'live',
      placementReady: session?.ordinaryActionViewReady === true,
      me: handle.store.state.players.find((p) => p.id === handle.store.localPlayerId) ?? null,
      facing, heldItemId: lastItemId,
    }),
    sendAction: (req) => session?.sendAction(req) ?? false,
    say: (text) => { lastAction = text; },
  });
  if (coarsePointer) touchActions.mount(root);
  /* 触屏炼金:桌面有热键 3(只投一件),手机没有入口;选材 / 轮询 / 回执一行话全在 ui/alchemy_panel.ts(判据 WS-FND-249),这里只接端口。
     背包与发送走与键盘同一份 `bag` / `actionEntry`;站在不在炼金房间由服务端判(客户端没有房间效果信号),回执会告诉玩家。 */
  const alchemyPanel = createAlchemyPanel({
    bag: () => bag,
    nameOf: (id) => ITEM_BY_ID.get(id)?.name,
    brew: (itemIds) => actionEntry.useAlchemyFurnace({ itemIds }).sent,
    collect: () => actionEntry.useAlchemyFurnace({ collect: true }).sent,
    say: (text) => { lastAction = text; },
    /* 奇物名字刷新后不丢:按「服务端地址 + userId」存 localStorage(WS-FND-260);单机(url 为 null)不存。 */
    oddityStore: { storage: identityStore, serverUrl: url, userId: identity.userId },
    /* ★ WS-FND-296:两张卡片同在 left 8 / top 56,叠着开会互相盖住且被盖的仍吃点击 ⇒ 炼金展开时收起悬赏。
       `bountyPanel` 在下面才创建:展开发生在点击里,那时早已初始化(与 `alchemyPanel.nameOf` 同一写法)。 */
    onOpened: () => { bountyPanel.close(); },
  });
  if (coarsePointer) alchemyPanel.mount(root);
  /* ★ WS-FND-268 / 269:触屏悬赏面板。列板 / 接取 / 交付走与键盘同一个 `actionEntry`(`.sent` 才算发出去);
     物品名与「手上有几件」读与炼金面板同一份名字表与背包明细。桌面没有入口(与炼金面板同一条规矩只在触屏挂)。 */
  const bountyPanel = createBountyPanel({
    list: () => { bountyAvailable = true; return actionEntry.bountyBoard({ op: 'LIST' }).sent; },
    accept: (questId) => actionEntry.bountyBoard({ op: 'ACCEPT', questId }).sent,
    turnIn: (questId) => actionEntry.bountyBoard({ op: 'TURN_IN', questId }).sent,
    nameOf: (id) => alchemyPanel.nameOf(id),
    have: (id) => haveDetail[String(id)] ?? 0,
    /* ★ WS-FND-272:发布者的名字与方位。居民表读 `npcList`(与按 T 说话同一份,居民走位的更新帧也会换掉它),
       玩家位置读 `authoritativeCenter()`(同样与按 T 说话同源);位置还没到(`null`)⇒ 传 NaN,纯函数据此只印名字、不猜方位。 */
    issuerOf: (npcId) => {
      const c = authoritativeCenter();
      return issuerHintOf(npcList, npcId, c === null ? Number.NaN : c.x, c === null ? Number.NaN : c.y);
    },
    say: (text) => { lastNotice = text; noticeSeq += 1; },
    /* ★ WS-FND-296:与炼金面板对称 —— 悬赏展开时收起炼金(两张卡片同一位置)。互斥放在本接线层,面板之间不互相 import。
       `alchemyPanel` 在上面已创建;只收起、不清炼金未提交的选材(重开仍在)。 */
    onOpened: () => { alchemyPanel.close(); },
  });
  if (coarsePointer) bountyPanel.mount(root);
  /* ★ WS-FND-307:触屏合成面板(left 8 / top 92)与炼金 / 悬赏卡片(left 8 / top 56)叠在同一块屏幕上,
     390×844 真浏览器读到重叠 25724~51448 px²、重叠区命中后挂载的那张 ⇒ 三张任意一张由收起变展开时,另两张收起(同一时刻只展开一张)。
     与上面两个字面量里的 WS-FND-296 互斥是同一个机制(展开那一刻同步互关、只收起不清状态),登记口另名 `subscribeOpened`:
     296 / 305 逐字钉着上面两个字面量与它们之间那一段,新接线只能放在这里;三个面板在上面都已创建,面板模块之间仍不互相 import。 */
  alchemyPanel.subscribeOpened(() => { touchActions.close(); });
  bountyPanel.subscribeOpened(() => { touchActions.close(); });
  touchActions.subscribeOpened(() => { alchemyPanel.close(); bountyPanel.close(); });
  /* 已连接的手机和桌面头顶悬赏都只看本次本人列表和背包。
     无会话入口仍读原投影；桌面的面板及动作入口不改。 */
  handle.setBountyFactsSource((npcId) => touchBountyFrames === undefined
    ? bountyFactsOf(bountyRows, npcId, (id) => haveDetail[String(id)] ?? 0)
    : touchBountyFrames.facts(npcId));
  if (session !== null) {
    type BountyWelcome = Readonly<{ session: SessionHandle; epoch: number; roomId: string; actorId: string }>;
    type OwnBountyList=Readonly<{owner:BountyWelcome;rows:readonly BountyRowView[]}>;
    let ownList:OwnBountyList|null=null;
    let ownBag: Readonly<{ owner: BountyWelcome; counts: ReadonlyMap<number, number> }> | null = null;
    type OwnTurnInSource=Readonly<{owner:BountyWelcome;questId:string;npcId:string;itemId:number;need:number;tick:number}>;
    let ownTurnIn:OwnTurnInSource|null=null;
    const ownerNow = (): BountyWelcome | null => {
      const current = session, owner = desktopCraftWelcome;
      // LIST and inventory have no welcome tag. Never relabel an older
      // reply on a physical connection that has welcomed again.
      return owner !== null && current?.connectionTerrain.ready === true &&
        craftLabelLink?.firstWelcome === owner && owner.session === current && owner.epoch === current.epoch &&
        owner.actorId === handle.store.localPlayerId ? owner : null;
    };
    // No new request ref is on this old wire. Retain only a positively
    // sent, manual own delivery on the current first physical welcome;
    // unknown results invalidate its old view, never prove a settlement.
    // The server's exact actor-wide payment hold is also authoritative
    // when the current owned LIST is temporarily missing its bag/pose.
    // This local retirement is not an authorization or payment read.
    const heldOwnList=()=>{
      const current=session,owner=desktopCraftWelcome,list=ownList,state=handle.store.state,tick=state.meta.tick;
      return owner!==null&&current?.state==='live'&&craftLabelLink?.firstWelcome===owner&&owner.session===current&&
        owner.epoch===current.epoch&&owner.actorId===handle.store.localPlayerId&&owner.roomId===state.roomId&&
        list?.owner===owner&&Number.isSafeInteger(tick)&&tick>=0?{owner,list,tick}:null;
    };
    const ownCurrent=()=>{
      const owner=ownerNow(),list=ownList,bag=ownBag,state=handle.store.state,tick=state.meta.tick;
      return owner!==null&&owner.session.ordinaryActionViewReady===true&&owner.roomId===state.roomId&&
        list?.owner===owner&&bag?.owner===owner&&Number.isSafeInteger(tick)&&tick>=0
        ? {owner,list,bag,tick}:null;
    };
    const ownRow=(list:OwnBountyList,questId:string)=>{
      const candidates=list.rows.filter(row=>row.questId===questId);
      const row=candidates.length===1?candidates[0]:undefined;
      return row?.mine===true&&row.npcId!==''&&Number.isSafeInteger(row.itemId)&&row.itemId>0&&
        Number.isSafeInteger(row.need)&&row.need>0?row:null;
    };
    const sameDelivery=(row:BountyRowView|null,s:OwnTurnInSource)=>row!==null&&
      row.questId===s.questId&&row.npcId===s.npcId&&row.itemId===s.itemId&&row.need===s.need;
    const inventoryOn = (items: unknown): ReadonlyMap<number, number> | null => {
      if (items === null || typeof items !== 'object' || Array.isArray(items)) return null;
      const counts = new Map<number, number>();
      // The native wire sends a complete object of positive item id/count pairs.
      // A malformed or absent frame is not a real zero.
      for (const [key, n] of Object.entries(items)) {
        const id = Number(key);
        if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== key ||
            typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) return null;
        counts.set(id, n);
      }
      return counts;
    };
    if (coarsePointer) bountyPanel.bindOwnMaterials({
      listCurrent: () => ownList !== null && ownList.owner === ownerNow(),
      count: (itemId) => {
        const owner = ownerNow(), bag = ownBag;
        return owner !== null && ownList?.owner === owner && bag !== null && bag.owner === owner
          ? (bag.counts.get(itemId) ?? 0) : null;
      },
    });
    touchBountyFrames = {
      retire() {
        ownList = null;
        ownBag = null;
        ownTurnIn=null;
        if (coarsePointer) bountyPanel.refreshOwnMaterials();
      },
      inventory(items) {
        const owner = ownerNow(), counts = owner === null ? null : inventoryOn(items);
        ownBag = owner !== null && counts !== null ? { owner, counts } : null;
        if (coarsePointer) bountyPanel.refreshOwnMaterials();
      },
      listed(rows, knownList) {
        const owner = knownList ? ownerNow() : null;
        ownList = owner === null ? null : { owner, rows };
        if(ownTurnIn!==null&&(ownList===null||ownList.owner!==ownTurnIn.owner||
            !sameDelivery(ownRow(ownList,ownTurnIn.questId),ownTurnIn)))ownTurnIn=null;
        if (coarsePointer) bountyPanel.setRows(ownList?.rows ?? []);
      },
      sendOwnTurnIn(questId,send) {
        const view=ownCurrent(),row=view===null?null:ownRow(view.list,questId);
        const source=view!==null&&row!==null&&Number.isFinite(row.leftMs)&&row.leftMs>0&&
          (view.bag.counts.get(row.itemId)??0)>=row.need
          ? Object.freeze({owner:view.owner,questId:row.questId,npcId:row.npcId,itemId:row.itemId,need:row.need,tick:view.tick}):null;
        const sent=send();
        if(sent){
          const after=ownCurrent();
          // Sending two different untagged deliveries cannot establish
          // which is the later failed turn-in. Never invent a wire ref.
          ownTurnIn=source!==null&&after!==null&&after.owner===source.owner&&after.tick===source.tick&&
            sameDelivery(ownRow(after.list,source.questId),source)&&
            (ownTurnIn===null||ownTurnIn.owner===source.owner&&sameDelivery(row,ownTurnIn))?source:null;
        }
        return sent;
      },
      rejectedOwnTurnIn(held) {
        const view=held?heldOwnList():ownCurrent(),sent=ownTurnIn;
        if(view===null)return;
        // The explicit native hold is already a current actor-wide refusal
        // of all actions; it has no particular quest ref, nor does retiring
        // this exact owned LIST require the bag/pose to be freshly ready.
        // For TURN_IN_FAILED, corroborate the still-listed exact own
        // delivery actually sent on this owner.
        const matched=held?true:
          sent!==null&&sent.owner===view.owner&&view.tick>=sent.tick&&
            sameDelivery(ownRow(view.list,sent.questId),sent);
        if(!matched)return;
        ownTurnIn=null;
        ownList=null;
        // The real bag and old LIST decoding/polling/refresh rules stay.
        // No new request, hold or retry is introduced here.
        bountyPanel.refreshOwnMaterials();
      },
      applied(questId, npcId) {
        if(ownTurnIn!==null&&ownTurnIn.owner===ownerNow()&&ownTurnIn.questId===questId&&ownTurnIn.npcId===npcId)
          ownTurnIn=null;
        const list = ownList;
        if (list === null || list.owner !== ownerNow() ||
            !list.rows.some((row) => row.questId === questId && row.npcId === npcId)) return;
        // The original success already changed this row. The original
        // immediate LIST will repaint it; remaining stock cannot revive it.
        ownList = null;
        if (coarsePointer) bountyPanel.refreshOwnMaterials();
      },
      facts(npcId) {
        const owner = ownerNow(), list = ownList, bag = ownBag;
        if (owner === null || owner.session.ordinaryActionViewReady !== true ||
            owner.roomId !== handle.store.state.roomId || list?.owner !== owner || bag?.owner !== owner) return undefined;
        return bountyFactsOf(list.rows, npcId, (id) => bag.counts.get(id) ?? 0);
      },
    };
  }

  if (coarsePointer && session !== null) {
    touchActions.setTouchCraftWelcomeSource(currentTouchCraftWelcome);
  }
  // Fine-pointer crafting is its own entry; leave the three touch panel mounts unchanged.
  if (!coarsePointer && session !== null) {
    const mountCurrentDesktopCraft = (): void => {
      touchActions.mountDesktopCraft(root, () => {
        const current = session, owner = desktopCraftWelcome;
        return owner !== null && current?.ordinaryActionViewReady === true &&
          owner.session === current && owner.epoch === current.epoch &&
          owner.actorId === handle.store.localPlayerId ? owner : null;
      });
    };
    retireDesktopCraft = (welcomed) => {
      // Retire the native button too; closing only the panel can keep an old press alive.
      touchActions.close();
      touchActions.dispose();
      if (welcomed) mountCurrentDesktopCraft();
    };
    if (session.state === 'live') mountCurrentDesktopCraft();
  }
  const onAlchemyRecoveryKey = (ev: KeyboardEvent): void => {
    // No legacy send may precede or overlap an untagged recovery collect on this new socket.
    if (touchActions.ownsRecipeSearchKey(ev.target)) return;
    if (originalTownStorage?.ownsKey(ev.target)) return;
    if (ev.key !== '3' || !alchemyPanel.blocksLegacyBrew()) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };
  if (coarsePointer && session !== null) {
    type Welcome = Readonly<{ session: SessionHandle; epoch: number; roomId: string; actorId: string }>;
    type Flight = AlchemySentAction & { owner: Welcome; unconfirmed: boolean };
    let welcomedEpoch: number | null = null;
    let alchemyWelcome: Welcome | null = null;
    let repeated = false;
    let flight: Flight | null = null;

    const acceptedWelcome = (): Welcome | null => {
      const current = session, owner = alchemyWelcome;
      return owner !== null && owner === desktopCraftWelcome && current?.state === 'live' &&
        owner.session === current && owner.epoch === current.epoch &&
        owner.actorId === handle.store.localPlayerId ? owner : null;
    };
    const readyWelcome = (): Welcome | null => {
      const owner = acceptedWelcome();
      return owner?.session.ordinaryActionViewReady === true ? owner : null;
    };
    const alchemyWait = (): string | null => {
      if (session?.connectionTerrain.ready !== true) return null; // Let the ordinary entry report a real disconnect.
      if (repeated) return '炼金已暂停，请刷新重新连接。';
      if (flight !== null) return flight.unconfirmed
        ? '上一笔炼金结果未确认，请核对背包，重连后手动取回。'
        : '上一笔炼金待确认，这次没有发送。';
      return readyWelcome() === null ? '炼金：等本次人物和背包同步后再按。' : null;
    };
    const retireFlight = (): Flight | undefined => {
      const old = flight ?? undefined;
      flight = null;
      return old;
    };

    phoneAlchemySendGate = (request) => {
      const wait = alchemyWait();
      if (wait !== null) return { wait };
      const owner = readyWelcome();
      if (owner === null) return null;
      const { collect, itemIds, itemId } = request.payload;
      const verb: AlchemySentAction | null = collect === true ? { kind: 'collect' }
        : Array.isArray(itemIds) ? { kind: 'material' }
          : typeof itemId === 'number' ? { kind: 'legacy', itemId } : null;
      if (verb === null) return { wait: '炼金无法确认本次操作，这次没有发送。' };
      // ActionEntry approves the locally built request and reports the real write synchronously.
      return { onSent: () => { flight = { ...verb, owner, unconfirmed: false }; } };
    };
    phoneAlchemyReceipt = (receipt) => {
      const pending = flight;
      if (pending === null || pending.unconfirmed || repeated || acceptedWelcome() !== pending.owner) return false;
      // The current welcome and single real send own the reply. Fields check its shape, not a request ID.
      if (receipt.ok === true && receipt.kind === 'OK' && receipt.reason === undefined &&
          isOwnAlchemySuccess(pending, receipt.effect, (id) => ITEM_BY_ID.get(id)?.name)) {
        flight = null;
        return true;
      }
      if ((pending.kind === 'material' || pending.kind === 'legacy') &&
          isOwnAlchemyLabRefusal(receipt, pending.kind)) {
        flight = null;
        return true;
      }
      const rejection = receipt.ok === false && receipt.effect === undefined &&
        typeof receipt.reason === 'string' && receipt.reason.trim() !== '';
      if (rejection && (receipt.kind === 'THROTTLED' || receipt.kind === 'PERMISSION' ||
          receipt.kind === 'NOT_IMPLEMENTED')) {
        // The room budget, action permission and missing host/stock read reject before asset work.
        flight = null;
        return true;
      }
      // Some INVALID branches run rollback; INTERNAL can arrive after inventory or mailbox work.
      // Show the actual rejection once, but do not interpret it as a refund or free this socket's slot.
      pending.unconfirmed = true;
      alchemyPanel.markResultUnconfirmed();
      return rejection && (receipt.kind === 'INVALID' || receipt.kind === 'INTERNAL');
    };

    onAlchemyWelcomed = () => {
      const current = session;
      if (current === null) return;
      repeated = current.epoch === welcomedEpoch;
      welcomedEpoch = current.epoch;
      alchemyWelcome = repeated ? null : desktopCraftWelcome;
      alchemyPanel.welcomeChanged(repeated, retireFlight());
    };
    alchemyPanel.bindConnection(readyWelcome, alchemyWait);
    onAlchemyLinkLost = () => {
      alchemyWelcome = null;
      alchemyPanel.connectionLost(retireFlight());
    };
    window.addEventListener('keydown', onAlchemyRecoveryKey, true);
  }
  /* ★ WS-FND-284(G19-⑨):固定差事的叹号 / 问号。进度帧没到(`npcQuestProgress === null`)⇒ 纯函数回落到「有差事就亮叹号」;
     「材料够」用与悬赏同一份背包明细(`haveDetail`),每次现读,所以背包变了问号同帧跟着变。 */
  handle.setNpcQuestOfferSource((n) => staticQuestOffer(npcQuestProgress, n, (id) => haveDetail[String(id)] ?? 0));
  /* ★ WS-FND-311(G27):主线指引那一行。键盘与触屏都挂(文案按 `coarsePointer` 选表,见逐帧的 `planMainlineHud`);整层 `pointer-events:none`,
     不进 `pointerConsumedByUi`(它不吃任何触点,摇杆 / 按钮条 / 圆钮列的命中判定不受影响)。
     ⚠️ 位置是契约:必须在 WS-FND-296 / 305(`const alchemyPanel = createAlchemyPanel({` → `if (coarsePointer) bountyPanel.mount(root);`)与
     WS-FND-307(`const touchActions = createTouchActions({` → `handle.setBountyFactsSource(`)摘取的两段**之外**:
     那两个套件把真源码摘出来在假环境里执行,段里多出 `createMainlineLine` 就是 `is not defined`(307 曾因此从 11/11 掉到 3/11)。 */
  const mainlineLine = createMainlineLine();
  mainlineLine.mount(root);
  /* ★ WS-FND-397(L6 / G48):新居民头顶标记的事实源(叹号 / 问号)。位置是契约:必须在 `mainlineLine.mount(root);` 之后、
     WS-FND-296 / 305 与 307 摘取的两段之外、`setNpcQuestOfferSource` 那一整句与 `mainlineLine` 创建 / 挂载之间不许插东西(311 钉着只许空白)。
     「材料够」与悬赏、旧差事同一份背包明细(`haveDetail`),每次现读,所以背包变了问号同帧跟着变;换人由 `storyProgressFor` 裁决。 */
  handle.setNpcStoryOfferSource((n) => storyQuestOffer(storyProgressFor(npcStoryProgress, npcStoryOwner, playerId), n.id, (id) => haveDetail[String(id)] ?? 0));
  /* ★ WS-FND-521 / 522(pnl):任务面板(`ui/npc_panel_shell.ts`)。搭话成功的回执(`NPC_TALK`)到了就把「这位居民要什么、你有几件、能不能交」摆出来;
     键盘与触屏都挂(不进 `if (coarsePointer)`),触屏的「再说一次」入口就是提示卡。
     头顶标识的两路事实(固定差事 / 新居民)与世界里的叹号 / 问号同源,所以面板脚注里的「谁有事找你」不会与头顶打架。
     位置是契约:在 `setNpcStoryOfferSource` 那一句之后,避开 WS-FND-296 / 305 / 307 / 311 / 398 摘取与钉住的段落。 */
  const npcPanel = createNpcPanel({
    itemName: (id) => alchemyPanel.nameOf(id),
    have: (id) => haveDetail[String(id)] ?? 0,
    npcs: () => npcList,
    offerOf: (n) => {
      const wire = npcList.find((w) => w.id === n.id);
      const fixed = wire === undefined
        ? { canAccept: false, canTurnIn: false }
        : staticQuestOffer(npcQuestProgress, wire, (id) => haveDetail[String(id)] ?? 0);
      const story = storyQuestOffer(storyProgressFor(npcStoryProgress, npcStoryOwner, playerId), n.id, (id) => haveDetail[String(id)] ?? 0);
      return { canAccept: fixed.canAccept || story.canAccept, canTurnIn: fixed.canTurnIn || story.canTurnIn };
    },
    touch: coarsePointer,
    othersOpen: () => touchActions.isOpen() || alchemyPanel.isOpen() || bountyPanel.isOpen() || merchantShelf?.isOpen() === true || originalTownStorage?.isOpen()===true,
    onShow: () => { touchActions.close(); alchemyPanel.close(); bountyPanel.close(); merchantShelf?.close(); originalTownStorage?.close(); },
    keyTarget: window,
    distanceTo: (id) => {
      const me = authoritativeCenter(), who = npcList.find((w) => w.id === id);
      return me === null || who === undefined ? null : Math.hypot(who.x - me.x, who.y - me.y);
    },
    /* 居民自己走开不收面板,见端口注释。 */
    playerAt: authoritativeCenter,
  });
  npcPanel.mount(root);
  onNpcDialogueLinkLost = () => npcPanel.close();
  retireOwnFinaleDiary=()=>npcPanel.clearOwnFinaleDiary();
  mainlineLine.setLocalObjective(() => {
    // Keep observing the first ingot even during a hunt. Until it arrives,
    // an accepted errand owns both the displayed goal and the gather button.
    const pick = coarsePointer ? firstPickNow() : null;
    // G96: keep the accepted first-pick trail ahead of the optional final hint.
    // Only the original phone path's own current, complete raw bag may say
    // pudding is ready. An old render bag, recipe result or starter is not proof.
    if (coarsePointer && mainlineView?.step === 6 && (!pick || !npcQuestProgress?.has('npc_carpenter')) &&
        mainlineView.stepId === 'boss' && mainlineView.done === false &&
        session?.state === 'live' && session.serverContentClaim === 'v1-unverified' &&
        session.mainlineFrames > stepsAtWelcome && jellyAltar !== undefined &&
        jellyAltar.bossId === BOBO_FIRST_COURT.boss && jellyAltar.offeringId === BOBO_FIRST_COURT.item &&
        jellyAltar.x === BOBO_FIRST_COURT.x && jellyAltar.y === BOBO_FIRST_COURT.y) {
      const prep = readOriginalBoboPrep();
      if (prep.welcome === null || prep.bagFrame === null || prep.have === null) return pick?.hud ?? null;
      const state = handle.store.state;
      const me = state.players.find(p => p.id === playerId);
      if (!me || STATE_FLAG_NAMES[me.stateFlag] !== 'NORMAL' || !(me.hp > 0)) return null;
      const id = BOSS_TARGET_PREFIX + jellyAltar.bossId;
      const seen = state.bosses.some(b => b.id === id || b.bossId === jellyAltar.bossId)
        || bossList.some(b => b.bossId === jellyAltar.bossId);
      const ready = planMainlineHud.puddingReady(mainlineView, prep.have[String(BOBO_FIRST_COURT.item)]);
      if (npcPromptWelcome() === null ||
          !npcList.some(n => n.id === 'npc_carpenter' && n.quest?.id === 'quest_first_pick')) {
        return seen ? null : ready ?? pick?.hud ?? null;
      }
      if (!seen && ready === null) {
        const goal = originalBoboPrepGoal(prep);
        return goal === null ? pick?.hud ?? null : { text: '主线 6/6 · ' + goal.hint, done: false };
      }
      // The boss may outlast the offering. Never infer a successful summon
      // from a missing pudding or turn a retained stand into an attack hint.
      if (seen) {
        const source = currentBossHudSource(id);
        const mode = source === null || source.place.x !== jellyAltar.x || source.place.y !== jellyAltar.y
          ? 'check' : readPreferredBossHud()?.row === source.row ? 'attack' : 'select';
        return planMainlineHud.firstCourt(mainlineView, me, jellyAltar, ALTAR_USE_RANGE, mode, mapToStick, null);
      }
      // gameHud.update has just decided which card won this frame. Talk and
      // pickup take precedence. Do not recompute a different action here.
      const card = jellyOfferPaint;
      const offer = card !== null && card.bag === bag && card.prompt.owner === prep.welcome
        && sameAltar(card.prompt.action.place, jellyAltar);
      const leg = offer ? null : firstAltarLeg(prep.welcome, me, predictor.pos, session.connectionTerrain, chunkStore);
      return planMainlineHud.firstCourt(mainlineView, me, jellyAltar, ALTAR_USE_RANGE,
        offer ? 'offer' : 'carry', mapToStick, leg);
    }
    if (mainlineView?.step !== 5 || (pick && npcQuestProgress?.has('npc_carpenter'))) return pick?.hud ?? null;
    const current = session, store = handle.store;
    if (current?.state !== 'live' || !current.ordinaryActionViewReady || !current.connectionTerrain.ready ||
        !(current.mainlineFrames > stepsAtWelcome) || store.authorityStale || !playerId || store.localPlayerId !== playerId) return null;
    const me = store.state.players.find(p => p.id === playerId);
    if (!me || STATE_FLAG_NAMES[me.stateFlag] !== 'NORMAL') return null;
    // Match the selection that the attack handler would keep. Do not
    // clear a selection, submit an attack or use prediction for distance.
    const sel = selectedMob();
    const kept = sel !== null && resolveSelection(sel, store.state.wildlife, bossList, predictor.pos).kind === 'keep';
    const liveHunt = planMainlineHud.huntBearing(mainlineView, me, store.state.wildlife, kept ? sel : null, coarsePointer, mapToStick);
    if (liveHunt !== null || kept || current.serverContentClaim !== 'v1-unverified') return liveHunt;
    // Static camp positions only describe the ordinary island. Require the
    // current personal play session and its own original carpenter frame.
    const owner = currentTouchCraftWelcome();
    if (owner?.roomId !== 'play' || current.store !== store || store.state.roomId !== owner.roomId || npcPromptWelcome() === null ||
        !npcList.some(n => n.id === 'npc_carpenter' && n.quest?.id === 'quest_first_pick')) return null;
    return planMainlineHud.huntCamp(mainlineView, me, mapToStick);
  });

  // The first ordinary shelf is at V1 Town's three native market stalls. Their
  // coordinates only narrow the hint; both cells must actually be loaded now.
  const merchantView = (): MerchantShelfView | null => {
    const current = session;
    const ter = current?.connectionTerrain;
    if (current === null || ter?.ready !== true) return null;
    const stamp = offerPromptOwner(); // accepted welcome, full own pose and this socket's bag
    if (merchantOwner === null && stamp !== null) {
      merchantOwner = { session: stamp.session, epoch: stamp.epoch, roomId: stamp.roomId, playerId: stamp.actorId };
    }
    const owner = merchantOwner;
    if (owner === null || owner.session !== current || owner.epoch !== current.epoch ||
        owner.playerId !== handle.store.localPlayerId) return null;
    const noCounter = { owner, counter: null };
    // Loss of the live view on the same physical socket blocks all new sends,
    // but keeps the owner only for an already pending, individually matched receipt.
    if (stamp === null || stamp.roomId !== owner.roomId) return noCounter;
    const me = handle.store.state.players.find((p) => p.id === owner.playerId);
    if (me === undefined || !(me.hp > 0) ||
        !Number.isFinite(me.x) || !Number.isFinite(me.y) || !Number.isFinite(me.z)) return noCounter;
    const foot = cellUnder(me);
    const y = WORLD_CENTER + 5;
    if (Math.abs(foot.y - y) > 1 || foot.x < WORLD_CENTER + 13 || foot.x > WORLD_CENTER + 21) return noCounter;
    const loaded = (wx: number, wy: number) => {
      const cx = Math.floor(wx / CHUNK_SIZE), cy = Math.floor(wy / CHUNK_SIZE);
      const word = ter.get(terrainChunkKey(cx, cy))?.tiles[(wy - cy * CHUNK_SIZE) * CHUNK_SIZE + wx - cx * CHUNK_SIZE];
      return word === undefined ? null : unpackTile(word);
    };
    const feet = loaded(foot.x, foot.y);
    if (feet === null || isFluidBase(feet.base) || isSolidObj(feet.obj)) return noCounter;
    const z = groundZOf(feet);
    // This is a display hint, not a declaration about native vitals, fluid or ability to trade.
    if (z < 0 || me.z !== z) return noCounter;
    for (const dx of [14, 17, 20]) {
      const x = WORLD_CENTER + dx;
      if (Math.abs(x - foot.x) + Math.abs(y - foot.y) !== 1) continue;
      const tile = loaded(x, y);
      if (tile?.obj === 515 && !isFluidBase(tile.base) && groundZOf(tile) === z) {
        return { owner, counter: { x, y } };
      }
    }
    return noCounter;
  };
  let merchantEntry: { button: HTMLButtonElement; shown: MerchantShelfView; stopPlacement: () => void } | null = null;
  const removeMerchantEntry = (): void => {
    merchantEntry?.stopPlacement();
    merchantEntry?.button.remove();
    merchantEntry = null;
  };
  if (coarsePointer && session !== null) {
    const panel = createMerchantShelf({
      current: merchantView,
      catalog: (input) => actionEntry.merchantCatalog(input).sent,
      buy: (input) => actionEntry.merchantShelfBuy(input).sent,
      notice: (text) => { lastNotice = text; noticeSeq += 1; },
    });
    merchantShelf = panel;
    panel.mount(root);
    const otherCardsOpen = () =>
      npcPanel.isOpen() || touchActions.isOpen() || alchemyPanel.isOpen() || bountyPanel.isOpen() || handle.textInputActive() || originalTownStorage?.isOpen()===true;
    // Keep the three original panels' own interlock intact; coordinate this fourth card here.
    const onShelfOpened = panel.subscribeOpened.bind(panel);
    onShelfOpened(() => {
      removeMerchantEntry();
      originalTownStorage?.close();
      handle.closePanel();
      npcPanel.close();
      touchActions.close();
      alchemyPanel.close();
      bountyPanel.close();
    });
    for (const card of [touchActions, alchemyPanel, bountyPanel]) {
      const onOtherCardOpened = card.subscribeOpened.bind(card);
      onOtherCardOpened(() => { panel.close(); originalTownStorage?.close(); });
    }

    // Read only the room HUD's painted rectangles; no old control is repositioned.
    const shelfNeighbours = Array.from(root.querySelectorAll<HTMLElement>(
      '#gamehud > *, #mainline_line, #touch_actions > [data-touch-action], #touch_notice, #alchemy_entry, #bounty_entry',
    ));
    const placeShelfEntry = (button: HTMLButtonElement): (() => void) => {
      const edge = (side: 'top' | 'left' | 'right' | 'bottom') => `calc(8px + env(safe-area-inset-${side},0px))`;
      const place = (): void => {
        if (!button.isConnected) return;
        button.hidden = false;
        button.style.left = edge('left');
        button.style.right = '';
        button.style.top = 'calc(204px + env(safe-area-inset-top,0px))';
        button.style.bottom = '';
        button.style.width = '104px';
        if (window.innerWidth > 640 || window.innerHeight >= 500) return;

        // The compact old HUD moves its health cards below the touch bar.
        // Measure both actual safe-area corners, then prefer the bar's free left segment.
        button.style.top = edge('top');
        const { left, top } = button.getBoundingClientRect();
        button.style.left = 'auto';
        button.style.top = 'auto';
        button.style.right = edge('right');
        button.style.bottom = edge('bottom');
        const { right, bottom } = button.getBoundingClientRect();
        button.style.right = '';
        button.style.bottom = '';
        const bounds = shelfNeighbours.map((el) => el.getBoundingClientRect())
          .filter((rect) => rect.width > 0 && rect.height > 0);
        const bar = touchBar.layoutNow()?.bar;
        if (bar !== undefined) {
          bounds.push(DOMRect.fromRect({ x: bar.x, y: bar.y, width: bar.w, height: bar.h }));
        }
        const gap = 4;
        const use = (x: number, y: number, width: number): boolean => {
          if (width < 48 || x < left || y < top || x + width > right || y + 48 > bottom ||
              bounds.some((r) => x < r.right + gap && x + width > r.left - gap &&
                y < r.bottom + gap && y + 48 > r.top - gap)) return false;
          button.style.left = `${x}px`;
          button.style.top = `${y}px`;
          button.style.width = `${width}px`;
          return true;
        };
        const headerWidth = bar === undefined ? 104 : Math.min(104, Math.floor(bar.x - left - gap));
        if (use(left, top, headerWidth)) return;

        // For a cutout or unusually narrow short view, look for another real free
        // rectangle between existing groups instead of covering the NPC prompt.
        const tops = [top + 196, top, ...bounds.flatMap((r) => [r.bottom + gap, r.top - 48 - gap])];
        for (const width of [104, 80, 64, 48]) {
          const starts = [left, ...bounds.flatMap((r) => [r.right + gap, r.left - width - gap])];
          for (const y of tops) for (const x of starts) if (use(x, y, width)) return;
        }
        button.hidden = true; // No 48px rectangle in the compact layout; never steal an old target.
      };
      place();
      window.addEventListener('resize', place);
      const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
      for (const el of shelfNeighbours) observer?.observe(el);
      return () => {
        window.removeEventListener('resize', place);
        observer?.disconnect();
      };
    };

    // Only the actual selected native WELCOME may paint the fixed original
    // town #513 entry; no inference from play, old chest names or a tile alone.
    const originalTownStorageView=():OriginalTownStorageView|null=>{
      try{
      const current=session,owner=originalTownStorageWelcome;
      if(current===null||owner===null||owner!==desktopCraftWelcome||craftLabelLink?.firstWelcome!==owner||
          owner.session!==current||owner.epoch!==current.epoch||owner.roomId!=='play'||
          owner.actorId!==playerId||owner.actorId!==handle.store.localPlayerId||
          current.state!=='live'||!current.connectionTerrain.ready)return null;
      const observed=originalTownStorageBag;
      const bag=observed?.owner===owner&&observed.stillCurrent()?observed.snapshot:null;
      const bagProof=bag!==null&&observed?.proof?.owner===owner.actorId?observed.proof:null;
      const noSite={owner,atSite:false,bag,bagProof};
      if(bag===null||!current.ordinaryActionViewReady||handle.store.authorityStale!==false||
          handle.store.state.roomId!==owner.roomId)return noSite;
      const own=handle.store.state.players.filter(p=>p.id===owner.actorId),me=own[0];
      if(own.length!==1||!me||![me.x,me.y,me.z].every(Number.isFinite)||
          Math.hypot(me.x-TOWN_STORAGE.x,me.y-TOWN_STORAGE.y)>TOWN_STORAGE.reach)return noSite;
      // The old chest reach is planar. Don't impose a new health, foot,
      // elevation, LOS or movement-state permission in a display helper.
      const terrain=current.connectionTerrain,x=TOWN_STORAGE.x,y=TOWN_STORAGE.y;
      if(gatherViewBlockAt(x,y)!==null)return noSite;
      const cx=Math.floor(x/CHUNK_SIZE),cy=Math.floor(y/CHUNK_SIZE);
      const word=terrain.get(terrainChunkKey(cx,cy))?.tiles[(y-cy*CHUNK_SIZE)*CHUNK_SIZE+x-cx*CHUNK_SIZE];
      return word!==undefined&&unpackTile(word).obj===TOWN_STORAGE.siteId?{owner,atSite:true,bag,bagProof}:noSite;
      }catch{return null;}
    };
    const storage=createOriginalTownOwnStorage({
      current:originalTownStorageView,
      send(owner,input){
        const now=originalTownStorageView(),current=session,intent=originalTownOwnStorageIntent(input);
        return now?.owner===owner&&now.atSite&&now.bag!==null&&current!==null&&owner.session===current&&
          current.state==='live'&&intent!==null&&current.sendAction(intent);
      },
      otherOpen:()=>touchBar.active!==UiPanel.NONE||handle.textInputActive()||npcPanel.isOpen()||
        touchActions.isOpen()||alchemyPanel.isOpen()||bountyPanel.isOpen()||panel.isOpen(),
      onOpen(){removeMerchantEntry();panel.close();handle.closePanel();npcPanel.close();touchActions.close();alchemyPanel.close();bountyPanel.close();},
      notice(text){lastNotice=text;noticeSeq+=1;},
    });
    originalTownStorage=storage;
    storage.mount(root,placeShelfEntry); // Same nonoverlapping native counter-button slot, not a new HUD layout.

    paintMerchantShelf = () => {
      panel.update(); // local scope only; never poll the store or retry a purchase on a frame
      const fresh = panel.isOpen() || otherCardsOpen() ? null : merchantView();
      if (fresh === null || fresh.counter === null) { removeMerchantEntry(); return; }
      const before = merchantEntry?.shown;
      if (before !== undefined && before.owner.session === fresh.owner.session && before.owner.epoch === fresh.owner.epoch &&
          before.owner.roomId === fresh.owner.roomId && before.owner.playerId === fresh.owner.playerId &&
          before.counter?.x === fresh.counter.x && before.counter?.y === fresh.counter.y) return;
      removeMerchantEntry();
      // A gesture on a detached button cannot turn into a click for a different counter or session.
      const button = root.ownerDocument.createElement('button');
      button.type = 'button';
      button.textContent = '查看货架';
      button.style.cssText = 'position:fixed;z-index:21;box-sizing:border-box;min-width:48px;height:48px;'
        + 'padding:4px;border:2px solid #f6d9a8;border-radius:12px;color:#fff8ec;'
        + 'background:#3e2723;font:700 15px/16px system-ui,sans-serif;overflow-wrap:anywhere;'
        + 'cursor:pointer;touch-action:manipulation;';
      button.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      const activation = (ev: KeyboardEvent): void => {
        if (ev.key === ' ' || ev.key === 'Enter' || ev.code === 'Space') ev.stopPropagation();
      };
      button.addEventListener('keydown', activation);
      button.addEventListener('keyup', activation);
      button.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (merchantEntry?.button === button && button.parentNode === root && !button.hidden && !otherCardsOpen()) panel.open(fresh);
      });
      root.appendChild(button);
      merchantEntry = { button, shown: fresh, stopPlacement: placeShelfEntry(button) };
    };
  }

  // The original single bed is only a local interaction hint. The server still
  // decides COZY_BEDROOM from its native room scan, and the action has no target payload.
  if (coarsePointer && session !== null) {
    const restOwner = () => {
      const current = session, welcome = desktopCraftWelcome;
      return current !== null && welcome !== null && current.ordinaryActionViewReady &&
        current.connectionTerrain.ready && craftLabelLink?.firstWelcome === welcome &&
        welcome.session === current && welcome.epoch === current.epoch &&
        welcome.actorId === handle.store.localPlayerId && welcome.roomId === handle.store.state.roomId ? welcome : null;
    };
    const nearOriginalBed = (): PhoneRestFoot | null => {
      const owner = restOwner();
      if (owner === null || touchBar.active !== UiPanel.NONE || handle.textInputActive() ||
          touchActions.isOpen() || alchemyPanel.isOpen() || bountyPanel.isOpen() ||
          npcPanel.isOpen() || merchantShelf?.isOpen() === true || originalTownStorage?.isOpen()===true) return null;
      const me = handle.store.state.players.find((p) => p.id === owner.actorId);
      if (me === undefined || !Number.isFinite(me.hp) || me.hp <= 0 ||
          STATE_FLAG_NAMES[me.stateFlag] !== 'NORMAL' ||
          !Number.isFinite(me.x) || !Number.isFinite(me.y) || !Number.isFinite(me.z)) return null;
      const foot = cellUnder(me);
      const predicted = cellUnder(predictor.pos);
      if (predicted.x !== foot.x || predicted.y !== foot.y) return null;
      const terrain = owner.session.connectionTerrain;
      const currentWord = (x: number, y: number): number | null => {
        if (x < 0 || y < 0 || gatherViewBlockAt(x, y) !== null) return null;
        const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE);
        return terrain.get(terrainChunkKey(cx, cy))?.tiles[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + x - cx * CHUNK_SIZE] ?? null;
      };
      const footWord = currentWord(foot.x, foot.y);
      if (footWord === null) return null;
      const at = unpackTile(footWord);
      if (isFluidBase(at.base) || isSolidObj(at.obj) || groundZOf(at) !== me.z) return null;
      for (const [dx, dy] of [[-1, 0], [0, -1], [1, 0], [0, 1]] as const) {
        const bedX = foot.x + dx, bedY = foot.y + dy;
        const bedWord = currentWord(bedX, bedY);
        if (bedWord === null) continue;
        const bed = unpackTile(bedWord);
        if (bed.obj === 517 && !isFluidBase(bed.base) && groundZOf(bed) === me.z &&
            promptNow().action.kind === 'none' && restOwner() === owner) {
          return { owner, transport: { session: owner.session, epoch: owner.epoch },
            x: foot.x, y: foot.y, bedX, bedY, footWord, bedWord };
        }
      }
      return null;
    };
    phoneRest = createPhoneRest({
      owner: restOwner,
      // The raw action write checks actual OPEN. Do not require a gameplay
      // view to record old K traffic, only its actual native connection generation.
      transport: () => {
        const wire = session;
        return wire === null ? null : { session: wire, epoch: wire.epoch };
      },
      nearby: nearOriginalBed,
      send: () => {
        const out = actionEntry.sleep();
        lastAction = out.status;
        return out.sent;
      },
      say: (text) => { lastNotice = text; noticeSeq += 1; },
    });
  }

  /**
   * ★ WS-FND-166:**UI 与摇杆 / 攻击的互斥** —— 先判 UI,再判摇杆。
   *
   * ## 修前是什么样(实测)
   *
   * 摇杆只管"指针类型"(`pointerType !== 'mouse'`),而它的监听挂在 `window`
   * **冒泡层**:手指按在背包面板上往下拖时,`boot` 的画布监听**先**执行并拿起格子,
   * `main` 的 window 监听**随后**照样开摇杆 ⇒ 「单指拖背包时角色一边走」。
   * 两条监听各自都"工作正常",所以没有任何断言会红。
   *
   * ## 现在
   * 「这一下归不归 UI」由**纯判定**回答(`boot.uiHitAt` → `ui/panel_hit.uiConsumesPoint`,
   * 面板容器也算)加上触摸条自己的命中(`hitTouchBar`) ⇒ 与事件注册顺序无关。
   */
  function pointerConsumedByUi(x: number, y: number): boolean {
    const counterButton = merchantEntry?.button.getBoundingClientRect();
    if (counterButton !== undefined && x >= counterButton.left && x < counterButton.right &&
        y >= counterButton.top && y < counterButton.bottom) return true;
    return touchBar.hitAt(x, y) !== null || handle.uiHitAt(x, y) || gameHud.hitAt(x, y) || touchActions.hitAt(x, y) || alchemyPanel.hitAt(x, y) || bountyPanel.hitAt(x, y) || npcPanel.hitAt(x, y)
      || merchantShelf?.hitAt(x, y) === true || originalTownStorage?.hitAt(x,y)===true;
  }

  /* ═══ ★ WS-FND-485(G10 / V5 剩项):触屏轻点的分派、点放模式与「攻」指定目标的接线 ═══
     纯规则在 `ui/tap_pick.ts` / `ui/place_tap.ts` / `stage/boss_places.ts`(判据 WS-FND-480 ~ 484),这里只取数与发送。
     落点坐标:`attackNearest('tap')` 由 `onStickEnd` 同步调用,而 `onStickEnd` 只判「是不是轻点」、拿不到抬手的屏幕坐标
     (它被 WS-FND-336 摘成源码钉住,不在那里加东西),所以在**捕获相**记一份最近一次抬手点:捕获相先于任何冒泡监听,
     与 `onStickEnd` 的注册先后无关;每一次抬手都会覆盖,拖动后抬手留下的点不会被下一次轻点误用。 */
  let lastTapPoint: { x: number; y: number } | null = null;
  const recordTapPoint = (ev: PointerEvent): void => { lastTapPoint = { x: ev.clientX, y: ev.clientY }; };
  window.addEventListener('pointerup', recordTapPoint, true);
  /** 点放模式:状态 = 开启时手上那件物品的 id,0 = 关(`ui/tap_pick.ts#nextPlaceMode`);手持物被别的路径改掉 ⇒ `placeModeOn` 自动判关。 */
  let tapPlaceMode = 0;
  /** 点地放置要避开的占格(玩家 / 怪 / 居民 / Boss),取数同一份权威快照;服务端 `placeBlock` 也判「该格无实体」,这里只是提前说人话。 */
  const tapOccupants = (): { x: number; y: number; name: string }[] => {
    const out: { x: number; y: number; name: string }[] = [];
    for (const p of handle.store.state.players) out.push({ x: p.x, y: p.y, name: p.name });
    for (const w of handle.store.state.wildlife) out.push({ x: w.x, y: w.y, name: MOB_BY_ID.get(w.mobId)?.name ?? w.mobId });
    for (const n of npcList) out.push({ x: n.x, y: n.y, name: n.name });
    for (const b of bossList) out.push({ x: b.x, y: b.y, name: targetLabelOf(`${BOSS_TARGET_PREFIX}${b.bossId}`) });
    return out;
  };
  /**
   * 一次触屏轻点先过这里:点中怪 / Boss ⇒ 选中它(`true`);点放模式开着、点的是空地 ⇒ 点地放置(`true`);
   * 其余(没点中 / 相机读不到 / 没开点放 / 没记到落点)⇒ `false`,调用方落回老链路。
   * 地面高度取客户端区块库里的海拔层(与 `boot.ts` 的 `zAt` 同一份 `ELEV_TO_Z`),块没到 ⇒ 按 0。
   */
  function dispatchTap(): boolean {
    const pt = lastTapPoint;
    lastTapPoint = null;
    if (pt === null || session === null) return false;
    const cellAt = cellReaderOf(chunkStore);
    const groundZOf = (cx: number, cy: number): number => {
      const c = cellAt(cx, cy);
      return c === null ? 0 : (ELEV_TO_Z[c.elev & 0x3] ?? 0);
    };
    const decision = decideTap({
      sx: pt.x, sy: pt.y,
      cam: cameraFromSummary(handle.summary()),
      targets: pickableTargets(handle.store.state.wildlife, bossList),
      groundZOf,
      placeMode: placeModeOn(tapPlaceMode, lastItemId),
    });
    if (decision.kind === 'select') {
      setSelectedMob(decision.id);
      rememberBossHudSelection(decision.id);
      lastHit = `已选中「${targetLabelOf(decision.id)}」,点「攻」打它`;
      return true;
    }
    if (decision.kind === 'place') {
      // 欢迎帧会先于本次人物和背包；旧快照可以绘制，不能用来放置。
      if (session.state === 'live' && !session.ordinaryActionViewReady) {
        lastAction = '点地放置 ✗ 人物和背包尚未同步，请稍后再点';
        return true;
      }
      const out = placeTapAt({
        connected: session.state === 'live',
        me: handle.store.state.players.find((p) => p.id === handle.store.localPlayerId) ?? null,
        heldItemId: lastItemId,
        worldCells: null,
        entityAt: (cell) => occupantNameAt(cell, tapOccupants()),
        objAt: (cell) => cellAt(cell.x, cell.y)?.obj ?? 0,
      }, decision.cell);
      if (!out.send) { lastAction = out.reason; return true; }
      const sent = session.sendAction(out.request);
      lastAction = sent
        ? `点地放置 → 格(${out.cell.x},${out.cell.y})`
        : `点地放置 ✗ 没发出去(连接不可用)`;
      return true;
    }
    return false;
  }
  /** 只核当前欢迎、本人 FULL、可见站位/血量行和旧选择裁决。不是复活/重召身份。 */
  function currentBossHudSource(id: string) {
    const current = session, store = handle.store;
    if (current === null || current.store !== store || current.state !== 'live'
        || !current.ordinaryActionViewReady || !current.connectionTerrain.ready
        || store.authorityStale || store.state.roomId !== 'play' || !seeded
        || !id.startsWith(BOSS_TARGET_PREFIX)) return null;
    const view = current.bossHudActionView;
    const actorId = store.localPlayerId, roomId = store.state.roomId;
    if (view == null || view.bosses !== bossList || actorId === '') return null;
    const actors = store.state.players.filter((row) => row.id === actorId);
    if (actors.length !== 1 || !Number.isFinite(actors[0]!.hp) || actors[0]!.hp <= 0) return null;
    const bossId = id.slice(BOSS_TARGET_PREFIX.length);
    const places = view.bosses.filter((row) => row.bossId === bossId);
    const rows = store.state.bosses.filter((row) => row.id === id || row.bossId === bossId);
    if (places.length !== 1 || rows.length !== 1) return null;
    const place = places[0]!, row = rows[0]!;
    if (row.id !== id || row.bossId !== bossId || !Number.isFinite(place.x) || !Number.isFinite(place.y)
        || !Number.isFinite(row.hp) || !Number.isFinite(row.maxHp)
        || row.hp <= 0 || row.maxHp <= 0 || row.hp > row.maxHp) return null;
    const old = resolveSelection(id, store.state.wildlife, bossList, predictor.pos);
    return old.kind === 'keep' && old.target.boss && old.target.id === id
      ? { current, view, place, row, actorId, roomId } : null;
  }
  function rememberBossHudSelection(id: string): void {
    bossHudPick = null;
    const source = selectedMob() === id ? currentBossHudSource(id) : null;
    if (source === null) return;
    const { current, view, place, row, actorId, roomId } = source;
    bossHudPick = Object.freeze({
      session: current, epoch: current.epoch, welcome: view.welcome, actorId, roomId,
      id, x: place.x, y: place.y, maxHp: row.maxHp,
    });
  }
  function readPreferredBossHud() {
    const pick = bossHudPick;
    if (pick === null) return null;
    const source = selectedMob() === pick.id ? currentBossHudSource(pick.id) : null;
    if (source === null || source.current !== pick.session || source.current.epoch !== pick.epoch
        || source.view.welcome !== pick.welcome || source.actorId !== pick.actorId || source.roomId !== pick.roomId
        || source.place.x !== pick.x || source.place.y !== pick.y || source.row.maxHp !== pick.maxHp) {
      bossHudPick = null;
      return null;
    }
    // 原选择对象仅给残影分代，血量每次仍读真行；不是隐藏的同号重召身份。
    return { row: source.row, selection: pick };
  }
  /**
   * HUD 目标卡的取数:玩家点选的目标仍然有效 ⇒ 卡上画它(名字前挂「◎ 」,见 `ui/game_hud.ts#targetNameOf`);
   * 没选 / 选中失效 ⇒ 退回最近的怪(与基线逐字段相同)。
   * ⚠️ 这里**只读**:不清选中、不写 `lastAction`。清选中与原因句只在 `selectedAttackTarget`(挥刀那一刻)做,
   * 否则每帧都会改一次提示,而「目标卡显示什么」与「这一刀打谁」必须由同一个 `resolveSelection` 裁决,不能各算各的。
   * 血量取权威快照:小怪读 `store.state.wildlife`,Boss 读 `store.state.bosses`(线上 `BossState.hp / maxHp`)。
   */
  function targetCardView(
    near: { mobId: string; hp: number; maxHp: number; d: number } | null,
  ): { name: string; hp: number; maxHp: number; selected?: boolean } | null {
    const sel = selectedMob();
    if (sel !== null) {
      const v = resolveSelection(sel, handle.store.state.wildlife, bossList, predictor.pos);
      if (v.kind === 'keep') {
        if (v.target.boss) {
          const b = handle.store.state.bosses.find((x) => `${BOSS_TARGET_PREFIX}${x.bossId}` === sel);
          if (b !== undefined) return { name: targetLabelOf(sel), hp: b.hp, maxHp: b.maxHp, selected: true };
        } else {
          const w = handle.store.state.wildlife.find((x) => x.id === sel);
          if (w !== undefined) return { name: targetLabelOf(sel), hp: w.hp, maxHp: w.maxHp, selected: true };
        }
      }
    }
    return near === null || near.d > TARGET_SHOW_RANGE ? null : {
      name: MOB_BY_ID.get(near.mobId)?.name ?? near.mobId, hp: near.hp, maxHp: near.maxHp,
    };
  }
  /**
   * 玩家点选过目标 ⇒ 「攻」打的是它:返回 `{ id, d }`(与最近目标同形,id 是发给服务端的实例 id / `boss:<id>`)。
   * 没选 ⇒ `null`;选中失效(死了 / 走出范围 / 不在册)⇒ 清选中、把原因写进 `lastAction`(不写 `lastHit`:
   * 调用方回落到最近目标后会马上写「已发攻击」那一句,会把原因盖掉)、返回 `null`。
   */
  function selectedAttackTarget(): { id: string; d: number } | null {
    const v = resolveSelection(selectedMob(), handle.store.state.wildlife, bossList, predictor.pos);
    if (v.kind === 'none') return null;
    if (v.kind === 'drop') { setSelectedMob(null); lastAction = v.reason; return null; }
    return v.target;
  }
  /**
   * 左键 / 轻点 / 「攻」按钮:打**最近**那只(距离与伤害都由服务端判,客户端只给目标)。
   * `source` 只进那句话 —— 让「这一刀是哪条入口打出来的」可读(`__stageReady.lastTouchIntent`)。
   */
  function attackNearest(source: 'mouse' | 'tap' | 'button' = 'mouse'): void {
    if (session === null) { lastHit = `未联机,打不了(${source})`; return; }
    /* ★ WS-FND-485(G10 / V5 剩项):触屏轻点先过一遍分派 —— 点中怪 / Boss ⇒ 选中它;点放模式开着点空地 ⇒ 点地放置;
       其余(没点中 / 相机读不到 / 没开点放)⇒ 落回下面的老链路,行为与基线逐项相同。鼠标左键与「攻」按钮不走分派。 */
    if (source === 'tap' && dispatchTap()) return;
    /* 玩家点选过目标 ⇒ 「攻」打的是它,不是最近那只;选中失效(死了 / 走出范围 / 不在册)⇒ 清选中、把原因写进 `lastHit`、回落到最近目标。
       下面两行与老链路的发送口径一致(`describeAttackSent` 同一句话,点名选中的那一位)。 */
    const chosen = selectedAttackTarget();
    if (chosen !== null) {
      session.sendAttack({ mobId: chosen.id });
      lastHit = describeAttackSent(source, chosen.id, chosen.d);
      return;
    }
    const w = nearestWildlife(predictor.pos);
    /* ★ WS-FND-231(G10):除了最近的小怪,还有「够得着的 Boss」—— Boss 严格比最近的小怪更近才打 Boss
       (范围与服务端 AOI 唤醒半径同一个数,见 `stage/boss_places.ts`);目标 id 是 `boss:<bossId>`,服务端 `bossTargetOf` 认它。 */
    const target = pickAttackTarget(w, bossList, predictor.pos);
    if (target === null) { lastHit = '附近没有怪'; return; }
    /* 服务端按**实例 id**(`mob_sheep#1`)找目标;发物种 id(`mob_sheep`)会得到 NO_TARGET_MOB,
       攻击静默落空(实测:触屏「攻」24 回合一下没打中)。 */
    session.sendAttack({ mobId: target.id });
    lastHit = describeAttackSent(source, target.id, target.d);
  }
  /**
   * 攻击的**指针入口**(★ WS-FND-166)。
   *
   * 修前只挂 `mousedown`,而摇杆对**每一次触摸**都 `preventDefault()`
   * ⇒ 浏览器不再补发兼容的 `mousedown` ⇒ **手机上永远打不出攻击**,
   * 而控制台一句话都不说。现在三条出口:
   * ```
   * 鼠标左键(`pointerdown` + `pointerType === 'mouse'`)  ⇒ 即刻攻击
   * 触屏轻点(抬手判定,见 `onStickEnd`)                  ⇒ 不拖动就等于攻击
   * 屏幕「攻」按钮(触摸条)                              ⇒ 确定性入口
   * ```
   * ⚠ 先判 UI:按在面板/按钮上的那一下不该挥刀(与摇杆互斥同一口径)。
   */
  window.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    if (pointerConsumedByUi(ev.clientX, ev.clientY)) return;
    if (ev.pointerType === 'mouse') attackNearest('mouse');
  });
  /**
   * 空格 = **攻击**(这条监听),而同一个键在 `net/input.ts` 的 `InputSource.press`
   * 里**同时**会锁存一次 `jump`。
   *
   * ★ 第十轮 P1:这条"一键两义"此前**任何文档都没写**(PLAY.md 与提示条都只说
   *   「空格 攻击」),而它有两个后果:
   * ```
   * 1 玩家以为空格是跳   ⇒ 对,但整条链是异步的:客户端只**锁存**一次 `jump: true`
   *                        随下一条移动命令上行,能不能起跳由世界侧裁决(见下)
   * 2 玩家以为空格是攻击 ⇒ 对,但每按一次还夹带一条带 `jump:true` 的移动命令
   * ```
   * ⇒ 本轮**如实写清**(PLAY.md 的键位表 + `client/index.html` 的提示条都点名),
   *   不拆键位:拆会把「空格 = 攻击」这条已被玩家与 `WS-FND-16`/`WS-FND-113`
   *   钉住的行为无声改掉。跳跃的末端**已接通**(此前这里是「服务端不接」,那句是错的):
   *   `server/src/net/ws_server.ts#parseMoveIntent`(只收字面 `true`)→ `applyJumpIntent`
   *   → `WorldSim.tryPlayerJump`,结果(含拒绝理由)记进 `lastJumpReport`;
   *   判据 `tests/WS-FND-122-protocol-exits.test.ts`。见 `net/input.ts` 的 `jumpLatched` 注释。
   */
  window.addEventListener('keydown', (ev) => {
    /* ★ 第七轮审计 P2:搜索框里打空格应当是"空格",不是"挥一刀"。
       判定走 `net/key_guard.ts`(纯),源是 `boot` 的 `searchMode`(拉,不是回调)。 */
    keyGuard.setTextInput(handle.textInputActive());
    if (keyGuard.textInputActive) return;
    if (ev.key === ' ' || ev.code === 'Space') { ev.preventDefault(); attackNearest(); }
  });

  /**
   * 每 tick 刷一次状态条(连接态不是 live 时变黄 —— 一眼能看出「没连上」)。
   *
   * ★ WS-FND-167:这个函数产出的是**唯一一份** HUD 文本 —— `#status`(看)与
   * `#a11y_panels`(读屏器 / Tab)写的是**同一个数组**。两处各拼一份的话,
   * "屏幕上写了、读屏器念的是别的"这种漂移没人测得出来。
   */
  const paintStatus = (
    pos: { x: number; y: number },
    near: { mobId: string; hp: number; maxHp: number; d: number } | null,
  ): void => {
    const st = session?.state ?? 'offline';
    /* ── ★ WS-FND-167:连接那三行:状态 + **具名 detail** + 阶段 + 退避排程 ──
       修前只有 `连接 connecting` 这一行:黑洞端口永远停在"连接中",而"第几次重试、
       下次什么时候拨"在界面上**根本不存在**(只在 `session` 的内部字段里)。 */
    const sessionLine = `连接 ${st}${lastStateDetail === '' ? '' : `:${lastStateDetail}`}`;
    const phaseLine = session === null
      ? '连接阶段 单机(未联机,不发包)'
      : session.lastTimeout !== null
        ? `连接阶段 已判死:${session.lastTimeout.kind === 'connect' ? '连接' : '握手'}超时`
          + ` ${(session.lastTimeout.ms / 1000).toFixed(1)}s —— ${session.lastTimeout.text}`
        : st === 'connecting'
          ? `连接阶段 连接中...(建立连接上限 ${(CONNECT_TIMEOUT_MS / 1000).toFixed(0)}s /`
            + ` 之后等 welcome 上限 ${(HANDSHAKE_TIMEOUT_MS / 1000).toFixed(0)}s,超时会写明原因)`
          : st === 'live' ? '连接阶段 已握手(收到 welcome)' : '连接阶段 未连接';
    const retryLine = session === null || session.retryDelayMs === null || session.nextRetryAtMs === null
      ? '重试 无(当前没有在排)'
      : `重试 第 ${session.retryCount} 次 · 下次约`
        + ` ${(Math.max(0, session.nextRetryAtMs - Date.now()) / 1000).toFixed(1)}s 后`
        + `(退避 ${(session.retryDelayMs / 1000).toFixed(1)}s / 上限 ${(RECONNECT_MAX_MS / 1000).toFixed(0)}s)`;
    /* ── ★ WS-FND-167 缺口 4:坏包 / 空帧 / 旧帧 / 载荷丢帧 / 拒收**上界面** ──
       修前这几个计数只有 `__stageReady` 里有(而这个字段得开 devtools 才读得到)
       ⇒ "确实在丢数据"在画面上完全看不见。 */
    const diagLine = session === null
      ? '诊断 单机(无会话)'
      : `诊断 坏包 ${handle.store.decodeErrors} 空帧 ${handle.store.emptyFrames}`
        + ` 旧帧 ${handle.store.staleFrames} 丢帧 ${session.droppedFrames} 拒收 ${session.rejectedFrames}`
        /* ★ WS-FND-184:地形帧数也上界面 —— 它是"服务器地形到底到没到"的唯一直接读数;
           只进 `__stageReady` 的话,现场看图仍然分不清"设计图就这样"与"一帧都没到"。 */
        + ` 地形帧 ${session.terrainFrames}`
        + (session.lastTerrainError === null ? '' : ` · 最近地形错误:${session.lastTerrainError}`)
        + (session.lastDropReason === null ? '' : ` · 最近丢帧:${session.lastDropReason}`);
    const lines = [
      sessionLine,
      phaseLine,
      retryLine,
      diagLine,
      /* ★ WS-FND-167:图集/加载那一行 —— 失败时把**原因**写出来(修前只进 summary)。 */
      atlasNote,
      `坐标 ${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}`,
      near === null
        ? '附近 无怪'
        : `最近 ${near.mobId} hp ${near.hp.toFixed(0)}/${near.maxHp.toFixed(0)} (${near.d.toFixed(1)}格)`,
      lastHit,
      /* 动作那两行:回执文案(分类不同话不同)+ 最近碰过的物品。
         背包**明细**不在快照里(只有服务端有)⇒ 这里不编一个数字出来。 */
      lastAction,
      /* ★ 第十轮 P3:最近一条**服务端拒绝原因**(HUD 出口)。修前拒因在客户端
         一个出口都没有 —— 只在 `onState('failed')` 的一瞬 warn,随即被 close 盖掉。 */
      lastReject === '' ? '拒绝 (无)' : lastReject,
      /* ★ 2026-11-15:五个新动作(合成/睡觉/开箱/派对开局)那一行。
         它由**入口**给出:发出去时是"合成 → 已发 (itemId=151)",
         被拒时是"开公共箱 ✗ 你没有这个权限"(四条失败分类四句话)。
         ⇒ 玩家第一次能分清"我按错了"与"服务端不让我做"。 */
      actionEntry.status,
      lastItemId === 0 ? '最近物品 (还没有)' : `最近物品 ${lastItemId}`,
      /* ★ 第十轮:四个热键的**前置**也写进状态条 —— 它是那句话的机器可读版,
         自检/复现脚本据此能判断"这条拒绝是前置没满足,不是参数写错"。 */
      lastItemId === 0
        ? '热键 1/2/3/4 需要「最近物品」(按 E 或 F 先拿一件)'
        : '热键 1/2/3/4 就绪(1 驯养 · 2 购买 · 3 炼金台 · 4 放自动化件)',
      /* ── ★ WS-FND-188:NPC 表与最近一句台词(玩家在**状态条**上也能看到)──
         两个数一起读才分得清「表没到」(`还没收到`)与「表到了但没摆出来」
         (那个看 `__stageReady().npcSpriteCount`)。 */
      lastNpcNote === null ? 'NPC 表 (还没收到)' : lastNpcNote,
      lastNpcTalk === '' ? '台词 (还没说过话)' : `台词 ${lastNpcTalk}`,
    ];
    if (statusEl !== null) {
      statusEl.textContent = lines.join('\n');
      statusEl.classList.toggle('bad', st !== 'live');
    }
    /* ── 玩家 HUD:血条 / 目标 / 情境提示 / 飘字(全部取自上面同一批读数)── */
    {
      const meState = playerId === null
        ? undefined
        : handle.store.state.players.find((p) => p.id === playerId);
      const cur = { talk: lastNpcTalk, action: actionEntry.status, hit: lastHit, notice: noticeSeq };
      /* 触屏上炼金回执由面板自己说人话:炼金的「已发 / ✓」键值串不进 HUD 飘字(桌面热键 3 不变)。 */
      cur.action = toastActionOf(cur.action, coarsePointer);
      if (!toastPrimed) {
        toastPrimed = true;                       /* 开局那几句占位文案不飘 */
      } else if (cur.notice !== toastSeen.notice) {
        toastText = lastNotice;
        toastRevision += 1;
      } else if (cur.talk !== toastSeen.talk) toastText = cur.talk;
      else if (cur.action !== toastSeen.action) toastText = cur.action;
      else if (cur.hit !== toastSeen.hit || pendingHit === cur.hit) {
        toastText = cur.hit;
        if (pendingHit === cur.hit) toastRevision += 1;
      }
      // Keep one winner per frame. A lower-priority receipt must not surface later.
      pendingHit = null;
      toastSeen.talk = cur.talk; toastSeen.action = cur.action; toastSeen.hit = cur.hit; toastSeen.notice = cur.notice;
      gameHud.update({
        me: meState === undefined ? null : {
          /* 没起过名的玩家,服务端拿 userId 当名字;那串字符不该上血条。 */
          name: meState.name === '' || meState.name === meState.id ? '旅人' : meState.name,
          level: meState.level, hp: meState.hp, maxHp: meState.maxHp,
        },
        /* ★ WS-FND-485:选中的目标仍然有效 ⇒ 卡上画它(名字前挂「◎ 」);否则与基线一样取最近的怪。 */
        target: targetCardView(near),
        ...((coarsePointer || session !== null) ? touchPromptToPaint() : {
          prompt: promptNow().text,
        }),
        offerPrompt: jellyOfferToPaint(meState),
        restPrompt: phoneRest?.read() ?? null,
        originalBoboAltarRead: originalBoboAltarRead(),
        toast: toastText, toastRevision,
        bag, bagCapacity, heldItemId: lastItemId,
        /* ★ WS-FND-485:点放模式开着 ⇒ 手持行补「点地放置中」(`ui/game_hud.ts#heldLineOf`),让人看得出下一次轻点空地会放东西而不是攻击。 */
        placeMode: placeModeOn(tapPlaceMode, lastItemId),
        footTerrainUnconfirmed: footTerrainUnconfirmedNow(),
        online: st === 'live',
        offlineText: session === null ? '单机模式' : loginRequired ? '请先登录' : '连接中…',
      }, nowMs());
      touchActions.update();
      alchemyPanel.update();
      /* ★ WS-FND-315(G36):会话不是 `live`(closed / failed / connecting / idle / 没有会话)⇒ 把视图清成 `null`,下面 `update(null)` 整张隐藏。
         修前只看 `mainlineView`:杀服务端后会话 0.1 秒内变 closed,那一行却一直停在旧步数(实测第 4 步文案),直到重连后首个主线帧才被替换
         (旧页面收到的帧序列 1,2,3,4,1)。握手后服务端一定先发一帧主线(WS-FND-311),所以清了不会「再也不显示」;位置在 296 / 305 / 307 摘取段之外。 */
      if (st !== 'live') mainlineView = null;
      /* ★ WS-FND-311(G27):主线指引。`mainlineView === null`(帧没到 / 房间没有读口 / 会话不是 live)⇒ 传 `null` 让那一行整张隐藏,不猜「第 1 步」;
         触屏设备用按钮名文案,键盘设备用键位文案(与 `toastActionOf(…, coarsePointer)` 同一个判据)。`update` 内部文字没变就不碰 DOM。 */
      mainlineLine.update(mainlineView === null ? null : planMainlineHud(mainlineView, { touch: coarsePointer }));
      /* ★ WS-FND-500 / 501(G36 后半):重连后主线名次比断线前低 ⇒ 飘一句「进度回到第 N 步(之前到过第 M 步)」。
         放在 315 清视图与 311 更新句**之后**(它们的摘取段不含这几句);飘字赋值独立于上面 239 / 249 钉着的 toast 链,
         所以同一帧若有 notice / talk / action / hit 变化,下一帧的链会把它顶掉(回退是低频运维事件,可接受)。
         `mainlineView === null`(断线)时判定不读不写记忆;记忆变量与 `mainlineView` 分开,断线清不掉它。 */
      const progressVerdict = judgeProgressRegress(progressMemory, mainlineView, playerId);
      progressMemory = progressVerdict.memory;
      if (progressVerdict.notice !== null) toastText = progressVerdict.notice;
      /* ★ WS-FND-269:悬赏板轮询。连上了才问、没有板(设计图 / 空世界)就停;节拍与边界在 `bountyPollDue`(有判据)。 */
      if (bountyAvailable && bountyPollDue(lastBountyPollMs, nowMs(), st === 'live')) {
        lastBountyPollMs = nowMs();
        actionEntry.bountyBoard({ op: 'LIST' });
      }
      /* ★ WS-FND-521(pnl):任务面板逐帧刷新(背包变了件数跟着变;别的面板展开了就收起本面板)。
         放在 HUD 块末尾:216 钉着 `gameHud.update(…)` 后紧跟 `touchActions.update()`、311 / 315 / 501 钉着主线那几句的相邻关系,插在它们中间都会红。 */
      npcPanel.update();
      paintMerchantShelf?.();
      originalTownStorage?.update();
    }
    /* ★ WS-FND-167:a11y —— 同一份文本按面板归档(读屏器 / Tab 到 `#a11y_panels` 时念)。
       `panel` 那块给的是"当前面板 + 站在哪",`hint` 那块直接取 `#hint` 的文本(一处文案)。 */
    a11y.update({
      session: [sessionLine, phaseLine, retryLine].join('\n'),
      diagnostics: [diagLine, lastReject === '' ? '拒绝 (无)' : lastReject, lastHit].join('\n'),
      load: `${atlasNote}\n${panelNote}`,
      panel: [`当前面板 ${panelNote.replace(/^面板 /, '')}`, `坐标 ${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}`,
        `最近物品 ${lastItemId === 0 ? '(还没有)' : lastItemId}`].join('\n'),
      hint: hintEl?.textContent ?? '键位提示不可读(#hint 缺失)',
    });
  };
  /* ── 动作键位(2026-11-14 第二轮):让「建造 / 拆掉 / 丢下 / 捡起」在浏览器里真的能按 ──

     ⚠️ 目标格的判定**不在**这里:它住在 `net/action_target.ts`(纯函数、有断言,
        见 `tests/WS-FND-22`)。本文件只做"读键 → 调它 → 发报文 → 显示回执"。
        ——判定留在不可测的入口里,就是本仓反复记的那种"改坏了没人知道"。 */
  /* NPC 对话单独一条**捕获阶段**监听。
     `T` 不在 `ACTION_KEYS` 里(它属于 `ENTRY_KEYS`)⇒ 写在下面那条监听里时,
     会先被 `keyGuard.handles` 挡回去,对话永远发不出;同时动作入口那条监听
     会把同一次按键当成「使用道具」。捕获阶段先于两者执行,命中后截断传播。 */
  const clearNpcTalkPress = (): void => { npcTalkHeldCode = null; };
  const releaseNpcTalkPress = (ev: KeyboardEvent): void => {
    if (ev.isTrusted && ev.code === npcTalkHeldCode) clearNpcTalkPress();
  };
  window.addEventListener('keyup', releaseNpcTalkPress, true);
  window.addEventListener('blur', clearNpcTalkPress);
  window.addEventListener('keydown', (ev) => {
    if (ev.isTrusted && !ev.repeat && ev.code === npcTalkHeldCode) clearNpcTalkPress();
    if (handle.textInputActive()) return;
    if (touchActions.ownsDesktopKey(ev.target)) return;
    if (touchActions.ownsRecipeSearchKey(ev.target)) return;
    if (originalTownStorage?.ownsKey(ev.target)) return;
    /* ═══ ★ WS-FND-188:`T` 的**一键两义**(与空格=攻击+跳跃同一形态,但这里分成两支) ═══
     *
     * ## 为什么与 `USE_ITEM` 共用 `T`
     * `T` 在 `ACTION_KEYS` 里已经是「使用道具」(既有键位,`WS-FND-138` 的键位表钉着)
     * ⇒ 新动作**不另占一个键**(占一个字母就会与既有的撞,而撞键的表现是"按了没反应"
     * 或"一次按键两件事")。改成**按情形分派**:
     * ```text
     * 附近 2.5 格内有 NPC(用**权威**坐标判) ⇒ NPC_TALK
     * 否则                                    ⇒ 原来的 USE_ITEM(这条分支一个字都没改)
     * ```
     * ## 为什么用权威位置而不是预测位置
     * 与 `boot` 的 HUD 那一行同源(`telegraphCenterOf`),两边若各用一个位置,
     * 就会出现「提示写着能说话、按下去被拒」—— 而那种错两端都不报错。
     * 拿不到权威位置(`null` = 第一帧还没到)⇒ **不猜**:走原来的 `USE_ITEM`。
     *
     * ## 判定与文案
     * 「够不够近 / 附近是谁」在 `three/boot.ts#nearbyNpc`(纯函数,与
     * `server/src/npc/defs.ts#npcAt` 同口径);这里只做分派与一句话状态。 */
    // 按住 T 不算再聊一次；有 NPC 时也不能把重复事件交给同键的 USE_ITEM。
    if (ev.repeat && ev.key.toLowerCase() === NPC_TALK_KEY) {
      if (promptNow().action.kind === 'talk') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
      return;
    }
    // 只挡原键盘决定为搭话的这一拍；其他 T 保持原道具分派。
    if (ev.key.toLowerCase() === NPC_TALK_KEY && session?.state === 'live' && npcPromptWelcome() === null) {
      if (promptNow().action.kind === 'talk') {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
      return;
    }
    if (ev.key.toLowerCase() === NPC_TALK_KEY && talkToNearbyNpc()) {
      // This physical press belongs to talk even if later repeats see no NPC.
      if (session?.state === 'live' && ev.isTrusted && !ev.repeat && ev.code !== '' && ev.code !== 'Unidentified') {
        npcTalkHeldCode = ev.code;
      }
      ev.preventDefault();
      /* 这一下已经归 NPC:别的监听(动作入口的 `T` = 使用道具)不该再处理它。 */
      ev.stopImmediatePropagation();
    }
  }, true);

  window.addEventListener('keydown', (ev) => {
    /* ── ★ 第七轮审计 P2:搜索态下**动作键必须让路** ──
     *
     * 修前这条监听不知道 `boot.ts` 有个搜索框 ⇒ 在背包搜索里打 "e":
     * ```
     * 查询串多一个 e(对) + 一条 BREAK_BLOCK 发出(错)
     * ```
     * 两条监听各自都"工作正常",所以没有任何断言会红。
     * 判定在 `net/key_guard.ts`(纯函数、可在 node 里断言),来源是 `handle.textInputActive()`
     * —— `boot` 的 keydown 监听比本监听先注册,同一次按键里它已经更新过 `searchMode`。 */
    if (originalTownStorage?.ownsKey(ev.target)) return;
    keyGuard.setTextInput(handle.textInputActive());
    if (!keyGuard.handles(ev.key)) {
      /* 只报"被文本输入挡掉"的那一类(非动作键本来就该静默返回,两种原因必须分开) */
      if (keyGuard.blockedByTextInput(ev.key)) {
        lastAction = `输入中 ⇒ ${ev.key} 不触发动作(先按 Enter 结束搜索)`;
      }
      return;
    }
    const spec = ACTION_KEYS[ev.key.toLowerCase()];
    if (spec === undefined) return;
    // Ctrl+F/Cmd+F 留给浏览器查找；触屏拾取发的是无修饰 F。
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === GROUND_PICKUP_KEY) return;
    if (session === null) { lastAction = `${spec.label} ✗ 未联机`; return; }
    const physicalDismantle = ev.isTrusted === true && ev.key.toLowerCase() === 'e' &&
      spec.action === 'BREAK_BLOCK' && session.state === 'live';
    if (physicalDismantle) {
      // PLAY's physical E means the current actor's front cell. WELCOME can
      // leave the old drawn actor in the store until a current own FULL arrives.
      const current = session, owner = desktopCraftWelcome;
      if (owner === null || owner.session !== current || owner.epoch !== current.epoch ||
          owner.roomId !== handle.store.state.roomId || owner.actorId !== playerId ||
          owner.actorId !== handle.store.localPlayerId || current.store !== handle.store ||
          !current.connectionTerrain.ready || handle.store.authorityStale) {
        lastAction = `${spec.label} ✗ 本次连接的人物位置尚未同步，请稍后再按`;
        return;
      }
    }
    const me = handle.store.state.players.find((p) => p.id === handle.store.localPlayerId);
    if (me === undefined) { lastAction = `${spec.label} ✗ 快照里还没有自己`; return; }
    if (physicalDismantle && ![me.x, me.y].every(Number.isFinite)) {
      lastAction = `${spec.label} ✗ 本人的权威位置不明确，请稍后再按`;
      return;
    }
    const cell = spec.target === 'front' ? cellInFront(me, facing) : cellUnder(me);
    /* 三个动作要一个物品 id。用"**最近真的碰过的那件**"(回执 effect 里带回来的),
       而不是"手上那件":快照的 `heldItemId` 目前恒 0(没有装备槽),
       而拆一块 / 捡一件都会把 id 回给我们 ⇒ 那是唯一"玩家确实持有过"的真值来源。
       一件都没有时**如实说**,不发一个注定被拒的报文。 */
    // Welcome can precede this connection's own FULL and inventory.
    // A retained rendering is never sufficient for a keyboard placement.
    if (spec.action === 'PLACE_BLOCK' && !session.ordinaryActionViewReady) {
      lastAction = '放置 ✗ 人物和背包尚未同步，请稍后再试';
      return;
    }
    const needItem = spec.action === 'PLACE_BLOCK' || spec.action === 'DROP_ITEM'
      || spec.action === 'PICKUP_ITEM';
    /* 拾取不带 itemId、也不要求「最近物品」:服务端捡离玩家最近的那一件
       (地面物品不在客户端状态里,客户端没法替玩家填它)。 */
    const isPickup = spec.action === 'PICKUP_ITEM';
    if (needItem && !isPickup && lastItemId === 0) {
      /* ★ 第十轮 P1:**新玩家的第一步就卡在这里。**
         开局从未碰过任何物品 ⇒ `lastItemId === 0` ⇒ Q/E/G/F 与 N/T(以及四个热键)
         全部被拒。修前那句话只说「先按 E 拆一块或按 F 捡一件」—— 没写清
         **这件事是有前置的、而且 E/F 会把"最近物品"记下来**;玩家读到的是
         "这个键坏了"。现在把三件事一次说清:缺什么、怎么拿到、拿到后哪个键会通。 */
      lastAction = `${spec.label} ✗ 还缺「最近物品」:先按 E 拆一块或按 F 捡一件`
        + `(拆 / 捡的回执会把物品 id 记下来,之后 Q/G/F/N/T/2/3/4 才发得出去)`;
      return;
    }
    ev.preventDefault();
    // G drops one item per explicit press, not once per browser auto-repeat.
    if (spec.action === 'DROP_ITEM' && ev.key.toLowerCase() === 'g' && ev.isTrusted === true && ev.repeat === true) return;
    session.sendAction({
      action: spec.action,
      x: cell.x,
      y: cell.y,
      ...(needItem && !isPickup ? { itemId: lastItemId } : {}),
      ...(spec.action === 'DROP_ITEM' ? { count: 1 } : {}),
    });
    /* 格坐标与朝向一起报:`facing` 修前恒向下,而"格坐标"看起来永远正常 ——
       只有把朝向写进提示,"Q 永远放脚下南侧"才是一个玩家/脚本都读得出来的事实。 */
    lastAction = `${spec.label} → 格(${cell.x},${cell.y}) 朝向 ${facingLabel(facing)}`;
  });
  const input = new InputSource();
  input.screenRelative = true; // 按键与摇杆给的是屏幕方向,镜头转了 45°
  const detachInput = attachKeyboard(window, input);
  /* ═══ D-08 第一步:虚拟摇杆是**主**输入,WASD 只作桌面/调试兼容 ═══
     判定(死区 0.19 / 超程按半径截断 / 方向 / 摇杆压键盘)全在 `net/joystick.ts`
     —— 零 DOM、可单测(`tests/WS-FND-58-joystick-prediction.test.ts` FND58-1…5)。
     本文件只剩**薄壳**:指针坐标喂给 `AnalogStick`,再用 `mergeCmd` 并进命令。
     ⚠️ 只跟**触屏/笔**(`pointerType === 'mouse'` 直接 return):
        鼠标左键仍是攻击(`attackNearest`)—— 一条输入不该同时干两件事。 */
  const stick = new AnalogStick({ maxRadius: STICK_RADIUS_PX });
  stick.screenRelative = true;
  /* ★ D-08 第二步:同一根手指,逻辑进 `stick`,视觉进 `stickUI`。
     两者共用 `stick.origin`(基点只在一个地方记)⇒ 不会出现"帽画在 A 点、判定从 B 点算"。
     挂到 `#app`(而不是 body):那一层是 `position:relative`,与画布同一个坐标系。 */
  const stickUI = createJoystickUI();
  stickUI.mount(root);
  let stickPointerId: number | null = null;
  /**
   * ★ WS-FND-336(G42):重连复位(`resetLocalChain`)清摇杆时,**复位前那一根手指**的指针号。
   * 复位必须清 `stickPointerId`(否则第二根手指点不动),可手指本身还按在屏幕上:不记下它,
   * `onStickMove` 首行的指针号比对会把这根手指此后所有的 `pointermove` 都挡掉,摇杆死到抬手再按。
   * 资格只给这一根、只用一次(见 `onStickMove`),抬起 / 取消即作废 —— 不是「谁动都接管」,
   * 否则落在 UI 上的手指、别的手指都会被误吞。
   */
  let stickRetakeId: number | null = null;
  /**
   * ★ WS-FND-166:落指读数用于轻点判定；`null` 表示当前手势不能再判为轻点。
   * 只有**真的开了摇杆**的落指才记,被 UI 吃掉的那些不参与(否则"按面板"会被判成轻点攻击)。
   */
  let stickTap: { at: number; x: number; y: number; maxTravelPx: number } | null = null;
  /**
   * 触屏落指:开摇杆。★ WS-FND-166 两处新增(理由见上面「互斥」那段):
   * ```
   * 1 `pointerConsumedByUi` ⇒ **先判 UI 再判摇杆**
   *   (修前手指按在背包上往下拖时,这个 window 监听照样开摇杆 ⇒ 角色一边走)
   * 2 记下 `stickTap` ⇒ 抬手时判「轻点 = 攻击」(`onStickEnd`,判定在 `net/touch_intent.ts`)
   * ```
   */
  const onStickDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse') return; /* 桌面用 WASD:鼠标左键是攻击,不弹摇杆 */
    if (pointerConsumedByUi(ev.clientX, ev.clientY)) { uiPointerSuppressions += 1; return; }
    if (stickPointerId !== null) return; /* 只跟第一根手指 */
    stickPointerId = ev.pointerId;
    stickTap = { at: nowMs(), x: ev.clientX, y: ev.clientY, maxTravelPx: 0 };
    stick.begin(ev.clientX, ev.clientY);
    /* 手柄出现在**手指底下**(浮动摇杆),固定角落会逼玩家先去找手柄 */
    stickUI.show(ev.clientX, ev.clientY);
    /* 挡掉浏览器补发的**兼容的** `mousedown` ⇒「想走路,结果挥了一刀」。
       ⚠️ 修前攻击**只**挂 `mousedown`,这一挡顺手把触屏攻击也挡死了(真机实测:
       手机上永远打不出攻击)。现在攻击改挂**指针事件**(鼠标左键即刻 + 触屏轻点
       + 屏幕「攻」按钮)⇒ 挡掉兼容 `mousedown` 是安全的,而且仍然必要。 */
    ev.preventDefault();
  };
  const onStickMove = (ev: PointerEvent): void => {
    if (stickPointerId !== ev.pointerId) {
      /* ★ WS-FND-336(G42):重连复位清掉了摇杆,但那一根手指还按在屏幕上 ⇒ 它的下一次 `pointermove` 重新接管。
         三道门缺一不可:① 摇杆此刻没人占着(别的手指已落下就不抢);② 这根指针正是复位前的那一根
         (没落过指的指针、落在别处的手指都不接管);③ 资格用一次就清(UI 吃掉 / 鼠标过滤之后不再每次 move 都去试)。
         接管走 `onStickDown`:UI 互斥闸、鼠标过滤、`show` / `begin` 仍各只有一处,基点 = 接管点(向量为零,
         重连瞬间角色不会按旧基点的偏移猛冲)。接管不是一次新落指 ⇒ `stickTap` 置空,抬手不判轻点(复位时清它的同一个理由)。 */
      if (stickPointerId === null && stickRetakeId === ev.pointerId) {
        stickRetakeId = null;
        onStickDown(ev);
        stickTap = null;
      }
      return;
    }
    if (stickTap !== null) {
      // 只记本指针离落点的最远距离；回中不抹掉这段拖动。
      stickTap.maxTravelPx = Math.max(stickTap.maxTravelPx,
        Math.hypot(ev.clientX - stickTap.x, ev.clientY - stickTap.y));
    }
    stick.moveTo(ev.clientX, ev.clientY);
    /* 帽的位移**从基点算**,基点只有一个出处(`stick.origin`)⇒ 视觉与判定用同一对坐标。
       帽的夹取/死区在 `ui/joystick_ui.ts` 的 `knobOffset`(与 `stickVector` 同口径)。 */
    const o = stick.origin;
    stickUI.moveTo(ev.clientX - o.x, ev.clientY - o.y);
  };
  /* `pointercancel` 与 `pointerup` **同一处理**:系统手势 / 来电会发 cancel,
     漏了它的表现是「角色一直朝最后方向走」(与 `input.clear()` 失焦那个病同形)。
     ★ 摇杆视觉必须走**同一条**出口:漏掉的话来电之后屏幕上永远挂着一个手柄
       (帽停在最后那一点),而逻辑早已归零 —— 玩家会以为还在走。 */
  const onStickEnd = (ev: PointerEvent): void => {
    /* ★ WS-FND-336(G42):复位前那一根手指抬起 / 被取消 ⇒ 接管资格作废(指针号可能被复用,迟到的 move 不许接管)。
       必须放在下面的指针号比对之前:资格期间 `stickPointerId` 是 null,比对会直接 return。 */
    if (stickRetakeId === ev.pointerId) stickRetakeId = null;
    if (stickPointerId !== ev.pointerId) return;
    const tap = stickTap;
    stickPointerId = null;
    stickTap = null;
    stick.end();
    stickUI.hide();
    /* ★ WS-FND-166:抬手判「轻点 = 攻击」(判定在 `net/touch_intent.ts`,纯、可单测)。
       ⚠️ 只有 `pointerup` 参与:`pointercancel` 是系统打断(来电 / 系统手势),
         那一刻挥刀不是玩家的意思 —— 判定里那条"非法读数不攻击"是同一纪律。 */
    if (tap !== null && ev.type === 'pointerup') {
      const verdict = tapAttackVerdict({
        durationMs: nowMs() - tap.at,
        travelPx: Math.max(tap.maxTravelPx, Math.hypot(ev.clientX - tap.x, ev.clientY - tap.y)),
      });
      lastTouchIntent = verdict.reason;
      if (verdict.attack) { tapAttacks += 1; attackNearest('tap'); }
    }
  };
  window.addEventListener('pointerdown', onStickDown);
  window.addEventListener('pointermove', onStickMove);
  window.addEventListener('pointerup', onStickEnd);
  window.addEventListener('pointercancel', onStickEnd);
  const cancelUnfocusedStick = (): void => {
    if (stickPointerId === null && stickRetakeId === null) return;
    // The old finger may lift outside this page. Never turn it into a tap or a reconnect retake.
    stickPointerId = null;
    stickRetakeId = null;
    stickTap = null;
    stick.end();
    stickUI.hide();
  };
  const onStickVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') cancelUnfocusedStick();
  };
  window.addEventListener('blur', cancelUnfocusedStick);
  document.addEventListener('visibilitychange', onStickVisibilityChange);
  const detachStick = (): void => {
    window.removeEventListener('pointerdown', onStickDown);
    window.removeEventListener('pointermove', onStickMove);
    window.removeEventListener('pointerup', onStickEnd);
    window.removeEventListener('pointercancel', onStickEnd);
    window.removeEventListener('blur', cancelUnfocusedStick);
    document.removeEventListener('visibilitychange', onStickVisibilityChange);
    stick.end();
    stickUI.hide();
  };

  const predictor = new LocalPredictor();
  let localTick = 0;
  let seeded = false;
  /* ═══ ★ WS-FND-113 第 4 处:重连复位(整条本地预测链)═══
     重连之后 `InputSource.seq` / `LocalPredictor.acked` / 摇杆状态**都还是上一轮的**,
     而服务端新连接从 ack `-1` 重新开始 ⇒ 症状只是"偶尔不走 / 偶尔回弹",不报任何错。
     复位点**只有这一处**(由 `session` 的 `onOpen(epoch >= 2)` 触发,见下)——
     把复位散进每个失败分支,迟早有一条分支漏掉,而那种漏法查不出来。 */
  const resetLocalChain = (): void => {
    /* 1 预测器:位置先留在原地(下一帧的权威值会重新播种),队列 / acked / 参数全清。 */
    predictor.reset(predictor.pos);
    seeded = false;
    /* 2 输入序号:回零 —— 它就是"这条连接上的第几条命令"(服务端按连接记账)。 */
    input.reset();
    /* 3 摇杆:逻辑与视觉一起归零,指针也不再认作"第一根手指"(否则第二根手指点不动)。
       ★ WS-FND-166:落指读数(`stickTap`)也必须清 —— 否则重连后抬手会把上一轮的
       落指当成"轻点"而白挥一刀。 */
    /* ★ WS-FND-336(G42):清指针之前先记下它 —— 手指没抬,`onStickMove` 凭这个号让它重新接管摇杆。
       只在摇杆上有指针时才记:连续两次重连之间手指没动,第二次复位时 `stickPointerId` 已是 null,
       不能把第一次记下的号覆盖成 null。 */
    if (stickPointerId !== null) stickRetakeId = stickPointerId;
    stickPointerId = null;
    stickTap = null;
    stick.end();
    stickUI.hide();
  };
  /* ★ WS-FND-113 第 2 处:渲染**每帧**从预测器拉一次位置(见 `boot.ts` 的
     `setPoseSource`)。权威还没到(`seeded === false`)⇒ 返回 `null`,
     渲染退回权威兜底 —— 即**没有预测时与接线前逐字段相同**。 */
  handle.setPoseSource(() => (seeded ? predictor.poseView() : null));
  handle.setPreferredBossHudSource?.(readPreferredBossHud);
  const inputStep = (): void => {
    /* 摇杆推了就用摇杆,否则回落到 WASD —— 优先级只写在这一处(`mergeCmd`)。 */
    const rawCmd = mergeCmd(input.nextCmd(), stick.vector());
    /* ★ WS-FND-113 第 1 处:`frozen` / `mu` / `speedMul` 必须**从权威状态推**出来,
       而且**先于这一步**生效(判定在 `predictor.ts` 的 `predictParamsOf`,零 DOM、可单测)。
       修前这里一个参数都不传 ⇒ 眩晕/冰冻禁步、击退、装备加速时客户端**必然**与权威分歧,
       只能靠 1.5 格的 SNAP 硬清队列(玩家看到的是"橡皮筋",而不是"被冻住")。 */
    const me = playerId === null
      ? undefined
      : handle.store.state.players.find((p) => p.id === playerId);
    /* ★ WS-FND-261:冻结(眩晕 STUNNED / 被泡泡困住 BUBBLED / 冰冻 / 幽灵泡泡)期间**不上行 MOVE**,
       并且**把本 tick 的命令清零**(移动与跳跃)。
       服务端对眩晕 / 被困一律在 `applyPlayerMove` 的 STUNNED / TRAPPED 闸整包拒收,客户端照发只会
       每 tick 换一条 `{t:'reject',kind:'MOVE',code:'WORLD_REJECTED'}`(WS-FND-258 取证:每次整蛊约 70~80 条)。
       ⚠️ 只停发不清零**更糟**:冻结期间没发出去的命令仍留在预测器的待确认队列里,解冻那一帧
          整批重演 ⇒ 预测领先权威 ⇒ 每包判 `AC:TELEPORT`(模型探针读数:198 条)。所以「清零」不能省;
          命令照常进预测器(`seq` 不断,服务端按它记 ack),只是内容是「原地不动」。
       前提:服务端把 STUNNED / BUBBLED / 倒地(GHOST_BUBBLE,★ WS-FND-295 补)投影进 `stateFlag`(`room.ts#projectPlayer` 的 stateFlag 投影段,契约 §2.3 之外新增的字段),
          否则 `frozen` 恒 false,本段不生效。权威姿态还没到(`me` 缺席)⇒ `predictParamsOf` 回空对象 ⇒
          不冻结,首个快照前的行为与修前一致。
       取舍:`nextFacing` 继续读**未清零的原始输入**(`rawCmd`)—— 本车道的目标是「别再上行」,
          不是改转向手感;修前眩晕时转向本来就生效,这里保持。 */
    const params = predictParamsOf(me);
    predictor.setParams(params);
    const frozen = params.frozen === true;
    const cmd = frozen ? { ...rawCmd, moveX: 0, moveY: 0, jump: false } : rawCmd;
    let p = predictor.step(cmd);
    let snappedThisStep = false;
    localTick += 1;
    /* 权威姿态喂回预测器。第一次先**播种** —— 预测器必须从权威值起步,
       否则它从 (0,0) 出发一路追,表现是「角色从世界原点滑过来」。 */
    /* ★ WS-FND-334(G43 c):重连后、新连接第一帧权威帧合入之前,`store.state` 里的本地玩家姿态是
       **上一条连接**最后一帧的(`resetForNewConnection` 置 `authorityStale`)。拿它播种并上行,服务端新刚体在
       出生点 ⇒ 一个几十格的跳变包(`AC:TELEPORT`)。⇒ 这段时间当作「还没有权威姿态」(`pose === null`)。
       只读 store 上的一个属性、不引入新标识符:261 / 295 / 300 把本函数摘进固定标识符的 `new Function`;
       它们的桩 store 没有这个属性,`undefined === true` 为假 ⇒ 视为不陈旧,行为不变。 */
    const pose = playerId === null || handle.store.authorityStale === true
      ? null
      : telegraphCenterOf(handle.store.state, playerId);
    /* ── ★ 第七轮审计 P1:**朝向**每 tick 更新一次(修前是写死的常量) ──
     * 优先级在 `net/action_target.nextFacing` 里(纯函数、可单测):
     * 本地输入非零 ⇒ 立刻转向;否则权威位置动了 ⇒ 按位移转向;都没有 ⇒ 保持。
     * ⚠️ 只在**这一处**写 `facing`:分散到按键回调里会让"松开方向键之后朝向回哪"没人说得清。 */
    facing = nextFacing({
      prev: facing,
      input: { moveX: rawCmd.moveX, moveY: rawCmd.moveY },
      from: lastAuthPos,
      to: pose === null ? null : { x: pose.cx, y: pose.cy },
    });
    if (pose !== null) lastAuthPos = { x: pose.cx, y: pose.cy };
    /* ★ WS-FND-113 第 3 处:上行 `z` 的**真实来源**。
       修前播种与回喂都写死 `z: 0` ⇒ predictor 恒把 0 当高度,而上行又照发 `p.z`
       ⇒ 服务端 `applyPlayerMove` 每帧把 `b.z` 抹成 0,**权威高度被抹平**。
       这里改用 `localPlayerZOf`(与 `boot.ts` 同一条入口,纯函数、可单测)。 */
    const authoritativeZ = playerId === null ? 0 : localPlayerZOf(handle.store.state, playerId);
    if (pose !== null) {
      if (!seeded) {
        predictor.reset({ x: pose.cx, y: pose.cy, z: authoritativeZ });
        seeded = true;
        /* ★ WS-FND-334(G43 b):播种那一拍上行的必须是**播种后**的位置。`p` 是上面播种之前取的
           (首连是预测器默认 (0,0,0)、重连是旧位置),不重取的话这一拍照样发出一个跳变包。 */
        p = predictor.pos;
      } else {
        /* ★ D-14(2026-11-17):ack 是**这一帧包头**带回来的数(`store` 解码时落账),
           不是本地推出来的 —— 否则"剪枝真的发生"会变成一条本地可以伪造的断言。
           `?server=off` 时 store 恒为空 ⇒ `lastAckedSeq === -1` ⇒ 一条都不剪。 */
        snappedThisStep = predictor.onAuthoritative({
          x: pose.cx, y: pose.cy, z: authoritativeZ, ackedSeq: handle.store.lastAckedSeq,
        }).action === 'SNAP';
      }
    }
    predictor.absorbVisual(DT);
    /* ⚠️ `?server=off` ⇒ `session === null` ⇒ **不发包**(单机/截图自检靠这条:
       没连上却每 tick 调 `sendMove`,表现是控制台刷"还没连上"而画面不动)。
       ★ D-14(2026-11-17):上行**必须带 `cmd.seq`** —— 服务端只把**应用成功**的
       `seq` 写进下行包头 `ackedSeq`,客户端据此剪 `pending`。漏了它的症状是
       「移动照常、永不剪枝」,而两端**都不报错**(TASK-100 实测:生产者此前不存在)。 */
    /* ★ WS-FND-334(G43 a):**没播种就不上行**。未播种时 `p` 是预测器的默认位置(首连 (0,0,0)),
       服务端新刚体在出生点 ⇒ 单包位移几百格 ⇒ `AC:TELEPORT`(socket open 之后到首个权威帧合入之前,
       每拍一个,个数随往返线性增长)。命令照常进预测器、`seq` 不断,只是这几拍不发;
       播种那一拍由上面的 `p = predictor.pos` 保证发出的是播种后的位置。 */
    /* 硬对齐已更换逻辑位置；本拍 MOVE 不再带 `step` 留下的旧坐标副本。 */
    const movePos = snappedThisStep && !frozen ? predictor.pos : p;
    if (session !== null && !frozen && seeded) {
      /* ★ WS-FND-113:`jump` 在这里**有出口**(此前 `InputSource` 的锁存永远发不出去);
         末端也已接通:`parseMoveIntent`(只收字面 `true`)→ `applyJumpIntent`
         → `tryPlayerJump`,被拒写进 `lastJumpReport`(判据 `tests/WS-FND-122-protocol-exits.test.ts`)。
         本行只负责**发出去**;能不能起跳是服务端的裁决,客户端不预判。 */
      session.sendMove({ tick: localTick, x: movePos.x, y: movePos.y, z: movePos.z, seq: cmd.seq, jump: cmd.jump });
    }
    /* HUD 仍读附近目标的权威血量，但不把血量变化推断为本人命中。 */
    const near = nearestWildlife(p);
    /* ── ★ WS-FND-167 缺口 5:加载指示 + 慢档读数 ──
       1 **加载指示**:修前"有没有在加载"完全不可见 —— 只等 HUD 出数,而一旦连不上
         就永远没有数(HUD 的坐标是预测器的本地值,所以"看起来在动"其实说明不了任何事)。
         判据只有一条:第一份**权威**数据到了(联机时 = 握手给了自己的 id)或本来就没会话
         (`?server=off`)。判死(failed/closed)时也撤掉 —— 那时该看的是超时/拒因那几行。
       2 **慢档 500ms**:`summary()` 会投影所有立牌,按帧拉太贵 ⇒ 每 500ms 一次,
         把 `atlasOk` / `atlasErr` / 当前面板变成屏幕上读得到的字。 */
    if (!readySeen) {
      const dead = session !== null && (session.state === 'failed' || session.state === 'closed');
      if (session === null || handle.store.localPlayerId !== '' || dead) {
        readySeen = true;
        if (bootStatusEl !== null) bootStatusEl.style.display = 'none';
      }
    }
    const nowMs = Date.now();
    if (nowMs - lastPollMs >= 500) {
      lastPollMs = nowMs;
      try {
        const s = handle.summary() as {
          atlasOk?: unknown;
          atlasErr?: unknown;
          wiring?: { stateMachine?: { panel?: unknown } };
        };
        if (s.atlasOk === true) {
          atlasNote = '图集 已就绪';
        } else if (typeof s.atlasErr === 'string' && s.atlasErr !== '') {
          atlasNote = `图集 ✗ ${s.atlasErr}(格子是色块占位;资源名 atlas_sprites.png)`;
        } else {
          atlasNote = '图集 加载中…(格子暂为色块占位)';
        }
        const panel = s.wiring?.stateMachine?.panel;
        panelNote = `面板 ${typeof panel === 'string' && panel !== '' ? panel : '无'}`;
        /* ★ WS-FND-166:触摸条**高亮当前面板**(玩家一眼看出按哪个会关掉)。
           值就是 `UiPanel` 的字符串词表 —— 这里不另做映射,避免第二份对照表。 */
        touchBar.setActivePanel(typeof panel === 'string' ? (panel as UiPanel) : UiPanel.NONE);
        /* ★ WS-FND-906:手机上背包摊开时,右侧动作钮和快捷栏压着格子 ⇒ 让开(样式在 `index.html`)。
           开关背包的钮在 `#touch_bar` 里,不受影响。 */
        document.body.classList.toggle('bag-open', coarsePointer && panel === UiPanel.INVENTORY);
        /* ★ WS-FND-913:配方面板开着时背包同屏可点,手机上同样让开。 */
        document.body.classList.toggle('recipe-open', coarsePointer && panel === UiPanel.RECIPE_TREE);
      } catch (e) {
        /* ⚠️ 读数失败**不许**把 HUD 打崩:如实写一句并留着上一帧的值。 */
        atlasNote = `图集 状态读不到(handle.summary 抛错:${(e as Error).message})`;
      }
    }
    paintStatus(p, near);
  };
  /* 输入循环按**真实时间**补 tick:`setInterval` 在主线程被渲染占满时会被推迟,
     只跑一次的话走路速度就跟着帧率掉(实测 11 FPS ⇒ 0.73 格/秒,基础移速 4.5)。
     落后了几个 tick 就连跑几个(每个 tick 各发一个移动包 ⇒ 服务端 `MAX_MOVE_CATCHUP_TICKS = 1`
     与速度窗口的口径不变),一次最多补 `INPUT_CATCHUP_MAX` 个,免得卡顿之后突发一串包。 */
  const INPUT_CATCHUP_MAX = 3;
  let inputDueAt = performance.now();
  const inputLoop: ReturnType<typeof setInterval> = setInterval(() => {
    const now = performance.now();
    const behind = Math.floor((now - inputDueAt) / (DT * 1000));
    const n = Math.max(1, Math.min(INPUT_CATCHUP_MAX, behind + 1));
    /* 落后超过补偿上限的部分直接放弃(不追赶):追不上说明机器太慢,继续追只会更卡。 */
    inputDueAt = behind + 1 > INPUT_CATCHUP_MAX ? now : inputDueAt + n * DT * 1000;
    for (let i = 0; i < n; i += 1) inputStep();
  }, DT * 1000);
  /* 顶着阻挡物时的提示(G34):独立于 `inputStep`,只读预测位置与推杆,不改移动、不发包。 */
  const blockedHint = createBlockedHint(root);
  const blockedCells = cellReaderOf(chunkStore);
  const blockedLoop: ReturnType<typeof setInterval> = setInterval(() => {
    const me = handle.store.state.players.find((p) => p.id === handle.store.localPlayerId);
    blockedHint.update({
      now: performance.now(),
      pos: seeded && session?.state === 'live' && me !== undefined && me.hp > 0 && !predictParamsOf(me).frozen ? predictor.pos : null,
      stick: stick.vector(), keys: input.dir(), cellAt: blockedCells,
    });
  }, 100);

  window.__stageReady = () => ({
    ...handle.summary(),
    /* 联机状态也进自检口径 —— 否则「连没连上」只能靠看控制台 */
    sessionState: session?.state ?? 'offline',
    /* ★ 第十轮 P3:拒因进**机读口径**(与 HUD 同一份字符串)——「被拒的原因」
       否则只能靠看控制台,而那正是它静默一整轮的原因。 */
    lastReject,
    serverContentClaim: session?.serverContentClaim ?? null,
    /* ── ★ WS-FND-184:地形下行也进**机读口径** ──
       三个字段各有分工,少一个就分不清是哪一半坏了:
       ```text
       terrainFrames     收到并落地的地形帧数(0 且一直 0 ⇒ 这条通道没通);
       lastTerrainError  最近一次地形帧**解码**失败的原因(与 `lastDropReason` 分开计);
       lastTerrainNote   最近一帧重建了几块 / 是不是首帧整表对齐 / 是不是回落。
       ```
       ⚠️ 没有它们,"屏幕上那块地形到底来自服务器还是本地设计图"只能靠肉眼看画面。 */
    terrainFrames: session?.terrainFrames ?? 0,
    lastTerrainError: session?.lastTerrainError ?? null,
    lastTerrainNote,
    /* ── ★ WS-FND-167:连接超时 / 退避 / 诊断计数都进**机读口径** ──
       修前这几件事只有 `session` 的内部字段(JS 里读不到)与 `atlasErr`(只在 summary 里)
       ⇒ "到底卡在哪一步、下次什么时候重拨、丢了多少帧"在自检脚本里读不出来。 */
    /* ── ★ WS-FND-188:NPC 通道也进**机读口径** ──
       ```text
       npcFrames       收到并落地的 NPC 帧数(设计上每连接 1;一直 0 ⇒ 那条通道没通)
       lastNpcError    最近一次 NPC 帧**解码**失败的原因(与地形错误分开计)
       npcNote         表到了几个(—— 与"这个世界没有 NPC"是两件事)
       npcCount        表里几个(屏幕上摆了几个看 `summary().npcSpriteCount`)
       npcTalkLine     最近一句台词(空 = 还没说过话)
       ```
       ⚠️ 少了它们,「NPC 到底上屏了没」只能靠肉眼看画面 —— 而那正是本任务要消灭的形态。 */
    npcFrames: session?.npcFrames ?? 0,
    lastNpcError: session?.lastNpcError ?? null,
    npcNote: lastNpcNote,
    npcCount: npcList.length,
    npcTalkLine: lastNpcTalk,
    lastStateDetail,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    reconnectMaxMs: RECONNECT_MAX_MS,
    reconnectFactor: RECONNECT_FACTOR,
    lastTimeout: session?.lastTimeout ?? null,
    retryCount: session?.retryCount ?? 0,
    retryDelayMs: session?.retryDelayMs ?? null,
    nextRetryAtMs: session?.nextRetryAtMs ?? null,
    droppedFrames: session?.droppedFrames ?? 0,
    lastDropReason: session?.lastDropReason ?? null,
    rejectedFrames: session?.rejectedFrames ?? 0,
    decodeErrors: handle.store.decodeErrors,
    emptyFrames: handle.store.emptyFrames,
    bootReady: readySeen,
    bootStatusVisible: bootStatusEl === null ? null : bootStatusEl.style.display !== 'none',
    atlasNote,
    panelNote,
    /* ── ★ WS-FND-167:a11y 口径 —— 字号/对比度是否达标、镜像面板里到底写了什么 ──
       这两项一起读才分得清"常量达标但没接上"与"接上了但写的是空串"。 */
    a11yTextPx: MIN_TEXT_PX,
    a11yProblems: a11yStyleProblems(),
    a11yMounted: a11y.mounted,
    a11yPanels: a11y.textOf(),
    /* ★ 2026-11-14(task-83 选乙):预测链路也进自检口径 —— */
    /* 否则「输入有没有真的产生命令」只能靠看控制台,而那正是它静默一整轮的原因。 */
    inputKeys: input.pressedCount,
    predictedPos: predictor.pos,
    /* ★ WS-FND-113 第 2 处:渲染**消费**的就是这两个 —— 只报 `predictedPos` 时,
       "画面画的到底是预测位置还是权威位置"仍然读不出来(它正是静默一整轮的原因)。 */
    predictedRenderPos: predictor.renderPos,
    predictedVisualOffset: predictor.poseView()?.visualOffset ?? null,
    /* ★ 第 1 处:喂进预测器的参数也是读数 —— 否则"冻结/摩擦到底生效没有"只能靠读代码。 */
    predictParams: predictor.lastParams,
    /* ★ 第 5 处:被单调门丢掉的旧帧数(与空帧、坏包**分开**计)。 */
    staleFrames: handle.store.staleFrames,
    /* ★ 第 3 处:上行用的 `z`(= 权威高度;修前这条路恒 0,把权威高度抹平了)。 */
    uplinkZ: predictor.pos.z,
    pendingCmds: predictor.pendingCount,
    lastReconcileAction: predictor.lastReconcile?.action ?? null,
    /* ★ 2026-11-16(D-08):摇杆与 `ackedSeq` 也进自检口径 ——
       「摇杆推了到底有没有产生方向」「剪枝到底跑没跑」都必须是**读得出来的数**,
       否则它们只会是代码里一行"看起来接上了"。 */
    stickActive: stick.active,
    stickMagnitude: stick.vector().magnitude,
    joystickDeadZone: JOYSTICK_DEAD_ZONE,
    /* ★ D-08 第二步:手柄**在不在屏幕上**也进自检口径。
       否则「摇杆视觉到底弹没弹」只能靠肉眼看截图 —— 而那正是它静默一整轮的原因。 */
    joystickVisible: stickUI.visible,
    joystickMounted: stickUI.mounted,
    /* ═══ ★ WS-FND-166:触屏入口的**读数**(手机上的"打不出攻击 / 面板打不开"必须可读)═══
       四个字段各有分工,少一个就分不清是哪一半坏了:
       ```
       touchBarMounted   触摸条挂上了吗(没挂 ⇒ 面板**一个都打不开**)
       touchButtons      画出几个按钮(0 = 手机上没有任何面板入口)
       lastTouchButton   最后按了哪个按钮(空 ⇒ 屏幕按钮这条路从没跑过)
       tapAttacks        轻点被判成攻击的次数(0 且一直 0 ⇒ 触屏攻击那条出口没通)
       uiPointerSuppressions  被 UI 吃掉、因而**没开摇杆**的指针数(>0 ⇒ 互斥真生效过)
       gestureSuppressed 抑制了哪几个原生手势(空 ⇒ 长按会弹菜单/选文本)
       ```
       ⚠️ 这些都取**生产变量**,不是脚本自己推断的(`lastTouchIntent` 是判定给的那句话)。 */
    touchBarMounted: touchBar.mounted,
    touchButtons: touchBar.buttonCount,
    touchButtonLabels: touchButtons().map((b) => b.label).join(''),
    lastTouchButton,
    lastTouchIntent,
    tapAttacks,
    uiPointerSuppressions,
    gestureSuppressed: [...SUPPRESSED_GESTURES],
    ackedSeq: predictor.lastAckedSeq,
    prunedCmds: predictor.prunedTotal,
    /* ★ 2026-11-15:动作入口也进自检口径。否则「按 N 到底发没发」只能靠肉眼看画面 ——
       而这正是本仓记过一整轮的静默形态(`status` 是一句话,`sent` 是计数,
       两者都由入口给出,**不是**截图脚本自己推断的)。 */
    actionStatus: actionEntry.status,
    actionSent: actionEntry.sentCount,
    actionKeys: entryKeyHints(),
    /* ★ 第十轮(WS-FND-138):四个新动作的入口也必须**读得出来** ——
       否则「按 1/2/3/4 到底发没发」又是只能靠肉眼看的静默形态。
       三个读数各有分工:`hotbarKeys` 是键位表本身(不是手抄的),
       `lastItemId` 是四个热键的**前置**(0 = 还没拿到任何物品),
       `lastSentAction` 是**真的发出过的那一条**的动作名。 */
    hotbarKeys: hotbarKeyHints(),
    lastItemId,
    lastSentAction: actionEntry.lastRequest?.action ?? null,
    /* ── ★ 第七轮审计 P1:朝向进自检口径 ──
     * 修前 `facing` 是写死的常量,而"格坐标"永远看起来正常 ⇒
     * 「Q 永远放脚下南侧」这件事**读不出来**。三个字段一起读:
     *   `facing`       当前朝向(本地输入优先,其次权威位移)
     *   `facingLabel`  人读的方向名
     *   `facingCell`   ▶ 现在按 Q/E 会作用于哪一格(与 `cellInFront(me, facing)` 同一个入口)
     */
    facing: { ...facing },
    facingLabel: facingLabel(facing),
    facingCell: cellInFront(predictor.pos, facing),
    /* ── ★ 第七轮审计 P2:`CRAFT` 的 `have` 到底有没有内容(死键的出口) ── */
    haveEntries: haveEntryCount(haveDetail),
    have: haveDetail,
    /* 搜索框里打字时动作键是否被挡掉(拉 `boot` 的 searchMode) */
    textInputActive: handle.textInputActive(),
  });
  /* ★ WS-FND-167:`main()` 跑到这里说明模块**真的**跑起来了 ⇒ 撤掉启动看门狗。
     不撤的话:8s 后它会因为"没见到 `__stageReady`"再显示一次致命错误(误报白屏)。
     ⚠️ `__stageReady` 已经赋值 ⇒ 就算漏撤,看门狗自己也会先 `return`(双保险)。 */
  if (window.__bootWatchdog !== undefined) {
    clearTimeout(window.__bootWatchdog);
    window.__bootWatchdog = undefined;
  }
  window.addEventListener('beforeunload', () => {
    gameHud.disposeTouchHotbarKeys();
    detachInput();
    detachStick();
    /* ★ WS-FND-485:捕获相的抬手记点监听与 `detachStick` 同批卸掉(否则第二次 `main()` 会叠加,旧闭包里的落点会被新一轮读到)。 */
    window.removeEventListener('pointerup', recordTapPoint, true);
    stickUI.dispose();
    /* ★ WS-FND-166:触屏按钮条与手势抑制器也必须卸干净(否则第二次 `main()` 会叠加) */
    onNpcDialogueLinkLost = undefined;
    retireOwnFinaleDiary=undefined;
    npcPanel.dispose();
    touchBar.dispose();
    retireDesktopCraft = undefined;
    clearOriginalOvenRelight(pendingOriginalOvenRelight);
    observeBoboPrepInventory = undefined;
    boboPrepBag = null;
    boboPrepWaiting = null;
    touchActions.dispose();
    window.removeEventListener('keydown', onAlchemyRecoveryKey, true);
    onAlchemyLinkLost = undefined;
    onAlchemyWelcomed = undefined;
    phoneAlchemySendGate = undefined;
    phoneAlchemyReceipt = undefined;
    onMobileBackpack = undefined;
    touchBountyFrames = undefined;
    alchemyPanel.dispose();
    bountyPanel.dispose();
    mainlineLine.dispose();
    detachGestures();
    originalTownStorage?.dispose();originalTownStorage=undefined;
    originalTownStorageWelcome=null;originalTownStorageBag=null;
    paintMerchantShelf = undefined;
    removeMerchantEntry();
    merchantShelf?.dispose();
    merchantShelf = undefined;
    merchantOwner = null;
    /* ★ WS-FND-167:镜像面板的 DOM 也归零(节点与引用都不留)。 */
    a11y.dispose();
    clearInterval(inputLoop);
    clearInterval(blockedLoop);
    blockedHint.dispose();
    session?.close();
    detachActionKeys();
    window.removeEventListener('keyup', releaseNpcTalkPress, true);
    window.removeEventListener('blur', clearNpcTalkPress);
    clearNpcTalkPress();
    handle.dispose();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main);
} else {
  main();
}
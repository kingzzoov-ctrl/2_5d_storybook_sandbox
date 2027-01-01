/**
 * 客户端会话 —— **本仓唯一**碰 `WebSocket` 的地方。
 *
 * ## 为什么用内置 `WebSocket`,不用 colyseus
 *
 * 实测(Lead 复核):
 *   · `typeof WebSocket === 'function'`(Node 24 / 浏览器都有)⇒ **零新增依赖**
 *   · 二进制帧往返逐字节一致(双向 11 B)+ 大帧 125/126/127/1000/70000 全过
 *   · 服务端那一侧也已证实**零依赖**(`node:http` upgrade + 手写帧,~90 行)
 *   · `server/src/net/room.colyseus.ts:41` `USE_COLYSEUS_PATCH = false`
 *     ⇒ 那套同步通道**本来就关着**,只剩 4 个 `onMessage` 的**协议语义**,
 *       而协议语义与运输层正交 ⇒ 换运输层不丢语义
 * ⇒ 两侧都不新增依赖,且协议**只有一份实现**(`shared/net/delta.ts`)。
 *
 * ## 分帧与超时:**未实现**,如实标注
 *
 * 本文件只处理**整帧**(`ev.data` 是一个完整 `ArrayBuffer`)。
 * 实测:服务端发 ≤70000 B 时内置客户端**没有分片**;但不保证所有实现都不分片。
 * 也**未**回 pong(只处理 close)⇒ 长连接可能被对端判死。
 * ⇒ 接生产前必须处理,已列入 CR-26 的未测清单。
 *
 * ## 握手契约:**收发两侧不对称**,刻意如此
 *
 * 裁决(Lead,2026-11-13):`registry.ts` / `handshake.ts` **批准上移**
 * `shared/content/`,但**不排在阶段 3 之前**。
 * ⇒ ∴ 契约**容纳**两侧:
 *   · **收**:服务端的内容指纹 —— 阶段 3 **必做**(收到即记账,可显示)
 *   · **发**:客户端自算指纹 —— 阶段 3 **留空**(拿不到 `registry.ts`,算不出来)
 * ⇒ 上移完成后只需**填发的那一半**,**不改契约**。
 *   ★ 这是「契约要**容纳**未来,不是**实现**未来」。
 */

import {
  PROTOCOL_VERSION,
  PacketOp,
  decodePacket,
  /* ★ WS-FND-188:NPC 帧的**判据 + 不抛的解码口**。与 `isTerrainFrame` 同一条纪律:
     判据住在协议层(共享),运输层只做分流与留痕。 */
  isNpcFrame,
  tryDecodeNpcFrame,
  type NpcWireDef,
} from '../../../shared/net/delta.ts';
import { EntityKind, FIELD_TABLE } from '../../../shared/types/wire.ts';
/* ★ WS-FND-182:地形帧的判据(**不**走 `decodePacket` —— 它是另一条通道)。 */
import { isTerrainFrame, terrainChunkKey, TERRAIN_FRAME_TAG } from '../../../shared/net/terrain.ts';
import {
  decodeOrdinaryTerrainFrame, isOrdinaryTerrainFrame, ORDINARY_TERRAIN_CHUNKS_SIDE,
  ORDINARY_TERRAIN_GENERATION, ORDINARY_TERRAIN_MAX_CHUNKS_PER_FRAME,
  ordinaryTerrainHasChunk, parseOrdinaryTerrainControl, type OrdinaryTerrainControl,
  type OrdinaryTerrainManifest,
} from '../../../shared/net/terrain_generation.ts';
import { CHUNK_CELLS } from '../../../shared/types/tile.ts';
import { ClientStateStore, type ApplyResult } from './state_store.ts';
/* ★ WS-FND-182:块存储 —— 与 `state_store.ts` 同一纪律(纯数据,不 import three)。 */
import { ClientChunkStore, type StoredChunk } from './chunk_store.ts';
import { bindConnectionTerrainForMovement } from './terrain_cells.ts';
/* ★ WS-FND-228:地面掉落物下行帧的解码(纯函数在 `stage/`,有判据)。 */
import { parseGroundFrame, type GroundItemWire } from '../stage/ground_items.ts';
/* ★ WS-FND-231:Boss 站位下行帧的解码(纯函数在 `stage/`,有判据)。 */
import { parseBossFrame, type BossPlaceWire } from '../stage/boss_places.ts';
import { parseNpcQuestsFrame, type NpcQuestProgress } from '../stage/npc_quest_progress.ts';
import { parseNpcStoryFrame, type NpcStoryProgress } from '../stage/npc_quest_progress.ts';
/* ★ WS-FND-311(G27):主线进度下行帧的解码(纯函数在 `net/mainline_feedback.ts`,有判据)。 */
import { parseMainlineFrame, type MainlineWire } from './mainline_feedback.ts';
/* ★ WS-FND-235:攻击回执下行帧的解码(纯函数在 `net/attack_feedback.ts`,有判据)。 */
import { parseAttackResultFrame, type AttackResultWire } from './attack_feedback.ts';
/* ★ WS-FND-239:提示下行帧(服务端给玩家读的一句话)的解码(纯函数在 `net/notice_feedback.ts`,有判据)。 */
import { parseNoticeFrame } from './notice_feedback.ts';
/* ★ WS-FND-254:世界钟点下行帧的解码(纯函数在 `stage/day_night.ts`,有判据;外推 / 追赶也在那里)。 */
import { parseClockFrame } from '../stage/day_night.ts';
import { ORIGINAL_VALLEY_CRAB_PINCH,readOriginalValleyCrabRings,type OriginalValleyCrabRings }
  from '../../../shared/content/ordinary_valley_crab_pinch.ts';

/* ═══ ★ WS-FND-167:连接 / 握手**具名超时** + 重连**指数退避**(纯常量 + 纯函数) ═══
 *
 * 修前实测(审计 B3)的两个缺口:
 * ```text
 * 1 黑洞端口:TCP 一直不回 ⇒ `open` / `error` / `close` **三个事件一个都不来**
 *   ⇒ 状态永久停在 `connecting`,界面永远写着"连接中",而没有任何一处会超时。
 * 2 死服务:`close` 每 1.5s 来一次,而重连间隔**固定 1.5s**、无上限也无退避
 *   ⇒ 空转永不停止,界面上也看不出"下一次什么时候拨"。
 * ```
 * ⇒ 两组数各自单一职责:`CONNECT_TIMEOUT_MS` 管"连上"、`HANDSHAKE_TIMEOUT_MS`
 *   管"welcome 到"(两者是**不同**的失败,文案必须分得开),退避三件套管"下一次拨"。
 * ⚠️ 超时**不是**新状态:落到既有的 `failed`(带具名 detail),这样 UI 与自检脚本
 *   不需要学第二套状态机。
 */

/** 连接(等 socket `open`)超时:超过它还没连上 ⇒ 判「连接超时」。 */
export const CONNECT_TIMEOUT_MS = 8000;
/** 握手(等 `welcome`)超时:连上了但服务端不回握手 ⇒ 判「握手超时」。 */
export const HANDSHAKE_TIMEOUT_MS = 8000;
/** 退避上限:再久也不超过它(固定间隔 ⇒ 空转;无上限 ⇒ 服务恢复后仍要干等)。 */
export const RECONNECT_MAX_MS = 30000;
/** 退避倍率(指数底)。 */
export const RECONNECT_FACTOR = 2;

/**
 * 第 `attempt` 次重连的间隔(毫秒)—— **纯函数**,导出以便直接断言单调性与上限。
 *
 * ```text
 * delay = min(上限, 基数 × 倍率^(attempt − 1))
 * ```
 *
 * ⚠️ 坏值一律**不猜**:
 * ```text
 * 基数 <= 0 / 非有限 / attempt < 1  ⇒ 0(等于"不重连",与接线前逐字相同)
 * 倍率 < 1                          ⇒ 回落到 RECONNECT_FACTOR(否则间隔**越等越短**)
 * 上限非法                          ⇒ 用 RECONNECT_MAX_MS
 * ```
 */
export function backoffDelayMs(
  attempt: number,
  baseMs: number,
  maxMs: number = RECONNECT_MAX_MS,
  factor: number = RECONNECT_FACTOR,
): number {
  const a = Math.floor(attempt);
  if (!(baseMs > 0) || !Number.isFinite(baseMs) || !Number.isFinite(a) || a < 1) return 0;
  const cap = Number.isFinite(maxMs) && maxMs > 0 ? maxMs : RECONNECT_MAX_MS;
  const f = Number.isFinite(factor) && factor >= 1 ? factor : RECONNECT_FACTOR;
  return Math.min(cap, Math.round(baseMs * Math.pow(f, a - 1)));
}

/** 握手:客户端 → 服务端。`contentClaim` 阶段 3 留空(见文件头)。 */
export interface HelloFrame {
  t: 'hello';
  protocolVersion: number;
  /** ★ 阶段 3 留空:客户端还拿不到 `registry.ts`,算不出自己的指纹。 */
  contentClaim: null;
  originalValleyCrabView?:typeof ORIGINAL_VALLEY_CRAB_PINCH.legacyView;
  ordinaryTerrainGeneration?: typeof ORDINARY_TERRAIN_GENERATION;
  /** 可选入场凭据(形状取自 `room.colyseus.ts:134` 的 `onJoin` 形参)。 */
  passwordHash?: string;
  asGuest?: boolean;
  /** 账号会话令牌(G106):联机服务在注册、登录时发的,只发回签发它的那台服务器。 */
  session?: string;
}

/** 握手:服务端 → 客户端。 */
export interface WelcomeFrame {
  t: 'welcome';
  /** 本地玩家 id —— 圆心要用它找"自己"(见 `telegraph_center.ts`)。 */
  playerId: string;
  roomId: string;
  /** 服务端的协议版本。与本地不符则**明确失败**,不静默降级。 */
  protocolVersion: number;
  /**
   * 服务端的内容指纹(`handshake.ts` 的 `encodeContentClaim` 输出:
   * `v{version}-{overall}` 或 `v{version}-{overall}-{items}.{mobs}.{bosses}.{modes}`)。
   * 阶段 3 **只收不发** ⇒ 存下来、可显示,**不**据此拒绝进场(因为客户端无从自核)。
   */
  contentClaim: string;
  originalValleyCrabView?:unknown;
  ordinaryTerrainGeneration?: typeof ORDINARY_TERRAIN_GENERATION;
  /** Exact optional selected native original town #513 own storage hint. */
  originalTownOwnStorage?:unknown;
  /**
   * ★ WS-FND-317:服务端是否开着地形碰撞(只有主世界装配为 true;design / plain 世界不开)。
   * **可选**:老服务端不发这个键 ⇒ 当 `false`(预测保持纯运动学,与改前逐字一致)。只认字面 `true`。
   */
  collision?: boolean;
}

/**
 * 服务端**拒绝报文**(`ws_server.ts` 的 `onHello` / `onAction` 发出)。
 *
 * ## 为什么单独立一个类型(而不是塞进 `WelcomeFrame`)
 * `t` 是**判别式**:`welcome` / `actionResult` / `reject` 是三种报文,
 * 而修前客户端把它们**全当成 `WelcomeFrame`** 解析 ⇒ `t` 一不匹配就静默丢弃。
 *
 * ## 字段
 * ```text
 * code  机器可读档位(NO_IDENTITY / TOKEN_* / ROOM_FULL / JOIN_REJECTED / ...)
 * kind  分类(两处来源:ws_server 的 actionResult 用 kind;装配层的 join 拒用 kind:'JOIN')
 * reason 散文描述(给人读;`code` 缺席时的兜底说明)
 * note  ⚠️ code/kind 都可能缺席(老服务端只发 reason)⇒ 展示层必须容忍
 * seq / corrected  ★ WS-FND-300:`kind:'MOVE'` 的拒收回执(`WORLD_REJECTED` / `AC_REJECTED`)带上
 *       被拒那一包的命令序号与服务端权威坐标,客户端据此把预测器重锚到权威(`LocalPredictor.onRejected`)。
 *       两个字段都可能缺席或为 null(老服务端 / 世界源没给出权威)⇒ 消费方必须容忍,缺了就不重锚。
 * ```
 */
export interface RejectFrame {
  t: 'reject';
  code?: string;
  kind?: string;
  reason?: string;
  action?: string;
  seq?: number;
  corrected?: { x: number; y: number; z: number } | null;
}

/**
 * 把一条 `reject` 变成**一行可读原因**(UI / 自检脚本共用一处,不造第二份文案)。
 *
 * ⚠️ `code ?? kind ?? 'UNKNOWN'` 的兜底是刻意的:老服务端只发 `reason`,
 *   那时**不许**把行写成"服务端拒绝(UNKNOWN):"(那等于把原因丢了一半)。
 */
export function describeReject(r: RejectFrame): string {
  const tag = r.code ?? r.kind ?? 'UNKNOWN';
  return `服务端拒绝(${tag}):${r.reason ?? '没给理由'}`;
}

/** 地面掉落物下行(服务端 `t:'ground'`,WS-FND-227):`items` 的形状由 `parseGroundFrame` 校验,这里只声明判别式。 */
interface GroundFrame {
  t: 'ground';
  items: unknown;
}

/** Boss 站位下行(服务端 `t:'bossAt'`,WS-FND-230):`items` 的形状由 `parseBossFrame` 校验,这里只声明判别式。 */
interface BossAtFrame {
  t: 'bossAt';
  items: unknown;
}

/** 居民固定差事的逐玩家进度下行(服务端 `t:'npcQuests'`,WS-FND-284):`s` 的形状由 `parseNpcQuestsFrame` 校验,这里只声明判别式。 */
interface NpcQuestsFrame {
  t: 'npcQuests';
  s: unknown;
}

/** 新居民头顶标记的逐玩家下行(服务端 `t:'npcStory'`,WS-FND-392):`s` 的形状由 `parseNpcStoryFrame` 校验,这里只声明判别式。 */
interface NpcStoryFrame {
  t: 'npcStory';
  s: unknown;
}

/** 主线进度下行(服务端 `t:'mainline'`,WS-FND-311):`s` 的形状由 `parseMainlineFrame` 校验,这里只声明判别式。 */
interface MainlineFrame {
  t: 'mainline';
  s: unknown;
}

/** 攻击回执下行(服务端 `t:'attackResult'`,`ws_server.onAttack`,WS-FND-235):`report` 的形状由 `parseAttackResultFrame` 校验,这里只声明判别式。 */
interface AttackResultFrame {
  t: 'attackResult';
  mobId: unknown;
  report: unknown;
}

/** 提示下行(服务端 `t:'notice'`,`ws_server.pushNotice`,WS-FND-238 / 239):`lines` 的形状由 `parseNoticeFrame` 校验,这里只声明判别式。 */
interface NoticeFrame {
  t: 'notice';
  lines: unknown;
}

/** 世界钟点下行(服务端 `t:'clock'`,`ws_server.pushClock`,WS-FND-254):`hour` 的形状由 `parseClockFrame` 校验,这里只声明判别式。 */
interface ClockFrame {
  t: 'clock';
  hour: unknown;
  valleyCrabRings?:unknown;
}

/** 下行**文本**报文的几种形态 —— `t` 是判别式(修前只认前两种;现在还有背包、地面物品、Boss 站位、攻击回执、提示与世界钟点)。 */
type DownlinkText = WelcomeFrame | OrdinaryTerrainControl | ActionResultFrame | RejectFrame | InventoryFrame | GroundFrame | BossAtFrame | NpcQuestsFrame | MainlineFrame | AttackResultFrame | NoticeFrame | ClockFrame | NpcStoryFrame;

/** 背包下行(服务端 `t:'inventory'`):物品 id → 件数,加总件数容量。内容变了才会发。 */
export interface InventoryFrame {
  t: 'inventory';
  items: Record<string, number>;
  capacity: number;
  /** Optional exact selected #513 positive result's actual full bag companion. */
  originalTownOwnStorage?:unknown;
  /** 奇物 id(十进制串)→ 名字:服务端只给背包里的奇物补发;没有奇物 / 服务端没接炼金 ⇒ 不带这个键。 */
  names?: Record<string, string>;
}

export type SessionState = 'idle' | 'connecting' | 'live' | 'closed' | 'failed';

/**
 * ★ WS-FND-182:一帧地形落地后的事件载荷。
 *
 * 为什么带 `store` 而不是把块数组塞进来:块已经写进 `ClientChunkStore` 了,
 * 再拷一份出来会让「渲染读到的那份」与「store 里那份」有机会不一致
 * (本仓反复记的形态:两处都对、合起来不对)⇒ 只给**同一个** store 的引用,
 * 外加一个「这次变了哪些 key」。
 */
export interface TerrainFrameEvent {
  /**
   * 本帧真正落地的块 key(按 (cy,cx) 升序,同 key 只出现一次)。
   * ⇒ 渲染层据此**只重建这些块**,不必每帧全图重建。
   */
  changed: string[];
  /** 与 `SessionHandle.chunks` 是**同一个对象**(不是副本)。 */
  store: ClientChunkStore;
}

export interface SessionEvents {
  /** 状态流:每收到一帧**有效**字节调一次。 */
  onFrame: (r: ApplyResult, store: ClientStateStore) => void;
  /**
   * ★ WS-FND-182:**地形块到了**(块字节已经写进 `ClientChunkStore`)。
   *
   * ## 为什么必须有这个回调(而不是让调用方轮询 `chunks()`)
   * 修前客户端的地形是**本地算**出来的(`design_world.ts` 的 `buildDesignChunks`),
   * 于是「玩家盖的墙」在屏幕上永远不会出现 —— 而**没有任何东西会红**:
   * 连接是 live、快照照常到、画面也在动,只有地形是另一张图。
   * ⇒ 与 `onActionResult` / `onReject` 同一理由:把「服务端发了什么」变成
   *   调用方**可观测**的一件事。
   * ## 落地顺序
   * 块**先**写进 store,**再**调本回调 ⇒ 回调里 `store.chunks()` 已经能看到新块。
   */
  onTerrain?: (e: TerrainFrameEvent) => void;
  /**
   * ★ WS-FND-188:**NPC 表到了**(整表;`hello`/`welcome` 之后下发一帧,★ WS-FND-222 起主世界的居民会走动,位置变了还会收到更新帧)。
   *
   * ## 为什么必须有这个回调(而不是让调用方去猜)
   * 修前 `server/src/npc/defs.ts` 有 4 个 NPC、`dialogue.talk` 有纯函数、
   * `npcAt()` 有空间查询 —— 而客户端**一个字段都没收到** ⇒ 玩家看不到、
   * 也点不到任何一个 NPC,且没有任何东西会红(连"连接是 live、快照照常到"
   * 都成立,只是世界里没有人)。
   * ⇒ 与 `onTerrain` 同一理由:把"服务端发了什么"变成调用方**可观测**的一件事。
   * ## 与 `onTerrain` 的区别
   * 地形是**分批**、会重复下发的;NPC 表每次收到都是**整表**
   * (不是增量,客户端不需要合并 —— 合并两份表只会多出一个漂移点)。
   * ★ WS-FND-222:主世界的居民会走动,服务端在位置变了时还会发更新帧(最多 5Hz,内容不变不发),
   * 只接收当前打开连接的表，握手前可预览。交谈另查 npcActionView。
   * 它与握手那一帧走**同一个标签**、同样进 `applyNpcFrame` → 本回调,调用方整表替换 `npcList`。
   * 「握手后一次性的静态表」只对默认世界 / 设计图世界成立(位置不会变 ⇒ 更新帧一帧都不会发)。
   */
  onNpcs?: (npcs: NpcWireDef[]) => void;
  /** 状态机变化(供 UI / 自检)。 */
  onState?: (s: SessionState, detail?: string) => void;
  /** 握手的 welcome 到了。 */
  onWelcome?: (w: WelcomeFrame) => void;
  /**
   * ★ WS-FND-317:握手帧里的地形碰撞标志(`welcome.collision === true` ⇒ `true`;缺省 / 非 true ⇒ `false`)。
   * 每收到一次 welcome 调一次(重连后的新 welcome 也调),调用方按**最新一帧**覆盖。
   * 独立于 `onWelcome`:`main.ts` 的 `onWelcome` 体被 WS-FND-294 / 305 的夹具整段摘出执行,往里加东西会让它们抛 ReferenceError。
   */
  onTerrainCollision?: (on: boolean) => void;
  /**
   * 载荷形态不对、帧被丢弃时调用(见 `SessionHandle.droppedFrames`)。
   * ★ 这个回调存在的唯一目的:**让静默丢帧变成可观测**。
   */
  onDrop?: (reason: string) => void;
  /**
   * 动作回执到了(服务端 `t:'actionResult'`)。
   *
   * ★ 这个回调存在的理由与 `onDrop` 同族:**让"被拒"变成可观测**。
   *   没有它,客户端只能看见"我发了、什么都没发生" ——
   *   而那正是本仓反复记的静默形态。
   */
  onActionResult?: (r: ActionResultFrame) => void;
  /** 背包明细到了(进场一次,之后每次变化一次)。 */
  onInventory?: (inv: InventoryFrame) => void;
  /**
   * ★ WS-FND-228(G13):地面掉落物表到了(整表,**含空表**:捡走之后服务端发一帧空表,上层据此摘立牌)。
   * 坏帧不进这里(走 `onDrop` + `lastGroundError`),旧表保持原样 —— 不画出一半。
   */
  onGround?: (items: GroundItemWire[]) => void;
  /**
   * ★ WS-FND-231(G10):Boss 站位整表(含服务端空表)。坏帧不进这里,同一连接的旧表保持原样。
   * 换线也可在此失效已发布的旧非空视图:那次空表只清本地立牌和目标,不是收帧或「当前无 Boss」的服务器回执。
   */
  onBossAt?: (items: BossPlaceWire[]) => void;
  /**
   * ★ WS-FND-284(G19-⑨):居民固定差事的逐玩家进度到了(`{t:'npcQuests'}`;握手后第一帧一定有,之后内容变了才来)。
   * 整表替换,不合并;缺席的居民 = 可接。坏帧(任何一格码不是 1 / 2)不进这里(走 `onDrop` + `lastNpcQuestsError`),旧进度保持原样。
   * 三种世界(默认 / 设计图 / 主世界)的 `RoomRuntime` 都有读口,握手后都会收到第一帧;只有房间实现没有读口(测试桩)
   * 或还没握手完成时这条帧不会来 ⇒ 上层保持「有差事就亮叹号」。
   */
  onNpcQuests?: (progress: NpcQuestProgress) => void;
  /**
   * ★ WS-FND-397(L6 / G48):新居民头顶标记到了(`{t:'npcStory'}`;表非空的世界握手后第一帧一定有,哪怕三组全空;之后内容变了才来)。
   * 整表替换,不合并。与上面的 `onNpcQuests` 是**两条互不牵连的通道**:旧回调的签名 / 分支 / 计数一个字符不动(WS-FND-284 钉着),
   * 新数据走这个独立回调。坏帧(任何一格形状不对)不进这里(走 `onDrop` + `lastNpcStoryError`),旧标记保持原样。
   * 默认 / 设计图世界(差事表空)与差事账读失败的那一局服务端不发这条帧 ⇒ 上层保持「新居民不亮」。
   */
  onNpcStory?: (progress: NpcStoryProgress) => void;
  /**
   * ★ WS-FND-311(G27):主线进度视图到了(`{t:'mainline'}`;握手后第一帧一定有,之后内容变了才来)。
   * 整份替换,不合并。坏帧(`step` / `stepId` / `done` / `progress` 任一项类型或范围不对)不进这里
   * (走 `onDrop` + `lastMainlineError`),旧视图保持原样。房间实现没有读口(测试桩)或读口返回 `null` 时这条帧不会来 ⇒ 上层不画主线那一行。
   */
  onMainline?: (view: MainlineWire) => void;
  /**
   * ★ WS-FND-235(G10):攻击回执到了(每次 `attack` 一帧;`report` 为 `null` = 没走到世界,冷却 / 没目标)。
   * 伤害数字仍只认快照里血量的下降;这里给的是快照看不到的那一半 —— 为什么没打出去(够不着 / 被拒)。
   * 坏帧不进这里(走 `onDrop`),不把连接判死。
   */
  onAttackResult?: (r: AttackResultWire) => void;
  /**
   * ★ WS-FND-239(G10):服务端给玩家读的一句话到了(Boss 击败结算等;`lines` 按先后排,至少一句)。
   * 这是事件不是整表:话只说一次,上层自己决定怎么给玩家看(`main.ts` 记下并飘字)。
   * 坏帧不进这里(走 `onDrop`),不把连接判死。
   */
  onNotice?: (lines: string[]) => void;
  /**
   * ★ WS-FND-254:服务端世界钟点到了(`{t:'clock', hour}`,`hour` ∈ [0,24))。
   *
   * `first` = 这条连接(每次握手之后)的**第一个好帧**:上层据此直接对齐、不平滑
   * (断线期间只能自己外推,服务端那边可能已经读档,「差得少」不能证明「没换世界」)。
   * 坏帧不进这里(走 `onDrop`),也**不吃掉** `first`:下一个好帧仍然是第一帧。
   */
  onClock?: (hour: number, first: boolean) => void;
  onOriginalValleyCrabRings?: (frame:OriginalValleyCrabRings|null)=>void;
  /**
   * ★ WS-FND-134(P1):服务端**拒绝报文**到了(`{t:'reject', code?, reason?}`)。
   *
   * ## 这个回调为什么必须存在(修前的形态,实测)
   * 服务端在 `ws_server.onHello` 里先发 `{t:'reject', reason}` 再关连接,
   * 而客户端当时**只判 `welcome` 与 `actionResult`,其余直接 `return`**
   * ⇒ 玩家只看到 `closed`(随后自动重连),**永远不知道为什么被拒** ——
   * "缺凭证 / token 过期 / 房满 / 密码错"四种原因在现场完全同形。
   *
   * ⇒ 现在:状态(`onState` 的 detail)、字段(`lastReject`)、**这个回调**三处
   *   都拿到同一条可读原因(不是"再加一条日志"就算修了)。
   */
  onReject?: (r: RejectFrame) => void;
  /**
   * ★ WS-FND-113:每次 socket **建立**都调一次(首连与每次重连同一条路)。
   *
   * `epoch` 从 1 起 ⇒ `>= 2` 就是**重连**,调用方必须把本地预测链整体复位
   * (见 `main.ts` 的 `resetLocalChain`)。少了它,重连后 `seq` / `acked` /
   * `pending` 全是上一轮的账,而表现只是"偶尔不走 / 偶尔回弹"。
   */
  onOpen?: (epoch: number) => void;
  /**
   * ★ WS-FND-167:排了一次**自动重连**时调用(带退避后的间隔)。
   *
   * 修前只有"断了"这一个事实,没有"下一次什么时候拨" ⇒ 界面只能永远转圈。
   * `attempt` 从 1 起(成功 `open` 后归零),与 `SessionHandle.retryCount` 同一个数。
   */
  onRetryScheduled?: (info: { attempt: number; delayMs: number }) => void;
}

/**
 * 描述一个无法按字节处理的载荷。
 *
 * 目的不是"调试好看",而是**让自检脚本一眼分辨**这是形态问题还是网络问题:
 * 若原因是 `Blob`,那就是 `binaryType` 没设对,而不是服务端没发。
 */
function describePayload(raw: unknown): string {
  if (typeof Blob !== 'undefined' && raw instanceof Blob) {
    return `收到 Blob(${raw.size} B)而非 ArrayBuffer —— binaryType 未设为 'arraybuffer'`;
  }
  if (raw === null) return '载荷为 null';
  if (typeof raw === 'string') return `收到字符串(${raw.length} 字符)而非二进制帧`;
  if (typeof raw === 'object') return `收到对象(${Object.keys(raw as object).slice(0, 3).join(',')})而非二进制帧`;
  return `收到 ${typeof raw} 而非二进制帧`;
}

/** 实际收到的 NPC 整表及其欢迎标记，只用于当前触屏对话意图。 */
export interface NpcActionView {
  readonly welcome: object;
  readonly npcs: readonly NpcWireDef[];
}

/** 当前欢迎已收到的真实 Boss 站位整表；仅供选中目标的 HUD，不是攻击收据。 */
export interface BossHudActionView {
  readonly welcome: object;
  readonly bosses: readonly BossPlaceWire[];
}

/** 会话句柄。 `close()` 幂等。 */
export interface SessionHandle {
  readonly store: ClientStateStore;
  /**
   * ★ WS-FND-182:**地形块存储**(与 `store` 同一纪律:必须由调用方持有)。
   *
   * 为什么也必须由调用方传:`boot.ts` 的渲染循环读的是**它自己那个**块存储
   * (拿 `chunks()` 建面、拿 `dirty()` 只重建变了的块)。若本模块内部自建一个,
   * 结果与 `store` 那个坑**逐字相同**:「字节写进了 A,渲染读的是 B」——
   * 两块各自都"正常工作",只有屏幕上是旧地形。
   * 省略时退化为自建(只有单测 / 冒烟才该这样用)。
   */
  readonly chunks: ClientChunkStore;
  /** 寻路与移动预测只认本连接 welcome 后落地的块；显示仍读 chunks。 */
  readonly connectionTerrain: Pick<ClientChunkStore, 'get' | 'terrainRevision'> & {
    /** 当前 socket 仍打开、已握手；不代表周围地形已收到。 */
    readonly ready: boolean;
  };
  readonly state: SessionState;
  /** 本次已欢迎房间的完整自身快照和背包均已就位。不是动作权限或回执。 */
  readonly ordinaryActionViewReady: boolean;
  /** 当前欢迎的本人 FULL 和 NPC 整表都已确认；不替代旧绘制回调。 */
  readonly npcActionView: NpcActionView | null;
  /** 与当前本人 FULL 同代的 Boss 站位读数；旧画面、协议和动作不受影响。 */
  readonly bossHudActionView?: BossHudActionView | null;
  /** 服务端指纹(握手收到后可用;核心是**只读记账**,见文件头)。 */
  readonly serverContentClaim: string | null;
  /**
   * 因**载荷形态不对**被丢弃的帧数 —— ★ 这是「不许静默丢数据」的出口。
   *
   * ## 为什么要有这个计数器
   *
   * 实测:真 `WebSocket` 的 `binaryType` **默认是 `'blob'`**。若不显式设为
   * `'arraybuffer'`,二进制帧到达时 `ev.data` 是 **Blob** 而非 `ArrayBuffer`
   * ⇒ 「服务端在发、客户端一帧也没收到」,而**三者都不会报错**:
   * `decodeErrors` 是 0(根本没走到解码)、`emptyFrames` 是 0、连接状态是 `live`。
   * ⇒ 表现为「画面永远停在出生点」,而所有指标看起来正常。
   *
   * ⇒ ∴ 载荷形态不对时**必须留痕**。初版写的是直接 `return`(静默忽略)——
   *   故障注入实测:那种写法下「删掉 `binaryType = 'arraybuffer'`」**查不出来**
   *   (加了 Blob 桩的假 socket 也全绿,因为丢弃路径不留任何痕迹)。
   */
  readonly droppedFrames: number;
  /** 最近一次丢弃的原因(便于自检脚本一眼看出是"形态"问题,不是"网络"问题)。 */
  readonly lastDropReason: string | null;
  /**
   * ★ WS-FND-182:已落地的**地形帧**数(单调)。
   *
   * 为什么是一个独立的读数:地形帧与快照帧**互不使用对方的计数**
   * (`framesSent` / `droppedFrames` 都属于快照通道)⇒ 「服务端说它发了地形」
   * 与「客户端真的收到了地形」在这里是两个可分别断言的量。
   * `0` 在首连后几帧内是正常的(块是**分批**下发的,见 `TERRAIN_CHUNKS_PER_FRAME`),
   * 但**一直**是 0 就说明这条通道断了 —— 而屏幕上只会是"地形不动"。
   */
  readonly terrainFrames: number;
  /**
   * ★ WS-FND-182:最近一次**地形帧解码失败**的原因(`null` = 没失败过)。
   *
   * 与 `lastDropReason` 分开:`lastDropReason` 的语义是「载荷**形态**不对」
   * (Blob / 非字节),把它混进来会让「binaryType 没设对」这一类判据失去分辨力
   * (见 `droppedFrames` 的注释)。地形解码失败是**协议内容**问题。
   */
  readonly lastTerrainError: string | null;
  /**
   * ★ WS-FND-188:已落地的 **NPC 帧**数(单调)。
   *
   * 与 `terrainFrames` 分开计:两条通道是**两件事**(地形分批、NPC 整表)。
   * ★ WS-FND-222 起主世界的居民会走动,位置变了还会再收到更新帧,每一帧都 +1;
   *   默认世界 / 设计图世界的表不变 ⇒ 握手那一帧之后不会再涨。
   * `0` 一直不变 ⇒ `hello`/`welcome` 之后那一帧没到(而屏幕上只会是"世界里没有人")。
   */
  readonly npcFrames: number;
  /**
   * ★ WS-FND-188:最近一次 **NPC 帧解码失败**的原因(`null` = 没失败过)。
   *
   * 与 `lastTerrainError` 同一条取舍(见它的 docblock):坏帧**出声**,但不算
   * `droppedFrames` —— 那个计数器的语义是「载荷**形态**不对」(Blob / 非字节),
   * 把"协议内容坏了"混进去会让 `binaryType` 那一类判据失去分辨力。
   */
  readonly lastNpcError: string | null;
  /** ★ WS-FND-228:已落地的**地面物品帧**数(单调;坏帧不计)。 */
  readonly groundFrames: number;
  /** ★ WS-FND-228:最近一次地面物品帧解码失败的原因(`null` = 没失败过 / 后来又收到了好帧)。 */
  readonly lastGroundError: string | null;
  /** ★ WS-FND-231:已落地的 **Boss 站位帧**数(单调;坏帧不计)。 */
  readonly bossFrames: number;
  /** ★ WS-FND-231:最近一次 Boss 站位帧解码失败的原因(`null` = 没失败过 / 后来又收到了好帧)。 */
  readonly lastBossError: string | null;
  /** ★ WS-FND-284:已落地的**居民差事进度帧**数(`{t:'npcQuests'}`;单调;坏帧不计)。 */
  readonly npcQuestsFrames: number;
  /** ★ WS-FND-284:最近一次居民差事进度帧解码失败的原因(`null` = 没失败过 / 后来又收到了好帧)。 */
  readonly lastNpcQuestsError: string | null;
  /** ★ WS-FND-397:已落地的**新居民头顶标记帧**数(`{t:'npcStory'}`;单调;坏帧不计)。 */
  readonly npcStoryFrames: number;
  /** ★ WS-FND-397:最近一次新居民头顶标记帧解码失败的原因(`null` = 没失败过 / 后来又收到了好帧)。 */
  readonly lastNpcStoryError: string | null;
  /** ★ WS-FND-311:已落地的**主线进度帧**数(`{t:'mainline'}`;单调;坏帧不计)。 */
  readonly mainlineFrames: number;
  /** ★ WS-FND-311:最近一次主线进度帧解码失败的原因(`null` = 没失败过 / 后来又收到了好帧)。 */
  readonly lastMainlineError: string | null;
  /** ★ WS-FND-254:已落地的**世界钟点帧**数(单调;坏帧不计;重连不清零)。 */
  readonly clockFrames: number;
  /**
   * ★ WS-FND-134(P1):最近一次**服务端拒绝报文**(`null` = 本次连接没被拒过)。
   *
   * ## 为什么必须有它(而不是只靠 `onReject` 回调)
   * 回调是**推送**:没注册回调的调用方(或注册晚了的)就什么都看不到。
   * 而拒因是"这次连接为什么失败"的**唯一**答案 ⇒ 它必须同时是**可拉的**
   * (自检脚本 / UI 面板 / 事后对账都能读)。
   *
   * ⚠️ 语义是**按连接**:`open` 时清空(见 `dial` 的 open 回调)——
   *   否则一次成功后,下一次断开会把上一轮的拒因重新报一遍。
   */
  readonly lastReject: RejectFrame | null;
  /** ★ WS-FND-134(P1):收到过几条 `reject` 报文(单调累加,与 `lastReject` 分开)。 */
  readonly rejectedFrames: number;
  /** 发一帧上行(原始字节,由调用方用 `delta.ts` 编码)。未连接时返回 false。 */
  send(bytes: Uint8Array): boolean;
  /**
   * 上行一条**移动意图**(WASD 驱角色的产物)。
   *
   * ★ 2026-11-14(task-83 选乙)新增:此前生产侧 `send` 调用点 **0 处**,
   * 于是「客户端命令序号」这条链路在协议上根本不存在。
   * 未连接时返回 `false`(与 `send` 同一纪律:不抛、不静默假装成功)。
   */
  sendMove(intent: MoveIntent): boolean;
  /**
   * 上行一条**攻击意图**(2026-11-14)。服务端把它交给
   * `room.applyAttack(userId, bonus, mobId)`,并把结算报告回成 `t:'attackResult'`。
   *
   * ⚠️ 没有这条时「打怪」在客户端**无处可发** —— 世界里有怪、服务端也能结算,
   *    但中间这一段缺了 ⇒ 表现就是「按了没反应」。
   */
  sendAttack(intent: AttackIntent): boolean;
  /**
   * 上行一条**动作意图**(2026-11-14)。通用动作通道的客户端半边。
   *
   * 服务端在 `ws_server` 的 `onAction` 里收下并交给
   * `RoomRuntime.dispatchAction`,回执是 `t:'actionResult'`(经
   * `events.onActionResult` 交给调用方)。未连接时返回 `false`
   * —— 与 `send` / `sendMove` / `sendAttack` 同一纪律:不抛、不假装成功。
   */
  sendAction(intent: ActionIntent): boolean;
  close(): void;
  /**
   * ★ WS-FND-113:已建立的连接数(`1` = 只有首连;`>= 2` = 重连过)。
   * 与 `onOpen` 的实参是**同一个数**(一处来源,不造第二份计数)。
   */
  /**
   * ★ WS-FND-167:已排过几次**自动重连**(成功 `open` 后归零)。
   * 与 `onRetryScheduled` 的 `attempt` **同一个数**(一处来源,不造第二份计数)。
   */
  readonly retryCount: number;
  /** ★ WS-FND-167:下一次重连的**退避间隔**(毫秒;没有在排 = `null`)。 */
  readonly retryDelayMs: number | null;
  /** ★ WS-FND-167:下一次重连的**绝对时刻**(`Date.now()` 口径;没有在排 = `null`)。 */
  readonly nextRetryAtMs: number | null;
  /**
   * ★ WS-FND-167:最近一次**超时**的具名原因(`null` = 本次连接没超时过)。
   *
   * 与 `state === 'failed'` 的 `detail` 是**同一句话**(一处文案、两处可读):
   * 状态会被随后的 `close` / 重连覆盖,**这个字段只在 `open` 时清空**。
   * `kind` 分开 `connect`(没连上)与 `handshake`(连上了但 welcome 没来)——
   * 两者的修法完全不同(查端口 vs 查服务端握手),混成一句就会指错方向。
   */
  readonly lastTimeout: { kind: 'connect' | 'handshake'; ms: number; text: string } | null;
  readonly epoch: number;
  /**
   * ★ WS-FND-113:主动重连 —— 关掉当前 socket,换一条重新握手。
   *
   * 与自动重连共用同一段 `dial()` ⇒ 不产生第二份连接逻辑。旧 socket 的
   * `close` 回调**不会**再触发一次重连(见 `dial` 里 `socket !== sock` 那道门),
   * 否则每重连一次就会多排一个定时器。
   */
  reconnect(): void;
}

/** 帧首字节:0x01 = 文本(握手 JSON),0x02 = 二进制(协议包)。 */
const FRAME_TEXT = 0x01;
const FRAME_BINARY = 0x02;

/**
 * JSON 文本帧的**固有首字符** `{`(0x7B)。
 *
 * ★★★ 为什么必须有它:实测发现一个**值碰撞**,它让我的第一版下行分派**完全失效**。
 *
 * ```
 * 服务端下行 = **裸协议包**(room.ts 三处出口都直接返回 `.bytes`)
 * 裸包首字节 = PROTOCOL_VERSION = **1** = 0x01 = FRAME_TEXT
 * ⇒ 第一版写的是 `if (bytes[0] === FRAME_TEXT) { 当 JSON 解析 }`
 *   ⇒ 裸包**首字节恰好命中** ⇒ 被当 JSON 解析 ⇒ JSON.parse 抛
 *   ⇒ setState('failed','welcome 解析失败:Unexpected token ...')
 *   ⇒ ★ **端到端全线失败**,而我的 WS-12 从未测到 —— 因为它全部用
 *     `binaryFrame()`(**人为加了 0x02 tag**),而真服务端**不加 tag**。
 * ```
 * ⇒ ∴ 判"是不是文本"只能靠**内容特征**(JSON 恒以 `{` 开头),
 *   **不能**靠那个 tag 常量 —— 它与协议版本号撞了。
 */
export const JSON_PREFIX = 0x7B;

/**
 * 下行字节分类 —— **纯函数**,导出以便 WS-12 直接断言(不需要真 socket)。
 *
 * ## 判定规则(三条,顺序不可换)
 *
 * ```
 * ① 首个字节是 `{`            ⇒ 文本(**裸** JSON)
 * ② 首字节 0x01 **且** 次字节 `{` ⇒ 文本(带了 tag 的 JSON)
 *    ★ 必须看**第 2 字节**才能与「裸协议包」区分:裸包首字节是 `PROTOCOL_VERSION`(现为 3,
 *      但不能假定它永远不等于 0x01),而它的第 2 字节是 `op`(0/1),**不是** `{`。
 * ③ 其余 ⇒ 二进制。默认**原样**(服务端裸发的真实行为);
 *    仅当 `PROTOCOL_VERSION !== 0x02` 时才容忍一个前置 0x02 tag。
 * ```
 *
 * ## ⚠️ 残留歧义(如实标注,不假装没有)
 *
 * 若 `PROTOCOL_VERSION` 将来变成 **2**(== `FRAME_BINARY`),
 * 则「裸包首字节」与「tag」**无法区分** ⇒ 规则③ 主动**不猜**(原样处理)。
 * 那时若服务端仍裸发,行为正确;若服务端加 tag,会在解码处报清晰错误。
 */
export function classifyDownlink(bytes: Uint8Array):
  { kind: 'text'; payload: Uint8Array } | { kind: 'binary'; payload: Uint8Array } {
  /* ① 裸 JSON */
  if (bytes.byteLength > 0 && bytes[0] === JSON_PREFIX) return { kind: 'text', payload: bytes };
  /* ② 带 tag 的 JSON:0x01 + `{` */
  if (bytes.byteLength > 1 && bytes[0] === FRAME_TEXT && bytes[1] === JSON_PREFIX) {
    return { kind: 'text', payload: bytes.subarray(1) };
  }
  /* ③ 二进制 —— 服务端裸发;仅在无歧义时容忍前置 tag */
  const unambiguousTag = (PROTOCOL_VERSION as number) !== FRAME_BINARY;
  const tagged = unambiguousTag && bytes.byteLength > 1 && bytes[0] === FRAME_BINARY;
  return { kind: 'binary', payload: tagged ? bytes.subarray(1) : bytes };
}

/** 把上行帧包上 1 字节类型头(服务端据此分流 JSON / 协议包)。 */
export function encodeClientFrame(payload: Uint8Array, isText: boolean): Uint8Array {
  const out = new Uint8Array(payload.byteLength + 1);
  out[0] = isText ? FRAME_TEXT : FRAME_BINARY;
  out.set(payload, 1);
  return out;
}

/**
 * 上行**移动意图** —— WASD 驱角色的产物(2026-11-14 task-83 选乙)。
 *
 * ## 坐标口径(必须与两处一致,否则会出现「服务端认为你在瞬移」)
 *
 * ```
 * 发的是**绝对位置**(tick + x/y/z),不是方向向量。
 * 理由:`server/src/net/anticheat.ts` 的 `checkMove` 判的是
 *       「dist(新旧坐标) / tick 差」与窗口速率 —— 方向向量喂给它没有意义。
 * 字段名与服务端 `room.colyseus.ts` 的 `onMessage('move')` 入参逐字相同。
 * ```
 *
 * ## ★ `seq`(D-14,2026-11-17):这条上行是「第几条命令」
 *
 * 它是下行包头 `ackedSeq` 的**因**:服务端在 `applyMove` **成功之后**记下
 * 这条连接的 `seq`(见 `ws_server.ts` 的 `onMove`),下一帧把它写进包头
 * ⇒ 客户端据此剪掉已确认的预测命令(`predictor.pruneCmds`)。
 *
 * ```
 * 生产者:client/src/main.ts 把 `cmd.seq`(来自 input.ts,单调递增,首个 = 1)带上
 * ```
 * ⚠️ 没有它整条 ack 链**接不上**,而症状是「服务端收到了移动、客户端却永不剪枝」
 *    —— 两边都不报错(上游 `docs/TASK-100-ackedseq-frozen-unlock.md` 实测:
 *    这条生产者此前**不存在**)。
 *
 * ⚠️ 服务端对它的校验是「非负整数」,坏值(1.5 / -3 / NaN)当**没给**
 *    (`ws_server.ts` 的 `parseMoveIntent`)—— 与 `speedMul` 同一取舍。
 */
export interface MoveIntent {
  /** 客户端 tick(用于 ac 的速率窗口)。 */
  tick: number;
  x: number;
  y: number;
  z: number;
  /** 速度倍率(装备 / 料理 / 叠罗汉)。省略时服务端按 1 处理。 */
  speedMul?: number;
  /** 客户端命令序号 —— 服务端回执(包头 `ackedSeq`)就是它。省略 ⇒ 这条不带 ack。 */
  seq?: number;
  /**
   * ★ WS-FND-113:这一条命令里**是否按了跳跃**(由 `InputSource` 锁存,恰好一条为真)。
   *
   * ## 为什么在这里加字段(而不是把 InputSource 的锁存删掉)
   * 修前那条锁存**没有任何出口**:`MoveIntent` 没这个字段、`parseMoveIntent` 也只认
   * x/y/z ⇒ 按空格只会 "挥一刀 + 攒一个永远发不出去的跳跃"。两个方向都说得通,
   * 而删锁存会让一条已存在的行为(`tests/WS-FND-16` 的 FND16-2)无声消失。
   * ⇒ 取"给出口":字段进报文,**末端的服务端仍未消费它**(`parseMoveIntent` 会丢弃
   *   未知字段,不报错)—— 这一半如实标注为**残留**,要真落地必须改服务端。
   */
  jump?: boolean;
}

/**
 * 把移动意图编成**上行文本帧**。纯函数 ⇒ 帧形态可被断言。
 *
 * ⚠️ 走**文本**而不是二进制:文本分支在 `ws_server.ts` 里被解析成 JSON,
 * 而二进制分支走的是 `decodePacket`(那是**下行**包格式)。
 * 用错分支的表现是「帧发出去了、服务端解析失败或当别的东西处理」——
 * 不报错、也不断连,只是什么都不会发生。
 */
export function encodeMoveUplink(intent: MoveIntent): Uint8Array {
  const json = JSON.stringify({ t: 'move', ...intent });
  return encodeClientFrame(new TextEncoder().encode(json), true);
}


/** 上行**攻击意图**。`mobId` 取自快照里的 `state.wildlife[].mobId`。 */
export interface AttackIntent {
  /** 目标生物 id(服务端 `applyAttack(userId, bonus, mobId)` 的第三个参数)。 */
  mobId: string;
  /** 客户端声明的加成;服务端自己判上限,不采信这个数(反作弊)。 */
  bonus?: number;
}

/**
 * 上行**动作意图**(2026-11-14)。线上是 `t:'action'`。
 *
 * `action` 取 `RoomAction` 的名字(字符串形式);其余字段是该动作的参数。
 * 为什么不做成 `RoomAction` 联合类型:那个枚举住在**服务端**模块里,
 * 客户端 import 它会把服务端拖进浏览器包 —— 而线上本来就是字符串。
 */
export interface ActionIntent {
  action: string;
  [k: string]: unknown;
}

/**
 * 动作回执(服务端 `t:'actionResult'`)。
 *
 * `kind` 是**分类**而不是"成功/失败":`PERMISSION`(越权)与 `INVALID`
 * (参数/状态不对)必须能被客户端区分开 —— 混成一个布尔值就没法给玩家
 * 正确的提示("你没权限" vs "那儿放不了")。
 */
export interface ActionResultFrame {
  t: 'actionResult';
  action: string;
  ok: boolean;
  /**
   * ★ WS-FND-134(P2):`INTERNAL` = **服务端执行抛错**(不是参数/状态不对)。
   *
   * 修前服务端把"执行抛错"与真·参数错一律回报成 `INVALID` ⇒ 客户端(与排障
   * 的人)把"服务端崩了"读成"我发错了",而两者的修法完全不同。
   */
  kind: 'OK' | 'INVALID' | 'PERMISSION' | 'NOT_IMPLEMENTED' | 'ROOM_CLOSED' | 'INTERNAL';
  reason?: string;
  effect?: Record<string, unknown>;
}

/**
 * 把动作意图编成上行文本帧(与 `encodeMoveUplink` / `encodeAttackUplink` 同形态)。
 *
 * ⚠️ `t` 放在展开**之后**:这样调用方无法用一个同名的 `t` 覆盖类型头。
 *    反过来写(`{ t:'action', ...intent }`)时,`intent.t` 会赢 ——
 *    服务端就会按别的报文处理这一帧,而**两端都不会报错**。
 */
export function encodeActionUplink(intent: ActionIntent): Uint8Array {
  const json = JSON.stringify({ ...intent, t: 'action' });
  return encodeClientFrame(new TextEncoder().encode(json), true);
}

/** 把攻击意图编成上行文本帧(与 `encodeMoveUplink` 同一形态:文本 + `t` 分流)。 */
export function encodeAttackUplink(intent: AttackIntent): Uint8Array {
  const json = JSON.stringify({ t: 'attack', ...intent });
  return encodeClientFrame(new TextEncoder().encode(json), true);
}
/**
 * 从**上行帧**里剥掉类型头。导出是为了让 WS-12 能测它 ——
 * 这是本模块里唯一**纯**的部分(其余都需要真 WebSocket)。
 */
export function decodeClientFrame(frame: Uint8Array):
  { kind: 'text'; payload: Uint8Array } | { kind: 'binary'; payload: Uint8Array } | null {
  if (frame.byteLength === 0) return null;
  const tag = frame[0];
  const payload = frame.subarray(1);
  if (tag === FRAME_TEXT) return { kind: 'text', payload };
  if (tag === FRAME_BINARY) return { kind: 'binary', payload };
  return null;
}

export interface SessionOptions {
  /** `ws://host:port` 形式的地址(构造后拼接,便于测试注入)。 */
  url: string;
  /**
   * 复用的状态存储。
   *
   * ★ **必须由调用方传入** —— 不要在本模块内部另建一个。
   * 原因:`boot()` 的渲染循环每帧读**它自己那个** store。
   * 若本模块再建一个,结果是「字节写进了 A,渲染读的是 B」⇒
   * **字节收到了、画面不动**,而两个 store 各自都"正常工作"、无人报错。
   * ⇒ 这是本仓反复出现的形态(两处都对、合起来不对),所以把「谁持有 store」
   *   变成**编译期可见的参数**,而不是运行期的一个约定。
   * (省略时退化为自建 —— 只有单测/冒烟才该这样用。)
   */
  store?: ClientStateStore;
  /**
   * ★ WS-FND-182:**复用的块存储**。
   *
   * 与 `store` 同一纪律(理由逐字相同:渲染循环读的是**它自己那个**)⇒
   * 生产路径必须由调用方传入;省略时退化为自建,只有单测 / 冒烟才该这样用。
   */
  chunks?: ClientChunkStore;
  /** 供测试替换(默认 `globalThis.WebSocket`)。 */
  makeSocket?: (url: string) => WebSocketLike;
  /**
   * ★ WS-FND-113:被动断开后的**自动重连间隔**(毫秒)。省略 / `<= 0` ⇒ 不重连
   * —— 与接线前**逐字相同**,单测与 `?server=off` 因此完全不受影响。
   *
   * ⚠️ 只对**非主动**断开生效:`close()` 是调用方的决定(卸载 / 收尾),
   * 不让它再把自己拉起来,否则关页面会变成"重连到别人都走了还在拨"。
   */
  autoReconnectMs?: number;
  /**
   * ★ WS-FND-167:连接(socket `open`)超时(毫秒)。省略 ⇒ `CONNECT_TIMEOUT_MS`;
   * `<= 0` ⇒ **不设**(只给单测/冒烟用 —— 生产**不许**省略:黑洞端口会永远停在
   * "连接中",而 `open` / `error` / `close` 一个事件都不会来)。
   */
  connectTimeoutMs?: number;
  /** ★ WS-FND-167:握手(`welcome`)超时(毫秒)。省略 ⇒ `HANDSHAKE_TIMEOUT_MS`;`<= 0` ⇒ 不设。 */
  handshakeTimeoutMs?: number;
  /** ★ WS-FND-167:退避**上限**(毫秒)。省略 ⇒ `RECONNECT_MAX_MS`(无上限 = 服务回来还要干等)。 */
  reconnectMaxMs?: number;
  /** ★ WS-FND-167:退避**倍率**。省略 ⇒ `RECONNECT_FACTOR`;`< 1` 视为 2(间隔越等越短会加剧空转)。 */
  reconnectFactor?: number;
  /**
   * G106:账号会话令牌的读口,每次握手(含重连)现取。
   * 省略或回 `null` ⇒ 握手帧不带 `session` 字段。
   */
  accountSession?: () => string | null;
  events: SessionEvents;
}

/** 我们用到的最小 WebSocket 面(便于在无网环境下注入替身)。 */
export interface WebSocketLike {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array): void;
  close(): void;
  addEventListener(type: string, fn: (ev: never) => void): void;
}

interface OrdinaryRoomView {
  readonly socket: WebSocketLike;
  readonly epoch: number;
  readonly roomId: string;
  readonly playerId: string;
  ownFull: boolean;
  inventory: boolean;
  readonly valleyCrabWelcome:boolean;
  valleyCrabFull:boolean;
  valleyCrabTick:number|null;
}

interface OrdinaryTerrainReception {
  readonly manifest: OrdinaryTerrainManifest;
  complete: boolean;
  nextEmpty: number;
  renderTimer: ReturnType<typeof setTimeout> | null;
}
interface OrdinaryTerrainWire {
  readonly room: OrdinaryRoomView;
  readonly seenGenerations: Set<string>;
  lastManifest: OrdinaryTerrainManifest | null;
  current: OrdinaryTerrainReception | null;
  stream: number;
  seq: number;
  failed: boolean;
}

/** Check wire proof before publishing pose. A merged player's default (0,0,0) is not evidence. */
function hasFullRoomAndPlayer(bytes: Uint8Array, room: OrdinaryRoomView): boolean {
  let packet: ReturnType<typeof decodePacket>;
  try { packet = decodePacket(bytes); } catch { return false; }
  if (packet.op !== PacketOp.FULL || packet.removed.length !== 0) return false;
  let sawRoom = false;
  let sawPlayer = false;
  for (const row of packet.upserts) {
    if (row.kind === EntityKind.ROOM) {
      if (sawRoom || row.id !== room.roomId) return false;
      sawRoom = true;
    } else if (row.kind === EntityKind.PLAYER && row.id === room.playerId) {
      if (sawPlayer || row.fields.id !== room.playerId
          || !FIELD_TABLE.every(({ key }) => Object.hasOwn(row.fields, key))) return false;
      sawPlayer = true;
    }
  }
  return sawRoom && sawPlayer;
}

/** Extra visual evidence is limited to the actual legacy browser route.
 * Alternative/injected transports retain the ordinary clock and game. */
function originalValleyCrabBrowserRoute(url:string){
  try{
    if(typeof window==='undefined')return null;
    const here=window.location,params=new URLSearchParams(here.search);
    // The official old play script actually opens http://127.0.0.1 with a
    // same-loopback ws override; an arbitrary override is not that route.
    if(here.protocol!=='http:'||here.hostname!=='127.0.0.1'||here.pathname!=='/'||
      here.port!==String(ORIGINAL_VALLEY_CRAB_PINCH.displayPort))return null;
    const fromPage=params.getAll('server');
    if(fromPage.length>1)return null;
    const endpoint=new URL(fromPage[0]??`ws://127.0.0.1:${ORIGINAL_VALLEY_CRAB_PINCH.socketPort}/ws`);
    const u=new URL(url),actor=u.searchParams.get('userId');
    let keys=0,badKey=false;
    u.searchParams.forEach((_v,key)=>{keys++;if(key!=='userId')badKey=true;});
    if(endpoint.protocol!=='ws:'||endpoint.hostname!==here.hostname||endpoint.pathname!=='/ws'||endpoint.port!==String(ORIGINAL_VALLEY_CRAB_PINCH.socketPort)||
      endpoint.username!==''||endpoint.password!==''||endpoint.hash!==''||endpoint.search!==''||
      u.origin!==endpoint.origin||u.pathname!==endpoint.pathname||
      u.username!==''||u.password!==''||u.hash!==''||!actor||keys!==1||badKey)return null;
    const socketProto=window.WebSocket.prototype;
    const getUrl=Object.getOwnPropertyDescriptor(socketProto,'url')?.get;
    const getReady=Object.getOwnPropertyDescriptor(socketProto,'readyState')?.get;
    const getData=Object.getOwnPropertyDescriptor(window.MessageEvent.prototype,'data')?.get;
    if(!getUrl||!getReady||!getData)return null;
    return Object.freeze({actor,accepted:(sock:WebSocketLike,event:{data:unknown},raw:unknown):boolean=>{
      try{
        const e=event as MessageEvent,c=sock as unknown as EventTarget;
        return e.isTrusted===true&&e.type==='message'&&e.target===c&&e.currentTarget===c&&
          getData.call(e)===raw&&getUrl.call(sock)===u.href&&getReady.call(sock)===1;
      }catch{return false;}
    }});
  }catch{return null;}
}

/** 建一个会话:**不同步等握手** —— 连接与握手都在事件回调里推进。 */
export function createSession(opts: SessionOptions): SessionHandle {
  const store = opts.store ?? new ClientStateStore();
  /* ★ WS-FND-182:块存储(与 `store` 同一纪律 —— 由调用方持有;见 `SessionOptions.chunks`)。 */
  const chunkStore = opts.chunks ?? new ClientChunkStore();
  let state: SessionState = 'idle';
  let serverClaim: string | null = null;
  let socket: WebSocketLike | null = null;
  let ordinaryRoom: OrdinaryRoomView | null = null;
  let terrainOwner: WebSocketLike | null = null;
  // 仅保留这代每个 key 最后一个实际落地的快照引用。解码每次新造 tiles，
  // 共享存储整块替换；当前连接的 welcome 前显示预热仍不能覆盖本代的寻路和碰撞读数。
  const connectionChunks = new Map<string, StoredChunk>();
  let connectionTerrainRevision = 0;
  let ordinaryTerrainWire: OrdinaryTerrainWire | null = null;
  const clearConnectionChunkProof = (): void => {
    connectionChunks.clear();
    connectionTerrainRevision += 1;
  };
  const retireOrdinaryTerrainStream = (wire: OrdinaryTerrainWire): void => {
    const timer = wire.current?.renderTimer;
    if (timer !== null && timer !== undefined) clearTimeout(timer);
    wire.current = null;
    chunkStore.retireOrdinaryTerrainDisplay();
    clearConnectionChunkProof();
  };
  const beginConnectionTerrain = (owner: WebSocketLike | null): void => {
    if (ordinaryTerrainWire !== null) retireOrdinaryTerrainStream(ordinaryTerrainWire);
    else clearConnectionChunkProof();
    ordinaryTerrainWire = null;
    chunkStore.setOrdinaryTerrainDisplay(false);
    terrainOwner = owner;
  };
  const isCurrentOpenSocket = (source: WebSocketLike): boolean =>
    socket === source && source.readyState === 1;  /* OPEN */
  const ownsConnectionTerrain = (source: WebSocketLike): boolean =>
    isCurrentOpenSocket(source) && terrainOwner === source && state === 'live';
  const connectionTerrain: SessionHandle['connectionTerrain'] = {
    get ready() { return socket !== null && ownsConnectionTerrain(socket); },
    // 非空本代地块或换代才需重查 UX-01 的缓存；空帧和旧帧不计。
    get terrainRevision() { return connectionTerrainRevision; },
    get(key) { return connectionTerrain.ready ? connectionChunks.get(key) : undefined; },
  };
  let droppedFrames = 0;
  /* ★ WS-FND-134(P1):服务端拒绝报文的留证(见 `SessionHandle.lastReject`)。 */
  let lastReject: RejectFrame | null = null;
  let rejectedFrames = 0;
  let lastDropReason: string | null = null;
  /* ★ WS-FND-113 第 4 处:重连三件套。三个字段各有单一职责,别合并 —— */
  /** 已建立的连接数;`onOpen` 的实参就是它(一处来源,不造第二份计数)。 */
  let epoch = 0;
  const ordinaryRoomOf = (source: WebSocketLike): OrdinaryRoomView | null => {
    const room = ordinaryRoom;
    return room !== null && room.socket === source && room.epoch === epoch
      && isCurrentOpenSocket(source) && state === 'live' && store.localPlayerId === room.playerId ? room : null;
  };
  const ordinaryTerrainOf = (source: WebSocketLike): OrdinaryTerrainWire | null => {
    const wire = ordinaryTerrainWire;
    return wire !== null && ordinaryRoomOf(source) === wire.room && ownsConnectionTerrain(source) ? wire : null;
  };
  bindConnectionTerrainForMovement(chunkStore, {
    get ready() {
      const room = socket === null ? null : ordinaryRoomOf(socket);
      return room?.ownFull === true && !store.authorityStale && connectionTerrain.ready;
    },
    get: (key: string) => connectionTerrain.get(key),
  });
  /** 待重连定时器;`null` = 当前没有在排。 */
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** 调用方**主动** `close()` ⇒ 不再自动重连(见 `autoReconnectMs`)。 */
  let closedByCaller = false;
  /* ★ WS-FND-167:超时与退避的状态 —— 四个字段各管一件事,别合并。 */
  /** 连接(等 `open`)定时器;`null` = 当前没在等。 */
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  /** 握手(等 `welcome`)定时器;`null` = 当前没在等。 */
  let handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  /** 已排过几次自动重连(`open` 时归零)。 */
  let retryCount = 0;
  /** 下一次重连的退避间隔与绝对时刻(`null` = 没在排)。 */
  let retryDelayMs: number | null = null;
  let nextRetryAtMs: number | null = null;
  /** 最近一次超时的具名原因(见 `SessionHandle.lastTimeout`)。 */
  let lastTimeout: { kind: 'connect' | 'handshake'; ms: number; text: string } | null = null;
  /* ★ WS-FND-182:地形通道的两个读数(见 `SessionHandle.terrainFrames` / `lastTerrainError`)。 */
  /** 已落地的地形帧数(单调)。 */
  let terrainFrames = 0;
  /** 最近一次地形帧解码失败的原因(`null` = 没失败过)。 */
  let lastTerrainError: string | null = null;
  /* ★ WS-FND-188:NPC 通道的两个读数(见 `SessionHandle.npcFrames` / `lastNpcError`)。 */
  /** 已落地的 NPC 帧数(单调;`hello`/`welcome` 之后那一帧到了才 +1,★ WS-FND-222 的位置更新帧每来一帧再 +1)。 */
  let npcFrames = 0;
  /** 最近一次 NPC 帧解码失败的原因(`null` = 没失败过)。 */
  let lastNpcError: string | null = null;
  let publishedNpcAction: { room: OrdinaryRoomView; view: NpcActionView } | null = null;
  /* ★ WS-FND-228:地面物品通道的两个读数(见 `SessionHandle.groundFrames` / `lastGroundError`)。 */
  let groundFrames = 0;
  let lastGroundError: string | null = null;
  /** 只记曾交给画面和拾取提示、还未被真实空表或本地失效清掉的非空表归属。 */
  type PublishedGround = Pick<OrdinaryRoomView, 'socket' | 'epoch' | 'roomId' | 'playerId'>;
  let publishedGround: PublishedGround | null = null;
  // 只推迟本地摘影：真地面帧仍按原时序交给视图。
  let groundPublishDepth = 0;
  let pendingGroundRetirement: PublishedGround | null = null;
  /* ★ WS-FND-231:Boss 站位通道的两个读数(见 `SessionHandle.bossFrames` / `lastBossError`)。 */
  let bossFrames = 0;
  let lastBossError: string | null = null;
  /** 只记曾通知上层且尚未清掉的非空整表归属;不保留站位或旧 socket。 */
  let publishedBossAt: Pick<OrdinaryRoomView, 'epoch' | 'roomId' | 'playerId'> | null = null;
  let publishedBossHud: { room: OrdinaryRoomView; view: BossHudActionView } | null = null;
  /* ★ WS-FND-284:居民差事进度通道的两个读数(见 `SessionHandle.npcQuestsFrames` / `lastNpcQuestsError`)。 */
  let npcQuestsFrames = 0;
  let lastNpcQuestsError: string | null = null;
  /* ★ WS-FND-397:新居民头顶标记通道的两个读数(见 `SessionHandle.npcStoryFrames` / `lastNpcStoryError`)。 */
  let npcStoryFrames = 0;
  let lastNpcStoryError: string | null = null;
  /* ★ WS-FND-311:主线进度通道的两个读数(见 `SessionHandle.mainlineFrames` / `lastMainlineError`)。 */
  let mainlineFrames = 0;
  let lastMainlineError: string | null = null;
  /* ★ WS-FND-254:世界钟点通道。`clockFirstPending` = 这条连接还没收到过好钟点帧 ⇒ 下一个好帧带 `first=true`
     (每次握手完成都重新置位:断线期间客户端只能自己外推,重连后的第一帧必须直接对齐)。 */
  let clockFrames = 0;
  let clockFirstPending = true;

  const setState = (s: SessionState, detail?: string): void => {
    if (s !== 'live') {
      ordinaryRoom = null;
      publishedBossHud = null;
    }
    if (s !== 'live' && terrainOwner !== null) beginConnectionTerrain(null);
    state = s;
    opts.events.onState?.(s, detail);
  };

  const make = opts.makeSocket
    ?? ((u: string) => new WebSocket(u) as unknown as WebSocketLike);
  const nativeValleyCrabRoute=opts.makeSocket===undefined?originalValleyCrabBrowserRoute(opts.url):null;

  /**
   * ★ WS-FND-182:落一帧地形。
   *
   * ## 三处都留痕(与 `onDrop` / `onReject` 同纪律)
   * ```text
   * 1 块字节写进 chunkStore          ← 唯一的事实(渲染读它)
   * 2 terrainFrames += 1             ← "收到过几帧"(单调,不会被一次调用伪造)
   * 3 events.onTerrain({changed})    ← 推送:调用方据此**只重建变了的块**
   * ```
   * ## 解不开时**出声**,但不算 `droppedFrames`
   * `droppedFrames` 的语义是「载荷**形态**不对」(Blob / 非字节),把「地形帧
   * 内容坏了」混进去会让 `binaryType` 那一类判据失去分辨力(见它的长注释)。
   * ⇒ 走专用计数 `lastTerrainError` + 同一条 `onDrop` 出口。
   */
  const applyTerrainFrame = (source: WebSocketLike, payload: Uint8Array): void => {
    // Keep the actual current OPEN socket's pre-welcome display prewarm.
    // An old or closed socket cannot overwrite even a single shared display
    // chunk before the current-connection movement proof is considered.
    if (!isCurrentOpenSocket(source)) return;
    let changed: string[];
    try {
      changed = chunkStore.applyWire(payload).changed;
    } catch (e) {
      lastTerrainError = (e as Error).message;
      opts.events.onDrop?.(`地形帧解码失败:${lastTerrainError}`);
      return;
    }
    if (changed.length !== 0 && ownsConnectionTerrain(source)) {
      for (const key of changed) {
        const chunk = chunkStore.get(key);
        if (chunk !== undefined) connectionChunks.set(key, chunk);
      }
      connectionTerrainRevision += 1;
    }
    terrainFrames += 1;
    opts.events.onTerrain?.({ changed, store: chunkStore });
  };

  const failOrdinaryTerrain = (wire: OrdinaryTerrainWire, reason: string): void => {
    if (wire.failed) return;
    wire.failed = true;
    // Keep the current connection (including its original prediction fallback)
    // but retire every current-map receipt and pending render-only clear.
    retireOrdinaryTerrainStream(wire);
    lastTerrainError = reason;
    opts.events.onDrop?.(`普通房地形代次失败:${reason}`);
  };

  const scheduleOrdinaryEmptyDisplay = (wire: OrdinaryTerrainWire, current: OrdinaryTerrainReception): void => {
    const { manifest } = current;
    const side = ORDINARY_TERRAIN_CHUNKS_SIDE;
    const canonicalTiles = new Uint32Array(CHUNK_CELLS).fill(manifest.emptyPacked);
    const active = (): boolean =>
      ordinaryTerrainOf(wire.room.socket) === wire && wire.current === current && current.complete && !wire.failed;
    const paintNext = (): void => {
      current.renderTimer = null;
      if (!active()) return;
      const batch: { cx: number; cy: number }[] = [];
      while (current.nextEmpty < side * side && batch.length < ORDINARY_TERRAIN_MAX_CHUNKS_PER_FRAME) {
        const i = current.nextEmpty++;
        const cx = i % side, cy = Math.floor(i / side);
        if (!ordinaryTerrainHasChunk(manifest, cx, cy)) batch.push({ cx, cy });
      }
      const changed = chunkStore.stageOrdinaryDisplayEmpty(batch, canonicalTiles);
      opts.events.onTerrain?.({ changed, store: chunkStore });
      if (active() && current.nextEmpty < side * side) {
        current.renderTimer = setTimeout(paintNext, 16);
        unrefTimer(current.renderTimer);
      }
    };
    // Hand even a zero-present END to the same renderer after this accepted
    // control. If a newer stream arrives first, this timer is retired.
    current.renderTimer = setTimeout(paintNext, 0);
    unrefTimer(current.renderTimer);
  };

  const applyOrdinaryTerrainControl = (source: WebSocketLike, raw: OrdinaryTerrainControl): void => {
    const wire = ordinaryTerrainOf(source);
    if (wire === null || wire.failed) return;
    const c = parseOrdinaryTerrainControl(raw);
    if (c === null || c.roomId !== wire.room.roomId) {
      failOrdinaryTerrain(wire, '控制报文无效或房间不符');
      return;
    }
    if (c.seq <= wire.seq) return;  // 已收旧控制不可撤销新证明。
    if (c.seq !== wire.seq + 1) {
      failOrdinaryTerrain(wire, '控制序号不连续');
      return;
    }

    if (c.t === 'terrainMapUnavailable') {
      const active = wire.current?.manifest;
      const initial = wire.stream === 0 && c.stream === 1 && c.generation === null;
      const retirement = active !== undefined && c.stream === active.stream && c.generation === active.generation;
      if (!initial && !retirement) {
        failOrdinaryTerrain(wire, '撤销标记与当前代次不符');
        return;
      }
      wire.seq = c.seq;
      wire.stream = c.stream;
      retireOrdinaryTerrainStream(wire);
      return;
    }

    if (c.t === 'terrainMapManifest') {
      const old = wire.lastManifest;
      const sameGeneration = old !== null && old.generation === c.generation;
      const nextRevision = sameGeneration && old !== null && c.revision > old.revision;
      const sameSourceRecovered = sameGeneration && old !== null && c.revision === old.revision
        && wire.current === null && old.mask === c.mask
        && old.presentCount === c.presentCount && old.emptyPacked === c.emptyPacked;
      const newGeneration = !sameGeneration && wire.current === null && !wire.seenGenerations.has(c.generation)
        && wire.seenGenerations.size < 1024;
      if (c.stream !== wire.stream + 1 || (!nextRevision && !sameSourceRecovered && !newGeneration)) {
        failOrdinaryTerrain(wire, '清单的地形代次、修订或流不连续');
        return;
      }
      retireOrdinaryTerrainStream(wire);
      wire.seq = c.seq;
      wire.stream = c.stream;
      wire.seenGenerations.add(c.generation);
      wire.lastManifest = c;
      wire.current = { manifest: c, complete: false, nextEmpty: 0, renderTimer: null };
      return;
    }

    const current = wire.current;
    if (current === null || current.complete || c.generation !== current.manifest.generation
      || c.revision !== current.manifest.revision || c.stream !== current.manifest.stream
      || c.presentCount !== current.manifest.presentCount || connectionChunks.size !== c.presentCount) {
      failOrdinaryTerrain(wire, '完整性标记与实际收齐的本代地块不符');
      return;
    }
    wire.seq = c.seq;
    current.complete = true;
    chunkStore.confirmOrdinaryTerrainDisplay();
    scheduleOrdinaryEmptyDisplay(wire, current);
  };

  const applyOrdinaryTerrainBinary = (wire: OrdinaryTerrainWire, payload: Uint8Array): void => {
    if (wire.failed) return;
    const current = wire.current;
    if (current === null || !isOrdinaryTerrainFrame(payload)) {
      failOrdinaryTerrain(wire, '收到未建立当前清单的地形、或地形格式不符');
      return;
    }
    let frame: ReturnType<typeof decodeOrdinaryTerrainFrame>;
    try {
      frame = decodeOrdinaryTerrainFrame(payload, current.manifest);
    } catch (e) {
      failOrdinaryTerrain(wire, (e as Error).message);
      return;
    }
    if (frame.seq <= wire.seq) return;
    if (frame.seq !== wire.seq + 1) {
      failOrdinaryTerrain(wire, '地形块序号不连续');
      return;
    }
    wire.seq = frame.seq;
    const changed = chunkStore.applyFrame({ wireVersion: 2, chunks: frame.chunks, bytesConsumed: payload.byteLength }).changed;
    // The decoder validated the complete frame before the store was touched.
    // No empty display marker passes this port; equal old versions still replace.
    for (const { cx, cy } of frame.chunks) {
      const key = terrainChunkKey(cx, cy), chunk = chunkStore.get(key);
      if (chunk !== undefined) connectionChunks.set(key, chunk);
    }
    connectionTerrainRevision += 1;
    terrainFrames += 1;
    opts.events.onTerrain?.({ changed, store: chunkStore });
  };

  /**
   * ★ WS-FND-188:落一帧 **NPC 表**(整表;握手那一帧与 ★ WS-FND-222 的位置更新帧走同一个标签、同一条路)。
   * 默认世界 / 设计图世界的表不会变 ⇒ 只有握手那一帧;主世界的居民会走动 ⇒ 位置变了还会再来,
   * 每一帧都整表交给 `events.onNpcs`,由调用方整表替换(不合并)。
   *
   * ## 两条出口都留痕(与 `applyTerrainFrame` 同纪律)
   * ```text
   * 1 好的帧 ⇒ npcFrames += 1 + events.onNpcs(npcs)(渲染层据此摆立牌 / 判"附近有没有人")
   * 2 坏的帧 ⇒ lastNpcError 写原因 + onDrop(**不抛**,见下)
   * ```
   * ⚠️ **不抛**:一条坏帧(版本漂移 / 截断)抛进 socket 的 `message` 回调里,
   * 后果取决于调用方有没有 try/catch;而"取决于"就是本仓最忌的形态 ——
   * 漏掉的那一处会让整条连接因为一条可忽略的坏帧而静默停摆。
   * 坏帧走 `lastNpcError` + `onDrop`(同 `lastTerrainError` 的取舍:
   * **出声**,但**不**算 `droppedFrames` 那个"载荷形态不对"的计数器)。
   */
  const npcFrameReceiverFor = (source: WebSocketLike) => (payload: Uint8Array): void => {
    // 显示端整表替换，旧连接的迟到帧不能把居民画回原位或覆盖本次诊断。
    if (!isCurrentOpenSocket(source)) return;
    const d = tryDecodeNpcFrame(payload);
    if (d.error !== null) {
      lastNpcError = d.error;
      opts.events.onDrop?.(`NPC 帧解码失败:${d.error}`);
      return;
    }
    npcFrames += 1;
    const room = ordinaryRoomOf(source);
    if (room !== null) {
      // 保留这个解码数组本身，当前连接在 welcome 前的表只走绘制口。
      const prior = publishedNpcAction;
      const welcome = prior !== null && prior.room === room ? prior.view.welcome : Object.freeze({});
      publishedNpcAction = { room, view: Object.freeze({ welcome, npcs: d.npcs }) };
    }
    opts.events.onNpcs?.(d.npcs);
  };

  const groundPublishedBy = (source: WebSocketLike | null): PublishedGround | null =>
    source !== null && publishedGround?.socket === source ? publishedGround : null;

  const clearPublishedGround = (expected: PublishedGround | null): void => {
    if (expected === null || publishedGround !== expected) return;
    if (groundPublishDepth > 0) {
      pendingGroundRetirement = expected;
      return;
    }
    publishedGround = null;
    opts.events.onGround?.([]);
  };

  const retireLostGround = (expected: PublishedGround | null): void => {
    // 只撤本地旧画面，不把断线记成服务端发来的空帧。
    try { clearPublishedGround(expected); } catch { /* 画面回调不能影响断线或重拨。 */ }
  };

  const invalidateOldGround = (source: WebSocketLike): void => {
    const old = publishedGround;
    if (old === null || !isCurrentOpenSocket(source)) return;
    const room = ordinaryRoomOf(source);
    if (old.epoch === epoch && (room === null || (old.roomId === room.roomId && old.playerId === room.playerId))) return;
    // 新连接不一定收到首空包；只摘本地旧表，先清归属以容许回调切线。
    clearPublishedGround(old);
  };

  /**
   * ★ WS-FND-228:落一帧**地面物品表**(整表替换)。好帧 ⇒ 计数 + `onGround`。
   * 坏帧不动当前真表；当前线已欢迎即可收地面表，不借用本人 FULL 或背包证据。
   */
  const applyGroundFrame = (source: WebSocketLike, raw: unknown): void => {
    const room = ordinaryRoomOf(source);
    if (room === null) return;
    const items = parseGroundFrame(raw);
    if (items === null) {
      lastGroundError = '地面物品帧形状不对(整帧丢弃,旧表保持原样)';
      opts.events.onDrop?.(`地面帧解码失败:${lastGroundError}`);
      return;
    }
    lastGroundError = null;
    groundFrames += 1;
    if (opts.events.onGround !== undefined) {
      publishedGround = items.length === 0 ? null : {
        socket: source, epoch: room.epoch, roomId: room.roomId, playerId: room.playerId,
      };
      groundPublishDepth += 1;
      try { opts.events.onGround(items); } finally {
        groundPublishDepth -= 1;
        if (groundPublishDepth === 0 && pendingGroundRetirement !== null) {
          const pending = pendingGroundRetirement;
          pendingGroundRetirement = null;
          // 旧回调已完成绘制；若回调重入时已发布新表，引用不符就不能摘。
          retireLostGround(pending);
        }
      }
    }
  };

  const invalidateOldBossAt = (source: WebSocketLike): void => {
    const old = publishedBossAt;
    if (old === null || !isCurrentOpenSocket(source)) return;
    const room = ordinaryRoomOf(source);
    if (old.epoch === epoch && (room === null || (old.roomId === room.roomId && old.playerId === room.playerId))) return;
    // 本地旧视图已失去归属;服务端首空仍可不发。先摘旧归属,允许回调同步再次切线。
    publishedBossAt = null;
    opts.events.onBossAt?.([]);
  };

  /**
   * ★ WS-FND-231:落一帧 **Boss 站位表**(整表替换)。与地面物品帧同纪律:好帧 ⇒ 计数 + `onBossAt`;
   * 坏帧(任何一行形状不对)⇒ `lastBossError` + `onDrop`,**不抛**、不动旧表、不把连接判死。
   */
  const applyBossFrame = (source: WebSocketLike, raw: unknown): void => {
    const room = ordinaryRoomOf(source);
    if (room === null) return;
    const items = parseBossFrame(raw);
    if (items === null) {
      publishedBossHud = null;
      lastBossError = 'Boss 站位帧形状不对(整帧丢弃,旧表保持原样)';
      opts.events.onDrop?.(`Boss 位置帧解码失败:${lastBossError}`);
      return;
    }
    lastBossError = null;
    bossFrames += 1;
    if (opts.events.onBossAt !== undefined) {
      publishedBossAt = items.length === 0 ? null : { epoch: room.epoch, roomId: room.roomId, playerId: room.playerId };
      const prior = publishedBossHud;
      const welcome = prior?.room === room ? prior.view.welcome : Object.freeze({});
      publishedBossHud = { room, view: Object.freeze({ welcome, bosses: items }) };
      opts.events.onBossAt(items);
    }
  };

  /**
   * ★ WS-FND-284(G19-⑨):落一帧**居民差事进度**(整表替换)。与地面 / Boss 站位帧同纪律:好帧 ⇒ 计数 + `onNpcQuests`;
   * 坏帧(任何一格码不是 1 / 2、`s` 不是对象)⇒ `lastNpcQuestsError` + `onDrop`,**不抛**、不动旧进度、不把连接判死。
   */
  const applyNpcQuestsFrame = (raw: unknown): void => {
    const progress = parseNpcQuestsFrame(raw);
    if (progress === null) {
      lastNpcQuestsError = '居民差事进度帧形状不对(整帧丢弃,旧进度保持原样)';
      opts.events.onDrop?.(`居民差事帧解码失败:${lastNpcQuestsError}`);
      return;
    }
    lastNpcQuestsError = null;
    npcQuestsFrames += 1;
    opts.events.onNpcQuests?.(progress);
  };

  /**
   * ★ WS-FND-397(L6 / G48):落一帧**新居民头顶标记**(整表替换)。与上面的居民差事进度帧同纪律、但是另一条互不牵连的通道:
   * 好帧 ⇒ 计数 + `onNpcStory`;坏帧(任何一格形状不对、`s` 不是对象)⇒ `lastNpcStoryError` + `onDrop`,**不抛**、不动旧标记、不把连接判死。
   */
  const applyNpcStoryFrame = (raw: unknown): void => {
    const progress = parseNpcStoryFrame(raw);
    if (progress === null) {
      lastNpcStoryError = '居民故事标记帧形状不对(整帧丢弃,旧标记保持原样)';
      opts.events.onDrop?.(`居民故事帧解码失败:${lastNpcStoryError}`);
      return;
    }
    lastNpcStoryError = null;
    npcStoryFrames += 1;
    opts.events.onNpcStory?.(progress);
  };

  /**
   * ★ WS-FND-311(G27):落一帧**主线进度视图**(整份替换)。与居民差事帧同纪律:好帧 ⇒ 计数 + `onMainline`;
   * 坏帧(`s` 不是对象、`step` / `stepId` / `done` / `progress` 任一项类型或范围不对)⇒ `lastMainlineError` + `onDrop`,
   * **不抛**、不动旧视图、不把连接判死,坏帧不计数。
   */
  const applyMainlineFrame = (raw: unknown): void => {
    const view = parseMainlineFrame(raw);
    if (view === null) {
      lastMainlineError = '主线进度帧形状不对(整帧丢弃,旧视图保持原样)';
      opts.events.onDrop?.(`主线进度帧解码失败:${lastMainlineError}`);
      return;
    }
    lastMainlineError = null;
    mainlineFrames += 1;
    opts.events.onMainline?.(view);
  };

  /**
   * ★ WS-FND-235:落一帧**攻击回执**。好帧 ⇒ `onAttackResult`(含 `report:null`,由文案层决定说不说话);
   * 坏帧(形状不对)⇒ `onDrop` 留痕,**不抛**、不把连接判死。
   */
  const applyAttackResultFrame = (source: WebSocketLike, raw: unknown): void => {
    if (!isCurrentOpenSocket(source) || state !== 'live') return;
    const actorId = store.localPlayerId;
    if (actorId === '') return;
    const r = parseAttackResultFrame(raw, actorId);
    if (r === null) {
      opts.events.onDrop?.('攻击回执帧解码失败:形状不对(整帧丢弃)');
      return;
    }
    opts.events.onAttackResult?.(r);
  };

  /**
   * ★ WS-FND-239:落一帧**提示**(服务端给玩家读的话)。好帧 ⇒ `onNotice`;
   * 坏帧(形状不对)⇒ `onDrop` 留痕,**不抛**、不把连接判死。
   */
  const applyNoticeFrame = (raw: unknown): void => {
    const lines = parseNoticeFrame(raw);
    if (lines === null) {
      opts.events.onDrop?.('提示帧解码失败:形状不对(整帧丢弃)');
      return;
    }
    opts.events.onNotice?.(lines);
  };

  /**
   * ★ WS-FND-254:落一帧**世界钟点**。好帧 ⇒ 计数 + `onClock(hour, first)`;
   * 坏帧(形状不对 / 越界)⇒ `onDrop` 留痕,**不抛**、不把连接判死、**不吃掉** `first`
   * (下一个好帧仍是这条连接的第一帧)。
   */
  const applyClockFrame = (source:WebSocketLike,raw:ClockFrame,nativeMessage:boolean): void => {
    // 旧连接的钟点不能消耗新连接第一次对时的机会。
    if (!isCurrentOpenSocket(source)) return;
    const hour = parseClockFrame(raw);
    if (hour === null) {
      opts.events.onDrop?.('钟点帧解码失败:形状不对(整帧丢弃)');
      return;
    }
    const first = clockFirstPending;
    clockFirstPending = false;
    clockFrames += 1;
    opts.events.onClock?.(hour, first);
    if(!nativeMessage||!Object.hasOwn(raw,'valleyCrabRings')||opts.events.onOriginalValleyCrabRings===undefined)return;
    const room=ordinaryRoomOf(source);
    if(!room?.ownFull||!room.valleyCrabWelcome||!room.valleyCrabFull||
      room.valleyCrabTick!==store.state.meta.tick||room.roomId!=='play'||store.state.roomId!=='play'||store.authorityStale)return;
    const frame=readOriginalValleyCrabRings(raw.valleyCrabRings);
    // This optional JSON view follows the exact native binary delta. A late
    // view or a view from a different connection never paints an old hazard.
    if(frame?.tick===store.state.meta.tick)opts.events.onOriginalValleyCrabRings(frame);
  };

  /** 取消待重连(重连已经建立 / 调用方收尾时都要调,否则定时器会再拨一次)。 */
  const clearRetry = (): void => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
    retryDelayMs = null;
    nextRetryAtMs = null;
  };

  /**
   * ★ WS-FND-167:被**超时**判死的那条 socket(按连接记,`null` = 没有)。
   *
   * 为什么需要它:超时之后我们会自己 `sock.close()`,而那次 `close` / `error`
   * 回调会**紧接着**把状态覆盖成一句 "closed" / "socket error" ⇒ 具名原因在
   * 现场消失(与 WS-FND-134 的"拒因被 close 盖掉"是同一个病)。
   * ⚠️ 按 **socket** 而不是按一个布尔值:换连接之后布尔值会把新连接的正常错误吞掉。
   */
  let timedOutSocket: WebSocketLike | null = null;

  /** 取消超时定时器(再次 `dial` / 握手完成 / 掉线 / 调用方收尾时都要调)。 */
  const clearTimeouts = (): void => {
    if (connectTimer !== null) { clearTimeout(connectTimer); connectTimer = null; }
    if (handshakeTimer !== null) { clearTimeout(handshakeTimer); handshakeTimer = null; }
  };

  /** Node 里别让"待重连 / 待超时"把进程吊住(与 `ws_server.ts` 的 broadcaster 同一做法)。 */
  const unrefTimer = (t: ReturnType<typeof setTimeout>): void => {
    if (typeof t.unref === 'function') t.unref();
  };

  /**
   * 排一次自动重连。**只排一次**(`retryTimer !== null` 直接返回):
   * 断开事件会连着来(`error` 之后紧接 `close`)⇒ 排两次会同时拨两条连接,
   * 后一条顶掉前一条,表现是"刚连上又断",而日志里看不出成对关系。
   *
   * ★ WS-FND-167:间隔 = `backoffDelayMs(retryCount + 1, 基数, 上限, 倍率)`。
   * 修前用的是**写死的基数**(生产给 1500)⇒ 死服务每 1.5s 空转、无上限、界面
   * 也看不出"下一次什么时候拨"。`retryCount` 只在**成功 `open`** 时归零:
   * 连续失败一路退避到上限,而真的连上过一次之后立刻回到基数(服务恢复时不再干等)。
   * 例外:打开之后、进房之前就收到连接级 `reject` 的,把打开时清掉的次数还回去,否则一直被拒的客户端永远停在第 1 次。
   */
  const scheduleRetry = (source: WebSocketLike): void => {
    // A state listener can synchronously reconnect before this callback resumes.
    if (closedByCaller || socket !== source) return;
    const base = opts.autoReconnectMs ?? 0;
    if (!(base > 0) || retryTimer !== null) return;
    const attempt = retryCount + 1;
    const delayMs = backoffDelayMs(
      attempt, base,
      opts.reconnectMaxMs ?? RECONNECT_MAX_MS,
      opts.reconnectFactor ?? RECONNECT_FACTOR,
    );
    const t = setTimeout(() => {
      if (retryTimer !== t) return;
      clearRetry();
      if (!closedByCaller && socket === source) dial();
    }, delayMs);
    /* Node 里别让"待重连"把进程吊住(与 `ws_server.ts` 的 broadcaster 同一做法)。 */
    unrefTimer(t);
    retryTimer = t;
    /* 三个读数与那次 `setTimeout` **同一个数**(一处来源:界面/自检都读它们)。 */
    retryCount = attempt;
    retryDelayMs = delayMs;
    nextRetryAtMs = Date.now() + delayMs;
    opts.events.onRetryScheduled?.({ attempt, delayMs });
  };

  /**
   * 建立一条连接并挂上四个回调。**首连与每次重连走同一段**
   * (没有第二条连接逻辑,也就不可能出现"重连与首连行为不一致")。
   */
  function dial(): void {
    let owner = socket;
  try {
    /* ★ WS-FND-167:换一条连接 ⇒ 上一条的"等 open / 等 welcome"定时器必须作废,
       否则它们会在**新**连接上开火,把一条正在握手的连接判成超时。 */
    clearTimeouts();
    setState('connecting');
    if (state !== 'connecting' || socket !== owner) return;
    const sock = make(opts.url);
    if (state !== 'connecting' || socket !== owner) {
      if (socket !== sock) sock.close();
      return;
    }
    owner = sock;
    let sawValleyCrabWelcome=false;
    let offeredOrdinaryTerrain = false;
    socket = sock;
    const applyNpcFrame = npcFrameReceiverFor(sock);
    /* 二进制帧给 ArrayBuffer —— 实测内置客户端在 `arraybuffer` 下
       `ev.data instanceof ArrayBuffer` 为真,可直接喂 `decodePacket`。 */
    socket.binaryType = 'arraybuffer';

    /* ── ★ WS-FND-167 缺口 1:黑洞端口连**事件**都不来,只有定时器救得回来 ──
       实测:`open` / `error` / `close` 三者一个都不来 ⇒ 不设超时这里就是死路,
       而界面上永远写着"连接中"(`setState('connecting')` 之后就再没下文)。
       `connectMs <= 0` = 显式关掉(只给单测);生产由 `main.ts` 显式传值。 */
    const connectMs = opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    const handshakeMs = opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
    if (connectMs > 0) {
      connectTimer = setTimeout(() => {
        connectTimer = null;
        /* 两道门:老 socket 的超时不算本次;已经 live/failed 的更不算。 */
        if (socket !== sock || state !== 'connecting') return;
        const text = `连接超时:${connectMs}ms 内未建立 WebSocket(${opts.url})`
          + ' —— 端口不通 / 服务未启动 / 被防火墙丢包(不是"正在连",是"连不上")';
        lastTimeout = { kind: 'connect', ms: connectMs, text };
        /* ★ WS-FND-167:记下"是这条 socket 被超时判死的" ⇒ 随后那次 close/error
           不许用一句 "closed" / "socket error" 把具名原因盖掉(见那两个回调)。 */
        timedOutSocket = sock;
        setState('failed', text);
        try { sock.close(); } catch { /* 已经坏掉:幂等 */ }
        scheduleRetry(sock);
      }, connectMs);
      unrefTimer(connectTimer);
    }

      let retriesBeforeOpen = 0;
      sock.addEventListener('open', (() => {
        if (!isCurrentOpenSocket(sock)) return;
        /* ★ WS-FND-113:连接**真的**建立起来了 —— 先报 `epoch`,再发握手。
           顺序不能反:调用方(重连)据 `epoch` 复位本地预测链,而复位必须在
           **第一条上行之前**完成,否则新一代命令会带着上一代的 `seq` 发出去。 */
        epoch += 1;
        /* ★ WS-FND-333(G41)/ WS-FND-334(G43):连接**换代** ⇒ store 的 ack 回到 `-1`、并标记
           「里面的玩家姿态是上一条连接留下的」。必须在 `onOpen`(调用方复位本地预测链)与第一条上行**之前**:
           服务端新连接的 ack 从 -1 重来、命令序号从 1 重来,留着旧 ack 会把预测器的剪枝压住。
           首连也调:此时 store 本来就是空的、ack 本来就是 -1,调用没有副作用,省掉一条 `epoch > 1` 分支。
           ⚠️ 这是 `ackedSeq_` 倒退的**唯一**入口;`apply` 里「只进不退」(WS-FND-113-12)一字未动。 */
        store.resetForNewConnection();
        /* ★ WS-FND-134(P1):新连接开始 ⇒ 清掉**上一条连接**的拒因
           (否则本次断开会把上一轮的 reject 当成这次的原因报出来)。 */
        lastReject = null;
        /* ★ WS-FND-167:新连接起来了 ⇒ 上一条被超时判死的记录作废。 */
        timedOutSocket = null;
        /* ★ WS-FND-167:连上了 ⇒ "等 open"的超时**作废**,退避计数归零(下次断从基数重来),
           然后开始"等 welcome"的计时 —— 这是**另一种**失败(修法不同),不共用定时器。 */
        clearTimeouts();
        retriesBeforeOpen = retryCount;
        retryCount = 0;
        retryDelayMs = null;
        nextRetryAtMs = null;
        lastTimeout = null;
        if (handshakeMs > 0) {
          handshakeTimer = setTimeout(() => {
            handshakeTimer = null;
            if (socket !== sock || state !== 'connecting') return;
            const text = `握手超时:${handshakeMs}ms 内未收到 welcome(${opts.url})`
              + ' —— TCP 通了但服务端没回握手(没起 ws 路由 / 协议或内容指纹对不上)';
            lastTimeout = { kind: 'handshake', ms: handshakeMs, text };
            timedOutSocket = sock;
            setState('failed', text);
            try { sock.close(); } catch { /* 已经坏掉:幂等 */ }
            scheduleRetry(sock);
          }, handshakeMs);
          unrefTimer(handshakeTimer);
        }
        invalidateOldGround(sock);
        if (!isCurrentOpenSocket(sock)) return;
        invalidateOldBossAt(sock);
        if (!isCurrentOpenSocket(sock)) return;
        opts.events.onOpen?.(epoch);
        if (!isCurrentOpenSocket(sock)) return;
        /* 连接建立后**先**发握手。上行也走 1 字节类型头,服务端据此分流。 */
        const account = opts.accountSession?.() ?? null;
        const hello: HelloFrame = {
          t: 'hello',
          protocolVersion: PROTOCOL_VERSION,
          contentClaim: null,          /* ★ 阶段 3 留空:见文件头 */
          ordinaryTerrainGeneration: ORDINARY_TERRAIN_GENERATION,
          ...(nativeValleyCrabRoute===null?{}:{originalValleyCrabView:ORIGINAL_VALLEY_CRAB_PINCH.legacyView}),
          ...(account===null?{}:{session:account}),
        };
        try {
          offeredOrdinaryTerrain = true;
          sock.send(encodeClientFrame(new TextEncoder().encode(JSON.stringify(hello)), true));
        } catch (e) {
          if (socket === sock) setState('failed', (e as Error).message);
        }
      }) as never);

      sock.addEventListener('message', ((ev: { data: unknown }) => {
      const raw = ev.data;
      const nativeValleyCrabMessage=nativeValleyCrabRoute?.accepted(sock,ev,raw)===true;
      /* 服务端的下行:**两种 WebSocket 帧类型都会出现**(实测,见下)。
         📌 2026-11-14 修:此前这里只接受 `ArrayBuffer` / 视图,于是
         **服务端的 welcome 文本帧**落进下面的 `else` ⇒ 被当「载荷形态不对」丢弃
         ⇒ 握手**永不完成**。实测证据(真 `startWsServer` + 真 `createSession`):
         ```
         下行原始形态: string(len=119) | ArrayBuffer(82) | ArrayBuffer(10) | ...
         createSession ⇒ state = connecting(永不 live)
                       · store.localPlayerId = ""     ← 没拿到自己的 id
                       · store.state.players  = 1     ← ★ 二进制快照**照常合入**
                       · droppedFrames = 1 · lastDropReason = "收到字符串(119 字符)而非二进制帧"
         ```
         ⇒ 症状极具误导性:「画面在动、状态在变」,只有圆心恒 `null`。
         ⇒ 判据:**两端各自的单元测试都过,而它们之间的帧类型约定没人测**
           (`WS-12` 全用人为造的字节帧 ⇒ 结构上碰不到这条路径)。
           端到端判据见 `tests/WS-FND-15-e2e.test.ts`(它两条都红过)。
         ⇒ 修法:文本帧按 UTF-8 编成字节,**汇入同一个 `classifyDownlink` 分派**。
           ⚠️ 不新开一条「是字符串就当 JSON」的旁路 —— 那会长出**第二份判定**,
              而两份判定日后必然漂移(陷阱 31/41)。 */
      let bytes: Uint8Array | null = null;
      if (typeof raw === 'string') {
        /* ★ 文本帧在协议里**只可能是**握手 JSON(下行唯一的文本)。
           若它不是以 `{` 开头,那就是**形态不对**,不是"坏协议包" ——
           两者必须分开计数(`droppedFrames` vs `decodeErrors`),否则会把
           **形态问题**报成**坏包**,正是本仓记过的「症状名 ≠ 成因名」(陷阱 137)。
           ⚠️ 若不在此拦下,`classifyDownlink` 会把它归为二进制、喂给解码器
              ⇒ 它就会以「解码失败」的形态出现,原因指向错方向。 */
        const asBytes = new TextEncoder().encode(raw);
        if (asBytes.byteLength === 0 || asBytes[0] !== JSON_PREFIX) {
          droppedFrames += 1;
          lastDropReason = `收到文本帧但不是 JSON(前 24 字符:${raw.slice(0, 24)})`;
          opts.events.onDrop?.(lastDropReason);
          return;
        }
        bytes = asBytes;
      } else if (raw instanceof ArrayBuffer) {
        bytes = new Uint8Array(raw);
      } else if (ArrayBuffer.isView(raw)) {
        /* 某些实现给 TypedArray / Buffer 视图 —— 也接受(否则又是一次静默丢帧) */
        bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      } else {
        /* ★ 载荷形态不对 ⇒ **必须留痕**,不许静默丢弃。
           最可能的成因:`binaryType` 没设成 'arraybuffer'(真 WebSocket 默认 'blob')
           ⇒ 这里收到的是 Blob ⇒ 数据被整体丢弃,而 decodeErrors 仍是 0。 */
        droppedFrames += 1;
        lastDropReason = describePayload(raw);
        opts.events.onDrop?.(lastDropReason);
        return;
      }
      /* ── 帧分派 ──
         ★ 不用 `bytes[0] === FRAME_TEXT` 判"是不是文本":实测那个常量
         (0x01)与 `PROTOCOL_VERSION`(1)**撞了**,而服务端下行是**裸协议包**
         (首字节就是 1)⇒ 会把协议包当 JSON 解析 ⇒ 端到端全线失败。
         ⇒ 交给 `classifyDownlink`(按**内容特征**判,不靠那个 tag)。 */
      const cls = classifyDownlink(bytes);
      if (cls.kind === 'text') {
        try {
          /* ★ WS-FND-134(P1):下行文本是**一族**报文(`t` 是判别式),不是一个
             `WelcomeFrame`。修前这里 `as WelcomeFrame` 之后只判 welcome 与
             actionResult,其余**静默 return** —— 服务端发的 `{t:'reject',reason}`
             就是那条被吞掉的路(玩家只看到 "closed → 重连",不知道为什么被拒)。 */
          const w = JSON.parse(new TextDecoder().decode(cls.payload)) as DownlinkText;
          // Personal progress belongs to the welcomed room owner, even before a full pose or bag arrives.
          const progressTag = w.t;
          if ((progressTag === 'npcQuests' || progressTag === 'mainline' || progressTag === 'npcStory' || progressTag === 'notice')
              && ordinaryRoomOf(sock) === null) return;
          if (w.t === 'terrainMapManifest' || w.t === 'terrainMapComplete' || w.t === 'terrainMapUnavailable') {
            applyOrdinaryTerrainControl(sock, w);
            return;
          }
          if (w.t === 'welcome') {
            // 旧 socket 的消息不能变更新身份、关闭新握手计时或建立寻路世代。
            if (!isCurrentOpenSocket(sock) || ordinaryTerrainWire?.room.socket === sock) return;
            if (w.protocolVersion !== PROTOCOL_VERSION) {
              setState('failed',
                `协议版本不匹配:服务端 ${w.protocolVersion} / 本地 ${PROTOCOL_VERSION}`);
              return;
            }
            beginConnectionTerrain(sock);
            serverClaim = w.contentClaim;
            store.setLocalPlayerId(w.playerId);
            /* ★ WS-FND-254:每次握手完成都重置:重连后的第一个好钟点帧必须直接对齐。 */
            clockFirstPending = true;
            opts.events.onWelcome?.(w);
            if (!isCurrentOpenSocket(sock)) return;
            /* ★ WS-FND-317:地形碰撞标志(只认字面 `true`,老服务端不发该键 ⇒ false)。每次握手都调,重连后按最新一帧覆盖。 */
            opts.events.onTerrainCollision?.(w.collision === true);
            if (!isCurrentOpenSocket(sock)) return;
            /* ★ WS-FND-167:握手真的完成了 ⇒ "等 welcome"的超时作废。 */
            clearTimeouts();
            // A welcome starts fresh pose proof, not a new physical ACK sequence.
            store.markPoseStale();
            publishedNpcAction = null;
            publishedBossHud = null;
            const valleyCrabWelcome=!sawValleyCrabWelcome&&nativeValleyCrabMessage&&w.roomId==='play'&&
              w.contentClaim==='v1-unverified'&&w.playerId===nativeValleyCrabRoute?.actor&&
              w.originalValleyCrabView===ORIGINAL_VALLEY_CRAB_PINCH.legacyView;
            sawValleyCrabWelcome=true;
            ordinaryRoom = typeof w.roomId === 'string' && w.roomId !== ''
              && typeof w.playerId === 'string' && w.playerId !== ''
              ? { socket: sock, epoch, roomId: w.roomId, playerId: w.playerId, ownFull: false, inventory: false,
                  valleyCrabWelcome,valleyCrabFull:false,valleyCrabTick:null }
              : null;
            if (offeredOrdinaryTerrain && ordinaryRoom !== null && ordinaryRoom.roomId === 'play'
              && w.ordinaryTerrainGeneration === ORDINARY_TERRAIN_GENERATION) {
              ordinaryTerrainWire = { room: ordinaryRoom, seenGenerations: new Set(),
                lastManifest: null, current: null, stream: 0, seq: 0, failed: false };
              chunkStore.setOrdinaryTerrainDisplay(true);
            }
            setState('live');
            invalidateOldBossAt(sock);
            invalidateOldGround(sock);
          } else if (w.t === 'actionResult') {
            if (ordinaryRoomOf(sock) === null) return;
            /* ★ 2026-11-14:动作回执。**五种结果都送达**(OK / INVALID /
               PERMISSION / NOT_IMPLEMENTED / ROOM_CLOSED,以及 WS-FND-134 新增的
               INTERNAL = 服务端执行抛错)—— 客户端据此区分"被拒"与
               "服务器没听见"(见 `ws_server` 的 `onAction`)。
               ⚠️ 这一支只处理动作回执。本人普攻是否扣血及拒因由下方 `attackResult` 独立处理。 */
            opts.events.onActionResult?.(w);
          } else if (w.t === 'inventory') {
            const room = ordinaryRoomOf(sock);
            if (room === null || opts.events.onInventory === undefined) return;
            opts.events.onInventory(w);
            if (ordinaryRoomOf(sock) === room) room.inventory = true;
          } else if (w.t === 'ground') {
            applyGroundFrame(sock, w);
          } else if (w.t === 'bossAt') {
            applyBossFrame(sock, w);
          } else if (w.t === 'npcQuests') {
            applyNpcQuestsFrame(w);
          } else if (w.t === 'mainline') {
            applyMainlineFrame(w);
          } else if (w.t === 'attackResult') {
            applyAttackResultFrame(sock, w);
          } else if (w.t === 'notice') {
            applyNoticeFrame(w);
          } else if (w.t === 'clock') {
            applyClockFrame(sock,w,nativeValleyCrabMessage);
          } else if (w.t === 'npcStory') {
            /* ★ WS-FND-397:新居民头顶标记帧。必须排在链尾 `else` 之前,否则新服务端的帧会落进 `onDrop` 的「未知文本报文」;
               与 `npcQuests` 分支并列、互不牵连(那一支一字不动)。 */
            applyNpcStoryFrame(w);
          } else if (w.t === 'reject') {
            if (socket !== sock) return;
            /* ★ WS-FND-134(P1):**服务端拒绝报文**。三处同时暴露(状态 / 字段 /
               回调)—— 任一处单独存在时,"为什么被拒"都可能在现场丢失
               (状态会被 close 覆盖、回调可能没人注册、字段要有人去读)。 */
            lastReject = w;
            rejectedFrames += 1;
            opts.events.onReject?.(w);
            // The listener may have replaced this connection or closed the session.
            if (socket !== sock) return;
            /* ★★ 2026-11-22(w82):**只有连接级拒绝才落到 `failed`**。
               服务端对「世界侧拒收本次移动」也发 `{t:'reject', kind:'MOVE',
               code:'WORLD_REJECTED'}`,而且**不关连接**(见 `ws_server.ts` 的
               `onMove`:那是**每一条报文**的结果 —— 撞墙 / 被击退 / 格子冷却,
               全是**常态**)。修前这里无条件 `setState('failed', …)` ⇒
               玩家**撞一下墙**,HUD 就变成「连接 failed / 未连接 / 不重试」,
               而 socket 其实还活着 ⇒ 游戏直接玩不下去(实测复现:摇杆顶着墙走十几秒)。
               ⇒ 判据:`kind === 'MOVE'` 只**留痕**(`lastReject` / `rejectedFrames` /
               `onReject`),**不改状态**;`kind` 缺省仍按连接级处理
               (握手 / 入场被拒,服务端随后会 close —— WS-FND-134 的契约不变)。 */
            if (w.kind !== 'MOVE' && state === 'connecting') retryCount = retriesBeforeOpen;
            if (w.kind !== 'MOVE') setState('failed', describeReject(w));
          } else {
            /* ★ WS-FND-134(P1):未知文本报文**也要留痕** —— 修前它落在那个
               "其余直接 return"的静默口上:服务端将来加一种报文时,客户端会
               安静地什么都不做(本仓反复记的形态)。
               ⚠️ 归 `onDrop`(帧被丢弃)但**不**动 `droppedFrames`:那个计数器的
               语义是「**载荷形态**不对」(Blob / 非字节),把它混进来会让
               "binaryType 没设对"这一类判据失去分辨力(实测那正是它的用法)。 */
            opts.events.onDrop?.(`收到未知文本报文 t=${String((w as { t?: unknown }).t)}`);
          }
        } catch (e) {
          /* 当前连接握手 JSON 坏 ⇒ 明确失败；旧 socket 不改本次会话状态。 */
          if (socket === sock) setState('failed', `welcome 解析失败:${(e as Error).message}`);
        }
        return;
      }
      /* ── ★ WS-FND-182:地形帧**先分流** ──
         它也是二进制帧(WS opcode 0x2),但不是差量包:
         ```text
         差量包:首字节 = PROTOCOL_VERSION(3)→ decodePacket
         地形帧:首字节 = TERRAIN_FRAME_TAG(0x54)→ decodeTerrainFrame
         ```
         ⚠️ 判据必须在这里 —— 交给 `store.apply` 的话,一条**形态完好**的地形帧
         会以「协议版本不匹配:84」的形态报出来,而那个原因指向的是**编码器**,
         不是它真的错在哪(本仓反复记的「症状名 ≠ 成因名」)。 */
      if (cls.payload[0] === TERRAIN_FRAME_TAG && ordinaryTerrainWire?.room.socket === sock) {
        const wire = ordinaryTerrainOf(sock);
        if (wire !== null) applyOrdinaryTerrainBinary(wire, cls.payload);
        // Never reinterpret malformed, old-version or pre-receipt traffic on
        // an opted-in connection as a legacy current-world chunk.
        return;
      }
      if (isTerrainFrame(cls.payload)) {
        applyTerrainFrame(sock, cls.payload);
        return;
      }
      /* ── ★ WS-FND-188:NPC 帧**也先分流** ──
         与地形帧同一条理由、同一位置:它也是二进制帧(opcode 0x2),但不是差量包:
         ```text
         差量包:首字节 = PROTOCOL_VERSION(3)          → decodePacket
         地形帧:首字节 = TERRAIN_FRAME_TAG(0x54)       → decodeTerrainFrame
         NPC 帧:首字节 = NPC_FRAME_TAG(0x4e)           → decodeNpcFrame
         ```
         ⚠️ 判据必须在 `store.apply` **之前**:交给它的话,一条**形态完好**的 NPC 帧
         会以「协议版本不匹配:78」的形态报出来,而那个原因指向的是**编码器**,
         不是它真的错在哪(与地形那一处的「症状名 ≠ 成因名」逐字同款)。
         ⚠️ 与地形不同的是:这一条**不抛**(见 `applyNpcFrame`)——
            NPC 表坏一帧(握手帧或 ★ WS-FND-222 的位置更新帧,二者同一个标签)不该把整条连接带走。 */
      if (isNpcFrame(cls.payload)) {
        applyNpcFrame(cls.payload);
        return;
      }
      // Discard an old socket before it can replace players, tick or ACK. Terrain/NPC prewarm is separate.
      if (!isCurrentOpenSocket(sock)) return;
      const room = ordinaryRoomOf(sock);
      // Byte 1 selects the FULL proof check only; store still validates every packet.
      const full = cls.payload[1] === PacketOp.FULL;
      if (room !== null && (full ? hasFullRoomAndPlayer(cls.payload, room) : room.ownFull)) {
        const r = store.apply(cls.payload);
        if (full && r.changed) room.ownFull = true;
        if(room.valleyCrabWelcome){
          if(!nativeValleyCrabMessage){
            room.valleyCrabFull=false;
            room.valleyCrabTick=null;
            opts.events.onOriginalValleyCrabRings?.(null);
          }else {
            if(full&&r.changed)room.valleyCrabFull=true;
            if(r.changed&&room.valleyCrabFull)room.valleyCrabTick=r.tick;
          }
        }
        opts.events.onFrame(r, store);
        return;
      }
      // A welcomed socket owns its wire ACK even while the scene is only a preview.
      const r = store.apply(cls.payload, room === null ? 'prewelcome-view' : 'connection-ack');
      if (room !== null && full && r.changed) room.ownFull = false;
      if(room?.valleyCrabWelcome){
        room.valleyCrabFull=false;
        room.valleyCrabTick=null;
        opts.events.onOriginalValleyCrabRings?.(null);
      }
      opts.events.onFrame(r, store);
    }) as never);

      sock.addEventListener('close', (() => {
        /* ⚠️ 已被 `reconnect()` 换掉的老 socket 也**会**回调 close ——
           不拦它,一次重连就会被记成"又断了一次"(状态改成 closed,
           还多排一个重连定时器,两条连接轮流顶掉对方)。 */
        if (socket !== sock) return;
        const ground = groundPublishedBy(sock);
        /* ★ WS-FND-134(P1):被拒之后的那次 close **必须带上拒因** ——
           修前这里写死 `setState('closed')`,于是上一行的
           `setState('failed','服务端拒绝(...)')` 立刻被覆盖成一句 "closed"
           ⇒ 玩家/自检脚本只能看到"断了、重连",**拒因在状态流里消失**。
           ⚠️ 只在**本次连接**收过 reject 时带(`open` 时清空),否则会把上一轮
           无关的拒因挂到这一次的断开上(那会指错对象)。 */
        /* ★ WS-FND-167:被**超时**判死的那次 close 也必须带上具名原因 ——
           否则"连接超时:…"立刻被覆盖成一句 "closed"(与上面拒因同一种病)。 */
        try {
          if (timedOutSocket === sock && lastTimeout !== null) {
            setState('closed', lastTimeout.text);
            scheduleRetry(sock);
            return;
          }
          setState('closed', lastReject === null ? undefined : describeReject(lastReject));
          scheduleRetry(sock);
        } finally {
          retireLostGround(ground);
        }
      }) as never);
      sock.addEventListener('error', (() => {
        /* 连接层错误:不抛(未连接的会话是正常状态,不是异常)。
           与 close 同一道门:老 socket 的错误不再算本次会话的失败。 */
        if (socket !== sock) return;
        const ground = groundPublishedBy(sock);
        try {
          clearTimeouts();
          /* ★ WS-FND-167:超时已经判死 ⇒ 不许用一句 "socket error" 盖掉具名原因。 */
          if (timedOutSocket === sock) { scheduleRetry(sock); return; }
          setState('failed', 'socket error');
          scheduleRetry(sock);
        } finally {
          retireLostGround(ground);
        }
      }) as never);
    } catch (e) {
      if (socket === owner && state === 'connecting') setState('failed', (e as Error).message);
    }
  }

  /* 首连。此后每一次重连都走同一段 `dial()`(见 `reconnect` / `scheduleRetry`)。 */
  dial();

  return {
    get store() { return store; },
    /* ★ WS-FND-182:地形通道的三个读数(与 `store` / `droppedFrames` 并列,不混用)。 */
    get chunks() { return chunkStore; },
    connectionTerrain,
    get terrainFrames() { return terrainFrames; },
    get lastTerrainError() { return lastTerrainError; },
    /* ★ WS-FND-188:NPC 通道的两个读数(**分开**计 —— 地形分批、NPC 整表;★ WS-FND-222 起主世界的居民走位还会再来更新帧)。 */
    get npcFrames() { return npcFrames; },
    get lastNpcError() { return lastNpcError; },
    /* ★ WS-FND-228:地面物品通道的两个读数。 */
    get groundFrames() { return groundFrames; },
    get lastGroundError() { return lastGroundError; },
    /* ★ WS-FND-231:Boss 站位通道的两个读数。 */
    get bossFrames() { return bossFrames; },
    get lastBossError() { return lastBossError; },
    get npcQuestsFrames() { return npcQuestsFrames; },
    get lastNpcQuestsError() { return lastNpcQuestsError; },
    /* ★ WS-FND-397:新居民头顶标记通道的两个读数(只数好帧)。 */
    get npcStoryFrames() { return npcStoryFrames; },
    get lastNpcStoryError() { return lastNpcStoryError; },
    /* ★ WS-FND-311:主线进度通道的两个读数(只数好帧)。 */
    get mainlineFrames() { return mainlineFrames; },
    get lastMainlineError() { return lastMainlineError; },
    /* ★ WS-FND-254:世界钟点通道的读数(只数好帧)。 */
    get clockFrames() { return clockFrames; },
    get state() { return state; },
    get ordinaryActionViewReady() {
      const room = socket === null ? null : ordinaryRoomOf(socket);
      return room !== null && room.ownFull && room.inventory && !store.authorityStale;
    },
    get npcActionView() {
      const room = socket === null ? null : ordinaryRoomOf(socket);
      const published = publishedNpcAction;
      return room !== null && room.ownFull && !store.authorityStale && published !== null && published.room === room
        ? published.view : null;
    },
    get bossHudActionView() {
      const room = socket === null ? null : ordinaryRoomOf(socket);
      const published = publishedBossHud;
      return room !== null && room.ownFull && !store.authorityStale && connectionTerrain.ready
        && store.state.roomId === room.roomId && published !== null && published.room === room
        ? published.view : null;
    },
    get serverContentClaim() { return serverClaim; },
    /* ★ WS-FND-167:超时与退避的四个读数 —— 界面 / 自检脚本都读它们,不靠看日志。 */
    get retryCount() { return retryCount; },
    get retryDelayMs() { return retryDelayMs; },
    get nextRetryAtMs() { return nextRetryAtMs; },
    get lastTimeout() { return lastTimeout; },
    get droppedFrames() { return droppedFrames; },
    get lastDropReason() { return lastDropReason; },
    /* ★ WS-FND-134(P1):被拒的**证据**。两个读数分开:
       `lastReject` 是"最近一次拒了我什么"(诊断),`rejectedFrames` 是"拒了几次"
       (单调累加 ⇒ "发生过的次数"不会被一次调用伪造)。 */
    get lastReject() { return lastReject; },
    get rejectedFrames() { return rejectedFrames; },
    send(bytes: Uint8Array): boolean {
      if (socket === null || socket.readyState !== 1 /* OPEN */) return false;
      socket.send(encodeClientFrame(bytes, false));
      return true;
    },
    sendMove(intent: MoveIntent): boolean {
      if (socket === null || socket.readyState !== 1 /* OPEN */) return false;
      socket.send(encodeMoveUplink(intent));
      return true;
    },
    sendAttack(intent: AttackIntent): boolean {
      if (socket === null || socket.readyState !== 1 /* OPEN */) return false;
      socket.send(encodeAttackUplink(intent));
      return true;
    },
    sendAction(intent: ActionIntent): boolean {
      if (socket === null || socket.readyState !== 1 /* OPEN */) return false;
      socket.send(encodeActionUplink(intent));
      return true;
    },
    get epoch() { return epoch; },
    /**
     * ★ WS-FND-113:主动重连(见 `SessionHandle.reconnect`)。
     * `dial()` 是**同步**的:调用返回时新 socket 已经在建;而 `epoch` 只在它的
     * `open` 事件里才 +1 —— 那才是"真的连上了"的时刻。
     */
    reconnect(): void {
      clearRetry();
      /* ★ WS-FND-167:主动换连接 ⇒ 老连接的超时定时器一并作废(否则它会在新连接上开火)。 */
      clearTimeouts();
      const old = socket;
      const ground = groundPublishedBy(old);
      /* ⚠️ 先摘引用再关:老 socket 的 `close` 回调据此判"这不是掉线"
         (见 `dial` 里那道 `socket !== sock` 的门)。 */
      try {
        socket = null;
        if (old !== null) { try { old.close(); } catch { /* 已关:幂等 */ } }
        dial();
      } finally {
        retireLostGround(ground);
      }
    },
    close(): void {
      /* 主动关闭 ⇒ 不再自动重连(见 `autoReconnectMs` 的说明)。 */
      closedByCaller = true;
      clearRetry();
      clearTimeouts();
      const cur = socket;
      const ground = groundPublishedBy(cur);
      try {
        socket = null;
        if (cur !== null) { try { cur.close(); } catch { /* 已关:幂等 */ } }
        setState('closed');
      } finally {
        retireLostGround(ground);
      }
    },
  };
}

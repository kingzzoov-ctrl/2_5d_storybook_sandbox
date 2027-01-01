/**
 * 阶段 3 服务端另一半:**零依赖薄 WebSocket 服务端**(task-69)。
 *
 * ## 为什么手写帧协议(不引 `ws`)
 * ```
 * `ws@7.5.13` 是 `@colyseus/ws-transport` 的**传递依赖**。
 * 用它 ⇒ 「一个实现校验自己」:被测的服务端和我验证它的客户端
 * 走的是同一份帧实现 ⇒ 我的断言**证明不了**这道帧解析对不对。
 * ⇒ 故本文件零三方依赖,只用 node:http / node:crypto / node:buffer。
 * ```
 *
 * ## ★★ 本文件的中心:上行/下行的**判据相反**(契约 §12.1)
 * ```
 * 下行(服务端 → 客户端)= **裸协议字节,无 tag**
 *   实测 room.ts 三处出口全部直接返回 `.bytes`:
 *     L642  encodeFull(state, tick).bytes          ← join 时的快照
 *     L1154 step(prev) → encodeDelta(...).bytes 或 Uint8Array(0)  ← 每帧
 *     L1349 snapshotFor(userId) → encodeFull(...).bytes
 *   ⇒ **本服务端绝不给自己下发的内容加 tag。**
 *
 * 上行(客户端 → 服务端)= **[1 字节 tag][payload]**
 *   实测 session.ts L127-133:FRAME_TEXT=0x01 / FRAME_BINARY=0x02
 *   ⇒ **本服务端必须剥掉首字节**再交给 decodePacket。
 * ```
 * ## ★★★ 但分流**不能看 WS opcode**(实测踩到,不是推断)
 * ```
 * 实测:Node 24 内置 WebSocket 把 `Uint8Array` **一律发成 opcode 0x2**,
 *   哪怕它的语义是文本(session.ts:266 传的正是 Uint8Array)。
 * 我第一版把 hello 解析写在 `if (f.op === OP_TEXT)` 里
 *   ⇒ **那个分支永远进不去** ⇒ 握手永不完成
 *   ⇒ 症状:TCP 连上、帧也收到了、**房间却一个人都没有**,且不报错。
 * ⇒ 正确判据:只看**载荷 tag**(与客户端 `decodeClientFrame` 同口径)。
 * ```
 *
 * ## ⚠️ 不剥 tag 会怎样:我按契约 §12.1 复核过 —— **不会静默**
 * ```
 * 契约给的穷举:0/256 个 tag 值静默(全部抛出)
 *   tag=0x02 ⇒ 「协议版本不匹配:2」  ·  tag=0x01 ⇒ 「未知实体种类:0」
 * ⇒ 所以不剥是**一条清晰错误**,不是静默失败。
 * ⇒ 但 WS-13 仍然为它写了负向对照断言:不是因为"可能静默",
 *   而是因为**要证明这条路径真被测到了** —— 一条永远不红的断言等于没写。
 * ```
 *
 * ## ⚠️ 0 字节帧 = 「本 tick 无差量」,**不是坏包**(契约 §12.3)
 * ```
 * room.ts:1154 在 prevSnapshot 为 null 时返回 **空 Uint8Array**。
 * 而空数组交给 decodePacket 会抛(「报文截断:需要 1 字节,剩余 0」)
 * ⇒ 本服务端**跳过**发送 0 字节帧,**不重试、不补发、不当错误**。
 *   (补发会改变协议语义:客户端会把"无差量"当成"有内容")
 * ```
 *
 * ## ★★★ 两个"不报错但全错"的引导期陷阱(都在本文件里修过)
 * ```
 * ① `prevState` 若只在"发出去了"时更新 ⇒ 恒为 null
 *    ⇒ `step(null)` 恒返回空 ⇒ **一个字节都发不出去**、`framesSent` 恒 0
 *    ⇒ 修:**无条件**更新基准(见广播循环里有长注释)
 * ② 断开时若调 `leave()` ⇒ **席位立即删除** ⇒ 30s 宽限期形同不存在
 *    ⇒ 重连变全新加入 ⇒ 玩家**丢掉全部状态**而以为只是重连了一下
 *    ⇒ 修:区分主动退房(收到 0x8)与异常断开,分别 `leave` / `disconnect`
 * ```
 *
 * ## ★★★ userId 必须**跨连接稳定**(契约 §12.2)
 * ```
 * 实测:`input.token` 被读 **0** 次;真判据是 `members.get(input.userId)`
 * ★ 又实测:**客户端 hello 里没有 userId**(session.ts:260-264)
 *   ⇒ 稳定的 id 只能由**握手 URL 的 query** 携带(?userId=xxx)
 * ⇒ 本服务端**不随机生成 id**:URL 优先,退回连接序(带 `c` 前缀)
 *   并在日志里把"拿不到稳定 id"**显式说出来** —— 不许把
 *   "没有重连能力"伪装成"有"。
 * ```
 *
 * ## 职责边界(不做什么)
 * ```
 * · 不做内容协商的**服务端半**(`contentClaim` 服务端还不读 ⇒ 契约 §12.5)
 *   ⇒ 只透传,不据此拒绝(客户端阶段 3 也无从自核)
 * · 不管重连的**语义**(30s 宽限期在 room.ts)⇒ 本文件只保证"id 稳定"
 * · 不主动 ping —— 契约 §13 已如实记为未覆盖项
 * · **不 import world_sim.ts**:推进是 room.step() 的事(task-59 已接),
 *   本文件只调 step() 并广播它的返回值
 * ```
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import type { Socket } from 'node:net';
import { isOriginalOrdinaryPlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
/* ★ 2026-11-14(task-85 分片 2):上行二进制**真解析**。
 *
 * ## 为什么**必须** import 而不是在这里自己写一份
 *
 * 本仓 WS-13 §5 的标题就是「★★ CR-20:**不造第二份口径**」。
 * 若我在运输层里手写一个解包器,那就是**第二份协议实现** ——
 * 两份必须永远一致,而它们会漂移(这正是 CR-20 要防的形态)。
 * ⇒ 用 `shared/net/delta.ts` 的 `decodePacket`:协议**只有一份实现**。
 *
 * ## ⚠️ 这与 L721 那条「刻意不 import delta.ts」的关系(必须先说清)
 *
 * L721 说的是 **`PROTOCOL_VERSION` 那个常量**:它在本文件里**仍然**是本地的。
 * 理由没变:常量重复的代价是"两个数要一致",而这一点由 WS-13 §6-1 的
 * `welcome.protocolVersion` 断言**钉住**;而**解析器**不能重复 ——
 * 它的代价是"两份实现要永远等价",没有断言能钉住那个(见上)。
 * ⇒ 常量可复制(有钉)、**逻辑不可复制**(无钉)。这不是自相矛盾,是判据不同。 */
import {
  MAX_ACKED_SEQ,
  ackSlotValue,
  decodePacket,
  isValidAckedSeq,
  type DecodedPacket,
} from '../../../shared/net/delta.ts';
/* ★ 第十二轮:**默认帧长从单一事实源派生**(`TICK_MS = 1000 / TICK_HZ`,
 * 唯一声明处 = `shared/types/physics.ts`)。
 *
 * 理由:`startWsServer` 的 `frameMs` 缺省值曾是写死的 50ms(20Hz)。tick 改 32Hz
 * 之后那一行没跟着走 ⇒ **不传 `frameMs` 的调用方会被以 20Hz 驱动**广播循环,
 * 而 `room.step()` 的一拍在语义上是 32Hz ⇒ 世界推进与世界广播不同频,
 * 且不报错、判据不红(本仓反复点名的「改一处必须改两处」形态)。
 * ⚠️ 只改缺省分支:显式传 `frameMs` 的调用方(play.ts / soak.ts / 各判据)行为不变。
 */
import { TICK_MS } from '../../../shared/types/physics.ts';
import { ORIGINAL_VALLEY_CRAB_PINCH,type OriginalValleyCrabRings }
  from '../../../shared/content/ordinary_valley_crab_pinch.ts';
import { readStorefrontRequest, type StorefrontRequest } from '../systems/depot.ts';
import { ORIGINAL_TOWN_OWN_STORAGE,readOriginalTownOwnStorageRequest,readOriginalTownOwnStorageReply } from '../../../shared/types/r2_original_town_own_storage.ts';
import { originalTownStorageWelcomeOf,originalTownStorageVerifiedActorOf,provesOriginalTownStorageInventory,
  takeOriginalTownStorageInventory } from './original_town_storage_transport.ts';
import { CHUNK_TILES_BYTES, decodeTerrainFrames, encodeTerrainFrame, encodeTerrainFrames, terrainChunkKey, type TerrainChunkInput } from '../../../shared/net/terrain.ts';
import {
  ORDINARY_TERRAIN_GENERATION, ORDINARY_TERRAIN_MAX_CHUNKS_PER_FRAME,
  encodeOrdinaryTerrainFrame, makeOrdinaryTerrainManifest, ordinaryTerrainHasChunk,
  type OrdinaryTerrainComplete, type OrdinaryTerrainManifest, type OrdinaryTerrainUnavailable,
} from '../../../shared/net/terrain_generation.ts';
import { readNativeOrdinaryTerrainGeneration, type NativeOrdinaryTerrainGeneration } from './native_world_port.ts';

/* ═══════════════════════════ 1. 帧编解码 ═══════════════════════════ */

/** WebSocket 帧 opcode(RFC 6455 §5.2)。 */
export const OP_CONT = 0x0;
export const OP_TEXT = 0x1;
export const OP_BINARY = 0x2;
export const OP_CLOSE = 0x8;
export const OP_PING = 0x9;
export const OP_PONG = 0xa;

/* ═══════════ ★★★ WS-FND-132(P1):WS 层的**帧大小上界** ═══════════
 *
 * ## 修前的洞(第八轮实测)
 * ```ts
 * // parseFrame 里**只有**「数据够不够」这一条判据:
 * if (buf.byteLength < off + len) return null;   // ← 对端不补满 ⇒ 恒 null
 * ```
 * 对端只要在长度域里宣告 `len = 2^40`(它是 `Number.isSafeInteger` 认可的值),
 * 然后**一个字节都不补**:
 * ```text
 * · parseFrame **恒返回 null** ⇒ 调用方的 `for(;;)` 立刻 break;
 * · conn.buf **永不消费** ⇒ 每个 data 事件都为它做一次「整份旧缓冲 + 新块」
 *   的 Uint8Array 重拷 ⇒ **O(n^2)**;
 * · 内存与 CPU **都没有上界**,而**没有任何东西会红**
 *   —— `shared/net/delta.ts` 的三道(MAX_STR_BYTES / need() / 计数越界)
 *   全在**载荷层**,而这里连一个载荷字节都还没解出来。
 * ```
 * 控制帧同病:§5.5 要求 ≤ 125 字节,修前**一条判据都没有**。
 *
 * ## 口径:**在读到长度域的那一刻**判上界,不等"补满"
 * ```text
 * 非控制帧  len > MAX_FRAME_BYTES          ⇒ FrameTooBigError ⇒ 关连接 + 记账
 * 控制帧    len > MAX_CONTROL_FRAME_BYTES  ⇒ 同上(§5.5 的 125)
 * 残帧缓冲  isBufOverflow(conn.buf.length) ⇒ 关连接 + 记账
 * ```
 * ★ 为什么必须"读到就判"、而不是"等数据够了再判":后者**不可能成立** ——
 *   攻击者的全部手法就是**永远不够**。上界晚一步,它就形同不存在。
 *   判据:`tests/WS-FND-132-protocol-bounds.test.ts` 的 FND132-1..4。
 */
/** 单帧**载荷**上界(字节)。1 MiB 远高于任何真实报文(稳态帧 ~40B;
 *  `tests/WS-13` 那条 70000 字节的压测大帧也过得了)。 */
export const MAX_FRAME_BYTES = 1024 * 1024;
/** 控制帧载荷上界:RFC 6455 §5.5 —— 控制帧 ≤ 125 字节且**不可分片**。 */
export const MAX_CONTROL_FRAME_BYTES = 125;
/** 单帧头的最大字节数:2B 基础头 + 8B 扩展长度 + 4B 掩码键 = 14。 */
export const MAX_FRAME_HEADER_BYTES = 14;
/**
 * 单连接**残帧缓冲**上界 = 一个尚未补满的帧的理论最大值(头 + 上界长度的载荷)。
 *
 * ⚠️ 如实记:在 `parseFrame` 的上界正确的前提下,这条门**构造不出来**
 *   (不完整的帧必然 `已收 < 14 + MAX_FRAME_BYTES`:要么帧完成被消费,
 *    要么宣告的长度本身就超界并当场抛)。
 *   ⇒ 它是**两个机制共同的断言**,不是"第二道防线"。
 *   故它只做两件事:(1) 帧上界万一被改坏时**当场出声**;
 *   (2) 把"`conn.buf` 有上界"写成一个**可断言**的量(`isBufOverflow`)——
 *      否则这件事只有"读代码"一条判据。
 */
export const MAX_CONN_BUF_BYTES = MAX_FRAME_HEADER_BYTES + MAX_FRAME_BYTES;

/* ═══════ ★ WS-FND-161:连接侧四项(待握手 / 写背压 / 席位)的上界与阈值 ═══════
 *
 * ## 修前的实测形态(每个常量对应其中一条)
 * ```text
 * 1 `conns.add(conn)` 只认「升级成功」,**没有任何上界**:一条 TCP 连上来、
 *   做完 Upgrade 就沉默 ⇒ 它占一个 Set 槽 + 一个 socket,**永不超时**。
 *   攻击成本 = 一个 TCP 连接(不需要任何协议知识)⇒ 内存/句柄无上界。
 * 2 `c.socket.write(bytes)` 的**返回值被丢弃** ⇒ 慢客户端没有背压信号:
 *   帧照旧进 Node 的发送队列,而「发不出去」这件事在服务端**不可观测**,
 *   直到内存或延迟把它暴露出来(那时已经晚了)。
 * 3 广播只看 `c.helloDone && !c.closed`:席位被房间收走(`kick` ⇒ `leave`)
 *   的连接**仍在广播集里** ⇒ 被踢者继续收全房 delta。
 * 4 于是「广播集」既无成员判据(3)也无上界(1/2)⇒ 有界性只能靠人手推。
 * ```
 */
/**
 * **已升级但还没 hello** 的连接数上界。
 *
 * 为什么在**升级之前**判:101 一发出,对方就已经占到 socket 与 Set 槽;
 * 事后再关,也要先把它收下(见 `HELLO_TIMEOUT_MS` 那条路径的补刀)。
 * ⇒ 两道,**互不替代**:入口闸(这个常量)+ 时间闸(`HELLO_TIMEOUT_MS`)。
 * 64 的依据:真实客户端从 Upgrade 到 hello 是**同一批事件**里的一帧
 * (客户端 `session.ts` 连上即发),64 个并发握手留了足够余量,
 * 而"永远不会 hello"的连接最多只占 64 个槽。
 */
export const MAX_PENDING_HELLO_CONNS = 64;
/**
 * 升级之后必须在这个毫秒数内完成 hello,否则**断开**(并计数 + 日志)。
 *
 * 10s 的依据:真实握手是"立刻"(远慢于此的任何值都是在放行占位),
 * 而它比「永不回收」好无穷倍 —— 后者正是修前的形态。
 */
export const HELLO_TIMEOUT_MS = 10_000;
/**
 * 单连接**连续**「`socket.write` 返回 false」多少次之后断开。
 *
 * ## 为什么策略是「断开」而不是「丢弃最旧」
 * ```text
 * 下行是**差量**编码(delta 相对 `prevState`,见广播循环)⇒ 丢一帧不是
 *   "客户端少看一眼",而是让它**此后每一帧都对不上**(差量链断了)
 *   ⇒ 静默丢帧比断连更坏(它把"卡住"变成"错位",且都不出声)。
 * ⇒ 明确策略:背压持续到阈值 ⇒ 断开该连接(1011)+ 计数 + 日志。
 *   断开之前**不阻塞**(绝不 await 写)、也**不偷偷丢**(`writeBackpressure`
 *   就是"发不出去"这件事的读数)。
 * ```
 * 10 帧 ≈ 312.5ms(32Hz)的持续积压:足够排除一次 TCP 抖动,
 * 又远小于玩家能察觉的"卡住"。
 */
export const BACKPRESSURE_DISCONNECT_STRIKES = 10;

/* ═══════════ ★ WS-FND-182:地形下行的两条**节流**门 ═══════════
 *
 * ## 为什么必须节流(而不是「块变了就发」)
 * 块字节是 1032 字节/块,一份 192×192 的世界 = 144 块 = **148 KB**。
 * ```text
 * 不做时间门:32Hz 循环里每次都问一遍 ⇒ 一次搬砖/流体的连续写入
 *             会在 1 秒内被问 32 次(每次都要读一遍世界块清单)
 * 不做批量门:进场那一刻 148 KB **一次性**写进 socket ⇒ Node 的发送队列瞬间满,
 *             socket.write 连续返回 false ⇒ 刚握手的人被
 *             BACKPRESSURE_DISCONNECT_STRIKES 判成"慢客户端"**踢掉**
 * ```
 * ⇒ 两条门各管一件事:
 * ```text
 * TERRAIN_RESEND_MIN_INTERVAL_MS  多久**问一次**(问一次才读世界、才算 diff)
 * TERRAIN_FRAMES_PER_WINDOW       一轮最多**发几帧**(帧内自带 ≤ 8 块,见 terrain.ts)
 * ```
 * ⚠️ 两条门都只影响**何时发**,不影响**发什么**:没发出去的帧进连接的待发队列
 * (`WsConn.terrainPending`),下一轮继续,不丢区块。没有新改动时排队帧原样发出;有新改动时
 * `promoteTerrainFrames` 剔掉队列里同一块的旧版本,并重编受影响的帧(WS-FND-847),
 * 否则后到的旧块会盖掉新方块。
 */
/**
 * 地形重新计算(diff + 编码)的最小间隔(毫秒)。
 *
 * 200ms = 5Hz:远比 32Hz 广播循环稀疏(节流的目的),又远快于玩家能察觉的
 * 「盖了墙没反应」的阈值。它与 `frameMs` **无比例关系**:改 tick 率不该改变
 * 这条门(它管的是地形这条低频通道,不是帧率)。
 */
export const TERRAIN_RESEND_MIN_INTERVAL_MS = 200;
/**
 * 一条连接在**一轮**里最多发几帧地形。
 *
 * 2 帧 × 8 块 × 1032 字节 ≈ 16.5 KB/轮 ⇒ 5Hz 下约 82 KB/s 的**上限**,
 * 而稳态下(没有块变)是 0 字节。这个数刻意小:地形是"低频大块"通道,
 * 慢一点只影响新盖的墙几毫秒后出现,而突发会把连接打挂(见上面那段)。
 */
export const TERRAIN_FRAMES_PER_WINDOW = 2;
/**
 * 握手成功时**立刻**发几帧(其余进待发队列,按轮次继续)。
 *
 * 为什么不在 join 时就一次发完:`snapshotFor` 之后紧跟 148 KB 的突发
 * 与"慢客户端"在传输层**同形**(都是 `socket.write` 返回 false)——
 * 而处置是断开。4 帧 ≈ 33 KB 是"立刻有地形可画"与"不打满队列"的折中。
 */
export const TERRAIN_JOIN_BURST_FRAMES = 4;

/** 因为“刚改过”而插到前面的帧;其余排队帧是进场整图的欠账。 */
const promotedTerrainFrames = new WeakSet<Uint8Array>();

/**
 * 刚改过的区块排到进场整图欠账的前面(WS-FND-847)。
 *
 * 客户端套用区块时不比版本号 ⇒ 排队帧里的旧版本必须剔掉,否则后到的旧块会盖掉新方块。
 * 每个发送窗口至少留一帧给整图欠账:插队帧连续占满窗口时,进场地图也能发完。
 */
export function promoteTerrainFrames(
  fresh: readonly Uint8Array[], pending: readonly Uint8Array[], perWindow: number,
): Uint8Array[] {
  const freshChunks = decodeTerrainFrames(fresh);
  const changed = new Set(freshChunks.map((t) => terrainChunkKey(t.cx, t.cy)));
  /* 插队区按区块排队:同一块又改了 ⇒ 换成新内容、**位置不动**(Map 覆盖同键保留原次序)。
     若挪到队尾,每轮都在改、又超出窗口容量的那些块会一直轮不到(基线已推进,不会重算)。 */
  const urgent = new Map<string, (typeof freshChunks)[number]>();
  const owed: Uint8Array[] = [];
  for (const frame of pending) {
    const chunks = decodeTerrainFrames([frame]);
    if (promotedTerrainFrames.has(frame)) {
      for (const t of chunks) urgent.set(terrainChunkKey(t.cx, t.cy), t);
      continue;
    }
    const keep = chunks.filter((t) => !changed.has(terrainChunkKey(t.cx, t.cy)));
    if (keep.length === chunks.length) owed.push(frame);
    else if (keep.length > 0) owed.push(...encodeTerrainFrames(keep));
  }
  for (const t of freshChunks) urgent.set(terrainChunkKey(t.cx, t.cy), t);
  const queue = encodeTerrainFrames([...urgent.values()]);
  for (const f of queue) promotedTerrainFrames.add(f);
  if (owed.length > 0) {
    const at = perWindow > 1 ? Math.min(queue.length, perWindow - 1) : queue.length;
    queue.splice(at, 0, owed[0]!);
    queue.push(...owed.slice(1));
  }
  return queue;
}

/**
 * 帧超界**专用**错误类 —— 运输层据此回 **1009**(message too big),
 * 而不是把超界与协议错一律回 1002。
 *
 * 为什么单独一个类:调用方要按**类别**分流。若用文案判据
 * (`message.includes('超界')`),一次文案修订就会让它**静默退化**成 1002
 * (本仓反复记的形态:判据盯在会变的字串上)。
 */
export class FrameTooBigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FrameTooBigError';
  }
}

/**
 * 残帧缓冲是否越界(纯判据)。
 *
 * 为什么抽成函数而不是写成内联条件:它**不可能**从网络侧构造出来
 * (见 `MAX_CONN_BUF_BYTES`),所以只有抽出来才**断得了** —— 否则这条门
 * 就只剩"读代码"一条判据,而那正是本仓不要的东西。
 */
export function isBufOverflow(bufBytes: number): boolean {
  return bufBytes > MAX_CONN_BUF_BYTES;
}

/** 握手用的魔法串(RFC 6455 §1.3)—— 固定值,不是可配置项。 */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** `Sec-WebSocket-Accept` = base64(sha1(key + GUID))。 */
export function acceptKey(secWebSocketKey: string): string {
  return createHash('sha1').update(secWebSocketKey + WS_GUID).digest('base64');
}

/**
 * 生成一帧(服务端 → 客户端)。
 *
 * ## ★ 服务端**绝不掩码**(RFC 6455 §5.3)
 * ```
 * 掩码位(MASK,0x80)恒为 0。客户端收到带掩码的帧**必须**断开连接。
 * ```
 * ## 长度三形态(§5.2)—— 这就是 WS-13 的边界测试对象
 * ```
 * len ≤ 125         ⇒ 1 字节长度
 * 126 ≤ len ≤ 65535 ⇒ 126 + 2 字节大端
 * len ≥ 65536       ⇒ 127 + 8 字节大端
 * ⇒ 边界值 125 / 126 / 65535 / 65536 是**编码边界**,不是"大帧/小帧"
 * ```
 */
export function encodeFrame(op: number, payload: Uint8Array): Uint8Array {
  const len = payload.byteLength;
  let headerLen: number;
  if (len <= 125) headerLen = 2;
  else if (len <= 65535) headerLen = 4;
  else headerLen = 10;

  const out = new Uint8Array(headerLen + len);
  out[0] = 0x80 | op;              /* FIN=1 + opcode */
  if (len <= 125) {
    out[1] = len;
  } else if (len <= 65535) {
    out[1] = 126;
    out[2] = (len >>> 8) & 0xff;
    out[3] = len & 0xff;
  } else {
    out[1] = 127;
    /* ⚠️ 8 字节大端必须**分段写**:JS 的位运算只到 32 位,
       不能写 `len >>> 32`(那是 `>>> 0`,会得到低位)。 */
    const hi = Math.floor(len / 0x100000000);
    const lo = len >>> 0;
    out[2] = (hi >>> 24) & 0xff;
    out[3] = (hi >>> 16) & 0xff;
    out[4] = (hi >>> 8) & 0xff;
    out[5] = hi & 0xff;
    out[6] = (lo >>> 24) & 0xff;
    out[7] = (lo >>> 16) & 0xff;
    out[8] = (lo >>> 8) & 0xff;
    out[9] = lo & 0xff;
  }
  out.set(payload, headerLen);
  return out;
}

/** 解析后的单帧。 */
export type ParsedFrame = {
  op: number;
  fin: boolean;
  payload: Uint8Array;
  /** 本帧在缓冲区里占用的总字节数(含头),供调用方推进游标。 */
  consumed: number;
};

/**
 * 从缓冲区**头部**尝试解析一帧;不足一帧时返回 `null`。
 *
 * ## 为什么允许 `null` 而不是抛
 * ```
 * WS 是字节流 ⇒ 一次 `data` 事件可能带来**半个帧**(TCP 不保证边界),
 * 也可能带来**两个帧**。⇒ 解析器必须"能吃多少吃多少"。
 * ⇒ 返回 consumed 让调用方推进游标;**绝不假设一 data 一帧**。
 * ```
 * ## ★ 客户端 → 服务端的帧**必须带掩码**(§5.3)
 * ```
 * 实测内置 WebSocket 客户端确实掩码。本解析器**要求**掩码位为 1 ——
 * 若为 0 说明对端不是合规 WS 客户端(或字节流错位)⇒ 显式抛错,
 * **不静默按无掩码读**(那会把帧头当载荷,产出看似合理实则垃圾的数据)。
 * ```
 */
export function parseFrame(buf: Uint8Array): ParsedFrame | null {
  if (buf.byteLength < 2) return null;
  const b0 = buf[0]!;
  const b1 = buf[1]!;
  const fin = (b0 & 0x80) !== 0;
  const op = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;
  let off = 2;

  if (len === 126) {
    if (buf.byteLength < off + 2) return null;
    len = (buf[off]! << 8) | buf[off + 1]!;
    off += 2;
  } else if (len === 127) {
    if (buf.byteLength < off + 8) return null;
    /* ⚠️ 分段读:JS 位运算 32 位,不能一次读 8 字节 */
    const hi = (buf[off]! * 0x1000000) + (buf[off + 1]! << 16)
      + (buf[off + 2]! << 8) + buf[off + 3]!;
    const lo = ((buf[off + 4]! << 24) | (buf[off + 5]! << 16)
      | (buf[off + 6]! << 8) | buf[off + 7]!) >>> 0;
    len = hi * 0x100000000 + lo;
    off += 8;
    if (!Number.isSafeInteger(len)) throw new Error(`帧长超安全整数:${len}`);
  }

  /* ★★★ WS-FND-132(P1):上界**在这里**判 —— 长度域刚解析完,不等到"补满"。
     放在 `masked` 检查之前是有意的:一个宣告了 2^40 的帧连掩码键都还没发到,
     此时唯一正确的动作就是**当场断掉**它(理由见文件里 MAX_FRAME_BYTES 块)。 */
  if ((op & 0x08) !== 0) {
    if (len > MAX_CONTROL_FRAME_BYTES) {
      throw new FrameTooBigError(
        `控制帧载荷超界:${len} > ${MAX_CONTROL_FRAME_BYTES}(RFC 6455 §5.5:控制帧 ≤ 125 字节)`,
      );
    }
  } else if (len > MAX_FRAME_BYTES) {
    throw new FrameTooBigError(
      `帧载荷超界:${len} > ${MAX_FRAME_BYTES}(MAX_FRAME_BYTES)`,
    );
  }

  if (!masked) {
    throw new Error('客户端帧未掩码(RFC 6455 §5.3 要求客户端必须掩码)');
  }
  if (buf.byteLength < off + 4) return null;
  const mask = [buf[off]!, buf[off + 1]!, buf[off + 2]!, buf[off + 3]!];
  off += 4;

  if (buf.byteLength < off + len) return null;
  const payload = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) payload[i] = buf[off + i]! ^ mask[i & 3]!;

  return { op, fin, payload, consumed: off + len };
}

/** close 帧的载荷:2 字节大端状态码 + 可选原因。 */
export function encodeClose(code = 1000, reason = ''): Uint8Array {
  const r = new TextEncoder().encode(reason);
  const out = new Uint8Array(2 + r.byteLength);
  out[0] = (code >>> 8) & 0xff;
  out[1] = code & 0xff;
  out.set(r, 2);
  return encodeFrame(OP_CLOSE, out);
}

/** 上行的**语义分流**结果 —— 由**载荷 tag** 决定,不由 WS opcode 决定。 */
export type UplinkKind =
  | { kind: 'text'; payload: Uint8Array }
  | { kind: 'binary'; payload: Uint8Array }
  | { kind: 'empty' };

/**
 * ★★★ 上行的**唯一**分流依据:载荷首字节的 tag。
 *
 * ## 为什么**不能**用 WS opcode(实测踩过)
 * ```
 * 客户端 `session.ts:266` 是:
 *   socket.send(encodeClientFrame(json, /*isText=*\/ true));
 *   ⇒ 传的是 **Uint8Array**(不是 string)
 * ⇒ 而 **Node 24 内置 WebSocket 把 `Uint8Array` 一律发成
 *    opcode **0x2(二进制)** 帧** —— 哪怕语义是文本!
 *   实测日志:`[srv] 上行 tag=0x1 payload=53B` ← 它落进了 OP_BINARY 分支
 * ⇒ ⇒ 我第一版把 hello 的解析写在 `if (f.op === OP_TEXT)` 里
 *    ⇒ **永远进不去** ⇒ 握手永不完成(welcome 收不到、members 为空)
 *    ⇒ 症状:TCP 连上、帧也收到了、房间却一个人都没有。
 * ```
 * ## ⇒ 正确判据:tag(与客户端 `decodeClientFrame` 同一口径)
 * ```
 * payload[0] === 0x01 ⇒ 文本(握手 JSON)
 * payload[0] === 0x02 ⇒ 二进制(协议包)
 * 其余/为空          ⇒ 交给内容特征(`{` 开头算文本)兜底
 * ```
 * ## ⚠️ 这与**下行**的处理不对称,而且是**必然**不对称
 * ```
 * 下行:客户端 `classifyDownlink` **不能**信 tag ——
 *   因为服务端下行是**裸包**(不带 tag),首字节是 `PROTOCOL_VERSION`
 *   (它**会随版本变**,当前 = 3;而 0x01/0x02 是**帧 tag** 的保留值)
 *   ⇒ 只能靠内容特征(`{`)判文本。
 * 上行:服务端**能且必须**信 tag ——
 *   因为上行**一定**带 tag(`encodeClientFrame` 无条件加),
 *   而 opcode 不可靠(内置客户端对 Uint8Array 一律发二进制)。
 * ⇒ 两个方向判据不同,**不是不一致,是各自的约束不同**。
 * ```
 */
export function classifyUplink(payload: Uint8Array): UplinkKind {
  if (payload.byteLength === 0) return { kind: 'empty' };
  const tag = payload[0]!;
  const body = payload.subarray(1);
  if (tag === 0x01) return { kind: 'text', payload: body };
  if (tag === 0x02) return { kind: 'binary', payload: body };
  /* 无 tag:按内容特征兜底(裸 JSON 或裸协议包) */
  if (tag === 0x7b) return { kind: 'text', payload };
  return { kind: 'binary', payload };
}

/* ═══════════════════════════ 2. 连接与会话 ═══════════════════════════ */

/** 一条已升级的 WS 连接。 */
export type WsConn = {
  /** 仅首次成功入席时设置。连接被撤权也不允许换人或再次入席。 */
  userId: string | null;
  socket: Socket;
  /** 收帧游标(跨 `data` 事件保留残帧)。 */
  buf: Uint8Array;
  closed: boolean;
  /** 成功入席过。保留作单次绑定标记，不代表该连接仍有当前席位。 */
  helloDone: boolean;
  /**
   * 收到过 close 帧(0x8)⇒ 视为**主动退房**。
   *
   * ★ 这一个标志决定断开时用 `leave` 还是 `disconnect`
   *   (详见 socket close 处理处的长注释:错了会让重连**永久失效**)。
   */
  closeFrameSeen: boolean;
  /** hello 里客户端声明的 userId(供重连稳定用)。 */
  declaredUserId: string | null;
  /**
   * ★★ 握手 URL 里 `?userId=` 的值 —— **实测:这是唯一能拿到稳定 id 的地方**。
   *
   * ```
   * 实测 client/src/net/session.ts:260-264,客户端发的 hello 是:
   *   { t:'hello', protocolVersion, contentClaim:null }
   *   ⇒ **没有 userId 字段**!
   * ⇒ 我原本假设能从 hello 里取 ⇒ 那条路**不存在**。
   * ⇒ 于是"稳定的 userId"必须由**连接地址**携带(?userId=xxx)。
   * ⚠️ 这不是实现细节,是**契约级**的事实:
   *   地址携带 ⇒ 客户端**能**在重连时给同一个 id ⇒ 重连可行;
   *   服务端自己派生 ⇒ 服务端**无法**判断两条连接是同一个人
   *     ⇒ 那时"重连"在裸 WS 层**做不到**,只能退化成"新加入"。
   * ⇒ 本服务端两者都支持:URL 优先,没有则退回连接序(带 `c` 前缀),
   *   并在日志里把这两种情况**区分开** —— 不许把"拿不到稳定 id"
   *   伪装成"拿到了"。
   * ```
   */
  urlUserId: string | null;
  /**
   * ★★ 握手 URL 里 `?token=` 的**加入凭证**(审计 P0-1)。
   *
   * Upgrade 时捕获的凭证，用于首次入场。若首握显式携带凭证，沿用原有优先级，
   * 仍由房间校验。成功后不再受理本连接的 hello。
   */
  urlToken: string | null;
  /**
   * ★ D-14(owner 2026-11-17 裁决,方案 A):本连接**已应用成功的最高命令序号**
   * (`-1` = 还没收到 `seq`)。
   *
   * ## 为什么必须**在连接上**(而不是一个闭包级全局)
   * ```
   * 旧写法:let lastAckedSeq(闭包级全局),onMove 推它
   *   ⇒ 多连接下 ack 互相冒充:alice 的 seq=7 会被当成 bob 的 ack
   *   ⇒ bob 的客户端会把 bob 根本没被处理的命令剪掉,且**不报错**
   * ⇒ 现在:每条连接各记各的,推进只由**本连接自己的输入**触发。
   * ```
   *
   * ## 它去哪儿了
   * 下行帧包头 byte6..9(小端 u32,编码 = `ackedSeq + 1`,见
   * `shared/net/delta.ts` 的包头注释)。广播是「`room.step()` 一次算、
   * 一份字节发给所有人」⇒ 运输层必须**逐连接重写那 4 字节**
   * (见广播循环里的 `withAckedSeq`)。读取口:`lastAckedSeqFor(userId)`。
   */
  ackedSeq: number;
  /**
   * 本连接尚未被撤出广播集。只有首次成功入席能置 true；
   * 最终权限仍须核对当前连接对象与房间在席状态。
   */
  inRoom: boolean;
  /**
   * ★ WS-FND-161(P1-2):**连续**「`socket.write` 返回 false」的次数(一次 true 归零)。
   *
   * `write` 的返回值是 Node 唯一的「对端读得慢」信号;修前它被丢弃 ⇒
   * 慢客户端在服务端**不可观测**。到达 `BACKPRESSURE_DISCONNECT_STRIKES`
   * ⇒ 断开(理由见那个常量:「丢帧比断连更坏」)。
   */
  writeStalls: number;
  /**
   * ★ WS-FND-182:**本连接已知的块版本基线**(key = `"cx,cy"`,值 = 块版本号)。
   *
   * ## 为什么在连接上(而不是房间级再存一份)
   * 每条连接进场的时刻不同 ⇒ 基线也不同。房间那侧只回答"世界上现在是什么版本",
   * 差集必须在**每连接**这一层算(`terrainDeltaFor(known)`)。
   * 握手时清空(`{}`)= 全量重发,那正是重连该有的语义。
   */
  terrainKnown: Record<string, number>;
  /** 上次下发的背包指纹(内容没变就不重发);握手时为空串 ⇒ 首次必发。 */
  inventorySig: string;
  /** ★ WS-FND-227:上次下发的地面物品指纹;握手时是 `'[]'`(客户端起手就是「地上没东西」)⇒ 空表不广播,有东西才发。 */
  groundSig: string;
  /** ★ WS-FND-230:上次下发的 Boss 站位指纹;握手时是 `'[]'`(客户端起手就是「没有 Boss」)⇒ 空表不广播,有 Boss 才发。 */
  bossSig: string;
  /** ★ WS-FND-284:上次下发的居民差事进度指纹;握手时是空串(不是 `'{}'`)⇒ 首帧必发,哪怕是空表 —— 客户端靠第一帧从「帧未到(保持现状)」切到「按进度亮」。 */
  npcQuestsSig: string;
  /** ★ WS-FND-311(G27):上次下发的主线进度指纹;握手时是空串 ⇒ 首帧必发(第 1 步的新玩家也发),之后只在内容变了才发。 */
  mainlineSig: string;
  /** ★ WS-FND-392(L6 / G48):上次下发的「新居民故事标记」指纹(整个 `s` 的 JSON,a / d / n 全进指纹);握手时是空串 ⇒ 表非空的世界首帧必发,哪怕三组全空(客户端靠它把断线前的旧标记整表清掉)。 */
  npcStorySig: string;
  /** 最近一次发给这个连接的 NPC 帧(字节);更新帧只在内容变了才发(WS-FND-222)。 */
  npcSeen: Uint8Array | null;
  /**
   * ★ WS-FND-182:**待发的地形帧队列**(本轮没发完的)。
   *
   * 为什么要有队列:一轮最多发 `TERRAIN_FRAMES_PER_WINDOW` 帧(见那条常量),
   * 而进场时可能有 18 帧待发。⇒ 队列保证"发得慢"不会变成"发丢了":
   * 基线在**编码时**就已经推进(帧已确定),队列只是把它们按轮次排出去。
   * ⚠️ 队列**不需要**单独的上界:排着的区块按坐标不重复(插队时旧版本剔掉),
   *   总数不超过世界块数,而那个数由世界尺寸决定。进场整图 192×192 ⇒ 18 帧;
   *   插队后有不满的帧,帧数可以比这多,也只是多排几轮。
   */
  terrainPending: Uint8Array[];
};

type WsOrdinaryTerrainStream = {
  manifest: OrdinaryTerrainManifest;
  known: Map<string, { identity: object; version: number }>;
  owed: Map<string, TerrainChunkInput>;
  urgent: Map<string, TerrainChunkInput>;
  coverage: Set<string>;
  complete: boolean;
};
type WsOrdinaryTerrainSeat = {
  userId: string;
  seatUse: symbol;
  negotiated: boolean;
  seq: number;
  stream: number;
  ready: WsOrdinaryTerrainStream | null;
  retiredGeneration: string | null;
  retirementPending: OrdinaryTerrainUnavailable['reason'] | null;
  unavailable: boolean;
  rootCurrent: (() => boolean) | null;
  legacyRawRoot: boolean;
};
type ScopedLegacyTerrain = {
  current: () => boolean;
  delta: (known: Record<string, number>) => { frames: Uint8Array[]; versions: Record<string, number> } | null;
};

/**
 * 从 `req.url`(如 `/ws?userId=alice&token=...`)取任意 query 参数;没有/空值 ⇒ `null`。
 *
 * ⚠️ 空值必须归 `null`(而不是 `''`):两个调用方(`readUserIdFromUrl` /
 * `readTokenFromUrl`)都要把"参数在、值为空"当成**没给** —— 否则空 token 会
 * 被当成"给了 token"送去验签,而报出来的原因会是"签名不符"而不是"缺少 token",
 * 负对照就指认错了对象。WS-13 §10 对 `readUserIdFromUrl` 已有这条断言。
 */
export function readQueryParam(url: string | undefined, name: string): string | null {
  if (url === undefined) return null;
  const q = url.indexOf('?');
  if (q < 0) return null;
  const params = new URLSearchParams(url.slice(q + 1));
  const v = params.get(name);
  return v !== null && v.length > 0 ? v : null;
}

/** 从 `req.url` 取 userId;没有则 null。(行为与重构前逐字一致,WS-13 §10 钉着它。) */
export function readUserIdFromUrl(url: string | undefined): string | null {
  return readQueryParam(url, 'userId');
}

/**
 * 从 `req.url` 取**加入凭证**;没有则 null。
 *
 * ## 为什么凭证走 query,而不是塞进 hello JSON
 * ``` 1 客户端的 `HelloFrame` 只有 { t, protocolVersion, contentClaim, passwordHash?, asGuest? },
 *    而 WS-13 §5b-1 会**逐字段双向比对**两端接口 —— 服务端镜像里多一个 `token`
 *    就会红(它的判据没错:一个客户端从不发的字段,只会让下一个人以为"已经有这条路了")。
 *  2 凭证在**连接建立**时就该到位:Upgrade 之后立刻能判,不必等上行帧;
 *    而握手 URL 本来就是客户端可控的传输细节,不构成"协议字段"。 ```
 * ⚠️ 客户端当前**不**带它(`session.ts` 拼的 URL 只有 `?userId=`)⇒ 那一路会被拒,
 * 这是审计 P0-1 的**预期结果**(见本文件 `onHello` 的注释)。
 */
export function readTokenFromUrl(url: string | undefined): string | null {
  return readQueryParam(url, 'token');
}

export type WsServerOptions = {
  port?: number;
  /** Explicit private developer edition: restrict listener without changing admission rules. */
  loopbackOnly?: true;
  /** Optional visual negotiation. Only the original local play launcher
   * supplies its actual HTTP frontend origin; it has no admission effects. */
  originalValleyCrabPageOrigin?:string;
  /** 世界源:提供需要的方法(结构化,不 import 具体类)。 */
  room: WsRoomLike;
  /** 每帧间隔 ms(默认 `TICK_MS` = 1000 / `TICK_HZ`,与 room.step 外部驱动对齐)。 */
  frameMs?: number;
  onLog?: (msg: string) => void;
  /**
   * 动作回执发出**之后**的钩子(可选)。`reply` 向同一条连接再发一帧 JSON;
   * 连接已关时它什么都不做。用于「先给即时回执、稍后补一条」的异步后续(如 NPC 的 AI 回复)。
   */
  onActionDone?: (ev: {
    userId: string; action: string; payload: Record<string, unknown>;
    outcome: Record<string, unknown>; reply: (frame: Record<string, unknown>) => void;
  }) => void;

  /**
   * **加入凭证是否必须**(默认 `true`)。
   *
   * ## 为什么默认必须,而不是"可选开启"
   * 旧实现:身份 = 握手 URL 的 `?userId=` ⇒ `?userId=u_owner` 直接成房主。
   * 一个"默认关闭"的鉴权开关等于**没修**:攻击者不会去帮你打开它。
   * ⇒ 默认 `true`;要放宽必须**显式**写 `false`(留给将来的回放/压测夹具,
   *   那种场景必须写在调用点、看得见)。
   * ⚠️ 即便传 `false`,只要连接带了 `?token=` 就**一定**会验(`onHello` 里
   *   `token !== null` 分支)——"不强制"不等于"伪造也放行"。
   */
  requireToken?: boolean;

  /**
   * 玩家账号(G106)。装了它,握手必须带它发的会话令牌(`hello.session`),且令牌解出的 userId
   * 要等于客户端声明的那个;否则不进房。不装时行为与从前一致。
   */
  accounts?: {
    handleHttp(req: IncomingMessage, res: ServerResponse): boolean;
    resolve(session: unknown): string | null;
  };

  /**
   * ★ WS-FND-161(P1-1):**待握手**(已升级、还没 hello)连接数上限。
   * 默认 `MAX_PENDING_HELLO_CONNS`。可覆盖是为了让判据不必真连 64 条 TCP
   * (理由与 `frameMs` 相同:参数化的是**量**,不是语义 —— 超限一律拒升级)。
   */
  maxPendingHello?: number;
  /**
   * ★ WS-FND-161(P1-1):握手超时 ms。默认 `HELLO_TIMEOUT_MS`。
   * ⚠️ 覆盖它**不改变**语义:超时一律「断开 + 计数 + 一行日志」。
   */
  helloTimeoutMs?: number;
};

/**
 * 本服务端需要的**最小房间接口** —— 结构化类型,不 import `room.ts`。
 * ⚠️ 刻意**不**出现模拟层类型名(US2 探针的同款纪律)。
 */
/** `parseMoveIntent` 的结果 —— 判别联合,而不是 `null` + 原因字符串。 */
export type MoveIntentParse =
  | {
    ok: true;
    intent: {
      tick: number; x: number; y: number; z: number;
      speedMul?: number; seq?: number; jump?: boolean;
    };
  }
  | { ok: false; reason: string };

/**
 * 校验并构造一条**移动意图**(2026-11-14,task-83 选乙)。
 *
 * 为什么必须单独抽成纯函数:它是这条上行里**唯一有分支**的部分,而 `onMove`
 * 本身要一个真连接才跑得到 ⇒ 不抽出来的话,「坏值被拦住」这件事**一条断言都没有**
 * (只会剩下注释在说它被拦了 —— 本仓把那种东西叫「一条不能变红的说明」)。
 *
 * 判据必须**显式**排 `NaN` / `Infinity`:
 *   typeof NaN === 'number'  → true(只查类型拦不住)
 *   NaN > 上限               → false(范围检查也放它过去)
 * ⇒ `Number.isFinite` 是这里**唯一**能拦住它的写法。下游 `checkMove` 的 6.0
 * 值域门是第二道;运输层先拦一道,两道不冲突(也不互相替代)。
 *
 * `speedMul` 是可选:给了但非法(字符串 / NaN)⇒ **当作没给**,而不是整条拒绝。
 * 理由:它是乘数,不是坐标 —— 一个坏乘数不该让整次移动消失。
 *
 * ## ★ `z` 只是**建议值**(WS-FND-147)
 *
 * 运输层对 z 只判**值域**(有限数),**不判语义**:高度归谁说了算是世界侧的裁决
 * (`WorldSim.applyPlayerMove` —— 空中 / 落地 / 蹦床 / 落穴这些**服务端**产生的高度变化
 * 不会被客户端旧报文回拖;静止时仍采纳声明值,见该方法的「z 由谁拥有」一节)。
 * ⇒ 这里**不许**加「z ≤ N」之类的玩法上界:那是第二份判定,必然与世界侧漂移。
 */
export function parseMoveIntent(msg: {
  tick?: unknown; x?: unknown; y?: unknown; z?: unknown;
  speedMul?: unknown; seq?: unknown; jump?: unknown;
}): MoveIntentParse {
  const fields: Array<[string, unknown]> = [
    ['tick', msg.tick], ['x', msg.x], ['y', msg.y], ['z', msg.z],
  ];
  for (const [name, v] of fields) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return { ok: false, reason: `${name}=${String(v)}(要求有限数)` };
    }
  }
  const intent: {
    tick: number; x: number; y: number; z: number;
    speedMul?: number; seq?: number; jump?: boolean;
  } = {
    tick: msg.tick as number,
    x: msg.x as number,
    y: msg.y as number,
    z: msg.z as number,
  };
  if (typeof msg.speedMul === 'number' && Number.isFinite(msg.speedMul)) {
    intent.speedMul = msg.speedMul;
  }
  /* `seq` = 客户端命令序号(D-08 第二步,ack 用)。**可选**,且要求**非负整数**:
     它是"处理到第几条",不是坐标 —— 给 1.5 / NaN / -3 一律当**没给**
     (与 `speedMul` 同一取舍:坏值不该让整次移动消失,只是这次不带 ack)。
  *
  * ★ 审计 P3-6:上界也是这条口径的一部分。修前这里**只查下界** ⇒
     `seq = 4294967296` 被原样接受,登记进 `c.ackedSeq` 后由
     `withAckedSeq` 的 `(ackedSeq+1)>>>0` **回绕成 0**(= "服务端什么都没处理"),
     客户端于是把自己确实被处理过的命令又重发一遍 —— 不报错、只在长跑里表现成延迟。
  *   上界取 `MAX_ACKED_SEQ`(= `2^32 − 2`):线上存的是 `ackedSeq + 1`,
     再大就会撞上 u32 回绕。非法 ⇒ 本次**不带 ack**(`seq` 缺席),移动照常应用。 */
  /* ⚠️ `isValidAckedSeq` 的下界是 **-1**(那是"账本里还没有 ack"的内部哨兵),
     而上行 `seq` 是**客户端命令序号**,不存在"第 -1 条" ⇒ 这里必须**再加 `>= 0`**。
     直接把哨兵值当合法输入登记,会让 `c.ackedSeq` 出现一个客户端永远发不出来的数
     (之后 `intent.seq > c.ackedSeq` 的比较基准被悄悄改掉)。 */
  if (typeof msg.seq === 'number' && msg.seq >= 0 && isValidAckedSeq(msg.seq)) {
    intent.seq = msg.seq;
  }
  /* ★ WS-FND-122:**`jump` 意图位**。修前它**不在字段白名单里** ⇒
     客户端(`input.ts` 的空格锁存 → `main.ts` 的 `session.sendMove({jump})`)
     发上来的 `jump:true` 在这里被**静默丢弃**,服务端 `jumpPlayer` 生产 0 调用。
  *
  * 判据:只接受**字面 `true`**(与 `clear` / `confirm` 同一取舍:报文是外部
  * 输入,`1` / `'true'` / `{}` 一律当作「没按」)。不用 `!== false` ——
  * 那会让任何垃圾值都被当成「按了跳跃」,而跳跃是能改权威 `vz` 的动作。
  * ⚠️ 「能不能起跳」(地面 / 冷却)不在这里判:它要权威刚体状态,
  *    判据在世界侧 `tryPlayerJump`(一处)。 */
  if (msg.jump === true) intent.jump = true;
  return { ok: true, intent };
}

export type WsRoomLike = {
  requiresPrivateSwordLoopback?(): boolean;
  /** 广播帧长(毫秒,可选):启动时由本文件经它交给房间,房间拿它给反作弊速度窗口的分母兜底(WS-FND-915)。 */
  setBroadcastFrameMs?(frameMs: number): void;
  readonly id: string;
  step(prevSnapshot: unknown,valleyCrabReaders?:readonly Readonly<{actorId:string;seatUse:symbol}>[]): Uint8Array;
  snapshotFor(userId: string): Uint8Array;
  /** 某玩家的背包明细与容量(可选)—— 见 `RoomRuntime.inventoryOf`;缺它就不下发背包。 */
  inventoryOf?(userId: string): { items: Record<number, number>; capacity: number; names?: Record<number, string> } | null;
  /** Untagged own numeric display only; ordinary Room internally proves
   * the original file and canonical bag before any optional-name fallback. */
  ordinaryInventoryDisplayOf?(userId:string,onOptionalNamesReadError:(error:unknown)=>boolean):
    { items: Record<number, number>; capacity: number; names?: Record<number, string> } | null;
  /** ★ WS-FND-227:玩家视野内的地面掉落物(可选)—— 见 `RoomRuntime.groundItemsOf`;缺它就不下发地面物品。 */
  groundItemsOf?(userId: string): { itemId: number; count: number; x: number; y: number }[] | null;
  /** ★ WS-FND-284(G19-⑨):某玩家对每位带固定差事的居民的差事状态(可选)—— 见 `RoomRuntime.npcQuestsOf`;缺它就不下发 `{t:'npcQuests'}`(客户端保持「有差事就亮叹号」)。 */
  npcQuestsOf?(userId: string): Record<string, 'available' | 'accepted' | 'completed'> | null;
  /**
   * ★ WS-FND-392(L6 / G48):某玩家头顶标记的「新差事」半边(可选)—— 见 `RoomRuntime.npcStoryOf`;缺它 / 返回 `null` 就不下发 `{t:'npcStory'}`
   * (默认 / 设计图世界的差事表为空、差事账读失败的那一局都是 `null`)。结构类型内联在这里:`ws_server` 不 import `npc/`(311 钉着不新增这类边)。
   */
  npcStoryOf?(userId: string): {
    readonly a: readonly string[];
    readonly d: readonly string[];
    readonly n: Readonly<Record<string, readonly [number, number]>>;
  } | null;
  /**
   * ★ WS-FND-311(G27):某玩家的主线进度视图(可选)—— 见 `RoomRuntime.mainlineOf`;缺它(或返回 `null`)就不下发 `{t:'mainline'}`,
   * 客户端 HUD 不画主线那一行。
   * 返回形状是**结构类型**,字段与 `server/src/quests/mainline.ts#MainlineView` 逐字一致(`step` / `stepId` / `done` / `progress`)——
   * 刻意不 import 那个模块:`net/` 不为一个只读视图新增对 `quests/` 的依赖边(与 `client/src/ui/mainline_hud.ts#MainlineHudView` 同一手法)。
   */
  mainlineOf?(userId: string): { readonly step: number; readonly stepId: string; readonly done: boolean; readonly progress: number } | null;
  /** ★ WS-FND-230:在场 Boss 的站位(可选)—— 见 `RoomRuntime.bossPlacesOf`;缺它就不下发 Boss 位置。 */
  bossPlacesOf?(userId: string): { bossId: string; x: number; y: number }[] | null;
  /** ★ WS-FND-238:读走某位玩家的待读话(可选,读走即清)—— 见 `RoomRuntime.takeNoticesOf`;缺它就不下发 `{t:'notice'}`。 */
  takeNoticesOf?(userId: string): string[] | null;
  /** ★ WS-FND-254:世界钟点(0..24,带小数;可选)—— 见 `RoomRuntime.worldHour`;缺它(或返回 `null`)就不下发 `{t:'clock'}`,客户端继续用本地占位钟。 */
  worldHour?(): number | null;
  originalValleyCrabRingsOf?(actorId:string,seatUse:symbol,clearPrior?:boolean):OriginalValleyCrabRings|null;
  /** ★ WS-FND-317:服务端是否开着地形碰撞(可选)—— 见 `RoomRuntime.terrainCollisionOn`;缺它按 `false` 写进 `welcome.collision`,客户端保持纯运动学预测。 */
  terrainCollisionOn?(): boolean;
  /** 入场首帧(整房全量,可选)—— 见 `RoomRuntime.joinSnapshotFor`;缺它退回 `snapshotFor`。 */
  joinSnapshotFor?(userId: string): Uint8Array;
  /**
   * ★ WS-FND-182:**一步地形下行**(可选)—— 见 `RoomRuntime.terrainDeltaFor`。
   *
   * ```text
   * 入参 known    调用方的**已知块版本表**(key = "cx,cy";空表 = 全量)
   * 返回 frames   要发的帧(已按 TERRAIN_CHUNKS_PER_FRAME 切好;空 = 没有块变)
   * 返回 versions 这一轮之后的当前版本表 ⇒ 调用方据此推进**自己的**基线
   * ```
   *
   * ## 为什么声明在运输层的接口上(而不是让运输层去问世界)
   * 「谁该收到哪些块」是**每连接**的事(基线是每连接的),而"世界上有哪些块"
   * 是**房间**的事 ⇒ 运输层只持基线,房间只做 diff + 编码。
   * 运输层**不 import** `world_sim.ts`(它不知道块是什么样子,只搬字节)。
   *
   * ⚠️ 刻意**可选**:`WsRoomLike` 是本文件的**结构化最小接口** ——
   *    单机演示房 / 部分测试桩没有世界可变,逼它们实现一个空方法
   *    就等于把「什么都没做」写成契约(与 `applyMove` / `isSeated` 同一取舍)。
   *    没实现 ⇒ 地形通道**整段不发**(既不发也不报错),差量快照通道逐字不变。
   */
  terrainDeltaFor?(known: Record<string, number>, forUserId?: string): {
    frames: Uint8Array[];
    versions: Record<string, number>;
  };
  /**
   * ★ WS-FND-188:**静态 NPC 表编成的一帧**(可选)—— `hello`/`welcome` 之后发**一次**。
   *
   * ## 为什么返回的是**字节**而不是 NPC 列表
   * 与 `terrainDeltaFor` 同一条分工:编码归协议层(`shared/net/delta.ts` 的
   * `encodeNpcFrame`),房间只回答"这份表长什么样"。运输层**不 import**
   * `npc/defs.ts`(它不知道 NPC 是什么,只搬字节)。
   *
   * ## 为什么是可选成员
   * 与 `terrainDeltaFor` 逐字同一取舍:`WsRoomLike` 是本文件的**结构化最小接口**,
   * 单机演示房 / 部分测试桩没有静态 NPC 表 ⇒ 不实现 = 这条通道**整段不发**
   * (既不假装发过,也不报错)。差量快照通道因此逐字不变。
   */
  npcFrame?(): Uint8Array;
  /**
   * 加入房间。**凭证必传**(`token`),房间负责验签 —— 运输层不自己造一份校验实现
   * ("不造第二份口径"):密钥在房间里,运输层没有它也**不该**有。
   *
   * `requireToken: true` 是"这条路径来自网络"的表态;`RoomRuntime.join` 据此
   * 把「缺 token」也判死(`token?: string` 只是为了让可信的进程内调用点少写一个字段)。
   */
  join(input: {
    userId: string;
    passwordHash?: string | null;
    asGuest?: boolean;
    token?: string;
    requireToken?: boolean;
  }): {
    ok: boolean;
    reason?: string;
    resumed?: boolean;
    /**
     * ★ WS-FND-134(P2):拒绝**档位**(机器可读)。
     *
     * 修前 `JoinResult` 只有 `reason`(中文散文)⇒ 两个装配层
     * (`ws_server` / `room.colyseus`)与客户端**都只能比对字符串**才能区分
     * 「房满」「密码错」「token 过期」「已在线」—— 而文案一改,判据静默失效
     * (本仓反复记的形态:判据盯在会变的字串上)。
     *
     * ⚠️ 类型写成 `string`(而不是 import `room.ts` 的联合):本文件刻意
     *   **不 import 房间实现**(结构化最小接口,见文件头),多出来的那条 import
     *   会让运输层依赖房间的内容类型。取值口径由 `room.ts` 的 `JoinRejectCode` 定义。
     */
    code?: string;
  };
  /**
   * 签发一张加入凭证。**可选**(结构化最小接口):没有它的房间无法鉴权,
   * `WsServerHandle.issueToken` 会**显式**报错而不是返回一个假凭证。
   */
  issueJoinToken?(userId: string, ttlMs?: number): string;
  leave(userId: string): boolean;
  /** Only the raw adapter supplies its private, accepted socket-use identity. */
  leaveRawSocket?(userId: string, rawSeatUse: symbol): boolean;
  disconnect(userId: string): boolean;
  /**
   * ★ WS-FND-161(P1-3):这个 userId 现在是否**还在房间里**(可选)。
   *
   * 名字与 `RoomRuntime.isSeated` **逐字一致**是有意的:`RoomRuntime`
   * 结构性满足本接口(见文件头的结构化最小接口纪律),于是两处是**同一份口径**
   * (`members.get(id)?.connected === true`),没有第二个"在不在房里"的判定被写出来。
   *
   * 用途(修前实测的缺陷):`kick()` ⇒ `leave()` 摘掉席位后,广播集
   * **不知道**这件事 ⇒ 被踢者继续收全房 delta。现在每一帧广播前用它核对席位,
   * 没了 ⇒ 移出广播集(`inRoom=false` + 计数 + 一行日志)。
   * ⚠️ 可选:单机演示房 / 测试桩没有席位表 ⇒ 那是"无法得知",
   *   此时**保持旧行为**(不假装知道也没人占位)—— 这类房间本来也没有 kick。
   */
  isSeated?(userId: string): boolean;
  /**
   * 应用一条移动意图。**可选** —— 它只对「真驱动一个模拟层」的房间有意义。
   *
   * ⚠️ 刻意**可选**:`WsRoomLike` 是本文件的**结构化最小接口**,
   * 单机演示房间(与部分测试桩)没有世界可变 —— 逼它们实现一个空方法
   * 就等于把「什么都没做」写成契约。
   * 而"没实现"这条路径在上行里是**出声**的(见 `onMove`),不是静默。
   *
   * 形状与 `RoomRuntime.applyMove(userId, intent, rawSeatUse?)` 一致，原意图不含席位凭据。
   * `RoomRuntime` **结构性满足**它,本文件不需要 import `room.ts`。
   */
  applyMove?(userId: string, intent: {
    tick: number; x: number; y: number; z: number; speedMul?: number;
    /** ★ WS-FND-122:空格锁存的意图位(能不能起跳由房间/世界侧判)。 */
    jump?: boolean;
  }, rawSeatUse?: symbol): unknown;
  /**
   * 应用一条攻击意图(`RoomRuntime.applyAttack` 的形状)。
   * 可选,理由同 `applyMove`。
   *
   * ★ WS-FND-122:`useSkill` 是 **[Q] 意图位**(只表达「我按了 Q」)。
   * 技能本身由世界侧从**当前武器**取(`skillOf`),报文里不带任何数值 ——
   * 与 `mobId` 的自报纪律同源(`weaponId` / `level` / `wearing` 仍一律不传)。
   */
  applyAttack?(userId: string, claimedBonus?: number, mobId?: string, useSkill?: boolean): unknown;
  /**
   * 应用一条**动作意图**(`RoomRuntime.dispatchAction` 的形状)。
   *
   * 与 `applyAttack` 同一取舍:这里只声明**形状**,不 import 具体层。
   * `action` 收 `string`:房间侧对未知动作名有自己的分支(`NOT_IMPLEMENTED`),
   * 所以网络层不必也不该在这里做一张动作名白名单 —— 那是第二份实现。
   */
  dispatchAction?(userId: string, action: string, payload?: Record<string, unknown>): unknown;
  /** Only this transport can add a live socket-seating witness to the parsed request. */
  dispatchWsStorefront?(userId: string, request: StorefrontRequest, ownsSocket: () => boolean): {
    ok: boolean; kind: string; reason?: string; effect?: Readonly<Record<string, unknown>>;
  };
  /** 最近一次攻击结算报告(`RoomRuntime.lastAttackReport`);回给客户端做反馈。 */
  readonly lastAttackReport?: unknown;
  cloneState(): unknown;
};

/* ═══════════════════════════ 3. 服务端 ═══════════════════════════ */

export type WsServerHandle = {
  readonly port: number;
  /** 当前活跃连接数(供断言)。 */
  connCount(): number;
  /** 已广播的**非空**帧数(0 字节帧不计)—— 供断言区分"发过"与"没发"。 */
  framesSent(): number;
  /** 最近一次广播的字节长度(0 = 未发过)。 */
  lastFrameBytes(): number;
  /**
   * ★ WS-FND-182:已写出的**地形帧**数(单调;与 `framesSent` 分开计)。
   *
   * 为什么要有它:地形是**另一条通道** —— 「快照在发」不能推出「块在发」。
   * 只断言 `framesSent > 0` 时,"服务端从不下发地形"这个缺陷**完全不可见**
   * (那正是修前的形态:线上根本没有 chunk 下行,而所有指标都正常)。
   */
  terrainFramesSent(): number;
  /** ★ WS-FND-182:最近一帧地形的字节数(`0` = 还没发过);与 `lastFrameBytes` 分开。 */
  lastTerrainBytes(): number;
  /**
   * ★ WS-FND-182:`terrainDeltaFor` **抛错**的次数。
   *
   * 为什么单独计:地形这一条抛错时**不关连接**(与 `step` 抛错同一取舍),
   * ⇒ 没有这个数,「地形通道一直抛错」在外部与"没有块变化"**完全同形**。
   */
  terrainErrors(): number;
  /**
   * ★ WS-FND-188:已写出的 **NPC 帧**数(单调;与 `terrainFramesSent` 分开计)。
   *
   * 为什么要有它:NPC 表是**第三条**通道 —— 「快照在发 / 地形在发」都不能推出
   * 「NPC 表到了」。设计上每连接恰好一帧 ⇒ 这个数 ≈ 握手成功次数;
   * 它恒 0 而 `connCount > 0` 时,缺陷正是"世界里没有人"(客户端**不会报错**)。
   */
  npcFramesSent(): number;
  /**
   * ★ WS-FND-188:`npcFrame()` **抛错**的次数。
   *
   * 与「房间没实现 `npcFrame`」**必须分得开**:后者是"没有这件事"(不发、不报错、
   * 不计数,与 `terrainDeltaFor` 同取舍),前者是"实现了但坏了" ——
   * 两者在外部若同形,排障方向会指错(本仓反复记的「症状名 ≠ 成因名」)。
   */
  npcFrameErrors(): number;
  /** ★ WS-FND-222:NPC 更新帧(居民位置变了才发)累计发了几次;与握手那一帧的 `npcFramesSent` 分开计。 */
  npcUpdatesSent(): number;
  /** ★ WS-FND-227:地面物品帧(玩家视野内的掉落物变了才发)累计发了几次。 */
  groundFramesSent(): number;
  /** ★ WS-FND-230:累计下发了多少帧 Boss 站位(`{t:'bossAt'}`;计数恒为 0 的话「没变化不重发」会恒真)。 */
  bossFramesSent(): number;
  /** ★ WS-FND-284:累计下发了多少帧 `{t:'npcQuests'}`(居民差事进度;计数恒为 0 的话「内容不变不重发」会恒真)。 */
  npcQuestsFramesSent(): number;
  /** ★ WS-FND-311:累计下发了多少帧 `{t:'mainline'}`(主线进度;计数恒为 0 的话「内容不变不重发」会恒真)。 */
  mainlineFramesSent(): number;
  /** ★ WS-FND-238:累计下发了多少帧 `{t:'notice'}`(给玩家读的一句话;计数恒为 0 的话「读走即清、不重复下发」会恒真)。 */
  noticeFramesSent(): number;
  /** ★ WS-FND-254:累计下发了多少帧 `{t:'clock'}`(世界钟点;计数恒为 0 的话「读口缺席 ⇒ 不推帧」会恒真)。 */
  clockFramesSent(): number;
  /** 最近收到的上行载荷(**已剥 tag**)—— 供断言证明剥对了。 */
  lastUplink(): Uint8Array | null;
  /**
   * ★ 2026-11-14(分片 2)上行**真解析**的累计计数。
   *
   * ## 为什么必须给**计数**而不是只给"最近一次的结果"
   *
   * 本仓 build-wiring 那次缺陷的形态是「引用 ≠ 执行」:
   * 符号被 import 了、**一次都没调用**,而门禁/文本/测试**三处全绿**。
   * 只暴露 `lastUplinkDecoded()`(最近一次)会被**一次**调用伪造 ——
   * 与「帧数 > 0」可以被一次推进伪造**同形**。
   *
   * ⇒ 计数是**单调累加**的,故可以断言「随上行次数增长」:
   * ```
   *   发 1 个合法包 ⇒ parsed 从 0 变 1
   *   再发 1 个        ⇒ 变 2          ← 只断言 `> 0` 抓不到"只解了第一个"
   * ```
   * 两个计数**分开**,才能分别断言"该接的接住了"与"该拦的拦住了"
   * (本仓纪律:「不抛错」与「不放行」是两个判据)。
   */
  uplinkParsed(): number;
  /** 解析**失败**的累计次数(与 `uplinkParsed` 分开计,不合并)。 */
  uplinkRejected(): number;
  /** 最近一次成功解析出的报文(**未解析成功时为 null**)。 */
  lastParsedPacket(): DecodedPacket | null;
  /** 最近一次解析失败的原因原文(null = 没失败过)。 */
  lastParseError(): string | null;
  /**
   * ★ WS-FND-132(P1):**帧层**被拒的累计次数(超界 / 未掩码 / 残帧缓冲越界)。
   *
   * 与 `uplinkRejected` 分开计:那是"载荷解不开",这是"连一帧都没读出来"。
   * 两边的**处置也不同**(帧层当场关连接,载荷层只丢这一包)⇒
   * 合并成一个数就再也分不出是哪一边在响。
   */
  frameRejected(): number;
  /** 最近一次帧层被拒的原因原文(null = 没拒过)。 */
  lastFrameError(): string | null;

  /**
   * ★ WS-FND-134(P1-2):**hello 被拒**的累计次数(缺身份 / join 拒)。
   *
   * 与 `uplinkRejected` 分开计:那是"载荷解不开",这是"人不许进"。
   * 它同时是 P1-1 的服务端半边:客户端能看到 `t:'reject'` 之前,
   * 服务端必须**先**有一条可读的痕迹(否则"玩家说连不上"时无从对账)。
   */
  helloRejected(): number;
  /** ★ WS-FND-134(P2):**下行写失败**的累计次数(修前 `catch` 不留痕)。 */
  writeErrors(): number;
  /**
   * ★ WS-FND-134(P1-2):已经**写出去**的日志行数。
   *
   * 为什么需要它:`log` 被调用 ≠ 出口真的被调过 —— 若哪天有人把默认出口改回
   * `() => {}`,计数仍在(断言"发生过"还是绿),只有这个数会停在 0。
   */
  logLines(): number;
  /**
   * ★ WS-FND-161(P1-1):**当前**已升级但还没 hello 的连接数(≤ 上限,超了不升级)。
   * 它与 `connCount()` 分开:后者是"握过手的人",这是"还没说自己是谁的连接"。
   */
  helloPending(): number;
  /** ★ WS-FND-161(P1-1):因**握手超时**被断开的累计连接数(与下面那条入口闸分开计)。 */
  handshakeTimeouts(): number;
  /** ★ WS-FND-161(P1-1):因**待握手连接满**被拒(不升级,HTTP 503)的累计连接数。 */
  pendingHelloRejected(): number;
  /**
   * ★ WS-FND-161(P1-2):`socket.write` **返回 false**(对端读得慢)的累计次数。
   *
   * ⚠️ 与 `writeErrors` **分开**:那是"写抛了"(帧真的没进 socket),
   * 这是"写排队了"(帧进了 socket,但内核缓冲已满)。两件事两种处置。
   */
  writeBackpressure(): number;
  /** ★ WS-FND-161(P1-2):背压**持续到阈值**因而被断开的累计连接数。 */
  backpressureDrops(): number;
  /**
   * ★ WS-FND-161(P1-3):**当前广播集**大小(握过手 + 席位在 + 未关)。
   *
   * 为什么必须是一个可读的数:`connCount() - broadcastTargets()` 就是
   * 「连着但不在房里的人」(被踢者)⇒ 这条判据能直接问"被踢者还在收帧吗",
   * 而不是读代码猜广播条件。
   */
  broadcastTargets(): number;
  /** ★ WS-FND-161(P1-3):因**席位被房间收走**而移出广播集的累计连接数。 */
  seatsRevoked(): number;
  /**
   * ★ 某条连接**已应用成功的最高客户端命令序号**(`-1` = 该连接还没带过 `seq`)。
   *
   * 这就是下行包头 `ackedSeq` 的**服务端那一半**(D-14 / 方案 A):客户端拿它剪
   * `LocalPredictor.pending`。它按「收到**并应用成功**」的 `seq` 单调推进,
   * 与 `uplinkParsed`(报文解析成功)分开计 —— 两件事,两个数。
   *
   * ## ★ 为什么是 `For(userId)` 而不是一个无参的全局读数
   * 旧接口 `lastAckedSeq(): number` 读的是**闭包级全局**:任一条连接带上来的
   * `seq` 都会推进它 ⇒ 多连接互相冒充,而且它**同时**是"能变绿的假判据"
   * (断言"服务端记到了"与断言"这条连接记到了"在旧接口下不可区分)。
   * ⇒ 改成按连接取;不存在的 userId 返回 `-1`(与"还没收到"同一个值,
   *    这是刻意的:没有连接就没有它自己的账)。
   */
  lastAckedSeqFor(userId: string): number;
  /**
   * ★ 签发一张加入凭证(**鉴权入口的服务端半**)。
   *
   * 生产里由"登录 / 大厅"在**用户身份已经确认**之后调用(比如校验完密码/会话),
   * 再把凭证交给客户端,客户端带 `?token=` 连上来。它**不是**给客户端调的 HTTP 接口 ——
   * 它只是把房间的签名能力暴露给装配层,因为密钥在房间里。
   *
   * ## 为什么不是"运输层自己签"
   * 两份签名实现必然漂移(CR-20 同形)⇒ 签发与校验**共用** `room.issueJoinToken`
   * / `room.join` 这一对。房间没实现它 ⇒ **抛错**:一个鉴权端点返回假凭证
   * 比不可用更糟(它会让人以为身份已经验过了)。
   */
  issueToken(userId: string, ttlMs?: number): string;
  /**
   * 供测试:**模拟异常掉线** —— 直接 destroy 所有底层 TCP,不发 close 帧。
   *
   * ## 为什么需要它(而不是让测试用 `ws.close()`)
   * ```
   * `ws.close()` 会发 **close 帧(0x8)** ⇒ 服务端判「主动退房」⇒ `leave()`
   *   ⇒ 席位被删 ⇒ 重连拿到 `resumed:false`。
   * 而真实的重连场景是**异常断开**(掉网/杀进程/CPU 休眠)——
   *   那种情况**不发 close 帧** ⇒ 服务端应走 `disconnect()` 保留 30s 席位。
   * ⇒ 用 `close()` 测不到 `disconnect` 这条路径,而它正是重连的前提。
   * ⇒ 故开这个测试口:它对服务端而言与"客户端掉线"**不可区分**。
   * ```
   * ⚠️ 仅测试用 —— 生产不该调它(生产靠 socket 自然关闭)。
   */
  dropConnectionsForTest(): Promise<void>;
  close(): Promise<void>;
};

/**
 * 握手的 **hello** 帧 —— 客户端的 `HelloFrame` 在服务端的**镜像**(容错解析)。
 *
 * ## ★★★ 为什么用 `export interface`(而不是 `type X = {...}`)
 * ```
 * 客户端 `client/src/net/session.ts:39` 用的是 `export interface HelloFrame`。
 * 本文件第一版写成 `type HelloFrame = {...}` ⇒ **形态不一致** ⇒
 *   WS-13 §5b-1 的机械比对**抠不出服务端这一侧** ⇒ 那条断言当场红。
 * ★ 这不是风格问题:「两侧字段集一致」是本任务被点名要求的跨端断言
 *   (`judgement_baseline.ts:432`),而它**只能按固定形态解析**。
 * ⇒ 形态本身成了契约的一部分 ⇒ 两端都用 `export interface`。
 * ```
 *
 * ## ⚠️ 由此带来的真实风险(Lead 预登记时写明的,逐字在此)
 * ```
 * 「服务端镜像**全字段可选**(容错解析)⇒ 它只表达"可能出现",不表达"必需"。
 *   ⇒ 若客户端给 `hello` **加一个字段**,服务端镜像**不会**自动跟上
 *   ⇒ 那个字段被**静默丢弃** ⇒ **没有任何东西会红**」
 * ```
 * ⇒ 这条风险**已由 WS-13 §5b-1 挡住**(双向差集,多了少了都报)。
 * ⇒ 但**字段可选性**的差异仍在(服务端可选的比客户端多)——
 *   那是**有意的**(服务端必须容错:第三方客户端可能只发一半)。
 *   如实记在 WS-13-ws-server.md §10。
 *
 * ## ★★ `userId` 不在此接口里 —— 而这是**刻意的,且有实测支撑**
 * ```
 * 实测:客户端 `session.ts:260-264` 发的 hello 是
 *   { t, protocolVersion, contentClaim }  **没有 userId**
 * ⇒ 我第一版在这个镜像里加了 `userId?`,理由是"客户端将来可能发"
 *   ⇒ 而 WS-13 §5b-1 立刻报「服务端镜像**多** userId ⇒ 它以为能收到而客户端从不发」
 *   ⇒ ★ 那条断言是对的:一个**谁都不发**的字段,只会让下一个人
 *     以为"已经有这条路了"。这正是契约 §12.2 那个失败模式的镜像。
 * ⇒ 故**删掉它**,稳定的 id 只走 URL query(见 `WsConn.urlUserId`)。
 *   `onHello` 里仍会读 `hello.userId`(容错:若将来真加了就自动生效),
 *   但**类型镜像不宣称它存在** —— "能容忍"与"宣称有"是两件事。
 * ```
 *
 * ## 与客户端逐字段对照(WS-13 §5b-1 守着)
 * ```
 * t / protocolVersion / contentClaim / passwordHash? / asGuest?
 * ⇒ 两侧字段名**完全相同**;服务端把它们**全部**声明为可选。
 * ```
 */
export interface HelloFrame {
  t?: string;
  protocolVersion?: number;
  contentClaim?: unknown;
  originalValleyCrabView?:unknown;
  ordinaryTerrainGeneration?: typeof ORDINARY_TERRAIN_GENERATION;
  passwordHash?: string;
  asGuest?: boolean;
  /** 账号会话令牌(G106)。只在装了 `accounts` 时核对。 */
  session?: string;
}

/* ═══════════ ★ WS-FND-134(P1-2):失败日志的**出口** ═══════════
 * ## 缺陷形态(第九轮实测)
 * ```ts
 * const log = opts.onLog ?? (() => {});
 * ```
 * 默认**静默**,而全仓没有一处装配点传 `onLog` ⇒ 「hello 被拒 / 帧解析失败 /
 * applyMove 抛错」在生产**没有任何出口**:连接被关掉,服务端一条痕迹都不留。
 * ## 修法(三件一起才成立)
 * ```text
 * 1 默认出口 = `defaultWsLog`(真写 console,不再静默)
 * 2 每行带**类别**标签 `[ws:<cat>]`(结构化分派,不靠子串猜)与**计数快照**
 *   `{framesRejected=.. uplinkRejected=.. helloRejected=.. writeErrors=..}`
 * 3 计数本身可从 handle 读到(`frameRejected` / `uplinkRejected` /
 *   `helloRejected` / `writeErrors`),日志行数读 `logLines()`
 * ```
 * ⇒ 「日志出现过」与「这件事发生过几次」变成**两个都能断言的量**。
 *   只断言前者时,「把 log 调用注释掉但计数还在」与「都还在」不可区分 ——
 *   这正是本仓反复点名的「能变绿的假判据」形态。
 */
/** 日志**类别**(唯一的分类来源;`log(cat, msg)` 的第一个参数)。 */
export type WsLogCategory =
  | 'boot' | 'conn' | 'close' | 'frame' | 'uplink'
  | 'hello' | 'move' | 'attack' | 'action' | 'step' | 'write'
  /* ★ WS-FND-182:地形下行是**独立的一条通道**(与快照通道分开计、分开排障)⇒
     它必须有自己的类别。混进 'step' 或 'write' 会让「快照没发」与
     「块没发」在日志里同形(判据只能靠子串猜,那正是这个类型在治的病)。 */
  | 'terrain'
  /* ★ WS-FND-188:NPC 表是**第三条**通道(一次性、静态)⇒ 同理给它自己的类别:
     混进 'terrain' 会让「地形没发」与「NPC 表没发」在日志里同形。 */
  | 'npc'
  | 'misc';

/** 每行日志末尾附的**计数快照**(叶子是单调累加量,不是"最近一次")。 */
export interface WsLogCounts {
  framesRejected: number;
  uplinkRejected: number;
  helloRejected: number;
  writeErrors: number;
}

/**
 * 把 (类别, 消息, 计数) 拼成**一行**。
 *
 * 为什么单独抽成导出的纯函数:这样「行里有类别标签、有计数」这件事
 * **可被直接断言**,而不必起一个服务器去读它的输出(判据要能单独变红)。
 */
export function formatWsLogLine(cat: WsLogCategory, msg: string, c: WsLogCounts): string {
  return `[ws:${cat}] ${msg} {framesRejected=${c.framesRejected}`
    + ` uplinkRejected=${c.uplinkRejected} helloRejected=${c.helloRejected}`
    + ` writeErrors=${c.writeErrors}}`;
}

/**
 * **默认**日志出口 —— 真写出去(stderr,因为它是**失败**通道)。
 *
 * ⚠️ 不是 `() => {}`:默认静默等于「生产环境里这条路上什么都没有」,
 *   而那正是本任务 P1-2 的缺陷本体。
 */
export function defaultWsLog(line: string): void {
  try { console.error(line); } catch { /* 控制台不可用时不抛 */ }
}
const ACKED_SEQ_OFFSET = 6;

export function withOriginalWsAckedSeq(payload: Uint8Array, ackedSeq: number): Uint8Array {
  if (payload.byteLength < ACKED_SEQ_OFFSET + 4) return payload;
  const out = Uint8Array.from(payload);
  /* ★ 审计 P3-6:换算走冻结层的 `ackSlotValue()`(唯一一处 `ackedSeq+1`),
     它对本连接账本里的非法值**抛错**,而不是 `>>> 0` 静默回绕成 0。
     可达性:`c.ackedSeq` 只有两个写点(建连接时 `-1`、`onMove` 里经
     `isValidAckedSeq` 卡的推进)⇒ 这里抛错意味着账本被别处写坏了,
     那正是必须**出声**的场合(回绕成 0 会让客户端把已处理的命令重发)。 */
  const raw = ackSlotValue(ackedSeq);
  out[ACKED_SEQ_OFFSET] = raw & 0xff;
  out[ACKED_SEQ_OFFSET + 1] = (raw >>> 8) & 0xff;
  out[ACKED_SEQ_OFFSET + 2] = (raw >>> 16) & 0xff;
  out[ACKED_SEQ_OFFSET + 3] = (raw >>> 24) & 0xff;
  return out;
}

export async function startWsServer(opts: WsServerOptions): Promise<WsServerHandle> {
  if(isOriginalOrdinaryPlayWriterRoom(opts.room))
    throw Error('The original owned normal play room requires its selected authenticated direct TLS adapter');
  if (opts.room.requiresPrivateSwordLoopback?.() === true && opts.loopbackOnly !== true) {
    throw Error('Private V1 sword source requires the loopback listener');
  }
  const port = opts.port ?? 0;
  const frameMs = opts.frameMs ?? TICK_MS;
  /* 房间拿它给反作弊速度窗口的分母兜底(WS-FND-915)。 */
  opts.room.setBroadcastFrameMs?.(frameMs);
  /* ═══════════ ★ WS-FND-134(P1-2):日志**出口**与计数 ═══════════
   * ## 修前(第九轮实测)
   * ```ts
   * const log = opts.onLog ?? (() => { /* 静默 *\/ });
   * ```
   * 而本仓**没有任何**装配点传 `onLog`(唯一的调用点 `server/src/sim/ws_demo.ts` 与
   * 演示脚本显式静音)⇒ 「hello 被拒 / 帧解析失败 / applyMove 抛错」在生产
   * **一条出口都没有**:连接被关、客户端只看到 disconnected,而服务端**不留痕**。
   * ## 现在
   * ```
   * 默认 = `defaultWsLog`(= console,不静默)
   * 每一行都带 **类别标签** `[ws:<cat>]` 与 **计数快照** {framesRejected=... ...}
   * `logLines()` 可断言「日志出口真的被调过」(只断言"代码里有 log 调用"是
   *   本仓反复点名的**不能变红的假判据**:符号被引用 ≠ 被执行)
   * ```
   * ⚠️ 出口本身**抛**不许把运输层带崩(宽容 catch,与断开路径同一纪律):
   *   一个坏 logger 不该让玩家掉线。 */
  const sink = opts.onLog ?? defaultWsLog;
  /** hello 被拒(缺身份 / join 拒)的累计次数 —— 与 `uplinkRejected` 分开计。 */
  let helloRejected = 0;
  /** 下行写失败的累计次数(P2:修前 `catch { closed = true }` 不留痕)。 */
  let writeErrors = 0;
  /** 写出去的日志行数(证明出口真的被调过)。 */
  let logLines = 0;
  /* ═══════ ★ WS-FND-161:连接侧四项的计数与阈值(与上面的失败计数**分开计**) ═══════
   * ```
   * handshakeTimeouts    超时没 hello 被断开     ← P1-1 时间闸
   * pendingHelloRejected 待握手满了拒升级(503)  ← P1-1 入口闸
   * writeBackpressure    write 返回 false 的次数 ← P1-2 背压可见性
   * backpressureDrops    背压到阈值被断开         ← P1-2 明确策略
   * seatsRevoked         席位没了 ⇒ 移出广播集    ← P1-3 被踢者不再收帧
   * ```
   * ⚠️ 五个数**不合并**:合并之后「超时断开」与「入口拒升级」再也分不出来,
   *   而它们的修法完全不同(一个是超时太短,一个是容量太小)。 */
  let handshakeTimeouts = 0;
  let pendingHelloRejected = 0;
  let writeBackpressure = 0;
  let backpressureDrops = 0;
  let seatsRevoked = 0;
  /* ═══════ ★ WS-FND-182:地形下行的三个计数(与快照通道的计数**分开计**) ═══════
   * ```text
   * terrainFramesSent    真的写进 socket 的地形**帧**数(一帧 ≤ 8 块)
   * lastTerrainBytes     最近一帧的字节数(0 = 还没发过)
   * terrainErrors        terrainDeltaFor 抛错的次数(如对方没实现那个读口)
   * ```
   * ⚠️ 与 `framesSent` / `lastFrameBytes` **不合并**:那两个数的语义是
   *   「差量快照通道」,判据(WS-07 / WS-13)盯在它们上面。地形帧混进去会让
   *   「快照没发」与「地形没发」再也分不出来。 */
  let terrainFramesSent = 0;
  let lastTerrainBytes = 0;
  let terrainErrors = 0;
  /* ★ WS-FND-188:NPC 通道的两个计数(**与地形那三个并列,不合并**)。
     `npcFramesSent` = 真的写进 socket 的 NPC 帧数(设计上每连接恰好 1 帧);
     `npcFrameErrors` = `npcFrame()` 抛错的次数("房间实现了但坏了"与"房间没实现"必须分得开)。 */
  let npcFramesSent = 0;
  let npcFrameErrors = 0;
  /** ★ WS-FND-222:NPC **更新帧**发了几次(握手那 1 帧另计在 `npcFramesSent`;静态表的世界恒为 0)。 */
  let npcUpdatesSent = 0;
  /** ★ WS-FND-227:地面物品帧(`{t:'ground'}`)累计发了几次。 */
  let groundFramesSent = 0;
  let bossFramesSent = 0;
  /** ★ WS-FND-284:居民差事进度帧(`{t:'npcQuests'}`)累计发了几次(计数恒为 0 的话「内容不变不重发」会恒真)。 */
  let npcQuestsFramesSent = 0;
  /** ★ WS-FND-311:主线进度帧(`{t:'mainline'}`)累计发了几次(计数恒为 0 的话「内容不变不重发」会恒真)。 */
  let mainlineFramesSent = 0;
  let noticeFramesSent = 0;
  /** ★ WS-FND-254:世界钟点帧(`{t:'clock'}`)累计发了几次。 */
  let clockFramesSent = 0;
  /** 下一轮地形下发的**最早时刻**(墙钟;见 `TERRAIN_RESEND_MIN_INTERVAL_MS`)。 */
  let nextTerrainAtMs = 0;
  /** 待握手连接数上限(默认 `MAX_PENDING_HELLO_CONNS`)。 */
  const maxPendingHello = opts.maxPendingHello ?? MAX_PENDING_HELLO_CONNS;
  /** 握手超时 ms(默认 `HELLO_TIMEOUT_MS`)。 */
  const helloTimeoutMs = opts.helloTimeoutMs ?? HELLO_TIMEOUT_MS;
  /**
   * **唯一**写日志的地方。
   *
   * 为什么类别是参数而不是拼进消息里:拼进消息就等于**没有结构** ——
   * 读者(与断言)只能靠子串匹配,而那正是本仓记过的「判据盯在会变的字串上」。
   */
  const log = (cat: WsLogCategory, msg: string): void => {
    logLines += 1;
    const line = formatWsLogLine(cat, msg, {
      framesRejected, uplinkRejected, helloRejected, writeErrors,
    });
    try { sink(line); } catch { /* 出口自己抛不许把运输层带崩 */ }
  };
  const conns = new Set<WsConn>();
  /* WsConn 对象只证明本裸 WS 的入席代。本适配器必须独占房间的入席传输；
     共用 RoomRuntime 需要其自身提供原生代与条件清席，旧接口不支持。 */
  const currentSeatByUser = new Map<string, WsConn>();
  const rawSeatUses = new WeakMap<WsConn, symbol>();
  const ordinaryTerrainSeats = new WeakMap<WsConn, WsOrdinaryTerrainSeat>();
  // A real accepted legacy unsigned join only. This is a diagnostic
  // display selector, never an admission, #513 credential or write grant.
  const ordinaryUnsignedBagDisplays=new WeakMap<WsConn,symbol>();
  const actualLocalCrabPages=new WeakSet<WsConn>();
  const crabReaders=new WeakMap<WsConn,symbol>();
  /** 上一次广播的状态快照 —— 增量编码的基准。 */
  let prevState: unknown = null;
  let framesSent = 0;
  let lastFrameBytes = 0;
  /** 最近一次收到的**剥离 tag 后**的上行载荷(供断言:证明剥对了)。 */
  let lastUplink: Uint8Array | null = null;
  /* ★ 2026-11-14(分片 2)上行解析的**累计**计数 —— 分开计,不合并。 */
  let uplinkParsed = 0;
  let uplinkRejected = 0;
  let lastParsedPacket: DecodedPacket | null = null;
  let lastParseError: string | null = null;
  /* ★ WS-FND-132(P1):**帧层**被拒的累计次数与最近原因 —— 与上面的 uplink*
     分开计:那是"载荷解析",这是"连一帧都没能读出来"(超界 / 未掩码 /
     残帧缓冲越界)。合并成一个数就分不出"该拦的拦住了"与"该解的没解开"。
     ⚠️ 它必须**单调累加**:一次拒收就能把它推起来的写法是"能变绿的假判据"。 */
  let framesRejected = 0;
  let lastFrameError: string | null = null;
  /* ★ 审计 P0-1:`nextConnSeq` 已删除。
     旧代码在"既没有 hello.userId 也没有 ?userId="时退化为 `c${nextConnSeq++}` ——
     那是**服务端替客户端编一个身份**;现在这条路整段不存在(没凭证 ⇒ 拒),
     所以它没有读者。留着它就等于留着一个"随手能捡回来用"的身份来源。 */
  /** 加入凭证是否必须(默认 true,理由见 `WsServerOptions.requireToken`)。 */
  const requireToken = opts.requireToken ?? true;
  /* ★ 旧的闭包级 `lastAckedSeq` 已删除(D-14):ack 是**每连接**的量,
     全局那一份正是"多连接互相冒充"的成因。见 `WsConn.ackedSeq`。 */

  /**
   * 下发字节。**返回 `socket.write` 的可写性**(true = 直接进了内核缓冲,
   * false = 排进了 Node 的发送队列 = 对端读得慢)。
   *
   * ## ★ WS-FND-161(P1-2):修前这里返回 `void`,**把返回值丢掉了**
   * ```text
   * const write = (c, bytes): void => { try { c.socket.write(bytes); } catch ... }
   * ⇒ 慢客户端**没有任何信号**:帧照旧排队,服务端既不知道"发不出去",
   *  也没有任何上界 ⇒ 内存与延迟都变成攻击面(与帧层那个 O(n^2) 同形)。
   * ⇒ 现在:返回值被**消费**(调用方/计数都看得见),并按下面那条策略处置。
   * ```
   * ⚠️ 「返回 false」**不是丢帧**:Node 的 `write` 返回 false 只是"队列满了",
   *   字节**已经交给** socket ⇒ 计数文案必须说清(否则下一个人会以为帧丢了,
   *   去补一条重发逻辑 —— 那才是把差量协议改坏)。 */
  const write = (c: WsConn, bytes: Uint8Array, handoff?: { accepted: boolean }): boolean => {
    if (c.closed || c.socket.destroyed) return false;
    let writable: boolean;
    try {
      writable = c.socket.write(bytes);
      // V2 terrain counts socket handoff, not the boolean backpressure signal.
      if (handoff !== undefined) handoff.accepted = true;
    } catch (e) {
      /* ★ WS-FND-134(P2):修前这里是 `catch { c.closed = true }` ——
         下行写失败**一点痕迹都没有**:报文丢了、连接被标记关闭,
         而调用方看到的是「这个玩家一直没收到帧」。 */
      writeErrors += 1;
      c.closed = true;
      log('write', `下行写失败(bytes=${bytes.byteLength}):${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    if (writable) {
      /* 一次可写 ⇒ 背压解除("**连续** N 次"的口径靠这一行成立)。 */
      c.writeStalls = 0;
      return true;
    }
    /* ── ★ WS-FND-161(P1-2):背压态 ──
       1 记账:帧**已在** socket 里排队 ⇒ 不许说成"丢帧"(`writeBackpressure`);
       2 连续到阈值 ⇒ **断开**(1011)+ `backpressureDrops`,理由与取舍写在
         `BACKPRESSURE_DISCONNECT_STRIKES` 上(丢帧会打断差量链,比断连更坏)。
       ⚠️ 这里**不阻塞**:`socket.write` 本来就是非阻塞的,而"等它排空再写"
         会让 32Hz 循环的帧率由**最慢的那个客户端**决定 —— 那是把一个人的
         卡顿摊给全房。 */
    writeBackpressure += 1;
    c.writeStalls += 1;
    if (c.writeStalls >= BACKPRESSURE_DISCONNECT_STRIKES) {
      backpressureDrops += 1;
      log('write', `背压持续 ${c.writeStalls} 帧(socket.write 恒 false)⇒ 断开`
        + `${c.userId === null ? '(未握手)' : `,userId=${c.userId}`}`);
      c.closed = true;
      try { c.socket.end(encodeClose(1011, 'backpressure')); } catch { /* 已断 */ }
      try { c.socket.destroy(); } catch { /* 已断 */ }
    }
    return false;
  };

  /**
   * **当前**已升级但还没 hello 的连接数(P1-1 的两个闸都读它)。
   *
   * 为什么必须是"数一遍"而不是维护一个计数变量:连接的进出路径有 3 条
   * (upgrade / error / close)⇒ 手工加减迟早漏一条,而"漏一条"的表现是
   * **上界失效**(正是本轮要修的东西)。数一遍是 O(n),n ≤ 上界。
   */
  const countPending = (): number => {
    let n = 0;
    for (const c of conns) if (!c.helloDone && !c.closed) n += 1;
    return n;
  };

  /* 只作本 transport 的对象身份比较。关闭事件也用它，不能拿同名在线代替。 */
  const seatOwnerId = (c: WsConn): string | null => {
    const userId = c.userId;
    return userId !== null && currentSeatByUser.get(userId) === c ? userId : null;
  };

  /* 原生在席读口是内存判定。旧演示房没这个读口时沿用本 transport 的入席证明；
     提供的读口若报错则本次不授权，但不能把未知当作已被撤席。 */
  const roomSeatState = (userId: string): boolean | null => {
    try {
      const has = opts.room.isSeated;
      if (has === undefined) return true;
      if (typeof has !== 'function') return null;
      const seated = has.call(opts.room, userId);
      return typeof seated === 'boolean' ? seated : null;
    } catch { return null; }
  };

  const activeSeatUserId = (c: WsConn): string | null => {
    const userId = seatOwnerId(c);
    if (userId === null || c.closed || !c.inRoom || !conns.has(c)) return null;
    if (roomSeatState(userId) !== true) return null;
    return seatOwnerId(c) === userId && !c.closed && c.inRoom && conns.has(c) ? userId : null;
  };

  const revokeSubscription = (c: WsConn): void => {
    if (!c.inRoom) return;
    c.inRoom = false;
    ordinaryTerrainSeats.delete(c);
    seatsRevoked += 1;
    log('conn', '连接不再拥有当前席位，移出广播集'
      + `${c.userId === null ? '' : `,userId=${c.userId}`}`);
  };

  const finishAcceptedSeat = (c: WsConn, consented: boolean): void => {
    const userId = seatOwnerId(c);
    if (userId === null) return;
    /* 用已成功入席、仍归本连接的身份先撤本地权限。不把不可读当成不占席；
       只按单入席宿主契约交回房间，不以这条路径替失败的 join 猜身份。 */
    const rawSeatUse = consented && c.inRoom ? rawSeatUses.get(c) : undefined;
    currentSeatByUser.delete(userId);
    rawSeatUses.delete(c);
    ordinaryUnsignedBagDisplays.delete(c);
    ordinaryTerrainSeats.delete(c);
    c.inRoom = false;
    try {
      if (consented) {
        const leaveRaw = opts.room.leaveRawSocket;
        if (rawSeatUse !== undefined && typeof leaveRaw === 'function') leaveRaw.call(opts.room, userId, rawSeatUse);
        else opts.room.leave(userId);
      } else opts.room.disconnect(userId);
    } catch {
      log('close', '已接受席位的原生清理未确认');
    }
  };

  const syncSubscriptions = (): void => {
    for (const c of conns) {
      if (!c.inRoom || c.closed) continue;
      const userId = seatOwnerId(c);
      if (userId === null) { revokeSubscription(c); continue; }
      if (roomSeatState(userId) === false && seatOwnerId(c) === userId) {
        currentSeatByUser.delete(userId);
        revokeSubscription(c);
      }
    }
  };

  const isBroadcastTarget = (c: WsConn): boolean => activeSeatUserId(c) !== null;

  /** 当前广播集大小 —— 供 `broadcastTargets()` 读(与 `connCount()` 的差 = 被踢者)。 */
  const countBroadcastTargets = (): number => {
    let n = 0;
    for (const c of conns) if (isBroadcastTarget(c)) n += 1;
    return n;
  };

  /* ── 包头里 ackedSeq 的位置与编码 ──
     偏移 6(小端 u32),编码 = `ackedSeq + 1`(内部 `-1` ⇒ 线上 `0`)。
     两处必须与 `shared/net/delta.ts` 的写/读顺序一致:
     `ver u8 | op u8 | tick u32 | ackedSeq u32 | 载荷`。
     ⚠️ 这里**只做那 4 字节的按连接覆写**(不改载荷、不改长度)——
     "哪条连接的 ack" 是运输层的事,不进冻结层。 */
  // The ACK slot offset is shared by ordinary trusted and legacy transports.
  /**
   * 把包头 byte6..9 覆写成**本条连接**的 ack,返回一份新字节。
   *
   * ## 为什么必须拷贝(而不是就地改共享 payload)
   * 广播循环里 `room.step()` 只算**一次**,那份 `Uint8Array` 会被发给
   * **所有**连接(含后续帧的 `prevState` 演化无关)。就地改它等于
   * "最后一条连接赢" —— 也就是旧全局 ack 那个病换个位置复发。
   * ## 为什么长度不足就原样返回
   * 合法包最短 = 头 10 + 两级计数 4 = 14 字节。短于 10 字节的东西
   * 不可能是本协议的帧(0 字节特例由 `sendBinary` 先拦掉)。
   * 与其写坏内存,不如原样发出去 —— 由客户端的解码器出声。
   */
  const withAckedSeq = withOriginalWsAckedSeq;

  /**
   * 下发:★ **不加 tag**(契约 §12.1)。
   * ★ WS-FND-161(P1-2):返回值**透出去**(= `socket.write` 的可写性),
   * 广播循环据它记账 —— 修前这里也是 `void`,慢客户端的信号传到一半就断了。
   */
  const sendBinary = (c: WsConn, payload: Uint8Array): boolean => {
    if (payload.byteLength === 0 || activeSeatUserId(c) === null) return false;
    return write(c, encodeFrame(OP_BINARY, payload));
  };
  const writeJsonFrame = (c: WsConn, obj: unknown, handoff?: { accepted: boolean }): boolean => {
    /* 下行文本发裸 JSON，不加 tag（契约 §12.1）。 */
    const b = new TextEncoder().encode(JSON.stringify(obj));
    return write(c, encodeFrame(OP_TEXT, b), handoff);
  };
  const sendJson = (c: WsConn, obj: unknown): boolean => {
    /* 尚无绑定的首握拒因照发；已绑定过的线只给当前席位发应用回执。 */
    if (c.helloDone && activeSeatUserId(c) === null) return false;
    return writeJsonFrame(c, obj);
  };

  /* ══════════ ★ WS-FND-182:地形下发的**唯一**出口 ══════════
   *
   * ## 一次调用做两件事(顺序不可换)
   * ```text
   * 1 问房间要一步 delta(known = 本连接的基线);队列没发完也问(WS-FND-847)
   *    - 没有变化 ⇒ 不入新帧,排着的照发(队列也空 ⇒ 这一轮一个字节都不发)
   *    - 有变化   ⇒ 帧入队(队列非空则排到整图欠账前面),**基线此刻推进**(帧已确定,不会"重编一份更新的")
   * 2 从队列头最多取 maxFrames 帧发出去
   * ```
   * ## 为什么基线必须在**入队**时推进(而不是发完之后)
   * ```text
   * 若等发完再推进:队列里还有 16 帧时,下一轮又会问一次 delta
   *   ⇒ 那 16 帧对应的是**旧版本**,而 known 还是旧的 ⇒ 会算出一模一样的变更集
   *   ⇒ 队列无限增长("每轮把同样的块再编一遍")
   * 入队即推进 ⇒ 队列里的帧**恰好**覆盖 known 与 versions 之间的差 ⇒ 幂等
   * ```
   * @param maxFrames 本轮最多发几帧(0 = 只入队不发 —— 目前没有调用方这么用)
   * @returns 实际写出去的帧数
   */
  const pushLegacyTerrain = (
    c: WsConn, maxFrames: number, scoped?: ScopedLegacyTerrain,
  ): number => {
    const scopedCurrent = scoped?.current;
    if (scopedCurrent !== undefined && !scopedCurrent()) {
      clearLegacyTerrainQueue(c);
      return 0;
    }
    const delta = scoped === undefined ? opts.room.terrainDeltaFor : undefined;
    /* 房间没实现(单机演示房 / 测试桩)⇒ 整段跳过:不发、不报错、不计数。
       这是**刻意**的"没有这件事",不是静默失败 —— `WsRoomLike` 的那个成员
       本来就是可选的(理由见它的 docblock)。 */
    if (scoped === undefined && typeof delta !== 'function') return 0;

    /* ★ WS-FND-847:队列没发完时**也要问**这一步的变更。
       进场时整张图要排好几秒,期间刚放下的方块若等队列清空才算,玩家约 6 秒看不到它,
       而服务端已经按它挡人 ⇒ 往上走被逐帧拉回(2026-12-27 触屏实测)。 */
    let out: { frames: Uint8Array[]; versions: Record<string, number> } | null = null;
    try {
      out = scoped === undefined
        ? delta!.call(opts.room, c.terrainKnown, c.userId ?? undefined)
        : scoped.delta(c.terrainKnown);
    } catch (e) {
      /* 与 `step` 抛错同一取舍:地形这一条**断了**不该拖垮快照通道 ⇒
         计数 + 日志 + 本轮不算新变更(不关连接);已经排队的帧照发。 */
      terrainErrors += 1;
      if (scopedCurrent !== undefined) clearLegacyTerrainQueue(c);
      log('terrain', `terrainDeltaFor 抛错(本轮不下发地形):${(e as Error).message}`);
      if (scopedCurrent !== undefined) return 0;
    }
    if (scopedCurrent !== undefined) {
      if (out === null || out === undefined || !scopedCurrent()) {
        clearLegacyTerrainQueue(c);
        return 0;
      }
      try {
        // The scoped native v1 reader returned actual present versions, not
        // a finite absence assertion. Do not hand an obsolete queued chunk
        // to the socket if that present key disappeared or changed version.
        const present = out.versions;
        const freshKeys = new Set<string>();
        for (const chunk of decodeTerrainFrames(out.frames)) {
          const key = terrainChunkKey(chunk.cx, chunk.cy);
          if (!Object.hasOwn(present, key) || present[key] !== chunk.version || freshKeys.has(key))
            throw Error('Original ordinary terrain fresh queue proof');
          freshKeys.add(key);
        }
        const pending: Uint8Array[] = [];
        for (const frame of c.terrainPending) {
          const chunks = decodeTerrainFrames([frame]);
          const keep = chunks.filter(chunk => {
            const key = terrainChunkKey(chunk.cx, chunk.cy);
            if (!Object.hasOwn(present, key)) return false;
            if (present[key] !== chunk.version && !freshKeys.has(key))
              throw Error('Original ordinary terrain pending version proof');
            // If a current fresh chunk replaces this version, the normal
            // promotion below keeps the urgent position and discards stale
            // owed bytes. No stale present key is drained before promotion.
            return true;
          });
          if (keep.length === chunks.length) pending.push(frame);
          else if (keep.length !== 0) {
            for (const part of encodeTerrainFrames(keep)) {
              if (promotedTerrainFrames.has(frame)) promotedTerrainFrames.add(part);
              pending.push(part);
            }
          }
        }
        if (!scopedCurrent()) { clearLegacyTerrainQueue(c); return 0; }
        c.terrainPending = pending;
        // Even a no-payload delta can retire a known key. A later actual
        // reappearance is unseen (including a real version zero).
        c.terrainKnown = present;
      } catch {
        terrainErrors += 1;
        clearLegacyTerrainQueue(c);
        log('terrain', '原普通房地形旧队列当前在册版本未能确认');
        return 0;
      }
    }
    if (out !== null && out.frames.length > 0) {
      try {
        c.terrainPending = c.terrainPending.length === 0
          ? out.frames.slice()
          : promoteTerrainFrames(out.frames, c.terrainPending, maxFrames);
        /* ★ 基线推进(理由见上面那段"为什么在入队时")。 */
        c.terrainKnown = out.versions;
      } catch (e) {
        /* 基线不推进 ⇒ 队列发完后这批变更会重新算出来,不会丢。 */
        terrainErrors += 1;
        if (scopedCurrent !== undefined) {
          clearLegacyTerrainQueue(c);
          log('terrain', '原普通房地形队列插队失败(撤回未证实的旧队列)');
          return 0;
        }
        log('terrain', `地形队列插队失败(保持原队列):${(e as Error).message}`);
      }
    }

    let sent = 0;
    while (sent < maxFrames && c.terrainPending.length > 0) {
      if (scopedCurrent !== undefined && !scopedCurrent()) {
        clearLegacyTerrainQueue(c);
        break;
      }
      const frame = c.terrainPending.shift();
      if (frame === undefined) break;
      /* ⚠️ `sendBinary` 返回 false **不回队**:那是"已交给 socket,但对端读得慢"
         (见 `write` 的注释),不是丢帧 ⇒ 回队会让同一帧在下一轮重发一遍。 */
      if (scopedCurrent !== undefined) {
        const handoff = { accepted: false };
        const writable = write(c, encodeFrame(OP_BINARY, frame), handoff);
        if (!handoff.accepted) { clearLegacyTerrainQueue(c); break; }
        sent += 1;
        terrainFramesSent += 1;
        lastTerrainBytes = frame.byteLength;
        if (!writable) break;
        continue;
      }
      sendBinary(c, frame);
      sent += 1;
      terrainFramesSent += 1;
      lastTerrainBytes = frame.byteLength;
    }
    return sent;
  };

  /* Original ordinary play only. A scoped connection never drains a queued
     postimage unless its exact accepted seat and actual native source still agree. */
  const ordinarySeatCurrent = (c: WsConn, userId: string, seatUse: symbol): boolean =>
    !c.socket.destroyed && rawSeatUses.get(c) === seatUse && activeSeatUserId(c) === userId &&
    !c.socket.destroyed && rawSeatUses.get(c) === seatUse;
  const captureOrdinaryTerrain = (
    c: WsConn, userId: string, seatUse: symbol,
  ): NativeOrdinaryTerrainGeneration | null => {
    if (opts.room.id !== 'play' || !ordinarySeatCurrent(c, userId, seatUse)) return null;
    try {
      const source = readNativeOrdinaryTerrainGeneration(opts.room, userId);
      return ordinarySeatCurrent(c, userId, seatUse) ? source : null;
    } catch {
      terrainErrors += 1;
      log('terrain', '原普通房地形来源未能确认');
      return null;
    }
  };
  const clearLegacyTerrainQueue = (c: WsConn): void => {
    c.terrainKnown = {};
    c.terrainPending = [];
  };
  const nextTerrainCursor = (c: WsConn, n: number): number | null => {
    if (n < 0xffff_ffff) return n + 1;
    closeRejected(c, 1011, 'terrain cursor exhausted');
    return null;
  };
  const retireOrdinaryTerrain = (
    c: WsConn, s: WsOrdinaryTerrainSeat, reason: OrdinaryTerrainUnavailable['reason'],
  ): boolean => {
    const retired = s.ready?.manifest.generation ?? s.retiredGeneration;
    s.ready = null;
    s.retiredGeneration = retired;
    s.legacyRawRoot = false;
    s.rootCurrent = null;
    clearLegacyTerrainQueue(c);
    if (!s.negotiated || s.unavailable) return ordinarySeatCurrent(c, s.userId, s.seatUse);
    s.retirementPending ??= reason;
    if (!ordinarySeatCurrent(c, s.userId, s.seatUse)) return false;
    const seq = nextTerrainCursor(c, s.seq);
    if (seq === null) return false;
    const stream = s.stream || 1;
    const control: OrdinaryTerrainUnavailable = {
      t: 'terrainMapUnavailable', roomId: opts.room.id, generation: retired, stream, seq,
      reason: s.retirementPending,
    };
    const handoff = { accepted: false };
    const writable = writeJsonFrame(c, control, handoff);
    if (handoff.accepted) {
      s.seq = seq;
      s.stream = stream;
      s.unavailable = true;
      s.retirementPending = null;
    }
    return writable && ordinarySeatCurrent(c, s.userId, s.seatUse);
  };
  const ordinaryRootCurrent = (s: WsOrdinaryTerrainSeat): boolean => {
    try { return s.rootCurrent?.() === true; }
    catch { return false; }
  };

  const pushOrdinaryTerrain = (c: WsConn, s: WsOrdinaryTerrainSeat, maxFrames: number): number => {
    let sent = 0;
    const seat = () => ordinarySeatCurrent(c, s.userId, s.seatUse);
    if (!seat()) return 0;
    if (s.retirementPending !== null && !retireOrdinaryTerrain(c, s, s.retirementPending)) return 0;
    const oldFallbackRootCurrent = s.legacyRawRoot && ordinaryRootCurrent(s);
    const source = captureOrdinaryTerrain(c, s.userId, s.seatUse);
    if (source === null || source.kind === 'unavailable') {
      // V1 has no finite absence proof, but a genuine current rooted native
      // Room can still send present-only bytes with its bound legacy reader.
      // A true cut or lost positive proof first discards all old queued bytes.
      if (!s.negotiated && source?.kind === 'unavailable' && source.legacyDelta !== undefined) {
        const scopedCurrent = (): boolean => {
          try { return seat() && source.rootCurrent() && seat(); }
          catch { return false; }
        };
        if (scopedCurrent()) {
          if (s.ready !== null || !oldFallbackRootCurrent) {
            retireOrdinaryTerrain(c, s, source.reason);
          }
          s.legacyRawRoot = true;
          s.rootCurrent = source.rootCurrent;
          if (maxFrames === 0) return 0;
          return pushLegacyTerrain(c, maxFrames, {
            current: scopedCurrent, delta: source.legacyDelta,
          });
        }
      }
      retireOrdinaryTerrain(c, s, source?.reason ?? 'no-source');
      return 0;
    }
    const current = () => seat() && source.current() && seat();
    try {
      let st = s.ready;
      if (st !== null && st.manifest.generation !== source.generation) {
        if (!retireOrdinaryTerrain(c, s, 'changed-root')) return 0;
        st = null;
      }
      if (maxFrames === 0) {
        if (s.legacyRawRoot && !oldFallbackRootCurrent) retireOrdinaryTerrain(c, s, 'changed-root');
        return 0; // the RESET/root cut sends only retirement; copy the new map at the normal window
      }
      const fresh = st === null || st.manifest.revision !== source.revision;
      // Same-G membership replacement is itself the cut; old pending data is
      // never tagged as the new stream. Only a real G transition sends RETIRE.
      if (fresh) {
        const seq = s.negotiated ? nextTerrainCursor(c, s.seq) : 1;
        if (seq === null) return 0;
        const stream = s.negotiated ? nextTerrainCursor(c, s.stream) : 1;
        if (stream === null) return 0;
        const manifest = makeOrdinaryTerrainManifest({
          generation: source.generation, revision: source.revision, stream, seq,
          roomId: opts.room.id, emptyPacked: source.emptyPacked,
        }, source.chunks);
        st = {
          manifest, known: new Map(), owed: new Map(), urgent: new Map(),
          coverage: new Set(), complete: false,
        };
      }
      if (st === null) return 0;
      if (st.manifest.presentCount !== source.chunks.length || st.manifest.emptyPacked !== source.emptyPacked)
        throw new Error('原生地形成员不能沿用这个版本');
      const changes: Array<{ key: string; identity: object; data: TerrainChunkInput }> = [];
      const seen = new Set<string>();
      for (const chunk of source.chunks) {
        const key = terrainChunkKey(chunk.cx, chunk.cy);
        if (seen.has(key) || !ordinaryTerrainHasChunk(st.manifest, chunk.cx, chunk.cy) ||
            !Number.isInteger(chunk.version) || chunk.version < 0 || chunk.version > 0xffff_ffff ||
            !(chunk.tiles instanceof Uint32Array) || chunk.tiles.byteLength !== CHUNK_TILES_BYTES)
          throw new Error('原生地形块或成员证据失实');
        seen.add(key);
        const known = st.known.get(key);
        if (known !== undefined && known.identity === chunk.identity && known.version === chunk.version) continue;
        // Copy a positive read in this synchronous source window, not a
        // live array deferred to a future terrain window.
        changes.push({
          key, identity: chunk.identity,
          data: { cx: chunk.cx, cy: chunk.cy, version: chunk.version, tiles: chunk.tiles.slice() },
        });
      }
      if (!current()) throw new Error('地形来源在成队时失效');
      if (fresh) {
        s.ready?.owed.clear();
        s.ready?.urgent.clear();
        clearLegacyTerrainQueue(c);
        s.legacyRawRoot = false;
        let writable = true;
        if (s.negotiated) {
          const handoff = { accepted: false };
          writable = writeJsonFrame(c, st.manifest, handoff);
          if (!handoff.accepted) return 0;
          s.seq = st.manifest.seq;
          s.stream = st.manifest.stream;
        }
        s.ready = st;
        s.unavailable = false;
        s.retiredGeneration = null;
        s.rootCurrent = source.rootCurrent;
        for (const { key, identity, data } of changes) {
          st.known.set(key, { identity, version: data.version });
          st.owed.set(key, data);
        }
        if (!writable) return 0;
      } else {
        s.rootCurrent = source.rootCurrent;
        for (const { key, identity, data } of changes) {
          st.known.set(key, { identity, version: data.version });
          st.owed.delete(key); // no later stale initial frame for this key
          st.urgent.set(key, data);
        }
      }

      // The existing frame windows remain the cap. Prefer changed chunks,
      // but reserve one batch for initial coverage while both queues have debt.
      while (sent < maxFrames && (st.owed.size > 0 || st.urgent.size > 0)) {
        const reserveOwed = st.owed.size > 0 && sent === maxFrames - 1;
        const queue = reserveOwed || st.urgent.size === 0 ? st.owed : st.urgent;
        const batch: Array<[string, TerrainChunkInput]> = [];
        for (const entry of queue) {
          batch.push(entry);
          if (batch.length >= ORDINARY_TERRAIN_MAX_CHUNKS_PER_FRAME) break;
        }
        const seq = s.negotiated ? nextTerrainCursor(c, s.seq) : 1;
        if (seq === null) return sent;
        const chunks = batch.map(([, data]) => data);
        const bytes = s.negotiated
          ? encodeOrdinaryTerrainFrame(st.manifest, seq, chunks)
          : encodeTerrainFrame(chunks);
        if (!current()) throw new Error('地形来源在下发前失效');
        const handoff = { accepted: false };
        const writable = write(c, encodeFrame(OP_BINARY, bytes), handoff);
        if (!handoff.accepted) return sent;
        if (s.negotiated) s.seq = seq;
        for (const [key] of batch) {
          queue.delete(key);
          st.coverage.add(key);
        }
        sent += 1;
        terrainFramesSent += 1;
        lastTerrainBytes = bytes.byteLength;
        if (!writable) return sent; // already accepted by socket; never requeue
      }
      if (s.negotiated && maxFrames > 0 && !st.complete && st.coverage.size === st.manifest.presentCount) {
        const seq = nextTerrainCursor(c, s.seq);
        if (seq === null) return sent;
        if (!current()) throw new Error('地形来源在完成标记前失效');
        const control: OrdinaryTerrainComplete = {
          t: 'terrainMapComplete', roomId: st.manifest.roomId,
          generation: st.manifest.generation, revision: st.manifest.revision,
          stream: st.manifest.stream, seq, presentCount: st.manifest.presentCount,
        };
        const handoff = { accepted: false };
        writeJsonFrame(c, control, handoff);
        if (handoff.accepted) { s.seq = seq; st.complete = true; }
      }
    } catch {
      terrainErrors += 1;
      // Retire before the diagnostic callback and never send stale queued data.
      retireOrdinaryTerrain(c, s, 'unknown-scope');
      log('terrain', '原普通房地形源未证实（待发块与本代覆盖均已撤回）');
    }
    return sent;
  };

  const pushTerrain = (c: WsConn, maxFrames: number): number => {
    const ordinary = ordinaryTerrainSeats.get(c);
    return ordinary === undefined ? pushLegacyTerrain(c, maxFrames) : pushOrdinaryTerrain(c, ordinary, maxFrames);
  };

  /* RESET_WORLD is already authorized and executed by the original room.
     Neither its input nor its receipt mints a generation: both normal and
     thrown exits compare the actual native source for every accepted seat. */
  const fenceOrdinaryTerrain = (): void => {
    for (const c of conns) {
      const ordinary = ordinaryTerrainSeats.get(c);
      if (ordinary === undefined || !ordinarySeatCurrent(c, ordinary.userId, ordinary.seatUse)) continue;
      if (ordinary.ready === null && !ordinary.legacyRawRoot) continue;
      if (ordinaryRootCurrent(ordinary)) continue;
      // Controls now; chunk windows remain unchanged.
      pushOrdinaryTerrain(c, ordinary, 0);
    }
  };

  /**
   * 背包下发:内容与上次不同才发一帧 `{t:'inventory', items, capacity[, names]}`(`names` = 背包里奇物的名字表,没有奇物就不带这个键)。
   *
   * 背包会在动作之外变(击杀掉落、任务奖励、起始包)⇒ 除了握手与动作回执之后各推一次,
   * 广播循环还按地形那条节拍兜底比对一次。比对用整份 JSON 当指纹(含 `names`:
   * 配方后入库、名字从无到有也会补发一帧):一个人最多几十种物品。
   */
  const pushInventory = (c: WsConn,strict=false): boolean => {
    const read = opts.room.inventoryOf;
    if (typeof read !== 'function' || c.userId === null) return false;
    let inv: { items: Record<number, number>; capacity: number; names?: Record<number, string> } | null;
    const display=opts.room.ordinaryInventoryDisplayOf,userId=c.userId,seatUse=rawSeatUses.get(c);
    const sameSeat=()=>seatUse!==undefined&&ordinaryUnsignedBagDisplays.get(c)===seatUse&&
      activeSeatUserId(c)===userId&&rawSeatUses.get(c)===seatUse&&
      !c.closed&&!c.socket.destroyed;
    let numericOnly=false;
    try {
      inv = !strict&&typeof display==='function'&&sameSeat()?display.call(opts.room,userId,(error)=>{
        if(!sameSeat())return false;
        log('action', `inventoryOf 奇物名称读取抛错(数字背包须另行核对):${error instanceof Error?error.message:String(error)}`);
        numericOnly=true;
        return sameSeat();
      }):read.call(opts.room,userId);
    } catch (e) {
      log('action', `inventoryOf 抛错(本次不下发背包):${(e as Error).message}`);
      return false;
    }
    if (inv === null || numericOnly&&!sameSeat()) return false;
    const sig = JSON.stringify(inv);
    if (sig === c.inventorySig) return false;
    c.inventorySig = sig;
    sendJson(c, { t: 'inventory', items: inv.items, capacity: inv.capacity, ...(inv.names === undefined ? {} : { names: inv.names }) });
    return true;
  };

  /* ══════════ ★ WS-FND-188:NPC 表的**一次性**下发 ══════════
   *
   * ## 时机:握手成功那一刻,恰好一次
   * 顺序 = `welcome`(JSON)→ 首帧快照(裸字节)→ 地形突发 → **NPC 帧**。
   * ```text
   * 为什么不放在 `welcome` 之前:客户端在 `welcome` 里才拿到 `playerId` 并进 `live`,
   *   早于它下发的静态数据没有消费者(与"快照必须在 welcome 之后"同一条纪律)。
   * 为什么不放在广播循环里:NPC 是**静态**的 —— 每帧重发一遍是纯浪费带宽,
   *   而且会让"表变了"与"帧号变了"两件事混在一起(客户端无从判断内容是否更新)。
   * ```
   * ## 房间没实现(单机演示房 / 测试桩)⇒ 整段跳过
   * 与 `terrainDeltaFor` 同取舍:**不发、不报错、不计数**(那是"没有这件事",
   * 不是"静默失败")。房间实现了却抛错 ⇒ 计数 + 日志,并**不关连接**
   * (静态表坏一帧不该把刚握手的人踢掉)。
   *
   * ⚠️ 与地形不同:**不排队**。一帧就是整张表(4 个 NPC ≈ 200 字节),
   * 远在 socket 的 highWaterMark 之下 ⇒ 引队列只会多一个可以积压的状态。
   */
  const pushNpcFrame = (c: WsConn): boolean => {
    const make = opts.room.npcFrame;
    if (typeof make !== 'function') return false;
    let frame: Uint8Array;
    try {
      frame = make.call(opts.room);
    } catch (e) {
      npcFrameErrors += 1;
      log('npc', `npcFrame 抛错(本次不下发 NPC 表):${(e as Error).message}`);
      return false;
    }
    sendBinary(c, frame);
    c.npcSeen = frame;
    npcFramesSent += 1;
    return true;
  };

  /* ══════════ ★ WS-FND-222:NPC 表的**更新**下发 ══════════
   *
   * 主世界挂了活 NPC 之后居民会走,「一次性」不够了。更新搭在地形 / 背包那条 200ms 的门里
   * (广播循环里的 `nowTerrainMs >= nextTerrainAtMs`,最多 5Hz),**一轮只编一次**,
   * 再逐连接和它上次收到的字节比:没变就不发。所以静态表的世界(默认 / 设计图)一帧都不会多发,
   * 居民不走位(玩家离得远、LOD 降级)时也不发。握手那一帧走 `pushNpcFrame`,仍是每连接恰好 1 帧。 */
  const makeNpcFrame = (): Uint8Array | null => {
    const make = opts.room.npcFrame;
    if (typeof make !== 'function') return null;
    try {
      return make.call(opts.room);
    } catch (e) {
      npcFrameErrors += 1;
      if (npcFrameErrors % 100 === 1) log('npc', `npcFrame 抛错(本轮不发更新,累计 ${npcFrameErrors} 次):${(e as Error).message}`);
      return null;
    }
  };
  const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
    if (a.byteLength !== b.byteLength) return false;
    for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
    return true;
  };
  const pushNpcUpdate = (c: WsConn, frame: Uint8Array): boolean => {
    if (c.npcSeen !== null && sameBytes(c.npcSeen, frame)) return false;
    c.npcSeen = frame;
    sendBinary(c, frame);
    npcUpdatesSent += 1;
    return true;
  };

  /* ══════════ ★ WS-FND-227(G13):地面掉落物的下发 ══════════
   *
   * 怪被打死后掉在地上的东西此前**没有下行**,玩家看不到、也不知道要走近去捡。
   * 形状:`{t:'ground', items:[[物品号, 件数, x, y], …]}` —— 整张表(只含这个玩家视野内的,最多 64 堆),
   * 内容与上次不同才发,捡走之后发一帧空表(客户端据此摘掉立牌)。
   * 握手时指纹起手就是空表 ⇒ 附近没有东西的玩家**一帧都收不到**,不白烧带宽。
   * 推送点与背包同三处:握手、动作回执之后、广播循环里 200ms 那道门(掉落不一定经过动作)。 */
  const pushGround = (c: WsConn): boolean => {
    const read = opts.room.groundItemsOf;
    if (typeof read !== 'function' || c.userId === null) return false;
    let list: { itemId: number; count: number; x: number; y: number }[] | null;
    try {
      list = read.call(opts.room, c.userId);
    } catch (e) {
      log('action', `groundItemsOf 抛错(本次不下发地面物品):${(e as Error).message}`);
      return false;
    }
    if (list === null) return false;
    const items = list.map((g) => [g.itemId, g.count, g.x, g.y]);
    const sig = JSON.stringify(items);
    if (sig === c.groundSig) return false;
    c.groundSig = sig;
    sendJson(c, { t: 'ground', items });
    groundFramesSent += 1;
    return true;
  };

  const jellyId = 'boss_jelly_king';
  // At most one absence probe per writable Bobo placement publication on this socket.
  const pendingJellyMissRefresh = new WeakSet<WsConn>();

  /* ★ WS-FND-230(G10 第三刀):Boss 站位下行 —— 线上 `BossState` 没有 Boss 自己的坐标,客户端没处可摆立牌、没处可点。
   * 形状:`{t:'bossAt', items:[[bossId, x, y], …]}`,整表;内容与上次不同才发,Boss 退场后发一帧空表(客户端据此摘立牌)。
   * 握手时指纹起手就是空表 ⇒ 没有 Boss 时一帧都不发。常规推送点同地面物品，也可在原生退场时提前刷新本人。
   * 读口抛错只吞掉本次、不冲垮广播循环。 */
  const pushBoss = (c: WsConn, onlyWhenAbsent?: string): boolean => {
    const read = opts.room.bossPlacesOf;
    if (typeof read !== 'function' || c.userId === null) return false;
    let list: { bossId: string; x: number; y: number }[] | null;
    try {
      list = read.call(opts.room, c.userId);
    } catch (e) {
      log('action', `bossPlacesOf 抛错(本次不下发 Boss 位置):${(e as Error).message}`);
      return false;
    }
    if (list === null || (onlyWhenAbsent !== undefined && list.some((b) => b.bossId === onlyWhenAbsent))) return false;
    const items = list.map((b) => [b.bossId, b.x, b.y]);
    const sig = JSON.stringify(items);
    if (sig === c.bossSig) return false;
    c.bossSig = sig;
    pendingJellyMissRefresh.delete(c);
    const socket = c.socket;
    const ownerWithJelly = list.some((b) => b.bossId === jellyId) ? activeSeatUserId(c) : null;
    const sent = sendJson(c, { t: 'bossAt', items });
    // A writable transport return is not a client ACK. Do not arm on backpressure.
    if (sent === true && ownerWithJelly !== null && activeSeatUserId(c) === ownerWithJelly &&
        c.socket === socket && !socket.destroyed && c.bossSig === sig) {
      pendingJellyMissRefresh.add(c);
    }
    bossFramesSent += 1;
    return true;
  };

  /* ★ WS-FND-284(G19-⑨):居民固定差事的**逐玩家进度**下行 —— NPC 帧不收 userId(一帧对所有连接字节相同),
   * 完成差事后居民的 `quest` 仍在帧里,客户端无从知道「这个人已经接过 / 交过」,头顶叹号就恒亮。
   * 形状:`{t:'npcQuests', s:{居民id: 1|2, …}}`,**稀疏**:只放有进度的居民,`1` = 已接(accepted),`2` = 已完成(completed),
   * 不出现 = 可接(available)。新玩家一帧 24 字节,接下一位后约 55 字节;18 位全完成约 300 字节。
   * 「材料够不够」不在这里:服务端只发账本那一半,客户端用 NPC 帧里的 `needItemId / needCount` 对自己的背包明细比。
   * 握手时指纹是空串(不是 `'{}'`)⇒ **首帧必发,哪怕是空表** —— 客户端靠第一帧从「帧未到(保持现状)」切到「按进度亮」。
   * 推送点与背包同三处(握手、动作回执后、200ms 门);读口缺席 / 返回 null / 抛错 ⇒ 一帧都不发(客户端保持现状)。 */
  const NPC_QUEST_CODE: Readonly<Record<string, number>> = { accepted: 1, completed: 2 };
  const pushNpcQuests = (c: WsConn): boolean => {
    const read = opts.room.npcQuestsOf;
    if (typeof read !== 'function' || c.userId === null) return false;
    let states: Record<string, 'available' | 'accepted' | 'completed'> | null;
    try {
      states = read.call(opts.room, c.userId);
    } catch (e) {
      log('action', `npcQuestsOf 抛错(本次不下发居民差事进度):${(e as Error).message}`);
      return false;
    }
    if (states === null) return false;
    const s: Record<string, number> = {};
    for (const id of Object.keys(states)) {
      const code = NPC_QUEST_CODE[states[id]!];
      if (code !== undefined) s[id] = code;
    }
    const sig = JSON.stringify(s);
    if (sig === c.npcQuestsSig) return false;
    c.npcQuestsSig = sig;
    sendJson(c, { t: 'npcQuests', s });
    npcQuestsFramesSent += 1;
    return true;
  };

  /* ★ WS-FND-392(L6 / G48):新居民的头顶标记(叹号 / 问号)的**逐玩家**下行 —— 另开一种帧,不碰上面那条旧帧的任何一个字符:
   * 旧帧的 `s` 只认 18 位旧居民、码值只有 1 / 2(客户端 `parseNpcQuestsFrame` 见到陌生码值会整帧作废,所有居民的标记一起退回修前),
   * 新居民没有 `quest` 字段、客户端也不持有差事表,「可接 / 待交」只能由服务端给,所以新数据不能塞进旧帧。
   * 形状:`{t:'npcStory', s:{a?, d?, n?}}`,**稀疏**:三组「空则缺席」。
   *   a  有新差事可接的居民 id(叹号)
   *   d  relay 收话人 id(问号;服务端是这一类的唯一真值,relay 没有需求物)
   *   n  已接的 deliver / show:`{居民id:[物品id,件数]}`(客户端拿自己的背包比,够了才亮问号 ⇒ 背包变了问号同帧跟着变,服务端不为此读背包)
   * 指纹 = 整个 `s` 的 JSON(a / d / n 全进指纹:只对其中一组取串,另两组变了就永远不重发)。
   * 握手时指纹是空串 ⇒ 表非空的世界首帧必发,哪怕三组全空(23 字节)—— 客户端靠它把断线前的旧标记整表清掉;
   * 读口缺席 / 返回 `null` / 抛错 ⇒ 一帧都不发:差事表空的世界(默认 / 设计图)与差事账读失败的那一局都是 `null`,所以那些连接的下行字节与改前相同。
   * 推送点与背包同三处(握手、动作回执后、200ms 门),每处都紧跟在主线帧之后(不插进旧帧之间的相邻顺序)。 */
  const pushNpcStory = (c: WsConn): boolean => {
    const read = opts.room.npcStoryOf;
    if (typeof read !== 'function' || c.userId === null) return false;
    let marks: ReturnType<NonNullable<WsRoomLike['npcStoryOf']>>;
    try {
      marks = read.call(opts.room, c.userId);
    } catch (e) {
      log('action', `npcStoryOf 抛错(本次不下发居民故事标记):${(e as Error).message}`);
      return false;
    }
    if (marks === null) return false;
    const s: {
      a?: readonly string[];
      d?: readonly string[];
      n?: Readonly<Record<string, readonly [number, number]>>;
    } = {};
    if (marks.a.length > 0) s.a = marks.a;
    if (marks.d.length > 0) s.d = marks.d;
    if (Object.keys(marks.n).length > 0) s.n = marks.n;
    const sig = JSON.stringify(s);
    if (sig === c.npcStorySig) return false;
    c.npcStorySig = sig;
    sendJson(c, { t: 'npcStory', s });
    return true;
  };

  /* ★ WS-FND-311(G27):主线进度的**逐玩家**下行 —— 服务端状态机(`quests/mainline_wiring.ts`)一直在记账,
   * 但此前没有任何帧把「现在到第几步」送到客户端,`client/src/ui/mainline_hud.ts` 因此没有数据可画。
   * 形状:`{t:'mainline', s:{step, stepId, done, progress}}`,四个字段与 `MainlineView` 逐字一致:
   * `step` 1..6(全通时停在 6)、`stepId` 步骤 id、`done` 六步全通、`progress` 0..1。实测整帧 72~92 字节(第 1 步 75、第 6 步 72、第 2 步 92:`progress` 是 1/6 的长小数),步骤变化时才再发。
   * 只拷这四个字段进线上帧(读口多带的字段不外泄,线格式不随服务端内部视图漂移)。
   * 握手时指纹是空串 ⇒ **首帧必发**(第 1 步的新玩家也发)—— 客户端靠第一帧从「没有主线数据(HUD 不画那一行)」切到「按进度画」。
   * 推送点与背包 / 居民差事同三处(握手、动作回执后、200ms 门);读口缺席 / 返回 null / 抛错 ⇒ 一帧都不发(抛错只记日志、不冲垮后面的帧)。 */
  const pushMainline = (c: WsConn): boolean => {
    const read = opts.room.mainlineOf;
    if (typeof read !== 'function' || c.userId === null) return false;
    let view: ReturnType<NonNullable<WsRoomLike['mainlineOf']>>;
    try {
      view = read.call(opts.room, c.userId);
    } catch (e) {
      log('action', `mainlineOf 抛错(本次不下发主线进度):${(e as Error).message}`);
      return false;
    }
    if (view === null) return false;
    const s = { step: view.step, stepId: view.stepId, done: view.done, progress: view.progress };
    const sig = JSON.stringify(s);
    if (sig === c.mainlineSig) return false;
    c.mainlineSig = sig;
    sendJson(c, { t: 'mainline', s });
    mainlineFramesSent += 1;
    return true;
  };

  /* ★ WS-FND-238(G10):给玩家读的一句话下行 —— Boss 击败结算等把句子排进世界侧的待读队列,这里读走并下发。
   * 形状:`{t:'notice', lines:['…', …]}`,按先后排的整批句子。与地面 / Boss 站位帧不同,这是**事件队列**不是整表快照:
   * 话只说一次,所以不靠指纹去重,而是读走即清(房间读口 `takeNoticesOf` 清队列),没有话就一帧都不发。
   * 推送点两处:攻击回执之后(击败那一刀的人立刻读到)、广播循环里 200ms 那道门(同场其他参战者、非攻击路径的结算)。
   * 读口抛错只吞掉本次、不冲垮广播循环。 */
  const pushNotice = (c: WsConn): boolean => {
    const take = opts.room.takeNoticesOf;
    const userId = activeSeatUserId(c);
    if (typeof take !== 'function' || userId === null || c.socket.destroyed) return false;
    let lines: string[] | null;
    try {
      lines = take.call(opts.room, userId);
    } catch (e) {
      log('action', `takeNoticesOf 抛错(本次不下发话):${(e as Error).message}`);
      return false;
    }
    if (lines === null || lines.length === 0) return false;
    sendJson(c, { t: 'notice', lines });
    noticeFramesSent += 1;
    return true;
  };

  /**
   * ★ WS-FND-254:世界钟点下发 `{t:'clock', hour}`(`hour` ∈ [0,24),带小数,逐位等于宿主 `hourOfDay()`)。
   *
   * ## 为什么**不**做「没变就不发」(与 `pushInventory` / `pushGround` 的指纹去重不同)
   * 钟每个世界帧都在走,「没变化」从不成立;去重只会让这帧永远发不出去。
   * 频率就是广播时间门(`TERRAIN_RESEND_MIN_INTERVAL_MS` = 200ms ⇒ 约 5Hz)+ 握手那一推:
   * 一帧约 28 字节(`{"t":"clock","hour":9.703125}` + 2~4 字节帧头),每连接 5Hz ≈ 150 B/s,
   * 20 人在线也只有 3 KB/s;客户端在两帧之间自己按「一天 = 1200 秒」外推,所以 5Hz 只是在
   * 校正漂移,远超需要(世界钟 20 分钟走一天,0.2 秒只走 0.004 小时)。
   *
   * ## 为什么握手时也推一次
   * 客户端「重连后第一帧直接对齐」靠它:不然要等到下一个时间门(最多 200ms)天色才对,
   * 而那 200ms 里屏幕上是本地占位钟 / 断线前外推的钟点。
   *
   * ## 读口三态(与 `pushBoss` 同纪律)
   * 缺席(`typeof !== 'function'`)或返回 `null` ⇒ 不推、不计数、不报错(旧房间 / 测试桩没有世界钟,
   * 客户端继续用本地占位钟);抛错 ⇒ 记一行日志、不推、**不冲垮广播循环**(别的连接照常)。
   */
  const pushClock = (c: WsConn,valleyCrabRings?:OriginalValleyCrabRings): boolean => {
    const read = opts.room.worldHour;
    if (typeof read !== 'function' || c.userId === null) return false;
    let hour: number | null;
    try {
      hour = read.call(opts.room);
    } catch (e) {
      log('action', `worldHour 抛错(本次不下发钟点):${(e as Error).message}`);
      return false;
    }
    if (hour === null) return false;
    if(valleyCrabRings===undefined)sendJson(c, { t: 'clock', hour });
    else {
      if(!Number.isFinite(hour)||hour<0||hour>=24||!sendJson(c,{t:'clock',hour,valleyCrabRings}))return false;
    }
    clockFramesSent += 1;
    return true;
  };

  // Same socket and same authoritative binary tick; old clients ignore this
  // optional clock property (no new wire opcode/capability, and normal 5Hz clock is unchanged).
  const oldCrabRings=new WeakMap<WsConn,Readonly<{seatUse:symbol;sig:string}>>();
  const pushOriginalValleyCrabRings=(c:WsConn)=>{
    const read=opts.room.originalValleyCrabRingsOf,actor=activeSeatUserId(c),seatUse=rawSeatUses.get(c);
    if(typeof read!=='function'||actor===null||seatUse===undefined||crabReaders.get(c)!==seatUse)return;
    try{
      const prior=oldCrabRings.get(c),old=prior?.seatUse===seatUse?prior.sig:undefined;
      const view=read.call(opts.room,actor,seatUse,old!==undefined);
      if(!view||activeSeatUserId(c)!==actor||rawSeatUses.get(c)!==seatUse)return;
      if(view.rings.length===0&&old===undefined)return;
      const sig=JSON.stringify(view.rings);
      if(sig===old)return;
      if(pushClock(c,view)){
        if(view.rings.length>0)oldCrabRings.set(c,{seatUse,sig});
        else oldCrabRings.delete(c);
      }
    }catch{/* Unknown is not a forecast. Do not disturb normal clock/broadcast. */}
  };

  /* ── HTTP upgrade 握手 ── */
  const server: Server = createServer((req, res) => {
    /* 账号的注册、登录、登出挂在同一个端口上;其它请求照旧回 426。 */
    if (opts.accounts?.handleHttp(req, res) === true) return;
    res.writeHead(426, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('需要 WebSocket 升级(Upgrade: websocket)');
  });

  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || key.length === 0) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    /* ── ★ WS-FND-161(P1-1):**入口闸** —— 待握手连接满了就**不升级** ──
       ## 修前
       `conns.add(conn)` 没有任何上界:一条"做完 Upgrade 就沉默"的 TCP
       即可永久占一个 socket + 一个 Set 槽(攻击成本 = 一个连接,不需要
       任何协议知识)⇒ 句柄/内存无上界,而**没有任何东西会红**。
       ## 判据为什么必须在写 101 **之前**
       101 一发出就升级完成了 —— 那时再拒只是"关掉一条已经占过资源的连接",
       闸门拦不住任何东西。故这里先数一遍(`countPending`),再决定给不给 101。
       ⚠️ 与时间闸(`HELLO_TIMEOUT_MS`)**互不替代**:这条管并发量,
         那条管"已经进来的那条能占多久"。 */
    if (countPending() >= maxPendingHello) {
      pendingHelloRejected += 1;
      log('conn', `待握手连接已满(${countPending()}/${maxPendingHello})⇒ 拒绝升级`);
      try { socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n'); } catch { /* 已断 */ }
      try { socket.destroy(); } catch { /* 已断 */ }
      return;
    }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n`
      + '\r\n',
    );
    const conn: WsConn = {
      userId: null, socket, buf: new Uint8Array(0), closed: false,
      helloDone: false, closeFrameSeen: false, declaredUserId: null,
      /* ★★ userId 从**握手 URL 的 query** 取 —— 实测客户端 hello 里**没有**它。
         见 `WsConn.urlUserId` 的说明。 */
      urlUserId: readUserIdFromUrl(req.url),
      /* ★ 凭证在**建连接时**取一次(见 `WsConn.urlToken`:重复 hello 不得换证据)。 */
      urlToken: readTokenFromUrl(req.url),
      ackedSeq: -1,
      /* ★ WS-FND-161:握手成功才进广播集(`onHello` 置 true);背压计数从 0 起。 */
      /* ★ WS-FND-161:握手成功才进广播集(`onHello` 置 true);背压计数从 0 起。
         ★ WS-FND-182:地形基线与待发队列也从空起 ⇒ 握手后是**全量**地形。 */
      inRoom: false, writeStalls: 0, terrainKnown: {}, terrainPending: [], inventorySig: '', groundSig: '[]', bossSig: '[]', mainlineSig: '', npcQuestsSig: '', npcSeen: null, npcStorySig: '',
    };
    conns.add(conn);
    const local=opts.originalValleyCrabPageOrigin,addr=server.address(),remote=socket.remoteAddress;
    if(local===`http://127.0.0.1:${ORIGINAL_VALLEY_CRAB_PINCH.displayPort}`&&
      req.headers.origin===local&&addr&&typeof addr==='object'&&addr.port===ORIGINAL_VALLEY_CRAB_PINCH.socketPort&&
      req.headers.host===`127.0.0.1:${addr.port}`&&(remote==='127.0.0.1'||remote==='::ffff:127.0.0.1')){
      try{
        const u=new URL(req.url??'','http://127.0.0.1');
        let keys=0,onlyActor=true;
        u.searchParams.forEach((_v,k)=>{keys++;if(k!=='userId')onlyActor=false;});
        if(u.hostname==='127.0.0.1'&&u.pathname==='/ws'&&u.hash===''&&keys===1&&onlyActor)
          actualLocalCrabPages.add(conn);
      }catch{/* no optional local presentation for an unconfirmed path */}
    }
    log('conn', `upgrade ok,conns=${conns.size}${conn.urlUserId ? `,urlUserId=${conn.urlUserId}` : ''}`);
    /* ── ★ WS-FND-161(P1-1):**时间闸** —— 升级了就必须在 helloTimeoutMs 内 hello ──
       ## 修前
       一条只做 Upgrade、不发 hello 的连接**没有超时**:Upgrade 一成功它就
       永久留在 `conns` 里(没有定时器、没有判据、没有日志)。
       ## 为什么"不清理定时器"是有意的
       回调**自带** no-op 判断(`helloDone || closed` ⇒ 直接返回),而定时器
       `unref()` 掉 ⇒ 它既不占事件循环、也不需要谁记得清它。
       ⇒ 少一个"必须顺手清掉"的 Map,就少一处漏清(本仓反复记的那个形态)。
       ⚠️ 超时**必须出声**:计数 + 一行 `[ws:conn]` 日志 + 回 1008 再 destroy
         (直接 destroy 会让对端把"服务端关我"读成网络抖动)。 */
    const helloTimer = setTimeout(() => {
      if (conn.helloDone || conn.closed) return;
      handshakeTimeouts += 1;
      log('conn', `握手超时(${helloTimeoutMs}ms 内没有 hello)⇒ 断开`
        + `,conns=${conns.size}`);
      write(conn, encodeClose(1008, 'handshake timeout'));
      conn.closed = true;
      try { socket.destroy(); } catch { /* 已断 */ }
    }, helloTimeoutMs);
    if (typeof helloTimer.unref === 'function') helloTimer.unref();

    socket.on('data', (chunk: Buffer) => {
      if (conn.closed || !conns.has(conn)) return;
      /* ★ 追加到残帧缓冲区 —— **不假设一 data 一帧**(见 parseFrame) */
      const merged = new Uint8Array(conn.buf.byteLength + chunk.byteLength);
      merged.set(conn.buf, 0);
      merged.set(new Uint8Array(chunk), conn.buf.byteLength);
      conn.buf = merged;

      for (;;) {
        let f: ParsedFrame | null;
        try { f = parseFrame(conn.buf); } catch (e) {
          /* ★ WS-FND-132(P1):帧层拒收**按类别分流**,而且一定要**出声**:
             超界 ⇒ 1009(message too big);未掩码/其余协议错 ⇒ 1002。
             ⚠️ 不许"记一条日志然后继续等" —— 那正是修前的形态:
                对端宣告 2^40 且不补满时,`parseFrame` 连抛都不抛,缓冲无限长。 */
          const tooBig = e instanceof FrameTooBigError;
          framesRejected += 1;
          lastFrameError = e instanceof Error ? e.message : String(e);
          log('frame', `帧解析失败(${tooBig ? '超界' : '协议错'}):${lastFrameError}`);
          write(conn, encodeClose(tooBig ? 1009 : 1002,
            tooBig ? 'message too big' : 'protocol error'));
          try { socket.destroy(); } catch { /* 已断 */ }
          return;
        }
        if (f === null) {
          /* ★ WS-FND-132(P1):残帧缓冲的**累积上界**(见 `isBufOverflow`)。
             ⚠️ 只在"解析不出完整帧"这一刻判:若缓冲里还有完整帧,它会被
                上面的循环消费掉,那时判上界会**误伤**正常粘包/大帧。 */
          if (isBufOverflow(conn.buf.byteLength)) {
            framesRejected += 1;
            lastFrameError = `残帧缓冲超界:${conn.buf.byteLength} > ${MAX_CONN_BUF_BYTES} 字节`;
            log('frame', `残帧缓冲超界 ⇒ 关连接:${lastFrameError}`);
            write(conn, encodeClose(1009, 'message too big'));
            try { socket.destroy(); } catch { /* 已断 */ }
          }
          break;
        }
        conn.buf = conn.buf.subarray(f.consumed);
        handleFrame(conn, f);
        if (conn.closed) return;
      }
    });

    socket.on('error', (e: Error) => {
      conn.closed = true;
      conns.delete(conn);
      /* ★ WS-FND-134(P2):连接层错误此前**一声不响**(无日志、无计数)——
         它恰恰是"连不上"这类工单的第一现场。 */
      log('conn', `socket error:${e instanceof Error ? e.message : String(e)}`);
    });
    /* 对端只发 FIN、不发 close 帧:升级出来的套接字是半开模式,服务端不收自己这一头就等不到 `close`,席位一直占着。
       仍按异常掉线归还(`closeFrameSeen` 为假);对端不收数据、FIN 排不出去时由兜底定时器销毁。 */
    socket.on('end', () => {
      if (conn.closed) return;
      conn.closed = true;
      destroyAfterGrace(conn);
      try { socket.end(); } catch { /* 已断 */ }
    });
    socket.on('close', () => {
      conn.closed = true;
      conns.delete(conn);
      /* 主动离房立即回收，异常掉线保留宽限与快照。只有当前对象能清席。 */
      finishAcceptedSeat(conn, conn.closeFrameSeen);
      log('close', `userId=${conn.userId ?? '(未握手)'}`
        + ` ${conn.closeFrameSeen ? '主动' : '异常'} conns=${conns.size}`);
    });
  });

  function handleFrame(c: WsConn, f: ParsedFrame): void {
    if (f.op === OP_CLOSE) {
      /* 对端发了 close 帧却不回 FIN 时等不到 `close` 事件 ⇒ 挂兜底。只挂一次:重复的 close 帧不许叠定时器和监听器。 */
      if (!c.closeFrameSeen) destroyAfterGrace(c);
      c.closeFrameSeen = true;
      write(c, encodeClose(1000, 'bye'));
      c.closed = true;
      try { c.socket.end(); } catch { /* 已断 */ }
      return;
    }
    if (f.op === OP_PING) { write(c, encodeFrame(OP_PONG, f.payload)); return; }
    if (f.op === OP_PONG) return;

    const userId = activeSeatUserId(c);
    if (c.helloDone && userId === null) return;

    /* ── ★★★ 上行分流:**只看载荷 tag**,不看 opcode ──
       (实测:内置客户端把 Uint8Array 一律发成 opcode 0x2,哪怕语义是文本
        ⇒ 若按 `f.op === OP_TEXT` 找 hello ⇒ **永远进不去** ⇒ 握手永不完成。
        完整理由见 `classifyUplink`。)
       ⚠️ 故 OP_TEXT 与 OP_BINARY 走**同一个**分流函数。 */
    if (f.op === OP_TEXT || f.op === OP_BINARY) {
      const u = classifyUplink(f.payload);
      if (u.kind === 'empty') {
        log('uplink', '忽略空载荷上行(无 tag、无内容)');
        return;
      }
      if (u.kind === 'text') {
        const text = new TextDecoder().decode(u.payload);
        let parsed: HelloFrame & { t?: string };
        try { parsed = JSON.parse(text) as HelloFrame & { t?: string }; }
        catch {
          /* ★ WS-FND-134(P2):修前这里 `catch { close(1003); return }` ——
             既不计数也不出声(对比:帧层拒收 L1042/载荷层拒收 L1213 都记了)。
             ⇒ 一个解析不了的文本帧把连接关掉,而服务端**没有任何痕迹**
             (调用方只看到"连接断了")。
             ⚠️ 归 `uplinkRejected`(载荷层)而不是 `framesRejected`:后者是
             "连一帧都没读出来",这一帧**读出来了**、是内容解不开 ——
             两件事分属不同处置,合并计数会让排障指错方向。
             ⚠️ 为了**能指认对象**,日志里带前 32 字符(不含全文:上行是外部输入)。 */
          uplinkRejected += 1;
          lastParseError = '文本上行不是合法 JSON';
          log('uplink', `文本上行不是合法 JSON ⇒ 关连接(1003),前 32 字符:`
            + `${JSON.stringify(text.slice(0, 32))}`);
          closeRejected(c, 1003, '文本上行不是合法 JSON');
          return;
        }
        // A decoded JSON null is not a message and cannot reach the old
        // property-based dispatch. Reject only this non-message on its own
        // physical connection using the established malformed-text cleanup.
        if (parsed === null) {
          uplinkRejected += 1;
          lastParseError = '文本上行缺少消息对象';
          log('uplink', '文本上行缺少消息对象 ⇒ 关连接(1003)');
          closeRejected(c, 1003, '文本上行缺少消息对象');
          return;
        }
        /* ★ 2026-11-14:文本上行**不再一律当 hello** —— 新增移动意图(`t:'move'`)。
           ⚠️ 判据只看 `t`,其余(含 `t` 缺席)**仍按 hello** ——
              客户端的 hello 帧历史上不带 `t` 也能工作,不能因为加了一条新分支
              就把它判死(那是"顺手放宽/收紧"的另一半)。 */
        if (parsed.t === 'move') {
          onMove(c, userId, parsed as { tick?: unknown; x?: unknown; y?: unknown; z?: unknown; seq?: unknown; jump?: unknown });
          return;
        }
        /* ★ 2026-11-14:`t:'attack'` —— 打怪的落点。判据同 `move`。 */
        if (parsed.t === 'attack') {
          onAttack(c, userId, parsed as { mobId?: unknown; bonus?: unknown; useSkill?: unknown });
          return;
        }
        /* ★ 2026-11-14:`t:'action'` —— 通用动作通道(放置/破坏/丢弃/拾取/...)。
           判据同 `move`/`attack`;判定与执行全在 `room.dispatchAction`。 */
        if (parsed.t === 'action') {
          onAction(c, userId, parsed as { action?: unknown });
          return;
        }
        onHello(c, parsed);
        return;
      }
      /* ★★★ 2026-11-14(task-85 分片 2):上行二进制 ⇒ **真解析**(原为"只记录不解析")
       *
       * ## 改前是什么
       * ```
       * log(`上行协议包 payload=${u.payload.byteLength}B`);
       * lastUplink = u.payload;
       * ```
       * ⇒ 字节收下了、**没人看内容** ⇒ 客户端发来一个**完全损坏**的包,
       *   服务端照样记一笔日志、`lastUplink()` 照样非空、**不报任何错**。
       *
       * ## 判据(两个,分开)
       * ```
       *   1 解析**成功** ⇒ uplinkParsed 累加,并留下 lastParsedPacket
       *   2 解析**失败** ⇒ uplinkRejected 累加 + 记下原因 + 打日志 ⇒ **不静默**
       * ```
       * ★ 「不抛错」与「不放行」是两个判据 ⇒ 两个计数**分开**,
       *   不能合并成一个 `handled`(合并后无法断言"该拦的拦住了")。
       *
       * ## ⚠️ 一个真实陷阱:「没抛」≠「解析对了」(我实测到的)
       * ```
       * new Uint8Array(70000) 首字节置 1 ⇒ decodePacket **不抛**,
       *   返回 { op:0, tick:0, removed:0, upserts:0, bytesConsumed:10 }
       * ⇒ 69990 字节是**尾部垃圾**,而它被算成"解析成功"。
       * ```
      * ⇒ 故**解码器**要求**恰好消耗完**才算成功(`shared/net/delta.ts`:
      *   `r.pos !== bytes.length` ⇒ 抛)。运输层只需把它记成失败
      *   —— 自己**不再重复判一次**(那条分支 2026-11-17 已删,见下面 `decodePacket` 那行)。
       * ⇒ 这样"成功计数"不会被垃圾包灌水 ——
       *   否则我自己的 `uplinkParsed` 就是又一个"能变绿的假判据"。 */
      /* ⚠️ `lastUplink` 仍然无条件记录 —— 它的语义是"最近收到的、已剥 tag 的原始载荷",
         与"能不能解析"**无关**。WS-13 §6-5 用 70000 字节的**非协议**载荷测它
         (那条断言的前提正是"大帧能整到达",不是"大帧能被解析")
         ⇒ 若把它的赋值挪进"解析成功"分支,那条断言会因**无关的改动**而红。 */
      lastUplink = u.payload;
      try {
        const pkt = decodePacket(u.payload);
        /* ★ 2026-11-17:**删掉**了原来的
           `if (pkt.bytesConsumed !== u.payload.byteLength) { …uplinkRejected++… }`
           分支 —— 它已经是**死代码**:
           `decodePacket` 自己在 `r.pos !== bytes.length` 时抛
           (`shared/net/delta.ts`,审计 P1-2),所以能走到这一行时
           `bytesConsumed === byteLength` **必然**成立。
           ⚠️ 保留它 = 第二份「尾部有没有垃圾」的口径(迟早与解码器分叉),
             还会让那条判据看起来有两个来源。
           ★ 判据没丢:`tests/WS-FND-14` 的 F5(70000B 大垃圾包)仍钉着同一件事,
             现在由下面的 catch 分支记账(失败原因文案也来自 `decodePacket`)。
           ⚠️ 也不要把它改成 `if (…) throw`:那是把一条**永假**条件写成"防线"。 */
        uplinkParsed += 1;
        lastParsedPacket = pkt;
        lastParseError = null;
        log('uplink', `上行协议包已解析 op=${pkt.op} tick=${pkt.tick}`
          + ` removed=${pkt.removed.length} upserts=${pkt.upserts.length}`
          + ` ${pkt.bytesConsumed}B`);
      } catch (e) {
        /* ★ 解析失败**不静默**,也**不断连**:
         *   运输层对畸形载荷的纪律与其它路径一致(本文件多处用「宽容」catch)——
         *   一个坏包只该丢它自己,不该杀掉连接。
         *   ⚠️ 但"宽容"不等于"假装没发生" ⇒ 计数 + 原因 + 日志三样都要留。 */
        uplinkRejected += 1;
        lastParseError = e instanceof Error ? e.message : String(e);
        log('uplink', `上行协议包解析失败:${lastParseError}`);
      }
      return;
    }
    /* 未识别的 opcode(如 continuation 0x0):不静默丢 —— 记为一条日志。
       (本服务端不解分片;契约 §13 已记为未覆盖项。) */
    log('frame', `忽略未识别的 opcode=0x${f.op.toString(16)}`);
  }

  /* 服务端主动拒绝:close 帧写完就自己收 TCP。`closed` 置真后收包回调直接早退,
     读不到对端回的 close 帧;只等对端的话 socket 'close' 可能永远不来
     ⇒ 连接滞留 `conns`,已入席的还占着席位。 */
  /* `destroySoon` 要等发送缓冲排空才销毁。对端停止读取时缓冲排不空,socket 'close' 不来,
     而 `closed` 已置真,背压断开也不会再处理它 ⇒ 席位一直占着。到点强制销毁,
     归还席位仍只走 'close' 那一条路径。 */
  const CLOSE_GRACE_MS = 2000;
  /* 半关闭的套接字不一定等得到 `close`(对端不读,或收到 FIN 后不回 FIN),席位就一直不归还。
     到点强制销毁,席位仍由 `close` 事件那条路径归还。拒绝关闭与收到 close 帧两处共用。 */
  function destroyAfterGrace(c: WsConn): void {
    const force = setTimeout(() => c.socket.destroy(), CLOSE_GRACE_MS);
    force.unref();
    c.socket.once('close', () => clearTimeout(force));
  }
  function closeRejected(c: WsConn, code: number, reason: string): void {
    write(c, encodeClose(code, reason));
    c.closed = true;
    destroyAfterGrace(c);
    try { c.socket.destroySoon(); } catch { try { c.socket.destroy(); } catch { /* 已断 */ } }
  }

  function rejectUnconfirmedSeat(c: WsConn): void {
    /* 尚未发 welcome，按异常断线归还原生席位，不把恢复中的身份当主动退房删除。 */
    finishAcceptedSeat(c, false);
    const reason = '未能确认入席，请重新连接';
    helloRejected += 1;
    log('hello', `hello 被拒 code=JOIN_REJECTED:${reason}`);
    writeJsonFrame(c, { t: 'reject', code: 'JOIN_REJECTED', reason });
    write(c, encodeClose(1011, reason));
    c.closed = true;
    conns.delete(c);
    try { c.socket.destroySoon(); } catch { try { c.socket.destroy(); } catch { /* 已断 */ } }
  }

  function onHello(c: WsConn, hello: HelloFrame): void {
    /* 重发不再调用 join，也不能换人、唤醒或刷新已撤权的同一条物理连接。 */
    if (c.closed || c.helloDone || !conns.has(c)) return;
    /* ═══ ★★★ 审计 P0-1:身份 = 服务端签发的**凭证**,不是客户端串 ═══
     *
     * ## 改前的攻击面(实测)
     * ```
     * ws://host/ws?userId=u_owner   + 任意 hello
     * ⇒ declared = 'u_owner' ⇒ room.join({userId:'u_owner'})
     * ⇒ room.ts 的角色判据 input.userId === this.ownerId ⇒ **OWNER**
     * ```
     * 全仓 `token` 被校验 **0** 次(`mintToken` 产出的串只是日志装饰)。
     *
     * ## 改后:三个来源分成"证据"与"声明"两档
     * ```
     * 证据 = ?token=(或 hello.token,若将来客户端带上)  ← 服务端签的,含 userId/roomId/过期
     * 声明 = hello.userId / ?userId=                     ← 客户端自己写的,**只用来与证据比对**
     * ⇒ 声明必须有(否则无从校验),但**声明单独没有任何效力**:
     *   room.join({requireToken:true}) 会先验签,并要求 claims.userId === 声明。
     * ```
     * ## 两个"顺序"是有意的
     * 1 **凭证校验在 join 里,不在本文件** —— 密钥在房间里,运输层没有也不该有
     *   (再造一份校验 = CR-20 的第二份口径)。
     * 2 `c.userId` 只在校验**通过之后**才写 —— 否则被拒的连接在 socket close 时
     *   会带着 `c.userId='u_owner'` 去跑 `room.disconnect('u_owner')`,
     *   那等于给未认证的人一个"踢掉房主"的按钮(同一类缺陷换个门进来)。
     */
    const rawHelloUser = (hello as HelloFrame & { userId?: unknown }).userId; // 接口故意不声明,只在读取处放宽
    const fromHello = typeof rawHelloUser === 'string' && rawHelloUser.length > 0 ? rawHelloUser : null;
    const claimed = fromHello ?? c.urlUserId;
    /* ⚠️ `HelloFrame` **不声明** `token`(理由见 `readTokenFromUrl`:WS-13 §5b-1
       逐字段双向比对)。这里按结构化窄化读:客户端将来真带了就生效,**不宣称**它有。 */
    const helloToken = typeof (hello as { token?: unknown }).token === 'string'
      ? (hello as { token: string }).token : null;
    const token = helloToken ?? c.urlToken;
    if (claimed === null) {
      /* 没有声明就无从比对 ⇒ 拒(旧代码在这里**替客户端编**一个 `c1` 身份,
         那正是"身份由服务端凭空产生"的另一面:编出来的身份也能占席位)。 */
      const reason = '缺少 userId(身份无从校验)';
      helloRejected += 1;
      log('hello', `hello 被拒 code=NO_IDENTITY:${reason}`);
      sendJson(c, { t: 'reject', code: 'NO_IDENTITY', reason });
      closeRejected(c, 1008, reason);
      return;
    }
    /* G106:装了账号口时,声明的 userId 要有会话令牌作证。放在 `room.join` 之前:被拒的连接
       不占席位,`c.userId` 仍是 null,断开时不会踢掉同名的在线玩家。令牌单独用 `session` 字段,
       因为 `token` 会被房间当作进房令牌校验。 */
    if (opts.accounts !== undefined
      && opts.accounts.resolve((hello as { session?: unknown }).session) !== claimed) {
      const reason = '账号会话无效或与 userId 不符,请重新登录';
      helloRejected += 1;
      log('hello', `hello 被拒 code=AUTH_REQUIRED:${reason}`);
      sendJson(c, { t: 'reject', code: 'AUTH_REQUIRED', reason });
      closeRejected(c, 1008, reason);
      return;
    }
    const res = opts.room.join({
      userId: claimed,
      passwordHash: hello.passwordHash ?? null,
      asGuest: hello.asGuest === true,
      /* `undefined`(而非 null)⇒ 与 "客户端给了空串" 区分开;
         `requireToken` 让「缺」与「伪造」都落在 join 的同一条拒绝分支里。 */
      token: token ?? undefined,
      requireToken,
    });
    if (!res.ok) {
      /* ★ WS-FND-134(P2):入场被拒必须带**机器可读的 code**(修前只有中文散文
         `reason`,客户端只能靠比对字符串区分"房满 / 密码错 / token 过期 / 已在线")。
         房间侧给出 `res.code`(见 `JoinResult`);同时**出声**(计数 + 日志)。 */
      const code = res.code ?? 'JOIN_REJECTED';
      const reason = res.reason ?? 'join 失败';
      helloRejected += 1;
      log('hello', `join 被拒 code=${code}:${reason}`);
      sendJson(c, { t: 'reject', code, reason });
      closeRejected(c, 1008, reason);
      return;
    }
    /* ★ 身份**此刻**才落到连接上:join 返回 ok ⇒ 凭证已验过、且 claims.userId === claimed
       (`RoomRuntime.verifyJoinToken` 保证)。在此之前 `c.userId` 保持 null ⇒
       未认证连接的 socket close 不会去 `room.disconnect(声称的 id)`。 */
    c.userId = claimed;
    c.declaredUserId = claimed;
    c.helloDone = true;
    const prior = currentSeatByUser.get(claimed);
    currentSeatByUser.set(claimed, c);
    /* 只有原生 join 成功才能发布换线；此时本连接仍未进入应用广播集。 */
    if (prior !== undefined) revokeSubscription(prior);
    let welcome: Record<string, unknown>;
    try {
      /* welcome 形状不变。先收集其余读数，再于送出前确认真正入席。 */
      welcome = {
        t: 'welcome',
        playerId: claimed,
        roomId: opts.room.id,
        protocolVersion: PROTOCOL_VERSION,
        contentClaim: 'v1-unverified',
        resumed: res.resumed === true,
        collision: opts.room.terrainCollisionOn?.() === true,
      };
    } catch {
      rejectUnconfirmedSeat(c);
      return;
    }
    if (roomSeatState(claimed) !== true || seatOwnerId(c) !== claimed || c.closed || !conns.has(c)) {
      rejectUnconfirmedSeat(c);
      return;
    }
    c.inRoom = true;
    const seatUse=Symbol('accepted raw seat use');
    rawSeatUses.set(c,seatUse);
    if(!requireToken&&token===null&&opts.room.id==='play')ordinaryUnsignedBagDisplays.set(c,seatUse);
    const crabOffer=actualLocalCrabPages.has(c)&&fromHello===null&&claimed===c.urlUserId&&hello.asGuest!==true&&
      opts.room.id==='play'&&typeof opts.room.originalValleyCrabRingsOf==='function'&&
      welcome.collision===true&&hello.originalValleyCrabView===ORIGINAL_VALLEY_CRAB_PINCH.legacyView;
    if(crabOffer)welcome.originalValleyCrabView=ORIGINAL_VALLEY_CRAB_PINCH.legacyView;
    if(!c.closed&&!c.socket.destroyed&&activeSeatUserId(c)===claimed&&rawSeatUses.get(c)===seatUse&&originalTownStorageWelcomeOf(opts.room,claimed)&&
       !c.closed&&!c.socket.destroyed&&activeSeatUserId(c)===claimed&&rawSeatUses.get(c)===seatUse)
      welcome.originalTownOwnStorage=ORIGINAL_TOWN_OWN_STORAGE.version;
    const ordinaryTerrain = captureOrdinaryTerrain(c, claimed, seatUse);
    if (ordinaryTerrain !== null && ordinarySeatCurrent(c, claimed, seatUse)) {
      const negotiated = hello.ordinaryTerrainGeneration === ORDINARY_TERRAIN_GENERATION;
      ordinaryTerrainSeats.set(c, {
        userId: claimed, seatUse, negotiated, seq: 0, stream: 0, ready: null,
        retiredGeneration: null, retirementPending: null, unavailable: false, rootCurrent: ordinaryTerrain.rootCurrent,
        legacyRawRoot: !negotiated && ordinaryTerrain.kind === 'unavailable' &&
          ordinaryTerrain.legacyDelta !== undefined,
      });
      if (negotiated) welcome.ordinaryTerrainGeneration = ORDINARY_TERRAIN_GENERATION;
    }
    const welcomed=writeJsonFrame(c, welcome);
    /* 首次快照:用 room 的 encodeFull 出口 ⇒ **裸字节**(契约 §12.1) */
    /* 首次快照:用 room 的 encodeFull 出口 ⇒ **裸字节**(契约 §12.1)。
       包头那 4 字节 ack 也按**本连接**填(此刻通常 = 0 ⇒ 「还没有 ack」)。 */
    const fullWritable=sendBinary(c, withAckedSeq(
      (opts.room.joinSnapshotFor?.(claimed) ?? opts.room.snapshotFor(claimed)), c.ackedSeq));
    if(crabOffer&&welcomed===true&&fullWritable===true&&activeSeatUserId(c)===claimed&&rawSeatUses.get(c)===seatUse)
      crabReaders.set(c,seatUse);
    /* ★ WS-FND-182:地形**紧跟首帧快照**下发(此刻基线为空 ⇒ 这一轮算出的是**全量**)。
       ⚠️ 不在这里一次发完:一场 192×192 的世界是 148 KB,一次写进 socket 会让
          `socket.write` 连续返回 false ⇒ 刚握手的人被背压判据踢掉。
          这里只发 `TERRAIN_JOIN_BURST_FRAMES` 帧,其余按轮次从队列里排出去
          (见广播循环里的 `pushTerrain`)。 */
    pushTerrain(c, TERRAIN_JOIN_BURST_FRAMES);
    /* ★ WS-FND-188:NPC 表**紧跟地形突发**下发(整张静态表,一帧,仅此一次)。
       顺序上它是最后一步:在此之前客户端还没有 `playerId`(welcome)、
       也没有世界(首帧快照)—— 静态数据早到只能等着,而顺序错时**没有任何东西会红**。 */
    pushNpcFrame(c);
    pushInventory(c);
    pushNpcQuests(c);
    pushMainline(c);
    pushNpcStory(c);
    pushGround(c);
    pushBoss(c);
    /* ★ WS-FND-254:世界钟点也在握手时推一次 ⇒ 重连后的第一帧天色立刻对(不必等下一个 200ms 时间门)。 */
    pushClock(c);
  }

/**
 * 应用一条**移动意图**(2026-11-14)。WASD 驱角色的服务端落点。
 *
 * ## 为什么放在这里而不是"再开一条下行通道"
 *
 * 移动意图是**上行**,与 `hello` 同一条文本分支 —— 分流靠 `t` 字段。
 * 复用的是同一套「剥 tag → 分类 → 解析」的运输层纪律,不新增帧种类。
 *
 * ## 三个判据都**必须出声**(本仓纪律:静默丢弃比报错更坏)
 *
 * ```
 * 1 还没 hello 就发 move ⇒ 丢弃 + log
 *   (没有 userId 就没法应用;而"没 userId 也照收"会让越权路径看不出痕迹)
 * 2 房间没实现 applyMove ⇒ 丢弃 + log
 *   (`WsRoomLike` 是**结构化最小接口**,单机演示房间没有这个方法。
 *    若这里静默 return,「客户端在发、服务端没接」会表现得像网络丢包)
 * 3 数值不合法(NaN / Infinity / 缺字段)⇒ 丢弃 + log
 *   ⚠️ 这一条尤其重要:`NaN` 的比较恒为 false ⇒ 它会**穿过**绝大多数范围检查,
 *      而下游 `checkMove` 的 6.0 值域门正是为它设的。运输层先拦一道,不冲突。
 * ```
 *
 * ⚠️ `applyMove` 抛错时也**不断连**(与畸形载荷同纪律:一个坏动作只该丢它自己),
 * 但必须计数 + 记原因。
 */
/**
 * 应用一条**攻击意图**(2026-11-14)。打怪的服务端落点。
 *
 * 判据与 `onMove` 同规:未 hello / 房间没实现 / 参数非法 ⇒ **丢弃并出声**。
 * 成功时把 `lastAttackReport` 回给客户端(`t:'attackResult'`)——
 * 否则「打中了」与「什么都没发生」在客户端**不可区分**(本仓反复记的静默形态)。
 */
function onAttack(c: WsConn, userId: string | null, msg: { mobId?: unknown; bonus?: unknown; useSkill?: unknown }): void {
  if (userId === null) {
    log('attack', '攻击意图早于 hello ⇒ 丢弃(还没有 userId,无法应用)');
    return;
  }
  const apply = opts.room.applyAttack;
  if (typeof apply !== 'function') {
    log('attack', '本房间没有 applyAttack ⇒ 攻击无处应用(丢弃,不是丢包)');
    return;
  }
  const mobId = typeof msg.mobId === 'string' ? msg.mobId : '';
  if (mobId === '') {
    log('attack', '攻击意图缺 mobId ⇒ 丢弃(没有目标就没有结算)');
    return;
  }
  const bonus = typeof msg.bonus === 'number' && Number.isFinite(msg.bonus) ? msg.bonus : 0;
  /* ★ WS-FND-122:**[Q] 意图位**。只接受字面 `true`(同 `clear` / `confirm`):
     `1` / `'true'` / `{}` 一律当作「没按 Q」—— 技能是能改结算段数的动作,
     不能靠宽松真值判定放行。
     ⚠️ 「这把武器有没有技能」**不在这里判**(这里没有内容表):判据在世界侧
        `attackMobAuthorized` 的闸 0e(没有技能 ⇒ `rejected:'NO_SKILL'`,
        零副作用),回执里照实带回去。 */
  const useSkill = msg.useSkill === true;
  try {
    apply.call(opts.room, userId, bonus, mobId, useSkill);
  } catch (e) {
    log('attack', `applyAttack 抛错(已丢弃该动作,连接保持):${(e as Error).message}`);
    return;
  }
  const report = opts.room.lastAttackReport ?? null;
  sendJson(c, {
    t: 'attackResult', report, mobId, useSkill,
  });
  /* ★ WS-FND-238:击败那一刀的人在回执之后立刻读到「击败了……」那句话(不必等广播循环那道 200ms 的门)。 */
  pushNotice(c);

  // Both confirmed positive hits and confirmed misses can trigger only the ordinary placement refresh.
  if (mobId !== `boss:${jellyId}` || useSkill ||
      typeof report !== 'object' || report === null || Array.isArray(report)) return;
  const own = report as Record<string, unknown>;
  const hpLoss = own.hpLoss;
  const positiveHit = own.hit === true && typeof hpLoss === 'number' && Number.isFinite(hpLoss) && hpLoss > 0;
  const confirmedMissing = own.hit === false && hpLoss === 0 && own.finalDamage === 0 &&
    typeof own.tick === 'number' && Number.isSafeInteger(own.tick) && own.tick >= 0;
  if (own.playerId === userId && own.mobId === mobId && own.useSkill === false &&
      own.outcome === 'OK' && own.rejected === null &&
      own.dodged === false && own.outOfReach === false &&
      (positiveHit || (confirmedMissing && pendingJellyMissRefresh.has(c))) &&
      activeSeatUserId(c) === userId &&
      (positiveHit || pendingJellyMissRefresh.delete(c))) {
    pushBoss(c, jellyId);
  }
}

function onStorefrontAction(c: WsConn, userId: string, msg: unknown): void {
  const ownsSocket = (): boolean => activeSeatUserId(c) === userId;
  if (!ownsSocket()) return;
  const request = readStorefrontRequest(msg);
  if (request === null) {
    sendJson(c, { t: 'actionResult', action: 'BUY_ITEM', ok: false, kind: 'INVALID', reason: '货架请求格式不正确' });
    return;
  }
  const dispatch = opts.room.dispatchWsStorefront;
  const reply = (out: ReturnType<NonNullable<WsRoomLike['dispatchWsStorefront']>>): void => {
    if (!ownsSocket()) return;
    sendJson(c, { ...out, t: 'actionResult', action: 'BUY_ITEM', requestRef: request.requestRef });
    if (request.op === 'BUY' && ownsSocket()) pushInventory(c);
  };
  if (typeof dispatch !== 'function' || typeof opts.room.isSeated !== 'function') {
    reply({ ok: false, kind: 'NOT_IMPLEMENTED', reason: '此房间没有正式货架' });
    return;
  }
  let result: ReturnType<typeof dispatch>;
  try {
    result = dispatch.call(opts.room, userId, request, ownsSocket);
    if (result.ok === true) {
      const e = result.effect;
      const matches = e !== undefined && e.roomId === opts.room.id && e.stallX === request.x &&
        e.stallY === request.y && (request.op === 'CATALOG'
          ? e.kind === 'merchant-catalog' && e.basis === 'observed-not-reserved' && Array.isArray(e.rows)
          : e.kind === 'merchant-purchase' && e.orderId === request.orderId && e.itemId === request.itemId &&
            e.qty === 1 && e.cost === request.expectedUnitCoins && e.charged === true &&
            typeof e.stock === 'number' && Number.isSafeInteger(e.stock) && e.stock >= 0);
      if (result.kind !== 'OK' || !matches) throw new Error('Unconfirmed storefront outcome');
    } else if (result.ok !== false) {
      throw new Error('Unrecognized storefront outcome');
    }
  } catch {
    log('action', '本次货架结果未确认');
    result = { ok: false, kind: 'INTERNAL', reason: '本次结果未确认，请核对背包，不要重复购买' };
  }
  reply(result);
}

/**
 * 应用一条**动作意图**(2026-11-14)。`RoomAction` 的通用上行落点。
 *
 * ## 为什么 `attack` 之外还要单开一条
 * `move` / `attack` 之所以有**专用报文**,是因为它们自带反作弊要判的语义
 * (绝对坐标 + tick / 目标 id)。其余动作是「做一件事」——
 * 放置 / 破坏 / 丢弃 / 拾取 / 合成 / 睡觉 / 布线 / 驯养 … 二十来个,
 * 共用一个泛型通道更省,而且判定与执行**全在 `RoomRuntime.dispatchAction`**
 * (权限 → 世界 → 背包三段都在那一处,不在网络层分叉)。
 *
 * ## 判据(与 `onMove` / `onAttack` 同规)
 * 未 hello / 房间没有 `dispatchAction` / `action` 不是非空字符串 ⇒ 丢弃并出声。
 * 其余**一切结果都回执**(OK / INVALID / PERMISSION / NOT_IMPLEMENTED),
 * 否则客户端分不清「被拒」与「服务器没听见」。
 *
 * ## ⚠️ 未知动作名**也回执**
 * 房间的 `default:` 分支会给出 `NOT_IMPLEMENTED` + 理由 ⇒ 客户端拿到的是
 * "这个动作没有执行层",而不是沉默。这正是 `TASK-96` 那条纪律在网络层的兑现。
 */
function onAction(c: WsConn, userId: string | null, msg: { action?: unknown }): void {
  if (userId === null) {
    log('action', '动作意图早于 hello ⇒ 丢弃(还没有 userId,无法应用)');
    return;
  }
  if (msg.action === 'BUY_ITEM' && Object.hasOwn(msg, 'storefront')) {
    onStorefrontAction(c, userId, msg);
    return;
  }
  const dispatch = opts.room.dispatchAction;
  if (typeof dispatch !== 'function') {
    log('action', '本房间没有 dispatchAction ⇒ 动作无处应用(丢弃,不是丢包)');
    return;
  }
  const action = typeof msg.action === 'string' ? msg.action : '';
  if (action === '') {
    log('action', '动作意图缺 action ⇒ 丢弃(没有动作名就没有执行)');
    sendJson(c, { t: 'actionResult', ok: false, kind: 'INVALID', reason: '缺 action' });
    return;
  }
  const selectedStorageRequest=action==='USE_OWN_CHEST'&&Object.hasOwn(msg,'ownStorage');
  const acceptedStorageSeat=selectedStorageRequest?rawSeatUses.get(c):undefined;
  const storageSeatCurrent=()=>selectedStorageRequest&&acceptedStorageSeat!==undefined&&!c.closed&&!c.socket.destroyed&&
    activeSeatUserId(c)===userId&&rawSeatUses.get(c)===acceptedStorageSeat;
  if(selectedStorageRequest&&!storageSeatCurrent())return;
  let out: unknown;
  try {
    out = dispatch.call(opts.room, userId, action, msg);
  } catch (e) {
    if (action === 'RESET_WORLD') fenceOrdinaryTerrain();
    log('action', `dispatchAction 抛错(已丢弃该动作,连接保持):${(e as Error).message}`);
    /* ★ WS-FND-134(P2):**内部错**必须与"参数/状态不对"分开档 ——
       修前这里回 `kind:'INVALID'`,与真·参数错同码 ⇒ 客户端(与排障的人)
       把"服务端执行抛错"读成"我发错了",而两者的修法完全不同。 */
    if(selectedStorageRequest&&!storageSeatCurrent())return;
    sendJson(c, { t: 'actionResult', action, ok: false, kind: 'INTERNAL', reason: '服务端执行抛错' });
    return;
  }
  if (action === 'RESET_WORLD') fenceOrdinaryTerrain();
  /* 回执里带 `action`:一个连接可能连着发多个动作,回执必须能对上号
     (否则客户端"我发的是哪个"只能靠猜)。 */
  // The selected reply can carry private drawer rows. Only the exact
  // actual currently proven Room outcome may send its positive rows.
  // A missing/changed proof is a correlated unknown, never a no-write
  // refusal for a potentially committed prior request.
  let wireOutcome=out;
  let selectedPositive=false;
  if(selectedStorageRequest){
    if(!storageSeatCurrent())return;
    const requested=readOriginalTownOwnStorageRequest(msg);
    const unknownStorage=()=>({ok:false,kind:'INVALID',reason:'本人仓储结果待核，不要重做',
      ...(requested===null?{}:{effect:{kind:ORIGINAL_TOWN_OWN_STORAGE.kind,owner:userId,room:'play',
        siteId:ORIGINAL_TOWN_OWN_STORAGE.siteId,x:ORIGINAL_TOWN_OWN_STORAGE.x,y:ORIGINAL_TOWN_OWN_STORAGE.y,
        op:requested.op,ref:requested.ref,state:'unknown'}})});
    const rawResult=out!==null&&typeof out==='object'?out as Record<string,unknown>:null;
    if(rawResult===null||rawResult.ok!==true&&rawResult.ok!==false)wireOutcome=unknownStorage();
    else if(rawResult.ok===true||rawResult.effect!==undefined){
      const exactReply=readOriginalTownOwnStorageReply({action,...rawResult});
      const matches=exactReply!==null&&requested!==null&&exactReply.owner===userId&&exactReply.ref===requested.ref&&exactReply.op===requested.op;
      const privateData=exactReply!==null&&('rows' in exactReply||'priorRef' in exactReply||'revision' in exactReply);
      if(!matches||privateData&&!originalTownStorageVerifiedActorOf(opts.room,userId)||
         rawResult.ok===true&&!provesOriginalTownStorageInventory(opts.room,userId,out))wireOutcome=unknownStorage();
      else selectedPositive=rawResult.ok===true;
    }
    if(!storageSeatCurrent())return;
  }
  const resultSent=sendJson(c, { t: 'actionResult', action, ...(wireOutcome as Record<string, unknown>) });
  // The selected one-shot may only follow a genuine writable result send.
  // False can mean accepted backpressure, not absent delivery; leave the
  // actual cold receipt for explicit readback, never re-send or force close.
  if(selectedStorageRequest&&(!resultSent||!storageSeatCurrent()))return;
  if (activeSeatUserId(c) !== userId) return;
  const ownStorageTail=selectedPositive&&storageSeatCurrent()?takeOriginalTownStorageInventory(opts.room,userId,out):null;
  if(selectedStorageRequest&&!storageSeatCurrent())return;
  if(ownStorageTail!==null&&storageSeatCurrent()){
    const inv=ownStorageTail.inventory;
    // Genuine full original bag even if its ordinary signature is the same.
    // Only a true writable selected tag send updates the old dedup signature.
    if(sendJson(c,{t:'inventory',items:inv.items,capacity:inv.capacity,
      ...(inv.names===undefined?{}:{names:inv.names}),originalTownOwnStorage:ownStorageTail.proof})&&storageSeatCurrent())
      c.inventorySig=JSON.stringify(inv);
  }else pushInventory(c,selectedStorageRequest||action==='USE_OWN_CHEST'||action==='OPEN_CHEST');
  if(selectedStorageRequest&&!storageSeatCurrent())return;
  pushNpcQuests(c);
  pushMainline(c);
  pushNpcStory(c);
  pushGround(c);
  pushBoss(c);
  if (activeSeatUserId(c) !== userId||selectedStorageRequest) return;
  try {
    opts.onActionDone?.({
      userId, action, payload: msg as Record<string, unknown>,
      outcome: out as Record<string, unknown>,
      reply: (frame) => { sendJson(c, frame); },
    });
  } catch (e) {
    log('action', `onActionDone 抛错(回执已发,不影响连接):${(e as Error).message}`);
  }
}
function onMove(c: WsConn, userId: string | null, msg: {
  tick?: unknown; x?: unknown; y?: unknown; z?: unknown;
  speedMul?: unknown; seq?: unknown; jump?: unknown;
}): void {
  if (userId === null) {
    log('move', '移动意图早于 hello ⇒ 丢弃(还没有 userId,无法应用)');
    return;
  }
  const apply = opts.room.applyMove;
  if (typeof apply !== 'function') {
    log('move', '本房间没有 applyMove ⇒ 移动意图无处应用(丢弃,不是丢包)');
    return;
  }
  const parsed = parseMoveIntent(msg);
  if (!parsed.ok) {
    log('move', `移动意图被拒(${parsed.reason})⇒ 丢弃`);
    return;
  }
  const intent = parsed.intent;
  try {
    const rawSeatUse = rawSeatUses.get(c);
    const verdict = (rawSeatUse !== undefined && typeof opts.room.leaveRawSocket === 'function'
      ? apply.call(opts.room, userId, intent, rawSeatUse)
      : apply.call(opts.room, userId, intent)) as
      | { allowed?: boolean; worldRejected?: boolean; corrected?: { x: number; y: number; z: number } }
      | null
      | undefined;
    if (activeSeatUserId(c) !== userId) return;
    /* ★ 第十轮 P2:`worldRejected` 的**出口**。修前该字段在运输层零消费:
       客户端只拿到「被纠正」,分不出「世界侧回退到权威坐标(原地不动)」
       与「反作弊拒绝」——两者同形。这里把它单独下发,code 给出稳定档位,
       客户端据 `code==='WORLD_REJECTED'` 与反作弊拒绝分开读(至少日志/状态)。

       ★ WS-FND-300:两种拒收的回执**都带 `seq` 与 `corrected`**,客户端据此把预测基准重锚到权威
       (`LocalPredictor.onRejected`)。修前 AC 拒收什么都不发、而下面的 ack 照推进 ⇒ 客户端的上行位置
       = 权威 + 在途命令步长,一旦有一包被拒就永远 ≥ 2 步 > 单包上界(1.6 步)⇒ 包包 `AC:TELEPORT`
       的吸收态(复活 / 击退后「客户端每秒上行 24~33 条、服务端位置不动」,实测见 WS-FND-300 判据)。
       AC 拒收用**独立的 code `AC_REJECTED`**(不复用 `WORLD_REJECTED`):两档必须可区分
       (WS-FND-141-6 的负对照只数 `WORLD_REJECTED`)。`kind` 仍是 `MOVE` ⇒ 只留痕、不把会话打成
       failed(`session.ts` 的 reject 分支按 `kind` 判,WS-FND-179-10)。`verdict.allowed` 缺席(老世界源 /
       桩房间)按「未拒绝」处理,只有明确的 `allowed === false` 才算 AC 拒收。 */
    if (verdict !== null && verdict !== undefined && verdict.worldRejected === true) {
      sendJson(c, {
        t: 'reject',
        kind: 'MOVE',
        code: 'WORLD_REJECTED',
        reason: '世界侧拒收本次移动 ⇒ 回退到权威坐标(不是反作弊拒绝)',
        seq: intent.seq,
        corrected: verdict.corrected ?? null,
      });
    } else if (verdict !== null && verdict !== undefined && verdict.allowed === false) {
      sendJson(c, {
        t: 'reject',
        kind: 'MOVE',
        code: 'AC_REJECTED',
        reason: '反作弊拒收本次移动 ⇒ 回退到权威坐标(不是世界侧拒收)',
        seq: intent.seq,
        corrected: verdict.corrected ?? null,
      });
    }
    /* ack 只在**应用成功之后**推进 —— 抛错那条路径不该被记成"服务端处理过了",
       否则客户端会把一条从未生效的命令剪掉(那段位移再也补不回来)。
       ★ 推进的是**本连接**的账(`c.ackedSeq`):多连接不许互相冒充。 */
    /* ★ 审计 P3-6:推进前**再拒一次**非法 seq(不是重复 parse 的检查,而是
       给"绕开 `parseMoveIntent` 的调用方"兜底 —— 例如将来另一个入口直接组 intent)。
       非法 ⇒ 不推进(账本保持不变),并在日志里点名;绝不把回绕值记成 ack。 */
    if (intent.seq !== undefined) {
      if (!(intent.seq >= 0 && isValidAckedSeq(intent.seq))) {
        log('move', `ack 拒收:seq=${String(intent.seq)} 不在 0..${MAX_ACKED_SEQ}(不推进 ack,移动已应用)`);
      } else if (intent.seq > c.ackedSeq) {
        c.ackedSeq = intent.seq;
      }
    }
  } catch (e) {
    log('move', `applyMove 抛错(已丢弃该动作,连接保持):${(e as Error).message}`);
  }
}

  /* ── 32Hz 广播循环 ──
   * ★ WS-FND-161(P2)「广播顺序 / 有界」在这一段里的三条依据:
   * ```text
   * 1 **成员**:先 `syncSubscriptions()` 与房间席位表核对 ⇒ 广播集里
   *   不会有"连着但已被踢"的人(修前只有 `helloDone && !closed`)。
   * 2 **顺序**:`room.step()` 每帧**只算一次**,同一份 payload 按 `conns`
   *   的插入序逐连接发 ⇒ 同一连接收到的帧序 = `step()` 的调用序,
   *   不会被"某条连接的背压"打乱(见 `write`:从不阻塞、从不 await)。
   * 3 **有界**:进来的连接数由 `MAX_PENDING_HELLO_CONNS` + `HELLO_TIMEOUT_MS`
   *   卡住,单连接积压由 `BACKPRESSURE_DISCONNECT_STRIKES` 卡住 ⇒
   *   "广播集大小"与"每条连接的排队量"都不再是无界的。
   * ``` */
  const broadcastFrame = (send: boolean): void => {
    /* ★ WS-FND-161(P1-3):**每一帧**先核对席位 —— 被踢者从下一帧起就不再收帧。
       ⚠️ 放在 `step()` 之前:否则被踢者还会多收本帧(而"下一帧"是判据的口径)。 */
    syncSubscriptions();
    let payload: Uint8Array;
    try {
      const readers:{actorId:string;seatUse:symbol}[]=[];
      if(opts.originalValleyCrabPageOrigin!==undefined){
        for(const c of conns){
          const seatUse=crabReaders.get(c);
          if(seatUse===undefined||seatUse!==rawSeatUses.get(c))continue;
          const actorId=activeSeatUserId(c);
          if(actorId!==null)readers.push({actorId,seatUse});
        }
      }
      const base=send?prevState:null;
      payload=readers.length===0?opts.room.step(base):opts.room.step(base,readers);
    } catch (e) {
      log('step', `step 抛错:${(e as Error).message}`);
      return;
    }
    /* 补帧到此为止:世界已推进,`prevState` 不动 ⇒ 下一次下发的差量从上次发出的状态算起。 */
    if (!send) return;
    fenceOrdinaryTerrain(); // O(1) root checks; ordinary 200ms chunk reads stay separate.
    if (payload.byteLength > 0) {
      /* ★★ D-14:包头那 4 字节 ack 是**每连接**的量,而 `step()` 只算一次、
         一份字节要发给所有人 ⇒ 逐连接重写它(拷贝,不动 `payload` 本体)。 */
      for (const c of conns) {
        if (!isBroadcastTarget(c)) continue;
        /* ★ WS-FND-161(P1-2):返回值(= 可写性)被**消费** —— 记账在 `write` 里
           (`writeBackpressure`)。这里**不**据它做分支:false 不是丢帧,
           而是"已排队 + 可能触发了断开",处置只有一处(`write`)。 */
        const writable=sendBinary(c,withAckedSeq(payload,c.ackedSeq));
        // false can also mean the original frame was queued with backpressure.
        // Never retry that frame or append the optional view on that uncertain turn.
        if(writable===true)pushOriginalValleyCrabRings(c);
      }
      framesSent += 1;
      lastFrameBytes = payload.byteLength;
    }
    /* ══════ ★ WS-FND-182:地形下行(与快照**分开的一条通道**、**分段节流**) ══════
     *
     * ## 为什么在 `payload.byteLength > 0` **之外**
     * 差量快照"本帧没变"与"地形有块变了"是两件独立的事:一次搬砖可能只改地形
     * (实体一个没动 ⇒ `step` 返回空 ⇒ 快照那一段整段跳过),而块必须发出去。
     * 反过来也成立(玩家在跑但没人动地形 ⇒ 这里 `nextTerrainAtMs` 门一挡就跳过)。
     *
     * ## 门的顺序(先时间、后连接)
     * ```text
     * 1 时间门:nowMs >= nextTerrainAtMs 才继续 —— 否则连"问世界要 delta"都不做
     *           ⇒ 32Hz 的循环最多 5Hz 碰一次地形(见 TERRAIN_RESEND_MIN_INTERVAL_MS)
     * 2 成员门:只给广播集里的人(isBroadcastTarget)—— 被踢者不再收块
     * 3 每人每轮最多 TERRAIN_FRAMES_PER_WINDOW 帧(其余留在连接自己的队列里)
     * ```
     * ## 为什么用 `Date.now()` 而不是别的时钟
     * 这条门只回答"距上次碰地形过了多久",它**不参与**任何世界推进
     * (`room.state.meta.tick` / `WorldSim.frame` / 反作弊的 `s.lastTick` 三个时钟
     * 互不联动,见 `step()` 里的长注释)。把一个世界钟塞进来会让"节流"与
     * "世界帧"耦合 —— 那是三个时钟混写那一类缺陷的入口。 */
    const nowTerrainMs = Date.now();
    if (nowTerrainMs >= nextTerrainAtMs) {
      nextTerrainAtMs = nowTerrainMs + TERRAIN_RESEND_MIN_INTERVAL_MS;
      const npcNow = makeNpcFrame();
      for (const c of conns) {
        if (!isBroadcastTarget(c)) continue;
        pushTerrain(c, TERRAIN_FRAMES_PER_WINDOW);
        pushInventory(c);
        pushNpcQuests(c);
        pushMainline(c);
        pushNpcStory(c);
        pushGround(c);
        pushBoss(c);
        pushNotice(c);
        /* ★ WS-FND-254:世界钟点与背包 / 地面物品同一个时间门(约 5Hz);不做「没变就不发」,理由见 `pushClock`。 */
        pushClock(c);
        if (npcNow !== null) pushNpcUpdate(c, npcNow);
      }
    }
    /* ★★★ 基准快照**无条件**更新 —— 这一行是引导期的关键。
     *
     * ## 我第一版写错的地方(实测复盘)
     * ```
     * 第一版:只在上面的 `if (payload.byteLength > 0)` **里面**更新 prevState。
     * ⇒ 第一次 step(null) 必然返回**空**(`prevSnapshot === null` ⇒ 空 Uint8Array)
     * ⇒ 那个分支进不去 ⇒ prevState **永远是 null**
     * ⇒ 此后每一帧都走 step(null) ⇒ **永远返回空** ⇒ `framesSent` 恒 0
     * ⇒ 症状:连接成功、welcome 收到、房间有人 —— **但世界一个字节都收不到**,
     *   而且**不报任何错**(服务端认为"本 tick 无差量")。
     * ```
     * ## 为什么必须无条件
     * ```
     * `step(prev)` 的语义是「相对 prev 的差量」。第一帧 prev=null 时它
     * **故意**返回空(见 room.ts:1154)—— 那不是"编码失败",是"还没有基准"。
     * ⇒ 所以基准的推进**与"这帧发不发得出去"无关**:
     *   哪怕本帧没发给任何人,基准也必须走到当前世界,
     *   否则下一帧算出的差量会是"从创世到现在的全部差异"(量级错误)。
     * ⇒ 参考实现同款(`room.colyseus.ts:162` 无条件 cloneState)。
     * ```
     * ## ⚠️ 顺序:必须在 `step()` **之后** clone
     * ```
     * 若在 step() 之前 clone ⇒ 基准 = 上一帧的世界,而 step 已经推进过它
     * ⇒ 差量会比实际少一帧的位移(客户端位置**永久滞后一帧**)。
     * 这类错误不报错,只是慢一点。
     * ``` */
    try { prevState = opts.room.cloneState(); } catch { prevState = null; }
    /* ★ 0 字节 ⇒ 上面整段跳过(契约 §12.3):
       不重试、不补发 —— 那会改变协议语义。 */
  };
  /* ★ WS-FND-880:定时器迟到欠下的帧要补上。反作弊按房间帧数发移动额度(每帧一包),客户端按墙钟发包,
     而 `setInterval` 迟到后不补拍 ⇒ 房间帧少于客户端包数 ⇒ 诚实玩家被判超限。
     (四客户端 240 秒实测:各发约 7670 包,循环只跑 7398 次,每人 214~289 次 `AC_REJECTED`。)
     补的帧**只推进世界、不下发**,本次回调末尾那一帧的差量一次带齐:连发会让卡顿的连接
     一口气吃满 `BACKPRESSURE_DISCONNECT_STRIKES` 被踢。
     两道上限:欠账最多记 `MAX_FRAME_CATCHUP` 帧(长停顿不追几百帧);一次回调里补帧约花满一个帧长
     就停(单帧本身就慢时不能越补越久、把上行一直堵着)。提前触发最多抵一帧。 */
  const MAX_FRAME_CATCHUP = 8;
  let owedMs = 0;
  let lastFrameAtMs = performance.now();
  const timer = setInterval(() => {
    const nowMs = performance.now();
    owedMs = Math.max(-frameMs, Math.min(owedMs + nowMs - lastFrameAtMs - frameMs, MAX_FRAME_CATCHUP * frameMs));
    lastFrameAtMs = nowMs;
    while (owedMs >= frameMs && performance.now() - nowMs < frameMs) {
      owedMs -= frameMs;
      broadcastFrame(false);
    }
    broadcastFrame(true);
  }, frameMs);
  if (typeof timer.unref === 'function') timer.unref();

  await new Promise<void>((resolve) => {
    if (opts.loopbackOnly === true) server.listen(port, '127.0.0.1', resolve);
    else server.listen(port, resolve);
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr !== null ? addr.port : port;

  return {
    port: actualPort,
    connCount: (): number => [...conns].filter((c) => c.helloDone && !c.closed).length,
    framesSent: (): number => framesSent,
    lastFrameBytes: (): number => lastFrameBytes,
    /* ★ WS-FND-182:地形通道的三个读数(与 `framesSent` / `lastFrameBytes` 并列,不混用)。 */
    terrainFramesSent: (): number => terrainFramesSent,
    lastTerrainBytes: (): number => lastTerrainBytes,
    terrainErrors: (): number => terrainErrors,
    /* ★ WS-FND-188:NPC 通道的两个读数(与地形那三个并列 —— 两条通道分开计)。 */
    npcFramesSent: (): number => npcFramesSent,
    npcFrameErrors: (): number => npcFrameErrors,
    npcUpdatesSent: (): number => npcUpdatesSent,
    groundFramesSent: (): number => groundFramesSent,
    bossFramesSent: (): number => bossFramesSent,
    npcQuestsFramesSent: (): number => npcQuestsFramesSent,
    mainlineFramesSent: (): number => mainlineFramesSent,
    noticeFramesSent: (): number => noticeFramesSent,
    clockFramesSent: (): number => clockFramesSent,
    lastUplink: (): Uint8Array | null => lastUplink,
    /* ★ 2026-11-14(分片 2)上行解析的累计计数 + 最近结果。
       两个计数**分开** ⇒ 可分别断言"该接的接住了 / 该拦的拦住了"。 */
    uplinkParsed: (): number => uplinkParsed,
    uplinkRejected: (): number => uplinkRejected,
    lastParsedPacket: (): DecodedPacket | null => lastParsedPacket,
    lastParseError: (): string | null => lastParseError,
    /* ★ WS-FND-132(P1):帧层拒收的累计计数 + 最近原因(见 handle 类型上的说明)。 */
    frameRejected: (): number => framesRejected,
    lastFrameError: (): string | null => lastFrameError,

    /* ★ WS-FND-134(P1/P2):三处**失败出口**的计数。
       ⚠️ 它们与日志行数是**两个判据**:日志证明"说出来了",计数证明"发生过几次"
       —— 只断言其中一个时,"把 log 注释掉"与"把计数删掉"两种走样各自不可见。 */
    helloRejected: (): number => helloRejected,
    writeErrors: (): number => writeErrors,
    logLines: (): number => logLines,
    /* ★ WS-FND-161:连接侧四项的读数(**五个数各自单调,不合并**)。
       ⚠️ `broadcastTargets()` 与 `connCount()` 的差就是「连着但不在房里的人」
         (被踢者)⇒ 判据可以直接问"他还在收帧吗",不必读代码猜广播条件。 */
    helloPending: (): number => countPending(),
    handshakeTimeouts: (): number => handshakeTimeouts,
    pendingHelloRejected: (): number => pendingHelloRejected,
    writeBackpressure: (): number => writeBackpressure,
    backpressureDrops: (): number => backpressureDrops,
    broadcastTargets: (): number => countBroadcastTargets(),
    seatsRevoked: (): number => seatsRevoked,
    /* ★ D-14(2026-11-17):**每连接**的"已应用成功的最高客户端命令序号"。
       与 `uplinkParsed`(报文解析成功)分开计 —— 这是"这条命令生效了"。
       它同时是下行包头 `ackedSeq` 的真值来源(见广播循环)。
       ⚠️ 语义曾经是"全局最高"(多连接互相冒充),现已按连接取。 */
    lastAckedSeqFor: (userId: string): number => {
      const c = currentSeatByUser.get(userId);
      return c !== undefined && activeSeatUserId(c) === userId ? c.ackedSeq : -1;
    },
    /* ★ 鉴权入口的服务端半:转调房间的签发能力(见 `WsServerHandle.issueToken`)。 */
    issueToken: (userId: string, ttlMs?: number): string => {
      const issuer = opts.room.issueJoinToken;
      if (typeof issuer !== 'function') {
        /* 显式失败:返回一个假凭证会让人以为身份已经验过了 —— 比不可用更糟。 */
        throw new Error('本房间没有 issueJoinToken ⇒ 无法签发加入凭证(鉴权不可用)');
      }
      return ttlMs === undefined
        ? issuer.call(opts.room, userId)
        : issuer.call(opts.room, userId, ttlMs);
    },
    /* ★ 模拟异常掉线:destroy 底层 socket(**不发 close 帧**)。
       (原注释见下方:`dropConnectionsForTest` 让"异常断开"与"主动退房"可分别构造。)
       服务端侧看到的与"客户端掉网"完全一致 ⇒ 走 `disconnect` 分支。 */
    dropConnectionsForTest: async (): Promise<void> => {
      for (const c of [...conns]) {
        try { c.socket.destroy(); } catch { /* 已断 */ }
      }
      /* 等 socket 'close' 事件跑完(它是异步的) */
      await new Promise<void>((resolve) => { setTimeout(resolve, 30); });
    },
    close: async (): Promise<void> => {
      clearInterval(timer);
      for (const c of conns) {
        write(c, encodeClose(1001, 'server shutdown'));
        try { c.socket.destroy(); } catch { /* 已断 */ }
      }
      conns.clear();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    },
  };
}

/** 协议版本 —— 与 shared/net/delta.ts 的 PROTOCOL_VERSION 同值(**3**)。
 *  ⚠️ 这个**常量**刻意不 import delta.ts:常量重复的代价是"两个数要一致",
 *     而它由 WS-13 §6-1 的 `welcome.protocolVersion` 断言、
 *     以及 WS-FND-14 FND14-8(两个独立模块必须同值)钉住。
 *  ★ 2026-11-14(分片 2)订正:上一句原写「本服务端是运输层,不该依赖协议内容」——
 *     那个理由**只对常量成立,对解析器不成立**。运输层现在**确实** import 了
 *     `decodePacket`(见文件头 import 处的长注释):
 *     常量可复制(有断言钉住一致性),**解析逻辑不可复制**(没有任何断言能钉住
 *     "两份实现永远等价")。WS-13 §5「不造第二份口径」正是这条纪律的出处。
 *  ★ 2026-11-17(D-14 / 方案 A):1 → **3**(包头加 4 字节 `ackedSeq`)。
 *     跳过 2 的理由见 `shared/net/delta.ts`:`FRAME_BINARY === 0x02` 会撞值。 */
export const PROTOCOL_VERSION = 3;

/**
 * 客户端权威状态存储 —— **唯一**持有 `RoomState` 的地方。
 *
 * ## 职责(只有两件)
 *
 * 1. 持有当前权威状态
 * 2. 把服务端来的字节**解包 → 合入 → 换掉**
 *
 * **不做**的事:不碰 WebSocket(`session.ts`)、不碰 three(`boot.ts`)、不碰预测(`prediction.ts`)。
 *
 * ## 为什么搬进这里,而不是继续用 boot.ts 里的局部变量
 *
 * 接线前 `boot.ts` 用 `playerGx/playerGy` 两个局部量当"玩家位置"(从 `pan` 抄来,见 S1 注释)。
 * 那是**客户端自己的推测**,不是权威。现在权威只有一个来源:服务端编码的字节流。
 * ⇒ 状态必须**离开渲染层**才能被测试断言(渲染层含三方 `three`,不可测)。
 *
 * ## ★ 两个实测出来的坑,都在本题内处理
 *
 * ### 1 `applyPacket` **返回新对象**,不改入参
 * 实测(`shared/net/delta.ts:452` `const out = cloneRoomState(base);`):
 * 调用 `applyPacket(s, pkt)` 而**不接返回值** ⇒ `s` 一点没变、**不报错**。
 * ⇒ 本模块的 `apply()` 只在这一处调用,并**必须**把返回值写回。
 *
 * ### 2 「0 字节」**不是**坏包
 * 实测:`RoomRuntime.step(null)` 在 `prevSnapshot` 为 null 时
 * 返回 `new Uint8Array(0)`(`server/src/net/room.ts:1154`)——
 * 语义是「本 tick 没有可发的差量」,**是协议的一部分**,不是损坏数据。
 * 而 `decodePacket(new Uint8Array(0))` 会**抛异常**(实测:"报文截断:需要 1 字节,剩余 0")。
 * ⇒ 所以 **0 字节必须在解码前被跳过**。跳过逻辑写在 `apply()` 里(而非散在调用方),
 *   并有一条 WS-12 判据钉住它 —— 否则有人"顺手"删掉这行,没人会发现。
 *
 * ## 分工:谁负责什么
 * ```
 * session.ts    收字节 ⇒ 调 store.apply(bytes) ⇒ 拿到 ApplyResult 决定是否重画
 * state_store   解包 / 合入 / 跳过空帧 / 记录错误 —— 不抛,把结果**返回**给调用方
 * boot.ts       读 store.state(经 telegraphCenterOf)画预警圈
 * ```
 * 「不抛」是刻意的:坏包会来(网络就是这样),一次坏包不该打断渲染循环。
 * 但**也不静默**:错误计数与最近一条原因都留在 `ApplyResult` / `lastError` 里,可被断言。
 */

import {
  PacketOp,
  applyPacket,
  decodePacket,
  type DecodedPacket,
} from '../../../shared/net/delta.ts';
import { EntityKind, type RoomState } from '../../../shared/types/wire.ts';

/**
 * 空 base —— **与 `wire.ts` 的 `RoomState` 结构手工对齐**。
 *
 * ## 为什么是字面量,而不是 `createRoomState()`
 *
 * 实测:`createRoomState` 属于「**留在 server 的 16 个**」之一 ——
 * `shared/types/wire.ts` **没有它**(`cloneRoomState` 有)。客户端拿不到。
 * ⇒ 客户端只需要 `RoomState` 的**形状**(`applyPacket` 只用它做 `cloneRoomState`),
 *   **不需要**那个工厂。所以用字面量是正解,不是绕过。
 *
 * ## ⚠️ 已知代价(记在案,并有判据兜底)
 *
 * 这个字面量**手工**镜像了 `wire.ts` 的结构 ⇒ 协议加字段时它会**静默缺字段**。
 * ⇒ `tests/WS-12.test.ts` 有一条判据:
 *    「空 base 的键集 == 一个**真实** `RoomState` 的键集」(行为判据,不读源码文本)。
 * ⇒ 长期看 `createRoomState` 可能也该上移(已作为待裁项报 Lead)。
 */
export function emptyRoomState(): RoomState {
  return {
    roomId: '',
    meta: { tick: 0, chunkVersions: {}, partyMode: 0, partyTimer: 0, scoreA: 0, scoreB: 0 },
    players: [],
    wildlife: [],
    bosses: [],
  };
}

/**
 * `apply()` 的结果。调用方**按它决定**要不要重画,不靠副作用。
 */
export interface ApplyResult {
  /** 状态是否真的变了(跳过空帧、解码失败、丢弃旧帧时为 false)。 */
  changed: boolean;
  /** 帧号(`meta.tick`);未变时保持上一个值。 */
  tick: number;
  /**
   * 本次为何跳过 / 失败;正常合入时为 `null`。
   *
   * ★ WS-FND-113 新增 `'stale-frame'`:差量帧**比当前状态旧** ⇒ 丢弃。
   * 它与 `'empty-frame'` 都"不是错误",但**成因完全不同**
   * (一个"本 tick 无差量"、一个"这帧来晚了")⇒ 必须分开计数,否则
   * 掉线与抖动在账上同形,正是本仓记过的「症状名 ≠ 成因名」。
   */
  skipped: 'empty-frame' | 'decode-failed' | 'stale-frame' | null;
  /** `skipped === 'decode-failed'` 时的原因文本(便于诊断与断言)。 */
  error?: string;
  /**
   * ★ D-14:本帧包头带回的 `ackedSeq`(服务端**已应用**到的客户端命令序号,
   * `-1` = 本帧没带 ack)。跳过、失败或只作未握手预览时为 `null`。
   * 这是获准接收的本帧包头读数，不是历来收到的最高值(见 `ClientStateStore.lastAckedSeq`)。
   */
  ackedSeq: number | null;
}

export class ClientStateStore {
  private state_: RoomState = emptyRoomState();
  /** 本地玩家 id —— 由握手(`session.ts` 的 `hello`)告知;未知为空串。 */
  private localId_ = '';
  private decodeErrors_ = 0;
  private emptyFrames_ = 0;
  /**
   * ★ WS-FND-113:被**单调门**丢弃的旧帧数。
   *
   * 与 `emptyFrames_` / `decodeErrors_` **分开计**:三种"没合入"的成因不同
   * (本 tick 无差量 / 坏包 / 这帧来晚了)。混成一个数就再也分不出
   * 「网络乱序」与「重连重放」,而这两者的处置完全不同(见 `apply` 的单调门)。
   */
  private staleFrames_ = 0;
  private lastError_: string | undefined;
  /**
   * ★ D-14:本物理连接的最高 `ackedSeq`(`-1` = 还没收到过任何 ack)。
   *
   * ## 为什么它住在 store 而不是 session
   * 它是**解码结果的一部分**(`decodePacket` 的字段)，落账只在这里发生；
   * `session.ts` 只依据实际连接选可发布的范围，不读写 ACK 包头。
   *
   * ## 它的消费方
   * `main.ts` 每 tick 把它喂进 `LocalPredictor.onAuthoritative({ackedSeq})`,
   * 由预测器剪 `pending`。**不许**在客户端另外造一个 ack(那会让
   * "剪枝真的发生"变成一条本地可以伪造的断言 —— 见 WS-FND-63 的负对照)。
   */
  private ackedSeq_ = -1;
  /**
   * ★ WS-FND-334(G43):`state_` 是否缺当前连接的本人权威姿态。
   * 旧状态与本代尚未确认本人的预览都可以显示，但不能用于播种。
   *
   * 为什么要有它:重连时 `state_` 不能清空(`boot.ts` 的渲染循环每帧直接读它,清空会让整个世界闪空一下),
   * 可里面的本地玩家位置是旧连接最后一帧的;预测链若拿它播种并上行,服务端新刚体在出生点,
   * 就是一个几十格的跳变包(`AC:TELEPORT`)。⇒ 预测链读姿态前先看这一位。
   * 只有合入允许发布本人姿态的帧才可撤掉标记；全新 store 为假(首连前没有旧视图)。
   */
  private authorityStale_ = false;

  /** 可渲染状态，是否含当前本人姿态见 `authorityStale`。只读，调用方不得就地修改。 */
  get state(): RoomState {
    return this.state_;
  }

  get localPlayerId(): string {
    return this.localId_;
  }

  /** 坏包计数(供自检与 WS-12 断言)。 */
  get decodeErrors(): number {
    return this.decodeErrors_;
  }

  /** 被跳过的空帧计数。 */
  get emptyFrames(): number {
    return this.emptyFrames_;
  }

  /** ★ WS-FND-113:被单调门丢弃的旧帧(差量帧 tick 未前进)计数。 */
  get staleFrames(): number {
    return this.staleFrames_;
  }

  get lastError(): string | undefined {
    return this.lastError_;
  }

  /** ★ D-14:本物理连接已获准接收的最高 ACK；`-1` = 尚无确认。不代表本人姿态已就绪。 */
  get lastAckedSeq(): number {
    return this.ackedSeq_;
  }

  /**
   * ★ WS-FND-334(G43):为真时不可从 `state_` 取本人权威姿态，即使此线已有 ACK。
   */
  get authorityStale(): boolean {
    return this.authorityStale_;
  }

  /** 握手拿到自己的 id 时调一次。空串表示未知(圆心会因此返回 `null`)。 */
  setLocalPlayerId(id: string): void {
    this.localId_ = id;
  }

  /**
   * ★ WS-FND-333(G41)+ WS-FND-334(G43):**新连接边界**专用的显式复位 —— 只有 `session.ts` 在
   * `open` 事件里(`epoch += 1` 之后、`onOpen` 之前)调,别处不许调。
   *
   * 做两件事:
   * 1 `ackedSeq_` 回到 `-1`。服务端新连接的 ack 从 -1 重新开始、客户端命令序号从 1 重来,
   *   留着旧连接的最高 ack,预测器的「`a > acked` 才剪队列」会被压住,直到新序号追上旧 ack
   *   (期间待确认队列卡满、预测被周期性重锚、玩家走得慢)。
   * 2 `authorityStale_` 置真:`state_` 里还是旧连接最后一帧(见 `authorityStale_` 的说明)。
   *
   * ⚠️ 与 `apply` 里的「只进不退」**不矛盾**:那道门防的是**同一条连接内**乱序帧的 ack 倒退
   * (WS-FND-113-12 钉着),这里是**连接换代**,两件事不是一件事 ⇒ 不放宽那道门,另开一个显式入口。
   * ⚠️ 原地复位而不是换对象:`boot.ts` 的 `authority` 是闭包常量、渲染层直接读它;换对象会出现
   * 「字节写进 A、渲染读 B」。`state_` 也不清:清空会让重连瞬间整个世界闪空。
   */
  resetForNewConnection(): void {
    this.ackedSeq_ = -1;
    this.markPoseStale();
  }

  /** 重新等待本人的完整姿态，不动本物理连接的 ACK 或绘制状态。 */
  markPoseStale(): void {
    this.authorityStale_ = true;
  }

  /**
   * 合入一帧字节。**不抛** —— 坏包记为 `decode-failed` 并计数。
   *
   * `bytes` 为 `null` 视作空帧(WebSocket 的 `message` 事件在
   * `binaryType` 收到空负载时可能给出空 `ArrayBuffer`,见 `session.ts`)。
   * 独立调用默认信任已选定的状态流。Session 则按实际欢迎与本人 FULL 证据区分：
   * `connection-ack` 只发布当前线的 ACK；`prewelcome-view` 只合入可绘制状态。
   */
  apply(
    bytes: Uint8Array | null,
    publication: 'own-pose' | 'connection-ack' | 'prewelcome-view' = 'own-pose',
  ): ApplyResult {
    const tickBefore = this.state_.meta.tick;

    /* ── 坑 2:0 字节 = 「本 tick 无差量」,**不是**坏包 ──
       实测 decodePacket(new Uint8Array(0)) 会抛("报文截断") ⇒ 必须在此拦下。 */
    if (bytes === null || bytes.byteLength === 0) {
      this.emptyFrames_ += 1;
      return { changed: false, tick: tickBefore, skipped: 'empty-frame', ackedSeq: null };
    }

    /* ── 解码:版本不符 / op 未知 / 截断 都会在此抛 ── */
    let pkt: DecodedPacket;
    try {
      pkt = decodePacket(bytes);
    } catch (e) {
      this.decodeErrors_ += 1;
      this.lastError_ = (e as Error).message ?? String(e);
      return {
        changed: false, tick: tickBefore, skipped: 'decode-failed',
        error: this.lastError_, ackedSeq: null,
      };
    }

    /* ── ★ WS-FND-113 第 5 处:单调门 —— **旧帧不许把权威状态拉回** ──
     *
     * ## 修的是什么
     * 此前 `applyPacket` 无条件用包头 tick 覆盖 `meta.tick`,于是**晚到的旧帧**
     * 也会被合入 ⇒ 权威位置被往回拉一小段。它的外观与"网络抖动"完全一样,
     * 而且 `changed` 仍是 true、`decodeErrors` 仍是 0 ⇒ 没有任何指标会红。
     *
     * ## 为什么只拦 `DELTA`,而且用 `<=`
     * `DELTA` 是**相对上一份状态**的差量 ⇒ 它作用在**已前进**的基线上会写坏状态
     * (同一份差量应用两次 = 把某一帧的位移记两遍)。服务端每帧 `step()` 一次、
     * 广播一次 ⇒ 同一条连接上 tick **严格递增**,`tick <= 当前` 只可能是
     * 重复投递或乱序晚到。
     *
     * `FULL` **无条件接受**:它是自包含快照(入场 / 重连恢复),而且 `applyPacket`
     * 会按「**整体替换**」处理它(`shared/net/delta.ts`:op === FULL 时先清空
     * 实体表与房间级 meta 再重建,见那边的 P1 说明)。重连时服务端的 tick 可能
     * **小于**断线前收到的那个数 —— 按 tick 丢掉它,就等于把唯一的恢复快照扔掉,
     * 此后每一帧 `DELTA` 都因基线不符被继续丢 ⇒ 客户端**永久冻结**,
     * 而且不会报任何错。⇒ 这条豁免是**必要的**,不是宽松。
     *
     * ⚠️ 反过来也成立:FULL 不能被当成"在旧状态上 merge" —— 那样旧快照独有的
     * player/wildlife/boss 会**永远留着**(幽灵实体),而两端都不报错
     * (编码侧 FULL 的 `removedCount` 恒 0,它无从列出"谁消失了")。
     */
    if (pkt.op === PacketOp.DELTA && pkt.tick <= this.state_.meta.tick) {
      this.staleFrames_ += 1;
      return { changed: false, tick: tickBefore, skipped: 'stale-frame', ackedSeq: null };
    }

    /* ── 坑 1:`applyPacket` 返回**新对象** ⇒ 必须接住返回值。
       写成 `applyPacket(this.state_, pkt);`(丢弃返回值)会静默无效 ——
       状态不变、不报错、画面冻住而没有任何提示。 */
    this.state_ = applyPacket(this.state_, pkt);
    // ROOM 的 id 在行头，applyPacket 只合入 meta 并沿用旧 roomId。
    // 会话在进入 own-pose 前已核对本线 welcome、唯一 ROOM 和本人完整行。
    // 只给合入后的新对象盖上该 FULL 的房间号，预览不得继承，增量不能换房。
    if (publication !== 'own-pose') {
      this.state_.roomId = '';
    } else if (pkt.op === PacketOp.FULL) {
      const rooms = pkt.upserts.filter(row => row.kind === EntityKind.ROOM);
      this.state_.roomId = rooms.length === 1 ? rooms[0]!.id : '';
    }

    /* ★ D-14:当前已欢迎物理连接的 ACK 是包头的事实，与这个包是否含本人姿态无关。
       ★ WS-FND-113:但**只进不退**。乱序帧的 ack 天然更旧,而 `ackedSeq_` 的
       消费者(`LocalPredictor.pruneCmds`)按"最高 ack"剪队列 ⇒ 让它倒退会让
       "已经确认过的命令"重新变成待确认,`prunedTotal` 也不再单调
       (判据读的正是这个计数)。`-1`(本帧没带 ack)因此**不会**把已有值抹掉。 */
    const publishAck = publication === 'own-pose' || publication === 'connection-ack';
    if (publishAck && Number.isFinite(pkt.ackedSeq) && pkt.ackedSeq > this.ackedSeq_) {
      this.ackedSeq_ = pkt.ackedSeq;
    }

    /* ★ WS-FND-334(G43):只有真实合入且获准的本人姿态能撤掉播种门。 */
    this.authorityStale_ = publication !== 'own-pose';

    return { changed: true, tick: this.state_.meta.tick, skipped: null, ackedSeq: publishAck ? pkt.ackedSeq : null };
  }
}

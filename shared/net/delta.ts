/**
 * WS-07 · 手写差量编码器(零依赖核心,对应手册 §7.2 20Hz 增量同步)。
 *
 * 协议目标
 *   1. **字段级 diff**:某一帧只有 1 个玩家挪了 0.1 格,报文里就只能出现
 *      「该玩家 + x/y 两个 bit + 两个 i32」,不能出现整份快照。
 *   2. **无外部依赖**:全部手写 `Uint8Array` 读写,不 import 任何序列化库。
 *   3. **确定性**:同样的 (prev, next) 必须产出逐字节相同的报文。
 *
 * 线上布局(小端)
 * ```
 *  ┌────────┬────────┬───────┬──────────┬────────────────────────────────┐
 *  │ ver u8 │ op u8  │ tick  │ ackedSeq │ ...载荷                        │
 *  └────────┴────────┴──u32──┴────u32───┴────────────────────────────────┘
 *   op = 0 全量快照 / 1 差量
 *   ackedSeq = 客户端命令确认号,线上存 **ackedSeq + 1**
 *              ⇒ `0` 天然表示「还没有 ack」(内部 `-1`),不引入魔法值。
 *              编码侧只写占位 `0`;**真值由运输层按连接覆写**
 *              (见 `server/src/net/ws_server.ts` 的广播循环)。
 *
 *   载荷:
 *     u16 removedCount   × { u8 kind, str id }                ← 删除
 *     u16 upsertCount    × { u8 kind, str id, u32 mask, ... } ← 新增/变更
 *         mask 为 0 表示「实体存在但本帧所有字段无变化」,不写任何字段值。
 *         变长字段(STR/HASH)按下面的 `str` 编码;定长字段按 FIELD_TYPE_BYTES。
 * ```
 * `str` = **分段** u8 长度前缀 + UTF-8 字节:
 *   · 长度 < 255 ⇒ `u8 len` + payload(与 1 字节前缀的老格式**逐字节相同**);
 *   · 长度 ≥ 255 ⇒ 每 255 字节一段、段前缀写哨兵 `255`,最后补一段 `u8 (<255)`
 *     (可能为 0 的收尾段)。读出时循环到「段长 < 255」为止。
 *   空串仍编码为 `00`。
 *
 *   ⚠️ 为什么必须分段(审计 P1-1,2026-11):房间级 `chunkVersions` 是**变长拼接串**,
 *   一个 16×16 世界跨 40 个 chunk 就 > 255 字节 ⇒ 旧实现直接抛「字符串超长」,
 *   全量快照根本发不出去。分段保持 ≤255 的老包**一字不变**(无需协议 bump),
 *   同时上限从 255 抬到 255×256 = 65025 字节(≈ 5000 个 chunk)。
 *
 *   ⚠️ 字段取值**一律不钳位**(审计 P1-2):u8/u16/u32 越界、非有限、非数值
 *   ⇒ **抛错**,不静默截断/回绕。u8 与 u16/u32 同用 `Math.round`(旧实现 u8 是
 *   trunc,同一个 3.6 在两种字段上给出 3 与 4 两种结果)。
 *   解码侧要求**恰好消耗完**输入(尾部有垃圾 ⇒ 抛错,不再"解析成功")。
 */

import {
  BOSS_FIELD_TABLE,
  ENTITY_KIND_LABEL,
  EntityKind,
  FIELD_TABLE,
  FIELD_TYPE_BYTES,
  FieldType,
  POS_SCALE,
  ROOM_FIELD_TABLE,
  WILDLIFE_FIELD_TABLE,
  chunkKey,
  cloneRoomState,
  dequantizePos,
  parseChunkVersions,
  quantizePos,
  serializeChunkVersions,
  tableFor,
  type BossState,
  type FieldSpec,
  type PlayerState,
  type RoomState,
  type WildlifeState,
} from '../types/wire.ts';

/*
 * 协议版本 —— **3**(D-14 owner 裁决:方法 A,包头加 `ackedSeq`)。
 *
 * ★ 为什么必须 bump:`decodePacket` 按顺序读字段,老解码器会把多出来的
 *   4 字节 ack 读成 `removedCount` ⇒ 轻则「报文截断」,重则解出一堆
 *   垃圾实体而**完全不报错**(本仓最忌的形态)。bump 是让老客户端
 *   **明确失败**的唯一手段(`client/src/net/session.ts` 的版本门)。
 *
 * ★ 为什么**不能**是 2:`FRAME_BINARY` 就是 `0x02`(见 session.ts),
 *   而 `classifyDownlink` 的规则 3 依赖 `PROTOCOL_VERSION !== FRAME_BINARY`
 *   ⇒ 版本 = 2 时「裸包首字节」与「帧 tag」不可区分,下行分流变成
 *   不可判定。跳过 2、取 3。
 *
 * 连带:resume token 串含本常量(`server/src/net/room.ts`),版本一变,
 * 30s 宽限期内的旧 token 不再匹配 —— 一次性影响,已登记。
 */
export const PROTOCOL_VERSION = 3;

/* ═══════════════ 0. u32 上界(审计 P3-6:帧号 / ack 序号)═══════════════════
 *
 * ## 修前的洞(实测口径)
 *
 * 帧头两个 u32 字段(`tick` 与 `ackedSeq`)**没有任何取值门**:
 * ```
 * encodeFull(state, 4294967296)        ⇒ 线上写 0        ← 静默回绕(u32 截断)
 * encodeFull(state, Infinity)          ⇒ 线上写 0        ← 同上
 * withAckedSeq(payload, 4294967296)    ⇒ (v+1)>>>0 回绕  ← 服务端侧同一形态
 * ```
 * 回绕**不报错**,而解码侧同样读不出异常(u32 读回来永远是"合法"的),
 * 于是「帧号跳变 / ack 归零」在两端都表现为**正常数字** —— 与本文件 §1
 * 已经修掉的字段静默钳位(P1-2)是同一形态,只是发生在包头。
 *
 * ## 口径:u32 线上量必须**显式合法**,非法一律抛错
 *
 * ```
 * 合法   [0, MAX_U32] 内的有限整数  ⇒ 原样
 * 非法   非数值 / NaN / Infinity / 小数 / 负数 / > MAX_U32 ⇒ **抛错**
 * ```
 * 不做截断、不做回绕、不做钳位:截断会让「客户端伪造的 ackedSeq」变成
 * 一个看似合理的小数字,而钳位会让超长帧号与真实帧号撞值。
 * 三种宽度(P1-2)与两个包头字段(P3-6)现在共用同一条口径:**报错**。
 *
 * `ackedSeq` 内部域是 `[-1, MAX_ACKED_SEQ]`(`-1` = 该连接还没带过 seq),
 * 线上存 `ackedSeq + 1` ⇒ `0` 天然表示无 ack,与解码侧的还原互为逆运算。
 */

/** 线上 u32 的取值上界(`2^32 − 1`)。 */
export const MAX_U32 = 4_294_967_295;

/** 内部 `ackedSeq` 的下界:`-1` = 本连接还没收到过 `seq`。 */
export const MIN_ACKED_SEQ = -1;

/**
 * 内部 `ackedSeq` 的上界。
 *
 * 为什么是 `MAX_U32 − 1` 而不是 `MAX_U32`:线上存的是 `ackedSeq + 1`,
 * 上界 `MAX_U32` 会写成 `4294967296` ⇒ 回绕成 `0`(即"没有 ack")
 * —— 一个**最坏**的静默错值:客户端会以为服务端什么都没处理。
 */
export const MAX_ACKED_SEQ = MAX_U32 - 1;

/**
 * 一个值能否作为**线上 u32** 写入(帧号 tick / ack 槽位)。
 *
 * 单独成谓词是为了让「拒绝」与「抛错」两种调用形态共用**同一份**判据:
 * 运输层要求"拒掉这条输入"(连接必须活下去),编码器要求"当场抛错"(不许写出坏包)。
 */
export function isU32(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_U32;
}

/**
 * 线上 u32 的**唯一**校验口:非法即抛错(带字段名与原值)。
 * @returns 原值(合法时),便于写成 `w.u32(assertU32('tick', tick))`。
 */
export function assertU32(field: string, v: unknown): number {
  if (!isU32(v)) {
    throw new Error(
      `${field} 非法取值:${String(v)}(要求 0..${MAX_U32} 的有限整数 —— 协议不做静默截断/回绕)`,
    );
  }
  return v;
}

/** 内部 `ackedSeq` 是否合法(见 `MAX_ACKED_SEQ` 的注释)。 */
export function isValidAckedSeq(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= MIN_ACKED_SEQ && v <= MAX_ACKED_SEQ;
}

/** 内部 `ackedSeq` 的校验口:非法即抛错。@returns 原值 */
export function assertAckedSeq(v: unknown): number {
  if (!isValidAckedSeq(v)) {
    throw new Error(
      `ackedSeq 非法取值:${String(v)}(要求 ${MIN_ACKED_SEQ}..${MAX_ACKED_SEQ} 的整数;`
      + `线上存 ackedSeq+1 ⇒ 上界比 u32 少 1)`,
    );
  }
  return v;
}

/**
 * 线上 ack 槽位(4 字节)该写的值 = `ackedSeq + 1`。
 *
 * **不在这里钳/截断**:非法 `ackedSeq` 由 `assertAckedSeq` 抛错。
 * 运输层(`server/src/net/ws_server.ts` 的 `withAckedSeq`)只用本函数,
 * 于是"内部域 → 线上域"只有一处换算。
 */
export function ackSlotValue(ackedSeq: unknown): number {
  return assertAckedSeq(ackedSeq) + 1;
}
/**
 * 报文 op。
 *
 * | op | 名字 | 语义 |
 * |----|------|------|
 * | 0  | `FULL`  | **自包含快照 + 整体替换**:接收方先清空实体表再按载荷重建 |
 * | 1  | `DELTA` | 增量:载荷作用在**已有**状态上 |
 *
 * ⚠️ `FULL` 的「整体替换」是**协议语义**,由 `applyPacket` 执行(见那边 §5 的说明)。
 * 修前 `applyPacket` 对 op **不做任何区分**,FULL 只在**空 base** 上才等价于快照;
 * 重连/入场时套在一份旧状态上就变成「只 merge 不删」⇒ 旧快照独有的实体
 * (player / wildlife / boss)永远留着,是**幽灵实体**且两端都不报错(审计 P1)。
 */
export const PacketOp = {
  FULL: 0,
  DELTA: 1,
} as const;
export type PacketOp = (typeof PacketOp)[keyof typeof PacketOp];

/* ═══════════════════════════ 1. 字节读写 ═══════════════════════════ */

const TE = new TextEncoder();
const TD = new TextDecoder();

/**
 * `str` 编码的长度上限(字节):255 字节/段 × 最多 256 段 = 65280。
 * 超过即抛错。取这个上限的理由:房间级 `chunkVersions` 串在 16×16 世界里
 * 40 个 chunk 约 300 字节,极端(数百 chunk)也只有几 KB —— 65KB 是宽松上界,
 * 同时把「伪造超长串」的病态输入挡在解码前。
 */
const MAX_STR_BYTES = 255 * 256;

class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initial = 4096) {
    this.buf = new Uint8Array(initial);
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  u8(v: number): void { this.ensure(1); this.buf[this.len++] = v & 0xff; }

  u16(v: number): void {
    this.ensure(2);
    this.buf[this.len++] = v & 0xff;
    this.buf[this.len++] = (v >>> 8) & 0xff;
  }

  u32(v: number): void {
    this.ensure(4);
    const x = v >>> 0;
    this.buf[this.len++] = x & 0xff;
    this.buf[this.len++] = (x >>> 8) & 0xff;
    this.buf[this.len++] = (x >>> 16) & 0xff;
    this.buf[this.len++] = (x >>> 24) & 0xff;
  }

  i32(v: number): void { this.u32(v | 0); }

  i16(v: number): void {
    this.ensure(2);
    const x = (v | 0) & 0xffff;
    this.buf[this.len++] = x & 0xff;
    this.buf[this.len++] = (x >>> 8) & 0xff;
  }

  /**
   * 写变长串:**分段** u8 前缀。
   *
   *   len < 255  ⇒ `u8 len` + payload —— 与旧格式逐字节相同(≤255 的包不变);
   *   len ≥ 255  ⇒ 每 255 字节一段、段前缀 `255`(哨兵),末尾补一段 `<255`
   *                 (串长恰为 255 的整数倍时补一个 0 长收尾段)。
   *
   * 上限 `MAX_STR_BYTES` = 255 × 256 = 65280 字节。超过即抛错(不是静默截断)。
   */
  str(s: string): void {
    const bytes = TE.encode(s);
    if (bytes.length > MAX_STR_BYTES) {
      throw new Error(`字符串超长(${bytes.length} > ${MAX_STR_BYTES} 字节):${s.slice(0, 24)}`);
    }
    let off = 0;
    while (bytes.length - off >= 255) {
      this.u8(255);
      this.ensure(255);
      this.buf.set(bytes.subarray(off, off + 255), this.len);
      this.len += 255;
      off += 255;
    }
    this.u8(bytes.length - off);
    this.ensure(bytes.length - off);
    this.buf.set(bytes.subarray(off), this.len);
    this.len += bytes.length - off;
  }

  get size(): number { return this.len; }

  finish(): Uint8Array { return this.buf.slice(0, this.len); }
}

class ByteReader {
  private view: DataView;
  private buf: Uint8Array;
  pos = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  u8(): number {
    this.need(1);
    return this.view.getUint8(this.pos++);
  }

  u16(): number { this.need(2); const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }

  u32(): number { this.need(4); const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }

  i32(): number { this.need(4); const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }

  i16(): number { this.need(2); const v = this.view.getInt16(this.pos, true); this.pos += 2; return v; }

  /**
   * 读变长串:`str` 的逆运算。段前缀 = 255 ⇒ 后面还有一段;
   * `< 255` ⇒ 本段是最后一段(含 0 长收尾段)。
   *
   * ⚠️ 段数/总长都受 `MAX_STR_BYTES` 约束,并有 `need()` 兜住截断 ——
   * 一段伪造的「255, 255, 255, …」不会让解码器无限读下去。
   */
  str(): string {
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const n = this.u8();
      this.need(n);
      parts.push(this.buf.subarray(this.pos, this.pos + n));
      this.pos += n;
      total += n;
      if (total > MAX_STR_BYTES) {
        throw new Error(`字符串超长(> ${MAX_STR_BYTES} 字节,疑似伪造分段)`);
      }
      if (n < 255) break;
    }
    if (parts.length === 1) return TD.decode(parts[0]);
    const joined = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { joined.set(p, off); off += p.length; }
    return TD.decode(joined);
  }

  get remaining(): number { return this.buf.length - this.pos; }

  private need(n: number): void {
    if (this.pos + n > this.buf.length) {
      throw new Error(`报文截断:需要 ${n} 字节,剩余 ${this.buf.length - this.pos}`);
    }
  }
}

/* ═══════════════════════════ 2. 字段读写原语 ═══════════════════════════ */

function writeField(w: ByteWriter, spec: FieldSpec, value: unknown): void {
  switch (spec.type) {
    case FieldType.POS:
      w.i32(toPosInt32(spec, value));
      return;
    case FieldType.U8:
      w.u8(toUint(spec, value));
      return;
    case FieldType.U16:
      w.u16(toUint(spec, value));
      return;
    case FieldType.U32:
      w.u32(toUint(spec, value));
      return;
    case FieldType.I16:
      w.i16(toI16(spec, value));
      return;
    case FieldType.STR:
    case FieldType.HASH:
      w.str(typeof value === 'string' ? value : '');
      return;
    default:
      throw new Error(`未知字段类型:${String(spec.type)}`);
  }
}

function readField(r: ByteReader, spec: FieldSpec): unknown {
  switch (spec.type) {
    case FieldType.POS: return dequantizePos(r.i32());
    case FieldType.U8: return r.u8();
    case FieldType.U16: return r.u16();
    case FieldType.U32: return r.u32();
    case FieldType.I16: return r.i16();
    case FieldType.STR:
    case FieldType.HASH: return r.str();
    default: throw new Error(`未知字段类型:${String(spec.type)}`);
  }
}

/** 无符号字段类型 → 线上上限。i8/u16/u32 只有这三种(u16 两个端点仍各算一个 key)。 */
const UINT_MAX: Readonly<Record<string, number>> = {
  [FieldType.U8]: 255,
  [FieldType.U16]: 65535,
  [FieldType.U32]: 4294967295,
};

/**
 * 无符号字段取值的**唯一**转换口(编码与 diff 比较共用):非法就**抛错**。
 *
 * 审计 P1-2 的实测缺陷(改前):越界值被**静默钳位**
 *   `hp = weaponId = 70000 ⇒ 65535`;`u8` 用 `Math.trunc` 而 `u16/u32` 用
 *   `Math.round` ⇒ 同一个 `3.6` 在 `level` 上是 3、在 `hp` 上是 4;
 *   负值/`NaN` 被悄悄写成 0 —— 三类静默错值在解码侧完全看不出来。
 *
 * 改后口径:**非数值 / 非有限 / 负数 / 超上限 ⇒ 抛错**(带字段名与原值),
 * 三种宽度统一 `Math.round`。
 *
 * ★ 审计 P3-8(钳制选址的**单点约定**的编码器一侧):本函数**只报错,不钳**。
 * 「越界 hp 该在哪里被钳」的唯一答案是 `server/src/combat/vitals.ts`
 * (`0 ≤ hp ≤ maxHp` 只在那里成形,见该文件的「单点约定」块与
 * `docs/AUDIT-W34.md` §7.5);本文件遇到越界 hp 的唯一正确行为是**抛错** ——
 * 若哪天有调用方绕过 vitals 把越界 hp 塞进来,这里应当**红**,而不是替它圆场。
 * 判据:`tests/WS-FND-95-gate-and-bounds.test.ts` FND95-8。
 */
function toUint(spec: FieldSpec, value: unknown): number {
  const max = UINT_MAX[spec.type];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `字段 ${spec.key} 非法取值:${String(value)}(${spec.type} 只接受 0..${max} 的有限数值)`,
    );
  }
  const n = Math.round(value);
  if (n < 0 || n > max) {
    throw new Error(
      `字段 ${spec.key} 越界:${value} 不在 0..${max}(${spec.type})—— 协议不做静默钳位`,
    );
  }
  return n;
}

/* ═══════════ 定点坐标(pos)与 i16 的取值门(WS-FND-132 / P2 + P3)═══════════
 *
 * ## P2:pos 的**静默钳位**(第八轮实测)
 * `shared/types/wire.ts` 的 `quantizePos` 对越界值**静默钳位**、非有限值 → `0`:
 * ```text
 * quantizePos(1e12)      ⇒ 2147483647   ← 静默钳到 i32 max
 * quantizePos(Infinity)  ⇒ 0            ← 静默吞掉
 * ```
 * 而本文件开头 §1 自称「字段取值**一律不钳位**…越界、非有限、非数值 ⇒ **抛错**」——
 * 旧的 `POS` 分支却直接调 `quantizePos`、**一个 assert 都没有**:
 * ```text
 * 修前:writeField(POS) 收到 x=1e12 ⇒ 线上写 2147483647
 *       ⇒ 解码回 ~2.1e6 格 —— 两端都**不报错**,客户端只是"人突然跑到 200 万格外"
 * ```
 * ★ 为什么**不**改 `quantizePos` 本身:它是 `wire.ts` 的**纯量化工具**,
 *   其「越界钳到端点 / NaN → 0」被 `tests/WS-07` 的 B04 **逐值钉住**
 *   (那是"量化"这一层应有的语义)。要修的是**协议路径**:本文件是 pos 字段
 *   上线的**唯一出口**,它必须与自己声明的口径一致。
 *   判据:`tests/WS-FND-132-protocol-bounds.test.ts` 的 FND132-5/6。
 *
 * ## P3:i16 的 `value | 0`(第八轮实测)
 * 旧 `I16` 分支只做 `value | 0` ⇒ 40000 → 回绕成 **-25536**、NaN → 0、
 * `Infinity | 0` → 0,**全都不报错**。今日四张字段表**没有** I16 字段
 * (⇒ 今天是不可达的),但这正是"一旦新增 I16 字段就静默回绕"的形态。
 * ⇒ 补上与 `toUint` 同规的校验(判据 FND132-11)。
 */
/** pos 定点线上是 **i32**(见 `FIELD_TYPE_BYTES.pos === 4`)。 */
export const POS_INT32_MIN = -2147483648;
export const POS_INT32_MAX = 2147483647;

/**
 * pos 字段取值的**唯一**校验口(与 `toUint` 同规:非法即抛错)。
 *
 * 合法 = 量化后落在 i32 内的**有限数**;非数值 / NaN / ±Inf / 量化后越界 ⇒ 抛。
 * 与 `toUint` 一样,它**只报错、不钳**:钳位会把「越界坐标」变成一个
 * 看似正常的坐标(2.1e6 格)—— 那正是本仓最忌的静默错值。
 */
function toPosInt32(spec: FieldSpec, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `字段 ${spec.key} 非法取值:${String(value)}(pos 只接受有限数值 —— `
      + `非有限值一律抛错,协议不做静默钳位)`,
    );
  }
  const exact = Math.round(value * POS_SCALE);
  if (exact > POS_INT32_MAX || exact < POS_INT32_MIN) {
    throw new Error(
      `字段 ${spec.key} 越界:${value}(量化后 ${exact} 超出 i32 定点 `
      + `${POS_INT32_MIN}..${POS_INT32_MAX})—— 协议不做静默钳位`,
    );
  }
  /* 上面已判过界 ⇒ `quantizePos` 的钳位分支不可达,逐位等价于它的直算结果 */
  return quantizePos(value);
}

/** i16 可取的最值(`FIELD_TYPE_BYTES.i16 === 2`)。 */
export const I16_MIN = -32768;
export const I16_MAX = 32767;

/**
 * i16 字段取值的**唯一**校验口(与 `toUint` 同规:非法即抛错)。
 *
 * 修前这一路只做 `value | 0`:40000 → **-25536**(回绕)、NaN/±Inf → 0,
 * 而解码侧读回来永远是"合法"的 i16 ⇒ 两端都看不出错值。
 * 判据:FND132-11(含"四张表今日无 I16 ⇒ 断言是新增防线"这条前提)。
 */
export function toI16(spec: FieldSpec, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `字段 ${spec.key} 非法取值:${String(value)}(i16 只接受 ${I16_MIN}..${I16_MAX} 的有限数值)`,
    );
  }
  const n = Math.round(value);
  if (n < I16_MIN || n > I16_MAX) {
    throw new Error(
      `字段 ${spec.key} 越界:${value} 不在 ${I16_MIN}..${I16_MAX}(i16)—— 协议不做静默回绕`,
    );
  }
  return n;
}

/** 量化的字段取值(比较用),保证「量化后相同即等于没变」,避免浮点抖动刷帧。 */
function normalized(kind: EntityKind, spec: FieldSpec, value: unknown): unknown {
  switch (spec.type) {
    case FieldType.POS:
      /* 与 writeField 走**同一个** toPosInt32:比较口径 = 上线口径 ⇒ 不会出现
         「本帧判为没变、真要写时却抛错」这种半截状态。 */
      return toPosInt32(spec, value);
    case FieldType.U8:
    case FieldType.U16:
    case FieldType.U32:
      /* 与 writeField 走**同一个** toUint:比较口径 = 上线口径 ⇒ 不会出现
         「本帧判为没变、真要写时却抛错」这种半截状态。 */
      return toUint(spec, value);
    case FieldType.I16:
      return toI16(spec, value);
    case FieldType.STR:
    case FieldType.HASH:
      return typeof value === 'string' ? value : '';
    default:
      throw new Error(`未知字段类型(${ENTITY_KIND_LABEL[kind]}):${String(spec.type)}`);
  }
}

/* ═══════════════════════════ 3. 实体取值/赋值 ═══════════════════════════ */

type AnyEntity = Record<string, unknown>;

function entityOf(state: RoomState, kind: EntityKind, id: string): AnyEntity | undefined {
  switch (kind) {
    case EntityKind.ROOM:
      return roomToFlat(state);
    /* ⚠️ 这三行是**全表线性查找**。它们**不在** `linearIdLookups` 的计数点里:
       本函数**没有任何调用点**(旧口径的按 id 取实体残留,`applyPacket` 自己
       用 `find` / `findIndex` 就地取),在死代码里自增只会让计数器看起来恒 0。
       ★ WS-FND-137 的计数点因此放在 `applyPacket` 的 `find` / `findIndex` 上。 */
    case EntityKind.PLAYER:
      return state.players.find((p) => p.id === id) as unknown as AnyEntity | undefined;
    case EntityKind.WILDLIFE:
      return state.wildlife.find((w) => w.id === id) as unknown as AnyEntity | undefined;
    case EntityKind.BOSS:
      return state.bosses.find((b) => b.id === id) as unknown as AnyEntity | undefined;
    default:
      throw new Error(`未知实体种类:${kind}`);
  }
}

/**
 * 房间级状态拍平成「字段名 -> 值」,让 ROOM 与其它实体共用同一套 diff 逻辑。
 * **不含 tick** —— 帧号走报文头,见 `ROOM_FIELD_TABLE` 的注释。
 */
export function roomToFlat(s: RoomState): AnyEntity {
  /* 计数:这是**新建**一个扁平对象(解码/落地路径与公开 API 用它)。 */
  encodePerf.flatAllocs += 1;
  return roomToFlatInto({}, s);
}

/**
 * 把房间级字段写进**已有**对象 —— `roomToFlat` 的复用槽版本(§4.1)。
 *
 * 用义:房间级 diff 每次编码要两份扁平对象(prev / next),而它们的字段集合恒为
 * `ROOM_FIELD_TABLE` 那 5 个 ⇒ 逐字段覆写即可,不必每次新造。
 * 判据:`encodeDelta` 稳态下 `encodePerf.flatAllocs` 不再增长(WS-FND-137)。
 */
export function roomToFlatInto(out: AnyEntity, s: RoomState): AnyEntity {
  out.chunkVersions = serializeChunkVersions(s.meta.chunkVersions);
  out.partyMode = s.meta.partyMode;
  out.partyTimer = s.meta.partyTimer;
  out.scoreA = s.meta.scoreA;
  out.scoreB = s.meta.scoreB;
  encodePerf.flatReuses += 1;
  return out;
}

function applyFlatToRoom(s: RoomState, flat: AnyEntity): void {
  s.meta.chunkVersions = parseChunkVersions(String(flat.chunkVersions ?? ''));
  s.meta.partyMode = Number(flat.partyMode) || 0;
  s.meta.partyTimer = Number(flat.partyTimer) || 0;
  s.meta.scoreA = Number(flat.scoreA) || 0;
  s.meta.scoreB = Number(flat.scoreB) || 0;
}

/* ═══════════════════════════ 4. 编码 ═══════════════════════════ */

export interface EncodeStats {
  /** 每个实体改了哪些字段(调试与断言用)。 */
  changedFields: { kind: number; id: string; fields: string[] }[];
  removed: { kind: number; id: string }[];
  bytes: number;
}

export interface EncodedPacket {
  bytes: Uint8Array;
  stats: EncodeStats;
}

interface UpsertPlan {
  kind: EntityKind;
  id: string;
  mask: number;
  fields: FieldSpec[];
  values: unknown[];
}

function planFor(
  kind: EntityKind,
  id: string,
  prev: AnyEntity | undefined,
  next: AnyEntity,
): UpsertPlan | null {
  const table = tableFor(kind);
  const fields: FieldSpec[] = [];
  const values: unknown[] = [];
  let mask = 0;
  for (const spec of table) {
    const a = prev ? normalized(kind, spec, prev[spec.key]) : undefined;
    const b = normalized(kind, spec, next[spec.key]);
    if (prev && a === b) continue;
    mask = (mask | (1 << spec.bit)) >>> 0;
    fields.push(spec);
    values.push(next[spec.key]);
  }
  if (prev && mask === 0) return null;
  return { kind, id, mask, fields, values };
}

/**
 * 差量编码:`next` 相对 `prev` 的增量报文。
 * `prev === null` 时退化为全量快照(op = FULL)—— 此时 `removedCount` **恒 0**
 * (没有"上一份"可比较),「整体替换」的语义**不由编码侧表达**,而由解码侧的
 * `applyPacket` 按 op 执行。⇒ 谁也不能只读 `stats.removed` 就断言"没东西被删"。
 */
export function encodeDelta(
  prev: RoomState | null,
  next: RoomState,
  tick: number = next.meta.tick,
): EncodedPacket {
  const w = new ByteWriter();
  w.u8(PROTOCOL_VERSION);
  w.u8(prev ? PacketOp.DELTA : PacketOp.FULL);
  /* ★ 审计 P3-6:`tick` 是线上 u32 —— 越界/非有限整数**抛错**,不静默回绕。
     修前 `w.u32(tick)` 对 `4294967296` / `Infinity` / `-1` 全部写成 0,
     而解码侧读回来永远是"合法数字" ⇒ 两端都看不出帧号跳过了一大段。 */
  w.u32(assertU32('tick', tick));
  /* ── ackedSeq 槽位(4 字节,小端)──
     编码 = `ackedSeq + 1`(内部 `-1` ⇒ 线上 `0`)。**这里只写占位 0**:
     它是**每连接**的量,真值由运输层逐连接覆写(冻结层不需要知道
     ack 属于哪条连接)。覆写走 `ackSlotValue()`(同一份换算 + 校验)。 */
  w.u32(0);

  const removed: { kind: number; id: string }[] = [];
  const plans: UpsertPlan[] = [];

  /* ── 先算删除 ──
     ⚠️ `prev === null`(FULL)时**这里必然一条都不产生** —— 没有"上一份"可比。
     全量报文的"整体替换"不靠 removed 表达,靠解码侧 `applyPacket` 的
     `pkt.op === FULL` 分支清表(审计 P1)。⇒ 别在调用方读 `stats.removed`
     来断言"这份快照没有删除项",那恒成立。
     顺序固定 WILDLIFE → BOSS → PLAYER 是为了让报文逐字节确定(见文件头 §3)。 */
  if (prev) {
    for (const kind of [EntityKind.WILDLIFE, EntityKind.BOSS, EntityKind.PLAYER] as const) {
      const prevList = listOf(prev, kind);
      const nextList = listOf(next, kind);
      const nextIds = new Set(nextList.map((e) => e.id));
      for (const e of prevList) if (!nextIds.has(e.id)) removed.push({ kind, id: e.id });
    }
  }

  /* ── 房间级 ── */
  const roomPlan = planFor(
    EntityKind.ROOM,
    next.roomId,
    /* ★ WS-FND-137 P2:两个槽对象**每帧复用**(修前是两次 `roomToFlat` 新建)。
       安全前提见 §4.1:编码同步、`planFor` 只读不存引用。 */
    prev ? roomToFlatInto(prevFlatScratch, prev) : undefined,
    roomToFlatInto(nextFlatScratch, next),
  );
  if (roomPlan) plans.push(roomPlan);

  /* ── 实体级 ──
     ★ WS-FND-137 P1(第九轮实测):修前每个实体都 `listOf(prev, kind).find((x) => x.id === e.id)`
     —— 那是**全表线性查找**,n 个实体 ⇒ O(n²)/帧;而调用点 `room.ts:3356` **每 tick** 一次。
     改成**每次编码建一次** `kind+id → 实体` 索引(O(n)),实体循环里只做 O(1) 查表。
     ⚠️ 索引是**复用**的同一张 Map(`prevEntityIndex`),所以 `clear()` 必须在填之前 ——
     漏了它上一帧的实体会被当成本帧的 prev,表现是「差量里凭空多出/少掉字段」。 */
  let prevIndex: Map<string, AnyEntity> | null = null;
  if (prev) {
    prevIndex = prevEntityIndex;
    prevIndex.clear();
    for (const kind of [EntityKind.PLAYER, EntityKind.WILDLIFE, EntityKind.BOSS] as const) {
      for (const e of listOf(prev, kind)) prevIndex.set(entityIndexKey(kind, e.id), e as unknown as AnyEntity);
    }
    encodePerf.idMapBuilds += 1;
  }
  for (const kind of [EntityKind.PLAYER, EntityKind.WILDLIFE, EntityKind.BOSS] as const) {
    const nextList = listOf(next, kind);
    for (const e of nextList) {
      /* 「尸体」(在 prev 里、但本帧已不在 next 里)由上面的删除段处理,
         **不参与**这里的 upsert 配对 —— 查表次数因此恰等于 next 侧实体数。 */
      const before = prevIndex === null ? undefined : prevIndex.get(entityIndexKey(kind, e.id));
      if (prevIndex !== null) encodePerf.idMapLookups += 1;
      const p = planFor(kind, e.id, before, e as unknown as AnyEntity);
      if (p) plans.push(p);
    }
  }

  /* 两级计数是 u16:数量越界同样**不许静默截断**(> 65535 个实体 ⇒ 抛错)。
     否则报文里写 65535、实际 70000 个 ⇒ 解码侧静默少 4465 个,与审计 P1-2 同形态。 */
  if (removed.length > 65535) {
    throw new Error(`删除条目过多:${removed.length} > 65535(u16 计数越界)`);
  }
  w.u16(removed.length);
  for (const r of removed) { w.u8(r.kind); w.str(r.id); }

  if (plans.length > 65535) {
    throw new Error(`变更条目过多:${plans.length} > 65535(u16 计数越界)`);
  }
  w.u16(plans.length);
  for (const p of plans) {
    w.u8(p.kind);
    w.str(p.id);
    w.u32(p.mask);
    for (let i = 0; i < p.fields.length; i += 1) writeField(w, p.fields[i], p.values[i]);
  }

  const bytes = w.finish();
  /* ★ WS-FND-137 P2 惰性化:`changedFields` 修前是**每帧无条件** `plans.map(...)`,
     而生产路径(`room.ts:3356` 只取 `.bytes`)从不读它 ⇒ 每个变更实体白造
     一个对象 + 一个字符串数组,20Hz 下与实体数同阶。
     现在**首次读取时物化并缓存**:不读不花成本,读了与修前逐字段相同
     (且两次读到**同一份**,不是每次新造 —— `stats` 的用途是断言,不是流式输出)。 */
  let changedCache: EncodeStats['changedFields'] | null = null;
  const stats: EncodeStats = {
    get changedFields(): EncodeStats['changedFields'] {
      if (changedCache === null) {
        changedCache = plans.map((p) => ({
          kind: p.kind,
          id: p.id,
          fields: p.fields.map((f) => f.key),
        }));
        encodePerf.changedFieldsMaterialized += 1;
      }
      return changedCache;
    },
    removed,
    bytes: bytes.length,
  };
  return { bytes, stats };
}

/**
 * 全量快照编码(新客户端入场 / 断线重连)。
 *
 * 载荷**自包含**:房间级 5 字段 + 全部 player/wildlife/boss 一行不落
 * (`removedCount` 恒 0 —— 见 `encodeDelta` 的说明)。
 * ⇒ 接收方必须按「整体替换」处理:FULL 之后的状态**只**取决于这一份报文,
 *   与它此前持有过什么无关。执行点在 `applyPacket`(审计 P1)。
 */
export function encodeFull(state: RoomState, tick: number = state.meta.tick): EncodedPacket {
  return encodeDelta(null, state, tick);
}

/* ═══════════ 4.1 编码侧复用槽与成本计数器(WS-FND-137) ═══════════
 *
 * 第九轮实测的五条里有三条落在本文件,共性是「**同一个对象每帧重造**」而不是
 * 「算法复杂度错了」:
 *
 * ```text
 * 1 P1 每实体 `listOf(prev, kind).find(...)`  —— 全表线性查找 ⇒ O(n²)/帧
 * 2 P2 `roomToFlat` 每帧新造 1~2 个扁平对象 + `stats.changedFields` 每帧 map 新数组
 * ```
 *
 * 修法与判据(判据见 `tests/WS-FND-137-frame-cost.test.ts`):
 *   · 索引**每次编码建一次**(O(n)),实体循环里只做 O(1) 查表 ⇒
 *     `encodePerf.idMapLookups` 恒等于「next 侧实体数」,不再是 Σn;
 *   · 房间级扁平对象走**复用槽**(prev/next 各一),内容逐字段覆写 ⇒
 *     `encodePerf.flatAllocs` 稳态恒 0;
 *   · `stats.changedFields` **惰性物化并缓存** ⇒ 生产路径(`room.ts:3356` 只读 `.bytes`)
 *     一次都不物化(`encodePerf.changedFieldsMaterialized` 恒 0),
 *     而真要读时逐字段与修前**完全相同**。
 *
 * ⚠️ 复用槽的安全前提:**编码是同步的**(`encodeDelta` 内不回调外部代码)。
 * 若哪天有人在编码途中调用了外部钩子(再进编码),这些槽必须改成栈式。
 */

/** `kind + id` 索引键:不同 kind 的 id 可能重名(玩家/生物各编各的号),不能只用 id。 */
function entityIndexKey(kind: EntityKind, id: string): string {
  return `${kind}\u0000${id}`;
}

/** prev 侧的 `kind+id → 实体` 索引(复用同一张 Map,每次编码先 `clear()`)。 */
const prevEntityIndex = new Map<string, AnyEntity>();

/** 房间级扁平对象的复用槽(见上面 §4.1 的安全前提)。 */
let prevFlatScratch: AnyEntity = {};
let nextFlatScratch: AnyEntity = {};

/**
 * 编码侧成本计数器 —— 修「够不够快」这件事**必须可测**,否则只能靠肉眼读代码。
 *
 * ⚠️ 这些字段**只增不减**,由 `resetEncodePerf()` 清零(测试在每次测量前调用)。
 * 生产路径不读它们(零成本:纯整数自增)。
 */
export interface EncodePerfCounters {
  /** `kind+id` 索引构建次数(每次带 `prev` 的编码 1 次)。 */
  idMapBuilds: number;
  /** 索引查表次数(每次带 `prev` 的编码应 = next 侧实体数)。 */
  idMapLookups: number;
  /**
   * **全表线性查找**次数。
   *
   * 计数点在**落地侧**(`applyPacket` 里每条文按 id 找当前值 / 找下标的
   * `find` + `findIndex`,每条计 2)—— 编码侧修完后一次都不再贡献。
   * 保留这个字段的用义:它证明「计数器是活的」—— 收一包并落地就会把它顶上去
   * (负对照),所以「编码侧 0 次」不是一条恒真的断言。
   */
  linearIdLookups: number;
  /** 新造的房间级扁平对象数(复用后稳态 0)。 */
  flatAllocs: number;
  /** 复用房间级扁平槽的次数。 */
  flatReuses: number;
  /** `stats.changedFields` 物化次数(生产路径不读它 ⇒ 0)。 */
  changedFieldsMaterialized: number;
}

export const encodePerf: EncodePerfCounters = {
  idMapBuilds: 0,
  idMapLookups: 0,
  linearIdLookups: 0,
  flatAllocs: 0,
  flatReuses: 0,
  changedFieldsMaterialized: 0,
};

/** 清零全部编码侧计数器(测试测量前调用)。 */
export function resetEncodePerf(): void {
  encodePerf.idMapBuilds = 0;
  encodePerf.idMapLookups = 0;
  encodePerf.linearIdLookups = 0;
  encodePerf.flatAllocs = 0;
  encodePerf.flatReuses = 0;
  encodePerf.changedFieldsMaterialized = 0;
}

function listOf(
  s: RoomState,
  kind: EntityKind,
): { id: string }[] {
  switch (kind) {
    case EntityKind.PLAYER: return s.players;
    case EntityKind.WILDLIFE: return s.wildlife;
    case EntityKind.BOSS: return s.bosses;
    case EntityKind.ROOM: return [{ id: s.roomId }];
    default: return [];
  }
}

/* ═══════════════════════════ 5. 解码 ═══════════════════════════ */

export interface DecodedPacket {
  version: number;
  op: PacketOp;
  tick: number;
  /**
   * 服务端**已应用**到的客户端命令序号(`-1` = 本帧没带 ack)。
   * 线上存的是 `ackedSeq + 1` ⇒ 这里减回来;`0` 不表示「第 0 条」。
   */
  ackedSeq: number;
  removed: { kind: number; id: string }[];
  upserts: { kind: number; id: string; mask: number; fields: Record<string, unknown> }[];
  bytesConsumed: number;
}

/* ═══════════ `removed` 的 kind **白名单**(WS-FND-132 / P2)═══════════
 *
 * ## 洞(第八轮实测)
 * 伪造一条 `removedCount = 1` + `{ kind: 9, id: 'p1' }`,**三处都不出声**:
 * ```text
 * 编码侧:removed 只由本文件的 EntityKind 循环产出 ⇒ 伪造不了(但也没人挡)
 * 解码侧:`kind` 原样收下(r.u8()),**不查白名单**
 * 合入侧:`applyPacket` 的 removed 循环只有 if / else-if ⇒ `kind = 9`
 *        **一条都不命中** ⇒ `p1` 留在客户端状态里 = **幽灵实体**(两端都不报错)
 * ```
 * ⇒ 校验必须落在**解码侧**:它是唯一能挡住伪造的地方。合入侧"不报错"是它的
 *   设计(未知 kind 只能被忽略),所以不能指望那里出声。
 * 判据:FND132-7(未知 kind 抛)与 FND132-8(ROOM 也不算可删种类)。
 */
/**
 * 能被 `removed` 表达的种类 —— 只有 PLAYER / WILDLIFE / BOSS。
 *
 * 为什么 **ROOM 不算**:房间级 meta 没有"删除"语义(`applyPacket` 从不删它),
 * 于是 `{ kind: ROOM }` 是一条**会被静默忽略**的条目 —— 正是要拦的形态。
 * 为什么抽成函数:编码侧(产出 removed)与解码侧(校验 removed)共用**同一份**
 * 白名单,而不是各写一遍(两份必漂移 —— CR-20)。
 */
export function isRemovableKind(kind: unknown): boolean {
  return kind === EntityKind.PLAYER || kind === EntityKind.WILDLIFE || kind === EntityKind.BOSS;
}

export function decodePacket(bytes: Uint8Array): DecodedPacket {
  const r = new ByteReader(bytes);
  const version = r.u8();
  if (version !== PROTOCOL_VERSION) throw new Error(`协议版本不匹配:${version}`);
  const op = r.u8() as PacketOp;
  if (op !== PacketOp.FULL && op !== PacketOp.DELTA) throw new Error(`未知 op:${op}`);
  const tick = r.u32();
  /* ackedSeq:线上 = 内部 + 1 ⇒ 这里减 1 还原(占位 0 ⇒ -1 = 无 ack)。
     ★ 解码侧**不需要**再校验上界:`r.u32()` 的返回值结构上就落在 `[0, MAX_U32]`,
     ⇒ 还原后恒在 `[MIN_ACKED_SEQ, MAX_ACKED_SEQ]`(见 §0)。上界门只在**写入侧**:
     编码器(本文件 `assertU32('tick', …)`)与运输层的 `ackSlotValue()`。 */
  const ackedSeq = r.u32() - 1;

  const removedCount = r.u16();
  const removed: { kind: number; id: string }[] = [];
  /* ★ WS-FND-132(P2):kind 走**白名单**(理由见上面的说明块)。
     ⚠️ 必须在 push **之前**判:伪造的 kind 一旦进了 `pkt.removed`,
        `applyPacket` 会静默忽略它 ⇒ 实体永远留着,而没有任何东西会红。 */
  for (let i = 0; i < removedCount; i += 1) {
    const kind = r.u8();
    const id = r.str();
    if (!isRemovableKind(kind)) {
      throw new Error(
        `removed 的 kind 非法:${kind}(只允许 player/wildlife/boss —— `
        + `未知 kind 会被合入侧静默忽略 ⇒ 幽灵实体)`,
      );
    }
    removed.push({ kind, id });
  }

  const upsertCount = r.u16();
  const upserts: DecodedPacket['upserts'] = [];
  for (let i = 0; i < upsertCount; i += 1) {
    const kind = r.u8();
    const id = r.str();
    const mask = r.u32();
    const fields: Record<string, unknown> = {};
    for (const spec of tableFor(kind as EntityKind)) {
      if (((mask >>> spec.bit) & 1) === 0) continue;
      fields[spec.key] = readField(r, spec);
    }
    upserts.push({ kind, id, mask, fields });
  }
  /* ★ 审计 P1-2:解码必须**恰好消耗完**输入。
     改前:尾部多余字节被**静默接受** —— `new Uint8Array(70000)` 首字节置 3、
     次字节置 0 时 `decodePacket` 不抛,返回 `bytesConsumed = 10`,
     69990 字节垃圾无人过问(实测)。那让"解析成功"变成可灌水的假判据。
     改后:尾部有剩余 ⇒ **抛错**,且错误文案点明「尾部/未消耗」,
     与 `server/src/net/ws_server.ts` 的计数口径一致(它据此记 rejected)。 */
  if (r.pos !== bytes.length) {
    throw new Error(
      `报文尾部有 ${bytes.length - r.pos} 字节未消耗(解出 ${r.pos}/${bytes.length}B)`,
    );
  }
  return { version, op, tick, ackedSeq, removed, upserts, bytesConsumed: r.pos };
}

/**
 * 把解码结果套用到一份状态上,得到重建后的状态(round-trip 断言用)。
 *
 * ## ★ 审计 P1:`FULL` 是**整体替换**,不是 merge
 *
 * 修前本函数对 `pkt.op` **不做任何区分** —— 于是 `FULL` 只在"base 是空状态"时
 * 才等价于快照。入场 / 断线重连时它被套在一份**旧状态**上,表现是:
 *
 * ```
 * 旧快照有 player A,B + wildlife w1,w2 + boss z;新快照只有 player A
 * 修前: A 被 upsert 覆盖,B/w1/w2/z **原样留着** → 屏幕上是幽灵实体
 *        (编码侧 `removedCount` 恒 0:prev === null 时没有任何比较对象,见
 *        `encodeDelta` 的说明 ⇒ 解码侧无从得知"谁消失了")
 * 修后: 实体表先清空,再按载荷重建 ⇒ 结果**只**取决于这一份报文
 * ```
 *
 * 两端都不报错,是这一处最难查的地方 —— 所以替换语义必须写在**解码侧**
 * (它是唯一同时知道 op 与 base 的地方),而不是指望编码侧列出 removed。
 * `DELTA` 分支**不受影响**:它仍然只按 `pkt.removed` 删、按 upsert 合。
 */
/* ═══════════ FULL 的帧号**回退** = 世代重置(WS-FND-132 / P2)═══════════
 *
 * ## 洞(第八轮实测)
 * 服务端重启后重发 FULL(`tick = 3`),而客户端手里的 `meta.tick` 已经是 5000:
 * ```text
 * 1 FULL 是**自包含快照** ⇒ applyPacket 无条件接受(这是对的:重连时服务端
 *   的 tick 小于断线前的值是常态;按 tick 丢掉唯一的恢复快照会让客户端**永久冻结**);
 * 2 ⇒ `meta.tick` 被**拉回** 3;
 * 3 客户端的单调门(`client/src/net/state_store.ts` 的 apply)只拦 DELTA
 *   ⇒ 此后 `tick ∈ (3, 5000]` 的**迟到 DELTA** 一律**放行**
 *   (旧世代的迟到帧与新世代的头几帧**帧号同名**,光看 tick 无法区分);
 * 4 而三个计数(`decodeErrors` / `emptyFrames` / `staleFrames`)**一个都不涨**
 *   ⇒ 这条链上没有任何指标会红。
 * ```
 * ## 为什么必须**显式标记**,而不是就地丢 / 就地拉平
 * ```text
 * 丢 FULL        ⇒ 客户端永久冻结(连恢复快照都没了)
 * 把 tick 拉平到 5000 ⇒ 新世代的 DELTA(4,5,6…)会被当旧帧丢掉,
 *                     直到新世代自己涨过 5000 —— 32Hz 下 ≈ 156 秒冻结
 * ⇒ 唯一正确的表达:接受 FULL,并**说出**"这是新世代,老世代的迟到上界是 X"。
 * ```
 * 「回退」这件事因此是一个**具名判据**,而不是调用方从"tick 变小了"自己猜。
 * 判据:FND132-9(判据本身)/ FND132-10(接受 FULL 与迟到区间)。
 */
/** `ruleFullTick` 的结果。(判别字段是 `generationReset`。) */
export interface FullTickRuling {
  /** `true` = 这份 FULL 把帧号**拉回**了 ⇒ 服务端换了世代(重启 / 回档)。 */
  generationReset: boolean;
  /** 接受这份 FULL 之后应使用的帧号基线(= FULL 自己的 tick;**绝不冻结**)。 */
  tick: number;
  /**
   * 老世代迟到的上界(**含**):`tick ∈ (tick, staleCeiling]` 的 **DELTA**
   * 属于**老世代** ⇒ 必须丢。未重置时它等于 `tick`(区间为空)。
   */
  staleCeiling: number;
}

/**
 * FULL 帧的**世代判据** —— 解码侧/合入侧唯一同时知道 op、base 与 pkt 的地方。
 *
 * @param baseTick 客户端**已经到过**的 tick(FULL 之前的 `meta.tick`)
 * @param fullTick 这一份 FULL 包头里的 tick
 *
 * ⚠️ 消费者接线点:`client/src/net/state_store.ts` 的 `apply()` —— 那条单调门
 *   今天只拦 DELTA;要区分"新世代开头"与"老世代迟到",它需要本判据的
 *   `staleCeiling`(**那是另一个分片的文件**)。本文件只保证这条判据**只有一份**,
 *   而不是让第二个人再写一个"tick 变小的阈值"。
 */
export function ruleFullTick(baseTick: number, fullTick: number): FullTickRuling {
  const generationReset = fullTick < baseTick;
  return {
    generationReset,
    tick: fullTick,
    staleCeiling: generationReset ? baseTick : fullTick,
  };
}

export function applyPacket(base: RoomState, pkt: DecodedPacket): RoomState {
  const out = cloneRoomState(base);
  /* 帧号来自报文头,无条件覆盖 —— 它是单调时钟,不是 diff 字段。
     ★ WS-FND-132(P2):FULL 的覆盖走**具名判据** `ruleFullTick` ——
       它顺带把"帧号回退"记成**世代重置**并给出老世代的迟到上界,
       而不是让这条分支悄悄把基线拉低、把这件事留给下游猜(见上面那块说明)。
     `ruling.tick` 恒等于 `pkt.tick`:判据**不改**帧号(改它就会冻结,理由同上),
       它只是把"这一帧属于哪个世代"这件事**说出来**。 */
  const ruling = ruleFullTick(base.meta.tick, pkt.tick);
  out.meta.tick = ruling.tick;
  if (pkt.op === PacketOp.FULL) {
    /* 自包含快照:实体表与房间级 meta 一律从零开始。
       (`encodeFull` 一定带一条覆盖全部 5 个 ROOM 字段的 upsert,所以下面
       的清零不会让 meta 丢值;而万一报文残缺,这里也只会得到"空"而不是"旧值"。) */
    out.players = [];
    out.wildlife = [];
    out.bosses = [];
    out.meta.chunkVersions = {};
    out.meta.partyMode = 0;
    out.meta.partyTimer = 0;
    out.meta.scoreA = 0;
    out.meta.scoreB = 0;
  }
  for (const r of pkt.removed) {
    if (r.kind === EntityKind.PLAYER) out.players = out.players.filter((p) => p.id !== r.id);
    else if (r.kind === EntityKind.WILDLIFE) out.wildlife = out.wildlife.filter((w) => w.id !== r.id);
    else if (r.kind === EntityKind.BOSS) out.bosses = out.bosses.filter((b) => b.id !== r.id);
  }
  for (const u of pkt.upserts) {
    if (u.kind === EntityKind.ROOM) {
      const flat: AnyEntity = {};
      for (const spec of ROOM_FIELD_TABLE) {
        flat[spec.key] = spec.key in u.fields ? u.fields[spec.key] : (roomToFlat(out)[spec.key]);
      }
      applyFlatToRoom(out, flat);
      continue;
    }
    const table = tableFor(u.kind as EntityKind);
    /* ★ WS-FND-137:`linearIdLookups` 的**活的**计数点。
       这里按**报文条数**做全表查找(每条 2 次:取当前值 + 取下标)——
       与编码侧修掉的「每实体一次、每帧一遍」不是同一量级:
       ```text
       编码侧(修前)  Σ kind n²  ×20Hz   ← 每帧的常态成本,已改成 O(n) 的 id 索引
       解码侧(现在)  k × n               ← 只有收到报文时才有,k = 本包条数
       ```
       计数放在这里而不是 `entityOf`:后者**没有任何调用点**(死函数),
       在死代码里自增会让这个计数器看起来恒 0,那不是判据、是装饰。 */
    if (u.kind === EntityKind.PLAYER) {
      encodePerf.linearIdLookups += 2;
      const cur = out.players.find((p) => p.id === u.id);
      const merged = mergeEntity(cur, table, u.id, u.fields) as unknown as PlayerState;
      const i = out.players.findIndex((p) => p.id === u.id);
      if (i === -1) out.players.push(merged); else out.players[i] = merged;
    } else if (u.kind === EntityKind.WILDLIFE) {
      encodePerf.linearIdLookups += 2;
      const cur = out.wildlife.find((w) => w.id === u.id);
      const merged = mergeEntity(cur, table, u.id, u.fields) as unknown as WildlifeState;
      const i = out.wildlife.findIndex((w) => w.id === u.id);
      if (i === -1) out.wildlife.push(merged); else out.wildlife[i] = merged;
    } else if (u.kind === EntityKind.BOSS) {
      encodePerf.linearIdLookups += 2;
      const cur = out.bosses.find((b) => b.id === u.id);
      const merged = mergeEntity(cur, table, u.id, u.fields) as unknown as BossState;
      const i = out.bosses.findIndex((b) => b.id === u.id);
      if (i === -1) out.bosses.push(merged); else out.bosses[i] = merged;
    }
  }
  return out;
}

function mergeEntity(
  cur: PlayerState | WildlifeState | BossState | undefined,
  table: readonly FieldSpec[],
  id: string,
  fields: Record<string, unknown>,
): AnyEntity {
  const out: AnyEntity = {};
  for (const spec of table) {
    if (spec.key in fields) out[spec.key] = fields[spec.key];
    else if (cur) {
      // The field table supplies the wire key; entities have no string index signature.
      const value: unknown = Reflect.get(cur, spec.key);
      out[spec.key] = value;
    }
    else out[spec.key] = defaultFor(spec);
  }
  out.id = id;
  return out;
}

function defaultFor(spec: FieldSpec): unknown {
  switch (spec.type) {
    case FieldType.POS: return 0;
    case FieldType.U8:
    case FieldType.U16:
    case FieldType.U32:
    case FieldType.I16: return 0;
    case FieldType.STR:
    case FieldType.HASH: return '';
    default: return 0;
  }
}

/* ═══════════════════════════ 6. 带宽估算 ═══════════════════════════ */

export interface BandwidthReport {
  players: number;
  frameBytes: number;
  /** 下行 KB/s = frameBytes × TICK_HZ / 1024。 */
  kbps: number;
  kbytesPerSec: number;
  breakdown: { label: string; bytes: number }[];
}

/**
 * 稳态帧字节估算模型。
 *
 * 假设(与文档 §5 参数表一一对应):
 *   * 20Hz;每帧每个玩家都动(最坏情况,现实约 60%~80%)。
 *   * 玩家本帧变更字段 = id(9) + x/y/z(12) + dir(1) = 22 字节值
 *     + 头部 u8 kind(1) + str id(1+8) + u32 mask(4) = 14 字节。→ 36 字节/人。
 *   * 玩家每帧约 1/20 概率触发 hp/stateFlag/weaponId 等低频字段变更,
 *     低频字段平均 3 字节值 + 摊到 mask 一起发 → 近似 +2 字节/人/帧。
 *   * 野生动物 8 只处于 AOI 内,每帧 6 只动:每只 42 字节。
 *   * Boss 1 只:每帧 33 字节(坐标 12 + 预警几何 13 + phase 1 + mask/op 7)。
 *   * 房间级 meta:每帧 chunkVersions 变化时 40 字节;稳态 20 帧才变 1 次 → 摊 2 字节/帧。
 *   * 报文头 10 字节(ver/op/tick/ackedSeq)+ 两级计数 4 字节 = 14 字节。
 */
export function estimateBandwidth(players: number, tickHz = 20): BandwidthReport {
  const STR_ID = 9;               // u8 长度 + 8 字节 id
  const perPlayer = 1 + STR_ID + 4 + 12 + 1 + 2; // kind+id+mask+xyz+dir+低频摊薄
  const wildlifeCount = 8;
  const wildlifeMoving = 6;
  const perWildlife = 1 + STR_ID + 4 + 12 + 1 + 2; // 42
  const perBoss = 1 + STR_ID + 4 + 12 + 1 + 13 + 2; // 33+... 见文档
  const header = 14;
  const roomMeta = 2;

  const breakdown = [
    { label: `玩家 ×${players}`, bytes: players * perPlayer },
    { label: `野怪 ×${wildlifeMoving}/${wildlifeCount}`, bytes: wildlifeMoving * perWildlife },
    { label: 'Boss ×1', bytes: perBoss },
    { label: '房间级 meta(摊薄)', bytes: roomMeta },
    { label: '报文头 + 计数', bytes: header },
  ];
  const frameBytes = breakdown.reduce((s, b) => s + b.bytes, 0);
  const kbytesPerSec = (frameBytes * tickHz) / 1024;
  return { players, frameBytes, kbps: kbytesPerSec, kbytesPerSec, breakdown };
}

/** 三档带宽表(4 / 8 / 16 人),测试与文档共用。 */
export function bandwidthTable(tickHz = 20): BandwidthReport[] {
  return [4, 8, 16].map((n) => estimateBandwidth(n, tickHz));
}

/* ═══════════════════════════ 7. Chunk 版本差量(地形增量) ═══════════════════════════ */

export interface ChunkDiffEntry {
  cx: number;
  cy: number;
  fromVersion: number;
  toVersion: number;
}

/** 比较两份 chunkVersions,给出需要重传的 Chunk 列表。 */
export function diffChunkVersions(
  prev: Record<string, number>,
  next: Record<string, number>,
): ChunkDiffEntry[] {
  const out: ChunkDiffEntry[] = [];
  for (const k of Object.keys(next)) {
    const from = prev[k] ?? 0;
    const to = next[k];
    if (from !== to) {
      const [cx, cy] = k.split(',').map(Number);
      out.push({ cx, cy, fromVersion: from, toVersion: to });
    }
  }
  return out.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
}

/** 单块 Chunk 的线上体积:1024 字节原始位压缩 + 8 字节头。 */
export function chunkWireBytes(): number {
  return FIELD_TYPE_BYTES.u32 === 4 ? 1024 + 8 : 1032;
}

export function makeChunkVersionKey(cx: number, cy: number): string {
  return chunkKey(cx, cy);
}

/** 定点换算再次导出,方便调用方只 import delta.ts。 */
export { POS_SCALE, quantizePos, dequantizePos };

/* ═══════════════ 8. NPC 帧(静态 NPC 表的**一次性**下发)WS-FND-188 ═══════════════
 *
 * ## 为什么 NPC 不走快照通道(而是自己一帧)
 * ```text
 * NPC 是**静态数据**(server/src/npc/defs.ts):坐标写死在设计图里、血量/状态都没有
 * ⇒ 进 20Hz 差量快照 = 每帧白编一份永不变的载荷,而且要给 wire.ts 的字段表
 *   新增一个 EntityKind(冻结层改动 + 所有按 kind 遍历的判据都要跟着动)。
 * ```
 * 而它**又必须**到客户端:接线前 `NPCS` 有数据、`dialogue.talk` 有纯函数、
 * `npcAt()` 有空间查询 —— 玩家**一个都看不到也点不到**(与 `obj` 立牌接线前同形)。
 * ⇒ 与地形帧(`shared/net/terrain.ts`)同款:**一次性**、自包含、带首字节 tag。
 *
 * ## 帧布局(小端)
 * ```text
 * ┌────────┬────────┬───────────┬─────────────────────────────────────────┐
 * │ tag u8 │ ver u8 │ count u16 │ count × NPC                             │
 * └────────┴────────┴───────────┴─────────────────────────────────────────┘
 *   NPC = ┌────────┬────────┬─────────┬─────────┬───────────────┐
 *         │ str id │ str name │ pos x i32 │ pos y i32 │ u8 hasQuest │
 *         └────────┴────────┴─────────┴─────────┴───────────────┘
 *         hasQuest = 1 ⇒ 再跟 ┌ str questId │ str title │ u16 needItemId │ u16 needCount ┐
 * ```
 * `str` = **分段** u8 长度前缀 + UTF-8(`ByteWriter.str` / `ByteReader.str`,
 * 与差量包的 id / `chunkVersions` 同一套编码,长度 ≥255 时自动分段)。
 * `pos` = 与线上坐标**同一份**定点口径(`POS_SCALE` + i32),不是另立一种浮点写法:
 * 两套口径的偏差只会在屏幕上表现为「NPC 比地板偏半格」,而那种缺陷不报错。
 *
 * ## 为什么带 tag(与地形帧同一条理由)
 * 两种二进制帧共用同一个 WS opcode(0x2)⇒ 不靠首字节就没有任何东西能把它们分开。
 * 首字节必须避开 `0x01`(FRAME_TEXT)/`0x02`(FRAME_BINARY)/`0x7b`(`{`)/
 * `PROTOCOL_VERSION = 3`(裸差量包首字节)⇒ 取 `0x4e`('N')。
 * ⚠️ **判据必须写在客户端的二进制分支里、在 `store.apply` 之前**(见
 * `client/src/net/session.ts`)—— 交给解码器的话,一条**形态完好**的 NPC 帧会以
 * 「协议版本不匹配:78」的形态报出来,而那个原因指向的是**编码器**
 * (本仓反复记的「症状名 ≠ 成因名」)。
 *
 * ## 错误口径(与 `terrain.ts` / 上面的字段口径同规)
 * ```text
 * 非空 id / 非有限坐标 / 越界 u16 / hasQuest 不是 0|1  ⇒ **抛错**(不静默截断)
 * 帧截断 / 尾部有垃圾 / 首字节不是 tag       ⇒ **抛错**(不"尽量解")
 * ```
 * 另有**不抛**的一档:`tryDecodeNpcFrame()` —— 运输层用它,坏帧变成
 * `lastNpcError` 里的一行字,而不是一条把连接打死的异常
 * (与 `SessionHandle.lastTerrainError` 同一取舍)。
 */

/**
 * NPC 帧的首字节 tag。
 *
 * `0x4e` = ASCII 'N'(地形帧用 `0x54` 'T')。改动它 = 改线上契约:
 * 客户端会把它当**差量包**送去解码(报「协议版本不匹配」),而服务端那边看起来一切正常。
 */
export const NPC_FRAME_TAG = 0x4e;

/** NPC 帧的线路版本。与 `PROTOCOL_VERSION` **分开**(两者的 bump 理由不同,同地形帧)。 */
export const NPC_WIRE_VERSION = 1;

/** 帧头:tag u8 + ver u8 + count u16 = 4 字节。 */
export const NPC_FRAME_HEADER_BYTES = 4;

/** 一帧最多装几个 NPC(`count` 字段是 u16)。 */
export const NPC_MAX_PER_FRAME = 0xffff;

/** 线上的一条任务追述(**只带 UI 要显示的字段**,不发奖励/账本)。 */
export interface NpcWireQuest {
  id: string;
  title: string;
  needItemId: number;
  needCount: number;
}

/**
 * 线上的一条 NPC —— 与 `server/src/npc/defs.ts` 的 `NpcDef` **同形状的一个子集**
 * (`id/name/home.x/home.y/quest`),`lines` 刻意**不上线**:
 * 台词由服务端按玩家任务状态在 `dialogue.talk()` 里选,**整份下发会让客户端
 * 手上有第二份台词表** —— 那正是「两端各说各的」的成因。
 */
export interface NpcWireDef {
  id: string;
  name: string;
  x: number;
  y: number;
  quest?: NpcWireQuest;
}

/** 解一帧 NPC 的结果(`decodeNpcFrame` 的返回)。 */
export interface DecodedNpcFrame {
  wireVersion: number;
  npcs: NpcWireDef[];
  /** 恰好消耗的字节数(尾部有垃圾时**抛错**,不是静默接受)。 */
  bytesConsumed: number;
}

/** 一帧字节是不是 NPC 帧(判据 = 首字节 tag + 至少一个帧头)。 */
export function isNpcFrame(bytes: Uint8Array): boolean {
  return bytes.byteLength >= NPC_FRAME_HEADER_BYTES && bytes[0] === NPC_FRAME_TAG;
}

/**
 * NPC 坐标的**唯一**校验口:与 pos 字段(见上面 §2 的 `toPosInt32`)同规 ——
 * 非有限值 / 量化后越界一律**抛错**,不钳位(钳位会把越界坐标变成一个
 * "看起来正常"的位置,而两端都读不出异常)。
 */
function npcPosInt32(field: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`${field} 非法取值:${String(v)}(坐标只接受有限数值 —— 不做静默钳位)`);
  }
  const exact = Math.round(v * POS_SCALE);
  if (exact > POS_INT32_MAX || exact < POS_INT32_MIN) {
    throw new Error(
      `NPC 坐标越界:${field}=${v}(量化后 ${exact} 超出 i32 定点 `
      + `${POS_INT32_MIN}..${POS_INT32_MAX})—— 不做静默钳位`,
    );
  }
  return quantizePos(v);
}

/** u16 字段的唯一校验口(件数 / 物品 id;越界 ⇒ 抛错,不回绕)。 */
function npcU16(field: string, v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 0xffff) {
    throw new Error(`${field} 非法取值:${String(v)}(要求 0..65535 的整数 —— 不做静默回绕)`);
  }
  return v;
}

/** 非空字符串字段的唯一校验口(`id` 空串会让"按 id 查 NPC"永远查不到)。 */
function npcStrId(field: string, v: unknown): string {
  if (typeof v !== 'string' || v.length === 0) {
    throw new Error(`${field} 非法取值:${String(v)}(必须是非空字符串)`);
  }
  return v;
}

/**
 * 编一帧 NPC 表(自包含)。
 *
 * 顺序 = 入参顺序 ⇒ 同一份表永远编出逐字节相同的帧(确定性,与 `encodeTerrainFrame` 同规)。
 * 空表是**合法**的:帧头 + `count = 0`(共 4 字节)—— 客户端据此得到"这个世界没有 NPC"
 * 这一**明确**结论,而不是"什么都没收到"。
 */
export function encodeNpcFrame(npcs: readonly NpcWireDef[]): Uint8Array {
  if (npcs.length > NPC_MAX_PER_FRAME) {
    throw new Error(`NPC 帧条数越界:${npcs.length} > ${NPC_MAX_PER_FRAME}(u16 计数)`);
  }
  const w = new ByteWriter();
  w.u8(NPC_FRAME_TAG);
  w.u8(NPC_WIRE_VERSION);
  w.u16(npcs.length);
  for (const n of npcs) {
    w.str(npcStrId('NPC.id', n.id));
    /* 名字允许空串(它是 UI 文案,不是键)⇒ 与 `writeField` 的 STR 分支同口径。 */
    w.str(typeof n.name === 'string' ? n.name : '');
    w.i32(npcPosInt32('NPC.x', n.x));
    w.i32(npcPosInt32('NPC.y', n.y));
    const q = n.quest;
    if (q === undefined) { w.u8(0); continue; }
    w.u8(1);
    w.str(npcStrId('NPC.quest.id', q.id));
    w.str(typeof q.title === 'string' ? q.title : '');
    w.u16(npcU16('NPC.quest.needItemId', q.needItemId));
    w.u16(npcU16('NPC.quest.needCount', q.needCount));
  }
  return w.finish();
}

/**
 * 解一帧 NPC。尾部有剩余字节 ⇒ **抛错**(与 `decodeTerrainFrame` / `decodePacket` 同规):
 * 静默接受会让"两帧粘在一起"看起来像"一帧解成功了"。
 */
export function decodeNpcFrame(bytes: Uint8Array): DecodedNpcFrame {
  if (bytes.byteLength < NPC_FRAME_HEADER_BYTES) {
    throw new Error(
      `NPC 帧截断:需要 ${NPC_FRAME_HEADER_BYTES} 字节帧头,实得 ${bytes.byteLength} 字节`,
    );
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = dv.getUint8(0);
  if (tag !== NPC_FRAME_TAG) {
    throw new Error(
      `不是 NPC 帧:首字节 ${tag} ≠ ${NPC_FRAME_TAG}`
      + '(把它当差量包解会更早报「协议版本不匹配」—— 那是**错的**对象)',
    );
  }
  const wireVersion = dv.getUint8(1);
  if (wireVersion !== NPC_WIRE_VERSION) {
    throw new Error(
      `NPC 帧线路版本不匹配:${wireVersion}(本地 ${NPC_WIRE_VERSION})—— 明确失败,不静默降级`,
    );
  }
  const count = dv.getUint16(2, true);
  const r = new ByteReader(bytes);
  r.pos = NPC_FRAME_HEADER_BYTES;
  const npcs: NpcWireDef[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = r.str();
    const name = r.str();
    const x = dequantizePos(r.i32());
    const y = dequantizePos(r.i32());
    const hasQuest = r.u8();
    if (hasQuest !== 0 && hasQuest !== 1) {
      throw new Error(
        `NPC 帧第 ${i} 条(${id})的 quest 标志非法:${hasQuest}(只接受 0 / 1 `
        + '—— 其余值会让"有任务"与"没任务"不可区分)',
      );
    }
    const npc: NpcWireDef = { id, name, x, y };
    if (hasQuest === 1) {
      npc.quest = {
        id: r.str(),
        title: r.str(),
        needItemId: r.u16(),
        needCount: r.u16(),
      };
    }
    npcs.push(npc);
  }
  if (r.pos !== bytes.length) {
    throw new Error(
      `NPC 帧尾部有 ${bytes.length - r.pos} 字节未消耗(解出 ${r.pos}/${bytes.length}B)`,
    );
  }
  return { wireVersion, npcs, bytesConsumed: r.pos };
}

/** `tryDecodeNpcFrame` 的结果:二选一,**没有第三种形态**(不会返回"半个表")。 */
export interface NpcFrameTryDecode {
  /** 解出来的表;`error !== null` 时它是**空表**(不是半份)。 */
  npcs: NpcWireDef[];
  /** `null` = 这一帧是好的。 */
  error: string | null;
}

/**
 * **不抛**的解码口 —— 运输层专用。
 *
 * ## 为什么运输层不能直接用 `decodeNpcFrame`
 * 一条坏帧(版本漂移 / 截断)抛进 socket 的 `message` 回调里,后果取决于调用方
 * 有没有 try/catch —— 而"取决于"就是本仓最忌的形态:漏了的那一处会让**整条连接**
 * 因为一条可忽略的坏帧而静默停摆。这里把失败变成**一个值**:
 * 调用方把它写进 `lastNpcError`(可读、可断言),连接照常活着。
 * 与 `SessionHandle.lastTerrainError` 同一条取舍:坏帧**出声**,但不算"载荷形态不对"。
 */
export function tryDecodeNpcFrame(bytes: Uint8Array): NpcFrameTryDecode {
  if (!(bytes instanceof Uint8Array)) {
    return { npcs: [], error: `NPC 帧载荷不是 Uint8Array(${typeof bytes})` };
  }
  try {
    return { npcs: decodeNpcFrame(bytes).npcs, error: null };
  } catch (e) {
    return { npcs: [], error: (e as Error).message };
  }
}

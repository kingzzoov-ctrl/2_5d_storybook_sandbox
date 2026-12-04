/**
 * WS-FND-333 —— G41:重连后 `ClientStateStore.ackedSeq_` 必须回到新连接起点。
 *
 * ## 病灶
 *
 * `ackedSeq_` 只进不退(`state_store.ts#apply`,WS-FND-113-12 钉着,防乱序帧倒退),
 * 而重连后命令序号从 1 重来、服务端新连接的 ack 也从 -1 重来 ⇒ store 里仍是上一条连接的
 * 最高 ack。`LocalPredictor.onAuthoritative` 按「`a > acked`」才剪队列,
 * 复位后的预测器首拍就被喂进旧 ack,此后 `a > acked` 恒假,待确认队列只增不减,
 * 直到新连接的 seq 追上旧 ack:队列卡满(`MAX_PENDING`)、预测被周期性重锚、玩家走得慢。
 *
 * ## 修法(方案 A1)
 *
 * store 上新增**一个**只供「新连接边界」调用的显式复位方法 `resetForNewConnection()`,
 * `session.ts` 在 `epoch += 1` 之后、`onOpen` 之前调它。`apply` 里的「只进不退」一字不动。
 * 只能原地复位、不能换对象:`boot.ts` 的 `authority` 是闭包常量、渲染层 20+ 处直接读它。
 *
 * ## 判据分工
 *
 * 1 行为:真 `createSession` + 假 socket,`onOpen` 回调里读到的 store ack 必须是 -1(含首连)
 * 2 行为:重连后新连接的 ack 照常推进(不被旧值压住)
 * 3 负对照:同一连接内乱序旧 ack 仍被忽略、`-1` 不抹掉已有值(113-12 的语义不许松)
 * 4 行为:store + predictor 走完整链,重连后待确认队列不卡满、不截断
 * 5 源码钉:复位调用夹在 `epoch += 1` 与 `onOpen` 之间;`ackedSeq_` 只有 apply 与复位方法两处写点
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPlayerState, createRoomState } from '../server/src/net/schema.ts';
import { PROTOCOL_VERSION, encodeFull } from '../shared/net/delta.ts';
import { LocalPredictor } from '../client/src/net/predictor.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';
import { createSession } from '../client/src/net/session.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 读**代码态**(剥注释):说明文字会引用这些名字,拿原文判会让判据恒真。 */
const readCode = (rel: string): string =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');

/* ═══════════════════════════ 夹具 ═══════════════════════════ */

interface FakeSock {
  binaryType: string;
  readyState: number;
  sent: Uint8Array[];
  send(d: Uint8Array): void;
  close(): void;
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  fire(type: string, ev?: unknown): void;
}

/** 假 socket:`close()` 不自动 fire('close')(与 WS-FND-167 / 113 同一写法)。 */
function fakeSocket(): FakeSock {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock: FakeSock = {
    binaryType: 'blob',
    readyState: 1,
    sent: [],
    send(d: Uint8Array): void { sock.sent.push(d); },
    close(): void { sock.readyState = 3; },
    addEventListener(type: string, fn: (ev: unknown) => void): void {
      const arr = handlers.get(type) ?? [];
      arr.push(fn);
      handlers.set(type, arr);
    },
    fire(type: string, ev?: unknown): void {
      for (const fn of handlers.get(type) ?? []) fn(ev ?? {});
    },
  };
  return sock;
}

function welcomeText(playerId = 'p333'): string {
  return JSON.stringify({
    t: 'welcome', playerId, roomId: 'r333',
    protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-x',
  });
}

/** 服务端裸发的二进制下行帧外面包 1 字节类型头(同 WS-12 的 `binaryFrame`)。 */
function binaryFrame(bytes: Uint8Array): ArrayBuffer {
  const f = new Uint8Array(bytes.length + 1);
  f[0] = 0x02;
  f.set(bytes, 1);
  return f.buffer as ArrayBuffer;
}

/** 把包头那 4 字节 ack 改成指定值(线上编码 = ack + 1;同 WS-FND-113 的 `withAck`)。 */
function withAck(bytes: Uint8Array, ack: number): Uint8Array {
  const b = Uint8Array.from(bytes);
  const v = ack + 1;
  b[6] = v & 0xff;
  b[7] = (v >> 8) & 0xff;
  b[8] = (v >> 16) & 0xff;
  b[9] = (v >> 24) & 0xff;
  return b;
}

/** 一帧全量快照(玩家位置固定在 (5,3),只有 tick 与 ack 可控)。FULL 不受单调门挡。 */
function fullFrame(tick: number, ack: number): Uint8Array {
  const st = createRoomState('r333');
  st.players.push(createPlayerState('p1', { name: '阿珍', x: 5, y: 3 }));
  return withAck(encodeFull(st, tick).bytes, ack);
}

interface Rig {
  socks: FakeSock[];
  store: ClientStateStore;
  /** 每次 `onOpen` 回调**当下**读到的 store ack(复位必须在 onOpen 之前完成,所以这里读的是复位后的值)。 */
  acksAtOpen: number[];
  session: ReturnType<typeof createSession>;
}

function rig(): Rig {
  const socks: FakeSock[] = [];
  const store = new ClientStateStore();
  const acksAtOpen: number[] = [];
  const session = createSession({
    url: 'ws://x/',
    makeSocket: () => { const f = fakeSocket(); socks.push(f); return f as never; },
    store,
    autoReconnectMs: 5,
    connectTimeoutMs: 0,
    handshakeTimeoutMs: 0,
    events: {
      onFrame: () => {},
      onOpen: () => { acksAtOpen.push(store.lastAckedSeq); },
    },
  });
  return { socks, store, acksAtOpen, session };
}

/** 首连:open → welcome → 一帧带 `ack` 的快照。 */
function firstConnection(r: Rig, ack: number): void {
  r.socks[0]!.fire('open');
  r.socks[0]!.fire('message', { data: welcomeText() });
  r.socks[0]!.fire('message', { data: binaryFrame(fullFrame(10, ack)) });
}

/** 主动重连并 open(新 socket 是 `socks[1]`)。 */
function reconnect(r: Rig): void {
  r.session.reconnect();
  r.socks[1]!.fire('open');
}

/* ═══════════════════════════ 1 onOpen 当下 ack 已回到 -1 ═══════════════════════════ */

test('FND333-1 ★★ 新连接 onOpen 当下 store ack 已是 -1(旧连接的最高 ack 不残留);首连同样是 -1', () => {
  const r = rig();
  firstConnection(r, 298);
  eq(r.store.lastAckedSeq, 298, '前置:首连后 store 记着服务端回的 ack = 298');
  reconnect(r);
  eq(r.acksAtOpen, [-1, -1], '★★ 首连与重连的 onOpen 当下读到的都是 -1(修前重连读到 298)');
  eq(r.store.lastAckedSeq, -1, '★ 重连 open 之后 store ack 仍是 -1(还没收到新连接的任何帧)');
  r.session.close();
});

/* ═══════════════════════════ 2 新连接上 ack 照常推进 ═══════════════════════════ */

test('FND333-2 ★★ 重连后新连接的 ack 照常推进:3 → 4 → 9(修前一直压在 298)', () => {
  const r = rig();
  firstConnection(r, 298);
  reconnect(r);
  r.socks[1]!.fire('message', { data: welcomeText() });
  r.socks[1]!.fire('message', { data: binaryFrame(fullFrame(1, 3)) });
  eq(r.store.lastAckedSeq, 3, '★★ 新连接第一帧 ack = 3 ⇒ 落账 3(修前被 298 压住)');
  r.socks[1]!.fire('message', { data: binaryFrame(fullFrame(2, 4)) });
  eq(r.store.lastAckedSeq, 4, '前进照常');
  r.socks[1]!.fire('message', { data: binaryFrame(fullFrame(3, 9)) });
  eq(r.store.lastAckedSeq, 9, '前进照常(跨过旧连接 298 之前的任何值都不被吞)');
  r.session.close();
});

/* ═══════════════════════════ 3 负对照:只进不退没有被放宽 ═══════════════════════════ */

test('FND333-3 ★ 负对照:同一连接内乱序旧 ack 仍被忽略,`-1` 不抹掉已有值(WS-FND-113-12 的语义不许松)', () => {
  const r = rig();
  firstConnection(r, 5);
  reconnect(r);
  r.socks[1]!.fire('message', { data: welcomeText() });
  r.socks[1]!.fire('message', { data: binaryFrame(fullFrame(1, 8)) });
  eq(r.store.lastAckedSeq, 8, '前置:新连接上 ack = 8');
  r.socks[1]!.fire('message', { data: binaryFrame(fullFrame(2, 5)) });
  eq(r.store.lastAckedSeq, 8, '★ 同连接内倒退的 ack(5)被忽略(负对照:把 apply 的门放宽会变回 5)');
  r.socks[1]!.fire('message', { data: binaryFrame(fullFrame(3, -1)) });
  eq(r.store.lastAckedSeq, 8, '★ 不带 ack 的帧(-1)不会把 8 抹成 -1');
  r.session.close();
});

/* ═══════════════════════════ 4 整条链:预测器队列不卡满 ═══════════════════════════ */

test('FND333-4 ★★★ 整条链:重连后 150 步,待确认队列不卡满、不截断(修前 120 / 30)', () => {
  const r = rig();
  firstConnection(r, 298);
  const predictor = new LocalPredictor({ x: 5, y: 3, z: 0 });
  reconnect(r);
  r.socks[1]!.fire('message', { data: welcomeText() });
  /* 与 main.ts 的 `resetLocalChain` 同一动作:预测器原地复位(acked 回 -1)、命令序号从 1 重来。 */
  predictor.reset(predictor.pos);
  const maxPending: number[] = [];
  for (let seq = 1; seq <= 150; seq += 1) {
    predictor.step({ seq, moveX: 0, moveY: 0, jump: false });
    /* 服务端总比客户端慢 2 拍:这一帧带回的 ack = seq - 2(站着不动,x / y 不会触发 SNAP 把队列清空而掩盖病灶)。 */
    r.store.apply(fullFrame(seq, seq - 2));
    predictor.onAuthoritative({ x: 5, y: 3, z: 0, ackedSeq: r.store.lastAckedSeq });
    maxPending.push(predictor.pendingCount);
  }
  ok(Math.max(...maxPending) <= 4, `★★ 待确认队列最大长度 ≤ 4(实测 ${Math.max(...maxPending)};修前卡满到 120)`);
  eq(predictor.pendingTruncated, 0, '★ 没有任何命令因队列超限被截断(修前 30)');
  eq(predictor.lastAckedSeq, 148, '预测器 acked 跟到最后一帧的 ack = 148');
  ok(predictor.prunedTotal >= 140, `★ 剪枝真的发生了(实测 ${predictor.prunedTotal};修前只在第一拍一次性剪掉 0 条)`);
  r.session.close();
});

/* ═══════════════════════════ 5 源码钉 ═══════════════════════════ */

test('FND333-5 源码钉:复位夹在 `epoch += 1` 与 `onOpen` 之间;`ackedSeq_` 只有 apply 与复位方法两处写点', () => {
  const sess = readCode('client/src/net/session.ts');
  const i = sess.indexOf('epoch += 1;');
  const j = sess.indexOf('opts.events.onOpen?.(epoch)');
  const k = sess.indexOf('store.resetForNewConnection()');
  ok(i >= 0 && j > i, '前提:session.ts 里 `epoch += 1` 在 `onOpen` 之前');
  ok(k > i && k < j, '★ 复位调用夹在 `epoch += 1` 与 `onOpen` 之间(复位必须在第一条上行与 onOpen 回调之前)');
  eq(sess.split('store.resetForNewConnection()').length - 1, 1, '复位调用点唯一');

  const store = readCode('client/src/net/state_store.ts');
  eq(store.split('pkt.ackedSeq > this.ackedSeq_').length - 1, 1, '★ apply 里「只进不退」的门仍在且唯一');
  eq((store.match(/this\.ackedSeq_ = /g) ?? []).length, 2, '★ `ackedSeq_` 的写点恰好两处:apply 与 resetForNewConnection');
  ok(/resetForNewConnection\(\): void \{/.test(store), 'store 上有显式的新连接复位方法');
});

report('WS-FND-333');

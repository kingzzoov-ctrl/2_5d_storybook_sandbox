/**
 * WS-FND-254 · 昼夜钟下行:客户端的天黑,和服务端刷夜行怪的那个「夜」是同一个夜(V4 / V7,同一块屏幕)。
 *
 * 修前客户端的钟是**本地占位钟**(`hourFromLocalClock`):进页面起算、约 6 分钟开始变暗,与服务端世界钟
 * (`WorldSim.hourOfDay`,0 帧 = 06:00,一天 1200 秒)没有任何关系 ⇒ 玩家看见天亮着、夜行怪已经在刷;
 * 反过来天黑了、怪还不来。服务端的钟早就有了,缺的只是把它**下行**:
 *
 *   服务端  宿主可选读口 `hourOfDay?()` → 房间 `worldHour()` → 运输层 `pushClock`
 *           (握手一次 + 与背包 / 地面物品同一个 5Hz 时间门里每连接一帧 `{t:'clock', hour}`)
 *   客户端  `session` 解析 → `onClock(hour, first)` → `boot.setServerClockHour` →
 *           `stage/day_night.ts` 的纯函数:两帧之间按「一天 = 1200 秒」外推;新读数到达不许让天色跳变
 *
 * 守的是「玩家屏幕上多了什么」(这一半是判据能看见的部分;真浏览器取证另做):
 *   1 帧里的钟点 == 宿主 `hourOfDay()`(逐位相等;读档后仍相等;跨过 24 点仍在 [0,24))
 *   2 读口缺席 ⇒ 不推帧不抛;读口抛错 ⇒ 吞掉本次、不冲垮广播循环、恢复后照常
 *   3 帧率钉在那个时间门里(不是每个 tick 一帧),且钟在门里真的往前走
 *   4 客户端:外推在一天边界环绕;小差追赶(最快 2 倍速、慢则停摆、永不倒退)、大差对齐(阈值 0.25 小时)
 *   5 从未收到服务端钟 ⇒ 回退本地占位钟(逐位不变);`dayHourOverride` 永远最优先
 *   6 断线重连后的第一帧直接对齐(不慢慢滑)
 *   7 boot.ts 真的消费这套逻辑(注入验证),且「本地占位钟」那段旧说明已改成与现实一致
 *
 * ⚠️ 期望值不从被测实现取:一天长度取服务端 `WorldSim.WORLD_DAY_SEC`,钟点帧数取 `secondsToTicks`,
 *    阈值 / 倍速在 `FND254-7` 里钉成字面量。
 * ⚠️ 服务端「握手即带钟点」「值逐位相等」的判据用**冻结循环**的服务端(`frameMs` 极大 ⇒ 广播循环一拍都不走),
 *    于是世界是静止的、帧只可能来自握手那一推;需要看钟在走的判据另用 20ms 循环。
 *
 * 运行:`tsx tests/WS-FND-254-clock-downlink.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, near, ok, report, results, test } from '../shared/testing/harness.ts';
import {
  CLOCK_CATCHUP_MAX_RATE, CLOCK_SNAP_HOURS, LOCAL_DAY_SEC,
  hourFromLocalClock, makeServerClock, parseClockFrame, pickDayHour,
  serverClockAt, serverClockPush, signedHourDiff, type ServerClock,
} from '../client/src/stage/day_night.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { createUser, migrate } from '../server/src/db/repo.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { secondsToTicks } from '../shared/types/physics.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
/** 钟点每个真实秒走多少:一天 `WORLD_DAY_SEC` 秒走 24 小时(取服务端的值,不取客户端的)。 */
const HPS = 24 / WorldSim.WORLD_DAY_SEC;
/** 追赶的最快倍速(设计值,字面量:判据不从被测实现取)。 */
const MAX_RATE = 2;
/** 1 游戏小时的帧数(与 FND59 同口径,由 `secondsToTicks` 派生,不写死)。 */
const FRAMES_PER_HOUR = secondsToTicks(WorldSim.WORLD_DAY_SEC / 24);

/* ═════════════ 1 客户端纯函数(node 下直接断言,不碰 three / DOM)═════════════ */

/** 一个已经收到过服务端读数的钟:`hour` 在本地时刻 `atMs` 到达(第一帧 ⇒ 直接对齐)。 */
function seeded(hour: number, atMs = 0): ServerClock {
  const c = makeServerClock();
  serverClockPush(c, hour, atMs, true);
  return c;
}
function at(c: ServerClock, ms: number): number {
  const v = serverClockAt(c, ms);
  if (v === null) throw new Error('前提:这个钟应当已经收到过服务端读数');
  return v;
}

test('FND254-1 parseClockFrame:形状对才收;不是 clock 帧 / 缺键 / 非数 / 非有限 / 越界 ⇒ null', () => {
  eq(parseClockFrame({ t: 'clock', hour: 6.5 }), 6.5, '好帧');
  eq(parseClockFrame({ t: 'clock', hour: 0 }), 0, '0 点是合法钟点(不能被当成「没有」)');
  eq(parseClockFrame({ t: 'clock', hour: 23.999 }), 23.999, '23.999 合法');
  eq(parseClockFrame({ t: 'clock', hour: 24 }), null, '24 不在 [0,24)');
  eq(parseClockFrame({ t: 'clock', hour: -0.001 }), null, '负数');
  eq(parseClockFrame({ t: 'clock', hour: 99 }), null, '越界');
  eq(parseClockFrame({ t: 'clock', hour: Number.NaN }), null, 'NaN');
  eq(parseClockFrame({ t: 'clock', hour: Number.POSITIVE_INFINITY }), null, 'Infinity');
  eq(parseClockFrame({ t: 'clock', hour: '6.5' }), null, '字符串');
  eq(parseClockFrame({ t: 'clock' }), null, '缺 hour');
  eq(parseClockFrame({ t: 'notice', hour: 6.5 }), null, '不是 clock 帧');
  eq(parseClockFrame({ hour: 6.5 }), null, '缺 t');
  eq(parseClockFrame(null), null, 'null');
  eq(parseClockFrame('clock'), null, '字符串');
  eq(parseClockFrame([6.5]), null, '数组');
});

test('FND254-2 signedHourDiff:带符号的最短钟点差,越过 24 点不被当成大差', () => {
  near(signedHourDiff(0.1, 23.9), 0.2, 1e-9, '0.1 比 23.9 快 0.2 小时');
  near(signedHourDiff(23.9, 0.1), -0.2, 1e-9, '反过来是 -0.2');
  near(signedHourDiff(10, 10), 0, 1e-12, '相等为 0');
  near(signedHourDiff(3, 20), 7, 1e-9, '3 点比 20 点快 7 小时(跨零)');
  near(signedHourDiff(20, 3), -7, 1e-9, '反过来 -7');
  eq(signedHourDiff(22, 10), -12, '恰好差半天 ⇒ -12(区间是 [-12,12),下界闭、上界开;两个方向都是 -12,不是 +12)');
  eq(signedHourDiff(10, 22), -12, '反过来同样是 -12');
  for (let a = 0; a < 24; a += 0.7) {
    for (let b = 0; b < 24; b += 1.3) {
      const d = signedHourDiff(a, b);
      ok(d >= -12 && d < 12, `差值落在 [-12,12):${a} - ${b} = ${d}`);
    }
  }
});

test('FND254-3 从未收到服务端读数 ⇒ serverClockAt 回答 null(不是 0 点、不是占位值)', () => {
  const c = makeServerClock();
  eq(serverClockAt(c, 0), null, '刚建出来');
  eq(serverClockAt(c, 1e9), null, '过多久都是 null');
});

test('FND254-3b 坏数不污染钟:push 忽略非有限的 hour / nowMs;at 对非有限的 nowMs 不外推(不是算出 NaN 再被 wrapHour 悄悄变成正午)', () => {
  const never = makeServerClock();
  serverClockPush(never, Number.NaN, 0, true);
  serverClockPush(never, Number.POSITIVE_INFINITY, 0, true);
  serverClockPush(never, 10, Number.NaN, true);
  serverClockPush(never, 10, Number.NEGATIVE_INFINITY, true);
  eq(serverClockAt(never, 0), null, '从没收到过好读数 + 一串坏读数 ⇒ 仍是「没收到过」(不是被写成正午 12 点、也不是 seen)');

  const c = seeded(6, 1000);
  serverClockPush(c, Number.NaN, 2000, true);
  serverClockPush(c, 20, Number.NaN, true);
  serverClockPush(c, 20, Number.POSITIVE_INFINITY, false);
  eq(at(c, 1000), 6, '坏读数之后状态原样:锚点时刻仍是 6');
  near(at(c, 1000 + 50_000), 7, 1e-9, '坏读数之后锚点没动:50 秒后是 7(锚点被写成 NaN 的话这里会是 12)');

  eq(serverClockAt(c, Number.NaN), 6, '查询时刻是 NaN ⇒ 不外推,停在锚点读数');
  eq(serverClockAt(c, Number.POSITIVE_INFINITY), 6, '查询时刻是 Infinity ⇒ 同样不外推(不是外推无穷久再变成 12)');
  const g = seeded(10);
  serverClockPush(g, 10.2, 0, false);
  eq(serverClockAt(g, Number.NaN), 10, '追赶中查询时刻是 NaN ⇒ 仍是 10(追赶项也不能吃进 NaN)');
  eq(serverClockAt(g, Number.POSITIVE_INFINITY), 10, '追赶中查询时刻是 Infinity ⇒ 仍是 10');
});

test('FND254-4 外推:两帧之间按「一天 = 服务端 WORLD_DAY_SEC 秒」走,在一天边界环绕,永远在 [0,24)', () => {
  const c = seeded(6, 1000);
  eq(at(c, 1000), 6, '到达那一刻 = 服务端读数');
  near(at(c, 1000 + 50_000), 7, 1e-9, '50 秒 = 1 游戏小时');
  near(at(c, 1000 + 600_000), 18, 1e-9, '半天 = +12 点');
  near(at(c, 1000 + WorldSim.WORLD_DAY_SEC * 1000), 6, 1e-6, '整天回到同一个钟点');
  const w = seeded(23.99, 0);
  near(at(w, 1000), 0.01, 1e-9, '23.99 过 1 秒越过 24 点环绕到 0.01(不是 24.01)');
  near(at(w, 10_000), 24.19 - 24, 1e-9, '过 10 秒 = 0.18(= 23.99 + 0.2 - 24)');
  for (let ms = 0; ms <= 3_000_000; ms += 7_000) {
    const v = at(w, ms);
    ok(v >= 0 && v < 24, `钟点必须落在 [0,24):${ms}ms ⇒ ${v}`);
  }
  eq(at(seeded(6, 1000), 900), 6, '查询时刻早于到达时刻(rAF 时间戳比事件回调略早)⇒ 不外推负时长,钟不倒退');
});

test('FND254-5 小差(服务端比屏幕快 0.2 小时):到达那一刻一格不动,最快 2 倍速追,追上后与服务端外推一致,全程不超过服务端', () => {
  const c = seeded(10);
  serverClockPush(c, 10.2, 0, false);
  eq(at(c, 0), 10, '新读数到达的那一刻,屏幕上的钟点不许跳');
  let prev = at(c, 0);
  for (let ms = 100; ms <= 14_000; ms += 100) {
    const v = at(c, ms);
    const server = 10.2 + (ms / 1000) * HPS;
    ok(v >= prev, `追赶期间不倒退:${ms}ms ${prev} -> ${v}`);
    ok(v - prev <= MAX_RATE * HPS * 0.1 + 1e-9, `每 100ms 最多走 ${MAX_RATE} 倍速:${ms}ms 走了 ${v - prev}`);
    ok(v <= server + 1e-9, `不会越过服务端:${ms}ms 屏幕 ${v} / 服务端 ${server}`);
    if (ms <= 9_000) ok(v < server - 1e-6, `追上之前还在服务端后面:${ms}ms`);
    if (ms >= 10_100) near(v, server, 1e-9, `追上之后逐位跟服务端外推:${ms}ms`);
    prev = v;
  }
});

test('FND254-5b 新读数是跟「屏幕上此刻的钟点」比,不是跟「上一次服务端读数」比', () => {
  const c = seeded(10, 0);
  /* 100 秒后屏幕外推到 12.0;服务端这时说 12.2:差 0.2 ⇒ 平滑追,而不是因为「离上次读数 2.2 小时」就跳。 */
  serverClockPush(c, 12.2, 100_000, false);
  eq(at(c, 100_000), 12, '差 0.2 小时(< 阈值)⇒ 屏幕仍是 12.0,不跳');
});

test('FND254-6 小差(服务端比屏幕慢 0.2 小时):钟停摆等服务端追上,绝不倒退', () => {
  const c = seeded(10);
  serverClockPush(c, 9.8, 0, false);
  eq(at(c, 0), 10, '到达那一刻不动(天色不回退)');
  let prev = at(c, 0);
  for (let ms = 100; ms <= 14_000; ms += 100) {
    const v = at(c, ms);
    ok(v >= prev, `慢的时候也不倒退:${ms}ms ${prev} -> ${v}`);
    if (ms <= 9_000) eq(v, 10, `服务端追上之前钟停在 10.0:${ms}ms`);
    if (ms >= 10_100) near(v, 9.8 + (ms / 1000) * HPS, 1e-9, `追上之后逐位跟服务端外推:${ms}ms`);
    prev = v;
  }
});

test('FND254-7 阈值钉死:差 < 0.25 小时平滑追,>= 0.25 小时直接对齐(两个方向各一对)', () => {
  eq(CLOCK_SNAP_HOURS, 0.25, '对齐阈值 = 0.25 游戏小时(= 12.5 秒世界时间)');
  eq(CLOCK_CATCHUP_MAX_RATE, MAX_RATE, '追赶最快倍速 = 2');
  const upSlew = seeded(10); serverClockPush(upSlew, 10.2499, 0, false);
  eq(at(upSlew, 0), 10, '快 0.2499 ⇒ 平滑');
  const upSnap = seeded(10); serverClockPush(upSnap, 10.25, 0, false);
  eq(at(upSnap, 0), 10.25, '快 0.25 ⇒ 对齐');
  const dnSlew = seeded(10); serverClockPush(dnSlew, 9.7501, 0, false);
  eq(at(dnSlew, 0), 10, '慢 0.2499 ⇒ 平滑');
  const dnSnap = seeded(10); serverClockPush(dnSnap, 9.75, 0, false);
  eq(at(dnSnap, 0), 9.75, '慢 0.25 ⇒ 对齐');
});

test('FND254-8 大差(读档 / 换房)直接对齐;跨 24 点的小差仍按小差平滑(不被误判成 23.8 小时的大差)', () => {
  const c = seeded(10);
  serverClockPush(c, 14, 5000, false);
  eq(at(c, 5000), 14, '差 4 小时 ⇒ 立刻是 14.0');
  near(at(c, 5000 + 50_000), 15, 1e-9, '对齐之后继续按服务端速率外推');
  const half = seeded(10);
  serverClockPush(half, 22, 0, false);
  eq(at(half, 0), 22, '差 12 小时(最大差)⇒ 对齐');

  const wrap = seeded(23.9);
  serverClockPush(wrap, 0.1, 0, false);
  eq(at(wrap, 0), 23.9, '23.9 → 0.1 只差 0.2 小时 ⇒ 平滑,屏幕仍是 23.9(朴素的 |a-b| 会把它当成 23.8 小时的大差而跳变)');
  let prev = at(wrap, 0);
  for (let ms = 100; ms <= 14_000; ms += 100) {
    const v = at(wrap, ms);
    ok(signedHourDiff(v, prev) >= -1e-9, `跨零追赶也不倒退:${ms}ms ${prev} -> ${v}`);
    prev = v;
  }
  near(at(wrap, 10_100), 0.1 + 10.1 * HPS, 1e-9, '追上后与服务端外推一致(已越过 24 点)');
});

test('FND254-9 first=true(断线重连后的第一帧)⇒ 哪怕只差 0.05 小时也直接对齐', () => {
  const c = seeded(10);
  serverClockPush(c, 10.05, 0, true);
  eq(at(c, 0), 10.05, 'first ⇒ 对齐');
  const d = seeded(10);
  serverClockPush(d, 10.05, 0, false);
  eq(at(d, 0), 10, '对照:非 first 的同样差值是平滑');
});

test('FND254-10 pickDayHour:override 永远最优先;其次服务端钟;从没收到过 ⇒ 本地占位钟逐位不变', () => {
  const seen = seeded(12);
  eq(pickDayHour(null, seen, 0, 3), 12, '没有 override、收到过服务端钟 ⇒ 服务端钟');
  eq(pickDayHour(20, seen, 0, 3), 20, 'override 压过服务端钟');
  eq(pickDayHour(0, seen, 0, 3), 0, 'override = 0(午夜)是合法值,不能被当成「没设」');
  const midnight = seeded(0, 0);
  eq(pickDayHour(null, midnight, 0, 3), 0, '服务端钟读数恰为 0 点(午夜)是合法值:不能被 || 吞掉而退回占位钟(此刻占位钟 = 3)');
  eq(pickDayHour(5, makeServerClock(), 0, 3), 5, '没有服务端钟时 override 照样最优先');
  const never = makeServerClock();
  for (const elapsed of [0, 1, 12_345.678, 1e9, -5000, Number.NaN]) {
    const local = hourFromLocalClock(elapsed);
    ok(Object.is(pickDayHour(null, never, elapsed, local), local), `从没收到过 ⇒ 与占位钟逐位相同(elapsed=${elapsed})`);
  }
  ok(LOCAL_DAY_SEC === WorldSim.WORLD_DAY_SEC, '前提:占位钟一天长度 = 服务端世界日(与 FND215-8 同一口径)');
});

/* ═════════════ 2 真会话(假 socket):session 解析 `t:'clock'` ═════════════ */

const enc = new TextEncoder();
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

/** 起一个会话(假 socket,与 WS-FND-239 同一手法),可重连:每次拨号都换一条新 socket。 */
function fakeNet(events: { onClock?: (hour: number, first: boolean) => void; onDrop?: (r: string) => void }) {
  type Fire = (t: string, ev: unknown) => void;
  const socks: Fire[] = [];
  const makeSocket = (): WebSocketLike => {
    const handlers = new Map<string, ((ev: unknown) => void)[]>();
    const sock = {
      binaryType: 'blob',
      readyState: 1,
      send(): void { /* 上行这里不测 */ },
      close(): void { sock.readyState = 3; },
      addEventListener(t: string, fn: (ev: never) => void): void {
        if (!handlers.has(t)) handlers.set(t, []);
        handlers.get(t)?.push(fn as (ev: unknown) => void);
      },
    };
    socks.push((t, ev) => {
      let payload = ev;
      if (t === 'message') {
        const d = (ev as { data?: unknown }).data;
        payload = { data: sock.binaryType === 'arraybuffer' ? d : new Blob([d as ArrayBuffer]) };
      }
      for (const h of handlers.get(t) ?? []) h(payload);
    });
    return sock as unknown as WebSocketLike;
  };
  const s = createSession({
    url: 'ws://fnd254/', makeSocket,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...events },
  });
  const cur = (): Fire => socks[socks.length - 1];
  const send = (obj: unknown): void => cur()('message', { data: asFrame(enc.encode(JSON.stringify(obj))) });
  const handshake = (): void => {
    cur()('open', {});
    send({ t: 'welcome', playerId: 'p1', roomId: 'r254', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd254' });
  };
  return { s, send, handshake, reconnect: (): void => { s.reconnect(); }, dialed: (): number => socks.length };
}

test('FND254-11 真会话:钟点帧 ⇒ onClock(hour, first);第一帧 first=true 之后 false;坏帧 onDrop 留痕、不递给上层、不吃掉 first;重连后第一帧又是 first=true', () => {
  const seen: [number, boolean][] = [];
  const drops: string[] = [];
  const net = fakeNet({ onClock: (h, first) => seen.push([h, first]), onDrop: (r) => drops.push(r) });
  net.handshake();
  eq(net.s.state, 'live', '握手完成 ⇒ live');

  net.send({ t: 'clock', hour: 6.5 });
  eq(seen, [[6.5, true]], '第一帧:first=true');
  net.send({ t: 'clock', hour: 6.6 });
  eq(seen[1], [6.6, false], '第二帧:first=false');

  net.send({ t: 'clock', hour: 'x' });
  net.send({ t: 'clock', hour: 24 });
  net.send({ t: 'clock' });
  eq(seen.length, 2, '三个坏帧都不递给上层');
  eq(drops.length, 3, '三个坏帧各留一条 onDrop');
  ok(drops.every((d) => !d.includes('未知文本报文')), '钟点帧不再落进「未知报文」分支');
  net.send({ t: 'clock', hour: 7 });
  eq(seen[2], [7, false], '坏帧之后的好帧照常(first 早已过去)');
  eq(net.s.clockFrames, 3, 'clockFrames 只数好帧');

  net.reconnect();
  eq(net.dialed(), 2, '前提:重连换了一条新 socket');
  net.handshake();
  net.send({ t: 'clock', hour: 'bad' });
  eq(seen.length, 3, '重连后的坏帧不递给上层');
  net.send({ t: 'clock', hour: 7.1 });
  eq(seen[3], [7.1, true], '重连后的第一个**好**帧又是 first=true(坏帧没有把它吃掉)');
  net.send({ t: 'clock', hour: 7.2 });
  eq(seen[4], [7.2, false], '之后恢复 false');
});

test('FND254-12 断线重连后第一帧直接对齐:链路 session → serverClockPush → 屏幕钟点', () => {
  const clock = makeServerClock();
  let nowMs = 0;
  const net = fakeNet({ onClock: (h, first) => serverClockPush(clock, h, nowMs, first) });
  net.handshake();
  nowMs = 1000;
  net.send({ t: 'clock', hour: 10 });
  eq(at(clock, 1000), 10, '第一帧对齐');
  nowMs = 31_000;
  net.send({ t: 'clock', hour: 10.6 });
  eq(at(clock, 31_000), 10.6, '正常运行中的 0.0 差(外推 10 + 0.6)⇒ 照常');
  /* 断线 5 分钟:客户端自己外推,服务端那边的世界被读档回到别处(差 4 小时以内也要直接对齐) */
  nowMs = 331_000;
  net.reconnect();
  net.handshake();
  net.send({ t: 'clock', hour: 16.55 });
  eq(at(clock, 331_000), 16.55, '重连后第一帧直接对齐');
  /* 对照:同样的 0.1 小时差,不是重连后第一帧 ⇒ 平滑,不跳 */
  nowMs = 332_000;
  net.send({ t: 'clock', hour: 16.8 });
  ok(at(clock, 332_000) < 16.6, '非首帧的小差:不跳');
});

/* ═════════════ 3 真服务端(真 ws)═════════════ */

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs = 4000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    if (cond()) return true;
    await sleep(15);
  }
  return cond();
}
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}
/** 上行文本帧 = 1 字节 tag(0x01)+ JSON。 */
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = enc.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}
type TextFrame = { t?: string; [k: string]: unknown };
function connect(port: number, userId: string): { ws: WebSocket; texts: TextFrame[] } {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const texts: TextFrame[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    texts.push(JSON.parse(ev.data) as TextFrame);
  }) as never);
  return { ws, texts };
}
const clocksOf = (c: { texts: TextFrame[] }): TextFrame[] => c.texts.filter((f) => f.t === 'clock');

type Rt = ReturnType<typeof assemble>['runtime'];
function world(): { rt: Rt; sim: WorldSim } {
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 32 });
  return { rt: a.runtime, sim: a.host as unknown as WorldSim };
}
/** 冻结循环的服务端:广播循环一拍都不走 ⇒ 世界静止,钟点帧只可能来自握手那一推。 */
function frozen(rt: Rt) {
  return startWsServer({ port: 0, room: rt as never, frameMs: 1_000_000, requireToken: false });
}

await atest('FND254-13 真服务端:握手那一刻就带钟点,值逐位 == 宿主 hourOfDay();世界走了新连接读到的也跟着走;跨过 24 点仍在 [0,24)', async () => {
  const { rt, sim } = world();
  sim.advance(FRAMES_PER_HOUR * 3 + 17);
  const srv = await frozen(rt);
  const c1 = connect(srv.port, 'a_k1');
  const c2 = connect(srv.port, 'a_k2');
  const c3 = connect(srv.port, 'a_k3');
  try {
    ok(await until(() => clocksOf(c1).length >= 1), '握手后收到了钟点帧(广播循环一拍都没走,只可能来自握手那一推)');
    const f1 = clocksOf(c1)[0];
    eq(f1.hour, sim.hourOfDay(), '帧里的钟点逐位等于宿主 hourOfDay()');
    ok(Math.abs((f1.hour as number) - (6 + 3 + 17 / FRAMES_PER_HOUR)) < 1e-6, '前提:世界确实推进到了 9 点多(不是缺省值)');
    eq(Object.keys(f1).sort(), ['hour', 't'], '帧形状:只有 t 与 hour');
    eq(parseClockFrame(f1), sim.hourOfDay(), '客户端解析器认得服务端真发出的帧(服务端 ↔ 客户端的契约)');
    const iWelcome = c1.texts.findIndex((f) => f.t === 'welcome');
    ok(iWelcome >= 0 && iWelcome < c1.texts.findIndex((f) => f.t === 'clock'), '钟点帧在 welcome 之后');
    ok(await until(() => clocksOf(c2).length >= 1 && clocksOf(c3).length >= 1), '三个连接各自握手各收一帧');
    eq(srv.clockFramesSent(), 3, '三个连接各一帧(循环冻结,没有别的来源)');

    sim.advance(FRAMES_PER_HOUR);
    const c4 = connect(srv.port, 'a_k4');
    ok(await until(() => clocksOf(c4).length >= 1), '世界走了之后的新连接也收到');
    near((clocksOf(c4)[0].hour as number) - (f1.hour as number), 1, 1e-9, '世界走了 1 游戏小时,新连接读到的钟点也多了 1 小时(读口是现读,不是缓存)');
    c4.ws.close();

    sim.advance(FRAMES_PER_HOUR * 16);
    const c5 = connect(srv.port, 'a_k5');
    try {
      ok(await until(() => clocksOf(c5).length >= 1), '跨 24 点之后的新连接也收到');
      const h5 = clocksOf(c5)[0].hour as number;
      eq(h5, sim.hourOfDay(), '跨过 24 点后仍逐位相等');
      ok(h5 >= 0 && h5 < 24, `钟点在 [0,24):${h5}`);
      ok(h5 < (f1.hour as number), '确实环绕过了(26 点多 ⇒ 2 点多)');
    } finally {
      c5.ws.close();
    }
  } finally {
    for (const c of [c1, c2, c3]) c.ws.close();
    await srv.close();
  }
});

await atest('FND254-14 读档后钟点仍相等:存档时的钟点 == 读回来的宿主钟点 == 新连接收到的钟点;没读档的新世界是 6 点(负对照)', async () => {
  const ROOM = 'room_c254';
  const db = new MemoryDb();
  migrate(db, T0);
  createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  const a1 = assemble({ roomId: ROOM, ownerId: 'u_owner', db, sizeCells: 16 });
  const sim1 = a1.host as unknown as WorldSim;
  sim1.advance(FRAMES_PER_HOUR * 13 + 321);
  const saved = sim1.hourOfDay();
  ok(Math.abs(saved - 6) > 10, `前提:存档时世界钟已不在起点(${saved})`);
  sim1.saveToDb(db, ROOM, T0 + 9);

  const a2 = assemble({ roomId: ROOM, ownerId: 'u_owner', db, sizeCells: 16 });
  const sim2 = a2.host as unknown as WorldSim;
  eq(sim2.hourOfDay(), saved, '前提:读档后宿主钟点 = 存档时的钟点(帧号读回来了)');
  eq(world().sim.hourOfDay(), 6, '负对照:没读档的新世界是 06:00(夹具有区分力)');

  const srv = await frozen(a2.runtime);
  const c = connect(srv.port, 'a_k6');
  try {
    ok(await until(() => clocksOf(c).length >= 1), '读档后的世界,新连接收到钟点帧');
    eq(clocksOf(c)[0].hour, saved, '帧里的钟点 == 存档时的钟点(读档后仍相等)');
  } finally {
    c.ws.close();
    await srv.close();
  }
});

await atest('FND254-15 房间读口 worldHour():宿主没有 / 宿主为空 ⇒ null(如实「读不了」);有 ⇒ 原样', async () => {
  const { rt, sim } = world();
  eq(rt.worldHour(), sim.hourOfDay(), '真宿主:房间读口 == 宿主 hourOfDay()');
  const keep = rt.worldSaveHost;
  try {
    rt.worldSaveHost = null;
    eq(rt.worldHour(), null, '没有宿主 ⇒ null');
    rt.worldSaveHost = {} as never;
    eq(rt.worldHour(), null, '宿主没有 hourOfDay ⇒ null');
    rt.worldSaveHost = { hourOfDay: () => 13.5 } as never;
    eq(rt.worldHour(), 13.5, '宿主有读口 ⇒ 原样转发');
    /* 宿主读到的不是 [0,24) 的有限数 ⇒ null:客户端解析器会把它整帧作废,与其下发再被丢,不如不发。
       ⚠️ 上下界各钉一对(0 与 23.999 放行;-0.001 与 24 拒绝),否则「只校验有限性」与「全不校验」都漏得过去。 */
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.001, 24, 24.5, 99]) {
      rt.worldSaveHost = { hourOfDay: () => bad } as never;
      eq(rt.worldHour(), null, `宿主读到 ${bad} ⇒ null(不是 [0,24) 的有限数)`);
    }
    for (const good of [0, 0.00003125, 23.999, 23.99996875]) {
      rt.worldSaveHost = { hourOfDay: () => good } as never;
      eq(rt.worldHour(), good, `宿主读到 ${good} ⇒ 逐位原样(0 点与 24 点前一刻都是合法钟点)`);
    }
  } finally {
    rt.worldSaveHost = keep;
  }
});

await atest('FND254-16 读口缺席 ⇒ 不推钟点帧、不抛、别的帧照常;读口抛错 ⇒ 吞掉本次、不关连接、不冲垮循环,恢复后照常下发', async () => {
  const { rt } = world();
  const uncaught: string[] = [];
  const onUncaught = (e: Error): void => { uncaught.push(e.message); };
  process.on('uncaughtException', onUncaught);
  const logs: string[] = [];
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false, onLog: (m) => { logs.push(m); } });
  const c1 = connect(srv.port, 'a_k7');
  const c2 = connect(srv.port, 'a_k8');
  try {
    /* a) 缺席:房间对象上没有 worldHour(与「宿主没实现」同一条运输层分支) */
    (rt as unknown as { worldHour?: unknown }).worldHour = undefined;
    ok(await until(() => c1.texts.some((f) => f.t === 'welcome') && c2.texts.some((f) => f.t === 'welcome')), '前提:两人握手完成');
    ok(await until(() => c1.texts.some((f) => f.t === 'inventory')), '别的帧(背包)照常下发,说明连接与循环是活的');
    await sleep(600);
    eq(srv.clockFramesSent(), 0, '读口缺席 ⇒ 计数为 0');
    eq(clocksOf(c1).length + clocksOf(c2).length, 0, '读口缺席 ⇒ 一帧钟点都没推');
    eq(uncaught, [], '读口缺席不抛');
    eq(logs.filter((l) => l.includes('worldHour')), [], '读口缺席是「没有这件事」:静默跳过,不是每个时间门记一条「抛错」(靠 try/catch 吞 TypeError 也算错)');

    /* a2) 读口在、但回 null(宿主读不了钟):同样不推、不计数、不记错 */
    (rt as unknown as { worldHour: () => number | null }).worldHour = () => null;
    await sleep(600);
    eq(srv.clockFramesSent(), 0, '读口回 null ⇒ 计数为 0');
    eq(clocksOf(c1).length + clocksOf(c2).length, 0, '读口回 null ⇒ 一帧钟点都没推(不能把 null 当成 0 点下发)');
    eq(logs.filter((l) => l.includes('worldHour')), [], '读口回 null 不是错误,不记日志');

    /* b) 抛错 */
    let thrown = 0;
    (rt as unknown as { worldHour: () => number | null }).worldHour = () => { thrown += 1; throw new Error('读口坏了(测试注入)'); };
    ok(await until(() => thrown >= 2), '前提:广播循环真的碰到了会抛错的读口');
    eq(srv.clockFramesSent(), 0, '读口抛错 ⇒ 不计数');
    eq(c1.ws.readyState, WebSocket.OPEN, '读口抛错不关连接');
    eq(c2.ws.readyState, WebSocket.OPEN, '读口抛错不关别人的连接');
    eq(uncaught, [], '读口抛错被吞掉(没有未捕获异常)');
    const framesBefore = c1.texts.length;
    await sleep(500);
    ok(c1.texts.length >= framesBefore, '循环没有被冲垮(连接仍可收帧)');

    /* c) 恢复 */
    delete (rt as unknown as { worldHour?: unknown }).worldHour;
    ok(await until(() => clocksOf(c1).length >= 1 && clocksOf(c2).length >= 1), '读口恢复后两个连接都收到了钟点');
  } finally {
    process.off('uncaughtException', onUncaught);
    for (const c of [c1, c2]) c.ws.close();
    await srv.close();
  }
});

await atest('FND254-17 帧率钉在广播时间门里(不是每个 tick 一帧):1.2 秒内 2..8 帧;且钟在门里真的往前走', async () => {
  const { rt } = world();
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const c = connect(srv.port, 'a_k9');
  try {
    ok(await until(() => clocksOf(c).length >= 1), '握手那一帧到了');
    const n0 = clocksOf(c).length;
    await sleep(1200);
    const got = clocksOf(c).length - n0;
    ok(got >= 2 && got <= 8, `1.2 秒内应收到约 6 帧(5Hz 时间门),实收 ${got}(若每个 20ms 的 tick 都推会是 60 帧)`);
    const hours = clocksOf(c).map((f) => f.hour as number);
    for (let i = 1; i < hours.length; i += 1) {
      ok(hours[i] > hours[i - 1], `钟在走:第 ${i} 帧 ${hours[i]} 应大于上一帧 ${hours[i - 1]}`);
    }
  } finally {
    c.ws.close();
    await srv.close();
  }
});

/* ═════════════ 4 boot.ts 真的消费这套逻辑(注入验证)+ 旧说明已改正 ═════════════ */

/** boot.ts 去注释后的代码:说明文字里会引用这些名字,拿原文去 includes 会让判据恒真。 */
function bootCode(): string {
  const raw = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

test('FND254-18 boot.ts 接线(注入验证):每帧经 pickDayHour(override 优先 → 服务端钟 → 占位钟);setServerClockHour 把读数推进同一个钟', () => {
  const code = bootCode();
  ok(/dayHourNow\s*=\s*pickDayHour\(\s*dayHourOverride\s*,\s*serverClock\s*,\s*frameNowMs\s*,\s*hourFromLocalClock\(frameNowMs - clockStartMs\)\s*\)/.test(code),
    '昼夜钟每帧取值走 pickDayHour:override 最优先,其次服务端钟,最后占位钟');
  ok(/const serverClock = makeServerClock\(\)/.test(code), 'boot 持有一个服务端钟');
  ok(/setServerClockHour:\s*\(hour,\s*first\)\s*=>\s*\{\s*serverClockPush\(serverClock,\s*hour,\s*performance\.now\(\),\s*first\);\s*\}/.test(code),
    'BootHandle.setServerClockHour 把 (hour, first) 推进服务端钟,时间用 performance.now()');
  ok(/dayHourOverride\s*=\s*h;/.test(code), '调试口 setHour 仍写 dayHourOverride(截图差分靠它)');
  ok(/serverHour:\s*\(\)/.test(code), '调试口多一个 serverHour(),取证时能分清屏幕钟点来自服务端还是占位钟');
});

test('FND254-19 旧说明已改正:boot.ts 与 day_night.ts 不再写「服务端没有下行钟点 / 本地占位钟」的过时话', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const dn = readFileSync(new URL('../client/src/stage/day_night.ts', import.meta.url), 'utf8');
  ok(!boot.includes('昼夜钟目前是**本地占位钟**'), 'boot.ts 里的旧说明必须改成与现实一致');
  ok(!boot.includes('但没有下行给客户端'), 'boot.ts 不许再说服务端钟没有下行');
  ok(!dn.includes('服务端目前**没有**把昼夜时钟下行给客户端'), 'day_night.ts 头部的旧说明必须改成与现实一致');
  ok(boot.includes('WS-FND-254'), 'boot.ts 的昼夜钟说明记录了 WS-FND-254');
});

/** main.ts 去注释后的代码(同 `bootCode`:说明文字里会引用这些名字,拿原文去匹配会让判据恒真)。 */
function mainCode(): string {
  const raw = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

test('FND254-20 main.ts 接线(注入验证):session.onClock 把 (hour, first) 原样交给 handle.setServerClockHour;缺这一行服务端钟永远到不了屏幕', () => {
  const code = mainCode();
  ok(/onClock:\s*\(hour,\s*first\)\s*=>\s*\{\s*handle\.setServerClockHour\(hour,\s*first\);\s*\}/.test(code),
    'createSession 的事件里 onClock 必须转给 handle.setServerClockHour(hour, first);first 不能丢(断线重连后第一帧靠它直接对齐)');
});

report('WS-FND-254');

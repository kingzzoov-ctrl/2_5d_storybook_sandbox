/**
 * WS-FND-322 · G35:停机序列 `shutdownServer`——先停传输层并等它收完,再终存,最后关库;失败各留读数、从不 reject、重复调用不二次终存。
 *
 * ## 修前的缺口(基底 `7986520` 的 `scripts/play.ts#shutdown`,读码 + 321 实测)
 * ```text
 *   runtime.close()  → void srv.close()  → setTimeout(process.exit, 50)
 *   ① 传输层没人等:socket 'close' 事件里的 `room.disconnect()`(写重连快照)赶不赶得上 exit 全靠那 50ms 的赛跑
 *   ② 库连接没关:WAL 尾巴靠进程退出由 OS 收,不是一次受控的 checkpoint
 *   ③ 没有防重入:SIGINT + SIGTERM 连发,`close()` 与收尾日志打两遍
 * ```
 * 321 在基底上位置恰好赢了这场赛跑(一名玩家、本机空闲),所以真子进程那层抓不到它;本套用「顺序读数」把赛跑变成确定性判据。
 *
 * ## 修法(`server/src/index.ts#shutdownServer`)
 * ```text
 *   ① 停传输层并等它收完(再让出一次 setImmediate,保证 socket 'close' 里的 disconnect 跑完)
 *   ② runtime.close() 终存(世界账 + 玩家快照 + 在线成员重连快照)
 *   ③ 关库(只关 SqliteDb;内存库不动)
 *   每步成败进 ShutdownReport;同一 runtime 重复调用返回同一个 promise
 * ```
 *
 * ## 守的是
 *   1  顺序:传输层收完 → close → 关库(用事件序列读数断言,不靠墙钟赛跑)
 *   2  传输层超时:不卡死,终存与关库照做,回执 transportClosed=false 且有原因
 *   3  传输层 reject:不向外抛,终存与关库照做,原因进回执
 *   4  终存抛错:不向外抛,回执有原因,库照关
 *   5  防重入:连发两次返回同一个 promise;close / 关库各只发生一次;结束之后再调也是同一份回执
 *   6  内存模式(没有库):不报错,dbClosed=false
 *   7  真 WS、两名玩家在不同位置:shutdownServer 之后各自的重连快照落在各自的位置,房间标 CLOSED,库文件可重新打开,客户端连接被收掉
 *
 * 运行:`tsx tests/WS-FND-322-shutdown-sequence.test.ts`(只用 `/tmp/g35_322_*` 下的临时库与系统分配的端口)
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, near, ok, report, results } from '../shared/testing/harness.ts';
import { assemble, shutdownServer, SHUTDOWN_TRANSPORT_TIMEOUT_MS } from '../server/src/index.ts';
import { openNodeSqlite, SqliteDb } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import type { FixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk } from '../server/src/net/actions/npc_talk.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION, decodePacket } from '../shared/net/delta.ts';
import { EntityKind } from '../shared/types/wire.ts';
import { overworld, overworldCell, SPAWN_POINT } from '../shared/world/overworld.ts';
import { blockedAt } from '../shared/world/passable.ts';

const T0 = 1_700_000_000_000;
const TMP_ROOT = mkdtempSync('/tmp/g35_322_');
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

const enc = new TextEncoder();
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs: number): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    if (cond()) return true;
    await sleep(10);
  }
  return cond();
}
/**
 * 在 budgetMs 内等一个 promise 落定;没落定 ⇒ `{ settled: false }`。
 * 用途:传输层「永不 resolve」时,若停机序列没有超时机制,`await shutdownServer(...)` 会永远挂着 ——
 * 那在套件里只会表现为未决的顶层 await(进程非零退出)。这里把它变成一条有明确文案的断言红。
 */
async function settleWithin<T>(p: Promise<T>, budgetMs: number): Promise<{ settled: true; value: T } | { settled: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<{ settled: false }>((resolve) => { timer = setTimeout(() => resolve({ settled: false }), budgetMs); });
  try {
    return await Promise.race([p.then((value) => ({ settled: true as const, value })), guard]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

type Assembled = ReturnType<typeof assemble>;
type Rt = Assembled['runtime'];

/** 开一个落盘的主世界,并给 runtime.close / db.close 装上「只记事件、照常转发」的探针。 */
function rig(events: string[], opts: { closeThrows?: boolean; probeClose?: boolean } = {}): { a: Assembled; rt: Rt; db: SqliteDb; path: string; clock: FixedClock } {
  const path = freshDbPath();
  const clock = fixedClock(T0);
  const a = assemble({ overworld: true, mobs: false, dbPath: path, clock });
  const rt = a.runtime;
  const db = rt.db;
  if (!(db instanceof SqliteDb)) throw new Error('前置:落盘装配出来的应是 SqliteDb');
  /* `probeClose: false` ⇒ 不包装 `rt.close`,让真 runtime 自己终存(防重入 / 超时分支 / 关库后入口三条要看真状态,不看桩) */
  if (opts.probeClose !== false) {
    const realClose = rt.close.bind(rt);
    rt.close = (): boolean => {
      events.push('close');
      if (opts.closeThrows === true) throw new Error('终存炸了');
      return realClose();
    };
  }
  const realDbClose = db.close.bind(db);
  db.close = (): void => { events.push('db:close'); realDbClose(); };
  return { a, rt, db, path, clock };
}

const forget = (rt: Rt, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(rt.id, u); };

/* ═══════════════════ 1 顺序 ═══════════════════ */

await atest('FND322-1 ★★ 顺序:传输层收完 → close 终存 → 关库(修前:close 在先、没人等传输层、不关库)', async () => {
  const events: string[] = [];
  const { rt } = rig(events);
  const stop = async (): Promise<void> => {
    events.push('transport:start');
    await sleep(40);
    events.push('transport:end');
  };
  const r = await shutdownServer(rt, stop);
  eq(events, ['transport:start', 'transport:end', 'close', 'db:close'], '★ 事件序列');
  eq(r.transportClosed, true, '传输层收完');
  eq(r.transportError, null, '传输层无错');
  eq(r.closeError, null, '终存无错');
  eq(r.dbClosed, true, '库已关');
  eq(r.dbError, null, '关库无错');
  eq(rt.status, repo.RoomStatus.CLOSED, '房间已置 CLOSED');
});

/* ═══════════════════ 2 / 3 / 4 失败各留读数 ═══════════════════ */

await atest('FND322-2 传输层迟迟不收尾:超时后不卡死,终存与关库照做', async () => {
  const events: string[] = [];
  const { rt } = rig(events);
  const t0 = Date.now();
  /* 注入 timeoutMs = 60:传输层永不 resolve,停机序列必须在 60ms 上下自己落定。
     用 `settleWithin` 给一个 5 秒的外层上限(机器 load 高时定时器会晚到,上限放宽以免误红):
     没有超时机制时 `shutdownServer` 会永远挂着,这里把它变成一条明确的断言红(而不是进程非零退出 / 套件超时)。 */
  const out = await settleWithin(shutdownServer(rt, () => new Promise<void>(() => { /* 永不 resolve */ }), 60), 5000);
  ok(out.settled, '★ 传输层永不 resolve:注入的 60ms 超时必须生效,5 秒内没落定 = 停机序列没有超时机制、会永远挂住');
  if (!out.settled) return;
  const r = out.value;
  const spent = Date.now() - t0;
  ok(spent >= 50, `超时不早于注入值(用时 ${spent}ms)`);
  eq(r.transportClosed, false, '★ transportClosed=false:回执如实说传输层没收完');
  ok((r.transportError ?? '').includes('没关完'), `★ 原因文案含「没关完」:${String(r.transportError)}`);
  ok((r.transportError ?? '').includes('60ms'), `原因文案带着注入的超时毫秒数:${String(r.transportError)}`);
  eq(events, ['close', 'db:close'], '★ 超时之后 ② 终存、③ 关库照做(各一次,且没有 transport 事件)');
  eq(r.closeError, null, '终存无错');
  eq(r.dbClosed, true, '库已关');
});

await atest('FND322-3 传输层 reject:不向外抛,终存与关库照做,原因进回执', async () => {
  const events: string[] = [];
  const { rt } = rig(events);
  const r = await shutdownServer(rt, () => Promise.reject(new Error('端口炸了')));
  eq(r.transportClosed, false, '传输层未收完');
  ok((r.transportError ?? '').includes('端口炸了'), `原因进回执:${String(r.transportError)}`);
  eq(events, ['close', 'db:close'], '终存与关库照做');
});

await atest('FND322-4 终存抛错:不向外抛,回执有原因,库照关', async () => {
  const events: string[] = [];
  const { rt } = rig(events, { closeThrows: true });
  const r = await shutdownServer(rt, async () => undefined);
  ok((r.closeError ?? '').includes('终存炸了'), `终存原因进回执:${String(r.closeError)}`);
  eq(r.dbClosed, true, '★ 终存失败也要关库(进程马上退出,库不关只会留下 WAL 尾巴)');
  eq(events, ['close', 'db:close'], '事件序列');
});

/* ═══════════════════ 5 防重入 ═══════════════════ */

await atest('FND322-5 ★ 防重入:连发两次返回同一个 promise,close 与关库各只一次;结束之后再调也是同一份回执', async () => {
  const events: string[] = [];
  const { rt } = rig(events);
  let transportCalls = 0;
  const stop = async (): Promise<void> => { transportCalls += 1; await sleep(20); };
  const p1 = shutdownServer(rt, stop);
  const p2 = shutdownServer(rt, stop);
  ok(p1 === p2, '★ 同一个 promise');
  const r1 = await p1;
  const r3 = await shutdownServer(rt, stop);
  ok(r3 === r1, '结束之后再调:同一份回执(没有重做)');
  eq(events, ['close', 'db:close'], 'close 与关库各一次');
  eq(transportCalls, 1, '传输层只停一次');
});

/* ═══════════════════ 6 内存模式 ═══════════════════ */

await atest('FND322-6 内存模式(没有库):不报错,dbClosed=false,终存照走', async () => {
  const a = assemble({ overworld: true, mobs: false, memory: true, db: null, clock: fixedClock(T0) });
  const rt = a.runtime;
  eq(rt.db, null, '前置:没有库');
  let closed = 0;
  const realClose = rt.close.bind(rt);
  rt.close = (): boolean => { closed += 1; return realClose(); };
  const r = await shutdownServer(rt, async () => undefined);
  eq(r.dbClosed, false, '没库 ⇒ 没有可关的');
  eq(r.dbError, null, '没库不算错');
  eq(closed, 1, 'close 照走');
});

/* ═══════════════════ 7 真 WS · 两名玩家 ═══════════════════ */

const OW = overworld();
const cellAt = (cx: number, cy: number) => overworldCell(OW, cx, cy);
const SPAWN = { x: SPAWN_POINT.x + 0.5, y: SPAWN_POINT.y + 0.5 };
function standable(dx: number, dy: number): { x: number; y: number } {
  const x = SPAWN.x + dx;
  const y = SPAWN.y + dy;
  if (blockedAt(x, y, 0.35, 0, null, cellAt)) throw new Error(`夹具点 (${x},${y}) 不可站立,请换偏移`);
  return { x, y };
}
const P1 = standable(6, 0);
const P2 = ((): { x: number; y: number } => {
  for (const [dx, dy] of [[-6, 0], [0, -6], [0, 6], [-5, 3], [5, -3], [8, 2]] as const) {
    try { return standable(dx, dy); } catch { /* 换下一个 */ }
  }
  throw new Error('找不到第二个可站立夹具点');
})();

interface WsClient { readonly ws: WebSocket; welcomed: boolean; closed: boolean }
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = enc.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}
async function wsConnect(port: number, userId: string): Promise<WsClient> {
  const ws = await new Promise<WebSocket>((resolve, reject) => {
    const w = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${userId}`);
    w.binaryType = 'arraybuffer';
    w.addEventListener('open', () => resolve(w));
    w.addEventListener('error', () => reject(new Error('连不上')));
  });
  const c: WsClient = { ws, welcomed: false, closed: false };
  ws.addEventListener('close', () => { c.closed = true; });
  ws.addEventListener('message', (ev: MessageEvent) => {
    if (typeof ev.data !== 'string') return;
    if ((JSON.parse(ev.data) as { t?: string }).t === 'welcome') c.welcomed = true;
  });
  sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null });
  ok(await until(() => c.welcomed, 15_000), `${userId} 握手后 15 秒内没收到 welcome`);
  return c;
}

await atest('FND322-7 ★★ 真 WS、两名玩家在不同位置:停机后各自的重连快照落在各自位置,房间 CLOSED,库可重开,连接被收掉', async () => {
  const path = freshDbPath();
  const a = assemble({ overworld: true, mobs: false, dbPath: path });
  const rt = a.runtime;
  const sim = a.host as unknown as { setPlayerPos(id: string, x: number, y: number): void; playerPosition(id: string): { x: number; y: number } | null };
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const [u1, u2] = ['w322_a', 'w322_b'] as const;
  let c1: WsClient | null = null;
  let c2: WsClient | null = null;
  try {
    c1 = await wsConnect(srv.port, u1);
    c2 = await wsConnect(srv.port, u2);
    sim.setPlayerPos(u1, P1.x, P1.y);
    sim.setPlayerPos(u2, P2.x, P2.y);
    ok(await until(() => {
      const p = sim.playerPosition(u1);
      const q = sim.playerPosition(u2);
      return p !== null && q !== null && Math.abs(p.x - P1.x) < 1e-6 && Math.abs(q.x - P2.x) < 1e-6;
    }, 5000), '前置:两人都已落在各自的夹具点');
    await sleep(200);

    const r = await shutdownServer(rt, () => srv.close());
    eq(r.transportClosed, true, '传输层收完');
    eq(r.closeError, null, '终存无错');
    eq(r.dbClosed, true, '库已关');
    eq(rt.status, repo.RoomStatus.CLOSED, '房间 CLOSED');
    ok(await until(() => c1!.closed && c2!.closed, 5000), '★ 两个客户端的连接都被收掉');

    const db = openNodeSqlite(path);
    try {
      const at = (uid: string): { x: number; y: number } => {
        const blob = repo.loadReconnectSnapshot(db, rt.id, uid);
        ok(blob !== undefined, `${uid} 的重连快照在库里`);
        const up = decodePacket(blob!).upserts.find((e) => e.kind === EntityKind.PLAYER && e.id === uid);
        ok(up !== undefined, `${uid} 的快照里有自己`);
        const f = up!.fields as { x: number; y: number };
        return { x: f.x, y: f.y };
      };
      const s1 = at(u1);
      const s2 = at(u2);
      near(s1.x, P1.x, 1e-3, '★ 甲的快照 x 是甲的位置');
      near(s1.y, P1.y, 1e-3, '甲的快照 y');
      near(s2.x, P2.x, 1e-3, '★ 乙的快照 x 是乙的位置(不是甲的)');
      near(s2.y, P2.y, 1e-3, '乙的快照 y');
    } finally { db.close(); }
  } finally {
    try { c1?.ws.close(); c2?.ws.close(); } catch { /* 已关 */ }
    forget(rt, [u1, u2]);
  }
});

/* ═══════════════════ 8~11 真 runtime:防重入 / 超时分支 / 关库之后的入口 ═══════════════════
   以下四条不包装 `rt.close`(`probeClose: false`),看的是真 runtime 的真状态,不是桩的计数。 */

type SimLike = { setPlayerPos(id: string, x: number, y: number): void };

/** 入场 → 走一帧 → 传到指定点 → 再走一帧(让投影跟上)。 */
function joinAt(a: Assembled, uid: string, p: { x: number; y: number }): void {
  const rt = a.runtime;
  if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
  rt.step(null);
  (a.host as unknown as SimLike).setPlayerPos(uid, p.x, p.y);
  rt.step(null);
}

/** 重开库文件,读某人的重连快照里「自己」的位置。 */
function snapPos(path: string, roomId: string, uid: string): { x: number; y: number } {
  const db = openNodeSqlite(path);
  try {
    const blob = repo.loadReconnectSnapshot(db, roomId, uid);
    ok(blob !== undefined, `${uid} 的重连快照在库里`);
    const up = decodePacket(blob!).upserts.find((e) => e.kind === EntityKind.PLAYER && e.id === uid);
    ok(up !== undefined, `${uid} 的快照里有自己`);
    const f = up!.fields as { x: number; y: number };
    return { x: f.x, y: f.y };
  } finally { db.close(); }
}

/** 重开库文件,读房间行的状态。 */
function roomStatusOnDisk(path: string, roomId: string): string | undefined {
  const db = openNodeSqlite(path);
  try {
    const row = db.select('rooms', { id: roomId })[0] as { status?: string } | undefined;
    return row?.status;
  } finally { db.close(); }
}

await atest('FND322-8 ★ 防重入(真 runtime):同一 runtime 连发两次 shutdownServer,只终存一次、只置一次 CLOSED、只关一次库、传输层只停一次', async () => {
  const events: string[] = [];
  const { a, rt, db } = rig(events, { probeClose: false });
  joinAt(a, 'w322_r1', P1);
  let closedWrites = 0;
  const realUpdate = db.update.bind(db);
  db.update = (table, key, patch): number => {
    if (table === 'rooms' && patch.status === repo.RoomStatus.CLOSED) closedWrites += 1;
    return realUpdate(table, key, patch);
  };
  const saves0 = rt.saveCount;
  let transportCalls = 0;
  const stop = async (): Promise<void> => { transportCalls += 1; await sleep(20); };
  const p1 = shutdownServer(rt, stop);
  const p2 = shutdownServer(rt, stop);
  ok(p1 === p2, '★ 同一个 promise');
  const r1 = await p1;
  const r3 = await shutdownServer(rt, stop);
  ok(r3 === r1, '结束之后再调:同一份回执');
  eq(r1.closeError, null, '终存无错');
  eq(r1.dbClosed, true, '库已关');
  eq(rt.saveCount - saves0, 1, '★ 终存只成功一次(saveCount 只涨 1)');
  eq(closedWrites, 1, '★ rooms 行只被置 CLOSED 一次');
  eq(events.filter((e) => e === 'db:close').length, 1, '★ 库只关一次');
  eq(transportCalls, 1, '传输层只停一次');
  eq(rt.status, repo.RoomStatus.CLOSED, '房间 CLOSED');
});

await atest('FND322-9 ★ 5 秒超时分支(真 runtime):永不 resolve 的传输层,超时之后终存、重连快照、置 CLOSED、关库都照做', async () => {
  eq(SHUTDOWN_TRANSPORT_TIMEOUT_MS, 5000, '默认超时常量(本套不真等 5 秒,用 80ms 走同一条分支)');
  const events: string[] = [];
  const { a, rt, path } = rig(events, { probeClose: false });
  joinAt(a, 'w322_t1', P1);
  const t0 = Date.now();
  /* 与 FND322-2 同一写法:外层 5 秒上限把「没有超时机制 ⇒ 永远挂住」变成明确的断言红。 */
  const out = await settleWithin(shutdownServer(rt, () => new Promise<void>(() => { /* 永不 resolve */ }), 80), 5000);
  ok(out.settled, '★ 传输层永不 resolve:注入的 80ms 超时必须生效,5 秒内没落定 = 停机序列没有超时机制、会永远挂住');
  if (!out.settled) return;
  const r = out.value;
  const spent = Date.now() - t0;
  ok(spent >= 60, `★ 超时不早于注入值 80ms(用时 ${spent}ms)`);
  eq(r.transportClosed, false, '回执如实说传输层没收完');
  ok((r.transportError ?? '').includes('没关完'), `原因可读:${String(r.transportError)}`);
  eq(r.closeError, null, '终存无错');
  eq(r.dbClosed, true, '库已关');
  eq(events, ['db:close'], '关库发生且只一次');
  eq(rt.status, repo.RoomStatus.CLOSED, '★ 超时之后房间仍被置 CLOSED');
  eq(roomStatusOnDisk(path, rt.id), repo.RoomStatus.CLOSED, '★ 库里的房间行是 CLOSED');
  eq(rt.lastReconnectRefresh?.reason, 'dispose', '重连快照刷新发生在终存里');
  eq(rt.lastReconnectRefresh?.refreshed, 1, '刷了 1 人');
  const p = snapPos(path, rt.id, 'w322_t1');
  near(p.x, P1.x, 1e-3, '★ 超时之后落下的重连快照 x 是玩家位置');
  near(p.y, P1.y, 1e-3, '重连快照 y');
});

await atest('FND322-10 ★ 关库之后各入口不抛、不再写库:disconnect / leave / step / 三个存档口 / join / 第二次 close(修前 disconnect 抛、step 仍去 trim)', async () => {
  const events: string[] = [];
  const { a, rt, clock } = rig(events, { probeClose: false });
  const [u1, u2] = ['w322_c1', 'w322_c2'] as const;
  joinAt(a, u1, P1);
  joinAt(a, u2, P2);
  const r = await shutdownServer(rt, async () => undefined);
  eq(r.dbClosed, true, '前置:库已关');
  eq(rt.status, repo.RoomStatus.CLOSED, '前置:房间 CLOSED');
  const tick0 = rt.state.meta.tick;
  const saves0 = rt.saveCount;
  const trims0 = rt.eventTrimCount;
  const snaps0 = rt.playerSnapshotCount;

  const thrown: string[] = [];
  const guard = <T>(label: string, fn: () => T): T | undefined => {
    try { return fn(); } catch (e) { thrown.push(`${label}:${(e as Error).message}`); return undefined; }
  };
  /* 席位上还连着的成员,在传输层收尾时会触发 socket 'close' ⇒ `disconnect()`;正常离场走 `leave()` */
  const disc = guard('disconnect', () => rt.disconnect(u1));
  guard('leave', () => rt.leave(u2));
  clock.advance(40_000); /* 让 30 秒的 trim 轨与 10 秒的快照轨都到点 */
  guard('step', () => rt.step(null));
  guard('saveWorldNow', () => rt.saveWorldNow('manual'));
  guard('savePlayerSnapshotsNow', () => rt.savePlayerSnapshotsNow('manual'));
  guard('refreshReconnectSnapshots', () => rt.refreshReconnectSnapshots('manual'));
  const j = guard('join', () => rt.join({ userId: 'w322_c9' }));
  const again = guard('close', () => rt.close());

  eq(thrown, [], '★ 没有任何入口抛错(抛了的会列出入口名与原因)');
  eq(disc, true, 'disconnect 照常把席位标成掉线(只是不再写库)');
  eq(again, false, '第二次 close 返回 false');
  eq(j?.ok, false, '关闭后的房间不再收人');
  eq(rt.state.meta.tick, tick0, '★ step 不再推进帧号 ⇒ 挂在 host.advance 上的居民泵与悬赏泵不会再被驱动');
  eq(rt.saveCount, saves0, '关库后没有再「成功存档」');
  eq(rt.eventTrimCount, trims0, '没有再 trim 成功');
  eq(rt.lastEventTrimError, null, '★ 关库后 step 不再去 trim 一个已关的库(不留噪声错因)');
  eq(rt.playerSnapshotCount, snaps0, '玩家快照轨没有再写');
});

await atest('FND322-11 终存抛错、房间没来得及 CLOSED、库却已关:disconnect 不抛,错因留在 lastReconnectRefresh', async () => {
  const events: string[] = [];
  const { a, rt } = rig(events, { closeThrows: true });
  joinAt(a, 'w322_d1', P1);
  const r = await shutdownServer(rt, async () => undefined);
  eq(r.dbClosed, true, '前置:库已关');
  eq(rt.status, repo.RoomStatus.OPEN, '前置:终存抛了 ⇒ 房间没置 CLOSED');
  let threw: string | null = null;
  let res: boolean | undefined;
  try { res = rt.disconnect('w322_d1'); } catch (e) { threw = (e as Error).message; }
  eq(threw, null, '★ disconnect 不向外抛');
  eq(res, true, '席位照常标成掉线');
  eq(rt.lastReconnectRefresh?.reason, 'disconnect', '★ 失败留在 lastReconnectRefresh,不静默');
  eq(rt.lastReconnectRefresh?.failed, 1, '记 1 次失败');
  ok((rt.lastReconnectRefresh?.error ?? '') !== '', `错因可读:${String(rt.lastReconnectRefresh?.error)}`);
});

await atest('FND322-12 ★ 传输层收完后的让出:晚于 stopTransport 才触发的 disconnect,其最终位置就是库里的重连快照(去掉 setImmediate 让出就红)', async () => {
  const events: string[] = [];
  const { a, rt, path } = rig(events, { probeClose: false });
  const u = 'w322_y1';
  joinAt(a, u, P1);
  ok(Math.hypot(P2.x - P1.x, P2.y - P1.y) > 1, '夹具有效性:停机前的位置 P1 与 disconnect 时的最终位置 P2 不是同一点');
  const sim = a.host as unknown as SimLike;
  let fired = false;
  /* 与真 WS 的 socket 'close' 同形:stopTransport 的 promise 已经 resolve,回调才在**下一个宏任务**里触发 ——
     玩家在这最后一刻走到了 P2,随后连接被摘(disconnect 写重连快照)。
     有让出:回调先于 `runtime.close()` 跑完,库里那一行是 P2,终存时该成员已是掉线状态(不再被刷新、也没有写库落空)。
     没让出:`close()` 先刷在线成员(此刻还是 P1)并关库,回调随后才跑——房间已 CLOSED、`step` 早退、投影不更新,disconnect 写在已关的库上。 */
  const stop = async (): Promise<void> => {
    setImmediate(() => {
      sim.setPlayerPos(u, P2.x, P2.y);
      rt.step(null);
      rt.disconnect(u);
      fired = true;
    });
  };
  const out = await settleWithin(shutdownServer(rt, stop), 5000);
  ok(out.settled, '停机序列 5 秒内落定');
  if (!out.settled) return;
  await sleep(50); /* 无论有无让出,回调都已触发:红灯只可能来自顺序,不来自「回调没跑」 */
  eq(fired, true, '前置:晚于 stopTransport 的回调确实触发了');
  eq(out.value.transportClosed, true, '传输层收完');
  eq(out.value.dbClosed, true, '库已关');
  const p = snapPos(path, rt.id, u);
  near(p.x, P2.x, 1e-3, '★ 库里的重连快照 x 是 disconnect 时的最终位置 P2(不是终存时在线的 P1)');
  near(p.y, P2.y, 1e-3, '重连快照 y');
  eq(rt.lastReconnectRefresh?.reason, 'dispose', '★ 最后一次刷新是终存的 dispose,不是落在已关库上的 disconnect');
  eq(rt.lastReconnectRefresh?.failed, 0, '★ 没有写库落空的刷新失败(disconnect 没落在已关的库上)');
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-322');

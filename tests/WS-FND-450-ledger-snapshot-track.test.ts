/**
 * WS-FND-450 —— ★ 短周期落库轨(SIGKILL / 断电最多丢最近 30 秒背包账的收口)。
 *
 * ## 这份套件钉的是什么
 * ```text
 * 1  常量:`AUTOSAVE_INTERVAL_MS` = 30 秒、`PLAYER_SNAPSHOT_INTERVAL_MS` = 10 秒的值不动;新轨 `LEDGER_TRACK_INTERVAL_MS` = 5 秒
 * 2  到点才写、没到点一个字节不写(三个后端:MemoryDb / node:sqlite / better-sqlite3)
 * 3  同刻:账、玩家快照、结算台账、运行时五段、世界状态、脏块的写入时刻是同一个 `nowMs`
 * 4  五段整行不被抹(只写一段会把另四段清成空串 —— 不许用那种写法)
 * 5  放置 / 拆除:新轨写完之后「重启」,背包账与格子是**同一时刻**(撕裂窗口 = 修前的丢件 / 复制)
 * 6  回滚:事务里最后一个写口抛错 ⇒ 库里全部还是旧值、脏标记与水位签名不前进、不抛但不静默、按墙钟毫秒退避并翻倍,过了窗重试成功
 * 7  与 `saveWorldNow` 共用在途闸(两个方向的重入都被挡),世界存档成功后新轨水位推到「此刻」,同帧世界存档到点不双写
 * 8  `$q` / `$m`:差事账入场没读回的玩家,新轨与 30 秒轨同一口径(逐键取大);没有标记的玩家原样覆盖
 * 9  旧库(没装过迁移)首次写:迁移全在事务之前,事务内 0 次 exec、0 次迁移登记写入,嵌套事务深度 ≥ 2
 * 10 单元:`saveDirtyChunksToDb` 带推迟收集器时不立刻推水位;三个写口 `preMigrated` 跳过迁移,默认仍迁移
 * 11 降级:宿主没有新方法 ⇒ 跳过且不抛;没有库 ⇒ 不写;`close()` 终存不受影响、关闭后新轨不再碰库
 * 12 订正:`saveToDb` 里「各段一个事务」那句与现实不符的旧注释已订正
 * ```
 *
 * ## 写法纪律
 * `test()` 回调一律同步(`shared/testing/harness.ts` 不等待 async 回调,失败会被吞)。
 * 新成员一律经 `any` 读取:在没有这条轨的树上套件**逐条 ✗** 而不是链接期崩溃,红判据才有牙。
 *
 * 运行:`tsx tests/WS-FND-450-ledger-snapshot-track.test.ts`
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import * as roomMod from '../server/src/net/room.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { SqliteDb, betterSqlite3Connection, openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';

const T0 = 1_700_000_000_000;
const OWNER = 'u_owner';
const P1 = 'p1';
const LOG = 101;
/** 新轨周期的字面值(套件自己持有一份:常量被改坏时,「值被钉住」那条红,而不是把整套件的时钟推成 NaN)。 */
const IV = 5_000;
const R: any = roomMod;
const RoomAction = roomMod.RoomAction;
const FRAMES = roomMod.AUTOSAVE_FRAME_INTERVAL;
/** 失败退避的首窗(墙钟毫秒)= `AUTOSAVE_FRAME_INTERVAL` × 1000 / `TICK_HZ` = 20 × 1000 / 32;换算的来源与封顶由 WS-FND-550 钉。 */
const FIRST_MS = 625;

const TMP_ROOT = ((): string => {
  const dir = join(process.cwd(), '.data', `wsfnd450-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const nextPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

const BetterSqlite3: (new (path: string) => unknown) | null = (() => {
  try {
    return createRequire(import.meta.url)('better-sqlite3') as new (path: string) => unknown;
  } catch {
    return null;
  }
})();

/** 迁移 + 房主 + 甲(`assemble` 的房间要求房主在 `users` 里)。 */
function seeded(db: any): any {
  repo.migrate(db, T0);
  repo.createUser(db, { id: OWNER, displayName: '房主', nowMs: T0 });
  repo.createUser(db, { id: P1, displayName: '甲', nowMs: T0 });
  return db;
}

interface Backend { name: string; open: () => any }
const BACKENDS: Backend[] = [
  { name: 'MemoryDb', open: () => seeded(new MemoryDb()) },
  { name: 'node:sqlite', open: () => seeded(openNodeSqlite(nextPath())) },
];
if (BetterSqlite3 !== null) {
  BACKENDS.push({
    name: 'better-sqlite3',
    open: () => seeded(new SqliteDb(betterSqlite3Connection(new BetterSqlite3(nextPath()) as Parameters<typeof betterSqlite3Connection>[0]))),
  });
}

type Clk = ReturnType<typeof fixedClock>;
interface Rig { rt: any; sim: any; db: any; clock: Clk; roomId: string }

let rigSeq = 0;
function boot(db: any, clock: Clk, roomId?: string): Rig {
  rigSeq += 1;
  const id = roomId ?? `room_t450_${rigSeq}`;
  const a: any = assemble({ roomId: id, ownerId: OWNER, clock: clock.clock, sizeCells: 48, mobs: false, db });
  return { rt: a.runtime, sim: a.host, db, clock, roomId: id };
}

let grantSeq = 0;
/** 走生产同一条路发料:先 `grantItemSource` 再 `applyInventory`。 */
function seed(rt: any, itemId: number, n: number): void {
  grantSeq += 1;
  const src = `t:t450_${grantSeq}`;
  rt.grantItemSource(P1, src);
  const r = rt.applyInventory(P1, { ops: [{ itemId, delta: n, source: src }] });
  if (!r.allowed) throw new Error(`发料被拒 ${itemId}×${n}:${String(r.rejectCode)}`);
}

/** 入场 + 发料 + 踩过冷启动那一次「帧轨」世界存档(之后新轨才是 30 秒之间唯一的写者)。 */
function prime(db: any): Rig {
  const clock = fixedClock(T0);
  const g = boot(db, clock);
  ok(g.rt.join({ userId: P1 }).ok, '夹具:甲入场');
  g.sim.addPlayer(P1, 4.5, 4.5);
  seed(g.rt, LOG, 3);
  for (let i = 0; i < FRAMES; i += 1) g.rt.step(null);
  eq(g.rt.saveCount, 1, '夹具:冷启动的帧轨垫了第一次世界存档');
  return g;
}

const invOf = (db: any, uid: string = P1): Record<string, any> =>
  JSON.parse(String(repo.getUser(db, uid)?.inventory_json ?? '{}')) as Record<string, any>;
const rawInv = (db: any): string => String(repo.getUser(db, P1)?.inventory_json ?? '');
const rowOf = (db: any, table: string, key: Record<string, unknown>): any => {
  try { return db.get(table, key); } catch { return undefined; }
};
/** 推进虚拟时间并走一帧。 */
function tick(g: Rig, ms: number): void { g.clock.advance(ms); g.rt.step(null); }

/** 「重启」:同库、同房间号重新装配(不入场,不写库),读库里的背包账与世界里 (10,10) 那一格。 */
function reboot(g: Rig): { inv101: number; block: number } {
  const a: any = assemble({ roomId: g.roomId, ownerId: OWNER, clock: g.clock.clock, sizeCells: 48, mobs: false, db: g.db });
  return { inv101: Number(invOf(g.db)['101'] ?? 0), block: a.host.materials().blockAt(10, 10) };
}

/** 注入:让世界状态行(事务里最后一个写口)抛错。返回撤销函数。 */
function failWorldStateWrites(db: any): () => void {
  const u = db.update.bind(db);
  const i = db.insert.bind(db);
  db.update = (t: string, k: unknown, p: unknown): number => {
    if (t === 'room_world_state') throw new Error('注入:世界状态行写失败');
    return u(t, k, p);
  };
  db.insert = (t: string, r: unknown): void => {
    if (t === 'room_world_state') throw new Error('注入:世界状态行写失败');
    i(t, r);
  };
  return () => { delete db.update; delete db.insert; };
}

/* ═══════════════════════ 1 常量 ═══════════════════════ */

test('FND450-1 常量:世界存档 30 秒与玩家快照 10 秒的值不动,新轨具名常量 5 秒且比两者都短', () => {
  eq(roomMod.AUTOSAVE_INTERVAL_MS, 30_000, 'AUTOSAVE_INTERVAL_MS 不动(用户已定约束)');
  eq(roomMod.PLAYER_SNAPSHOT_INTERVAL_MS, 10_000, 'PLAYER_SNAPSHOT_INTERVAL_MS 不动');
  eq(R.LEDGER_TRACK_INTERVAL_MS, IV, '新轨具名常量 LEDGER_TRACK_INTERVAL_MS = 5 秒');
  ok(R.LEDGER_TRACK_INTERVAL_MS < roomMod.PLAYER_SNAPSHOT_INTERVAL_MS, '新轨比玩家快照轨短');
});

/* ═══════════════════════ 2 到点才写 ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-2 [${b.name}] 没到点一个字节不写,到点才写:背包账随新轨落库`, () => {
    const g = prime(b.open());
    seed(g.rt, 106, 4);
    const before = rawInv(g.db);
    const want = g.rt.authoritativeItemCount(P1, 106);
    tick(g, IV - 1);
    eq(g.rt.ledgerTrackCount, 0, '差 1 毫秒不到点:新轨没写');
    eq(rawInv(g.db), before, '没到点:库里 inventory_json 一个字节没动');
    tick(g, 1);
    eq(g.rt.ledgerTrackCount, 1, '到点:新轨写了一次');
    eq(invOf(g.db)['106'], want, '到点之后库里的 106 是账面的件数');
    eq(g.rt.lastLedgerTrackAt, g.clock.nowMs(), 'lastLedgerTrackAt 记的是写入时刻的注入时钟');
    ok(g.rt.lastLedgerTrackReport !== null && g.rt.lastLedgerTrackReport.reason === 'interval', '最近报告带触发原因 interval');
    eq(g.rt.lastLedgerTrackError, null, '成功没有错因');
  });
}

/* ═══════════════════════ 3 同刻 ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-3 [${b.name}] 同刻:账 / 玩家快照 / 台账 / 运行时五段 / 世界状态 / 脏块用同一个 nowMs`, () => {
    const g = prime(b.open());
    g.sim.setCell(10, 10, { floor: 2 });
    g.sim.dropItem(7, 7, LOG, 2);
    seed(g.rt, 106, 1);
    tick(g, IV);
    eq(g.rt.ledgerTrackCount, 1, '前置:新轨写了');
    const now = g.clock.nowMs();
    eq(rowOf(g.db, 'users', { id: P1 })?.updated_at, now, 'users.updated_at(背包账与玩家快照)');
    eq(rowOf(g.db, 'room_systems_state', { room_id: g.roomId })?.saved_at, now, '结算台账 saved_at');
    eq(rowOf(g.db, 'room_runtime_state', { room_id: g.roomId })?.saved_at, now, '运行时五段 saved_at');
    eq(rowOf(g.db, 'room_world_state', { room_id: g.roomId })?.updated_at, now, '世界状态 updated_at');
    eq(rowOf(g.db, 'room_chunks', { room_id: g.roomId, chunk_x: 0, chunk_y: 0 })?.updated_at, now, '脏块 updated_at');
    eq(g.sim.dirtyChunkCount(), 0, '提交之后脏块的水位推进了');
    ok(g.rt.lastLedgerTrackReport.chunksSaved >= 1, '报告里写了几块地形');
  });
}

/* ═══════════════════════ 4 五段整行不被抹 ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-4 [${b.name}] 运行时五段整行一起写:五列都非空,除地面掉落外字节不变,地面掉落带上新件`, () => {
    const g = prime(b.open());
    const cols = ['systems_json', 'depot_json', 'drops_json', 'wiring_json', 'mobs_json'];
    const pre = rowOf(g.db, 'room_runtime_state', { room_id: g.roomId });
    g.sim.dropItem(7, 7, LOG, 2);
    tick(g, IV);
    eq(g.rt.ledgerTrackCount, 1, '前置:新轨写了');
    const post = rowOf(g.db, 'room_runtime_state', { room_id: g.roomId });
    for (const c of cols) ok(String(post?.[c] ?? '').length > 0, `${c} 非空(只写一段会把别的段清成空串)`);
    for (const c of ['systems_json', 'depot_json', 'wiring_json', 'mobs_json']) {
      eq(post?.[c], pre?.[c], `${c} 字节不变`);
    }
    ok(String(post?.drops_json).includes('"itemId":101'), '地面掉落带上了新丢的那件');
  });
}

/* ═══════════════════════ 5 放置 / 拆除:账与格同一时刻 ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-5a [${b.name}] 放置:新轨写完之前「重启」是放置前的账与格,写完之后是放置后的账与格(同一时刻)`, () => {
    const g = prime(b.open());
    const c0 = Number(invOf(g.db)['101']);
    const act = g.rt.dispatchAction(P1, RoomAction.PLACE_BLOCK, { x: 10, y: 10, itemId: LOG });
    ok(act.ok, `夹具:放置应成功(${String(act.reason)})`);
    tick(g, IV - 1);
    const early = reboot(g);
    eq(early.inv101, c0, '没到点:库里账还是放置前');
    eq(early.block, 0, '没到点:库里格子还是放置前');
    tick(g, 1);
    const late = reboot(g);
    eq(late.inv101, c0 - 1, '★ 到点之后:账少了那一件');
    eq(late.block, LOG, '★ 到点之后:格子里有那一块(同一时刻;只写账会让这一件凭空消失)');
  });

  test(`FND450-5b [${b.name}] 拆除:新轨写完之前「重启」是拆除前的账与格,写完之后是拆除后的账与格(同一时刻)`, () => {
    const g = prime(b.open());
    g.sim.setCell(10, 10, { obj: LOG });
    ok(g.rt.saveWorldNow('manual'), '夹具:先把预置的方块整体存档');
    const c0 = Number(invOf(g.db)['101']);
    const act = g.rt.dispatchAction(P1, RoomAction.BREAK_BLOCK, { x: 10, y: 10 });
    ok(act.ok, `夹具:拆除应成功(${String(act.reason)})`);
    const gained = Number(act.effect?.gained ?? 1);
    tick(g, IV - 1);
    const early = reboot(g);
    eq(early.inv101, c0, '没到点:库里账还是拆除前');
    eq(early.block, LOG, '没到点:库里格子还是拆除前');
    tick(g, 1);
    const late = reboot(g);
    eq(late.inv101, c0 + gained, '★ 到点之后:账多了拆下来的那件');
    eq(late.block, 0, '★ 到点之后:格子是空的(同一时刻;只写账会让这一件出现两份)');
  });
}

/* ═══════════════════════ 6 回滚、失败不抛、退避 ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-6 [${b.name}] 事务里最后一个写口抛错 ⇒ 全部回滚、脏标记与水位签名保留、不抛但不静默、按墙钟毫秒退避,过窗重试成功`, () => {
    const g = prime(b.open());
    g.sim.setCell(10, 10, { floor: 2 });
    g.sim.fluid.setCell(5, 5, { amount: 3000 });
    seed(g.rt, 106, 4);
    ok(g.sim.fluidSavedSignature !== g.sim.fluid.levelsSignature(), '夹具:水位真的变了(否则推迟水位签名的判据没有牙)');
    const preInv = rawInv(g.db);
    const preChunks = g.db.count('room_chunks');
    const preSys = rowOf(g.db, 'room_systems_state', { room_id: g.roomId })?.saved_at;
    const preRun = rowOf(g.db, 'room_runtime_state', { room_id: g.roomId })?.saved_at;
    const preWs = rowOf(g.db, 'room_world_state', { room_id: g.roomId })?.updated_at;
    const sig0 = g.sim.fluidSavedSignature;
    const undo = failWorldStateWrites(g.db);
    let threw = false;
    try { tick(g, IV); } catch { threw = true; }
    eq(threw, false, '失败不抛');
    eq(g.rt.ledgerTrackCount, 0, '失败不计成功次数');
    ok(typeof g.rt.lastLedgerTrackError === 'string' && g.rt.lastLedgerTrackError.length > 0, '失败不静默:lastLedgerTrackError 非空');
    eq(g.rt.ledgerTrackErrors.length, 1, '错误环里记了一条');
    eq(rawInv(g.db), preInv, '★ 回滚:inventory_json 还是旧值');
    eq(g.db.count('room_chunks'), preChunks, '★ 回滚:地形块行没有多出来');
    eq(rowOf(g.db, 'room_systems_state', { room_id: g.roomId })?.saved_at, preSys, '★ 回滚:结算台账还是旧值');
    eq(rowOf(g.db, 'room_runtime_state', { room_id: g.roomId })?.saved_at, preRun, '★ 回滚:运行时五段还是旧值');
    eq(rowOf(g.db, 'room_world_state', { room_id: g.roomId })?.updated_at, preWs, '★ 回滚:世界状态还是旧值');
    eq(g.sim.dirtyChunkCount(), 1, '★ 回滚:脏标记保留(下一轮重写)');
    eq(g.sim.fluidSavedSignature, sig0, '★ 回滚:水位签名不前进');
    eq(g.rt.ledgerTrackState().backoffMs, FIRST_MS, '第一次失败:退避一个首窗(墙钟毫秒)');
    const tf = g.clock.nowMs();
    undo();
    /* 首窗(625ms)比周期闸(5 秒)短:不把周期闸水位退回失败之前,周期闸会盖住退避窗,
       「窗内不重试」就钉不到。退回之后只剩退避窗一道闸(私有字段经 any 戳,先例见 FND450-7a)。 */
    g.rt.lastLedgerTrackAtMs = tf - IV;
    g.clock.advance(FIRST_MS - 1);
    g.rt.step(null);
    eq(g.rt.ledgerTrackCount, 0, '退避窗(按墙钟毫秒)内即使周期闸已开也不重试');
    g.clock.advance(1);
    g.rt.step(null);
    eq(g.rt.ledgerTrackCount, 1, '过了退避窗,到点重试成功');
    eq(g.rt.lastLedgerTrackError, null, '成功清掉错因');
    eq(g.rt.ledgerTrackState().backoffMs, 0, '成功退避归零');
    eq(g.sim.dirtyChunkCount(), 0, '重试成功后脏块写进去了');
    ok(rawInv(g.db) !== preInv, '重试成功后背包账落库');
  });
}

test('FND450-6b 连续失败退避翻倍,过窗才再试', () => {
  const g = prime(BACKENDS[0]!.open());
  g.sim.setCell(10, 10, { floor: 2 });
  failWorldStateWrites(g.db);
  tick(g, IV);
  eq(g.rt.ledgerTrackErrors.length, 1, '第一次失败');
  eq(g.rt.ledgerTrackState().backoffMs, FIRST_MS, '退避 = 一个首窗(墙钟毫秒)');
  /* 周期闸水位退回失败之前:首窗(625ms)比周期闸(5 秒)短,不退回就只看得到周期闸(理由同 FND450-6)。 */
  g.rt.lastLedgerTrackAtMs = g.clock.nowMs() - IV;
  g.clock.advance(FIRST_MS - 1);
  g.rt.step(null);
  eq(g.rt.ledgerTrackErrors.length, 1, '窗内不试');
  g.clock.advance(1);
  g.rt.step(null);
  eq(g.rt.ledgerTrackErrors.length, 2, '窗过了再试,再失败');
  eq(g.rt.ledgerTrackState().backoffMs, FIRST_MS * 2, '退避翻倍');
});

/* ═══════════════════════ 7 与 saveWorldNow 互斥 ═══════════════════════ */

test('FND450-7a 新轨写库期间 saveWorldNow 被在途闸挡回;saveWorldNow 写库期间新轨被挡回', () => {
  const g = prime(BACKENDS[0]!.open());
  ok(typeof g.sim.saveLedgerTrackToDb === 'function', '前置:宿主有新方法');
  g.rt.autosaveInFlight = true;
  eq(g.rt.saveLedgerTrackNow('manual'), false, '闸已占:新轨不进');
  eq(g.rt.ledgerTrackCount, 0, '闸已占:没写');
  g.rt.autosaveInFlight = false;

  const origTrack = g.sim.saveLedgerTrackToDb.bind(g.sim);
  let innerWorld: unknown = 'unset';
  const saveCount0 = g.rt.saveCount;
  g.sim.saveLedgerTrackToDb = (...a: unknown[]): unknown => { innerWorld = g.rt.saveWorldNow('manual'); return origTrack(...a); };
  tick(g, IV);
  eq(innerWorld, false, '新轨写库期间 saveWorldNow 被闸挡回');
  eq(g.rt.saveCount, saveCount0, '世界存档次数没变');
  eq(g.rt.ledgerTrackCount, 1, '新轨自己写成了');
  eq(g.rt.autosaveState().inFlight, false, '闸在 finally 里放开');
  g.sim.saveLedgerTrackToDb = origTrack;

  const origWorld = g.sim.saveToDb.bind(g.sim);
  let innerTrack: unknown = 'unset';
  g.sim.saveToDb = (...a: unknown[]): unknown => { innerTrack = g.rt.saveLedgerTrackNow('manual'); return origWorld(...a); };
  ok(g.rt.saveWorldNow('manual'), '世界存档照常成功');
  eq(innerTrack, false, '世界存档写库期间新轨被闸挡回');
  eq(g.rt.ledgerTrackCount, 1, '新轨次数没变');
});

test('FND450-7b saveWorldNow 成功后新轨水位推到此刻;同帧世界存档到点不双写', () => {
  const g = prime(BACKENDS[0]!.open());
  tick(g, 4_000);
  eq(g.rt.ledgerTrackCount, 0, '前置:4 秒不到点');
  ok(g.rt.saveWorldNow('manual'), '手动世界存档成功');
  tick(g, 1_500);
  eq(g.rt.ledgerTrackCount, 0, '★ 距上次新轨 5.5 秒,但距世界存档只有 1.5 秒:不写(水位被推到世界存档那一刻)');
  tick(g, 3_500);
  eq(g.rt.ledgerTrackCount, 1, '距世界存档满 5 秒:写');

  const h = prime(BACKENDS[0]!.open());
  tick(h, roomMod.AUTOSAVE_INTERVAL_MS);
  eq(h.rt.saveCount, 2, '30 秒到点:世界存档写了');
  eq(h.rt.ledgerTrackCount, 0, '★ 同一帧世界存档到点:新轨不再写(整档刚写过)');
  tick(h, IV - 1);
  eq(h.rt.ledgerTrackCount, 0, '世界存档之后差 1 毫秒:不写');
  tick(h, 1);
  eq(h.rt.ledgerTrackCount, 1, '世界存档之后满 5 秒:写');
});

/* ═══════════════════════ 8 $q / $m ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-8 [${b.name}] 差事账入场没读回的玩家:新轨把库里的 $q / $m 逐键取大并入;没有标记的玩家原样覆盖`, () => {
    const withFlag = prime(b.open());
    const raw = invOf(withFlag.db);
    withFlag.db.update('users', { id: P1 }, { inventory_json: JSON.stringify({ ...raw, $q: { quest_first_harvest: 2 }, $m: 3 }) });
    withFlag.rt.questUnread.add(P1);
    tick(withFlag, IV);
    eq(withFlag.rt.ledgerTrackCount, 1, '前置:新轨写了');
    const a = invOf(withFlag.db);
    eq(a.$q, { quest_first_harvest: 2 }, '★ 带标记:库里的 $q 并入');
    eq(a.$m, 3, '★ 带标记:库里的 $m 并入');
    ok(Number(a['101']) >= 1, '背包账本身照常落库');

    const noFlag = prime(b.open());
    const raw2 = invOf(noFlag.db);
    noFlag.db.update('users', { id: P1 }, { inventory_json: JSON.stringify({ ...raw2, $q: { quest_first_harvest: 2 }, $m: 3 }) });
    tick(noFlag, IV);
    eq(noFlag.rt.ledgerTrackCount, 1, '前置:新轨写了');
    const c = invOf(noFlag.db);
    ok(c.$q === undefined || Object.keys(c.$q).length === 0, '无标记:内存账(没有差事)整行覆盖,库里的 $q 不并入(与 30 秒轨同口径)');
    ok(c.$m === undefined || c.$m === 0, '无标记:$m 同样覆盖');
  });
}

/* ═══════════════════════ 9 旧库首次写:迁移在事务前 ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-9 [${b.name}] 没装过迁移的库:新轨首次写,迁移全在事务之前(事务内 0 次 exec、0 次迁移登记),嵌套事务深度 ≥ 2`, () => {
    const clock = fixedClock(T0);
    const db = b.open();
    const g = boot(db, clock);
    ok(g.rt.join({ userId: P1 }).ok, '夹具:甲入场');
    g.sim.addPlayer(P1, 4.5, 4.5);
    seed(g.rt, LOG, 1);
    let depth = 0;
    let maxDepth = 0;
    const execInTxn: string[] = [];
    const migInTxn: string[] = [];
    const oTx = db.transaction.bind(db);
    db.transaction = (fn: () => unknown): unknown => {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
      try { return oTx(fn); } finally { depth -= 1; }
    };
    const oExec = db.exec.bind(db);
    db.exec = (s: string): void => { if (depth > 0) execInTxn.push(String(s).slice(0, 40)); oExec(s); };
    const oIns = db.insert.bind(db);
    db.insert = (t: string, r: unknown): void => { if (depth > 0 && t === 'schema_migrations') migInTxn.push(t); oIns(t, r); };
    eq(g.rt.saveCount, 0, '前置:世界存档还没写过(新轨是第一个写者)');
    tick(g, IV);
    eq(g.rt.ledgerTrackCount, 1, '新轨首次写成功');
    eq(execInTxn, [], '★ 事务内 0 次 exec(DDL 全在事务前)');
    eq(migInTxn, [], '★ 事务内 0 次迁移登记写入');
    ok(maxDepth >= 2, `外层事务里嵌套了写口自带的事务(深度 ${maxDepth})`);
    const versions = new Set((db.select('schema_migrations') as any[]).map((r) => Number(r.version)));
    for (const v of [4, 5, 6]) ok(versions.has(v), `迁移 v${v} 已登记`);
    ok(Number(invOf(db)['101']) >= 1, '背包账落库');
  });
}

/* ═══════════════════════ 10 单元:推迟水位 / preMigrated ═══════════════════════ */

test('FND450-10a saveDirtyChunksToDb 带推迟收集器:提交前脏标记与水位签名都不前进,执行收集器之后才前进', () => {
  const g = prime(BACKENDS[0]!.open());
  g.sim.setCell(10, 10, { floor: 2 });
  g.sim.fluid.setCell(5, 5, { amount: 3000 });
  const sig0 = g.sim.fluidSavedSignature;
  ok(sig0 !== g.sim.fluid.levelsSignature(), '夹具:水位真的变了');
  const deferred: Array<() => void> = [];
  const r = g.sim.saveDirtyChunksToDb(g.db, g.roomId, g.clock.nowMs(), false, { deferred });
  eq(r.chunksSaved, 1, '块写进去了');
  eq(g.sim.dirtyChunkCount(), 1, '★ 提交前脏标记还在');
  eq(g.sim.fluidSavedSignature, sig0, '★ 提交前水位签名不前进');
  ok(deferred.length >= 1, '推进动作被收进了收集器');
  for (const f of deferred) f();
  eq(g.sim.dirtyChunkCount(), 0, '执行收集器之后脏标记清掉');
  eq(g.sim.fluidSavedSignature, g.sim.fluid.levelsSignature(), '执行收集器之后水位签名追上');
});

for (const b of [BACKENDS[0]!, BACKENDS[1]!]) {
  test(`FND450-10b [${b.name}] 三个写口带 preMigrated 时一次 exec 都没有;默认(老调用点)仍迁移`, () => {
    const g = prime(b.open());
    const now = g.clock.nowMs();
    const count = (fn: () => unknown): number => {
      let n = 0;
      const o = g.db.exec.bind(g.db);
      g.db.exec = (s: string): void => { n += 1; o(s); };
      try { fn(); } finally { delete g.db.exec; }
      return n;
    };
    const rp: any = repo;
    const snap = g.sim.exportRoomRuntimeSnapshot();
    const sys = g.sim.exportRoomSystemsSnapshot();
    const rows = g.sim.exportPlayerSnapshots();
    eq(count(() => rp.saveRoomRuntimeState(g.db, g.roomId, snap, now, true)), 0, 'saveRoomRuntimeState(preMigrated)');
    eq(count(() => rp.saveRoomSystemsState(g.db, g.roomId, sys, now, true)), 0, 'saveRoomSystemsState(preMigrated)');
    eq(count(() => rp.savePlayerSnapshots(g.db, rows, now, true)), 0, 'savePlayerSnapshots(preMigrated)');
    ok(count(() => rp.saveRoomRuntimeState(g.db, g.roomId, snap, now)) > 0, '对照:默认仍迁移(老调用点逐字不变)');
    ok(count(() => rp.saveRoomSystemsState(g.db, g.roomId, sys, now)) > 0, '对照:默认仍迁移(台账)');
    ok(count(() => rp.savePlayerSnapshots(g.db, rows, now)) > 0, '对照:默认仍迁移(玩家快照)');
  });
}

/* ═══════════════════════ 11 降级与关停 ═══════════════════════ */

test('FND450-11a 宿主没有新方法 ⇒ 跳过且不抛、原因可读;没有库 ⇒ 不写、不抛', () => {
  const g = prime(BACKENDS[0]!.open());
  seed(g.rt, 106, 4);
  const before = rawInv(g.db);
  g.sim.saveLedgerTrackToDb = undefined;
  let threw = false;
  try { tick(g, IV); } catch { threw = true; }
  eq(threw, false, '手写宿主假件:不抛');
  eq(g.rt.lastLedgerTrackSkipReason, 'no-capability', '跳过原因可读');
  eq(g.rt.ledgerTrackCount, 0, '没写');
  eq(rawInv(g.db), before, '库里一个字节没动');

  const clock = fixedClock(T0);
  const a: any = assemble({ roomId: 'room_t450_nodb', ownerId: OWNER, clock: clock.clock, sizeCells: 48, mobs: false, db: null });
  a.runtime.join({ userId: P1 });
  threw = false;
  try { clock.advance(IV); a.runtime.step(null); } catch { threw = true; }
  eq(threw, false, '没有库:不抛');
  eq(a.runtime.ledgerTrackCount, 0, '没有库:不写');
});

test('FND450-11b close() 终存不受新轨影响;关闭之后新轨不再碰库', () => {
  const g = prime(BACKENDS[1]!.open());
  tick(g, IV);
  eq(g.rt.ledgerTrackCount, 1, '前置:新轨写过一次');
  seed(g.rt, 106, 2);
  const want = g.rt.authoritativeItemCount(P1, 106);
  const saveCount0 = g.rt.saveCount;
  ok(g.rt.close(), 'close() 成功');
  eq(g.rt.saveCount, saveCount0 + 1, 'close() 的终存照常(dispose)');
  eq(invOf(g.db)['106'], want, '终存把最新账落库');
  let writes = 0;
  const oU = g.db.update.bind(g.db);
  const oI = g.db.insert.bind(g.db);
  g.db.update = (t: string, k: unknown, p: unknown): number => { writes += 1; return oU(t, k, p); };
  g.db.insert = (t: string, r: unknown): void => { writes += 1; oI(t, r); };
  g.clock.advance(IV * 4);
  ok(typeof g.rt.maybeSaveLedgerTrack === 'function', '前置:调度入口存在');
  eq(g.rt.maybeSaveLedgerTrack(), false, '关闭之后调度入口返回 false');
  g.rt.step(null);
  eq(writes, 0, '关闭之后新轨一个字也不写');
  eq(g.rt.ledgerTrackCount, 1, '次数没变');
});

/* ═══════════════════════ 12 旧注释订正 ═══════════════════════ */

test('FND450-12 saveToDb 里「各段一个事务」的旧注释已订正(它与现实不符:外层没有事务,有三个写口各自一个事务)', () => {
  const src = readFileSync(fileURLToPath(new URL('../server/src/sim/world_sim.ts', import.meta.url)), 'utf8');
  ok(!src.includes('且各段一个事务'), '旧注释「且各段一个事务」不应还在');
  ok(src.includes('saveLedgerTrackToDb'), '宿主新方法存在');
});

/* ═══════════════════════ 12 世界存档迁移漂移 ⇒ 新轨 fail-closed(变异 W11 补的判据) ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-12 [${b.name}] 世界存档迁移 checksum 漂移 ⇒ 新轨拒写(库一个字节不动、不抛、错因留痕),修回后下一轮重写`, () => {
    const g = prime(b.open());
    ok(g.rt.saveWorldNow('manual'), '夹具:先写一次整档,让世界存档迁移登记(version 5)落库');
    const mig = g.db.select('schema_migrations', { version: 5 });
    eq(mig.length, 1, '夹具:version 5 登记行存在');
    const good = String((mig[0] as any).checksum);
    g.sim.setCell(10, 10, { floor: 2 });
    seed(g.rt, LOG, 1);
    const preInv = rawInv(g.db);
    const preChunks = g.db.count('room_chunks');
    g.db.update('schema_migrations', { version: 5 }, { checksum: 'fnv1a:deadbeef' });
    let threw = false;
    try { tick(g, IV); } catch { threw = true; }
    eq(threw, false, '漂移:不抛');
    eq(g.rt.ledgerTrackCount, 0, '★ 漂移:新轨不计成功');
    ok(
      typeof g.rt.lastLedgerTrackError === 'string' && /漂移|drift/i.test(g.rt.lastLedgerTrackError),
      `★ 漂移:错因留痕且点明漂移(实际:${String(g.rt.lastLedgerTrackError)})`,
    );
    eq(rawInv(g.db), preInv, '★ 漂移:背包账一个字节不动');
    eq(g.db.count('room_chunks'), preChunks, '★ 漂移:地形块行没有多出来');
    eq(g.sim.dirtyChunkCount(), 1, '★ 漂移:脏标记保留');
    g.db.update('schema_migrations', { version: 5 }, { checksum: good });
    g.clock.advance(IV);
    g.rt.step(null);
    for (let i = 0; i < FRAMES; i += 1) g.rt.step(null);
    eq(g.rt.ledgerTrackCount, 1, '修回 checksum 后过了退避窗:新轨重写成功');
    ok(rawInv(g.db) !== preInv, '修回后背包账落库');
    eq(g.sim.dirtyChunkCount(), 0, '修回后脏块写进去了');
  });
}

/* ═══════════════════════ 13 玩家快照随新轨落库(变异 W10 补的判据) ═══════════════════════ */

for (const b of BACKENDS) {
  test(`FND450-13 [${b.name}] 玩家快照随新轨落库:库里被改旧的位置列被新轨写回当前值`, () => {
    const g = prime(b.open());
    const SENTINEL = 777.25;
    eq(g.db.update('users', { id: P1 }, { pos_x: SENTINEL }), 1, '夹具:把库里的 pos_x 改成哨兵');
    tick(g, IV);
    eq(g.rt.ledgerTrackCount, 1, '新轨写了一次');
    const u: any = rowOf(g.db, 'users', { id: P1 });
    ok(u !== undefined && u !== null, '玩家行在');
    ok(Number(u.pos_x) !== SENTINEL, `★ 玩家快照写回:pos_x 不再是哨兵(实际 ${String(u?.pos_x)})`);
    ok(Number.isFinite(Number(u.pos_x)), 'pos_x 是有限数');
  });
}

try { rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { /* 收尾不影响判据 */ }
report('WS-FND-450');

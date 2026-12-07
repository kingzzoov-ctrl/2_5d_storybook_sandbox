/**
 * WS-FND-550 —— ★ 落库退避窗按墙钟计(休眠房里失败过的轨也能重试)。
 *
 * ## 缺陷(b2 探针实测,`/root/review/.tools/b2_probe_sleep_backoff.ts`)
 * 短周期落库轨(WS-FND-450)与玩家快照轨(WS-FND-165)失败后的退避窗,修前按 `state.meta.tick` 计;
 * `meta.tick` 只在 `status === OPEN` 时前进 ⇒ 房间失败一次后休眠,窗永不过期,
 * 休眠期间账不再落库(失败后 `sleep()`、再走 30 帧:`ledgerTrackCount` 仍是 0、脏块仍是 1)。
 * 第二个阻塞点:账轨在「本帧周期世界存档也到点」时让路,而世界存档在休眠房里根本不跑
 * (它在 `status !== OPEN` 早退之后)⇒ 距上次世界存档 ≥ 30 秒后,账轨永久让给一个不会来的存档。
 *
 * ## 这份套件钉的是什么
 * ```text
 * 1  换算:首窗 = AUTOSAVE_FRAME_INTERVAL × 1000 / TICK_HZ = 625ms;封顶 = AUTOSAVE_BACKOFF_MAX_FRAMES × 1000 / TICK_HZ = 18750ms
 * 2  账轨:失败 → 撤故障 → sleep() → 房间仍休眠、帧号冻结,推进墙钟再走帧 ⇒ 重试成功
 * 3  账轨:同上,但距上次世界存档已 ≥ 30 秒(不许再让路给休眠房里永不到来的世界存档)
 * 4  对照:OPEN 房里同样 ≥ 30 秒,账轨仍然让路给世界存档(整档兜住账,不双写)
 * 5  账轨:失败 → sleep() → 推进墙钟 → wake() ⇒ 唤醒后第一帧就重试
 * 6  快照轨:休眠房重试;7 快照轨:唤醒后第一帧重试
 * 8  账轨退避窗按墙钟毫秒逐 1ms 钉边界(周期闸退回后只剩退避窗一道闸),读数 untilBackoffOverMs 随墙钟递减
 * 9  快照轨同口径
 * 10 帧不再解锁:墙钟不动、帧号走 100 帧也不过窗;墙钟推过窗才重试(两条轨)
 * 11 账轨:翻倍序列 625→…→18750 封顶并保持;成功清零,清零后重新从首窗起
 * 12 快照轨:同上
 * 13 健康的休眠房不空转:距上次世界存档 ≥ 30 秒后账轨静默(与修前一致),不因「休眠房不让路」每 5 秒写一次事务
 * 14 失败过的休眠房:重试成功一次之后重新静默(额外写量有界 = 1 次成功)
 * ```
 *
 * ## 写法纪律
 * 时钟一律用 `fixedClock`(判据里不真睡)。`test()` 回调同步。新成员一律经 `any` 读取:
 * 在没有按墙钟退避的树上套件逐条 ✗ 而不是链接期崩溃。
 * 要看到「只有退避窗一道闸」必须把周期闸水位(私有字段 `lastLedgerTrackAtMs` / `lastPlayerSnapshotAtMs`)
 * 退回失败之前 —— 首窗 625ms 比周期闸 5s / 10s 都短,否则周期闸盖住了退避窗(450 已有经 `any` 戳私有字段的先例)。
 *
 * 运行:`tsx tests/WS-FND-550-backoff-wallclock.test.ts`
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import * as roomMod from '../server/src/net/room.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import * as repo from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { TICK_HZ } from '../shared/types/physics.ts';

const T0 = 1_700_000_000_000;
const OWNER = 'u_owner';
const P1 = 'p1';
const LOG = 101;
/** 账轨周期 / 快照轨周期 / 世界存档周期的字面值(套件自己持有一份,常量被改坏时本套件仍有确定的时间轴)。 */
const LEDGER_IV = 5_000;
const SNAP_IV = 10_000;
const WORLD_IV = 30_000;
/** 墙钟退避窗:首窗 = 20 帧 ÷ 32Hz,封顶 = 600 帧 ÷ 32Hz(来源见 room.ts 常量块与 FND550-1)。 */
const FIRST_MS = 625;
const MAX_MS = 18_750;
const FRAMES = roomMod.AUTOSAVE_FRAME_INTERVAL;
const SLEEPING = repo.RoomStatus.SLEEPING;
const OPEN = repo.RoomStatus.OPEN;

const ROOM_SRC = readFileSync(fileURLToPath(new URL('../server/src/net/room.ts', import.meta.url)), 'utf8');

type Clk = ReturnType<typeof fixedClock>;
interface Rig { rt: any; sim: any; db: any; clock: Clk }

let rigSeq = 0;
/** 入场 + 发料 + 踩过冷启动那一次「帧轨」世界存档(之后两条短轨才是唯一的写者)。 */
function prime(): Rig {
  rigSeq += 1;
  const db: any = new MemoryDb();
  repo.migrate(db, T0);
  repo.createUser(db, { id: OWNER, displayName: '房主', nowMs: T0 });
  repo.createUser(db, { id: P1, displayName: '甲', nowMs: T0 });
  const clock = fixedClock(T0);
  const a: any = assemble({ roomId: `room_t550_${rigSeq}`, ownerId: OWNER, clock: clock.clock, sizeCells: 48, mobs: false, db });
  const rt = a.runtime;
  ok(rt.join({ userId: P1 }).ok, '夹具:甲入场');
  a.host.addPlayer(P1, 4.5, 4.5);
  const src = `t:t550_${rigSeq}`;
  rt.grantItemSource(P1, src);
  const r = rt.applyInventory(P1, { ops: [{ itemId: LOG, delta: 3, source: src }] });
  ok(r.allowed, '夹具:发料被拒');
  for (let i = 0; i < FRAMES; i += 1) rt.step(null);
  eq(rt.saveCount, 1, '夹具:冷启动的帧轨垫了第一次世界存档');
  return { rt, sim: a.host, db, clock };
}

function tick(g: Rig, ms: number): void { g.clock.advance(ms); g.rt.step(null); }

/** 注入:让世界状态行(账轨事务里最后一个写口)抛错;不影响玩家快照轨(它不写这张表)。返回撤销函数。 */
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

/** 注入:快照导出抛错(两条短轨都读它,所以两条轨一起失败)。返回撤销函数。 */
function failSnapshotExport(g: Rig): () => void {
  const orig = g.sim.exportPlayerSnapshots;
  g.sim.exportPlayerSnapshots = (): never => { throw new Error('注入:快照导出失败'); };
  return () => { g.sim.exportPlayerSnapshots = orig; };
}

/** 造一个脏块(账轨事务里世界状态行只在有脏块时才写)。 */
function dirty(g: Rig, x = 10): void { g.sim.setCell(x, 10, { floor: 2 }); }

/* ═══════════════════════ 1 换算 ═══════════════════════ */

test('FND550-1 换算:首窗 625ms = 20 帧 ÷ 32Hz、封顶 18750ms = 600 帧 ÷ 32Hz;两个帧常量的值不动', () => {
  eq(TICK_HZ, 32, '前提:TICK_HZ = 32(共享冻结层,只读)');
  eq(FRAMES, 20, 'AUTOSAVE_FRAME_INTERVAL 的值不动(WS-FND-02 C25 钉着,自动存档轨仍按帧用)');
  eq((FRAMES * 1000) / TICK_HZ, FIRST_MS, '首窗毫秒 = 帧窗 × 1000 / TICK_HZ');
  const maxDecl = ROOM_SRC.split('const AUTOSAVE_BACKOFF_MAX_FRAMES = 600;').length - 1;
  eq(maxDecl, 1, 'AUTOSAVE_BACKOFF_MAX_FRAMES 仍是 600(值不动、恰好声明一次)');
  eq((600 * 1000) / TICK_HZ, MAX_MS, '封顶毫秒 = 600 帧 × 1000 / TICK_HZ');
  ok(FIRST_MS < LEDGER_IV && LEDGER_IV < SNAP_IV && MAX_MS > SNAP_IV,
    '量级前提:首窗 < 账轨周期 < 快照轨周期 < 封顶(所以首窗要退回周期闸才看得见,封顶会盖过快照周期)');
});

/* ═══════════════════════ 2~5 账轨:休眠房与唤醒 ═══════════════════════ */

test('FND550-2 账轨:失败 → 撤故障 → sleep() → 仍休眠、帧号冻结,推进墙钟再走一帧 ⇒ 重试成功', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  eq(g.rt.ledgerTrackCount, 0, '夹具:没有成功');
  eq(g.sim.dirtyChunkCount(), 1, '夹具:脏块还在(回滚)');
  undo();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  const tick0 = g.rt.state.meta.tick;
  tick(g, LEDGER_IV + 1);
  eq(g.rt.status, SLEEPING, '仍休眠(没有靠唤醒绕过去)');
  eq(g.rt.state.meta.tick, tick0, '帧号冻结(退避窗不可能靠帧过期)');
  eq(g.rt.ledgerTrackCount, 1, '★ 休眠房里过了墙钟窗就重试成功(修前:窗按冻结的帧号计,永不过期)');
  eq(g.sim.dirtyChunkCount(), 0, '★ 脏块写进库了');
  eq(g.rt.lastLedgerTrackError, null, '成功清掉错因');
  eq(g.rt.ledgerTrackState().backoffMs, 0, '成功退避归零');
});

test('FND550-3 账轨:休眠房里距上次世界存档已 ≥ 30 秒 ⇒ 仍然重试(不让路给休眠房里永不到来的世界存档)', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  undo();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  tick(g, WORLD_IV + LEDGER_IV);
  ok(g.clock.nowMs() - g.rt.lastAutosaveAtMs >= WORLD_IV, '夹具:世界存档水位已落后 ≥ 30 秒(让路条件成立,否则本条没有牙)');
  eq(g.rt.status, SLEEPING, '仍休眠');
  eq(g.rt.saveCount, 1, '休眠房里世界存档不跑(它在 status 早退之后)');
  eq(g.rt.ledgerTrackCount, 1, '★ 账轨自己接上(修前:让路给不会来的存档,永远 0)');
  eq(g.sim.dirtyChunkCount(), 0, '★ 脏块写进库了');
});

test('FND550-4 对照:OPEN 房里距上次世界存档 ≥ 30 秒,账轨仍让路给世界存档(整档兜住,不双写)', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  undo();
  tick(g, WORLD_IV + LEDGER_IV);
  eq(g.rt.status, OPEN, '仍 OPEN');
  eq(g.rt.saveCount, 2, '周期世界存档跑了');
  eq(g.rt.ledgerTrackCount, 0, '★ 账轨让路(没有同帧双写)');
  eq(g.sim.dirtyChunkCount(), 0, '脏块由整档写进库');
});

test('FND550-5 账轨:失败 → sleep() → 推进墙钟 → wake() ⇒ 唤醒后第一帧就重试(不必先走满一个帧窗)', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  undo();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  g.clock.advance(LEDGER_IV + 1);
  eq(g.rt.wake(), true, '夹具:唤醒');
  g.rt.step(null);
  eq(g.rt.status, OPEN, '已 OPEN');
  eq(g.rt.ledgerTrackCount, 1, '★ 唤醒后第一帧重试成功(修前:窗按帧计,唤醒后还要再走 20 帧)');
  eq(g.sim.dirtyChunkCount(), 0, '脏块写进库了');
});

/* ═══════════════════════ 6~7 快照轨:休眠房与唤醒 ═══════════════════════ */

test('FND550-6 快照轨:失败 → 撤故障 → sleep() → 仍休眠,推进墙钟再走一帧 ⇒ 重试成功', () => {
  const g = prime();
  const undo = failSnapshotExport(g);
  tick(g, SNAP_IV);
  eq(g.rt.playerSnapshotErrors.length, 1, '夹具:快照轨失败一次');
  eq(g.rt.playerSnapshotCount, 0, '夹具:没有成功');
  undo();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  const tick0 = g.rt.state.meta.tick;
  tick(g, SNAP_IV + 1);
  eq(g.rt.status, SLEEPING, '仍休眠');
  eq(g.rt.state.meta.tick, tick0, '帧号冻结');
  eq(g.rt.playerSnapshotCount, 1, '★ 休眠房里过了墙钟窗就重试成功(修前:窗按冻结的帧号计,永不过期)');
  eq(g.rt.lastPlayerSnapshotError, null, '成功清掉错因');
  eq(g.rt.playerSnapshotBackoffMs, 0, '成功退避归零');
});

test('FND550-7 快照轨:失败 → sleep() → 推进墙钟 → wake() ⇒ 唤醒后第一帧就重试', () => {
  const g = prime();
  const undo = failSnapshotExport(g);
  tick(g, SNAP_IV);
  eq(g.rt.playerSnapshotErrors.length, 1, '夹具:快照轨失败一次');
  undo();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  g.clock.advance(SNAP_IV + 1);
  eq(g.rt.wake(), true, '夹具:唤醒');
  g.rt.step(null);
  eq(g.rt.playerSnapshotCount, 1, '★ 唤醒后第一帧重试成功(修前:还要再走 20 帧)');
});

/* ═══════════════════════ 8~9 窗边界(逐 1ms) ═══════════════════════ */

test('FND550-8 账轨:退避窗按墙钟毫秒钉边界 —— 差 1ms 不试、恰好到窗就试;读数随墙钟递减;成功清零', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  tick(g, LEDGER_IV);
  const tf = g.clock.nowMs();
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  const s0 = g.rt.ledgerTrackState();
  eq(s0.backoffMs, FIRST_MS, '第一次失败:退避一个首窗(625ms)');
  eq(s0.lastAttemptMs, tf, '尝试时刻 = 失败那一刻的墙钟');
  eq(s0.untilBackoffOverMs, FIRST_MS, '刚失败:还差一整个窗');
  g.clock.advance(200);
  eq(g.rt.ledgerTrackState().untilBackoffOverMs, FIRST_MS - 200, '读数随墙钟递减(帧号没动)');
  g.clock.advance(FIRST_MS - 200 - 1);
  eq(g.rt.ledgerTrackState().untilBackoffOverMs, 1, '差 1ms');
  undo();
  g.rt.lastLedgerTrackAtMs = tf - LEDGER_IV; // 周期闸退回:只留退避窗一道闸
  g.rt.step(null);
  eq(g.rt.ledgerTrackCount, 0, '★ 差 1ms:周期闸已开也不重试(退避期间不重试)');
  eq(g.rt.ledgerTrackErrors.length, 1, '没有再尝试');
  g.clock.advance(1);
  eq(g.rt.ledgerTrackState().untilBackoffOverMs, 0, '恰好到窗:读数归 0');
  g.rt.step(null);
  eq(g.rt.ledgerTrackCount, 1, '★ 恰好到窗:重试成功');
  eq(g.rt.ledgerTrackState().backoffMs, 0, '成功退避归零');
  g.clock.advance(LEDGER_IV);
  eq(g.rt.ledgerTrackState().untilBackoffOverMs, 0, '★ 过窗很久之后读数仍是 0(下限 0,不读负数)');
  eq(g.sim.dirtyChunkCount(), 0, '脏块写进库了');
});

test('FND550-9 快照轨:退避窗按墙钟毫秒钉边界 —— 差 1ms 不试、恰好到窗就试;成功清零', () => {
  const g = prime();
  const undo = failSnapshotExport(g);
  tick(g, SNAP_IV);
  const tf = g.clock.nowMs();
  eq(g.rt.playerSnapshotErrors.length, 1, '夹具:快照轨失败一次');
  eq(g.rt.playerSnapshotBackoffMs, FIRST_MS, '第一次失败:退避一个首窗(625ms)');
  eq(g.rt.lastPlayerSnapshotAttemptMs, tf, '尝试时刻 = 失败那一刻的墙钟');
  undo();
  g.rt.lastPlayerSnapshotAtMs = tf - SNAP_IV; // 周期闸退回:只留退避窗一道闸
  g.clock.advance(FIRST_MS - 1);
  g.rt.step(null);
  eq(g.rt.playerSnapshotCount, 0, '★ 差 1ms:周期闸已开也不重试(退避期间不重试)');
  eq(g.rt.playerSnapshotErrors.length, 1, '没有再尝试');
  g.clock.advance(1);
  g.rt.step(null);
  eq(g.rt.playerSnapshotCount, 1, '★ 恰好到窗:重试成功');
  eq(g.rt.playerSnapshotBackoffMs, 0, '成功退避归零');
});

/* ═══════════════════════ 10 帧不再解锁 ═══════════════════════ */

test('FND550-10 帧不再解锁:墙钟不动、帧号走 100 帧也不过窗;墙钟推过窗才重试(账轨与快照轨)', () => {
  const g = prime();
  dirty(g);
  const undoDb = failWorldStateWrites(g.db);
  const undoExp = failSnapshotExport(g);
  tick(g, SNAP_IV);
  const tf = g.clock.nowMs();
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  eq(g.rt.playerSnapshotErrors.length, 1, '夹具:快照轨失败一次');
  undoDb();
  undoExp();
  g.rt.lastLedgerTrackAtMs = tf - LEDGER_IV;
  g.rt.lastPlayerSnapshotAtMs = tf - SNAP_IV;
  const tick0 = g.rt.state.meta.tick;
  for (let i = 0; i < 100; i += 1) g.rt.step(null);
  eq(g.rt.state.meta.tick, tick0 + 100, '前提:帧号确实走了 100 帧');
  eq(g.rt.ledgerTrackCount, 0, '★ 账轨:帧不解锁(修前:20 帧就过窗)');
  eq(g.rt.playerSnapshotCount, 0, '★ 快照轨:帧不解锁');
  g.clock.advance(FIRST_MS);
  g.rt.step(null);
  eq(g.rt.ledgerTrackCount, 1, '账轨:墙钟推过窗才重试');
  eq(g.rt.playerSnapshotCount, 1, '快照轨:墙钟推过窗才重试');
});

/* ═══════════════════════ 11~12 翻倍 / 封顶 / 清零 ═══════════════════════ */

const DOUBLING = [FIRST_MS, FIRST_MS * 2, FIRST_MS * 4, FIRST_MS * 8, FIRST_MS * 16, MAX_MS, MAX_MS, MAX_MS];

test('FND550-11 账轨:连续失败翻倍 625→1250→2500→5000→10000→18750 封顶并保持;成功清零,清零后重新从首窗起', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  const seq: number[] = [];
  for (let i = 0; i < DOUBLING.length; i += 1) {
    eq(g.rt.saveLedgerTrackNow('manual'), false, `第 ${i + 1} 次注入失败`);
    seq.push(g.rt.ledgerTrackState().backoffMs);
  }
  eq(seq, DOUBLING, '翻倍序列(毫秒),第 6 次起封顶 18750 并保持');
  undo();
  eq(g.rt.saveLedgerTrackNow('manual'), true, '撤故障后成功');
  eq(g.rt.ledgerTrackState().backoffMs, 0, '★ 成功清零');
  dirty(g, 11);
  const undo2 = failWorldStateWrites(g.db);
  eq(g.rt.saveLedgerTrackNow('manual'), false, '清零后再失败');
  eq(g.rt.ledgerTrackState().backoffMs, FIRST_MS, '★ 清零后重新从首窗起(不是接着封顶值)');
  undo2();
});

test('FND550-12 快照轨:连续失败翻倍 625→…→18750 封顶并保持;成功清零,清零后重新从首窗起', () => {
  const g = prime();
  const undo = failSnapshotExport(g);
  const seq: number[] = [];
  for (let i = 0; i < DOUBLING.length; i += 1) {
    eq(g.rt.savePlayerSnapshotsNow('manual'), false, `第 ${i + 1} 次注入失败`);
    seq.push(g.rt.playerSnapshotBackoffMs);
  }
  eq(seq, DOUBLING, '翻倍序列(毫秒),第 6 次起封顶 18750 并保持');
  undo();
  eq(g.rt.savePlayerSnapshotsNow('manual'), true, '撤故障后成功');
  eq(g.rt.playerSnapshotBackoffMs, 0, '★ 成功清零');
  const undo2 = failSnapshotExport(g);
  eq(g.rt.savePlayerSnapshotsNow('manual'), false, '清零后再失败');
  eq(g.rt.playerSnapshotBackoffMs, FIRST_MS, '★ 清零后重新从首窗起(不是接着封顶值)');
  undo2();
});

/* ═══════════════════════ 13~14 健康的休眠房不空转 ═══════════════════════ */

test('FND550-13 健康的休眠房不空转:距上次世界存档 ≥ 30 秒后账轨静默(与修前一致),不因休眠房不让路而每 5 秒写一次事务', () => {
  const g = prime();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  tick(g, WORLD_IV + 1);
  ok(g.clock.nowMs() - g.rt.lastAutosaveAtMs >= WORLD_IV, '夹具:世界存档水位已落后 ≥ 30 秒(让路条件成立,否则本条没有牙)');
  eq(g.rt.status, SLEEPING, '仍休眠');
  eq(g.rt.ledgerTrackState().backoffMs, 0, '夹具:账轨没有待重试的失败');
  eq(g.rt.ledgerTrackCount, 0, '★ 没有失败要重试 ⇒ 第一帧就静默');
  for (let i = 0; i < 100; i += 1) tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackCount, 0, '★ 100 个账轨周期(500 秒)里一次都不写(修前口径:休眠房里账轨在 30 秒后整个静默)');
  eq(g.rt.ledgerTrackErrors.length, 0, '也没有失败');
});

test('FND550-14 失败过的休眠房:重试成功一次之后重新静默(额外写量有界 = 1 次成功,不是每 5 秒一次)', () => {
  const g = prime();
  dirty(g);
  const undo = failWorldStateWrites(g.db);
  tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackErrors.length, 1, '夹具:账轨失败一次');
  undo();
  eq(g.rt.sleep(), true, '夹具:进入休眠');
  tick(g, WORLD_IV + LEDGER_IV);
  eq(g.rt.ledgerTrackCount, 1, '休眠房里重试成功一次');
  eq(g.rt.ledgerTrackState().backoffMs, 0, '成功清零退避');
  for (let i = 0; i < 100; i += 1) tick(g, LEDGER_IV);
  eq(g.rt.ledgerTrackCount, 1, '★ 之后重新静默(没有每 5 秒再写一次)');
});

report('WS-FND-550');

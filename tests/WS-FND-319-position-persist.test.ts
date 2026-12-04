/**
 * WS-FND-319 · G35:位置进存档——服务端重启(含被杀)后,同一身份入场落在重启前的位置,不回出生点(V7)。
 *
 * ## 修前的真缺陷(基底 `7986520` 读码 + 探针)
 * 入场位置只读 `room_players.snapshot_blob`(`restoreFromSnapshot` → `loadReconnectSnapshot`),而它只在入场 upsert、
 * 重连 resume、`disconnect()` 三处写;10 秒周期轨只写 `users.pos_x/pos_y`,重连不读它:
 * ```text
 *   进程 A  玩家走到 (262.5, 260.5) → 周期轨写了 users.pos → 被杀
 *   进程 B  同库重启、同 id 入场 ⇒ 读到的 blob 还是入场那一刻的出生点 ⇒ 位置回出生点
 * ```
 * 另外:`leave()` 不写该行(正常离场再回来也回上次入场点);`close()`(SIGTERM 终存)也不写。
 * 读回端 `restoreFromProfile` 在开碰撞的世界里用 `applyPlayerMove`,等于「从出生点沿直线滑向存档坐标」,
 * 一旦存档坐标是走远后的位置,途中有树 / 深水就停在半路;库里位置已不可站立时也没有「退回出生点」的处置。
 *
 * ## 修法
 * ```text
 *   写点  周期轨(10 秒)/ leave()(摘席位前)/ close()(终存前)把**在线成员各自**的重连快照刷新一遍
 *         (`snapshotFor` 按人裁剪,不能共用一份;blob 格式一个字节不改)
 *   读回  开碰撞的世界里改为「落位 + 可站立校验」:目标是世界外 / 深水 / 实心物件 ⇒ 留在出生点,不卡死、不半路停
 *   失败  刷新失败不抛、不拖垮 users.pos 那条轨,留 `lastReconnectRefresh` 痕迹
 * ```
 *
 * ## 守的是
 *   1  b)  周期轨之后被杀:重启入场落在走到的位置
 *   2      正常离场(leave)后重启:位置恢复
 *   3      不 leave、直接 close(SIGTERM 终存形态):位置恢复
 *   4  b)  库里位置是深水:退回出生点,不卡死、不半路停
 *   5  b)  库里位置压着墙(重启后被放了墙):退回出生点
 *   6      两个玩家各回各的位置(不会把别人的快照写进某人的行)
 *   7      刷新写 room_players 失败:step 不抛,users.pos 照写,留痕迹
 *   8      重启后再入场的位置读回不是出生点附近的「半路」:读回落位与存档坐标逐位相等(不是滑行近似)
 *   9      只 close() 的终存也落玩家快照轨:users.pos 是走到的位置(不靠 10 秒周期轨)
 *   10     相距超过视距的两人:各自的重连快照里是各自的位置(近处两人互在对方包里,分不出「各编各的」与「共用一份」)
 *
 * 运行:`tsx tests/WS-FND-319-position-persist.test.ts`
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import type { FixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk } from '../server/src/net/actions/npc_talk.ts';
import { decodePacket } from '../shared/net/delta.ts';
import { EntityKind } from '../shared/types/wire.ts';
import { overworld, overworldCell, SPAWN_POINT } from '../shared/world/overworld.ts';
import { blockedAt } from '../shared/world/passable.ts';

const T0 = 1_700_000_000_000;
const WALL = 351;
const SPAWN = { x: SPAWN_POINT.x + 0.5, y: SPAWN_POINT.y + 0.5 };

const TMP_ROOT = mkdtempSync('/tmp/g35_319_');
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type SqliteDb = ReturnType<typeof openNodeSqlite>;
interface SimLike {
  setPlayerPos(id: string, x: number, y: number): void;
  playerPosition(id: string): { x: number; y: number; z: number } | null;
  setCell(x: number, y: number, f: { obj?: number }): void;
  readonly lastPositionRestore: { userId: string; outcome: string; wantX: number; wantY: number; x: number | null; y: number | null } | null;
}
interface RefreshMark { reason: string; refreshed: number; failed: number; error: string | null }
const refreshOf = (rt: Rt): RefreshMark | null =>
  (rt as unknown as { lastReconnectRefresh?: RefreshMark | null }).lastReconnectRefresh ?? null;

function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}

/* 主世界上、出生点周围能站住的点(与服务端落点裁决同一份 `blockedAt`):按偏移找,不手写坐标。 */
const OW = overworld();
const cellAt = (cx: number, cy: number) => overworldCell(OW, cx, cy);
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

interface Rig {
  readonly rt: Rt;
  readonly sim: SimLike;
  readonly db: SqliteDb;
  readonly clock: FixedClock;
  readonly roomId: string;
  join(uid: string): void;
  /** 传送到某点并让投影跟上(一帧);随后推进 11 秒让 10 秒周期轨到点,再走一帧触发它。 */
  walkTo(uid: string, p: { x: number; y: number }, opts?: { periodic?: boolean }): void;
  pos(uid: string): { x: number; y: number } | null;
}

function boot(db: SqliteDb, dbForRoom?: DbLike): Rig {
  const clock = fixedClock(T0);
  const a = assemble({ overworld: true, mobs: false, db: dbForRoom ?? db, clock });
  const rt = a.runtime;
  const sim = a.host as unknown as SimLike;
  return {
    rt, sim, db, clock, roomId: rt.state.roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
      rt.step(null);
    },
    walkTo(uid, p, opts): void {
      sim.setPlayerPos(uid, p.x, p.y);
      rt.step(null);
      if (opts?.periodic === false) return;
      clock.advance(11_000);
      rt.step(null);
    },
    pos(uid): { x: number; y: number } | null {
      const q = sim.playerPosition(uid);
      return q === null ? null : { x: q.x, y: q.y };
    },
  };
}
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };

/* ═══════════════════ 1 ~ 3 三个写点 ═══════════════════ */

test('FND319-1 ★★ 周期轨之后被杀:重启入场落在走到的位置(修前:回出生点)', () => {
  const path = freshDbPath();
  const u = 'p319_a';
  const a = boot(openDb(path));
  a.join(u);
  eq(a.pos(u), SPAWN, '前置:入场在出生点');
  a.walkTo(u, P1);
  ok(a.rt.playerSnapshotCount >= 1, '前置:10 秒周期轨真的跑过');
  eq(a.pos(u), P1, '前置:进程 A 里已走到 P1');
  a.db.close();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    const q = b.pos(u)!;
    near(q.x, P1.x, 1e-6, '★ 重启后 x 回到走到的位置(修前是出生点)');
    near(q.y, P1.y, 1e-6, '★ 重启后 y 回到走到的位置');
  } finally { b.db.close(); processDies(b.roomId, [u]); }
});

test('FND319-2 ★ 正常离场(leave)后重启:位置恢复(修前:leave 不写重连快照 ⇒ 回上次入场点)', () => {
  const path = freshDbPath();
  const u = 'p319_b';
  const a = boot(openDb(path));
  a.join(u);
  a.walkTo(u, P1, { periodic: false });
  a.rt.leave(u);
  a.rt.close();
  a.db.close();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    const q = b.pos(u)!;
    near(q.x, P1.x, 1e-6, '离场后重启:x 恢复');
    near(q.y, P1.y, 1e-6, '离场后重启:y 恢复');
  } finally { b.db.close(); processDies(b.roomId, [u]); }
});

test('FND319-3 ★ 不 leave、直接 close(SIGTERM 终存形态):位置恢复(修前:close 不刷快照)', () => {
  const path = freshDbPath();
  const u = 'p319_c';
  const a = boot(openDb(path));
  a.join(u);
  a.walkTo(u, P1, { periodic: false });
  eq(a.rt.playerSnapshotCount, 0, '前置:周期轨还没到点(只靠 close 终存)');
  a.rt.close();
  a.db.close();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    const q = b.pos(u)!;
    near(q.x, P1.x, 1e-6, 'close 终存后重启:x 恢复');
    near(q.y, P1.y, 1e-6, 'close 终存后重启:y 恢复');
  } finally { b.db.close(); processDies(b.roomId, [u]); }
});

/* ═══════════════════ 4 / 5 不可站立 ═══════════════════ */

test('FND319-4 ★★ 库里位置是深水:退回出生点,不卡死、不半路停(修前:沿直线滑向深水,停在半路)', () => {
  const path = freshDbPath();
  const u = 'p319_d';
  const a = boot(openDb(path));
  a.join(u);
  /* 用房间自己的 `snapshotFor` 造一份「人在深水里」的快照写进库 —— 与新旧代码的写点无关,只测读回端。 */
  a.sim.setPlayerPos(u, 0.5, 0.5);
  a.rt.step(null);
  const blob = a.rt.snapshotFor(u);
  repo.saveReconnectSnapshot(a.db, a.roomId, u, blob, T0);
  a.db.close();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    const q = b.pos(u)!;
    near(q.x, SPAWN.x, 1e-6, '★ 退回出生点 x');
    near(q.y, SPAWN.y, 1e-6, '★ 退回出生点 y');
    const mark = b.sim.lastPositionRestore;
    eq(mark?.userId, u, '回执属于这名玩家');
    eq(mark?.outcome, 'kept', '★ 回执是「站不住人 ⇒ 原地不动」,不是恰好落在出生点');
    near(mark?.wantX ?? NaN, 0.5, 1e-6, '回执记着存档里想去的 x(深水)');
    b.rt.step(null);
    ok(b.rt.state.players.some((p) => p.id === u), '入场成功、没被回滚');
  } finally { b.db.close(); processDies(b.roomId, [u]); }
});

test('FND319-5 ★ 库里位置压着墙(重启后那格被放了墙):退回出生点', () => {
  const path = freshDbPath();
  const u = 'p319_e';
  const a = boot(openDb(path));
  a.join(u);
  a.walkTo(u, P1);
  a.db.close();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.sim.setCell(Math.floor(P1.x), Math.floor(P1.y), { obj: WALL });
    b.join(u);
    const q = b.pos(u)!;
    near(q.x, SPAWN.x, 1e-6, '压墙 ⇒ 出生点 x');
    near(q.y, SPAWN.y, 1e-6, '压墙 ⇒ 出生点 y');
    const mark = b.sim.lastPositionRestore;
    eq(mark?.outcome, 'kept', '★ 回执是「站不住人 ⇒ 原地不动」(基底上这条恒成立靠的是被墙挡,不是校验)');
    near(mark?.wantX ?? NaN, P1.x, 1e-6, '回执记着存档里想去的 x');
  } finally { b.db.close(); processDies(b.roomId, [u]); }
});

/* ═══════════════════ 6 多人各回各的 ═══════════════════ */

test('FND319-6 ★ 两个玩家各回各的位置(刷新是每个成员各编一次,不会把别人的快照写进某人的行)', () => {
  const path = freshDbPath();
  const [u1, u2] = ['p319_f1', 'p319_f2'] as const;
  const a = boot(openDb(path));
  a.join(u1);
  a.join(u2);
  a.sim.setPlayerPos(u1, P1.x, P1.y);
  a.sim.setPlayerPos(u2, P2.x, P2.y);
  a.rt.step(null);
  a.clock.advance(11_000);
  a.rt.step(null);
  a.db.close();
  processDies(a.roomId, [u1, u2]);

  const b = boot(openDb(path));
  try {
    b.join(u1);
    b.join(u2);
    const q1 = b.pos(u1)!;
    const q2 = b.pos(u2)!;
    near(q1.x, P1.x, 1e-6, 'u1 x'); near(q1.y, P1.y, 1e-6, 'u1 y');
    near(q2.x, P2.x, 1e-6, 'u2 x'); near(q2.y, P2.y, 1e-6, 'u2 y');
  } finally { b.db.close(); processDies(b.roomId, [u1, u2]); }
});

/* ═══════════════════ 7 刷新失败路径 ═══════════════════ */

test('FND319-7 刷新写 room_players 失败:step 不抛,users.pos 照写,留 lastReconnectRefresh 痕迹', () => {
  const path = freshDbPath();
  const u = 'p319_g';
  const raw = openDb(path);
  let broken = false;
  const faulty = new Proxy(raw, {
    get(target, key): unknown {
      const v: unknown = Reflect.get(target, key, target);
      if (typeof v !== 'function') return v;
      const fn = v as (...x: unknown[]) => unknown;
      if (key !== 'update') return fn.bind(target);
      return (...a: unknown[]): unknown => {
        if (broken && a[0] === 'room_players') throw new Error('模拟重连快照写失败');
        return fn.apply(target, a);
      };
    },
  }) as unknown as DbLike;
  const a = boot(raw, faulty);
  a.join(u);
  a.sim.setPlayerPos(u, P1.x, P1.y);
  a.rt.step(null);
  broken = true;
  a.clock.advance(11_000);
  let threw = false;
  try { a.rt.step(null); } catch { threw = true; }
  eq(threw, false, '★ 刷新失败不掀掉整帧');
  const row = raw.get('users', { id: u });
  near(Number(row?.pos_x), P1.x, 1e-6, '★ users.pos 那条轨不被拖垮');
  const mark = refreshOf(a.rt);
  ok(mark !== null && mark.failed >= 1 && mark.error !== null, '★ lastReconnectRefresh 留痕(failed ≥ 1 且有 error)');
  raw.close();
  processDies(a.roomId, [u]);
});

/* ═══════════════════ 8 落位精确 ═══════════════════ */

test('FND319-8 读回落位与存档坐标逐位相等(落位不是沿直线滑行的近似;远位置也不被半路挡)', () => {
  const path = freshDbPath();
  const u = 'p319_h';
  /* 出生点往东 24 格的可站立点:直线上若有树 / 水,滑行读回会停在半路;落位读回不受影响。 */
  let far: { x: number; y: number } | null = null;
  for (let d = 30; d >= 12 && far === null; d -= 1) {
    for (const dy of [0, 1, -1, 2, -2, 3, -3]) {
      try { far = standable(d, dy); break; } catch { /* 换下一个 */ }
    }
  }
  ok(far !== null, '夹具:找得到远处可站立点');
  const a = boot(openDb(path));
  a.join(u);
  a.walkTo(u, far!);
  a.db.close();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    const q = b.pos(u)!;
    near(q.x, far!.x, 1e-9, '远位置 x 逐位相等');
    near(q.y, far!.y, 1e-9, '远位置 y 逐位相等');
  } finally { b.db.close(); processDies(b.roomId, [u]); }
});

/* ═══════════════════ 9 / 10 终存落人 · 各编各的(视距外才分得出) ═══════════════════ */

test('FND319-9 ★ 只 close() 的终存也落玩家快照轨:users.pos 是走到的位置(不靠 10 秒周期轨)', () => {
  const path = freshDbPath();
  const u = 'p319_i';
  const a = boot(openDb(path));
  a.join(u);
  a.walkTo(u, P1, { periodic: false });
  eq(a.rt.playerSnapshotCount, 0, '前置:周期轨还没到点');
  const before = a.db.get('users', { id: u });
  ok(Math.abs(Number(before?.pos_x) - P1.x) > 1, `前置:close 之前 users.pos_x 还不是 P1(实得 ${String(before?.pos_x)})`);
  a.rt.close();
  const after = a.db.get('users', { id: u });
  near(Number(after?.pos_x), P1.x, 1e-6, '★ close 终存之后 users.pos_x = 走到的位置');
  near(Number(after?.pos_y), P1.y, 1e-6, 'users.pos_y');
  ok(a.rt.playerSnapshotCount >= 1, '终存走的是玩家快照轨');
  a.db.close();
  processDies(a.roomId, [u]);
});

/* 视距之外的可站立点:两名玩家各在一端,谁也不在对方的 `snapshotFor` 里,才分得出「各编各的」与「共用一份」。 */
function farFrom(p: { x: number; y: number }, minDist: number): { x: number; y: number } {
  for (const dx of [-44, -46, -48, -42, 44, 46, 48, 42, -50, 50]) {
    for (const dy of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      let q: { x: number; y: number };
      try { q = standable(dx, dy); } catch { continue; }
      if (Math.hypot(q.x - p.x, q.y - p.y) > minDist) return q;
    }
  }
  throw new Error('找不到视距之外的可站立夹具点');
}

test('FND319-10 ★ 相距超过视距的两人:各自的重连快照里是各自的位置(整房共用一份 blob 会让乙的那一行里没有乙)', () => {
  const path = freshDbPath();
  const [u1, u2] = ['p319_j1', 'p319_j2'] as const;
  const FAR = farFrom(P1, 40);
  const a = boot(openDb(path));
  a.join(u1);
  a.join(u2);
  a.sim.setPlayerPos(u1, P1.x, P1.y);
  a.sim.setPlayerPos(u2, FAR.x, FAR.y);
  a.rt.step(null);
  a.clock.advance(11_000);
  a.rt.step(null);
  const selfIn = (uid: string, owner: string): { x: number; y: number } | undefined => {
    const blob = repo.loadReconnectSnapshot(a.db, a.roomId, owner);
    ok(blob !== undefined, `${owner} 的重连快照在库里`);
    const up = decodePacket(blob!).upserts.find((e) => e.kind === EntityKind.PLAYER && e.id === uid);
    return up === undefined ? undefined : { x: (up.fields as { x: number }).x, y: (up.fields as { y: number }).y };
  };
  const s1 = selfIn(u1, u1);
  const s2 = selfIn(u2, u2);
  ok(s1 !== undefined, '甲的那一行里有甲');
  ok(s2 !== undefined, '★ 乙的那一行里有乙(共用甲的那份就没有乙:乙在甲的视距之外)');
  near(s1?.x ?? NaN, P1.x, 1e-3, '甲的位置');
  near(s2?.x ?? NaN, FAR.x, 1e-3, '★ 乙的位置');
  near(s2?.y ?? NaN, FAR.y, 1e-3, '乙的位置 y');
  eq(selfIn(u2, u1), undefined, '甲那一行按视距裁剪:看不见视距外的乙(夹具有效性)');
  a.db.close();
  processDies(a.roomId, [u1, u2]);
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-319');

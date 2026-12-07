/**
 * WS-FND-403 · L7「章末 Boss 见证」只记账:房间导出、两条落库轨、重启读回、读失败取并集、旧档(V7 / L7)。
 *
 * 沿 `$m`(WS-FND-318)的先例,真 sqlite 临时库 + 真 `assemble`(夹具照 318 的 `boot` / `faultyDb`):
 *   1 导出:有见证的人快照带 `witness`(升序);没见证的人快照里**没有**这个键,也没有 `mergeStoredWitness`
 *   2 30 秒轨(`saveWorldNow`)落 `$qp`,`$v` 仍是 1
 *   3 短周期轨(`saveLedgerTrackNow`)同样落 `$qp`(它与 30 秒轨共用 `exportPlayerLedgers`,新键自动进两条轨)
 *   4 非空账判据:背包清空、没差事、没主线、只剩见证的玩家照样落盘;没见证的同款玩家仍不导出
 *   5 重启读回:同库重新装配、同 id 入场 ⇒ 见证回来,`lastWitnessRestore.restored` = 条数
 *   6 旧档(没有 `$qp`)读起来与改前相同,存回去也不凭空多出 `$qp`
 *   7 读库失败:不抛;第一次存档(两条轨)不抹库里的 `$qp`;读失败局里新记的见证与库里的取并集;重试读回成功后补回
 *   8 库里 `$qp` 形状不对 / 夹着名册外 id:不抛,只收认得的,背包 / `$q` / `$m` 不连坐,诊断标记如实
 *
 * 基线(没有 `$qp`)上这些判据落在「断言红」:`recordStoryWitness` 等导出不存在 / 落盘串里没有 `$qp`。
 *
 * 运行:`node tests/WS-FND-403-story-witness-room-persist.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS,见 lane_verify.sh)
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike, PlayerLedgerSnapshot } from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import * as talk from '../server/src/net/actions/npc_talk.ts';

const T0 = 1_700_000_000_000;
const JELLY = 'boss_jelly_king';
const FOX = 'boss_fox_kitsune';
const QUEST = 'quest_feed_furnace';

const TMP_ROOT = mkdtempSync('/tmp/d7i_403_');
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type SnapW = PlayerLedgerSnapshot & { witness?: readonly string[]; mergeStoredWitness?: ReadonlySet<string> };
interface WitnessMark { userId: string; restored: number; invalid: boolean; error: string | null }
const markOf = (rt: Rt): WitnessMark | null =>
  (rt as unknown as { lastWitnessRestore?: WitnessMark | null }).lastWitnessRestore ?? null;
const exportOf = (rt: Rt): Map<string, SnapW> => rt.exportPlayerLedgers() as Map<string, SnapW>;

/** 新 API 经命名空间取,基线上不会在链接期炸,而是落到「断言红」。 */
const T = talk as unknown as {
  recordStoryWitness(roomId: string, actorId: string, bossId: string): boolean;
  storyWitnessOf(roomId: string, actorId: string): string[];
};
const need = (): void => {
  ok(typeof T.recordStoryWitness === 'function' && typeof T.storyWitnessOf === 'function', '前提:npc_talk 导出 recordStoryWitness / storyWitnessOf');
};

function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string, inventoryJson?: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
  if (inventoryJson !== undefined) db.update('users', { id }, { inventory_json: inventoryJson });
}
const rowOf = (db: DbLike, uid: string): string => String(db.get('users', { id: uid })?.inventory_json ?? '(无行)');
const parsedRow = (db: DbLike, uid: string): Record<string, unknown> => JSON.parse(rowOf(db, uid)) as Record<string, unknown>;

interface Rig {
  readonly rt: Rt;
  readonly db: SqliteDb;
  readonly roomId: string;
  join(uid: string): void;
  emptyBag(uid: string): void;
  shutdown(leavers: readonly string[]): void;
}
function boot(db: SqliteDb, dbForRoom?: DbLike): Rig {
  const a = assemble({ overworld: true, mobs: false, db: dbForRoom ?? db, clock: fixedClock(T0) });
  const rt = a.runtime;
  return {
    rt, db, roomId: rt.state.roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
      rt.step(null);
    },
    emptyBag(uid): void {
      const items = rt.inventoryOf(uid)?.items ?? {};
      for (const [k, v] of Object.entries(items)) {
        const r = rt.applyInventory(uid, { ops: [{ itemId: Number(k), delta: -(v as number) }] });
        if (!r.allowed) throw new Error(`扣料被拒 ${k}×${String(v)}`);
      }
    },
    shutdown(leavers): void {
      for (const u of leavers) rt.leave(u);
      rt.close();
      db.close();
    },
  };
}
/** 「进程被杀」之后进程内账不复存在:夹具里用 `forgetNpcTalk` 模拟(它一并清见证账,401-3 钉着)。 */
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) talk.forgetNpcTalk(roomId, u); };

interface Fault { readonly ids: Set<string>; frames: string[] }
/** 只让 `restorePlayerQuests` 里读 `users` 行时抛错;写口与其它读口照常(与 304 / 318 同写法)。 */
function faultyDb(db: SqliteDb, fault: Fault): DbLike {
  return new Proxy(db, {
    get(target, key): unknown {
      const v: unknown = Reflect.get(target, key, target);
      if (typeof v !== 'function') return v;
      const fn = v as (...x: unknown[]) => unknown;
      if (key !== 'get') return fn.bind(target);
      return (...a: unknown[]): unknown => {
        const k = a[1] as { id?: string } | undefined;
        if (a[0] === 'users' && k?.id !== undefined && fault.ids.has(k.id)) {
          const stack = new Error().stack ?? '';
          if (fault.frames.some((f) => stack.includes(f))) throw new Error('模拟见证账读库失败');
        }
        return fn.apply(target, a);
      };
    },
  }) as unknown as DbLike;
}

test('FND403-1 导出:有见证的人快照带 witness(升序);没见证的人快照里没有这个键', () => {
  need();
  const path = freshDbPath();
  const a = 'w403_a1';
  const b = 'w403_a2';
  const db = openDb(path);
  seedUser(db, a);
  seedUser(db, b);
  const r = boot(db);
  try {
    r.join(a);
    r.join(b);
    T.recordStoryWitness(r.roomId, a, JELLY);
    T.recordStoryWitness(r.roomId, a, FOX);
    const out = exportOf(r.rt);
    eq(out.get(a)?.witness, [FOX, JELLY], '有见证 ⇒ 带 witness,升序');
    ok(out.has(b), '前提:没见证的人(带起始背包)也在导出里');
    ok(!('witness' in (out.get(b) as object)), '★ 没见证 ⇒ 快照里没有 witness 键(落盘字节与改前相同的依据)');
    ok(!('mergeStoredWitness' in (out.get(a) as object)), '读成功的玩家不带并入标记');
  } finally { r.shutdown([a, b]); processDies(r.roomId, [a, b]); }
});

test('FND403-2 30 秒轨(saveWorldNow)落 `$qp`,`$v` 仍是 1,其余键不动', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_b';
  const db = openDb(path);
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    eq(r.rt.saveWorldNow('manual'), true, '前置:没见证时存档成功');
    const base = rowOf(db, u);
    ok(!base.includes('$qp'), '★ 没见证 ⇒ 落盘串里没有 `$qp`');
    T.recordStoryWitness(r.roomId, u, JELLY);
    eq(r.rt.saveWorldNow('manual'), true, '有见证后再存');
    const row = parsedRow(db, u);
    eq(row['$qp'], [JELLY], '`$qp` = 见证集');
    eq(row['$v'], 1, '★ 不升 `$v`');
    eq(rowOf(db, u), base.replace(/\}$/, `,"$qp":["${JELLY}"]}`), '★ 与没见证时的串相比只多末尾的 `,"$qp":[…]`');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND403-3 短周期轨(saveLedgerTrackNow)同样落 `$qp`', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_c';
  const db = openDb(path);
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    eq(r.rt.saveLedgerTrackNow('manual'), true, '前置:短周期轨可用且写成功');
    ok(!rowOf(db, u).includes('$qp'), '没见证 ⇒ 短周期轨也不写 `$qp`');
    T.recordStoryWitness(r.roomId, u, FOX);
    db.update('users', { id: u }, { inventory_json: '{"$v":1,"$total":0}' });
    eq(r.rt.saveLedgerTrackNow('manual'), true, '短周期轨写成功');
    eq(parsedRow(db, u)['$qp'], [FOX], '★ 短周期轨的快照也带见证(两条轨共用 exportPlayerLedgers)');
    eq(parsedRow(db, u)['$v'], 1, '不升 `$v`');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND403-4 非空账判据:只剩见证的空背包玩家照样落盘;没见证的同款玩家仍不导出', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_d';
  const db = openDb(path);
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    r.emptyBag(u);
    ok(!exportOf(r.rt).has(u), '前提 / 对照:空背包、没差事、没主线、没见证 ⇒ 不导出(旧行为)');
    T.recordStoryWitness(r.roomId, u, JELLY);
    const snap = exportOf(r.rt).get(u);
    ok(snap !== undefined, '★ 只剩见证 ⇒ 导出');
    eq(snap?.witness, [JELLY], '导出的就是这条见证');
    eq(r.rt.saveWorldNow('manual'), true, '存档成功');
    eq(rowOf(db, u), `{"$v":1,"$total":0,"$qp":["${JELLY}"]}`, '★ 落盘串 = 空背包 + `$qp`');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND403-5 重启读回:同库重新装配、同 id 入场 ⇒ 见证回来', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_e';
  const a = boot((() => { const d = openDb(path); seedUser(d, u); return d; })());
  a.join(u);
  T.recordStoryWitness(a.roomId, u, JELLY);
  T.recordStoryWitness(a.roomId, u, FOX);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  const before = rowOf(a.db, u);
  ok(before.includes(`"$qp":["${FOX}","${JELLY}"]`), '前置:进程 A 落盘串里有 `$qp`');
  a.shutdown([u]);
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    eq(T.storyWitnessOf(b.roomId, u), [], '前提:新进程里还没入场,进程内账是空的');
    b.join(u);
    eq(T.storyWitnessOf(b.roomId, u), [FOX, JELLY], '★ 入场读回见证');
    eq(markOf(b.rt)?.restored, 2, '`lastWitnessRestore.restored` = 2');
    eq(markOf(b.rt)?.invalid, false, '形状合法不标坏');
    eq(markOf(b.rt)?.error, null, '没有读库错误');
    eq(b.rt.saveWorldNow('manual'), true, '读回后再存');
    eq(rowOf(b.db, u), before, '★ 读回后再存,整行逐字节不变(见证不丢、不重复)');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND403-6 旧档(没有 `$qp`)读起来与改前相同,存回去也不凭空多出 `$qp`', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_f';
  const db = openDb(path);
  seedUser(db, u, `{"$v":1,"$total":0,"$q":{"${QUEST}":2},"$m":3}`);
  const r = boot(db);
  try {
    r.join(u);
    eq(T.storyWitnessOf(r.roomId, u), [], '旧档:没有见证');
    eq(markOf(r.rt)?.restored, 0, '旧档:restored = 0');
    eq(markOf(r.rt)?.invalid, false, '旧档:不标坏');
    eq(markOf(r.rt)?.error, null, '旧档:没有读库错误');
    eq(r.rt.mainlineOf(u)?.step, 4, '旧档:`$m` 照读(已完成 3 步 ⇒ 第 4 步)');
    eq(r.rt.saveWorldNow('manual'), true, '存回去');
    ok(!rowOf(db, u).includes('$qp'), '★ 存回去不凭空多出 `$qp`');
    eq(parsedRow(db, u)['$q'], { [QUEST]: 2 }, '`$q` 不丢');
    eq(parsedRow(db, u)['$m'], 3, '`$m` 不丢');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

/** 进程 A 存下带 `$qp` 的行,杀掉,返回那一行。 */
function seedWitnessRow(path: string, u: string): string {
  const a = boot((() => { const d = openDb(path); seedUser(d, u); return d; })());
  a.join(u);
  T.recordStoryWitness(a.roomId, u, JELLY);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  const before = rowOf(a.db, u);
  ok(before.includes(`"$qp":["${JELLY}"]`), '前置:进程 A 落盘串里有 `$qp`');
  a.shutdown([u]);
  processDies(a.roomId, [u]);
  return before;
}

test('FND403-7a ★★ 读库失败:不抛;第一次存档(30 秒轨)不抹库里的 `$qp`', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_g';
  const before = seedWitnessRow(path, u);
  const db = openDb(path);
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const b = boot(db, faultyDb(db, fault));
  try {
    b.join(u);
    eq(T.storyWitnessOf(b.roomId, u), [], '读失败 ⇒ 进程内没有见证(不编造)');
    ok(markOf(b.rt)?.error !== null && markOf(b.rt)?.error !== undefined, '★ lastWitnessRestore.error 留痕');
    fault.ids.clear();
    b.rt.step(null);
    eq(b.rt.saveWorldNow('manual'), true, '故障解除后第一次存档成功');
    eq(rowOf(db, u), before, '★ 库里整行逐字节不变(`$qp` 没被进程内的空账抹掉)');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND403-7b ★★ 读库失败:短周期轨的第一次存档同样不抹 `$qp`', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_h';
  const before = seedWitnessRow(path, u);
  const db = openDb(path);
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const b = boot(db, faultyDb(db, fault));
  try {
    b.join(u);
    fault.ids.clear();
    b.rt.step(null);
    eq(b.rt.saveLedgerTrackNow('manual'), true, '短周期轨写成功');
    eq(rowOf(db, u), before, '★ 短周期轨也带并入标记:库里整行逐字节不变');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND403-7c ★★ 读库失败局里新记的见证与库里的取并集;重试读回成功后补回进程内', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_i';
  seedWitnessRow(path, u);
  const db = openDb(path);
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const b = boot(db, faultyDb(db, fault));
  try {
    b.join(u);
    T.recordStoryWitness(b.roomId, u, FOX);
    fault.ids.clear();
    b.rt.step(null);
    eq(b.rt.saveWorldNow('manual'), true, '存档成功');
    eq(parsedRow(db, u)['$qp'], [FOX, JELLY], '★ 库里的 JELLY 与这一局新记的 FOX 取并集');
    b.rt.restorePlayerQuests(u);
    eq(T.storyWitnessOf(b.roomId, u), [FOX, JELLY], '★ 重试读回成功后补回 JELLY');
    eq(markOf(b.rt)?.error, null, '重试后 error 清空');
    eq(b.rt.saveWorldNow('manual'), true, '补回后再存');
    eq(parsedRow(db, u)['$qp'], [FOX, JELLY], '并入标记清掉后仍是并集(不丢不重)');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND403-8 库里 `$qp` 形状不对 / 夹着名册外 id:不抛,只收认得的,背包与 `$q` `$m` 不连坐', () => {
  need();
  const path = freshDbPath();
  const bad = 'w403_j';
  const mixed = 'w403_k';
  const db = openDb(path);
  const base = `"$v":1,"$total":0,"$q":{"${QUEST}":1},"$m":2`;
  seedUser(db, bad, `{${base},"$qp":"boss_jelly_king"}`);
  seedUser(db, mixed, `{${base},"$qp":["${FOX}","boss_ghost","constructor",7,null,"${JELLY}"]}`);
  const r = boot(db);
  try {
    r.join(bad);
    eq(T.storyWitnessOf(r.roomId, bad), [], '形状不对 ⇒ 当「没有」');
    eq(markOf(r.rt)?.userId, bad, '读数记的是这位玩家');
    eq(markOf(r.rt)?.invalid, true, '★ 如实标坏');
    eq(r.rt.mainlineOf(bad)?.step, 3, '`$m` 不连坐(已完成 2 步 ⇒ 第 3 步)');
    r.join(mixed);
    eq(T.storyWitnessOf(r.roomId, mixed), [FOX, JELLY], '★ 名册外 id / 原型链键 / 非字符串被丢,认得的收下');
    eq(markOf(r.rt)?.invalid, false, '是数组就不标坏');
    eq(markOf(r.rt)?.restored, 2, 'restored = 真收下的条数');
    eq(r.rt.saveWorldNow('manual'), true, '存档成功');
    eq(parsedRow(db, mixed)['$qp'], [FOX, JELLY], '存回去的只有认得的(垃圾不会反复重存)');
    eq(parsedRow(db, mixed)['$q'], { [QUEST]: 1 }, '`$q` 不丢');
  } finally { r.shutdown([bad, mixed]); processDies(r.roomId, [bad, mixed]); }
});

test('FND403-9 离房:空背包、只见证过 Boss 的人走之前就被存进库(leave 先落盘、再摘席位),走后下一轮存档不抹也不重写', () => {
  need();
  const path = freshDbPath();
  const u = 'w403_f';
  const other = 'w403_g';
  const db = openDb(path);
  seedUser(db, u);
  seedUser(db, other);
  const r = boot(db);
  try {
    r.join(u);
    r.join(other);
    r.emptyBag(u);
    T.recordStoryWitness(r.roomId, u, JELLY);
    ok(exportOf(r.rt).has(u), '前提:离房前他在导出里(只剩见证)');
    ok(r.rt.leave(u), '前提:离房成功');
    eq(rowOf(db, u), `{"$v":1,"$total":0,"$qp":["${JELLY}"]}`, '★ 离房即存:没有任何别的存档动作,库里已有他的见证');
    const afterLeave = rowOf(db, u);
    eq(r.rt.saveWorldNow('manual'), true, '他走后再存一次');
    eq(rowOf(db, u), afterLeave, '★ 他已不在导出集合里,这一轮既不抹也不重写他的行(字节不变)');
    eq(T.storyWitnessOf(r.roomId, u), [JELLY], '进程内见证账仍在(没有人清它),重新入场时并集读回不会丢');
  } finally { r.shutdown([other]); processDies(r.roomId, [u, other]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-403');

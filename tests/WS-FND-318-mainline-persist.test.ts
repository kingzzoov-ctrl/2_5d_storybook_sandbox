/**
 * WS-FND-318 · G30:主线进度落库——服务端重启后,同一身份入场读到的仍是重启前的步数与进度(V7)。
 *
 * ## 修前的真缺陷(基底 `7986520` 读码 + 探针)
 * 主线账本 `attachMainline` 是闭包里的进程内 `Map`(`quests/mainline_wiring.ts`),`users.inventory_json` 里没有它的键:
 * ```text
 *   进程 A  玩家推到第 4 步 → 存档 → 关服
 *   进程 B  同库重新装配、同 id 入场 ⇒ `mainlineOf` = 第 1 步(进度回退,G36 的「那一行直接变回第 1 步」)
 * ```
 *
 * ## 修法(沿 `$q` 的模式:同一行同一条 UPDATE,不新开表、不升 `$v`)
 * ```text
 *   落盘  `exportPlayerLedgers` 带上「已完成步数」,`serializePlayerLedger` 在 `completed > 0` 时写 `$m`(整数 1..6)
 *   读回  入场 `restorePlayerQuests` 同一次 `loadPlayerLedger` 之后回填进账本(取大,不压低在途进度)
 *   读失败 沿 `questUnread` 标记:存档时带标记的玩家把库里现有 `$m` 取大并入,不拿进程内的 0 抹掉
 *   坏键  `$m` 不是 1..6 的整数 ⇒ 当「没有」+ `lastMainlineRestore.invalid`,背包账 / `$q` 照常读
 * ```
 *
 * ## 守的是
 *   1  a)  重启读回:第 4 步、progress 0.5,`lastMainlineRestore.restored` = 3
 *   2  a)  「被杀」形态(存档后不 leave / 不 close,只丢连接)同样读回
 *   3      落盘串里 `$m` = 已完成步数(3),`$v` 仍是 1
 *   4      空背包只剩主线进度的玩家:`$m` 仍落盘(非空账判据把主线算进去)
 *   5  f)  `$m` 损坏(非整数 / 越界 / 非数字 / 数组 / null / 对象):不抛、第 1 步、可观测标记、背包与 `$q` 不丢
 *   6  f)  整行 JSON 坏:不抛、第 1 步
 *   7  f)  读库失败:不抛、第 1 步、`lastMainlineRestore.error` 留痕;之后第一次存档不抹库里的 `$m`;重试读回成功后补回
 *   8      读回取大:库里更大 ⇒ 抬;库里更小 ⇒ 不压低在途进度
 *   9      六步全通(`$m` = 6)读回为 done
 *  10      没推进过的玩家:落盘串里没有 `$m`
 *
 * 运行:`tsx tests/WS-FND-318-mainline-persist.test.ts`
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk } from '../server/src/net/actions/npc_talk.ts';
import { MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';
import { MAINLINE_STEP_COUNT } from '../server/src/quests/mainline.ts';

const T0 = 1_700_000_000_000;
const ALCH_QUEST = 'quest_feed_furnace';

const TMP_ROOT = mkdtempSync('/tmp/g35_318_');
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type SqliteDb = ReturnType<typeof openNodeSqlite>;
interface MainlineViewLike { step: number; stepId: string; done: boolean; progress: number }
interface SimLike {
  bus: { emit(kind: string, payload: Record<string, number | string | boolean>, source?: string): void };
  advance(n: number): number;
  /** 世界侧回填口(`mainline_wiring.restore` 的转发):返回回填后的已完成步数;没挂账本时为 null。 */
  restoreMainline(userId: string, completed: number): number | null;
}
interface RestoreMark { userId: string; restored: number; invalid: boolean; error: string | null }
const markOf = (rt: Rt): RestoreMark | null =>
  (rt as unknown as { lastMainlineRestore?: RestoreMark | null }).lastMainlineRestore ?? null;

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
  readonly sim: SimLike;
  readonly db: SqliteDb;
  readonly roomId: string;
  join(uid: string): void;
  /** 经总线喂主线事件:最多 3 步(采集 → 合成 → 放置),与 WS-FND-310 同一条事件口径。 */
  feed(uid: string, steps: number): void;
  view(uid: string): MainlineViewLike | null;
  emptyBag(uid: string): void;
  /** 关服:给定玩家先 leave(自带一次存档),再 close,再关库。 */
  shutdown(leavers: readonly string[]): void;
  /** 「进程被杀」:只丢库连接,不 leave / 不 close(最后一次存档之后的变化不落盘)。 */
  kill(): void;
}

function boot(db: SqliteDb, dbForRoom?: DbLike): Rig {
  const a = assemble({ overworld: true, mobs: false, db: dbForRoom ?? db, clock: fixedClock(T0) });
  const rt = a.runtime;
  const sim = a.host as unknown as SimLike;
  return {
    rt, sim, db, roomId: rt.state.roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
      /* 第一帧:房间把世界总线订阅接上(订阅必须早于第一次 advance)。 */
      rt.step(null);
    },
    feed(uid, steps): void {
      const evs: [string, Record<string, number>][] = [
        [MAINLINE_BUS_KIND.gather, { itemId: 101, count: 1 }],
        [MAINLINE_BUS_KIND.craft, { itemId: 201 }],
        [MAINLINE_BUS_KIND.place, { objId: 101 }],
      ];
      for (const [kind, payload] of evs.slice(0, steps)) {
        sim.bus.emit(kind, { userId: uid, ...payload }, 'g318');
        sim.advance(1);
      }
    },
    view: (uid) => rt.mainlineOf(uid) as MainlineViewLike | null,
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
    kill(): void { db.close(); },
  };
}
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };

const STEP4 = { step: 4, stepId: 'travel', done: false, progress: 0.5 };
const STEP1 = { step: 1, stepId: 'gather', done: false, progress: 0 };

/* ═══════════════════ 1 / 3 重启读回 + 落盘串 ═══════════════════ */

test('FND318-1 ★★ 重启读回:第 4 步、progress 0.5(修前:第 1 步)', () => {
  const path = freshDbPath();
  const u = 'm318_a';
  const a = boot(openDb(path));
  a.join(u);
  a.feed(u, 3);
  eq(a.view(u), STEP4, '前置:进程 A 里已推到第 4 步');
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  a.shutdown([u]);
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    eq(b.view(u), STEP4, '★ 重启后同一身份入场:仍是第 4 步(修前回到第 1 步)');
    eq(markOf(b.rt)?.restored, 3, '读回标记:回填了 3 步');
    eq(markOf(b.rt)?.error, null, '读回标记:无错误');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND318-2 ★★ 「被杀」形态:存档后不 leave / 不 close,只丢连接,重启仍读回', () => {
  const path = freshDbPath();
  const u = 'm318_b';
  const a = boot(openDb(path));
  a.join(u);
  a.feed(u, 3);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  a.kill();
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    eq(b.view(u), STEP4, '★ 被杀重启后仍是第 4 步');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND318-3 落盘串:`$m` = 已完成步数(3),`$v` 仍是 1,背包账键不受影响', () => {
  const path = freshDbPath();
  const u = 'm318_c';
  const a = boot(openDb(path));
  a.join(u);
  a.feed(u, 3);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  const row = parsedRow(a.db, u);
  a.shutdown([u]);
  processDies(a.roomId, [u]);
  eq(row['$m'], 3, '★ `$m` = 已完成步数');
  eq(row['$v'], 1, '`$v` 不升版本(旧代码读不懂版本会把整个背包读成「没有账」)');
  ok(typeof row['$total'] === 'number' && (row['$total'] as number) > 0, '`$total` 仍在(起始背包照落)');
});

test('FND318-4 ★ 空背包只剩主线进度的玩家:`$m` 仍落盘(非空账判据把主线算进去)', () => {
  const path = freshDbPath();
  const u = 'm318_d';
  const a = boot(openDb(path));
  a.join(u);
  a.feed(u, 1);
  a.emptyBag(u);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  const row = parsedRow(a.db, u);
  a.shutdown([]);
  processDies(a.roomId, [u]);
  eq(row['$m'], 1, '★ 背包清空后 `$m` 仍落盘(修前:空账不导出 ⇒ 进度只在内存)');
  eq(row['$total'], 0, '总量账 0');
});

/* ═══════════════════ 5 / 6 / 7 读失败路径 ═══════════════════ */

const BAD_M: readonly [string, string][] = [
  ['字符串', '"x"'], ['越界 99', '99'], ['负数', '-1'], ['小数', '2.5'], ['数组', '[3]'], ['null', 'null'], ['对象', '{}'],
];

test('FND318-5 ★ `$m` 损坏:不抛、第 1 步、有可观测标记、背包与 `$q` 照常(不吞其它账本)', () => {
  for (const [label, bad] of BAD_M) {
    const path = freshDbPath();
    const u = 'm318_e';
    const db = openDb(path);
    seedUser(db, u, `{"$v":1,"$total":7,"101":7,"$q":{"${ALCH_QUEST}":2},"$m":${bad}}`);
    const r = boot(db);
    try {
      r.join(u);
      eq(r.view(u), STEP1, `${label}:第 1 步`);
      eq(markOf(r.rt)?.restored, 0, `${label}:没回填`);
      eq(markOf(r.rt)?.invalid, true, `${label}:★ 有可观测标记(invalid)`);
      eq(markOf(r.rt)?.error, null, `${label}:不是读库失败`);
      eq((r.rt.inventoryOf(u)?.items as Record<string, number>)['101'], 7, `${label}:背包账照读`);
      eq(r.rt.saveWorldNow('manual'), true, `${label}:再存档成功`);
      const after = parsedRow(db, u);
      eq(after['$q'], { [ALCH_QUEST]: 2 }, `${label}:$q 不丢`);
      eq(after['$m'], undefined, `${label}:重存后坏键不上盘`);
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
});

test('FND318-6 整行 JSON 坏:入场不抛、第 1 步', () => {
  const path = freshDbPath();
  const u = 'm318_f';
  const db = openDb(path);
  seedUser(db, u, '{not json');
  const r = boot(db);
  try {
    r.join(u);
    eq(r.view(u), STEP1, '第 1 步');
    eq(markOf(r.rt)?.restored, 0, '没回填');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

interface Fault { readonly ids: Set<string>; frames: string[] }
/** 只让差事账读口(`restorePlayerQuests`,主线与它同一次读)读 `users` 行时抛错;写口与背包账读口照常(与 304 同写法)。 */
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
          if (fault.frames.some((f) => stack.includes(f))) throw new Error('模拟主线账读库失败');
        }
        return fn.apply(target, a);
      };
    },
  }) as unknown as DbLike;
}

test('FND318-7 ★★ 读库失败:不抛、第 1 步、error 留痕;第一次存档不抹库里的 `$m`;重试读回成功后补回', () => {
  const path = freshDbPath();
  const u = 'm318_g';
  const a = boot(openDb(path));
  a.join(u);
  a.feed(u, 3);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  const before = rowOf(a.db, u);
  ok(before.includes('"$m":3'), '前置:进程 A 落盘串里有 `$m`:3(修前没有)');
  a.shutdown([u]);
  processDies(a.roomId, [u]);

  const db = openDb(path);
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const b = boot(db, faultyDb(db, fault));
  try {
    b.join(u);
    eq(b.view(u), STEP1, '读失败 ⇒ 进程内第 1 步(不编造)');
    ok(markOf(b.rt)?.error !== null && markOf(b.rt)?.error !== undefined, '★ lastMainlineRestore.error 留痕');
    fault.ids.clear();
    b.rt.step(null);
    eq(b.rt.saveWorldNow('manual'), true, '故障解除后第一次存档成功');
    eq(rowOf(db, u), before, '★ 库里整行逐字节不变(`$m` 没被进程内的 0 抹掉)');
    b.rt.restorePlayerQuests(u);
    eq(b.view(u), STEP4, '★ 重试读回成功后补回第 4 步');
    eq(markOf(b.rt)?.error, null, '重试后 error 清空');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

/* ═══════════════════ 8 / 9 / 10 取大 · 全通 · 无进度 ═══════════════════ */

test('FND318-8 读回取大:库里更大 ⇒ 抬;库里更小 ⇒ 不压低在途进度', () => {
  const path = freshDbPath();
  const u = 'm318_h';
  const db = openDb(path);
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    r.feed(u, 1);
    eq(r.view(u)?.step, 2, '前置:在途进度 1 步');
    db.update('users', { id: u }, { inventory_json: '{"$v":1,"$total":0,"$m":3}' });
    r.rt.restorePlayerQuests(u);
    eq(r.view(u), STEP4, '库里 3 > 在途 1 ⇒ 抬到第 4 步');
    db.update('users', { id: u }, { inventory_json: '{"$v":1,"$total":0,"$m":1}' });
    r.rt.restorePlayerQuests(u);
    eq(r.view(u), STEP4, '★ 库里 1 < 在途 3 ⇒ 不压低');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND318-9 六步全通(`$m` = 6)读回为 done,步号停在 6', () => {
  const path = freshDbPath();
  const u = 'm318_i';
  const db = openDb(path);
  seedUser(db, u, '{"$v":1,"$total":0,"$m":6}');
  const r = boot(db);
  try {
    r.join(u);
    eq(r.view(u), { step: 6, stepId: 'boss', done: true, progress: 1 }, 'done');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND318-10 没推进过的玩家:落盘串里没有 `$m`(与改前逐字节同形)', () => {
  const path = freshDbPath();
  const u = 'm318_j';
  const a = boot(openDb(path));
  a.join(u);
  eq(a.rt.saveWorldNow('manual'), true, '前置:存档成功');
  const row = parsedRow(a.db, u);
  a.shutdown([u]);
  processDies(a.roomId, [u]);
  ok(!Object.keys(row).includes('$m'), '未推进 ⇒ 不写 `$m`');
});

/* ═══════════════════ 11 / 12 优雅停机形态 · 常量对齐 ═══════════════════ */

test('FND318-11 ★★ 只 `close()`:不 leave、不手动存档,终存也带主线进度,重启读回', () => {
  const path = freshDbPath();
  const u = 'm318_k';
  const a = boot(openDb(path));
  a.join(u);
  a.feed(u, 3);
  eq(a.view(u), STEP4, '前置:进程 A 里已推到第 4 步');
  /* 与 SIGTERM 终存同一形态:没有任何一次 `saveWorldNow('manual')`,也没人 leave,只有 `close()` 里的终存。 */
  a.shutdown([]);
  processDies(a.roomId, [u]);

  const b = boot(openDb(path));
  try {
    b.join(u);
    eq(b.view(u), STEP4, '★ 只靠 close() 的终存:重启后仍是第 4 步');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND318-12 账本层的主线上限与主线步数同一个数(repo 不 import quests,靠本条钉住)', () => {
  eq(repo.PLAYER_LEDGER_MAINLINE_MAX, MAINLINE_STEP_COUNT, '`$m` 合法上限 = 主线总步数');
  eq(repo.PLAYER_LEDGER_MAINLINE_KEY, '$m', '键名');
});

test('FND318-13 ★ 世界侧回填口直接喂值:只抬不压、拒非整数 / 非有限 / 超过总步数(库路径把 `$m` 限在 0..6,这几支只有直接调用才走得到)', () => {
  const path = freshDbPath();
  const u = 'm318_l';
  const db = openDb(path);
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    r.feed(u, 1);
    eq(r.view(u)?.step, 2, '前置:在途进度 1 步');
    eq(r.sim.restoreMainline(u, MAINLINE_STEP_COUNT + 1), 1, '★ 超过总步数 ⇒ 不改,回现有步数');
    eq(r.view(u)?.step, 2, '超限没有把进度写坏');
    eq(r.sim.restoreMainline(u, 2.5), 1, '非整数 ⇒ 不改');
    eq(r.sim.restoreMainline(u, Number.NaN), 1, 'NaN ⇒ 不改');
    eq(r.sim.restoreMainline(u, -1), 1, '负数 ⇒ 不改');
    eq(r.sim.restoreMainline(u, 1), 1, '与现有相等 ⇒ 不改');
    eq(r.sim.restoreMainline(u, 3), 3, '合法且更大 ⇒ 抬到 3');
    eq(r.view(u), STEP4, '抬到第 4 步');
    eq(r.sim.restoreMainline(u, 2), 3, '★ 更小 ⇒ 不压低');
    eq(r.sim.restoreMainline(u, MAINLINE_STEP_COUNT), MAINLINE_STEP_COUNT, '恰好等于总步数 ⇒ 合法(done)');
    eq(r.sim.restoreMainline(u, MAINLINE_STEP_COUNT + 1), MAINLINE_STEP_COUNT, '全通之后再超限仍不改');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-318');

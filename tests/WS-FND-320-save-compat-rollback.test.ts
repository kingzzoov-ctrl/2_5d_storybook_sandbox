/**
 * WS-FND-320 · G30 / G35:存档格式向后兼容与回滚——旧库新代码照读,新库旧代码不炸,回滚的真代价写成判据。
 *
 * ## 为什么要有这一套
 * 318 / 319 给存档加了两样东西:`users.inventory_json` 里的 `$m`(主线进度)与 `room_players.snapshot_blob` 的更勤快的刷新。
 * 任务书要求「存档格式改动必须向后兼容」并「说清回滚后新代码写过的库旧代码能不能读」。本套把这两句话钉成可重复的判据:
 * ```text
 *   旧库 → 新代码   背包 / `$q` / 位置读出与旧读者逐字段相同;没有 `$m` ⇒ 主线第 1 步,读后重存字节不变
 *   新库 → 旧代码   旧读者读新串:不抛、背包与 `$q` 与新读者一致(`$m` 只是被忽略的未知键,`$v` 没升)
 *   回滚的代价      旧写者对新库重存一次 ⇒ `$m` 永久丢失(主线回第 1 步);位置不受影响(blob 格式没改)
 * ```
 * 「旧读者 / 旧写者」不是凭印象写的:下面 `OLD_*` 三个函数是基底 `7986520` 的 `repo.ts` 逐行摘录
 * (`sanitizeQuestCodes` / `serializePlayerLedger` / `parsePlayerLedger`),基底树与本树的 `sanitizeQuestCodes` 已 diff 过一致。
 * 重连快照的旧字节也是真的:`BASE_BLOB_HEX` 是基底树被杀形态下写进 `room_players` 的 87 字节原样。
 *
 * ## 守的是
 *   1  旧库(无 `$m`)的各种形态:新读者与旧读者逐字段相同,`mainline` = 0、不标坏
 *   2  落盘字节:没有主线 ⇒ 与旧写者逐字节相同;有主线 ⇒ 恰好多一个末尾的 `,"$m":N`;不合法的主线码不上盘
 *   3  旧读者读新串:不抛,背包 / 总量 / 漂移 / 版本 / `$q` 与新读者一致
 *   4  回滚代价:旧写者重存新库的行 ⇒ `$m` 被抹掉;新读者读回 0(如实钉住,不是 bug)
 *   5  房间层:旧库入场主线第 1 步、读回标记干净、读后重存整行字节不变
 *   6  `$v` 不认识 ⇒ 新旧读者同样当「没有账」(`$v` 没升的理由)
 *   7  基底写出的真快照字节:新代码入场读得出、落在同一个位置
 *   8  新代码刷新写出的快照:协议字节与字段集合与基底写出的相同(旧代码照原路径读)
 *
 * 运行:`tsx tests/WS-FND-320-save-compat-rollback.test.ts`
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
import { decodePacket, PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { EntityKind } from '../shared/types/wire.ts';

const T0 = 1_700_000_000_000;
const ALCH_QUEST = 'quest_feed_furnace';

const TMP_ROOT = mkdtempSync('/tmp/g35_320_');
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

/* ═══════════════════ 基底 `7986520` 的账本读写(逐行摘录,不改一个字) ═══════════════════ */

const OLD_VERSION = 1;
const OLD_QUEST_MAX = 64;

function oldSanitizeQuestCodes(raw: unknown, limit: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const keys = Object.keys(raw as Record<string, unknown>).sort();
  let n = 0;
  for (const k of keys) {
    if (n >= limit) break;
    const v = (raw as Record<string, unknown>)[k];
    if (k.length === 0 || k.length > 64 || (v !== 1 && v !== 2)) continue;
    out[k] = v;
    n += 1;
  }
  return out;
}

function oldSerialize(counts: ReadonlyMap<number, number>, rawTotal: number, rawQuests?: Record<string, number>): string {
  const entries: [number, number][] = [];
  for (const [rawId, rawQty] of counts) {
    const id = typeof rawId === 'number' ? rawId : Number(rawId);
    const qty = typeof rawQty === 'number' ? rawQty : Number(rawQty);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) continue;
    entries.push([id, Math.trunc(qty)]);
  }
  entries.sort((a, b) => a[0] - b[0]);
  const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.trunc(rawTotal) : 0;
  const obj: Record<string, number | Record<string, number>> = {
    $v: OLD_VERSION,
    $total: total,
  };
  for (const [id, qty] of entries) obj[String(id)] = qty;
  const quests = oldSanitizeQuestCodes(rawQuests, OLD_QUEST_MAX);
  if (Object.keys(quests).length > 0) obj.$q = quests;
  return JSON.stringify(obj);
}

interface OldRead {
  counts: Map<number, number>;
  total: number;
  drift: boolean;
  version: number;
  quests: Record<string, number>;
}
function oldParse(raw: unknown): OldRead | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const obj = parsed as Record<string, unknown>;
  const version = Number(obj.$v);
  if (!Number.isInteger(version) || version !== OLD_VERSION) return undefined;
  const counts = new Map<number, number>();
  let sum = 0;
  for (const [key, value] of Object.entries(obj)) {
    if (key === '$v' || key === '$total') continue;
    const id = Number(key);
    const qty = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) continue;
    counts.set(id, Math.trunc(qty));
    sum += Math.trunc(qty);
  }
  const storedTotal = Number(obj.$total);
  const readable = Number.isInteger(storedTotal) && storedTotal >= 0;
  return {
    counts,
    total: readable ? storedTotal : sum,
    drift: readable ? storedTotal !== sum : false,
    version,
    quests: oldSanitizeQuestCodes(obj.$q, Number.POSITIVE_INFINITY),
  };
}

/** 新旧读者共有的字段投影(排序后可逐位比较;`undefined` ⇒ `null`)。 */
const common = (r: OldRead | undefined): unknown => r === undefined ? null : {
  counts: [...r.counts.entries()].sort((a, b) => a[0] - b[0]),
  total: r.total,
  drift: r.drift,
  version: r.version,
  quests: r.quests,
};

/* ═══════════════════ 夹具 ═══════════════════ */

type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Rt = ReturnType<typeof assemble>['runtime'];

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

interface SimLike {
  setPlayerPos(id: string, x: number, y: number): void;
  playerPosition(id: string): { x: number; y: number; z: number } | null;
  readonly lastPositionRestore: { outcome: string } | null;
}
interface Rig { readonly rt: Rt; readonly sim: SimLike; readonly clock: FixedClock; readonly roomId: string; join(uid: string): void }
function boot(db: SqliteDb): Rig {
  const clock = fixedClock(T0);
  const a = assemble({ overworld: true, mobs: false, db, clock });
  const rt = a.runtime;
  return {
    rt, sim: a.host as unknown as SimLike, clock, roomId: rt.state.roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
      rt.step(null);
    },
  };
}
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };
const mainlineMark = (rt: Rt): { restored: number; invalid: boolean; error: string | null } | null =>
  (rt as unknown as { lastMainlineRestore?: { restored: number; invalid: boolean; error: string | null } | null }).lastMainlineRestore ?? null;

const STEP1 = { step: 1, stepId: 'gather', done: false, progress: 0 };

/* ═══════════════════ 1 旧库:新读者与旧读者逐字段相同 ═══════════════════ */

const LEGACY_ROWS: readonly [string, string][] = [
  ['空背包', '{"$v":1,"$total":0}'],
  ['背包有货', '{"101":7,"$v":1,"$total":7}'],
  ['背包 + 差事', `{"101":2,"205":1,"$v":1,"$total":3,"$q":{"${ALCH_QUEST}":2}}`],
  ['只有差事', `{"$v":1,"$total":0,"$q":{"${ALCH_QUEST}":1}}`],
  ['两账漂了', '{"101":7,"$v":1,"$total":9}'],
  ['缺 $total', '{"$v":1,"101":3}'],
  ['$v 不认识', '{"$v":2,"$total":0,"101":3}'],
  ['坏 JSON', '{"$v":1,'],
  ['空串', ''],
  ['数组', '[1,2]'],
];

test('FND320-1 ★ 旧库(无 `$m`):新读者与旧读者逐字段相同,mainline = 0 且不标坏', () => {
  const db = openDb(freshDbPath());
  try {
    for (const [label, raw] of LEGACY_ROWS) {
      seedUser(db, 'c320_1', raw);
      const now = repo.loadPlayerLedger(db, 'c320_1');
      eq(common(now), common(oldParse(raw)), `${label}:公共字段逐位相同`);
      if (now !== undefined) {
        eq(now.mainline, 0, `${label}:没有 \`$m\` ⇒ 0`);
        eq(now.mainlineInvalid, false, `${label}:★ 没有这个键不算「坏」`);
      }
    }
  } finally { db.close(); }
});

/* ═══════════════════ 2 落盘字节 ═══════════════════ */

interface Snap { counts: readonly [number, number][]; total: number; quests?: Record<string, number> }
const SNAPS: readonly Snap[] = [
  { counts: [], total: 0 },
  { counts: [[101, 7]], total: 7 },
  { counts: [[205, 1], [101, 2], [118, 2]], total: 5, quests: { [ALCH_QUEST]: 2 } },
  { counts: [], total: 0, quests: { [ALCH_QUEST]: 1 } },
  { counts: [[101, 7]], total: 9 },
];
const MAINLINES: readonly (number | undefined)[] = [undefined, 0, 1, 3, 6, 7, -1, 2.5, Number.NaN];
const validMainline = (m: number | undefined): m is number => m !== undefined && Number.isInteger(m) && m > 0 && m <= 6;

test('FND320-2 ★ 落盘字节:没有主线 ⇒ 与旧写者逐字节相同;有主线 ⇒ 只多末尾 `,"$m":N`;非法码不上盘', () => {
  const db = openDb(freshDbPath());
  try {
    seedUser(db, 'c320_2');
    for (const [i, s] of SNAPS.entries()) {
      for (const m of MAINLINES) {
        const snap: repo.PlayerLedgerSnapshot = {
          counts: new Map(s.counts), total: s.total, ...(s.quests === undefined ? {} : { quests: s.quests }),
          ...(m === undefined ? {} : { mainline: m }),
        };
        const r = repo.savePlayerLedgers(db, new Map([['c320_2', snap]]), T0);
        eq(r.saved, 1, `快照 ${i} · 主线 ${String(m)}:写成功`);
        const old = oldSerialize(new Map(s.counts), s.total, s.quests);
        const want = validMainline(m) ? `${old.slice(0, -1)},"$m":${m}}` : old;
        eq(rowOf(db, 'c320_2'), want, `快照 ${i} · 主线 ${String(m)}:逐字节`);
      }
    }
  } finally { db.close(); }
});

/* ═══════════════════ 3 / 4 回滚:旧读者读新串 · 旧写者重存的代价 ═══════════════════ */

function newRow(db: SqliteDb, uid: string, s: Snap, mainline: number): string {
  seedUser(db, uid);
  repo.savePlayerLedgers(db, new Map([[uid, {
    counts: new Map(s.counts), total: s.total, ...(s.quests === undefined ? {} : { quests: s.quests }), mainline,
  }]]), T0);
  return rowOf(db, uid);
}

test('FND320-3 ★ 回滚方向:旧读者读新代码写过的串——不抛,背包 / 总量 / 漂移 / 版本 / `$q` 与新读者一致', () => {
  const db = openDb(freshDbPath());
  try {
    for (const [i, s] of SNAPS.entries()) {
      for (const m of [1, 3, 6]) {
        const row = newRow(db, 'c320_3', s, m);
        ok(row.includes(`"$m":${m}`), `前置:快照 ${i} 的新串带 $m`);
        let old: OldRead | undefined;
        try { old = oldParse(row); } catch (e) { throw new Error(`旧读者抛了:${String(e)}`); }
        ok(old !== undefined, `快照 ${i} · $m=${m}:旧读者读得出(\`$v\` 没升)`);
        eq(common(old), common(repo.loadPlayerLedger(db, 'c320_3')), `快照 ${i} · $m=${m}:公共字段与新读者一致`);
      }
    }
  } finally { db.close(); }
});

test('FND320-4 回滚的真代价(如实钉住):旧写者对新库的行重存一次 ⇒ `$m` 被抹掉,新读者读回 0', () => {
  const db = openDb(freshDbPath());
  try {
    const s = SNAPS[2]!;
    const row = newRow(db, 'c320_4', s, 3);
    const old = oldParse(row)!;
    const resaved = oldSerialize(old.counts, old.total, old.quests);
    eq(resaved, row.replace(',"$m":3', ''), '旧写者重存 = 新串去掉 `$m`,其余逐字节不变(背包与 `$q` 不受牵连)');
    db.update('users', { id: 'c320_4' }, { inventory_json: resaved });
    const back = repo.loadPlayerLedger(db, 'c320_4')!;
    eq(back.mainline, 0, '★ 回滚后再前进:主线进度回不来(第 1 步)——升级前必须备份库,见 findings 回滚步骤');
    eq(back.mainlineInvalid, false, '不是「坏」,是「没有」');
  } finally { db.close(); }
});

/* ═══════════════════ 5 / 6 房间层 ═══════════════════ */

test('FND320-5 ★ 旧库入场:主线第 1 步、读回标记干净、背包与 `$q` 照读、读后重存整行字节不变', () => {
  const path = freshDbPath();
  const u = 'c320_5';
  const original = oldSerialize(new Map([[101, 7]]), 7, { [ALCH_QUEST]: 2 });
  ok(!original.includes('$m'), '前置:这是旧写者的原样(无 $m)');
  const db = openDb(path);
  seedUser(db, u, original);
  const r = boot(db);
  try {
    r.join(u);
    eq(r.rt.mainlineOf(u), STEP1, '旧库没有主线进度 ⇒ 第 1 步(与改前一致)');
    const mark = mainlineMark(r.rt);
    eq(mark?.restored, 0, '没回填');
    eq(mark?.invalid, false, '★ 没有 `$m` 不标坏');
    eq(mark?.error, null, '不是读库失败');
    eq((r.rt.inventoryOf(u)?.items as Record<string, number>)['101'], 7, '背包账照读');
    eq(r.rt.saveWorldNow('manual'), true, '再存档成功');
    eq(rowOf(db, u), original, '★ 读后重存:整行与旧写者的原样逐字节相同(没凭空长出键)');
  } finally { r.rt.close(); db.close(); processDies(r.roomId, [u]); }
});

test('FND320-6 `$v` 不认识(哪怕带 `$m`):新旧读者同样当「没有账」,主线第 1 步——这就是不升 `$v` 的理由', () => {
  const raw = '{"$v":2,"$total":0,"101":3,"$m":3}';
  eq(oldParse(raw), undefined, '前置:旧读者对未知版本整行不认');
  const db = openDb(freshDbPath());
  const u = 'c320_6';
  seedUser(db, u, raw);
  eq(repo.loadPlayerLedger(db, u), undefined, '新读者同样不认(不「尽量读」)');
  const r = boot(db);
  try {
    r.join(u);
    eq(r.rt.mainlineOf(u), STEP1, '主线第 1 步,不因未知版本里的 `$m` 抬高');
    eq(mainlineMark(r.rt)?.restored, 0, '没回填');
  } finally { r.rt.close(); db.close(); processDies(r.roomId, [u]); }
});

/* ═══════════════════ 7 / 8 重连快照:真旧字节 · 新写出的格式 ═══════════════════ */

/* 基底树被杀形态下写进 `room_players.snapshot_blob` 的 87 字节原样(用户 cp_u1、房间 room_main、出生点)。 */
const BASE_BLOB_HEX = '03000000000000000000000002000109726F6F6D5F6D61696E1F00000000000000000000000000020563705F7531FF3F00000563705F75310563705F753101640064000002040000120400000000000000000000000000';
const hexToBytes = (hx: string): Uint8Array => Uint8Array.from(hx.match(/../g)!.map((h) => parseInt(h, 16)));
const U7 = 'cp_u1';

const playerFields = (blob: Uint8Array, uid: string): Record<string, unknown> => {
  const pkt = decodePacket(blob);
  const up = pkt.upserts.find((e) => e.kind === EntityKind.PLAYER && e.id === uid);
  if (up === undefined) throw new Error('快照里没有这名玩家');
  return up.fields as Record<string, unknown>;
};

test('FND320-7 ★ 基底写出的真快照字节:新代码入场读得出,落在同一个位置(出生点),不抛', () => {
  const path = freshDbPath();
  const db0 = openDb(path);
  seedUser(db0, U7);
  const a = boot(db0);
  a.join(U7);
  eq(a.roomId, 'room_main', '前置:房间 id 与基底字节里写的一致');
  eq(repo.saveReconnectSnapshot(db0, a.roomId, U7, hexToBytes(BASE_BLOB_HEX), T0), 1, '前置:把基底的 87 字节放进 room_players');
  db0.close();
  processDies(a.roomId, [U7]);

  const db = openDb(path);
  const b = boot(db);
  try {
    b.join(U7);
    const p = b.sim.playerPosition(U7);
    ok(p !== null, '入场后有刚体');
    near(p!.x, 256.5, 1e-6, '落在基底快照里的 x(出生点)');
    near(p!.y, 260.5, 1e-6, '落在基底快照里的 y(出生点)');
    eq(b.sim.lastPositionRestore?.outcome, 'placed', '落位回执:placed');
    eq((b.rt as unknown as { lastRestoreError?: string | null }).lastRestoreError ?? null, null, '快照读回没有报错');
  } finally { b.rt.close(); db.close(); processDies(b.roomId, [U7]); }
});

test('FND320-8 ★ 新代码刷新写出的快照:协议字节、字段集合与基底写出的相同(旧代码照原路径读)', () => {
  const path = freshDbPath();
  const db = openDb(path);
  seedUser(db, U7);
  const r = boot(db);
  try {
    r.join(U7);
    r.sim.setPlayerPos(U7, 262.5, 260.5);
    r.rt.step(null);
    r.clock.advance(11_000);
    r.rt.step(null);
    const blob = repo.loadReconnectSnapshot(db, r.roomId, U7);
    ok(blob !== undefined, '10 秒轨之后 room_players 里有快照');
    eq(blob![0], PROTOCOL_VERSION, '首字节 = 协议版本(格式没动)');
    const base = hexToBytes(BASE_BLOB_HEX);
    eq(blob![0], base[0], '与基底字节的首字节相同');
    eq(blob!.byteLength, base.byteLength, '同一玩家同一世界:字节数与基底写出的相同');
    const nf = playerFields(blob!, U7);
    eq(Object.keys(nf).sort(), Object.keys(playerFields(base, U7)).sort(), '玩家字段集合与基底写出的相同');
    near(nf.x as number, 262.5, 1e-6, '位置是较新的那个(回滚后旧代码读到它:位置只会比旧行为新)');
  } finally { r.rt.close(); db.close(); processDies(r.roomId, [U7]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-320');

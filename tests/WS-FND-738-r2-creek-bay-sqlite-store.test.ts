/** WS-FND-738: actual SQLite, disposable file and memory only.
 * No game/room process, real-save input, player inventories, public stage
 * or payout. A staged consignment is a test installer fact, not a route proof.
 */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import {
  createR2CreekBayStore, type R2CreekBayStoreOptions, type R2CreekBayStoreSeat,
} from '../server/src/db/r2_creek_bay_store.ts';

const scope = {
  contentKey: 'storybook-r2-preview@1', chapter: 'creek-bay', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'creek-738-fixture', saveEpoch: 'e1',
} as const;
const actors = ['alder', 'birch'] as const;
const claims = [
  { claimId: 'seal-A1', actorId: 'alder', revision: 2 },
  { claimId: 'seal-A2', actorId: 'alder', revision: 4 },
  { claimId: 'seal-B1', actorId: 'birch', revision: 2 },
] as const;
const memory = { kind: 'memory' } as const;
const base = { scope, actors, mode: 'create-fresh', storage: memory, readyClaims: claims } as const;
const reopenMemory = { scope, actors, mode: 'reopen', storage: memory } as const;
const first = { scope, requestId: 'receive-1', claimId: 'seal-A1', expectedCustodyRev: 2 } as const;
const foreign = { status: 'denied', reason: 'FOREIGN_SEAT' } as const;
const unavailable = { status: 'denied', reason: 'CLAIM_UNAVAILABLE' } as const;
type Store = ReturnType<typeof createR2CreekBayStore>;

function sqlite(path = ':memory:'): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const m = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string) => Native };
  return nodeSqliteConnection(new m.DatabaseSync(path));
}
function read(store: Store, seat: R2CreekBayStoreSeat) {
  const result = store.readOwn(seat);
  if (result.status !== 'owned') throw new Error('Expected owner-only readout');
  return result;
}
function fails(run: () => unknown, reason: RegExp) {
  let err: unknown;
  try { run(); }
  catch (candidate) { err = candidate; }
  ok(err instanceof Error && reason.test(err.message), 'Expected ' + reason + ', got ' + String(err));
}
function schema(conn: SqlConnection) {
  return conn.all('SELECT type,name,sql FROM main.sqlite_schema ORDER BY name', []);
}
function notWritable(conn: SqlConnection): SqlConnection {
  // Any DDL, PRAGMA assignment or locking attempt here is already a bug.
  const tripped = (): never => { throw new Error('Unexpected attempt to write or acquire lock'); };
  const readStatement = (sql: string) => /^SELECT\s/.test(sql) ||
    /^PRAGMA (database_list|journal_mode|synchronous|foreign_keys|application_id|user_version)$/.test(sql);
  return {
    ...conn, exec: tripped, run: tripped, transaction: tripped,
    get: (sql, params) => readStatement(sql) ? conn.get(sql, params) : tripped(),
    all: (sql, params) => readStatement(sql) ? conn.all(sql, params) : tripped(),
  };
}
function withDisposableFile(run: (path: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'dot-r2-courier-738-'));
  const path = join(directory, 'fresh-r2-fixture.sqlite');
  try { run(path); }
  finally {
    // Only this single newly-created fixture file and its directory.
    try { unlinkSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    rmdirSync(directory);
  }
}
const fileOptions = (path: string) => ({ ...base, storage: { kind: 'disposable-file', exactPath: path } as const });
const reopenFile = (path: string) => ({ ...reopenMemory, storage: { kind: 'disposable-file', exactPath: path } as const });

test('FND738-1 unknown/legacy/foreign targets are rejected before any write or lock', () => {
  const legacy = sqlite();
  legacy.exec('CREATE TABLE users (id TEXT PRIMARY KEY, inventory_json TEXT)');
  legacy.run('INSERT INTO users VALUES (?, ?)', ['legacy-only', '{"untouched":true}']);
  try {
    const before = schema(legacy);
    fails(() => createR2CreekBayStore(notWritable(legacy), base), /refuses nonempty/);
    fails(() => createR2CreekBayStore(notWritable(legacy), reopenMemory), /Unknown SQLite schema/);
    eq(schema(legacy), before);
    eq(legacy.get('SELECT inventory_json FROM users WHERE id = ?', ['legacy-only'])?.inventory_json, '{"untouched":true}');
  } finally { legacy.close(); }

  const conn = sqlite();
  try {
    fails(() => createR2CreekBayStore(notWritable(conn), reopenMemory), /Missing isolated R2 schema/);
    eq(schema(conn), []);
    createR2CreekBayStore(conn, base);
    const before = schema(conn);
    fails(() => createR2CreekBayStore(notWritable(conn), base), /refuses nonempty/);
    fails(() => createR2CreekBayStore(notWritable(conn), { ...reopenMemory, scope: { ...scope, saveEpoch: 'e2' } }), /Foreign R2 store marker/);
    fails(() => createR2CreekBayStore(notWritable(conn), { ...reopenMemory, scope: { ...scope, mapVersion: 'creek-bay-graybox@1' } }), /unsupported isolated R2 store scope/);
    fails(() => createR2CreekBayStore(notWritable(conn), { ...reopenMemory, actors: ['alder'] }), /Foreign R2 installer actor roster/);
    eq(schema(conn), before);
    conn.run('UPDATE main.r2_creek_identity SET schema_version = 99', []);
    fails(() => createR2CreekBayStore(notWritable(conn), reopenMemory), /schema version/);
    eq(conn.get('SELECT schema_version FROM main.r2_creek_identity', [])?.schema_version, 99);
  } finally { conn.close(); }
});

test('FND738-2 dedicated connection and approved destination are checked before any bootstrap', () => {
  const attached = sqlite();
  attached.exec("ATTACH DATABASE ':memory:' AS other");
  try { fails(() => createR2CreekBayStore(notWritable(attached), base), /Unapproved SQLite connection/); }
  finally { attached.close(); }

  const versioned = sqlite();
  try {
    versioned.exec('PRAGMA user_version = 27');
    eq(schema(versioned), []);
    fails(() => createR2CreekBayStore(notWritable(versioned), base), /Unapproved SQLite connection/);
    eq(versioned.get('PRAGMA user_version', [])?.user_version, 27);
  } finally { versioned.close(); }

  withDisposableFile(path => {
    const conn = sqlite(path);
    try {
      fails(() => createR2CreekBayStore(notWritable(conn), base), /Unapproved SQLite connection/);
      fails(() => createR2CreekBayStore(notWritable(conn), fileOptions(path + '.not-this-file')), /Unapproved SQLite connection/);
      eq(schema(conn), []);
      for (const mode of ['OFF', 'MEMORY']) {
        conn.exec('PRAGMA journal_mode = ' + mode); // Only on this freshly created test file.
        eq(conn.get('PRAGMA journal_mode', [])?.journal_mode, mode.toLowerCase());
        fails(() => createR2CreekBayStore(notWritable(conn), fileOptions(path)), /Unsafe journal or synchronous/);
        eq(schema(conn), []);
      }
      conn.exec('PRAGMA journal_mode = DELETE');
      conn.exec('PRAGMA synchronous = NORMAL');
      fails(() => createR2CreekBayStore(notWritable(conn), fileOptions(path)), /Unsafe journal or synchronous/);
      eq(schema(conn), []);
      conn.exec('PRAGMA synchronous = FULL');
      createR2CreekBayStore(conn, fileOptions(path));
      const tables = schema(conn).filter(r => r.type === 'table').map(r => r.name);
      eq(tables, ['r2_creek_actor', 'r2_creek_custody', 'r2_creek_identity', 'r2_creek_work_receipt']);
      const expected = createR2CreekBayStore(notWritable(conn), reopenFile(path));
      eq(read(expected, expected.seats[0]!.seat).claims.length, 2);
      conn.exec('PRAGMA synchronous = OFF');
      fails(() => createR2CreekBayStore(notWritable(conn), reopenFile(path)), /Unsafe journal or synchronous/);
      eq(schema(conn).filter(r => r.type === 'table').map(r => r.name), tables);
    } finally { conn.close(); }
  });
});

test('FND738-3 receipt and custody are isolated per seat; changed/stale/out-of-scope input cannot consume', () => {
  const conn = sqlite();
  try {
    const s = createR2CreekBayStore(conn, base);
    const otherScope = createR2CreekBayStore(conn, reopenMemory);
    const [a, b] = s.seats.map(x => x.seat);
    eq(s.receive(b!, first), unavailable);
    eq(s.receive(b!, { ...first, claimId: 'missing' }), unavailable);
    eq(s.receive(a!, { ...first, expectedCustodyRev: 1 }), { status: 'denied', reason: 'STALE_CUSTODY_REV' });
    eq(s.receive(a!, { ...first, scope: { ...scope, saveEpoch: 'e2' } }), { status: 'denied', reason: 'WRONG_SCOPE' });
    eq(s.receive(a!, { ...first, scope: { ...scope, worldSaveId: 'different' } }), { status: 'denied', reason: 'WRONG_SCOPE' });
    eq(s.receive({ ...a! }, first), foreign);
    eq(s.readOwn(otherScope.seats[0]!.seat), foreign);
    const forged = { ...first, actorId: 'birch', verified: true };
    eq(s.receive(a!, forged), { status: 'denied', reason: 'INVALID_REQUEST' });

    const result = s.receive(a!, first);
    if (result.status !== 'committed') throw new Error('Expected a durable private receipt');
    eq(result.receipt.kind, 'sealed-spares-received');
    eq(result.receipt.receiptKey, JSON.stringify([scope.worldSaveId, scope.saveEpoch, 'alder', 'sealed-spares-received', 'seal-A1']));
    eq([result.receipt.priorCustodyRev, result.receipt.consumedCustodyRev], [2, 3]);
    eq(s.receive(a!, first), { status: 'replayed', receipt: result.receipt });
    eq(s.receive(a!, { ...first, claimId: 'seal-A2', expectedCustodyRev: 4 }), { status: 'denied', reason: 'REQUEST_CONFLICT' });
    eq(s.receive(a!, { ...first, expectedCustodyRev: 3 }), { status: 'denied', reason: 'REQUEST_CONFLICT' });
    eq(s.receive(a!, { ...first, requestId: 'new-for-same-unit' }), { status: 'denied', reason: 'CLAIM_ALREADY_CONSUMED' });
    eq(read(s, a!).claims, [
      { claimId: 'seal-A1', revision: 3, stage: 'consumed' }, { claimId: 'seal-A2', revision: 4, stage: 'ready' },
    ]);
    eq(read(s, b!).receipts, []);
    const second = s.receive(b!, { ...first, claimId: 'seal-B1' }); // Same request ID, separate actor.
    if (second.status !== 'committed') throw new Error('Second actor has its own consignment');
    eq(second.receipt.actorId, 'birch');
    eq(read(s, a!).receipts, [result.receipt]);
    eq(read(s, b!).receipts, [second.receipt]);
    ok(!Object.hasOwn(result.receipt, 'inventory') && !Object.hasOwn(result.receipt, 'minimumSupply') &&
      !Object.hasOwn(result.receipt, 'reward'));
  } finally { conn.close(); }
});

test('FND738-4 real SQL rollback after custody UPDATE and before receipt INSERT; reopened file remains unchanged', () => {
  withDisposableFile(path => {
    const firstDb = sqlite(path);
    try { createR2CreekBayStore(firstDb, fileOptions(path)); } finally { firstDb.close(); }
    const db = sqlite(path);
    const failing: SqlConnection = {
      ...db,
      run(sql, params) {
        if (sql.includes('INSERT INTO main.r2_creek_work_receipt')) {
          const mid = db.get('SELECT stage,revision FROM main.r2_creek_custody WHERE claim_id = ?', ['seal-A1']);
          eq(mid?.stage, 'consumed', 'Actual UPDATE ran in this uncommitted SQL transaction');
          eq(mid?.revision, 3);
          throw new Error('fault before receipt insert');
        }
        return db.run(sql, params);
      },
    };
    try {
      const s = createR2CreekBayStore(failing, reopenFile(path));
      fails(() => s.receive(s.seats[0]!.seat, first), /fault before receipt insert/);
    } finally { db.close(); }
    const reloaded = sqlite(path);
    try {
      const r = createR2CreekBayStore(reloaded, reopenFile(path));
      const a = r.seats[0]!.seat;
      eq(read(r, a).claims[0], { claimId: 'seal-A1', revision: 2, stage: 'ready' });
      eq(read(r, a).receipts, []);
      eq(r.receive(a, first).status, 'committed');
      eq(read(r, a).receipts.length, 1);
    } finally { reloaded.close(); }
  });
});

test('FND738-5 commit followed by lost response, reopen and replay return exactly the same actor receipt', () => {
  withDisposableFile(path => {
    const db = sqlite(path);
    let expected: unknown;
    let staleSeat: R2CreekBayStoreSeat;
    try {
      const s = createR2CreekBayStore(db, fileOptions(path));
      staleSeat = s.seats[0]!.seat;
      const lost = s.receive(staleSeat, first);
      if (lost.status !== 'committed') throw new Error('Expected pre-disconnect SQL commit');
      expected = lost.receipt;
    } finally { db.close(); }
    const reopened = sqlite(path);
    try {
      const s = createR2CreekBayStore(reopened, reopenFile(path));
      eq(s.receive(staleSeat!, first), foreign);
      const own = s.seats[0]!.seat;
      const replay = s.receive(own, first);
      if (replay.status !== 'replayed') throw new Error('Expected durable replay after reopen');
      eq(replay.receipt, expected);
      eq(reopened.get('SELECT count(*) AS units FROM main.r2_creek_work_receipt', [])?.units, 1);
      eq(read(s, own).claims[0], { claimId: 'seal-A1', revision: 3, stage: 'consumed' });
    } finally { reopened.close(); }
  });
});

test('FND738-6 two SQLite writers serialize; existing transactions are not rolled back by a refused nested BEGIN', () => {
  withDisposableFile(path => {
    const left = sqlite(path), right = sqlite(path);
    try {
      const a = createR2CreekBayStore(left, fileOptions(path));
      const b = createR2CreekBayStore(right, reopenFile(path));
      const sa = a.seats[0]!.seat, sb = b.seats[0]!.seat;
      left.exec('BEGIN IMMEDIATE');
      try {
        // A failure to begin on this connection must not accidentally release
        // the incumbent lock; the second connection still hits SQLITE_BUSY.
        fails(() => a.receive(sa, first), /within a transaction/);
        fails(() => b.receive(sb, first), /locked|busy/i);
      } finally { left.exec('ROLLBACK'); }
      eq(read(b, sb).receipts, []);
      eq(b.receive(sb, first).status, 'committed');
      eq(a.receive(sa, { ...first, requestId: 'competing-request' }), { status: 'denied', reason: 'CLAIM_ALREADY_CONSUMED' });
      eq(a.receive(sa, first).status, 'replayed');
      eq(left.get('SELECT count(*) AS units FROM main.r2_creek_work_receipt', [])?.units, 1);
    } finally { right.close(); left.close(); }
  });
});

report('WS-FND-738');

/** WS-FND-742: true @2 body/board/custody handoff with fresh, disposable
 * SQLite backing. Not a game launch, live world stage, UI or payout. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { unpackTile } from '../shared/types/tile.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import {
  createR2CreekBayCourierPreview, createR2CreekBayHydraulicPreview, createR2CreekBayPreview,
  type R2CreekBayCourierPreviewOptions, type R2CreekBayPreviewSeat,
} from '../server/src/sim/r2_creek_bay_preview.ts';
import { type R2CreekBayCourierTrip } from '../server/src/sim/r2_creek_bay_courier.ts';

const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'creek-bay-courier-742', saveEpoch: 'e1',
} as const;
const options: R2CreekBayCourierPreviewOptions = {
  ...scope, mode: 'in-process-courier-preview', backend: 'memory',
  // Deliberately reverse from SQL's sorted actor seats. Pair by identity.
  authorizedActors: ['birch', 'alder'], hydraulicOperators: ['alder'],
};
const readyClaims = [
  { actorId: 'alder', claimId: 'seal-alder', revision: 4 },
  { actorId: 'birch', claimId: 'seal-birch', revision: 7 },
] as const;
type Preview = ReturnType<typeof createR2CreekBayCourierPreview>;
type Seat = R2CreekBayPreviewSeat;
type Trip = R2CreekBayCourierTrip;
const novelForeign = { status: 'denied', reason: 'FOREIGN_SEAT' } as const;
const staleTrip = { status: 'denied', reason: 'D2_STALE_TRIP' } as const;
const wrongStage = { status: 'denied', reason: 'D2_WRONG_STAGE' } as const;
const outOfReach = { status: 'denied', reason: 'D2_OUT_OF_REACH' } as const;

function open(path: string): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const lib = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string) => Native };
  return nodeSqliteConnection(new lib.DatabaseSync(path));
}
function setup(path: string) {
  const connection = open(path);
  try {
    createR2CreekBayStore(connection, {
      storage: { kind: 'disposable-file', exactPath: path }, scope: { ...scope, chapter: 'creek-bay' },
      actors: options.authorizedActors, mode: 'create-fresh', readyClaims,
    });
  } finally { connection.close(); }
}
function withFixture(run: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'dot-d2-courier-742-'));
  const path = join(dir, 'isolated-r2-ready.sqlite');
  try { setup(path); run(path); }
  finally {
    try { unlinkSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    rmdirSync(dir);
  }
}
const make = (connection: SqlConnection, exactPath: string) =>
  createR2CreekBayCourierPreview(options, { connection, storage: { kind: 'disposable-file', exactPath } });
function seat(p: Preview, actorId: string) {
  const row = p.seats.find(s => s.actorId === actorId);
  if (!row) throw new Error('Missing actual preview seat');
  return row.seat;
}
function view(p: Preview, s: Seat) {
  const result = p.view(s);
  if (result.status !== 'view') throw new Error('Expected real scene seat');
  return result;
}
function walk(p: Preview, s: Seat, ...points: [number, number][]) {
  let { x, y } = view(p, s).position;
  for (const [tx, ty] of points) {
    while (x !== tx || y !== ty) {
      const dx = 0.25 * Math.sign(tx - x), dy = 0.25 * Math.sign(ty - y);
      ok(dx === 0 || dy === 0, 'Authored centerline legs are orthogonal');
      eq(p.move(s, dx, dy).status, 'moved', 'Real player body could not walk at ' + x + ',' + y);
      x += dx;
      y += dy;
    }
  }
  eq(view(p, s).position, { x, y, z: 0 });
}
function workshop(p: Preview, s: Seat) {
  walk(p, s, [24.5, 34.5], [24.5, 20.5], [28.5, 20.5], [28.5, 16.5]);
}
function postFromWorkshop(p: Preview, s: Seat) {
  walk(p, s, [32.5, 16.5], [32.5, 39.5], [38.5, 39.5], [38.5, 49.5]);
}
function wrongUFromJ(p: Preview, s: Seat) {
  walk(p, s, [38.5, 39.5], [32.5, 39.5], [32.5, 16.5], [42.5, 16.5], [42.5, 21.5], [57.5, 21.5]);
}
function workshopFromU(p: Preview, s: Seat) {
  walk(p, s, [42.5, 21.5], [42.5, 16.5], [28.5, 16.5]);
}
function receiveFromJ(p: Preview, s: Seat) {
  walk(p, s, [48.5, 45.5], [48.5, 34.5], [55.5, 34.5], [55.5, 27.5], [56.5, 27.5], [56.5, 21.5], [57.5, 21.5]);
}
function pick(p: Preview, s: Seat) {
  const result = p.beginCourierTrip(s);
  if (result.status !== 'carrying') throw new Error('Expected real board and owned seal: ' + JSON.stringify(result));
  return result.trip;
}
function goToPost(p: Preview, s: Seat, route: 'repair' | 'courier' = 'courier') {
  workshop(p, s);
  eq(p.acceptFixedCh01(s, route).status, 'accepted');
  postFromWorkshop(p, s);
}
function toGateWithSeal(p: Preview, s: Seat) {
  const trip = pick(p, s);
  walk(p, s, [38.5, 45.5]);
  eq(p.checkCourierTrip(s, trip), { status: 'checked', next: 'upper-gate' });
  receiveFromJ(p, s);
  return trip;
}
function committed(p: Preview, s: Seat, t: Trip) {
  const reply = p.receiveCourierTrip(s, t);
  if (reply.status !== 'committed') throw new Error('Expected real private store receipt: ' + JSON.stringify(reply));
  return reply.receipt;
}
function liveTiles(p: Preview, s: Seat) {
  const r = p.terrain(s);
  if (r.status !== 'terrain') throw new Error('No scoped terrain');
  return r;
}
function prop(p: Preview, s: Seat, x: number, y: number) {
  const chunk = liveTiles(p, s).chunks.find(c => c.cx === Math.floor(x / 16) && c.cy === Math.floor(y / 16));
  return unpackTile(chunk!.tiles[(y % 16) * 16 + x % 16]!).obj;
}
function noWorldCompletion(p: Preview, s: Seat) {
  const v = view(p, s);
  eq(v.public, { publicRev: 0, minimumSupply: false, supplyRoute: null, homeWheel: false, postFerry: false, firstService: null });
  eq(v.personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
  eq(v.available, { waterCompletion: false, economy: false, claim: false });
}
function fails(fn: () => unknown, reason: RegExp) {
  let err: unknown;
  try { fn(); } catch (e) { err = e; }
  ok(err instanceof Error && reason.test(err.message), 'Expected ' + reason + ', got ' + String(err));
}
function watchWrites(conn: SqlConnection): SqlConnection {
  const unexpected = (): never => { throw new Error('Unexpected D2 installation mutation or close'); };
  return { ...conn, exec: unexpected, run: unexpected, transaction: unexpected, close: unexpected };
}

test('FND742-1 explicit fresh backing: no schema/claim creation, cross-scope roster or implicit old variants', () => {
  const empty = open(':memory:');
  try {
    fails(() => createR2CreekBayCourierPreview(options, { connection: watchWrites(empty), storage: { kind: 'memory' } }),
      /Missing isolated R2 schema/);
    eq(empty.all('SELECT name FROM sqlite_schema', []), []);
  } finally { empty.close(); }
  withFixture(path => {
    const db = open(path);
    const backing = { connection: watchWrites(db), storage: { kind: 'disposable-file' as const, exactPath: path } };
    try {
      fails(() => createR2CreekBayCourierPreview({ ...options, saveEpoch: 'foreign' }, backing), /Foreign R2 store marker/);
      fails(() => createR2CreekBayCourierPreview({ ...options, authorizedActors: ['alder'] }, backing), /Foreign R2 installer actor roster/);
      const actual = createR2CreekBayCourierPreview(options, backing);
      eq(db.get('SELECT count(*) AS n FROM main.r2_creek_work_receipt', [])?.n, 0);
      eq(actual.readCourierReceipts(seat(actual, 'alder')), { status: 'courier-receipts', receipts: [] });
      ok(!Object.hasOwn(actual, 'connection') && !Object.hasOwn(actual, 'store') && !Object.hasOwn(actual, 'issue'));
      const old = createR2CreekBayPreview({
        ...scope, mapVersion: 'creek-bay-graybox@1', mode: 'in-process-preview', backend: 'memory', authorizedActors: options.authorizedActors,
      });
      const oldHydraulics = createR2CreekBayHydraulicPreview({ ...options, mode: 'in-process-hydraulic-preview' });
      ok(!Object.hasOwn(old, 'beginCourierTrip') && !Object.hasOwn(oldHydraulics, 'beginCourierTrip'));
      eq(actual.readCourierReceipts(oldHydraulics.seats[0]!.seat), novelForeign);
      ok(actual.roomId !== oldHydraulics.roomId);
    } finally { db.close(); }
  });
});

test('FND742-2 real P/J/U body and equipment, ordered crossing and actor-private CAS (roster intentionally reversed)', () => {
  withFixture(path => {
    const db = open(path);
    try {
      const p = make(db, path), a = seat(p, 'alder'), b = seat(p, 'birch');
      eq([prop(p, a, 36, 48), prop(p, a, 36, 44), prop(p, a, 58, 23), prop(p, a, 57, 21)], [516, 522, 516, 0]);
      const unchanged = liveTiles(p, b);
      goToPost(p, a);
      const trip = pick(p, a);
      eq(p.beginCourierTrip(a), { status: 'denied', reason: 'D2_ALREADY_CARRYING' });
      eq(p.receiveCourierTrip(a, trip), wrongStage);
      eq(p.checkCourierTrip(a, trip), outOfReach);
      eq(p.checkCourierTrip(b, trip), staleTrip);
      eq(p.checkCourierTrip(a, { ...trip }), staleTrip);
      eq(p.move(a, 2, 0), { status: 'denied', reason: 'INVALID_PROBE' });
      walk(p, a, [38.5, 45.5]);
      eq(p.checkCourierTrip(a, trip), { status: 'checked', next: 'upper-gate' });
      eq(p.receiveCourierTrip(a, trip), outOfReach);
      receiveFromJ(p, a);
      const aReceipt = committed(p, a, trip);
      eq([aReceipt.actorId, aReceipt.claimId, aReceipt.priorCustodyRev, aReceipt.consumedCustodyRev],
        ['alder', 'seal-alder', 4, 5]);
      eq(p.receiveCourierTrip(a, trip), { status: 'replayed', receipt: aReceipt });
      eq(p.readCourierReceipts(b), { status: 'courier-receipts', receipts: [] });
      goToPost(p, b);
      const bReceipt = committed(p, b, toGateWithSeal(p, b));
      eq([bReceipt.actorId, bReceipt.claimId, bReceipt.priorCustodyRev, bReceipt.consumedCustodyRev],
        ['birch', 'seal-birch', 7, 8]);
      eq(p.readCourierReceipts(a), { status: 'courier-receipts', receipts: [aReceipt] });
      eq(p.readCourierReceipts(b), { status: 'courier-receipts', receipts: [bReceipt] });
      eq(liveTiles(p, a), unchanged);
      noWorldCompletion(p, a);
      noWorldCompletion(p, b);
    } finally { db.close(); }
  });
});

test('FND742-3 wrong accepted route, out-of-band real movement and stale trip cannot consume, same sealed row can restart', () => {
  withFixture(path => {
    const db = open(path);
    try {
      const p = make(db, path), a = seat(p, 'alder'), b = seat(p, 'birch');
      goToPost(p, a, 'repair');
      eq(p.beginCourierTrip(a), { status: 'denied', reason: 'D2_ROUTE_REQUIRED' });
      goToPost(p, b);
      const ignored = pick(p, b);
      walk(p, b, [38.5, 45.5]);
      eq(p.checkCourierTrip(b, ignored).status, 'checked');
      wrongUFromJ(p, b);
      eq(p.receiveCourierTrip(b, ignored), staleTrip);
      eq(p.readCourierReceipts(b), { status: 'courier-receipts', receipts: [] });
      eq(db.get('SELECT stage FROM main.r2_creek_custody WHERE claim_id = ?', ['seal-birch'])?.stage, 'ready');
      workshopFromU(p, b);
      postFromWorkshop(p, b);
      const fresh = toGateWithSeal(p, b);
      eq(p.receiveCourierTrip(b, ignored), staleTrip);
      const receipt = committed(p, b, fresh);
      eq(receipt.claimId, 'seal-birch');
      eq(receipt.priorCustodyRev, 7);
      eq(p.readCourierReceipts(a), { status: 'courier-receipts', receipts: [] });
      noWorldCompletion(p, b);
    } finally { db.close(); }
  });
});

test('FND742-4 closed/reopened store preserves own final receipt only; mid-route evidence does not fake a completed drop', () => {
  withFixture(path => {
    const db = open(path);
    let oldSeat!: Seat, oldTrip!: Trip, oldB!: Seat, oldBTrip!: Trip, expected!: ReturnType<typeof committed>;
    try {
      const p = make(db, path);
      oldSeat = seat(p, 'alder');
      oldB = seat(p, 'birch');
      goToPost(p, oldB);
      oldBTrip = pick(p, oldB);
      walk(p, oldB, [38.5, 45.5]);
      eq(p.checkCourierTrip(oldB, oldBTrip).status, 'checked');
      goToPost(p, oldSeat);
      oldTrip = toGateWithSeal(p, oldSeat);
      expected = committed(p, oldSeat, oldTrip);
    } finally { db.close(); }
    const reopened = open(path);
    try {
      const p = make(reopened, path), a = seat(p, 'alder'), b = seat(p, 'birch');
      eq(p.receiveCourierTrip(oldSeat, oldTrip), novelForeign);
      eq(p.receiveCourierTrip(a, oldTrip), staleTrip);
      eq(p.checkCourierTrip(oldB, oldBTrip), novelForeign);
      eq(p.checkCourierTrip(b, oldBTrip), staleTrip);
      eq(p.readCourierReceipts(a), { status: 'courier-receipts', receipts: [expected] });
      eq(p.readCourierReceipts(b), { status: 'courier-receipts', receipts: [] });
      goToPost(p, a);
      eq(p.beginCourierTrip(a), { status: 'denied', reason: 'D2_NO_READY_SEAL' });
      goToPost(p, b);
      const bReceipt = committed(p, b, toGateWithSeal(p, b));
      eq([bReceipt.claimId, bReceipt.priorCustodyRev], ['seal-birch', 7]);
      eq(reopened.get('SELECT count(*) AS n FROM main.r2_creek_work_receipt', [])?.n, 2);
      noWorldCompletion(p, a);
    } finally { reopened.close(); }
  });
});

test('FND742-5 true SQL fault after the real U check rolls back and permits a same-trip retry at the gate only', () => {
  withFixture(path => {
    const db = open(path);
    let abort = true;
    const faultPort: SqlConnection = {
      ...db,
      run(sql, args) {
        if (abort && sql.includes('INSERT INTO main.r2_creek_work_receipt')) {
          abort = false;
          eq(db.get("SELECT stage FROM main.r2_creek_custody WHERE claim_id = 'seal-alder'", [])?.stage, 'consumed');
          throw new Error('test abort after actual SQL custody CAS');
        }
        return db.run(sql, args);
      },
    };
    try {
      const p = make(faultPort, path), a = seat(p, 'alder'), b = seat(p, 'birch');
      goToPost(p, a);
      const trip = toGateWithSeal(p, a);
      eq(p.receiveCourierTrip(a, trip), { status: 'denied', reason: 'D2_STORE_UNAVAILABLE' });
      eq(db.get("SELECT stage FROM main.r2_creek_custody WHERE claim_id = 'seal-alder'", [])?.stage, 'ready');
      eq(p.readCourierReceipts(a), { status: 'courier-receipts', receipts: [] });
      eq(p.readCourierReceipts(b), { status: 'courier-receipts', receipts: [] });
      eq(committed(p, a, trip).consumedCustodyRev, 5);
      eq(db.get('SELECT count(*) AS n FROM main.r2_creek_work_receipt', [])?.n, 1);
      noWorldCompletion(p, a);
    } finally { db.close(); }
  });
});

test('FND742-6 physical stage gap and cancellation never certify arrival', () => {
  withFixture(path => {
    const db = open(path);
    try {
      const p = make(db, path), a = seat(p, 'alder');
      goToPost(p, a);
      const old = pick(p, a);
      walk(p, a, [38.5, 45.5]);
      receiveFromJ(p, a); // Did not inspect the actual checkpoint; this only leaves the first leg.
      eq(p.receiveCourierTrip(a, old), staleTrip);
      workshopFromU(p, a);
      postFromWorkshop(p, a);
      const sameUnit = pick(p, a);
      eq(p.cancelCourierTrip(a, sameUnit), { status: 'left-trip' });
      eq(p.receiveCourierTrip(a, sameUnit), staleTrip);
      eq(p.readCourierReceipts(a), { status: 'courier-receipts', receipts: [] });
      eq(db.get("SELECT revision FROM main.r2_creek_custody WHERE claim_id = 'seal-alder'", [])?.revision, 4);
    } finally { db.close(); }
  });
});

report('WS-FND-742');

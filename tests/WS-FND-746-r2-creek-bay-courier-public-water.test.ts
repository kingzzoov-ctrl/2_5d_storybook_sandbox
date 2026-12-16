/**
 * WS-FND-746: one explicit at-rest, in-process D2 water commission after
 * actual transit, SQLite receipt, and actual hydraulic frames. No live game,
 * shared persistence, private stage/grant, storage write at publication,
 * browser experience, animation, network or model.
 */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { unpackTile } from '../shared/types/tile.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import {
  createR2CreekBayCourierPreview, createR2CreekBayCourierWaterPreview, createR2CreekBayHydraulicPreview,
  type R2CreekBayCourierWaterOptions, type R2CreekBayHydraulicHandoff, type R2CreekBayPreviewSeat, type R2CreekBayValveTrial,
  type R2CreekBayWaterCommissioner,
} from '../server/src/sim/r2_creek_bay_preview.ts';

const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'creek-bay-water-746', saveEpoch: 'e1',
} as const;
const opts: R2CreekBayCourierWaterOptions = {
  ...scope, mode: 'in-process-courier-water-preview', backend: 'memory',
  authorizedActors: ['birch', 'alder'], hydraulicOperators: ['alder', 'birch'], waterPublishers: ['alder', 'birch'],
};
type Preview = ReturnType<typeof createR2CreekBayCourierWaterPreview>;
type Seat = R2CreekBayPreviewSeat;
const stale = { status: 'refresh', reason: 'STALE_PUBLIC_REV', currentPublicRev: 1 } as const;
const noSeal = { status: 'denied', reason: 'D2_WATER_DELIVERY_REQUIRED' } as const;
const foreignHandoff = { status: 'denied', reason: 'STALE_HYDRAULIC_HANDOFF' } as const;
const initial = { status: 'meter', hydraulic: { inlet: 860, split: 315, homes: 315, nursery: 315, nest: 300 } } as const;
const supplied = { publicRev: 1, minimumSupply: true, supplyRoute: 'courier',
  homeWheel: false, postFerry: false, firstService: null } as const;
const approval = { status: 'commissioned', minimumSupply: true, currentPublicRev: 1 } as const;

function open(path: string): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const lib = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string) => Native };
  return nodeSqliteConnection(new lib.DatabaseSync(path));
}
function withFixture(run: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'dot-r2-water-746-'));
  const path = join(dir, 'dedicated-ready.sqlite');
  try {
    const db = open(path);
    try {
      createR2CreekBayStore(db, {
        mode: 'create-fresh', storage: { kind: 'disposable-file', exactPath: path },
        scope: { ...scope, chapter: 'creek-bay' }, actors: opts.authorizedActors,
        readyClaims: [{ claimId: 'seal-alder', actorId: 'alder', revision: 3 },
          { claimId: 'seal-birch', actorId: 'birch', revision: 5 }],
      });
    } finally { db.close(); }
    run(path);
  } finally {
    try { unlinkSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    rmdirSync(dir);
  }
}
const backing = (connection: SqlConnection, exactPath: string) => ({ connection, storage: { kind: 'disposable-file' as const, exactPath } });
function make(db: SqlConnection, path: string, options = opts) {
  let controller: R2CreekBayWaterCommissioner | undefined;
  const p = createR2CreekBayCourierWaterPreview(options, backing(db, path), value => { controller = value; });
  if (!controller) throw new Error('Expected private installation controller');
  return { p, controller };
}
function seat(p: Preview, id: string): Seat {
  const s = p.seats.find(m => m.actorId === id);
  if (!s) throw new Error('Missing actual actor');
  return s.seat;
}
function view(p: Preview, s: Seat) {
  const result = p.view(s);
  if (result.status !== 'view') throw new Error('Expected own body');
  return result;
}
function walk(p: Preview, s: Seat, ...points: [number, number][]) {
  let { x, y } = view(p, s).position;
  for (const [tx, ty] of points) {
    while (x !== tx || y !== ty) {
      const dx = Math.sign(tx - x) * 0.25, dy = Math.sign(ty - y) * 0.25;
      ok(dx === 0 || dy === 0);
      eq(p.move(s, dx, dy).status, 'moved', 'Real step failed at ' + x + ',' + y);
      x += dx; y += dy;
    }
  }
}
function workshop(p: Preview, s: Seat) {
  walk(p, s, [24.5, 34.5], [24.5, 20.5], [28.5, 20.5], [28.5, 16.5]);
}
function accept(p: Preview, s: Seat) {
  workshop(p, s);
  eq(p.acceptFixedCh01(s, 'courier').status, 'accepted');
}
function toPost(p: Preview, s: Seat) {
  walk(p, s, [32.5, 16.5], [32.5, 39.5], [38.5, 39.5], [38.5, 49.5]);
}
function straightUpper(p: Preview, s: Seat) {
  walk(p, s, [42.5, 16.5], [42.5, 21.5], [57.5, 21.5]);
}
function observeUpper(p: Preview, s: Seat) {
  workshop(p, s);
  straightUpper(p, s);
}
function deliver(p: Preview, s: Seat) {
  toPost(p, s);
  const carried = p.beginCourierTrip(s);
  if (carried.status !== 'carrying') throw new Error('No actual staged seal');
  walk(p, s, [38.5, 45.5]);
  eq(p.checkCourierTrip(s, carried.trip).status, 'checked');
  walk(p, s, [48.5, 45.5], [48.5, 34.5], [55.5, 34.5], [55.5, 27.5], [56.5, 27.5], [56.5, 21.5], [57.5, 21.5]);
  return p.receiveCourierTrip(s, carried.trip);
}
function measure(p: Preview, c: R2CreekBayWaterCommissioner, s: Seat,
  capture?: (trial: R2CreekBayValveTrial) => void,
): R2CreekBayHydraulicHandoff {
  const first = p.beginValveTrial(s, 'courier');
  if (first.status !== 'started') throw new Error('No real dry-station trial: ' + JSON.stringify(first));
  eq(c.issue(s, first.handle, 0), { status: 'denied', reason: 'VALVE_TRIAL_PHASE' });
  for (let n = 0; n < 4; n += 1) eq(p.stepValveTrial(s, first.handle).status, 'trial');
  eq(p.openValveTail(s, first.handle).status, 'trial');
  for (let n = 0; n < 96; n += 1) eq(p.stepValveTrial(s, first.handle).status, 'trial');
  const ready = c.issue(s, first.handle, 0);
  if (ready.status !== 'hydraulic-ready') throw new Error('No actual observed water: ' + JSON.stringify(ready));
  eq(ready.stableSamples.map(x => x.frame), [68, 84, 100]);
  capture?.(first.handle);
  return ready.handoff;
}
function terrain(p: Preview, s: Seat) {
  const r = p.terrain(s);
  if (r.status !== 'terrain') throw new Error('Expected scoped physical terrain');
  return r.chunks;
}
function compareGates(before: ReturnType<typeof terrain>, after: ReturnType<typeof terrain>) {
  const changed: number[][] = [];
  for (const old of before) {
    const now = after.find(c => c.cx === old.cx && c.cy === old.cy)!;
    let writes = 0;
    for (let i = 0; i < old.tiles.length; i += 1) {
      if (old.tiles[i] === now.tiles[i]) continue;
      const start = unpackTile(old.tiles[i]!), end = unpackTile(now.tiles[i]!);
      eq(start.obj, 351);
      eq(end.obj, 0);
      changed.push([old.cx * 16 + i % 16, old.cy * 16 + Math.floor(i / 16)]);
      writes += 1;
    }
    eq(now.version, old.version + writes, 'Unchanged chunks must keep their version');
  }
  eq(changed.sort((a, b) => a[1]! - b[1]!), [[54, 11], [57, 39]]);
}
function privateProfile(p: Preview, s: Seat) {
  const v = view(p, s);
  return { personal: v.personal, fixed: v.fixedQuest, available: v.available };
}
function receiptCount(db: SqlConnection) {
  return db.get('SELECT count(*) AS n FROM main.r2_creek_work_receipt', [])?.n;
}
function throws(run: () => unknown, reason: string) {
  let err: unknown;
  try { run(); } catch(e) { err = e; }
  ok(err instanceof Error && err.message.includes(reason), 'Expected ' + reason + ', got ' + String(err));
}

test('FND746-1 explicit installation and scope; old trusted read-only issuer and ordinary D2 mode remain without commission', () => {
  withFixture(path => {
    const db = open(path);
    try {
      let leaked = false;
      throws(() => createR2CreekBayCourierWaterPreview({ ...opts, saveEpoch: 'wrong' }, backing(db, path), () => { leaked = true; }),
        'Foreign R2 store marker');
      throws(() => createR2CreekBayCourierWaterPreview({ ...opts, waterPublishers: ['unknown'] }, backing(db, path), () => { leaked = true; }),
        'explicitly authorized');
      eq(leaked, false);
      const old = createR2CreekBayHydraulicPreview({
        ...scope, mode: 'in-process-hydraulic-preview', backend: 'memory', authorizedActors: opts.authorizedActors,
        hydraulicOperators: opts.hydraulicOperators,
      }, c => { ok(!Object.hasOwn(c, 'commission')); });
      const courier = createR2CreekBayCourierPreview({
        ...scope, mode: 'in-process-courier-preview', backend: 'memory', authorizedActors: opts.authorizedActors,
        hydraulicOperators: opts.hydraulicOperators,
      }, backing(db, path));
      const { p } = make(db, path);
      ok(!Object.hasOwn(old, 'commission') && !Object.hasOwn(courier, 'commission') && !Object.hasOwn(p, 'commission'));
      ok(p.roomId !== old.roomId && p.roomId !== courier.roomId);
      eq(receiptCount(db), 0);
    } finally { db.close(); }
  });
});

test('FND746-2 actual same-seat delivery and observed water installs true two-gate water once; second seat sees it', () => {
  withFixture(path => {
    const db = open(path);
    try {
      const { p, controller } = make(db, path);
      const a = seat(p, 'alder'), b = seat(p, 'birch');
      accept(p, a);
      eq(deliver(p, a).status, 'committed');
      observeUpper(p, b);
      eq(p.readValve(b, 'courier'), initial);
      const before = terrain(p, b), aPrivate = privateProfile(p, a), bPrivate = privateProfile(p, b);
      const handoff = measure(p, controller, a);
      eq(p.readValve(b, 'courier'), initial, 'Real candidate had not been published');
      eq(controller.commission(a, handoff, 0), approval);
      const actual = p.readValve(b, 'courier');
      eq(actual, { status: 'meter', hydraulic: { inlet: 738, split: 396, homes: 350, nursery: 343, nest: 300 } });
      eq(view(p, a).public, supplied);
      eq(view(p, b).public, supplied);
      eq(privateProfile(p, a), aPrivate);
      eq(privateProfile(p, b), bPrivate);
      const after = terrain(p, b);
      compareGates(before, after);
      eq(controller.commission(a, handoff, 0), { ...approval, status: 'replayed' });
      eq(controller.commission(b, handoff, 0), foreignHandoff);
      eq(terrain(p, b), after);
      eq(receiptCount(db), 1);
    } finally { db.close(); }
  });
});

test('FND746-3 two real deliveries and candidate trials: first wins, stale contender preserves peers, proof and world', () => {
  withFixture(path => {
    const db = open(path);
    try {
      const { p, controller } = make(db, path);
      const a = seat(p, 'alder'), b = seat(p, 'birch');
      accept(p, a); accept(p, b);
      eq(deliver(p, a).status, 'committed');
      eq(deliver(p, b).status, 'committed');
      const aWork = p.readCourierReceipts(a), bWork = p.readCourierReceipts(b);
      const aPrivate = privateProfile(p, a), bPrivate = privateProfile(p, b);
      let otherTrial!: R2CreekBayValveTrial;
      const ah = measure(p, controller, a), bh = measure(p, controller, b, trial => { otherTrial = trial; });
      const otherObserved = p.readValveTrial(b, otherTrial);
      eq(controller.commission(a, bh, 0), foreignHandoff);
      eq(controller.commission(a, ah, 0), approval);
      const good = terrain(p, b);
      eq(controller.commission(b, bh, 0), stale);
      eq(controller.commission(b, bh, 1), stale);
      eq(controller.commission(b, { ...bh }, 1), foreignHandoff);
      eq(p.readValveTrial(b, otherTrial), otherObserved, 'Stale commission did not mutate the other candidate');
      eq(controller.commission(a, ah, 0), { ...approval, status: 'replayed' });
      eq(terrain(p, b), good);
      eq(p.readCourierReceipts(a), aWork);
      eq(p.readCourierReceipts(b), bWork);
      eq(receiptCount(db), 2, 'Public action must not consume a receipt again or grant another');
      eq(privateProfile(p, a), aPrivate);
      eq(privateProfile(p, b), bPrivate);
    } finally { db.close(); }
  });
});

test('FND746-4 refused before actual handoff, stale/fake scope and failed SQL read leave live field intact; valid retry is possible', () => {
  withFixture(path => {
    const db = open(path);
    let rejectRead = false;
    const port: SqlConnection = { ...db, get(sql, args) {
      if (rejectRead && sql.includes('SELECT schema_version')) throw new Error('test interrupted owned DB read');
      return db.get(sql, args);
    } };
    try {
      const { p, controller } = make(port, path);
      const a = seat(p, 'alder');
      accept(p, a);
      straightUpper(p, a);
      eq(p.beginValveTrial(a, 'courier'), noSeal);
      walk(p, a, [42.5, 21.5], [42.5, 16.5], [28.5, 16.5]);
      eq(deliver(p, a).status, 'committed');
      const h = measure(p, controller, a);
      const before = terrain(p, a), privateBefore = privateProfile(p, a);
      eq(controller.commission(a, { ...h }, 0), foreignHandoff);
      eq(controller.commission(a, h, 3), { status: 'refresh', reason: 'STALE_PUBLIC_REV', currentPublicRev: 0 });
      rejectRead = true;
      eq(controller.commission(a, h, 0), noSeal);
      rejectRead = false;
      eq(p.readValve(a, 'courier'), initial);
      eq(terrain(p, a), before);
      eq(view(p, a).public.minimumSupply, false);
      eq(privateProfile(p, a), privateBefore);
      eq(receiptCount(db), 1);
      eq(controller.commission(a, h, 0), approval);
    } finally { db.close(); }
  });
});

test('FND746-5 same database replay from another independently installed preview never gains its local fence', () => {
  withFixture(path => {
    const left = open(path), right = open(path);
    try {
      const l = make(left, path), r = make(right, path);
      const la = seat(l.p, 'alder'), ra = seat(r.p, 'alder');
      accept(l.p, la); accept(r.p, ra);
      // Both walk with the same initially ready ledger claim from P before
      // either arrives. Only one observed commit is allowed to become local proof.
      toPost(l.p, la); toPost(r.p, ra);
      function march(p: Preview, s: Seat) {
        const start = p.beginCourierTrip(s);
        if (start.status !== 'carrying') throw new Error('Expected same ready seal before any commit');
        walk(p, s, [38.5, 45.5]);
        eq(p.checkCourierTrip(s, start.trip).status, 'checked');
        walk(p, s, [48.5, 45.5], [48.5, 34.5], [55.5, 34.5], [55.5, 27.5], [56.5, 27.5], [56.5, 21.5], [57.5, 21.5]);
        return start.trip;
      }
      const lt = march(l.p, la), rt = march(r.p, ra);
      const delivered = l.p.receiveCourierTrip(la, lt);
      if (delivered.status !== 'committed') throw new Error('Expected first actual commit');
      eq(r.p.receiveCourierTrip(ra, rt), { status: 'replayed', receipt: delivered.receipt });
      eq(r.p.beginValveTrial(ra, 'courier'), noSeal);
      const h = measure(l.p, l.controller, la);
      eq(r.controller.commission(ra, h, 0), foreignHandoff);
      eq(l.controller.commission(la, h, 0), approval);
      eq(r.p.readValve(ra, 'courier'), initial);
      eq(view(r.p, ra).public.minimumSupply, false);
      eq(receiptCount(right), 1);
    } finally { right.close(); left.close(); }
  });
});

test('FND746-6 cancel or depart U invalidates only this candidate; fresh world can read a receipt but not restore from it', () => {
  withFixture(path => {
    const db = open(path);
    try {
      const { p, controller } = make(db, path);
      const a = seat(p, 'alder');
      accept(p, a);
      eq(deliver(p, a).status, 'committed');
      let candidate!: R2CreekBayValveTrial;
      const cancelled = measure(p, controller, a, trial => { candidate = trial; });
      const prior = terrain(p, a);
      eq(p.cancelValveTrial(a, candidate), { status: 'cancelled' });
      eq(controller.commission(a, cancelled, 0), foreignHandoff);
      const h = measure(p, controller, a);
      walk(p, a, [60.5, 21.5]); // Leaves U dry operation reach through an actual road.
      eq(controller.commission(a, h, 0), foreignHandoff);
      eq(terrain(p, a), prior);
      eq(view(p, a).public.minimumSupply, false);
      eq(receiptCount(db), 1);
    } finally { db.close(); }
    const reopened = open(path);
    try {
      const { p } = make(reopened, path);
      const a = seat(p, 'alder');
      const read = p.readCourierReceipts(a);
      if (read.status !== 'courier-receipts') throw new Error('Private durable receipt unavailable');
      eq(read.receipts.length, 1);
      accept(p, a);
      straightUpper(p, a);
      eq(p.beginValveTrial(a, 'courier'), noSeal);
      eq(p.readValve(a, 'courier'), initial);
      eq(view(p, a).public.publicRev, 0);
    } finally { reopened.close(); }
  });
});

report('WS-FND-746');

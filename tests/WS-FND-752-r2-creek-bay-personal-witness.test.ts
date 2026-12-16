/** FND752: real physical D2 custody and water; actor-private in-memory CH01
 * rehearsal. No listener, file/database setup outside :memory:, grant or UI. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import {
  createR2CreekBayCourierStoryPreview, createR2CreekBayCourierWaterPreview,
  type R2CreekBayCourierStoryOptions, type R2CreekBayPreviewSeat, type R2CreekBayWaterCommissioner,
} from '../server/src/sim/r2_creek_bay_preview.ts';

const scope = {
  worldSaveId: 'creek-story-752', saveEpoch: 'e1',
  contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
} as const;
const opts: R2CreekBayCourierStoryOptions = {
  ...scope, mode: 'in-process-courier-story-preview', backend: 'memory',
  authorizedActors: ['birch', 'alder'], hydraulicOperators: ['alder'], waterPublishers: ['alder'],
};
type Preview = ReturnType<typeof createR2CreekBayCourierStoryPreview>;
type Seat = R2CreekBayPreviewSeat;
type Cell = readonly [number, number];
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const dry = { status: 'meter' as const, hydraulic: { inlet: 860, split: 315, homes: 315, nursery: 315, nest: 300 } };
const wet = { status: 'meter' as const, hydraulic: { inlet: 738, split: 396, homes: 350, nursery: 343, nest: 300 } };
const prep = (worked: 'original' | 'equivalent' | null = null, witnessed = false) => ({
  story: { prepared: true, work: worked, witnessedMinimum: witnessed },
  ledger: { preparedRoutes: ['courier'], contributedRoutes: worked === null ? [] : ['courier'], witnessedMinimum: witnessed },
});
const unstarted = {
  story: { prepared: false, work: null, witnessedMinimum: false },
  ledger: { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false },
};
const observed = (status: 'recorded' | 'unchanged' = 'recorded') => ({
  status, publicRev: 1, gauges: { homes: 350, nursery: 343 },
});

function fixture(run: (db: SqlConnection) => void) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string) => Native };
  const db = nodeSqliteConnection(new sqlite.DatabaseSync(':memory:'));
  try {
    createR2CreekBayStore(db, {
      mode: 'create-fresh', storage: { kind: 'memory' }, scope: { ...scope, chapter: 'creek-bay' }, actors: opts.authorizedActors,
      readyClaims: [
        { actorId: 'alder', claimId: 'seal-alder', revision: 3 }, { actorId: 'birch', claimId: 'seal-birch', revision: 7 },
      ],
    });
    run(db);
  } finally { db.close(); }
}
const backing = (db: SqlConnection) => ({ connection: db, storage: { kind: 'memory' as const } });
function room(db: SqlConnection) {
  let commissioner: R2CreekBayWaterCommissioner | undefined;
  const p = createR2CreekBayCourierStoryPreview(opts, backing(db), c => { commissioner = c; });
  if (!commissioner) throw new Error('Missing trusted water controller');
  const a = p.seats.find(row => row.actorId === 'alder')?.seat, b = p.seats.find(row => row.actorId === 'birch')?.seat;
  if (!a || !b) throw new Error('Missing authorized seats');
  return { p, a, b, commissioner };
}
function view(p: Preview, seat: Seat) {
  const r = p.view(seat);
  if (r.status !== 'view') throw new Error('No own physical seat');
  return r;
}
const own = (p: Preview, s: Seat) => ({ story: view(p, s).courierStory, ledger: view(p, s).personal });
function walk(p: Preview, s: Seat, ...cells: Cell[]) {
  let { x, y } = view(p, s).position;
  for (const [cx, cy] of cells) {
    const tx = cx + 0.5, ty = cy + 0.5;
    for (let i = 0; x !== tx || y !== ty; i++) {
      if (i >= 408) throw new Error('Physical walk did not reach authored cell');
      const dx = Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx === 0 ? Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y)) : 0;
      const r = p.move(s, dx, dy);
      if (r.status !== 'moved') throw new Error('Blocked physical walk: ' + x + ',' + y);
      ({ x, y } = r.position);
    }
  }
}
const toBoard = (p: Preview, s: Seat) => walk(p, s, [24, 34], [24, 20], [28, 20], [28, 16]);
function accept(p: Preview, s: Seat) {
  toBoard(p, s);
  eq(p.acceptFixedCh01(s, 'courier').status, 'accepted');
}
const toPost = (p: Preview, s: Seat) => walk(p, s, [32, 16], [32, 39], [38, 39], [38, 49]);
const boardToUpper = (p: Preview, s: Seat) => walk(p, s, [42, 16], [42, 21], [57, 21]);
const postForkToUpper = (p: Preview, s: Seat) =>
  walk(p, s, [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
function pickup(p: Preview, s: Seat) {
  toPost(p, s);
  const r = p.beginCourierTrip(s);
  if (r.status !== 'carrying') throw new Error('No authorized pickup: ' + JSON.stringify(r));
  return r.trip;
}
function toFork(p: Preview, s: Seat, trip: ReturnType<typeof pickup>) {
  walk(p, s, [38, 45]);
  eq(p.checkCourierTrip(s, trip).status, 'checked');
}
function deliver(p: Preview, s: Seat) {
  const trip = pickup(p, s);
  toFork(p, s, trip);
  postForkToUpper(p, s);
  const result = p.receiveCourierTrip(s, trip);
  if (result.status !== 'committed') throw new Error('No real private receipt: ' + JSON.stringify(result));
  return { trip, result };
}
function measure(p: Preview, s: Seat, commissioner: R2CreekBayWaterCommissioner) {
  const r = p.beginValveTrial(s, 'courier');
  if (r.status !== 'started') throw new Error('No actual D2 water trial: ' + JSON.stringify(r));
  for (let i = 0; i < 4; i++) eq(p.stepValveTrial(s, r.handle).status, 'trial');
  eq(p.openValveTail(s, r.handle).status, 'trial');
  for (let i = 0; i < 96; i++) eq(p.stepValveTrial(s, r.handle).status, 'trial');
  const ready = commissioner.issue(s, r.handle, 0);
  if (ready.status !== 'hydraulic-ready') throw new Error('Trial did not reach live-water candidate');
  eq(ready.stableSamples.map(o => o.frame), [68, 84, 100]);
  return ready.handoff;
}
function restore(p: Preview, s: Seat, c: R2CreekBayWaterCommissioner) {
  eq(c.commission(s, measure(p, s, c), 0), { status: 'commissioned', minimumSupply: true, currentPublicRev: 1 });
}
const receiptCount = (db: SqlConnection) => db.get('SELECT count(*) AS n FROM r2_creek_work_receipt', [])?.n;

test('FND752-1 explicit story seat scope; legacy water preview does not have the private recording capability', () => fixture(db => {
  const { p, a, b } = room(db);
  const old = createR2CreekBayCourierWaterPreview({ ...opts, mode: 'in-process-courier-water-preview' }, backing(db), () => {});
  ok(!Object.hasOwn(old, 'witnessCourierMinimum') && !Object.hasOwn(old, 'recordCourierWork') &&
    !Object.hasOwn(old, 'commission') && !Object.hasOwn(p, 'commission'));
  ok(old.roomId !== p.roomId);
  eq(p.witnessCourierMinimum({ ...a }), denied('FOREIGN_SEAT'));
  eq(room(db).p.recordCourierWork(a), denied('FOREIGN_SEAT'));
  for (const altered of [{ saveEpoch: 'wrong' }, { mode: 'in-process-courier-water-preview' },
    { mapVersion: 'creek-bay-graybox@1' }, { actorId: 'birch' }]) {
    let issued = false, threw = false;
    try { createR2CreekBayCourierStoryPreview({ ...opts, ...altered } as R2CreekBayCourierStoryOptions, backing(db), () => { issued = true; }); }
    catch { threw = true; }
    ok(threw && !issued);
  }
  eq(own(p, a), unstarted);
  eq(own(p, b), unstarted);
  eq(receiptCount(db), 0);
}));

test('FND752-2 actionable same-seat pickup, route delivery and direct water reading; private trial alone cannot witness', () => fixture(db => {
  const { p, a, b, commissioner } = room(db);
  eq(p.beginCourierTrip(a), denied('D2_ROUTE_REQUIRED'));
  toBoard(p, a);
  eq(p.acceptFixedCh01(a, 'repair'), denied('D2_STORY_ROUTE_UNAVAILABLE'));
  eq(p.acceptFixedCh01(a, 'courier').status, 'accepted');
  eq(p.beginCourierTrip(a), denied('D2_OUT_OF_REACH'));
  eq(own(p, a), unstarted);
  const { trip, result } = deliver(p, a);
  eq(own(p, a), prep());
  eq(p.receiveCourierTrip(a, trip), { status: 'replayed', receipt: result.receipt });
  eq(p.recordCourierWork(a), { status: 'recorded', mode: 'original' });
  eq(p.recordCourierWork(a), { status: 'unchanged', mode: 'original' });
  eq(own(p, a), prep('original'));
  eq(p.readValve(a, 'courier'), dry);
  eq(p.witnessCourierMinimum(a), denied('D2_WITNESS_WATER_UNAVAILABLE'));
  const handoff = measure(p, a, commissioner);
  eq(p.witnessCourierMinimum(a), denied('D2_WITNESS_WATER_UNAVAILABLE'));
  eq(p.readValve(a, 'courier'), dry);
  eq(commissioner.commission(a, handoff, 0).status, 'commissioned');
  eq(own(p, a), prep('original'));
  eq(own(p, b), unstarted);
  eq(p.readValve(a, 'courier'), wet);
  eq(p.witnessCourierMinimum(a), observed());
  eq(p.witnessCourierMinimum(a), observed('unchanged'));
  eq(own(p, a), prep('original', true));
  walk(p, a, [52, 21]);
  eq(p.witnessCourierMinimum(a), denied('D2_WITNESS_OUT_OF_REACH'));
  eq(own(p, a), prep('original', true));
  eq(own(p, b), unstarted);
  eq(view(p, a).available.claim, false);
  eq(receiptCount(db), 1);
}));

test('FND752-3 an in-flight second actor keeps preparation across the real public restore and makes own distinct late work', () => fixture(db => {
  const { p, a, b, commissioner } = room(db);
  accept(p, a);
  const aDone = deliver(p, a); // work not yet filed in either private ledger
  accept(p, b);
  const bTrip = pickup(p, b);
  toFork(p, b, bTrip);
  eq(own(p, b), prep());
  restore(p, a, commissioner);
  eq(own(p, a), prep());
  eq(own(p, b), prep());
  eq(p.recordCourierWork(a), { status: 'recorded', mode: 'original' }); // actual delivery time matters
  eq(p.witnessCourierMinimum(a), observed());
  const state = view(p, a).public;
  postForkToUpper(p, b);
  eq(view(p, b).public, state);
  eq(p.readValve(b, 'courier'), wet);
  eq(p.receiveCourierTrip(b, aDone.trip), denied('D2_STALE_TRIP'));
  eq(Reflect.apply(p.witnessCourierMinimum, p, [b, aDone.result.receipt, state]), denied('D2_PERSONAL_DELIVERY_REQUIRED'));
  eq(p.recordCourierWork(b), denied('D2_PERSONAL_DELIVERY_REQUIRED'));
  eq(own(p, b), prep());
  const bDone = p.receiveCourierTrip(b, bTrip);
  ok(bDone.status === 'committed' && bDone.receipt.actorId === 'birch');
  eq(p.witnessCourierMinimum(b), denied('D2_PERSONAL_NOT_READY'));
  eq(p.recordCourierWork(b), { status: 'recorded', mode: 'equivalent' });
  eq(p.beginValveTrial(b, 'courier'), denied('VALVE_OPERATOR_REQUIRED'));
  eq(p.witnessCourierMinimum(b), observed());
  eq(own(p, a), prep('original', true));
  eq(own(p, b), prep('equivalent', true));
  eq(view(p, b).public, state);
  eq(view(p, b).available.claim, false);
  eq(receiptCount(db), 2);
}));

test('FND752-4 truly later acceptance has a distinct maintenance consignment, cancellation does not consume it', () => fixture(db => {
  const { p, a, b, commissioner } = room(db);
  accept(p, a);
  deliver(p, a);
  restore(p, a, commissioner);
  eq(view(p, b).fixedQuest.status, 'available');
  eq(own(p, b), unstarted);
  accept(p, b);
  const cancelled = pickup(p, b);
  eq(p.cancelCourierTrip(b, cancelled).status, 'left-trip');
  eq(own(p, b), prep());
  eq(receiptCount(db), 1);
  const retry = p.beginCourierTrip(b);
  if (retry.status !== 'carrying') throw new Error('Own authorized seal did not survive cancellation');
  ok(retry.trip !== cancelled);
  toFork(p, b, retry.trip); postForkToUpper(p, b);
  eq(p.receiveCourierTrip(b, cancelled), denied('D2_STALE_TRIP'));
  eq(p.receiveCourierTrip(b, retry.trip).status, 'committed');
  eq(p.recordCourierWork(b), { status: 'recorded', mode: 'equivalent' });
  eq(p.witnessCourierMinimum(b), observed());
  eq(own(p, a), prep());
  eq(own(p, b), prep('equivalent', true));
  eq(view(p, b).public.publicRev, 1);
}));

test('FND752-5 even a genuine old same-actor receipt cannot reconstruct current private work from storage', () => fixture(db => {
  const old = room(db);
  accept(old.p, old.b);
  const historical = deliver(old.p, old.b).result.receipt;
  eq(old.p.recordCourierWork(old.b).status, 'recorded');
  const { p, a, b, commissioner } = room(db);
  accept(p, a); deliver(p, a); restore(p, a, commissioner);
  accept(p, b);
  boardToUpper(p, b);
  eq(p.readValve(b, 'courier'), wet);
  eq(p.readCourierReceipts(b), { status: 'courier-receipts', receipts: [historical] });
  eq(p.witnessCourierMinimum(old.b), denied('FOREIGN_SEAT'));
  eq(p.witnessCourierMinimum(b), denied('D2_PERSONAL_DELIVERY_REQUIRED'));
  eq(p.recordCourierWork(b), denied('D2_PERSONAL_DELIVERY_REQUIRED'));
  eq(own(p, b), unstarted);
  eq(own(old.p, old.b), prep('original'));
  eq(view(p, b).public.publicRev, 1);
  eq(receiptCount(db), 2);
}));

report('WS-FND-752');

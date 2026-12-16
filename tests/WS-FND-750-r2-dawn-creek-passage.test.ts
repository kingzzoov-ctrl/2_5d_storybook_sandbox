/** Engineering only. Real captive WorldSim bodies, no room or launch. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { createDawnCreekPassage, type DawnCreekPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';

const options: DawnCreekPassageOptions = {
  mode: 'in-process-dawn-creek@1', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  townVersion: 'dawn-town-first-shift@1', creekVersion: 'creek-bay-graybox@2',
  worldSaveId: 'r2-passage-750', saveEpoch: 'epoch-1',
  authorizedActors: ['reed', 'birch'], hydraulicOperators: ['birch'], // reverse of sorted #738 seats
};
type Member = ReturnType<typeof createDawnCreekPassage>[number];
type Visit = ReturnType<Member['current']>;
type Home = Extract<Visit, { area: 'dawn-town' }>;
type Bay = Extract<Visit, { area: 'creek-bay' }>;
type Cell = readonly [number, number];
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const stale = denied('stale-visit');
const noGate = denied('gate-unavailable');
const empty = { status: 'courier-receipts' as const, receipts: [] };
function fixture(run: (a: Member, b: Member, db: SqlConnection) => void) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const lib = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string) => Native };
  const connection = nodeSqliteConnection(new lib.DatabaseSync(':memory:'));
  try {
    createR2CreekBayStore(connection, {
      mode: 'create-fresh', storage: { kind: 'memory' }, actors: options.authorizedActors,
      scope: {
        contentKey: options.contentKey, chapter: 'creek-bay', mapVersion: options.creekVersion,
        worldSaveId: options.worldSaveId, saveEpoch: options.saveEpoch,
      },
      readyClaims: [{ actorId: 'reed', claimId: 'seal-reed', revision: 4 }],
    });
    const [a, b] = createDawnCreekPassage(options, connection);
    eq([a.actorId, b.actorId], ['reed', 'birch']);
    run(a, b, connection);
  } finally { connection.close(); }
}
function home(m: Member): Home {
  const port = m.current();
  if (port.area !== 'dawn-town') throw new Error('Expected Dawn Town');
  return port;
}
function bay(m: Member): Bay {
  const port = m.current();
  if (port.area !== 'creek-bay') throw new Error('Expected Creek Bay');
  return port;
}
function view<V extends Visit>(port: V) {
  const r = port.view();
  if (r.status !== 'view' || !r.position) throw new Error('Missing acting body');
  return r;
}
function walk(port: Visit, ...cells: Cell[]) {
  let { x, y } = view(port).position!;
  for (const [cx, cy] of cells) {
    const xx = cx + 0.5, yy = cy + 0.5;
    for (let count = 0; x !== xx || y !== yy; count++) {
      if (count > 180) throw new Error('Failed to reach landmark');
      const dx = Math.sign(xx - x) * Math.min(0.25, Math.abs(xx - x));
      const dy = dx === 0 ? Math.sign(yy - y) * Math.min(0.25, Math.abs(yy - y)) : 0;
      const r = port.move(dx, dy);
      if (r.status !== 'moved' || !r.position) throw new Error('Walk blocked at ' + x + ',' + y);
      x = r.position.x;
      y = r.position.y;
    }
    eq(view(port).position, { x: xx, y: yy, z: 0 });
  }
}
function signed(t: Home, route: 'workshop' | 'postal' = 'workshop') {
  walk(t, [10, 12], [9, 11]);
  eq(t.readBucket().status, 'observed-empty-fountain');
  walk(t, [10, 12]);
  eq(t.chooseShift(route).status, 'chosen');
  walk(t, [10, 5]);
  if (route === 'postal') walk(t, [25, 5]);
  eq(t.takeShift(), { status: 'checked-out', route });
  if (route === 'workshop') {
    eq(t.operateLever('set-stop').status, 'practice-jig');
    eq(t.operateLever('press').status, 'practice-jig');
  } else walk(t, [25, 16], [16, 16]);
  eq(t.finishShift().status, 'first-shift-complete');
  if (route === 'workshop') walk(t, [25, 5]);
  walk(t, [25, 16]);
  eq(t.verifyLamp().status, 'observed-return-lamp');
  walk(t, [10, 16], [10, 12], [4, 12]);
  eq(t.prepare(), denied('bookmark-required'));
  eq(t.sign(), { status: 'personal-bookmark' });
  eq(t.prepare(), noGate); // signing at the board is not exiting the town
}
function ready(port: Visit) {
  const r = port.prepare();
  if (r.status !== 'ready') throw new Error('Cannot cross: ' + r.reason);
  return r;
}
function enter(m: Member, route: 'workshop' | 'postal' = 'workshop') {
  const t = home(m);
  signed(t, route);
  walk(t, [2, 12]);
  eq(ready(t).cross(), { status: 'crossed', destination: 'creek-bay' });
  return bay(m);
}
function atBoard(c: Bay) {
  walk(c, [6, 34], [24, 34], [24, 20], [28, 20], [28, 16]);
}
function leaveBoard(c: Bay) {
  walk(c, [28, 20], [24, 20], [24, 34], [6, 34]);
}
function post(c: Bay) {
  walk(c, [32, 16], [32, 39], [38, 39], [38, 49]);
}

test('FND750-1 installer rejects drift, foreign scope and unknown authority; never edits the roster', () => fixture((a, b, db) => {
  const before = db.all('SELECT * FROM r2_creek_custody', []);
  for (const patch of [
    { mode: 'in-process-preview' }, { backend: 'file' }, { contentKey: 'other' },
    { townVersion: 'old' }, { creekVersion: 'creek-bay-graybox@1' }, { saveEpoch: 'other' },
    { worldSaveId: 'other' }, { authorizedActors: ['birch', 'birch'] }, { authorizedActors: ['birch'] },
    { hydraulicOperators: ['foreign'] }, { bookmark: true }, { actorId: 'reed' }, { position: [2, 12] },
  ]) {
    let threw = false;
    try { createDawnCreekPassage({ ...options, ...patch } as DawnCreekPassageOptions, db); }
    catch { threw = true; }
    ok(threw, 'Accepted bad installer ' + JSON.stringify(patch));
  }
  eq(db.all('SELECT * FROM r2_creek_custody', []), before);
  eq(db.all('SELECT * FROM r2_creek_work_receipt', []), []);
  eq([home(a).area, home(b).area], ['dawn-town', 'dawn-town']);
}));

test('FND750-2 private gate requires the actual signed shift; changing a readback or supplying an actor cannot help', () => fixture((a, b) => {
  const t = home(a), other = home(b);
  for (const key of ['seat', 'seats', 'bookmark', 'acceptCourier', 'world', 'connection', 'issuer']) ok(!(key in t));
  eq(t.sign(), denied('wrong-stage'));
  eq(t.move(9, 0), denied('invalid-probe'));
  walk(t, [2, 12]);
  eq(t.prepare(), denied('bookmark-required'));
  const readback = view(other);
  Object.assign(readback, { bookmarkSigned: true, firstShift: 'postal', visitedLamp: true });
  Object.assign(readback.position!, { x: 2.5, y: 12.5 });
  walk(t, [4, 12]);
  signed(t);
  walk(t, [2, 12]);
  walk(other, [2, 12]);
  eq(Reflect.apply(other.prepare, t, ['reed', { bookmarkSigned: true }, { x: 2.5, y: 12.5 }]), denied('bookmark-required'));
  eq(ready(t).cross().status, 'crossed');
  eq(other.prepare(), denied('bookmark-required'));
  const s = other.view();
  ok(s.status === 'view' && !s.bookmarkSigned && !s.sawBucket && !s.firstShift);
  eq(t.prepare(), stale);
}));

test('FND750-3 single pending operation, cancel and retry, old tickets cannot release a later lock or switch a later visit', () => fixture(a => {
  const t = home(a);
  signed(t, 'postal');
  walk(t, [2, 12]);
  const before = t.view();
  const cancelled = ready(t);
  ok(ready(t) === cancelled);
  eq(t.move(0.25, 0), denied('passage-pending'));
  eq(t.sign(), denied('passage-pending'));
  eq(cancelled.cancel(), { status: 'cancelled' });
  eq(t.view(), before);
  const first = ready(t);
  eq(cancelled.cancel(), { status: 'cancelled' });
  eq(cancelled.cross(), denied('cancelled'));
  ok(ready(t) === first);
  const out = first.cross();
  eq(out, { status: 'crossed', destination: 'creek-bay' });
  eq(first.cross(), out);
  eq(first.cancel(), denied('already-crossed'));
  const c = bay(a);
  eq(t.move(0.25, 0), stale);
  eq(t.view(), stale);
  eq(view(c).position, { x: 0.5, y: 34.5, z: 0 });
  const back = ready(c);
  eq(back.cancel().status, 'cancelled');
  eq(view(c).position, { x: 0.5, y: 34.5, z: 0 });
  eq(ready(c).cross(), { status: 'crossed', destination: 'dawn-town' });
  eq(c.view(), stale);
  eq(c.move(0.25, 0), stale);
  eq(c.acceptCourier(), stale);
  eq(c.receipts(), stale);
  const next = home(a);
  ok(next !== t);
  eq(next.view(), before);
  eq(t.prepare(), stale);
  eq(first.cross(), out);
  ok(home(a) === next);
  eq(ready(next).cross().status, 'crossed');
  eq(c.prepare(), stale);
  ok(bay(a) !== c);
}));

test('FND750-4 actual M acceptance survives W0 return; late second member still needs an independent choice', () => fixture((a, b) => {
  const c = enter(a);
  eq(c.acceptCourier(), denied('FIXED_BOARD_OUT_OF_REACH'));
  eq(c.receipts(), empty);
  eq(c.move(20, 0), denied('INVALID_PROBE'));
  atBoard(c);
  eq(c.acceptCourier().status, 'accepted');
  eq(c.prepare(), noGate);
  const before = c.view();
  const other = enter(b, 'postal');
  atBoard(other);
  const late = other.view();
  ok(late.status === 'view' && late.actorId === 'birch' && late.fixedQuest.status === 'available');
  eq(c.view(), before);
  leaveBoard(c);
  eq(c.prepare(), noGate); // W is NOT W0.
  walk(c, [0, 34]);
  eq(ready(c).cross().status, 'crossed');
  const returned = home(a);
  eq(view(returned).position, { x: 2.5, y: 12.5, z: 0 });
  walk(returned, [4, 12]);
  eq(returned.prepare(), noGate);
  walk(returned, [2, 12]);
  eq(ready(returned).cross().status, 'crossed');
  const again = bay(a);
  const state = again.view();
  ok(state.status === 'view' && state.actorId === 'reed' && state.fixedQuest.status === 'accepted' &&
    state.fixedQuest.route === 'courier');
  eq(other.view(), late);
  eq(other.acceptCourier().status, 'accepted');
  post(other);
  eq(other.collect(), denied('D2_NO_READY_SEAL'));
  eq(other.receipts(), empty);
  atBoard(again);
  eq(again.acceptCourier().status, 'unchanged');
}));

test('FND750-5 real P/J/U handoff, cancel and replay; the private receipt survives return, not shared progress', () => fixture((a, b, db) => {
  const c = enter(a, 'postal');
  const other = enter(b);
  atBoard(c);
  eq(c.acceptCourier().status, 'accepted');
  post(c);
  eq(c.collect(), { status: 'carrying', next: 'post-fork' });
  eq(c.receive(), denied('D2_WRONG_STAGE'));
  eq(c.cancelTrip().status, 'left-trip');
  eq(c.check(), denied('D2_STALE_TRIP'));
  eq(c.collect().status, 'carrying');
  walk(c, [38, 45]);
  eq(c.check().status, 'checked');
  eq(c.receive(), denied('D2_OUT_OF_REACH'));
  walk(c, [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
  const r = c.receive();
  if (r.status !== 'committed') throw new Error('Expected private delivery');
  eq([r.receipt.actorId, r.receipt.claimId, r.receipt.consumedCustodyRev], ['reed', 'seal-reed', 5]);
  eq(c.receive(), { status: 'replayed', receipt: r.receipt });
  const receipt = { status: 'courier-receipts' as const, receipts: [r.receipt] };
  eq(c.receipts(), receipt);
  eq(other.receipts(), empty);
  const result = c.view();
  ok(result.status === 'view' && !result.public.minimumSupply && result.public.publicRev === 0 &&
    !result.personal.witnessedMinimum && !result.personal.contributedRoutes.length &&
    !result.personal.preparedRoutes.length && !result.available.claim && !result.available.waterCompletion);
  for (const key of ['startTrial', 'beginValveTrial', 'commission', 'reward', 'water', 'seat', 'store', 'trip']) ok(!(key in c));
  eq(c.prepare(), noGate);
  walk(c, [42, 21], [42, 16], [28, 16]);
  leaveBoard(c);
  walk(c, [0, 34]);
  eq(ready(c).cross().status, 'crossed');
  eq(c.receive(), stale);
  eq(ready(home(a)).cross().status, 'crossed');
  eq(bay(a).receipts(), receipt);
  eq(other.receipts(), empty);
  eq(db.all('SELECT stage,revision FROM r2_creek_custody', []), [{ stage: 'consumed', revision: 5 }]);
  eq(db.all('SELECT actor_id FROM r2_creek_work_receipt', []), [{ actor_id: 'reed' }]);
}));

test('FND750-6 simultaneous departures and a cancelled town job stay personal', () => fixture((a, b) => {
  const one = home(a), two = home(b);
  walk(two, [10, 12], [9, 11]);
  eq(two.readBucket().status, 'observed-empty-fountain');
  walk(two, [10, 12]);
  eq(two.chooseShift('workshop').status, 'chosen');
  walk(two, [10, 5]);
  eq(two.takeShift().status, 'checked-out');
  eq(two.operateLever('set-stop').status, 'practice-jig');
  eq(two.returnShift().status, 'returned-unconsumed');
  eq(two.finishShift(), denied('stale-shift'));
  eq(two.prepare(), denied('bookmark-required'));
  signed(one);
  walk(one, [2, 12]);
  const queued = ready(one);
  signed(two, 'postal');
  walk(two, [2, 12]);
  const other = ready(two);
  ok(other !== queued);
  eq(queued.cross().status, 'crossed');
  eq(two.move(0.25, 0), denied('passage-pending'));
  eq(other.cancel().status, 'cancelled');
  walk(two, [4, 12]);
  eq(queued.cross().status, 'crossed');
  ok(home(b) === two);
  eq(view(bay(a)).position, { x: 0.5, y: 34.5, z: 0 });
  eq(view(two).position, { x: 4.5, y: 12.5, z: 0 });
  const snapshot = two.view();
  ok(snapshot.status === 'view' && snapshot.firstShift === 'postal' && snapshot.bookmarkSigned);
}));

report('WS-FND-750');

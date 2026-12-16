/** WS-FND-734: real in-process seat/candidate attachment, no network,
 * listener, storage, full game start, player experience or story grant. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createR2CreekBayPreview, createR2CreekBayHydraulicPreview,
  type R2CreekBayHydraulicPreviewOptions, type R2CreekBayPreviewSeat, type R2CreekBayValveTrial,
} from '../server/src/sim/r2_creek_bay_preview.ts';
import { R2_FIXED_CREEK_BAY_ID } from '../server/src/quests/r2_fixed_quest.ts';
import {
  createCreekBayHydraulicTrial, CREEK_BAY_HYDRAULIC_MAP_VERSION,
} from '../server/src/world/chapters/creek_bay_hydraulics.ts';
import { FluidField } from '../server/src/world/fluid.ts';
import { type R2Ch01Route } from '../server/src/quests/r2_ch01_progress.ts';

const scope: R2CreekBayHydraulicPreviewOptions = {
  mode: 'in-process-hydraulic-preview', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION, worldSaveId: 'creek-bay-valve-preview', saveEpoch: 'epoch-a',
  authorizedActors: ['alder', 'birch'], hydraulicOperators: ['alder', 'birch'],
};
type Preview = ReturnType<typeof createR2CreekBayHydraulicPreview>;
type Seat = R2CreekBayPreviewSeat;
type Handle = R2CreekBayValveTrial;
const initialMeter = { status: 'meter', hydraulic: { inlet: 860, split: 315, homes: 315, nursery: 315, nest: 300 } } as const;
const foreign = { status: 'denied', reason: 'FOREIGN_SEAT' } as const;
const stale = { status: 'denied', reason: 'STALE_VALVE_TRIAL' } as const;
const wrongPhase = { status: 'denied', reason: 'VALVE_TRIAL_PHASE' } as const;

function view(p: Preview, s: Seat) {
  const value = p.view(s);
  if (value.status !== 'view') throw new Error('Expected real seat and board profile');
  return value;
}
function walk(p: Preview, s: Seat, ...points: [number, number][]) {
  let { x, y } = view(p, s).position;
  for (const [tx, ty] of points) {
    while (x !== tx || y !== ty) {
      const dx = 0.25 * Math.sign(tx - x), dy = 0.25 * Math.sign(ty - y);
      ok(dx === 0 || dy === 0, 'Test route must be orthogonal');
      const read = p.move(s, dx, dy);
      eq(read.status, 'moved', 'Real body step at ' + x + ',' + y);
      x += dx;
      y += dy;
    }
  }
  eq(view(p, s).position, { x, y, z: 0 });
}
function reachBoard(p: Preview, s: Seat) {
  walk(p, s, [24.5, 34.5], [24.5, 20.5], [28.5, 20.5], [28.5, 16.5]);
}
function reachUpper(p: Preview, s: Seat) {
  walk(p, s, [42.5, 16.5], [42.5, 21.5], [56.5, 21.5]);
}
function consent(p: Preview, s: Seat, route: R2Ch01Route) {
  reachBoard(p, s);
  eq(p.acceptFixedCh01(s, route), { status: 'accepted', fixedQuest: { status: 'accepted', questId: R2_FIXED_CREEK_BAY_ID, route } });
}
function start(p: Preview, s: Seat, route: R2Ch01Route) {
  const r = p.beginValveTrial(s, route);
  if (r.status !== 'started') throw new Error('Expected own in-range operator trial: ' + JSON.stringify(r));
  return r;
}
function trial(p: Preview, s: Seat, h: Handle) {
  const r = p.readValveTrial(s, h);
  if (r.status !== 'trial') throw new Error('Expected own current trial: ' + JSON.stringify(r));
  return r.hydraulic;
}
function step(p: Preview, s: Seat, h: Handle) {
  const r = p.stepValveTrial(s, h);
  if (r.status !== 'trial') throw new Error('Expected exactly one real step: ' + JSON.stringify(r));
  return r.hydraulic;
}
function reachSourceReady(p: Preview, s: Seat, h: Handle) {
  let r = trial(p, s, h);
  for (let i = 0; i < 64 && r.phase === 'source-flow'; i += 1) r = step(p, s, h);
  eq(r.phase, 'source-ready', JSON.stringify(r));
  return r;
}
function converge(p: Preview, s: Seat, h: Handle) {
  eq(p.openValveTail(s, h).status, 'trial');
  let r = trial(p, s, h);
  for (let i = 0; i < 448 && r.phase === 'tail-flow'; i += 1) r = step(p, s, h);
  eq(r.phase, 'observed', JSON.stringify(r));
  return r;
}
function outOfStory(p: Preview, s: Seat) {
  const v = view(p, s);
  eq(v.public, { publicRev: 0, minimumSupply: false, supplyRoute: null, homeWheel: false, postFerry: false, firstService: null });
  eq(v.personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
  eq(v.available, { waterCompletion: false, economy: false, claim: false });
  ok(!Object.hasOwn(v, 'trials') && !Object.hasOwn(v, 'proof'));
}

test('FND734-1 explicit @2 and installed operator only; @1 has no trial API and is not accepted as @2', () => {
  const invalid: readonly object[] = [
    { mode: 'in-process-preview' }, { backend: 'sqlite' }, { mapVersion: 'creek-bay-graybox@1' },
    { hydraulicOperators: [] }, { hydraulicOperators: ['other'] }, { hydraulicOperators: ['alder', 'alder'] },
    { authority: true }, { proof: true }, { dbPath: 'legacy.db' },
  ];
  for (const override of invalid) {
    let raised = false;
    try { createR2CreekBayHydraulicPreview({ ...scope, ...override }); }
    catch { raised = true; }
    ok(raised);
  }
  let inherited = false;
  try { createR2CreekBayHydraulicPreview(Object.create(scope)); }
  catch { inherited = true; }
  ok(inherited, 'Explicit install properties cannot be inherited');
  const p = createR2CreekBayHydraulicPreview(scope);
  const old = createR2CreekBayPreview({
    mode: 'in-process-preview', backend: 'memory', contentKey: scope.contentKey, mapVersion: 'creek-bay-graybox@1',
    worldSaveId: scope.worldSaveId, saveEpoch: scope.saveEpoch, authorizedActors: scope.authorizedActors,
  });
  ok(!Object.hasOwn(old, 'beginValveTrial') && !Object.hasOwn(old, 'readValve'));
  ok(p.roomId !== old.roomId);
  eq(p.view(old.seats[0]!.seat), foreign);
  eq(old.view(p.seats[0]!.seat), foreign);
});

test('FND734-2 actual dry apron and own accepted route are required; an ordinary seat only reads the meter', () => {
  const p = createR2CreekBayHydraulicPreview({ ...scope, hydraulicOperators: ['alder'] });
  const [a, b] = p.seats.map(s => s.seat);
  eq(p.beginValveTrial(a!, 'repair'), { status: 'denied', reason: 'VALVE_ROUTE_REQUIRED' });
  eq(p.readValve(a!, 'repair'), { status: 'denied', reason: 'VALVE_OUT_OF_REACH' });
  consent(p, a!, 'repair');
  eq(p.beginValveTrial(a!, 'repair'), { status: 'denied', reason: 'VALVE_OUT_OF_REACH' });
  reachUpper(p, a!);
  eq(p.beginValveTrial(a!, 'courier'), { status: 'denied', reason: 'VALVE_ROUTE_REQUIRED' });
  walk(p, a!, [59.5, 21.5]); // Still 2 cells from the courier plate, but outside its 5x5 U apron.
  eq(p.readValve(a!, 'courier'), { status: 'denied', reason: 'VALVE_OUT_OF_REACH' });
  walk(p, a!, [56.5, 21.5]);
  eq(p.readValve(a!, 'repair'), initialMeter);
  eq(view(p, b!).fixedQuest, { status: 'available', questId: R2_FIXED_CREEK_BAY_ID });
  consent(p, b!, 'repair');
  reachUpper(p, b!);
  eq(p.readValve(b!, 'repair'), initialMeter);
  eq(p.beginValveTrial(b!, 'repair'), { status: 'denied', reason: 'VALVE_OPERATOR_REQUIRED' });
  eq(start(p, a!, 'repair').hydraulic.sourceGate, { at: [51, 11], object: 0, amount: 0 });
  outOfStory(p, a!);
  outOfStory(p, b!);
});

test('FND734-3 seated repair: actual ordered gates and single frames, read-only samples, no publication', () => {
  const p = createR2CreekBayHydraulicPreview(scope);
  const [a, b] = p.seats.map(s => s.seat);
  consent(p, a!, 'repair');
  reachUpper(p, a!);
  const live = p.terrain(a!);
  const { handle, hydraulic } = start(p, a!, 'repair');
  eq([hydraulic.phase, hydraulic.frame, hydraulic.tailGate.object], ['source-flow', 0, 351]);
  eq(p.openValveTail(a!, handle), wrongPhase);
  eq(trial(p, a!, handle), hydraulic, 'reading does not advance a single simulation frame');
  const first = Reflect.apply(p.stepValveTrial, p, [a!, handle, 100_000, { proof: true }]);
  eq(first.status, 'trial');
  eq(first.hydraulic.frame, 1, 'no caller count, fake clock or proof is accepted');
  ok(first.hydraulic.sourceGate.amount > 0, 'The cloned engine actually moved water into the opened plug');
  const afterSource = reachSourceReady(p, a!, handle);
  eq(afterSource.frame, 4);
  eq(afterSource.tailGate.object, 351);
  eq(p.stepValveTrial(a!, handle), wrongPhase, 'Manual tail opening is required; no timer continues it');
  const result = converge(p, a!, handle);
  eq([result.sourceGate.object, result.tailGate.object, result.totalMilli], [0, 0, 117595]);
  eq(result.stableSamples.map(s => s.frame), [68, 84, 100]);
  eq([result.lastReading.homes, result.lastReading.nursery], [350, 343]);
  Reflect.set(result.stableSamples[0]!, 'homes', -5);
  eq(trial(p, a!, handle).stableSamples[0]!.homes, 336, 'Nested samples are defensive copies');
  eq(p.readValve(a!, 'repair'), initialMeter);
  eq(p.terrain(b!), live, 'Even successful private observations write no live valve tiles');
  outOfStory(p, a!);
  outOfStory(p, b!);
  eq(view(p, b!).fixedQuest, { status: 'available', questId: R2_FIXED_CREEK_BAY_ID });
  ok(!Object.hasOwn(p, 'publishValveTrial'));
});

test('FND734-4 concurrent personal trials: foreign, copied, cancelled and walked-away handles do not touch a peer', () => {
  const p = createR2CreekBayHydraulicPreview(scope);
  const same = createR2CreekBayHydraulicPreview(scope);
  const other = createR2CreekBayHydraulicPreview({ ...scope, saveEpoch: 'epoch-b' });
  const [a, b] = p.seats.map(s => s.seat);
  consent(p, a!, 'repair');
  consent(p, b!, 'courier');
  reachUpper(p, a!);
  reachUpper(p, b!);
  const live = p.terrain(a!);
  const ah = start(p, a!, 'repair').handle, bh = start(p, b!, 'courier').handle;
  for (const spy of [b!, same.seats[0]!.seat, other.seats[0]!.seat, { ...a! }]) {
    eq(p.readValveTrial(spy, ah), spy === b ? stale : foreign);
  }
  eq(p.openValveTail(b!, ah), stale);
  eq(p.cancelValveTrial(b!, ah), stale);
  eq(p.stepValveTrial(a!, { ...ah }), stale);
  eq(p.readValveTrial(a!, bh), stale);
  const before = reachSourceReady(p, b!, bh);
  eq(p.cancelValveTrial(a!, ah), { status: 'cancelled' });
  eq(p.readValveTrial(a!, ah), stale);
  eq(trial(p, b!, bh), before);
  const waiting = start(p, a!, 'repair').handle;
  eq(p.stepValveTrial(a!, ah), stale);
  walk(p, a!, [59.5, 21.5]);
  eq(p.readValveTrial(a!, waiting), stale);
  eq(p.stepValveTrial(a!, waiting), stale);
  eq(trial(p, b!, bh), before);
  const done = converge(p, b!, bh);
  eq(done.stableSamples.map(s => s.frame), [68, 84, 100]);
  eq([done.lastReading.homes, done.lastReading.nursery], [350, 343]);
  eq(view(p, a!).fixedQuest, { status: 'accepted', questId: R2_FIXED_CREEK_BAY_ID, route: 'repair' });
  eq(view(p, b!).fixedQuest, { status: 'accepted', questId: R2_FIXED_CREEK_BAY_ID, route: 'courier' });
  eq(p.terrain(a!), live);
  outOfStory(p, a!);
  outOfStory(p, b!);
});

test('FND734-5 ecology at actual D dam can observe water, without boss, campaign completion or materials', () => {
  const p = createR2CreekBayHydraulicPreview(scope);
  const a = p.seats[0]!.seat;
  consent(p, a, 'ecology');
  reachUpper(p, a);
  eq(p.beginValveTrial(a, 'ecology'), { status: 'denied', reason: 'VALVE_OUT_OF_REACH' });
  walk(p, a, [62.5, 21.5], [62.5, 25.5], [74.5, 25.5], [74.5, 29.5]);
  eq(p.readValve(a, 'ecology'), initialMeter);
  const { handle, hydraulic } = start(p, a, 'ecology');
  eq(hydraulic.sourceGate.at, [55, 8]);
  reachSourceReady(p, a, handle);
  const result = converge(p, a, handle);
  eq(result.stableSamples.map(s => s.frame), [68, 84, 100]);
  eq([result.lastReading.homes, result.lastReading.nursery], [349, 342]);
  eq(result.lastReading.nest, new Array(9).fill(300));
  eq(p.readValve(a, 'ecology'), initialMeter);
  outOfStory(p, a);
});

test('FND734-6 engineering baseline failure rejects a real non-authored field without writing it', () => {
  const dry = new FluidField(96, 96);
  const r = createCreekBayHydraulicTrial({
    mode: 'in-process-hydraulics', backend: 'memory', contentKey: scope.contentKey,
    mapVersion: scope.mapVersion, worldSaveId: scope.worldSaveId, saveEpoch: scope.saveEpoch, route: 'repair',
  }, dry);
  if (r === null) throw new Error('Expected a local candidate, not any network authorization');
  eq(r.openSource(), false);
  eq([r.read().phase, r.read().fault, r.read().sourceGate.object, r.read().frame], ['inconclusive', 'safety', 351, 0]);
  eq([dry.total(), dry.activeCount], [0, 0]);
});

report('WS-FND-734');

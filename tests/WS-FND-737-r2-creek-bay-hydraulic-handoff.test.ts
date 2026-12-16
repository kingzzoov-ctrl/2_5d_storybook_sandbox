/** FND737: private, current hydraulic evidence only. No route-work authority. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createR2CreekBayHydraulicPreview, createR2CreekBayPreview,
  type R2CreekBayHydraulicHandoff, type R2CreekBayHydraulicHandoffIssuer, type R2CreekBayHydraulicPreviewOptions,
  type R2CreekBayPreviewSeat, type R2CreekBayValveTrial,
} from '../server/src/sim/r2_creek_bay_preview.ts';
import type { R2Ch01Route } from '../server/src/quests/r2_ch01_progress.ts';

const options: R2CreekBayHydraulicPreviewOptions = {
  mode: 'in-process-hydraulic-preview', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  mapVersion: 'creek-bay-graybox@2', worldSaveId: 'creek-bay-handoff', saveEpoch: 'epoch-1',
  authorizedActors: ['alder', 'birch'], hydraulicOperators: ['alder', 'birch'],
};
type Preview = ReturnType<typeof createR2CreekBayHydraulicPreview>;
type Seat = R2CreekBayPreviewSeat;
type Trial = R2CreekBayValveTrial;
type Ready = Extract<ReturnType<R2CreekBayHydraulicHandoffIssuer['read']>, { status: 'hydraulic-ready' }>;
const staleHandoff = { status: 'denied', reason: 'STALE_HYDRAULIC_HANDOFF' } as const;
const foreign = { status: 'denied', reason: 'FOREIGN_SEAT' } as const;
const wrongPhase = { status: 'denied', reason: 'VALVE_TRIAL_PHASE' } as const;
const staleRev = { status: 'refresh', reason: 'STALE_PUBLIC_REV', currentPublicRev: 0 } as const;

function rig(overrides: Partial<R2CreekBayHydraulicPreviewOptions> = {}) {
  const capture: { issuer?: R2CreekBayHydraulicHandoffIssuer } = {};
  const p = createR2CreekBayHydraulicPreview({ ...options, ...overrides }, issuer => { capture.issuer = issuer; });
  if (!capture.issuer) throw new Error('The assembler did not receive its issuer');
  return { p, issuer: capture.issuer, a: p.seats[0]!.seat, b: p.seats[1]!.seat };
}

function ownView(p: Preview, s: Seat) {
  const view = p.view(s);
  if (view.status !== 'view') throw new Error('Expected an authentic seat view');
  return view;
}
function walk(p: Preview, s: Seat, ...points: [number, number][]) {
  let { x, y } = ownView(p, s).position;
  for (const [targetX, targetY] of points) {
    while (x !== targetX || y !== targetY) {
      const dx = Math.sign(targetX - x) / 4, dy = Math.sign(targetY - y) / 4;
      if (dx !== 0 && dy !== 0) throw new Error('Expected an orthogonal authored route');
      const next = p.move(s, dx, dy);
      if (next.status !== 'moved') throw new Error('Expected a clear road to the valve');
      x += dx;
      y += dy;
    }
  }
}
function consentAndReach(p: Preview, s: Seat, route: R2Ch01Route) {
  walk(p, s, [24.5, 34.5], [24.5, 20.5], [28.5, 20.5], [28.5, 16.5]);
  eq(p.acceptFixedCh01(s, route).status, 'accepted');
  walk(p, s, [42.5, 16.5], [42.5, 21.5], [56.5, 21.5]);
}
function start(p: Preview, s: Seat, route: R2Ch01Route): Trial {
  const trial = p.beginValveTrial(s, route);
  if (trial.status !== 'started') throw new Error('Expected a legal trial at the dry control');
  return trial.handle;
}
function advance(p: Preview, s: Seat, handle: Trial, phase: 'source-flow' | 'tail-flow', limit: number) {
  const initial = p.readValveTrial(s, handle);
  if (initial.status !== 'trial') throw new Error('Expected own active trial');
  let reading = initial.hydraulic;
  for (let n = 0; n < limit && reading.phase === phase; n += 1) {
    const stepped = p.stepValveTrial(s, handle);
    if (stepped.status !== 'trial') throw new Error('Expected own trial step');
    reading = stepped.hydraulic;
  }
  return reading;
}
function observe(p: Preview, s: Seat, handle: Trial) {
  eq(advance(p, s, handle, 'source-flow', 64).phase, 'source-ready');
  eq(p.openValveTail(s, handle).status, 'trial');
  const observation = advance(p, s, handle, 'tail-flow', 448);
  eq(observation.phase, 'observed');
  return observation;
}
function ready(result: ReturnType<R2CreekBayHydraulicHandoffIssuer['read']>): Ready {
  if (result.status !== 'hydraulic-ready') throw new Error('Expected real current hydraulic evidence');
  return result;
}

test('FND737-1 the in-process assembler holds issuance, separate from @2 views and the old @1 entry', () => {
  const { p, issuer, a } = rig();
  ok(Object.isFrozen(issuer));
  ok(!Object.hasOwn(p, 'issue') && !Object.hasOwn(p, 'read') && !Object.hasOwn(p, 'issuer'));
  const untrusted = ownView(p, a);
  ok(!Object.hasOwn(untrusted, 'issuer') && !Object.hasOwn(untrusted, 'handoff'));
  const { hydraulicOperators: _, ...base } = options;
  const old = createR2CreekBayPreview({ ...base, mode: 'in-process-preview', mapVersion: 'creek-bay-graybox@1' });
  ok(!Object.hasOwn(old, 'issue') && !Object.hasOwn(old, 'read') && !Object.hasOwn(old, 'beginValveTrial'));
  eq(issuer.issue(old.seats[0]!.seat, {} as Trial, 0), foreign);
});

test('FND737-2 forged UI observations and genuine partial flow cannot become a handoff', () => {
  const { p, issuer, a } = rig();
  consentAndReach(p, a, 'repair');
  const trial = start(p, a, 'repair');
  eq(issuer.issue(a, trial, 0), wrongPhase);
  const source = advance(p, a, trial, 'source-flow', 64);
  eq(source.phase, 'source-ready');
  ok(Reflect.set(source, 'phase', 'observed'));
  eq(issuer.issue(a, { ...trial }, 0), { status: 'denied', reason: 'STALE_VALVE_TRIAL' });
  eq(issuer.issue(a, trial, 0), wrongPhase, 'Changing the projection never changes the engine');
  eq(p.openValveTail(a, trial).status, 'trial');
  eq(issuer.issue(a, trial, 0), wrongPhase);
});

test('FND737-3 completed real T1/T2/T3 creates only hydraulic evidence with current scoped revision', () => {
  const { p, issuer, a, b } = rig();
  consentAndReach(p, a, 'repair');
  const beforeA = ownView(p, a), beforeB = ownView(p, b);
  const installed = p.readValve(a, 'repair');
  const terrain = p.terrain(a);
  const trial = start(p, a, 'repair');
  const actual = observe(p, a, trial);
  eq(issuer.issue(a, trial, -1), { status: 'denied', reason: 'INVALID_HYDRAULIC_REV' });
  eq(issuer.issue(a, trial, 1), staleRev);
  const handoff = ready(issuer.issue(a, trial, 0));
  eq(handoff.scope, p.scope);
  eq(handoff.chapter, 'creek-bay');
  eq(handoff.route, 'repair');
  eq(handoff.expectedPublicRev, 0);
  eq(handoff.sourceTransfer, actual.sourceTransfer);
  eq(handoff.downstreamTransfer, actual.downstreamTransfer);
  eq(handoff.stableSamples.map(s => s.frame), [68, 84, 100]);
  eq(handoff.stableSamples, actual.stableSamples);
  eq(handoff.totalMilli, 117_595);
  eq(handoff.installedGauges, { inlet: 860, split: 315, homes: 315, nursery: 315, nest: 300 });
  eq(handoff.pending, 'route-proof-and-atomic-world-apply');
  ok(!Object.hasOwn(handoff, 'verified') && !Object.hasOwn(handoff, 'actorId') && !Object.hasOwn(handoff, 'intents'));
  eq(p.readValve(a, 'repair'), installed);
  eq(p.terrain(a), terrain);
  eq(ownView(p, a), beforeA);
  eq(ownView(p, b), beforeB);
});

test('FND737-4 same hold is stable, stale revision is not success, and copy/foreign/epoch handles never validate', () => {
  const { p, issuer, a, b } = rig();
  consentAndReach(p, a, 'repair');
  const trial = start(p, a, 'repair');
  observe(p, a, trial);
  const first = ready(issuer.issue(a, trial, 0));
  ok(Object.isFrozen(first.handoff));
  eq(issuer.read(a, first.handoff, 1), staleRev);
  eq(issuer.read(b, first.handoff, 0), staleHandoff);
  eq(issuer.read(a, { ...first.handoff }, 0), staleHandoff);
  eq(issuer.read(a, JSON.parse(JSON.stringify(first.handoff)) as R2CreekBayHydraulicHandoff, 0), staleHandoff);
  for (const other of [rig(), rig({ saveEpoch: 'epoch-2' }), rig({ worldSaveId: 'other-world' })]) {
    eq(other.issuer.read(a, first.handoff, 0), foreign);
    eq(other.issuer.read(other.a, first.handoff, 0), staleHandoff);
  }
  ok(Reflect.set(first.stableSamples[0]!, 'split', -500));
  const again = ready(issuer.read(a, first.handoff, 0));
  ok(again.handoff === first.handoff, 'Fresh read preserves identity, not mutated metadata');
  ok(again.stableSamples[0]!.split >= 340);
  ok(ready(issuer.issue(a, trial, 0)).handoff === first.handoff);
});

test('FND737-5 competing routes are private readiness only; cancellation and leaving cannot revive either hold', () => {
  const { p, issuer, a, b } = rig();
  consentAndReach(p, a, 'repair');
  consentAndReach(p, b, 'courier');
  const t1 = start(p, a, 'repair'), t2 = start(p, b, 'courier');
  observe(p, a, t1);
  observe(p, b, t2);
  const h1 = ready(issuer.issue(a, t1, 0));
  const h2 = ready(issuer.issue(b, t2, 0));
  eq([h1.route, h2.route], ['repair', 'courier']);
  ok(h1.handoff !== h2.handoff);
  eq(ownView(p, a).public.minimumSupply, false);
  eq(ownView(p, b).public.publicRev, 0);
  eq(p.cancelValveTrial(a, t1).status, 'cancelled');
  eq(issuer.read(a, h1.handoff, 0), staleHandoff);
  ok(ready(issuer.read(b, h2.handoff, 0)).handoff === h2.handoff);
  walk(p, b, [59.5, 21.5]);
  eq(issuer.read(b, h2.handoff, 0), staleHandoff);
  walk(p, b, [56.5, 21.5]);
  eq(issuer.read(b, h2.handoff, 0), staleHandoff);
  const replacement = start(p, b, 'courier');
  eq(issuer.issue(b, replacement, 0), wrongPhase);
  eq(ownView(p, b).personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
});

report('WS-FND-737');

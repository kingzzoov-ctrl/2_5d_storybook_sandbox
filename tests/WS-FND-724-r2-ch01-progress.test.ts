/**
 * WS-FND-724: contract-only, unconnected R2 CH01 state. No game, I/O,
 * stored amounts, production adapter, or durable transaction is exercised.
 * Node 24: node tests/WS-FND-724-r2-ch01-progress.test.ts
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createR2Ch01State, decideR2Ch01, r2Ch01PersonalOf,
  type R2Ch01Authority, type R2Ch01Command, type R2Ch01Request,
  type R2Ch01Result, type R2Ch01State,
} from '../server/src/quests/r2_ch01_progress.ts';

const save = { worldSaveId: 'creek-room-a', saveEpoch: 'epoch-1' };
const scope = { ...save, mapVersion: 'map-review-1' };
const newState = () => createR2Ch01State(save);
type Committed = Extract<R2Ch01Result, { status: 'committed' }>;

function run(
  state: R2Ch01State,
  command: R2Ch01Command,
  requestId: string,
  auth: Partial<R2Ch01Authority> = {},
  requestScope: R2Ch01Request['scope'] = scope,
): R2Ch01Result {
  return decideR2Ch01(state, { scope: requestScope, command, requestId }, {
    save, actorId: 'pioneer', authorized: true,
    compatibleMapVersions: ['map-review-1'], verified: command,
    ...auth,
  });
}
const underway = (state = newState()): Committed =>
  committed(run(state, { kind: 'minimum-supply', expectedPublicRev: 0, route: 'courier' }, 'min-one'));

function committed(result: R2Ch01Result): Committed {
  if (result.status !== 'committed') throw new Error('Expected commit, got ' + JSON.stringify(result));
  return result;
}
function untouched(
  result: R2Ch01Result, before: R2Ch01State, status: R2Ch01Result['status'], reason?: string,
): void {
  eq(result.status, status);
  ok(result.state === before, 'Denied/conflicting requests never replace the base snapshot');
  eq(result.intents, []);
  if (reason !== undefined) eq('reason' in result ? result.reason : null, reason);
}

test('FND724-1 each attested route can be the first supply; victory or claim alone cannot establish it', () => {
  for (const route of ['repair', 'courier', 'ecology'] as const) {
    const initial = newState();
    const command = { kind: 'minimum-supply', expectedPublicRev: 0, route } as const;
    untouched(run(initial, command, 'x', { verified: null }), initial, 'denied', 'UNVERIFIED');
    untouched(run(initial, command, 'x', { verified: { kind: 'witness' } }), initial, 'denied', 'UNVERIFIED');
    const done = committed(run(initial, command, 'x'));
    eq(done.state.public, {
      publicRev: 1, minimumSupply: true, supplyRoute: route, homeWheel: false, postFerry: false, firstService: null,
    });
    eq(done.intents, [{ kind: 'public-transition',
      key: '["transition","creek-room-a","epoch-1","creek-bay","minimum-supply"]', transition: 'minimum-supply' }]);
    eq(done.state.players.size, 0, 'Public repair does not award or invent personal progress');
    eq(initial.public.publicRev, 0);
    eq(initial.requests.size, 0);
    eq(done.receipt.rewardIntentKey, null);
  }
});

test('FND724-2 late competing minimum requests refresh; an updated request cannot re-complete it', () => {
  const start = underway().state;
  const other = { actorId: 'neighbor' };
  untouched(run(start, { kind: 'minimum-supply', expectedPublicRev: 0, route: 'repair' }, 'x', other),
    start, 'refresh', 'STALE_PUBLIC_REV');
  untouched(run(start, { kind: 'minimum-supply', expectedPublicRev: 1, route: 'repair' }, 'y', other),
    start, 'unchanged', 'ALREADY_RECORDED');
  eq(start.public.supplyRoute, 'courier');
});

test('FND724-3 first valid service wins in either order and the other remains independently completable', () => {
  for (const first of ['home-wheel', 'post-ferry'] as const) {
    const second = first === 'home-wheel' ? 'post-ferry' : 'home-wheel';
    const before = underway().state;
    const bad = run(before, { kind: 'restore-service', service: second, expectedPublicRev: 1 }, '0', { verified: null });
    untouched(bad, before, 'denied', 'UNVERIFIED');
    const on1 = committed(run(before, { kind: 'restore-service', service: first, expectedPublicRev: 1 }, '1'));
    eq(on1.state.public.firstService, first);
    eq(on1.state.public.publicRev, 2);
    eq([on1.state.public.homeWheel, on1.state.public.postFerry], first === 'home-wheel' ? [true, false] : [false, true]);
    const stale = run(on1.state, { kind: 'restore-service', service: second, expectedPublicRev: 1 }, '2', { actorId: 'neighbor' });
    untouched(stale, on1.state, 'refresh', 'STALE_PUBLIC_REV');
    eq(stale.currentPublicRev, 2);
    const on2 = committed(run(on1.state, { kind: 'restore-service', service: second, expectedPublicRev: 2 }, '3', { actorId: 'neighbor' }));
    eq([on2.state.public.homeWheel, on2.state.public.postFerry, on2.state.public.firstService, on2.state.public.publicRev],
      [true, true, first, 3]);
    eq(on2.intents, [{ kind: 'public-transition',
      key: '["transition","creek-room-a","epoch-1","creek-bay","' + second + '"]', transition: second }]);
    untouched(run(on2.state, { kind: 'restore-service', service: second, expectedPublicRev: 3 }, '4'), on2.state,
      'unchanged', 'ALREADY_RECORDED');
    eq(on2.state.players.size, 0);
  }
});

test('FND724-4 a reconnect replays its exact original success, not a fresh effect or stale rejection', () => {
  const first = underway();
  const after = committed(run(first.state, { kind: 'restore-service', service: 'post-ferry', expectedPublicRev: 1 }, 'service-one'));
  const reconnect = run(after.state, { kind: 'minimum-supply', expectedPublicRev: 0, route: 'courier' }, 'min-one', { verified: null });
  untouched(reconnect, after.state, 'replayed');
  if (reconnect.status !== 'replayed') throw new Error('expected replay receipt');
  eq(reconnect.receipt, first.receipt);
  eq([reconnect.receipt.resultingPublicRev, reconnect.currentPublicRev], [1, 2]);
  untouched(run(after.state, { kind: 'minimum-supply', expectedPublicRev: 0, route: 'repair' }, 'min-one'),
    after.state, 'denied', 'REQUEST_CONFLICT');
  untouched(run(after.state, { kind: 'minimum-supply', expectedPublicRev: 0, route: 'courier' }, 'min-one', { actorId: 'stranger' }),
    after.state, 'refresh', 'STALE_PUBLIC_REV');
});

test('FND724-5 world save, epoch, map and authorization fences apply even on receipt replay', () => {
  const s = underway().state;
  const cmd = { kind: 'minimum-supply', expectedPublicRev: 0, route: 'courier' } as const;
  untouched(run(s, cmd, 'min-one', {}, { ...scope, worldSaveId: 'creek-room-b' }), s, 'denied', 'WRONG_SAVE');
  untouched(run(s, cmd, 'min-one', {}, { ...scope, saveEpoch: 'epoch-2' }), s, 'denied', 'WRONG_SAVE');
  untouched(run(s, cmd, 'min-one', { save: { ...save, saveEpoch: 'epoch-2' } }), s, 'denied', 'WRONG_SAVE');
  untouched(run(s, cmd, 'min-one', {}, { ...scope, mapVersion: 'legacy-v1' }), s, 'denied', 'INCOMPATIBLE_MAP');
  untouched(run(s, cmd, 'min-one', { authorized: false }), s, 'denied', 'UNAUTHORIZED');
});

test('FND724-6 version compatibility is a gate, not public or private identity', () => {
  const first = underway();
  const upgraded = {
    auth: { compatibleMapVersions: ['map-review-2'], verified: null },
    scope: { ...scope, mapVersion: 'map-review-2' },
  };
  const replay = run(first.state, { kind: 'minimum-supply', expectedPublicRev: 0, route: 'courier' },
    'min-one', upgraded.auth, upgraded.scope);
  untouched(replay, first.state, 'replayed');
  if (replay.status !== 'replayed') throw new Error('expected compatible replay');
  eq(replay.receipt.receiptKey, first.receipt.receiptKey);
  untouched(run(first.state, { kind: 'minimum-supply', expectedPublicRev: 1, route: 'ecology' },
    'other', upgraded.auth, upgraded.scope), first.state, 'unchanged', 'ALREADY_RECORDED');
  const witnesses = committed(run(first.state, { kind: 'witness' }, 'see'));
  const reread = run(witnesses.state, { kind: 'witness' }, 'see', upgraded.auth, upgraded.scope);
  untouched(reread, witnesses.state, 'replayed');
  eq(witnesses.state.public.publicRev, 1, 'Personal progress never increments publicRev');
});

test('FND724-7 late players witness independently and only a checked personal return proposes one reward', () => {
  const actorId = 'late-visitor';
  const asLate = { actorId };
  const b = newState();
  untouched(run(b, { kind: 'witness' }, 'see', asLate), b, 'denied', 'MINIMUM_NOT_RESTORED');
  const supplied = underway(b).state;
  const witnessed = committed(run(supplied, { kind: 'witness' }, 'see', asLate)).state;
  untouched(run(witnessed, { kind: 'claim-first-reward' }, 'take', asLate), witnessed, 'denied', 'PERSONAL_NOT_READY');
  const prepared = committed(run(witnessed, { kind: 'prepare', route: 'courier' }, 'prep', asLate));
  eq(prepared.intents, [], 'Courier prep is attested; this pure module requests no inventory expenditure');
  const helped = committed(run(prepared.state, { kind: 'contribute', route: 'repair' }, 'maintain', asLate));
  eq(helped.intents, []);
  untouched(run(helped.state, { kind: 'claim-first-reward' }, 'take', { actorId: 'stranger' }),
    helped.state, 'denied', 'PERSONAL_NOT_READY');
  untouched(run(helped.state, { kind: 'claim-first-reward' }, 'take', { ...asLate, verified: null }),
    helped.state, 'denied', 'UNVERIFIED');

  const claim = committed(run(helped.state, { kind: 'claim-first-reward' }, 'take', asLate));
  const expectedKey = '["grant","creek-room-a","epoch-1","late-visitor","creek-bay-first-return","chapter-first"]';
  eq(claim.intents, [{ kind: 'reward-intent', key: expectedKey, actorId }]);
  eq(claim.receipt.rewardIntentKey, expectedKey);
  eq(claim.receipt.transitionKey, null);
  eq(claim.state.public, supplied.public, 'Individual receipt does not advance or take ownership of public services');
  eq(r2Ch01PersonalOf(supplied, actorId).witnessedMinimum, false, 'The base state is unchanged');
  eq(r2Ch01PersonalOf(claim.state, 'pioneer').firstRewardIntentKey, null);

  const map2 = { ...scope, mapVersion: 'map-review-2' };
  const onMap2 = { ...asLate, compatibleMapVersions: ['map-review-2'], verified: null };
  untouched(run(claim.state, { kind: 'claim-first-reward' }, 'take', onMap2, map2), claim.state, 'replayed');
  untouched(run(claim.state, { kind: 'claim-first-reward' }, 'take-again',
    { ...onMap2, verified: { kind: 'claim-first-reward' } }, map2),
    claim.state, 'unchanged', 'ALREADY_RECORDED');
});

test('FND724-8 changing epoch is not a reconnect, even if the action identifiers repeat', () => {
  const previous = underway();
  const freshSave = { worldSaveId: 'creek-room-a', saveEpoch: 'epoch-2' };
  const fresh = createR2Ch01State(freshSave);
  const command = { kind: 'minimum-supply', expectedPublicRev: 0, route: 'courier' } as const;
  untouched(run(fresh, command, 'min-one'), fresh, 'denied', 'WRONG_SAVE');
  const restored = committed(run(fresh, command, 'min-one', { save: freshSave }, { ...scope, ...freshSave }));
  ok(restored.receipt.transitionKey !== previous.receipt.transitionKey, 'Separate save generations may not share effects');
  ok(restored.receipt.receiptKey !== previous.receipt.receiptKey);
  eq(restored.state.public.publicRev, 1);
});

test('FND724-9 invalid registrations, malformed commands and proof for the wrong target do not apply', () => {
  const before = newState();
  untouched(run(before, { kind: 'restore-service', service: 'home-wheel', expectedPublicRev: 0 }, 'early'),
    before, 'denied', 'MINIMUM_NOT_RESTORED');
  for (const rev of [-1, 0.5, Infinity, NaN, null, undefined]) {
    const c = { kind: 'minimum-supply', expectedPublicRev: rev, route: 'repair' } as R2Ch01Command;
    untouched(run(before, c, 'bad-rev'), before, 'denied', 'INVALID_REQUEST');
  }
  const malformed = { kind: 'minimum-supply', expectedPublicRev: 0, route: 'boss-victory' } as unknown as R2Ch01Command;
  untouched(run(before, malformed, 'raw-victory'), before, 'denied', 'INVALID_REQUEST');
  const supplied = underway().state;
  untouched(run(supplied, { kind: 'restore-service', service: 'home-wheel', expectedPublicRev: 1 }, 'wrong-proof',
    { verified: { kind: 'restore-service', service: 'post-ferry' } }), supplied, 'denied', 'UNVERIFIED');
  const invalidPublic = { ...supplied, public: { ...supplied.public, firstService: 'post-ferry' as const } };
  untouched(run(invalidPublic, { kind: 'witness' }, 'w'), invalidPublic, 'denied', 'INVALID_PUBLIC_STATE');
});

test('FND724-10 never wrap the public revision or mutate any old snapshot', () => {
  const sr = underway().state;
  Object.freeze(sr.public);
  Object.freeze(sr);
  const exhausted = { ...sr, public: { ...sr.public, publicRev: Number.MAX_SAFE_INTEGER } };
  untouched(run(exhausted, { kind: 'restore-service', service: 'home-wheel', expectedPublicRev: Number.MAX_SAFE_INTEGER }, 'full'),
    exhausted, 'denied', 'REVISION_EXHAUSTED');
  const next = committed(run(sr, { kind: 'witness' }, 'w'));
  eq(sr.players.size, 0);
  eq(sr.requests.size, 1);
  eq(next.state.requests.size, 2);
  ok(next.state !== sr);
  ok(next.state.public === sr.public, 'No change to publicly shared state for personal witness');
});

test('FND724-11 request keys are separated by actor, action and structured parts', () => {
  const s = underway().state;
  const a = committed(run(s, { kind: 'prepare', route: 'repair' }, 'y|z', { actorId: 'x' }));
  const b = committed(run(a.state, { kind: 'prepare', route: 'repair' }, 'z', { actorId: 'x|y' }));
  ok(a.receipt.receiptKey !== b.receipt.receiptKey);
  const c = committed(run(b.state, { kind: 'contribute', route: 'ecology' }, 'z', { actorId: 'x|y' }));
  ok(b.receipt.receiptKey !== c.receipt.receiptKey);
  eq(r2Ch01PersonalOf(c.state, 'x').contributedRoutes, []);
  eq(r2Ch01PersonalOf(c.state, 'x|y').contributedRoutes, ['ecology']);
  untouched(run(c.state, { kind: 'prepare', route: 'courier' }, 'z', { actorId: 'x|y' }),
    c.state, 'denied', 'REQUEST_CONFLICT');
});

report('WS-FND-724');

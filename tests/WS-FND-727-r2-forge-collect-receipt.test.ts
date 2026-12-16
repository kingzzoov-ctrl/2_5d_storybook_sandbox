/** FND727: offline, pure, discovered 536 order only. No mailbox, model, DB or runtime. */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createForgeCollectState, decideForgeCollect, reconcileForgeCollect,
  type DiscoveredForgeOrder, type ForgeCollectAuthority, type ForgeCollectRequest,
  type ForgeCollectState,
} from '../server/src/alchemy/forge_collect_plan.ts';

const scope = { worldSaveId: 'bay', saveEpoch: '1', actorId: 'travel', orderId: 'forge-7' } as const;
const order: DiscoveredForgeOrder = { route: 'discovered', scope, materialIds: [118, 101, 118], productId: 10_010_100 };
const request: ForgeCollectRequest = { scope, requestId: 'first', materialIds: [118, 118, 101], productId: order.productId };
const canCollect: ForgeCollectAuthority = { scope, authorized: true, check: { ready: true, inventoryVersion: 'stock-v9' } };
const create = () => createForgeCollectState(order);
function reserve(s = create(), req = request, auth = canCollect) {
  const r = decideForgeCollect(s, req, auth);
  if (r.status !== 'reserve') throw new Error('Expected reservation; got ' + r.status);
  return r;
}
function commit(r = reserve(), receiptId = 'durable-77') {
  const d = reconcileForgeCollect(r.state, {
    scope, attemptKey: r.proposal.attemptKey, result: { kind: 'committed', receiptId, payment: r.proposal.payment },
  });
  if (d.status !== 'committed') throw new Error('Expected committed receipt; got ' + d.status);
  return d;
}

test('FND727-1 authentic verified claim proposes one atomic gross debit/credit, not success', () => {
  const initial = create();
  const r = reserve(initial);
  eq(r.proposal.payment, { materialIds: [101, 118, 118], productId: order.productId, quantity: 1 });
  eq(r.proposal.inventoryVersion, 'stock-v9');
  eq(r.proposal.claimKey, '["forge-collect","bay","1","travel","forge-7"]');
  eq(initial.phase.kind, 'available');
  eq(r.state.phase.kind, 'pending');
  ok(!('receipt' in r), 'Never acknowledge success at reservation');
  ok(Object.isFrozen(r.proposal.payment.materialIds), 'Canonical units isolated from mutation');
});

test('FND727-2 pending same nonce and different nonce give zero new payment; unknown commit stays pending', () => {
  const r = reserve();
  for (const requestId of ['first', 'different']) eq(decideForgeCollect(r.state, { ...request, requestId }, canCollect), { status: 'pending' });
  eq(reconcileForgeCollect(r.state, { scope, attemptKey: r.proposal.attemptKey, result: { kind: 'unknown' } }), { status: 'pending' });
  eq(r.state.phase.kind, 'pending');
});

test('FND727-3 lost success can reread the same receipt across nonces, never a new proposal', () => {
  const r = reserve();
  const done = commit(r);
  const notReady: ForgeCollectAuthority = { ...canCollect, check: { ready: false } };
  for (const requestId of ['first', 'after-reconnect']) {
    const replay = decideForgeCollect(done.state, { ...request, requestId }, notReady);
    eq(replay, { status: 'replayed', receipt: done.receipt });
    ok(!('proposal' in replay));
  }
  eq(reconcileForgeCollect(done.state, { scope, attemptKey: r.proposal.attemptKey,
    result: { kind: 'committed', receiptId: 'durable-77', payment: r.proposal.payment } }),
  { status: 'replayed', receipt: done.receipt });
});

test('FND727-4 wrong actor, world, epoch, order, material counts or output reveal no status/receipt', () => {
  const done = commit();
  for (const s of [{ ...scope, actorId: 'other' }, { ...scope, worldSaveId: 'other' },
    { ...scope, saveEpoch: '2' }, { ...scope, orderId: 'other' }]) {
    eq(decideForgeCollect(done.state, { ...request, scope: s }, canCollect), { status: 'denied' });
    eq(decideForgeCollect(done.state, request, { ...canCollect, scope: s }), { status: 'denied' });
  }
  eq(decideForgeCollect(done.state, request, { ...canCollect, authorized: false }), { status: 'denied' });
  eq(decideForgeCollect(done.state, { ...request, materialIds: [118, 101] }, canCollect), { status: 'denied' });
  eq(decideForgeCollect(done.state, { ...request, productId: order.productId + 1 }, canCollect), { status: 'denied' });
  eq(decideForgeCollect(done.state, { ...request, materialIds: new Array<number>(3) }, canCollect), { status: 'denied' });
});

test('FND727-5 stock/capacity must be freshly attested on each available attempt; no fake payment', () => {
  const b = create();
  eq(decideForgeCollect(b, request, { ...canCollect, check: { ready: false } }), { status: 'not-ready' });
  eq(decideForgeCollect(b, request, { ...canCollect, check: { ready: true, inventoryVersion: ' ' } }), { status: 'not-ready' });
  eq(b.attempt, 0);
});

test('FND727-6 only definitive non-commit releases; fresh nonce may retry after verification', () => {
  const r = reserve();
  const release = reconcileForgeCollect(r.state, { scope, attemptKey: r.proposal.attemptKey, result: { kind: 'not-committed' } });
  if (release.status !== 'released') throw new Error('A definitive no-commit should release');
  eq(decideForgeCollect(release.state, request, canCollect), { status: 'refresh' }, 'Delayed original nonce must not restart');
  const req = { ...request, requestId: 'second' };
  eq(decideForgeCollect(release.state, req, { ...canCollect, check: { ready: false } }), { status: 'not-ready' });
  const retried = reserve(release.state, req, { ...canCollect, check: { ready: true, inventoryVersion: 'stock-v10' } });
  eq(retried.proposal.claimKey, r.proposal.claimKey);
  ok(retried.proposal.attemptKey !== r.proposal.attemptKey);
  eq(retried.proposal.inventoryVersion, 'stock-v10');
  eq(reconcileForgeCollect(retried.state, { scope, attemptKey: r.proposal.attemptKey,
    result: { kind: 'committed', receiptId: 'late', payment: r.proposal.payment } }), { status: 'denied' });
  eq(commit(retried).receipt.attemptKey, retried.proposal.attemptKey);
});

test('FND727-7 untrusted/wrong settlement evidence cannot emit a success or release a pending order', () => {
  const r = reserve();
  const payment = r.proposal.payment;
  const ev = { scope, attemptKey: r.proposal.attemptKey,
    result: { kind: 'committed', receiptId: 'r', payment } } as const;
  eq(reconcileForgeCollect(r.state, { ...ev, scope: { ...scope, saveEpoch: '2' } }), { status: 'denied' });
  eq(reconcileForgeCollect(r.state, { ...ev, attemptKey: '' }), { status: 'denied' });
  eq(reconcileForgeCollect(r.state, { ...ev, result: { ...ev.result, receiptId: '' } }), { status: 'denied' });
  eq(reconcileForgeCollect(r.state, { ...ev, result: { ...ev.result, payment: { ...payment, materialIds: [101, 118] } } }),
    { status: 'denied' });
  eq(r.state.phase.kind, 'pending');
});

test('FND727-8 copied normalized order, distinct epoch identity, synchronous routes excluded', () => {
  const items = [118, 101];
  const s = createForgeCollectState({ ...order, materialIds: items });
  items.push(118);
  eq(s.order.materialIds, [101, 118]);
  const newEpoch = createForgeCollectState({ ...order, scope: { ...scope, saveEpoch: '2' } });
  ok(s.claimKey !== newEpoch.claimKey);
  for (const route of ['template', 'known'] as const) {
    let rejected = false;
    try { createForgeCollectState({ ...order, route } as unknown as DiscoveredForgeOrder); }
    catch (e) { rejected = e instanceof Error && e.message === 'Invalid discovered forge order'; }
    ok(rejected, route + ' has no async settlement path');
  }
});
test('FND727-9 a losing draft cannot release or commit the elected pending attempt', () => {
  // Simulate competing drafts reading the same available snapshot before a CAS.
  const initial = create();
  const winner = reserve(initial);
  const alternativeNonce = reserve(initial, { ...request, requestId: 'competing' });
  const alternativeStock = reserve(initial, request,
    { ...canCollect, check: { ready: true, inventoryVersion: 'stock-v10' } });
  for (const loser of [alternativeNonce, alternativeStock]) {
    eq(loser.proposal.claimKey, winner.proposal.claimKey);
    eq(loser.state.attempt, winner.state.attempt);
    ok(loser.proposal.attemptKey !== winner.proposal.attemptKey, 'draft must be bound to exact nonce and inventory version');
    eq(reconcileForgeCollect(winner.state, {
      scope, attemptKey: loser.proposal.attemptKey, result: { kind: 'not-committed' },
    }), { status: 'denied' }, 'losing CAS is not proof the winner did not commit');
    eq(reconcileForgeCollect(winner.state, {
      scope, attemptKey: loser.proposal.attemptKey,
      result: { kind: 'committed', receiptId: 'losing-draft', payment: loser.proposal.payment },
    }), { status: 'denied' }, 'losing draft cannot finalize winner');
  }
  eq(reconcileForgeCollect(winner.state, {
    scope, attemptKey: winner.proposal.attemptKey, result: { kind: 'unknown' },
  }), { status: 'pending' });
  eq(decideForgeCollect(winner.state, { ...request, requestId: 'competing' }, canCollect), { status: 'pending' });
  eq(commit(winner).receipt.attemptKey, winner.proposal.attemptKey);
});
report('WS-FND-727');

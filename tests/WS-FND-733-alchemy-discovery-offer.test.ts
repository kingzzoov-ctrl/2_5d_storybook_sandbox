/** Offline A0 fixtures. Facts model trusted reads; no write adapters or providers. */
import { eq, report, test } from '../shared/testing/harness.ts';
import {
  classifyAlchemyDiscoveryView, type DiscoveryLedgerRead, type DiscoveryOfferRead,
  type DiscoveryOrderRead, type DiscoveryOrderScope, type DiscoveryViewAuthority,
} from '../server/src/alchemy/discovery_offer.ts';

const scope = {
  worldSaveId: 's-1', saveEpoch: 'epoch-1', actorId: 'A', orderId: 'order-1', recipeHash: '7_7_19',
} as const satisfies DiscoveryOrderScope;
const candidateRef = { candidateId: 'candidate-1', reviewVersion: 'review-2' } as const;
const order = {
  scope, materialIds: [19, 7, 7], attemptKey: null, candidate: candidateRef,
} as const satisfies DiscoveryOrderRead;
const reserved = { ...order, attemptKey: 'claim-1-attempt-2-nonce-1' };
const unpaid = { kind: 'unpaid', scope } as const;
const pending = { kind: 'pending', scope, attemptKey: reserved.attemptKey } as const;
const checking = { kind: 'checking-receipt' } as const;
const candidate = {
  kind: 'reviewed-candidate', scope, candidate: candidateRef, approved: true,
  expiresAtMs: 150, displayName: '潮雾护符',
} as const satisfies DiscoveryOfferRead;
const identity = { recipeHash: scope.recipeHash, registryKey: 'r2-locked-1', definitionVersion: 'def-3', itemId: 23_000_001 };
const charge = { scope, durable: true, receiptId: 'paid-1', attemptKey: reserved.attemptKey, materialIds: [7, 19, 7] };
const delivery = { ...charge, definition: { ...identity }, count: 1 } as const;
const recipe = {
  identity: { ...identity }, durable: true, origin: 'validated-model', candidate: candidateRef, firstCreditedOrder: { ...scope },
} as const;
const committed = {
  kind: 'committed', scope, receipt: delivery, recipe, recognizedItem: { ...identity },
} as const satisfies DiscoveryLedgerRead;
const debit = { ...charge, receiptId: 'debit-1' };
const credit = { ...charge, receiptId: 'credit-1', reversalOfReceiptId: debit.receiptId };

function view(overrides: Partial<DiscoveryViewAuthority> = {}) {
  return classifyAlchemyDiscoveryView(scope, {
    authorized: true, order, offer: candidate, ledger: unpaid, nowMs: 60, ...overrides,
  });
}

test('FND733-1 catalog and curated fallback are authored; fallback is a choice, not an award', () => {
  eq(view({ offer: { kind: 'catalog', scope, catalogItemId: 536 } }),
    { kind: 'catalog', itemId: 536, origin: 'authored' });
  eq(view({ offer: { kind: 'authored-fallback', scope, catalogItemId: 165 } }),
    { kind: 'authored-fallback', itemId: 165, origin: 'authored', requiresExplicitChoice: true });
  eq(view({ offer: { kind: 'authored-fallback', scope, catalogItemId: -1 } }), { kind: 'unavailable' });
});

test('FND733-2 old IDs round-trip unchanged; legacy hints do not prove model origin or durable discovery', () => {
  const old = {
    kind: 'legacy-known', scope, itemId: 11_204_981, resolvedRecipeHash: scope.recipeHash,
    fromCache: false, degraded: false, firstDiscovery: true, origin: 'validated-model',
  } as const;
  eq(view({ offer: old }), { kind: 'legacy-known', itemId: old.itemId, origin: 'legacy-unknown' });
  eq(view({ offer: { ...old, resolvedRecipeHash: '3_19' } }), { kind: 'unavailable' }, 'no claims for a mismatched round trip');
});

test('FND733-3 offline sample and qualified candidate have distinct plain labels; neither acquires identity', () => {
  const sample = { kind: 'sample', scope, itemId: identity.itemId, receipt: delivery, firstDiscovery: true } as const;
  eq(view({ offer: sample }), { kind: 'local-sample', origin: 'local-sample', payment: 'not-debited' });
  eq(view({ offer: { kind: 'screening', scope } }), { kind: 'screening', payment: 'not-debited' });
  eq(view({ offer: { kind: 'no-result', scope } }), { kind: 'no-result', payment: 'not-debited' });
  const decorated = { ...candidate, itemId: identity.itemId, receipt: delivery, firstDiscovery: true };
  eq(view({ offer: decorated }),
    { kind: 'candidate-unpaid', origin: 'reviewed-model-preview', displayName: candidate.displayName, payment: 'not-debited' });
});

test('FND733-4 declined, out-of-order, expired, or invalid label offers do not expose model content', () => {
  const discarded = { kind: 'no-result', payment: 'not-debited' } as const;
  for (const offer of [
    { ...candidate, approved: false },
    { ...candidate, candidate: null },
    { ...candidate, candidate: { ...candidateRef, candidateId: 'different' } },
    { ...candidate, candidate: { ...candidateRef, reviewVersion: 'unreviewed' } },
    ...['https://x.io', 'www.x.io', '<img>', '潮\n雾', '潮\u202E雾', '潮\u034F雾', '潮'.repeat(17)].map((displayName) => ({ ...candidate, displayName })),
  ]) eq(view({ offer }), discarded);
  eq(view({ nowMs: 150 }), discarded, 'deadline inclusive');
  eq(view({ nowMs: NaN }), discarded);
  eq(view({ nowMs: 149 }).kind, 'candidate-unpaid');
});

test('FND733-5 no foreign owner, order, world, epoch or normalized recipe may view readbacks', () => {
  eq(view({ authorized: false, ledger: committed, order: reserved }), { kind: 'unavailable' });
  for (const scopeOverride of [
    { actorId: 'B' }, { orderId: 'another' }, { worldSaveId: 'wrong' }, { saveEpoch: 'old' }, { recipeHash: '7_19' },
  ]) {
    const foreign = { ...scope, ...scopeOverride };
    eq(classifyAlchemyDiscoveryView(foreign, { authorized: true, nowMs: 60, order: reserved, ledger: committed, offer: candidate }),
      { kind: 'unavailable' });
    eq(view({ offer: { ...candidate, scope: foreign } }), { kind: 'unavailable' });
    eq(view({ order: reserved, ledger: { ...committed, scope: foreign } }), checking);
    eq(view({ order: reserved, ledger: { ...committed, receipt: { ...delivery, scope: foreign } } }), checking);
  }
});

test('FND733-6 pending and unknown eclipse preview even after it expires; no evidence never means no debit', () => {
  eq(view({ order: reserved, ledger: pending, nowMs: 500 }), { kind: 'settlement-pending' });
  eq(view({ order: reserved, ledger: { ...pending, attemptKey: 'losing-attempt' } }), checking);
  eq(view({ order: reserved, ledger: unpaid }), checking, 'stale unpaid read cannot override a reserved attempt');
  eq(view({ ledger: { kind: 'unknown', scope } }), checking);
  eq(view({ ledger: null }), checking);
});

test('FND733-7 recorded achievement requires the exact received, currently recognized definition and paid receipt', () => {
  eq(view({ order: reserved, ledger: committed, nowMs: 500, offer: null }),
    { kind: 'discovery-credited', itemId: identity.itemId, origin: 'validated-model',
      definitionRecorded: true, firstDiscovery: true });
  eq(view({ order: reserved, ledger: { ...committed, recipe: { ...recipe, firstCreditedOrder: { ...scope, actorId: 'B' } } } }),
    { kind: 'discovery-credited', itemId: identity.itemId, origin: 'validated-model',
      definitionRecorded: true, firstDiscovery: false });
  eq(view({
    order: { ...reserved, materialIds: [7, 19] },
    ledger: { ...committed, receipt: { ...delivery, materialIds: [7, 19] } },
  }), checking, 'matching debits must also match the recipe multiset');
  for (const ledger of [
    { ...committed, receipt: null },
    { ...committed, recipe: null },
    { ...committed, recognizedItem: null },
    { ...committed, recognizedItem: { ...identity, itemId: identity.itemId + 1 } },
    { ...committed, recognizedItem: { ...identity, definitionVersion: 'older' } },
    { ...committed, recipe: { ...recipe, durable: false } },
    { ...committed, recipe: { ...recipe, origin: 'legacy-unknown' as unknown as 'validated-model' } },
    { ...committed, recipe: { ...recipe, candidate: { ...candidateRef, candidateId: 'other' } } },
    { ...committed, receipt: { ...delivery, definition: { ...identity, registryKey: 'other' } } },
    { ...committed, receipt: { ...delivery, durable: false } },
    { ...committed, receipt: { ...delivery, attemptKey: 'losing-attempt' } },
    { ...committed, receipt: { ...delivery, materialIds: [7, 19, 19] } },
    { ...committed, receipt: { ...delivery, materialIds: [7, 19] } },
  ]) eq(view({ order: reserved, ledger }), checking);
});

test('FND733-8 a verified release is not a refund; only matching durable debit and return credits count', () => {
  const release = { ...charge, receiptId: 'release-1', fencedNoDebit: true };
  eq(view({ order: reserved, ledger: { kind: 'released', scope, release } }),
    { kind: 'reservation-released', payment: 'not-debited' });
  eq(view({ order: reserved, ledger: { kind: 'released', scope, release: { ...release, fencedNoDebit: false } } }),
    checking);
  const reversal = { kind: 'refunded', scope, debit, materialCredit: credit } as const;
  eq(view({ order: reserved, ledger: reversal }), { kind: 'materials-refunded' });
  for (const ledger of [
    { ...reversal, debit: null },
    { ...reversal, materialCredit: null },
    { ...reversal, materialCredit: { ...credit, durable: false } },
    { ...reversal, materialCredit: { ...credit, receiptId: debit.receiptId } },
    { ...reversal, materialCredit: { ...credit, reversalOfReceiptId: 'other-debit' } },
    { ...reversal, materialCredit: { ...credit, materialIds: [7, 19] } },
    { ...reversal, materialCredit: { ...credit, scope: { ...scope, actorId: 'B' } } },
    { ...reversal, materialCredit: { ...credit, attemptKey: 'loser' } },
  ]) eq(view({ order: reserved, ledger }), checking);
});

report('WS-FND-733');

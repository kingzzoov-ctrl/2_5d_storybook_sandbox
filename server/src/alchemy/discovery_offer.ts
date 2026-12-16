/**
 * A0: read-only presentation decision for 536's proposed additive discovery path.
 * No intake, persistence, reservation, model call, or payment. An adapter must
 * authenticate the viewer and obtain each fact from the canonical server reader
 * named by its type. Never build this input from a request or raw provider reply.
 */
export interface DiscoveryOrderScope {
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly actorId: string;
  readonly orderId: string;
  readonly recipeHash: string;
}

interface ReviewedCandidate {
  readonly candidateId: string;
  readonly reviewVersion: string;
}

export interface DiscoveryOrderRead {
  readonly scope: DiscoveryOrderScope;
  readonly materialIds: readonly number[];
  /** Winning transaction attempt, not the latest submitted request nonce. */
  readonly attemptKey: string | null;
  readonly candidate: ReviewedCandidate | null;
}

interface DefinitionIdentity {
  readonly recipeHash: string;
  readonly registryKey: string;
  readonly definitionVersion: string;
  readonly itemId: number;
}

interface OfferReadBase { readonly scope: DiscoveryOrderScope }
export type DiscoveryOfferRead = OfferReadBase & (
  | { readonly kind: 'catalog' | 'authored-fallback'; readonly catalogItemId: number }
  | { readonly kind: 'legacy-known'; readonly itemId: number; readonly resolvedRecipeHash: string }
  | { readonly kind: 'sample' | 'screening' | 'no-result' }
  | { readonly kind: 'reviewed-candidate'; readonly candidate: ReviewedCandidate | null;
      readonly approved: boolean; readonly expiresAtMs: number; readonly displayName: string }
);

interface DurableReceipt extends OfferReadBase {
  readonly durable: boolean;
  readonly attemptKey: string;
  readonly receiptId: string;
}
interface MaterialReceipt extends DurableReceipt { readonly materialIds: readonly number[] }
interface RecordedDiscovery {
  readonly identity: DefinitionIdentity;
  readonly durable: boolean;
  readonly origin: 'validated-model';
  readonly candidate: ReviewedCandidate;
  /** Original successful paid registrar, not the caller or the generator leader. */
  readonly firstCreditedOrder: DiscoveryOrderScope | null;
}

export type DiscoveryLedgerRead = OfferReadBase & (
  | { readonly kind: 'unpaid' | 'unknown' }
  | { readonly kind: 'pending'; readonly attemptKey: string }
  | { readonly kind: 'released'; readonly release: DurableReceipt & { readonly fencedNoDebit: boolean } }
  | { readonly kind: 'committed';
      readonly receipt: MaterialReceipt & { readonly definition: DefinitionIdentity; readonly count: 1 } | null;
      readonly recipe: RecordedDiscovery | null;
      /** Independent round-trip by item ID. Never derive it from the recipe or from a model offer. */
      readonly recognizedItem: DefinitionIdentity | null }
  | { readonly kind: 'refunded'; readonly debit: MaterialReceipt | null;
      readonly materialCredit: MaterialReceipt & { readonly reversalOfReceiptId: string } | null }
);

export interface DiscoveryViewAuthority {
  readonly authorized: boolean;
  readonly order: DiscoveryOrderRead;
  readonly offer: DiscoveryOfferRead | null;
  /** Absence/timeout is not unpaid evidence. */
  readonly ledger: DiscoveryLedgerRead | null;
  readonly nowMs: number;
}

/** Deliberately closed output: no stock, order key, debug text, actor, or model body. */
export type DiscoveryView =
  | { readonly kind: 'unavailable' | 'settlement-pending' | 'checking-receipt' }
  | { readonly kind: 'catalog'; readonly itemId: number; readonly origin: 'authored' }
  | { readonly kind: 'authored-fallback'; readonly itemId: number; readonly origin: 'authored';
      readonly requiresExplicitChoice: true }
  | { readonly kind: 'legacy-known'; readonly itemId: number; readonly origin: 'legacy-unknown' }
  | { readonly kind: 'local-sample'; readonly origin: 'local-sample'; readonly payment: 'not-debited' }
  | { readonly kind: 'screening' | 'no-result'; readonly payment: 'not-debited' }
  | { readonly kind: 'candidate-unpaid'; readonly origin: 'reviewed-model-preview';
      readonly displayName: string; readonly payment: 'not-debited' }
  | { readonly kind: 'reservation-released'; readonly payment: 'not-debited' }
  | { readonly kind: 'discovery-credited'; readonly itemId: number; readonly origin: 'validated-model';
      readonly definitionRecorded: true; readonly firstDiscovery: boolean }
  | { readonly kind: 'materials-refunded' };

const id = (s: string): boolean => typeof s === 'string' && s.trim().length > 0;
const positive = (n: number): boolean => Number.isSafeInteger(n) && n > 0;
const millis = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;
const sameScope = (a: DiscoveryOrderScope, b: DiscoveryOrderScope): boolean =>
  a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch && a.actorId === b.actorId
  && a.orderId === b.orderId && a.recipeHash === b.recipeHash;
const validScope = (s: DiscoveryOrderScope): boolean =>
  [s.worldSaveId, s.saveEpoch, s.actorId, s.orderId, s.recipeHash].every(id);
const sameCandidate = (a: ReviewedCandidate, b: ReviewedCandidate): boolean =>
  id(a.candidateId) && id(a.reviewVersion) && a.candidateId === b.candidateId && a.reviewVersion === b.reviewVersion;
const validDefinition = (s: DefinitionIdentity): boolean =>
  id(s.recipeHash) && id(s.registryKey) && id(s.definitionVersion) && positive(s.itemId);
const sameDefinition = (a: DefinitionIdentity, b: DefinitionIdentity): boolean =>
  a.recipeHash === b.recipeHash && a.registryKey === b.registryKey
  && a.definitionVersion === b.definitionVersion && a.itemId === b.itemId;

function materialKey(materials: readonly number[]): string | null {
  if (!Array.isArray(materials) || materials.length < 2 || materials.length > 4) return null;
  const ids = Array.from(materials);
  return ids.every(positive) ? ids.sort((a, b) => a - b).join('_') : null;
}

function matchesOrderMaterials(receipt: MaterialReceipt, order: DiscoveryOrderRead): boolean {
  // The 536 recipe hash is the sorted multiset, not an item ID or a deduped set.
  const key = materialKey(order.materialIds);
  return key !== null && key === order.scope.recipeHash && materialKey(receipt.materialIds) === key;
}

/** Extra A0 display restriction only; not a change to the accepted legacy schema. Render as text. */
function safeLabel(s: string): boolean {
  return typeof s === 'string' && s.length >= 2 && s.length <= 16 && s === s.trim()
    && !/\p{Default_Ignorable_Code_Point}/u.test(s) && /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ·-]*$/u.test(s);
}

function matchesDurable(r: DurableReceipt, order: DiscoveryOrderRead): boolean {
  return r.durable === true && sameScope(r.scope, order.scope) && id(r.receiptId)
    && order.attemptKey !== null && id(order.attemptKey) && r.attemptKey === order.attemptKey;
}

export function classifyAlchemyDiscoveryView(
  scope: DiscoveryOrderScope, auth: DiscoveryViewAuthority,
): DiscoveryView {
  const unavailable = (): DiscoveryView => ({ kind: 'unavailable' });
  const checking = (): DiscoveryView => ({ kind: 'checking-receipt' });
  const { order, ledger, offer } = auth;
  if (auth.authorized !== true || !validScope(scope) || !sameScope(scope, order.scope)) return unavailable();
  if (!ledger || !sameScope(ledger.scope, order.scope)) return checking();

  switch (ledger.kind) {
    case 'unknown': return checking();
    case 'pending':
      return order.attemptKey !== null && id(ledger.attemptKey) && order.attemptKey === ledger.attemptKey
        ? { kind: 'settlement-pending' } : checking();
    case 'released':
      return ledger.release.fencedNoDebit === true && matchesDurable(ledger.release, order)
        ? { kind: 'reservation-released', payment: 'not-debited' } : checking();
    case 'refunded': {
      const { debit, materialCredit: credit } = ledger;
      return debit && credit && matchesDurable(debit, order) && matchesDurable(credit, order)
        && debit.receiptId !== credit.receiptId && credit.reversalOfReceiptId === debit.receiptId
        && matchesOrderMaterials(debit, order) && matchesOrderMaterials(credit, order)
        ? { kind: 'materials-refunded' } : checking();
    }
    case 'committed': {
      const { receipt, recipe, recognizedItem } = ledger;
      if (!receipt || !recipe || !recognizedItem) return checking();
      const definition = recipe.identity;
      if (!matchesDurable(receipt, order) || receipt.count !== 1 || !matchesOrderMaterials(receipt, order)
        || recipe.durable !== true || recipe.origin !== 'validated-model' || !validDefinition(definition)
        || definition.recipeHash !== order.scope.recipeHash || !sameDefinition(definition, receipt.definition)
        || !sameDefinition(definition, recognizedItem)
        || !order.candidate || !sameCandidate(recipe.candidate, order.candidate)) return checking();
      return {
        kind: 'discovery-credited', itemId: definition.itemId, origin: 'validated-model', definitionRecorded: true,
        firstDiscovery: recipe.firstCreditedOrder !== null && sameScope(recipe.firstCreditedOrder, order.scope),
      };
    }
    case 'unpaid':
      if (order.attemptKey !== null) return checking(); // An open attempt overrides a stale preview.
      break;
    default: return checking();
  }

  if (!offer || !sameScope(offer.scope, order.scope)) return unavailable();
  switch (offer.kind) {
    case 'catalog':
      return positive(offer.catalogItemId) ? { kind: 'catalog', itemId: offer.catalogItemId, origin: 'authored' } : unavailable();
    case 'authored-fallback':
      return positive(offer.catalogItemId)
        ? { kind: 'authored-fallback', itemId: offer.catalogItemId, origin: 'authored', requiresExplicitChoice: true }
        : unavailable();
    case 'legacy-known':
      // Use the exact item ID addressed by the legacy reader; do not allocate or rehash.
      return positive(offer.itemId) && offer.resolvedRecipeHash === order.scope.recipeHash
        ? { kind: 'legacy-known', itemId: offer.itemId, origin: 'legacy-unknown' } : unavailable();
    case 'sample': return { kind: 'local-sample', origin: 'local-sample', payment: 'not-debited' };
    case 'screening': return { kind: 'screening', payment: 'not-debited' };
    case 'no-result': return { kind: 'no-result', payment: 'not-debited' };
    case 'reviewed-candidate':
      return offer.approved === true && offer.candidate !== null && order.candidate !== null && sameCandidate(offer.candidate, order.candidate)
        && millis(offer.expiresAtMs) && millis(auth.nowMs) && auth.nowMs < offer.expiresAtMs && safeLabel(offer.displayName)
        ? { kind: 'candidate-unpaid', origin: 'reviewed-model-preview', displayName: offer.displayName, payment: 'not-debited' }
        : { kind: 'no-result', payment: 'not-debited' };
    default: return unavailable();
  }
}

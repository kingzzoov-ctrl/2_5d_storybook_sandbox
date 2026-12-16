/**
 * Pure settlement decision for an already-discovered 536 async order.
 * NOT a mailbox, protocol decoder, persistence implementation or inventory writer.
 * A caller must authenticate actor/save, preserve the pending reservation with a CAS,
 * and atomically commit inventory + durable receipt + order status in one transaction
 * (or an equivalent recoverable single decision). Never apply payment separately.
 * A crash/timeout is NOT proof of commit or non-commit. Template and known routes
 * keep their existing synchronous handlers; this module is not production-wired.
 */
export interface ForgeCollectScope {
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly actorId: string;
  readonly orderId: string;
}

export interface DiscoveredForgeOrder {
  readonly route: 'discovered';
  readonly scope: ForgeCollectScope;
  readonly materialIds: readonly number[];
  readonly productId: number;
}

export interface ForgeCollectRequest {
  readonly scope: ForgeCollectScope;
  readonly requestId: string;
  /** Echoed facts are matched to the stored order, never used as payment authority. */
  readonly materialIds: readonly number[];
  readonly productId: number;
}

export interface ForgeCollectAuthority {
  /** Actual trusted context, not deserialized from the collect request. */
  readonly scope: ForgeCollectScope;
  readonly authorized: boolean;
  /** Bound by the caller to this order and the checked current inventory snapshot. */
  readonly check: { readonly ready: true; readonly inventoryVersion: string } | { readonly ready: false };
}

interface Payment {
  readonly materialIds: readonly number[];
  readonly productId: number;
  readonly quantity: 1;
}
export interface ForgeCollectProposal {
  readonly claimKey: string;
  readonly attemptKey: string;
  readonly requestId: string;
  readonly inventoryVersion: string;
  readonly payment: Payment;
}
export interface ForgeCollectReceipt {
  readonly claimKey: string;
  readonly attemptKey: string;
  readonly receiptId: string;
  readonly payment: Payment;
}

type Phase =
  | { readonly kind: 'available' }
  | { readonly kind: 'pending'; readonly proposal: ForgeCollectProposal }
  | { readonly kind: 'committed'; readonly receipt: ForgeCollectReceipt };

export interface ForgeCollectState {
  readonly order: DiscoveredForgeOrder;
  readonly claimKey: string;
  readonly attempt: number;
  /** A definitely uncommitted attempt cannot be restarted by its stale nonce. */
  readonly closedRequestIds: readonly string[];
  readonly phase: Phase;
}

type NoDecision = { readonly status: 'denied' | 'pending' | 'not-ready' | 'refresh' };

export type ForgeCollectDecision =
  | NoDecision
  | { readonly status: 'reserve'; readonly state: ForgeCollectState; readonly proposal: ForgeCollectProposal }
  | { readonly status: 'replayed'; readonly receipt: ForgeCollectReceipt };

type VerifiedResult =
  | { readonly kind: 'unknown' }
  // Authoritative proof for this exact attempt AND a durable fence against any late commit.
  // A missing receipt, timeout or failed CAS on a losing draft is not this proof.
  | { readonly kind: 'not-committed' }
  | { readonly kind: 'committed'; readonly receiptId: string; readonly payment: Payment };

export interface ForgeCollectEvidence {
  readonly scope: ForgeCollectScope;
  readonly attemptKey: string;
  /** Decision from the authoritative transaction/recovery layer, never user input. */
  readonly result: VerifiedResult;
}

export type ForgeReconcileDecision =
  | NoDecision
  | { readonly status: 'released'; readonly state: ForgeCollectState }
  | { readonly status: 'committed'; readonly state: ForgeCollectState; readonly receipt: ForgeCollectReceipt }
  | { readonly status: 'replayed'; readonly receipt: ForgeCollectReceipt };

function id(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function item(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
function canonical(ids: readonly number[]): readonly number[] | null {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 4) return null;
  // Array#every ignores holes; Array.from turns holes into rejected undefined entries.
  const values = Array.from(ids);
  if (!values.every(item)) return null;
  return Object.freeze(values.sort((a, b) => a - b));
}
function sameScope(a: ForgeCollectScope, b: ForgeCollectScope): boolean {
  return a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch
    && a.actorId === b.actorId && a.orderId === b.orderId;
}
function sameMaterials(a: readonly number[], b: readonly number[]): boolean {
  const sorted = canonical(b);
  return sorted !== null && a.length === sorted.length && a.every((n, i) => n === sorted[i]);
}
function denied(): NoDecision { return { status: 'denied' }; }
const available = Object.freeze({ kind: 'available' as const });

export function createForgeCollectState(order: DiscoveredForgeOrder): ForgeCollectState {
  const scope = order.scope;
  const materials = canonical(order.materialIds);
  if (order.route !== 'discovered' || !materials || !item(order.productId)
    || ![scope.worldSaveId, scope.saveEpoch, scope.actorId, scope.orderId].every(id)) {
    throw new Error('Invalid discovered forge order');
  }
  return Object.freeze({
    order: Object.freeze({ route: 'discovered', scope: Object.freeze({ ...scope }),
      materialIds: materials, productId: order.productId }),
    claimKey: JSON.stringify(['forge-collect', scope.worldSaveId, scope.saveEpoch, scope.actorId, scope.orderId]),
    attempt: 0,
    closedRequestIds: Object.freeze([]),
    phase: available,
  });
}

/**
 * A reserve is NOT success. External callers must first atomically claim this
 * exact attempt using the previous state/version; CAS elects exactly one
 * proposal, and competing drafts must never apply payment or finalize it. Payment may then be attempted only by a single
 * transactional resolution, fenced by attemptKey and inventoryVersion.
 */
export function decideForgeCollect(
  state: ForgeCollectState, req: ForgeCollectRequest, authority: ForgeCollectAuthority,
): ForgeCollectDecision {
  const { order, phase } = state;
  if (authority.authorized !== true || !sameScope(order.scope, authority.scope)
    || !sameScope(order.scope, req.scope) || !id(req.requestId)
    || req.productId !== order.productId || !sameMaterials(order.materialIds, req.materialIds)) return denied();

  // No re-verification of now-debited inventory is necessary to read a receipt.
  if (phase.kind === 'committed') return { status: 'replayed', receipt: phase.receipt };
  if (phase.kind === 'pending') return { status: 'pending' };
  if (state.closedRequestIds.includes(req.requestId)) return { status: 'refresh' };
  if (authority.check.ready !== true || !id(authority.check.inventoryVersion)) return { status: 'not-ready' };
  const attempt = state.attempt + 1;
  if (!Number.isSafeInteger(attempt)) return { status: 'not-ready' };
  const proposal: ForgeCollectProposal = Object.freeze({
    claimKey: state.claimKey,
    // Two contenders can propose the same ordinal from one base. Bind the
    // exact nonce and checked stock version before the caller elects a winner.
    attemptKey: JSON.stringify([state.claimKey, attempt, req.requestId, authority.check.inventoryVersion]),
    requestId: req.requestId,
    inventoryVersion: authority.check.inventoryVersion,
    payment: Object.freeze({ materialIds: order.materialIds, productId: order.productId, quantity: 1 }),
  });
  const next: ForgeCollectState = Object.freeze({
    ...state, attempt, phase: Object.freeze({ kind: 'pending', proposal }),
  });
  return { status: 'reserve', state: next, proposal };
}

/**
 * Mirrors a verified durable transaction outcome, not an optimistic local
 * write. If storage cannot establish the outcome, stay pending and reconcile;
 * never re-apply payment merely because the original reply was lost.
 */
export function reconcileForgeCollect(
  state: ForgeCollectState, evidence: ForgeCollectEvidence,
): ForgeReconcileDecision {
  if (!sameScope(state.order.scope, evidence.scope)) return denied();
  const phase = state.phase;
  const result = evidence.result;
  const validCommit = (receiptId: string, payment: Payment): boolean =>
    id(receiptId) && payment.quantity === 1 && payment.productId === state.order.productId
    && sameMaterials(state.order.materialIds, payment.materialIds);
  if (phase.kind === 'committed') {
    if (evidence.attemptKey !== phase.receipt.attemptKey || result.kind !== 'committed'
      || result.receiptId !== phase.receipt.receiptId || !validCommit(result.receiptId, result.payment)) return denied();
    return { status: 'replayed', receipt: phase.receipt };
  }
  if (phase.kind !== 'pending' || evidence.attemptKey !== phase.proposal.attemptKey) return denied();
  if (result.kind === 'unknown') return { status: 'pending' };
  if (result.kind === 'not-committed') {
    const next: ForgeCollectState = Object.freeze({
      ...state, closedRequestIds: Object.freeze([...state.closedRequestIds, phase.proposal.requestId]), phase: available,
    });
    return { status: 'released', state: next };
  }
  if (result.kind !== 'committed' || !validCommit(result.receiptId, result.payment)) return denied();
  const receipt: ForgeCollectReceipt = Object.freeze({
    claimKey: state.claimKey, attemptKey: phase.proposal.attemptKey,
    receiptId: result.receiptId, payment: phase.proposal.payment,
  });
  const next: ForgeCollectState = Object.freeze({ ...state, phase: Object.freeze({ kind: 'committed', receipt }) });
  return { status: 'committed', state: next, receipt };
}

import { createOrchardTransferSource } from './r2_orchard_valley_preview.ts';
import { createSugarTransferReceiver, type SugarTideBatch, type SugarTideSeat } from './r2_sugar_tide_shoal_preview.ts';
import { ORCHARD_CONTENT, ORCHARD_MAP } from '../world/chapters/orchard_valley_scene.ts';
import { SUGAR_TIDE_CONTENT, SUGAR_TIDE_MAP } from '../world/chapters/sugar_tide_shoal_scene.ts';

export const ORCHARD_SUGAR_REHEARSAL = 'orchard-valley:sugar-transfer-rehearsal';
export interface OrchardSugarTransferOptions {
  readonly mode: 'in-process-orchard-sugar-transfer';
  readonly backend: 'memory';
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const receiptTag = Symbol('orchard-to-sugar-rehearsal');
export interface OrchardSugarReceipt { readonly [receiptTag]: true }
type Status = 'depositing' | 'held' | 'parked-dry-toast' | 'received' | 'discarded';
interface Ledger {
  deposited: number;
  status: Status;
  parkedToast: SugarTideBatch | null;
  discarded: 'flour' | 'toast' | null;
  receipt: OrchardSugarReceipt | null;
}
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });

/** One test-world/epoch pair; no clock, storage, transport, real farming stock,
 * load-restored claim, temperature validation or formal supply handoff. */
export function createOrchardSugarTransfer(o: OrchardSugarTransferOptions) {
  const keys = ['mode', 'backend', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
  if (!o || typeof o !== 'object' || Object.keys(o).length !== keys.length || !keys.every(k => Object.hasOwn(o, k)) ||
      o.mode !== 'in-process-orchard-sugar-transfer' || o.backend !== 'memory' || !Array.isArray(o.authorizedActors)) {
    throw new Error('Explicit isolated Orchard–Sugar scope required');
  }
  const {worldSaveId, saveEpoch} = o;
  const authorizedActors = Array.from(o.authorizedActors);
  // The two maps share this closure, never an actor-supplied shipment, quantity,
  // scope or receipt. Actual seats and fixture checks stay in their own maps.
  const ledgers = new Map<string, Ledger>();
  const orchard = createOrchardTransferSource({ mode: 'in-process-orchard-valley', backend: 'memory',
    contentKey: ORCHARD_CONTENT, mapVersion: ORCHARD_MAP, worldSaveId, saveEpoch, authorizedActors }, {
    canMill(actor) {
      const l = ledgers.get(actor);
      return l?.status === 'depositing' && l.deposited < 2;
    },
    depositOne(actor) {
      const l = ledgers.get(actor);
      if (!l || l.status !== 'depositing' || l.deposited >= 2) return null;
      return ++l.deposited;
    },
  });
  const receiver = createSugarTransferReceiver({ mode: 'in-process-sugar-tide-shoal', backend: 'memory',
    contentKey: SUGAR_TIDE_CONTENT, mapVersion: SUGAR_TIDE_MAP, worldSaveId, saveEpoch,
    entry: 'orchardQuay', authorizedActors }, {
    claimPair(actor) {
      const l = ledgers.get(actor);
      if (!l || l.status !== 'depositing' || l.deposited !== 2) return false;
      l.status = 'held';
      return true;
    },
    parkDryToast(actor, hold) {
      const l = ledgers.get(actor);
      if (!l || l.status !== 'held' || l.parkedToast !== null) return false;
      l.parkedToast = hold;
      l.status = 'parked-dry-toast';
      return true;
    },
    reclaimDryToast(actor, hold) {
      const l = ledgers.get(actor);
      if (!l || l.status !== 'parked-dry-toast' || l.parkedToast !== hold) return false;
      l.parkedToast = null;
      l.status = 'held';
      return true;
    },
    close(actor, outcome) {
      const l = ledgers.get(actor);
      // Synchronous receiver transition after its own batch/fixture checks.
      if (!l || l.status !== 'held') throw new Error('Orchard–Sugar custody invariant');
      if (outcome === 'received') l.status = 'received';
      else if (outcome === 'return-dry') l.status = 'depositing';
      else {
        l.status = 'discarded';
        l.discarded = outcome === 'discard-flour' ? 'flour' : 'toast';
      }
    },
  });
  const bySeat = new Map<SugarTideSeat, Ledger>();
  for (const {actor, seat} of receiver.seats) {
    const l: Ledger = { deposited: 0, status: 'depositing', parkedToast: null, discarded: null, receipt: null };
    ledgers.set(actor, l);
    bySeat.set(seat, l);
  }
  const {receiveBatch, readReceipt: _trainingReceipt, ...sugar} = receiver;
  const receiptResult = (receipt: OrchardSugarReceipt) =>
    ({ status: 'private-transfer-rehearsal' as const, key: ORCHARD_SUGAR_REHEARSAL, receipt });
  return Object.freeze({
    scope: Object.freeze({ worldSaveId, saveEpoch, mode: o.mode }),
    orchard, sugar: Object.freeze(sugar),
    viewCustody(seat: SugarTideSeat) {
      const l = bySeat.get(seat);
      if (!l) return deny('foreign-seat');
      return { status: 'custody' as const, depositedLots: l.deposited,
        flourInEscrow: l.status === 'depositing' ? l.deposited : 0,
        disposition: l.status, discarded: l.discarded === 'flour' ? {item: 163, count: 2}
          : l.discarded === 'toast' ? {item: 602, count: 1} : null };
    },
    receive(seat: SugarTideSeat, parcel: SugarTideBatch) {
      const l = bySeat.get(seat);
      if (!l) return deny('foreign-seat');
      const result = receiveBatch(seat, parcel);
      if (result.status !== 'private-dry-carry-rehearsal') return result;
      if (l.status !== 'received') throw new Error('Sugar confirmation without custody receipt');
      l.receipt ??= Object.freeze({[receiptTag]: true as const});
      return receiptResult(l.receipt);
    },
    readReceipt(seat: SugarTideSeat, receipt: OrchardSugarReceipt) {
      const l = bySeat.get(seat);
      if (!l) return deny('foreign-seat');
      return l.receipt !== null && l.receipt === receipt ? receiptResult(l.receipt) : deny('stale-receipt');
    },
  });
}

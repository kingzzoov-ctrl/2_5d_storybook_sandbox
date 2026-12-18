import { ITEM_BY_ID, matchRecipeByTags } from '../../../shared/constants/items.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { FluidKind } from '../world/fluid.ts';
import { buildSugarTideShoalScene, SHOAL_NODES, SHOAL_SHORE_SAMPLE, SHOAL_SITES, SHOAL_TRAINING_WATER, SHOAL_WET_SAMPLE,
  SUGAR_TIDE_CHAPTER, SUGAR_TIDE_CONTENT, SUGAR_TIDE_MAP, SUGAR_TIDE_REHEARSAL } from '../world/chapters/sugar_tide_shoal_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

type Entry = 'orchardQuay' | 'serviceLanding';
type Checkpoint = 'shade' | 'backup';
type Site = keyof typeof SHOAL_SITES;
export interface SugarTidePreviewOptions {
  readonly mode: 'in-process-sugar-tide-shoal';
  readonly backend: 'memory';
  readonly contentKey: typeof SUGAR_TIDE_CONTENT;
  readonly mapVersion: typeof SUGAR_TIDE_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly entry: Entry;
  readonly authorizedActors: readonly string[];
}
const seatTag = Symbol('sugar-tide-seat'), batchTag = Symbol('sugar-tide-batch'), receiptTag = Symbol('sugar-tide-trial');
export interface SugarTideSeat { readonly [seatTag]: true }
export interface SugarTideBatch { readonly [batchTag]: true }
export interface SugarTideReceipt { readonly [receiptTag]: true }
type Batch = {
  readonly hold: SugarTideBatch;
  stage: 'sealed-flour' | 'sealed-toast' | 'received';
  flour: number; toast: number;
  wet: boolean; checkpoint: Checkpoint | null;
};
type Member = {
  readonly actor: string;
  surveyed: boolean;
  batch: Batch | null;
  parkedToast: Batch | null;
  receipt: SugarTideReceipt | null;
};
const KEYS = ['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'entry', 'authorizedActors'];
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(v);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const FLOUR = 163, TOAST = 602, OVEN = 508, FLOUR_PER_BATCH = 2, TOAST_PER_BATCH = 1;

/** Sealed local practice, not preserved-delivery. A captive training parcel is
 * attached to the authorized body's measured ground cell while held. There is
 * no thermal model, clock, dynamic chocolate, rigid box, inventory or trade.
 */
interface TransferInput {
  claimPair(actor: string): boolean;
  parkDryToast(actor: string, hold: SugarTideBatch): boolean;
  reclaimDryToast(actor: string, hold: SugarTideBatch): boolean;
  close(actor: string, outcome: 'return-dry' | 'discard-flour' | 'discard-toast' | 'received'): void;
}
export function createSugarTideShoalPreview(options: SugarTidePreviewOptions) {
  const built = makeSugarPreview(options, null);
  return Object.freeze({ ...built, borrowBatch(seat: SugarTideSeat) {
    const result = built.borrowBatch(seat);
    if (result.status === 'denied' && result.reason === 'awaiting-complete-pair') throw new Error('Unexpected standalone transfer');
    return result;
  } });
}

/** Internal composition port. The paired factory, not a seat caller, owns the ledger. */
export function createSugarTransferReceiver(options: SugarTidePreviewOptions, transfer: TransferInput) {
  if (options?.entry !== 'orchardQuay') throw new Error('Paired Sugar practice starts at the Orchard quay approach');
  return makeSugarPreview(options, transfer);
}

function makeSugarPreview(options: SugarTidePreviewOptions, transfer: TransferInput | null) {
  if (!options || typeof options !== 'object' || Object.keys(options).length !== KEYS.length
    || !KEYS.every(k => Object.hasOwn(options, k)) || options.mode !== 'in-process-sugar-tide-shoal'
    || options.backend !== 'memory' || options.contentKey !== SUGAR_TIDE_CONTENT || options.mapVersion !== SUGAR_TIDE_MAP
    || (options.entry !== 'orchardQuay' && options.entry !== 'serviceLanding') || !id(options.worldSaveId)
    || !id(options.saveEpoch) || !Array.isArray(options.authorizedActors) || options.authorizedActors.length < 1
    || options.authorizedActors.length > 4 || !Array.from(options.authorizedActors).every(id)
    || new Set(options.authorizedActors).size !== options.authorizedActors.length) throw new Error('Explicit isolated Sugar Tide scope required');
  const recipe = ITEM_BY_ID.get(TOAST);
  if (recipe?.station !== OVEN || recipe.recipe?.[FLOUR] !== FLOUR_PER_BATCH
    || Object.keys(recipe.recipe).length !== 1 || (recipe.output ?? 1) !== TOAST_PER_BATCH
    || recipe.recipeAnyTag?.length) throw new Error('Sugar Tide requires the reviewed captive oven recipe');

  const { mode, contentKey, mapVersion, worldSaveId, saveEpoch, entry } = options;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, entry, chapter: SUGAR_TIDE_CHAPTER });
  const scene = buildSugarTideShoalScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height;
  const world = new WorldSim({
    sizeCells: scene.engineSize, roomId: JSON.stringify([mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 751, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? SUGAR_TIDE_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'DESSERT' : null,
  });
  for (let y = 0; y < scene.engineSize; y++) {
    for (let x = 0; x < scene.engineSize; x++) world.setCell(x, y, scene.tiles[y * scene.engineSize + x]!);
  }
  // A known standing water calibration tray, never a running tide/cooling process.
  for (const { at: [x, y], amount, base } of scene.initialWater) {
    world.fluid.setCell(x, y, { amount, base });
  }

  const members = new Map<SugarTideSeat, Member>();
  const [sx, sy] = SHOAL_NODES[entry];
  const seats = Object.freeze(Array.from(options.authorizedActors, (actor, i) => {
    const seat: SugarTideSeat = Object.freeze({ [seatTag]: true as const });
    world.addPlayer(actor, sx + 0.5 + (i % 2) * 0.25, sy + 0.5 + Math.floor(i / 2) * 0.25);
    members.set(seat, { actor, surveyed: false, batch: null, parkedToast: null, receipt: null });
    return Object.freeze({ actor, seat });
  }));
  function dry(x: number, y: number) {
    if (!inside(x, y)) return false;
    const t = world.grid.fieldsAt(x, y);
    return t.elev === Elevation.GROUND && t.base === BaseFluid.GOLD_SAND && t.floor === 2 && world.fluid.amountAt(x, y) === 0;
  }
  function near(m: Member, site: Site) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0) return false;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const { anchor, at: [tx, ty], obj } = SHOAL_SITES[site];
    const [ax, ay] = SHOAL_NODES[anchor];
    return dry(x, y) && world.blockAt(x, y) === 0 && Math.abs(x - ax) <= 2 && Math.abs(y - ay) <= 2
      && dry(tx, ty) && world.blockAt(tx, ty) === obj && Math.hypot(p.x - tx - 0.5, p.y - ty - 0.5) <= 2.35
      // The endpoint is a verified fixture; don't trigger LOS's solid-endpoint rescue.
      && !losBlocked(p.x, p.y, tx + 0.5, ty + 0.5,
        (cx, cy) => (cx !== tx || cy !== ty) && (!inside(cx, cy) || isSolidObj(world.blockAt(cx, cy))));
  }
  const owned = (m: Member, hold: SugarTideBatch) => m.batch?.hold === hold ? m.batch : null;
  const tally = (b: Batch) => ({ stage: b.stage, wet: b.wet, checkpoint: b.checkpoint,
    flour: b.flour, toast: b.toast, source: 'local-training' as const });
  function sampleExposure(m: Member, x: number, y: number) {
    const b = m.batch;
    if (!b || b.stage === 'received') return;
    if (world.fluid.amountAt(Math.floor(x), Math.floor(y)) > 0) b.wet = true;
  }

  return Object.freeze({
    scope, seats,
    view(seat: SugarTideSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return { status: 'view' as const, position: world.playerPosition(m.actor), surveyed: m.surveyed,
        batch: m.batch ? tally(m.batch) : null, receiptSigned: m.receipt !== null };
    },
    move(seat: SugarTideSeat, dx: number, dy: number) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.25) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      sampleExposure(m, p.x, p.y);
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      const arrived = world.playerPosition(m.actor)!;
      sampleExposure(m, arrived.x, arrived.y); // an engine slide can move partway even on a rejected step
      return { status: moved ? 'moved' as const : 'blocked' as const, position: arrived };
    },
    readTrainingGauge(seat: SugarTideSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!near(m, 'gauge')) return deny('out-of-reach');
      const shore = world.grid.fieldsAt(...SHOAL_SHORE_SAMPLE);
      const standingWater = world.fluid.amountAt(...SHOAL_WET_SAMPLE);
      if (shore.elev !== Elevation.DEEP || shore.base !== BaseFluid.CHOCO || standingWater !== SHOAL_TRAINING_WATER
        || world.fluid.kindAt(...SHOAL_WET_SAMPLE) !== FluidKind.WATER) return deny('unverified-shore');
      m.surveyed = true;
      return { status: 'checked-training-gauge' as const, hazard: '封闭深沟·低线积水' as const, standingWater };
    },
    borrowBatch(seat: SugarTideSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.surveyed || m.receipt) return deny('wrong-stage');
      if (!near(m, 'dispatch')) return deny('out-of-reach');
      // A parked toast is the same batch and seal, not another claim on the flour.
      const parked = m.parkedToast;
      if (parked !== null) {
        if (m.batch !== null || !transfer?.reclaimDryToast(m.actor, parked.hold)) return deny('custody-unavailable');
        m.parkedToast = null;
        m.batch = parked;
      }
      if (!m.batch && transfer && !transfer.claimPair(m.actor)) return deny('awaiting-complete-pair');
      m.batch ??= { hold: Object.freeze({ [batchTag]: true as const }), stage: 'sealed-flour',
        flour: FLOUR_PER_BATCH, toast: 0, wet: false, checkpoint: null };
      return { status: 'borrowed-practice-lot' as const, hold: m.batch.hold, batch: tally(m.batch) };
    },
    returnBatch(seat: SugarTideSeat, hold: SugarTideBatch) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b || m.receipt) return deny('stale-batch');
      if (!near(m, 'dispatch')) return deny('out-of-reach');
      if (transfer && b.stage === 'sealed-toast' && !b.wet && b.flour === 0 && b.toast === TOAST_PER_BATCH) {
        if (m.parkedToast !== null || !transfer.parkDryToast(m.actor, b.hold)) return deny('custody-unavailable');
        // Off the body: this hold can't cook, receive a seal or get wet while parked.
        m.batch = null;
        m.parkedToast = b;
        return { status: 'parked-dry-toast' as const };
      }
      if (transfer) {
        transfer.close(m.actor, b.toast > 0 ? 'discard-toast' : b.wet ? 'discard-flour' : 'return-dry');
      }
      m.batch = null;
      return { status: 'returned-practice-lot' as const }; // no stock, charge or refund
    },
    workOven(seat: SugarTideSeat, hold: SugarTideBatch) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b) return deny('stale-batch');
      if (b.stage !== 'sealed-flour') return deny('wrong-stage');
      if (b.wet) return deny('wet-seal');
      if (!near(m, 'oven')) return deny('out-of-reach');
      const match = matchRecipeByTags(TOAST, { [FLOUR]: b.flour });
      if (!match.ok || Object.keys(match.consumed).length !== 1 || match.consumed[FLOUR] !== FLOUR_PER_BATCH
        || b.flour !== FLOUR_PER_BATCH || b.toast !== 0) return deny('recipe-cannot-settle');
      b.flour -= match.consumed[FLOUR];
      b.toast = TOAST_PER_BATCH;
      b.stage = 'sealed-toast';
      return { status: 'recipe-resealed' as const, batch: tally(b) };
    },
    checkDrySeal(seat: SugarTideSeat, hold: SugarTideBatch, checkpoint: Checkpoint) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b) return deny('stale-batch');
      if (checkpoint !== 'shade' && checkpoint !== 'backup') return deny('invalid-checkpoint');
      if (b.stage !== 'sealed-toast') return deny('wrong-stage');
      if (!near(m, checkpoint)) return deny('out-of-reach');
      if (b.wet) return deny('wet-seal');
      b.checkpoint ??= checkpoint;
      if (b.checkpoint !== checkpoint) return deny('already-checked');
      return { status: 'checked-dry-seal' as const, checkpoint,
        marker: checkpoint === 'shade' ? '阴棚·方格封签' as const : '干岸·双环封签' as const };
    },
    receiveBatch(seat: SugarTideSeat, hold: SugarTideBatch) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const b = owned(m, hold);
      if (!b) return deny('stale-batch');
      if (b.wet) return deny('wet-seal');
      if (!b.checkpoint || b.flour !== 0 || b.toast !== TOAST_PER_BATCH) return deny('need-oven-and-checkpoint');
      if (!near(m, 'receiving')) return deny('out-of-reach');
      if (transfer && b.stage !== 'received') transfer.close(m.actor, 'received');
      b.stage = 'received';
      m.receipt ??= Object.freeze({ [receiptTag]: true as const });
      return { status: 'private-dry-carry-rehearsal' as const, key: SUGAR_TIDE_REHEARSAL, receipt: m.receipt, batch: tally(b) };
    },
    readReceipt(seat: SugarTideSeat, receipt: SugarTideReceipt) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return m.receipt !== null && m.receipt === receipt
        ? { status: 'private-dry-carry-rehearsal' as const, key: SUGAR_TIDE_REHEARSAL, receipt: m.receipt }
        : deny('stale-receipt');
    },
  });
}

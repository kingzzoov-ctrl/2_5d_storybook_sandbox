import { createHash } from 'node:crypto';
import { BaseFluid, Elevation, type TileFields } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { createR2CreekBayStore, type R2CreekBayStoreOptions, type R2CreekBayStoreSeat } from '../db/r2_creek_bay_store.ts';
import { losBlocked } from '../world/vision.ts';
import type { R2Ch01Public } from '../quests/r2_ch01_progress.ts';
import { CREEK_BAY_GRAYBOX, type GrayboxCell } from '../world/chapters/creek_bay_graybox.ts';
import { type CreekBayHydraulicTerrain } from '../world/chapters/creek_bay_hydraulics.ts';
import type { R2CreekBayPreviewSeat } from './r2_creek_bay_preview.ts';
import type { WorldSim } from './world_sim.ts';

const stations = [
  { node: 'post-office', marker: [36, 48], object: 516 },
  { node: 'post-fork', marker: [36, 44], object: 522 },
  { node: 'upper-gate', marker: [58, 23], object: 516 },
] as const;
const RECEIVE_AT = [57, 21] as const;
const BRIDGE = 381;
const APRON = 2;

export interface R2CreekBayCourierBacking {
  readonly connection: SqlConnection;
  readonly storage: R2CreekBayStoreOptions['storage'];
}
type PreviewScope = Omit<ReturnType<typeof createR2CreekBayStore>['scope'], 'chapter'>;

export function reopenCreekBayCourier(backing: R2CreekBayCourierBacking, scope: PreviewScope, actors: readonly string[]) {
  if (backing === null || typeof backing !== 'object' || Object.keys(backing).length !== 2 ||
      !Object.hasOwn(backing, 'connection') || !Object.hasOwn(backing, 'storage')) {
    throw new Error('D2 requires an explicitly installed dedicated backing');
  }
  // Strictly reopen-only. The owner creates, approves and closes its own
  // connection; an unsuccessful preview install creates neither a schema
  // nor a consignment and does not take ownership of the handle.
  const store = createR2CreekBayStore(backing.connection, {
    mode: 'reopen', storage: backing.storage, scope: { ...scope, chapter: CREEK_BAY_GRAYBOX.chapter }, actors,
  });
  for (const { seat } of store.seats) {
    const current = store.readOwn(seat);
    if (current.status !== 'owned' || current.claims.length > 1) {
      throw new Error('D2 requires at most one installed consignment per actor');
    }
  }
  return store;
}

const isGround = (c: Readonly<TileFields>) => c.elev === Elevation.GROUND &&
  c.base === BaseFluid.GRASS && c.floor === 2;
function anchor(key: string): GrayboxCell {
  const node = CREEK_BAY_GRAYBOX.nodes.find(n => n.id === key && n.domain === 'public');
  if (!node) throw new Error('Missing authored D2 anchor');
  return node.at;
}

function footprint(matrix: number, edgeId: string) {
  const edge = CREEK_BAY_GRAYBOX.edges.find(e => e.id === edgeId && e.kind === 'road');
  if (!edge) throw new Error('Missing authorized D2 road');
  const from = anchor(edge.from), to = anchor(edge.to);
  const out = new Set<number>();
  function patch([x, y]: GrayboxCell, radius: number) {
    for (let ox = -radius; ox <= radius; ox += 1) {
      for (let oy = -radius; oy <= radius; oy += 1) out.add((y + oy) * matrix + x + ox);
    }
  }
  let [x, y] = from;
  patch(from, APRON);
  patch(to, APRON);
  for (const [tx, ty] of [...edge.via, to]) {
    if ((tx === x) === (ty === y)) throw new Error('Invalid D2 road turn');
    while (x !== tx || y !== ty) {
      patch([x, y], 1);
      x += Math.sign(tx - x);
      y += Math.sign(ty - y);
    }
  }
  return out;
}

/** The opt-in D2 variant has actual evidence fixtures, not synthetic NPCs.
 * The back-board stands off the through road; the J lamp is non-solid.
 * U's original handoff position (57,21) stays clear for the sluice. */
export function withCreekBayCourierStations(base: CreekBayHydraulicTerrain): CreekBayHydraulicTerrain {
  const cells = base.cells.slice();
  for (const station of stations) {
    const [x, y] = station.marker;
    const index = y * base.engineSize + x;
    const c = cells[index];
    if (x < 0 || y < 0 || x >= base.width || y >= base.height ||
        !c || !isGround(c) || c.obj !== 0 || base.initialAmounts[index] !== 0) {
      throw new Error('Unsafe D2 fixture position');
    }
    cells[index] = Object.freeze({ ...c, obj: station.object });
  }
  // R04 and R11 are the only two carried legs in this initial engineering slice.
  footprint(base.engineSize, 'R04');
  footprint(base.engineSize, 'R11');
  return Object.freeze({ ...base, cells: Object.freeze(cells) });
}

const tripBrand: unique symbol = Symbol('D2 private in-process trip');
export interface R2CreekBayCourierTrip { readonly [tripBrand]: true }
type Trip = {
  readonly handle: R2CreekBayCourierTrip;
  readonly claimId: string;
  readonly custodyRev: number;
  readonly requestId: string;
  phase: 'to-checkpoint' | 'to-gate' | 'received';
};
/** Local observed installation fact. It is neither sent to seats nor
 * reconstructed from a historical SQLite receipt. */
export interface R2CreekBayCourierDelivery {
  readonly actorId: string;
  readonly claimId: string;
  readonly requestId: string;
  readonly consumedCustodyRev: number;
  readonly receiptKey: string;
  readonly publicRev: number;
  readonly minimumSupplyAtDelivery: boolean;
  readonly scope: ReturnType<typeof reopenCreekBayCourier>['scope'];
}
type Denial =
  | 'FOREIGN_SEAT' | 'D2_ROUTE_REQUIRED' | 'D2_OUT_OF_REACH' | 'D2_ALREADY_CARRYING'
  | 'D2_NO_READY_SEAL' | 'D2_STORE_UNAVAILABLE' | 'D2_STALE_TRIP' | 'D2_WRONG_STAGE';
const deny = <R extends Denial>(reason: R) => ({ status: 'denied' as const, reason });

/** Internal sim attachment. Public calls receive a seat/opaque handle only;
 * positions, route, ready assignment and request keys are engine/store data. */
export function attachCreekBayCourier(
  world: WorldSim,
  seatOwners: readonly { readonly actorId: string; readonly seat: R2CreekBayPreviewSeat }[],
  chosenCourier: (actorId: string) => boolean,
  store: ReturnType<typeof reopenCreekBayCourier>,
  readPublic?: () => R2Ch01Public,
) {
  const roomSeats = new Map(seatOwners.map(({ actorId, seat }) => [seat, actorId]));
  const dbSeats = new Map(store.seats.map(({ actorId, seat }) => [actorId, seat]));
  const trips = new Map<R2CreekBayPreviewSeat, Trip>();
  const deliveries = new Map<R2CreekBayPreviewSeat, R2CreekBayCourierDelivery>();
  const firstLeg = footprint(world.sizeCells, 'R04'), secondLeg = footprint(world.sizeCells, 'R11');
  const [width, height] = CREEK_BAY_GRAYBOX.size;
  const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  type Point = { readonly x: number; readonly y: number; readonly z: number };
  function member(seat: R2CreekBayPreviewSeat) {
    const actorId = roomSeats.get(seat);
    if (actorId === undefined) return null;
    const position = world.playerPosition(actorId);
    const storeSeat = dbSeats.get(actorId);
    return position === null || storeSeat === undefined ? null : { actorId, position, storeSeat };
  }
  function atStation(pos: Point, station: typeof stations[number], stand: GrayboxCell, checkSolidEndpoint = false) {
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || pos.z !== 0) return false;
    const x = Math.floor(pos.x), y = Math.floor(pos.y);
    const [mx, my] = station.marker;
    if (!inMap(x, y) || Math.hypot(pos.x - stand[0] - 0.5, pos.y - stand[1] - 0.5) > 1.25 ||
        Math.hypot(pos.x - mx - 0.5, pos.y - my - 0.5) > 2.5) return false;
    const c = world.grid.fieldsAt(x, y), marker = world.grid.fieldsAt(mx, my);
    return isGround(c) && !isSolidObj(c.obj) && world.fluid.amountAt(x, y) === 0 &&
      isGround(marker) && marker.obj === station.object && world.fluid.amountAt(mx, my) === 0 &&
      !losBlocked(pos.x, pos.y, mx + 0.5, my + 0.5,
        (gx, gy) => !(checkSolidEndpoint && gx === mx && gy === my) &&
          (!inMap(gx, gy) || isSolidObj(world.blockAt(gx, gy))));
  }
  function withinLeg(pos: Point, leg: ReadonlySet<number>) {
    const x = Math.floor(pos.x), y = Math.floor(pos.y);
    if (pos.z !== 0 || !inMap(x, y) || !leg.has(y * world.sizeCells + x)) return false;
    const c = world.grid.fieldsAt(x, y);
    return (isGround(c) && !isSolidObj(c.obj) && world.fluid.amountAt(x, y) === 0) ||
      (c.elev === Elevation.DEEP && c.base === BaseFluid.SHALLOW_WATER && c.floor === 0 && c.obj === BRIDGE);
  }
  function own(seat: R2CreekBayPreviewSeat, handle: R2CreekBayCourierTrip) {
    const actor = member(seat);
    if (!actor) return deny('FOREIGN_SEAT');
    const trip = trips.get(seat);
    if (!trip || trip.handle !== handle) return deny('D2_STALE_TRIP');
    if (!chosenCourier(actor.actorId)) {
      trips.delete(seat);
      return deny('D2_ROUTE_REQUIRED');
    }
    return { status: 'own-trip' as const, ...actor, trip };
  }
  function ownView(seat: R2CreekBayStoreSeat) {
    try {
      const data = store.readOwn(seat);
      return data.status === 'owned' ? data : null;
    } catch { return null; }
  }

  function verifiedDelivery(seat: R2CreekBayPreviewSeat) {
    const actor = member(seat), fact = deliveries.get(seat);
    if (!actor || !fact || actor.actorId !== fact.actorId || !chosenCourier(actor.actorId)) return null;
    const data = ownView(actor.storeSeat);
    // A matching SQL row corroborates the event, not a substitute for the
    // genuine physical trip actually committed by this captive installation.
    if (!data?.claims.some(c => c.claimId === fact.claimId && c.stage === 'consumed' &&
        c.revision === fact.consumedCustodyRev) ||
        !data.receipts.some(r => r.actorId === fact.actorId && r.claimId === fact.claimId &&
        r.requestId === fact.requestId && r.consumedCustodyRev === fact.consumedCustodyRev &&
        r.receiptKey === fact.receiptKey)) return null;
    return fact;
  }

  function atPersonalReturn(seat: R2CreekBayPreviewSeat) {
    const actor = member(seat);
    return actor !== null && atStation(actor.position, stations[2], RECEIVE_AT, true);
  }

  return {
    readDelivery(seat: R2CreekBayPreviewSeat, publicRev: number): R2CreekBayCourierDelivery | null {
      if (deliveries.get(seat)?.publicRev !== publicRev || readPublic?.().publicRev !== publicRev) return null;
      return verifiedDelivery(seat);
    },
    // Story-only checks. A solid verified notice can be the endpoint,
    // but letting the LOS rescue skip intervening obstructions is unsafe.
    atPersonalReturn,
    readPersonalPickup(seat: R2CreekBayPreviewSeat, handle: R2CreekBayCourierTrip) {
      const m = member(seat), trip = trips.get(seat);
      if (!m || !trip || trip.handle !== handle || trip.phase !== 'to-checkpoint' || !chosenCourier(m.actorId) ||
          !atStation(m.position, stations[0], anchor('post-office'), true)) return null;
      // Same synchronous successful pickup, whose ready row was read
      // by beginCourierTrip. Only the actual local issued handle matches.
      return { actorId: m.actorId, pickupRequestId: trip.requestId };
    },
    readPersonalDelivery(seat: R2CreekBayPreviewSeat) {
      // An early delivery keeps its original witnessable status if the
      // public revision advanced. The separate commission gate above does not.
      return atPersonalReturn(seat) ? verifiedDelivery(seat) : null;
    },
    /** Read the actual post-collision body, including a partially blocked move. */
    afterMove(seat: R2CreekBayPreviewSeat) {
      const actor = member(seat), trip = trips.get(seat);
      if (!trip) return;
      if (!actor || !withinLeg(actor.position, trip.phase === 'to-checkpoint' ? firstLeg : secondLeg)) trips.delete(seat);
    },
    api: {
      beginCourierTrip(seat: R2CreekBayPreviewSeat) {
        const actor = member(seat);
        if (!actor) return deny('FOREIGN_SEAT');
        if (!chosenCourier(actor.actorId)) return deny('D2_ROUTE_REQUIRED');
        if (!atStation(actor.position, stations[0], anchor('post-office'))) return deny('D2_OUT_OF_REACH');
        if (trips.has(seat)) return deny('D2_ALREADY_CARRYING');
        const data = ownView(actor.storeSeat);
        if (!data) return deny('D2_STORE_UNAVAILABLE');
        const claim = data.claims.find(c => c.stage === 'ready');
        if (!claim) return deny('D2_NO_READY_SEAL');
        if (data.claims.length !== 1) return deny('D2_STORE_UNAVAILABLE');
        const handle: R2CreekBayCourierTrip = Object.freeze({ [tripBrand]: true as const });
        const requestId = 'd2-' + createHash('sha256').update(JSON.stringify([
          store.scope.worldSaveId, store.scope.saveEpoch, actor.actorId, claim.claimId,
        ])).digest('hex');
        trips.set(seat, { handle, claimId: claim.claimId, custodyRev: claim.revision, requestId, phase: 'to-checkpoint' });
        return { status: 'carrying' as const, trip: handle, next: 'post-fork' as const };
      },
      checkCourierTrip(seat: R2CreekBayPreviewSeat, handle: R2CreekBayCourierTrip) {
        const carrier = own(seat, handle);
        if (carrier.status === 'denied') return carrier;
        if (carrier.trip.phase !== 'to-checkpoint') return deny('D2_WRONG_STAGE');
        if (!atStation(carrier.position, stations[1], anchor('post-fork'))) return deny('D2_OUT_OF_REACH');
        carrier.trip.phase = 'to-gate';
        return { status: 'checked' as const, next: 'upper-gate' as const };
      },
      receiveCourierTrip(seat: R2CreekBayPreviewSeat, handle: R2CreekBayCourierTrip) {
        const carrier = own(seat, handle);
        if (carrier.status === 'denied') return carrier;
        if (carrier.trip.phase === 'to-checkpoint') return deny('D2_WRONG_STAGE');
        if (!atStation(carrier.position, stations[2], RECEIVE_AT)) return deny('D2_OUT_OF_REACH');
        const { claimId, requestId, custodyRev } = carrier.trip;
        const priorPublic = readPublic?.();
        try {
          const result = store.receive(carrier.storeSeat, { scope: store.scope, requestId, claimId, expectedCustodyRev: custodyRev });
          if (result.status === 'denied') {
            trips.delete(seat);
            return deny('D2_NO_READY_SEAL');
          }
          carrier.trip.phase = 'received';
          const r = result.receipt;
          if (result.status === 'committed' && priorPublic !== undefined &&
              readPublic?.() === priorPublic && trips.get(seat) === carrier.trip &&
              r.actorId === carrier.actorId && r.claimId === claimId && r.requestId === requestId &&
              r.priorCustodyRev === custodyRev && r.consumedCustodyRev === custodyRev + 1) {
            deliveries.set(seat, Object.freeze({ actorId: r.actorId, claimId, requestId,
              consumedCustodyRev: r.consumedCustodyRev, receiptKey: r.receiptKey,
              scope: store.scope, publicRev: priorPublic.publicRev, minimumSupplyAtDelivery: priorPublic.minimumSupply }));
          }
          return result;
        } catch {
          // The connection remains caller-owned. Retrying our same key at
          // the actual dropoff handles an uncertain return without a new bag.
          return deny('D2_STORE_UNAVAILABLE');
        }
      },
      cancelCourierTrip(seat: R2CreekBayPreviewSeat, handle: R2CreekBayCourierTrip) {
        const carrier = own(seat, handle);
        if (carrier.status === 'denied') return carrier;
        trips.delete(seat);
        return { status: 'left-trip' as const };
      },
      readCourierReceipts(seat: R2CreekBayPreviewSeat) {
        const actor = member(seat);
        if (!actor) return deny('FOREIGN_SEAT');
        const data = ownView(actor.storeSeat);
        return data === null ? deny('D2_STORE_UNAVAILABLE') :
          { status: 'courier-receipts' as const, receipts: data.receipts };
      },
    },
  };
}

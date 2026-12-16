import { createDawnTownPreview, type DawnTownBookmark, type DawnTownShift } from './r2_dawn_town_preview.ts';
import { createR2CreekBayCourierPreview } from './r2_creek_bay_preview.ts';
import type { R2CreekBayCourierBacking, R2CreekBayCourierTrip } from './r2_creek_bay_courier.ts';
import { DAWN_TOWN_CONTENT, DAWN_TOWN_NODES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../world/chapters/creek_bay_hydraulics.ts';

export interface DawnCreekPassageOptions {
  readonly mode: 'in-process-dawn-creek@1';
  readonly backend: 'memory';
  readonly contentKey: typeof DAWN_TOWN_CONTENT;
  readonly townVersion: typeof DAWN_TOWN_VERSION;
  readonly creekVersion: typeof CREEK_BAY_HYDRAULIC_MAP_VERSION;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
  /** Required by the underlying @2 installer. No valve controls on this port. */
  readonly hydraulicOperators: readonly string[];
}
const fields: readonly (keyof DawnCreekPassageOptions)[] = [
  'mode', 'backend', 'contentKey', 'townVersion', 'creekVersion',
  'worldSaveId', 'saveEpoch', 'authorizedActors', 'hydraulicOperators',
];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
type Area = 'dawn-town' | 'creek-bay';
type Pending = Readonly<{
  status: 'ready';
  destination: Area;
  cancel(): { status: 'cancelled' } | ReturnType<typeof deny<'already-crossed'>>;
  cross(): { status: 'crossed'; destination: Area } | ReturnType<typeof deny<'cancelled' | 'gate-unavailable'>>;
}>;
type Body = { x: number; y: number; z: number };
function onPad(p: Body | null, x: number, y: number) {
  return p !== null && p.z === 0 && Math.abs(p.x - x - 0.5) <= 0.25 && Math.abs(p.y - y - 0.5) <= 0.25;
}

/**
 * Trusted installer only. Two captive, non-ticking rooms; per actor just one
 * current action port. This is NOT transferring a network session or a save.
 * The caller owns a dedicated, already staged #738 :memory: connection.
 */
export function createDawnCreekPassage(
  options: DawnCreekPassageOptions, memoryConnection: R2CreekBayCourierBacking['connection'],
) {
  if (!options || typeof options !== 'object' || Reflect.ownKeys(options).length !== fields.length ||
      fields.some(k => !Object.hasOwn(options, k))) throw new Error('Explicit Dawn/Creek scope required');
  const { mode, backend, contentKey, townVersion, creekVersion, worldSaveId, saveEpoch, authorizedActors, hydraulicOperators } = options;
  if (mode !== 'in-process-dawn-creek@1' || backend !== 'memory' ||
      contentKey !== DAWN_TOWN_CONTENT || contentKey !== CREEK_BAY_GRAYBOX.contentKey ||
      townVersion !== DAWN_TOWN_VERSION || creekVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION ||
      !Array.isArray(authorizedActors) || !Array.isArray(hydraulicOperators)) {
    throw new Error('Incompatible Dawn/Creek passage');
  }
  const actors: string[] = Array.from(authorizedActors);
  const shared = { backend, contentKey, worldSaveId, saveEpoch, authorizedActors: actors };
  const town = createDawnTownPreview({ ...shared, mode: 'in-process-dawn-town', mapVersion: townVersion });
  const creek = createR2CreekBayCourierPreview({
    ...shared, mode: 'in-process-courier-preview', mapVersion: creekVersion,
    hydraulicOperators: Array.from(hydraulicOperators),
  }, { connection: memoryConnection, storage: { kind: 'memory' } });

  // The outer edge of A's dry apron, not the board itself. R00 joins
  // W0 (the external threshold) to W (the safe interior arrival landmark).
  const [ax, ay] = DAWN_TOWN_NODES.gate;
  const w0 = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === 'west-boundary');
  const w = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === 'west-entry');
  if (!w0 || !w || w0.at[0] !== 0 || w0.at[1] !== 34 || w.at[0] !== 6 || w.at[1] !== 34 ||
      CREEK_BAY_GRAYBOX.entry !== w.id || !CREEK_BAY_GRAYBOX.edges.some(e => e.id === 'R00' &&
        e.kind === 'road' && !e.closable && e.from === w0.id && e.to === w.id && e.steps === 6 && !e.via.length)) {
    throw new Error('Missing authored west entrance');
  }
  const [wx, wy] = w0.at;
  function bind(actorId: string) {
    const home = town.seats.find(row => row.actor === actorId);
    const away = creek.seats.find(row => row.actorId === actorId);
    if (!home || !away) throw new Error('Unpaired passage member');
    const a = home.seat, b = away.seat;

    // @2 spawns at W (or one cell east). Park the dormant body at W0 using
    // collision, before issuing any port. No acceptance, route or credit.
    const spawn = creek.view(b);
    if (spawn.status !== 'view' || spawn.actorId !== actorId || spawn.position.z !== 0 ||
        spawn.position.y !== wy + 0.5 || ![6.5, 7.5].includes(spawn.position.x)) {
      throw new Error('Unexpected west arrival position');
    }
    const steps = (spawn.position.x - wx - 0.5) * 4;
    for (let i = 0; i < steps; i++) {
      const r = creek.move(b, -0.25, 0);
      if (r.status !== 'moved' || r.position.x !== spawn.position.x - (i + 1) / 4 ||
          r.position.y !== wy + 0.5 || r.position.z !== 0) throw new Error('West road obstructed');
    }

    let bookmark: DawnTownBookmark | null = null;
    let shift: DawnTownShift | null = null;
    let trip: R2CreekBayCourierTrip | null = null;
    let pending: Pending | null = null;
    let revision = 0;
    function gatesReady() {
      const t = town.view(a), c = creek.view(b);
      return !!bookmark && town.readPersonalBookmark(a, bookmark).status === 'personal-bookmark' &&
        t.status === 'view' && onPad(t.position, ax - 2, ay) &&
        c.status === 'view' && c.actorId === actorId && onPad(c.position, wx, wy);
    }
    function prepare(visit: number, destination: Area) {
      if (revision !== visit) return deny('stale-visit');
      if (pending) return pending;
      if (!bookmark) return deny('bookmark-required');
      if (!gatesReady()) return deny('gate-unavailable');
      let state: 'ready' | 'cancelled' | 'crossed' = 'ready';
      const receipt = Object.freeze({ status: 'crossed' as const, destination });
      const ticket: Pending = Object.freeze({
        status: 'ready' as const, destination,
        cancel() {
          if (state === 'crossed') return deny('already-crossed');
          if (state === 'ready') {
            state = 'cancelled';
            pending = null;
          }
          return { status: 'cancelled' as const };
        },
        cross() {
          // Replaying an old success only reads its result. It cannot
          // flip a later visit back, release a later lock or grant a port.
          if (state === 'crossed') return receipt;
          if (state === 'cancelled') return deny('cancelled');
          if (!gatesReady()) return deny('gate-unavailable');
          state = 'crossed';
          pending = null;
          revision++;
          current = destination === 'creek-bay' ? creekVisit(revision) : townVisit(revision);
          return receipt;
        },
      });
      pending = ticket;
      return ticket;
    }
    function guard<T>(visit: number, action: () => T) {
      if (revision !== visit) return deny('stale-visit');
      if (pending) return deny('passage-pending');
      return action();
    }
    function townVisit(visit: number) {
      return Object.freeze({
        area: 'dawn-town' as const,
        view: () => guard(visit, () => town.view(a)),
        move: (dx: number, dy: number) => guard(visit, () => town.move(a, dx, dy)),
        readBucket: () => guard(visit, () => town.readEmptyFountain(a)),
        chooseShift: (route: 'workshop' | 'postal') => guard(visit, () => town.chooseFirstShift(a, route)),
        takeShift: () => guard(visit, () => {
          const r = town.takeShift(a);
          if (r.status === 'denied') return r;
          shift = r.shift;
          return { status: r.status, route: r.route };
        }),
        operateLever: (op: 'set-stop' | 'press') => guard(visit, () =>
          shift ? town.operateWorkshopLever(a, shift, op) : deny('missing-shift')),
        finishShift: () => guard(visit, () => shift ? town.finishShift(a, shift) : deny('missing-shift')),
        returnShift: () => guard(visit, () => shift ? town.returnUncheckedShift(a, shift) : deny('missing-shift')),
        verifyLamp: () => guard(visit, () => town.verifyReturnLamp(a)),
        sign: () => guard(visit, () => {
          const r = town.signPersonalBookmark(a);
          if (r.status === 'denied') return r;
          bookmark = r.bookmark;
          return { status: r.status };
        }),
        prepare: () => prepare(visit, 'creek-bay'),
      });
    }
    function creekVisit(visit: number) {
      return Object.freeze({
        area: 'creek-bay' as const,
        view: () => guard(visit, () => creek.view(b)),
        move: (dx: number, dy: number) => guard(visit, () => creek.move(b, dx, dy)),
        acceptCourier: () => guard(visit, () => creek.acceptFixedCh01(b, 'courier')),
        collect: () => guard(visit, () => {
          const r = creek.beginCourierTrip(b);
          if (r.status === 'denied') return r;
          trip = r.trip;
          return { status: r.status, next: r.next };
        }),
        check: () => guard(visit, () => trip ? creek.checkCourierTrip(b, trip) : deny('missing-trip')),
        receive: () => guard(visit, () => trip ? creek.receiveCourierTrip(b, trip) : deny('missing-trip')),
        cancelTrip: () => guard(visit, () => trip ? creek.cancelCourierTrip(b, trip) : deny('missing-trip')),
        receipts: () => guard(visit, () => creek.readCourierReceipts(b)),
        prepare: () => prepare(visit, 'dawn-town'),
      });
    }
    let current: ReturnType<typeof townVisit> | ReturnType<typeof creekVisit> = townVisit(revision);
    return Object.freeze({ actorId, current: () => current });
  }
  // Installer roster only. Dispatch exactly one bound current() per member;
  // never forward the roster, connection or either room to a client.
  return Object.freeze(actors.map(bind));
}

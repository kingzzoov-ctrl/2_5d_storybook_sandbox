import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import {
  buildNightKilnScene, KILN_ARCHIVE_RECORDS, KILN_EMPTY_SOCKET, KILN_NODES, KILN_PROBE_MARKS, KILN_SITES,
  NIGHT_KILN_CHAPTER, NIGHT_KILN_CONTENT, NIGHT_KILN_EVIDENCE, NIGHT_KILN_MAP,
  nightKilnEngineCellReader, type KilnCell,
} from '../world/chapters/night_kiln_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export interface NightKilnPreviewOptions {
  readonly mode: 'in-process-night-kiln';
  readonly backend: 'memory';
  readonly contentKey: typeof NIGHT_KILN_CONTENT;
  readonly mapVersion: typeof NIGHT_KILN_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const seatTag = Symbol('night-kiln-seat'), kitTag = Symbol('night-kiln-kit'), proofTag = Symbol('night-kiln-proof');
export interface NightKilnSeat { readonly [seatTag]: true }
export interface NightKilnKit { readonly [kitTag]: true }
export interface NightKilnProof { readonly [proofTag]: true }
type Route = 'lamp-check' | 'sealed-walk';
type Observation = 'dark-cradle' | 'retreat-mark';
type ArchiveRow = keyof typeof KILN_ARCHIVE_RECORDS;
type Site = keyof typeof KILN_SITES;
type Checkout = {
  readonly kit: NightKilnKit; readonly route: Route; darkSeen: boolean; returnSeen: boolean;
  checkedWest: boolean; worked: boolean; retreatConfirmed: boolean; manualVersion: string | null; handoffRead: boolean;
};
type Member = { readonly actor: string; checkout: Checkout | null; proof: NightKilnProof | null };
const KEYS = ['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(v);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const ARCHIVE_REACH = 1.7;

/** Captive non-audio walkthrough. No source emits real photons, airflow, clock,
 * cargo, life, or a public world transition; a passed trial only marks this seat.
 */
export function createNightKilnPreview(options: NightKilnPreviewOptions) {
  if (!options || typeof options !== 'object' || Object.keys(options).length !== KEYS.length
    || !KEYS.every(k => Object.hasOwn(options, k)) || options.mode !== 'in-process-night-kiln'
    || options.backend !== 'memory' || options.contentKey !== NIGHT_KILN_CONTENT || options.mapVersion !== NIGHT_KILN_MAP
    || !id(options.worldSaveId) || !id(options.saveEpoch) || !Array.isArray(options.authorizedActors)
    || options.authorizedActors.length < 1 || options.authorizedActors.length > 4
    || !Array.from(options.authorizedActors).every(id) || new Set(options.authorizedActors).size !== options.authorizedActors.length) {
    throw new Error('Explicit isolated Night Kiln scope required');
  }
  const { mode, contentKey, mapVersion, worldSaveId, saveEpoch } = options;
  const scope = Object.freeze({ contentKey, mapVersion, worldSaveId, saveEpoch, chapter: NIGHT_KILN_CHAPTER });
  const scene = buildNightKilnScene();
  const engineCell = nightKilnEngineCellReader(scene);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height;
  const world = new WorldSim({
    sizeCells: scene.engineSize, roomId: JSON.stringify([mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 747, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? NIGHT_KILN_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'CAVERN' : null,
  });
  for (let y = 0; y < scene.engineSize; y++) {
    for (let x = 0; x < scene.engineSize; x++) world.setCell(x, y, engineCell(x, y));
  }

  const members = new Map<NightKilnSeat, Member>();
  const seats = Object.freeze(Array.from(options.authorizedActors, (actor, i) => {
    const seat: NightKilnSeat = Object.freeze({ [seatTag]: true as const });
    world.addPlayer(actor, scene.entry[0] + 0.5 + (i % 2) * 0.25, scene.entry[1] + 0.5 + Math.floor(i / 2) * 0.25);
    members.set(seat, { actor, checkout: null, proof: null });
    return Object.freeze({ actor, seat });
  }));
  const obstructed = (x: number, y: number) => !inside(x, y) || isSolidObj(world.blockAt(x, y));
  function dryLevelGround(x: number, y: number) {
    if (!inside(x, y)) return false;
    const tile = world.grid.fieldsAt(x, y);
    return tile.elev === Elevation.GROUND && tile.base === BaseFluid.ROCK && tile.floor === 2
      && world.fluid.amountAt(x, y) === 0;
  }
  // LOS intentionally fail-opens on solid endpoints (spawn rescue). The
  // caller verifies the furnishing; mask its exact destination, never a wall.
  function sightFrom(x: number, y: number, target: KilnCell) {
    const [tx, ty] = target;
    return inside(tx, ty) && !obstructed(Math.floor(x), Math.floor(y))
      && !losBlocked(x, y, tx + 0.5, ty + 0.5, (cx, cy) => (cx !== tx || cy !== ty) && obstructed(cx, cy));
  }
  function near(m: Member, site: Site, reach = 2.35) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0) return false;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const { anchor, at: [tx, ty], obj } = KILN_SITES[site];
    const [ax, ay] = KILN_NODES[anchor];
    return dryLevelGround(x, y) && world.blockAt(x, y) === 0 && Math.abs(x - ax) <= 2 && Math.abs(y - ay) <= 2
      && dryLevelGround(tx, ty) && world.blockAt(tx, ty) === obj
      && Math.hypot(p.x - tx - 0.5, p.y - ty - 0.5) <= reach
      && sightFrom(p.x, p.y, [tx, ty]);
  }
  const exact = (m: Member, kit: NightKilnKit) => m.checkout?.kit === kit ? m.checkout : null;
  const sampled = (c: Checkout) => c.darkSeen && c.returnSeen;
  const retreatHasMarkers = (m: Member) => near(m, 'retreatLamp') && near(m, 'retreatSign');
  function clearRay(origin: KilnCell, target: KilnCell) {
    return sightFrom(origin[0] + 0.5, origin[1] + 0.5, target);
  }
  function observedSocket(m: Member) {
    const p = world.playerPosition(m.actor), [x, y] = KILN_EMPTY_SOCKET;
    return !!p && dryLevelGround(x, y) && world.blockAt(x, y) === 0
      && Math.hypot(p.x - x - 0.5, p.y - y - 0.5) <= 2.35
      && sightFrom(p.x, p.y, KILN_EMPTY_SOCKET);
  }
  return Object.freeze({
    scope, seats,
    view(seat: NightKilnSeat) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = m.checkout;
      return { status: 'view' as const, position: world.playerPosition(m.actor), desk: 'posted-notice' as const,
        rehearsal: c ? {
          route: c.route, darkSeen: c.darkSeen, returnSeen: c.returnSeen, worked: c.worked,
          retreatConfirmed: c.retreatConfirmed, originalRead: c.manualVersion !== null, handoffRead: c.handoffRead,
        } : null, evidenceSigned: m.proof !== null };
    },
    move(seat: NightKilnSeat, dx: number, dy: number) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    borrowKit(seat: NightKilnSeat, route: Route) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      if (route !== 'lamp-check' && route !== 'sealed-walk') return deny('invalid-route');
      if (m.proof || (m.checkout && route !== m.checkout.route)) return deny('wrong-stage');
      if (!near(m, 'loanDesk')) return deny('out-of-reach');
      m.checkout ??= { kit: Object.freeze({ [kitTag]: true as const }), route,
        darkSeen: false, returnSeen: false, checkedWest: false, worked: false,
        retreatConfirmed: false, manualVersion: null, handoffRead: false };
      return { status: 'borrowed-for-inspection' as const, kit: m.checkout.kit };
    },
    returnKit(seat: NightKilnSeat, kit: NightKilnKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      // Return the issued kit at the original desk even after signing; the record is separate.
      if (!exact(m, kit)) return deny('stale-kit');
      if (!near(m, 'loanDesk')) return deny('out-of-reach');
      m.checkout = null;
      return { status: 'returned-no-stock' as const };
    },
    observe(seat: NightKilnSeat, kit: NightKilnKit, mark: Observation) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = exact(m, kit);
      if (!c || m.proof) return deny('stale-kit');
      if (mark !== 'dark-cradle' && mark !== 'retreat-mark') return deny('invalid-observation');
      if (mark === 'dark-cradle') {
        if (!near(m, 'darkMarker')) return deny('out-of-reach');
        if (!observedSocket(m)) return deny('fixture-unavailable');
        c.darkSeen = true;
        return { status: 'observed' as const, shape: '空灯座·横槽' as const };
      }
      if (!retreatHasMarkers(m)) return deny('out-of-reach');
      c.returnSeen = true;
      return { status: 'observed' as const, shape: '回井灯·双风片' as const };
    },
    checkLampLever(seat: NightKilnSeat, kit: NightKilnKit, mark: 'clear-notch' | 'blind-recess') {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = exact(m, kit);
      if (!c || m.proof) return deny('stale-kit');
      if (c.route !== 'lamp-check') return deny('wrong-route');
      if (!sampled(c)) return deny('need-both-marks');
      if (mark !== 'clear-notch' && mark !== 'blind-recess') return deny('invalid-observation');
      if (!near(m, 'testLever')) return deny('out-of-reach');
      const target = mark === 'clear-notch' ? KILN_PROBE_MARKS.clear : KILN_PROBE_MARKS.blocked;
      if (world.blockAt(...target) !== 516) return deny('fixture-unavailable');
      if (!clearRay(KILN_SITES.testLever.at, target)) return deny('blocked-recess');
      if (mark !== 'clear-notch') return deny('fixture-unavailable');
      c.worked = true;
      return { status: 'verified-clear-lamp-line' as const, shape: '净路·右缺口' as const };
    },
    checkSealedWalk(seat: NightKilnSeat, kit: NightKilnKit, station: 'west' | 'east') {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = exact(m, kit);
      if (!c || m.proof) return deny('stale-kit');
      if (c.route !== 'sealed-walk') return deny('wrong-route');
      if (!sampled(c)) return deny('need-both-marks');
      if (station !== 'west' && station !== 'east') return deny('invalid-station');
      if (!near(m, station === 'west' ? 'westCheck' : 'eastCheck')) return deny('out-of-reach');
      if (station === 'west') c.checkedWest = true;
      else if (c.checkedWest) c.worked = true;
      else return deny('need-first-checkpoint');
      return { status: 'marked-protective-walk' as const, station };
    },
    confirmRetreat(seat: NightKilnSeat, kit: NightKilnKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = exact(m, kit);
      if (!c || m.proof) return deny('stale-kit');
      if (!c.worked) return deny('need-safe-work');
      if (!retreatHasMarkers(m)) return deny('out-of-reach');
      c.retreatConfirmed = true;
      return { status: 'confirmed-retreat' as const };
    },
    readArchive(seat: NightKilnSeat, kit: NightKilnKit, row: ArchiveRow) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = exact(m, kit);
      if (!c || m.proof) return deny('stale-kit');
      if (!c.retreatConfirmed) return deny('need-retreat');
      if (row !== 'manual' && row !== 'handoff') return deny('invalid-record');
      if (!near(m, row, ARCHIVE_REACH)) return deny('out-of-reach');
      if (row === 'manual') c.manualVersion = KILN_ARCHIVE_RECORDS.manual.version;
      else if (c.manualVersion === KILN_ARCHIVE_RECORDS.handoff.confirms) c.handoffRead = true;
      else return deny('need-original');
      return { status: 'observed-local-record' as const, record: { ...KILN_ARCHIVE_RECORDS[row] } };
    },
    signShiftManual(seat: NightKilnSeat, kit: NightKilnKit) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      const c = exact(m, kit);
      if (!c) return deny('stale-kit');
      if (!c.handoffRead || c.manualVersion !== KILN_ARCHIVE_RECORDS.manual.version) return deny('need-archive-pair');
      if (!near(m, 'handoff', ARCHIVE_REACH)) return deny('out-of-reach');
      m.proof ??= Object.freeze({ [proofTag]: true as const });
      return { status: 'private-shallow-trial' as const, key: NIGHT_KILN_EVIDENCE, proof: m.proof };
    },
    readShiftManual(seat: NightKilnSeat, proof: NightKilnProof) {
      const m = members.get(seat);
      if (!m) return deny('foreign-seat');
      return m.proof !== null && m.proof === proof
        ? { status: 'private-shallow-trial' as const, key: NIGHT_KILN_EVIDENCE, proof: m.proof }
        : deny('stale-proof');
    },
  });
}

import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { buildCrimsonWindpassScene, WINDPASS_CHAPTER, WINDPASS_CONTENT, WINDPASS_MAP, WINDPASS_NODES,
  WINDPASS_SHIFT_EVIDENCE, WINDPASS_SHIFT_MARKS, WINDPASS_SITES } from '../world/chapters/crimson_windpass_scene.ts';
import {
  buildWindCloudPassageScene, WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_SITES, WIND_CLOUD_W8,
} from '../world/chapters/wind_cloud_passage_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export interface CrimsonWindpassPreviewOptions {
  readonly mode: 'in-process-crimson-windpass';
  readonly backend: 'memory';
  readonly contentKey: typeof WINDPASS_CONTENT;
  readonly mapVersion: typeof WINDPASS_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
export interface CrimsonWindpassW8Options extends Omit<CrimsonWindpassPreviewOptions, 'mode' | 'mapVersion'> {
  readonly mode: 'in-process-crimson-windpass-w8@1';
  readonly mapVersion: typeof WIND_CLOUD_PASSAGE_MAP;
}
const seatKey = Symbol('windpass-seat'), holdKey = Symbol('windpass-hold'), resultKey = Symbol('windpass-result');
export interface WindpassSeat { readonly [seatKey]: true }
export interface WindpassCalibrator { readonly [holdKey]: true }
export interface WindpassShiftEvidence { readonly [resultKey]: true }
type Station = keyof typeof WINDPASS_SHIFT_MARKS;
type Motif = typeof WINDPASS_SHIFT_MARKS[Station]['motif'];
type Site = keyof typeof WINDPASS_SITES;
const STATION_SITES = { lower: 'lowerMarker', upper: 'upperMarker' } as const;
const KEYS = ['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'authorizedActors'];
const validId = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s);
const isStation = (s: unknown): s is Station => s === 'lower' || s === 'upper';
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
interface Calibration {
  readonly hold: WindpassCalibrator;
  readonly seen: Set<Station>;
  readonly aligned: Set<Station>;
  returnedViaExterior: boolean;
}
interface Member {
  readonly actor: string;
  practice: Calibration | null;
  evidence: WindpassShiftEvidence | null;
}

/** Scoped opt-in memory rehearsal: no audio/weather/clock/public transition or WorldSim exposure. */
export function createCrimsonWindpassPreview(o: CrimsonWindpassPreviewOptions) {
  return installWindpass(o, false).practice;
}

/** The walked dispatch reuses the authored W8 terrain, which keeps the
 * optional grate closed and the permanent sheltered approach walkable. */
export function createCrimsonWindpassW8Practice(o: CrimsonWindpassW8Options) {
  return Object.freeze(installWindpass(o, true));
}

function installWindpass<O extends CrimsonWindpassPreviewOptions | CrimsonWindpassW8Options>(o: O, w8: boolean) {
  if (!o || typeof o !== 'object' || Object.keys(o).length !== KEYS.length || !KEYS.every(k => Object.hasOwn(o, k)) ||
      o.mode !== (w8 ? 'in-process-crimson-windpass-w8@1' : 'in-process-crimson-windpass') || o.backend !== 'memory' || o.contentKey !== WINDPASS_CONTENT ||
      o.mapVersion !== (w8 ? WIND_CLOUD_PASSAGE_MAP : WINDPASS_MAP) || !validId(o.worldSaveId) || !validId(o.saveEpoch) ||
      !Array.isArray(o.authorizedActors) || o.authorizedActors.length < 1 || o.authorizedActors.length > 4 ||
      !Array.from(o.authorizedActors).every(validId) || new Set(o.authorizedActors).size !== o.authorizedActors.length) {
    throw new Error('Explicit isolated Windpass scope required');
  }
  const { contentKey, mapVersion, worldSaveId, saveEpoch } = o;
  const scope = Object.freeze({ contentKey, mapVersion: mapVersion as O['mapVersion'], worldSaveId, saveEpoch, chapter: WINDPASS_CHAPTER });
  const layout = w8 ? buildWindCloudPassageScene() : buildCrimsonWindpassScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < layout.width && y < layout.height;
  const world = new WorldSim({
    sizeCells: layout.engineSize, roomId: JSON.stringify([o.mode, contentKey, mapVersion, worldSaveId, saveEpoch]),
    seed: 745, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? WINDPASS_CHAPTER : null,
    biomeAt: (x, y) => inside(x, y) ? 'SAKURA' : null,
  });
  for (let y = 0; y < layout.engineSize; y++) {
    for (let x = 0; x < layout.engineSize; x++) world.setCell(x, y, layout.tiles[y * layout.engineSize + x]!);
  }
  const people = new Map<WindpassSeat, Member>();
  const seats = Object.freeze(Array.from(o.authorizedActors, (actor, i) => {
    const seat: WindpassSeat = Object.freeze({ [seatKey]: true as const });
    world.addPlayer(actor, layout.entry[0] + 0.5 + (i % 2) * 0.25, layout.entry[1] + 0.5 + Math.floor(i / 2) * 0.25);
    people.set(seat, { actor, practice: null, evidence: null });
    return Object.freeze({ actor, seat });
  }));
  function eligibleAt(m: Member, site: Site) {
    const p = world.playerPosition(m.actor);
    if (!p || p.z !== 0) return false;
    const [hx, hy] = [Math.floor(p.x), Math.floor(p.y)];
    const { anchor, at: [x, y], obj } = WINDPASS_SITES[site];
    const [ax, ay] = WINDPASS_NODES[anchor];
    if (!inside(hx, hy) || Math.abs(hx - ax) > 2 || Math.abs(hy - ay) > 2) return false;
    const tile = world.grid.fieldsAt(hx, hy);
    return tile.elev === Elevation.GROUND && tile.base === BaseFluid.GRASS && tile.floor === 2 &&
      tile.obj === 0 && world.blockAt(x, y) === obj &&
      Math.hypot(p.x - x - 0.5, p.y - y - 0.5) <= 2.35 &&
      // Skip only the verified target so a solid fixture cannot bypass intervening blockers.
      !losBlocked(p.x, p.y, x + 0.5, y + 0.5,
        (a, b) => !inside(a, b) || ((a !== x || b !== y) && isSolidObj(world.blockAt(a, b))));
  }
  const livePractice = (m: Member, hold: WindpassCalibrator) => m.practice?.hold === hold ? m.practice : null;
  const stationOrder: readonly Station[] = ['lower', 'upper'];
  function data(c: Calibration | null) {
    return { seen: stationOrder.filter(s => c?.seen.has(s)), aligned: stationOrder.filter(s => c?.aligned.has(s)),
      returnedViaExterior: c?.returnedViaExterior ?? false };
  }
  const practice = Object.freeze({
    scope, seats,
    view(seat: WindpassSeat) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      return { status: 'view' as const, position: world.playerPosition(m.actor), contact: 'posted-notice' as const,
        ...data(m.practice), evidenceSigned: m.evidence !== null };
    },
    move(seat: WindpassSeat, dx: number, dy: number) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > 0.5) return deny('invalid-probe');
      const p = world.playerPosition(m.actor)!;
      const moved = world.applyPlayerMove(m.actor, p.x + dx, p.y + dy);
      return { status: moved ? 'moved' as const : 'blocked' as const, position: world.playerPosition(m.actor) };
    },
    borrowCalibrator(seat: WindpassSeat) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (m.evidence) return deny('already-signed');
      if (!eligibleAt(m, 'loanDesk')) return deny('out-of-reach');
      m.practice ??= { hold: Object.freeze({ [holdKey]: true as const }), seen: new Set(), aligned: new Set(), returnedViaExterior: false };
      return { status: 'borrowed-for-rehearsal' as const, hold: m.practice.hold };
    },
    readMarker(seat: WindpassSeat, hold: WindpassCalibrator, station: Station) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!isStation(station)) return deny('invalid-station');
      const c = livePractice(m, hold);
      if (!c || m.evidence) return deny('stale-calibrator');
      if (!eligibleAt(m, STATION_SITES[station])) return deny('out-of-reach');
      c.seen.add(station);
      return { status: 'observed-shape-and-text' as const, marker: { ...WINDPASS_SHIFT_MARKS[station] } };
    },
    calibrate(seat: WindpassSeat, hold: WindpassCalibrator, station: Station, motif: Motif) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!isStation(station)) return deny('invalid-station');
      const c = livePractice(m, hold);
      if (!c || m.evidence) return deny('stale-calibrator');
      if (!eligibleAt(m, STATION_SITES[station])) return deny('out-of-reach');
      if (!c.seen.has(station)) return deny('not-observed');
      if (motif !== WINDPASS_SHIFT_MARKS[station].motif) return deny('wrong-shape');
      c.aligned.add(station);
      return { status: 'locally-aligned' as const, station };
    },
    confirmExteriorReturn(seat: WindpassSeat, hold: WindpassCalibrator) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      const c = livePractice(m, hold);
      if (!c || m.evidence) return deny('stale-calibrator');
      if (!c.aligned.has('upper')) return deny('not-observed');
      if (!eligibleAt(m, 'exteriorMarker')) return deny('out-of-reach');
      c.returnedViaExterior = true;
      return { status: 'exterior-confirmed' as const };
    },
    returnUnusedCalibrator(seat: WindpassSeat, hold: WindpassCalibrator) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      if (!livePractice(m, hold) || m.evidence) return deny('stale-calibrator');
      if (!eligibleAt(m, 'loanDesk')) return deny('out-of-reach');
      m.practice = null;
      return { status: 'rehearsal-returned' as const };
    },
    signShiftRehearsal(seat: WindpassSeat, hold: WindpassCalibrator) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      const c = livePractice(m, hold);
      if (!c) return deny('stale-calibrator');
      if (!(c.aligned.has('lower') && c.aligned.has('upper') && c.returnedViaExterior)) return deny('incomplete-rehearsal');
      if (!eligibleAt(m, 'loanDesk')) return deny('out-of-reach');
      m.evidence ??= Object.freeze({ [resultKey]: true as const });
      return { status: 'private-shift-rehearsal' as const, key: WINDPASS_SHIFT_EVIDENCE, evidence: m.evidence };
    },
    readShiftRehearsal(seat: WindpassSeat, evidence: WindpassShiftEvidence) {
      const m = people.get(seat);
      if (!m) return deny('foreign-seat');
      return m.evidence !== null && m.evidence === evidence
        ? { status: 'private-shift-rehearsal' as const, key: WINDPASS_SHIFT_EVIDENCE, evidence: m.evidence }
        : deny('stale-evidence');
    },
  });
  function verifyOwnW8(seat: WindpassSeat) {
    const m = people.get(seat);
    if (!w8 || !m) return deny('foreign-seat');
    const p = world.playerPosition(m.actor), [x, y] = WIND_CLOUD_W8;
    if (!p || p.z !== 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        Math.abs(p.x - x - .5) > .25 || Math.abs(p.y - y - .5) > .25) return deny('out-of-reach');
    const t = world.grid.fieldsAt(x, y), { at: [tx, ty], obj } = WIND_CLOUD_SITES.landing;
    if (t.elev !== Elevation.GROUND || t.base !== BaseFluid.GRASS || t.floor !== 2 || t.obj !== 0 ||
        world.fluid.amountAt(x,y) !== 0 || world.blockAt(tx, ty) !== obj ||
        losBlocked(p.x, p.y, tx + .5, ty + .5,
          (a, b) => !inside(a, b) || ((a !== tx || b !== ty) && isSolidObj(world.blockAt(a, b))))) return deny('out-of-reach');
    return { status: 'own-dry-w8' as const };
  }
  function verifyOwnWindDesk(seat: WindpassSeat) {
    const m = people.get(seat);
    if (!w8 || !m) return deny('foreign-seat');
    return eligibleAt(m, 'loanDesk') ? { status: 'own-wind-desk' as const } : deny('out-of-reach');
  }
  return { practice, verifyOwnW8, verifyOwnWindDesk };
}

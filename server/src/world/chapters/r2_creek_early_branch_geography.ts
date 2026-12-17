import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { canEnter, isSolidObj } from '../../../../shared/world/passable.ts';
import { R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE, type R2ProductionSave } from '../r2_production_regions.ts';
import { losBlocked } from '../vision.ts';
import { CREEK_BAY_GRAYBOX, type GrayboxCell } from './creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './creek_bay_hydraulics.ts';
import { WINDPASS_CHAPTER, WINDPASS_MAP, WINDPASS_NODES, WINDPASS_ROADS, WINDPASS_SITES } from './crimson_windpass_scene.ts';
import { KILN_NODES, KILN_ROADS, KILN_SITES, NIGHT_KILN_CHAPTER, NIGHT_KILN_MAP } from './night_kiln_scene.ts';

/** Same named native maps, read only. Do not enable either seam on @2 by removing its first wall. */
export const CREEK_EARLY_BRANCH_CONTRACT = 'creek-early-branch-geography@1';
type Cell = GrayboxCell;
type Side = 'creek' | 'regional';
type Foot = Readonly<{ x: number; y: number; z: number }>;
type Region = 'creek-bay' | typeof WINDPASS_CHAPTER | typeof NIGHT_KILN_CHAPTER;
export type CreekEarlyBranchRoom = R2ProductionSave & Readonly<{
  region: Region;
  mapVersion: string;
  roomId: string;
  cellAt(x: number, y: number): Readonly<TileFields> | null | undefined;
  amountAt(x: number, y: number): number;
  /** Trusted current body footprint/room occupancy query; no room creation or reservations. */
  arrivalClearAt(actorId: string, pos: Foot): boolean;
}>;
type FixedMark = Readonly<{ at: Cell; obj: number }>;
export type CreekEarlyBranchActor = R2ProductionSave & Readonly<{
  actorId: string;
  roomId: string;
  region: Region;
  mapVersion: string;
  grounded: boolean;
  position: Foot;
}>;

const cell = (x: number, y: number): Cell => Object.freeze([x, y] as const);
const foot = ([x, y]: Cell): Foot => Object.freeze({ x: x + .5, y: y + .5, z: 0 });
const back = (line: readonly Cell[]) => Object.freeze([...line].reverse());
const equal = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1];
function walk(...parts: readonly (readonly Cell[])[]) {
  const all: Cell[] = [];
  for (const part of parts) {
    let [x, y] = part[0]!;
    if (!all.length) all.push(cell(x, y));
    else if (!equal(all.at(-1)!, [x, y])) throw Error('Early branch paths must share their real junction');
    for (const [nx, ny] of part.slice(1)) {
      if (x !== nx && y !== ny) throw Error('Early branch path must follow actual orthogonal roads');
      while (x !== nx || y !== ny) {
        x += Math.sign(nx - x);
        y += Math.sign(ny - y);
        all.push(cell(x, y));
      }
    }
  }
  return Object.freeze(all);
}
function publicCreekNode(id: 'north-dike' | 'post-ferry'): Cell {
  const node = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === id);
  if (!node) throw Error('Missing native Creek turnaround: ' + id);
  return cell(...node.at);
}
const creek = (inland: 'north-dike' | 'post-ferry', bend: Cell, stop: Cell, firstRock: Cell, boundaryRock: Cell) => {
  const toStop = walk([publicCreekNode(inland), bend, stop]);
  return Object.freeze({
    region: 'creek-bay' as const, mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION, inland,
    standingCell: stop, standingFoot: foot(stop), firstRock, boundaryRock, toStop, toSafety: back(toStop),
  });
};
const regional = (region: Exclude<Region, 'creek-bay'>, mapVersion: string, gate: 'W0' | 'K0',
  entry: Cell, primary: readonly Cell[], facility: FixedMark, refuge: readonly Cell[], refugeMark: FixedMark) => Object.freeze({
    region, mapVersion, gate, standingCell: entry, standingFoot: foot(entry),
    toSafety: primary, toApproach: back(primary), facility, refuge, backFromRefuge: back(refuge), refugeMark,
  });

/** JSON-safe ground and local return legs, never pair IDs accepted by a transport writer. */
export const CREEK_EARLY_BRANCH_GEOGRAPHY = Object.freeze({
  'windpass-north': Object.freeze({
    crossing: 'closed-spur-unbuilt' as const,
    creek: creek('north-dike', cell(82, 12), cell(82, 11), cell(82, 10), cell(82, 0)),
    regional: regional(WINDPASS_CHAPTER, WINDPASS_MAP, 'W0', WINDPASS_NODES.creek,
      walk(WINDPASS_ROADS.creek), WINDPASS_SITES.loanDesk,
      walk(WINDPASS_ROADS.creek, WINDPASS_ROADS.bath), WINDPASS_SITES.bathLandmark),
  }),
  'kiln-south': Object.freeze({
    crossing: 'closed-spur-unbuilt' as const,
    creek: creek('post-ferry', cell(84, 55), cell(84, 56), cell(84, 57), cell(84, 71)),
    regional: regional(NIGHT_KILN_CHAPTER, NIGHT_KILN_MAP, 'K0', KILN_NODES.creek,
      walk(KILN_ROADS.creek), KILN_SITES.loanDesk,
      walk(KILN_ROADS.creek, back(KILN_ROADS.returnHigh)), KILN_SITES.retreatLamp),
  }),
});
export type CreekEarlyBranch = keyof typeof CREEK_EARLY_BRANCH_GEOGRAPHY;
const unavailable = <T extends string>(reason: T) => Object.freeze({
  status: 'unavailable' as const, reason, publicEntry: false as const,
});
const validId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(id);
function sameSave(a: R2ProductionSave, b: R2ProductionSave) {
  return a.worldNamespace === R2_REGION_NAMESPACE && a.contentRevision === R2_REGION_CONTENT_REVISION &&
    validId(a.worldSaveId) && validId(a.saveEpoch) && a.worldNamespace === b.worldNamespace &&
    a.contentRevision === b.contentRevision && a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch;
}
function dry(room: CreekEarlyBranchRoom, at: Cell, obj = 0) {
  const t = room.cellAt(...at);
  return t?.base === (room.region === NIGHT_KILN_CHAPTER ? BaseFluid.ROCK : BaseFluid.GRASS) &&
    t.elev === Elevation.GROUND && t.floor === 2 && t.obj === obj && room.amountAt(...at) === 0 ? t : null;
}
function closedRock(room: CreekEarlyBranchRoom, at: Cell) {
  const t = room.cellAt(...at);
  return t?.elev === Elevation.GROUND && t.base === BaseFluid.ROCK && t.floor === 0 &&
    t.obj === 351 && !canEnter(null, t, 0);
}
function dryWalk(room: CreekEarlyBranchRoom, path: readonly Cell[]) {
  let prev: Readonly<TileFields> | null = null;
  for (const at of path) {
    const t = dry(room, at);
    if (!t || !canEnter(prev, t, 0) || (prev && !canEnter(t, prev, 0))) return false;
    prev = t;
  }
  return path.length > 0;
}
function actualMark(room: CreekEarlyBranchRoom, at: Cell, mark: FixedMark) {
  if (!dry(room, mark.at, mark.obj) || Math.hypot(at[0] - mark.at[0], at[1] - mark.at[1]) > 2.35) return false;
  const from = foot(at), to = foot(mark.at);
  return !losBlocked(from.x, from.y, to.x, to.y, (x, y) => {
    const t = room.cellAt(x, y);
    return !t || ((x !== mark.at[0] || y !== mark.at[1]) && isSolidObj(t.obj));
  });
}
function atFoot(actor: CreekEarlyBranchActor, pad: Foot) {
  const pos = actor.position;
  return actor.grounded === true && !!pos && pos.z === 0 && Number.isFinite(pos.x) && Number.isFinite(pos.y) &&
    Math.abs(pos.x - pad.x) <= .25 && Math.abs(pos.y - pad.y) <= .25;
}

/** Native local movement and retreat only. A missing, wet, altered, or wrong-version room fails closed. */
export function readCreekEarlyBranchWalk(save: R2ProductionSave, key: CreekEarlyBranch,
    side: Side, room: CreekEarlyBranchRoom | null) {
  if (!Object.hasOwn(CREEK_EARLY_BRANCH_GEOGRAPHY, key) || (side !== 'creek' && side !== 'regional')) {
    return unavailable('unknown-branch');
  }
  if (!room) return unavailable('room-not-present');
  const pair = CREEK_EARLY_BRANCH_GEOGRAPHY[key];
  const pad = pair[side];
  if (!sameSave(save, room) || !validId(room.roomId) || room.region !== pad.region || room.mapVersion !== pad.mapVersion) {
    return unavailable('wrong-native-map-or-save');
  }
  try {
    const route = side === 'creek' ? pair.creek.toSafety : pair.regional.toSafety;
    if (!dryWalk(room, route)) return unavailable('no-local-dry-foot-or-retreat');
    if (side === 'creek' && (!closedRock(room, pair.creek.firstRock) || !closedRock(room, pair.creek.boundaryRock))) {
      return unavailable('unreviewed-creek-boundary-change');
    }
    const facilityPresent = side === 'regional' ? actualMark(room, route.at(-1)!, pair.regional.facility) : null;
    const refuge = side === 'regional' && dryWalk(room, pair.regional.refuge) ? pair.regional.refuge : null;
    const refugeMarkPresent = refuge ? actualMark(room, refuge.at(-1)!, pair.regional.refugeMark) : null;
    return Object.freeze({ status: 'local-walk-only' as const, contract: CREEK_EARLY_BRANCH_CONTRACT,
      key, side, region: room.region, mapVersion: room.mapVersion, standingFoot: pad.standingFoot,
      toSafety: route, toApproach: back(route), facilityPresent, refuge, refugeMarkPresent, publicEntry: false as const });
  } catch {
    return unavailable('unreadable-room-geometry');
  }
}

/** Diagnose both native feet in either direction. Even two usable local legs do NOT make a crossing.
 * Host inputs are its own live rooms and body, never requester coordinates. Never reads public hydraulics progression, personal chapter, or rewards. */
export function inspectCreekEarlyBranchLanding(save: R2ProductionSave, key: CreekEarlyBranch,
    direction: 'outbound' | 'return', creekRoom: CreekEarlyBranchRoom | null, regionalRoom: CreekEarlyBranchRoom | null,
    actor: CreekEarlyBranchActor | null) {
  if (direction !== 'outbound' && direction !== 'return') return unavailable('unknown-direction');
  const creekLeg = readCreekEarlyBranchWalk(save, key, 'creek', creekRoom);
  if (creekLeg.status !== 'local-walk-only') return creekLeg;
  const regionalLeg = readCreekEarlyBranchWalk(save, key, 'regional', regionalRoom);
  if (regionalLeg.status !== 'local-walk-only') return regionalLeg;
  if (!regionalLeg.facilityPresent) return unavailable('regional-safety-post-not-present');
  if (!creekRoom || !regionalRoom || creekRoom.roomId === regionalRoom.roomId) return unavailable('distinct-rooms-required');
  const outbound = direction === 'outbound';
  const from = outbound ? creekRoom : regionalRoom;
  const to = outbound ? regionalRoom : creekRoom;
  const src = outbound ? creekLeg : regionalLeg;
  const dst = outbound ? regionalLeg : creekLeg;
  if (!actor || !sameSave(save, actor) || !validId(actor.actorId) || actor.roomId !== from.roomId || actor.region !== from.region ||
      actor.mapVersion !== from.mapVersion || !atFoot(actor, src.standingFoot)) return unavailable('not-at-native-standing-foot');
  try {
    if (to.arrivalClearAt(actor.actorId, dst.standingFoot) !== true) return unavailable('landing-occupied-or-blocked');
  } catch {
    return unavailable('unreadable-landing');
  }
  return Object.freeze({ status: 'closed-spur-unbuilt' as const, contract: CREEK_EARLY_BRANCH_CONTRACT,
    key, direction, source: src, destination: dst, publicEntry: false as const });
}

import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { canEnter, isSolidObj } from '../../../../shared/world/passable.ts';
import { R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE, type R2ProductionSave } from '../r2_production_regions.ts';
import { losBlocked } from '../vision.ts';
import { ORCHARD_CHAPTER, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_ROADS, ORCHARD_SITES } from './orchard_valley_scene.ts';
import { SALT_ARCHIVE_LANDING_MAP } from './salt_archive_landing_scene.ts';
import { SALT_BEACON_STORY_MAP } from './salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_CHAPTER, SALT_TIDE_NODES, SALT_TIDE_ROADS, SALT_TIDE_SITES } from './salt_tide_strait_scene.ts';
import { localPublicFootprint, readLocalDryRetreat } from './r2_local_dry_retreat.ts';

/** The two native dry banks only. No ship, booking, writer, service registration, or default entry. */
export const ORCHARD_SALT_SHORE_CONTRACT = 'orchard-salt-dry-shores@1';
type Cell = readonly [number, number];
type Foot = Readonly<{ x: number; y: number; z: number }>;
type Shore = 'orchard' | 'salt';
type Region = typeof ORCHARD_CHAPTER | typeof SALT_TIDE_CHAPTER;
type Mark = Readonly<{ at: Cell; obj: number }>;
export type OrchardSaltRoom = R2ProductionSave & Readonly<{
  region: Region;
  mapVersion: string;
  roomId: string;
  cellAt(x: number, y: number): Readonly<TileFields> | null | undefined;
  amountAt(x: number, y: number): number;
  arrivalClearAt(actorId: string, foot: Foot): boolean;
}>;
export type OrchardSaltActor = R2ProductionSave & Readonly<{
  region: Region;
  mapVersion: string;
  roomId: string;
  actorId: string;
  grounded: boolean;
  position: Foot;
}>;

const cell = (x: number, y: number): Cell => Object.freeze([x, y] as const);
const foot = ([x, y]: Cell): Foot => Object.freeze({ x: x + .5, y: y + .5, z: 0 });
const back = (line: readonly Cell[]) => Object.freeze([...line].reverse());
const sameCell = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1];
function walk(...parts: readonly (readonly Cell[])[]) {
  const cells: Cell[] = [];
  for (const line of parts) {
    let [x, y] = line[0]!;
    if (cells.length && !sameCell([x, y], cells.at(-1)!)) throw Error('Dry shoreline paths must join at native road nodes');
    if (!cells.length) cells.push(cell(x, y));
    for (const [nx, ny] of line.slice(1)) {
      if (x !== nx && y !== ny) throw Error('Dry shoreline roads use cardinal bends');
      while (x !== nx || y !== ny) {
        x += Math.sign(nx - x);
        y += Math.sign(ny - y);
        cells.push(cell(x, y));
      }
    }
  }
  return Object.freeze(cells);
}
const leg = (name: string, cells: readonly Cell[]) => Object.freeze({ name, cells });
const dock = (region: Region, mapVersion: string, pad: Cell, noticeFrom: Cell, notice: Mark,
    ...routes: readonly ReturnType<typeof leg>[]) => {
  if (routes.some(r => !sameCell(r.cells[0]!, pad))) throw Error('Dry shore routes must start at their native pad');
  return Object.freeze({ region, mapVersion, pad, standingFoot: foot(pad), noticeFrom, notice,
    apron: Object.freeze(routes[0]!.cells.slice(0, 4)), routes: Object.freeze(routes) });
};

/** Native local versions. The Archive-walk map extends the beacon story rather than replacing its T0 bank. */
export const ORCHARD_SALT_SHORES = Object.freeze({
  orchard: dock(ORCHARD_CHAPTER, ORCHARD_MAP, ORCHARD_NODES.ferry, ORCHARD_NODES.ferry, ORCHARD_SITES.ferryLedger,
    leg('high-dike', walk(ORCHARD_ROADS.highReturn)), leg('farm-lane', walk(back(ORCHARD_ROADS.highOutbound)))),
  salt: dock(SALT_TIDE_CHAPTER, SALT_BEACON_STORY_MAP, SALT_TIDE_NODES.riverBank, SALT_TIDE_NODES.post, SALT_TIDE_SITES.notice,
    leg('mainland-post', walk(SALT_TIDE_ROADS.riverBank)), leg('high-bank', walk(SALT_TIDE_ROADS.riverBank, SALT_TIDE_ROADS.highBank))),
});
const shoreMapVersions = Object.freeze({
  orchard: Object.freeze([ORCHARD_MAP] as const),
  salt: Object.freeze([SALT_BEACON_STORY_MAP, SALT_ARCHIVE_LANDING_MAP] as const),
}) satisfies Readonly<Record<Shore, readonly string[]>>;

const no = <T extends string>(reason: T) => Object.freeze({
  status: 'unavailable' as const, reason, publicEntry: false as const,
});
const id = (s: unknown) => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(s);
function sameSave(a: R2ProductionSave, b: R2ProductionSave) {
  return a.worldNamespace === R2_REGION_NAMESPACE && a.contentRevision === R2_REGION_CONTENT_REVISION &&
    id(a.worldSaveId) && id(a.saveEpoch) && a.worldNamespace === b.worldNamespace && a.contentRevision === b.contentRevision &&
    a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch;
}
function validRoom(save: R2ProductionSave, shore: Shore, room: OrchardSaltRoom | null): room is OrchardSaltRoom {
  if (!room || !Object.hasOwn(ORCHARD_SALT_SHORES, shore)) return false;
  const dock = ORCHARD_SALT_SHORES[shore];
  const versions: readonly string[] = shoreMapVersions[shore];
  return sameSave(save, room) && id(room.roomId) && room.region === dock.region && versions.includes(room.mapVersion);
}
function validActor(room: OrchardSaltRoom, actor: OrchardSaltActor | null): actor is OrchardSaltActor {
  return !!actor && sameSave(room, actor) && id(actor.actorId) && actor.roomId === room.roomId &&
    actor.region === room.region && actor.mapVersion === room.mapVersion && actor.grounded === true &&
    !!actor.position && actor.position.z === 0 && Number.isFinite(actor.position.x) && Number.isFinite(actor.position.y);
}
function dry(room: OrchardSaltRoom, p: Cell, obj = 0) {
  const t = room.cellAt(...p);
  return t?.elev === Elevation.GROUND && t.base === BaseFluid.GRASS && t.floor === 2 && t.obj === obj &&
    room.amountAt(...p) === 0 ? t : null;
}
function clear(room: OrchardSaltRoom, cells: readonly Cell[]) {
  let prev: Readonly<TileFields> | null = null;
  for (const p of cells) {
    const t = dry(room, p);
    if (!t || !canEnter(prev, t, 0) || (prev && !canEnter(t, prev, 0))) return false;
    prev = t;
  }
  return cells.length > 0;
}
function markInPlace(room: OrchardSaltRoom, at: Cell, mark: Mark) {
  if (!dry(room, at) || !dry(room, mark.at, mark.obj) || Math.hypot(at[0] - mark.at[0], at[1] - mark.at[1]) > 2.35) return false;
  const a = foot(at), b = foot(mark.at);
  return !losBlocked(a.x, a.y, b.x, b.y, (x, y) => {
    const t = room.cellAt(x, y);
    return !t || ((x !== mark.at[0] || y !== mark.at[1]) && isSolidObj(t.obj));
  });
}
const near = (a: Foot, b: Foot) => Math.abs(a.x - b.x) <= .25 && Math.abs(a.y - b.y) <= .25;

/** Use live shore reads only. When the pad is wet, do not describe the pad as a safe point. */
export function readOrchardSaltShore(save: R2ProductionSave, shore: Shore, room: OrchardSaltRoom | null) {
  if (!validRoom(save, shore, room)) return no('shore-room-or-version-missing');
  const d = ORCHARD_SALT_SHORES[shore];
  try {
    const clearAprons = d.routes.filter(r => clear(room, r.cells.slice(0, 4)));
    if (!clearAprons.length) return no('dock-apron-wet-or-blocked');
    const routes = clearAprons.filter(r => clear(room, r.cells)).map(r =>
      Object.freeze({ towardLand: r.cells, towardDock: back(r.cells), name: r.name }));
    if (!routes.length) return no('no-native-landward-exit');
    return Object.freeze({ status: 'local-dry-shore-only' as const, contract: ORCHARD_SALT_SHORE_CONTRACT,
      shore, mapVersion: room.mapVersion, standingFoot: d.standingFoot, routes: Object.freeze(routes),
      noticePresent: markInPlace(room, d.noticeFrom, d.notice), publicEntry: false as const });
  } catch {
    return no('shore-geometry-unreadable');
  }
}

const withdrawalFootprints = Object.freeze({
  orchard: localPublicFootprint([
    ...ORCHARD_SALT_SHORES.orchard.routes.map(r => r.cells),
    walk(ORCHARD_ROADS.west), walk(ORCHARD_ROADS.east),
  ], [
    ORCHARD_NODES.ferry, ORCHARD_NODES.dike, ORCHARD_NODES.gate, ORCHARD_NODES.drying, ORCHARD_NODES.farm,
    ORCHARD_NODES.west, ORCHARD_NODES.east,
  ]),
  salt: localPublicFootprint(ORCHARD_SALT_SHORES.salt.routes.map(r => r.cells),
    [SALT_TIDE_NODES.riverBank, SALT_TIDE_NODES.post, SALT_TIDE_NODES.highBank]),
});
const landwardExits = Object.freeze({
  orchard: Object.freeze([ORCHARD_NODES.gate]),
  salt: Object.freeze([SALT_TIDE_NODES.post, SALT_TIDE_NODES.highBank]),
});

/** Withdrawal stays on the authored bank, independent of dry ground or signs
 * on the other shore. A wet pad behind the actor does not cancel a dry return. */
export function readOrchardSaltWithdrawal(save: R2ProductionSave, shore: Shore, room: OrchardSaltRoom | null,
    actor: OrchardSaltActor | null) {
  if (!validRoom(save, shore, room) || !validActor(room, actor)) return no('no-current-shore-body');
  const where = cell(Math.floor(actor.position.x), Math.floor(actor.position.y));
  try {
    const route = readLocalDryRetreat(room, where, landwardExits[shore], withdrawalFootprints[shore]);
    if (!route) return no('no-dry-withdrawal-from-current-foot');
    return Object.freeze({ status: 'local-withdrawal-only' as const,
      contract: ORCHARD_SALT_SHORE_CONTRACT, shore, cells: route, destination: foot(route.at(-1)!),
      publicEntry: false as const });
  } catch {
    return no('shore-geometry-unreadable');
  }
}

/** Read two actual rooms and the current actor, never client coordinates or a public ferry permit. */
export function inspectOrchardSaltShorePair(save: R2ProductionSave, direction: 'to-salt' | 'to-orchard',
    orchard: OrchardSaltRoom | null, salt: OrchardSaltRoom | null, actor: OrchardSaltActor | null) {
  if (direction !== 'to-salt' && direction !== 'to-orchard') return no('unknown-shore-direction');
  if (!validRoom(save, 'orchard', orchard) || !validRoom(save, 'salt', salt) || orchard.roomId === salt.roomId) {
    return no('separate-native-room-required');
  }
  const outbound = direction === 'to-salt';
  const sourceShore = outbound ? 'orchard' : 'salt';
  const destinationShore = outbound ? 'salt' : 'orchard';
  const source = outbound ? orchard : salt;
  const destination = outbound ? salt : orchard;
  const from = readOrchardSaltShore(save, sourceShore, source);
  const to = readOrchardSaltShore(save, destinationShore, destination);
  if (from.status !== 'local-dry-shore-only') return from;
  if (to.status !== 'local-dry-shore-only') return to;
  if (!from.noticePresent || !to.noticePresent) return no('native-shore-notice-missing');
  if (!validActor(source, actor) || !near(actor.position, from.standingFoot)) return no('not-at-origin-pad');
  try {
    if (destination.arrivalClearAt(actor.actorId, to.standingFoot) !== true) return no('destination-occupied-or-blocked');
  } catch {
    return no('arrival-clearance-unreadable');
  }
  return Object.freeze({ status: 'closed-no-formal-transport' as const, contract: ORCHARD_SALT_SHORE_CONTRACT,
    direction, from, to, publicEntry: false as const });
}

/** Pure original Night Kiln rack diagram and local reach rules.
 * This module grants no operation, receipt, World access or file authority. */
import { BaseFluid, CHUNK_SIZE, Elevation, packTile, unpackTile, withField } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import type { NightOwnOperation as R2NightOldAction } from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import {
  KILN_EMPTY_SOCKET, KILN_NODES, KILN_PROBE_MARKS, KILN_SITES, NIGHT_KILN_CHAPTER, NIGHT_KILN_CONTENT, type KilnCell,
} from './chapters/night_kiln_scene.ts';
import {
  buildNightKilnShiftStoryScene, KILN_SHIFT_CRATE, KILN_SHIFT_CRATES, KILN_SHIFT_STORY_MAP,
} from './chapters/night_kiln_shift_story_scene.ts';
import { losBlocked } from './vision.ts';

export const NIGHT_OWN_RACK_SHIFT_SIDE = 96, NIGHT_OWN_RACK_SHIFT_HEIGHT = 64, NIGHT_OWN_RACK_SHIFT_SEED = 779;
export const NIGHT_OWN_RACK_SHIFT_PAGE_AXIS = 6, NIGHT_OWN_RACK_SHIFT_PAGES = 36;
export const NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME = 'MEADOW', NIGHT_OWN_RACK_SHIFT_LOCAL_BIOME = 'CAVERN';
export const NIGHT_OWN_RACK_SHIFT_ROOM_PREFIX = 'r2:night-rack-shift-own:';
export const NIGHT_OWN_RACK_SHIFT_CHAPTER = NIGHT_KILN_CHAPTER;
export const NIGHT_OWN_RACK_SHIFT_MAP = KILN_SHIFT_STORY_MAP;
export const NIGHT_OWN_RACK_SHIFT_CONTENT = NIGHT_KILN_CONTENT;
export const NIGHT_OWN_RACK_SHIFT_LANDING = Object.freeze({
  x: KILN_NODES.creek[0] + 0.5, y: KILN_NODES.creek[1] + 0.5, z: 0 as const,
});
export const NIGHT_OWN_RACK_SHIFT_STOCK = KILN_SHIFT_CRATES.stock[0]!;
export const NIGHT_OWN_RACK_SHIFT_RACK = KILN_SHIFT_CRATES.rack[0]!;

export type NightOwnRackShiftStage = 'stock' | 'held' | 'rack';
export type NightOwnRackShiftFoot = readonly [x: number, y: number, z: 0];
export type NightOwnRackShiftMarker = readonly [x: number, y: number, packedWord: number, roof: 0];
export type NightOwnRackShiftCrateTransition = Readonly<{
  from: NightOwnRackShiftStage; to: NightOwnRackShiftStage; at: KilnCell; beforeObj: number; afterObj: number;
}>;
type PackedReader = (x: number, y: number) => number | null;
type Layout = Readonly<{
  map: typeof NIGHT_OWN_RACK_SHIFT_MAP;
  content: typeof NIGHT_OWN_RACK_SHIFT_CONTENT;
  packedAt(x: number, y: number, stage?: NightOwnRackShiftStage): number | null;
}>;

const SIDE = NIGHT_OWN_RACK_SHIFT_SIDE, HEIGHT = NIGHT_OWN_RACK_SHIFT_HEIGHT, NEAR = 2.4;
const inRect = (x: number, y: number, height: number) =>
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIDE && y < height;
export const originalNightOwnRackShiftEngineCell = (x: number, y: number) => inRect(x, y, SIDE);
export const originalNightOwnRackShiftLogicalCell = (x: number, y: number) => inRect(x, y, HEIGHT);

export function isOriginalNightOwnRackShiftRoomId(v: unknown): v is string {
  return typeof v === 'string' && /^r2:night-rack-shift-own:[A-Za-z0-9._-]{1,88}$/.exec(v)?.[0] === v;
}
export function isOriginalNightOwnRackShiftStage(v: unknown): v is NightOwnRackShiftStage {
  return v === 'stock' || v === 'held' || v === 'rack';
}
export function isOriginalNightOwnRackShiftStep(v: unknown): v is R2NightOldAction {
  return v === 'accept-rack' || v === 'inspect-dark-socket' || v === 'inspect-well-signs' ||
    v === 'take-crate' || v === 'mark-crate' || v === 'deliver-crate' || v === 'confirm-return' ||
    v === 'read-manual' || v === 'read-handoff' || v === 'file-story';
}

const take = Object.freeze({
  from: 'stock', to: 'held', at: NIGHT_OWN_RACK_SHIFT_STOCK, beforeObj: KILN_SHIFT_CRATE, afterObj: 0,
} as const);
const deliver = Object.freeze({
  from: 'held', to: 'rack', at: NIGHT_OWN_RACK_SHIFT_RACK, beforeObj: 0, afterObj: KILN_SHIFT_CRATE,
} as const);
/** Describes the original two OBJ changes, not a mutation permit. */
export function originalNightOwnRackShiftCrateTransition(step: unknown): NightOwnRackShiftCrateTransition | null {
  return step === 'take-crate' ? take : step === 'deliver-crate' ? deliver : null;
}

function dry(word: number | null, center: boolean): boolean {
  if (word === null) return false;
  const { elev, base, floor, obj } = unpackTile(word);
  return elev === Elevation.GROUND && base === BaseFluid.ROCK && floor === 2 &&
    (center ? obj === 0 : !isSolidObj(obj));
}

let cached: Layout | undefined;
export function originalNightOwnRackShiftLayout(): Layout {
  if (cached) return cached;
  const scene = buildNightKilnShiftStoryScene();
  if (scene.width !== SIDE || scene.height !== HEIGHT || scene.engineSize !== SIDE ||
      scene.tiles.length !== SIDE * SIDE || CHUNK_SIZE * NIGHT_OWN_RACK_SHIFT_PAGE_AXIS !== SIDE ||
      scene.mapVersion !== 'night-kiln-shift-story@1' || NIGHT_KILN_CONTENT !== 'storybook-r2-preview@1' ||
      NIGHT_KILN_CHAPTER !== 'night-kiln' || scene.entry[0] !== 14 || scene.entry[1] !== 11) {
    throw Error('Changed original Night Kiln rack diagram');
  }
  const packed = scene.tiles.map(packTile), index = (x: number, y: number) => y * SIDE + x;
  const stock = index(...NIGHT_OWN_RACK_SHIFT_STOCK), rack = index(...NIGHT_OWN_RACK_SHIFT_RACK);
  const exact = (x: number, y: number, word: number) => packed[index(x, y)] === word;
  if (NIGHT_OWN_RACK_SHIFT_STOCK[0] !== 24 || NIGHT_OWN_RACK_SHIFT_STOCK[1] !== 29 ||
      NIGHT_OWN_RACK_SHIFT_RACK[0] !== 36 || NIGHT_OWN_RACK_SHIFT_RACK[1] !== 12 ||
      packed[stock] !== 0x02010091 || packed[rack] !== 0x91 ||
      !exact(26, 27, 0x02010091) || !exact(26, 29, 0x02010091) ||
      !exact(36, 14, 0x91) || !exact(38, 15, 0x91) || !exact(73, 40, 0x91) ||
      !exact(74, 42, 0x91) || !exact(77, 40, 0x91) ||
      !exact(24, 27, 0x02040091) || !exact(41, 30, 0x02040091) || !exact(41, 32, 0x91) ||
      !exact(43, 32, 0x01930091) || !exact(43, 34, 0x02040091) || !exact(46, 34, 0x02040011) ||
      !exact(39, 12, 0x020a0091) || !exact(37, 14, 0x02040091) ||
      !exact(67, 22, 0x02040091) || !exact(71, 24, 0x02040091) || !exact(14, 11, 0x91) ||
      !exact(...KILN_NODES.closedCoast, 0x015f0011) || !exact(...KILN_NODES.closedForecourt, 0x015f0011) ||
      !exact(...KILN_NODES.closedDeep, 0x015f0011) || !exact(...KILN_NODES.closedSweets, 0x015f0011) ||
      !packed.slice(SIDE * HEIGHT).every(word => word === 0x015f0011)) {
    throw Error('Changed original Night Kiln prop, marker or full engine margin');
  }
  const stockRemoved = withField(packed[stock]!, 'obj', 0);
  const rackPlaced = withField(packed[rack]!, 'obj', KILN_SHIFT_CRATE);
  function packedAt(x: number, y: number, stage: NightOwnRackShiftStage = 'stock'): number | null {
    if (!originalNightOwnRackShiftEngineCell(x, y) || !isOriginalNightOwnRackShiftStage(stage)) return null;
    const i = index(x, y);
    if (i === stock && stage !== 'stock') return stockRemoved;
    if (i === rack && stage === 'rack') return rackPlaced;
    return packed[i] ?? null;
  }
  cached = Object.freeze({ map: NIGHT_OWN_RACK_SHIFT_MAP, content: NIGHT_OWN_RACK_SHIFT_CONTENT, packedAt });
  return cached;
}

/** Immutable illustration only. Both dynamic prop slots show authored dry
 * floor; actual current stock/rack is a separate V5 plus receipt read. */
let mapRows: readonly string[] | undefined;
export function originalNightOwnRackShiftMapRows(): readonly string[] {
  const { packedAt } = originalNightOwnRackShiftLayout();
  return mapRows ??= Object.freeze(Array.from({ length: HEIGHT }, (_, y) =>
    Array.from({ length: SIDE }, (_, x) => dry(packedAt(x, y, 'held'), true) ? 'D' : 'R').join('')));
}

export function originalNightOwnRackShiftDryCircle(
    x: number, y: number, z: number, radius: number, readWord: PackedReader): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || z !== 0 || Object.is(z, -0) || radius !== RADIUS_PLAYER ||
      !originalNightOwnRackShiftLogicalCell(Math.floor(x), Math.floor(y)) ||
      !dry(readWord(Math.floor(x), Math.floor(y)), true)) return false;
  for (let cy = Math.floor(y - radius); cy <= Math.floor(y + radius); cy += 1) {
    for (let cx = Math.floor(x - radius); cx <= Math.floor(x + radius); cx += 1) {
      const nx = Math.min(Math.max(x, cx), cx + 1), ny = Math.min(Math.max(y, cy), cy + 1);
      if (Math.hypot(x - nx, y - ny) >= radius) continue;
      if (!originalNightOwnRackShiftLogicalCell(cx, cy) || !dry(readWord(cx, cy), false)) return false;
    }
  }
  return true;
}

function line(x: number, y: number, to: KilnCell, readWord: PackedReader): boolean {
  const [tx, ty] = to;
  return !losBlocked(x, y, tx + 0.5, ty + 0.5, (cx, cy) => {
    if (cx === tx && cy === ty) return false;
    if (!originalNightOwnRackShiftLogicalCell(cx, cy)) return true;
    const word = readWord(cx, cy);
    return word === null || isSolidObj(unpackTile(word).obj);
  });
}

function near(x: number, y: number, at: KilnCell, id: number, reach: number, readWord: PackedReader) {
  const word = readWord(...at);
  return Number.isFinite(x) && Number.isFinite(y) && dry(readWord(Math.floor(x), Math.floor(y)), true) &&
    word !== null && originalNightOwnRackShiftLogicalCell(...at) && dryFixture(word) &&
    unpackTile(word).obj === id && Math.hypot(x - at[0] - 0.5, y - at[1] - 0.5) <= reach &&
    line(x, y, at, readWord);
}

/* Original target may be solid: distinct from a standing body's dry circle. */
function dryFixture(word: number | null): boolean {
  if (word === null) return false;
  const { elev, base, floor } = unpackTile(word);
  return elev === Elevation.GROUND && base === BaseFluid.ROCK && floor === 2;
}

const desk = KILN_SITES.loanDesk, dark = KILN_SITES.darkMarker, lever = KILN_SITES.testLever;
const lamp = KILN_SITES.retreatLamp, sign = KILN_SITES.retreatSign;
const manual = KILN_SITES.manual, handoff = KILN_SITES.handoff;
const clear = KILN_PROBE_MARKS.clear, blocked = KILN_PROBE_MARKS.blocked;
const well = Object.freeze([lamp.at, sign.at] as const);
const markerPoints: Readonly<Record<R2NightOldAction, readonly KilnCell[]>> = Object.freeze({
  'accept-rack': Object.freeze([desk.at]),
  'inspect-dark-socket': Object.freeze([dark.at, KILN_EMPTY_SOCKET]),
  'inspect-well-signs': well,
  'take-crate': Object.freeze([desk.at, NIGHT_OWN_RACK_SHIFT_STOCK]),
  'mark-crate': Object.freeze([lever.at, clear, blocked]),
  'deliver-crate': Object.freeze([...well, NIGHT_OWN_RACK_SHIFT_RACK]),
  'confirm-return': Object.freeze([...well, NIGHT_OWN_RACK_SHIFT_RACK]),
  'read-manual': Object.freeze([manual.at]),
  'read-handoff': Object.freeze([handoff.at]),
  'file-story': Object.freeze([handoff.at]),
});
export function originalNightOwnRackShiftMarkerPoints(step: R2NightOldAction): readonly KilnCell[] {
  return markerPoints[step];
}

function stageAllows(step: R2NightOldAction, stage: NightOwnRackShiftStage) {
  if (step === 'mark-crate' || step === 'deliver-crate') return stage === 'held';
  if (step === 'confirm-return' || step === 'read-manual' || step === 'read-handoff' || step === 'file-story')
    return stage === 'rack';
  return stage === 'stock';
}

export function originalNightOwnRackShiftWithinNotice(x: number, y: number, readWord: PackedReader): boolean {
  return near(x, y, desk.at, desk.obj, NEAR, readWord);
}

export function originalNightOwnRackShiftWithinStep(step: R2NightOldAction, stage: NightOwnRackShiftStage,
    x: number, y: number, readWord: PackedReader): boolean {
  if (!isOriginalNightOwnRackShiftStep(step) || !stageAllows(step, stage) ||
      !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const site = (p: typeof desk, reach = NEAR) => near(x, y, p.at, p.obj, reach, readWord);
  const backAtWell = () => site(lamp) && site(sign);
  const stockAt = NIGHT_OWN_RACK_SHIFT_STOCK, rackAt = NIGHT_OWN_RACK_SHIFT_RACK;
  const layout = originalNightOwnRackShiftLayout();
  if (!markerPoints[step].every(p => readWord(...p) === layout.packedAt(...p, stage))) return false;
  switch (step) {
    case 'accept-rack': return site(desk);
    case 'inspect-dark-socket': return site(dark) && near(x, y, KILN_EMPTY_SOCKET, 0, NEAR, readWord);
    case 'inspect-well-signs': return backAtWell();
    case 'take-crate': return site(desk) && near(x, y, stockAt, KILN_SHIFT_CRATE, NEAR, readWord);
    case 'mark-crate':
      // The blocked recess is preserved as its distinct floor-0 word, never approached or selected.
      return site(lever) && dryFixture(readWord(...lever.at)) && !isSolidObj(lever.obj) &&
        dryFixture(readWord(...clear)) && line(lever.at[0] + 0.5, lever.at[1] + 0.5, clear, readWord);
    case 'deliver-crate':
      return backAtWell() && near(x, y, rackAt, 0, 2.5, readWord) &&
        Math.hypot(x - rackAt[0] - 0.5, y - rackAt[1] - 0.5) >= 0.85 &&
        // Match the original no-materialization-near-body rule AND the full actual circle.
        originalNightOwnRackShiftDryCircle(x, y, 0, RADIUS_PLAYER,
          (cx, cy) => cx === rackAt[0] && cy === rackAt[1] ? layout.packedAt(cx, cy, 'rack') : readWord(cx, cy));
    case 'confirm-return': return backAtWell();
    case 'read-manual': return site(manual, 1.7);
    case 'read-handoff':
    case 'file-story': return site(handoff, 1.7);
  }
}

/** Original feasibility also holds in a historical receipt. Its caller still
 * needs independent ownership, order, transaction and genuine live proof. */
export function matchesOriginalNightOwnRackShiftEvidence(
    step: unknown, stage: unknown, foot: unknown, markers: unknown): boolean {
  if (!isOriginalNightOwnRackShiftStep(step) || !isOriginalNightOwnRackShiftStage(stage) ||
      !Array.isArray(foot) || foot.length !== 3 || !Array.isArray(markers)) return false;
  const [x, y, z] = foot, points = markerPoints[step];
  if (typeof x !== 'number' || typeof y !== 'number' || z !== 0 || markers.length !== points.length) return false;
  const { packedAt } = originalNightOwnRackShiftLayout();
  const readWord: PackedReader = (cx, cy) => packedAt(cx, cy, stage);
  return points.every(([mx, my], i) => {
    const m = markers[i];
    return Array.isArray(m) && m.length === 4 && m[0] === mx && m[1] === my &&
      m[2] === readWord(mx, my) && m[3] === 0 && !Object.is(m[3], -0);
  }) && originalNightOwnRackShiftDryCircle(x, y, z, RADIUS_PLAYER, readWord) &&
    originalNightOwnRackShiftWithinStep(step, stage, x, y, readWord);
}

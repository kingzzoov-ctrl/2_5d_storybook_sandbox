/** Pure original Salt authored layout. No file, room, actor, selected
 * World, or runtime bootstrap dependency may enter this shared leaf. */
import { BaseFluid, CHUNK_SIZE, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { buildSaltTideBeaconStoryScene, SALT_BEACON_STORY_MAP, SALT_BEACON_STORY_SITES,
  SALT_STORY_WATER } from './chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_NODES, type SaltTideCell } from './chapters/salt_tide_strait_scene.ts';

export const SALT_OWN_WORLD_SIDE = 104, SALT_OWN_WORLD_HEIGHT = 72, SALT_OWN_WORLD_SEED = 786;
export const SALT_OWN_WORLD_PAGE_AXIS = 7, SALT_OWN_WORLD_PAGES = 49;
export const SALT_OWN_WORLD_FALLBACK_BIOME = 'MEADOW';
const SIDE = SALT_OWN_WORLD_SIDE, HEIGHT = SALT_OWN_WORLD_HEIGHT;
const AXIS = SALT_OWN_WORLD_PAGE_AXIS, PAGES = SALT_OWN_WORLD_PAGES;
const FULL = SIDE * SIDE;
export const SALT_OWN_PADDING_WORD = packTile({
  elev: Elevation.GROUND, base: BaseFluid.VOID, floor: 0, wire: 0, obj: 0, meta: 0,
});
const scanAxes = (x: number, y: number, side: number, height = side) =>
  Number.isInteger(x) && x >= 0 && x < side && Number.isInteger(y) && y >= 0 && y < height;
export const originalSaltOwnBeaconLogicalCell = (x: number, y: number) => scanAxes(x, y, SIDE, HEIGHT);
const two = (a: number, b: number) => Object.freeze([a, b] as const);
const equalPair = (a: readonly [number, number], b: readonly [number, number]) => a[0] === b[0] && a[1] === b[1];

export type SaltOwnBeaconPair = readonly [head: number, island: number];
export const SALT_OWN_DIAL_CUTS = Object.freeze([two(0, 0), two(1, 0), two(1, 1), two(1, 2), two(3, 2)]);
export const saltOwnBeaconPairIndex = (pair: SaltOwnBeaconPair): number =>
  SALT_OWN_DIAL_CUTS.findIndex(p => equalPair(p, pair));
// Each coordinate remains the original author slot, never a client selector.
const { headDials, islandDials } = SALT_BEACON_STORY_SITES;
export const SALT_OWN_BEACON_DIALS = Object.freeze({
  head: headDials[0]!, island: islandDials[0]!,
  unused: Object.freeze([headDials[1]!, headDials[2]!, islandDials[1]!, islandDials[2]!] as const),
});
const onPoint = (x: number, y: number, p: SaltTideCell) => x === p[0] && y === p[1];
const { head, island, unused } = SALT_OWN_BEACON_DIALS;
const basinPoint = SALT_STORY_WATER.at;
const sameXY = (a: SaltTideCell, b: SaltTideCell) => onPoint(a[0], a[1], b);
const orient = (word: number, facing: number) => ((word & 0x3fffffff) | (facing << 30)) >>> 0;

type Layout = Readonly<{
  map: typeof SALT_BEACON_STORY_MAP;
  packedAt(x: number, y: number, pair: SaltOwnBeaconPair): number | null;
  baselineAt(x: number, y: number): number | null;
}>;
let layout: Layout | undefined;
/** Pure exact authored baseline. The backing edge of each partial page,
 * unlike authored y=72..103, is the unpainted original EMPTY_TILE. */
export function originalSaltOwnBeaconLayout(): Layout {
  if (layout) return layout;
  const scene = buildSaltTideBeaconStoryScene();
  if (scene.mapVersion !== SALT_BEACON_STORY_MAP || scene.width !== SIDE || scene.height !== HEIGHT ||
      scene.engineSize !== SIDE || scene.tiles.length !== FULL || CHUNK_SIZE !== 16 ||
      Math.ceil(SIDE / CHUNK_SIZE) !== AXIS || AXIS * AXIS !== PAGES ||
      !sameXY(head, [64, 22]) || !sameXY(island, [87, 39]) ||
      !sameXY(basinPoint, [41, 46]) || SALT_STORY_WATER.amount !== 480 ||
      !sameXY(SALT_TIDE_NODES.riverBank, [10, 35])) throw Error('Changed original Salt layout');
  function at(x: number, y: number): number | null {
    if (!scanAxes(x, y, AXIS * CHUNK_SIZE)) return null;
    return x < SIDE && y < SIDE ? words[y * SIDE + x]! : SALT_OWN_PADDING_WORD;
  }
  const words = scene.tiles.map(packTile);
  // The only native meta changes in this edition use those six fixed objects.
  for (const [x, y] of [head, island, ...unused]) {
    if (at(x, y) !== 0x01930085) throw Error('Changed original Salt dial');
  }
  for (const p of [SALT_TIDE_NODES.cloudClosed, SALT_TIDE_NODES.arenaClosed, SALT_TIDE_NODES.archiveClosed]) {
    const word = at(...p);
    if (word === null || unpackTile(word).obj !== 351) throw Error('Changed original Salt sealed end');
  }
  const water = scene.tiles[basinPoint[1] * SIDE + basinPoint[0]];
  if (!water || water.elev !== Elevation.DEEP || water.base !== BaseFluid.SHALLOW_WATER ||
      water.obj !== 0 || water.floor !== 0 || water.wire !== 0 || water.meta !== 0)
    throw Error('Changed original Salt standing basin');
  return layout = Object.freeze({
    map: scene.mapVersion, baselineAt: at,
    packedAt(x: number, y: number, pair: SaltOwnBeaconPair) {
      const word = at(x, y);
      if (word === null) return null;
      if (onPoint(x, y, head)) return orient(word, pair[0]);
      if (onPoint(x, y, island)) return orient(word, pair[1]);
      return word;
    },
  });
}

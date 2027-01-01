import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { buildDawnTownScene, DAWN_TOWN_CHAPTER, DAWN_TOWN_NODES, DAWN_TOWN_SITES } from './dawn_town_scene.ts';

/** A separately selected author edition, not an update to the original map. */
export const DAWN_TOWN_TWO_WATERLINES_VERSION = 'dawn-town-two-waterlines@1';

const point = <X extends number, Y extends number>(x: X, y: Y) =>
  Object.freeze([x, y] as const);

/** Initial amounts are author inputs for a fresh native installation, not live reads. */
export const DAWN_TOWN_TWO_WATERLINES = Object.freeze({
  A: Object.freeze({ cell: point(7, 10), foot: point(7, 11), initialWater: 250, threshold: 200 }),
  B: Object.freeze({ cell: point(13, 14), foot: point(12, 14), initialWater: 350, threshold: 600 }),
});
export type DawnTownWaterline = keyof typeof DAWN_TOWN_TWO_WATERLINES;

/** The original board is a landmark, never the receiving person or an action grant. */
export const DAWN_TOWN_TWO_WATERLINES_OFFICE = Object.freeze({
  playerFoot: point(11, 10),
  incumbentFoot: point(11, 11),
  notice: DAWN_TOWN_SITES.briefing,
});

const BASIN: Readonly<TileFields> = Object.freeze({
  elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, obj: 0, floor: 0, wire: 0, meta: 0,
});

function isOriginalWall(t: Readonly<TileFields> | undefined): boolean {
  return t?.elev === Elevation.GROUND && t.base === BaseFluid.ROCK
    && t.obj === 351 && t.floor === 0 && t.wire === 0 && t.meta === 0;
}

function isOriginalWalk(t: Readonly<TileFields> | undefined, obj = 0): boolean {
  return t?.elev === Elevation.GROUND && t.base === BaseFluid.GRASS
    && t.obj === obj && t.floor === 2 && t.wire === 0 && t.meta === 0;
}

/**
 * Derive layout from the frozen original author map, replacing exactly the two
 * selected wall slots. This builder does not initialize or inspect fluid,
 * activate a room, identify a resident, or confer any quest/entry authority.
 */
export function buildDawnTownTwoWaterlinesScene() {
  const original = buildDawnTownScene();
  if (original.chapter !== DAWN_TOWN_CHAPTER || original.mapVersion !== 'dawn-town-first-shift@1'
    || original.width !== 32 || original.height !== 24 || original.engineSize !== 32
    || original.tiles.length !== 1024 || original.entry !== DAWN_TOWN_NODES.gate) {
    throw new Error('Dawn waterlines need the original author scene');
  }

  const at = ([x, y]: readonly [number, number]) => y * original.engineSize + x;
  const { A, B } = DAWN_TOWN_TWO_WATERLINES;
  const { playerFoot, incumbentFoot, notice } = DAWN_TOWN_TWO_WATERLINES_OFFICE;
  const fountain = DAWN_TOWN_SITES.bucket;

  if (!isOriginalWall(original.tiles[at(A.cell)]) || !isOriginalWall(original.tiles[at(B.cell)])
    || ![A.foot, B.foot, playerFoot, incumbentFoot].every(
      (foot) => isOriginalWalk(original.tiles[at(foot)]),
    )
    || fountain.obj !== 528 || fountain.at[0] !== 8 || fountain.at[1] !== 10
    || !isOriginalWalk(original.tiles[at(fountain.at)], 528)
    || notice.obj !== 516 || notice.at[0] !== 12 || notice.at[1] !== 11
    || !isOriginalWalk(original.tiles[at(notice.at)], 516)) {
    throw new Error('Dawn waterlines lost original wall, dry foot or landmark provenance');
  }

  const tiles = original.tiles.slice();
  tiles[at(A.cell)] = BASIN;
  tiles[at(B.cell)] = BASIN;
  return Object.freeze({ ...original, mapVersion: DAWN_TOWN_TWO_WATERLINES_VERSION, tiles: Object.freeze(tiles) });
}

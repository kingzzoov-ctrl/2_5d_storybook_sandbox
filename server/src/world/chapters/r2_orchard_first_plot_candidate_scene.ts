import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { floorSlotOfId } from '../chunk.ts';
import { buildOrchardValleyScene, ORCHARD_MAP } from './orchard_valley_scene.ts';

/** Author-only layout. This ID is not an approved map or a running room. */
export const ORCHARD_FIRST_PLOT_STUDY_MAP = 'orchard-valley-first-plot-study@1';
export const ORCHARD_FIRST_PLOT_STUDY = Object.freeze({
  field: Object.freeze([20, 12] as const),
  returnFoot: Object.freeze([20, 11] as const),
});

const ROAD: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 2, obj: 0, wire: 0, meta: 0,
});
const ROCK: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0,
});

function matches(actual: Readonly<TileFields> | undefined, expected: Readonly<TileFields>): boolean {
  return actual !== undefined && actual.elev === expected.elev && actual.base === expected.base &&
    actual.floor === expected.floor && actual.obj === expected.obj && actual.wire === expected.wire &&
    actual.meta === expected.meta;
}

/** Derive one empty soil tile from the immutable author map, never from a save. */
export function buildOrchardFirstPlotStudy() {
  const original = buildOrchardValleyScene();
  const soil = floorSlotOfId(301);
  if (String(ORCHARD_MAP) !== 'orchard-valley-first-mill@1' || soil !== 1 ||
      floorSlotOfId(302) !== ROAD.floor || original.width !== 48 || original.height !== 30 ||
      original.engineSize !== 48 || original.tiles.length !== 48 * 48 ||
      original.entry[0] !== 4 || original.entry[1] !== 16) {
    throw new Error('Orchard first-plot study requires the unchanged original map and floor palette');
  }

  const index = (x: number, y: number) => y * original.engineSize + x;
  const cellAt = (x: number, y: number) => original.tiles[index(x, y)];
  const field = index(...ORCHARD_FIRST_PLOT_STUDY.field);
  const before = original.tiles[field];
  // The north and west feet reconnect via the northwest shoulder without the plot.
  if (!before || !matches(before, ROAD) || !matches(cellAt(...ORCHARD_FIRST_PLOT_STUDY.returnFoot), ROAD) ||
      !matches(cellAt(19, 12), ROAD) || !matches(cellAt(19, 11), ROAD) ||
      !matches(cellAt(21, 12), ROCK) || !matches(cellAt(20, 13), ROCK)) {
    throw new Error('Orchard first-plot footprint or dry shoulder has changed');
  }

  const tiles = original.tiles.slice();
  tiles[field] = Object.freeze({ ...before, floor: soil });
  return Object.freeze({
    ...original,
    mapVersion: ORCHARD_FIRST_PLOT_STUDY_MAP,
    sourceMapVersion: ORCHARD_MAP,
    tiles: Object.freeze(tiles),
  });
}

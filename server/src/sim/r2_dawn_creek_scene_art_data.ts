import { BaseFluid, Elevation, type TileFields } from '../../../shared/types/tile.ts';
import { buildDawnTownScene } from '../world/chapters/dawn_town_scene.ts';
import { buildCreekBayHydraulicTerrain } from '../world/chapters/creek_bay_hydraulics.ts';
import { withCreekBayCourierStations } from './r2_creek_bay_courier.ts';

const PROFILE = 'r2-dawn-creek-baseline-terrain@1';
const objectMarks = {0:'road', 502:'workbench', 516:'board', 522:'lamp', 528:'fountain'} as const;
function mark(cell: Readonly<TileFields>, water: boolean) {
  if (cell.elev === Elevation.GROUND && cell.base === BaseFluid.ROCK && cell.floor === 0 &&
      cell.obj === 351 && !water) return 'wall';
  if (cell.elev === Elevation.DEEP && cell.base === BaseFluid.ROCK && cell.floor === 0 &&
      cell.obj === 351 && !water) return 'plug';
  if (cell.elev === Elevation.DEEP && cell.base === BaseFluid.SHALLOW_WATER && cell.floor === 0 && water) {
    if (cell.obj === 0) return 'water';
    if (cell.obj === 381 && cell.meta === 0) return 'bridge-ns';
    if (cell.obj === 381 && cell.meta === 4) return 'bridge-ew';
  }
  if (cell.elev === Elevation.GROUND && cell.base === BaseFluid.GRASS && cell.floor === 2 && !water) {
    switch (cell.obj) {
      case 0: case 502: case 516: case 522: case 528:
        return objectMarks[cell.obj];
    }
  }
  throw new Error('An authored terrain cell needs a reviewed baseline silhouette');
}
function project<A extends string, V extends string>(
  area: A, version: V, width: number, height: number, engineSize: number, cells: readonly Readonly<TileFields>[],
  amounts?: readonly number[],
) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 96 || height > 96 || engineSize < width || engineSize < height || engineSize > 96 ||
      cells.length !== engineSize ** 2 || (amounts !== undefined && amounts.length !== cells.length)) {
    throw new Error('Invalid authored baseline rectangle');
  }
  const marks: ReturnType<typeof mark>[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * engineSize + x;
    marks.push(mark(cells[index]!, amounts !== undefined && amounts[index]! > 0));
  }
  return Object.freeze({ area, version, width, height, marks: Object.freeze(marks) });
}

/** Public authored baseline geometry only. No player state, installed world
 * reference, water quantity, hidden metadata, graph, or initial spawn fields. */
export function buildDawnCreekSceneArtData() {
  const town = buildDawnTownScene();
  const creek = withCreekBayCourierStations(buildCreekBayHydraulicTerrain());
  return Object.freeze({ profile: PROFILE,
    town: project(town.chapter, town.mapVersion, town.width, town.height, town.engineSize, town.tiles),
    creek: project('creek-bay', creek.mapVersion, creek.width, creek.height, creek.engineSize, creek.cells, creek.initialAmounts),
  });
}

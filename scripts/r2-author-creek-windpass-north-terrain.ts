import { BaseFluid } from '../shared/types/tile.ts';
import {
  CREEK_BAY_NORTH_OVERLOOK, CREEK_BAY_NORTH_OVERLOOK_MAP, buildCreekBayNorthOverlookCandidateScene,
} from './r2-author-creek-north-overlook-scene.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../server/src/world/chapters/creek_bay_hydraulics.ts';
import {
  WINDPASS_CREEK_APPROACH, WINDPASS_CREEK_APPROACH_MAP, buildCrimsonWindpassCreekApproachScene,
} from './r2-author-crimson-windpass-creek-approach-scene.ts';
import { WINDPASS_CHAPTER } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import {
  loadR2AuthorNativeGrid, r2AuthorFoot, reverseR2AuthorWalk,
  type R2AuthorCell, type R2AuthorTerrainLayout,
} from './r2-author-terrain-native.ts';

export const CREEK_WINDPASS_AUTHOR_MAPS = Object.freeze([
  CREEK_BAY_NORTH_OVERLOOK_MAP, WINDPASS_CREEK_APPROACH_MAP,
] as const);
type MapVersion = typeof CREEK_WINDPASS_AUTHOR_MAPS[number];
export interface R2CreekWindpassNorthTerrainOptions {
  readonly mode: 'in-process-creek-windpass-north-terrain@1';
  readonly backend: 'memory';
  readonly mapVersion: MapVersion;
}
interface AuthoredSelection {
  readonly layout: R2AuthorTerrainLayout;
  readonly region: 'creek-bay' | typeof WINDPASS_CHAPTER;
  readonly biome: 'MEADOW' | 'SAKURA';
  readonly seed: number;
  readonly underlay: string;
  readonly toSafety: readonly R2AuthorCell[];
  readonly auxiliary: readonly R2AuthorCell[];
  readonly closure: readonly R2AuthorCell[];
}

const KEYS = ['mode', 'backend', 'mapVersion'] as const;
function authored(mapVersion: MapVersion): AuthoredSelection {
  if (mapVersion === CREEK_BAY_NORTH_OVERLOOK_MAP) {
    const layout = buildCreekBayNorthOverlookCandidateScene();
    return {
      layout, region: 'creek-bay', biome: 'MEADOW', seed: 0x7258,
      underlay: CREEK_BAY_HYDRAULIC_MAP_VERSION,
      toSafety: CREEK_BAY_NORTH_OVERLOOK.retreat,
      auxiliary: CREEK_BAY_NORTH_OVERLOOK.signRetreat,
      closure: [[82, 0]],
    };
  }
  const s = buildCrimsonWindpassCreekApproachScene();
  return {
    layout: { ...s, cells: s.tiles }, region: WINDPASS_CHAPTER, biome: 'SAKURA', seed: 745,
    underlay: WINDPASS_CREEK_APPROACH.underlayMap,
    toSafety: WINDPASS_CREEK_APPROACH.toSafety,
    auxiliary: WINDPASS_CREEK_APPROACH.stagingToW0,
    closure: [WINDPASS_CREEK_APPROACH.boundaryRock, [18, 63]],
  };
}

/** A separate, per-version author map view over the native grid. Neither
 * the old chapter rehearsal nor any hosted game entry calls this function. */
export function loadR2CreekWindpassNorthTerrain(o: R2CreekWindpassNorthTerrainOptions) {
  if (!o || typeof o !== 'object' || Object.keys(o).length !== KEYS.length ||
      !KEYS.every(k => Object.hasOwn(o, k))) {
    throw Error('An explicit new isolated north terrain version is required');
  }
  const { mode, backend, mapVersion } = o;
  if (mode !== 'in-process-creek-windpass-north-terrain@1' || backend !== 'memory' ||
      (mapVersion !== CREEK_BAY_NORTH_OVERLOOK_MAP && mapVersion !== WINDPASS_CREEK_APPROACH_MAP)) {
    throw Error('An explicit new isolated north terrain version is required');
  }
  const { layout, region, biome, seed, underlay, toSafety, auxiliary, closure } = authored(mapVersion);
  const grid = loadR2AuthorNativeGrid(layout,{mapVersion,region,biome,seed});
  const retreat = grid.readDryWalk(toSafety,BaseFluid.GRASS);
  const secondary = grid.readDryWalk(auxiliary,BaseFluid.GRASS);
  if (!retreat || !secondary || !closure.every(grid.closedRockAt)) {
    throw Error('New north terrain does not preserve both local routes and its closed edge');
  }
  const { width, height, engineSize } = layout;
  return Object.freeze({
    status: 'isolated-native-terrain' as const,
    region, mapVersion, underlay, width, height, engineSize,
    standingFoot: r2AuthorFoot(retreat[0]!), toSafety: retreat, backToFoot: reverseR2AuthorWalk(retreat),
    auxiliaryWalk: secondary, reverseAuxiliaryWalk: reverseR2AuthorWalk(secondary),
    cellAt: grid.cellAt, amountAt: grid.amountAt, closedEdge: true as const, publicEntry: false as const,
  });
}

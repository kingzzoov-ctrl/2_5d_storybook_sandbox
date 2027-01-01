import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import {
  CLOUD_DOCK_CHAPTER, CLOUD_DOCK_MAP, CLOUD_DOCK_NODES, CLOUD_DOCK_ROADS, CLOUD_DOCK_SITES,
  CLOUD_WIND_SCREEN, buildCloudCableIslesScene,
} from './cloud_cable_isles_scene.ts';
import { WINDPASS_CHAPTER, WINDPASS_NODES } from './crimson_windpass_scene.ts';
import {
  WIND_CLOUD_GRATE, WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_PATHS, WIND_CLOUD_SITES,
  WIND_CLOUD_W8, buildWindCloudPassageScene,
} from './wind_cloud_passage_scene.ts';

export const CRIMSON_W8_CLOUD_RETURN_DATA = 'crimson-windpass-w8-cloud-return-data@1';

type Cell = readonly [number, number];
type Scene = Readonly<{ width: number; height: number; engineSize: number; tiles: readonly Readonly<TileFields>[] }>;
const point = (x: number, y: number): Cell => Object.freeze([x, y] as const);
const foot = ([x, y]: Cell) => Object.freeze({ x: x + .5, y: y + .5, z: 0 });
const same = ([x, y]: Cell, [xx, yy]: Cell) => x === xx && y === yy;
const reverse = (route: readonly Cell[]) => [...route].reverse();

function walk(...legs: ReadonlyArray<readonly Cell[]>) {
  const cells: Cell[] = [];
  for (const leg of legs) {
    const start = leg[0];
    if (!start) throw new Error('Empty W8 return leg');
    let [x, y] = start;
    const previous = cells.at(-1);
    if (!previous) cells.push(point(x, y));
    else if (!same(previous, start)) throw new Error('W8 return legs do not meet');
    for (const [xx, yy] of leg.slice(1)) {
      if (x !== xx && y !== yy) throw new Error('W8 return leg needs an original bend');
      while (x !== xx || y !== yy) {
        x += Math.sign(xx - x);
        y += Math.sign(yy - y);
        cells.push(point(x, y));
      }
    }
  }
  return Object.freeze({ cells: Object.freeze(cells), steps: cells.length - 1 });
}

function tileAt(s: Scene, [x, y]: Cell) {
  if (x < 0 || y < 0 || x >= s.width || y >= s.height) return undefined;
  return s.tiles[y * s.engineSize + x];
}

function requireTile(s: Scene, at: Cell, kind: 'floor' | 'wall', obj: number) {
  const tile = tileAt(s, at);
  if (!tile || tile.elev !== Elevation.GROUND || tile.obj !== obj || tile.wire !== 0 || tile.meta !== 0 ||
      (kind === 'floor' ? tile.base !== BaseFluid.GRASS || tile.floor !== 2 :
        tile.base !== BaseFluid.ROCK || tile.floor !== 0)) {
    throw new Error('Changed authored W8 seam tile at ' + at.join(','));
  }
}

function requireLeg(s: Scene, leg: ReturnType<typeof walk>, from: Cell, to: Cell, steps: number) {
  if (leg.steps !== steps || !same(leg.cells[0]!, from) || !same(leg.cells.at(-1)!, to)) {
    throw new Error('Changed authored W8 return endpoints');
  }
  for (const c of leg.cells) requireTile(s, c, 'floor', 0);
}

/** Inert author data checked against the same two packed sources as the old
 * in-memory passage. Does not instantiate a world or alter either map.
 * A host must still verify current water, collision, vacancy, ownership,
 * original arrival and the exact native body; this is not a door read. */
export function buildCrimsonWindpassW8CloudReturnDraft() {
  const wind = buildWindCloudPassageScene();
  const cloud = buildCloudCableIslesScene();
  const windShelter = walk(reverse(WIND_CLOUD_PATHS.shelter));
  const arrivalLeg = reverse(CLOUD_DOCK_ROADS.windEntry);
  const cloudWindDock = walk(arrivalLeg);
  const cloudBackbone = walk(reverse(CLOUD_DOCK_ROADS.guardedBackbone), arrivalLeg);
  const cloudShelter = walk(reverse(CLOUD_DOCK_ROADS.shelteredWalk), arrivalLeg);

  const windWalls = Object.freeze([WINDPASS_NODES.closedBridge, WINDPASS_NODES.closedShrine]);
  const cloudWalls = Object.freeze([CLOUD_WIND_SCREEN, CLOUD_DOCK_NODES.closedDescent, CLOUD_DOCK_NODES.closedWhale]);
  requireLeg(wind, windShelter, WIND_CLOUD_W8, WINDPASS_NODES.upper, 25);
  requireLeg(cloud, cloudWindDock, CLOUD_DOCK_NODES.windDock, CLOUD_DOCK_NODES.windEntry, 6);
  requireLeg(cloud, cloudBackbone, CLOUD_DOCK_NODES.leeDock, CLOUD_DOCK_NODES.windEntry, 52);
  requireLeg(cloud, cloudShelter, CLOUD_DOCK_NODES.leeDock, CLOUD_DOCK_NODES.windEntry, 62);
  for (const mark of [WIND_CLOUD_SITES.landing, WIND_CLOUD_SITES.shelter, WIND_CLOUD_SITES.upper,
    WIND_CLOUD_SITES.west, WIND_CLOUD_SITES.east]) {
    requireTile(wind, mark.at, 'floor', mark.obj);
  }
  for (const mark of Object.values(CLOUD_DOCK_SITES)) requireTile(cloud, mark.at, 'floor', mark.obj);
  for (const c of windWalls) requireTile(wind, c, 'wall', 351);
  for (const c of cloudWalls) requireTile(cloud, c, 'wall', 351);
  for (const c of WIND_CLOUD_GRATE.cells) {
    requireTile(wind, c, 'wall', 351);
    if (windShelter.cells.some(p => same(p, c))) throw new Error('W8 dry return crosses the short grate');
  }

  return Object.freeze({
    contract: CRIMSON_W8_CLOUD_RETURN_DATA,
    wind: Object.freeze({
      region: WINDPASS_CHAPTER, mapVersion: WIND_CLOUD_PASSAGE_MAP,
      cell: WIND_CLOUD_W8, foot: foot(WIND_CLOUD_W8), marker: WIND_CLOUD_SITES.landing,
      localRetreat: windShelter, retainedWalls: windWalls,
      shortGrate: Object.freeze({ cells: WIND_CLOUD_GRATE.cells, authoredState: 'closed' as const,
        anchorSites: Object.freeze({ west: WIND_CLOUD_SITES.west, east: WIND_CLOUD_SITES.east }),
        bothAnchorChecksRequired: true as const, requiresExistingNativeApproval: true as const }),
    }),
    cloud: Object.freeze({
      region: CLOUD_DOCK_CHAPTER, mapVersion: CLOUD_DOCK_MAP,
      cell: CLOUD_DOCK_NODES.windEntry, foot: foot(CLOUD_DOCK_NODES.windEntry),
      marker: CLOUD_DOCK_SITES.windDock, markerStand: foot(CLOUD_DOCK_NODES.windDock),
      localReturns: Object.freeze({ windDock: cloudWindDock, backbone: cloudBackbone, shelter: cloudShelter }),
      retainedWalls: cloudWalls,
    }),
    transportAuthorized: false as const,
  });
}

import { withR2AuthorCoastPaving } from './r2_local_dry_retreat.ts';
import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** Provisional x/y for named docks in the Late Regions brief. This packed dry
 * study implements no aerial height, speed window, flying, weather or car. */
export const CLOUD_DOCK_CONTENT = 'storybook-r2-preview@1';
export const CLOUD_DOCK_CHAPTER = 'cloud-cable-isles';
export const CLOUD_DOCK_MAP = 'cloud-cable-isles-two-dock-study@1';
export const CLOUD_DOCK_EVIDENCE = 'cloud-cable-isles:two-dock-rehearsal';
export type CloudDockCell = readonly [number, number];
const point = (x: number, y: number): CloudDockCell => Object.freeze([x, y] as const);
const path = (...cells: CloudDockCell[]) => Object.freeze(cells);
export const CLOUD_DOCK_NODES = Object.freeze({
  windEntry: point(6, 14), windDock: point(12, 14), leeDock: point(48, 24), leeEntry: point(54, 24),
  lookout: point(27, 17), returnBay: point(33, 29), closedDescent: point(27, 7), closedWhale: point(56, 12),
});
const n = CLOUD_DOCK_NODES;
export const CLOUD_DOCK_ROADS = Object.freeze({
  windEntry: path(n.windEntry, n.windDock),
  leeEntry: path(n.leeEntry, n.leeDock),
  guardedBackbone: path(n.windDock, point(22, 14), point(22, 17), n.lookout, point(39, 17), point(39, 24), n.leeDock),
  shelteredWalk: path(n.windDock, point(12, 29), n.returnBay, point(48, 29), n.leeDock),
});
const site = (anchor: keyof typeof n, at: CloudDockCell, obj: number) => Object.freeze({ anchor, at, obj });
export const CLOUD_DOCK_SITES = Object.freeze({
  windDock: site('windDock', point(13, 13), 516),
  leeDock: site('leeDock', point(49, 23), 516),
  returnBay: site('returnBay', point(34, 30), 522),
});
// Actual solid wind screen on the edge of the windward apron, not a door or a
// trigger. The board remains visible from the adjacent public lane.
export const CLOUD_WIND_SCREEN = point(12, 13);
export const CLOUD_DOCK_MARKS = Object.freeze({
  windDock: Object.freeze({ shape: 'fan-arrow', label: '扇旗箭头 · 迎风码头' } as const),
  leeDock: Object.freeze({ shape: 'stone-square', label: '石锚方框 · 背风码头' } as const),
});
const SIDE = 64, HEIGHT = 40;
const WALL: Readonly<TileFields> = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: 351, floor: 0, wire: 0, meta: 0 });
const WALK: Readonly<TileFields> = Object.freeze({ ...WALL, base: BaseFluid.GRASS, obj: 0, floor: 2 });

export function buildCloudCableIslesScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(WALL);
  const centers = new Set<number>();
  const index = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Cloud dock cell outside dry margin');
    return y * SIDE + x;
  };
  function paint(x: number, y: number, radius: number) {
    for (let yy = y - radius; yy <= y + radius; yy++) {
      for (let xx = x - radius; xx <= x + radius; xx++) tiles[index(xx, yy)] = WALK;
    }
  }
  for (const road of Object.values(CLOUD_DOCK_ROADS)) {
    let [x, y] = road[0]!;
    paint(x, y, 1); centers.add(index(x, y));
    for (const [tx, ty] of road.slice(1)) {
      if (x !== tx && y !== ty) throw new Error('Cloud dock walk needs explicit bends');
      while (x !== tx || y !== ty) {
        x += Math.sign(tx - x); y += Math.sign(ty - y);
        paint(x, y, 1); centers.add(index(x, y));
      }
    }
  }
  for (const [x, y] of [n.windEntry, n.windDock, n.leeDock, n.leeEntry, n.lookout, n.returnBay]) paint(x, y, 2);
  const screen = index(...CLOUD_WIND_SCREEN);
  if (tiles[screen] !== WALK || centers.has(screen)) throw new Error('Cloud wind screen blocks the walk center');
  tiles[screen] = WALL;
  for (const { at: [x, y], obj } of Object.values(CLOUD_DOCK_SITES)) {
    const i = index(x, y);
    if (tiles[i] !== WALK || centers.has(i)) throw new Error('Cloud dock marker obstructs a walk center');
    tiles[i] = Object.freeze({ ...WALK, obj });
  }
  for (const [x, y] of [n.closedDescent, n.closedWhale]) {
    if (tiles[index(x, y)] !== WALL) throw new Error('Dry Cloud study must not open an aerial route');
  }
  return Object.freeze({ width: SIDE, height: HEIGHT, engineSize: SIDE, tiles: Object.freeze(tiles) });
}

export const CLOUD_DOCK_SERVICE_CIRCUITS_MAP='cloud-cable-isles-dry-service-circuits-study@1';
export function buildCloudDockServiceCircuitsLayout() {
  const base=buildCloudCableIslesScene();
  if(base.width!==64||base.height!==40||base.engineSize!==64)throw Error('Cloud dock service underlay changed');
  const cells=withR2AuthorCoastPaving(base,[[6,10,11,11],[49,20,53,21]],BaseFluid.GRASS,22);
  return Object.freeze({width:base.width,height:base.height,engineSize:base.engineSize,cells,
    mapVersion:CLOUD_DOCK_SERVICE_CIRCUITS_MAP,underlay:CLOUD_DOCK_MAP});
}

import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { WINDPASS_NODES, WINDPASS_SITES, buildCrimsonWindpassScene, type WindpassCell } from './crimson_windpass_scene.ts';

export const WIND_CLOUD_PASSAGE_MAP = 'crimson-windpass-w8-passage@1';
const cell = (x: number, y: number): WindpassCell => Object.freeze([x, y]);
const route = (...points: WindpassCell[]) => Object.freeze(points);
const site = (anchor: WindpassCell, at: WindpassCell, obj: number) => Object.freeze({ anchor, at, obj });

export const WIND_CLOUD_W8 = WINDPASS_NODES.closedCloud;
const upper = WINDPASS_NODES.upper;
export const WIND_CLOUD_PATHS = Object.freeze({
  // Always available from W5 and W8. This dry prototype has no elevation/lift/weather.
  shelter: route(upper, cell(60, 20), cell(60, 10), cell(70, 10), WIND_CLOUD_W8),
  short: route(upper, cell(68, 20), cell(68, 13), WIND_CLOUD_W8),
});
const cutoff = 65;
export const WIND_CLOUD_GRATE = Object.freeze({
  x: cutoff, rows: Object.freeze([19, 20, 21] as const),
  cells: route(cell(cutoff, 19), cell(cutoff, 20), cell(cutoff, 21)),
});
export const WIND_CLOUD_SITES = Object.freeze({
  upper: site(upper, WINDPASS_SITES.upperMarker.at, WINDPASS_SITES.upperMarker.obj),
  west: site(cell(61, 20), cell(61, 21), 403),
  east: site(cell(67, 20), cell(67, 21), 403),
  shelter: site(cell(60, 10), cell(61, 9), 516),
  landing: site(WIND_CLOUD_W8, cell(71, 12), 516),
});

const ground: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 2, obj: 0, wire: 0, meta: 0,
});
const grate: Readonly<TileFields> = Object.freeze({ ...ground, base: BaseFluid.ROCK, floor: 0, obj: 351 });
export const WIND_CLOUD_GRATE_TILES = Object.freeze({ open: ground, closed: grate });

/** Only the mapped W5→W8 strip is patterned over a copy; former W8 barrier is
 * not lifted in the original Windpass scene or any other world. */
export function buildWindCloudPassageScene() {
  const source = buildCrimsonWindpassScene(), tiles = source.tiles.slice();
  const at = (x: number, y: number) => y * source.engineSize + x;
  const [wx, wy] = WIND_CLOUD_W8;
  if (tiles[at(wx, wy)]?.obj !== 351) throw new Error('Unexpected historical W8 barrier');
  const centers = new Set<number>();
  function paint(x: number, y: number) {
    centers.add(at(x, y));
    for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
      if (xx < 57 || xx > 71 || yy < 9 || yy > 21) throw new Error('W8 path outside authored dry strip');
      const k = at(xx, yy), tile = tiles[k];
      if (tile?.obj === 351 && tile.base === BaseFluid.ROCK && tile.floor === 0) tiles[k] = ground;
      else if (!tile || tile.base !== BaseFluid.GRASS || tile.floor !== 2 ||
        (tile.obj !== 0 && (k !== at(...WIND_CLOUD_SITES.upper.at) || tile.obj !== WIND_CLOUD_SITES.upper.obj))) {
        throw new Error('W8 path would overwrite an unrelated fixture');
      }
    }
  }
  for (const path of Object.values(WIND_CLOUD_PATHS)) {
    let [x, y] = path[0]!;
    paint(x, y);
    for (const [nx, ny] of path.slice(1)) {
      if (x !== nx && y !== ny) throw new Error('W8 path must use authored bends');
      while (x !== nx || y !== ny) {
        x += Math.sign(nx - x); y += Math.sign(ny - y); paint(x, y);
      }
    }
  }
  for (const [x, y] of WIND_CLOUD_GRATE.cells) {
    const k = at(x, y);
    if (tiles[k] !== ground) throw new Error('Grate must be placed over the new walk');
    tiles[k] = grate;
  }
  for (const key of ['west', 'east', 'shelter', 'landing'] as const) {
    const { at: [x, y], obj } = WIND_CLOUD_SITES[key], k = at(x, y);
    if (tiles[k] !== ground || centers.has(k)) throw new Error('W8 marker would obstruct a walk center');
    tiles[k] = Object.freeze({ ...ground, obj });
  }
  return Object.freeze({ ...source, tiles: Object.freeze(tiles) });
}

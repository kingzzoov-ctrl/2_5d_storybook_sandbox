import { withR2AuthorCoastPaving } from './r2_local_dry_retreat.ts';
import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** Local rehearsal coordinates, not a final regional map. Chocolate terrain
 * is a closed low trench; a distinct, static water tray tests dry handling.
 */
export const SUGAR_TIDE_CHAPTER = 'sugar-tide-shoal';
export const SUGAR_TIDE_CONTENT = 'storybook-r2-preview@1';
export const SUGAR_TIDE_MAP = 'sugar-tide-shoal-dry-carry@1';
export const SUGAR_TIDE_REHEARSAL = 'sugar-tide-shoal:dry-carry-rehearsal';
export type ShoalCell = readonly [number, number];
const cell = (x: number, y: number): ShoalCell => Object.freeze([x, y] as const);
const path = (...points: ShoalCell[]) => Object.freeze(points);
export const SHOAL_NODES = Object.freeze({
  orchardQuay: cell(10, 18), serviceLanding: cell(9, 49), desk: cell(20, 30), fork: cell(28, 27),
  gauge: cell(29, 35), oven: cell(46, 27), shade: cell(58, 17), backup: cell(60, 47),
  receiving: cell(73, 33), closedRidge: cell(82, 47), closedSail: cell(81, 10),
});
const n = SHOAL_NODES;
export const SHOAL_ROADS = Object.freeze({
  orchardQuay: path(n.orchardQuay, cell(10, 22), cell(20, 22), n.desk),
  serviceLanding: path(n.serviceLanding, cell(20, 49), n.desk),
  approach: path(n.desk, cell(28, 30), n.fork),
  gauge: path(n.fork, cell(28, 35), n.gauge),
  oven: path(n.fork, n.oven),
  shade: path(n.oven, cell(46, 17), n.shade),
  shadeDelivery: path(n.shade, cell(73, 17), n.receiving),
  backup: path(n.oven, cell(51, 27), cell(51, 47), n.backup),
  backupDelivery: path(n.backup, cell(73, 47), n.receiving),
  wetTest: path(n.oven, cell(46, 30), cell(57, 30), cell(57, 33), n.receiving),
});

const at = (anchor: keyof typeof n, x: number, y: number, obj: number) => Object.freeze({ anchor, at: cell(x, y), obj });
export const SHOAL_SITES = Object.freeze({
  dispatch: at('desk', 19, 29, 516), gauge: at('gauge', 30, 34, 516),
  oven: at('oven', 47, 26, 508), shade: at('shade', 57, 16, 513),
  backup: at('backup', 61, 48, 513), receiving: at('receiving', 74, 34, 516),
});
export const SHOAL_SHORE_SAMPLE = cell(32, 35);
export const SHOAL_WET_SAMPLE = cell(54, 30);
export const SHOAL_TRAINING_WATER = 260;
export const SHOAL_WET_CELLS = Object.freeze([53, 54, 55].flatMap(x => [29, 30, 31].map(y => cell(x, y))));

const SIDE = 88, HEIGHT = 64;
const WALL: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: 351, floor: 0, wire: 0, meta: 0,
});
const BANK: Readonly<TileFields> = Object.freeze({ ...WALL, base: BaseFluid.GOLD_SAND, obj: 0, floor: 2 });
const CHOCOLATE: Readonly<TileFields> = Object.freeze({ ...WALL, elev: Elevation.DEEP, base: BaseFluid.CHOCO, obj: 0 });
const WET_TRAY: Readonly<TileFields> = Object.freeze({ ...BANK, base: BaseFluid.SHALLOW_WATER });

export function buildSugarTideShoalScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(WALL);
  const centers = new Set<number>();
  const index = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Sugar Tide authoring outside dry margin');
    return y * SIDE + x;
  };
  for (let y = 34; y <= 44; y++) {
    for (let x = 32; x <= 48; x++) tiles[index(x, y)] = CHOCOLATE;
  }
  const paint = (x: number, y: number, r: number) => {
    for (let yy = y - r; yy <= y + r; yy++) {
      for (let xx = x - r; xx <= x + r; xx++) {
        const i = index(xx, yy);
        if (tiles[i] === CHOCOLATE) throw new Error('Sugar Tide road cannot replace the closed chocolate trench');
        tiles[i] = BANK;
      }
    }
  };
  for (const road of Object.values(SHOAL_ROADS)) {
    let [x, y] = road[0]!;
    for (const [xx, yy] of road) {
      if (x !== xx && y !== yy) throw new Error('Sugar Tide road needs an explicit bend');
      while (x !== xx || y !== yy) {
        centers.add(index(x, y)); paint(x, y, 1);
        x += Math.sign(xx - x); y += Math.sign(yy - y);
      }
      centers.add(index(x, y)); paint(x, y, 1);
    }
  }
  for (const p of [n.orchardQuay, n.serviceLanding, n.desk, n.fork, n.gauge, n.oven, n.shade, n.backup, n.receiving]) {
    paint(p[0], p[1], 2);
  }
  for (const { at: [x, y], obj } of Object.values(SHOAL_SITES)) {
    const i = index(x, y);
    if (tiles[i] !== BANK || centers.has(i)) throw new Error('Sugar Tide fixture must stay off the open centerline');
    tiles[i] = Object.freeze({ ...BANK, obj });
  }
  const initialWater = SHOAL_WET_CELLS.map(at => {
    const i = index(...at);
    if (tiles[i] !== BANK) throw new Error('Sugar Tide wet tray must lie on the walkable test lane');
    tiles[i] = WET_TRAY;
    return Object.freeze({ at, base: WET_TRAY.base, amount: SHOAL_TRAINING_WATER });
  });
  for (const p of [n.closedRidge, n.closedSail]) {
    if (tiles[index(...p)] !== WALL) throw new Error('Sugar Tide practice cannot open other scenes');
  }
  return Object.freeze({
    width: SIDE, height: HEIGHT, engineSize: SIDE,
    tiles: Object.freeze(tiles), initialWater: Object.freeze(initialWater),
  });
}

export const SUGAR_COOL_RETURN_AUTHOR_MAP='sugar-tide-shoal-cool-outer-walk-study@1';
/** Give the receiving side a northern dry return independent of the old
 * west-oven choke, without substituting for the original oven intake. */
export function buildSugarCoolReturnAuthorScene() {
  const base=buildSugarTideShoalScene();
  if (base.width!==88 || base.height!==64 || base.engineSize!==88) throw Error('Unexpected Sugar coastal underlay');
  const cells=withR2AuthorCoastPaving(base,[[27,19,29,24],[30,19,44,21]],BaseFluid.GOLD_SAND,63);
  const initialAmounts=new Array<number>(cells.length).fill(0);
  for(const {at:[x,y],amount} of base.initialWater) initialAmounts[y*base.engineSize+x]=amount;
  return Object.freeze({
    width:base.width,height:base.height,engineSize:base.engineSize,cells,initialAmounts:Object.freeze(initialAmounts),
    mapVersion:SUGAR_COOL_RETURN_AUTHOR_MAP,underlay:SUGAR_TIDE_MAP,
  });
}

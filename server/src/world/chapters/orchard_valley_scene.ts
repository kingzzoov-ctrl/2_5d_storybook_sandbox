import { floorSlotOfId } from '../chunk.ts';
import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** Authoring coordinates for the Lowlands high-bank ring, not a registered live map. */
export const ORCHARD_CHAPTER = 'orchard-valley';
export const ORCHARD_MAP = 'orchard-valley-first-mill@1';
export const ORCHARD_CONTENT = 'storybook-r2-preview@1';
export const ORCHARD_FIRST_MILL_EVIDENCE = 'orchard-valley:first-mill-load';
export type OrchardCell = readonly [number, number];
const cell = (x: number, y: number): OrchardCell => Object.freeze([x, y] as const);
const path = (...points: OrchardCell[]) => Object.freeze(points);
export const ORCHARD_NODES = Object.freeze({
  gate: cell(4, 16), drying: cell(10, 16), farm: cell(18, 10), ferry: cell(34, 10),
  dike: cell(34, 22), west: cell(10, 8), east: cell(26, 6), floodedEdge: cell(20, 18),
});
const n = ORCHARD_NODES;
export const ORCHARD_ROADS = Object.freeze({
  highOutbound: path(n.gate, n.drying, cell(18, 16), n.farm, n.ferry),
  highReturn: path(n.ferry, n.dike, cell(4, 22), n.gate),
  west: path(n.drying, n.west),
  east: path(n.farm, cell(26, 10), n.east),
  dryLookout: path(n.drying, cell(20, 16), n.floodedEdge),
});
const at = (anchor: keyof typeof n, x: number, y: number, obj: number) =>
  Object.freeze({ anchor, at: cell(x, y), obj });
export const ORCHARD_SITES = Object.freeze({
  drySign: at('drying', 9, 15, 516),
  wetSign: at('floodedEdge', 19, 19, 516),
  farmLedger: at('farm', 18, 9, 516),
  westMill: at('west', 9, 7, 509),
  westScale: at('west', 11, 7, 516),
  eastMill: at('east', 25, 5, 509),
  eastScale: at('east', 27, 5, 516),
  ferryLedger: at('ferry', 35, 9, 516),
});
const SIDE = 48;
const HEIGHT = 30;
const BARRIER: Readonly<TileFields> = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0 });
const ROAD: Readonly<TileFields> = Object.freeze({ ...BARRIER, base: BaseFluid.GRASS, floor: 2, obj: 0 });
const CLOSED_LOW: Readonly<TileFields> = Object.freeze({ ...BARRIER, elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, obj: 0 });

export function buildOrchardValleyScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(BARRIER);
  const index = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Orchard authoring cell outside land margin');
    return y * SIDE + x;
  };
  for (let y = 17; y <= 19; y++) for (let x = 22; x <= 30; x++) tiles[index(x, y)] = CLOSED_LOW;
  function paint(x: number, y: number, radius: number) {
    for (let yy = y - radius; yy <= y + radius; yy++) {
      for (let xx = x - radius; xx <= x + radius; xx++) {
        const i = index(xx, yy);
        if (tiles[i] === CLOSED_LOW) throw new Error('Dry authoring overlaps the closed terrace');
        tiles[i] = ROAD;
      }
    }
  }
  const centers = new Set<number>();
  for (const road of Object.values(ORCHARD_ROADS)) {
    let [x, y] = road[0]!;
    paint(x, y, 1);
    centers.add(index(x, y));
    for (const [xx, yy] of road.slice(1)) {
      if (x !== xx && y !== yy) throw new Error('Orchard road needs an explicit bend');
      while (x !== xx || y !== yy) {
        x += Math.sign(xx - x); y += Math.sign(yy - y);
        paint(x, y, 1);
        centers.add(index(x, y));
      }
    }
  }
  for (const [x, y] of Object.values(n)) paint(x, y, x === n.floodedEdge[0] && y === n.floodedEdge[1] ? 1 : 2);
  for (const { at: [x, y], obj } of Object.values(ORCHARD_SITES)) {
    const i = index(x, y);
    if (tiles[i] !== ROAD || centers.has(i)) throw new Error('Orchard object outside apron or on centerline');
    tiles[i] = Object.freeze({ ...ROAD, obj });
  }
  return Object.freeze({ width: SIDE, height: HEIGHT, engineSize: SIDE, entry: n.gate, tiles: Object.freeze(tiles) });
}

/** Explicit overlay for a new installation. Never modify the shared authoring
 * tiles or infer a natural plant from a field being empty. */
export const ORCHARD_FIELDS = 'orchard-high-bank@1';
export const ORCHARD_PLOTS = Object.freeze([13, 14, 15, 16, 17].map(x =>
  Object.freeze({ soil: cell(x, 18), foot: cell(x, 17) })));
export const FIRST_WHEAT = ORCHARD_PLOTS[2]!;

export function buildOrchardHighBank() {
  const original = buildOrchardValleyScene();
  const tiles = original.tiles.slice();
  const soil = Object.freeze({ ...ROAD, floor: floorSlotOfId(301) });
  if (!soil.floor || soil.floor === ROAD.floor) throw Error('Missing Orchard farmland palette');
  for (const { soil: [x, y], foot: [fx, fy] } of ORCHARD_PLOTS) {
    const index = y * original.engineSize + x;
    if (tiles[index] !== BARRIER || tiles[fy * original.engineSize + fx] !== ROAD ||
        tiles[16 * original.engineSize + x] !== ROAD) throw Error('Changed high-bank approach');
    tiles[index] = soil;
  }
  return Object.freeze({ ...original, tiles: Object.freeze(tiles), fieldRevision: ORCHARD_FIELDS });
}

/** New installations only. Each lower pool touches its own wheel. Its
 * headbox has three walls and a single downhill outlet into that pool. */
export const ORCHARD_MILL_RACES = 'orchard-mill-races@1';
export const MILL_RACES = Object.freeze({
  west: Object.freeze({ foot: n.west, mill: ORCHARD_SITES.westMill.at, scale: ORCHARD_SITES.westScale.at,
    head: cell(9, 5), pool: cell(9, 6) }),
  east: Object.freeze({ foot: n.east, mill: ORCHARD_SITES.eastMill.at, scale: ORCHARD_SITES.eastScale.at,
    head: cell(25, 3), pool: cell(25, 4) }),
});

export function buildOrchardMillRaces() {
  const bank = buildOrchardHighBank();
  const tiles = bank.tiles.slice();
  for (const { head: [x, y], pool: [px, py], mill: [mx, my] } of Object.values(MILL_RACES)) {
    const i = y * SIDE + x;
    if (x !== px || px !== mx || y + 1 !== py || py + 1 !== my ||
        [i, i - 1, i + 1, i - SIDE].some(k => tiles[k] !== BARRIER) ||
        tiles[i + SIDE] !== ROAD || tiles[i + 2 * SIDE]?.obj !== 509)
      throw Error('Changed Orchard mill apron');
    tiles[i] = Object.freeze({ ...CLOSED_LOW, elev: Elevation.GROUND });
    tiles[i + SIDE] = CLOSED_LOW;
  }
  return Object.freeze({ ...bank, tiles: Object.freeze(tiles), millRevision: ORCHARD_MILL_RACES });
}

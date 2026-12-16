import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** Regional T0–T10 x/y, ground-vs-closed-water only. No simulated tide, boat,
 * paper z-band traversal or connection to an existing live map. */
export const SALT_TIDE_CONTENT = 'storybook-r2-preview@1';
export const SALT_TIDE_CHAPTER = 'salt-tide-strait';
export const SALT_TIDE_MAP = 'salt-tide-strait-beacon-rehearsal@1';
// Modern two-light practice; never the canonical historical archive fact.
export const SALT_TIDE_EVIDENCE = 'salt-tide-strait:beacon-rehearsal';
export type SaltTideCell = readonly [number, number];
const cell = (x: number, y: number): SaltTideCell => Object.freeze([x, y] as const);
const route = (...pts: SaltTideCell[]) => Object.freeze(pts);
export const SALT_TIDE_NODES = Object.freeze({
  riverBank: cell(10, 35), cliffPath: cell(8, 18), post: cell(25, 27), gauge: cell(32, 46),
  highBank: cell(48, 22), headland: cell(64, 21), harbor: cell(73, 35), island: cell(88, 38),
  cloudClosed: cell(70, 12), arenaClosed: cell(50, 54), archiveClosed: cell(82, 14),
});
const n = SALT_TIDE_NODES;
export const SALT_TIDE_ROADS = Object.freeze({
  riverBank: route(n.riverBank, cell(10, 27), n.post),
  cliffPath: route(n.cliffPath, cell(8, 23), cell(25, 23), n.post),
  gauge: route(n.post, cell(25, 46), n.gauge),
  highBank: route(n.post, cell(34, 27), cell(34, 22), n.highBank),
  gaugeRetreat: route(n.gauge, cell(38, 46), cell(38, 22), n.highBank),
  headland: route(n.highBank, cell(48, 21), n.headland),
  harbor: route(n.headland, cell(68, 21), cell(68, 31), cell(73, 31), n.harbor),
  stoneInspection: route(n.harbor, cell(73, 42), cell(88, 42), n.island),
});
const site = (anchor: keyof typeof n, x: number, y: number, obj: number) =>
  Object.freeze({ anchor, at: cell(x, y), obj });
export const SALT_TIDE_SITES = Object.freeze({
  notice: site('post', 24, 26, 516), gauge: site('gauge', 31, 45, 516),
  highBank: site('highBank', 47, 21, 516),
  headland: site('headland', 65, 20, 522), island: site('island', 89, 37, 522),
});
const SIDE = 104, HEIGHT = 72;
const WALL: Readonly<TileFields> = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: 351, floor: 0, wire: 0, meta: 0 });
const BANK: Readonly<TileFields> = Object.freeze({ ...WALL, base: BaseFluid.GRASS, obj: 0, floor: 2 });
const CLOSED_WATER: Readonly<TileFields> = Object.freeze({ ...WALL, elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, obj: 0 });
export function buildSaltTideStraitScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(WALL);
  const centers = new Set<number>();
  const index = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Salt Tide authoring outside margin');
    return y * SIDE + x;
  };
  for (const [left, top, right, bottom] of [[41, 36, 69, 51], [75, 27, 85, 48]]) {
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) tiles[index(x, y)] = CLOSED_WATER;
  }
  const paint = (x: number, y: number, r: number) => {
    for (let yy = y - r; yy <= y + r; yy++) for (let xx = x - r; xx <= x + r; xx++) tiles[index(xx, yy)] = BANK;
  };
  for (const road of Object.values(SALT_TIDE_ROADS)) {
    let [x, y] = road[0]!;
    paint(x, y, 1); centers.add(index(x, y));
    for (const [xx, yy] of road.slice(1)) {
      if (x !== xx && y !== yy) throw new Error('Salt Tide paths need explicit bends');
      while (x !== xx || y !== yy) {
        x += Math.sign(xx - x); y += Math.sign(yy - y);
        paint(x, y, 1); centers.add(index(x, y));
      }
    }
  }
  for (const [x, y] of [n.riverBank, n.cliffPath, n.post, n.gauge, n.highBank, n.headland, n.harbor, n.island]) paint(x, y, 2);
  for (const { at: [x, y], obj } of Object.values(SALT_TIDE_SITES)) {
    const i = index(x, y);
    if (tiles[i] !== BANK || centers.has(i)) throw new Error('Salt Tide fixture not on unblocked apron');
    tiles[i] = Object.freeze({ ...BANK, obj });
  }
  for (const [x, y] of [n.cloudClosed, n.arenaClosed, n.archiveClosed]) {
    if (tiles[index(x, y)] !== WALL) throw new Error('Salt Tide private rehearsal opened an off-map connection');
  }
  return Object.freeze({ width: SIDE, height: HEIGHT, engineSize: SIDE, tiles: Object.freeze(tiles) });
}

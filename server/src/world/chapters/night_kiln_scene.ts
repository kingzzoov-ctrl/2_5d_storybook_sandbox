import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** Authored Night Kiln XY, projected slowly and dry at z=0 for a walk proof.
 * No authored negative elevation, actual illumination, draft, or powered rail.
 */
export const NIGHT_KILN_CHAPTER = 'night-kiln';
export const NIGHT_KILN_CONTENT = 'storybook-r2-preview@1';
export const NIGHT_KILN_MAP = 'night-kiln-shift-manual@1';
export const NIGHT_KILN_EVIDENCE = 'night-kiln:shift-manual';
export type KilnCell = readonly [number, number];
const cell = (x: number, y: number): KilnCell => Object.freeze([x, y] as const);
const path = (...points: KilnCell[]) => Object.freeze(points);
export const KILN_NODES = Object.freeze({
  creek: cell(14, 11), orchard: cell(5, 30), market: cell(25, 28), fork: cell(42, 31),
  retreat: cell(38, 13), west: cell(54, 31), archive: cell(69, 23), east: cell(75, 41),
  closedCoast: cell(89, 43), closedForecourt: cell(86, 19), closedDeep: cell(61, 58), closedSweets: cell(22, 50),
});
const n = KILN_NODES;
export const KILN_ROADS = Object.freeze({
  creek: path(n.creek, cell(14, 22), cell(25, 22), n.market),
  orchard: path(n.orchard, cell(25, 30), n.market),
  fork: path(n.market, cell(32, 28), cell(32, 31), n.fork),
  retreat: path(n.fork, cell(42, 13), n.retreat),
  returnHigh: path(n.retreat, cell(25, 13), n.market),
  west: path(n.fork, n.west),
  protectedEast: path(n.fork, cell(42, 41), n.east),
  archive: path(n.retreat, cell(59, 13), cell(59, 23), n.archive),
  eastReturn: path(n.east, cell(75, 23), n.archive),
});

const at = (anchor: keyof typeof n, x: number, y: number, obj: number) =>
  Object.freeze({ anchor, at: cell(x, y), obj });
export const KILN_SITES = Object.freeze({
  loanDesk: at('market', 24, 27, 516),
  darkMarker: at('fork', 41, 30, 516),
  testLever: at('fork', 43, 32, 403),
  retreatLamp: at('retreat', 39, 12, 522),
  retreatSign: at('retreat', 37, 14, 516),
  westCheck: at('west', 53, 30, 516),
  eastCheck: at('east', 76, 42, 516),
  manual: at('archive', 67, 22, 516),
  handoff: at('archive', 71, 24, 516),
});
export const KILN_EMPTY_SOCKET = cell(41, 32);
export const KILN_PROBE_MARKS = Object.freeze({
  clear: cell(43, 34), blocked: cell(46, 34),
});
export const KILN_ARCHIVE_RECORDS = Object.freeze({
  manual: Object.freeze({ kind: 'original-manual', source: 'old-roster-office', version: 'coordinated-shift@1',
    text: '上一班回铃再交下一班；各地不必同刻。' } as const),
  handoff: Object.freeze({ kind: 'signed-handoff', source: 'posted-archive-desk', confirms: 'coordinated-shift@1',
    text: '同日井口与浅廊先后接班。复核章：先有人返回，再交下一班。' } as const),
});

const SIDE = 96, HEIGHT = 64;
const WALL: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0,
});
const WALK: Readonly<TileFields> = Object.freeze({ ...WALL, floor: 2, obj: 0 });
export function buildNightKilnScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(WALL);
  const centers = new Set<number>();
  const index = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Night Kiln authored cell outside dry margin');
    return y * SIDE + x;
  };
  const paint = (x: number, y: number, r: number) => {
    for (let yy = y - r; yy <= y + r; yy++) for (let xx = x - r; xx <= x + r; xx++) tiles[index(xx, yy)] = WALK;
  };
  for (const road of Object.values(KILN_ROADS)) {
    let [x, y] = road[0]!;
    for (const [xx, yy] of road) {
      if (x !== xx && y !== yy) throw new Error('Night Kiln road needs an explicit bend');
      while (x !== xx || y !== yy) {
        centers.add(index(x, y));
        paint(x, y, 1);
        x += Math.sign(xx - x); y += Math.sign(yy - y);
      }
      centers.add(index(x, y));
      paint(x, y, 1);
    }
  }
  for (const p of [n.creek, n.orchard, n.market, n.fork, n.retreat, n.west, n.archive, n.east]) paint(p[0], p[1], 2);
  for (const { at: [x, y], obj } of Object.values(KILN_SITES)) {
    const i = index(x, y);
    if (tiles[i] !== WALK || centers.has(i)) throw new Error('Night Kiln site must stay off the open centerline');
    tiles[i] = Object.freeze({ ...WALK, obj });
  }
  const clear = index(...KILN_PROBE_MARKS.clear), blocked = index(...KILN_PROBE_MARKS.blocked);
  if (tiles[index(...KILN_EMPTY_SOCKET)] !== WALK || tiles[clear] !== WALK || centers.has(clear) || tiles[blocked] !== WALL) {
    throw new Error('Night Kiln probe geometry must retain its open notch and closed recess');
  }
  tiles[clear] = Object.freeze({ ...WALK, obj: 516 }); // not on the return route centerline
  tiles[blocked] = Object.freeze({ ...WALL, obj: 516 }); // isolated notice behind the dark recess
  for (const p of [n.closedCoast, n.closedForecourt, n.closedDeep, n.closedSweets]) {
    if (tiles[index(...p)] !== WALL) throw new Error('Night Kiln rehearsal must not open a later gate');
  }
  return Object.freeze({ width: SIDE, height: HEIGHT, engineSize: SIDE, entry: n.creek, tiles: Object.freeze(tiles) });
}

/** Installation-only view; the authored rectangle and its routes stay unchanged. */
export function nightKilnEngineCellReader(scene: ReturnType<typeof buildNightKilnScene>) {
  const { width, height, engineSize, tiles } = scene;
  if (width !== SIDE || height !== HEIGHT || engineSize !== SIDE ||
      tiles.length !== width * height || !Object.isFrozen(tiles)) {
    throw new Error('Invalid Night Kiln authored rectangle');
  }
  for (let i = 0; i < tiles.length; i++) {
    if (!Object.hasOwn(tiles, i) || !tiles[i]) throw new Error('Missing authored Night Kiln tile');
  }
  return (x: number, y: number): Readonly<TileFields> => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
        x >= engineSize || y >= engineSize) {
      throw new Error('Night Kiln engine tile outside square');
    }
    return x < width && y < height ? tiles[y * width + x]! : WALL;
  };
}

import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** Dry, content-authored Dawn Town sample. No registration in an existing map. */
export const DAWN_TOWN_CHAPTER = 'dawn-town';
export const DAWN_TOWN_VERSION = 'dawn-town-first-shift@1';
export const DAWN_TOWN_CONTENT = 'storybook-r2-preview@1';
export type DawnTownCell = readonly [number, number];
const point = (x: number, y: number): DawnTownCell => Object.freeze([x, y] as const);

// Lowlands A–F: public short ring plus an outer lane around private boundaries.
export const DAWN_TOWN_NODES = Object.freeze({
  gate: point(4, 12), fountain: point(10, 12), workshop: point(10, 5),
  post: point(25, 5), outer: point(16, 16), lamp: point(25, 16),
});
type Node = keyof typeof DAWN_TOWN_NODES;
const n = DAWN_TOWN_NODES;
const road = (...points: DawnTownCell[]) => Object.freeze(points);
export const DAWN_TOWN_ROADS = Object.freeze({
  gate: road(n.gate, n.fountain),
  workshop: road(n.fountain, n.workshop, n.post),
  express: road(n.post, point(22, 5), point(22, 12), n.fountain),
  outer: road(n.fountain, point(10, 16), n.outer, n.lamp, n.post),
});
const fixture = (anchor: Node, at: DawnTownCell, obj: number) => Object.freeze({ anchor, at, obj });
export const DAWN_TOWN_SITES = Object.freeze({
  bucket: fixture('fountain', point(8, 10), 528),
  briefing: fixture('fountain', point(12, 11), 516),
  bench: fixture('workshop', point(9, 4), 502),
  dispatch: fixture('post', point(26, 4), 516),
  relay: fixture('outer', point(16, 15), 516),
  // This route's lamp visit establishes the return leg, not a teleport.
  lamp: fixture('lamp', point(26, 17), 522),
  returnBoard: fixture('gate', point(3, 11), 516),
});

const WALL: Readonly<TileFields> = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: 351, floor: 0, wire: 0, meta: 0 });
const WALK: Readonly<TileFields> = Object.freeze({ ...WALL, base: BaseFluid.GRASS, floor: 2, obj: 0 });
const SIDE = 32;
const HEIGHT = 24;

export function buildDawnTownScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(WALL);
  const idx = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Dawn Town authored cell outside margin');
    return y * SIDE + x;
  };
  const paint = (x: number, y: number, r: number) => {
    for (let yy = y - r; yy <= y + r; yy++) {
      for (let xx = x - r; xx <= x + r; xx++) {
        const i = idx(xx, yy);
        tiles[i] = WALK;
      }
    }
  };
  for (const path of Object.values(DAWN_TOWN_ROADS)) {
    let [x, y] = path[0]!;
    paint(x, y, 1);
    for (const [xx, yy] of path.slice(1)) {
      if (x !== xx && y !== yy) throw new Error('Dawn Town road bend must be explicit');
      while (x !== xx || y !== yy) {
        x += Math.sign(xx - x);
        y += Math.sign(yy - y);
        paint(x, y, 1);
      }
    }
  }
  for (const [x, y] of Object.values(n)) paint(x, y, 2);
  for (const { anchor, at: [x, y], obj } of Object.values(DAWN_TOWN_SITES)) {
    const i = idx(x, y);
    const [px, py] = n[anchor];
    if (tiles[i] !== WALK || (x === px && y === py)) throw new Error('Dawn Town site outside a free apron');
    // Some shelf tiles meet a lane shoulder; no road center or anchor is replaced.
    tiles[i] = Object.freeze({ ...WALK, obj });
  }
  for (const path of Object.values(DAWN_TOWN_ROADS)) {
    let [x, y] = path[0]!;
    for (const [xx, yy] of path.slice(1)) {
      while (x !== xx || y !== yy) {
        if (tiles[idx(x, y)] !== WALK) throw new Error('Dawn Town site blocks road center');
        x += Math.sign(xx - x);
        y += Math.sign(yy - y);
      }
    }
  }
  return Object.freeze({ chapter: DAWN_TOWN_CHAPTER, mapVersion: DAWN_TOWN_VERSION,
    width: SIDE, height: HEIGHT, engineSize: SIDE, entry: n.gate, tiles: Object.freeze(tiles),
  });
}

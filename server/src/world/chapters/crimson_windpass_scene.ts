import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';

/** W0–W9 x/y from DESIGN-R2-REGIONS-WIND-CAVE-TIDE §1. This dry proof does not
 * implement the proposal's elevation bands, weather, shortcuts or challenge. */
export const WINDPASS_CONTENT = 'storybook-r2-preview@1';
export const WINDPASS_CHAPTER = 'crimson-windpass';
export const WINDPASS_MAP = 'crimson-windpass-shift-study@1';
export const WINDPASS_SHIFT_EVIDENCE = 'crimson-windpass:split-shift';
export type WindpassCell = readonly [number, number];
const point = (x: number, y: number): WindpassCell => Object.freeze([x, y] as const);
const route = (...points: WindpassCell[]) => Object.freeze(points);

export const WINDPASS_NODES = Object.freeze({
  creek: point(18, 55), shelf: point(22, 43), bath: point(38, 38), exterior: point(39, 27),
  lower: point(52, 42), upper: point(58, 20), closedBridge: point(64, 29), orchard: point(8, 40),
  closedCloud: point(70, 13), closedShrine: point(69, 42),
});
const n = WINDPASS_NODES;
export const WINDPASS_ROADS = Object.freeze({
  creek: route(n.creek, point(18, 43), n.shelf),
  orchard: route(n.orchard, point(8, 43), n.shelf),
  bath: route(n.shelf, point(30, 43), point(30, 38), n.bath),
  lower: route(n.shelf, point(42, 43), point(42, 42), n.lower),
  bathLower: route(n.bath, point(46, 38), point(46, 42), n.lower),
  exterior: route(n.bath, point(39, 38), n.exterior, point(39, 20), n.upper),
});
const site = (anchor: keyof typeof n, at: WindpassCell, obj: number) => Object.freeze({ anchor, at, obj });
// 516 is only a posted marker frame in this fixture; it does not install a bounty or a person.
export const WINDPASS_SITES = Object.freeze({
  loanDesk: site('shelf', point(21, 42), 516),
  lowerMarker: site('lower', point(53, 41), 516),
  upperMarker: site('upper', point(59, 19), 516),
  exteriorMarker: site('exterior', point(40, 26), 516),
  bathLandmark: site('bath', point(37, 37), 526),
});

export const WINDPASS_SHIFT_MARKS = Object.freeze({
  lower: Object.freeze({ station: 'lower', window: 'bridge-morning', motif: 'double-point', label: '桥工晨班·双尖' } as const),
  upper: Object.freeze({ station: 'upper', window: 'bath-dusk', motif: 'triple-circle', label: '汤屋暮班·三圆' } as const),
});
const SIDE = 80;
const HEIGHT = 64;
const WALL: Readonly<TileFields> = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: 351, floor: 0, wire: 0, meta: 0 });
const WALK: Readonly<TileFields> = Object.freeze({ ...WALL, base: BaseFluid.GRASS, obj: 0, floor: 2 });
export function buildCrimsonWindpassScene() {
  const tiles = new Array<Readonly<TileFields>>(SIDE * SIDE).fill(WALL);
  const centers = new Set<number>();
  const index = (x: number, y: number) => {
    if (x < 1 || x >= SIDE - 1 || y < 1 || y >= HEIGHT - 1) throw new Error('Windpass authored cell outside dry margin');
    return y * SIDE + x;
  };
  const paint = (x: number, y: number, r: number) => {
    for (let yy = y - r; yy <= y + r; yy++) for (let xx = x - r; xx <= x + r; xx++) tiles[index(xx, yy)] = WALK;
  };
  for (const road of Object.values(WINDPASS_ROADS)) {
    let [x, y] = road[0]!;
    centers.add(index(x, y));
    paint(x, y, 1);
    for (const [xx, yy] of road.slice(1)) {
      if (x !== xx && y !== yy) throw new Error('Windpass paths need explicit bends');
      while (x !== xx || y !== yy) {
        x += Math.sign(xx - x); y += Math.sign(yy - y);
        centers.add(index(x, y));
        paint(x, y, 1);
      }
    }
  }
  for (const p of [n.creek, n.shelf, n.bath, n.exterior, n.lower, n.upper, n.orchard]) paint(p[0], p[1], 2);
  for (const { at: [x, y], obj } of Object.values(WINDPASS_SITES)) {
    const i = index(x, y);
    if (tiles[i] !== WALK || centers.has(i)) throw new Error('Windpass marker must not obstruct a road centerline');
    tiles[i] = Object.freeze({ ...WALK, obj });
  }
  for (const [x, y] of [n.closedBridge, n.closedCloud, n.closedShrine]) {
    if (tiles[index(x, y)] !== WALL) throw new Error('Windpass safe proof must not open closed anchors');
  }
  return Object.freeze({ width: SIDE, height: HEIGHT, engineSize: SIDE, entry: n.creek, tiles: Object.freeze(tiles) });
}

/** A new local approach layout, not the old rehearsal's map or a gate key. */
export const WINDPASS_CREEK_APPROACH_MAP = 'crimson-windpass-creek-approach-study@1';
const staging = point(18, 61);
export const WINDPASS_CREEK_APPROACH = Object.freeze({
  underlayMap: WINDPASS_MAP,
  originalW0: WINDPASS_NODES.creek,
  staging,
  // The original W0 is the proposed area-side foot. The south end is only
  // a dry staging point on this map, never another landing.
  toSafety: WINDPASS_ROADS.creek,
  stagingToW0: Object.freeze([staging, WINDPASS_NODES.creek]),
  boundaryRock: point(18, 62),
});


export function buildCrimsonWindpassCreekApproachScene() {
  const old = buildCrimsonWindpassScene();
  const { width, height, engineSize } = old;
  if (width !== 80 || height !== 64 || engineSize !== 80 ||
      old.tiles.length !== engineSize * engineSize || old.entry[0] !== 18 || old.entry[1] !== 55) {
    throw Error('Unexpected Windpass approach underlay');
  }
  function expect(x: number, y: number, expected: Readonly<TileFields>) {
    const i = y * engineSize + x;
    const t = old.tiles[i];
    if (!t || t.elev !== expected.elev || t.base !== expected.base || t.floor !== expected.floor ||
        t.obj !== expected.obj || t.wire !== expected.wire || t.meta !== expected.meta) {
      throw Error('Windpass Creek approach preimage drift at ' + x + ',' + y);
    }
    return i;
  }
  // Connect only to the already dry W0 apron. Two intact southern rock
  // rows and the side rock walls keep the new lane inside this scene.
  for (let x = 17; x <= 19; x++) {
    for (let y = 55; y <= 57; y++) expect(x, y, WALK);
    expect(x, 62, WALL);
    expect(x, 63, WALL);
  }
  const tiles = old.tiles.slice();
  for (let y = 58; y <= 61; y++) {
    expect(16, y, WALL);
    expect(20, y, WALL);
    for (let x = 17; x <= 19; x++) tiles[expect(x, y, WALL)] = WALK;
  }
  return Object.freeze({ ...old, mapVersion: WINDPASS_CREEK_APPROACH_MAP, tiles: Object.freeze(tiles) });
}

import { BaseFluid, Elevation, type TileFields } from '../shared/types/tile.ts';
import {
  buildCrimsonWindpassScene, WINDPASS_MAP, WINDPASS_NODES, WINDPASS_ROADS, type WindpassCell,
} from '../server/src/world/chapters/crimson_windpass_scene.ts';

/** A new local approach layout, not the old rehearsal's map or a gate key. */
export const WINDPASS_CREEK_APPROACH_MAP = 'crimson-windpass-creek-approach-study@1';
const cell = (x: number, y: number): WindpassCell => Object.freeze([x, y] as const);
const staging = cell(18, 61);
export const WINDPASS_CREEK_APPROACH = Object.freeze({
  underlayMap: WINDPASS_MAP,
  originalW0: WINDPASS_NODES.creek,
  staging,
  // The original W0 is the proposed area-side foot. The south end is only
  // a dry staging point on this map, never another landing.
  toSafety: WINDPASS_ROADS.creek,
  stagingToW0: Object.freeze([staging, WINDPASS_NODES.creek]),
  boundaryRock: cell(18, 62),
});

const rock: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0,
});
const road: Readonly<TileFields> = Object.freeze({
  ...rock, base: BaseFluid.GRASS, floor: 2, obj: 0,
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
    for (let y = 55; y <= 57; y++) expect(x, y, road);
    expect(x, 62, rock);
    expect(x, 63, rock);
  }
  const tiles = old.tiles.slice();
  for (let y = 58; y <= 61; y++) {
    expect(16, y, rock);
    expect(20, y, rock);
    for (let x = 17; x <= 19; x++) tiles[expect(x, y, rock)] = road;
  }
  return Object.freeze({ ...old, mapVersion: WINDPASS_CREEK_APPROACH_MAP, tiles: Object.freeze(tiles) });
}

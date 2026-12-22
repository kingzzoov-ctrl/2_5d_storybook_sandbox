import { BaseFluid, Elevation, type TileFields } from '../shared/types/tile.ts';
import {
  buildCreekBayHydraulicTerrain, CREEK_BAY_HYDRAULIC_MAP_VERSION,
} from '../server/src/world/chapters/creek_bay_hydraulics.ts';

export const CREEK_BAY_NORTH_OVERLOOK_MAP = 'creek-bay-north-overlook-study@1';

const cell = (x: number, y: number) => Object.freeze([x, y] as const);
const stop = cell(82, 1);
const join = cell(82, 12);
const dike = cell(88, 12);
const sign = Object.freeze({
  at: cell(80, 2),
  readAt: cell(81, 2),
  obj: 516,
  line: '北坡止步，绯樱尚不通。沿干路原路回北堤。',
});

export const CREEK_BAY_NORTH_OVERLOOK = Object.freeze({
  stop,
  stopFoot: Object.freeze({ x: 82.5, y: 1.5, z: 0 }),
  sign,
  retreat: Object.freeze([stop, join, dike]),
  signRetreat: Object.freeze([sign.readAt, cell(82, 2), join, dike]),
});

const rock: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, obj: 351, wire: 0, meta: 0,
});
const road: Readonly<TileFields> = Object.freeze({
  ...rock, base: BaseFluid.GRASS, floor: 2, obj: 0,
});
const signTile: Readonly<TileFields> = Object.freeze({ ...road, obj: sign.obj });
const northBridge: Readonly<TileFields> = Object.freeze({
  ...rock, elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, obj: 381,
});
const eastBridge: Readonly<TileFields> = Object.freeze({ ...northBridge, meta: 1 << 2 });

/** Author layout only. No alternate spawn, room registration or crossing. */
export function buildCreekBayNorthOverlookCandidateScene() {
  const base = buildCreekBayHydraulicTerrain();
  const { width, height, engineSize } = base;
  if (base.mapVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION ||
      width !== 96 || height !== 72 || engineSize !== 96 ||
      base.cells.length !== engineSize * engineSize ||
      base.initialAmounts.length !== base.cells.length ||
      base.entry[0] !== 6 || base.entry[1] !== 34) {
    throw new Error('Unexpected Creek Bay north overlook base');
  }

  function expect(x: number, y: number, fields: Readonly<TileFields>, amount = 0) {
    const i = y * engineSize + x;
    const t = base.cells[i];
    if (!t || t.elev !== fields.elev || t.base !== fields.base ||
        t.floor !== fields.floor || t.obj !== fields.obj ||
        t.wire !== fields.wire || t.meta !== fields.meta ||
        base.initialAmounts[i] !== amount) {
      throw new Error(`Creek Bay north overlook preimage drift at ${x},${y}`);
    }
    return i;
  }

  // Keep the entire north edge as authored, including only the original R14 apron.
  for (let x = 0; x < width; x++) expect(x, 0, x >= 86 && x <= 90 ? road : rock);
  for (let y = 1; y <= 14; y++) {
    const radius = y <= 2 || y >= 10 ? 2 : 1;
    for (let x = 88 - radius; x <= 88 + radius; x++) expect(x, y, road);
  }
  for (let y = 1; y <= 10; y++) {
    expect(84, y, rock);
    expect(85, y, rock);
  }

  // R09 includes six authored bridge tiles over real water, not dry ground.
  for (let y = 11; y <= 22; y++) {
    for (let x = 55; x <= 57; x++) {
      expect(x, y, y === 15 ? northBridge : road, y === 15 ? 560 : 0);
    }
  }
  for (let y = 11; y <= 13; y++) {
    for (let x = 58; x <= 89; x++) {
      expect(x, y, x === 78 ? eastBridge : road, x === 78 ? 560 : 0);
    }
  }

  const cells = base.cells.slice();
  for (let y = 1; y <= 10; y++) {
    for (let x = 81; x <= 83; x++) cells[expect(x, y, rock)] = road;
  }
  const [sx, sy] = sign.at;
  cells[expect(sx, sy, rock)] = signTile;

  return Object.freeze({
    ...base,
    mapVersion: CREEK_BAY_NORTH_OVERLOOK_MAP,
    cells: Object.freeze(cells),
  });
}

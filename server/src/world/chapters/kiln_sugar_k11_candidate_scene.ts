import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { buildKilnArchiveWalkScene, KILN_ARCHIVE_EXIT } from './kiln_archive_case_scene.ts';
import { KILN_NODES, KILN_SITES } from './night_kiln_scene.ts';
import {
  buildSugarTideShoalScene, SHOAL_NODES, SHOAL_SITES, SUGAR_TIDE_MAP,
} from './sugar_tide_shoal_scene.ts';

type Cell = readonly [x: number, y: number];
type Tile = Readonly<TileFields>;
type Grid = Readonly<{
  width: number; height: number; engineSize: number; tiles: readonly Tile[];
}>;

const cell = (x: number, y: number): Cell => Object.freeze([x, y] as const);
export const K11_SUGAR_DRY_LAYOUT = Object.freeze({
  sourceMapVersion: 'night-kiln-k9-walking-study@1',
  mapVersion: 'night-kiln-k9-k11-dry-apron-study@1',
  patch: Object.freeze({ left: 21, right: 23, top: 32, bottom: 50, count: 57 }),
  kilnPad: cell(22, 50), kilnNotice: cell(23, 50), kilnSafe: cell(25, 28),
  sugar: Object.freeze({
    mapVersion: 'sugar-tide-shoal-dry-carry@1',
    landPad: cell(11, 49), serviceLanding: cell(9, 49), safeDesk: cell(20, 30),
  }),
  transportAuthorized: false as const,
});

const rock: Tile = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0,
  obj: 351, wire: 0, meta: 0,
});
const kilnWalk: Tile = Object.freeze({ ...rock, floor: 2, obj: 0 });
const kilnPlaque: Tile = Object.freeze({ ...kilnWalk, obj: 516 });
const sandWalk: Tile = Object.freeze({ ...kilnWalk, base: BaseFluid.GOLD_SAND });
const fields = ['elev', 'base', 'floor', 'obj', 'wire', 'meta'] as const;

function index(grid: Grid, [x, y]: Cell) {
  if (!Number.isInteger(x) || !Number.isInteger(y) ||
      x < 1 || x >= grid.width - 1 || y < 1 || y >= grid.height - 1) {
    throw new Error(`K11 study cell outside authored bounds: ${x},${y}`);
  }
  return y * grid.engineSize + x;
}

function expect(grid: Grid, at: Cell, wanted: Tile): number {
  const i = index(grid, at);
  const tile = grid.tiles[i];
  if (!tile || fields.some(k => tile[k] !== wanted[k])) {
    throw new Error(`K11 study source tile changed at ${at.join(',')}`);
  }
  return i;
}

function verifySugarReturn() {
  const sugar = buildSugarTideShoalScene();
  if (SUGAR_TIDE_MAP !== K11_SUGAR_DRY_LAYOUT.sugar.mapVersion ||
      sugar.width !== 88 || sugar.height !== 64 ||
      sugar.engineSize !== 88 || sugar.tiles.length !== 88 * 88) {
    throw new Error('K11 study Sugar source changed');
  }

  function dry(at: Cell) {
    expect(sugar, at, sandWalk);
    if (sugar.initialWater.some(w =>
      w.at[0] === at[0] && w.at[1] === at[1] && w.amount !== 0)) {
      throw new Error(`K11 study Sugar return is wet at ${at.join(',')}`);
    }
  }

  // The northern quay remains a distinct original arrival.
  dry(SHOAL_NODES.orchardQuay);
  for (let x = 9; x <= 20; x++) dry(cell(x, 49));
  for (let y = 30; y < 49; y++) dry(cell(20, y));
  expect(sugar, SHOAL_SITES.dispatch.at, { ...sandWalk, obj: 516 });
}

export function buildKilnSugarK11ApronStudy() {
  const layout = K11_SUGAR_DRY_LAYOUT;
  const base = buildKilnArchiveWalkScene();
  if (base.mapVersion !== layout.sourceMapVersion ||
      base.width !== 96 || base.height !== 64 ||
      base.engineSize !== 96 || base.tiles.length !== 96 * 96 ||
      KILN_NODES.closedSweets[0] !== layout.kilnPad[0] ||
      KILN_NODES.closedSweets[1] !== layout.kilnPad[1]) {
    throw new Error('K11 study Night Kiln source changed');
  }

  expect(base, KILN_ARCHIVE_EXIT.anchor, kilnWalk);
  expect(base, KILN_ARCHIVE_EXIT.at, kilnPlaque);
  expect(base, KILN_NODES.closedDeep, rock);
  expect(base, KILN_NODES.closedCoast, rock);
  expect(base, KILN_SITES.loanDesk.at, kilnPlaque);
  for (let y = 28; y <= 30; y++) expect(base, cell(25, y), kilnWalk);
  for (let x = 22; x < 25; x++) expect(base, cell(x, 30), kilnWalk);
  expect(base, cell(22, 31), kilnWalk);
  verifySugarReturn();

  const { left, right, top, bottom, count } = layout.patch;
  const changes: number[] = [];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) changes.push(expect(base, cell(x, y), rock));
  }
  const notice = index(base, layout.kilnNotice);
  if (changes.length !== count || new Set(changes).size !== count ||
      !changes.includes(notice) || !changes.includes(index(base, layout.kilnPad))) {
    throw new Error('K11 study patch footprint changed');
  }

  const tiles = base.tiles.slice();
  for (const i of changes) tiles[i] = i === notice ? kilnPlaque : kilnWalk;
  return Object.freeze({
    ...base,
    sourceMapVersion: base.mapVersion,
    mapVersion: layout.mapVersion,
    tiles: Object.freeze(tiles),
    geometry: layout,
    transportAuthorized: false as const,
  });
}

import { BaseFluid, Elevation, type TileFields } from '../shared/types/tile.ts';
import {
  buildSugarTideShoalScene, SHOAL_NODES, SHOAL_ROADS, SHOAL_TRAINING_WATER, SHOAL_WET_CELLS,
  SUGAR_TIDE_MAP, type ShoalCell,
} from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';

/** Proposed author geometry, not another version of the old training room.
 * The old low board is still orientation. A new adjacent instrument at the
 * actual tray reads the old water there; the proposed catch is a separate bed.
 * Initial FLV is authored standing water only, never today's tide or flow.
 */
export const SUGAR_TIDE_DUAL_GAUGE_AUTHOR_MAP = 'sugar-tide-shoal-dual-gauge-author-study@1';
const cell = (x: number, y: number): ShoalCell => Object.freeze([x, y] as const);
export const SUGAR_TIDE_DUAL_GAUGE_AUTHOR_SITES = Object.freeze({
  lowTray: Object.freeze({
    key: 'old-calibration-tray', source: 'existing-authored-water', fixture: cell(52, 29),
    foot: cell(52, 30), sample: cell(54, 30), initialAmount: SHOAL_TRAINING_WATER,
  } as const),
  northCatch: Object.freeze({
    key: 'north-catch-study', source: 'new-proposed-standing-water', fixture: cell(16, 27),
    foot: cell(16, 28), sample: cell(14, 28), initialAmount: 180,
  } as const),
});
const { lowTray, northCatch } = SUGAR_TIDE_DUAL_GAUGE_AUTHOR_SITES;
const dryBank = (t: Readonly<TileFields> | undefined, obj = 0) =>
  t?.elev === Elevation.GROUND && t.base === BaseFluid.GOLD_SAND && t.floor === 2 &&
  t.obj === obj && t.wire === 0 && t.meta === 0;
const oldRock = (t: Readonly<TileFields> | undefined) =>
  t?.elev === Elevation.GROUND && t.base === BaseFluid.ROCK && t.floor === 0 &&
  t.obj === 351 && t.wire === 0 && t.meta === 0;

function innerIndex(width: number, height: number, engineSize: number, [x, y]: ShoalCell) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 1 || x >= width - 1 || y < 1 || y >= height - 1) {
    throw new Error('Sugar dual-gauge author point outside the dry margin');
  }
  return y * engineSize + x;
}

export function buildSugarTideDualGaugeAuthorScene() {
  const base = buildSugarTideShoalScene();
  if (base.width !== 88 || base.height !== 64 || base.engineSize !== 88 || base.tiles.length !== 88 ** 2) {
    throw new Error('Unexpected original Sugar dual-gauge underlay');
  }
  const i = (at: ShoalCell) => innerIndex(base.width, base.height, base.engineSize, at);
  const cells = [...base.tiles];
  const initialAmounts = new Array<number>(cells.length).fill(0);
  const unseenTray = new Set(SHOAL_WET_CELLS.map(i));
  // Capture the original count before delete() changes the set.
  const originalTraySize = unseenTray.size;
  if (originalTraySize !== 9 || base.initialWater.length !== 9 || !unseenTray.has(i(lowTray.sample))) {
    throw new Error('Expected the one original nine-cell training tray');
  }
  for (const { at, amount, base: kind } of base.initialWater) {
    const j = i(at);
    if (!unseenTray.delete(j) || kind !== BaseFluid.SHALLOW_WATER || amount !== SHOAL_TRAINING_WATER ||
        cells[j]?.base !== BaseFluid.SHALLOW_WATER || cells[j]?.elev !== Elevation.GROUND || cells[j]?.obj !== 0) {
      throw new Error('Original Sugar tray water or tile drift');
    }
    initialAmounts[j] = amount;
  }
  if (unseenTray.size !== 0) throw new Error('Original Sugar tray is incomplete');
  const bank = base.tiles[i(SHOAL_NODES.desk)];
  const lowFixture = i(lowTray.fixture);
  const [gx, gy] = lowTray.fixture;
  const coversOldCenterline = Object.values(SHOAL_ROADS).some(road => road.some(([x, y], k) => {
    const [xx, yy] = road[k + 1] ?? [x, y];
    return Math.min(x, xx) <= gx && gx <= Math.max(x, xx) &&
      Math.min(y, yy) <= gy && gy <= Math.max(y, yy);
  }));
  if (!bank || !dryBank(bank) || !dryBank(cells[lowFixture]) || initialAmounts[lowFixture] !== 0 ||
      coversOldCenterline) {
    throw new Error('Proposed tray instrument needs the original clear dry verge');
  }
  // Never change the original low board, tray, road centerline or dispatch
  // apron. The new study spur reuses six old rock cells west of that apron.
  for (const x of [16, 17]) {
    for (const y of [27, 28, 29]) {
      const j = i([x, y]);
      if (!oldRock(base.tiles[j]) || initialAmounts[j] !== 0) throw new Error('North study spur lost original rock');
      cells[j] = bank;
    }
  }
  const catchIndex = i(northCatch.sample);
  for (const x of [13, 14, 15]) {
    for (const y of [27, 28, 29]) {
      const j = i([x, y]);
      if (!oldRock(cells[j]) || initialAmounts[j] !== 0) throw new Error('North study catch needs its closed rock rim');
    }
  }
  cells[catchIndex] = Object.freeze({ ...bank, elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0 });
  initialAmounts[catchIndex] = northCatch.initialAmount;
  cells[lowFixture] = Object.freeze({ ...cells[lowFixture]!, obj: 516 });
  cells[i(northCatch.fixture)] = Object.freeze({ ...bank, obj: 516 });
  for (const site of [lowTray, northCatch]) {
    const f = i(site.foot), gauge = i(site.fixture), sample = i(site.sample);
    const delta = (at: ShoalCell) => Math.hypot(at[0] - site.foot[0], at[1] - site.foot[1]);
    if (!dryBank(cells[f]) || !dryBank(cells[gauge], 516) || initialAmounts[f] !== 0 ||
        initialAmounts[gauge] !== 0 || delta(site.fixture) !== 1 || delta(site.sample) !== 2 ||
        cells[sample]?.base !== BaseFluid.SHALLOW_WATER || initialAmounts[sample] !== site.initialAmount) {
      throw new Error('Authored Sugar gauge lost its own nearby dry instrument or water cell');
    }
  }
  return Object.freeze({
    width: base.width, height: base.height, engineSize: base.engineSize,
    underlay: SUGAR_TIDE_MAP, mapVersion: SUGAR_TIDE_DUAL_GAUGE_AUTHOR_MAP,
    authorOnly: true as const, publicEntry: false as const,
    cells: Object.freeze(cells), initialAmounts: Object.freeze(initialAmounts),
    sites: SUGAR_TIDE_DUAL_GAUGE_AUTHOR_SITES,
  });
}


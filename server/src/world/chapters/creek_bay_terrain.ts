import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { CREEK_BAY_GRAYBOX, validateCreekBayGraybox, type GrayboxCell } from './creek_bay_graybox.ts';

/**
 * First authored engine-tile pass for the in-process R2 preview. Ground
 * under public roads is physical; dark strips and static wet references
 * are intentionally fenced off. Not the final world shape or water sim.
 * No bid placed in the old overworld, and no new item/landmark ID.
 */
export const CREEK_BAY_PREVIEW_MAP_VERSION = 'creek-bay-graybox@1';
export const CREEK_BAY_WORKSHOP_BOARD = Object.freeze({
  id: 'workshop-board',
  roleId: 'workshop-guide',
  anchor: 'workshop',
  at: Object.freeze([26, 15] as const),
  obj: 516,
});

const BARRIER = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 0, wire: 0, obj: 351, meta: 0 });
const WET_REFERENCE = Object.freeze({ elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0, wire: 0, obj: 0, meta: 0 });
// Packed floor slot 2 is the existing 302 road surface.
const ROAD = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 2, wire: 0, obj: 0, meta: 0 });
const BOARD = Object.freeze({ ...ROAD, obj: CREEK_BAY_WORKSHOP_BOARD.obj });

export interface CreekBayPreviewTerrain {
  readonly width: number;
  readonly height: number;
  readonly engineSize: number;
  readonly entry: GrayboxCell;
  /** Row-major engine cells including the blocked square padding. */
  readonly cells: readonly Readonly<TileFields>[];
}

export function buildCreekBayPreviewTerrain(): CreekBayPreviewTerrain {
  const manifest = CREEK_BAY_GRAYBOX;
  const errors = validateCreekBayGraybox(manifest);
  if (errors.length) throw new Error('Invalid Creek Bay manifest: ' + errors.join(', '));
  const [width, height] = manifest.size;
  const engineSize = Math.max(width, height);
  const terrain: Readonly<TileFields>[] = new Array(engineSize * engineSize).fill(BARRIER);
  const inBounds = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height;
  const paint = (x: number, y: number, cell: Readonly<TileFields>): void => {
    if (inBounds(x, y)) terrain[y * engineSize + x] = cell;
  };
  const square = (x: number, y: number, radius: number): void => {
    for (let j = y - radius; j <= y + radius; j += 1) {
      for (let i = x - radius; i <= x + radius; i += 1) paint(i, j, ROAD);
    }
  };
  // Graybox §2 water references. A road or apron overlapping one is a
  // level dry deck, not a jump or an implicit activation of a shortcut.
  for (const [x1, y1, x2, y2] of [[52, 4, 60, 11], [57, 33, 82, 43], [63, 54, 72, 59], [49, 30, 60, 33]] as const) {
    for (let y = y1; y <= y2; y += 1) {
      for (let x = x1; x <= x2; x += 1) paint(x, y, WET_REFERENCE);
    }
  }

  const anchors = new Map(manifest.nodes.filter(n => n.domain === 'public').map(n => [n.id, n.at]));
  for (const edge of manifest.edges) {
    if (edge.kind !== 'road') continue;
    const from = anchors.get(edge.from);
    const to = anchors.get(edge.to);
    if (!from || !to) throw new Error('Invalid public road endpoints');
    const next = [...edge.via, to];
    let [x, y] = from;
    for (const [tx, ty] of next) {
      if (x !== tx && y !== ty) throw new Error('Diagonal public road segment');
      square(x, y, 1);
      while (x !== tx || y !== ty) {
        x += Math.sign(tx - x);
        y += Math.sign(ty - y);
        square(x, y, 1);
      }
    }
  }

  const [bx, by] = CREEK_BAY_WORKSHOP_BOARD.at;
  if (terrain[by * engineSize + bx] === ROAD) throw new Error('Workshop board obstructs the road corridor');
  for (const [x, y] of anchors.values()) square(x, y, 2);
  const at = anchors.get(CREEK_BAY_WORKSHOP_BOARD.anchor);
  if (!at || terrain[by * engineSize + bx] !== ROAD || Math.hypot(at[0] - bx, at[1] - by) > 2.5) {
    throw new Error('Workshop board must meet the apron from outside the road');
  }
  paint(bx, by, BOARD);
  const entry = anchors.get(manifest.entry);
  if (!entry) throw new Error('Missing public preview entry');
  return { width, height, engineSize, entry: [entry[0], entry[1]], cells: terrain };
}

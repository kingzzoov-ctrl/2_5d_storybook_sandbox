import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { BaseFluid, Elevation, type TileFields } from '../shared/types/tile.ts';
import { canEnter } from '../shared/world/passable.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

export type R2AuthorCell = readonly [number, number];
export interface R2AuthorTerrainLayout {
  readonly width: number;
  readonly height: number;
  readonly engineSize: number;
  readonly cells: readonly Readonly<TileFields>[];
  readonly initialAmounts?: readonly number[];
}

export const r2AuthorFoot = ([x, y]: R2AuthorCell) =>
  Object.freeze({ x: x + .5, y: y + .5, z: 0 as const });
export const reverseR2AuthorWalk = (cells: readonly R2AuthorCell[]) => Object.freeze([...cells].reverse());

/** Common author-tool projection, not a production entry. Fill only a
 * private WorldSim with the same terrain and water APIs the game uses.
 * No actors, writable ports, frame advance, browser, or save are exposed. */
export function loadR2AuthorNativeGrid(layout: R2AuthorTerrainLayout, scene: Readonly<{
  mapVersion: string; region: string; biome: string; seed: number;
}>) {
  const { width, height, engineSize, cells, initialAmounts } = layout;
  if (![width,height,engineSize].every(Number.isSafeInteger) || width < 1 || height < 1 ||
      engineSize < 16 || engineSize > 128 || width > engineSize || height > engineSize ||
      cells.length !== engineSize * engineSize ||
      (initialAmounts !== undefined && initialAmounts.length !== cells.length)) {
    throw Error('Invalid author map rectangle, square padding or water table');
  }
  const { mapVersion, region, biome, seed } = scene;
  const inside = (x: number, y: number) => Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && y >= 0 && x < width && y < height;
  const world = new WorldSim({
    sizeCells: engineSize, roomId: JSON.stringify(['r2-author-native-grid@1', mapVersion]),
    seed, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    allowFluidAdvance: () => false,
    regionAt: (x, y) => inside(x, y) ? region : null,
    biomeAt: (x, y) => inside(x, y) ? biome : null,
  });
  for (let y = 0; y < engineSize; y++) {
    for (let x = 0; x < engineSize; x++) {
      const i = y * engineSize + x, t = cells[i];
      if (!t) throw Error('Missing original author tile at ' + x + ',' + y);
      world.setCell(x, y, t);
      if (initialAmounts !== undefined) {
        const amount = initialAmounts[i];
        if (!Number.isSafeInteger(amount) || amount < 0) throw Error('Invalid original author water amount');
        world.fluid.setCell(x, y, { base: t.base, amount: amount === 0 ? undefined : amount });
        if (world.fluid.amountAt(x, y) !== amount) throw Error('Author water projection changed its original amount');
      }
    }
  }
  function cellAt(x: number, y: number) {
    return inside(x, y) ? Object.freeze(world.grid.fieldsAt(x, y)) : null;
  }
  function amountAt(x: number, y: number) {
    return inside(x, y) ? world.fluid.amountAt(x, y) : null;
  }
  function dryAt(at: R2AuthorCell, base: BaseFluid) {
    const t = cellAt(...at), p = r2AuthorFoot(at);
    return t && t.elev === Elevation.GROUND && t.base === base && t.floor === 2 && t.obj === 0 &&
      amountAt(...at) === 0 && canEnter(null, t, 0) &&
      !world.physics.isBlockedAt(p.x, p.y, RADIUS_PLAYER) ? t : null;
  }
  function readDryWalk(anchors: readonly R2AuthorCell[], base: BaseFluid) {
    if (!anchors.length) return null;
    const cells: R2AuthorCell[] = [];
    let [x, y] = anchors[0]!;
    let from = dryAt([x, y], base);
    if (!from) return null;
    cells.push(Object.freeze([x, y] as const));
    for (const [ex, ey] of anchors.slice(1)) {
      if (!inside(ex, ey) || (x !== ex && y !== ey)) return null;
      while (x !== ex || y !== ey) {
        x += Math.sign(ex - x);
        y += Math.sign(ey - y);
        const at = Object.freeze([x, y] as const), to = dryAt(at, base);
        // A radius < .5 at cardinal centres remains in these two dry,
        // equal-height open cells throughout the segment.
        if (!to || !canEnter(from, to, 0) || !canEnter(to, from, 0)) return null;
        cells.push(at);
        from = to;
      }
    }
    return Object.freeze(cells);
  }
  function closedRockAt([x,y]: R2AuthorCell) {
    const t = cellAt(x,y);
    return !!t && t.elev === Elevation.GROUND && t.base === BaseFluid.ROCK && t.floor === 0 &&
      t.obj === 351 && amountAt(x,y) === 0 && !canEnter(null,t,0);
  }
  return Object.freeze({ cellAt, amountAt, readDryWalk, closedRockAt });
}

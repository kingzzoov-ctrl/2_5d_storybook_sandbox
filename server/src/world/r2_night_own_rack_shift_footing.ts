/** Passive hot Night terrain projection. The World import is type-only;
 * no seat, move, receipt or file authority comes from these reads. */
import { BaseFluid, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { FluidKind } from './fluid.ts';
import {
  NIGHT_OWN_RACK_SHIFT_SIDE, NIGHT_OWN_RACK_SHIFT_SEED, NIGHT_OWN_RACK_SHIFT_PAGES,
  NIGHT_OWN_RACK_SHIFT_STOCK, NIGHT_OWN_RACK_SHIFT_RACK, originalNightOwnRackShiftDryCircle,
  originalNightOwnRackShiftEngineCell, originalNightOwnRackShiftLayout, type NightOwnRackShiftStage,
} from './r2_night_own_rack_shift_layout.ts';

/** This is the presently materialized stage of the original two native
 * cell words, NOT durable receipt/ownership/causal history. */
export function originalNightOwnRackShiftNativeStage(world: WorldSim): NightOwnRackShiftStage | null {
  const layout = originalNightOwnRackShiftLayout();
  const stock = NIGHT_OWN_RACK_SHIFT_STOCK, rack = NIGHT_OWN_RACK_SHIFT_RACK;
  const s = world.grid.cellAt(...stock), r = world.grid.cellAt(...rack);
  if (world.grid.roofAt(...stock) !== 0 || world.grid.roofAt(...rack) !== 0) return null;
  for (const stage of ['stock', 'held', 'rack'] as const) {
    if (s === layout.packedAt(...stock, stage) && r === layout.packedAt(...rack, stage)) return stage;
  }
  return null;
}

/** Two coexisting native projections. An empty crate is solid to the real
 * body but not a 351..371 fluid wall; original setCell leaves FLV base VOID. */
export function originalNightOwnRackShiftNativeWord(world: WorldSim, x: number, y: number,
    stage: NightOwnRackShiftStage): number | null {
  if (!originalNightOwnRackShiftEngineCell(x, y)) return null;
  const { grid, fluid } = world;
  const word = grid.cellAt(x, y);
  if (word !== originalNightOwnRackShiftLayout().packedAt(x, y, stage) || grid.roofAt(x, y) !== 0) return null;
  const { elev, obj } = unpackTile(word), flvSolid = obj >= 351 && obj <= 371;
  const i = fluid.index(x, y);
  return i === y * NIGHT_OWN_RACK_SHIFT_SIDE + x && fluid.base[i] === BaseFluid.VOID &&
    fluid.elev[i] === elev && fluid.solid[i] === Number(flvSolid) && grid.isSolidAt(x, y) === flvSolid &&
    world.physics.isSolidCell(x, y) === isSolidObj(obj) && fluid.amountAt(x, y) === 0 &&
    fluid.kindAt(x, y) === FluidKind.NONE && !grid.poweredAt(x, y) ? word : null;
}

export function nightOwnRackShiftDryFoot(world: WorldSim, x: number, y: number, z: number,
    radius: number = RADIUS_PLAYER): boolean {
  try {
    if (world.sizeCells !== NIGHT_OWN_RACK_SHIFT_SIDE || world.worldSeed !== NIGHT_OWN_RACK_SHIFT_SEED ||
        world.terrainCollision !== true || world.grid.chunks.size !== NIGHT_OWN_RACK_SHIFT_PAGES ||
        world.fluid.width !== NIGHT_OWN_RACK_SHIFT_SIDE || world.fluid.height !== NIGHT_OWN_RACK_SHIFT_SIDE) return false;
    const stage = originalNightOwnRackShiftNativeStage(world);
    return stage !== null &&
      originalNightOwnRackShiftDryCircle(x, y, z, radius, (cx, cy) =>
        originalNightOwnRackShiftNativeWord(world, cx, cy, stage)) &&
      world.physics.groundZAt(x, y) === 0 && !world.physics.isBlockedAt(x, y, radius) &&
      originalNightOwnRackShiftNativeStage(world) === stage;
  } catch { return false; }
}

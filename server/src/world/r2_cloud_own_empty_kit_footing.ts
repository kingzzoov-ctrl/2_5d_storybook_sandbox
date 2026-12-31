/** Passive hot terrain observation for selected Cloud bodies. Callers must
 * independently bind the real World and owner; this code confers no seat,
 * move, receipt or file authority. The World import must remain type-only. */
import { BaseFluid, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { FluidKind } from './fluid.ts';
import {
  CLOUD_OWN_WORLD_SIDE, CLOUD_OWN_WORLD_SEED, CLOUD_OWN_WORLD_PAGES,
  originalCloudOwnEmptyKitDryCircle, originalCloudOwnEmptyKitEngineCell, originalCloudOwnEmptyKitLayout,
} from './r2_cloud_own_empty_kit_layout.ts';

/** Actual packed page and actual native projection are independent. The old
 * init only projected elev/solidity, not the packed ROCK/GRASS base. */
export function originalCloudOwnEmptyKitNativeWord(world: WorldSim, x: number, y: number): number | null {
  if (!originalCloudOwnEmptyKitEngineCell(x, y)) return null;
  const { grid, fluid } = world;
  const word = grid.cellAt(x, y);
  if (word !== originalCloudOwnEmptyKitLayout().packedAt(x, y) || grid.roofAt(x, y) !== 0) return null;
  const { elev, obj } = unpackTile(word), solid = obj >= 351 && obj <= 371;
  const i = fluid.index(x, y);
  return i === y * CLOUD_OWN_WORLD_SIDE + x && fluid.base[i] === BaseFluid.VOID &&
    fluid.elev[i] === elev && fluid.solid[i] === Number(solid) && grid.isSolidAt(x, y) === solid &&
    fluid.amountAt(x, y) === 0 && fluid.kindAt(x, y) === FluidKind.NONE && !grid.poweredAt(x, y) ? word : null;
}

export function cloudOwnEmptyKitDryFoot(world: WorldSim, x: number, y: number, z: number,
    radius: number = RADIUS_PLAYER): boolean {
  try {
    return world.sizeCells === CLOUD_OWN_WORLD_SIDE && world.worldSeed === CLOUD_OWN_WORLD_SEED &&
      world.terrainCollision === true && world.grid.chunks.size === CLOUD_OWN_WORLD_PAGES &&
      world.fluid.width === CLOUD_OWN_WORLD_SIDE && world.fluid.height === CLOUD_OWN_WORLD_SIDE &&
      originalCloudOwnEmptyKitDryCircle(x, y, z, radius, (cx, cy) =>
        originalCloudOwnEmptyKitNativeWord(world, cx, cy)) &&
      world.physics.groundZAt(x, y) === 0 && !world.physics.isBlockedAt(x, y, radius);
  } catch {
    return false;
  }
}

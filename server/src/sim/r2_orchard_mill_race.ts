/** One manual lift and gravitational return. Only the live solver can turn
 * a wheel. Neither the dry preflight nor an old stroke supplies shaft work. */
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { TICK_HZ } from '../../../shared/types/physics.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { CAP, type FluidField } from '../world/fluid.ts';
import { MILL_RACES, type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import type { WorldSim } from './world_sim.ts';

export type OrchardWheel = keyof typeof MILL_RACES;

/** Test brake in milligrid-head units per ratchet tooth. A diagnostic
 * stroke dissipates its entire input here. No energy bank for later use. */
export function brakeLoad(side: OrchardWheel) {
  return side === 'west' ? 50 : 100;
}

export function mountOrchardRaces(w: WorldSim) {
  const { grid, fluid } = w;
  // Keep the real fluid budget per world frame, but do not let repeated
  // attempts at one wheel borrow the other wheel's entire cooldown.
  let advanced = -1;
  const nextFrame = { west: 0, east: 0 };
  let failed = false;

  function pin([x, y]: OrchardCell, obj: number) {
    const cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W);
    const chunk = grid.getChunk(cx, cy);
    if (!chunk) throw Error('Missing mill chunk');
    const original = chunk.watchObject(x % CHUNK_W, y % CHUNK_W, obj);
    return () => chunk === grid.getChunk(cx, cy) && original();
  }

  function surface([x, y]: OrchardCell, elev: number, base: number, amount: number, obj = 0) {
    const tile = grid.fieldsAt(x, y), i = fluid.index(x, y);
    return tile.elev === elev && tile.obj === obj && tile.base === base &&
      grid.floorIdAt(x, y) === (base === BaseFluid.GRASS ? 302 : 0) &&
      fluid.elev[i] === elev && fluid.base[i] === base && fluid.amount[i] === amount &&
      fluid.solid[i] === (obj === 351 ? 1 : 0);
  }

  function station(side: OrchardWheel) {
    const { head, pool, mill, scale, foot } = MILL_RACES[side];
    const m = pin(mill, 509), s = pin(scale, 516);
    const [x, y] = head;
    const walls: OrchardCell[] = [[x - 1, y], [x + 1, y], [x, y - 1]];
    return () => !failed && w.grid === grid && w.fluid === fluid && m() && s() &&
      surface(mill, Elevation.GROUND, BaseFluid.GRASS, 0, 509) &&
      surface(scale, Elevation.GROUND, BaseFluid.GRASS, 0, 516) &&
      surface(foot, Elevation.GROUND, BaseFluid.GRASS, 0) &&
      walls.every(c => surface(c, Elevation.GROUND, BaseFluid.ROCK, 0, 351)) &&
      surface(head, Elevation.GROUND, BaseFluid.SHALLOW_WATER, 0) &&
      surface(pool, Elevation.DEEP, BaseFluid.SHALLOW_WATER, CAP) &&
      fluid.kindAt(...pool) === 'WATER' && fluid.kindAt(...head) === 'WATER';
  }

  const original = { west: station('west'), east: station('east') };
  if (!original.west() || !original.east()) throw Error('Invalid Orchard mill installation');

  function lift(f: FluidField, side: OrchardWheel) {
    const { head, pool } = MILL_RACES[side];
    const available = f.amountAt(...pool), lifted = Math.floor(available / 2);
    f.setCell(...pool, { amount: available - lifted });
    f.setCell(...head, { amount: lifted });
    const before = f.amountAt(...head), lower = f.amountAt(...pool);
    const report = f.step();
    const out = before - f.amountAt(...head), into = f.amountAt(...pool) - lower;
    // Total edge work equals both endpoint deltas, so even a second edge
    // carrying one unit (including a detour) disqualifies the whole stroke.
    if (report.phaseChanges || report.consumedByPhase || report.consumedLava ||
        out !== lifted || out !== into || report.moved !== out ||
        f.kindAt(...head) !== 'WATER' || f.kindAt(...pool) !== 'WATER') return null;
    return out;
  }

  function stroke(side: OrchardWheel) {
    if (w.frame <= advanced || w.frame < nextFrame[side] || !original[side]()) return null;
    advanced = w.frame;
    nextFrame[side] = advanced + TICK_HZ;
    // The solver visits a bounded subset. If the outlet was skipped, only
    // advance its cursor on the idle field, and only if nothing can move.
    const predicted = lift(fluid.clone(), side);
    if (!predicted) {
      const idle = fluid.clone().step();
      if (!idle.moved && !idle.phaseChanges) fluid.step();
      return null;
    }
    failed = true;
    const flow = lift(fluid, side);
    if (!flow || flow !== predicted) throw Error('Unconfirmed Orchard stroke');
    failed = false;
    if (!original[side]()) throw Error('Orchard race changed');
    const { head, pool } = MILL_RACES[side];
    const drop = grid.elevAt(...head) - grid.elevAt(...pool);
    return Object.freeze({ flow, drop, frame: w.frame });
  }
  return Object.freeze({ original: (side: OrchardWheel) => original[side](), stroke });
}

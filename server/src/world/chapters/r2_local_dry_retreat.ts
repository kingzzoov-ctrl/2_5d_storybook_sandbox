import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { canEnter } from '../../../../shared/world/passable.ts';

type Cell = readonly [number, number];
type Ground = Readonly<{
  cellAt(x: number, y: number): Readonly<TileFields> | null | undefined;
  amountAt(x: number, y: number): number;
}>;
type Footprint = (at: Cell) => boolean;
const key = ([x, y]: Cell) => x + ',' + y;

/** Use only already-authored three-wide routes and five-wide aprons;
 * the live tile is still the authority on what is actually passable. */
export function localPublicFootprint(roads: readonly (readonly Cell[])[], aprons: readonly Cell[]): Footprint {
  const allowed = new Set<string>();
  function stamp([x, y]: Cell, reach: number) {
    for (let j = y - reach; j <= y + reach; j++) for (let i = x - reach; i <= x + reach; i++) {
      allowed.add(key([i, j]));
    }
  }
  for (const road of roads) for (const at of road) stamp(at, 1);
  for (const at of aprons) stamp(at, 2);
  return at => allowed.has(key(at));
}

/** Local walking only. A fixed footprint bounds the search independently of
 * live map changes. Do not look through a wall, a wet tile or a diagonal. */
export function readLocalDryRetreat(ground: Ground, origin: Cell, exits: readonly Cell[], allowed: Footprint) {
  const steps = [[-1, 0], [0, -1], [1, 0], [0, 1]] as const;
  const ends = new Set(exits.map(key));
  const read = (at: Cell) => {
    if (!allowed(at)) return null;
    const t = ground.cellAt(...at);
    return t?.elev === Elevation.GROUND && t.base === BaseFluid.GRASS && t.floor === 2 &&
      ground.amountAt(...at) === 0 && canEnter(null, t, 0) ? t : null;
  };
  const tile = read(origin);
  if (!tile) return null;
  const queue = [{ at: origin, tile }];
  const prior = new Map<string, Cell | null>([[key(origin), null]]);
  for (let i = 0; i < queue.length; i++) {
    const { at, tile: from } = queue[i]!;
    if (ends.has(key(at))) {
      const path: Cell[] = [];
      for (let c: Cell | null = at; c !== null; c = prior.get(key(c)) ?? null) {
        path.push(Object.freeze([c[0], c[1]] as const));
      }
      return Object.freeze(path.reverse());
    }
    for (const [dx, dy] of steps) {
      const next = [at[0] + dx, at[1] + dy] as const, id = key(next);
      if (prior.has(id)) continue;
      const to = read(next);
      if (!to || !canEnter(from, to, 0) || !canEnter(to, from, 0)) continue;
      prior.set(id, at);
      queue.push({ at: next, tile: to });
    }
  }
  return null;
}

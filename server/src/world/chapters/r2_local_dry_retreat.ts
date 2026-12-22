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

type Rect = readonly [left: number, top: number, right: number, bottom: number];
interface Underlay {
  readonly width: number; readonly height: number; readonly engineSize: number;
  readonly tiles: readonly Readonly<TileFields>[];
}

/** A versioned author overlay may replace only exact original unchanged dry
 * rock, never an existing site, path, liquid bed, edge, or another rectangle. */
export function withR2AuthorCoastPaving(
  base: Underlay, rectangles: readonly Rect[], surface: BaseFluid, count: number,
) {
  const {width,height,engineSize}=base;
  if (base.tiles.length!==engineSize*engineSize) throw Error('Invalid original coastal tile table');
  const tiles=base.tiles.slice();
  const dry: Readonly<TileFields>=Object.freeze({
    elev:Elevation.GROUND,base:surface,floor:2,obj:0,wire:0,meta:0,
  });
  let changed=0;
  for (const [left,top,right,bottom] of rectangles) {
    if (![left,top,right,bottom].every(Number.isSafeInteger) || left<1 || right>=width-1 ||
        top<1 || bottom>=height-1 || right<left || bottom<top)
      throw Error('Author coastal paving would leave its dry interior');
    for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) {
      const i=y*engineSize+x,t=base.tiles[i];
      if (!t || tiles[i]!==t || t.elev!==Elevation.GROUND || t.base!==BaseFluid.ROCK ||
          t.obj!==351 || t.floor!==0 || t.wire!==0 || t.meta!==0)
        throw Error('Changed original coastal paving cell at '+x+','+y);
      tiles[i]=dry;
      changed++;
    }
  }
  if (changed!==count) throw Error('Unexpected coastal paving footprint');
  return Object.freeze(tiles);
}

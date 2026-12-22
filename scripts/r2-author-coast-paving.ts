import { BaseFluid, Elevation, type TileFields } from '../shared/types/tile.ts';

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

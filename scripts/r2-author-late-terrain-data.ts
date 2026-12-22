import type { R2AuthorCell, R2AuthorTerrainLayout } from './r2-author-terrain-native.ts';

export interface R2LateWalk {
  readonly id:string;
  readonly anchors:readonly R2AuthorCell[];
  readonly edges:number;
  /** Author geometry only. No occupancy is simulated or written. */
  readonly avoids:readonly R2AuthorCell[];
}
export interface R2LateReservation {
  readonly id:string;
  readonly approach:readonly R2AuthorCell[];
  readonly empty:R2AuthorCell;
}
export interface R2LateTerrainDraft {
  readonly region:string;
  readonly mapVersion:string;
  readonly underlay:string;
  readonly layout:R2AuthorTerrainLayout;
  readonly closedEdge:R2AuthorCell;
  readonly closed:readonly R2AuthorCell[];
  readonly fixtures:readonly Readonly<{id:string;at:R2AuthorCell;obj:number}>[];
  readonly primary:R2LateWalk;
  readonly alternate:R2LateWalk;
  readonly local:readonly R2LateWalk[];
  readonly waiting:readonly Readonly<{id:string;from:R2AuthorCell;cell:R2AuthorCell}>[];
  readonly reserves:readonly R2LateReservation[];
  readonly addedDryCells:number;
  readonly carriedUnderlays:readonly string[];
}
export const authoredLateCell=(x:number,y:number):R2AuthorCell=>Object.freeze([x,y] as const);
export const authoredLateLine=(id:string,edges:number,anchors:readonly R2AuthorCell[],
    avoids:readonly R2AuthorCell[]=[]):R2LateWalk=>({id,edges,anchors,avoids});
export const authoredLateFixture=(id:string,at:R2AuthorCell,obj:number)=>({id,at,obj});
export const authoredLateReserve=(id:string,approach:readonly R2AuthorCell[],empty:R2AuthorCell):R2LateReservation=>
  ({id,approach,empty});

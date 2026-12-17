import { BaseFluid,Elevation,type TileFields } from '../../../../shared/types/tile.ts';
import { CREEK_BAY_GRAYBOX,type GrayboxCell } from './creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './creek_bay_hydraulics.ts';
import { CREEK_BAY_WORKSHOP_BOARD } from './creek_bay_terrain.ts';
export const CREEK_SUPPLY_VERSION='creek-bay-workshop-supply@1';
const at=(x:number,y:number)=>Object.freeze([x,y] as const);
export const CREEK_SUPPLY_BENCH=Object.freeze({at:at(28,14),itemId:502});
const site=<I extends 101|106|118>(x:number,y:number,itemId:I)=>Object.freeze({at:at(x,y),itemId,count:2});
export const CREEK_SUPPLY_SITES=Object.freeze({
  pine:site(26,14,101), stones:site(30,14,106), grassWest:site(26,18,118), grassEast:site(30,18,118),
});
export const CREEK_SUPPLY_KINDS=Object.freeze({
  'd1-rope':Object.freeze({151:2,160:1}), 'd1-stone':Object.freeze({151:2,106:2}),
  'd3-branch-rack':Object.freeze({151:2,160:1}),
});
export const isCreekWorkFloor=(t:Readonly<TileFields>|null|undefined)=>!!t&&t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.wire===0;
/** Only the agreed #502 is a grid overlay. Natural work pockets live in a
 * separate, authoritative participant layer so water geometry never changes. */
export function planCreekSupplySites(version:string,read:(x:number,y:number)=>Readonly<TileFields>|undefined){
  if(version!==CREEK_BAY_HYDRAULIC_MAP_VERSION)return null;
  const centers=new Set<string>(), nodes=new Map(CREEK_BAY_GRAYBOX.nodes.filter(n=>n.domain==='public').map(n=>[n.id,n.at]));
  for(const e of CREEK_BAY_GRAYBOX.edges){
    if(e.kind!=='road')continue;
    const from=nodes.get(e.from),to=nodes.get(e.to);if(!from||!to)return null;
    let [x,y]=from;
    for(const [u,v] of [...e.via,to]){
      if(x!==u&&y!==v)return null;
      for(;x!==u||y!==v;x+=Math.sign(u-x),y+=Math.sign(v-y))centers.add(x+','+y);
      centers.add(x+','+y);
    }
  }
  const clear=(p:GrayboxCell,ids:readonly number[])=>{const t=read(...p);return !!t&&isCreekWorkFloor(t)&&ids.includes(t.obj)&&!centers.has(p.join(','));};
  const board=read(...CREEK_BAY_WORKSHOP_BOARD.at);
  if(!isCreekWorkFloor(board)||board?.obj!==CREEK_BAY_WORKSHOP_BOARD.obj||
    !clear(CREEK_SUPPLY_BENCH.at,[0,502])||!Object.values(CREEK_SUPPLY_SITES).every(s=>clear(s.at,[0])))return null;
  return Object.freeze({version:CREEK_SUPPLY_VERSION,bench:CREEK_SUPPLY_BENCH,sources:CREEK_SUPPLY_SITES});
}

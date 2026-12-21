/** Authored approaches, never chosen by a client. Only Creek has two gates. */
import { DAWN_CREEK_THRESHOLDS as west } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import { CREEK_ORCHARD_PADS as north, creekNorthPath, orchardDryGatePath } from '../world/chapters/creek_orchard_thresholds.ts';

export type LowlandsArea=typeof west.town.area|typeof west.creek.area|typeof north.orchard.area;
type Cell=readonly[number,number];
type Position=Readonly<{x:number;y:number;z:number}>;
export function approach(from:LowlandsArea,to:LowlandsArea) {
  if(from===west.town.area&&to===west.creek.area)return {source:west.town,target:west.creek};
  if(from===west.creek.area&&to===west.town.area)return {source:west.creek,target:west.town};
  if(from===north.creek.area&&to===north.orchard.area)return {source:north.creek,target:north.orchard};
  if(from===north.orchard.area&&to===north.creek.area)return {source:north.orchard,target:north.creek};
  return null;
}
export function gateAt(region:LowlandsArea,p:Position) {
  if(p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y))return null;
  for(const dest of [west.town.area,west.creek.area,north.orchard.area]){
    const pair=approach(region,dest);
    if(pair&&Math.floor(p.x)===pair.source.crossing[0]&&Math.floor(p.y)===pair.source.crossing[1])return pair;
  }
  return null;
}

/** Search the actual three-cell R14 and high bank, including both ends.
 * When supplied, the previous cell is the adjacent center of this route edge.
 * R09 has genuine bridges with water underneath. Do not test R09 as a dry ford. */
export function dryBankPaths(clear:(region:LowlandsArea,cell:Cell,from?:Cell)=>boolean) {
  function reaches(region:LowlandsArea,path:readonly Cell[],horizontal:boolean) {
    const begin=path[0]!,end=path[path.length-1]!;
    if(!clear(region,begin))return false;
    const queue=[begin],seen=new Set([begin.join(',')]);
    for(const [x,y] of queue){
      if(x===end[0]&&y===end[1])return true;
      for(const [dx,dy] of [[0,1],[1,0],[-1,0],[0,-1]] as const){
        const nx=x+dx,ny=y+dy,k=nx+','+ny;
        if(seen.has(k)||nx<begin[0]-(horizontal?0:1)||nx>end[0]+(horizontal?0:1)||
            ny<begin[1]-(horizontal?1:0)||ny>end[1]+(horizontal?1:0))continue;
        const next=[nx,ny] as const;
        if(!clear(region,next,[x,y]))continue;
        // Failure on one edge says nothing about reaching this cell from another side.
        seen.add(k);
        queue.push(next);
      }
    }
    return false;
  }
  return reaches(north.creek.area,creekNorthPath,false)&&reaches(north.orchard.area,orchardDryGatePath,true);
}

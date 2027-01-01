import { BaseFluid, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { FluidKind } from './fluid.ts';
import { losBlocked } from './vision.ts';
import { ARCHIVE_CASE_RELAY_SEED, ARCHIVE_CASE_RELAY_SIDE, archiveCaseRelayLogicalCell, archiveCaseRelayPackedAt, archiveCaseRelayFoot,
  archiveCaseRelaySiteDistance, archiveCaseRelaySites, type ArchiveCaseRelaySite } from './r2_archive_own_case_relay_layout.ts';

export function archiveCaseRelayNativeWord(world:WorldSim,x:number,y:number):number|null{
  const expected=archiveCaseRelayPackedAt(x,y);
  if(expected===null||world.grid.cellAt(x,y)!==expected||world.grid.roofAt(x,y)!==0||world.grid.poweredAt(x,y))return null;
  const {elev,obj}=unpackTile(expected),i=world.fluid.index(x,y),solid=obj>=351&&obj<=371;
  return i===y*ARCHIVE_CASE_RELAY_SIDE+x&&world.fluid.base[i]===BaseFluid.VOID&&world.fluid.elev[i]===elev&&
    world.fluid.solid[i]===Number(solid)&&world.grid.isSolidAt(x,y)===solid&&world.physics.isSolidCell(x,y)===isSolidObj(obj)&&
    world.fluid.amountAt(x,y)===0&&world.fluid.kindAt(x,y)===FluidKind.NONE?expected:null;
}
export function archiveCaseRelayDryFoot(world:WorldSim,x:number,y:number,z:number,empty=false):boolean{
  try{
    return world.worldSeed===ARCHIVE_CASE_RELAY_SEED&&world.sizeCells===ARCHIVE_CASE_RELAY_SIDE&&world.terrainCollision===true&&
      world.grid.chunks.size===16&&world.fluid.width===64&&world.fluid.height===64&&
      archiveCaseRelayFoot(x,y,z,(cx,cy)=>archiveCaseRelayNativeWord(world,cx,cy),empty)&&
      world.physics.groundZAt(x,y)===z&&!world.physics.isBlockedAt(x,y,RADIUS_PLAYER);
  }catch{return false;}
}
export function archiveCaseRelayNativeSite(world:WorldSim,id:ArchiveCaseRelaySite,x:number,y:number,z:number):boolean{
  const site=archiveCaseRelaySites[id], [tx,ty]=site.at;
  return archiveCaseRelayDryFoot(world,x,y,z,true)&&archiveCaseRelaySiteDistance(id,x,y)&&
    archiveCaseRelayNativeWord(world,tx,ty)!==null&&world.grid.objIdAt(tx,ty)===site.obj&&
    !losBlocked(x,y,tx+.5,ty+.5,(cx,cy)=>!archiveCaseRelayLogicalCell(cx,cy)||
      ((cx!==tx||cy!==ty)&&world.physics.isSolidCell(cx,cy)));
}

export { archiveCaseRelayFoot } from './r2_archive_own_case_relay_layout.ts';

/** Genuine native World and exact authored dry foot/circle. Never a gate. */
import { BaseFluid,Elevation,unpackTile } from '../../../shared/types/tile.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { WorldGrid } from './grid.ts';
import { FluidField,FluidKind } from './fluid.ts';
import { losBlocked } from './vision.ts';
import { originalWindShiftOrderLayout,isOriginalWindShiftOrderRoomId,windShiftOrderLogicalCell,windShiftOrderEngineCell,
  WIND_SHIFT_ORDER_SEED,WIND_SHIFT_ORDER_SIDE,WIND_SHIFT_ORDER_HEIGHT,WIND_SHIFT_ORDER_PAGES,WIND_SHIFT_ORDER_REGION,
  WIND_SHIFT_ORDER_LAYOUT,WIND_SHIFT_ORDER_ROAD_WORD } from './r2_wind_own_shift_order_layout.ts';
const worlds=new WeakMap<WorldSim,string>();
export function createOriginalWindShiftOrderWorld(roomId:string):WorldSim{
  if(!isOriginalWindShiftOrderRoomId(roomId))throw Error('Invalid original Windpass private room id');
  originalWindShiftOrderLayout();
  const world=new WorldSim({roomId,sizeCells:80,seed:WIND_SHIFT_ORDER_SEED,biome:'MEADOW',
    collision:true,mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,
    regionAt:(x,y)=>windShiftOrderLogicalCell(x,y)?WIND_SHIFT_ORDER_REGION:null,
    biomeAt:(x,y)=>windShiftOrderLogicalCell(x,y)?'MEADOW':null,allowFluidAdvance:()=>false});
  worlds.set(world,roomId);return world;
}
export function isOriginalWindShiftOrderWorld(w:WorldSim):boolean{
  if(!w||Object.getPrototypeOf(w)!==WorldSim.prototype||worlds.get(w)!==w.roomId||w.sizeCells!==80||
     w.worldSeed!==WIND_SHIFT_ORDER_SEED||w.terrainCollision!==true||!Number.isInteger(w.frame)||w.frame<0||w.frame>0xffffffff||
     w.restoreWorldFromDb!==WorldSim.prototype.restoreWorldFromDb||w.setCell!==WorldSim.prototype.setCell||
     w.playerPosition!==WorldSim.prototype.playerPosition||w.vitalsOf!==WorldSim.prototype.vitalsOf||
     w.bodyStateOf!==WorldSim.prototype.bodyStateOf)return false;
  const {grid,fluid,physics}=w;
  return Object.getPrototypeOf(grid)===WorldGrid.prototype&&grid.cellAt===WorldGrid.prototype.cellAt&&
    grid.roofAt===WorldGrid.prototype.roofAt&&grid.getChunk===WorldGrid.prototype.getChunk&&
    grid.isSolidAt===WorldGrid.prototype.isSolidAt&&grid.poweredAt===WorldGrid.prototype.poweredAt&&
    Object.getPrototypeOf(fluid)===FluidField.prototype&&fluid.index===FluidField.prototype.index&&
    fluid.amountAt===FluidField.prototype.amountAt&&fluid.kindAt===FluidField.prototype.kindAt&&
    fluid.setCell===FluidField.prototype.setCell&&fluid.width===80&&fluid.height===80&&
    [fluid.amount,fluid.base,fluid.elev,fluid.solid].every(a=>a.length===6400)&&
    Object.getPrototypeOf(physics)===PhysicsWorld.prototype&&physics.isSolidCell===PhysicsWorld.prototype.isSolidCell&&
    physics.isBlockedAt===PhysicsWorld.prototype.isBlockedAt&&physics.groundZAt===PhysicsWorld.prototype.groundZAt;
}
export function windShiftOrderNativeWord(w:WorldSim,x:number,y:number):number|null{
  if(!windShiftOrderEngineCell(x,y))return null;
  const {grid,fluid,physics}=w,p=grid.getChunk(x>>4,y>>4),i=y*WIND_SHIFT_ORDER_SIDE+x;
  const word=originalWindShiftOrderLayout().words[i]!,t=unpackTile(word);
  return p&&p.cells[(y&15)*16+(x&15)]===word&&grid.cellAt(x,y)===word&&grid.roofAt(x,y)===0&&
    fluid.index(x,y)===i&&fluid.amountAt(x,y)===0&&fluid.kindAt(x,y)===FluidKind.NONE&&
    fluid.elev[i]===t.elev&&fluid.base[i]===BaseFluid.VOID&&fluid.solid[i]===Number(grid.isSolidAt(x,y))&&
    physics.isSolidCell(x,y)===isSolidObj(t.obj)&&!grid.poweredAt(x,y)?word:null;
}
function dryCircle(x:number,y:number,z:number,r:number,word:(cx:number,cy:number)=>number|null):boolean{
  if(![x,y,z,r].every(Number.isFinite)||r<=0||r>.5||z!==0||x-r<0||y-r<0||
      x+r>=WIND_SHIFT_ORDER_SIDE||y+r>=WIND_SHIFT_ORDER_HEIGHT)return false;
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);cy++)for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);cx++){
    const dx=x-Math.max(cx,Math.min(cx+1,x)),dy=y-Math.max(cy,Math.min(cy+1,y));
    if(dx*dx+dy*dy<r*r&&word(cx,cy)!==WIND_SHIFT_ORDER_ROAD_WORD)return false;
  }
  return true;
}
/** A read-only stored cut must already encode a true authored dry foot
 * before the physical file opens writable. Not live motion evidence. */
export function windShiftOrderAuthoredDryFoot(x:number,y:number,z=0,r=RADIUS_PLAYER):boolean{
  try{return dryCircle(x,y,z,r,originalWindShiftOrderLayout().at);}catch{return false;}
}
export function windShiftOrderDryFoot(w:WorldSim,x:number,y:number,z:number=0,r:number=RADIUS_PLAYER):boolean{
  try{return isOriginalWindShiftOrderWorld(w)&&w.grid.chunks.size===WIND_SHIFT_ORDER_PAGES&&
    dryCircle(x,y,z,r,(cx,cy)=>windShiftOrderNativeWord(w,cx,cy))&&
    w.physics.groundZAt(x,y)===0&&!w.physics.isBlockedAt(x,y,r);}
  catch{return false;}
}
export function windShiftOrderSiteAt(w:WorldSim,site:keyof typeof WIND_SHIFT_ORDER_LAYOUT,x:number,y:number):boolean{
  const d=WIND_SHIFT_ORDER_LAYOUT[site],[fx,fy]=d.foot,[ax,ay]=d.at;
  const q=windShiftOrderNativeWord(w,ax,ay);
  return q!==null&&unpackTile(q).obj===d.obj&&unpackTile(q).elev===Elevation.GROUND&&
    x>=fx+RADIUS_PLAYER&&x<=fx+1-RADIUS_PLAYER&&y>=fy+RADIUS_PLAYER&&y<=fy+1-RADIUS_PLAYER&&Math.hypot(x-ax-.5,y-ay-.5)<=2.45&&
    windShiftOrderDryFoot(w,x,y)&&!losBlocked(x,y,ax+.5,ay+.5,(i,j)=>(i!==ax||j!==ay)&&
      (!windShiftOrderLogicalCell(i,j)||windShiftOrderNativeWord(w,i,j)!==WIND_SHIFT_ORDER_ROAD_WORD));
}
export function windShiftOrderBodyCurrent(w:WorldSim,owner:string,body:NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>){
  const b=w.physics.bodies.get(owner),p=w.playerPosition(owner),v=w.vitalsOf(owner);
  return b===body&&b.id===owner&&p?.x===b.x&&p.y===b.y&&p.z===b.z&&b.radius===RADIUS_PLAYER&&b.z===0&&b.vz===0&&
    b.state===BodyState.NORMAL&&w.bodyStateOf(owner)===BodyState.NORMAL&&!b.carrying&&!b.carriedBy&&!w.isPlayerAfk(owner)&&
    !!v&&!v.downed&&v.hp>0&&windShiftOrderDryFoot(w,b.x,b.y,b.z,b.radius);
}

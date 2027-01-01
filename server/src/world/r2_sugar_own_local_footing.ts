import {canEnter} from '../../../shared/world/passable.ts';
import { BaseFluid, Elevation, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER, type DynamicBody } from '../../../shared/types/physics.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { FluidField } from './fluid.ts';
import { WorldGrid } from './grid.ts';
import { lineOfSight } from './vision.ts';
import { SUGAR_HEIGHT,SUGAR_ROOF,SUGAR_SIDE,SUGAR_LOW_SOURCE,SUGAR_NORTH_SOURCE,SUGAR_SITES,type SugarSite,type SugarCell } from './r2_sugar_own_local_layout.ts';

export type SugarFoot=Readonly<{x:number;y:number}>;
const EPS=1e-9, R=RADIUS_PLAYER;
function actual(w:WorldSim){
  return Object.getPrototypeOf(w)===WorldSim.prototype&&Object.getPrototypeOf(w.grid)===WorldGrid.prototype
    &&Object.getPrototypeOf(w.fluid)===FluidField.prototype&&Object.getPrototypeOf(w.physics)===PhysicsWorld.prototype;
}
const point=(p:SugarFoot)=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=R&&p.y>=R&&p.x<SUGAR_SIDE-R&&p.y<SUGAR_HEIGHT-R;
const finiteCell=(x:number,y:number)=>x>=0&&y>=0&&x<SUGAR_SIDE&&y<SUGAR_HEIGHT;
const sq=(n:number)=>n*n;
const clamp=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(x,hi));
function pointRect2(p:SugarFoot,x:number,y:number){
  return sq(p.x-clamp(p.x,x,x+1))+sq(p.y-clamp(p.y,y,y+1));
}
function cornerSegment2(x:number,y:number,a:SugarFoot,b:SugarFoot){
  const dx=b.x-a.x,dy=b.y-a.y,u=dx*dx+dy*dy;
  const t=u===0?0:clamp(((x-a.x)*dx+(y-a.y)*dy)/u,0,1);
  return sq(x-a.x-t*dx)+sq(y-a.y-t*dy);
}
function hits(a:SugarFoot,b:SugarFoot,x:number,y:number){
  let lo=0,hi=1;
  for(const [p,q,k] of [[a.x,b.x,x],[a.y,b.y,y]] as const){
    if(p===q){if(p<k||p>k+1){lo=1;hi=0;break;}continue;}
    const u=(k-p)/(q-p),v=(k+1-p)/(q-p);
    lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
  }
  return lo<=hi||Math.min(pointRect2(a,x,y),pointRect2(b,x,y),cornerSegment2(x,y,a,b),cornerSegment2(x+1,y,a,b),
    cornerSegment2(x,y+1,a,b),cornerSegment2(x+1,y+1,a,b))<R*R;
}
export function observeSugarOwnFoot(w:WorldSim,x:number,y:number){
  if(!actual(w)||!finiteCell(x,y)||!Number.isInteger(x)||!Number.isInteger(y))return null;
  const t=unpackTile(WorldGrid.prototype.cellAt.call(w.grid,x,y));
  const wet=FluidField.prototype.amountAt.call(w.fluid,x,y),roof=WorldGrid.prototype.roofAt.call(w.grid,x,y);
  if(!Number.isInteger(wet)||wet<0||roof!==0&&roof!==SUGAR_ROOF)return null;
  return Object.freeze({t,wet,roof});
}
export function sweepSugarOwnFeet(w:WorldSim,a:SugarFoot,b:SugarFoot){
  if(!actual(w)||!point(a)||!point(b)||Math.hypot(a.x-b.x,a.y-b.y)>4.5/32+EPS)return null;
  let wet=false,shade=true,seen=false;
  for(let y=Math.floor(Math.min(a.y,b.y)-R);y<=Math.floor(Math.max(a.y,b.y)+R);y++)
    for(let x=Math.floor(Math.min(a.x,b.x)-R);x<=Math.floor(Math.max(a.x,b.x)+R);x++){
      if(!hits(a,b,x,y))continue;
      const t=observeSugarOwnFoot(w,x,y);
      if(!t||t.t.elev!==Elevation.GROUND||t.t.floor!==2||t.t.base!==BaseFluid.GOLD_SAND&&t.t.base!==BaseFluid.SHALLOW_WATER)return null;
      if(!canEnter(null,t.t,0))return null;
      wet||=t.wet>0;shade&&=t.roof===SUGAR_ROOF;seen=true;
    }
  return seen?Object.freeze({wet,shade}):null;
}
export function readSugarOwnPlayerFoot(w:WorldSim,ownerId:string,body:DynamicBody|undefined){
  if(!body||!actual(w)||w.playerCount!==1||w.physics.bodies.get(ownerId)!==body||body.id!==ownerId||body.z!==0||body.vz!==0
    ||body.radius!==R||body.state!==BodyState.NORMAL||body.carriedBy!==null||body.carrying!==null)return null;
  const p=WorldSim.prototype.playerPosition.call(w,ownerId),v=WorldSim.prototype.vitalsOf.call(w,ownerId);
  if(!p||p.x!==body.x||p.y!==body.y||p.z!==0||!v||v.downed||v.hp<=0||!point(p)||
    PhysicsWorld.prototype.groundZAt.call(w.physics,p.x,p.y)!==0)return null;
  return Object.freeze({x:p.x,y:p.y});
}
export function sugarFootNear(foot:SugarFoot,[x,y]:SugarCell){return point(foot)&&Math.abs(foot.x-x)<=.49&&Math.abs(foot.y-y)<=.49;}
export function ownsSugarOwnSite(w:WorldSim,foot:SugarFoot,site:SugarSite){
  const s=sweepSugarOwnFeet(w,foot,foot);if(!s||s.wet||!sugarFootNear(foot,site.foot))return false;
  const [x,y]=site.cell,t=observeSugarOwnFoot(w,x,y);
  if(!t||t.t.obj!==site.obj||t.t.floor!==2||Math.hypot(x+.5-foot.x,y+.5-foot.y)>2.1)return false;
  return lineOfSight(foot.x,foot.y,x+.5,y+.5,(xx,yy)=>(xx!==x||yy!==y)&&
    (!finiteCell(xx,yy)||!canEnter(null,WorldGrid.prototype.fieldsAt.call(w.grid,xx,yy),0)));
}
export function readSugarOwnGauge(w:WorldSim,foot:SugarFoot,name:'low'|'north'){
  const source=name==='low'?SUGAR_LOW_SOURCE:SUGAR_NORTH_SOURCE,[x,y]=source.cell;
  if(!ownsSugarOwnSite(w,foot,SUGAR_SITES[name]))return null;
  const live=observeSugarOwnFoot(w,x,y);
  return live&&live.wet===source.amount&&live.t.base===source.base&&live.t.elev===source.elev?
    Object.freeze({id:source.id,cell:source.cell,amount:source.amount as 180|260}):null;
}

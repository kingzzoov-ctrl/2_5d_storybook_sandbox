import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readNineSupplyRoot,type NineSupplyRoot} from '../db/r2_nine_supply_view.ts';
import {readNineNativeTransactionActive} from '../db/r2_nine_region_file.ts';
import {SUGAR_FRESH_UNITS,type SugarCondition} from '../quests/r2_original_sugar_own_local.ts';
import {dcosKeys,dcosFrame,type DcosSugar,type DcosShelf} from '../quests/r2_dcos_supply_business.ts';
import {SUGAR_ROUTES,SUGAR_ROOF,type SugarCell} from '../world/r2_sugar_own_local_layout.ts';
import {observeSugarOwnFoot,readSugarOwnPlayerFoot,sweepSugarOwnFeet,type SugarFoot} from '../world/r2_sugar_own_local_footing.ts';
import type {WorldSim} from './world_sim.ts';
type Path=Readonly<{route:DcosShelf;stage:'out'|'delivery';index:number;spoiled:boolean}>;
type Image=Readonly<{frame:number;lot:string|null;condition:SugarCondition|null;path:Path|null}>;
const hot=new WeakMap<WorldSim,Image>();
export const dcosBlankExposure=(frame:number):Image=>Object.freeze({frame,lot:null,condition:null,path:null});
const distance=(p:SugarFoot,q:SugarCell)=>Math.hypot(p.x-q[0],p.y-q[1]);
function distanceToSegment(p:SugarFoot,[x,y]:SugarCell,[xx,yy]:SugarCell){
  const dx=xx-x,dy=yy-y,t=(dx*(p.x-x)+dy*(p.y-y))/(dx*dx+dy*dy);
  return distance(p,[x+dx*Math.min(1,Math.max(0,t)),y+dy*Math.min(1,Math.max(0,t))]);
}
function pathAfter(v:Path,p:SugarFoot):Path{
  if(v.spoiled)return v;
  const points=SUGAR_ROUTES[v.route][v.stage],start=points[v.index]!,j=v.index+1,end=points[j];
  if(!end)return distance(p,start)<=1.45?v:Object.freeze({...v,spoiled:true});
  // The next authored orthogonal leg cannot be credited by appearing at
  // its far fork. Every intervening real selected frame remains in-corridor.
  if(distance(p,end)<=.65)return Object.freeze({...v,index:j});
  if(distanceToSegment(p,start,end)<=1.3)return v;
  return Object.freeze({...v,spoiled:true});
}

export function parseDcosExposure(raw:unknown,s:DcosSugar,frame:number):Image|null{
  try{
    if(typeof raw!=='string'||raw.length>768||!dcosFrame(frame))return null;
    const x:unknown=JSON.parse(raw);
    if(!dcosKeys(x,['frame','lot','condition','path'])||x.frame!==frame||x.lot!==(s.baked?s.batch:null))return null;
    const c=x.condition;
    if(s.condition===null?c!==null:!dcosKeys(c,['frame','spent','wet'])||
        c.frame!==frame||!dcosFrame(c.spent)||c.spent>SUGAR_FRESH_UNITS||typeof c.wet!=='boolean')return null;
    const condition=c===null?null:c as SugarCondition;
    if(condition&&s.condition){
      const delta=frame-s.condition.frame, a=s.condition;
      if(delta<0||a.wet&&!condition.wet||s.held!=='carrier'&&condition.wet!==a.wet||
         delta===0&&condition.wet!==a.wet)return null;
      const lo=s.held==='receiving'?a.spent:Math.min(SUGAR_FRESH_UNITS,a.spent+delta*(s.held==='south'?4:1));
      const hi=s.held==='receiving'?a.spent:Math.min(SUGAR_FRESH_UNITS,a.spent+delta*(s.held==='north'?1:4));
      if(condition.spent<lo||condition.spent>hi)return null;
    }
    const p=x.path;
    if(s.quarantined&&s.held!=='north'&&s.held!=='south')return null;
    if(s.route===null||s.received||s.quarantined){if(p!==null)return null;}
    else if(!dcosKeys(p,['route','stage','index','spoiled'])||p.route!==s.route||
      p.stage!==(s.signed?'delivery':'out')||!dcosFrame(p.index)||p.index>=SUGAR_ROUTES[s.route][s.signed?'delivery':'out'].length||
      typeof p.spoiled!=='boolean'||s.park&&!s.signed&&(p.spoiled||p.index!==SUGAR_ROUTES[s.route].out.length-1))return null;
    return JSON.stringify({frame,lot:x.lot,condition,path:p})===raw?Object.freeze({frame,lot:x.lot as string|null,
      condition:condition&&Object.freeze({...condition}),path:p===null?null:Object.freeze({...p as Path})}):null;
  }catch{return null;}
}
export function mountDcosExposure(w:WorldSim,frame:number,s:DcosSugar,raw:string){
  const v=parseDcosExposure(raw,s,frame);
  if(!v||hot.has(w))return false;
  hot.set(w,v);return true;
}
export function readDcosActualExposure(w:WorldSim,s:DcosSugar,frame:number){
  const p=hot.get(w);
  if(!p||!parseDcosExposure(JSON.stringify(p),s,frame))return null;
  const path=p.path;
  return Object.freeze({raw:JSON.stringify(p),condition:p.condition,
    out:!!path&&!path.spoiled&&path.stage==='out'&&path.index===SUGAR_ROUTES[path.route].out.length-1,
    delivery:!!path&&!path.spoiled&&path.stage==='delivery'&&path.index===SUGAR_ROUTES[path.route].delivery.length-1});
}
export function planDcosExposure(w:WorldSim,before:DcosSugar,next:DcosSugar,op:string,frame:number){
  const v=hot.get(w);
  if(!v||!readDcosActualExposure(w,before,frame))return null;
  let path=v.path;
  if(op==='choose-north'||op==='choose-south'||op==='sign-dry'){
    if(!next.route)return null;
    path=Object.freeze({route:next.route,stage:op==='sign-dry'?'delivery':'out',index:0,spoiled:false});
  }else if(op==='receive'||next.quarantined)path=null;
  const n=Object.freeze({frame,lot:next.baked?next.batch:null,condition:next.condition,path});
  return parseDcosExposure(JSON.stringify(n),next,frame)?()=>{
    if(hot.get(w)!==v)return false;
    hot.set(w,n);return true;
  }:null;
}
export function advanceDcosSugarExposure(root:NineSupplyRoot,raw:SqlConnection,w:WorldSim,advance:()=>boolean){
  const r=readNineSupplyRoot(root,raw,'active'),old=hot.get(w),state=r?.business.sugar;
  if(!r||!r.body||!old||!state||r.world!==w||r.region!=='sugar'||r.operation!=='move'||!r.current()||
     !readDcosActualExposure(w,state,r.frame)||r.frame===0xffffffff)return false;
  const body=r.body,room=r.room,parts=[w.grid,w.fluid,w.physics] as const,p=readSugarOwnPlayerFoot(w,r.ownerId,body);
  const active=()=>r.moveLease()&&readNineNativeTransactionActive(raw)===true&&r.rooms.sugar.room===room&&
    r.rooms.sugar.world===w&&r.rooms.sugar.terrainEpochRef===r.terrainEpochRef&&room.worldSaveHost===w&&
    w.grid===parts[0]&&w.fluid===parts[1]&&w.physics===parts[2]&&w.physics.bodies.get(r.ownerId)===body;
  if(!p||!active()||!advance())return false;
  // One real staged native MOVE has advanced the selected body. The old
  // frame-bound pin intentionally expired; its active move lease survives
  // until File captures/commits (or holds the uncertain hot frame).
  const q=readSugarOwnPlayerFoot(w,r.ownerId,body);
  if(!active()||w.frame!==r.frame+1||room.state.meta.tick!==w.frame||!q||hot.get(w)!==old)return false;
  const sweep=sweepSugarOwnFeet(w,p,q);
  if(!sweep)return false;
  let condition=old.condition,path=old.path;
  if(condition){
    let rate=0,wet=condition.wet;
    if(state.held==='carrier'){
      rate=sweep.shade?1:4;wet||=sweep.wet;
      if(path&&(!state.park||state.signed))path=pathAfter(path,q);
    }else if(state.held==='north'||state.held==='south'){
      const site=SUGAR_ROUTES[state.held].site, actual=observeSugarOwnFoot(w,...site.cell);
      if(!actual||actual.t.obj!==513||actual.wet!==0||actual.roof!==(state.held==='north'?SUGAR_ROOF:0))return false;
      rate=state.held==='north'?1:4;
    }else if(state.held!=='receiving')return false;
    condition=Object.freeze({frame:w.frame,spent:Math.min(SUGAR_FRESH_UNITS,condition.spent+rate),wet});
  }
  const next=Object.freeze({frame:w.frame,lot:old.lot,condition,path});
  if(!parseDcosExposure(JSON.stringify(next),state,w.frame))return false;
  if(!active())return false;
  hot.set(w,next);return active();
}

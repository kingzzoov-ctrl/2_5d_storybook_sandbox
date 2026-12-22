/** Personal preconditions of read-the-terraces. Neither observation claims
 * a mill reading, alters water, grants grain or completes a chapter. */
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { ORCHARD_FIELDS, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_ROADS, ORCHARD_SITES,
  type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState, type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';

type Point='dry'|'flood';
export type OrchardObservationHost<S>={
  db:SqlConnection;world:WorldSim;installation:string;room:string;
  current(s:S):TrustedDawnCreekSeat|null;
  clearFoot(actor:string,foot:OrchardCell):boolean;
};
const table='r2_orchard_terrace_reading_v1';
const sites={
  dry:{foot:ORCHARD_NODES.drying,sign:ORCHARD_SITES.drySign.at,sample:ORCHARD_NODES.drying},
  flood:{foot:ORCHARD_NODES.floodedEdge,sign:ORCHARD_SITES.wetSign.at,sample:[22,18] as const},
};
const millSites=[
  {side:'west',foot:ORCHARD_NODES.west,mill:ORCHARD_SITES.westMill.at,mark:ORCHARD_SITES.westScale.at,
    home:[...ORCHARD_ROADS.west.slice().reverse(),ORCHARD_NODES.gate]},
  {side:'east',foot:ORCHARD_NODES.east,mill:ORCHARD_SITES.eastMill.at,mark:ORCHARD_SITES.eastScale.at,
    home:[...ORCHARD_ROADS.east.slice().reverse(),...ORCHARD_ROADS.highOutbound.slice(0,3).reverse()]},
] as const;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const valid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);

export function bindOrchardTerraces<S>(host:OrchardObservationHost<S>){
  const {db,world:w,installation,room}=host;
  const {grid,fluid,physics}=w;
  const mills=millSites.map(installMillFooting);
  const idle=()=>dawnCreekTransactionState(db)==='idle';
  const active=()=>dawnCreekTransactionState(db)==='active';
  let busy=false;
  function install(){
    if(!active())throw Error('No terrace installation transaction');
    db.exec(`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY,installation TEXT NOT NULL,room TEXT NOT NULL,map TEXT NOT NULL,fields TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),request TEXT NOT NULL,
      point TEXT NOT NULL CHECK(point IN ('dry','flood')),frame INTEGER NOT NULL CHECK(frame>=0),
      fx INTEGER NOT NULL,fy INTEGER NOT NULL,sx INTEGER NOT NULL,sy INTEGER NOT NULL,
      amount INTEGER NOT NULL CHECK((point='dry' AND amount=0) OR (point='flood' AND amount BETWEEN 1 AND 1000)),
      UNIQUE(installation,actor,request)
    ) STRICT;
    CREATE INDEX r2_orchard_terrace_by_visit_v1 ON ${table}(installation,actor,visit,point,seq)`);
  }
  function unchanged(s:S,a:TrustedDawnCreekSeat){
    const b=host.current(s);
    return b?.actorId===a.actorId&&b.visit===a.visit&&a.region==='orchard-valley'&&b.region===a.region;
  }
  function tile([x,y]:OrchardCell,obj:number){
    const grid=w.grid.fieldsAt(x,y),i=w.fluid.index(x,y);
    return grid.elev===Elevation.GROUND&&grid.base===BaseFluid.GRASS&&grid.obj===obj&&
      w.grid.floorIdAt(x,y)===302&&!w.grid.isSolidAt(x,y)&&w.fluid.solid[i]===0&&
      w.fluid.elev[i]===grid.elev&&w.fluid.base[i]===grid.base&&w.fluid.amountAt(x,y)===0;
  }
  function sample(point:Point){
    const {foot,sign,sample:[x,y]}=sites[point];
    if(!tile(foot,0)||!tile(sign,516))return null;
    if(point==='dry')return w.fluid.amountAt(x,y);
    // The reader stays on the last dry approach. The adjacent deep row
    // must actually contain water, not just a painted water texture.
    const c=w.grid.fieldsAt(x,y),f=w.fluid,i=f.index(x,y),amount=f.amountAt(x,y);
    return tile([21,18],0)&&c.elev===Elevation.DEEP&&c.base===BaseFluid.SHALLOW_WATER&&
      c.obj===0&&c.floor===0&&f.elev[i]===c.elev&&f.solid[i]===0&&f.kindAt(x,y)==='WATER'&&
      Number.isInteger(amount)&&amount>0&&amount<=1000?amount:null;
  }
  // Install-time watch in the original native room. Never re-pin after a
  // same-id replacement, another chunk, or a new native Grid/FluidField.
  function watch(at:OrchardCell,obj:number):()=>boolean{
    const [x,y]=at,cx=Math.floor(x/CHUNK_W),cy=Math.floor(y/CHUNK_W);
    try{
      const chunk=grid.getChunk(cx,cy);
      if(chunk&&tile(at,obj)){
        const stillOriginal=chunk.watchObject(x-cx*CHUNK_W,y-cy*CHUNK_W,obj);
        return ()=>grid.getChunk(cx,cy)===chunk&&stillOriginal();
      }
    }catch{/* An unreadable original is not a replacement. */}
    return ()=>false;
  }
  function installMillFooting(site:(typeof millSites)[number]){
    try{
      // The optional wetted race revision is not this frozen dry apron.
      if(dryShoulder(site.mill))return {site,knownMill:watch(site.mill,509),knownMark:watch(site.mark,516)};
    }catch{/* Do not change the original terrace installation on a bad fixture. */}
    return null;
  }
  function dryCenterline(points:readonly OrchardCell[]){
    let [x,y]=points[0]!;
    if(!tile([x,y],0))return false;
    for(const [tx,ty] of points.slice(1)){
      if(x!==tx&&y!==ty)return false;
      while(x!==tx||y!==ty){
        x+=Math.sign(tx-x);y+=Math.sign(ty-y);
        if(!tile([x,y],0))return false;
      }
    }
    return x===ORCHARD_NODES.gate[0]&&y===ORCHARD_NODES.gate[1];
  }
  function dryShoulder([x,y]:OrchardCell) {
    const rock=grid.fieldsAt(x,y-2),i=fluid.index(x,y-2);
    if(rock.elev!==Elevation.GROUND||rock.base!==BaseFluid.ROCK||rock.floor!==0||rock.obj!==351||
       !grid.isSolidAt(x,y-2)||fluid.elev[i]!==rock.elev||fluid.base[i]!==rock.base||
       fluid.solid[i]!==1||fluid.amountAt(x,y-2)!==0)return false;
    return tile([x-1,y],0)&&tile([x+1,y],0)&&tile([x,y-1],0)&&tile([x,y+1],0);
  }
  // Optional own-frame observation, not a load measurement, proof or door.
  function readMillFooting(actor:string,dryAmount:number,floodAmount:number){
    try{
      if(w.roomId!==room||w.grid!==grid||w.fluid!==fluid||w.physics!==physics)return null;
      const b=physics.bodies.get(actor),v=w.vitalsOf(actor);
      if(!b||!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||!Number.isFinite(b.x)||!Number.isFinite(b.y)||
         !Number.isFinite(b.radius)||b.radius<=0||b.z!==0||b.vz!==0||b.carriedBy!==null)return null;
      const at=mills.find(m=>m&&Math.floor(b.x)===m.site.foot[0]&&Math.floor(b.y)===m.site.foot[1]);
      if(!at)return null;
      const {site:{side,foot,mill,mark,home},knownMill,knownMark}=at;
      // The actual own circle must lie inside this one confirmed dry ground cell.
      if(Math.max(Math.abs(b.x-foot[0]-.5),Math.abs(b.y-foot[1]-.5))+b.radius>.5||
         !tile(foot,0)||!knownMill()||!knownMark()||!tile(mill,509)||!tile(mark,516)||
         sample('dry')!==dryAmount||sample('flood')!==floodAmount)return null;
      const frame=w.frame;
      if(!dryShoulder(mill)||!Number.isSafeInteger(frame)||frame<0)return null;
      return Object.freeze({status:'original-footing-only' as const,side,frame,intake:'original-dry-shoulder' as const,
        retreat:dryCenterline(home)?'original-dry-centerline' as const:'unknown' as const,
        drive:'unknown' as const,load:'unknown' as const});
    }catch{return null;}
  }
  function present(actor:string,point:Point){
    const physics=w.physics,body=physics.bodies.get(actor),v=w.vitalsOf(actor),foot=sites[point].foot;
    if(!body||body.id!==actor||body.radius!==RADIUS_PLAYER||body.z!==0||
       Math.floor(body.x)!==foot[0]||Math.floor(body.y)!==foot[1]||
       !v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||!tile(foot,0)||
       physics.isBlockedAt(body.x,body.y,body.radius))return false;
    // Observing does not move the actor. Check their current circle, not a
    // prospective landing circle at the center of this same foot tile.
    for(const b of physics.bodies.values()){
      if(b===body)continue;
      if(!Number.isFinite(b.x)||!Number.isFinite(b.y)||!Number.isFinite(b.z)||
         !Number.isFinite(b.radius)||b.radius<=0)return false;
      if(Math.floor(b.x)===foot[0]&&Math.floor(b.y)===foot[1])return false;
      if(Math.abs(b.z-body.z)<=Math.max(body.radius,b.radius)&&
         Math.hypot(b.x-body.x,b.y-body.y)<body.radius+b.radius)return false;
    }
    return true;
  }
  function reading(a:TrustedDawnCreekSeat,point:Point,request?:string,inspectEarlierVisit=false){
    const row=db.get(`SELECT * FROM ${table} WHERE installation=? AND actor=? AND `+
      (request===undefined?'visit=? AND point=? ORDER BY seq DESC LIMIT 1':'request=?'),
      request===undefined?[installation,a.actorId,a.visit,point]:[installation,a.actorId,request]);
    if(!row)return null;
    const {foot:[fx,fy],sample:[sx,sy]}=sites[point];
    const visit=row.visit;
    if(row.room!==room||row.map!==ORCHARD_MAP||row.fields!==ORCHARD_FIELDS||
       typeof visit!=='number'||!Number.isSafeInteger(visit)||visit<2||
       (visit!==a.visit&&(!inspectEarlierVisit||request===undefined||visit>=a.visit))||
       row.point!==point||!valid(row.request)||(request!==undefined&&row.request!==request)||
       row.fx!==fx||row.fy!==fy||row.sx!==sx||row.sy!==sy||
       typeof row.frame!=='number'||!Number.isSafeInteger(row.frame)||row.frame<0||row.frame>w.frame||
       typeof row.amount!=='number'||!Number.isInteger(row.amount)||
       (point==='dry'?row.amount!==0:row.amount<1||row.amount>1000))throw Error('Stale terrace request');
    return Object.freeze({point,visit,request:row.request,frame:row.frame,amount:row.amount});
  }
  function read(s:S){
    if(busy||!idle())return deny('terrace-unavailable');
    busy=true;
    try{
      const a=host.current(s);
      if(!a)return deny('no-current-orchard-visit');
      const dry=reading(a,'dry'),flood=reading(a,'flood');
      const compared=!!dry&&!!flood&&dry.amount===sample('dry')&&flood.amount===sample('flood');
      if(!unchanged(s,a)||!idle())return deny('terrace-unavailable');
      const millFooting=compared&&dry&&flood?readMillFooting(a.actorId,dry.amount,flood.amount):null;
      return Object.freeze({status:'own-terrace-readings' as const,visit:a.visit,dry,flood,compared,
        ...(millFooting?{millFooting}:{}),
        next:!dry||dry.amount!==sample('dry')?'dry':!compared?'flood':'mill-inspection-required'});
    }catch{return deny('terrace-unavailable');}finally{busy=false;}
  }
  function observe(s:S,request:unknown,point:Point){
    if(busy||!idle()||!valid(request))return deny('bad-terrace-request');
    busy=true;
    try{
      const a=host.current(s);
      if(!a||!idle())return deny('no-current-orchard-visit');
      const receipt=db.transaction(()=>{
        if(!active()||!unchanged(s,a))throw Error('Lost orchard seat');
        const prior=reading(a,point,request,true);
        if(prior)return prior;
        if(!present(a.actorId,point))return null;
        const amount=sample(point),frame=w.frame;
        if(amount===null)return null;
        const latest=reading(a,point);
        if(latest?.amount===amount)return null;
        const {foot,sample:cell}=sites[point];
        const write=db.run(`INSERT INTO ${table}
          (installation,room,map,fields,actor,visit,request,point,frame,fx,fy,sx,sy,amount)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [installation,room,ORCHARD_MAP,ORCHARD_FIELDS,a.actorId,a.visit,request,point,frame,...foot,...cell,amount]);
        const saved=reading(a,point,request);
        if(write.changes!==1||saved?.frame!==frame||saved.amount!==amount||!unchanged(s,a)||!active()||
           !present(a.actorId,point)||sample(point)!==amount||w.frame!==frame)throw Error('Terrace changed');
        return saved;
      });
      if(!receipt)return deny('need-new-reading-at-original-sign');
      if(!idle()||!unchanged(s,a))return deny('terrace-unconfirmed');
      if(receipt.visit!==a.visit)return idle()?deny('terrace-request-from-another-visit'):deny('terrace-unconfirmed');
      const saved=reading(a,point,request);
      if(!saved||saved.frame!==receipt.frame||saved.amount!==receipt.amount||!idle()||!unchanged(s,a))
        return deny('terrace-unconfirmed');
      return Object.freeze({status:'own-terrace-receipt' as const,...saved});
    }catch{return deny('terrace-unconfirmed');}finally{busy=false;}
  }
  return {install,actions:Object.freeze({read,
    dry:(s:S,id:string)=>observe(s,id,'dry'),flood:(s:S,id:string)=>observe(s,id,'flood')})};
}

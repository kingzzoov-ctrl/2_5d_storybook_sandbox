/** Personal preconditions of read-the-terraces. Neither observation claims
 * a mill reading, alters water, grants grain or completes a chapter. */
import { pinOrchardFoot } from './r2_orchard_foot.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { OrchardChapterRoot } from '../quests/r2_orchard_first_chapter.ts';
import { ORCHARD_FIELDS, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_SITES,
  type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState, type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';

type Point='dry'|'flood';
export type OrchardObservationHost<S>={
  db:SqlConnection;world:WorldSim;installation:string;room:string;
  current(s:S):TrustedDawnCreekSeat|null;
  clearFoot(actor:string,foot:OrchardCell):boolean;
  ownChapterRead?(s:S,root:OrchardChapterRoot,step:2|3|4,a?:Readonly<{actorId:string;visit:number}>):boolean;
  pinLateGateSurvey?(s:S,a:TrustedDawnCreekSeat):Readonly<{actorId:string;visit:number;gateFrame:number;
    still(p:'idle'|'active'):boolean}>|null;
};
const table='r2_orchard_terrace_reading_v1';
const sites={
  dry:{foot:ORCHARD_NODES.drying,sign:ORCHARD_SITES.drySign.at,sample:ORCHARD_NODES.drying},
  flood:{foot:ORCHARD_NODES.floodedEdge,sign:ORCHARD_SITES.wetSign.at,sample:[22,18] as const},
};
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const valid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);

export function bindOrchardTerraces<S>(host:OrchardObservationHost<S>){
  const {db,world:w,installation,room}=host;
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
  function present(actor:string,point:Point){
    const physics=w.physics,body=physics.bodies.get(actor),v=w.vitalsOf(actor),foot=sites[point].foot;
    const grounded=pinOrchardFoot(w,actor,foot);
    if(!grounded||!body||body.id!==actor||body.radius!==RADIUS_PLAYER||body.z!==0||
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
    return grounded();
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
      return Object.freeze({status:'own-terrace-readings' as const,visit:a.visit,dry,flood,compared,
        next:!dry||dry.amount!==sample('dry')?'dry':!compared?'flood':'mill-inspection-required'});
    }catch{return deny('terrace-unavailable');}finally{busy=false;}
  }
  /** Strictly the active #845 author's still-unfiled survey after their own
   * committed G. Each sign's latest same-visit origin must really predate G.
   * Keep the same native foot and same water in the old reading transaction. */
  function pinLateGateReread(s:S,a:TrustedDawnCreekSeat,point:Point) {
    if(!host.pinLateGateSurvey)return null; // Other editions retain the old rule.
    if(!present(a.actorId,point))return null;
    const amount=sample(point),previous=amount===null?null:reading(a,point);
    if(!previous||previous.amount!==amount)return null;
    const g=host.pinLateGateSurvey(s,a);
    if(!g||g.actorId!==a.actorId||g.visit!==a.visit||previous.frame>=g.gateFrame)return null;
    const {grid,fluid,physics,frame}=w,body=physics.bodies.get(a.actorId);
    if(!body||frame<g.gateFrame)return null;
    const {x,y,z,radius}=body;
    const still=(phase:'idle'|'active')=>g.still(phase)&&w.frame===frame&&w.grid===grid&&w.fluid===fluid&&
      w.physics===physics&&physics.bodies.get(a.actorId)===body&&body.x===x&&body.y===y&&body.z===z&&body.radius===radius&&
      present(a.actorId,point)&&sample(point)===previous.amount&&dawnCreekTransactionState(db)===phase;
    return still('idle')?Object.freeze({frame,previous,still}):null;
  }
  function observe(s:S,request:unknown,point:Point){
    if(busy||!idle()||!valid(request))return deny('bad-terrace-request');
    busy=true;
    try{
      const a=host.current(s);
      if(!a||!idle())return deny('no-current-orchard-visit');
      const reread=host.pinLateGateSurvey&&reading(a,point,request,true)===null?pinLateGateReread(s,a,point):null;
      const result=db.transaction(()=>{
        if(!active()||!unchanged(s,a))throw Error('Lost orchard seat');
        const prior=reading(a,point,request,true);
        // The old request still reads its own old ticket; it cannot retime it.
        if(prior)return {receipt:prior,refreshed:false};
        if(!present(a.actorId,point))return null;
        const amount=sample(point),frame=w.frame;
        if(amount===null)return null;
        const latest=reading(a,point),refreshed=latest!==null&&latest.amount===amount;
        if(refreshed){
          if(!reread||!latest||reread.previous.request!==latest.request||reread.previous.frame!==latest.frame||
             reread.previous.amount!==latest.amount||reread.frame!==frame||!reread.still('active'))return null;
          const exact=reading(a,point);
          if(!exact||exact.request!==latest.request||exact.frame!==latest.frame||exact.amount!==latest.amount)return null;
        }
        const {foot,sample:cell}=sites[point];
        const write=db.run(`INSERT INTO ${table}
          (installation,room,map,fields,actor,visit,request,point,frame,fx,fy,sx,sy,amount)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [installation,room,ORCHARD_MAP,ORCHARD_FIELDS,a.actorId,a.visit,request,point,frame,...foot,...cell,amount]);
        const saved=reading(a,point,request);
        if(write.changes!==1||saved?.frame!==frame||saved.amount!==amount||!unchanged(s,a)||!active()||
           !present(a.actorId,point)||sample(point)!==amount||w.frame!==frame||
           (refreshed&&(reread?.still('active')!==true||reading(a,point)?.request!==request)))throw Error('Terrace changed');
        return {receipt:saved,refreshed};
      });
      if(!result)return deny('need-new-reading-at-original-sign');
      const {receipt,refreshed}=result;
      if(!idle()||!unchanged(s,a))return deny('terrace-unconfirmed');
      if(receipt.visit!==a.visit)return idle()?deny('terrace-request-from-another-visit'):deny('terrace-unconfirmed');
      const saved=reading(a,point,request);
      if(!saved||saved.frame!==receipt.frame||saved.amount!==receipt.amount||!idle()||!unchanged(s,a)||
         (refreshed&&(reread?.still('idle')!==true||reading(a,point)?.request!==request)))return deny('terrace-unconfirmed');
      return Object.freeze({status:'own-terrace-receipt' as const,...saved});
    }catch{return deny('terrace-unconfirmed');}finally{busy=false;}
  }
  function readForChapter(s:S,root:OrchardChapterRoot){
    if(busy||!active()||host.ownChapterRead?.(s,root,2)!==true)return null;
    const a=host.current(s);
    if(!a||host.ownChapterRead?.(s,root,2,a)!==true)return null;
    const dry=reading(a,'dry'),flood=reading(a,'flood'),frame=w.frame;
    return dry&&flood&&dry.request!==flood.request&&dry.amount===sample('dry')&&flood.amount===sample('flood')&&
      unchanged(s,a)&&active()&&w.frame===frame&&host.ownChapterRead?.(s,root,2,a)===true?
      Object.freeze({actorId:a.actorId,visit:a.visit,dry,flood}):null;
  }
  return {install,readForChapter,actions:Object.freeze({read,
    dry:(s:S,id:string)=>observe(s,id,'dry'),flood:(s:S,id:string)=>observe(s,id,'flood')})};
}

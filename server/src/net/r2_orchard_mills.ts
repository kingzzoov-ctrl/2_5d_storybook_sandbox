/** The two wheels share a daily brake test, not grain or stored power. */
import { pinOrchardFoot } from './r2_orchard_foot.ts';
import { brakeLoad, mountOrchardRaces, type OrchardWheel } from '../sim/r2_orchard_mill_race.ts';
import { MILL_RACES, ORCHARD_MILL_RACES } from '../world/chapters/orchard_valley_scene.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { CAP } from '../world/fluid.ts';
import { dawnCreekTransactionState, type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';
import type { bindOrchardTerraces, OrchardObservationHost } from './r2_orchard_terraces.ts';
import type { OrchardShaftAuthority, OrchardShaftLoad, OrchardShaftWork } from '../sim/r2_orchard_loaded_shaft.ts';
import type { OrchardChapterRoot, OrchardChapterSurvey } from '../quests/r2_orchard_first_chapter.ts';

const table='r2_orchard_brake_trial_v1';
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
type ReadTerraces<S>=ReturnType<typeof bindOrchardTerraces<S>>['actions']['read'];

/** Only the future private original grain writer may provide this. It is
 * not a room option, a playable action, an approved recipe, or a display read. */
export interface OrchardOwnedMillWork<S> {
  readonly version:OrchardShaftAuthority['version'];
  activeLoad(root:object,side:OrchardWheel):Readonly<{session:S;load:OrchardShaftLoad}>|null;
  /** Only during confirmed publication. The original session identifies
   * the load, while the owner rechecks the current same-visit authority. */
  settledOriginalOperator?(root:object,session:S,load:OrchardShaftLoad):Readonly<{actorId:string;visit:number}>|null;
  ownedOutcome(root:object,load:OrchardShaftLoad,work:OrchardShaftWork):ReturnType<OrchardShaftAuthority['readOwnedOutcome']>;
}

export function bindOrchardMills<S>(host:OrchardObservationHost<S>,terraces:ReadTerraces<S>,hold:(value:boolean)=>void,
    workWriter?:OrchardOwnedMillWork<S>,terracesForChapter?:ReturnType<typeof bindOrchardTerraces<S>>['readForChapter']){
  const {db,world:w,installation,room}=host;
  const race=mountOrchardRaces(w,hold,workWriter===undefined?undefined:{
    version:workWriter.version,
    readLoadedRoot(root,side){
      if(!active())return null;
      const prepared=workWriter.activeLoad(root,side);
      if(!prepared)return null;
      const {session,load}=prepared,a=host.current(session),physics=w.physics,frame=w.frame;
      const body=a&&physics.bodies.get(a.actorId);
      if(!a||!body||load.side!==side||a.actorId!==load.actorId||a.visit!==load.visit)return null;
      const grounded=pinOrchardFoot(w,a.actorId,MILL_RACES[side].foot);
      if(!grounded)return null;
      const {x,y,z,radius}=body;
      const samePose=()=>w.frame===frame&&w.physics===physics&&physics.bodies.get(a.actorId)===body&&
        body.x===x&&body.y===y&&body.z===z&&body.radius===radius&&grounded();
      const operator=()=>{
        if(same(session,a))return true;
        const old=idle()?workWriter.settledOriginalOperator?.(root,session,load):null;
        return old?.actorId===a.actorId&&old.visit===a.visit;
      };
      const sameLiveOperator=()=>samePose()&&operator()&&at(a.actorId,side)&&operator()&&samePose();
      const sameActiveRoot=()=>{
        if(!active()||!sameLiveOperator())return false;
        const next=workWriter.activeLoad(root,side);
        return next!==null&&next.session===session&&next.load===load&&active()&&samePose();
      };
      return sameActiveRoot()?Object.freeze({load,sameActiveRoot,sameLiveOperator}):null;
    },
    readOwnedOutcome(root,load,work){
      if(!idle())return 'unknown';
      const found=workWriter.ownedOutcome(root,load,work);
      return idle()?found:'unknown';
    },
  });
  const day=()=>w.exportRoomSystemsSnapshot().dayIndex;
  const idle=()=>dawnCreekTransactionState(db)==='idle';
  const active=()=>dawnCreekTransactionState(db)==='active';
  let busy=false;
  function install(){
    if(!active())throw Error('No mill installation transaction');
    db.exec(`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY,installation TEXT NOT NULL,room TEXT NOT NULL,revision TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),request TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('west','east')),day INTEGER NOT NULL CHECK(day>=0),
      frame INTEGER NOT NULL CHECK(frame>=0),dry TEXT NOT NULL,flood TEXT NOT NULL,
      flow INTEGER NOT NULL CHECK(flow>0),head INTEGER NOT NULL CHECK(head=1),
      brake INTEGER NOT NULL CHECK(brake>0),teeth INTEGER NOT NULL CHECK(teeth>0 AND teeth*brake=flow*head),
      UNIQUE(installation,actor,request),UNIQUE(installation,actor,visit,day,side)
    ) STRICT`);
  }
  function same(s:S,a:TrustedDawnCreekSeat){
    const b=host.current(s);
    return a.region==='orchard-valley'&&b?.actorId===a.actorId&&b.visit===a.visit&&b.region===a.region;
  }
  function at(actor:string,side:OrchardWheel){
    const physics=w.physics,body=physics.bodies.get(actor),v=w.vitalsOf(actor),foot=MILL_RACES[side].foot;
    const grounded=pinOrchardFoot(w,actor,foot);
    if(!grounded||!body||body.id!==actor||body.radius!==RADIUS_PLAYER||body.z!==0||
       !Number.isFinite(body.x)||!Number.isFinite(body.y)||
       Math.floor(body.x)!==foot[0]||Math.floor(body.y)!==foot[1]||
       !v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||!host.clearFoot(actor,foot)||!race.original(side)||
       physics.isBlockedAt(body.x,body.y,body.radius))return false;
    // clearFoot checks the original tile's centre; a player may be at its edge.
    // A brake operation needs this body's actual circle clear as well.
    for(const other of physics.bodies.values()){
      if(other===body)continue;
      if(!Number.isFinite(other.x)||!Number.isFinite(other.y)||!Number.isFinite(other.z)||
         !Number.isFinite(other.radius)||other.radius<=0)return false;
      if(Math.abs(other.z-body.z)<=Math.max(other.radius,body.radius)&&
         Math.hypot(other.x-body.x,other.y-body.y)<other.radius+body.radius)return false;
    }
    return w.physics===physics&&physics.bodies.get(actor)===body&&grounded();
  }
  function receipt(a:TrustedDawnCreekSeat,side:OrchardWheel,today:number,request?:string){
    const row=db.get(`SELECT * FROM ${table} WHERE installation=? AND actor=? AND `+
      (request===undefined?'visit=? AND day=? AND side=?':'request=?'),
      request===undefined?[installation,a.actorId,a.visit,today,side]:[installation,a.actorId,request]);
    if(!row)return null;
    if(row.room!==room||row.revision!==ORCHARD_MILL_RACES||!count(row.visit)||row.visit<2||
       row.visit>a.visit||(request===undefined?row.visit!==a.visit:row.request!==request)||row.side!==side||
       !key(row.request)||!key(row.dry)||!key(row.flood)||row.dry===row.flood||!count(row.frame)||row.frame>w.frame||
       !count(row.day)||row.day>today||row.flow!==Math.floor(CAP/2)||row.head!==1||
       !count(row.brake)||row.brake!==brakeLoad(side)||!count(row.teeth)||row.teeth*brakeLoad(side)!==row.flow)
      throw Error('Stale mill trial');
    return Object.freeze({side,visit:row.visit,day:row.day,frame:row.frame,request:row.request,
      dry:row.dry,flood:row.flood,flow:row.flow,head:row.head,brake:row.brake,teeth:row.teeth});
  }
  function read(s:S){
    if(busy||!idle())return deny('mills-unavailable');
    busy=true;
    try{
      const a=host.current(s),today=day();
      if(!a||!count(today))return deny('no-current-orchard-visit');
      const t=terraces(s);
      if(t.status!=='own-terrace-readings'||t.visit!==a.visit)return deny('mills-unavailable');
      const current=(side:OrchardWheel)=>{
        const r=receipt(a,side,today);
        return r&&race.original(side)&&t.compared&&
          r.dry===t.dry?.request&&r.flood===t.flood?.request?r:null;
      };
      const west=current('west'),east=current('east');
      if(!same(s,a)||today!==day()||!idle())return deny('mills-unavailable');
      return Object.freeze({status:'own-brake-trials' as const,visit:a.visit,day:today,west,east,
        bothTested:!!west&&!!east&&west.brake!==east.brake&&west.frame!==east.frame});
    }catch{return deny('mills-unavailable');}finally{busy=false;}
  }

  function trial(s:S,request:unknown,side:OrchardWheel){
    if(busy||!key(request)||!idle())return deny('bad-mill-request');
    busy=true;
    try{
      const a=host.current(s),today=day();
      if(!a||!count(today)||!idle())return deny('no-current-orchard-visit');
      const prior=receipt(a,side,today,request);
      if(prior){
        if(!same(s,a)||!idle())return deny('mill-unconfirmed');
        if(prior.visit!==a.visit)return deny('mill-request-from-another-visit');
        return Object.freeze({status:'own-brake-receipt' as const,...prior});
      }
      const t=terraces(s);
      if(t.status!=='own-terrace-readings'||!t.compared||!t.dry||!t.flood||t.visit!==a.visit)
        return deny('compare-terraces-first');
      const {dry,flood}=t;
      if(!idle()||!same(s,a))return deny('mill-unconfirmed');
      const saved=db.transaction(()=>{
        if(!active()||!same(s,a)||day()!==today||!at(a.actorId,side)||receipt(a,side,today))return null;
        // A stroke returns the same water to the pool. If SQL rolls back,
        // the brake has spent it all. No credit, item or energy survives.
        const pulse=race.stroke(side);
        if(!pulse)return null;
        const {flow,drop,frame}=pulse,brake=brakeLoad(side),teeth=flow*drop/brake;
        const insert=db.run(`INSERT INTO ${table}
          (installation,room,revision,actor,visit,request,side,day,frame,dry,flood,flow,head,brake,teeth)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [installation,room,ORCHARD_MILL_RACES,a.actorId,a.visit,request,side,today,frame,dry.request,
           flood.request,flow,drop,brake,teeth]);
        const r=receipt(a,side,today,request);
        if(insert.changes!==1||!r||r.frame!==frame||r.day!==today||r.visit!==a.visit||r.dry!==dry.request||r.flood!==flood.request||!active()||!same(s,a)||
           !at(a.actorId,side)||w.frame!==frame||day()!==today)throw Error('Mill trial changed');
        return r;
      });
      if(!saved)return deny('need-new-trial-at-original-wheel-or-wait');
      if(!idle()||!same(s,a))return deny('mill-unconfirmed');
      const confirmed=receipt(a,side,today,request);
      if(!confirmed||confirmed.frame!==saved.frame||confirmed.day!==today||confirmed.visit!==a.visit||
         confirmed.dry!==dry.request||confirmed.flood!==flood.request||!same(s,a)||!idle())
        return deny('mill-unconfirmed');
      return Object.freeze({status:'own-brake-receipt' as const,...confirmed});
    }catch{return deny('mill-unconfirmed');}finally{busy=false;}
  }
  function readForChapter(s:S,root:OrchardChapterRoot,side:OrchardWheel):OrchardChapterSurvey|null{
    if(busy||!active()||host.ownChapterRead?.(s,root,2)!==true)return null;
    const a=host.current(s),today=day(),frame=w.frame;
    if(!a||!count(today)||!at(a.actorId,side)||host.ownChapterRead?.(s,root,2,a)!==true)return null;
    const t=terracesForChapter?.(s,root);
    if(!t||t.actorId!==a.actorId||t.visit!==a.visit)return null;
    const west=receipt(a,'west',today),east=receipt(a,'east',today);
    if(!west||!east||west.request===east.request||west.brake===east.brake||west.frame===east.frame||
       west.dry!==t.dry.request||east.dry!==t.dry.request||west.flood!==t.flood.request||east.flood!==t.flood.request||
       !race.original('west')||!race.original('east')||!same(s,a)||!at(a.actorId,side)||w.frame!==frame||
       day()!==today||!active()||host.ownChapterRead?.(s,root,2,a)!==true)return null;
    return Object.freeze({actorId:a.actorId,visit:a.visit,dry:t.dry.request,flood:t.flood.request,
      dryFrame:t.dry.frame,floodFrame:t.flood.frame,west:west.request,east:east.request,
      westFrame:west.frame,eastFrame:east.frame,day:today,westBraking:west.brake,eastBraking:east.brake});
  }
  return {install,readForChapter,...('loaded' in race?{loadedWork:race.loaded}:{}),actions:Object.freeze({read,
    west:(s:S,id:string)=>trial(s,id,'west'),east:(s:S,id:string)=>trial(s,id,'east')})};
}

/** The two wheels share a daily brake test, not grain or stored power. */
import { pinOrchardFoot } from './r2_orchard_foot.ts';
import { brakeLoad, mountOrchardRaces, type OrchardWheel } from '../sim/r2_orchard_mill_race.ts';
import { MILL_RACES, ORCHARD_MILL_RACES } from '../world/chapters/orchard_valley_scene.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { CAP } from '../world/fluid.ts';
import { dawnCreekTransactionState, type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';
import type { bindOrchardOwnLocalTerraces,bindOrchardTerraces, OrchardObservationHost } from './r2_orchard_terraces.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { ORCHARD_OWN_LOCAL_VISIT } from '../../../shared/types/r2_original_orchard_private_play.ts';
import { bindOrchardOwnLocalWorkRoot,ownLocalWorkInt,ownLocalWorkReadStamp,ownLocalWorkSchema,
  type OrchardOwnLocalWorkColdProof,type OrchardOwnLocalWorkSelection } from './r2_orchard_own_local_work_root.ts';
import type { OrchardShaftAuthority, OrchardShaftLoad, OrchardShaftWork } from '../sim/r2_orchard_loaded_shaft.ts';
import type { OrchardChapterRoot, OrchardChapterSurvey } from '../quests/r2_orchard_first_chapter.ts';

const legacyTable='r2_orchard_brake_trial_v1';
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
type ReadTerraces<S>=ReturnType<typeof bindOrchardTerraces<S>>['actions']['read'];

/** Only the future private original grain writer may provide this. It is
 * not a room option, a playable action, an approved recipe, or a display read. */
export interface OrchardOwnedMillWork<S> {
  readonly version:OrchardShaftAuthority['version'];
  readonly privateCold?:NonNullable<OrchardShaftAuthority['privateCold']>;
  activeLoad(root:object,side:OrchardWheel):Readonly<{session:S;load:OrchardShaftLoad}>|null;
  /** Only during confirmed publication. The original session identifies
   * the load, while the owner rechecks the current same-visit authority. */
  settledOriginalOperator?(root:object,session:S,load:OrchardShaftLoad):Readonly<{actorId:string;visit:number}>|null;
  ownedOutcome(root:object,load:OrchardShaftLoad,work:OrchardShaftWork):ReturnType<OrchardShaftAuthority['readOwnedOutcome']>;
}

type ReadChapterTerraces<S>=ReturnType<typeof bindOrchardTerraces<S>>['readForChapter'];
type OwnWheelSource<S>=Readonly<{
  sameFile:OrchardOwnLocalWorkSelection;
  readColdTicket:ReturnType<typeof bindOrchardOwnLocalTerraces<S>>['readColdTicket'];
}>;
export function bindOrchardMills<S>(host:OrchardObservationHost<S>,terraces:ReadTerraces<S>,hold:(value:boolean)=>void,
    workWriter?:OrchardOwnedMillWork<S>,terracesForChapter?:ReadChapterTerraces<S>){
  return bindMills(host,terraces,hold,workWriter,terracesForChapter,null).original;
}
export function bindOrchardOwnLocalMills<S>(host:OrchardObservationHost<S>,terraces:ReadTerraces<S>,
    hold:(value:boolean)=>void,workWriter:OrchardOwnedMillWork<S>,terracesForChapter:ReadChapterTerraces<S>,
    own:OwnWheelSource<S>){
  const {original,local}=bindMills(host,terraces,hold,workWriter,terracesForChapter,own);
  return Object.freeze({...original,...local});
}
function bindMills<S>(host:OrchardObservationHost<S>,terraces:ReadTerraces<S>,hold:(value:boolean)=>void,
    workWriter:OrchardOwnedMillWork<S>|undefined,terracesForChapter:ReadChapterTerraces<S>|undefined,
    own:OwnWheelSource<S>|null){
  const {db,world:w,installation,room}=host;
  const local=own===null?null:bindOrchardOwnLocalWorkRoot(db,installation,room,own.sameFile,undefined,w);
  const table=local===null?legacyTable:'r2_orchard_own_local_brake_v1',qualified=local===null?table:'main.'+table;
  function currentSeat(s:S){
    const a=host.current(s);
    return local===null||local.accepts(a)?a:null;
  }
  const race=mountOrchardRaces(w,hold,workWriter===undefined?undefined:{
    version:workWriter.version,
    ...(local===null||workWriter.privateCold===undefined?{}:{privateCold:workWriter.privateCold}),
    readLoadedRoot(root,side){
      if(!active())return null;
      const prepared=workWriter.activeLoad(root,side);
      if(!prepared)return null;
      const {session,load}=prepared,a=currentSeat(session),physics=w.physics,frame=w.frame;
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
  const phase=(p:'idle'|'active')=>dawnCreekTransactionState(db)===p&&(local===null||local.current(p));
  const idle=()=>phase('idle')&&(local===null||schemaPin!==null&&schema()===schemaPin);
  const active=()=>phase('active')&&(local===null||schemaPin!==null&&schema()===schemaPin);
  let busy=false,schemaPin:string|null=null;
  const ddl=`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY,installation TEXT NOT NULL,room TEXT NOT NULL,revision TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),request TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('west','east')),day INTEGER NOT NULL CHECK(day>=0),
      frame INTEGER NOT NULL CHECK(frame>=0),dry TEXT NOT NULL,flood TEXT NOT NULL,
      flow INTEGER NOT NULL CHECK(flow>0),head INTEGER NOT NULL CHECK(head=1),
      brake INTEGER NOT NULL CHECK(brake>0),teeth INTEGER NOT NULL CHECK(teeth>0 AND teeth*brake=flow*head),
      UNIQUE(installation,actor,request),UNIQUE(installation,actor,visit,day,side)
    ) STRICT`;
  const schema=()=>ownLocalWorkSchema(db,table,[
    {type:'table',name:table,table,sql:ddl},
    {type:'index',name:`sqlite_autoindex_${table}_1`,table,sql:null},
    {type:'index',name:`sqlite_autoindex_${table}_2`,table,sql:null},
  ],legacyTable);
  function install(){
    if(local===null?!phase('active'):!local.installing('active')||schemaPin!==null)
      throw Error('No mill installation transaction');
    db.exec(ddl);
    if(local!==null){
      schemaPin=schema();
      if(!schemaPin||!local.installing('active')||schema()!==schemaPin)throw Error('Unconfirmed own local brake schema');
    }
  }
  function same(s:S,a:TrustedDawnCreekSeat){
    const b=currentSeat(s);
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
    const row=db.get(`SELECT * FROM ${qualified} WHERE installation=? AND actor=? AND `+
      (request===undefined?'visit=? AND day=? AND side=?':'request=?'),
      request===undefined?[installation,a.actorId,a.visit,today,side]:[installation,a.actorId,request]);
    return row?decode(row,a.visit,side,today,request):null;
  }
  function decode(row:NonNullable<ReturnType<SqlConnection['get']>>,visit:number,side:OrchardWheel,today:number,request?:string){
    if(row.room!==room||row.revision!==ORCHARD_MILL_RACES||!count(row.visit)||row.visit<2||
       row.visit>visit||(request===undefined?row.visit!==visit:row.request!==request)||row.side!==side||
       !key(row.request)||!key(row.dry)||!key(row.flood)||row.dry===row.flood||!count(row.frame)||row.frame>w.frame||
       !count(row.day)||row.day>today||row.flow!==Math.floor(CAP/2)||row.head!==1||
       !count(row.brake)||row.brake!==brakeLoad(side)||!count(row.teeth)||row.teeth*brakeLoad(side)!==row.flow)
      throw Error('Stale mill trial');
    return Object.freeze({side,visit:row.visit,day:row.day,frame:row.frame,request:row.request,
      dry:row.dry,flood:row.flood,flow:row.flow,head:row.head,brake:row.brake,teeth:row.teeth});
  }
  function bindCold(proof:OrchardOwnLocalWorkColdProof){
    if(local===null||own===null||busy||schemaPin!==null)return false;
    busy=true;
    try{
      if(!local.cold(proof)||!race.original('west')||!race.original('east'))return false;
      const pin=schema(),today=day(),stamp=ownLocalWorkReadStamp(db,w.frame,today);
      if(pin===null||stamp===null)return false;
      let seq=0,frame=-1,seenDay=-1;
      for(const row of db.all(`SELECT * FROM ${qualified} ORDER BY seq`,[])){
        if(row.installation!==installation||row.actor!==local.ownerId||row.visit!==ORCHARD_OWN_LOCAL_VISIT||
           (row.side!=='west'&&row.side!=='east')||!ownLocalWorkInt(row.seq,seq+1)||!key(row.request))return false;
        const r=decode(row,ORCHARD_OWN_LOCAL_VISIT,row.side,today,row.request),
          dry=own.readColdTicket(proof,'dry',r.dry),flood=own.readColdTicket(proof,'flood',r.flood);
        if(!dry||!flood||Math.max(dry.frame,flood.frame)>r.frame||r.frame<=frame||r.day<seenDay)return false;
        seq=row.seq;frame=r.frame;seenDay=r.day;
      }
      if(!local.cold(proof)||!race.original('west')||!race.original('east')||
         schema()!==pin||ownLocalWorkReadStamp(db,w.frame,day())!==stamp)return false;
      schemaPin=pin;
      return true;
    }catch{return false;}
    finally{busy=false;}
  }
  /** Same visit's exact successful original stroke, not a retimed trial.
   * Prior-day work can only be shown as history. */
  function readOwnRequest(s:S,side:OrchardWheel,request:unknown){
    if(local===null||busy||!key(request))return null;
    busy=true;
    try{
      if(!idle())return null;
      const a=currentSeat(s),today=day();
      if(!a||!count(today)||!idle())return null;
      const stamp=ownLocalWorkReadStamp(db,w.frame,today),found=receipt(a,side,today,request),t=terraces(s);
      if(!found||found.visit!==a.visit||stamp===null||!same(s,a)||!idle()||
         ownLocalWorkReadStamp(db,w.frame,day())!==stamp)return null;
      const latest=found.day===today&&race.original(side)&&t.status==='own-terrace-readings'&&t.visit===a.visit&&
        t.compared&&t.dry?.request===found.dry&&t.flood?.request===found.flood;
      return Object.freeze({...found,latest});
    }catch{return null;}
    finally{busy=false;}
  }
  function read(s:S){
    if(busy||!idle())return deny('mills-unavailable');
    busy=true;
    try{
      const a=currentSeat(s),today=day();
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

  /** A stale H/F ticket can leave today's original slot already spent.
   * Only the native exact day row, never a missing display, says unused. */
  function readOwnTrialSlots(s:S){
    if(local===null||busy)return null;
    try{
      const a=currentSeat(s),today=day();
      if(!a||!count(today)||!idle())return null;
      const stamp=ownLocalWorkReadStamp(db,w.frame,today),seen=read(s);
      if(stamp===null||seen.status!=='own-brake-trials'||seen.visit!==a.visit||seen.day!==today)return null;
      const westUnused=receipt(a,'west',today)===null,eastUnused=receipt(a,'east',today)===null;
      return same(s,a)&&idle()&&ownLocalWorkReadStamp(db,w.frame,day())===stamp?
        Object.freeze({...seen,westUnused,eastUnused}):null;
    }catch{return null;}
  }

  function trial(s:S,request:unknown,side:OrchardWheel){
    if(busy||!key(request)||!idle())return deny('bad-mill-request');
    busy=true;
    try{
      const a=currentSeat(s),today=day();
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
        const insert=db.run(`INSERT INTO ${qualified}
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
    const a=currentSeat(s),today=day(),frame=w.frame;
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
  return {original:{install,readForChapter,...('loaded' in race?{loadedWork:race.loaded}:{}),actions:Object.freeze({read,
    west:(s:S,id:string)=>trial(s,id,'west'),east:(s:S,id:string)=>trial(s,id,'east')})},
    local:{bindCold,readOwnRequest,readOwnTrialSlots}};
}

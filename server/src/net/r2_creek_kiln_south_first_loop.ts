/** In-process same-file Creek south cliff / K0 first loop. Not a grants,
 * browser, thermal, loan, route reward or public travel API. */
import { SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable, pinOriginalCreekWitnessFile } from '../db/r2_native_creek_witness_schema.ts';
import { RoomStatus,getRoom } from '../db/repo.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { R2_REGION_NAMESPACE,R2_REGION_CONTENT_REVISION } from '../world/r2_region_content_registry.ts';
import { NIGHT_KILN_CHAPTER } from '../world/chapters/night_kiln_scene.ts';
import { DAWN_CREEK_THRESHOLDS as pads } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { Elevation } from '../../../shared/types/tile.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime,TrustedVisitLanding } from './room.ts';
import type { LowlandsArea } from './r2_lowlands_gates.ts';
import { CREEK_KILN_SOUTH_FIRST_LOOP,CREEK_KILN_SOUTH_LANDINGS,pinPrivateCreekKilnLiveTerrain } from './r2_lowlands_creek_kiln_terrain.ts';

const town=pads.town.area,creek=pads.creek.area,kiln=NIGHT_KILN_CHAPTER;
type Side=typeof creek|typeof kiln;
type Realm=LowlandsArea;
type Foot=readonly [number,number];
type Position=Readonly<{x:number;y:number;z:number}>;
type NativeBody=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
type LiveEntry=Readonly<{region:Realm;visit:number;body:object}>;
type SidePort=Readonly<{room:RoomRuntime;world:WorldSim;store:SqliteDb}>;
type ChapterHandoff=Readonly<{chapter:'creek-bay';key:'creek-bay:return-water-witness';
  route:'repair'|'courier'|'ecology';work:'self'|'team'}>;
type KilnSouthSeat=FormalDawnCreekDomain&Readonly<{actorId:string;region:Realm;visit:number}>;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const sameSave=(a:FormalDawnCreekDomain,b:FormalDawnCreekDomain)=>
  a.worldNamespace===R2_REGION_NAMESPACE&&a.contentRevision===R2_REGION_CONTENT_REVISION&&
  a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
  id(a.worldSaveId)&&id(a.saveEpoch)&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
const center=([x,y]:Foot)=>Object.freeze({x:x+.5,y:y+.5,z:0});
const reason=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const heldSouth=Object.freeze({status:'creek-kiln-south-crossing-unconfirmed' as const});
const FEET=Object.freeze({
  [creek]:Object.freeze({foot:CREEK_KILN_SOUTH_LANDINGS[creek].at,map:pads.creek.version}),
  [kiln]:Object.freeze({foot:CREEK_KILN_SOUTH_LANDINGS[kiln].at,map:CREEK_KILN_SOUTH_LANDINGS[kiln].map}),
});
const loopTable='r2_lowlands_creek_kiln_south_loop_v1';
export const CREEK_KILN_SOUTH_ACTIVE_DDL=`CREATE TABLE IF NOT EXISTS r2_dawn_creek_active_visit (
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit >= 0), region TEXT NOT NULL CHECK(region IN ('dawn-town','creek-bay','night-kiln')),
    map TEXT NOT NULL, foot_x INTEGER NOT NULL, foot_y INTEGER NOT NULL,
    PRIMARY KEY(world_save,save_epoch,content_rev,actor)
  ) STRICT`;
export const CREEK_KILN_SOUTH_LOOP_DDL=`CREATE TABLE ${loopTable}(
  world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
  installation TEXT NOT NULL, from_visit INTEGER NOT NULL CHECK(from_visit>0),
  west_id INTEGER NOT NULL CHECK(west_id>0), out_request TEXT NOT NULL, return_request TEXT,
  route TEXT NOT NULL CHECK(route IN ('repair','courier','ecology')),
  performed TEXT NOT NULL CHECK(performed='self'),
  PRIMARY KEY(world_save,save_epoch,content_rev,actor),
  CHECK(return_request IS NULL OR return_request<>out_request)
) STRICT`;
function dawnCreekTransactionState(db:SqlConnection):'idle'|'active'|'unknown'{
  try{
    if(db.nativeTransactionStatusSupported!==true)return 'unknown';
    const state=db.isTransactionActive?.();return state===false?'idle':state===true?'active':'unknown';
  }catch{return 'unknown';}
}

/** Read the original west approach after an exact trip. This cannot bind
 * a player, change the active visit, or resolve an uncertain transaction. */
export function readOriginalCreekKilnSouthWestArrival(db:SqlConnection,scope:FormalDawnCreekDomain,
    installation:string,actor:string,side:Side,visit:number):number|null{
  if(!sameSave(scope,scope)||!id(actor)||!id(installation)||!Number.isSafeInteger(visit)||
      !exactOriginalCreekWitnessTable(db,loopTable,CREEK_KILN_SOUTH_LOOP_DDL,true,true))return null;
  const where='world_save=? AND save_epoch=? AND content_rev=? AND actor=?',
    key=[scope.worldSaveId,scope.saveEpoch,scope.contentRevision,actor];
  const loop=db.get('SELECT * FROM main.'+loopTable+' WHERE '+where,key);
  if(!loop||loop.installation!==installation||loop.performed!=='self'||!['repair','courier','ecology'].includes(String(loop.route))||
      typeof loop.from_visit!=='number'||!Number.isSafeInteger(loop.from_visit)||loop.from_visit<1||
      loop.from_visit>Number.MAX_SAFE_INTEGER-2||typeof loop.west_id!=='number'||!Number.isSafeInteger(loop.west_id)||
      loop.west_id<=0||!id(loop.out_request))return null;
  const crossed=(at:number)=>db.get('SELECT id,source,destination,old_map,new_map,request_id'+
    ' FROM main.r2_dawn_creek_physical_crossing WHERE '+where+' AND visit=?',[...key,at]);
  const west=crossed(loop.from_visit),out=crossed(loop.from_visit+1);
  if(west?.id!==loop.west_id||west.source!==town||west.destination!==creek||west.old_map!==pads.town.version||
      west.new_map!==FEET[creek].map||out?.source!==creek||out.destination!==kiln||out.old_map!==FEET[creek].map||
      out.new_map!==FEET[kiln].map||out.request_id!==loop.out_request)return null;
  if(side===kiln)return visit===loop.from_visit+1&&loop.return_request===null?loop.west_id:null;
  if(visit!==loop.from_visit+2||!id(loop.return_request)||loop.return_request===loop.out_request)return null;
  const back=crossed(visit);
  return back?.source===kiln&&back.destination===creek&&back.old_map===FEET[kiln].map&&back.new_map===FEET[creek].map&&
    back.request_id===loop.return_request?loop.west_id:null;
}

export interface CreekKilnSouthLoopHost<S>{
  /** Real scope of the NEW active-visit installation, not the sealed terrain
   * option, a browser claim, a different DB connection or a role exercise. */
  opened():Readonly<{
    db:SqlConnection;domain:FormalDawnCreekDomain;installation:string;revision:typeof CREEK_KILN_SOUTH_FIRST_LOOP;
    dawn:SidePort;creek:SidePort;kiln:SidePort;
    /** The two retained world checkpoint rows from this private original
     * installation. This is a native read pin, not the external verifier. */
    pureSavedPair():boolean;
  }>|null;
  idleOtherTransfers():boolean;
  seatOf(s:S):KilnSouthSeat|null;
  currentSessionOf(actor:string):S|null;
  hasOwnCharacter(actor:string):boolean;
  sourceVisitRevoked(actor:string,region:Side,visit:number):boolean;
  mayDepart(s:S):boolean;
  /** Exact native mail/crop/work holds for the existing room; unknown refuses. */
  departureClear(s:S):boolean;
  originalOwnHandoff(s:S):ChapterHandoff|null;
  verifiesDepartureInOriginalRoot(s:S,proof:ChapterHandoff):boolean;
  nativeSaveKnown(side:Side):boolean;
  /** A moving private variant has a present frame beyond its last save.
   * Check the original source's fresh durable checkpoint before issuing a visit. */
  nativeSourceCheckpointConfirmed(side:Side):boolean;
  otherNativeRoomsEmptyFor(actor:string):boolean;
  /** The SAME mounted actor table and original guarded character writer used
   * by the other visits. Fresh startup never creates a second owner lease. */
  readonly bodies:Map<string,LiveEntry>;
  readonly writers:Readonly<{
    current(actor:string,r:Realm,visit:number):boolean;
    move(actor:string,r:Realm,visit:number,to:Realm):void;
    reserve(actor:string,from:Realm,visit:number,to:Realm):Readonly<{profileRoom:string;restore:()=>boolean}>;
    pinPrivateCreekKilnSouthWriter(actor:string,region:Side,visit:number,profile:string,inside:boolean,verifyHandoff:boolean):
      ((active:boolean)=>boolean)|null;
    verify(actor:string,r:Realm,visit:number):void;
  }>;
}
export function bindCreekKilnSouthFirstLoop<S>(db:SqlConnection,scope:FormalDawnCreekDomain,
    installation:string,host:CreekKilnSouthLoopHost<S>){
  const domain=Object.freeze({...scope}),bound=host.opened(),nativeFile=pinOriginalCreekWitnessFile(db);
  const where='world_save=? AND save_epoch=? AND content_rev=? AND actor=?';
  const key=(a:string)=>[domain.worldSaveId,domain.saveEpoch,domain.contentRevision,a];
  if(!bound||!nativeFile||bound.db!==db||!sameSave(bound.domain,domain)||!id(installation)||bound.installation!==installation||
      bound.revision!==CREEK_KILN_SOUTH_FIRST_LOOP||
      new Set([bound.dawn.room.id,bound.creek.room.id,bound.kiln.room.id]).size!==3||
      dawnCreekTransactionState(db)!=='idle'||db.nativeTransactionStatusSupported!==true)
    throw Error('First-loop needs its separately approved real installation');
  const ports=Object.freeze({[creek]:bound.creek,[kiln]:bound.kiln});
  const exactRooms=Object.freeze([bound.dawn,ports[creek],ports[kiln]] as const);
  for(const p of exactRooms){
    if(!(p.store instanceof SqliteDb)||p.store.connection()!==db||p.room.db!==p.store||
        p.room.worldSaveHost!==p.world||p.room.id!==p.world.roomId)throw Error('First-loop native room mismatch');
  }
  const ownerId=bound.creek.room.ownerId,pureSavedPair=bound.pureSavedPair;
  if(exactRooms.some(p=>p.room.ownerId!==ownerId))throw Error('Mismatched original Creek South room owner');
  let terrain=pinPrivateCreekKilnLiveTerrain(db,ownerId,bound.creek,bound.kiln);
  const exactVisitStores=()=>exactOriginalCreekWitnessTable(db,'r2_dawn_creek_active_visit',CREEK_KILN_SOUTH_ACTIVE_DDL,true,true)&&
    exactOriginalCreekWitnessTable(db,loopTable,CREEK_KILN_SOUTH_LOOP_DDL,true,true);
  if(!terrain||!terrain.current(false)||!exactVisitStores())
    throw Error('Kiln South first loop needs its exact dedicated terrain and visit schema');
  let running=false,writingNative=false,pending:Passage|null=null,heldSourceSave=false;
  type Passage={
    actor:string;from:Side;to:Side;visit:number;request:string;body:NativeBody;writerOwner:string;old:LiveEntry;
    west:number;proof:ChapterHandoff|null;sourcePin:()=>boolean;targetPin:(()=>boolean)|null;
    sourceFrame:()=>boolean;targetFrame:()=>boolean;
    sourceWriterPin:(active:boolean)=>boolean;targetWriterPin:((active:boolean)=>boolean)|null;
    lease:(()=>boolean)|null;release:(()=>boolean)|null;
    cleanup:(()=>boolean)|null;target:NativeBody|null;targetMember:object|null;snapshot:Uint8Array|null;
    startingSleep:number|null;releaseAttempted:boolean;
  };
  const row=(a:string)=>db.get('SELECT visit,region,map,foot_x,foot_y FROM main.r2_dawn_creek_active_visit WHERE '+where,key(a));
  const cross=(a:string,v:number)=>db.get('SELECT id,source,destination,old_map,new_map,request_id FROM '+
    'main.r2_dawn_creek_physical_crossing WHERE '+where+' AND visit=?',[...key(a),v]);
  const loop=(a:string)=>db.get('SELECT * FROM main.'+loopTable+' WHERE '+where,key(a));
  const writer=(a:string)=>db.get('SELECT owner,room_id,region,map,visit,profile_room FROM '+
    'main.r2_lowlands_character_writer_v1 WHERE '+where,key(a));
  function open(){
    const o=host.opened();
    return !!o&&o.db===db&&sameSave(o.domain,domain)&&o.installation===installation&&
      o.revision===CREEK_KILN_SOUTH_FIRST_LOOP&&o.dawn===exactRooms[0]&&
      o.creek===ports[creek]&&o.kiln===ports[kiln]&&o.pureSavedPair===pureSavedPair;
  }
  function actual(side:Side){return geometry()&&host.nativeSaveKnown(side);}
  function exactSideActor(a:string,side:Side){
    const {room,world,store}=ports[side];
    return side===creek?room.pinNativeCreekWitnessActor(store,world,a):room.pinNativeKilnSouthFirstVisitActor(store,world,a);
  }
  function dry(side:Side,[x,y]:Foot){
    const w=ports[side].world,t=w.grid.fieldsAt(x,y);
    return t.elev===Elevation.GROUND&&t.floor===2&&t.obj===0&&w.fluid.amountAt(x,y)===0&&canEnter(null,t,0)?t:null;
  }
  function blocked(side:Side,f:Foot,allowed?:NativeBody,at?:Position){
    const w=ports[side].world,x=at?.x??f[0]+.5,y=at?.y??f[1]+.5;
    if(!dry(side,f)||w.physics.isBlockedAt(x,y,RADIUS_PLAYER))return true;
    for(const b of w.physics.bodies.values()){
      if(b===allowed)continue;
      if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
          (Math.floor(b.x)===f[0]&&Math.floor(b.y)===f[1])||
          (Math.abs(b.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-x,b.y-y)<RADIUS_PLAYER+b.radius))
        return true;
    }
    return false;
  }
  function geometry(){
    const status=dawnCreekTransactionState(db);
    return status!=='unknown'&&nativeFile!(status==='active')&&terrain!.current(status==='active')&&exactVisitStores();
  }
  function absentAt(a:string,{room,world,store}:SidePort){
    return room.confirmsPrivateCreekKilnSouthActorAbsent(store,world,a);
  }
  function absent(a:string,side:Side){return absentAt(a,ports[side]);}
  function nativeOthersEmpty(a:string){
    return absentAt(a,exactRooms[0])&&exactRooms.every(({room})=>[...room.members.keys()].every(id=>id===a));
  }
  function pinNativeFrame(side:Side){
    const {room,world,store}=ports[side],state=room.state,{grid,fluid,physics}=world;
    const at=world.frame,tick=state.meta.tick,physicsTick=physics.tickCount;
    return ()=>room.db===store&&SqliteDb.prototype.connection.call(store)===db&&room.worldSaveHost===world&&
      room.state===state&&room.id===world.roomId&&state.roomId===room.id&&world.grid===grid&&world.fluid===fluid&&
      world.physics===physics&&world.frame===at&&state.meta.tick===tick&&physics.tickCount===physicsTick;
  }
  function nativeBody(a:string,side:Side,body:NativeBody,member?:object,centered=false){
    return (!member||ports[side].room.members.get(a)===member)&&terrain!.ownOriginalFoot(side,a,body,centered);
  }
  /** Only a fresh selected #886 crossing needs this new settled-foot
   * observation. The old nativeBody remains the terminal recovery predicate. */
  function settledSourceFoot(a:string,side:Side,body:NativeBody){
    const {world}=ports[side],{grid,fluid,physics}=world;
    const frame=pinNativeFrame(side),{x,y}=body;
    const still=()=>Number.isSafeInteger(world.frame)&&world.frame>=0&&frame()&&
      body.x===x&&body.y===y&&body.z===0&&body.vz===0&&body.state===BodyState.NORMAL&&
      body.carriedBy===null&&body.carrying===null&&nativeBody(a,side,body)&&
      physics.groundZAt(x,y)===0;
    if(!still())return false;
    const cx=Math.floor(x),cy=Math.floor(y);
    // The old pad tolerance may extend the actual .35-radius foot into a
    // neighboring tile. Every positive intersection needs native dry support.
    for(let gy=cy-1;gy<=cy+1;gy++)for(let gx=cx-1;gx<=cx+1;gx++){
      const nx=Math.min(Math.max(x,gx),gx+1),ny=Math.min(Math.max(y,gy),gy+1);
      if(Math.hypot(x-nx,y-ny)>=RADIUS_PLAYER)continue;
      if(gx<0||gy<0||gx>=world.sizeCells||gy>=world.sizeCells)return false;
      const t=dry(side,[gx,gy]),i=fluid.index(gx,gy);
      if(!t||grid.isSolidAt(gx,gy)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||
          fluid.solid[i]!==0||fluid.amountAt(gx,gy)!==0)return false;
    }
    return still();
  }
  function active(a:string,side:Side,visit:number,initialWest=false){
    const r=row(a),slot=FEET[side],f=initialWest?pads.creek.crossing:slot.foot;
    return r?.visit===visit&&r.region===side&&r.map===slot.map&&r.foot_x===f[0]&&r.foot_y===f[1];
  }
  function typedCross(r:ReturnType<typeof cross>,from:Side,to:Side,request:unknown){
    return r?.source===from&&r.destination===to&&r.old_map===FEET[from].map&&
      r.new_map===FEET[to].map&&r.request_id===request;
  }
  function ownWest(a:string,westVisit:number){
    const r=cross(a,westVisit);
    return r?.source===town&&r.destination===creek&&r.old_map===pads.town.version&&r.new_map===pads.creek.version&&
      typeof r.id==='number'&&Number.isSafeInteger(r.id)&&r.id>0?r.id:null;
  }
  function origin(a:string,kilnVisit:number){
    const o=loop(a);
    return o?.installation===installation&&o.from_visit===kilnVisit-1&&o.performed==='self'&&
      ownWest(a,kilnVisit-1)===o.west_id&&
      typeof o.west_id==='number'&&typedCross(cross(a,kilnVisit),creek,kiln,o.out_request)?o:null;
  }
  function writerRowAt(p:Passage,side:Side,visit:number,sourceProfile=false){
    const r=writer(p.actor);
    return r?.owner===p.writerOwner&&r.room_id===ports[side].room.id&&r.region===side&&
      r.map===FEET[side].map&&r.visit===visit&&
      (!sourceProfile||r.profile_room===ports[p.from].room.id);
  }
  function writerAt(p:Passage,side:Side,visit:number,sourceProfile=false){
    return writerRowAt(p,side,visit,sourceProfile)&&host.writers.current(p.actor,side,visit);
  }
  function currentSession(s:S,p:Passage,settling=false){
    const a=host.seatOf(s);
    return !!a&&a.actorId===p.actor&&sameSave(a,domain)&&host.hasOwnCharacter(a.actorId)&&
      ((a.region===p.from&&a.visit===p.visit)||(settling&&a.region===p.to&&a.visit===p.visit+1))&&
      // CurrentSession is the last provider read. The original connection
      // bridge checks its exact generation and closed physical identity at exit.
      host.currentSessionOf(a.actorId)===s;
  }
  function targetExact(p:Passage,inside:boolean){
    const {to,actor,target,targetMember,snapshot}=p, {room}=ports[to],f=FEET[to].foot;
    const ps=room.playerState(actor),member=room.members.get(actor);
    const rows=db.all('SELECT room_id,user_id,role,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=? LIMIT 2',
      [room.id,actor]),row=rows[0],blob=row?.snapshot_blob;
    return !!target&&!!targetMember&&!!snapshot&&p.targetFrame()&&p.targetPin?.()===true&&
      nativeBody(actor,to,target,targetMember,true)&&ps?.x===f[0]+.5&&ps.y===f[1]+.5&&ps.z===0&&
      rows.length===1&&row?.room_id===room.id&&row.user_id===actor&&row.role===member?.role&&
      blob instanceof Uint8Array&&blob.length===snapshot.length&&blob.every((v,i)=>v===snapshot[i])&&
      writerRowAt(p,to,p.visit+1,true)&&p.targetWriterPin?.(inside)===true;
  }
  function readOutcome(p:Passage,inside:boolean){
    const next=cross(p.actor,p.visit+1),o=origin(p.actor,p.from===creek?p.visit+1:p.visit);
    if(active(p.actor,p.to,p.visit+1)&&typedCross(next,p.from,p.to,p.request)&&p.targetWriterPin?.(inside)===true&&
        o?.west_id===p.west&&(p.from===creek?(o.out_request===p.request&&o.return_request===null):
          o.return_request===p.request))return 'arrival';
    if(active(p.actor,p.from,p.visit,p.from===creek)&&!next&&writerRowAt(p,p.from,p.visit)&&
        (p.from===creek?!loop(p.actor):o?.west_id===p.west&&o.return_request===null))return 'source';
    return null;
  }
  /** The private wrapper rechecks its provider before this point. Nothing
   * here or between this and publication invokes the provider or the clock. */
  function finalQuiet(p:Passage){
    return pending===p&&running&&!writingNative&&dawnCreekTransactionState(db)==='idle'&&
      geometry()&&p.sourceFrame()&&p.targetFrame()&&pureSavedPair()&&nativeOthersEmpty(p.actor)&&
      host.bodies.get(p.actor)===p.old&&dawnCreekTransactionState(db)==='idle';
  }
  function settle(p:Passage,current:(allowArrival:boolean)=>boolean){
    if(!open()||!geometry()||!host.idleOtherTransfers()||!current(true)||!host.otherNativeRoomsEmptyFor(p.actor)||
        dawnCreekTransactionState(db)!=='idle')return heldSouth;
    const result=db.transaction(()=>{
      if(dawnCreekTransactionState(db)!=='active'||!open())return null;
      return readOutcome(p,true);
    });
    if(dawnCreekTransactionState(db)!=='idle'||!open()||!geometry()||!current(true))return heldSouth;
    if(result==='arrival'){
      if(!finalQuiet(p)||!targetExact(p,false)||readOutcome(p,false)!=='arrival')return heldSouth;
      if(!absent(p.actor,p.from)){
        if(p.releaseAttempted||!p.sourcePin()||!nativeBody(p.actor,p.from,p.body)||!p.release)return heldSouth;
        p.releaseAttempted=true;
        if(!p.release())return heldSouth;
      }
      // Removal can call the original clock; verifier checks can call the
      // original provider. Recheck the pinned facts AFTER all of these.
      if(!p.releaseAttempted||!open()||!current(true))return heldSouth;
      if(!finalQuiet(p)||!absent(p.actor,p.from)||!targetExact(p,false)||
          readOutcome(p,false)!=='arrival'||dawnCreekTransactionState(db)!=='idle')return heldSouth;
      host.bodies.set(p.actor,{region:p.to,visit:p.visit+1,body:p.target!});
      pending=null;
      return Object.freeze({status:'crossed' as const,region:p.to,visit:p.visit+1,
        mapVersion:FEET[p.to].map,returnPosition:center(FEET[p.to].foot)});
    }
    if(result!=='source'||!current(false)||!finalQuiet(p)||!p.sourcePin()||!nativeBody(p.actor,p.from,p.body))
      return heldSouth;
    if(p.lease){if(!p.lease())return heldSouth;p.lease=null;}
    if(!writerAt(p,p.from,p.visit))return heldSouth;
    if(!absent(p.actor,p.to)){
      // A successful private join may have failed before obtaining the
      // cancellation handle. Reacquire it only for this proven rollback and
      // the exact provisional member/body that this landing already recorded.
      if(!p.cleanup){
        if(!p.target||!p.targetMember||!nativeBody(p.actor,p.to,p.target,p.targetMember,true))return heldSouth;
        const {room,store}=ports[p.to];
        p.cleanup=room.prepareVisitRemoval(store,p.actor,'cancel-reservation');
      }
      if(!current(false)||(!p.cleanup()&&!absent(p.actor,p.to)))return heldSouth;
    }
    if(!absent(p.actor,p.to))return heldSouth;
    p.cleanup=null;
    if(p.startingSleep!==null){
      const {room,store}=ports[p.to];
      if(p.to!==creek||getRoom(store,room.id)?.status!==RoomStatus.SLEEPING||room.status===RoomStatus.CLOSED)
        return heldSouth;
      room.status=RoomStatus.SLEEPING;room.touch(p.startingSleep);
    }
    if(!open()||!current(false))return heldSouth;
    if(!finalQuiet(p)||!p.sourcePin()||!nativeBody(p.actor,p.from,p.body)||!absent(p.actor,p.to)||
        !p.sourceWriterPin(false)||readOutcome(p,false)!=='source'||dawnCreekTransactionState(db)!=='idle')return heldSouth;
    pending=null;
    return reason('kiln-crossing-rolled-back');
  }

  return Object.freeze({
    blocked:()=>running||pending!==null||heldSourceSave,
    held:()=>pending!==null||heldSourceSave,
    // A mounted adapter may write only in this synchronous original root.
    // Later outcome reads and reconciliation never create another write window.
    nativeWriteWindow:()=>running&&writingNative,
    reconcileOwn(s:S,request:unknown){
      const p=pending;
      if(running||!p||request!==p.request)return heldSouth;
      running=true;
      try{return settle(p,arrival=>currentSession(s,p,arrival));}catch{return heldSouth;}finally{running=false;}
    },
    settleRevoked(actor:string,from:Realm,visit:number){
      const p=pending;
      if(!p||p.actor!==actor||p.from!==from||p.visit!==visit)return null;
      if(running)return heldSouth;
      const revoked=()=>pending===p&&host.hasOwnCharacter(actor)&&host.currentSessionOf(actor)===null&&
        host.sourceVisitRevoked(actor,p.from,p.visit)&&host.currentSessionOf(actor)===null;
      running=true;
      // Exact readback only: never open a new writer window or grant a seat.
      try{return settle(p,revoked);}catch{return heldSouth;}finally{running=false;}
    },
    crossOwn(s:S,request:unknown){
      if(running||pending||heldSourceSave)return heldSouth;
      if(!id(request)||dawnCreekTransactionState(db)!=='idle'||!host.idleOtherTransfers())return reason('need-first-loop-root');
      running=true;
      try{
        const a=host.seatOf(s);
        if(!open()||!a||!sameSave(a,domain)||(a.region!==creek&&a.region!==kiln)||
            !id(a.actorId)||a.actorId!==ownerId||!Number.isSafeInteger(a.visit)||a.visit<=0||a.visit>=Number.MAX_SAFE_INTEGER||
            host.currentSessionOf(a.actorId)!==s||!host.hasOwnCharacter(a.actorId))return reason('no-current-first-loop-actor');
        const from=a.region,to=from===creek?kiln:creek,old=host.bodies.get(a.actorId),w=writer(a.actorId);
        if(!host.otherNativeRoomsEmptyFor(a.actorId)||(from===creek&&a.visit>Number.MAX_SAFE_INTEGER-2))
          return reason('need-single-first-loop-body-and-return-visit');
        const oldLoop=loop(a.actorId),prior=origin(a.actorId,a.visit);
        // Legitimate original C1 hydraulics can replace the live Creek grid
        // and fluid before the first trip. Capture those actual roots here,
        // once per clean outward attempt. Never repin a held or landed visit.
        if(from===creek&&oldLoop===undefined){
          const candidate=pinPrivateCreekKilnLiveTerrain(db,ownerId,ports[creek],ports[kiln]);
          if(!candidate?.current(false))return reason('no-current-private-south-terrain');
          terrain=candidate;
        }
        if(oldLoop&&(request===oldLoop.out_request||request===oldLoop.return_request)){
          const b=ports[from].world.physics.bodies.get(a.actorId),v=oldLoop.from_visit;
          const live=old?.region===from&&old.visit===a.visit&&old.body===b&&!!b&&nativeBody(a.actorId,from,b)&&
            exactSideActor(a.actorId,from)?.()===true&&
            actual(from)&&active(a.actorId,from,a.visit)&&host.writers.current(a.actorId,from,a.visit);
          const arrived=typeof v==='number'&&Number.isSafeInteger(v)&&
            (from===kiln?a.visit===v+1&&prior?.return_request===null&&prior.out_request===request:
              a.visit===v+2&&oldLoop.return_request===request&&!!origin(a.actorId,v+1)&&
              typedCross(cross(a.actorId,a.visit),kiln,creek,request));
          return live&&arrived?Object.freeze({status:'crossed' as const,region:from,visit:a.visit,
            mapVersion:FEET[from].map,returnPosition:center(FEET[from].foot)}):
            reason('first-loop-request-from-another-visit');
        }
        const west=from===creek?ownWest(a.actorId,a.visit):prior?.west_id;
        const proof=from===creek?host.originalOwnHandoff(s):null;
        const b=ports[from].world.physics.bodies.get(a.actorId),sourcePin=exactSideActor(a.actorId,from);
        if(!sourcePin||!sourcePin()||typeof west!=='number'||(from===creek?
            (oldLoop||!proof||proof.work!=='self'||!host.mayDepart(s)||!host.departureClear(s)):
            (!prior||prior.return_request!==null))||!old||old.region!==from||old.visit!==a.visit||!b||old.body!==b||
            !w||!id(w.owner)||!id(w.profile_room)||!active(a.actorId,from,a.visit,from===creek)||!actual(from)||!actual(to)||!geometry()||
            !nativeBody(a.actorId,from,b)||!terrain!.clearDryRetreat(from,b)||
            !absent(a.actorId,to)||blocked(to,FEET[to].foot)||!settledSourceFoot(a.actorId,from,b))
          return reason('need-original-first-loop-proof');
        const sourceWriterPin=host.writers.pinPrivateCreekKilnSouthWriter(a.actorId,from,a.visit,w.profile_room,false,false);
        if(!sourceWriterPin)return reason('need-original-source-writer');
        const p:Passage={actor:a.actorId,from,to,visit:a.visit,request,body:b,writerOwner:w.owner,old,west,proof,sourcePin,
          sourceFrame:pinNativeFrame(from),targetFrame:pinNativeFrame(to),sourceWriterPin,targetWriterPin:null,
          targetPin:null,lease:null,release:null,cleanup:null,target:null,targetMember:null,snapshot:null,
          startingSleep:null,releaseAttempted:false};
        const src=ports[from],dst=ports[to],f=FEET[to].foot,pos=center(f);
        if(!writerAt(p,from,p.visit))return reason('need-original-source-writer');
        if(!p.sourceFrame()||!p.sourcePin()||!settledSourceFoot(p.actor,from,p.body))return reason('need-original-first-loop-proof');
        heldSourceSave=true;
        // Only this synchronous original-source save has a write window.
        writingNative=true;
        try{
          if(!src.room.saveWorldNow('manual')||dawnCreekTransactionState(db)!=='idle'||
              host.nativeSourceCheckpointConfirmed(from)!==true)return heldSouth;
          heldSourceSave=false;
        }finally{writingNative=false;}
        pending=p;
        writingNative=true;
        try{
          db.transaction(()=>{
            if(dawnCreekTransactionState(db)!=='active'||!open()||!currentSession(s,p)||!actual(from)||!actual(to)||
                !geometry()||!p.sourceFrame()||!p.targetFrame()||!p.sourcePin()||
                !nativeBody(p.actor,from,p.body)||!terrain!.clearDryRetreat(from,p.body)||
                !writerAt(p,from,p.visit)||!p.sourceWriterPin(true)||!absent(p.actor,to)||
                !host.otherNativeRoomsEmptyFor(p.actor)||blocked(to,f)||!active(p.actor,from,p.visit,from===creek)||
                db.get('SELECT 1 FROM main.r2_dawn_creek_physical_crossing WHERE '+where+' AND request_id=?',[...key(p.actor),request])||
                (from===creek?(!proof||!host.mayDepart(s)||!host.departureClear(s)||!host.verifiesDepartureInOriginalRoot(s,proof)):
                  origin(p.actor,p.visit)?.return_request!==null)||!p.sourceFrame()||!p.sourcePin()||
                !settledSourceFoot(p.actor,from,p.body))throw Error('Original first-loop source changed');
            p.release=src.room.checkpointVisit(src.store,p.actor);
            host.writers.move(p.actor,from,p.visit,to);
            const target=FEET[to], source=FEET[from],v=p.visit+1;
            if(db.run('UPDATE main.r2_dawn_creek_active_visit SET visit=?,region=?,map=?,foot_x=?,foot_y=? WHERE '+where+
                ' AND visit=? AND region=? AND map=?',[v,to,target.map,...f,...key(p.actor),p.visit,from,source.map]).changes!==1||
                db.run('INSERT INTO main.r2_dawn_creek_physical_crossing'+
                  '(world_save,save_epoch,content_rev,actor,visit,source,destination,old_map,new_map,request_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
                  [...key(p.actor),v,from,to,source.map,target.map,request]).changes!==1)throw Error('Missing first-loop active visit proof');
            if(from===creek){
              if(!proof||db.run('INSERT INTO main.'+loopTable+' VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                  [...key(p.actor),installation,p.visit,p.west,request,null,proof.route,proof.work]).changes!==1)
                throw Error('Missing original first-loop ancestry');
            }else if(db.run('UPDATE main.'+loopTable+' SET return_request=? WHERE '+where+
                ' AND installation=? AND from_visit=? AND return_request IS NULL',[request,...key(p.actor),installation,p.visit-1]).changes!==1)
              throw Error('Missing exact original Kiln South return');
            const lease=host.writers.reserve(p.actor,from,p.visit,to);
            p.lease=lease.restore;
            if(lease.profileRoom!==src.room.id)throw Error('First-loop profile crossed from the wrong room');
            let persisted=false;
            if(dst.room.status===RoomStatus.SLEEPING){
              if(to!==creek||!Number.isFinite(dst.room.lastActivityMs))throw Error('Unproved original room sleep');
              p.startingSleep=dst.room.lastActivityMs;
            }
            const landing:TrustedVisitLanding={
              actorId:p.actor,x:pos.x,y:pos.y,profileRoom:src.room.id,
              holdUncertainGrant(){/* pending stays private until exact readback */},
              check(stage){
                if(dawnCreekTransactionState(db)!=='active'||!open()||!currentSession(s,p)||!writerAt(p,to,v,true)||
                    !p.sourceFrame()||!p.targetFrame()||!p.sourcePin()||!dry(to,f)||!settledSourceFoot(p.actor,from,p.body))return false;
                if(stage==='empty')return absent(p.actor,to)&&!blocked(to,f);
                const q=dst.world.physics.bodies.get(p.actor),member=dst.room.members.get(p.actor);
                if(!q||!member?.connected||q.x!==pos.x||q.y!==pos.y||q.z!==0||q.radius!==RADIUS_PLAYER||
                    (p.target&&p.target!==q)||(p.targetMember&&p.targetMember!==member)||blocked(to,f,q))return false;
                p.target=q;p.targetMember=member;
                if(stage==='written')persisted=true;
                return true;
              },
            };
            const arrived=dst.room.join({userId:p.actor},landing);
            if(!arrived.ok)throw Error('First-loop native join blocked');
            p.snapshot=arrived.snapshot?Uint8Array.from(arrived.snapshot):null;
            p.targetPin=exactSideActor(p.actor,to);
            p.cleanup=dst.room.prepareVisitRemoval(dst.store,p.actor,'cancel-reservation');
            if(!geometry())throw Error('Lost original native first-loop root');
            p.targetWriterPin=host.writers.pinPrivateCreekKilnSouthWriter(p.actor,to,v,src.room.id,true,true);
            if(!persisted||arrived.resumed||!p.snapshot?.length||!targetExact(p,true)||readOutcome(p,true)!=='arrival')
              throw Error('First-loop target snapshot did not read back');
            host.writers.verify(p.actor,to,v);
            if(!geometry()||!p.sourceFrame()||!p.sourcePin()||!nativeBody(p.actor,from,p.body)||
                !targetExact(p,true)||readOutcome(p,true)!=='arrival'||!p.sourceFrame()||!p.sourcePin()||
                !settledSourceFoot(p.actor,from,p.body))
              throw Error('Original first-loop roots changed after writer verification');
          });
        }catch{/* Even an idle connection after a write is not the outcome. */}
        finally{writingNative=false;}
        return settle(p,arrival=>currentSession(s,p,arrival));
      }catch{return pending||heldSourceSave?heldSouth:reason('first-loop-unavailable');}
      finally{running=false;}
    },
  });
}

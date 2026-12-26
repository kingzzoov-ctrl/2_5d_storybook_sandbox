/** Exact single construction window for the original reserved Dawn/Creek
 * pair. Server-only lifetime state, not an admission or durable writer. */
import { SqliteDb,originalFormalClaimIsCurrent,type FormalOriginalFileProof,type SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable } from '../db/r2_native_creek_witness_schema.ts';
import { RoomStatus } from '../db/repo.ts';
import type { Clock } from './anticheat.ts';
import { CREEK_PROTECTED_ADULT } from '../mobs/host.ts';
import { D3_BEAVER_SHORE } from '../sim/r2_creek_beaver_shore.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime } from './room.ts';
import { originalFormalMiddlewareIsCurrent,type OriginalFormalSelectedMiddleware } from './r2_lowlands_trusted_upgrade_bridge.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';

const marker='r2_lowlands_installation_v1';
const markerDdl=`CREATE TABLE ${marker}(
      slot INTEGER PRIMARY KEY CHECK(slot=1),installation TEXT NOT NULL,phase TEXT NOT NULL,
      owner TEXT NOT NULL,world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,content_rev TEXT NOT NULL,
      dawn TEXT NOT NULL,creek TEXT NOT NULL,orchard TEXT
    ) STRICT`;
const constructionBrand=Symbol('original exclusive reserved pair construction');
export type OriginalFormalRoomConstruction=Readonly<{[constructionBrand]:true}>;
export type OriginalFormalVisitConstruction=Readonly<{ticket:OriginalFormalRoomConstruction;dawn:RoomRuntime;creek:RoomRuntime}>;
export type OriginalFormalInstallingReservation=Readonly<{installation:string;domain:FormalDawnCreekDomain;ownerId:string;dawnRoomId:string;creekRoomId:string}>;
type BuildState='reserved'|'creating-dawn'|'writing-dawn-room'|'writing-journal'|'dawn-ready'|'planning-visits'|'writing-visits'|'complete';
type Build={
  readonly raw:SqlConnection;readonly proof:FormalOriginalFileProof;readonly ingress:OriginalFormalSelectedMiddleware;
  readonly reservation:OriginalFormalInstallingReservation;readonly creek:RoomRuntime;
  readonly originalCreekAdult:()=>boolean;state:BuildState;dawn:RoomRuntime|null;
};
type Advance=Readonly<
  {stage:'enter-dawn'|'write-dawn';roomId:string;ownerId:string}|
  {stage:'write-journal';dawn:RoomRuntime}|
  {stage:'finish-journal';dawn:RoomRuntime;ddl:string}|
  {stage:'enter-visits'|'write-visits';dawn:RoomRuntime;creek:RoomRuntime}|
  {stage:'finish-visits';dawn:RoomRuntime;creek:RoomRuntime;ddl:string;crossingDdl:string}
>;
const builds=new WeakMap<OriginalFormalRoomConstruction,Build>();
const consumed=new WeakSet<FormalOriginalFileProof>();
const same=(a:FormalOriginalFileProof['choice'],b:FormalDawnCreekDomain)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

export function originalFormalReservationIsCurrent(raw:SqlConnection,proof:FormalOriginalFileProof,
    ingress:OriginalFormalSelectedMiddleware,p:OriginalFormalInstallingReservation){
  if(!same(proof.choice,p.domain)||p.ownerId!==proof.ownerId||!originalFormalMiddlewareIsCurrent(ingress,raw,p.domain)||
      !originalFormalClaimIsCurrent(raw,proof,false)||!exactOriginalCreekWitnessTable(raw,marker,markerDdl,true,false))return false;
  const rows=raw.all('SELECT * FROM main.'+marker+' LIMIT 2',[]),s=rows[0];
  return rows.length===1&&s?.slot===1&&s.phase==='installing'&&s.installation===p.installation&&s.owner===p.ownerId&&
    s.world_save===p.domain.worldSaveId&&s.save_epoch===p.domain.saveEpoch&&s.content_rev===p.domain.contentRevision&&
    s.dawn===p.dawnRoomId&&s.creek===p.creekRoomId&&s.orchard===null&&raw.isTransactionActive?.()===false;
}
function exactReservation(at:Build){
  return originalFormalReservationIsCurrent(at.raw,at.proof,at.ingress,at.reservation);
}

/** Take the real clock value before any last native proof. The native Room
 * constructor (including its final createRoom timestamp and join token)
 * then cannot reenter through a clock callback. Later references to this
 * room's clock delegate to the original clock, never to a storage timer. */
export function buildWithOriginalFormalRoomClock<T>(
    clock:Clock,checkNativeAfterClock:()=>boolean,construct:(sampledClock:Clock)=>T):T {
  const at=clock.nowMs();
  if(!Number.isSafeInteger(at)||at<0||!checkNativeAfterClock())
    throw Error('Original formal room root changed while sampling its construction clock');
  let constructing=true;
  const staged:Clock=Object.freeze({nowMs:()=>constructing?at:clock.nowMs()});
  try{return construct(staged);}
  finally{constructing=false;}
}

function nativeUnoccupiedRoom(raw:SqlConnection,room:RoomRuntime,id:string,owner:string){
  const store=room.db,world=room.worldSaveHost;
  if(Object.getPrototypeOf(room)!==RoomRuntime.prototype||!(world instanceof WorldSim)||Object.getPrototypeOf(world)!==WorldSim.prototype||!(store instanceof SqliteDb)||
      SqliteDb.prototype.connection.call(store)!==raw||room.id!==id||room.ownerId!==owner||room.status!==RoomStatus.OPEN||
      room.state.roomId!==id||world.roomId!==id||room.members.size||world.playerCount!==0||room.state.players.length||
      room.state.meta.tick!==0||world.frame!==0||world.physics.tickCount!==0)return false;
  const stored=raw.get('SELECT id,owner_id,status,world_tick FROM main.rooms WHERE id=?',[id]);
  return stored?.id===id&&stored.owner_id===owner&&stored.status===RoomStatus.OPEN&&stored.world_tick===0;
}
/** Original Shore attaches its actual protected beaver before this existing
 * Dawn construction site. Absence of players is not absence of all bodies. */
function captureCreekProtectedAdult(room:RoomRuntime):(()=>boolean)|null {
  const world=room.worldSaveHost;
  if(!(world instanceof WorldSim)||Object.getPrototypeOf(world)!==WorldSim.prototype)return null;
  const {physics,mobHost}=world,id=CREEK_PROTECTED_ADULT;
  const animal=mobHost.runtimeOf(id),body=physics.bodies.get(id);
  if(!animal||!body)return null;
  const [x,y]=D3_BEAVER_SHORE.adultHome;
  const current=()=>room.worldSaveHost===world&&world.physics===physics&&world.mobHost===mobHost&&
    world.playerCount===0&&physics.bodies.size===1&&physics.bodies.get(id)===body&&
    mobHost.runtimeOf(id)===animal&&animal.alive&&animal.def.id==='mob_beaver'&&body.id===id&&
    body.x===x+.5&&body.y===y+.5&&body.z===0&&Math.hypot(animal.x-body.x,animal.y-body.y)<.01;
  return current()?current:null;
}
function nativePair(at:Build,placed:boolean){
  const p=at.reservation,raw=at.raw,rows=raw.all('SELECT id,owner_id FROM main.rooms LIMIT 3',[]);
  if(rows.length!==(placed?2:1)||!nativeUnoccupiedRoom(raw,at.creek,p.creekRoomId,p.ownerId)||!at.originalCreekAdult()||
      raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])!==undefined)return false;
  return !placed?!at.dawn:at.dawn!==null&&at.dawn!==at.creek&&at.dawn.worldSaveHost!==at.creek.worldSaveHost&&
    nativeUnoccupiedRoom(raw,at.dawn,p.dawnRoomId,p.ownerId)&&
    at.dawn.worldSaveHost instanceof WorldSim&&at.dawn.worldSaveHost.physics.bodies.size===0;
}

/** The original visit SQL also installs the original physical crossings
 * table, whose two scoped UNIQUE keys make two SQLite autoindexes. */
function exactEmptyPhysicalCrossings(raw:SqlConnection,ddl:string) {
  const name='r2_dawn_creek_physical_crossing',one='sqlite_autoindex_'+name+'_1',two='sqlite_autoindex_'+name+'_2';
  const listed=raw.all("PRAGMA main.table_list('"+name+"')",[]),t=listed[0];
  const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
    [name,name]);
  const normalized=(v:string)=>v.replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ').replace(/\r\n/g,'\n').trim();
  return listed.length===1&&t?.schema==='main'&&t.name===name&&t.type==='table'&&t.strict===1&&t.wr===0&&
    rows.length===3&&rows.some(r=>r.type==='table'&&r.name===name&&r.tbl_name===name&&
      typeof r.sql==='string'&&normalized(r.sql)===normalized(ddl))&&
    [one,two].every(index=>rows.some(r=>r.type==='index'&&r.name===index&&r.tbl_name===name&&r.sql===null))&&
    raw.get('SELECT 1 FROM main.'+name+' LIMIT 1',[])===undefined;
}

/** Must follow the real original outer reservation commit and already
 * constructed Creek asset. A file-owner claim alone cannot open a window. */
export function buildOriginalFormalRoomPair<T>(raw:SqlConnection,proof:FormalOriginalFileProof,
    ingress:OriginalFormalSelectedMiddleware,p:OriginalFormalInstallingReservation,creek:RoomRuntime,
    construct:(ticket:OriginalFormalRoomConstruction)=>T):T {
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(p.installation)||
      !/^r2:dawn:[A-Za-z0-9._-]{1,88}$/.test(p.dawnRoomId)||!/^r2:creek:[A-Za-z0-9._-]{1,88}$/.test(p.creekRoomId)||
      consumed.has(proof))throw Error('No original formal reserved two-room construction');
  const reservation=Object.freeze({...p,domain:Object.freeze({...p.domain})});
  const originalCreekAdult=captureCreekProtectedAdult(creek);
  if(!originalCreekAdult)throw Error('Original native Creek protected adult not found at its first shore foot');
  const record:Build={raw,proof,ingress,reservation,creek,originalCreekAdult,state:'reserved',dawn:null};
  if(!exactReservation(record)||!nativePair(record,false)||!exactReservation(record))
    throw Error('No committed original formal installing reservation and native Creek');
  consumed.add(proof);
  const ticket:OriginalFormalRoomConstruction=Object.freeze({[constructionBrand]:true as const});
  builds.set(ticket,record);
  try{
    const result=construct(ticket);
    if(record.state!=='complete'||!exactReservation(record)||!nativePair(record,true)||!exactReservation(record))
      throw Error('Unconfirmed original formal completed two-room construction');
    return result;
  }finally{builds.delete(ticket);}
}

/** Actual old writer calls only. Stage moves forward exactly once and the
 * full native physical pair is required for the visit installer. */
export function advanceOriginalFormalRoomConstruction(raw:SqlConnection,domain:FormalDawnCreekDomain,
    ticket:OriginalFormalRoomConstruction,op:Advance):boolean {
  try{
    const at=builds.get(ticket);
    if(!at||at.raw!==raw||!same(at.reservation.domain,domain)||!exactReservation(at))return false;
    const p=at.reservation;
    if(op.stage==='enter-dawn'||op.stage==='write-dawn'){
      if(op.roomId!==p.dawnRoomId||op.ownerId!==p.ownerId||!nativePair(at,false)||!exactReservation(at))return false;
      if(op.stage==='enter-dawn'&&at.state==='reserved'){at.state='creating-dawn';return true;}
      if(op.stage==='write-dawn'&&at.state==='creating-dawn'){at.state='writing-dawn-room';return true;}
      return false;
    }
    if(op.stage==='write-journal'){
      if(at.state!=='writing-dawn-room'||at.dawn!==null||!nativeUnoccupiedRoom(raw,op.dawn,p.dawnRoomId,p.ownerId))return false;
      at.dawn=op.dawn;
      if(!nativePair(at,true)||!exactReservation(at))return false;
      at.state='writing-journal';
      return true;
    }
    if(!('dawn' in op)||at.dawn!==op.dawn||!nativePair(at,true)||!exactReservation(at))return false;
    if(op.stage==='finish-journal'){
      if(at.state!=='writing-journal'||
          !exactOriginalCreekWitnessTable(raw,'r2_dawn_opening_v1',op.ddl,true,true)||
          raw.get('SELECT 1 FROM main.r2_dawn_opening_v1 LIMIT 1',[])!==undefined||!exactReservation(at))return false;
      at.state='dawn-ready';return true;
    }
    if(!('creek' in op)||at.creek!==op.creek)return false;
    if(op.stage==='enter-visits'&&at.state==='dawn-ready'){at.state='planning-visits';return true;}
    if(op.stage==='write-visits'&&at.state==='planning-visits'){at.state='writing-visits';return true;}
    if(op.stage==='finish-visits'&&at.state==='writing-visits'&&
        exactOriginalCreekWitnessTable(raw,'r2_dawn_creek_active_visit',op.ddl,true,true)&&
        raw.get('SELECT 1 FROM main.r2_dawn_creek_active_visit LIMIT 1',[])===undefined&&
        exactEmptyPhysicalCrossings(raw,op.crossingDdl)&&exactReservation(at)){
      at.state='complete';return true;
    }
    return false;
  }catch{return false;}
}

/** Dedicated private Orchard file ownership and same-root terminal cut.
 * A file stamp proves neither prior travel nor a currently playable seat.
 * No room, endpoint, timer or old-save migration is installed here. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import { ORCHARD_OWN_LOCAL_EDITION,ORCHARD_OWN_LOCAL_VISIT,originalOrchardPhoneRef }
  from '../../../shared/types/r2_original_orchard_private_play.ts';
import { openOriginalOrchardPrivateNativeRoot,R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER as marker,
  R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,SqliteDb,hasOriginalNodeSqliteAdapter,
  isOriginalOrchardPrivateNativeRaw,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from './driver.sqlite.ts';
import { checksumOf,createUser,MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,observePlayerLedger,readSchemaSql,RoomStatus,type Row } from './repo.ts';
import { WorldSim,type OriginalOrchardPersonalFullClock } from '../sim/world_sim.ts';
import { isOriginalOrchardPersonalFullWorld } from '../world/r2_orchard_personal_full_geometry.ts';
import { RoomRuntime } from '../net/room.ts';
import { readPrivateOrchardCropImage } from '../net/r2_orchard_private_crop_checkpoint.ts';

type Phase='idle'|'active';
type State='installing'|'live'|'terminal';
type Act='capture'|'resume';
const brand=Symbol('explicit private owner-local Orchard file');
export type OriginalOrchardPrivateFile=Readonly<{[brand]:true}>;
type Identity=Readonly<{ownerId:string;roomId:string;worldSaveId:string;saveEpoch:string;bindingDigest:string}>;
type Source=Readonly<Identity&{installation:string;mode:'create'|'reopen';path:string}>;
type Choice=Readonly<Identity&{edition:typeof ORCHARD_OWN_LOCAL_EDITION;path:string}&(
  {mode:'create';displayName:string;nowMs:number}|{mode:'reopen';installation:string})>;
const cuts=['terrain','player','arrival','crops','residents','chapter','production'] as const;
type Section=typeof cuts[number];
export type OriginalOrchardOwnClosedCut=Readonly<{frame:number;sections:Readonly<Record<Section,string>>}>;
type Header=Readonly<{installation:string;state:State;boot:string;frame:number|null;capsule:string|null;checksum:string|null}>;
type FileView=Readonly<Identity&{raw:SqlConnection;installation:string;current(phase:Phase):boolean;terminalConfirmed():boolean;
  ownsWorld(world:object):boolean;ownsRoom(room:RoomRuntime,world:object):boolean;createWorld():WorldSim|null;
  installingRoomCurrent(room:RoomRuntime,world:WorldSim,phase:Phase):boolean}>;
const selected=new WeakMap<OriginalOrchardPrivateFile,FileView>();
const issuedWorlds=new WeakMap<WorldSim,OriginalOrchardPrivateFile>();
type BornWorld=ReturnType<typeof WorldSim.createOriginalOrchardPersonalFullWorld>;
export const ORIGINAL_ORCHARD_PRIVATE_TERRAIN_SECTION='orchard-personal-full-native-terrain@1';
const activeWorldRoots=new WeakMap<object,Readonly<{world:WorldSim;raw:SqlConnection;operation:Act;current():boolean;
  born:BornWorld;terrain:string|null;crops:string|null;installation:string;ownerId:string;
  ownerBody():Readonly<{body:object;native():boolean}>|null;ownerBag():string|null}>>();
/** Observes one selected active native cut only. It cannot mint a cut or
 * turn a restored world into an active seat. */
export function ownsOriginalOrchardPrivateWorldRoot(token:object,operation:Act,world:object,raw?:SqlConnection):boolean {
  const r=activeWorldRoots.get(token);
  return r?.world===world&&(raw===undefined||r.raw===raw)&&r.operation===operation&&r.current();
}
/** Read the actual selected clock through the same original private token;
 * no standalone issuer, clock holder or generic World setter is exported. */
export function readOriginalOrchardPrivateClockRoot(token:object,operation:Act,world:WorldSim,raw:SqlConnection) {
  const r=activeWorldRoots.get(token);
  if(!r||r.born.world!==world||!ownsOriginalOrchardPrivateWorldRoot(token,operation,world,raw))return null;
  return r.born.read();
}

/** Only the immutable terrain section from this very terminal cut may drive
 * the birth-only unpublished clock. No caller-selected time or weather. */
export function restoreOriginalOrchardPrivateClockRoot(token:object,world:WorldSim,raw:SqlConnection,section:unknown):boolean {
  try {
    const r=activeWorldRoots.get(token);
    if(!r||r.born.world!==world||typeof section!=='string'||section!==r.terrain||
       !ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw))return false;
    const s:unknown=JSON.parse(section);
    if(!Array.isArray(s)||s.length!==9||s[0]!==ORIGINAL_ORCHARD_PRIVATE_TERRAIN_SECTION||s[1]!==world.roomId||
       !frameNo(s[2])||typeof s[3]!=='number'||!Number.isFinite(s[3])||s[3]<0||s[3]>=24||
       !frameNo(s[4])||typeof s[5]!=='number'||!Number.isFinite(s[5])||s[5]<0||s[5]>=1||
       (s[6]!=='CLEAR'&&s[6]!=='RAIN'&&s[6]!=='STORM')||JSON.stringify(s)!==section)return false;
    const saved:OriginalOrchardPersonalFullClock=Object.freeze({frame:s[2],hour:s[3],dayIndex:s[4],dayFraction:s[5],weather:s[6]});
    return ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw)&&r.born.restoreSelected(saved)&&
      ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw);
  }catch{return false;}
}

/** The genuine still-terminal file, the exact original native body and
 * the unchanged full crop section are mandatory. Never accept caller-made
 * cells or mint a projection token on another existing World. */
export function restoreOriginalOrchardPrivateCropRoot(token:object,world:WorldSim,raw:SqlConnection,section:unknown) {
  try{
    const r=activeWorldRoots.get(token);
    if(!r||r.born.world!==world||typeof section!=='string'||section!==r.crops||
       !ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw)||!r.born.restored()||r.born.cropsRestored())
      return null;
    const image=readPrivateOrchardCropImage(section),owner=r.ownerBody();
    if(!image||!owner||image.installation!==r.installation||image.room!==world.roomId||image.actor!==r.ownerId||
       image.visit!==ORCHARD_OWN_LOCAL_VISIT||image.frame!==world.frame)return null;
    const current=()=>{
      return r.ownerBag()===image.bag&&
        owner.native()&&r.ownerBody()?.body===owner.body&&world.frame===image.frame&&
        ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw);
    };
    if(!current())return null;
    const result=r.born.restoreCrops(image.crops.cells);
    return result!==null&&r.born.cropsRestored()&&current()?result:null;
  }catch{return null;}
}

export function readOriginalOrchardPrivateFile(file:OriginalOrchardPrivateFile):FileView|null {
  return selected.get(file)??null;
}
const qualified='main.'+marker,globalTag='main.'+regional;
const regionalDDL='CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const ownerDDL='CREATE TABLE '+marker+' ('+
  'slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, installation TEXT NOT NULL, owner_id TEXT NOT NULL, '+
  'room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, binding_digest TEXT NOT NULL, '+
  'device TEXT NOT NULL, inode TEXT NOT NULL, state TEXT NOT NULL, boot TEXT NOT NULL, frame INTEGER, capsule TEXT, checksum TEXT, '+
  "CHECK((state IN ('installing','live') AND frame IS NULL AND capsule IS NULL AND checksum IS NULL) OR "+
  "(state='terminal' AND frame>=0 AND frame IS NOT NULL AND capsule IS NOT NULL AND checksum IS NOT NULL))) STRICT";
const MAX_BYTES=8*1024*1024;
// These are the ordinary opening connection policy, not table definitions.
const normalBaselinePragmas=[
  'PRAGMA journal_mode = WAL;', 'PRAGMA synchronous = NORMAL;', 'PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;', 'PRAGMA temp_store = MEMORY;', 'PRAGMA cache_size = -16000;',
].join('\n');
const validKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,120}$/.exec(x)?.[0]===x;
const validRoom=(x:unknown):x is string=>typeof x==='string'&&/^r2:orchard:[A-Za-z0-9._-]{1,88}$/.exec(x)?.[0]===x;
const frameNo=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const digest=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.exec(x)?.[0]===x;
function checksum(id:Source,boot:string,frame:number,capsule:string) {
  return createHash('sha256').update(JSON.stringify([ORCHARD_OWN_LOCAL_EDITION,id.installation,id.ownerId,id.roomId,
    id.worldSaveId,id.saveEpoch,id.bindingDigest,boot,ORCHARD_OWN_LOCAL_VISIT,frame,capsule])).digest('hex');
}
function terminalCut(frame:number,raw:string):OriginalOrchardOwnClosedCut|null {
  try{
    if(!frameNo(frame)||Buffer.byteLength(raw,'utf8')>MAX_BYTES||Buffer.from(raw,'utf8').toString('utf8')!==raw)return null;
    const j:unknown=JSON.parse(raw);
    if(!Array.isArray(j)||j.length!==cuts.length+1||j[0]!==frame||JSON.stringify(j)!==raw||
       !j.slice(1).every(section=>typeof section==='string'&&section.length>0))return null;
    const sections=Object.freeze(Object.fromEntries(cuts.map((k,i)=>[k,j[i+1]]))) as OriginalOrchardOwnClosedCut['sections'];
    return Object.freeze({frame,sections});
  }catch{return null;}
}
function exactCut(cut:OriginalOrchardOwnClosedCut) {
  if(!cut||!frameNo(cut.frame)||!cut.sections||!cuts.every(k=>Object.hasOwn(cut.sections,k))||
     Object.keys(cut.sections).length!==cuts.length)return null;
  const capsule=JSON.stringify([cut.frame,...cuts.map(k=>cut.sections[k])]);
  return terminalCut(cut.frame,capsule)?capsule:null;
}
function schemaIsExact(s:readonly Row[],m:readonly Row[]){
  const matches=(n:string,ddl:string)=>s.some(r=>r.type==='table'&&r.name===n&&r.tbl_name===n&&r.sql===ddl);
  return s.length===2&&matches(marker,ownerDDL)&&matches(regional,regionalDDL)&&m.length===1&&
    m[0]?.singleton===1&&m[0]?.map_version===ORCHARD_OWN_LOCAL_EDITION;
}
function header(id:Source,rows:readonly Row[],physical:Readonly<{device:string;inode:string}>):Header|null{
  const r=rows[0];
  if(rows.length!==1||r?.slot!==1||r.edition!==ORCHARD_OWN_LOCAL_EDITION||r.installation!==id.installation||
     r.owner_id!==id.ownerId||r.room_id!==id.roomId||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||
     r.binding_digest!==id.bindingDigest||r.device!==physical.device||r.inode!==physical.inode||!originalOrchardPhoneRef(r.boot))return null;
  if(r.state==='live'||r.state==='installing'){
    if(r.frame!==null||r.capsule!==null||r.checksum!==null)return null;
    return Object.freeze({state:r.state,installation:id.installation,boot:r.boot,frame:null,capsule:null,checksum:null});
  }
  if(r.state!=='terminal'||!frameNo(r.frame)||typeof r.capsule!=='string'||!digest(r.checksum)||
     !terminalCut(r.frame,r.capsule)||checksum(id,r.boot,r.frame,r.capsule)!==r.checksum)return null;
  return Object.freeze({state:'terminal',installation:id.installation,boot:r.boot,frame:r.frame,capsule:r.capsule,checksum:r.checksum});
}
function same(a:Header|null,b:Header|null){
  return !!a&&!!b&&a.installation===b.installation&&a.state===b.state&&a.boot===b.boot&&
    a.frame===b.frame&&a.capsule===b.capsule&&a.checksum===b.checksum;
}

/** Explicit server-side file. Reopen needs the original installation ID
 * and a clean terminal cut in the same physical local file. */
export function selectOriginalOrchardPrivateFile(input:Choice) {
  const cfg=Object.freeze({...input});
  if(cfg.edition!==ORCHARD_OWN_LOCAL_EDITION||!validKey(cfg.ownerId)||!validRoom(cfg.roomId)||
     !validKey(cfg.worldSaveId)||!validKey(cfg.saveEpoch)||!digest(cfg.bindingDigest)||
     (cfg.mode==='create'?(!frameNo(cfg.nowMs)||typeof cfg.displayName!=='string'||!cfg.displayName||
       cfg.displayName.length>120):cfg.mode!=='reopen'||!originalOrchardPhoneRef(cfg.installation)))
    throw Error('Explicit owner-local Orchard installation is required');
  const id:Source=Object.freeze({ownerId:cfg.ownerId,roomId:cfg.roomId,worldSaveId:cfg.worldSaveId,
    saveEpoch:cfg.saveEpoch,bindingDigest:cfg.bindingDigest,mode:cfg.mode,path:cfg.path,
    installation:cfg.mode==='create'?randomUUID():cfg.installation});
  const boot=randomUUID(),originalDDL=readSchemaSql(),baselineChecksum=checksumOf(originalDDL);
  const baseDDL=originalDDL.replace(/\r\n/g,'\n');
  if(baseDDL.split(normalBaselinePragmas).length!==2)throw Error('Original native baseline connection block changed');
  let terminalBefore:Header|null=null;
  const host=openOriginalOrchardPrivateNativeRoot({path:id.path,mode:id.mode,
    readSelectedTerminal(schema,r,rows,physical){
      const found=schemaIsExact(schema,r)?header(id,rows,physical):null;
      if(found?.state!=='terminal'||(terminalBefore!==null&&!same(terminalBefore,found)))return false;
      terminalBefore=found;return true;
    },
  });
  const {raw,db,physical}=host;
  const file:OriginalOrchardPrivateFile=Object.freeze({[brand]:true as const});
  let currentHeader:Header|null=null,held=false,closed=false,working=false,preparedCold:Header|null=null;
  let active:Readonly<{token:object;op:Act;before:Header}>|null=null;
  // A failed unpublished read-only reopen may release its own physical
  // handle only if it has never attempted the potential live-publication
  // transaction and its entire original native before image is still exact.
  type ColdAbortImage=Readonly<{header:Header;counters:readonly number[];rows:string}>;
  let coldAbortBefore:ColdAbortImage|null=null,coldPublicationAttempted=false;
  let ownWorld:WorldSim|null=null,ownRoom:RoomRuntime|null=null,born:BornWorld|null=null;
  function worldMatches(w:WorldSim) {
    return w.roomId===id.roomId&&isOriginalOrchardPersonalFullWorld(w);
  }
  function roomMatches(room:RoomRuntime,w:WorldSim){
    const store=room.db;
    return Object.getPrototypeOf(room)===RoomRuntime.prototype&&room.worldSaveHost===w&&room.id===id.roomId&&
      room.state.roomId===id.roomId&&room.ownerId===id.ownerId&&store instanceof SqliteDb&&
      SqliteDb.prototype.connection.call(store)===raw;
  }
  function pinRoom(room:RoomRuntime,w:WorldSim){
    if(born?.world!==w||!roomMatches(room,w)||!worldMatches(w)||ownRoom!==null&&ownRoom!==room||
       ownWorld!==null&&ownWorld!==w||issuedWorlds.has(w)&&issuedWorlds.get(w)!==file)return false;
    ownWorld=w;ownRoom=room;issuedWorlds.set(w,file);return true;
  }
  function ownsWorld(w:object){
    const actual=ownWorld;
    return actual!==null&&actual===w&&issuedWorlds.get(actual)===file&&worldMatches(actual)&&
      ownRoom!==null&&roomMatches(ownRoom,actual);
  }
  function ownsRoom(room:RoomRuntime,w:object){return ownRoom===room&&ownsWorld(w);}
  function ownerBody(w:WorldSim){
    const room=ownRoom;
    if(!room||!ownsRoom(room,w)||room.members.size!==1||!room.db)return null;
    const body=w.physics.bodies.get(id.ownerId),p=w.exportPlayerSnapshots();
    const native=RoomRuntime.prototype.pinOriginalDetachedLowlandsActor.call(room,room.db,w,id.ownerId);
    return w.playerCount===1&&body?.id===id.ownerId&&p.length===1&&p[0]?.userId===id.ownerId&&
      native?.()===true?Object.freeze({body,native}):null;
  }
  // Crop materialization independently checks the native hot/cold whole
  // owner ledger, not just an equal stored digest or a current body.
  function ownerBag(w:WorldSim){
    const room=ownRoom;
    if(!room||!ownsRoom(room,w)||room.db!==db)return null;
    const warm=room.exportPlayerLedgers().get(id.ownerId),saved=observePlayerLedger(db,id.ownerId);
    if(!warm||(saved.kind!=='canonical-empty'&&saved.kind!=='canonical-positive')||
       warm.total!==saved.ledger.total||warm.counts.size!==saved.ledger.counts.size||
       [...warm.counts].some(([item,n])=>saved.ledger.counts.get(item)!==n))return null;
    const inv=raw.get('SELECT inventory_json FROM main.users WHERE id=?',[id.ownerId])?.inventory_json;
    return typeof inv==='string'?createHash('sha256').update(inv).digest('hex'):null;
  }
  const installationHeader=Object.freeze({installation:id.installation,boot,state:'installing' as const,
    frame:null,capsule:null,checksum:null});
  const liveHeader=Object.freeze({...installationHeader,state:'live' as const});
  function observedNativeHeader(inside:boolean){
    if(closed||!host.current(inside))return null;
    try{
      const tags=[regional,marker];
      const schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
        'WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...tags,...tags]);
      if(schema.length!==2||!schemaIsExact(schema,raw.all('SELECT * FROM '+globalTag+' LIMIT 2',[])))return null;
      const r=header(id,raw.all('SELECT * FROM '+qualified+' LIMIT 2',[]),physical);
      return r&&host.current(inside)?r:null;
    }catch{return null;}
  }
  function observed(inside:boolean){
    return held?null:observedNativeHeader(inside);
  }
  function ownerPresent(){
    const rows=raw.all('SELECT id FROM main.users LIMIT 2',[]);
    const migrations=raw.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version=? OR name=?',
      [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME]);
    return rows.length===1&&rows[0]?.id===id.ownerId&&migrations.length===1&&
      migrations[0]?.version===MIGRATION_BASELINE_VERSION&&migrations[0].name===MIGRATION_BASELINE_NAME&&
      migrations[0].checksum===baselineChecksum;
  }
  function roomPresent(){
    const rows=raw.all('SELECT id,owner_id FROM main.rooms LIMIT 2',[]);
    return rows.length===1&&rows[0]?.id===id.roomId&&rows[0]?.owner_id===id.ownerId;
  }
  function matches(before:Header,inside:boolean,room:boolean){
    try{return same(before,observed(inside))&&ownerPresent()&&(!room||roomPresent())&&same(before,observed(inside));}
    catch{return false;}
  }
  function noNativeWrites(){
    return [raw.get('SELECT total_changes() AS changes',[])?.changes,
      raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('PRAGMA main.data_version',[])?.data_version];
  }
  function cleanAbortIdle(){
    try{
      return !closed&&!working&&active===null&&Object.getPrototypeOf(db)===SqliteDb.prototype&&
        db.close===SqliteDb.prototype.close&&db.connection===SqliteDb.prototype.connection&&
        SqliteDb.prototype.connection.call(db)===raw&&isOriginalOrchardPrivateNativeRaw(raw)&&
        hasOriginalNodeSqliteAdapter(raw)&&raw.nativeTransactionStatusSupported===true&&
        raw.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(raw)===false&&
        host.current(false)&&readOriginalNodeSqliteNativeTransactionActive(raw)===false;
    }catch{return false;}
  }
  function encodeAbortRows(groups:readonly (readonly Row[])[]):string|null{
    // Exact local SQLite bytes and values, not an inferred bag/room summary.
    const image:unknown[]=[];
    for(const rows of groups){
      const group:unknown[]=[];
      for(const row of rows){
        const fields:unknown[]=[];
        for(const key of Object.keys(row).sort()){
          const value=row[key];
          if(value instanceof Uint8Array)fields.push([key,'blob',Buffer.from(value).toString('base64')]);
          else if(value===null||typeof value==='string'||typeof value==='number'&&Number.isFinite(value))
            fields.push([key,'scalar',value]);
          else return null;
        }
        group.push(fields);
      }
      image.push(group);
    }
    return createHash('sha256').update(JSON.stringify(image)).digest('hex');
  }
  function readColdAbortImage(before:Header):ColdAbortImage|null{
    try{
      if(id.mode!=='reopen'||coldPublicationAttempted||currentHeader!==before||before.state!=='terminal'||
         !same(before,terminalBefore)||!cleanAbortIdle()||!same(before,observedNativeHeader(false))||
         !ownerPresent()||!roomPresent()||(ownRoom===null)!==(ownWorld===null)||
         ownRoom!==null&&ownWorld!==null&&!ownsRoom(ownRoom,ownWorld))return null;
      const counters=noNativeWrites();
      if(!counters.every(frameNo))return null;
      const owners=raw.all('SELECT * FROM main.users ORDER BY id COLLATE BINARY LIMIT 2',[]),
        rooms=raw.all('SELECT * FROM main.rooms ORDER BY id COLLATE BINARY LIMIT 2',[]),
        players=raw.all('SELECT * FROM main.room_players ORDER BY room_id COLLATE BINARY,user_id COLLATE BINARY LIMIT 2',[]),
        equipment=raw.all('SELECT * FROM main.player_equipment_state ORDER BY user_id COLLATE BINARY LIMIT 2',[]);
      const roomRow=rooms[0],playerRow=players[0],gearRow=equipment[0];
      if(owners.length!==1||owners[0]?.id!==id.ownerId||rooms.length!==1||!roomRow||roomRow.id!==id.roomId||
         roomRow.owner_id!==id.ownerId||roomRow.status!==RoomStatus.CLOSED||
         players.length!==1||!playerRow||playerRow.room_id!==id.roomId||playerRow.user_id!==id.ownerId||
         !(playerRow.snapshot_blob instanceof Uint8Array)||playerRow.snapshot_blob.length===0||
         equipment.length!==1||!gearRow||gearRow.user_id!==id.ownerId||typeof gearRow.equipment_json!=='string')return null;
      const schema=raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY name COLLATE BINARY,type COLLATE BINARY',[]),
        migrations=raw.all('SELECT * FROM main.schema_migrations ORDER BY version',[]);
      const rows=encodeAbortRows([owners,rooms,players,equipment,schema,migrations]);
      if(rows===null||!same(before,observedNativeHeader(false))||!ownerPresent()||!roomPresent()||
         !cleanAbortIdle()||!noNativeWrites().every((n,i)=>n===counters[i]))return null;
      return Object.freeze({header:before,counters:Object.freeze([...counters]),rows});
    }catch{return null;}
  }
  try{
    if(cfg.mode==='create'){
      // The ordinary/old Lowlands refusal tags are the first actual write.
      raw.transaction(()=>{
        if(!host.current(true)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
          throw Error('The new Orchard file is not vacant inside its root');
        raw.exec(regionalDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        raw.exec(ownerDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(raw.run('INSERT INTO '+globalTag+' VALUES(1,?)',[ORCHARD_OWN_LOCAL_EDITION]).changes!==1||
           raw.run('INSERT INTO '+qualified+
             " VALUES(1,?,?,?,?,?,?,?,?,?,'installing',?,NULL,NULL,NULL)",[ORCHARD_OWN_LOCAL_EDITION,id.installation,
             id.ownerId,id.roomId,id.worldSaveId,id.saveEpoch,id.bindingDigest,physical.device,physical.inode,boot]).changes!==1||
           !same(installationHeader,observed(true)))throw Error('New Orchard physical file identity was not reserved');
      });
      if(!same(installationHeader,observed(false)))throw Error('Unconfirmed new Orchard file identity');
      raw.transaction(()=>{
        if(!same(installationHeader,observed(true))||raw.all('SELECT name FROM main.sqlite_schema LIMIT 3',[]).length!==2)
          throw Error('Selected Orchard is not a fresh native baseline');
        // DDL/metadata are original bytes and checksum. The ordinary
        // connection PRAGMAs would replace this new file's DELETE/FULL.
        raw.exec(baseDDL.replace(normalBaselinePragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,
          checksum:baselineChecksum,applied_at:cfg.nowMs});
        createUser(db,{id:id.ownerId,displayName:cfg.displayName,nowMs:cfg.nowMs});
        if(!matches(installationHeader,true,false))throw Error('Selected Orchard original baseline was not established');
      });
      if(!matches(installationHeader,false,false)||raw.get('SELECT 1 FROM main.rooms LIMIT 1',[])!==undefined)
        throw Error('New Orchard owner baseline is not pristine');
      currentHeader=installationHeader;
    }else{
      const before=observed(false);
      if(before?.state!=='terminal'||!same(terminalBefore,before)||!matches(before,false,true))
        throw Error('The original Orchard file cut no longer belongs to this owner and room');
      currentHeader=before;
      coldAbortBefore=readColdAbortImage(before);
    }
  }catch(error){
    try{db.close();}catch{/* Keep the new file quarantined. */}
    throw error;
  }
  const current=(phase:Phase)=>{
    const r=currentHeader;
    return r?.state==='live'&&matches(r,phase==='active',true);
  };
  const terminalConfirmed=()=>{
    const r=currentHeader;
    return !working&&r?.state==='terminal'&&matches(r,false,true);
  };
  function coldCurrent(phase:Phase){
    const r=currentHeader;
    return id.mode==='reopen'&&r?.state==='terminal'&&matches(r,phase==='active',true);
  }
  function inWorldRoot<T>(before:Header,op:Act,world:WorldSim,run:(token:object)=>T):T {
    const expected=born;
    if(active!==null||expected===null||expected.world!==world||!ownsWorld(world))throw Error('Changed original Orchard WorldSim during owner checkpoint');
    const sections=op==='resume'&&before.frame!==null&&before.capsule!==null?
      terminalCut(before.frame,before.capsule)?.sections??null:null;
    const terrain=sections?.terrain??null,crops=sections?.crops??null;
    if(op==='resume'&&(terrain===null||crops===null))throw Error('Missing selected terminal Orchard cut');
    const token=Object.freeze({});
    active=Object.freeze({token,op,before});
    activeWorldRoots.set(token,Object.freeze({world,raw,operation:op,born:expected,terrain,crops,
      installation:id.installation,ownerId:id.ownerId,ownerBody:()=>ownerBody(world),ownerBag:()=>ownerBag(world),
      current:()=>ownsWorld(world)&&ownsRoot(token,op)}));
    try{return run(token);}
    finally{activeWorldRoots.delete(token);active=null;}
  }
  function noWriteRestore(before:Header,cut:OriginalOrchardOwnClosedCut,world:WorldSim,
      restore:(token:object,cut:OriginalOrchardOwnClosedCut)=>boolean){
    const saved=noNativeWrites();
    return inWorldRoot(before,'resume',world,token=>saved.every(frameNo)&&ownsRoot(token,'resume')&&
      restore(token,cut)===true&&world.frame===cut.frame&&ownsRoot(token,'resume')&&noNativeWrites().every((n,i)=>n===saved[i]));
  }
  function ownsRoot(token:object,op:Act){
    const a=active;
    return working&&a?.token===token&&a.op===op&&matches(a.before,true,true);
  }
  function change(previous:Header,next:Header) {
    const n=raw.run('UPDATE '+qualified+' SET state=?,boot=?,frame=?,capsule=?,checksum=? WHERE slot=1 AND state=? AND boot=? '+
      'AND frame IS ? AND capsule IS ? AND checksum IS ?',
      [next.state,next.boot,next.frame,next.capsule,next.checksum,previous.state,previous.boot,previous.frame,previous.capsule,previous.checksum]).changes;
    return n===1&&matches(next,true,true);
  }
  function transact(before:Header,operation:()=>Header|null) {
    if(held||closed||working||currentHeader!==before||!matches(before,false,true))return false;
    // This is the actual potentially writing cold publication path, not
    // prepareResume's read-only native preflight. Once it is entered,
    // preserve quarantine even if the eventual marker write was not
    // reached or an observed transaction happened to change zero rows.
    if(id.mode==='reopen'&&before.state==='terminal'){
      coldPublicationAttempted=true;coldAbortBefore=null;
    }
    working=true;
    try{
      const applied=raw.transaction(()=>{
        if(!matches(before,true,true))throw Error('The selected Orchard file root changed');
        const next=operation();
        if(!next||!change(before,next))throw Error('The selected Orchard file cut was not applied');
        return next;
      });
      if(!matches(applied,false,true)){held=true;return false;}
      currentHeader=applied;
      return true;
    }catch{held=true;return false;}
    finally{active=null;working=false;}
  }
  /** One unpublished original World, obtainable only from the genuine
   * selected File view. Its separate birth clock control never escapes A. */
  function createWorld():WorldSim|null {
    const header=currentHeader;
    if(born||held||closed||working||!header||
       (id.mode==='create'?header.state!=='installing'||!matches(header,false,false):
        header.state!=='terminal'||!matches(header,false,true)))return null;
    born=WorldSim.createOriginalOrchardPersonalFullWorld(id.roomId);
    return born.world;
  }
  /** Read-only authentication for the original fresh leaves before the
   * actual Room is finally pinned. No separate World birth, install root,
   * writer token or permission is issued here. */
  function installingRoomCurrent(room:RoomRuntime,world:WorldSim,phase:Phase):boolean {
    try{
      return (phase==='idle'||phase==='active')&&id.mode==='create'&&currentHeader===installationHeader&&
        born?.world===world&&roomMatches(room,world)&&worldMatches(world)&&
        (ownRoom===null?ownWorld===null&&!issuedWorlds.has(world):ownsRoom(room,world))&&
        room.members.size===0&&world.playerCount===0&&world.physics.bodies.size===0&&world.frame===0&&
        matches(installationHeader,phase==='active',true)&&born?.world===world&&roomMatches(room,world);
    }catch{return false;}
  }
  selected.set(file,Object.freeze({raw,installation:id.installation,ownerId:id.ownerId,roomId:id.roomId,
    worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,bindingDigest:id.bindingDigest,current,terminalConfirmed,
    ownsWorld,ownsRoom,createWorld,installingRoomCurrent}));

  return Object.freeze({
    file,db,raw,mode:id.mode,installation:id.installation,ownerId:id.ownerId,roomId:id.roomId,
    worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,current,ownsRoot,terminalConfirmed,coldCurrent,createWorld,
    /** Fresh installers can only use this same pristine selected file. */
    installingCurrent:(phase:Phase)=>currentHeader===installationHeader&&matches(installationHeader,phase==='active',false),
    /** Installers mounted the sole original room; this only publishes the file role. */
    sealFreshAfterNativeMount(room:RoomRuntime,world:WorldSim,validate:(phase:Phase)=>boolean){
      if(id.mode!=='create'||currentHeader!==installationHeader||!matches(installationHeader,false,true)||
         !pinRoom(room,world)||room.members.size!==0||world.frame!==0||world.playerCount!==0||validate('idle')!==true)return false;
      return transact(installationHeader,()=>validate('active')===true?liveHeader:null);
    },
    /** Unpublished native map/clock preparation. The later passive resident
     * reattachment can use the still-terminal original in a true idle
     * window. No seat, writer handoff or terminal row update here. */
    prepareResumeInOwnerRoot(room:RoomRuntime,world:WorldSim,restoreTerrain:(token:object,cut:OriginalOrchardOwnClosedCut)=>boolean) {
      const before=currentHeader;
      if(held||closed||working||preparedCold||id.mode!=='reopen'||before?.state!=='terminal'||
         before.frame===null||before.capsule===null||!matches(before,false,true)||!pinRoom(room,world)||room.members.size!==0||world.frame!==0||world.playerCount!==0)return null;
      const cut=terminalCut(before.frame,before.capsule);
      if(!cut)return null;
      working=true;
      try{
        raw.transaction(()=>{
          if(!noWriteRestore(before,cut,world,restoreTerrain)||born?.restored()!==true)
            throw Error('The original Orchard cold terrain and exact clock were not recovered');
        });
        if(!matches(before,false,true)){held=true;return null;}
        preparedCold=before;
        return Object.freeze({frame:cut.frame,residents:cut.sections.residents});
      }catch{held=true;return null;}
      finally{active=null;working=false;}
    },
    /** Reassemble original warm body and production values only after the
     * map and passive resident check. No original row may be rewritten. */
    resumeInOwnerRoot(world:WorldSim,restore:(token:object,cut:OriginalOrchardOwnClosedCut)=>boolean){
      const before=currentHeader;
      if(id.mode!=='reopen'||before?.state!=='terminal'||preparedCold!==before||before.frame===null||before.capsule===null||!ownsWorld(world)||world.frame!==before.frame)return false;
      const cut=terminalCut(before.frame,before.capsule);
      return cut!==null&&transact(before,()=>noWriteRestore(before,cut,world,restore)&&
        born?.cropsRestored()===true&&ownerBody(world)!==null?liveHeader:null);
    },
    /** Stop intake/steps before collecting every original section in one root. */
    captureTerminalInOwnerRoot(world:WorldSim,capture:(token:object)=>OriginalOrchardOwnClosedCut|null) {
      const before=currentHeader;
      if(before?.state!=='live'||!ownsWorld(world))return false;
      const body=ownerBody(world),physics=world.physics,frame=world.frame;
      if(!body)return false;
      const bodyCurrent=()=>world.physics===physics&&world.frame===frame&&body.native()&&ownerBody(world)?.body===body.body;
      return transact(before,()=>inWorldRoot(before,'capture',world,token=>{
        if(!ownsRoot(token,'capture')||!bodyCurrent())return null;
        const cut=capture(token),capsule=cut?exactCut(cut):null;
        if(!cut||cut.frame!==frame||capsule===null||!bodyCurrent()||!ownsRoot(token,'capture'))return null;
        return Object.freeze({...before,state:'terminal' as const,frame:cut.frame,capsule,
          checksum:checksum(id,before.boot,cut.frame,capsule)});
      }));
    },
    /** Release only a never-published, unchanged read-only selected cold
     * connection after its caller aborts. This is not a terminal save and
     * cannot change or reissue an original row, fresh file or live owner. */
    releaseUnpublishedColdFile(){
      if(id.mode!=='reopen'||closed||working||active!==null||coldPublicationAttempted||
         currentHeader?.state!=='terminal')return false;
      try{
        const before=coldAbortBefore,registered=selected.get(file);
        if(!before||!registered||registered.raw!==raw||registered.installation!==id.installation||
           registered.ownerId!==id.ownerId||registered.roomId!==id.roomId||
           registered.worldSaveId!==id.worldSaveId||registered.saveEpoch!==id.saveEpoch||
           registered.bindingDigest!==id.bindingDigest||currentHeader!==before.header){held=true;return false;}
        const one=readColdAbortImage(before.header),two=one?readColdAbortImage(before.header):null;
        const exact=(now:ColdAbortImage|null)=>!!now&&now.header===before.header&&now.rows===before.rows&&
          now.counters.length===before.counters.length&&now.counters.every((n,i)=>n===before.counters[i]);
        if(!exact(one)||!exact(two)||!cleanAbortIdle()||
           !noNativeWrites().every((n,i)=>n===before.counters[i])||!cleanAbortIdle()){
          held=true;return false;
        }
        // The actual native adapter's close calls DatabaseSync.close().
        // This connection is proven idle, so no SQL commit or recovery runs.
        held=true;
        SqliteDb.prototype.close.call(db);closed=true;return true;
      }catch{held=true;return false;}
    },
    closeConfirmedTerminalFile(){
      if(!terminalConfirmed())return false;
      try{db.close();closed=true;return true;}
      catch{held=true;return false;}
    },
  });
}

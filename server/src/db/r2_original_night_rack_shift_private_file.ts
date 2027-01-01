/** Dedicated new original solo local Night Kiln physical file and sole native
 * root. No ordinary opener, migration of prior files, transport or ingress. */
import { createHash,randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { originalNightPhoneRef,type NightOwnCommand }
  from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import { readOriginalNightOwnRackShiftOwner,type OriginalNightOwnRackShiftOwner } from '../auth/r2_original_night_rack_shift_owner.ts';
import { openOriginalNightOwnRackShiftNativeRoot,isOriginalNightOwnRackShiftPrivateNativeRaw,
  R2_ORIGINAL_NIGHT_OWN_RACK_SHIFT_PRIVATE_FILE_MARKER as marker,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,
  SqliteDb,hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from './driver.sqlite.ts';
import { checksumOf,createUser,readSchemaSql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,RoomStatus,RoomRole,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,
  ROOM_RUNTIME_MIGRATION_VERSION,type Row } from './repo.ts';
import { ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE,ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_DDL }
  from './r2_original_night_rack_shift_journal_schema.ts';
import { NIGHT_OWN_RACK_SHIFT_SEED } from '../world/r2_night_own_rack_shift_layout.ts';
import { createOriginalNightOwnRackShiftWorld,isOriginalNightOwnRackShiftWorld } from '../world/r2_night_own_rack_shift_geometry.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime } from '../net/room.ts';
import { pinOriginalNightOwnRackShiftActor,prepareOriginalNightOwnRackShiftPhysicalCheckpoint,
  checkpointOriginalNightOwnRackShiftActorInRoot,type OriginalNightOwnRackShiftActorPin,
  type OriginalNightOwnRackShiftHandle } from '../net/r2_original_night_rack_shift_private_actor.ts';
import { readOriginalNightOwnRackShiftAttempt,type OriginalNightOwnRackShiftAttempt } from '../net/r2_original_night_rack_shift_private_service.ts';

export type OriginalNightOwnRackShiftPhase='idle'|'active';
export type OriginalNightOwnRackShiftRootUse='install'|'turn'|'capture'|'resume';
type Phase=OriginalNightOwnRackShiftPhase;
type Use=OriginalNightOwnRackShiftRootUse;
const fileBrand:unique symbol=Symbol('original own Night Kiln rack shift physical file');
const rootBrand:unique symbol=Symbol('actual active original own Night Kiln rack shift native root');
export type OriginalNightOwnRackShiftFile=Readonly<{[fileBrand]:true}>;
export type OriginalNightOwnRackShiftRoot=Readonly<{[rootBrand]:true}>;
type Owner=NonNullable<ReturnType<typeof readOriginalNightOwnRackShiftOwner>>;
type Identity=Readonly<Pick<Owner,'edition'|'ownerId'|'roomId'|'worldSaveId'|'saveEpoch'|'bindingDigest'|'mapVersion'|'visit'|'entry'|'home'>&{installation:string}>;
type Choice=Readonly<{path:string}&({mode:'create';displayName:string;nowMs:number}|{mode:'reopen';installation:string})>;
const sections=['terrain','player','journal'] as const;
type Section=typeof sections[number];
type Sections=Readonly<Record<Section,string>>;
export type OriginalNightOwnRackShiftCut=Readonly<{frame:number;tick:number;sections:Sections}>;
type Header=Readonly<{state:'installing'|'live'|'terminal';boot:string;frame:number|null;tick:number|null;capsule:string|null;checksum:string|null}>;
type FileView=Identity&Readonly<{
  raw:SqlConnection;db:SqliteDb;owner:OriginalNightOwnRackShiftOwner;mode:Choice['mode'];
  current(phase:Phase):boolean;installingCurrent(phase:Phase):boolean;coldCurrent(phase:Phase):boolean;
  installingRoomCurrent(room:RoomRuntime,world:WorldSim,phase:Phase):boolean;
  ownsWorld(world:object):boolean;ownsRoom(room:RoomRuntime,world:object):boolean;
  terminalConfirmed():boolean;
}>;
type Turn=Readonly<{attempt:OriginalNightOwnRackShiftAttempt;handle:OriginalNightOwnRackShiftHandle;
  command:NightOwnCommand;requestEpoch:string;seq:number}>;
export type OriginalNightOwnRackShiftRootView=Identity&Readonly<{
  file:OriginalNightOwnRackShiftFile;db:SqliteDb;raw:SqlConnection;room:RoomRuntime;world:WorldSim;
  frame:number;tick:number;nowMs:number;turn:Turn|null;actor:OriginalNightOwnRackShiftActorPin|null;sections:Sections|null;
}>;
/**
 * ECO verifies the one genuine receipt and actual V5 stage in both phases.
 * Only the two physical commands can settle a staged terrain change, after
 * the engine's full active and idle row images already match.
 */
type Candidate<T>=Readonly<{value:T;verify(phase:Phase):boolean;settle?():boolean}>;
type Outcome<T>=Readonly<{status:'committed';value:T}|{status:'unconfirmed'}>;
type RunTurn=<T>(h:OriginalNightOwnRackShiftHandle,attempt:OriginalNightOwnRackShiftAttempt,
  apply:(root:OriginalNightOwnRackShiftRoot)=>Candidate<T>|null)=>Outcome<T>;

const files=new WeakMap<OriginalNightOwnRackShiftFile,Readonly<{view:FileView;turn:RunTurn}>>();
const births=new WeakMap<WorldSim,OriginalNightOwnRackShiftFile>();
const roots=new WeakMap<object,Readonly<{use:Use;view:OriginalNightOwnRackShiftRootView;current():boolean}>>();
export function readOriginalNightOwnRackShiftFile(file:OriginalNightOwnRackShiftFile):FileView|null {
  return files.get(file)?.view??null;
}
export function readOriginalNightOwnRackShiftWorldRoot(root:object,use:Use,world:object,raw:SqlConnection):OriginalNightOwnRackShiftRootView|null {
  const a=roots.get(root);
  return a?.use===use&&a.view.raw===raw&&a.view.world===world&&a.current()?a.view:null;
}
export const ownsOriginalNightOwnRackShiftWorldRoot=(root:object,use:Use,world:object,raw:SqlConnection)=>
  readOriginalNightOwnRackShiftWorldRoot(root,use,world,raw)!==null;
export function runOriginalNightOwnRackShiftTurn<T>(file:OriginalNightOwnRackShiftFile,h:OriginalNightOwnRackShiftHandle,
    attempt:OriginalNightOwnRackShiftAttempt,apply:(root:OriginalNightOwnRackShiftRoot)=>Candidate<T>|null):Outcome<T>{
  return files.get(file)?.turn(h,attempt,apply)??Object.freeze({status:'unconfirmed'});
}

const ownerTable='main.'+marker,regionalTable='main.'+regional;
const regionalDDL='CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const ownerDDL='CREATE TABLE '+marker+' ('+
  'slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, installation TEXT NOT NULL, owner_id TEXT NOT NULL,'+
  ' room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, binding_digest TEXT NOT NULL,'+
  ' map_version TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit=0),'+
  " entry TEXT NOT NULL CHECK(entry='creek'), home TEXT NOT NULL CHECK(home='K2'),"+
  ' device TEXT NOT NULL, inode TEXT NOT NULL, state TEXT NOT NULL, boot TEXT NOT NULL, frame INTEGER, tick INTEGER, capsule TEXT, checksum TEXT,'+
  " CHECK((state IN ('installing','live') AND frame IS NULL AND tick IS NULL AND capsule IS NULL AND checksum IS NULL) OR "+
  "(state='terminal' AND frame>=0 AND tick>=0 AND frame IS NOT NULL AND tick IS NOT NULL AND capsule IS NOT NULL AND checksum IS NOT NULL))) STRICT";
const maximum=Object.freeze({terrain:4096,player:262144,journal:32768});
const normalBaselinePragmas=[
  'PRAGMA journal_mode = WAL;', 'PRAGMA synchronous = NORMAL;', 'PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;', 'PRAGMA temp_store = MEMORY;', 'PRAGMA cache_size = -16000;',
].join('\n');
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const tickNo=(x:unknown):x is number=>whole(x)&&x<=0xffffffff;
const same=(a:Header|null,b:Header|null)=>a!==null&&b!==null&&a.state===b.state&&a.boot===b.boot&&
  a.frame===b.frame&&a.tick===b.tick&&a.capsule===b.capsule&&a.checksum===b.checksum;
const sha=(bytes:string)=>createHash('sha256').update(bytes).digest('hex');
const terminalChecksum=(id:Identity,boot:string,frame:number,tick:number,capsule:string,physical:Readonly<{device:string;inode:string}>)=>
  sha(JSON.stringify([id.edition,id.installation,id.ownerId,id.roomId,id.worldSaveId,id.saveEpoch,id.bindingDigest,id.mapVersion,
    id.visit,id.entry,id.home,physical.device,physical.inode,boot,frame,tick,capsule]));
function readCut(frame:number,tick:number,capsule:string):OriginalNightOwnRackShiftCut|null{
  try{
    if(!whole(frame)||!tickNo(tick)||frame!==tick||Buffer.byteLength(capsule)>1400000||
       Buffer.from(capsule,'utf8').toString('utf8')!==capsule)return null;
    const value:unknown=JSON.parse(capsule);
    if(!Array.isArray(value)||value.length!==sections.length+2||value[0]!==frame||value[1]!==tick||JSON.stringify(value)!==capsule)return null;
    const out={} as Record<Section,string>;
    for(const [i,name] of sections.entries()){
      const text:unknown=value[i+2];
      if(typeof text!=='string'||text.length===0||Buffer.byteLength(text,'utf8')>maximum[name]||
         Buffer.from(text,'utf8').toString('utf8')!==text)return null;
      out[name]=text;
    }
    return Object.freeze({frame,tick,sections:Object.freeze(out)});
  }catch{return null;}
}
function exactCut(cut:OriginalNightOwnRackShiftCut){
  if(!cut||!cut.sections||Reflect.ownKeys(cut.sections).length!==sections.length||
     !sections.every(n=>Object.hasOwn(cut.sections,n)))return null;
  const capsule=JSON.stringify([cut.frame,cut.tick,...sections.map(k=>cut.sections[k])]);
  return readCut(cut.frame,cut.tick,capsule)?capsule:null;
}
function readHeader(id:Identity,rows:readonly Row[],physical:Readonly<{device:string;inode:string}>):Header|null{
  const r=rows[0];
  if(rows.length!==1||r?.slot!==1||r.edition!==id.edition||r.installation!==id.installation||r.owner_id!==id.ownerId||
     r.room_id!==id.roomId||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||r.binding_digest!==id.bindingDigest||
     r.map_version!==id.mapVersion||r.visit!==id.visit||r.entry!==id.entry||r.home!==id.home||
     r.device!==physical.device||r.inode!==physical.inode||!originalNightPhoneRef(r.boot))return null;
  if(r.state==='installing'||r.state==='live')return r.frame===null&&r.tick===null&&r.capsule===null&&r.checksum===null?
    Object.freeze({state:r.state,boot:r.boot,frame:null,tick:null,capsule:null,checksum:null}):null;
  if(r.state!=='terminal'||!whole(r.frame)||!tickNo(r.tick)||typeof r.capsule!=='string'||
     !readCut(r.frame,r.tick,r.capsule)||r.checksum!==terminalChecksum(id,r.boot,r.frame,r.tick,r.capsule,physical))return null;
  return Object.freeze({state:r.state,boot:r.boot,frame:r.frame,tick:r.tick,capsule:r.capsule,checksum:r.checksum});
}
const strip=(sql:string)=>sql.replace(/\r\n/g,'\n').trim().replace(/;$/,'')
  .replace(/^CREATE (TABLE|VIEW|TRIGGER|INDEX) IF NOT EXISTS /,'CREATE $1 ');
type CatalogRow=Readonly<{name:string;type:string;owner:string;sql:string|null}>;
/** Exact original declarations only, plus the one selected journal table.
 * This is not a generic SQL grammar or a scanner of requester SQL. */
function baselineCatalog(texts:readonly string[]):Map<string,CatalogRow>{
  const out=new Map<string,CatalogRow>();
  for(const raw of texts){
    const src=raw.replace(/\r\n/g,'\n');
    const entries=[...src.matchAll(/^CREATE (TABLE|INDEX|VIEW|TRIGGER) IF NOT EXISTS ([a-z0-9_]+)\b/gm)];
    for(const [i,m] of entries.entries()){
      const type=m[1]!.toLowerCase(),name=m[2]!,segment=src.slice(m.index,entries[i+1]?.index??src.length);
      const boundary=type==='trigger'?/^END;$/m:/^(?![ \t]*--)[^\n]*;[ \t]*$/m;
      const end=boundary.exec(segment);
      if(!end||out.has(name))throw Error('Original Night Kiln native baseline declaration changed');
      const sql=strip(segment.slice(0,end.index+end[0].length));
      const target=type==='index'||type==='trigger'?/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]:name;
      if(!target)throw Error('Original Night Kiln native catalog target changed');
      out.set(name,Object.freeze({name,type,owner:target,sql}));
    }
  }
  const auto=['schema_migrations','users','rooms','user_sessions','room_players','ai_alchemy_recipes','ai_item_instances',
    'room_systems_state','room_world_state','room_runtime_state','player_equipment_state'];
  for(const owner of auto){
    const name='sqlite_autoindex_'+owner+'_1';
    out.set(name,Object.freeze({name,type:'index',owner,sql:null}));
  }
  const name='sqlite_sequence';
  out.set(name,Object.freeze({name,type:'table',owner:name,sql:'CREATE TABLE sqlite_sequence(name,seq)'}));
  return out;
}
function addExactTable(out:Map<string,CatalogRow>,name:string,sql:string){
  if(!/^[a-z0-9_]+$/.test(name)||out.has(name)||!sql.startsWith('CREATE TABLE '+name+' ('))throw Error('Selected Night Kiln table declaration drift');
  out.set(name,Object.freeze({name,type:'table',owner:name,sql}));
}
function tagsExact(s:readonly Row[],r:readonly Row[],edition:string){
  const expected=(n:string,sql:string)=>s.some(x=>x.type==='table'&&x.name===n&&x.tbl_name===n&&x.sql===sql);
  return s.length===2&&expected(marker,ownerDDL)&&expected(regional,regionalDDL)&&r.length===1&&
    r[0]?.singleton===1&&r[0]?.map_version===edition;
}
function catalogExact(raw:SqlConnection,expected:ReadonlyMap<string,CatalogRow>){
  const rows=raw.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema LIMIT ?',[expected.size+1]);
  if(rows.length!==expected.size)return false;
  const seen=new Set<string>();
  for(const r of rows){
    if(typeof r.name!=='string'||seen.has(r.name))return false;
    const x=expected.get(r.name);
    if(!x||r.type!==x.type||r.tbl_name!==x.owner||r.sql!==x.sql||!whole(r.rootpage)||
       (x.type==='table'||x.type==='index'?r.rootpage===0:r.rootpage!==0))return false;
    seen.add(r.name);
  }
  return true;
}

export function selectOriginalNightOwnRackShiftFile(owner:OriginalNightOwnRackShiftOwner,choice:Choice) {
  const selectedOwner=readOriginalNightOwnRackShiftOwner(owner),cfg=Object.freeze({...choice});
  if(!selectedOwner||typeof cfg.path!=='string'||
     (cfg.mode==='create'?(!whole(cfg.nowMs)||typeof cfg.displayName!=='string'||cfg.displayName.trim()!==cfg.displayName||
       cfg.displayName.length===0||cfg.displayName.length>120||/[\u0000-\u001f\u007f]/u.test(cfg.displayName)||
       Buffer.from(cfg.displayName,'utf8').toString('utf8')!==cfg.displayName):
       cfg.mode!=='reopen'||!originalNightPhoneRef(cfg.installation)))throw Error('Explicit original Night Kiln rack shift file choice required');
  const id:Identity=Object.freeze({edition:selectedOwner.edition,ownerId:selectedOwner.ownerId,roomId:selectedOwner.roomId,
    worldSaveId:selectedOwner.worldSaveId,saveEpoch:selectedOwner.saveEpoch,bindingDigest:selectedOwner.bindingDigest,
    mapVersion:selectedOwner.mapVersion,visit:selectedOwner.visit,entry:selectedOwner.entry,home:selectedOwner.home,
     installation:cfg.mode==='create'?randomUUID():cfg.installation});
  const ownerCurrent=()=>readOriginalNightOwnRackShiftOwner(owner)===selectedOwner;
  const original=readSchemaSql(),ddl=original.replace(/\r\n/g,'\n');
  if(ddl.split(normalBaselinePragmas).length!==2)throw Error('Original Night Kiln baseline connection policy drift');
  const olderCatalog=baselineCatalog([original,readRoomSystemsSql(),readWorldPersistenceSql(),readRoomRuntimeSql()]);
  // 20 explicit baseline definitions, then 1/2/2 migration definitions,
  // 11 native UNIQUE/PK indexes and one native sqlite_sequence.
  if(olderCatalog.size!==37)throw Error('Original Night Kiln source schema inventory changed');
  addExactTable(olderCatalog,regional,regionalDDL);addExactTable(olderCatalog,marker,ownerDDL);
  const liveCatalog=new Map(olderCatalog);
  addExactTable(liveCatalog,ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE,ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_DDL);
  const migrateImage=[
    [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,checksumOf(original)],
    [ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,checksumOf(readRoomSystemsSql())],
    [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,checksumOf(readWorldPersistenceSql())],
    [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,checksumOf(readRoomRuntimeSql())],
  ];
  let certifiedCold:Header|null=null;
  const native=openOriginalNightOwnRackShiftNativeRoot({path:cfg.path,mode:cfg.mode,owner,installation:id.installation,
    readSelectedTerminal(schema,r,rows,physical){
      const h=tagsExact(schema,r,id.edition)?readHeader(id,rows,physical):null;
      if(h?.state!=='terminal'||certifiedCold!==null&&!same(h,certifiedCold)||!ownerCurrent())return false;
      certifiedCold=h;return true;
    },
  });
  const {raw,db,physical}=native;
  const file:OriginalNightOwnRackShiftFile=Object.freeze({[fileBrand]:true as const});
  const boot=randomUUID(),installing:Header=Object.freeze({state:'installing',boot,frame:null,tick:null,capsule:null,checksum:null}),
    live:Header=Object.freeze({...installing,state:'live'});
  let h:Header|null=null,closing=false,closed=false,held=false,working=false,coldWriteAttempted=false;
  let ownRoom:RoomRuntime|null=null,ownWorld:WorldSim|null=null,born:WorldSim|null=null;
  let cutBefore:string|null=null,committedTerminalImage:string|null=null;
  const unknown=Object.freeze({status:'unconfirmed'} as const);
  const noWriteCounters=()=>[
    raw.get('SELECT total_changes() AS n',[])?.n,
    raw.get('PRAGMA main.schema_version',[])?.schema_version,
    raw.get('PRAGMA main.data_version',[])?.data_version,
  ];
  function unchanged(before:readonly unknown[]){
    const after=noWriteCounters();return before.every(whole)&&after.every((v,i)=>v===before[i]);
  }
  function nativeSql(inside:boolean){
    return !closed&&ownerCurrent()&&Object.getPrototypeOf(db)===SqliteDb.prototype&&
      SqliteDb.prototype.connection.call(db)===raw&&isOriginalNightOwnRackShiftPrivateNativeRaw(raw)&&hasOriginalNodeSqliteAdapter(raw)&&
      raw.nativeTransactionStatusSupported===true&&raw.isTransactionActive?.()===inside&&
      readOriginalNodeSqliteNativeTransactionActive(raw)===inside&&native.current(inside);
  }
  function observed(inside:boolean){
    if(!nativeSql(inside))return null;
    const tags=[marker,regional];
    const s=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...tags,...tags]);
    if(!tagsExact(s,raw.all('SELECT * FROM '+regionalTable+' LIMIT 2',[]),id.edition))return null;
    return readHeader(id,raw.all('SELECT * FROM '+ownerTable+' LIMIT 2',[]),physical);
  }
  function originalRows(room:boolean){
    const owners=raw.all('SELECT id FROM main.users LIMIT 2',[]),
      versions=raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version LIMIT 5',[]),
      roomRows=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick FROM main.rooms LIMIT 2',[]);
    const r=roomRows[0];
    return owners.length===1&&owners[0]?.id===id.ownerId&&versions.length===migrateImage.length&&
      versions.every((v,i)=>v.version===migrateImage[i]?.[0]&&v.name===migrateImage[i]?.[1]&&
         v.checksum===migrateImage[i]?.[2]&&whole(v.applied_at))&&
      (room?roomRows.length===1&&r?.id===id.roomId&&r.owner_id===id.ownerId&&r.status===RoomStatus.CLOSED&&
         r.world_seed===NIGHT_OWN_RACK_SHIFT_SEED&&r.max_players===1&&tickNo(r.world_tick):roomRows.length===0)&&
      raw.get('SELECT 1 FROM main.ai_item_instances LIMIT 1',[])===undefined&&
      raw.get('SELECT 1 FROM main.ai_alchemy_recipes LIMIT 1',[])===undefined&&
      raw.get('SELECT 1 FROM main.user_sessions LIMIT 1',[])===undefined&&
      // No-grant format deliberately omits the separate starter migration.
      // Require schema absence, never SELECT a non-existent starter table.
      raw.get("SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE='user_starting_inventory' "+
        "OR tbl_name COLLATE NOCASE='user_starting_inventory' LIMIT 1",[])===undefined;
  }
  function matches(want:Header,inside:boolean,room:boolean,readySchema:boolean,noHold=true){
    try{
      return (!held||!noHold)&&same(want,observed(inside))&&
        catalogExact(raw,readySchema?liveCatalog:olderCatalog)&&originalRows(room)&&same(want,observed(inside))&&nativeSql(inside);
    }catch{return false;}
  }
  function worldMatches(world:WorldSim){
    return world.roomId===id.roomId&&isOriginalNightOwnRackShiftWorld(world);
  }
  function roomMatches(room:RoomRuntime,world:WorldSim){
    return Object.getPrototypeOf(room)===RoomRuntime.prototype&&room.worldSaveHost===world&&
      room.db===db&&room.id===id.roomId&&room.state.roomId===id.roomId&&room.ownerId===id.ownerId&&room.status===RoomStatus.OPEN;
  }
  const ownsWorld=(world:object)=>{
    const actual=ownWorld;
    return actual!==null&&born===actual&&actual===world&&births.get(actual)===file&&
      ownRoom!==null&&worldMatches(actual)&&roomMatches(ownRoom,actual);
  };
  const ownsRoom=(room:RoomRuntime,world:object)=>ownRoom===room&&ownsWorld(world);
  const empty=(room:RoomRuntime,world:WorldSim)=>
    room.members.size===0&&room.state.players.length===0&&world.frame===0&&room.state.meta.tick===0&&
    world.playerCount===0&&world.physics.bodies.size===0;
  const installed=(p:Phase)=>working&&h===installing&&p==='active'&&
    matches(installing,true,true,true);
  const installingCurrent=(p:Phase)=>h===installing&&
    matches(installing,p==='active',ownRoom!==null,p==='active'&&working);
  const installingRoomCurrent=(room:RoomRuntime,world:WorldSim,p:Phase)=>h===installing&&ownsRoom(room,world)&&
    empty(room,world)&&(installed(p)||matches(installing,p==='active',true,false));
  const current=(p:Phase)=>h===live&&ownRoom!==null&&ownWorld!==null&&ownsRoom(ownRoom,ownWorld)&&
    matches(live,p==='active',true,true);
  const coldCurrent=(p:Phase)=>cfg.mode==='reopen'&&h?.state==='terminal'&&matches(h,p==='active',true,true);
  const terminalConfirmed=()=>!working&&h?.state==='terminal'&&committedTerminalImage!==null&&
    nativeRowImage(h,false)===committedTerminalImage;
  function nativeRowImage(before:Header,inside:boolean,noHold=true):string|null{
    try{
      if(closed||!matches(before,inside,true,true,noHold))return null;
      const counters=noWriteCounters();
      const tableNames=['users','rooms','room_players','player_equipment_state','room_chunks','room_chunk_roofs','room_world_state',
        'room_runtime_state','room_systems_state','room_events','sqlite_sequence','schema_migrations',
        ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE,marker,regional];
      const groups=tableNames.map(n=>raw.all('SELECT * FROM main.'+n+' LIMIT 65',[]));
      if(groups.some(g=>g.length>64)||!unchanged(counters)||!matches(before,inside,true,true,noHold))return null;
      const rows=groups.map(group=>group.map(row=>Object.keys(row).sort().map(k=>{
        const z=row[k];
        if(z instanceof Uint8Array)return [k,'blob',Buffer.from(z).toString('base64')];
        if(z===null||typeof z==='string'||typeof z==='number'&&Number.isFinite(z))return [k,'scalar',z];
        throw Error('Unknown selected original native scalar');
      })).map(x=>JSON.stringify(x)).sort());
      return JSON.stringify([counters,sha(JSON.stringify(rows))]);
    }catch{return null;}
  }
  function dumpCold(before:Header){
    return coldWriteAttempted||working?null:nativeRowImage(before,false,false);
  }
  try{
    if(cfg.mode==='create'){
      raw.transaction(()=>{
        if(!nativeSql(true)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
          throw Error('The new selected Night Kiln file is not vacant');
        raw.exec(regionalDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        raw.exec(ownerDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(raw.run('INSERT INTO '+regionalTable+' VALUES(1,?)',[id.edition]).changes!==1||
           raw.run('INSERT INTO '+ownerTable+" VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,?,'installing',?,NULL,NULL,NULL,NULL)",
             [id.edition,id.installation,id.ownerId,id.roomId,id.worldSaveId,id.saveEpoch,id.bindingDigest,id.mapVersion,
               id.visit,id.entry,id.home,physical.device,physical.inode,boot]).changes!==1||
           !same(installing,observed(true)))throw Error('New original Night Kiln file physical identity did not settle');
      });
      if(!same(installing,observed(false)))throw Error('Unconfirmed new original Night Kiln physical file stamp');
      raw.transaction(()=>{
        if(!same(installing,observed(true))||raw.all('SELECT name FROM main.sqlite_schema LIMIT 3',[]).length!==2)
          throw Error('Selected Night Kiln baseline was not pristine');
        raw.exec(ddl.replace(normalBaselinePragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,
          checksum:migrateImage[0]![2],applied_at:cfg.nowMs});
        createUser(db,{id:id.ownerId,displayName:cfg.displayName,nowMs:cfg.nowMs});
        if(!migrateRoomSystems(db,cfg.nowMs).applied||!migrateWorldPersistence(db,cfg.nowMs).applied||
           !migrateRoomRuntime(db,cfg.nowMs).applied||!matches(installing,true,false,false))
          throw Error('Selected original Night Kiln native format did not establish');
      });
      if(!matches(installing,false,false,false))throw Error('Original Night Kiln fresh baseline is not positively known');
      h=installing;
    }else{
      const before=observed(false);
      if(before?.state!=='terminal'||!same(before,certifiedCold)||!matches(before,false,true,true))
        throw Error('Original Night Kiln cold file marker or native schema is not confirmed');
      h=before;cutBefore=dumpCold(before);
      if(cutBefore===null)throw Error('Original Night Kiln terminal source is not exact');
    }
  }catch(error){
    try{native.close();}catch{/* Preserve known failure; do not delete either physical file. */}
    throw error;
  }

  // A REAL native body object may be mutable. During ACT the exact
  // sampled pose, stance, velocity and native frame must stay unchanged.
  const footprint=(p:OriginalNightOwnRackShiftActorPin)=>{
    const b=p.body;
    return [b.id,b.x,b.y,b.z,b.vx,b.vy,b.vz,b.radius,b.mass,b.state,b.stateTimer,b.mu,b.carriedBy,b.carrying] as const;
  };
  function noteRoot<T>(use:Use,before:Header,run:(root:OriginalNightOwnRackShiftRoot)=>T,
      cut:OriginalNightOwnRackShiftCut|null=null,turn:Turn|null=null,pin:OriginalNightOwnRackShiftActorPin|null=null){
    const room=ownRoom,world=ownWorld;
    if(!room||!world||!ownsRoom(room,world))throw Error('Changed original Night Kiln root room attachment');
    const frame=cut?.frame??world.frame,tick=cut?.tick??room.state.meta.tick,nowMs=room.clock.nowMs();
    if(!whole(frame)||!tickNo(tick)||frame!==tick||!whole(nowMs))throw Error('Unknown original Night Kiln frame or room time');
    const sameFrame=()=>use==='resume'?(world.frame===0||world.frame===frame)&&(room.state.meta.tick===0||room.state.meta.tick===tick):
      world.frame===frame&&room.state.meta.tick===tick;
    const pose=pin===null?null:footprint(pin);
    const currentRoot=()=>{
      if(!working||h!==before||!ownsRoom(room,world)||!sameFrame()||!matches(before,true,true,true))return false;
      return use==='turn'?!!turn&&!!pin&&pose!==null&&pin.current('active')&&
        footprint(pin).every((v,i)=>v===pose[i])&&
        readOriginalNightOwnRackShiftAttempt(file,turn.handle,turn.attempt,'active')!==null:turn===null&&pin===null;
    };
    if(!currentRoot())throw Error('Current original Night Kiln active native root not established');
    const root=Object.freeze({[rootBrand]:true as const});
    const view=Object.freeze({...id,file,db,raw,room,world,frame,tick,nowMs,actor:pin,turn,sections:cut?.sections??null});
    roots.set(root,Object.freeze({use,view,current:currentRoot}));
    try{return run(root);}
    finally{roots.delete(root);}
  }
  function change(prev:Header,next:Header){
    const result=raw.run('UPDATE '+ownerTable+' SET state=?,boot=?,frame=?,tick=?,capsule=?,checksum=? WHERE slot=1 AND state=? AND boot=? '+
      'AND frame IS ? AND tick IS ? AND capsule IS ? AND checksum IS ?',
      [next.state,next.boot,next.frame,next.tick,next.capsule,next.checksum,prev.state,prev.boot,prev.frame,prev.tick,prev.capsule,prev.checksum]);
    return result.changes===1&&matches(next,true,true,true);
  }
  const turn:RunTurn=(handle,attempt,apply)=>{
    const room=ownRoom,world=ownWorld;
    if(held||working||closing||!room||!world||!current('idle'))return unknown;
    const a=readOriginalNightOwnRackShiftAttempt(file,handle,attempt,'idle'),pin=pinOriginalNightOwnRackShiftActor(handle,file,room,world);
    if(!a||a.command.op==='file-story'&&a.command.answer!=='confirm-return-first'||
       !pin||!pin.current('idle')||pin.epoch!==a.requestEpoch||pin.frame!==a.frame)return unknown;
    const request:Turn=Object.freeze({attempt,handle,command:a.command,requestEpoch:a.requestEpoch,seq:a.seq});
    const pose=footprint(pin),physical=request.command.op==='take-crate'||request.command.op==='deliver-crate';
    const samePose=()=>footprint(pin).every((v,i)=>v===pose[i]);
    working=true;
    try{
      const committed=raw.transaction(()=>noteRoot('turn',live,root=>{
        // A former durable V6 foot must be proven on the prior V5 before
        // this actual original slot can change. Do NOT re-interpret that
        // saved foot as a current stand position after placing the crate.
        if(physical&&!prepareOriginalNightOwnRackShiftPhysicalCheckpoint(root,file,room,world))
          throw Error('Original Night Kiln physical turn prior native V6 is not proven');
        const candidate=apply(root);
        if(!candidate||!ownsOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw)||
           (physical?typeof candidate.settle!=='function':candidate.settle!==undefined))
          throw Error('Original Night Kiln turn did not establish the exact physical or nonphysical candidate');
        const checkpoint=checkpointOriginalNightOwnRackShiftActorInRoot(root,file,room,world,'turn');
        if(!checkpoint||candidate.verify('active')!==true||!samePose()||
           !ownsOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw))
          throw Error('Original Night Kiln actual V5, V6 and canonical journal did not settle together');
        const image=nativeRowImage(live,true);
        if(image===null||!checkpoint.current('active')||
           !ownsOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw))
          throw Error('Original Night Kiln complete active native image not confirmed');
        return Object.freeze({candidate,checkpoint,image});
      }));
      const sameLive=()=>current('idle')&&pin.current('idle')&&samePose()&&
        readOriginalNightOwnRackShiftAttempt(file,handle,attempt,'idle')===a;
      if(!sameLive()||!committed.checkpoint.current('idle')||nativeRowImage(live,false)!==committed.image||
         committed.candidate.verify('idle')!==true||!sameLive()){
        held=true;return unknown;
      }
      // This is a lexical World-stage acknowledgement, not a second
      // transaction. Only after the positive same actual durable cut.
      if(physical&&committed.candidate.settle?.()!==true||!sameLive()||
         !committed.checkpoint.current('idle')||nativeRowImage(live,false)!==committed.image){
        held=true;return unknown;
      }
      return Object.freeze({status:'committed' as const,value:committed.candidate.value});
    }catch{
      // Physical hot state can already have changed. A native rollback
      // is NOT proof of restored World/state and never grants a replay.
      held=true;return unknown;
    }finally{working=false;}
  };
  const view:FileView=Object.freeze({...id,raw,db,owner,mode:cfg.mode,current,installingCurrent,
    installingRoomCurrent,coldCurrent,ownsWorld,ownsRoom,terminalConfirmed});
  files.set(file,Object.freeze({view,turn}));

  return Object.freeze({...id,file,db,raw,mode:cfg.mode,installingCurrent,coldCurrent,current,terminalConfirmed,
    createWorld(){
      if(born||working||held||closed||(cfg.mode==='create'?!installingCurrent('idle'):!coldCurrent('idle')))return null;
      const world=createOriginalNightOwnRackShiftWorld(id.roomId);
      if(!worldMatches(world)||births.has(world))return null;
      born=world;births.set(world,file);return world;
    },
    attachRoom(room:RoomRuntime,world:WorldSim){
      if(working||held||closed||ownRoom!==null||ownWorld!==null||born!==world||births.get(world)!==file||
         !worldMatches(world)||!roomMatches(room,world)||!empty(room,world)||!h||
         !matches(h,false,true,cfg.mode==='reopen'))return false;
      ownRoom=room;ownWorld=world;return ownsRoom(room,world);
    },
    installFresh(run:(root:OriginalNightOwnRackShiftRoot)=>boolean){
      if(cfg.mode!=='create'||working||held||!ownRoom||!ownWorld||!installingRoomCurrent(ownRoom,ownWorld,'idle'))return false;
      working=true;
      try{
        const image=raw.transaction(()=>{
          if(!matches(installing,true,true,false))throw Error('Fresh Night Kiln file is not in its original install root');
          raw.exec(ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_DDL.replace('CREATE TABLE ','CREATE TABLE main.'));
          const good=noteRoot('install',installing,root=>run(root)===true&&
            ownsOriginalNightOwnRackShiftWorldRoot(root,'install',ownWorld!,raw));
          if(!good||!ownRoom||!ownWorld||!empty(ownRoom,ownWorld)||!change(installing,live))
            throw Error('Fresh original Night Kiln native file was not published exactly once');
          const active=nativeRowImage(live,true);
          if(active===null)throw Error('Fresh original Night Kiln installation image not proven');
          return active;
        });
        if(nativeRowImage(live,false)!==image){held=true;return false;}
        h=live;return current('idle');
      }catch{held=true;return false;}
      finally{working=false;}
    },
    resume(run:(root:OriginalNightOwnRackShiftRoot,cut:OriginalNightOwnRackShiftCut)=>boolean){
      const before=h,world=ownWorld,room=ownRoom;
      if(cfg.mode!=='reopen'||working||held||!room||!world||!empty(room,world)||!coldCurrent('idle')||
         before?.state!=='terminal'||before.frame===null||before.tick===null||before.capsule===null)return false;
      const saved=readCut(before.frame,before.tick,before.capsule);
      if(!saved)return false;
      working=true;coldWriteAttempted=true;cutBefore=null;
      try{
        const image=raw.transaction(()=>{
          const counters=noWriteCounters();
          const good=noteRoot('resume',before,r=>run(r,saved)===true&&
            ownsOriginalNightOwnRackShiftWorldRoot(r,'resume',world,raw),saved);
          if(!good||!unchanged(counters)||world.frame!==saved.frame||room.state.meta.tick!==saved.tick||
             room.members.size!==1||room.members.get(id.ownerId)?.role!==RoomRole.OWNER||world.playerCount!==1||
             !world.physics.bodies.has(id.ownerId)||!change(before,live))throw Error('Original Night Kiln cold cut did not resume unchanged');
          const active=nativeRowImage(live,true);
          if(active===null)throw Error('Original Night Kiln cold selected image not proven');
          return active;
        });
        if(nativeRowImage(live,false)!==image){held=true;return false;}
        h=live;return current('idle');
      }catch{held=true;return false;}
      finally{working=false;}
    },
    capture(run:(root:OriginalNightOwnRackShiftRoot)=>Sections|null){
      const world=ownWorld,room=ownRoom;
      if(working||held||closing||!world||!room||!current('idle')||room.members.size!==1||world.playerCount!==1)return false;
      const frame=world.frame,tick=room.state.meta.tick;
      if(!whole(frame)||frame!==tick||!tickNo(tick))return false;
      const body=world.physics.bodies.get(id.ownerId),
        member=RoomRuntime.prototype.pinOriginalOwnNightRackShiftActor.call(room,file,world,id.ownerId);
      if(!body||!member?.())return false;
      working=true;closing=true;
      try{
        const terminal=raw.transaction(()=>{
          const out=noteRoot('capture',live,root=>{
            if(!member()||world.physics.bodies.get(id.ownerId)!==body)return null;
            const part=run(root);
            if(!part||!member()||world.physics.bodies.get(id.ownerId)!==body||world.frame!==frame||room.state.meta.tick!==tick||
               !ownsOriginalNightOwnRackShiftWorldRoot(root,'capture',world,raw))return null;
            return exactCut({frame,tick,sections:part});
          });
          if(!out)throw Error('Original Night Kiln terminal three sections did not settle');
          const next:Header=Object.freeze({state:'terminal',boot:live.boot,frame,tick,capsule:out,
            checksum:terminalChecksum(id,live.boot,frame,tick,out,physical)});
          if(!change(live,next))throw Error('Original Night Kiln terminal marker not confirmed');
          const image=nativeRowImage(next,true);
          if(image===null)throw Error('Original Night Kiln terminal whole raw cut not positively read');
          return Object.freeze({next,image});
        });
        // The actual idle native COMMIT must retain the exact same physical
        // selected rows/migration image, not only a marker with a digest.
        if(nativeRowImage(terminal.next,false)!==terminal.image||!member()||
           world.physics.bodies.get(id.ownerId)!==body){held=true;return false;}
        h=terminal.next;committedTerminalImage=terminal.image;return true;
      }catch{held=true;return false;}
      finally{working=false;closing=false;}
    },
    releaseUnpublishedColdFile(){
      if(cfg.mode!=='reopen'||working||closed||coldWriteAttempted||h?.state!=='terminal'||cutBefore===null)return false;
      const first=dumpCold(h),second=dumpCold(h);
      if(first!==cutBefore||second!==cutBefore){held=true;return false;}
      try{native.close();closed=true;return true;}catch{held=true;return false;}
    },
    closeConfirmedTerminalFile(){
      if(!terminalConfirmed())return false;
      try{native.close();closed=true;return true;}catch{held=true;return false;}
    },
  });
}

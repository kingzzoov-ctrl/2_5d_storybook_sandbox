/** The explicitly selected owner-local archive file. No ordinary mount. */
import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readOriginalArchiveCaseRelayOwner,type OriginalArchiveCaseRelayOwner } from '../auth/r2_original_archive_case_relay_owner.ts';
import { readArchiveCaseRelayOperatorConstruction,type ArchiveCaseRelayOperatorConstruction }
  from '../net/r2_archive_case_relay_operator_selection.ts';
import { readArchiveCaseRelayActorTurn,readArchiveCaseRelayActorDrain,type ArchiveCaseRelayActorDrain }
  from '../net/r2_archive_case_relay_actor.ts';
import { archiveCaseRelayColdGraphVerifiable,archiveCaseRelayStoredGraphCurrent,bindArchiveCaseRelayStoredGraph,
  publishArchiveCaseRelayCommittedGraph,stageOriginalArchiveCaseRelayWork } from '../net/r2_original_archive_case_relay_work.ts';
import { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { DynamicBody } from '../../../shared/types/physics.ts';
import { SqliteDb,openOriginalArchiveCaseRelayNativeRoot,isOriginalArchiveCaseRelayPrivateNativeRaw,
  readOriginalNodeSqliteNativeTransactionActive,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,type SqlConnection } from './driver.sqlite.ts';
import { createUser,checksumOf,readSchemaSql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,RoomStatus,RoomRole,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,ROOM_RUNTIME_MIGRATION_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_VERSION,PLAYER_LEDGER_TOTAL_KEY } from './repo.ts';
import { archiveCaseRelayStoredTerrain,archiveCaseRelayHotTerrain,createArchiveCaseRelayNativeWorld,isArchiveCaseRelayNativeWorld,
  installArchiveCaseRelayNativeTerrain,captureArchiveCaseRelayNativeTerrain,restoreArchiveCaseRelayNativeTerrain } from '../world/r2_archive_own_case_relay_terrain.ts';
import { ARCHIVE_CASE_RELAY_SEED } from '../world/r2_archive_own_case_relay_layout.ts';
import { archiveCaseRelayDryFoot } from '../world/r2_archive_own_case_relay_footing.ts';
import { ARCHIVE_CASE_RELAY_MARKER as marker,ARCHIVE_CASE_RELAY_MARKER_DDL,
  ARCHIVE_CASE_RELAY_JOURNAL as journalTable,ARCHIVE_CASE_RELAY_JOURNAL_DDL } from './r2_original_archive_case_relay_journal_schema.ts';
import { appendArchiveCaseRelayJournal,emptyArchiveCaseRelayJournal,parseArchiveCaseRelayJournal,readArchiveCaseRelayReceipt,
  type ArchiveCaseRelayJournalScope } from './r2_original_archive_case_relay_journal.ts';
import { archiveCaseRelayCounter,archiveCaseRelayDigest,archiveCaseRelayHex,archiveCaseRelayKeys,archiveCaseRelayScalar,
  archiveCaseRelayUuid,parseArchiveCaseRelayCommand,type ArchiveCaseRelayCommand,type ArchiveCaseRelayProgress,
  type ArchiveCaseRelayReceipt } from '../quests/r2_original_archive_case_relay_story.ts';

export type ArchiveCaseRelayPhase='idle'|'active';
export type ArchiveCaseRelayRootOperation='install'|'resume'|'admit'|'move'|'pin'|'turn'|'capture';
const fileBrand:unique symbol=Symbol('selected own archive native physical file');
const rootBrand:unique symbol=Symbol('lexical own archive native room root');
export type OriginalArchiveCaseRelayFile=Readonly<{[fileBrand]:true}>;
export type ArchiveCaseRelayRoot=Readonly<{[rootBrand]:true}>;
type Owner=NonNullable<ReturnType<typeof readOriginalArchiveCaseRelayOwner>>;
type Scope=ArchiveCaseRelayJournalScope&Readonly<Pick<Owner,'edition'|'mapVersion'|'format'|'bindingDigest'|'scope'>>;
export type ArchiveCaseRelayTerminalReceipt=Readonly<Pick<Scope,'edition'|'mapVersion'|'format'|'roomId'|'worldSaveId'|'saveEpoch'|'installation'>&{
  physicalDigest:string;terminalChecksum:string;frame:number;tick:number;
}>;
export type ArchiveCaseRelayFileChoice=Readonly<{path:string}&(
  {mode:'create';displayName:string;nowMs:number}|{mode:'reopen';previousTerminal:ArchiveCaseRelayTerminalReceipt})>;
export type ArchiveCaseRelayRootView=Scope&Readonly<{
  file:OriginalArchiveCaseRelayFile;raw:SqlConnection;db:SqliteDb;room:RoomRuntime;world:WorldSim;
  phase:ArchiveCaseRelayPhase;operation:ArchiveCaseRelayRootOperation;region:'clockwork-archive';
  frame:number;tick:number;roomTick:number;nowMs:number;terrainEpochRef:string;
  seatRef:string;attemptEpoch:string|null;body:DynamicBody|null;current():boolean;mayCheckpointPlayer():boolean;
}>;
type WorkOutcome=Readonly<{kind:'committed'|'recorded';receipt:ArchiveCaseRelayReceipt}|{kind:'denied'|'uncertain'}>;
type LookupOutcome=Readonly<{kind:'recorded';receipt:ArchiveCaseRelayReceipt}|{kind:'absent'|'uncertain'}>;
export type ArchiveCaseRelayFileAccess=Scope&Readonly<{
  file:OriginalArchiveCaseRelayFile;raw:SqlConnection;db:SqliteDb;owner:OriginalArchiveCaseRelayOwner;
  mode:ArchiveCaseRelayFileChoice['mode'];terrainEpochRef:string;
  current(phase:ArchiveCaseRelayPhase):boolean;installingRoomCurrent(room:RoomRuntime,world:WorldSim,phase:ArchiveCaseRelayPhase):boolean;
  coldCurrent(phase:ArchiveCaseRelayPhase):boolean;terminalConfirmed():boolean;ownsRoom(room:RoomRuntime,world:object):boolean;
  readProgress():ArchiveCaseRelayProgress|null;
  readTurn<T>(proof:unknown,operation:'move'|'pin',work:(root:ArchiveCaseRelayRoot)=>T):T|null;
  runWork(c:ArchiveCaseRelayCommand,proof:unknown,snapshot?:(root:ArchiveCaseRelayRoot)=>string|null):WorkOutcome;
  lookupRequest(c:ArchiveCaseRelayCommand,proof:unknown):LookupOutcome;
}>;
const files=new WeakMap<OriginalArchiveCaseRelayFile,ArchiveCaseRelayFileAccess>();
const roots=new WeakMap<object,ArchiveCaseRelayRootView>();
export const readOriginalArchiveCaseRelayFile=(file:OriginalArchiveCaseRelayFile):ArchiveCaseRelayFileAccess|null=>files.get(file)??null;
export const readArchiveCaseRelayRoot=(root:object):ArchiveCaseRelayRootView|null=>{
  const r=roots.get(root);return r?.current()===true?r:null;
};
export const readOriginalArchiveCaseRelayFileRoot=(root:object,raw:SqlConnection,phase:ArchiveCaseRelayPhase):ArchiveCaseRelayRootView|null=>{
  const r=readArchiveCaseRelayRoot(root);return r?.raw===raw&&r.phase===phase?r:null;
};
export const readArchiveCaseRelayRoomRoot=(root:object,operation:ArchiveCaseRelayRootOperation,room:RoomRuntime,
    world:object,raw:SqlConnection,phase:ArchiveCaseRelayPhase):ArchiveCaseRelayRootView|null=>{
  const r=readOriginalArchiveCaseRelayFileRoot(root,raw,phase);
  return r?.operation===operation&&r.room===room&&r.world===world?r:null;
};
type Physical=Readonly<{device:string;inode:string}>;
export type ArchiveCaseRelayDriverInput=Readonly<{
  path:string;mode:ArchiveCaseRelayFileChoice['mode'];owner:OriginalArchiveCaseRelayOwner;scope:Scope;
  choosing():boolean;markTouched():boolean;readSelectedTerminal(raw:SqlConnection,physical:Physical):boolean;
}>;
const driverSelections=new WeakMap<object,ArchiveCaseRelayDriverInput>();
export function consumeArchiveCaseRelayDriverSelection(ticket:object,input:ArchiveCaseRelayDriverInput):boolean{
  if(driverSelections.get(ticket)!==input||!input.choosing())return false;
  driverSelections.delete(ticket);return true;
}
const receiptKeys=['format','edition','mapVersion','roomId','worldSaveId','saveEpoch','installation','physicalDigest','terminalChecksum','frame','tick'] as const;
const frameNo=(v:unknown):v is number=>archiveCaseRelayCounter(v)&&v<=0xffffffff;
export function parseArchiveCaseRelayTerminalReceipt(v:unknown):ArchiveCaseRelayTerminalReceipt|null{
  if(!archiveCaseRelayKeys(v,receiptKeys)||v.format!=='archive-own-foyer-case-relay-v1'||v.edition!=='clockwork-archive-own-case-relay@1'||
    v.mapVersion!=='clockwork-archive-foyer-south-service-study@1'||!archiveCaseRelayScalar(v.roomId)||
    !v.roomId.startsWith('r2:archive-own-case-relay:')||!archiveCaseRelayScalar(v.worldSaveId)||!archiveCaseRelayScalar(v.saveEpoch)||
    !archiveCaseRelayUuid(v.installation)||!archiveCaseRelayHex(v.physicalDigest)||!archiveCaseRelayHex(v.terminalChecksum)||
    !frameNo(v.frame)||v.tick!==v.frame)return null;
  return Object.freeze({format:v.format,edition:v.edition,mapVersion:v.mapVersion,roomId:v.roomId,worldSaveId:v.worldSaveId,
    saveEpoch:v.saveEpoch,installation:v.installation,physicalDigest:v.physicalDigest,terminalChecksum:v.terminalChecksum,frame:v.frame,tick:v.frame});
}
const digestPhysical=(s:Scope,p:Physical)=>archiveCaseRelayDigest(JSON.stringify([s.scope,s.installation,p.device,p.inode]));
const ids=(s:Scope)=>[s.edition,s.mapVersion,s.format,s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.installation,s.bindingDigest] as const;
const markerArgs=['edition','map_version','format','owner_id','room_id','world_save','save_epoch','installation','binding_digest'] as const;
type Header=Readonly<{state:'installing'|'live'|'terminal';boot:number;terminal:string|null}>;
type Cut=Readonly<{receipt:ArchiveCaseRelayTerminalReceipt;terrain:string;player:string;rows:string;journal:string}>;
const regionalDDL='CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const normalBaselinePragmas=[
  'PRAGMA journal_mode = WAL;', 'PRAGMA synchronous = NORMAL;', 'PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;', 'PRAGMA temp_store = MEMORY;', 'PRAGMA cache_size = -16000;',
].join('\n');
const utf=(s:unknown,max:number):s is string=>typeof s==='string'&&s.length>0&&Buffer.byteLength(s,'utf8')<=max&&
  Buffer.from(s,'utf8').toString('utf8')===s;
const canonicalPlayer=(s:unknown):s is string=>{
  try{return utf(s,524288)&&JSON.stringify(JSON.parse(s))===s;}catch{return false;}
};
const headerSame=(a:Header|null,b:Header|null)=>!!a&&!!b&&a.boot===b.boot&&a.state===b.state&&a.terminal===b.terminal;
function parseCut(v:unknown,s:Scope,boot:number,p:Physical):Cut|null{
  try{
    if(!utf(v,550000))return null;
    const q:unknown=JSON.parse(v);
    if(!archiveCaseRelayKeys(q,['receipt','terrain','player','rows','journal'])||!archiveCaseRelayHex(q.terrain)||
      !canonicalPlayer(q.player)||!archiveCaseRelayHex(q.rows)||!archiveCaseRelayHex(q.journal))return null;
    const receipt=parseArchiveCaseRelayTerminalReceipt(q.receipt);
    if(!receipt||receipt.format!==s.format||receipt.edition!==s.edition||receipt.mapVersion!==s.mapVersion||
      receipt.roomId!==s.roomId||receipt.worldSaveId!==s.worldSaveId||receipt.saveEpoch!==s.saveEpoch||receipt.installation!==s.installation||
      receipt.physicalDigest!==digestPhysical(s,p)||
      receipt.terminalChecksum!==archiveCaseRelayDigest(JSON.stringify([ids(s),boot,receipt.physicalDigest,
        receipt.frame,receipt.tick,q.terrain,q.player,q.rows,q.journal])))return null;
    const cut=Object.freeze({receipt,terrain:q.terrain,player:q.player,rows:q.rows,journal:q.journal});
    return JSON.stringify(cut)===v?cut:null;
  }catch{return null;}
}
function readHeader(raw:SqlConnection,s:Scope,p:Physical):Header|null{
  try{
    const rows=raw.all('SELECT * FROM main.'+marker+' LIMIT 2',[]),q=rows[0];
    const r=raw.all('SELECT * FROM main.'+regional+' LIMIT 2',[]);
    const args=ids(s);
    if(rows.length!==1||!q||q.slot!==1||!markerArgs.every((k,i)=>q[k]===args[i])||q.physical_digest!==digestPhysical(s,p)||
      !archiveCaseRelayCounter(q.boot)||r.length!==1||r[0]?.singleton!==1||r[0].map_version!==s.edition)return null;
    if(q.state==='installing'||q.state==='live')return q.terminal===null?Object.freeze({state:q.state,boot:q.boot,terminal:null}):null;
    return q.state==='terminal'&&typeof q.terminal==='string'&&parseCut(q.terminal,s,q.boot,p)?
      Object.freeze({state:q.state,boot:q.boot,terminal:q.terminal}):null;
  }catch{return null;}
}
function ownJournal(raw:SqlConnection,s:Scope){
  const a=raw.all('SELECT * FROM main.'+journalTable+' LIMIT 2',[]),r=a[0];
  if(a.length!==1||!r||r.slot!==1||r.owner_id!==s.ownerId||r.room_id!==s.roomId||
    r.world_save!==s.worldSaveId||r.save_epoch!==s.saveEpoch||r.installation!==s.installation||typeof r.body!=='string')return null;
  const j=parseArchiveCaseRelayJournal(s,r.body);
  return j?Object.freeze({body:r.body,j}):null;
}
const physicalTables=['users','rooms','room_players','player_equipment_state','room_runtime_state','room_systems_state',
  'room_events','sqlite_sequence','schema_migrations'] as const;
function nativeRows(raw:SqlConnection,s:Scope):string|null{
  try{
    const out=[];
    for(const t of physicalTables){
      const limit=t==='room_events'?96:8, a=raw.all('SELECT * FROM main.'+t+' LIMIT ?',[limit+1]);
      if(a.length>limit)return null;
      if(t==='room_players'&&a.some(r=>r.room_id!==s.roomId||r.user_id!==s.ownerId||r.role!==RoomRole.OWNER))return null;
      if(t==='player_equipment_state'&&a.some(r=>r.user_id!==s.ownerId))return null;
      if(t==='room_runtime_state'&&a.length!==0)return null;
      if(t==='room_systems_state'&&a.length!==0)return null;
      if(t==='room_events'&&a.some(r=>r.room_id!==s.roomId))return null;
      const rows=a.map(r=>JSON.stringify(Object.keys(r).sort().map(k=>{
        const v=r[k];
        if(v instanceof Uint8Array)return [k,'blob',Buffer.from(v).toString('base64')];
        if(v===null||typeof v==='number'&&Number.isFinite(v)||typeof v==='string')return [k,'scalar',v];
        throw Error('Unknown original archive SQLite value');
      }))).sort();
      out.push([t,rows]);
    }
    return archiveCaseRelayDigest(JSON.stringify(out));
  }catch{return null;}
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
      if(!end||out.has(name))throw Error('Original Archive native baseline declaration changed');
      const sql=strip(segment.slice(0,end.index+end[0].length));
      const target=type==='index'||type==='trigger'?/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]:name;
      if(!target)throw Error('Original Archive native catalog target changed');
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
  if(!/^[a-z0-9_]+$/.test(name)||out.has(name)||!sql.startsWith('CREATE TABLE '+name+' ('))throw Error('Selected Archive table declaration drift');
  out.set(name,Object.freeze({name,type:'table',owner:name,sql}));
}
function catalogExact(raw:SqlConnection,expected:ReadonlyMap<string,CatalogRow>){
  const rows=raw.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema LIMIT ?',[expected.size+1]);
  if(rows.length!==expected.size)return false;
  const seen=new Set<string>();
  for(const r of rows){
    if(typeof r.name!=='string'||seen.has(r.name))return false;
    const x=expected.get(r.name);
    if(!x||r.type!==x.type||r.tbl_name!==x.owner||r.sql!==x.sql||!archiveCaseRelayCounter(r.rootpage)||
       (x.type==='table'||x.type==='index'?r.rootpage===0:r.rootpage!==0))return false;
    seen.add(r.name);
  }
  return true;
}


export async function openOriginalArchiveCaseRelayPrivateFile(owner:OriginalArchiveCaseRelayOwner,
    choice:ArchiveCaseRelayFileChoice,construction:ArchiveCaseRelayOperatorConstruction){
  const o=readOriginalArchiveCaseRelayOwner(owner);
  const selected=readArchiveCaseRelayOperatorConstruction(construction,owner,choice);
  const prior=choice.mode==='reopen'?parseArchiveCaseRelayTerminalReceipt(choice.previousTerminal):null;
  if(!o||!o.current()||!selected?.current()||typeof choice.path!=='string'||
    (choice.mode==='reopen'?!prior:choice.mode!=='create'||!archiveCaseRelayCounter(choice.nowMs)||
      !utf(choice.displayName,480)||choice.displayName.length>120||choice.displayName!==choice.displayName.trim()||
      /[\u0000-\u001f\u007f]/u.test(choice.displayName)))throw Error('Explicit current original archive private file choice required');
  const scope:Scope=Object.freeze({ownerId:o.ownerId,roomId:o.roomId,worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch,
    bindingDigest:o.bindingDigest,edition:o.edition,mapVersion:o.mapVersion,format:o.format,scope:o.scope,installation:prior?.installation??randomUUID()});
  if(prior&&(prior.format!==o.format||prior.mapVersion!==o.mapVersion||prior.edition!==o.edition||
    prior.roomId!==o.roomId||prior.worldSaveId!==o.worldSaveId||prior.saveEpoch!==o.saveEpoch))
    throw Error('Wrong original archive terminal owner selection');
  const originSql=readSchemaSql(),systemsSql=readRoomSystemsSql(),worldSql=readWorldPersistenceSql(),runtimeSql=readRoomRuntimeSql();
  const ddl=originSql.replace(/\r\n/g,'\n');
  if(ddl.split(normalBaselinePragmas).length!==2)throw Error('Original archive baseline pragma contract changed');
  const catalog=baselineCatalog([originSql,systemsSql,worldSql,runtimeSql]);
  if(catalog.size!==37)throw Error('Original archive native baseline schema changed');
  addExactTable(catalog,regional,regionalDDL);addExactTable(catalog,marker,ARCHIVE_CASE_RELAY_MARKER_DDL);
  addExactTable(catalog,journalTable,ARCHIVE_CASE_RELAY_JOURNAL_DDL);
  const migrateRefs=[
    [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,checksumOf(originSql)],
    [ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,checksumOf(systemsSql)],
    [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,checksumOf(worldSql)],
    [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,checksumOf(runtimeSql)],
  ];
  const ownerCurrent=()=>readOriginalArchiveCaseRelayOwner(owner)===o&&o.current();
  const choosing=()=>ownerCurrent()&&selected.current();
  function rowsBelong(raw:SqlConnection,roomRequired:boolean){
    const u=raw.all('SELECT id,display_name FROM main.users LIMIT 2',[]),displayName=u[0]?.display_name;
    const r=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick,access_mode,password_hash,party_mode FROM main.rooms LIMIT 2',[]),a=r[0];
    const v=raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version LIMIT 5',[]);
    return u.length===1&&u[0]?.id===scope.ownerId&&utf(displayName,480)&&displayName.length<=120&&
      displayName.trim()===displayName&&!/[\u0000-\u001f\u007f]/u.test(displayName)&&
      (choice.mode!=='create'||displayName===choice.displayName)&&v.length===migrateRefs.length&&v.every((n,i)=>
      n.version===migrateRefs[i]?.[0]&&n.name===migrateRefs[i]?.[1]&&n.checksum===migrateRefs[i]?.[2]&&archiveCaseRelayCounter(n.applied_at))&&
      (roomRequired?r.length===1&&a?.id===scope.roomId&&a.owner_id===scope.ownerId&&a.status===RoomStatus.CLOSED&&
        a.world_seed===ARCHIVE_CASE_RELAY_SEED&&a.max_players===1&&a.access_mode==='PUBLIC'&&a.password_hash===null&&
        a.party_mode==='NONE'&&frameNo(a.world_tick):r.length===0)&&
      ['user_sessions','ai_item_instances','ai_alchemy_recipes'].every(t=>raw.get('SELECT 1 FROM main.'+t+' LIMIT 1',[])===undefined);
  }
  function verifyTerminal(raw:SqlConnection,h:Header|null,physical:Physical):Cut|null{
    try{
      if(!h||h.state!=='terminal'||!catalogExact(raw,catalog)||!rowsBelong(raw,true))return null;
      const c=parseCut(h.terminal,scope,h.boot,physical),j=ownJournal(raw,scope),w=archiveCaseRelayStoredTerrain(raw,scope.roomId);
      if(!c||!j||!w||c.terrain!==w.digest||c.receipt.frame!==w.frame||
        c.journal!==archiveCaseRelayDigest(j.body)||c.rows!==nativeRows(raw,scope)||
        !archiveCaseRelayColdGraphVerifiable(j.j.progress,j.j.graph)||
        raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[scope.roomId])?.world_tick!==c.receipt.tick||
        raw.get('SELECT 1 FROM main.room_players WHERE room_id=? AND user_id=?',[scope.roomId,scope.ownerId])===undefined)return null;
      return c;
    }catch{return null;}
  }
  const ticket=Object.freeze({});
  let cold:Cut|null=null;
  const driverInput:ArchiveCaseRelayDriverInput=Object.freeze({path:choice.path,mode:choice.mode,owner,scope,
    choosing,markTouched:()=>choosing()&&selected.markTouched(),
    readSelectedTerminal(raw:SqlConnection,physical:Physical){
      if(!prior||!choosing())return false;
      const c=verifyTerminal(raw,readHeader(raw,scope,physical),physical);
      if(!c||JSON.stringify(c.receipt)!==JSON.stringify(prior)||cold&&JSON.stringify(cold)!==JSON.stringify(c)||!choosing())return false;
      cold=c;return true;
    },
  });
  driverSelections.set(ticket,driverInput);
  const native=await openOriginalArchiveCaseRelayNativeRoot(driverInput,ticket);
  const {raw,db,physical}=native;
  const file:OriginalArchiveCaseRelayFile=Object.freeze({[fileBrand]:true as const});
  // This fixed terrain generation belongs to the selected installation, including true cold reopen.
  const terrainEpochRef=scope.installation;
  let world:WorldSim|null=null,room:RoomRuntime|null=null,held=false,closed=false,working=false,admitted=false;
  let h:Header|null=null;
  let terminalProof:ArchiveCaseRelayActorDrain|null=null,terminalCut:Cut|null=null;
  const hRead=()=>readHeader(raw,scope,physical);
  const no=Object.freeze({kind:'denied'} as const),uncertain=Object.freeze({kind:'uncertain'} as const);
  function hold(){held=true;native.hold();}
  const nativeCurrent=(inside:boolean)=>!closed&&!held&&ownerCurrent()&&native.current(inside)&&
    isOriginalArchiveCaseRelayPrivateNativeRaw(raw)&&Object.getPrototypeOf(db)===SqliteDb.prototype&&
    SqliteDb.prototype.connection.call(db)===raw&&raw.isTransactionActive?.()===inside&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===inside;
  function ownsRoom(r:RoomRuntime,w:object){
    return room!==null&&room===r&&world!==null&&world===w&&Object.getPrototypeOf(r)===RoomRuntime.prototype&&
      r.db===db&&r.id===scope.roomId&&r.state.roomId===scope.roomId&&r.ownerId===scope.ownerId&&r.worldSaveHost===world&&
      r.status===RoomStatus.OPEN&&isArchiveCaseRelayNativeWorld(world,scope.roomId);
  }
  function requireRows(before:Header,inside:boolean,roomRequired:boolean){
    return nativeCurrent(inside)&&headerSame(before,hRead())&&catalogExact(raw,catalog)&&rowsBelong(raw,roomRequired)&&
      headerSame(before,hRead())&&nativeCurrent(inside);
  }
  function current(phase:ArchiveCaseRelayPhase){
    try{return !!h&&h.state==='live'&&!!room&&!!world&&ownsRoom(room,world)&&requireRows(h,phase==='active',true);}
    catch{return false;}
  }
  function installingRoomCurrent(r:RoomRuntime,w:WorldSim,phase:ArchiveCaseRelayPhase){
    try{return !!h&&h.state==='installing'&&ownsRoom(r,w)&&requireRows(h,phase==='active',true);}catch{return false;}
  }
  function coldCurrent(phase:ArchiveCaseRelayPhase){
    try{return choice.mode==='reopen'&&!!h&&h.state==='terminal'&&requireRows(h,phase==='active',true);}catch{return false;}
  }
  function terminalConfirmed(){
    try{return !working&&!!h&&h.state==='terminal'&&!!terminalCut&&nativeCurrent(false)&&
      JSON.stringify(verifyTerminal(raw,hRead(),physical))===JSON.stringify(terminalCut)&&nativeCurrent(false);}
    catch{return false;}
  }
  function setHeader(before:Header,next:Header){
    return raw.run('UPDATE main.'+marker+' SET state=?,boot=?,terminal=? WHERE slot=1 AND installation=? AND owner_id=? '+
      'AND world_save=? AND save_epoch=? AND state=? AND boot=? AND terminal IS ?',
      [next.state,next.boot,next.terminal,scope.installation,scope.ownerId,scope.worldSaveId,scope.saveEpoch,before.state,before.boot,before.terminal]).changes===1&&
      headerSame(next,hRead());
  }
  const bodyActual=()=>world?.physics.bodies.get(scope.ownerId)??null;
  const oneSeat=()=>!!room&&!!world&&room.members.size===1&&room.members.get(scope.ownerId)?.role===RoomRole.OWNER&&
    room.state.players.length===1&&world.playerCount===1&&world.physics.bodies.size===1&&bodyActual()!==null;
  const empty=()=>!!room&&!!world&&room.members.size===0&&room.state.players.length===0&&world.playerCount===0&&world.physics.bodies.size===0;
  const counters=()=>[raw.get('SELECT total_changes() AS n',[])?.n,raw.get('PRAGMA main.schema_version',[])?.schema_version,
    raw.get('PRAGMA main.data_version',[])?.data_version];
  const countersSame=(before:readonly unknown[])=>before.every(archiveCaseRelayCounter)&&counters().every((n,i)=>n===before[i]);
  type Pin=NonNullable<ReturnType<typeof readArchiveCaseRelayActorTurn>>;
  function livePin(proof:unknown,op:'move'|'pin'|'turn'|'lookup',phase:ArchiveCaseRelayPhase):Pin|null {
    const p=readArchiveCaseRelayActorTurn(file,proof,op,phase);
    return p&&p.current()&&archiveCaseRelayScalar(p.seatRef)&&archiveCaseRelayUuid(p.attemptEpoch)&&
      p.body===bodyActual()&&oneSeat()&&p.frame===world!.frame&&p.tick===room!.state.meta.tick&&p.frame===p.tick&&
      !!p.body&&archiveCaseRelayDryFoot(world!,p.body.x,p.body.y,p.body.z)?p:null;
  }
  function withRoot<T>(operation:ArchiveCaseRelayRootOperation,phase:ArchiveCaseRelayPhase,before:Header,
      work:(root:ArchiveCaseRelayRoot)=>T,pin:Pin|null=null,resumeFrame?:number,bodyOverride?:DynamicBody|null):T|null{
    if(!room||!world||!ownsRoom(room,world))return null;
    const r=room,w=world,root:ArchiveCaseRelayRoot=Object.freeze({[rootBrand]:true as const});
    const tick=resumeFrame??r.state.meta.tick,frame=resumeFrame??w.frame,nowMs=r.clock.nowMs();
    const b=bodyOverride===undefined?pin?.body??bodyActual():bodyOverride;
    const pose=()=>b?[b.x,b.y,b.z,b.vx,b.vy,b.vz,b.state,b.stateTimer,b.carriedBy,b.carrying]:null;
    const initial=JSON.stringify(pose());
    if(!frameNo(frame)||frame!==tick||!archiveCaseRelayCounter(nowMs))return null;
    const isCurrent=()=>{
      try{
        if(roots.get(root)!==v||!ownsRoom(r,w)||!requireRows(before,phase==='active',true))return false;
        if(operation==='resume'||operation==='admit')return true;
        return w.frame===frame&&r.state.meta.tick===tick&&bodyActual()===b&&JSON.stringify(pose())===initial&&
          (pin===null||pin.current());
      }catch{return false;}
    };
    const v:ArchiveCaseRelayRootView=Object.freeze({...scope,file,room:r,world:w,raw,db,phase,operation,region:'clockwork-archive',
      frame,tick,roomTick:tick,nowMs,terrainEpochRef,seatRef:pin?.seatRef??scope.ownerId,attemptEpoch:pin?.attemptEpoch??null,body:b,current:isCurrent,
      mayCheckpointPlayer:()=>phase==='active'&&(operation==='admit'||operation==='capture'||operation==='turn')&&isCurrent()});
    roots.set(root,v);
    try{
      if(!isCurrent())return null;
      const out=work(root);
      if(out!==null&&(typeof out==='object'||typeof out==='function')&&'then' in (out as object))
        throw Error('Original archive native root may not escape synchronously');
      return out;
    }finally{roots.delete(root);}
  }
  try{
    if(choice.mode==='create'){
      const createNow=choice.nowMs,displayName=choice.displayName;
      native.run('install',choosing,()=>{
        if(!nativeCurrent(true)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
          throw Error('Selected original archive file is not vacant');
        raw.exec(regionalDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        raw.exec(ARCHIVE_CASE_RELAY_MARKER_DDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        raw.exec(ARCHIVE_CASE_RELAY_JOURNAL_DDL.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(raw.run('INSERT INTO main.'+regional+' VALUES(1,?)',[scope.edition]).changes!==1||
          raw.run('INSERT INTO main.'+marker+" VALUES(1,?,?,?,?,?,?,?,?,?,?,0,'installing',NULL)",
            [...ids(scope),digestPhysical(scope,physical)]).changes!==1||
          raw.run('INSERT INTO main.'+journalTable+' VALUES(1,?,?,?,?,?,?)',
            [scope.worldSaveId,scope.saveEpoch,scope.ownerId,scope.roomId,scope.installation,emptyArchiveCaseRelayJournal(scope)]).changes!==1)
          throw Error('Selected original archive stamps failed');
        raw.exec(ddl.replace(normalBaselinePragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,
          checksum:migrateRefs[0]![2],applied_at:createNow});
        createUser(db,{id:scope.ownerId,displayName,nowMs:createNow});
        const emptyBag=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
        if(raw.run("UPDATE main.users SET inventory_json=? WHERE id=? AND inventory_json='{}'",[emptyBag,scope.ownerId]).changes!==1)
          throw Error('Original archive canonical empty no-grant bag was not installed');
        if(!migrateRoomSystems(db,createNow).applied||!migrateWorldPersistence(db,createNow).applied||
          !migrateRoomRuntime(db,createNow).applied||!catalogExact(raw,catalog)||!rowsBelong(raw,false)||!choosing())
          throw Error('Selected original archive native baseline uncertain');
      });
      h=hRead();
      if(h?.state!=='installing'||!requireRows(h,false,false))throw Error('Original archive baseline not positively committed');
    }else{
      h=hRead();
      if(h?.state!=='terminal'||!verifyTerminal(raw,h,physical)||!cold||!nativeCurrent(false))
        throw Error('Original archive prior terminal not positively selected');
    }
  }catch(e){hold();throw e;}
  function readProgress():ArchiveCaseRelayProgress|null{
    try{
      if(!current('idle')||!admitted)return null;
      const j=ownJournal(raw,scope);
      return j&&archiveCaseRelayStoredGraphCurrent(file,j.j.progress,j.j.graph)&&current('idle')?j.j.progress:null;
    }catch{return null;}
  }
  function readTurn<T>(proof:unknown,operation:'move'|'pin',run:(root:ArchiveCaseRelayRoot)=>T):T|null{
    if(working||!admitted||!current('idle')||!h)return null;
    const p=livePin(proof,operation,'idle');
    if(!p)return null;
    working=true;
    try{
      return withRoot(operation,'idle',h,run,p);
    }catch{if(operation==='move')hold();return null;}
    finally{working=false;}
  }
  function lookupRequest(value:ArchiveCaseRelayCommand,proof:unknown):LookupOutcome{
    const c=parseArchiveCaseRelayCommand(value);
    if(!c||working||!current('idle')||!livePin(proof,'lookup','idle'))return uncertain;
    const j=ownJournal(raw,scope);
    if(!j||!archiveCaseRelayStoredGraphCurrent(file,j.j.progress,j.j.graph)||!livePin(proof,'lookup','idle'))return uncertain;
    const receipt=readArchiveCaseRelayReceipt(j.j,c);
    if(receipt)return Object.freeze({kind:'recorded',receipt});
    return j.j.entries.some(e=>e.command.ref===c.ref)?uncertain:Object.freeze({kind:'absent'});
  }
  function runWork(value:ArchiveCaseRelayCommand,proof:unknown,snapshot?:(root:ArchiveCaseRelayRoot)=>string|null):WorkOutcome{
    const c=parseArchiveCaseRelayCommand(value),before=h;
    if(!c||working||!admitted||!before||!current('idle')||!snapshot)return no;
    const outer=livePin(proof,'turn','idle');
    if(!outer||c.attemptEpoch!==outer.attemptEpoch)return no;
    const j=ownJournal(raw,scope);
    if(!j||!archiveCaseRelayStoredGraphCurrent(file,j.j.progress,j.j.graph))return uncertain;
    const recorded=readArchiveCaseRelayReceipt(j.j,c);
    if(recorded)return Object.freeze({kind:'recorded',receipt:recorded});
    if(j.j.entries.some(e=>e.command.ref===c.ref))return no;
    working=true;
    try{
      const candidate=native.run('turn',()=>{const q=livePin(proof,'turn',raw.isTransactionActive?.()===true?'active':'idle');
        return !!q&&q.seatRef===outer.seatRef&&q.body===outer.body&&q.frame===outer.frame&&q.tick===outer.tick&&q.attemptEpoch===outer.attemptEpoch;
      },()=>{
        const p=livePin(proof,'turn','active');
        if(!p||ownJournal(raw,scope)?.body!==j.body)throw Error('Original archive turn basis changed');
        return withRoot('turn','active',before,root=>{
          const s=stageOriginalArchiveCaseRelayWork(root,j.j.progress,j.j.graph,c);
          if(!s)return null;
          const n=appendArchiveCaseRelayJournal(scope,j.j,c,s.evidence);
          if(!n||!native.casJournal(j.body,n.body,c,s.evidence)||!readArchiveCaseRelayRoot(root)||
             ownJournal(raw,scope)?.body!==n.body)throw Error('Original archive single journal CAS not proved');
          const player=native.checkpointTurn(()=>snapshot(root));
          if(!canonicalPlayer(player)||!readArchiveCaseRelayRoot(root)||ownJournal(raw,scope)?.body!==n.body)
            throw Error('Original archive actor snapshot did not settle in the exact journal turn');
          return Object.freeze({stage:s.stage,next:n});
        },p);
      });
      if(!candidate)return no;
      const q=ownJournal(raw,scope);
      if(!q||q.body!==candidate.next.body||!current('idle')||!livePin(proof,'turn','idle')||
         !publishArchiveCaseRelayCommittedGraph(file,candidate.stage,q.j.progress,q.j.graph)){
        hold();return uncertain;
      }
      return Object.freeze({kind:'committed',receipt:candidate.next.receipt});
    }catch{hold();return uncertain;}
    finally{working=false;}
  }
  const view:ArchiveCaseRelayFileAccess=Object.freeze({...scope,file,raw,db,owner,mode:choice.mode,terrainEpochRef,
    current,installingRoomCurrent,coldCurrent,terminalConfirmed,ownsRoom,readProgress,readTurn,runWork,lookupRequest});
  files.set(file,view);
  return Object.freeze({...view,
    createWorld(){
      if(world||working||held||closed||!choosing()||!nativeCurrent(false))return null;
      world=createArchiveCaseRelayNativeWorld(scope.roomId);return world;
    },
    attachRoom(build:(db:SqliteDb,world:WorldSim)=>RoomRuntime){
      const w=world,before=h;
      if(room||!w||!before||working||held||closed||!choosing())return null;
      working=true;
      try{
        if(choice.mode==='create'){
          room=native.run('install',choosing,()=>{
            if(!requireRows(before,true,false))throw Error('Selected archive room construction basis changed');
            const r=build(db,w);
            const row=raw.get('SELECT status FROM main.rooms WHERE id=? AND owner_id=?',[scope.roomId,scope.ownerId]);
            if(!row||(row.status!==RoomStatus.CLOSED&&raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
              [RoomStatus.CLOSED,scope.roomId,scope.ownerId,row.status]).changes!==1)||!requireRows(before,true,true))
              throw Error('Selected archive DB room was not private/non-listed');
            return r;
          });
        }else{
          if(!coldCurrent('idle')||!verifyTerminal(raw,before,physical))return null;
          room=build(db,w);
        }
        if(!ownsRoom(room,w)||!empty()||w.frame!==0||room.state.meta.tick!==0||!requireRows(before,false,true)){
          hold();return null;
        }
        return room;
      }catch{hold();return null;}
      finally{working=false;}
    },
    installFresh(){
      const r=room,w=world,before=h;
      if(choice.mode!=='create'||!r||!w||!before||working||!choosing()||!empty()||
        !installingRoomCurrent(r,w,'idle'))return false;
      const next:Header=Object.freeze({...before,state:'live'});
      working=true;
      try{
        const target=native.run('install',choosing,()=>{
          const t=withRoot('install','active',before,root=>{
            const v=readArchiveCaseRelayRoot(root),j=ownJournal(raw,scope);
            if(!v||!j||j.j.progress.seq!==0)return null;
            const image=installArchiveCaseRelayNativeTerrain(v,v.nowMs,v.current);
            return image&&bindArchiveCaseRelayStoredGraph(root,'install',j.j.progress,j.j.graph)?image:null;
          });
          if(!t||!empty()||!setHeader(before,next))throw Error('Original archive full install did not land');
          return t;
        });
        h=next;
        if(!current('idle')||archiveCaseRelayStoredTerrain(raw,scope.roomId)?.digest!==target||
           !archiveCaseRelayHotTerrain(w,scope.roomId)){hold();return false;}
        return true;
      }catch{hold();return false;}
      finally{working=false;}
    },
    admit(join:(root:ArchiveCaseRelayRoot)=>boolean){
      const r=room,w=world,before=h;
      if(choice.mode!=='create'||!r||!w||!before||admitted||working||!empty()||!current('idle'))return false;
      working=true;
      try{
        const ok=native.run('admit',ownerCurrent,()=>{
          const old=ownJournal(raw,scope);
          if(!old||old.j.progress.seq!==0||!withRoot('admit','active',before,join)||!oneSeat()||
            !nativeRows(raw,scope)||!nativeCurrent(true)||ownJournal(raw,scope)?.body!==old.body)
            throw Error('Actual archive owner admission not confirmed');
          return true;
        });
        const b=bodyActual();
        if(!ok||!current('idle')||!oneSeat()||!b||!archiveCaseRelayDryFoot(w,b.x,b.y,b.z,true)){
          hold();return false;
        }
        admitted=true;return true;
      }catch{hold();return false;}
      finally{working=false;}
    },
    resume(restore:(root:ArchiveCaseRelayRoot,playerCut:string)=>boolean){
      const r=room,w=world,before=h;
      if(choice.mode!=='reopen'||!r||!w||!before||admitted||working||!empty()||!coldCurrent('idle')||!ownerCurrent())return false;
      const c=verifyTerminal(raw,before,physical);
      if(!c||!cold||JSON.stringify(c)!==JSON.stringify(cold))return false;
      const next:Header=Object.freeze({state:'live',boot:before.boot+1,terminal:null});
      if(!archiveCaseRelayCounter(next.boot))return false;
      working=true;
      try{
        native.run('resume',ownerCurrent,()=>{
          const n=counters(),j=ownJournal(raw,scope);
          const ok=j&&withRoot('resume','active',before,root=>{
            const v=readArchiveCaseRelayRoot(root);
            return !!v&&restoreArchiveCaseRelayNativeTerrain(v,c.receipt.frame,c.terrain,v.current)&&
              bindArchiveCaseRelayStoredGraph(root,'resume',j.j.progress,j.j.graph)&&restore(root,c.player)&&v.current();
          },null,c.receipt.frame);
          if(!ok||!oneSeat()||w.frame!==c.receipt.frame||r.state.meta.tick!==c.receipt.tick||!countersSame(n)||
            nativeRows(raw,scope)!==c.rows||!setHeader(before,next))throw Error('Original archive native cold restore changed saved authority');
        });
        h=next;
        const b=bodyActual();
        if(!current('idle')||!oneSeat()||!b||!archiveCaseRelayDryFoot(w,b.x,b.y,b.z)||
          nativeRows(raw,scope)!==c.rows){hold();return false;}
        admitted=true;return true;
      }catch{hold();return false;}
      finally{working=false;}
    },
    capture(proof:ArchiveCaseRelayActorDrain,snapshot:(root:ArchiveCaseRelayRoot)=>string|null){
      const r=room,w=world,before=h;
      const drain=()=>readArchiveCaseRelayActorDrain(file,proof);
      if(!r||!w||!before||working||!admitted||!oneSeat()||!current('idle')||!drain())return false;
      working=true;
      try{
        const next=native.run('capture',drain,()=>{
          const j=ownJournal(raw,scope);
          const terminal=j&&archiveCaseRelayStoredGraphCurrent(file,j.j.progress,j.j.graph)&&withRoot('capture','active',before,root=>{
            const v=readArchiveCaseRelayRoot(root);
            if(!v||!drain())return null;
            const terrain=captureArchiveCaseRelayNativeTerrain(v,v.frame,v.nowMs,v.current);
            const player=snapshot(root),rows=nativeRows(raw,scope),journal=archiveCaseRelayDigest(j.body);
            if(!terrain||!canonicalPlayer(player)||!rows||ownJournal(raw,scope)?.body!==j.body||!drain()||!v.current())return null;
            const {frame,tick}=v,physicalDigest=digestPhysical(scope,physical);
            const terminalChecksum=archiveCaseRelayDigest(JSON.stringify([ids(scope),before.boot,physicalDigest,frame,tick,
              terrain,player,rows,journal]));
            const exact=parseArchiveCaseRelayTerminalReceipt({format:scope.format,edition:scope.edition,mapVersion:scope.mapVersion,
              roomId:scope.roomId,worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch,installation:scope.installation,
              physicalDigest,terminalChecksum,frame,tick});
            return exact?JSON.stringify({receipt:exact,terrain,player,rows,journal}):null;
          });
          if(!terminal)throw Error('Original archive native terminal cut could not be sealed');
          const out:Header=Object.freeze({...before,state:'terminal',terminal});
          if(!setHeader(before,out)||!verifyTerminal(raw,out,physical))throw Error('Original archive terminal cut could not be read back');
          return out;
        });
        h=next;terminalCut=verifyTerminal(raw,next,physical);
        if(!terminalCut||!nativeCurrent(false)){hold();return false;}
        terminalProof=proof;return true;
      }catch{hold();return false;}
      finally{working=false;}
    },
    closeOperatorTerminal(proof:ArchiveCaseRelayActorDrain){
      if(terminalProof!==proof||!terminalCut||!terminalConfirmed()||!readArchiveCaseRelayActorDrain(file,proof))return null;
      const receipt=terminalCut.receipt;
      if(!native.closeTerminal()){hold();return null;}
      closed=true;terminalProof=null;return receipt;
    },
    hold,
  });
}

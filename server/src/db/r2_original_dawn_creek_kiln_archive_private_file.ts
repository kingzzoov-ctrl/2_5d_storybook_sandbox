/** Own four-region file. Tokens are lexical; no ordinary file or room accepts this authority. */
import {createHash,randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import type {DynamicBody} from '../../../shared/types/physics.ts';
import {DCKA_REGIONS,isDckaRegion,isDckaVisit,isDawnCreekKilnArchiveChoiceNonce,parseDckaGameCommand,isDckaCrossOp,
  type DckaBusinessCommand,type DckaCrossCommand,type DckaGameCommand,type DckaGameReceipt} from '../../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts';
import {DAWN_CREEK_KILN_ARCHIVE_FORMAT,ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_EDITION,readOriginalDawnCreekKilnArchiveOwner,
  type OriginalDawnCreekKilnArchiveOwner} from '../auth/r2_original_dawn_creek_kiln_archive_owner.ts';
import {readDawnCreekKilnArchiveOperatorConstruction,markDawnCreekKilnArchiveOperatorFileTouched,
  type DawnCreekKilnArchiveOperatorConstruction} from '../net/r2_dawn_creek_kiln_archive_operator_selection.ts';
import {readDawnCreekKilnArchiveActorTurn,readDawnCreekKilnArchiveActorDrain,type DawnCreekKilnArchiveActorDrain,
  admitDawnCreekKilnArchivePlayer,resumeDawnCreekKilnArchivePlayer,captureDawnCreekKilnArchivePlayer}
  from '../net/r2_dawn_creek_kiln_archive_actor.ts';
import {RoomRuntime} from '../net/room.ts';
import type {WorldSim} from '../sim/world_sim.ts';
import {SqliteDb,openOriginalDawnCreekKilnArchiveNativeRoot,isOriginalDawnCreekKilnArchivePrivateNativeRaw,
  readOriginalNodeSqliteNativeTransactionActive,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,
  R2_ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_FILE_MARKER as marker,type SqlConnection} from './driver.sqlite.ts';
import {createUser,checksumOf,readSchemaSql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,RoomStatus,RoomRole,AccessMode,observePlayerLedger,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,ROOM_RUNTIME_MIGRATION_VERSION,
  PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_VERSION,PLAYER_LEDGER_TOTAL_KEY} from './repo.ts';
import {LIVING_WORLD_DDL} from './livingworld_schema.ts';
import {DCKA_DAWN_INCUMBENT_TABLE,DCKA_DAWN_INCUMBENT_DDL,captureDckaDawnIncumbent} from '../npc/r2_dcka_dawn_incumbent.ts';
import {DCKA_BUSINESS_TABLE,DCKA_BUSINESS_DDL,dckaBusinessScopeText,emptyDckaBusiness,readDckaBusiness,readDckaBusinessReceipt,
  parseDckaAnyBusinessCommand,type DckaBusinessScope,type DckaBusinessImage,type DckaInternalBusinessCommand}
  from './r2_dawn_creek_kiln_archive_business_journal.ts';
import {bindDckaBusinessNative,prepareDckaBusinessWork,canSealDckaBusiness,validDckaBusinessCut,dckaArchiveLeafCanLeave} from '../net/r2_dawn_creek_kiln_archive_work.ts';
import {DAWN_CREEK_KILN_ARCHIVE_CROSSING_TABLE as crossing,DAWN_CREEK_KILN_ARCHIVE_CROSSING_DDL as crossingDDL,
  DAWN_CREEK_KILN_ARCHIVE_CROSSING_EMPTY_BODY as emptyCrossing,checkDawnCreekKilnArchiveCrossingScope,
  parseDawnCreekKilnArchiveCrossingAction,parseDawnCreekKilnArchiveCrossingJournal,reduceDawnCreekKilnArchiveCrossing,
  lookupDawnCreekKilnArchiveCrossing,nextDawnCreekKilnArchiveCrossing,type DawnCreekKilnArchiveCrossingReceipt,
  type DawnCreekKilnArchiveRegion,type DawnCreekKilnArchiveVisit} from './r2_dawn_creek_kiln_archive_crossing_journal.ts';
import {DAWN_CREEK_KILN_ARCHIVE_NATIVE_LANDINGS,createDawnCreekKilnArchiveWorld,
  installDawnCreekKilnArchiveTerrain,captureDawnCreekKilnArchiveTerrain,resumeDawnCreekKilnArchiveTerrain,
  inspectDawnCreekKilnArchiveTerrain} from '../sim/r2_dawn_creek_kiln_archive_native.ts';
export {DAWN_CREEK_KILN_ARCHIVE_FORMAT};
type Region=DawnCreekKilnArchiveRegion;
type Visit=DawnCreekKilnArchiveVisit;
type Phase='idle'|'active';
export type DawnCreekKilnArchiveRoomOperation='install'|'resume'|'admit'|'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle'|'chapter'|'chapter-read';
export type DawnCreekKilnArchiveActorOperation='move'|'pin'|'chapter'|'chapter-read'|'cross'|'lookup'|'ecology';
const fileBrand:unique symbol=Symbol('selected four-region physical file');
const rootBrand:unique symbol=Symbol('lexical four-region writer');
export type DawnCreekKilnArchiveFile=Readonly<{[fileBrand]:true}>;
export type DawnCreekKilnArchiveRoot=Readonly<{[rootBrand]:true}>;
type Scope=DckaBusinessScope&Readonly<{format:typeof DAWN_CREEK_KILN_ARCHIVE_FORMAT;
  edition:typeof ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_EDITION;bindingDigest:string;scope:string}>;
type Physical=Readonly<{device:string;inode:string}>;
type Native=Readonly<{room:RoomRuntime;world:WorldSim;terrainEpochRef:string}>;
type Rooms=Readonly<Record<Region,Native>>;
type Journal=NonNullable<ReturnType<typeof parseDawnCreekKilnArchiveCrossingJournal>>;
type History=Readonly<{journal:Journal;route:string;business:DckaBusinessImage}>;
type RoomImage=Readonly<{roomId:string;terrainEpochRef:string;frame:number;tick:number}>;
type StageLanding=Readonly<{fromRoomId:string;x:number;y:number}>;
type Header=Readonly<{state:'installing'|'live'|'terminal';boot:number;terminal:string|null}>;
type Frames=Readonly<Record<Region,number>>;
type Terrain=Readonly<Record<Region,string>>;
export type DawnCreekKilnArchiveTerminalReceipt=Readonly<Pick<Scope,'format'|'edition'|'dawnRoomId'|'creekRoomId'|'kilnRoomId'|'archiveRoomId'|
  'worldSaveId'|'saveEpoch'|'installation'>&{physicalDigest:string;terminalChecksum:string;visit:Visit;region:Region;frames:Frames}>;
type Cut=Readonly<{receipt:DawnCreekKilnArchiveTerminalReceipt;terrain:Terrain;player:string;rows:string;route:string;business:string;incumbent:string}>;
const counter=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&!Object.is(x,-0);
const tick=(x:unknown):x is number=>counter(x)&&x<=0xffffffff;
const hash=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.exec(x)?.[0]===x;
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const uuid=isDawnCreekKilnArchiveChoiceNonce;
const names=Object.freeze({dawn:'dawnRoomId',creek:'creekRoomId',kiln:'kilnRoomId',archive:'archiveRoomId'} as const);
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>{
  if(!v||typeof v!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length)return false;
  return keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
};
const roomId=(x:unknown,r:Region):x is string=>typeof x==='string'&&x.startsWith('r2:dcka:'+r+':')&&key(x.slice(('r2:dcka:'+r+':').length));
const isFrames=(x:unknown):x is Frames=>exact(x,DCKA_REGIONS)&&DCKA_REGIONS.every(r=>tick(x[r]));
const isTerrain=(x:unknown):x is Terrain=>exact(x,DCKA_REGIONS)&&DCKA_REGIONS.every(r=>typeof x[r]==='string'&&x[r].length>0&&x[r].length<=2*1024*1024);
const terminalKeys=['format','edition','dawnRoomId','creekRoomId','kilnRoomId','archiveRoomId','worldSaveId','saveEpoch','installation',
  'physicalDigest','terminalChecksum','visit','region','frames'] as const;
export function parseDawnCreekKilnArchiveTerminalReceipt(value:unknown):DawnCreekKilnArchiveTerminalReceipt|null{
  try{
    if(!exact(value,terminalKeys)||value.format!==DAWN_CREEK_KILN_ARCHIVE_FORMAT||value.edition!==ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_EDITION||
      !roomId(value.dawnRoomId,'dawn')||!roomId(value.creekRoomId,'creek')||!roomId(value.kilnRoomId,'kiln')||
      !roomId(value.archiveRoomId,'archive')||!key(value.worldSaveId)||!key(value.saveEpoch)||!uuid(value.installation)||
      !hex(value.physicalDigest)||!hex(value.terminalChecksum)||!isDckaVisit(value.visit)||!isDckaRegion(value.region)||!isFrames(value.frames))return null;
    return Object.freeze({format:value.format,edition:value.edition,dawnRoomId:value.dawnRoomId,creekRoomId:value.creekRoomId,
      kilnRoomId:value.kilnRoomId,archiveRoomId:value.archiveRoomId,worldSaveId:value.worldSaveId,saveEpoch:value.saveEpoch,installation:value.installation,
      physicalDigest:value.physicalDigest,terminalChecksum:value.terminalChecksum,visit:value.visit,region:value.region,
      frames:Object.freeze({...value.frames})});
  }catch{return null;}
}
const ids=(s:Scope)=>[s.format,s.edition,s.scope,s.bindingDigest,s.ownerId,s.worldSaveId,s.saveEpoch,s.installation,
  s.dawnRoomId,s.creekRoomId,s.kilnRoomId,s.archiveRoomId] as const;
const phys=(s:Scope,p:Physical)=>hash(JSON.stringify([ids(s),p.device,p.inode]));
const terrainEpoch=(s:Scope,p:Physical,r:Region)=>hash(JSON.stringify(['dcka-terrain@1',phys(s,p),r,s[names[r]]]));
const markerDDL='CREATE TABLE '+marker+' (slot INTEGER PRIMARY KEY CHECK(slot=1),format TEXT NOT NULL,edition TEXT NOT NULL,'+
  'scope TEXT NOT NULL,binding_digest TEXT NOT NULL,owner_id TEXT NOT NULL,world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,'+
  'installation TEXT NOT NULL,dawn_room TEXT NOT NULL,creek_room TEXT NOT NULL,kiln_room TEXT NOT NULL,archive_room TEXT NOT NULL,'+
  'physical_digest TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN (\'installing\',\'live\',\'terminal\')),'+
  'boot INTEGER NOT NULL CHECK(boot>=0),terminal TEXT,CHECK((state=\'terminal\')=(terminal IS NOT NULL))) STRICT';
const regionalDDL='CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const markerCols=['format','edition','scope','binding_digest','owner_id','world_save','save_epoch','installation',
  'dawn_room','creek_room','kiln_room','archive_room'] as const;
function readHeader(raw:SqlConnection,s:Scope,p:Physical):Header|null{
  const m=raw.all('SELECT * FROM main.'+marker+' LIMIT 2',[]),r=m[0],q=raw.all('SELECT * FROM main.'+regional+' LIMIT 2',[]);
  if(m.length!==1||!r||r.slot!==1||q.length!==1||q[0]?.singleton!==1||q[0].map_version!==s.format||
    markerCols.some((k,i)=>r[k]!==ids(s)[i])||r.physical_digest!==phys(s,p)||!counter(r.boot)||
    !(r.state==='installing'||r.state==='live'||r.state==='terminal')||
    (r.state==='terminal'?typeof r.terminal!=='string':r.terminal!==null))return null;
  return Object.freeze({state:r.state,boot:r.boot,terminal:r.terminal as string|null});
}
const sameHeader=(a:Header|null,b:Header|null)=>!!a&&!!b&&a.state===b.state&&a.boot===b.boot&&a.terminal===b.terminal;
export type DawnCreekKilnArchiveDriverInput=Readonly<{
  path:string;mode:'create'|'reopen';owner:OriginalDawnCreekKilnArchiveOwner;scope:Scope;
  choosing():boolean;markTouched():boolean;readSelectedTerminal(raw:SqlConnection,physical:Physical):boolean;
}>;
const driverSelections=new WeakMap<object,DawnCreekKilnArchiveDriverInput>();
export function consumeDawnCreekKilnArchiveDriverSelection(ticket:object,input:DawnCreekKilnArchiveDriverInput):boolean{
  if(driverSelections.get(ticket)!==input||!input.choosing())return false;
  driverSelections.delete(ticket);return true;
}
const rawRoute=(raw:SqlConnection,s:Scope):string|null=>{
  const a=raw.all('SELECT * FROM main.'+crossing+' LIMIT 2',[]),r=a[0];
  return a.length===1&&r?.slot===1&&r.world_save===s.worldSaveId&&r.save_epoch===s.saveEpoch&&r.owner_id===s.ownerId&&
    r.installation===s.installation&&r.dawn_room===s.dawnRoomId&&r.creek_room===s.creekRoomId&&r.kiln_room===s.kilnRoomId&&
    r.archive_room===s.archiveRoomId&&typeof r.body==='string'?r.body:null;
};
const record=<T>(f:(r:Region)=>T):Readonly<Record<Region,T>>=>Object.freeze({
  dawn:f('dawn'),creek:f('creek'),kiln:f('kiln'),archive:f('archive'),
});
const everyRegion=(f:(r:Region)=>boolean)=>DCKA_REGIONS.every(f);
function canonicalHistory(raw:SqlConnection,s:Scope,p:Physical,frames:Frames):History|null{
  const route=rawRoute(raw,s),journal=route!==null?parseDawnCreekKilnArchiveCrossingJournal(route):null,business=readDckaBusiness(raw,s);
  if(route===null||!journal||!business||business.body.registry.dawnTerrainEpochRef!==terrainEpoch(s,p,'dawn'))return null;
  const rooms=record<RoomImage>(r=>Object.freeze({roomId:s[names[r]],terrainEpochRef:terrainEpoch(s,p,r),frame:frames[r],tick:frames[r]}));
  if(!checkDawnCreekKilnArchiveCrossingScope(journal,{rooms,prior:business.prior,
    chapter:business.anchors.chapter,night:business.anchors.night,comparison:business.anchors.comparison,
    bookmarkFrame:business.bookmark.bookmark?.frame??null}))return null;
  return Object.freeze({route,journal,business});
}
const ddlNpc=LIVING_WORLD_DDL.split(';').map(s=>s.trim()).find(s=>s.startsWith('CREATE TABLE IF NOT EXISTS npcs ('))
  ?.replace('CREATE TABLE IF NOT EXISTS ','CREATE TABLE ');
const normalPragmas=[
  'PRAGMA journal_mode = WAL;', 'PRAGMA synchronous = NORMAL;', 'PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;', 'PRAGMA temp_store = MEMORY;', 'PRAGMA cache_size = -16000;',
].join('\n');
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
      if(!end||out.has(name))throw Error('Original four-region native baseline declaration changed');
      const sql=strip(segment.slice(0,end.index+end[0].length));
      const target=type==='index'||type==='trigger'?/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]:name;
      if(!target)throw Error('Original four-region native catalog target changed');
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
  if(!/^[a-z0-9_]+$/.test(name)||out.has(name)||!(sql.startsWith('CREATE TABLE '+name+' (')||sql.startsWith('CREATE TABLE '+name+'(')))throw Error('Selected four-region table declaration drift');
  out.set(name,Object.freeze({name,type:'table',owner:name,sql}));
}
function catalogExact(raw:SqlConnection,expected:ReadonlyMap<string,CatalogRow>){
  const rows=raw.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema LIMIT ?',[expected.size+1]);
  if(rows.length!==expected.size)return false;
  const seen=new Set<string>();
  for(const r of rows){
    if(typeof r.name!=='string'||seen.has(r.name))return false;
    const x=expected.get(r.name);
    if(!x||r.type!==x.type||r.tbl_name!==x.owner||r.sql!==x.sql||!counter(r.rootpage)||
       (x.type==='table'||x.type==='index'?r.rootpage===0:r.rootpage!==0))return false;
    seen.add(r.name);
  }
  return true;
}



export type DawnCreekKilnArchiveRoomRootView=Scope&Readonly<{
  file:DawnCreekKilnArchiveFile;raw:SqlConnection;db:SqliteDb;owner:OriginalDawnCreekKilnArchiveOwner;
  operation:DawnCreekKilnArchiveRoomOperation;phase:Phase;region:Region;visit:Visit;writerGeneration:Visit;
  room:RoomRuntime;world:WorldSim;rooms:Rooms;terrainEpochRef:string;frame:number;tick:number;nowMs:number;
  business:DckaBusinessImage;chapterImage:DckaBusinessImage['chapterImage'];nightStage:DckaBusinessImage['nightStage'];
  nightTerrain:DckaBusinessImage['nightTerrain'];nightComplete:boolean;archiveCanLeave:boolean;
  prior:DckaBusinessImage['prior'];chapter:DckaBusinessImage['anchors']['chapter'];journal:Journal;
  stageLanding:StageLanding|null;seatRef:string|null;attemptEpoch:string|null;body:DynamicBody|null;
  dawnIncumbentSeal:string|null;current():boolean;mayCheckpointPlayer():boolean;
  withChapterTerrainStage<T>(work:()=>T):T;
}>;
export type DawnCreekKilnArchiveRootView=DawnCreekKilnArchiveRoomRootView;
const roots=new WeakMap<object,DawnCreekKilnArchiveRoomRootView>();
const adjacent=new WeakMap<object,ReadonlyMap<RoomRuntime,DawnCreekKilnArchiveRoomRootView>>();
export function readDawnCreekKilnArchiveRoot(root:object,raw:SqlConnection,phase?:Phase):DawnCreekKilnArchiveRoomRootView|null{
  const v=roots.get(root);return v?.raw===raw&&(phase===undefined||v.phase===phase)&&v.current()?v:null;
}
export function readDawnCreekKilnArchiveRoomRoot(root:object,op:DawnCreekKilnArchiveRoomOperation,room:RoomRuntime,
    world:object,raw:SqlConnection,phase:Phase):DawnCreekKilnArchiveRoomRootView|null{
  const v=readDawnCreekKilnArchiveRoot(root,raw,phase);
  if(!v)return null;
  if(v.room===room&&v.world===world&&(v.operation===op||op==='pin'))return v;
  const other=op==='pin'?adjacent.get(root)?.get(room):undefined;
  return other?.world===world&&other.current()?other:null;
}
type CrossAction=NonNullable<ReturnType<typeof parseDawnCreekKilnArchiveCrossingAction>>;
type Settlement=(source:DawnCreekKilnArchiveRoot,target:DawnCreekKilnArchiveRoot,outcome:'committed'|'rolled-back')=>boolean;
type CrossWork=(source:DawnCreekKilnArchiveRoot,target:DawnCreekKilnArchiveRoot,
  append:(receipt:DawnCreekKilnArchiveCrossingReceipt)=>boolean,registerSettlement:(settlement:Settlement)=>boolean,
  beginStage:()=>boolean)=>boolean;
type WorkResult=Readonly<{status:'committed'|'historical';receipt:DckaGameReceipt}>|
  Readonly<{status:'native-committed'}>|Readonly<{status:'not-run'|'unknown'|'absent'}>;
type State=History&Native&Readonly<{visit:Visit;region:Region;writerGeneration:Visit}>;
export type DawnCreekKilnArchiveFileAccess=Scope&Readonly<{
  file:DawnCreekKilnArchiveFile;owner:OriginalDawnCreekKilnArchiveOwner;raw:SqlConnection;db:SqliteDb;
  read():State|null;
  readTurn<T>(op:'move'|'pin'|'chapter-read',proof:()=>boolean,work:(root:DawnCreekKilnArchiveRoot)=>T):T|null;
  runCross(action:CrossAction,proof:()=>boolean,work:CrossWork):'committed'|'not-run'|'unknown';
  runWork(command:DckaBusinessCommand,proof:()=>boolean):WorkResult;
  runInternalWork(command:DckaInternalBusinessCommand,proof:()=>boolean):WorkResult;
  lookup(command:DckaGameCommand,proof:()=>boolean):WorkResult;
  capture(proof:DawnCreekKilnArchiveActorDrain):boolean;
  confirmedTerminal(proof:DawnCreekKilnArchiveActorDrain):boolean;
  closeTerminal(proof:DawnCreekKilnArchiveActorDrain):DawnCreekKilnArchiveTerminalReceipt|null;
  hold():void;
}>;
const accessByFile=new WeakMap<DawnCreekKilnArchiveFile,DawnCreekKilnArchiveFileAccess>();
export const readOriginalDawnCreekKilnArchiveFile=(file:DawnCreekKilnArchiveFile)=>accessByFile.get(file)??null;
const no=Object.freeze({status:'not-run'} as const),unknown=Object.freeze({status:'unknown'} as const);

export async function openOriginalDawnCreekKilnArchiveFile(construction:DawnCreekKilnArchiveOperatorConstruction){
  const selected=readDawnCreekKilnArchiveOperatorConstruction(construction),selectedOwner=selected?.owner;
  if(!selectedOwner||!selected)throw Error('Four-region operator did not select an actual file');
  const owner=selectedOwner,o=readOriginalDawnCreekKilnArchiveOwner(owner),choice=selected.choice;
  if(!o||!selected.current())throw Error('Four-region exact current owner unavailable');
  const prior=choice.mode==='reopen'?choice.previousTerminal:null;
  const s:Scope=Object.freeze({ownerId:o.ownerId,scope:o.scope,bindingDigest:o.bindingDigest,
    format:o.format,edition:o.edition,worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch,installation:prior?.installation??randomUUID(),
    dawnRoomId:o.dawnRoomId,creekRoomId:o.creekRoomId,kilnRoomId:o.kilnRoomId,archiveRoomId:o.archiveRoomId});
  const originSql=readSchemaSql(),systemsSql=readRoomSystemsSql(),worldSql=readWorldPersistenceSql(),runtimeSql=readRoomRuntimeSql();
  const ddl=originSql.replace(/\r\n/g,'\n'),catalog=baselineCatalog([originSql,systemsSql,worldSql,runtimeSql]);
  if(!ddlNpc||ddl.split(normalPragmas).length!==2||catalog.size!==37)throw Error('Four-region original schema baseline drift');
  addExactTable(catalog,regional,regionalDDL);addExactTable(catalog,marker,markerDDL);
  addExactTable(catalog,crossing,crossingDDL);addExactTable(catalog,DCKA_BUSINESS_TABLE,DCKA_BUSINESS_DDL);
  const preIncumbentCatalog=new Map(catalog);
  addExactTable(catalog,'npcs',ddlNpc);addExactTable(catalog,DCKA_DAWN_INCUMBENT_TABLE,DCKA_DAWN_INCUMBENT_DDL);
  catalog.set('sqlite_autoindex_npcs_1',Object.freeze({name:'sqlite_autoindex_npcs_1',type:'index',owner:'npcs',sql:null}));
  const migrations=[
    [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,checksumOf(originSql)],
    [ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,checksumOf(systemsSql)],
    [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,checksumOf(worldSql)],
    [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,checksumOf(runtimeSql)],
  ];
  const ownerCurrent=()=>readOriginalDawnCreekKilnArchiveOwner(owner)===o&&o.current();
  const choosing=()=>ownerCurrent()&&selected.current()&&readDawnCreekKilnArchiveOperatorConstruction(construction)===selected;
  const clock=Object.freeze({nowMs:()=>Date.now()});
  // World constructors below use only the four approved authored scenes. Their
  // seed and map bounds are taken from the genuine native objects, not the client.
  const worlds=record(r=>createDawnCreekKilnArchiveWorld(r,s[names[r]]));
  if(!everyRegion(r=>!!worlds[r]&&worlds[r].roomId===s[names[r]]&&worlds[r].terrainCollision===true))
    throw Error('Four-region actual original worlds absent');
  function storedFrames(raw:SqlConnection):Frames|null{
    const a=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick,access_mode,password_hash,party_mode FROM main.rooms LIMIT 5',[]);
    if(a.length!==4||!everyRegion(r=>{
      const x=a.find(p=>p.id===s[names[r]]);
      return !!x&&x.owner_id===s.ownerId&&x.status===RoomStatus.CLOSED&&x.world_seed===worlds[r].worldSeed&&x.max_players===1&&
        x.access_mode===AccessMode.PUBLIC&&x.password_hash===null&&x.party_mode==='NONE'&&tick(x.world_tick);
    }))return null;
    return record(r=>a.find(p=>p.id===s[names[r]])!.world_tick as number);
  }
  const terrainCut=(raw:SqlConnection,region:Region,frame:number,h:History)=>
    inspectDawnCreekKilnArchiveTerrain(raw,region,s[names[region]],frame,
      region==='creek'?h.business.chapterImage.state:undefined,region==='kiln'?h.business.nightTerrain:undefined);
  function storedTerrain(raw:SqlConnection,r:Region,within:number,h:History):string|null{
    const row=raw.get('SELECT frame FROM main.room_world_state WHERE room_id=?',[s[names[r]]]);
    return row&&tick(row.frame)&&row.frame<=within?terrainCut(raw,r,row.frame,h):null;
  }
  function exactRows(raw:SqlConnection):string|null{
    try{
      const u=raw.all('SELECT id,display_name FROM main.users LIMIT 2',[]),display=u[0]?.display_name;
      const refs=raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version LIMIT 5',[]);
      if(!catalogExact(raw,catalog)||!storedFrames(raw)||u.length!==1||u[0]?.id!==s.ownerId||typeof display!=='string'||
        !display||display.length>120||display.trim()!==display||/[\u0000-\u001f\u007f]/u.test(display)||
        Buffer.from(display,'utf8').toString('utf8')!==display||choice.mode==='create'&&display!==choice.displayName||
        refs.length!==migrations.length||!refs.every((x,i)=>x.version===migrations[i]?.[0]&&x.name===migrations[i]?.[1]&&
          x.checksum===migrations[i]?.[2]&&counter(x.applied_at)))return null;
      const out=[];
      for(const t of ['schema_migrations','users','rooms','room_players','player_equipment_state','room_events',
        'room_runtime_state','room_systems_state','user_sessions','ai_item_instances','ai_alchemy_recipes','npcs',DCKA_DAWN_INCUMBENT_TABLE]){
        const bound=t==='room_events'?96:8,a=raw.all('SELECT * FROM main.'+t+' LIMIT ?',[bound+1]);
        if(a.length>bound||t==='room_players'&&a.some(x=>x.user_id!==s.ownerId||x.role!==RoomRole.OWNER||
          !DCKA_REGIONS.some(r=>x.room_id===s[names[r]]))||
          t==='player_equipment_state'&&a.some(x=>x.user_id!==s.ownerId)||
          t==='room_events'&&a.some(x=>!DCKA_REGIONS.some(r=>x.room_id===s[names[r]]))||
          ['room_systems_state','room_runtime_state','user_sessions','ai_item_instances','ai_alchemy_recipes'].includes(t)&&a.length!==0)return null;
        const rows=a.map(x=>JSON.stringify(Object.keys(x).sort().map(k=>{
          const v=x[k];
          if(v instanceof Uint8Array)return [k,'blob',Buffer.from(v).toString('base64')];
          if(v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v))return [k,'scalar',v];
          throw Error('Four-region unknown SQLite storage type');
        }))).sort();
        out.push([t,rows]);
      }
      return hash(JSON.stringify(out));
    }catch{return null;}
  }
  const checksum=(boot:number,p:Physical,c:Omit<Cut,'receipt'>,frames:Frames,visit:Visit,region:Region)=>
    hash(JSON.stringify([ids(s),boot,phys(s,p),frames,visit,region,c.terrain,c.player,c.rows,c.route,c.business,c.incumbent]));
  function verifiedTerminal(raw:SqlConnection,p:Physical,h:Header|null):Cut|null{
    try{
      if(!h||h.state!=='terminal'||typeof h.terminal!=='string'||Buffer.byteLength(h.terminal,'utf8')>9*1024*1024)return null;
      const c:unknown=JSON.parse(h.terminal);
      if(!exact(c,['receipt','terrain','player','rows','route','business','incumbent'])||JSON.stringify(c)!==h.terminal||
         !isTerrain(c.terrain)||typeof c.player!=='string'||!c.player||c.player.length>135000||!hex(c.rows)||
         !hex(c.route)||!hex(c.business)||typeof c.incumbent!=='string'||!c.incumbent||c.incumbent.length>24000)return null;
      const r=parseDawnCreekKilnArchiveTerminalReceipt(c.receipt);
      if(!r||!DCKA_REGIONS.every(region=>r[names[region]]===s[names[region]])||r.worldSaveId!==s.worldSaveId||
         r.saveEpoch!==s.saveEpoch||r.installation!==s.installation||r.physicalDigest!==phys(s,p))return null;
      const cut=Object.freeze({receipt:r,terrain:c.terrain,player:c.player,rows:c.rows,route:c.route,business:c.business,incumbent:c.incumbent});
      const f=storedFrames(raw),history=f&&canonicalHistory(raw,s,p,f);
      if(!f||!history||JSON.stringify(f)!==JSON.stringify(r.frames)||history.journal.active.region!==r.region||
        history.journal.active.visit!==r.visit||history.journal.active.writerGeneration!==r.visit||c.rows!==exactRows(raw)||
        c.route!==hash(history.route)||c.business!==hash(history.business.raw)||
        !everyRegion(region=>terrainCut(raw,region,f[region],history)===cut.terrain[region])||
        r.terminalChecksum!==checksum(h.boot,p,cut,r.frames,r.visit,r.region))return null;
      return cut;
    }catch{return null;}
  }
  const ticket=Object.freeze({});
  let cold:Cut|null=null;
  const selectedCut=():Cut|null=>cold;
  const input:DawnCreekKilnArchiveDriverInput=Object.freeze({path:choice.path,mode:choice.mode,owner,scope:s,choosing,
    markTouched:()=>choosing()&&markDawnCreekKilnArchiveOperatorFileTouched(construction),
    readSelectedTerminal(raw:SqlConnection,p:Physical){
      if(!prior||!choosing())return false;
      const current=verifiedTerminal(raw,p,readHeader(raw,s,p));
      if(!current||JSON.stringify(current.receipt)!==JSON.stringify(prior)||
        cold&&JSON.stringify(cold)!==JSON.stringify(current)||!choosing())return false;
      cold=current;return true;
    },
  });
  driverSelections.set(ticket,input);
  const native=await openOriginalDawnCreekKilnArchiveNativeRoot(input,ticket),{db,raw,physical}=native;
  const file:DawnCreekKilnArchiveFile=Object.freeze({[fileBrand]:true as const});
  let rooms:Rooms|null=null,header:Header|null=null,working=false,held=false,closed=false,admitted=false;
  let sealed:Cut|null=null,recordedDrain:DawnCreekKilnArchiveActorDrain|null=null;
  const hold=()=>{held=true;};
  const hardHold=()=>{held=true;native.hold();};
  const headerNow=()=>readHeader(raw,s,physical);
  const nativeCurrent=(phase:Phase)=>!closed&&ownerCurrent()&&native.current(phase==='active')&&
    isOriginalDawnCreekKilnArchivePrivateNativeRaw(raw)&&SqliteDb.prototype.connection.call(db)===raw&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===(phase==='active');
  const physicalCurrent=(phase:Phase)=>nativeCurrent(phase)&&sameHeader(header,headerNow())&&
    (catalogExact(raw,catalog)||phase==='active'&&header?.state==='installing'&&choosing()&&catalogExact(raw,preIncumbentCatalog))&&nativeCurrent(phase);
  const live=(phase:Phase)=>!held&&header?.state==='live'&&physicalCurrent(phase);
  const bodyAt=(r:Native)=>r.world.physics.bodies.get(s.ownerId)??null;
  const present=(r:Native)=>r.room.members.size===1&&r.room.members.get(s.ownerId)?.role===RoomRole.OWNER&&
    r.world.playerCount===1&&r.room.state.players.length===1&&bodyAt(r)!==null;
  const empty=(r:Native)=>r.room.members.size===0&&r.world.playerCount===0&&r.room.state.players.length===0&&bodyAt(r)===null;
  const runtimeFrames=()=>rooms?record(r=>rooms![r].world.frame):null;
  const currentFrames=()=>{const f=runtimeFrames();return f&&everyRegion(r=>tick(f[r])&&rooms![r].room.state.meta.tick===f[r])?f:null;};
  function history(f:Frames|null=currentFrames()):History|null{return f?canonicalHistory(raw,s,physical,f):null;}
  const setHeader=(old:Header,next:Header)=>raw.run('UPDATE main.'+marker+' SET state=?,boot=?,terminal=? WHERE slot=1 AND '+
    'installation=? AND owner_id=? AND physical_digest=? AND state=? AND boot=? AND terminal IS ?',
    [next.state,next.boot,next.terminal,s.installation,s.ownerId,phys(s,physical),old.state,old.boot,old.terminal]).changes===1&&
    sameHeader(next,headerNow());
  function root<T>(op:DawnCreekKilnArchiveRoomOperation,phase:Phase,region:Region,visit:Visit,frame:number,h:History,
      authorize:()=>boolean,work:(r:DawnCreekKilnArchiveRoot)=>T,opts:Readonly<{
        mutation?:()=>boolean;stage?:StageLanding|null;seat?:string|null;companion?:Partial<Record<Region,Visit>>;
        incumbent?:string|null;terrainWriter?:boolean;
      }>={}):T{
    const picked=rooms,nowMs=clock.nowMs();
    if(!picked||!tick(frame)||!counter(nowMs))throw Error('Actual four-region selected root unavailable');
    const token:DawnCreekKilnArchiveRoot=Object.freeze({[rootBrand]:true as const}),n=picked[region];
    const at=()=>op==='resume'?(n.world.frame===0||n.world.frame===frame)&&(n.room.state.meta.tick===0||n.room.state.meta.tick===frame):
      op==='move'?(n.world.frame===frame||n.world.frame===frame+1)&&n.room.state.meta.tick===n.world.frame:
      n.world.frame===frame&&n.room.state.meta.tick===frame;
    const current=()=>roots.get(token)===v&&working&&rooms===picked&&at()&&nativeCurrent(phase)&&authorize();
    const v:DawnCreekKilnArchiveRoomRootView=Object.freeze({...s,...n,file,raw,db,owner,phase,operation:op,region,visit,
      writerGeneration:h.journal.active.writerGeneration,rooms:picked,frame,tick:frame,nowMs,
      journal:h.journal,business:h.business,chapterImage:h.business.chapterImage,nightStage:h.business.nightStage,
      nightTerrain:h.business.nightTerrain,nightComplete:h.business.nightComplete,archiveCanLeave:h.business.archiveCanLeave,
      prior:h.business.prior,chapter:h.business.anchors.chapter,stageLanding:opts.stage??null,seatRef:opts.seat??null,
      attemptEpoch:opts.seat??null,body:bodyAt(n),dawnIncumbentSeal:opts.incumbent??null,current,
      mayCheckpointPlayer:()=>current()&&phase==='active'&&(op==='admit'||op==='capture'||op==='checkpoint'||op==='stage')&&
        opts.mutation?.()===true,
      withChapterTerrainStage<W>(w:()=>W):W{
        if(!opts.terrainWriter||!current()||phase!=='active'||op!=='chapter'||v.seatRef===null||
          (region!=='creek'&&region!=='kiln'))throw Error('Four-region actual business terrain write unavailable');
        return native.withTerrainStage(w);
      },
    });
    roots.set(token,v);
    const others=new Map<RoomRuntime,DawnCreekKilnArchiveRoomRootView>();
    for(const r of DCKA_REGIONS)if(r!==region){
      const a=picked[r],f=a.world.frame;
      const b:DawnCreekKilnArchiveRoomRootView=Object.freeze({...v,...a,region:r,visit:opts.companion?.[r]??h.journal.active.visit,
        body:bodyAt(a),frame:f,tick:f,operation:'pin',stageLanding:null,seatRef:null,attemptEpoch:null,mayCheckpointPlayer:()=>false,
        withChapterTerrainStage:()=>{throw Error('Adjacent four-region room is read only');},
        current:()=>adjacent.get(token)?.get(a.room)===b&&current()&&tick(f)&&a.world.frame===f&&a.room.state.meta.tick===f});
      others.set(a.room,b);
    }
    adjacent.set(token,others);
    try{
      if(!current())throw Error('Actual four-region lexical current root lost');
      const out=work(token);
      if(out!==null&&(typeof out==='object'||typeof out==='function')&&'then' in (out as object))
        throw Error('Four-region native root cannot escape synchronously');
      return out;
    }finally{adjacent.delete(token);roots.delete(token);}
  }

  function allAbsent(token:DawnCreekKilnArchiveRoot,except:Region|null):boolean{
    return !!rooms&&everyRegion(r=>r===except||
      RoomRuntime.prototype.confirmsDawnCreekKilnArchiveRoomAbsent.call(rooms![r].room,token,rooms![r].world));
  }
  function runtime(room:Native){
    return Object.getPrototypeOf(room.room)===RoomRuntime.prototype&&room.room.id===room.world.roomId&&
      room.room.worldSaveHost===room.world&&room.room.db===db&&room.room.ownerId===s.ownerId&&room.room.status===RoomStatus.OPEN;
  }
  function buildRooms():Rooms{
    const spawn=Object.freeze({dawn:{x:4.5,y:12.5},creek:{x:.5,y:34.5},kiln:{x:14.5,y:11.5},archive:{x:5.5,y:14.5}});
    return record(r=>Object.freeze({world:worlds[r],terrainEpochRef:terrainEpoch(s,physical,r),
      room:new RoomRuntime({roomId:s[names[r]],ownerId:s.ownerId,clock,host:worlds[r],maxPlayers:1,accessMode:AccessMode.PUBLIC,
        worldSeed:worlds[r].worldSeed,spawnOrigin:spawn[r]},db)}));
  }
  function markRoomsClosed(){
    return everyRegion(r=>{
      const id=s[names[r]],a=raw.get('SELECT status FROM main.rooms WHERE id=? AND owner_id=?',[id,s.ownerId]);
      return !!a&&(a.status===RoomStatus.CLOSED||raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
        [RoomStatus.CLOSED,id,s.ownerId,a.status]).changes===1);
    });
  }
  const emptyFrames=record(()=>0);
  const readHistory=(phase:Phase,f?:Frames)=>physicalCurrent(phase)?history(f):null;
  try{
    working=true;
    if(choice.mode==='create'){
      const [dispatch,relay]=[randomUUID(),randomUUID()],now=clock.nowMs();
      if(dispatch===relay||!counter(now))throw Error('Four-region actual issuer context unavailable');
      native.run('install',choosing,()=>{
        if(raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined||!nativeCurrent('active'))
          throw Error('Four-region file was not actually vacant');
        for(const x of [regionalDDL,markerDDL,crossingDDL,DCKA_BUSINESS_DDL])
          raw.exec(x.replace('CREATE TABLE ','CREATE TABLE main.'));
        const reg=emptyDckaBusiness(s,{dawnTerrainEpochRef:terrainEpoch(s,physical,'dawn'),dispatch,relay});
        if(!reg||raw.run('INSERT INTO main.'+regional+' VALUES(1,?)',[s.format]).changes!==1||
           raw.run('INSERT INTO main.'+marker+' (slot,'+markerCols.join(',')+',physical_digest,state,boot,terminal) VALUES(1,'+
             ids(s).map(()=>'?').join(',')+",?,'installing',0,NULL)",[...ids(s),phys(s,physical)]).changes!==1||
           raw.run('INSERT INTO main.'+crossing+' VALUES(1,?,?,?,?,?,?,?,?,?)',
             [s.worldSaveId,s.saveEpoch,s.ownerId,s.installation,s.dawnRoomId,s.creekRoomId,s.kilnRoomId,s.archiveRoomId,emptyCrossing]).changes!==1||
           raw.run('INSERT INTO main.'+DCKA_BUSINESS_TABLE+' VALUES(1,?,?)',[dckaBusinessScopeText(s),reg]).changes!==1)
          throw Error('Four-region definite native installation rows not written');
        raw.exec(ddl.replace(normalPragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,checksum:migrations[0]![2],applied_at:now});
        createUser(db,{id:s.ownerId,displayName:choice.displayName,nowMs:now});
        const ledger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
        if(raw.run("UPDATE main.users SET inventory_json=? WHERE id=? AND inventory_json='{}'",[ledger,s.ownerId]).changes!==1||
          !migrateRoomSystems(db,now).applied||!migrateWorldPersistence(db,now).applied||!migrateRoomRuntime(db,now).applied)
          throw Error('Four-region real base install did not produce a canonical empty bag');
        rooms=buildRooms();
        if(!markRoomsClosed()||!everyRegion(r=>runtime(rooms![r])&&empty(rooms![r]))||!storedFrames(raw)||!catalogExact(raw,preIncumbentCatalog))
          throw Error('Four-region actual private native rooms unproved');
        header=headerNow();
        const h=readHistory('active',emptyFrames);
        if(header?.state!=='installing'||!h||h.journal.active.visit!==0)
          throw Error('Four-region install basis missing');
        const auth=()=>choosing()&&physicalCurrent('active')&&rawRoute(raw,s)===h.route&&readDckaBusiness(raw,s)?.raw===h.business.raw;
        for(const r of DCKA_REGIONS){
          if(!root('install','active',r,0,0,h,auth,t=>!!installDawnCreekKilnArchiveTerrain(t,raw,r)&&
               bindDckaBusinessNative(t,raw,'install')))throw Error('Four-region authorized terrain or native work failed');
        }
        const next=Object.freeze({...header,state:'live' as const});
        if(!everyRegion(r=>!!terrainCut(raw,r,0,h))||!exactRows(raw)||!setHeader(header,next))
          throw Error('Four-region native install readback absent');
        header=next;
      });
      const h=readHistory('idle');
      if(!h||!live('idle')||!rooms)throw Error('Four-region install did not fully settle');
      native.run('admit',choosing,()=>{
        const p=rooms!.dawn,allow=()=>choosing()&&live('active')&&rawRoute(raw,s)===h.route&&readDckaBusiness(raw,s)?.raw===h.business.raw;
        if(!root('admit','active','dawn',0,0,h,allow,t=>admitDawnCreekKilnArchivePlayer(t,p.room,p.world,raw),{mutation:allow})||
           !present(p)||!exactRows(raw))throw Error('Four-region owner actual first entry failed');
      });
    }else{
      const priorCut=selectedCut();
      header=headerNow();
      if(!priorCut||header?.state!=='terminal'||!nativeCurrent('idle')||
        JSON.stringify(verifiedTerminal(raw,physical,header))!==JSON.stringify(priorCut))throw Error('Four-region prior terminal not current');
      rooms=buildRooms();
      const before=header,cut=priorCut,frames=cut.receipt.frames;
      const next:Header=Object.freeze({state:'live',boot:before.boot+1,terminal:null});
      if(!counter(next.boot)||!everyRegion(r=>runtime(rooms![r])&&empty(rooms![r])))throw Error('Four-region actual cold rooms unavailable');
      native.run('resume',choosing,()=>{
        const h=readHistory('active',frames);
        if(!h||JSON.stringify(verifiedTerminal(raw,physical,before))!==JSON.stringify(cut))throw Error('Four-region actual cold cut diverged');
        const {region,visit}=h.journal.active;
        const allow=()=>choosing()&&physicalCurrent('active')&&rawRoute(raw,s)===h.route&&readDckaBusiness(raw,s)?.raw===h.business.raw;
        for(const r of DCKA_REGIONS){
          if(!root('resume','active',r,visit,frames[r],h,allow,t=>resumeDawnCreekKilnArchiveTerrain(t,raw,r,cut.terrain[r])&&
             RoomRuntime.prototype.syncDawnCreekKilnArchiveRoomTick.call(rooms![r].room,t,rooms![r].world)&&
             bindDckaBusinessNative(t,raw,'resume'),{incumbent:cut.incumbent}))throw Error('Four-region native cold terrain/work restore failed');
        }
        const p=rooms![region];
        if(!root('resume','active',region,visit,frames[region],h,allow,
          t=>resumeDawnCreekKilnArchivePlayer(t,p.room,p.world,raw,cut.player),{incumbent:cut.incumbent})||
          !present(p)||!everyRegion(r=>r===region||empty(rooms![r]))||exactRows(raw)!==cut.rows||
          !everyRegion(r=>terrainCut(raw,r,frames[r],h)===cut.terrain[r])||!setHeader(before,next))
          throw Error('Four-region cold actor or durable image differs');
        header=next;
      });
    }
    const after=readHistory('idle');
    if(!after||!live('idle')||!rooms||!present(rooms[after.journal.active.region])||
      !everyRegion(r=>r===after.journal.active.region||empty(rooms![r])))throw Error('Four-region ready state unconfirmed');
    const ar=after.journal.active;
    if(!root('pin','idle',ar.region,ar.visit,rooms[ar.region].world.frame,after,()=>live('idle'),t=>canSealDckaBusiness(t,raw)))
      throw Error('Four-region native story/transport cut failed its final readback');
    admitted=true;
  }catch(error){hardHold();throw error;}finally{working=false;}
  function state():State|null{
    if(working||!admitted||!live('idle')||!rooms)return null;
    const h=history();
    if(!h)return null;
    const {region,visit,writerGeneration}=h.journal.active,n=rooms[region];
    if(!present(n)||!runtime(n)||!everyRegion(r=>r===region||runtime(rooms![r])&&empty(rooms![r])))return null;
    return Object.freeze({...h,...n,region,visit,writerGeneration});
  }
  function proofCurrent(proof:()=>boolean,op:DawnCreekKilnArchiveActorOperation,epoch?:string){
    const x=readDawnCreekKilnArchiveActorTurn(proof,file,op);
    return !!x&&(epoch===undefined||x.seatRef===epoch)&&x.current();
  }
  function readTurn<T>(op:'move'|'pin'|'chapter-read',proof:()=>boolean,work:(root:DawnCreekKilnArchiveRoot)=>T):T|null{
    try{
      const a=state(),pin=readDawnCreekKilnArchiveActorTurn(proof,file,op);
      if(!a||!pin||!pin.current())return null;
      const body=bodyAt(a),check=()=>live('idle')&&proofCurrent(proof,op,pin.seatRef)&&bodyAt(a)===body&&
        rawRoute(raw,s)===a.route&&readDckaBusiness(raw,s)?.raw===a.business.raw;
      working=true;
      try{return root(op,'idle',a.region,a.visit,a.world.frame,a,check,work,{seat:pin.seatRef});}
      finally{working=false;}
    }catch{return null;}
  }
  function mayCross(a:History,action:CrossAction['action']):boolean{
    const b=a.business;
    if(!b.prior||!nextDawnCreekKilnArchiveCrossing(a.journal,action))return false;
    if(action==='depart-south')return b.anchors.chapter!==null;
    if(action==='depart-k9')return b.nightComplete&&b.nightStage!=='held';
    if(action==='return-south')return b.nightStage!=='held';
    if(action==='return-p0')return b.archiveCanLeave;
    return true;
  }
  function durable(a:History,f:Frames):string|null{
    const rows=exactRows(raw),t=record(r=>storedTerrain(raw,r,f[r],a));
    return rows&&everyRegion(r=>typeof t[r]==='string')?hash(JSON.stringify([rows,t,a.route,a.business.raw])):null;
  }

  function runCross(action:CrossAction,proof:()=>boolean,work:CrossWork){
    const parsed=parseDawnCreekKilnArchiveCrossingAction(action),a=state(),picked=rooms,f=currentFrames();
    if(!parsed||!a||!picked||!f||!proofCurrent(proof,'cross',parsed.attemptEpoch))return 'unknown' as const;
    if(lookupDawnCreekKilnArchiveCrossing(a.journal,parsed)?.status!=='missing'||
       a.business.body.records.some(x=>x.command.ref===parsed.ref))return 'unknown' as const;
    const edge=nextDawnCreekKilnArchiveCrossing(a.journal,parsed.action);
    if(!edge||!mayCross(a,parsed.action))return 'not-run' as const;
    const source=picked[edge.fromRegion],target=picked[edge.toRegion],sourceBody=bodyAt(source);
    const p=DAWN_CREEK_KILN_ARCHIVE_NATIVE_LANDINGS[parsed.action];
    if(!sourceBody||!present(source)||!empty(target)||!p||p.z!==0)return 'not-run' as const;
    const land=Object.freeze({fromRoomId:source.room.id,x:p.x,y:p.y});
    const prior=durable(a,f);
    if(!prior)return 'unknown' as const;
    const sameFrames=()=>rooms===picked&&everyRegion(r=>picked[r].world.frame===f[r]&&picked[r].room.state.meta.tick===f[r]);
    const sameSource=()=>present(source)&&bodyAt(source)===sourceBody;
    const liveProof=()=>proofCurrent(proof,'cross',parsed.attemptEpoch)&&sameFrames()&&sameSource();
    const saved=(v:Native,region:Region)=>{
      const row=raw.get('SELECT role,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',[v.room.id,s.ownerId]);
      return row?.role===RoomRole.OWNER&&row.snapshot_blob instanceof Uint8Array&&row.snapshot_blob.length>0&&
        raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[v.room.id])?.world_tick===f[region];
    };
    const player=(b:DynamicBody)=>{
      const x=raw.get('SELECT pos_x,pos_y,pos_z FROM main.users WHERE id=?',[s.ownerId]),bag=observePlayerLedger(db,s.ownerId);
      return x?.pos_x===b.x&&x.pos_y===b.y&&x.pos_z===0&&bag.kind==='canonical-empty'&&bag.ledger.total===0&&bag.ledger.counts.size===0;
    };
    const staged=()=>{const b=bodyAt(target);return !!b&&present(target)&&b.x===land.x&&b.y===land.y&&
      saved(source,edge.fromRegion)&&saved(target,edge.toRegion)&&player(b);};
    working=true;
    try{
      const check=()=>live('idle')&&liveProof()&&durable(a,f)===prior;
      const canLeave=root('pin','idle',a.region,a.visit,f[a.region],a,check,t=>{
        const v=readDawnCreekKilnArchiveRoot(t,raw,'idle');
        return !!v&&allAbsent(t,a.region)&&canSealDckaBusiness(t,raw)&&
          (parsed.action!=='return-p0'||dckaArchiveLeafCanLeave(v));
      });
      if(!canLeave||!check())return 'not-run' as const;
      let settlement:Settlement|null=null,proposed:string|null=null,after:string|null=null,committed=false,entered=false;
      try{
        committed=native.run('cross',()=>liveProof()&&live(readOriginalNodeSqliteNativeTransactionActive(raw)===true?'active':'idle'),()=>{
          entered=true;
          const stable=()=>live('active')&&liveProof()&&rawRoute(raw,s)===(proposed??a.route)&&
            readDckaBusiness(raw,s)?.raw===a.business.raw;
          if(!stable()||durable(a,f)!==prior||!empty(target))throw Error('Actual four-region crossing preimage changed');
          let writer:'source'|'target'|'none'='source';
          const sourceWrites=()=>writer==='source',targetWrites=()=>writer==='target';
          const ok=root('checkpoint','active',edge.fromRegion,edge.fromVisit,f[edge.fromRegion],a,stable,fr=>
            root('stage','active',edge.toRegion,edge.toVisit,f[edge.toRegion],a,stable,tr=>
              work(fr,tr,r=>{
                if(!targetWrites()||!stable()||!settlement||!staged()||
                   r.action!==parsed.action||r.ref!==parsed.ref||r.attemptEpoch!==parsed.attemptEpoch||
                   a.business.body.records.some(x=>x.command.ref===r.transferRef)||
                   r.from.roomId!==source.room.id||r.to.roomId!==target.room.id||
                   r.from.terrainEpochRef!==source.terrainEpochRef||r.to.terrainEpochRef!==target.terrainEpochRef||
                   r.from.frame!==f[edge.fromRegion]||r.to.frame!==f[edge.toRegion])return false;
                writer='none';
                const next=reduceDawnCreekKilnArchiveCrossing(a.journal,r),value=next&&JSON.stringify(next);
                if(!value||!native.casCross(a.route,value,parsed))return false;
                proposed=value;return stable();
              },fn=>{
                if(settlement||!sourceWrites()||!stable()||typeof fn!=='function')return false;
                settlement=fn;return true;
              },()=>{
                if(!settlement||!sourceWrites()||!stable()||!empty(target)||!saved(source,edge.fromRegion)||!player(sourceBody))
                  return false;
                writer='target';return true;
              }),{mutation:targetWrites,stage:land,companion:{[edge.fromRegion]:edge.fromVisit}}),
              {mutation:sourceWrites,companion:{[edge.toRegion]:edge.toVisit}});
          if(!ok||!proposed||!settlement||!stable()||!staged())throw Error('Actual four-region crossing was not fully written');
          const next=history(f);
          after=next?durable(next,f):null;
          if(!next||!after||after===prior||next.route!==proposed||next.business.raw!==a.business.raw||
             next.journal.active.visit!==edge.toVisit||next.journal.active.region!==edge.toRegion)throw Error('Crossing postimage absent');
          return true;
        })===true;
      }catch{/* A true idle durable cut below is the only classifier. */}
      const h=history(f),now=h?durable(h,f):null;
      if(!h||!now||!live('idle')||!liveProof()||h.business.raw!==a.business.raw){hold();return 'unknown' as const;}
      const verdict=committed&&proposed&&after===now&&h.route===proposed&&staged()?'committed':
        !committed&&h.route===a.route&&now===prior?'rolled-back':null;
      if(!verdict){hold();return 'unknown' as const;}
      const exact=()=>live('idle')&&sameFrames()&&rawRoute(raw,s)===h.route&&durable(h,f)===now;
      const settle=settlement as Settlement|null;
      if(settle){
        if(!root(verdict==='committed'?'settle':'pin','idle',edge.fromRegion,edge.fromVisit,f[edge.fromRegion],h,exact,fr=>
          root(verdict==='committed'?'pin':'settle','idle',edge.toRegion,edge.toVisit,f[edge.toRegion],h,exact,tr=>settle(fr,tr,verdict)))||
          !exact()){hold();return 'unknown' as const;}
      }else if(verdict==='committed'||entered&&!empty(target)){hold();return 'unknown' as const;}
      const keep=verdict==='committed'?edge.toRegion:edge.fromRegion;
      if(!present(picked[keep])||!root('pin','idle',keep,h.journal.active.visit,f[keep],h,exact,t=>allAbsent(t,keep))){
        hold();return 'unknown' as const;
      }
      return verdict==='committed'?'committed' as const:'not-run' as const;
    }catch{hold();return 'unknown' as const;}finally{working=false;}
  }
  function runWork(value:DckaBusinessCommand|DckaInternalBusinessCommand,proof:()=>boolean,internal:boolean):WorkResult{
    const c=parseDckaAnyBusinessCommand(value),a=state(),f=currentFrames();
    if(!c||!a||!f)return unknown;
    const hidden=c.op==='native-beaver-pick'||c.op==='native-beaver-deposit'||c.op==='native-beaver-home';
    if(hidden!==internal||hidden&&(a.region!=='creek'||a.visit!==1))return no;
    const op=hidden?'ecology':'chapter',pin=readDawnCreekKilnArchiveActorTurn(proof,file,op);
    if(!pin||!pin.current()||pin.seatRef!==c.attemptEpoch)return unknown;
    const old=!hidden?readDckaBusinessReceipt(a.business,c):null;
    if(old)return Object.freeze({status:'historical',receipt:old});
    if(a.business.body.records.some(e=>e.command.ref===c.ref)||a.journal.receipts.some(e=>e.ref===c.ref||e.transferRef===c.ref))return unknown;
    const b=bodyAt(a),before=durable(a,f);
    if(!b||!before)return unknown;
    const seat=()=>proofCurrent(proof,op,pin.seatRef)&&present(a)&&bodyAt(a)===b&&
      a.room.state.meta.tick===f[a.region]&&a.world.frame===f[a.region];
    working=true;
    try{
      let candidate:NonNullable<ReturnType<typeof prepareDckaBusinessWork>>|null=null,after:string|null=null,committed=false,failed=false;
      const opts={seat:pin.seatRef,terrainWriter:a.region==='creek'||a.region==='kiln'};
      try{
        committed=native.run('chapter',()=>seat()&&live(readOriginalNodeSqliteNativeTransactionActive(raw)===true?'active':'idle'),()=>{
          const exact=()=>live('active')&&seat()&&rawRoute(raw,s)===a.route;
          if(!exact()||readDckaBusiness(raw,s)?.raw!==a.business.raw||durable(a,f)!==before)
            throw Error('Four-region business native preimage changed');
          candidate=root('chapter','active',a.region,a.visit,f[a.region],a,exact,
            t=>prepareDckaBusinessWork(t,raw,c),opts);
          if(!candidate){
            if(durable(a,f)!==before)throw Error('Four-region rejected action changed native state');
            return false;
          }
          if(candidate.before!==a.business.raw||!native.casBusiness(candidate.before,candidate.next,c)||!exact())
            throw Error('Four-region business single owned CAS was not confirmed');
          const h=history(f);
          after=h?durable(h,f):null;
          if(!h||!after||after===before||h.business.raw!==candidate.next||h.route!==a.route||
             (!hidden&&!candidate.receipt)||hidden&&candidate.receipt!==null)
            throw Error('Four-region current native work did not settle');
          return true;
        })===true;
      }catch{failed=true;}
      const pick=candidate as NonNullable<ReturnType<typeof prepareDckaBusinessWork>>|null;
      const h=history(f),now=h?durable(h,f):null;
      if(!h||!now||!live('idle')||!seat()||h.route!==a.route){hold();return unknown;}
      const verdict=committed&&pick&&after===now&&h.business.raw===pick.next?'committed':
        !committed&&now===before&&h.business.raw===a.business.raw?'rolled-back':null;
      if(!verdict||failed&&!pick||hidden&&verdict!=='committed'){hold();return unknown;}
      const exact=()=>live('idle')&&seat()&&rawRoute(raw,s)===h.route&&durable(h,f)===now;
      if(!root('chapter-read','idle',a.region,a.visit,f[a.region],h,exact,
        t=>(!pick||pick.settle(t,verdict))&&validDckaBusinessCut(readDawnCreekKilnArchiveRoot(t,raw,'idle')!),{seat:pin.seatRef})||
        !exact()){hold();return unknown;}
      if(verdict!=='committed')return no;
      if(hidden)return Object.freeze({status:'native-committed'} as const);
      const receipt=readDckaBusinessReceipt(h.business,c);
      if(!receipt||JSON.stringify(receipt)!==JSON.stringify(pick?.receipt)){hold();return unknown;}
      return Object.freeze({status:'committed',receipt});
    }catch{hold();return unknown;}finally{working=false;}
  }

  function lookup(command:DckaGameCommand,proof:()=>boolean):WorkResult{
    const c=parseDckaGameCommand(command);
    if(!c||working||!admitted||!physicalCurrent('idle')||header?.state!=='live'||!proofCurrent(proof,'lookup'))return unknown;
    const f=currentFrames(),h=f?history(f):null;
    if(!h||!f||!durable(h,f))return unknown;
    const result:WorkResult=(()=>{
      if(isDckaCrossOp(c.op)){
        const cmd=parseDawnCreekKilnArchiveCrossingAction({action:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch});
        const found=cmd?lookupDawnCreekKilnArchiveCrossing(h.journal,cmd):null;
        if(found?.status==='committed')return Object.freeze({status:'historical',receipt:crossingGameReceipt(found.receipt)});
        return found?.status==='missing'&&!held&&!h.business.body.records.some(x=>x.command.ref===c.ref)&&
          !h.journal.receipts.some(x=>x.transferRef===c.ref)?Object.freeze({status:'absent'} as const):unknown;
      }
      const receipt=readDckaBusinessReceipt(h.business,c);
      if(receipt)return Object.freeze({status:'historical',receipt});
      return !held&&!h.business.body.records.some(r=>r.command.ref===c.ref)&&
        !h.journal.receipts.some(r=>r.ref===c.ref||r.transferRef===c.ref)?Object.freeze({status:'absent'} as const):unknown;
    })();
    return physicalCurrent('idle')&&proofCurrent(proof,'lookup')&&rawRoute(raw,s)===h.route&&
      readDckaBusiness(raw,s)?.raw===h.business.raw?result:unknown;
  }
  function capture(proof:DawnCreekKilnArchiveActorDrain):boolean{
    const a=state(),f=currentFrames(),before=header,drain=()=>readDawnCreekKilnArchiveActorDrain(file,proof)!==null;
    if(!a||!f||!before||!rooms||!drain())return false;
    const picked=rooms;
    working=true;
    try{
      const out=native.run('capture',drain,()=>{
        const exact=()=>drain()&&live('active')&&rooms===picked&&present(picked[a.region])&&
          rawRoute(raw,s)===a.route&&readDckaBusiness(raw,s)?.raw===a.business.raw&&
          everyRegion(r=>picked[r].world.frame===f[r]&&picked[r].room.state.meta.tick===f[r]);
        if(!root('capture','active',a.region,a.visit,f[a.region],a,exact,t=>allAbsent(t,a.region)&&canSealDckaBusiness(t,raw)))
          throw Error('Four-region native work was not eligible for terminal cut');
        const terrain=record(r=>root('capture','active',r,a.visit,f[r],a,exact,t=>captureDawnCreekKilnArchiveTerrain(t,raw,r)));
        if(!everyRegion(r=>typeof terrain[r]==='string'&&terrain[r]===terrainCut(raw,r,f[r],a)))
          throw Error('Four-region exact persisted terrain stamps disagreed');
        const incumbent=root('capture','active','dawn',a.visit,f.dawn,a,exact,t=>captureDckaDawnIncumbent(t,raw));
        const player=root('capture','active',a.region,a.visit,f[a.region],a,exact,
          t=>captureDawnCreekKilnArchivePlayer(t,a.room,a.world,raw),{mutation:exact});
        const rows=exactRows(raw);
        if(!incumbent||!player||!rows||!exact())throw Error('Four-region true terminal rows missing');
        // Parked rooms did not checkpoint an actor. Their exact clocks must
        // still match the authoritative terrain now persisted in this cut.
        if(!everyRegion(r=>r===a.region||raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
          [f[r],s[names[r]],s.ownerId,RoomStatus.CLOSED]).changes===1))throw Error('Four-region parked room clock changed');
        const reread=exactRows(raw);
        if(!reread||!exact())throw Error('Four-region final readback absent');
        const fields=Object.freeze({terrain:terrain as Terrain,player,rows:reread,route:hash(a.route),business:hash(a.business.raw),incumbent});
        const receipt=parseDawnCreekKilnArchiveTerminalReceipt({
          format:s.format,edition:s.edition,dawnRoomId:s.dawnRoomId,creekRoomId:s.creekRoomId,kilnRoomId:s.kilnRoomId,archiveRoomId:s.archiveRoomId,
          worldSaveId:s.worldSaveId,saveEpoch:s.saveEpoch,installation:s.installation,physicalDigest:phys(s,physical),
          terminalChecksum:checksum(before.boot,physical,fields,f,a.visit,a.region),visit:a.visit,region:a.region,frames:f,
        });
        if(!receipt)throw Error('Four-region terminal receipt grammar failed');
        const next:Header=Object.freeze({...before,state:'terminal',terminal:JSON.stringify({receipt,...fields})});
        if(!setHeader(before,next)||!verifiedTerminal(raw,physical,next))
          throw Error('Four-region exact terminal cannot be read back');
        return next;
      });
      header=out;sealed=verifiedTerminal(raw,physical,out);
      if(!sealed||!drain()||!physicalCurrent('idle')){hold();return false;}
      recordedDrain=proof;return true;
    }catch{hold();return false;}finally{working=false;}
  }
  function confirmedTerminal(proof:DawnCreekKilnArchiveActorDrain){
    return !working&&!held&&recordedDrain===proof&&!!sealed&&header?.state==='terminal'&&
      readDawnCreekKilnArchiveActorDrain(file,proof)!==null&&physicalCurrent('idle')&&
      JSON.stringify(verifiedTerminal(raw,physical,header))===JSON.stringify(sealed);
  }
  const api:DawnCreekKilnArchiveFileAccess=Object.freeze({...s,file,owner,raw,db,read:state,readTurn,runCross,
    runWork:(c:DckaBusinessCommand,p:()=>boolean)=>runWork(c,p,false),
    runInternalWork:(c:DckaInternalBusinessCommand,p:()=>boolean)=>runWork(c,p,true),
    lookup,capture,confirmedTerminal,hold,
    closeTerminal(proof:DawnCreekKilnArchiveActorDrain){
      if(!confirmedTerminal(proof)||!sealed)return null;
      const receipt=sealed.receipt;
      if(!native.closeTerminal()){hold();return null;}
      closed=true;recordedDrain=null;return receipt;
    },
  });
  accessByFile.set(file,api);
  return api;
}
/** Positive original transport receipt only; display labels never confer access. */
export function crossingGameReceipt(r:DawnCreekKilnArchiveCrossingReceipt):DckaGameReceipt{
  const name={dawn:'晨曦镇',creek:'双叉溪湾',kiln:'夜窑槽',archive:'回页发条城'} as const;
  return Object.freeze({op:r.action,ref:r.ref,attemptEpoch:r.attemptEpoch,frame:r.to.frame,visit:r.toVisit,
    region:r.toRegion,summary:'同档原路：'+name[r.fromRegion]+' → '+name[r.toRegion]});
}

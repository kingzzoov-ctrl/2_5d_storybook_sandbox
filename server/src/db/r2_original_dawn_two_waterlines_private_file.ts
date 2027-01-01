/** Held source for the dedicated selected Dawn native file coordinator.
 * Builds only the exact opted-in owner's isolated format through the actual
 * SQLite adapter. Does not register a room, start a transport or provision
 * an account. Callers are the lexical first-party native application. */
import { createHash,randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readOriginalDawnTwoWaterlinesOwner,type OriginalDawnTwoWaterlinesOwner } from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import { openOriginalDawnTwoWaterlinesNativeRoot,
  R2_ORIGINAL_DAWN_TWO_WATERLINES_PRIVATE_FILE_MARKER as waterMarker,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,
  R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER,R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER,DAWN_POSTAL_STATION_TABLE,
  isOriginalDawnTwoWaterlinesPrivateNativeRaw,SqliteDb,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from './driver.sqlite.ts';
import { checksumOf,createUser,readSchemaSql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,AccessMode,RoomStatus,RoomRole,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,
  ROOM_RUNTIME_MIGRATION_VERSION,observePlayerLedger,savePlayerLedgers,type Row } from './repo.ts';
import { DAWN_TWO_WATERLINE_JOURNAL_TABLE as journal, DAWN_TWO_WATERLINE_JOURNAL_DDL as journalDDL,
  DAWN_TWO_WATERLINE_JOURNAL_EMPTY_BODY as emptyJournal,parseDawnTwoWaterlineJournal,dawnTwoWaterlineExactRequest,hasDawnTwoWaterlineJournalFrameBound,
  type DawnTwoWaterlineAction } from './r2_dawn_two_waterline_journal.ts';
import { DAWN_POSTAL_TABLE, DAWN_POSTAL_DDL, DAWN_POSTAL_EMPTY_BODY, dawnPostalExactRequest,
  hasDawnPostalFirstCurtain, parseDawnPostalJournal, type DawnPostalAction, type DawnPostalActionName,
  type DawnPostalJournal } from './r2_dawn_postal_shift_journal.ts';
import { DAWN_BOOKMARK_TABLE, DAWN_BOOKMARK_DDL, DAWN_BOOKMARK_EMPTY_BODY, dawnBookmarkExactRequest,
  hasDawnBookmarkPrerequisites, parseDawnBookmarkJournal, type DawnBookmarkAction, type DawnBookmarkActionName,
  type DawnBookmarkJournal } from './r2_dawn_return_bookmark_journal.ts';
import type { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { DT,TICK_HZ,type DynamicBody } from '../../../shared/types/physics.ts';
import { LIVING_WORLD_DDL } from './livingworld_schema.ts';
import { DAWN_TOWN_TWO_WATERLINES,DAWN_TOWN_TWO_WATERLINES_VERSION,buildDawnTownTwoWaterlinesScene } from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import type { DawnTwoWaterlinesAttempt,DawnTwoWaterlinesPhoneBinding } from '../net/r2_original_dawn_two_waterlines_private_service.ts';
import type { DawnTwoWaterlinesNativeSelection } from '../net/r2_original_dawn_two_waterlines_native_application.ts';
import { currentDawnBookmarkOperatorConstruction,completedDawnBookmarkOperatorConstruction,
  readDawnBookmarkOperatorPreviousTerminal,parseDawnBookmarkOperatorTerminalReceipt,
  type DawnBookmarkOperatorConstruction,type DawnBookmarkOperatorTerminalReceipt }
  from '../net/r2_dawn_bookmark_operator_selection.ts';

const uuid=(x:unknown):x is string=>typeof x==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)&&x.length===36;
export const DAWN_TWO_WATERLINES_POSTAL_FORMAT='two-waterlines-postal-v1' as const;
export const DAWN_TWO_WATERLINES_BOOKMARK_FORMAT='two-waterlines-postal-bookmark-v1' as const;
export type DawnTwoWaterlinesExtendedFormat=typeof DAWN_TWO_WATERLINES_POSTAL_FORMAT|typeof DAWN_TWO_WATERLINES_BOOKMARK_FORMAT;
export type DawnTwoWaterlinesFileFormat='two-waterlines-v1'|DawnTwoWaterlinesExtendedFormat;
export type DawnTwoWaterlinesTurnAction=DawnTwoWaterlineAction|DawnPostalAction|DawnBookmarkAction;
export type DawnPostalStations=Readonly<{dispatch:string;relay:string}>;
const isPostalOp=(op:unknown):op is DawnPostalActionName=>
  op==='choose-postal'||op==='take-postal'||op==='deliver-postal'||op==='return-postal';
const isBookmarkOp=(op:unknown):op is DawnBookmarkActionName=>op==='read-lamp'||op==='keep-bookmark';
const driverSelectionBrand:unique symbol=Symbol('Dawn verified one-use physical file construction');
export type DawnTwoWaterlinesDriverSelection=Readonly<{[driverSelectionBrand]:true}>;
export type DawnTwoWaterlinesDriverOpenInput=Readonly<{
  path:string;mode:'create'|'reopen';owner:OriginalDawnTwoWaterlinesOwner;installation:string;
  format:DawnTwoWaterlinesFileFormat;
  operator?:DawnBookmarkOperatorConstruction;
  readSelectedTerminal(raw:SqlConnection,physical:Readonly<{device:string;inode:string}>):boolean;
}>;
const driverSelections=new WeakMap<DawnTwoWaterlinesDriverSelection,DawnTwoWaterlinesDriverOpenInput>();
/** Driver-only verifier: nothing here can mint a membership or replace
 * the exact physical selection/owned terminal reader captured by File. */
export function consumeDawnTwoWaterlinesDriverSelection(selection:DawnTwoWaterlinesDriverSelection,input:DawnTwoWaterlinesDriverOpenInput):boolean {
  if(driverSelections.get(selection)!==input||!readOriginalDawnTwoWaterlinesOwner(input.owner))return false;
  driverSelections.delete(selection);
  return input.operator===undefined||currentDawnBookmarkOperatorConstruction(input.operator);
}
const fileBrand:unique symbol=Symbol('Dawn selected physical file');
const rootBrand:unique symbol=Symbol('Dawn selected scoped native use');
export type DawnTwoWaterlinesFile=Readonly<{[fileBrand]:true}>;
export type DawnTwoWaterlinesRoot=Readonly<{[rootBrand]:true}>;
export type DawnTwoWaterlinesUse='install'|'turn'|'capture'|'resume'|'mount'|'admit';
export type DawnTwoWaterlinesPhase='idle'|'active';
type Phase=DawnTwoWaterlinesPhase;
type Use=DawnTwoWaterlinesUse;
type Owner=NonNullable<ReturnType<typeof readOriginalDawnTwoWaterlinesOwner>>;
type Identity=Readonly<Pick<Owner,'edition'|'ownerId'|'roomId'|'worldSaveId'|'saveEpoch'|'bindingDigest'|'mapVersion'|'visit'>&{
  installation:string;fileScope:string;terrainEpochRef:string;format:DawnTwoWaterlinesFileFormat;
}>;
type Choice=Readonly<{path:string;format?:DawnTwoWaterlinesExtendedFormat}&
  ({mode:'create';displayName:string}|{mode:'reopen';installation:string})>;
const waterSections=['terrain','player','journal','incumbent'] as const;
const postalSections=[...waterSections,'postal'] as const;
const bookmarkSections=[...postalSections,'bookmark'] as const;
type WaterSection=typeof waterSections[number];
type Section=typeof bookmarkSections[number];
export type DawnTwoWaterlinesSections=Readonly<Record<WaterSection,string> & {postal?:string;bookmark?:string}>;
const sectionNames=(format:DawnTwoWaterlinesFileFormat)=>format===DAWN_TWO_WATERLINES_BOOKMARK_FORMAT?bookmarkSections:
  format===DAWN_TWO_WATERLINES_POSTAL_FORMAT?postalSections:waterSections;
export type DawnTwoWaterlinesCut=Readonly<{frame:number;tick:number;image:string;sections:DawnTwoWaterlinesSections}>;
type Header=Readonly<{state:'installing'|'live'|'terminal';boot:string;frame:number|null;tick:number|null;capsule:string|null;checksum:string|null}>;
type Actor=Readonly<{body:DynamicBody;bodyRef:string;turnRef:string;attemptEpoch:string;requestRef:string;
  action:DawnTwoWaterlinesTurnAction['action'];aWet?:boolean;bWet?:boolean}>;
type FileView=Identity&Readonly<{
  raw:SqlConnection;db:SqliteDb;owner:OriginalDawnTwoWaterlinesOwner;mode:Choice['mode'];
  current(phase:Phase):boolean;ownsWorld(world:object):boolean;ownsRoom(room:RoomRuntime,world:object):boolean;terminalConfirmed():boolean;
}>;
export type DawnTwoWaterlinesRootView=Identity&Readonly<{
  file:DawnTwoWaterlinesFile;db:SqliteDb;raw:SqlConnection;room:RoomRuntime;world:WorldSim;
  phase:Phase;frame:number;tick:number;nowMs:number;actor:Actor|null;sections:DawnTwoWaterlinesSections|null;
  pinCurrentOwnerMember():Readonly<{body:DynamicBody;bodyRef:string;current():boolean}>|null;
  casJournal(expect:string,next:string):boolean;
  readPostalStations():DawnPostalStations|null;
  casPostal(expect:string,next:string):boolean;
  casBookmark(expect:string,next:string):boolean;
}>;
const files=new WeakMap<DawnTwoWaterlinesFile,FileView>();
const bornWorlds=new WeakMap<WorldSim,DawnTwoWaterlinesFile>();
const roots=new WeakMap<object,Readonly<{use:Use;view:DawnTwoWaterlinesRootView;current():boolean}>>();
export function readDawnTwoWaterlinesFile(file:DawnTwoWaterlinesFile):FileView|null {
  return files.get(file)??null;
}
export function readDawnTwoWaterlinesRoot(root:object,use:Use,world:object,raw:SqlConnection,phase?:Phase):DawnTwoWaterlinesRootView|null {
  const r=roots.get(root);
  return r?.use===use&&r.view.world===world&&r.view.raw===raw&&(phase===undefined||r.view.phase===phase)&&r.current()?r.view:null;
}
const seed=740;
const regionalDDL='CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const ownerTableDDL=(marker:string)=>'CREATE TABLE '+marker+' ('+
  'slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, installation TEXT NOT NULL, owner_id TEXT NOT NULL,'+
  ' room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, binding_digest TEXT NOT NULL,'+
  ' map_version TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit=0),'+
  ' device TEXT NOT NULL, inode TEXT NOT NULL, state TEXT NOT NULL, boot TEXT NOT NULL, frame INTEGER, tick INTEGER, capsule TEXT, checksum TEXT,'+
  " CHECK((state IN ('installing','live') AND frame IS NULL AND tick IS NULL AND capsule IS NULL AND checksum IS NULL) OR "+
  "(state='terminal' AND frame>=0 AND tick>=0 AND frame IS NOT NULL AND tick IS NOT NULL AND capsule IS NOT NULL AND checksum IS NOT NULL))) STRICT";
const incumbent='r2_dawn_two_waterline_incumbent_v1';
const incumbentDDL='CREATE TABLE '+incumbent+' (slot INTEGER PRIMARY KEY CHECK(slot=1), binding TEXT NOT NULL, person_ref TEXT NOT NULL) STRICT';
// Two native station registries. The original office board is an observation
// site only, not a third custodian or new NPC role.
const postalStationDDL='CREATE TABLE '+DAWN_POSTAL_STATION_TABLE+' ('+
  "slot INTEGER PRIMARY KEY CHECK(slot IN (1,2)), role TEXT NOT NULL, station_ref TEXT NOT NULL,"+
  ' world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, owner_id TEXT NOT NULL, installation TEXT NOT NULL,'+
  ' terrain_epoch TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit=0), x INTEGER NOT NULL, y INTEGER NOT NULL,'+
  ' item_id INTEGER NOT NULL CHECK(item_id=516),'+
  " CHECK((slot=1 AND role='dispatch' AND x=26 AND y=4) OR (slot=2 AND role='relay' AND x=16 AND y=15))) STRICT";
const maximum=Object.freeze({terrain:65536,player:262144,journal:32768,incumbent:32768,postal:512,bookmark:512});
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
    id.visit,physical.device,physical.inode,boot,frame,tick,capsule,
    ...(id.format!=='two-waterlines-v1'?[id.format]:[])]));
function readCut(frame:number,tick:number,capsule:string,format:DawnTwoWaterlinesFileFormat):DawnTwoWaterlinesCut|null{
  try{
    const sections=sectionNames(format);
    if(!whole(frame)||!tickNo(tick)||frame!==tick||Buffer.byteLength(capsule)>1048576||
       Buffer.from(capsule,'utf8').toString('utf8')!==capsule)return null;
    const value:unknown=JSON.parse(capsule);
    if(!Array.isArray(value)||value.length!==sections.length+3||value[0]!==frame||value[1]!==tick||typeof value[2]!=='string'||!/^[0-9a-f]{64}$/.test(value[2])||JSON.stringify(value)!==capsule)return null;
    const out={} as Record<Section,string>;
    for(const [i,name] of sections.entries()){
      const text:unknown=value[i+3];
      if(typeof text!=='string'||text.length===0||Buffer.byteLength(text,'utf8')>maximum[name]||
         Buffer.from(text,'utf8').toString('utf8')!==text)return null;
      out[name]=text;
    }
    return Object.freeze({frame,tick,image:value[2],sections:Object.freeze(out)});
  }catch{return null;}
}
function exactCut(cut:DawnTwoWaterlinesCut,format:DawnTwoWaterlinesFileFormat){
  const sections=sectionNames(format);
  if(!cut||!cut.sections||Reflect.ownKeys(cut.sections).length!==sections.length||
     !sections.every(n=>Object.hasOwn(cut.sections,n)))return null;
  const capsule=JSON.stringify([cut.frame,cut.tick,cut.image,...sections.map(k=>cut.sections[k])]);
  return readCut(cut.frame,cut.tick,capsule,format)?capsule:null;
}
function readHeader(id:Identity,rows:readonly Row[],physical:Readonly<{device:string;inode:string}>):Header|null{
  const r=rows[0];
  if(rows.length!==1||r?.slot!==1||r.edition!==id.edition||r.installation!==id.installation||r.owner_id!==id.ownerId||
     r.room_id!==id.roomId||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||r.binding_digest!==id.bindingDigest||
     r.map_version!==id.mapVersion||r.visit!==id.visit||
     r.device!==physical.device||r.inode!==physical.inode||!uuid(r.boot))return null;
  if(r.state==='installing'||r.state==='live')return r.frame===null&&r.tick===null&&r.capsule===null&&r.checksum===null?
    Object.freeze({state:r.state,boot:r.boot,frame:null,tick:null,capsule:null,checksum:null}):null;
  if(r.state!=='terminal'||!whole(r.frame)||!tickNo(r.tick)||typeof r.capsule!=='string'||
     !readCut(r.frame,r.tick,r.capsule,id.format)||r.checksum!==terminalChecksum(id,r.boot,r.frame,r.tick,r.capsule,physical))return null;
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
      if(!end||out.has(name))throw Error('Private Dawn native baseline declaration changed');
      const sql=strip(segment.slice(0,end.index+end[0].length));
      const target=type==='index'||type==='trigger'?/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]:name;
      if(!target)throw Error('Private Dawn native catalog target changed');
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
  if(!/^[a-z0-9_]+$/.test(name)||out.has(name)||!new RegExp('^CREATE TABLE '+name+' ?\\(').test(sql))throw Error('Private Dawn table declaration drift');
  out.set(name,Object.freeze({name,type:'table',owner:name,sql}));
}
function tagsExact(s:readonly Row[],r:readonly Row[],edition:string,marker:string,ownerDDL:string){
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

// Frozen native source inventory. Empty rows do not confer identity; each
// table in the selected format has exactly its isolated one-owner bounds.
const captureTables=['schema_migrations','users','rooms','room_players','room_chunks','room_chunk_roofs','room_world_state',
  'room_runtime_state','room_systems_state','player_equipment_state','room_events','sqlite_sequence','npcs',incumbent,journal,regional] as const;
function readImage(raw:SqlConnection,postal:boolean,bookmark:boolean):string|null {
  try {
    const tables=bookmark?[...captureTables,DAWN_POSTAL_STATION_TABLE,DAWN_POSTAL_TABLE,DAWN_BOOKMARK_TABLE]:
      postal?[...captureTables,DAWN_POSTAL_STATION_TABLE,DAWN_POSTAL_TABLE]:captureTables;
    const out=tables.map(n=>{
      const rows=raw.all('SELECT * FROM main.'+n+' LIMIT 65',[]);
      if(rows.length>64)throw Error('Private Dawn bounded cold rows refused');
      return rows.map(row=>JSON.stringify(Object.keys(row).sort().map(key=>{
        const v=row[key];
        // The extended journal can contain many legitimate retakes. Commit
        // the *full real native* UTF-8 scalar once, not nested escaped copies
        // of all receipts. Cold proof still parses the entire original row.
        if(postal&&n===DAWN_POSTAL_TABLE&&key==='body'){
          if(typeof v!=='string')throw Error('Private Dawn postal body is not a native scalar');
          return [key,'postal-body-sha256',Buffer.byteLength(v,'utf8'),sha(v)];
        }
        if(bookmark&&n===DAWN_BOOKMARK_TABLE&&key==='body'){
          if(typeof v!=='string'||Buffer.from(v,'utf8').toString('utf8')!==v)
            throw Error('Private Dawn bookmark body is not a native UTF-8 scalar');
          return [key,'bookmark-body-sha256',Buffer.byteLength(v,'utf8'),sha(v)];
        }
        if(v instanceof Uint8Array)return [key,'blob',Buffer.from(v).toString('base64')];
        if(v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v))return [key,'scalar',v];
        throw Error('Private Dawn native scalar unknown');
      }))).sort();
    });
    return sha(JSON.stringify(out));
  }catch{return null;}
}
type InstallOptions=Readonly<{terrain(root:DawnTwoWaterlinesRoot):string|null;
  incumbent(root:DawnTwoWaterlinesRoot):string|null;mount(root:DawnTwoWaterlinesRoot):boolean}>;
type ResumeOptions=Readonly<{terrain(root:DawnTwoWaterlinesRoot):boolean;player(root:DawnTwoWaterlinesRoot):boolean;
  incumbent(root:DawnTwoWaterlinesRoot):boolean;mount(root:DawnTwoWaterlinesRoot):boolean}>;
type TerminalOptions=Readonly<{
  terrain(root:DawnTwoWaterlinesRoot):string|null;player(root:DawnTwoWaterlinesRoot):string|null;
  incumbent(root:DawnTwoWaterlinesRoot):string|null;drained():boolean;
}>;
const npcDDL=LIVING_WORLD_DDL.split(';').map(s=>s.trim()).find(s=>s.startsWith('CREATE TABLE IF NOT EXISTS npcs ('))
  ?.replace('CREATE TABLE IF NOT EXISTS ','CREATE TABLE ');
const stages=['prepare-live','confirm-prepared','append-live','confirm-append'] as const;
type JournalStage='prepare-live'|'append-live';
type JournalCasGate=Readonly<{stage:JournalStage;before:string;noteCommitted(body:string):void;noteRejectedRepeat():void}>;
const unconfirmed=Object.freeze({status:'unconfirmed'} as const);
const notRun=Object.freeze({status:'not-run'} as const);
export async function selectOriginalDawnTwoWaterlinesFile(owner:OriginalDawnTwoWaterlinesOwner,choice:Choice,
    selection:DawnTwoWaterlinesNativeSelection) {
  const selectedOwner=readOriginalDawnTwoWaterlinesOwner(owner);
  if(!selectedOwner)throw Error('Private Dawn one-use application constructor required');
  const source=selectedOwner;
  const {consumeDawnTwoWaterlinesNativeSelection}=await import('../net/r2_original_dawn_two_waterlines_native_application.ts');
  const appSelection=consumeDawnTwoWaterlinesNativeSelection(selection,owner,choice);
  if(readOriginalDawnTwoWaterlinesOwner(owner)!==source||!appSelection)
    throw Error('Private Dawn one-use application constructor required');
  const operator=appSelection.operator;
  const selecting=()=>operator===null||currentDawnBookmarkOperatorConstruction(operator);
  const choiceCopy=Object.freeze({...choice});
  const previous=operator===null?null:readDawnBookmarkOperatorPreviousTerminal(operator);
  if(!selecting()||operator!==null&&(choiceCopy.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT||
     (choiceCopy.mode==='reopen'?previous===null||previous.installation!==choiceCopy.installation:previous!==null)))
    throw Error('Private Dawn operator exact selected file and preceding terminal required');
  const clock=Object.freeze({nowMs:()=>Date.now()});
  if(source.edition!==DAWN_TOWN_TWO_WATERLINES_VERSION||
     (choiceCopy.format!==undefined&&choiceCopy.format!==DAWN_TWO_WATERLINES_POSTAL_FORMAT&&
      choiceCopy.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT)||
     (choiceCopy.mode==='create'?typeof choiceCopy.displayName!=='string'||choiceCopy.displayName.length<1||
      choiceCopy.displayName.length>120||choiceCopy.displayName.trim()!==choiceCopy.displayName||
      /[\u0000-\u001f\u007f]/u.test(choiceCopy.displayName)||
      Buffer.from(choiceCopy.displayName,'utf8').toString('utf8')!==choiceCopy.displayName:
      choiceCopy.mode!=='reopen'||!uuid(choiceCopy.installation)))throw Error('Private Dawn explicit owner file choice refused');
  const [{RoomRuntime},{WorldSim},{ownsDawnTwoWaterlinesPhoneBinding,readDawnTwoWaterlinesAttempt}]=await Promise.all([
    import('../net/room.ts'),import('../sim/world_sim.ts'),import('../net/r2_original_dawn_two_waterlines_private_service.ts'),
  ]);
  if(readOriginalDawnTwoWaterlinesOwner(owner)!==source||!selecting())
    throw Error('Private Dawn current custody changed before native selection');
  const pinNativeOwner=RoomRuntime.prototype.pinDawnTwoWaterlinesActor;
  const installation=choiceCopy.mode==='create'?randomUUID():choiceCopy.installation;
  const selectedOwner=source;
  const format=choiceCopy.format??'two-waterlines-v1',bookmark=format===DAWN_TWO_WATERLINES_BOOKMARK_FORMAT,
    postal=bookmark||format===DAWN_TWO_WATERLINES_POSTAL_FORMAT;
  const marker=bookmark?R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER:postal?R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER:waterMarker;
  const ownerDDL=ownerTableDDL(marker),ownerTable='main.'+marker;
  const getId=(physical:Readonly<{device:string;inode:string}>):Identity=>{
    const fileScope=sha(JSON.stringify([selectedOwner.scope,selectedOwner.bindingDigest,physical.device,physical.inode,installation,
      ...(postal?[format]:[])]));
    return Object.freeze({edition:selectedOwner.edition,mapVersion:selectedOwner.mapVersion,ownerId:selectedOwner.ownerId,roomId:selectedOwner.roomId,
      worldSaveId:selectedOwner.worldSaveId,saveEpoch:selectedOwner.saveEpoch,bindingDigest:selectedOwner.bindingDigest,visit:0,installation,
      format,fileScope,terrainEpochRef:sha(JSON.stringify([selectedOwner.edition,fileScope,installation,'native-v5']))});
  };
  const now=clock.nowMs();
  if(!whole(now))throw Error('Private Dawn selected clock invalid');
  const original=readSchemaSql(),ddl=original.replace(/\r\n/g,'\n');
  const sourceSql=[original,readRoomSystemsSql(),readWorldPersistenceSql(),readRoomRuntimeSql()] as const;
  const catalog=baselineCatalog(sourceSql);
  if(ddl.split(normalBaselinePragmas).length!==2||catalog.size!==37||!npcDDL)
    throw Error('Private Dawn original baseline drift');
  addExactTable(catalog,regional,regionalDDL);addExactTable(catalog,marker,ownerDDL);
  addExactTable(catalog,journal,journalDDL);
  if(postal){
    addExactTable(catalog,DAWN_POSTAL_STATION_TABLE,postalStationDDL);
    addExactTable(catalog,DAWN_POSTAL_TABLE,DAWN_POSTAL_DDL);
  }
  if(bookmark)addExactTable(catalog,DAWN_BOOKMARK_TABLE,DAWN_BOOKMARK_DDL);
  const preIncumbentCatalog=new Map(catalog);
  addExactTable(catalog,incumbent,incumbentDDL);
  addExactTable(catalog,'npcs',npcDDL);
  catalog.set('sqlite_autoindex_npcs_1',Object.freeze({name:'sqlite_autoindex_npcs_1',type:'index',owner:'npcs',sql:null}));
  const images=[
    [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,checksumOf(sourceSql[0])],
    [ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,checksumOf(sourceSql[1])],
    [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,checksumOf(sourceSql[2])],
    [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,checksumOf(sourceSql[3])],
  ] as const;
  const sameOwner=()=>readOriginalDawnTwoWaterlinesOwner(owner)===source;
  type Physical=Readonly<{device:string;inode:string}>;
  function observed(raw:SqlConnection,physical:Physical) {
    const tags=[marker,regional],schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
      'WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...tags,...tags]);
    if(!tagsExact(schema,raw.all('SELECT * FROM main.'+regional+' LIMIT 2',[]),selectedOwner.edition,marker,ownerDDL))return null;
    return readHeader(getId(physical),raw.all('SELECT * FROM '+ownerTable+' LIMIT 2',[]),physical);
  }
  function journalBody(raw:SqlConnection,id:Identity){
    const all=raw.all('SELECT slot,world_save,save_epoch,owner_id,installation,visit,body FROM main.'+journal+' LIMIT 2',[]),r=all[0];
    if(all.length!==1||!r||r.slot!==1||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||
        r.owner_id!==id.ownerId||r.installation!==id.installation||r.visit!==0||typeof r.body!=='string')return null;
    const decoded=parseDawnTwoWaterlineJournal(r.body);
    return decoded?Object.freeze({body:r.body,decoded}):null;
  }
  function postalStations(raw:SqlConnection,id:Identity):DawnPostalStations|null {
    if(!postal||id.format!==format)return null;
    const rows=raw.all('SELECT slot,role,station_ref,world_save,save_epoch,owner_id,installation,terrain_epoch,visit,x,y,item_id '+
      'FROM main.'+DAWN_POSTAL_STATION_TABLE+' ORDER BY slot LIMIT 3',[]);
    const [dispatch,relay]=rows;
    const exact=(r:Row|undefined,slot:1|2,role:'dispatch'|'relay',x:number,y:number)=>
      r!==undefined&&r.slot===slot&&r.role===role&&uuid(r.station_ref)&&r.world_save===id.worldSaveId&&r.save_epoch===id.saveEpoch&&
      r.owner_id===id.ownerId&&r.installation===id.installation&&r.terrain_epoch===id.terrainEpochRef&&
      r.visit===0&&r.x===x&&r.y===y&&r.item_id===516;
    return rows.length===2&&dispatch!==undefined&&relay!==undefined&&exact(dispatch,1,'dispatch',26,4)&&exact(relay,2,'relay',16,15)&&
      uuid(dispatch.station_ref)&&uuid(relay.station_ref)&&dispatch.station_ref!==relay.station_ref?
      Object.freeze({dispatch:dispatch.station_ref,relay:relay.station_ref}):null;
  }
  function historicalPostalCurtain(raw:SqlConnection,curtain:NonNullable<ReturnType<typeof journalBody>>,id:Identity):boolean{
    const j=curtain.decoded;
    for(const e of [j.a,j.b,j.office,j.pending]){
      if(!e)continue;
      if(e.terrainEpochRef!==id.terrainEpochRef)return false;
      if(e.action!=='report-at-office'){
        const [x,y]=DAWN_TOWN_TWO_WATERLINES[e.line].cell;
        if(e.sourceRef!==e.line+':'+x+':'+y)return false;
      }
    }
    const office=j.office??(j.pending?.action==='report-at-office'?j.pending:null);
    if(!office)return true;
    // True original sealed incumbent; no current-duty check and no new
    // signer. These are the original native historic frame/day semantics.
    const rows=raw.all('SELECT slot,binding,person_ref FROM main.'+incumbent+' LIMIT 2',[]),row=rows[0];
    const prefix='dawn-aling:',person=row?.person_ref;
    const expectedBinding=JSON.stringify(['dawn-two-waterline-incumbent@1',id.installation,id.fileScope,
      id.worldSaveId,id.saveEpoch,id.roomId,'r2-dawn-town-aling','dawn-council-guide',1]);
    if(rows.length!==1||!row||row.slot!==1||row.binding!==expectedBinding||typeof person!=='string'||
       !person.startsWith(prefix)||!uuid(person.slice(prefix.length)))return false;
    const sec=office.frame*DT,rawHour=WorldSim.WORLD_START_HOUR+(sec/WorldSim.WORLD_DAY_SEC)*24;
    const hour=((rawHour%24)+24)%24;
    const day=Math.floor(office.frame/(WorldSim.WORLD_DAY_SEC*TICK_HZ)+WorldSim.WORLD_START_HOUR/24);
    return Number.isSafeInteger(day)&&day>=0&&hour>=6&&hour<10&&office.issuerPersonRef===person&&
      office.assignmentGeneration===1&&office.assignmentRef===person+':office-assignment:1'&&
      office.officeRef===person+':office:516'&&office.dutyRef===person+':morning:'+day;
  }
  function postalBound(state:DawnPostalJournal,curtain:string,stations:DawnPostalStations,id:Identity,frame:number,tick:number){
    if(!hasDawnPostalFirstCurtain(state,curtain,frame,tick))return false;
    const office='dawn-postal-office:'+id.terrainEpochRef;
    const exact=(e:DawnPostalJournal['events'][number])=>e.terrainEpochRef===id.terrainEpochRef&&
      e.stationRef===(e.station==='office'?office:stations[e.station]);
    return state.events.every(exact)&&(state.pending===null||exact(state.pending));
  }
  function postalBody(raw:SqlConnection,id:Identity,frame:number,tick:number) {
    if(!postal)return null;
    const all=raw.all('SELECT slot,world_save,save_epoch,owner_id,installation,visit,body FROM main.'+DAWN_POSTAL_TABLE+' LIMIT 2',[]),r=all[0];
    if(all.length!==1||!r||r.slot!==1||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||
      r.owner_id!==id.ownerId||r.installation!==id.installation||r.visit!==0||typeof r.body!=='string')return null;
    const decoded=parseDawnPostalJournal(r.body),curtain=journalBody(raw,id),stations=postalStations(raw,id);
    if(!decoded||!curtain||!stations||!postalBound(decoded,curtain.body,stations,id,frame,tick)||
       !historicalPostalCurtain(raw,curtain,id))return null;
    return Object.freeze({body:r.body,decoded,curtain:curtain.body,stations});
  }
  function postalSection(found:NonNullable<ReturnType<typeof postalBody>>):string{
    return JSON.stringify({stations:found.stations,bodyHash:sha(found.body)});
  }
  type PostalCut=NonNullable<ReturnType<typeof postalBody>>;
  function bookmarkBound(decoded:DawnBookmarkJournal,post:PostalCut,id:Identity,frame:number,tick:number):boolean{
    return hasDawnBookmarkPrerequisites(decoded,post.curtain,post.body,{
      frame,tick,terrainEpochRef:id.terrainEpochRef,dispatchStationRef:post.stations.dispatch,relayStationRef:post.stations.relay,
    });
  }
  function bookmarkBody(raw:SqlConnection,id:Identity,frame:number,tick:number,post=postalBody(raw,id,frame,tick)){
    if(!bookmark||id.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT||!post)return null;
    const all=raw.all('SELECT slot,world_save,save_epoch,owner_id,installation,visit,body FROM main.'+DAWN_BOOKMARK_TABLE+' LIMIT 2',[]),r=all[0];
    if(all.length!==1||!r||r.slot!==1||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||
       r.owner_id!==id.ownerId||r.installation!==id.installation||r.visit!==0||typeof r.body!=='string'||
       Buffer.from(r.body,'utf8').toString('utf8')!==r.body)return null;
    const decoded=parseDawnBookmarkJournal(r.body);
    return decoded&&bookmarkBound(decoded,post,id,frame,tick)?Object.freeze({body:r.body,decoded,post}):null;
  }
  const samePostalCut=(a:PostalCut,b:PostalCut)=>a.body===b.body&&a.curtain===b.curtain&&
    a.stations.dispatch===b.stations.dispatch&&a.stations.relay===b.stations.relay;
  function bookmarkSection(found:NonNullable<ReturnType<typeof bookmarkBody>>):string{
    return JSON.stringify({bytes:Buffer.byteLength(found.body,'utf8'),bodyHash:sha(found.body)});
  }
  function exactRows(raw:SqlConnection,id:Identity,frame:number|null,preIncumbent=false) {
    if(!catalogExact(raw,catalog)&&(!preIncumbent||!catalogExact(raw,preIncumbentCatalog)))return false;
    if(postal&&!postalStations(raw,id))return false;
    const owners=raw.all('SELECT id FROM main.users LIMIT 2',[]),roles=raw.all('SELECT room_id,user_id,role FROM main.room_players LIMIT 2',[]),
      rooms=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick,access_mode FROM main.rooms LIMIT 2',[]),
      versions=raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version LIMIT 5',[]),
      r=rooms[0],u=roles[0];
    return owners.length===1&&owners[0]?.id===id.ownerId&&rooms.length===1&&
      r?.id===id.roomId&&r.owner_id===id.ownerId&&r.status===RoomStatus.CLOSED&&r.world_seed===seed&&
      r.max_players===1&&r.access_mode===AccessMode.PUBLIC&&tickNo(r.world_tick)&&
      (frame===null?roles.length<=1:roles.length===1&&r.world_tick===frame)&&
      (!u||u.room_id===id.roomId&&u.user_id===id.ownerId&&u.role===RoomRole.OWNER)&&
      versions.length===images.length&&versions.every((v,i)=>v.version===images[i]?.[0]&&
        v.name===images[i]?.[1]&&v.checksum===images[i]?.[2]&&whole(v.applied_at))&&
      raw.get('SELECT 1 FROM main.ai_item_instances LIMIT 1',[])===undefined&&
      raw.get('SELECT 1 FROM main.ai_alchemy_recipes LIMIT 1',[])===undefined&&
      raw.get('SELECT 1 FROM main.user_sessions LIMIT 1',[])===undefined;
  }
  function coldProof(raw:SqlConnection,physical:Physical){
    try{
      const h=observed(raw,physical),id=getId(physical);
      if(h?.state!=='terminal'||h.frame===null||h.tick===null||h.capsule===null||!sameOwner())return null;
      const cut=readCut(h.frame,h.tick,h.capsule,format),j=journalBody(raw,id);
      if(!cut||!j||j.decoded.pending!==null||j.body!==cut.sections.journal||!hasDawnTwoWaterlineJournalFrameBound(j.decoded,cut.frame,cut.tick)||
         !exactRows(raw,id,cut.frame)||
         !(raw.get('SELECT snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',[id.roomId,id.ownerId])?.snapshot_blob instanceof Uint8Array))return null;
      if(postal){
        const p=postalBody(raw,id,cut.frame,cut.tick);
        if(!p||p.curtain!==j.body||p.decoded.pending!==null||postalSection(p)!==cut.sections.postal)return null;
        if(bookmark){
          const b=bookmarkBody(raw,id,cut.frame,cut.tick,p);
          if(!b||b.decoded.pending!==null||bookmarkSection(b)!==cut.sections.bookmark)return null;
        }
      }
      return readImage(raw,postal,bookmark)===cut.image&&same(h,observed(raw,physical))?Object.freeze({h,cut}):null;
    }catch{return null;}
  }
  const receiptPhysical=(p:Physical)=>sha(JSON.stringify(['r2-dawn-bookmark-operator-physical@1',p.device,p.inode]));
  function originatingColdProof(raw:SqlConnection,physical:Physical){
    if(!selecting())return null;
    const saved=coldProof(raw,physical);
    if(!saved||previous!==null&&(previous.format!==format||previous.edition!==source.edition||
       previous.worldSaveId!==source.worldSaveId||previous.saveEpoch!==source.saveEpoch||
       previous.installation!==installation||previous.physicalDigest!==receiptPhysical(physical)||
       previous.terminalChecksum!==saved.h.checksum||previous.frame!==saved.h.frame||previous.tick!==saved.h.tick)||
       !selecting())return null;
    return saved;
  }
  const driverChoice:DawnTwoWaterlinesDriverOpenInput=Object.freeze({path:choiceCopy.path,mode:choiceCopy.mode,owner,installation,format,
    ...(operator===null?{}:{operator}),readSelectedTerminal:(raw:SqlConnection,physical:Physical)=>originatingColdProof(raw,physical)!==null});
  const driverTicket=Object.freeze({[driverSelectionBrand]:true as const});
  if(!sameOwner()||!selecting())throw Error('Private Dawn owner changed before issuing its physical construction');
  driverSelections.set(driverTicket,driverChoice);
  let native:Awaited<ReturnType<typeof openOriginalDawnTwoWaterlinesNativeRoot>>;
  try{native=await openOriginalDawnTwoWaterlinesNativeRoot(driverChoice,driverTicket);}
  finally{driverSelections.delete(driverTicket);}
  if(!sameOwner()||!selecting()||!native.current(false)){
    if(operator===null)try{native.close();}catch{/* Do not falsify a failed native close. */}
    // The operator branch retains actual native ownership after an uncertain
    // physical acquisition; it does not assert a clean refusal or retry.
    throw Error('Private Dawn owner or physical root changed during acquisition');
  }
  const {raw,db,physical}=native,id=getId(physical),file=Object.freeze({[fileBrand]:true as const});
  const boot=randomUUID();
  const installing:Header=Object.freeze({state:'installing',boot,frame:null,tick:null,capsule:null,checksum:null});
  const live:Header=Object.freeze({...installing,state:'live'});
  let h:Header|null=null,held=false,closed=false,working=false,mounted=false,coldAttempted=false;
  let terminalImage:string|null=null,installed:DawnTwoWaterlinesSections|null=null;
  let retained:DawnTwoWaterlinesTurnAction|null=null,casObserved=false;
  const scene=buildDawnTownTwoWaterlinesScene();
  if(scene.mapVersion!==id.edition||scene.engineSize!==32||scene.width!==32||scene.height!==24||
     scene.entry[0]!==4||scene.entry[1]!==12)throw Error('Private Dawn authored terrain drift');
  const inMap=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<scene.width&&y>=0&&y<scene.height;
  const world=new WorldSim({roomId:id.roomId,sizeCells:32,seed,biome:'MEADOW',collision:true,mobs:false,wiring:false,camps:[],
    altars:[],archiveSink:null,regionAt:(x,y)=>inMap(x,y)?'dawn-town':null,biomeAt:(x,y)=>inMap(x,y)?'MEADOW':null});
  bornWorlds.set(world,file);
  let room:RoomRuntime|null=null;
  function buildRoom(){
    return new RoomRuntime({roomId:id.roomId,ownerId:id.ownerId,clock,host:world,maxPlayers:1,accessMode:AccessMode.PUBLIC,
      worldSeed:seed,spawnOrigin:{x:4.5,y:12.5}},db);
  }
  const nativePhase=(p:Phase)=>!closed&&!held&&sameOwner()&&isOriginalDawnTwoWaterlinesPrivateNativeRaw(raw)&&
    SqliteDb.prototype.connection.call(db)===raw&&native.current(p==='active')&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===(p==='active');
  const ownsWorld=(w:object)=>w===world&&bornWorlds.get(world)===file&&Object.getPrototypeOf(world)===WorldSim.prototype&&
    world.roomId===id.roomId&&world.worldSeed===seed&&world.sizeCells===32&&world.terrainCollision===true;
  const ownsRoom=(r:RoomRuntime,w:object)=>room===r&&Object.getPrototypeOf(r)===RoomRuntime.prototype&&ownsWorld(w)&&
    r.db===db&&r.worldSaveHost===world&&r.clock===clock&&r.id===id.roomId&&r.state.roomId===id.roomId&&r.ownerId===id.ownerId&&
    r.status===RoomStatus.OPEN;
  const matches=(want:Header,p:Phase)=>nativePhase(p)&&same(want,observed(raw,physical))&&
    exactRows(raw,id,want.state==='terminal'?want.frame:null,want.state==='installing')&&nativePhase(p);
  const current=(p:Phase)=>h===live&&mounted&&room!==null&&ownsRoom(room,world)&&matches(live,p);
  const terminalConfirmed=()=>!working&&nativePhase('idle')&&h?.state==='terminal'&&
    terminalImage!==null&&coldProof(raw,physical)?.cut.image===terminalImage;
  files.set(file,Object.freeze({...id,file,raw,db,owner,mode:choiceCopy.mode,current,ownsRoom,ownsWorld,terminalConfirmed}));
  function scope<T>(use:Use,p:Phase,before:Header,run:(r:DawnTwoWaterlinesRoot)=>T,
      known:DawnTwoWaterlinesSections|null,actor:Actor|null=null,turnCurrent:()=>boolean=()=>actor===null,restoreFrame?:number,journalGate?:JournalCasGate){
    const activeRoom=room;
    if(!activeRoom||!ownsRoom(activeRoom,world))throw Error('Private Dawn actual Room was not pinned');
    const frame=restoreFrame??world.frame,tick=frame,nowMs=clock.nowMs();
    const sameFrame=()=>use==='resume'?(world.frame===0||world.frame===frame)&&
      (activeRoom.state.meta.tick===0||activeRoom.state.meta.tick===tick):world.frame===frame&&activeRoom.state.meta.tick===tick;
    const constructionUse=use==='install'||use==='resume'||use==='mount';
    const ownsConstruction=()=>!constructionUse||selecting();
    const permit=()=>working&&h===before&&ownsConstruction()&&ownsRoom(activeRoom,world)&&tickNo(frame)&&whole(nowMs)&&sameFrame()&&
      matches(before,p)&&turnCurrent()&&(!actor||world.physics.bodies.get(id.ownerId)===actor.body)&&ownsConstruction();
    if(!permit())throw Error('Private Dawn current scoped native phase is unconfirmed');
    const root=Object.freeze({[rootBrand]:true as const});
    // Only the two actorless idle observation roots used by the original
    // selected role can pin the actual retained/current owner body. The
    // returned observation itself expires with this exact root, and confers
    // neither admission nor a new write/advance permission.
    const pinCurrentOwnerMember=()=>{
      const rootCurrent=()=>p==='idle'&&actor===null&&(use==='mount'||use==='turn')&&
        roots.get(root)?.current===permit&&RoomRuntime.prototype.pinDawnTwoWaterlinesActor===pinNativeOwner&&permit();
      try{
        if(!rootCurrent())return null;
        const pin=pinNativeOwner.call(activeRoom,file,world);
        if(!pin)return null;
        const current=()=>{
          try{return rootCurrent()&&pin.current()&&rootCurrent();}
          catch{return false;}
        };
        return current()?Object.freeze({body:pin.body,bodyRef:pin.bodyRef,current}):null;
      }catch{return null;}
    };
    let casUsed=false;
    const casJournal=(expected:string,next:string)=>{
      if(use!=='turn'||p!=='active'||!actor||isPostalOp(actor.action)||isBookmarkOp(actor.action)||!journalGate||!permit())return false;
      if(casUsed){journalGate.noteRejectedRepeat();return false;}
      if(expected!==journalGate.before)return false;
      // This lexical capability is consumed before any native call.
      casUsed=true;
      const head={ref:actor.requestRef,attemptEpoch:actor.attemptEpoch};
      const actual:DawnTwoWaterlineAction=actor.action==='report-at-office'?
        {...head,action:actor.action,aWet:actor.aWet===true,bWet:actor.bWet===true}:{...head,action:actor.action};
      if(actor.action==='report-at-office'&&(typeof actor.aWet!=='boolean'||typeof actor.bWet!=='boolean'))return false;
      const before=journalBody(raw,id),after=parseDawnTwoWaterlineJournal(next);
      if(!before||before.body!==expected||!after)return false;
      // The expanded file retains the original first curtain. Its original
      // writer is still exact, but cannot run over an already occupied postal
      // slot or a damaged/unknown independent row.
      const postBefore=postal?postalBody(raw,id,frame,tick):null;
      if(postal&&(!postBefore||postBefore.curtain!==expected||
          postBefore.decoded.events.length!==0||postBefore.decoded.pending!==null))return false;
      const bookmarkBefore=bookmark&&postBefore?bookmarkBody(raw,id,frame,tick,postBefore):null;
      if(bookmark&&bookmarkBefore?.body!==DAWN_BOOKMARK_EMPTY_BODY)return false;
      if(journalGate.stage==='prepare-live'?
        before.decoded.pending!==null||!after.pending||!dawnTwoWaterlineExactRequest(after.pending,actual):
        !before.decoded.pending||!dawnTwoWaterlineExactRequest(before.decoded.pending,actual)||after.pending!==null)return false;
      const intent=journalGate.stage==='prepare-live'?after.pending:before.decoded.pending;
      if(!intent||intent.frame!==frame||intent.tick!==tick||intent.turnRef!==actor.turnRef||
         intent.bodyRef!==actor.bodyRef||intent.terrainEpochRef!==id.terrainEpochRef)return false;
      casObserved=true;
      if(!native.casJournal(expected,next,actual)||journalBody(raw,id)?.body!==next||!permit())return false;
      if(postBefore){
        const postAfter=postalBody(raw,id,frame,tick);
        if(!postAfter||postAfter.curtain!==next||postAfter.body!==postBefore.body||
           postAfter.stations.dispatch!==postBefore.stations.dispatch||postAfter.stations.relay!==postBefore.stations.relay||!permit())return false;
        if(bookmark&&bookmarkBody(raw,id,frame,tick,postAfter)?.body!==bookmarkBefore?.body)return false;
      }
      journalGate.noteCommitted(next);
      return true;
    };
    const readPostalStations=()=>{
      const rootCurrent=()=>postal&&roots.get(root)?.current===permit&&permit();
      try{
        if(!rootCurrent())return null;
        const found=postalStations(raw,id);
        return found&&rootCurrent()?found:null;
      }catch{return null;}
    };
    const casPostal=(expected:string,next:string)=>{
      if(!postal||use!=='turn'||p!=='active'||!actor||!isPostalOp(actor.action)||!journalGate||
         roots.get(root)?.current!==permit||!permit())return false;
      if(casUsed){journalGate.noteRejectedRepeat();return false;}
      if(expected!==journalGate.before)return false;
      casUsed=true;
      const actual:DawnPostalAction={ref:actor.requestRef,attemptEpoch:actor.attemptEpoch,action:actor.action};
      const before=postalBody(raw,id,frame,tick),after=parseDawnPostalJournal(next);
      if(!before||before.body!==expected||!after||!postalBound(after,before.curtain,before.stations,id,frame,tick))return false;
      const bookmarkBefore=bookmark?bookmarkBody(raw,id,frame,tick,before):null;
      if(bookmark&&bookmarkBefore?.body!==DAWN_BOOKMARK_EMPTY_BODY)return false;
      const append=journalGate.stage==='append-live',intent=append?before.decoded.pending:after.pending;
      if(!intent||!dawnPostalExactRequest(intent,actual)||(append?after.pending!==null:before.decoded.pending!==null)||
         intent.frame!==frame||intent.tick!==tick||intent.turnRef!==actor.turnRef||
         intent.bodyRef!==actor.bodyRef||intent.terrainEpochRef!==id.terrainEpochRef)return false;
      casObserved=true;
      if(!native.casPostal(expected,next,actual))return false;
      const actualAfter=postalBody(raw,id,frame,tick);
      if(!actualAfter||actualAfter.body!==next||actualAfter.curtain!==before.curtain||
         actualAfter.stations.dispatch!==before.stations.dispatch||actualAfter.stations.relay!==before.stations.relay||!permit())return false;
      if(bookmark&&bookmarkBody(raw,id,frame,tick,actualAfter)?.body!==bookmarkBefore?.body)return false;
      journalGate.noteCommitted(next);
      return true;
    };
    const casBookmark=(expected:string,next:string)=>{
      if(!bookmark||use!=='turn'||p!=='active'||!actor||!isBookmarkOp(actor.action)||!journalGate||
         roots.get(root)?.current!==permit||!permit())return false;
      if(casUsed){journalGate.noteRejectedRepeat();return false;}
      if(expected!==journalGate.before)return false;
      casUsed=true;
      const actual:DawnBookmarkAction={ref:actor.requestRef,attemptEpoch:actor.attemptEpoch,action:actor.action};
      const before=bookmarkBody(raw,id,frame,tick),after=parseDawnBookmarkJournal(next);
      if(!before||before.body!==expected||!after||!bookmarkBound(after,before.post,id,frame,tick))return false;
      const append=journalGate.stage==='append-live',intent=append?before.decoded.pending:after.pending;
      if(!intent||!dawnBookmarkExactRequest(intent,actual)||(append?after.pending!==null:before.decoded.pending!==null)||
         intent.frame!==frame||intent.tick!==tick||intent.turnRef!==actor.turnRef||
         intent.bodyRef!==actor.bodyRef||intent.terrainEpochRef!==id.terrainEpochRef)return false;
      casObserved=true;
      if(!native.casBookmark(expected,next,actual))return false;
      const actualAfter=bookmarkBody(raw,id,frame,tick);
      if(!actualAfter||actualAfter.body!==next||!samePostalCut(actualAfter.post,before.post)||!permit())return false;
      journalGate.noteCommitted(next);
      return true;
    };
    const view=Object.freeze({...id,file,db,raw,room:activeRoom,world,phase:p,frame,tick,nowMs,actor,sections:known,
      pinCurrentOwnerMember,casJournal,readPostalStations,casPostal,casBookmark});
    roots.set(root,Object.freeze({use,view,current:permit}));
    try{return run(root);}finally{roots.delete(root);}
  }
  function swap(before:Header,after:Header){
    return raw.run('UPDATE '+ownerTable+' SET state=?,boot=?,frame=?,tick=?,capsule=?,checksum=? WHERE slot=1 AND state=? AND boot=? '+
      'AND frame IS ? AND tick IS ? AND capsule IS ? AND checksum IS ?',
      [after.state,after.boot,after.frame,after.tick,after.capsule,after.checksum,before.state,before.boot,
       before.frame,before.tick,before.capsule,before.checksum]).changes===1&&matches(after,'active');
  }
  function finishMount(run:InstallOptions['mount']){
    if(!selecting()||!installed||h!==live||!scope('mount','idle',live,run,installed)||!selecting())return false;
    mounted=true;return current('idle')&&selecting();
  }
  function install(opt:InstallOptions){
    if(!selecting()||choiceCopy.mode!=='create'||working||held||room!==null||h!==null||!nativePhase('idle'))return false;
    working=true;
    try{
      native.run('install',()=>{
        if(raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)throw Error('Private Dawn file already initialized');
        raw.exec(ddl.replace(normalBaselinePragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,checksum:images[0][2],applied_at:now});
        createUser(db,{id:id.ownerId,displayName:choiceCopy.displayName,nowMs:now});
        if(observePlayerLedger(db,id.ownerId).kind!=='uninitialized')throw Error('Fresh private Dawn owner ledger was not original-empty');
        const empty=savePlayerLedgers(db,new Map([[id.ownerId,{counts:new Map<number,number>(),total:0}]]),now);
        const readBack=observePlayerLedger(db,id.ownerId);
        if(empty.saved!==1||empty.rows!==1||empty.skipped!==0||empty.dropped!==0||readBack.kind!=='canonical-empty'||
           readBack.ledger.total!==0||readBack.ledger.counts.size!==0)throw Error('Fresh private Dawn exact empty owner ledger was not stored');
        if(!migrateRoomSystems(db,now).applied||!migrateWorldPersistence(db,now).applied||!migrateRoomRuntime(db,now).applied)
          throw Error('Private Dawn true original native schema not written');
        const declarations=[regionalDDL,ownerDDL,journalDDL,
          ...(postal?[postalStationDDL,DAWN_POSTAL_DDL]:[]),...(bookmark?[DAWN_BOOKMARK_DDL]:[])];
        for(const sql of declarations)raw.exec(sql.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(raw.run('INSERT INTO main.'+regional+' VALUES(1,?)',[id.edition]).changes!==1||
           raw.run('INSERT INTO '+ownerTable+" VALUES(1,?,?,?,?,?,?,?,?,?,?,?,'installing',?,NULL,NULL,NULL,NULL)",
            [id.edition,id.installation,id.ownerId,id.roomId,id.worldSaveId,id.saveEpoch,id.bindingDigest,id.mapVersion,
             id.visit,physical.device,physical.inode,boot]).changes!==1||
           raw.run('INSERT INTO main.'+journal+' VALUES(1,?,?,?,?,0,?)',[id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,emptyJournal]).changes!==1)
          throw Error('Private Dawn exact empty owner slot failed');
        if(postal){
          const dispatch=randomUUID(),relay=randomUUID();
          const common=[id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,id.terrainEpochRef];
          const insertStation='INSERT INTO main.'+DAWN_POSTAL_STATION_TABLE+
            ' (slot,role,station_ref,world_save,save_epoch,owner_id,installation,terrain_epoch,visit,x,y,item_id) VALUES(?,?,?,?,?,?,?,?,0,?,?,516)';
          if(dispatch===relay||raw.run(insertStation,[1,'dispatch',dispatch,...common,26,4]).changes!==1||
             raw.run(insertStation,[2,'relay',relay,...common,16,15]).changes!==1||
             raw.run('INSERT INTO main.'+DAWN_POSTAL_TABLE+' VALUES(1,?,?,?,?,0,?)',
               [id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,DAWN_POSTAL_EMPTY_BODY]).changes!==1)
            throw Error('Private Dawn exact postal installation failed');
          const p=postalBody(raw,id,0,0);
          if(!p||p.body!==DAWN_POSTAL_EMPTY_BODY||p.stations.dispatch!==dispatch||p.stations.relay!==relay)
            throw Error('Private Dawn installed postal slots did not read back');
        }
        if(bookmark&&(raw.run('INSERT INTO main.'+DAWN_BOOKMARK_TABLE+' VALUES(1,?,?,?,?,0,?)',
          [id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,DAWN_BOOKMARK_EMPTY_BODY]).changes!==1||
          bookmarkBody(raw,id,0,0)?.body!==DAWN_BOOKMARK_EMPTY_BODY))
          throw Error('Private Dawn exact empty bookmark installation failed');
        room=buildRoom();
        if(raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
            [RoomStatus.CLOSED,id.roomId,id.ownerId,RoomStatus.OPEN]).changes!==1||!matches(installing,'active'))
          throw Error('Private Dawn native room must be closed outside selected application');
        h=installing;
        installed=scope('install','active',installing,r=>{
          const terrain=opt.terrain(r),resident=opt.incumbent(r);
          if(!terrain||!resident||!readDawnTwoWaterlinesRoot(r,'install',world,raw))throw Error('Private Dawn physical starting roots failed');
          const p=postal?postalBody(raw,id,0,0):null;
         if(postal&&(!p||p.body!==DAWN_POSTAL_EMPTY_BODY))throw Error('Private Dawn initial postal section unavailable');
          const b=bookmark&&p?bookmarkBody(raw,id,0,0,p):null;
          if(bookmark&&b?.body!==DAWN_BOOKMARK_EMPTY_BODY)throw Error('Private Dawn initial bookmark section unavailable');
          return Object.freeze({terrain,incumbent:resident,player:'unadmitted',journal:emptyJournal,
            ...(p?{postal:postalSection(p)}:{}),...(b?{bookmark:bookmarkSection(b)}:{})});
        },null);
        if(!swap(installing,live))throw Error('Private Dawn live stamp not positively written');
      });
      if(!selecting()||!matches(live,'idle'))throw Error('Private Dawn fresh commit unconfirmed');
      h=live;
      if(!finishMount(opt.mount))throw Error('Private Dawn physical incumbent postcommit mount unconfirmed');
      return true;
    }catch{held=true;return false;}finally{working=false;}
  }
  function resume(opt:ResumeOptions){
    if(!selecting()||choiceCopy.mode!=='reopen'||working||held||!nativePhase('idle')||room!==null||h!==null)return false;
    const saved=originatingColdProof(raw,physical);
    if(!saved)return false;
    const {h:before,cut}=saved;
    h=before;working=true;
    try {
      room=buildRoom();
      if(originatingColdProof(raw,physical)?.cut.image!==cut.image)
        throw Error('Private Dawn cold Room construction changed source');
      native.run('resume',()=>{
        coldAttempted=true;
        if(originatingColdProof(raw,physical)?.cut.image!==cut.image)
          throw Error('Private Dawn cold source changed inside root');
        const ok=scope('resume','active',before,r=>opt.terrain(r)&&opt.incumbent(r)&&opt.player(r)&&
          readDawnTwoWaterlinesRoot(r,'resume',world,raw)!==null,cut.sections,null,undefined,cut.frame);
        if(!ok||world.frame!==cut.frame||room?.state.meta.tick!==cut.tick||room.members.size!==1||world.playerCount!==1||
           readImage(raw,postal,bookmark)!==cut.image||!swap(before,live))throw Error('Private Dawn exact cold cut restore unconfirmed');
      });
      if(!selecting()||!matches(live,'idle')||readImage(raw,postal,bookmark)!==cut.image)
        throw Error('Private Dawn cold commit did not retain exact verified rows');
      installed=cut.sections;h=live;
      if(!finishMount(opt.mount))throw Error('Private Dawn cold incumbent postcommit mount unconfirmed');
      return true;
    }catch{held=true;return false;}finally{working=false;}
  }
  function admit(link:DawnTwoWaterlinesPhoneBinding,apply:(r:DawnTwoWaterlinesRoot)=>boolean){
    if(working||!current('idle')||!room||room.members.size!==0||world.playerCount!==0||world.frame!==0||
       !ownsDawnTwoWaterlinesPhoneBinding(link,file))return false;
    working=true;
    try{
      native.run('admit',()=>{
        const ok=scope('admit','active',live,apply,installed,null,()=>ownsDawnTwoWaterlinesPhoneBinding(link,file)&&link.current('active'));
        if(!ok||room?.members.size!==1||world.playerCount!==1)throw Error('Private Dawn selected fresh body did not admit exactly once');
      });
      if(!current('idle')||!link.current('idle')||!ownsDawnTwoWaterlinesPhoneBinding(link,file))throw Error('Private Dawn selected admission not confirmed');
      return true;
    }catch{held=true;return false;}finally{working=false;}
  }
  function runTurn(handle:object,attempt:DawnTwoWaterlinesAttempt,link:DawnTwoWaterlinesPhoneBinding,
      work:(stage:typeof stages[number],root:DawnTwoWaterlinesRoot)=>boolean){
    const activeRoom=room;
    if(working||held||retained!==null||!current('idle')||!activeRoom||!ownsDawnTwoWaterlinesPhoneBinding(link,file))return unconfirmed;
    const decoded=readDawnTwoWaterlinesAttempt(file,handle,attempt,'idle');
    const member=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(activeRoom,file,world);
    if(!decoded||!member?.current()||decoded.frame!==world.frame||link.epoch!==decoded.attemptEpoch)return unconfirmed;
    const command=decoded.command;
    if(isPostalOp(command.op)){
      if(!postal)return unconfirmed;
      const action=Object.freeze({body:member.body,bodyRef:member.bodyRef,turnRef:randomUUID(),
        attemptEpoch:decoded.attemptEpoch,requestRef:command.ref,action:command.op});
      const sameAttempt=(p:Phase)=>current(p)&&member.current()&&ownsDawnTwoWaterlinesPhoneBinding(link,file)&&
        link.current(p)&&readDawnTwoWaterlinesAttempt(file,handle,attempt,p)===decoded;
      return runPostalTurn(action,{ref:command.ref,attemptEpoch:decoded.attemptEpoch,action:command.op},sameAttempt,work);
    }
    if(isBookmarkOp(command.op)){
      if(!bookmark)return unconfirmed;
      const action=Object.freeze({body:member.body,bodyRef:member.bodyRef,turnRef:randomUUID(),
        attemptEpoch:decoded.attemptEpoch,requestRef:command.ref,action:command.op});
      const sameAttempt=(p:Phase)=>current(p)&&member.current()&&ownsDawnTwoWaterlinesPhoneBinding(link,file)&&
        link.current(p)&&readDawnTwoWaterlinesAttempt(file,handle,attempt,p)===decoded;
      return runBookmarkTurn(action,{ref:command.ref,attemptEpoch:decoded.attemptEpoch,action:command.op},sameAttempt,work);
    }
    const action=Object.freeze({body:member.body,bodyRef:member.bodyRef,turnRef:randomUUID(),attemptEpoch:decoded.attemptEpoch,
      requestRef:command.ref,action:command.op,...(command.op==='report-at-office'?{aWet:command.aWet,bWet:command.bWet}:{})});
    const attempted:DawnTwoWaterlineAction=command.op==='report-at-office'?
      {ref:command.ref,attemptEpoch:decoded.attemptEpoch,action:command.op,aWet:command.aWet,bWet:command.bWet}:
      {ref:command.ref,attemptEpoch:decoded.attemptEpoch,action:command.op};
    working=true;casObserved=false;
    let preparedBody:string|null=null,appendedBody:string|null=null;
    try{
      for(const stage of stages){
        const p=stage.endsWith('live')?'active':'idle';
        const apply=()=>{
          const exact=()=>current(p)&&member.current()&&ownsDawnTwoWaterlinesPhoneBinding(link,file)&&link.current(p)&&
            !!readDawnTwoWaterlinesAttempt(file,handle,attempt,p);
          const before=journalBody(raw,id),changes=raw.get('SELECT total_changes() AS n',[])?.n;
          if(!before||!hasDawnTwoWaterlineJournalFrameBound(before.decoded,world.frame,world.frame)||!whole(changes)||!exact()||
             bookmark&&bookmarkBody(raw,id,world.frame,world.frame)?.body!==DAWN_BOOKMARK_EMPTY_BODY)
            throw Error('Private Dawn native before-image missing');
          const previous=stage==='prepare-live'?null:stage==='confirm-append'?appendedBody:preparedBody;
          if(stage!=='prepare-live'&&before.body!==previous)throw Error('Private Dawn missing exact earlier durable stage');
          const actualCas:{body:string|null;repeat:boolean}={body:null,repeat:false};
          const guard:JournalCasGate|undefined=stage==='prepare-live'||stage==='append-live'?
            Object.freeze({stage,before:before.body,noteCommitted(body:string){actualCas.body=body;},
              noteRejectedRepeat(){actualCas.repeat=true;}}):undefined;
          const ok=scope('turn',p,live,r=>work(stage,r)&&readDawnTwoWaterlinesRoot(r,'turn',world,raw)!==null,
            null,action,exact,undefined,guard);
          const after=journalBody(raw,id),afterChanges=raw.get('SELECT total_changes() AS n',[])?.n;
          if(bookmark&&bookmarkBody(raw,id,world.frame,world.frame)?.body!==DAWN_BOOKMARK_EMPTY_BODY)
            throw Error('Private Dawn bookmark before-image changed during first curtain');
          if(!ok&&stage==='prepare-live'&&!casObserved&&before.decoded.pending===null&&
             after?.body===before.body&&afterChanges===changes&&exact())return false;
          if(!ok||!after||!hasDawnTwoWaterlineJournalFrameBound(after.decoded,world.frame,world.frame)||!exact()||actualCas.repeat)
            throw Error('Private Dawn durable selected journal stage not confirmed');
          if(p==='active'){
            if(actualCas.body===null||after.body!==actualCas.body||afterChanges!==changes+1)
              throw Error('Private Dawn active stage without exactly one selected CAS');
            if(stage==='prepare-live'){
              if(!after.decoded.pending||!dawnTwoWaterlineExactRequest(after.decoded.pending,attempted))
                throw Error('Private Dawn intent not exact');
              preparedBody=after.body;
            }else{
              const receipt=attempted.action==='read-a'?after.decoded.a:attempted.action==='read-b'?after.decoded.b:after.decoded.office;
              if(after.decoded.pending!==null||!receipt||!dawnTwoWaterlineExactRequest(receipt,attempted))
                throw Error('Private Dawn committed receipt not exact');
              appendedBody=after.body;
            }
          }else if(after.body!==before.body||afterChanges!==changes)
            throw Error('Private Dawn idle readback wrote state');
          return true;
        };
        const completed=p==='active'?native.run('turn',apply):apply();
        if(!completed){if(!current('idle')||casObserved)throw Error('Private Dawn journal refusal has uncertain readback');return notRun;}
      }
      return Object.freeze({status:'committed'} as const);
    }catch{if(nativePhase('idle')&&matches(live,'idle'))retained=Object.freeze(attempted);else held=true;return unconfirmed;}
    finally{working=false;casObserved=false;}
  }
  function runPostalTurn(actor:Actor,attempted:DawnPostalAction,exactAt:(p:Phase)=>boolean,
      work:(stage:typeof stages[number],root:DawnTwoWaterlinesRoot)=>boolean){
    const frame=world.frame;
    working=true;casObserved=false;
    let preparedBody:string|null=null,appendedBody:string|null=null;
    let pinned:NonNullable<ReturnType<typeof postalBody>>|null=null;
    const stable=(p:NonNullable<ReturnType<typeof postalBody>>)=>pinned===null||
      p.curtain===pinned.curtain&&p.stations.dispatch===pinned.stations.dispatch&&p.stations.relay===pinned.stations.relay;
    try{
      for(const stage of stages){
        const p=stage.endsWith('live')?'active':'idle';
        const apply=()=>{
          const exact=()=>world.frame===frame&&exactAt(p);
          const before=postalBody(raw,id,frame,frame),changes=raw.get('SELECT total_changes() AS n',[])?.n;
          if(!before||!stable(before)||!whole(changes)||!exact()||
             bookmark&&bookmarkBody(raw,id,frame,frame,before)?.body!==DAWN_BOOKMARK_EMPTY_BODY)
            throw Error('Private Dawn native postal before-image missing');
          pinned??=before;
          const earlier=stage==='confirm-append'?appendedBody:preparedBody;
          if(stage!=='prepare-live'&&before.body!==earlier)throw Error('Private Dawn preceding postal durability unknown');
          const actualCas:{body:string|null;repeat:boolean}={body:null,repeat:false};
          const guard:JournalCasGate|undefined=stage==='prepare-live'||stage==='append-live'?
            Object.freeze({stage,before:before.body,noteCommitted(body:string){actualCas.body=body;},
              noteRejectedRepeat(){actualCas.repeat=true;}}):undefined;
          const ok=scope('turn',p,live,r=>work(stage,r)&&readDawnTwoWaterlinesRoot(r,'turn',world,raw)!==null,
            null,actor,exact,undefined,guard);
          const after=postalBody(raw,id,frame,frame),afterChanges=raw.get('SELECT total_changes() AS n',[])?.n;
          if(bookmark&&(!after||bookmarkBody(raw,id,frame,frame,after)?.body!==DAWN_BOOKMARK_EMPTY_BODY))
            throw Error('Private Dawn bookmark before-image changed during postal turn');
          if(!ok&&stage==='prepare-live'&&!casObserved&&before.decoded.pending===null&&after&&after.body===before.body&&
             stable(after)&&afterChanges===changes&&exact())return false;
          if(!ok||!after||!stable(after)||!exact()||actualCas.repeat)throw Error('Private Dawn postal stage not confirmed');
          if(p==='active'){
            if(actualCas.body===null||after.body!==actualCas.body||afterChanges!==changes+1)
              throw Error('Private Dawn postal stage lacked its exact single CAS');
            if(stage==='prepare-live'){
              if(!after.decoded.pending||!dawnPostalExactRequest(after.decoded.pending,attempted))
                throw Error('Private Dawn postal intent is not exact');
              preparedBody=after.body;
            }else{
              const event=after.decoded.events.at(-1);
              if(after.decoded.pending!==null||!event||!dawnPostalExactRequest(event,attempted))
                throw Error('Private Dawn postal commit receipt is not exact');
              appendedBody=after.body;
            }
          }else if(after.body!==before.body||afterChanges!==changes)
            throw Error('Private Dawn idle postal readback wrote state');
          return true;
        };
        const ok=p==='active'?native.run('turn',apply):apply();
        if(!ok){if(!current('idle')||casObserved)throw Error('Private Dawn postal refusal has uncertain readback');return notRun;}
      }
      return Object.freeze({status:'committed'} as const);
    }catch{if(nativePhase('idle')&&matches(live,'idle'))retained=Object.freeze(attempted);else held=true;return unconfirmed;}
    finally{working=false;casObserved=false;}
  }
  function runBookmarkTurn(actor:Actor,attempted:DawnBookmarkAction,exactAt:(p:Phase)=>boolean,
      work:(stage:typeof stages[number],root:DawnTwoWaterlinesRoot)=>boolean){
    const frame=world.frame;
    working=true;casObserved=false;
    let preparedBody:string|null=null,appendedBody:string|null=null,pinned:PostalCut|null=null;
    const stable=(b:NonNullable<ReturnType<typeof bookmarkBody>>)=>pinned===null||samePostalCut(b.post,pinned);
    try{
      for(const stage of stages){
        const p=stage.endsWith('live')?'active':'idle';
        const apply=()=>{
          const exact=()=>world.frame===frame&&exactAt(p);
          const before=bookmarkBody(raw,id,frame,frame),changes=raw.get('SELECT total_changes() AS n',[])?.n;
          if(!before||!stable(before)||!whole(changes)||!exact())throw Error('Private Dawn native bookmark before-image missing');
          pinned??=before.post;
          const earlier=stage==='confirm-append'?appendedBody:preparedBody;
          if(stage!=='prepare-live'&&before.body!==earlier)throw Error('Private Dawn preceding bookmark durability unknown');
          const actualCas:{body:string|null;repeat:boolean}={body:null,repeat:false};
          const guard:JournalCasGate|undefined=stage==='prepare-live'||stage==='append-live'?
            Object.freeze({stage,before:before.body,noteCommitted(body:string){actualCas.body=body;},
              noteRejectedRepeat(){actualCas.repeat=true;}}):undefined;
          const ok=scope('turn',p,live,r=>work(stage,r)&&readDawnTwoWaterlinesRoot(r,'turn',world,raw)!==null,
            null,actor,exact,undefined,guard);
          const after=bookmarkBody(raw,id,frame,frame),afterChanges=raw.get('SELECT total_changes() AS n',[])?.n;
          if(!ok&&stage==='prepare-live'&&!casObserved&&before.decoded.pending===null&&after&&after.body===before.body&&
             stable(after)&&afterChanges===changes&&exact())return false;
          if(!ok||!after||!stable(after)||!exact()||actualCas.repeat)throw Error('Private Dawn bookmark stage not confirmed');
          if(p==='active'){
            if(actualCas.body===null||after.body!==actualCas.body||afterChanges!==changes+1)
              throw Error('Private Dawn bookmark stage lacked its exact single CAS');
            if(stage==='prepare-live'){
              if(!after.decoded.pending||!dawnBookmarkExactRequest(after.decoded.pending,attempted))
                throw Error('Private Dawn bookmark intent is not exact');
              preparedBody=after.body;
            }else{
              const event=attempted.action==='read-lamp'?after.decoded.lamp:after.decoded.bookmark;
              if(after.decoded.pending!==null||!event||!dawnBookmarkExactRequest(event,attempted))
                throw Error('Private Dawn bookmark commit receipt is not exact');
              appendedBody=after.body;
            }
          }else if(after.body!==before.body||afterChanges!==changes)
            throw Error('Private Dawn idle bookmark readback wrote state');
          return true;
        };
        const ok=p==='active'?native.run('turn',apply):apply();
        if(!ok){if(!current('idle')||casObserved)throw Error('Private Dawn bookmark refusal has uncertain readback');return notRun;}
      }
      return Object.freeze({status:'committed'} as const);
    }catch{if(nativePhase('idle')&&matches(live,'idle'))retained=Object.freeze(attempted);else held=true;return unconfirmed;}
    finally{working=false;casObserved=false;}
  }
  function readTurn<T>(link:DawnTwoWaterlinesPhoneBinding,exactLiveHandle:()=>boolean,apply:(root:DawnTwoWaterlinesRoot)=>T):T|null{
    const r=room;
    if(working||!current('idle')||!r||!ownsDawnTwoWaterlinesPhoneBinding(link,file)||!link.current('idle'))return null;
    const seat=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(r,file,world);
    if(!seat?.current()||!exactLiveHandle())return null;
    working=true;
    try{return scope('turn','idle',live,apply,null,null,()=>current('idle')&&seat.current()&&link.current('idle')&&exactLiveHandle());}
    catch{return null;}finally{working=false;}
  }
  function capture(opt:TerminalOptions){
    const r=room;
    if(working||retained!==null||!current('idle')||!r||!opt.drained()||!tickNo(world.frame)||r.state.meta.tick!==world.frame)return false;
    const member=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(r,file,world);
    if(!member?.current())return false;
    working=true;
    try{
      const terminal=native.run('capture',()=>{
        const frame=world.frame;
        const selected=scope('capture','active',live,root=>{
          const terrain=opt.terrain(root),player=opt.player(root),resident=opt.incumbent(root),j=journalBody(raw,id);
          if(!terrain||!player||!resident||!j||j.decoded.pending!==null||!hasDawnTwoWaterlineJournalFrameBound(j.decoded,frame,frame)||
             !readDawnTwoWaterlinesRoot(root,'capture',world,raw))throw Error('Private Dawn true cold sections unconfirmed');
          const p=postal?postalBody(raw,id,frame,frame):null;
          if(postal&&(!p||p.curtain!==j.body||p.decoded.pending!==null))throw Error('Private Dawn postal terminal proof missing');
          const b=bookmark&&p?bookmarkBody(raw,id,frame,frame,p):null;
          if(bookmark&&(!b||b.decoded.pending!==null))throw Error('Private Dawn bookmark terminal proof missing');
          return Object.freeze({terrain,player,incumbent:resident,journal:j.body,
            ...(p?{postal:postalSection(p)}:{}),...(b?{bookmark:bookmarkSection(b)}:{})});
        },installed,null,()=>member.current()&&opt.drained());
        const image=readImage(raw,postal,bookmark),capsule=image===null?null:exactCut({frame,tick:frame,image,sections:selected},format);
        if(image===null||capsule===null)throw Error('Private Dawn stable native terminal image unconfirmed');
        const next:Header=Object.freeze({state:'terminal',boot,frame,tick:frame,capsule,
          checksum:terminalChecksum(id,boot,frame,frame,capsule,physical)});
        if(!swap(live,next)||coldProof(raw,physical)?.cut.image!==image||!opt.drained())
          throw Error('Private Dawn active terminal stamp unconfirmed');
        return Object.freeze({next,image});
      });
      if(coldProof(raw,physical)?.cut.image!==terminal.image||!opt.drained())throw Error('Private Dawn terminal commit unconfirmed');
      h=terminal.next;terminalImage=terminal.image;return true;
    }catch{held=true;return false;}finally{working=false;}
  }
  return Object.freeze({file,db,raw,world,room:()=>room,install,resume,admit,runTurn,readTurn,capture,terminalConfirmed,retainedTurn:()=>retained,
    closeTerminal(){if(operator!==null||!terminalConfirmed())return false;try{native.close();closed=true;return true;}catch{held=true;return false;}},
    closeOperatorTerminal():DawnBookmarkOperatorTerminalReceipt|null{
      if(operator===null||!completedDawnBookmarkOperatorConstruction(operator)||!bookmark||!terminalConfirmed())return null;
      const proof=coldProof(raw,physical);
      if(!proof||proof.cut.image!==terminalImage||!h||!same(h,proof.h)||!nativePhase('idle'))return null;
      const receipt=parseDawnBookmarkOperatorTerminalReceipt({format:id.format,edition:id.edition,
        worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,installation:id.installation,physicalDigest:receiptPhysical(physical),
        terminalChecksum:proof.h.checksum,frame:proof.h.frame,tick:proof.h.tick});
      if(!receipt)return null;
      try{native.close();closed=true;return receipt;}catch{held=true;return null;}
    },
    holdOperatorSelection(){if(operator!==null)held=true;},
    releaseUntouchedCold(){if(operator!==null||choiceCopy.mode!=='reopen'||working||closed||coldAttempted||
         !nativePhase('idle')||!coldProof(raw,physical))return false;
      try{native.close();closed=true;return true;}catch{held=true;return false;}},
  });
}

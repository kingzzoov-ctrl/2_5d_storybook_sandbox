/** Held source for the dedicated selected Dawn native file coordinator.
 * Builds only the exact opted-in owner's isolated format through the actual
 * SQLite adapter. Does not register a room, start a transport or provision
 * an account. Callers are the lexical first-party native application. */
import { createHash,randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readOriginalDawnTwoWaterlinesOwner,type OriginalDawnTwoWaterlinesOwner } from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import { openOriginalDawnTwoWaterlinesNativeRoot,
  R2_ORIGINAL_DAWN_TWO_WATERLINES_PRIVATE_FILE_MARKER as waterMarker,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,
  R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER,R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER,R2_ORIGINAL_DAWN_WEST_FILE_MARKER,
  R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER,DAWN_POSTAL_STATION_TABLE,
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
import type { OriginalDawnWestRoundtripOwner } from '../auth/r2_original_dawn_west_roundtrip_owner.ts';
import { isOriginalDawnTwoWaterlinesWestOriginOwner,isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner } from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import { DAWN_WEST_ROUNDTRIP_FORMAT,DAWN_WEST_ROUNDTRIP_TABLE,DAWN_WEST_ROUNDTRIP_DDL,DAWN_WEST_ROUNDTRIP_EMPTY_BODY,
  parseDawnWestRoundtripJournal,readDawnWestRoundtripPrior,hasDawnWestRoundtripPrerequisites,
  appendDawnWestRoundtripJournal,lookupDawnWestRoundtripRequest,parseDawnWestRoundtripAction,dawnWestRoundtripExactRequest,
  type DawnWestRoundtripAction,type DawnWestRoundtripReceipt }
  from './r2_dawn_west_roundtrip_journal.ts';
import { DAWN_WEST_CREEK_MAP,DAWN_WEST_CREEK_SEED,encodeDawnWestCut,parseDawnWestCut,
  parseDawnWestRoundtripTerminalReceipt,type DawnWestRoundtripTerminalReceipt }
  from './r2_original_dawn_west_roundtrip_private_file.ts';
import { DAWN_CREEK_ORCHARD_FORMAT,readOriginalDawnCreekOrchardOwner }
  from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import { DAWN_CREEK_ORCHARD_CROSSING_TABLE,DAWN_CREEK_ORCHARD_CROSSING_DDL,
  DAWN_CREEK_ORCHARD_CROSSING_EMPTY_BODY,parseDawnCreekOrchardCrossingJournal,
  type DawnCreekOrchardRegion }
  from './r2_dawn_creek_orchard_crossing_journal.ts';
import { CREEK_ORCHARD_CHAPTER_TABLE,CREEK_ORCHARD_CHAPTER_DDL,CREEK_ORCHARD_CHAPTER_EMPTY_BODY }
  from './r2_dawn_creek_orchard_chapter_ledger.ts';
import { dawnCreekOrchardRegions,attachDawnCreekOrchardFile,
  parseDawnCreekOrchardCut,encodeDawnCreekOrchardCut,parseDawnCreekOrchardTerminalReceipt,
  readDawnCreekOrchardRouteRow,readDawnCreekOrchardHistory,
  type DawnCreekOrchardFileAccess,type DawnCreekOrchardRoot,type DawnCreekOrchardPorts,
  type DawnCreekOrchardScope,type DawnCreekOrchardTerminalReceipt,type DawnCreekOrchardTurnOperation,type DawnCreekOrchardHistory }
  from './r2_original_dawn_creek_orchard_private_file.ts';
import type { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { DT,TICK_HZ,type DynamicBody } from '../../../shared/types/physics.ts';
import { LIVING_WORLD_DDL } from './livingworld_schema.ts';
import { DAWN_TOWN_TWO_WATERLINES,DAWN_TOWN_TWO_WATERLINES_VERSION,buildDawnTownTwoWaterlinesScene } from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import type { DawnTwoWaterlinesAttempt,DawnTwoWaterlinesPhoneBinding } from '../net/r2_original_dawn_two_waterlines_private_service.ts';
import type { DawnTwoWaterlinesNativeSelection,DawnWestRoundtripSelectionScope,DawnCreekOrchardSelectionScope } from '../net/r2_original_dawn_two_waterlines_native_application.ts';
import { currentDawnBookmarkOperatorConstruction,completedDawnBookmarkOperatorConstruction,
  readDawnBookmarkOperatorPreviousTerminal,parseDawnBookmarkOperatorTerminalReceipt,
  type DawnBookmarkOperatorConstruction,type DawnBookmarkOperatorTerminalReceipt }
  from '../net/r2_dawn_bookmark_operator_selection.ts';

const uuid=(x:unknown):x is string=>typeof x==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)&&x.length===36;
export const DAWN_TWO_WATERLINES_POSTAL_FORMAT='two-waterlines-postal-v1' as const;
export const DAWN_TWO_WATERLINES_BOOKMARK_FORMAT='two-waterlines-postal-bookmark-v1' as const;
export const DAWN_TWO_WATERLINES_WEST_FORMAT=DAWN_WEST_ROUNDTRIP_FORMAT;
export type DawnTwoWaterlinesExtendedFormat=typeof DAWN_TWO_WATERLINES_POSTAL_FORMAT|typeof DAWN_TWO_WATERLINES_BOOKMARK_FORMAT|
  typeof DAWN_TWO_WATERLINES_WEST_FORMAT|typeof DAWN_CREEK_ORCHARD_FORMAT;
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
  west?:Readonly<{creekRoomId:string;current():boolean}>;
  creekOrchard?:Readonly<{creekRoomId:string;orchardRoomId:string;current():boolean;markTouched():boolean}>;
  readSelectedTerminal(raw:SqlConnection,physical:Readonly<{device:string;inode:string}>):boolean;
}>;
const driverSelections=new WeakMap<DawnTwoWaterlinesDriverSelection,DawnTwoWaterlinesDriverOpenInput>();
/** Driver-only verifier: nothing here can mint a membership or replace
 * the exact physical selection/owned terminal reader captured by File. */
export function consumeDawnTwoWaterlinesDriverSelection(selection:DawnTwoWaterlinesDriverSelection,input:DawnTwoWaterlinesDriverOpenInput):boolean {
  if(driverSelections.get(selection)!==input||!readOriginalDawnTwoWaterlinesOwner(input.owner))return false;
  driverSelections.delete(selection);
  return (input.operator===undefined||currentDawnBookmarkOperatorConstruction(input.operator))&&
    (input.west===undefined||input.west.current())&&(input.creekOrchard===undefined||input.creekOrchard.current());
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
  westCreekRoomId?:string;
  creekOrchard?:Readonly<{creekRoomId:string;orchardRoomId:string}>;
}>;
type Choice=Readonly<{path:string;format?:DawnTwoWaterlinesExtendedFormat}&
  ({mode:'create';displayName:string}|{mode:'reopen';installation:string})>;
const waterSections=['terrain','player','journal','incumbent'] as const;
const postalSections=[...waterSections,'postal'] as const;
const bookmarkSections=[...postalSections,'bookmark'] as const;
type WaterSection=typeof waterSections[number];
const westSections=[...bookmarkSections,'west'] as const;
const coSections=[...bookmarkSections,'creekOrchard'] as const;
type Section=typeof westSections[number]|'creekOrchard';
export type DawnTwoWaterlinesSections=Readonly<Record<WaterSection,string> & {postal?:string;bookmark?:string;west?:string;creekOrchard?:string}>;
const sectionNames=(format:DawnTwoWaterlinesFileFormat)=>format===DAWN_CREEK_ORCHARD_FORMAT?coSections:
  format===DAWN_TWO_WATERLINES_WEST_FORMAT?westSections:
  format===DAWN_TWO_WATERLINES_BOOKMARK_FORMAT?bookmarkSections:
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
  westActiveVisit?:0|1|2;
  creekOrchardActive?:Readonly<{visit:0|1|2|3|4;region:DawnCreekOrchardRegion}>;
  pinCurrentOwnerMember():Readonly<{body:DynamicBody;bodyRef:string;current():boolean}>|null;
  casJournal(expect:string,next:string):boolean;
  readPostalStations():DawnPostalStations|null;
  casPostal(expect:string,next:string):boolean;
  casBookmark(expect:string,next:string):boolean;
}>;
type WestVisit=0|1|2;
const westRootBrand:unique symbol=Symbol('selected real Dawn WEST paired root');
export type DawnWestRoundtripRoot=Readonly<{[westRootBrand]:true}>;
export type DawnWestRoundtripRoomOperation='install'|'resume'|'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle';
export type DawnWestRoundtripRoomRootView=Readonly<{
  file:DawnTwoWaterlinesFile;raw:SqlConnection;db:SqliteDb;ownerId:string;visit:WestVisit;writerGeneration:WestVisit;
  room:RoomRuntime;world:WorldSim;dawnRoom:RoomRuntime;creekRoom:RoomRuntime;dawnWorld:WorldSim;creekWorld:WorldSim;
  frame:number;tick:number;nowMs:number;terrainEpochRef:string;dawnTerrainEpochRef:string;creekTerrainEpochRef:string;
  worldSaveId:string;saveEpoch:string;installation:string;operation:DawnWestRoundtripRoomOperation;phase:Phase;
  journal:NonNullable<ReturnType<typeof parseDawnWestRoundtripJournal>>;
  prior:ReturnType<typeof readDawnWestRoundtripPrior>;
  current():boolean;
  mayCheckpointPlayer():boolean;
}>;
type WestSettlement=(source:DawnWestRoundtripRoot,target:DawnWestRoundtripRoot,outcome:'committed'|'rolled-back')=>boolean;
type WestCrossWork=(source:DawnWestRoundtripRoot,target:DawnWestRoundtripRoot,
  append:(receipt:DawnWestRoundtripReceipt)=>boolean,registerSettlement:(settlement:WestSettlement)=>boolean,
  beginStage:()=>boolean)=>boolean;
export type DawnWestRoundtripFileAccess=Readonly<{
  owner:OriginalDawnWestRoundtripOwner;
  read():Readonly<{visit:WestVisit;writerGeneration:WestVisit;room:RoomRuntime;world:WorldSim;
    journal:NonNullable<ReturnType<typeof parseDawnWestRoundtripJournal>>;
    prior:ReturnType<typeof readDawnWestRoundtripPrior>}>|null;
  roomForVisit(visit:WestVisit):RoomRuntime|null;
  worldForVisit(visit:WestVisit):WorldSim|null;
  runCross(action:DawnWestRoundtripAction,confirmedCurrent:()=>boolean,work:WestCrossWork):'committed'|'not-run'|'unknown';
  readTurn<T>(operation:'move'|'pin',confirmedCurrent:()=>boolean,work:(root:DawnWestRoundtripRoot)=>T):T|null;
  lookupRequest(action:DawnWestRoundtripAction,confirmedCurrent:()=>boolean):DawnWestRoundtripReceipt|null;
  closeOperatorTerminal():DawnWestRoundtripTerminalReceipt|null;
}>;
const westFiles=new WeakMap<DawnTwoWaterlinesFile,DawnWestRoundtripFileAccess>();
const westRoots=new WeakMap<DawnWestRoundtripRoot,DawnWestRoundtripRoomRootView>();
const westAdjacentReads=new WeakMap<DawnWestRoundtripRoot,DawnWestRoundtripRoomRootView>();
export function readOriginalDawnWestRoundtripFile(file:DawnTwoWaterlinesFile){
  return westFiles.get(file)??null;
}
export function readDawnWestRoundtripRoot(root:object,raw:SqlConnection,phase?:Phase):DawnWestRoundtripRoomRootView|null{
  const actual=westRoots.get(root as DawnWestRoundtripRoot);
  return actual?.raw===raw&&(phase===undefined||actual.phase===phase)&&actual.current()?actual:null;
}
export function readDawnWestRoundtripRoomRoot(root:object,operation:DawnWestRoundtripRoomOperation,room:RoomRuntime,
    world:object,raw:SqlConnection,phase:Phase):DawnWestRoundtripRoomRootView|null{
  const actual=readDawnWestRoundtripRoot(root,raw,phase);
  if(!actual)return null;
  if(actual.room===room&&actual.world===world&&(actual.operation===operation||operation==='pin'&&actual.operation!=='install'))
    return actual;
  if(operation!=='pin')return null;
  // For the physical boundary only: the single selected native root also
  // pins its actual adjacent Room and World. This companion read never
  // matches any move/transaction, staging, checkpoint or removal operation.
  const other=westAdjacentReads.get(root as DawnWestRoundtripRoot);
  return other?.room===room&&other.world===world&&other.current()?other:null;
}
const coConstructionBrand:unique symbol=Symbol('actual @5 file composition ticket');
export type DawnCreekOrchardFileConstruction=Readonly<{[coConstructionBrand]:true}>;
const coConstructions=new WeakMap<DawnCreekOrchardFileConstruction,DawnCreekOrchardPorts>();
export function consumeDawnCreekOrchardFileConstruction(ticket:DawnCreekOrchardFileConstruction,ports:DawnCreekOrchardPorts):boolean{
  if(coConstructions.get(ticket)!==ports)return false;
  coConstructions.delete(ticket);return true;
}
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
const maximum=Object.freeze({terrain:65536,player:262144,journal:32768,incumbent:32768,postal:512,bookmark:512,west:384*1024,creekOrchard:700*1024});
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
function readImage(raw:SqlConnection,postal:boolean,bookmark:boolean,west=false,co=false):string|null {
  try {
    const tables=co?[...captureTables,DAWN_POSTAL_STATION_TABLE,DAWN_POSTAL_TABLE,DAWN_BOOKMARK_TABLE,
      DAWN_CREEK_ORCHARD_CROSSING_TABLE,CREEK_ORCHARD_CHAPTER_TABLE]:
      west?[...captureTables,DAWN_POSTAL_STATION_TABLE,DAWN_POSTAL_TABLE,DAWN_BOOKMARK_TABLE,DAWN_WEST_ROUNDTRIP_TABLE]:bookmark?[...captureTables,DAWN_POSTAL_STATION_TABLE,DAWN_POSTAL_TABLE,DAWN_BOOKMARK_TABLE]:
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
        if(co&&n===CREEK_ORCHARD_CHAPTER_TABLE&&key==='body'){
          if(typeof v!=='string'||Buffer.from(v,'utf8').toString('utf8')!==v)throw Error('Private @5 noncanonical Chapter bytes');
          return [key,'creek-chapter-sha256',Buffer.byteLength(v,'utf8'),sha(v)];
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
  incumbent(root:DawnTwoWaterlinesRoot):boolean;mount(root:DawnTwoWaterlinesRoot):boolean;
  westPlayer?(root:DawnWestRoundtripRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection,section:string):boolean;
  coPlayer?(root:DawnCreekOrchardRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection,section:string):boolean}>;
type TerminalOptions=Readonly<{
  terrain(root:DawnTwoWaterlinesRoot):string|null;player(root:DawnTwoWaterlinesRoot):string|null;
  incumbent(root:DawnTwoWaterlinesRoot):string|null;drained():boolean;
  westPlayer?(root:DawnWestRoundtripRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection):string|null;
  coPlayer?(root:DawnCreekOrchardRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection):string|null;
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
  const source=readOriginalDawnTwoWaterlinesOwner(owner);
  if(!source)throw Error('Private Dawn one-use application constructor required');
  const {consumeDawnTwoWaterlinesNativeSelection}=await import('../net/r2_original_dawn_two_waterlines_native_application.ts');
  const appSelection=consumeDawnTwoWaterlinesNativeSelection(selection,owner,choice);
  if(readOriginalDawnTwoWaterlinesOwner(owner)!==source||!appSelection)
    throw Error('Private Dawn one-use application constructor required');
  const operator=appSelection.operator;
  const west:DawnWestRoundtripSelectionScope|null=appSelection.west??null;
  const co:DawnCreekOrchardSelectionScope|null=appSelection.creekOrchard??null;
  const choiceCopy=Object.freeze({...choice});
  const westSelected=choiceCopy.format===DAWN_TWO_WATERLINES_WEST_FORMAT,coSelected=choiceCopy.format===DAWN_CREEK_ORCHARD_FORMAT;
  const coOwner=co?readOriginalDawnCreekOrchardOwner(co.owner):null;
  if(west&&!west.current())throw Error('Private Dawn WEST original accepted control changed before pair resolution');
  const westAuthority=west?await import('../auth/r2_original_dawn_west_roundtrip_owner.ts'):null;
  const westOwner=west&&westAuthority?.readOriginalDawnWestRoundtripOwner(west.owner);
  const selecting=()=> (operator===null||currentDawnBookmarkOperatorConstruction(operator))&&
    (!west||!!westOwner&&west.current()&&westAuthority?.readOriginalDawnWestRoundtripOwner(west.owner)===westOwner)&&
    (!co||!!coOwner&&co.current()&&readOriginalDawnCreekOrchardOwner(co.owner)===coOwner);
  if(westSelected!==!!west||westSelected&&(!west||!westOwner||operator!==null||
     !isOriginalDawnTwoWaterlinesWestOriginOwner(owner,west.owner)||westOwner.dawnRoomId!==source.roomId||
     westOwner.scope!==source.scope||westOwner.bindingDigest!==source.bindingDigest||westOwner.ownerId!==source.ownerId||
     westOwner.worldSaveId!==source.worldSaveId||westOwner.saveEpoch!==source.saveEpoch)||
     !westSelected&&isOriginalDawnTwoWaterlinesWestOriginOwner(owner))
    throw Error('Private Dawn WEST requires selected exact paired owner; old formats cannot consume it');
  if(coSelected!==!!co||coSelected&&(!co||!coOwner||operator!==null||west!==null||
     !isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(owner,co.owner)||coOwner.dawnRoomId!==source.roomId||
     coOwner.scope!==source.scope||coOwner.bindingDigest!==source.bindingDigest||coOwner.ownerId!==source.ownerId||
     coOwner.worldSaveId!==source.worldSaveId||coOwner.saveEpoch!==source.saveEpoch)||
     !coSelected&&isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(owner))
    throw Error('Private Dawn @5 requires selected exact three-room owner');
  const coPrevious=co?parseDawnCreekOrchardTerminalReceipt(co.previousTerminal):null;
  if(co&&(!selecting()||(choiceCopy.mode==='reopen'?(!coPrevious||coPrevious.installation!==choiceCopy.installation||
     coPrevious.dawnRoomId!==coOwner?.dawnRoomId||coPrevious.creekRoomId!==coOwner?.creekRoomId||
     coPrevious.orchardRoomId!==coOwner?.orchardRoomId||coPrevious.worldSaveId!==source.worldSaveId||
     coPrevious.saveEpoch!==source.saveEpoch):co.previousTerminal!==null)))
    throw Error('Private @5 cold selection requires its exact prior terminal');
  const coRooms=coOwner?Object.freeze({creekRoomId:coOwner.creekRoomId,orchardRoomId:coOwner.orchardRoomId}):null;
  const westPrevious=west?parseDawnWestRoundtripTerminalReceipt(west.previousTerminal):null;
  if(west&&(!selecting()||(choiceCopy.mode==='reopen'?(!westPrevious||westPrevious.installation!==choiceCopy.installation||
    westPrevious.dawnRoomId!==westOwner?.dawnRoomId||westPrevious.creekRoomId!==westOwner?.creekRoomId||
    westPrevious.worldSaveId!==source.worldSaveId||westPrevious.saveEpoch!==source.saveEpoch):west.previousTerminal!==null)))
    throw Error('Private Dawn WEST cold selection requires its exact prior receipt');
  const westRoomId=westOwner?.creekRoomId;
  const previous=operator===null?null:readDawnBookmarkOperatorPreviousTerminal(operator);
  if(!selecting()||operator!==null&&(choiceCopy.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT||
     (choiceCopy.mode==='reopen'?previous===null||previous.installation!==choiceCopy.installation:previous!==null)))
    throw Error('Private Dawn operator exact selected file and preceding terminal required');
  const clock=Object.freeze({nowMs:()=>Date.now()});
  if(source.edition!==DAWN_TOWN_TWO_WATERLINES_VERSION||
     (choiceCopy.format!==undefined&&choiceCopy.format!==DAWN_TWO_WATERLINES_POSTAL_FORMAT&&
      choiceCopy.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT&&choiceCopy.format!==DAWN_TWO_WATERLINES_WEST_FORMAT&&
      choiceCopy.format!==DAWN_CREEK_ORCHARD_FORMAT)||
     (choiceCopy.mode==='create'?typeof choiceCopy.displayName!=='string'||choiceCopy.displayName.length<1||
      choiceCopy.displayName.length>120||choiceCopy.displayName.trim()!==choiceCopy.displayName||
      /[\u0000-\u001f\u007f]/u.test(choiceCopy.displayName)||
      Buffer.from(choiceCopy.displayName,'utf8').toString('utf8')!==choiceCopy.displayName:
      choiceCopy.mode!=='reopen'||!uuid(choiceCopy.installation)))throw Error('Private Dawn explicit owner file choice refused');
  const [{RoomRuntime},{WorldSim},{ownsDawnTwoWaterlinesPhoneBinding,readDawnTwoWaterlinesAttempt},westTerrain,westActor,coTerrain,coActor,coWork]=await Promise.all([
    import('../net/room.ts'),import('../sim/world_sim.ts'),import('../net/r2_original_dawn_two_waterlines_private_service.ts'),
    westSelected?import('../sim/r2_dawn_west_roundtrip_native.ts'):Promise.resolve(null),
    westSelected?import('../net/r2_dawn_west_roundtrip_actor.ts'):Promise.resolve(null),
    coSelected?import('../sim/r2_dawn_creek_orchard_native.ts'):Promise.resolve(null),
    coSelected?import('../net/r2_dawn_creek_orchard_actor.ts'):Promise.resolve(null),
    coSelected?import('../sim/r2_dawn_creek_orchard_work.ts'):Promise.resolve(null),
  ]);
  if(readOriginalDawnTwoWaterlinesOwner(owner)!==source||!selecting())
    throw Error('Private Dawn current custody changed before native selection');
  const pinNativeOwner=RoomRuntime.prototype.pinDawnTwoWaterlinesActor;
  const installation=choiceCopy.mode==='create'?randomUUID():choiceCopy.installation;
  const selectedOwner=source;
  const format=choiceCopy.format??'two-waterlines-v1',bookmark=westSelected||coSelected||format===DAWN_TWO_WATERLINES_BOOKMARK_FORMAT,
    postal=bookmark||format===DAWN_TWO_WATERLINES_POSTAL_FORMAT;
  const marker=westSelected?R2_ORIGINAL_DAWN_WEST_FILE_MARKER:coSelected?R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER:bookmark?R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER:postal?R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER:waterMarker;
  const ownerDDL=ownerTableDDL(marker),ownerTable='main.'+marker;
  const getId=(physical:Readonly<{device:string;inode:string}>):Identity=>{
    const fileScope=sha(JSON.stringify([selectedOwner.scope,selectedOwner.bindingDigest,physical.device,physical.inode,installation,
      ...(postal?[format]:[]),...(westRoomId?[westRoomId,DAWN_WEST_CREEK_MAP]:[]),
      ...(coRooms?[coRooms.creekRoomId,coRooms.orchardRoomId,'creek-bay-graybox@2','orchard-valley-first-mill@1']:[])]));
    return Object.freeze({edition:selectedOwner.edition,mapVersion:selectedOwner.mapVersion,ownerId:selectedOwner.ownerId,roomId:selectedOwner.roomId,
      worldSaveId:selectedOwner.worldSaveId,saveEpoch:selectedOwner.saveEpoch,bindingDigest:selectedOwner.bindingDigest,visit:0,installation,
      format,fileScope,terrainEpochRef:sha(JSON.stringify([selectedOwner.edition,fileScope,installation,'native-v5'])),
      ...(westRoomId?{westCreekRoomId:westRoomId}:{}),...(coRooms?{creekOrchard:coRooms}:{})});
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
  if(westSelected)addExactTable(catalog,DAWN_WEST_ROUNDTRIP_TABLE,DAWN_WEST_ROUNDTRIP_DDL);
  if(coSelected){
    addExactTable(catalog,DAWN_CREEK_ORCHARD_CROSSING_TABLE,DAWN_CREEK_ORCHARD_CROSSING_DDL);
    addExactTable(catalog,CREEK_ORCHARD_CHAPTER_TABLE,CREEK_ORCHARD_CHAPTER_DDL);
  }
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
    if(!bookmark||(id.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT&&id.format!==DAWN_TWO_WATERLINES_WEST_FORMAT)||!post)return null;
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
  const creekEpoch=(id:Identity)=>sha(JSON.stringify([DAWN_WEST_CREEK_MAP,id.fileScope,id.installation,westRoomId,'native-v5']));
  function westRow(raw:SqlConnection,id:Identity) {
    if(!westSelected||!westRoomId||id.westCreekRoomId!==westRoomId)return null;
    const all=raw.all('SELECT * FROM main.'+DAWN_WEST_ROUNDTRIP_TABLE+' LIMIT 2',[]),r=all[0];
    if(all.length!==1||!r||r.slot!==1||r.world_save!==id.worldSaveId||r.save_epoch!==id.saveEpoch||
       r.owner_id!==id.ownerId||r.installation!==id.installation||r.dawn_room!==id.roomId||
       r.creek_room!==westRoomId||typeof r.body!=='string')return null;
    const decoded=parseDawnWestRoundtripJournal(r.body);
    return decoded?Object.freeze({body:r.body,decoded}):null;
  }
  function westHistory(raw:SqlConnection,id:Identity,dawnFrame:number,creekFrame:number,
      route=westRow(raw,id),b=bookmarkBody(raw,id,dawnFrame,dawnFrame)){
    if(!route||!b||!westRoomId)return null;
    const priorScope=Object.freeze({frame:dawnFrame,tick:dawnFrame,terrainEpochRef:id.terrainEpochRef,
      dispatchStationRef:b.post.stations.dispatch,relayStationRef:b.post.stations.relay,
      dawnRoomId:id.roomId,creekRoomId:westRoomId,creekTerrainEpochRef:creekEpoch(id),creekFrame,creekTick:creekFrame});
    if(!hasDawnWestRoundtripPrerequisites(route.decoded,b.post.curtain,b.post.body,b.body,priorScope))return null;
    return Object.freeze({route,b,priorScope,
      prior:readDawnWestRoundtripPrior(b.post.curtain,b.post.body,b.body,priorScope)});
  }
  const coScope=(id:Identity):DawnCreekOrchardScope|null=>id.creekOrchard?Object.freeze({
    worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,ownerId:id.ownerId,installation:id.installation,
    dawnRoomId:id.roomId,...id.creekOrchard}):null;
  const coEpoch=(id:Identity,region:DawnCreekOrchardRegion)=>region==='dawn'?id.terrainEpochRef:
    sha(JSON.stringify([id.format,id.fileScope,id.installation,region,
      region==='creek'?id.creekOrchard?.creekRoomId:id.creekOrchard?.orchardRoomId,'native-v5']));
  const coRoute=(raw:SqlConnection,id:Identity)=>{
    const src=coScope(id),body=src?readDawnCreekOrchardRouteRow(raw,src):null;
    const journal=body!==null?parseDawnCreekOrchardCrossingJournal(body):null;
    return body!==null&&journal?Object.freeze({body,journal}):null;
  };
  function coHistory(raw:SqlConnection,id:Identity,frames:Readonly<Record<DawnCreekOrchardRegion,number>>,
      phase:Phase){
    const src=coScope(id),b=bookmarkBody(raw,id,frames.dawn,frames.dawn);
    if(!src||!b||!tickNo(frames.creek)||!tickNo(frames.orchard))return null;
    const prior=readDawnWestRoundtripPrior(b.post.curtain,b.post.body,b.body,Object.freeze({
      frame:frames.dawn,tick:frames.dawn,terrainEpochRef:id.terrainEpochRef,
      dispatchStationRef:b.post.stations.dispatch,relayStationRef:b.post.stations.relay}));
    const roomMeta=(region:DawnCreekOrchardRegion,roomId:string)=>Object.freeze({
      roomId,terrainEpochRef:coEpoch(id,region),frame:frames[region],tick:frames[region]});
    const actualPhase=(inside:boolean)=>sameOwner()&&readOriginalNodeSqliteNativeTransactionActive(raw)===inside;
    const h=readDawnCreekOrchardHistory(raw,src,Object.freeze({dawn:roomMeta('dawn',id.roomId),
      creek:roomMeta('creek',src.creekRoomId),orchard:roomMeta('orchard',src.orchardRoomId)}),prior,actualPhase,phase==='active');
    if(!h)return null;
    if(h.journal.receipts.length>0){
      if(!prior||b.decoded.bookmark===null||h.journal.receipts[0]!.from.frame<=b.decoded.bookmark.frame)return null;
      const curtain=parseDawnTwoWaterlineJournal(b.post.curtain);
      if(!curtain?.a||!curtain.b||!curtain.office||!b.decoded.lamp)return null;
      const oldRefs=new Set<string>([b.post.stations.dispatch,b.post.stations.relay,prior.letterRef]);
      for(const e of [curtain.a,curtain.b,curtain.office,b.decoded.lamp,b.decoded.bookmark]){
        oldRefs.add(e.ref);oldRefs.add(e.turnRef);
      }
      for(const e of b.post.decoded.events){oldRefs.add(e.ref);oldRefs.add(e.turnRef);oldRefs.add(e.stationRef);}
      if(h.journal.receipts.some(x=>oldRefs.has(x.ref)||oldRefs.has(x.transferRef))||
         h.chapterImage.receipts.some(x=>oldRefs.has(x.command.ref)))return null;
      const routeRefs=new Set(h.journal.receipts.flatMap(x=>[x.ref,x.transferRef]));
      if(h.chapterImage.receipts.some(x=>routeRefs.has(x.command.ref)))return null;
    }
    return h;
  }
  function exactRows(raw:SqlConnection,id:Identity,frame:number|null,preIncumbent=false) {
    if(!catalogExact(raw,catalog)&&(!preIncumbent||!catalogExact(raw,preIncumbentCatalog)))return false;
    if(postal&&!postalStations(raw,id))return false;
    const count=coSelected?3:westSelected?2:1;
    const owners=raw.all('SELECT id FROM main.users LIMIT 2',[]),roles=raw.all('SELECT room_id,user_id,role FROM main.room_players LIMIT ?',[count+1]),
      rooms=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick,access_mode FROM main.rooms LIMIT ?',[count+1]),
      versions=raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version LIMIT 5',[]),
      r=rooms.find(v=>v.id===id.roomId),creek=westSelected?rooms.find(v=>v.id===westRoomId):undefined,
      route=westSelected?westRow(raw,id):null,coRouteState=coSelected?coRoute(raw,id):null;
    const validRoom=(x:Row|undefined,expectedSeed:number)=>x?.owner_id===id.ownerId&&x.status===RoomStatus.CLOSED&&
      x.world_seed===expectedSeed&&x.max_players===1&&x.access_mode===AccessMode.PUBLIC&&tickNo(x.world_tick);
    const coCreek=coRooms&&rooms.find(x=>x.id===coRooms.creekRoomId),coOrchard=coRooms&&rooms.find(x=>x.id===coRooms.orchardRoomId);
    const activeRegion=coRouteState?.journal.active.region;
    const activeRoomId=activeRegion==='creek'?coRooms?.creekRoomId:activeRegion==='orchard'?coRooms?.orchardRoomId:
      route?.decoded.active.visit===1?westRoomId:id.roomId;
    const roleIds=new Set(roles.map(x=>x.room_id));
    return owners.length===1&&owners[0]?.id===id.ownerId&&rooms.length===count&&validRoom(r,seed)&&
      (!westSelected||route!==null&&validRoom(creek,DAWN_WEST_CREEK_SEED))&&
      (!coSelected||coRouteState!==null&&!!coCreek&&!!coOrchard&&validRoom(coCreek,DAWN_WEST_CREEK_SEED)&&validRoom(coOrchard,743))&&
      roles.length<=count&&roleIds.size===roles.length&&
      (frame===null||roleIds.has(activeRoomId)&&r?.world_tick===frame)&&
      roles.every(u=>(u.room_id===id.roomId||westSelected&&u.room_id===westRoomId||coSelected&&
        (u.room_id===coRooms?.creekRoomId||u.room_id===coRooms?.orchardRoomId))&&u.user_id===id.ownerId&&u.role===RoomRole.OWNER)&&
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
      const westCut=westSelected&&cut?parseDawnWestCut(cut.sections.west):null;
      const route=westCut?westHistory(raw,id,cut!.frame,westCut.creekFrame):null;
      const coCut=coSelected&&cut?parseDawnCreekOrchardCut(cut.sections.creekOrchard):null;
      const coPhase=readOriginalNodeSqliteNativeTransactionActive(raw)===true?'active':'idle';
      const coState=coCut&&cut?coHistory(raw,id,{dawn:cut.frame,creek:coCut.creekFrame,orchard:coCut.orchardFrame},coPhase):null;
      const coRegion=coState?.journal.active.region;
      const profileRoom=coRegion==='creek'?coRooms?.creekRoomId:coRegion==='orchard'?coRooms?.orchardRoomId:
        route?.route.decoded.active.visit===1?westRoomId:id.roomId;
      if(!cut||!j||j.decoded.pending!==null||j.body!==cut.sections.journal||!hasDawnTwoWaterlineJournalFrameBound(j.decoded,cut.frame,cut.tick)||
         !exactRows(raw,id,cut.frame)||
         (westSelected&&(!westRoomId||!westTerrain||!westCut||!route||route.route.body!==westCut.route||
           westTerrain.inspectDawnWestCreekTerrain(raw,westRoomId,westCut.creekFrame)!==westCut.terrain||
           raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[westRoomId])?.world_tick!==westCut.creekTick))||
         (coSelected&&(!coRooms||!coTerrain||!coCut||!coState||coCut.route!==coState.raw||coCut.chapter!==coState.chapterImage.digest||
           coTerrain.inspectDawnCreekOrchardTerrain(raw,'creek',coRooms.creekRoomId,coCut.creekFrame,coState.chapterImage.state)!==coCut.creekTerrain||
           coTerrain.inspectDawnCreekOrchardTerrain(raw,'orchard',coRooms.orchardRoomId,coCut.orchardFrame)!==coCut.orchardTerrain||
           raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[coRooms.creekRoomId])?.world_tick!==coCut.creekFrame||
           raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[coRooms.orchardRoomId])?.world_tick!==coCut.orchardFrame))||
         !(raw.get('SELECT snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',[profileRoom!,id.ownerId])?.snapshot_blob instanceof Uint8Array))return null;
      if(postal){
        const p=postalBody(raw,id,cut.frame,cut.tick);
        if(!p||p.curtain!==j.body||p.decoded.pending!==null||postalSection(p)!==cut.sections.postal)return null;
        if(bookmark){
          const b=bookmarkBody(raw,id,cut.frame,cut.tick,p);
          if(!b||b.decoded.pending!==null||bookmarkSection(b)!==cut.sections.bookmark)return null;
        }
      }
      return readImage(raw,postal,bookmark,westSelected,coSelected)===cut.image&&same(h,observed(raw,physical))?
        Object.freeze({h,cut,westCut,route,coCut,coState}):null;
    }catch{return null;}
  }
  const receiptPhysical=(p:Physical)=>sha(JSON.stringify(['r2-dawn-bookmark-operator-physical@1',p.device,p.inode]));
  function originatingColdProof(raw:SqlConnection,physical:Physical){
    if(!selecting())return null;
    const saved=coldProof(raw,physical);
    if(!saved||previous!==null&&(previous.format!==format||previous.edition!==selectedOwner.edition||
       previous.worldSaveId!==selectedOwner.worldSaveId||previous.saveEpoch!==selectedOwner.saveEpoch||
       previous.installation!==installation||previous.physicalDigest!==receiptPhysical(physical)||
       previous.terminalChecksum!==saved.h.checksum||previous.frame!==saved.h.frame||previous.tick!==saved.h.tick)||
       !selecting())return null;
    if(westSelected){
      const sealed=saved.westCut,route=saved.route;
      if(!westPrevious||!sealed||!route||westPrevious.physicalDigest!==receiptPhysical(physical)||
         westPrevious.terminalChecksum!==saved.h.checksum||westPrevious.frame!==saved.h.frame||
         westPrevious.tick!==saved.h.tick||westPrevious.creekFrame!==sealed.creekFrame||
         westPrevious.creekTick!==sealed.creekTick||westPrevious.visit!==route.route.decoded.active.visit)return null;
    }
    if(coSelected){
      const cut=saved.coCut,live=saved.coState?.journal.active;
      if(!coPrevious||!cut||!live||coPrevious.physicalDigest!==receiptPhysical(physical)||
         coPrevious.terminalChecksum!==saved.h.checksum||coPrevious.frame!==saved.h.frame||coPrevious.tick!==saved.h.tick||
         coPrevious.creekFrame!==cut.creekFrame||coPrevious.creekTick!==cut.creekFrame||
         coPrevious.orchardFrame!==cut.orchardFrame||coPrevious.orchardTick!==cut.orchardFrame||
         coPrevious.visit!==live.visit||coPrevious.region!==live.region)return null;
    }
    return saved;
  }
  const driverChoice:DawnTwoWaterlinesDriverOpenInput=Object.freeze({path:choiceCopy.path,mode:choiceCopy.mode,owner,installation,format,
    ...(operator===null?{}:{operator}),...(westSelected&&westRoomId?{west:Object.freeze({creekRoomId:westRoomId,current:selecting})}:{}),
    ...(co&&coRooms?{creekOrchard:Object.freeze({...coRooms,current:selecting,markTouched:()=>co.markTouched()})}:{}),
    readSelectedTerminal:(raw:SqlConnection,physical:Physical)=>originatingColdProof(raw,physical)!==null});
  const driverTicket=Object.freeze({[driverSelectionBrand]:true as const});
  if(!sameOwner()||!selecting())throw Error('Private Dawn owner changed before issuing its physical construction');
  driverSelections.set(driverTicket,driverChoice);
  let native:Awaited<ReturnType<typeof openOriginalDawnTwoWaterlinesNativeRoot>>;
  try{native=await openOriginalDawnTwoWaterlinesNativeRoot(driverChoice,driverTicket);}
  finally{driverSelections.delete(driverTicket);}
  if(!sameOwner()||!selecting()||!native.current(false)){
    if(operator===null&&!westSelected&&!coSelected)try{native.close();}catch{/* Do not falsify a failed native close. */}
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
  const creekWorld=westSelected&&westRoomId&&westTerrain?westTerrain.createDawnWestCreekWorld(westRoomId):null;
  if(westSelected&&(!creekWorld||!westRoomId||creekWorld.roomId!==westRoomId||creekWorld.worldSeed!==DAWN_WEST_CREEK_SEED||
     creekWorld.sizeCells!==96||creekWorld.terrainCollision!==true))
    throw Error('Private Dawn WEST native Creek scene was not allocated');
  const coCreekWorld=coRooms&&coTerrain?coTerrain.createDawnCreekOrchardWorld('creek',coRooms.creekRoomId):null;
  const coOrchardWorld=coRooms&&coTerrain?coTerrain.createDawnCreekOrchardWorld('orchard',coRooms.orchardRoomId):null;
  if(coSelected&&(!coRooms||!coCreekWorld||!coOrchardWorld||
     coCreekWorld.roomId!==coRooms.creekRoomId||coCreekWorld.worldSeed!==DAWN_WEST_CREEK_SEED||coCreekWorld.sizeCells!==96||
     coOrchardWorld.roomId!==coRooms.orchardRoomId||coOrchardWorld.worldSeed!==743||coOrchardWorld.sizeCells!==48||
     coCreekWorld.terrainCollision!==true||coOrchardWorld.terrainCollision!==true))
    throw Error('Private @5 original native Creek/Orchard worlds absent');
  let room:RoomRuntime|null=null,creekRoom:RoomRuntime|null=null,
    coCreekRoom:RoomRuntime|null=null,coOrchardRoom:RoomRuntime|null=null;
  function buildCreekRoom(){
    if(!creekWorld||!westRoomId)throw Error('Private exact Creek world required');
    return new RoomRuntime({roomId:westRoomId,ownerId:id.ownerId,clock,host:creekWorld,maxPlayers:1,accessMode:AccessMode.PUBLIC,
      worldSeed:DAWN_WEST_CREEK_SEED,spawnOrigin:{x:0.5,y:34.5}},db);
  }
  function buildRoom(){
    return new RoomRuntime({roomId:id.roomId,ownerId:id.ownerId,clock,host:world,maxPlayers:1,accessMode:AccessMode.PUBLIC,
      worldSeed:seed,spawnOrigin:{x:4.5,y:12.5}},db);
  }
  function buildCoRooms(){
    if(!coRooms||!coCreekWorld||!coOrchardWorld)throw Error('Private @5 actual original worlds absent');
    coCreekRoom=new RoomRuntime({roomId:coRooms.creekRoomId,ownerId:id.ownerId,clock,host:coCreekWorld,
      maxPlayers:1,accessMode:AccessMode.PUBLIC,worldSeed:DAWN_WEST_CREEK_SEED,spawnOrigin:{x:0.5,y:34.5}},db);
    coOrchardRoom=new RoomRuntime({roomId:coRooms.orchardRoomId,ownerId:id.ownerId,clock,host:coOrchardWorld,
      maxPlayers:1,accessMode:AccessMode.PUBLIC,worldSeed:743,spawnOrigin:{x:4.5,y:16.5}},db);
  }
  const physicalPhase=(p:Phase)=>!closed&&sameOwner()&&isOriginalDawnTwoWaterlinesPrivateNativeRaw(raw)&&
    SqliteDb.prototype.connection.call(db)===raw&&native.current(p==='active')&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===(p==='active');
  const nativePhase=(p:Phase)=>!held&&physicalPhase(p);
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
  const originCurrent=(p:Phase)=>current(p)&&(!westSelected||westRow(raw,id)?.decoded.active.visit===0)&&
    (!coSelected||coRoute(raw,id)?.journal.active.visit===0);
  files.set(file,Object.freeze({...id,file,raw,db,owner,mode:choiceCopy.mode,current:originCurrent,ownsRoom,ownsWorld,terminalConfirmed}));
  function actualCoRooms(){
    if(!room||!ownsRoom(room,world)||!coRooms||!coCreekRoom||!coOrchardRoom||!coCreekWorld||!coOrchardWorld)return null;
    const same=(r:RoomRuntime,w:WorldSim,rid:string,seed:number,side:number)=>
      Object.getPrototypeOf(r)===RoomRuntime.prototype&&Object.getPrototypeOf(w)===WorldSim.prototype&&
      r.db===db&&r.worldSaveHost===w&&r.clock===clock&&r.id===rid&&r.state.roomId===rid&&r.ownerId===id.ownerId&&
      r.status===RoomStatus.OPEN&&w.roomId===rid&&w.sizeCells===side&&w.worldSeed===seed&&w.terrainCollision===true;
    if(!same(coCreekRoom,coCreekWorld,coRooms.creekRoomId,DAWN_WEST_CREEK_SEED,96)||
       !same(coOrchardRoom,coOrchardWorld,coRooms.orchardRoomId,743,48))return null;
    return Object.freeze({dawn:Object.freeze({room,world,terrainEpochRef:id.terrainEpochRef}),
      creek:Object.freeze({room:coCreekRoom,world:coCreekWorld,terrainEpochRef:coEpoch(id,'creek')}),
      orchard:Object.freeze({room:coOrchardRoom,world:coOrchardWorld,terrainEpochRef:coEpoch(id,'orchard')})});
  }
  function currentCoHistory(phase:Phase,frames?:Readonly<Record<DawnCreekOrchardRegion,number>>){
    const rooms=actualCoRooms();
    if(!rooms)return null;
    return coHistory(raw,id,frames??{dawn:rooms.dawn.world.frame,creek:rooms.creek.world.frame,
      orchard:rooms.orchard.world.frame},phase);
  }
  function actualPair(){
    if(!room||!ownsRoom(room,world)||!creekRoom||!creekWorld||!westRoomId||
       Object.getPrototypeOf(creekRoom)!==RoomRuntime.prototype||Object.getPrototypeOf(creekWorld)!==WorldSim.prototype||
       creekRoom.db!==db||creekRoom.worldSaveHost!==creekWorld||creekRoom.clock!==clock||creekRoom.id!==westRoomId||
       creekRoom.state.roomId!==westRoomId||creekRoom.ownerId!==id.ownerId||creekRoom.status!==RoomStatus.OPEN||
       creekWorld.roomId!==westRoomId||creekWorld.sizeCells!==96||creekWorld.worldSeed!==DAWN_WEST_CREEK_SEED||
       creekWorld.terrainCollision!==true)return null;
    return {dawnRoom:room,creekRoom,dawnWorld:world,creekWorld};
  }
  function withWestRoot<T>(operation:DawnWestRoundtripRoomOperation,p:Phase,visit:WestVisit,forCreek:boolean,
      frame:number,history:NonNullable<ReturnType<typeof westHistory>>,extra:()=>boolean,work:(root:DawnWestRoundtripRoot)=>T,
      mutation:()=>boolean=()=>false):T{
    const pair=actualPair(),root=Object.freeze({[westRootBrand]:true as const});
    if(!pair||!tickNo(frame))throw Error('Private Dawn WEST exact paired root absent');
    const r=forCreek?pair.creekRoom:pair.dawnRoom,w=forCreek?pair.creekWorld:pair.dawnWorld;
    const sameFrame=()=>operation==='resume'?(w.frame===0||w.frame===frame)&&
      (r.state.meta.tick===0||r.state.meta.tick===frame):operation==='move'?
        ((w.frame===frame||tickNo(frame+1)&&w.frame===frame+1)&&r.state.meta.tick===w.frame):
        w.frame===frame&&r.state.meta.tick===frame;
    const nowMs=clock.nowMs();
    const live=()=>{
      const actual=actualPair();
      return working&&nativePhase(p)&&whole(nowMs)&&!!actual&&
        actual.dawnRoom===pair.dawnRoom&&actual.creekRoom===pair.creekRoom&&sameFrame()&&extra();
    };
    if(!live())throw Error('Private Dawn WEST actual native phase or identity changed');
    const {visit:durableVisit,writerGeneration}=history.route.decoded.active;
    const view:DawnWestRoundtripRoomRootView=Object.freeze({file,raw,db,ownerId:id.ownerId,visit,writerGeneration,
      room:r,world:w,...pair,frame,tick:frame,nowMs,terrainEpochRef:forCreek?creekEpoch(id):id.terrainEpochRef,
      dawnTerrainEpochRef:id.terrainEpochRef,creekTerrainEpochRef:creekEpoch(id),
      worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,installation:id.installation,operation,phase:p,
      journal:history.route.decoded,prior:history.prior,current:()=>westRoots.get(root)===view&&live(),
      mayCheckpointPlayer:()=>p==='active'&&view.current()&&westRow(raw,id)?.body===history.route.body&&
        (operation==='capture'?visit===durableVisit&&writerGeneration===visit&&forCreek===(visit===1):
         (operation==='checkpoint'||operation==='stage')&&mutation())});
    westRoots.set(root,view);
    if(operation!=='install'&&operation!=='move'){
      const otherRoom=forCreek?pair.dawnRoom:pair.creekRoom,otherWorld=forCreek?pair.dawnWorld:pair.creekWorld;
      const otherFrame=otherWorld.frame,otherTick=otherRoom.state.meta.tick;
      const otherVisit:WestVisit=operation==='stage'?(visit===1?0:1):
        operation==='checkpoint'||operation==='pin'?(visit===0?1:visit===1?2:1):visit===1?0:1;
      const adjacent:DawnWestRoundtripRoomRootView=Object.freeze({...view,operation:'pin' as const,
        room:otherRoom,world:otherWorld,visit:otherVisit,
        // A physical read is not a writer for this provisional sibling.
        writerGeneration:history.route.decoded.active.writerGeneration,frame:otherFrame,tick:otherTick,
        terrainEpochRef:forCreek?id.terrainEpochRef:creekEpoch(id),mayCheckpointPlayer:()=>false,
        current:()=>westAdjacentReads.get(root)===adjacent&&view.current()&&tickNo(otherFrame)&&
          otherFrame===otherTick&&otherWorld.frame===otherFrame&&otherRoom.state.meta.tick===otherTick});
      westAdjacentReads.set(root,adjacent);
    }
    try{return work(root);}finally{westAdjacentReads.delete(root);westRoots.delete(root);}
  }
  function scope<T>(use:Use,p:Phase,before:Header,run:(r:DawnTwoWaterlinesRoot)=>T,
      known:DawnTwoWaterlinesSections|null,actor:Actor|null=null,turnCurrent:()=>boolean=()=>actor===null,restoreFrame?:number,journalGate?:JournalCasGate){
    const activeRoom=room;
    if(!activeRoom||!ownsRoom(activeRoom,world))throw Error('Private Dawn actual Room was not pinned');
    const frame=restoreFrame??world.frame,tick=frame,nowMs=clock.nowMs();
    const westProof=westSelected?westRow(raw,id):null,coProof=coSelected?coRoute(raw,id):null;
    const exactWestVisit=()=> (!westSelected||!!westProof&&westRow(raw,id)?.body===westProof.body)&&
      (!coSelected||!!coProof&&coRoute(raw,id)?.body===coProof.body);
    const sameFrame=()=>use==='resume'?(world.frame===0||world.frame===frame)&&
      (activeRoom.state.meta.tick===0||activeRoom.state.meta.tick===tick):world.frame===frame&&activeRoom.state.meta.tick===tick;
    const constructionUse=use==='install'||use==='resume'||use==='mount';
    const ownsConstruction=()=>!constructionUse||selecting();
    const permit=()=>working&&h===before&&ownsConstruction()&&ownsRoom(activeRoom,world)&&tickNo(frame)&&whole(nowMs)&&sameFrame()&&
      matches(before,p)&&exactWestVisit()&&turnCurrent()&&(!actor||world.physics.bodies.get(id.ownerId)===actor.body)&&ownsConstruction();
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
      ...(westProof?{westActiveVisit:westProof.decoded.active.visit}:{}),
      ...(coProof?{creekOrchardActive:coProof.journal.active}:{}),pinCurrentOwnerMember,casJournal,readPostalStations,casPostal,casBookmark});
    roots.set(root,Object.freeze({use,view,current:permit}));
    try{return run(root);}finally{roots.delete(root);}
  }
  const coAssembly=(()=>{
    if(!coSelected)return null;
    const scope=coScope(id);
    if(!co||!scope||!coActor||!coTerrain||!coWork)throw Error('Private @5 actual three-room assembly absent');
    const ports:DawnCreekOrchardPorts=Object.freeze({
      file,owner:co.owner,scope,db,raw,clock,rooms:actualCoRooms,
      physical:nativePhase,live:current,historical:()=>h===live&&physicalPhase('idle')&&same(live,observed(raw,physical))&&
        exactRows(raw,id,null),history:currentCoHistory,image:()=>readImage(raw,postal,bookmark,westSelected,coSelected),
      withWorking<T>(work:()=>T):T{
        if(working)throw Error('Private @5 native owner already working');
        working=true;
        try{return work();}finally{working=false;}
      },
      gate<T>(p:'co-cross'|'co-chapter',work:()=>T):T{return native.run(p,work);},hold(){held=true;},isWorking:()=>working,
      ownedTurn:(check:()=>boolean,op:DawnCreekOrchardTurnOperation)=>coActor.ownsDawnCreekOrchardActorTurn(check,file,op),
      turnSeat:(check:()=>boolean,op:DawnCreekOrchardTurnOperation)=>{
        const proof=coActor.readDawnCreekOrchardActorTurn(check,file,op);
        return proof?.current()===true?proof.seatRef:null;
      },
      casCross:native.casCreekOrchardCross,casChapter:native.casCreekOrchardChapter,terrainStage:native.withCreekOrchardTerrainStage,
      inspectCreek(history:DawnCreekOrchardHistory){
        const f=raw.get('SELECT frame FROM main.room_world_state WHERE room_id=?',[scope.creekRoomId])?.frame;
        return tickNo(f)&&coCreekWorld&&f<=coCreekWorld.frame?
          coTerrain.inspectDawnCreekOrchardTerrain(raw,'creek',scope.creekRoomId,f,history.chapterImage.state):null;
      },
      confirmCreekTerrain:(root:DawnCreekOrchardRoot)=>coTerrain.confirmsDawnCreekOrchardCurrentTerrain(root,raw),
      canSealCreekBeaver:(root:DawnCreekOrchardRoot)=>coWork.canSealDawnCreekOrchardBeaver(root,raw),
      absent:(room:RoomRuntime,root:DawnCreekOrchardRoot,w:WorldSim)=>RoomRuntime.prototype.confirmsDawnCreekOrchardRoomAbsent.call(room,root,w),
      closeOperatorTerminal(){
        if(!terminalConfirmed()||readOriginalDawnCreekOrchardOwner(co.owner)!==coOwner)return null;
        const proof=coldProof(raw,physical),st=proof?.coState?.journal.active,cut=proof?.coCut;
        if(!proof||!st||!cut||proof.cut.image!==terminalImage||!same(h,proof.h)||!nativePhase('idle'))return null;
        const receipt=parseDawnCreekOrchardTerminalReceipt({
          format:id.format,edition:id.edition,dawnRoomId:id.roomId,creekRoomId:scope.creekRoomId,orchardRoomId:scope.orchardRoomId,
          worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,installation:id.installation,physicalDigest:receiptPhysical(physical),
          terminalChecksum:proof.h.checksum,frame:proof.h.frame,tick:proof.h.tick,creekFrame:cut.creekFrame,creekTick:cut.creekFrame,
          orchardFrame:cut.orchardFrame,orchardTick:cut.orchardFrame,visit:st.visit,region:st.region,
        });
        if(!receipt)return null;
        try{native.close();closed=true;return receipt;}catch{held=true;return null;}
      },
    });
    const ticket=Object.freeze({[coConstructionBrand]:true as const});
    coConstructions.set(ticket,ports);
    try{return attachDawnCreekOrchardFile(ports,ticket);}finally{coConstructions.delete(ticket);}
  })();
  const creekOrchard:DawnCreekOrchardFileAccess|null=coAssembly?.access??null;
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
          ...(postal?[postalStationDDL,DAWN_POSTAL_DDL]:[]),...(bookmark?[DAWN_BOOKMARK_DDL]:[]),
          ...(westSelected?[DAWN_WEST_ROUNDTRIP_DDL]:[]),
          ...(coSelected?[DAWN_CREEK_ORCHARD_CROSSING_DDL,CREEK_ORCHARD_CHAPTER_DDL]:[])];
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
        if(westSelected){
          creekRoom=buildCreekRoom();
          if(!westRoomId||raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
             [RoomStatus.CLOSED,westRoomId,id.ownerId,RoomStatus.OPEN]).changes!==1||
             raw.run('INSERT INTO main.'+DAWN_WEST_ROUNDTRIP_TABLE+' VALUES(1,?,?,?,?,?,?,?)',
               [id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,id.roomId,westRoomId,DAWN_WEST_ROUNDTRIP_EMPTY_BODY]).changes!==1)
            throw Error('Private Dawn WEST native second room and active writer could not install');
        }
        if(coSelected){
          buildCoRooms();
          if(!coRooms||[coRooms.creekRoomId,coRooms.orchardRoomId].some(rid=>raw.run(
             'UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
             [RoomStatus.CLOSED,rid,id.ownerId,RoomStatus.OPEN]).changes!==1)||
             raw.run('INSERT INTO main.'+DAWN_CREEK_ORCHARD_CROSSING_TABLE+' VALUES(1,?,?,?,?,?,?,?,?)',
               [id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,id.roomId,coRooms.creekRoomId,coRooms.orchardRoomId,
                DAWN_CREEK_ORCHARD_CROSSING_EMPTY_BODY]).changes!==1||
             raw.run('INSERT INTO main.'+CREEK_ORCHARD_CHAPTER_TABLE+' VALUES(1,?,?,?,?,?,?)',
               [id.worldSaveId,id.saveEpoch,id.ownerId,id.installation,coRooms.creekRoomId,CREEK_ORCHARD_CHAPTER_EMPTY_BODY]).changes!==1)
            throw Error('Private @5 actual three rooms and exact journals cannot install');
        }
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
        if(westSelected){
          const history=westHistory(raw,id,0,0);
          if(!history||history.route.body!==DAWN_WEST_ROUNDTRIP_EMPTY_BODY||!westTerrain)
            throw Error('Private Dawn WEST genesis prior roots could not be validated');
          const actual=withWestRoot('install','active',0,true,0,history,
            ()=>h===installing&&selecting()&&matches(installing,'active'),r=>westTerrain.installDawnWestCreekTerrain(r,raw));
          if(!actual||westTerrain.inspectDawnWestCreekTerrain(raw,westRoomId!,0)!==actual)
            throw Error('Private Dawn WEST native Creek terrain genesis was not verified');
          const sealed=encodeDawnWestCut({creekFrame:0,creekTick:0,route:history.route.body,terrain:actual});
          if(!sealed||!installed)throw Error('Private Dawn WEST initial sealed geometry unavailable');
          installed=Object.freeze({...installed,west:sealed});
        }
        if(coSelected){
          const history=currentCoHistory('active');
          if(!coAssembly||!coTerrain||!coWork||!coRooms||!history||history.raw!==DAWN_CREEK_ORCHARD_CROSSING_EMPTY_BODY||
             history.chapterImage.raw!==CREEK_ORCHARD_CHAPTER_EMPTY_BODY||!installed)
            throw Error('Private @5 exact genesis journals absent');
          const can=()=>h===installing&&selecting()&&matches(installing,'active');
          const creek=coAssembly.root('install','active',0,'creek',0,history,can,r=>{
            const cut=coTerrain.installDawnCreekOrchardTerrain(r,raw,'creek');
            return cut&&coWork.initializeDawnCreekOrchardBeaver(r,raw,'install')?cut:null;
          });
          const orchard=coAssembly.root('install','active',0,'orchard',0,history,can,
            r=>coTerrain.installDawnCreekOrchardTerrain(r,raw,'orchard'));
          const sealed=creek&&orchard&&coTerrain.inspectDawnCreekOrchardTerrain(raw,'creek',coRooms.creekRoomId,0,history.chapterImage.state)===creek&&
            coTerrain.inspectDawnCreekOrchardTerrain(raw,'orchard',coRooms.orchardRoomId,0)===orchard?
              encodeDawnCreekOrchardCut({creekFrame:0,orchardFrame:0,route:history.raw,chapter:history.chapterImage.digest,
                creekTerrain:creek,orchardTerrain:orchard}):null;
          if(!sealed)throw Error('Private @5 original Creek/Orchard genesis is not authentic');
          installed=Object.freeze({...installed,creekOrchard:sealed});
        }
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
    const {h:before,cut,westCut,route,coCut,coState}=saved;
    h=before;working=true;
    try {
      room=buildRoom();
      if(westSelected)creekRoom=buildCreekRoom();
      if(coSelected)buildCoRooms();
      if(originatingColdProof(raw,physical)?.cut.image!==cut.image)
        throw Error('Private Dawn cold Room construction changed source');
      native.run('resume',()=>{
        coldAttempted=true;
        if(originatingColdProof(raw,physical)?.cut.image!==cut.image)
          throw Error('Private Dawn cold source changed inside root');
        const ok=scope('resume','active',before,r=>opt.terrain(r)&&opt.incumbent(r)&&(westSelected||coSelected||opt.player(r))&&
          readDawnTwoWaterlinesRoot(r,'resume',world,raw)!==null,cut.sections,null,undefined,cut.frame);
        if(!ok)throw Error('Private Dawn exact cold origin restore unconfirmed');
        if(westSelected){
          const paired=actualPair(),resumeWestPlayer=opt.westPlayer;
          if(!paired||!westTerrain||!westCut||!route||!resumeWestPlayer)
            throw Error('Private Dawn WEST cold paired proof missing');
          const visit=route.route.decoded.active.visit;
          const can=()=>h===before&&selecting()&&matches(before,'active');
          const creekRestored=withWestRoot('resume','active',visit,true,westCut.creekFrame,route,can,r=>
            westTerrain.resumeDawnWestCreekTerrain(r,raw,westCut.terrain)&&
              RoomRuntime.prototype.syncDawnWestRoundtripRoomTick.call(paired.creekRoom,r,paired.creekWorld));
          const dawnRestored=withWestRoot('resume','active',visit,false,cut.frame,route,can,r=>
            RoomRuntime.prototype.syncDawnWestRoundtripRoomTick.call(paired.dawnRoom,r,world));
          const activeCreek=visit===1,activeFrame=activeCreek?westCut.creekFrame:cut.frame;
          const restored=creekRestored&&dawnRestored&&withWestRoot('resume','active',visit,activeCreek,activeFrame,
            route,can,r=>RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(
              activeCreek?paired.dawnRoom:paired.creekRoom,r,activeCreek?paired.dawnWorld:paired.creekWorld)&&
              resumeWestPlayer(r,activeCreek?paired.creekRoom:paired.dawnRoom,
                activeCreek?paired.creekWorld:paired.dawnWorld,raw,cut.sections.player));
          if(!restored||paired.creekWorld.frame!==westCut.creekFrame||paired.creekRoom.state.meta.tick!==westCut.creekTick||
             paired.creekWorld.playerCount!==(activeCreek?1:0)||paired.creekRoom.members.size!==(activeCreek?1:0)||
             world.playerCount!==(activeCreek?0:1)||paired.dawnRoom.members.size!==(activeCreek?0:1))
            throw Error('Private Dawn WEST one active restored actor not established');
        }else if(coSelected){
          const rooms=actualCoRooms(),restore=opt.coPlayer;
          if(!rooms||!coAssembly||!coTerrain||!coWork||!coCut||!coState||!restore)
            throw Error('Private @5 cold three-room proof absent');
          const {visit,region}=coState.journal.active;
          const frames={dawn:cut.frame,creek:coCut.creekFrame,orchard:coCut.orchardFrame} as const;
          const can=()=>h===before&&selecting()&&matches(before,'active')&&
            currentCoHistory('active',frames)?.raw===coState.raw;
          const sync=RoomRuntime.prototype.syncDawnCreekOrchardRoomTick;
          const restored=coAssembly.root('resume','active',visit,'dawn',frames.dawn,coState,can,r=>
            sync.call(rooms.dawn.room,r,rooms.dawn.world))&&
            coAssembly.root('resume','active',visit,'creek',frames.creek,coState,can,r=>
              coTerrain.resumeDawnCreekOrchardTerrain(r,raw,'creek',coCut.creekTerrain)&&
              sync.call(rooms.creek.room,r,rooms.creek.world)&&coWork.initializeDawnCreekOrchardBeaver(r,raw,'resume'))&&
            coAssembly.root('resume','active',visit,'orchard',frames.orchard,coState,can,r=>
              coTerrain.resumeDawnCreekOrchardTerrain(r,raw,'orchard',coCut.orchardTerrain)&&
              sync.call(rooms.orchard.room,r,rooms.orchard.world))&&
            coAssembly.root('resume','active',visit,region,frames[region],coState,can,r=>
              coAssembly.verifyOthers(r,rooms,region)&&restore(r,rooms[region].room,rooms[region].world,raw,cut.sections.player));
          if(!restored||!dawnCreekOrchardRegions.every(q=>rooms[q].world.frame===frames[q]&&
             rooms[q].room.state.meta.tick===frames[q]&&rooms[q].room.members.size===(q===region?1:0)&&
             rooms[q].world.playerCount===(q===region?1:0)&&rooms[q].world.physics.bodies.has(id.ownerId)===(q===region)))
            throw Error('Private @5 cold exact one restored body and three native maps not established');
        }else if(room?.members.size!==1||world.playerCount!==1)
          throw Error('Private Dawn original cold one actor unconfirmed');
        if(world.frame!==cut.frame||room?.state.meta.tick!==cut.tick||
           readImage(raw,postal,bookmark,westSelected,coSelected)!==cut.image||!swap(before,live))
          throw Error('Private Dawn exact cold cut restore unconfirmed');
      });
      if(!selecting()||!matches(live,'idle')||readImage(raw,postal,bookmark,westSelected,coSelected)!==cut.image)
        throw Error('Private Dawn cold commit did not retain exact verified rows');
      installed=cut.sections;h=live;
      if(!finishMount(opt.mount))throw Error('Private Dawn cold incumbent postcommit mount unconfirmed');
      return true;
    }catch{held=true;return false;}finally{working=false;}
  }
  function admit(link:DawnTwoWaterlinesPhoneBinding,apply:(r:DawnTwoWaterlinesRoot)=>boolean){
    if(working||!originCurrent('idle')||!room||room.members.size!==0||world.playerCount!==0||world.frame!==0||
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
    if(working||held||retained!==null||!originCurrent('idle')||!activeRoom||!ownsDawnTwoWaterlinesPhoneBinding(link,file))return unconfirmed;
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
    if(working||!originCurrent('idle')||!r||!ownsDawnTwoWaterlinesPhoneBinding(link,file)||!link.current('idle'))return null;
    const seat=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(r,file,world);
    if(!seat?.current()||!exactLiveHandle())return null;
    working=true;
    try{return scope('turn','idle',live,apply,null,null,()=>originCurrent('idle')&&seat.current()&&link.current('idle')&&exactLiveHandle());}
    catch{return null;}finally{working=false;}
  }
  function capture(opt:TerminalOptions){
    const r=room;
    if(working||retained!==null||!current('idle')||!r||!opt.drained()||!tickNo(world.frame)||r.state.meta.tick!==world.frame)return false;
    const member=westSelected||coSelected?null:RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(r,file,world);
    const paired=westSelected?actualPair():null,route=paired?westHistory(raw,id,world.frame,paired.creekWorld.frame):null;
    const coActual=coSelected?actualCoRooms():null,coState=coActual?currentCoHistory('idle'):null;
    if(westSelected?(!paired||!route||!westTerrain||!opt.westPlayer):
       coSelected?(!coActual||!coState||!coTerrain||!coWork||!coAssembly||!opt.coPlayer):!member?.current())return false;
    working=true;
    try{
      const terminal=native.run('capture',()=>{
        const frame=world.frame;
        const westCapture=paired&&route&&westTerrain&&opt.westPlayer?(()=>{
          const visit=route.route.decoded.active.visit,cc=visit===1,creekFrame=paired.creekWorld.frame;
          const still=()=>matches(live,'active')&&opt.drained()&&westRow(raw,id)?.body===route.route.body;
          const nativeTerrain=withWestRoot('capture','active',visit,true,creekFrame,route,still,
            rr=>westTerrain.captureDawnWestCreekTerrain(rr,raw));
          const savePlayer=opt.westPlayer!;
          const player=withWestRoot('capture','active',visit,cc,cc?creekFrame:frame,route,still,
            rr=>RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(
              cc?paired.dawnRoom:paired.creekRoom,rr,cc?paired.dawnWorld:paired.creekWorld)?
              savePlayer(rr,cc?paired.creekRoom:paired.dawnRoom,cc?paired.creekWorld:paired.dawnWorld,raw):null);
          const sealed=nativeTerrain?encodeDawnWestCut({creekFrame,creekTick:creekFrame,route:route.route.body,terrain:nativeTerrain}):null;
          if(!player||!sealed||!still())throw Error('Private Dawn WEST dual terrain / one active profile unconfirmed');
          return Object.freeze({player,sealed});
        })():null;
        const coCapture=coActual&&coState&&coTerrain&&coWork&&coAssembly&&opt.coPlayer?(()=>{
          const {visit,region}=coState.journal.active,creekFrame=coActual.creek.world.frame,orchardFrame=coActual.orchard.world.frame;
          const frames={dawn:frame,creek:creekFrame,orchard:orchardFrame} as const;
          const exact=()=>matches(live,'active')&&opt.drained()&&currentCoHistory('active',frames)?.raw===coState.raw;
          const creek=coAssembly.root('capture','active',visit,'creek',creekFrame,coState,exact,
            r=>coWork.canSealDawnCreekOrchardBeaver(r,raw)?coTerrain.captureDawnCreekOrchardTerrain(r,raw,'creek'):null);
          const orchard=coAssembly.root('capture','active',visit,'orchard',orchardFrame,coState,exact,
            r=>coTerrain.captureDawnCreekOrchardTerrain(r,raw,'orchard'));
          const savePlayer=opt.coPlayer!;
          const player=coAssembly.root('capture','active',visit,region,frames[region],coState,exact,r=>
            coAssembly.verifyOthers(r,coActual,region)?
              savePlayer(r,coActual[region].room,coActual[region].world,raw):null);
          const sealed=creek&&orchard?encodeDawnCreekOrchardCut({creekFrame,orchardFrame,route:coState.raw,
            chapter:coState.chapterImage.digest,creekTerrain:creek,orchardTerrain:orchard}):null;
          if(!player||!sealed||!exact()||!dawnCreekOrchardRegions.every(q=>raw.run(
              'UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
              [frames[q],coActual[q].room.id,id.ownerId,RoomStatus.CLOSED]).changes===1&&
            raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[coActual[q].room.id])?.world_tick===frames[q]))
            throw Error('Private @5 three terrains and single physical profile are unconfirmed');
          return Object.freeze({player,sealed});
        })():null;
        const selected=scope('capture','active',live,root=>{
          const terrain=opt.terrain(root),player=westSelected?westCapture?.player:coSelected?coCapture?.player:opt.player(root),
            resident=opt.incumbent(root),j=journalBody(raw,id);
          if(!terrain||!player||!resident||!j||j.decoded.pending!==null||!hasDawnTwoWaterlineJournalFrameBound(j.decoded,frame,frame)||
             !readDawnTwoWaterlinesRoot(root,'capture',world,raw))throw Error('Private Dawn true cold sections unconfirmed');
          const p=postal?postalBody(raw,id,frame,frame):null;
          if(postal&&(!p||p.curtain!==j.body||p.decoded.pending!==null))throw Error('Private Dawn postal terminal proof missing');
          const b=bookmark&&p?bookmarkBody(raw,id,frame,frame,p):null;
          if(bookmark&&(!b||b.decoded.pending!==null))throw Error('Private Dawn bookmark terminal proof missing');
          return Object.freeze({terrain,player,incumbent:resident,journal:j.body,
            ...(p?{postal:postalSection(p)}:{}),...(b?{bookmark:bookmarkSection(b)}:{}),
            ...(westCapture?{west:westCapture.sealed}:{}),...(coCapture?{creekOrchard:coCapture.sealed}:{})});
        },installed,null,()=>opt.drained()&&(westSelected?!!westCapture&&westRow(raw,id)?.body===route?.route.body:
          coSelected?!!coCapture&&coRoute(raw,id)?.body===coState?.raw:member?.current()===true));
        const image=readImage(raw,postal,bookmark,westSelected,coSelected),capsule=image===null?null:exactCut({frame,tick:frame,image,sections:selected},format);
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
  function westReady(){
    const paired=actualPair();
    if(!paired||!current('idle')||working||retained!==null)return null;
    const history=westHistory(raw,id,world.frame,paired.creekWorld.frame);
    if(!history)return null;
    const {visit,writerGeneration}=history.route.decoded.active,ck=visit===1;
    const r=ck?paired.creekRoom:paired.dawnRoom,w=ck?paired.creekWorld:paired.dawnWorld;
    const other=ck?paired.dawnRoom:paired.creekRoom,otherWorld=ck?paired.dawnWorld:paired.creekWorld;
    working=true;
    try{
      const inactiveActuallyAbsent=withWestRoot('pin','idle',visit,ck,w.frame,history,
        ()=>current('idle')&&westRow(raw,id)?.body===history.route.body,
        root=>RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(other,root,otherWorld));
      if(!inactiveActuallyAbsent)return null;
    }catch{return null;}finally{working=false;}
    // At fresh visit 0 no owner is instantiated until an actual origin HELLO;
    // resumed / committed route must have exactly one live active-side body.
    if((r.members.size!==1||w.playerCount!==1||!w.physics.bodies.has(id.ownerId))&&
       (visit!==0||r.members.size!==0||w.playerCount!==0||w.physics.bodies.has(id.ownerId)))return null;
    return Object.freeze({paired,history,visit,writerGeneration,room:r,world:w,other,otherWorld});
  }
  function readWestTurn<T>(operation:'move'|'pin',confirmedCurrent:()=>boolean,work:(root:DawnWestRoundtripRoot)=>T):T|null{
    try{
      const s=westReady();
      if(!s||(operation!=='move'&&operation!=='pin')||westActor?.ownsDawnWestRoundtripActorTurn(confirmedCurrent,file,operation)!==true||
         s.room.members.size!==1||s.world.playerCount!==1)return null;
      const body=s.world.physics.bodies.get(id.ownerId),frame=s.world.frame;
      working=true;
      try{
        return withWestRoot(operation,'idle',s.visit,s.visit===1,frame,s.history,
          ()=>current('idle')&&westRow(raw,id)?.body===s.history.route.body&&westActor?.ownsDawnWestRoundtripActorTurn(confirmedCurrent,file,operation)===true&&
            s.room.members.size===1&&s.world.physics.bodies.get(id.ownerId)===body,work);
      }finally{working=false;}
    }catch{return null;}
  }
  function runWestCross(input:DawnWestRoundtripAction,confirmedCurrent:()=>boolean,work:WestCrossWork){
    const seen=westReady(),action=parseDawnWestRoundtripAction(input);
    const turn=()=>westActor?.ownsDawnWestRoundtripActorTurn(confirmedCurrent,file,'cross')===true;
    if(!seen||!action||!turn()||!seen.history.prior)return 'unknown' as const;
    if((seen.visit===0&&action.action!=='depart-west')||(seen.visit===1&&action.action!=='return-west')||seen.visit===2)
      return 'not-run' as const;
    const old=lookupDawnWestRoundtripRequest(seen.history.route.decoded,action);
    if(old?.status!=='missing')return 'unknown' as const;
    const fromVisit=seen.visit,toVisit=fromVisit===0?1:2,fromCreek=fromVisit===1;
    const source=seen.world,target=seen.otherWorld,sourceRoom=seen.room,targetRoom=seen.other;
    const sf=source.frame,tf=target.frame,body=source.physics.bodies.get(id.ownerId);
    const before=readImage(raw,true,true,true);
    if(!before||!body||sourceRoom.members.size!==1||source.playerCount!==1||
       targetRoom.members.size!==0||target.playerCount!==0||target.physics.bodies.has(id.ownerId))return 'not-run' as const;
    const expected=seen.history.route.body,
      samePrior=(a:NonNullable<ReturnType<typeof westHistory>>)=>a.b.body===seen.history.b.body&&
      samePostalCut(a.b.post,seen.history.b.post)&&a.prior?.digest===seen.history.prior?.digest;
    const frames=()=>source.frame===sf&&target.frame===tf&&sourceRoom.state.meta.tick===sf&&targetRoom.state.meta.tick===tf;
    const presentSource=()=>sourceRoom.members.size===1&&source.playerCount===1&&source.physics.bodies.get(id.ownerId)===body;
    const presentTarget=()=>targetRoom.members.size===1&&target.playerCount===1&&target.physics.bodies.has(id.ownerId);
    const savedWhole=(rid:string,at:number)=>{
      const row=raw.get('SELECT role,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',[rid,id.ownerId]);
      return row?.role===RoomRole.OWNER&&row.snapshot_blob instanceof Uint8Array&&row.snapshot_blob.byteLength>0&&
        raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[rid])?.world_tick===at;
    };
    const savedActor=(active:DynamicBody)=>{
      const saved=raw.get('SELECT pos_x,pos_y,pos_z FROM main.users WHERE id=?',[id.ownerId]);
      const bag=observePlayerLedger(db,id.ownerId);
      return saved?.pos_x===active.x&&saved.pos_y===active.y&&saved.pos_z===0&&
        bag.kind==='canonical-empty'&&bag.ledger.counts.size===0&&bag.ledger.total===0;
    };
    const profilesStaged=()=>{
      const active=target.physics.bodies.get(id.ownerId);
      return !!active&&savedWhole(sourceRoom.id,sf)&&savedWhole(targetRoom.id,tf)&&savedActor(active);
    };
    const absentTarget=()=>targetRoom.members.size===0&&target.playerCount===0&&!target.physics.bodies.has(id.ownerId);
    const absentSource=()=>sourceRoom.members.size===0&&source.playerCount===0&&!source.physics.bodies.has(id.ownerId);
    const observe=()=>westHistory(raw,id,world.frame,seen.paired.creekWorld.frame);
    let settlement:WestSettlement|null=null,proposed:string|null=null,after:string|null=null,entered=false,committed=false,
      casUsed=false;
    working=true;
    try{
      try{
        const result=native.run('west-cross',()=>{
          entered=true;
          const during=()=>{const route=observe();return matches(live,'active')&&confirmedCurrent()&&frames()&&presentSource()&&
            !!route&&samePrior(route)&&(route.route.body===(proposed??expected))&&turn();};
          if(!during()||readImage(raw,true,true,true)!==before||!absentTarget())
            throw Error('Private Dawn WEST source or target changed before transactional checkpoint');
          // Neither Room has two mutable capabilities at once: checkpoint
          // source, then stage target, then revoke both before the only CAS.
          let writeSide:'source'|'target'|'none'='source';
          const atSource=()=>writeSide==='source',atTarget=()=>writeSide==='target';
          const ok=withWestRoot('checkpoint','active',fromVisit,fromCreek,sf,seen.history,during,from=>
            withWestRoot('stage','active',toVisit,!fromCreek,tf,seen.history,during,to=>
              work(from,to,receipt=>{
                if(!atTarget()||casUsed||!settlement||!during()||!presentTarget()||!profilesStaged())return false;
                writeSide='none';casUsed=true;
                const next=appendDawnWestRoundtripJournal(seen.history.route.decoded,receipt),
                  r=fromVisit===0?next?.outbound:next?.returning;
                if(!next||!r||!dawnWestRoundtripExactRequest(r,action)||
                   r.from.roomId!==sourceRoom.id||r.to.roomId!==targetRoom.id||
                   r.from.terrainEpochRef!==(fromCreek?creekEpoch(id):id.terrainEpochRef)||
                   r.to.terrainEpochRef!==(!fromCreek?creekEpoch(id):id.terrainEpochRef)||
                   r.from.frame!==sf||r.to.frame!==tf||
                   !hasDawnWestRoundtripPrerequisites(next,seen.history.b.post.curtain,seen.history.b.post.body,
                     seen.history.b.body,seen.history.priorScope))return false;
                const exact=JSON.stringify(next);
                if(!native.casWestRoundtrip(expected,exact,action))return false;
                proposed=exact;
                const proof=observe();
                return !!proof&&proof.route.body===exact&&samePrior(proof)&&during();
              },f=>{
                if(settlement!==null||casUsed||!during()||typeof f!=='function')return false;
                settlement=f;return true;
              },()=>{
                if(!atSource()||casUsed||!settlement||!during()||!absentTarget()||
                   !savedWhole(sourceRoom.id,sf)||!savedActor(body))return false;
                writeSide='target';return true;
              }),atTarget),atSource);
          if(!ok||!casUsed||!settlement||!proposed||!presentTarget()||!profilesStaged()||!during())
            throw Error('Private Dawn WEST original native crossing not confirmed');
          after=readImage(raw,true,true,true);
          if(!after||after===before)throw Error('Private Dawn WEST active result image absent');
          return true;
        });
        committed=result===true;
      }catch{/* Only actual idle readback can distinguish rollback from uncertainty. */}
      const confirmed=observe();
      if(!confirmed||!frames()||!matches(live,'idle')||!samePrior(confirmed)){
        held=true;return 'unknown' as const;
      }
      const currentImage=readImage(raw,true,true,true);
      const verdict=committed&&proposed&&after&&currentImage===after&&confirmed.route.body===proposed&&
        presentSource()&&presentTarget()&&profilesStaged()?'committed':
        !committed&&currentImage===before&&confirmed.route.body===expected&&presentSource()?'rolled-back':null;
      if(!verdict){held=true;return 'unknown' as const;}
      const exactIdle=()=>matches(live,'idle')&&frames()&&westRow(raw,id)?.body===confirmed.route.body&&
        readImage(raw,true,true,true)===currentImage;
      const finish=settlement as WestSettlement|null;
      if(finish){
        // Only the positively obsolete seat receives removal authority.
        // The retained live actor/profile is verified through a pin-only root.
        const removeSource=verdict==='committed';
        const ok=withWestRoot(removeSource?'settle':'pin','idle',fromVisit,fromCreek,sf,confirmed,exactIdle,from=>
          withWestRoot(removeSource?'pin':'settle','idle',toVisit,!fromCreek,tf,confirmed,exactIdle,to=>finish(from,to,verdict)));
        if(!ok||!exactIdle()){held=true;return 'unknown' as const;}
      }else if(verdict==='committed'||entered&&!absentTarget()){held=true;return 'unknown' as const;}
      if(verdict==='committed'?(!absentSource()||!presentTarget()):(!absentTarget()||!presentSource())){
        held=true;return 'unknown' as const;
      }
      return verdict==='committed'?'committed' as const:'not-run' as const;
    }catch{held=true;return 'unknown' as const;}finally{working=false;}
  }
  const westRoundtrip:DawnWestRoundtripFileAccess|null=west&&westSelected?Object.freeze({
    owner:west.owner,
    read(){
      const active=westReady();
      return active?Object.freeze({visit:active.visit,writerGeneration:active.writerGeneration,
        room:active.room,world:active.world,journal:active.history.route.decoded,prior:active.history.prior}):null;
    },
    roomForVisit:visit=>visit===1?creekRoom:visit===0||visit===2?room:null,
    worldForVisit:visit=>visit===1?creekWorld:visit===0||visit===2?world:null,
    readTurn:readWestTurn,runCross:runWestCross,
    lookupRequest(input,confirmedCurrent):DawnWestRoundtripReceipt|null{
      try{
        const a=parseDawnWestRoundtripAction(input),paired=actualPair();
        if(!a||!paired||working||h!==live||!physicalPhase('idle')||!same(live,observed(raw,physical))||
           !exactRows(raw,id,null)||westActor?.ownsDawnWestRoundtripActorTurn(confirmedCurrent,file,'lookup')!==true)return null;
        const history=westHistory(raw,id,world.frame,paired.creekWorld.frame);
        const r=history&&lookupDawnWestRoundtripRequest(history.route.decoded,a);
        return r?.status==='committed'&&physicalPhase('idle')&&westActor?.ownsDawnWestRoundtripActorTurn(confirmedCurrent,file,'lookup')===true?r.receipt:null;
      }catch{return null;}
    },
    closeOperatorTerminal(){
      if(!terminalConfirmed()||!westAuthority?.readOriginalDawnWestRoundtripOwner(west.owner))return null;
      const proof=coldProof(raw,physical);
      if(!proof||!proof.westCut||!proof.route||proof.cut.image!==terminalImage||!h||!same(h,proof.h)||!nativePhase('idle'))return null;
      const receipt=parseDawnWestRoundtripTerminalReceipt({
        format:id.format,edition:id.edition,dawnRoomId:id.roomId,creekRoomId:id.westCreekRoomId,
        worldSaveId:id.worldSaveId,saveEpoch:id.saveEpoch,installation:id.installation,physicalDigest:receiptPhysical(physical),
        terminalChecksum:proof.h.checksum,frame:proof.h.frame,tick:proof.h.tick,creekFrame:proof.westCut.creekFrame,
        creekTick:proof.westCut.creekTick,visit:proof.route.route.decoded.active.visit,
      });
      if(!receipt)return null;
      try{native.close();closed=true;return receipt;}catch{held=true;return null;}
    },
  }):null;
  if(westRoundtrip)westFiles.set(file,westRoundtrip);
  return Object.freeze({file,db,raw,world,room:()=>room,install,resume,admit,runTurn,readTurn,capture,terminalConfirmed,
    retainedTurn:()=>retained,westRoundtrip,creekOrchard,
    closeTerminal(){if(operator!==null||westSelected||coSelected||!terminalConfirmed())return false;try{native.close();closed=true;return true;}catch{held=true;return false;}},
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
    holdOperatorSelection(){if(operator!==null||westSelected||coSelected)held=true;},
    releaseUntouchedCold(){if(operator!==null||westSelected||coSelected||choiceCopy.mode!=='reopen'||working||closed||coldAttempted||
         !nativePhase('idle')||!coldProof(raw,physical))return false;
      try{native.close();closed=true;return true;}catch{held=true;return false;}},
  });
}

/** New original Windpass File. Only its ready physical lease has the
 * one room/owner, a lexical native action root and a clean terminal cut. */
import { createHash,randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { EntityKind,FIELD_TABLE,ROOM_FIELD_TABLE,StateFlagIndex,type FieldSpec } from '../../../shared/types/wire.ts';
import { BodyState } from '../../../shared/types/physics.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { readOriginalWindShiftOrderOwner,type OriginalWindShiftOrderOwner } from '../auth/r2_original_wind_shift_order_owner.ts';
import { readWindShiftOrderOperatorSelection,type WindShiftOrderOperatorConstruction }
  from '../net/r2_wind_shift_order_operator_selection.ts';
import { openOriginalWindShiftOrderNativeRoot,isOriginalWindShiftOrderPrivateNativeRaw,
  R2_ORIGINAL_WIND_SHIFT_ORDER_PRIVATE_FILE_MARKER as marker,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regional,
  type SqliteDb,type SqlConnection } from './driver.sqlite.ts';
import { checksumOf,createRoom,createUser,readSchemaSql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,AccessMode,RoomRole,RoomStatus,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,
  ROOM_RUNTIME_MIGRATION_VERSION,PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY } from './repo.ts';
import { installOriginalWindShiftOrderJournal,readOriginalWindShiftOrderJournal,
  ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_SCHEMA,ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_TABLE }
  from './r2_original_wind_shift_order_journal_schema.ts';
import type { WindShiftOrderJournalAppend } from './r2_original_wind_shift_order_journal.ts';
import { WIND_SHIFT_ORDER_FORMAT,WIND_SHIFT_ORDER_EDITION,WIND_SHIFT_ORDER_MAP,WIND_SHIFT_ORDER_SIDE,WIND_SHIFT_ORDER_HEIGHT,
  WIND_SHIFT_ORDER_SEED,isOriginalWindShiftOrderRoomId } from '../world/r2_wind_own_shift_order_layout.ts';
import { createOriginalWindShiftOrderWorld,isOriginalWindShiftOrderWorld,windShiftOrderAuthoredDryFoot,windShiftOrderDryFoot }
  from '../world/r2_wind_own_shift_order_geometry.ts';
import { installOriginalWindShiftOrderTerrain,restoreOriginalWindShiftOrderTerrain,readOriginalWindShiftOrderTerrain,
  captureOriginalWindShiftOrderTerrain } from '../world/r2_wind_own_shift_order_terrain.ts';
import { installOriginalWindShiftOrderIncumbents,readOriginalWindShiftOrderIncumbents,mountOriginalWindShiftOrderIncumbents,
  captureOriginalWindShiftOrderIncumbents,WIND_SHIFT_APPOINTMENTS_TABLE,WIND_SHIFT_APPOINTMENTS_DDL,
  WIND_SHIFT_INCUMBENTS_TABLE,WIND_SHIFT_INCUMBENTS_DDL,WIND_SHIFT_NATIVE_NPCS_DDL }
  from '../npc/r2_wind_own_shift_order_incumbents.ts';
import { WIND_SHIFT_APPOINTMENT_VERSION,WIND_SHIFT_SITES,exactWindShiftObject,parseWindShiftOrderCommand,
  parseWindShiftOrderScope,windShiftOrderFrame,windShiftOrderRef,type WindShiftOrderCommand,type WindShiftOrderScope }
  from '../quests/r2_original_wind_shift_order_story.ts';
import { isOriginalWindShiftOrderActorPin,type OriginalWindShiftOrderActorPin } from '../net/r2_original_wind_shift_order_private_actor.ts';
import { ownsOriginalWindShiftOrderNativeDrain,type OriginalWindShiftOrderNativeDrain }
  from '../net/r2_original_wind_shift_order_private_service.ts';
import { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

export type OriginalWindShiftOrderPhase='idle'|'active';
export type OriginalWindShiftOrderRootUse='install'|'resume'|'mount'|'admit'|'turn'|'move'|'capture';
type Phase=OriginalWindShiftOrderPhase;
type Use=OriginalWindShiftOrderRootUse;
const fileBrand:unique symbol=Symbol('selected original Windpass physical File');
const rootBrand:unique symbol=Symbol('lexical owned Windpass File operation');
const selectionBrand:unique symbol=Symbol('one original Windpass driver selection');
export type OriginalWindShiftOrderFile=Readonly<{[fileBrand]:true}>;
export type OriginalWindShiftOrderRoot=Readonly<{[rootBrand]:true}>;
export type WindShiftOrderDriverSelection=Readonly<{[selectionBrand]:true}>;
type Physical=Readonly<{device:string;inode:string}>;
export type OriginalWindShiftOrderTerminalReceipt=Readonly<{
  format:typeof WIND_SHIFT_ORDER_FORMAT;edition:typeof WIND_SHIFT_ORDER_EDITION;mapVersion:typeof WIND_SHIFT_ORDER_MAP;
  roomId:string;worldSaveId:string;saveEpoch:string;installation:string;physicalDigest:string;terminalChecksum:string;frame:number;tick:number;
}>;
type Identity=WindShiftOrderScope&Readonly<{format:typeof WIND_SHIFT_ORDER_FORMAT;edition:typeof WIND_SHIFT_ORDER_EDITION;
  mapVersion:typeof WIND_SHIFT_ORDER_MAP;visit:0;bindingDigest:string}>;
type Choice=Readonly<{path:string}&({mode:'create';displayName:string;nowMs:number}|{mode:'reopen';previousTerminal:OriginalWindShiftOrderTerminalReceipt})>;
type Sections=Readonly<{terrain:string;player:string;incumbents:string;journal:string;rows:string}>;
type Header=Readonly<{state:'installing'|'live';boot:string}|{state:'terminal';boot:string;frame:number;tick:number;sections:Sections;checksum:string}>;
type ActorImage=Readonly<{full:Uint8Array;frame:number;tick:number}>;
type ActorCut=ActorImage&Readonly<{digest:string;x:number;y:number;hp:number;maxHp:number;dir:number}>;
type FileView=Identity&Readonly<{
  raw:SqlConnection;db:SqliteDb;owner:OriginalWindShiftOrderOwner;mode:Choice['mode'];scope:WindShiftOrderScope;
  current(phase:Phase):boolean;installingCurrent(phase:Phase):boolean;coldCurrent(phase:Phase):boolean;
  ownsWorld(world:object):boolean;ownsRoom(room:RoomRuntime,world:object):boolean;terminalConfirmed():boolean;
}>;
export type OriginalWindShiftOrderRootView=Identity&Readonly<{
  file:OriginalWindShiftOrderFile;db:SqliteDb;raw:SqlConnection;room:RoomRuntime;world:WorldSim;scope:WindShiftOrderScope;
  operation:Use;phase:Phase;frame:number;tick:number;nowMs:number;turn:WindShiftOrderCommand|null;
  actor:OriginalWindShiftOrderActorPin|null;sections:Sections|null;current():boolean;
}>;
type RootState=Readonly<{view:OriginalWindShiftOrderRootView;readActor():ActorCut|null;
  stageActor(image:ActorImage,current:()=>boolean):boolean;stageJournal(append:WindShiftOrderJournalAppend,current:()=>boolean):boolean}>;
const files=new WeakMap<OriginalWindShiftOrderFile,FileView>(),rawFiles=new WeakMap<SqlConnection,OriginalWindShiftOrderFile>();
const roots=new WeakMap<object,RootState>(),selections=new WeakMap<WindShiftOrderDriverSelection,WindShiftOrderDriverOpenInput>();
export const readOriginalWindShiftOrderFile=(file:OriginalWindShiftOrderFile)=>files.get(file)??null;
export const readOriginalWindShiftOrderFileForRaw=(raw:SqlConnection)=>rawFiles.get(raw)??null;
export function readOriginalWindShiftOrderRoot(root:object,use:Use){
  const s=roots.get(root)?.view;return s?.operation===use&&s.current()?s:null;
}
export function readOriginalWindShiftOrderWorldRoot(root:object,use:Use,world:object,raw:SqlConnection){
  const s=readOriginalWindShiftOrderRoot(root,use);return s?.world===world&&s.raw===raw?s:null;
}
export function readOriginalWindShiftOrderActorRoot(root:object,use:Use,room:RoomRuntime,world:object,raw:SqlConnection,phase:Phase){
  const s=readOriginalWindShiftOrderWorldRoot(root,use,world,raw);return s?.room===room&&s.phase===phase?s:null;
}
export function readOriginalWindShiftOrderActorImage(root:OriginalWindShiftOrderRoot){
  const s=roots.get(root);return s?.view.current()===true?s.readActor():null;
}
export function stageOriginalWindShiftOrderActorImage(root:OriginalWindShiftOrderRoot,img:ActorImage,current:()=>boolean){
  const s=roots.get(root);return s?.view.current()===true&&s.stageActor(img,current);
}
export function stageOriginalWindShiftOrderJournal(root:OriginalWindShiftOrderRoot,append:WindShiftOrderJournalAppend,current:()=>boolean){
  const s=roots.get(root);return s?.view.current()===true&&s.stageJournal(append,current);
}
export type WindShiftOrderDriverOpenInput=Readonly<{
  path:string;mode:Choice['mode'];owner:OriginalWindShiftOrderOwner;scope:WindShiftOrderScope;
  selectionCurrent():boolean;ownerCurrent():boolean;markTouched():boolean;
  readPreviousTerminal(raw:SqlConnection,physical:Physical):boolean;
}>;
export function consumeOriginalWindShiftOrderDriverSelection(selection:WindShiftOrderDriverSelection,input:WindShiftOrderDriverOpenInput){
  const current=selections.get(selection);selections.delete(selection);
  return current===input&&Object.isFrozen(input)&&input.selectionCurrent()&&input.ownerCurrent();
}
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&!Object.is(n,-0);
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/.exec(v)?.[0]===v;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const eq=(a:Uint8Array,b:Uint8Array)=>a.byteLength===b.byteLength&&a.every((v,i)=>v===b[i]);
const keys=['format','edition','mapVersion','roomId','worldSaveId','saveEpoch','installation','physicalDigest','terminalChecksum','frame','tick'] as const;
export function parseOriginalWindShiftOrderTerminalReceipt(v:unknown):OriginalWindShiftOrderTerminalReceipt|null{
  try{
    if(!exactWindShiftObject(v,keys)||v.format!==WIND_SHIFT_ORDER_FORMAT||v.edition!==WIND_SHIFT_ORDER_EDITION||
       v.mapVersion!==WIND_SHIFT_ORDER_MAP||!isOriginalWindShiftOrderRoomId(v.roomId)||!key(v.worldSaveId)||!key(v.saveEpoch)||
       !windShiftOrderRef(v.installation)||!hex(v.physicalDigest)||!hex(v.terminalChecksum)||!windShiftOrderFrame(v.frame)||v.tick!==v.frame)return null;
    return Object.freeze({format:v.format,edition:v.edition,mapVersion:v.mapVersion,roomId:v.roomId,worldSaveId:v.worldSaveId,
      saveEpoch:v.saveEpoch,installation:v.installation,physicalDigest:v.physicalDigest,terminalChecksum:v.terminalChecksum,frame:v.frame,tick:v.frame});
  }catch{return null;}
}
const regionalDDL='CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const ownerDDL='CREATE TABLE '+marker+' ('+
  'slot INTEGER PRIMARY KEY CHECK(slot=1), format TEXT NOT NULL, edition TEXT NOT NULL, map_version TEXT NOT NULL,'+
  ' installation TEXT NOT NULL, owner_id TEXT NOT NULL, room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL,'+
  ' appointment_version TEXT NOT NULL, binding_digest TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit=0),'+
  ' device TEXT NOT NULL, inode TEXT NOT NULL, state TEXT NOT NULL, boot TEXT NOT NULL, frame INTEGER,tick INTEGER,capsule TEXT,checksum TEXT,'+
  " CHECK((state IN ('installing','live') AND frame IS NULL AND tick IS NULL AND capsule IS NULL AND checksum IS NULL) OR "+
  "(state='terminal' AND frame>=0 AND tick=frame AND frame IS NOT NULL AND tick IS NOT NULL AND capsule IS NOT NULL AND checksum IS NOT NULL))) STRICT";
const ownerTable='main.'+marker;
const sectionKeys=['terrain','player','incumbents','journal','rows'] as const;
const physicalDigest=(id:Identity,p:Physical)=>hash([id.format,id.edition,id.mapVersion,id.roomId,id.worldSaveId,id.saveEpoch,id.installation,p.device,p.inode]);
const headerHash=(id:Identity,p:Physical,h:{boot:string;frame:number;tick:number;sections:Sections})=>
  hash([id,physicalDigest(id,p),h.boot,h.frame,h.tick,h.sections]);
function fields(h:Header){
  return h.state==='terminal'?[h.state,h.boot,h.frame,h.tick,JSON.stringify(h.sections),h.checksum] as const:
    [h.state,h.boot,null,null,null,null] as const;
}
const sameHeader=(a:Header|null,b:Header)=>a!==null&&JSON.stringify(fields(a))===JSON.stringify(fields(b));
function observed(raw:SqlConnection,id:Identity,p:Physical):Header|null{
  const rows=raw.all('SELECT * FROM '+ownerTable+' LIMIT 2',[]),one=rows[0];
  const r=raw.all('SELECT * FROM main.'+regional+' LIMIT 2',[]);
  if(rows.length!==1||r.length!==1||r[0]?.singleton!==1||r[0].map_version!==id.edition||!one||one.slot!==1||
     one.format!==id.format||one.edition!==id.edition||one.map_version!==id.mapVersion||one.room_id!==id.roomId||
     one.owner_id!==id.ownerId||one.world_save!==id.worldSaveId||one.save_epoch!==id.saveEpoch||one.visit!==0||
     one.installation!==id.installation||one.appointment_version!==id.appointmentVersion||one.binding_digest!==id.bindingDigest||
     one.device!==p.device||one.inode!==p.inode||!windShiftOrderRef(one.boot))return null;
  if(one.state==='installing'||one.state==='live')return one.frame===null&&one.tick===null&&one.capsule===null&&one.checksum===null?
    Object.freeze({state:one.state,boot:one.boot}):null;
  if(one.state!=='terminal'||!windShiftOrderFrame(one.frame)||one.tick!==one.frame||typeof one.capsule!=='string'||
     one.capsule.length>1024||!hex(one.checksum))return null;
  const decoded:unknown=JSON.parse(one.capsule);
  if(!exactWindShiftObject(decoded,sectionKeys))return null;
  const {terrain,player,incumbents,journal,rows:sealedRows}=decoded;
  if(!hex(terrain)||!hex(player)||!hex(incumbents)||!hex(journal)||!hex(sealedRows))return null;
  const sections=Object.freeze({terrain,player,incumbents,journal,rows:sealedRows});
  const h=Object.freeze({state:'terminal' as const,boot:one.boot,frame:one.frame,tick:one.frame,sections,checksum:one.checksum});
  return JSON.stringify(sections)===one.capsule&&headerHash(id,p,h)===h.checksum?h:null;
}
function receipt(id:Identity,p:Physical,h:Extract<Header,{state:'terminal'}>):OriginalWindShiftOrderTerminalReceipt{
  return Object.freeze({format:id.format,edition:id.edition,mapVersion:id.mapVersion,roomId:id.roomId,worldSaveId:id.worldSaveId,
    saveEpoch:id.saveEpoch,installation:id.installation,physicalDigest:physicalDigest(id,p),terminalChecksum:h.checksum,frame:h.frame,tick:h.tick});
}
const profileColumns='id,display_name,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,held_item_id,weapon_id,ai_weapon_recipe_hash,carrying_entity_id,inventory_json,talent_json,home_room_id';
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const mask=(table:readonly FieldSpec[])=>table.reduce((bits,spec)=>(bits|1<<spec.bit)>>>0,0);
function readActor(raw:SqlConnection,id:Identity,frame:number,world?:WorldSim):ActorCut|null{
  try{
    const users=raw.all('SELECT '+profileColumns+' FROM main.users LIMIT 2',[]),u=users[0];
    const seats=raw.all('SELECT * FROM main.room_players LIMIT 2',[]),s=seats[0];
    const gears=raw.all('SELECT * FROM main.player_equipment_state LIMIT 2',[]),g=gears[0];
    if(users.length!==1||!u||u.id!==id.ownerId||u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||
       !whole(u.max_hp)||u.hp>u.max_hp||!finite(u.pos_x)||u.pos_x<0||u.pos_x>=WIND_SHIFT_ORDER_SIDE||
       !finite(u.pos_y)||u.pos_y<0||u.pos_y>=WIND_SHIFT_ORDER_HEIGHT||u.pos_z!==0||!whole(u.dir)||u.dir>3||
       u.state_flag!==0||u.carrying_entity_id!==null||u.home_room_id!==null||u.held_item_id!==null&&u.held_item_id!==0||
       (u.weapon_id!==null&&u.weapon_id!==0)||u.ai_weapon_recipe_hash!==null||
       u.inventory_json!==emptyLedger||u.talent_json!=='[]'||!windShiftOrderAuthoredDryFoot(u.pos_x,u.pos_y,u.pos_z)||
       world&&!windShiftOrderDryFoot(world,u.pos_x,u.pos_y))return null;
    if(seats.length!==1||!s||s.user_id!==id.ownerId||s.room_id!==id.roomId||s.role!==RoomRole.OWNER||
       !whole(s.joined_at)||!whole(s.last_seen_at)||s.last_seen_at<s.joined_at||!(s.snapshot_blob instanceof Uint8Array)||
       s.snapshot_blob.length===0||s.snapshot_blob.length>65536||gears.length!==1||!g||g.user_id!==id.ownerId||
       g.equipment_json!==JSON.stringify({$v:1,data:{equipment:[]}})||!whole(g.saved_at))return null;
    const q=decodePacket(s.snapshot_blob),[room,actor]=q.upserts,f=actor?.fields;
    if(q.op!==PacketOp.FULL||q.tick!==frame||q.ackedSeq!==-1||q.bytesConsumed!==s.snapshot_blob.length||
       q.removed.length!==0||q.upserts.length!==2||room?.kind!==EntityKind.ROOM||room.id!==id.roomId||
       room.mask!==mask(ROOM_FIELD_TABLE)||room.fields.partyMode!==0||actor?.kind!==EntityKind.PLAYER||
       actor.id!==id.ownerId||actor.mask!==mask(FIELD_TABLE)||!f||f.id!==id.ownerId||f.name!==u.display_name||
       f.x!==dequantizePos(quantizePos(u.pos_x))||f.y!==dequantizePos(quantizePos(u.pos_y))||f.z!==0||
       f.hp!==u.hp||f.maxHp!==u.max_hp||f.level!==1||f.dir!==u.dir||f.stateFlag!==StateFlagIndex[BodyState.NORMAL]||
       f.weaponId!==0||f.heldItemId!==0||f.aiWeaponRecipeHash!==''||f.carryingEntityId!=='')return null;
    return Object.freeze({full:Uint8Array.from(s.snapshot_blob),frame,tick:frame,x:u.pos_x,y:u.pos_y,hp:u.hp,maxHp:u.max_hp,dir:u.dir,
      digest:hash([id,frame,profileColumns.split(',').map(k=>u[k]),s.joined_at,s.last_seen_at,
        Buffer.from(s.snapshot_blob).toString('base64'),g.equipment_json,g.saved_at])});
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
      if(!end||out.has(name))throw Error('Original Windpass native baseline declaration changed');
      const sql=strip(segment.slice(0,end.index+end[0].length));
      const target=type==='index'||type==='trigger'?/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]:name;
      if(!target)throw Error('Original Windpass native catalog target changed');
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
  if(!/^[a-z0-9_]+$/.test(name)||out.has(name)||!sql.startsWith('CREATE TABLE '+name+' ('))throw Error('Selected Windpass table declaration drift');
  out.set(name,Object.freeze({name,type:'table',owner:name,sql}));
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


const baselinePragmas=['PRAGMA journal_mode = WAL;','PRAGMA synchronous = NORMAL;','PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;','PRAGMA temp_store = MEMORY;','PRAGMA cache_size = -16000;'].join('\n');
const auxiliary=['users','rooms','room_players','player_equipment_state','room_runtime_state','room_systems_state',
  'room_events','sqlite_sequence','schema_migrations','ai_item_instances','ai_alchemy_recipes','user_sessions'] as const;
function cutOf(raw:SqlConnection,id:Identity,scope:WindShiftOrderScope,frame:number,world?:WorldSim):Sections|null{
  try{
    const t=readOriginalWindShiftOrderTerrain(raw,id.roomId,frame),p=readActor(raw,id,frame,world);
    const residents=readOriginalWindShiftOrderIncumbents(raw,scope),j=readOriginalWindShiftOrderJournal(raw,scope);
    const r=raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[id.roomId]);
    if(!t||!p||!residents||!j||j.state.lastFrame>frame||r?.world_tick!==frame||
       j.receipts.some(q=>!residents.entries.some(e=>e.id===WIND_SHIFT_SITES[q.evidence.site].person&&e.personRef===q.evidence.personRef)))return null;
    const rows=auxiliary.map(n=>raw.all('SELECT * FROM main.'+n+' LIMIT 65',[]));
    if(rows.some(a=>a.length>64))return null;
    const scalars=rows.map(group=>group.map(row=>JSON.stringify(Object.keys(row).sort().map(k=>{
      const v=row[k];
      if(v instanceof Uint8Array)return [k,'blob',Buffer.from(v).toString('base64')];
      if(v===null||typeof v==='string'||finite(v))return [k,'scalar',v];
      throw Error('Original Windpass private row is not scalar');
    }))).sort());
    return Object.freeze({terrain:t.digest,player:p.digest,incumbents:residents.digest,journal:j.digest,rows:hash(scalars)});
  }catch{return null;}
}
export async function selectOriginalWindShiftOrderFile(owner:OriginalWindShiftOrderOwner,choice:Choice,
    operator:WindShiftOrderOperatorConstruction){
  const o=readOriginalWindShiftOrderOwner(owner),op=readWindShiftOrderOperatorSelection(operator);
  if(!o||!op||op.owner!==owner||!op.current()||typeof choice.path!=='string'||!isOriginalWindShiftOrderRoomId(o.roomId)||
     o.format!==WIND_SHIFT_ORDER_FORMAT||o.edition!==WIND_SHIFT_ORDER_EDITION||o.mapVersion!==WIND_SHIFT_ORDER_MAP||o.visit!==0||
     o.appointmentVersion!==WIND_SHIFT_APPOINTMENT_VERSION||op.choice.format!==o.format||op.choice.edition!==o.edition||
     op.choice.roomId!==o.roomId||op.choice.worldSaveId!==o.worldSaveId||op.choice.saveEpoch!==o.saveEpoch||
     op.choice.path!==choice.path||op.choice.mode!==choice.mode||!hex(o.bindingDigest))throw Error('Unverified actual Windpass operator choice');
  const cfg=Object.freeze({...choice}),previous=cfg.mode==='reopen'?parseOriginalWindShiftOrderTerminalReceipt(cfg.previousTerminal):null;
  if(cfg.mode==='create'){
    if(op.choice.mode!=='create'||op.choice.displayName!==cfg.displayName||!whole(cfg.nowMs)||
       typeof cfg.displayName!=='string'||!cfg.displayName.length||cfg.displayName.length>120||
       cfg.displayName.trim()!==cfg.displayName||/[\u0000-\u001f\u007f]/u.test(cfg.displayName)||
       Buffer.from(cfg.displayName,'utf8').toString('utf8')!==cfg.displayName)throw Error('Invalid selected Windpass first character');
  }else if(op.choice.mode!=='reopen'||!previous||JSON.stringify(previous)!==JSON.stringify(parseOriginalWindShiftOrderTerminalReceipt(op.choice.previousTerminal))||
     previous.roomId!==o.roomId||previous.worldSaveId!==o.worldSaveId||previous.saveEpoch!==o.saveEpoch)throw Error('Exact prior Windpass physical terminal receipt required');
  const parsedScope=parseWindShiftOrderScope({ownerId:o.ownerId,roomId:o.roomId,worldSaveId:o.worldSaveId,saveEpoch:o.saveEpoch,
    installation:previous?.installation??randomUUID(),appointmentVersion:o.appointmentVersion});
  if(!parsedScope)throw Error('Invalid original Windpass private File scope');
  const scope=parsedScope;
  const id:Identity=Object.freeze({...scope,format:o.format,edition:o.edition,mapVersion:o.mapVersion,visit:0,bindingDigest:o.bindingDigest});
  const ownerCurrent=()=>readOriginalWindShiftOrderOwner(owner)===o;
  const selectionCurrent=()=>ownerCurrent()&&op.current();
  const original=readSchemaSql(),ddl=original.replace(/\r\n/g,'\n');
  if(ddl.split(baselinePragmas).length!==2||!WIND_SHIFT_NATIVE_NPCS_DDL)throw Error('Windpass baseline source changed');
  const books=[original,readRoomSystemsSql(),readWorldPersistenceSql(),readRoomRuntimeSql()] as const;
  const versions=[[MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME],[ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME],
    [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME],[ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME]] as const;
  const base=baselineCatalog(books);
  if(base.size!==37)throw Error('Unexpected Windpass raw baseline catalog');
  addExactTable(base,marker,ownerDDL);addExactTable(base,regional,regionalDDL);
  const ready=new Map(base);
  addExactTable(ready,ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_TABLE,ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_SCHEMA);
  addExactTable(ready,WIND_SHIFT_INCUMBENTS_TABLE,WIND_SHIFT_INCUMBENTS_DDL);
  addExactTable(ready,WIND_SHIFT_APPOINTMENTS_TABLE,WIND_SHIFT_APPOINTMENTS_DDL);
  addExactTable(ready,'npcs',WIND_SHIFT_NATIVE_NPCS_DDL);
  ready.set('sqlite_autoindex_npcs_1',Object.freeze({name:'sqlite_autoindex_npcs_1',type:'index',owner:'npcs',sql:null}));
  function exactBase(raw:SqlConnection,installed:boolean){
    const u=raw.all('SELECT id FROM main.users LIMIT 2',[]),r=raw.all('SELECT * FROM main.rooms LIMIT 2',[]);
    const m=raw.all('SELECT * FROM main.schema_migrations ORDER BY version LIMIT 5',[]);
    return catalogExact(raw,installed?ready:base)&&u.length===1&&u[0]?.id===id.ownerId&&r.length===1&&
      r[0]?.id===id.roomId&&r[0].owner_id===id.ownerId&&r[0].status===RoomStatus.CLOSED&&r[0].max_players===1&&
      r[0].world_seed===WIND_SHIFT_ORDER_SEED&&r[0].party_mode==='NONE'&&r[0].access_mode===AccessMode.PUBLIC&&
      r[0].password_hash===null&&windShiftOrderFrame(r[0].world_tick)&&m.length===versions.length&&
      m.every((v,i)=>v.version===versions[i]?.[0]&&v.name===versions[i]?.[1]&&v.checksum===checksumOf(books[i]!)&&whole(v.applied_at))&&
      ['ai_item_instances','ai_alchemy_recipes','user_sessions','room_runtime_state','room_systems_state'].every(
        t=>raw.get('SELECT 1 FROM main.'+t+' LIMIT 1',[])===undefined);
  }
  let actualCold:Extract<Header,{state:'terminal'}>|null=null;
  const verifyPrior=(raw:SqlConnection,physical:Physical)=>{
    try{
      const h=observed(raw,id,physical);if(h?.state!=='terminal'||!previous||!exactBase(raw,true)||
         JSON.stringify(receipt(id,physical,h))!==JSON.stringify(previous)||
         actualCold!==null&&!sameHeader(actualCold,h)||!ownerCurrent())return false;
      const sections=cutOf(raw,id,scope,h.frame);
      if(!sections||JSON.stringify(sections)!==JSON.stringify(h.sections))return false;
      actualCold=h;return true;
    }catch{return false;}
  };
  const input:WindShiftOrderDriverOpenInput=Object.freeze({path:cfg.path,mode:cfg.mode,owner,scope,
    selectionCurrent,ownerCurrent,markTouched:()=>selectionCurrent()&&op.markTouched()===true,readPreviousTerminal:verifyPrior});
  const selection:WindShiftOrderDriverSelection=Object.freeze({[selectionBrand]:true as const});
  selections.set(selection,input);
  const native=await openOriginalWindShiftOrderNativeRoot(input,selection);
  const {raw,db,physical}=native,boot=randomUUID();
  const file:OriginalWindShiftOrderFile=Object.freeze({[fileBrand]:true as const});
  const installing:Header=Object.freeze({state:'installing',boot}),live:Header=Object.freeze({state:'live',boot});
  let h:Header=installing,born:WorldSim|null=null,roomBound:RoomRuntime|null=null,worldBound:WorldSim|null=null;
  let working=false,held=false,closed=false,mounted=false,admitted=false,justCaptured=false;
  let phaseRoot:OriginalWindShiftOrderRoot|null=null;
  const ownsWorld=(w:object)=>worldBound!==null&&worldBound===w&&born===worldBound&&isOriginalWindShiftOrderWorld(worldBound)&&
    roomBound!==null&&Object.getPrototypeOf(roomBound)===RoomRuntime.prototype&&roomBound.worldSaveHost===w&&roomBound.db===db&&
    roomBound.id===id.roomId&&roomBound.state.roomId===id.roomId&&roomBound.ownerId===id.ownerId&&roomBound.status===RoomStatus.OPEN;
  const ownsRoom=(r:RoomRuntime,w:object)=>roomBound===r&&ownsWorld(w);
  const stamp=(want:Header,phase:Phase)=>{
    try{return !closed&&!held&&ownerCurrent()&&isOriginalWindShiftOrderPrivateNativeRaw(raw)&&native.current(phase==='active')&&
      sameHeader(observed(raw,id,physical),want);}
    catch{return false;}
  };
  const openRoom=()=>roomBound!==null&&worldBound!==null&&ownsRoom(roomBound,worldBound);
  const current=(phase:Phase)=>h.state==='live'&&openRoom()&&stamp(h,phase);
  const coldCurrent=(phase:Phase)=>cfg.mode==='reopen'&&h.state==='terminal'&&!justCaptured&&stamp(h,phase);
  const installingCurrent=(phase:Phase)=>cfg.mode==='create'&&h.state==='installing'&&stamp(h,phase);
  const terminalConfirmed=()=>!working&&justCaptured&&h.state==='terminal'&&stamp(h,'idle')&&
    JSON.stringify(cutOf(raw,id,scope,h.frame))===JSON.stringify(h.sections);
  files.set(file,Object.freeze({...id,raw,db,owner,mode:cfg.mode,scope,current,coldCurrent,installingCurrent,ownsWorld,ownsRoom,terminalConfirmed}));
  rawFiles.set(raw,file);
  const fail=():never=>{throw Error('Original Windpass physical File operation not confirmed');};
  function change(from:Header,to:Header){
    const diff=raw.run('UPDATE '+ownerTable+' SET state=?,boot=?,frame=?,tick=?,capsule=?,checksum=? WHERE slot=1 AND state=? AND boot=? '+
      'AND frame IS ? AND tick IS ? AND capsule IS ? AND checksum IS ?',[...fields(to),...fields(from)]);
    if(diff.changes!==1||!stamp(to,'active'))return fail();
  }
  try{
    if(cfg.mode==='create'){
      native.run('install',()=>{
        if(!selectionCurrent()||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[]))return fail();
        raw.exec(regionalDDL);raw.exec(ownerDDL);
        if(raw.run('INSERT INTO main.'+regional+' VALUES (1,?)',[id.edition]).changes!==1||
           raw.run('INSERT INTO '+ownerTable+' VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?,'+"'installing'"+',?,NULL,NULL,NULL,NULL)',
             [id.format,id.edition,id.mapVersion,id.installation,id.ownerId,id.roomId,id.worldSaveId,id.saveEpoch,
              id.appointmentVersion,id.bindingDigest,0,physical.device,physical.inode,boot]).changes!==1)return fail();
        raw.exec(ddl.replace(baselinePragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,
          checksum:checksumOf(original),applied_at:cfg.nowMs});
        createUser(db,{id:id.ownerId,displayName:cfg.displayName,nowMs:cfg.nowMs});
        createRoom(db,{id:id.roomId,ownerId:id.ownerId,name:'绯樱风廊·本人班单',accessMode:AccessMode.PUBLIC,
          passwordHash:null,maxPlayers:1,worldSeed:WIND_SHIFT_ORDER_SEED,nowMs:cfg.nowMs});
        if(db.update('rooms',{id:id.roomId},{status:RoomStatus.CLOSED})!==1||
          !migrateRoomSystems(db,cfg.nowMs).applied||!migrateWorldPersistence(db,cfg.nowMs).applied||
          !migrateRoomRuntime(db,cfg.nowMs).applied||!exactBase(raw,false)||!stamp(installing,'active'))return fail();
      });
      if(!installingCurrent('idle')||!exactBase(raw,false))return fail();
    }else{
      const a=observed(raw,id,physical);
      if(a?.state!=='terminal'||actualCold===null||!sameHeader(actualCold,a)||!verifyPrior(raw,physical)||!stamp(a,'idle'))return fail();
      h=a;
    }
  }catch(error){held=true;throw error;}
  function empty(){
    return !!roomBound&&!!worldBound&&roomBound.members.size===0&&roomBound.state.players.length===0&&
      worldBound.physics.bodies.size===0&&worldBound.playerCount===0;
  }
  function root<T>(operation:Use,phase:Phase,before:Header,fn:(r:OriginalWindShiftOrderRoot)=>T,
    turn:WindShiftOrderCommand|null=null,actor:OriginalWindShiftOrderActorPin|null=null):T {
    const room=roomBound,world=worldBound;
    if(!room||!world||phaseRoot!==null||!working||!stamp(before,phase))return fail();
    const frame=world.frame,tick=room.state.meta.tick;
    if(!windShiftOrderFrame(frame)||!windShiftOrderFrame(tick)||(operation!=='resume'&&tick!==frame))return fail();
    const moveCurrent=()=>world.frame===frame&&room.state.meta.tick===tick||
      frame<0xffffffff&&world.frame===frame+1&&room.state.meta.tick===tick+1;
    const token:OriginalWindShiftOrderRoot=Object.freeze({[rootBrand]:true as const});
    const exact=()=>phaseRoot===token&&working&&h===before&&ownsRoom(room,world)&&stamp(before,phase)&&
      (operation==='move'?moveCurrent():world.frame===frame&&(operation==='resume'?(room.state.meta.tick===tick||room.state.meta.tick===frame):
        room.state.meta.tick===tick))&&
      (operation!=='turn'||!!actor&&isOriginalWindShiftOrderActorPin(actor,file,room,world,phase));
    const staged:{used:boolean;current:(()=>boolean)|null}={used:false,current:null};
    const view:OriginalWindShiftOrderRootView=Object.freeze({...id,file,db,raw,room,world,scope,operation,phase,frame,
      tick:operation==='resume'?frame:tick,nowMs:cfg.mode==='create'&&operation==='install'?cfg.nowMs:Date.now(),
      actor,turn,sections:before.state==='terminal'?before.sections:null,current:exact});
    const state:RootState=Object.freeze({view,readActor:()=>
      operation==='resume'||operation==='admit'||operation==='capture'||operation==='mount'?
        readActor(raw,id,frame,world):null,
      stageActor(img,recheck){
        if((operation!=='admit'&&operation!=='capture')||phase!=='active'||staged.used||!exact()||!recheck()||
          !img||!(img.full instanceof Uint8Array)||img.tick!==tick||img.frame!==frame||
          raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[id.roomId])?.world_tick!==frame)return false;
        const a=readActor(raw,id,frame,world);
        if(!a||!eq(img.full,a.full))return false;
        const expect=a.digest;
        staged.current=()=>exact()&&recheck()&&readActor(raw,id,frame,world)?.digest===expect;
        staged.used=true;return staged.current();
      },
      stageJournal(append,recheck){
        if(operation!=='turn'||phase!=='active'||staged.used||!turn||!exact()||!recheck()||
           append.receipt.command.action!==turn.action||append.receipt.command.ref!==turn.ref||
           append.receipt.command.attemptEpoch!==turn.attemptEpoch||append.receipt.evidence.frame!==frame)return false;
        staged.used=true;
        if(!native.casJournal(append.prior,append.next)||readOriginalWindShiftOrderJournal(raw,scope)?.raw!==append.next||
           !exact()||!recheck())return fail();
        staged.current=()=>exact()&&recheck()&&readOriginalWindShiftOrderJournal(raw,scope)?.raw===append.next;
        return staged.current();
      },
    });
    phaseRoot=token;roots.set(token,state);
    try{
      const result=fn(token);
      if(staged.used){if(result===null||result===false||staged.current?.()!==true)return fail();}
      else if((operation==='admit'||operation==='capture'||operation==='turn'&&result!==null)&&result!==false)return fail();
      if(!exact())return fail();
      return result;
    }finally{roots.delete(token);phaseRoot=null;}
  }
  const exactlyIdle=()=>!held&&!working&&!closed;
  return Object.freeze({file,db,raw,createWorld(){
    if(!exactlyIdle()||born||!(installingCurrent('idle')||coldCurrent('idle')))return null;
    born=createOriginalWindShiftOrderWorld(id.roomId);return born;
  },attachRoom(room:RoomRuntime,world:WorldSim){
    if(!exactlyIdle()||roomBound||worldBound||born!==world||!(installingCurrent('idle')||coldCurrent('idle')))return false;
    roomBound=room;worldBound=world;
    if(ownsRoom(room,world)&&empty()&&world.frame===0&&room.state.meta.tick===0)return true;
    roomBound=null;worldBound=null;return false;
  },install(fn:(r:OriginalWindShiftOrderRoot)=>boolean){
    const world=worldBound;
    if(cfg.mode!=='create'||!exactlyIdle()||!world||!openRoom()||!empty()||!installingCurrent('idle')||!selectionCurrent())return false;
    working=true;
    try{
      native.run('install',()=>{
        if(!installOriginalWindShiftOrderTerrain(raw,db,world,cfg.nowMs))return fail();
        installOriginalWindShiftOrderJournal(raw,scope);installOriginalWindShiftOrderIncumbents(raw,scope);
        if(root('install','active',installing,fn)!==true||!exactBase(raw,true)||!empty())return fail();
        change(installing,live);
      });
      if(!stamp(live,'idle')||!exactBase(raw,true)||!readOriginalWindShiftOrderTerrain(raw,id.roomId,0)||
         readOriginalWindShiftOrderJournal(raw,scope)?.state.seq!==0||!readOriginalWindShiftOrderIncumbents(raw,scope))return fail();
      h=live;return true;
    }catch{held=true;return false;}finally{working=false;}
  },resume(fn:(r:OriginalWindShiftOrderRoot)=>boolean){
    const before=h,world=worldBound,room=roomBound;
    if(!exactlyIdle()||!world||!room||!openRoom()||!empty()||before.state!=='terminal'||!coldCurrent('idle')||!selectionCurrent())return false;
    working=true;
    try{
      native.run('resume',()=>{
        if(!verifyPrior(raw,physical)||!restoreOriginalWindShiftOrderTerrain(raw,db,world,before.frame)||
           root('resume','active',before,fn)!==true||!exactBase(raw,true)||
           JSON.stringify(cutOf(raw,id,scope,before.frame,world))!==JSON.stringify(before.sections))return fail();
        change(before,live);
      });
      if(!stamp(live,'idle')||room.members.size!==1||room.members.get(id.ownerId)?.role!==RoomRole.OWNER||
         world.playerCount!==1||!world.physics.bodies.has(id.ownerId)||room.state.meta.tick!==before.tick||
         JSON.stringify(cutOf(raw,id,scope,before.frame,world))!==JSON.stringify(before.sections))return fail();
      h=live;admitted=true;return true;
    }catch{held=true;return false;}finally{working=false;}
  },mount(fn:(r:OriginalWindShiftOrderRoot)=>boolean){
    const world=worldBound;
    if(!exactlyIdle()||!world||mounted||!current('idle'))return false;
    working=true;
    try{
      const done=root('mount','idle',h,r=>mountOriginalWindShiftOrderIncumbents(raw,scope,world,current)&&fn(r)===true);
      if(!done)return fail();
      mounted=true;return true;
    }catch{held=true;return false;}finally{working=false;}
  },admit(fn:(r:OriginalWindShiftOrderRoot)=>boolean){
    const world=worldBound;
    if(!exactlyIdle()||!world||!mounted||admitted||!current('idle'))return false;
    working=true;
    try{
      native.run('admit',()=>{
        if(root('admit','active',h,fn)!==true||!readActor(raw,id,world.frame,world)||!exactBase(raw,true))return fail();
      });
      if(!current('idle')||!readActor(raw,id,world.frame,world)||!exactBase(raw,true))return fail();
      admitted=true;return true;
    }catch{held=true;return false;}finally{working=false;}
  },move<T>(fn:(r:OriginalWindShiftOrderRoot)=>T|null):T|null{
    if(!exactlyIdle()||!mounted||!admitted||!current('idle'))return null;
    working=true;
    try{return root('move','idle',h,fn);}
    catch{held=true;return null;}finally{working=false;}
  },turn<T>(command:WindShiftOrderCommand,actor:OriginalWindShiftOrderActorPin,fn:(r:OriginalWindShiftOrderRoot)=>T|null):T|null{
    const turn=parseWindShiftOrderCommand(command),room=roomBound,world=worldBound;
    if(!turn||!room||!world||!exactlyIdle()||!mounted||!admitted||!current('idle')||
       !isOriginalWindShiftOrderActorPin(actor,file,room,world,'idle'))return null;
    working=true;
    try{
      const result=native.run('turn',()=>root('turn','active',h,fn,turn,actor));
      if(!current('idle')||!isOriginalWindShiftOrderActorPin(actor,file,room,world,'idle'))return fail();
      if(result!==null&&readOriginalWindShiftOrderJournal(raw,scope)?.receipts.at(-1)?.command.ref!==turn.ref)return fail();
      return result;
    }catch{held=true;return null;}finally{working=false;}
  },capture(proof:OriginalWindShiftOrderNativeDrain,fn:(r:OriginalWindShiftOrderRoot)=>boolean){
    const world=worldBound,room=roomBound;
    const drained=()=>ownsOriginalWindShiftOrderNativeDrain(proof,file);
    if(!exactlyIdle()||!world||!room||!mounted||!admitted||!current('idle')||!drained())return false;
    const before=h;
    working=true;
    try{
      const after=native.run('capture',()=>{
        const sections=root('capture','active',before,r=>{
          const current=readOriginalWindShiftOrderActorRoot(r,'capture',room,world,raw,'active');
          if(!current||fn(r)!==true||!drained()||!readActor(raw,id,world.frame,world)||
             !captureOriginalWindShiftOrderIncumbents(raw,scope,world,()=>drained()&&current.current())||
             !current.current()||!captureOriginalWindShiftOrderTerrain(raw,db,world,current.nowMs))return fail();
          return cutOf(raw,id,scope,world.frame,world)??fail();
        });
        const data=Object.freeze({state:'terminal' as const,boot,frame:world.frame,tick:world.frame,sections});
        const head=Object.freeze({...data,checksum:headerHash(id,physical,data)});
        change(before,head);return head;
      });
      if(!stamp(after,'idle')||!drained()||JSON.stringify(cutOf(raw,id,scope,after.frame))!==JSON.stringify(after.sections))return fail();
      h=after;justCaptured=true;return true;
    }catch{held=true;return false;}finally{working=false;}
  },close():OriginalWindShiftOrderTerminalReceipt|null{
    if(!exactlyIdle()||!terminalConfirmed()||h.state!=='terminal')return null;
    try{
      const out=receipt(id,physical,h);
      if(native.close()!==true)return fail();
      closed=true;return out;
    }catch{held=true;return null;}
  }});
}

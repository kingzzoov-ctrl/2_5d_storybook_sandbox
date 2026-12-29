/** Existing native residents for the explicitly selected, separate own
 * Orchard cold file. This module does not install, migrate or save a row. */
import { createHash } from 'node:crypto';
import { hasOriginalNodeSqliteAdapter,isOriginalOrchardPrivateNativeRaw,readOriginalNodeSqliteNativeTransactionActive,
  R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER, SqliteDb } from '../db/driver.sqlite.ts';
import { ownsOriginalOrchardPrivateWorldRoot,readOriginalOrchardPrivateFile,
  type OriginalOrchardPrivateFile } from '../db/r2_original_orchard_private_file.ts';
import { R2_REGION_CONTENT_REVISION } from '../world/r2_production_regions.ts';
import { LIVING_WORLD_DDL, LIVING_WORLD_MIGRATION_NAME } from '../db/livingworld_schema.ts';
import { checksumOf, LIVING_WORLD_MIGRATION_VERSION } from '../db/repo.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import type { NpcDef } from '../npc/defs.ts';
import type { LivingWorldStore } from '../npc/livingworld_types.ts';
import { readBrain } from '../npc/npc_sim.ts';
import { R2_RESIDENT_ROLE_JOURNAL_DDL } from '../npc/r2_resident_role_runtime.ts';
import type { R2NativeResidentRoomScope } from '../npc/r2_native_resident_room_scope.ts';
import { BaseFluid, Elevation, packTile } from '../../../shared/types/tile.ts';
import { buildOrchardMillRaces, ORCHARD_CHAPTER, ORCHARD_MAP } from '../world/chapters/orchard_valley_scene.ts';
import type { OrchardObservationHost } from './r2_orchard_terraces.ts';
import { readOriginalOrchardAppointmentRows } from './r2_orchard_shifts.ts';
import { RoomRuntime } from './room.ts';
import { isNight as isNightAtClock } from '../wiring/components.ts';

export const ORIGINAL_ORCHARD_COLD_RESIDENT_EDITION='orchard-valley-own-local-cold@1';
type ResidentSelectedFile=Readonly<{
  file:OriginalOrchardPrivateFile; ownerId:string; nativeRoom:RoomRuntime;
}>;
type ResidentCutIdentity=ResidentSelectedFile&Readonly<{
  installation:string;
  frame:number;
  /** Additional Host phase check; it cannot replace authentic File A. */
  current(phase:'idle'|'active'):boolean;
}>;
export type OriginalOrchardColdResidents=ResidentCutIdentity&Readonly<{image:string}>;
type OriginalOrchardResidentCapture=ResidentCutIdentity&Readonly<{captureRoot:object}>;
export type OriginalOrchardResidentTerminal=Readonly<{
  file:OriginalOrchardPrivateFile; ownerId:string; room:RoomRuntime;
  /** Additional Host cut check; File A's actual active root is separate. */
  ownsCaptureRoot(root:object):boolean;
}>;

const sealTable='r2_orchard_native_roster_v1', regional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
const roles='r2_resident_role_journal_v1';
// These are the already persisted marker and identity formats. A future
// schema cannot quietly become a compatible cold room on name alone.
const savedRoots=[
  'CREATE TABLE '+regional+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT',
  `CREATE TABLE ${sealTable}(slot INTEGER PRIMARY KEY CHECK(slot=1),
      installation TEXT NOT NULL,room TEXT NOT NULL,defs TEXT NOT NULL) STRICT`,
  `CREATE TABLE r2_native_resident_room_scope_v1 (
      room_id TEXT PRIMARY KEY, world_namespace TEXT NOT NULL, content_revision TEXT NOT NULL,
      world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, region_key TEXT NOT NULL, map_version TEXT NOT NULL
    ) STRICT`,
  `CREATE TABLE r2_native_authored_roster_v1 (
      room_id TEXT PRIMARY KEY REFERENCES r2_native_resident_room_scope_v1(room_id),
      resident_count INTEGER NOT NULL CHECK(resident_count>=0)
    ) STRICT`,
  `CREATE TABLE r2_native_resident_id_reservation_v1 (
      npc_id TEXT PRIMARY KEY NOT NULL, room_id TEXT NOT NULL REFERENCES r2_native_authored_roster_v1(room_id)
    ) STRICT`,
  `CREATE INDEX r2_native_resident_id_reservation_room_v1
      ON r2_native_resident_id_reservation_v1(room_id,npc_id)`,
  R2_RESIDENT_ROLE_JOURNAL_DDL,
];
const autoIndexes=[
  ['npcs',1],['quests',1],['quest_escrow',1],['quest_escrow',2],['world_chronicle',1],['npc_genealogy',1],
  ['r2_native_resident_room_scope_v1',1],['r2_native_authored_roster_v1',1],['r2_native_resident_id_reservation_v1',1],
  [roles,1],
] as const;
const normalize=(s:string)=>s.replace(/\r\n/g,'\n').trim().replace(/;$/,'')
  .replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /,'CREATE $1 ');
const tableDefs=[...LIVING_WORLD_DDL.trim().split(';').filter(s=>s.trim()!==''),...savedRoots]
  .map(raw=>{
    const sql=normalize(raw), match=/^CREATE (TABLE|INDEX) (\w+)(?:\s+ON (\w+)\s*\()?/u.exec(sql);
    if(!match)throw Error('Unknown original Orchard resident schema definition');
    return {kind:match[1]!.toLowerCase(),name:match[2]!,table:match[3]??match[2]!,sql};
  });
const keyNames=[...new Set(tableDefs.flatMap(def=>[def.name,def.table]))];
const keys=keyNames.map(()=>'?').join(',');
const expectedObjects=[...tableDefs,...autoIndexes.map(([table,n])=>({
  kind:'index',name:'sqlite_autoindex_'+table+'_'+n,table,sql:null,
}))];
const token=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(v);
const validCount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const identityOrder=['r2-orchard-ferryman','r2-orchard-hezi','r2-orchard-laojiang'] as const;
type Def=Readonly<Pick<NpcDef,'id'|'name'|'home'>>;

// Canonical issued ORCHARD_FIRST_ROSTER @1: exact three original adult
// definitions, homes, original order and lines. No circular eager import
// of that roster's constructor, and no configurable new role population.
export const originalOrchardResidentRosterSeal=(seal:string):boolean=>
  createHash('sha256').update(seal).digest('hex')=== 'ab7acac321ab8a64baababab35c3d54ea410a6a80b0330d389c0e7719898fd31';

function selectedResidentFile<S>(host:OrchardObservationHost<S>,adapter:SqliteDb,
    scope:R2NativeResidentRoomScope,identity:ResidentSelectedFile){
  const {db,world,room,installation}=host,actual=identity.nativeRoom;
  const selected=readOriginalOrchardPrivateFile(identity.file);
  return selected&&selected.raw===db&&selected.installation===installation&&selected.ownerId===identity.ownerId&&
    selected.roomId===room&&selected.worldSaveId===scope.worldSaveId&&selected.saveEpoch===scope.saveEpoch&&
    scope.worldNamespace==='storybook-r2'&&scope.contentRevision===R2_REGION_CONTENT_REVISION&&
    scope.roomId===room&&scope.regionKey===ORCHARD_CHAPTER&&scope.mapVersion===ORCHARD_MAP&&
    hasOriginalNodeSqliteAdapter(db)&&isOriginalOrchardPrivateNativeRaw(db)&&
    SqliteDb.prototype.connection.call(adapter)===db&&Object.getPrototypeOf(actual)===RoomRuntime.prototype&&
    actual.db===adapter&&actual.worldSaveHost===world&&actual.id===room&&actual.state.roomId===room&&
    actual.ownerId===identity.ownerId&&world.roomId===room?selected:null;
}

/** Only the real new selected file can use the otherwise legacy roster
 * installer. Before Room pinning, the authentic installing header is valid
 * solely for a still unpublished original room at frame zero. */
export function originalOrchardResidentSelectedPhase<S>(host:OrchardObservationHost<S>,adapter:SqliteDb,
    scope:R2NativeResidentRoomScope,identity:ResidentSelectedFile,phase:'idle'|'active',
    kind:'installing'|'live'|'live-or-installing'='live'):boolean {
  try{
    const selected=selectedResidentFile(host,adapter,scope,identity),w=host.world,room=identity.nativeRoom;
    const native=()=>readOriginalNodeSqliteNativeTransactionActive(host.db)===(phase==='active')&&
      host.db.isTransactionActive?.()===(phase==='active');
    if(!selected||!native())return false;
    return (kind!=='installing'&&selected.ownsRoom(room,w)&&selected.current(phase)||
      kind!=='live'&&room.members.size===0&&w.playerCount===0&&w.physics.bodies.size===0&&w.frame===0&&
      selected.installingRoomCurrent(room,w,phase))&&native();
  }catch{return false;}
}

export function pinOriginalOrchardColdResidents<S>(host:OrchardObservationHost<S>,adapter:SqliteDb,
    scope:R2NativeResidentRoomScope,defs:readonly Def[],seal:string,cold:OriginalOrchardColdResidents){
  return pinExistingOriginalOrchardResidents(host,adapter,scope,defs,seal,cold,false);
}
export function pinOriginalOrchardTerminalResidents<S>(host:OrchardObservationHost<S>,adapter:SqliteDb,
    scope:R2NativeResidentRoomScope,defs:readonly Def[],seal:string,terminal:OriginalOrchardResidentCapture){
  return pinExistingOriginalOrchardResidents(host,adapter,scope,defs,seal,terminal,true);
}

function pinExistingOriginalOrchardResidents<S>(host:OrchardObservationHost<S>,adapter:SqliteDb,
    scope:R2NativeResidentRoomScope,defs:readonly Def[],seal:string,identity:OriginalOrchardColdResidents|OriginalOrchardResidentCapture,capture:boolean){
  const {db,world,room,installation}=host,{ownerId,frame}=identity;
  const selected=selectedResidentFile(host,adapter,scope,identity);
  if(!selected||!Object.isFrozen(identity)||!originalOrchardResidentRosterSeal(seal)||
     !selected.ownsRoom(identity.nativeRoom,world)||
     (capture?!('captureRoot' in identity):!('image' in identity)))return null;
  const branded=selected;
  function trustedCut(){
    return branded.ownsRoom(identity.nativeRoom,world)&&
      (capture?'captureRoot' in identity&&branded.current('active')&&
        ownsOriginalOrchardPrivateWorldRoot(identity.captureRoot,'capture',world,db):
        branded.terminalConfirmed());
  }
  const ids=defs.map(d=>d.id).sort(),{grid,fluid,physics}=world;
  const actualPhase=(active:boolean)=>readOriginalNodeSqliteNativeTransactionActive(db)===active&&db.isTransactionActive?.()===active;
  if(!token(ownerId)||!token(installation)||identity.installation!==installation||!validCount(frame)||
     scope.worldNamespace!=='storybook-r2'||scope.regionKey!==ORCHARD_CHAPTER||scope.mapVersion!==ORCHARD_MAP||
     scope.roomId!==room||ids.length!==identityOrder.length||ids.some((id,i)=>id!==identityOrder[i])||
     world.sizeCells!==48||world.worldSeed!==743||!world.terrainCollision||
     SqliteDb.prototype.connection.call(adapter)!==db||!actualPhase(capture)||!trustedCut())return null;
  const databases=()=>db.all('PRAGMA database_list',[]);
  const file=databases().find(r=>r.name==='main')?.file;
  const dataVersion=()=>db.get('PRAGMA main.data_version',[])?.data_version;
  const version=dataVersion();
  if(typeof file!=='string'||!file||file===':memory:'||!validCount(version))return null;
  const schema=()=>db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+
    'name COLLATE NOCASE IN ('+keys+') OR tbl_name COLLATE NOCASE IN ('+keys+') ORDER BY name COLLATE BINARY,type COLLATE BINARY',
    [...keyNames,...keyNames]);
  function physical(active:boolean){
    if(!actualPhase(active)||world.roomId!==room||world.grid!==grid||world.fluid!==fluid||world.physics!==physics||
       SqliteDb.prototype.connection.call(adapter)!==db||dataVersion()!==version||
       db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive'||
       db.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'||
       db.get('PRAGMA main.synchronous',[])?.synchronous!==2||
       db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||
       db.get('PRAGMA writable_schema',[])?.writable_schema!==0||
       db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0||
       db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)return false;
    const files=databases();
    return files.filter(r=>r.name==='main'&&r.file===file).length===1&&
      files.every(r=>r.name==='main'||r.name==='temp')&&actualPhase(active);
  }
  function markerAtCut(){
    if(!trustedCut())return false;
    const r=db.all('SELECT slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,state,frame,capsule '+
      'FROM main.'+R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER+' LIMIT 2',[]),row=r[0];
    if(r.length!==1||row?.slot!==1||row.edition!==ORIGINAL_ORCHARD_COLD_RESIDENT_EDITION||
       row.installation!==installation||row.owner_id!==ownerId||row.room_id!==room||
       row.world_save!==branded.worldSaveId||row.save_epoch!==branded.saveEpoch||row.binding_digest!==branded.bindingDigest)
      return false;
    if(capture)return row.state==='live'&&row.frame===null&&row.capsule===null&&trustedCut();
    // File A independently verifies the exact committed physical file,
    // header/checksum and complete terminal capsule. This lower reader must
    // attach only its resident section, never a caller-minted lookalike.
    if(!('image' in identity)||row.state!=='terminal'||row.frame!==frame||typeof row.capsule!=='string')return false;
    const cut:unknown=JSON.parse(row.capsule);
    return Array.isArray(cut)&&cut.length===8&&cut[0]===frame&&cut[5]===identity.image&&
      JSON.stringify(cut)===row.capsule&&trustedCut();
  }
  const phase=capture?'active':'idle';
  if(!identity.current(phase)||!physical(capture)||!markerAtCut()||!trustedCut())return null;
  const schemaVersion=()=>db.get('PRAGMA main.schema_version',[])?.schema_version;
  let nativeSchemaVersion=schemaVersion();
  const rows=schema(), schemaKey=JSON.stringify(rows);
  if(!validCount(nativeSchemaVersion)||schemaVersion()!==nativeSchemaVersion||rows.length!==expectedObjects.length||!expectedObjects.every(e=>rows.filter(r=>r.type===e.kind&&
     r.name===e.name&&r.tbl_name===e.table&&(typeof r.sql==='string'?normalize(r.sql):r.sql)===e.sql&&
     validCount(r.rootpage)&&r.rootpage>0).length===1))return null;
  const migration=()=>db.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version=? OR name=?',
    [LIVING_WORLD_MIGRATION_VERSION,LIVING_WORLD_MIGRATION_NAME]);
  const checksum=checksumOf(LIVING_WORLD_DDL), migrations=migration();
  if(migrations.length!==1||migrations[0]?.version!==LIVING_WORLD_MIGRATION_VERSION||
     migrations[0].name!==LIVING_WORLD_MIGRATION_NAME||migrations[0].checksum!==checksum)return null;

  function exactCurrentSchema(){
    const now=schemaVersion();
    if(!validCount(now))return false;
    if(now===nativeSchemaVersion)return true;
    if(JSON.stringify(schema())!==schemaKey||schemaVersion()!==now)return false;
    nativeSchemaVersion=now;
    return true;
  }
  function pinned(active:boolean){
    try{
      const trusted=()=>branded.ownsRoom(identity.nativeRoom,world)&&
        (branded.current(active?'active':'idle')||!capture&&!active&&branded.terminalConfirmed());
      if(!trusted()||!physical(active)||!exactCurrentSchema()||JSON.stringify(migration())!==JSON.stringify(migrations))return false;
      const owner=db.all('SELECT id FROM main.users LIMIT 2',[]);
      const roomRow=db.get('SELECT id,owner_id FROM main.rooms WHERE id=?',[room]);
      const marker=db.all('SELECT singleton,map_version FROM main.'+regional+' LIMIT 2',[]);
      const rosters=db.all('SELECT slot,installation,room,defs FROM main.'+sealTable+' LIMIT 2',[]);
      const pin=db.all('SELECT * FROM main.r2_native_resident_room_scope_v1 LIMIT 2',[]);
      const plans=db.all('SELECT * FROM main.r2_native_authored_roster_v1 LIMIT 2',[]);
      const reservations=db.all('SELECT npc_id,room_id FROM main.r2_native_resident_id_reservation_v1 ORDER BY npc_id LIMIT 4',[]);
      return owner.length===1&&owner[0]?.id===ownerId&&roomRow?.id===room&&roomRow.owner_id===ownerId&&
        marker.length===1&&marker[0]?.singleton===1&&marker[0].map_version===ORIGINAL_ORCHARD_COLD_RESIDENT_EDITION&&
        rosters.length===1&&rosters[0]?.slot===1&&rosters[0].installation===installation&&
        rosters[0].room===room&&rosters[0].defs===seal&&
        pin.length===1&&pin[0]?.room_id===room&&pin[0].world_namespace===scope.worldNamespace&&
        pin[0].content_revision===scope.contentRevision&&pin[0].world_save===scope.worldSaveId&&
        pin[0].save_epoch===scope.saveEpoch&&pin[0].region_key===scope.regionKey&&pin[0].map_version===scope.mapVersion&&
        plans.length===1&&plans[0]?.room_id===room&&plans[0].resident_count===ids.length&&reservations.length===ids.length&&
        reservations.every((r,i)=>r.npc_id===ids[i]&&r.room_id===room)&&physical(active)&&trusted();
    }catch{return false;}
  }

  const original=buildOrchardMillRaces(),{width,height}=original;
  const authoredTile=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<width&&y<height?
    original.tiles[y*width+x]:undefined;
  const originalDry=(x:number,y:number)=>{
    const t=authoredTile(x,y);
    return !!t&&t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===0;
  };
  const originalPacked=(x:number,y:number)=>{
    const t=authoredTile(x,y);
    return !!t&&grid.cellAt(x,y)===packTile(t);
  };
  const total=()=>db.get('SELECT total_changes() AS n',[])?.n;
  function atCut(){
    try{
      const n=total();
      return validCount(n)&&world.frame===frame&&
        (capture?world.playerCount===1&&physics.bodies.has(ownerId):world.playerCount===0&&physics.bodies.size===0)&&
        identity.current(phase)&&pinned(capture)&&markerAtCut()&&identity.current(phase)&&
        world.frame===frame&&total()===n;
    }catch{return false;}
  }
  const boot=()=>!capture&&atCut();
  const captured=()=>capture&&atCut();
  function readPeople(store:LivingWorldStore){
    try{
      const raw=db.all('SELECT * FROM main.npcs ORDER BY npc_id LIMIT 4',[]);
      if(raw.length!==ids.length||db.get('SELECT 1 FROM main.npc_genealogy LIMIT 1',[])!==undefined||
         db.get('SELECT 1 FROM main.npc_inventory LIMIT 1',[])!==undefined||
         db.get('SELECT 1 FROM main.npc_relations LIMIT 1',[])!==undefined)return null;
      const people=[];
      for(let i=0;i<raw.length;i++){
        const r=raw[i]!,d=defs.find(d=>d.id===ids[i]);
        if(!d||r.npc_id!==d.id||r.room_id!==room||r.name!==d.name||r.stage!=='ADULT'||
           !validCount(r.level)||r.level<1||!validCount(r.xp)||r.parents_json!=='[]'||r.traits_json!=='[]'||
           r.home_room_id!==null||typeof r.state_json!=='string'||r.state_json.length>4096)return null;
        const npc=store.getNpc(d.id), b=npc&&readBrain(npc.state), originalBrain=npc?.state.brain;
        if(!npc||npc.npcId!==d.id||npc.roomId!==room||npc.name!==d.name||npc.stage!=='ADULT'||
           !b||!originalBrain||typeof originalBrain!=='object'||Array.isArray(originalBrain)||Object.keys(npc.state).length!==1||
           Object.keys(originalBrain).length!==Object.keys(b).length||
           !Object.entries(b).every(([k,v])=>Object.hasOwn(originalBrain,k)&&Reflect.get(originalBrain,k)===v)||
           encodeOriginalLivingWorldNpcState(npc.state)!==r.state_json||
           b.homeX!==d.home.x+.5||b.homeY!==d.home.y+.5||
           b.x<.5||b.y<.5||b.x>width-.5||b.y>height-.5||
           !authoredTile(Math.floor(b.x),Math.floor(b.y)))return null;
        people.push({id:d.id,x:b.x,y:b.y});
      }
      return people;
    }catch{return null;}
  }
  function image(store:LivingWorldStore){
    try{
      if(!atCut()||readPeople(store)===null)return null;
      const raw=db.all('SELECT * FROM main.npcs ORDER BY npc_id LIMIT 4',[]);
      const shifts=readOriginalOrchardAppointmentRows(db,scope,frame);
      const hour=world.hourOfDay(),night=isNightAtClock(hour),weather=world.weather();
      if(!shifts||raw.length!==ids.length||!Number.isFinite(hour)||hour<0||hour>=24||typeof night!=='boolean')return null;
      const proof=createHash('sha256').update(JSON.stringify([schemaKey,migrations,seal,raw,shifts])).digest('hex');
      const value=JSON.stringify(['orchard-own-resident-cut@1',installation,room,ownerId,frame,hour,night,weather,proof]);
      return atCut()&&world.hourOfDay()===hour&&isNightAtClock(world.hourOfDay())===night&&world.weather()===weather?value:null;
    }catch{return null;}
  }
  return atCut()?Object.freeze({ownerId,boot,captured,pinned,readPeople,image,total,originalDry,originalPacked}):null;
}

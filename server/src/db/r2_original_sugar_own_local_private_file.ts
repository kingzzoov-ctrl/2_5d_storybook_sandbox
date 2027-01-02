import {randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import type {DynamicBody} from '../../../shared/types/physics.ts';
import {
  readOriginalSugarOwnLocalOwner,SUGAR_OWN_LOCAL_FORMAT,SUGAR_OWN_LOCAL_EDITION,
  parseOriginalSugarOwnLocalOwnerChoice,type OriginalSugarOwnLocalOwner,
} from '../auth/r2_original_sugar_own_local_owner.ts';
import {readSugarOwnLocalOperatorConstruction,type SugarOwnLocalOperatorConstruction} from '../net/r2_sugar_own_local_operator_selection.ts';
import {RoomRuntime} from '../net/room.ts';
import {captureSugarOwnLocalPlayer,inspectSugarOwnLocalPlayer,ownsSugarOwnLocalDrain,
  readSugarOwnLocalActorTurn,resumeSugarOwnLocalPlayer} from '../net/r2_original_sugar_own_local_private_actor.ts';
import {prepareSugarOwnLocalChapter,publishSugarOwnLocalChapter,stageSugarOwnLocalChapter,type SugarChapterCommit}
  from '../net/r2_original_sugar_own_local_work.ts';
import {installSugarOwnSlots,readSugarOwnBagCut,readSugarOwnSlotsCut} from '../net/r2_original_sugar_own_local_inventory.ts';
import {captureSugarOwnResidents,installSugarOwnResidents,mountSugarOwnResidents,readSugarOwnResidentsCut} from '../npc/r2_sugar_own_local_residents.ts';
import {captureSugarOwnExposure,mountSugarOwnExposure,parseSugarOwnExposure} from '../sim/r2_sugar_own_local_exposure.ts';
import {captureSugarOwnOven,installSugarOwnOven,mountSugarOwnOven,readSugarOwnOvenCut} from '../sim/r2_sugar_own_local_oven.ts';
import type {WorldSim} from '../sim/world_sim.ts';
import {newSugarOwnTerrainWorld,readSugarOwnTerrainCut,installSugarOwnTerrain,resumeSugarOwnTerrain,captureSugarOwnTerrain,
  type SugarTerrainCut} from '../world/r2_sugar_own_local_terrain.ts';
import {SUGAR_LANDING} from '../world/r2_sugar_own_local_layout.ts';
import {sugarId,sugarHash,sugarFrame,sugarUuid,isSugarLocalExposureAction,parseSugarLocalCommand,parseSugarLocalScope,
  type SugarLocalScope,type SugarLocalCommand} from '../quests/r2_original_sugar_own_local.ts';
import {lookupSugarOwnRequest,parseSugarOwnJournal,projectSugarOwnReceipt,sugarDigest,type SugarOwnJournal,
  type SugarOwnPublicReceipt} from './r2_original_sugar_own_local_journal.ts';
import {openOriginalSugarOwnLocalNativeRoot,isOriginalSugarOwnLocalNativeConnection,SqliteDb,
  readOriginalNodeSqliteNativeTransactionActive,R2_ORIGINAL_SUGAR_OWN_LOCAL_FILE_MARKER as MARKER,
  R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as REGIONAL,type SqlConnection} from './driver.sqlite.ts';
import {AccessMode,RoomStatus,createUser,savePlayerLedgers,observePlayerLedger,checksumOf,readSchemaSql,
  readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,ROOM_RUNTIME_MIGRATION_VERSION} from './repo.ts';
import {
  SUGAR_OWN_LOCAL_JOURNAL_TABLE as JOURNAL,SUGAR_OWN_LOCAL_JOURNAL_DDL as JOURNAL_DDL,
  SUGAR_OWN_LOCAL_SLOTS_TABLE as SLOTS,SUGAR_OWN_LOCAL_SLOTS_DDL as SLOTS_DDL,
  SUGAR_OWN_LOCAL_OVEN_TABLE as OVEN,SUGAR_OWN_LOCAL_OVEN_DDL as OVEN_DDL,
  SUGAR_OWN_LOCAL_RESIDENTS_TABLE as RESIDENTS,SUGAR_OWN_LOCAL_RESIDENTS_DDL as RESIDENTS_DDL,
  SUGAR_OWN_LOCAL_JOURNAL_EMPTY as EMPTY,
} from './r2_original_sugar_own_local_schema.ts';

type Physical=Readonly<{device:string;inode:string}>;
type Phase='idle'|'active';
type ActorOperation='chapter'|'native-exposure'|'move'|'chapter-read'|'admit'|'capture';
type Operation=ActorOperation|'install'|'resume';
type Header=Readonly<{state:'installing'|'live'|'terminal';boot:string;frame:number|null;capsule:string|null;checksum:string|null}>;
const ticketBrand:unique symbol=Symbol('Sugar actual physical selection');
const fileBrand:unique symbol=Symbol('Sugar file');
const rootBrand:unique symbol=Symbol('Sugar synchronous native root');
export type SugarOwnLocalDriverTicket=Readonly<{[ticketBrand]:true}>;
export type SugarOwnLocalDriverInput=Readonly<{path:string;mode:'create'|'reopen';owner:OriginalSugarOwnLocalOwner;
 installation:string;current():boolean;markTouched():boolean;readSelectedTerminal(raw:SqlConnection,physical:Physical):boolean;readCapturedTerminal(raw:SqlConnection,physical:Physical):boolean}>;
const tickets=new WeakMap<SugarOwnLocalDriverTicket,SugarOwnLocalDriverInput>();
export function consumeSugarOwnLocalDriverTicket(t:SugarOwnLocalDriverTicket,input:SugarOwnLocalDriverInput){
  if(tickets.get(t)!==input||!input.current()||!readOriginalSugarOwnLocalOwner(input.owner))return false;
  tickets.delete(t);return true;
}
export type SugarOwnLocalFile=Readonly<{[fileBrand]:true}>;
export type SugarOwnLocalRoot=Readonly<{[rootBrand]:true}>;
type FileView=Readonly<{file:SugarOwnLocalFile;raw:SqlConnection;db:SqliteDb;room:RoomRuntime;world:WorldSim;
 owner:OriginalSugarOwnLocalOwner;ownerId:string;roomId:string;worldSaveId:string;saveEpoch:string;installation:string;
 scope:SugarLocalScope;bindingDigest:string;current(phase:Phase):boolean;ready:boolean;hold():void}>;
export type SugarOwnLocalView=Readonly<{file:SugarOwnLocalFile;raw:SqlConnection;db:SqliteDb;room:RoomRuntime;world:WorldSim;
 ownerId:string;scope:SugarLocalScope;frame:number;tick:number;nowMs:number;phase:Phase;operation:Operation;
 seatRef:string|null;attemptEpoch:string|null;body:DynamicBody|undefined;chapterImage:SugarOwnJournal;current():boolean}>;
const files=new WeakMap<SugarOwnLocalFile,FileView>();
const roots=new WeakMap<SugarOwnLocalRoot,SugarOwnLocalView>();
export function readSugarOwnLocalFile(file:SugarOwnLocalFile):FileView|null{return files.get(file)??null;}
export function readSugarOwnLocalRoot(root:SugarOwnLocalRoot,raw:SqlConnection,phase:Phase):SugarOwnLocalView|null{
  const r=roots.get(root);return r?.raw===raw&&r.phase===phase&&r.current()?r:null;
}
export type SugarOwnLocalTerminalReceipt=Readonly<{format:typeof SUGAR_OWN_LOCAL_FORMAT;edition:typeof SUGAR_OWN_LOCAL_EDITION;
 roomId:string;worldSaveId:string;saveEpoch:string;installation:string;physicalDigest:string;frame:number;tick:number;checksum:string}>;
const receiptKeys=['format','edition','roomId','worldSaveId','saveEpoch','installation','physicalDigest','frame','tick','checksum'] as const;
export function parseSugarOwnLocalTerminalReceipt(x:unknown):SugarOwnLocalTerminalReceipt|null{
  try{
    if(!x||typeof x!=='object'||Array.isArray(x)||![Object.prototype,null].includes(Object.getPrototypeOf(x))||
      Reflect.ownKeys(x).length!==receiptKeys.length||!receiptKeys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(x,k)??{},'value')))return null;
    const v=x as Record<string,unknown>,identity=parseOriginalSugarOwnLocalOwnerChoice({
      format:v.format,edition:v.edition,roomId:v.roomId,worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch});
    if(!identity||!sugarUuid(v.installation)||!sugarHash(v.physicalDigest)||!sugarHash(v.checksum)||!sugarFrame(v.frame)||v.tick!==v.frame)return null;
    return Object.freeze({...identity,installation:v.installation,physicalDigest:v.physicalDigest,frame:v.frame,tick:v.frame,checksum:v.checksum});
  }catch{return null;}
}
const regionalDdl=()=> 'CREATE TABLE '+REGIONAL+' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const markerDdl=()=> 'CREATE TABLE '+MARKER+' (slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, installation TEXT NOT NULL,'+
 ' owner_id TEXT NOT NULL, room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, binding_digest TEXT NOT NULL,'+
 ' terrain_epoch TEXT NOT NULL, device TEXT NOT NULL, inode TEXT NOT NULL, state TEXT NOT NULL, boot TEXT NOT NULL,'+
 ' frame INTEGER, capsule TEXT, checksum TEXT,'+
 " CHECK((state IN ('installing','live') AND frame IS NULL AND capsule IS NULL AND checksum IS NULL) OR"+
 " (state='terminal' AND frame>=0 AND capsule IS NOT NULL AND checksum IS NOT NULL))) STRICT";
const selectedDdl=()=>Object.freeze([[REGIONAL,regionalDdl()],[MARKER,markerDdl()],[JOURNAL,JOURNAL_DDL],
  [SLOTS,SLOTS_DDL],[OVEN,OVEN_DDL],[RESIDENTS,RESIDENTS_DDL]] as const);
const CLOCK_PRAGMAS=['PRAGMA journal_mode = WAL;','PRAGMA synchronous = NORMAL;','PRAGMA foreign_keys = ON;',
 'PRAGMA busy_timeout = 5000;','PRAGMA temp_store = MEMORY;','PRAGMA cache_size = -16000;'].join('\n');
const strip=(x:string)=>x.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace(/^CREATE (TABLE|VIEW|TRIGGER|INDEX) IF NOT EXISTS /,'CREATE $1 ');
const fail=():never=>{throw Error('Sugar selected exact native file source could not be preserved');};
const validNow=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
function catalogFor(parts:readonly string[]){
  const a=new Map<string,readonly [string,string,string|null]>();
  for(const t0 of parts){
    const t=t0.replace(/\r\n/g,'\n'),all=[...t.matchAll(/^CREATE (TABLE|INDEX|VIEW|TRIGGER) IF NOT EXISTS ([a-z0-9_]+)\b/gm)];
    for(const [i,m] of all.entries()){
      const type=m[1]!.toLowerCase(),name=m[2]!,piece=t.slice(m.index,all[i+1]?.index??t.length);
      const end=(type==='trigger'?/^END;$/m:/^(?![ \t]*--)[^\n]*;[ \t]*$/m).exec(piece);
      if(!end||a.has(name))return fail();
      const sql=strip(piece.slice(0,end.index+end[0].length));
      const table=type==='index'||type==='trigger'?/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]:name;
      if(!table)return fail();
      a.set(name,[type,table,sql]);
    }
  }
  for(const table of ['schema_migrations','users','rooms','user_sessions','room_players','ai_alchemy_recipes','ai_item_instances',
    'room_systems_state','room_world_state','room_runtime_state','player_equipment_state'])a.set('sqlite_autoindex_'+table+'_1',['index',table,null]);
  a.set('sqlite_sequence',['table','sqlite_sequence','CREATE TABLE sqlite_sequence(name,seq)']);
  if(a.size!==37)return fail();
  for(const [name,sql] of selectedDdl()){if(a.has(name))return fail();a.set(name,['table',name,sql]);}
  return a;
}
function catalogImage(raw:SqlConnection,expected:ReturnType<typeof catalogFor>){
  const rows=raw.all('SELECT name,type,tbl_name,sql,rootpage FROM main.sqlite_schema ORDER BY name LIMIT ?',[expected.size+1]);
  if(rows.length!==expected.size)return null;
  const seen=new Set<string>();
  for(const v of rows){
    if(typeof v.name!=='string'||seen.has(v.name))return null;
    const a=expected.get(v.name);
    if(!a||v.type!==a[0]||v.tbl_name!==a[1]||v.sql!==a[2]||!validNow(v.rootpage)||
      ((a[0]==='table'||a[0]==='index')!==(v.rootpage>0)))return null;
    seen.add(v.name);
  }
  return sugarDigest(['sugar-native-catalog@1',rows.map(v=>[v.name,v.type,v.tbl_name,v.sql,v.rootpage])]);
}
const capturedTables=()=>Object.freeze(['schema_migrations','users','rooms','room_players','room_chunks','room_chunk_roofs','room_world_state',
  'room_runtime_state','room_systems_state','player_equipment_state','room_events','sqlite_sequence',JOURNAL,SLOTS,OVEN,RESIDENTS,REGIONAL]);
function actualRows(raw:SqlConnection){
  const v=capturedTables().map(table=>{
    const rows=raw.all('SELECT * FROM main.'+table+' LIMIT 65',[]);
    if(rows.length>64)return fail();
    return rows.map(r=>JSON.stringify(Object.keys(r).sort().map(k=>{
      const v=r[k];
      if(v instanceof Uint8Array)return [k,'blob',Buffer.from(v).toString('base64')];
      if(v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v))return [k,'scalar',v];
      return fail();
    }))).sort();
  });
  for(const n of ['ai_alchemy_recipes','ai_item_instances','user_sessions']){
    if(raw.get('SELECT 1 FROM main.'+n+' LIMIT 1',[])!==undefined)return fail();
  }
  return sugarDigest(['sugar-native-complete-file@1',v]);
}
const exactPhysical=(p:Physical)=>sugarDigest(['sugar-native-inode@1',p.device,p.inode]);
const readScopeJournal=(raw:SqlConnection,s:SugarLocalScope)=>{
  const all=raw.all('SELECT slot,world_save,save_epoch,owner_id,installation,room_id,terrain_epoch,body FROM main.'+JOURNAL+' LIMIT 2',[]);
  const x=all[0];
  return all.length===1&&x?.slot===1&&x.world_save===s.worldSaveId&&x.save_epoch===s.saveEpoch&&x.owner_id===s.ownerId&&
    x.installation===s.installation&&x.room_id===s.roomId&&x.terrain_epoch===s.terrainEpochRef?parseSugarOwnJournal(s,x.body):null;
};
type Genesis=Readonly<{terrain:SugarTerrainCut;oven:string;slots:string;npcs:string}>;
type Cold=Readonly<{header:Header;image:SugarOwnJournal;terrain:SugarTerrainCut;oven:string;slots:string;
 npcs:string;exposure:string;player:string}>;
const notRun=Object.freeze({status:'not-run' as const}),unknown=Object.freeze({status:'unknown' as const});
type Result=typeof notRun|typeof unknown|Readonly<{status:'historical'|'committed';receipt:SugarOwnPublicReceipt}>|
 Readonly<{status:'native-committed';ref:string;attemptEpoch:string}>;
export async function selectSugarOwnLocalFile(mark:SugarOwnLocalOperatorConstruction,clock:Readonly<{nowMs():number}>){
  const selected=readSugarOwnLocalOperatorConstruction(mark),capability=selected?.owner,observed=capability&&readOriginalSugarOwnLocalOwner(capability);
  if(!selected||!capability||!observed||!selected.current())return fail();
  const control=selected,owner=capability,source=observed;
  const choice=control.choice,now=clock.nowMs(),installation=choice.mode==='create'?randomUUID():choice.previousTerminal.installation;
  if(!validNow(now)||!sugarUuid(installation))return fail();
  const base=readSchemaSql(),core=base.replace(/\r\n/g,'\n'),
    sourceSql=[base,readRoomSystemsSql(),readWorldPersistenceSql(),readRoomRuntimeSql()] as const;
  if(core.split(CLOCK_PRAGMAS).length!==2)return fail();
  const catalog=catalogFor(sourceSql);
  const migrations=[
    [MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,checksumOf(sourceSql[0])],
    [ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,checksumOf(sourceSql[1])],
    [WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,checksumOf(sourceSql[2])],
    [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,checksumOf(sourceSql[3])],
  ] as const;
  const sameOwner=()=>readOriginalSugarOwnLocalOwner(owner)===source;
  function selectedScope(p:Physical){
    return parseSugarLocalScope({worldSaveId:source.worldSaveId,saveEpoch:source.saveEpoch,ownerId:source.ownerId,
      installation,roomId:source.roomId,terrainEpochRef:sugarDigest(['sugar-native-terrain@1',source.edition,source.map,source.scope,installation,exactPhysical(p)])})??fail();
  }
  function checksum(s:SugarLocalScope,p:Physical,h:Header){
    return sugarDigest(['sugar-native-terminal@1',source.edition,source.format,source.map,source.bindingDigest,s,exactPhysical(p),
      h.boot,h.frame,h.capsule]);
  }
  function readHeader(raw:SqlConnection,s:SugarLocalScope,p:Physical):Header|null{
    const tag=raw.all('SELECT singleton,map_version FROM main.'+REGIONAL+' LIMIT 2',[]),
      row=raw.all('SELECT * FROM main.'+MARKER+' LIMIT 2',[]),h=row[0];
    if(tag.length!==1||tag[0]?.singleton!==1||tag[0]?.map_version!==source.edition||row.length!==1||!h||h.slot!==1||
      h.edition!==source.edition||h.installation!==s.installation||h.owner_id!==s.ownerId||h.room_id!==s.roomId||
      h.world_save!==s.worldSaveId||h.save_epoch!==s.saveEpoch||h.binding_digest!==source.bindingDigest||
      h.terrain_epoch!==s.terrainEpochRef||h.device!==p.device||h.inode!==p.inode||!sugarUuid(h.boot))return null;
    const fields={boot:h.boot,frame:h.frame,capsule:h.capsule,checksum:h.checksum};
    if(h.state==='live'||h.state==='installing')return h.frame===null&&h.capsule===null&&h.checksum===null?
      Object.freeze({state:h.state,boot:h.boot,frame:null,capsule:null,checksum:null}):null;
    if(h.state!=='terminal'||!sugarFrame(h.frame)||typeof h.capsule!=='string'||h.capsule.length>262144||!sugarHash(h.checksum))return null;
    const v:Header=Object.freeze({...fields,state:'terminal',frame:h.frame,capsule:h.capsule,checksum:h.checksum});
    return checksum(s,p,v)===h.checksum?v:null;
  }
  function cold(raw:SqlConnection,p:Physical,requirePrior:boolean):Cold|null{
    try{
      const sc=selectedScope(p),h=readHeader(raw,sc,p),cat=catalogImage(raw,catalog);
      if(h?.state!=='terminal'||h.frame===null||h.capsule===null||h.checksum===null||!cat)return null;
      if(requirePrior&&(choice.mode!=='reopen'||choice.previousTerminal.checksum!==h.checksum||choice.previousTerminal.frame!==h.frame||
        choice.previousTerminal.physicalDigest!==exactPhysical(p)))return null;
      const m=raw.all('SELECT version,name,checksum FROM main.schema_migrations ORDER BY version',[]);
      if(m.length!==migrations.length||!migrations.every(([v,n,c],i)=>m[i]?.version===v&&m[i]?.name===n&&m[i]?.checksum===c))return null;
      const j=readScopeJournal(raw,sc),v=JSON.parse(h.capsule);
      if(!j||j.state.frame>h.frame||!Array.isArray(v)||v.length!==9||JSON.stringify(v)!==h.capsule||v[0]!==cat||v[1]!==actualRows(raw)||
        v[2]!==j.digest||typeof v[7]!=='string'||typeof v[8]!=='string')return null;
      const terrain=readSugarOwnTerrainCut(raw,sc.roomId,j),slots=readSugarOwnSlotsCut(raw,j),oven=readSugarOwnOvenCut(raw,j),
        npcs=readSugarOwnResidentsCut(raw,sc),player=inspectSugarOwnLocalPlayer(raw,sc,h.frame),bag=readSugarOwnBagCut(raw,j);
      if(!terrain||terrain.frame!==h.frame||terrain.digest!==v[3]||!slots||slots!==v[4]||!oven||oven!==v[5]||!npcs||npcs!==v[6]||
        !bag||player===null||player!==v[7]||!parseSugarOwnExposure(v[8],j,h.frame))return null;
      return Object.freeze({header:h,image:j,terrain,slots,oven,npcs,player,exposure:v[8]});
    }catch{return null;}
  }
  const input=Object.freeze({path:choice.path,mode:choice.mode,owner,installation,
    current:()=>control.current()&&sameOwner(),markTouched:()=>control.markTouched(),
    readSelectedTerminal:(raw:SqlConnection,p:Physical)=>cold(raw,p,true)!==null,
    readCapturedTerminal:(raw:SqlConnection,p:Physical)=>cold(raw,p,false)!==null});
  const ticket=Object.freeze({[ticketBrand]:true as const});
  tickets.set(ticket,input);
  let native:Awaited<ReturnType<typeof openOriginalSugarOwnLocalNativeRoot>>;
  try{native=await openOriginalSugarOwnLocalNativeRoot(input,ticket);}finally{tickets.delete(ticket);}
  if(!sameOwner()||!control.current()||!native.current(false))return fail();
  const {raw,db,physical}=native,scope=selectedScope(physical),file=Object.freeze({[fileBrand]:true as const}),
    world=newSugarOwnTerrainWorld(scope.roomId);
  let h:Header|null=null,room:RoomRuntime,ready=false,held=false,closed=false,working=false;
  const boot=randomUUID();
  const thaw=Object.freeze({state:'live' as const,boot,frame:null,capsule:null,checksum:null});
  const makeRoom=()=>new RoomRuntime({roomId:scope.roomId,ownerId:scope.ownerId,clock,host:world,maxPlayers:1,
    accessMode:AccessMode.PUBLIC,worldSeed:751,spawnOrigin:{x:SUGAR_LANDING[0],y:SUGAR_LANDING[1]}},db);
  function sameHeader(a:Header|null,b:Header|null){return a!==null&&b!==null&&a.state===b.state&&a.boot===b.boot&&a.frame===b.frame&&a.capsule===b.capsule&&a.checksum===b.checksum;}
  const usable=(phase:Phase)=>!held&&!closed&&sameOwner()&&native.current(phase==='active')&&isOriginalSugarOwnLocalNativeConnection(raw)&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===(phase==='active')&&(!ready?control.current():true);
  function current(phase:Phase){return usable(phase)&&sameHeader(h,readHeader(raw,scope,physical));}
  function hold(){held=true;ready=false;}
  function expose(){
    const view:FileView=Object.freeze({file,raw,db,room,world,owner,ownerId:scope.ownerId,roomId:scope.roomId,worldSaveId:scope.worldSaveId,
      saveEpoch:scope.saveEpoch,installation,scope,bindingDigest:source.bindingDigest,current,
      get ready(){return ready&&!held&&!closed;},hold});
    files.set(file,view);
  }
  function swap(prior:Header,next:Header){
    return raw.run('UPDATE main.'+MARKER+' SET state=?,boot=?,frame=?,capsule=?,checksum=? WHERE slot=1 AND state=? AND boot=? '+
      'AND frame IS ? AND capsule IS ? AND checksum IS ?',
      [next.state,next.boot,next.frame,next.capsule,next.checksum,prior.state,prior.boot,prior.frame,prior.capsule,prior.checksum]).changes===1&&
      sameHeader(next,readHeader(raw,scope,physical));
  }
  function within<T>(operation:Operation,phase:Phase,i:SugarOwnJournal,actor:ReturnType<typeof readSugarOwnLocalActorTurn>,
      fn:(r:SugarOwnLocalRoot)=>T,expectedResumeFrame?:number):T{
    const token=Object.freeze({[rootBrand]:true as const}),first=world.frame,ts=clock.nowMs();
    if(!validNow(ts)||!current(phase))return fail();
    const now=()=>current(phase)&&(actor===null?control.current():actor.current())&&
      (operation==='move'?world.frame===first||world.frame===first+1:operation==='resume'?world.frame===first||world.frame===expectedResumeFrame:world.frame===first);
    const view:SugarOwnLocalView=Object.freeze({file,raw,db,room,world,ownerId:scope.ownerId,scope,
      get frame(){return world.frame;},get tick(){return operation==='resume'?world.frame:room.state.meta.tick;},
      nowMs:ts,phase,operation,seatRef:actor?.seatRef??null,attemptEpoch:actor?.seatRef??null,
      get body(){return world.physics.bodies.get(scope.ownerId);},chapterImage:i,current:now});
    if(!now())return fail();
    roots.set(token,view);
    try{return fn(token);}finally{roots.delete(token);}
  }
  let genesis:Genesis,exposure:string|null=null;
  try{
    if(choice.mode==='create'){
      const installing:Header=Object.freeze({...thaw,state:'installing'});
      genesis=native.run('install',()=>{
        if(raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)return fail();
        raw.exec(core.replace(CLOCK_PRAGMAS,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,checksum:migrations[0][2],applied_at:now});
        createUser(db,{id:scope.ownerId,displayName:choice.displayName,nowMs:now});
        const empty=savePlayerLedgers(db,new Map([[scope.ownerId,{counts:new Map<number,number>(),total:0}]]),now);
        if(empty.saved!==1||empty.rows!==1||empty.skipped||empty.dropped||observePlayerLedger(db,scope.ownerId).kind!=='canonical-empty'||
          !migrateRoomSystems(db,now).applied||!migrateWorldPersistence(db,now).applied||!migrateRoomRuntime(db,now).applied)return fail();
        for(const [,ddl] of selectedDdl())raw.exec(ddl.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(raw.run('INSERT INTO main.'+REGIONAL+' VALUES(1,?)',[source.edition]).changes!==1||
          raw.run('INSERT INTO main.'+MARKER+' VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)',
            [source.edition,installation,scope.ownerId,scope.roomId,scope.worldSaveId,scope.saveEpoch,source.bindingDigest,
             scope.terrainEpochRef,physical.device,physical.inode,'installing',boot]).changes!==1||
          raw.run('INSERT INTO main.'+JOURNAL+' VALUES(1,?,?,?,?,?,?,?)',
            [scope.worldSaveId,scope.saveEpoch,scope.ownerId,installation,scope.roomId,scope.terrainEpochRef,EMPTY]).changes!==1)return fail();
        h=installing;room=makeRoom();expose();
        if(raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
          [RoomStatus.CLOSED,scope.roomId,scope.ownerId,RoomStatus.OPEN]).changes!==1||catalogImage(raw,catalog)===null)return fail();
        const j=readScopeJournal(raw,scope);if(!j||j.raw!==EMPTY)return fail();
        const cut=within('install','active',j,null,r=>{
          const terrain=installSugarOwnTerrain(r,raw),npcs=installSugarOwnResidents(r,raw),
            slots=installSugarOwnSlots(r,raw),oven=installSugarOwnOven(r,raw);
          if(!readSugarOwnBagCut(raw,j))return fail();
          return Object.freeze({terrain,npcs,slots,oven});
        });
        if(!swap(installing,thaw))return fail();
        return cut;
      });
    }else{
      const z=cold(raw,physical,true);if(!z)return fail();
      h=z.header;room=makeRoom();expose();
      if(!cold(raw,physical,true))return fail();
      native.run('resume',()=>{
        if(cold(raw,physical,true)?.header.checksum!==z.header.checksum)return fail();
        const ok=within('resume','active',z.image,null,r=>resumeSugarOwnTerrain(r,raw,z.terrain)&&
          resumeSugarOwnLocalPlayer(r,room,world,raw,z.player),z.terrain.frame);
        if(!ok||!swap(z.header,thaw))return fail();
      });
      genesis=z;exposure=z.exposure;
    }
    h=thaw;
    const installed=readScopeJournal(raw,scope);
    if(!installed||!current('idle')||!within(choice.mode==='create'?'install':'resume','idle',installed,null,r=>
      mountSugarOwnResidents(r,raw,genesis.npcs)&&mountSugarOwnOven(r,raw,genesis.oven)&&mountSugarOwnExposure(r,raw,exposure),world.frame))return fail();
    ready=true;
  }catch(e){hold();throw e;}
  const readTurn=<T,>(op:'move'|'chapter-read',proof:()=>boolean,work:(r:SugarOwnLocalRoot)=>T):T|null=>{
    const a=readSugarOwnLocalActorTurn(proof,file,op);
    if(!a||!ready||working||!current('idle'))return null;
    working=true;
    try{
      const i=readScopeJournal(raw,scope);if(!i)return null;
      return within(op,'idle',i,a,work);
    }finally{working=false;}
  };
  function lookupChapter(input:SugarLocalCommand,proof:()=>boolean):Result{
    const cmd=parseSugarLocalCommand(input),a=readSugarOwnLocalActorTurn(proof,file,'chapter-read');
    if(!cmd||!a||isSugarLocalExposureAction(cmd.action)||working)return unknown;
    // A held HOT publish cannot reacquire a mutation, but the original
    // positively committed durable request may still be independently read
    // by this exact current owner on the same genuine native idle lease.
    // An unknown native transaction/path or non-live marker remains held.
    const historicalIdle=()=>!closed&&sameOwner()&&h?.state==='live'&&a.current()&&native.current(false)&&
      isOriginalSugarOwnLocalNativeConnection(raw)&&readOriginalNodeSqliteNativeTransactionActive(raw)===false&&
      sameHeader(h,readHeader(raw,scope,physical));
    try{
      if(held?!historicalIdle():!ready||!current('idle'))return unknown;
      const i=readScopeJournal(raw,scope);
      if(!i||!a.current())return unknown;
      const found=lookupSugarOwnRequest(i,cmd);
      if(held){
        const terrain=readSugarOwnTerrainCut(raw,scope.roomId,i);
        if(found.status!=='committed'||!terrain||terrain.frame>world.frame||i.state.frame>world.frame||
          !readSugarOwnBagCut(raw,i)||!readSugarOwnSlotsCut(raw,i)||!readSugarOwnOvenCut(raw,i)||
          readSugarOwnResidentsCut(raw,scope)!==genesis.npcs||!catalogImage(raw,catalog)||!historicalIdle()||
          readScopeJournal(raw,scope)?.raw!==i.raw)return unknown;
      }
      const receipt=found.status==='committed'?projectSugarOwnReceipt(i,cmd):null;
      return receipt?Object.freeze({status:'historical',receipt}):
        !held&&found.status==='missing'&&cmd.attemptEpoch===a.seatRef&&current('idle')?notRun:unknown;
    }catch{return unknown;}
  }
  function runChapter(input:SugarLocalCommand,proof:()=>boolean):Result{
    const cmd=parseSugarLocalCommand(input);
    if(!cmd||!ready||working||!current('idle'))return notRun;
    const operation=isSugarLocalExposureAction(cmd.action)?'native-exposure':'chapter',a=readSugarOwnLocalActorTurn(proof,file,operation);
    if(!a||cmd.attemptEpoch!==a.seatRef)return notRun;
    // The native exposure object is itself nominal. Parsing proves values but
    // run forwards the caller's exact frozen object to its native witness.
    const c=operation==='native-exposure'?input:cmd;
    const i=readScopeJournal(raw,scope);if(!i)return unknown;
    const old=lookupSugarOwnRequest(i,c);
    if(old.status!=='missing'){
      const receipt=projectSugarOwnReceipt(i,c);
      return receipt?Object.freeze({status:'historical',receipt}):unknown;
    }
    working=true;
    let staged:SugarChapterCommit|null=null;
    try{
      staged=native.run(operation,()=>within(operation,'active',i,a,r=>{
        const exact=prepareSugarOwnLocalChapter(r,raw,c);
        if(!exact)return null;
        return stageSugarOwnLocalChapter(r,raw,c,exact,{
          withStage:native.withStage,journal:(_v,b,n,c,e)=>native.casJournal(scope,b,n,c,e),
        });
      }));
      const confirmed=readScopeJournal(raw,scope);
      if(staged===null)return confirmed?.raw===i.raw&&current('idle')&&a.current()?notRun:unknown;
      if(!confirmed||confirmed.raw!==staged.image.raw||!current('idle')||!a.current()||
         !within(operation,'idle',confirmed,a,r=>publishSugarOwnLocalChapter(r,raw,staged!)))return fail();
      if(operation==='native-exposure')return Object.freeze({status:'native-committed',ref:c.ref,attemptEpoch:c.attemptEpoch});
      const receipt=projectSugarOwnReceipt(confirmed,c);
      return receipt?Object.freeze({status:'committed',receipt}):fail();
    }catch{hold();return unknown;}finally{working=false;}
  }
  function runAdmit(proof:()=>boolean,work:(r:SugarOwnLocalRoot)=>boolean){
    const a=readSugarOwnLocalActorTurn(proof,file,'admit'),j=readScopeJournal(raw,scope);
    if(!a||!j||j.raw!==EMPTY||!ready||working||!current('idle')||world.frame!==0||world.playerCount!==0||room.members.size!==0)return false;
    working=true;
    try{
      const admitted=()=>world.playerCount===1&&room.members.size===1;
      native.run('admit',()=>within('admit','active',j,a,r=>{if(!work(r)||world.playerCount!==1)return fail();}));
      return current('idle')&&a.current()&&admitted();
    }catch{hold();return false;}finally{working=false;}
  }
  function captureAfterDrain(drain:unknown,proof:()=>boolean):SugarOwnLocalTerminalReceipt|null{
    const a=readSugarOwnLocalActorTurn(proof,file,'capture'),j=readScopeJournal(raw,scope),old=h;
    if(!a||!j||!old||old.state!=='live'||!ready||working||!current('idle')||!ownsSugarOwnLocalDrain(drain,proof,file))return null;
    working=true;
    try{
      const terminal=native.run('capture',()=>within('capture','active',j,a,r=>{
        if(!ownsSugarOwnLocalDrain(drain,proof,file))return fail();
        const player=captureSugarOwnLocalPlayer(r,room,world,raw),terrain=captureSugarOwnTerrain(r,raw),
          oven=captureSugarOwnOven(r,raw),npcs=captureSugarOwnResidents(r,raw),x=captureSugarOwnExposure(r,raw),
          slots=readSugarOwnSlotsCut(raw,j),cat=catalogImage(raw,catalog),bag=readSugarOwnBagCut(raw,j);
        if(!player||!cat||!slots||!bag||!ownsSugarOwnLocalDrain(drain,proof,file))return fail();
        const unsigned:Header=Object.freeze({state:'terminal',boot,frame:world.frame,
          capsule:JSON.stringify([cat,actualRows(raw),j.digest,terrain.digest,slots,oven,npcs,player,x]),checksum:null});
        const sealed=Object.freeze({...unsigned,checksum:checksum(scope,physical,unsigned)});
        return swap(old,sealed)&&cold(raw,physical,false)?.header.checksum===sealed.checksum?sealed:fail();
      }));
      h=terminal;
      if(!current('idle')||!ownsSugarOwnLocalDrain(drain,proof,file)||cold(raw,physical,false)?.header.checksum!==terminal.checksum)return fail();
      const receipt=parseSugarOwnLocalTerminalReceipt({format:source.format,edition:source.edition,roomId:scope.roomId,worldSaveId:scope.worldSaveId,
        saveEpoch:scope.saveEpoch,installation,physicalDigest:exactPhysical(physical),frame:terminal.frame,tick:terminal.frame,checksum:terminal.checksum});
      if(!receipt)return fail();
      native.close();closed=true;ready=false;return receipt;
    }catch{hold();return null;}finally{working=false;}
  }
  return Object.freeze({file,room:room!,world,raw,readTurn,lookupChapter,runChapter,runAdmit,captureAfterDrain});
}

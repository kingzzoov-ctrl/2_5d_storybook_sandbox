/** Private first installation only. This file carries no residents, reader,
 * appointment, schedule or ordinary loader. The native host supplies all authority. */
import { R2_PRIVATE_DAWN_RESIDENTS_EDITION, SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import { migrateLivingWorld, LIVING_WORLD_DDL, LIVING_WORLD_TABLE_NAMES } from '../db/livingworld_schema.ts';
import { createSqliteLivingWorldStore, isSqliteLivingWorldStoreOf } from '../db/livingworld_sqlite_store.ts';
import { RoomStatus } from '../db/repo.ts';
import type { NpcDef } from '../npc/defs.ts';
import type { NpcRow } from '../npc/livingworld_types.ts';
import { bindNativeNpcPresence, createNpcLive } from '../npc/npc_live.ts';
import { readBrain, seedNpcsFromDefs } from '../npc/npc_sim.ts';
import { matchesR2NativeResidentDefs, pinR2NativeResidentRoom, type R2NativeResidentRoomScope }
  from '../npc/r2_native_resident_room_scope.ts';
import { WorldSim, mulberry32 } from '../sim/world_sim.ts';
import { BaseFluid, Elevation, packTile } from '../../../shared/types/tile.ts';
import { buildDawnTownScene, DAWN_TOWN_CHAPTER, DAWN_TOWN_NODES, DAWN_TOWN_SITES, DAWN_TOWN_VERSION }
  from '../world/chapters/dawn_town_scene.ts';
import type { RoomRuntime } from './room.ts';

export const DAWN_NATIVE_RESIDENTS_EDITION=R2_PRIVATE_DAWN_RESIDENTS_EDITION;
type Adult = Readonly<Pick<NpcDef,'id'|'name'|'lines'> & {
  home:Readonly<{x:number;y:number}>; origin:'new-adult';
}>;
export type DawnNativeRoster = Readonly<{revision:string;adults:readonly Adult[]}>;
const defined=new WeakSet<DawnNativeRoster>();
// Identity-only projection of #843 dawn-first-cast@2-author. Not a loader.
const firstCast = [
  { id:"r2-dawn-town-aling", name:"阿岭", x:8, y:14, lines:[
    "早。先看桶沿，别急着看牌。",
    "春天的石缝最先绿，井绳反倒总是最先旧。",
    "我这儿只记自己见过的。别人告诉你的，当作线索就好。",
    "今天哪班接得了，先看公所牌。",
  ] },
  { id:"r2-dawn-town-asun", name:"阿榫", x:8, y:7, lines:[
    "摸摸这面，顺着木纹走才不扎手。",
    "灯穗拿来的罩框，坏的总是朝风那一角。",
    "刨刀这会儿在响，站靠外一格，听得清。",
    "邮台在东边。没看清木纹，就不下刨。",
  ] },
  { id:"r2-dawn-town-geshao", name:"鸽哨", x:27, y:7, lines:[
    "邮笺先折一道，沿路簌簌响的是树叶，不是催你。",
    "东边这一街灯还没亮，牌却一直在。",
    "外圈投递牌在南边。走到路拐弯，别跟着鸽子走。",
    "阿岭认得旧折痕，我认得回来的脚步。",
  ] },
  { id:"r2-dawn-town-dengsui", name:"灯穗", x:27, y:18, lines:[
    "擦灯罩，我总先擦朝家的那一面。",
    "灯亮是在叫人回去，不是叫人赶路。",
    "灯看完得回西门收折页。灯底下没有捷径。",
    "晚一点也行，路还在原处。",
  ] },
] as const;
const seed=6147;
const receipt='r2_dawn_native_roster_v1';
const ordinaryBirthArchive='npc_ordinary_born_archive_v1';
const pinTables=['r2_native_resident_room_scope_v1','r2_native_authored_roster_v1',
  'r2_native_resident_id_reservation_v1'] as const;
const rosterTables=[...LIVING_WORLD_TABLE_NAMES,...pinTables,receipt,ordinaryBirthArchive];
const lowerObjects=rosterTables.map(()=>'?').join(',');
const plain=(s:unknown):s is Record<string,unknown>=>s!==null&&typeof s==='object'&&Object.getPrototypeOf(s)===Object.prototype;
const receiptSql='CREATE TABLE '+receipt+' (slot INTEGER PRIMARY KEY CHECK(slot=1),installation TEXT NOT NULL,room TEXT NOT NULL,content TEXT NOT NULL) STRICT';
const fields='npc_id,room_id,name,stage,level,xp,classes_json,traits_json,parents_json,home_room_id,state_json';

export function defineDawnNativeRoster(revision:string,input:readonly Adult[]):DawnNativeRoster {
  if(revision!=='dawn-native-roster@1'||!Array.isArray(input)||input.length!==firstCast.length)
    throw Error('Need the exact reviewed first Dawn roster');
  const adults=Array.from(input,(a:Adult,i)=>{
    const pin=firstCast[i], {id,name,origin,home}=a;
    if(!pin||origin!=='new-adult'||id!==pin.id||name!==pin.name||!home||home.x!==pin.x||home.y!==pin.y||
       !Array.isArray(a.lines))
      throw Error('Wrong first Dawn resident or rest foot');
    const lines=Array.from(a.lines) as string[];
    if(lines.length!==pin.lines.length||!lines.every((line,at)=>line===pin.lines[at]))
      throw Error('Wrong first Dawn ordinary lines');
    return Object.freeze({id,name,origin,home:Object.freeze({x:home.x,y:home.y}),lines:Object.freeze(lines)});
  });
  const out=Object.freeze({revision,adults:Object.freeze(adults)});
  defined.add(out);
  return out;
}
export const isDawnNativeRoster=(plan:DawnNativeRoster)=>defined.has(plan);

type Root = Readonly<{
  db:SqlConnection; room:RoomRuntime; world:WorldSim; adapter:SqliteDb; scope:R2NativeResidentRoomScope;
  installation:string; roster:DawnNativeRoster; nowMs:number;
  current(active:boolean):boolean;
  mayFinish():boolean;
}>;
type SchemaRow=ReturnType<SqlConnection['all']>[number];
const originalAutoIndexes=[
  ['npcs',1],['quests',1],['quest_escrow',1],['quest_escrow',2],['world_chronicle',1],['npc_genealogy',1],
] as const;
const livingNames=new Set<string>(LIVING_WORLD_TABLE_NAMES);
const stableNpc=(r:NpcRow)=>JSON.stringify([r.npcId,r.roomId,r.name,r.stage,r.level,r.xp,r.classes,r.traits,r.parents,r.homeRoomId]);

export function mountDawnNativeResidents(root:Root) {
  const {db,room,world,adapter,scope:rawScope,installation,roster,nowMs}=root;
  const scope=Object.freeze({...rawScope}), id=scope.roomId, defs=roster.adults;
  const {grid,fluid,physics}=world, state=room.state;
  let writeHeld=false, finished=false, flushing=false, attached=()=>false;
  const native=(active:boolean, needAttachment=false, allowSleeping=false)=>{
    try {
      return !writeHeld&&!finished&&root.current(active)&&db.nativeTransactionStatusSupported===true&&
        db.isTransactionActive?.()===active&&scope.regionKey===DAWN_TOWN_CHAPTER&&scope.mapVersion===DAWN_TOWN_VERSION&&
        (room.status===RoomStatus.OPEN||(allowSleeping&&room.status===RoomStatus.SLEEPING))&&
        db.get('SELECT status FROM main.rooms WHERE id=?',[id])?.status===room.status&&
        room.id===id&&room.worldSaveHost===world&&room.state===state&&state.roomId===id&&
        room.db===adapter&&SqliteDb.prototype.connection.call(adapter)===db&&world.roomId===id&&
        world.grid===grid&&world.fluid===fluid&&world.physics===physics&&(!needAttachment||attached());
    } catch {return false;}
  };
  if(!defined.has(roster)||!Number.isSafeInteger(nowMs)||nowMs<0||!native(false)||
     world.npcWirePositions()!==null||room.members.size!==0||world.physics.bodies.size!==0||
     world.frame!==0||state.meta.tick!==0)
    throw Error('No original fresh private Dawn resident authority');

  const originalLivingObjects=LIVING_WORLD_DDL.replace(/\r\n/g,'\n').trim().split(';').flatMap(raw=>{
    const sql=raw.trim().replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS /,'CREATE $1 ');
    const m=/^CREATE (TABLE|INDEX) (\w+)(?: ON (\w+) )?/.exec(sql);
    return m?[{name:m[2]!,table:m[3]??m[2]!,type:m[1]!.toLowerCase(),sql}]:[];
  });
  const scene=buildDawnTownScene(), inBounds=(x:number,y:number)=>x>=0&&y>=0&&x<scene.width&&y<scene.height;
  if(world.sizeCells!==scene.engineSize||!world.terrainCollision)throw Error('Wrong original Dawn ground');
  function dry(x:number,y:number){
    if(!inBounds(x,y))return false;
    const raw=scene.tiles[y*scene.engineSize+x], t=grid.fieldsAt(x,y);
    return !!raw&&raw.elev===Elevation.GROUND&&raw.base===BaseFluid.GRASS&&raw.floor===2&&raw.obj===0&&
      packTile(t)===packTile(raw)&&fluid.amountAt(x,y)===0&&!grid.isSolidAt(x,y);
  }
  const queue:Array<readonly [number,number]>=[scene.entry], reachable=new Set<string>();
  for(let i=0;i<queue.length;i++){
    const [x,y]=queue[i]!, key=x+','+y;
    if(reachable.has(key)||!dry(x,y))continue;
    reachable.add(key);
    queue.push([x-1,y],[x+1,y],[x,y-1],[x,y+1]);
  }
  const noHome=[...Object.values(DAWN_TOWN_NODES),...Object.values(DAWN_TOWN_SITES).map(s=>s.at)];
  for(const {home:{x,y}} of defs)
    if(!reachable.has(x+','+y)||noHome.some(p=>p[0]===x&&p[1]===y))
      throw Error('Dawn anchor is not a verified off-station dry rest foot');

  const readObjects=()=>db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+
    lowerObjects+') OR tbl_name COLLATE NOCASE IN ('+lowerObjects+') ORDER BY name COLLATE BINARY,type COLLATE BINARY',
    [...rosterTables,...rosterTables]);
  const inventoryEmpty=()=>db.get('SELECT 1 FROM main.npc_inventory LIMIT 1',[])===undefined;
  const coldEmpty=()=>db.get('SELECT 1 FROM main.npc_genealogy LIMIT 1',[])===undefined&&
    db.get('SELECT 1 FROM main.npc_relations LIMIT 1',[])===undefined;
  const ids=defs.map(d=>d.id).slice().sort(), encoded=JSON.stringify(roster);
  const noExternalObjects=(objects:readonly SchemaRow[])=>objects.every(o=>o.type==='table'||o.type==='index')&&
    !objects.some(o=>o.name===ordinaryBirthArchive||o.tbl_name===ordinaryBirthArchive);
  function knownLiving(objects:readonly SchemaRow[]){
    if(!noExternalObjects(objects)||originalLivingObjects.length!==LIVING_WORLD_TABLE_NAMES.length+5)return false;
    const nativeObjects=objects.filter(o=>typeof o.tbl_name==='string'&&livingNames.has(o.tbl_name.toLowerCase()));
    const indices=originalAutoIndexes.map(([table,n])=>({name:'sqlite_autoindex_'+table+'_'+n,table,type:'index',sql:null}));
    const expected=[...originalLivingObjects,...indices];
    return nativeObjects.length===expected.length&&expected.every(e=>nativeObjects.filter(o=>
      o.name===e.name&&o.type===e.type&&o.tbl_name===e.table&&
      (typeof o.sql==='string'?o.sql.replace(/\r\n/g,'\n'):o.sql)===e.sql&&
      typeof o.rootpage==='number'&&Number.isSafeInteger(o.rootpage)&&o.rootpage>0).length===1);
  }
  if(!native(false)||readObjects().length!==0)throw Error('Old or unknown Dawn NPC schema');
  // Use the existing native migration once. The store factory repeats its
  // original idempotent DDL; keep that call in a confirmed native boundary.
  const migrated=migrateLivingWorld(adapter,nowMs);
  if(!native(false)||!migrated.applied||migrated.drift||!knownLiving(readObjects())||
     db.get('SELECT 1 FROM main.schema_migrations WHERE version=? AND checksum=? AND applied_at=?',
       [migrated.version,migrated.checksum,nowMs])===undefined)
    throw Error('Unconfirmed Dawn native resident schema');
  const store=db.transaction(()=>{
    if(!native(true)||!knownLiving(readObjects()))throw Error('Lost Dawn native reader root');
    const s=createSqliteLivingWorldStore(db);
    if(!native(true)||!isSqliteLivingWorldStoreOf(s,db)||!knownLiving(readObjects()))
      throw Error('Unknown original Dawn resident store');
    return s;
  });
  if(!native(false)||!inventoryEmpty()||!coldEmpty()||
     db.get('SELECT 1 FROM main.npcs LIMIT 1',[])!==undefined||
     readObjects().some(o=>pinTables.some(p=>p===o.name||p===o.tbl_name)||o.name===receipt))
    throw Error('Dawn roster must not adopt old native people');
  pinR2NativeResidentRoom(db,scope,defs);
  if(!native(false)||!matchesR2NativeResidentDefs(db,scope,defs))throw Error('Unconfirmed Dawn ID reservation');

  function pinned(){
    const s=db.get('SELECT * FROM main.r2_native_resident_room_scope_v1 WHERE room_id=?',[id]);
    const seal=db.get('SELECT resident_count FROM main.r2_native_authored_roster_v1 WHERE room_id=?',[id]);
    const rows=db.all('SELECT npc_id FROM main.r2_native_resident_id_reservation_v1 WHERE room_id=? ORDER BY npc_id',[id]);
    return s?.world_namespace===scope.worldNamespace&&s.content_revision===scope.contentRevision&&
      s.world_save===scope.worldSaveId&&s.save_epoch===scope.saveEpoch&&s.region_key===scope.regionKey&&s.map_version===scope.mapVersion&&
      seal?.resident_count===ids.length&&rows.length===ids.length&&rows.every((r,i)=>r.npc_id===ids[i]);
  }
  const schemaBefore=readObjects(), beforeKey=JSON.stringify(schemaBefore);
  if(!native(false)||!pinned()||!knownLiving(schemaBefore)||schemaBefore.some(o=>o.name===receipt||o.tbl_name===receipt))
    throw Error('Unconfirmed exact Dawn native reservation schema');
  let key:string|null=null;
  const sameSchema=()=>key!==null&&JSON.stringify(readObjects())===key;
  function ready(){
    if(!sameSchema()||!pinned())return false;
    const r=db.get('SELECT installation,room,content FROM main.'+receipt+' WHERE slot=1',[]);
    return r?.installation===installation&&r.room===id&&r.content===encoded;
  }
  function completeRows(initial:boolean){
    if(!inventoryEmpty()||!coldEmpty())return false;
    const rows=db.all('SELECT '+fields+' FROM main.npcs ORDER BY npc_id',[]);
    if(rows.length!==ids.length||rows.some((r,i)=>r.npc_id!==ids[i]||r.room_id!==id||r.stage!=='ADULT'||
      r.parents_json!=='[]'||r.home_room_id!==null||r.traits_json!=='[]'||r.xp!==0))return false;
    return defs.every(d=>{
      const r=store.getNpc(d.id), b=r&&readBrain(r.state);
      return r?.roomId===id&&r.name===d.name&&b?.homeX===d.home.x+.5&&b.homeY===d.home.y+.5&&
        (!initial||(b.x===b.homeX&&b.y===b.homeY&&dry(d.home.x,d.home.y)));
    });
  }
  store.atomic(()=>{
    if(!native(true)||!pinned()||JSON.stringify(readObjects())!==beforeKey||!inventoryEmpty()||!coldEmpty()||
       db.get('SELECT 1 FROM main.npcs LIMIT 1',[])!==undefined||world.npcWirePositions()!==null)
      throw Error('Changed initial Dawn resident source');
    db.exec(receiptSql.replace('CREATE TABLE ','CREATE TABLE main.'));
    const afterSchema=readObjects(), newEntry=afterSchema.filter(r=>r.name===receipt||r.tbl_name===receipt);
    if(newEntry.length!==1||newEntry[0]?.name!==receipt||newEntry[0]?.type!=='table'||
       newEntry[0]?.sql!==receiptSql||JSON.stringify(afterSchema.filter(r=>r.name!==receipt))!==beforeKey)
      throw Error('Unconfirmed dedicated Dawn roster receipt schema');
    key=JSON.stringify(afterSchema);
    const seeded=seedNpcsFromDefs(store,defs,id,mulberry32(seed),()=>[]);
    if(seeded.skipped.length||seeded.issued.length||seeded.created.length!==defs.length||
       !seeded.created.every((v,i)=>v===defs[i]?.id)||!completeRows(true)||!native(true)||
       db.run('INSERT INTO main.'+receipt+' (slot,installation,room,content) VALUES(1,?,?,?)',
         [installation,id,encoded]).changes!==1||!ready()||!native(true))
      throw Error('Unconfirmed complete original Dawn seed');
  });
  if(!native(false)||!ready()||!completeRows(true)||!native(false))
    throw Error('Unknown Dawn resident commit; never replay installation');

  function writeBrain(row:NpcRow){
    if(!native(true,true,flushing)||!ready()||!completeRows(false))throw Error('Lost Dawn resident writer');
    const previous=store.getNpc(row.npcId), candidate=readBrain(row.state);
    const original=db.get('SELECT state_json FROM main.npcs WHERE npc_id=? AND room_id=? AND stage=\'ADULT\'',[row.npcId,id]);
    const d=defs.find(d=>d.id===row.npcId);
    if(!previous||!d||!candidate||stableNpc(previous)!==stableNpc(row)||
       candidate.homeX!==d.home.x+.5||candidate.homeY!==d.home.y+.5||typeof original?.state_json!=='string'||
       !plain(row.state)||Object.keys(row.state).length!==1||!Object.hasOwn(row.state,'brain')||
       original.state_json!==JSON.stringify(previous.state))
      throw Error('Unexpected write outside original Dawn resident brain');
    const next=JSON.stringify(row.state);
    if(db.run('UPDATE main.npcs SET state_json=? WHERE npc_id=? AND room_id=? AND stage=\'ADULT\' AND state_json=?',
      [next,row.npcId,id,original.state_json]).changes!==1||
      db.get('SELECT state_json FROM main.npcs WHERE npc_id=? AND room_id=?',[row.npcId,id])?.state_json!==next||
      !native(true,true,flushing)||!ready()||!completeRows(false))throw Error('Unknown native Dawn brain write');
  }
  store.upsertNpc=row=>{
    try {
      if(flushing&&native(true,true,true)){writeBrain(row);return;}
      if(!native(false,true))throw Error('Dawn resident writer not active');
      store.atomic(()=>writeBrain(row));
      if(!native(false,true)||!ready()||!completeRows(false))throw Error('Unknown private Dawn brain commit');
    } catch(error) {writeHeld=true;throw error;}
  };
  store.adjustNpcItem=()=>{writeHeld=true;throw Error('No Dawn resident inventory writer');};
  // The factory's original ensure-seed can only read existing exact adults.
  // It cannot insert a replacement; the only upsert above needs attachment.
  const port=world.npcLiveWorld('move-and-attend');
  const live=createNpcLive(port,defs,id,seed,store);
  if(!native(false)||!ready()||!completeRows(true)||world.npcWirePositions()!==null)
    throw Error('Changed original Dawn resident attachment inputs');
  world.attachNpcLive(live);
  const attachment=world.captureNpcLiveAttachment(live,port), presence=bindNativeNpcPresence(live,world,store);
  if(!attachment||!presence){world.attachNpcLive(null);throw Error('No real original Dawn native residents');}
  attached=attachment.current;
  const {inFrame,bodyOf}=presence;
  function canAdvance(){
    try{if(native(false,true,true)&&ready()&&!live.storeHealth().failing)return true;}
    catch{/* Unknown same-room writer has no retry. */}
    writeHeld=true;return false;
  }
  // Record the first native 8 Hz beat only when it occurs inside this
  // original private scheduler's guarded RoomRuntime.step.
  let firstFrame:Readonly<{frame:number;residentCount:4}>|null=null;
  function advanceOriginalFrame(run:()=>boolean):boolean {
    try{
      if(!canAdvance())return false;
      if(firstFrame!==null)return run()&&canAdvance();
      const before=world.frame,ticksBefore=live.stats().ticks;
      // An unobserved earlier native step must not be called our first.
      if(!Number.isSafeInteger(before)||before<0||ticksBefore!==0){
        writeHeld=true;return false;
      }
      if(!run())return false;
      const frame=world.frame,ticksAfter=live.stats().ticks;
      // Snapshot the return before the guard calls the external authority again.
      if(!canAdvance())return false;
      if(frame!==world.frame||ticksAfter!==live.stats().ticks||
         !Number.isSafeInteger(frame)||frame<before||frame>before+1||!Number.isSafeInteger(ticksAfter)){
        writeHeld=true;return false;
      }
      // A paused room or a normal fast frame before the first 8 Hz beat is not an error.
      if(ticksAfter===ticksBefore)return true;
      if(frame!==before+1||ticksAfter!==ticksBefore+1||!inFrame(frame)){
        writeHeld=true;return false;
      }
      const bodies=defs.map(d=>bodyOf(d.id,frame));
      // The owner/native callbacks above may reenter the trusted lane.
      // No authority callback may run after the final exact cold rows and body reads.
      if(!native(false,true,true)||!ready()||!completeRows(false)||!inFrame(frame)||
         live.stats().ticks!==ticksAfter||!defs.every((d,i)=>{
           const first=bodies[i],again=bodyOf(d.id,frame);
           return first!==null&&first!==undefined&&again!==null&&
             first.npcId===d.id&&again.npcId===d.id&&first.stage==='ADULT'&&again.stage==='ADULT'&&
             Number.isFinite(first.x)&&Number.isFinite(first.y)&&again.x===first.x&&again.y===first.y;
         })||!inFrame(frame)||db.isTransactionActive?.()!==false){
        writeHeld=true;return false;
      }
      firstFrame=Object.freeze({frame,residentCount:4 as const});
      return true;
    }catch{writeHeld=true;return false;}
  }
  // Historical first-frame evidence, not a current actor or an admission.
  function firstNativeFrame(){
    try{
      return firstFrame!==null&&native(false,true,true)&&ready()&&!live.storeHealth().failing?firstFrame:null;
    }catch{return null;}
  }
  function finish(){
    if(finished)return true;
    if(!root.mayFinish())return false;
    flushing=true;
    try{
      if(!native(false,true,true)||!ready()||live.storeHealth().failing)throw Error('Unknown Dawn resident close source');
      store.atomic(()=>{
        if(!native(true,true,true)||!root.mayFinish()||!ready())throw Error('Lost original Dawn close root');
        live.flush();
        if(!native(true,true,true)||!root.mayFinish()||!ready()||!completeRows(false))
          throw Error('Unknown final private Dawn people');
      });
      if(!native(false,true,true)||!root.mayFinish()||!ready()||!completeRows(false))
        throw Error('Unknown final private Dawn resident commit');
      world.attachNpcLive(null);finished=true;return true;
    } catch {writeHeld=true;return false;}
    finally{flushing=false;}
  }
  return Object.freeze({held:()=>writeHeld||live.storeHealth().failing,hold:()=>{writeHeld=true;},
    canAdvance,advanceOriginalFrame,firstNativeFrame,finish});
}

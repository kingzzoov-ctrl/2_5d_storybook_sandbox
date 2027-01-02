/** Held selected Dawn-only adapter: no registrar, startup, public operation or old roster reuse. */
import { randomUUID } from 'node:crypto';
import { BodyState, DT, RADIUS_PLAYER, TICK_HZ, type DynamicBody } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation, packTile } from '../../../shared/types/tile.ts';
import { LIVING_WORLD_DDL } from '../db/livingworld_schema.ts';
import { createMemoryLivingWorldStore } from '../db/livingworld_memory_store.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import {readDawnCreekOrchardSugarRoot, type DawnCreekOrchardSugarRoot, type DawnCreekOrchardSugarRootView} from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import { WorldSim as NativeWorld, mulberry32, type WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { buildDawnTownTwoWaterlinesScene, DAWN_TOWN_TWO_WATERLINES_OFFICE as SITE,
} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import type { NpcDef } from './defs.ts';
import type { LivingWorldStore, NpcRow } from './livingworld_types.ts';
import { bindNativeNpcPresence, createNpcLive, NPC_LIVE_TICK_HZ } from './npc_live.ts';
import { readBrain, seedNpcsFromDefs, type ResidentPath } from './npc_sim.ts';
import { r2RegionalResidentLifeFor } from './r2_regional_resident_life_content.ts';

export const DCOS_DAWN_INCUMBENT_TABLE = 'r2_dcos_dawn_incumbent_v1';
export const DCOS_DAWN_INCUMBENT_DDL =
  'CREATE TABLE r2_dcos_dawn_incumbent_v1 (slot INTEGER PRIMARY KEY CHECK(slot=1), binding TEXT NOT NULL, person_ref TEXT NOT NULL) STRICT';
const STATE = 'dcos-dawn-incumbent@1';
const NPC = 'r2-dawn-town-aling';
const ROLE = 'dawn-council-guide';
const ROOM_REGION = 'dawn-town';
const ASSIGNMENT_GENERATION = 1;
const ORIGIN = r2RegionalResidentLifeFor(ROOM_REGION, DAWN_TOWN_VERSION)?.rows.find(p => p.person === NPC && p.role === ROLE);
const SEED = 6147;
export const DCOS_DAWN_NPC_DDL = LIVING_WORLD_DDL.split(';').map(s => s.trim()).find(s => s.startsWith('CREATE TABLE IF NOT EXISTS npcs ('))
  ?.replace('CREATE TABLE IF NOT EXISTS ', 'CREATE TABLE ');
const SOURCE = buildDawnTownTwoWaterlinesScene();
type Cell = readonly [number, number];
const CORRIDOR = Object.freeze([[8,14], [8,13], [9,13], [10,13], [10,12], [10,11], [11,11]] as const);
const NAMES = ['npcs', DCOS_DAWN_INCUMBENT_TABLE];
const FIELD = 'npc_id,room_id,name,stage,level,xp,classes_json,traits_json,parents_json,home_room_id,state_json';
const PERSON = /^dawn-aling:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const direct = (raw: SqlConnection) => raw.all(
  'SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',
  [...NAMES, ...NAMES]);
const denied = (): never => { throw Error('Not an authorized selected Dawn incumbent operation'); };
const validPage = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
const watchKey = (raw: SqlConnection) => {
  const rows = direct(raw);
  const exact = (name: string, type: string, table: string, sql: string | null) =>
    rows.filter(r => r.type === type && r.name === name && r.tbl_name === table && r.sql === sql && validPage(r.rootpage)).length === 1;
  if (rows.length !== 3 || !DCOS_DAWN_NPC_DDL || !exact('npcs','table','npcs',DCOS_DAWN_NPC_DDL) ||
      !exact('sqlite_autoindex_npcs_1','index','npcs',null) ||
      !exact(DCOS_DAWN_INCUMBENT_TABLE,'table',DCOS_DAWN_INCUMBENT_TABLE,DCOS_DAWN_INCUMBENT_DDL)) return null;
  return JSON.stringify(rows.map(r => [r.name,r.type,r.tbl_name,r.rootpage,r.sql]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
};
const binding = (r: DawnRead) => JSON.stringify(
  [STATE,r.installation,r.business.ownerFileKey,r.worldSaveId,r.saveEpoch,r.room.id,NPC,ROLE,ASSIGNMENT_GENERATION]);
type Def = Readonly<NpcDef>;
function authored(): Def {
  if (!ORIGIN || ORIGIN.name !== '阿岭' || ORIGIN.task !== 'empty-bucket' || ORIGIN.clock !== 'native-world' ||
      ORIGIN.home[0] !== 8 || ORIGIN.home[1] !== 14 || ORIGIN.listener[0] !== 11 || ORIGIN.listener[1] !== 11 ||
      ORIGIN.fixture[0] !== 12 || ORIGIN.fixture[1] !== 11 || ORIGIN.fixture[2] !== 516 ||
      ORIGIN.localMinutes.length !== 1 || ORIGIN.localMinutes[0]?.[0] !== 360 || ORIGIN.localMinutes[0]?.[1] !== 600)
    return denied();
  return Object.freeze({id:NPC,name:ORIGIN.name,home:Object.freeze({x:8,y:14}),
    lines:Object.freeze([ORIGIN.opening, '春天的石缝最先绿，井绳反倒总是最先旧。',
      '我这儿只记自己见过的。别人告诉你的，当作线索就好。'])});
}
function seed(room: string): NpcRow {
  // Run the original native seed factory off-disk solely to obtain canonical
  // row/brain data. The real actor is only born from the SQLite pair below.
  const store = createMemoryLivingWorldStore();
  const report = seedNpcsFromDefs(store,[authored()],room,mulberry32(SEED),()=>[]);
  const row = store.getNpc(NPC);
  if (!row || report.created.length !== 1 || report.created[0] !== NPC || report.skipped.length || report.issued.length) return denied();
  return row;
}
const immutable = (r: NpcRow) => JSON.stringify([
  r.npcId,r.roomId,r.name,r.stage,r.level,r.xp,r.classes,r.traits,r.parents,r.homeRoomId,
]);
function stateOf(row: NpcRow): string {
  const b = readBrain(row.state);
  if (!b || Object.keys(row.state).length !== 1 || !Object.hasOwn(row.state,'brain') ||
      b.homeX !== 8.5 || b.homeY !== 14.5 || b.hp <= 0 ||
      !Number.isFinite(b.x) || !Number.isFinite(b.y) || b.x < 0 || b.x >= SOURCE.width || b.y < 0 || b.y >= SOURCE.height)
    return denied();
  const canonical=encodeOriginalLivingWorldNpcState({brain:{...b}});
  // readBrain normalizes invalid needs and unknown behavior. Never let that
  // forgiving general loader silently bless damaged dedicated save bytes.
  if (encodeOriginalLivingWorldNpcState(row.state)!==canonical) return denied();
  return canonical;
}
type Read = Readonly<{schema:string; binding:string; personRef:string; state:string; row:NpcRow}>;
type DawnRead=Pick<DawnCreekOrchardSugarRootView,'raw'|'installation'|'business'|'worldSaveId'|'saveEpoch'>&{room:{id:string}};
function read(r: DawnRead, original: NpcRow): Read | null {
  const {raw}=r,schema=watchKey(raw);
  if (!schema || raw.get("SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('npc_genealogy','npc_inventory','npc_ordinary_born_archive_v1')",[]) !== undefined) return null;
  const proof = raw.all('SELECT slot,binding,person_ref FROM main.'+DCOS_DAWN_INCUMBENT_TABLE+' LIMIT 2',[]);
  const rows = raw.all('SELECT '+FIELD+' FROM main.npcs LIMIT 2',[]);
  const p=proof[0],n=rows[0], expected=binding(r);
  if (proof.length!==1 || rows.length!==1 || !p || !n || p.slot!==1 || p.binding!==expected ||
      typeof p.person_ref!=='string' || PERSON.exec(p.person_ref)?.[0]!==p.person_ref ||
      n.npc_id!==original.npcId || n.room_id!==original.roomId || n.name!==original.name || n.stage!=='ADULT' ||
      n.level!==original.level || n.xp!==original.xp || n.classes_json!==JSON.stringify(original.classes) ||
      n.traits_json!=='[]' || n.parents_json!=='[]' || n.home_room_id!==null || typeof n.state_json!=='string' ||
      n.state_json.length>4096) return null;
  const row:NpcRow={...original,state:JSON.parse(n.state_json)};
  if (row.state===null || Object.getPrototypeOf(row.state)!==Object.prototype || stateOf(row)!==n.state_json) return null;
  return Object.freeze({schema,binding:expected,personRef:p.person_ref,state:n.state_json,row});
}
const seal = (a: Read) => JSON.stringify([STATE,a.binding,a.personRef,a.state]);

const historicalOfficeMatches=(r:DawnRead,personRef:string)=>{
  const office=r.business.curtain.office;
  if(!office)return true;
  const rawHour=NativeWorld.WORLD_START_HOUR+((office.frame*DT)/NativeWorld.WORLD_DAY_SEC)*24;
  const hour=((rawHour%24)+24)%24;
  return hour>=6&&hour<10&&office.issuerPersonRef===personRef&&office.assignmentRef===personRef+':office-assignment:1'&&
    office.assignmentGeneration===ASSIGNMENT_GENERATION&&office.officeRef===personRef+':office:516'&&
    office.dutyRef===personRef+':morning:'+Math.floor(office.frame/(NativeWorld.WORLD_DAY_SEC*TICK_HZ)+NativeWorld.WORLD_START_HOUR/24);
};
const asMain=(sql:string)=>sql.replace('CREATE TABLE ','CREATE TABLE main.');
type Phase='idle'|'active';
type R=DawnCreekOrchardSugarRootView;
function dawn(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase):R|null{
  const r=readDawnCreekOrchardSugarRoot(root,raw,phase);
  return r?.region==='dawn'&&r.room===r.rooms.dawn.room&&r.world===r.rooms.dawn.world&&
    r.world.roomId===r.room.id&&r.terrainEpochRef===r.business.body.registry.dawnTerrainEpochRef&&
    r.room.state.meta.tick===r.frame&&r.world.frame===r.frame&&r.current()?r:null;
}
type Evidence=Readonly<{issuerPersonRef:string;assignmentRef:string;assignmentGeneration:number;dutyRef:string;officeRef:string;frame:number}>;
type Mounted=Readonly<{advance(root:DawnCreekOrchardSugarRoot,work:()=>boolean):boolean;
  inspect(r:R,body:DynamicBody):Evidence|null;capture(r:R):string|null;
  enrollment(r:R):Readonly<{issuerPersonRef:string;issuerAssignmentRef:string;officeRef:string}>|null}>;
const mounted=new WeakMap<WorldSim,Mounted>();

/** Build/restore the actual original resident in the new save only. Construction
 * may read the one exact active root. Afterward only a real scoped move step
 * or terminal capture can consume the native store, no background writer. */
export function bindDcosDawnIncumbent(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,op:'install'|'resume'):boolean{
  let retract:(()=>void)|undefined;
  try{
    const r=dawn(root,raw,'active');
    if(!r||r.operation!==op||mounted.has(r.world)||!DCOS_DAWN_NPC_DDL||!r.world.terrainCollision||
       r.world.sizeCells!==SOURCE.engineSize||r.world.worldSeed!==740||r.world.npcWirePositions()!==null||
       r.world.playerCount>1||r.room.members.size!==r.world.playerCount)return false;
    const {world,room}=r,original=seed(room.id);
    if(op==='install'){
      if(direct(raw).length!==0||world.frame!==0||world.playerCount!==0||world.physics.bodies.size!==0)return false;
      const state=stateOf(original),personRef='dawn-aling:'+randomUUID();
      raw.exec(asMain(DCOS_DAWN_NPC_DDL));raw.exec(asMain(DCOS_DAWN_INCUMBENT_DDL));
      if(!watchKey(raw)||raw.run('INSERT INTO main.npcs ('+FIELD+') VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [NPC,room.id,original.name,'ADULT',original.level,original.xp,JSON.stringify(original.classes),'[]','[]',null,state]).changes!==1||
        raw.run('INSERT INTO main.'+DCOS_DAWN_INCUMBENT_TABLE+' (slot,binding,person_ref) VALUES(1,?,?)',
          [binding(r),personRef]).changes!==1)throw Error('Original Dawn incumbent insert unconfirmed');
    }
    const observed=read(r,original);
    if(!observed||!historicalOfficeMatches(r,observed.personRef)||
       op==='resume'&&seal(observed)!==r.dawnIncumbentSeal||dawn(root,raw,'active')!==r)return false;
    const accepted=observed;
    const {grid,fluid,physics}=world,[nx,ny]=SITE.notice.at,cx=nx>>4,cy=ny>>4,chunk=grid.getChunk(cx,cy);
    if(!chunk||SITE.notice.obj!==516||nx!==12||ny!==11)return false;
    const sameGround=()=>world.grid===grid&&world.fluid===fluid&&world.physics===physics;
    const nativeCell=([x,y]:Cell,obj:number)=>{
      const base=SOURCE.tiles[y*SOURCE.engineSize+x];
      return !!base&&sameGround()&&fluid.inBounds(x,y)&&!!grid.getChunk(x>>4,y>>4)&&
        base.elev===Elevation.GROUND&&base.base===BaseFluid.GRASS&&base.obj===obj&&
        packTile(grid.fieldsAt(x,y))===packTile(base)&&fluid.amountAt(x,y)===0&&
        fluid.elev[fluid.index(x,y)]===Elevation.GROUND&&
        fluid.solid[fluid.index(x,y)]===Number(grid.isSolidAt(x,y))&&(obj!==0||!grid.isSolidAt(x,y));
    };
    const dry=(p:Cell)=>nativeCell(p,0);
    if(!CORRIDOR.every(dry)||!dry(SITE.playerFoot)||!nativeCell(SITE.notice.at,516))return false;
    const watchesBoard=chunk.watchObject(nx%CHUNK_W,ny%CHUNK_W,516);
    const board=()=>grid.getChunk(cx,cy)===chunk&&watchesBoard()&&nativeCell(SITE.notice.at,516);
    let warm: (()=>boolean)|null=()=>dawn(root,raw,'active')===r;
    let terminal=false,hotState=accepted.state;
    let planned:{frame:number;duty:string}|null=null,arrival:{frame:number;duty:string}|null=null;
    const ambient=()=>warm?.()===true&&sameGround();
    const temporary=()=>ambient()?{...original,state:JSON.parse(hotState)} as NpcRow:denied();
    const store:LivingWorldStore={
      atomic:denied,getNpc:(id)=>id===NPC?temporary():null,
      listNpcs:(id,stage)=>id===room.id&&(stage===undefined||stage==='ADULT')?[temporary()]:[],
      upsertNpc:(row)=>{temporary();if(immutable(row)!==immutable(original))return denied();hotState=stateOf(row);},
      npcItems:(id)=>{if(id!==NPC)return denied();temporary();return [];},adjustNpcItem:denied,upsertRelation:denied,getRelation:denied,
      upsertQuest:denied,getQuest:denied,listQuests:denied,dynamicQuestStats:denied,putEscrow:denied,getEscrowByQuest:denied,deleteEscrow:denied,
      appendChronicle:denied,listChronicle:denied,archiveNpc:denied,getGenealogy:(id)=>{if(id!==NPC)return denied();temporary();return null;},
      listGenealogy:denied,
    };
    const morning=()=>{
      const hour=NativeWorld.prototype.hourOfDay.call(world),frame=world.frame;
      if(!Number.isFinite(hour)||hour<6||hour>=10||!Number.isSafeInteger(frame)||frame<0)return null;
      const day=Math.floor(frame/(NativeWorld.WORLD_DAY_SEC*TICK_HZ)+NativeWorld.WORLD_START_HOUR/24);
      return accepted.personRef+':morning:'+day;
    };
    const path:ResidentPath={
      next(b){
        planned=null;arrival=null;
        if(terminal||!ambient()||b.npcId!==NPC||b.stage!=='ADULT'||!Number.isFinite(b.x)||!Number.isFinite(b.y))return null;
        const i=CORRIDOR.findIndex(([x,y])=>x===Math.floor(b.x)&&y===Math.floor(b.y));
        if(i<0)return {x:b.x,y:b.y};
        const duty=morning(),j=duty?CORRIDOR.length-1:0,next=CORRIDOR[i+Math.sign(j-i)]!;
        if(!CORRIDOR.slice(Math.min(i,j),Math.max(i,j)+1).every(dry)||duty!==null&&!board())return {x:b.x,y:b.y};
        if(duty!==null)planned={frame:world.frame,duty};
        return {x:next[0]+.5,y:next[1]+.5};
      },
      arrived(b){
        const duty=morning(),[x,y]=SITE.incumbentFoot;
        if(!terminal&&ambient()&&b.npcId===NPC&&b.stage==='ADULT'&&duty!==null&&planned?.frame===world.frame&&
           planned.duty===duty&&dry(SITE.incumbentFoot)&&board()&&Math.hypot(b.x-x-.5,b.y-y-.5)<=.05)
          arrival={frame:world.frame,duty};
      },
    };
    const port=NativeWorld.prototype.npcLiveWorld.call(world,'move-and-attend');
    const live=createNpcLive(port,[authored()],room.id,SEED,store,undefined,undefined,path);
    if(!ambient()||!board()||world.npcWirePositions()!==null)return false;
    NativeWorld.prototype.attachNpcLive.call(world,live);
    retract=()=>{if(NativeWorld.prototype.captureNpcLiveAttachment.call(world,live,port))NativeWorld.prototype.attachNpcLive.call(world,null);};
    const captured=NativeWorld.prototype.captureNpcLiveAttachment.call(world,live,port),presence=bindNativeNpcPresence(live,world,store);
    if(!captured||!presence||!board()||!ambient()||live.storeHealth().failing){retract();return false;}
    const attachment=captured;
    warm=null;
    const enrollment=(cut:R)=>{
      const found=read(cut,original);
      return found&&found.schema===accepted.schema&&seal(found)===seal(accepted)?found:null;
    };
    const current=(cut:R)=>cut.world===world&&cut.room===room&&cut.raw===raw&&cut.file===r.file&&
      cut.frame===world.frame&&sameGround()&&attachment.current()&&!live.storeHealth().failing&&cut.current();
    function validPlayer(cut:R,body:DynamicBody){
      const id=cut.ownerId,[fx,fy]=SITE.playerFoot;
      if(body.id!==id||world.playerCount!==1||physics.bodies.get(id)!==body||!dry(SITE.playerFoot)||
         !Number.isFinite(body.x)||!Number.isFinite(body.y)||
         body.x<fx+RADIUS_PLAYER||body.x>fx+1-RADIUS_PLAYER||body.y<fy+RADIUS_PLAYER||body.y>fy+1-RADIUS_PLAYER)return false;
      const p=world.playerPosition(id),v=world.vitalsOf(id);
      return !!p&&p.x===body.x&&p.y===body.y&&p.z===0&&!!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&
        body.z===0&&body.vz===0&&body.radius===RADIUS_PLAYER&&body.state===BodyState.NORMAL&&
        world.bodyStateOf(id)===BodyState.NORMAL&&body.carriedBy===null&&body.carrying===null&&
        physics.groundZAt(body.x,body.y)===0&&!physics.isBlockedAt(body.x,body.y,body.radius);
    }
    function inspect(cut:R,body:DynamicBody):Evidence|null{
      const duty=morning(),[x,y]=SITE.incumbentFoot;
      if(terminal||cut.visit!==0||!current(cut)||!duty||!arrival||arrival.duty!==duty||arrival.frame>cut.frame||
         cut.frame-arrival.frame>=TICK_HZ/NPC_LIVE_TICK_HZ||!dry(SITE.incumbentFoot)||!board()||
         !validPlayer(cut,body)||!enrollment(cut))return null;
      const b=presence!.bodyOf(NPC,cut.frame);
      if(!b||b.npcId!==NPC||b.stage!=='ADULT'||Math.hypot(b.x-x-.5,b.y-y-.5)>.05||!board()||
         !validPlayer(cut,body)||!current(cut))return null;
      return Object.freeze({issuerPersonRef:accepted.personRef,assignmentRef:accepted.personRef+':office-assignment:1',
        assignmentGeneration:ASSIGNMENT_GENERATION,dutyRef:duty,officeRef:accepted.personRef+':office:516',frame:cut.frame});
    }
    function advance(moveRoot:DawnCreekOrchardSugarRoot,work:()=>boolean):boolean{
      const cut=dawn(moveRoot,raw,'idle');
      if(warm||terminal||!cut||cut.operation!=='move'||!((cut.visit&1)===0)||
         cut.journal.active.region!=='dawn'||cut.journal.active.visit!==cut.visit||cut.writerGeneration!==cut.visit||!current(cut))return false;
      const was=world.frame;
      // The native step changes world/frame. The existing Room scoped move
      // root remains tied to the same physical owner while the frame turns.
      warm=()=>!terminal&&attachment.current()&&sameGround()&&cut.current();
      try{return work()===true&&world.frame===was+1&&room.state.meta.tick===world.frame&&
        attachment.current()&&!live.storeHealth().failing&&cut.current();}
      finally{warm=null;}
    }
    function capture(cut:R):string|null{
      if(warm||terminal||cut.operation!=='capture'||cut.phase!=='active'||!current(cut)||!enrollment(cut)||
         !historicalOfficeMatches(cut,accepted.personRef))return null;
      terminal=true;warm=()=>current(cut);
      try{
        live.flush();
        if(!enrollment(cut)||!current(cut)||hotState!==accepted.state&&raw.run(
          "UPDATE main.npcs SET state_json=? WHERE npc_id=? AND room_id=? AND stage='ADULT' AND state_json=?",
          [hotState,NPC,room.id,accepted.state]).changes!==1)throw Error('Unconfirmed original Dawn incumbent terminal capture');
        const end=read(cut,original);
        return end&&end.state===hotState&&end.personRef===accepted.personRef&&end.schema===accepted.schema&&current(cut)?seal(end):null;
      }finally{warm=null;}
    }
    mounted.set(world,Object.freeze({advance,inspect,capture,enrollment:(cut:R)=>{
      if(!current(cut)||!enrollment(cut))return null;
      return Object.freeze({issuerPersonRef:accepted.personRef,issuerAssignmentRef:accepted.personRef+':office-assignment:1',
        officeRef:accepted.personRef+':office:516'});
    }}));
    return true;
  }catch{retract?.();return false;}
}
export function advanceDcosDawnIncumbentFrame(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,advance:()=>boolean){
  const r=dawn(root,raw,'idle');
  return !!r&&mounted.get(r.world)?.advance(root,advance)===true;
}
export function captureDcosDawnIncumbent(root:DawnCreekOrchardSugarRoot,raw:SqlConnection):string|null{
  const r=dawn(root,raw,'active');
  return r?mounted.get(r.world)?.capture(r)??null:null;
}
export function readDcosDawnOffice(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,body:DynamicBody):Evidence|null{
  const r=dawn(root,raw,phase);
  return r?mounted.get(r.world)?.inspect(r,body)??null:null;
}
export function checkDcosDawnHistoricalOffice(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase):boolean{
  const r=dawn(root,raw,phase);
  if(!r)return false;
  const e=mounted.get(r.world)?.enrollment(r);
  return !!e&&historicalOfficeMatches(r,e.issuerPersonRef);
}

/** Cold proof from the actual scoped singleton, not a prior static resident roster. */
export function inspectDcosDawnIncumbent(raw:SqlConnection,scope:import('../db/r2_dawn_creek_orchard_sugar_business_journal.ts').DcosBusinessScope,
    business:import('../db/r2_dawn_creek_orchard_sugar_business_journal.ts').DcosBusinessImage):string|null{
  try{
    const projected={raw,installation:scope.installation,business,worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch,room:{id:scope.dawnRoomId}};
    const visible=read(projected,seed(scope.dawnRoomId));
    return visible&&historicalOfficeMatches(projected,visible.personRef)?seal(visible):null;
  }catch{return null;}
}

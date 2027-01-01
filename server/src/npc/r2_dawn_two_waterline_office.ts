/** Held selected Dawn-only adapter: no registrar, startup, public operation or old roster reuse. */
import { randomUUID } from 'node:crypto';
import { BodyState, RADIUS_PLAYER, TICK_HZ } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation, packTile } from '../../../shared/types/tile.ts';
import { LIVING_WORLD_DDL } from '../db/livingworld_schema.ts';
import { createMemoryLivingWorldStore } from '../db/livingworld_memory_store.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { RoomRole } from '../db/repo.ts';
import { readDawnTwoWaterlinesFile, readDawnTwoWaterlinesRoot,
  type DawnTwoWaterlinesRoot, type DawnTwoWaterlinesRootView } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import { readDawnWestRoundtripRoomRoot,readOriginalDawnWestRoundtripFile,
  type DawnWestRoundtripRoot,type DawnWestRoundtripRoomRootView } from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import { readDawnCreekOrchardRoomRoot,readOriginalDawnCreekOrchardFile,
  type DawnCreekOrchardRoot,type DawnCreekOrchardRoomRootView } from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import { hasCurrentDawnTwoWaterlinesOffice, hasCurrentDawnTwoWaterlineSources } from '../sim/r2_dawn_two_waterlines_native.ts';
import { WorldSim as NativeWorld, mulberry32, type WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { frameStrideAtRate, tickDueAtRate } from '../mobs/host.ts';
import { DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { buildDawnTownTwoWaterlinesScene, DAWN_TOWN_TWO_WATERLINES_OFFICE as SITE,
  DAWN_TOWN_TWO_WATERLINES_VERSION as EDITION } from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import type { NpcDef } from './defs.ts';
import type { LivingWorldStore, NpcRow } from './livingworld_types.ts';
import { bindNativeNpcPresence, createNpcLive, NPC_LIVE_TICK_HZ } from './npc_live.ts';
import { readBrain, seedNpcsFromDefs, type ResidentPath } from './npc_sim.ts';
import { r2RegionalResidentLifeFor } from './r2_regional_resident_life_content.ts';

export const DAWN_TWO_WATERLINE_INCUMBENT_TABLE = 'r2_dawn_two_waterline_incumbent_v1';
export const DAWN_TWO_WATERLINE_INCUMBENT_DDL =
  'CREATE TABLE r2_dawn_two_waterline_incumbent_v1 (slot INTEGER PRIMARY KEY CHECK(slot=1), binding TEXT NOT NULL, person_ref TEXT NOT NULL) STRICT';
const STATE = 'dawn-two-waterline-incumbent@1';
const NPC = 'r2-dawn-town-aling';
const ROLE = 'dawn-council-guide';
const ROOM_REGION = 'dawn-town';
const ASSIGNMENT_GENERATION = 1;
const ORIGIN = r2RegionalResidentLifeFor(ROOM_REGION, DAWN_TOWN_VERSION)?.rows.find(p => p.person === NPC && p.role === ROLE);
const SEED = 6147;
const NPC_TABLE = LIVING_WORLD_DDL.split(';').map(s => s.trim()).find(s => s.startsWith('CREATE TABLE IF NOT EXISTS npcs ('))
  ?.replace('CREATE TABLE IF NOT EXISTS ', 'CREATE TABLE ');
const SOURCE = buildDawnTownTwoWaterlinesScene();
type Cell = readonly [number, number];
const CORRIDOR = Object.freeze([[8,14], [8,13], [9,13], [10,13], [10,12], [10,11], [11,11]] as const);
const NAMES = ['npcs', DAWN_TWO_WATERLINE_INCUMBENT_TABLE];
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
  if (rows.length !== 3 || !NPC_TABLE || !exact('npcs','table','npcs',NPC_TABLE) ||
      !exact('sqlite_autoindex_npcs_1','index','npcs',null) ||
      !exact(DAWN_TWO_WATERLINE_INCUMBENT_TABLE,'table',DAWN_TWO_WATERLINE_INCUMBENT_TABLE,DAWN_TWO_WATERLINE_INCUMBENT_DDL)) return null;
  return JSON.stringify(rows.map(r => [r.name,r.type,r.tbl_name,r.rootpage,r.sql]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
};
const binding = (r: DawnTwoWaterlinesRootView) => JSON.stringify(
  [STATE,r.installation,r.fileScope,r.worldSaveId,r.saveEpoch,r.room.id,NPC,ROLE,ASSIGNMENT_GENERATION]);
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
function read(r: DawnTwoWaterlinesRootView, original: NpcRow): Read | null {
  const {raw}=r,schema=watchKey(raw);
  if (!schema || raw.get("SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('npc_genealogy','npc_inventory','npc_ordinary_born_archive_v1')",[]) !== undefined) return null;
  const proof = raw.all('SELECT slot,binding,person_ref FROM main.'+DAWN_TWO_WATERLINE_INCUMBENT_TABLE+' LIMIT 2',[]);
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
function exactRoot(root: DawnTwoWaterlinesRoot,use: 'install'|'resume'|'mount'|'turn'|'capture',world:WorldSim,raw:SqlConnection,
    idleTurn=false) {
  if (idleTurn && use!=='turn') return null;
  const phase=use==='mount'||idleTurn?'idle':'active';
  const r=readDawnTwoWaterlinesRoot(root,use,world,raw,phase);
  if (!r || r.phase!==phase || r.world!==world || r.raw!==raw ||
      r.room.id!==world.roomId || r.frame!==world.frame || r.visit!==0) return null;
  const f=readDawnTwoWaterlinesFile(r.file);
  return f && f.raw===raw && f.mapVersion===EDITION && f.ownsRoom(r.room,world) &&
    f.installation===r.installation && f.fileScope===r.fileScope && f.worldSaveId===r.worldSaveId &&
    f.saveEpoch===r.saveEpoch && f.terrainEpochRef===r.terrainEpochRef ? r : null;
}
function asMain(sql:string) { return sql.replace('CREATE TABLE ','CREATE TABLE main.'); }

/** Active genuine fresh installation only. Caller must roll back both tables
 * if this function throws and may expose the returned seal only after commit. */
export function installDawnTwoWaterlineIncumbent(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):string {
  const r=exactRoot(root,'install',world,raw);
  if (!r || !NPC_TABLE || direct(raw).length!==0 || world.frame!==0 || world.npcWirePositions()!==null ||
      world.playerCount!==0 || world.physics.bodies.size!==0) return denied();
  const original=seed(r.room.id), state=stateOf(original), personRef='dawn-aling:'+randomUUID();
  raw.exec(asMain(NPC_TABLE));
  raw.exec(asMain(DAWN_TWO_WATERLINE_INCUMBENT_DDL));
  if (!watchKey(raw) ||
      raw.run('INSERT INTO main.npcs ('+FIELD+') VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        [NPC,r.room.id,original.name,'ADULT',original.level,original.xp,JSON.stringify(original.classes),'[]','[]',null,state]).changes!==1 ||
      raw.run('INSERT INTO main.'+DAWN_TWO_WATERLINE_INCUMBENT_TABLE+' (slot,binding,person_ref) VALUES(1,?,?)',
        [binding(r),personRef]).changes!==1) return denied();
  const found=read(r,original);
  if (!found || found.state!==state || found.personRef!==personRef || !exactRoot(root,'install',world,raw)) return denied();
  return seal(found);
}

/** Strict same-file resume proof: no schema write, backfill, re-enrollment or
 * body/receipt priming. The attached live role must arrive again natively. */
export function validateDawnTwoWaterlineIncumbentResume(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):boolean {
  try {
    const r=exactRoot(root,'resume',world,raw);
    if (!r || !r.sections || world.npcWirePositions()!==null || world.playerCount!==0) return false;
    const found=read(r,seed(r.room.id));
    return !!found && seal(found)===r.sections.incumbent && exactRoot(root,'resume',world,raw)!==null;
  } catch {return false;}
}

type Mounted = Readonly<{
  room:DawnTwoWaterlinesRootView['room']; raw:SqlConnection; file:DawnTwoWaterlinesRootView['file'];
  inspect:(r:DawnTwoWaterlinesRootView)=>DawnTwoWaterlineOfficeEvidence|null;
  waitStatus:(r:DawnTwoWaterlinesRootView)=>DawnTwoWaterlineWaitStatus|null;
  primer:(r:DawnTwoWaterlinesRootView)=>boolean;
  capture:(r:DawnTwoWaterlinesRootView,root:DawnTwoWaterlinesRoot)=>string;
  advanceReturned:(v:DawnWestRoundtripRoomRootView,root:DawnWestRoundtripRoot,advance:()=>boolean)=>boolean;
  advanceTrioReturned:(v:DawnCreekOrchardRoomRootView,root:DawnCreekOrchardRoot,advance:()=>boolean)=>boolean;
}>;
const mounted = new WeakMap<WorldSim,Mounted>();
type DawnTwoWaterlineWaitStatus = 'ready'|'waiting';
export type DawnTwoWaterlineOfficeEvidence = Readonly<{
  issuerPersonRef:string; assignmentRef:string; assignmentGeneration:number; dutyRef:string; officeRef:string; frame:number;
}>;

/** This root is idle, genuine selected, committed and before first peer. Its
 * composer must already have verified all four original native terrain pages
 * and bound this exact grid lifetime, both after fresh install and on resume. */
export function mountDawnTwoWaterlineIncumbent(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):boolean {
  let retract:(()=>void)|undefined;
  try {
    const r=exactRoot(root,'mount',world,raw);
    if (!r || !r.sections || r.actor!==null || mounted.has(world) || world.npcWirePositions()!==null ||
        !world.terrainCollision || world.sizeCells!==SOURCE.engineSize ||
        !hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle')) return false;
    const f=readDawnTwoWaterlinesFile(r.file);
    if (!f || f.ownerId!==r.ownerId || f.raw!==raw || !f.ownsRoom(r.room,world)) return false;
    const members=r.room.members,bodies=world.physics.bodies,mode=f.mode,id=r.ownerId;
    const seat=members.get(id),p=r.room.playerState(id),body=bodies.get(id);
    // The short-lived genuine native Root owns the Room private member pin.
    // Neither an injected proof nor a generic RoomRuntime authority reaches this leaf.
    const paired=readOriginalDawnWestRoundtripFile(r.file);
    if ((r.westActiveVisit===undefined)!==(paired===null) ||
        (paired!==null&&(paired.roomForVisit(0)!==r.room||paired.worldForVisit(0)!==world))) return false;

    const trio=readOriginalDawnCreekOrchardFile(r.file);
    if ((r.creekOrchardActive===undefined)!==(trio===null) || (trio!==null&&
        (paired!==null||trio.roomForRegion('dawn')!==r.room||trio.worldForRegion('dawn')!==world))) return false;
    const parkedWest=mode==='reopen'&&paired!==null&&r.westActiveVisit===1,
      parkedTrio=mode==='reopen'&&trio!==null&&r.creekOrchardActive!==undefined&&r.creekOrchardActive.region!=='dawn',
      parked=parkedWest||parkedTrio;
    const retained=mode==='reopen'&&!parked ? r.pinCurrentOwnerMember() : null;
    const confirmedSeat=()=>{
      if (r.room.members!==members || world.physics.bodies!==bodies) return false;
      const empty=()=>members.size===0 && world.playerCount===0 && bodies.size===0 && r.room.state.players.length===0 &&
        seat===undefined && body===undefined && p===undefined;
      if (mode==='create') return r.sections?.player==='unadmitted' && r.frame===0 && empty();
      // The incumbent is in its original room; the active owner is not.
      // The parked incumbent can only mount under its exact file's own cut.
      if (parked) return !!r.sections&&r.sections.player!=='unadmitted'&&empty()&&
        exactRoot(root,'mount',world,raw)===r&&
        (parkedWest?paired?.roomForVisit(0)===r.room:
          parkedTrio&&trio!==null&&trio.roomForRegion('dawn')===r.room&&trio.worldForRegion('dawn')===world);

      if (mode!=='reopen' || !r.sections || r.sections.player==='unadmitted' || members.size!==1 ||
          world.playerCount!==1 || bodies.size!==1 || !seat || seat.userId!==id || seat.role!==RoomRole.OWNER ||
          !seat.connected || typeof seat.token!=='string' || seat.token.length===0 || members.get(id)!==seat ||
          !body || body.id!==id || bodies.get(id)!==body || !p || p.id!==id || r.room.playerState(id)!==p ||
          !retained || retained.body!==body || !retained.current()) return false;
      const pos=world.playerPosition(id);
      return !!pos && Number.isFinite(body.x) && Number.isFinite(body.y) && Number.isFinite(body.z) &&
        pos.x===body.x && pos.y===body.y && pos.z===body.z &&
        p.x===body.x && p.y===body.y && p.z===body.z && retained.current();
    };
    if (!confirmedSeat()) return false;
    const original=seed(r.room.id), found=read(r,original);
    if (!found || seal(found)!==r.sections.incumbent) return false;
    const accepted:Read=found;
    const mountFrame=r.frame, stride=frameStrideAtRate(NPC_LIVE_TICK_HZ,TICK_HZ);
    if (stride!==4 || !Number.isSafeInteger(mountFrame) || mountFrame<0) return false;
    const firstDue=mountFrame + stride - (mountFrame % stride);
    if (!tickDueAtRate(firstDue,NPC_LIVE_TICK_HZ,TICK_HZ)) return false;
    const {room,file,installation,terrainEpochRef}=r, {grid,fluid,physics}=world;
    const [nx,ny]=SITE.notice.at, cx=nx>>4, cy=ny>>4, chunk=grid.getChunk(cx,cy);
    if (!chunk || SITE.notice.obj!==516 || nx!==12 || ny!==11) return false;
    const sameGround=()=>world.grid===grid && world.fluid===fluid && world.physics===physics;
    const nativeCell=([x,y]:Cell,obj:number)=>{
      const base=SOURCE.tiles[y*SOURCE.engineSize+x];
      return !!base && sameGround() && fluid.inBounds(x,y) && !!grid.getChunk(x>>4,y>>4) &&
        base.elev===Elevation.GROUND && base.base===BaseFluid.GRASS && base.obj===obj &&
        packTile(grid.fieldsAt(x,y))===packTile(base) && fluid.amountAt(x,y)===0 &&
        fluid.elev[fluid.index(x,y)]===Elevation.GROUND &&
        fluid.solid[fluid.index(x,y)]===Number(grid.isSolidAt(x,y)) && (obj!==0 || !grid.isSolidAt(x,y));
    };
    const dry=(p:Cell)=>nativeCell(p,0);
    if (!CORRIDOR.every(dry) || !dry(SITE.playerFoot) || !nativeCell(SITE.notice.at,516)) return false;
    const watchesBoard=chunk.watchObject(nx%CHUNK_W,ny%CHUNK_W,516);
    const board=()=>grid.getChunk(cx,cy)===chunk && watchesBoard() && nativeCell(SITE.notice.at,516);
    let mounting=true, terminal=false, capturing=false, hotState=accepted.state;
    let captureCurrent:(()=>boolean)|null=null;
    let returnedAmbient:(()=>boolean)|null=null;
    let planned:{frame:number;duty:string}|null=null;
    let arrival:{frame:number;duty:string}|null=null;
    const fileCurrent=(phase:'idle'|'active')=>{
      const f=readDawnTwoWaterlinesFile(file);
      if (!f || f.raw!==raw || f.mode!==mode || !f.ownsRoom(room,world) || !sameGround() ||
          f.installation!==installation || f.terrainEpochRef!==terrainEpochRef) return false;
      // The host cannot mark its live lifecycle ready until this synchronous
      // callback returns. Only the exact short-lived idle mount root can
      // satisfy factory reads in that window; never a turn, tick or writer.
      return f.current(phase) || (phase==='idle' && mounting && confirmedSeat() &&
        exactRoot(root,'mount',world,raw)===r);
    };
    const ambientCurrent=()=>fileCurrent('idle')||returnedAmbient?.()===true;
    const temporary=()=>{
      if ((!capturing && (terminal || !ambientCurrent())) || (capturing && captureCurrent?.()!==true)) return denied();
      return {...original,state:JSON.parse(hotState)} as NpcRow;
    };
    // Real native factory has one body; a narrow brain buffer may only update
    // its canonical state, not identity, inventory, generic tasks or ancestry.
    // No hot gameplay state is treated as a durable receipt.
    const store:LivingWorldStore={
      atomic:denied,
      getNpc:(id)=>id===NPC?temporary():null,
      listNpcs:(id,stage)=>id===room.id&&(stage===undefined||stage==='ADULT')?[temporary()]:[],
      upsertNpc:(row)=>{
        temporary();
        if (immutable(row)!==immutable(original)) return denied();
        hotState=stateOf(row);
      },
      npcItems:(id)=>{if(id!==NPC)return denied();temporary();return [];},
      adjustNpcItem:denied,upsertRelation:denied,getRelation:denied,
      upsertQuest:denied,getQuest:denied,listQuests:denied,dynamicQuestStats:denied,
      putEscrow:denied,getEscrowByQuest:denied,deleteEscrow:denied,
      appendChronicle:denied,listChronicle:denied,archiveNpc:denied,
      getGenealogy:(id)=>{if(id!==NPC)return denied();temporary();return null;},
      listGenealogy:denied,
    };
    function originalMorning(){
      const hour=NativeWorld.prototype.hourOfDay.call(world);
      if (!Number.isFinite(hour) || hour<6 || hour>=10 || !Number.isSafeInteger(world.frame) || world.frame<0) return null;
      const logicalDay=Math.floor(world.frame/(NativeWorld.WORLD_DAY_SEC*TICK_HZ) + NativeWorld.WORLD_START_HOUR/24);
      return accepted.personRef+':morning:'+logicalDay;
    }
    const path:ResidentPath={
      next(b){
        planned=null;
        arrival=null;
        if (terminal || !ambientCurrent() || b.npcId!==NPC || b.stage!=='ADULT' || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return null;
        const i=CORRIDOR.findIndex(([x,y])=>x===Math.floor(b.x)&&y===Math.floor(b.y));
        if (i<0) return {x:b.x,y:b.y}; // Do not teleport onto the corridor.
        const duty=originalMorning(),j=duty?CORRIDOR.length-1:0;
        const next=CORRIDOR[i+Math.sign(j-i)]!,lo=Math.min(i,j),hi=Math.max(i,j);
        if (!CORRIDOR.slice(lo,hi+1).every(dry) || (duty!==null && !board())) return {x:b.x,y:b.y};
        if (duty!==null) planned={frame:world.frame,duty};
        return {x:next[0]+.5,y:next[1]+.5};
      },
      arrived(b){
        const duty=originalMorning(),[x,y]=SITE.incumbentFoot;
        if (!terminal && ambientCurrent() && b.npcId===NPC && b.stage==='ADULT' &&
            duty!==null && planned?.frame===world.frame && planned.duty===duty && dry(SITE.incumbentFoot) && board() &&
            Math.hypot(b.x-x-.5,b.y-y-.5)<=.05)
          arrival={frame:world.frame,duty};
      },
    };
    const port=NativeWorld.prototype.npcLiveWorld.call(world,'move-and-attend');
    const live=createNpcLive(port,[authored()],room.id,SEED,store,undefined,undefined,path);
    if (!fileCurrent('idle') || !board() || !exactRoot(root,'mount',world,raw) || world.npcWirePositions()!==null) return false;
    NativeWorld.prototype.attachNpcLive.call(world,live);
    const attachment=NativeWorld.prototype.captureNpcLiveAttachment.call(world,live,port);
    retract=()=>{
      if (NativeWorld.prototype.captureNpcLiveAttachment.call(world,live,port)) NativeWorld.prototype.attachNpcLive.call(world,null);
    };
    let presence:ReturnType<typeof bindNativeNpcPresence>=null;
    try { presence=bindNativeNpcPresence(live,world,store); }
    catch { /* Discard only this newly mounted hook below. */ }
    if (!attachment || !presence || !board() || !fileCurrent('idle') ||
        !confirmedSeat() || exactRoot(root,'mount',world,raw)!==r ||
        !hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle')) {
      // Only detach the hook this exact candidate installed.
      mounting=false;
      retract();
      return false;
    }
    mounting=false;
    const sameEnrollment=(cut:DawnTwoWaterlinesRootView)=>{
      const found=read(cut,original);
      return found && found.schema===accepted.schema && seal(found)===seal(accepted) ? found : null;
    };
    function validPlayer(cut:DawnTwoWaterlinesRootView,body=cut.actor?.body) {
      const id=cut.ownerId,[fx,fy]=SITE.playerFoot;
      if (!body || body.id!==id || world.playerCount!==1 || physics.bodies.get(id)!==body || !dry(SITE.playerFoot) ||
          !Number.isFinite(body.x) || !Number.isFinite(body.y) ||
          body.x<fx+RADIUS_PLAYER || body.x>fx+1-RADIUS_PLAYER || body.y<fy+RADIUS_PLAYER || body.y>fy+1-RADIUS_PLAYER) return false;
      const p=world.playerPosition(id),v=world.vitalsOf(id);
      return !!p && p.x===body.x && p.y===body.y && p.z===0 && !!v && !v.downed && Number.isFinite(v.hp) && v.hp>0 &&
        body.z===0 && body.vz===0 && body.radius===RADIUS_PLAYER && body.state===BodyState.NORMAL &&
        world.bodyStateOf(id)===BodyState.NORMAL && body.carriedBy===null && body.carrying===null &&
        physics.groundZAt(body.x,body.y)===0 && !physics.isBlockedAt(body.x,body.y,body.radius);
    }
    function inspect(cut:DawnTwoWaterlinesRootView):DawnTwoWaterlineOfficeEvidence|null {
      const duty=originalMorning(),[x,y]=SITE.incumbentFoot;
      if (terminal || !fileCurrent('active') || cut.room!==room || cut.file!==file || cut.frame!==world.frame ||
          !attachment!.current() || live.storeHealth().failing || !duty || !arrival || arrival.duty!==duty ||
          arrival.frame>cut.frame || cut.frame-arrival.frame>=TICK_HZ/NPC_LIVE_TICK_HZ ||
          !dry(SITE.incumbentFoot) || !board() || !validPlayer(cut) || !sameEnrollment(cut)) return null;
      const b=presence!.bodyOf(NPC,cut.frame);
      if (!b || b.npcId!==NPC || b.stage!=='ADULT' || Math.hypot(b.x-x-.5,b.y-y-.5)>.05 ||
          !board() || !validPlayer(cut) || cut.frame!==world.frame || !attachment!.current() || !fileCurrent('active')) return null;
      return Object.freeze({issuerPersonRef:accepted.personRef,
        assignmentRef:accepted.personRef+':office-assignment:1',assignmentGeneration:ASSIGNMENT_GENERATION,
        dutyRef:duty,officeRef:accepted.personRef+':office:516',frame:cut.frame});
    }
    /** Pure selected idle readiness. A failed source is not off-duty. */
    function waitStatus(cut:DawnTwoWaterlinesRootView):DawnTwoWaterlineWaitStatus|null {
      if (cut.actor!==null || cut.phase!=='idle' || terminal || !fileCurrent('idle') ||
          cut.room!==room || cut.file!==file || cut.frame!==world.frame || !attachment!.current() ||
          live.storeHealth().failing || !CORRIDOR.every(dry) || !board() || !sameEnrollment(cut)) return null;
      const member=cut.pinCurrentOwnerMember();
      if (!member?.current() || !validPlayer(cut,member.body)) return null;
      const b=presence!.bodyOf(NPC,cut.frame), hour=NativeWorld.prototype.hourOfDay.call(world);
      if (!b || b.npcId!==NPC || b.stage!=='ADULT' || !Number.isFinite(b.x) || !Number.isFinite(b.y) ||
          !CORRIDOR.some(([x,y])=>Math.floor(b.x)===x&&Math.floor(b.y)===y) ||
          !Number.isFinite(hour) || hour<0 || hour>=24 || !Number.isSafeInteger(cut.frame) || cut.frame<0) return null;
      const duty=originalMorning(),[x,y]=SITE.incumbentFoot;
      if (!member.current() || !validPlayer(cut,member.body) || !board() ||
          !CORRIDOR.every(dry) || cut.frame!==world.frame || !attachment!.current() ||
          live.storeHealth().failing || !fileCurrent('idle') || !sameEnrollment(cut)) return null;
      // Waiting is only an observation with all sources still present and
      // sane. It does not approve another shift, advance the world or stamp
      // a receipt; only the exact active report below can produce evidence.
      return duty!==null && !!arrival && arrival.duty===duty && arrival.frame<=cut.frame &&
        cut.frame-arrival.frame<TICK_HZ/NPC_LIVE_TICK_HZ && Math.hypot(b.x-x-.5,b.y-y-.5)<=.05
        ? 'ready' : 'waiting';
    }
    /** The current attachment has not reached its one original first due
     * 8 Hz step yet. This is not a body or any duty observation. Only a
     * selected owner's explicit wait may request <=4 paced 32 Hz frames. */
    function primer(cut:DawnTwoWaterlinesRootView):boolean {
      if (cut.actor!==null || cut.phase!=='idle' || terminal || !fileCurrent('idle') ||
          cut.room!==room || cut.file!==file || cut.frame!==world.frame || !attachment!.current() ||
          live.storeHealth().failing || !CORRIDOR.every(dry) || !board() || !sameEnrollment(cut) ||
          cut.frame<mountFrame || cut.frame>=firstDue || firstDue>0xffffffff ||
          presence!.inFrame(cut.frame) || presence!.bodyOf(NPC,cut.frame)!==null) return false;
      const member=cut.pinCurrentOwnerMember();
      if (!member?.current() || !validPlayer(cut,member.body)) return false;
      const initial=readBrain(accepted.row.state);
      // A valid persisted enrollment/brain is needed before permitting any
      // primer frames, but must never be mistaken for a native body.
      if (!initial || !CORRIDOR.some(([x,y])=>Math.floor(initial.x)===x&&Math.floor(initial.y)===y)) return false;
      return member.current() && validPlayer(cut,member.body) && attachment!.current() &&
        !live.storeHealth().failing && board() && CORRIDOR.every(dry) && cut.frame===world.frame &&
        !presence!.inFrame(cut.frame) && !!sameEnrollment(cut) && fileCurrent('idle');
    }
    function advanceReturned(v:DawnWestRoundtripRoomRootView,westRoot:DawnWestRoundtripRoot,advance:()=>boolean):boolean{
      // During one true v4 return step only, keep the original resident's
      // native ambient buffer working. Old office/quest reads still require
      // a separate origin-only turn, which can never be minted on visit 2.
      const parkedRead=()=>paired!==null&&readOriginalDawnWestRoundtripFile(file)===paired&&
        v.visit===2&&v.writerGeneration===2&&v.dawnRoom===room&&v.dawnWorld===world&&
        readDawnWestRoundtripRoomRoot(westRoot,'move',room,world,raw,'idle')===v&&
        sameGround()&&attachment!.current()&&!terminal;
      if(returnedAmbient!==null||!parkedRead()||world.frame!==v.frame||live.storeHealth().failing)return false;
      returnedAmbient=parkedRead;
      try{return advance()&&parkedRead()&&world.frame===v.frame+1&&!live.storeHealth().failing;}
      finally{returnedAmbient=null;}
    }
    function advanceTrioReturned(v:DawnCreekOrchardRoomRootView,trioRoot:DawnCreekOrchardRoot,advance:()=>boolean):boolean{
      // Only the original ambient NPC may step here. Original office, postal
      // and bookmark action roots remain exclusive to the initial Dawn visit.
      const current=()=>trio!==null&&readOriginalDawnCreekOrchardFile(file)===trio&&
        (v.visit===2||v.visit===4)&&v.region==='dawn'&&v.writerGeneration===v.visit&&
        trio.roomForRegion('dawn')===room&&trio.worldForRegion('dawn')===world&&
        readDawnCreekOrchardRoomRoot(trioRoot,'move',room,world,raw,'idle')===v&&
        sameGround()&&attachment!.current()&&!terminal;
      if(returnedAmbient!==null||!current()||world.frame!==v.frame||live.storeHealth().failing)return false;
      returnedAmbient=current;
      try{return advance()&&current()&&world.frame===v.frame+1&&!live.storeHealth().failing;}
      finally{returnedAmbient=null;}
    }
    function capture(cut:DawnTwoWaterlinesRootView,captureRoot:DawnTwoWaterlinesRoot):string {
      const admittedCapture=()=>fileCurrent('active')||((cut.westActiveVisit===1||cut.westActiveVisit===2)&&
        paired!==null&&readOriginalDawnWestRoundtripFile(file)===paired&&
        paired.roomForVisit(0)===room&&paired.worldForVisit(0)===world&&sameGround()&&
        exactRoot(captureRoot,'capture',world,raw)===cut)||(
        cut.creekOrchardActive!==undefined&&cut.creekOrchardActive.visit>0&&
        trio!==null&&readOriginalDawnCreekOrchardFile(file)===trio&&
        trio.roomForRegion('dawn')===room&&trio.worldForRegion('dawn')===world&&sameGround()&&
        exactRoot(captureRoot,'capture',world,raw)===cut);
      if (terminal || returnedAmbient!==null || !admittedCapture() || cut.room!==room || cut.file!==file || !attachment!.current() ||
          live.storeHealth().failing || !sameEnrollment(cut) || cut.frame!==world.frame) return denied();
      // A terminal capture is never replayed in this running body. If outer
      // commit is uncertain, the selected host retires the world and cold
      // resume checks only its actually durable file.
      terminal=true; capturing=true; captureCurrent=admittedCapture;
      try {
        live.flush();
        if (!sameEnrollment(cut) || !attachment!.current() || !admittedCapture() || cut.frame!==world.frame) return denied();
        if (hotState!==accepted.state && raw.run(
            "UPDATE main.npcs SET state_json=? WHERE npc_id=? AND room_id=? AND stage='ADULT' AND state_json=?",
            [hotState,NPC,room.id,accepted.state]).changes!==1) return denied();
        const found=read(cut,original);
        if (!found || found.state!==hotState || found.personRef!==accepted.personRef || found.schema!==accepted.schema ||
            !attachment!.current() || !admittedCapture() || cut.frame!==world.frame) return denied();
        return seal(found);
      } finally {capturing=false; captureCurrent=null;}
    }
    mounted.set(world,Object.freeze({room,raw,file,inspect,waitStatus,primer,capture,advanceReturned,advanceTrioReturned}));
    return true;
  } catch {retract?.();return false;}
}

/** No general town stepping authority: the true returned owner must
 * already hold a scoped native private v4 move root for this Dawn world. */
export function advanceDawnWestRoundtripIncumbentFrame(root:DawnWestRoundtripRoot,
    room:DawnTwoWaterlinesRootView['room'],world:WorldSim,raw:SqlConnection,advance:()=>boolean):boolean {
  const v=readDawnWestRoundtripRoomRoot(root,'move',room,world,raw,'idle'),m=mounted.get(world);
  return !!v&&v.visit===2&&v.operation==='move'&&!!m&&m.room===room&&m.raw===raw&&m.file===v.file&&
    m.advanceReturned(v,root,advance);
}

/** Only the actual returned Dawn visit grants a scoped ambient step. */
export function advanceDawnCreekOrchardIncumbentFrame(root:DawnCreekOrchardRoot,
    room:DawnTwoWaterlinesRootView['room'],world:WorldSim,raw:SqlConnection,advance:()=>boolean):boolean {
  const v=readDawnCreekOrchardRoomRoot(root,'move',room,world,raw,'idle'),m=mounted.get(world);
  return !!v&&(v.visit===2||v.visit===4)&&v.region==='dawn'&&v.operation==='move'&&
    !!m&&m.room===room&&m.raw===raw&&m.file===v.file&&m.advanceTrioReturned(v,root,advance);
}

export function captureDawnTwoWaterlineIncumbent(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):string {
  const r=exactRoot(root,'capture',world,raw),m=mounted.get(world);
  if (!r || !m || m.room!==r.room || m.raw!==raw || m.file!==r.file) return denied();
  const out=m.capture(r,root);
  if (!exactRoot(root,'capture',world,raw)) return denied();
  return out;
}

/** Current actual source, not a producer of archived observations. A caller
 * repeats this in the same owned transaction after its exact journal CAS. */
export function readDawnTwoWaterlineOfficeReceipt(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):DawnTwoWaterlineOfficeEvidence|null {
  try {
    const r=exactRoot(root,'turn',world,raw),m=mounted.get(world);
    if (!r || r.actor?.action!=='report-at-office' || !m || m.room!==r.room || m.raw!==raw || m.file!==r.file ||
        !hasCurrentDawnTwoWaterlinesOffice(root,world,raw)) return null;
    const result=m.inspect(r);
    return result && hasCurrentDawnTwoWaterlinesOffice(root,world,raw) && exactRoot(root,'turn',world,raw) ? result : null;
  } catch {return null;}
}

/** A genuinely bound owner may observe the existing native morning arrival
 * or wait at the original dry office foot. No role receipt or writer. */
export function readDawnTwoWaterlineOfficeWaitStatus(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):DawnTwoWaterlineWaitStatus|null {
  try {
    const r=exactRoot(root,'turn',world,raw,true),m=mounted.get(world);
    if (!r || r.actor!==null || !m || m.room!==r.room || m.raw!==raw || m.file!==r.file ||
        !hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle')) return null;
    const result=m.waitStatus(r);
    return result && hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle') &&
      exactRoot(root,'turn',world,raw,true)===r ? result : null;
  } catch {return null;}
}

/** A positive pre-first-step attachment observation, separate from the
 * 'ready'/'waiting' role-body read. No signer's body or receipt asserted. */
export function isDawnTwoWaterlineOfficeWaitPrimer(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection):boolean {
  try {
    const r=exactRoot(root,'turn',world,raw,true),m=mounted.get(world);
    return !!r && r.actor===null && !!m && m.room===r.room && m.raw===raw && m.file===r.file &&
      hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle') && m.primer(r) &&
      hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle') && exactRoot(root,'turn',world,raw,true)===r;
  } catch {return false;}
}

/** Two original Windpass adults, their true native movement and immutable
 * appointment table. Only File install/capture can write durable rows. */
import { createHash,randomUUID } from 'node:crypto';
import { TICK_HZ,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { LIVING_WORLD_DDL } from '../db/livingworld_schema.ts';
import { createMemoryLivingWorldStore } from '../db/livingworld_memory_store.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { WorldSim,mulberry32 } from '../sim/world_sim.ts';
import type { NpcDef } from './defs.ts';
import type { LivingWorldStore,NpcRow } from './livingworld_types.ts';
import { bindNativeNpcPresence,createNpcLive,NPC_LIVE_TICK_HZ } from './npc_live.ts';
import { readBrain,seedNpcsFromDefs,type ResidentPath } from './npc_sim.ts';
import { r2RegionalResidentLifeFor } from './r2_regional_resident_life_content.ts';
import { WINDPASS_MAP } from '../world/chapters/crimson_windpass_scene.ts';
import { WIND_SHIFT_ORDER_LAYOUT,WIND_SHIFT_ORDER_REST,WIND_SHIFT_ORDER_SEED }
  from '../world/r2_wind_own_shift_order_layout.ts';
import { windShiftOrderDryFoot,windShiftOrderNativeWord } from '../world/r2_wind_own_shift_order_geometry.ts';
import { windShiftActualClock,windShiftOrderRef,type WindShiftOrderScope } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import { WIND_SHIFT_ORDER_DUTIES,WIND_SHIFT_ORDER_NAMES,WIND_SHIFT_ORDER_NPCS,
  isOriginalWindShiftOrderResidentWalkWord,windShiftCurrentDuty,windShiftOrderResidentCell,windShiftOrderResidentNext,
  type WindShiftOrderDutySite,type WindShiftOrderNpc } from './r2_wind_own_shift_order_schedule.ts';

export const WIND_SHIFT_INCUMBENTS_TABLE='r2_original_wind_shift_order_incumbents_v1';
export const WIND_SHIFT_APPOINTMENTS_TABLE='r2_original_wind_shift_order_appointments_v1';
export const WIND_SHIFT_INCUMBENTS_DDL=`CREATE TABLE r2_original_wind_shift_order_incumbents_v1 (
  slot INTEGER PRIMARY KEY NOT NULL CHECK(slot BETWEEN 1 AND 2), npc_id TEXT NOT NULL, person_ref TEXT NOT NULL,
  installation TEXT NOT NULL, room_id TEXT NOT NULL, save_epoch TEXT NOT NULL
) STRICT`;
export const WIND_SHIFT_APPOINTMENTS_DDL=`CREATE TABLE r2_original_wind_shift_order_appointments_v1 (
  slot INTEGER PRIMARY KEY NOT NULL CHECK(slot BETWEEN 1 AND 5), site TEXT NOT NULL, npc_id TEXT NOT NULL,
  person_ref TEXT NOT NULL, appointment_id TEXT NOT NULL, appointment_version TEXT NOT NULL,
  start_minute INTEGER NOT NULL, end_minute INTEGER NOT NULL, foot_x INTEGER NOT NULL, foot_y INTEGER NOT NULL
) STRICT`;
export const WIND_SHIFT_NATIVE_NPCS_DDL=LIVING_WORLD_DDL.split(';').map(s=>s.trim())
  .find(s=>s.startsWith('CREATE TABLE IF NOT EXISTS npcs ('))?.replace('CREATE TABLE IF NOT EXISTS ','CREATE TABLE ');
const SITES=['shelf','bath','lower','upper','w8'] as const;
const FIELD='npc_id,room_id,name,stage,level,xp,classes_json,traits_json,parents_json,home_room_id,state_json';
const denied=():never=>{throw Error('No selected Windpass native incumbent operation');};
const immutable=(r:NpcRow)=>JSON.stringify([r.npcId,r.roomId,r.name,r.stage,r.level,r.xp,r.classes,r.traits,r.parents,r.homeRoomId]);
const roomSeed=745;
function definitions():readonly NpcDef[]{
  const author=r2RegionalResidentLifeFor('crimson-windpass',WINDPASS_MAP);
  return WIND_SHIFT_ORDER_NPCS.map(id=>{
    const r=author?.rows.find(a=>a.person===id),[x,y]=WIND_SHIFT_ORDER_REST[id];
    const site=WIND_SHIFT_ORDER_LAYOUT[id==='r2-windpass-zhushao'?'shelf':'bath'];
    if(!r||r.name!==WIND_SHIFT_ORDER_NAMES[id]||r.clock!=='native-world'||r.home[0]!==x||r.home[1]!==y||
       r.post[0]!==site.post[0]||r.post[1]!==site.post[1]||r.listener[0]!==site.foot[0]||r.listener[1]!==site.foot[1]||
       r.fixture[0]!==site.at[0]||r.fixture[1]!==site.at[1]||r.fixture[2]!==site.obj)return denied();
    return Object.freeze({id,name:r.name,home:Object.freeze({x,y}),lines:Object.freeze([r.opening])});
  });
}
function seed(roomId:string):readonly NpcRow[]{
  const store=createMemoryLivingWorldStore(),defs=definitions();
  const report=seedNpcsFromDefs(store,defs,roomId,mulberry32(roomSeed),()=>[]);
  if(report.created.length!==2||WIND_SHIFT_ORDER_NPCS.some(id=>!report.created.includes(id))||
     report.skipped.length||report.issued.length)return denied();
  return WIND_SHIFT_ORDER_NPCS.map(id=>store.getNpc(id)??denied());
}
function canonical(row:NpcRow):string{
  const id=row.npcId as WindShiftOrderNpc,b=readBrain(row.state),home=WIND_SHIFT_ORDER_REST[id];
  if(!b||!home||row.stage!=='ADULT'||Object.keys(row.state).length!==1||!Object.hasOwn(row.state,'brain')||
     b.homeX!==home[0]+.5||b.homeY!==home[1]+.5||!Number.isFinite(b.hp)||b.hp<=0||
     !windShiftOrderResidentCell(id,b.x,b.y))return denied();
  const encoded=encodeOriginalLivingWorldNpcState({brain:{...b}});
  if(encodeOriginalLivingWorldNpcState(row.state)!==encoded||encoded.length>8192)return denied();
  return encoded;
}
type Entry=Readonly<{id:WindShiftOrderNpc;personRef:string;row:NpcRow;stored:string}>;
type Cut=Readonly<{entries:readonly Entry[];digest:string}>;
function values(s:WindShiftOrderScope,site:WindShiftOrderDutySite,p:Entry){
  const a=WIND_SHIFT_ORDER_DUTIES[site],foot=WIND_SHIFT_ORDER_LAYOUT[site].post;
  return [site,a.person,p.personRef,site+':'+p.personRef,s.appointmentVersion,a.from,a.to,foot[0],foot[1]] as const;
}
export function readOriginalWindShiftOrderIncumbents(raw:SqlConnection,s:WindShiftOrderScope):Cut|null{
  try{
    const base=seed(s.roomId),db=raw.all('SELECT '+FIELD+' FROM main.npcs ORDER BY npc_id',[]);
    const scopes=raw.all('SELECT * FROM main.'+WIND_SHIFT_INCUMBENTS_TABLE+' ORDER BY slot',[]);
    const roles=raw.all('SELECT * FROM main.'+WIND_SHIFT_APPOINTMENTS_TABLE+' ORDER BY slot',[]),entries:Entry[]=[];
    if(db.length!==2||scopes.length!==2||roles.length!==5)return null;
    for(const [i,id] of WIND_SHIFT_ORDER_NPCS.entries()){
      const n=db.find(row=>row.npc_id===id),p=scopes[i],original=base[i];
      if(!n||!p||!original||p.slot!==i+1||p.npc_id!==id||p.installation!==s.installation||p.room_id!==s.roomId||
         p.save_epoch!==s.saveEpoch||typeof p.person_ref!=='string'||!p.person_ref.startsWith(id+':')||
         !windShiftOrderRef(p.person_ref.slice(id.length+1))||n.room_id!==s.roomId||n.name!==original.name||
         n.stage!=='ADULT'||n.level!==original.level||n.xp!==original.xp||
         n.classes_json!==JSON.stringify(original.classes)||n.traits_json!=='[]'||n.parents_json!=='[]'||
         n.home_room_id!==null||typeof n.state_json!=='string'||n.state_json.length>8192)return null;
      const row={...original,state:JSON.parse(n.state_json)} as NpcRow;
      if(!row.state||Object.getPrototypeOf(row.state)!==Object.prototype||canonical(row)!==n.state_json)return null;
      entries.push(Object.freeze({id,personRef:p.person_ref,row,stored:n.state_json}));
    }
    for(const [i,site] of SITES.entries()){
      const r=roles[i],p=entries.find(q=>q.id===WIND_SHIFT_ORDER_DUTIES[site].person);
      if(!r||!p||r.slot!==i+1||JSON.stringify([r.site,r.npc_id,r.person_ref,r.appointment_id,
        r.appointment_version,r.start_minute,r.end_minute,r.foot_x,r.foot_y])!==JSON.stringify(values(s,site,p)))return null;
    }
    return Object.freeze({entries:Object.freeze(entries),digest:createHash('sha256')
      .update(JSON.stringify([s,entries.map(e=>[e.id,e.personRef,immutable(e.row),e.stored]),roles])).digest('hex')});
  }catch{return null;}
}
export function installOriginalWindShiftOrderIncumbents(raw:SqlConnection,s:WindShiftOrderScope):Cut{
  if(!WIND_SHIFT_NATIVE_NPCS_DDL)return denied();
  raw.exec(WIND_SHIFT_NATIVE_NPCS_DDL);raw.exec(WIND_SHIFT_INCUMBENTS_DDL);raw.exec(WIND_SHIFT_APPOINTMENTS_DDL);
  const base=seed(s.roomId),entries=base.map((row,i)=>{
    const id=WIND_SHIFT_ORDER_NPCS[i]??denied(),personRef=id+':'+randomUUID(),stored=canonical(row);
    if(raw.run('INSERT INTO main.npcs ('+FIELD+') VALUES (?,?,?,?,?,?,?,?,?,?,?)',
       [id,s.roomId,row.name,row.stage,row.level,row.xp,JSON.stringify(row.classes),'[]','[]',null,stored]).changes!==1||
       raw.run('INSERT INTO main.'+WIND_SHIFT_INCUMBENTS_TABLE+' VALUES (?,?,?,?,?,?)',
         [i+1,id,personRef,s.installation,s.roomId,s.saveEpoch]).changes!==1)return denied();
    return Object.freeze({id,personRef,row,stored});
  });
  for(const [i,site] of SITES.entries()){
    const p=entries.find(q=>q.id===WIND_SHIFT_ORDER_DUTIES[site].person)??denied();
    if(raw.run('INSERT INTO main.'+WIND_SHIFT_APPOINTMENTS_TABLE+' VALUES (?,?,?,?,?,?,?,?,?,?)',
      [i+1,...values(s,site,p)]).changes!==1)return denied();
  }
  return readOriginalWindShiftOrderIncumbents(raw,s)??denied();
}
const mounted=new WeakMap<WorldSim,Readonly<{
  raw:SqlConnection;scope:WindShiftOrderScope;observe(site:WindShiftOrderDutySite,phase:'idle'|'active'):WindShiftOrderDuty|null;
  capture(current:()=>boolean):Cut|null;
}>>();
export type WindShiftOrderDuty=Readonly<{site:WindShiftOrderDutySite;personRef:string;appointed:
  (NonNullable<ReturnType<typeof windShiftCurrentDuty>>&{frame:number})|null}>;
export function mountOriginalWindShiftOrderIncumbents(raw:SqlConnection,s:WindShiftOrderScope,world:WorldSim,
  current:(p:'idle'|'active')=>boolean):boolean{
  if(mounted.has(world)||world.npcWirePositions()!==null||!current('idle'))return false;
  const saved=readOriginalWindShiftOrderIncumbents(raw,s);
  if(!saved||s.roomId!==world.roomId)return false;
  const entries=saved.entries,hot=new Map(entries.map(p=>[p.id,p.stored]));
  const arrivals=new Map<WindShiftOrderNpc,{frame:number;site:WindShiftOrderDutySite;dutyRef:string}>();
  const plans=new Map<WindShiftOrderNpc,{frame:number;site:WindShiftOrderDutySite;dutyRef:string}>();
  const field={grid:world.grid,fluid:world.fluid,physics:world.physics};
  const sameWorld=()=>field.grid===world.grid&&field.fluid===world.fluid&&field.physics===world.physics;
  let terminal=false,flushing:(()=>boolean)|null=null;
  const ambient=()=>!terminal&&sameWorld()&&current('idle');
  const row=(id:string):NpcRow|null=>{
    if(!ambient()&&flushing?.()!==true)return denied();
    const p=entries.find(q=>q.id===id),state=p?hot.get(p.id):null;
    return p&&state?{...p.row,state:JSON.parse(state)}:null;
  };
  const store:LivingWorldStore={
    atomic:denied,getNpc:row,listNpcs:(room,stage)=>room===s.roomId&&(stage===undefined||stage==='ADULT')?
      entries.map(p=>row(p.id)??denied()):[],
    upsertNpc:r=>{
      const old=row(r.npcId);
      if(!old||immutable(old)!==immutable(r))return denied();
      hot.set(r.npcId as WindShiftOrderNpc,canonical(r));
    },
    npcItems:id=>row(id)?[]:denied(),adjustNpcItem:denied,upsertRelation:denied,getRelation:denied,
    upsertQuest:denied,getQuest:denied,listQuests:denied,dynamicQuestStats:denied,putEscrow:denied,getEscrowByQuest:denied,
    deleteEscrow:denied,appendChronicle:denied,listChronicle:denied,archiveNpc:denied,
    getGenealogy:id=>row(id)?null:denied(),listGenealogy:denied,
  };
  const expectedDuty=(id:WindShiftOrderNpc)=>{
    const p=entries.find(q=>q.id===id);
    if(!p||!windShiftActualClock(world.frame))return null;
    for(const site of SITES){
      if(WIND_SHIFT_ORDER_DUTIES[site].person!==id)continue;
      const duty=windShiftCurrentDuty(world.frame,site,p.personRef);
      if(duty)return {site,dutyRef:duty.dutyRef};
    }
    return null;
  };
  const path:ResidentPath={
    next(b){
      const id=b.npcId as WindShiftOrderNpc;plans.delete(id);
      if(!ambient()||b.stage!=='ADULT'||!WIND_SHIFT_ORDER_NPCS.includes(id))return null;
      const target=windShiftOrderResidentNext(id,world.frame,b.x,b.y);
      if(!target||!isOriginalWindShiftOrderResidentWalkWord(windShiftOrderNativeWord(world,...target)))return {x:b.x,y:b.y};
      const duty=expectedDuty(id);
      if(duty)plans.set(id,{frame:world.frame,...duty});
      return {x:target[0]+.5,y:target[1]+.5};
    },
    arrived(b){
      const id=b.npcId as WindShiftOrderNpc,d=expectedDuty(id),p=plans.get(id);
      if(!ambient()||b.stage!=='ADULT'||!d||!p||p.frame!==world.frame||p.site!==d.site||p.dutyRef!==d.dutyRef)return;
      const [x,y]=WIND_SHIFT_ORDER_LAYOUT[d.site].post;
      if(Math.hypot(b.x-x-.5,b.y-y-.5)<=.05&&windShiftOrderDryFoot(world,b.x,b.y,0,RADIUS_PLAYER))arrivals.set(id,p);
    },
  };
  let retract:(()=>void)|null=null;
  try{
    if(WorldSim.WORLD_DAY_SEC!==1200||WorldSim.WORLD_START_HOUR!==6||TICK_HZ!==32||
       world.worldSeed!==WIND_SHIFT_ORDER_SEED)return false;
    const port=WorldSim.prototype.npcLiveWorld.call(world,'move-and-attend');
    const live=createNpcLive(port,definitions(),world.roomId,roomSeed,store,undefined,undefined,path);
    if(!ambient()||world.npcWirePositions()!==null)return false;
    WorldSim.prototype.attachNpcLive.call(world,live);
    retract=()=>{if(WorldSim.prototype.captureNpcLiveAttachment.call(world,live,port))WorldSim.prototype.attachNpcLive.call(world,null);};
    const attachment=WorldSim.prototype.captureNpcLiveAttachment.call(world,live,port),presence=bindNativeNpcPresence(live,world,store);
    if(!attachment||!presence||!ambient()||live.storeHealth().failing){retract();return false;}
    const observe=(site:WindShiftOrderDutySite,phase:'idle'|'active'):WindShiftOrderDuty|null=>{
      const frame=world.frame,p=entries.find(q=>q.id===WIND_SHIFT_ORDER_DUTIES[site].person);
      const attached=()=>!terminal&&sameWorld()&&current(phase)&&world.frame===frame&&attachment.current()&&!live.storeHealth().failing;
      if(!p||!attached()||readOriginalWindShiftOrderIncumbents(raw,s)?.digest!==saved.digest)return null;
      const d=windShiftCurrentDuty(frame,site,p.personRef),b=presence.bodyOf(p.id,frame),a=arrivals.get(p.id);
      const [x,y]=WIND_SHIFT_ORDER_LAYOUT[site].post;
      const appointed=d&&b&&a&&b.npcId===p.id&&b.stage==='ADULT'&&a.site===site&&a.dutyRef===d.dutyRef&&
        a.frame<=frame&&frame-a.frame<TICK_HZ/NPC_LIVE_TICK_HZ&&Math.hypot(b.x-x-.5,b.y-y-.5)<=.05&&
        windShiftOrderDryFoot(world,b.x,b.y,0,RADIUS_PLAYER)?Object.freeze({...d,frame}):null;
      return attached()?Object.freeze({site,personRef:p.personRef,appointed}):null;
    };
    const capture=(valid:()=>boolean):Cut|null=>{
      const frame=world.frame;
      if(terminal||!sameWorld()||!attachment.current()||!valid()||live.storeHealth().failing||
         readOriginalWindShiftOrderIncumbents(raw,s)?.digest!==saved.digest)return null;
      terminal=true;flushing=()=>valid()&&sameWorld()&&world.frame===frame&&attachment.current();
      try{
        live.flush();
        if(!flushing()||live.storeHealth().failing)return null;
        for(const e of entries){
          const n=hot.get(e.id);
          if(!n||n!==e.stored&&raw.run("UPDATE main.npcs SET state_json=? WHERE npc_id=? AND room_id=? AND stage='ADULT' AND state_json=?",
             [n,e.id,s.roomId,e.stored]).changes!==1)return null;
        }
        const after=readOriginalWindShiftOrderIncumbents(raw,s);
        return after&&after.entries.every(e=>e.stored===hot.get(e.id)&&e.personRef===entries.find(p=>p.id===e.id)?.personRef)&&
          flushing()?after:null;
      }finally{flushing=null;}
    };
    mounted.set(world,Object.freeze({raw,scope:s,observe,capture}));return true;
  }catch{retract?.();return false;}
}
export function observeOriginalWindShiftOrderDuty(raw:SqlConnection,s:WindShiftOrderScope,world:WorldSim,
  site:WindShiftOrderDutySite,phase:'idle'|'active'){
  const m=mounted.get(world);
  return m?.raw===raw&&m.scope===s?m.observe(site,phase):null;
}
export function captureOriginalWindShiftOrderIncumbents(raw:SqlConnection,s:WindShiftOrderScope,world:WorldSim,current:()=>boolean){
  const m=mounted.get(world);
  return m?.raw===raw&&m.scope===s?m.capture(current):null;
}

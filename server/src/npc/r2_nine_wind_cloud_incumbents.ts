/** Real selected-edition adults and appointments. No wire NPC name/position,
 * old save identity, procedural role, or synthetic visual body is authority. */
import { randomUUID } from 'node:crypto';
import { packTile,unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER,TICK_HZ } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { WIND_SHIFT_SITES,windShiftActualClock,windShiftOrderRef } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../db/livingworld_memory_store.ts';
import { encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import { WorldSim,mulberry32 } from '../sim/world_sim.ts';
import type { LivingWorldStore,NpcRow } from './livingworld_types.ts';
import type { NpcDef } from './defs.ts';
import { bindNativeNpcPresence,createNpcLive,NPC_LIVE_TICK_HZ } from './npc_live.ts';
import { readBrain,seedNpcsFromDefs,type ResidentPath } from './npc_sim.ts';
import { r2RegionalResidentLifeFor } from './r2_regional_resident_life_content.ts';
import { WINDPASS_MAP } from '../world/chapters/crimson_windpass_scene.ts';
import { buildCloudDockServiceCircuitsLayout,CLOUD_DOCK_SITES } from '../world/chapters/cloud_cable_isles_scene.ts';
import { originalCloudOwnEmptyKitDryCircle } from '../world/r2_cloud_own_empty_kit_layout.ts';
import { WIND_SHIFT_ORDER_LAYOUT,WIND_SHIFT_ORDER_REST,WIND_SHIFT_ORDER_SEED,WIND_SHIFT_ORDER_ROAD_WORD } from '../world/r2_wind_own_shift_order_layout.ts';
import { hasNineWorldIdentity,readNineTerrain } from '../sim/r2_nine_region_native_world.ts';
import { isOriginalWindShiftOrderResidentWalkWord,windShiftOrderResidentCell,windShiftOrderResidentNext,
  type WindShiftOrderNpc } from './r2_wind_own_shift_order_schedule.ts';
import { FluidKind } from '../world/fluid.ts';
import { losBlocked } from '../world/vision.ts';

export type NineWcRegion='wind'|'cloud';
export type NineWcSite='shelf'|'lower'|'upper'|'w8'|'windDock'|'leeDock';
type PersonId=keyof typeof people;
type Foot=readonly [number,number];
const windList=['r2-windpass-zhushao','r2-windpass-feiyi'] as const;
const cloudList=['r2-cloud-isles-yunfan','r2-cloud-isles-lanwei'] as const;
const people=Object.freeze({
  'r2-windpass-zhushao':{region:'wind',name:'竹哨',home:WIND_SHIFT_ORDER_REST['r2-windpass-zhushao'],author:'shelf'},
  'r2-windpass-feiyi':{region:'wind',name:'绯衣',home:WIND_SHIFT_ORDER_REST['r2-windpass-feiyi'],author:'bath'},
  'r2-cloud-isles-yunfan':{region:'cloud',name:'云帆',home:[14,15],author:'windDock'},
  'r2-cloud-isles-lanwei':{region:'cloud',name:'岚维',home:[49,25],author:'leeDock'},
} as const);
const regionIds={wind:windList,cloud:cloudList} as const;
export const WC_STATIONS=Object.freeze({
  shelf:{...WIND_SHIFT_ORDER_LAYOUT.shelf,...WIND_SHIFT_SITES.shelf,region:'wind'},
  lower:{...WIND_SHIFT_ORDER_LAYOUT.lower,...WIND_SHIFT_SITES.lower,region:'wind'},
  upper:{...WIND_SHIFT_ORDER_LAYOUT.upper,...WIND_SHIFT_SITES.upper,region:'wind'},
  w8:{...WIND_SHIFT_ORDER_LAYOUT.w8,...WIND_SHIFT_SITES.w8,region:'wind'},
  windDock:{...CLOUD_DOCK_SITES.windDock,foot:[13,14],post:[14,14],person:cloudList[0],from:420,to:690,region:'cloud'},
  leeDock:{...CLOUD_DOCK_SITES.leeDock,foot:[49,24],post:[50,24],person:cloudList[1],from:870,to:1140,region:'cloud'},
} as const);
const WC_BAY=Object.freeze({foot:[34,29] as const,at:CLOUD_DOCK_SITES.returnBay.at,obj:522});
const dutySites=Object.keys(WC_STATIONS) as NineWcSite[];
const SEED={wind:WIND_SHIFT_ORDER_SEED,cloud:792} as const;
const SIZE={wind:80,cloud:64} as const;
const HEIGHT={wind:64,cloud:40} as const;
const denied=():never=>{throw Error('Outside the selected nine-region staff operation');};
const cloudAuthored=buildCloudDockServiceCircuitsLayout().cells.map(t=>packTile(t));
const sameFoot=(a:Foot,b:Foot)=>a[0]===b[0]&&a[1]===b[1];
const within=(p:Foot,x:number,y:number)=>Math.hypot(x-p[0]-.5,y-p[1]-.5)<=.05;
const belongs=(id:string):id is PersonId=>Object.hasOwn(people,id);
const seedFor=(r:NineWcRegion)=>r==='wind'?745:792;
export const NINE_WIND_CLOUD_STAFF_TABLE='r2_nine_wind_cloud_staff_v1';
export const NINE_WIND_CLOUD_STAFF_DDL=`CREATE TABLE r2_nine_wind_cloud_staff_v1 (
  region TEXT NOT NULL CHECK(region IN ('wind','cloud')), npc_id TEXT NOT NULL, person_ref TEXT NOT NULL UNIQUE,
  installation TEXT NOT NULL, scope TEXT NOT NULL, room_id TEXT NOT NULL, name TEXT NOT NULL,
  home_x INTEGER NOT NULL, home_y INTEGER NOT NULL, brain_json TEXT NOT NULL CHECK(length(brain_json)<=8192),
  PRIMARY KEY(region,npc_id)
) STRICT`;
type Context=Readonly<{raw:SqlConnection;installation:string;scope:string;region:NineWcRegion;world:WorldSim;
  current():boolean;mutationCurrent():boolean}>;
type Row=Readonly<{id:PersonId;personRef:string;row:NpcRow;stored:string}>;

function worldBound(world:WorldSim,region:NineWcRegion){
  return hasNineWorldIdentity(world,region)&&world.worldSeed===SEED[region]&&
    world.sizeCells===SIZE[region]&&world.terrainCollision===true&&world.fluid.width===SIZE[region]&&
    world.fluid.height===SIZE[region]&&world.grid.chunks.size===(SIZE[region]/16)**2;
}
function word(world:WorldSim,region:NineWcRegion,x:number,y:number):number|null{
  const t=readNineTerrain(world,region,x,y);
  // The selected native World owns the exact fluid-base preimage. The
  // displayed dry tile and real fluid base are distinct; never infer
  // either one from a legacy room name or a visual marker.
  return t&&t.amount===0&&t.kind===FluidKind.NONE&&t.roof===0&&
    world.physics.isSolidCell(x,y)===isSolidObj(t.tile.obj)&&!world.grid.poweredAt(x,y)?t.word:null;
}
export function nineWcDryBody(world:WorldSim,r:NineWcRegion,x:number,y:number,z:number,radius:number):boolean{
  if(!worldBound(world,r)||!Number.isFinite(x)||!Number.isFinite(y)||z!==0||radius!==RADIUS_PLAYER||
    x-radius<0||y-radius<0||x+radius>=SIZE[r]||y+radius>=HEIGHT[r]||
    world.physics.groundZAt(x,y)!==0||world.physics.isBlockedAt(x,y,radius))return false;
  if(r==='cloud')return originalCloudOwnEmptyKitDryCircle(x,y,z,radius,(cx,cy)=>word(world,r,cx,cy));
  for(let cy=Math.floor(y-radius);cy<=Math.floor(y+radius);cy++)for(let cx=Math.floor(x-radius);cx<=Math.floor(x+radius);cx++){
    const dx=x-Math.max(cx,Math.min(cx+1,x)),dy=y-Math.max(cy,Math.min(cy+1,y));
    if(dx*dx+dy*dy<radius*radius&&word(world,r,cx,cy)!==WIND_SHIFT_ORDER_ROAD_WORD)return false;
  }
  return true;
}
export function nineWcAtSite(world:WorldSim,site:NineWcSite|'bay',x:number,y:number,z:number,r:number){
  const d=site==='bay'?WC_BAY:WC_STATIONS[site],region=site==='bay'?'cloud':WC_STATIONS[site].region;
  const [fx,fy]=d.foot,[ax,ay]=d.at,marker=word(world,region,ax,ay);
  return marker!==null&&unpackTile(marker).obj===d.obj&&nineWcDryBody(world,region,x,y,z,r)&&
    x>=fx+r&&x<=fx+1-r&&y>=fy+r&&y<=fy+1-r&&
    !losBlocked(x,y,ax+.5,ay+.5,(cx,cy)=>{
      if(cx===ax&&cy===ay)return false;
      const w=word(world,region,cx,cy);return w===null||isSolidObj(unpackTile(w).obj);
    });
}

function definitions(region:NineWcRegion):readonly NpcDef[]{
  const author=region==='wind'?r2RegionalResidentLifeFor('crimson-windpass',WINDPASS_MAP):
    r2RegionalResidentLifeFor('cloud-cable-isles','cloud-cable-isles-sealed-native-terrain@1');
  return regionIds[region].map(id=>{
    const r=people[id],a=author?.rows.find(q=>q.person===id),
      s=r.author==='bath'?WIND_SHIFT_ORDER_LAYOUT.bath:WC_STATIONS[r.author];
    if(!a||a.name!==r.name||a.clock!=='native-world'||!sameFoot(a.home,r.home)||!sameFoot(a.listener,s.foot)||
       !sameFoot(a.post,s.post)||a.fixture[0]!==s.at[0]||a.fixture[1]!==s.at[1]||a.fixture[2]!==s.obj)return denied();
    if(region==='cloud'){
      const duty=WC_STATIONS[r.author as 'windDock'|'leeDock'];
      if(a.localMinutes.length!==1||a.localMinutes[0]?.[0]!==duty.from||a.localMinutes[0]?.[1]!==duty.to)return denied();
    }
    return Object.freeze({id,name:a.name,home:Object.freeze({x:r.home[0],y:r.home[1]}),lines:Object.freeze([a.opening])});
  });
}
function seed(roomId:string,r:NineWcRegion){
  const mem=createMemoryLivingWorldStore(),defs=definitions(r);
  const result=seedNpcsFromDefs(mem,defs,roomId,mulberry32(seedFor(r)),()=>[]);
  if(result.created.length!==2||result.issued.length||result.skipped.length)return denied();
  return regionIds[r].map(id=>mem.getNpc(id)??denied());
}
function cloudStaffCell(id:typeof cloudList[number],x:number,y:number):boolean{
  const h=people[id].home,p=WC_STATIONS[id===cloudList[0]?'windDock':'leeDock'].post;
  // Own apron only. Both native routes are 1–2 cardinal edges and never
  // share any cell or the visitor's original reading foot.
  return Number.isFinite(x)&&Number.isFinite(y)&&
    (id===cloudList[0]?Math.abs(x-14.5)<=.051&&y>=14.499&&y<=15.501:
      (x>=49.499&&x<=50.501&&Math.abs(y-25.5)<=.051)||
      (Math.abs(x-50.5)<=.051&&y>=24.499&&y<=25.501))&&
    [h,p].every(([a,b])=>{const w=cloudAuthored[b*64+a];return w!==undefined&&unpackTile(w).obj===0;});
}
function canonical(row:NpcRow):string{
  const b=readBrain(row.state),id=row.npcId;
  if(!belongs(id)||!b||row.stage!=='ADULT'||Object.keys(row.state).length!==1||!Object.hasOwn(row.state,'brain')||
    b.homeX!==people[id].home[0]+.5||b.homeY!==people[id].home[1]+.5||!Number.isFinite(b.hp)||b.hp<=0||
    !(id===cloudList[0]||id===cloudList[1]?cloudStaffCell(id,b.x,b.y):
      windShiftOrderResidentCell(id,b.x,b.y)))return denied();
  const value=encodeOriginalLivingWorldNpcState({brain:{...b}});
  if(value.length>8192||encodeOriginalLivingWorldNpcState(row.state)!==value)return denied();
  return value;
}
function readRows(c:Context,defaults?:readonly NpcRow[]):readonly Row[]|null{
  try{
    const originals=defaults??seed(c.world.roomId,c.region);
    const rows=c.raw.all('SELECT * FROM main.'+NINE_WIND_CLOUD_STAFF_TABLE+' WHERE region=? ORDER BY npc_id',[c.region]);
    if(rows.length!==originals.length)return null;
    return Object.freeze(originals.map(row=>{
      const id=row.npcId,p=rows.find(r=>r.npc_id===id);
      if(!belongs(id)||!p||p.region!==c.region||p.installation!==c.installation||p.scope!==c.scope||p.room_id!==row.roomId||
        p.name!==row.name||p.home_x!==people[id].home[0]||p.home_y!==people[id].home[1]||
        !isWcPersonRef(id,p.person_ref)||typeof p.brain_json!=='string')return denied();
      const state=JSON.parse(p.brain_json) as NpcRow['state'];
      if(!state||Object.getPrototypeOf(state)!==Object.prototype||canonical({...row,state})!==p.brain_json)return denied();
      return Object.freeze({id,personRef:p.person_ref,row:{...row,state},stored:p.brain_json});
    }));
  }catch{return null;}
}
export function installNineWindCloudStaff(c:Context):boolean{
  try{
    if(!c.mutationCurrent()||!worldBound(c.world,c.region)||c.raw.get(
      'SELECT 1 FROM main.'+NINE_WIND_CLOUD_STAFF_TABLE+' WHERE region=? LIMIT 1',[c.region]))return false;
    for(const row of seed(c.world.roomId,c.region)){
      const id=row.npcId;if(!belongs(id))return false;
      if(c.raw.run('INSERT INTO main.'+NINE_WIND_CLOUD_STAFF_TABLE+' VALUES (?,?,?,?,?,?,?,?,?,?)',
        [c.region,id,id+':'+randomUUID(),c.installation,c.scope,row.roomId,row.name,...people[id].home,canonical(row)]).changes!==1)return false;
    }
    return c.mutationCurrent()&&readRows(c)!==null;
  }catch{return false;}
}
type Appointment=Readonly<{site:NineWcSite;personRef:string;day:number;minute:number;dutyRef:string}>;
export function isWcPersonRef(id:PersonId,x:unknown):x is string{
  return typeof x==='string'&&x.startsWith(id+':')&&windShiftOrderRef(x.slice(id.length+1));
}
export function nineWcAppointment(site:NineWcSite,personRef:string,frame:number):Appointment|null{
  const d=WC_STATIONS[site],clock=windShiftActualClock(frame);
  return clock&&isWcPersonRef(d.person,personRef)&&clock.minute>=d.from&&clock.minute<d.to?
    Object.freeze({site,personRef,day:clock.day,minute:clock.minute,dutyRef:site+':'+personRef+':'+clock.day}):null;
}
function cloudNext(id:typeof cloudList[number],frame:number,x:number,y:number):Foot|null{
  if(!cloudStaffCell(id,x,y))return null;
  const clock=windShiftActualClock(frame),site=WC_STATIONS[id===cloudList[0]?'windDock':'leeDock'];
  if(!clock)return null;
  const at=clock.minute>=site.from-15&&clock.minute<site.to;
  if(id===cloudList[0])return at?site.post:people[id].home;
  // Bend at 50,25 on both directions; never make a diagonal jump.
  if(at)return x<50.45?[50,25]:site.post;
  return y<25.45?[50,25]:people[id].home;
}
const immutable=(r:NpcRow)=>JSON.stringify([r.npcId,r.roomId,r.name,r.stage,r.level,r.xp,r.classes,r.traits,r.parents,r.homeRoomId]);
const mounts=new WeakMap<WorldSim,Readonly<{ctx:Context;reattach(c:Context):boolean;
  observe(site:NineWcSite,current:()=>boolean):Appointment|null;capture(current:()=>boolean,terminal:boolean):boolean}>>();
export function mountNineWindCloudStaff(c:Context):boolean{
  const old=mounts.get(c.world);
  if(old)return old.reattach(c);
  let retract:(()=>void)|undefined;
  try{
    if(!c.current()||!worldBound(c.world,c.region)||c.world.npcWirePositions()!==null||
      WorldSim.WORLD_START_HOUR!==6||WorldSim.WORLD_DAY_SEC!==1200||TICK_HZ!==32)return false;
    const initial=readRows(c);
    if(!initial)return false;
    const w=c.world,defaults=Object.freeze(initial.map(p=>p.row)),parts=[w.grid,w.fluid,w.physics],hot=new Map(initial.map(r=>[r.id,r.stored])),
      arrivals=new Map<PersonId,{frame:number;duty:Appointment}>(),plans=new Map<PersonId,{frame:number;duty:Appointment}>();
    let liveCtx=c,flushing:(()=>boolean)|null=null,capturedFrame:number|null=null;
    const sameWorld=()=>parts[0]===w.grid&&parts[1]===w.fluid&&parts[2]===w.physics;
    const ambient=()=>sameWorld()&&liveCtx.current();
    const row=(id:string):NpcRow|null=>{
      if(!ambient()&&flushing?.()!==true)return denied();
      if(!belongs(id))return null;
      const p=initial.find(q=>q.id===id),state=hot.get(id);
      return p&&state?{...p.row,state:JSON.parse(state)}:null;
    };
    const store:LivingWorldStore={
      atomic:denied,getNpc:row,listNpcs:(room,stage)=>room===w.roomId&&(stage===undefined||stage==='ADULT')?
        initial.map(p=>row(p.id)??denied()):[],
      upsertNpc:r=>{
        const p=row(r.npcId);
        if(!p||!belongs(r.npcId)||immutable(p)!==immutable(r))return denied();
        hot.set(r.npcId,canonical(r));
      },
      npcItems:id=>row(id)?[]:denied(),adjustNpcItem:denied,upsertRelation:denied,getRelation:denied,
      upsertQuest:denied,getQuest:denied,listQuests:denied,dynamicQuestStats:denied,putEscrow:denied,getEscrowByQuest:denied,
      deleteEscrow:denied,appendChronicle:denied,listChronicle:denied,archiveNpc:denied,
      getGenealogy:id=>row(id)?null:denied(),listGenealogy:denied,
    };
    const duty=(id:PersonId)=>{
      const person=initial.find(p=>p.id===id);
      if(!person)return null;
      for(const site of dutySites)if(WC_STATIONS[site].person===id){
        const a=nineWcAppointment(site,person.personRef,w.frame);if(a)return a;
      }
      return null;
    };
    const path:ResidentPath={
      next(b){
        const id=b.npcId;
        if(!belongs(id)||people[id].region!==c.region||!ambient()||b.stage!=='ADULT')return null;
        plans.delete(id);
        const next=id===cloudList[0]||id===cloudList[1]?cloudNext(id,w.frame,b.x,b.y):
          windShiftOrderResidentNext(id as WindShiftOrderNpc,w.frame,b.x,b.y);
        if(!next)return {x:b.x,y:b.y};
        const q=word(w,c.region,next[0],next[1]);
        if(c.region==='wind'?!isOriginalWindShiftOrderResidentWalkWord(q):
           q===null||unpackTile(q).obj!==0||!nineWcDryBody(w,'cloud',next[0]+.5,next[1]+.5,0,RADIUS_PLAYER))return {x:b.x,y:b.y};
        const a=duty(id);if(a)plans.set(id,{frame:w.frame,duty:a});
        return {x:next[0]+.5,y:next[1]+.5};
      },
      arrived(b){
        const id=b.npcId;
        if(!belongs(id)||!ambient()||b.stage!=='ADULT')return;
        const p=plans.get(id),a=duty(id);
        if(p&&a&&p.frame===w.frame&&a.dutyRef===p.duty.dutyRef&&within(WC_STATIONS[a.site].post,b.x,b.y)&&
          nineWcDryBody(w,c.region,b.x,b.y,0,RADIUS_PLAYER))arrivals.set(id,p);
      },
    };
    const port=WorldSim.prototype.npcLiveWorld.call(w,'move-and-attend'),
      live=createNpcLive(port,definitions(c.region),w.roomId,seedFor(c.region),store,undefined,undefined,path);
    if(!ambient()||w.npcWirePositions()!==null)return false;
    WorldSim.prototype.attachNpcLive.call(w,live);
    retract=()=>{if(WorldSim.prototype.captureNpcLiveAttachment.call(w,live,port))WorldSim.prototype.attachNpcLive.call(w,null);};
    const attachment=WorldSim.prototype.captureNpcLiveAttachment.call(w,live,port),presence=bindNativeNpcPresence(live,w,store);
    if(!attachment||!presence||!ambient()||live.storeHealth().failing){retract();return false;}
    const intact=(a:readonly Row[]|null)=>a?.length===initial.length&&a.every(
      p=>initial.some(i=>p.id===i.id&&p.personRef===i.personRef&&immutable(p.row)===immutable(i.row)));
    const observe=(site:NineWcSite,current:()=>boolean)=>{
      const def=WC_STATIONS[site],frame=w.frame,p=initial.find(x=>x.id===def.person);
      const valid=()=>current()&&sameWorld()&&attachment.current()&&!live.storeHealth().failing&&w.frame===frame;
      if(!p||def.region!==c.region||!valid()||!intact(readRows(liveCtx,defaults)))return null;
      const a=nineWcAppointment(site,p.personRef,frame),b=presence.bodyOf(p.id,frame),last=arrivals.get(p.id);
      return a&&b&&b.npcId===p.id&&b.stage==='ADULT'&&last?.duty.dutyRef===a.dutyRef&&last.frame<=frame&&
        frame-last.frame<TICK_HZ/NPC_LIVE_TICK_HZ&&within(def.post,b.x,b.y)&&
        nineWcDryBody(w,c.region,b.x,b.y,0,RADIUS_PLAYER)&&valid()?a:null;
    };
    const capture=(current:()=>boolean,terminal:boolean)=>{
      try{
        const frame=w.frame;
        flushing=()=>current()&&sameWorld()&&w.frame===frame&&attachment.current()&&!live.storeHealth().failing;
        const before=readRows(liveCtx,defaults);
        if(!before||!intact(before)||!flushing())return false;
        // Per-action save is not native retirement. For an unchanged room
        // the same exact persisted rows and same native frame already prove
        // its cut. A rolled-back transaction cannot satisfy this shortcut
        // when old durable brain values differ from the actual hot snapshot.
        if(!terminal&&capturedFrame===frame&&before.every(p=>p.stored===hot.get(p.id)))return true;
        live.flush();
        if(!flushing())return false;
        for(const e of before){
          const next=hot.get(e.id);
          if(!next||next!==e.stored&&c.raw.run("UPDATE main."+NINE_WIND_CLOUD_STAFF_TABLE+
            " SET brain_json=? WHERE region=? AND npc_id=? AND person_ref=? AND installation=? AND scope=? AND room_id=? AND brain_json=?",
            [next,c.region,e.id,e.personRef,c.installation,c.scope,w.roomId,e.stored]).changes!==1)return false;
        }
        const after=readRows(liveCtx,defaults);
        if(!after||!intact(after)||!after.every(p=>p.stored===hot.get(p.id))||!flushing())return false;
        capturedFrame=frame;return true;
      }catch{return false;}finally{flushing=null;}
    };
    const reattach=(next:Context)=>{
      if(next.world!==c.world||next.raw!==c.raw||next.scope!==c.scope||next.installation!==c.installation||
        next.region!==c.region||!next.current()||!sameWorld()||!attachment.current()||!intact(readRows(next,defaults)))return false;
      liveCtx=next;return true;
    };
    mounts.set(w,Object.freeze({ctx:c,observe,capture,reattach}));return true;
  }catch{retract?.();return false;}
}
export function observeNineWindCloudDuty(c:Context,site:NineWcSite,current:()=>boolean){
  const m=mounts.get(c.world);
  return m?.ctx.raw===c.raw&&m.ctx.scope===c.scope&&m.ctx.installation===c.installation?m.observe(site,current):null;
}
export function captureNineWindCloudStaff(c:Context,terminal:boolean){
  const m=mounts.get(c.world);
  return m?.ctx.raw===c.raw&&m.ctx.scope===c.scope&&m.ctx.installation===c.installation&&m.capture(c.mutationCurrent,terminal);
}

/** Cold validation re-anchors any signed historical duty to this file's exact
 * independently persisted persons; a swapped same-name authority cannot adopt
 * a prior signature. Phase permission is supplied only by the File root. */
export function matchesNineWindCloudStaffRefs(raw:SqlConnection,installation:string,scope:string,
  rooms:Readonly<Record<NineWcRegion,string>>,refs:readonly string[]):boolean{
  try{
    const rows=raw.all('SELECT region,npc_id,person_ref,installation,scope,room_id FROM main.'+
      NINE_WIND_CLOUD_STAFF_TABLE,[]);
    return rows.length===4&&Object.keys(people).every(id=>{
      if(!belongs(id))return false;
      const r=people[id].region,a=rows.find(x=>x.npc_id===id);
      return !!a&&a.region===r&&a.installation===installation&&a.scope===scope&&a.room_id===rooms[r]&&isWcPersonRef(id,a.person_ref);
    })&&refs.every(ref=>rows.some(r=>r.person_ref===ref));
  }catch{return false;}
}

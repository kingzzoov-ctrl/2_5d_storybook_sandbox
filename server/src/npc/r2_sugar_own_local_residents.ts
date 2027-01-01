import {randomUUID} from 'node:crypto';
import {TICK_HZ} from '../../../shared/types/physics.ts';
import {createMemoryLivingWorldStore} from '../db/livingworld_memory_store.ts';
import {encodeOriginalLivingWorldNpcState} from '../db/livingworld_sqlite_store.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {sugarDigest} from '../db/r2_original_sugar_own_local_journal.ts';
import {SUGAR_OWN_LOCAL_RESIDENTS_TABLE as TABLE} from '../db/r2_original_sugar_own_local_schema.ts';
import {readSugarOwnLocalRoot,readSugarOwnLocalFile,type SugarOwnLocalRoot,type SugarOwnLocalView} from '../db/r2_original_sugar_own_local_private_file.ts';
import {WorldSim,mulberry32} from '../sim/world_sim.ts';
import {SUGAR_RESIDENTS,SUGAR_SITES} from '../world/r2_sugar_own_local_layout.ts';
import {ownsSugarOwnSite,sweepSugarOwnFeet} from '../world/r2_sugar_own_local_footing.ts';
import type {NpcDef} from './defs.ts';
import type {LivingWorldStore,NpcRow} from './livingworld_types.ts';
import {bindNativeNpcPresence,createNpcLive,NPC_LIVE_TICK_HZ} from './npc_live.ts';
import {readBrain,seedNpcsFromDefs,type ResidentPath} from './npc_sim.ts';
import {r2RegionalResidentLifeFor} from './r2_regional_resident_life_content.ts';
import type {SugarLocalScope} from '../../../shared/types/r2_original_sugar_own_local_private_play.ts';

const ids=['r2-sugar-tide-tangshuang','r2-sugar-tide-keke'] as const;
const roles=['oven-dry-lane-guide','cool-load-receiver'] as const;
const fixtures=[SUGAR_SITES.oven,SUGAR_SITES.receivingSign] as const;
const PERSON=/^sugar-resident:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deny=():never=>{throw Error('Sugar selected resident operation rejected');};
const meters=(a:readonly number[],b:readonly number[])=>Math.hypot(a[0]!-b[0]!,a[1]!-b[1]!);
const numbered=(id:string)=>ids.findIndex(x=>x===id);
function defs(){
  const author=r2RegionalResidentLifeFor('sugar-tide-shoal','sugar-tide-shoal-sealed-native-terrain@1');
  if(!author)return deny();
  return ids.map((id,i):NpcDef=>{
    const r=author.rows.find(x=>x.person===id&&x.role===roles[i]),p=SUGAR_RESIDENTS[i]!,f=fixtures[i]!;
    const half=(v:readonly number[])=>[v[0]!+.5,v[1]!+.5];
    if(!r||r.name!==p.label||r.clock!=='native-world'||meters(half(r.home),p.home)!==0||meters(half(r.post),p.work)!==0
      ||meters(half(r.listener),p.visit)!==0||r.fixture[2]!==f.obj||meters(r.fixture,f.cell)!==0
      ||JSON.stringify(r.localMinutes)!==JSON.stringify(p.windows))return deny();
    return Object.freeze({id,name:r.name,home:Object.freeze({x:r.home[0],y:r.home[1]}),lines:Object.freeze([r.opening])});
  });
}
const seed=(room:string)=>{
  const store=createMemoryLivingWorldStore(),roster=defs();
  const s=seedNpcsFromDefs(store,roster,room,mulberry32(751),()=>[]);
  if(s.created.length!==2||s.skipped.length||s.issued.length)return deny();
  return roster.map(d=>store.getNpc(d.id)??deny());
};
const immutable=(r:NpcRow)=>JSON.stringify([r.npcId,r.roomId,r.name,r.stage,r.level,r.xp,r.classes,r.traits,r.parents,r.homeRoomId]);
function encode(r:NpcRow,i:number):string{
  const b=readBrain(r.state),site=SUGAR_RESIDENTS[i]!;
  if(!b||Object.keys(r.state).length!==1||!Object.hasOwn(r.state,'brain')||b.hp<=0||
     b.homeX!==site.home[0]||b.homeY!==site.home[1]||!Number.isFinite(b.x)||!Number.isFinite(b.y)||
     Math.abs(b.x-site.home[0])>.15||b.y<Math.min(site.home[1],site.work[1])-.15||b.y>Math.max(site.home[1],site.work[1])+.15)return deny();
  const s=encodeOriginalLivingWorldNpcState({brain:{...b}});
  return s===encodeOriginalLivingWorldNpcState(r.state)?s:deny();
}
const source=(scope:SugarLocalScope,i:number)=>sugarDigest(['sugar-resident@1',scope,ids[i],roles[i],SUGAR_RESIDENTS[i],fixtures[i]]);
type Residents=ReadonlyArray<Readonly<{person:string;source:string;body:string;row:NpcRow}>>;
function read(raw:SqlConnection,scope:SugarLocalScope,stable:readonly NpcRow[]=seed(scope.roomId)):Residents|null{
  try{
    const found=raw.all('SELECT slot,source_ref,person_ref,body FROM main.'+TABLE+' ORDER BY slot',[]);
    if(found.length!==2||found[0]!.person_ref===found[1]!.person_ref)return null;
    const rows=[];
    for(let i=0;i<2;i++){
      const x=found[i]!,s=stable[i]!,ref=source(scope,i);
      if(x.slot!==i+1||x.source_ref!==ref||typeof x.person_ref!=='string'||!PERSON.test(x.person_ref)||
        typeof x.body!=='string'||x.body.length>4096)return null;
      const state:unknown=JSON.parse(x.body);
      if(!state||typeof state!=='object'||Object.getPrototypeOf(state)!==Object.prototype)return null;
      const row:NpcRow={...s,state:state as NpcRow['state']};
      if(encode(row,i)!==x.body)return null;
      rows.push(Object.freeze({person:x.person_ref,source:ref,body:x.body,row}));
    }
    return Object.freeze(rows);
  }catch{return null;}
}
const digest=(r:Residents)=>sugarDigest(['sugar-resident-image@1',r.map(x=>[x.person,x.source,x.body])]);
export function readSugarOwnResidentsCut(raw:SqlConnection,scope:SugarLocalScope){
  const r=read(raw,scope);return r?digest(r):null;
}
export function installSugarOwnResidents(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='install'||r.frame!==0||r.world.playerCount!==0||r.world.npcWirePositions()!==null)return deny();
  const stable=seed(r.room.id);
  for(let i=0;i<2;i++){
    const row=stable[i]!,person='sugar-resident:'+randomUUID();
    if(raw.run('INSERT INTO main.'+TABLE+' (slot,source_ref,person_ref,body) VALUES(?,?,?,?)',
      [i+1,source(r.scope,i),person,encode(row,i)]).changes!==1)return deny();
  }
  const out=read(raw,r.scope,stable);return out&&r.current()?digest(out):deny();
}
type Mounted=Readonly<{inspect:(i:number,frame:number)=>string|null;advance:(work:()=>boolean)=>boolean;capture:(r:SugarOwnLocalView)=>string}>;
const mounted=new WeakMap<WorldSim,Mounted>();
export function mountSugarOwnResidents(root:SugarOwnLocalRoot,raw:SqlConnection,expected:string){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||!r.current()||r.operation!=='install'&&r.operation!=='resume'||r.world.playerCount!==(r.operation==='install'?0:1)||r.world.npcWirePositions()!==null)return false;
  const {world,file,scope,room}=r,stable=seed(room.id),accepted=read(raw,scope,stable);
  if(!accepted||digest(accepted)!==expected||mounted.has(world))return false;
  const hot=accepted.map(x=>x.body);
  let advancing=false,mounting=true,activeCapture:(()=>boolean)|null=null;
  const [grid,fluid,physics]=[world.grid,world.fluid,world.physics];
  function current(){
    const view=readSugarOwnLocalFile(file);
    return !!view&&view.world===world&&view.raw===raw&&world.grid===grid&&world.fluid===fluid&&world.physics===physics
      &&(activeCapture?.()===true||view.current('idle')&&(advancing||mounting));
  }
  const arr=new Map<number,{frame:number;duty:string}>(),planned=new Map<number,{frame:number;duty:string}>();
  const get=(i:number):NpcRow=>{
    if(!current()||i<0)return deny();
    return {...stable[i]!,state:JSON.parse(hot[i]!)};
  };
  const store:LivingWorldStore={
    atomic:deny,getNpc:id=>numbered(id)<0?null:get(numbered(id)),
    listNpcs:(id,stage)=>id===room.id&&(stage===undefined||stage==='ADULT')?stable.map((_,i)=>get(i)):[],
    upsertNpc:row=>{
      const i=numbered(row.npcId);
      if(i<0||immutable(row)!==immutable(get(i)))return deny();hot[i]=encode(row,i);
    },
    npcItems:id=>{get(numbered(id));return [];},adjustNpcItem:deny,upsertRelation:deny,getRelation:deny,
    upsertQuest:deny,getQuest:deny,listQuests:deny,dynamicQuestStats:deny,putEscrow:deny,getEscrowByQuest:deny,deleteEscrow:deny,
    appendChronicle:deny,listChronicle:deny,archiveNpc:deny,getGenealogy:id=>{get(numbered(id));return null;},listGenealogy:deny,
  };
  const dry=(x:number,y:number)=>{const f=sweepSugarOwnFeet(world,{x,y},{x,y});return !!f&&!f.wet;};
  const duty=(i:number)=>{
    const h=WorldSim.prototype.hourOfDay.call(world);
    const index=SUGAR_RESIDENTS[i]!.windows.findIndex(([a,b])=>h*60>=a&&h*60<b);
    return index<0?null:sugarDigest(['sugar-native-duty@1',accepted[i]!.person,roles[i],
      Math.floor(world.frame/(WorldSim.WORLD_DAY_SEC*TICK_HZ)+WorldSim.WORLD_START_HOUR/24),index]);
  };
  const path:ResidentPath={
    next(b){
      const i=numbered(b.npcId);planned.delete(i);arr.delete(i);
      if(i<0||!current()||b.stage!=='ADULT'||!dry(b.x,b.y))return null;
      const a=SUGAR_RESIDENTS[i]!,d=duty(i);
      if(!dry(...a.home)||!dry(...a.work)||!ownsSugarOwnSite(world,{x:a.visit[0],y:a.visit[1]},fixtures[i]!))return {x:b.x,y:b.y};
      if(d)planned.set(i,{frame:world.frame,duty:d});
      const [x,y]=d?a.work:a.home;return {x,y};
    },
    arrived(b){
      const i=numbered(b.npcId),p=planned.get(i),a=SUGAR_RESIDENTS[i];
      if(i<0||!a||!p||!current()||b.stage!=='ADULT'||p.frame!==world.frame||p.duty!==duty(i)||
        meters([b.x,b.y],a.work)>.05||!dry(b.x,b.y))return;
      arr.set(i,p);
    },
  };
  const port=WorldSim.prototype.npcLiveWorld.call(world,'move-and-attend');
  const live=createNpcLive(port,defs(),room.id,751,store,undefined,undefined,path);
  WorldSim.prototype.attachNpcLive.call(world,live);
  const attachment=WorldSim.prototype.captureNpcLiveAttachment.call(world,live,port);
  const presence=bindNativeNpcPresence(live,world,store);
  if(!attachment||!presence||!r.current()){WorldSim.prototype.attachNpcLive.call(world,null);return false;}
  mounting=false;
  const still=()=>attachment.current()&&!live.storeHealth().failing&&world.grid===grid&&world.fluid===fluid&&world.physics===physics;
  mounted.set(world,Object.freeze({
    inspect(i:number,frame:number){
      const seen=arr.get(i),d=duty(i),p=SUGAR_RESIDENTS[i],b=p?presence.bodyOf(ids[i]!,frame):null;
      if(!seen||!p||!d||!still()||frame!==world.frame||seen.duty!==d||seen.frame>frame||frame-seen.frame>=TICK_HZ/NPC_LIVE_TICK_HZ||
        !b||b.npcId!==ids[i]||b.stage!=='ADULT'||meters([b.x,b.y],p.work)>.05||
        !ownsSugarOwnSite(world,{x:p.visit[0],y:p.visit[1]},fixtures[i]!)||readSugarOwnResidentsCut(raw,scope)!==expected)return null;
      return d;
    },
    advance(work:()=>boolean){if(advancing||!still())return false;advancing=true;try{return work()&&still();}finally{advancing=false;}},
    capture(v:SugarOwnLocalView){
      if(!v.current()||v.operation!=='capture'||advancing||!still()||readSugarOwnResidentsCut(raw,scope)!==expected)return deny();
      activeCapture=v.current;
      try{
        live.flush();
        for(let i=0;i<2;i++)if(hot[i]!==accepted[i]!.body&&raw.run('UPDATE main.'+TABLE+
          ' SET body=? WHERE slot=? AND source_ref=? AND person_ref=? AND body=?',
          [hot[i],i+1,accepted[i]!.source,accepted[i]!.person,accepted[i]!.body]).changes!==1)return deny();
        const rows=read(raw,scope,stable);
        return rows&&v.current()&&still()&&rows.every((x,i)=>x.body===hot[i])?digest(rows):deny();
      }finally{activeCapture=null;}
    },
  }));
  return true;
}
export function readSugarOwnDuty(root:SugarOwnLocalRoot,raw:SqlConnection,i:0|1){
  const r=readSugarOwnLocalRoot(root,raw,'active')??readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||!r.current())return null;
  return mounted.get(r.world)?.inspect(i,r.frame)??null;
}
export function advanceSugarOwnResidents(root:SugarOwnLocalRoot,raw:SqlConnection,work:()=>boolean){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  return !!r&&r.operation==='move'&&r.current()&&mounted.get(r.world)?.advance(work)===true;
}
export function captureSugarOwnResidents(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='capture')return deny();
  return mounted.get(r.world)?.capture(r)??deny();
}

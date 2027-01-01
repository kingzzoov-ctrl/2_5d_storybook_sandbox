/** Original named staff, on their actual native feet in this selected file.
 * Old regional room appointments, author cards and rows do not grant duty. */
import {createHash,randomUUID} from 'node:crypto';
import {TICK_HZ} from '../../../shared/types/physics.ts';
import {BaseFluid,Elevation,packTile} from '../../../shared/types/tile.ts';
import {createMemoryLivingWorldStore} from '../db/livingworld_memory_store.ts';
import {encodeOriginalLivingWorldNpcState} from '../db/livingworld_sqlite_store.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readDawnCreekOrchardSugarRoot,type DawnCreekOrchardSugarRoot} from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import type {DcosBusinessScope} from '../db/r2_dawn_creek_orchard_sugar_business_journal.ts';
import {WorldSim,mulberry32} from '../sim/world_sim.ts';
import {originalOrchardPersonalFullLayout} from '../world/r2_orchard_personal_full_geometry.ts';
import {sweepSugarOwnFeet,ownsSugarOwnSite} from '../world/r2_sugar_own_local_footing.ts';
import {SUGAR_RESIDENTS,SUGAR_SITES} from '../world/r2_sugar_own_local_layout.ts';
import {ORCHARD_SITES} from '../world/chapters/orchard_valley_scene.ts';
import type {NpcDef} from './defs.ts';
import type {LivingWorldStore,NpcRow} from './livingworld_types.ts';
import {bindNativeNpcPresence,createNpcLive,NPC_LIVE_TICK_HZ} from './npc_live.ts';
import {readBrain,seedNpcsFromDefs,type ResidentPath} from './npc_sim.ts';
import {r2RegionalResidentLifeFor} from './r2_regional_resident_life_content.ts';

export const DCOS_ORIGIN_RESIDENTS_TABLE='r2_dcos_origin_residents_v1';
export const DCOS_ORIGIN_RESIDENTS_DDL='CREATE TABLE r2_dcos_origin_residents_v1(region TEXT NOT NULL,slot INTEGER NOT NULL,source_ref TEXT NOT NULL,person_ref TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(region,slot)) STRICT';
type End='orchard'|'sugar';
type Cell=readonly [number,number];
export type DcosOriginDuty='farm'|'west'|'east'|'ferry'|'oven'|'receive';
type Plan=Readonly<{key:DcosOriginDuty;id:string;role:string;post:Cell;fixture:Readonly<{at:Cell;obj:number}>;windows:readonly (readonly [number,number])[]}>;
const convert=(s:{cell:Cell;obj:number})=>Object.freeze({at:s.cell,obj:s.obj});
const plans:Readonly<Record<End,readonly Plan[]>>=Object.freeze({
  orchard:Object.freeze([
    {key:'farm',id:'r2-orchard-hezi',role:'orchard-grain-keeper',post:[17,10],fixture:ORCHARD_SITES.farmLedger,windows:[]},
    {key:'west',id:'r2-orchard-laojiang',role:'west-mill-keeper',post:[9,8],fixture:ORCHARD_SITES.westScale,windows:[]},
    {key:'east',id:'r2-orchard-laojiang',role:'east-mill-keeper',post:[25,6],fixture:ORCHARD_SITES.eastScale,windows:[]},
    {key:'ferry',id:'r2-orchard-ferryman',role:'ferry-receiver',post:[35,10],fixture:ORCHARD_SITES.ferryLedger,windows:[]},
  ] as const),
  sugar:Object.freeze([
    {key:'oven',id:'r2-sugar-tide-tangshuang',role:'oven-dry-lane-guide',post:[45,27],fixture:convert(SUGAR_SITES.oven),windows:SUGAR_RESIDENTS[0]!.windows},
    {key:'receive',id:'r2-sugar-tide-keke',role:'cool-load-receiver',post:[72,33],fixture:convert(SUGAR_SITES.receivingSign),windows:SUGAR_RESIDENTS[1]!.windows},
  ] as const),
});
const deny=():never=>{throw Error('DCOS actual original staff operation unproved');};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const POS=/^dcos-origin:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const map=(end:End)=>end==='orchard'?['orchard-valley','orchard-valley-first-mill@1','original-orchard-shift'] as const:
  ['sugar-tide-shoal','sugar-tide-shoal-sealed-native-terrain@1','native-world'] as const;
const seedOf=(end:End)=>end==='orchard'?743:751;
const roomId=(s:DcosBusinessScope,end:End)=>end==='orchard'?s.orchardRoomId:s.sugarRoomId;
function defs(end:End){
  const [key,rev,clock]=map(end),area=r2RegionalResidentLifeFor(key,rev);
  if(!area)return deny();
  const d=new Map<string,NpcDef>();
  for(const p of plans[end]){
    const card=area.rows.find(x=>x.person===p.id&&x.role===p.role),prior=d.get(p.id);
    if(!card||card.clock!==clock||!same(card.post,p.post)||!same(card.fixture,[...p.fixture.at,p.fixture.obj])||
       !same(card.localMinutes,p.windows)||prior&&(prior.name!==card.name||prior.home.x!==card.home[0]||prior.home.y!==card.home[1]))return deny();
    if(!prior)d.set(p.id,Object.freeze({id:p.id,name:card.name,home:Object.freeze({x:card.home[0],y:card.home[1]}),lines:Object.freeze([card.opening])}));
  }
  return Array.from(d.values());
}
const initial=(end:End,room:string)=>{
  const store=createMemoryLivingWorldStore(),roster=defs(end),s=seedNpcsFromDefs(store,roster,room,mulberry32(seedOf(end)),()=>[]);
  if(s.created.length!==roster.length||s.skipped.length||s.issued.length)return deny();
  return roster.map(d=>store.getNpc(d.id)??deny());
};
const immutable=(r:NpcRow)=>JSON.stringify([r.npcId,r.roomId,r.name,r.stage,r.level,r.xp,r.classes,r.traits,r.parents,r.homeRoomId]);
function bodyText(r:NpcRow,end:End):string{
  const b=readBrain(r.state),d=defs(end).find(x=>x.id===r.npcId),
    bound=end==='orchard'?[48,30]:[88,64];
  if(!b||!d||Object.keys(r.state).length!==1||!Object.hasOwn(r.state,'brain')||b.hp<=0||
     b.homeX!==d.home.x+.5||b.homeY!==d.home.y+.5||!Number.isFinite(b.x)||!Number.isFinite(b.y)||
     b.x<.5||b.y<.5||b.x>=bound[0]!||b.y>=bound[1]!)return deny();
  const s=encodeOriginalLivingWorldNpcState({brain:{...b}});
  return s===encodeOriginalLivingWorldNpcState(r.state)?s:deny();
}
const source=(s:DcosBusinessScope,end:End,id:string)=>hash(['dcos-origin-staff@1',s.worldSaveId,s.saveEpoch,s.ownerId,
  s.installation,roomId(s,end),id,plans[end].filter(x=>x.id===id)]);
type Row=Readonly<{person:string;source:string;body:string;row:NpcRow}>;
function read(raw:SqlConnection,s:DcosBusinessScope,end:End):readonly Row[]|null{
  try{
    const a=raw.all('SELECT slot,source_ref,person_ref,body FROM main.'+DCOS_ORIGIN_RESIDENTS_TABLE+
      ' WHERE region=? ORDER BY slot',[end]),stable=initial(end,roomId(s,end)),people=new Set<string>(),rows:Row[]=[];
    if(a.length!==stable.length)return null;
    for(let i=0;i<a.length;i++){
      const x=a[i]!,row=stable[i]!,key=source(s,end,row.npcId);
      if(x.slot!==i+1||x.source_ref!==key||typeof x.person_ref!=='string'||!POS.test(x.person_ref)||people.has(x.person_ref)||
         typeof x.body!=='string'||x.body.length>4096)return null;
      const state:unknown=JSON.parse(x.body);
      if(!state||Object.getPrototypeOf(state)!==Object.prototype)return null;
      const next={...row,state:state as NpcRow['state']};
      if(bodyText(next,end)!==x.body)return null;
      people.add(x.person_ref);
      rows.push(Object.freeze({person:x.person_ref,source:key,body:x.body,row:next}));
    }
    return Object.freeze(rows);
  }catch{return null;}
}
const image=(a:readonly Row[])=>a.map(x=>[x.source,x.person,x.body]);
export function inspectDcosOriginResidents(raw:SqlConnection,s:DcosBusinessScope):string|null{
  const orchard=read(raw,s,'orchard'),sugar=read(raw,s,'sugar');
  if(!orchard||!sugar||new Set([...orchard,...sugar].map(r=>r.person)).size!==5||
    raw.all('SELECT region FROM main.'+DCOS_ORIGIN_RESIDENTS_TABLE+' LIMIT 6',[]).length!==5)return null;
  return JSON.stringify([image(orchard),image(sugar)]);
}
type View=NonNullable<ReturnType<typeof readDawnCreekOrchardSugarRoot>>;
const mounted=new WeakMap<WorldSim,Readonly<{
  advance(p:()=>boolean,move:()=>boolean):boolean;
  capture(v:View):boolean; duty(key:DcosOriginDuty,frame:number):string|null;
}>>();
export function bindDcosOriginResidents(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,end:End,mode:'install'|'resume'){
  const r=readDawnCreekOrchardSugarRoot(root,raw,'active');
  if(!r||!r.current()||r.operation!==mode||r.region!==end||r.world.npcWirePositions()!==null)return false;
  const {world,room,business}=r,scope=business.scope;
  if(room.id!==roomId(scope,end)||world.roomId!==room.id||mounted.has(world))return false;
  if(mode==='install'){
    if(world.frame!==0||world.playerCount!==0||raw.get('SELECT 1 FROM main.'+DCOS_ORIGIN_RESIDENTS_TABLE+' WHERE region=? LIMIT 1',[end])!==undefined)return false;
    for(const [i,row] of initial(end,room.id).entries()){
      if(raw.run('INSERT INTO main.'+DCOS_ORIGIN_RESIDENTS_TABLE+' (region,slot,source_ref,person_ref,body) VALUES(?,?,?,?,?)',
         [end,i+1,source(scope,end,row.npcId),'dcos-origin:'+randomUUID(),bodyText(row,end)]).changes!==1)return deny();
    }
  }
  const accepted=read(raw,scope,end);
  if(!accepted)return false;
  let current:(()=>boolean)|null=r.current;
  const hot=accepted.map(x=>x.body);
  const {grid,fluid,physics}=world,hotTerrain=()=>world.grid===grid&&world.fluid===fluid&&world.physics===physics;
  const numbered=(id:string)=>accepted.findIndex(x=>x.row.npcId===id);
  const get=(i:number):NpcRow=>{
    if(!current?.()||!hotTerrain()||i<0)return deny();
    return {...accepted[i]!.row,state:JSON.parse(hot[i]!) as NpcRow['state']};
  };
  const store:LivingWorldStore={
    atomic:deny,getNpc:id=>numbered(id)<0?null:get(numbered(id)),
    listNpcs:(id,stage)=>id===room.id&&(stage===undefined||stage==='ADULT')?accepted.map((_,i)=>get(i)):[],
    upsertNpc:row=>{const i=numbered(row.npcId);if(i<0||immutable(row)!==immutable(get(i)))return deny();hot[i]=bodyText(row,end);},
    npcItems:id=>{get(numbered(id));return [];},adjustNpcItem:deny,upsertRelation:deny,getRelation:deny,
    upsertQuest:deny,getQuest:deny,listQuests:deny,dynamicQuestStats:deny,putEscrow:deny,getEscrowByQuest:deny,deleteEscrow:deny,
    appendChronicle:deny,listChronicle:deny,archiveNpc:deny,getGenealogy:id=>{get(numbered(id));return null;},listGenealogy:deny,
  };
  const orchard=end==='orchard'?originalOrchardPersonalFullLayout():null;
  const clear=(x:number,y:number)=>{
    if(!hotTerrain()||!fluid.inBounds(x,y)||!grid.getChunk(x>>4,y>>4)||grid.isSolidAt(x,y)||fluid.amountAt(x,y)!==0)return false;
    if(!orchard){const s=sweepSugarOwnFeet(world,{x:x+.5,y:y+.5},{x:x+.5,y:y+.5});return !!s&&!s.wet;}
    const a=orchard.at(x,y,false),t=grid.fieldsAt(x,y);
    return !!a&&a.packed===packTile(t)&&t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===0;
  };
  const fixture=(p:Plan)=>{
    const [x,y]=p.fixture.at;
    if(!hotTerrain()||!fluid.inBounds(x,y)||!grid.getChunk(x>>4,y>>4)||grid.objIdAt(x,y)!==p.fixture.obj||
       fluid.amountAt(x,y)!==0||!clear(...p.post))return false;
    if(orchard)return orchard.at(x,y,false)?.packed===packTile(grid.fieldsAt(x,y));
    const s=p.key==='oven'?SUGAR_SITES.oven:SUGAR_SITES.receivingSign;
    const a=SUGAR_RESIDENTS[p.key==='oven'?0:1]!;
    return ownsSugarOwnSite(world,{x:a.visit[0],y:a.visit[1]},s);
  };
  const routes=new Map<string,ReadonlyMap<number,Cell>>();
  const limit=end==='orchard'?48:88,idx=(x:number,y:number)=>y*limit+x;
  const route=(goal:Cell)=>{
    const key=goal.join(','),prior=routes.get(key);
    if(prior)return prior;
    const a=new Map<number,Cell>();
    if(!clear(...goal))return a;
    const queue:Cell[]=[goal];a.set(idx(...goal),goal);
    for(let j=0;j<queue.length;j++){
      const [x,y]=queue[j]!;
      for(const n of [[x,y-1],[x-1,y],[x+1,y],[x,y+1]] as const){
        if(!a.has(idx(...n))&&clear(...n)){a.set(idx(...n),queue[j]!);queue.push(n);}
      }
    }
    routes.set(key,a);return a;
  };
  const duty=(id:string)=>{
    const h=WorldSim.prototype.hourOfDay.call(world),mine=plans[end].filter(p=>p.id===id);
    if(end==='sugar')return mine.find(p=>p.windows.some(([a,b])=>h*60>=a&&h*60<b))??null;
    if(world.isNightNow())return null;
    if(id==='r2-orchard-hezi'&&world.weather()==='CLEAR'&&h>=10&&h<13)return null;
    if(id==='r2-orchard-laojiang')return mine.find(p=>p.key===(Math.floor(h/2)%2===1?'west':'east'))??null;
    return mine[0]??null;
  };
  const arrived=new Map<string,{frame:number;key:DcosOriginDuty}>(),planning=new Map<string,{frame:number;key:DcosOriginDuty}>();
  const from=new Map(defs(end).map(d=>[d.id,[d.home.x,d.home.y] as Cell]));
  const path:ResidentPath={
    next(b){
      arrived.delete(b.npcId);planning.delete(b.npcId);
      if(!current?.()||b.stage!=='ADULT')return null;
      const p=duty(b.npcId),home=from.get(b.npcId);
      if(!home)return null;
      const h=world.hourOfDay(),goal=p?.post??(end==='orchard'&&b.npcId==='r2-orchard-hezi'&&!world.isNightNow()&&
        world.weather()==='CLEAR'&&h>=10&&h<13?[11,8] as const:home);
      const x=Math.floor(b.x),y=Math.floor(b.y),n=route(goal).get(idx(x,y));
      if(!n||!clear(x,y)||!clear(...n)||p&&!fixture(p))return {x:b.x,y:b.y};
      if(p)planning.set(b.npcId,{frame:world.frame,key:p.key});
      return {x:n[0]+.5,y:n[1]+.5};
    },
    arrived(b){
      const p=duty(b.npcId),s=planning.get(b.npcId);
      if(p&&s?.frame===world.frame&&s.key===p.key&&current?.()&&fixture(p)&&
         Math.hypot(b.x-p.post[0]-.5,b.y-p.post[1]-.5)<=.05)arrived.set(b.npcId,s);
    },
  };
  const port=WorldSim.prototype.npcLiveWorld.call(world,'move-and-attend');
  const live=createNpcLive(port,defs(end),room.id,seedOf(end),store,undefined,undefined,path);
  WorldSim.prototype.attachNpcLive.call(world,live);
  const att=WorldSim.prototype.captureNpcLiveAttachment.call(world,live,port),presence=bindNativeNpcPresence(live,world,store);
  if(!att||!presence||!r.current()){WorldSim.prototype.attachNpcLive.call(world,null);return false;}
  current=null;
  const still=()=>att.current()&&!live.storeHealth().failing&&hotTerrain();
  mounted.set(world,Object.freeze({
    advance(p:()=>boolean,move:()=>boolean){
      if(current||!p()||!still())return false;
      current=p;
      try{return move()&&still()&&p();}finally{current=null;}
    },
    duty(key:DcosOriginDuty,frame:number){
      const p=plans[end].find(x=>x.key===key);
      if(!p||!still()||frame!==world.frame)return null;
      const a=arrived.get(p.id),b=presence.bodyOf(p.id,frame),i=numbered(p.id);
      if(!a||a.key!==key||a.frame>frame||frame-a.frame>=TICK_HZ/NPC_LIVE_TICK_HZ||
         duty(p.id)?.key!==key||!b||b.stage!=='ADULT'||Math.hypot(b.x-p.post[0]-.5,b.y-p.post[1]-.5)>.05||!fixture(p)||i<0)return null;
      return accepted[i]!.person;
    },
    capture(v:View){
      if(current||!v.current()||v.operation!=='capture'||!still())return false;
      const old=read(raw,scope,end);
      if(!old||!same(old.map(x=>x.person),accepted.map(x=>x.person)))return false;
      current=v.current;
      try{
        live.flush();
        for(let i=0;i<hot.length;i++)if(hot[i]!==old[i]!.body&&raw.run('UPDATE main.'+DCOS_ORIGIN_RESIDENTS_TABLE+
          ' SET body=? WHERE region=? AND slot=? AND source_ref=? AND person_ref=? AND body=?',
          [hot[i],end,i+1,old[i]!.source,old[i]!.person,old[i]!.body]).changes!==1)return deny();
        const now=read(raw,scope,end);
        return !!now&&same(now.map(x=>x.body),hot)&&still()&&v.current();
      }finally{current=null;}
    },
  }));
  return true;
}
export function dcosOriginResidentDuty(w:WorldSim,role:DcosOriginDuty,frame:number){return mounted.get(w)?.duty(role,frame)??null;}
export function advanceDcosOriginResidents(v:View,move:()=>boolean){return v.operation==='move'&&mounted.get(v.world)?.advance(v.current,move)===true;}
export function captureDcosOriginResidents(v:View){return mounted.get(v.rooms.orchard.world)?.capture(v)===true&&mounted.get(v.rooms.sugar.world)?.capture(v)===true;}

export function verifyDcosHistoricalOriginDuty(raw:SqlConnection,j:import('../db/r2_dawn_creek_orchard_sugar_business_journal.ts').DcosBusinessImage){
  const orchard=read(raw,j.scope,'orchard'),sugar=read(raw,j.scope,'sugar');
  if(!orchard||!sugar)return false;
  for(const r of j.body.supply){
    const side=r.visit===4?'sugar':'orchard';
    const duty=r.command.op==='brake-m'||r.command.op==='brake-n'?null:
      r.command.op==='mill-m'?'west':r.command.op==='mill-n'?'east':
      r.command.op==='file-survey'||r.command.op==='reserve-j'||r.command.op==='cancel-j'||r.command.op==='file-j'||r.command.op==='file-paid-pair'?'farm':
      r.command.op==='handoff-k'||r.command.op==='dry-seal-k'?'ferry':
      r.command.op==='bake'?'oven':r.command.op==='receive'?'receive':null;
    const x=duty===null?null:plans[side].find(p=>p.key===duty);
    const y=x&&(side==='orchard'?orchard:sugar).find(a=>a.row.npcId===x.id);
    if((duty!==null&&(!x||!y))||r.evidence.person!==(y?.person??null))return false;
  }
  return true;
}

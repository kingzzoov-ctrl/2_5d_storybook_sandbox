/** Real selected-edition Wind/Cloud work with native custody and walks. */
import { createHash,randomUUID } from 'node:crypto';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { windShiftActualClock } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import { nineRef,parseNineCommand,type NineCheckpoint,type NineCommand,type NineFoot,type NineLanePort,type NineLeg,
  type NineOffer,type NinePrepared,type NineReceipt,type NineReceiptData,type NineRoomLifecycleView,
  type NineRootView,type NineScope } from '../db/r2_nine_region_contract.ts';
import { isCurrentNineRoomLifecycleView,isCurrentNineRootView } from '../db/r2_nine_region_file.ts';
import { captureNineWindCloudStaff,installNineWindCloudStaff,matchesNineWindCloudStaffRefs,mountNineWindCloudStaff,NINE_WIND_CLOUD_STAFF_DDL,
  NINE_WIND_CLOUD_STAFF_TABLE,nineWcAtSite,nineWcDryBody,observeNineWindCloudDuty,type NineWcRegion }
  from '../npc/r2_nine_wind_cloud_incumbents.ts';
import { encodeNineWindCloudSection,projectNineWcSlot,replayNineWindCloud,validateNineWindCloudSection,
  wcAction,wcActionUsesLetter,wcCanWork,wcOwnerHeld,wcRouteSeed,wcScopeKey,wcWorkWalk,
  WC_CROSS,WC_ROUTE,WC_ROUTES,WC_WORK,WC_WORK_SITES,type NineWcState,type WcAction,type WcRoute,type WcWalk }
  from '../quests/r2_nine_wind_cloud_letter.ts';

const table='r2_nine_wind_cloud_letter_slot_v1';
const letterDDL=`CREATE TABLE r2_nine_wind_cloud_letter_slot_v1(
  installation TEXT PRIMARY KEY NOT NULL, scope TEXT NOT NULL, owner_id TEXT NOT NULL,
  letter_ref TEXT NOT NULL UNIQUE, order_ref TEXT NOT NULL, seal_ref TEXT NOT NULL,
  lower_ref TEXT NOT NULL, upper_ref TEXT NOT NULL, holder TEXT NOT NULL, holder_kind TEXT NOT NULL,
  region TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit>=0), last_ref TEXT NOT NULL,
  answer_ref TEXT
) STRICT`;
const columns=['installation','scope','owner_id','letter_ref','order_ref','seal_ref','lower_ref','upper_ref',
  'holder','holder_kind','region','visit','last_ref','answer_ref'] as const;
const fixed=columns.slice(0,8),mutable=columns.slice(8),field=columns.join(',');
const digest=(a:unknown)=>createHash('sha256').update(JSON.stringify(a)).digest('hex');
const isSiteRoom=(r:NineRoomLifecycleView['region']):r is NineWcRegion=>r==='wind'||r==='cloud';
const actions=Object.keys(WC_WORK_SITES) as WcAction[];
const routeNames=Object.keys(WC_ROUTES) as WcRoute[];
const blank=Object.freeze({});
const at=(v:NineRootView):NineCheckpoint=>Object.freeze({region:v.region,visit:v.visit,writerGeneration:v.writerGeneration,
  inboundSeam:v.inboundSeam,inboundRef:v.inboundRef,checkpoint:v.checkpoint,bodyRef:v.bodyRef});
const sameAt=(a:NineCheckpoint,b:NineCheckpoint)=>a.region===b.region&&a.visit===b.visit&&a.writerGeneration===b.writerGeneration&&
  a.inboundSeam===b.inboundSeam&&a.inboundRef===b.inboundRef&&a.checkpoint===b.checkpoint&&a.bodyRef===b.bodyRef;
const footEqual=(a:NineFoot,b:NineFoot)=>a.x===b.x&&a.y===b.y&&a.z===b.z;
const staff=(v:NineRoomLifecycleView,r:NineWcRegion)=>({region:r,raw:v.raw,scope:v.scope,installation:v.installation,
  world:v.rooms[r].world,current:v.ambientCurrent,mutationCurrent:v.mutationCurrent});
function slotValues(scope:NineScope,s:NineWcState){
  const x=projectNineWcSlot(s);
  return x?[scope.installation,wcScopeKey(scope),scope.ownerId,x.letterRef,x.orderRef,x.sealRef,x.lowerRef,x.upperRef,
    x.holder,x.holderKind,x.region,x.visit,x.lastRef,x.answerRef] as const:null;
}
function slotExact(v:NineRootView,s:NineWcState):boolean{
  try{
    const rows=v.raw.all('SELECT '+field+' FROM main.'+table,[]),x=slotValues(v,s),p=rows[0];
    return x?rows.length===1&&!!p&&columns.every((k,i)=>p[k]===x[i]):s.letter===null&&rows.length===0;
  }catch{return false;}
}
function slotCurrentBody(v:NineRootView,s:NineWcState){
  const x=projectNineWcSlot(s);
  return !wcOwnerHeld(s)||x!==null&&x.holder===v.bodyRef&&x.region===v.region&&x.visit===v.visit;
}
function writeSlot(v:NineRootView,before:NineWcState,after:NineWcState){
  if(!v.mutationCurrent()||!slotExact(v,before))return false;
  const a=slotValues(v,before),b=slotValues(v,after);
  if(JSON.stringify(a)===JSON.stringify(b))return true;
  if(!b||a&&fixed.some((_,i)=>a[i]!==b[i]))return false;
  try{
    const result=a===null?v.raw.run('INSERT INTO main.'+table+' ('+field+') VALUES ('+columns.map(()=>'?').join(',')+')',[...b]):
      v.raw.run('UPDATE main.'+table+' SET '+mutable.map(k=>k+'=?').join(',')+' WHERE '+columns.map(k=>k+' IS ?').join(' AND '),
        [...b.slice(fixed.length),...a]);
    return result.changes===1&&slotExact(v,after)&&v.mutationCurrent();
  }catch{return false;}
}
function read(v:NineRootView,section:string){
  const s=replayNineWindCloud(v,v.history);
  return s&&encodeNineWindCloudSection(v,s.refs)===section&&slotExact(v,s)&&slotCurrentBody(v,s)?s:null;
}
function genuine(v:NineRootView,active:boolean,portable=false){
  if(!isCurrentNineRootView(v))return false;
  const pin=v.pinOwner(),b=v.body,w=v.world,vitals=w.vitalsOf(v.ownerId);
  return (active?v.mutationCurrent():v.current())&&v.frame===v.tick&&v.frame===w.frame&&
    v.tick===v.room.state.meta.tick&&w.playerCount===1&&v.room.members.size===1&&
    !!pin&&pin.current()&&pin.body===b&&pin.bodyRef===v.bodyRef&&pin.frame===v.frame&&pin.tick===v.tick&&
    pin.terrainEpochRef===v.terrainEpochRef&&footEqual(pin.foot,v.foot)&&w.physics.bodies.get(v.ownerId)===b&&
    b.id===v.ownerId&&b.state===BodyState.NORMAL&&b.radius===RADIUS_PLAYER&&Number.isFinite(b.z)&&(portable||b.z===0)&&b.vz===0&&
    !b.carrying&&!b.carriedBy&&!w.isPlayerAfk(v.ownerId)&&footEqual(b,v.foot)&&!!vitals&&vitals.hp>0&&!vitals.downed;
}
function near(v:NineRootView,a:WcAction){
  return v.region===(a.startsWith('wind-')?'wind':'cloud')&&
    nineWcAtSite(v.world,WC_WORK_SITES[a],v.foot.x,v.foot.y,v.foot.z,RADIUS_PLAYER);
}
function witness(v:NineRootView,s:NineWcState,a:WcAction,active:boolean,letter:string|null){
  if(!isSiteRoom(v.region)||!wcCanWork(s,a)||!near(v,a)||a==='wind-accept-order'&&v.inboundSeam!=='wind-out')return null;
  const site=WC_WORK_SITES[a],walk=wcWorkWalk(s,a,v.visit,v.inboundRef)?.receipt.ref??null;
  if((a==='cloud-read-bay'||a==='cloud-receive-lee'||a==='cloud-receive-reply')&&walk===null)return null;
  const check=()=>genuine(v,active)&&near(v,a),d=site==='bay'?null:observeNineWindCloudDuty(staff(v,v.region),site,check);
  return check()&&(site==='bay'||d)?Object.freeze({scope:wcScopeKey(v),site,person:d?.personRef??null,
    duty:d?.dutyRef??null,day:d?.day??null,minute:d?.minute??null,letter,walk}):null;
}
function data(kind:string,witness:NineReceiptData['witness']):NineReceiptData{
  return Object.freeze({kind,witness:Object.freeze(witness)});
}
function prepared(next:string,receipt:NineReceiptData,commit:(after:NineRootView)=>boolean=()=>true,
  rollback:(before:NineRootView|null)=>boolean=()=>true):NinePrepared{
  return Object.freeze({next,receipt,commit,rollback});
}
function work(v:NineRootView,section:string,command:NineCommand){
  const c=parseNineCommand(command);
  if(!c||!wcAction(c.op)||Object.keys(c.args).length||!genuine(v,true))return null;
  const s=read(v,section);if(!s)return null;
  const letter=c.op==='wind-file-at-w8'?randomUUID():wcActionUsesLetter(c.op)?s.letter:null,w=witness(v,s,c.op,true,letter);
  if(!w)return null;
  const r=data(WC_WORK,w),candidate:NineReceipt={...c,at:at(v),target:null,frame:v.frame,tick:v.tick,
    seatRef:v.seatRef,attemptEpoch:v.attemptEpoch,
    targetFrame:null,targetTick:null,foot:v.foot,targetFoot:null,terrainEpochRef:v.terrainEpochRef,
    targetTerrainEpochRef:null,lane:'wind-cloud',data:r,crossing:null};
  const n=replayNineWindCloud(v,[...v.history,candidate]);
  if(!n||!writeSlot(v,s,n)||JSON.stringify(witness(v,s,c.op,true,letter))!==JSON.stringify(w))return null;
  return prepared(encodeNineWindCloudSection(v,n.refs),r,
    after=>sameAt(at(v),at(after))&&slotExact(after,n)&&slotCurrentBody(after,n));
}
function stageCross(from:NineRootView,to:NineRootView,section:string,leg:NineLeg,draft:NineReceipt){
  if(!isCurrentNineRootView(to))return null;
  const s=read(from,section);
  if(!s)return null;
  if(!wcOwnerHeld(s))return undefined;
  if(!s.letter||!s.ownerHolding||!nineRef(draft.ref)||draft.op!==leg.id||!draft.target||!draft.targetFoot||
    !sameAt(at(from),draft.at)||!sameAt(at(to),draft.target)||leg.from!==from.region||leg.to!==to.region||
    draft.frame!==from.frame||draft.tick!==from.tick||draft.targetFrame!==to.frame||draft.targetTick!==to.tick||
    draft.terrainEpochRef!==from.terrainEpochRef||draft.targetTerrainEpochRef!==to.terrainEpochRef||
    !footEqual(draft.foot,from.foot)||!footEqual(draft.targetFoot,to.foot)||!genuine(to,true,true))return null;
  const r=data(WC_CROSS,{scope:wcScopeKey(from),letter:s.letter,holding:s.ownerHolding,fromBody:from.bodyRef,toBody:to.bodyRef,
    previous:from.region==='wind-bridge'?from.inboundRef:null});
  const n=replayNineWindCloud(from,[...from.history,{...draft,crossing:{...draft.crossing,'wind-cloud':r}}]);
  if(!n||!writeSlot(to,s,n)||!slotCurrentBody(to,n)||!genuine(to,true,true))return null;
  return prepared(encodeNineWindCloudSection(from,n.refs),r,
    after=>sameAt(at(to),at(after))&&slotExact(after,n)&&slotCurrentBody(after,n));
}

type Point=readonly [number,number];
const xy=(f:NineFoot):Point=>[Math.floor(f.x),Math.floor(f.y)];
const eq=(a:Point,b:Point)=>a[0]===b[0]&&a[1]===b[1];
function routeLine(route:WcRoute){
  const points=WC_ROUTES[route],cells:Point[]=[points[0]!],ends=[0];
  for(const to of points.slice(1)){
    let [x,y]=cells.at(-1)!;
    if(x!==to[0]&&y!==to[1])throw Error('Expected cardinal original sheltered leg');
    while(x!==to[0]||y!==to[1]){
      x+=Math.sign(to[0]-x);y+=Math.sign(to[1]-y);cells.push([x,y]);
    }
    ends.push(cells.length-1);
  }
  return Object.freeze({cells:Object.freeze(cells),ends:Object.freeze(ends)});
}
const lines=Object.fromEntries(routeNames.map(k=>[k,routeLine(k)])) as Record<WcRoute,ReturnType<typeof routeLine>>;
type Trail=Readonly<{scope:string;binding:NineCheckpoint;terrain:string;frame:number;foot:NineFoot;route:WcRoute;startRef:string;
  priorRef:string|null;index:number;segment:number;steps:number;hash:string}>;
const warm=new WeakMap<NineRootView['world'],Trail>();
function initialTrail(v:NineRootView,s:NineWcState,r:WcRoute,foot:Point):Trail|null{
  const seed=wcRouteSeed(s,r);
  if(!seed)return null;
  const l=lines[r];
  let carried:WcWalk|null=null;
  for(const p of s.walks.values())if(p.route===r&&p.startRef===seed.ref&&p.receipt.at.visit===v.visit&&
    p.receipt.at.inboundRef===v.inboundRef&&(!carried||p.segment>=carried.segment))carried=p;
  const segment=carried?.segment??0,index=l.ends[segment]!;
  if(index===l.cells.length-1||!eq(l.cells[index]!,foot))return null;
  return {scope:v.scope,binding:at(v),terrain:v.terrainEpochRef,frame:v.frame,foot:v.foot,route:r,startRef:seed.ref,
    priorRef:carried?.receipt.ref??null,index,segment,steps:carried?.walkedSteps??0,
    hash:carried?.prefixDigest??digest([wcScopeKey(v),seed.ref,r,at(v),v.frame,v.foot])};
}
/** A confirmed suffix must follow every native committed foot. Leaving the
 * original corridor remains legal. After cold/failed tentative motion, walk
 * back to the last durable waypoint to pick up only its unproven suffix. */
function stageStep(from:NineRootView,to:NineRootView,section:string,draft:NineReceipt){
  if(from.region!=='cloud'||to.region!=='cloud')return undefined;
  if(!isCurrentNineRootView(to))return null;
  const s=read(from,section);
  if(!s)return null;
  if(draft.op!=='move'||draft.lane!=='world'||draft.target!==null||!draft.targetFoot||
    draft.frame!==from.frame||draft.tick!==from.tick||draft.targetFrame!==to.frame||draft.targetTick!==to.tick||
    draft.terrainEpochRef!==from.terrainEpochRef||!sameAt(at(from),at(to))||!sameAt(draft.at,at(from))||
    !footEqual(draft.foot,from.foot)||!footEqual(draft.targetFoot,to.foot)||!genuine(to,true)||
    !nineWcDryBody(to.world,'cloud',from.foot.x,from.foot.y,from.foot.z,RADIUS_PLAYER)||
    !nineWcDryBody(to.world,'cloud',to.foot.x,to.foot.y,to.foot.z,RADIUS_PLAYER)||to.frame<=from.frame||
    Math.hypot(to.foot.x-from.foot.x,to.foot.y-from.foot.y)>1){
    warm.delete(from.world);return undefined;
  }
  const a=xy(from.foot),b=xy(to.foot),prior=warm.get(from.world);
  let t=prior?.scope===from.scope&&sameAt(prior.binding,at(from))&&prior.terrain===from.terrainEpochRef&&
    prior.frame===from.frame&&footEqual(prior.foot,from.foot)&&wcRouteSeed(s,prior.route)?.ref===prior.startRef?prior:null;
  if(!t)for(const route of routeNames){t=initialTrail(from,s,route,a);if(t)break;}
  if(!t){warm.delete(from.world);return undefined;}
  const l=lines[t.route],here=l.cells.findIndex(c=>eq(c,b));
  if(here<l.ends[t.segment]!||Math.abs(here-t.index)>1){warm.delete(from.world);return undefined;}
  const steps=t.steps+(here!==t.index?1:0),hash=digest([t.hash,draft.ref,from.frame,to.frame,from.foot,to.foot,here]),
    next={...t,frame:to.frame,foot:to.foot,index:here,steps,hash};
  if(here!==l.ends[t.segment+1]){
    // Never credited alone. Only an exact next committed native pre-cut can
    // continue this tentative path.
    warm.set(from.world,Object.freeze(next));return undefined;
  }
  const seg=t.segment+1,r=data(WC_ROUTE,{scope:wcScopeKey(from),route:t.route,startRef:t.startRef,priorRef:t.priorRef,
    segment:seg,prefixDigest:hash,walkedSteps:steps,letter:t.route==='carry-ab'||t.route==='carry-ba'?s.letter:null});
  const n=replayNineWindCloud(from,[...from.history,{...draft,crossing:{...draft.crossing,'wind-cloud':r}}]);
  if(!n){warm.delete(from.world);return undefined;}
  return prepared(encodeNineWindCloudSection(from,n.refs),r,after=>{
    if(!sameAt(at(to),at(after))||!footEqual(after.foot,to.foot)||after.frame!==to.frame)return false;
    if(seg===l.ends.length-1)warm.delete(from.world);
    else warm.set(from.world,Object.freeze({...next,segment:seg,priorRef:draft.ref}));
    return true;
  },()=>{warm.delete(from.world);return true;});
}

export const nineWindCloudLane=Object.freeze<NineLanePort>({
  lane:'wind-cloud',
  declarations:Object.freeze([{name:NINE_WIND_CLOUD_STAFF_TABLE,sql:NINE_WIND_CLOUD_STAFF_DDL},{name:table,sql:letterDDL}]),
  initial:scope=>encodeNineWindCloudSection(scope,[]),
  validate:(section,scope)=>validateNineWindCloudSection(scope,section),
  validateWorld:(view,section)=>{
    if(!isCurrentNineRootView(view))return false;
    const s=read(view,section);
    return !!s&&matchesNineWindCloudStaffRefs(view.raw,view.installation,view.scope,view.roomIds,
      Object.values(s.work).flatMap(p=>p.person===null?[]:[p.person]));
  },
  installRoom:v=>isCurrentNineRoomLifecycleView(v)&&(!isSiteRoom(v.region)||
    installNineWindCloudStaff(staff(v,v.region))&&mountNineWindCloudStaff(staff(v,v.region))),
  resumeRoom:v=>isCurrentNineRoomLifecycleView(v)&&(!isSiteRoom(v.region)||mountNineWindCloudStaff(staff(v,v.region))),
  checkpointRoom:v=>isCurrentNineRoomLifecycleView(v)&&(!isSiteRoom(v.region)||captureNineWindCloudStaff(staff(v,v.region),false)),
  captureRoom:v=>isCurrentNineRoomLifecycleView(v)&&(!isSiteRoom(v.region)||captureNineWindCloudStaff(staff(v,v.region),true)),
  offers:(v,section):readonly NineOffer[]=>{
    if(!isSiteRoom(v.region)||!genuine(v,false))return [];
    const s=read(v,section);
    return s?Object.freeze(actions.filter(a=>witness(v,s,a,false,wcActionUsesLetter(a)?s.letter:null))
      .map(op=>Object.freeze({op,args:blank}))):[];
  },
  guide:(v,section)=>{
    if(!isCurrentNineRootView(v)||v.region!=='wind'&&v.region!=='cloud'&&v.region!=='wind-bridge')return [];
    const s=read(v,section),c=windShiftActualClock(v.frame);
    if(!s||!c)return [];
    const clock=String(Math.floor(c.minute/60)).padStart(2,'0')+':'+String(c.minute%60).padStart(2,'0');
    const status={
      'w8-desk':'原信留 W8 桌；还未发渡。',
      'owner-sealed':'原封随本人；迎风站还未接。',
      'windward-origin':'迎风站已收原封，待本人与值岗出纳交接。',
      'owner-out':'原信随本人；走原南避风道到背风台。',
      'lee-in':'背风已收原信；回签未写。',
      'lee-answered':'同封已写回签，留背风站待本人接。',
      'owner-answer':'原信随本人；沿原南避风道送回应答。',
      'windward-reply':'迎风已收回签，原信仍存迎风站。',
      'owner-return':'原信与回签随本人；沿来桥返 W8，去原竹棚。',
      'wind-shelf':'原竹棚已收到本人同封回信；不证明两地历史同日。',
    } as const;
    if(v.region==='wind')return Object.freeze(['绯樱本地 '+clock+'。竹棚 06:00–08:00、下钟 09:00–11:00、上钟 18:00–20:00、W8 21:00–22:00；实际在岗才可办。',
      s.ownerHolding?status[s.ownerHolding]:'先在原竹棚领同一两栏班单。']);
    if(v.region==='cloud')return Object.freeze(['云缆本地 '+clock+'。迎风 07:00–11:30、背风 14:30–19:00；实际在岗才可办。',
      '原南避风道经过（12,29）、（33,29）、（48,29），回撤灯在（34,29）脚旁。',
      s.ownerHolding?status[s.ownerHolding]:'可以先亲读扇旗、石锚和回撤灯；认路不等于发运。']);
    return Object.freeze([s.ownerHolding?status[s.ownerHolding]:'这是两岸原来向之间独立的保底桥，仍可原路撤回。']);
  },
  prepare:work,prepareCross:stageCross,prepareStep:stageStep,
});

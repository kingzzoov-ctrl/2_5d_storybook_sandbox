/** Original site work on the same selected native nine-region File.
 * Runtime mutation is exact and staged; old private files remain independent. */
import { Buffer } from 'node:buffer';
import { WireColor } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import {
  parseNineCheckpoint,parseNineCommand,parseNineReceiptData,nineRef,
  type NineArgs,type NineCommand,type NineLanePort,type NineNativeStage,type NineOffer,type NinePrepared,
  type NineReceipt,type NineRootView,type NineRoomLifecycleView,type NineScope,
} from '../db/r2_nine_region_contract.ts';
import { readNineNativeTransactionActive,isCurrentNineRoomLifecycleView } from '../db/r2_nine_region_file.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { SignalGraph } from '../wiring/graph.ts';
import { FluidKind } from '../world/fluid.ts';
import { dckaExpectedWord,dckaNightSiteEvidence } from '../world/r2_dawn_creek_kiln_archive_layout.ts';
import { NIGHT_OWN_RACK_SHIFT_STOCK,NIGHT_OWN_RACK_SHIFT_RACK } from '../world/r2_night_own_rack_shift_layout.ts';
import {
  ARCHIVE_CASE_RELAY_SEED,ARCHIVE_CASE_RELAY_SIDE,
  archiveCaseRelayPackedAt,archiveCaseRelayFoot,archiveCaseRelayLogicalCell,archiveCaseRelaySiteDistance,
  archiveCaseRelaySites,archiveCaseRelaySitesFor,type ArchiveCaseRelaySite,
} from '../world/r2_archive_own_case_relay_layout.ts';
import { losBlocked } from '../world/vision.ts';
import { CASE_NOTICE,CASE_ORIGINALS } from '../world/chapters/kiln_archive_case_scene.ts';
import { KILN_ARCHIVE_RECORDS } from '../world/chapters/night_kiln_scene.ts';
import { SALT_BEACON_STORY_ORIGINALS,SALT_BEACON_STORY_TEXT,SALT_STORY_WATER } from '../world/chapters/salt_tide_beacon_story_scene.ts';
import {
  archiveCaseRelayBlueCells,archiveCaseRelayCanOffer,archiveCaseRelayCounter,archiveCaseRelayDigest,
  archiveCaseRelayNextPhase,archiveCaseRelayOperations,parseArchiveCaseRelayGraph,
  type ArchiveCaseRelayOperation,type ArchiveCaseRelayPhase,type ArchiveCaseRelayGraph,
} from '../quests/r2_original_archive_case_relay_story.ts';
import {
  appendNineNsa,emptyNineNsa,isNineArchiveOp,isNineNightOp,isNineSaltOp,nineNightOffers,nineNsaComparisonSources,
  nineNsaCanArchiveOp,nineNsaSeamAllowed,nineSaltDialPositions,nineSaltNextPair,nineSaltOffers,nineSaltPackedWords,nineSaltSite,readNineNsa,
  type NineNsaEvent,type NineNsaRead,type NineNsaRegion,type NineNsaStamp,
} from '../quests/r2_nine_night_salt_archive.ts';
// The World owns exact old/new V5 page images, hashes and sole publication.
import { hasNineWorldIdentity,readNineTerrain,readNineTerrainState,stageNineTerrainTransition } from '../sim/r2_nine_region_native_world.ts';
import { readNineSupplyHandoff } from './r2_nine_supply_lane.ts';
import { readNineWindCloudHandoff } from '../quests/r2_nine_wind_cloud_letter.ts';

const lane='night-salt-archive' as const,kind='nine-nsa-original-action';
const phaseActive=(v:NineRoomLifecycleView)=>isCurrentNineRoomLifecycleView(v)&&v.phase==='active'&&readNineNativeTransactionActive(v.raw)===true;
const phaseIdle=(v:NineRoomLifecycleView)=>isCurrentNineRoomLifecycleView(v)&&v.phase==='idle'&&readNineNativeTransactionActive(v.raw)===false;
const exact=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const argsEmpty=Object.freeze({});
const nightAnswer=Object.freeze({answer:'confirm-return-first'} as const);
const archiveAnswer=Object.freeze({answer:'different-handoff-rules'} as const);
const args=(op:string):NineArgs=>op==='night:file-story'?nightAnswer:op==='archive:compare-night-records'?archiveAnswer:argsEmpty;
const scope=(s:NineScope)=>Object.freeze({
  ownerId:s.ownerId,installation:s.installation,worldSaveId:s.worldSaveId,saveEpoch:s.saveEpoch,roomId:s.roomIds.archive,
  bindingDigest:s.bindingDigest,editionScope:s.scope,
});
const journal=(s:NineScope,section:string)=>readNineNsa(scope(s),section);
const eventOp=(e:NineNsaEvent)=> (e.kind==='comparison'?'archive':e.kind)+':'+e.op;
const at=(v:NineRootView)=>parseNineCheckpoint({region:v.region,visit:v.visit,writerGeneration:v.writerGeneration,
  inboundSeam:v.inboundSeam,inboundRef:v.inboundRef,checkpoint:v.checkpoint,bodyRef:v.bodyRef});
function eventFoot(e:NineNsaEvent){
  const [x,y,z]=e.kind==='archive'?[e.proof.x,e.proof.y,e.proof.z]:e.foot;return {x,y,z};
}
function excerpt(e:NineNsaEvent):NineArgs{
  if(e.kind==='night'&&e.op==='read-manual'){
    const r=KILN_ARCHIVE_RECORDS.manual;return {sourceKey:r.source,version:r.version,line:r.text};
  }
  if(e.kind==='night'&&e.op==='read-handoff'){
    const r=KILN_ARCHIVE_RECORDS.handoff;return {sourceKey:r.source,confirmsVersion:r.confirms,line:r.text};
  }
  if(e.kind==='salt'){
    if(e.op==='read-closed-basin')return {amount:SALT_STORY_WATER.amount,line:'实际看见原封闭水盆，未获得低滩通行。'};
    if(e.op==='read-outbound-original'||e.op==='read-island-original'){
      const r=SALT_BEACON_STORY_ORIGINALS[e.op==='read-outbound-original'?'outbound':'island'];
      return {sourceKey:r.source,version:r.version,saltLocalDay:r.day,line:r.text};
    }
    if(e.op==='file-beacon-log')return {result:'reply-window-denied',line:SALT_BEACON_STORY_TEXT.conclusion.line};
  }
  if(e.kind==='archive'){
    if(e.op==='open-roster'||e.op==='open-returns')return {caseRef:e.ref,line:CASE_NOTICE.line};
    if(e.op==='read-roster'||e.op==='read-returns'){
      const r=CASE_ORIGINALS[e.op==='read-roster'?'roster':'returns'];
      return {sourceKey:r.source,line:r.label+'｜'+r.excerpt,next:r.next};
    }
    if(e.op==='relay-read-north'||e.op==='relay-read-south')return {live:e.proof.observation,line:e.proof.observation?'实际端子亮。':'实际端子灭。'};
  }
  if(e.kind==='comparison')return {result:'different-local-handoff-rules',
    line:'夜窑先等上一班回铃，回页末页却把四处一律填作清晨。两份规矩不同，不记谁下令。'};
  return argsEmpty;
}
function eventReceipt(e:NineNsaEvent){
  return parseNineReceiptData({kind,witness:{attemptEpoch:e.stamp.attemptEpoch,seatRef:e.stamp.seatRef,ref:e.ref,
    evidence:archiveCaseRelayDigest(JSON.stringify(e)),source:e.kind,...excerpt(e)}})!;
}
const region=(r:NineRootView['region']):r is NineNsaRegion=>r==='kiln'||r==='salt'||r==='archive';
const compareLegSource:Readonly<Record<string,string>>=Object.freeze({
  'kiln-out':'creek','archive-back':'archive','salt-bridge-to-k8':'salt-bridge',
  'salt-bridge-to-t1':'salt-bridge','archive-out':'kiln',
});
/** Incoming ref names the true durable World leg or there is no lane work.
 * A reboot may change writer/body, but not visit, room, seam or ingress. */
function ingress(h:readonly NineReceipt[],id:NineNsaStamp):boolean{
  const row=h.find(r=>r.ref===id.crossingRef),arrive=row?.target;
  return !!row&&row.lane==='world'&&row.op===id.inboundSeam&&row.at.region===compareLegSource[id.inboundSeam]&&
    row.at.visit+1===id.visit&&!!arrive&&arrive.region===id.region&&arrive.visit===id.visit&&
    arrive.inboundSeam===id.inboundSeam&&arrive.inboundRef===id.crossingRef&&arrive.checkpoint===id.checkpoint&&
    arrive.writerGeneration<=id.writerGeneration&&(arrive.writerGeneration<id.writerGeneration||arrive.bodyRef===id.bodyRef)&&
    row.targetTerrainEpochRef===id.terrainEpochRef&&typeof row.targetFrame==='number'&&row.targetFrame<=id.frame&&row.targetTick===row.targetFrame;
}
function stamp(v:NineRootView):NineNsaStamp|null{
  const cp=at(v),a=v.attemptEpoch,seat=v.seatRef;
  if(!cp||!region(v.region)||!archiveCaseRelayCounter(v.frame)||v.frame!==v.tick||!a||!nineRef(a)||!seat||!nineRef(seat)||
     !v.inboundRef||!nineRef(v.inboundRef)||!nineNsaSeamAllowed(v.region,v.inboundSeam))return null;
  const i=Object.freeze({region:v.region,visit:v.visit,writerGeneration:v.writerGeneration,bodyRef:v.bodyRef,
    terrainEpochRef:v.terrainEpochRef,inboundSeam:v.inboundSeam,crossingRef:v.inboundRef,checkpoint:v.checkpoint,
    frame:v.frame,tick:v.tick,seatRef:seat,attemptEpoch:a});
  return ingress(v.history,i)?i:null;
}
function evidenceMatchesHistory(j:NineNsaRead,h:readonly NineReceipt[]):boolean{
  const rs=h.filter(x=>x.lane===lane);
  if(rs.length!==j.events.length)return false;
  return j.events.every((e,i)=>{
    const r=rs[i],s=e.stamp;
    if(!r||r.ref!==e.ref||r.op!==eventOp(e)||!exact(r.args,args(r.op))||r.frame!==s.frame||r.tick!==s.tick||
      r.seatRef!==s.seatRef||r.attemptEpoch!==s.attemptEpoch||
      r.target!==null||r.targetFrame!==null||r.targetTick!==null||r.targetFoot!==null||r.targetTerrainEpochRef!==null||r.crossing!==null||
      r.terrainEpochRef!==s.terrainEpochRef||!exact(r.foot,eventFoot(e))||!exact(r.data,eventReceipt(e))||
      !exact(r.at,{region:s.region,visit:s.visit,writerGeneration:s.writerGeneration,inboundSeam:s.inboundSeam,
        inboundRef:s.crossingRef,checkpoint:s.checkpoint,bodyRef:s.bodyRef}))return false;
    const crossing=h.findIndex(x=>x.ref===s.crossingRef),action=h.indexOf(r);
    return crossing>=0&&crossing<action&&ingress(h,s)&&!h.slice(crossing+1,action).some(x=>x.target!==null);
  });
}

const graphProto=SignalGraph.prototype,color=WireColor.BLUE;
type Relay=Readonly<{graph:SignalGraph|null;phase:ArchiveCaseRelayPhase|null;image:ArchiveCaseRelayGraph|null}>;
const relayCuts=new WeakMap<WorldSim,Relay>();
const hex=(b:Uint8Array)=>Buffer.from(b).toString('hex');
function graphImage(g:SignalGraph,ph:ArchiveCaseRelayPhase):ArchiveCaseRelayGraph|null{
  if(Object.getPrototypeOf(g)!==graphProto||g.width!==10||g.height!==7||g.components.size!==0||
    g.channelManual.size!==0||g.channelBroadcast.size!==0||
    g.wireBits.length!==70||g.driveBits.length!==70||g.liveBits.length!==70)return null;
  return parseArchiveCaseRelayGraph({wire:hex(g.wireBits),drive:hex(g.driveBits),live:hex(g.liveBits),
    ends:[graphProto.liveAt.call(g,8,1,color),graphProto.liveAt.call(g,8,5,color)]},ph);
}
function originalGraph(connected:boolean):SignalGraph|null{
  const g=new SignalGraph(10,7);
  for(const i of archiveCaseRelayBlueCells)if(!graphProto.addWire.call(g,i%10,Math.floor(i/10),color))return null;
  if(!connected&&!graphProto.removeWire.call(g,4,3,color))return null;
  return g;
}
function feed(g:SignalGraph,mode:'north'|'south'|'off'){
  graphProto.drive.call(g,1,1,color,mode==='north');
  graphProto.drive.call(g,1,5,color,mode==='south');
  graphProto.tick.call(g);
}
function graphRead(ph:ArchiveCaseRelayPhase|null,image:ArchiveCaseRelayGraph|null):Relay|null{
  if(!ph)return image===null?Object.freeze({graph:null,phase:null,image:null}):null;
  if(!image||!parseArchiveCaseRelayGraph(image,ph))return null;
  const g=originalGraph(image.wire.slice(68,70)!=='00');
  if(!g)return null;
  feed(g,ph==='coupled'||ph==='isolated'?'north':ph==='south'?'south':'off');
  const actual=graphImage(g,ph);
  return actual&&exact(actual,image)?Object.freeze({graph:g,phase:ph,image:actual}):null;
}
function relayCurrent(world:WorldSim,j:NineNsaRead):Relay|null{
  const r=relayCuts.get(world),ph=j.archive.progress.trial?.phase??null;
  return r&&r.phase===ph&&exact(r.image,j.archive.graph)&&(r.graph&&r.phase?
    exact(graphImage(r.graph,r.phase),r.image):r.graph===null&&r.phase===null&&r.image===null)?r:null;
}
function bindRelay(v:NineRoomLifecycleView,section:string):boolean{
  if(v.region!=='archive')return true;
  if(!phaseActive(v)||!v.current()||relayCuts.has(v.world))return false;
  const j=journal(v,section),r=j&&graphRead(j.archive.progress.trial?.phase??null,j.archive.graph);
  if(!r||!v.current())return false;
  relayCuts.set(v.world,r);return true;
}
function canLeaveArchive(v:NineRootView,j:NineNsaRead):boolean{
  const ph=relayCurrent(v.world,j)?.phase;
  return ph===null||ph==='off'||ph==='aborted'||ph==='signed';
}
function stageRelay(v:NineRootView,j:NineNsaRead,op:ArchiveCaseRelayOperation):Relay|null{
  const before=relayCurrent(v.world,j);
  if(!before)return null;
  const ph=archiveCaseRelayNextPhase(j.archive.progress,op);
  let g=before.graph;
  if(op==='relay-start'){
    g=originalGraph(true);if(!g)return null;feed(g,'north');
  }else if(op==='relay-isolate'||op==='relay-select-south'||op==='relay-end'||op==='relay-abort'){
    g=graphRead(before.phase,before.image)?.graph??null;if(!g)return null;
    if(op==='relay-isolate'){
      if(!graphProto.removeWire.call(g,4,3,color))return null;
      graphProto.tick.call(g);
    }else feed(g,op==='relay-select-south'?'south':'off');
  }
  const image=ph&&g?graphImage(g,ph):null;
  if((ph!==null?(!g||!image):g!==null)||relayCurrent(v.world,j)!==before)return null;
  return Object.freeze({graph:g,phase:ph,image});
}

function terrainState(j:NineNsaRead){
  return {night:j.night.terrain,saltDial:j.salt.pair} as const;
}
function nightProof(v:NineRootView,j:NineNsaRead,op:Parameters<typeof dckaNightSiteEvidence>[0]){
  return dckaNightSiteEvidence(op,j.night.terrain.stage,v.foot.x,v.foot.y,v.foot.z,(x,y)=>{
    const t=readNineTerrain(v.world,'kiln',x,y);
    return t&&t.roof===0&&t.amount===0&&t.kind===FluidKind.NONE?t.word:null;
  });
}
function saltProof(v:NineRootView,j:NineNsaRead,op:Parameters<typeof nineSaltSite>[0]){
  return nineSaltSite(op,j.salt.pair,v.foot.x,v.foot.y,v.foot.z,
    (x,y)=>readNineTerrain(v.world,'salt',x,y),FluidKind.NONE,FluidKind.WATER);
}
function validNow(v:NineRootView,j:NineNsaRead):boolean{
  if(!v.current()||!evidenceMatchesHistory(j,v.history))return false;
  const {archive,kiln,salt}=v.rooms;
  if(!hasNineWorldIdentity(archive.world,'archive')||!hasNineWorldIdentity(kiln.world,'kiln')||
    !hasNineWorldIdentity(salt.world,'salt')||!relayCurrent(archive.world,j)||
    !exact(readNineTerrainState(kiln.world)?.night,j.night.terrain)||
    !exact(readNineTerrainState(salt.world)?.saltDial,j.salt.pair))return false;
  const dryWord=(w:WorldSim,k:'kiln'|'salt',x:number,y:number,word:number|null|undefined)=>{
    const t=readNineTerrain(w,k,x,y);
    return !!t&&t.word===word&&t.roof===0&&t.amount===0&&t.kind===FluidKind.NONE;
  };
  if(![NIGHT_OWN_RACK_SHIFT_STOCK,NIGHT_OWN_RACK_SHIFT_RACK].every(([x,y])=>
    dryWord(kiln.world,'kiln',x,y,dckaExpectedWord('kiln',x,y,null,j.night.terrain.stage))))return false;
  const words=nineSaltPackedWords(j.salt.pair);
  if(!nineSaltDialPositions.every(([x,y],i)=>dryWord(salt.world,'salt',x,y,words[i])))return false;
  const wet=readNineTerrain(salt.world,'salt',...SALT_STORY_WATER.at);
  return !!wet&&wet.word===0x00000014&&wet.roof===0&&wet.amount===SALT_STORY_WATER.amount&&wet.kind===FluidKind.WATER&&v.current();
}
function enabled(v:NineRootView,j:NineNsaRead){
  return (v.operation==='chapter'&&phaseActive(v)||v.operation==='chapter-read'&&phaseIdle(v))&&
    !!stamp(v)&&v.pinOwner()?.current()===true&&v.body.x===v.foot.x&&v.body.y===v.foot.y&&v.body.z===v.foot.z&&
    v.world.physics.groundZAt(v.foot.x,v.foot.y)===v.foot.z&&!v.world.physics.isBlockedAt(v.foot.x,v.foot.y,RADIUS_PLAYER)&&
    validNow(v,j);
}
/** The unified room deliberately uses authored FLV bases. Old isolated
 * Archive has a VOID-base-only dry helper and is not its physical authority.
 * Here the same original witness is read from the physically selected World. */
function archiveLiveNativeSite(v:NineRootView,siteId:ArchiveCaseRelaySite):boolean{
  const w=v.world,{x,y,z}=v.foot,site=archiveCaseRelaySites[siteId],[tx,ty]=site.at;
  if(v.region!=='archive'||!hasNineWorldIdentity(w,'archive')||w.worldSeed!==ARCHIVE_CASE_RELAY_SEED||
    w.sizeCells!==ARCHIVE_CASE_RELAY_SIDE||w.terrainCollision!==true||w.grid.chunks.size!==16||
    w.fluid.width!==64||w.fluid.height!==64||!v.pinOwner()?.current())return false;
  const word=(cx:number,cy:number)=>{
    const old=archiveCaseRelayPackedAt(cx,cy),t=readNineTerrain(w,'archive',cx,cy);
    return old!==null&&t&&t.word===old&&t.roof===0&&!w.grid.poweredAt(cx,cy)&&t.amount===0&&t.kind===FluidKind.NONE?old:null;
  };
  return archiveCaseRelayFoot(x,y,z,word,true)&&w.physics.groundZAt(x,y)===z&&
    !w.physics.isBlockedAt(x,y,RADIUS_PLAYER)&&archiveCaseRelaySiteDistance(siteId,x,y)&&word(tx,ty)!==null&&
    w.grid.objIdAt(tx,ty)===site.obj&&
    !losBlocked(x,y,tx+.5,ty+.5,(cx,cy)=>!archiveCaseRelayLogicalCell(cx,cy)||
      ((cx!==tx||cy!==ty)&&w.physics.isSolidCell(cx,cy)))&&v.current();
}
function archiveLiveSite(v:NineRootView,op:ArchiveCaseRelayOperation){
  return archiveCaseRelaySitesFor(op).find(site=>archiveLiveNativeSite(v,site));
}
function comparisonLive(v:NineRootView,j:NineNsaRead){
  return !j.comparison&&canLeaveArchive(v,j)&&archiveLiveNativeSite(v,'petition')
    ?nineNsaComparisonSources(j):null;
}
function offers(v:NineRootView,section:string):readonly NineOffer[]{
  try{
    const j=journal(v,section);if(!j||!enabled(v,j))return Object.freeze([]);
    const p:string[]=[];
    if(v.region==='kiln')for(const op of nineNightOffers(j)){if(nightProof(v,j,op))p.push('night:'+op);}
    else if(v.region==='salt')for(const op of nineSaltOffers(j)){if(saltProof(v,j,op))p.push('salt:'+op);}
    else if(v.region==='archive'){
      for(const op of archiveCaseRelayOperations)if(nineNsaCanArchiveOp(j,op)&&archiveCaseRelayCanOffer(j.archive.progress,op)&&archiveLiveSite(v,op))p.push('archive:'+op);
      if(comparisonLive(v,j))p.push('archive:compare-night-records');
    }
    return v.current()?Object.freeze(p.map(op=>Object.freeze({op,args:args(op)}))):Object.freeze([]);
  }catch{return Object.freeze([]);}
}
function prepare(v:NineRootView,section:string,input:NineCommand):NinePrepared|null{
  const c=parseNineCommand(input),j=journal(v,section);
  if(!c||!j||v.operation!=='chapter'||!phaseActive(v)||!v.mutationCurrent()||!enabled(v,j)||
     v.history.some(r=>r.ref===c.ref)||!exact(c.args,args(c.op)))return null;
  const id=stamp(v);
  if(!id||v.foot.z!==0||Object.is(v.foot.z,-0))return null;
  const [prefix,op,extra]=c.op.split(':');
  if(extra!==undefined)return null;
  let event:NineNsaEvent,native: NineNativeStage|null=null, relay:Relay|null=null;
  const foot=Object.freeze([v.foot.x,v.foot.y,0] as const);
  if(prefix==='night'&&id.region==='kiln'&&isNineNightOp(op)){
    const p=nineNightOffers(j).includes(op)&&nightProof(v,j,op);
    if(!p)return null;
    event=Object.freeze({kind:'night',ref:c.ref,op,stamp:id,foot:p.foot,markers:p.markers,
      origin:op==='take-crate'?c.ref:j.night.active.find(e=>e.op==='take-crate')?.ref??null});
  }else if(prefix==='salt'&&id.region==='salt'&&isNineSaltOp(op)){
    const next=nineSaltNextPair(j,op),p=next&&saltProof(v,j,op);
    if(!next||!p)return null;
    event=Object.freeze({kind:'salt',ref:c.ref,op,stamp:id,foot,markers:p.markers,basin:p.basin,
      before:nineSaltPackedWords(j.salt.pair),after:nineSaltPackedWords(next)});
  }else if(prefix==='archive'&&id.region==='archive'&&isNineArchiveOp(op)){
    if(op==='compare-night-records'){
      const s=comparisonLive(v,j);if(!s)return null;
      event=Object.freeze({kind:'comparison',ref:c.ref,op,stamp:id,foot,...s});
    }else{
      const site=nineNsaCanArchiveOp(j,op)&&archiveCaseRelayCanOffer(j.archive.progress,op)?archiveLiveSite(v,op):undefined;
      relay=site?stageRelay(v,j,op):null;
      if(!site||!relay)return null;
      const originalSource=op==='read-roster'?CASE_ORIGINALS.roster.source:op==='read-returns'?CASE_ORIGINALS.returns.source:null;
      const observation=op==='relay-read-north'?relay.image?.ends[0]:op==='relay-read-south'?relay.image?.ends[1]:null;
      if(observation===undefined)return null;
      event=Object.freeze({kind:'archive',ref:c.ref,op,stamp:id,proof:Object.freeze({frame:id.frame,tick:id.tick,
        seatRef:id.seatRef,x:foot[0],y:foot[1],z:0 as const,site,originalSource,observation,graph:relay.image})});
    }
  }else return null;
  const next=appendNineNsa(j,event),priorRelay=relay?relayCurrent(v.world,j):null;
  if(!next||relay&&!priorRelay||!v.mutationCurrent())return null;
  if(!exact(j.night.terrain,next.night.terrain)){
    native=v.withChapterTerrainStage(()=>stageNineTerrainTransition(v,{kind:'night-crate',before:j.night.terrain,after:next.night.terrain}));
    if(!native)return null;
  }else if(!exact(j.salt.pair,next.salt.pair)){
    native=v.withChapterTerrainStage(()=>stageNineTerrainTransition(v,{kind:'salt-dial',before:j.salt.pair,after:next.salt.pair}));
    if(!native)return null;
  }
  const receipt=eventReceipt(event),checkpoint=at(v);
  return Object.freeze({next:next.raw,receipt,
    commit(after:NineRootView){
      if(!phaseIdle(after)||!after.current()||after.body!==v.body||after.world!==v.world||after.terrainEpochRef!==v.terrainEpochRef||
        after.frame!==v.frame||after.tick!==v.tick||!exact(at(after),checkpoint)||!exact(after.foot,v.foot)||
        !evidenceMatchesHistory(next,after.history)||priorRelay&&relayCuts.get(v.world)!==priorRelay)return false;
      if(native&&!native.commit())return false;
      if(relay)relayCuts.set(after.world,relay);
      return validNow(after,next);
    },
    rollback(before:NineRootView|null){
      if(native&&!native.rollback())return false;
      return before?phaseIdle(before)&&before.current()&&before.body===v.body&&before.world===v.world&&
        exact(at(before),checkpoint)&&exact(before.foot,v.foot)&&validNow(before,j):
        priorRelay===null||relayCuts.get(v.world)===priorRelay;
    },
  });
}

export const nineNightSaltArchivePort:NineLanePort=Object.freeze({
  lane,initial:s=>emptyNineNsa(scope(s)),validate:(s,sc)=>journal(sc,s)!==null,
  installRoom:bindRelay,resumeRoom:bindRelay,
  validateWorld(v,s){const j=journal(v,s);return !!j&&validNow(v,j);},
  offers,prepare,guide:projectNineNsaGuide,
  allowCross(from,section,leg){
    if(leg.from!=='kiln'&&leg.from!=='archive')return true;
    const j=journal(from,section);
    if(!j||!from.current()||!evidenceMatchesHistory(j,from.history))return false;
    return leg.from==='kiln'?j.night.terrain.stage!=='held':canLeaveArchive(from,j);
  },
  prepareCross(from,_to,section,leg){
    if(leg.from!=='kiln'&&leg.from!=='archive')return undefined;
    const j=journal(from,section);
    if(!phaseActive(from)||!j||!evidenceMatchesHistory(j,from.history))return null;
    // Marking the box is a story fact, not returning the native crate.
    if(leg.from==='kiln'&&j.night.terrain.stage==='held')return null;
    // Early front-court inquiry may leave before investigation or completion.
    if(leg.from==='archive'&&!canLeaveArchive(from,j))return null;
    return undefined;
  },
});
export const readNineNightSaltTerrain=(s:NineScope,section:string)=>{
  const j=journal(s,section);return j?terrainState(j):null;
};

const names:Readonly<Record<`night:${import('../quests/r2_nine_night_salt_archive.ts').NineNightOp}`|
  `salt:${import('../quests/r2_nine_night_salt_archive.ts').NineSaltOp}`|
  `archive:${import('../quests/r2_nine_night_salt_archive.ts').NineArchiveOp}`,string>>=Object.freeze({
  'night:accept-rack':'接原架工单','night:inspect-dark-socket':'亲看暗插槽','night:inspect-well-signs':'亲看井灯双牌',
  'night:take-crate':'从原架取同一空箱','night:mark-crate':'在东边原杆确认箱记','night:deliver-crate':'把同一只箱送回井架',
  'night:confirm-return':'在实架确认归还','night:read-manual':'亲读原手册','night:read-handoff':'亲读原交班册',
  'night:file-story':'按原双册登记','night:return-to-stock':'安全撤回未交箱，原取箱架归位',
  'salt:accept-dials':'接真双塔校哨工单','salt:read-closed-basin':'实看封闭低滩水尺','salt:read-dry-high-bank':'实看高岸干退路',
  'salt:prepare-dials':'回原岸务台准备校哨','salt:send-ring-out':'陆岬实拨发圆环','salt:receive-island-ring':'去岛塔实收同轮圆环',
  'salt:send-triangle-back':'岛塔实拨三角返回','salt:check-headland-reply':'陆岬核同轮三角','salt:read-outbound-original':'亲读陆岬旧派送原簿',
  'salt:read-island-original':'亲读岛塔旧巡哨原联','salt:file-beacon-log':'回岸务台实录两独立原联',
  'archive:open-roster':'请愿台选值班原案','archive:open-returns':'请愿台选交还原案',
  'archive:read-roster':'亲读值班原案','archive:read-returns':'亲读交还原案','archive:file-lead':'按亲读原案存首线索',
  'archive:relay-start':'前庭源台开始真继电试验','archive:relay-read-north':'现场亲读北端',
  'archive:relay-read-south':'现场亲读南端','archive:relay-isolate':'到断点实际分离','archive:relay-select-south':'回源台实切南路',
  'archive:relay-end':'回源台安全断流','archive:relay-abort':'安全停止原试验','archive:relay-sign':'按亲读端子签原记录',
  'archive:compare-night-records':'在请愿台比较夜窑与回页原规矩，不归因',
});
export function nineNsaOfferLabel(op:string):string|null{
  return Object.hasOwn(names,op)?names[op as keyof typeof names]:null;
}

/** This is a read-only contemporary dossier, not a writer or permission.
 * The two missing historical facts are independent author decisions.
 * Private Archive relay outcomes do not restore the public Tide Clock. */
export function readNineNsaCausal(v:NineRootView,section:string){
  try{
    const j=journal(v,section);
    if(!j||!phaseIdle(v)||!validNow(v,j))return null;
    const localNight=j.night.complete?Object.freeze({ref:j.night.active.at(-1)!.ref,
      manual:KILN_ARCHIVE_RECORDS.manual.source,independentCounterfoil:KILN_ARCHIVE_RECORDS.handoff.source}):null;
    const localSalt=j.salt.filedRef?Object.freeze({ref:j.salt.filedRef,
      outbound:SALT_BEACON_STORY_ORIGINALS.outbound.source,island:SALT_BEACON_STORY_ORIGINALS.island.source,
      saltLocalDay:SALT_BEACON_STORY_ORIGINALS.outbound.day}):null;
    const archiveInquiry=j.archive.progress.lead?Object.freeze({choice:j.archive.progress.lead,head:j.archive.head}):null;
    const relativeCompare=j.comparison?Object.freeze({ref:j.comparison.ref,nightFileRef:j.comparison.nightFileRef,
      rosterRef:j.comparison.rosterRef,outcome:'different-local-handoff-rules' as const}):null;
    const supply=readNineSupplyHandoff(v,v.history),splitShift=readNineWindCloudHandoff(v,v.history);
    return v.current()?Object.freeze({
      supply,splitShift,localNight,localSalt,archiveInquiry,relativeCompare,localRelaySigned:j.archive.progress.trial?.signed===true,
      missingHistoricalEvidence:Object.freeze(['central-order-not-installed','kiln-salt-same-event-not-proven'] as const),
      formalCaseClosure:'hold' as const,publicTideClockChanged:false as const,publicAccessChanged:false as const,
    }):null;
  }catch{return null;}
}

function projectNineNsaGuide(v:NineRootView,section:string):readonly string[]{
  if(v.region!=='kiln'&&v.region!=='salt'&&v.region!=='archive')return Object.freeze([]);
  const q=readNineNsaCausal(v,section),j=journal(v,section);
  if(!j||!q)return Object.freeze([]);
  if(v.region==='kiln'){
    if(j.night.terrain.stage==='held')return Object.freeze(['同一只空箱仍在手上。先送回原井架，或到原取箱架归位再出夜窑。']);
    return Object.freeze([q.localNight?'原箱已归架，原手册和独立交班册均已亲读；去潮盐或回页须到真实门脚。':
      '可做原井架工单，也可先走 K9 货道去回页前庭调查，不必等其他支线。']);
  }
  if(v.region==='salt')return Object.freeze([q.localSalt?'两份独立原联已在原岸务台实录；只证潮盐自己的本地一轮。':
    j.salt.mechanics.length===8?'双塔实拨已经返回原号；分别亲读陆岬旧簿和岛塔旧联，再回岸务台。':
    '先查低滩水尺及高岸退路，再亲自往返陆岬与岛塔拨盘；可以沿 T1 原路退回。']);
  return Object.freeze([
    q.archiveInquiry?'本人前庭案已存首线索，可先沿原货道返回。':'前庭可先开案；没带支线证据也能亲读原页。',
    (q.supply?'供应：原批实收已归档。':'供应：待原批实收及河原返条。')+
      (q.splitShift?' 班次：同一封信已实际回交。':' 班次：待同一封信在两站实答并回交。'),
    q.relativeCompare?(q.localSalt?'两份原规矩确有不同；本人已亲读夜窑原册与潮盐原联。':'两份原规矩确有不同；本人已核夜窑原册，潮盐原联尚待亲读。'):'局部原案和现代继电成果可分别记录，不代其他地区证据。',
    '中央原令与夜窑、潮盐同一事件仍缺独立证据；正式结案未开放。',
  ]);
}

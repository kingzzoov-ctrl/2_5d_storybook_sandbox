/** The selected nine-region edition's Night/Salt/Archive evidence fold.
 * It shares old authored facts and reducers, never their old room/visit
 * authorities. Only the selected File can append a native witness. */
import {
  type ArchiveCaseRelayJournal, type ArchiveCaseRelayJournalScope,
  appendArchiveCaseRelayJournal, emptyArchiveCaseRelayJournal, parseArchiveCaseRelayJournal,
} from '../db/r2_original_archive_case_relay_journal.ts';
import {
  archiveCaseRelayDigest, archiveCaseRelayKeys, archiveCaseRelayUuid, archiveCaseRelayScalar,
  archiveCaseRelayOperations, type ArchiveCaseRelayOperation, type ArchiveCaseRelayEvidence,
} from './r2_original_archive_case_relay_story.ts';
import {
  isR2NightOldAction, r2NightOldActionFact, reduceR2NightOldStory, type R2NightOldAction,
} from './r2_original_night_rack_shift_story.ts';
import { dckaExpectedWord,dckaNightSiteEvidence } from '../world/r2_dawn_creek_kiln_archive_layout.ts';
import type { NightOwnRackShiftStage } from '../world/r2_night_own_rack_shift_layout.ts';
import {
  originalSaltBeaconNextMechanicalOperations, isOriginalSaltBeaconMechanicalOperation,
  type OriginalSaltBeaconMechanicalOperation, type OriginalSaltBeaconPair, type OriginalSaltBeaconPackedWords,
} from '../db/r2_original_salt_beacon_mechanical_journal.ts';
import {
  buildSaltTideBeaconStoryScene, SALT_BEACON_STORY_ORIGINALS, SALT_BEACON_STORY_SITES, SALT_STORY_WATER,
} from '../world/chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_SITES } from '../world/chapters/salt_tide_strait_scene.ts';
import { KILN_ARCHIVE_RECORDS } from '../world/chapters/night_kiln_scene.ts';
import { CASE_ORIGINALS } from '../world/chapters/kiln_archive_case_scene.ts';
import { archiveCaseRelayFoot,archiveCaseRelayPackedAt,archiveCaseRelaySiteDistance } from '../world/r2_archive_own_case_relay_layout.ts';
import { BaseFluid, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { losBlocked } from '../world/vision.ts';
import type { FluidKind } from '../world/fluid.ts';

import { parseNineCheckpoint } from '../db/r2_nine_region_contract.ts';

const version='nine-night-salt-archive@1';
const maxEvents=1024,maxSection=2_000_000,maxNightEvents=128,maxNightReleases=48,maxCaseRestarts=48,maxCaseSelections=64;
type Foot=readonly [number,number,0];
type Marker=readonly [number,number,number,0];
export type NineNsaRegion='kiln'|'salt'|'archive';
export type NineNightOp=R2NightOldAction|'return-to-stock';
export type NineSaltArchiveOp='read-outbound-original'|'read-island-original'|'file-beacon-log';
export type NineSaltOp=OriginalSaltBeaconMechanicalOperation|NineSaltArchiveOp;
export type NineArchiveOp=ArchiveCaseRelayOperation|'compare-night-records';
export type NineNightTerrain=Readonly<{stage:NightOwnRackShiftStage;stockChanges:number;rackChanges:number}>;
type Scope=ArchiveCaseRelayJournalScope&Readonly<{bindingDigest:string;editionScope:string}>;
export type NineNsaStamp=Readonly<{region:NineNsaRegion;visit:number;writerGeneration:number;bodyRef:string;terrainEpochRef:string;
  inboundSeam:string;crossingRef:string;checkpoint:string;frame:number;tick:number;seatRef:string;attemptEpoch:string}>;
type NightEvent=Readonly<{kind:'night';ref:string;op:NineNightOp;stamp:NineNsaStamp;foot:Foot;markers:readonly Marker[];origin:string|null}>;
type SaltEvent=Readonly<{kind:'salt';ref:string;op:NineSaltOp;stamp:NineNsaStamp;foot:Foot;markers:readonly Marker[];
  basin:readonly [number,number,number,number]|null;before:OriginalSaltBeaconPackedWords;after:OriginalSaltBeaconPackedWords}>;
type ArchiveEvent=Readonly<{kind:'archive';ref:string;op:ArchiveCaseRelayOperation;stamp:NineNsaStamp;proof:ArchiveCaseRelayEvidence}>;
type ComparisonEvent=Readonly<{kind:'comparison';ref:string;op:'compare-night-records';stamp:NineNsaStamp;foot:Foot;
  nightFileRef:string;manualRef:string;handoffRef:string;rosterRef:string;leadRef:string;signRef:string;archiveHead:string}>;
export type NineNsaEvent=NightEvent|SaltEvent|ArchiveEvent|ComparisonEvent;
type NightProgress=NonNullable<ReturnType<typeof reduceR2NightOldStory>>;
export type NineNsaRead=Readonly<{scope:Scope;raw:string;events:readonly NineNsaEvent[];
  night:Readonly<{active:readonly NightEvent[];progress:NightProgress;terrain:NineNightTerrain;complete:boolean}>;
  salt:Readonly<{events:readonly SaltEvent[];mechanics:readonly SaltEvent[];pair:OriginalSaltBeaconPair;filedRef:string|null}>;
  archive:ArchiveCaseRelayJournal;comparison:ComparisonEvent|null}>;

const n=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&!Object.is(x,-0);
const tick=(x:unknown):x is number=>n(x)&&x<=0xffffffff;
const f=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&!Object.is(x,-0);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export const isNineNightOp=(x:unknown):x is NineNightOp=>x==='return-to-stock'||isR2NightOldAction(x);
export const isNineSaltArchiveOp=(x:unknown):x is NineSaltArchiveOp=>x==='read-outbound-original'||x==='read-island-original'||x==='file-beacon-log';
export const isNineSaltOp=(x:unknown):x is NineSaltOp=>isOriginalSaltBeaconMechanicalOperation(x)||isNineSaltArchiveOp(x);
export const isNineArchiveOp=(x:unknown):x is NineArchiveOp=>x==='compare-night-records'||archiveCaseRelayOperations.some(op=>op===x);
const scopeImage=(s:Scope)=>[s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.installation,s.bindingDigest,s.editionScope] as const;
const encode=(s:Scope,events:readonly NineNsaEvent[])=>JSON.stringify([version,scopeImage(s),events]);
export const emptyNineNsa=(scope:Scope)=>encode(scope,[]);
const nightSeams=new Set(['kiln-out','archive-back','salt-bridge-to-k8']);
const saltSeams=new Set(['salt-bridge-to-t1']);
const archiveSeams=new Set(['archive-out']);
export function nineNsaSeamAllowed(region:NineNsaRegion,seam:string):boolean{
  return (region==='kiln'?nightSeams:region==='salt'?saltSeams:archiveSeams).has(seam);
}
const stampKeys=['region','visit','writerGeneration','bodyRef','terrainEpochRef','inboundSeam','crossingRef','checkpoint','frame','tick','seatRef','attemptEpoch'] as const;
function stamp(v:unknown,region:NineNsaRegion):NineNsaStamp|null{
  if(!archiveCaseRelayKeys(v,stampKeys)||v.region!==region||!n(v.visit)||v.visit===0||!n(v.writerGeneration)||
    !archiveCaseRelayScalar(v.bodyRef)||!archiveCaseRelayScalar(v.terrainEpochRef)||typeof v.inboundSeam!=='string'||
    !nineNsaSeamAllowed(region,v.inboundSeam)||!archiveCaseRelayUuid(v.crossingRef)||!archiveCaseRelayUuid(v.seatRef)||!archiveCaseRelayUuid(v.attemptEpoch)||
    !tick(v.frame)||v.tick!==v.frame||typeof v.checkpoint!=='string'||
    !parseNineCheckpoint({region,visit:v.visit,writerGeneration:v.writerGeneration,bodyRef:v.bodyRef,
      inboundSeam:v.inboundSeam,inboundRef:v.crossingRef,checkpoint:v.checkpoint}))return null;
  return Object.freeze({region,visit:v.visit,writerGeneration:v.writerGeneration,bodyRef:v.bodyRef,terrainEpochRef:v.terrainEpochRef,
    inboundSeam:v.inboundSeam,crossingRef:v.crossingRef,checkpoint:v.checkpoint,frame:v.frame,tick:v.frame,seatRef:v.seatRef,attemptEpoch:v.attemptEpoch});
}
const foot=(p:unknown):Foot|null=>Array.isArray(p)&&p.length===3&&f(p[0])&&f(p[1])&&p[2]===0&&!Object.is(p[2],-0)?
  Object.freeze([p[0],p[1],0] as const):null;
function eventFoot(e:NineNsaEvent):Foot{
  return e.kind==='archive'?[e.proof.x,e.proof.y,e.proof.z]:e.foot;
}
export function nineNightOffers(j:NineNsaRead):readonly NineNightOp[]{
  if(j.night.complete)return Object.freeze([]);
  // Reserve the original safe return even after repeated voluntary retries.
  const attempted=j.events.filter(e=>e.kind==='night');
  const allowTake=attempted.length<maxNightEvents-12&&attempted.filter(e=>e.op==='return-to-stock').length<maxNightReleases;
  const ops=j.night.progress.operations.filter(op=>op!=='take-crate'||allowTake);
  return j.night.terrain.stage==='held'
    ? Object.freeze([...ops,'return-to-stock' as const]):Object.freeze(ops);
}
const saltArchiveOps=Object.freeze(['read-outbound-original','read-island-original','file-beacon-log'] as const);
export function nineSaltOffers(j:NineNsaRead):readonly NineSaltOp[]{
  const mechanics=j.salt.mechanics;
  if(mechanics.length<8)return originalSaltBeaconNextMechanicalOperations(mechanics.flatMap(e=>
    isOriginalSaltBeaconMechanicalOperation(e.op)?[{operation:e.op}]:[]));
  if(j.salt.filedRef)return Object.freeze([]);
  const read=saltArchiveOps.slice(0,2).filter(op=>!j.salt.events.some(e=>e.op===op));
  return read.length?Object.freeze(read):Object.freeze(['file-beacon-log'] as const);
}
const saltPairs:readonly OriginalSaltBeaconPair[]=Object.freeze(([
  [0,0],[0,0],[0,0],[0,0],[0,0],[1,0],[1,1],[1,2],[3,2],
] as const).map(p=>Object.freeze(p)));
const dial=0x01930085;
export const nineSaltDialPositions=Object.freeze([SALT_BEACON_STORY_SITES.headDials[0]!,SALT_BEACON_STORY_SITES.islandDials[0]!,
  ...SALT_BEACON_STORY_SITES.headDials.slice(1),...SALT_BEACON_STORY_SITES.islandDials.slice(1)]);
export function nineSaltPackedWords(p:OriginalSaltBeaconPair):OriginalSaltBeaconPackedWords{
  return Object.freeze([(dial|(p[0]<<30))>>>0,(dial|(p[1]<<30))>>>0,dial,dial,dial,dial] as const);
}
export function nineSaltNextPair(j:NineNsaRead,op:NineSaltOp):OriginalSaltBeaconPair|null{
  if(!nineSaltOffers(j).includes(op))return null;
  return isNineSaltArchiveOp(op)?j.salt.pair:saltPairs[j.salt.mechanics.length+1]??null;
}
const notice=SALT_TIDE_SITES.notice.at;
const gauge=Object.freeze([SALT_STORY_WATER.at[0],SALT_STORY_WATER.at[1],0x00000014,SALT_STORY_WATER.amount] as const);
type Point=readonly [number,number];
let saltScene:ReturnType<typeof buildSaltTideBeaconStoryScene>|undefined;
const author=()=>saltScene??=buildSaltTideBeaconStoryScene();
function originalSaltTile(x:number,y:number){
  const a=author();return x>=0&&y>=0&&x<a.width&&y<a.height?a.tiles[y*a.engineSize+x]:undefined;
}
function saltSite(op:NineSaltOp):Readonly<{points:readonly Point[];reach:number}>{
  switch(op){
    case 'read-outbound-original':return {points:[SALT_BEACON_STORY_SITES.outboundArchive],reach:1.7};
    case 'read-island-original':return {points:[SALT_BEACON_STORY_SITES.islandArchive],reach:1.7};
    case 'read-closed-basin':return {points:[[31,45]],reach:2.35};
    case 'read-dry-high-bank':return {points:[[47,21]],reach:2.35};
    case 'send-ring-out':case 'check-headland-reply':return {points:[[65,20],[64,22]],reach:2.35};
    case 'receive-island-ring':case 'send-triangle-back':return {points:[[89,37],[87,39]],reach:2.35};
    case 'accept-dials':case 'prepare-dials':case 'file-beacon-log':return {points:[notice],reach:2.35};
  }
}
type SaltTile=Readonly<{word:number;roof:number;amount:number;kind:FluidKind}>;
export function nineSaltSite(op:NineSaltOp,pair:OriginalSaltBeaconPair,x:number,y:number,z:number,
    read?:(cx:number,cy:number)=>SaltTile|null,noneKind?:FluidKind,waterKind?:FluidKind){
  if(!f(x)||!f(y)||z!==0||Object.is(z,-0))return null;
  const s=saltSite(op),words=nineSaltPackedWords(pair),r=RADIUS_PLAYER;
  const center=originalSaltTile(Math.floor(x),Math.floor(y));
  if(!center||center.obj!==0)return null;
  const dry=(cx:number,cy:number)=>{
    const old=originalSaltTile(cx,cy);
    if(!old||old.elev!==Elevation.GROUND||old.base!==BaseFluid.GRASS||old.floor!==2||isSolidObj(old.obj))return false;
    if(!read)return true;
    const now=read(cx,cy),i=nineSaltDialPositions.findIndex(([a,b])=>a===cx&&b===cy);
    const packed=i<0?packTile(old)>>>0:words[i];
    return !!now&&now.word===packed&&now.roof===0&&now.amount===0&&now.kind===noneKind;
  };
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);cy++)for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);cx++){
    if(Math.hypot(x-Math.min(Math.max(x,cx),cx+1),y-Math.min(Math.max(y,cy),cy+1))<r&&!dry(cx,cy))return null;
  }
  const markers:Marker[]=[];
  for(const [mx,my] of s.points){
    const m=originalSaltTile(mx,my),i=nineSaltDialPositions.findIndex(([a,b])=>a===mx&&b===my);
    if(!m||Math.hypot(x-mx-.5,y-my-.5)>s.reach||losBlocked(x,y,mx+.5,my+.5,(cx,cy)=>{
      if(cx===mx&&cy===my)return false;
      const a=originalSaltTile(cx,cy),v=read?.(cx,cy);
      return !a||isSolidObj(a.obj)||!!read&&(!v||isSolidObj(unpackTile(v.word).obj));
    }))return null;
    const packed=i<0?packTile(m)>>>0:words[i];
    if(packed===undefined)return null;
    if(read){
      const v=read(mx,my);
      if(!v||v.word!==packed||v.roof!==0||v.amount!==0||v.kind!==noneKind)return null;
    }
    markers.push(Object.freeze([mx,my,packed,0] as const));
  }
  if(read){
    const v=read(gauge[0],gauge[1]);
    if(!v||v.word!==gauge[2]||v.roof!==0||v.amount!==gauge[3]||v.kind!==waterKind||
       !nineSaltDialPositions.every(([cx,cy],i)=>{
         const d=read(cx,cy);return !!d&&d.word===words[i]&&d.roof===0&&d.amount===0&&d.kind===noneKind;
       }))return null;
  }
  return Object.freeze({markers:Object.freeze(markers),basin:op==='read-closed-basin'?gauge:null});
}
export function nineNsaCanArchiveOp(j:NineNsaRead,op:ArchiveCaseRelayOperation):boolean{
  const prefix=j.archive.entries;
  // These bounds leave space for stopping an energized apparatus; they do
  // not turn an incomplete inquiry into a completed chapter.
  return op==='relay-start'?prefix.filter(e=>e.command.op==='relay-start').length<maxCaseRestarts:
    op==='open-roster'||op==='open-returns'?prefix.filter(e=>e.command.op==='open-roster'||e.command.op==='open-returns').length<maxCaseSelections:true;
}
const baseNight=Object.freeze({stage:'stock',stockChanges:0,rackChanges:0} as const);
const validSaltOriginals=()=>String(SALT_BEACON_STORY_ORIGINALS.outbound.source)!==String(SALT_BEACON_STORY_ORIGINALS.island.source)&&
  String(SALT_BEACON_STORY_ORIGINALS.outbound.version)!==String(SALT_BEACON_STORY_ORIGINALS.island.version)&&
  SALT_BEACON_STORY_ORIGINALS.outbound.day===SALT_BEACON_STORY_ORIGINALS.island.day;
export function nineNsaComparisonSources(j:NineNsaRead){
  const night=j.night.active.at(-1),manual=j.night.active.find(e=>e.op==='read-manual'),handoff=j.night.active.find(e=>e.op==='read-handoff');
  const roster=j.archive.entries.find(e=>e.command.op==='read-roster'),lead=j.archive.entries.find(e=>e.command.op==='file-lead'),
    sign=j.archive.entries.find(e=>e.command.op==='relay-sign');
  if(!j.night.complete||night?.op!=='file-story'||!manual||!handoff||!j.archive.progress.complete||
    !roster||roster.evidence.originalSource!==CASE_ORIGINALS.roster.source||!lead||!sign||
    KILN_ARCHIVE_RECORDS.manual.version!==KILN_ARCHIVE_RECORDS.handoff.confirms)return null;
  return Object.freeze({nightFileRef:night.ref,manualRef:manual.ref,handoffRef:handoff.ref,rosterRef:roster.command.ref,
    leadRef:lead.command.ref,signRef:sign.command.ref,archiveHead:j.archive.head});
}

export function readNineNsa(scope:Scope,raw:unknown):NineNsaRead|null{
  if(typeof raw!=='string'||raw.length>maxSection)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!Array.isArray(v)||v.length!==3||v[0]!==version||!same(v[1],scopeImage(scope))||
      !Array.isArray(v[2])||v[2].length>maxEvents)return null;
    const events:NineNsaEvent[]=[],known=new Set<string>(),recent=new Map<NineNsaRegion,NineNsaEvent>();
    let active:NightEvent[]=[],terrain:NineNightTerrain=baseNight,progress=reduceR2NightOldStory([])!;
    let archive=parseArchiveCaseRelayJournal(scope,emptyArchiveCaseRelayJournal(scope))!,comparison:ComparisonEvent|null=null;
    const salt:SaltEvent[]=[],mechanics:SaltEvent[]=[];
    let pair=saltPairs[0]!,filedRef:string|null=null;
    const view=():NineNsaRead=>({scope,raw,events,night:{active,progress,terrain,
      complete:active.at(-1)?.op==='file-story'&&terrain.stage==='rack'&&!!progress.manual&&!!progress.handoff&&progress.returnConfirmed},
      salt:{events:salt,mechanics,pair,filedRef},archive,comparison});
    for(const item of v[2] as unknown[]){
      if(!item||typeof item!=='object')return null;
      const e=item as Record<string,unknown>;
      const k=e.kind,region=k==='night'?'kiln':k==='salt'?'salt':k==='archive'||k==='comparison'?'archive':null;
      if(!region||!archiveCaseRelayUuid(e.ref)||known.has(e.ref))return null;
      const id=stamp(e.stamp,region);
      if(!id||id.attemptEpoch===e.ref||id.crossingRef===e.ref)return null;
      const prev=events.at(-1)?.stamp,old=recent.get(region);
      if(prev&&(prev.visit>id.visit||prev.writerGeneration>id.writerGeneration||
        prev.visit===id.visit&&(prev.region!==id.region||prev.inboundSeam!==id.inboundSeam||prev.crossingRef!==id.crossingRef))||
        old&&old.stamp.frame>id.frame)return null;
      let event:NineNsaEvent;
      if(k==='night'){
        const op=e.op, p=foot(e.foot);
        if(!isNineNightOp(op)||!p||!nineNightOffers(view()).includes(op))return null;
        const proved=dckaNightSiteEvidence(op,terrain.stage,p[0],p[1],p[2],(x,y)=>dckaExpectedWord('kiln',x,y,null,terrain.stage));
        const taken=active.find(a=>a.op==='take-crate');
        const origin=op==='take-crate'?e.ref:taken?.ref??null;
        if(!proved||!same(e.markers,proved.markers)||e.origin!==origin)return null;
        event=Object.freeze({kind:'night',ref:e.ref,op,stamp:id,foot:proved.foot,markers:proved.markers,origin});
        if(op==='return-to-stock'){
          if(!taken)return null;
          active=active.slice(0,active.indexOf(taken));
          terrain=Object.freeze({...terrain,stage:'stock',stockChanges:terrain.stockChanges+1});
        }else{
          active.push(event);
          if(op==='take-crate')terrain=Object.freeze({...terrain,stage:'held',stockChanges:terrain.stockChanges+1});
          if(op==='deliver-crate')terrain=Object.freeze({...terrain,stage:'rack',rackChanges:terrain.rackChanges+1});
        }
        const next=reduceR2NightOldStory(active.map(a=>a.op==='return-to-stock'?null:r2NightOldActionFact(a.op)));
        if(!next||(next.crateState==='checked'?'held':next.crateState)!==terrain.stage)return null;
        progress=next;
      }else if(k==='salt'){
        const op=e.op,p=foot(e.foot);
        if(!isNineSaltOp(op)||!p)return null;
        const target=nineSaltNextPair(view(),op),proof=target&&nineSaltSite(op,pair,p[0],p[1],p[2]);
        if(!target||!proof||!same(e.markers,proof.markers)||!same(e.basin,proof.basin)||
          op==='file-beacon-log'&&!validSaltOriginals())return null;
        const before=nineSaltPackedWords(pair),after=nineSaltPackedWords(target);
        if(!same(e.before,before)||!same(e.after,after))return null;
        event=Object.freeze({kind:'salt',ref:e.ref,op,stamp:id,foot:p,markers:proof.markers,basin:proof.basin,before,after});
        salt.push(event);
        if(!isNineSaltArchiveOp(op))mechanics.push(event);
        if(op==='file-beacon-log')filedRef=e.ref;
        pair=target;
      }else if(k==='archive'){
        if(!isNineArchiveOp(e.op)||e.op==='compare-night-records'||!nineNsaCanArchiveOp(view(),e.op)||!e.proof||typeof e.proof!=='object')return null;
        const proof=e.proof as ArchiveCaseRelayEvidence,op=e.op;
        if(proof.frame!==id.frame||proof.tick!==id.tick||proof.seatRef!==id.seatRef)return null;
        const next=appendArchiveCaseRelayJournal(scope,archive,{op,ref:e.ref,attemptEpoch:id.attemptEpoch},proof);
        const witness=next?.journal.entries.at(-1)?.evidence;
        if(!next||!witness)return null;
        event=Object.freeze({kind:'archive',ref:e.ref,op,stamp:id,proof:witness});
        archive=next.journal;
      }else{
        const src=nineNsaComparisonSources(view()),p=foot(e.foot);
        if(comparison||e.op!=='compare-night-records'||!src||!p||
          !archiveCaseRelayFoot(p[0],p[1],p[2],archiveCaseRelayPackedAt,true)||
          !archiveCaseRelaySiteDistance('petition',p[0],p[1]))return null;
        event=Object.freeze({kind:'comparison',ref:e.ref,op:'compare-night-records',stamp:id,foot:p,...src});
        comparison=event;
      }
      if(!same(e,event)||old&&id.visit===old.stamp.visit&&id.frame===old.stamp.frame&&
        !same(eventFoot(old),eventFoot(event)))return null;
      events.push(event);known.add(event.ref);recent.set(region,event);
    }
    if(encode(scope,events)!==raw)return null;
    const j=view();
    return Object.freeze({...j,events:Object.freeze(events),night:Object.freeze({...j.night,active:Object.freeze(active)}),
      salt:Object.freeze({...j.salt,events:Object.freeze(salt),mechanics:Object.freeze(mechanics)})});
  }catch{return null;}
}
export function appendNineNsa(j:NineNsaRead,e:NineNsaEvent):NineNsaRead|null{
  return readNineNsa(j.scope,encode(j.scope,[...j.events,e]));
}
export const nineNsaEvidenceDigest=(j:NineNsaRead)=>archiveCaseRelayDigest(j.raw);

/** Nine-region file's supply business ledger. This file never obtains a writer.
 * Only the isolated File's actual tx owner may use the CAS predicate. */
import {DAWN_TWO_WATERLINE_JOURNAL_EMPTY_BODY,parseDawnTwoWaterlineJournal,hasDawnTwoWaterlineJournalFrameBound}
  from './r2_dawn_two_waterline_journal.ts';
import {DAWN_POSTAL_EMPTY_BODY,parseDawnPostalJournal,hasDawnPostalFirstCurtain} from './r2_dawn_postal_shift_journal.ts';
import {DAWN_BOOKMARK_EMPTY_BODY,parseDawnBookmarkJournal,hasDawnBookmarkPrerequisites,dawnBookmarkSiteRef}
  from './r2_dawn_return_bookmark_journal.ts';
import {readDawnWestRoundtripPrior} from './r2_dawn_west_roundtrip_journal.ts';
import {parseCreekOrchardChapterJournal,projectCreekOrchardChapterCompletion} from './r2_dawn_creek_orchard_chapter_ledger.ts';
import {archiveCaseRelayHex,archiveCaseRelayKeys,archiveCaseRelayScalar,archiveCaseRelayUuid}
  from '../quests/r2_original_archive_case_relay_story.ts';
import {parseCreekOrchardChapterCommand,isCreekOrchardNativeBeaverAction} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {DAWN_TOWN_TWO_WATERLINES} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import {createHash} from 'node:crypto';
import {parseDcosBusinessCommand,type DcosBusinessCommand,type DcosBusinessReceipt}
  from '../../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts';
import {advanceDcosOrchard,advanceDcosSugar,dcosFrame,dcosOrchardBag,emptyDcosOrchard,emptyDcosSugar,isDcosOrchardAction,
  isDcosSugarAction,isDcosFreightLocal,readDcosSupplyEvidence,type DcosSupplyEvidence} from '../quests/r2_dcos_supply_business.ts';

export const DCOS_BUSINESS_VERSION='nine-supply-owned-business@1';
export type DcosBusinessScope=Readonly<{worldSaveId:string;saveEpoch:string;ownerId:string;installation:string;
  dawnRoomId:string;creekRoomId:string;orchardRoomId:string;ferryRoomId:string;sugarRoomId:string}>;
export type DcosDawnRegistry=Readonly<{dawnTerrainEpochRef:string;dispatch:string;relay:string}>;
export type DcosInternalBusinessCommand=Readonly<{op:'native-beaver-pick'|'native-beaver-deposit'|'native-beaver-home';ref:string;attemptEpoch:string}>;
export type DcosAnyBusinessCommand=DcosBusinessCommand|DcosInternalBusinessCommand;
type Region='dawn'|'creek'|'orchard'|'sugar';
const regions=Object.freeze({'dawn-work':'dawn','creek-work':'creek','orchard-work':'orchard',
  'sugar-work':'sugar','orchard-receipt':'orchard'} as const);
export type NineSupplyStage=keyof typeof regions;
export type NineSupplyCut=Readonly<{visit:number;writerGeneration:number;stage:NineSupplyStage;inboundRef:string|null}>;
export type NineSupplyReceipt=Omit<DcosBusinessReceipt,'visit'>&Readonly<{visit:number}>;
const validVisit=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
export function readNineSupplyCut(x:unknown):NineSupplyCut|null{
  if(!archiveCaseRelayKeys(x,['visit','writerGeneration','stage','inboundRef'])||
     !validVisit(x.visit)||!validVisit(x.writerGeneration)||typeof x.stage!=='string'||!Object.hasOwn(regions,x.stage))return null;
  const stage=x.stage as NineSupplyStage;
  if(stage==='dawn-work'?x.visit!==0||x.inboundRef!==null:x.visit===0||!archiveCaseRelayUuid(x.inboundRef))return null;
  return Object.freeze({visit:x.visit,writerGeneration:x.writerGeneration,stage,inboundRef:x.inboundRef as string|null});
}
type RecordEntry=Readonly<{command:DcosAnyBusinessCommand;frame:number;cut:NineSupplyCut;digest:string}>;
const roomKeys=['dawnRoomId','creekRoomId','orchardRoomId','ferryRoomId','sugarRoomId'] as const;
const scopeKeys=['worldSaveId','saveEpoch','ownerId','installation',...roomKeys] as const;
const keys=['version','registry','curtain','postal','bookmark','chapter','supply','records'] as const;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const seal=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const dcosBusinessScopeText=(s:DcosBusinessScope)=>JSON.stringify(scopeKeys.map(k=>s[k]));
export const dcosCreekScope=(s:DcosBusinessScope)=>Object.freeze({worldSaveId:s.worldSaveId,saveEpoch:s.saveEpoch,
  ownerId:s.ownerId,installation:s.installation,creekRoomId:s.creekRoomId});
function registry(v:unknown):DcosDawnRegistry|null{
  if(!archiveCaseRelayKeys(v,['dawnTerrainEpochRef','dispatch','relay'])||!archiveCaseRelayHex(v.dawnTerrainEpochRef)||
     !archiveCaseRelayUuid(v.dispatch)||!archiveCaseRelayUuid(v.relay)||v.dispatch===v.relay)return null;
  return Object.freeze({dawnTerrainEpochRef:v.dawnTerrainEpochRef,dispatch:v.dispatch,relay:v.relay});
}
export function parseDcosAnyBusinessCommand(v:unknown):DcosAnyBusinessCommand|null{
  const c=parseDcosBusinessCommand(v);
  if(c)return c;
  if(!archiveCaseRelayKeys(v,['op','ref','attemptEpoch'])||!isCreekOrchardNativeBeaverAction(v.op))return null;
  const d=parseCreekOrchardChapterCommand({action:v.op,ref:v.ref,attemptEpoch:v.attemptEpoch});
  return d&&isCreekOrchardNativeBeaverAction(d.action)?Object.freeze({op:d.action,ref:d.ref,attemptEpoch:d.attemptEpoch}):null;
}
export function emptyDcosBusiness(scope:DcosBusinessScope,seed:DcosDawnRegistry):string|null{
  const r=registry(seed);
  return r&&scopeKeys.every(k=>archiveCaseRelayScalar(scope[k]))?JSON.stringify({version:DCOS_BUSINESS_VERSION,registry:r,
    curtain:DAWN_TWO_WATERLINE_JOURNAL_EMPTY_BODY,postal:DAWN_POSTAL_EMPTY_BODY,bookmark:DAWN_BOOKMARK_EMPTY_BODY,
    chapter:'[]',supply:[],records:[]}):null;
}
type Source=Readonly<{op:string;ref:string;attemptEpoch:string;frame:number;cut:NineSupplyCut;value:unknown;choice?:unknown;command?:DcosBusinessCommand}>;
const inputMatches=(c:DcosAnyBusinessCommand,s:Source)=>{
  if(c.op!==s.op||c.ref!==s.ref||c.attemptEpoch!==s.attemptEpoch)return false;
  if(s.command)return same(c,s.command);
  return c.op==='report-at-office'?'aWet' in c&&'bWet' in c&&same([c.aWet,c.bWet],s.choice):s.choice===undefined;
};
const evidenceDigest=(s:Source)=>seal(['nine-supply-source@1',s.cut,s.op,s.value]);
const sourceRef=(line:'A'|'B')=>{const [x,y]=DAWN_TOWN_TWO_WATERLINES[line].cell;return line+':'+x+':'+y;};
type SupplyRow=Readonly<{command:DcosBusinessCommand;cut:NineSupplyCut;evidence:DcosSupplyEvidence}>;
function parsed(scope:DcosBusinessScope,raw:unknown){
  try{
    if(!scopeKeys.every(k=>archiveCaseRelayScalar(scope[k]))||new Set(roomKeys.map(k=>scope[k])).size!==5||
       typeof raw!=='string'||raw.length>17_000_000)return null;
    const q:unknown=JSON.parse(raw);
    if(!archiveCaseRelayKeys(q,keys)||q.version!==DCOS_BUSINESS_VERSION||!Array.isArray(q.records)||q.records.length>16768||
       !Array.isArray(q.supply)||q.supply.length>192)return null;
    const reg=registry(q.registry),curtain=parseDawnTwoWaterlineJournal(q.curtain),postal=parseDawnPostalJournal(q.postal),
      bookmark=parseDawnBookmarkJournal(q.bookmark),ownerFileKey=dcosBusinessScopeText(scope),
      chapterImage=parseCreekOrchardChapterJournal(dcosCreekScope(scope),q.chapter);
    if(!reg||!curtain||curtain.pending!==null||!postal||postal.pending!==null||!bookmark||bookmark.pending!==null||
       !chapterImage||typeof q.curtain!=='string'||typeof q.postal!=='string'||typeof q.bookmark!=='string'||typeof q.chapter!=='string')return null;
    const epoch=reg.dawnTerrainEpochRef,stations=Object.freeze({office:'dawn-postal-office:'+epoch,dispatch:reg.dispatch,relay:reg.relay});
    const bound={frame:0xffffffff,tick:0xffffffff,terrainEpochRef:epoch,dispatchStationRef:reg.dispatch,relayStationRef:reg.relay};
    if(!hasDawnTwoWaterlineJournalFrameBound(curtain,bound.frame,bound.tick)||
       !hasDawnPostalFirstCurtain(postal,q.curtain,bound.frame,bound.tick)||
       !hasDawnBookmarkPrerequisites(bookmark,q.curtain,q.postal,bound)||
       [curtain.a,curtain.b,curtain.office].some(e=>e&&(e.terrainEpochRef!==epoch||
         e.action!=='report-at-office'&&e.sourceRef!==sourceRef(e.line)))||
       postal.events.some(e=>e.terrainEpochRef!==epoch||e.stationRef!==stations[e.station])||
       [bookmark.lamp,bookmark.bookmark].some(e=>e&&(e.terrainEpochRef!==epoch||e.siteRef!==dawnBookmarkSiteRef(epoch,e.site))))return null;
    const prior=readDawnWestRoundtripPrior(q.curtain,q.postal,q.bookmark,bound),chapter=projectCreekOrchardChapterCompletion(chapterImage);
    if((bookmark.bookmark!==null)!==(prior!==null)||chapterImage.receipts.length>0&&!prior||q.supply.length>0&&!chapter)return null;
    const sources=new Map<string,Source>();let duplicate=false;
    const put=(v:Source)=>{if(sources.has(v.ref))duplicate=true;else sources.set(v.ref,v);};
    const sourceCuts=new Map<string,NineSupplyCut>();
    for(const row of q.records as unknown[]){
      if(!archiveCaseRelayKeys(row,['command','frame','cut','digest']))return null;
      const c=parseDcosAnyBusinessCommand(row.command),cut=readNineSupplyCut(row.cut);
      if(!c||!cut||sourceCuts.has(c.ref))return null;
      sourceCuts.set(c.ref,cut);
    }
    for(const v of [curtain.a,curtain.b,curtain.office,...postal.events,bookmark.lamp,bookmark.bookmark]){
      if(!v)continue;
      const cut=sourceCuts.get(v.ref);
      if(cut?.stage!=='dawn-work')return null;
      put({op:v.action,ref:v.ref,attemptEpoch:v.attemptEpoch,frame:v.frame,cut,value:v,
        ...(v.action==='report-at-office'?{choice:[v.aWet,v.bWet]}:{})});
    }
    for(const v of chapterImage.receipts){
      const cut=sourceCuts.get(v.command.ref);
      if(cut?.stage!=='creek-work')return null;
      put({op:v.command.action,ref:v.command.ref,attemptEpoch:v.command.attemptEpoch,frame:v.evidence.frame,cut,value:v});
    }
    const supply:SupplyRow[]=[];let orchard=emptyDcosOrchard(),sugar=emptyDcosSugar(),returnRead:string|null=null;
    for(const row of q.supply){
      if(!archiveCaseRelayKeys(row,['command','cut','evidence']))return null;
      const c=parseDcosBusinessCommand(row.command),e=readDcosSupplyEvidence(row.evidence),cut=readNineSupplyCut(row.cut);
      if(!c||!e||!cut||!same(cut,sourceCuts.get(c.ref)))return null;
      if(isDcosOrchardAction(c.op)){
        const next=cut.stage==='orchard-work'?advanceDcosOrchard(orchard,c,e):null;
        if(!next)return null;orchard=next;
      }else if(c.op==='read-k-receipt'){
        if(cut.stage!=='orchard-receipt'||returnRead||!sugar.received||e.binding!==sugar.batch||e.condition!==null||e.path!==null||e.shade!==null)return null;
        returnRead=c.ref;
      }else if(isDcosSugarAction(c.op)){
        const next=cut.stage==='sugar-work'&&orchard.seal?advanceDcosSugar(sugar,c,e):null;
        if(!next)return null;sugar=next;
      }else if(!isDcosFreightLocal(c.op)||!orchard.seal||e.condition!==null||e.path!==null||e.shade!==null||
        (c.op==='unload'?cut.stage!=='sugar-work':cut.stage!=='orchard-work')||e.binding===null)return null;
      const v=Object.freeze({command:c,cut,evidence:e});
      supply.push(v);put({op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame:e.frame,cut,value:v,command:c});
    }
    if(duplicate||sources.size!==q.records.length||postal.slot.letterRef!==null&&sources.has(postal.slot.letterRef))return null;
    const records:RecordEntry[]=[],used=new Set<string>();
    let ni=0;
    for(const row of q.records){
      if(!archiveCaseRelayKeys(row,['command','frame','cut','digest']))return null;
      const command=parseDcosAnyBusinessCommand(row.command),v=command&&sources.get(command.ref),last=records.at(-1);
      if(!command||!v||used.has(command.ref)||!inputMatches(command,v)||!dcosFrame(row.frame)||row.frame!==v.frame||!same(row.cut,v.cut)||
         row.digest!==evidenceDigest(v)||last&&(v.cut.visit<last.cut.visit||v.cut.visit===last.cut.visit&&(!same(v.cut,last.cut)||v.frame<last.frame))||
         v.command&&supply[ni++]?.command.ref!==command.ref)return null;
      used.add(command.ref);records.push(Object.freeze({command,frame:v.frame,cut:v.cut,digest:evidenceDigest(v)}));
    }
    const body=Object.freeze({version:DCOS_BUSINESS_VERSION,registry:reg,curtain:q.curtain,postal:q.postal,bookmark:q.bookmark,
      chapter:q.chapter,supply:Object.freeze(supply),records:Object.freeze(records)});
    if(JSON.stringify(body)!==raw)return null;
    const anchors=Object.freeze({dawn:prior,chapter,seal:orchard.seal,received:sugar.received,returnRead});
    return Object.freeze({raw,body,scope,ownerFileKey,curtain,postal,bookmark,stations,prior,chapter,chapterImage,orchard,sugar,returnRead,anchors,
      orchardWheat:orchard.natural===null, get playerBag(){return dcosOrchardBag(orchard);},sources});
  }catch{return null;}
}
export type DcosBusinessImage=Omit<NonNullable<ReturnType<typeof parsed>>,'sources'>;
export function parseDcosBusiness(scope:DcosBusinessScope,raw:unknown):DcosBusinessImage|null{
  const j=parsed(scope,raw);
  if(!j)return null;
  const {sources:_sources,playerBag:_bag,...value}=j;
  return Object.freeze({...value,get playerBag(){return dcosOrchardBag(j.orchard);}});
}
const mutable=['curtain','postal','bookmark','chapter','supply'] as const;
type Section=typeof mutable[number];
export function hasDcosBusinessExactCas(scope:DcosBusinessScope,before:unknown,after:unknown,input:unknown):boolean{
  const a=parsed(scope,before),b=parsed(scope,after),c=parseDcosAnyBusinessCommand(input);
  if(!a||!b||!c||!same(a.body.registry,b.body.registry)||b.body.records.length!==a.body.records.length+1||
     !same(a.body.records,b.body.records.slice(0,-1))||!same(b.body.records.at(-1)?.command,c)||
     a.sources.has(c.ref)||b.sources.size!==a.sources.size+1||
     [...a.sources].some(([ref,v])=>!same(v,b.sources.get(ref))))return false;
  return mutable.filter(k=>!same(a.body[k],b.body[k])).length===1;
}
export function prepareDcosBusinessAppend(j:DcosBusinessImage,c:DcosAnyBusinessCommand,k:Section,
    value:DcosBusinessImage['body'][Section],evidence:unknown,frame:number,cut:NineSupplyCut){
  const s:Source={op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame,cut,value:evidence};
  const body=JSON.stringify({...j.body,[k]:value,records:[...j.body.records,{command:c,frame,cut,digest:evidenceDigest(s)}]});
  return hasDcosBusinessExactCas(j.scope,j.raw,body,c)?parseDcosBusiness(j.scope,body):null;
}
export function prepareDcosSupplyAppend(j:DcosBusinessImage,c:DcosBusinessCommand,e:DcosSupplyEvidence,cut:NineSupplyCut){
  const v=Object.freeze({command:c,cut,evidence:e});
  return prepareDcosBusinessAppend(j,c,'supply',Object.freeze([...j.body.supply,v]),v,e.frame,cut);
}
export function readDcosBusinessReceipt(j:DcosBusinessImage,input:unknown):NineSupplyReceipt|null{
  const c=parseDcosBusinessCommand(input),r=c&&j.body.records.find(e=>e.command.ref===c.ref);
  if(!c||!r||!same(r.command,c))return null;
  const region:Region=regions[r.cut.stage];
  const local=j.body.supply.find(e=>e.command.ref===c.ref);
  const summary=c.op==='read-k-receipt'?'原河原首磨批已在糖汐实际收货，原号仅核对。':
    (c.op==='place-north'||c.op==='place-south')&&local?.evidence.path===null?
      '同批原物已在原槽实际隔离留托；不再提取、干签或实收。': '';
  return Object.freeze({op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame:r.frame,visit:r.cut.visit,region,summary});
}

import {checkSupplyFreightScope,type SupplyFreightAction,type SupplyFreightJournal,type SupplyParcelSource,type SupplyFreightScope} from './r2_nine_supply_freight.ts';
const freightOps:Readonly<Partial<Record<DcosBusinessCommand['op'],SupplyFreightAction>>>=Object.freeze({
  'dry-seal-k':'seal','load':'load','cancel-load':'cancel-load','unload':'unload','dispatch':'dispatch',
  'bake':'bake','receive':'receive','read-k-receipt':'return-note',
});
export function dcosBusinessFreightAction(op:DcosBusinessCommand['op']){return freightOps[op];}
export function dcosBusinessParcel(j:DcosBusinessImage):SupplyParcelSource|null{
  const row=j.body.supply.find(a=>a.command.op==='dry-seal-k');
  const record=row&&j.body.records.find(a=>a.command.ref===row.command.ref);
  if(!row||!record||j.orchard.seal!==record.command.ref)return null;
  return Object.freeze({ref:record.command.ref,digest:record.digest,ownerId:j.scope.ownerId,saveEpoch:j.scope.saveEpoch,
    installation:j.scope.installation,roomId:j.scope.orchardRoomId,terrainEpochRef:row.evidence.terrainEpochRef,frame:row.evidence.frame,seed:1,flour:2});
}
/**
 * The route is supplied only by the new file's actual validated crossing journal. Each
 * local record is bound to a past real arrival and optionally to its real departure.
 * Transit ordinals must never be manufactured by this lane or replaced by a region check.
 */
export function checkDcosBusinessFreight(business:DcosBusinessImage,freight:SupplyFreightJournal,
    scope:Omit<SupplyFreightScope,'verifyLocal'|'source'>):boolean{
  if(scope.ownerId!==business.scope.ownerId||scope.saveEpoch!==business.scope.saveEpoch||
     scope.installation!==business.scope.installation)return false;
  const source=dcosBusinessParcel(business), route=scope.crossings;
  if(!!source!==!!business.orchard.seal||!!source!==!!freight.source||
     business.sugar.held==='carrier'&&route.active.region!=='sugar')return false;
  const local=new Map(business.body.supply.map(r=>[r.command.ref,r]));
  for(const rec of business.body.records){
    const {command:k,cut,frame}=rec,side=regions[cut.stage],room=scope.rooms[side];
    const from=route.receipts.find(x=>x.toVisit===cut.visit), leave=route.receipts.find(x=>x.fromVisit===cut.visit);
    if(!room||cut.visit>route.active.visit||frame>room.frame||
       cut.writerGeneration!==(from?.toWriterGeneration??route.initialWriterGeneration)||
       cut.inboundRef!==(from?.ref??null)||route.receipts.some(x=>x.ref===k.ref||x.transferRef===k.ref))return false;
    if(leave&&(leave.fromRegion!==side||leave.from.terrainEpochRef!==room.terrainEpochRef||
       leave.from.roomId!==room.roomId||frame>leave.from.frame))return false;
    if(cut.stage==='dawn-work'){if(from)return false;continue;}
    const inbound=({ 'creek-work':'west-out','orchard-work':'orchard-out',
      'sugar-work':'land-north','orchard-receipt':'land-k' } as const)[cut.stage];
    if(!from||from.action!==inbound||from.toRegion!==side||from.to.roomId!==room.roomId||
       from.to.terrainEpochRef!==room.terrainEpochRef||frame<from.to.frame)return false;
    if(cut.stage==='creek-work')continue;
    const r=local.get(k.ref);
    if(!r||r.evidence.roomId!==room.roomId||r.evidence.terrainEpochRef!==room.terrainEpochRef)return false;
    if(cut.stage==='sugar-work'&&k.op!=='read-low'&&k.op!=='read-north'&&(!source||r.evidence.binding!==freight.batchId))return false;
  }
  const physical=business.body.supply.filter(e=>freightOps[e.command.op]!==undefined),
    used=new Set<string>();
  if(!checkSupplyFreightScope(freight,{...scope,source,verifyLocal(event){
    const r=local.get(event.ref),row=business.body.records.find(a=>a.command.ref===event.ref);
    if(!r||!row||freightOps[r.command.op]!==event.action||r.command.attemptEpoch!==event.attemptEpoch||r.cut.visit!==event.visit||
       r.evidence.frame!==event.frame||r.evidence.roomId!==event.roomId||r.evidence.terrainEpochRef!==event.terrainEpochRef||
       event.evidence.ref!==r.command.ref||event.evidence.digest!==row.digest||used.has(event.ref))return false;
    used.add(event.ref);return true;
  }}))return false;
  return used.size===physical.length;
}

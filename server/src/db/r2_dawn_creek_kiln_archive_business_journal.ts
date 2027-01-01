/** Four-room private business ledger. This file never obtains a writer.
 * Only the isolated File's actual tx owner may use the CAS predicate. */
import type {SqlConnection} from './driver.sqlite.ts';
import {DAWN_TWO_WATERLINE_JOURNAL_EMPTY_BODY,parseDawnTwoWaterlineJournal,hasDawnTwoWaterlineJournalFrameBound}
  from './r2_dawn_two_waterline_journal.ts';
import {DAWN_POSTAL_EMPTY_BODY,parseDawnPostalJournal,hasDawnPostalFirstCurtain} from './r2_dawn_postal_shift_journal.ts';
import {DAWN_BOOKMARK_EMPTY_BODY,parseDawnBookmarkJournal,hasDawnBookmarkPrerequisites,dawnBookmarkSiteRef}
  from './r2_dawn_return_bookmark_journal.ts';
import {readDawnWestRoundtripPrior} from './r2_dawn_west_roundtrip_journal.ts';
import {parseCreekOrchardChapterJournal,projectCreekOrchardChapterCompletion} from './r2_dawn_creek_orchard_chapter_ledger.ts';
import {emptyArchiveCaseRelayJournal,parseArchiveCaseRelayJournal} from './r2_original_archive_case_relay_journal.ts';
import {archiveCaseRelayDigest,archiveCaseRelayHex,archiveCaseRelayKeys,archiveCaseRelayScalar,archiveCaseRelayUuid}
  from '../quests/r2_original_archive_case_relay_story.ts';
import {parseCreekOrchardChapterCommand,isCreekOrchardNativeBeaverAction} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {readDckaNight} from '../quests/r2_dcka_night.ts';
import {parseDckaComparison,dckaComparisonDigest,DCKA_COMPARISON_LINE} from '../quests/r2_dawn_creek_kiln_archive_comparison.ts';
import {archiveCaseRelayFoot,archiveCaseRelayPackedAt,archiveCaseRelaySiteDistance} from '../world/r2_archive_own_case_relay_layout.ts';
import {DAWN_TOWN_TWO_WATERLINES} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import {parseDckaBusinessCommand,type DckaBusinessCommand,type DckaBusinessReceipt}
  from '../../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts';

export const DCKA_BUSINESS_TABLE='r2_dawn_creek_kiln_archive_business_v1';
export const DCKA_BUSINESS_DDL='CREATE TABLE r2_dawn_creek_kiln_archive_business_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),scope TEXT NOT NULL,body TEXT NOT NULL) STRICT';
export const DCKA_BUSINESS_VERSION='dcka-owned-business@1';
export type DckaBusinessScope=Readonly<{worldSaveId:string;saveEpoch:string;ownerId:string;installation:string;
  dawnRoomId:string;creekRoomId:string;kilnRoomId:string;archiveRoomId:string}>;
export type DckaDawnRegistry=Readonly<{dawnTerrainEpochRef:string;dispatch:string;relay:string}>;
export type DckaInternalBusinessCommand=Readonly<{op:'native-beaver-pick'|'native-beaver-deposit'|'native-beaver-home';ref:string;attemptEpoch:string}>;
export type DckaAnyBusinessCommand=DckaBusinessCommand|DckaInternalBusinessCommand;
type RecordEntry=Readonly<{command:DckaAnyBusinessCommand;frame:number;visit:0|1|2|3;digest:string}>;
const roomKeys=['dawnRoomId','creekRoomId','kilnRoomId','archiveRoomId'] as const;
const scopeKeys=['worldSaveId','saveEpoch','ownerId','installation',...roomKeys] as const;
const keys=['version','registry','curtain','postal','bookmark','chapter','night','archive','comparison','records'] as const;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const ticks=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
const regions=['dawn','creek','kiln','archive'] as const;
export const dckaBusinessScopeText=(s:DckaBusinessScope)=>JSON.stringify(scopeKeys.map(k=>s[k]));
export const dckaCreekScope=(s:DckaBusinessScope)=>Object.freeze({worldSaveId:s.worldSaveId,saveEpoch:s.saveEpoch,
  ownerId:s.ownerId,installation:s.installation,creekRoomId:s.creekRoomId});
export const dckaArchiveScope=(s:DckaBusinessScope)=>Object.freeze({ownerId:s.ownerId,roomId:s.archiveRoomId,
  worldSaveId:s.worldSaveId,saveEpoch:s.saveEpoch,installation:s.installation});
function registry(v:unknown):DckaDawnRegistry|null{
  if(!archiveCaseRelayKeys(v,['dawnTerrainEpochRef','dispatch','relay'])||!archiveCaseRelayHex(v.dawnTerrainEpochRef)||
     !archiveCaseRelayUuid(v.dispatch)||!archiveCaseRelayUuid(v.relay)||v.dispatch===v.relay)return null;
  return Object.freeze({dawnTerrainEpochRef:v.dawnTerrainEpochRef,dispatch:v.dispatch,relay:v.relay});
}
export function parseDckaAnyBusinessCommand(v:unknown):DckaAnyBusinessCommand|null{
  const c=parseDckaBusinessCommand(v);
  if(c)return c;
  if(!archiveCaseRelayKeys(v,['op','ref','attemptEpoch'])||!isCreekOrchardNativeBeaverAction(v.op))return null;
  const d=parseCreekOrchardChapterCommand({action:v.op,ref:v.ref,attemptEpoch:v.attemptEpoch});
  return d&&isCreekOrchardNativeBeaverAction(d.action)?Object.freeze({op:d.action,ref:d.ref,attemptEpoch:d.attemptEpoch}):null;
}
export function emptyDckaBusiness(scope:DckaBusinessScope,seed:DckaDawnRegistry):string|null{
  const r=registry(seed);
  return r?JSON.stringify({version:DCKA_BUSINESS_VERSION,registry:r,curtain:DAWN_TWO_WATERLINE_JOURNAL_EMPTY_BODY,
    postal:DAWN_POSTAL_EMPTY_BODY,bookmark:DAWN_BOOKMARK_EMPTY_BODY,chapter:'[]',night:[],
    archive:emptyArchiveCaseRelayJournal(dckaArchiveScope(scope)),comparison:null,records:[]}):null;
}
type Visit=RecordEntry['visit'];
type Source=Readonly<{op:string;ref:string;attemptEpoch:string;frame:number;visit:Visit;value:unknown;choice?:unknown}>;
const inputMatches=(c:DckaAnyBusinessCommand,s:Source)=>{
  if(c.op!==s.op||c.ref!==s.ref||c.attemptEpoch!==s.attemptEpoch)return false;
  if(c.op==='report-at-office')return 'aWet' in c&&'bWet' in c&&same([c.aWet,c.bWet],s.choice);
  if(c.op==='file-story'||c.op==='compare-night-records')return 'answer' in c&&c.answer===s.choice;
  return s.choice===undefined;
};
const evidenceDigest=(s:Source)=>archiveCaseRelayDigest(JSON.stringify([s.visit,s.op,s.value]));
const sourceRef=(line:'A'|'B')=>{const [x,y]=DAWN_TOWN_TWO_WATERLINES[line].cell;return line+':'+x+':'+y;};
const historicalPetition=(x:number,y:number,z:0)=>archiveCaseRelayFoot(x,y,z,archiveCaseRelayPackedAt,true)&&
  archiveCaseRelaySiteDistance('petition',x,y);

function parsed(scope:DckaBusinessScope,raw:unknown){
  try{
    if(!scopeKeys.every(k=>archiveCaseRelayScalar(scope[k]))||new Set(roomKeys.map(k=>scope[k])).size!==4||
       typeof raw!=='string'||raw.length>17_000_000)return null;
    const q:unknown=JSON.parse(raw);
    if(!archiveCaseRelayKeys(q,keys)||q.version!==DCKA_BUSINESS_VERSION||!Array.isArray(q.records)||q.records.length>16768)return null;
    const reg=registry(q.registry),curtain=parseDawnTwoWaterlineJournal(q.curtain),postal=parseDawnPostalJournal(q.postal),
      bookmark=parseDawnBookmarkJournal(q.bookmark);
    const ownerFileKey=dckaBusinessScopeText(scope),chapterImage=parseCreekOrchardChapterJournal(dckaCreekScope(scope),q.chapter),
      night=readDckaNight(ownerFileKey,q.night),archive=parseArchiveCaseRelayJournal(dckaArchiveScope(scope),q.archive);
    if(!reg||!curtain||curtain.pending!==null||!postal||postal.pending!==null||!bookmark||bookmark.pending!==null||
       !chapterImage||!night||!archive||typeof q.curtain!=='string'||typeof q.postal!=='string'||typeof q.bookmark!=='string'||
       typeof q.chapter!=='string'||typeof q.archive!=='string')return null;
    const comparison=q.comparison===null?null:parseDckaComparison(q.comparison,night,archive,historicalPetition);
    if(q.comparison!==null&&!comparison)return null;
    const epoch=reg.dawnTerrainEpochRef, stations=Object.freeze({office:'dawn-postal-office:'+epoch,dispatch:reg.dispatch,relay:reg.relay});
    const bound={frame:0xffffffff,tick:0xffffffff,terrainEpochRef:epoch,dispatchStationRef:reg.dispatch,relayStationRef:reg.relay};
    if(!hasDawnTwoWaterlineJournalFrameBound(curtain,bound.frame,bound.tick)||
       !hasDawnPostalFirstCurtain(postal,q.curtain,bound.frame,bound.tick)||
       !hasDawnBookmarkPrerequisites(bookmark,q.curtain,q.postal,bound)||
       [curtain.a,curtain.b,curtain.office].some(e=>e&&(e.terrainEpochRef!==epoch||
         e.action!=='report-at-office'&&e.sourceRef!==sourceRef(e.line)))||
       postal.events.some(e=>e.terrainEpochRef!==epoch||e.stationRef!==stations[e.station])||
       [bookmark.lamp,bookmark.bookmark].some(e=>e&&(e.terrainEpochRef!==epoch||e.siteRef!==dawnBookmarkSiteRef(epoch,e.site))))return null;
    const prior=readDawnWestRoundtripPrior(q.curtain,q.postal,q.bookmark,bound);
    const chapter=projectCreekOrchardChapterCompletion(chapterImage);
    if((bookmark.bookmark!==null)!==(prior!==null)||chapterImage.receipts.length>0&&!prior||
       night.entries.length>0&&!chapter||archive.entries.length>0&&!night.complete)return null;
    const sources=new Map<string,Source>();let duplicate=false;
    const put=(v:Source)=>{if(sources.has(v.ref))duplicate=true;else sources.set(v.ref,v);};
    for(const v of [curtain.a,curtain.b,curtain.office,...postal.events,bookmark.lamp,bookmark.bookmark]){
      if(v)put({op:v.action,ref:v.ref,attemptEpoch:v.attemptEpoch,frame:v.frame,visit:0,value:v,
        ...(v.action==='report-at-office'?{choice:[v.aWet,v.bWet]}:{})});
    }
    for(const v of chapterImage.receipts)put({op:v.command.action,ref:v.command.ref,attemptEpoch:v.command.attemptEpoch,
      frame:v.evidence.frame,visit:1,value:v});
    for(const v of night.entries)put({op:v.op,ref:v.ref,attemptEpoch:v.attemptEpoch,frame:v.frame,visit:2,value:v,
      ...(v.op==='file-story'?{choice:'confirm-return-first'}:{})});
    for(const v of archive.entries)put({op:v.command.op,ref:v.command.ref,attemptEpoch:v.command.attemptEpoch,
      frame:v.evidence.frame,visit:3,value:v});
    if(comparison)put({op:'compare-night-records',ref:comparison.ref,attemptEpoch:comparison.attemptEpoch,
      frame:comparison.frame,visit:3,value:comparison,choice:comparison.answer});
    if(duplicate||sources.size!==q.records.length||postal.slot.letterRef!==null&&sources.has(postal.slot.letterRef))return null;
    const records:RecordEntry[]=[],used=new Set<string>();
    for(const k of q.records){
      if(!archiveCaseRelayKeys(k,['command','frame','visit','digest']))return null;
      const command=parseDckaAnyBusinessCommand(k.command),v=command&&sources.get(command.ref),last=records.at(-1);
      if(!command||!v||used.has(command.ref)||!inputMatches(command,v)||!ticks(k.frame)||k.frame!==v.frame||k.visit!==v.visit||
         k.digest!==evidenceDigest(v)||last&&(v.visit<last.visit||v.visit===last.visit&&v.frame<last.frame))return null;
      used.add(command.ref);records.push(Object.freeze({command,frame:v.frame,visit:v.visit,digest:evidenceDigest(v)}));
    }
    const body=Object.freeze({version:DCKA_BUSINESS_VERSION,registry:reg,curtain:q.curtain,postal:q.postal,bookmark:q.bookmark,
      chapter:q.chapter,night:night.entries,archive:q.archive,comparison,records:Object.freeze(records)});
    if(JSON.stringify(body)!==raw)return null;
    const ph=archive.progress.trial?.phase??null;
    const anchors=Object.freeze({dawn:prior,chapter,night:night.complete,archive:archive.head,
      comparison:comparison?Object.freeze({ref:comparison.ref,digest:dckaComparisonDigest(comparison)}):null});
    return Object.freeze({raw,body,scope,ownerFileKey,curtain,postal,bookmark,stations,prior,chapter,chapterImage,
      night,nightStage:night.terrain.stage,nightTerrain:night.terrain,nightComplete:night.complete!==null,archive,comparison,anchors,
      archiveCanLeave:ph===null||ph==='off'||ph==='aborted'||ph==='signed',sources});
  }catch{return null;}
}
export type DckaBusinessImage=Omit<NonNullable<ReturnType<typeof parsed>>,'sources'>;
function publicImage(j:NonNullable<ReturnType<typeof parsed>>):DckaBusinessImage{
  const {sources:_sources,...value}=j;
  return Object.freeze(value);
}
export function parseDckaBusiness(scope:DckaBusinessScope,raw:unknown):DckaBusinessImage|null{
  const j=parsed(scope,raw);
  return j?publicImage(j):null;
}
export function readDckaBusiness(raw:SqlConnection,scope:DckaBusinessScope):DckaBusinessImage|null{
  try{
    const table=DCKA_BUSINESS_TABLE, schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',[table,table]),a=schema[0];
    if(schema.length!==1||!a||a.type!=='table'||a.name!==table||a.tbl_name!==table||a.sql!==DCKA_BUSINESS_DDL)return null;
    const rows=raw.all('SELECT slot,scope,body FROM main.'+table+' LIMIT 2',[]),r=rows[0];
    return rows.length===1&&r?.slot===1&&r.scope===dckaBusinessScopeText(scope)?parseDckaBusiness(scope,r.body):null;
  }catch{return null;}
}
const mutable=['curtain','postal','bookmark','chapter','night','archive','comparison'] as const;
type Section=typeof mutable[number];
export function hasDckaBusinessExactCas(scope:DckaBusinessScope,before:unknown,after:unknown,input:unknown):boolean{
  const a=parsed(scope,before),b=parsed(scope,after),c=parseDckaAnyBusinessCommand(input);
  if(!a||!b||!c||!same(a.body.registry,b.body.registry)||b.body.records.length!==a.body.records.length+1||
     !same(a.body.records,b.body.records.slice(0,-1))||!same(b.body.records.at(-1)?.command,c)||
     a.sources.has(c.ref)||b.sources.size!==a.sources.size+1||
     [...a.sources].some(([ref,v])=>!same(v,b.sources.get(ref))))return false;
  return mutable.filter(k=>!same(a.body[k],b.body[k])).length===1;
}
export function prepareDckaBusinessAppend(j:DckaBusinessImage,c:DckaAnyBusinessCommand,k:Section,
    value:DckaBusinessImage['body'][Section],evidence:unknown,frame:number,visit:Visit){
  const s:Source={op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame,visit,value:evidence};
  const body=JSON.stringify({...j.body,[k]:value,records:[...j.body.records,{command:c,frame,visit,digest:evidenceDigest(s)}]});
  return hasDckaBusinessExactCas(j.scope,j.raw,body,c)?parseDckaBusiness(j.scope,body):null;
}
export function readDckaBusinessReceipt(j:DckaBusinessImage,input:unknown):DckaBusinessReceipt|null{
  const c=parseDckaBusinessCommand(input),r=c&&j.body.records.find(e=>e.command.ref===c.ref);
  if(!c||!r||!same(r.command,c))return null;
  return Object.freeze({op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame:r.frame,visit:r.visit,
    region:regions[r.visit],summary:c.op==='compare-night-records'?DCKA_COMPARISON_LINE:''});
}

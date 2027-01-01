/** Single work dispatcher for the selected four-room native File. Authority
 * is the File's current nominal token, exact Room body and one SQLite root,
 * never the receipt JSON, an old witness, or an ordinary game socket. */
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readOriginalNodeSqliteNativeTransactionActive} from '../db/driver.sqlite.ts';
import {readDawnCreekKilnArchiveRoot,type DawnCreekKilnArchiveRoot}
  from '../db/r2_original_dawn_creek_kiln_archive_private_file.ts';
import {dckaArchiveScope,dckaCreekScope,parseDckaAnyBusinessCommand,prepareDckaBusinessAppend,readDckaBusinessReceipt,
  type DckaAnyBusinessCommand,type DckaBusinessImage} from '../db/r2_dawn_creek_kiln_archive_business_journal.ts';
import {prepareCreekOrchardChapterAppend} from '../db/r2_dawn_creek_orchard_chapter_ledger.ts';
import {appendArchiveCaseRelayJournal} from '../db/r2_original_archive_case_relay_journal.ts';
import {parseCreekOrchardChapterCommand,isCreekOrchardNativeBeaverAction} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {archiveCaseRelayDigest,parseArchiveCaseRelayCommand} from '../quests/r2_original_archive_case_relay_story.ts';
import {dckaComparisonSources,DCKA_COMPARISON_KEY,DCKA_COMPARISON_LINE,DCKA_COMPARISON_NEXT}
  from '../quests/r2_dawn_creek_kiln_archive_comparison.ts';
import {isDckaNightOp} from '../quests/r2_dcka_night.ts';
import {archiveCaseRelaySites} from '../world/r2_archive_own_case_relay_layout.ts';
import {archiveCaseRelayNativeSite} from '../world/r2_archive_own_case_relay_footing.ts';
import {pinDawnCreekKilnArchiveLocalAction} from '../sim/r2_dawn_creek_kiln_archive_native.ts';
import {listDckaDawnOffers,stageDckaDawnWork,isDckaDawnOp,projectDckaDawnGuide} from './r2_dawn_creek_kiln_archive_dawn_work.ts';
import {listDckaNightOffers,stageDckaNightWork,projectDckaNightGuide} from './r2_dawn_creek_kiln_archive_night_work.ts';
import {bindDckaArchiveGraph,dckaArchiveGraphCurrent,dckaArchiveGraphCanLeave,dckaArchivePageText,
  listDckaArchiveOffers,stageDckaArchiveWork,publishDckaArchiveGraph,projectDckaArchiveGuide} from './r2_dawn_creek_kiln_archive_case_work.ts';
import {canSealDawnCreekKilnArchiveBeaver,dawnCreekKilnArchiveCreekWork,initializeDawnCreekKilnArchiveBeaver,
  readDawnCreekKilnArchiveWorkOffers,projectDckaCreekGuide} from './r2_dawn_creek_kiln_archive_creek_work.ts';
import {bindDckaDawnIncumbent} from '../npc/r2_dcka_dawn_incumbent.ts';
import type {DckaBusinessCommand,DckaBusinessReceipt} from '../../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts';
import {KILN_ARCHIVE_RECORDS} from '../world/chapters/night_kiln_scene.ts';
import {R2_NIGHT_OLD_STORY_TEXT} from '../quests/r2_original_night_rack_shift_story.ts';

export {advanceDckaDawnIncumbentFrame,captureDckaDawnIncumbent} from '../npc/r2_dcka_dawn_incumbent.ts';
export {advanceDawnCreekKilnArchiveNativeFrame,readDawnCreekKilnArchiveNativeBeaverCommand} from './r2_dawn_creek_kiln_archive_creek_work.ts';
type Root=DawnCreekKilnArchiveRoot;
type View=NonNullable<ReturnType<typeof readDawnCreekKilnArchiveRoot>>;
type Settlement=(root:Root,outcome:'committed'|'rolled-back')=>boolean;
export type DckaPreparedBusiness=Readonly<{before:string;next:string;receipt:DckaBusinessReceipt|null;settle:Settlement}>;
const noop: Settlement=()=>true;
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);

export function bindDckaBusinessNative(root:Root,raw:SqlConnection,op:'install'|'resume'):boolean {
  const r=readDawnCreekKilnArchiveRoot(root,raw,'active');
  if(!r||r.operation!==op||!r.current())return false;
  if(r.region==='dawn')return bindDckaDawnIncumbent(root,raw,op);
  if(r.region==='creek')return initializeDawnCreekKilnArchiveBeaver(root,raw,op);
  if(r.region==='archive')return bindDckaArchiveGraph(root,raw,op);
  return r.region==='kiln'&&r.nightTerrain.stage===r.business.nightStage;
}
export function dckaArchiveLeafCanLeave(r:View):boolean {
  return r.region==='archive'&&r.visit===3&&r.business.archiveCanLeave&&
    dckaArchiveGraphCanLeave(r.world,r.business.archive.progress,r.business.archive.graph)&&r.current();
}
export function canSealDckaBusiness(root:Root,raw:SqlConnection):boolean {
  const transaction=readOriginalNodeSqliteNativeTransactionActive(raw);
  if(transaction!==true&&transaction!==false)return false;
  const r=readDawnCreekKilnArchiveRoot(root,raw,transaction?'active':'idle');
  if(!r||!r.current()||!canSealDawnCreekKilnArchiveBeaver(root,raw)||
     !dckaArchiveGraphCurrent(r.rooms.archive.world,r.business.archive.progress,r.business.archive.graph))return false;
  return r.nightTerrain.stage===r.business.nightTerrain.stage&&r.current()&&
    validDckaBusinessCut(r);
}
function crossingForComparison(r:View){
  const x=r.journal.receipts.find(e=>e.action==='depart-k9'&&e.fromVisit===2&&e.toVisit===3&&
    e.fromRegion==='kiln'&&e.toRegion==='archive');
  return x&&r.business.night.complete&&same(x.night,r.business.night.complete)&&
    x.from.roomId===r.rooms.kiln.room.id&&x.to.roomId===r.rooms.archive.room.id&&
    x.from.terrainEpochRef===r.rooms.kiln.terrainEpochRef&&x.to.terrainEpochRef===r.rooms.archive.terrainEpochRef&&
    x.from.frame>(r.business.night.active.at(-1)?.frame??Infinity)?x:null;
}
export function validDckaBusinessCut(r:View):boolean {
  const j=r.business;
  const entries=([null,'depart-west','depart-south','depart-k9'] as const).map(action=>
    action===null?null:r.journal.receipts.find(e=>e.action===action)??null);
  const crossingRefs=new Set(r.journal.receipts.flatMap(e=>[e.ref,e.transferRef]));
  for(const e of j.body.records){
    if(crossingRefs.has(e.command.ref))return false;
    const region=(['dawn','creek','kiln','archive'] as const)[e.visit],m=r.rooms[region],arrival=entries[e.visit];
    if(e.frame>m.world.frame||e.visit>0&&(!arrival||arrival.toVisit!==e.visit||arrival.toRegion!==region||
       arrival.to.roomId!==m.room.id||arrival.to.terrainEpochRef!==m.terrainEpochRef||e.frame<arrival.to.frame))return false;
  }
  if(j.body.registry.dawnTerrainEpochRef!==r.rooms.dawn.terrainEpochRef||
     j.nightTerrain.stage!==r.nightTerrain.stage||j.nightTerrain.stockChanges!==r.nightTerrain.stockChanges||
     j.nightTerrain.rackChanges!==r.nightTerrain.rackChanges)return false;
  if(j.comparison){
    const x=crossingForComparison(r);
    if(!x||x.ref!==j.comparison.crossingRef||j.comparison.frame<x.to.frame||
       archiveCaseRelayDigest(JSON.stringify(x))!==j.comparison.crossingDigest)return false;
  }
  return r.current();
}
function comparisonSite(root:Root,raw:SqlConnection,phase:'idle'|'active'){
  const p=pinDawnCreekKilnArchiveLocalAction(root,raw,phase,'archive'),r=p?.view;
  if(!p||!r||r.visit!==3||r.business.comparison||!p.current()||
     !archiveCaseRelayNativeSite(r.world,'petition',p.x,p.y,p.z)||
     !dckaArchiveLeafCanLeave(r))return null;
  const src=dckaComparisonSources(r.business.night,r.business.archive),x=crossingForComparison(r);
  return src&&x&&p.current()?Object.freeze({p,r,src,x}):null;
}
export function listDckaBusinessOffers(root:Root,raw:SqlConnection):readonly DckaBusinessCommand['op'][]{
  const r=readDawnCreekKilnArchiveRoot(root,raw,'idle');
  if(!r||r.operation!=='chapter-read'||!r.current()||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)return Object.freeze([]);
  if(r.region==='dawn'&&r.visit===0)return listDckaDawnOffers(root,raw);
  if(r.region==='creek'&&r.visit===1)return Object.freeze(
    (readDawnCreekKilnArchiveWorkOffers(root,raw)??[]).filter(op=>!isCreekOrchardNativeBeaverAction(op)));
  if(r.region==='kiln'&&r.visit===2)return listDckaNightOffers(root,raw);
  if(r.region==='archive'&&r.visit===3){
    const offers=listDckaArchiveOffers(root,raw,r.business.archive.progress);
    return Object.freeze(comparisonSite(root,raw,'idle')?[...offers,'compare-night-records' as const]:offers);
  }
  return Object.freeze([]);
}
export function prepareDckaBusinessWork(root:Root,raw:SqlConnection,input:DckaAnyBusinessCommand):DckaPreparedBusiness|null {
  const c=parseDckaAnyBusinessCommand(input),r=readDawnCreekKilnArchiveRoot(root,raw,'active');
  if(!c||!r||r.operation!=='chapter'||!r.current()||r.seatRef!==c.attemptEpoch||
     readOriginalNodeSqliteNativeTransactionActive(raw)!==true||r.business.body.records.some(e=>e.command.ref===c.ref)||
     r.journal.receipts.some(e=>e.ref===c.ref||e.transferRef===c.ref))return null;
  const j=r.business;
  const finish=(next:DckaBusinessImage|null,settle:Settlement=noop)=>{
    if(!next||!r.current())return null;
    const receipt=readDckaBusinessReceipt(next,c);
    if(!receipt&&!isCreekOrchardNativeBeaverAction(c.op))return null;
    return Object.freeze({before:j.raw,next:next.raw,receipt,settle});
  };
  if(r.region==='dawn'&&r.visit===0&&isDckaDawnOp(c.op)){
    const stage=stageDckaDawnWork(root,raw,c as DckaBusinessCommand);
    return stage?finish(prepareDckaBusinessAppend(j,c,stage.section,stage.raw,stage.evidence,r.frame,0)):null;
  }
  if(r.region==='creek'&&r.visit===1){
    const held:{settle:Settlement|null}={settle:null};
    const cmd=parseCreekOrchardChapterCommand({action:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch});
    if(!cmd)return null;
    const proof=dawnCreekKilnArchiveCreekWork(raw,cmd)(root,s=>{if(held.settle)return false;held.settle=s;return true;});
    const next=proof&&prepareCreekOrchardChapterAppend(dckaCreekScope(j.scope),j.body.chapter,cmd,proof);
    const done=next&&finish(prepareDckaBusinessAppend(j,c,'chapter',next.nextRaw,next.receipt,r.frame,1),held.settle??noop);
    if(!done&&held.settle)throw Error('Unconfirmed original Creek same-root business stage');
    return done;
  }
  if(r.region==='kiln'&&r.visit===2&&isDckaNightOp(c.op)){
    const stage=stageDckaNightWork(root,raw,c as DckaBusinessCommand),last=stage?.next.entries.at(-1);
    if(!stage||!last)return null;
    const done=finish(prepareDckaBusinessAppend(j,c,'night',stage.next.entries,last,r.frame,2),stage.settle);
    if(!done)throw Error('Unconfirmed original Night same-root business stage');
    return done;
  }
  if(r.region!=='archive'||r.visit!==3)return null;
  if(c.op==='compare-night-records'){
    const q=comparisonSite(root,raw,'active');
    if(!q||!('answer' in c)||c.answer!=='different-handoff-rules')return null;
    const {src,x,p}=q;
    const next=Object.freeze({key:DCKA_COMPARISON_KEY,ref:c.ref,attemptEpoch:c.attemptEpoch,visit:3,frame:r.frame,
      answer:c.answer,foot:Object.freeze([p.x,p.y,0] as const),nightRef:src.nightRef,nightDigest:src.nightDigest,
      manualRef:src.manualRef,handoffRef:src.handoffRef,crossingRef:x.ref,crossingDigest:archiveCaseRelayDigest(JSON.stringify(x)),
      rosterRef:src.rosterRef,fileLeadRef:src.fileLeadRef,relaySignRef:src.relaySignRef,firstLead:src.firstLead,
      archiveHead:src.archiveHead,line:DCKA_COMPARISON_LINE,next:DCKA_COMPARISON_NEXT});
    return finish(prepareDckaBusinessAppend(j,c,'comparison',next,next,r.frame,3));
  }
  const cmd=parseArchiveCaseRelayCommand(c),stage=cmd&&stageDckaArchiveWork(root,raw,j.archive.progress,j.archive.graph,cmd);
  const next=stage&&cmd&&appendArchiveCaseRelayJournal(dckaArchiveScope(j.scope),j.archive,cmd,stage.evidence),last=next?.journal.entries.at(-1);
  if(!stage||!next||!last)return null;
  return finish(prepareDckaBusinessAppend(j,c,'archive',next.body,last,r.frame,3),(postRoot,outcome)=>{
    if(outcome==='rolled-back')return true;
    const post=readDawnCreekKilnArchiveRoot(postRoot,raw,'idle');
    return !!post&&post.room===r.room&&post.world===r.world&&post.visit===3&&post.seatRef===c.attemptEpoch&&post.frame===r.frame&&
      post.business.archive.head===next.journal.head&&post.current()&&publishDckaArchiveGraph(
        post.world,stage.stage,next.journal.progress,next.journal.graph);
  });
}
export function projectDckaBusinessLines(j:DckaBusinessImage,region:'dawn'|'creek'|'kiln'|'archive'):readonly string[]{
  if(region==='dawn')return Object.freeze([...projectDckaDawnGuide(j),
    ...(j.comparison?['同一存档中的原案对照已归档。',j.comparison.line,j.comparison.next]:[])]);
  if(region==='creek')return projectDckaCreekGuide(j.chapterImage.state);
  if(region==='kiln')return Object.freeze([
    R2_NIGHT_OLD_STORY_TEXT.title,
    ...(j.night.progress.manual?[KILN_ARCHIVE_RECORDS.manual.text]:[]),
    ...(j.night.progress.handoff?[KILN_ARCHIVE_RECORDS.handoff.text]:[]),
    ...(j.night.complete?[R2_NIGHT_OLD_STORY_TEXT.conclusion.line]:[]),
    ...projectDckaNightGuide(j.night),
  ]);
  const [x,y]=archiveCaseRelaySites.petition.anchor;
  return Object.freeze([...(j.archive.progress.pages.roster?[dckaArchivePageText('roster')]:[]),
    ...(j.archive.progress.pages.returns?[dckaArchivePageText('returns')]:[]),
    ...(j.comparison?[j.comparison.line,j.comparison.next]:[]),
    ...(j.comparison?[ ]:dckaComparisonSources(j.night,j.archive)?
      ['两地原案已具备对照条件；到请愿台原脚点（'+x+'，'+y+'）按亲读内容判断。']:[]),
    ...projectDckaArchiveGuide(j.archive.progress),
  ]);
}

/**
 * Same-file native owner of the selected Dawn return-landmark and west-board
 * bookmark. No installation, world change, NPC receipt, lighting assertion,
 * ordinary object/inventory action or crossing lives in this adapter. Only
 * the selected File/Driver's lexical bookmark CAS can write either receipt.
 */
import { DT, TICK_HZ } from '../../../shared/types/physics.ts';
import {
  hasOriginalNodeSqliteAdapter, isOriginalDawnTwoWaterlinesPrivateNativeRaw,
  readOriginalNodeSqliteNativeTransactionActive, type SqlConnection,
} from '../db/driver.sqlite.ts';
import {
  DAWN_TWO_WATERLINES_BOOKMARK_FORMAT,DAWN_TWO_WATERLINES_WEST_FORMAT,readDawnTwoWaterlinesRoot, type DawnTwoWaterlinesRoot,
} from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  DAWN_TWO_WATERLINE_MAP_VERSION, DAWN_TWO_WATERLINE_JOURNAL_TABLE,
  hasDawnTwoWaterlineJournalFrameBound, parseDawnTwoWaterlineJournal, parseDawnTwoWaterlineOwnScope,
  type DawnTwoWaterlineJournal,
} from '../db/r2_dawn_two_waterline_journal.ts';
import {
  DAWN_POSTAL_TABLE, hasDawnPostalFirstCurtain, parseDawnPostalJournal,
  type DawnPostalJournal, type DawnPostalReceipt,
} from '../db/r2_dawn_postal_shift_journal.ts';
import {
  DAWN_BOOKMARK_TABLE, appendDawnBookmarkPreparedJournal, dawnBookmarkExactRequest,
  hasDawnBookmarkPrerequisites, lookupDawnBookmarkRequest, parseDawnBookmarkAction,
  parseDawnBookmarkJournal, prepareDawnBookmarkJournal, projectDawnBookmarkProgress,
  projectDawnBookmarkReceipt, readDawnBookmarkPostalDelivery,
  type DawnBookmarkAction, type DawnBookmarkActionName, type DawnBookmarkJournal, type DawnBookmarkReceipt,
} from '../db/r2_dawn_return_bookmark_journal.ts';
import { DAWN_TWO_WATERLINE_INCUMBENT_TABLE } from '../npc/r2_dawn_two_waterline_office.ts';
import { readDawnPostalStationRefs } from '../sim/r2_dawn_postal_shift_native.ts';
import { observeDawnBookmarkSite, readDawnBookmarkSiteRefs } from '../sim/r2_dawn_return_bookmark_native.ts';
import { hasCurrentDawnTwoWaterlineSources } from '../sim/r2_dawn_two_waterlines_native.ts';
import { WorldSim as NativeWorld, type WorldSim } from '../sim/world_sim.ts';
import { DAWN_TOWN_TWO_WATERLINES } from '../world/chapters/dawn_town_two_waterlines_scene.ts';

type Phase='idle'|'active';
type View=NonNullable<ReturnType<typeof readDawnTwoWaterlinesRoot>>;
type Turn=View&{actor:NonNullable<View['actor']>};
type Site=DawnBookmarkReceipt['site'];
type Sites=NonNullable<ReturnType<typeof readDawnBookmarkSiteRefs>>;
type Stations=NonNullable<ReturnType<typeof readDawnPostalStationRefs>>;
type OlderImage=Readonly<{curtainBody:string;postalBody:string;stations:Stations;sites:Sites}>;
type Snapshot=OlderImage&Readonly<{
  view:View; body:string; state:DawnBookmarkJournal;
  curtain:DawnTwoWaterlineJournal; postal:DawnPostalJournal;
  delivery:ReturnType<typeof readDawnBookmarkPostalDelivery>;
}>;
type Staged=OlderImage&Readonly<{
  phase:'prepared-active'|'prepared-idle'|'appended-active';
  ticket:object; pin:Turn; action:DawnBookmarkAction; receipt:DawnBookmarkReceipt;
  body:string; priorBody:string;
}>;
type Warm=Staged|Readonly<{phase:'preparing';action:DawnBookmarkAction}>|
  Readonly<{phase:'held';action:DawnBookmarkAction|null}>;

const isolated=new WeakSet<SqlConnection>();
const isTurn=(r:View):r is Turn=>r.actor!==null;
const siteFor=(action:DawnBookmarkActionName):Site|null=>
  action==='read-lamp'?'lamp':action==='keep-bookmark'?'west':null;
const sameAction=(a:DawnBookmarkAction,b:DawnBookmarkAction)=>
  a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
const matchesTurn=(r:Turn,a:DawnBookmarkAction)=>
  r.actor.action===a.action&&r.actor.requestRef===a.ref&&r.actor.attemptEpoch===a.attemptEpoch&&
  r.actor.aWet===undefined&&r.actor.bWet===undefined;
function sameTurn(a:Turn,b:Turn):boolean {
  return a.frame===b.frame&&a.tick===b.tick&&a.actor.body===b.actor.body&&
    a.actor.bodyRef===b.actor.bodyRef&&a.actor.turnRef===b.actor.turnRef&&
    a.actor.requestRef===b.actor.requestRef&&a.actor.attemptEpoch===b.actor.attemptEpoch&&
    a.actor.action===b.actor.action&&a.actor.aWet===b.actor.aWet&&a.actor.bWet===b.actor.bWet;
}
function sameOlder(a:OlderImage,b:OlderImage):boolean {
  return a.curtainBody===b.curtainBody&&a.postalBody===b.postalBody&&
    a.stations.office===b.stations.office&&a.stations.dispatch===b.stations.dispatch&&
    a.stations.relay===b.stations.relay&&a.sites.lamp===b.sites.lamp&&a.sites.west===b.sites.west;
}
function sourceRef(line:'A'|'B'):string {
  const [x,y]=DAWN_TOWN_TWO_WATERLINES[line].cell;
  return line+':'+x+':'+y;
}
const rows='SELECT slot,world_save,save_epoch,owner_id,installation,visit,body FROM main.';
const requestRefPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const personPattern=/^dawn-aling:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const olderPending=(s:Snapshot)=>s.curtain.pending!==null||s.postal.pending!==null;
function usedRef(s:Snapshot,ref:string):boolean {
  const taken=(e:Readonly<{ref:string;turnRef:string}>|null)=>e?.ref===ref||e?.turnRef===ref;
  return [s.curtain.a,s.curtain.b,s.curtain.office,s.curtain.pending,s.state.lamp,s.state.bookmark,s.state.pending]
    .some(taken)||s.postal.events.some(taken)||taken(s.postal.pending)||
    s.postal.slot.letterRef===ref||s.postal.pending?.letterRef===ref||
    s.stations.dispatch===ref||s.stations.relay===ref;
}
function eligible(s:Snapshot,action:DawnBookmarkActionName):boolean {
  if(olderPending(s)||s.state.pending!==null||!s.delivery||s.view.frame<=s.delivery.frame)return false;
  if(action==='read-lamp')return s.state.lamp===null&&s.state.bookmark===null;
  return action==='keep-bookmark'&&s.state.lamp!==null&&s.state.bookmark===null&&s.view.frame>s.state.lamp.frame;
}

/** A cold selected reopen creates a new binder, not an old write ticket. */
export function bindDawnReturnBookmarkJournalOwner(first:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection){
  const initial=readDawnTwoWaterlinesRoot(first,'turn',world,raw,'idle');
  if(!initial||initial.actor!==null||initial.raw!==raw||initial.world!==world||
     (initial.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT&&
      (initial.format!==DAWN_TWO_WATERLINES_WEST_FORMAT||!initial.westCreekRoomId))||
     initial.mapVersion!==DAWN_TWO_WATERLINE_MAP_VERSION||initial.visit!==0||
     !isOriginalDawnTwoWaterlinesPrivateNativeRaw(raw)||!hasOriginalNodeSqliteAdapter(raw)||
     !Object.isFrozen(raw)||isolated.has(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
     raw.isTransactionActive?.()!==false)return null;
  const scope=parseDawnTwoWaterlineOwnScope({
    worldSaveId:initial.worldSaveId,saveEpoch:initial.saveEpoch,ownerId:initial.ownerId,
    installation:initial.installation,visit:initial.visit,
  });
  if(!scope)return null;
  const pinned=initial,own=scope,all=raw.all,tx=raw.isTransactionActive;
  isolated.add(raw);
  let warm:Warm|null=null;

  function live(root:DawnTwoWaterlinesRoot,phase:Phase):View|null {
    const active=phase==='active';
    if(!hasOriginalNodeSqliteAdapter(raw)||!isOriginalDawnTwoWaterlinesPrivateNativeRaw(raw)||
       raw.all!==all||raw.isTransactionActive!==tx||typeof tx!=='function'||tx.call(raw)!==active||
       readOriginalNodeSqliteNativeTransactionActive(raw)!==active)return null;
    const r=readDawnTwoWaterlinesRoot(root,'turn',world,raw,phase);
    return r&&r.raw===raw&&r.world===world&&r.file===pinned.file&&r.db===pinned.db&&r.room===pinned.room&&
      r.format===pinned.format&&r.roomId===pinned.roomId&&r.edition===pinned.edition&&r.mapVersion===pinned.mapVersion&&
      r.fileScope===pinned.fileScope&&r.bindingDigest===pinned.bindingDigest&&r.terrainEpochRef===pinned.terrainEpochRef&&
      r.worldSaveId===own.worldSaveId&&r.saveEpoch===own.saveEpoch&&r.ownerId===own.ownerId&&
      r.installation===own.installation&&r.visit===own.visit?r:null;
  }
  function currentTurn(root:DawnTwoWaterlinesRoot,phase:Phase,pin:Turn,action:DawnBookmarkAction):Turn|null {
    const r=live(root,phase);
    return r&&isTurn(r)&&sameTurn(r,pin)&&matchesTurn(r,action)?r:null;
  }
  function ownBody(table:typeof DAWN_BOOKMARK_TABLE|typeof DAWN_POSTAL_TABLE|typeof DAWN_TWO_WATERLINE_JOURNAL_TABLE):string|null {
    const list=all.call(raw,rows+table+' LIMIT 2',[]),row=list[0];
    return list.length===1&&row?.slot===1&&row.world_save===own.worldSaveId&&row.save_epoch===own.saveEpoch&&
      row.owner_id===own.ownerId&&row.installation===own.installation&&row.visit===own.visit&&typeof row.body==='string'?row.body:null;
  }
  function historicalIncumbent(curtain:DawnTwoWaterlineJournal):boolean {
    const office=curtain.office;
    if(!office)return true;
    // Read the genuine selected app's immutable enrollment, not a present-day
    // duty check, role inferred from a name, or a new NPC acknowledgment.
    const list=all.call(raw,'SELECT slot,person_ref FROM main.'+DAWN_TWO_WATERLINE_INCUMBENT_TABLE+' LIMIT 2',[]),r=list[0];
    const person=r?.person_ref;
    if(list.length!==1||r?.slot!==1||typeof person!=='string'||personPattern.exec(person)?.[0]!==person||
       office.issuerPersonRef!==person||office.assignmentGeneration!==1||office.assignmentRef!==person+':office-assignment:1'||
       office.officeRef!==person+':office:516')return false;
    const sec=office.frame*DT,rawHour=NativeWorld.WORLD_START_HOUR+(sec/NativeWorld.WORLD_DAY_SEC)*24;
    const hour=((rawHour%24)+24)%24;
    const day=Math.floor(office.frame/(NativeWorld.WORLD_DAY_SEC*TICK_HZ)+NativeWorld.WORLD_START_HOUR/24);
    return Number.isSafeInteger(day)&&day>=0&&hour>=6&&hour<10&&office.dutyRef===person+':morning:'+day;
  }
  function bounds(r:View,stations:Stations){
    return Object.freeze({frame:r.frame,tick:r.tick,terrainEpochRef:r.terrainEpochRef,
      dispatchStationRef:stations.dispatch,relayStationRef:stations.relay});
  }
  function readAt(root:DawnTwoWaterlinesRoot,phase:Phase):Snapshot|null {
    const r=live(root,phase);
    if(!r||!hasCurrentDawnTwoWaterlineSources(root,world,raw,phase))return null;
    const stations=readDawnPostalStationRefs(root,world,raw,phase),sites=readDawnBookmarkSiteRefs(root,world,raw,phase);
    const body=ownBody(DAWN_BOOKMARK_TABLE),curtainBody=ownBody(DAWN_TWO_WATERLINE_JOURNAL_TABLE),postalBody=ownBody(DAWN_POSTAL_TABLE);
    if(!stations||!sites||body===null||curtainBody===null||postalBody===null)return null;
    const state=parseDawnBookmarkJournal(body),curtain=parseDawnTwoWaterlineJournal(curtainBody),postal=parseDawnPostalJournal(postalBody);
    if(!state||!curtain||!postal||!hasDawnTwoWaterlineJournalFrameBound(curtain,r.frame,r.tick)||
       !hasDawnPostalFirstCurtain(postal,curtainBody,r.frame,r.tick)||!historicalIncumbent(curtain))return null;
    for(const e of [curtain.a,curtain.b,curtain.office,curtain.pending]){
      if(e&&(e.terrainEpochRef!==r.terrainEpochRef||e.action!=='report-at-office'&&e.sourceRef!==sourceRef(e.line)))return null;
    }
    const exactStation=(e:DawnPostalReceipt)=>e.terrainEpochRef===r.terrainEpochRef&&e.stationRef===stations[e.station];
    if(!postal.events.every(exactStation)||postal.pending&&!exactStation(postal.pending))return null;
    for(const e of [state.lamp,state.bookmark,state.pending]){
      if(e&&(e.terrainEpochRef!==r.terrainEpochRef||e.siteRef!==sites[e.site]))return null;
    }
    const cap=bounds(r,stations);
    if(!hasDawnBookmarkPrerequisites(state,curtainBody,postalBody,cap)||live(root,phase)!==r)return null;
    const delivery=readDawnBookmarkPostalDelivery(curtainBody,postalBody,cap);
    return Object.freeze({view:r,body,state,curtainBody,curtain,postalBody,postal,stations,sites,delivery});
  }
  try{if(!readAt(first,'idle'))return null;}catch{return null;}

  function evidence(root:DawnTwoWaterlinesRoot,pin:Turn,a:DawnBookmarkAction,s:Snapshot){
    const site=siteFor(a.action),delivery=s.delivery;
    if(!site||s.view!==pin||!delivery||!eligible(s,a.action)||
       typeof delivery.letterRef!=='string'||s.postal.slot.custody!=='relay'||
       s.postal.slot.letterRef!==delivery.letterRef||s.curtain.office?.ref!==delivery.officeReceiptRef)return null;
    const proof=observeDawnBookmarkSite(root,world,raw,site,'active');
    if(!proof||proof.site!==site||proof.siteRef!==s.sites[site]||proof.frame!==pin.frame||
       proof.bodyRef!==pin.actor.bodyRef||!proof.current())return null;
    const common={ref:a.ref,attemptEpoch:a.attemptEpoch,frame:pin.frame,tick:pin.tick,
      turnRef:pin.actor.turnRef,bodyRef:pin.actor.bodyRef,terrainEpochRef:pin.terrainEpochRef,
      officeReceiptRef:delivery.officeReceiptRef,deliveryReceiptRef:delivery.ref,letterRef:delivery.letterRef,
      relayStationRef:s.stations.relay,siteRef:proof.siteRef};
    const value=site==='lamp'?
      Object.freeze({action:'read-lamp' as const,...common,site}):
      s.state.lamp&&Object.freeze({action:'keep-bookmark' as const,...common,site,lampRef:s.state.lamp.ref});
    return value&&Object.freeze({value,current:()=>proof.current()&&!!currentTurn(root,'active',pin,a)});
  }
  function unchanged(root:DawnTwoWaterlinesRoot,phase:Phase,s:OlderImage&{body:string}):boolean {
    const now=readAt(root,phase);
    return !!now&&now.body===s.body&&sameOlder(now,s);
  }
  function hold():never {
    warm=Object.freeze({phase:'held',action:warm?.action??null});
    throw Error('Selected Dawn bookmark commit unconfirmed; exact original receipt readback only');
  }

  return Object.freeze({
    readOwnProgress(root:DawnTwoWaterlinesRoot){
      try{
        const r=readAt(root,'idle'),p=r&&projectDawnBookmarkProgress(r.state);
        if(!p)return null;
        return warm===null?p:Object.freeze({...p,awaitingExactReadback:true});
      }catch{return null;}
    },
    offerOwn(root:DawnTwoWaterlinesRoot,action:DawnBookmarkActionName):'offered'|'not-offered'|'unknown' {
      if(warm!==null)return 'unknown';
      try{
        const r=readAt(root,'idle'),site=siteFor(action);
        if(!r||r.view.actor!==null||r.state.pending!==null||olderPending(r))return 'unknown';
        if(!site||!eligible(r,action))return 'not-offered';
        const proof=observeDawnBookmarkSite(root,world,raw,site,'idle');
        if(!proof)return live(root,'idle')===r.view&&unchanged(root,'idle',r)?'not-offered':'unknown';
        return proof.site===site&&proof.siteRef===r.sites[site]&&proof.frame===r.view.frame&&
          proof.current()&&unchanged(root,'idle',r)&&proof.current()?'offered':'unknown';
      }catch{return 'unknown';}
    },
    /** ID allocation only. A newer figure, an older custody token or an
     * exact historical request cannot thereby be executed again. */
    ownsUsedRef(root:DawnTwoWaterlinesRoot,ref:string):boolean|null {
      if(typeof ref!=='string'||requestRefPattern.exec(ref)?.[0]!==ref||warm!==null)return null;
      try{
        const r=readAt(root,'idle');
        if(!r||r.view.actor!==null||r.state.pending!==null||olderPending(r))return null;
        return usedRef(r,ref);
      }catch{return null;}
    },
    checkOwn(root:DawnTwoWaterlinesRoot,input:unknown){
      const action=parseDawnBookmarkAction(input);
      if(!action||warm!==null&&(!warm.action||!sameAction(warm.action,action)))return null;
      try{
        const r=readAt(root,'idle');
        if(!r||r.view.actor!==null||olderPending(r)||
           r.state.pending!==null&&!dawnBookmarkExactRequest(r.state.pending,action))return null;
        const found=lookupDawnBookmarkRequest(r.state,action);
        if(found?.status==='committed')return Object.freeze({status:'confirmed' as const,receipt:projectDawnBookmarkReceipt(found.receipt)});
        if(found?.status==='pending')return Object.freeze({status:'awaiting-exact-readback' as const});
        return null;
      }catch{return null;}
    },
    prepareInRoot(root:DawnTwoWaterlinesRoot,input:unknown):object|null {
      const action=parseDawnBookmarkAction(input);
      if(!action||warm!==null)return null;
      const preparing:Warm=Object.freeze({phase:'preparing',action});
      warm=preparing;
      try{
        const s=readAt(root,'active');
        if(!s||!isTurn(s.view)||!matchesTurn(s.view,action)||olderPending(s)||s.state.pending!==null)return hold();
        const r=s.view,prior=lookupDawnBookmarkRequest(s.state,action);
        if(!prior)return hold();
        if(prior.status!=='missing'||usedRef(s,action.ref))return null;
        const proof=evidence(root,r,action,s),next=proof&&prepareDawnBookmarkJournal(s.state,proof.value);
        if(!proof||!next?.pending||!dawnBookmarkExactRequest(next.pending,action)||
           !hasDawnBookmarkPrerequisites(next,s.curtainBody,s.postalBody,bounds(r,s.stations))){
          if(warm!==preparing||!unchanged(root,'active',s)||!currentTurn(root,'active',r,action))return hold();
          return null;
        }
        if(!proof.current()||!unchanged(root,'active',s)||warm!==preparing)return hold();
        const beforeCas=currentTurn(root,'active',r,action);
        if(!beforeCas||!proof.current())return hold();
        const ticket=Object.freeze({}),body=JSON.stringify(next);
        const stage:Staged=Object.freeze({phase:'prepared-active',ticket,pin:r,action,receipt:next.pending,
          body,priorBody:s.body,curtainBody:s.curtainBody,postalBody:s.postalBody,stations:s.stations,sites:s.sites});
        warm=stage;
        if(!beforeCas.casBookmark(s.body,body)||warm!==stage||!proof.current()||
           !unchanged(root,'active',stage)||!proof.current())return hold();
        return ticket;
      }catch{return hold();}
      finally{if(warm===preparing)warm=null;}
    },
    confirmPreparedIdle(root:DawnTwoWaterlinesRoot,ticket:object):object {
      const s=warm;
      if(!s||s.phase!=='prepared-active'||s.ticket!==ticket)return hold();
      try{
        const r=readAt(root,'idle');
        if(!r||r.body!==s.body||!sameOlder(r,s)||!r.state.pending||
           !dawnBookmarkExactRequest(r.state.pending,s.action)||!currentTurn(root,'idle',s.pin,s.action)||warm!==s)return hold();
        const nextTicket=Object.freeze({});
        warm=Object.freeze({...s,phase:'prepared-idle',ticket:nextTicket});
        return nextTicket;
      }catch{return hold();}
    },
    appendInRoot(root:DawnTwoWaterlinesRoot,ticket:object):void {
      const s=warm;
      if(!s||s.phase!=='prepared-idle'||s.ticket!==ticket)return hold();
      try{
        const r=currentTurn(root,'active',s.pin,s.action),at=readAt(root,'active');
        if(!r||!at||at.view!==r||at.body!==s.body||!sameOlder(at,s)||
           !at.state.pending||!dawnBookmarkExactRequest(at.state.pending,s.action))return hold();
        const base=parseDawnBookmarkJournal(s.priorBody);
        if(!base||base.pending!==null)return hold();
        const proof=evidence(root,r,s.action,{...at,state:base});
        const replay=proof&&prepareDawnBookmarkJournal(base,proof.value),next=appendDawnBookmarkPreparedJournal(at.state);
        if(!proof||!replay||JSON.stringify(replay)!==s.body||!next||
           !hasDawnBookmarkPrerequisites(next,at.curtainBody,at.postalBody,bounds(r,at.stations))||
           !proof.current()||!unchanged(root,'active',at)||warm!==s)return hold();
        const beforeCas=currentTurn(root,'active',s.pin,s.action);
        if(!beforeCas||!proof.current())return hold();
        const body=JSON.stringify(next),stage:Staged=Object.freeze({...s,phase:'appended-active',body});
        warm=stage;
        if(!beforeCas.casBookmark(s.body,body)||warm!==stage||!proof.current()||
           !unchanged(root,'active',stage)||!proof.current())return hold();
      }catch{return hold();}
    },
    confirmCommittedIdle(root:DawnTwoWaterlinesRoot,ticket:object){
      const s=warm;
      if(!s||s.phase!=='appended-active'||s.ticket!==ticket)return hold();
      try{
        const r=readAt(root,'idle');
        if(!r||r.body!==s.body||!sameOlder(r,s)||r.state.pending!==null||
           !currentTurn(root,'idle',s.pin,s.action)||warm!==s)return hold();
        const found=lookupDawnBookmarkRequest(r.state,s.action),last=r.state.bookmark??r.state.lamp;
        if(found?.status!=='committed'||found.receipt!==last||JSON.stringify(found.receipt)!==JSON.stringify(s.receipt))return hold();
        const receipt=projectDawnBookmarkReceipt(found.receipt);
        warm=null;
        return receipt;
      }catch{return hold();}
    },
  });
}

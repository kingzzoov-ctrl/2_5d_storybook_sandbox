/**
 * True second-curtain owner binder for the selected Dawn postal extension.
 * This adapter neither opens a file nor installs a station, transfers a
 * normal item, or changes the first-curtain journal. Only the selected
 * File/Driver's lexical, one-use postal CAS can move the durable sealed slot.
 */
import { randomUUID } from 'node:crypto';
import { DT,TICK_HZ } from '../../../shared/types/physics.ts';
import {
  hasOriginalNodeSqliteAdapter, isOriginalDawnTwoWaterlinesPrivateNativeRaw,
  readOriginalNodeSqliteNativeTransactionActive, type SqlConnection,
} from '../db/driver.sqlite.ts';
import { readDawnTwoWaterlinesRoot, type DawnTwoWaterlinesRoot } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  DAWN_TWO_WATERLINE_MAP_VERSION, DAWN_TWO_WATERLINE_JOURNAL_TABLE,
  hasDawnTwoWaterlineJournalFrameBound, parseDawnTwoWaterlineJournal, parseDawnTwoWaterlineOwnScope,
  type DawnTwoWaterlineJournal,
} from '../db/r2_dawn_two_waterline_journal.ts';
import {
  DAWN_POSTAL_TABLE, appendDawnPostalPreparedJournal, dawnPostalExactRequest, hasDawnPostalFirstCurtain,
  lookupDawnPostalRequest, parseDawnPostalAction, parseDawnPostalJournal, prepareDawnPostalJournal,
  projectDawnPostalProgress, projectDawnPostalReceipt,
  type DawnPostalAction, type DawnPostalActionName, type DawnPostalJournal, type DawnPostalReceipt,
} from '../db/r2_dawn_postal_shift_journal.ts';
import { DAWN_TWO_WATERLINE_INCUMBENT_TABLE } from '../npc/r2_dawn_two_waterline_office.ts';
import { observeDawnPostalStation, readDawnPostalStationRefs } from '../sim/r2_dawn_postal_shift_native.ts';
import { hasCurrentDawnTwoWaterlineSources } from '../sim/r2_dawn_two_waterlines_native.ts';
import { WorldSim as NativeWorld,type WorldSim } from '../sim/world_sim.ts';
import { DAWN_TOWN_TWO_WATERLINES } from '../world/chapters/dawn_town_two_waterlines_scene.ts';

type Phase='idle'|'active';
type View=NonNullable<ReturnType<typeof readDawnTwoWaterlinesRoot>>;
type Turn=View&{actor:NonNullable<View['actor']>};
type Station=DawnPostalReceipt['station'];
type Stations=NonNullable<ReturnType<typeof readDawnPostalStationRefs>>;
type Snapshot=Readonly<{
  view:View; body:string; state:DawnPostalJournal; curtainBody:string;
  curtain:DawnTwoWaterlineJournal; stations:Stations;
}>;
type Staged=Readonly<{
  phase:'prepared-active'|'prepared-idle'|'appended-active';
  ticket:object; pin:Turn; action:DawnPostalAction; receipt:DawnPostalReceipt;
  body:string; priorBody:string; curtainBody:string; stations:Stations;
}>;
type Warm=Staged|Readonly<{phase:'preparing';action:DawnPostalAction}>|
  Readonly<{phase:'held';action:DawnPostalAction|null}>;

const isolated=new WeakSet<SqlConnection>();
const isTurn=(r:View):r is Turn=>r.actor!==null;
const stationFor=(a:DawnPostalActionName):Station|null=>{
  switch(a){
    case 'choose-postal':return 'office';
    case 'take-postal':case 'return-postal':return 'dispatch';
    case 'deliver-postal':return 'relay';
    default:return null;
  }
};
const sameStations=(a:Stations,b:Stations)=>a.office===b.office&&a.dispatch===b.dispatch&&a.relay===b.relay;
const sameAction=(a:DawnPostalAction,b:DawnPostalAction)=>a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
function matchesTurn(r:Turn,a:DawnPostalAction):boolean {
  return r.actor.action===a.action&&r.actor.requestRef===a.ref&&r.actor.attemptEpoch===a.attemptEpoch&&
    r.actor.aWet===undefined&&r.actor.bWet===undefined;
}
function sameTurn(a:Turn,b:Turn):boolean {
  return a.frame===b.frame&&a.tick===b.tick&&a.actor.body===b.actor.body&&
    a.actor.bodyRef===b.actor.bodyRef&&a.actor.turnRef===b.actor.turnRef&&
    a.actor.requestRef===b.actor.requestRef&&a.actor.attemptEpoch===b.actor.attemptEpoch&&
    a.actor.action===b.actor.action&&a.actor.aWet===b.actor.aWet&&a.actor.bWet===b.actor.bWet;
}
function sourceRef(line:'A'|'B'):string {
  const [x,y]=DAWN_TOWN_TWO_WATERLINES[line].cell;
  return line+':'+x+':'+y;
}
const rows='SELECT slot,world_save,save_epoch,owner_id,installation,visit,body FROM main.';
const personPattern=/^dawn-aling:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const requestRefPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function usedRef(s:Snapshot,ref:string):boolean {
  return [s.curtain.a,s.curtain.b,s.curtain.office,s.curtain.pending].some(e=>e?.ref===ref)||
    s.state.events.some(e=>e.ref===ref)||s.state.pending?.ref===ref||
    s.state.slot.letterRef===ref||s.state.pending?.letterRef===ref;
}
function followsFrame(s:Snapshot,kind:DawnPostalActionName,bodyRef:string):boolean {
  const office=s.curtain.office,last=s.state.events[s.state.events.length-1],f=s.view.frame;
  if(!office)return false;
  if(!last)return kind==='choose-postal'&&(f>office.frame||f===office.frame&&bodyRef===office.bodyRef);
  // The only same-frame postal pair is a real retake-or-first-take followed
  // by returning it from the very same live body at the original sender.
  return f>last.frame||f===last.frame&&kind==='return-postal'&&last.action==='take-postal'&&
    last.stationRef===s.stations.dispatch&&bodyRef===last.bodyRef;
}
function eligible(s:Snapshot,kind:DawnPostalActionName):boolean {
  if(s.state.pending!==null||s.curtain.pending!==null||!s.curtain.office)return false;
  const p=projectDawnPostalProgress(s.state);
  if(!p||p.firstShiftComplete)return false;
  switch(kind){
    case 'choose-postal':return !p.chosen&&(p.custody==='none'||p.custody==='dispatch');
    case 'take-postal':return p.chosen&&(p.custody==='none'||p.custody==='dispatch');
    case 'deliver-postal':case 'return-postal':return p.chosen&&p.custody==='owner'&&p.letterRef!==null;
    default:return false;
  }
}

/** Bind once to the actual selected native raw. A cold reopen gets a new
 * binding and can read old receipts; it cannot recreate a warm ticket. */
export function bindDawnPostalShiftJournalOwner(first:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection){
  const initial=readDawnTwoWaterlinesRoot(first,'turn',world,raw,'idle');
  if(!initial||initial.actor!==null||initial.raw!==raw||initial.world!==world||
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
  isolated.add(raw); // a partly observed binding is never retried on this raw
  let warm:Warm|null=null;

  function live(root:DawnTwoWaterlinesRoot,phase:Phase):View|null {
    const active=phase==='active';
    if(!hasOriginalNodeSqliteAdapter(raw)||!isOriginalDawnTwoWaterlinesPrivateNativeRaw(raw)||
       raw.all!==all||raw.isTransactionActive!==tx||typeof tx!=='function'||tx.call(raw)!==active||
       readOriginalNodeSqliteNativeTransactionActive(raw)!==active)return null;
    const r=readDawnTwoWaterlinesRoot(root,'turn',world,raw,phase);
    return r&&r.raw===raw&&r.world===world&&r.file===pinned.file&&r.db===pinned.db&&r.room===pinned.room&&
      r.roomId===pinned.roomId&&r.edition===pinned.edition&&r.mapVersion===pinned.mapVersion&&
      r.fileScope===pinned.fileScope&&r.bindingDigest===pinned.bindingDigest&&r.terrainEpochRef===pinned.terrainEpochRef&&
      r.worldSaveId===own.worldSaveId&&r.saveEpoch===own.saveEpoch&&r.ownerId===own.ownerId&&
      r.installation===own.installation&&r.visit===own.visit ? r : null;
  }
  function currentTurn(root:DawnTwoWaterlinesRoot,phase:Phase,pin:Turn,action:DawnPostalAction):Turn|null {
    const r=live(root,phase);
    return r&&isTurn(r)&&sameTurn(r,pin)&&matchesTurn(r,action)?r:null;
  }
  function ownBody(table:typeof DAWN_POSTAL_TABLE|typeof DAWN_TWO_WATERLINE_JOURNAL_TABLE):string|null {
    // The genuine File root already validates the exact installed catalog.
    const list=all.call(raw,rows+table+' LIMIT 2',[]),row=list[0];
    return list.length===1&&row?.slot===1&&row.world_save===own.worldSaveId&&row.save_epoch===own.saveEpoch&&
      row.owner_id===own.ownerId&&row.installation===own.installation&&row.visit===0&&typeof row.body==='string'?
      row.body:null;
  }
  function historicalIncumbent(curtain:DawnTwoWaterlineJournal):boolean {
    const office=curtain.office;
    if(!office)return true;
    // The selected mount already proved this enrollment's native immutable
    // binding and row. Check receipt's issuer here without invoking today's
    // on-duty signer or attempting to recreate a first-curtain acknowledgement.
    const list=all.call(raw,'SELECT slot,person_ref FROM main.'+DAWN_TWO_WATERLINE_INCUMBENT_TABLE+' LIMIT 2',[]),r=list[0];
    const person=r?.person_ref;
    if(list.length!==1||r?.slot!==1||typeof person!=='string'||personPattern.exec(person)?.[0]!==person||
       office.issuerPersonRef!==person||office.assignmentGeneration!==1||office.assignmentRef!==person+':office-assignment:1'||
       office.officeRef!==person+':office:516')return false;
    // Same historical frame formula as the original native clock and Aling
    // morning duty. This is not today's duty or another receipt from him.
    const sec=office.frame*DT,rawHour=NativeWorld.WORLD_START_HOUR+(sec/NativeWorld.WORLD_DAY_SEC)*24;
    const hour=((rawHour%24)+24)%24;
    const day=Math.floor(office.frame/(NativeWorld.WORLD_DAY_SEC*TICK_HZ)+NativeWorld.WORLD_START_HOUR/24);
    return Number.isSafeInteger(day)&&day>=0&&hour>=6&&hour<10&&office.dutyRef===person+':morning:'+day;
  }
  function readAt(root:DawnTwoWaterlinesRoot,phase:Phase):Snapshot|null {
    const r=live(root,phase);
    if(!r||!hasCurrentDawnTwoWaterlineSources(root,world,raw,phase))return null;
    const stations=readDawnPostalStationRefs(root,world,raw,phase);
    const body=ownBody(DAWN_POSTAL_TABLE),curtainBody=ownBody(DAWN_TWO_WATERLINE_JOURNAL_TABLE);
    if(!stations||body===null||curtainBody===null)return null;
    const state=parseDawnPostalJournal(body),curtain=parseDawnTwoWaterlineJournal(curtainBody);
    if(!state||!curtain||!hasDawnTwoWaterlineJournalFrameBound(curtain,r.frame,r.tick)||
       !hasDawnPostalFirstCurtain(state,curtainBody,r.frame,r.tick)||!historicalIncumbent(curtain))return null;
    for(const e of [curtain.a,curtain.b,curtain.office,curtain.pending]){
      if(e&&(e.terrainEpochRef!==r.terrainEpochRef||e.action!=='report-at-office'&&e.sourceRef!==sourceRef(e.line)))return null;
    }
    const exactStation=(e:DawnPostalReceipt)=>e.terrainEpochRef===r.terrainEpochRef&&e.stationRef===stations[e.station];
    if(!state.events.every(exactStation)||state.pending&&!exactStation(state.pending)||live(root,phase)!==r)return null;
    return Object.freeze({view:r,body,state,curtainBody,curtain,stations});
  }
  try { if(!readAt(first,'idle'))return null; } catch { return null; }

  function evidence(root:DawnTwoWaterlinesRoot,pin:Turn,a:DawnPostalAction,s:Snapshot,earlier:DawnPostalReceipt|null){
    const station=stationFor(a.action),office=s.curtain.office;
    if(!station||!office||s.view!==pin||!eligible(s,a.action)||!followsFrame(s,a.action,pin.actor.bodyRef))return null;
    const proof=observeDawnPostalStation(root,world,raw,station,'active');
    if(!proof||proof.station!==station||proof.stationRef!==s.stations[station]||proof.frame!==pin.frame||
       proof.bodyRef!==pin.actor.bodyRef||!proof.current())return null;
    // For first take only generate the unique new opaque ID before preparing
    // its durable intent. The append phase reads the exact warm ID; retakes
    // can only use the original sealed slot in the scoped native journal.
    const {letterRef:heldLetter}=s.state.slot;
    const letterRef=a.action==='choose-postal'?null:
      a.action==='take-postal'&&heldLetter===null?(earlier?earlier.letterRef:randomUUID()):heldLetter;
    if(a.action!=='choose-postal'&&letterRef===null)return null;
    const value=Object.freeze({action:a.action,ref:a.ref,attemptEpoch:a.attemptEpoch,frame:pin.frame,tick:pin.tick,
      turnRef:pin.actor.turnRef,bodyRef:pin.actor.bodyRef,terrainEpochRef:pin.terrainEpochRef,
      officeReceiptRef:office.ref,stationRef:proof.stationRef,station,letterRef});
    return Object.freeze({value,current:()=>proof.current()&&!!currentTurn(root,'active',pin,a)});
  }
  function unchanged(root:DawnTwoWaterlinesRoot,phase:Phase,s:Pick<Snapshot,'body'|'curtainBody'|'stations'>):boolean {
    const now=readAt(root,phase);
    return !!now&&now.body===s.body&&now.curtainBody===s.curtainBody&&sameStations(now.stations,s.stations);
  }
  function hold():never {
    warm=Object.freeze({phase:'held',action:warm?.action??null});
    throw Error('Selected Dawn postal commit unconfirmed; exact original receipt readback only');
  }

  return Object.freeze({
    readOwnProgress(root:DawnTwoWaterlinesRoot){
      try {
        const r=readAt(root,'idle'),p=r&&projectDawnPostalProgress(r.state);
        if(!p)return null;
        return warm===null?p:Object.freeze({...p,awaitingExactReadback:true});
      }catch{return null}
    },
    offerOwn(root:DawnTwoWaterlinesRoot,kind:DawnPostalActionName):'offered'|'not-offered'|'unknown' {
      if(warm!==null)return 'unknown';
      try{
        const r=readAt(root,'idle'),station=stationFor(kind);
        if(!r||r.view.actor!==null||r.state.pending!==null||r.curtain.pending!==null)return 'unknown';
        if(!station||!eligible(r,kind))return 'not-offered';
        const proof=observeDawnPostalStation(root,world,raw,station,'idle');
        if(!proof)return live(root,'idle')===r.view?'not-offered':'unknown';
        if(proof.station!==station||proof.stationRef!==r.stations[station]||proof.frame!==r.view.frame||
           !proof.current()||!unchanged(root,'idle',r)||!proof.current())return 'unknown';
        return followsFrame(r,kind,proof.bodyRef)?'offered':'not-offered';
      }catch{return 'unknown'}
    },
    /** Advisory durable ref allocation guard for both selected journals. It
     * cannot authorize a submit or acknowledge a result. Reserve the unique
     * logical letter ID as well, without exposing private historical refs. */
    ownsUsedRef(root:DawnTwoWaterlinesRoot,ref:string):boolean|null {
      if(typeof ref!=='string'||requestRefPattern.exec(ref)?.[0]!==ref||warm!==null)return null;
      try{
        const r=readAt(root,'idle');
        if(!r||r.view.actor!==null)return null;
        return usedRef(r,ref);
      }catch{return null}
    },
    checkOwn(root:DawnTwoWaterlinesRoot,input:unknown){
      const a=parseDawnPostalAction(input);
      if(!a||warm!==null&&(!warm.action||!sameAction(warm.action,a)))return null;
      try{
        const r=readAt(root,'idle');
        if(!r||r.view.actor!==null||r.state.pending!==null&&!dawnPostalExactRequest(r.state.pending,a))return null;
        const found=lookupDawnPostalRequest(r.state,a);
        if(found?.status==='committed')return Object.freeze({status:'confirmed' as const,receipt:projectDawnPostalReceipt(found.receipt)});
        if(found?.status==='pending')return Object.freeze({status:'awaiting-exact-readback' as const});
        return null;
      }catch{return null}
    },
    prepareInRoot(root:DawnTwoWaterlinesRoot,input:unknown):object|null {
      const action=parseDawnPostalAction(input);
      if(warm!==null||!action)return null;
      const preparing:Warm=Object.freeze({phase:'preparing',action});
      warm=preparing;
      try{
        const s=readAt(root,'active');
        if(!s)throw Error('Selected Dawn postal active before-image missing');
        const r=s.view;
        if(!isTurn(r)||!matchesTurn(r,action))throw Error('Selected Dawn postal actual action mismatch');
        if(s.state.pending!==null||s.curtain.pending!==null)return hold();
        const prior=lookupDawnPostalRequest(s.state,action);
        if(!prior)return hold();
        if(prior.status!=='missing'||usedRef(s,action.ref))return null;
        const proof=evidence(root,r,action,s,null);
        const next=proof&&prepareDawnPostalJournal(s.state,proof.value);
        if(!proof||!next?.pending||!dawnPostalExactRequest(next.pending,action)||
           !hasDawnPostalFirstCurtain(next,s.curtainBody,r.frame,r.tick)){
          if(warm!==preparing||!unchanged(root,'active',s)||!currentTurn(root,'active',r,action))return hold();
          return null;
        }
        if(!proof.current()||!unchanged(root,'active',s)||warm!==preparing)return hold();
        const beforeCas=currentTurn(root,'active',r,action);
        if(!beforeCas||!proof.current())return hold();
        const ticket=Object.freeze({}),body=JSON.stringify(next);
        const stage:Staged=Object.freeze({phase:'prepared-active',ticket,pin:r,action,receipt:next.pending,
          body,priorBody:s.body,curtainBody:s.curtainBody,stations:s.stations});
        warm=stage; // transient capability occupied before any native write
        if(!beforeCas.casPostal(s.body,body)||warm!==stage||!proof.current()||
           !unchanged(root,'active',stage)||!proof.current())return hold();
        return ticket;
      }catch{return hold()}
      finally{if(warm===preparing)warm=null;}
    },
    confirmPreparedIdle(root:DawnTwoWaterlinesRoot,ticket:object):object {
      const s=warm;
      if(!s||s.phase!=='prepared-active'||s.ticket!==ticket)return hold();
      try{
        const r=readAt(root,'idle');
        if(!r||r.body!==s.body||r.curtainBody!==s.curtainBody||!sameStations(r.stations,s.stations)||
           !r.state.pending||!dawnPostalExactRequest(r.state.pending,s.action)||
           !currentTurn(root,'idle',s.pin,s.action)||warm!==s)return hold();
        const nextTicket=Object.freeze({});
        warm=Object.freeze({...s,phase:'prepared-idle',ticket:nextTicket});
        return nextTicket;
      }catch{return hold()}
    },
    appendInRoot(root:DawnTwoWaterlinesRoot,ticket:object):void {
      const s=warm;
      if(!s||s.phase!=='prepared-idle'||s.ticket!==ticket)return hold();
      try{
        const r=currentTurn(root,'active',s.pin,s.action),at=readAt(root,'active');
        if(!r||!at||at.body!==s.body||at.curtainBody!==s.curtainBody||!sameStations(at.stations,s.stations)||
           !at.state.pending||!dawnPostalExactRequest(at.state.pending,s.action))return hold();
        const base=parseDawnPostalJournal(s.priorBody);
        if(!base||base.pending!==null)return hold();
        const proof=evidence(root,r,s.action,{...at,state:base},s.receipt);
        const replay=proof&&prepareDawnPostalJournal(base,proof.value), next=appendDawnPostalPreparedJournal(at.state);
        // An exact active→idle ticket, fresh true station/body evidence and
        // the byte-identical retained intent are all necessary. No cold append.
        if(!proof||!replay||JSON.stringify(replay)!==s.body||!next||
           !hasDawnPostalFirstCurtain(next,at.curtainBody,r.frame,r.tick)||
           !proof.current()||!unchanged(root,'active',at)||warm!==s)return hold();
        const beforeCas=currentTurn(root,'active',s.pin,s.action);
        if(!beforeCas||!proof.current())return hold();
        const body=JSON.stringify(next),stage:Staged=Object.freeze({...s,phase:'appended-active',body});
        warm=stage;
        if(!beforeCas.casPostal(s.body,body)||warm!==stage||!proof.current()||
           !unchanged(root,'active',stage)||!proof.current())return hold();
      }catch{return hold()}
    },
    confirmCommittedIdle(root:DawnTwoWaterlinesRoot,ticket:object){
      const s=warm;
      if(!s||s.phase!=='appended-active'||s.ticket!==ticket)return hold();
      try{
        const r=readAt(root,'idle');
        if(!r||r.body!==s.body||r.curtainBody!==s.curtainBody||!sameStations(r.stations,s.stations)||
           r.state.pending!==null||!currentTurn(root,'idle',s.pin,s.action)||warm!==s)return hold();
        const found=lookupDawnPostalRequest(r.state,s.action), last=r.state.events[r.state.events.length-1];
        if(found?.status!=='committed'||found.receipt!==last||JSON.stringify(found.receipt)!==JSON.stringify(s.receipt))return hold();
        const receipt=projectDawnPostalReceipt(found.receipt);
        warm=null; // only after genuine idle exact readback; no action on CHECK
        return receipt;
      }catch{return hold()}
    },
  });
}

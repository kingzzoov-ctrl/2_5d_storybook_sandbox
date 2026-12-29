/** Fresh selected original C1 D2 only. This is a consumer of the actual
 * original post, chapter and one original water action; no place/item/water
 * authority or generic action registry is created here. */
import { isOriginalFormalD2NativeRaw,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import type { CreekOwnD2ChapterImage } from './r2_creek_bay_chapter.ts';
import { verifiesOriginalCreekD2SelectedPin } from '../net/r2_lowlands_runtime.ts';
import { originalCreekD2Action,type OriginalCreekD2Action,type OriginalCreekD2Outcome,type OriginalCreekD2View }
  from '../../../shared/types/r2_original_creek_own_d2_post.ts';

type Action=OriginalCreekD2Action;
export type CreekOwnD2DriverPin=Readonly<{actor:string;visit:1;frame:number;tick:number;body:object;member:object;token:object;current(inside:boolean):boolean}>;
type ActionPin=Readonly<{current(inside:boolean):boolean}>;
type Image=CreekOwnD2ChapterImage;
export type CreekOwnD2NativeAnswer=Readonly<{status:OriginalCreekD2Outcome;canSettle?:true}>;
export type CreekOwnD2NativeReply=CreekOwnD2NativeAnswer&Readonly<{readback?:()=>CreekOwnD2NativeAnswer}>;
export interface CreekOwnD2DriverHost<S> {
  /** Genuine same selected file, actor/C/H, visit1, native writer and current frame. */
  pinSelection(session:S):CreekOwnD2DriverPin|null;
  /** Actual current original station/desk/nursery stance; not browser coordinates. */
  pinAction(session:S,action:Action):ActionPin|null;
  /** Native actual already-published exact U first water image; never a writer. */
  pinAppliedWater(session:S,requestId:string):ActionPin|null;
  /** Actual live original water publication, never just a row. */
  livePublicRevision(session:S):0|1|null;
  chapter:Readonly<{
    readOriginalOwnD2(session:S):Image|null;
    acceptOriginalOwnD2(session:S):boolean;
    prepareOriginalOwnD2(session:S,seq:number):boolean;
    workOriginalOwnD2(session:S,requestId:string):boolean;
    witnessOriginalOwnD2(session:S):boolean;
  }>;
  postPickup(session:S):unknown;
  postStamp(session:S):unknown;
  postReceive(session:S):unknown;
  postReturn(session:S,seq:number):unknown;
  /** Only the original selected native action, once at the actual U station.
   * The runtime's existing branded caller derives expectedPublicRevision=0. */
  openWater(session:S,requestId:string):unknown;
}
type Snapshot=Readonly<{pin:CreekOwnD2DriverPin;image:Image;revision:0|1}>;
type Before=Readonly<{session:unknown;actor:string;ref:string;action:Action;at:Snapshot;requestId:string;
  station:ActionPin;changes:unknown;schema:unknown;dataVersion:unknown}>;
type Receipt=Readonly<{job:Before;after:Image|null;status:'committed'|'not-run'}>;
const answer=(status:OriginalCreekD2Outcome,canSettle=false):CreekOwnD2NativeAnswer=>
  Object.freeze({status,...(status==='held'&&canSettle?{canSettle:true as const}:{})});
const refOk=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const eq=<T,>(a:readonly T[],b:readonly T[])=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const parcelEqual=(a:Image['parcel'],b:Image['parcel'])=>a===null?b===null:b!==null&&a.seq===b.seq&&a.phase===b.phase;
const waterEqual=(a:Image['water'],b:Image['water'])=>a===null?b===null:b!==null&&a.requestId===b.requestId&&
  a.token===b.token&&a.revision===b.revision&&a.terrainRevision===b.terrainRevision;
const flags=(a:Image,b:Image)=>a.prepared===b.prepared&&a.worked===b.worked&&
  a.witnessed===b.witnessed&&a.publicRevision===b.publicRevision&&waterEqual(a.water,b.water);
const journalPrefix=(a:Image,b:Image)=>a.journal.every((part,i)=>part===b.journal[i]);
const sameOwnerFacts=(a:Image,b:Image)=>a.actor===b.actor&&a.visit===1&&b.visit===1&&
  a.downstreamSeen===b.downstreamSeen&&a.intakeSeen===b.intakeSeen&&journalPrefix(a,b);
const sameNoPost=(a:Image,b:Image)=>eq(a.returned,b.returned)&&parcelEqual(a.parcel,b.parcel);
const stageOf=(a:Image):OriginalCreekD2View['stage']=>{
  if(!a.downstreamSeen||!a.intakeSeen)return 'observe';
  if(!a.accepted)return 'accept-courier';
  if(!a.parcel)return 'post-pickup';
  if(a.parcel.phase==='sealed')return 'post-stamp';
  if(a.parcel.phase==='stamped')return 'post-receive';
  if(!a.water||!a.worked||a.publicRevision!==1)return 'post-open-sluice';
  return a.witnessed?'complete':'witness-minimum';
};
const candidates=(a:Image):readonly Action[]=>{
  const stage=stageOf(a);
  if(!originalCreekD2Action(stage)||stage==='post-open-sluice'&&(!a.prepared||a.water!==null))return [];
  return a.parcel?.phase==='sealed'||a.parcel?.phase==='stamped'?[stage,'post-return-unused']:[stage];
};

export function bindOriginalCreekOwnD2Driver<S>(raw:SqlConnection,host:CreekOwnD2DriverHost<S>){
  if(!isOriginalFormalD2NativeRaw(raw)||raw.isTransactionActive?.()!==false||
     readOriginalNodeSqliteNativeTransactionActive(raw)!==false)throw Error('Selected original D2 native driver requires its genuine idle file');
  type Unentered=Readonly<{session:S;action:Action;ref:string}>;
  let invoking=false,held:Before|null=null,unentered:Unentered|null=null;
  const used=new Set<string>();
  const known=new Map<string,Receipt>();
  const notEntered=new Map<string,Readonly<{session:S;actor:string;action:Action}>>();
  const blocked=()=>invoking||held!==null||unentered!==null;
  function idle(){return isOriginalFormalD2NativeRaw(raw)&&raw.isTransactionActive?.()===false&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===false;}
  const actualPin=(s:S,pin:CreekOwnD2DriverPin)=>typeof pin.token==='object'&&pin.token!==null&&
    verifiesOriginalCreekD2SelectedPin(raw,s,pin.actor,pin.token,false)&&pin.current(false)&&
    verifiesOriginalCreekD2SelectedPin(raw,s,pin.actor,pin.token,false);
  function snapshot(s:S,actor?:string):Snapshot|null {
    try{
      if(!idle())return null;
      const pin=host.pinSelection(s);
      if(!pin||pin.visit!==1||!whole(pin.frame)||!whole(pin.tick)||!pin.body||!pin.member||
         actor!==undefined&&pin.actor!==actor||!actualPin(s,pin))return null;
      const image=host.chapter.readOriginalOwnD2(s),revision=host.livePublicRevision(s);
      if(!image||image.actor!==pin.actor||image.visit!==1||revision===null||
         revision!==(image.water===null?0:1)||!actualPin(s,pin)||!idle())return null;
      return Object.freeze({pin,image,revision});
    }catch{return null;}
  }
  function actionPin(s:S,action:Action,at:Snapshot):ActionPin|null{
    try{
      if(!actualPin(s,at.pin)||!idle())return null;
      const foot=host.pinAction(s,action);
      return foot?.current(false)&&actualPin(s,at.pin)&&idle()?foot:null;
    }catch{return null;}
  }
  function counters(){
    return {changes:raw.get('SELECT total_changes() AS n',[])?.n,
      schema:raw.get('PRAGMA main.schema_version',[])?.schema_version,dataVersion:raw.get('PRAGMA main.data_version',[])?.data_version};
  }
  function sameCounters(job:Before){
    try{const now=counters();return whole(job.changes)&&whole(job.schema)&&whole(job.dataVersion)&&
      now.changes===job.changes&&now.schema===job.schema&&now.dataVersion===job.dataVersion&&idle();}catch{return false;}
  }
  function read(s:S):OriginalCreekD2View|null {
    const at=snapshot(s);
    if(!at)return null;
    const a=at.image,stage=stageOf(a),op=blocked()?[]:candidates(a).filter(action=>actionPin(s,action,at)!==null);
    if(!actualPin(s,at.pin)||!idle())return null;
    return Object.freeze({frame:at.pin.frame,tick:at.pin.tick,stage,
      parcel:a.parcel?.phase==='sealed'?'carried':a.parcel?.phase??(a.returned.length?'returned':'none'),
      consignmentSeq:a.parcel?.seq??null,publicRevision:at.revision,offers:Object.freeze(op)});
  }
  /** All previous exact journal bytes survive the intended transition.
   * Only the old one original parcel stage or one actual chapter/water
   * receipt can change; a matching scalar alone never identifies a result. */
  function transition(job:Before,at:Snapshot):'full'|'partial'|null{
    const a=job.at.image,b=at.image;
    if(!sameOwnerFacts(a,b))return null;
    if(job.action==='accept-courier')return !a.accepted&&b.accepted&&sameNoPost(a,b)&&flags(a,b)&&
      b.journal.length===a.journal.length+1?'full':null;
    if(!a.accepted||!b.accepted)return null;
    const noJournal=b.journal.length===a.journal.length;
    switch(job.action){
      case 'post-pickup':
        return a.parcel===null&&b.parcel?.phase==='sealed'&&b.parcel.seq>(a.returned[a.returned.length-1]??0)&&
          eq(a.returned,b.returned)&&flags(a,b)&&noJournal?'full':null;
      case 'post-stamp':
        return a.parcel?.phase==='sealed'&&b.parcel?.seq===a.parcel.seq&&b.parcel.phase==='stamped'&&
          eq(a.returned,b.returned)&&flags(a,b)&&noJournal?'full':null;
      case 'post-return-unused':
        return (a.parcel?.phase==='sealed'||a.parcel?.phase==='stamped')&&b.parcel===null&&
          eq([...a.returned,a.parcel.seq],b.returned)&&flags(a,b)&&noJournal?'full':null;
      case 'post-receive':
        if(a.parcel?.phase!=='stamped'||b.parcel?.seq!==a.parcel.seq||b.parcel.phase!=='received'||
           !eq(a.returned,b.returned)||a.prepared||a.water!==null||a.worked||a.witnessed||a.publicRevision!==0||
           b.water!==null||b.worked||b.witnessed||b.publicRevision!==0)return null;
        return b.prepared&&b.journal.length===a.journal.length+1?'full':!b.prepared&&noJournal?'partial':null;
      case 'post-open-sluice':
        if(!sameNoPost(a,b)||!a.prepared||!b.prepared||a.parcel?.phase!=='received'||a.water!==null||
           a.worked||a.witnessed||a.publicRevision!==0||b.water?.requestId!==job.requestId||
           b.water.token!=='d2-formal:'+a.parcel.seq||at.revision!==1||b.witnessed)return null;
        if(b.worked&&b.publicRevision===1&&b.journal.length===a.journal.length+2)return 'full';
        if(b.publicRevision===0&&b.journal.length===a.journal.length+(b.worked?1:0))return 'partial';
        return null;
      case 'witness-minimum':
        return sameNoPost(a,b)&&a.prepared&&b.prepared&&a.worked&&b.worked&&!a.witnessed&&b.witnessed&&
          a.publicRevision===1&&b.publicRevision===1&&waterEqual(a.water,b.water)&&
          b.journal.length===a.journal.length+1?'full':null;
    }
  }
  function actualReceipt(s:S,job:Before,at:Snapshot):'full'|'partial'|null {
    try{
      if(job.session!==s||at.pin.actor!==job.actor||at.pin.visit!==1||at.pin.body!==job.at.pin.body||
         at.pin.member!==job.at.pin.member||at.pin.frame!==job.at.pin.frame||at.pin.tick!==job.at.pin.tick||
         !idle()||!actualPin(s,at.pin))return null;
      const t=transition(job,at);
      if(t===null)return null;
      if(job.action==='post-open-sluice'){
        // A durable U row is not its actual physical publication. Re-pin
        // the new native grid/FLV image on the very same U/current owner.
        const water=host.pinAppliedWater(s,job.requestId);
        if(!water?.current(false)||!actualPin(s,at.pin)||!idle())return null;
      }else if(!actionPin(s,job.action,at))return null;
      return t;
    }catch{return null;}
  }
  function record(job:Before,after:Image|null,status:'committed'|'not-run'){
    known.set(job.ref,Object.freeze({job,after,status}));if(held===job)held=null;
    return answer(status);
  }
  function inspect(s:S,job:Before):CreekOwnD2NativeAnswer {
    const saved=known.get(job.ref),at=snapshot(s,job.actor);
    if(!at||s!==job.session||at.pin.body!==job.at.pin.body||at.pin.member!==job.at.pin.member)return answer('held');
    if(saved?.job===job){
      // Known exact prior result is not a new action; only a still exact
      // same-source snapshot may resolve it (not arbitrary old refs).
      if(saved.status==='not-run')return answer('not-run');
      return saved.after?.image===at.image.image?answer('historical'):answer('held');
    }
    if(held!==job)return answer('held');
    const real=actualReceipt(s,job,at);
    if(real==='full')return record(job,at.image,'committed');
    if(real==='partial')return answer('held',true);
    if(at.image.image===job.at.image.image&&at.revision===job.at.revision&&sameCounters(job)&&
       actualPin(s,job.at.pin)&&job.station.current(false))return record(job,null,'not-run');
    return answer('held');
  }
  const reply=(s:S,job:Before,out:CreekOwnD2NativeAnswer):CreekOwnD2NativeReply=>
    Object.freeze({...out,readback:()=>inspect(s,job)});
  function settleJournal(s:S,job:Before,at:Snapshot){
    // This has no post or native water call, ever. Only the absent old
    // personal preparation/work/public record at its exact already
    // physically committed native original received/U receipt.
    if(actualReceipt(s,job,at)!=='partial')return;
    if(job.action==='post-receive'&&at.image.parcel?.phase==='received')
      host.chapter.prepareOriginalOwnD2(s,at.image.parcel.seq);
    if(job.action==='post-open-sluice'&&at.image.water?.requestId===job.requestId)
      host.chapter.workOriginalOwnD2(s,job.requestId);
  }
  function noEntry(s:S,actor:string,action:Action,ref:string):CreekOwnD2NativeReply {
    // The exact deliberate ref was seen but never invoked any writer. Retire
    // it even for an ordinary preflight refusal so a later retry cannot
    // become a new action after geometry or permission changes.
    const original=Object.freeze({session:s,actor,action});
    used.add(ref);notEntered.set(ref,original);
    const readback=():CreekOwnD2NativeAnswer=>{
      try{
        const p=host.pinSelection(s);
        return notEntered.get(ref)===original&&!!p&&p.actor===actor&&p.visit===1&&actualPin(s,p)&&idle()?
          answer('not-run'):answer('held');
      }catch{return answer('held');}
    };
    return Object.freeze({...answer('not-run'),readback});
  }
  function inspectUnentered(s:S,entry:Unentered):CreekOwnD2NativeAnswer{
    if(entry.session!==s)return answer('held');
    if(unentered!==entry){
      const done=notEntered.get(entry.ref);
      try{const p=host.pinSelection(s);return done?.session===s&&done.action===entry.action&&p?.actor===done.actor&&
        p.visit===1&&actualPin(s,p)&&idle()?answer('not-run'):answer('held');}catch{return answer('held');}
    }
    const at=snapshot(s);
    if(!at)return answer('held');
    // This exact ref never entered any writer. A real current selected
    // same session may now confirm that definite local non-invocation.
    unentered=null;
    noEntry(s,at.pin.actor,entry.action,entry.ref);
    return answer('not-run');
  }
  function act(s:S,action:Action,ref:string):CreekOwnD2NativeReply{
    if(!originalCreekD2Action(action)||!refOk(ref))return answer('not-run');
    if(invoking)return answer('held');
    if(unentered!==null){
      const entry=unentered;
      return entry.session===s&&entry.action===action&&entry.ref===ref?
        Object.freeze({...inspectUnentered(s,entry),readback:()=>inspectUnentered(s,entry)}):answer('held');
    }
    if(held!==null)return held.session===s&&held.action===action&&held.ref===ref?reply(s,held,inspect(s,held)):answer('held');
    const old=known.get(ref);
    if(old)return old.job.session===s&&old.job.action===action?reply(s,old.job,inspect(s,old.job)):answer('held');
    const never=notEntered.get(ref);
    if(never){
      if(never.session!==s||never.action!==action)return answer('held');
      try{
        const p=host.pinSelection(s);
        if(!p||p.actor!==never.actor||p.visit!==1||!actualPin(s,p)||!idle())return answer('held');
      }catch{return answer('held');}
      // Keep the old no-entry record; a same ref can never invoke.
      return Object.freeze({...answer('not-run'),readback:()=>{
        try{const q=host.pinSelection(s);return notEntered.get(ref)===never&&!!q&&q.actor===never.actor&&q.visit===1&&actualPin(s,q)&&idle()?
          answer('not-run'):answer('held');}catch{return answer('held');}
      }});
    }
    if(used.has(ref))return answer('held');
    const at=snapshot(s);
    if(!at){
      try{
        const p=host.pinSelection(s);
        if(p&&p.visit===1&&actualPin(s,p)&&idle())return noEntry(s,p.actor,action,ref);
      }catch{/* The exact ref did not enter a writer. */}
      const entry=Object.freeze({session:s,action,ref});
      used.add(ref);unentered=entry;
      return Object.freeze({...answer('held'),readback:()=>inspectUnentered(s,entry)});
    }
    const station=actionPin(s,action,at);
    if(!station||!candidates(at.image).includes(action))return noEntry(s,at.pin.actor,action,ref);
    let job:Before;
    try{
      const counts=counters();
      if(!whole(counts.changes)||!whole(counts.schema)||!whole(counts.dataVersion)||!idle()||
         !actualPin(s,at.pin)||!station.current(false))return noEntry(s,at.pin.actor,action,ref);
      job=Object.freeze({session:s,actor:at.pin.actor,ref,action,at,requestId:'d2-own:'+ref,station,...counts});
    }catch{return noEntry(s,at.pin.actor,action,ref);}
    used.add(ref);held=job;invoking=true;
    try{
      switch(action){
        case 'accept-courier':host.chapter.acceptOriginalOwnD2(s);break;
        case 'post-pickup':host.postPickup(s);break;
        case 'post-stamp':host.postStamp(s);break;
        case 'post-receive':host.postReceive(s);break;
        case 'post-return-unused':host.postReturn(s,at.image.parcel!.seq);break;
        case 'post-open-sluice':host.openWater(s,job.requestId);break;
        case 'witness-minimum':host.chapter.witnessOriginalOwnD2(s);break;
      }
      const after=snapshot(s,job.actor);
      if(after!==null&&(action==='post-receive'||action==='post-open-sluice'))settleJournal(s,job,after);
    }catch{/* Actual root/rows below decide; do not compensate or re-run. */}
    finally{invoking=false;}
    return reply(s,job,inspect(s,job));
  }
  function settle(s:S,action:Action,ref:string):CreekOwnD2NativeReply{
    const job=held;
    if(invoking||!job||job.session!==s||job.action!==action||job.ref!==ref||
       action!=='post-receive'&&action!=='post-open-sluice')return answer('held');
    const at=snapshot(s,job.actor);
    if(!at||actualReceipt(s,job,at)!=='partial')return reply(s,job,inspect(s,job));
    invoking=true;
    try{settleJournal(s,job,at);}catch{/* Keep original pending unless true receipt found. */}
    finally{invoking=false;}
    return reply(s,job,inspect(s,job));
  }
  return Object.freeze({read,act,settle,blocked});
}

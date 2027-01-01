/**
 * Selected Dawn personal original postal shift. A pure canonical receipt
 * grammar; it neither creates a native station nor grants any write authority.
 * The first-curtain journal, ordinary inventory and campaign pages are separate.
 */
import {
  parseDawnTwoWaterlineJournal,
  hasDawnTwoWaterlineJournalFrameBound,
} from './r2_dawn_two_waterline_journal.ts';

export const DAWN_POSTAL_FIXED_ID = 'dawn-town:first-shift';
export const DAWN_POSTAL_TABLE = 'r2_dawn_own_postal_shift_v1';
export const DAWN_POSTAL_DDL =
  'CREATE TABLE r2_dawn_own_postal_shift_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit=0),body TEXT NOT NULL) STRICT';
export const DAWN_POSTAL_EMPTY_BODY = '{"events":[],"slot":{"letterRef":null,"custody":"none"},"pending":null}';

export type DawnPostalActionName =
  'choose-postal' | 'take-postal' | 'deliver-postal' | 'return-postal';
export type DawnPostalAction = Readonly<{
  action: DawnPostalActionName; ref: string; attemptEpoch: string;
}>;
type ReceiptHead = DawnPostalAction & Readonly<{
  frame: number; tick: number; turnRef: string; bodyRef: string;
  terrainEpochRef: string; officeReceiptRef: string; stationRef: string;
}>;
export type DawnPostalReceipt =
  (ReceiptHead & Readonly<{action:'choose-postal'; station:'office'; letterRef:null}>) |
  (ReceiptHead & Readonly<{action:'take-postal'|'return-postal'; station:'dispatch'; letterRef:string}>) |
  (ReceiptHead & Readonly<{action:'deliver-postal'; station:'relay'; letterRef:string}>);
export type DawnPostalJournal = Readonly<{
  events: readonly DawnPostalReceipt[];
  /** Actual durable single logical custody slot, validated against full receipts. */
  slot: Readonly<{letterRef:string|null;custody:'none'|'dispatch'|'owner'|'relay'}>;
  pending: DawnPostalReceipt | null;
}>;
export type DawnPostalRequestLookup =
  Readonly<{status:'committed';receipt:DawnPostalReceipt}> |
  Readonly<{status:'pending'|'conflict'|'missing'}>;
export type DawnPostalCustody = Readonly<{
  chosen: boolean; letterRef: string|null; custody: 'none'|'dispatch'|'owner'|'relay';
  firstShiftComplete: boolean;
}>;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const wordPattern=/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const uuid=(v:unknown):v is string=>typeof v==='string'&&uuidPattern.exec(v)?.[0]===v;
const word=(v:unknown):v is string=>typeof v==='string'&&wordPattern.exec(v)?.[0]===v;
const frame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if (!v||typeof v!=='object'||Array.isArray(v)||
      (Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)) return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
function actionName(v:unknown):v is DawnPostalActionName{
  return v==='choose-postal'||v==='take-postal'||v==='deliver-postal'||v==='return-postal';
}
const actionKeys=['action','ref','attemptEpoch'] as const;
export function parseDawnPostalAction(v:unknown):DawnPostalAction|null{
  try{
    if(!exact(v,actionKeys)||!actionName(v.action)||!uuid(v.ref)||!uuid(v.attemptEpoch))return null;
    return Object.freeze({action:v.action,ref:v.ref,attemptEpoch:v.attemptEpoch});
  }catch{return null}
}
const receiptKeys=[...actionKeys,'frame','tick','turnRef','bodyRef','terrainEpochRef',
  'officeReceiptRef','stationRef','station','letterRef'] as const;
function receipt(v:unknown):DawnPostalReceipt|null{
  if(!exact(v,receiptKeys))return null;
  const {action,ref,attemptEpoch,frame:f,tick,turnRef,bodyRef,terrainEpochRef,officeReceiptRef,stationRef,
    station,letterRef}=v;
  if(!actionName(action)||!uuid(ref)||!uuid(attemptEpoch)||!frame(f)||!frame(tick)||tick!==f||!uuid(turnRef)||
     !word(bodyRef)||!word(terrainEpochRef)||!uuid(officeReceiptRef)||!word(stationRef)||
     ref===officeReceiptRef)return null;
  const common={ref,attemptEpoch,frame:f,tick:f,turnRef,bodyRef,terrainEpochRef,officeReceiptRef,stationRef};
  if(action==='choose-postal'&&station==='office'&&letterRef===null)
    return Object.freeze({action,...common,station,letterRef});
  if((action==='take-postal'||action==='return-postal')&&station==='dispatch'&&uuid(letterRef))
    return Object.freeze({action,...common,station,letterRef});
  if(action==='deliver-postal'&&station==='relay'&&uuid(letterRef))
    return Object.freeze({action,...common,station,letterRef});
  return null;
}
type Station=DawnPostalReceipt['station'];
const parsed=new WeakMap<DawnPostalJournal,DawnPostalCustody>();
const slotOf=(state:DawnPostalCustody)=>
  Object.freeze({letterRef:state.letterRef,custody:state.custody});
function ordered(previous:DawnPostalReceipt,next:DawnPostalReceipt):boolean{
  if(previous.terrainEpochRef!==next.terrainEpochRef||
     previous.officeReceiptRef!==next.officeReceiptRef)return false;
  if(next.frame>previous.frame)return true;
  // No synthetic tick: at the same original dispatch foot a newly held
  // letter may be returned in a second native turn before anybody moves.
  return next.frame===previous.frame&&next.tick===previous.tick&&
    previous.action==='take-postal'&&next.action==='return-postal'&&
    previous.stationRef===next.stationRef&&previous.bodyRef===next.bodyRef;
}
function fold(events:readonly DawnPostalReceipt[]):DawnPostalCustody|null{
  let chosen=false,letterRef:string|null=null,custody:DawnPostalCustody['custody']='none';
  let previous:DawnPostalReceipt|null=null;
  const refs=new Set<string>(),turns=new Set<string>(),stations=new Map<Station,string>();
  for(const e of events){
    if(refs.has(e.ref)||turns.has(e.turnRef)||custody==='relay'||
       (previous!==null&&!ordered(previous,e)))return null;
    if(e.letterRef!==null&&(e.letterRef===e.ref||e.letterRef===e.officeReceiptRef||refs.has(e.letterRef)))return null;
    if(letterRef===e.ref)return null;
    const existing=stations.get(e.station);
    if(existing!==undefined&&existing!==e.stationRef)return null;
    for(const [other,id] of stations)if(other!==e.station&&id===e.stationRef)return null;
    stations.set(e.station,e.stationRef);
    switch(e.action){
      case 'choose-postal':
        if(chosen||custody==='owner')return null;
        chosen=true;
        break;
      case 'take-postal':
        if(!chosen||(custody!=='none'&&custody!=='dispatch')||
           letterRef!==null&&e.letterRef!==letterRef)return null;
        letterRef=e.letterRef;
        custody='owner';
        break;
      case 'return-postal':
        if(!chosen||custody!=='owner'||e.letterRef!==letterRef)return null;
        chosen=false;
        custody='dispatch';
        break;
      case 'deliver-postal':
        if(!chosen||custody!=='owner'||e.letterRef!==letterRef)return null;
        custody='relay';
        break;
    }
    refs.add(e.ref);turns.add(e.turnRef);previous=e;
  }
  return Object.freeze({chosen,letterRef,custody,firstShiftComplete:custody==='relay'});
}
/** Canonical structural/custody history only. The native owner must check the
 * real first-curtain receipt, scope, station installation, carrier and clock. */
export function parseDawnPostalJournal(raw:unknown):DawnPostalJournal|null{
  if(typeof raw!=='string')return null;
  try{
    const doc:unknown=JSON.parse(raw);
    if(!exact(doc,['events','slot','pending'])||!Array.isArray(doc.events)||!exact(doc.slot,['letterRef','custody']))return null;
    const events:DawnPostalReceipt[]=[];
    for(const item of doc.events){const r=receipt(item);if(!r)return null;events.push(r)}
    const pending=doc.pending===null?null:receipt(doc.pending);
    const state=fold(events);
    if((doc.pending!==null&&!pending)||!state||
       doc.slot.letterRef!==state.letterRef||doc.slot.custody!==state.custody)return null;
    if(pending&&!fold([...events,pending]))return null;
    const result=Object.freeze({events:Object.freeze(events),slot:slotOf(state),pending});
    if(JSON.stringify(result)!==raw)return null;
    parsed.set(result,state);
    return result;
  }catch{return null}
}
/** No first curtain mutation or implicit selection. The original office
 * commit precedes postal choice, with one same-foot, same-body frame exception. */
export function hasDawnPostalFirstCurtain(
  postal:DawnPostalJournal, rawCurtain:unknown, currentFrame:unknown,currentTick:unknown,
):boolean{
  const curtain=parseDawnTwoWaterlineJournal(rawCurtain);
  if(!parsed.has(postal)||!curtain||!hasDawnTwoWaterlineJournalFrameBound(curtain,currentFrame,currentTick)||
     !frame(currentFrame)||currentTick!==currentFrame)return false;
  if(!postal.events.length&&!postal.pending)return true;
  const office=curtain.office;
  if(!office||curtain.pending!==null)return false;
  const older=[curtain.a,curtain.b,office];
  const follows=(r:DawnPostalReceipt,index:number)=>
    r.officeReceiptRef===office.ref&&r.terrainEpochRef===office.terrainEpochRef&&r.frame<=currentFrame&&
    (r.frame>office.frame||(index===0&&r.action==='choose-postal'&&r.frame===office.frame&&
      r.tick===office.tick&&r.bodyRef===office.bodyRef))&&
    older.every(o=>o!==null&&o.ref!==r.ref&&o.turnRef!==r.turnRef&&o.ref!==r.letterRef);
  return postal.events.every(follows)&&(postal.pending===null||follows(postal.pending,postal.events.length));
}
export function dawnPostalExactRequest(r:DawnPostalReceipt,a:DawnPostalAction):boolean{
  return r.ref===a.ref&&r.attemptEpoch===a.attemptEpoch&&r.action===a.action;
}
export function prepareDawnPostalJournal(before:DawnPostalJournal,evidence:unknown):DawnPostalJournal|null{
  try{
    if(!parsed.has(before)||before.pending!==null)return null;
    const pending=receipt(evidence);
    if(!pending)return null;
    return parseDawnPostalJournal(JSON.stringify({events:before.events,slot:before.slot,pending}));
  }catch{return null}
}
/** A separate warm native ticket must be held by the actual caller. */
export function appendDawnPostalPreparedJournal(before:DawnPostalJournal):DawnPostalJournal|null{
  try{
    if(!parsed.has(before)||!before.pending)return null;
    const events=[...before.events,before.pending],state=fold(events);
    if(!state)return null;
    const slot=slotOf(state);
    return parseDawnPostalJournal(JSON.stringify({events,slot,pending:null}));
  }catch{return null}
}
export function hasDawnPostalExactJournalCas(beforeRaw:unknown,nextRaw:unknown,actionRaw:unknown):boolean{
  const action=parseDawnPostalAction(actionRaw),before=parseDawnPostalJournal(beforeRaw),after=parseDawnPostalJournal(nextRaw);
  if(!action||!before||!after)return false;
  if(before.pending){
    const candidate=appendDawnPostalPreparedJournal(before);
    return dawnPostalExactRequest(before.pending,action)&&candidate!==null&&JSON.stringify(candidate)===nextRaw;
  }
  if(!after.pending||!dawnPostalExactRequest(after.pending,action))return false;
  const candidate=prepareDawnPostalJournal(before,after.pending);
  return candidate!==null&&JSON.stringify(candidate)===nextRaw;
}
/** Pure lookup, not authority, automatic replay, or permission to write.
 * A same ref with changed action/epoch cannot impersonate the original. */
export function lookupDawnPostalRequest(
  s:DawnPostalJournal,input:unknown,
):DawnPostalRequestLookup|null{
  const action=parseDawnPostalAction(input);
  if(!parsed.has(s)||!action)return null;
  const original=s.events.find(e=>e.ref===action.ref);
  if(original)return dawnPostalExactRequest(original,action)
    ?Object.freeze({status:'committed',receipt:original})
    :Object.freeze({status:'conflict'});
  if(s.pending?.ref===action.ref)return Object.freeze({
    status:dawnPostalExactRequest(s.pending,action)?'pending':'conflict',
  });
  return Object.freeze({status:'missing'});
}
type ProjectionHead=Readonly<{
  ref:string;attemptEpoch:string;frame:number;officeReceiptRef:string;stationRef:string;
}>;
export type DawnPostalReceiptProjection=ProjectionHead&(
  Readonly<{action:'choose-postal';station:'office';letterRef:null}> |
  Readonly<{action:'take-postal'|'return-postal';station:'dispatch';letterRef:string}> |
  Readonly<{action:'deliver-postal';station:'relay';letterRef:string}>
);
/** Consumer projection only; a view, history or parsed row is not authority.
 * Preserve the role/action/letter discriminant without exposing body or turn. */
export function projectDawnPostalReceipt(r:DawnPostalReceipt):DawnPostalReceiptProjection{
  const head={ref:r.ref,attemptEpoch:r.attemptEpoch,frame:r.frame,
    officeReceiptRef:r.officeReceiptRef,stationRef:r.stationRef};
  if(r.station==='office')return Object.freeze({action:r.action,...head,station:r.station,letterRef:r.letterRef});
  if(r.station==='dispatch')return Object.freeze({action:r.action,...head,station:r.station,letterRef:r.letterRef});
  return Object.freeze({action:r.action,...head,station:r.station,letterRef:r.letterRef});
}
export function projectDawnPostalProgress(s:DawnPostalJournal){
  const custody=parsed.get(s);
  if(!custody)return null;
  const last=s.events[s.events.length-1];
  return Object.freeze({...custody,last:last?projectDawnPostalReceipt(last):null,awaitingExactReadback:s.pending!==null});
}

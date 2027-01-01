/**
 * Canonical one-owner journal for the explicitly selected native Dawn WEST
 * round-trip. A positive row is not native movement, writer, file, account,
 * terrain or transport authority. Actual endpoint witnesses, the physical
 * file installation and the one native transaction are independently checked.
 */
import {createHash} from 'node:crypto';
import {parseDawnTwoWaterlineJournal} from './r2_dawn_two_waterline_journal.ts';
import {parseDawnPostalJournal} from './r2_dawn_postal_shift_journal.ts';
import {
  hasDawnBookmarkPrerequisites, parseDawnBookmarkJournal, type DawnBookmarkPriorScope,
} from './r2_dawn_return_bookmark_journal.ts';

export const DAWN_WEST_ROUNDTRIP_FORMAT='two-waterlines-postal-bookmark-west-roundtrip-v1' as const;
export const DAWN_WEST_ROUNDTRIP_TABLE='r2_dawn_own_west_roundtrip_v1';
export const DAWN_WEST_ROUNDTRIP_DDL =
  'CREATE TABLE r2_dawn_own_west_roundtrip_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,dawn_room TEXT NOT NULL,creek_room TEXT NOT NULL CHECK(creek_room<>dawn_room),body TEXT NOT NULL) STRICT';
export const DAWN_WEST_ROUNDTRIP_EMPTY_BODY='{"active":{"visit":0,"writerGeneration":0},"outbound":null,"returning":null}';

export type DawnWestRoundtripActionName='depart-west'|'return-west';
export type DawnWestRoundtripAction=Readonly<{action:DawnWestRoundtripActionName;ref:string;attemptEpoch:string}>;
export type DawnWestRoundtripVisit=0|1|2;
export type DawnWestRoundtripActive=Readonly<{visit:DawnWestRoundtripVisit;writerGeneration:DawnWestRoundtripVisit}>;
export type DawnWestRoundtripEndpoint=Readonly<{
  roomId:string;terrainEpochRef:string;frame:number;tick:number;bodyRef:string;profileDigest:string;
}>;
export type DawnWestRoundtripPrior=Readonly<{
  aRef:string;bRef:string;officeRef:string;deliveryRef:string;letterRef:string;relayStationRef:string;
  lampRef:string;bookmarkRef:string;digest:string;
}>;
type ReceiptHead=Readonly<{
  ref:string;attemptEpoch:string;transferRef:string;
  from:DawnWestRoundtripEndpoint;to:DawnWestRoundtripEndpoint;prior:DawnWestRoundtripPrior;
}>;
export type DawnWestRoundtripOutbound=ReceiptHead&Readonly<{action:'depart-west'}>;
export type DawnWestRoundtripReturn=ReceiptHead&Readonly<{action:'return-west'}>;
export type DawnWestRoundtripReceipt=DawnWestRoundtripOutbound|DawnWestRoundtripReturn;
export type DawnWestRoundtripJournal=Readonly<{
  active:DawnWestRoundtripActive;outbound:DawnWestRoundtripOutbound|null;returning:DawnWestRoundtripReturn|null;
}>;
export type DawnWestRoundtripScope=DawnBookmarkPriorScope&Readonly<{
  dawnRoomId:string;creekRoomId:string;creekTerrainEpochRef:string;creekFrame:number;creekTick:number;
}>;
export type DawnWestRoundtripRequestLookup=Readonly<{status:'committed';receipt:DawnWestRoundtripReceipt}>|
  Readonly<{status:'conflict'|'missing'}>;

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hexPattern=/^[0-9a-f]{64}$/;
const wordPattern=/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const uuid=(v:unknown):v is string=>typeof v==='string'&&uuidPattern.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&hexPattern.exec(v)?.[0]===v;
const word=(v:unknown):v is string=>typeof v==='string'&&wordPattern.exec(v)?.[0]===v;
const framePart=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&
  v>=0&&v<=0xffffffff&&!Object.is(v,-0);
const visitPart=(v:unknown):v is DawnWestRoundtripVisit=>framePart(v)&&(v===0||v===1||v===2);
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||
      (Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const actionKeys=['action','ref','attemptEpoch'] as const;
function readAction(v:unknown):DawnWestRoundtripAction|null{
  if(!exact(v,actionKeys))return null;
  const {action,ref,attemptEpoch}=v;
  if((action!=='depart-west'&&action!=='return-west')||!uuid(ref)||!uuid(attemptEpoch)||ref===attemptEpoch)
    return null;
  return Object.freeze({action,ref,attemptEpoch} as const);
}
export function parseDawnWestRoundtripAction(v:unknown):DawnWestRoundtripAction|null{
  try{return readAction(v);}catch{return null;}
}

const endpointKeys=['roomId','terrainEpochRef','frame','tick','bodyRef','profileDigest'] as const;
function endpoint(v:unknown):DawnWestRoundtripEndpoint|null{
  if(!exact(v,endpointKeys))return null;
  const {roomId,terrainEpochRef,frame,tick,bodyRef,profileDigest}=v;
  if(!word(roomId)||!hex(terrainEpochRef)||!framePart(frame)||!framePart(tick)||frame!==tick||
      !word(bodyRef)||!hex(profileDigest))return null;
  return Object.freeze({roomId,terrainEpochRef,frame,tick,bodyRef,profileDigest});
}
const priorRefKeys=['aRef','bRef','officeRef','deliveryRef','letterRef','relayStationRef','lampRef','bookmarkRef'] as const;
const priorKeys=[...priorRefKeys,'digest'] as const;
function readPrior(v:unknown):DawnWestRoundtripPrior|null{
  if(!exact(v,priorKeys))return null;
  const {aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef,digest}=v;
  if(!uuid(aRef)||!uuid(bRef)||!uuid(officeRef)||!uuid(deliveryRef)||!uuid(letterRef)||!uuid(relayStationRef)||
     !uuid(lampRef)||!uuid(bookmarkRef)||!hex(digest)||
     new Set([aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef]).size!==8)return null;
  return Object.freeze({aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef,digest});
}
function equalPrior(a:DawnWestRoundtripPrior,b:DawnWestRoundtripPrior):boolean{
  return priorKeys.every(k=>a[k]===b[k]);
}

const receiptKeys=[...actionKeys,'transferRef','from','to','prior'] as const;
function receipt(v:unknown):DawnWestRoundtripReceipt|null{
  if(!exact(v,receiptKeys))return null;
  const {action,ref,attemptEpoch,transferRef}=v;
  const from=endpoint(v.from),to=endpoint(v.to),prior=readPrior(v.prior);
  if((action!=='depart-west'&&action!=='return-west')||!uuid(ref)||!uuid(attemptEpoch)||!uuid(transferRef)||
     ref===attemptEpoch||transferRef===attemptEpoch||ref===transferRef||
     !from||!to||!prior||from.roomId===to.roomId||from.terrainEpochRef===to.terrainEpochRef||
     from.bodyRef===to.bodyRef||priorRefKeys.some(k=>prior[k]===ref||prior[k]===transferRef))return null;
  if(action==='depart-west')return Object.freeze({action,ref,attemptEpoch,transferRef,from,to,prior} as const);
  return Object.freeze({action,ref,attemptEpoch,transferRef,from,to,prior} as const);
}
const activeFor=(v:DawnWestRoundtripVisit):DawnWestRoundtripActive=>Object.freeze({visit:v,writerGeneration:v});
const parsed=new WeakSet<DawnWestRoundtripJournal>();
function matchingReturn(outbound:DawnWestRoundtripOutbound,returning:DawnWestRoundtripReturn):boolean{
  // Native clocks are local. Compare history only within the same room.
  // A new authentic H or a sealed same-room reopen may use a fresh body ref.
  return returning.from.roomId===outbound.to.roomId&&returning.to.roomId===outbound.from.roomId&&
    returning.from.terrainEpochRef===outbound.to.terrainEpochRef&&returning.to.terrainEpochRef===outbound.from.terrainEpochRef&&
    returning.from.frame>=outbound.to.frame&&returning.to.frame>=outbound.from.frame&&
    returning.ref!==outbound.ref&&returning.ref!==outbound.transferRef&&
    returning.transferRef!==outbound.ref&&returning.transferRef!==outbound.transferRef&&
    equalPrior(returning.prior,outbound.prior);
}
export function parseDawnWestRoundtripJournal(raw:unknown):DawnWestRoundtripJournal|null{
  // Only two fixed receipts, not an open-ended log. Re-encoding rejects
  // duplicate keys, extra keys and alternate spellings of the same values.
  if(typeof raw!=='string'||raw.length>8192)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!exact(v,['active','outbound','returning'])||!exact(v.active,['visit','writerGeneration'])||
       !visitPart(v.active.visit)||v.active.writerGeneration!==v.active.visit)return null;
    const outbound=v.outbound===null?null:receipt(v.outbound),returning=v.returning===null?null:receipt(v.returning);
    if((v.outbound!==null&&outbound?.action!=='depart-west')||(v.returning!==null&&returning?.action!=='return-west'))return null;
    if(outbound&&outbound.action!=='depart-west'||returning&&returning.action!=='return-west')return null;
    if(returning&&(!outbound||!matchingReturn(outbound,returning)))return null;
    const visit=returning?2:outbound?1:0;
    if(v.active.visit!==visit)return null;
    const state=Object.freeze({active:activeFor(visit),outbound,returning});
    if(JSON.stringify(state)!==raw)return null;
    parsed.add(state);return state;
  }catch{return null;}
}

function readHistory(rawCurtain:unknown,rawPostal:unknown,rawBookmark:unknown,scope:DawnBookmarkPriorScope){
  if(typeof rawCurtain!=='string'||typeof rawPostal!=='string'||typeof rawBookmark!=='string')return null;
  const curtain=parseDawnTwoWaterlineJournal(rawCurtain),postal=parseDawnPostalJournal(rawPostal),
    bookmark=parseDawnBookmarkJournal(rawBookmark);
  if(!curtain||!postal||!bookmark||!hasDawnBookmarkPrerequisites(bookmark,rawCurtain,rawPostal,scope))return null;
  return {curtain,postal,bookmark,rawCurtain,rawPostal,rawBookmark};
}
function readComplete(h:NonNullable<ReturnType<typeof readHistory>>,s:DawnBookmarkPriorScope){
  const {a,b,office,pending}=h.curtain,{lamp,bookmark}=h.bookmark,delivered=h.postal.events.at(-1);
  if(!a||!b||!office||pending!==null||h.postal.pending!==null||h.bookmark.pending!==null||!lamp||!bookmark||
     delivered?.action!=='deliver-postal'||h.postal.slot.custody!=='relay'||
     h.postal.slot.letterRef!==delivered.letterRef||delivered.stationRef!==s.relayStationRef)return null;
  const prior=readPrior({aRef:a.ref,bRef:b.ref,officeRef:office.ref,deliveryRef:delivered.ref,
    letterRef:delivered.letterRef,relayStationRef:s.relayStationRef,lampRef:lamp.ref,bookmarkRef:bookmark.ref,
    digest:createHash('sha256').update(JSON.stringify(['r2-dawn-west-roundtrip-prior@1',
      s.terrainEpochRef,s.dispatchStationRef,s.relayStationRef,h.rawCurtain,h.rawPostal,h.rawBookmark]),'utf8').digest('hex')});
  if(!prior)return null;
  const used=new Set<string>([s.dispatchStationRef,s.relayStationRef,delivered.letterRef]);
  for(const e of [a,b,office,lamp,bookmark]){used.add(e.ref);used.add(e.turnRef);}
  for(const e of h.postal.events){used.add(e.ref);used.add(e.turnRef);used.add(e.stationRef);}
  return {prior,used,bookmarkFrame:bookmark.frame};
}
/** This is only an exact commitment to the actual preceding rows. The native
 * caller must read them all from its own installed original archive and check
 * real incumbent/station identity independently. No cross-file copying. */
export function readDawnWestRoundtripPrior(rawCurtain:unknown,rawPostal:unknown,rawBookmark:unknown,
    scope:DawnBookmarkPriorScope):DawnWestRoundtripPrior|null{
  try{
    const history=readHistory(rawCurtain,rawPostal,rawBookmark,scope);
    return history?readComplete(history,scope)?.prior??null:null;
  }catch{return null;}
}
export function hasDawnWestRoundtripPrerequisites(s:DawnWestRoundtripJournal,rawCurtain:unknown,
    rawPostal:unknown,rawBookmark:unknown,scope:DawnWestRoundtripScope):boolean{
  try{
    const {dawnRoomId,creekRoomId,creekTerrainEpochRef,creekFrame,creekTick,terrainEpochRef,frame}=scope;
    if(!parsed.has(s)||!word(dawnRoomId)||!word(creekRoomId)||dawnRoomId===creekRoomId||
       !hex(creekTerrainEpochRef)||creekTerrainEpochRef===terrainEpochRef||
       !framePart(creekFrame)||!framePart(creekTick)||creekFrame!==creekTick)return false;
    const history=readHistory(rawCurtain,rawPostal,rawBookmark,scope);
    if(!history)return false;
    if(s.outbound===null)return true; // prior original activities may still be in progress.
    const done=readComplete(history,scope);
    if(!done)return false;
    const matches=(e:DawnWestRoundtripEndpoint,side:'dawn'|'creek')=>
      side==='dawn'?e.roomId===dawnRoomId&&e.terrainEpochRef===terrainEpochRef&&e.frame<=frame:
        e.roomId===creekRoomId&&e.terrainEpochRef===creekTerrainEpochRef&&e.frame<=creekFrame;
    const own=(r:DawnWestRoundtripReceipt)=>equalPrior(r.prior,done.prior)&&
      !done.used.has(r.ref)&&!done.used.has(r.transferRef);
    const go=s.outbound,back=s.returning;
    return own(go)&&go.from.frame>done.bookmarkFrame&&matches(go.from,'dawn')&&matches(go.to,'creek')&&
      (back===null||own(back)&&matches(back.from,'creek')&&matches(back.to,'dawn'));
  }catch{return false;}
}

export function dawnWestRoundtripExactRequest(r:DawnWestRoundtripReceipt,a:DawnWestRoundtripAction):boolean{
  return r.action===a.action&&r.ref===a.ref&&r.attemptEpoch===a.attemptEpoch;
}
/** Prepare the one proposed CAS body, not a pending intent. Never call this
 * to retry an unknown native transaction. Exact committed readback is separate. */
export function appendDawnWestRoundtripJournal(before:DawnWestRoundtripJournal,
    evidence:unknown):DawnWestRoundtripJournal|null{
  try{
    if(!parsed.has(before)||before.returning!==null)return null;
    const r=receipt(evidence);
    if(!r)return null;
    if(r.action==='depart-west'){
      if(before.active.visit!==0||before.outbound!==null)return null;
      return parseDawnWestRoundtripJournal(JSON.stringify({active:activeFor(1),outbound:r,returning:null}));
    }
    if(before.active.visit!==1||before.outbound===null||!matchingReturn(before.outbound,r))return null;
    return parseDawnWestRoundtripJournal(JSON.stringify({active:activeFor(2),outbound:before.outbound,returning:r}));
  }catch{return null;}
}
/** Byte-exact grammar under the caller's one actual native transaction. */
export function hasDawnWestRoundtripExactJournalCas(beforeRaw:unknown,nextRaw:unknown,actionRaw:unknown):boolean{
  const action=parseDawnWestRoundtripAction(actionRaw),before=parseDawnWestRoundtripJournal(beforeRaw),
    next=parseDawnWestRoundtripJournal(nextRaw);
  if(!action||!before||!next)return false;
  const r=action.action==='depart-west'?next.outbound:next.returning;
  if(!r||!dawnWestRoundtripExactRequest(r,action))return false;
  const appended=appendDawnWestRoundtripJournal(before,r);
  return appended!==null&&JSON.stringify(appended)===nextRaw;
}
export function lookupDawnWestRoundtripRequest(s:DawnWestRoundtripJournal,
    input:unknown):DawnWestRoundtripRequestLookup|null{
  const a=parseDawnWestRoundtripAction(input);
  if(!a||!parsed.has(s))return null;
  const r=s.outbound?.ref===a.ref?s.outbound:s.returning?.ref===a.ref?s.returning:null;
  if(r&&dawnWestRoundtripExactRequest(r,a))return Object.freeze({status:'committed',receipt:r} as const);
  if(r||s.outbound?.transferRef===a.ref||s.returning?.transferRef===a.ref)
    return Object.freeze({status:'conflict'} as const);
  // Not proof the transaction failed. Only a native caller that has an
  // independently positive original rollback can expose a definite refusal.
  return Object.freeze({status:'missing'} as const);
}

export type DawnWestRoundtripReceiptProjection=Readonly<{
  action:DawnWestRoundtripActionName;ref:string;attemptEpoch:string;fromVisit:0|1;toVisit:1|2;
}>;
export function projectDawnWestRoundtripReceipt(r:DawnWestRoundtripReceipt):DawnWestRoundtripReceiptProjection {
  return r.action==='depart-west'?Object.freeze({action:r.action,ref:r.ref,attemptEpoch:r.attemptEpoch,
    fromVisit:0,toVisit:1} as const):Object.freeze({action:r.action,ref:r.ref,attemptEpoch:r.attemptEpoch,
    fromVisit:1,toVisit:2} as const);
}
export function projectDawnWestRoundtripProgress(s:DawnWestRoundtripJournal){
  if(!parsed.has(s))return null;
  return Object.freeze({visit:s.active.visit,outbound:s.outbound?projectDawnWestRoundtripReceipt(s.outbound):null,
    returning:s.returning?projectDawnWestRoundtripReceipt(s.returning):null});
}

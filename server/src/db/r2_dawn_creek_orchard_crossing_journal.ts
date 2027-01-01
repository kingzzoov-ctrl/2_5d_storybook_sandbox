/** The new explicit Dawn→Creek→Orchard first journey has exactly one
 * current visit. This is a byte grammar, not DB, owner, geometry, or writer
 * authority. Only the selected physical file performs its native CAS. */
import type { DawnWestRoundtripEndpoint,DawnWestRoundtripPrior } from './r2_dawn_west_roundtrip_journal.ts';

export const DAWN_CREEK_ORCHARD_FORMAT='two-waterlines-postal-bookmark-creek-orchard-v1' as const;
export const DAWN_CREEK_ORCHARD_CROSSING_TABLE='r2_dawn_own_creek_orchard_crossing_v1';
export const DAWN_CREEK_ORCHARD_CROSSING_DDL=
  'CREATE TABLE r2_dawn_own_creek_orchard_crossing_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,dawn_room TEXT NOT NULL,creek_room TEXT NOT NULL CHECK(creek_room<>dawn_room),orchard_room TEXT NOT NULL CHECK(orchard_room<>dawn_room AND orchard_room<>creek_room),body TEXT NOT NULL) STRICT';
export const DAWN_CREEK_ORCHARD_CROSSING_EMPTY_BODY='{"active":{"visit":0,"writerGeneration":0,"region":"dawn"},"receipts":[]}';
export type DawnCreekOrchardRegion='dawn'|'creek'|'orchard';
export type DawnCreekOrchardVisit=0|1|2|3|4;
export type DawnCreekOrchardCrossingActionName='depart-west'|'depart-north'|'return-north'|'return-west';
export type DawnCreekOrchardCrossingAction=Readonly<{action:DawnCreekOrchardCrossingActionName;ref:string;attemptEpoch:string}>;
export type DawnCreekOrchardChapterAnchor=Readonly<{ref:string;digest:string}>;
export type CreekOrchardChapterAnchor=DawnCreekOrchardChapterAnchor;
export type DawnCreekOrchardCrossingEdge=Readonly<{
  fromVisit:DawnCreekOrchardVisit;toVisit:DawnCreekOrchardVisit;fromRegion:DawnCreekOrchardRegion;toRegion:DawnCreekOrchardRegion;
}>;
export type DawnCreekOrchardCrossingReceipt=DawnCreekOrchardCrossingAction&DawnCreekOrchardCrossingEdge&Readonly<{
  transferRef:string;from:DawnWestRoundtripEndpoint;to:DawnWestRoundtripEndpoint;
  prior:DawnWestRoundtripPrior;chapter:DawnCreekOrchardChapterAnchor|null;
}>;
export type DawnCreekOrchardCrossingJournal=Readonly<{
  active:Readonly<{visit:DawnCreekOrchardVisit;writerGeneration:DawnCreekOrchardVisit;region:DawnCreekOrchardRegion}>;
  receipts:readonly DawnCreekOrchardCrossingReceipt[];
}>;
export type DawnCreekOrchardCrossingReceiptProjection=DawnCreekOrchardCrossingAction&DawnCreekOrchardCrossingEdge;
export type DawnCreekOrchardCrossingScope=Readonly<{
  rooms:Readonly<Record<DawnCreekOrchardRegion,Readonly<{roomId:string;terrainEpochRef:string;frame:number;tick:number}>>>;
  prior:DawnWestRoundtripPrior|null;chapter:DawnCreekOrchardChapterAnchor|null;
}>;
export type DawnCreekOrchardCrossingLookup=Readonly<{status:'committed';receipt:DawnCreekOrchardCrossingReceipt}>|
  Readonly<{status:'conflict'|'missing'}>;

const uuids=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256=/^[0-9a-f]{64}$/;
const words=/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const uuid=(v:unknown):v is string=>typeof v==='string'&&uuids.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&sha256.exec(v)?.[0]===v;
const word=(v:unknown):v is string=>typeof v==='string'&&words.exec(v)?.[0]===v;
const uintFrame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
const actionNames=['depart-west','depart-north','return-north','return-west'] as const;
const regionNames=['dawn','creek','orchard'] as const;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||
     (Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const actionKeys=['action','ref','attemptEpoch'] as const;
function actionValue(action:unknown,ref:unknown,attemptEpoch:unknown):DawnCreekOrchardCrossingAction|null{
  if(!actionNames.some(x=>x===action)||!uuid(ref)||!uuid(attemptEpoch)||ref===attemptEpoch)return null;
  return Object.freeze({action:action as DawnCreekOrchardCrossingActionName,ref,attemptEpoch});
}
export function parseDawnCreekOrchardCrossingAction(raw:unknown):DawnCreekOrchardCrossingAction|null{
  try{
    if(typeof raw==='string'){
      if(raw.length>256)return null;
      const a=parseDawnCreekOrchardCrossingAction(JSON.parse(raw));
      return a!==null&&JSON.stringify(a)===raw?a:null;
    }
    return exact(raw,actionKeys)?actionValue(raw.action,raw.ref,raw.attemptEpoch):null;
  }catch{return null;}
}
const endpointKeys=['roomId','terrainEpochRef','frame','tick','bodyRef','profileDigest'] as const;
function readEndpoint(v:unknown):DawnWestRoundtripEndpoint|null{
  if(!exact(v,endpointKeys))return null;
  const {roomId,terrainEpochRef,frame,tick,bodyRef,profileDigest}=v;
  if(!word(roomId)||!hex(terrainEpochRef)||!uintFrame(frame)||!uintFrame(tick)||frame!==tick||
     !hex(bodyRef)||!hex(profileDigest))return null;
  return Object.freeze({roomId,terrainEpochRef,frame,tick,bodyRef,profileDigest});
}
const priorRefs=['aRef','bRef','officeRef','deliveryRef','letterRef','relayStationRef','lampRef','bookmarkRef'] as const;
const priorKeys=[...priorRefs,'digest'] as const;
function readPrior(v:unknown):DawnWestRoundtripPrior|null{
  if(!exact(v,priorKeys))return null;
  const {aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef,digest}=v;
  if(!uuid(aRef)||!uuid(bRef)||!uuid(officeRef)||!uuid(deliveryRef)||!uuid(letterRef)||!uuid(relayStationRef)||
     !uuid(lampRef)||!uuid(bookmarkRef)||!hex(digest)||
     new Set([aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef]).size!==8)return null;
  return Object.freeze({aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef,digest});
}
const chapterKeys=['ref','digest'] as const;
function readChapter(v:unknown):DawnCreekOrchardChapterAnchor|null{
  return exact(v,chapterKeys)&&uuid(v.ref)&&hex(v.digest)?Object.freeze({ref:v.ref,digest:v.digest}):null;
}
const equalPrior=(a:DawnWestRoundtripPrior,b:DawnWestRoundtripPrior)=>priorKeys.every(k=>a[k]===b[k]);
const equalChapter=(a:DawnCreekOrchardChapterAnchor|null,b:DawnCreekOrchardChapterAnchor|null)=>
  a===null?b===null:b!==null&&a.ref===b.ref&&a.digest===b.digest;

const edge=(fromVisit:DawnCreekOrchardVisit,toVisit:DawnCreekOrchardVisit,
    fromRegion:DawnCreekOrchardRegion,toRegion:DawnCreekOrchardRegion):DawnCreekOrchardCrossingEdge=>
  Object.freeze({fromVisit,toVisit,fromRegion,toRegion});
const edges=Object.freeze({
  leaveDawn:edge(0,1,'dawn','creek'),leaveCreekNorth:edge(1,2,'creek','orchard'),
  retreatCreekWest:edge(1,2,'creek','dawn'),returnOrchard:edge(2,3,'orchard','creek'),
  returnCreekWest:edge(3,4,'creek','dawn'),
});
function next(active:DawnCreekOrchardCrossingJournal['active'],action:DawnCreekOrchardCrossingActionName){
  const {visit,region}=active;
  if(visit===0&&region==='dawn'&&action==='depart-west')return edges.leaveDawn;
  if(visit===1&&region==='creek'&&action==='depart-north')return edges.leaveCreekNorth;
  if(visit===1&&region==='creek'&&action==='return-west')return edges.retreatCreekWest;
  if(visit===2&&region==='orchard'&&action==='return-north')return edges.returnOrchard;
  if(visit===3&&region==='creek'&&action==='return-west')return edges.returnCreekWest;
  return null; // both genuine Dawn returns terminate this first journey
}
const activeFor=(visit:DawnCreekOrchardVisit,region:DawnCreekOrchardRegion)=>
  Object.freeze({visit,writerGeneration:visit,region});
const parsed=new WeakSet<DawnCreekOrchardCrossingJournal>();
export function nextDawnCreekOrchardCrossing(s:DawnCreekOrchardCrossingJournal,action:DawnCreekOrchardCrossingActionName){
  return parsed.has(s)?next(s.active,action):null;
}
const receiptKeys=[...actionKeys,'fromVisit','toVisit','fromRegion','toRegion','transferRef','from','to','prior','chapter'] as const;
function readReceipt(v:unknown,e:DawnCreekOrchardCrossingEdge):DawnCreekOrchardCrossingReceipt|null{
  if(!exact(v,receiptKeys))return null;
  const a=actionValue(v.action,v.ref,v.attemptEpoch),from=readEndpoint(v.from),to=readEndpoint(v.to),
    prior=readPrior(v.prior),chapter=readChapter(v.chapter),transferRef=v.transferRef;
  if(!a||!from||!to||!prior||!uuid(transferRef)||transferRef===a.ref||transferRef===a.attemptEpoch||
     v.fromVisit!==e.fromVisit||v.toVisit!==e.toVisit||v.fromRegion!==e.fromRegion||v.toRegion!==e.toRegion||
     from.roomId===to.roomId||from.terrainEpochRef===to.terrainEpochRef||from.bodyRef===to.bodyRef||
     priorRefs.some(k=>prior[k]===a.ref||prior[k]===transferRef||prior[k]===a.attemptEpoch||prior[k]===chapter?.ref)||
     (v.chapter!==null&&chapter===null)||chapter?.ref===a.ref||chapter?.ref===transferRef||chapter?.ref===a.attemptEpoch)return null;
  if((a.action==='depart-west'&&chapter!==null)||
     ((a.action==='depart-north'||a.action==='return-north'||e.fromVisit===3)&&chapter===null))return null;
  return Object.freeze({...a,...e,transferRef,from,to,prior,chapter});
}
export function parseDawnCreekOrchardCrossingJournal(raw:unknown):DawnCreekOrchardCrossingJournal|null{
  if(typeof raw!=='string'||raw.length>16384)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!exact(v,['active','receipts'])||!exact(v.active,['visit','writerGeneration','region'])||
       !Array.isArray(v.receipts)||v.receipts.length>4)return null;
    let active=activeFor(0,'dawn');
    const receipts:DawnCreekOrchardCrossingReceipt[]=[],used=new Set<string>(),
      pins=new Map<DawnCreekOrchardRegion,DawnWestRoundtripEndpoint>();
    function pin(region:DawnCreekOrchardRegion,e:DawnWestRoundtripEndpoint):boolean{
      const old=pins.get(region);
      if(old&&(old.roomId!==e.roomId||old.terrainEpochRef!==e.terrainEpochRef||old.frame>e.frame))return false;
      for(const [key,p] of pins)if(key!==region&&(p.roomId===e.roomId||p.terrainEpochRef===e.terrainEpochRef))return false;
      pins.set(region,e);return true;
    }
    for(const value of v.receipts as unknown[]){
      if(!exact(value,receiptKeys))return null;
      const a=actionValue(value.action,value.ref,value.attemptEpoch),e=a?next(active,a.action):null,r=e?readReceipt(value,e):null,
        prior=receipts[0]?.prior,preceding=receipts.at(-1);
      if(!r||!e||prior&&!equalPrior(prior,r.prior)||
         (r.fromVisit>=2&&(!preceding||!equalChapter(preceding.chapter,r.chapter)))||
         [r.ref,r.transferRef,r.attemptEpoch].some(k=>used.has(k))||
         (r.chapter!==null&&used.has(r.chapter.ref))||
         !pin(r.fromRegion,r.from)||!pin(r.toRegion,r.to))return null;
      used.add(r.ref);used.add(r.transferRef);used.add(r.attemptEpoch);
      receipts.push(r);active=activeFor(e.toVisit,e.toRegion);
    }
    if(v.active.visit!==active.visit||v.active.writerGeneration!==active.writerGeneration||v.active.region!==active.region)return null;
    const s=Object.freeze({active,receipts:Object.freeze(receipts)});
    if(JSON.stringify(s)!==raw)return null;
    parsed.add(s);return s;
  }catch{return null;}
}
export function reduceDawnCreekOrchardCrossing(s:DawnCreekOrchardCrossingJournal,
    value:unknown):DawnCreekOrchardCrossingJournal|null{
  try{
    if(!parsed.has(s)||!exact(value,receiptKeys))return null;
    const a=actionValue(value.action,value.ref,value.attemptEpoch),e=a?next(s.active,a.action):null,r=e?readReceipt(value,e):null;
    return e&&r?parseDawnCreekOrchardCrossingJournal(JSON.stringify({
      active:activeFor(e.toVisit,e.toRegion),receipts:[...s.receipts,r],
    })):null;
  }catch{return null;}
}
export function hasDawnCreekOrchardExactCrossingJournalCas(beforeRaw:unknown,nextRaw:unknown,actionRaw:unknown):boolean{
  const a=parseDawnCreekOrchardCrossingAction(actionRaw),before=parseDawnCreekOrchardCrossingJournal(beforeRaw),
    n=parseDawnCreekOrchardCrossingJournal(nextRaw),r=n?.receipts.at(-1);
  if(!a||!before||!n||!r||!sameAction(a,r))return false;
  const exactNext=reduceDawnCreekOrchardCrossing(before,r);
  return exactNext!==null&&JSON.stringify(exactNext)===nextRaw;
}
const sameAction=(a:DawnCreekOrchardCrossingAction,b:DawnCreekOrchardCrossingAction)=>
  a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
export function lookupDawnCreekOrchardCrossing(s:DawnCreekOrchardCrossingJournal,
    input:unknown):DawnCreekOrchardCrossingLookup|null{
  if(!parsed.has(s))return null;
  const a=parseDawnCreekOrchardCrossingAction(input);
  if(!a)return null;
  const r=s.receipts.find(x=>x.ref===a.ref);
  if(r&&sameAction(a,r))return Object.freeze({status:'committed' as const,receipt:r});
  if(r||s.receipts.some(x=>x.transferRef===a.ref||x.attemptEpoch===a.ref))
    return Object.freeze({status:'conflict' as const});
  // Absence alone never proves that a native write did not happen.
  return Object.freeze({status:'missing' as const});
}
/** Binds history to the actual selected map/checkpoint chain read by File.
 * A valid history cannot decide that any body, operation, or real C is live. */
export function checkDawnCreekOrchardCrossingScope(s:DawnCreekOrchardCrossingJournal,
    scope:DawnCreekOrchardCrossingScope):boolean{
  try{
    if(!parsed.has(s))return false;
    const rooms=regionNames.map(k=>scope.rooms[k]);
    if(!rooms.every(x=>word(x.roomId)&&hex(x.terrainEpochRef)&&uintFrame(x.frame)&&x.tick===x.frame)||
       new Set(rooms.map(x=>x.roomId)).size!==3||new Set(rooms.map(x=>x.terrainEpochRef)).size!==3)return false;
    const prior=scope.prior===null?null:readPrior(scope.prior),
      chapter=scope.chapter===null?null:readChapter(scope.chapter),west=s.receipts[0],last=s.receipts.at(-1);
    if(scope.prior!==null&&!prior||scope.chapter!==null&&!chapter||
       chapter!==null&&(!west||chapter.ref===west.ref||chapter.ref===west.transferRef||chapter.ref===west.attemptEpoch))return false;
    if(s.receipts.length>=2&&(!last||!equalChapter(last.chapter,chapter)))return false;
    const matches=(e:DawnWestRoundtripEndpoint,side:DawnCreekOrchardRegion)=>{
      const r=scope.rooms[side];return e.roomId===r.roomId&&e.terrainEpochRef===r.terrainEpochRef&&e.frame<=r.frame;
    };
    return s.receipts.every(r=>prior!==null&&equalPrior(r.prior,prior)&&
      matches(r.from,r.fromRegion)&&matches(r.to,r.toRegion));
  }catch{return false;}
}
export function projectDawnCreekOrchardCrossingReceipt(r:DawnCreekOrchardCrossingReceipt):DawnCreekOrchardCrossingReceiptProjection{
  const {action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion}=r;
  return Object.freeze({action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion});
}

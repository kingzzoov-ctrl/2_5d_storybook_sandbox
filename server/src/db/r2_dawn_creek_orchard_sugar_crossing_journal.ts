/** Five-room supply journey byte grammar; no identity, geometry, or DB authority.
 * Only the selected native file may bind it to a real Room transfer/CAS. */
import type {DawnWestRoundtripEndpoint,DawnWestRoundtripPrior} from './r2_dawn_west_roundtrip_journal.ts';

export const DAWN_CREEK_ORCHARD_SUGAR_FORMAT='dawn-creek-orchard-sugar-v1' as const;
export const DAWN_CREEK_ORCHARD_SUGAR_CROSSING_TABLE='r2_dawn_own_creek_orchard_sugar_crossing_v1';
export const DAWN_CREEK_ORCHARD_SUGAR_CROSSING_DDL=
  'CREATE TABLE r2_dawn_own_creek_orchard_sugar_crossing_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,dawn_room TEXT NOT NULL,creek_room TEXT NOT NULL CHECK(creek_room<>dawn_room),orchard_room TEXT NOT NULL CHECK(orchard_room<>dawn_room AND orchard_room<>creek_room),ferry_room TEXT NOT NULL CHECK(ferry_room<>dawn_room AND ferry_room<>creek_room AND ferry_room<>orchard_room),sugar_room TEXT NOT NULL CHECK(sugar_room<>dawn_room AND sugar_room<>creek_room AND sugar_room<>orchard_room AND sugar_room<>ferry_room),body TEXT NOT NULL) STRICT';
export const DAWN_CREEK_ORCHARD_SUGAR_CROSSING_EMPTY_BODY='{"active":{"visit":0,"writerGeneration":0,"region":"dawn"},"receipts":[]}';
export const dawnCreekOrchardSugarRegions=Object.freeze(['dawn','creek','orchard','ferry','sugar'] as const);
export const dawnCreekOrchardSugarCrossingActions=Object.freeze([
  'depart-west','depart-north','board-k','land-north','board-north','land-k','return-north','return-west',
] as const);
export type DawnCreekOrchardSugarRegion=typeof dawnCreekOrchardSugarRegions[number];
export type DawnCreekOrchardSugarVisit=0|1|2|3|4|5|6|7|8;
/** New visible service design: 15 real simulation seconds, never wall time. */
export const ORCHARD_SUGAR_FERRY_TICKS=480 as const;
export type DawnCreekOrchardSugarCrossingActionName=typeof dawnCreekOrchardSugarCrossingActions[number];
export type DawnCreekOrchardSugarCrossingAction=Readonly<{
  action:DawnCreekOrchardSugarCrossingActionName;ref:string;attemptEpoch:string;
}>;
export type DawnCreekOrchardSugarAnchor=Readonly<{ref:string;digest:string}>;
export type DawnCreekOrchardSugarCrossingAnchors=Readonly<{
  chapter:DawnCreekOrchardSugarAnchor|null;parcel:DawnCreekOrchardSugarAnchor|null;received:DawnCreekOrchardSugarAnchor|null;
}>;
export type DawnCreekOrchardSugarCrossingEdge=Readonly<{
  fromVisit:DawnCreekOrchardSugarVisit;toVisit:DawnCreekOrchardSugarVisit;
  fromRegion:DawnCreekOrchardSugarRegion;toRegion:DawnCreekOrchardSugarRegion;
}>;
export type DawnCreekOrchardSugarCrossingReceipt=DawnCreekOrchardSugarCrossingAction&DawnCreekOrchardSugarCrossingEdge&
  DawnCreekOrchardSugarCrossingAnchors&Readonly<{
    transferRef:string;from:DawnWestRoundtripEndpoint;to:DawnWestRoundtripEndpoint;prior:DawnWestRoundtripPrior;
  }>;
export type DawnCreekOrchardSugarCrossingJournal=Readonly<{
  active:Readonly<{visit:DawnCreekOrchardSugarVisit;writerGeneration:DawnCreekOrchardSugarVisit;region:DawnCreekOrchardSugarRegion}>;
  receipts:readonly DawnCreekOrchardSugarCrossingReceipt[];
}>;
export type DawnCreekOrchardSugarCrossingReceiptProjection=DawnCreekOrchardSugarCrossingAction&DawnCreekOrchardSugarCrossingEdge;
export type DawnCreekOrchardSugarCrossingScope=DawnCreekOrchardSugarCrossingAnchors&Readonly<{
  rooms:Readonly<Record<DawnCreekOrchardSugarRegion,Readonly<{roomId:string;terrainEpochRef:string;frame:number;tick:number}>>>;
  prior:DawnWestRoundtripPrior|null;bookmarkFrame:number|null;
}>;
export type DawnCreekOrchardSugarCrossingLookup=Readonly<{status:'committed';receipt:DawnCreekOrchardSugarCrossingReceipt}>|
  Readonly<{status:'conflict'|'missing'}>;

const uuids=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256=/^[0-9a-f]{64}$/;
const words=/^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const uuid=(v:unknown):v is string=>typeof v==='string'&&uuids.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&sha256.exec(v)?.[0]===v;
const word=(v:unknown):v is string=>typeof v==='string'&&words.exec(v)?.[0]===v;
const frame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  return !!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&
    Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value'));
}
const actionKeys=['action','ref','attemptEpoch'] as const;
function actionValue(action:unknown,ref:unknown,attemptEpoch:unknown):DawnCreekOrchardSugarCrossingAction|null{
  const found=dawnCreekOrchardSugarCrossingActions.find(k=>k===action);
  return found&&uuid(ref)&&uuid(attemptEpoch)&&ref!==attemptEpoch?Object.freeze({action:found,ref,attemptEpoch}):null;
}
export function parseDawnCreekOrchardSugarCrossingAction(raw:unknown):DawnCreekOrchardSugarCrossingAction|null{
  try{
    if(typeof raw==='string'){
      if(raw.length>256)return null;
      const a=parseDawnCreekOrchardSugarCrossingAction(JSON.parse(raw));
      return a&&JSON.stringify(a)===raw?a:null;
    }
    return exact(raw,actionKeys)?actionValue(raw.action,raw.ref,raw.attemptEpoch):null;
  }catch{return null;}
}

const endpoints=['roomId','terrainEpochRef','frame','tick','bodyRef','profileDigest'] as const;
function readEndpoint(v:unknown):DawnWestRoundtripEndpoint|null{
  if(!exact(v,endpoints))return null;
  const {roomId,terrainEpochRef,frame:f,tick,bodyRef,profileDigest}=v;
  return word(roomId)&&hex(terrainEpochRef)&&frame(f)&&tick===f&&hex(bodyRef)&&hex(profileDigest)?
    Object.freeze({roomId,terrainEpochRef,frame:f,tick,bodyRef,profileDigest}):null;
}
const priorRefs=['aRef','bRef','officeRef','deliveryRef','letterRef','relayStationRef','lampRef','bookmarkRef'] as const;
const priorKeys=[...priorRefs,'digest'] as const;
function readPrior(v:unknown):DawnWestRoundtripPrior|null{
  if(!exact(v,priorKeys))return null;
  const {aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef,digest}=v;
  if(!uuid(aRef)||!uuid(bRef)||!uuid(officeRef)||!uuid(deliveryRef)||!uuid(letterRef)||!uuid(relayStationRef)||
     !uuid(lampRef)||!uuid(bookmarkRef)||!hex(digest)||new Set(priorRefs.map(k=>v[k])).size!==8)return null;
  return Object.freeze({aRef,bRef,officeRef,deliveryRef,letterRef,relayStationRef,lampRef,bookmarkRef,digest});
}
const anchorKeys=['chapter','parcel','received'] as const;
function anchor(v:unknown):DawnCreekOrchardSugarAnchor|null{
  return exact(v,['ref','digest'])&&uuid(v.ref)&&hex(v.digest)?Object.freeze({ref:v.ref,digest:v.digest}):null;
}
const sameAnchor=(a:DawnCreekOrchardSugarAnchor|null,b:DawnCreekOrchardSugarAnchor|null)=>
  a===null?b===null:b!==null&&a.ref===b.ref&&a.digest===b.digest;
const samePrior=(a:DawnWestRoundtripPrior,b:DawnWestRoundtripPrior)=>priorKeys.every(k=>a[k]===b[k]);
const activeFor=(visit:DawnCreekOrchardSugarVisit,region:DawnCreekOrchardSugarRegion)=>Object.freeze({visit,writerGeneration:visit,region});
const leg=(fromVisit:DawnCreekOrchardSugarVisit,toVisit:DawnCreekOrchardSugarVisit,
    fromRegion:DawnCreekOrchardSugarRegion,toRegion:DawnCreekOrchardSugarRegion):DawnCreekOrchardSugarCrossingEdge=>
  Object.freeze({fromVisit,toVisit,fromRegion,toRegion});
const edges=Object.freeze({
  start:leg(0,1,'dawn','creek'), north:leg(1,2,'creek','orchard'), boardK:leg(2,3,'orchard','ferry'),
  atNorth:leg(3,4,'ferry','sugar'), boardNorth:leg(4,5,'sugar','ferry'), atK:leg(5,6,'ferry','orchard'),
  toCreek:leg(6,7,'orchard','creek'), home:leg(7,8,'creek','dawn'),
  creekRetreat:leg(1,2,'creek','dawn'), orchardRetreat:leg(2,3,'orchard','creek'), retreatHome:leg(3,4,'creek','dawn'),
});
function next(a:DawnCreekOrchardSugarCrossingJournal['active'],op:DawnCreekOrchardSugarCrossingActionName){
  const {visit,region}=a;
  switch(region){
    case 'dawn':return visit===0&&op==='depart-west'?edges.start:null;
    case 'creek':return visit===1?(op==='depart-north'?edges.north:op==='return-west'?edges.creekRetreat:null):
      op==='return-west'?(visit===7?edges.home:visit===3?edges.retreatHome:null):null;
    case 'orchard':return visit===2?(op==='board-k'?edges.boardK:op==='return-north'?edges.orchardRetreat:null):
      visit===6&&op==='return-north'?edges.toCreek:null;
    case 'ferry':return visit===3&&op==='land-north'?edges.atNorth:visit===5&&op==='land-k'?edges.atK:null;
    case 'sugar':return visit===4&&op==='board-north'?edges.boardNorth:null;
  }
}
export function dawnCreekOrchardSugarFerryRemaining(s:DawnCreekOrchardSugarCrossingJournal,n:number):number|null{
  if(!parsed.has(s)||s.active.region!=='ferry'||!frame(n))return null;
  const board=s.receipts.at(-1);
  if(!board||(board.action!=='board-k'&&board.action!=='board-north')||board.toRegion!=='ferry'||
    board.to.frame>0xffffffff-ORCHARD_SUGAR_FERRY_TICKS||n<board.to.frame)return null;
  return Math.max(0,board.to.frame+ORCHARD_SUGAR_FERRY_TICKS-n);
}
export const dcosVoyageFramesLeft=dawnCreekOrchardSugarFerryRemaining;
const parsed=new WeakSet<DawnCreekOrchardSugarCrossingJournal>();
export function nextDawnCreekOrchardSugarCrossing(s:DawnCreekOrchardSugarCrossingJournal,op:DawnCreekOrchardSugarCrossingActionName){
  return parsed.has(s)?next(s.active,op):null;
}
const receiptKeys=[...actionKeys,'fromVisit','toVisit','fromRegion','toRegion','transferRef','from','to','prior',...anchorKeys] as const;
function readReceipt(v:unknown,e:DawnCreekOrchardSugarCrossingEdge):DawnCreekOrchardSugarCrossingReceipt|null{
  if(!exact(v,receiptKeys))return null;
  const a=actionValue(v.action,v.ref,v.attemptEpoch),from=readEndpoint(v.from),to=readEndpoint(v.to),prior=readPrior(v.prior);
  const {transferRef}=v,chapter=anchor(v.chapter),parcel=anchor(v.parcel),received=anchor(v.received);
  if(!a||!from||!to||!prior||!uuid(transferRef)||
     v.fromVisit!==e.fromVisit||v.toVisit!==e.toVisit||v.fromRegion!==e.fromRegion||v.toRegion!==e.toRegion||
     from.roomId===to.roomId||from.terrainEpochRef===to.terrainEpochRef||from.bodyRef===to.bodyRef||
     (v.chapter!==null&&!chapter)||(v.parcel!==null&&!parcel)||(v.received!==null&&!received))return null;
  const refs=[a.ref,a.attemptEpoch,transferRef,...priorRefs.map(k=>prior[k]),
    ...[chapter,parcel,received].flatMap(x=>x?[x.ref]:[])];
  if(new Set(refs).size!==refs.length||
     e===edges.start&&(chapter||parcel||received)||
     (e===edges.north||e.fromVisit>=2)&&!chapter||
     (e===edges.north||e===edges.creekRetreat)&&(parcel||received)||
     (e===edges.boardK||e===edges.atNorth||e===edges.boardNorth||e===edges.atK||e===edges.toCreek||e===edges.home)&&!parcel||
     (e===edges.boardK||e===edges.atNorth||e===edges.orchardRetreat||e===edges.retreatHome)&&received||
     (a.action==='board-k'||a.action==='board-north')&&to.frame>0xffffffff-ORCHARD_SUGAR_FERRY_TICKS)return null;
  return Object.freeze({...a,...e,transferRef,from,to,prior,chapter,parcel,received});
}

export function parseDawnCreekOrchardSugarCrossingJournal(raw:unknown):DawnCreekOrchardSugarCrossingJournal|null{
  if(typeof raw!=='string'||raw.length>32768)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!exact(v,['active','receipts'])||!exact(v.active,['visit','writerGeneration','region'])||
       !Array.isArray(v.receipts)||v.receipts.length>8)return null;
    let active=activeFor(0,'dawn');
    const receipts:DawnCreekOrchardSugarCrossingReceipt[]=[],ops=new Set<string>(),anchors=new Set<string>();
    const lastPin=new Map<DawnCreekOrchardSugarRegion,DawnWestRoundtripEndpoint>(),bodyRefs=new Set<string>();
    function pin(region:DawnCreekOrchardSugarRegion,e:DawnWestRoundtripEndpoint){
      const old=lastPin.get(region);
      if(old&&(old.roomId!==e.roomId||old.terrainEpochRef!==e.terrainEpochRef||old.frame>e.frame))return false;
      for(const [key,p] of lastPin)if(key!==region&&(p.roomId===e.roomId||p.terrainEpochRef===e.terrainEpochRef))return false;
      lastPin.set(region,e);return true;
    }
    for(const value of v.receipts as unknown[]){
      if(!exact(value,receiptKeys))return null;
      const a=actionValue(value.action,value.ref,value.attemptEpoch),e=a?next(active,a.action):null,r=e?readReceipt(value,e):null;
      const p=receipts.at(-1);
      if(!r||!e||p&&!samePrior(p.prior,r.prior)||
         p&&p.toRegion!==r.fromRegion||
         p&&p.toVisit!==r.fromVisit||
         r.fromVisit>=2&&(!p||!sameAnchor(p.chapter,r.chapter))||
         r.fromVisit>=3&&(!p||!sameAnchor(p.parcel,r.parcel))||
         r.fromVisit>=5&&(!p||!sameAnchor(p.received,r.received))||
         (r.action==='land-north'||r.action==='land-k')&&(!p||p.toRegion!=='ferry'||
           r.from.frame-p.to.frame<ORCHARD_SUGAR_FERRY_TICKS)||
         [r.ref,r.transferRef,r.attemptEpoch].some(k=>ops.has(k)||anchors.has(k))||
         anchorKeys.some(k=>r[k]!==null&&ops.has(r[k]!.ref))||
         bodyRefs.has(r.to.bodyRef)||bodyRefs.has(r.from.bodyRef)&&r.from.bodyRef!==p?.to.bodyRef||
         !pin(r.fromRegion,r.from)||!pin(r.toRegion,r.to))return null;
      // A fresh body ref is required for every staged target, but the next
      // source may lawfully be a new restored physical body after cold open.
      bodyRefs.add(r.from.bodyRef);bodyRefs.add(r.to.bodyRef);
      for(const k of anchorKeys)if(r[k])anchors.add(r[k]!.ref);
      ops.add(r.ref);ops.add(r.transferRef);ops.add(r.attemptEpoch);
      // Each committed crossing retires the old H. The new visit uses a
      // new real connection epoch, never the one already journalled.
      receipts.push(r);active=activeFor(e.toVisit,e.toRegion);
    }
    if(v.active.visit!==active.visit||v.active.writerGeneration!==active.writerGeneration||v.active.region!==active.region)return null;
    const s=Object.freeze({active,receipts:Object.freeze(receipts)});
    if(JSON.stringify(s)!==raw)return null;
    parsed.add(s);return s;
  }catch{return null;}
}
export function reduceDawnCreekOrchardSugarCrossing(s:DawnCreekOrchardSugarCrossingJournal,value:unknown):DawnCreekOrchardSugarCrossingJournal|null{
  try{
    if(!parsed.has(s)||!exact(value,receiptKeys))return null;
    const a=actionValue(value.action,value.ref,value.attemptEpoch),e=a?next(s.active,a.action):null,r=e?readReceipt(value,e):null;
    return e&&r?parseDawnCreekOrchardSugarCrossingJournal(JSON.stringify({
      active:activeFor(e.toVisit,e.toRegion),receipts:[...s.receipts,r],
    })):null;
  }catch{return null;}
}
const sameAction=(a:DawnCreekOrchardSugarCrossingAction,b:DawnCreekOrchardSugarCrossingAction)=>
  a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
export function hasDawnCreekOrchardSugarExactCrossingJournalCas(beforeRaw:unknown,nextRaw:unknown,actionRaw:unknown):boolean{
  const a=parseDawnCreekOrchardSugarCrossingAction(actionRaw),before=parseDawnCreekOrchardSugarCrossingJournal(beforeRaw),
    n=parseDawnCreekOrchardSugarCrossingJournal(nextRaw),r=n?.receipts.at(-1);
  if(!a||!before||!n||!r||!sameAction(a,r))return false;
  const reduced=reduceDawnCreekOrchardSugarCrossing(before,r);
  return !!reduced&&JSON.stringify(reduced)===nextRaw;
}
export function lookupDawnCreekOrchardSugarCrossing(s:DawnCreekOrchardSugarCrossingJournal,input:unknown):DawnCreekOrchardSugarCrossingLookup|null{
  if(!parsed.has(s))return null;
  const a=parseDawnCreekOrchardSugarCrossingAction(input);if(!a)return null;
  const r=s.receipts.find(x=>x.ref===a.ref);
  if(r&&sameAction(a,r))return Object.freeze({status:'committed' as const,receipt:r});
  if(r||s.receipts.some(x=>x.transferRef===a.ref||x.attemptEpoch===a.ref||anchorKeys.some(k=>x[k]?.ref===a.ref)))
    return Object.freeze({status:'conflict' as const});
  return Object.freeze({status:'missing' as const});
}
export function projectDawnCreekOrchardSugarCrossingReceipt(r:DawnCreekOrchardSugarCrossingReceipt):DawnCreekOrchardSugarCrossingReceiptProjection{
  const {action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion}=r;
  return Object.freeze({action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion});
}
/** A valid journal is bound to actual same-file endpoint rows and actual
 * native business proofs. It cannot authorize a current body or session. */
export function checkDawnCreekOrchardSugarCrossingScope(s:DawnCreekOrchardSugarCrossingJournal,scope:DawnCreekOrchardSugarCrossingScope):boolean{
  try{
    if(!parsed.has(s))return false;
    const rooms=dawnCreekOrchardSugarRegions.map(k=>scope.rooms[k]),prior=scope.prior===null?null:readPrior(scope.prior);
    if(!rooms.every(x=>word(x.roomId)&&hex(x.terrainEpochRef)&&frame(x.frame)&&x.tick===x.frame)||
       new Set(rooms.map(x=>x.roomId)).size!==5||new Set(rooms.map(x=>x.terrainEpochRef)).size!==5||
       scope.prior!==null&&!prior||(prior===null?scope.bookmarkFrame!==null:!frame(scope.bookmarkFrame))||anchorKeys.some(k=>scope[k]!==null&&!anchor(scope[k])))return false;
    const allRefs=[...(prior?priorRefs.map(k=>prior[k]):[]),...anchorKeys.flatMap(k=>scope[k]?[scope[k]!.ref]:[])];
    if(new Set(allRefs).size!==allRefs.length)return false;
    const last=s.receipts.at(-1);
    // Only proofs from the still-current region may become stronger after a
    // crossing. Once a region was left its exact positive/absent cut holds.
    if(last&&((last.toVisit>=2&&!sameAnchor(last.chapter,scope.chapter))||
       (last.toVisit>=3&&last.toRegion!=='orchard'&&!sameAnchor(last.parcel,scope.parcel))||
       (last.toVisit>=5&&!sameAnchor(last.received,scope.received))))return false;
    const matches=(p:DawnWestRoundtripEndpoint,side:DawnCreekOrchardSugarRegion)=>{
      const r=scope.rooms[side];return p.roomId===r.roomId&&p.terrainEpochRef===r.terrainEpochRef&&p.frame<=r.frame;
    };
    return s.receipts.every(r=>prior!==null&&samePrior(r.prior,prior)&&matches(r.from,r.fromRegion)&&matches(r.to,r.toRegion)&&
      (r.action!=='depart-west'||frame(scope.bookmarkFrame)&&r.from.frame>scope.bookmarkFrame)&&
      anchorKeys.every(k=>r[k]===null||sameAnchor(r[k],scope[k]))&&
      ![r.ref,r.transferRef,r.attemptEpoch].some(k=>allRefs.includes(k)));
  }catch{return false;}
}

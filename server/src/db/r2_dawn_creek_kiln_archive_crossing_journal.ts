/** Four-room first journey byte grammar; no identity, geometry, or DB authority.
 * Only the selected native file may bind it to a real Room transfer/CAS. */
import type {DawnWestRoundtripEndpoint,DawnWestRoundtripPrior} from './r2_dawn_west_roundtrip_journal.ts';

export const DAWN_CREEK_KILN_ARCHIVE_FORMAT='dawn-creek-kiln-archive-v1' as const;
export const DAWN_CREEK_KILN_ARCHIVE_CROSSING_TABLE='r2_dawn_own_creek_kiln_archive_crossing_v1';
export const DAWN_CREEK_KILN_ARCHIVE_CROSSING_DDL=
  'CREATE TABLE r2_dawn_own_creek_kiln_archive_crossing_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,dawn_room TEXT NOT NULL,creek_room TEXT NOT NULL CHECK(creek_room<>dawn_room),kiln_room TEXT NOT NULL CHECK(kiln_room<>dawn_room AND kiln_room<>creek_room),archive_room TEXT NOT NULL CHECK(archive_room<>dawn_room AND archive_room<>creek_room AND archive_room<>kiln_room),body TEXT NOT NULL) STRICT';
export const DAWN_CREEK_KILN_ARCHIVE_CROSSING_EMPTY_BODY='{"active":{"visit":0,"writerGeneration":0,"region":"dawn"},"receipts":[]}';
export const dawnCreekKilnArchiveRegions=Object.freeze(['dawn','creek','kiln','archive'] as const);
export const dawnCreekKilnArchiveCrossingActions=Object.freeze([
  'depart-west','depart-south','depart-k9','return-p0','return-south','return-west',
] as const);
export type DawnCreekKilnArchiveRegion=typeof dawnCreekKilnArchiveRegions[number];
export type DawnCreekKilnArchiveVisit=0|1|2|3|4|5|6;
export type DawnCreekKilnArchiveCrossingActionName=typeof dawnCreekKilnArchiveCrossingActions[number];
export type DawnCreekKilnArchiveCrossingAction=Readonly<{
  action:DawnCreekKilnArchiveCrossingActionName;ref:string;attemptEpoch:string;
}>;
export type DawnCreekKilnArchiveAnchor=Readonly<{ref:string;digest:string}>;
export type DawnCreekKilnArchiveCrossingAnchors=Readonly<{
  chapter:DawnCreekKilnArchiveAnchor|null;night:DawnCreekKilnArchiveAnchor|null;comparison:DawnCreekKilnArchiveAnchor|null;
}>;
export type DawnCreekKilnArchiveCrossingEdge=Readonly<{
  fromVisit:DawnCreekKilnArchiveVisit;toVisit:DawnCreekKilnArchiveVisit;
  fromRegion:DawnCreekKilnArchiveRegion;toRegion:DawnCreekKilnArchiveRegion;
}>;
export type DawnCreekKilnArchiveCrossingReceipt=DawnCreekKilnArchiveCrossingAction&DawnCreekKilnArchiveCrossingEdge&
  DawnCreekKilnArchiveCrossingAnchors&Readonly<{
    transferRef:string;from:DawnWestRoundtripEndpoint;to:DawnWestRoundtripEndpoint;prior:DawnWestRoundtripPrior;
  }>;
export type DawnCreekKilnArchiveCrossingJournal=Readonly<{
  active:Readonly<{visit:DawnCreekKilnArchiveVisit;writerGeneration:DawnCreekKilnArchiveVisit;region:DawnCreekKilnArchiveRegion}>;
  receipts:readonly DawnCreekKilnArchiveCrossingReceipt[];
}>;
export type DawnCreekKilnArchiveCrossingReceiptProjection=DawnCreekKilnArchiveCrossingAction&DawnCreekKilnArchiveCrossingEdge;
export type DawnCreekKilnArchiveCrossingScope=DawnCreekKilnArchiveCrossingAnchors&Readonly<{
  rooms:Readonly<Record<DawnCreekKilnArchiveRegion,Readonly<{roomId:string;terrainEpochRef:string;frame:number;tick:number}>>>;
  prior:DawnWestRoundtripPrior|null;bookmarkFrame:number|null;
}>;
export type DawnCreekKilnArchiveCrossingLookup=Readonly<{status:'committed';receipt:DawnCreekKilnArchiveCrossingReceipt}>|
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
function actionValue(action:unknown,ref:unknown,attemptEpoch:unknown):DawnCreekKilnArchiveCrossingAction|null{
  const found=dawnCreekKilnArchiveCrossingActions.find(k=>k===action);
  return found&&uuid(ref)&&uuid(attemptEpoch)&&ref!==attemptEpoch?Object.freeze({action:found,ref,attemptEpoch}):null;
}
export function parseDawnCreekKilnArchiveCrossingAction(raw:unknown):DawnCreekKilnArchiveCrossingAction|null{
  try{
    if(typeof raw==='string'){
      if(raw.length>256)return null;
      const a=parseDawnCreekKilnArchiveCrossingAction(JSON.parse(raw));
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
const anchorKeys=['chapter','night','comparison'] as const;
function anchor(v:unknown):DawnCreekKilnArchiveAnchor|null{
  return exact(v,['ref','digest'])&&uuid(v.ref)&&hex(v.digest)?Object.freeze({ref:v.ref,digest:v.digest}):null;
}
const sameAnchor=(a:DawnCreekKilnArchiveAnchor|null,b:DawnCreekKilnArchiveAnchor|null)=>
  a===null?b===null:b!==null&&a.ref===b.ref&&a.digest===b.digest;
const samePrior=(a:DawnWestRoundtripPrior,b:DawnWestRoundtripPrior)=>priorKeys.every(k=>a[k]===b[k]);
const activeFor=(visit:DawnCreekKilnArchiveVisit,region:DawnCreekKilnArchiveRegion)=>Object.freeze({visit,writerGeneration:visit,region});
const leg=(fromVisit:DawnCreekKilnArchiveVisit,toVisit:DawnCreekKilnArchiveVisit,
    fromRegion:DawnCreekKilnArchiveRegion,toRegion:DawnCreekKilnArchiveRegion):DawnCreekKilnArchiveCrossingEdge=>
  Object.freeze({fromVisit,toVisit,fromRegion,toRegion});
const edges=Object.freeze({
  start:leg(0,1,'dawn','creek'), south:leg(1,2,'creek','kiln'), k9:leg(2,3,'kiln','archive'),
  p0:leg(3,4,'archive','kiln'), north:leg(4,5,'kiln','creek'), west:leg(5,6,'creek','dawn'),
  creekRetreat:leg(1,2,'creek','dawn'), nightRetreat:leg(2,3,'kiln','creek'), retreatHome:leg(3,4,'creek','dawn'),
});
function next(a:DawnCreekKilnArchiveCrossingJournal['active'],op:DawnCreekKilnArchiveCrossingActionName){
  const {visit,region}=a;
  if(region==='dawn'&&visit===0&&op==='depart-west')return edges.start;
  if(region==='creek'&&visit===1)return op==='depart-south'?edges.south:op==='return-west'?edges.creekRetreat:null;
  if(region==='kiln'&&visit===2)return op==='depart-k9'?edges.k9:op==='return-south'?edges.nightRetreat:null;
  if(region==='archive'&&visit===3&&op==='return-p0')return edges.p0;
  if(region==='kiln'&&visit===4&&op==='return-south')return edges.north;
  if(region==='creek'&&op==='return-west')return visit===5?edges.west:visit===3?edges.retreatHome:null;
  return null;
}
const parsed=new WeakSet<DawnCreekKilnArchiveCrossingJournal>();
export function nextDawnCreekKilnArchiveCrossing(s:DawnCreekKilnArchiveCrossingJournal,op:DawnCreekKilnArchiveCrossingActionName){
  return parsed.has(s)?next(s.active,op):null;
}
const receiptKeys=[...actionKeys,'fromVisit','toVisit','fromRegion','toRegion','transferRef','from','to','prior',...anchorKeys] as const;
function readReceipt(v:unknown,e:DawnCreekKilnArchiveCrossingEdge):DawnCreekKilnArchiveCrossingReceipt|null{
  if(!exact(v,receiptKeys))return null;
  const a=actionValue(v.action,v.ref,v.attemptEpoch),from=readEndpoint(v.from),to=readEndpoint(v.to),prior=readPrior(v.prior);
  const {transferRef}=v,chapter=anchor(v.chapter),night=anchor(v.night),comparison=anchor(v.comparison);
  if(!a||!from||!to||!prior||!uuid(transferRef)||
     v.fromVisit!==e.fromVisit||v.toVisit!==e.toVisit||v.fromRegion!==e.fromRegion||v.toRegion!==e.toRegion||
     from.roomId===to.roomId||from.terrainEpochRef===to.terrainEpochRef||from.bodyRef===to.bodyRef||
     (v.chapter!==null&&!chapter)||(v.night!==null&&!night)||(v.comparison!==null&&!comparison))return null;
  const refs=[a.ref,a.attemptEpoch,transferRef,...priorRefs.map(k=>prior[k]),
    ...[chapter,night,comparison].flatMap(x=>x?[x.ref]:[])];
  if(new Set(refs).size!==refs.length||
     e===edges.start&&(chapter||night||comparison)||
     (e===edges.south||e.fromVisit>=2)&&!chapter||
     (e===edges.south||e===edges.creekRetreat)&&(night||comparison)||
     (e===edges.k9||e===edges.p0||e===edges.north||e===edges.west)&&!night||
     (e===edges.k9||e===edges.nightRetreat||e===edges.retreatHome)&&comparison)return null;
  return Object.freeze({...a,...e,transferRef,from,to,prior,chapter,night,comparison});
}
export function parseDawnCreekKilnArchiveCrossingJournal(raw:unknown):DawnCreekKilnArchiveCrossingJournal|null{
  if(typeof raw!=='string'||raw.length>32768)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!exact(v,['active','receipts'])||!exact(v.active,['visit','writerGeneration','region'])||
       !Array.isArray(v.receipts)||v.receipts.length>6)return null;
    let active=activeFor(0,'dawn');
    const receipts:DawnCreekKilnArchiveCrossingReceipt[]=[],ops=new Set<string>(),anchors=new Set<string>();
    const lastPin=new Map<DawnCreekKilnArchiveRegion,DawnWestRoundtripEndpoint>(),bodyRefs=new Set<string>();
    function pin(region:DawnCreekKilnArchiveRegion,e:DawnWestRoundtripEndpoint){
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
         r.fromVisit>=3&&(!p||!sameAnchor(p.night,r.night))||
         r.fromVisit>=4&&(!p||!sameAnchor(p.comparison,r.comparison))||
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
export function reduceDawnCreekKilnArchiveCrossing(s:DawnCreekKilnArchiveCrossingJournal,value:unknown):DawnCreekKilnArchiveCrossingJournal|null{
  try{
    if(!parsed.has(s)||!exact(value,receiptKeys))return null;
    const a=actionValue(value.action,value.ref,value.attemptEpoch),e=a?next(s.active,a.action):null,r=e?readReceipt(value,e):null;
    return e&&r?parseDawnCreekKilnArchiveCrossingJournal(JSON.stringify({
      active:activeFor(e.toVisit,e.toRegion),receipts:[...s.receipts,r],
    })):null;
  }catch{return null;}
}
const sameAction=(a:DawnCreekKilnArchiveCrossingAction,b:DawnCreekKilnArchiveCrossingAction)=>
  a.action===b.action&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
export function hasDawnCreekKilnArchiveExactCrossingJournalCas(beforeRaw:unknown,nextRaw:unknown,actionRaw:unknown):boolean{
  const a=parseDawnCreekKilnArchiveCrossingAction(actionRaw),before=parseDawnCreekKilnArchiveCrossingJournal(beforeRaw),
    n=parseDawnCreekKilnArchiveCrossingJournal(nextRaw),r=n?.receipts.at(-1);
  if(!a||!before||!n||!r||!sameAction(a,r))return false;
  const reduced=reduceDawnCreekKilnArchiveCrossing(before,r);
  return !!reduced&&JSON.stringify(reduced)===nextRaw;
}
export function lookupDawnCreekKilnArchiveCrossing(s:DawnCreekKilnArchiveCrossingJournal,input:unknown):DawnCreekKilnArchiveCrossingLookup|null{
  if(!parsed.has(s))return null;
  const a=parseDawnCreekKilnArchiveCrossingAction(input);if(!a)return null;
  const r=s.receipts.find(x=>x.ref===a.ref);
  if(r&&sameAction(a,r))return Object.freeze({status:'committed' as const,receipt:r});
  if(r||s.receipts.some(x=>x.transferRef===a.ref||x.attemptEpoch===a.ref||anchorKeys.some(k=>x[k]?.ref===a.ref)))
    return Object.freeze({status:'conflict' as const});
  return Object.freeze({status:'missing' as const});
}
export function projectDawnCreekKilnArchiveCrossingReceipt(r:DawnCreekKilnArchiveCrossingReceipt):DawnCreekKilnArchiveCrossingReceiptProjection{
  const {action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion}=r;
  return Object.freeze({action,ref,attemptEpoch,fromVisit,toVisit,fromRegion,toRegion});
}
/** A valid journal is bound to actual same-file endpoint rows and actual
 * native business proofs. It cannot authorize a current body or session. */
export function checkDawnCreekKilnArchiveCrossingScope(s:DawnCreekKilnArchiveCrossingJournal,scope:DawnCreekKilnArchiveCrossingScope):boolean{
  try{
    if(!parsed.has(s))return false;
    const rooms=dawnCreekKilnArchiveRegions.map(k=>scope.rooms[k]),prior=scope.prior===null?null:readPrior(scope.prior);
    if(!rooms.every(x=>word(x.roomId)&&hex(x.terrainEpochRef)&&frame(x.frame)&&x.tick===x.frame)||
       new Set(rooms.map(x=>x.roomId)).size!==4||new Set(rooms.map(x=>x.terrainEpochRef)).size!==4||
       scope.prior!==null&&!prior||(prior===null?scope.bookmarkFrame!==null:!frame(scope.bookmarkFrame))||anchorKeys.some(k=>scope[k]!==null&&!anchor(scope[k])))return false;
    const allRefs=[...(prior?priorRefs.map(k=>prior[k]):[]),...anchorKeys.flatMap(k=>scope[k]?[scope[k]!.ref]:[])];
    if(new Set(allRefs).size!==allRefs.length)return false;
    const last=s.receipts.at(-1);
    // Only proofs from the still-current region may become stronger after a
    // crossing. Once a region was left its exact positive/absent cut holds.
    if(last&&((last.toVisit>=2&&!sameAnchor(last.chapter,scope.chapter))||
       (last.toVisit>=3&&last.toRegion!=='archive'&&!sameAnchor(last.night,scope.night))||
       (last.toVisit>=4&&!sameAnchor(last.comparison,scope.comparison))))return false;
    const matches=(p:DawnWestRoundtripEndpoint,side:DawnCreekKilnArchiveRegion)=>{
      const r=scope.rooms[side];return p.roomId===r.roomId&&p.terrainEpochRef===r.terrainEpochRef&&p.frame<=r.frame;
    };
    return s.receipts.every(r=>prior!==null&&samePrior(r.prior,prior)&&matches(r.from,r.fromRegion)&&matches(r.to,r.toRegion)&&
      (r.action!=='depart-west'||frame(scope.bookmarkFrame)&&r.from.frame>scope.bookmarkFrame)&&
      anchorKeys.every(k=>r[k]===null||sameAnchor(r[k],scope[k]))&&
      ![r.ref,r.transferRef,r.attemptEpoch].some(k=>allRefs.includes(k)));
  }catch{return false;}
}

/** Same-file original Wind order + one actual Cloud work letter. Pure replay
 * admits only this lane's exact native receipt shape in a trusted File history.
 * It cannot mint a worker, transport, proof, branch visit, or historical date. */
import { createHash } from 'node:crypto';
import { WIND_SHIFT_SITES,windShiftActualClock } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import { nineExact,nineCounter,nineDigest,nineRef,nineLegId,parseNineCheckpoint,type NineScope,type NineReceipt } from '../db/r2_nine_region_contract.ts';

const tag='nine-wind-cloud-work-letter@1' as const;
export const WC_WORK='wind-cloud-work' as const, WC_CROSS='wind-cloud-carry' as const, WC_ROUTE='wind-cloud-walk' as const;
const wind=Object.freeze({
  'wind-accept-order':'shelf','wind-read-lower':'lower','wind-read-upper':'upper',
  'wind-submit-lower':'lower','wind-submit-upper':'upper','wind-verify-at-shelf':'shelf',
  'wind-record-lower-phase':'lower','wind-record-upper-phase':'upper','wind-file-at-w8':'w8','wind-take-letter':'w8',
  'wind-file-returned-letter':'shelf',
} as const);
const cloud=Object.freeze({
  'cloud-read-windward':'windDock','cloud-read-lee':'leeDock','cloud-read-bay':'bay',
  'cloud-receive-origin':'windDock','cloud-dispatch-letter':'windDock','cloud-receive-lee':'leeDock',
  'cloud-make-reply':'leeDock','cloud-release-reply':'leeDock','cloud-receive-reply':'windDock','cloud-release-return':'windDock',
} as const);
export const WC_WORK_SITES=Object.freeze({...wind,...cloud});
export type WcAction=keyof typeof WC_WORK_SITES;
export const wcAction=(a:unknown):a is WcAction=>typeof a==='string'&&Object.hasOwn(WC_WORK_SITES,a);
const WC_WORK_OPS=Object.keys(WC_WORK_SITES) as WcAction[];
const sites=Object.freeze({...WIND_SHIFT_SITES,
  windDock:{person:'r2-cloud-isles-yunfan',from:420,to:690},
  leeDock:{person:'r2-cloud-isles-lanwei',from:870,to:1140},
} as const);
const visitor=Object.freeze({shelf:[22,43],lower:[52,42],upper:[58,20],w8:[70,13],windDock:[13,14],leeDock:[49,24],bay:[34,29]} as const);
export const WC_BRIDGE=Object.freeze({
  'wind-bridge-from-w8':['wind','wind-bridge'],'wind-bridge-to-cloud':['wind-bridge','cloud'],
  'wind-bridge-from-cloud':['cloud','wind-bridge'],'wind-bridge-to-w8':['wind-bridge','wind'],
} as const);
type WcCross=keyof typeof WC_BRIDGE;
export const isWcCross=(a:unknown):a is WcCross=>typeof a==='string'&&Object.hasOwn(WC_BRIDGE,a);
type Point=readonly [number,number];
const point=(x:number,y:number)=>Object.freeze([x,y] as const);
const A=visitor.windDock,B=visitor.leeDock,L=point(12,29),R=point(48,29),M=visitor.bay;
const AR=point(12,14),BR=point(48,24);
export const WC_ROUTES=Object.freeze({
  'survey-a':[A,AR,L,M],
  'survey-b':[B,BR,R,M],
  'carry-ab':[A,AR,L,R,BR,B],
  'carry-ba':[B,BR,R,L,AR,A],
} as const);
export type WcRoute=keyof typeof WC_ROUTES;
export const isWcRoute=(a:unknown):a is WcRoute=>typeof a==='string'&&Object.hasOwn(WC_ROUTES,a);
type Holding='w8-desk'|'owner-sealed'|'windward-origin'|'owner-out'|'lee-in'|'lee-answered'|'owner-answer'|'windward-reply'|'owner-return'|'wind-shelf';
type Stamped=Readonly<{receipt:NineReceipt;action:WcAction;letter:string|null;person:string|null;duty:string|null;walk:string|null}>;
export type WcWalk=Readonly<{receipt:NineReceipt;route:WcRoute;startRef:string;priorRef:string|null;
  segment:number;prefixDigest:string;walkedSteps:number}>;
export type NineWcState=Readonly<{
  work:Readonly<Partial<Record<WcAction,Stamped>>>;
  byRef:ReadonlyMap<string,NineReceipt>;
  walks:ReadonlyMap<string,WcWalk>;
  letter:string|null;ownerHolding:Holding|null;
  outbound:NineReceipt|null;returning:NineReceipt|null;slotAt:NineReceipt|null;refs:readonly string[];
}>;
const scopeKey=(s:NineScope)=>createHash('sha256').update(JSON.stringify(
  [tag,s.scope,s.bindingDigest,s.installation,s.ownerId,s.worldSaveId,s.saveEpoch,s.roomIds.wind,s.roomIds.cloud],
)).digest('hex');
export const wcScopeKey=scopeKey;
const text=(r:NineReceipt)=>r.data.kind===WC_WORK&&r.lane==='wind-cloud'?r.data:r.crossing?.['wind-cloud'];
const refs=(l:readonly string[])=>l.every(nineRef)&&new Set(l).size===l.length;
const emptyArgs=(a:NineReceipt['args'])=>Object.keys(a).length===0;
const ownerHeld=(s:NineWcState)=>s.ownerHolding!==null&&['owner-sealed','owner-out','owner-answer','owner-return'].includes(s.ownerHolding);
export const wcOwnerHeld=ownerHeld;
const atVisitor=(p:Point,r:NineReceipt)=>Number.isFinite(r.foot.x)&&Number.isFinite(r.foot.y)&&r.foot.z===0&&
  Math.floor(r.foot.x)===p[0]&&Math.floor(r.foot.y)===p[1];
const targetAt=(p:Point,r:NineReceipt)=>!!r.targetFoot&&r.targetFoot.z===0&&Math.floor(r.targetFoot.x)===p[0]&&Math.floor(r.targetFoot.y)===p[1];
const sameVisit=(a:NineReceipt,b:NineReceipt)=>a.at.visit===b.at.visit&&a.at.region===b.at.region&&a.at.inboundRef===b.at.inboundRef;
const sameCut=(a:NineReceipt['at'],b:NineReceipt['at'])=>a.region===b.region&&a.visit===b.visit&&
  a.writerGeneration===b.writerGeneration&&a.inboundSeam===b.inboundSeam&&a.inboundRef===b.inboundRef&&
  a.checkpoint===b.checkpoint&&a.bodyRef===b.bodyRef;
type WcW={scope:string;site:typeof WC_WORK_SITES[WcAction];person:string|null;duty:string|null;
  day:number|null;minute:number|null;letter:string|null;walk:string|null};
const wkeys=['scope','site','person','duty','day','minute','letter','walk'] as const;
function parseWork(s:NineScope,r:NineReceipt):WcW|null{
  if(r.lane!=='wind-cloud'||!wcAction(r.op)||!emptyArgs(r.args)||r.data.kind!==WC_WORK||
    r.target!==null||r.targetFoot!==null||r.crossing!==null)return null;
  const w=r.data.witness,site=WC_WORK_SITES[r.op],zone=Object.hasOwn(wind,r.op)?'wind':'cloud';
  if(r.at.region!==zone||!atVisitor(visitor[site],r)||!nineExact(w,wkeys)||w.scope!==scopeKey(s)||w.site!==site||
     !(w.letter===null||nineRef(w.letter))||!(w.walk===null||nineRef(w.walk)))return null;
  if(site==='bay')return w.person===null&&w.duty===null&&w.day===null&&w.minute===null?
    w as WcW:null;
  const d=sites[site],clock=windShiftActualClock(r.frame);
  if(!clock||clock.minute<d.from||clock.minute>=d.to||typeof w.person!=='string'||
    !w.person.startsWith(d.person+':')||!nineRef(w.person.slice(d.person.length+1))||
    w.duty!==site+':'+w.person+':'+clock.day||w.day!==clock.day||w.minute!==clock.minute)return null;
  return w as WcW;
}
const has=(s:NineWcState,a:WcAction)=>s.work[a]!==undefined;
export function wcCanWork(s:NineWcState,a:WcAction):boolean{
  if(has(s,a))return false;
  switch(a){
    case 'wind-accept-order':return true;
    case 'wind-read-lower':case 'wind-read-upper':return has(s,'wind-accept-order');
    case 'wind-submit-lower':return has(s,'wind-read-lower');
    case 'wind-submit-upper':return has(s,'wind-read-upper');
    case 'wind-verify-at-shelf':return has(s,'wind-submit-lower')&&has(s,'wind-submit-upper');
    case 'wind-record-lower-phase':case 'wind-record-upper-phase':return has(s,'wind-verify-at-shelf');
    case 'wind-file-at-w8':return !s.letter&&has(s,'wind-record-lower-phase')&&has(s,'wind-record-upper-phase');
    case 'wind-take-letter':return s.ownerHolding==='w8-desk';
    case 'cloud-read-windward':case 'cloud-read-lee':return true;
    case 'cloud-read-bay':return has(s,'cloud-read-windward')&&has(s,'cloud-read-lee');
    case 'cloud-receive-origin':return s.ownerHolding==='owner-sealed'&&s.outbound!==null&&has(s,'cloud-read-bay');
    case 'cloud-dispatch-letter':return s.ownerHolding==='windward-origin';
    case 'cloud-receive-lee':return s.ownerHolding==='owner-out';
    case 'cloud-make-reply':return s.ownerHolding==='lee-in';
    case 'cloud-release-reply':return s.ownerHolding==='lee-answered';
    case 'cloud-receive-reply':return s.ownerHolding==='owner-answer';
    case 'cloud-release-return':return s.ownerHolding==='windward-reply';
    case 'wind-file-returned-letter':return s.ownerHolding==='owner-return'&&s.returning!==null;
  }
}
const causalRoute=(a:WcAction):readonly WcRoute[]=>a==='cloud-read-bay'?['survey-a','survey-b']:
  a==='cloud-receive-lee'?['carry-ab']:a==='cloud-receive-reply'?['carry-ba']:[];
const nonCargo=(a:WcAction)=>a==='wind-accept-order'||a==='wind-read-lower'||a==='wind-read-upper'||
  a==='wind-submit-lower'||a==='wind-submit-upper'||a==='wind-verify-at-shelf'||
  a==='wind-record-lower-phase'||a==='wind-record-upper-phase'||a==='cloud-read-windward'||
  a==='cloud-read-lee'||a==='cloud-read-bay';
function changeHolding(a:WcAction,s:NineWcState):Holding|null{
  switch(a){
    case 'wind-file-at-w8':return 'w8-desk';
    case 'wind-take-letter':return 'owner-sealed';
    case 'cloud-receive-origin':return 'windward-origin';
    case 'cloud-dispatch-letter':return 'owner-out';
    case 'cloud-receive-lee':return 'lee-in';
    case 'cloud-make-reply':return 'lee-answered';
    case 'cloud-release-reply':return 'owner-answer';
    case 'cloud-receive-reply':return 'windward-reply';
    case 'cloud-release-return':return 'owner-return';
    case 'wind-file-returned-letter':return 'wind-shelf';
    default:return s.ownerHolding;
  }
}
export function wcRouteSeed(s:NineWcState,route:WcRoute){
  if(route==='carry-ab')return s.ownerHolding==='owner-out'?s.work['cloud-dispatch-letter']?.receipt??null:null;
  if(route==='carry-ba')return s.ownerHolding==='owner-answer'?s.work['cloud-release-reply']?.receipt??null:null;
  if(!has(s,'cloud-read-windward')||!has(s,'cloud-read-lee')||has(s,'cloud-read-bay'))return null;
  const a=s.work['cloud-read-windward']!.receipt,b=s.work['cloud-read-lee']!.receipt;
  const last=(a.at.visit>b.at.visit||a.at.visit===b.at.visit&&a.frame>b.frame)?a:b;
  return route==='survey-a'&&last===a||route==='survey-b'&&last===b?last:null;
}
function parseWalk(s:NineScope,state:NineWcState,r:NineReceipt):WcWalk|null{
  const e=r.crossing?.['wind-cloud'];
  if(!e||e.kind!==WC_ROUTE||r.op!=='move'||r.lane!=='world'||r.at.region!=='cloud'||r.target!==null||
    r.targetFoot===null||r.targetFrame===null||r.targetTick===null||r.targetFrame<=r.frame||r.targetTick!==r.targetFrame)return null;
  const w=e.witness;
  if(!nineExact(w,['scope','route','letter','startRef','priorRef','segment','prefixDigest','walkedSteps'])||
    w.scope!==scopeKey(s)||!isWcRoute(w.route)||!nineRef(w.startRef)||!(w.priorRef===null||nineRef(w.priorRef))||
    !nineCounter(w.segment)||w.segment<=0||w.segment>=WC_ROUTES[w.route].length||
    !nineDigest(w.prefixDigest)||!nineCounter(w.walkedSteps)||w.walkedSteps<=0||!targetAt(WC_ROUTES[w.route][w.segment]!,r))return null;
  if(w.letter!==(w.route==='carry-ab'||w.route==='carry-ba'?state.letter:null)||
    wcRouteSeed(state,w.route)?.ref!==w.startRef||
    Math.hypot(r.foot.x-r.targetFoot.x,r.foot.y-r.targetFoot.y)>1||r.foot.z!==0)return null;
  const left=WC_ROUTES[w.route][w.segment-1]!,right=WC_ROUTES[w.route][w.segment]!;
  const distance=Math.abs(left[0]-right[0])+Math.abs(left[1]-right[1]);
  if(w.segment===1){if(w.priorRef!==null||w.walkedSteps<distance)return null;}
  else{
    const p=w.priorRef===null?null:state.walks.get(w.priorRef);
    if(!p||p.route!==w.route||p.startRef!==w.startRef||p.segment!==w.segment-1||!sameVisit(p.receipt,r)||
      (p.receipt.targetFrame??Infinity)>r.frame||p.walkedSteps+distance>w.walkedSteps)return null;
  }
  return Object.freeze({receipt:r,route:w.route,startRef:w.startRef,priorRef:w.priorRef,segment:w.segment,
    prefixDigest:w.prefixDigest,walkedSteps:w.walkedSteps});
}
export function wcWorkWalk(state:NineWcState,a:WcAction,visit:number,inboundRef:string|null):WcWalk|null{
  const routes=causalRoute(a);
  let found:WcWalk|null=null;
  for(const w of state.walks.values())if(routes.includes(w.route)&&w.receipt.at.visit===visit&&
    w.receipt.at.inboundRef===inboundRef&&w.segment===WC_ROUTES[w.route].length-1&&
    wcRouteSeed(state,w.route)?.ref===w.startRef)found=w;
  return found;
}
function applyWork(scope:NineScope,s:NineWcState,r:NineReceipt):NineWcState|null{
  if(!wcAction(r.op)||!wcCanWork(s,r.op))return null;
  const a=r.op,w=parseWork(scope,r),work=s.work;
  if(!w)return null;
  if(a==='wind-file-at-w8'){
    if(!w.letter||w.letter===r.ref||s.byRef.has(w.letter)||
      work['wind-record-lower-phase']?.duty===work['wind-record-upper-phase']?.duty)return null;
  }else if(w.letter!==(nonCargo(a)?null:s.letter))return null;
  const route=causalRoute(a);
  if(route.length){
    const z=w.walk? s.walks.get(w.walk):null;
    if(!z||!route.includes(z.route)||z.segment!==WC_ROUTES[z.route].length-1||!sameVisit(z.receipt,r)||
      (z.receipt.targetFrame??Infinity)>r.frame||wcRouteSeed(s,z.route)?.ref!==z.startRef)return null;
  }else if(w.walk!==null)return null;
  // Same original authenticated resident within all of their own operations.
  const site=WC_WORK_SITES[a],id=site==='bay'?null:sites[site].person;
  const prior=WC_WORK_OPS.map(k=>work[k]).filter((p):p is Stamped=>p!==undefined);
  if(prior.some(p=>p.receipt.at.visit>r.at.visit||
    p.receipt.at.region===r.at.region&&(p.receipt.frame>r.frame||
      p.receipt.frame===r.frame&&WC_WORK_SITES[p.action]!==site)||
    id!==null&&p.person?.startsWith(id+':')&&p.person!==w.person))return null;
  if((a==='wind-record-lower-phase'||a==='wind-record-upper-phase')&&r.frame<=(work['wind-verify-at-shelf']?.receipt.frame??Infinity))return null;
  if(a==='wind-file-at-w8'&&r.frame<=Math.max(work['wind-record-lower-phase']?.receipt.frame??Infinity,
     work['wind-record-upper-phase']?.receipt.frame??Infinity))return null;
  if(a==='cloud-receive-origin'&&(!s.outbound?.target||s.outbound.target.visit>r.at.visit))return null;
  if(a==='cloud-receive-lee'&&r.frame<=(work['cloud-dispatch-letter']?.receipt.frame??Infinity))return null;
  if(a==='cloud-receive-reply'&&r.frame<=(work['cloud-release-reply']?.receipt.frame??Infinity))return null;
  if(a==='wind-file-returned-letter'&&(!s.returning?.target||s.returning.target.visit>r.at.visit))return null;
  return {...s,work:{...work,[a]:Object.freeze({receipt:r,action:a,letter:w.letter,person:w.person,duty:w.duty,walk:w.walk})},
    letter:a==='wind-file-at-w8'?w.letter:s.letter,ownerHolding:changeHolding(a,s),slotAt:nonCargo(a)?s.slotAt:r};
}
function applyCross(scope:NineScope,s:NineWcState,r:NineReceipt):NineWcState|null{
  if(!nineLegId(r.op)||!r.target||r.lane!=='world'||!r.targetFoot||r.targetFrame===null||r.targetTick!==r.targetFrame||
    !ownerHeld(s)||!s.letter||isWcCross(r.op)&&(r.at.region!==WC_BRIDGE[r.op][0]||r.target.region!==WC_BRIDGE[r.op][1])||
    r.target.inboundSeam!==r.op||r.target.inboundRef!==r.ref||r.target.visit!==r.at.visit+1||
    r.target.writerGeneration<=r.at.writerGeneration)return null;
  const d=r.crossing?.['wind-cloud']?.witness;
  if(!nineExact(d,['scope','letter','holding','fromBody','toBody','previous'])||d.scope!==scopeKey(scope)||
    d.letter!==s.letter||d.holding!==s.ownerHolding||d.fromBody!==r.at.bodyRef||d.toBody!==r.target.bodyRef||
    d.previous!==(r.at.region==='wind-bridge'?r.at.inboundRef:null))return null;
  const next={...s,slotAt:r};
  if(r.at.region!=='wind-bridge')return next;
  const prior=typeof d.previous==='string'?s.byRef.get(d.previous):null,q=prior?.crossing?.['wind-cloud'];
  if(!prior?.target||q?.kind!==WC_CROSS||q.witness.letter!==s.letter||q.witness.holding!==s.ownerHolding||
    !sameCut(prior.target,r.at))return null;
  if(r.op==='wind-bridge-to-cloud'&&prior.op==='wind-bridge-from-w8'&&s.ownerHolding==='owner-sealed')return {...next,outbound:r};
  if(r.op==='wind-bridge-to-w8'&&prior.op==='wind-bridge-from-cloud'&&s.ownerHolding==='owner-return')return {...next,returning:r};
  // Same shore turnback or unfinished letter is safe, not a completed link.
  return next;
}
export function replayNineWindCloud(scope:NineScope,history:readonly NineReceipt[]):NineWcState|null{
  const byRef=new Map<string,NineReceipt>(),walks=new Map<string,WcWalk>(),rrefs:string[]=[];
  let s:NineWcState={work:{},byRef,walks,letter:null,ownerHolding:null,outbound:null,returning:null,slotAt:null,refs:rrefs};
  for(const r of history){
    const e=text(r),k=e?.kind;
    if(k!==WC_WORK&&k!==WC_CROSS&&k!==WC_ROUTE){
      if(e!==undefined||r.lane==='wind-cloud')return null;
      continue;
    }
    if(!nineRef(r.ref)||byRef.has(r.ref)||r.ref===s.letter||!parseNineCheckpoint(r.at)||r.target!==null&&!parseNineCheckpoint(r.target)||
      !nineCounter(r.frame)||r.tick!==r.frame||!nineDigest(r.terrainEpochRef))return null;
    if(k===WC_WORK){const n=applyWork(scope,s,r);if(!n)return null;s=n;}
    else if(k===WC_CROSS){const n=applyCross(scope,s,r);if(!n)return null;s=n;}
    else {const walk=parseWalk(scope,s,r);if(!walk)return null;walks.set(r.ref,walk);}
    byRef.set(r.ref,r);rrefs.push(r.ref);
  }
  return Object.freeze({...s,work:Object.freeze(s.work),refs:Object.freeze(rrefs)});
}
export function encodeNineWindCloudSection(scope:NineScope,references:readonly string[]):string{
  return JSON.stringify({version:tag,scope:scopeKey(scope),refs:references});
}
export function validateNineWindCloudSection(scope:NineScope,text:string):boolean{
  try{
    const x:unknown=JSON.parse(text);
    return nineExact(x,['version','scope','refs'])&&x.version===tag&&x.scope===scopeKey(scope)&&
      Array.isArray(x.refs)&&refs(x.refs)&&encodeNineWindCloudSection(scope,x.refs)===text;
  }catch{return false;}
}
export function readNineWindCloudHandoff(scope:NineScope,history:readonly NineReceipt[]){
  const s=replayNineWindCloud(scope,history),letterRef=s?.letter;
  if(!s||s.ownerHolding!=='wind-shelf'||!letterRef||!s.outbound||!s.returning)return null;
  const w=s.work;
  return Object.freeze({letterRef,acceptRef:w['wind-accept-order']!.receipt.ref,sealRef:w['wind-file-at-w8']!.receipt.ref,
    windLowerRef:w['wind-record-lower-phase']!.receipt.ref,windUpperRef:w['wind-record-upper-phase']!.receipt.ref,
    cloudWindwardReceiptRef:w['cloud-receive-origin']!.receipt.ref,cloudLeeReceiptRef:w['cloud-receive-lee']!.receipt.ref,
    cloudAnswerRef:w['cloud-make-reply']!.receipt.ref,cloudFinalReturnRef:w['cloud-receive-reply']!.receipt.ref,
    returnRef:w['wind-file-returned-letter']!.receipt.ref});
}
export function wcActionUsesLetter(a:WcAction){return !nonCargo(a);}

/** Expected actual reserved work-letter object. Independent native slot rows
 * are compared to this causal history; a receipt alone is not stock. */
export function projectNineWcSlot(s:NineWcState){
  if(!s.letter||!s.ownerHolding||!s.slotAt)return null;
  const last=s.slotAt,at=last.target??last.at,
    holder=wcOwnerHeld(s)?at.bodyRef:last.data.witness.person;
  if(typeof holder!=='string'||!s.work['wind-accept-order']||!s.work['wind-file-at-w8']||
    !s.work['wind-record-lower-phase']||!s.work['wind-record-upper-phase'])return null;
  return Object.freeze({letterRef:s.letter,orderRef:s.work['wind-accept-order'].receipt.ref,
    sealRef:s.work['wind-file-at-w8'].receipt.ref,lowerRef:s.work['wind-record-lower-phase'].receipt.ref,
    upperRef:s.work['wind-record-upper-phase'].receipt.ref,holder,holderKind:s.ownerHolding,
    region:at.region,visit:at.visit,lastRef:last.ref,answerRef:s.work['cloud-make-reply']?.receipt.ref??null});
}

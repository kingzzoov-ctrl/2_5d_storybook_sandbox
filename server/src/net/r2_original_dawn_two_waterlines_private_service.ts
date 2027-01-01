/** Source-only explicit Dawn two-waterlines transport. The prepared noServer
 * transport, actual private application, true file, owner, native actor and
 * physical TLS C must all agree. No listener or ordinary/public route. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import type { DawnTwoWaterlinesFile } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { OwnedDirectPlayDrain,OwnedDirectPlayPeer,OwnedDirectPlayTransport } from './original_owned_direct_ws.ts';
import {
  DAWN_OWN_BOOKMARK_FORMAT,DAWN_OWN_BOOKMARK_OUTPUT,DAWN_OWN_POSTAL_FORMAT,DAWN_OWN_POSTAL_OUTPUT,
  DAWN_OWN_WATER_MAP,DAWN_OWN_WATER_OUTPUT,DAWN_OWN_WATER_VISIT,
  dawnOwnBookmarkResultMatches,dawnOwnPostalResultMatches,dawnOwnWaterReceiptMatches,equalDawnOwnSelectedCommand,
  isDawnOwnBookmarkCommand,isDawnOwnPostalCommand,
  readDawnOwnBookmarkInput,readDawnOwnBookmarkOutput,readDawnOwnPostalInput,readDawnOwnPostalOutput,
  readDawnOwnWaterInput,readDawnOwnWaterOutput,
  type DawnOwnBookmarkCommand,type DawnOwnBookmarkReceipt,type DawnOwnBookmarkView,
  type DawnOwnPostalCommand,type DawnOwnPostalReceipt,type DawnOwnPostalSupportedOp,type DawnOwnPostalView,
  type DawnOwnSelectedAttempt,type DawnOwnSelectedCommand,type DawnOwnSelectedOffer,type DawnOwnSelectedOp,
  type DawnOwnWaterDirection,type DawnOwnWaterOp,type DawnOwnWaterView,type DawnOwnWaterOfficeWait,
} from '../../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

import { readDawnTwoWaterlinesFile } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import { DAWN_OWN_WEST_FORMAT } from '../../../shared/types/r2_original_dawn_west_roundtrip_private_play.ts';
import {
  observedWestDawnOriginBindingClose,readWestDawnOriginAttempt,readWestDawnOriginBinding,
  type DawnWestRoundtripOriginAttempt,type DawnWestRoundtripOriginBinding,
} from './r2_original_dawn_west_roundtrip_private_service.ts';

import {ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT} from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import {
  observedCreekOrchardDawnOriginBindingClose,readCreekOrchardDawnOriginAttempt,readCreekOrchardDawnOriginBinding,
  type DawnCreekOrchardOriginAttempt,type DawnCreekOrchardOriginBinding,
} from './r2_original_dawn_creek_orchard_private_service.ts';

type Phase='idle'|'active';
const bindingBrand:unique symbol=Symbol('real selected Dawn direct accepted binding');
export type DawnTwoWaterlinesPhoneBinding=Readonly<{
  [bindingBrand]:true;physical:TLSSocket;raw:SqlConnection;epoch:string;ownerId:string;
  visit:typeof DAWN_OWN_WATER_VISIT;installation:string;current(phase:Phase):boolean;observedClosed():boolean;
}>;
const bindings=new WeakMap<DawnTwoWaterlinesPhoneBinding,DawnTwoWaterlinesFile>();
export function ownsDawnTwoWaterlinesPhoneBinding(link:DawnTwoWaterlinesPhoneBinding,file:DawnTwoWaterlinesFile):boolean{
  return bindings.get(link)===file;
}
const turnBrand:unique symbol=Symbol('actual selected Dawn offered operation turn');
export type DawnTwoWaterlinesAttempt=Readonly<{[turnBrand]:true}>;
type AttemptView=Readonly<{command:DawnOwnSelectedCommand;attemptEpoch:string;seq:number;frame:number}>;
type H=object;
const attempts=new WeakMap<DawnTwoWaterlinesAttempt,Readonly<{
  file:DawnTwoWaterlinesFile;handle:H;fact:AttemptView;current(p:Phase):boolean;
}>>();
export function readDawnTwoWaterlinesAttempt(file:DawnTwoWaterlinesFile,h:H,t:DawnTwoWaterlinesAttempt,p:Phase='idle'):AttemptView|null{
  const q=attempts.get(t);
  return q?.file===file&&q.handle===h&&q.current(p)?q.fact:null;
}
type Outcome='committed'|'historical'|'not-run'|'unconfirmed';
export type DawnTwoWaterlinesNativeProjection=
  Readonly<Omit<DawnOwnWaterView,'offers'>&{operations:readonly DawnOwnWaterOp[]}>|
  Readonly<Omit<DawnOwnPostalView,'offers'>&{operations:readonly DawnOwnPostalSupportedOp[]}>|
  Readonly<Omit<DawnOwnBookmarkView,'offers'>&{operations:readonly DawnOwnSelectedOp[]}>;
/** Structural types document the contract only; the actual selected native
 * module's nominal owns... check below is mandatory before use. */
export type DawnTwoWaterlinesNativeApplication=Readonly<{
  file:DawnTwoWaterlinesFile;room:RoomRuntime;world:WorldSim;
  ready():boolean;
  attach(b:DawnTwoWaterlinesPhoneBinding):Readonly<{status:'bound';handle:H}|{status:'not-admitted'|'unconfirmed'}>;
  confirms(h:H,b:DawnTwoWaterlinesPhoneBinding):boolean;
  frameOf(h:H,b:DawnTwoWaterlinesPhoneBinding,phase:Phase):number|null;
  observeClosed(b:DawnTwoWaterlinesPhoneBinding,h:H|null,possible:DawnOwnSelectedAttempt|null):boolean;
  view(h:H):DawnTwoWaterlinesNativeProjection|null;
  move(h:H,dir:DawnOwnWaterDirection):boolean;
  /** Explicit current own office only. No durable journal write or timer in this wire. */
  requestOfficeWait(h:H):'priming'|'waiting'|'not-eligible'|'unconfirmed';
  cancelOfficeWait(h:H):boolean;
  offered(h:H,c:DawnOwnSelectedCommand):'offered'|'not-offered'|'used'|'unknown';
  act(h:H,t:DawnTwoWaterlinesAttempt):'committed'|'not-run'|'unconfirmed';
  /** Exact durable read only. No writes, using the old action, or replay. */
  check(h:H,c:DawnOwnSelectedCommand,attemptEpoch:string):'historical'|'not-run'|'unconfirmed';
  /** Explicit extended selections only. Exact durable reads, not the
   * latest UI state, offers, or substitute evidence for native authority. */
  postalReceipt?(h:H,c:DawnOwnPostalCommand,attemptEpoch:string):DawnOwnPostalReceipt|null;
  bookmarkReceipt?(h:H,c:DawnOwnBookmarkCommand,attemptEpoch:string):DawnOwnBookmarkReceipt|null;
  /** Clear one exact transient native hold only after positive CHECK proof. */
  releaseVerifiedRetained(h:H,hold:DawnOwnSelectedAttempt):boolean;
  captureAfterDrain():boolean;
}>;
type Link={
  socket:TLSSocket;session:LocalAuthSession;peer:OwnedDirectPlayPeer|null;
  binding:DawnTwoWaterlinesPhoneBinding|null;handle:H|null;
  epoch:string;seq:number;loginGeneration:number;entitlementRevision:number;
  pending:DawnOwnSelectedAttempt|null;offers:Map<string,DawnOwnSelectedOp>;refs:Set<string>;
  observedClosed:boolean;invalid:boolean;hello:boolean;shownMotion:boolean;shownOfficeWait:DawnOwnWaterOfficeWait;
};
const prepBrand:unique symbol=Symbol('selected Dawn actual direct noServer preparation');
export type PreparedOriginalDawnTwoWaterlinesPhone=Readonly<{[prepBrand]:true}>;
export type OriginalDawnTwoWaterlinesPhoneChoice=Readonly<{
  edition:typeof DAWN_OWN_WATER_MAP;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
  /** Absence is the original @1 choice. No automatic cross-format fallback. */
  format?:typeof DAWN_OWN_POSTAL_FORMAT|typeof DAWN_OWN_BOOKMARK_FORMAT;
}>;
type Preparation=Readonly<{
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;
  format:'two-waterlines-v1'|typeof DAWN_OWN_POSTAL_FORMAT|typeof DAWN_OWN_BOOKMARK_FORMAT;
  origin:URL;pagePath:string;socketPath:string;modulePath:string;script:Buffer;transport:OwnedDirectPlayTransport;
  getFile:typeof import('../db/r2_original_dawn_two_waterlines_private_file.ts').readDawnTwoWaterlinesFile;
  getOwner:typeof import('../auth/r2_original_dawn_two_waterlines_owner.ts').readOriginalDawnTwoWaterlinesOwner;
  ownsApp:typeof import('./r2_original_dawn_two_waterlines_native_application.ts').ownsDawnTwoWaterlinesNativeApplication;
  isDirect:typeof import('../auth/r2_lowlands_direct_tls_observation.ts').isOriginalDirectTlsHttp1Socket;
}>;
const prepared=new WeakMap<PreparedOriginalDawnTwoWaterlinesPhone,Preparation>();
const digest=(b:string|Uint8Array)=>createHash('sha256').update(b).digest('hex');
const exactPath=(v:unknown):v is string=>typeof v==='string'&&
  /^\/r2\/dawn-two-waterlines\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const header=(r:IncomingMessage,key:string)=>{const x=r.headersDistinct[key];return x?.length===1?x[0]??null:null;};
const sameHold=(a:DawnOwnSelectedAttempt,b:DawnOwnSelectedAttempt)=>
  a.attemptEpoch===b.attemptEpoch&&equalDawnOwnSelectedCommand(a.command,b.command);
const extendedReceipt=(c:DawnOwnSelectedCommand):c is DawnOwnPostalCommand|DawnOwnBookmarkCommand=>
  isDawnOwnPostalCommand(c)||isDawnOwnBookmarkCommand(c);
type ExtendedProof=Readonly<{postal:DawnOwnPostalReceipt;bookmark:null}|{postal:null;bookmark:DawnOwnBookmarkReceipt}>;

export async function prepareOriginalDawnTwoWaterlinesPhone(choice:OriginalDawnTwoWaterlinesPhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController):Promise<PreparedOriginalDawnTwoWaterlinesPhone>{
  const [{isLocalAccountControllerOf},{chooseOwnedDirectPlayTransport},{isOriginalDirectTlsHttp1Socket},
    {readDawnTwoWaterlinesFile},{readOriginalDawnTwoWaterlinesOwner},{ownsDawnTwoWaterlinesNativeApplication}]=await Promise.all([
      import('../auth/original_local_account_http.ts'),import('./original_owned_direct_ws.ts'),
      import('../auth/r2_lowlands_direct_tls_observation.ts'),
      import('../db/r2_original_dawn_two_waterlines_private_file.ts'),
      import('../auth/r2_original_dawn_two_waterlines_owner.ts'),
      import('./r2_original_dawn_two_waterlines_native_application.ts'),
    ]);
  const {edition,pagePath,browserModule,browserModuleSha256,format}=choice;
  if((format!==undefined&&format!==DAWN_OWN_POSTAL_FORMAT&&format!==DAWN_OWN_BOOKMARK_FORMAT)||edition!==DAWN_OWN_WATER_MAP||
      !exactPath(pagePath)||!isLocalAccountControllerOf(controller,accounts)||
     !(browserModule instanceof Uint8Array)||browserModule.byteLength===0||browserModule.byteLength>256*1024||
     !hex(browserModuleSha256))throw Error('Actual selected private Dawn phone preparation required');
  const origin=new URL(accounts.origin),socketPath=pagePath+'/socket',modulePath=pagePath+'/module',script=Buffer.from(browserModule);
  if(digest(script)!==browserModuleSha256)throw Error('Selected original Dawn module changed');
  const transport=chooseOwnedDirectPlayTransport({origin:origin.origin,path:socketPath},accounts,controller);
  const selected=Object.freeze({[prepBrand]:true as const});
  prepared.set(selected,Object.freeze({accounts,controller,format:format??'two-waterlines-v1',
     origin,pagePath,socketPath,modulePath,script,transport,
    getFile:readDawnTwoWaterlinesFile,getOwner:readOriginalDawnTwoWaterlinesOwner,
    ownsApp:ownsDawnTwoWaterlinesNativeApplication,isDirect:isOriginalDirectTlsHttp1Socket}));
  return selected;
}

export function chooseOriginalDawnTwoWaterlinesPhoneService(selected:PreparedOriginalDawnTwoWaterlinesPhone,
    app:DawnTwoWaterlinesNativeApplication,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const p=prepared.get(selected);
  if(!p||p.accounts!==accounts||p.controller!==controller||
     !p.ownsApp(app,app.file,app.room,app.world))throw Error('Actual selected Dawn app required');
  const actual=p.getFile(app.file),room=app.room,world=app.world,owing=actual===null?null:p.getOwner(actual.owner);
  if(!actual||!owing||!owing.uses(accounts,controller)||actual.mapVersion!==DAWN_OWN_WATER_MAP||
     actual.edition!==DAWN_OWN_WATER_MAP||actual.visit!==DAWN_OWN_WATER_VISIT||actual.format!==p.format||
     (p.format!=='two-waterlines-v1')!==(typeof app.postalReceipt==='function')||
     (p.format===DAWN_OWN_BOOKMARK_FORMAT)!==(typeof app.bookmarkReceipt==='function')||
     !actual.ownsRoom(room,world)||!actual.current('idle')||!owing.current())throw Error('Actual Dawn owner/file/room/format required');
  const prep=p,f=actual,owner=owing,postal=prep.format!=='two-waterlines-v1',bookmark=prep.format===DAWN_OWN_BOOKMARK_FORMAT;
  prepared.delete(selected);
  const {origin,pagePath,socketPath,modulePath,script,transport}=prep;
  // Stable by-value correlation for the genuine selected file/owner/save epoch.
  // The original correlation remains unchanged. The extension cannot reuse it.
  const scope=digest(JSON.stringify([DAWN_OWN_WATER_MAP,f.installation,f.worldSaveId,f.saveEpoch,f.roomId,f.ownerId,f.visit,
    ...(postal?[prep.format]:[])]));
  let link:Link|null=null,stopped=false,finishing=false,terminal:'pending'|'confirmed'|'unknown'='pending';
  const knownNotRun=new Map<string,DawnOwnSelectedAttempt>();
  const nativeCurrent=(phase:Phase)=>{
    try{return prep.getFile(app.file)===f&&f.ownsRoom(room,world)&&f.current(phase)&&owner.current()&&
      prep.ownsApp(app,app.file,room,world);}
    catch{return false;}
  };
  const ready=()=>!stopped&&transport.intakeCurrent()&&nativeCurrent('idle')&&app.ready()&&nativeCurrent('idle');
  function samePeer(l:Link,p:OwnedDirectPlayPeer,phase:Phase){
    if(stopped||l.invalid||l.observedClosed||link!==l||l.peer!==p||p.physical!==l.socket||p.session!==l.session||
       !transport.ownsCurrentPeer(p)||!nativeCurrent(phase))return false;
    const login=owner.observeSameSession(l.session);
    return login?.loginGeneration===l.loginGeneration&&login.entitlementRevision===l.entitlementRevision&&
      nativeCurrent(phase)&&transport.ownsCurrentPeer(p);
  }
  function bound(l:Link,p:OwnedDirectPlayPeer){
    return l.handle!==null&&l.binding!==null&&samePeer(l,p,'idle')&&app.confirms(l.handle,l.binding)&&samePeer(l,p,'idle');
  }
  const envelope=(l:Link)=>({type:bookmark?DAWN_OWN_BOOKMARK_OUTPUT:postal?DAWN_OWN_POSTAL_OUTPUT:DAWN_OWN_WATER_OUTPUT,
    scope,actor:f.ownerId,epoch:l.epoch,seq:l.seq} as const);
  const decodeOutput=bookmark?readDawnOwnBookmarkOutput:postal?readDawnOwnPostalOutput:readDawnOwnWaterOutput;
  const decodeInput=bookmark?readDawnOwnBookmarkInput:postal?readDawnOwnPostalInput:readDawnOwnWaterInput;
  const projectionFormat=(v:DawnTwoWaterlinesNativeProjection)=>
    ('postal' in v)===postal&&('returnBookmark' in v)===bookmark;
  function emit(l:Link,p:OwnedDirectPlayPeer,m:unknown,admitted=true){
    if(admitted?!bound(l,p):!samePeer(l,p,'idle'))return false;
    const raw=JSON.stringify(m);
    return decodeOutput(raw)!==null&&p.sendText(raw)&&(admitted?bound(l,p):samePeer(l,p,'idle'));
  }
  function projection(l:Link,p:OwnedDirectPlayPeer,ignorePending=false){
    if(!bound(l,p)||!l.handle||!l.binding)return null;
    const v=app.view(l.handle);
    if(!v||!projectionFormat(v)||!bound(l,p)||app.frameOf(l.handle,l.binding,'idle')!==v.frame||
       !bound(l,p))return null;
    if(l.pending&&v.held&&!sameHold(l.pending,v.held))return null;
    const held=ignorePending?v.held:l.pending??v.held;
    const {operations,...output}=v;
    const offers:readonly DawnOwnSelectedOffer[]=Object.freeze(held?[]:operations.map(op=>Object.freeze({op,offer:randomUUID()})));
    return Object.freeze({view:Object.freeze({...output,held,offers,move:held===null&&v.move,
       officeWait:held?'unavailable' as const:output.officeWait}),
      offers:new Map(offers.map(o=>[o.offer,o.op]))});
  }
  function push(l:Link,p:OwnedDirectPlayPeer,welcome=false){
    l.offers.clear();l.shownMotion=false;l.shownOfficeWait='unavailable';
    const x=projection(l,p);
    if(!x)return emit(l,p,{...envelope(l),kind:'wait'});
    if(!emit(l,p,welcome?{...envelope(l),kind:'welcome',seq:0,view:x.view}:{...envelope(l),kind:'view',view:x.view}))return false;
    l.offers=x.offers;l.shownMotion=x.view.move&&x.view.held===null;l.shownOfficeWait=x.view.officeWait;return true;
  }
  function attach(l:Link,p:OwnedDirectPlayPeer){
    if(l.hello||!ready()||!samePeer(l,p,'idle'))return false;
    l.hello=true;
    const b:DawnTwoWaterlinesPhoneBinding=Object.freeze({[bindingBrand]:true as const,raw:f.raw,physical:l.socket,
      epoch:l.epoch,ownerId:f.ownerId,visit:DAWN_OWN_WATER_VISIT,installation:f.installation,
      current:(phase:Phase)=>l.binding===b&&samePeer(l,p,phase),
      observedClosed:()=>link===l&&l.observedClosed&&l.socket.destroyed&&l.binding===b});
    bindings.set(b,app.file);l.binding=b;
    const result=app.attach(b);
    if(result.status!=='bound')return result.status==='not-admitted'&&emit(l,p,{...envelope(l),kind:'wait'},false);
    l.handle=result.handle;
    return bound(l,p)&&push(l,p,true);
  }
  function issue(l:Link,p:OwnedDirectPlayPeer,h:H,c:DawnOwnSelectedCommand):DawnTwoWaterlinesAttempt|null{
    const b=l.binding;
    if(!b||l.handle!==h||!l.pending||!bound(l,p))return null;
    const t0=app.frameOf(h,b,'idle');
    if(t0===null||!Number.isSafeInteger(t0)||t0<0||t0>0xffff_ffff||!bound(l,p))return null;
    const t=Object.freeze({[turnBrand]:true as const});
    const fact=Object.freeze({command:c,attemptEpoch:l.epoch,seq:l.seq,frame:t0});
    const current=(phase:Phase)=>l.binding===b&&l.handle===h&&l.seq===fact.seq&&l.pending!==null&&
      sameHold(l.pending,{command:fact.command,attemptEpoch:fact.attemptEpoch})&&samePeer(l,p,phase)&&
      attempts.has(t)&&app.frameOf(h,b,phase)===fact.frame&&samePeer(l,p,phase);
    attempts.set(t,Object.freeze({file:app.file,handle:h,fact,current}));
    if(current('idle'))return t;
    attempts.delete(t);return null;
  }
  function proofOf(l:Link,p:OwnedDirectPlayPeer,h:H,c:DawnOwnPostalCommand|DawnOwnBookmarkCommand,attemptEpoch:string,
      outcome:'committed'|'historical'):ExtendedProof|null{
    const b=l.binding,mark=isDawnOwnBookmarkCommand(c);
    if(!(mark?bookmark:postal)||!b||l.handle!==h||!bound(l,p))return null;
    // The native read must remain on this same actual C and file. Validate
    // before releasing a matching retained hold, never as a fallback.
    if(mark){
      const r=app.bookmarkReceipt?.(h,c,attemptEpoch)??null,v=app.view(h);
      return r&&v&&'returnBookmark' in v&&projectionFormat(v)&&Array.isArray(v.operations)&&bound(l,p)&&
        app.frameOf(h,b,'idle')===v.frame&&bound(l,p)&&dawnOwnBookmarkResultMatches(v,r,c,attemptEpoch,outcome)?
        Object.freeze({postal:null,bookmark:r}):null;
    }
    const r=app.postalReceipt?.(h,c,attemptEpoch)??null,v=app.view(h);
    return r&&v&&'postal' in v&&projectionFormat(v)&&Array.isArray(v.operations)&&bound(l,p)&&
      app.frameOf(h,b,'idle')===v.frame&&bound(l,p)&&dawnOwnPostalResultMatches(v,r,c,attemptEpoch,outcome)?
      Object.freeze({postal:r,bookmark:null}):null;
  }
  function result(l:Link,p:OwnedDirectPlayPeer,h:DawnOwnSelectedAttempt,outcome:Outcome,
      proof:ExtendedProof|null=null){
    if(!bound(l,p))return false;
    l.offers.clear();l.shownMotion=false;l.shownOfficeWait='unavailable';
    let x=outcome==='unconfirmed'?null:projection(l,p,true);
    if(outcome!=='unconfirmed'&&(!x||x.view.held||(!extendedReceipt(h.command)&&
       dawnOwnWaterReceiptMatches(x.view,h.command,h.attemptEpoch)!==(outcome!=='not-run'))||
       (l.pending!==null&&!sameHold(l.pending,h)))){
      outcome='unconfirmed';x=null;
    }
    if(outcome==='unconfirmed'){
      const v=projection(l,p);
      x=v?.view.held&&sameHold(v.view.held,h)?v:null;
    }
    type ProjectedView=NonNullable<ReturnType<typeof projection>>['view'];
    const message=(status:Outcome,view:ProjectedView|null,payload:ExtendedProof|null)=>
      ({...envelope(l),kind:'result',...h,outcome:status,view,
        ...(postal?{postalReceipt:payload?.postal??null}:{}),...(bookmark?{bookmarkReceipt:payload?.bookmark??null}:{})});
    let m=message(outcome,x?.view??null,outcome==='unconfirmed'?null:proof);
    if(decodeOutput(JSON.stringify(m))===null){
      m=message('unconfirmed',null,null);x=null;
    }
    if(!emit(l,p,m))return false;
    if(m.outcome!=='unconfirmed'){
      if(l.pending&&sameHold(l.pending,h))l.pending=null;
      if(x){l.offers=x.offers;l.shownMotion=x.view.move&&x.view.held===null;l.shownOfficeWait=x.view.officeWait;}
    }
    return true;
  }
  function receive(l:Link,p:OwnedDirectPlayPeer,raw:string){
    const m=decodeInput(raw);
    if(!m||!samePeer(l,p,'idle'))return false;
    if(m.kind==='hello')return attach(l,p);
    const h=l.handle;
    if(!h||!l.hello||m.epoch!==l.epoch||m.seq!==l.seq+1||!bound(l,p))return false;
    l.seq=m.seq;
    if(m.kind==='view')return push(l,p);
    if(m.kind==='wait-office'||m.kind==='cancel-office-wait'){
      const shown=l.shownOfficeWait;
      l.offers.clear();l.shownMotion=false;l.shownOfficeWait='unavailable';
      if(l.pending!==null)return push(l,p);
      if(m.kind==='wait-office'&&shown==='available'){
        if(app.requestOfficeWait(h)==='unconfirmed'||!bound(l,p))return false;
      }else if(m.kind==='cancel-office-wait'&&(shown==='waiting'||shown==='priming')){
        if(app.cancelOfficeWait(h)!==true||!bound(l,p))return false;
      }
      return push(l,p);
    }
    if(m.kind==='move'){
      l.offers.clear();
      if(l.pending===null&&l.shownMotion)app.move(h,m.direction);
      return push(l,p);
    }
    const command=m.command;
    if(m.kind==='check'){
      const wanted=Object.freeze({command,attemptEpoch:m.attemptEpoch});
      const v=app.view(h),held=l.pending??v?.held??null;
      if(!v||!bound(l,p)||(held&&!sameHold(held,wanted)))return result(l,p,wanted,'unconfirmed');
      const checked=app.check(h,command,m.attemptEpoch),no=knownNotRun.get(command.ref);
      let o:Outcome=checked==='historical'||checked==='not-run'?checked:
        no&&sameHold(no,wanted)?'not-run':'unconfirmed';
      const proof=o==='historical'&&extendedReceipt(command)?proofOf(l,p,h,command,m.attemptEpoch,o):null;
      if(o==='historical'&&extendedReceipt(command)&&!proof)o='unconfirmed';
      if(o!=='unconfirmed'&&held&&app.releaseVerifiedRetained(h,held)!==true)o='unconfirmed';
      return result(l,p,wanted,o,proof);
    }
    const attempted=Object.freeze({command,attemptEpoch:l.epoch});
    if(l.pending||l.refs.has(command.ref)||knownNotRun.has(command.ref)||
       l.refs.size>=4096||knownNotRun.size>=4096)return result(l,p,attempted,'unconfirmed');
    const offered=l.offers.get(m.offer)===command.op;
    l.offers.clear();l.shownMotion=false;l.shownOfficeWait='unavailable';
    const d=app.offered(h,command);
    if(!bound(l,p))return false;
    if(d!=='offered'&&d!=='not-offered')return result(l,p,attempted,'unconfirmed');
    l.refs.add(command.ref);
    if(!offered||d==='not-offered'){
      knownNotRun.set(command.ref,attempted);
      return result(l,p,attempted,'not-run');
    }
    l.pending=attempted;
    const turn=issue(l,p,h,command);
    if(!turn)return result(l,p,attempted,'unconfirmed');
    let o:Outcome='unconfirmed';
    try{const observed=app.act(h,turn);if(observed==='committed'||observed==='not-run')o=observed;}
    catch{/* Keep the exact possible turn; never turn a thrown write into no-work. */}
    finally{attempts.delete(turn);}
    if(o==='not-run'){
      knownNotRun.set(command.ref,attempted);
      l.pending=null;
    }
    const proof=o==='committed'&&extendedReceipt(command)?proofOf(l,p,h,command,l.epoch,o):null;
    if(o==='committed'&&extendedReceipt(command)&&!proof)o='unconfirmed';
    return result(l,p,attempted,o,proof);
  }
  if(!transport.bindConsumer({
    acceptedBefore101(o){
      if(!ready()||link!==null||transport.acceptedOpening(o.request)!==o||o.verifiedOrigin!==origin.origin||
         o.issuer!==accounts.issuer||o.clientAudience!==accounts.audience||!prep.isDirect(o.connection))
        return 'rejected-before-attach';
      const login=owner.observeSameSession(o.session);
      if(!login||!ready())return 'rejected-before-attach';
      link={socket:o.connection,session:o.session,peer:null,binding:null,handle:null,epoch:randomUUID(),seq:0,
        loginGeneration:login.loginGeneration,entitlementRevision:login.entitlementRevision,pending:null,
        offers:new Map(),refs:new Set(),observedClosed:false,invalid:false,hello:false,shownMotion:false,shownOfficeWait:'unavailable'};
      return 'accepted';
    },
    onNativePeer(p){
      const l=link;
      if(!l||l.peer!==null||l.socket!==p.physical||l.session!==p.session||!ready())return false;
      l.peer=p;return samePeer(l,p,'idle');
    },
    onNativeText(p,bytes){
      const l=link;if(!l||l.peer!==p)throw Error('Unexpected original selected Dawn physical C');
      try{if(receive(l,p,bytes))return;}catch{/* Preserve possible native turn and close this exact C. */}
      l.invalid=true;transport.closePeer(p);
    },
    observeNativeClosed(c,p){
      const l=link;
      if(!l||l.socket!==c||!c.destroyed||l.observedClosed||(l.peer!==null&&l.peer!==p))return false;
      l.invalid=true;l.observedClosed=true;
      if(l.binding!==null&&app.observeClosed(l.binding,l.handle,l.pending)!==true)return false;
      if(l.binding!==null)bindings.delete(l.binding);
      link=null;return true;
    },
  }))throw Error('Cannot bind selected Dawn direct peer exactly once');

  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>晨曦镇 · 两条水线'+
    (bookmark?'、原邮班与西门书签':postal?'与原邮班':'')+'</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="original-dawn-two-waterlines-root" data-socket="'+socketPath+'"'+
    (postal?' data-format="'+prep.format+'"':'')+'><p>尚未连接本人选档。</p></main></body></html>';
  const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"};
  function handlePage(req:IncomingMessage,res:ServerResponse){
    if(req.url!==pagePath&&req.url!==modulePath)return false;
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    const isModule=req.url===modulePath,c=req.socket;
    let allowed=false;
    try{
      if(ready()&&req.method==='GET'&&req.httpVersionMajor===1&&req.httpVersionMinor===1&&
         c instanceof TLSSocket&&prep.isDirect(c)&&header(req,'host')?.toLowerCase()===origin.host.toLowerCase()){
        if(isModule)allowed=header(req,'sec-fetch-site')==='same-origin'&&header(req,'sec-fetch-mode')==='cors'&&
          header(req,'sec-fetch-dest')==='script'&&(req.headersDistinct.origin===undefined||header(req,'origin')===origin.origin);
        else{
          const session=controller.localPageSession(req,c,pagePath);
          allowed=session!==null&&owner.observeSameSession(session)!==null;
        }
        allowed=allowed&&req.socket===c&&!c.destroyed&&ready();
      }
    }catch{/* Remain closed; no generic fallback. */}
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    if(!allowed){res.writeHead(503,{...headers,'content-type':'text/plain; charset=utf-8'});
      res.end('未确认当前原生本人选档，尚未入席。');return true;}
    res.writeHead(200,{...headers,'content-type':isModule?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
    res.end(isModule?script:html);return true;
  }
  /** Physical evidence only: no account or file authority is acquired here.
   * Our link is cleared only by this exact C's positive native close check.
   * The original transport mints the proof only after it stops and every
   * physical C has settled; an unknown close remains held in that transport.
   * An unused transport can drain, but this does not authorize a native seal. */
  function ownsCurrentPhysicalDrain(proof:OwnedDirectPlayDrain):boolean{
    return stopped&&link===null&&transport.ownsCurrentDrain(proof);
  }
  function provePhysicalDrain():OwnedDirectPlayDrain|null{
    if(!stopped||link!==null)return null;
    const proof=transport.proveEmptyAfterPhysicalDrain();
    return proof!==null&&ownsCurrentPhysicalDrain(proof)?proof:null;
  }
  /** Read-only positive native readback before the operator closes the file.
   * Do not substitute cached terminal state for current file authority. */
  function confirmedTerminalAfterPhysicalDrain(proof:OwnedDirectPlayDrain):boolean{
    if(terminal!=='confirmed'||finishing||!ownsCurrentPhysicalDrain(proof))return false;
    try{return prep.getFile(app.file)===f&&f.terminalConfirmed()&&ownsCurrentPhysicalDrain(proof);}
    catch{return false;}
  }
  function finish(proof?:OwnedDirectPlayDrain){
    // The legacy no-argument call still obtains this service's native proof.
    // An explicit wrong/stale proof cannot initiate or confirm any seal.
    if(proof!==undefined&&!ownsCurrentPhysicalDrain(proof))return 'unknown' as const;
    if(terminal!=='pending'||finishing||!stopped||link!==null){
      return proof!==undefined&&terminal==='confirmed'&&!confirmedTerminalAfterPhysicalDrain(proof)
        ?'unknown' as const:terminal;
    }
    const drain=proof??provePhysicalDrain();
    if(!drain||!ownsCurrentPhysicalDrain(drain)||!nativeCurrent('idle'))return terminal;
    finishing=true;
    try{
      terminal=app.captureAfterDrain()===true&&f.terminalConfirmed()&&ownsCurrentPhysicalDrain(drain)?'confirmed':'unknown';
    }catch{terminal='unknown';}
    finally{finishing=false;}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,entryReady:ready,
    stop(){stopped=true;transport.stopThisTransport();},provePhysicalDrain,ownsCurrentPhysicalDrain,
    confirmedTerminalAfterPhysicalDrain,finish});
}

/** The WEST v4 service's exact real, active origin link may reuse the
 * original owner-local journal machinery. These nominal minting adapters
 * are not used by @1–@3 preparations, and never accept an old file or a
 * caller-provided structural current/close callback. */
const westDawnOriginBindings=new WeakMap<DawnTwoWaterlinesPhoneBinding,DawnWestRoundtripOriginBinding>();
const westDawnOriginByActual=new WeakMap<DawnWestRoundtripOriginBinding,DawnTwoWaterlinesPhoneBinding>();
const westDawnOriginTurns=new WeakMap<DawnTwoWaterlinesAttempt,DawnWestRoundtripOriginAttempt>();
const westDawnTurnByActual=new WeakMap<DawnWestRoundtripOriginAttempt,DawnTwoWaterlinesAttempt>();
export function selectWestDawnOriginPhoneBinding(file:DawnTwoWaterlinesFile,actual:DawnWestRoundtripOriginBinding){
  const on=readWestDawnOriginBinding(actual,'idle'),f=readDawnTwoWaterlinesFile(file);
  if(westDawnOriginByActual.has(actual)||!on||on.file!==file||!f||f.format!==DAWN_OWN_WEST_FORMAT||f.visit!==DAWN_OWN_WATER_VISIT||
     f.raw!==on.raw||f.ownerId!==on.ownerId||f.installation!==on.installation)return null;
  const b:DawnTwoWaterlinesPhoneBinding=Object.freeze({[bindingBrand]:true as const,raw:on.raw,physical:on.physical,
    epoch:on.epoch,ownerId:on.ownerId,visit:DAWN_OWN_WATER_VISIT,installation:on.installation,
    current(phase:Phase){
      return westDawnOriginBindings.get(b)===actual&&bindings.get(b)===file&&readWestDawnOriginBinding(actual,phase)===on;
    },
    observedClosed(){
      return westDawnOriginBindings.get(b)===actual&&bindings.get(b)===file&&observedWestDawnOriginBindingClose(actual,file);
    },
  });
  bindings.set(b,file);westDawnOriginBindings.set(b,actual);westDawnOriginByActual.set(actual,b);return b;
}
export function issueWestDawnOriginAttempt(file:DawnTwoWaterlinesFile,actual:DawnWestRoundtripOriginBinding,
    binding:DawnTwoWaterlinesPhoneBinding,h:H,turn:DawnWestRoundtripOriginAttempt){
  if(westDawnOriginBindings.get(binding)!==actual||bindings.get(binding)!==file||!binding.current('idle'))return null;
  const fact=readWestDawnOriginAttempt(actual,turn,'idle');
  if(westDawnTurnByActual.has(turn)||!fact||fact.attemptEpoch!==binding.epoch)return null;
  const t=Object.freeze({[turnBrand]:true as const});
  const current=(phase:Phase)=>westDawnOriginTurns.get(t)===turn&&binding.current(phase)&&
    readWestDawnOriginAttempt(actual,turn,phase)===fact;
  attempts.set(t,Object.freeze({file,handle:h,fact,current}));westDawnOriginTurns.set(t,turn);westDawnTurnByActual.set(turn,t);
  if(current('idle'))return t;
  retireWestDawnOriginAttempt(turn,t);return null;
}
export function retireWestDawnOriginAttempt(turn:DawnWestRoundtripOriginAttempt,t:DawnTwoWaterlinesAttempt):void{
  if(westDawnOriginTurns.get(t)===turn&&westDawnTurnByActual.get(turn)===t){
    attempts.delete(t);westDawnOriginTurns.delete(t);westDawnTurnByActual.delete(turn);
  }
}
export function retireWestDawnOriginPhoneBinding(file:DawnTwoWaterlinesFile,actual:DawnWestRoundtripOriginBinding,
    b:DawnTwoWaterlinesPhoneBinding):boolean{
  if(westDawnOriginBindings.get(b)!==actual||bindings.get(b)!==file||
     !observedWestDawnOriginBindingClose(actual,file))return false;
  bindings.delete(b);westDawnOriginBindings.delete(b);westDawnOriginByActual.delete(actual);return true;
}

/** The Creek chapter @5 service's exact real, active origin link may reuse the
 * original owner-local journal machinery. These nominal minting adapters
 * are not used by @1–@4 preparations, and never accept an old file or a
 * caller-provided structural current/close callback. */
const creekOrchardDawnOriginBindings=new WeakMap<DawnTwoWaterlinesPhoneBinding,DawnCreekOrchardOriginBinding>();
const creekOrchardDawnOriginByActual=new WeakMap<DawnCreekOrchardOriginBinding,DawnTwoWaterlinesPhoneBinding>();
const creekOrchardDawnOriginTurns=new WeakMap<DawnTwoWaterlinesAttempt,DawnCreekOrchardOriginAttempt>();
const creekOrchardDawnTurnByActual=new WeakMap<DawnCreekOrchardOriginAttempt,DawnTwoWaterlinesAttempt>();
export function selectCreekOrchardDawnOriginPhoneBinding(file:DawnTwoWaterlinesFile,actual:DawnCreekOrchardOriginBinding){
  const on=readCreekOrchardDawnOriginBinding(actual,'idle'),f=readDawnTwoWaterlinesFile(file);
  if(creekOrchardDawnOriginByActual.has(actual)||!on||on.file!==file||!f||f.format!==ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT||f.visit!==DAWN_OWN_WATER_VISIT||
     f.raw!==on.raw||f.ownerId!==on.ownerId||f.installation!==on.installation)return null;
  const b:DawnTwoWaterlinesPhoneBinding=Object.freeze({[bindingBrand]:true as const,raw:on.raw,physical:on.physical,
    epoch:on.epoch,ownerId:on.ownerId,visit:DAWN_OWN_WATER_VISIT,installation:on.installation,
    current(phase:Phase){
      return creekOrchardDawnOriginBindings.get(b)===actual&&bindings.get(b)===file&&readCreekOrchardDawnOriginBinding(actual,phase)===on;
    },
    observedClosed(){
      return creekOrchardDawnOriginBindings.get(b)===actual&&bindings.get(b)===file&&observedCreekOrchardDawnOriginBindingClose(actual,file);
    },
  });
  bindings.set(b,file);creekOrchardDawnOriginBindings.set(b,actual);creekOrchardDawnOriginByActual.set(actual,b);return b;
}
export function issueCreekOrchardDawnOriginAttempt(file:DawnTwoWaterlinesFile,actual:DawnCreekOrchardOriginBinding,
    binding:DawnTwoWaterlinesPhoneBinding,h:H,turn:DawnCreekOrchardOriginAttempt){
  if(creekOrchardDawnOriginBindings.get(binding)!==actual||bindings.get(binding)!==file||!binding.current('idle'))return null;
  const fact=readCreekOrchardDawnOriginAttempt(actual,turn,'idle');
  if(creekOrchardDawnTurnByActual.has(turn)||!fact||fact.attemptEpoch!==binding.epoch)return null;
  const t=Object.freeze({[turnBrand]:true as const});
  const current=(phase:Phase)=>creekOrchardDawnOriginTurns.get(t)===turn&&binding.current(phase)&&
    readCreekOrchardDawnOriginAttempt(actual,turn,phase)===fact;
  attempts.set(t,Object.freeze({file,handle:h,fact,current}));creekOrchardDawnOriginTurns.set(t,turn);creekOrchardDawnTurnByActual.set(turn,t);
  if(current('idle'))return t;
  retireCreekOrchardDawnOriginAttempt(turn,t);return null;
}
export function retireCreekOrchardDawnOriginAttempt(turn:DawnCreekOrchardOriginAttempt,t:DawnTwoWaterlinesAttempt):void{
  if(creekOrchardDawnOriginTurns.get(t)===turn&&creekOrchardDawnTurnByActual.get(turn)===t){
    attempts.delete(t);creekOrchardDawnOriginTurns.delete(t);creekOrchardDawnTurnByActual.delete(turn);
  }
}
export function retireCreekOrchardDawnOriginPhoneBinding(file:DawnTwoWaterlinesFile,actual:DawnCreekOrchardOriginBinding,
    b:DawnTwoWaterlinesPhoneBinding):boolean{
  if(creekOrchardDawnOriginBindings.get(b)!==actual||bindings.get(b)!==file||
     !observedCreekOrchardDawnOriginBindingClose(actual,file))return false;
  bindings.delete(b);creekOrchardDawnOriginBindings.delete(b);creekOrchardDawnOriginByActual.delete(actual);return true;
}

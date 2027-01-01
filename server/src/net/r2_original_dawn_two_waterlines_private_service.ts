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
import type { OwnedDirectPlayPeer,OwnedDirectPlayTransport } from './original_owned_direct_ws.ts';
import {
  DAWN_OWN_WATER_MAP,DAWN_OWN_WATER_OUTPUT,DAWN_OWN_WATER_VISIT,dawnOwnWaterReceiptMatches,
  equalDawnOwnWaterCommand,readDawnOwnWaterInput,readDawnOwnWaterOutput,
  type DawnOwnWaterAttempt,type DawnOwnWaterCommand,type DawnOwnWaterDirection,type DawnOwnWaterOffer,
  type DawnOwnWaterOp,type DawnOwnWaterOutput,type DawnOwnWaterView,type DawnOwnWaterOfficeWait,
} from '../../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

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
type AttemptView=Readonly<{command:DawnOwnWaterCommand;attemptEpoch:string;seq:number;frame:number}>;
type H=object;
const attempts=new WeakMap<DawnTwoWaterlinesAttempt,Readonly<{
  file:DawnTwoWaterlinesFile;handle:H;fact:AttemptView;current(p:Phase):boolean;
}>>();
export function readDawnTwoWaterlinesAttempt(file:DawnTwoWaterlinesFile,h:H,t:DawnTwoWaterlinesAttempt,p:Phase='idle'):AttemptView|null{
  const q=attempts.get(t);
  return q?.file===file&&q.handle===h&&q.current(p)?q.fact:null;
}
type Outcome='committed'|'historical'|'not-run'|'unconfirmed';
export type DawnTwoWaterlinesNativeProjection=Readonly<Omit<DawnOwnWaterView,'offers'>&{operations:readonly DawnOwnWaterOp[]}>;
/** Structural types document the contract only; the actual selected native
 * module's nominal owns... check below is mandatory before use. */
export type DawnTwoWaterlinesNativeApplication=Readonly<{
  file:DawnTwoWaterlinesFile;room:RoomRuntime;world:WorldSim;
  ready():boolean;
  attach(b:DawnTwoWaterlinesPhoneBinding):Readonly<{status:'bound';handle:H}|{status:'not-admitted'|'unconfirmed'}>;
  confirms(h:H,b:DawnTwoWaterlinesPhoneBinding):boolean;
  frameOf(h:H,b:DawnTwoWaterlinesPhoneBinding,phase:Phase):number|null;
  observeClosed(b:DawnTwoWaterlinesPhoneBinding,h:H|null,possible:DawnOwnWaterAttempt|null):boolean;
  view(h:H):DawnTwoWaterlinesNativeProjection|null;
  move(h:H,dir:DawnOwnWaterDirection):boolean;
  /** Explicit current own office only. No durable journal write or timer in this wire. */
  requestOfficeWait(h:H):'priming'|'waiting'|'not-eligible'|'unconfirmed';
  cancelOfficeWait(h:H):boolean;
  offered(h:H,c:DawnOwnWaterCommand):'offered'|'not-offered'|'used'|'unknown';
  act(h:H,t:DawnTwoWaterlinesAttempt):'committed'|'not-run'|'unconfirmed';
  /** Exact durable read only. No writes, using the old action, or replay. */
  check(h:H,c:DawnOwnWaterCommand,attemptEpoch:string):'historical'|'not-run'|'unconfirmed';
  /** Clear one exact transient native hold only after positive CHECK proof. */
  releaseVerifiedRetained(h:H,hold:DawnOwnWaterAttempt):boolean;
  captureAfterDrain():boolean;
}>;
type Link={
  socket:TLSSocket;session:LocalAuthSession;peer:OwnedDirectPlayPeer|null;
  binding:DawnTwoWaterlinesPhoneBinding|null;handle:H|null;
  epoch:string;seq:number;loginGeneration:number;entitlementRevision:number;
  pending:DawnOwnWaterAttempt|null;offers:Map<string,DawnOwnWaterOp>;refs:Set<string>;
  observedClosed:boolean;invalid:boolean;hello:boolean;shownMotion:boolean;shownOfficeWait:DawnOwnWaterOfficeWait;
};
const prepBrand:unique symbol=Symbol('selected Dawn actual direct noServer preparation');
export type PreparedOriginalDawnTwoWaterlinesPhone=Readonly<{[prepBrand]:true}>;
export type OriginalDawnTwoWaterlinesPhoneChoice=Readonly<{
  edition:typeof DAWN_OWN_WATER_MAP;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
}>;
type Preparation=Readonly<{
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;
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
const sameHold=(a:DawnOwnWaterAttempt,b:DawnOwnWaterAttempt)=>
  a.attemptEpoch===b.attemptEpoch&&equalDawnOwnWaterCommand(a.command,b.command);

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
  const {edition,pagePath,browserModule,browserModuleSha256}=choice;
  if(edition!==DAWN_OWN_WATER_MAP||!exactPath(pagePath)||!isLocalAccountControllerOf(controller,accounts)||
     !(browserModule instanceof Uint8Array)||browserModule.byteLength===0||browserModule.byteLength>256*1024||
     !hex(browserModuleSha256))throw Error('Actual selected private Dawn phone preparation required');
  const origin=new URL(accounts.origin),socketPath=pagePath+'/socket',modulePath=pagePath+'/module',script=Buffer.from(browserModule);
  if(digest(script)!==browserModuleSha256)throw Error('Selected original Dawn module changed');
  const transport=chooseOwnedDirectPlayTransport({origin:origin.origin,path:socketPath},accounts,controller);
  const selected=Object.freeze({[prepBrand]:true as const});
  prepared.set(selected,Object.freeze({accounts,controller,origin,pagePath,socketPath,modulePath,script,transport,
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
     actual.edition!==DAWN_OWN_WATER_MAP||actual.visit!==DAWN_OWN_WATER_VISIT||
     !actual.ownsRoom(room,world)||!actual.current('idle')||!owing.current())throw Error('Actual Dawn owner/file/room required');
  const prep=p,f=actual,owner=owing;
  prepared.delete(selected);
  const {origin,pagePath,socketPath,modulePath,script,transport}=prep;
  // Stable by-value correlation for the genuine selected file/owner/save epoch.
  // Nothing on this digest confers admission or physical/native authority.
  const scope=digest(JSON.stringify([DAWN_OWN_WATER_MAP,f.installation,f.worldSaveId,f.saveEpoch,f.roomId,f.ownerId,f.visit]));
  let link:Link|null=null,stopped=false,finishing=false,terminal:'pending'|'confirmed'|'unknown'='pending';
  const knownNotRun=new Map<string,DawnOwnWaterAttempt>();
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
  const envelope=(l:Link)=>({type:DAWN_OWN_WATER_OUTPUT,scope,actor:f.ownerId,epoch:l.epoch,seq:l.seq} as const);
  function emit(l:Link,p:OwnedDirectPlayPeer,m:DawnOwnWaterOutput,admitted=true){
    if(admitted?!bound(l,p):!samePeer(l,p,'idle'))return false;
    const raw=JSON.stringify(m);
    return readDawnOwnWaterOutput(raw)!==null&&p.sendText(raw)&&(admitted?bound(l,p):samePeer(l,p,'idle'));
  }
  function projection(l:Link,p:OwnedDirectPlayPeer,ignorePending=false){
    if(!bound(l,p)||!l.handle||!l.binding)return null;
    const v=app.view(l.handle);
    if(!v||!bound(l,p)||app.frameOf(l.handle,l.binding,'idle')!==v.frame||!bound(l,p))return null;
    if(l.pending&&v.held&&!sameHold(l.pending,v.held))return null;
    const held=ignorePending?v.held:l.pending??v.held;
    const {operations,...output}=v;
    const offers:readonly DawnOwnWaterOffer[]=Object.freeze(held?[]:operations.map(op=>Object.freeze({op,offer:randomUUID()})));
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
  function issue(l:Link,p:OwnedDirectPlayPeer,h:H,c:DawnOwnWaterCommand):DawnTwoWaterlinesAttempt|null{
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
  function result(l:Link,p:OwnedDirectPlayPeer,h:DawnOwnWaterAttempt,outcome:Outcome){
    if(!bound(l,p))return false;
    l.offers.clear();l.shownMotion=false;l.shownOfficeWait='unavailable';
    let x=outcome==='unconfirmed'?null:projection(l,p,true);
    if(outcome!=='unconfirmed'&&(!x||x.view.held||
       dawnOwnWaterReceiptMatches(x.view,h.command,h.attemptEpoch)!==(outcome!=='not-run')||
       (l.pending!==null&&!sameHold(l.pending,h)))){
      outcome='unconfirmed';x=null;
    }
    if(outcome==='unconfirmed'){
      const v=projection(l,p);
      x=v?.view.held&&sameHold(v.view.held,h)?v:null;
    }
    let m:DawnOwnWaterOutput={...envelope(l),kind:'result',...h,outcome,view:x?.view??null};
    if(readDawnOwnWaterOutput(JSON.stringify(m))===null){
      m={...envelope(l),kind:'result',...h,outcome:'unconfirmed',view:null};x=null;
    }
    if(!emit(l,p,m))return false;
    if(m.outcome!=='unconfirmed'){
      if(l.pending&&sameHold(l.pending,h))l.pending=null;
      if(x){l.offers=x.offers;l.shownMotion=x.view.move&&x.view.held===null;l.shownOfficeWait=x.view.officeWait;}
    }
    return true;
  }
  function receive(l:Link,p:OwnedDirectPlayPeer,raw:string){
    const m=readDawnOwnWaterInput(raw);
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
      if(o!=='unconfirmed'&&held&&app.releaseVerifiedRetained(h,held)!==true)o='unconfirmed';
      return result(l,p,wanted,o);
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
    return result(l,p,attempted,o);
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
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>晨曦镇 · 两条水线</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="original-dawn-two-waterlines-root" data-socket="'+socketPath+'"><p>尚未连接本人选档。</p></main></body></html>';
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
  function finish(){
    if(terminal!=='pending'||finishing||!stopped||link!==null)return terminal;
    const drain=transport.proveEmptyAfterPhysicalDrain();
    if(!drain||!transport.ownsCurrentDrain(drain)||!nativeCurrent('idle'))return terminal;
    finishing=true;
    try{terminal=app.captureAfterDrain()===true&&f.terminalConfirmed()&&transport.ownsCurrentDrain(drain)?'confirmed':'unknown';}
    catch{terminal='unknown';}
    finally{finishing=false;}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,
    stop(){stopped=true;transport.stopThisTransport();},finish});
}

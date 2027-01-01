/** Actual direct selected TLS C/S carrier for the original owner's Windpass.
 * No listener, general-purpose dispatch, account mint, fallback or opener. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalWindShiftOrderOwner } from '../auth/r2_original_wind_shift_order_owner.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { readOriginalWindShiftOrderFile,type OriginalWindShiftOrderFile,type OriginalWindShiftOrderPhase }
  from '../db/r2_original_wind_shift_order_private_file.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { ownsOriginalWindShiftOrderNativeApplication } from './r2_original_wind_shift_order_private_composer.ts';
import { pinOriginalWindShiftOrderActor,type OriginalWindShiftOrderHandle } from './r2_original_wind_shift_order_private_actor.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer,type OwnedDirectPlayDrain } from './original_owned_direct_ws.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { TICK_MS } from '../../../shared/types/physics.ts';
import { WIND_SHIFT_ORDER_FORMAT,WIND_SHIFT_ORDER_OUTPUT,WIND_SHIFT_ORDER_ROUTE,readWindShiftOrderInput,
  readWindShiftOrderOutput,readWindShiftOrderView,sameWindShiftOrderHold,type WindShiftOrderDirection,type WindShiftOrderHold,
  type WindShiftOrderOperation,type WindShiftOrderOutcome,type WindShiftOrderOutput,type WindShiftOrderReceipt,
  type WindShiftOrderView } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';

type Phase=OriginalWindShiftOrderPhase;
type H=OriginalWindShiftOrderHandle;
export type OriginalWindShiftOrderPhoneBinding=Readonly<{
  physical:TLSSocket;raw:SqlConnection;epoch:string;ownerId:string;visit:0;installation:string;
  current(phase:Phase):boolean;observedClosed():boolean;
}>;
const bindings=new WeakMap<OriginalWindShiftOrderPhoneBinding,OriginalWindShiftOrderFile>();
export const ownsOriginalWindShiftOrderPhoneBinding=(link:OriginalWindShiftOrderPhoneBinding,file:OriginalWindShiftOrderFile)=>
  bindings.get(link)===file;
const issuedBrand:unique symbol=Symbol('actual selected Windpass offer on this C/H');
export type OriginalWindShiftOrderAttempt=Readonly<{[issuedBrand]:true}>;
type AttemptView=Readonly<{hold:WindShiftOrderHold;frame:number;requestSeq:number}>;
const issued=new WeakMap<OriginalWindShiftOrderAttempt,Readonly<{
  file:OriginalWindShiftOrderFile;h:H;view:AttemptView;current(phase:Phase):boolean;
}>>();
export function readOriginalWindShiftOrderAttempt(file:OriginalWindShiftOrderFile,h:H,a:OriginalWindShiftOrderAttempt,phase:Phase='idle'){
  const p=issued.get(a);
  return p?.file===file&&p.h===h&&p.current(phase)?p.view:null;
}
const drainBrand:unique symbol=Symbol('stopped native Windpass game carrier proved physically empty');
export type OriginalWindShiftOrderNativeDrain=Readonly<{[drainBrand]:true}>;
const drains=new WeakMap<OriginalWindShiftOrderNativeDrain,Readonly<{file:OriginalWindShiftOrderFile;current():boolean}>>();
export function ownsOriginalWindShiftOrderNativeDrain(proof:OriginalWindShiftOrderNativeDrain,file:OriginalWindShiftOrderFile):boolean{
  const possible=drains.get(proof);
  return possible?.file===file&&possible.current();
}
export type WindShiftOrderProjection=Omit<WindShiftOrderView,'waiting'|'offers'>&
  Readonly<{operations:readonly WindShiftOrderOperation[]}>;
export type WindShiftOrderDecision=Readonly<{outcome:WindShiftOrderOutcome;receipt:WindShiftOrderReceipt|null}>;
export type OriginalWindShiftOrderNativeApplication=Readonly<{
  file:OriginalWindShiftOrderFile;room:RoomRuntime;world:WorldSim;ready():boolean;
  attach(binding:OriginalWindShiftOrderPhoneBinding):Readonly<{status:'bound';handle:H}|{status:'not-admitted'|'unconfirmed'}>;
  confirms(h:H,binding:OriginalWindShiftOrderPhoneBinding):boolean;
  observeClosed(binding:OriginalWindShiftOrderPhoneBinding,h:H|null,possible:WindShiftOrderHold|null):boolean;
  view(h:H):WindShiftOrderProjection|null;
  move(h:H,d:WindShiftOrderDirection|null):'advanced'|'waiting'|'blocked'|'unknown';
  decision(h:H,hold:WindShiftOrderHold):'offered'|'not-offered'|'used'|'unknown';
  act(h:H,attempt:OriginalWindShiftOrderAttempt):WindShiftOrderDecision;
  check(h:H,hold:WindShiftOrderHold):WindShiftOrderDecision;
  clearVerified(h:H,hold:WindShiftOrderHold,verify:()=>boolean):boolean;
  captureAfterDrain(proof:OriginalWindShiftOrderNativeDrain):boolean;
}>;
export type OriginalWindShiftOrderPhoneChoice=Readonly<{
  format:typeof WIND_SHIFT_ORDER_FORMAT;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
}>;
type Transport=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type Prepared=Readonly<{accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;origin:URL;
  pagePath:string;socketPath:string;modulePath:string;script:Buffer;transport:Transport}>;
const preBrand:unique symbol=Symbol('actual noServer Windpass selected preparation');
export type PreparedOriginalWindShiftOrderPhone=Readonly<{[preBrand]:true}>;
const prepared=new WeakMap<PreparedOriginalWindShiftOrderPhone,Prepared>();
const digest=(x:string|Uint8Array)=>createHash('sha256').update(x).digest('hex');
const one=(req:IncomingMessage,name:string)=>{const all=req.headersDistinct[name];return all?.length===1?all[0]??null:null;};
const unknown=Object.freeze({outcome:'unconfirmed' as const,receipt:null});
const noRun=Object.freeze({outcome:'not-run' as const,receipt:null});
export function prepareOriginalWindShiftOrderPhone(choice:OriginalWindShiftOrderPhoneChoice,accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController):PreparedOriginalWindShiftOrderPhone{
  const path=choice.pagePath,suffix=path.startsWith(WIND_SHIFT_ORDER_ROUTE)?path.slice(WIND_SHIFT_ORDER_ROUTE.length):'';
  if(choice.format!==WIND_SHIFT_ORDER_FORMAT||/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(suffix)?.[0]!==suffix||suffix===''||
     !isLocalAccountControllerOf(controller,accounts)||!(choice.browserModule instanceof Uint8Array)||
     choice.browserModule.byteLength<1||choice.browserModule.byteLength>256*1024||
     /^[0-9a-f]{64}$/.exec(choice.browserModuleSha256)?.[0]!==choice.browserModuleSha256)
    throw Error('Explicit original Windpass phone preparation required');
  const script=Buffer.from(choice.browserModule),origin=new URL(accounts.origin),socketPath=path+'/socket',modulePath=path+'/module';
  if(digest(script)!==choice.browserModuleSha256)throw Error('Reviewed original Windpass phone module changed');
  const transport=chooseOwnedDirectPlayTransport({origin:origin.origin,path:socketPath},accounts,controller);
  const p=Object.freeze({[preBrand]:true as const});
  prepared.set(p,Object.freeze({accounts,controller,origin,pagePath:path,socketPath,modulePath,script,transport}));
  return p;
}
type Wait=Readonly<{station:NonNullable<WindShiftOrderView['duty']>['station'];x:number;y:number;started:number;frame:number}>;
type Link={
  socket:TLSSocket;session:LocalAuthSession;peer:OwnedDirectPlayPeer|null;binding:OriginalWindShiftOrderPhoneBinding|null;
  handle:H|null;epoch:string;seq:number;loginGeneration:number;entitlementRevision:number;
  pending:WindShiftOrderHold|null;offers:Map<string,WindShiftOrderOperation>;refs:Set<string>;
  observedClosed:boolean;invalid:boolean;hello:boolean;shownMotion:boolean;wait:Wait|null;
  timer:ReturnType<typeof setTimeout>|null;
};

export function chooseOriginalWindShiftOrderPhoneService(preparation:PreparedOriginalWindShiftOrderPhone,
    app:OriginalWindShiftOrderNativeApplication,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const p=prepared.get(preparation),fv=readOriginalWindShiftOrderFile(app.file),owner=fv&&readOriginalWindShiftOrderOwner(fv.owner);
  const {room,world,file}=app;
  if(!p||!fv||!owner||p.accounts!==accounts||p.controller!==controller||!owner.uses(accounts,controller)||
     !fv.current('idle')||!fv.ownsRoom(room,world)||!ownsOriginalWindShiftOrderNativeApplication(app,file,room,world))
    throw Error('Actual selected Windpass app and phone configuration not paired');
  const f=fv,o=owner,{origin,pagePath,socketPath,modulePath,script,transport}=p;
  prepared.delete(preparation);
  const scope=digest(JSON.stringify(['crimson-own-local-shift-order-scope@1',f.installation,f.bindingDigest,f.roomId,f.worldSaveId,f.saveEpoch]));
  const notRun=new Map<string,WindShiftOrderHold>();
  let link:Link|null=null,stopped=false,hadAdmitted=false,failedClosed=false,
    terminal:'pending'|'confirmed'|'unknown'='pending',nativeDrain:OriginalWindShiftOrderNativeDrain|null=null;
  const nativeCurrent=(phase:Phase)=>{
    try{return readOriginalWindShiftOrderFile(file)===f&&f.ownsRoom(room,world)&&f.current(phase)&&
      ownsOriginalWindShiftOrderNativeApplication(app,file,room,world)&&o.current();}catch{return false;}
  };
  const ready=()=>!stopped&&!failedClosed&&transport.intakeCurrent()&&nativeCurrent('idle')&&app.ready()&&nativeCurrent('idle');
  const samePeer=(l:Link,peer:OwnedDirectPlayPeer,phase:Phase)=>{
    if(stopped||l.invalid||l.observedClosed||link!==l||l.peer!==peer||l.socket!==peer.physical||l.session!==peer.session||
       !transport.ownsCurrentPeer(peer)||!nativeCurrent(phase))return false;
    const s=o.observeSameSession(l.session);
    return s?.loginGeneration===l.loginGeneration&&s.entitlementRevision===l.entitlementRevision&&
      transport.ownsCurrentPeer(peer)&&nativeCurrent(phase);
  };
  const bound=(l:Link,peer:OwnedDirectPlayPeer)=>!!l.handle&&!!l.binding&&samePeer(l,peer,'idle')&&
    app.confirms(l.handle,l.binding)&&samePeer(l,peer,'idle');
  const common=(l:Link)=>({type:WIND_SHIFT_ORDER_OUTPUT,epoch:l.epoch,actor:f.ownerId,scope,seq:l.seq} as const);
  function emit(l:Link,peer:OwnedDirectPlayPeer,output:WindShiftOrderOutput){
    if(!bound(l,peer))return false;
    const message=JSON.stringify(output);
    return readWindShiftOrderOutput(message)!==null&&peer.sendText(message)&&bound(l,peer);
  }
  function stopWait(l:Link){
    l.wait=null;
    if(l.timer!==null){clearTimeout(l.timer);l.timer=null;}
  }
  function projected(l:Link,peer:OwnedDirectPlayPeer,omitPending=false){
    if(!l.handle||!bound(l,peer))return null;
    const v=app.view(l.handle);
    if(!v||!bound(l,peer)||l.pending&&v.held&&!sameWindShiftOrderHold(l.pending,v.held))return null;
    const held=omitPending?v.held:l.pending??v.held;
    if(held||l.wait&&(v.duty===null||v.duty.station!==l.wait.station||v.duty.onDuty||
       v.x!==l.wait.x||v.y!==l.wait.y))stopWait(l);
    const waiting=l.wait!==null,offers=held||waiting?[]:v.operations.map(op=>Object.freeze({op,offer:randomUUID()}));
    const {operations:_,...source}=v;
    const view=readWindShiftOrderView(Object.freeze({...source,waiting,move:!held&&!waiting&&v.move,held,offers:Object.freeze(offers)}));
    return view?Object.freeze({view,offers:new Map(offers.map(q=>[q.offer,q.op] as const))}):null;
  }
  function publishView(l:Link,peer:OwnedDirectPlayPeer,welcome=false){
    const item=projected(l,peer);
    l.offers.clear();l.shownMotion=false;
    if(!item)return false;
    const output:WindShiftOrderOutput=welcome?{...common(l),kind:'welcome',seq:0,view:item.view}:
      {...common(l),kind:'view',view:item.view};
    if(!emit(l,peer,output))return false;
    l.offers=item.offers;l.shownMotion=item.view.move;return true;
  }
  function attach(l:Link,peer:OwnedDirectPlayPeer){
    if(l.hello||!ready()||!samePeer(l,peer,'idle'))return false;
    l.hello=true;
    const b:OriginalWindShiftOrderPhoneBinding=Object.freeze({raw:f.raw,physical:l.socket,epoch:l.epoch,
      ownerId:f.ownerId,visit:f.visit,installation:f.installation,current:(phase:Phase)=>samePeer(l,peer,phase),
      observedClosed:()=>link===l&&l.observedClosed&&l.socket.destroyed&&l.binding===b});
    bindings.set(b,file);l.binding=b;
    const outcome=app.attach(b);
    if(outcome.status!=='bound')return false;
    l.handle=outcome.handle;hadAdmitted=true;
    return publishView(l,peer,true);
  }
  function issue(l:Link,peer:OwnedDirectPlayPeer,h:H,hold:WindShiftOrderHold){
    if(!bound(l,peer)||!l.pending||!sameWindShiftOrderHold(l.pending,hold))return null;
    const pin=pinOriginalWindShiftOrderActor(h,file,room,world);
    if(!pin?.current('idle')||pin.epoch!==l.epoch)return null;
    const view=Object.freeze({hold,frame:pin.frame,requestSeq:l.seq}),a=Object.freeze({[issuedBrand]:true as const});
    const current=(phase:Phase)=>l.handle===h&&l.seq===view.requestSeq&&l.pending!==null&&
      sameWindShiftOrderHold(l.pending,hold)&&samePeer(l,peer,phase)&&pin.current(phase)&&world.frame===view.frame&&issued.has(a);
    issued.set(a,Object.freeze({file,h,view,current}));
    if(!current('idle')){issued.delete(a);return null;}
    return a;
  }
  function publishResult(l:Link,peer:OwnedDirectPlayPeer,hold:WindShiftOrderHold,outcome:WindShiftOrderDecision){
    const same=l.pending!==null&&sameWindShiftOrderHold(l.pending,hold);
    let decision=outcome,p=outcome.outcome==='unconfirmed'?null:projected(l,peer,true);
    if(decision.outcome!=='unconfirmed'&&(!p||p.view.held!==null||l.pending!==null&&!same)){decision=unknown;p=null;}
    if(decision.outcome==='unconfirmed'){
      const wait=projected(l,peer);
      p=wait?.view.held&&sameWindShiftOrderHold(wait.view.held,hold)?wait:null;
    }
    l.offers.clear();l.shownMotion=false;
    const result:WindShiftOrderOutput={...common(l),kind:'result',hold,outcome:decision.outcome,receipt:decision.receipt,view:p?.view??null};
    if(!emit(l,peer,result))return false;
    if(decision.outcome!=='unconfirmed'&&same)l.pending=null;
    if(decision.outcome!=='unconfirmed'&&p){l.offers=p.offers;l.shownMotion=p.view.move;}
    return true;
  }
  function beginWait(l:Link,peer:OwnedDirectPlayPeer,h:H){
    const v=app.view(h);
    if(l.wait||l.pending||!v||v.held||!v.duty||v.duty.onDuty||!bound(l,peer))return;
    const original=Object.freeze({station:v.duty.station,x:v.x,y:v.y,started:Date.now(),frame:v.frame});
    l.wait=original;l.shownMotion=false;l.offers.clear();
    const schedule=()=>{l.timer=setTimeout(step,Math.ceil(TICK_MS));l.timer.unref();};
    const step=()=>{
      l.timer=null;
      try{
        const pin=pinOriginalWindShiftOrderActor(h,file,room,world);
        const now=Date.now();
        if(l.wait!==original||!bound(l,peer)||l.pending!==null||!pin?.current('idle')||
           !Number.isSafeInteger(now)||now<original.started||now-original.started>21*60*1000||
           pin.frame-original.frame>=32*1200||pin.body.x!==original.x||pin.body.y!==original.y){stopWait(l);return;}
        if((pin.frame-original.frame)%8===0){
          const actual=app.view(h);
          if(!actual||actual.held||actual.duty?.station!==original.station||actual.duty.onDuty){stopWait(l);return;}
        }
        const verdict=app.move(h,null);
        if(verdict==='unknown'||verdict==='blocked'||!bound(l,peer)){stopWait(l);return;}
        if(l.wait===original)schedule();
      }catch{stopWait(l);}
    };
    schedule();
  }
  function receive(l:Link,peer:OwnedDirectPlayPeer,raw:string){
    const m=readWindShiftOrderInput(raw);
    if(!m||!samePeer(l,peer,'idle'))return false;
    if(m.kind==='hello')return attach(l,peer);
    const h=l.handle;
    if(h===null||!l.hello||m.epoch!==l.epoch||m.seq!==l.seq+1||!bound(l,peer))return false;
    l.seq=m.seq;
    if(m.kind==='view')return publishView(l,peer);
    if(m.kind==='cancel-wait'){stopWait(l);return publishView(l,peer);}
    if(m.kind==='wait'){beginWait(l,peer,h);return publishView(l,peer);}
    if(m.kind==='move'){
      l.offers.clear();if(l.wait===null&&l.pending===null&&l.shownMotion)app.move(h,m.direction);
      return publishView(l,peer);
    }
    if(m.kind==='check'){
      const hold=m.hold,saved=l.pending??app.view(h)?.held??null;
      if(saved!==null&&!sameWindShiftOrderHold(saved,hold))return publishResult(l,peer,hold,unknown);
      const earlier=notRun.get(hold.command.ref);
      const read=()=>earlier&&sameWindShiftOrderHold(earlier,hold)?noRun:app.check(h,hold);
      let found=read();
      if(found.outcome!=='unconfirmed'&&saved!==null&&!app.clearVerified(h,hold,()=>{
        const next=read();return next.outcome===found.outcome&&next.receipt?.digest===found.receipt?.digest;
      }))found=unknown;
      return publishResult(l,peer,hold,found);
    }
    if(m.kind!=='act')return false;
    const hold=Object.freeze({command:m.command,attemptEpoch:l.epoch});
    if(l.pending!==null||l.wait!==null||l.refs.has(m.command.ref)||notRun.has(m.command.ref)||l.refs.size>=4096)
      return publishResult(l,peer,hold,unknown);
    const token=l.offers.get(m.offer)===m.command.op;
    l.offers.clear();
    const eligible=app.decision(h,hold);
    if(!bound(l,peer))return false;
    if(eligible==='used'||eligible==='unknown')return publishResult(l,peer,hold,unknown);
    l.refs.add(m.command.ref);
    if(eligible==='not-offered'||!token){
      if(notRun.size>=4096)return publishResult(l,peer,hold,unknown);
      notRun.set(hold.command.ref,hold);return publishResult(l,peer,hold,noRun);
    }
    l.pending=hold; // Never discard the original request if response or commit is unknown.
    const attempt=issue(l,peer,h,hold);
    if(!attempt)return publishResult(l,peer,hold,unknown);
    let so:WindShiftOrderDecision=unknown;
    try{so=app.act(h,attempt);}catch{/* unknown implies read original, never repeat */}finally{issued.delete(attempt);}
    return publishResult(l,peer,hold,so);
  }

  if(!transport.bindConsumer({
    acceptedBefore101(opening){
      if(!ready()||link!==null||transport.acceptedOpening(opening.request)!==opening||
         opening.verifiedOrigin!==origin.origin||opening.issuer!==accounts.issuer||
         opening.clientAudience!==accounts.audience||!isOriginalDirectTlsHttp1Socket(opening.connection))
        return 'rejected-before-attach';
      const auth=o.observeSameSession(opening.session);
      if(!auth||!ready())return 'rejected-before-attach';
      link={socket:opening.connection,session:opening.session,peer:null,binding:null,handle:null,epoch:randomUUID(),seq:0,
        loginGeneration:auth.loginGeneration,entitlementRevision:auth.entitlementRevision,pending:null,offers:new Map(),
        refs:new Set(),observedClosed:false,invalid:false,hello:false,shownMotion:false,wait:null,timer:null};
      return 'accepted';
    },
    onNativePeer(peer){
      const l=link;
      if(!l||l.peer!==null||l.socket!==peer.physical||l.session!==peer.session||!ready())return false;
      l.peer=peer;return samePeer(l,peer,'idle');
    },
    onNativeText(peer,raw){
      const l=link;
      if(!l||l.peer!==peer)throw Error('Wrong actual select Windpass C');
      try{if(receive(l,peer,raw))return;}catch{/* Preserve original possibly attempted request. */}
      stopWait(l);l.invalid=true;transport.closePeer(peer);
    },
    observeNativeClosed(c,peer){
      const l=link;
      if(!l||l.socket!==c||!c.destroyed||l.observedClosed||l.peer!==null&&l.peer!==peer)return false;
      l.observedClosed=true;l.invalid=true;stopWait(l);
      if(l.binding!==null&&app.observeClosed(l.binding,l.handle,l.pending)!==true){failedClosed=true;return false;}
      if(l.binding!==null)bindings.delete(l.binding);
      link=null;return true;
    },
  }))throw Error('Cannot bind the actual original Windpass transport exactly once');

  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>绯樱风廊 · 原双栏班单</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="original-wind-shift-order-phone" data-format="'+WIND_SHIFT_ORDER_FORMAT+'" data-socket="'+socketPath+'"><p>正在核对绯樱本人私档。</p></main></body></html>';
  const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"};
  function handlePage(req:IncomingMessage,res:ServerResponse){
    if(req.url!==pagePath&&req.url!==modulePath)return false;
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    const isModule=req.url===modulePath;
    let allowed=false;
    try{
      const c=req.socket;
      if(ready()&&req.method==='GET'&&req.httpVersionMajor===1&&req.httpVersionMinor===1&&
         c instanceof TLSSocket&&isOriginalDirectTlsHttp1Socket(c)&&one(req,'host')?.toLowerCase()===origin.host.toLowerCase()){
        if(isModule)allowed=one(req,'sec-fetch-site')==='same-origin'&&one(req,'sec-fetch-mode')==='cors'&&
          one(req,'sec-fetch-dest')==='script'&&(req.headersDistinct.origin===undefined||one(req,'origin')===origin.origin);
        else{
          const s=controller.localPageSession(req,c,pagePath);
          allowed=s!==null&&owner.observeSameSession(s)!==null;
        }
        allowed=allowed&&req.socket===c&&!c.destroyed&&ready();
      }
    }catch{/* No public fallback or trusted owner guessed. */}
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    if(!allowed){
      res.writeHead(ready()?401:503,{...headers,'content-type':'text/plain; charset=utf-8'});
      res.end('未确认当前账号与原绯樱本人私档，未入席。');return true;
    }
    res.writeHead(200,{...headers,'content-type':isModule?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
    res.end(isModule?script:html);return true;
  }

  function ownsCurrentPhysicalDrain(proof:OriginalWindShiftOrderNativeDrain){
    return nativeDrain===proof&&ownsOriginalWindShiftOrderNativeDrain(proof,file);
  }
  function provePhysicalDrain(){
    if(nativeDrain&&ownsCurrentPhysicalDrain(nativeDrain))return nativeDrain;
    if(!stopped||failedClosed||link!==null)return null;
    const proof:OwnedDirectPlayDrain|null=transport.proveEmptyAfterPhysicalDrain();
    if(!proof||!transport.ownsCurrentDrain(proof))return null;
    const sense=Object.freeze({[drainBrand]:true as const});
    const current=()=>nativeDrain===sense&&stopped&&!failedClosed&&link===null&&transport.ownsCurrentDrain(proof);
    nativeDrain=sense;drains.set(sense,Object.freeze({file,current}));
    return current()?sense:null;
  }
  function finish(proof:OriginalWindShiftOrderNativeDrain){
    if(terminal!=='pending'||!ownsCurrentPhysicalDrain(proof))return terminal;
    // Mere stopped empty parser is not a positively admitted native actor.
    if(!hadAdmitted||!nativeCurrent('idle')){terminal='unknown';return terminal;}
    try{terminal=app.captureAfterDrain(proof)===true&&f.terminalConfirmed()&&ownsCurrentPhysicalDrain(proof)?'confirmed':'unknown';}
    catch{terminal='unknown';}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,entryReady:ready,provePhysicalDrain,ownsCurrentPhysicalDrain,
    stop(){stopped=true;if(link)stopWait(link);transport.stopThisTransport();},
    finish,confirmedTerminalAfterPhysicalDrain(proof:OriginalWindShiftOrderNativeDrain){
      return terminal==='confirmed'&&ownsCurrentPhysicalDrain(proof)&&f.terminalConfirmed();
    },
  });
}

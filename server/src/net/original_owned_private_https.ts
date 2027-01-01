/** Explicit private direct HTTPS carrier for already chosen game consumers.
 * This file is not imported from the ordinary boot path. Import alone does
 * not open a listener, load a credential file, create users or start frames. */
import { createServer } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isIPv4 } from 'node:net';
import type { Duplex } from 'node:stream';
import { TICK_MS } from '../../../shared/types/physics.ts';
import { configureLocalAccountHttp, type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import type { LocalAccountAuthenticator } from '../auth/original_local_accounts.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';

export type OriginalHttpsRoutes=Readonly<{pagePaths:readonly string[];upgradePath:string}>;
export type OriginalHttpsApp=Readonly<{
  handlePage(req:IncomingMessage,res:ServerResponse):boolean;
  handleUpgrade(req:IncomingMessage,c:Duplex,head:Buffer):boolean;
  advanceNativeFrame():boolean;
  stop():void;
  provePhysicalDrain():object|null;
}>;
type AccountPaths=Parameters<typeof configureLocalAccountHttp>[0];
export type OriginalPrivateHttpsChoice=Readonly<{
  bindAddress:string;port:number;certificate:Uint8Array;privateKey:Uint8Array;accountPaths:AccountPaths;
  accountMode?:'existing-only';clockMode?:'manual';
}>;
const selectionLeaseBrand:unique symbol=Symbol('owned original HTTPS exact selection lease');
export type OriginalHttpsSelectionLease=Readonly<{[selectionLeaseBrand]:true}>;
export type OriginalHttpsSelectionAuthority=Readonly<{
  claim(physical:TLSSocket):OriginalHttpsSelectionLease|null;
  hasObservedUpgradeClose(physical:TLSSocket):boolean;
}>;
const originalSelectionLeases=new WeakMap<OriginalHttpsSelectionLease,Readonly<{
  controller:LocalAccountHttpController;physical:TLSSocket;current():boolean;
}>>();
/** A carrier freeze is only local exclusivity on this exact native upgrade C.
 * A consumer must independently prove its RFC-accepted peer, current original
 * account session, selected owner grant and explicit app consent. */
export function ownsCurrentOriginalHttpsSelectionLease(lease:OriginalHttpsSelectionLease,
    controller:LocalAccountHttpController,physical:TLSSocket):boolean{
  const saved=originalSelectionLeases.get(lease);
  return !!saved&&saved.controller===controller&&saved.physical===physical&&saved.current();
}
type State='prepared'|'starting'|'listening'|'closing'|'closed'|'held';
const exactPath=(v:unknown):v is string=>typeof v==='string'&&
  /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+){0,6}$/.exec(v)?.[0]===v&&
  !v.split('/').some(w=>w==='.'||w==='..')&&v!=='/ws';
const ordinaryPrivateBind=(v:string)=>{
  if(v==='::1')return true;
  if(!isIPv4(v))return false;
  const [a,b]=v.split('.').map(Number);
  return a===127||a===10||a===192&&b===168||a===172&&b!==undefined&&b>=16&&b<=31;
};
const one=(r:IncomingMessage,h:string)=>{
  const value=r.headersDistinct[h];
  return value?.length===1&&typeof value[0]==='string'?value[0]:null;
};

export function prepareOwnedOriginalHttps(input:OriginalPrivateHttpsChoice,accounts:LocalAccountAuthenticator,
    routes:OriginalHttpsRoutes,chooseApp:(actualController:LocalAccountHttpController,
      selection?:OriginalHttpsSelectionAuthority)=>OriginalHttpsApp){
  const {bindAddress,port,certificate,privateKey,accountMode,clockMode}=input;
  if((accountMode!==undefined&&accountMode!=='existing-only')||(clockMode!==undefined&&clockMode!=='manual'))
    throw Error('Unknown explicit private account mode or clock mode');
  const existingOnly=accountMode==='existing-only',manualClock=clockMode==='manual';
  if(!ordinaryPrivateBind(bindAddress)||!Number.isInteger(port)||port<1||port>65535||
     !(certificate instanceof Uint8Array)||certificate.byteLength<1||certificate.byteLength>1024*1024||
     !(privateKey instanceof Uint8Array)||privateKey.byteLength<1||privateKey.byteLength>65536)
    throw Error('Choose the existing TLS material and an exact private direct address/port');
  const accountPaths=Object.freeze({...input.accountPaths}),origin=new URL(accounts.origin);
  if(origin.protocol!=='https:'||origin.origin!==accounts.origin||Number(origin.port||443)!==port)
    throw Error('The configured local account origin must match the selected HTTPS port');
  const controller=configureLocalAccountHttp(accountPaths,accounts);
  const server=createServer({key:Buffer.from(privateKey),cert:Buffer.from(certificate),
    minVersion:'TLSv1.2',maxVersion:'TLSv1.3',ALPNProtocols:['http/1.1'],
    handshakeTimeout:7000,requestTimeout:9000,headersTimeout:7000,keepAliveTimeout:3000,
    maxHeaderSize:12*1024,connectionsCheckingInterval:1000});
  server.maxConnections=160;
  // Take the complete static route selection before a native game
  // allocator/install callback can claim the configured file.
  const reservedAccountPaths=[accountPaths.registerPath,accountPaths.loginPath,accountPaths.logoutPath];
  const post=new Set<string>(existingOnly?[accountPaths.loginPath,accountPaths.logoutPath]:reservedAccountPaths);
  if(!Array.isArray(routes.pagePaths)||routes.pagePaths.length<1||routes.pagePaths.length>5)
    throw Error('Explicit native page paths required');
  const upgradePath=routes.upgradePath,pages=new Set(routes.pagePaths);
  // A disabled registration route remains reserved against a page or parser.
  const used=[...reservedAccountPaths,upgradePath,...routes.pagePaths];
  if(used.some(p=>!exactPath(p))||new Set(used).size!==used.length)
    throw Error('Overlapping, unknown or legacy entry path');
  let state:State='prepared',nativeClosed=false,terminalHeld=false,listenerRequested=false;
  let timer:ReturnType<typeof setInterval>|null=null;
  let ownedStart:(ok:boolean)=>void=()=>{};
  const known=new Set<TLSSocket>(),passedUpgrade=new Set<TLSSocket>(),closedUpgrade=new WeakSet<TLSSocket>();
  type HttpTurn={req:IncomingMessage;res:ServerResponse;finished:boolean;settled:boolean;closed:boolean};
  const httpTurns=new WeakMap<TLSSocket,HttpTurn>(),accountTurns=new Set<HttpTurn>();
  let selectedLease:OriginalHttpsSelectionLease|null=null;
  const selectedSocketCurrent=(c:TLSSocket)=>!terminalHeld&&state==='listening'&&server.listening&&
    known.has(c)&&passedUpgrade.has(c)&&!httpTurns.has(c)&&isOriginalDirectTlsHttp1Socket(c);
  const selectionAuthority:OriginalHttpsSelectionAuthority=Object.freeze({
    claim(physical:TLSSocket){
      // Same synchronous event-loop turn as the caller's actual native peer
      // verification. A candidate HTTP upgrade alone is not RFC acceptance.
      if(selectedLease!==null||accountTurns.size!==0||!selectedSocketCurrent(physical))return null;
      const lease=Object.freeze({[selectionLeaseBrand]:true as const});
      selectedLease=lease; // irreversible for this listener; logout stays real
      originalSelectionLeases.set(lease,Object.freeze({controller,physical,
        current:()=>selectedLease===lease&&accountTurns.size===0&&selectedSocketCurrent(physical)}));
      return lease;
    },
    hasObservedUpgradeClose(physical:TLSSocket){
      return closedUpgrade.has(physical)&&physical.destroyed&&!known.has(physical)&&!passedUpgrade.has(physical);
    },
  });
  // One actual game app per service. Do not inject identities or cohost
  // another gameplay world with unknown original process-global hooks.
  const app=existingOnly&&manualClock?chooseApp(controller,selectionAuthority):chooseApp(controller);
  if(!app||typeof app.handlePage!=='function'||typeof app.handleUpgrade!=='function'||
     typeof app.advanceNativeFrame!=='function'||typeof app.stop!=='function'||
     typeof app.provePhysicalDrain!=='function')throw Error('Explicit native consumer required');
  const cfg=Object.freeze({...app});
  function retireHttpTurn(c:TLSSocket,turn:HttpTurn){
    // Native C close ends physical use, not the awaited account handler.
    // Keep its separate busy record until both settle. A finished response
    // also permits retirement while a keep-alive C remains open.
    if(turn.settled&&(turn.finished||turn.closed))accountTurns.delete(turn);
    if(httpTurns.get(c)!==turn||!turn.finished||!turn.settled)return;
    if(turn.req.socket!==c||turn.res.req!==turn.req||!turn.res.writableFinished||c.destroyed||passedUpgrade.has(c)){
      c.destroy();return;
    }
    httpTurns.delete(c);
  }
  const stopClock=()=>{if(timer!==null){clearInterval(timer);timer=null;}};
  function current(req:IncomingMessage,c:TLSSocket){
    return state==='listening'&&server.listening&&known.has(c)&&req.socket===c&&
      isOriginalDirectTlsHttp1Socket(c)&&req.httpVersionMajor===1&&req.httpVersionMinor===1&&
      one(req,'host')?.toLowerCase()===origin.host.toLowerCase();
  }
  function resetState(held:boolean){
    terminalHeld||=held;
    if(state==='closing'||state==='closed'||state==='held')return;
    state=terminalHeld?'held':'closing';
    ownedStart(false);stopClock();
    // Stop game intake before looking at any closing connection. The engines
    // themselves decide whether a real physical C has positively settled.
    try{cfg.stop();}catch{terminalHeld=true;}
    for(const c of known)if(httpTurns.has(c)||!passedUpgrade.has(c))c.destroy();
    if(listenerRequested)try{server.close(error=>{if(error)terminalHeld=true;});}catch{terminalHeld=true;}
    if(terminalHeld)state='held';
  }
  function end(res:ServerResponse,status:number){
    if(res.headersSent||res.writableEnded||res.destroyed)return;
    res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store',
      'x-content-type-options':'nosniff','connection':'close'});
    res.end(status===404?'此入口未选用。':'此连接目前不可用。');
  }
  // Use the native secureConnection event. Put the registry first, before
  // HTTPS installs/feeds its HTTP parser for this truly negotiated socket.
  server.prependListener('secureConnection',(c:TLSSocket)=>{
    if(state!=='listening'||!isOriginalDirectTlsHttp1Socket(c)){c.destroy();return;}
    known.add(c);
    c.once('close',()=>{
      known.delete(c);
      if(passedUpgrade.delete(c)&&existingOnly&&manualClock)closedUpgrade.add(c);
      const turn=httpTurns.get(c);
      httpTurns.delete(c);
      if(turn){turn.closed=true;retireHttpTurn(c,turn);}
    });
  });
  server.on('request',(req,res)=>{
    const c=req.socket,path=req.url;
    if(c instanceof TLSSocket&&(httpTurns.has(c)||passedUpgrade.has(c))){c.destroy();return;}
    if(!(c instanceof TLSSocket)||!current(req,c)||typeof path!=='string'||res.req!==req){
      end(res,403);return;
    }
    // Even a genuine C cannot be promoted from an unsettled HTTP turn into
    // WebSocket. Node removes the HTTP parser at upgrade without awaiting
    // this application's asynchronous POST or its pending response.
    const turn:HttpTurn={req,res,finished:false,settled:false,closed:false};
    httpTurns.set(c,turn);
    res.once('finish',()=>{turn.finished=res.writableFinished;retireHttpTurn(c,turn);});
    res.once('close',()=>{
      if(httpTurns.get(c)===turn&&!res.writableFinished)c.destroy();
    });
    const finish=()=>{turn.settled=true;retireHttpTurn(c,turn);};
    if(post.has(path)){
      if(selectedLease!==null&&path===accountPaths.loginPath){
        try{end(res,409);}catch{c.destroy();}finally{finish();}
        return;
      }
      if(existingOnly&&manualClock)accountTurns.add(turn);
      void controller.handleAccountPost(req,res).then(
        handled=>{try{if(!handled&&current(req,c))end(res,403);}catch{c.destroy();}finally{finish();}},
        ()=>{try{if(current(req,c))end(res,503);}catch{c.destroy();}finally{finish();}},
      );
      return;
    }
    try{if(!pages.has(path)||!cfg.handlePage(req,res))end(res,404);}catch{end(res,503);}
    finally{finish();}
  });
  server.on('checkContinue',(req,res)=>{
    const c=req.socket;
    if(c instanceof TLSSocket&&(httpTurns.has(c)||passedUpgrade.has(c)))c.destroy();
    else end(res,417);
  });
  server.on('connect',(_req,c)=>c.destroy());
  server.on('upgrade',(req,c,head)=>{
    if(!(c instanceof TLSSocket)||!current(req,c)||httpTurns.has(c)||passedUpgrade.has(c)||typeof req.url!=='string'){
      c.destroy();return;
    }
    if(req.url!==upgradePath){c.destroy();return;}
    passedUpgrade.add(c);
    try{if(!cfg.handleUpgrade(req,c,head))c.destroy();}
    catch{c.destroy();}
  });
  server.on('error',()=>resetState(true));
  server.on('close',()=>{
    nativeClosed=true;stopClock();
    if(state==='starting'||state==='listening'){resetState(true);return;}
    state=terminalHeld?'held':'closed';
  });

  // This separate operator method is never called by import, HTTP or any
  // room. Operator-selected private bind only; no default or public listener.
  function listenSelected():Promise<boolean>{
    if(state!=='prepared')return Promise.resolve(false);
    state='starting';listenerRequested=true;
    return new Promise(resolve=>{
      ownedStart=resolve;
      try{server.listen({host:bindAddress,port,exclusive:true},()=>{
        const address=server.address();
        if(state!=='starting'||!server.listening||!address||typeof address==='string'||
           address.port!==port||address.address!==bindAddress){resetState(true);return;}
        state='listening';
        if(!manualClock)timer=setInterval(()=>{
          if(state!=='listening'||!server.listening)return;
          // Exactly one original step per interval; no unverified catch-up.
          try{cfg.advanceNativeFrame();}catch{resetState(true);}
        },TICK_MS);
        ownedStart(true);
      });}catch{resetState(true);}
    });
  }
  function stopSelected():void{resetState(false);}
  function drainStatus():'not-started'|'pending'|'unknown'|'physical-only'{
    if(terminalHeld)return 'unknown';
    if(!listenerRequested)return 'not-started';
    if(!nativeClosed||state!=='closed'||known.size!==0||passedUpgrade.size!==0||accountTurns.size!==0)return 'pending';
    try{return cfg.provePhysicalDrain()!==null?'physical-only':'unknown';}
    catch{return 'unknown';}
  }
  return Object.freeze({listenSelected,stopSelected,drainStatus});
}

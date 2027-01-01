/** Actual private Sugar @1 socket consumer. No public route or old file. */
import {Buffer} from 'node:buffer';
import {createHash,randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {TLSSocket} from 'node:tls';
import {isOriginalDirectTlsHttp1Socket} from '../auth/r2_lowlands_direct_tls_observation.ts';
import type {LocalAccountAuthenticator,LocalAccountObservation,LocalAuthSession} from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import type {OwnedDirectPlayDrain,OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import type {SugarOwnLocalHandle} from './r2_original_sugar_own_local_private_actor.ts';
import {ownsSugarOwnLocalNativeApplication,type SugarOwnLocalNativeApplication} from './r2_original_sugar_own_local_native_application.ts';
import {
  SUGAR_OWN_LOCAL_GAME_FORMAT,SUGAR_OWN_LOCAL_GAME_OUT,readSugarOwnLocalInput,readSugarOwnLocalOutput,
  readSugarOwnLocalPublicReceipt,sugarDigest,type SugarOwnLocalAction,type SugarOwnLocalAttempt,
  type SugarOwnLocalReceipt,
} from '../../../shared/types/r2_original_sugar_own_local_private_play.ts';

const page=(p:unknown):p is string=>typeof p==='string'&&
  /^\/r2\/sugar-own-local\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(p)?.[0]===p;
const header=(req:IncomingMessage,k:string)=>req.headersDistinct[k]?.length===1?req.headersDistinct[k]?.[0]:null;
const sameLogin=(a:LocalAccountObservation|null,b:LocalAccountObservation)=>
  a?.session==='authenticated'&&b.session==='authenticated'&&a.loginGeneration===b.loginGeneration&&
  a.entitlementRevision===b.entitlementRevision&&a.principal.issuer===b.principal.issuer&&
  a.principal.audience===b.principal.audience&&a.principal.subject===b.principal.subject;
const sameAttempt=(a:SugarOwnLocalAttempt|null,b:SugarOwnLocalAttempt)=>
  a?.ref===b.ref&&a.op===b.op&&a.attemptEpoch===b.attemptEpoch;
type Identity=NonNullable<ReturnType<SugarOwnLocalNativeApplication['identity']>>;
type Link={
  socket:TLSSocket;session:LocalAuthSession;login:LocalAccountObservation;identity:Identity;
  peer:OwnedDirectPlayPeer|null;h:SugarOwnLocalHandle|null;epoch:string|null;seq:number;
  hello:boolean;closing:boolean;checks:number;pending:SugarOwnLocalAttempt|null;
  offers:Map<string,SugarOwnLocalAction>;move:boolean;used:Map<string,SugarOwnLocalAttempt>;
};
export type OriginalSugarOwnLocalPhoneChoice=Readonly<{
  format:typeof SUGAR_OWN_LOCAL_GAME_FORMAT;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
}>;
export function chooseOriginalSugarOwnLocalPhoneService(choice:OriginalSugarOwnLocalPhoneChoice,
    app:SugarOwnLocalNativeApplication,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const {format,pagePath,browserModule,browserModuleSha256}=choice;
  if(format!==SUGAR_OWN_LOCAL_GAME_FORMAT||!page(pagePath)||!ownsSugarOwnLocalNativeApplication(app,accounts,controller)||
     !isLocalAccountControllerOf(controller,accounts)||!(browserModule instanceof Uint8Array)||
     browserModule.length<1||browserModule.length>256*1024||!sugarDigest(browserModuleSha256))
    throw Error('Native Sugar @1 application and independent browser artifact required');
  const script=Buffer.from(browserModule),origin=new URL(accounts.origin),socketPath=pagePath+'/socket',modulePath=pagePath+'/module';
  const actor=app.actor,transport=actor.transport,initial=app.identity();
  if(!initial||!sugarDigest(initial.scope)||createHash('sha256').update(script).digest('hex')!==browserModuleSha256||
     origin.protocol!=='https:'||origin.origin!==accounts.origin||transport.path!==socketPath)
    throw Error('Actual Sugar @1 same-origin transport and exact script required');
  let link:Link|null=null,stopped=false,finishing=false,terminal:'pending'|'confirmed'|'unknown'='pending';
  const identity=()=>app.identity()===initial?initial:null;
  const entryReady=()=>!stopped&&!link?.pending&&app.carrierGameReady()&&actor.entryReady()&&
    ownsSugarOwnLocalNativeApplication(app,accounts,controller)&&identity()!==null;
  const peerCurrent=(l:Link,p:OwnedDirectPlayPeer)=>!stopped&&!l.closing&&link===l&&
    app.carrierGameReady()&&l.peer===p&&p.physical===l.socket&&l.session===p.session&&transport.ownsCurrentPeer(p)&&
    sameLogin(app.observeSameSession(l.session),l.login)&&identity()===l.identity&&transport.ownsCurrentPeer(p);
  const current=(l:Link,p:OwnedDirectPlayPeer)=>l.h!==null&&l.epoch!==null&&peerCurrent(l,p)&&actor.current(l.h)&&peerCurrent(l,p);
  const envelope=(l:Link)=>({type:SUGAR_OWN_LOCAL_GAME_OUT,scope:l.identity.scope,actor:l.identity.actorId,
    epoch:l.epoch,seq:l.seq});
  function send(l:Link,p:OwnedDirectPlayPeer,m:unknown){
    if(!current(l,p))return false;
    const raw=JSON.stringify(m);
    return readSugarOwnLocalOutput(raw)!==null&&current(l,p)&&p.sendText(raw);
  }
  function disable(l:Link){l.offers.clear();l.move=false;}
  function push(l:Link,p:OwnedDirectPlayPeer,welcome=false){
    disable(l);
    const h=l.h;
    if(!h||!current(l,p))return false;
    const state=actor.view(h);
    if(!state)return send(l,p,{...envelope(l),kind:'held'});
    const offers=Object.freeze(l.pending?[]:state.operations.map(op=>Object.freeze({op,offer:randomUUID()})));
    const v=Object.freeze({x:state.x,y:state.y,frame:state.frame,dir:state.dir,hp:state.hp,move:state.move&&!l.pending,
      chapter:state.chapter,held:l.pending,offers});
    if(!send(l,p,{...envelope(l),kind:welcome?'welcome':'view',view:v}))return false;
    l.move=v.move;l.offers=new Map(offers.map(o=>[o.offer,o.op]));return true;
  }
  function result(l:Link,p:OwnedDirectPlayPeer,a:SugarOwnLocalAttempt,status:'committed'|'historical'|'not-run'|'unknown',
      r:SugarOwnLocalReceipt|null){
    return send(l,p,{...envelope(l),kind:'result',status,attempt:a,receipt:r});
  }
  function project(value:unknown){
    if(!value||typeof value!=='object')return null;
    const r=value as Partial<SugarOwnLocalReceipt>;
    return readSugarOwnLocalPublicReceipt({
      action:r.action,ref:r.ref,attemptEpoch:r.attemptEpoch,seq:r.seq,frame:r.frame,digest:r.digest,
    });
  }
  function receive(l:Link,p:OwnedDirectPlayPeer,raw:string){
    if(!peerCurrent(l,p))return false;
    const m=readSugarOwnLocalInput(raw);
    if(!m)return false;
    if(m.kind==='hello'){
      if(l.hello||!entryReady())return false;
      l.hello=true;
      const b=actor.bindPeer(p);
      if(!b||!peerCurrent(l,p))return false;
      l.h=b.handle;l.epoch=b.epoch;
      return actor.admit(b.handle)&&push(l,p,true);
    }
    const epoch=l.epoch,h=l.h;
    if(!h||!epoch||!l.hello||!current(l,p)||m.seq!==l.seq+1)return false;
    l.seq=m.seq;
    if(m.kind==='refresh')return push(l,p);
    if(m.kind==='move'||m.kind==='wait'){
      const may=l.move&&!l.pending;disable(l);
      if(!may)return push(l,p);
      const moved=actor.step(h,m.kind==='move'?m.dir:null);
      if(moved==='unknown')return send(l,p,{...envelope(l),kind:'held'});
      return push(l,p);
    }
    if(m.kind==='check'){
      const asked=m.attempt;
      const before=l.used.get(asked.ref);
      if(l.checks>=128||before&&!sameAttempt(before,asked)||
         l.pending&&!sameAttempt(l.pending,asked))return false;
      l.checks++;
      disable(l);
      const q=actor.check(h,asked);
      const proof=q.status==='historical'?project(q.receipt):null;
      // A read result never clears a retained mutation or re-issues its offer.
      return result(l,p,asked,proof?'historical':'unknown',proof)&&push(l,p);
    }
    if(m.kind!=='act')return false;
    const a=m.attempt;
    if(a.attemptEpoch!==epoch||l.used.has(a.ref)||l.used.size>=256)return false;
    const offered=!l.pending&&l.offers.get(m.offer)===a.op;
    disable(l);
    if(!offered)return result(l,p,a,'not-run',null)&&push(l,p);
    l.used.set(a.ref,a);l.pending=a;
    const q=actor.act(h,a);
    if(q.status==='committed'||q.status==='historical'){
      const proof=project(q.receipt);
      if(!proof||proof.action!==a.op||proof.ref!==a.ref||proof.attemptEpoch!==a.attemptEpoch)
        return result(l,p,a,'unknown',null)&&push(l,p);
      l.pending=null;return result(l,p,a,q.status,proof)&&push(l,p);
    }
    if(q.status==='not-run'){l.pending=null;return result(l,p,a,'not-run',null)&&push(l,p);}
    return result(l,p,a,'unknown',null)&&push(l,p);
  }
  if(!transport.bindConsumer({
    acceptedBefore101(a){
      if(link||!entryReady())return 'rejected-before-attach';
      const i=identity(),s=app.observeSameSession(a.session);
      if(!i||!s||s.session!=='authenticated'||!entryReady())return 'rejected-before-attach';
      const verdict=actor.acceptedBefore101(a);
      if(verdict!=='accepted')return verdict;
      link={socket:a.connection,session:a.session,login:s,identity:i,peer:null,h:null,epoch:null,seq:0,
        hello:false,closing:false,checks:0,pending:null,offers:new Map(),move:false,used:new Map()};
      return 'accepted';
    },
    onNativePeer(p){
      const l=link;
      if(!l||l.peer||l.socket!==p.physical||l.session!==p.session)return false;
      l.peer=p;return actor.onNativePeer(p)&&peerCurrent(l,p);
    },
    onNativeText(p,raw){
      const l=link;
      if(!l||l.peer!==p)throw Error('Unexpected Sugar actual game C');
      try{if(receive(l,p,raw))return;}catch{/* preserve pending */}
      l.closing=true;transport.closePeer(p);
    },
    observeNativeClosed(c,p){
      const l=link;
      if(!l||l.socket!==c||!c.destroyed||l.peer!==p)return false;
      l.closing=true;disable(l);
      if(l.pending||!actor.observeClosed(c,p))return false;
      link=null;return true;
    },
  }))throw Error('Actual Sugar native transport must bind exactly one consumer');

  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>糖汐滩 · 本人地方链</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="original-sugar-own-local-root" data-socket="'+socketPath+'" data-format="'+format+
    '"><p>等待同一私档会话。</p></main></body></html>';
  const headers=Object.freeze({'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"});
  function handlePage(req:IncomingMessage,res:ServerResponse){
    if(req.url!==pagePath&&req.url!==modulePath)return false;
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    const module=req.url===modulePath,c=req.socket;
    let ok=false;
    try{
      if(entryReady()&&req.method==='GET'&&req.httpVersionMajor===1&&req.httpVersionMinor===1&&
         c instanceof TLSSocket&&isOriginalDirectTlsHttp1Socket(c)&&header(req,'host')?.toLowerCase()===origin.host.toLowerCase()&&
         req.headersDistinct.upgrade===undefined&&req.headersDistinct['content-length']===undefined&&
         req.headersDistinct['transfer-encoding']===undefined&&
         (req.headersDistinct.origin===undefined||header(req,'origin')===origin.origin)){
        if(module)ok=header(req,'sec-fetch-site')==='same-origin'&&header(req,'sec-fetch-mode')==='cors'&&
          header(req,'sec-fetch-dest')==='script';
        else if(header(req,'sec-fetch-mode')==='navigate'&&header(req,'sec-fetch-dest')==='document'&&
          ['same-origin','none'].includes(header(req,'sec-fetch-site')??'')){
          const s=controller.localPageSession(req,c,pagePath);
          ok=s!==null&&app.observeSameSession(s)!==null;
        }
        ok=ok&&req.socket===c&&!c.destroyed&&entryReady();
      }
    }catch{/* No fallback candidate. */}
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    res.writeHead(ok?200:503,{...headers,'content-type':ok?(module?'text/javascript; charset=utf-8':'text/html; charset=utf-8'):
      'text/plain; charset=utf-8'});
    res.end(ok?(module?script:html):'尚未确认本人此次糖汐滩私有选档。');return true;
  }
  const ownsCurrentPhysicalDrain=(p:OwnedDirectPlayDrain)=>stopped&&link===null&&transport.ownsCurrentDrain(p);
  function provePhysicalDrain(){
    if(!stopped||link!==null)return null;
    const p=actor.provePhysicalDrain();
    return p&&ownsCurrentPhysicalDrain(p)?p:null;
  }
  const confirmedTerminalAfterPhysicalDrain=(p:OwnedDirectPlayDrain)=>terminal==='confirmed'&&!finishing&&
    ownsCurrentPhysicalDrain(p)&&app.terminalConfirmed(p)&&ownsCurrentPhysicalDrain(p);
  function finish(p:OwnedDirectPlayDrain){
    if(!ownsCurrentPhysicalDrain(p))return 'unknown' as const;
    if(finishing||terminal!=='pending')return terminal==='confirmed'&&!confirmedTerminalAfterPhysicalDrain(p)?
      'unknown' as const:terminal;
    finishing=true;
    try{terminal=app.captureAfterDrain(p)&&app.terminalConfirmed(p)&&ownsCurrentPhysicalDrain(p)?'confirmed':'unknown';}
    catch{terminal='unknown';}finally{finishing=false;}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,entryReady,
    stop(){stopped=true;transport.stopThisTransport();},provePhysicalDrain,ownsCurrentPhysicalDrain,
    confirmedTerminalAfterPhysicalDrain,finish});
}

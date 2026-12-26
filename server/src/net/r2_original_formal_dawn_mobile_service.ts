/** Optional consumer for the actual protected original Dawn phone game.
 * Only the owner of the already chosen direct HTTPS server can invoke this
 * factory. Importing it creates no directories, listeners, accounts or rooms. */
import { createHash } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import type { LocalAccountAuthenticator,LocalAccountPrincipal,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import type { FreshOriginalFormalLowlandsFile } from '../db/driver.sqlite.ts';
import { ORIGINAL_FIRST_CHAPTER_SEAT_STATE,originalFirstChapterPath } from '../../../shared/types/r2_original_first_chapter_view.ts';
import { ORIGINAL_FORMAL_OWN_EXIT_OFFER,ORIGINAL_FORMAL_OWN_EXIT_RESULT,
  readOriginalFormalOwnExitRequest,type OriginalFormalOwnExitStatus } from '../../../shared/types/r2_original_formal_own_exit.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';
import { assembleOriginalFormalLowlandsConnections,type LowlandsConnectionHost,type LowlandsHandle } from './r2_lowlands_connections.ts';
import { createOriginalLowlandsTrustedUpgradeBridge,type OriginalLowlandsUpgradeAuthority } from './r2_lowlands_trusted_upgrade_bridge.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';

type NativeOptions=Parameters<typeof assembleOriginalFormalLowlandsConnections>[0];
type ReadyGame=ReturnType<typeof assembleOriginalFormalLowlandsConnections>;
type FirstFrames=NonNullable<ReturnType<NonNullable<ReadyGame['originalDawnPhoneFrames']>>>;
type SelectedDawn=Readonly<Pick<NativeOptions,'db'|'domain'|'ownerId'|'roomId'|'creekRoomId'>&{
  socketPath:string;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
  selectedOwnerSafeExit?:'original-formal-current-own-save-exit@1';
}>;
type Link={
  readonly session:LocalAuthSession;readonly actor:string;readonly c:TLSSocket;
  peer:OwnedDirectPlayPeer|null;h:LowlandsHandle|null;attachTried:boolean;
  epoch:string|null;invalidated:boolean;sceneSeq:number;
  ownerExitOffered:string|null;ownerExitSpent:boolean;
};
const wallClock=Date.now.bind(Date);
const securePagePath=(v:string)=>/^\/r2\/dawn\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(v)?.[0]===v;
const moduleAsset='/assets/r2-dawn.js';
const digestShape=(v:string)=>/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const header=(req:IncomingMessage,name:string):string|null=>{
  const values=req.headersDistinct[name];
  return values?.length===1&&typeof values[0]==='string'?values[0]:null;
};

/** Stable operator-side character custody key. No browser id, public selector,
 * new account or additional character row comes from this helper. */
export function originalFormalDawnCustodyScope(d:FormalDawnCreekDomain):string{
  return 'r2-dawn-'+createHash('sha256').update(JSON.stringify([
    d.worldNamespace,d.contentRevision,d.worldSaveId,d.saveEpoch,
  ])).digest('hex');
}

export function chooseOriginalFormalDawnMobileService(selected:SelectedDawn,file:FreshOriginalFormalLowlandsFile,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const {db,ownerId,roomId,creekRoomId,socketPath,pagePath,browserModule,browserModuleSha256}=selected;
  const ownerSafeExit=selected.selectedOwnerSafeExit==='original-formal-current-own-save-exit@1';
  if(!originalFirstChapterPath(socketPath)||!securePagePath(pagePath)||
     !(browserModule instanceof Uint8Array)||browserModule.byteLength===0||browserModule.byteLength>256*1024||
     !digestShape(browserModuleSha256))throw Error('Explicit native Dawn paths and selected own browser bundle required');
  const script=Buffer.from(browserModule);
  if(createHash('sha256').update(script).digest('hex')!==browserModuleSha256)
    throw Error('Selected native Dawn browser bundle integrity check failed');
  const domain=Object.freeze({...selected.domain}),scope=originalFormalDawnCustodyScope(domain);
  const selectedOrigin=new URL(accounts.origin);
  const transport=chooseOwnedDirectPlayTransport({origin:selectedOrigin.origin,path:socketPath},accounts,controller);
  type IdentityReading=ReturnType<OriginalLowlandsUpgradeAuthority<LocalAuthSession>['readAuthenticSession']>;
  let game:ReadyGame|null=null,stopping=false;
  const byConnection=new WeakMap<TLSSocket,Link>(),byActor=new Map<string,Link>();

  function custody(principal:LocalAccountPrincipal){
    const c=accounts.readCharacterCustody(scope,principal);
    // A game filename, account registration or browser role cannot become the
    // formal owner. The real captured principal's scoped role must agree.
    return c&&c.scope===scope&&c.principal.issuer===accounts.issuer&&c.principal.audience===accounts.audience&&
      c.principal.subject===principal.subject&&(c.role==='owner')===(c.actorId===ownerId)?c:null;
  }
  const ownership=(c:NonNullable<ReturnType<typeof custody>>)=>Object.freeze({raw:db,domain,issuer:accounts.issuer,
    subject:c.principal.subject,actorId:c.actorId,originalBinding:c.binding});
  function identity(session:LocalAuthSession):IdentityReading{
    const auth=accounts.inspectSession(session);
    if(!auth)return null;
    const c=custody(auth.principal);
    if(!c)return null;
    // Authenticated absence/unknown never equates to terminal ownership.
    // Real revoked login/entitlement retains original role and binding for
    // the existing original provider's independent cleanup checks only.
    return Object.freeze({principal:auth.principal,owner:ownership(c),loginGeneration:auth.loginGeneration,
      entitlementRevision:auth.entitlementRevision,role:c.role,session:auth.session,
      admission:c.entitled?'allowed':'revoked'});
  }
  const bridge=createOriginalLowlandsTrustedUpgradeBridge({issuer:accounts.issuer,audience:accounts.audience,
    origin:selectedOrigin.origin,domain,raw:db,path:socketPath},{
    acceptedValidatedWebSocketOpening:transport.acceptedOpening,
    readAuthenticSession:identity,
    readOriginalOwnership(principal){
      const c=custody(principal);
      return c?ownership(c):null;
    },
    // Do not get a false early ready by asking the same provider to authenticate
    // its room setup. Only the actual committed native #908 source reports ready.
    openedOriginalInstallation:()=>game?.readOriginalFormalInstallation?.()??null,
  });
  if(!bridge)throw Error('Original selected direct Dawn bridge could not be verified');
  const host:LowlandsConnectionHost<TLSSocket>=Object.freeze({
    ...bridge.policy,
    opened:()=>Object.freeze({db,domain,dawnRoomId:roomId,creekRoomId}),
    mayOperatePublicWater:()=>false,
    hasActiveAxeLoan:()=>false,
    partyFor:()=>null,partyCompletion:()=>null,
  });
  game=assembleOriginalFormalLowlandsConnections({db,domain,ownerId,roomId,creekRoomId,
    clock:Object.freeze({nowMs:()=>wallClock()})},host,file,bridge);
  const selectedGame=game;
  if(!selectedGame.readOriginalFormalInstallation?.()||!selectedGame.originalDawnPhoneFrames||
     !selectedGame.originalDawnPhoneInput)throw Error('No actual approved original Dawn first-visit sender');
  function local(p:Link,peer:OwnedDirectPlayPeer){
    return !stopping&&!p.invalidated&&p.peer===peer&&peer.physical===p.c&&peer.session===p.session&&
      byConnection.get(p.c)===p&&byActor.get(p.actor)===p&&transport.ownsCurrentPeer(peer);
  }
  function send(p:Link,peer:OwnedDirectPlayPeer,frames:FirstFrames):boolean{
    const [bound,chapter,dawn]=frames;
    if(!p.h||!local(p,peer)||!selectedGame.confirmOriginalPublishedCharacterWriter(p.h,p.c)||
       !local(p,peer)||bound.viewEpoch!==chapter.viewEpoch||bound.viewEpoch!==dawn.viewEpoch||
       chapter.seq!==dawn.seq||dawn.seq<=p.sceneSeq||(p.epoch!==null&&p.epoch!==bound.viewEpoch))return false;
    try{
      if(p.epoch===null){
        if(!peer.sendText(JSON.stringify(bound)))return false;
        p.epoch=bound.viewEpoch;
      }
      if(!local(p,peer)||!peer.sendText(JSON.stringify(chapter))||
         !local(p,peer)||!peer.sendText(JSON.stringify(dawn)))return false;
      p.sceneSeq=dawn.seq;
      // A display hint, never a grant. Default, another player, an
      // unsettled original actor, and a not-yet-sent scene get no offer.
      if(ownerSafeExit&&p.actor===ownerId&&!p.ownerExitSpent&&p.ownerExitOffered===null&&
          dawn.current!==null&&p.h&&local(p,peer)&&
          selectedGame.confirmOriginalPublishedCharacterWriter(p.h,p.c)&&local(p,peer)&&
          p.epoch===bound.viewEpoch&&peer.sendText(JSON.stringify({
            type:ORIGINAL_FORMAL_OWN_EXIT_OFFER,viewEpoch:bound.viewEpoch,
          })))p.ownerExitOffered=bound.viewEpoch;
      return true;
    }catch{return false;}
  }
  function invalidate(p:Link,peer:OwnedDirectPlayPeer){
    if(p.invalidated||p.peer!==peer||byConnection.get(p.c)!==p||byActor.get(p.actor)!==p)return;
    const epoch=p.epoch;
    p.invalidated=true;p.epoch=null;
    // Non-sensitive display invalidation, not an entitlement revocation or
    // completion. Even an unknown/absent login gets the exact physical close.
    if(epoch&&transport.ownsCurrentPeer(peer))peer.sendText(JSON.stringify({
      type:ORIGINAL_FIRST_CHAPTER_SEAT_STATE,viewEpoch:epoch,state:'cleared',
    }));
    transport.closePeer(peer);
  }
  function requestOwnExit(p:Link,peer:OwnedDirectPlayPeer,h:LowlandsHandle,viewEpoch:string|null){
    const result=selectedGame.releaseOriginalFormalOwn?.(h,p.c);
    const status:OriginalFormalOwnExitStatus=result?.status==='saved'?'visit-saved':
      result?.status==='unknown'?'save-unconfirmed':'unavailable';
    if(local(p,peer)&&p.h===h&&(viewEpoch===null||p.epoch===viewEpoch)){
      // This reports only the known native save. The carrier must still
      // observe the actual C destroyed and the native runtime release.
      peer.sendText(JSON.stringify(viewEpoch===null?
        {type:ORIGINAL_FORMAL_OWN_EXIT_RESULT,status}:
        {type:ORIGINAL_FORMAL_OWN_EXIT_RESULT,viewEpoch,status}));
    }
    if(status!=='unavailable')invalidate(p,peer);
  }
  const ok=transport.bindConsumer({
    acceptedBefore101(opening){
      if(stopping||transport.acceptedOpening(opening.request)!==opening||
         byConnection.has(opening.connection))return 'rejected-before-attach';
      const proof=identity(opening.session);
      if(!proof||proof.session!=='authenticated'||proof.admission!=='allowed'||
         !selectedGame.readOriginalFormalInstallation?.()||byActor.has(proof.owner.actorId))return 'rejected-before-attach';
      // A new generation/S still cannot race the old real connection of the
      // same independently mapped original actor.
      const p:Link={session:opening.session,actor:proof.owner.actorId,c:opening.connection,
        peer:null,h:null,attachTried:false,epoch:null,invalidated:false,sceneSeq:0,
        ownerExitOffered:null,ownerExitSpent:false};
      byConnection.set(p.c,p);byActor.set(p.actor,p);
      return bridge.acceptVerifiedOpeningBefore101(opening.request)===p.c?'accepted':'unknown';
    },
    onNativePeer(peer){
      const p=byConnection.get(peer.physical);
      if(!p||p.peer!==null||p.session!==peer.session||!transport.ownsCurrentPeer(peer))return false;
      p.peer=peer;p.attachTried=true;
      const attached=selectedGame.attach(peer.physical);
      if(attached.status!=='bound'){
        // These three original returns are strictly before native materialization.
        // Anything else can mean an admitted-but-unbound committed native seat.
        if(attached.status==='denied'&&['rooms-closing','connection-busy','no-verified-connection'].includes(attached.reason))
          p.attachTried=false;
        return false;
      }
      if(attached.region!=='dawn-town'||attached.visit!==0||!local(p,peer))return false;
      p.h=attached.handle;
      const frame=selectedGame.originalDawnPhoneFrames?.(p.h,p.c);
      return !!frame&&send(p,peer,frame);
    },
    onNativeText(peer,text){
      const p=byConnection.get(peer.physical);
      if(!p||!p.h||!local(p,peer))return;
      // An explicit separately selected own-leave control, not account
      // logout, forced maintenance, new route, or default client behavior.
      if(ownerSafeExit&&text==='{"type":"original-formal-current-own-save-exit@1"}'){
        requestOwnExit(p,peer,p.h,null);return;
      }
      const ownExitEpoch=ownerSafeExit?readOriginalFormalOwnExitRequest(text):null;
      if(ownExitEpoch!==null){
        if(p.actor!==ownerId||p.epoch!==ownExitEpoch||p.ownerExitOffered!==ownExitEpoch||p.ownerExitSpent)return;
        p.ownerExitSpent=true;
        requestOwnExit(p,peer,p.h,ownExitEpoch);return;
      }
      const frames=selectedGame.originalDawnPhoneInput?.(p.h,p.c,text);
      if(frames){if(!send(p,peer,frames))invalidate(p,peer);return;}
      if(!selectedGame.confirmOriginalPublishedCharacterWriter(p.h,p.c))invalidate(p,peer);
      // A stale/bad command is not a reason to advance, retry or change role.
    },
    observeNativeClosed(c,peer){
      const p=byConnection.get(c);
      if(!p||byActor.get(p.actor)!==p||bridge.observeOriginalPhysicalClose(c)!==c)return false;
      if(p.peer!==peer&&(p.attachTried||p.peer!==null||!peer||peer.physical!==c||peer.session!==p.session))return false;
      p.invalidated=true;p.epoch=null;
      const result=selectedGame.observePhysicalConnectionClosed(c);
      // Before attach, "unbound" just records the true physical end. AFTER
      // a possible attach it might be the original committed-unbound state;
      // don't infer release or reuse from an empty handle.
      if(result!=='parked'&&result!=='released'&&!(result==='unbound-connection-closed'&&!p.attachTried))return false;
      byConnection.delete(c);byActor.delete(p.actor);return true;
    },
  });
  if(!ok)throw Error('Cannot bind the actual original Dawn selected transport');
  function currentNativeIntake(){
    if(stopping||!transport.intakeCurrent())return false;
    transport.reviewAuthenticatedPeers();
    if(stopping||!transport.intakeCurrent())return false;
    for(const p of byActor.values()){
      const peer=p.peer;
      if(!peer)return false; // A true pre-101 window is not a published native seat.
      if(!p.h||!local(p,peer)||!selectedGame.confirmOriginalPublishedCharacterWriter(p.h,p.c)){
        invalidate(p,peer);
        return false; // Exact physical close and settlement still have to run.
      }
    }
    return !stopping&&transport.intakeCurrent();
  }
  function reviewNativePeersAndSweep(){
    return currentNativeIntake()?selectedGame.sweep():null;
  }
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>晨曦镇 · 第一个邮班</title><script type="module" src="'+moduleAsset+'"></script>'+
    '</head><body><main id="original-dawn-root" data-page="'+pagePath+'" data-socket="'+socketPath+'">'+
    '<p>正在核对正式原晨曦。</p></main></body></html>';
  function handlePage(req:IncomingMessage,res:ServerResponse):boolean{
    if(req.url!==pagePath&&req.url!==moduleAsset)return false;
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    const module=req.url===moduleAsset;
    let allowed=false;
    try{
      if(!stopping&&transport.intakeCurrent()&&req.method==='GET'&&req.socket instanceof TLSSocket){
        const c=req.socket;
        if(module){
          // The single selected already-built JS has no user or save data.
          // Module fetch is not an HTML navigation or account grant.
          allowed=req.httpVersionMajor===1&&req.httpVersionMinor===1&&isOriginalDirectTlsHttp1Socket(c)&&
            header(req,'host')?.toLowerCase()===selectedOrigin.host.toLowerCase()&&
            header(req,'sec-fetch-site')==='same-origin'&&header(req,'sec-fetch-mode')==='cors'&&
            header(req,'sec-fetch-dest')==='script'&&
            (req.headersDistinct.origin===undefined||header(req,'origin')===selectedOrigin.origin);
        }else if(selectedGame.readOriginalFormalInstallation?.()){
          const session=controller.localPageSession(req,c,pagePath),claim=session?identity(session):null;
          // Do not mistake account registration or a custody label alone for
          // the real character row in this selected native file.
          allowed=claim?.session==='authenticated'&&claim.admission==='allowed'&&claim.owner.raw===db&&
            req.socket===c&&!c.destroyed&&db.isTransactionActive?.()===false&&
            db.get('SELECT id FROM main.users WHERE id=?',[claim.owner.actorId])?.id===claim.owner.actorId&&
            !!selectedGame.readOriginalFormalInstallation?.();
        }
      }
    }catch{/* Unknown is not authenticated. */}
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer',
      'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
      'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "+
        "connect-src wss://"+selectedOrigin.host+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'"};
    if(stopping||!transport.intakeCurrent()){
      res.writeHead(503,{...headers,'content-type':'text/plain; charset=utf-8'});
      res.end('原晨曦连接暂未就绪。');return true;
    }
    if(!allowed){
      res.writeHead(401,{...headers,'content-type':'text/plain; charset=utf-8'});
      res.end('未确认当前正式账号与原晨曦角色。');return true;
    }
    // The page and the exact selected compiled module are on the same host.
    // Nothing from a browser request supplies an entry module or socket path.
    res.writeHead(200,{...headers,'content-type':module?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
    res.end(module?script:html);
    return true;
  }
  type VacantCloseRead=NonNullable<ReturnType<NonNullable<typeof selectedGame.readOriginalFormalClosedRoomSet>>>;
  type VacantCloseReply=Readonly<{status:'pending'|'unknown'}>|VacantCloseRead|
    Readonly<{status:'historically-confirmed-original-native-close';observedAtClose:VacantCloseRead}>;
  let nativeVacantFinal:VacantCloseRead|'unknown'|null=null,nativeVacantBusy=false;
  function finishVacantOriginalNativeRooms():VacantCloseReply{
    if(nativeVacantFinal==='unknown')return Object.freeze({status:'unknown' as const});
    if(nativeVacantFinal!==null)return Object.freeze({
      status:'historically-confirmed-original-native-close' as const,observedAtClose:nativeVacantFinal,
    });
    const pending=()=>Object.freeze({status:'pending' as const});
    if(nativeVacantBusy||!stopping||byActor.size!==0)return pending();
    const proof=transport.proveEmptyAfterPhysicalDrain();
    if(!proof||!transport.ownsCurrentDrain(proof)||!selectedGame.originalFormalClosureVacancy?.())return pending();
    nativeVacantBusy=true;
    const unsure=()=>{nativeVacantFinal='unknown';return Object.freeze({status:'unknown' as const});};
    try{
      // Explicit actual carrier end, not an account logout or an implicit
      // eviction. A physically parked or an uncertain visit never reaches it.
      if(!transport.ownsCurrentDrain(proof)||!selectedGame.originalFormalClosureVacancy?.())return pending();
      if(selectedGame.closeProvedVacantOriginalFormalPair?.()?.complete!==true)return unsure();
      const first=selectedGame.readOriginalFormalClosedRoomSet?.(),last=selectedGame.readOriginalFormalClosedRoomSet?.();
      if(!first||!last||JSON.stringify(first)!==JSON.stringify(last)||!stopping||byActor.size!==0||
          !transport.ownsCurrentDrain(proof))return unsure();
      nativeVacantFinal=last;return last;
    }catch{return unsure();}
    finally{nativeVacantBusy=false;}
  }
  function stop(){
    stopping=true;
    transport.stopThisTransport();
  }
  return Object.freeze({handleUpgrade:transport.onUpgrade,handlePage,
    advanceNativeFrame:()=>currentNativeIntake()&&selectedGame.advance(),reviewNativePeersAndSweep,stop,
    provePhysicalDrain:transport.proveEmptyAfterPhysicalDrain,finishVacantOriginalNativeRooms,
  });
}

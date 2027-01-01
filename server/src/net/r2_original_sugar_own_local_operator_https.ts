/** Explicit distinct Sugar @1 existing-account control/game carrier; no auto start. */
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { TLSSocket } from 'node:tls';
import {
  SUGAR_OWN_LOCAL_CONTROL_OUTPUT, readSugarOwnLocalControlInput, readSugarOwnLocalControlOutput,
  type SugarOwnLocalControlOutput,
} from '../../../shared/types/r2_original_sugar_own_local_private_play.ts';
import {
  ORIGINAL_SUGAR_OWN_LOCAL_FORMAT,ORIGINAL_SUGAR_OWN_LOCAL_EDITION,originalSugarOwnLocalCustodyScope,
} from '../auth/r2_original_sugar_own_local_owner.ts';
import {
  isOriginalLocalAccountAuthenticator, type LocalAccountAuthenticator, type LocalAccountObservation,
  type LocalAccountPrincipal, type LocalAuthSession,
} from '../auth/original_local_accounts.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import {
  prepareOwnedOriginalHttps, ownsCurrentOriginalHttpsSelectionLease, type OriginalPrivateHttpsChoice,
} from './original_owned_private_https.ts';
import type { OwnedDirectPlayDrain, OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';
import { selectSugarOwnLocalOperatorPrivatePlay } from './r2_original_sugar_own_local_native_application.ts';
import {
  parseSugarOwnLocalOperatorChoice, prepareSugarOwnLocalControlSelection,
  type SugarOwnLocalOperatorChoice,type SugarOwnLocalOperatorSelection,
} from './r2_sugar_own_local_operator_selection.ts';
import {parseSugarOwnLocalTerminalReceipt,type SugarOwnLocalTerminalReceipt}
  from '../db/r2_original_sugar_own_local_private_file.ts';
import {
  readSugarOwnLocalOperatorBundles, type SugarOwnLocalOperatorBundles,
} from './r2_sugar_own_local_operator_bundles.ts';

type CarrierUse='selection'|'game'|'terminal';
const carrierBrand:unique symbol=Symbol('exact Sugar local native control/game carrier');
export type SugarOwnLocalCarrier=Readonly<{[carrierBrand]:true}>;
const carriers=new WeakMap<SugarOwnLocalCarrier,Readonly<{grant:SugarOwnLocalOperatorSelection;current(use:CarrierUse):boolean}>>();
/** This observes the actual lexical carrier, never a caller-provided callback. */
export function ownsSugarOwnLocalCarrier(carrier:SugarOwnLocalCarrier,grant:SugarOwnLocalOperatorSelection,use:CarrierUse):boolean{
  const x=carriers.get(carrier);
  try{return x?.grant===grant&&x.current(use);}catch{return false;}
}
type Phase='control'|'selecting'|'draining-control'|'game-ready'|'stopping'|'held';
type PageState='selectable'|'selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
type Pin=Readonly<{session:LocalAuthSession;observation:LocalAccountObservation;actorId:string;binding:string}>;
type ControlLink={
  readonly physical:TLSSocket;readonly pin:Pin;peer:OwnedDirectPlayPeer|null;
  nonce:string|null;issued:boolean;
};
type Active=Awaited<ReturnType<typeof selectSugarOwnLocalOperatorPrivatePlay>>;
type FinishResult=Readonly<
  {status:'pending'|'unknown'|'no-selection'}|
  {status:'confirmed';receipt:SugarOwnLocalTerminalReceipt}
>;
const pending=Object.freeze({status:'pending' as const});
const unknown=Object.freeze({status:'unknown' as const});
const noSelection=Object.freeze({status:'no-selection' as const});
const playPath=(x:unknown):x is string=>typeof x==='string'&&
  /^\/r2\/sugar-own-local\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(x)?.[0]===x;
const path=(x:unknown):x is string=>typeof x==='string'&&x.length<=256&&
  /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){1,5}$/.exec(x)?.[0]===x;
const one=(req:IncomingMessage,name:string)=>{
  const a=req.headersDistinct[name];return a?.length===1&&typeof a[0]==='string'?a[0]:null;
};
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
const sameAccount=(a:LocalAccountObservation,b:LocalAccountObservation)=>
  a.session==='authenticated'&&b.session==='authenticated'&&a.loginGeneration===b.loginGeneration&&
  a.entitlementRevision===b.entitlementRevision&&samePrincipal(a.principal,b.principal);

export function prepareOriginalSugarOwnLocalOperatorHttps(input:OriginalPrivateHttpsChoice,pagePath:string,
    choice:SugarOwnLocalOperatorChoice,bundles:SugarOwnLocalOperatorBundles,accounts:LocalAccountAuthenticator){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!playPath(pagePath))
    throw Error('Explicit native Sugar Tide Shoal @1 accounts and private page required');
  const selected=parseSugarOwnLocalOperatorChoice(choice),assets=readSugarOwnLocalOperatorBundles(bundles);
  if(!selected||!assets||selected.format!==ORIGINAL_SUGAR_OWN_LOCAL_FORMAT||selected.edition!==ORIGINAL_SUGAR_OWN_LOCAL_EDITION)
    throw Error('Explicit Sugar Tide Shoal @1 file and verified control and game modules required');
  const scope=originalSugarOwnLocalCustodyScope(Object.freeze({
    format:selected.format,edition:selected.edition,roomId:selected.roomId,worldSaveId:selected.worldSaveId,saveEpoch:selected.saveEpoch,
  }));
  if(scope===null)throw Error('Exact existing Sugar private custody scope required');
  const fixed=selected,scopeKey=scope;
  const accountPaths=Object.freeze({...input.accountPaths});
  const {loginPath,logoutPath,registerPath}=accountPaths;
  const loginPage=pagePath+'/login',confirmPage=pagePath+'/confirm',controlModule=pagePath+'/control',
    gameModule=pagePath+'/module',socketPath=pagePath+'/socket';
  const pagePaths=Object.freeze([loginPage,confirmPage,controlModule,pagePath,gameModule]);
  const allPaths=[...pagePaths,socketPath,loginPath,logoutPath,registerPath];
  if(allPaths.some(p=>!path(p))||new Set(allPaths).size!==allPaths.length)
    throw Error('Exact non-overlapping private operator routes required');
  const origin=new URL(accounts.origin);
  const controlBytes=Buffer.from(assets.control.bytes);
  const phone=Object.freeze({format:ORIGINAL_SUGAR_OWN_LOCAL_FORMAT,pagePath,
    browserModule:Buffer.from(assets.phone.bytes),browserModuleSha256:assets.phone.sha256});
  const routes=Object.freeze({pagePaths,upgradePath:socketPath});
  const headers=Object.freeze({'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self' wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"});
  const document=(title:string,main:string)=>
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title>'+
    '<script type="module" src="'+controlModule+'"></script></head><body>'+main+'</body></html>';
  const mount='id="original-sugar-own-local-operator"';
  const loginHtml=document('糖汐滩 · 既有账号登录','<main '+mount+' data-screen="login" data-login="'+loginPath+
    '" data-confirm="'+confirmPage+'"><noscript>启用 JavaScript 后才能登录。</noscript></main>');
  const confirmationHtml=(state:PageState)=>document('糖汐滩 · 本人私有选档',
    '<main '+mount+' data-screen="confirm" data-confirm="'+confirmPage+'" data-socket="'+socketPath+
    '" data-game="'+pagePath+'" data-state="'+state+'" data-logout="'+logoutPath+
    '" data-login-page="'+loginPage+'"><noscript>启用 JavaScript 后才能选择。</noscript></main>');

  function owner(session:LocalAuthSession):Pin|null{
    try{
      const before=accounts.inspectSession(session);
      if(!before||before.session!=='authenticated'||before.principal.issuer!==accounts.issuer||
         before.principal.audience!==accounts.audience)return null;
      const cap=accounts.readCharacterCustody(scopeKey,before.principal),after=accounts.inspectSession(session);
      if(!cap||cap.scope!==scopeKey||cap.entitled!==true||cap.role!=='owner'||!samePrincipal(cap.principal,before.principal)||
         !after||!sameAccount(before,after))return null;
      return Object.freeze({session,observation:after,actorId:cap.actorId,binding:cap.binding});
    }catch{return null;}
  }
  function currentOwner(pin:Pin):boolean{
    const seen=owner(pin.session);
    return !!seen&&seen.session===pin.session&&sameAccount(seen.observation,pin.observation)&&
      seen.actorId===pin.actorId&&seen.binding===pin.binding;
  }
  let finish:(carrierDrained:()=>boolean)=>FinishResult=()=>unknown;
  const prepared=prepareOwnedOriginalHttps({...input,accountPaths,accountMode:'existing-only',clockMode:'manual'},
    accounts,routes,(controller,authority)=>{
      if(!authority)throw Error('Genuine existing-account manual-clock carrier required');
      const carrier=authority;
      const control=prepareSugarOwnLocalControlSelection(accounts,controller,{origin:origin.origin,path:socketPath});
      const transport=control.transport;
      let phase:Phase='control',link:ControlLink|null=null,active:Active|null=null,
        selectedOwner:Pin|null=null,retiring:TLSSocket|null=null,authSelected=false,
        nativeStarted=false,oldProof:OwnedDirectPlayDrain|null=null,gameProof:OwnedDirectPlayDrain|null=null;
      let closedResult:FinishResult|null=null;
      const here=(l:ControlLink,p:OwnedDirectPlayPeer)=>
        link===l&&l.peer===p&&l.physical===p.physical&&l.pin.session===p.session&&transport.ownsCurrentPeer(p)&&
        currentOwner(l.pin)&&transport.ownsCurrentPeer(p);
      function saveControlDrain():OwnedDirectPlayDrain|null{
        if(retiring!==null&&!carrier.hasObservedUpgradeClose(retiring))return null;
        if(oldProof&&transport.ownsCurrentDrain(oldProof))return oldProof;
        const native=transport.proveEmptyAfterPhysicalDrain();
        if(!native||!transport.ownsCurrentDrain(native))return null;
        oldProof=native;return native;
      }
      // A rejected later native upgrade can finish closing just after the
      // selected C. Re-evaluate positive drain without another client action
      // opening or touching a file, even if the first close check was early.
      function ready():boolean{
        try{
          return (phase==='draining-control'||phase==='game-ready')&&link===null&&retiring!==null&&
            !!active&&!!selectedOwner&&currentOwner(selectedOwner)&&!!saveControlDrain()&&active.service.entryReady()&&
            currentOwner(selectedOwner);
        }catch{return false;}
      }
      function held(){
        phase='held';if(link)link.nonce=null;
        transport.stopThisTransport();
        active?.service.stop();
      }
      function stop(){
        const wasSelecting=phase==='selecting';
        if(phase!=='held')phase=wasSelecting?'held':'stopping';
        if(link)link.nonce=null;
        transport.stopThisTransport();
        active?.service.stop();
      }
      function emit(p:OwnedDirectPlayPeer,msg:SugarOwnLocalControlOutput):boolean{
        const raw=JSON.stringify(msg);
        return readSugarOwnLocalControlOutput(raw)!==null&&transport.ownsCurrentPeer(p)&&p.sendText(raw);
      }
      function pageState(session:LocalAuthSession):PageState{
        const pin=selectedOwner??link?.pin??null;
        if(pin&&(session!==pin.session||!currentOwner(pin)))return 'unavailable';
        if(phase==='held')return 'held';
        if(phase==='stopping')return 'unavailable';
        if(ready())return 'game-ready';
        if(phase==='game-ready')return 'unavailable';
        if(phase==='selecting'||phase==='draining-control')return phase;
        return authSelected?'unavailable':'selectable';
      }
      function welcome(l:ControlLink,p:OwnedDirectPlayPeer){
        if(!here(l,p)||phase!=='control'||authSelected||l.issued)return false;
        l.issued=true;l.nonce=randomUUID();
        return emit(p,{type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:'choice',mode:fixed.mode,nonce:l.nonce});
      }
      // The physical close callback below runs inside transport bookkeeping.
      // Re-read the two independent actual close proofs after it retires C.
      function settleControlHandoff(){
        if(phase!=='draining-control'||!active||!selectedOwner||!retiring||link!==null)return;
        if(!currentOwner(selectedOwner)){held();return;}
        if(saveControlDrain())phase='game-ready';
      }
      async function select(l:ControlLink,p:OwnedDirectPlayPeer,nonce:string){
        if(phase!=='control'||authSelected||l.nonce!==nonce||!here(l,p))return;
        // Consume even on an explicit, positively busy refusal. A fresh peer
        // and another intentional click are required, never a nonce retry.
        l.nonce=null;
        try{
          const lease=carrier.claim(p.physical);
          if(!lease){
            emit(p,{type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:'state',state:'unavailable'});
            transport.closePeer(p);return;
          }
          authSelected=true;selectedOwner=l.pin;retiring=l.physical;
          if(!here(l,p)||!ownsCurrentOriginalHttpsSelectionLease(lease,controller,p.physical)){held();return;}
          const granted=control.confirm(p,lease,fixed);
          if(!granted||!here(l,p)||!ownsCurrentOriginalHttpsSelectionLease(lease,controller,p.physical)){held();return;}
          phase='selecting';
          emit(p,{type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:'state',state:'selecting'});
          if(!here(l,p)||!ownsCurrentOriginalHttpsSelectionLease(lease,controller,p.physical)){held();return;}
          // The native selector itself rechecks this exact nominal lease and
          // actual peer throughout async preflight, I/O, and installation.
          nativeStarted=true;
          const witness:SugarOwnLocalCarrier=Object.freeze({[carrierBrand]:true as const});
          carriers.set(witness,Object.freeze({grant:granted,current(use:CarrierUse){
            if(use==='selection')return phase==='selecting'&&here(l,p)&&
              ownsCurrentOriginalHttpsSelectionLease(lease,controller,p.physical);
            if(use==='game')return (phase==='draining-control'||phase==='game-ready')&&
              link===null&&retiring===l.physical&&selectedOwner===l.pin&&currentOwner(l.pin)&&!!saveControlDrain();
            // This invokes the actual listener's native-close/account-turn proof.
            // provePhysicalDrain below doesn't consult this terminal witness.
            return use==='terminal'&&phase==='stopping'&&link===null&&retiring===l.physical&&
              selectedOwner===l.pin&&currentOwner(l.pin)&&prepared.drainStatus()==='physical-only';
          }}));
          const mounted=await selectSugarOwnLocalOperatorPrivatePlay(granted,phone,witness);
          active=mounted;
          if(phase!=='selecting'||!mounted||!here(l,p)||
             !ownsCurrentOriginalHttpsSelectionLease(lease,controller,p.physical)){held();return;}
          phase='draining-control';
          emit(p,{type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:'state',state:'draining-control'});
          // Only the dispatcher below can ever hand this route to the game
          // parser, and only after the old C physically closes.
          transport.stopThisTransport();
        }catch{held();}
      }
      if(!transport.bindConsumer({
        acceptedBefore101(opening){
          if(phase!=='control'||authSelected||link!==null||opening.verifiedOrigin!==origin.origin||
             opening.issuer!==accounts.issuer||opening.clientAudience!==accounts.audience||
             transport.acceptedOpening(opening.request)!==opening||opening.request.socket!==opening.connection)
            return 'rejected-before-attach';
          const pin=owner(opening.session);
          if(!pin||transport.acceptedOpening(opening.request)!==opening||!currentOwner(pin))
            return 'rejected-before-attach';
          link={physical:opening.connection,pin,peer:null,nonce:null,issued:false};
          return 'accepted';
        },
        onNativePeer(peer){
          const l=link;
          if(!l||l.peer!==null||l.physical!==peer.physical||l.pin.session!==peer.session)return false;
          l.peer=peer;
          return phase==='control'&&here(l,peer);
        },
        onNativeText(peer,raw){
          const l=link;
          if(!l||!here(l,peer)){transport.closePeer(peer);return;}
          const m=readSugarOwnLocalControlInput(raw);
          if(!m){transport.closePeer(peer);return;}
          if(m.kind==='hello'){
            if(!welcome(l,peer))transport.closePeer(peer);
          }else if(m.kind==='confirm'){
            if(phase!=='control'||l.nonce!==m.nonce||!l.issued){transport.closePeer(peer);return;}
            void select(l,peer,m.nonce);
          }else{
            const s=pageState(peer.session);
            emit(peer,{type:SUGAR_OWN_LOCAL_CONTROL_OUTPUT,kind:'state',state:s==='selectable'?'unavailable':s});
          }
        },
        observeNativeClosed(c,peer){
          const l=link;
          if(!l||l.physical!==c||!c.destroyed||l.peer!==peer)return false;
          l.nonce=null;link=null;
          if(phase==='selecting')held();
          else if(phase==='draining-control')queueMicrotask(settleControlHandoff);
          return true;
        },
      }))throw Error('Cannot select exact native Sugar control consumer');

      function respond(req:IncomingMessage,res:ServerResponse,status:number,type:string,body:string|Buffer){
        if(res.req===req&&!res.headersSent&&!res.destroyed&&!res.writableEnded){
          res.writeHead(status,{...headers,'content-type':type});res.end(body);
        }
        return true;
      }
      const deny=(req:IncomingMessage,res:ServerResponse)=>respond(req,res,403,'text/plain; charset=utf-8',
        '此本人私有入口尚未就绪。');
      const documentGet=(req:IncomingMessage)=>
        (one(req,'sec-fetch-site')==='none'||one(req,'sec-fetch-site')==='same-origin')&&
        one(req,'sec-fetch-mode')==='navigate'&&one(req,'sec-fetch-dest')==='document';
      const moduleGet=(req:IncomingMessage)=>one(req,'sec-fetch-site')==='same-origin'&&
        one(req,'sec-fetch-mode')==='cors'&&one(req,'sec-fetch-dest')==='script';
      function handlePage(req:IncomingMessage,res:ServerResponse):boolean{
        const c=req.socket,p=req.url;
        if(!(c instanceof TLSSocket)||!isOriginalDirectTlsHttp1Socket(c)||req.method!=='GET'||
           req.httpVersionMajor!==1||req.httpVersionMinor!==1||one(req,'host')?.toLowerCase()!==origin.host.toLowerCase()||
           req.headersDistinct['upgrade']!==undefined||req.headersDistinct['transfer-encoding']!==undefined||
           req.headersDistinct['content-length']!==undefined||
           (req.headersDistinct.origin!==undefined&&one(req,'origin')!==origin.origin))return deny(req,res);
        if(p===loginPage)return documentGet(req)?
          respond(req,res,200,'text/html; charset=utf-8',loginHtml):deny(req,res);
        if(p===controlModule)return moduleGet(req)?
          respond(req,res,200,'text/javascript; charset=utf-8',controlBytes):deny(req,res);
        if(p===confirmPage){
          const s=documentGet(req)?controller.localPageSession(req,c,confirmPage):null;
          if(!s||!owner(s)||req.socket!==c||c.destroyed)return deny(req,res);
          return respond(req,res,200,'text/html; charset=utf-8',confirmationHtml(pageState(s)));
        }
        if(p===pagePath){
          const s=documentGet(req)?controller.localPageSession(req,c,pagePath):null;
          if(!s||s!==selectedOwner?.session||!ready()||!active)return deny(req,res);
          return active.service.handlePage(req,res);
        }
        // This file is static script bytes, not a view of the owner. Only
        // same-origin module loads after the positive handoff reach it.
        if(p===gameModule&&moduleGet(req)&&ready()&&active)return active.service.handlePage(req,res);
        return deny(req,res);
      }
      function handleUpgrade(req:IncomingMessage,c:Duplex,head:Buffer):boolean{
        if(req.url!==socketPath||!(c instanceof TLSSocket)||req.socket!==c)return false;
        if(phase==='control'&&!authSelected)return transport.onUpgrade(req,c,head);
        if(ready()&&active&&selectedOwner&&controller.localWebSocketSession(req,c)===selectedOwner.session&&ready())
          return active.service.handleUpgrade(req,c,head);
        c.destroy();return true;
      }
      function provePhysicalDrain(){
        const rendezvous=saveControlDrain();
        if(link!==null||!rendezvous||!transport.ownsCurrentDrain(rendezvous))return null;
        if(!active)return nativeStarted?null:rendezvous;
        const svc=active.service;
        if(gameProof&&svc.ownsCurrentPhysicalDrain(gameProof))return gameProof;
        const proof=svc.provePhysicalDrain();
        if(!proof||!svc.ownsCurrentPhysicalDrain(proof))return null;
        gameProof=proof;return proof;
      }
      finish=(carrierDrained)=>{
        if(closedResult)return closedResult;
        if(phase==='held')return unknown;
        if(phase!=='stopping'||!carrierDrained()||!provePhysicalDrain())return pending;
        if(!nativeStarted){closedResult=noSelection;return closedResult;}
        const chosen=active,p=gameProof;
        if(!chosen||!p||!selectedOwner||!currentOwner(selectedOwner)){held();return unknown;}
        try{
          const svc=chosen.service;
          if(!svc.ownsCurrentPhysicalDrain(p)||!carrierDrained())return pending;
          const terminal=svc.finish(p);
          if(terminal==='pending')return pending;
          if(terminal!=='confirmed'||!svc.confirmedTerminalAfterPhysicalDrain(p)||!carrierDrained()){
            held();return unknown;
          }
          const receipt=parseSugarOwnLocalTerminalReceipt(chosen.closeConfirmedOperatorTerminal(p));
          if(!receipt||receipt.edition!==fixed.edition||receipt.format!==fixed.format||
             receipt.roomId!==fixed.roomId||
             receipt.worldSaveId!==fixed.worldSaveId||receipt.saveEpoch!==fixed.saveEpoch||
             (fixed.mode==='reopen'&&(receipt.installation!==fixed.previousTerminal.installation||
               receipt.physicalDigest!==fixed.previousTerminal.physicalDigest))){held();return unknown;}
          closedResult=Object.freeze({status:'confirmed' as const,receipt});return closedResult;
        }catch{held();return unknown;}
      };
      return Object.freeze({handlePage,handleUpgrade,stop,provePhysicalDrain,advanceNativeFrame:()=>false});
    });
  let listenAttempted=false,stopRequested=false;
  return Object.freeze({
    listenSelected(){
      if(stopRequested||listenAttempted)return Promise.resolve(false);
      listenAttempted=true;return prepared.listenSelected();
    },
    stopSelected(){
      stopRequested=true;prepared.stopSelected();
    },
    drainStatus:prepared.drainStatus,
    // This is a separate operator call, never reachable from the browser.
    // Normally require the genuine closed carrier and both transport proofs.
    // Before any listen attempt, lexical absence of a listener plus actual
    // stopped empty control transport can prove that no selection occurred.
    finishSelected():FinishResult{
      const drain=prepared.drainStatus();
      if(drain==='unknown')return unknown;
      if(drain==='not-started')return !listenAttempted&&stopRequested?
        finish(()=>!listenAttempted&&stopRequested&&prepared.drainStatus()==='not-started'):pending;
      if(drain==='pending')return pending;
      return finish(()=>prepared.drainStatus()==='physical-only');
    },
  });
}

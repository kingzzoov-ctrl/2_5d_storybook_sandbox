/** Optional consumer for the actual protected original Dawn phone game.
 * Only the owner of the already chosen direct HTTPS server can invoke this
 * factory. Importing it creates no directories, listeners, accounts or rooms. */
import { createHash } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAccountPrincipal,type LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import type { FreshOriginalFormalLowlandsFile } from '../db/driver.sqlite.ts';
import { ORIGINAL_FIRST_CHAPTER_SEAT_STATE,originalFirstChapterPath,type OriginalCreekView } from '../../../shared/types/r2_original_first_chapter_view.ts';
import { readOriginalDawnInput } from '../../../shared/types/r2_original_dawn_play.ts';
import { ORIGINAL_WEST_ROUND_TRIP,ORIGINAL_CREEK_FIRST_OBSERVATIONS,readOriginalWestRoundTripInput,readOriginalWestRoundTripFrame,
  readOriginalWestRoundTripResult,readOriginalWestObservationResult,
  type OriginalWestRoundTripLocation,type OriginalWestRoundTripFrame,type OriginalWestRoundTripInput,
  type OriginalWestObservationMark } from '../../../shared/types/r2_original_west_round_trip.ts';
import { ORIGINAL_CREEK_OWN_D2_POST,readOriginalCreekD2Input,readOriginalCreekD2Result,
  originalCreekD2KnownView,originalCreekD2MatchesChapter,originalCreekD2MatchesResult,
  type OriginalCreekD2Action,type OriginalCreekD2Input,type OriginalCreekD2Outcome,type OriginalCreekD2View } from '../../../shared/types/r2_original_creek_own_d2_post.ts';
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
  selectedFirstOwnWestRoundtrip?:typeof ORIGINAL_WEST_ROUND_TRIP;
  selectedFirstOwnCreekObservations?:typeof ORIGINAL_CREEK_FIRST_OBSERVATIONS;
}>;
type SelectedD2Dawn=SelectedDawn&Readonly<{
  selectedFirstOwnWestRoundtrip:typeof ORIGINAL_WEST_ROUND_TRIP;
  selectedFirstOwnCreekObservations:typeof ORIGINAL_CREEK_FIRST_OBSERVATIONS;
  selectedFirstOwnD2Post:typeof ORIGINAL_CREEK_OWN_D2_POST;
}>;
type D2Attempt=Readonly<{priorRef:string;action:OriginalCreekD2Action;before:OriginalCreekD2View;beforeChapter:OriginalCreekView}>;
type Link={
  readonly session:LocalAuthSession;readonly actor:string;readonly c:TLSSocket;
  peer:OwnedDirectPlayPeer|null;h:LowlandsHandle|null;attachTried:boolean;
  epoch:string|null;invalidated:boolean;sceneSeq:number;
  ownerExitOffered:string|null;ownerExitSpent:boolean;
  location:OriginalWestRoundTripLocation|null;westSeq:number;heldWestRef:string|null;
  observationView:boolean;heldObservation:Readonly<{priorRef:string;mark:OriginalWestObservationMark}>|null;
  d2View:Readonly<{view:OriginalCreekD2View;chapter:OriginalCreekView}>|null;d2Attempt:D2Attempt|null;
  heldD2:Readonly<{priorRef:string;action:OriginalCreekD2Action;canSettle?:true}>|null;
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
export function originalFormalDawnCustodyScope(d:FormalDawnCreekDomain,d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST):string{
  if(d2Edition!==undefined&&d2Edition!==ORIGINAL_CREEK_OWN_D2_POST)throw Error('Unknown selected original D2 own custody scope');
  return (d2Edition===undefined?'r2-dawn-':'r2-dawn-d2-')+createHash('sha256').update(JSON.stringify([
    d.worldNamespace,d.contentRevision,d.worldSaveId,d.saveEpoch,...(d2Edition===undefined?[]:[d2Edition]),
  ])).digest('hex');
}

export function chooseOriginalFormalDawnMobileService(selected:SelectedDawn,file:FreshOriginalFormalLowlandsFile,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  return chooseOriginalFormalDawnMobileServiceCore(selected,file,accounts,controller);
}
/** New explicit owner-curated D2 mobile selection, not another mode of the
 * old public/default route. Require a real account owner session before the
 * fresh native file is claimed; the caller must have an existing exact grant. */
export function chooseOriginalFormalD2OwnMobileService(selected:SelectedD2Dawn,file:FreshOriginalFormalLowlandsFile,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,selectedOwnerSession:LocalAuthSession){
  if(selected.selectedFirstOwnD2Post!==ORIGINAL_CREEK_OWN_D2_POST||selected.selectedOwnerSafeExit!==undefined||
      selected.selectedFirstOwnWestRoundtrip!==ORIGINAL_WEST_ROUND_TRIP||
      selected.selectedFirstOwnCreekObservations!==ORIGINAL_CREEK_FIRST_OBSERVATIONS||
      !isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Explicit original D2 local account owner and first WEST selection required');
  const fixed=Object.freeze({...selected,domain:Object.freeze({...selected.domain})});
  const scope=originalFormalDawnCustodyScope(fixed.domain,ORIGINAL_CREEK_OWN_D2_POST),auth=accounts.inspectSession(selectedOwnerSession);
  const grant=auth?.session==='authenticated'?accounts.readCharacterCustody(scope,auth.principal):null;
  if(!auth||auth.session!=='authenticated'||auth.principal.issuer!==accounts.issuer||auth.principal.audience!==accounts.audience||
     !grant||grant.scope!==scope||grant.role!=='owner'||!grant.entitled||grant.actorId!==fixed.ownerId||
     grant.principal.issuer!==auth.principal.issuer||grant.principal.audience!==auth.principal.audience||
     grant.principal.subject!==auth.principal.subject)throw Error('No existing authenticated original D2 own custody');
  const ownsChoice=()=>{
    const now=accounts.inspectSession(selectedOwnerSession);
    if(!now||now.session!=='authenticated'||now.loginGeneration!==auth.loginGeneration||now.entitlementRevision!==auth.entitlementRevision||
       now.principal.issuer!==grant.principal.issuer||now.principal.audience!==grant.principal.audience||now.principal.subject!==grant.principal.subject)return false;
    const current=accounts.readCharacterCustody(scope,now.principal);
    return !!current&&current.scope===scope&&current.role==='owner'&&current.entitled&&current.actorId===grant.actorId&&current.binding===grant.binding&&
      current.principal.issuer===grant.principal.issuer&&current.principal.audience===grant.principal.audience&&current.principal.subject===grant.principal.subject;
  };
  if(!ownsChoice())throw Error('Changed original D2 owner custody before private composition');
  return chooseOriginalFormalDawnMobileServiceCore(fixed,file,accounts,controller,ORIGINAL_CREEK_OWN_D2_POST,ownsChoice);
}
function chooseOriginalFormalDawnMobileServiceCore(selected:SelectedDawn,file:FreshOriginalFormalLowlandsFile,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST,ownsD2Choice?:()=>boolean){
  const {db,ownerId,roomId,creekRoomId,socketPath,pagePath,browserModule,browserModuleSha256}=selected;
  const ownerSafeExit=selected.selectedOwnerSafeExit==='original-formal-current-own-save-exit@1';
  const firstOwnWest=selected.selectedFirstOwnWestRoundtrip===ORIGINAL_WEST_ROUND_TRIP;
  const firstOwnObservations=selected.selectedFirstOwnCreekObservations===ORIGINAL_CREEK_FIRST_OBSERVATIONS;
  const firstOwnD2=d2Edition===ORIGINAL_CREEK_OWN_D2_POST;
  if(firstOwnD2&&(!firstOwnWest||!firstOwnObservations||ownsD2Choice?.()!==true))
    throw Error('No current separately selected original D2 owner choice');
  if(selected.selectedFirstOwnCreekObservations!==undefined&&(!firstOwnWest||!firstOwnObservations))
    throw Error('Separate original first Creek observation selection requires the selected first WEST carrier');
  if(!originalFirstChapterPath(socketPath)||!securePagePath(pagePath)||
     !(browserModule instanceof Uint8Array)||browserModule.byteLength===0||browserModule.byteLength>256*1024||
     !digestShape(browserModuleSha256))throw Error('Explicit native Dawn paths and selected own browser bundle required');
  const script=Buffer.from(browserModule);
  if(createHash('sha256').update(script).digest('hex')!==browserModuleSha256)
    throw Error('Selected native Dawn browser bundle integrity check failed');
  const domain=Object.freeze({...selected.domain}),scope=originalFormalDawnCustodyScope(domain,d2Edition);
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
  if(firstOwnD2&&ownsD2Choice?.()!==true)throw Error('Original D2 custody changed before native file claim');
  game=assembleOriginalFormalLowlandsConnections({db,domain,ownerId,roomId,creekRoomId,
    clock:Object.freeze({nowMs:()=>wallClock()})},host,file,bridge,firstOwnWest?ORIGINAL_WEST_ROUND_TRIP:undefined,
    firstOwnObservations?ORIGINAL_CREEK_FIRST_OBSERVATIONS:undefined,d2Edition);
  const selectedGame=game;
  if(!selectedGame.readOriginalFormalInstallation?.()||!selectedGame.originalDawnPhoneFrames||
     !selectedGame.originalDawnPhoneInput)throw Error('No actual approved original Dawn first-visit sender');
  if(firstOwnWest&&(!selectedGame.originalWestRoundTripPhoneFrames||!selectedGame.originalWestRoundTripPhoneInput||
      !selectedGame.confirmOriginalWestRoundTripHeld||!selectedGame.confirmOriginalWestRoundTripReadback))throw Error('No actual selected original first WEST carrier');
  if(firstOwnObservations&&(!selectedGame.confirmOriginalWestObservationHeld||
      !selectedGame.confirmOriginalWestObservationReadback))
    throw Error('No actual selected original first Creek observation carrier');
  if(firstOwnD2&&(!selectedGame.originalCreekD2PhoneInput||!selectedGame.confirmOriginalCreekD2Readback||ownsD2Choice?.()!==true)){
    transport.stopThisTransport();
    throw Error('No actual separately selected original D2 own carrier');
  }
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
  const sameWestLocation=(a:OriginalWestRoundTripLocation|null,b:{region:string;visit:number})=>
    a!==null&&a.region===b.region&&a.visit===b.visit;
  const selectedWestOwner=(p:Link)=>firstOwnWest&&p.actor===ownerId&&p.location!==null;
  const westExit=(p:Link)=>selectedWestOwner(p)&&p.location?.visit!==0;
  const selectedObservationOwner=(p:Link)=>firstOwnObservations&&selectedWestOwner(p)&&
    p.location?.region==='creek-bay'&&p.location.visit===1;
  const selectedD2Owner=(p:Link)=>firstOwnD2&&selectedObservationOwner(p)&&p.actor===ownerId;
  function sendWest(p:Link,peer:OwnedDirectPlayPeer,frame:OriginalWestRoundTripFrame):boolean{
    if(!selectedWestOwner(p)||p.heldWestRef!==null||p.heldObservation!==null||p.heldD2!==null||!p.h||!local(p,peer))return false;
    try{
      const raw=JSON.stringify(frame),parsed=readOriginalWestRoundTripFrame(raw);
      if(!parsed||!sameWestLocation(p.location,parsed.current)||parsed.seq<=p.westSeq||
         (parsed.observationEdition!==undefined&&!selectedObservationOwner(p))||
         (parsed.d2Own!==undefined&&!selectedD2Owner(p))||(selectedD2Owner(p)&&parsed.d2Own===undefined)||
         (p.epoch!==null&&p.epoch!==parsed.viewEpoch)||
         !selectedGame.confirmOriginalPublishedCharacterWriter(p.h,p.c)||!local(p,peer))return false;
      if(p.epoch===null){
        // C1 and the returned Dawn visit have no old D0 scene. Start only
        // the new actual physical binding's view before its own scene.
        if(!peer.sendText(JSON.stringify({type:ORIGINAL_FIRST_CHAPTER_SEAT_STATE,viewEpoch:parsed.viewEpoch,state:'bound'})))
          return false;
        p.epoch=parsed.viewEpoch;
      }
      if(!local(p,peer)||!peer.sendText(raw))return false;
      p.westSeq=parsed.seq;
      p.observationView=parsed.observationEdition===ORIGINAL_CREEK_FIRST_OBSERVATIONS;
      const d2=parsed.d2Own;
      p.d2View=!!d2&&d2.edition===ORIGINAL_CREEK_OWN_D2_POST&&originalCreekD2KnownView(d2.view)&&
        parsed.ownChapter?.region==='creek-bay'&&originalCreekD2MatchesChapter(d2.view,parsed.ownChapter)?
        Object.freeze({view:d2.view,chapter:parsed.ownChapter}):null;
      if(westExit(p)&&!p.ownerExitSpent&&p.ownerExitOffered===null&&p.h&&
          local(p,peer)&&selectedGame.confirmOriginalPublishedCharacterWriter(p.h,p.c)&&local(p,peer)&&
          p.epoch===parsed.viewEpoch&&peer.sendText(JSON.stringify({
            type:ORIGINAL_FORMAL_OWN_EXIT_OFFER,viewEpoch:parsed.viewEpoch,
          })))p.ownerExitOffered=parsed.viewEpoch;
      return true;
    }catch{return false;}
  }
  function currentWest(p:Link,peer:OwnedDirectPlayPeer,required:boolean){
    if(!selectedWestOwner(p))return !required;
    const frame=p.h?selectedGame.originalWestRoundTripPhoneFrames?.(p.h,p.c):null;
    // Before the genuine old D0 bookmark this is only an optional display.
    // Once sent, an unavailable current frame may not leave stale controls.
    return frame?sendWest(p,peer,frame):!required&&p.westSeq===0;
  }
  type ObservationInput=Extract<OriginalWestRoundTripInput,{op:'observe'|'observe-readback'}>;
  function receiveWestObservation(p:Link,peer:OwnedDirectPlayPeer,input:ObservationInput){
    const h=p.h,held=p.heldObservation;
    if(!selectedObservationOwner(p)||!h||p.heldWestRef!==null||p.heldD2!==null||p.epoch!==input.viewEpoch||
        p.westSeq===0||!local(p,peer))return;
    if(held!==null){
      if(input.op!=='observe-readback'||input.priorRef!==held.priorRef||input.mark!==held.mark||
          !selectedGame.confirmOriginalWestObservationReadback?.(h,p.c,held.priorRef,held.mark))return;
    }else if(input.op==='observe-readback'){
      // The actual same current native adapter may retain its last exact
      // known response. Read that prior receipt; never run an observation.
      if(!selectedGame.confirmOriginalWestObservationReadback?.(h,p.c,input.priorRef,input.mark))return;
    }else if(!p.observationView)return;
    const originalRef=input.op==='observe-readback'?input.priorRef:input.ref;
    const retain=()=>{
      if(local(p,peer)&&p.h===h&&p.epoch===input.viewEpoch){
        p.heldObservation=held??Object.freeze({priorRef:originalRef,mark:input.mark});
      }else invalidate(p,peer);
    };
    let output:ReturnType<NonNullable<ReadyGame['originalWestRoundTripPhoneInput']>>;
    try{output=selectedGame.originalWestRoundTripPhoneInput!(h,p.c,JSON.stringify(input));}
    catch{retain();return;}
    if(!output){
      // No guessed result. Preserve an uncertain actual old link only; a
      // stale rejected input on a still-current writer has no receipt.
      if(held!==null||!selectedGame.confirmOriginalPublishedCharacterWriter(h,p.c))retain();
      return;
    }
    if(output.kind!=='observation'){retain();return;}
    let raw:string,r:ReturnType<typeof readOriginalWestObservationResult>;
    try{raw=JSON.stringify(output.result);r=readOriginalWestObservationResult(raw);}
    catch{retain();return;}
    if(!r||r.viewEpoch!==input.viewEpoch||r.seq!==input.seq||r.ref!==input.ref||r.mark!==input.mark){
      retain();return;
    }
    if(r.status==='held'){
      // The truthful pending result itself is not a writer grant. Keep the
      // first exact ref/mark even when a later read-back remains unknown.
      retain();
      if(local(p,peer)&&p.h===h&&p.epoch===r.viewEpoch){
        try{peer.sendText(raw);}catch{/* Real loss preserves the native hold. */}
      }
      return;
    }
    // A known native observation result is not a crossing or a new C. Only
    // the same proven current writer may publish it and its next own scene.
    if(!local(p,peer)||p.h!==h||p.epoch!==r.viewEpoch||
        !selectedGame.confirmOriginalPublishedCharacterWriter(h,p.c)||!local(p,peer)){
      retain();return;
    }
    p.heldObservation=null;
    // A false native send may only mean this real socket is backpressured.
    // Keep the exact original same-C receipt available for a deliberate
    // readback instead of converting a lost terminal/scene into a close.
    let sent=false;
    try{sent=peer.sendText(raw)&&currentWest(p,peer,true);}catch{/* No replay or forced close on mere uncertainty. */}
    if(!sent)retain();
  }
  function currentD2Tail(p:Link,peer:OwnedDirectPlayPeer,attempt:D2Attempt,status:Exclude<OriginalCreekD2Outcome,'held'>){
    const frame=p.h?selectedGame.originalWestRoundTripPhoneFrames?.(p.h,p.c):null;
    const view=frame?.d2Own?.view;
    // A valid old WEST frame alone cannot discard the exact known D2 ref.
    // The new actual paired chapter and operation-specific state transition
    // must both agree with the retained original preimage and native result.
    return !!frame&&frame.ack===null&&frame.current.region==='creek-bay'&&frame.current.visit===1&&p.d2Attempt===attempt&&
      frame.d2Own?.edition===ORIGINAL_CREEK_OWN_D2_POST&&!!view&&view.frame===frame.current.frame&&view.tick===frame.current.tick&&
      frame.ownChapter?.region==='creek-bay'&&originalCreekD2MatchesChapter(view,frame.ownChapter)&&
      originalCreekD2MatchesResult(attempt.before,view,attempt.action,status,attempt.beforeChapter,frame.ownChapter)&&
      selectedD2Owner(p)&&sendWest(p,peer,frame);
  }
  function receiveD2(p:Link,peer:OwnedDirectPlayPeer,input:OriginalCreekD2Input){
    const h=p.h,held=p.heldD2,readback=selectedGame.confirmOriginalCreekD2Readback;
    if(!selectedD2Owner(p)||!h||!readback||p.heldWestRef!==null||p.heldObservation!==null||
       p.epoch!==input.viewEpoch||p.westSeq===0||!local(p,peer))return;
    if(held!==null){
      if(input.op==='act'||input.priorRef!==held.priorRef||input.action!==held.action||
         input.op==='settle'&&held.canSettle!==true||
         !readback(h,p.c,held.priorRef,held.action,input.op==='settle'))return;
    }else if(input.op!=='act'){
      // Only pure known old same-C receipt recovery can start without a
      // retained transport hold; a deliberate settle requires the actual
      // matching held result and its separately proved journal-only flag.
      if(input.op==='settle'||!readback(h,p.c,input.priorRef,input.action))return;
    }else if(!p.d2View)return;
    const originalRef=input.op==='act'?input.ref:input.priorRef;
    let attempt=p.d2Attempt;
    if(input.op==='act'){
      const before=p.d2View;
      if(!before||!originalCreekD2KnownView(before.view)||!originalCreekD2MatchesChapter(before.view,before.chapter))return;
      attempt=Object.freeze({priorRef:originalRef,action:input.action,before:before.view,beforeChapter:before.chapter});p.d2Attempt=attempt;
    }
    if(!attempt||attempt.priorRef!==originalRef||attempt.action!==input.action)return;
    const retainedAttempt=attempt;
    const retain=(canSettle=false)=>{
      if(local(p,peer)&&p.h===h&&p.epoch===input.viewEpoch&&p.d2Attempt===retainedAttempt){
        p.heldD2=Object.freeze({priorRef:originalRef,action:input.action,...(canSettle?{canSettle:true as const}:{})});
      }else invalidate(p,peer);
    };
    let result:ReturnType<NonNullable<ReadyGame['originalCreekD2PhoneInput']>>;
    try{result=selectedGame.originalCreekD2PhoneInput!(h,p.c,JSON.stringify(input));}
    catch{retain();return;}
    if(!result){
      if(held!==null||!selectedGame.confirmOriginalPublishedCharacterWriter(h,p.c))retain();
      return;
    }
    let raw:string,r:ReturnType<typeof readOriginalCreekD2Result>;
    try{raw=JSON.stringify(result);r=readOriginalCreekD2Result(raw);}
    catch{retain();return;}
    if(!r||r.viewEpoch!==input.viewEpoch||r.seq!==input.seq||r.ref!==input.ref||
       r.originalRef!==originalRef||r.action!==input.action){retain();return;}
    if(r.status==='held'){
      retain(r.canSettle===true);
      if(local(p,peer)&&p.h===h&&p.epoch===r.viewEpoch){
        try{peer.sendText(raw);}catch{/* Only the old exact retained ref remains. */}
      }
      return;
    }
    if(!local(p,peer)||p.h!==h||p.epoch!==r.viewEpoch||
       !selectedGame.confirmOriginalPublishedCharacterWriter(h,p.c)||!local(p,peer)){retain();return;}
    p.heldD2=null;
    let sent=false;
    try{sent=peer.sendText(raw)&&currentD2Tail(p,peer,retainedAttempt,r.status);}catch{/* Do not replay, lose the exact ref or force-close for a missing scene. */}
    if(!sent)retain();
  }
  function receiveWest(p:Link,peer:OwnedDirectPlayPeer,input:OriginalWestRoundTripInput){
    if(p.heldD2!==null)return;
    // The finite new grammar alone is not selection. Never let an unselected
    // or wrong-region observation fall through to legacy MOVE/cross/exit.
    if(input.op==='observe'||input.op==='observe-readback'){
      receiveWestObservation(p,peer,input);return;
    }
    if(p.heldObservation!==null)return;
    const h=p.h,place=p.location,held=p.heldWestRef;
    if(!selectedWestOwner(p)||!h||!place||p.epoch!==input.viewEpoch||p.westSeq===0||!local(p,peer))return;
    if(held!==null){
      if(input.op!=='reconcile'||input.priorRef!==held||
          !selectedGame.confirmOriginalWestRoundTripReadback?.(h,p.c,held))return;
    }else if(input.op==='reconcile'){
      // A known negative original response may have been lost on this
      // exact still-current C. This native predicate is either the real
      // original hold or its positively established no-cross receipt.
      if(!selectedGame.confirmOriginalWestRoundTripReadback?.(h,p.c,input.priorRef))return;
    }else if((input.op==='move'&&place.visit===0)||(input.op==='cross'&&place.visit===2))return;
    const originalRef=input.op==='reconcile'?input.priorRef:input.ref;
    const retainKnownWest=()=>{
      if(!local(p,peer)||p.h!==h||p.epoch!==input.viewEpoch){
        invalidate(p,peer);return false;
      }
      if(!selectedGame.confirmOriginalWestRoundTripReadback?.(h,p.c,originalRef))return false;
      p.heldWestRef=held??originalRef;
      return true;
    };
    let output:ReturnType<NonNullable<ReadyGame['originalWestRoundTripPhoneInput']>>;
    try{output=selectedGame.originalWestRoundTripPhoneInput!(h,p.c,JSON.stringify(input));}
    catch{
      // No new result is invented. The exact old transport must close or
      // remain in a genuine native hold; a failed call never reissues a move.
      if(held===null){
        if(input.op==='cross'&&local(p,peer))p.heldWestRef=input.ref;
        else if(input.op==='reconcile'&&retainKnownWest()){/* exact old request only */}
        else invalidate(p,peer);
      }
      return;
    }
    if(!output){
      if(input.op==='reconcile'&&retainKnownWest())return;
      if(held===null&&!selectedGame.confirmOriginalPublishedCharacterWriter(h,p.c)){
        // A missing crossing result while the same authenticated old C is
        // still present must not force its physical loss. No new result or
        // read-back authority is invented.
        if(input.op==='cross'&&local(p,peer))p.heldWestRef=input.ref;
        else invalidate(p,peer);
      }
      return;
    }
    if(output.kind==='frames'){
      const frame=output.frames[0];
      if(held!==null)return;
      if(input.op==='cross'){
        const ack=frame?.ack;
        // Only an exact negative fresh-cross reply may be a scene rather than
        // an original terminal. A malformed reply retains the old link.
        if(!ack||ack.ref!==input.ref||ack.seq!==input.seq||frame.viewEpoch!==input.viewEpoch||
            !sameWestLocation(place,frame.current)||
            (ack.outcome!=='denied'&&ack.outcome!=='not-ready'&&ack.outcome!=='unavailable')){
          if(local(p,peer))p.heldWestRef=input.ref;
          else invalidate(p,peer);
          return;
        }
        if(place.visit===0){
          // The selected Dawn v0 display still uses the old actual frame.
          // Put the corresponding pure current snapshot ahead of its negative
          // West reply; do not replay a phase or infer a new location.
          const old=selectedGame.originalDawnPhoneFrames?.(h,p.c),dawn=old?.[2];
          if(!old||!dawn?.current||dawn.ack!==null||
              dawn.current.stage!=='original-bookmark-recorded'||dawn.current.tick!==frame.current.tick||
              dawn.current.x!==frame.current.x||dawn.current.y!==frame.current.y||!send(p,peer,old)){
            // The rejected original crossing is already known. A stale or
            // unsent scene does not change the original result or close a
            // still-current old C solely to retry its readback.
            if(!retainKnownWest())invalidate(p,peer);
            return;
          }
        }
      }
      if(frame.ack?.ref!==input.ref||frame.ack.seq!==input.seq||!sendWest(p,peer,frame)){
        if(input.op!=='cross'||!retainKnownWest())invalidate(p,peer);
      }
      return;
    }
    const raw=JSON.stringify(output.result),r=readOriginalWestRoundTripResult(raw);
    if(!r||r.status!==output.kind||r.viewEpoch!==input.viewEpoch||r.seq!==input.seq||
        r.ref!==input.ref||!sameWestLocation(place,r.from)){
      // A malformed internal terminal result cannot supply a new visit.
      // A crossing may have started; retain the real old C for only exact
      // native read-back rather than forcing its closure on an unknown result.
      if(held===null){
        if(input.op==='cross'&&local(p,peer))p.heldWestRef=input.ref;
        else if(input.op==='reconcile'&&retainKnownWest()){/* exact old request only */}
        else invalidate(p,peer);
      }
      return;
    }
    if(output.kind==='held'){
      // Keep the original crossing ref even if a later read-back is held.
      p.heldWestRef=held??originalRef;
      // A validated held reply itself grants nothing. The actual old C can
      // learn the uncertainty even when the native raw pin cannot currently
      // prove a read-back. Only the later explicit reconcile uses that pin.
      if(local(p,peer)&&p.h===h&&p.epoch===r.viewEpoch){
        try{peer.sendText(raw);}catch{/* A transport loss leaves the native hold. */}
      }else invalidate(p,peer);
      return;
    }
    if(output.kind==='crossed'){
      // The real old H was deliberately detached by the native crossing.
      // Do not check it as a current writer or promote it to the destination.
      if(local(p,peer)&&p.h===h&&p.epoch===r.viewEpoch){
        try{peer.sendText(raw);}catch{/* The next true C must read actual current visit. */}
      }
      invalidate(p,peer); // Clears the old view and closes this exact physical C.
      return;
    }
    // Only a known old rollback/no-dispatch with its original current
    // writer may leave this physical binding current.
    p.heldWestRef=null;
    if(!local(p,peer)||!selectedGame.confirmOriginalPublishedCharacterWriter(h,p.c)||!local(p,peer)){
      invalidate(p,peer);return;
    }
    let sent=false;
    try{
      sent=peer.sendText(raw);
      if(sent&&place.visit===0){
        const old=selectedGame.originalDawnPhoneFrames?.(h,p.c);
        sent=!!old&&send(p,peer,old);
      }
      if(sent)sent=currentWest(p,peer,true);
    }catch{/* The actual last result, not network behavior, decides the receipt. */}
    if(!sent&&!retainKnownWest())invalidate(p,peer);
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
         !selectedGame.readOriginalFormalInstallation?.()||byActor.has(proof.owner.actorId)||
          (firstOwnWest&&proof.owner.actorId!==ownerId))return 'rejected-before-attach';
      // A new generation/S still cannot race the old real connection of the
      // same independently mapped original actor.
      const p:Link={session:opening.session,actor:proof.owner.actorId,c:opening.connection,
        peer:null,h:null,attachTried:false,epoch:null,invalidated:false,sceneSeq:0,
        ownerExitOffered:null,ownerExitSpent:false,location:null,westSeq:0,heldWestRef:null,
        observationView:false,heldObservation:null,d2View:null,d2Attempt:null,heldD2:null};
      byConnection.set(p.c,p);byActor.set(p.actor,p);
      return bridge.acceptVerifiedOpeningBefore101(opening.request)===p.c?'accepted':'unknown';
    },
    onNativePeer(peer){
      const p=byConnection.get(peer.physical);
      if(!p||p.peer!==null||p.session!==peer.session||!transport.ownsCurrentPeer(peer))return false;
      p.peer=peer;p.attachTried=true;
      const attached=selectedGame.attach(peer.physical);
      if(attached.status!=='bound'){
        // These four original returns are strictly before native materialization.
        // Anything else can mean an admitted-but-unbound committed native seat.
        if(attached.status==='denied'&&['rooms-closing','connection-busy','no-verified-connection','changed-connection'].includes(attached.reason))
          p.attachTried=false;
        return false;
      }
      if(!local(p,peer))return false;
      if(attached.region==='dawn-town'&&attached.visit===0){
        p.location=Object.freeze({region:attached.region,visit:attached.visit});p.h=attached.handle;
        const frame=selectedGame.originalDawnPhoneFrames?.(p.h,p.c);
        return !!frame&&send(p,peer,frame)&&currentWest(p,peer,false);
      }
      if(!firstOwnWest||p.actor!==ownerId)return false;
      if(attached.region==='creek-bay'&&attached.visit===1)
        p.location=Object.freeze({region:attached.region,visit:attached.visit});
      else if(attached.region==='dawn-town'&&attached.visit===2)
        p.location=Object.freeze({region:attached.region,visit:attached.visit});
      else return false;
      p.h=attached.handle;
      return currentWest(p,peer,true);
    },
    onNativeText(peer,text){
      const p=byConnection.get(peer.physical);
      if(!p||!p.h||!local(p,peer))return;
      if(selectedWestOwner(p)){
        const d2=readOriginalCreekD2Input(text);
        if(d2){if(selectedD2Owner(p))receiveD2(p,peer,d2);return;}
        if(p.heldD2!==null)return; // Never fall through to an old move, crossing or exit.
        const input=readOriginalWestRoundTripInput(text);
        if(input){receiveWest(p,peer,input);return;}
        if(p.heldWestRef!==null||p.heldObservation!==null)return; // Only the exact matching native read-back while held.
      }
      // An explicit separately selected own-leave control, not account
      // logout, forced maintenance, new route, or default client behavior.
      if(ownerSafeExit&&text==='{"type":"original-formal-current-own-save-exit@1"}'){
        requestOwnExit(p,peer,p.h,null);return;
      }
      const ownExitEpoch=ownerSafeExit||westExit(p)?readOriginalFormalOwnExitRequest(text):null;
      if(ownExitEpoch!==null){
        if(p.actor!==ownerId||p.epoch!==ownExitEpoch||p.ownerExitOffered!==ownExitEpoch||p.ownerExitSpent)return;
        p.ownerExitSpent=true;
        requestOwnExit(p,peer,p.h,ownExitEpoch);return;
      }
      if(p.location?.visit!==0)return;
      // Once the selected native bookmark/West scene is visible, D0 retains
      // its old directional MOVE but can no longer replay a page interaction.
      if(selectedWestOwner(p)&&p.westSeq>0&&readOriginalDawnInput(text)?.op!=='move')return;
      const frames=selectedGame.originalDawnPhoneInput?.(p.h,p.c,text);
      if(frames){if(!send(p,peer,frames)||!currentWest(p,peer,false))invalidate(p,peer);return;}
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
      if(p.heldWestRef!==null||p.heldObservation!==null||p.heldD2!==null){
        // Pending original transfer or observation is not absence or a reason
        // to force a close. Freeze advance/sweep; only the same actual
        // authenticated C may request its exact read-back. A real lost link closes.
        if(!p.h||!local(p,peer))invalidate(p,peer);
        return false;
      }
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
            (!firstOwnWest||claim.owner.actorId===ownerId)&&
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

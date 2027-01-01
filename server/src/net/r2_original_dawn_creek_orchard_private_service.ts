/** One explicit, selected Creek chapter @5 HTTPS/noServer service. The native actor
 * owns the only WSS parser, the durable writer and each visit's real C/H.
 * This service does not acquire credentials, install a file or listen. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import type { LocalAccountAuthenticator,LocalAccountObservation,LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import type { DawnTwoWaterlinesFile } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { OwnedDirectPlayDrain,OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';
import {
  ownsDawnCreekOrchardNativeApplication,type DawnCreekOrchardNativeApplication,
} from './r2_original_dawn_creek_orchard_native_application.ts';
import {
  issueCreekOrchardDawnOriginAttempt,retireCreekOrchardDawnOriginAttempt,retireCreekOrchardDawnOriginPhoneBinding,selectCreekOrchardDawnOriginPhoneBinding,
  type DawnTwoWaterlinesPhoneBinding,
} from './r2_original_dawn_two_waterlines_private_service.ts';
import {
  DAWN_OWN_CREEK_ORCHARD_FORMAT,DAWN_OWN_CREEK_ORCHARD_OUTPUT,dawnOwnCreekOrchardReceiptMatches,
  equalDawnOwnCreekOrchardAttempt,isDawnOwnCreekOrchardCrossingCommand,isDawnOwnCreekOrchardChapterCommand,
  isDawnOwnCreekOrchardVisit,readDawnOwnCreekOrchardInput,readDawnOwnCreekOrchardChapterReceipt,
  readDawnOwnCreekOrchardOutput,readDawnOwnCreekOrchardCrossingReceipt,
  type DawnOwnCreekOrchardAttempt,type DawnOwnCreekOrchardOffer,type DawnOwnCreekOrchardCrossingReceipt,
  type DawnOwnCreekOrchardOp,type DawnOwnCreekOrchardCrossingOp,type DawnOwnCreekOrchardChapterReceipt,
} from '../../../shared/types/r2_original_dawn_creek_orchard_private_play.ts';
import {
  dawnOwnWaterActor,dawnOwnWaterScope,
  isDawnOwnBookmarkCommand,isDawnOwnPostalCommand,
  type DawnOwnBookmarkReceipt,type DawnOwnPostalReceipt,type DawnOwnSelectedCommand,
  type DawnOwnSelectedOffer,type DawnOwnWaterOfficeWait,
} from '../../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

type Phase='idle'|'active';
const bindingBrand:unique symbol=Symbol('actual selected Creek chapter @5 direct native C/H origin binding');
const turnBrand:unique symbol=Symbol('actual offered Creek chapter @5 origin request');
export type DawnCreekOrchardOriginBinding=Readonly<{[bindingBrand]:true}>;
export type DawnCreekOrchardOriginAttempt=Readonly<{[turnBrand]:true}>;
type OriginView=Readonly<{
  file:DawnTwoWaterlinesFile;raw:SqlConnection;physical:TLSSocket;epoch:string;ownerId:string;installation:string;
}>;
type OriginFact=Readonly<{command:DawnOwnSelectedCommand;attemptEpoch:string;seq:number;frame:number}>;
const origins=new WeakMap<DawnCreekOrchardOriginBinding,Readonly<{
  view:OriginView;current(phase:Phase):boolean;observedClosed():boolean
}>>();
const originTurns=new WeakMap<DawnCreekOrchardOriginAttempt,Readonly<{
  binding:DawnCreekOrchardOriginBinding;fact:OriginFact;current(phase:Phase):boolean
}>>();
export function readCreekOrchardDawnOriginBinding(b:DawnCreekOrchardOriginBinding,p:Phase):OriginView|null{
  const v=origins.get(b);return v?.current(p)?v.view:null;
}
/** Same actual previously selected origin only; never a way to mint a
 * current binding, open a writer, or infer closure from missing rows. */
export function observedCreekOrchardDawnOriginBindingClose(b:DawnCreekOrchardOriginBinding,file:DawnTwoWaterlinesFile):boolean{
  const v=origins.get(b);return v?.view.file===file&&v.observedClosed()===true;
}
export function readCreekOrchardDawnOriginAttempt(b:DawnCreekOrchardOriginBinding,t:DawnCreekOrchardOriginAttempt,p:Phase):OriginFact|null{
  const v=originTurns.get(t);return v?.binding===b&&v.current(p)?v.fact:null;
}

type Actor=DawnCreekOrchardNativeApplication['actor'];
type H=NonNullable<ReturnType<Actor['bindPeer']>>['handle'];
type Identity=NonNullable<ReturnType<DawnCreekOrchardNativeApplication['identity']>>;
type Link={
  socket:TLSSocket;session:LocalAuthSession;login:LocalAccountObservation;peer:OwnedDirectPlayPeer|null;
  identity:Identity;h:H|null;epoch:string|null;seq:number;hello:boolean;invalid:boolean;physicallyClosed:boolean;
  origin:DawnCreekOrchardOriginBinding|null;old:DawnTwoWaterlinesPhoneBinding|null;oldH:object|null;
  pending:DawnOwnCreekOrchardAttempt|null;handoff:DawnOwnCreekOrchardCrossingReceipt|null;originReadOnly:boolean;
  offers:Map<string,DawnOwnCreekOrchardOp>;move:boolean;wait:DawnOwnWaterOfficeWait;
};
type Outcome='committed'|'historical'|'not-run'|'unconfirmed';
type Proof=Readonly<{postalReceipt:DawnOwnPostalReceipt|null;bookmarkReceipt:DawnOwnBookmarkReceipt|null;
  crossingReceipt:DawnOwnCreekOrchardCrossingReceipt|null;chapterReceipt:DawnOwnCreekOrchardChapterReceipt|null}>;
const noProof:Proof=Object.freeze({postalReceipt:null,bookmarkReceipt:null,crossingReceipt:null,chapterReceipt:null});
export type OriginalDawnCreekOrchardPhoneChoice=Readonly<{
  format:typeof DAWN_OWN_CREEK_ORCHARD_FORMAT;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
}>;
const pathOk=(v:unknown):v is string=>typeof v==='string'&&
  /^\/r2\/dawn-creek-orchard\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(v)?.[0]===v;
const header=(r:IncomingMessage,k:string)=>{const x=r.headersDistinct[k];return x?.length===1?x[0]??null:null;};
const sameIdentity=(x:Identity|null,y:Identity)=>x!==null&&x.scope===y.scope&&x.actorId===y.actorId&&
  x.installation===y.installation&&x.visit===y.visit&&x.region===y.region;
const sameLogin=(a:LocalAccountObservation|null,b:LocalAccountObservation)=>
  a!==null&&a.session==='authenticated'&&b.session==='authenticated'&&a.loginGeneration===b.loginGeneration&&
  a.entitlementRevision===b.entitlementRevision&&a.principal.issuer===b.principal.issuer&&
  a.principal.audience===b.principal.audience&&a.principal.subject===b.principal.subject;

export function chooseOriginalDawnCreekOrchardPhoneService(choice:OriginalDawnCreekOrchardPhoneChoice,
    app:DawnCreekOrchardNativeApplication,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const {format,pagePath,browserModule,browserModuleSha256}=choice;
  if(format!==DAWN_OWN_CREEK_ORCHARD_FORMAT||!pathOk(pagePath)||!ownsDawnCreekOrchardNativeApplication(app,accounts,controller)||
     !isLocalAccountControllerOf(controller,accounts)||!(browserModule instanceof Uint8Array)||
     browserModule.length<1||browserModule.length>256*1024||!dawnOwnWaterScope(browserModuleSha256))
    throw Error('Actual private Creek chapter @5 application and fixed bundle required');
  const script=Buffer.from(browserModule),origin=new URL(accounts.origin),socketPath=pagePath+'/socket',modulePath=pagePath+'/module';
  if(createHash('sha256').update(script).digest('hex')!==browserModuleSha256||
     origin.protocol!=='https:'||origin.origin!==accounts.origin||app.actor.transport.path!==socketPath)
    throw Error('Actual selected Creek chapter @5 transport and matching browser module required');
  const actor=app.actor,transport=actor.transport,first=app.identity();
  if(!first||!dawnOwnWaterScope(first.scope)||!dawnOwnWaterActor(first.actorId)||!isDawnOwnCreekOrchardVisit(first.visit))
    throw Error('Selected @5 native file identity not current');
  const selectedScope=first.scope,selectedActor=first.actorId,installation=first.installation;
  let link:Link|null=null,stopped=false,finishing=false,terminal:'pending'|'confirmed'|'unknown'='pending';
  const used=new Set<string>(),knownNotRun=new Map<string,DawnOwnCreekOrchardAttempt>();
  const identity=()=>{
    const i=app.identity();
    return i&&i.scope===selectedScope&&i.actorId===selectedActor&&i.installation===installation&&isDawnOwnCreekOrchardVisit(i.visit)?i:null;
  };
  const hasUnresolvedCross=(l:Link|null)=>l!==null&&l.pending!==null&&
    isDawnOwnCreekOrchardCrossingCommand(l.pending.command)&&l.handoff===null;
  const hasUnresolvedChapter=(l:Link|null)=>l!==null&&l.pending!==null&&
    isDawnOwnCreekOrchardChapterCommand(l.pending.command);
  const entryReady=()=>!stopped&&!hasUnresolvedCross(link)&&!hasUnresolvedChapter(link)&&!link?.originReadOnly&&actor.entryReady()&&
    ownsDawnCreekOrchardNativeApplication(app,accounts,controller)&&identity()!==null;
  const peerCurrent=(l:Link,p:OwnedDirectPlayPeer)=>!stopped&&!l.invalid&&!l.physicallyClosed&&
    link===l&&l.peer===p&&p.physical===l.socket&&p.session===l.session&&transport.ownsCurrentPeer(p)&&
    sameLogin(app.observeSameSession(l.session),l.login)&&transport.ownsCurrentPeer(p);
  const bound=(l:Link,p:OwnedDirectPlayPeer,mode:'read'|'write'='read')=>l.h!==null&&l.epoch!==null&&
    peerCurrent(l,p)&&(mode==='read'||!l.originReadOnly&&sameIdentity(identity(),l.identity))&&actor.current(l.h,mode)&&peerCurrent(l,p);
  const keepOrigin=(l:Link,p:OwnedDirectPlayPeer,phase:Phase)=>l.h!==null&&l.identity.visit===0&&
    l.origin!==null&&peerCurrent(l,p)&&actor.ownsOriginTransport(l.h,p,phase);
  const originDepartureAllowed=(l:Link,p:OwnedDirectPlayPeer)=>l.identity.visit===0&&l.old!==null&&l.oldH!==null&&
    peerCurrent(l,p)&&app.allowsWestDeparture(l.old,l.oldH,p)&&peerCurrent(l,p);
  const envelope=(l:Link)=>({type:DAWN_OWN_CREEK_ORCHARD_OUTPUT,scope:l.identity.scope,actor:l.identity.actorId,
    epoch:l.epoch,visit:l.identity.visit,seq:l.seq});
  function show(l:Link,p:OwnedDirectPlayPeer,m:unknown,kind:'current'|'handoff'='current'){
    if(kind==='handoff'?!peerCurrent(l,p):!bound(l,p))return false;
    const raw=JSON.stringify(m);
    return readDawnOwnCreekOrchardOutput(raw)!==null&&peerCurrent(l,p)&&p.sendText(raw);
  }
  function clearOffers(l:Link){l.offers.clear();l.move=false;l.wait='unavailable';}
  const actorAttempt=(a:{action:DawnOwnCreekOrchardCrossingOp;ref:string;attemptEpoch:string}):DawnOwnCreekOrchardAttempt=>
    Object.freeze({command:{op:a.action,ref:a.ref},attemptEpoch:a.attemptEpoch});
  function projection(l:Link,p:OwnedDirectPlayPeer,ignorePending=false){
    const h=l.h;
    if(!h||!bound(l,p))return null;
    const live=actor.view(h),confirmed=live&&live.visit===l.identity.visit&&live.region===l.identity.region&&
      sameIdentity(identity(),l.identity)&&bound(l,p)?live:null;
    const isOrigin=l.identity.visit===0;
    const prior=l.oldH!==null&&isOrigin?app.origin.view(l.oldH):null;
    const openingSource=prior&&'returnBookmark' in prior?prior:null;
    const genuineOrigin=isOrigin&&openingSource!==null&&l.old!==null&&l.oldH!==null&&app.origin.confirms(l.oldH,l.old)&&bound(l,p);
    if(isOrigin?!genuineOrigin:l.oldH!==null)return null;
    // A retained original local turn can withhold the selected trio live view
    // while the exact original File/room/body/physical C still permits its
    // old journal's read-only proof. Never borrow a crossing or writer from
    // that narrower proof. Once narrowed, this C cannot issue new actions.
    const originOnly=confirmed===null&&genuineOrigin&&openingSource!==null&&!hasUnresolvedCross(l)&&
      (l.originReadOnly||openingSource.held!==null||l.pending!==null&&
        !isDawnOwnCreekOrchardCrossingCommand(l.pending.command)&&!isDawnOwnCreekOrchardChapterCommand(l.pending.command));
    if(!confirmed&&!originOnly)return null;
    if(originOnly)l.originReadOnly=true;
    const v=confirmed??{visit:0 as const,region:'dawn' as const,frame:openingSource!.frame,
      x:openingSource!.x,y:openingSource!.y,move:false,operations:[] as const,held:null,crossings:[] as const};
    if(isOrigin&&(!openingSource||openingSource.frame!==v.frame||openingSource.x!==v.x||openingSource.y!==v.y))return null;
    if(v.held&&openingSource?.held)return null;
    const reported=v.held?actorAttempt(v.held):openingSource?.held??null;
    if(l.pending&&reported&&!equalDawnOwnCreekOrchardAttempt(l.pending,reported))return null;
    const held=ignorePending?reported:l.pending??reported;
    const openingOffers:readonly DawnOwnSelectedOffer[]=Object.freeze(held||l.originReadOnly||!openingSource?[]:
      openingSource.operations.map(op=>Object.freeze({op,offer:randomUUID()})));
    const crossingOffers:readonly DawnOwnCreekOrchardOffer[]=Object.freeze(held||l.originReadOnly?[]:
      v.operations.filter(op=>op!=='depart-west'||originDepartureAllowed(l,p)).map(op=>Object.freeze({op,offer:randomUUID()})));
    const chapter=v.visit===0?null:app.chapterOf(v.visit,v.region);
    if(v.visit!==0&&!chapter)return null;
    const workOffers:readonly DawnOwnCreekOrchardOffer[]=Object.freeze(held||l.originReadOnly||v.visit!==1||v.region!=='creek'?[]:
      (actor.chapterOffers(h)??[]).map(op=>Object.freeze({op,offer:randomUUID()})));
    if(!bound(l,p))return null;
    const offers=Object.freeze([...openingOffers,...crossingOffers,...workOffers]);
    const move=held===null&&!l.originReadOnly&&v.move&&(!openingSource||openingSource.move);
    let opening=null;
    if(openingSource){
      const {operations,...visible}=openingSource;
      const ownHeld=held&&!isDawnOwnCreekOrchardCrossingCommand(held.command)&&!isDawnOwnCreekOrchardChapterCommand(held.command)?
        {command:held.command,attemptEpoch:held.attemptEpoch}:null;
      opening=Object.freeze({...visible,offers:openingOffers,move,held:ownHeld,
        officeWait:held||l.originReadOnly?'unavailable' as const:visible.officeWait});
    }
    return {view:Object.freeze({visit:v.visit,region:v.region,frame:v.frame,x:v.x,y:v.y,
      move,opening,held,offers,crossings:v.crossings,chapter} as const),offers:new Map(offers.map(o=>[o.offer,o.op]))};
  }
  function installOffers(l:Link,x:NonNullable<ReturnType<typeof projection>>){
    l.offers=x.offers;l.move=x.view.move;l.wait=x.view.opening?.officeWait??'unavailable';
  }
  function push(l:Link,p:OwnedDirectPlayPeer,welcome=false){
    clearOffers(l);
    const v=projection(l,p);
    if(!v)return show(l,p,{...envelope(l),kind:'wait'});
    if(!show(l,p,{...envelope(l),kind:welcome?'welcome':'view',view:v.view}))return false;
    installOffers(l,v);return true;
  }
  function hello(l:Link,p:OwnedDirectPlayPeer){
    if(l.hello||!entryReady()||!peerCurrent(l,p))return false;
    l.hello=true;
    const current=actor.bindPeer(p);
    if(!current||current.visit!==l.identity.visit||current.region!==l.identity.region||!sameIdentity(identity(),l.identity))return false;
    l.h=current.handle;l.epoch=current.epoch;
    if(current.visit===0){
      const b=Object.freeze({[bindingBrand]:true as const});
      const v:OriginView=Object.freeze({file:app.originFile,raw:app.raw,physical:l.socket,epoch:current.epoch,
        installation:l.identity.installation,ownerId:l.identity.actorId});
      l.origin=b;
      origins.set(b,Object.freeze({view:v,current:phase=>l.origin===b&&keepOrigin(l,p,phase),
        observedClosed:()=>link===l&&l.origin===b&&l.physicallyClosed&&l.socket.destroyed}));
      const old=selectCreekOrchardDawnOriginPhoneBinding(app.originFile,b);
      if(!old)return false;
      l.old=old;
      const attached=app.origin.attach(old);
      if(attached.status!=='bound')return false;
      l.oldH=attached.handle;
      if(!app.origin.confirms(l.oldH,old))return false;
    }
    return actor.confirmAdmitted(current.handle)&&push(l,p,true);
  }
  function originalProof(l:Link,c:DawnOwnSelectedCommand,epoch:string):Proof{
    if(!l.oldH)return noProof;
    return Object.freeze({postalReceipt:isDawnOwnPostalCommand(c)?app.origin.postalReceipt?.(l.oldH,c,epoch)??null:null,
      bookmarkReceipt:isDawnOwnBookmarkCommand(c)?app.origin.bookmarkReceipt?.(l.oldH,c,epoch)??null:null,
      crossingReceipt:null,chapterReceipt:null});
  }
  function reply(l:Link,p:OwnedDirectPlayPeer,a:DawnOwnCreekOrchardAttempt,outcome:Outcome,proof:Proof=noProof){
    if(!bound(l,p))return false;
    clearOffers(l);
    let x=projection(l,p,outcome!=='unconfirmed');
    if(outcome==='unconfirmed'&&(!x?.view.held||!equalDawnOwnCreekOrchardAttempt(x.view.held,a)))x=null;
    const receiptOnly=outcome==='historical'&&x===null&&(
      isDawnOwnCreekOrchardCrossingCommand(a.command)&&dawnOwnCreekOrchardReceiptMatches(proof.crossingReceipt,a)||
      isDawnOwnCreekOrchardChapterCommand(a.command)&&matchesChapter(proof.chapterReceipt,a));
    if(outcome!=='unconfirmed'&&(!x&&!receiptOnly||l.pending&&!equalDawnOwnCreekOrchardAttempt(l.pending,a))){
      outcome='unconfirmed';x=null;proof=noProof;
    }
    const raw={...envelope(l),kind:'result',...a,outcome,view:x?.view??null,...proof};
    if(!readDawnOwnCreekOrchardOutput(JSON.stringify(raw))){
      if(outcome==='unconfirmed')return false;
      outcome='unconfirmed';x=null;
      if(!show(l,p,{...envelope(l),kind:'result',...a,outcome,view:null,...noProof}))return false;
    }else if(!show(l,p,raw))return false;
    if(outcome!=='unconfirmed'){
      if(x&&l.pending&&equalDawnOwnCreekOrchardAttempt(l.pending,a))l.pending=null;
      if(x)installOffers(l,x);
    }
    return true;
  }
  function localTurn(l:Link,p:OwnedDirectPlayPeer,c:DawnOwnSelectedCommand,a:DawnOwnCreekOrchardAttempt){
    const {origin:b,old,oldH,h,epoch}=l;
    if(!b||!old||!oldH||!h||!epoch||!keepOrigin(l,p,'idle'))return reply(l,p,a,'unconfirmed');
    const f=app.origin.frameOf(oldH,old,'idle');
    if(f===null||!keepOrigin(l,p,'idle'))return reply(l,p,a,'unconfirmed');
    const t=Object.freeze({[turnBrand]:true as const}),fact=Object.freeze({command:c,attemptEpoch:epoch,seq:l.seq,frame:f});
    originTurns.set(t,Object.freeze({binding:b,fact,current:phase=>originTurns.has(t)&&l.origin===b&&l.old===old&&l.oldH===oldH&&
      l.h===h&&l.seq===fact.seq&&l.pending!==null&&equalDawnOwnCreekOrchardAttempt(l.pending,a)&&keepOrigin(l,p,phase)&&
      app.origin.frameOf(oldH,old,phase)===f}));
    let o:Outcome='unconfirmed',oldTurn:ReturnType<typeof issueCreekOrchardDawnOriginAttempt>=null;
    try{
      oldTurn=issueCreekOrchardDawnOriginAttempt(app.originFile,b,old,oldH,t);
      if(oldTurn)o=app.origin.act(oldH,oldTurn);
    }catch{/* Never infer failure from an exception after a real native turn. */}
    finally{if(oldTurn)retireCreekOrchardDawnOriginAttempt(t,oldTurn);originTurns.delete(t);}
    if(o==='not-run'){knownNotRun.set(c.ref,a);l.pending=null;}
    const proof=o==='committed'?originalProof(l,c,epoch):noProof;
    return reply(l,p,a,o,proof);
  }
  const matchesChapter=(receipt:DawnOwnCreekOrchardChapterReceipt|null,a:DawnOwnCreekOrchardAttempt)=>
    receipt!==null&&isDawnOwnCreekOrchardChapterCommand(a.command)&&receipt.action===a.command.op&&
    receipt.ref===a.command.ref&&receipt.attemptEpoch===a.attemptEpoch;
  function receive(l:Link,p:OwnedDirectPlayPeer,raw:string){
    const m=readDawnOwnCreekOrchardInput(raw);
    if(!m||!peerCurrent(l,p)||l.handoff)return false;
    if(m.kind==='hello')return hello(l,p);
    const h=l.h,epoch=l.epoch;
    if(h===null||epoch===null||m.epoch!==epoch||m.visit!==l.identity.visit||m.seq!==l.seq+1||!bound(l,p))return false;
    l.seq=m.seq;
    if(m.kind==='view')return push(l,p);
    if(m.kind==='move'){
      const permitted=l.move;clearOffers(l);
      if(!l.pending&&permitted&&bound(l,p,'write')){
        if(l.identity.visit===0&&l.oldH)app.origin.move(l.oldH,m.direction);
        else if(l.identity.visit!==0)actor.move(h,m.direction);
      }
      return push(l,p);
    }
    if(m.kind==='wait-office'||m.kind==='cancel-office-wait'){
      const shown=l.wait;clearOffers(l);
      if(!l.pending&&l.oldH&&bound(l,p,'write')){
        if(m.kind==='wait-office'&&shown==='available'&&app.origin.requestOfficeWait(l.oldH)==='unconfirmed')return false;
        if(m.kind==='cancel-office-wait'&&(shown==='priming'||shown==='waiting')&&
           !app.origin.cancelOfficeWait(l.oldH))return false;
      }
      return push(l,p);
    }
    if(m.kind!=='check'&&m.kind!=='act')return false;
    const c=m.command,a=Object.freeze({command:c,attemptEpoch:m.kind==='check'?m.attemptEpoch:epoch});
    if(m.kind==='check'){
      const before=projection(l,p),reported=before?.view.held??null;
      if(l.pending&&!equalDawnOwnCreekOrchardAttempt(l.pending,a)||reported&&!equalDawnOwnCreekOrchardAttempt(reported,a))
        return reply(l,p,a,'unconfirmed');
      let o:Outcome='unconfirmed',proof=noProof;
      if(isDawnOwnCreekOrchardCrossingCommand(c)){
        const found=actor.check(h,{action:c.op,ref:c.ref,attemptEpoch:a.attemptEpoch});
        if(found.status==='historical'){
          const crossingReceipt=readDawnOwnCreekOrchardCrossingReceipt(found.receipt);
          if(dawnOwnCreekOrchardReceiptMatches(crossingReceipt,a)){o='historical';proof=Object.freeze({...noProof,crossingReceipt});}
        }else if(found.status==='not-run')o='not-run';
      }else if(isDawnOwnCreekOrchardChapterCommand(c)){
        const chapterReceipt=readDawnOwnCreekOrchardChapterReceipt(
          actor.checkChapter(h,{action:c.op,ref:c.ref,attemptEpoch:a.attemptEpoch}));
        if(matchesChapter(chapterReceipt,a)){o='historical';proof=Object.freeze({...noProof,chapterReceipt});}
      }else if(l.oldH){
        const found=app.origin.check(l.oldH,c,a.attemptEpoch);
        if(found==='historical'){o=found;proof=originalProof(l,c,a.attemptEpoch);}
        else if(found==='not-run')o=found;
        if(o==='historical'&&(l.pending||reported)&&
           !app.origin.releaseVerifiedRetained(l.oldH,{command:c,attemptEpoch:a.attemptEpoch}))o='unconfirmed';
      }
      const refused=knownNotRun.get(c.ref);
      if(o==='unconfirmed'&&refused&&equalDawnOwnCreekOrchardAttempt(refused,a))o='not-run';
      return reply(l,p,a,o,o==='unconfirmed'?noProof:proof);
    }
    if(l.pending||used.has(c.ref)||knownNotRun.has(c.ref)||used.size>=4096||
       !bound(l,p,'write')||l.offers.get(m.offer)!==c.op)return reply(l,p,a,'unconfirmed');
    clearOffers(l);
    if(isDawnOwnCreekOrchardChapterCommand(c)){
      if(l.identity.visit!==1||l.identity.region!=='creek')return reply(l,p,a,'unconfirmed');
      used.add(c.ref);l.pending=a;
      try{
        const found=actor.actChapter(h,{action:c.op,ref:c.ref,attemptEpoch:a.attemptEpoch});
        if(found.status==='not-run'){
          knownNotRun.set(c.ref,a);l.pending=null;return reply(l,p,a,'not-run');
        }
        if(found.status==='committed'||found.status==='historical'){
          const chapterReceipt=readDawnOwnCreekOrchardChapterReceipt(found.receipt);
          if(matchesChapter(chapterReceipt,a))return reply(l,p,a,found.status,Object.freeze({...noProof,chapterReceipt}));
        }
      }catch{/* Never infer a rollback from a lost actual native outcome. */}
      actor.holdChapter(h);
      return reply(l,p,a,'unconfirmed');
    }
    if(!isDawnOwnCreekOrchardCrossingCommand(c)){
      const d=l.oldH&&app.origin.offered(l.oldH,c);
      if(d!=='offered'&&d!=='not-offered')return reply(l,p,a,'unconfirmed');
      used.add(c.ref);
      if(d==='not-offered'){
        knownNotRun.set(c.ref,a);return reply(l,p,a,'not-run');
      }
      l.pending=a;return localTurn(l,p,c,a);
    }
    if(c.op==='depart-west'&&!originDepartureAllowed(l,p)){
      if(!bound(l,p,'write'))return reply(l,p,a,'unconfirmed');
      used.add(c.ref);knownNotRun.set(c.ref,a);return reply(l,p,a,'not-run');
    }
    used.add(c.ref);l.pending=a;
    const found=actor.cross(h,{action:c.op,ref:c.ref,attemptEpoch:a.attemptEpoch});
    if(found.status==='not-run'){knownNotRun.set(c.ref,a);l.pending=null;return reply(l,p,a,'not-run');}
    if(found.status!=='committed')return reply(l,p,a,'unconfirmed');
    const receipt=readDawnOwnCreekOrchardCrossingReceipt(found.receipt);
    if(!dawnOwnCreekOrchardReceiptMatches(receipt,a)||!receipt||receipt.fromVisit!==l.identity.visit||
       receipt.fromRegion!==l.identity.region||!peerCurrent(l,p))return false;
    l.handoff=receipt;
    // The old writer is already irrevocably gone. This single native-confirmed
    // result on the old C is a receipt, not a new view or permission.
    const sent=show(l,p,{...envelope(l),kind:'handoff',receipt},'handoff');
    return actor.revokeAfterCrossing(h)&&sent;
  }
  if(!transport.bindConsumer({
    acceptedBefore101(o){
      if(!entryReady()||link!==null||transport.acceptedOpening(o.request)!==o||o.verifiedOrigin!==origin.origin||
         o.issuer!==accounts.issuer||o.clientAudience!==accounts.audience||!isOriginalDirectTlsHttp1Socket(o.connection))
        return 'rejected-before-attach';
      const i=identity(),login=app.observeSameSession(o.session);
      if(!i||!login||login.session!=='authenticated'||!sameIdentity(identity(),i))return 'rejected-before-attach';
      const verdict=actor.acceptedBefore101(o);
      if(verdict!=='accepted')return verdict;
      link={socket:o.connection,session:o.session,login,identity:i,peer:null,h:null,epoch:null,seq:0,hello:false,
        invalid:false,physicallyClosed:false,origin:null,old:null,oldH:null,pending:null,handoff:null,originReadOnly:false,
        offers:new Map(),move:false,wait:'unavailable'};
      return 'accepted';
    },
    onNativePeer(p){
      const l=link;
      if(!l||l.peer!==null||l.socket!==p.physical||l.session!==p.session||
         !sameIdentity(identity(),l.identity))return false;
      l.peer=p;
      return actor.onNativePeer(p)&&peerCurrent(l,p);
    },
    onNativeText(p,raw){
      const l=link;
      if(!l||l.peer!==p)throw Error('Unexpected physical Creek chapter @5 peer');
      try{if(receive(l,p,raw))return;}catch{/* Preserve the exact potential turn for the native provider. */}
      l.invalid=true;transport.closePeer(p);
    },
    observeNativeClosed(c,p){
      const l=link;
      if(!l||l.socket!==c||!c.destroyed||l.physicallyClosed||(l.peer!==null&&l.peer!==p))return false;
      l.invalid=true;l.physicallyClosed=true;
      // A failed prepin may be unknown even before actor code could latch
      // its own hold. A socket disappearing is never known-not-run; retain
      // the exact unresolved crossing or chapter turn in both directions and refuse drain.
      if(hasUnresolvedCross(l)||hasUnresolvedChapter(l))return false;
      if(l.old){
        if(!l.origin)return false;
        const back=l.pending,west=back!==null&&isDawnOwnCreekOrchardCrossingCommand(back.command);
        // A possible crossing without the positive actor retirement is never
        // treated as a local origin close or a confirmed rollback.
        if(west){
          if(!p||!actor.observeClosed(c,p)||!actor.hasRetiredCrossOrigin(p)||!l.oldH||
             !app.retireOriginAfterPhysicalDeparture(l.old,l.oldH,p))return false;
        }else{
          const pending=back&&!isDawnOwnCreekOrchardCrossingCommand(back.command)&&!isDawnOwnCreekOrchardChapterCommand(back.command)?
            {command:back.command,attemptEpoch:back.attemptEpoch}:null;
          if(!app.origin.observeClosed(l.old,l.oldH,pending)||!actor.observeClosed(c,p))return false;
        }
        if(!retireCreekOrchardDawnOriginPhoneBinding(app.originFile,l.origin,l.old))return false;
        origins.delete(l.origin);
      }else if(!actor.observeClosed(c,p))return false;
      link=null;return true;
    },
  }))throw Error('Selected Creek chapter @5 native peer must be bound exactly once');

  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>双叉溪湾与果园河原 · 本人首趟</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="original-dawn-creek-orchard-root" data-socket="'+socketPath+'" data-format="'+format+
    '"><p>尚未连接本人新选档。</p></main></body></html>';
  const headers=Object.freeze({
    'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
  });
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
        else{
          const s=controller.localPageSession(req,c,pagePath);
          ok=s!==null&&app.observeSameSession(s)!==null;
        }
        ok=ok&&req.socket===c&&!c.destroyed&&entryReady();
      }
    }catch{/* No other entry or synchronous initial file creation. */}
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    res.writeHead(ok?200:503,{...headers,'content-type':ok?(module?'text/javascript; charset=utf-8':'text/html; charset=utf-8'):
      'text/plain; charset=utf-8'});
    res.end(ok?(module?script:html):'尚未确认本人此次私有选档。');return true;
  }
  function provePhysicalDrain():OwnedDirectPlayDrain|null{
    if(!stopped||link!==null)return null;
    const proof=actor.provePhysicalDrain();
    return proof&&transport.ownsCurrentDrain(proof)?proof:null;
  }
  const ownsCurrentPhysicalDrain=(proof:OwnedDirectPlayDrain)=>stopped&&link===null&&transport.ownsCurrentDrain(proof);
  const confirmedTerminalAfterPhysicalDrain=(proof:OwnedDirectPlayDrain)=>
    terminal==='confirmed'&&!finishing&&ownsCurrentPhysicalDrain(proof)&&app.terminalConfirmed()&&ownsCurrentPhysicalDrain(proof);
  function finish(proof:OwnedDirectPlayDrain){
    if(!ownsCurrentPhysicalDrain(proof))return 'unknown' as const;
    if(finishing||terminal!=='pending')return terminal==='confirmed'&&!confirmedTerminalAfterPhysicalDrain(proof)?
      'unknown' as const:terminal;
    finishing=true;
    try{
      terminal=app.captureAfterDrain(proof)&&app.terminalConfirmed()&&ownsCurrentPhysicalDrain(proof)?'confirmed':'unknown';
    }catch{terminal='unknown';}finally{finishing=false;}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,entryReady,
    stop(){stopped=true;transport.stopThisTransport();},provePhysicalDrain,ownsCurrentPhysicalDrain,
    confirmedTerminalAfterPhysicalDrain,finish});
}

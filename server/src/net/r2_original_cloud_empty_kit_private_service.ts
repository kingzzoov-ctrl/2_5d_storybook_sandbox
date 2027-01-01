/** Original selected private Cloud owner phone: direct authenticated C only.
 * No default route, listener, transport, ordinary action or native DB opener. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalCloudOwnEmptyKitOwner } from '../auth/r2_original_cloud_empty_kit_owner.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { readOriginalCloudOwnEmptyKitFile,type OriginalCloudOwnEmptyKitFile,type OriginalCloudOwnEmptyKitPhase } from '../db/r2_original_cloud_empty_kit_private_file.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { ownsOriginalCloudOwnEmptyKitNativeApplication,prepareOriginalCloudOwnEmptyKitCompositionRead }
  from './r2_original_cloud_empty_kit_composition_read.ts';
import { pinOriginalCloudOwnEmptyKitActor,type OriginalCloudOwnEmptyKitHandle } from './r2_original_cloud_empty_kit_private_actor.ts';
import type { OwnedDirectPlayPeer,OwnedDirectPlayTransport } from './original_owned_direct_ws.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { CLOUD_OWN_LOCAL_EDITION,CLOUD_OWN_LOCAL_VISIT,CLOUD_OWN_PHONE_OUTPUT,
  readOriginalCloudPhoneInput,readOriginalCloudPhoneOutput,equalOriginalCloudOwnCommand,
  type CloudOwnCommand,type CloudOwnDirection,type CloudOwnHold,type CloudOwnOffer,type CloudOwnOperation,
  type CloudOwnOutcome,type CloudOwnPhoneView,type CloudOwnPhoneOutput,
} from '../../../shared/types/r2_original_cloud_empty_kit_private_play.ts';

type Phase=OriginalCloudOwnEmptyKitPhase;
type H=OriginalCloudOwnEmptyKitHandle;
export type OriginalCloudOwnEmptyKitPhoneBinding=Readonly<{
  physical:TLSSocket;raw:SqlConnection;epoch:string;ownerId:string;visit:typeof CLOUD_OWN_LOCAL_VISIT;installation:string;
  current(phase:Phase):boolean;observedClosed():boolean;
}>;
const bindings=new WeakMap<OriginalCloudOwnEmptyKitPhoneBinding,OriginalCloudOwnEmptyKitFile>();
export const ownsOriginalCloudOwnEmptyKitPhoneBinding=(link:OriginalCloudOwnEmptyKitPhoneBinding,file:OriginalCloudOwnEmptyKitFile)=>
  bindings.get(link)===file;
const attemptBrand:unique symbol=Symbol('current genuine original Cloud empty-kit selected offered act');
export type OriginalCloudOwnEmptyKitAttempt=Readonly<{[attemptBrand]:true}>;
type AttemptView=Readonly<{command:CloudOwnCommand;requestEpoch:string;seq:number;frame:number}>;
const attempts=new WeakMap<OriginalCloudOwnEmptyKitAttempt,Readonly<{
  file:OriginalCloudOwnEmptyKitFile;handle:H;view:AttemptView;current(phase:Phase):boolean;
}>>();
export function readOriginalCloudOwnEmptyKitAttempt(file:OriginalCloudOwnEmptyKitFile,h:H,attempt:OriginalCloudOwnEmptyKitAttempt,
    phase:Phase='idle'):AttemptView|null{
  const r=attempts.get(attempt);
  return r?.file===file&&r.handle===h&&r.current(phase)?r.view:null;
}
type Projection=Omit<CloudOwnPhoneView,'offers'|'held'>&Readonly<{operations:readonly CloudOwnOperation[];held:CloudOwnHold|null}>;
type Decision='offered'|'not-offered'|'used'|'unknown';
export type OriginalCloudOwnEmptyKitNativeApplication=Readonly<{
  file:OriginalCloudOwnEmptyKitFile;room:RoomRuntime;world:WorldSim;ready():boolean;
  attach(binding:OriginalCloudOwnEmptyKitPhoneBinding):Readonly<{status:'bound';handle:H}|{status:'not-admitted'|'unconfirmed'}>;
  confirms(h:H,binding:OriginalCloudOwnEmptyKitPhoneBinding):boolean;
  observeClosed(binding:OriginalCloudOwnEmptyKitPhoneBinding,h:H|null,possible:CloudOwnHold|null):boolean;
  view(h:H):Projection|null;
  move(h:H,dir:CloudOwnDirection):boolean;
  offered(h:H,command:CloudOwnCommand):Decision;
  act(h:H,attempt:OriginalCloudOwnEmptyKitAttempt):CloudOwnOutcome;
  check(h:H,command:CloudOwnCommand,attemptEpoch:string|null):CloudOwnOutcome;
  releaseVerifiedRetained(h:H,hold:CloudOwnHold):boolean;
  captureAfterDrain():boolean;
}>;
type Link={
  socket:TLSSocket;session:LocalAuthSession;peer:OwnedDirectPlayPeer|null;binding:OriginalCloudOwnEmptyKitPhoneBinding|null;
  handle:H|null;epoch:string;seq:number;loginGeneration:number;entitlementRevision:number;
  pending:CloudOwnHold|null;offers:Map<string,CloudOwnOperation>;refs:Set<string>;
  observedClosed:boolean;invalid:boolean;hello:boolean;shownMotion:boolean;
};
type Choice=Readonly<{edition:typeof CLOUD_OWN_LOCAL_EDITION;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string}>;
type Preparation=Readonly<{accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;
  origin:URL;pagePath:string;socketPath:string;modulePath:string;script:Buffer;transport:OwnedDirectPlayTransport}>;
const preBrand:unique symbol=Symbol('original Cloud empty-kit selected direct noServer preparation');
export type PreparedOriginalCloudOwnEmptyKitPhone=Readonly<{[preBrand]:true}>;
const preparedPhones=new WeakMap<PreparedOriginalCloudOwnEmptyKitPhone,Preparation>();
const digest=(x:string|Uint8Array)=>createHash('sha256').update(x).digest('hex');
const properPath=(x:unknown):x is string=>typeof x==='string'&&/^\/r2\/cloud-empty-kit\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(x)?.[0]===x;
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.exec(x)?.[0]===x;
const one=(req:IncomingMessage,name:string)=>{const all=req.headersDistinct[name];return all?.length===1?all[0]??null:null;};
const sameHold=(a:CloudOwnHold,b:CloudOwnHold)=>a.attemptEpoch===b.attemptEpoch&&equalOriginalCloudOwnCommand(a.command,b.command);
const safeResult=(r:unknown):CloudOwnOutcome=>r==='committed'||r==='historical'||r==='not-run'?r:'unconfirmed';
export type OriginalCloudOwnEmptyKitPhoneChoice=Choice;

export async function prepareOriginalCloudOwnEmptyKitPhone(choice:Choice,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  // Only an intentional noServer preparation reaches real local account
  // middleware and the maintained ws parser; old Room imports stay passive.
  const [{isLocalAccountControllerOf},{chooseOwnedDirectPlayTransport}]=await Promise.all([
    import('../auth/original_local_account_http.ts'),import('./original_owned_direct_ws.ts'),
  ]);
  const {edition,pagePath,browserModule,browserModuleSha256}=choice;
  if(edition!==CLOUD_OWN_LOCAL_EDITION||!properPath(pagePath)||!isLocalAccountControllerOf(controller,accounts)||
     !(browserModule instanceof Uint8Array)||browserModule.byteLength===0||browserModule.byteLength>256*1024||!hex(browserModuleSha256))
    throw Error('Explicit original Cloud empty-kit selected phone shell required');
  const script=Buffer.from(browserModule),origin=new URL(accounts.origin),socketPath=pagePath+'/socket',modulePath=pagePath+'/module';
  if(digest(script)!==browserModuleSha256)throw Error('Selected original Cloud browser module changed');
  await prepareOriginalCloudOwnEmptyKitCompositionRead();
  const transport=chooseOwnedDirectPlayTransport({origin:origin.origin,path:socketPath},accounts,controller);
  const c=Object.freeze({[preBrand]:true as const});
  preparedPhones.set(c,Object.freeze({accounts,controller,origin,pagePath,socketPath,modulePath,script,transport}));
  return c;
}

export function chooseOriginalCloudOwnEmptyKitPhoneService(preparation:PreparedOriginalCloudOwnEmptyKitPhone,
    app:OriginalCloudOwnEmptyKitNativeApplication,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const prep=preparedPhones.get(preparation),selectedFile=readOriginalCloudOwnEmptyKitFile(app.file);
  const selectedOwner=selectedFile===null?null:readOriginalCloudOwnEmptyKitOwner(selectedFile.owner),room=app.room,world=app.world;
  if(!prep||!selectedFile||!selectedOwner||!selectedOwner.uses(accounts,controller)||prep.accounts!==accounts||prep.controller!==controller||
     !selectedFile.ownsRoom(room,world)||!selectedFile.current('idle')||!ownsOriginalCloudOwnEmptyKitNativeApplication(app,app.file,room,world))
    throw Error('The original Cloud private application and actual C configuration are not paired');
  const f=selectedFile,owner=selectedOwner;
  preparedPhones.delete(preparation);
  const {origin,pagePath,modulePath,socketPath,script,transport}=prep;
  // Correlation only; the separate native binding never travels on the wire.
  const scope=digest(JSON.stringify(['cloud-own-empty-kit-phone-scope@1',f.installation,f.bindingDigest,f.roomId,f.entry,f.home]));
  let link:Link|null=null,stopped=false,finishing=false,terminal:'pending'|'confirmed'|'unknown'='pending';
  // Actual positively never-dispatched attempts from this process only.
  // Their absence (especially after cold restart) never proves no-work.
  const notRun=new Map<string,CloudOwnHold>();
  const nativeCurrent=(p:Phase)=>{
    try{return readOriginalCloudOwnEmptyKitFile(app.file)===f&&f.ownsRoom(room,world)&&f.current(p)&&
      ownsOriginalCloudOwnEmptyKitNativeApplication(app,app.file,room,world)&&owner.current();}
    catch{return false;}
  };
  const ready=()=>!stopped&&transport.intakeCurrent()&&nativeCurrent('idle')&&app.ready()&&nativeCurrent('idle');
  const samePeer=(l:Link,p:OwnedDirectPlayPeer,phase:Phase)=>{
    if(stopped||l.invalid||l.observedClosed||link!==l||l.peer!==p||l.socket!==p.physical||l.session!==p.session||
       !transport.ownsCurrentPeer(p)||!nativeCurrent(phase))return false;
    const login=owner.observeSameSession(l.session);
    return login?.loginGeneration===l.loginGeneration&&login.entitlementRevision===l.entitlementRevision&&
      nativeCurrent(phase)&&transport.ownsCurrentPeer(p);
  };
  const bound=(l:Link,p:OwnedDirectPlayPeer)=>!!l.handle&&!!l.binding&&samePeer(l,p,'idle')&&
    app.confirms(l.handle,l.binding)&&samePeer(l,p,'idle');
  const common=(l:Link)=>({type:CLOUD_OWN_PHONE_OUTPUT,epoch:l.epoch,actor:f.ownerId,scope,seq:l.seq} as const);
  function emit(l:Link,p:OwnedDirectPlayPeer,output:CloudOwnPhoneOutput,admitted=true){
    if(admitted?!bound(l,p):!samePeer(l,p,'idle'))return false;
    const body=JSON.stringify(output);
    return readOriginalCloudPhoneOutput(body)!==null&&p.sendText(body)&&(admitted?bound(l,p):samePeer(l,p,'idle'));
  }
  function projected(l:Link,p:OwnedDirectPlayPeer,ignorePending=false){
    if(!l.handle||!bound(l,p))return null;
    const view=app.view(l.handle);
    if(!view||!bound(l,p))return null;
    if(l.pending&&view.held&&!sameHold(l.pending,view.held))return null;
    const held=ignorePending?view.held:l.pending??view.held;
    const offers:CloudOwnOffer[]=held?[]:view.operations.map(op=>Object.freeze({op,offer:randomUUID()}));
    const {operations:_,...out}=view;
    return Object.freeze({view:Object.freeze({...out,held,offers:Object.freeze(offers),move:held===null&&view.move}),
      offers:new Map(offers.map(v=>[v.offer,v.op]))});
  }
  function pushView(l:Link,p:OwnedDirectPlayPeer,welcome=false){
    const found=projected(l,p);
    l.offers.clear();l.shownMotion=false;
    if(!found)return emit(l,p,{...common(l),kind:'wait'});
    const message:CloudOwnPhoneOutput=welcome?{...common(l),kind:'welcome',seq:0,view:found.view}:
      {...common(l),kind:'view',view:found.view};
    if(!emit(l,p,message))return false;
    l.offers=found.offers;l.shownMotion=found.view.move&&found.view.held===null;return true;
  }
  function attach(l:Link,p:OwnedDirectPlayPeer){
    if(l.hello||!ready()||!samePeer(l,p,'idle'))return false;
    l.hello=true;
    const b:OriginalCloudOwnEmptyKitPhoneBinding=Object.freeze({raw:f.raw,physical:l.socket,epoch:l.epoch,
      ownerId:f.ownerId,visit:f.visit,installation:f.installation,current:(phase:Phase)=>samePeer(l,p,phase),
      observedClosed:()=>link===l&&l.observedClosed&&l.socket.destroyed&&l.binding===b});
    bindings.set(b,app.file);l.binding=b;
    const actual=app.attach(b);
    if(actual.status!=='bound')return actual.status==='not-admitted'&&emit(l,p,{...common(l),kind:'wait'},false);
    l.handle=actual.handle;
    return bound(l,p)&&pushView(l,p,true);
  }
  function issue(l:Link,p:OwnedDirectPlayPeer,h:H,c:CloudOwnCommand):OriginalCloudOwnEmptyKitAttempt|null{
    if(!l.pending||l.handle!==h||!bound(l,p))return null;
    const b=pinOriginalCloudOwnEmptyKitActor(h,app.file,room,world);
    if(!b||!b.current('idle')||b.epoch!==l.epoch)return null;
    const view=Object.freeze({command:c,requestEpoch:l.epoch,seq:l.seq,frame:b.frame});
    const turn=Object.freeze({[attemptBrand]:true as const});
    const current=(phase:Phase)=>l.handle===h&&l.seq===view.seq&&l.pending!==null&&
      sameHold(l.pending,{command:view.command,attemptEpoch:view.requestEpoch})&&
      samePeer(l,p,phase)&&b.current(phase)&&world.frame===view.frame&&attempts.has(turn);
    attempts.set(turn,Object.freeze({file:app.file,handle:h,view,current}));
    return current('idle')?turn:null;
  }
  function emitResult(l:Link,p:OwnedDirectPlayPeer,cmd:CloudOwnCommand,attemptEpoch:string|null,outcome:CloudOwnOutcome){
    const exactHold={command:cmd,attemptEpoch},was=l.pending,same=was!==null&&sameHold(was,exactHold);
    const admitted=l.handle;
    if(!admitted||!bound(l,p))return false;
    let candidate=outcome==='unconfirmed'?null:projected(l,p,true);
    if(outcome!=='unconfirmed'&&(!candidate||candidate.view.held!==null||(was!==null&&!same))){
      outcome='unconfirmed';candidate=null;
    }
    if(outcome==='unconfirmed'){
      const known=projected(l,p);
      candidate=known?.view.held&&sameHold(known.view.held,exactHold)?known:null;
    }
    l.offers.clear();l.shownMotion=false;
    let output:CloudOwnPhoneOutput={...common(l),kind:'result',command:cmd,attemptEpoch,outcome,view:candidate?.view??null};
    if(readOriginalCloudPhoneOutput(JSON.stringify(output))===null){
      output={...common(l),kind:'result',command:cmd,attemptEpoch,outcome:'unconfirmed',view:null};
      candidate=null;
    }
    if(!emit(l,p,output))return false;
    if(output.kind==='result'&&output.outcome!=='unconfirmed'&&same){l.pending=null;}
    if(candidate&&output.kind==='result'&&output.outcome!=='unconfirmed'){
      l.offers=candidate.offers;l.shownMotion=candidate.view.move&&candidate.view.held===null;
    }
    return true;
  }
  function receive(l:Link,p:OwnedDirectPlayPeer,bytes:string){
    const m=readOriginalCloudPhoneInput(bytes);
    if(!m||!samePeer(l,p,'idle'))return false;
    if(m.kind==='hello')return attach(l,p);
    const h=l.handle;
    if(h===null||!l.hello||m.epoch!==l.epoch||m.seq!==l.seq+1||!bound(l,p))return false;
    l.seq=m.seq;
    if(m.kind==='view')return pushView(l,p);
    if(m.kind==='move'){
      l.offers.clear();
      // The server's actual current native silhouette/action state, never a
      // client position, decides whether the original bounded step may run.
      if(l.pending===null&&l.shownMotion)app.move(h,m.direction);
      return pushView(l,p);
    }
    const c=m.command;
    if(m.kind==='check'){
      const selected:CloudOwnHold=Object.freeze({command:c,attemptEpoch:m.attemptEpoch});
      const observed=app.view(h),retained=l.pending??observed?.held??null;
      if(retained!==null&&!sameHold(retained,selected))return emitResult(l,p,c,m.attemptEpoch,'unconfirmed');
      let result=safeResult(app.check(h,c,m.attemptEpoch));
      // The open instance can prove a specific known no-dispatch operation.
      // It never asserts absence from SQL or fabricates prior receipt identity.
      const earlier=notRun.get(c.ref);
      if(result==='unconfirmed'&&earlier&&sameHold(earlier,selected))result='not-run';
      if(result==='committed')result='historical';
      if(result!=='unconfirmed'&&retained!==null&&app.releaseVerifiedRetained(h,retained)!==true)
        result='unconfirmed';
      return emitResult(l,p,c,m.attemptEpoch,result);
    }
    const selected:CloudOwnHold=Object.freeze({command:c,attemptEpoch:l.epoch});
    if(l.pending!==null||l.refs.has(c.ref)||notRun.has(c.ref)||l.refs.size>=4096)
      return emitResult(l,p,c,l.epoch,'unconfirmed');
    const tokenMatches=l.offers.get(m.offer)===c.op; // Actual manual shape remains on the command, never the offer.
    l.offers.clear();
    const decision=app.offered(h,c);
    if(!bound(l,p))return false;
    if(decision==='used'||decision==='unknown')return emitResult(l,p,c,l.epoch,'unconfirmed');
    l.refs.add(c.ref);
    if(decision==='not-offered'||!tokenMatches){
      if(notRun.size>=4096)return emitResult(l,p,c,l.epoch,'unconfirmed');
      notRun.set(c.ref,selected);
      return emitResult(l,p,c,l.epoch,'not-run');
    }
    l.pending=selected; // Keep the exact attempted command before any dispatch.
    const attempt=issue(l,p,h,c);
    if(attempt===null)return emitResult(l,p,c,l.epoch,'unconfirmed');
    let result:CloudOwnOutcome='unconfirmed';
    try{result=safeResult(app.act(h,attempt));}
    catch{/* No unknown native write becomes a definite no-run. */}
    finally{attempts.delete(attempt);}
    if(result==='not-run'){
      if(!notRun.has(c.ref)&&notRun.size<4096)notRun.set(c.ref,selected);
      // The lower scope has positively proven no dispatch. A lost reply is
      // only an exact read-only no-work lookup, not a native physical hold.
      if(notRun.has(c.ref))l.pending=null;
    }
    return emitResult(l,p,c,l.epoch,result);
  }
  if(!transport.bindConsumer({
    acceptedBefore101(o){
      if(!ready()||link!==null||transport.acceptedOpening(o.request)!==o||o.verifiedOrigin!==origin.origin||
         o.issuer!==accounts.issuer||o.clientAudience!==accounts.audience||!isOriginalDirectTlsHttp1Socket(o.connection))
        return 'rejected-before-attach';
      const login=owner.observeSameSession(o.session);
      if(!login||!ready())return 'rejected-before-attach';
      link={socket:o.connection,session:o.session,peer:null,binding:null,handle:null,epoch:randomUUID(),seq:0,
        loginGeneration:login.loginGeneration,entitlementRevision:login.entitlementRevision,pending:null,
        offers:new Map(),refs:new Set(),observedClosed:false,invalid:false,hello:false,shownMotion:false};
      return 'accepted';
    },
    onNativePeer(p){
      const l=link;
      if(!l||l.peer!==null||l.socket!==p.physical||l.session!==p.session||!ready())return false;
      l.peer=p;return samePeer(l,p,'idle');
    },
    onNativeText(p,raw){
      const l=link;
      if(!l||l.peer!==p)throw Error('Wrong actual original Cloud C');
      try{if(receive(l,p,raw))return;}catch{/* Keep same possible result and close exact C. */}
      l.invalid=true;transport.closePeer(p);
    },
    observeNativeClosed(c,p){
      const l=link;
      if(!l||l.socket!==c||!c.destroyed||l.observedClosed||l.peer!==null&&l.peer!==p)return false;
      l.observedClosed=true;l.invalid=true;
      if(l.binding!==null&&app.observeClosed(l.binding,l.handle,l.pending)!==true)return false;
      if(l.binding!==null)bindings.delete(l.binding);
      link=null;return true;
    },
  }))throw Error('Cannot bind actual original Cloud direct transport exactly once');

  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>云缆群岛 · 原空检具</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="own-cloud-empty-kit-root" data-socket="'+socketPath+'"><p>正在核对云缆本人私档。</p></main></body></html>';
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
      res.end('未确认当前账号与原云缆本人私档，未入席。');return true;
    }
    res.writeHead(200,{...headers,'content-type':isModule?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
    res.end(isModule?script:html);return true;
  }
  function finish(){
    if(terminal!=='pending'||finishing||!stopped||link!==null)return terminal;
    const empty=transport.proveEmptyAfterPhysicalDrain();
    if(!empty||!transport.ownsCurrentDrain(empty)||!nativeCurrent('idle'))return terminal;
    finishing=true;
    try{terminal=app.captureAfterDrain()===true&&f.terminalConfirmed()&&transport.ownsCurrentDrain(empty)?'confirmed':'unknown';}
    catch{terminal='unknown';}
    finally{finishing=false;}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,
    stop(){stopped=true;transport.stopThisTransport();},finish});
}

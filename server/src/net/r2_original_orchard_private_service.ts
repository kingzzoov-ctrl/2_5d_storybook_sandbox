/** Direct private HTTPS/WSS carrier for the new owner-local Orchard alone.
 * An explicit composer supplies its already mounted native save and own
 * phone bundle. Importing this source opens no file, route or listener. */
import { createHash,randomUUID } from 'node:crypto';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { SqliteDb,type SqlConnection } from '../db/driver.sqlite.ts';
import { readOriginalOrchardPrivateFile,type OriginalOrchardPrivateFile } from '../db/r2_original_orchard_private_file.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime } from './room.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';
import {
  ORCHARD_OWN_LOCAL_EDITION,ORCHARD_OWN_LOCAL_VISIT,ORCHARD_OWN_PHONE_OUTPUT,
  equalOriginalOrchardOwnCommand,readOriginalOrchardPhoneInput,readOriginalOrchardPhoneView,
  type OrchardOwnCommand,type OrchardOwnDirection,type OrchardOwnOutcome,type OrchardOwnPhoneOutput,
  type OrchardOwnPhoneView,
} from '../../../shared/types/r2_original_orchard_private_play.ts';

type Phase='idle'|'active';
type Actor=Readonly<{actorId:string;visit:typeof ORCHARD_OWN_LOCAL_VISIT;installation:string;bindingDigest:string}>;
export type OriginalOwnOrchardPhoneBinding=Readonly<Actor&{
  physical:TLSSocket;raw:SqlConnection;
  current(phase:Phase):boolean;
  // Physical callback for the exact C only; no claim that the login is revoked.
  observedClosed():boolean;
}>;
const issuedPhoneBindings=new WeakMap<OriginalOwnOrchardPhoneBinding,OriginalOrchardPrivateFile>();
/** Read-only proof minted only by this carrier's accepted actual C/S. No
 * code taking a structural callback can publish another native owner. */
export function ownsOriginalOrchardPrivatePhoneBinding(binding:OriginalOwnOrchardPhoneBinding,
    file:OriginalOrchardPrivateFile):boolean {
  return issuedPhoneBindings.get(binding)===file;
}
type Admission<H extends object>=Readonly<{status:'bound';handle:H}|{status:'not-admitted'|'unconfirmed'}>;
export interface OriginalOwnOrchardPhoneNative<H extends object> {
  readonly file:OriginalOrchardPrivateFile;
  readonly nativeRoom:RoomRuntime;
  readonly nativeWorld:WorldSim;
  ready():boolean;
  attachOwn(binding:OriginalOwnOrchardPhoneBinding):Admission<H>;
  confirmsOwn(handle:H,binding:OriginalOwnOrchardPhoneBinding):boolean;
  readOwn(handle:H):OrchardOwnPhoneView|null;
  moveOwn(handle:H,direction:OrchardOwnDirection):void;
  dispatchOwn(handle:H,command:OrchardOwnCommand):OrchardOwnOutcome;
  /** Pure receipt read. Undefined native success or no row is not a receipt. */
  readOwnResult(handle:H,command:OrchardOwnCommand):OrchardOwnOutcome;
  /** Only the retained same original attempted command, never redispatch. */
  settleHeld(handle:H,command:OrchardOwnCommand):OrchardOwnOutcome;
  observeClosed(binding:OriginalOwnOrchardPhoneBinding,handle:H|null,attempted:boolean,
    possibleOutcome:OrchardOwnCommand|null):boolean;
  advanceOneNativeFrame():boolean;
  finishAfterNativeTransportDrain():boolean;
}
type Link<H extends object>={
  c:TLSSocket;session:LocalAuthSession;generation:number;revision:number;
  peer:OwnedDirectPlayPeer|null;binding:OriginalOwnOrchardPhoneBinding|null;handle:H|null;
  epoch:string;seq:number;hello:boolean;attempted:boolean;observedClosed:boolean;invalid:boolean;
  pending:OrchardOwnCommand|null;refs:Set<string>;
};
type Choice=Readonly<{
  edition:typeof ORCHARD_OWN_LOCAL_EDITION;
  pagePath:string;
  browserModule:Uint8Array;browserModuleSha256:string;
}>;
const digest=(s:string|Uint8Array)=>createHash('sha256').update(s).digest('hex');
const single=(r:IncomingMessage,name:string)=>{
  const v=r.headersDistinct[name];return v?.length===1&&typeof v[0]==='string'?v[0]:null;
};
const path=(s:unknown):s is string=>typeof s==='string'&&/^\/r2\/orchard\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(s)?.[0]===s;
const outcome=(value:unknown):OrchardOwnOutcome=>
  value==='committed'||value==='historical'||value==='not-run'?value:'unconfirmed';
/** A configured scoped grant does not create an account or character. */
export function originalOwnOrchardPhoneCustodyScope(roomId:string,worldSaveId:string,saveEpoch:string):string {
  return 'r2-own-orchard-'+digest(JSON.stringify([roomId,worldSaveId,saveEpoch]));
}
export function originalOwnOrchardPhoneBindingDigest(scope:string,issuer:string,audience:string,subject:string,
    binding:string,actorId:string):string {
  return digest(JSON.stringify([ORCHARD_OWN_LOCAL_EDITION,scope,issuer,audience,subject,binding,actorId]));
}

export function chooseOriginalOrchardPrivatePhoneService<H extends object>(choice:Choice,
    native:OriginalOwnOrchardPhoneNative<H>,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  const file=readOriginalOrchardPrivateFile(native.file),room=native.nativeRoom,world=native.nativeWorld;
  const {pagePath,browserModule,browserModuleSha256}=choice;
  if(!file||!file.current('idle')||choice.edition!==ORCHARD_OWN_LOCAL_EDITION||!path(pagePath)||
     !(browserModule instanceof Uint8Array)||browserModule.byteLength<1||browserModule.byteLength>256*1024||
     !/^[a-f0-9]{64}$/.test(browserModuleSha256)||!(room instanceof RoomRuntime)||
     !(world instanceof WorldSim)||!(room.db instanceof SqliteDb)||room.worldSaveHost!==world||
     SqliteDb.prototype.connection.call(room.db)!==file.raw||room.id!==file.roomId||room.ownerId!==file.ownerId||
     world.roomId!==file.roomId||!file.ownsRoom(room,world))throw Error('Explicit owner-local Orchard native service required');
  const script=Buffer.from(browserModule);
  if(digest(script)!==browserModuleSha256)throw Error('Selected own Orchard browser bundle changed');
  const origin=new URL(accounts.origin),wsPath=pagePath+'/socket',modulePath=pagePath+'/module';
  const scope=originalOwnOrchardPhoneCustodyScope(file.roomId,file.worldSaveId,file.saveEpoch);
  const transport=chooseOwnedDirectPlayTransport({origin:origin.origin,path:wsPath},accounts,controller);
  let link:Link<H>|null=null,stopped=false,terminal:'pending'|'confirmed'|'unknown'='pending',closing=false;

  function sameNative(phase:Phase){
    try{
      return room===native.nativeRoom&&world===native.nativeWorld&&room.id===file!.roomId&&room.ownerId===file!.ownerId&&
        room.worldSaveHost===world&&world.roomId===room.id&&file!.ownsRoom(room,world)&&room.db instanceof SqliteDb&&
        SqliteDb.prototype.connection.call(room.db)===file!.raw&&file!.current(phase);
    }catch{return false;}
  }
  function ready(){
    try{return !stopped&&transport.intakeCurrent()&&sameNative('idle')&&native.ready()===true&&sameNative('idle');}
    catch{return false;}
  }
  function account(session:LocalAuthSession){
    try{
      const login=accounts.inspectSession(session);
      if(!login||login.session!=='authenticated'||login.principal.issuer!==accounts.issuer||
        login.principal.audience!==accounts.audience)return null;
      const grant=accounts.readCharacterCustody(scope,login.principal);
      if(!grant||grant.scope!==scope||grant.entitled!==true||grant.role!=='owner'||grant.actorId!==file!.ownerId||
         grant.principal.issuer!==login.principal.issuer||grant.principal.audience!==login.principal.audience||
         grant.principal.subject!==login.principal.subject)return null;
      const d=originalOwnOrchardPhoneBindingDigest(scope,grant.principal.issuer,grant.principal.audience,
        grant.principal.subject,grant.binding,grant.actorId);
      return d===file!.bindingDigest?login:null;
    }catch{return null;}
  }
  function samePeer(l:Link<H>,peer:OwnedDirectPlayPeer,phase:Phase){
    const auth=account(l.session);
    return !stopped&&!l.invalid&&!l.observedClosed&&link===l&&l.peer===peer&&l.c===peer.physical&&
      l.session===peer.session&&transport.ownsCurrentPeer(peer)&&auth?.loginGeneration===l.generation&&
      auth.entitlementRevision===l.revision&&sameNative(phase);
  }
  function bound(l:Link<H>,peer:OwnedDirectPlayPeer){
    const h=l.handle,b=l.binding;
    try{
      const member=room.members.get(file!.ownerId),body=world.physics.bodies.get(file!.ownerId);
      return !!h&&!!b&&samePeer(l,peer,'idle')&&member?.connected===true&&member.userId===file!.ownerId&&
        body?.id===file!.ownerId&&room.members.size===1&&world.playerCount===1&&native.confirmsOwn(h,b)===true&&
        room.members.get(file!.ownerId)===member&&world.physics.bodies.get(file!.ownerId)===body&&samePeer(l,peer,'idle');
    }catch{return false;}
  }
  function emit(l:Link<H>,peer:OwnedDirectPlayPeer,output:OrchardOwnPhoneOutput){
    return bound(l,peer)&&peer.sendText(JSON.stringify(output))&&bound(l,peer);
  }
  function pushView(l:Link<H>,peer:OwnedDirectPlayPeer){
    if(!l.handle||!bound(l,peer))return false;
    const current=readOriginalOrchardPhoneView(native.readOwn(l.handle));
    // A confirmed current scene can still be waiting on one attempted write.
    // Neither the old scene nor a position label makes further work available.
    const common={type:ORCHARD_OWN_PHONE_OUTPUT,epoch:l.epoch} as const;
    if(!current)return emit(l,peer,{...common,kind:'wait'});
    if(l.pending&&current.held&&!equalOriginalOrchardOwnCommand(l.pending,current.held))return false;
    const held=l.pending??current.held;
    const view=held?Object.freeze({...current,move:false,offers:Object.freeze([]),held}):current;
    return emit(l,peer,{...common,kind:'view',view});
  }
  function closeLink(l:Link<H>,peer:OwnedDirectPlayPeer){
    l.invalid=true;
    transport.closePeer(peer);
  }
  function attach(l:Link<H>,peer:OwnedDirectPlayPeer){
    if(l.hello||!ready()||!samePeer(l,peer,'idle')||!file)return false;
    l.hello=true;
    const b:OriginalOwnOrchardPhoneBinding=Object.freeze({
      physical:l.c,raw:file.raw,actorId:file.ownerId,visit:ORCHARD_OWN_LOCAL_VISIT,installation:file.installation,
      bindingDigest:file.bindingDigest,current:(phase:Phase)=>samePeer(l,peer,phase),
      observedClosed:()=>link===l&&l.observedClosed&&l.c.destroyed&&l.binding===b,
    });
    issuedPhoneBindings.set(b,native.file);
    l.binding=b;
    l.attempted=true;
    const result=native.attachOwn(b);
    if(result.status!=='bound')return false;
    l.handle=result.handle;
    return bound(l,peer)&&pushView(l,peer);
  }
  function onPeerText(l:Link<H>,peer:OwnedDirectPlayPeer,raw:string){
    const message=readOriginalOrchardPhoneInput(raw);
    if(!message||!samePeer(l,peer,'idle'))return false;
    if(message.kind==='hello')return attach(l,peer);
    const h=l.handle;
    if(!h||!l.hello||message.epoch!==l.epoch||message.seq!==l.seq+1||!bound(l,peer))return false;
    l.seq=message.seq;
    if(message.kind==='view')return pushView(l,peer);
    const view=readOriginalOrchardPhoneView(native.readOwn(h));
    if(!bound(l,peer))return false;
    const held=l.pending??view?.held??null;
    if(l.pending&&view?.held&&!equalOriginalOrchardOwnCommand(l.pending,view.held))return false;
    if(message.kind==='move'){
      if(view?.move===true&&held===null)native.moveOwn(h,message.direction);
      return pushView(l,peer);
    }
    const command=message.command;
    let result:OrchardOwnOutcome;
    if(message.kind==='check'){
      // Read-only even for a connection that lost the original response.
      result=outcome(native.readOwnResult(h,command));
    }else if(message.kind==='settle'){
      // A merely missing caller response is not the retained native attempt.
      if(!view?.held||!equalOriginalOrchardOwnCommand(view.held,command)||
         (held&&!equalOriginalOrchardOwnCommand(held,command)))return pushView(l,peer);
      l.pending=command;
      try{result=outcome(native.settleHeld(h,command));}catch{result='unconfirmed';}
    }else{
      if(!view||held!==null||l.refs.has(command.ref)||l.refs.size>=4096)return pushView(l,peer);
      const offered=view.offers.some(action=>equalOriginalOrchardOwnCommand({...action,ref:command.ref},command));
      if(!offered)return emit(l,peer,{type:ORCHARD_OWN_PHONE_OUTPUT,epoch:l.epoch,kind:'result',
        ref:command.ref,op:command.op,outcome:'not-run'})&&pushView(l,peer);
      l.refs.add(command.ref);
      l.pending=command; // Retain before invoking a possible native commit.
      try{result=outcome(native.dispatchOwn(h,command));}catch{result='unconfirmed';}
    }
    if(result!=='unconfirmed'&&message.kind==='check'){
      // A SQL/historical receipt alone cannot release a retained live
      // attempt. Require a new exact native same-seat view with no hold.
      const now=readOriginalOrchardPhoneView(native.readOwn(h));
      if(!bound(l,peer))return false;
      const samePending=l.pending!==null&&equalOriginalOrchardOwnCommand(l.pending,command);
      const nativeHeld=now?.held!==null&&now?.held!==undefined&&equalOriginalOrchardOwnCommand(now.held,command);
      if(nativeHeld||(samePending&&(!now||now.held!==null)))result='unconfirmed';
    }
    if(result!=='unconfirmed'&&l.pending&&equalOriginalOrchardOwnCommand(l.pending,command))l.pending=null;
    return emit(l,peer,{type:ORCHARD_OWN_PHONE_OUTPUT,epoch:l.epoch,kind:'result',
      ref:command.ref,op:command.op,outcome:result})&&pushView(l,peer);
  }
  if(!transport.bindConsumer({
    acceptedBefore101(opening){
      if(!ready()||link!==null||transport.acceptedOpening(opening.request)!==opening||
         opening.verifiedOrigin!==origin.origin||opening.issuer!==accounts.issuer||
         opening.clientAudience!==accounts.audience||!isOriginalDirectTlsHttp1Socket(opening.connection))
        return 'rejected-before-attach';
      const login=account(opening.session);
      if(!login||!ready())return 'rejected-before-attach';
      link={c:opening.connection,session:opening.session,generation:login.loginGeneration,revision:login.entitlementRevision,
        peer:null,binding:null,handle:null,epoch:randomUUID(),seq:0,hello:false,attempted:false,observedClosed:false,
        invalid:false,pending:null,refs:new Set()};
      return 'accepted';
    },
    onNativePeer(peer){
      const l=link;
      if(!l||l.peer||l.c!==peer.physical||l.session!==peer.session||!ready())return false;
      l.peer=peer;
      return samePeer(l,peer,'idle');
    },
    onNativeText(peer,text){
      const l=link;
      if(!l||l.peer!==peer)throw Error('Wrong actual Orchard peer');
      try{if(onPeerText(l,peer,text))return;}catch{/* This exact C retires; preserve pending native result. */}
      closeLink(l,peer);
    },
    observeNativeClosed(c,peer){
      const l=link;
      if(!l||l.c!==c||(l.peer!==null&&l.peer!==peer)||!c.destroyed||l.observedClosed)return false;
      l.observedClosed=true;l.invalid=true;
      if(l.binding!==null&&native.observeClosed(l.binding,l.handle,l.attempted,l.pending)!==true)return false;
      if(l.binding!==null)issuedPhoneBindings.delete(l.binding);
      link=null;return true;
    },
  }))throw Error('Cannot select the owner-local Orchard transport');

  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>果园河原 · 本人本地作业</title><script type="module" src="'+modulePath+'"></script>'+
    '</head><body><main id="own-orchard-root" data-socket="'+wsPath+'"><p>正在核对本人河原私档。</p></main></body></html>';
  const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "+
      "connect-src wss://"+origin.host+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"};
  function handlePage(req:IncomingMessage,res:ServerResponse){
    if(req.url!==pagePath&&req.url!==modulePath)return false;
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    const module=req.url===modulePath;
    let allowed=false;
    try{
      const c=req.socket;
      if(ready()&&req.method==='GET'&&c instanceof TLSSocket&&isOriginalDirectTlsHttp1Socket(c)){
        if(module){
          allowed=req.httpVersionMajor===1&&req.httpVersionMinor===1&&single(req,'host')?.toLowerCase()===origin.host.toLowerCase()&&
            single(req,'sec-fetch-site')==='same-origin'&&single(req,'sec-fetch-mode')==='cors'&&single(req,'sec-fetch-dest')==='script'&&
            (req.headersDistinct.origin===undefined||single(req,'origin')===origin.origin);
        }else{
          const session=controller.localPageSession(req,c,pagePath);
          allowed=!!session&&!!account(session)&&file?.raw.get('SELECT id FROM main.users WHERE id=?',[file.ownerId])?.id===file.ownerId;
        }
        allowed=allowed&&req.socket===c&&!c.destroyed&&ready();
      }
    }catch{/* Unknown never grants the phone shell. */}
    if(res.req!==req||res.headersSent||res.destroyed||res.writableEnded)return true;
    if(!allowed){
      res.writeHead(ready()?401:503,{...headers,'content-type':'text/plain; charset=utf-8'});
      res.end('未确认当前账号与原河原私档，未入席。');return true;
    }
    res.writeHead(200,{...headers,'content-type':module?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
    res.end(module?script:html);return true;
  }
  function advance(){
    if(!ready())return false;
    transport.reviewAuthenticatedPeers();
    const l=link;
    if(l?.peer&&(!samePeer(l,l.peer,'idle')||(l.handle!==null&&!bound(l,l.peer)))){
      closeLink(l,l.peer);return false;
    }
    if(l?.pending)return false;
    return ready()&&native.advanceOneNativeFrame()===true&&ready();
  }
  function finish(){
    if(terminal!=='pending'||closing||!stopped||link!==null)return terminal;
    const drain=transport.proveEmptyAfterPhysicalDrain();
    if(!drain||!transport.ownsCurrentDrain(drain)||!sameNative('idle'))return terminal;
    closing=true;
    try{
      terminal=native.finishAfterNativeTransportDrain()===true&&file?.terminalConfirmed()===true&&
        transport.ownsCurrentDrain(drain)?'confirmed':'unknown';
    }catch{terminal='unknown';}
    finally{closing=false;}
    return terminal;
  }
  return Object.freeze({handlePage,handleUpgrade:transport.onUpgrade,advanceNativeFrame:advance,
    stop(){stopped=true;transport.stopThisTransport();},finish});
}

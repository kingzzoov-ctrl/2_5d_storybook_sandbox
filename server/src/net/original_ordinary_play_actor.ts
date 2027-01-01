/** Explicit genuine selected ordinary owner seat with in-process action pins.
 * No default room, login route, HTTPS listener, deployment or user identity
 * derived from any game payload. */
import { RoomRuntime,type MemberSession,type ActionPayload } from './room.ts';
import { createHash,randomBytes } from 'node:crypto';
import { ORIGINAL_OWN_711_FILE_EDITION,matchesOriginalOwn711WriterBinding,isOriginalOwn711TerminalRaw,readOriginalOwn711NativeAssetMode,readOriginalOwn711MechanicsMode,readOriginalFirstHuntGrowthIdentity,readOriginalMeadowBoboGrowthIdentity,type SqlConnection } from '../db/driver.sqlite.ts';
import { applyOriginalOwn711Mainhand,checkOriginalOwn711Mainhand } from './original_ordinary_wooden_sword_action.ts';
import { readOriginalOwn711MainhandView,readOriginalOwn711CanonicalBag,readOriginalOwn711SlotImage,pinOriginalOwn711SeatedSlot } from './original_ordinary_wooden_sword_slot.ts';
import { prepareOriginalOwn711InitialAssetCheckpoint,prepareOriginalOwn711StarterAssetCheckpoint,
  prepareOriginalOwn711WorkAssetCheckpoint,takeOriginalOwn711WorkCommit,takeOriginalOwn711WorkRefusal,holdOriginalOwn711WorkCheckpoint } from './original_ordinary_wooden_sword_inventory.ts';
import { draftOriginalOwn711WorkBatch,originalOwn711WorkOpOf } from './original_ordinary_wooden_sword_acquisition_rules.ts';
import { ORIGINAL_OWN_711_ACQUIRE_ACTION,ORIGINAL_OWN_711_ACQUIRE_CHECK,
  isOriginalOwn711AcquireAct,isOriginalOwn711AcquireCheck,isOriginalOwn711AcquireResult,isOriginalOwn711AcquireView,unavailableOriginalOwn711Acquire,
  type OriginalOwn711AcquireAct,type OriginalOwn711AcquireCheck,type OriginalOwn711AcquireResult,type OriginalOwn711AcquireSnapshot,
  type OriginalOwn711AcquireReceipt,type OriginalOwn711AcquireOffer } from '../../../shared/types/v1_original_own_711_acquisition.ts';
import type { OriginalOwn711WorldOffer } from '../sim/world_sim.ts';
import { ORIGINAL_OWN_711_MAINHAND,ORIGINAL_OWN_711_MAINHAND_ACTION,ORIGINAL_OWN_711_MAINHAND_CHECK,
  ORIGINAL_OWN_711_BASIC_ATTACK,ORIGINAL_OWN_711_BASIC_ATTACK_CHECK,isOriginalOwn711MainhandAct,isOriginalOwn711MainhandCheck,
  isOriginalOwn711MainhandResult,isOriginalOwn711BasicAttack,isOriginalOwn711BasicAttackCheck,isOriginalOwn711BasicResult,
  unavailableOriginalOwn711Mainhand,type OriginalOwn711MainhandAct,type OriginalOwn711MainhandCheck,
  type OriginalOwn711MainhandResult,type OriginalOwn711BasicAttack,type OriginalOwn711BasicAttackCheck,
  type OriginalOwn711BasicResult } from '../../../shared/types/v1_original_own_711_mainhand.ts';
import { PROTOCOL_VERSION,TERRAIN_FRAMES_PER_WINDOW,TERRAIN_JOIN_BURST_FRAMES,TERRAIN_RESEND_MIN_INTERVAL_MS,
  classifyUplink,parseMoveIntent,withOriginalWsAckedSeq } from './ws_server.ts';
import { isValidAckedSeq } from '../../../shared/net/delta.ts';
import { originalOrdinaryPlayWriterRoom,pinOriginalOrdinaryPlayMountedWriter } from './original_ordinary_play_writer_mount.ts';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,
  type LocalAccountObservation,type LocalCharacterCustody } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';
import type { OriginalOrdinaryPlayWriterView } from '../db/driver.sqlite.ts';
import type { IncomingMessage } from 'node:http';
import type { TLSSocket } from 'node:tls';
import type { Duplex } from 'node:stream';
import type { GrowthActorTurn,GrowthNativeContext } from './original_ordinary_first_hunt_context.ts';
import { readOriginalFirstHuntBridge,type OriginalFirstHuntBridge } from './original_ordinary_first_hunt_actor.ts';
import { FIRST_HUNT_EDITION } from '../../../shared/types/v1_original_first_hunt_growth.ts';
import { MEADOW_BOBO_EDITION } from '../../../shared/types/v1_original_meadow_bobo.ts';
import { readOriginalMeadowBoboBridge,type OriginalMeadowBoboBridge } from './original_ordinary_meadow_bobo_actor.ts';

export const ORIGINAL_ORDINARY_PLAY_PAGE='/play-native';
export const ORIGINAL_ORDINARY_PLAY_TLS_PATH='/play-native/original';
type Phase='idle'|'active';
type ActorRead=Readonly<{writer:OriginalOrdinaryPlayWriterView;current(phase:Phase):boolean}>;
type PublishedSeat=NonNullable<ReturnType<RoomRuntime['pinOriginalOrdinaryPlayOwnerMember']>>;
type Accepted={
  readonly c:TLSSocket;readonly session:OwnedDirectPlayPeer['session'];readonly owner:string;
  readonly observation:LocalAccountObservation;readonly custody:LocalCharacterCustody;readonly rawSeatUse:symbol;
  peer:OwnedDirectPlayPeer|null;seat:PublishedSeat|null;welcomed:boolean;closed:boolean;installed:boolean;
  ackedSeq:number;inventorySig:string|null;terrainKnown:Record<string,number>;terrainPending:Uint8Array[];nextViewAt:number;
  own711:Own711Accepted|null;
};
type Own711Request=OriginalOwn711MainhandAct|OriginalOwn711BasicAttack|OriginalOwn711AcquireAct;
type Own711Check=OriginalOwn711MainhandCheck|OriginalOwn711BasicAttackCheck|OriginalOwn711AcquireCheck;
type Own711Result=OriginalOwn711MainhandResult|OriginalOwn711BasicResult|OriginalOwn711AcquireResult;
type Own711Offer=Readonly<{offer:string;target:OriginalOwn711WorldOffer;raw:string;revision:number;capacity:number}>;
type Own711Accepted={epoch:string;requests:Map<string,Readonly<{request:Own711Request;result:Own711Result|null}>>;
  pending:Own711Request|null;acquisition:boolean;offers:Map<string,Own711Offer>};
type Own711Invocation=Readonly<{room:RoomRuntime;owner:string;kind:'join'|'move'|'basic'|'frame';
  arg:unknown;seatUse:symbol;current(phase:Phase):boolean;growth?:GrowthNativeContext}>;
const own711Invocations=new WeakMap<RoomRuntime,Own711Invocation>();
const firstHuntTurns=new WeakMap<object,GrowthActorTurn>();
/** Observer only. The accepted C/owner/seat in this actor is the only registrar. */
export function readOriginalFirstHuntActorTurn(proof:object,room:RoomRuntime,phase:Phase):GrowthActorTurn|null{
  try{const g=firstHuntTurns.get(proof);return g&&g.room===room&&g.current(phase)?g:null;}
  catch{return null;}
}
export function readOriginalFirstHuntBasicInvocation(room:RoomRuntime,owner:string,mobId:string){
  const p=own711Invocations.get(room);
  return p?.growth&&authenticOwn711Invocation(room,owner,'basic',mobId,undefined,'active')&&
    p.growth.current('active')?p.growth:null;
}
const own711NativeClose=new WeakMap<RoomRuntime,Readonly<{actor:string;member:MemberSession;closed:()=>boolean}>>();
export function isActualOriginalOwn711DisconnectInvocation(room:RoomRuntime,actor:string,member:MemberSession,closed:()=>boolean):boolean{
  const p=own711NativeClose.get(room);return !!p&&p.actor===actor&&p.member===member&&p.closed===closed&&closed();
}
const own711TerminalDrains=new WeakMap<object,Readonly<{room:RoomRuntime;raw:SqlConnection;current(phase:'idle'|'active'|'terminal'):boolean}>>();
export function isActualOriginalOwn711TerminalDrain(room:RoomRuntime,raw:SqlConnection,proof:object,phase:'idle'|'active'|'terminal'):boolean{
  const p=own711TerminalDrains.get(proof);return !!p&&p.room===room&&p.raw===raw&&p.current(phase);
}
function authenticOwn711Invocation(room:RoomRuntime,actor:string,kind:Own711Invocation['kind'],arg?:unknown,seatUse?:symbol,phase:Phase='idle'){
  const p=own711Invocations.get(room),mounted=originalOrdinaryPlayWriterRoom(room);
  return !!p&&!!mounted&&p.room===room&&p.owner===actor&&p.kind===kind&&
    mounted.writer.edition===ORIGINAL_OWN_711_FILE_EDITION&&mounted.writer.ownerId===actor&&
    (kind!=='move'||p.arg===arg&&p.seatUse===seatUse)&&(kind!=='basic'||p.arg===arg)&&p.current(phase);
}
export function isActualOriginalOwn711JoinInvocation(room:RoomRuntime,actor:string,phase:Phase='idle'):boolean{
  return authenticOwn711Invocation(room,actor,'join',undefined,undefined,phase);
}
export function isActualOriginalOwn711MoveInvocation(room:RoomRuntime,actor:string,intent:unknown,use?:symbol):boolean{
  return authenticOwn711Invocation(room,actor,'move',intent,use);
}
export function isActualOriginalOwn711RoomBasicInvocation(room:RoomRuntime,actor:string,mobId:string|undefined,
    claimedBonus:number,useSkill:boolean):boolean{
  return typeof mobId==='string'&&claimedBonus===0&&useSkill===false&&(
    authenticOwn711Invocation(room,actor,'basic',mobId)||readOriginalFirstHuntBasicInvocation(room,actor,mobId)!==null);
}
export function isActualOriginalOwn711FrameInvocation(room:RoomRuntime):boolean{
  return authenticOwn711Invocation(room,room.ownerId,'frame');
}
export function originalOwn711CustodyDigest(c:LocalCharacterCustody):string{
  return createHash('sha256').update(JSON.stringify([c.principal.issuer,c.principal.audience,c.principal.subject,c.scope,c.actorId,c.binding])).digest('hex');
}
/** A chosen actual same-origin noServer parser is preflighted BEFORE the
 * file changes. Its exact transport/identity is retained once, never a
 * new listener and never a structure supplied to the ordinary actor. */
export type PreparedOriginalOwn711Transport=Readonly<{edition:typeof ORIGINAL_OWN_711_MAINHAND}>;
const own711PreparedPorts=new WeakMap<PreparedOriginalOwn711Transport,Readonly<{
  accounts:LocalAccountAuthenticator;http:LocalAccountHttpController;port:ReturnType<typeof chooseOwnedDirectPlayTransport>;growth?:true;bobo?:true;path?:string
}>>();
export function prepareOriginalOwn711Transport(accounts:LocalAccountAuthenticator,http:LocalAccountHttpController):PreparedOriginalOwn711Transport{
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(http,accounts))
    throw Error('Original 711 requires its actual chosen accounts/controller');
  const port=chooseOwnedDirectPlayTransport({origin:accounts.origin,path:ORIGINAL_ORDINARY_PLAY_TLS_PATH},accounts,http);
  const p=Object.freeze({edition:ORIGINAL_OWN_711_MAINHAND});own711PreparedPorts.set(p,Object.freeze({accounts,http,port}));return p;
}
export function prepareOriginalFirstHuntTransport(accounts:LocalAccountAuthenticator,http:LocalAccountHttpController,path:string):PreparedOriginalOwn711Transport{
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(http,accounts)||
    /^\/v1\/first-hunt\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}\/socket$/.exec(path)?.[0]!==path)
    throw Error('Explicit original first-hunt native route required');
  const port=chooseOwnedDirectPlayTransport({origin:accounts.origin,path},accounts,http);
  const p=Object.freeze({edition:ORIGINAL_OWN_711_MAINHAND});
  own711PreparedPorts.set(p,Object.freeze({accounts,http,port,growth:true,path}));return p;
}
export function prepareOriginalMeadowBoboTransport(accounts:LocalAccountAuthenticator,http:LocalAccountHttpController,path:string):PreparedOriginalOwn711Transport{
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(http,accounts)||
    /^\/v1\/meadow-bobo\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}\/socket$/.exec(path)?.[0]!==path)
    throw Error('Explicit original Meadow Bobo native route required');
  const port=chooseOwnedDirectPlayTransport({origin:accounts.origin,path},accounts,http);
  const p=Object.freeze({edition:ORIGINAL_OWN_711_MAINHAND});
  own711PreparedPorts.set(p,Object.freeze({accounts,http,port,bobo:true,path}));return p;
}
type Scoped=Readonly<{room:RoomRuntime;actor:string;action:string;view:ActorRead}>;
const actionRead=new WeakMap<object,Scoped>(),pendingSeatRead=new WeakMap<RoomRuntime,Readonly<{actor:string;view:ActorRead}>>();
const mountedOwnerAdapters=new WeakSet<RoomRuntime>();
const own711AcquisitionOfferScopes=new WeakMap<object,Readonly<{room:RoomRuntime;actor:string;view:ActorRead;target:OriginalOwn711WorldOffer}>>();
const own711AcquisitionReaderScopes=new WeakMap<object,Readonly<{room:RoomRuntime;actor:string;view:ActorRead}>>();
export function pinOriginalOwn711AcquisitionOffer(room:RoomRuntime,actor:string,input:OriginalOwn711AcquireAct){
  const p=own711AcquisitionOfferScopes.get(input);
  return p&&p.room===room&&p.actor===actor&&p.target.op===input.op&&p.view.current('idle')?p:null;
}
export function pinOriginalOwn711AcquisitionReader(room:RoomRuntime,actor:string,permit:object):ActorRead|null{
  const p=own711AcquisitionReaderScopes.get(permit);
  return p&&p.room===room&&p.actor===actor&&p.view.current('idle')?p.view:null;
}
export function pinOriginalOrdinaryActorAction(room:RoomRuntime,payload:ActionPayload,actorId:string,action:string):ActorRead|null{
  const r=payload&&typeof payload==='object'?actionRead.get(payload):null;
  return r&&r.room===room&&r.actor===actorId&&r.action===action&&r.view.current('idle')?r.view:null;
}
export function pinOriginalOrdinaryActorSeat(room:RoomRuntime,actorId:string):ActorRead|null{
  const r=pendingSeatRead.get(room);
  return r&&r.actor===actorId&&r.view.current('idle')?r.view:null;
}
const exact=(v:unknown,fields:readonly string[]):v is Record<string,unknown>=>v!==null&&
  typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===fields.length&&
  fields.every(k=>Object.hasOwn(v,k));
const samePrincipal=(a:LocalAccountObservation['principal'],b:LocalAccountObservation['principal'])=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
/** The adjacent first-party feature assembler uses this during the trusted
 * synchronous accepted input/pre-WELCOME turn. No generic client callback */
export type SelectedOrdinaryGameUse=Readonly<{
  beforeOwnerWelcome?(actorId:string):void;
  /**
   * Return only a verifier-controlled purpose for one exact already parsed
   * frame. Later real craft/equip integration provides this optional broker;
   * absent means no credit, role action or special capability.
   */
  classifyOwnAction?(raw:unknown):Readonly<{action:string;payload:ActionPayload}>|null;
  applyOwnAction?(actorId:string,action:string,payload:ActionPayload):
    Readonly<{ok:boolean;kind:string;reason?:string;effect?:Readonly<Record<string,unknown>>}>|null;
}>;

export function selectAuthenticOriginalOrdinaryPlay(room:RoomRuntime,accounts:LocalAccountAuthenticator,
    http:LocalAccountHttpController,use?:SelectedOrdinaryGameUse){
  return selectActualOriginalOrdinaryPlay(room,accounts,http,use);
}
export function selectAuthenticOriginalOwn711Play(room:RoomRuntime,accounts:LocalAccountAuthenticator,
    http:LocalAccountHttpController,prepared:PreparedOriginalOwn711Transport){
  const p=own711PreparedPorts.get(prepared);
  if(!p||p.growth||p.bobo||p.accounts!==accounts||p.http!==http)throw Error('Original 711 actual transport preparation unavailable');
  own711PreparedPorts.delete(prepared);
  return selectActualOriginalOrdinaryPlay(room,accounts,http,undefined,p.port);
}
export function selectAuthenticOriginalFirstHuntPlay(room:RoomRuntime,accounts:LocalAccountAuthenticator,
    http:LocalAccountHttpController,prepared:PreparedOriginalOwn711Transport,bridge:OriginalFirstHuntBridge){
  const p=own711PreparedPorts.get(prepared),native=readOriginalFirstHuntBridge(bridge,room);
  if(!p?.growth||!p.path||p.accounts!==accounts||p.http!==http||!native)
    throw Error('Actual selected original first-hunt transport required');
  own711PreparedPorts.delete(prepared);
  return selectActualOriginalOrdinaryPlay(room,accounts,http,undefined,p.port,{route:p.path,native,edition:FIRST_HUNT_EDITION});
}
export function selectAuthenticOriginalMeadowBoboPlay(room:RoomRuntime,accounts:LocalAccountAuthenticator,
    http:LocalAccountHttpController,prepared:PreparedOriginalOwn711Transport,bridge:OriginalMeadowBoboBridge){
  const p=own711PreparedPorts.get(prepared),native=readOriginalMeadowBoboBridge(bridge,room);
  if(!p?.bobo||p.growth||!p.path||p.accounts!==accounts||p.http!==http||!native)
    throw Error('Actual selected original Meadow Bobo transport required');
  own711PreparedPorts.delete(prepared);
  return selectActualOriginalOrdinaryPlay(room,accounts,http,undefined,p.port,{route:p.path,native,edition:MEADOW_BOBO_EDITION});
}
type OrdinaryExtension=
  Readonly<{route:string;edition:typeof FIRST_HUNT_EDITION;native:NonNullable<ReturnType<typeof readOriginalFirstHuntBridge>>}>|
  Readonly<{route:string;edition:typeof MEADOW_BOBO_EDITION;native:NonNullable<ReturnType<typeof readOriginalMeadowBoboBridge>>}>;
function selectActualOriginalOrdinaryPlay(room:RoomRuntime,accounts:LocalAccountAuthenticator,
    http:LocalAccountHttpController,use?:SelectedOrdinaryGameUse,own711Port?:ReturnType<typeof chooseOwnedDirectPlayTransport>,
    growth?:OrdinaryExtension){
  if(!(room instanceof RoomRuntime)||mountedOwnerAdapters.has(room)||!isOriginalLocalAccountAuthenticator(accounts)||
       !isLocalAccountControllerOf(http,accounts))throw Error('Original ordinary selection requires its real mounted account service');
  const mounted=originalOrdinaryPlayWriterRoom(room),claimed=pinOriginalOrdinaryPlayMountedWriter(room);
  const selected711=own711Port!==undefined;
  if(!mounted||!claimed||mounted.writer!==claimed||(claimed.edition===ORIGINAL_OWN_711_FILE_EDITION)!==selected711||
      room.status!=='OPEN'||(!selected711&&(room.members.size!==0||room.state.players.length!==0||mounted.world.playerCount!==0))||
      selected711&&!(room.members.size===0&&room.state.players.length===0&&mounted.world.playerCount===0||
        room.members.size===1&&room.state.players.length===1&&mounted.world.playerCount===1&&room.members.get(claimed.ownerId)?.connected===false)||
      !claimed.current(mounted.raw,'idle'))
    throw Error('Original owned ordinary file/room cannot accept selected direct transport');
  const root=mounted,writer=claimed;
  const assetMode=selected711?readOriginalOwn711NativeAssetMode(root.raw,writer.ownerId,'live',false):null;
  const bobo=growth?.edition===MEADOW_BOBO_EDITION;
  if(selected711&&assetMode===null||(assetMode==='original-first-hunt-growth-v1')!==(growth?.edition===FIRST_HUNT_EDITION)||
     (assetMode==='original-meadow-bobo-v1')!==bobo)
    throw Error('Original 711 native mode and actual transport disagree');
  const acquisition=assetMode==='original-acquisition-v1'||assetMode==='original-first-hunt-growth-v1'||assetMode==='original-meadow-bobo-v1';
  const port=own711Port??chooseOwnedDirectPlayTransport({origin:accounts.origin,path:ORIGINAL_ORDINARY_PLAY_TLS_PATH},accounts,http);
  const configured:SelectedOrdinaryGameUse|undefined=use?Object.freeze({...use}):undefined;
  const byPhysical=new WeakMap<TLSSocket,Accepted>();
  let occupant:Accepted|null=null,busy=false,stopping=false,held=false,own711DrainStarted=false;
  let own711DrainProof:object|null=null;
  const stableRoom=()=>root.room===room&&root.world===room.worldSaveHost&&room.db===root.db&&
    room.id==='play'&&root.writer===writer&&root.world.roomId==='play'&&room.state===root.state&&
    (room.status==='OPEN'||room.status==='SLEEPING');
  function readAccount(session:Accepted['session']){
    const o=accounts.inspectSession(session);
    if(!o||o.session!=='authenticated')return null;
    const c=accounts.readCharacterCustody(writer.identityScope,o.principal);
    const last=c&&accounts.inspectSession(session);
    return c&&last?.session==='authenticated'&&samePrincipal(o.principal,c.principal)&&samePrincipal(o.principal,last.principal)&&
      o.loginGeneration===last.loginGeneration&&o.entitlementRevision===last.entitlementRevision&&
      c.scope===writer.identityScope&&c.actorId===writer.ownerId&&c.role==='owner'&&c.entitled===true&&
      (!selected711||matchesOriginalOwn711WriterBinding(writer,root.raw,c.scope,c.actorId,originalOwn711CustodyDigest(c)))&&stableRoom()&&writer.current(root.raw,'idle')?Object.freeze({o,c}):null;
  }
  const local=(r:Accepted)=>!r.closed&&!held&&!stopping&&occupant===r&&byPhysical.get(r.c)===r&&
    !!r.peer&&r.peer.physical===r.c&&r.peer.session===r.session&&port.ownsLocalPeer(r.peer)&&stableRoom();
  function authorized(r:Accepted){
    if(!local(r))return false;
    const at=readAccount(r.session);
    return !!at&&samePrincipal(at.o.principal,r.observation.principal)&&at.o.loginGeneration===r.observation.loginGeneration&&
      at.o.entitlementRevision===r.observation.entitlementRevision&&at.c.binding===r.custody.binding&&
      at.c.actorId===r.owner&&local(r);
  }
  function sealedRead(r:Accepted,seat:PublishedSeat,onLane:()=>boolean):ActorRead{
    return Object.freeze({writer,current(phase:Phase){
      return onLane()&&r.seat===seat&&seat.writer===writer&&local(r)&&seat.current(phase)&&local(r);
    }});
  }
  function acceptedBefore(c:TLSSocket,s:Accepted['session']){
    if(stopping||held||busy||occupant||byPhysical.has(c)||!stableRoom()||!writer.current(root.raw,'idle'))
      return 'rejected-before-attach' as const;
    try{
      const enrolled=readAccount(s);
      if(!enrolled||occupant||!stableRoom())return 'rejected-before-attach' as const;
      const next:Accepted={c,session:s,owner:writer.ownerId,observation:enrolled.o,custody:enrolled.c,
        rawSeatUse:Symbol('original trusted physical Play seat'),peer:null,seat:null,welcomed:false,closed:false,installed:false,
        ackedSeq:-1,inventorySig:null,terrainKnown:{},terrainPending:[],nextViewAt:0,
        own711:selected711?{epoch:randomBytes(16).toString('hex'),requests:new Map(),pending:null,acquisition,offers:new Map()}:null};
      byPhysical.set(c,next);occupant=next;
      return 'accepted' as const;
    }catch{held=true;return 'unknown' as const;}
  }
  type OwnInventory=NonNullable<ReturnType<RoomRuntime['inventoryOf']>>;
  function sendOwnInventory(r:Accepted,preferred?:OwnInventory):boolean{
    const peer=r.peer,seat=r.seat;
    if(!peer||!seat||!authorized(r)||!seat.current('idle'))return false;
    if(r.own711&&room.inventoryOf!==RoomRuntime.prototype.inventoryOf)return false;
    const inv=preferred??room.inventoryOf(r.owner);
    if(!inv||!Number.isSafeInteger(inv.capacity)||inv.capacity<0||!local(r)||!seat.current('idle'))return false;
    if(r.own711){
      const bag=readOriginalOwn711CanonicalBag(room,r.owner,'idle');
      if(!bag||Object.keys(inv.items).length!==bag.counts.size||[...bag.counts].some(([id,n])=>inv.items[id]!==n)||
          !seat.current('idle'))return false;
    }
    const text=JSON.stringify({t:'inventory',items:inv.items,capacity:inv.capacity,
      ...(inv.names===undefined?{}:{names:inv.names})});
    if(text===r.inventorySig)return true;
    if(!authorized(r)||!seat.current('idle')||!peer.sendText(text))return false;
    r.inventorySig=text;
    return true;
  }
  function loadOwnTerrain(r:Accepted){
    const seat=r.seat;
    if(!seat||!authorized(r)||!seat.current('idle'))return false;
    if(r.terrainPending.length!==0)return true;
    if(r.own711&&room.terrainDeltaFor!==RoomRuntime.prototype.terrainDeltaFor)return false;
    const fresh=room.terrainDeltaFor(r.terrainKnown,r.owner);
    if(fresh.frames.length>2048||!fresh.frames.every(f=>f instanceof Uint8Array&&f.byteLength>0)||
      !authorized(r)||!seat.current('idle'))return false;
    if(fresh.frames.length!==0){
      r.terrainPending=fresh.frames.slice();
      r.terrainKnown=fresh.versions; // belongs only to this concrete C
    }
    return true;
  }
  function streamOwnTerrain(r:Accepted,total:number){
    const peer=r.peer,seat=r.seat;
    if(!peer||!seat||!loadOwnTerrain(r))return false;
    for(let i=0;i<total&&r.terrainPending.length!==0;i++){
      const tile=r.terrainPending[0]!;
      if(!authorized(r)||!seat.current('idle')||!peer.sendBinary(tile))break;
      r.terrainPending.shift();
    }
    return local(r)&&seat.current('idle');
  }
  function invokeOwn711<T>(r:Accepted,kind:Own711Invocation['kind'],arg:unknown,fn:()=>T):T{
    if(!selected711)return fn();
    if(!r.own711||!busy||own711Invocations.has(room)||!authorized(r)||
        kind!=='join'&&(!r.seat||!r.seat.current('idle')))throw Error('Original 711 accepted direct invocation unavailable');
    const p=Object.freeze({room,owner:r.owner,kind,arg,seatUse:r.rawSeatUse,current:(phase:Phase)=>busy&&
      !!r.own711&&local(r)&&writer.current(root.raw,phase)&&(kind==='join'||r.seat?.current(phase)===true)});
    own711Invocations.set(room,p);
    try{return fn();}finally{own711Invocations.delete(room);}
  }
  function sendOwn711Slot(r:Accepted):boolean{
    const o=r.own711,seat=r.seat;
    if(!o||!seat||!authorized(r)||!seat.current('idle'))return false;
    const view=readOriginalOwn711MainhandView(room,r.owner,o.pending===null&&o.requests.size<2048);
    if(!authorized(r)||!seat.current('idle')||
       view.kind==='known'&&(view.frame!==root.world.frame||view.tick!==room.state.meta.tick||
       room.playerState(r.owner)?.weaponId!==view.mainhand))return false;
    const accepting=view.kind==='known'&&o.pending===null&&o.requests.size<2048;
    return r.peer?.sendText(JSON.stringify({t:'own711Mainhand',edition:ORIGINAL_OWN_711_MAINHAND,epoch:o.epoch,accepting,view}))===true;
  }
  /** Read back the actual selected current storage/bag/slot and real owner
   * projection. An opaque offer supplements this proof; it cannot replace it. */
  function own711AcquisitionState(r:Accepted){
    try{
      const o=r.own711,seat=r.seat;
      if(!o?.acquisition||!seat||!authorized(r)||!seat.current('idle')||
        readOriginalOwn711MechanicsMode(root.raw,r.owner,'live',false)!=='original-acquisition-v1'||
        room.pinOriginalOwn711HotBag!==RoomRuntime.prototype.pinOriginalOwn711HotBag||
        room.carryCapacityOf!==RoomRuntime.prototype.carryCapacityOf)return null;
      const cold=readOriginalOwn711CanonicalBag(room,r.owner,'idle'),hot=room.pinOriginalOwn711HotBag(r.owner),
        slot=readOriginalOwn711SlotImage(root.raw,r.owner),view=readOriginalOwn711MainhandView(room,r.owner,false),
        capacity=room.carryCapacityOf(r.owner);
      if(!cold||!hot||!slot||view.kind!=='known'||view.revision!==slot.revision||view.count!==slot.count||
        view.mainhand!==slot.itemId||view.frame!==root.world.frame||view.tick!==room.state.meta.tick||
        cold.count!==slot.count||hot.total!==cold.total||hot.counts.size!==cold.counts.size||
        [...cold.counts].some(([id,n])=>hot.counts.get(id)!==n)||!Number.isSafeInteger(capacity)||capacity<=0||cold.total>capacity||
        room.playerState(r.owner)?.weaponId!==slot.itemId||!hot.current('idle')||!authorized(r)||!seat.current('idle'))return null;
      return Object.freeze({raw:cold.raw,frame:view.frame,tick:view.tick,revision:slot.revision,cold,capacity,
        bag:Object.freeze({items:Object.freeze([...cold.counts].sort(([a],[b])=>a-b)
          .map(([id,n])=>Object.freeze([id,n] as const))),total:cold.total,capacity})});
    }catch{return null;}
  }
  type KnownOwn711Acquisition=NonNullable<ReturnType<typeof own711AcquisitionState>>;
  function nativeOwn711AcquisitionOffers(r:Accepted,state:KnownOwn711Acquisition):readonly OriginalOwn711WorldOffer[]|null{
    const seat=r.seat,world=root.world;
    if(!r.own711?.acquisition||!seat||!authorized(r)||!seat.current('idle')||
       typeof world.readOriginalOwn711AcquisitionOffers!=='function'||
       Object.getPrototypeOf(world).readOriginalOwn711AcquisitionOffers!==world.readOriginalOwn711AcquisitionOffers||
       Object.getPrototypeOf(world).isActualOriginalOwn711WorldGround!==world.isActualOriginalOwn711WorldGround)return null;
    let reading=true;
    const permit=Object.freeze({}),view=sealedRead(r,seat,()=>reading);
    own711AcquisitionReaderScopes.set(permit,Object.freeze({room,actor:r.owner,view}));
    try{
      const found=world.readOriginalOwn711AcquisitionOffers(r.owner,permit),after=own711AcquisitionState(r);
      if(!found||!after||state.raw!==after.raw||state.frame!==after.frame||state.tick!==after.tick||
        state.revision!==after.revision||state.capacity!==after.capacity||!view.current('idle'))return null;
      const absent=world.isActualOriginalOwn711WorldGround(root.raw,r.owner,'idle','absent'),
        dropped=world.isActualOriginalOwn711WorldGround(root.raw,r.owner,'idle','dropped');
      if(absent===dropped||!view.current('idle'))return null;
      return Object.freeze(found.filter(target=>{
        const op=originalOwn711WorkOpOf(target.op);
        return op!==null&&draftOriginalOwn711WorkBatch(op,state.cold,absent?0:1,state.capacity)!==null;
      }));
    }catch{return null;}finally{reading=false;own711AcquisitionReaderScopes.delete(permit);}
  }
  function sendOwn711AcquisitionView(r:Accepted):boolean{
    const o=r.own711;if(!o?.acquisition)return true;
    if(!r.peer||!authorized(r)||!r.seat?.current('idle'))return false;
    const state=own711AcquisitionState(r),accepting=!!state&&o.pending===null&&o.requests.size<2048;
    let view:OriginalOwn711AcquireSnapshot=unavailableOriginalOwn711Acquire(),next=new Map<string,Own711Offer>();
    if(state){
      const native=accepting?nativeOwn711AcquisitionOffers(r,state):[];
      if(native){
        const before=[...o.offers.values()],offers:OriginalOwn711AcquireOffer[]=[];
        for(const target of native){
          const old=before.find(x=>x.target===target&&x.raw===state.raw&&x.capacity===state.capacity&&
            x.revision===state.revision);
          const offer=old?.offer??randomBytes(16).toString('hex');
          if(next.has(offer)||!old&&o.offers.has(offer))return false;
          const at=target.at;
          if(target.op==='gather-pine'){
            if(!at)return false;
            offers.push(Object.freeze({op:target.op,offer,cellX:at.x,cellY:at.y}));
          }else offers.push(Object.freeze({op:target.op,offer}));
          next.set(offer,Object.freeze({offer,target,raw:state.raw,revision:state.revision,capacity:state.capacity}));
        }
        view=Object.freeze({kind:'known',frame:state.frame,tick:state.tick,revision:state.revision,accepting,
          bag:state.bag,offers:Object.freeze(offers)});
      }
    }
    const response=Object.freeze({t:'own711AcquireView' as const,edition:ORIGINAL_OWN_711_MAINHAND,epoch:o.epoch,view});
    if(!isOriginalOwn711AcquireView(response)||!authorized(r)||!r.seat.current('idle')||
        r.peer.sendText(JSON.stringify(response))!==true)return false;
    o.offers=next;return authorized(r)&&r.seat.current('idle');
  }
  function own711AcquisitionResult(c:OriginalOwn711AcquireAct|OriginalOwn711AcquireCheck,
      status:'held'|'not-run'|'committed',receipt:OriginalOwn711AcquireReceipt|null=null):OriginalOwn711AcquireResult{
    const base={t:'own711AcquireResult' as const,edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.epoch,
      ref:c.ref,revision:c.revision,op:c.op,offer:c.offer,attemptEpoch:c.epoch};
    if(status==='committed'&&receipt){
      const result=Object.freeze({...base,status,receipt});
      if(isOriginalOwn711AcquireResult(result))return result;
    }
    return Object.freeze({...base,status:status==='not-run'?'not-run':'held',receipt:null});
  }
  function acquireOwn711(r:Accepted,c:OriginalOwn711AcquireAct):OriginalOwn711AcquireResult{
    const unknown=()=>own711AcquisitionResult(c,'held'),noRun=()=>own711AcquisitionResult(c,'not-run'),o=r.own711;
    const state=own711AcquisitionState(r);
    if(!o?.acquisition||!state||o.pending!==c)return unknown();
    const chosen=o.offers.get(c.offer);
    if(c.revision!==state.revision||!chosen||chosen.target.op!==c.op||chosen.raw!==state.raw||
       chosen.capacity!==state.capacity||chosen.revision!==state.revision)return noRun();
    // A display frame is not a lease. Verify the same opaque native target
    // is still actually offered now; moving while remaining in range is not denied.
    const candidates=nativeOwn711AcquisitionOffers(r,state);
    if(!candidates)return unknown();
    if(!candidates.includes(chosen.target))return noRun();
    const input=c as ActionPayload&OriginalOwn711AcquireAct;
    return scopedOwn711Action(r,input,ORIGINAL_OWN_711_ACQUIRE_ACTION,()=>{
      const accepted=pinOriginalOrdinaryActorAction(room,input,r.owner,ORIGINAL_OWN_711_ACQUIRE_ACTION);
      if(!accepted||accepted.writer!==writer||own711AcquisitionOfferScopes.has(input))return unknown();
      own711AcquisitionOfferScopes.set(input,Object.freeze({room,actor:r.owner,view:accepted,target:chosen.target}));
      try{
        const prepared=prepareOriginalOwn711WorkAssetCheckpoint(room,r.owner,input);
        if(!prepared)return unknown();
        if(prepared.kind==='refused')return noRun();
        const checkpoint=prepared.checkpoint,image=room.readOriginalOwn711AssetInput(r.owner,undefined,checkpoint);
        if(!image||!accepted.current('idle')){holdOriginalOwn711WorkCheckpoint(checkpoint,room,r.owner);return unknown();}
        try{
          const saved=root.world.saveLedgerTrackToDb(root.db,'play',Date.now(),image,undefined,checkpoint);
          if(saved.ledgerSaved!==1||saved.ledgerSkipped!==0||saved.snapshotsSaved!==1||!accepted.current('idle')){
            holdOriginalOwn711WorkCheckpoint(checkpoint,room,r.owner);writer.holdUnknown();return unknown();
          }
        }catch{
          // Native known rollback/refusal is the only way out of an entered
          // save. An uncertain effect owns its immutable original request.
          if(takeOriginalOwn711WorkRefusal(checkpoint,room,r.owner))return noRun();
          holdOriginalOwn711WorkCheckpoint(checkpoint,room,r.owner);return unknown();
        }
        const after=own711AcquisitionState(r);
        if(!after||!accepted.current('idle')){writer.holdUnknown();return unknown();}
        const receipt=takeOriginalOwn711WorkCommit(checkpoint,room,r.owner,input);
        if(!receipt||receipt.frame!==after.frame||receipt.tick!==after.tick||
           receipt.afterRevision!==after.revision||receipt.afterTotal!==after.cold.total||
           receipt.afterCount!==after.cold.count||!accepted.current('idle')){writer.holdUnknown();return unknown();}
        return own711AcquisitionResult(c,'committed',receipt);
      }finally{own711AcquisitionOfferScopes.delete(input);}
    });
  }

  function withFirstHuntTurn<T>(r:Accepted,readOnly:boolean,fn:(proof:object)=>T,needSlot=true):T|null{
    const seat=r.seat,o=r.own711;
    if(!growth||!seat||!o||!authorized(r)||!seat.current('idle')||(!readOnly&&!busy))return null;
    const slot=needSlot?pinOriginalOwn711SeatedSlot(room,r.owner):null;
    if(needSlot&&!slot)return null;
    let lane=true,invoked=false;
    const epoch=o.epoch;
    const samePhysical=(phase:Phase)=>{
      if(!lane||(!busy&&!readOnly)||r.own711!==o||r.seat!==seat||o.epoch!==epoch||
         !local(r)||!seat.current(phase)||!writer.current(root.raw,phase)||
         !(bobo?readOriginalMeadowBoboGrowthIdentity:readOriginalFirstHuntGrowthIdentity)(root.raw,r.owner,'live',phase==='active'))return false;
      const ob=accounts.inspectSession(r.session),cust=ob?.session==='authenticated'&&accounts.readCharacterCustody(writer.identityScope,ob.principal);
      return !!cust&&!!ob&&ob.session==='authenticated'&&samePrincipal(ob.principal,r.observation.principal)&&
        ob.loginGeneration===r.observation.loginGeneration&&ob.entitlementRevision===r.observation.entitlementRevision&&
        samePrincipal(cust.principal,ob.principal)&&cust.actorId===r.owner&&cust.scope===writer.identityScope&&
        cust.role==='owner'&&cust.entitled===true&&cust.binding===r.custody.binding&&local(r)&&seat.current(phase);
    };
    const turn:GrowthActorTurn=Object.freeze({room,ownerId:r.owner,epoch,current:samePhysical,
      readStrikeSlot(phase){
        const image=samePhysical(phase)?slot?.read(phase)?.image:null;
        return image?Object.freeze({itemId:image.itemId,revision:image.revision,count:image.count}):null;
      },
      invokeBasic(op,context,carrier){
        if(readOnly||invoked||!carrier||!busy||!samePhysical('active')||own711Invocations.has(room)||
           context.room!==room||context.ownerId!==r.owner||context.epoch!==epoch||context.actionRef!==op.id||
           !context.current('active')||room.applyAttack!==RoomRuntime.prototype.applyAttack)return null;
        const image=slot?.read('active')?.image;
        if(!image||image.itemId!==711||image.revision!==op.revision||image.count<1)return null;
        invoked=true;
        const call=Object.freeze({room,owner:r.owner,kind:'basic' as const,arg:op.mobId,seatUse:r.rawSeatUse,growth:context,
          current:(phase:Phase)=>phase==='active'&&context.current('active')&&samePhysical('active')});
        own711Invocations.set(room,call);
        try{return RoomRuntime.prototype.applyAttack.call(room,r.owner,0,op.mobId,false,carrier);}
        finally{own711Invocations.delete(room);}
      },
    });
    const token=Object.freeze({});
    firstHuntTurns.set(token,turn);try{return fn(token);}finally{lane=false;firstHuntTurns.delete(token);}
  }
  function sendGrowthView(r:Accepted):boolean{
    if(!growth)return true;
    const result=withFirstHuntTurn(r,true,proof=>growth.native.view(proof,r.own711!.epoch));
    return result===null||local(r)&&r.peer?.sendText(JSON.stringify(result))===true;
  }
  function publishWelcome(r:Accepted){
    const peer=r.peer;if(!peer||r.welcomed||r.seat||busy||!authorized(r))return;
    const prior=room.members.get(r.owner);
    if(prior?.connected)return;
    busy=true;
    try{
      // A known preexisting offline OWNER may resume its original visit only
      // after the prior C was physically closed and positively re-read.
      if(r.own711&&(room.join!==RoomRuntime.prototype.join||room.issueJoinToken!==RoomRuntime.prototype.issueJoinToken))
        throw Error('Original 711 actual owner join method unavailable');
      const result=invokeOwn711(r,'join',null,()=>room.join({userId:r.owner,requireToken:true,token:room.issueJoinToken(r.owner)}));
      const member=room.members.get(r.owner);
      if(!result.ok||!member){
        if(member!==prior||member?.connected||!writer.current(root.raw,'idle')){held=true;writer.holdUnknown();}
        return;
      }
      r.installed=true;
      const seat=room.pinOriginalOrdinaryPlayOwnerMember(r.owner,member);
      if(!seat||!authorized(r)){held=true;writer.holdUnknown();return;}
      r.seat=seat;
      let joining=true;
      const v=sealedRead(r,seat,()=>joining);
      pendingSeatRead.set(room,Object.freeze({actor:r.owner,view:v}));
      try{
        if(r.own711){
          if(result.resumed!==true){
            if(r.own711.acquisition){
              if(room.prepareOriginalOwn711StarterAssetInput!==RoomRuntime.prototype.prepareOriginalOwn711StarterAssetInput)
                throw Error('Original 711 selected starter source changed');
              const seed=room.prepareOriginalOwn711StarterAssetInput(r.owner);
              const checkpoint=seed&&prepareOriginalOwn711StarterAssetCheckpoint(room,r.owner,seed.permit,seed.capacity,seed.grantedAt);
              const image=checkpoint&&room.readOriginalOwn711AssetInput(r.owner,undefined,checkpoint);
              if(!seed||!checkpoint||!image||!v.current('idle'))throw Error('Original 711 actual initial starter native checkpoint unavailable');
              const saved=root.world.saveLedgerTrackToDb(root.db,'play',seed.grantedAt,image,undefined,checkpoint);
              if(saved.ledgerSaved!==1||saved.ledgerSkipped!==0||saved.snapshotsSaved!==1||!v.current('idle')||
                 !own711AcquisitionState(r))throw Error('Original 711 initial actual starter and hot publish unconfirmed');
            }else{
              const input=room.readOriginalOwn711AssetInput(r.owner),checkpoint=prepareOriginalOwn711InitialAssetCheckpoint(room,r.owner);
              if(!input||!checkpoint||!v.current('idle'))throw Error('Original 711 actual initial empty native checkpoint unavailable');
              const saved=root.world.saveLedgerTrackToDb(root.db,'play',Date.now(),input,undefined,checkpoint);
              if(saved.ledgerSaved!==1||saved.ledgerSkipped!==0||saved.snapshotsSaved!==1||!v.current('idle'))
                throw Error('Original 711 initial canonical empty native commit unconfirmed');
            }
          }
          if(!room.projectOriginalOwn711AcceptedPlayer(r.owner)||readOriginalOwn711MainhandView(room,r.owner,false).kind!=='known')
            throw Error('Original 711 first actual owner slot/current bag unavailable');
        }else configured?.beforeOwnerWelcome?.(r.owner);
      }finally{joining=false;pendingSeatRead.delete(room);}
      if(!authorized(r)||!seat.current('idle')||r.own711?.acquisition&&!own711AcquisitionState(r)){
        held=true;writer.holdUnknown();return;
      }
      if(r.own711&&(room.joinSnapshotFor!==RoomRuntime.prototype.joinSnapshotFor||room.inventoryOf!==RoomRuntime.prototype.inventoryOf))
        throw Error('Original 711 actual first native owner projection changed');
      const first=room.joinSnapshotFor(r.owner),inventory=room.inventoryOf(r.owner);
      const welcome=JSON.stringify({t:'welcome',playerId:r.owner,roomId:room.id,protocolVersion:PROTOCOL_VERSION,
        contentClaim:'v1-unverified',resumed:result.resumed===true,collision:room.terrainCollisionOn()===true,
        ...(r.own711?{own711Mainhand:{edition:ORIGINAL_OWN_711_MAINHAND,epoch:r.own711.epoch}}:{}),
        ...(r.own711?.acquisition?{own711Acquire:{edition:ORIGINAL_OWN_711_MAINHAND,epoch:r.own711.epoch}}:{}),
        ...(growth&&r.own711?{firstHunt:{edition:growth.edition,epoch:r.own711.epoch}}:{})});
      // No sword capability is emitted by this base actor consumer. Do not
      // emit a partial known-unavailable WELCOME for a missing native view.
      if(first.byteLength===0||!inventory||!loadOwnTerrain(r)||r.terrainPending.length===0||
          !seat.current('idle')||!authorized(r)||!peer.sendText(welcome)||
          !seat.current('idle')||!local(r)||!peer.sendBinary(withOriginalWsAckedSeq(first,r.ackedSeq))||
          !sendOwnInventory(r,inventory)||r.own711&&!sendOwn711Slot(r)||!sendOwn711AcquisitionView(r)||!streamOwnTerrain(r,TERRAIN_JOIN_BURST_FRAMES)){
        port.closePeer(peer);return;
      }
      r.nextViewAt=Date.now()+TERRAIN_RESEND_MIN_INTERVAL_MS;
      r.welcomed=true;
      if(!sendGrowthView(r))port.closePeer(peer);
    }catch{held=true;writer.holdUnknown();}
    finally{busy=false;}
  }
  const requestFingerprint=(c:Own711Request)=>JSON.stringify([c.t,c.edition,c.epoch,c.ref,c.revision,
    c.t==='own711BasicAttack'?c.mobId:c.op,...(c.t==='own711AcquireAct'?[c.offer]:[])]);
  function scopedOwn711Action<T>(r:Accepted,input:ActionPayload,action:string,fn:()=>T):T{
    const seat=r.seat;
    if(!seat||!busy||!r.own711||actionRead.has(input)||!authorized(r)||!seat.current('idle'))
      throw Error('Original 711 exact accepted command unavailable');
    let processing=true;
    const view=sealedRead(r,seat,()=>processing);
    actionRead.set(input,Object.freeze({room,actor:r.owner,action,view}));
    try{return fn();}finally{processing=false;actionRead.delete(input);}
  }
  function own711Held(c:Own711Request|Own711Check):Own711Result{
    if(c.t==='own711AcquireAct'||c.t==='own711AcquireCheck')return own711AcquisitionResult(c,'held');
    const attemptEpoch='attemptEpoch' in c?c.attemptEpoch:c.epoch;
    return 'op' in c?Object.freeze({t:'own711MainhandResult',edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.epoch,
      ref:c.ref,attemptEpoch,op:c.op,revision:c.revision,status:'held',view:unavailableOriginalOwn711Mainhand(),receipt:null}):
      Object.freeze({t:'own711BasicAttackResult',edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.epoch,
        ref:c.ref,attemptEpoch,revision:c.revision,mobId:c.mobId,status:'held',report:null,reason:null,settled:null});
  }
  function basicOwn711(r:Accepted,c:OriginalOwn711BasicAttack):OriginalOwn711BasicResult{
    const base={t:'own711BasicAttackResult' as const,edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.epoch,
      attemptEpoch:c.epoch,ref:c.ref,revision:c.revision,mobId:c.mobId};
    const unknown=()=>own711Held(c) as OriginalOwn711BasicResult;
    const view=readOriginalOwn711MainhandView(room,r.owner,false),seat=r.seat;
    if(view.kind!=='known'||!seat||!authorized(r)||!seat.current('idle'))return unknown();
    if(view.revision!==c.revision)return Object.freeze({...base,status:'not-run',report:null,reason:'WORLD_REJECTED',settled:false});
    const tick=room.state.meta.tick,frame=root.world.frame,prior=room.lastAttackReport;
    if(room.applyAttack!==RoomRuntime.prototype.applyAttack)return unknown();
    const verdict=scopedOwn711Action(r,c as ActionPayload,ORIGINAL_OWN_711_BASIC_ATTACK,()=>
      invokeOwn711(r,'basic',c.mobId,()=>RoomRuntime.prototype.applyAttack.call(room,r.owner,0,c.mobId,false)));
    if(room.applyAttack!==RoomRuntime.prototype.applyAttack||!authorized(r)||!seat.current('idle')||tick!==room.state.meta.tick||frame!==root.world.frame)return unknown();
    const after=readOriginalOwn711MainhandView(room,r.owner,false);
    if(after.kind!=='known'||after.revision!==view.revision||after.mainhand!==view.mainhand||after.count!==view.count)return unknown();
    const a=room.lastAttackReport,settled=room.lastAttackSettled;
    if(a&&a!==prior&&a.playerId===r.owner&&a.mobId===c.mobId&&a.tick===tick&&a.useSkill===false&&typeof settled==='boolean'){
      const out=Object.freeze({...base,status:'report' as const,report:Object.freeze({...a,useSkill:false as const}),reason:null,settled});
      return isOriginalOwn711BasicResult(out)?out:unknown();
    }
    const reason=room.lastAttackRejection;
    if(verdict.allowed===false&&a===null&&settled===false&&(reason==='RATE'||reason==='WORLD_REJECTED'))
      return Object.freeze({...base,status:'not-run',report:null,reason,settled:false});
    return unknown();
  }
  function requestFromCheck(c:Own711Check):Own711Request{
    if(c.t==='own711AcquireCheck')return {t:'own711AcquireAct',edition:ORIGINAL_OWN_711_MAINHAND,
      epoch:c.attemptEpoch,ref:c.ref,op:c.op,revision:c.revision,offer:c.offer};
    if(c.t==='own711MainhandCheck')return {t:'own711MainhandAct',edition:ORIGINAL_OWN_711_MAINHAND,
      epoch:c.attemptEpoch,ref:c.ref,op:c.op,revision:c.revision};
    return {t:'own711BasicAttack',edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.attemptEpoch,ref:c.ref,revision:c.revision,mobId:c.mobId};
  }
  /** A full, immutable per-real-C accepted ref map is a positive no-entry
   * fence, not a missing native receipt. Every accepted ACT below records
   * its exact ref BEFORE any native operation; no entry is ever evicted.
   * This exact current epoch/ref therefore cannot have entered on this C
   * once the fixed cap is reached. Unknown native view remains held. */
  function own711FullRefDenial(r:Accepted,c:Own711Request):Own711Result{
    const o=r.own711,seat=r.seat,unknown=()=>own711Held(c);
    const current=()=>!!o&&!!seat&&o.epoch===c.epoch&&o.requests.size===2048&&!o.requests.has(c.ref)&&o.pending===null&&
      authorized(r)&&seat.current('idle');
    if(!current())return unknown();
    if(c.t==='own711AcquireAct')return o?.acquisition&&own711AcquisitionState(r)&&current()?own711AcquisitionResult(c,'not-run'):unknown();
    const view=readOriginalOwn711MainhandView(room,r.owner,false);
    if(view.kind!=='known'||!current())return unknown();
    if(c.t==='own711MainhandAct'){
      const result=Object.freeze({t:'own711MainhandResult' as const,edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.epoch,
        attemptEpoch:c.epoch,ref:c.ref,revision:c.revision,op:c.op,status:'not-run' as const,view,receipt:null});
      return isOriginalOwn711MainhandResult(result)&&current()?result:unknown();
    }
    const result=Object.freeze({t:'own711BasicAttackResult' as const,edition:ORIGINAL_OWN_711_MAINHAND,epoch:c.epoch,
      attemptEpoch:c.epoch,ref:c.ref,revision:c.revision,mobId:c.mobId,status:'not-run' as const,report:null,
      reason:'WORLD_REJECTED' as const,settled:false});
    return isOriginalOwn711BasicResult(result)&&current()?result:unknown();
  }
  function own711Action(r:Accepted,msg:Record<string,unknown>){
    const o=r.own711,seat=r.seat;
    if(!o||!seat||!authorized(r)||!seat.current('idle'))return;
    const gear=isOriginalOwn711MainhandAct(msg),basic=!growth&&isOriginalOwn711BasicAttack(msg),
      gcheck=isOriginalOwn711MainhandCheck(msg),bcheck=!growth&&isOriginalOwn711BasicAttackCheck(msg),
      acq=o.acquisition&&isOriginalOwn711AcquireAct(msg),acheck=o.acquisition&&isOriginalOwn711AcquireCheck(msg);
    if(!gear&&!basic&&!gcheck&&!bcheck&&!acq&&!acheck||msg.epoch!==o.epoch)return;
    // Runtime validators above verify this actual JSON-parsed immutable object,
    // never a replacement payload with coordinates, IDs, bonus or a second op.
    if(gear||basic||acq){
      if(growth?.edition===MEADOW_BOBO_EDITION&&!growth.native.ownsOriginalWoodControls())return;
      const c=Object.freeze(msg) as unknown as Own711Request;
      if(o.pending||o.requests.has(c.ref))return;
      if(o.requests.size>=2048){
        let denied:Own711Result=own711Held(c);
        try{denied=own711FullRefDenial(r,c);}catch{/* No original native entry. */}
        if(local(r))r.peer?.sendText(JSON.stringify(denied));return;
      }
      o.requests.set(c.ref,Object.freeze({request:c,result:null}));
      o.pending=c;
      let result:Own711Result=own711Held(c);
      try{
        result=c.t==='own711MainhandAct'?
          scopedOwn711Action(r,c as ActionPayload,ORIGINAL_OWN_711_MAINHAND_ACTION,()=>
            applyOriginalOwn711Mainhand(room,r.owner,c as ActionPayload&OriginalOwn711MainhandAct))??result:
          c.t==='own711BasicAttack'?basicOwn711(r,c):acquireOwn711(r,c);
        const valid=c.t==='own711MainhandAct'?isOriginalOwn711MainhandResult(result):
          c.t==='own711BasicAttack'?isOriginalOwn711BasicResult(result):isOriginalOwn711AcquireResult(result);
        if(!valid||!authorized(r)||!seat.current('idle'))result=own711Held(c);
        if(result.status!=='held'){
          o.requests.set(c.ref,Object.freeze({request:c,result}));o.pending=null;
          if(result.t==='own711AcquireResult'&&result.status==='committed')o.offers.clear();
        }
      }catch{result=own711Held(c);/* Actual possible old invocation remains held, never replay. */}
      if(local(r))r.peer?.sendText(JSON.stringify(result));
      return;
    }
    const c=Object.freeze(msg) as unknown as Own711Check;
    const prior=requestFromCheck(c),cached=o.requests.get(prior.ref);
    const exactCache=!!cached&&requestFingerprint(cached.request)===requestFingerprint(prior);
    if(o.pending&&requestFingerprint(o.pending)!==requestFingerprint(prior))return;
    let result:Own711Result=own711Held(c);
    try{
      if(c.t==='own711MainhandCheck'){
        const native=scopedOwn711Action(r,c as ActionPayload,ORIGINAL_OWN_711_MAINHAND_CHECK,()=>
          checkOriginalOwn711Mainhand(room,r.owner,c as ActionPayload&OriginalOwn711MainhandCheck));
        if(native&&isOriginalOwn711MainhandResult(native)&&native.status==='historical')result=native;
        else if(exactCache&&c.attemptEpoch===o.epoch&&cached?.result?.t==='own711MainhandResult'&&cached.result.status==='not-run'){
          const view=readOriginalOwn711MainhandView(room,r.owner,false);
          const candidate=Object.freeze({...cached.result,epoch:c.epoch,view});
          if(isOriginalOwn711MainhandResult(candidate))result=candidate;
        }else if(c.attemptEpoch===o.epoch&&result.status==='held'&&o.requests.size===2048&&!o.requests.has(prior.ref))
          result=own711FullRefDenial(r,prior);
      }else if(c.t==='own711AcquireCheck'){
        if(exactCache&&c.attemptEpoch===o.epoch&&cached?.result?.t==='own711AcquireResult'){
          result=scopedOwn711Action(r,c as ActionPayload,ORIGINAL_OWN_711_ACQUIRE_CHECK,()=>cached.result!);
        }else if(c.attemptEpoch===o.epoch&&o.requests.size===2048&&!o.requests.has(prior.ref))
          result=own711FullRefDenial(r,prior);
      }else if(exactCache&&c.attemptEpoch===o.epoch&&cached?.result?.t==='own711BasicAttackResult'){
        result=scopedOwn711Action(r,c as ActionPayload,ORIGINAL_OWN_711_BASIC_ATTACK_CHECK,()=>cached.result!);
      }else if(c.attemptEpoch===o.epoch&&o.requests.size===2048&&!o.requests.has(prior.ref))
        result=own711FullRefDenial(r,prior);
      if(!authorized(r)||!seat.current('idle')||!(c.t==='own711MainhandCheck'?isOriginalOwn711MainhandResult(result):
          c.t==='own711BasicAttackCheck'?isOriginalOwn711BasicResult(result):isOriginalOwn711AcquireResult(result)))result=own711Held(c);
      if(o.pending&&result.status!=='held'&&requestFingerprint(o.pending)===requestFingerprint(prior)){
        o.requests.set(prior.ref,Object.freeze({request:o.pending,result}));o.pending=null;
      }
    }catch{result=own711Held(c);/* Pure CHECK did not run a native action or clear uncertainty. */}
    if(local(r))r.peer?.sendText(JSON.stringify(result));
  }
  function action(registered:Accepted,frame:unknown){
    const seat=registered.seat;
    if(!seat||busy||!registered.welcomed||!authorized(registered)||!seat.current('idle'))return;
    busy=true;
    try{
      const msg=frame!==null&&typeof frame==='object'&&Object.getPrototypeOf(frame)===Object.prototype?
        frame as Record<string,unknown>:null;
      if(!msg)return;
      if(growth&&registered.own711&&(msg.t==='growth-act'||msg.t==='growth-check')){
        if(registered.own711.pending)return;
        const out=withFirstHuntTurn(registered,false,proof=>growth.native.action(proof,registered.own711!.epoch,msg));
        if(out&&local(registered)&&seat.current('idle'))registered.peer?.sendText(JSON.stringify(out));
        return;
      }
      if(growth?.native.blocked())return;
      if(msg.t==='move'){
        const move=parseMoveIntent(msg);
        if(move.ok&&authorized(registered)&&seat.current('idle')){
          if(registered.own711&&(registered.own711.pending||room.applyMove!==RoomRuntime.prototype.applyMove||
              readOriginalOwn711MainhandView(room,registered.owner,false).kind!=='known'))return;
          let intent=move.intent;
          if(growth){
            if(Object.hasOwn(msg,'speedMul'))return; // no browser speed authority on the new route
            const mul=withFirstHuntTurn(registered,true,proof=>growth.native.moveScale(proof,registered.own711!.epoch),false);
            if(mul===null||!Number.isFinite(mul)||mul<1||!authorized(registered)||!seat.current('idle'))return;
            intent=Object.freeze({...intent,speedMul:mul});
          }
          const result=invokeOwn711(registered,'move',intent,()=>room.applyMove(registered.owner,intent,registered.rawSeatUse));
          if(local(registered)&&seat.current('idle')){
            if(result.allowed===false)
              registered.peer?.sendText(JSON.stringify({t:'reject',kind:'MOVE',code:result.worldRejected?'WORLD_REJECTED':'AC_REJECTED',
                seq:move.intent.seq,corrected:result.corrected??null}));
            if(isValidAckedSeq(move.intent.seq)&&move.intent.seq>=0&&move.intent.seq>registered.ackedSeq)
              registered.ackedSeq=move.intent.seq;
          }
        }
        return;
      }
      if(registered.own711){own711Action(registered,msg);return;}
      const verified=configured?.classifyOwnAction?.(frame);
      if(!verified||!configured?.applyOwnAction||!verified.payload||typeof verified.payload!=='object'||
          actionRead.has(verified.payload)||!authorized(registered)||!seat.current('idle'))return;
      let handling=true;
      const view=sealedRead(registered,seat,()=>handling);
      actionRead.set(verified.payload,Object.freeze({room,actor:registered.owner,action:verified.action,view}));
      let result:ReturnType<NonNullable<SelectedOrdinaryGameUse['applyOwnAction']>>=null;
      try{result=configured.applyOwnAction(registered.owner,verified.action,verified.payload);}
      finally{handling=false;actionRead.delete(verified.payload);}
      if(result&&typeof result.ok==='boolean'&&typeof result.kind==='string'&&local(registered)&&seat.current('idle')){
        registered.peer?.sendText(JSON.stringify({t:'actionResult',action:verified.action,ok:result.ok,
          kind:result.kind,...(typeof result.reason==='string'?{reason:result.reason}:{}),
          ...(result.effect?{effect:result.effect}:{})}));
        sendOwnInventory(registered);
      }
    }catch{/* Existing feature scope may preserve its own unknown disposition. */}
    finally{busy=false;}
  }
  function text(peer:OwnedDirectPlayPeer,s:string){
    const r=byPhysical.get(peer.physical);
    if(!r||r.peer!==peer||!local(r))return;
    let data:unknown;try{data=JSON.parse(s);}catch{return;}
    if(!r.welcomed){
      // The selected new browser sends only this intent. A legacy named
      // identity/token payload is not a compatibility login or a fallback.
      if(exact(data,['t'])&&data.t==='hello')publishWelcome(r);
      return;
    }
    action(r,data);
  }
  function nativeClosed(c:TLSSocket,peer:OwnedDirectPlayPeer|null){
    // A genuinely rejected native close is an application-level frame
    // stop too, not only a carrier stop. Retain its old member and root.
    const holdOwnClosed=()=>{held=true;return false;};
    const r=byPhysical.get(c);
    if(!r||r.c!==c||!c.destroyed||occupant!==r||r.peer!==peer)return holdOwnClosed();
    r.closed=true;
    if(busy||held||r.own711?.pending||growth?.native.blocked())return holdOwnClosed();
    busy=true;
    try{
      const seat=r.seat;
      if(seat){
        const sameClosedC=()=>r.closed&&c.destroyed&&byPhysical.get(c)===r&&occupant===r&&r.seat===seat;
        if(!sameClosedC()||!seat.current('idle'))return holdOwnClosed();
        if(selected711)own711NativeClose.set(room,Object.freeze({actor:r.owner,member:seat.member,closed:sameClosedC}));
        let disconnected=false;
        try{disconnected=selected711?(room.recordOriginalOrdinaryOwnedPeerDisconnect===RoomRuntime.prototype.recordOriginalOrdinaryOwnedPeerDisconnect&&
          RoomRuntime.prototype.recordOriginalOrdinaryOwnedPeerDisconnect.call(room,r.owner,seat.member,sameClosedC)):
          room.recordOriginalOrdinaryOwnedPeerDisconnect(r.owner,seat.member,sameClosedC);}
        finally{if(selected711)own711NativeClose.delete(room);}
        if(!disconnected||!seat.current('idle',false)||!sameClosedC())return holdOwnClosed();
      }else if(r.installed||room.members.get(r.owner)?.connected)return holdOwnClosed();
      byPhysical.delete(c);occupant=null;return true;
    }catch{writer.holdUnknown();held=true;return false;}
    finally{busy=false;}
  }
  if(!port.bindConsumer({
    acceptedBefore101(p){
      return port.acceptedOpening(p.request)===p?acceptedBefore(p.connection,p.session):'rejected-before-attach';
    },
    onNativePeer(peer){
      const r=byPhysical.get(peer.physical);
      if(!r||r.peer||r.session!==peer.session||occupant!==r||!port.ownsCurrentPeer(peer))return false;
      r.peer=peer;
      if(!authorized(r))return false;
      const helloDeadline=setTimeout(()=>{
        if(r.peer===peer&&!r.closed&&!r.welcomed&&occupant===r)port.closePeer(peer);
      },6000);
      helloDeadline.unref();
      return true;
    },
    onNativeText:text,
    onNativeBinary(peer,bytes){
      const u=classifyUplink(bytes);
      if(u.kind==='text')try{text(peer,new TextDecoder('utf-8',{fatal:true}).decode(u.payload));}catch{/* drop invalid */}
    },
    observeNativeClosed:nativeClosed,
  }))throw Error('Original ordinary game cannot bind its real selected direct WS peer');
  mountedOwnerAdapters.add(room);
  function canBeginOriginalOwn711TerminalDrain(){
    if(!selected711||stopping||held||busy||occupant?.own711?.pending||growth?.native.blocked()||
        growth&&!growth.native.safeTown()||!stableRoom()||
        !writer.current(root.raw,'idle')||room.members.size!==1||root.world.playerCount!==1||
        room.canBeginOriginalOwn711TerminalPlayer!==RoomRuntime.prototype.canBeginOriginalOwn711TerminalPlayer||
        !RoomRuntime.prototype.canBeginOriginalOwn711TerminalPlayer.call(room))return false;
    const m=room.members.get(writer.ownerId),body=root.world.physics.bodies.get(writer.ownerId),
      vital=root.world.vitalsOf(writer.ownerId);
    return !!m&&!!body&&body.id===writer.ownerId&&!!vital&&!vital.downed&&body.state==='NORMAL'&&body.z===0&&body.vz===0&&
      root.world.fluid.inBounds(Math.floor(body.x),Math.floor(body.y))&&root.world.fluid.amountAt(Math.floor(body.x),Math.floor(body.y))===0&&
      root.world.physics.groundZAt(body.x,body.y)===0&&!root.world.physics.isBlockedAt(body.x,body.y,body.radius)&&
      (occupant?occupant.welcomed&&authorized(occupant)&&!!occupant.seat&&occupant.seat.current('idle'):!m.connected)&&
      writer.current(root.raw,'idle');
  }
  function beginOriginalOwn711TerminalDrain(){
    if(!canBeginOriginalOwn711TerminalDrain())return false;
    own711DrainStarted=true;stopping=true;port.stopThisTransport();return true;
  }
  function readOriginalOwn711TerminalDrain():object|null{
    if(!selected711||!own711DrainStarted||!stopping||held||busy||occupant!==null||!stableRoom()||
       !writer.current(root.raw,'idle')||room.members.get(writer.ownerId)?.connected!==false)return null;
    if(own711DrainProof&&isActualOriginalOwn711TerminalDrain(room,root.raw,own711DrainProof,'idle'))return own711DrainProof;
    const native=port.proveEmptyAfterPhysicalDrain();
    if(!native||!port.ownsCurrentDrain(native))return null;
    const current=(phase:'idle'|'active'|'terminal')=>{
      try{return own711DrainStarted&&stopping&&!held&&!busy&&occupant===null&&stableRoom()&&port.ownsCurrentDrain(native)&&
        room.members.size===1&&room.members.get(writer.ownerId)?.connected===false&&root.world.playerCount===1&&
        (phase==='terminal'?isOriginalOwn711TerminalRaw(root.raw,writer.ownerId,false):writer.current(root.raw,phase));}
      catch{return false;}
    };
    if(!current('idle'))return null;
    const proof=Object.freeze({});own711TerminalDrains.set(proof,Object.freeze({room,raw:root.raw,current}));
    own711DrainProof=proof;return proof;
  }
  return Object.freeze({
    path:growth?.route??ORIGINAL_ORDINARY_PLAY_TLS_PATH,
    onUpgrade:(req:IncomingMessage,c:Duplex,head:Buffer)=>port.onUpgrade(req,c,head),
    advanceOriginalRoom(){
      if(stopping||held||busy||growth?.native.blocked()||!port.intakeCurrent()||!stableRoom()||!writer.schedulerIdle())return false;
      port.reviewAuthenticatedPeers();
      if(stopping||held||busy||!port.intakeCurrent())return false;
      const before=occupant;
      if(before?.peer&&!authorized(before)){
        port.closePeer(before.peer);return false;
      }
      if(room.status==='OPEN'){
        if(selected711&&(!before?.own711||!before.welcomed||before.own711.pending))return !before?.own711?.pending;
        if(selected711&&before&&readOriginalOwn711MainhandView(room,before.owner,false).kind!=='known')return false;
        busy=true;
        try{
          if(selected711&&before){
            if(room.step!==RoomRuntime.prototype.step){held=true;writer.holdUnknown();return false;}
            const frame=root.world.frame,tick=room.state.meta.tick;
            invokeOwn711(before,'frame',null,()=>room.step(null));
            if(root.world.frame!==frame+1||room.state.meta.tick!==tick+1){held=true;writer.holdUnknown();return false;}
          }else room.step(null);
        }finally{busy=false;}
      }
      if(stopping||held||!port.intakeCurrent())return false;
      const r=occupant;
      if(!r||!r.peer)return true;
      if(!authorized(r)){port.closePeer(r.peer);return true;}
      if(!r.welcomed||!r.seat||!r.seat.current('idle'))return true;
      if(r.own711&&room.snapshotFor!==RoomRuntime.prototype.snapshotFor)return false;
      const snapshot=room.snapshotFor(r.owner);
      if(snapshot.byteLength>0&&local(r)&&r.seat.current('idle')){
        const sent=r.peer.sendBinary(withOriginalWsAckedSeq(snapshot,r.ackedSeq));
        if(r.own711&&sent&&(!sendOwnInventory(r)||!sendOwn711Slot(r)||!sendOwn711AcquisitionView(r)))return false;
      }
      const now=Date.now();
      if(Number.isSafeInteger(now)&&now>=r.nextViewAt&&local(r)&&r.seat.current('idle')){
        r.nextViewAt=now+TERRAIN_RESEND_MIN_INTERVAL_MS;
        sendOwnInventory(r);
        streamOwnTerrain(r,TERRAIN_FRAMES_PER_WINDOW);
        if(!sendGrowthView(r))return false;
      }
      return true;
    },
    canBeginOriginalOwn711TerminalDrain,beginOriginalOwn711TerminalDrain,readOriginalOwn711TerminalDrain,
    stopInput(){
      if(selected711){beginOriginalOwn711TerminalDrain();return;}
      stopping=true;port.stopThisTransport();
    },
    // This attests physical transport drainage, not the last World/player
    // checkpoint, actor settlement, or permission to close the file.
    readPhysicalDrain(){return !held&&occupant===null?port.proveEmptyAfterPhysicalDrain():null;},
  });
}

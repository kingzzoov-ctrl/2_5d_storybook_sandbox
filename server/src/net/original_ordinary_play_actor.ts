/** Explicit genuine selected ordinary owner seat with in-process action pins.
 * No default room, login route, HTTPS listener, deployment or user identity
 * derived from any game payload. */
import { RoomRuntime,type MemberSession,type ActionPayload } from './room.ts';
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
};
type Scoped=Readonly<{room:RoomRuntime;actor:string;action:string;view:ActorRead}>;
const actionRead=new WeakMap<object,Scoped>(),pendingSeatRead=new WeakMap<RoomRuntime,Readonly<{actor:string;view:ActorRead}>>();
const mountedOwnerAdapters=new WeakSet<RoomRuntime>();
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
  if(!(room instanceof RoomRuntime)||mountedOwnerAdapters.has(room)||!isOriginalLocalAccountAuthenticator(accounts)||
       !isLocalAccountControllerOf(http,accounts))throw Error('Original ordinary selection requires its real mounted account service');
  const mounted=originalOrdinaryPlayWriterRoom(room),claimed=pinOriginalOrdinaryPlayMountedWriter(room);
  if(!mounted||!claimed||mounted.writer!==claimed||room.status!=='OPEN'||room.members.size||
      room.state.players.length||mounted.world.playerCount!==0||!claimed.current(mounted.raw,'idle'))
    throw Error('Original owned ordinary file/room cannot accept selected direct transport');
  const root=mounted,writer=claimed;
  const port=chooseOwnedDirectPlayTransport({origin:accounts.origin,path:ORIGINAL_ORDINARY_PLAY_TLS_PATH},accounts,http);
  const configured:SelectedOrdinaryGameUse|undefined=use?Object.freeze({...use}):undefined;
  const byPhysical=new WeakMap<TLSSocket,Accepted>();
  let occupant:Accepted|null=null,busy=false,stopping=false,held=false;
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
      stableRoom()&&writer.current(root.raw,'idle')?Object.freeze({o,c}):null;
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
        ackedSeq:-1,inventorySig:null,terrainKnown:{},terrainPending:[],nextViewAt:0};
      byPhysical.set(c,next);occupant=next;
      return 'accepted' as const;
    }catch{held=true;return 'unknown' as const;}
  }
  type OwnInventory=NonNullable<ReturnType<RoomRuntime['inventoryOf']>>;
  function sendOwnInventory(r:Accepted,preferred?:OwnInventory):boolean{
    const peer=r.peer,seat=r.seat;
    if(!peer||!seat||!authorized(r)||!seat.current('idle'))return false;
    const inv=preferred??room.inventoryOf(r.owner);
    if(!inv||!Number.isSafeInteger(inv.capacity)||inv.capacity<0||!local(r)||!seat.current('idle'))return false;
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
  function publishWelcome(r:Accepted){
    const peer=r.peer;if(!peer||r.welcomed||r.seat||busy||!authorized(r))return;
    const prior=room.members.get(r.owner);
    if(prior?.connected)return;
    busy=true;
    try{
      // A known preexisting offline OWNER may resume its original visit only
      // after the prior C was physically closed and positively re-read.
      const result=room.join({userId:r.owner,requireToken:true,token:room.issueJoinToken(r.owner)});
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
      try{configured?.beforeOwnerWelcome?.(r.owner);}
      finally{joining=false;pendingSeatRead.delete(room);}
      if(!authorized(r)||!seat.current('idle')){held=true;writer.holdUnknown();return;}
      const first=room.joinSnapshotFor(r.owner),inventory=room.inventoryOf(r.owner);
      const welcome=JSON.stringify({t:'welcome',playerId:r.owner,roomId:room.id,protocolVersion:PROTOCOL_VERSION,
        contentClaim:'v1-unverified',resumed:result.resumed===true,collision:room.terrainCollisionOn()===true});
      // No sword capability is emitted by this base actor consumer. Do not
      // emit a partial known-unavailable WELCOME for a missing native view.
      if(first.byteLength===0||!inventory||!loadOwnTerrain(r)||r.terrainPending.length===0||
          !seat.current('idle')||!authorized(r)||!peer.sendText(welcome)||
          !seat.current('idle')||!local(r)||!peer.sendBinary(withOriginalWsAckedSeq(first,r.ackedSeq))||
          !sendOwnInventory(r,inventory)||!streamOwnTerrain(r,TERRAIN_JOIN_BURST_FRAMES)){
        port.closePeer(peer);return;
      }
      r.nextViewAt=Date.now()+TERRAIN_RESEND_MIN_INTERVAL_MS;
      r.welcomed=true;
    }catch{held=true;writer.holdUnknown();}
    finally{busy=false;}
  }
  function action(registered:Accepted,frame:unknown){
    const seat=registered.seat;
    if(!seat||busy||!registered.welcomed||!authorized(registered)||!seat.current('idle'))return;
    busy=true;
    try{
      const msg=frame!==null&&typeof frame==='object'&&Object.getPrototypeOf(frame)===Object.prototype?
        frame as Record<string,unknown>:null;
      if(!msg)return;
      if(msg.t==='move'){
        const move=parseMoveIntent(msg);
        if(move.ok&&authorized(registered)&&seat.current('idle')){
          const result=room.applyMove(registered.owner,move.intent,registered.rawSeatUse);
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
    if(busy||held)return holdOwnClosed();
    busy=true;
    try{
      const seat=r.seat;
      if(seat){
        const sameClosedC=()=>r.closed&&c.destroyed&&byPhysical.get(c)===r&&occupant===r&&r.seat===seat;
        if(!sameClosedC()||!seat.current('idle')||
            !room.recordOriginalOrdinaryOwnedPeerDisconnect(r.owner,seat.member,sameClosedC)||
            !seat.current('idle',false)||!sameClosedC())return holdOwnClosed();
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
  return Object.freeze({
    path:ORIGINAL_ORDINARY_PLAY_TLS_PATH,
    onUpgrade:(req:IncomingMessage,c:Duplex,head:Buffer)=>port.onUpgrade(req,c,head),
    advanceOriginalRoom(){
      if(stopping||held||busy||!port.intakeCurrent()||!stableRoom()||!writer.schedulerIdle())return false;
      port.reviewAuthenticatedPeers();
      if(stopping||held||busy||!port.intakeCurrent())return false;
      const before=occupant;
      if(before?.peer&&!authorized(before)){
        port.closePeer(before.peer);return false;
      }
      if(room.status==='OPEN'){
        busy=true;
        try{room.step(null);}finally{busy=false;}
      }
      if(stopping||held||!port.intakeCurrent())return false;
      const r=occupant;
      if(!r||!r.peer)return true;
      if(!authorized(r)){port.closePeer(r.peer);return true;}
      if(!r.welcomed||!r.seat||!r.seat.current('idle'))return true;
      const snapshot=room.snapshotFor(r.owner);
      if(snapshot.byteLength>0&&local(r)&&r.seat.current('idle'))
        r.peer.sendBinary(withOriginalWsAckedSeq(snapshot,r.ackedSeq));
      const now=Date.now();
      if(Number.isSafeInteger(now)&&now>=r.nextViewAt&&local(r)&&r.seat.current('idle')){
        r.nextViewAt=now+TERRAIN_RESEND_MIN_INTERVAL_MS;
        sendOwnInventory(r);
        streamOwnTerrain(r,TERRAIN_FRAMES_PER_WINDOW);
      }
      return true;
    },
    stopInput(){
      stopping=true;port.stopThisTransport();
    },
    // This attests physical transport drainage, not the last World/player
    // checkpoint, actor settlement, or permission to close the file.
    readPhysicalDrain(){return !held&&occupant===null?port.proveEmptyAfterPhysicalDrain():null;},
  });
}

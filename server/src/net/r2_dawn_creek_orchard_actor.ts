/** Explicit @5 actor and transport. The nominal selected File is the only
 * writer and settles the true current visit; transport never claims arrival
 * merely because a socket closes or a new actor can be observed. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import { BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_MS } from '../../../shared/types/physics.ts';
import { EntityKind,StateFlagIndex } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession }
  from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalDawnCreekOrchardOwner } from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import { readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import type { selectOriginalDawnTwoWaterlinesFile } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  readDawnCreekOrchardRoomRoot,readDawnCreekOrchardRoot,readOriginalDawnCreekOrchardFile,type DawnCreekOrchardRoot,
} from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import {
  nextDawnCreekOrchardCrossing,parseDawnCreekOrchardCrossingAction,projectDawnCreekOrchardCrossingReceipt,
  type DawnCreekOrchardCrossingAction,type DawnCreekOrchardCrossingActionName,type DawnCreekOrchardVisit,
  type DawnCreekOrchardCrossingReceipt,type DawnCreekOrchardRegion,
} from '../db/r2_dawn_creek_orchard_crossing_journal.ts';
import type { DawnWestRoundtripEndpoint } from '../db/r2_dawn_west_roundtrip_journal.ts';
import { RoomRole,RoomStatus,observePlayerLedger,loadPlayerEquipmentState,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY } from '../db/repo.ts';
import { canDawnCreekOrchardMove,pinDawnCreekOrchardNativeCrossing } from '../sim/r2_dawn_creek_orchard_native.ts';
import { advanceDawnCreekOrchardNativeFrame,dawnCreekOrchardWork,readDawnCreekOrchardWorkOffers,
  readDawnCreekOrchardNativeBeaverCommand } from '../sim/r2_dawn_creek_orchard_work.ts';
import { parseCreekOrchardChapterCommand,type CreekOrchardChapterAction } from '../quests/r2_dawn_creek_orchard_chapter.ts';
import { advanceDawnCreekOrchardIncumbentFrame } from '../npc/r2_dawn_two_waterline_office.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime,type TrustedVisitLanding } from './room.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayDrain,type OwnedDirectPlayPeer }
  from './original_owned_direct_ws.ts';

export type DawnCreekOrchardSelected=Awaited<ReturnType<typeof selectOriginalDawnTwoWaterlinesFile>>;
type Selected=DawnCreekOrchardSelected;
type RoomScope=NonNullable<ReturnType<typeof readDawnCreekOrchardRoomRoot>>;
type TransferOutcome='committed'|'historical'|'not-run'|'unknown';
type TransferResult=Readonly<{status:'committed'|'historical';receipt:ReturnType<typeof projectDawnCreekOrchardCrossingReceipt>}|
  {status:'not-run'|'unknown'}>;
type Direction='north'|'east'|'south'|'west';
const directions=Object.freeze({north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const);
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&!Object.is(x,-0);
const frame=(x:unknown):x is number=>whole(x)&&x<=0xffffffff;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const digest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const normal=StateFlagIndex[BodyState.NORMAL];
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const profile='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const profileKeys=profile.split(',');
const rejected=Object.freeze({status:'not-run' as const});
const uncertain=Object.freeze({status:'unknown' as const});
const positive=(status:'committed'|'historical',r:DawnCreekOrchardCrossingReceipt):TransferResult=>
  Object.freeze({status,receipt:projectDawnCreekOrchardCrossingReceipt(r)});
const actionNames=['depart-west','depart-north','return-north','return-west'] as const;
type NativeBeaverAction='native-beaver-pick'|'native-beaver-deposit'|'native-beaver-home';
const internalBeaverAction=(a:unknown):a is NativeBeaverAction=>a==='native-beaver-pick'||a==='native-beaver-deposit'||a==='native-beaver-home';
const available=(v:RoomScope,a:DawnCreekOrchardCrossingActionName)=>
  !!nextDawnCreekOrchardCrossing(v.journal,a)&&v.prior!==null&&
  ((a!=='depart-north'&&a!=='return-north')||v.chapter!==null);
function readProfile(root:DawnCreekOrchardRoot,v:RoomScope,room:RoomRuntime,world:WorldSim,raw:SqlConnection){
  const actor=v.ownerId;
  if(!v.current()||v.room!==room||v.world!==world||v.raw!==raw)return null;
  const users=raw.all('SELECT '+profile+' FROM main.users LIMIT 2',[]),u=users[0],
    members=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players WHERE room_id=? LIMIT 2',[room.id]),m=members[0],
    gear=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),g=gear[0],
    rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 4',[]),r=rooms.find(x=>x.id===room.id);
  if(users.length!==1||u?.id!==actor||members.length!==1||m?.user_id!==actor||m.room_id!==room.id||
     m.role!==RoomRole.OWNER||!whole(m.joined_at)||!whole(m.last_seen_at)||m.last_seen_at<m.joined_at||
     !(m.snapshot_blob instanceof Uint8Array)||m.snapshot_blob.length===0||m.snapshot_blob.length>65536||
     gear.length!==1||g?.user_id!==actor||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
     rooms.length!==3||!rooms.every(x=>x.owner_id===actor&&x.status===RoomStatus.CLOSED&&frame(x.world_tick))||
     !Object.values(v.rooms).every(x=>rooms.some(y=>y.id===x.room.id))||
     !r||r.world_tick!==v.frame||v.tick!==v.frame||u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||
     !whole(u.max_hp)||u.max_hp<u.hp||!finite(u.pos_x)||!finite(u.pos_y)||u.pos_z!==0||
     !whole(u.dir)||u.dir>3||u.state_flag!==0||u.carrying_entity_id!==null||
     u.weapon_id!==0&&u.weapon_id!==null||u.held_item_id!==0&&u.held_item_id!==null||
     u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||u.talent_json!=='[]'||u.inventory_json!==emptyLedger||
     !canDawnCreekOrchardMove(root,raw,world,u.pos_x,u.pos_y))return null;
  const bag=observePlayerLedger(v.db,actor),equipment=loadPlayerEquipmentState(v.db,actor),p=decodePacket(m.snapshot_blob);
  if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||
     equipment.corrupt||equipment.equipment.length!==0||p.op!==PacketOp.FULL||p.tick!==v.tick||
     p.ackedSeq!==-1||p.bytesConsumed!==m.snapshot_blob.length||p.removed.length!==0)return null;
  const roomsIn=p.upserts.filter(e=>e.kind===EntityKind.ROOM),people=p.upserts.filter(e=>e.kind===EntityKind.PLAYER),a=people[0];
  const wildlife=p.upserts.filter(e=>e.kind===EntityKind.WILDLIFE);
  // The protected beaver is a scene projection only. Its authentic route and
  // custody are separately restored by the native chapter world. Never use
  // this historical FULL row to mint or reactivate a beaver or move permit.
  if(p.upserts.length!==2+wildlife.length||
     wildlife.length>(v.region==='creek'?1:0)||wildlife.some(w=>
       w.id!=='mob_beaver#r2-creek-protected-adult'||w.fields.mobId!=='mob_beaver'||w.fields.tameOwnerId!==''||
       typeof w.fields.x!=='number'||w.fields.x<0||w.fields.x>=96||
       typeof w.fields.y!=='number'||w.fields.y<0||w.fields.y>=72||
       typeof w.fields.z!=='number'||w.fields.z< -1||w.fields.z>3||
       !whole(w.fields.hp)||w.fields.hp===0||!whole(w.fields.maxHp)||w.fields.hp>w.fields.maxHp)||
     roomsIn.length!==1||roomsIn[0]?.id!==room.id||people.length!==1||
     !a||a.id!==actor||a.fields.x!==dequantizePos(quantizePos(u.pos_x))||
     a.fields.y!==dequantizePos(quantizePos(u.pos_y))||a.fields.z!==0||a.fields.hp!==u.hp||
     a.fields.maxHp!==u.max_hp||a.fields.level!==1||a.fields.dir!==u.dir||
     a.fields.weaponId!==0||a.fields.heldItemId!==0||a.fields.stateFlag!==normal||!v.current())return null;
  const bytes=Buffer.from(m.snapshot_blob),image=JSON.stringify([
    'dawn-creek-orchard-native-v6-owner@1',v.worldSaveId,v.saveEpoch,v.installation,room.id,v.terrainEpochRef,
    v.region,v.visit,v.tick,profileKeys.map(k=>u[k]),m.joined_at,m.last_seen_at,
    bytes.toString('base64'),g.equipment_json,g.saved_at,
  ]);
  return Object.freeze({frame:v.tick,x:u.pos_x,y:u.pos_y,dir:u.dir,hp:u.hp,maxHp:u.max_hp,seenAt:m.last_seen_at,bytes,image,digest:digest(image)});
}
function readBody(root:DawnCreekOrchardRoot,v:RoomScope,room:RoomRuntime,world:WorldSim){
  const p=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(room,root,world),body=p?.body,
    owner=v.ownerId,row=room.playerState(owner),hp=world.vitalsOf(owner),all=world.exportPlayerSnapshots(),one=all[0],
    bag=room.exportPlayerLedgers().get(owner);
  if(!p?.current()||!body||body.radius!==RADIUS_PLAYER||body.state!==BodyState.NORMAL||body.z!==0||
     body.vz!==0||body.carriedBy!==null||body.carrying!==null||!row||row.stateFlag!==normal||
     row.weaponId!==0||row.heldItemId!==0||row.carryingEntityId!==''||row.aiWeaponRecipeHash!==''||
     !hp||hp.downed!==false||!whole(hp.hp)||hp.hp===0||!whole(hp.maxHp)||hp.hp>hp.maxHp||
     all.length!==1||one?.userId!==owner||one.level!==1||one.exp!==0||one.x!==body.x||one.y!==body.y||one.z!==0||
     one.hp!==hp.hp||row.maxHp!==hp.maxHp||one.talent?.length!==0||one.equipment?.length!==0||
     (one.heldItemId??0)!==0||(world.weaponOf(owner)??0)!==0||!bag||bag.total!==0||bag.counts.size!==0||
     Object.keys(bag.quests??{}).length!==0||(bag.mainline??0)!==0||(bag.witness?.length??0)!==0||
     !canDawnCreekOrchardMove(root,v.raw,world,body.x,body.y))return null;
  return Object.freeze({...p,dir:row.dir,hp:hp.hp,maxHp:hp.maxHp});
}
function endpoint(root:DawnCreekOrchardRoot,v:RoomScope,room:RoomRuntime,world:WorldSim,raw:SqlConnection):DawnWestRoundtripEndpoint|null{
  const before=readBody(root,v,room,world);
  if(!before?.current()||!RoomRuntime.prototype.checkpointDawnCreekOrchardActor.call(room,root,world))return null;
  const p=readProfile(root,v,room,world,raw),after=readBody(root,v,room,world);
  if(!p||!after?.current()||!before.current()||after.body!==before.body||before.bodyRef!==after.bodyRef||
     p.x!==after.body.x||p.y!==after.body.y||p.dir!==after.dir||p.hp!==after.hp||p.maxHp!==after.maxHp||
     p.frame!==before.frame||p.frame!==after.frame||p.seenAt<v.nowMs||!v.current())return null;
  return Object.freeze({roomId:room.id,terrainEpochRef:v.terrainEpochRef,frame:p.frame,tick:p.frame,
    bodyRef:before.bodyRef,profileDigest:p.digest});
}

export function captureDawnCreekOrchardPlayer(root:DawnCreekOrchardRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection):string|null{
  try{
    const v=readDawnCreekOrchardRoomRoot(root,'capture',room,world,raw,'active');
    if(!v)return null;
    const e=endpoint(root,v,room,world,raw),p=readProfile(root,v,room,world,raw);
    return e&&p&&e.profileDigest===p.digest&&v.current()?p.image:null;
  }catch{return null;}
}
export function resumeDawnCreekOrchardPlayer(root:DawnCreekOrchardRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection,sealed:string):boolean{
  try{
    const v=readDawnCreekOrchardRoomRoot(root,'resume',room,world,raw,'active');
    if(!v||v.journal.active.visit!==v.visit||v.writerGeneration!==v.visit||
       v.journal.active.region!==v.region||room!==v.rooms[v.region].room)return false;
    const saved=readProfile(root,v,room,world,raw);
    if(!saved||saved.image!==sealed||world.frame!==saved.frame)return false;
    const stable=()=>v.current()&&readProfile(root,v,room,world,raw)?.image===sealed;
    const landing:TrustedVisitLanding=Object.freeze({actorId:v.ownerId,profileRoom:room.id,x:saved.x,y:saved.y,check:stable});
    if(!stable()||!RoomRuntime.prototype.joinDawnCreekOrchardSelected.call(room,root,world,landing,
      {tick:saved.frame,snapshot:saved.bytes}).ok)return false;
    const live=readBody(root,v,room,world);
    return !!live&&live.body.x===saved.x&&live.body.y===saved.y&&live.dir===saved.dir&&live.hp===saved.hp&&
      live.maxHp===saved.maxHp&&live.frame===saved.frame&&live.current()&&stable()&&
      room.lastStartingInventory?.verdict==='SKIPPED'&&room.lastStartingInventory.total===0;
  }catch{return false;}
}

const handleBrand:unique symbol=Symbol('actual Dawn Creek Orchard native game connection');
export type DawnCreekOrchardHandle=Readonly<{[handleBrand]:true}>;
type Direct=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type Opening=NonNullable<ReturnType<Direct['acceptedOpening']>>;
type LiveLink={opening:Opening;peer:OwnedDirectPlayPeer|null;handle:DawnCreekOrchardHandle|null;
  epoch:string;visit:DawnCreekOrchardVisit;region:DawnCreekOrchardRegion;admitted:boolean;retired:boolean;closeRequested:boolean;lastAt:number|null};
const genuineActors=new WeakMap<object,Readonly<{selected:Selected;drained(proof:OwnedDirectPlayDrain):boolean}>>();
export function ownsDawnCreekOrchardActorTransport(selected:Selected,actor:object,proof:OwnedDirectPlayDrain):boolean{
  const v=genuineActors.get(actor);
  return !!v&&v.selected===selected&&v.drained(proof);
}

type ActorOperation='pin'|'move'|'cross'|'lookup'|'chapter'|'chapter-read'|'ecology';
const nativeTurnProofs=new WeakMap<()=>boolean,
  Readonly<{file:Selected['file'];op:ActorOperation;seatRef:string;current:()=>boolean}>>();
/** Lease observation, not a setter. A new C/H receives an unrelated
 * seatRef, so an old in-visit beaver loan cannot become current on reconnect. */
export function readDawnCreekOrchardActorTurn(verify:()=>boolean,file:Selected['file'],op:ActorOperation){
  const v=nativeTurnProofs.get(verify);
  return !!v&&v.file===file&&v.op===op&&v.current()?Object.freeze({seatRef:v.seatRef,current:v.current}):null;
}
/** A File callback must carry a genuine exact C/S/H witness issued by
 * this actual transport instance. Structural () => true is not authority. */
export function ownsDawnCreekOrchardActorTurn(verify:()=>boolean,file:Selected['file'],op:ActorOperation):boolean{
  return readDawnCreekOrchardActorTurn(verify,file,op)!==null;
}

export function prepareDawnCreekOrchardActor(selected:Selected,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    route:Readonly<{origin:string;path:string}>){
  const routeAccess=selected.creekOrchard;
  if(!routeAccess||readOriginalDawnCreekOrchardFile(selected.file)!==routeAccess||
     !isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Actual selected Dawn Creek Orchard file required');
  const journey=routeAccess;
  const journeyOwner=journey.owner,observedOwner=readOriginalDawnCreekOrchardOwner(journeyOwner);
  if(!observedOwner||!observedOwner.uses(accounts,controller)||observedOwner.origin!==route.origin)
    throw Error('Actual existing owner custody required');
  const initial=observedOwner;
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller),raw=selected.raw;
  const physicallyRetiredOrigins=new WeakSet<OwnedDirectPlayPeer>();
  let link:LiveLink|null=null,held=false,heldAttempt:DawnCreekOrchardCrossingAction|null=null,
    working=false,seenPhysicalClose=false,selectedSession:LocalAuthSession|null=null;
  const sameOwner=(s:LocalAuthSession)=>readOriginalDawnCreekOrchardOwner(journeyOwner)===initial&&initial.current()&&
    initial.observeSameSession(s)!==null&&(selectedSession===null||selectedSession===s);
  const truePeer=(l:LiveLink)=>link===l&&l.peer!==null&&l.peer.physical===l.opening.connection&&
    l.peer.session===l.opening.session&&transport.ownsCurrentPeer(l.peer)&&sameOwner(l.opening.session)&&transport.ownsCurrentPeer(l.peer);
  const scoped=<T>(l:LiveLink,op:ActorOperation,allowed:()=>boolean,apply:(current:()=>boolean)=>T):T=>{
    const current=()=>truePeer(l)&&allowed();
    nativeTurnProofs.set(current,Object.freeze({file:selected.file,op,seatRef:l.epoch,current}));
    try{return apply(current);}finally{nativeTurnProofs.delete(current);}
  };
  const sameVisit=(l:LiveLink)=>{const s=journey.read();return s?.visit===l.visit&&s.region===l.region;};
  const match=(h:DawnCreekOrchardHandle)=>link?.handle===h&&truePeer(link)?link:null;
  const readOnlyCurrent=(h:DawnCreekOrchardHandle)=>match(h)!==null;
  const writable=(h:DawnCreekOrchardHandle)=>{
    const l=match(h);
    if(!l||!l.admitted||l.retired||held||working)return false;
    try{return sameVisit(l)&&truePeer(l);}
    catch{return false;}
  };
  function acceptedBefore101(o:Opening):'accepted'|'rejected-before-attach'|'unknown'{
    if(held||working||link!==null||o.verifiedOrigin!==route.origin||
       o.issuer!==accounts.issuer||o.clientAudience!==accounts.audience||o.request.socket!==o.connection||
       transport.acceptedOpening(o.request)!==o||!sameOwner(o.session))return 'rejected-before-attach';
    const state=journey.read();
    if(!state||transport.acceptedOpening(o.request)!==o||!sameOwner(o.session))return 'rejected-before-attach';
    link={opening:o,peer:null,handle:null,epoch:randomUUID(),visit:state.visit,region:state.region,admitted:false,
      retired:false,closeRequested:false,lastAt:null};
    return 'accepted';
  }
  function onNativePeer(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||l.peer!==null||l.opening.connection!==peer.physical||peer.session!==l.opening.session)return false;
    l.peer=peer;
    return !held&&!working&&truePeer(l)&&sameVisit(l);
  }
  function bindPeer(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||l.peer!==peer||l.handle!==null||l.retired||held||working||!truePeer(l))return null;
    // The installed exact origin can genuinely be unadmitted. This is a
    // provisional transport H, never write/offer/arrival authority. Only
    // the actual old origin admission lane can produce its first body.
    if(!sameVisit(l)||!truePeer(l))return null;
    const handle=Object.freeze({[handleBrand]:true as const});
    selectedSession=peer.session;l.handle=handle;
    return Object.freeze({handle,epoch:l.epoch,visit:l.visit,region:l.region});
  }
  function confirmAdmitted(h:DawnCreekOrchardHandle):boolean{
    const l=match(h);
    if(!l||l.retired||held||working)return false;
    const checked=scoped(l,'pin',()=>!held&&!working&&!l.retired,proof=>journey.readTurn('pin',proof,root=>{
      const v=readDawnCreekOrchardRoot(root,raw,'idle');
      return v?.visit===l.visit&&v.region===l.region&&!!RoomRuntime.prototype.pinDawnCreekOrchardActor.call(v.room,root,v.world)?.current()&&
        v.current()&&truePeer(l);
    }));
    if(checked!==true||!truePeer(l)||!sameVisit(l))return false;
    l.admitted=true;return true;
  }
  function observeClosed(c:TLSSocket,peer:OwnedDirectPlayPeer|null):boolean{
    const l=link;
    if(!l||l.opening.connection!==c||!c.destroyed||
       (l.peer!==peer&&!(l.peer===null&&peer?.physical===c&&peer.session===l.opening.session)))return false;
    if(working)held=true;
    // A physical socket can die without proving that the native writer
    // reached a known visit. Preserve both the hold and this exact C/H.
    if(held)return false;
    if(l.handle!==null&&l.admitted){
      seenPhysicalClose=true;
      if(l.visit===0&&l.retired&&!held&&peer)physicallyRetiredOrigins.add(peer);
    }
    link=null;
    return true; // actual C retires; this is not a writer release or save
  }
  function view(h:DawnCreekOrchardHandle){
    const l=match(h);
    if(!l||!l.admitted||l.retired||!sameOwner(l.opening.session))return null;
    return scoped(l,'pin',()=>!l.retired,proof=>journey.readTurn('pin',proof,root=>{
      const v=readDawnCreekOrchardRoot(root,raw,'idle');
      if(!v||v.visit!==l.visit)return null;
      const p=readBody(root,v,v.room,v.world);
      if(!p?.current()||v.region!==l.region)return null;
      const operations=held||working?[]:actionNames.filter(a=>available(v,a)&&
        pinDawnCreekOrchardNativeCrossing(root,raw,'idle',a)?.current()===true);
      return v.current()&&p.current()&&truePeer(l)?Object.freeze({
        visit:l.visit,region:l.region,
        frame:p.frame,x:p.body.x,y:p.body.y,dir:p.dir,hp:p.hp,
        operations:Object.freeze(operations),move:!held&&!working,
        crossings:Object.freeze(v.journal.receipts.map(projectDawnCreekOrchardCrossingReceipt)),
        held:heldAttempt,
      }):null;
    }));
  }
  /** A protected adult's actual waypoint may complete inside one native
   * frame. Before any next body movement, boundary action or close can
   * succeed, persist that same observed waypoint on the one selected File.
   * The client never names this command, ref, or action. */
  function sealNativeBeaverFrame(l:LiveLink,before:Readonly<{
    body:object;bodyRef:string;frame:number;room:RoomRuntime;world:WorldSim;
  }>):boolean{
    if(l.region!=='creek'||l.visit!==1)return true;
    const allowed=()=>working&&truePeer(l)&&!held&&!l.retired&&l.admitted;
    if(held||working||l.retired||!l.admitted||!truePeer(l))return false;
    working=true;
    try{
      const pending=scoped(l,'chapter-read',allowed,proof=>journey.readTurn('chapter-read',proof,root=>{
        const v=readDawnCreekOrchardRoot(root,raw,'idle');
        if(!v||v.visit!==1||v.region!=='creek'||v.seatRef!==l.epoch||
           v.room!==before.room||v.world!==before.world||v.frame!==before.frame+1)return null;
        const p=readBody(root,v,v.room,v.world);
        if(!p?.current()||p.body!==before.body||p.bodyRef!==before.bodyRef||p.frame!==v.frame)return null;
        const fact=readDawnCreekOrchardNativeBeaverCommand(root,raw);
        return fact&&p.current()&&v.current()&&allowed()?fact:null;
      }));
      if(!pending||!allowed())return false;
      if(pending.status==='none')return true;
      const command=pending.command;
      if(pending.status!=='ready'||!internalBeaverAction(command.action)||
         command.attemptEpoch!==l.epoch||command.ref===l.epoch)return false;
      const outcome=scoped(l,'ecology',allowed,
        proof=>journey.runChapter(command,proof,dawnCreekOrchardWork(raw,command)));
      // A positive previous journal row is not proof that a new actual
      // waypoint has been durably settled. Require this native-only turn's
      // positive commit and same actual proof; any other result remains held.
      return outcome.status==='native-committed'&&outcome.ref===command.ref&&
        outcome.attemptEpoch===command.attemptEpoch&&allowed();
    }catch{return false;}
    finally{working=false;}
  }
  function move(h:DawnCreekOrchardHandle,dir:Direction):boolean{
    const l=match(h);
    if(!l||!writable(h)||!Object.hasOwn(directions,dir))return false;
    const allowed=()=>truePeer(l)&&!l.retired&&!held&&!working;
    const started=scoped(l,'move',allowed,proof=>journey.readTurn('move',proof,root=>{
      const v=readDawnCreekOrchardRoot(root,raw,'idle');
      if(!v||v.visit!==l.visit)return null;
      const p=readBody(root,v,v.room,v.world),now=v.room.clock.nowMs();
      if(!p?.current()||!whole(now)||l.lastAt!==null&&now-l.lastAt<TICK_MS)return null;
      const {body}=p,[dx,dy]=directions[dir],sx=body.x,sy=body.y,d=BASE_MOVE_SPEED*TICK_MS/1000,x=sx+dx*d,y=sy+dy*d;
      if(!canDawnCreekOrchardMove(root,raw,v.world,x,y)||!canDawnCreekOrchardMove(root,raw,v.world,(x+sx)/2,(y+sy)/2)||!allowed())return null;
      const advance=()=>RoomRuntime.prototype.advanceDawnCreekOrchardSelected.call(v.room,root,v.world);
      const movedFrame=v.region==='dawn'&&v.visit>0?advanceDawnCreekOrchardIncumbentFrame(root,v.room,v.world,raw,advance):
        v.region==='creek'?advanceDawnCreekOrchardNativeFrame(root,raw,v.world,advance):advance();
      if(!movedFrame){held=true;return null;}
      l.lastAt=now;
      return Object.freeze({body,frame:p.frame,bodyRef:p.bodyRef,room:v.room,world:v.world,sx,sy,x,y,d});
    }));
    if(!started)return false;
    if(!sealNativeBeaverFrame(l,started)){held=true;return false;}
    const result=scoped(l,'move',allowed,proof=>journey.readTurn('move',proof,root=>{
      const v=readDawnCreekOrchardRoot(root,raw,'idle');
      if(!v||v.room!==started.room||v.world!==started.world||v.visit!==l.visit)return null;
      const p=readBody(root,v,v.room,v.world);
      if(!p?.current()||p.frame!==started.frame+1||p.body!==started.body||p.bodyRef!==started.bodyRef||
         p.body.x!==started.sx||p.body.y!==started.sy||!allowed())return null;
      const moved=RoomRuntime.prototype.moveDawnCreekOrchardSelected.call(v.room,root,v.world,
        {tick:p.frame,x:started.x,y:started.y,z:0,speedMul:1});
      if(!p.current()||!allowed()||Math.hypot(p.body.x-started.sx,p.body.y-started.sy)>started.d+1e-6||
         !canDawnCreekOrchardMove(root,raw,v.world,(p.body.x+started.sx)/2,(p.body.y+started.sy)/2)||
         !canDawnCreekOrchardMove(root,raw,v.world,p.body.x,p.body.y))return null;
      return moved.allowed;
    }));
    if(typeof result!=='boolean'){held=true;return false;}
    return result;
  }

  function check(h:DawnCreekOrchardHandle,input:unknown):TransferResult{
    const l=match(h),action=parseDawnCreekOrchardCrossingAction(input);
    if(!l||!l.admitted||!action)return uncertain;
    try{
      const got=scoped(l,'lookup',()=>sameOwner(l.opening.session),proof=>journey.lookupRequest(action,proof));
      return got?positive('historical',got):uncertain;
    }catch{return uncertain;}
  }
  function cross(h:DawnCreekOrchardHandle,input:unknown):TransferResult{
    const l=match(h),action=parseDawnCreekOrchardCrossingAction(input);
    if(!l||!action||action.attemptEpoch!==l.epoch)return uncertain;
    const prior=check(h,action);
    if(prior.status==='historical')return prior;
    if(!l.admitted||l.retired||held||working)return uncertain;
    const holdUnknown=()=>{held=true;heldAttempt=action;return uncertain;};
    if(!writable(h))return holdUnknown();
    const checkable=scoped(l,'pin',()=>l.admitted&&!l.retired&&!held&&!working,proof=>journey.readTurn('pin',proof,root=>{
      const v=readDawnCreekOrchardRoot(root,raw,'idle');
      if(!v||v.visit!==l.visit||!v.current()||!truePeer(l))return null;
      const p=available(v,action.action)?pinDawnCreekOrchardNativeCrossing(root,raw,'idle',action.action):null;
      return !!p?.current();
    }));
    if(checkable===false)return rejected;
    if(checkable!==true)return holdUnknown();
    let outcome:TransferOutcome='unknown';
    const accepted:{receipt:DawnCreekOrchardCrossingReceipt|null}={receipt:null};
    working=true;
    const current=()=>working&&truePeer(l)&&!l.retired&&!held;
    try{
      outcome=scoped(l,'cross',current,proof=>journey.runCross(action,proof,(sourceRoot,targetRoot,commit,captureSettlement,beginStage)=>{
        const before=readDawnCreekOrchardRoot(sourceRoot,raw,'active'),
          target=readDawnCreekOrchardRoot(targetRoot,raw,'active'),
          witness=pinDawnCreekOrchardNativeCrossing(sourceRoot,raw,'active',action.action),
          edge=before?nextDawnCreekOrchardCrossing(before.journal,action.action):null;
        if(!before||!target||!edge||!available(before,action.action)||before.visit!==l.visit||before.region!==l.region||
           edge.fromVisit!==before.visit||edge.fromRegion!==before.region||edge.toVisit!==target.visit||edge.toRegion!==target.region||
           before.prior===null||before.journal!==target.journal||before.journal.active.visit!==l.visit||before.journal.active.region!==l.region||
           before.writerGeneration!==l.visit||target.writerGeneration!==before.writerGeneration||
           !witness?.current()||!current()||before.room===target.room||
           before.room.id!==witness.source.roomId||target.room.id!==witness.target.roomId)return false;
        const originBody=readBody(sourceRoot,before,before.room,before.world);
        if(!originBody?.current()||originBody.afk||originBody.body!==witness.source.body||
           originBody.bodyRef!==witness.source.bodyRef)return false;
        const sx=originBody.body.x,sy=originBody.body.y;
        let targetBodyRef:string|null=null,nativeReceipt:DawnCreekOrchardCrossingReceipt|null=null,
          nativeTarget:typeof originBody.body|null=null;
        if(!captureSettlement((sourceSettle,targetSettle,verdict)=>{
          // File independently distinguishes exact durable commit/rollback.
          // Re-read the correct actual native seats before removing either
          // side; absence or a queued deletion cannot prove a valid settle.
          const old=readDawnCreekOrchardRoot(sourceSettle,raw,'idle'),
            next=readDawnCreekOrchardRoot(targetSettle,raw,'idle');
          if(!old||!next||old.room!==before.room||old.world!==before.world||old.visit!==before.visit||old.region!==before.region||
             next.room!==target.room||next.world!==target.world||next.visit!==target.visit||next.region!==target.region||old.journal!==next.journal)return false;
          const retained=()=> {
            const p=readBody(sourceSettle,old,old.room,old.world);
            return !!p?.current()&&p.body===originBody.body&&p.bodyRef===originBody.bodyRef&&
              p.frame===originBody.frame&&p.body.x===sx&&p.body.y===sy&&p.hp===originBody.hp&&
              p.maxHp===originBody.maxHp&&p.dir===originBody.dir;
          };
          if(verdict==='rolled-back')return old.journal.active.visit===old.visit&&old.journal.active.region===old.region&&
            old.journal.active.writerGeneration===old.writerGeneration&&retained()&&
            RoomRuntime.prototype.settleDawnCreekOrchardRemoval.call(next.room,targetSettle,next.world,targetBodyRef)&&
            retained()&&next.current()&&old.current();
          const savedReceipt=nativeReceipt;
          if(!savedReceipt||!nativeTarget||!targetBodyRef||next.journal.active.visit!==next.visit||next.journal.active.region!==next.region||
             next.journal.active.writerGeneration!==next.writerGeneration)return false;
          const copied=next.journal.receipts.at(-1);
          if(!copied||JSON.stringify(copied)!==JSON.stringify(savedReceipt))return false;
          const provesTarget=()=>{
            const p=readBody(targetSettle,next,next.room,next.world),image=readProfile(targetSettle,next,next.room,next.world,raw);
            return !!p?.current()&&p.body===nativeTarget&&p.bodyRef===targetBodyRef&&
              p.frame===copied.to.frame&&image?.digest===copied.to.profileDigest&&image.frame===p.frame&&
              image.x===p.body.x&&image.y===p.body.y&&image.hp===p.hp&&image.maxHp===p.maxHp&&image.dir===p.dir&&
              next.current();
          };
          return retained()&&provesTarget()&&
            RoomRuntime.prototype.settleDawnCreekOrchardRemoval.call(old.room,sourceSettle,old.world,originBody.bodyRef)&&
            provesTarget()&&old.current();
        }))return false;
        const from=endpoint(sourceRoot,before,before.room,before.world,raw);
        if(!from||!witness.current()||!current())return false;
        const stable=()=>current()&&before.current()&&target.current()&&originBody.current();
        const landing:TrustedVisitLanding=Object.freeze({
          actorId:before.ownerId,profileRoom:before.room.id,x:witness.target.x,y:witness.target.y,
          check(kind:Parameters<TrustedVisitLanding['check']>[0]){
            if(!stable())return false;
            if(kind==='empty')return witness.current();
            const p=target.world.physics.bodies.get(before.ownerId);
            return !!p&&p.id===before.ownerId&&p.x===witness.target.x&&p.y===witness.target.y&&
              p.z===0&&p.vz===0&&p.state===BodyState.NORMAL&&p.radius===RADIUS_PLAYER&&
              p.carriedBy===null&&p.carrying===null&&target.world.playerCount===1&&canDawnCreekOrchardMove(targetRoot,raw,target.world,p.x,p.y);
          },
        });
        if(!beginStage()||!stable()||!target.mayCheckpointPlayer())return false;
        const joined=RoomRuntime.prototype.joinDawnCreekOrchardSelected.call(target.room,targetRoot,target.world,landing,null);
        const own=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(target.room,targetRoot,target.world);
        targetBodyRef=own?.bodyRef??null;
        if(!joined.ok||!own?.current()||!witness.staged(own.body,own.bodyRef)||!stable()||
           target.room.lastStartingInventory?.verdict!=='SKIPPED'||target.room.lastStartingInventory.total!==0)return false;
        const to=endpoint(targetRoot,target,target.room,target.world,raw),after=readBody(targetRoot,target,target.room,target.world);
        if(!to||!after?.current()||to.bodyRef!==own.bodyRef||after.body!==own.body||
           after.hp!==originBody.hp||after.maxHp!==originBody.maxHp||after.dir!==originBody.dir||
           !witness.staged(own.body,own.bodyRef)||!stable())return false;
        const receipt:DawnCreekOrchardCrossingReceipt=Object.freeze({
          ...action,...edge,transferRef:randomUUID(),from,to,prior:before.prior,
          chapter:action.action==='depart-west'?null:before.chapter,
        });
        nativeReceipt=receipt;nativeTarget=own.body;
        if(!commit(receipt)||!current())return false;
        accepted.receipt=receipt;return true;
      }));
      if(outcome==='committed'){
        // Old actual H becomes read-only immediately. The destination can
        // only bind after this exact old physical C positively retires.
        l.retired=true;
        if(accepted.receipt)return positive('committed',accepted.receipt);
        return holdUnknown();
      }
      if(outcome==='not-run')return rejected;
      return holdUnknown();
    }catch{return holdUnknown();}
    finally{working=false;}
  }
  function revokeAfterCrossing(h:DawnCreekOrchardHandle):boolean{
    const l=match(h);
    if(!l||!l.retired||l.closeRequested||!l.peer)return false;
    l.closeRequested=true;
    const p=l.peer,closed=transport.closePeer(p);
    if(!closed&&!p.physical.destroyed){held=true;return false;}
    return true;
  }
  const drained=(proof:OwnedDirectPlayDrain)=>!held&&!working&&link===null&&seenPhysicalClose&&
    selectedSession!==null&&sameOwner(selectedSession)&&transport.ownsCurrentDrain(proof);
  function ownsOriginTransport(h:DawnCreekOrchardHandle,peer:OwnedDirectPlayPeer,phase:'idle'|'active'):boolean{
    const l=match(h);
    if(!l||l.peer!==peer||l.visit!==0||l.region!=='dawn'||l.retired||held||working||
       readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return false;
    // Existing origin File roots still independently require exact visit 0
    // and their own active raw stage. A crossing can never take this path.
    return truePeer(l);
  }
  function provePhysicalDrain(){
    const p=transport.proveEmptyAfterPhysicalDrain();
    return p&&drained(p)?p:null;
  }
  function entryReady():boolean{
    try{return !held&&!working&&transport.intakeCurrent()&&readOriginalDawnCreekOrchardOwner(journeyOwner)===initial&&
      initial.current()&&journey.read()!==null&&transport.intakeCurrent();}
    catch{return false;}
  }
  function checkChapter(h:DawnCreekOrchardHandle,input:unknown){
    const l=match(h),command=parseCreekOrchardChapterCommand(input);
    if(!l||l.visit===0||!l.admitted||working||!command||internalBeaverAction(command.action))return null;
    try{return scoped(l,'chapter-read',()=>l.admitted&&!working,proof=>journey.lookupChapter(command,proof));}
    catch{return null;}
  }
  function chapterOffers(h:DawnCreekOrchardHandle){
    const l=match(h);
    if(!l||l.region!=='creek'||l.visit!==1||!writable(h))return null;
    try{
      const offers=scoped(l,'chapter-read',()=>l.admitted&&!l.retired&&!held&&!working,
        proof=>journey.readTurn('chapter-read',proof,root=>readDawnCreekOrchardWorkOffers(root,raw)));
      return offers===null?null:Object.freeze(offers.filter((op):op is Exclude<CreekOrchardChapterAction,NativeBeaverAction>=>!internalBeaverAction(op)));
    }catch{return null;}
  }
  function actChapter(h:DawnCreekOrchardHandle,input:unknown){
    const l=match(h),command=parseCreekOrchardChapterCommand(input);
    if(!l||!command||internalBeaverAction(command.action))return uncertain;
    const old=checkChapter(h,command);
    if(old)return Object.freeze({status:'historical' as const,receipt:old});
    if(l.region!=='creek'||l.visit!==1||command.attemptEpoch!==l.epoch||!writable(h))return uncertain;
    working=true;
    try{
      const outcome=scoped(l,'chapter',()=>working&&!held&&!l.retired&&l.admitted,
        proof=>journey.runChapter(command,proof,dawnCreekOrchardWork(raw,command)));
      if(outcome.status==='native-committed'){held=true;return uncertain;}
      if(outcome.status==='unknown')held=true;
      return outcome;
    }catch{held=true;return uncertain;}
    finally{working=false;}
  }
  const actor=Object.freeze({transport,entryReady,actChapter,chapterOffers,checkChapter,
    holdChapter(h:DawnCreekOrchardHandle){
      const l=match(h);
      if(l?.region==='creek'&&l.visit===1&&l.admitted&&!l.retired)held=true;
    },
    acceptedBefore101,onNativePeer,bindPeer,confirmAdmitted,observeClosed,view,move,cross,check,
    revokeAfterCrossing,finishedCrossing(h:DawnCreekOrchardHandle){return match(h)?.retired===true&&!held;},
    current(h:DawnCreekOrchardHandle,use:'read'|'write'){return use==='read'?readOnlyCurrent(h):use==='write'&&writable(h);},
    ownsOriginTransport,
    hasRetiredCrossOrigin(peer:OwnedDirectPlayPeer){return physicallyRetiredOrigins.has(peer)&&peer.physical.destroyed;},
    provePhysicalDrain});
  genuineActors.set(actor,Object.freeze({selected,drained}));
  return actor;
}

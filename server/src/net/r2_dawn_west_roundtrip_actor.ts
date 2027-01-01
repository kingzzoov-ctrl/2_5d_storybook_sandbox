/** Actor/transport side of the explicit same-owner, same-file native WEST
 * round trip. The File alone owns the two-room writer and commits its one
 * active-visit/receipt row. We stage actual local room/body changes within
 * that scope; we never infer a commit from a join, an idle transaction or
 * an old WebSocket closing. No public or normal-room action dispatch. */
import { Buffer } from 'node:buffer';
import { createHash,randomUUID } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import { BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_MS } from '../../../shared/types/physics.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { EntityKind,StateFlagIndex } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession }
  from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalDawnWestRoundtripOwner } from '../auth/r2_original_dawn_west_roundtrip_owner.ts';
import { readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import type { selectOriginalDawnTwoWaterlinesFile } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  readDawnWestRoundtripRoomRoot,readDawnWestRoundtripRoot,readOriginalDawnWestRoundtripFile,
} from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import {
  parseDawnWestRoundtripAction,projectDawnWestRoundtripReceipt,
  type DawnWestRoundtripAction,type DawnWestRoundtripActionName,type DawnWestRoundtripEndpoint,
  type DawnWestRoundtripVisit,type DawnWestRoundtripReceipt,
} from '../db/r2_dawn_west_roundtrip_journal.ts';
import { RoomRole,RoomStatus,observePlayerLedger,loadPlayerEquipmentState,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY } from '../db/repo.ts';
import { pinDawnWestNativeCrossing } from '../sim/r2_dawn_west_roundtrip_native.ts';
import { advanceDawnWestRoundtripIncumbentFrame } from '../npc/r2_dawn_two_waterline_office.ts';
import { FluidKind } from '../world/fluid.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime,type TrustedVisitLanding } from './room.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayDrain,type OwnedDirectPlayPeer }
  from './original_owned_direct_ws.ts';

type Selected=Awaited<ReturnType<typeof selectOriginalDawnTwoWaterlinesFile>>;
type RoomScope=NonNullable<ReturnType<typeof readDawnWestRoundtripRoomRoot>>;
type TransferOutcome='committed'|'historical'|'not-run'|'unknown';
type TransferResult=Readonly<{status:'committed'|'historical';receipt:ReturnType<typeof projectDawnWestRoundtripReceipt>}|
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
const rejected:TransferResult=Object.freeze({status:'not-run'});
const uncertain:TransferResult=Object.freeze({status:'unknown'});
const positive=(status:'committed'|'historical',r:DawnWestRoundtripReceipt):TransferResult=>
  Object.freeze({status,receipt:projectDawnWestRoundtripReceipt(r)});
const actionAt=(visit:DawnWestRoundtripVisit):DawnWestRoundtripActionName|null=>
  visit===0?'depart-west':visit===1?'return-west':null;

/** Native movement stays on bounded authored dry terrain. Gate landing and
 * full target absence have the stronger independent crossing-site proof. */
function dry(v:RoomScope,world:WorldSim,x:number,y:number):boolean{
  const width=v.room===v.dawnRoom?32:96,height=v.room===v.dawnRoom?24:72;
  if(!finite(x)||!finite(y)||x-RADIUS_PLAYER<0||y-RADIUS_PLAYER<0||
     x+RADIUS_PLAYER>=width||y+RADIUS_PLAYER>=height||
     world.physics.groundZAt(x,y)!==0||world.physics.isBlockedAt(x,y,RADIUS_PLAYER))return false;
  for(let yy=Math.floor(y-RADIUS_PLAYER);yy<=Math.floor(y+RADIUS_PLAYER);yy++)
    for(let xx=Math.floor(x-RADIUS_PLAYER);xx<=Math.floor(x+RADIUS_PLAYER);xx++){
      if(!world.grid.getChunk(xx>>4,yy>>4)||!world.fluid.inBounds(xx,yy))return false;
      const t=world.grid.fieldsAt(xx,yy);
      if(!t||t.elev!==Elevation.GROUND||
         (t.base!==BaseFluid.GRASS&&t.base!==BaseFluid.DIRT&&t.base!==BaseFluid.GOLD_SAND&&t.base!==BaseFluid.ROCK)||
         world.fluid.amountAt(xx,yy)!==0||world.fluid.kindAt(xx,yy)!==FluidKind.NONE)return false;
    }
  return v.current();
}
function readProfile(v:RoomScope,room:RoomRuntime,world:WorldSim,raw:SqlConnection){
  const actor=v.ownerId;
  if(!v.current()||v.room!==room||v.world!==world||v.raw!==raw)return null;
  const users=raw.all('SELECT '+profile+' FROM main.users LIMIT 2',[]),u=users[0],
    members=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players WHERE room_id=? LIMIT 2',[room.id]),m=members[0],
    gear=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),g=gear[0],
    rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 3',[]),r=rooms.find(x=>x.id===room.id);
  if(users.length!==1||u?.id!==actor||members.length!==1||m?.user_id!==actor||m.room_id!==room.id||
     m.role!==RoomRole.OWNER||!whole(m.joined_at)||!whole(m.last_seen_at)||m.last_seen_at<m.joined_at||
     !(m.snapshot_blob instanceof Uint8Array)||m.snapshot_blob.length===0||m.snapshot_blob.length>65536||
     gear.length!==1||g?.user_id!==actor||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
     rooms.length!==2||!rooms.every(x=>x.owner_id===actor&&x.status===RoomStatus.CLOSED&&frame(x.world_tick))||
     !rooms.some(x=>x.id===v.dawnRoom.id)||!rooms.some(x=>x.id===v.creekRoom.id)||
     !r||r.world_tick!==v.frame||v.tick!==v.frame||u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||
     !whole(u.max_hp)||u.max_hp<u.hp||!finite(u.pos_x)||!finite(u.pos_y)||u.pos_z!==0||
     !whole(u.dir)||u.dir>3||u.state_flag!==0||u.carrying_entity_id!==null||
     u.weapon_id!==0&&u.weapon_id!==null||u.held_item_id!==0&&u.held_item_id!==null||
     u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||u.talent_json!=='[]'||u.inventory_json!==emptyLedger||
     !dry(v,world,u.pos_x,u.pos_y))return null;
  const bag=observePlayerLedger(v.db,actor),equipment=loadPlayerEquipmentState(v.db,actor),p=decodePacket(m.snapshot_blob);
  if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||
     equipment.corrupt||equipment.equipment.length!==0||p.op!==PacketOp.FULL||p.tick!==v.tick||
     p.ackedSeq!==-1||p.bytesConsumed!==m.snapshot_blob.length||p.removed.length!==0)return null;
  const roomsIn=p.upserts.filter(e=>e.kind===EntityKind.ROOM),people=p.upserts.filter(e=>e.kind===EntityKind.PLAYER),a=people[0];
  if(p.upserts.length!==2||roomsIn.length!==1||roomsIn[0]?.id!==room.id||people.length!==1||
     !a||a.id!==actor||a.fields.x!==dequantizePos(quantizePos(u.pos_x))||
     a.fields.y!==dequantizePos(quantizePos(u.pos_y))||a.fields.z!==0||a.fields.hp!==u.hp||
     a.fields.maxHp!==u.max_hp||a.fields.level!==1||a.fields.dir!==u.dir||
     a.fields.weaponId!==0||a.fields.heldItemId!==0||a.fields.stateFlag!==normal||!v.current())return null;
  const bytes=Buffer.from(m.snapshot_blob),image=JSON.stringify([
    'dawn-west-native-v6-owner@1',v.worldSaveId,v.saveEpoch,v.installation,room.id,v.terrainEpochRef,
    v.visit,v.tick,profileKeys.map(k=>u[k]),m.joined_at,m.last_seen_at,
    bytes.toString('base64'),g.equipment_json,g.saved_at,
  ]);
  return Object.freeze({frame:v.tick,x:u.pos_x,y:u.pos_y,dir:u.dir,hp:u.hp,maxHp:u.max_hp,seenAt:m.last_seen_at,bytes,image,digest:digest(image)});
}
function readBody(root:object,v:RoomScope,room:RoomRuntime,world:WorldSim){
  const p=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(room,root,world),body=p?.body,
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
     !dry(v,world,body.x,body.y))return null;
  return Object.freeze({...p,dir:row.dir,hp:hp.hp,maxHp:hp.maxHp});
}
function endpoint(root:object,v:RoomScope,room:RoomRuntime,world:WorldSim,raw:SqlConnection):DawnWestRoundtripEndpoint|null{
  const before=readBody(root,v,room,world);
  if(!before?.current()||!RoomRuntime.prototype.checkpointDawnWestRoundtripActor.call(room,root,world))return null;
  const p=readProfile(v,room,world,raw),after=readBody(root,v,room,world);
  if(!p||!after?.current()||!before.current()||after.body!==before.body||before.bodyRef!==after.bodyRef||
     p.x!==after.body.x||p.y!==after.body.y||p.dir!==after.dir||p.hp!==after.hp||p.maxHp!==after.maxHp||
     p.frame!==before.frame||p.frame!==after.frame||p.seenAt<v.nowMs||!v.current())return null;
  return Object.freeze({roomId:room.id,terrainEpochRef:v.terrainEpochRef,frame:p.frame,tick:p.frame,
    bodyRef:before.bodyRef,profileDigest:p.digest});
}

export function captureDawnWestRoundtripPlayer(root:object,room:RoomRuntime,world:WorldSim,raw:SqlConnection):string|null{
  try{
    const v=readDawnWestRoundtripRoomRoot(root,'capture',room,world,raw,'active');
    if(!v)return null;
    const e=endpoint(root,v,room,world,raw),p=readProfile(v,room,world,raw);
    return e&&p&&e.profileDigest===p.digest&&v.current()?p.image:null;
  }catch{return null;}
}
export function resumeDawnWestRoundtripPlayer(root:object,room:RoomRuntime,world:WorldSim,raw:SqlConnection,sealed:string):boolean{
  try{
    const v=readDawnWestRoundtripRoomRoot(root,'resume',room,world,raw,'active');
    if(!v||v.journal.active.visit!==v.visit||v.writerGeneration!==v.visit||
       room!==(v.visit===1?v.creekRoom:v.dawnRoom))return false;
    const saved=readProfile(v,room,world,raw);
    if(!saved||saved.image!==sealed||world.frame!==saved.frame)return false;
    const stable=()=>v.current()&&readProfile(v,room,world,raw)?.image===sealed;
    const landing:TrustedVisitLanding=Object.freeze({actorId:v.ownerId,profileRoom:room.id,x:saved.x,y:saved.y,check:stable});
    if(!stable()||!RoomRuntime.prototype.joinDawnWestRoundtripSelected.call(room,root,world,landing,
      {tick:saved.frame,snapshot:saved.bytes}).ok)return false;
    const live=readBody(root,v,room,world);
    return !!live&&live.body.x===saved.x&&live.body.y===saved.y&&live.dir===saved.dir&&live.hp===saved.hp&&
      live.maxHp===saved.maxHp&&live.frame===saved.frame&&live.current()&&stable()&&
      room.lastStartingInventory?.verdict==='SKIPPED'&&room.lastStartingInventory.total===0;
  }catch{return false;}
}

const handleBrand:unique symbol=Symbol('actual Dawn WEST native game connection');
export type DawnWestRoundtripHandle=Readonly<{[handleBrand]:true}>;
type Direct=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type Opening=NonNullable<ReturnType<Direct['acceptedOpening']>>;
type LiveLink={opening:Opening;peer:OwnedDirectPlayPeer|null;handle:DawnWestRoundtripHandle|null;
  epoch:string;visit:DawnWestRoundtripVisit;admitted:boolean;retired:boolean;closeRequested:boolean;lastAt:number|null};
const genuineActors=new WeakMap<object,Readonly<{selected:Selected;drained(proof:OwnedDirectPlayDrain):boolean}>>();
export function ownsDawnWestRoundtripActorTransport(selected:Selected,actor:object,proof:OwnedDirectPlayDrain):boolean{
  const v=genuineActors.get(actor);
  return !!v&&v.selected===selected&&v.drained(proof);
}

type ActorOperation='pin'|'move'|'cross'|'lookup';
const nativeTurnProofs=new WeakMap<()=>boolean,Readonly<{file:Selected['file'];op:ActorOperation;current:()=>boolean}>>();
/** A File callback must carry a genuine exact C/S/H witness issued by
 * this actual transport instance. Structural () => true is not authority. */
export function ownsDawnWestRoundtripActorTurn(verify:()=>boolean,file:Selected['file'],op:ActorOperation):boolean{
  const v=nativeTurnProofs.get(verify);
  return !!v&&v.file===file&&v.op===op&&v.current();
}

export function prepareDawnWestRoundtripActor(selected:Selected,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    route:Readonly<{origin:string;path:string}>){
  const routeAccess=selected.westRoundtrip;
  if(!routeAccess||readOriginalDawnWestRoundtripFile(selected.file)!==routeAccess||
     !isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Actual selected Dawn WEST file required');
  const west=routeAccess;
  const pairOwner=west.owner,observedOwner=readOriginalDawnWestRoundtripOwner(pairOwner);
  if(!observedOwner||!observedOwner.uses(accounts,controller)||observedOwner.origin!==route.origin)
    throw Error('Actual existing owner custody required');
  const initial=observedOwner;
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller),raw=selected.raw;
  const physicallyRetiredOrigins=new WeakSet<OwnedDirectPlayPeer>();
  let link:LiveLink|null=null,held=false,heldAttempt:DawnWestRoundtripAction|null=null,
    working=false,seenPhysicalClose=false,selectedSession:LocalAuthSession|null=null;
  const sameOwner=(s:LocalAuthSession)=>readOriginalDawnWestRoundtripOwner(pairOwner)===initial&&initial.current()&&
    initial.observeSameSession(s)!==null&&(selectedSession===null||selectedSession===s);
  const truePeer=(l:LiveLink)=>link===l&&l.peer!==null&&l.peer.physical===l.opening.connection&&
    l.peer.session===l.opening.session&&transport.ownsCurrentPeer(l.peer)&&sameOwner(l.opening.session)&&transport.ownsCurrentPeer(l.peer);
  const scoped=<T>(l:LiveLink,op:ActorOperation,allowed:()=>boolean,apply:(current:()=>boolean)=>T):T=>{
    const current=()=>truePeer(l)&&allowed();
    nativeTurnProofs.set(current,Object.freeze({file:selected.file,op,current}));
    try{return apply(current);}finally{nativeTurnProofs.delete(current);}
  };
  const match=(h:DawnWestRoundtripHandle)=>link?.handle===h&&truePeer(link)?link:null;
  const readOnlyCurrent=(h:DawnWestRoundtripHandle)=>match(h)!==null;
  const writable=(h:DawnWestRoundtripHandle)=>{
    const l=match(h);
    if(!l||!l.admitted||l.retired||held||working)return false;
    try{return west.read()?.visit===l.visit&&truePeer(l);}
    catch{return false;}
  };
  function acceptedBefore101(o:Opening):'accepted'|'rejected-before-attach'|'unknown'{
    if(held||working||link!==null||o.verifiedOrigin!==route.origin||
       o.issuer!==accounts.issuer||o.clientAudience!==accounts.audience||o.request.socket!==o.connection||
       transport.acceptedOpening(o.request)!==o||!sameOwner(o.session))return 'rejected-before-attach';
    const state=west.read();
    if(!state||transport.acceptedOpening(o.request)!==o||!sameOwner(o.session))return 'rejected-before-attach';
    link={opening:o,peer:null,handle:null,epoch:randomUUID(),visit:state.visit,admitted:false,
      retired:false,closeRequested:false,lastAt:null};
    return 'accepted';
  }
  function onNativePeer(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||l.peer!==null||l.opening.connection!==peer.physical||peer.session!==l.opening.session)return false;
    l.peer=peer;
    return !held&&!working&&truePeer(l)&&west.read()?.visit===l.visit;
  }
  function bindPeer(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||l.peer!==peer||l.handle!==null||l.retired||held||working||!truePeer(l))return null;
    // The installed exact origin can genuinely be unadmitted. This is a
    // provisional transport H, never write/offer/arrival authority. Only
    // the actual old origin admission lane can produce its first body.
    if(west.read()?.visit!==l.visit||!truePeer(l))return null;
    const handle=Object.freeze({[handleBrand]:true as const});
    selectedSession=peer.session;l.handle=handle;
    return Object.freeze({handle,epoch:l.epoch,visit:l.visit});
  }
  function confirmAdmitted(h:DawnWestRoundtripHandle):boolean{
    const l=match(h);
    if(!l||l.retired||held||working)return false;
    const checked=scoped(l,'pin',()=>!held&&!working&&!l.retired,proof=>west.readTurn('pin',proof,root=>{
      const v=readDawnWestRoundtripRoot(root,raw,'idle');
      return v?.visit===l.visit&&!!RoomRuntime.prototype.pinDawnWestRoundtripActor.call(v.room,root,v.world)?.current()&&
        v.current()&&truePeer(l);
    }));
    if(checked!==true||!truePeer(l)||west.read()?.visit!==l.visit)return false;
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
  function view(h:DawnWestRoundtripHandle){
    const l=match(h);
    if(!l||!l.admitted||l.retired||!sameOwner(l.opening.session))return null;
    return scoped(l,'pin',()=>!l.retired,proof=>west.readTurn('pin',proof,root=>{
      const v=readDawnWestRoundtripRoot(root,raw,'idle');
      if(!v||v.visit!==l.visit)return null;
      const p=readBody(root,v,v.room,v.world),a=actionAt(l.visit);
      if(!p?.current())return null;
      const crossing=a!==null&&!held&&!working&&v.prior!==null?pinDawnWestNativeCrossing(root,raw,'idle'):null;
      return v.current()&&p.current()&&truePeer(l)?Object.freeze({
        visit:l.visit,region:v.room===v.dawnRoom?'dawn' as const:'creek' as const,
        frame:p.frame,x:p.body.x,y:p.body.y,dir:p.dir,hp:p.hp,
        operations:Object.freeze(crossing?.current()&&a!==null?[a]:[]),move:!held&&!working,
        outbound:v.journal.outbound?projectDawnWestRoundtripReceipt(v.journal.outbound):null,
        returning:v.journal.returning?projectDawnWestRoundtripReceipt(v.journal.returning):null,
        held:heldAttempt,
      }):null;
    }));
  }
  function move(h:DawnWestRoundtripHandle,dir:Direction):boolean{
    const l=match(h);
    if(!l||!writable(h)||!Object.hasOwn(directions,dir))return false;
    const allowed=()=>truePeer(l)&&!l.retired&&!held&&!working;
    const started=scoped(l,'move',allowed,proof=>west.readTurn('move',proof,root=>{
      const v=readDawnWestRoundtripRoot(root,raw,'idle');
      if(!v||v.visit!==l.visit)return null;
      const p=readBody(root,v,v.room,v.world),now=v.room.clock.nowMs();
      if(!p?.current()||!whole(now)||l.lastAt!==null&&now-l.lastAt<TICK_MS)return null;
      const {body}=p,[dx,dy]=directions[dir],sx=body.x,sy=body.y,d=BASE_MOVE_SPEED*TICK_MS/1000,x=sx+dx*d,y=sy+dy*d;
      if(!dry(v,v.world,x,y)||!dry(v,v.world,(x+sx)/2,(y+sy)/2)||!allowed())return null;
      const advance=()=>RoomRuntime.prototype.advanceDawnWestRoundtripSelected.call(v.room,root,v.world);
      const movedFrame=v.visit===2?advanceDawnWestRoundtripIncumbentFrame(root,v.room,v.world,raw,advance):advance();
      if(!movedFrame){held=true;return null;}
      l.lastAt=now;
      return Object.freeze({body,frame:p.frame,bodyRef:p.bodyRef,room:v.room,world:v.world,sx,sy,x,y,d});
    }));
    if(!started)return false;
    const result=scoped(l,'move',allowed,proof=>west.readTurn('move',proof,root=>{
      const v=readDawnWestRoundtripRoot(root,raw,'idle');
      if(!v||v.room!==started.room||v.world!==started.world||v.visit!==l.visit)return null;
      const p=readBody(root,v,v.room,v.world);
      if(!p?.current()||p.frame!==started.frame+1||p.body!==started.body||p.bodyRef!==started.bodyRef||
         p.body.x!==started.sx||p.body.y!==started.sy||!allowed())return null;
      const moved=RoomRuntime.prototype.moveDawnWestRoundtripSelected.call(v.room,root,v.world,
        {tick:p.frame,x:started.x,y:started.y,z:0,speedMul:1});
      if(!p.current()||!allowed()||Math.hypot(p.body.x-started.sx,p.body.y-started.sy)>started.d+1e-6||
         !dry(v,v.world,(p.body.x+started.sx)/2,(p.body.y+started.sy)/2)||!dry(v,v.world,p.body.x,p.body.y))return null;
      return moved.allowed;
    }));
    if(typeof result!=='boolean'){held=true;return false;}
    return result;
  }

  function check(h:DawnWestRoundtripHandle,input:unknown):TransferResult{
    const l=match(h),action=parseDawnWestRoundtripAction(input);
    if(!l||!l.admitted||!action)return uncertain;
    try{
      const got=scoped(l,'lookup',()=>sameOwner(l.opening.session),proof=>west.lookupRequest(action,proof));
      return got?positive('historical',got):uncertain;
    }catch{return uncertain;}
  }
  function cross(h:DawnWestRoundtripHandle,input:unknown):TransferResult{
    const l=match(h),action=parseDawnWestRoundtripAction(input);
    if(!l||!action||action.attemptEpoch!==l.epoch)return uncertain;
    const prior=check(h,action);
    if(prior.status==='historical')return prior;
    if(!l.admitted||l.retired||held||working)return uncertain;
    const holdUnknown=()=>{held=true;heldAttempt=action;return uncertain;};
    if(!writable(h))return holdUnknown();
    if(actionAt(l.visit)!==action.action)return rejected;
    const checkable=scoped(l,'pin',()=>l.admitted&&!l.retired&&!held&&!working,proof=>west.readTurn('pin',proof,root=>{
      const v=readDawnWestRoundtripRoot(root,raw,'idle');
      if(!v||v.visit!==l.visit||!v.current()||!truePeer(l))return null;
      const p=pinDawnWestNativeCrossing(root,raw,'idle');
      return v.prior!==null&&!!p?.current();
    }));
    if(checkable===false)return rejected;
    if(checkable!==true)return holdUnknown();
    let outcome:TransferOutcome='unknown';
    const accepted:{receipt:DawnWestRoundtripReceipt|null}={receipt:null};
    working=true;
    const current=()=>working&&truePeer(l)&&!l.retired&&!held;
    try{
      outcome=scoped(l,'cross',current,proof=>west.runCross(action,proof,(sourceRoot,targetRoot,commit,captureSettlement,beginStage)=>{
        const before=readDawnWestRoundtripRoot(sourceRoot,raw,'active'),
          target=readDawnWestRoundtripRoot(targetRoot,raw,'active'),
          witness=pinDawnWestNativeCrossing(sourceRoot,raw,'active');
        if(!before||!target||before.visit!==l.visit||target.visit!==l.visit+1||before.prior===null||
           before.journal!==target.journal||before.journal.active.visit!==l.visit||
           before.writerGeneration!==l.visit||target.writerGeneration!==before.writerGeneration||
           !witness?.current()||!current()||before.room===target.room||
           before.room.id!==witness.source.roomId||target.room.id!==witness.target.roomId)return false;
        const originBody=readBody(sourceRoot,before,before.room,before.world);
        if(!originBody?.current()||originBody.afk||originBody.body!==witness.source.body||
           originBody.bodyRef!==witness.source.bodyRef)return false;
        const sx=originBody.body.x,sy=originBody.body.y;
        let targetBodyRef:string|null=null,nativeReceipt:DawnWestRoundtripReceipt|null=null,
          nativeTarget:typeof originBody.body|null=null;
        if(!captureSettlement((sourceSettle,targetSettle,verdict)=>{
          // File independently distinguishes exact durable commit/rollback.
          // Re-read the correct actual native seats before removing either
          // side; absence or a queued deletion cannot prove a valid settle.
          const old=readDawnWestRoundtripRoot(sourceSettle,raw,'idle'),
            next=readDawnWestRoundtripRoot(targetSettle,raw,'idle');
          if(!old||!next||old.room!==before.room||old.world!==before.world||old.visit!==before.visit||
             next.room!==target.room||next.world!==target.world||next.visit!==target.visit||old.journal!==next.journal)return false;
          const retained=()=> {
            const p=readBody(sourceSettle,old,old.room,old.world);
            return !!p?.current()&&p.body===originBody.body&&p.bodyRef===originBody.bodyRef&&
              p.frame===originBody.frame&&p.body.x===sx&&p.body.y===sy&&p.hp===originBody.hp&&
              p.maxHp===originBody.maxHp&&p.dir===originBody.dir;
          };
          if(verdict==='rolled-back')return old.journal.active.visit===old.visit&&
            old.journal.active.writerGeneration===old.writerGeneration&&retained()&&
            RoomRuntime.prototype.settleDawnWestRoundtripRemoval.call(next.room,targetSettle,next.world,targetBodyRef)&&
            retained()&&next.current()&&old.current();
          const savedReceipt=nativeReceipt;
          if(!savedReceipt||!nativeTarget||!targetBodyRef||next.journal.active.visit!==next.visit||
             next.journal.active.writerGeneration!==next.writerGeneration)return false;
          const copied=next.visit===1?next.journal.outbound:next.journal.returning;
          if(!copied||JSON.stringify(copied)!==JSON.stringify(savedReceipt))return false;
          const provesTarget=()=>{
            const p=readBody(targetSettle,next,next.room,next.world),image=readProfile(next,next.room,next.world,raw);
            return !!p?.current()&&p.body===nativeTarget&&p.bodyRef===targetBodyRef&&
              p.frame===copied.to.frame&&image?.digest===copied.to.profileDigest&&image.frame===p.frame&&
              image.x===p.body.x&&image.y===p.body.y&&image.hp===p.hp&&image.maxHp===p.maxHp&&image.dir===p.dir&&
              next.current();
          };
          return retained()&&provesTarget()&&
            RoomRuntime.prototype.settleDawnWestRoundtripRemoval.call(old.room,sourceSettle,old.world,originBody.bodyRef)&&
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
              p.carriedBy===null&&p.carrying===null&&target.world.playerCount===1&&dry(target,target.world,p.x,p.y);
          },
        });
        if(!beginStage()||!stable()||!target.mayCheckpointPlayer())return false;
        const joined=RoomRuntime.prototype.joinDawnWestRoundtripSelected.call(target.room,targetRoot,target.world,landing,null);
        const own=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(target.room,targetRoot,target.world);
        targetBodyRef=own?.bodyRef??null;
        if(!joined.ok||!own?.current()||!witness.staged(own.body,own.bodyRef)||!stable()||
           target.room.lastStartingInventory?.verdict!=='SKIPPED'||target.room.lastStartingInventory.total!==0)return false;
        const to=endpoint(targetRoot,target,target.room,target.world,raw),after=readBody(targetRoot,target,target.room,target.world);
        if(!to||!after?.current()||to.bodyRef!==own.bodyRef||after.body!==own.body||
           after.hp!==originBody.hp||after.maxHp!==originBody.maxHp||after.dir!==originBody.dir||
           !witness.staged(own.body,own.bodyRef)||!stable())return false;
        const shared={ref:action.ref,attemptEpoch:action.attemptEpoch,transferRef:randomUUID(),from,to,prior:before.prior};
        const receipt:DawnWestRoundtripReceipt=action.action==='depart-west'?
          Object.freeze({action:'depart-west',...shared} as const):Object.freeze({action:'return-west',...shared} as const);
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
  function revokeAfterCrossing(h:DawnWestRoundtripHandle):boolean{
    const l=match(h);
    if(!l||!l.retired||l.closeRequested||!l.peer)return false;
    l.closeRequested=true;
    const p=l.peer,closed=transport.closePeer(p);
    if(!closed&&!p.physical.destroyed){held=true;return false;}
    return true;
  }
  const drained=(proof:OwnedDirectPlayDrain)=>!held&&!working&&link===null&&seenPhysicalClose&&
    selectedSession!==null&&sameOwner(selectedSession)&&transport.ownsCurrentDrain(proof);
  function ownsOriginTransport(h:DawnWestRoundtripHandle,peer:OwnedDirectPlayPeer,phase:'idle'|'active'):boolean{
    const l=match(h);
    if(!l||l.peer!==peer||l.visit!==0||l.retired||held||working||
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
    try{return !held&&!working&&transport.intakeCurrent()&&readOriginalDawnWestRoundtripOwner(pairOwner)===initial&&
      initial.current()&&west.read()!==null&&transport.intakeCurrent();}
    catch{return false;}
  }
  const actor=Object.freeze({transport,entryReady,acceptedBefore101,onNativePeer,bindPeer,confirmAdmitted,observeClosed,view,move,cross,check,
    revokeAfterCrossing,finishedCrossing(h:DawnWestRoundtripHandle){return match(h)?.retired===true&&!held;},
    current(h:DawnWestRoundtripHandle,use:'read'|'write'){return use==='read'?readOnlyCurrent(h):use==='write'&&writable(h);},
    ownsOriginTransport,
    hasRetiredCrossOrigin(peer:OwnedDirectPlayPeer){return physicallyRetiredOrigins.has(peer)&&peer.physical.destroyed;},
    provePhysicalDrain});
  genuineActors.set(actor,Object.freeze({selected,drained}));
  return actor;
}

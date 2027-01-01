/** The only game actor of this private selected File. All live proofs
 * are lexical, synchronous uses of an actual direct peer; drains are separate. */
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_MS } from '../../../shared/types/physics.ts';
import { EntityKind,StateFlagIndex } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import type { ArchiveRelayDir,ArchiveRelayRequest } from '../../../shared/types/r2_original_archive_case_relay_private_play.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import {
  readArchiveCaseRelayRoomRoot,readOriginalArchiveCaseRelayFile,openOriginalArchiveCaseRelayPrivateFile,
  type OriginalArchiveCaseRelayFile,
} from '../db/r2_original_archive_case_relay_private_file.ts';
import { RoomRole,RoomStatus,observePlayerLedger,loadPlayerEquipmentState,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY } from '../db/repo.ts';
import { archiveCaseRelayDryFoot } from '../world/r2_archive_own_case_relay_footing.ts';
import { canOriginalArchiveCaseRelayMove } from './r2_original_archive_case_relay_work.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime,type TrustedVisitLanding } from './room.ts';
import type { chooseOwnedDirectPlayTransport,OwnedDirectPlayDrain,OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';

type Selected=NonNullable<Awaited<ReturnType<typeof openOriginalArchiveCaseRelayPrivateFile>>>;
type Scope=NonNullable<ReturnType<typeof readArchiveCaseRelayRoomRoot>>;
type Transport=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type PhysicalBody=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
type Pin=Readonly<{seatRef:string;body:PhysicalBody|null;frame:number;tick:number;attemptEpoch:string;current():boolean}>;
type Turn='pin'|'move'|'turn'|'lookup'|'admit'|'capture';
type Phase='idle'|'active';
type RootArgs=Parameters<typeof readArchiveCaseRelayRoomRoot>[0];
export type ArchiveCaseRelayActorTurn=()=>boolean;
export type ArchiveCaseRelayActorDrain=()=>boolean;
const turns=new WeakMap<ArchiveCaseRelayActorTurn,Readonly<{
  file:OriginalArchiveCaseRelayFile;turn:Turn;read(phase:Phase):Pin|null;
}>>();
const drains=new WeakMap<ArchiveCaseRelayActorDrain,Readonly<{file:OriginalArchiveCaseRelayFile;read():boolean}>>();
export function readArchiveCaseRelayActorTurn(file:OriginalArchiveCaseRelayFile,proof:unknown,
    operation:Turn,phase:Phase):Pin|null{
  try{const p=typeof proof==='function'?turns.get(proof as ArchiveCaseRelayActorTurn):undefined;return p?.file===file&&p.turn===operation?p.read(phase):null;}catch{return null;}
}
export function readArchiveCaseRelayActorDrain(file:OriginalArchiveCaseRelayFile,proof:ArchiveCaseRelayActorDrain):boolean{
  try{const p=drains.get(proof);return p?.file===file&&p.read()===true;}catch{return false;}
}

const directions=Object.freeze({north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const frame=(v:unknown):v is number=>whole(v)&&v<=0xffffffff;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const normal=StateFlagIndex[BodyState.NORMAL];
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const profile='id,display_name,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const profileKeys=profile.split(',');
function readProfile(v:Scope,room:RoomRuntime,world:WorldSim,raw:SqlConnection){
  const actor=v.ownerId;
  if(!v.current()||v.room!==room||v.world!==world||v.raw!==raw)return null;
  const users=raw.all('SELECT '+profile+' FROM main.users LIMIT 2',[]),u=users[0],
    members=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players WHERE room_id=? LIMIT 2',[room.id]),m=members[0],
    gear=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),g=gear[0],
    rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 2',[]),r=rooms.find(x=>x.id===room.id);
  if(users.length!==1||u?.id!==actor||typeof u.display_name!=='string'||u.display_name.length===0||
     u.display_name.length>120||u.display_name.trim()!==u.display_name||/[\u0000-\u001f\u007f]/u.test(u.display_name)||
     members.length!==1||m?.user_id!==actor||m.room_id!==room.id||
     m.role!==RoomRole.OWNER||!whole(m.joined_at)||!whole(m.last_seen_at)||m.last_seen_at<m.joined_at||
     !(m.snapshot_blob instanceof Uint8Array)||m.snapshot_blob.length===0||m.snapshot_blob.length>65536||
     gear.length!==1||g?.user_id!==actor||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
     rooms.length!==1||!rooms.every(x=>x.owner_id===actor&&x.status===RoomStatus.CLOSED&&frame(x.world_tick))||
     !r||r.world_tick!==v.frame||v.tick!==v.frame||u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||
     !whole(u.max_hp)||u.max_hp<u.hp||!finite(u.pos_x)||!finite(u.pos_y)||u.pos_z!==0||
     !whole(u.dir)||u.dir>3||u.state_flag!==0||u.carrying_entity_id!==null||
     u.weapon_id!==0&&u.weapon_id!==null||u.held_item_id!==0&&u.held_item_id!==null||
     u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||u.talent_json!=='[]'||u.inventory_json!==emptyLedger||
     !archiveCaseRelayDryFoot(world,u.pos_x,u.pos_y,0))return null;
  const bag=observePlayerLedger(v.db,actor),equipment=loadPlayerEquipmentState(v.db,actor),p=decodePacket(m.snapshot_blob);
  if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||
     equipment.corrupt||equipment.equipment.length!==0||p.op!==PacketOp.FULL||p.tick!==v.tick||
     p.ackedSeq!==-1||p.bytesConsumed!==m.snapshot_blob.length||p.removed.length!==0)return null;
  const roomsIn=p.upserts.filter(e=>e.kind===EntityKind.ROOM),people=p.upserts.filter(e=>e.kind===EntityKind.PLAYER),a=people[0];
  if(p.upserts.length!==2||roomsIn.length!==1||roomsIn[0]?.id!==room.id||people.length!==1||
     !a||a.id!==actor||a.fields.name!==actor||a.fields.x!==dequantizePos(quantizePos(u.pos_x))||
     a.fields.y!==dequantizePos(quantizePos(u.pos_y))||a.fields.z!==0||a.fields.hp!==u.hp||
     a.fields.maxHp!==u.max_hp||a.fields.level!==1||a.fields.dir!==u.dir||
     a.fields.weaponId!==0||a.fields.heldItemId!==0||a.fields.stateFlag!==normal||!v.current())return null;
  const bytes=Buffer.from(m.snapshot_blob),image=JSON.stringify([
    'archive-case-relay-native-v6-owner@1',v.worldSaveId,v.saveEpoch,v.installation,room.id,v.terrainEpochRef,
    v.tick,profileKeys.map(k=>u[k]),m.joined_at,m.last_seen_at,
    bytes.toString('base64'),g.equipment_json,g.saved_at,
  ]);
  return Object.freeze({frame:v.tick,x:u.pos_x,y:u.pos_y,dir:u.dir,hp:u.hp,maxHp:u.max_hp,seenAt:m.last_seen_at,bytes,image});
}

function liveBody(file:OriginalArchiveCaseRelayFile,room:RoomRuntime,world:WorldSim,phase:Phase,actor:string){
  const p=RoomRuntime.prototype.pinArchiveCaseRelayActor.call(room,file,world,phase),b=p?.body;
  const row=room.playerState(actor),vitals=world.vitalsOf(actor),all=world.exportPlayerSnapshots(),one=all[0],
    bag=room.exportPlayerLedgers().get(actor);
  if(!p?.current()||!b||b.id!==actor||b.radius!==RADIUS_PLAYER||b.state!==BodyState.NORMAL||b.z!==0||
     b.vz!==0||b.carriedBy!==null||b.carrying!==null||!row||row.stateFlag!==normal||row.weaponId!==0||
     row.heldItemId!==0||row.carryingEntityId!==''||row.aiWeaponRecipeHash!==''||
     !vitals||vitals.downed!==false||!whole(vitals.hp)||vitals.hp===0||!whole(vitals.maxHp)||vitals.hp>vitals.maxHp||
     all.length!==1||one?.userId!==actor||one.level!==1||one.exp!==0||
     one.x!==b.x||one.y!==b.y||one.z!==0||one.hp!==vitals.hp||row.maxHp!==vitals.maxHp||
     (one.talent?.length??0)!==0||(one.equipment?.length??0)!==0||(one.heldItemId??0)!==0||
     (world.weaponOf(actor)??0)!==0||!bag||bag.total!==0||bag.counts.size!==0||
     Object.keys(bag.quests??{}).length!==0||(bag.mainline??0)!==0||(bag.witness?.length??0)!==0||
     !archiveCaseRelayDryFoot(world,b.x,b.y,0)||!p.current())return null;
  return Object.freeze({...p,dir:row.dir,hp:vitals.hp,maxHp:vitals.maxHp});
}

export function prepareArchiveCaseRelayActor(selected:Selected,room:RoomRuntime,world:WorldSim,
    transport:Transport,authentic:()=>boolean){
  const {file,raw}=selected,selectedFile=readOriginalArchiveCaseRelayFile(file);
  if(!selectedFile||!selectedFile.ownsRoom(room,world))throw Error('Exact native Archive room not attached');
  const f=selectedFile;
  let currentH:Readonly<{peer:OwnedDirectPlayPeer;epoch:string}>|null=null;
  let spent=false,admitted=false,held=false,stopped=false,lastMove:number|null=null;
  let scopeActive=false;
  const current=()=>!held&&authentic()&&readOriginalArchiveCaseRelayFile(file)===f&&f.ownsRoom(room,world);
  const here=(peer:OwnedDirectPlayPeer)=>!stopped&&current()&&currentH?.peer===peer&&transport.ownsCurrentPeer(peer)&&current();
  const hold=()=>{held=true;selected.hold();};
  function use<T>(op:Turn,guard:()=>boolean,epoch:string,doUse:(proof:ArchiveCaseRelayActorTurn)=>T):T|null{
    if(scopeActive||!guard())return null;
    scopeActive=true;
    let live=true;
    const proof:ArchiveCaseRelayActorTurn=()=>false;
    const slots=new Map<Phase,Pin>();
    turns.set(proof,Object.freeze({file,turn:op,read(phase:Phase){
      if(!live||!guard()||readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active'))return null;
      const prior=slots.get(phase);
      if(prior?.current())return prior;
      const p=liveBody(file,room,world,phase,f.ownerId);
      if(!p&&(op!=='admit'||!RoomRuntime.prototype.confirmsArchiveCaseRelayRoomAbsent.call(room,file,world)))return null;
      const at=world.frame,tick=room.state.meta.tick;
      if(at!==tick)return null;
      const seatRef=p?.seatRef??epoch;
      const pinCurrent=()=>live&&guard()&&world.frame===at&&room.state.meta.tick===tick&&
        readOriginalNodeSqliteNativeTransactionActive(raw)===(phase==='active')&&
        (p===null?(op==='admit'&&RoomRuntime.prototype.confirmsArchiveCaseRelayRoomAbsent.call(room,file,world)):p.current());
      const x=Object.freeze({seatRef,body:p?.body??null,frame:at,tick,attemptEpoch:epoch,current:pinCurrent});
      if(!pinCurrent())return null;
      slots.set(phase,x);return x;
    }}));
    try{return doUse(proof);}finally{live=false;turns.delete(proof);scopeActive=false;}
  }

  function roomRoot(root:RootArgs,op:'admit'|'resume'|'capture'|'turn'|'pin'|'move',phase:Phase){
    return readArchiveCaseRelayRoomRoot(root,op,room,world,raw,phase);
  }
  function snapshot(root:RootArgs,op:'capture'|'turn'){
    const v=roomRoot(root,op,'active'),before=liveBody(file,room,world,'active',f.ownerId);
    if(!v||!before?.current()||!RoomRuntime.prototype.checkpointArchiveCaseRelayActor.call(room,root,world))return null;
    const save=readProfile(v,room,world,raw),after=liveBody(file,room,world,'active',f.ownerId);
    return save&&after?.current()&&before.current()&&after.body===before.body&&after.seatRef===before.seatRef&&
      save.x===after.body.x&&save.y===after.body.y&&save.hp===after.hp&&save.maxHp===after.maxHp&&
      save.frame===after.frame&&save.dir===after.dir&&v.current()?save.image:null;
  }
  function restore(root:RootArgs,sealed:string):boolean{
    const v=roomRoot(root,'resume','active');
    if(!v||!current()||admitted)return false;
    const saved=readProfile(v,room,world,raw);
    if(!saved||saved.image!==sealed||saved.frame!==world.frame)return false;
    const stable=()=>current()&&v.current()&&readProfile(v,room,world,raw)?.image===sealed;
    const landing:TrustedVisitLanding=Object.freeze({actorId:f.ownerId,profileRoom:room.id,x:saved.x,y:saved.y,check:stable});
    if(!stable()||!RoomRuntime.prototype.joinArchiveCaseRelaySelected.call(room,root,world,landing,
      {tick:saved.frame,snapshot:saved.bytes}).ok||!stable())return false;
    const p=liveBody(file,room,world,'active',f.ownerId);
    admitted=!!p?.current()&&p.frame===saved.frame&&p.body.x===saved.x&&p.body.y===saved.y&&p.dir===saved.dir&&
      p.hp===saved.hp&&p.maxHp===saved.maxHp&&room.lastStartingInventory?.verdict==='SKIPPED'&&room.lastStartingInventory.total===0;
    return admitted;
  }
  function attach(peer:OwnedDirectPlayPeer):string|null{
    if(stopped||!current()||currentH||!transport.ownsCurrentPeer(peer))return null;
    const h=Object.freeze({peer,epoch:randomUUID()});currentH=h;lastMove=null;
    if(!admitted){
      if(f.mode!=='create'){hold();return null;}
      // The File controls the begin/commit; this lexical H proves the real
      // empty ingress. The callback validates the actual room/full receipt.
      const ok=selected.admit(root=>{
        const v=roomRoot(root,'admit','active');
        if(!v||!here(peer))return false;
        const x=16.5,y=20.5,check=()=>here(peer)&&v.current()&&archiveCaseRelayDryFoot(world,x,y,0);
        const land:TrustedVisitLanding=Object.freeze({actorId:f.ownerId,profileRoom:null,x,y,check});
        if(!check()||!RoomRuntime.prototype.joinArchiveCaseRelaySelected.call(room,root,world,land,null).ok||
           !RoomRuntime.prototype.checkpointArchiveCaseRelayActor.call(room,root,world))return false;
        const own=liveBody(file,room,world,'active',f.ownerId),save=readProfile(v,room,world,raw);
        return !!own?.current()&&!!save&&save.frame===0&&own.frame===0&&save.x===x&&save.y===y&&
          own.body.x===x&&own.body.y===y&&save.hp===own.hp&&save.maxHp===own.maxHp&&save.dir===own.dir&&
          save.seenAt>=v.nowMs&&room.lastStartingInventory?.verdict==='SKIPPED'&&room.lastStartingInventory.total===0&&check();
      });
      if(!ok){hold();return null;}
      admitted=true;
    }
    if(!here(peer)||!liveBody(file,room,world,'idle',f.ownerId)){hold();return null;}
    spent=true;
    return h.epoch;
  }
  function detach(peer:OwnedDirectPlayPeer):boolean{
    if(currentH?.peer!==peer||!peer.physical.destroyed)return false;
    currentH=null;return true;
  }
  function read<T>(peer:OwnedDirectPlayPeer,fn:(root:RootArgs)=>T){
    const h=currentH;
    return h?.peer===peer?use('pin',()=>here(peer),h.epoch,proof=>f.readTurn(proof,'pin',fn)):null;
  }
  function move(peer:OwnedDirectPlayPeer,direction:ArchiveRelayDir):'moved'|'blocked'|'unknown'{
    const h=currentH;if(!h||h.peer!==peer||!Object.hasOwn(directions,direction))return 'unknown';
    const result=use('move',()=>here(peer),h.epoch,proof=>f.readTurn(proof,'move',root=>{
      const v=roomRoot(root,'move','idle'),p=liveBody(file,room,world,'idle',f.ownerId),at=room.clock.nowMs();
      if(!v||!p?.current()||!whole(at))return 'unknown' as const;
      if(lastMove!==null&&at-lastMove<TICK_MS)return at>=lastMove?'blocked' as const:'unknown' as const;
      const [dx,dy]=directions[direction],d=BASE_MOVE_SPEED*TICK_MS/1000,{x,y}=p.body,nx=x+dx*d,ny=y+dy*d;
      if(!canOriginalArchiveCaseRelayMove(root,nx,ny))return 'blocked' as const;
      if(!RoomRuntime.prototype.advanceArchiveCaseRelaySelected.call(room,root,world))return 'unknown' as const;
      lastMove=at;
      return {body:p.body,oldFrame:p.frame,x,y,nx,ny,d};
    }));
    if(result==='blocked')return result;
    if(!result||typeof result==='string'){hold();return 'unknown';}
    const moved=use('move',()=>here(peer),h.epoch,proof=>f.readTurn(proof,'move',root=>{
      const p=liveBody(file,room,world,'idle',f.ownerId);
      if(!p?.current()||p.body!==result.body||p.frame!==result.oldFrame+1||p.body.x!==result.x||p.body.y!==result.y)
        return 'unknown' as const;
      const status=RoomRuntime.prototype.moveArchiveCaseRelaySelected.call(room,root,world,
        {tick:p.frame,x:result.nx,y:result.ny,z:0,speedMul:1});
      if(!here(peer)||!p.current()||!archiveCaseRelayDryFoot(world,p.body.x,p.body.y,0)||
        Math.hypot(p.body.x-result.x,p.body.y-result.y)>result.d+1e-6)return 'unknown' as const;
      if(!status.allowed||status.worldRejected)return p.body.x===result.x&&p.body.y===result.y?'blocked' as const:'unknown' as const;
      return p.body.x===result.x&&p.body.y===result.y?'blocked' as const:'moved' as const;
    }));
    if(moved===null||moved==='unknown'){hold();return 'unknown';}
    return moved;
  }
  function act(peer:OwnedDirectPlayPeer,command:ArchiveRelayRequest){
    const h=currentH;
    return h?.peer===peer&&h.epoch===command.attemptEpoch?
      use('turn',()=>here(peer),h.epoch,proof=>f.runWork(command,proof,root=>snapshot(root,'turn'))):null;
  }
  function lookup(peer:OwnedDirectPlayPeer,command:ArchiveRelayRequest){
    const h=currentH;
    return h?.peer===peer?use('lookup',()=>here(peer),h.epoch,proof=>f.lookupRequest(command,proof)):null;
  }
  let proved:Readonly<{native:OwnedDirectPlayDrain;proof:ArchiveCaseRelayActorDrain;guard:()=>boolean}>|null=null;
  function capture(native:OwnedDirectPlayDrain,carrier:()=>boolean):boolean{
    if(proved||!stopped||!admitted||!spent||currentH!==null||!current()||
       !transport.ownsCurrentDrain(native)||!carrier())return false;
    const guard=()=>stopped&&currentH===null&&admitted&&spent&&current()&&transport.ownsCurrentDrain(native)&&carrier();
    const proof:ArchiveCaseRelayActorDrain=()=>false;
    drains.set(proof,Object.freeze({file,read:guard}));
    proved=Object.freeze({native,proof,guard});
    if(selected.capture(proof,root=>snapshot(root,'capture'))&&guard())return true;
    hold();return false;
  }
  function close(native:OwnedDirectPlayDrain){
    const x=proved;
    if(!x||x.native!==native||!x.guard())return null;
    const r=selected.closeOperatorTerminal(x.proof);
    drains.delete(x.proof);
    return r;
  }
  return Object.freeze({restore,attach,detach,read,move,act,lookup,capture,close,hold,
    ready:()=>!stopped&&current()&&f.current('idle')&&(f.mode==='create'||admitted),here,
    stop(){stopped=true;transport.stopThisTransport();}});
}

/** Sole first-party composition of the selected Dawn two-waterline file,
 * body, role, journals and private phone. The explicit postal file adds the
 * original postal shift, and only the third format adds the return landmark
 * and owner's local bookmark. Neither step is a crossing or a light state.
 * No ordinary startup, public ingress, deploy, or account provisioning. */
import { Buffer } from 'node:buffer';
import { setTimeout,clearTimeout } from 'node:timers';
import { performance } from 'node:perf_hooks';
import { BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_HZ,TICK_MS } from '../../../shared/types/physics.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { EntityKind,StateFlagIndex } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { DAWN_OWN_WATER_FIXED,DAWN_OWN_WATER_MAP,DAWN_OWN_WATER_VISIT,
  dawnOwnPostalOp,dawnOwnBookmarkOp,equalDawnOwnSelectedCommand,isDawnOwnPostalCommand,isDawnOwnBookmarkCommand,
  type DawnOwnSelectedAttempt,type DawnOwnSelectedCommand,
  type DawnOwnWaterDirection,type DawnOwnWaterOp,type DawnOwnPostalCommand,type DawnOwnPostalOp,
  type DawnOwnBookmarkCommand,type DawnOwnBookmarkOp }
  from '../../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';
import { readOriginalDawnTwoWaterlinesOwner,selectOriginalDawnTwoWaterlinesOwner,selectOriginalDawnTwoWaterlinesWestOriginOwner,isOriginalDawnTwoWaterlinesWestOriginOwner,
  selectOriginalDawnTwoWaterlinesCreekOrchardOriginOwner,isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner,
  type OriginalDawnTwoWaterlinesOwner,type OriginalDawnTwoWaterlinesOwnerChoice }
  from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { selectOriginalDawnTwoWaterlinesFile,readDawnTwoWaterlinesFile,readDawnTwoWaterlinesRoot,
  DAWN_TWO_WATERLINES_POSTAL_FORMAT,DAWN_TWO_WATERLINES_BOOKMARK_FORMAT,DAWN_TWO_WATERLINES_WEST_FORMAT,
  type DawnTwoWaterlinesFile,type DawnTwoWaterlinesRoot,type DawnTwoWaterlinesPhase,type DawnTwoWaterlinesTurnAction }
  from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import { RoomRole,RoomStatus,observePlayerLedger,loadPlayerEquipmentState,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY }
  from '../db/repo.ts';
import type { DawnTwoWaterlineAction } from '../db/r2_dawn_two_waterline_journal.ts';
import type { DawnPostalAction } from '../db/r2_dawn_postal_shift_journal.ts';
import type { DawnBookmarkAction } from '../db/r2_dawn_return_bookmark_journal.ts';
import { DAWN_TOWN_TWO_WATERLINES,DAWN_TOWN_TWO_WATERLINES_OFFICE } from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import { installDawnTwoWaterlinesTerrain,resumeDawnTwoWaterlinesTerrain,hasCurrentDawnTwoWaterlineSources,
  captureDawnTwoWaterlinesWater } from '../sim/r2_dawn_two_waterlines_native.ts';
import { installDawnTwoWaterlineIncumbent,validateDawnTwoWaterlineIncumbentResume,mountDawnTwoWaterlineIncumbent,
  captureDawnTwoWaterlineIncumbent,readDawnTwoWaterlineOfficeWaitStatus,isDawnTwoWaterlineOfficeWaitPrimer } from '../npc/r2_dawn_two_waterline_office.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime,type TrustedVisitLanding } from './room.ts';
import { bindDawnTwoWaterlineJournalOwner } from './r2_dawn_two_waterline_journal_owner.ts';
import { bindDawnPostalShiftJournalOwner } from './r2_dawn_postal_shift_journal_owner.ts';
import { bindDawnReturnBookmarkJournalOwner } from './r2_dawn_return_bookmark_journal_owner.ts';
import { prepareOriginalDawnTwoWaterlinesPhone,chooseOriginalDawnTwoWaterlinesPhoneService,
  ownsDawnTwoWaterlinesPhoneBinding,readDawnTwoWaterlinesAttempt,
  type OriginalDawnTwoWaterlinesPhoneChoice,type DawnTwoWaterlinesPhoneBinding,
  type DawnTwoWaterlinesNativeApplication,type DawnTwoWaterlinesNativeProjection }
  from './r2_original_dawn_two_waterlines_private_service.ts';
import type { OwnedDirectPlayDrain } from './original_owned_direct_ws.ts';
import { consumeDawnBookmarkOperatorSelection,currentDawnBookmarkOperatorConstruction,
  completeDawnBookmarkOperatorConstruction,failDawnBookmarkOperatorConstruction,
  type DawnBookmarkOperatorConstruction,type DawnBookmarkOperatorSelection }
  from './r2_dawn_bookmark_operator_selection.ts';
import {readOriginalDawnWestRoundtripOwner,type OriginalDawnWestRoundtripOwner}
  from '../auth/r2_original_dawn_west_roundtrip_owner.ts';
import type {DawnWestRoundtripTerminalReceipt} from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import {
  consumeDawnWestRoundtripOperatorSelection,currentDawnWestRoundtripOperatorConstruction,
  holdDawnWestRoundtripOperatorConstruction,type DawnWestRoundtripOperatorSelection,
} from './r2_dawn_west_roundtrip_operator_selection.ts';
import {captureDawnWestRoundtripPlayer,resumeDawnWestRoundtripPlayer,ownsDawnWestRoundtripActorTransport,
  type prepareDawnWestRoundtripActor} from './r2_dawn_west_roundtrip_actor.ts';

import {ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT,readOriginalDawnCreekOrchardOwner,type OriginalDawnCreekOrchardOwner}
  from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import type {DawnCreekOrchardTerminalReceipt} from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import {
  consumeDawnCreekOrchardOperatorSelection,currentDawnCreekOrchardOperatorConstruction,
  markDawnCreekOrchardOperatorFileTouched,holdDawnCreekOrchardOperatorConstruction,type DawnCreekOrchardOperatorSelection,
} from './r2_dawn_creek_orchard_operator_selection.ts';
import {captureDawnCreekOrchardPlayer,resumeDawnCreekOrchardPlayer,ownsDawnCreekOrchardActorTransport,
  type prepareDawnCreekOrchardActor} from './r2_dawn_creek_orchard_actor.ts';

const nativeSelectionBrand:unique symbol=Symbol('Dawn same-owner fixed application one-use construction');
export type DawnTwoWaterlinesNativeSelection=Readonly<{[nativeSelectionBrand]:true}>;
export type DawnWestRoundtripSelectionScope=Readonly<{owner:OriginalDawnWestRoundtripOwner;
  current():boolean;previousTerminal:DawnWestRoundtripTerminalReceipt|null}>;
export type DawnCreekOrchardSelectionScope=Readonly<{owner:OriginalDawnCreekOrchardOwner;
  current():boolean;markTouched():boolean;previousTerminal:DawnCreekOrchardTerminalReceipt|null}>;
type NativeSelectionMark=Readonly<{owner:OriginalDawnTwoWaterlinesOwner;choice:object;
  operator:DawnBookmarkOperatorConstruction|null;west?:DawnWestRoundtripSelectionScope;
   creekOrchard?:DawnCreekOrchardSelectionScope}>;
const nativeSelections=new WeakMap<DawnTwoWaterlinesNativeSelection,NativeSelectionMark>();
/** File-only consume; no exported issuer, alternate callbacks or registration. */
export function consumeDawnTwoWaterlinesNativeSelection(selection:DawnTwoWaterlinesNativeSelection,
    owner:OriginalDawnTwoWaterlinesOwner,choice:object):NativeSelectionMark|null {
  const mark=nativeSelections.get(selection);
  if(!mark||mark.owner!==owner||mark.choice!==choice||!Object.isFrozen(choice)||!readOriginalDawnTwoWaterlinesOwner(owner))return null;
  nativeSelections.delete(selection);
  if(mark.west)return mark.operator===null&&mark.creekOrchard===undefined&&
    isOriginalDawnTwoWaterlinesWestOriginOwner(owner,mark.west.owner)&&
    mark.west.current()?mark:null;
  if(mark.creekOrchard)return mark.operator===null&&mark.west===undefined&&
    isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(owner,mark.creekOrchard.owner)&&mark.creekOrchard.current()?mark:null;
  if(isOriginalDawnTwoWaterlinesWestOriginOwner(owner)||
     isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(owner))return null;
  return mark.operator===null||currentDawnBookmarkOperatorConstruction(mark.operator)?mark:null;
}
const apps=new WeakMap<DawnTwoWaterlinesNativeApplication,Readonly<{
  file:DawnTwoWaterlinesFile;room:RoomRuntime;world:WorldSim;
}>>();
export function ownsDawnTwoWaterlinesNativeApplication(app:DawnTwoWaterlinesNativeApplication,
    file:DawnTwoWaterlinesFile,room:RoomRuntime,world:WorldSim):boolean {
  const mark=apps.get(app);
  return mark?.file===file&&mark.room===room&&mark.world===world;
}

type Selected=Awaited<ReturnType<typeof selectOriginalDawnTwoWaterlinesFile>>;
type Choice=OriginalDawnTwoWaterlinesOwnerChoice&Readonly<{path:string;
  format?:typeof DAWN_TWO_WATERLINES_POSTAL_FORMAT|typeof DAWN_TWO_WATERLINES_BOOKMARK_FORMAT}&(
  {mode:'create';displayName:string}|{mode:'reopen';installation:string}
)>;
type WestActor=ReturnType<typeof prepareDawnWestRoundtripActor>;
type CreekOrchardActor=ReturnType<typeof prepareDawnCreekOrchardActor>;
const creekOrchardOriginOps=new WeakMap<DawnTwoWaterlinesNativeApplication,Readonly<{
  allowsDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object):boolean;
  retire(b:DawnTwoWaterlinesPhoneBinding,h:object):boolean;
  capture(actor:CreekOrchardActor,proof:OwnedDirectPlayDrain):boolean;
}>>();
const westOriginOps=new WeakMap<DawnTwoWaterlinesNativeApplication,Readonly<{
  allowsDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object):boolean;
  retire(b:DawnTwoWaterlinesPhoneBinding,h:object):boolean;
  capture(actor:WestActor,proof:OwnedDirectPlayDrain):boolean;
}>>();
type Phase=DawnTwoWaterlinesPhase;
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const frame=(n:unknown):n is number=>whole(n)&&n<=0xffffffff;
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const origin=Object.freeze({x:4.5,y:12.5}),normal=StateFlagIndex[BodyState.NORMAL];
const offsets={north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const;
const profile='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const sameHold=(a:DawnOwnSelectedAttempt,b:DawnOwnSelectedAttempt)=>
  a.attemptEpoch===b.attemptEpoch&&equalDawnOwnSelectedCommand(a.command,b.command);
const waterActionOf=(c:DawnOwnSelectedCommand,attemptEpoch:string):DawnTwoWaterlineAction|null=>
  c.op==='report-at-office'?{ref:c.ref,attemptEpoch,action:c.op,aWet:c.aWet,bWet:c.bWet}:
    c.op==='read-a'||c.op==='read-b'?{ref:c.ref,attemptEpoch,action:c.op}:null;
const postalActionOf=(c:DawnOwnSelectedCommand,attemptEpoch:string):DawnPostalAction|null=>
  dawnOwnPostalOp(c.op)?{ref:c.ref,attemptEpoch,action:c.op}:null;
const bookmarkActionOf=(c:DawnOwnSelectedCommand,attemptEpoch:string):DawnBookmarkAction|null=>
  dawnOwnBookmarkOp(c.op)?{ref:c.ref,attemptEpoch,action:c.op}:null;

function assemble(selected:Selected,west?:DawnWestRoundtripSelectionScope,creekOrchard?:DawnCreekOrchardSelectionScope):DawnTwoWaterlinesNativeApplication {
  const {file,db,raw,world}=selected,f=readDawnTwoWaterlinesFile(file);
  if(!f)throw Error('Cannot compose an unknown private Dawn file');
  const westPair=west&&readOriginalDawnWestRoundtripOwner(west.owner);
  const withWest=f.format===DAWN_TWO_WATERLINES_WEST_FORMAT;
  if(withWest?(!west||!westPair||!selected.westRoundtrip||
      !isOriginalDawnTwoWaterlinesWestOriginOwner(f.owner,west.owner)||!west.current()):!!west)
    throw Error('An actual explicit WEST selection is required for the paired Dawn origin');
  const withCreekOrchard=f.format===ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT,
    trio=creekOrchard&&readOriginalDawnCreekOrchardOwner(creekOrchard.owner);
  if(withCreekOrchard?(!creekOrchard||!trio||!selected.creekOrchard||!!west||
      !isOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(f.owner,creekOrchard.owner)||!creekOrchard.current()):!!creekOrchard)
    throw Error('An exact @5 native selection is required for the creek chapter Dawn origin');
  const withBookmark=f.format===DAWN_TWO_WATERLINES_BOOKMARK_FORMAT||withWest||withCreekOrchard,
    withPostal=withBookmark||f.format===DAWN_TWO_WATERLINES_POSTAL_FORMAT;
  const {ownerId,roomId}=f;
  function actualRoom():RoomRuntime {
    const room=selected.room();
    if(!room||!f?.ownsRoom(room,world))throw Error('Cannot compose an unknown private Dawn Room');
    return room;
  }
  const dry=(x:number,y:number)=>{
    if(!finite(x)||!finite(y)||x<0||x>=32||y<0||y>=24)return false;
    const [cx,cy]=[Math.floor(x),Math.floor(y)];
    const tile=world.grid.fieldsAt(cx,cy);
    return tile?.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS&&tile.obj===0&&
      world.fluid.amountAt(cx,cy)===0&&world.physics.groundZAt(x,y)===0&&!world.physics.isBlockedAt(x,y,RADIUS_PLAYER);
  };
  function readProfile(requireDry=true){
    const users=raw.all('SELECT '+profile+' FROM main.users LIMIT 2',[]),u=users[0],
      members=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players LIMIT 2',[]),v=members[0],
      equip=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),g=equip[0],
      rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms '+(withCreekOrchard?'LIMIT 4':withWest?'LIMIT 3':'LIMIT 2'),[]),
      r=withWest||withCreekOrchard?rooms.find(x=>x.id===roomId):rooms[0];
    if(withCreekOrchard&&(!trio||rooms.length!==3||
      ![trio.creekRoomId,trio.orchardRoomId].every(id=>rooms.some(x=>x.id===id&&
        x.owner_id===ownerId&&x.status===RoomStatus.CLOSED&&frame(x.world_tick)))))return null;
    if(withWest&&(!westPair||rooms.length!==2||!rooms.some(x=>x.id===westPair.creekRoomId&&x.owner_id===ownerId&&
       x.status===RoomStatus.CLOSED&&frame(x.world_tick))))return null;
    if(users.length!==1||u?.id!==ownerId||members.length!==1||v?.room_id!==roomId||v.user_id!==ownerId||
       v.role!==RoomRole.OWNER||!whole(v.joined_at)||!whole(v.last_seen_at)||v.last_seen_at<v.joined_at||
       !(v.snapshot_blob instanceof Uint8Array)||v.snapshot_blob.length===0||v.snapshot_blob.length>65536||
       equip.length!==1||g?.user_id!==ownerId||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
       rooms.length!==(withCreekOrchard?3:withWest?2:1)||r?.id!==roomId||r.owner_id!==ownerId||r.status!==RoomStatus.CLOSED||!frame(r.world_tick)||
       u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||!whole(u.max_hp)||u.hp>u.max_hp||
       !finite(u.pos_x)||!finite(u.pos_y)||u.pos_z!==0||requireDry&&!dry(u.pos_x,u.pos_y)||!whole(u.dir)||u.dir>3||
       u.state_flag!==0||u.carrying_entity_id!==null||u.held_item_id!==0&&u.held_item_id!==null||
       u.weapon_id!==0&&u.weapon_id!==null||u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||
       u.talent_json!=='[]'||u.inventory_json!==emptyLedger)return null;
    const ledger=observePlayerLedger(db,ownerId),equipment=loadPlayerEquipmentState(db,ownerId),p=decodePacket(v.snapshot_blob);
    if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0||
       equipment.corrupt||equipment.equipment.length!==0||p.op!==PacketOp.FULL||p.tick!==r.world_tick||
       p.ackedSeq!==-1||p.bytesConsumed!==v.snapshot_blob.length||p.removed.length!==0)return null;
    const rs=p.upserts.filter(e=>e.kind===EntityKind.ROOM),actors=p.upserts.filter(e=>e.kind===EntityKind.PLAYER),a=actors[0];
    // The original resident's true motion is a separate native channel,
    // not a wire FULL actor and not a source inferred from this snapshot.
    if(rs.length!==1||rs[0]?.id!==roomId||actors.length!==1||p.upserts.length!==2||!a||a.id!==ownerId||
       a.fields.x!==dequantizePos(quantizePos(u.pos_x))||a.fields.y!==dequantizePos(quantizePos(u.pos_y))||
       a.fields.z!==0||a.fields.hp!==u.hp||a.fields.maxHp!==u.max_hp||a.fields.level!==1||a.fields.dir!==u.dir||
       a.fields.weaponId!==0||a.fields.heldItemId!==0||a.fields.stateFlag!==normal)return null;
    return Object.freeze({x:u.pos_x,y:u.pos_y,hp:u.hp,maxHp:u.max_hp,dir:u.dir,frame:r.world_tick,bytes:v.snapshot_blob,
      seenAt:v.last_seen_at,image:JSON.stringify([f?.fileScope,f?.installation,roomId,ownerId,r.world_tick,profile.split(',').map(k=>u[k]),
        v.joined_at,v.last_seen_at,Buffer.from(v.snapshot_blob).toString('base64'),g.equipment_json,g.saved_at])});
  }
  function carrier(room:RoomRuntime){
    const p=RoomRuntime.prototype.pinDawnTwoWaterlinesActor.call(room,file,world);
    const s=world.exportPlayerSnapshots(),one=s[0],body=p?.body,w=world.vitalsOf(ownerId),u=room.playerState(ownerId),
      ledger=room.exportPlayerLedgers().get(ownerId);
    if(!p?.current()||!body||s.length!==1||one?.userId!==ownerId||one.level!==1||one.exp!==0||one.z!==0||
       one.talent?.length!==0||one.equipment?.length!==0||(one.heldItemId??0)!==0||
       (world.weaponOf(ownerId)??0)!==0||!u||u.stateFlag!==normal||u.heldItemId!==0||u.weaponId!==0||
       u.aiWeaponRecipeHash!==''||u.carryingEntityId!==''||!w||w.downed!==false||!whole(w.hp)||w.hp<=0||!whole(w.maxHp)||
       Math.trunc(one.hp)!==w.hp||body.state!==BodyState.NORMAL||body.z!==0||body.vz!==0||body.radius!==RADIUS_PLAYER||
       body.carriedBy!==null||body.carrying!==null||one.x!==body.x||one.y!==body.y||!dry(body.x,body.y)||
       !ledger||ledger.counts.size!==0||ledger.total!==0||Object.keys(ledger.quests??{}).length!==0||
       (ledger.mainline??0)!==0||(ledger.witness?.length??0)!==0)return null;
    return Object.freeze({body,bodyRef:p.bodyRef,frame:world.frame,dir:u.dir,hp:w.hp,maxHp:w.maxHp,current:p.current});
  }
  function agrees(room:RoomRuntime,saved:NonNullable<ReturnType<typeof readProfile>>) {
    const live=carrier(room);
    return !!live&&live.body.x===saved.x&&live.body.y===saved.y&&live.dir===saved.dir&&live.hp===saved.hp&&
      live.maxHp===saved.maxHp&&live.frame===saved.frame&&room.state.meta.tick===saved.frame&&live.current();
  }
  function checkpoint(r:DawnTwoWaterlinesRoot,use:'admit'|'capture'){
    const v=readDawnTwoWaterlinesRoot(r,use,world,raw,'active'),room=actualRoom(),before=carrier(room);
    if(!v||v.file!==file||v.room!==room||!before||before.frame!==v.frame)return null;
    // Same original native V6 + reconnect FULL; the removal callback is
    // not used. True physical drain precedes terminal persistence.
    RoomRuntime.prototype.checkpointVisit.call(room,db,ownerId);
    if(raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
       [v.tick,roomId,ownerId,RoomStatus.CLOSED]).changes!==1)return null;
    const result=readProfile();
    return result&&result.seenAt>=v.nowMs&&agrees(room,result)&&before.current()&&
      readDawnTwoWaterlinesRoot(r,use,world,raw,'active')===v?result.image:null;
  }
  const mount=(root:DawnTwoWaterlinesRoot)=>hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle')&&
    mountDawnTwoWaterlineIncumbent(root,world,raw)&&hasCurrentDawnTwoWaterlineSources(root,world,raw,'idle');
  if(f.mode==='create'){
    if(!selected.install({mount,terrain:r=>installDawnTwoWaterlinesTerrain(r,world,raw),
        incumbent:r=>installDawnTwoWaterlineIncumbent(r,world,raw)}))
      throw Error('Private Dawn native initial terrain and role were not settled');
  }else{
    if(!selected.resume({mount,terrain:r=>resumeDawnTwoWaterlinesTerrain(r,world,raw),
      incumbent:r=>validateDawnTwoWaterlineIncumbentResume(r,world,raw),
      ...(withWest?{westPlayer:resumeDawnWestRoundtripPlayer}:{}),
      ...(withCreekOrchard?{coPlayer:resumeDawnCreekOrchardPlayer}:{}),
      player(root){
        const v=readDawnTwoWaterlinesRoot(root,'resume',world,raw,'active'),room=actualRoom(),saved=readProfile();
        if(!v||!saved||saved.image!==v.sections?.player||saved.frame!==v.frame||world.frame!==v.frame||
           room.state.meta.tick!==0)return false;
        const stable=()=>readDawnTwoWaterlinesRoot(root,'resume',world,raw,'active')===v&&readProfile()?.image===saved.image&&
          dry(saved.x,saved.y);
        const at:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:roomId,x:saved.x,y:saved.y,
          check:stable,holdUncertainGrant(){/* Scoped host owns and retires this unconfirmed root. */}});
        return RoomRuntime.prototype.joinDawnTwoWaterlinesSelected.call(room,file,world,root,at,
          {tick:saved.frame,snapshot:saved.bytes}).ok&&stable()&&agrees(room,saved)&&
          room.lastStartingInventory?.verdict==='SKIPPED'&&room.lastStartingInventory.total===0;
      }}))throw Error('Private Dawn same-file native cut could not be safely resumed');
  }

  const room=actualRoom();
  let link:DawnTwoWaterlinesPhoneBinding|null=null,handle:object|null=null;
  let journal:ReturnType<typeof bindDawnTwoWaterlineJournalOwner>=null,
    postal:ReturnType<typeof bindDawnPostalShiftJournalOwner>=null,
    bookmark:ReturnType<typeof bindDawnReturnBookmarkJournalOwner>=null;
  let motionHold=false,transportRetained:DawnOwnSelectedAttempt|null=null,verified:DawnOwnSelectedAttempt|null=null;
  let seenPhysicalClose=false,lastMotionAt:number|null=f.mode==='reopen'?readProfile()?.seenAt??null:null;
  const no=Object.freeze({status:'not-admitted'} as const),unknown=Object.freeze({status:'unconfirmed'} as const);
  const exact=(b:DawnTwoWaterlinesPhoneBinding,p:Phase)=>
    ownsDawnTwoWaterlinesPhoneBinding(b,file)&&b.raw===raw&&b.ownerId===ownerId&&b.visit===f.visit&&
    b.installation===f.installation&&f.current(p)&&b.current(p);
  const locked=()=>selected.retainedTurn()!==null||motionHold;
  const native=(h:object,b:DawnTwoWaterlinesPhoneBinding,p:Phase)=>
    h===handle&&b===link&&exact(b,p)&&world.frame===room.state.meta.tick&&carrier(room)?.current()===true;
  function read<T>(h:object,fn:(r:DawnTwoWaterlinesRoot)=>T){
    const b=link;
    return b&&native(h,b,'idle')?selected.readTurn(b,()=>native(h,b,'idle'),fn):null;
  }
  const asHold=(a:DawnTwoWaterlinesTurnAction):DawnOwnSelectedAttempt=>{
    const command:DawnOwnSelectedCommand=a.action==='report-at-office'?{op:a.action,ref:a.ref,aWet:a.aWet,bWet:a.bWet}:
      dawnOwnBookmarkOp(a.action)?{op:a.action,ref:a.ref}:
      dawnOwnPostalOp(a.action)?{op:a.action,ref:a.ref}:{op:a.action,ref:a.ref};
    return Object.freeze({attemptEpoch:a.attemptEpoch,command});
  };
  const unresolved=():DawnOwnSelectedAttempt|null=>{
    const kept=selected.retainedTurn();
    return transportRetained??(kept?asHold(kept):null);
  };
  const proofView=(h:object)=>read(h,r=>{
    const curtain=journal?.readOwnProgress(r),post=withPostal?postal?.readOwnProgress(r)??null:null,
      back=withBookmark?bookmark?.readOwnProgress(r)??null:null;
    // One current exact selected root. The independent newer row never
    // replaces the original office or postal relay acknowledgement.
    if(!curtain||withPostal&&!post||withBookmark&&!back||
       post&&!curtain.firstShiftEligible&&(post.chosen||post.letterRef!==null||post.last!==null))return null;
    if(back&&(back.lamp!==null||back.bookmark!==null||back.awaitingExactReadback)){
      const delivery=post?.last;
      if(!curtain.office||!post?.firstShiftComplete||post.custody!=='relay'||delivery?.action!=='deliver-postal')return null;
      for(const e of [back.lamp,back.bookmark]){
        if(e&&(e.officeReceiptRef!==curtain.office.ref||e.deliveryReceiptRef!==delivery.ref||
               e.letterRef!==delivery.letterRef||e.relayStationRef!==delivery.stationRef))return null;
      }
    }
    return Object.freeze({...curtain,postal:post,returnBookmark:back});
  });
  function exactReadback(c:DawnOwnSelectedCommand,attemptEpoch:string):boolean{
    if(!withPostal)return true;
    const wanted:DawnOwnSelectedAttempt={command:c,attemptEpoch},kept=selected.retainedTurn();
    // Even after a transport has displayed a proven result, an actual
    // native retained writer stays held and grants only this exact readback.
    return (!transportRetained||sameHold(transportRetained,wanted))&&
      (!kept||sameHold(asHold(kept),wanted));
  }
  function checkOwn(h:object,c:DawnOwnSelectedCommand,attemptEpoch:string){
    if(!exactReadback(c,attemptEpoch))return null;
    const back=bookmarkActionOf(c,attemptEpoch);
    if(back)return withBookmark?read(h,r=>bookmark?.checkOwn(r,back)??null):null;
    const post=postalActionOf(c,attemptEpoch);
    if(post)return withPostal?read(h,r=>postal?.checkOwn(r,post)??null):null;
    const water=waterActionOf(c,attemptEpoch);
    return water?read(h,r=>journal?.checkOwn(r,water)??null):null;
  }
  const readOffice=(h:object)=>read(h,r=>readDawnTwoWaterlineOfficeWaitStatus(r,world,raw)??
    (isDawnTwoWaterlineOfficeWaitPrimer(r,world,raw)?'priming' as const:null));
  const qualifies=(one:NonNullable<ReturnType<typeof carrier>>,cell:readonly [number,number])=>
    Math.floor(one.body.x)===cell[0]&&Math.floor(one.body.y)===cell[1]&&one.current();
  const officeFoot=(one:NonNullable<ReturnType<typeof carrier>>)=>{
    const [x,y]=DAWN_TOWN_TWO_WATERLINES_OFFICE.playerFoot;
    return qualifies(one,[x,y])&&one.body.x>=x+RADIUS_PLAYER&&one.body.x<=x+1-RADIUS_PLAYER&&
      one.body.y>=y+RADIUS_PLAYER&&one.body.y<=y+1-RADIUS_PLAYER;
  };
  type Wait=Readonly<{h:object;b:DawnTwoWaterlinesPhoneBinding;startFrame:number;deadline:number;priming:boolean}>;
  let waiting:Wait|null=null,waitTimer:ReturnType<typeof setTimeout>|null=null;
  function cancelWait(){
    if(waitTimer!==null)clearTimeout(waitTimer);
    waitTimer=null;waiting=null;
  }
  function officeCandidate(h:object){
    const b=link;
    if(!b||!native(h,b,'idle')||locked()||unresolved()!==null)return null;
    const p=proofView(h),one=carrier(room);
    if(!one||!p?.a||!p.b||p.office||p.awaitingExactReadback||p.postal?.awaitingExactReadback||
       p.returnBookmark?.awaitingExactReadback||!officeFoot(one))return null;
    return readOffice(h);
  }
  const canTickOffice=(w:Wait,status:ReturnType<typeof officeCandidate>):boolean=>
    status==='waiting'||status==='priming'&&w.priming&&world.frame-w.startFrame<4;
  function scheduleWait(w:Wait) {
    if(waiting!==w||waitTimer!==null)return false;
    waitTimer=setTimeout(()=>{
      waitTimer=null;
      try {
        if(waiting!==w||w.b!==link||w.h!==handle||world.frame<w.startFrame||
           world.frame-w.startFrame>=WorldSim.WORLD_DAY_SEC*TICK_HZ||performance.now()>=w.deadline||
           !canTickOffice(w,officeCandidate(w.h))){cancelWait();return;}
        const p=carrier(room),progress=proofView(w.h),t=room.clock.nowMs();
        if(!p||!progress?.a||!progress.b||progress.office||progress.awaitingExactReadback||!whole(t)||lastMotionAt!==null&&t<lastMotionAt){cancelWait();return;}
        // Never catch up. One true native step at most, only on the exact
        // still attached and deliberately waiting owner in the old office.
        if(lastMotionAt!==null&&t-lastMotionAt<TICK_MS){scheduleWait(w);return;}
        const {body}=p,x=body.x,y=body.y;
        if(!RoomRuntime.prototype.advanceDawnTwoWaterlinesSelected.call(room,file,world,w.b)){
          motionHold=true;cancelWait();return;
        }
        lastMotionAt=t;
        const after=carrier(room),readAfter=proofView(w.h);
        if(!native(w.h,w.b,'idle')||!after||after.body!==body||after.bodyRef!==p.bodyRef||!officeFoot(after)||
           body.x!==x||body.y!==y||after.hp!==p.hp||after.maxHp!==p.maxHp||after.dir!==p.dir||
           world.frame!==p.frame+1||JSON.stringify(readAfter)!==JSON.stringify(progress)){
          motionHold=true;cancelWait();return;
        }
        if(canTickOffice(w,officeCandidate(w.h)))scheduleWait(w);else cancelWait();
      }catch{motionHold=true;cancelWait();}
    },Math.ceil(TICK_MS));
    waitTimer.unref();
    return true;
  }
  type Progress=NonNullable<ReturnType<typeof proofView>>;
  const actionsOpen=(p:Progress)=>!locked()&&!unresolved()&&!p.awaitingExactReadback&&
    !p.postal?.awaitingExactReadback&&!p.returnBookmark?.awaitingExactReadback&&waiting===null;
  function postalOffer(h:object,op:DawnOwnPostalOp,p:Progress):'offered'|'not-offered'|'unknown'{
    if(!withPostal||!p.postal||!actionsOpen(p))return 'unknown';
    if(!p.a||!p.b||!p.office||!p.firstShiftEligible)return 'not-offered';
    // The owner binder samples the actual site/body and station authority.
    // Position, an old office badge, and the published custody are not offers.
    return read(h,r=>postal?.offerOwn(r,op)??null)??'unknown';
  }
  function waterOffers(h:object,one:NonNullable<ReturnType<typeof carrier>>,p:Progress){
    const ops:DawnOwnWaterOp[]=[];
    if(actionsOpen(p)){
      if(!p.a&&qualifies(one,DAWN_TOWN_TWO_WATERLINES.A.foot))ops.push('read-a');
      if(!p.b&&qualifies(one,DAWN_TOWN_TWO_WATERLINES.B.foot))ops.push('read-b');
      if(p.a&&p.b&&!p.office&&officeFoot(one)&&readOffice(h)==='ready')ops.push('report-at-office');
    }
    return Object.freeze(ops);
  }
  function postalOffers(h:object,p:Progress):readonly DawnOwnPostalOp[]{
    const post=p.postal;
    if(!post||!p.office||!p.firstShiftEligible||post.firstShiftComplete||!actionsOpen(p))return [];
    const proposed:readonly DawnOwnPostalOp[]=!post.chosen?['choose-postal']:
      post.custody==='owner'?['deliver-postal','return-postal']:['take-postal'];
    // The two possible owner-custody actions use one current proof root.
    return read(h,r=>proposed.filter(op=>postal?.offerOwn(r,op)==='offered'))??[];
  }
  function bookmarkOffer(h:object,op:DawnOwnBookmarkOp,p:Progress):'offered'|'not-offered'|'unknown'{
    if(!withBookmark||!p.returnBookmark||!actionsOpen(p))return 'unknown';
    if(!p.office||!p.postal?.firstShiftComplete||p.postal.custody!=='relay')return 'not-offered';
    return read(h,r=>bookmark?.offerOwn(r,op)??null)??'unknown';
  }
  function bookmarkOffers(h:object,p:Progress):readonly DawnOwnBookmarkOp[]{
    const back=p.returnBookmark;
    if(!back||back.bookmark)return [];
    const op=back.lamp?'keep-bookmark':'read-lamp';
    return bookmarkOffer(h,op,p)==='offered'?[op]:[];
  }
  function offer(h:object,c:DawnOwnSelectedCommand):'offered'|'not-offered'|'used'|'unknown' {
    const p=proofView(h),one=carrier(room);
    if(!p||!one)return 'unknown';
    if(withPostal){
      // Check durable originals across all journals present in this format.
      // A third-format read must not fall back to only the older ref space.
      const used=read(h,r=>(withBookmark?bookmark:postal)?.ownsUsedRef(r,c.ref)??null);
      if(used===null)return 'unknown';
      if(used)return 'used';
    }
    if(dawnOwnBookmarkOp(c.op))return withBookmark?bookmarkOffer(h,c.op,p):'not-offered';
    if(dawnOwnPostalOp(c.op))return postalOffer(h,c.op,p);
    if(c.op!=='read-a'&&c.op!=='read-b'&&c.op!=='report-at-office')return 'unknown';
    if(!waterOffers(h,one,p).includes(c.op))return 'not-offered';
    if(c.op==='report-at-office'&&(c.aWet!==p.a?.wet||c.bWet!==p.b?.wet))return 'not-offered';
    return 'offered';
  }
  type JournalTurn<A>=Readonly<{
    prepareInRoot(root:DawnTwoWaterlinesRoot,action:A):object|null;
    confirmPreparedIdle(root:DawnTwoWaterlinesRoot,ticket:object):object|null;
    appendInRoot(root:DawnTwoWaterlinesRoot,ticket:object):void;
    confirmCommittedIdle(root:DawnTwoWaterlinesRoot,ticket:object):object|null;
  }>;
  function runJournal<A>(h:object,attempt:Parameters<typeof selected.runTurn>[1],b:DawnTwoWaterlinesPhoneBinding,
      binder:JournalTurn<A>,action:A){
    let pending:object|null=null,verifiedPending:object|null=null;
    return selected.runTurn(h,attempt,b,(stage,r)=>{
      if(stage==='prepare-live'){pending=binder.prepareInRoot(r,action);return pending!==null;}
      if(stage==='confirm-prepared'&&pending){verifiedPending=binder.confirmPreparedIdle(r,pending);return verifiedPending!==null;}
      if(stage==='append-live'&&verifiedPending){binder.appendInRoot(r,verifiedPending);return true;}
      if(stage==='confirm-append'&&verifiedPending)return binder.confirmCommittedIdle(r,verifiedPending)!==null;
      return false;
    });
  }
  let reported: DawnOwnSelectedAttempt|null=null;
  const app:DawnTwoWaterlinesNativeApplication=Object.freeze({
    file,room,world,
    ready(){return f.current('idle')&&!motionHold;},
    attach(b) {
      if(link!==null||handle!==null||motionHold||!exact(b,'idle'))return no;
      if(room.members.size===0){
        const empty=observePlayerLedger(db,ownerId);
        if(!dry(origin.x,origin.y)||empty.kind!=='canonical-empty'||empty.ledger.total!==0||empty.ledger.counts.size!==0)return no;
        const admitted=selected.admit(b,root=>{
          const r=readDawnTwoWaterlinesRoot(root,'admit',world,raw,'active');
          if(!r||r.room!==room||!exact(b,'active'))return false;
          const at:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:null,x:origin.x,y:origin.y,
            check(phase:Parameters<TrustedVisitLanding['check']>[0]){
              if(!exact(b,'active')||!readDawnTwoWaterlinesRoot(root,'admit',world,raw,'active')||!dry(origin.x,origin.y))return false;
              if(phase==='empty')return room.members.size===0&&world.playerCount===0;
              const p=world.physics.bodies.get(ownerId);
              return p?.id===ownerId&&p.x===origin.x&&p.y===origin.y&&p.z===0&&world.playerCount===1&&
                room.members.get(ownerId)?.role===RoomRole.OWNER;
            },holdUncertainGrant(){motionHold=true;}});
          return RoomRuntime.prototype.joinDawnTwoWaterlinesSelected.call(room,file,world,root,at,null).ok&&
            at.check('written')&&checkpoint(root,'admit')!==null&&room.lastStartingInventory?.verdict==='SKIPPED'&&
            room.lastStartingInventory.total===0;
        });
        if(!admitted)return unknown;
      }
      if(!carrier(room)?.current()||!exact(b,'idle'))return unknown;
      const h=Object.freeze({});
      handle=h;link=b;seenPhysicalClose=false;
      const bound=read(h,r=>{
        journal??=bindDawnTwoWaterlineJournalOwner(r,world,raw);
        if(withPostal)postal??=bindDawnPostalShiftJournalOwner(r,world,raw);
        if(withBookmark)bookmark??=bindDawnReturnBookmarkJournalOwner(r,world,raw);
        return journal!==null&&(!withPostal||postal!==null)&&(!withBookmark||bookmark!==null);
      });
      return bound===true&&native(h,b,'idle')?Object.freeze({status:'bound' as const,handle:h}):unknown;
    },
    confirms(h,b){return native(h,b,'idle');},
    frameOf(h,b,phase){return native(h,b,phase)&&frame(world.frame)?world.frame:null;},
    observeClosed(b,h,possible){
      if(!ownsDawnTwoWaterlinesPhoneBinding(b,file)||!b.observedClosed())return false;
      if(link===null)return h===null&&possible===null;
      if(link!==b||(h!==null&&h!==handle)||!carrier(room)?.current()||
         possible!==null&&transportRetained!==null&&!sameHold(possible,transportRetained)||
         withPostal&&possible!==null&&!exactReadback(possible.command,possible.attemptEpoch))return false;
      if(possible!==null)transportRetained=possible;
      cancelWait();handle=null;link=null;verified=null;seenPhysicalClose=true;return true;
    },
    view(h):DawnTwoWaterlinesNativeProjection|null {
      const p=proofView(h),one=carrier(room);
      if(!p||!one)return null;
      const pending=unresolved(),shown=pending&&reported&&sameHold(pending,reported)?null:pending;
      if(pending&&!exactReadback(pending.command,pending.attemptEpoch)||
         (p.postal?.awaitingExactReadback||p.returnBookmark?.awaitingExactReadback)&&!pending)return null;
      const office=officeCandidate(h);
      if(waiting!==null&&(waiting.h!==h||!canTickOffice(waiting,office)))cancelWait();
      const officeWait=waiting!==null?(office==='priming'?'priming' as const:'waiting' as const):
        office==='waiting'||office==='priming'?'available' as const:'unavailable' as const;
      const head=Object.freeze({
        map:DAWN_OWN_WATER_MAP,fixed:DAWN_OWN_WATER_FIXED,visit:DAWN_OWN_WATER_VISIT,
        frame:one.frame,x:one.body.x,y:one.body.y,move:!locked()&&shown===null&&
          !p.awaitingExactReadback&&!p.postal?.awaitingExactReadback&&
          !p.returnBookmark?.awaitingExactReadback&&waiting===null,
      });
      const oldOffice=p.office&&p.firstShiftEligible?Object.freeze({...p.office,firstShiftEligible:true as const}):null;
      const water=waterOffers(h,one,p);
      if(!p.postal){
        // This type guard cannot downgrade an actual v2 file: proofView
        // above refused it without legitimate postal state.
        const c=shown?.command;
        const held=shown&&c&&!isDawnOwnPostalCommand(c)&&!isDawnOwnBookmarkCommand(c)?
          Object.freeze({command:c,attemptEpoch:shown.attemptEpoch}):null;
        if(shown&&!held)return null;
        return Object.freeze({...head,operations:water,held,a:p.a,b:p.b,officeWait,office:oldOffice});
      }
      const {chosen,letterRef,custody,firstShiftComplete,last}=p.postal;
      const post=Object.freeze({chosen,letterRef,custody,firstShiftComplete,last});
      const operations=Object.freeze([...water,...postalOffers(h,p)]);
      if(p.returnBookmark){
        const {lamp,bookmark:localBookmark}=p.returnBookmark;
        return Object.freeze({...head,operations:Object.freeze([...operations,...bookmarkOffers(h,p)]),
          held:shown,a:p.a,b:p.b,officeWait,office:oldOffice,postal:post,
          returnBookmark:Object.freeze({lamp,bookmark:localBookmark})});
      }
      const c=shown?.command;
      const held=shown&&c&&!isDawnOwnBookmarkCommand(c)?Object.freeze({command:c,attemptEpoch:shown.attemptEpoch}):null;
      if(shown&&!held)return null;
      return Object.freeze({...head,operations,held,a:p.a,b:p.b,officeWait,office:oldOffice,postal:post});
    },
    requestOfficeWait(h){
      const b=link;
      if(!b||!native(h,b,'idle'))return 'unconfirmed';
      const status=officeCandidate(h);
      if(waiting!==null)return waiting.h===h&&waiting.b===b&&canTickOffice(waiting,status)&&
        (status==='priming'||status==='waiting')?status:'not-eligible';
      if(status!=='waiting'&&status!=='priming')return 'not-eligible';
      const w=Object.freeze({h,b,startFrame:world.frame,deadline:performance.now()+WorldSim.WORLD_DAY_SEC*1000+60_000,
        priming:status==='priming'});
      waiting=w;
      try{return scheduleWait(w)?status:'unconfirmed';}catch{cancelWait();return 'unconfirmed';}
    },
    cancelOfficeWait(h){
      const b=link;
      if(!b||!native(h,b,'idle')||waiting!==null&&waiting.h!==h)return false;
      cancelWait();return true;
    },
    move(h,dir:DawnOwnWaterDirection){
      const b=link,p=proofView(h),one=carrier(room),now=room.clock.nowMs();
      if(!b||!p||!one||!native(h,b,'idle')||!actionsOpen(p)||
         !Object.hasOwn(offsets,dir)||!whole(now)||lastMotionAt!==null&&now-lastMotionAt<TICK_MS)return false;
      const {body}=one,[dx,dy]=offsets[dir],sx=body.x,sy=body.y,distance=BASE_MOVE_SPEED*TICK_MS/1000;
      const x=sx+dx*distance,y=sy+dy*distance;
      if(!dry(x,y)||!dry((x+sx)/2,(y+sy)/2))return false;
      if(!RoomRuntime.prototype.advanceDawnTwoWaterlinesSelected.call(room,file,world,b)){motionHold=true;return false;}
      lastMotionAt=now;
      if(!native(h,b,'idle')||world.frame!==one.frame+1||body.x!==sx||body.y!==sy){motionHold=true;return false;}
      const moved=RoomRuntime.prototype.moveDawnTwoWaterlinesSelected.call(room,file,world,b,{tick:world.frame,x,y,z:0,speedMul:1});
      if(!native(h,b,'idle')||Math.hypot(body.x-sx,body.y-sy)>distance+1e-6||!dry((body.x+sx)/2,(body.y+sy)/2)){
        motionHold=true;return false;
      }
      return moved.allowed;
    },
    offered:offer,
    act(h,attempt){
      const b=link,j=journal,q=postal,l=bookmark;
      if(!b||!j||withPostal&&!q||withBookmark&&!l||!native(h,b,'idle')||locked()||unresolved())return 'unconfirmed';
      const d=readDawnTwoWaterlinesAttempt(file,h,attempt,'idle');
      if(!d||d.attemptEpoch!==b.epoch)return 'unconfirmed';
      const back=bookmarkActionOf(d.command,d.attemptEpoch),p=postalActionOf(d.command,d.attemptEpoch),
        w=waterActionOf(d.command,d.attemptEpoch);
      if(back&&(!withBookmark||!l)||p&&(!withPostal||!q)||!back&&!p&&!w)return 'unconfirmed';
      const verdict=offer(h,d.command);
      if(verdict!=='offered'){
        if(!withPostal||verdict==='not-offered')return 'not-run';
        transportRetained=Object.freeze({command:d.command,attemptEpoch:d.attemptEpoch});
        return 'unconfirmed';
      }
      const result=back&&l?runJournal(h,attempt,b,l,back):p&&q?runJournal(h,attempt,b,q,p):
        w?runJournal(h,attempt,b,j,w):null;
      if(!result||result.status==='unconfirmed')
        transportRetained=Object.freeze({command:d.command,attemptEpoch:d.attemptEpoch});
      return result?.status??'unconfirmed';
    },
    check(h,c,attemptEpoch){
      verified=null;
      const found=checkOwn(h,c,attemptEpoch);
      if(found?.status!=='confirmed')return 'unconfirmed';
      verified=Object.freeze({command:c,attemptEpoch});
      return 'historical';
    },
    ...(withPostal?{
      postalReceipt(h:object,c:DawnOwnPostalCommand,attemptEpoch:string){
        // Exact durable original request, not the latest station action or an
        // offer, and never mutates the verified or retained transport record.
        if(!exactReadback(c,attemptEpoch))return null;
        const action=postalActionOf(c,attemptEpoch);
        if(!action)return null;
        const found=read(h,r=>postal?.checkOwn(r,action)??null);
        return found?.status==='confirmed'?found.receipt:null;
      },
    }:{}),
    ...(withBookmark?{
      bookmarkReceipt(h:object,c:DawnOwnBookmarkCommand,attemptEpoch:string){
        // Historical returns are exact readback, not a current offer, a
        // replay, or an observation of a lamp's illumination.
        if(!exactReadback(c,attemptEpoch))return null;
        const action=bookmarkActionOf(c,attemptEpoch);
        if(!action)return null;
        const found=read(h,r=>bookmark?.checkOwn(r,action)??null);
        return found?.status==='confirmed'?found.receipt:null;
      },
    }:{}),
    releaseVerifiedRetained(h,wanted){
      if(!verified||!sameHold(wanted,verified)||!link||!native(h,link,'idle'))return false;
      const found=checkOwn(h,wanted.command,wanted.attemptEpoch);
      if(found?.status!=='confirmed'||transportRetained!==null&&!sameHold(transportRetained,wanted))return false;
      transportRetained=null;verified=null;reported=wanted;
      // If SQLite itself was ever uncertain, keep the native writer held.
      // A proven readback releases only the physical transport's display,
      // not the native file writer, motion, repeat submit or terminal seal.
      return true;
    },
    captureAfterDrain(){
      const drained=()=>seenPhysicalClose&&link===null&&handle===null&&waiting===null&&waitTimer===null&&transportRetained===null&&!locked();
      return drained()&&selected.capture({drained,terrain:r=>captureDawnTwoWaterlinesWater(r,world,raw),
        player:r=>checkpoint(r,'capture'),incumbent:r=>captureDawnTwoWaterlineIncumbent(r,world,raw)});
    },
  });
  if(!withWest&&!withCreekOrchard)apps.set(app,Object.freeze({file,room,world}));
  if(withCreekOrchard)creekOrchardOriginOps.set(app,Object.freeze({
    allowsDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object){
      const active=selected.creekOrchard?.read();
      return active?.visit===0&&active.region==='dawn'&&native(h,b,'idle')&&
        !locked()&&unresolved()===null&&waiting===null&&waitTimer===null;
    },
    retire(b:DawnTwoWaterlinesPhoneBinding,h:object){
      const active=selected.creekOrchard?.read();
      if(active?.visit!==1||active.region!=='creek'||link!==b||handle!==h||!ownsDawnTwoWaterlinesPhoneBinding(b,file)||
         !b.observedClosed()||!sameWestOriginAbsence()||unresolved()!==null||motionHold||
         waiting!==null||waitTimer!==null)return false;
      handle=null;link=null;verified=null;reported=null;seenPhysicalClose=true;return true;
    },
    capture(actor:CreekOrchardActor,proof:OwnedDirectPlayDrain){
      const drained=()=>actor!==null&&link===null&&handle===null&&waiting===null&&waitTimer===null&&
        transportRetained===null&&!locked()&&ownsDawnCreekOrchardActorTransport(selected,actor,proof);
      return drained()&&selected.capture({drained,terrain:r=>captureDawnTwoWaterlinesWater(r,world,raw),
        player:r=>checkpoint(r,'capture'),coPlayer:captureDawnCreekOrchardPlayer,
        incumbent:r=>captureDawnTwoWaterlineIncumbent(r,world,raw)});
    },
  }));
  if(withWest)westOriginOps.set(app,Object.freeze({
    allowsDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object){
      // A true WEST turn cannot overtake any local journal or office tick.
      return selected.westRoundtrip?.read()?.visit===0&&native(h,b,'idle')&&
        !locked()&&unresolved()===null&&waiting===null&&waitTimer===null;
    },
    retire(b:DawnTwoWaterlinesPhoneBinding,h:object){
      const now=selected.westRoundtrip?.read();
      // The same physical C positively closed *after* the only native writer
      // moved to the next visit. No application callback can detach a live or
      // merely uncertain local journal operation.
      if(!now||now.visit!==1||link!==b||handle!==h||!ownsDawnTwoWaterlinesPhoneBinding(b,file)||
         !b.observedClosed()||!sameWestOriginAbsence()||unresolved()!==null||motionHold||
         waiting!==null||waitTimer!==null)return false;
      handle=null;link=null;verified=null;reported=null;seenPhysicalClose=true;return true;
    },
    capture(actor:WestActor,proof:OwnedDirectPlayDrain){
      const drained=()=>link===null&&handle===null&&waiting===null&&waitTimer===null&&
        transportRetained===null&&!locked()&&ownsDawnWestRoundtripActorTransport(selected,actor,proof);
      return drained()&&selected.capture({drained,terrain:r=>captureDawnTwoWaterlinesWater(r,world,raw),
        player:r=>checkpoint(r,'capture'),westPlayer:captureDawnWestRoundtripPlayer,
        incumbent:r=>captureDawnTwoWaterlineIncumbent(r,world,raw)});
    },
  }));
  function sameWestOriginAbsence():boolean{
    return room.members.size===0&&world.playerCount===0&&!world.physics.bodies.has(ownerId);
  }
  return app;
}

export async function selectOriginalDawnTwoWaterlinesPrivatePlay(choice:Choice,phone:OriginalDawnTwoWaterlinesPhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession){
  const fixed=Object.freeze({...choice});
  if((fixed.format!==undefined&&fixed.format!==DAWN_TWO_WATERLINES_POSTAL_FORMAT&&
      fixed.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT)||phone.format!==fixed.format)
    throw Error('The private Dawn file and phone formats must match the explicit selection');
  const selectedOwner=await selectOriginalDawnTwoWaterlinesOwner({
    edition:fixed.edition,roomId:fixed.roomId,worldSaveId:fixed.worldSaveId,saveEpoch:fixed.saveEpoch,
  },accounts,controller,session);
  if(!selectedOwner)throw Error('No existing current owner custody for this separately selected Dawn file');
  const selectedView=readOriginalDawnTwoWaterlinesOwner(selectedOwner);
  if(!selectedView)throw Error('Private Dawn owner selection lost before preparing phone');
  const prepared=await prepareOriginalDawnTwoWaterlinesPhone(phone,accounts,controller);
  if(readOriginalDawnTwoWaterlinesOwner(selectedOwner)!==selectedView)throw Error('Current private Dawn owner changed during phone preflight');
  const constructorTicket=Object.freeze({[nativeSelectionBrand]:true as const});
  nativeSelections.set(constructorTicket,Object.freeze({owner:selectedOwner,choice:fixed,operator:null}));
  let selected:Selected;
  try{selected=await selectOriginalDawnTwoWaterlinesFile(selectedOwner,fixed,constructorTicket);}
  finally{nativeSelections.delete(constructorTicket);}
  try{
    if(readDawnTwoWaterlinesFile(selected.file)?.format!==(fixed.format??'two-waterlines-v1'))
      throw Error('The native Dawn file did not match the selected private format');
    const app=assemble(selected),service=chooseOriginalDawnTwoWaterlinesPhoneService(prepared,app,accounts,controller);
    return Object.freeze({service,closeConfirmedTerminal:()=>selected.closeTerminal()});
  }catch(e){selected.releaseUntouchedCold();throw e;}
}

/** Existing-account operator only: actual same-peer confirmation precedes
 * native construction; a stopped game drain and an actual sealed file
 * precede the separate positive cold receipt. This does not bind a listener. */
export async function selectDawnBookmarkOperatorPrivatePlay(selection:DawnBookmarkOperatorSelection,
    phone:OriginalDawnTwoWaterlinesPhoneChoice){
  const picked=consumeDawnBookmarkOperatorSelection(selection);
  if(!picked)throw Error('Private Dawn operator selection absent, stale or already consumed');
  const {choice,construction,accounts,controller,session}=picked;
  const current=()=>currentDawnBookmarkOperatorConstruction(construction);
  const demand=()=>{if(!current())throw Error('Private Dawn actual confirmed control is no longer current');};
  let selected:Selected|null=null;
  let service:ReturnType<typeof chooseOriginalDawnTwoWaterlinesPhoneService>|null=null;
  try{
    if(choice.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT||phone.format!==choice.format)
      throw Error('Private Dawn operator and phone need the identical explicit @3 format');
    const {edition,roomId,worldSaveId,saveEpoch,path,format}=choice;
    const head={edition,roomId,worldSaveId,saveEpoch,path,format} as const;
    const fixed:Choice=choice.mode==='create'
      ?Object.freeze({...head,mode:'create',displayName:choice.displayName} as const)
      :Object.freeze({...head,mode:'reopen',installation:choice.previousTerminal.installation} as const);
    demand();
    const owner=await selectOriginalDawnTwoWaterlinesOwner({edition,roomId,worldSaveId,saveEpoch},accounts,controller,session);
    demand();
    if(!owner)throw Error('Private Dawn operator lacks the selected existing owner custody');
    const initial=readOriginalDawnTwoWaterlinesOwner(owner);
    if(!initial)throw Error('Private Dawn operator owner lost before phone preparation');
    demand();
    const prepared=await prepareOriginalDawnTwoWaterlinesPhone(phone,accounts,controller);
    demand();
    if(readOriginalDawnTwoWaterlinesOwner(owner)!==initial)throw Error('Private Dawn operator owner changed during phone preparation');
    const ticket=Object.freeze({[nativeSelectionBrand]:true as const});
    nativeSelections.set(ticket,Object.freeze({owner,choice:fixed,operator:construction}));
    try{
      demand();
      selected=await selectOriginalDawnTwoWaterlinesFile(owner,fixed,ticket);
      demand();
    }finally{nativeSelections.delete(ticket);}
    const exactFile=selected;
    if(!exactFile||readDawnTwoWaterlinesFile(exactFile.file)?.format!==DAWN_TWO_WATERLINES_BOOKMARK_FORMAT)
      throw Error('Private Dawn operator file did not retain the exact @3 format');
    const app=assemble(exactFile);
    demand();
    const exactService=chooseOriginalDawnTwoWaterlinesPhoneService(prepared,app,accounts,controller);
    service=exactService;
    if(!completeDawnBookmarkOperatorConstruction(construction))
      throw Error('Private Dawn operator native construction not positively confirmed');
    return Object.freeze({service:exactService,closeConfirmedOperatorTerminal(proof:OwnedDirectPlayDrain){
      return exactService.confirmedTerminalAfterPhysicalDrain(proof)?exactFile.closeOperatorTerminal():null;
    }});
  }catch(e){
    // A merely unconfirmed native open or commit is never described as an
    // untouched file. Preserve the actual lease; neither erase nor reopen.
    try{service?.stop();}catch{/* A failed stop cannot authorize release. */}
    selected?.holdOperatorSelection();
    failDawnBookmarkOperatorConstruction(construction);
    throw e;
  }
}

/** v4 may use the old native predecessor implementation, never its @3
 * protocol. The only entrance is a one-use genuine control C/S selection;
 * the returned predecessor has no legacy application's nominal registration. */
export async function selectDawnWestRoundtripOriginApplication(grant:DawnWestRoundtripOperatorSelection){
  const pending=consumeDawnWestRoundtripOperatorSelection(grant);
  if(!pending)throw Error('WEST control selection unavailable');
  const {owner,choice,construction}=pending;
  let selected:Selected|null=null;
  const current=()=>currentDawnWestRoundtripOperatorConstruction(construction);
  try{
    const pair=readOriginalDawnWestRoundtripOwner(owner),origin=selectOriginalDawnTwoWaterlinesWestOriginOwner(owner);
    if(!pair||!origin||!current())throw Error('WEST paired choice is not current');
    const head={path:choice.path,format:DAWN_TWO_WATERLINES_WEST_FORMAT} as const;
    const fixed=choice.mode==='create'?Object.freeze({...head,mode:'create',displayName:choice.displayName} as const):
      Object.freeze({...head,mode:'reopen',installation:choice.previousTerminal.installation} as const);
    const west:DawnWestRoundtripSelectionScope=Object.freeze({owner,current,
      previousTerminal:choice.mode==='reopen'?choice.previousTerminal:null});
    const ticket=Object.freeze({[nativeSelectionBrand]:true as const});
    nativeSelections.set(ticket,Object.freeze({owner:origin,choice:fixed,operator:null,west}));
    try{
      if(!current())throw Error('WEST native selection became stale before open');
      selected=await selectOriginalDawnTwoWaterlinesFile(origin,fixed,ticket);
    }finally{nativeSelections.delete(ticket);}
    if(!current()||!selected.westRoundtrip)throw Error('WEST native selection not proved');
    const app=assemble(selected,west),ops=westOriginOps.get(app);
    if(!ops||!current())throw Error('WEST paired Dawn predecessor not mounted');
    return Object.freeze({...pending,selected,app,ops});
  }catch(e){
    selected?.holdOperatorSelection();
    holdDawnWestRoundtripOperatorConstruction(construction);
    throw e;
  }
}

/** Mount only the Dawn predecessor on the selected new @5 physical file
 * and only via the actual control C/S. This never selects an @4 pair. */
export async function selectDawnCreekOrchardOriginApplication(grant:DawnCreekOrchardOperatorSelection){
  const pending=consumeDawnCreekOrchardOperatorSelection(grant);
  if(!pending)throw Error('Creek chapter control selection unavailable');
  const {owner,choice,construction}=pending;
  let selected:Selected|null=null;
  const current=()=>currentDawnCreekOrchardOperatorConstruction(construction);
  try{
    const original=readOriginalDawnCreekOrchardOwner(owner),
      originOwner=selectOriginalDawnTwoWaterlinesCreekOrchardOriginOwner(owner);
    if(!original||!originOwner||!current())throw Error('Selected trio is not current');
    const head={path:choice.path,format:ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT} as const;
    const fixed=choice.mode==='create'?Object.freeze({...head,mode:'create',displayName:choice.displayName} as const):
      Object.freeze({...head,mode:'reopen',installation:choice.previousTerminal.installation} as const);
    const creekOrchard:DawnCreekOrchardSelectionScope=Object.freeze({owner,current,
      markTouched:()=>markDawnCreekOrchardOperatorFileTouched(construction),
      previousTerminal:choice.mode==='reopen'?choice.previousTerminal:null});
    const ticket=Object.freeze({[nativeSelectionBrand]:true as const});
    nativeSelections.set(ticket,Object.freeze({owner:originOwner,choice:fixed,operator:null,creekOrchard}));
    try{
      if(!current())throw Error('Creek chapter selection became stale before open');
      selected=await selectOriginalDawnTwoWaterlinesFile(originOwner,fixed,ticket);
    }finally{nativeSelections.delete(ticket);}
    if(!current()||!selected.creekOrchard)throw Error('Actual selected trio native file was not proved');
    const app=assemble(selected,undefined,creekOrchard),ops=creekOrchardOriginOps.get(app);
    if(!ops||!current())throw Error('The original Dawn predecessor did not mount on @5');
    return Object.freeze({...pending,selected,app,ops});
  }catch(e){
    selected?.holdOperatorSelection();
    holdDawnCreekOrchardOperatorConstruction(construction);
    throw e;
  }
}

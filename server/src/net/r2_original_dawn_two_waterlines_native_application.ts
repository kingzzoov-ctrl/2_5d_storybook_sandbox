/** Sole first-party composition of the new selected Dawn two-waterline
 * file, body, role, journal and private phone. No ordinary startup, map
 * registry, public ingress, production deploy, or account provisioning. */
import { Buffer } from 'node:buffer';
import { setTimeout,clearTimeout } from 'node:timers';
import { performance } from 'node:perf_hooks';
import { BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_HZ,TICK_MS } from '../../../shared/types/physics.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { EntityKind,StateFlagIndex } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { DAWN_OWN_WATER_FIXED,DAWN_OWN_WATER_MAP,DAWN_OWN_WATER_VISIT,equalDawnOwnWaterCommand,
  type DawnOwnWaterAttempt,type DawnOwnWaterCommand,type DawnOwnWaterDirection,type DawnOwnWaterOp }
  from '../../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';
import { readOriginalDawnTwoWaterlinesOwner,selectOriginalDawnTwoWaterlinesOwner,
  type OriginalDawnTwoWaterlinesOwner,type OriginalDawnTwoWaterlinesOwnerChoice }
  from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { selectOriginalDawnTwoWaterlinesFile,readDawnTwoWaterlinesFile,readDawnTwoWaterlinesRoot,
  type DawnTwoWaterlinesFile,type DawnTwoWaterlinesRoot,type DawnTwoWaterlinesPhase }
  from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import { RoomRole,RoomStatus,observePlayerLedger,loadPlayerEquipmentState,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY }
  from '../db/repo.ts';
import type { DawnTwoWaterlineAction } from '../db/r2_dawn_two_waterline_journal.ts';
import { DAWN_TOWN_TWO_WATERLINES,DAWN_TOWN_TWO_WATERLINES_OFFICE } from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import { installDawnTwoWaterlinesTerrain,resumeDawnTwoWaterlinesTerrain,hasCurrentDawnTwoWaterlineSources,
  captureDawnTwoWaterlinesWater } from '../sim/r2_dawn_two_waterlines_native.ts';
import { installDawnTwoWaterlineIncumbent,validateDawnTwoWaterlineIncumbentResume,mountDawnTwoWaterlineIncumbent,
  captureDawnTwoWaterlineIncumbent,readDawnTwoWaterlineOfficeWaitStatus,isDawnTwoWaterlineOfficeWaitPrimer } from '../npc/r2_dawn_two_waterline_office.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { RoomRuntime,type TrustedVisitLanding } from './room.ts';
import { bindDawnTwoWaterlineJournalOwner } from './r2_dawn_two_waterline_journal_owner.ts';
import { prepareOriginalDawnTwoWaterlinesPhone,chooseOriginalDawnTwoWaterlinesPhoneService,
  ownsDawnTwoWaterlinesPhoneBinding,readDawnTwoWaterlinesAttempt,
  type OriginalDawnTwoWaterlinesPhoneChoice,type DawnTwoWaterlinesPhoneBinding,
  type DawnTwoWaterlinesNativeApplication,type DawnTwoWaterlinesNativeProjection }
  from './r2_original_dawn_two_waterlines_private_service.ts';

const nativeSelectionBrand:unique symbol=Symbol('Dawn same-owner fixed application one-use construction');
export type DawnTwoWaterlinesNativeSelection=Readonly<{[nativeSelectionBrand]:true}>;
const nativeSelections=new WeakMap<DawnTwoWaterlinesNativeSelection,Readonly<{
  owner:OriginalDawnTwoWaterlinesOwner;choice:object;
}>>();
/** File-only consume; no exported issuer, alternate callbacks or registration. */
export function consumeDawnTwoWaterlinesNativeSelection(selection:DawnTwoWaterlinesNativeSelection,
    owner:OriginalDawnTwoWaterlinesOwner,choice:object):boolean {
  const mark=nativeSelections.get(selection);
  if(!mark||mark.owner!==owner||mark.choice!==choice||!Object.isFrozen(choice)||!readOriginalDawnTwoWaterlinesOwner(owner))return false;
  nativeSelections.delete(selection);
  return true;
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
type Choice=OriginalDawnTwoWaterlinesOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';installation:string}
)>;
type Phase=DawnTwoWaterlinesPhase;
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const frame=(n:unknown):n is number=>whole(n)&&n<=0xffffffff;
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const origin=Object.freeze({x:4.5,y:12.5}),normal=StateFlagIndex[BodyState.NORMAL];
const offsets={north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const;
const profile='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const sameHold=(a:DawnOwnWaterAttempt,b:DawnOwnWaterAttempt)=>
  a.attemptEpoch===b.attemptEpoch&&equalDawnOwnWaterCommand(a.command,b.command);
const actionOf=(c:DawnOwnWaterCommand,attemptEpoch:string):DawnTwoWaterlineAction=>
  c.op==='report-at-office'?{ref:c.ref,attemptEpoch,action:c.op,aWet:c.aWet,bWet:c.bWet}:{ref:c.ref,attemptEpoch,action:c.op};

function assemble(selected:Selected):DawnTwoWaterlinesNativeApplication {
  const {file,db,raw,world}=selected,f=readDawnTwoWaterlinesFile(file);
  if(!f)throw Error('Cannot compose an unknown private Dawn file');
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
      rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 2',[]),r=rooms[0];
    if(users.length!==1||u?.id!==ownerId||members.length!==1||v?.room_id!==roomId||v.user_id!==ownerId||
       v.role!==RoomRole.OWNER||!whole(v.joined_at)||!whole(v.last_seen_at)||v.last_seen_at<v.joined_at||
       !(v.snapshot_blob instanceof Uint8Array)||v.snapshot_blob.length===0||v.snapshot_blob.length>65536||
       equip.length!==1||g?.user_id!==ownerId||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
       rooms.length!==1||r?.id!==roomId||r.owner_id!==ownerId||r.status!==RoomStatus.CLOSED||!frame(r.world_tick)||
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
  let link:DawnTwoWaterlinesPhoneBinding|null=null,handle:object|null=null,journal:ReturnType<typeof bindDawnTwoWaterlineJournalOwner>=null;
  let motionHold=false,transportRetained:DawnOwnWaterAttempt|null=null,verified:DawnOwnWaterAttempt|null=null;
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
  const asHold=(a:DawnTwoWaterlineAction):DawnOwnWaterAttempt=>Object.freeze({attemptEpoch:a.attemptEpoch,
    command:a.action==='report-at-office'?{op:a.action,ref:a.ref,aWet:a.aWet,bWet:a.bWet}:{op:a.action,ref:a.ref}});
  const unresolved=():DawnOwnWaterAttempt|null=>transportRetained??(selected.retainedTurn()?asHold(selected.retainedTurn()!):null);
  const proofView=(h:object)=> read(h,r=>journal?.readOwnProgress(r)??null);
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
    if(!one||!p?.a||!p.b||p.office||p.awaitingExactReadback||!officeFoot(one))return null;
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
  function eligible(h:object,one:NonNullable<ReturnType<typeof carrier>>,p:NonNullable<ReturnType<typeof proofView>>){
    const ops:DawnOwnWaterOp[]=[];
    if(!locked()&&!unresolved()&&!p.awaitingExactReadback&&waiting===null){
      if(!p.a&&qualifies(one,DAWN_TOWN_TWO_WATERLINES.A.foot))ops.push('read-a');
      if(!p.b&&qualifies(one,DAWN_TOWN_TWO_WATERLINES.B.foot))ops.push('read-b');
      if(p.a&&p.b&&!p.office&&officeFoot(one)&&readOffice(h)==='ready')ops.push('report-at-office');
    }
    return Object.freeze(ops);
  }
  function offer(h:object,c:DawnOwnWaterCommand):'offered'|'not-offered'|'used'|'unknown' {
    const p=proofView(h),one=carrier(room);
    if(!p||!one)return 'unknown';
    if(!eligible(h,one,p).includes(c.op))return 'not-offered';
    if(c.op==='report-at-office'&&(c.aWet!==p.a?.wet||c.bWet!==p.b?.wet))return 'not-offered';
    return 'offered';
  }
  let reported: DawnOwnWaterAttempt|null=null;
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
      journal??=read(h,r=>bindDawnTwoWaterlineJournalOwner(r,world,raw));
      return journal&&native(h,b,'idle')?Object.freeze({status:'bound' as const,handle:h}):unknown;
    },
    confirms(h,b){return native(h,b,'idle');},
    frameOf(h,b,phase){return native(h,b,phase)&&frame(world.frame)?world.frame:null;},
    observeClosed(b,h,possible){
      if(!ownsDawnTwoWaterlinesPhoneBinding(b,file)||!b.observedClosed())return false;
      if(link===null)return h===null&&possible===null;
      if(link!==b||(h!==null&&h!==handle)||!carrier(room)?.current()||
         possible!==null&&transportRetained!==null&&!sameHold(possible,transportRetained))return false;
      if(possible!==null)transportRetained=possible;
      cancelWait();handle=null;link=null;verified=null;seenPhysicalClose=true;return true;
    },
    view(h):DawnTwoWaterlinesNativeProjection|null {
      const p=proofView(h),one=carrier(room);
      if(!p||!one)return null;
      const held=unresolved(),shown=held&&reported&&sameHold(held,reported)?null:held;
      const office=officeCandidate(h);
      if(waiting!==null&&(waiting.h!==h||!canTickOffice(waiting,office)))cancelWait();
      const officeWait=waiting!==null?(office==='priming'?'priming' as const:'waiting' as const):
        office==='waiting'||office==='priming'?'available' as const:'unavailable' as const;
      return Object.freeze({
        map:DAWN_OWN_WATER_MAP,fixed:DAWN_OWN_WATER_FIXED,visit:DAWN_OWN_WATER_VISIT,
        frame:one.frame,x:one.body.x,y:one.body.y,move:!locked()&&shown===null&&!p.awaitingExactReadback&&waiting===null,
        operations:eligible(h,one,p),held:shown,a:p.a,b:p.b,officeWait,
        office:p.office&&p.firstShiftEligible?Object.freeze({...p.office,firstShiftEligible:true as const}):null,
      });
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
      if(!b||!p||!one||!native(h,b,'idle')||waiting!==null||locked()||unresolved()!==null||p.awaitingExactReadback||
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
      const b=link,j=journal;
      if(!b||!j||!native(h,b,'idle')||locked()||unresolved())return 'unconfirmed';
      const d=readDawnTwoWaterlinesAttempt(file,h,attempt,'idle');
      if(!d||d.attemptEpoch!==b.epoch)return 'unconfirmed';
      if(offer(h,d.command)!=='offered')return 'not-run';
      const act=actionOf(d.command,d.attemptEpoch);
      let pending:object|null=null,verifiedPending:object|null=null;
      const result=selected.runTurn(h,attempt,b,(stage,r)=>{
        if(stage==='prepare-live'){pending=j.prepareInRoot(r,act);return pending!==null;}
        if(stage==='confirm-prepared'&&pending){verifiedPending=j.confirmPreparedIdle(r,pending);return verifiedPending!==null;}
        if(stage==='append-live'&&verifiedPending){j.appendInRoot(r,verifiedPending);return true;}
        if(stage==='confirm-append'&&verifiedPending)return j.confirmCommittedIdle(r,verifiedPending)!==null;
        return false;
      });
      if(result.status==='unconfirmed')transportRetained=Object.freeze({command:d.command,attemptEpoch:d.attemptEpoch});
      return result.status;
    },
    check(h,c,attemptEpoch){
      verified=null;
      const found=read(h,r=>journal?.checkOwn(r,actionOf(c,attemptEpoch))??null);
      if(found?.status!=='confirmed')return 'unconfirmed';
      verified=Object.freeze({command:c,attemptEpoch});
      return 'historical';
    },
    releaseVerifiedRetained(h,wanted){
      if(!verified||!sameHold(wanted,verified)||!link||!native(h,link,'idle'))return false;
      const found=read(h,r=>journal?.checkOwn(r,actionOf(wanted.command,wanted.attemptEpoch))??null);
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
  apps.set(app,Object.freeze({file,room,world}));
  return app;
}

export async function selectOriginalDawnTwoWaterlinesPrivatePlay(choice:Choice,phone:OriginalDawnTwoWaterlinesPhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession){
  const fixed=Object.freeze({...choice});
  const selectedOwner=await selectOriginalDawnTwoWaterlinesOwner({
    edition:fixed.edition,roomId:fixed.roomId,worldSaveId:fixed.worldSaveId,saveEpoch:fixed.saveEpoch,
  },accounts,controller,session);
  if(!selectedOwner)throw Error('No existing current owner custody for this separately selected Dawn file');
  const selectedView=readOriginalDawnTwoWaterlinesOwner(selectedOwner);
  if(!selectedView)throw Error('Private Dawn owner selection lost before preparing phone');
  const prepared=await prepareOriginalDawnTwoWaterlinesPhone(phone,accounts,controller);
  if(readOriginalDawnTwoWaterlinesOwner(selectedOwner)!==selectedView)throw Error('Current private Dawn owner changed during phone preflight');
  const constructorTicket=Object.freeze({[nativeSelectionBrand]:true as const});
  nativeSelections.set(constructorTicket,Object.freeze({owner:selectedOwner,choice:fixed}));
  let selected:Selected;
  try{selected=await selectOriginalDawnTwoWaterlinesFile(selectedOwner,fixed,constructorTicket);}
  finally{nativeSelections.delete(constructorTicket);}
  try{
    const app=assemble(selected),service=chooseOriginalDawnTwoWaterlinesPhoneService(prepared,app,accounts,controller);
    return Object.freeze({service,closeConfirmedTerminal:()=>selected.closeTerminal()});
  }catch(e){selected.releaseUntouchedCold();throw e;}
}

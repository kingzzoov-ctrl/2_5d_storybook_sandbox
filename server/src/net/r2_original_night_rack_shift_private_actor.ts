/** Sole actual owner actor and native movement/profile carriage for the
 * explicitly selected original Night Kiln rack shift. No new player equipment or loot. */
import { Buffer } from 'node:buffer';
import { BASE_MOVE_SPEED,TICK_MS,BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { NIGHT_OWN_RACK_SHIFT_LANDING as origin,NIGHT_OWN_RACK_SHIFT_SIDE as width,NIGHT_OWN_RACK_SHIFT_HEIGHT as height,NIGHT_OWN_RACK_SHIFT_SEED }
  from '../world/r2_night_own_rack_shift_layout.ts';
import { nightOwnRackShiftDryFoot } from '../world/r2_night_own_rack_shift_footing.ts';
import { EntityKind,FIELD_TABLE,ROOM_FIELD_TABLE,StateFlagIndex,type FieldSpec } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { equalOriginalNightOwnCommand,originalNightPhoneRef,type NightOwnDirection,type NightOwnHold }
  from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import { loadPlayerEquipmentState,observePlayerLedger,RoomRole,RoomStatus,savePlayerLedgers,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY } from '../db/repo.ts';
import { readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import { readOriginalNightOwnRackShiftFile,readOriginalNightOwnRackShiftWorldRoot,
  type OriginalNightOwnRackShiftFile,type OriginalNightOwnRackShiftPhase,type OriginalNightOwnRackShiftRoot,
  type OriginalNightOwnRackShiftCut,selectOriginalNightOwnRackShiftFile } from '../db/r2_original_night_rack_shift_private_file.ts';
import { ownsOriginalNightOwnRackShiftPhoneBinding,type OriginalNightOwnRackShiftPhoneBinding } from './r2_original_night_rack_shift_private_service.ts';
import { RoomRuntime,type RoomRuntimeOptions,type TrustedVisitLanding } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { recheckOriginalNightOwnRackShiftOwnMotion } from './r2_original_night_rack_shift_composition_read.ts';

// Input is deliberately slower than native AC frames; frame size comes from
// the original physics. This matches the isolated phone's 120 ms pacing.
const moveCadenceMs=120;
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const offsets={north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const;
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const tickNumber=(v:unknown):v is number=>whole(v)&&v<=0xffffffff;
const mask=(table:readonly FieldSpec[])=>table.reduce((bits,spec)=>(bits|1<<spec.bit)>>>0,0);
const normal=StateFlagIndex[BodyState.NORMAL];
/** Observational codec check for the real selected Room's sole owner FULL.
 * No actor or transition is conferred by passing a byte array. */
export function readOriginalNightOwnRackShiftNativeFull(bytes:Uint8Array,roomId:string,ownerId:string,tick:number){
  try{
    const packet=decodePacket(bytes),[room,actor]=packet.upserts,meta=room?.fields,f=actor?.fields;
    if(packet.op!==PacketOp.FULL||packet.tick!==tick||packet.ackedSeq!==-1||packet.bytesConsumed!==bytes.length||
       packet.removed.length!==0||packet.upserts.length!==2||room?.kind!==EntityKind.ROOM||room.id!==roomId||
       room.mask!==mask(ROOM_FIELD_TABLE)||!meta||typeof meta.chunkVersions!=='string'||meta.partyMode!==0||
       meta.partyTimer!==0||meta.scoreA!==0||meta.scoreB!==0||
       actor?.kind!==EntityKind.PLAYER||actor.id!==ownerId||actor.mask!==mask(FIELD_TABLE)||!f||f.id!==ownerId||
       typeof f.name!=='string'||f.stateFlag!==normal||f.weaponId!==0||f.heldItemId!==0||
       f.aiWeaponRecipeHash!==''||f.carryingEntityId!=='')return null;
    return Object.freeze({tick:packet.tick,player:f});
  }catch{return null;}
}
const handleBrand:unique symbol=Symbol('real admitted selected Night Kiln rack shift owner');
export type OriginalNightOwnRackShiftHandle=Readonly<{[handleBrand]:true}>;
type Body=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
type Phase=OriginalNightOwnRackShiftPhase;
export type OriginalNightOwnRackShiftActorPin=Readonly<{
  ownerId:string;epoch:string;frame:number;roomTick:number;body:Body;current(phase:Phase):boolean;
}>;
type Checkpoint=Readonly<{image:string;current(phase:Phase):boolean}>;
const arrivalBrand:unique symbol=Symbol('original Night Kiln first current native C admission');
export type OriginalNightOwnRackShiftArrival=Readonly<{[arrivalBrand]:true}>;
const arrivals=new WeakMap<OriginalNightOwnRackShiftArrival,Readonly<{
  file:OriginalNightOwnRackShiftFile;room:RoomRuntime;world:WorldSim;landing:TrustedVisitLanding;current():boolean;
}>>();
export function ownsOriginalNightOwnRackShiftArrival(permit:OriginalNightOwnRackShiftArrival,file:OriginalNightOwnRackShiftFile,
    room:RoomRuntime,world:object,landing:TrustedVisitLanding):boolean{
  const r=arrivals.get(permit);
  return r?.file===file&&r.room===room&&r.world===world&&r.landing===landing&&r.current();
}
const bodies=new WeakMap<OriginalNightOwnRackShiftFile,Readonly<{
  room:RoomRuntime;world:WorldSim;pin(h:OriginalNightOwnRackShiftHandle):OriginalNightOwnRackShiftActorPin|null;
  preparePhysicalCheckpoint(root:OriginalNightOwnRackShiftRoot):boolean;
  checkpoint(root:OriginalNightOwnRackShiftRoot,use:'turn'|'capture'):Checkpoint|null;
}>>();
export function pinOriginalNightOwnRackShiftActor(h:OriginalNightOwnRackShiftHandle,file:OriginalNightOwnRackShiftFile,
    room:RoomRuntime,world:object):OriginalNightOwnRackShiftActorPin|null {
  const actual=bodies.get(file);
  return actual?.room===room&&actual.world===world?actual.pin(h):null;
}
/** Called before the selected physical action. This records no native
 * state, and a caller with a shaped object has no actual active root. */
export function prepareOriginalNightOwnRackShiftPhysicalCheckpoint(root:OriginalNightOwnRackShiftRoot,file:OriginalNightOwnRackShiftFile,
    room:RoomRuntime,world:WorldSim):boolean {
  const active=bodies.get(file);
  return active?.room===room&&active.world===world&&active.preparePhysicalCheckpoint(root);
}
export function checkpointOriginalNightOwnRackShiftActorInRoot(root:OriginalNightOwnRackShiftRoot,file:OriginalNightOwnRackShiftFile,
    room:RoomRuntime,world:WorldSim,use:'turn'|'capture'):Checkpoint|null{
  const active=bodies.get(file);
  return active?.room===room&&active.world===world?active.checkpoint(root,use):null;
}
export type OriginalNightOwnRackShiftSelectedFile=ReturnType<typeof selectOriginalNightOwnRackShiftFile>;
const dryFoot=(world:WorldSim,x:number,y:number)=>nightOwnRackShiftDryFoot(world,x,y,0,RADIUS_PLAYER);
function holdEqual(a:NightOwnHold,b:NightOwnHold){
  return a.attemptEpoch===b.attemptEpoch&&equalOriginalNightOwnCommand(a.command,b.command);
}

export function makeOriginalNightOwnRackShiftActorRoom(selected:OriginalNightOwnRackShiftSelectedFile,clock:RoomRuntimeOptions['clock']){
  const {file}=selected,selectedNative=readOriginalNightOwnRackShiftFile(file);
  if(!selectedNative||bodies.has(file)||selectedNative.db!==selected.db||selected.raw!==selectedNative.raw||
      !(selectedNative.mode==='create'?selectedNative.installingCurrent('idle'):selectedNative.coldCurrent('idle')))
    throw Error('The original Night Kiln actor requires one selected native file');
  const native=selectedNative;
  const {db,raw,ownerId,roomId,installation}=native;
  const createdWorld=selected.createWorld();
  if(!createdWorld)throw Error('The selected Night Kiln original World was not born');
  const world=createdWorld;
  function roomRow(){
    const rows=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick FROM main.rooms LIMIT 2',[]),r=rows[0];
    return rows.length===1&&r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&
      r.world_seed===NIGHT_OWN_RACK_SHIFT_SEED&&r.max_players===1&&tickNumber(r.world_tick)?r:null;
  }
  const build=()=>new RoomRuntime({roomId,ownerId,clock,host:world,maxPlayers:1,worldSeed:NIGHT_OWN_RACK_SHIFT_SEED,spawnOrigin:origin},db);
  let room:RoomRuntime;
  if(native.mode==='create'){
    room=raw.transaction(()=>{
      if(!native.installingCurrent('active')||raw.get('SELECT 1 FROM main.rooms LIMIT 1',[])!==undefined)
        throw Error('The original Night Kiln isolated native room source is occupied');
      const born=build();
      if(raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
        [RoomStatus.CLOSED,roomId,ownerId,RoomStatus.OPEN]).changes!==1||!roomRow())
        throw Error('The true selected Night Kiln room must be CLOSED to ordinary callers');
      return born;
    });
    if(!roomRow())throw Error('The fresh selected Night Kiln room was not positively written');
  }else{
    const counters=()=>[raw.get('SELECT total_changes() AS n',[])?.n,
      raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('PRAGMA main.data_version',[])?.data_version];
    const before=counters();
    if(!before.every(whole)||!native.coldCurrent('idle')||!roomRow())throw Error('Unknown cold selected Night Kiln room');
    room=build();
    if(!native.coldCurrent('idle')||!roomRow()||!counters().every((n,i)=>before[i]===n))
      throw Error('Cold original Night Kiln Room construction attempted a native rewrite');
  }
  if(!selected.attachRoom(room,world))throw Error('The sole original Night Kiln room attachment was not confirmed');

  const handle=Object.freeze({[handleBrand]:true as const});
  let binding:OriginalNightOwnRackShiftPhoneBinding|null=null,member:(()=>boolean)|null=null,
    retained:NightOwnHold|null=null,mounted=false,held=false,attempting=false,
    lastNativeFrameAt:number|null=null;
  const ownNative=()=>native.ownsRoom(room,world)&&room.db===db&&room.clock===clock&&room.ownerId===ownerId&&
    room.worldSaveHost===world&&world.roomId===roomId;
  function pinMember(){
    return RoomRuntime.prototype.pinOriginalOwnNightRackShiftActor.call(room,file,world,ownerId);
  }
  function ownsBinding(link:OriginalNightOwnRackShiftPhoneBinding,phase:Phase){
    return !held&&ownNative()&&native.current(phase)&&ownsOriginalNightOwnRackShiftPhoneBinding(link,file)&&
      link.raw===raw&&link.ownerId===ownerId&&link.installation===installation&&link.visit===native.visit&&
      originalNightPhoneRef(link.epoch)&&link.current(phase);
  }
  const currentPhase=():Phase|null=>{
    const p=readOriginalNodeSqliteNativeTransactionActive(raw);
    return p===true?'active':p===false?'idle':null;
  };
  function pin(h:OriginalNightOwnRackShiftHandle):OriginalNightOwnRackShiftActorPin|null{
    const p=currentPhase(),link=binding,one=member,physics=world.physics,frame=world.frame,tick=room.state.meta.tick;
    const b=physics.bodies.get(ownerId),current=(phase:Phase)=>!!link&&binding===link&&member===one&&one?.()===true&&
      mounted&&h===handle&&ownNative()&&ownsBinding(link,phase)&&world.physics===physics&&world.frame===frame&&
      room.state.meta.tick===tick&&physics.bodies.get(ownerId)===b&&room.members.size===1&&world.playerCount===1;
    return p!==null&&b?.id===ownerId&&whole(frame)&&tick===frame&&link&&current(p)?
      Object.freeze({ownerId,epoch:link.epoch,body:b,frame,roomTick:tick,current}):null;
  }
  const profileColumns='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
    'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
  function readPlayer(requireWarmFoot=true){
    const us=raw.all('SELECT '+profileColumns+' FROM main.users LIMIT 2',[]),u=us[0],
      ps=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players LIMIT 2',[]),p=ps[0],
      gears=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),gear=gears[0],r=roomRow();
    if(us.length!==1||u?.id!==ownerId||ps.length!==1||p?.room_id!==roomId||p.user_id!==ownerId||p.role!==RoomRole.OWNER||
       !whole(p.joined_at)||!whole(p.last_seen_at)||p.last_seen_at<p.joined_at||!(p.snapshot_blob instanceof Uint8Array)||
       p.snapshot_blob.length===0||p.snapshot_blob.length>65536||gears.length!==1||gear?.user_id!==ownerId||
       !whole(gear.saved_at)||gear.equipment_json!==JSON.stringify({$v:1,data:{equipment:[]}})||!r||
       u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||!whole(u.max_hp)||u.hp>u.max_hp||
       !finite(u.pos_x)||u.pos_x<0||u.pos_x>=width||!finite(u.pos_y)||u.pos_y<0||u.pos_y>=height||u.pos_z!==0||
       requireWarmFoot&&!dryFoot(world,u.pos_x,u.pos_y)||!whole(u.dir)||u.dir>3||
       u.state_flag!==0||u.carrying_entity_id!==null||(u.held_item_id!==0&&u.held_item_id!==null)||
       (u.weapon_id!==0&&u.weapon_id!==null)||u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||u.talent_json!=='[]'||u.inventory_json!==emptyLedger)return null;
    const ledger=observePlayerLedger(db,ownerId),equipment=loadPlayerEquipmentState(db,ownerId);
    if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0||
       equipment.corrupt||equipment.equipment.length!==0)return null;
    const packet=readOriginalNightOwnRackShiftNativeFull(p.snapshot_blob,roomId,ownerId,r.world_tick as number),f=packet?.player;
    if(!packet||!f||f.z!==0||f.x!==dequantizePos(quantizePos(u.pos_x))||
       f.y!==dequantizePos(quantizePos(u.pos_y))||f.hp!==u.hp||f.maxHp!==u.max_hp||f.level!==1||f.dir!==u.dir)return null;
    return Object.freeze({x:u.pos_x,y:u.pos_y,hp:u.hp,maxHp:u.max_hp,dir:u.dir,tick:packet.tick,snapshot:p.snapshot_blob,
      seenAt:p.last_seen_at,image:JSON.stringify([installation,roomId,ownerId,native.visit,packet.tick,profileColumns.split(',').map(k=>u[k]),
        p.joined_at,p.last_seen_at,Buffer.from(p.snapshot_blob).toString('base64'),gear.equipment_json,gear.saved_at])});
  }
  function ownEmptyCarrier(){
    const hot=world.exportPlayerSnapshots(),one=hot[0],p=room.playerState(ownerId),v=world.vitalsOf(ownerId),
      b=world.physics.bodies.get(ownerId),inv=room.exportPlayerLedgers().get(ownerId);
    if(hot.length!==1||one?.userId!==ownerId||one.level!==1||one.exp!==0||one.z!==0||one.talent?.length!==0||
       one.equipment?.length!==0||(one.heldItemId??0)!==0||(world.weaponOf(ownerId)??0)!==0||
       !p||p.stateFlag!==normal||p.weaponId!==0||p.heldItemId!==0||p.aiWeaponRecipeHash!==''||p.carryingEntityId!==''||
       !v||v.downed!==false||!whole(v.hp)||v.hp<=0||!whole(v.maxHp)||v.maxHp<v.hp||Math.trunc(one.hp)!==v.hp||
       !b||b.state!==BodyState.NORMAL||b.id!==ownerId||b.z!==0||b.vz!==0||b.carriedBy!==null||b.carrying!==null||
       b.radius!==RADIUS_PLAYER||one.x!==b.x||one.y!==b.y||!dryFoot(world,b.x,b.y)||
       !inv||inv.total!==0||inv.counts.size!==0||Object.keys(inv.quests??{}).length!==0||(inv.mainline??0)!==0||
       (inv.witness?.length??0)!==0)return null;
    return Object.freeze({body:b,dir:p.dir,hp:v.hp,maxHp:v.maxHp});
  }
  function liveMatches(saved:NonNullable<ReturnType<typeof readPlayer>>){
    const hot=ownEmptyCarrier();
    return !!hot&&hot.body.x===saved.x&&hot.body.y===saved.y&&hot.hp===saved.hp&&hot.maxHp===saved.maxHp&&
      hot.dir===saved.dir&&room.state.meta.tick===saved.tick&&world.frame===saved.tick;
  }
  type ActiveRoot=NonNullable<ReturnType<typeof readOriginalNightOwnRackShiftWorldRoot>>;
  const physicalPrior=new WeakMap<OriginalNightOwnRackShiftRoot,Readonly<{
    active:ActiveRoot;body:Body;image:string;frameWatermark:number|null;
  }>>();
  const physicalTurn=(r:ActiveRoot)=>r.turn?.command.op==='take-crate'||r.turn?.command.op==='deliver-crate';
  function preparePhysicalCheckpoint(root:OriginalNightOwnRackShiftRoot):boolean {
    try{
      const active=readOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw);
      if(!active||!physicalTurn(active)||physicalPrior.has(root)||active.file!==file||active.room!==room||
         active.turn?.handle!==handle||!active.actor?.current('active')||!mounted||!ownNative())return false;
      const hot=ownEmptyCarrier(),body=active.actor.body,frameWatermark=lastNativeFrameAt;
      const before=readPlayer(); // Prior stored footing is valid against the actual PRE-mutation World.
      if(!hot||hot.body!==body||!before||before.tick>active.tick||before.hp!==hot.hp||before.maxHp!==hot.maxHp||
         before.seenAt>active.nowMs||world.physics.bodies.get(ownerId)!==body||
         !active.actor.current('active')||readOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw)!==active)return false;
      physicalPrior.set(root,Object.freeze({active,body,image:before.image,frameWatermark}));
      return true;
    }catch{return false;}
  }
  function checkpoint(root:OriginalNightOwnRackShiftRoot,use:'turn'|'capture'):Checkpoint|null{
    const active=readOriginalNightOwnRackShiftWorldRoot(root,use,world,raw),nativeMember=member,
      expectedBody=world.physics.bodies.get(ownerId),frameWatermark=lastNativeFrameAt;
    const base=()=>!held&&mounted&&ownNative()&&nativeMember?.()===true&&member===nativeMember&&
      lastNativeFrameAt===frameWatermark&&active!==null&&active.file===file&&active.room===room&&world.physics.bodies.get(ownerId)===expectedBody&&
      expectedBody?.id===ownerId&&expectedBody.state===BodyState.NORMAL&&expectedBody.z===0&&expectedBody.vz===0&&
      dryFoot(world,expectedBody.x,expectedBody.y)&&world.frame===active.frame&&room.state.meta.tick===active.tick;
    try{
      if(!active||!base()||(use==='turn'?active.turn?.handle!==handle||!active.actor?.current('active'):
        retained!==null||binding!==null))return null;
      // A prior durable foot may be on the ORIGINAL empty rack pad when
      // the owner later places the crate there. Only a proven same-root
      // physical turn can compare that historical V6 image without asking
      // it to stand on the newly occupied cell. The new body still needs
      // the actual post-stage dry-foot, exact pose and current native C.
      const physical=use==='turn'&&physicalTurn(active);
      const pinned=physical?physicalPrior.get(root):null;
      if(physical&&(!pinned||pinned.active!==active||pinned.body!==expectedBody||
          pinned.frameWatermark!==frameWatermark))return null;
      const prior=readPlayer(!physical),hot=ownEmptyCarrier(),beganAt=room.clock.nowMs();
      if(!prior||physical&&prior.image!==pinned?.image||!hot||hot.body!==expectedBody||prior.tick>active.tick||
         prior.hp!==hot.hp||prior.maxHp!==hot.maxHp||!whole(beganAt)||beganAt<active.nowMs||
         active.nowMs<prior.seenAt||frameWatermark!==null&&active.nowMs<frameWatermark)return null;
      if(physical)physicalPrior.delete(root);
      // True Room profile V6, original empty ledger and FULL reconnect slot.
      // Do not seal a cold clock before the last confirmed native frame.
      // The returned ordinary removal closure is deliberately not executed.
      RoomRuntime.prototype.checkpointVisit.call(room,db,ownerId);
      if(raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
         [active.tick,roomId,ownerId,RoomStatus.CLOSED]).changes!==1)return null;
      const observed=readPlayer();
      if(!observed||observed.seenAt<beganAt||!base()||
         !liveMatches(observed)||!readOriginalNightOwnRackShiftWorldRoot(root,use,world,raw))return null;
      const current=(phase:Phase)=>{
        try{
          if(!base()||currentPhase()!==phase||(phase==='active'&&
             !readOriginalNightOwnRackShiftWorldRoot(root,use,world,raw))||
             (phase==='idle'&&use==='turn'&&!native.current('idle')))return false;
          const now=readPlayer();
          return !!now&&now.image===observed.image&&liveMatches(now)&&base();
        }catch{return false;}
      };
      return current('active')?Object.freeze({image:observed.image,current}):null;
    }catch{return null;}
  }
  function attach(link:OriginalNightOwnRackShiftPhoneBinding){
    const no=Object.freeze({status:'not-admitted' as const});
    const fail=()=>{held=true;return Object.freeze({status:'unconfirmed' as const});};
    if(held||attempting||binding!==null||!ownsBinding(link,'idle'))return no;
    if(mounted){
      if(member?.()!==true||!pinMember())return fail();
      binding=link;
      return pin(handle)?Object.freeze({status:'bound' as const,handle}):fail();
    }
    if(world.frame!==0||room.state.meta.tick!==0||!roomRow()||!dryFoot(world,origin.x,origin.y)||
       raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])!==undefined||
       observePlayerLedger(db,ownerId).kind!=='uninitialized')return no;
    attempting=true;
    try{
      let b:Body|undefined;
      const landing:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:null,x:origin.x,y:origin.y,
        check:(phase:Parameters<TrustedVisitLanding['check']>[0])=>{
          if(!ownsBinding(link,'active')||!roomRow()||world.frame!==0||!dryFoot(world,origin.x,origin.y))return false;
          if(phase==='empty')return room.members.size===0&&world.playerCount===0;
          b??=world.physics.bodies.get(ownerId);
          return room.members.get(ownerId)?.role===RoomRole.OWNER&&b?.id===ownerId&&world.physics.bodies.get(ownerId)===b&&
            b.x===origin.x&&b.y===origin.y&&b.z===0&&world.playerCount===1;
        },holdUncertainGrant(){held=true;}});
      const activeImage=raw.transaction(()=>{
        if(!landing.check('empty'))throw Error('Original Night Kiln owner admission source changed');
        const zero=savePlayerLedgers(db,new Map([[ownerId,{counts:new Map<number,number>(),total:0}]]),clock.nowMs());
        if(zero.saved!==1||zero.skipped||zero.dropped||observePlayerLedger(db,ownerId).kind!=='canonical-empty')
          throw Error('Original Night Kiln local entry is not canonical empty');
        const admission=Object.freeze({[arrivalBrand]:true as const});
        arrivals.set(admission,Object.freeze({file,room,world,landing,
          current:()=>attempting&&!mounted&&binding===null&&ownsBinding(link,'active')&&landing.check('empty')}));
        let entered:ReturnType<RoomRuntime['joinOriginalOwnNightRackShiftSelected']>;
        try{entered=RoomRuntime.prototype.joinOriginalOwnNightRackShiftSelected.call(room,file,world,landing,{fresh:admission});}
        finally{arrivals.delete(admission);}
        if(!entered.ok||!landing.check('written')||!pinMember()||
           room.lastStartingInventory?.verdict!=='SKIPPED'||room.lastStartingInventory.total!==0)
          throw Error('Original Night Kiln actual empty owner admission was unconfirmed');
        RoomRuntime.prototype.checkpointVisit.call(room,db,ownerId);
        const saved=readPlayer();
        if(!saved||!liveMatches(saved)||!landing.check('written')||!ownsBinding(link,'active'))
          throw Error('Original Night Kiln actual native starting body not settled');
        return saved.image;
      });
      const saved=readPlayer(),actor=pinMember();
      if(!ownsBinding(link,'idle')||!actor||!saved||saved.image!==activeImage||!liveMatches(saved))return fail();
      mounted=true;member=actor;binding=link;
      return pin(handle)?Object.freeze({status:'bound' as const,handle}):fail();
    }catch{return fail();}
    finally{attempting=false;}
  }
  function resume(root:OriginalNightOwnRackShiftRoot,cut:OriginalNightOwnRackShiftCut){
    const r=readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,raw);
    if(!r||r.sections!==cut.sections||r.sections.player!==cut.sections.player||held||mounted||member!==null||
       binding!==null||attempting||world.frame!==cut.frame||room.state.meta.tick!==0)return false;
    attempting=true;
    let confirmed=false;
    try{
      const saved=readPlayer();
      if(!saved||saved.image!==cut.sections.player||saved.tick!==cut.tick||!dryFoot(world,saved.x,saved.y))return false;
      const stay=()=>readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,raw)===r&&
        world.frame===cut.frame&&dryFoot(world,saved.x,saved.y)&&readPlayer()?.image===saved.image;
      const at:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:roomId,x:saved.x,y:saved.y,check:stay,
        holdUncertainGrant(){held=true;}});
      const linked=RoomRuntime.prototype.joinOriginalOwnNightRackShiftSelected.call(room,file,world,at,{cold:{root,tick:saved.tick,snapshot:saved.snapshot}});
      const actual=pinMember();
      if(!linked.ok||!actual||!stay()||!liveMatches(saved)||room.lastStartingInventory?.verdict!=='SKIPPED'||
         room.lastStartingInventory.total!==0)return false;
      // The captured real V6 checkpoint was not earlier than its last
      // native frame. Reconnect never resets the live room's watermark.
      lastNativeFrameAt=saved.seenAt;
      mounted=true;member=actual;confirmed=true;return true;
    }catch{return false;}
    finally{attempting=false;if(!confirmed)held=true;}
  }
  function advanceOne(h:OriginalNightOwnRackShiftHandle){
    const p=pin(h),b=binding;
    if(!p||!b||retained!==null||!p.current('idle'))return false;
    try{
      const now=room.clock.nowMs(),previous=lastNativeFrameAt;
      if(!whole(now)||previous!==null&&now<previous){held=true;return false;}
      // Enforce the original native cadence, not one frame per burst
      // packet. An early direction is a known no-op, with no timer queued.
      if(previous!==null&&now-previous<moveCadenceMs)return false;
      if(!p.current('idle'))return false;
      lastNativeFrameAt=now;
      const ok=RoomRuntime.prototype.advanceOriginalOwnNightRackShiftSelected.call(room,file,world,h,
        ()=>binding===b&&member?.()===true&&ownsBinding(b,'idle')&&retained===null);
      const after=room.clock.nowMs();
      if(!ok||!whole(after)||after<now){held=true;return false;}
      lastNativeFrameAt=after;
      return true;
    }catch{held=true;return false;}
  }
  const actor=Object.freeze({
    attach,resume,
    checkStoredColdSource(root:OriginalNightOwnRackShiftRoot,cut:OriginalNightOwnRackShiftCut){
      try{
        const active=readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,raw),saved=readPlayer(false);
        return !!active&&active.file===file&&active.sections===cut.sections&&!!saved&&saved.image===cut.sections.player&&
          saved.tick===cut.tick&&readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,raw)===active;
      }catch{return false;}
    },
    confirms(h:OriginalNightOwnRackShiftHandle,b:OriginalNightOwnRackShiftPhoneBinding){
      return b===binding&&pin(h)?.current('idle')===true;
    },
    observeClosed(b:OriginalNightOwnRackShiftPhoneBinding,h:OriginalNightOwnRackShiftHandle|null,pending:NightOwnHold|null){
      if(!ownsOriginalNightOwnRackShiftPhoneBinding(b,file)||!b.observedClosed())return false;
      if(binding===null)return !held&&h===null&&pending===null;
      if(binding!==b||h!==handle||!mounted||member?.()!==true||
         pending!==null&&retained!==null&&!holdEqual(pending,retained))return false;
      binding=null;retained=pending??retained;return true;
    },
    positiveIdleCheckpoint(h:OriginalNightOwnRackShiftHandle){
      try{
        const p=pin(h),previous=p&&p.current('idle')?readPlayer():null;
        if(!p||!previous||!liveMatches(previous)||!p.current('idle'))return false;
        const again=readPlayer();
        return !!again&&again.image===previous.image&&liveMatches(again)&&p.current('idle');
      }catch{return false;}
    },
    retained(h:OriginalNightOwnRackShiftHandle){
      return pin(h)?.current('idle')===true?retained:null;
    },
    releaseVerifiedRetained(h:OriginalNightOwnRackShiftHandle,hold:NightOwnHold,verified:()=>boolean){
      const p=pin(h),seen=retained;
      if(seen===null)return p?.current('idle')===true;
      if(!p||!holdEqual(seen,hold)||!p.current('idle')||verified()!==true||
         retained!==seen||!p.current('idle'))return false;
      retained=null;return true;
    },
    move(h:OriginalNightOwnRackShiftHandle,d:NightOwnDirection){
      const before=pin(h);
      if(!before||!before.current('idle')||retained!==null||!Object.hasOwn(offsets,d)||
         !recheckOriginalNightOwnRackShiftOwnMotion(file,h,room,world)||!before.current('idle'))return false;
      const b=before.body,hot=ownEmptyCarrier(),sx=b.x,sy=b.y;
      if(hot?.body!==b||!before.current('idle'))return false;
      const [u,v]=offsets[d],distance=BASE_MOVE_SPEED*TICK_MS/1000,x=sx+u*distance,y=sy+v*distance;
      if(!dryFoot(world,x,y)||!dryFoot(world,(x+sx)/2,(y+sy)/2)||!before.current('idle'))return false;
      // Every actual position-changing request starts a new original frame;
      // it cannot reuse the tick of a previously blocked response. A denied
      // geometry/cadence check queues nothing and does not advance the room.
      if(!advanceOne(h))return false;
      try{
        const p=pin(h);
        if(!p||p.epoch!==before.epoch||p.body!==b||p.frame!==before.frame+1||
           p.roomTick!==before.roomTick+1||b.x!==sx||b.y!==sy||ownEmptyCarrier()?.body!==b||
           !p.current('idle')||retained!==null||!recheckOriginalNightOwnRackShiftOwnMotion(file,h,room,world)||
           !dryFoot(world,x,y)||!dryFoot(world,(x+sx)/2,(y+sy)/2)||!p.current('idle')){
          held=true;return false; // A real frame advanced; a missing exact postproof cannot be retried.
        }
        const allowed=RoomRuntime.prototype.moveOriginalOwnNightRackShiftSelected.call(room,file,world,h,{tick:p.roomTick,x,y,z:0,speedMul:1}).allowed;
        // Even a rejected native slide may have partially changed this body.
        if(!p.current('idle')||ownEmptyCarrier()?.body!==b||Math.hypot(b.x-sx,b.y-sy)>distance+1e-6||
           !dryFoot(world,(b.x+sx)/2,(b.y+sy)/2)){held=true;return false;}
        return allowed;
      }catch{held=true;return false;}
    },
  });
  bodies.set(file,Object.freeze({room,world,pin,preparePhysicalCheckpoint,checkpoint}));
  return Object.freeze({room,world,actor});
}

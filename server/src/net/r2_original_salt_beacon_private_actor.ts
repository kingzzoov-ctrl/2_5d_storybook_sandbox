/** Sole actual owner actor and native movement/profile carriage for the
 * explicitly selected original Salt beacon. No new player equipment or loot. */
import { Buffer } from 'node:buffer';
import { BASE_MOVE_SPEED,TICK_MS,BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { Elevation,BaseFluid } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { EntityKind,FIELD_TABLE,ROOM_FIELD_TABLE,StateFlagIndex,type FieldSpec } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { equalOriginalSaltOwnCommand,originalSaltPhoneRef,type SaltOwnDirection,type SaltOwnHold }
  from '../../../shared/types/r2_original_salt_beacon_private_play.ts';
import { loadPlayerEquipmentState,observePlayerLedger,RoomRole,RoomStatus,savePlayerLedgers } from '../db/repo.ts';
import { readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import { readOriginalSaltOwnBeaconFile,readOriginalSaltOwnBeaconWorldRoot,
  type OriginalSaltOwnBeaconFile,type OriginalSaltOwnBeaconPhase,type OriginalSaltOwnBeaconRoot,
  type OriginalSaltOwnBeaconCut,selectOriginalSaltOwnBeaconFile } from '../db/r2_original_salt_beacon_private_file.ts';
import { ownsOriginalSaltOwnBeaconPhoneBinding,type OriginalSaltOwnBeaconPhoneBinding } from './r2_original_salt_beacon_private_service.ts';
import { RoomRuntime,type RoomRuntimeOptions,type TrustedVisitLanding } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { recheckOriginalSaltOwnBeaconOwnMotion } from './r2_original_salt_beacon_composition_read.ts';

const origin=Object.freeze({x:10.5,y:35.5});
const width=104,height=72;
const offsets={north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const;
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const tickNumber=(v:unknown):v is number=>whole(v)&&v<=0xffffffff;
const mask=(table:readonly FieldSpec[])=>table.reduce((bits,spec)=>(bits|1<<spec.bit)>>>0,0);
const normal=StateFlagIndex[BodyState.NORMAL];
/** Observational codec check for the real selected Room's sole owner FULL.
 * No actor or transition is conferred by passing a byte array. */
export function readOriginalSaltOwnBeaconNativeFull(bytes:Uint8Array,roomId:string,ownerId:string,tick:number){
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
const handleBrand:unique symbol=Symbol('real admitted selected Salt beacon owner');
export type OriginalSaltOwnBeaconHandle=Readonly<{[handleBrand]:true}>;
type Body=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
type Phase=OriginalSaltOwnBeaconPhase;
export type OriginalSaltOwnBeaconActorPin=Readonly<{
  ownerId:string;epoch:string;frame:number;roomTick:number;body:Body;current(phase:Phase):boolean;
}>;
type Checkpoint=Readonly<{image:string;current(phase:Phase):boolean}>;
const arrivalBrand:unique symbol=Symbol('original Salt first current native C admission');
export type OriginalSaltOwnBeaconArrival=Readonly<{[arrivalBrand]:true}>;
const arrivals=new WeakMap<OriginalSaltOwnBeaconArrival,Readonly<{
  file:OriginalSaltOwnBeaconFile;room:RoomRuntime;world:WorldSim;landing:TrustedVisitLanding;current():boolean;
}>>();
export function ownsOriginalSaltOwnBeaconArrival(permit:OriginalSaltOwnBeaconArrival,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:object,landing:TrustedVisitLanding):boolean{
  const r=arrivals.get(permit);
  return r?.file===file&&r.room===room&&r.world===world&&r.landing===landing&&r.current();
}
const bodies=new WeakMap<OriginalSaltOwnBeaconFile,Readonly<{
  room:RoomRuntime;world:WorldSim;pin(h:OriginalSaltOwnBeaconHandle):OriginalSaltOwnBeaconActorPin|null;
  checkpoint(root:OriginalSaltOwnBeaconRoot,use:'turn'|'capture'):Checkpoint|null;
}>>();
export function pinOriginalSaltOwnBeaconActor(h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:object):OriginalSaltOwnBeaconActorPin|null {
  const actual=bodies.get(file);
  return actual?.room===room&&actual.world===world?actual.pin(h):null;
}
export function checkpointOriginalSaltOwnBeaconActorInRoot(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:WorldSim,use:'turn'|'capture'):Checkpoint|null{
  const active=bodies.get(file);
  return active?.room===room&&active.world===world?active.checkpoint(root,use):null;
}
export type OriginalSaltOwnBeaconSelectedFile=ReturnType<typeof selectOriginalSaltOwnBeaconFile>;
function dryFoot(world:WorldSim,x:number,y:number){
  if(!finite(x)||!finite(y)||x<RADIUS_PLAYER||y<RADIUS_PLAYER||x+RADIUS_PLAYER>=width||y+RADIUS_PLAYER>=height)return false;
  const f=world.fluid,p=world.physics,grid=world.grid,r=RADIUS_PLAYER;
  if(p.groundZAt(x,y)!==0||p.isBlockedAt(x,y,r))return false;
  // As with the actual station foot: cover every intersected grade cell,
  // not just a dry centre or the ordinary object's solid predicate.
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);cy++){
    for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);cx++){
      const nx=Math.max(cx,Math.min(x,cx+1)),ny=Math.max(cy,Math.min(y,cy+1));
      if(Math.hypot(x-nx,y-ny)>=r)continue;
      if(cx<0||cx>=width||cy<0||cy>=height||!f.inBounds(cx,cy)||f.amountAt(cx,cy)!==0)return false;
      const w=grid.fieldsAt(cx,cy);
      if(w.elev!==Elevation.GROUND||w.base!==BaseFluid.GRASS||w.floor!==2||isSolidObj(w.obj)||grid.isSolidAt(cx,cy))return false;
    }
  }
  return world.grid===grid&&world.fluid===f&&world.physics===p;
}
function holdEqual(a:SaltOwnHold,b:SaltOwnHold){
  return a.attemptEpoch===b.attemptEpoch&&equalOriginalSaltOwnCommand(a.command,b.command);
}

export function makeOriginalSaltOwnBeaconActorRoom(selected:OriginalSaltOwnBeaconSelectedFile,clock:RoomRuntimeOptions['clock']){
  const {file}=selected,selectedNative=readOriginalSaltOwnBeaconFile(file);
  if(!selectedNative||bodies.has(file)||selectedNative.db!==selected.db||selected.raw!==selectedNative.raw||
      !(selectedNative.mode==='create'?selectedNative.installingCurrent('idle'):selectedNative.coldCurrent('idle')))
    throw Error('The original Salt actor requires one selected native file');
  const native=selectedNative;
  const {db,raw,ownerId,roomId,installation}=native;
  const createdWorld=selected.createWorld();
  if(!createdWorld)throw Error('The selected Salt original World was not born');
  const world=createdWorld;
  function roomRow(){
    const rows=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick FROM main.rooms LIMIT 2',[]),r=rows[0];
    return rows.length===1&&r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&
      r.world_seed===786&&r.max_players===1&&tickNumber(r.world_tick)?r:null;
  }
  const build=()=>new RoomRuntime({roomId,ownerId,clock,host:world,maxPlayers:1,worldSeed:786,spawnOrigin:origin},db);
  let room:RoomRuntime;
  if(native.mode==='create'){
    room=raw.transaction(()=>{
      if(!native.installingCurrent('active')||raw.get('SELECT 1 FROM main.rooms LIMIT 1',[])!==undefined)
        throw Error('The original Salt isolated native room source is occupied');
      const born=build();
      if(raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
        [RoomStatus.CLOSED,roomId,ownerId,RoomStatus.OPEN]).changes!==1||!roomRow())
        throw Error('The true selected Salt room must be CLOSED to ordinary callers');
      return born;
    });
    if(!roomRow())throw Error('The fresh selected Salt room was not positively written');
  }else{
    const counters=()=>[raw.get('SELECT total_changes() AS n',[])?.n,
      raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('PRAGMA main.data_version',[])?.data_version];
    const before=counters();
    if(!before.every(whole)||!native.coldCurrent('idle')||!roomRow())throw Error('Unknown cold selected Salt room');
    room=build();
    if(!native.coldCurrent('idle')||!roomRow()||!counters().every((n,i)=>before[i]===n))
      throw Error('Cold original Salt Room construction attempted a native rewrite');
  }
  if(!selected.attachRoom(room,world))throw Error('The sole original Salt room attachment was not confirmed');

  const handle=Object.freeze({[handleBrand]:true as const});
  let binding:OriginalSaltOwnBeaconPhoneBinding|null=null,member:(()=>boolean)|null=null,
    retained:SaltOwnHold|null=null,mounted=false,held=false,attempting=false,
    lastNativeFrameAt:number|null=null;
  const ownNative=()=>native.ownsRoom(room,world)&&room.db===db&&room.clock===clock&&room.ownerId===ownerId&&
    room.worldSaveHost===world&&world.roomId===roomId;
  function pinMember(){
    return RoomRuntime.prototype.pinOriginalOwnSaltBeaconActor.call(room,file,world,ownerId);
  }
  function ownsBinding(link:OriginalSaltOwnBeaconPhoneBinding,phase:Phase){
    return !held&&ownNative()&&native.current(phase)&&ownsOriginalSaltOwnBeaconPhoneBinding(link,file)&&
      link.raw===raw&&link.ownerId===ownerId&&link.installation===installation&&link.visit===native.visit&&
      originalSaltPhoneRef(link.epoch)&&link.current(phase);
  }
  const currentPhase=():Phase|null=>{
    const p=readOriginalNodeSqliteNativeTransactionActive(raw);
    return p===true?'active':p===false?'idle':null;
  };
  function pin(h:OriginalSaltOwnBeaconHandle):OriginalSaltOwnBeaconActorPin|null{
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
       (u.weapon_id!==0&&u.weapon_id!==null)||u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||u.talent_json!=='[]')return null;
    const ledger=observePlayerLedger(db,ownerId),equipment=loadPlayerEquipmentState(db,ownerId);
    if(ledger.kind!=='canonical-empty'||ledger.ledger.total!==0||ledger.ledger.counts.size!==0||
       equipment.corrupt||equipment.equipment.length!==0)return null;
    const packet=readOriginalSaltOwnBeaconNativeFull(p.snapshot_blob,roomId,ownerId,r.world_tick as number),f=packet?.player;
    if(!packet||!f||f.z!==0||f.x!==dequantizePos(quantizePos(u.pos_x))||
       f.y!==dequantizePos(quantizePos(u.pos_y))||f.hp!==u.hp||f.maxHp!==u.max_hp||f.level!==1||f.dir!==u.dir)return null;
    return Object.freeze({x:u.pos_x,y:u.pos_y,hp:u.hp,maxHp:u.max_hp,dir:u.dir,tick:packet.tick,snapshot:p.snapshot_blob,
      seenAt:p.last_seen_at,image:JSON.stringify([installation,roomId,ownerId,native.visit,packet.tick,profileColumns.split(',').map(k=>u[k]),
        p.joined_at,p.last_seen_at,Buffer.from(p.snapshot_blob).toString('base64'),gear.equipment_json,gear.saved_at])});
  }
  function liveMatches(saved:NonNullable<ReturnType<typeof readPlayer>>){
    const hot=world.exportPlayerSnapshots(),one=hot[0],p=room.playerState(ownerId),v=world.vitalsOf(ownerId),
      b=world.physics.bodies.get(ownerId),inv=room.exportPlayerLedgers().get(ownerId);
    return hot.length===1&&one?.userId===ownerId&&one.x===saved.x&&one.y===saved.y&&one.z===0&&one.level===1&&one.exp===0&&
      Math.trunc(one.hp)===saved.hp&&one.talent?.length===0&&one.equipment?.length===0&&(one.heldItemId??0)===0&&
      (world.weaponOf(ownerId)??0)===0&&p?.dir===saved.dir&&p.stateFlag===normal&&p.weaponId===0&&p.heldItemId===0&&
      p.aiWeaponRecipeHash===''&&p.carryingEntityId===''&&
      v?.downed===false&&Math.trunc(v.hp)===saved.hp&&v?.maxHp===saved.maxHp&&b?.state===BodyState.NORMAL&&
      b.id===ownerId&&b.z===0&&b.vz===0&&b.x===saved.x&&b.y===saved.y&&b.carriedBy===null&&b.carrying===null&&
      b.radius===RADIUS_PLAYER&&inv?.total===0&&inv.counts.size===0&&room.state.meta.tick===saved.tick&&world.frame===saved.tick;
  }
  function checkpoint(root:OriginalSaltOwnBeaconRoot,use:'turn'|'capture'):Checkpoint|null{
    const active=readOriginalSaltOwnBeaconWorldRoot(root,use,world,raw),nativeMember=member,
      expectedBody=world.physics.bodies.get(ownerId),frameWatermark=lastNativeFrameAt;
    const base=()=>!held&&mounted&&ownNative()&&nativeMember?.()===true&&member===nativeMember&&
      lastNativeFrameAt===frameWatermark&&active!==null&&active.file===file&&active.room===room&&world.physics.bodies.get(ownerId)===expectedBody&&
      expectedBody?.id===ownerId&&expectedBody.state===BodyState.NORMAL&&expectedBody.z===0&&expectedBody.vz===0&&
      dryFoot(world,expectedBody.x,expectedBody.y)&&world.frame===active.frame&&room.state.meta.tick===active.tick;
    try{
      if(!active||!base()||(use==='turn'?active.turn?.handle!==handle||!active.actor?.current('active'):
        retained!==null||binding!==null))return null;
      const beganAt=room.clock.nowMs();
      if(!whole(beganAt)||beganAt<active.nowMs||frameWatermark!==null&&active.nowMs<frameWatermark)return null;
      // True Room profile V6, original empty ledger and FULL reconnect slot.
      // Do not seal a cold clock before the last confirmed native frame.
      // The returned ordinary removal closure is deliberately not executed.
      RoomRuntime.prototype.checkpointVisit.call(room,db,ownerId);
      if(raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
         [active.tick,roomId,ownerId,RoomStatus.CLOSED]).changes!==1)return null;
      const observed=readPlayer();
      if(!observed||observed.seenAt<beganAt||!base()||
         !liveMatches(observed)||!readOriginalSaltOwnBeaconWorldRoot(root,use,world,raw))return null;
      const current=(phase:Phase)=>{
        try{
          if(!base()||currentPhase()!==phase||(phase==='active'&&
             !readOriginalSaltOwnBeaconWorldRoot(root,use,world,raw))||
             (phase==='idle'&&use==='turn'&&!native.current('idle')))return false;
          const now=readPlayer();
          return !!now&&now.image===observed.image&&liveMatches(now)&&base();
        }catch{return false;}
      };
      return current('active')?Object.freeze({image:observed.image,current}):null;
    }catch{return null;}
  }
  function attach(link:OriginalSaltOwnBeaconPhoneBinding){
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
      raw.transaction(()=>{
        if(!landing.check('empty'))throw Error('Original Salt owner admission source changed');
        const zero=savePlayerLedgers(db,new Map([[ownerId,{counts:new Map<number,number>(),total:0}]]),clock.nowMs());
        if(zero.saved!==1||zero.skipped||zero.dropped||observePlayerLedger(db,ownerId).kind!=='canonical-empty')
          throw Error('Original Salt local entry is not canonical empty');
        const admission=Object.freeze({[arrivalBrand]:true as const});
        arrivals.set(admission,Object.freeze({file,room,world,landing,
          current:()=>attempting&&!mounted&&binding===null&&ownsBinding(link,'active')&&landing.check('empty')}));
        let entered:ReturnType<RoomRuntime['joinOriginalOwnSaltBeaconSelected']>;
        try{entered=RoomRuntime.prototype.joinOriginalOwnSaltBeaconSelected.call(room,file,world,landing,{fresh:admission});}
        finally{arrivals.delete(admission);}
        if(!entered.ok||!landing.check('written')||!pinMember()||
           room.lastStartingInventory?.verdict!=='SKIPPED'||room.lastStartingInventory.total!==0)
          throw Error('Original Salt actual empty owner admission was unconfirmed');
        RoomRuntime.prototype.checkpointVisit.call(room,db,ownerId);
        const saved=readPlayer();
        if(!saved||!liveMatches(saved)||!landing.check('written')||!ownsBinding(link,'active'))
          throw Error('Original Salt actual native starting body not settled');
      });
      const saved=readPlayer(),actor=pinMember();
      if(!ownsBinding(link,'idle')||!actor||!saved||!liveMatches(saved))return fail();
      mounted=true;member=actor;binding=link;
      return pin(handle)?Object.freeze({status:'bound' as const,handle}):fail();
    }catch{return fail();}
    finally{attempting=false;}
  }
  function resume(root:OriginalSaltOwnBeaconRoot,cut:OriginalSaltOwnBeaconCut){
    const r=readOriginalSaltOwnBeaconWorldRoot(root,'resume',world,raw);
    if(!r||r.sections!==cut.sections||r.sections.player!==cut.sections.player||held||mounted||member!==null||
       binding!==null||attempting||world.frame!==cut.frame||room.state.meta.tick!==0)return false;
    attempting=true;
    let confirmed=false;
    try{
      const saved=readPlayer();
      if(!saved||saved.image!==cut.sections.player||saved.tick!==cut.tick||!dryFoot(world,saved.x,saved.y))return false;
      const stay=()=>readOriginalSaltOwnBeaconWorldRoot(root,'resume',world,raw)===r&&
        world.frame===cut.frame&&dryFoot(world,saved.x,saved.y)&&readPlayer()?.image===saved.image;
      const at:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:roomId,x:saved.x,y:saved.y,check:stay,
        holdUncertainGrant(){held=true;}});
      const linked=RoomRuntime.prototype.joinOriginalOwnSaltBeaconSelected.call(room,file,world,at,{cold:{root,tick:saved.tick,snapshot:saved.snapshot}});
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
  function advanceOne(h:OriginalSaltOwnBeaconHandle){
    const p=pin(h),b=binding;
    if(!p||!b||retained!==null||!p.current('idle'))return false;
    try{
      const now=room.clock.nowMs(),previous=lastNativeFrameAt;
      if(!whole(now)||previous!==null&&now<previous){held=true;return false;}
      // Enforce the original native cadence, not one frame per burst
      // packet. An early direction is a known no-op, with no timer queued.
      if(previous!==null&&now-previous<TICK_MS)return false;
      if(!p.current('idle'))return false;
      lastNativeFrameAt=now;
      const ok=RoomRuntime.prototype.advanceOriginalOwnSaltBeaconSelected.call(room,file,world,h,
        ()=>binding===b&&member?.()===true&&ownsBinding(b,'idle')&&retained===null);
      const after=room.clock.nowMs();
      if(!ok||!whole(after)||after<now){held=true;return false;}
      lastNativeFrameAt=after;
      return true;
    }catch{held=true;return false;}
  }
  const actor=Object.freeze({
    attach,resume,
    checkStoredColdSource(root:OriginalSaltOwnBeaconRoot,cut:OriginalSaltOwnBeaconCut){
      try{
        const active=readOriginalSaltOwnBeaconWorldRoot(root,'resume',world,raw),saved=readPlayer(false);
        return !!active&&active.file===file&&active.sections===cut.sections&&!!saved&&saved.image===cut.sections.player&&
          saved.tick===cut.tick&&readOriginalSaltOwnBeaconWorldRoot(root,'resume',world,raw)===active;
      }catch{return false;}
    },
    confirms(h:OriginalSaltOwnBeaconHandle,b:OriginalSaltOwnBeaconPhoneBinding){
      return b===binding&&pin(h)?.current('idle')===true;
    },
    observeClosed(b:OriginalSaltOwnBeaconPhoneBinding,h:OriginalSaltOwnBeaconHandle|null,pending:SaltOwnHold|null){
      if(!ownsOriginalSaltOwnBeaconPhoneBinding(b,file)||!b.observedClosed())return false;
      if(binding===null)return !held&&h===null&&pending===null;
      if(binding!==b||h!==handle||!mounted||member?.()!==true||
         pending!==null&&retained!==null&&!holdEqual(pending,retained))return false;
      binding=null;retained=pending??retained;return true;
    },
    positiveIdleCheckpoint(h:OriginalSaltOwnBeaconHandle){
      try{
        const p=pin(h),previous=p&&p.current('idle')?readPlayer():null;
        if(!p||!previous||!liveMatches(previous)||!p.current('idle'))return false;
        const again=readPlayer();
        return !!again&&again.image===previous.image&&liveMatches(again)&&p.current('idle');
      }catch{return false;}
    },
    retained(h:OriginalSaltOwnBeaconHandle){
      return pin(h)?.current('idle')===true?retained:null;
    },
    releaseVerifiedRetained(h:OriginalSaltOwnBeaconHandle,hold:SaltOwnHold,verified:()=>boolean){
      const p=pin(h),seen=retained;
      if(seen===null)return p?.current('idle')===true;
      if(!p||!holdEqual(seen,hold)||!p.current('idle')||verified()!==true||
         retained!==seen||!p.current('idle'))return false;
      retained=null;return true;
    },
    move(h:OriginalSaltOwnBeaconHandle,d:SaltOwnDirection){
      let p=pin(h);
      if(!p||!p.current('idle')||retained!==null||!Object.hasOwn(offsets,d)||
         !recheckOriginalSaltOwnBeaconOwnMotion(file,h,room,world)||!p.current('idle'))return false;
      // Every deliberate direction needs its own genuine native tick. A
      // dry-foot refusal can already have advanced the visible frame; no
      // later direction may reuse that tick (including after reconnect).
      const before=p;
      if(!advanceOne(h))return false;
      p=pin(h);
      if(!p||p.epoch!==before.epoch||p.body!==before.body||p.frame!==before.frame+1||
         p.roomTick!==before.roomTick+1||!p.current('idle')||retained!==null||
         !recheckOriginalSaltOwnBeaconOwnMotion(file,h,room,world)||!p.current('idle')){
        held=true;return false; // A real frame advanced; never guess a retry when its proof is lost.
      }
      const b=p.body;
      if(b.state!==BodyState.NORMAL||b.z!==0||b.vz!==0||b.carriedBy!==null||b.carrying!==null||!dryFoot(world,b.x,b.y))
        return false;
      const [u,v]=offsets[d],distance=BASE_MOVE_SPEED*TICK_MS/1000,x=b.x+u*distance,y=b.y+v*distance;
      if(!dryFoot(world,x,y)||!dryFoot(world,(x+b.x)/2,(y+b.y)/2)||!p.current('idle'))return false;
      // Scope, distance and target originate in this current server body.
      // The unchanged real movement AC and physics remain the only writer.
      const allowed=RoomRuntime.prototype.moveOriginalOwnSaltBeaconSelected.call(room,file,world,h,{tick:p.roomTick,x,y,z:0,speedMul:1}).allowed;
      // A rejected original World slide may still have advanced partially.
      // Inspect the actual authority; this verdict is never a position.
      if(!p.current('idle')||!dryFoot(world,b.x,b.y)||b.z!==0){held=true;return false;}
      return allowed;
    },
  });
  bodies.set(file,Object.freeze({room,world,pin,checkpoint}));
  return Object.freeze({room,world,actor});
}

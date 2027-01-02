/** Sole native owner member/actor and V6/FULL for the selected original Windpass.
 * Browser commands never supply pose, clock, role, SQL or a native member. */
import { Buffer } from 'node:buffer';
import { BASE_MOVE_SPEED,TICK_MS,BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { EntityKind,FIELD_TABLE,ROOM_FIELD_TABLE,StateFlagIndex,type FieldSpec } from '../../../shared/types/wire.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { sameWindShiftOrderHold,windShiftOrderRef,type WindShiftOrderDirection,type WindShiftOrderHold }
  from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import { loadPlayerEquipmentState,observePlayerLedger,RoomRole,RoomStatus,savePlayerLedgers,
  PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY } from '../db/repo.ts';
import { readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import { readOriginalWindShiftOrderFile,readOriginalWindShiftOrderActorRoot,readOriginalWindShiftOrderActorImage,
  stageOriginalWindShiftOrderActorImage,type OriginalWindShiftOrderFile,type OriginalWindShiftOrderPhase,
  type OriginalWindShiftOrderRoot,selectOriginalWindShiftOrderFile } from '../db/r2_original_wind_shift_order_private_file.ts';
import { windShiftOrderBodyCurrent,windShiftOrderDryFoot } from '../world/r2_wind_own_shift_order_geometry.ts';
import { ownsOriginalWindShiftOrderPhoneBinding,type OriginalWindShiftOrderPhoneBinding } from './r2_original_wind_shift_order_private_service.ts';
import { RoomRuntime,type RoomRuntimeOptions,type TrustedVisitLanding } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

const origin=Object.freeze({x:18.5,y:55.5}),width=80,height=64,WIND_SHIFT_ORDER_SEED=745;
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
export function readOriginalWindShiftOrderNativeFull(bytes:Uint8Array,roomId:string,ownerId:string,tick:number){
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
const handleBrand:unique symbol=Symbol('genuine selected original Windpass owner actor');
export type OriginalWindShiftOrderHandle=Readonly<{[handleBrand]:true}>;
type Phase=OriginalWindShiftOrderPhase;
type Body=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
export type OriginalWindShiftOrderActorPin=Readonly<{
  ownerId:string;epoch:string;frame:number;roomTick:number;body:Body;current(phase:Phase):boolean;
}>;
const genuinePins=new WeakMap<OriginalWindShiftOrderActorPin,Readonly<{file:OriginalWindShiftOrderFile;room:RoomRuntime;world:WorldSim}>>();
export function isOriginalWindShiftOrderActorPin(p:OriginalWindShiftOrderActorPin,file:OriginalWindShiftOrderFile,
    room:RoomRuntime,world:object,phase:Phase):boolean{
  const actual=genuinePins.get(p);
  return actual?.file===file&&actual.room===room&&actual.world===world&&p.current(phase);
}
type Checkpoint=Readonly<{image:Readonly<{full:Uint8Array;frame:number;tick:number}>;current(phase:Phase):boolean}>;
type Selected=NonNullable<Awaited<ReturnType<typeof selectOriginalWindShiftOrderFile>>>;
const activeActors=new WeakMap<OriginalWindShiftOrderFile,Readonly<{
  room:RoomRuntime;world:WorldSim;pin(h:OriginalWindShiftOrderHandle):OriginalWindShiftOrderActorPin|null;
  checkpoint(root:OriginalWindShiftOrderRoot):Checkpoint|null;
}>>();
export function pinOriginalWindShiftOrderActor(h:OriginalWindShiftOrderHandle,file:OriginalWindShiftOrderFile,
    room:RoomRuntime,world:object):OriginalWindShiftOrderActorPin|null{
  const p=activeActors.get(file);
  return p?.room===room&&p.world===world?p.pin(h):null;
}
export function checkpointOriginalWindShiftOrderActorInRoot(root:OriginalWindShiftOrderRoot,file:OriginalWindShiftOrderFile,
    room:RoomRuntime,world:object,use:'capture'):Checkpoint|null{
  const p=activeActors.get(file);
  return use==='capture'&&p?.room===room&&p.world===world?p.checkpoint(root):null;
}
const dryFoot=(world:WorldSim,x:number,y:number)=>windShiftOrderDryFoot(world,x,y,0,RADIUS_PLAYER);
const sameBytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i]);

export function makeOriginalWindShiftOrderActorRoom(selected:Selected,clock:RoomRuntimeOptions['clock']){
  const {file,db,raw}=selected,selectedFile=readOriginalWindShiftOrderFile(file);
  if(!selectedFile||selectedFile.db!==db||selectedFile.raw!==raw||activeActors.has(file))throw Error('Selected Windpass physical file unverified');
  const native=selectedFile;
  const {ownerId,roomId,installation}=native,madeWorld=selected.createWorld();
  if(!madeWorld)throw Error('Selected Windpass original World not born');const world=madeWorld;
  function roomRow(){
    const all=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick FROM main.rooms LIMIT 2',[]),r=all[0];
    return all.length===1&&r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&
      r.world_seed===WIND_SHIFT_ORDER_SEED&&r.max_players===1&&tickNumber(r.world_tick)?r:null;
  }
  const totals=()=>[raw.get('SELECT total_changes() AS n',[])?.n,raw.get('PRAGMA main.schema_version',[])?.schema_version,
    raw.get('PRAGMA main.data_version',[])?.data_version];
  const prior=totals();
  if(!roomRow()||!prior.every(whole))throw Error('Unknown selected Windpass closed Room row');
  const room=new RoomRuntime({roomId,ownerId,clock,host:world,maxPlayers:1,worldSeed:WIND_SHIFT_ORDER_SEED,spawnOrigin:origin},db);
  if(!roomRow()||!totals().every((x,i)=>x===prior[i])||!selected.attachRoom(room,world))
    throw Error('Original Windpass exact Room attachment not confirmed');

  const handle=Object.freeze({[handleBrand]:true as const});
  let binding:OriginalWindShiftOrderPhoneBinding|null=null,member:(()=>boolean)|null=null,
    retained:WindShiftOrderHold|null=null,mounted=false,held=false,attempting=false,lastNativeFrameAt:number|null=null;
  const ownNative=()=>native.ownsRoom(room,world)&&room.db===db&&room.clock===clock&&room.ownerId===ownerId&&
    room.worldSaveHost===world&&world.roomId===roomId;
  const pinMember=()=>RoomRuntime.prototype.pinOriginalWindShiftOrderActor.call(room,file,world,ownerId);
  const ownsBinding=(link:OriginalWindShiftOrderPhoneBinding,phase:Phase)=>
    !held&&ownNative()&&native.current(phase)&&ownsOriginalWindShiftOrderPhoneBinding(link,file)&&
    link.raw===raw&&link.ownerId===ownerId&&link.installation===installation&&link.visit===native.visit&&
    windShiftOrderRef(link.epoch)&&link.current(phase);
  const phaseNow=():Phase|null=>{
    const p=readOriginalNodeSqliteNativeTransactionActive(raw);
    return p===true?'active':p===false?'idle':null;
  };
  function pin(h:OriginalWindShiftOrderHandle):OriginalWindShiftOrderActorPin|null{
    const phase=phaseNow(),link=binding,one=member,physics=world.physics,frame=world.frame,tick=room.state.meta.tick;
    const body=physics.bodies.get(ownerId);
    const current=(p:Phase)=>!held&&phaseNow()===p&&link!==null&&binding===link&&member===one&&one?.()===true&&
      mounted&&h===handle&&ownsBinding(link,p)&&world.physics===physics&&world.frame===frame&&room.state.meta.tick===tick&&
      body!==undefined&&physics.bodies.get(ownerId)===body&&windShiftOrderBodyCurrent(world,ownerId,body)&&
      room.members.size===1&&world.playerCount===1;
    if(phase===null||body?.id!==ownerId||!tickNumber(frame)||tick!==frame||!link||!current(phase))return null;
    const pin=Object.freeze({ownerId,epoch:link.epoch,body,frame,roomTick:tick,current});
    genuinePins.set(pin,Object.freeze({file,room,world}));
    return pin;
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
    const packet=readOriginalWindShiftOrderNativeFull(p.snapshot_blob,roomId,ownerId,r.world_tick as number),f=packet?.player;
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
  function stage(root:OriginalWindShiftOrderRoot,use:'admit'|'capture',pose:()=>boolean):Checkpoint|null{
    try{
      const active=readOriginalWindShiftOrderActorRoot(root,use,room,world,raw,'active'),before=readPlayer(),hot=ownEmptyCarrier();
      if(!active||active.file!==file||!hot||!pose()||!roomRow()||
         use==='capture'&&(!before||before.tick>room.state.meta.tick||before.hp!==hot.hp||before.maxHp!==hot.maxHp)||
         lastNativeFrameAt!==null&&clock.nowMs()<lastNativeFrameAt)return null;
      const frame=world.frame,tick=room.state.meta.tick,body=hot.body;
      if(frame!==tick||!tickNumber(frame))return null;
      RoomRuntime.prototype.checkpointVisit.call(room,db,ownerId); // Do not invoke the returned removal closure.
      if(raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [tick,roomId,ownerId,RoomStatus.CLOSED]).changes!==1)return null;
      const saved=readPlayer();
      if(!saved||!liveMatches(saved))return null;
      const image=Object.freeze({full:Uint8Array.from(saved.snapshot),frame,tick});
      const current=(phase:Phase)=>{
        if(held||phaseNow()!==phase||!ownNative()||!pose()||world.frame!==frame||room.state.meta.tick!==tick||
           world.physics.bodies.get(ownerId)!==body||
           phase==='active'&&!readOriginalWindShiftOrderActorRoot(root,use,room,world,raw,phase))return false;
        const seen=readPlayer();
        return !!seen&&seen.image===saved.image&&liveMatches(seen)&&sameBytes(seen.snapshot,image.full);
      };
      return stageOriginalWindShiftOrderActorImage(root,image,()=>current('active'))&&current('active')?
        Object.freeze({image,current}):null;
    }catch{return null;}
  }
  function checkpoint(root:OriginalWindShiftOrderRoot){
    const seat=member;
    if(!mounted||!seat?.()||binding!==null||retained!==null||attempting)return null;
    return stage(root,'capture',()=>binding===null&&retained===null&&member===seat&&seat());
  }
  function attach(link:OriginalWindShiftOrderPhoneBinding){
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
      let sealed:Checkpoint|null=null,actual:(()=>boolean)|null=null;
      if(!selected.admit(root=>{
        if(!ownsBinding(link,'active')||!readOriginalWindShiftOrderActorRoot(root,'admit',room,world,raw,'active'))return false;
        const wrote=savePlayerLedgers(db,new Map([[ownerId,{counts:new Map<number,number>(),total:0}]]),clock.nowMs());
        if(wrote.saved!==1||wrote.skipped||wrote.dropped||observePlayerLedger(db,ownerId).kind!=='canonical-empty')return false;
        let firstBody:Body|undefined;
        const check=(at:Parameters<TrustedVisitLanding['check']>[0])=>{
          if(!attempting||!ownsBinding(link,'active')||!readOriginalWindShiftOrderActorRoot(root,'admit',room,world,raw,'active')||
             world.frame!==0||!dryFoot(world,origin.x,origin.y))return false;
          if(at==='empty')return room.members.size===0&&world.playerCount===0;
          firstBody??=world.physics.bodies.get(ownerId);
          return firstBody?.id===ownerId&&world.physics.bodies.get(ownerId)===firstBody&&firstBody.x===origin.x&&
            firstBody.y===origin.y&&firstBody.z===0&&world.playerCount===1&&room.members.get(ownerId)?.role===RoomRole.OWNER;
        };
        const landing:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:null,x:origin.x,y:origin.y,check,
          holdUncertainGrant(){held=true;}});
        const join=RoomRuntime.prototype.joinOriginalWindShiftOrderSelected.call(room,file,world,landing,root,'admit');
        actual=pinMember();
        if(!join.ok||!actual?.()||!check('written')||room.lastStartingInventory?.verdict!=='SKIPPED'||
           room.lastStartingInventory.total!==0)return false;
        sealed=stage(root,'admit',()=>attempting&&binding===null&&actual?.()===true&&ownsBinding(link,phaseNow()??'idle'));
        return sealed!==null;
      }))return fail();
      const confirmed=sealed as Checkpoint|null,original=actual as (()=>boolean)|null;
      if(!confirmed?.current('idle')||!original?.()||!ownsBinding(link,'idle'))return fail();
      mounted=true;member=original;binding=link;
      return pin(handle)?Object.freeze({status:'bound' as const,handle}):fail();
    }catch{return fail();}finally{attempting=false;}
  }
  function resume(root:OriginalWindShiftOrderRoot){
    if(held||mounted||member!==null||binding!==null||attempting||room.state.meta.tick!==0)return false;
    const active=readOriginalWindShiftOrderActorRoot(root,'resume',room,world,raw,'active'),
      image=readOriginalWindShiftOrderActorImage(root),saved=readPlayer();
    if(!active||!image||!saved||image.frame!==world.frame||image.tick!==saved.tick||
       world.frame!==saved.tick||!sameBytes(image.full,saved.snapshot)||!dryFoot(world,saved.x,saved.y))return false;
    attempting=true;
    let admitted=false;
    try{
      const stay=()=>readOriginalWindShiftOrderActorRoot(root,'resume',room,world,raw,'active')!==null&&
        world.frame===image.frame&&dryFoot(world,saved.x,saved.y)&&readPlayer()?.image===saved.image;
      const landing:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:roomId,x:saved.x,y:saved.y,check:stay,
        holdUncertainGrant(){held=true;}});
      const join=RoomRuntime.prototype.joinOriginalWindShiftOrderSelected.call(room,file,world,landing,root,'resume');
      const actual=pinMember();
      if(!join.ok||!actual?.()||!stay()||!liveMatches(saved)||room.lastStartingInventory?.verdict!=='SKIPPED'||
         room.lastStartingInventory.total!==0)return false;
      lastNativeFrameAt=saved.seenAt;mounted=true;member=actual;admitted=true;return true;
    }catch{return false;}finally{attempting=false;if(!admitted)held=true;}
  }
  function motion(h:OriginalWindShiftOrderHandle,d:WindShiftOrderDirection|null):'advanced'|'waiting'|'blocked'|'unknown'{
    const before=pin(h),link=binding;
    if(!before||!link||retained!==null||!before.current('idle'))return 'unknown';
    if(d!==null&&!Object.hasOwn(offsets,d))return 'blocked';
    const body=before.body,sx=body.x,sy=body.y,[u,v]=d===null?[0,0]:offsets[d];
    const distance=BASE_MOVE_SPEED*TICK_MS/1000,x=sx+u*distance,y=sy+v*distance;
    if(!dryFoot(world,x,y)||!dryFoot(world,(x+sx)/2,(y+sy)/2))return 'blocked';
    const now=clock.nowMs(),prior=lastNativeFrameAt,cadence=d===null?TICK_MS:moveCadenceMs;
    if(!whole(now)||prior!==null&&now<prior){held=true;return 'unknown';}
    if(prior!==null&&now-prior<cadence)return 'waiting';
    try{
      const result=selected.move(root=>{
        const rootCurrent=()=>!!readOriginalWindShiftOrderActorRoot(root,'move',room,world,raw,'idle')&&
          binding===link&&member?.()===true&&ownsBinding(link,'idle')&&retained===null;
        if(!before.current('idle')||!rootCurrent())return null;
        const stepped=RoomRuntime.prototype.advanceOriginalWindShiftOrderSelected.call(room,file,world,root,h,rootCurrent);
        const after=pin(h);
        if(!stepped||!after||!after.current('idle')||after.body!==body||after.epoch!==before.epoch||
           after.frame!==before.frame+1||after.roomTick!==before.roomTick+1||body.x!==sx||body.y!==sy||!rootCurrent())return null;
        const verdict=d===null?true:RoomRuntime.prototype.moveOriginalWindShiftOrderSelected.call(room,file,world,root,h,
          {tick:after.roomTick,x,y,z:0,speedMul:1}).allowed;
        if(!after.current('idle')||ownEmptyCarrier()?.body!==body||Math.hypot(body.x-sx,body.y-sy)>distance+1e-6||
           !dryFoot(world,(body.x+sx)/2,(body.y+sy)/2)||!rootCurrent())return null;
        return verdict?'advanced' as const:'blocked' as const;
      });
      const end=clock.nowMs();
      if(!result||!whole(end)||end<now){held=true;return 'unknown';}
      lastNativeFrameAt=end;return result;
    }catch{held=true;return 'unknown';}
  }
  const actor=Object.freeze({
    attach,resume,motion,
    healthy(){return !held&&ownNative()&&native.current('idle');},
    confirms(h:OriginalWindShiftOrderHandle,b:OriginalWindShiftOrderPhoneBinding){return b===binding&&pin(h)?.current('idle')===true;},
    observeClosed(b:OriginalWindShiftOrderPhoneBinding,h:OriginalWindShiftOrderHandle|null,pending:WindShiftOrderHold|null){
      if(!ownsOriginalWindShiftOrderPhoneBinding(b,file)||!b.observedClosed())return false;
      if(!binding)return !held&&h===null&&pending===null;
      if(binding!==b||h!==handle||!mounted||member?.()!==true||pending!==null&&retained!==null&&!sameWindShiftOrderHold(pending,retained))return false;
      binding=null;retained=pending??retained;return true;
    },
    retained(h:OriginalWindShiftOrderHandle){return pin(h)?.current('idle')===true?retained:null;},
    clearVerified(h:OriginalWindShiftOrderHandle,hold:WindShiftOrderHold,verify:()=>boolean){
      const old=retained,p=pin(h);
      if(!p?.current('idle')||old!==null&&!sameWindShiftOrderHold(old,hold)||!verify()||retained!==old||!p.current('idle'))return false;
      retained=null;return true;
    },
  });
  activeActors.set(file,Object.freeze({room,world,pin,checkpoint}));
  return Object.freeze({room,world,actor});
}

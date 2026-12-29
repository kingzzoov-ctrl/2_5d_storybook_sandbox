/** Actual owner-local Orchard G admission and native cold body carriage.
 * No crossing, generic transport, default join or old-file reader is installed. */
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { BASE_MOVE_SPEED,TICK_MS,BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { ORCHARD_OWN_LOCAL_VISIT,equalOriginalOrchardOwnCommand,originalOrchardOwnRequest,originalOrchardPhoneRef,
  readOriginalOrchardOwnCommand,type OrchardOwnCommand,type OrchardOwnDirection }
  from '../../../shared/types/r2_original_orchard_private_play.ts';
import { EntityKind } from '../../../shared/types/wire.ts';
import { Elevation } from '../../../shared/types/tile.ts';
import { decodePacket,dequantizePos,quantizePos,PacketOp } from '../../../shared/net/delta.ts';
import { checksumOf,loadPlayerEquipmentState,PLAYER_EQUIPMENT_MAX,PLAYER_EQUIPMENT_MAX_BYTES,readRoomRuntimeSql,
  ROOM_RUNTIME_MIGRATION_NAME,ROOM_RUNTIME_MIGRATION_VERSION,RoomRole,RoomStatus,
  migrateRoomSystems,migrateRoomRuntime,migrateWorldPersistence,observePlayerLedger,savePlayerLedgers } from '../db/repo.ts';
import { exactOriginalCreekWitnessTable } from '../db/r2_native_creek_witness_schema.ts';
import { SqliteDb } from '../db/driver.sqlite.ts';
import { readOriginalOrchardPrivateFile,ownsOriginalOrchardPrivateWorldRoot,type OriginalOrchardPrivateFile }
  from '../db/r2_original_orchard_private_file.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { bindOriginalOrchardPersonalFullGeometry } from '../world/r2_orchard_personal_full_geometry.ts';
import { buildOrchardMillRaces } from '../world/chapters/orchard_valley_scene.ts';
import { RoomRuntime,type RoomRuntimeOptions,type TrustedVisitLanding } from './room.ts';
import { ownsOriginalOrchardPrivatePhoneBinding,ownsOriginalOrchardPhoneNoWorkProof,
  type OriginalOwnOrchardPhoneBinding,type OriginalOwnOrchardNoWorkProof } from './r2_original_orchard_private_service.ts';

const canonicalGate={x:4.5,y:16.5} as const;
const arrival='r2_orchard_own_local_arrival_v1',tag='main.'+arrival;
const ddl='CREATE TABLE '+arrival+
  ' (slot INTEGER PRIMARY KEY CHECK(slot=1), installation TEXT NOT NULL, room TEXT NOT NULL, actor TEXT NOT NULL,'+
  ' visit INTEGER NOT NULL CHECK(visit=2), request TEXT NOT NULL, frame INTEGER NOT NULL CHECK(frame>=0)) STRICT';
const ownerHandle=Symbol('original own Orchard live visit');
export type OriginalOrchardOwnerHandle=Readonly<{[ownerHandle]:true}>;
type Origin=Readonly<{actorId:string;visit:2;request:string;frame:number}>;
type NoWork=Readonly<{epoch:string;frame:number;command:OrchardOwnCommand}>;
type Phase='idle'|'active';
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const request=(v:unknown):v is string=>typeof v==='string'&&
  /^private-g:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(v)?.[0]===v;
const durablePlayerColumns='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const offsets={north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const;
const identity=new WeakSet<RoomRuntime>();
const selectedRoom=new WeakSet<OriginalOrchardPrivateFile>();
const bornActors=new WeakMap<object,Readonly<{file:OriginalOrchardPrivateFile;room:RoomRuntime;world:WorldSim}>>();
/** Read-only witness of the sole actor returned by the actual selected born
 * Room constructor. A structural actor-shaped callback never mints this. */
export function ownsOriginalOrchardPrivateActor(actor:object,file:OriginalOrchardPrivateFile,
    room:RoomRuntime,world:WorldSim):boolean{
  const issued=bornActors.get(actor);
  return issued?.file===file&&issued.room===room&&issued.world===world;
}

/** Create the unpublished actual original native Room/World. The chosen
 * file is pristine installing or genuine terminal; no existing default room. */
export function makeOriginalOrchardPrivateActorRoom(source:Readonly<{
    file:OriginalOrchardPrivateFile;db:SqliteDb;mode:'create'|'reopen';
    installingCurrent(phase:Phase):boolean;coldCurrent(phase:Phase):boolean;
  }>,clock:RoomRuntimeOptions['clock']){
  const file=readOriginalOrchardPrivateFile(source.file);
  if(!file||selectedRoom.has(source.file)||source.db.connection()!==file.raw||
     !(source.mode==='create'?source.installingCurrent('idle'):source.coldCurrent('idle')))
    throw Error('Original private Orchard room needs an unused native file role');
  selectedRoom.add(source.file);
  const scene=buildOrchardMillRaces(),side=scene.engineSize,raw=file.raw;
  const world=file.createWorld();
  if(!world)throw Error('The selected native Orchard did not create its original World');
  for(let i=0;i<scene.tiles.length;i++){
    const tile=scene.tiles[i]!,x=i%side,y=Math.floor(i/side);
    world.setCell(x,y,tile);
    world.fluid.setCell(x,y,{elev:tile.elev,base:tile.base,solid:world.grid.isSolidAt(x,y),
      amount:tile.elev===Elevation.DEEP?1000:0});
  }
  const row=()=>raw.get('SELECT id,owner_id,status,world_seed,max_players FROM main.rooms WHERE id=?',[file.roomId]);
  const exact=()=>{const r=row();return r?.id===file.roomId&&r.owner_id===file.ownerId&&r.status===RoomStatus.CLOSED&&
      r.world_seed===743&&r.max_players===1;};
  const build=()=>new RoomRuntime({roomId:file.roomId,ownerId:file.ownerId,clock,
    host:world,maxPlayers:1,worldSeed:743,spawnOrigin:canonicalGate},source.db);
  let room:RoomRuntime;
  if(source.mode==='create'){
    room=raw.transaction(()=>{
      if(!source.installingCurrent('active')||raw.get('SELECT 1 FROM main.rooms LIMIT 1',[])!==undefined)
        throw Error('The new original Orchard room source is not vacant');
      const built=build();
      if(raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
          [RoomStatus.CLOSED,file.roomId,file.ownerId,RoomStatus.OPEN]).changes!==1||!exact())
        throw Error('Original Orchard private room did not become CLOSED to generic callers');
      return built;
    });
    if(!source.installingCurrent('idle')||!exact())throw Error('Original private Orchard room creation was not confirmed');
    const now=clock.nowMs();
    if(migrateRoomSystems(source.db,now).drift||migrateWorldPersistence(source.db,now).drift||
       migrateRoomRuntime(source.db,now).drift||!source.installingCurrent('idle')||!exact())
      throw Error('Original private Orchard save formats were not established');
  }else{
    const stamp=()=>[raw.get('SELECT total_changes() AS n',[])?.n,
      raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('PRAGMA main.data_version',[])?.data_version];
    const before=stamp();
    if(!source.coldCurrent('idle')||!exact()||!before.every(whole))throw Error('Unknown original Orchard cold room');
    room=build();
    if(!source.coldCurrent('idle')||!exact()||!stamp().every((v,i)=>v===before[i]))
      throw Error('Cold original Orchard room attempted a native rewrite');
  }
  const actor=bindOriginalOrchardPrivateActor(source.file,room,world);
  bornActors.set(actor,Object.freeze({file:source.file,room,world}));
  return Object.freeze({room,world,actor});
}

export function bindOriginalOrchardPrivateActor(file:OriginalOrchardPrivateFile,room:RoomRuntime,world:WorldSim) {
  const native=readOriginalOrchardPrivateFile(file),store=room.db;
  if(!native||!(store instanceof SqliteDb)||!(world instanceof WorldSim)||Object.getPrototypeOf(room)!==RoomRuntime.prototype||
     SqliteDb.prototype.connection.call(store)!==native.raw||room.worldSaveHost!==world||room.id!==native.roomId||
     world.roomId!==room.id||room.ownerId!==native.ownerId||identity.has(room))throw Error('Original Orchard owner carriage refused');
  identity.add(room);
  const {raw,installation,ownerId,roomId}=native,geometry=bindOriginalOrchardPersonalFullGeometry(world);
  // One logical visit, even on the next genuine physical connection.
  const handle:OriginalOrchardOwnerHandle=Object.freeze({[ownerHandle]:true as const});
  let mounted=false,held=false,attempting=false,carrier:OriginalOwnOrchardPhoneBinding|null=null;
  let lastMove=-1,retained:OrchardOwnCommand|null=null;
  // One physical phone allows one outstanding turn. This is only the exact
  // latest server-proven no-work receipt, never a row-absence inference.
  let noWork:NoWork|null=null,originalAttempt:NoWork|null=null;
  const usedNoWorkProofs=new WeakSet<OriginalOwnOrchardNoWorkProof>();
  let lastNativeMember:(()=>boolean)|null=null;
  function sameRoom() {
    return native!.ownsRoom(room,world)&&room.db===store&&room.ownerId===ownerId&&room.worldSaveHost===world&&
      SqliteDb.prototype.connection.call(store as SqliteDb)===raw;
  }
  function nativeActor() {
    return sameRoom()&&room.members.size===1&&room.members.get(ownerId)?.role===RoomRole.OWNER&&world.playerCount===1?
      RoomRuntime.prototype.pinOriginalDetachedLowlandsActor.call(room,store as SqliteDb,world,ownerId):null;
  }
  function roomRow() {
    const rs=raw.all('SELECT id,owner_id,status,world_seed,max_players,world_tick FROM main.rooms LIMIT 2',[]),r=rs[0];
    return rs.length===1&&r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&
      r.world_seed===743&&r.max_players===1&&whole(r.world_tick)?r:null;
  }
  function exactArrivalTable() {
    const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
      [arrival,arrival]),r=rows[0];
    return rows.length===1&&r?.type==='table'&&r.name===arrival&&r.tbl_name===arrival&&r.sql===ddl;
  }
  function readArrival():Origin|null {
    if(!exactArrivalTable())return null;
    const rows=raw.all('SELECT * FROM '+tag+' LIMIT 2',[]),r=rows[0];
    return rows.length===1&&r?.slot===1&&r.installation===installation&&r.room===roomId&&r.actor===ownerId&&
      r.visit===ORCHARD_OWN_LOCAL_VISIT&&request(r.request)&&whole(r.frame)&&r.frame<=world.frame?
      Object.freeze({actorId:ownerId,visit:ORCHARD_OWN_LOCAL_VISIT,request:r.request,frame:r.frame}):null;
  }
  const originImage=(a:Origin)=>JSON.stringify([installation,roomId,a.actorId,a.visit,a.request,a.frame]);
  const arrivalCut=(a:Origin,known:NoWork|null)=>JSON.stringify([originImage(a),known===null?null:
    [known.epoch,known.frame,originalOrchardOwnRequest(known.command),known.command]]);
  function readArrivalCut(a:Origin,image:string):Readonly<{known:NoWork|null}>|null{
    try{
      const full:unknown=JSON.parse(image);
      if(!Array.isArray(full)||full.length!==2||full[0]!==originImage(a)||JSON.stringify(full)!==image)return null;
      const fact:unknown=full[1];
      if(fact===null)return Object.freeze({known:null});
      if(!Array.isArray(fact)||fact.length!==4||!originalOrchardPhoneRef(fact[0])||!whole(fact[1])||fact[1]<a.frame||fact[1]>world.frame)return null;
      const c=readOriginalOrchardOwnCommand(fact[3]);
      if(!c||fact[2]!==originalOrchardOwnRequest(c)||JSON.stringify(c)!==JSON.stringify(fact[3]))return null;
      return Object.freeze({known:Object.freeze({epoch:fact[0],frame:fact[1],command:c})});
    }catch{return null;}
  }
  const sameShot=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>b[i]===v);
  function readOriginalEquipment() {
    try{
      const schema=readRoomRuntimeSql(),declaration=schema.replace(/\r\n/g,'\n')
        .match(/^CREATE TABLE IF NOT EXISTS player_equipment_state \(\n[\s\S]*?^\);/m)?.[0];
      const migration=raw.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version=? OR name=?',
        [ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME]);
      if(!declaration||!exactOriginalCreekWitnessTable(raw,'player_equipment_state',declaration,false,true)||
         migration.length!==1||migration[0]?.version!==ROOM_RUNTIME_MIGRATION_VERSION||
         migration[0].name!==ROOM_RUNTIME_MIGRATION_NAME||migration[0].checksum!==checksumOf(schema))return null;
      const rows=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),r=rows[0];
      if(rows.length!==1||r?.user_id!==ownerId||typeof r.equipment_json!=='string'||
         r.equipment_json.length>PLAYER_EQUIPMENT_MAX_BYTES||!whole(r.saved_at))return null;
      const decoded:unknown=JSON.parse(r.equipment_json);
      if(!decoded||typeof decoded!=='object')return null;
      const list=(decoded as {data?:{equipment?:unknown}}).data?.equipment;
      if(!Array.isArray(list)||list.length>PLAYER_EQUIPMENT_MAX||
         !list.every((v,i)=>whole(v)&&v>0&&(i===0||v>list[i-1]))||
         r.equipment_json!==JSON.stringify({$v:1,data:{equipment:list}}))return null;
      const old=loadPlayerEquipmentState(store as SqliteDb,ownerId);
      if(old.corrupt||JSON.stringify(old.equipment)!==JSON.stringify(list))return null;
      return Object.freeze({equipment:Object.freeze(list as number[]),equipmentJson:r.equipment_json,savedAt:r.saved_at,
        schema:checksumOf(schema)});
    }catch{return null;}
  }
  const sameEquipment=(a:readonly number[],b:readonly number[])=>a.length===b.length&&
    [...a].sort((x,y)=>x-y).every((n,i)=>whole(n)&&n>0&&n===b[i]);
  function checkpointImage() {
    const rows=raw.all('SELECT '+durablePlayerColumns+' FROM main.users LIMIT 2',[]),u=rows[0];
    const rr=roomRow(),ps=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players LIMIT 2',[]),p=ps[0];
    if(!rr||rows.length!==1||u?.id!==ownerId||!finite(u.pos_x)||!finite(u.pos_y)||u.pos_z!==0||
       !whole(u.hp)||u.hp===0||!whole(u.level)||u.level===0||!whole(u.dir)||
       u.carrying_entity_id!==null||ps.length!==1||p?.room_id!==roomId||p.user_id!==ownerId||p.role!==RoomRole.OWNER||
       !whole(p.joined_at)||!whole(p.last_seen_at)||!(p.snapshot_blob instanceof Uint8Array))return null;
    const cold=observePlayerLedger(store as SqliteDb,ownerId),gear=readOriginalEquipment();
    if(!gear||(cold.kind!=='canonical-empty'&&cold.kind!=='canonical-positive')||!cold.ledger)return null;
    const decoded=decodePacket(p.snapshot_blob),players=decoded.upserts.filter(e=>e.kind===EntityKind.PLAYER);
    if(decoded.op!==PacketOp.FULL||decoded.bytesConsumed!==p.snapshot_blob.length||decoded.tick!==rr.world_tick||
       players.length!==1||players[0]?.id!==ownerId||players[0].fields.z!==0||
       players[0].fields.x!==dequantizePos(quantizePos(u.pos_x))||players[0].fields.y!==dequantizePos(quantizePos(u.pos_y)))return null;
    const f=players[0].fields,heldItem=u.held_item_id===null?0:u.held_item_id;
    if(!whole(heldItem)||!whole(f.weaponId)||!whole(u.exp)||!whole(u.max_hp)||typeof u.talent_json!=='string'||
       f.level!==u.level||f.hp!==u.hp||f.maxHp!==u.max_hp||f.dir!==u.dir||f.heldItemId!==heldItem)return null;
    const talents:unknown=JSON.parse(u.talent_json);
    if(!Array.isArray(talents)||talents.some(t=>typeof t!=='string'||t.length===0)||
       new Set(talents).size!==talents.length||JSON.stringify(talents)!==u.talent_json)return null;
    return Object.freeze({body:Object.freeze({x:u.pos_x,y:u.pos_y,tick:decoded.tick,snapshot:p.snapshot_blob}),
      profile:Object.freeze({level:u.level,exp:u.exp,hp:u.hp,maxHp:u.max_hp,dir:u.dir,heldItem,weapon:f.weaponId,
        talents:Object.freeze(talents as string[]),equipment:gear.equipment}),
      image:JSON.stringify([installation,roomId,ownerId,world.frame,rr.world_tick,
        durablePlayerColumns.split(',').map(k=>u[k]),p.joined_at,p.last_seen_at,Buffer.from(p.snapshot_blob).toString('base64'),
        gear.schema,gear.equipmentJson,gear.savedAt]),
      bag:cold.ledger});
  }

  function actualProfileMatches(cold:NonNullable<ReturnType<typeof checkpointImage>>){
    const exported=world.exportPlayerSnapshots(),hot=exported[0],body=world.physics.bodies.get(ownerId),
      projection=room.playerState(ownerId),v=world.vitalsOf(ownerId),want=cold.profile;
    return exported.length===1&&hot?.userId===ownerId&&!!body&&!!projection&&!!v&&
      hot.x===cold.body.x&&hot.y===cold.body.y&&hot.z===0&&body.x===hot.x&&body.y===hot.y&&body.z===0&&
      hot.level===want.level&&hot.exp===want.exp&&Math.trunc(hot.hp)===want.hp&&Math.trunc(v.hp)===want.hp&&
      v.maxHp===want.maxHp&&projection.dir===want.dir&&projection.weaponId===want.weapon&&
      (world.weaponOf(ownerId)??0)===want.weapon&&projection.heldItemId===want.heldItem&&
      (hot.heldItemId??0)===want.heldItem&&!!hot.talent&&
      JSON.stringify([...hot.talent].sort())===JSON.stringify([...want.talents].sort())&&
      !!hot.equipment&&sameEquipment(hot.equipment,want.equipment);
  }
  function nativeBagMatches(cold:NonNullable<ReturnType<typeof checkpointImage>>['bag']) {
    const warm=room.exportPlayerLedgers().get(ownerId);
    return !!warm&&warm.total===cold.total&&warm.counts.size===cold.counts.size&&
      [...warm.counts].every(([id,n])=>cold.counts.get(id)===n);
  }
  function bindingCurrent(link:OriginalOwnOrchardPhoneBinding,phase:Phase){
    return !held&&ownsOriginalOrchardPrivatePhoneBinding(link,file)&&sameRoom()&&native!.current(phase)&&
      originalOrchardPhoneRef(link.epoch)&&link.raw===raw&&link.actorId===ownerId&&
      link.visit===ORCHARD_OWN_LOCAL_VISIT&&link.installation===installation&&link.bindingDigest===native!.bindingDigest&&link.current(phase);
  }
  function compatible(handleToCheck:OriginalOrchardOwnerHandle,phase:Phase){
    return handleToCheck===handle&&mounted&&carrier!==null&&bindingCurrent(carrier,phase)&&lastNativeMember?.()===true;
  }
  function pinLanding(link:OriginalOwnOrchardPhoneBinding) {
    const {x,y}=canonicalGate,frame=world.frame,grid=world.grid;
    const dry=()=>world.frame===frame&&world.grid===grid&&!grid.isSolidAt(4,16)&&grid.floorIdAt(4,16)===302&&
      world.fluid.amountAt(4,16)===0&&world.physics.groundZAt(x,y)===0&&
      !world.physics.isBlockedAt(x,y,RADIUS_PLAYER);
    let body:ReturnType<typeof world.physics.bodies.get>;
    const still=(phase:Parameters<TrustedVisitLanding['check']>[0])=>{
      if(!bindingCurrent(link,'active')||!roomRow()||!dry())return false;
      if(phase==='empty')return room.members.size===0&&world.playerCount===0;
      body??=world.physics.bodies.get(ownerId);
      return world.playerCount===1&&body?.id===ownerId&&world.physics.bodies.get(ownerId)===body&&
        body.x===x&&body.y===y&&body.z===0&&room.members.get(ownerId)?.role===RoomRole.OWNER&&
        geometry.pinOwnStationFoot(ownerId,'G')?.current()===true;
    };
    return Object.freeze({actorId:ownerId,profileRoom:null,x,y,check:still,holdUncertainGrant(){held=true;}});
  }

  function installFreshArrival(installing:(phase:Phase)=>boolean) {
    const genuine=(p:Phase)=>native!.installingRoomCurrent(room,world,p)&&installing(p)===true&&
      native!.installingRoomCurrent(room,world,p);
    if(held||attempting||mounted||!genuine('idle')||!roomRow()||exactArrivalTable())
      throw Error('Cannot reserve the original private local G table');
    raw.transaction(()=>{
      if(!genuine('active')||!roomRow()||raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])!==undefined)
        throw Error('The original private G is not vacant');
      raw.exec(ddl.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(!exactArrivalTable()||!genuine('active'))throw Error('The private G table was not established');
    });
    if(!genuine('idle')||!exactArrivalTable()||!genuine('idle'))throw Error('The private G table commit was not confirmed');
  }
  function attachOwn(link:OriginalOwnOrchardPhoneBinding) {
    const denied=()=>Object.freeze({status:'not-admitted' as const});
    const unsure=()=>{held=true;return Object.freeze({status:'unconfirmed' as const});};
    if(held||attempting||carrier!==null||!bindingCurrent(link,'idle'))return denied();
    if(mounted){
      if(!readArrival()||lastNativeMember?.()!==true||!nativeActor())return unsure();
      carrier=link;return Object.freeze({status:'bound' as const,handle});
    }
    if(world.frame!==0||!roomRow()||!exactArrivalTable()||readArrival()||
       raw.get('SELECT 1 FROM '+tag+' LIMIT 1',[])!==undefined||raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])!==undefined||
       observePlayerLedger(store as SqliteDb,ownerId).kind!=='uninitialized')return denied();
    attempting=true;
    try{
      const frame=world.frame,r='private-g:'+randomUUID(),landing=pinLanding(link);
      raw.transaction(()=>{
        if(!landing.check('empty'))throw Error('Changed original private admission');
        const bag=savePlayerLedgers(store as SqliteDb,new Map([[ownerId,{counts:new Map<number,number>(),total:0}]]),room.clock.nowMs());
        if(bag.rows!==1||bag.saved!==1||bag.skipped||bag.dropped||
           observePlayerLedger(store as SqliteDb,ownerId).kind!=='canonical-empty')
          throw Error('Original private G does not have a canonical empty bag');
        const joined=RoomRuntime.prototype.joinOriginalOwnOrchardSelected.call(room,file,world,landing);
        if(!joined.ok||!nativeActor()||!landing.check('written'))throw Error('Unconfirmed actual private G seat');
        // The old join commits the FULL room_players snapshot. Persist and
        // read back the matching actual same-position users profile as well.
        RoomRuntime.prototype.checkpointVisit.call(room,store as SqliteDb,ownerId);
        const cold=checkpointImage();
        if(!cold||!actualProfileMatches(cold)||!nativeBagMatches(cold.bag)||!landing.check('written')||
           raw.run('INSERT INTO '+tag+' VALUES(1,?,?,?,?,?,?)',[installation,roomId,ownerId,
             ORCHARD_OWN_LOCAL_VISIT,r,frame]).changes!==1||readArrival()?.request!==r||!bindingCurrent(link,'active'))
          throw Error('Unconfirmed actual owner local G admission');
      });
      const origin=readArrival(),at=nativeActor(),saved=checkpointImage();
      if(!origin||origin.request!==r||origin.frame!==frame||!at||!saved||!actualProfileMatches(saved)||!nativeBagMatches(saved.bag)||
         !bindingCurrent(link,'idle'))return unsure();
      mounted=true;lastNativeMember=at;carrier=link;
      return Object.freeze({status:'bound' as const,handle});
    }catch{return unsure();}
    finally{attempting=false;}
  }
  function observeClosed(link:OriginalOwnOrchardPhoneBinding,h:OriginalOrchardOwnerHandle|null,attempted:boolean,
      pending:OrchardOwnCommand|null){
    if(!ownsOriginalOrchardPrivatePhoneBinding(link,file)||!link.observedClosed())return false;
    if(carrier===null)return !held&&(!attempted||h===null);
    if(carrier!==link||h!==handle||!mounted||lastNativeMember?.()!==true)return false;
    if(pending!==null&&retained!==null&&!equalOriginalOrchardOwnCommand(pending,retained))return false;
    carrier=null;
    // EOF does not settle a possible mutation. Retain the exact original
    // turn for the same owner on rebind, without clearing native leaf holds.
    retained=pending??retained;
    return true;
  }
  function captureInOwnerRoot(token:object) {
    if(held||attempting||carrier!==null||retained!==null||!mounted||lastNativeMember?.()!==true||
       !ownsOriginalOrchardPrivateWorldRoot(token,'capture',world,raw))return null;
    const a=readArrival(),known=noWork,physics=world.physics,fluid=world.fluid,body=physics.bodies.get(ownerId),
      frame=world.frame,v=world.vitalsOf(ownerId),tick=room.state.meta.tick;
    if(!a||!body||!v||!finite(body.x)||!finite(body.y))return null;
    const {x,y}=body,hp=v.hp,fx=Math.floor(x),fy=Math.floor(y);
    const stable=()=>world.frame===frame&&world.physics===physics&&world.fluid===fluid&&physics.bodies.get(ownerId)===body&&
      body.x===x&&body.y===y&&body.z===0&&body.vz===0&&body.state===BodyState.NORMAL&&body.carriedBy===null&&body.carrying===null&&
      body.radius===RADIUS_PLAYER&&finite(hp)&&hp>0&&world.vitalsOf(ownerId)?.hp===hp&&world.vitalsOf(ownerId)?.downed===false&&
      fx>=0&&fx<48&&fy>=0&&fy<30&&fluid.inBounds(fx,fy)&&fluid.amountAt(fx,fy)===0&&physics.groundZAt(x,y)===0&&
      !physics.isBlockedAt(x,y,RADIUS_PLAYER)&&lastNativeMember?.()===true&&ownsOriginalOrchardPrivateWorldRoot(token,'capture',world,raw);
    if(!stable())return null;
    try{
      const beforeGear=readOriginalEquipment(),hot=world.exportPlayerSnapshots();
      if(!beforeGear||hot.length!==1||hot[0]?.userId!==ownerId||!hot[0].equipment||
         !sameEquipment(hot[0].equipment,beforeGear.equipment)||!stable())return null;
      // Save the one original true profile/ledger; do NOT invoke the old removal
      // closure here, or run ordinary leave/save after marking the file terminal.
      RoomRuntime.prototype.checkpointVisit.call(room,store as SqliteDb,ownerId);
      if(raw.run('UPDATE main.rooms SET world_tick=? WHERE id=? AND owner_id=? AND status=?',
        [tick,roomId,ownerId,RoomStatus.CLOSED]).changes!==1)return null;
      const saved=checkpointImage();
      return saved&&saved.body.x===x&&saved.body.y===y&&actualProfileMatches(saved)&&
        sameEquipment(saved.profile.equipment,beforeGear.equipment)&&nativeBagMatches(saved.bag)&&stable()&&
        lastNativeMember?.()===true&&readArrival()?.request===a.request&&noWork===known&&ownsOriginalOrchardPrivateWorldRoot(token,'capture',world,raw)?
        Object.freeze({player:saved.image,arrival:arrivalCut(a,known)}):null;
    }catch{return null;}
  }
  function resumeInOwnerRoot(token:object,playerImage:string,originalArrival:string){
    if(held||attempting||mounted||carrier!==null||!sameRoom()||!ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw))return false;
    let good=false;
    attempting=true;
    try{
      const a=readArrival(),saved=checkpointImage(),arrival=a?readArrivalCut(a,originalArrival):null;
      if(!a||!arrival||!saved||saved.image!==playerImage||noWork!==null)return false;
      const {x,y,tick,snapshot}=saved.body,frame=world.frame;
      const cellX=Math.floor(x),cellY=Math.floor(y);
      const current=()=>world.frame===frame&&ownersResume()&&cellX>=0&&cellX<48&&cellY>=0&&cellY<30&&world.fluid.inBounds(cellX,cellY)&&
        world.fluid.amountAt(cellX,cellY)===0&&world.physics.groundZAt(x,y)===0&&
        !world.physics.isBlockedAt(x,y,RADIUS_PLAYER)&&readArrival()?.request===a.request;
      const ownersResume=()=>ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,raw)&&roomRow()!==null;
      const landing:TrustedVisitLanding=Object.freeze({actorId:ownerId,profileRoom:roomId,x,y,check:current,
        holdUncertainGrant(){held=true;}});
      const joined=RoomRuntime.prototype.joinOriginalOwnOrchardSelected.call(room,file,world,landing,{root:token,tick,snapshot});
      const next=checkpointImage(),member=nativeActor(),v=world.vitalsOf(ownerId),body=world.physics.bodies.get(ownerId);
      if(!joined.ok||!sameShot(snapshot,next?.body.snapshot??new Uint8Array())||next?.image!==playerImage||
         !member||!next||!actualProfileMatches(next)||!v||v.downed||v.hp<=0||!body||body.x!==x||body.y!==y||body.z!==0||
         !nativeBagMatches(saved.bag)||!current())
        return false;
      lastNativeMember=member;mounted=true;noWork=arrival.known;good=true;return true;
    }catch{return false;}
    finally{attempting=false;if(!good)held=true;}
  }
  return Object.freeze({installFreshArrival,attachOwn,observeClosed,captureInOwnerRoot,resumeInOwnerRoot,
    confirmsOwn(h:OriginalOrchardOwnerHandle,c:OriginalOwnOrchardPhoneBinding){
      return c===carrier&&compatible(h,'idle');
    },
    origin(h:OriginalOrchardOwnerHandle,phase:Phase){
      return compatible(h,phase)?readArrival():null;
    },

    current(h:OriginalOrchardOwnerHandle,phase:Phase){return compatible(h,phase);},
    readOriginalGAdmission(phase:Phase,root?:object){
      const owns=()=>sameRoom()&&(native!.current(phase)||(phase==='idle'?native!.terminalConfirmed():
        root!==undefined&&ownsOriginalOrchardPrivateWorldRoot(root,'resume',world,raw)));
      if(!owns())return null;
      const a=readArrival();
      if(!a)return null;
      const current=()=>owns()&&readArrival()?.request===a.request;
      return current()?Object.freeze({evidence:a,current}):null;
    },
    readRetained(h:OriginalOrchardOwnerHandle){return compatible(h,'idle')?retained:null;},
    /** One original deliberate act is registered by B, before any native
     * dispatch or positive no-dispatch result. Its issuing epoch is the
     * real accepted C, never a browser-supplied previous epoch. */
    beginOriginalAttempt(h:OriginalOrchardOwnerHandle,b:OriginalOwnOrchardPhoneBinding,c:OrchardOwnCommand){
      const cmd=readOriginalOrchardOwnCommand(c),epoch=b.epoch,frame=world.frame,a=readArrival();
      if(!cmd||!a||!originalOrchardPhoneRef(epoch)||!whole(frame)||frame<a.frame||b!==carrier||!compatible(h,'idle')||retained!==null||
         noWork?.command.ref===cmd.ref)return false;
      originalAttempt=Object.freeze({epoch,frame,command:cmd});
      return world.frame===frame&&compatible(h,'idle');
    },
    /** B positively proved this exact original attempt did not run without
     * a remaining native hold. A settle on a new C still retains the
     * original server issuance epoch; absence of SQL is never evidence. */
    recordConfirmedNotRun(h:OriginalOrchardOwnerHandle,b:OriginalOwnOrchardPhoneBinding,c:OrchardOwnCommand,
        proof:OriginalOwnOrchardNoWorkProof){
      const cmd=readOriginalOrchardOwnCommand(c),attempt=originalAttempt,a=readArrival();
      if(!cmd||!a||!attempt||!equalOriginalOrchardOwnCommand(attempt.command,cmd)||attempt.frame<a.frame||attempt.frame>world.frame||
         b!==carrier||usedNoWorkProofs.has(proof)||!ownsOriginalOrchardPhoneNoWorkProof(proof,b,h,cmd,world.frame)||
         !compatible(h,'idle')||retained!==null)return false;
      usedNoWorkProofs.add(proof);
      if(noWork?.command.ref===cmd.ref)return noWork.epoch===attempt.epoch&&equalOriginalOrchardOwnCommand(noWork.command,cmd);
      noWork=attempt;
      return compatible(h,'idle')&&originalAttempt===attempt&&ownsOriginalOrchardPhoneNoWorkProof(proof,b,h,cmd,world.frame);
    },
    knownNotRunRef(h:OriginalOrchardOwnerHandle,c:OrchardOwnCommand,attemptEpoch:string):'none'|'exact'|'conflict'|null{
      if(!compatible(h,'idle')||!originalOrchardPhoneRef(attemptEpoch))return null;
      if(noWork===null||noWork.command.ref!==c.ref)return 'none';
      if(retained!==null&&(!originalAttempt||originalAttempt.epoch!==attemptEpoch||
         !equalOriginalOrchardOwnCommand(originalAttempt.command,retained)||!equalOriginalOrchardOwnCommand(retained,c)))return 'conflict';
      return noWork.epoch===attemptEpoch&&equalOriginalOrchardOwnCommand(noWork.command,c)?'exact':'conflict';
    },
    finishKnownRetained(h:OriginalOrchardOwnerHandle,command:OrchardOwnCommand,provedSettled:()=>boolean){
      const current=retained;
      if(!current||!equalOriginalOrchardOwnCommand(command,current)||!compatible(h,'idle')||
         provedSettled()!==true||!compatible(h,'idle')||retained!==current)return false;
      retained=null;return true;
    },
    currentSessionOf(a:string){return a===ownerId&&compatible(handle,'idle')?handle:null;},
    moveOwn(h:OriginalOrchardOwnerHandle,d:OrchardOwnDirection){
      const tick=room.state.meta.tick,b=world.physics.bodies.get(ownerId);
      if(retained!==null||!compatible(h,'idle')||!b||b.state!==BodyState.NORMAL||b.z!==0||b.vz!==0||lastMove===tick)return;
      const [u,v]=offsets[d],distance=BASE_MOVE_SPEED*TICK_MS/1000,x=b.x+u*distance,y=b.y+v*distance;
      if(x<0||x>=48||y<0||y>=30)return;
      lastMove=tick;
      RoomRuntime.prototype.applyMove.call(room,ownerId,{tick,x,y,z:0,speedMul:1});
    },
    advanceOneNativeFrame(canStep:()=>boolean){
      if(retained!==null||!compatible(handle,'idle')||!canStep())return false;
      const advanced=RoomRuntime.prototype.advanceOriginalOwnOrchardSelected.call(room,file,world,canStep);
      if(!advanced)held=true;
      return advanced;
    },
  });
}

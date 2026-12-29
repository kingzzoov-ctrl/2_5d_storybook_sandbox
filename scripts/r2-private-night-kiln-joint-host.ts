/** No top-level installation. The optional owner-curated private host joins
 * exactly one original native world, room, actor writer and frame driver.
 * It registers neither a public room/listing nor a normal player route. */
import { randomUUID } from 'node:crypto';
import { R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,SqliteDb,claimFreshR2TerrainAllocation,
  readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createRoom,getRoom,loadWorldState,loadReconnectSnapshot,RoomStatus,setRoomStatus,touchRoom,
  loadChunk,loadChunkRoofs,listRoomChunkCoords,observePlayerLedger,
} from '../server/src/db/repo.ts';
import { RoomRuntime,type TrustedVisitLanding } from '../server/src/net/room.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { CHUNK_W,encodeRoofRle } from '../server/src/world/chunk.ts';
import { packFluidAmounts } from '../server/src/world/fluid.ts';
import { bindR2NightKilnBellRules } from './r2-private-night-kiln/bell-rules.ts';
import type { LocalCastWarning } from './r2-private-night-kiln/cast.ts';
import { BaseFluid,Elevation } from '../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { NIGHT_KILN_WILD_SPECIES } from './r2-private-night-kiln/encounter-scene.ts';
import { canEnter } from '../shared/world/passable.ts';
import { R2_REGION_NAMESPACE,R2_REGION_CONTENT_REVISION } from '../server/src/world/r2_production_regions.ts';
import { bindNightKilnNativeWorkshop,prepareJointNightKilnNativeWorkshop,type NativeNightKilnStamp } from './r2-private-night-kiln-native.ts';
import { readOriginalNativeNightWhiteBrickSite } from '../server/src/net/r2_night_kiln_native_workshop.ts';
import { NIGHT_KILN_PRIVATE_JOINT_ENTRY,NIGHT_KILN_PRIVATE_JOINT_MAP,NIGHT_KILN_PRIVATE_JOINT_MODE,
  NIGHT_KILN_PRIVATE_JOINT_SEED } from './r2-private-night-kiln-joint-layout.ts';

import { pinPrivateRegionalNativeSchema } from './r2-private-regional-store-proof.ts';
import { PrivateRegionalNativeWriter } from './r2-private-regional-native-writer.ts';
import { claimOriginalNightWhiteBrickSelection,ORIGINAL_NIGHT_WHITE_BRICK_EDITION,ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE,
  type OriginalNightWhiteBrickReceipt } from '../server/src/net/r2_night_own_white_brick_scope.ts';
import { pinNightKilnJointOwner,type NightKilnJointOwner,type NightKilnJointCap,type NightKilnJointOptions }
  from '../server/src/net/r2_night_kiln_joint_owner.ts';
export { selectNightKilnJointOwner } from '../server/src/net/r2_night_kiln_joint_owner.ts';
export type { NightKilnJointOwner,NightKilnJointCap } from '../server/src/net/r2_night_kiln_joint_owner.ts';
type JointOptions=NightKilnJointOptions;

const legacyOwnerName='r2_night_kiln_joint_host_v1';
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const sameBytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((x,i)=>x===b[i]);

/** The legacy adapter's JS depth can otherwise stay active after SQLite
 * has already discarded its root. It is not a second native phase proof. */
function originalJointNativePhase(db:SqlConnection):boolean|null{
  try{
    const actual=readOriginalNodeSqliteNativeTransactionActive(db);
    return actual!==null&&db.isTransactionActive?.()===actual?actual:null;
  }catch{return null;}
}

function coldOriginal(db:SqlConnection,owner:string,active:boolean){
  const empty=['rooms','room_players','room_chunks','user_sessions','ai_alchemy_recipes','ai_item_instances','room_events'];
  if(originalJointNativePhase(db)!==active||db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[]))return false;
  if(empty.some(name=>db.get('SELECT 1 FROM main.'+name+' LIMIT 1',[])))return false;
  const people=db.all('SELECT * FROM main.users LIMIT 2',[]);
  const u=people[0];
  return people.length===1&&u?.id===owner&&u.inventory_json==='{}'&&
    u.talent_json==='[]'&&u.level===1&&u.exp===0&&u.hp===100&&u.max_hp===100&&u.pos_x===0&&u.pos_y===0&&
    u.pos_z===0&&u.dir===0&&u.state_flag===0&&u.weapon_id===null&&u.ai_weapon_recipe_hash===null&&
    u.held_item_id===null&&u.carrying_entity_id===null&&u.home_room_id===null&&originalJointNativePhase(db)===active;
}

export function assembleNightKilnPrivateJointHost<S extends object>(opts:JointOptions,owner:NightKilnJointOwner<S>){
  const {roomId,ownerId,allocation,db:originalStore}=opts,domain=Object.freeze({...opts.domain});
  const whiteBrickEdition=opts.whiteBrickEdition;
  if(whiteBrickEdition!==undefined&&whiteBrickEdition!==ORIGINAL_NIGHT_WHITE_BRICK_EDITION)
    throw Error('Unknown original Night local first-piece selection');
  const ownWhiteBrick=whiteBrickEdition===ORIGINAL_NIGHT_WHITE_BRICK_EDITION;
  const ownerName=ownWhiteBrick?ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE:legacyOwnerName,ownerSlot='main.'+ownerName;
  if(Object.getPrototypeOf(originalStore)!==SqliteDb.prototype)throw Error('Expected the actual fresh-file SQLite store');
  const db=SqliteDb.prototype.connection.call(originalStore);
  const scope=Object.freeze({...domain,db,installation:randomUUID(),roomId,
    mode:NIGHT_KILN_PRIVATE_JOINT_MODE,mapVersion:NIGHT_KILN_PRIVATE_JOINT_MAP}) satisfies NativeNightKilnStamp;
  if(opts.mode!==scope.mode||opts.mapVersion!==scope.mapVersion||!/^r2:kiln-joint:[a-zA-Z0-9._-]{1,72}$/.test(roomId)||
      !key(ownerId)||!key(domain.worldSaveId)||!key(domain.saveEpoch)||domain.worldNamespace!==R2_REGION_NAMESPACE||
      domain.contentRevision!==R2_REGION_CONTENT_REVISION)throw Error('No explicit compatible joint workshop installation');
  const ownerPin=pinNightKilnJointOwner(owner,opts,db);
  const approved=()=>ownerPin?.current()===true;
  if(!approved())throw Error('The new joint workshop is not independently authorized');
  if(originalJointNativePhase(db)!==false)throw Error('The original joint native file is not confirmed idle');
  // One existing genuine fresh allocation is claimed exactly once. The
  // optional first-piece selection owns that same original allocation,
  // never opens/migrates an earlier #831 file or claims a second map.
  const whiteSelection=ownWhiteBrick?claimOriginalNightWhiteBrickSelection({
    ...domain,raw:db,allocation,installation:scope.installation,roomId,ownerId,mapVersion:scope.mapVersion,
    edition:ORIGINAL_NIGHT_WHITE_BRICK_EDITION},ownerPin):null;
  const allocationPin=ownWhiteBrick?whiteSelection?.allocationPin:claimFreshR2TerrainAllocation(allocation,db),
    schema=pinPrivateRegionalNativeSchema(db,ownerName);
  if(!allocationPin||!schema.known(false,false)||!coldOriginal(db,ownerId,false))
    throw Error('The joint workshop requires the exact fresh exclusive native file');
  let branded=false;
  const marker=[scope.installation,scope.worldNamespace,scope.contentRevision,scope.worldSaveId,scope.saveEpoch,roomId,ownerId,scope.mapVersion,
    ...(ownWhiteBrick?[ORIGINAL_NIGHT_WHITE_BRICK_EDITION]:[])];
  type Phase='installing'|'ready'|'joining'|'occupied'|'parked'|'closed';
  const selector='slot=1 AND installation=? AND namespace=? AND content_rev=? AND world_save=? AND save_epoch=? AND room_id=? AND actor_id=? AND map_version=?'+
    (ownWhiteBrick?' AND edition=?':'');
  const phase=()=>db.get('SELECT phase FROM '+ownerSlot+' WHERE '+selector,marker)?.phase;
  let held=false,withdrawn=false,busy=true,localWorkHold=false;
  let writes:'install'|'seat'|'advance'|'wildlife'|'brick'|'park'|'finish'|null='install';
  const nativePhase=()=>{
    if(held)return null;
    const actual=originalJointNativePhase(db);
    if(actual===null)held=true;
    return actual;
  };
  const native=(active:boolean)=>!withdrawn&&nativePhase()===active&&approved()&&allocationPin()&&
    SqliteDb.prototype.connection.call(originalStore)===db&&schema.known(branded,active)&&nativePhase()===active;
  // The existing explicit marker writes and roots stay on the same raw.
  // The selected regional writer checks the original nested roots as well.
  function inJointRoot<T>(write:()=>T):T{
    if(nativePhase()!==true)throw Error('The original joint active root was lost');
    const value=write();
    if(nativePhase()!==true)throw Error('The original joint write lost its native root');
    return value;
  }
  function jointTransaction<T>(write:()=>T):T{
    try{
      if(nativePhase()!==false)throw Error('The original joint root did not start idle');
      const value=db.transaction(()=>inJointRoot(write));
      if(nativePhase()!==false)throw Error('The original joint root did not confirm native idle');
      return value;
    }catch(error){held=true;throw error;}
  }
  // Exactly one prepared projection. Neither consumer creates another world.
  const selected=prepareJointNightKilnNativeWorkshop({roomId,mode:scope.mode,mapVersion:scope.mapVersion}),world=selected.world;
  const clock=Object.freeze({nowMs:()=>Date.now()});
  const sourceRoom=()=>{
    if(!schema.formatMatches(scope.mapVersion))return false;
    const r=getRoom(originalStore,roomId);
    return r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&r.max_players===1&&
      r.world_seed===NIGHT_KILN_PRIVATE_JOINT_SEED;
  };
  if(!approved()||!native(false))throw Error('Joint workshop scope changed before any installation write');
  jointTransaction(()=>{
    if(!native(true)||!coldOriginal(db,ownerId,true))throw Error('Wrong native database before joint room reservation');
    // Brand the private file atomically with the local owner slot and CLOSED room.
    inJointRoot(()=>db.exec(schema.formatDdl));
    inJointRoot(()=>db.exec(schema.ownerDdl));
    branded=true;
    if(!native(true))throw Error('The native private format or owner table is not exact');
    if(inJointRoot(()=>db.run('INSERT INTO main.'+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+' VALUES(1,?)',[scope.mapVersion])).changes!==1)
      throw Error('Private regional native format not written');
    const ownerInsert=ownWhiteBrick?'INSERT INTO '+ownerSlot+
      " (slot,phase,installation,namespace,content_rev,world_save,save_epoch,room_id,actor_id,map_version,edition,visit,receipt_json) VALUES(1,'installing',?,?,?,?,?,?,?,?,?,NULL,NULL)":
      'INSERT INTO '+ownerSlot+" VALUES(1,'installing',?,?,?,?,?,?,?,?,NULL)";
    if(inJointRoot(()=>db.run(ownerInsert,marker)).changes!==1)
      throw Error('Joint native installation hold not written');
    const now=clock.nowMs();
    inJointRoot(()=>createRoom(originalStore,{id:roomId,ownerId,worldSeed:NIGHT_KILN_PRIVATE_JOINT_SEED,maxPlayers:1,nowMs:now}));
    if(inJointRoot(()=>setRoomStatus(originalStore,roomId,RoomStatus.CLOSED,now))!==1||!sourceRoom()||phase()!=='installing'||!native(true))
      throw Error('Unconfirmed private closed room row');
  });
  if(!native(false)||phase()!=='installing'||!sourceRoom())throw Error('Unconfirmed joint room reservation');

  type NativePin=NonNullable<ReturnType<RoomRuntime['pinPrivateNativeVisitBody']>>;
  type ActualBody=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
  type Command=Readonly<{session:S;cap:NightKilnJointCap}>;
  let command:Command|null=null, binding:{session:S;pin:NativePin}|null=null;
  const isPhase=(expected:Phase,visit:number|null)=>{
    const r=db.get('SELECT phase,visit FROM '+ownerSlot+' WHERE '+selector,marker);
    return r?.phase===expected&&r.visit===visit;
  };
  function assertNativeWrite(actor:boolean,active=true){
    if(localWorkHold||!writes||!native(active)||!sourceRoom())throw Error('Unowned or held native joint workshop write');
    if(isPhase('installing',null)&&writes==='install'&&!actor)return;
    if(command&&writes==='seat'&&command.cap==='admit'&&isPhase('joining',1))return;
    if(command&&binding&&command.session===binding.session&&binding.pin.current()&&isPhase('occupied',1)&&
        (writes==='advance'||writes==='wildlife'||writes==='park'||(writes==='brick'&&ownWhiteBrick&&
          command.cap==='white-brick'&&actor)))return;
    if(!actor&&writes==='finish'&&isPhase('parked',1))return;
    throw Error('Native joint workshop write has no original owner lease');
  }
  const holdNativeWrite=()=>{held=true;};
  const store=new PrivateRegionalNativeWriter(db,ownerId,roomId,assertNativeWrite,holdNativeWrite,schema.originalLazyDdl,'Night Kiln',true);
  const [k2x,k2y]=NIGHT_KILN_PRIVATE_JOINT_ENTRY;
  const foot=Object.freeze({x:k2x+.5,y:k2y+.5,z:0});
  const room=new RoomRuntime({roomId,ownerId,clock,host:world,worldSeed:NIGHT_KILN_PRIVATE_JOINT_SEED,
    maxPlayers:1,requireJoinToken:false,spawnOrigin:foot},store);
  room.bindPrivateRegionalFrameFence(store,world,{
    current:()=>command?.cap==='scheduler'&&writes==='advance'&&nativeActor(command.session)!==null,
    hold:holdNativeWrite,
  });
  const nativeSaveUnknown=world.bindR2SmallWaterRoot(store,()=>{
    const activity=nativePhase();
    if(localWorkHold||activity===null||!native(activity)||!sourceRoom()||
        !['installing','ready','joining','occupied','parked'].includes(String(phase()))||
        nativePhase()!==activity)return undefined;
    return activity;
  });
  function storedTerrainMatches(first=false){
    const s=loadWorldState(store,roomId),coords=listRoomChunkCoords(store,roomId);
    if(!s?.fluid_blob||s.room_id!==world.roomId||s.seed!==world.worldSeed||s.biome!==world.biomeName||
        s.size_cells!==world.sizeCells||!Number.isSafeInteger(s.frame)||s.frame<0||s.frame>world.frame||
        (first&&(world.frame!==0||!world.matchesR2SmallWaterCheckpoint(store,s)))||
        coords.length!==(world.sizeCells/CHUNK_W)**2||coords.length!==world.grid.chunks.size||
        !sameBytes(s.fluid_blob,packFluidAmounts(world.fluid)))return false;
    // Original small-room autosave may keep the exact water page on a
    // later clean frame. Do not report a new persisted terrain frame then.
    return coords.every(({cx,cy})=>{
      const current=world.grid.getChunk(cx,cy),saved=loadChunk(store,roomId,cx,cy),roof=loadChunkRoofs(store,roomId,cx,cy);
      return !!current&&!!saved&&saved.room_id===roomId&&saved.chunk_x===cx&&saved.chunk_y===cy&&!!roof&&
        sameBytes(saved.tiles_blob,current.serialize())&&sameBytes(roof,encodeRoofRle(current.roofs));
    });
  }
  function exactSaved(first=false){
    return native(false)&&sourceRoom()&&nativeSaveUnknown()===false&&storedTerrainMatches(first)&&
      native(false)&&sourceRoom()&&nativeSaveUnknown()===false;
  }
  if(!approved()||!native(false)||!sourceRoom()||!room.saveWorldNow('dispose')||!exactSaved(true)||
      world.frame!==0||room.members.size||world.physics.bodies.size)
    throw Error('The exact joint native map and its initial liquid did not persist');
  const firstSave=room.lastSaveReport;
  if(!firstSave||firstSave.tick!==0||firstSave.memRow!==1||firstSave.systemsRow!==1||
      firstSave.hpSaved||firstSave.hpSkipped||firstSave.ledgerSaved||firstSave.ledgerDropped||firstSave.systemsDropped)
    throw Error('Wrong original native empty joint checkpoint');
  jointTransaction(()=>{
    if(!native(true)||!sourceRoom()||!isPhase('installing',null)||
        inJointRoot(()=>db.run('UPDATE '+ownerSlot+" SET phase='ready' WHERE "+selector+" AND phase='installing'",marker)).changes!==1||
        !isPhase('ready',null))throw Error('Unconfirmed native joint ready owner scope');
  });
  if(!exactSaved(true)||!isPhase('ready',null))throw Error('The closed-row joint workshop never became ready');
  if(ownWhiteBrick&&whiteSelection?.bindRoom(room,store,world)!==true)
    throw Error('Original selected first-piece file cannot bind its actual native room');
  writes=null;
  function nativeActor(session:S){
    if(!binding||!command||binding.session!==session||command.session!==session||!native(false)||
        !sourceRoom()||!isPhase('occupied',1)||!binding.pin.current()||nativeSaveUnknown()!==false)return null;
    return Object.freeze({actorId:ownerId,visit:1,roomId,frame:world.frame,member:binding.pin.member,body:binding.pin.body});
  }
  function heatSeat(session:S){
    return nativeActor(session)?Object.freeze({...scope,actorId:ownerId,visit:1}):null;
  }
  const heat=bindNightKilnNativeWorkshop<S>(selected.handle,room,{
    opened:()=>native(false)&&sourceRoom()&&(isPhase('ready',null)||isPhase('occupied',1))?scope:null,
    seatOf:heatSeat,
    currentSessionOf:a=>a===ownerId&&command&&nativeActor(command.session)?command.session:null,
    originalWriterCurrent:(session,seat)=>nativeActor(session)!==null&&seat.actorId===ownerId&&seat.visit===1&&seat.db===db,
    mayOperate:(session,seat,at)=>nativeActor(session)!==null&&seat.actorId===ownerId&&seat.visit===1&&command?.cap===at,
  },ownWhiteBrick?ownerPin:undefined);
  let bell:ReturnType<typeof bindR2NightKilnBellRules<S>>=null;
  type RetreatFoot=NonNullable<ReturnType<typeof heat.originalRetreatFoot>>;
  type ReturnReceipt=Readonly<{request:string;visit:number;from:'K4';to:'K2';ventFrame:number;
    originFrame:number;arrivalFrame:number;originalCells:number;acceptedMoves:number;
    scope:'confirmed-original-native-local-retreat';durable:false;fixedChapter:false;transportProved:false;publicEntry:false}>;
  let retreatRequest:string|null=null,
    retreat:Readonly<{last:RetreatFoot;originFrame:number;furthest:number;acceptedMoves:number}>|null=null,
    walked:Readonly<{body:RetreatFoot['body'];member:RetreatFoot['member'];receipt:ReturnReceipt}>|null=null;
  function sameRetreatFoot(a:RetreatFoot,b:RetreatFoot){
    return a.actor===b.actor&&a.visit===b.visit&&a.request===b.request&&a.heatFrame===b.heatFrame&&
      a.ventFrame===b.ventFrame&&a.body===b.body&&a.member===b.member&&a.frame===b.frame&&a.tick===b.tick&&
      a.x===b.x&&a.y===b.y&&a.z===b.z&&a.index===b.index&&a.cells===b.cells;
  }
  function beforeRetreat(s:S){
    if(retreatRequest===null||walked!==null)return null;
    try{
      const now=heat.originalRetreatFoot(s,retreatRequest);
      if(!now){retreat=null;return null;}
      if(retreat&&!sameRetreatFoot(retreat.last,now))retreat=null;
      // Returning to the very same original K4 foot may begin a fresh
      // observation of a walk, never a new heater/vent attempt or permission.
      if(retreat===null&&now.start)
        retreat=Object.freeze({last:now,originFrame:now.frame,furthest:0,acceptedMoves:0});
      return retreat&&sameRetreatFoot(retreat.last,now)?now:null;
    }catch{retreat=null;return null;}
  }
  function afterRetreat(s:S,before:RetreatFoot|null,kind:'move'|'frame',accepted:boolean){
    if(!before||!retreat||!sameRetreatFoot(retreat.last,before)||retreatRequest!==before.request||walked!==null)return;
    try{
      const trace=retreat,next=heat.originalRetreatFoot(s,before.request,before);
      const delta=kind==='move'?0:1;
      if(!next||next.frame!==before.frame+delta||next.tick!==before.tick+delta||
         next.body!==before.body||next.member!==before.member){retreat=null;return;}
      const moved=next.x!==before.x||next.y!==before.y||next.z!==before.z;
      // A rejected MOVE may have slid partly. A native frame may knock the
      // body back. Neither is proof of the player's own accepted walk.
      if((kind==='frame'||!accepted)&&moved||!moved&&next.index!==before.index){retreat=null;return;}
      const acceptedMoves=trace.acceptedMoves+(kind==='move'&&accepted&&moved?1:0),
        furthest=Math.max(trace.furthest,next.index);
      if(!Number.isSafeInteger(acceptedMoves)){retreat=null;return;}
      if(next.end&&furthest===next.cells-1&&acceptedMoves>=next.cells-1&&next.frame>trace.originFrame){
        const receipt:ReturnReceipt=Object.freeze({request:next.request,visit:next.visit,from:'K4',to:'K2',
          ventFrame:next.ventFrame,originFrame:trace.originFrame,arrivalFrame:next.frame,
          originalCells:next.cells,acceptedMoves,scope:'confirmed-original-native-local-retreat',
          durable:false,fixedChapter:false,transportProved:false,publicEntry:false});
        walked=Object.freeze({body:next.body,member:next.member,receipt});
        retreat=null;
      }else retreat=Object.freeze({last:next,originFrame:trace.originFrame,furthest,acceptedMoves});
    }catch{retreat=null;}
  }
  function guardedWork(s:S,side:'heat'|'vent',request:unknown){
    try{
      const result=side==='heat'?heat.heat(s,request):heat.vent(s,request);
      // Only an already proved original vent receipt supplies the request
      // for a K4 local return. Do not issue or replay a machine action.
      if(side==='vent'&&result.status==='own-local-kiln-vent-stroke'){
        if(retreatRequest===null)retreatRequest=result.request;
        if(retreatRequest===result.request)beforeRetreat(s);
      }
      return result;
    }finally{
      if(heat.ownWorkUnconfirmed()){
        localWorkHold=true; // A native liquid/mechanical write may have happened.
        retreatRequest=null;retreat=null;walked=null;
        bell?.close();    // Never settle a queued strike while the room is isolated.
      }
    }
  }
  function ownThermalEvidence(s:S,request:unknown){
    const history=heat.readOwnThermalEvidence(s,request);
    if(history.status!=='own-joint-thermal-evidence')return history;
    // No historical arrival is a current position, movement right or
    // persistent/replayable receipt. Verify the same actual original body.
    let returned:ReturnReceipt|null=null;
    try{
      const proof=walked,a=nativeActor(s);
      if(proof&&a&&history.vent&&proof.receipt.request===request&&
         proof.receipt.visit===a.visit&&proof.receipt.ventFrame===history.vent.frame&&
         a.member===proof.member&&a.body===proof.body&&a.frame>=proof.receipt.arrivalFrame)
        returned=proof.receipt;
    }catch{/* Keep the old proved thermal history; the new optional fact is unknown. */}
    // One explicit local history read can now show the remaining original
    // evidence without treating the thermal trial as a formal Night chapter.
    // Lack of a returned receipt is unknown, never proof of a failed walk,
    // current station, safe path, actor ability or permission to operate.
    const localWorkStage=Object.freeze({
      kind:history.vent===null?'heat-recorded' as const:returned===null?
        'heat-vent-recorded-return-unconfirmed' as const:'heat-vent-own-original-return-recorded' as const,
      scope:'original-own-local-thermal-history-only' as const,fixedChapter:false as const,
      durable:false as const,actionAuthorityProved:false as const,transportProved:false as const,
      publicEntry:false as const,
    });
    return Object.freeze({...history,ownReturnedToK2:returned,
      returnRead:returned===null?'unknown' as const:'own-original-local-walk-observed' as const,
      localWorkStage});
  }
  function ownsPermission(s:S,cap:NightKilnJointCap){
    return ownerPin?.owns(s,cap)===true;
  }
  function run<T>(s:S,cap:NightKilnJointCap,fn:()=>T,heldThermalInspection=false):T|ReturnType<typeof deny>{
    if(busy||held||withdrawn||!s||typeof s!=='object')return deny('private-joint-no-current-command');
    busy=true;
    try{
      if(!ownsPermission(s,cap)||!native(false)||!sourceRoom())return deny('private-joint-owner-scope-unavailable');
      if(localWorkHold&&!(cap==='read'&&heldThermalInspection))return deny('private-joint-unconfirmed-work-no-writes');
      command=Object.freeze({session:s,cap});
      return fn();
    }catch{
      if(writes!==null||nativePhase()!==false)held=true;
      return deny(held?'private-joint-held':'private-joint-native-unavailable');
    }finally{writes=null;command=null;busy=false;}
  }
  function marketDry(){
    const t=world.grid.fieldsAt(k2x,k2y);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.ROCK&&t.floor===2&&t.obj===0&&
      !world.grid.isSolidAt(k2x,k2y)&&world.fluid.amountAt(k2x,k2y)===0&&canEnter(null,t,0)&&
      !world.physics.isBlockedAt(foot.x,foot.y,RADIUS_PLAYER);
  }
  function originalLiftJoin(session:S){
    if(binding||!isPhase('ready',null)||!exactSaved(true)||!marketDry()||room.members.size||world.physics.bodies.size||
        observePlayerLedger(store,ownerId).kind!=='uninitialized')
      return deny('private-joint-no-pristine-first-visit');
    let body:ActualBody|undefined,written=false;
    writes='seat';
    const landing:TrustedVisitLanding={
      actorId:ownerId,x:foot.x,y:foot.y,profileRoom:null,
      holdUncertainGrant(){held=true;},
      check(stage){
        if(command?.session!==session||command.cap!=='admit'||!native(true)||!sourceRoom()||!isPhase('joining',1)||
            room.worldSaveHost!==world||!marketDry())return false;
        if(stage==='empty')return room.members.size===0&&world.physics.bodies.size===0&&
          !store.get('room_players',{room_id:roomId,user_id:ownerId});
        const b=world.physics.bodies.get(ownerId),m=room.members.get(ownerId);
        if(!b||b.id!==ownerId||!m?.connected||world.physics.bodies.size!==1||room.members.size!==1||
            b.x!==foot.x||b.y!==foot.y||b.z!==0||b.radius!==RADIUS_PLAYER||(body&&body!==b))return false;
        body=b;
        if(stage==='written')written=true;
        return true;
      },
    };
    const bytes=jointTransaction(()=>{
      if(!native(true)||!sourceRoom()||!isPhase('ready',null)||!marketDry()||
          inJointRoot(()=>db.run('UPDATE '+ownerSlot+" SET phase='joining',visit=1 WHERE "+selector+
            " AND phase='ready' AND visit IS NULL",marker)).changes!==1)throw Error('Native first joint visit not reserved');
      const reply=room.join({userId:ownerId},landing);
      const saved=loadReconnectSnapshot(store,roomId,ownerId);
      if(!reply.ok||reply.resumed||!reply.snapshot?.length||!saved||!sameBytes(saved,reply.snapshot)||
          !written||!body||!landing.check('placed')||
          observePlayerLedger(store,ownerId).kind!=='canonical-positive'||
          inJointRoot(()=>db.run('UPDATE '+ownerSlot+" SET phase='occupied' WHERE "+selector+
            " AND phase='joining' AND visit=1",marker)).changes!==1||!isPhase('occupied',1)||!native(true))
        throw Error('Original native joint first arrival not committed-ready');
      return Uint8Array.from(reply.snapshot);
    });
    const stored=loadReconnectSnapshot(store,roomId,ownerId);
    const pin=room.pinPrivateNativeVisitBody(store,world,ownerId);
    if(!native(false)||!sourceRoom()||!isPhase('occupied',1)||!pin||pin.body!==body||!stored||
        !sameBytes(bytes,stored)||!pin.current()||!marketDry())throw Error('Private joint native arrival unconfirmed');
    binding={session,pin};
    bell=bindR2NightKilnBellRules({mapVersion:scope.mapVersion,room,world,seat:session,scopedNativeOwner:{current:nativeActor}});
    if(!bell||!nativeActor(session))throw Error('Joint combat consumer was not pinned to the committed native seat');
    return Object.freeze({status:'private-joint-native-member' as const,visit:1,roomId,mapVersion:scope.mapVersion,position:foot});
  }
  busy=false;

  function nativeMovement(s:S,input:unknown){
    const seat=nativeActor(s);
    if(!seat||!input||typeof input!=='object'||Array.isArray(input))return deny('no-real-joint-owner-move');
    const {x,y,z,tick,jump}=input as Partial<Parameters<RoomRuntime['applyMove']>[1]>;
    if(typeof x!=='number'||typeof y!=='number'||typeof z!=='number'||![x,y,z].every(Number.isFinite)||
        typeof tick!=='number'||!Number.isSafeInteger(tick)||tick<0||
        x<.5||y<.5||x>world.sizeCells-.5||y>64-.5||z<0||z>3)return deny('outside-the-current-joint-scene');
    const check=nativeActor(s);
    if(!check||check.member!==seat.member||check.body!==seat.body||check.frame!==seat.frame)
      return deny('joint-move-owner-changed');
    const retreatBefore=beforeRetreat(s),intent={x,y,z,tick,speedMul:1,jump:jump===true};
    if(ownWhiteBrick&&!heat.moveForWhiteReturn)return deny('original-first-piece-native-move-unavailable');
    const verdict=ownWhiteBrick?heat.moveForWhiteReturn!(s,intent):room.applyMove(ownerId,intent);
    const now=nativeActor(s);
    if(!now||now.body!==seat.body||now.member!==seat.member||now.frame!==seat.frame){
      retreat=null;
      return deny('joint-move-unconfirmed');
    }
    afterRetreat(s,retreatBefore,'move',verdict.allowed===true&&verdict.worldRejected!==true);
    return Object.freeze({status:'private-joint-native-move' as const,verdict,
      pose:Object.freeze({x:now.body.x,y:now.body.y,z:now.body.z}),frame:now.frame});
  }
  function advanceExact(s:S){
    const before=nativeActor(s);
    if(!before||!bell||!room.hasAnyOnlineConnection()||room.members.size!==1||
        world.ordinaryAssetCommitUnknownFor(store,roomId))return deny('no-actual-ready-joint-room-frame');
    const retreatBefore=beforeRetreat(s);
    writes='advance';
    // Original scheduler path, not a simulated frame number. The private
    // bell consumes exactly the one resulting authoritative native frame.
    if(ownWhiteBrick){
      if(!heat.stepForWhiteReturn)throw Error('Original first-piece native frame unavailable');
      heat.stepForWhiteReturn(s);
    }else room.step(null);
    const next=nativeActor(s);
    if(!next||next.member!==before.member||next.body!==before.body||next.frame!==before.frame+1||
        world.ordinaryAssetCommitUnknownFor(store,roomId))throw Error('Joint native room frame not confirmed');
    if(bell.afterActualFrame(s,before.frame)!==true)
      throw Error('Native room advanced but the private bell frame was not confirmed; never replay it');
    const after=nativeActor(s);
    if(!after||after.member!==next.member||after.body!==next.body||after.frame!==next.frame)
      throw Error('Joint physical bell phase not confirmed');
    afterRetreat(s,retreatBefore,'frame',true);
    return Object.freeze({status:'private-joint-native-frame' as const,frame:after.frame});
  }
  type WhiteReceipt=OriginalNightWhiteBrickReceipt;
  let paidWhiteBrick:WhiteReceipt|null=null;
  const ownWhiteReceiptRaw=()=>ownWhiteBrick?db.get('SELECT receipt_json FROM '+ownerSlot+' WHERE '+selector,marker)?.receipt_json:null;
  const whiteReply=(r:WhiteReceipt,history:boolean)=>Object.freeze({status:'own-original-kiln-first-white-brick' as const,
    request:r.request,thermalRequest:r.thermalRequest,visit:r.visit,frame:r.frame,
    heatFrame:r.heatFrame,ventFrame:r.ventFrame,returnFrame:r.returnFrame,itemId:306 as const,produced:1 as const,
    consumedItemId:106 as const,consumed:2 as const,historical:history,
    receiptDurable:true as const,ownBagPublicationConfirmed:!history,currentStockProved:!history,coldResume:false as const,
    fixedChapter:false as const,transportProved:false as const,publicEntry:false as const});
  function readWhiteBrick(s:S,request:unknown){
    if(!ownWhiteBrick||!key(request)||!nativeActor(s))return deny('no-own-original-white-brick');
    const paid=paidWhiteBrick,raw=ownWhiteReceiptRaw();
    if((paid!==null&&raw!==JSON.stringify(paid))||(paid===null&&raw!==null)){
      held=true;return deny('private-joint-held');
    }
    if(!paid||paid.request!==request||!nativeActor(s))
      return deny('no-confirmed-own-original-white-brick');
    return whiteReply(paid,true);
  }
  function craftWhiteBrick(s:S,input:unknown){
    if(!ownWhiteBrick||!whiteSelection||!input||typeof input!=='object'||Array.isArray(input))return deny('need-own-first-white-brick-request');
    const fields=input as Record<string,unknown>;
    if(Reflect.ownKeys(fields).length!==2||!Object.hasOwn(fields,'request')||!Object.hasOwn(fields,'thermalRequest')||
       !key(fields.request)||!key(fields.thermalRequest)||fields.request.length>91||fields.thermalRequest.length>91)
      return deny('need-own-first-white-brick-request');
    const request=fields.request,thermalRequest=fields.thermalRequest,a=nativeActor(s);
    if(!a||command?.cap!=='white-brick')return deny('no-own-original-white-brick-seat');
    const prior=paidWhiteBrick,stored=ownWhiteReceiptRaw();
    if(prior){
      if(stored!==JSON.stringify(prior)){held=true;return deny('private-joint-held');}
      return request===prior.request&&thermalRequest===prior.thermalRequest?whiteReply(prior,true):
        deny('original-first-white-brick-already-paid');
    }
    if(stored!==null){held=true;return deny('private-joint-held');}
    const history=heat.readOwnThermalEvidence(s,thermalRequest);
    if(history.status!=='own-joint-thermal-evidence'||!history.vent||history.visit!==a.visit||
       history.currentRetreat?.station!=='K3'||history.currentLocalThermalPlant?.station!=='K3'||
       history.currentLocalThermalPlant.frame!==a.frame)
      return deny('need-own-original-heat-vent-and-walk-back-to-k3');
    const proof=heat.pinOriginalWhiteBrickK3?.(s,thermalRequest),bindingPin=binding?.pin,
      physical=readOriginalNativeNightWhiteBrickSite(proof,ownerPin,s,room,store,ownerId,false);
    if(room.stageVisitOriginalNightWhiteBrick!==RoomRuntime.prototype.stageVisitOriginalNightWhiteBrick||
       !physical||!bindingPin||physical.body!==a.body||physical.member!==a.member||physical.frame!==a.frame||
       physical.heatFrame!==history.heat.frame||physical.ventFrame!==history.vent.frame||physical.returnFrame>history.frame||
       physical.roomTick!==history.currentLocalThermalPlant.roomTick||!physical.current(false))
      return deny('original-current-k3-white-brick-foot-unconfirmed');
    writes='brick';
    const site=Object.freeze({...physical,current:(active:boolean)=>writes==='brick'&&command?.session===s&&command.cap==='white-brick'&&
      binding?.session===s&&binding.pin===bindingPin&&bindingPin.current()&&native(active)&&sourceRoom()&&
      isPhase('occupied',1)&&nativeSaveUnknown()===false&&physical.current(active)&&native(active)});
    const bagBefore=room.exportPlayerLedgers().get(ownerId),coldBefore=db.get('SELECT inventory_json FROM main.users WHERE id=?',[ownerId])?.inventory_json;
    if(!bagBefore||typeof coldBefore!=='string'||(bagBefore.counts.get(106)??0)<2||!site.current(false))
      return deny('need-own-two-original-stones');
    const attempt:{value:ReturnType<NonNullable<typeof whiteSelection>['begin']>}={value:null};
    try{
      const staged=jointTransaction(()=>{
        if(!site.current(true)||ownWhiteReceiptRaw()!==null)throw Error('Changed original first-white-brick root');
        attempt.value=whiteSelection.begin(s,request,proof);
        if(!attempt.value)return null;
        const draft=room.stageVisitOriginalNightWhiteBrick(store,ownerId,attempt.value.root);
        if(!draft.ok)return draft;
        const receipt=JSON.stringify(draft.receipt);
        if(!site.current(true)||ownWhiteReceiptRaw()!==null||inJointRoot(()=>db.run('UPDATE '+ownerSlot+
           ' SET receipt_json=? WHERE '+selector+" AND phase='occupied' AND visit=1 AND receipt_json IS NULL",
           [receipt,...marker])).changes!==1||ownWhiteReceiptRaw()!==receipt||!site.current(true))
          throw Error('Original first-white-brick and bag root unconfirmed');
        return draft;
      });
      if(!staged||!staged.ok){
        const warm=room.exportPlayerLedgers().get(ownerId);
        if(!site.current(false)||ownWhiteReceiptRaw()!==null||
           db.get('SELECT inventory_json FROM main.users WHERE id=?',[ownerId])?.inventory_json!==coldBefore||
           !warm||warm.total!==bagBefore.total||warm.counts.size!==bagBefore.counts.size||
           [...bagBefore.counts].some(([id,n])=>warm.counts.get(id)!==n))
          throw Error('Original first-white-brick refusal uncertain');
        return deny(staged?.reason??'original-first-white-brick-root-unavailable');
      }
      if(!site.current(false)||ownWhiteReceiptRaw()!==JSON.stringify(staged.receipt)||
         !staged.publish()||!site.current(false)||ownWhiteReceiptRaw()!==JSON.stringify(staged.receipt)||
         !nativeActor(s))throw Error('Original first-white-brick committed publication unconfirmed');
      paidWhiteBrick=staged.receipt;
      return whiteReply(paidWhiteBrick,false);
    }finally{attempt.value?.retire();}
  }
  function nativeWildAttack(s:S,target:unknown){
    const a=nativeActor(s);
    if(!a||typeof target!=='string'||target.length>96)return deny('missing-real-private-joint-target');
    const actual=world.listWildlife().find(w=>w.id===target&&NIGHT_KILN_WILD_SPECIES.some(kind=>kind===w.mobId));
    if(!actual||!nativeActor(s))return deny('missing-real-private-joint-target');
    // The existing AC verdict alone is not the World outcome. Pin only
    // this original synchronous Room invocation; never infer a hit/death
    // from a target disappearing (including an ordinary native AI change).
    const basis=(()=>{
      try {
        const state=room.state,tick=state.meta.tick,prior=room.lastAttackReport;
        const before=nativeActor(s);
        return room.applyAttack===RoomRuntime.prototype.applyAttack&&before!==null&&before.body===a.body&&
          before.member===a.member&&before.frame===a.frame&&Number.isSafeInteger(tick)&&tick>=0
          ?{state,tick,prior}:null;
      }catch{return null;}
    })();
    writes='wildlife';
    const verdict=room.applyAttack(ownerId,0,actual.id,false);
    const q=nativeActor(s);
    if(!q||q.body!==a.body||q.member!==a.member||q.frame!==a.frame||
        world.ordinaryAssetCommitUnknownFor(store,roomId))throw Error('Joint native wildlife action unknown');
    const ownOriginalAttackOutcome=(()=>{
      try {
        if(!basis||room.applyAttack!==RoomRuntime.prototype.applyAttack||
            room.state!==basis.state||room.state.meta.tick!==basis.tick)return null;
        const report=room.lastAttackReport,settled=room.lastAttackSettled,rejection=room.lastAttackRejection;
        if(typeof settled!=='boolean')return null;
        let read:Readonly<NonNullable<RoomRuntime['lastAttackReport']>>|null=null;
        if(report===null){
          // These two original native branches explicitly deny without a
          // report. Other absent/ambiguous results stay unknown.
          if(verdict.allowed!==false||settled!==false||
              !(rejection==='RATE'&&verdict.worldRejected!==true||
                rejection==='WORLD_REJECTED'&&verdict.worldRejected===true))return null;
        }else{
          if(verdict.allowed!==true||report===basis.prior||report.tick!==basis.tick||
              report.playerId!==ownerId||report.mobId!==actual.id||report.useSkill!==false||
              !(report.outcome==='OK'||report.outcome==='OUT_OF_AOI')||
              ![report.hpLoss,report.finalDamage].every(n=>Number.isFinite(n)&&n>=0)||
              typeof report.hit!=='boolean'||typeof report.outOfReach!=='boolean'||
              typeof report.dodged!=='boolean'||!(report.rejected===null||typeof report.rejected==='string')||
              settled!==(report.rejected===null&&report.hit&&!report.outOfReach)||
              rejection!==(settled?null:report.rejected??(!report.hit?'NO_TARGET_MOB':'OUT_OF_REACH')))return null;
          read=Object.freeze({tick:report.tick,playerId:report.playerId,mobId:report.mobId,outcome:report.outcome,
            hpLoss:report.hpLoss,finalDamage:report.finalDamage,hit:report.hit,outOfReach:report.outOfReach,
            dodged:report.dodged,useSkill:report.useSkill,rejected:report.rejected});
        }
        const current=nativeActor(s);
        if(!current||current.body!==a.body||current.member!==a.member||current.frame!==a.frame||
            room.applyAttack!==RoomRuntime.prototype.applyAttack||
            room.state!==basis.state||room.state.meta.tick!==basis.tick||
            world.ordinaryAssetCommitUnknownFor(store,roomId)||room.lastAttackReport!==report||room.lastAttackSettled!==settled||
            room.lastAttackRejection!==rejection)return null;
        return Object.freeze({scope:'original-native-room-attack-result' as const,frame:a.frame,
          tick:basis.tick,settled,rejection,report:read,independentHpProof:false as const,defeatProof:false as const});
      }catch{return null;}
    })();
    return Object.freeze({status:'private-joint-native-wildlife-verdict' as const,verdict,ownOriginalAttackOutcome});
  }
  // Original retained connection only. The terminal observation is not a
  // file opener, restart recovery, a replacement world, or a live visit.
  type ArchiveAtom=string|number|null|Uint8Array;
  type ArchiveRow=Readonly<Record<string,ArchiveAtom>>;
  type ArchivePin=Readonly<{
    records:readonly ArchiveRow[];frame:number;terrainFrame:number;chunks:number;
  }>;
  let archive:ArchivePin|null=null;
  function copyArchiveRow(raw:Readonly<Record<string,unknown>>|undefined):ArchiveRow|null{
    if(!raw)return null;
    const row:Record<string,ArchiveAtom>={};
    for(const [name,value] of Object.entries(raw)){
      if(value instanceof Uint8Array)row[name]=Uint8Array.from(value);
      else if(value===null||typeof value==='string'||typeof value==='number'&&Number.isFinite(value))row[name]=value;
      else return null;
    }
    return Object.freeze(row);
  }
  function equalArchiveRow(a:ArchiveRow,b:ArchiveRow){
    const fields=Object.keys(a);
    return fields.length===Object.keys(b).length&&fields.every(name=>{
      const x=a[name],y=b[name];
      return x instanceof Uint8Array?y instanceof Uint8Array&&sameBytes(x,y):Object.hasOwn(b,name)&&x===y;
    });
  }
  const archiveCurrent=(s:S)=>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    return withdrawn&&!localWorkHold&&binding===null&&nativePhase()===false&&
      ownsPermission(s,'read')&&allocationPin()&&SqliteDb.prototype.connection.call(originalStore)===db&&
      schema.known(true,false)&&sourceRoom()&&isPhase('closed',1)&&nativeSaveUnknown()===false&&
      room.status===RoomStatus.CLOSED&&room.worldSaveHost===world&&room.members.size===0&&
      !world.physics.bodies.has(ownerId)&&room.playerState(ownerId)===undefined&&nativePhase()===false;
  };
  function readOriginalArchive(s:S):ArchivePin|null{
    try{
      if(!archiveCurrent(s)||!storedTerrainMatches())return null;
      const finalFrame=world.frame,finalTick=room.state.meta.tick,last=loadWorldState(store,roomId);
      const terrainFrame=last?.frame;
      if(!last?.fluid_blob||terrainFrame===undefined||!Number.isSafeInteger(terrainFrame)||
          terrainFrame<0||terrainFrame>finalFrame||!Number.isSafeInteger(finalFrame)||
          !Number.isSafeInteger(finalTick)||finalTick<0)return null;
      const chunks=world.grid.chunks.size;
      // World/roof bytes were checked against the stopped original world
      // above. Revalidate the same committed own reconnect, profile, bag and
      // equipment together with both original persisted room auxiliaries.
      const savedRoom=db.get('SELECT id,owner_id,status,world_seed,world_tick,last_active_at,saved_at FROM main.rooms WHERE id=?',[roomId]);
      const savedPlayer=db.get('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',[roomId,ownerId]);
      const savedOwn=db.get('SELECT id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,held_item_id,carrying_entity_id,inventory_json,talent_json,updated_at FROM main.users WHERE id=?',[ownerId]);
      const ownEquipment=db.get('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state WHERE user_id=?',[ownerId]);
      const roomState=db.get('SELECT room_id,systems_json,depot_json,drops_json,wiring_json,mobs_json,saved_at FROM main.room_runtime_state WHERE room_id=?',[roomId]);
      const systems=db.get('SELECT room_id,day_index,settled_json,key_count,saved_at FROM main.room_systems_state WHERE room_id=?',[roomId]);
      if(savedRoom?.id!==roomId||savedRoom.owner_id!==ownerId||savedRoom.status!==RoomStatus.CLOSED||
          savedRoom.world_seed!==NIGHT_KILN_PRIVATE_JOINT_SEED||savedRoom.world_tick!==finalTick||
          savedPlayer?.room_id!==roomId||savedPlayer.user_id!==ownerId||savedPlayer.role!=='OWNER'||
          !(savedPlayer.snapshot_blob instanceof Uint8Array)||!savedPlayer.snapshot_blob.length||
          savedOwn?.id!==ownerId||ownEquipment?.user_id!==ownerId||
          roomState?.room_id!==roomId||systems?.room_id!==roomId)return null;
      const ledger=observePlayerLedger(store,ownerId);
      if(ledger.kind!=='canonical-empty'&&ledger.kind!=='canonical-positive')return null;
      const records=[savedRoom,savedPlayer,savedOwn,ownEquipment,roomState,systems,{
        room_id:last.room_id,seed:last.seed,biome:last.biome,size_cells:last.size_cells,
        frame:terrainFrame,updated_at:last.updated_at,fluid_blob:last.fluid_blob,
      }].map(copyArchiveRow);
      if(records.some(row=>row===null)||!archiveCurrent(s)||world.frame!==finalFrame||room.state.meta.tick!==finalTick)return null;
      return Object.freeze({records:Object.freeze(records.filter((row):row is ArchiveRow=>row!==null)),
        frame:finalFrame,terrainFrame,chunks});
    }catch{return null;}
  }
  function readClosedArchive(s:S){
    const expected=archive;
    if(busy||!expected)return deny('private-joint-archive-unconfirmed');
    const actual=readOriginalArchive(s);
    if(!actual||actual.frame!==expected.frame||actual.terrainFrame!==expected.terrainFrame||actual.chunks!==expected.chunks||
        actual.records.length!==expected.records.length||actual.records.some((row,i)=>{
          const prior=expected.records[i];
          return !prior||!equalArchiveRow(row,prior);
        }))
      return deny('private-joint-archive-unconfirmed');
    return Object.freeze({status:'own-private-joint-closed-archive-observed' as const,
      frame:actual.frame,terrainFrame:actual.terrainFrame,chunks:actual.chunks,
      publicEntry:false as const,resume:false as const});
  }

  function finishExact(s:S){
    const a=nativeActor(s);
    if(!a||!binding||!bell||!sourceRoom())return deny('no-valid-joint-owner-to-finish');
    writes='park';
    if(!room.saveWorldNow('leave')||!exactSaved()||!nativeActor(s))throw Error('Joint owner final map/profile save unknown');
    const release=jointTransaction(()=>{
      if(!native(true)||!sourceRoom()||!binding?.pin.current()||!isPhase('occupied',1))
        throw Error('Changed original joint owner before final checkpoint');
      const confirmRemoval=room.checkpointVisit(store,ownerId);
      if(!binding?.pin.current()||inJointRoot(()=>db.run('UPDATE '+ownerSlot+" SET phase='parked' WHERE "+selector+
          " AND phase='occupied' AND visit=1",marker)).changes!==1||!isPhase('parked',1)||!native(true))
        throw Error('Joint owner final native checkpoint not proved');
      return confirmRemoval;
    });
    if(!native(false)||!sourceRoom()||!isPhase('parked',1)||!binding.pin.current()||
        !release()||room.members.size||world.physics.bodies.has(ownerId)||room.playerState(ownerId))
      throw Error('Joint original owner removal not confirmed');
    binding=null;
    bell.close();bell=null;heat.withdraw();
    writes='finish';
    const finalTick=room.state.meta.tick,finalFrame=world.frame;
    if(!native(false)||!Number.isSafeInteger(finalTick)||finalTick<0||!Number.isSafeInteger(finalFrame)||finalFrame<0)
      throw Error('Unknown native Night Kiln final clock');
    if(!room.saveWorldNow('dispose')||!exactSaved()||!room.closeSavedEmptyVisit(store)||
        !sourceRoom()||!native(false))throw Error('Private joint final closed checkpoint unknown');
    // The original room updates world_tick only at a twenty-frame cadence.
    // Its final dispose/close leaves that column alone. Keep this actual
    // Room tick in the same native parked-to-closed owner transition.
    // Terrain frame remains its own genuine saved water/chunk timestamp.
    const finalNative=()=>room.status===RoomStatus.CLOSED&&room.state.meta.tick===finalTick&&world.frame===finalFrame&&
      room.lastSaveReport?.tick===finalTick&&room.members.size===0&&world.playerCount===0&&
      !world.physics.bodies.has(ownerId)&&room.playerState(ownerId)===undefined;
    const at=clock.nowMs(),prior=getRoom(originalStore,roomId);
    if(!finalNative()||!prior||!Number.isSafeInteger(at)||at<0||!Number.isSafeInteger(prior.world_tick)||
        prior.world_tick<0||prior.world_tick>finalTick||!Number.isSafeInteger(prior.last_active_at)||at<prior.last_active_at)
      throw Error('Unknown native Night Kiln terminal row clock');
    function savedTerminalClock(){
      const row=getRoom(originalStore,roomId);
      return sourceRoom()&&finalNative()&&row?.world_tick===finalTick&&row.last_active_at===at;
    }
    jointTransaction(()=>{
      if(!native(true)||!sourceRoom()||!isPhase('parked',1)||!finalNative()||
          inJointRoot(()=>touchRoom(store,roomId,finalTick,at))!==1||!savedTerminalClock()||
          inJointRoot(()=>db.run('UPDATE '+ownerSlot+" SET phase='closed' WHERE "+selector+
          " AND phase='parked' AND visit=1",marker)).changes!==1||!isPhase('closed',1)||
          !native(true)||!savedTerminalClock())throw Error('Joint close not confirmed');
    });
    if(!native(false)||!isPhase('closed',1)||!savedTerminalClock()||nativePhase()!==false)
      throw Error('Joint close outcome unknown');
    withdrawn=true;
    // Optional readback. Failure cannot negate or repeat the original
    // confirmed save/close. No archive pin is issued for an uncertain close.
    archive=readOriginalArchive(s);
    return Object.freeze({status:'private-joint-closed' as const});
  }

  return Object.freeze({
    publicEntry:false as const,
    attachOwner:(session:S)=>run(session,'admit',()=>originalLiftJoin(session)),
    ownNativeFrame:(session:S)=>run(session,'read',()=>{
      const a=nativeActor(session);
      if(!a)return deny('no-original-private-joint-seat');
      const snapshot=binding?.pin.readProjected(),after=nativeActor(session);
      return snapshot?.length&&after?.member===a.member&&after.body===a.body&&after.frame===a.frame?
        Object.freeze({status:'own-private-joint-frame' as const,frame:a.frame,snapshot:Uint8Array.from(snapshot)}):
        deny('private-joint-frame-unconfirmed');
    }),
    advanceFromTrustedScheduler:(session:S)=>run(session,'scheduler',()=>advanceExact(session)),
    moveOwn:(session:S,intent:unknown)=>run(session,'move',()=>nativeMovement(session,intent)),
    heatOwn:(session:S,request:unknown)=>run(session,'heat',()=>guardedWork(session,'heat',request)),
    ventOwn:(session:S,request:unknown)=>run(session,'vent',()=>guardedWork(session,'vent',request)),
    readOwnWork:(session:S,request:unknown)=>run(session,'read',()=>heat.readOwn(session,request),true),
    readOwnRetreat:(session:S)=>run(session,'read',()=>heat.retreat(session),true),
    readOwnThermalEvidence:(session:S,knownRequest:unknown)=>
      run(session,'read',()=>ownThermalEvidence(session,knownRequest)),
    ...(ownWhiteBrick?{
      craftFirstWhiteBrickOwn:(session:S,input:unknown)=>run(session,'white-brick',()=>craftWhiteBrick(session,input)),
      readFirstWhiteBrickOwn:(session:S,request:unknown)=>run(session,'read',()=>readWhiteBrick(session,request)),
    }:{}),

    challengeBellOwn:(session:S)=>run(session,'bell',()=>bell?.challenge(session)??deny('no-native-joint-bell')),
    attackBellOwn:(session:S,target:unknown)=>run(session,'bell',()=>typeof target==='string'?
      bell?.attackBell(session,target)??deny('no-native-joint-bell'):deny('missing-real-private-joint-target')),
    readBellOwn:(session:S)=>run(session,'read',()=>bell?.read(session)??deny('no-native-joint-bell')),
    // Private rendering callback ONLY. Never route a network echo, general
    // read or first snapshot to this method as a delivered warning.
    noteWarningFromTrustedPresenter:(session:S,warning:LocalCastWarning)=>
      run(session,'presentation',()=>bell?.deliveredWarning(session,warning)??false),
    attackNativeWildlifeOwn:(session:S,target:unknown)=>run(session,'wildlife',()=>nativeWildAttack(session,target)),
    finishOwner:(session:S)=>run(session,'finish',()=>finishExact(session)),
    readOwnClosedArchive:(session:S)=>readClosedArchive(session),
    status(){
      if(busy)return Object.freeze({status:'private-joint-busy' as const,publicEntry:false as const});
      if(held)return Object.freeze({status:'private-joint-native-held' as const,publicEntry:false as const});
      if(withdrawn)return Object.freeze({status:'private-joint-withdrawn' as const,publicEntry:false as const});
      if(!approved())return Object.freeze({status:'private-joint-owner-revoked' as const,publicEntry:false as const});
      try{
        if(native(false)&&sourceRoom()&&nativeSaveUnknown()===false&&
            (binding?isPhase('occupied',1)&&binding.pin.current():isPhase('ready',null)&&exactSaved(true)))
          return Object.freeze({status:localWorkHold?'private-joint-work-unconfirmed-local-inspection-only' as const:
            binding?'private-joint-native-owner-attached' as const:'private-joint-closed-row-ready' as const,
            publicEntry:false as const});
      }catch{/* An unavailable native connection is not an active role. */}
      return Object.freeze({status:'private-joint-native-unavailable' as const,publicEntry:false as const});
    },
    withdraw(){
      if(busy)return false;
      withdrawn=true;archive=null;
      // Never guess at a final profile save, stop the closed private object.
      bell?.close();heat.withdraw();
      return true;
    },
  });
}

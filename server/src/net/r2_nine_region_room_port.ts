/** Room adapter for one actual selected nine-region native file. No ordinary
 * mount or transport can obtain these lexical ports. */
import {RoomRuntime} from './room.ts';
import {AccessMode,RoomStatus,loadReconnectSnapshot} from '../db/repo.ts';
import {SqliteDb,type SqlConnection} from '../db/driver.sqlite.ts';
import {isNineRegionNativeRaw,readNineNativeTransactionActive,isCurrentNineFileOperation,isCurrentNineRootView} from '../db/r2_nine_region_file.ts';
import {NINE_LOCATIONS,parseNineCheckpoint,nineDigest,type NineScope,type NineLocation,type NineCheckpoint,type NineFoot,type NineBodyPin,type NineRootView,type NineCrossStage,type NineMoveStage} from '../db/r2_nine_region_contract.ts';
import {NINE_REGION_SITES,nineFoot} from '../world/r2_nine_region_layout.ts';
import type {NineRoomPort} from '../sim/r2_nine_region_native_world.ts';
import type {WorldSim} from '../sim/world_sim.ts';

const map=<T>(f:(r:NineLocation)=>T):Readonly<Record<NineLocation,T>>=>
  Object.freeze(Object.fromEntries(NINE_LOCATIONS.map(r=>[r,f(r)]))) as Readonly<Record<NineLocation,T>>;

export function createNineRoomPort(scope:NineScope,db:SqliteDb,raw:SqlConnection,
    worlds:Readonly<Record<NineLocation,WorldSim>>,epochs:Readonly<Record<NineLocation,string>>):NineRoomPort|null{
  if(Object.getPrototypeOf(db)!==SqliteDb.prototype||SqliteDb.prototype.connection.call(db)!==raw||
     !isNineRegionNativeRaw(raw)||readNineNativeTransactionActive(raw)!==true)return null;
  const op=isCurrentNineFileOperation(raw,scope,'install','active')?'install':
    isCurrentNineFileOperation(raw,scope,'resume','active')?'resume':null;
  if(!op||new Set(Object.values(scope.roomIds)).size!==NINE_LOCATIONS.length||
     !NINE_LOCATIONS.every(r=>worlds[r].roomId===scope.roomIds[r]&&nineDigest(epochs[r])))return null;
  const clock=Object.freeze({nowMs:()=>Date.now()});
  let held=false;
  const phase=()=>readNineNativeTransactionActive(raw);
  const active=(which:'install'|'resume'|'move'|'cross'|'capture'|'chapter'|'pin',p:boolean)=>
    !held&&phase()===p&&isCurrentNineFileOperation(raw,scope,which,p?'active':'idle');
  const picked=map(r=>{
    const id=scope.roomIds[r],w=worlds[r];
    const row=raw.get('SELECT id,owner_id,world_seed,max_players,status FROM main.rooms WHERE id=?',[id]);
    if(op==='resume'&&(!row||row.owner_id!==scope.ownerId||row.world_seed!==w.worldSeed||
       row.max_players!==1||row.status!==RoomStatus.CLOSED))throw Error('Nine region terminal original room identity missing');
    if(op==='install'&&row!==undefined)throw Error('Nine region new installation room already materialized');
    const room=new RoomRuntime({roomId:id,ownerId:scope.ownerId,clock,host:w,maxPlayers:1,
      accessMode:AccessMode.PUBLIC,worldSeed:w.worldSeed,spawnOrigin:nineFoot(NINE_REGION_SITES[r].entry)},db);
    const live=raw.get('SELECT id,owner_id,world_seed,max_players,status FROM main.rooms WHERE id=?',[id]);
    if(!live||live.owner_id!==scope.ownerId||live.world_seed!==w.worldSeed||live.max_players!==1)
      throw Error('Nine region installed room not exact');
    if(live.status!==RoomStatus.CLOSED){
      if(op!=='install'||raw.run('UPDATE main.rooms SET status=? WHERE id=? AND owner_id=? AND status=?',
        [RoomStatus.CLOSED,id,scope.ownerId,live.status]).changes!==1)throw Error('Nine region cannot close its selected storage row');
    }
    if(raw.get('SELECT status FROM main.rooms WHERE id=?',[id])?.status!==RoomStatus.CLOSED)
      throw Error('Nine native closed physical row not confirmed');
    const seat=RoomRuntime.prototype.bindNineRegionSelected.call(room,scope,r,w,epochs[r]);
    if(!seat)throw Error('Nine region native Room binding unavailable');
    return Object.freeze({room,world:w,terrainEpochRef:epochs[r],seat});
  });
  const rooms=map(r=>Object.freeze({room:picked[r].room,world:picked[r].world,terrainEpochRef:epochs[r]}));
  const seats=map(r=>picked[r].seat);
  const hold=()=>{held=true;for(const r of NINE_LOCATIONS)seats[r].hold();};
  function pin(at:NineCheckpoint):NineBodyPin|null{
    if(held)return null;
    // World and Root also present a branded full view. Accept only its
    // explicit native checkpoint projection, never extra ad hoc JSON.
    const parsed=parseNineCheckpoint(at)??(isCurrentNineRootView(at)?parseNineCheckpoint({
      region:at.region,visit:at.visit,writerGeneration:at.writerGeneration,inboundSeam:at.inboundSeam,
      inboundRef:at.inboundRef,checkpoint:at.checkpoint,bodyRef:at.bodyRef}):null);
    return parsed?seats[parsed.region].pin(parsed):null;
  }
  const absentExcept=(regions:readonly NineLocation[])=>NINE_LOCATIONS.every(r=>regions.includes(r)||seats[r].empty());
  function current(view:NineRootView){
    return !held&&isCurrentNineRootView(view)&&view.current()&&view.raw===raw&&view.db===db&&
      view.ownerId===scope.ownerId&&view.worldSaveId===scope.worldSaveId&&view.saveEpoch===scope.saveEpoch&&
      view.installation===scope.installation&&view.bindingDigest===scope.bindingDigest&&view.room===rooms[view.region].room&&
      view.world===rooms[view.region].world&&view.terrainEpochRef===epochs[view.region]&&pin(view)?.body===view.body;
  }
  return Object.freeze({
    rooms,
    install(at:NineCheckpoint,foot:NineFoot){
      if(!active('install',true)||at.region!=='dawn'||at.visit!==0||!absentExcept([]))return false;
      if(!seats.dawn.join(at,foot,null,null)||!pin(at)||!absentExcept(['dawn'])){hold();return false;}
      return true;
    },
    resume(at:NineCheckpoint,beforeJoin:()=>boolean){
      if(!active('resume',true)||!parseNineCheckpoint(at)||!absentExcept([])||
         !NINE_LOCATIONS.every(r=>seats[r].sync()))return false;
      if(!beforeJoin()||!active('resume',true)||!absentExcept([]))return false;
      const roomId=scope.roomIds[at.region],owner=scope.ownerId;
      const profile=raw.get('SELECT pos_x,pos_y,pos_z FROM main.users WHERE id=?',[owner]),
        bytes=loadReconnectSnapshot(db,roomId,owner);
      if(!profile||typeof profile.pos_x!=='number'||typeof profile.pos_y!=='number'||profile.pos_z!==0||
         !Number.isFinite(profile.pos_x)||!Number.isFinite(profile.pos_y)||!bytes)return false;
      const foot=Object.freeze({x:profile.pos_x,y:profile.pos_y,z:0});
      if(!seats[at.region].join(at,foot,roomId,bytes)||!pin(at)||!absentExcept([at.region])){hold();return false;}
      return true;
    },
    capture(at:NineCheckpoint){
      if(held||phase()!==true||!pin(at))return false;
      return seats[at.region].capture(at);
    },
    pin,
    validateHot(at:NineCheckpoint){return !held&&phase()===false&&!!pin(at)&&absentExcept([at.region])&&seats[at.region].validateHot(at);},
    stageMove(view:NineRootView,foot:NineFoot):NineMoveStage|null{
      if(!active('move',true)||!current(view)||!view.mutationCurrent()||!absentExcept([view.region]))return null;
      const before=pin(view);if(!before?.current())return null;
      const moved=seats[view.region].move(view,foot);
      if(!moved)return null; // native seat port throws after any uncertain mutation
      if(moved.body!==before.body||moved.bodyRef!==before.bodyRef||moved.frame!==before.frame+1){
        hold();throw Error('Nine native frame identity changed');
      }
      let pending=true;
      return Object.freeze({moved,
        commit(){
          if(!pending||!active('move',false)||!moved.current()||!absentExcept([view.region])){hold();return false;}
          pending=false;return true;
        },
        rollback(){
          // Real native step cannot be reversed through a coordinate write;
          // only previously committed/cold state is valid after abort.
          pending=false;hold();return false;
        },
      });
    },
    stageTransfer(view:NineRootView,at:NineCheckpoint,foot:NineFoot):NineCrossStage|null{
      if(!active('cross',true)||!current(view)||!view.mutationCurrent()||!parseNineCheckpoint(at)||
         at.region===view.region||at.visit!==view.visit+1||at.writerGeneration!==view.writerGeneration+1||
         at.bodyRef===view.bodyRef||!absentExcept([view.region]))return null;
      const from=pin(view),sourceHp=view.world.vitalsOf(scope.ownerId),sourceDir=view.room.playerState(scope.ownerId)?.dir;
      if(!from?.current()||!sourceHp||sourceDir===undefined)return null;
      // Stash native source only under the File's selected current real
      // transaction. The old body is not detached until definite commit.
      if(!seats[view.region].capture(view)){hold();throw Error('Nine source native profile checkpoint unavailable');}
      const oldRoom=scope.roomIds[view.region],target=at.region;
      try{if(!seats[target].join(at,foot,oldRoom,null))throw Error('Nine target selected native join uncertain');}
      catch(e){hold();throw e;}
      const landed=pin(at),targetHp=worlds[target].vitalsOf(scope.ownerId),targetDir=rooms[target].room.playerState(scope.ownerId)?.dir;
      if(!landed?.current()||!from.current()||!targetHp||sourceHp.hp!==targetHp.hp||sourceHp.maxHp!==targetHp.maxHp||
         sourceDir!==targetDir||landed.foot.x!==foot.x||landed.foot.y!==foot.y||landed.body===from.body||
         !absentExcept([view.region,target])){
        hold();throw Error('Nine actual target native seat/profile unavailable');
      }
      let pending=true;
      return Object.freeze({landed,
        commit(){
          if(!pending||!active('cross',false)||!from.current()||!landed.current()||
             !seats[view.region].remove(view)||!landed.current()||!absentExcept([target])){
            hold();return false;
          }
          pending=false;return true;
        },
        rollback(){
          if(!pending||!active('cross',false)||!from.current()||!landed.current()||
             !seats[target].remove(at)||!from.current()||!absentExcept([view.region])){
            hold();return false;
          }
          pending=false;return true;
        },
      });
    },
    publishBag(view:NineRootView,before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>){
      return current(view)&&seats[view.region].publish(view,before,next);
    },
    hold,
  });
}

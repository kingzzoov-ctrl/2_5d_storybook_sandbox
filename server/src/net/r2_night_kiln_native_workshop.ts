/**
 * Optional private, in-process Night Kiln machine subassembly. Not an author
 * readback, a test, or a listener. Importing it does not construct or start
 * a room. Only a reviewed trusted private installer may supply the native
 * room/store and its actual owner/visit writer. The ordinary Room imports
 * only the narrow verifier via its server-side scope; no default mount.
 */
import { makeComponent } from '../wiring/components.ts';
import { getRoom,loadWorldState,RoomStatus } from '../db/repo.ts';
import { SqliteDb,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { FluidKind } from '../world/fluid.ts';
import { NIGHT_KILN_CHAPTER,KILN_NODES,KILN_ROADS,type KilnCell } from '../world/chapters/night_kiln_scene.ts';
import { buildNightKilnPrivateHeatScene,expandNativeKilnPoints,KILN_NATIVE_HEAT_LAYOUT,
  KILN_NATIVE_HOT_CHARGE,NIGHT_KILN_PRIVATE_HEAT_MAP } from '../world/chapters/kiln_archive_case_scene.ts';
import { R2_REGION_CONTENT_REVISION,R2_REGION_NAMESPACE,type R2ProductionSave } from '../world/r2_production_regions.ts';
import { BaseFluid,Elevation,WireColor,packTile } from '../../../shared/types/tile.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { buildNightKilnPrivateJointScene,NIGHT_KILN_PRIVATE_JOINT_MAP,NIGHT_KILN_PRIVATE_JOINT_MODE,
  NIGHT_KILN_PRIVATE_JOINT_SEED } from '../world/chapters/r2_night_kiln_joint_layout.ts';
import { readOriginalNightWhiteBrickOwnerPin } from './r2_night_kiln_joint_owner.ts';

export const NIGHT_KILN_PRIVATE_HEAT_MODE='in-process-night-kiln-native-workshop@1';
const k=KILN_NATIVE_HEAT_LAYOUT;
const ROOM_SEED=1779;
const BIOME='CAVERN';
const MAX_STROKE_GAS=24, EXHAUST_CAPACITY=84;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(v);
const miss=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const held=Object.freeze({status:'local-kiln-work-unconfirmed' as const});
// Abstract gameplay quantities, not temperatures, real gases or instructions.
type Gas=Readonly<{inletAir:number;outletAir:number;inletHeat:number;outletHeat:number}>;
const gasAtRest:Gas=Object.freeze({inletAir:120,outletAir:24,inletHeat:0,outletHeat:0});

declare const brand:unique symbol;
type PreparedKiln=Readonly<{[brand]:true}>;
type Scene=ReturnType<typeof buildNightKilnPrivateHeatScene>|ReturnType<typeof buildNightKilnPrivateJointScene>;
type Device=ReturnType<typeof makeComponent>;
type Selected=Readonly<{mode:typeof NIGHT_KILN_PRIVATE_HEAT_MODE;mapVersion:typeof NIGHT_KILN_PRIVATE_HEAT_MAP}>|
  Readonly<{mode:typeof NIGHT_KILN_PRIVATE_JOINT_MODE;mapVersion:typeof NIGHT_KILN_PRIVATE_JOINT_MAP}>;
export type NativeNightKilnStamp=Readonly<R2ProductionSave&{db:SqlConnection;installation:string;roomId:string}>&Selected;
type Stamp=NativeNightKilnStamp;
interface Pin {
  readonly scene:Scene;
  readonly selected:Selected;
  readonly seed:number;
  readonly world:WorldSim;
  readonly grid:WorldSim['grid'];
  readonly code:WorldSim['wiring'];
  readonly fluid:WorldSim['fluid'];
  readonly piston:Device;
  readonly lever:Device;
}
const prepared=new WeakMap<PreparedKiln,Pin>();

export function prepareNightKilnNativeWorkshop(input:Readonly<{
    roomId:string;mode:typeof NIGHT_KILN_PRIVATE_HEAT_MODE;mapVersion:typeof NIGHT_KILN_PRIVATE_HEAT_MAP;
  }>){
  if(input.mode!==NIGHT_KILN_PRIVATE_HEAT_MODE||input.mapVersion!==NIGHT_KILN_PRIVATE_HEAT_MAP||
      !/^r2:kiln-heat:[a-zA-Z0-9._-]{1,88}$/.test(input.roomId))throw Error('Select the exact new private Night Kiln map');
  return projectNativeKiln(input.roomId,input,buildNightKilnPrivateHeatScene());
}

export function prepareJointNightKilnNativeWorkshop(input:Readonly<{
    roomId:string;mode:typeof NIGHT_KILN_PRIVATE_JOINT_MODE;mapVersion:typeof NIGHT_KILN_PRIVATE_JOINT_MAP;
  }>){
  if(input.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE||input.mapVersion!==NIGHT_KILN_PRIVATE_JOINT_MAP||
      !/^r2:kiln-joint:[a-zA-Z0-9._-]{1,88}$/.test(input.roomId))throw Error('Select the exact new joint Night Kiln map');
  return projectNativeKiln(input.roomId,input,buildNightKilnPrivateJointScene());
}

function projectNativeKiln(roomId:string,selected:Selected,scene:Scene){
  if(scene.mapVersion!==selected.mapVersion)throw Error('Wrong exact native Night Kiln projection');
  const joint='camps' in scene?scene:null,seed=joint?NIGHT_KILN_PRIVATE_JOINT_SEED:ROOM_SEED;
  const inside=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<scene.width&&y>=0&&y<scene.height;
  const spawn={x:scene.entry[0]+.5,y:scene.entry[1]+.5};
  const world=new WorldSim({roomId,sizeCells:scene.engineSize,seed,biome:BIOME,
    collision:true,mobs:joint!==null,wiring:false,archiveSink:null,camps:joint?.camps??[],altars:[],allowFluidAdvance:()=>false,
    ...(joint?{townCenter:spawn,respawnPoint:spawn,soloRespawnSec:5}:{}),
    regionAt:(x,y)=>inside(x,y)?NIGHT_KILN_CHAPTER:null,biomeAt:(x,y)=>inside(x,y)?BIOME:null});
  const {grid,fluid,wiring:code}=world;
  for(let i=0;i<scene.cells.length;i++){
    const t=scene.cells[i]!,x=i%scene.engineSize,y=Math.floor(i/scene.engineSize),amount=scene.initialAmounts[i]!;
    world.setCell(x,y,t);
    // setCell is the sole native tile/elevation/solid projection. Initialize
    // only the authored liquid kind and amount, once, on that same field.
    fluid.setCell(x,y,{base:t.base,amount});
    if(packTile(grid.fieldsAt(x,y))!==packTile(t)||fluid.amountAt(x,y)!==amount||
        fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||(fluid.solid[i]!==0)!==grid.isSolidAt(x,y))
      throw Error('Private kiln map did not mount its native cells');
  }
  // The two independently placed private components are real graph nodes.
  // Neither of the old K3 rehearsal or K4 marker objects is wired here.
  const lever=makeComponent('private-kiln-k4-lever',403,...k.lever,{outputs:[WireColor.RED]});
  lever.params.togglePulse=0;
  const piston=makeComponent('private-kiln-k4-bellows',424,...k.piston);
  if(lever.kind!=='SENSOR_LEVER'||piston.kind!=='ACT_PISTON_ARM'||code.components.size||
      !code.addWire(...k.lever,WireColor.RED)||!code.addWire(...k.piston,WireColor.RED))
    throw Error('Wrong original native kiln machine instances');
  code.addComponent(lever);
  code.addComponent(piston);
  const handle=Object.freeze({}) as PreparedKiln;
  prepared.set(handle,{scene,selected:Object.freeze({...selected}),seed,world,grid,fluid,code,piston,lever});
  return Object.freeze({world,handle,entry:scene.entry,mapVersion:scene.mapVersion,publicEntry:false as const});
}

type Seat=Readonly<Stamp&{actorId:string;visit:number}>;
export interface NativeNightKilnAuthority<S>{
  opened():Stamp|null;
  seatOf(s:S):Seat|null;
  currentSessionOf(actorId:string):S|null;
  originalWriterCurrent(s:S,seat:Seat):boolean;
  mayOperate(s:S,seat:Seat,station:'heat'|'vent'):boolean;
}
type Body=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
type Member=NonNullable<ReturnType<RoomRuntime['members']['get']>>;
type Reading=Readonly<{seat:Seat;body:Body;member:Member;frame:number;x:number;y:number;z:number}>;
// An ephemeral physical sample issued only by the existing selected joint
// workshop. Host keeps the native pointers; never cross a reader/wire with them.
type OriginalRetreatFoot=Readonly<{actor:string;visit:number;request:string;heatFrame:number;ventFrame:number;
  body:Body;member:Member;frame:number;tick:number;x:number;y:number;z:number;
  index:number;cells:number;start:boolean;end:boolean}>;
declare const whiteSiteBrand:unique symbol;
export type OriginalNativeNightWhiteBrickSite=Readonly<{[whiteSiteBrand]:true}>;
type WhiteSiteProof=Readonly<{ownerPin:object;session:object;room:RoomRuntime;store:SqliteDb;raw:SqlConnection;world:WorldSim;
  actorId:string;visit:number;frame:number;roomTick:number;heatFrame:number;ventFrame:number;returnFrame:number;request:string;
  body:Body;member:Member;moveMethod:RoomRuntime['applyMove'];stepMethod:RoomRuntime['step'];current:(active:boolean)=>boolean}>;
const whiteSites=new WeakMap<object,WhiteSiteProof>();
/** Read-only actual private proof registry. Never accept caller fields or
 * create a proof here; only the native finished trial/walk can mint one. */
export function readOriginalNativeNightWhiteBrickSite(proof:unknown,ownerPin:unknown,session:unknown,
    room:RoomRuntime,store:SqliteDb,actorId:string,active:boolean){
  if(typeof proof!=='object'||proof===null)return null;
  const found=whiteSites.get(proof);
  return found&&found.ownerPin===ownerPin&&found.session===session&&found.room===room&&found.store===store&&
    found.raw===SqliteDb.prototype.connection.call(store)&&found.world===room.worldSaveHost&&
    found.actorId===actorId&&found.visit===1&&found.current(active)?found:null;
}
export function claimOriginalNativeNightWhiteBrickSite(proof:unknown,ownerPin:unknown,session:unknown,
    room:RoomRuntime,store:SqliteDb,actorId:string){
  const found=readOriginalNativeNightWhiteBrickSite(proof,ownerPin,session,room,store,actorId,true);
  if(found&&typeof proof==='object'&&proof!==null)whiteSites.delete(proof);
  return found;
}
type OriginalWhiteBrickReturnFoot=Readonly<{actor:string;visit:number;request:string;heatFrame:number;ventFrame:number;
  body:Body;member:Member;frame:number;tick:number;x:number;y:number;z:number;start:boolean;end:boolean}>;
type HeatWork=Readonly<{actor:string;visit:number;request:string;frame:number;body:Body;member:Member;
  moltenBefore:number;moltenAfter:number;contactBefore:number;contactAfter:number;heatAdded:number;gas:Gas}>;
type VentWork=Readonly<{frame:number;actualExtend:number;actualRetract:number;machineTickBefore:number;machineTickAfter:number;
  movedAir:number;movedHeat:number;before:Gas;after:Gas}>;
type Trial={state:'empty'}
  | {state:'uncertain';actor:string;visit:number;request:string;stage:'heat'|'vent'}
  | {state:'heated';heat:HeatWork}
  | {state:'finished';heat:HeatWork;vent:VentWork};
function sameStamp(a:Stamp,b:Stamp){
  return a.db===b.db&&a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
    a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch&&a.installation===b.installation&&
    a.roomId===b.roomId&&a.mode===b.mode&&a.mapVersion===b.mapVersion;
}
const center=([x,y]:KilnCell)=>({x:x+.5,y:y+.5});

export function bindNightKilnNativeWorkshop<S>(handle:PreparedKiln,room:RoomRuntime,authority:NativeNightKilnAuthority<S>,whiteOwnerPin?:unknown){
  const p=prepared.get(handle), open=authority.opened(), store=room.db;
  if(!p||!open||!(store instanceof SqliteDb)||!id(open.installation)||!id(open.worldSaveId)||!id(open.saveEpoch)||
      open.worldNamespace!==R2_REGION_NAMESPACE||open.contentRevision!==R2_REGION_CONTENT_REVISION||
      open.mode!==p.selected.mode||open.mapVersion!==p.selected.mapVersion||
      room.id!==open.roomId||room.id!==p.world.roomId||room.worldSaveHost!==p.world||store.connection()!==open.db)
    throw Error('Expected the separately authorized actual Night Kiln room');
  const scope=Object.freeze({...open}),db=scope.db;
  const whiteOwner=whiteOwnerPin===undefined?null:readOriginalNightWhiteBrickOwnerPin(whiteOwnerPin);
  if(whiteOwnerPin!==undefined&&(!whiteOwner||scope.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE||
     whiteOwner.selection.db!==db||whiteOwner.selection.ownerId!==room.ownerId||
     whiteOwner.selection.roomId!==room.id||whiteOwner.selection.mapVersion!==scope.mapVersion||
     whiteOwner.selection.mode!==scope.mode||whiteOwner.selection.domain.worldNamespace!==scope.worldNamespace||
     whiteOwner.selection.domain.contentRevision!==scope.contentRevision||
     whiteOwner.selection.domain.worldSaveId!==scope.worldSaveId||whiteOwner.selection.domain.saveEpoch!==scope.saveEpoch))
    throw Error('Unconfirmed original selected Night first-piece owner lease');
  const {world,scene,fluid,code,grid,lever,piston}=p;
  // These are the actual Room methods captured from the native prepared
  // workshop. The lower true Room consumer verifies prototype identity.
  const whiteMove=room.applyMove,whiteStep=room.step;
  const heatPath=expandNativeKilnPoints(k.heatRetreat),ventPath=expandNativeKilnPoints(k.ventRetreat);
  const duct=expandNativeKilnPoints(k.belowFloor);
  let gas=gasAtRest,trial:Trial={state:'empty'},busy=false,closed=false;
  const issuedRetreatFeet=new WeakSet<OriginalRetreatFoot>();
  const issuedWhiteBrickFeet=new WeakSet<OriginalWhiteBrickReturnFoot>();
  let whiteReturnRequest:string|null=null,
    whiteReturnTrace:Readonly<{last:OriginalWhiteBrickReturnFoot;originFrame:number;acceptedMoves:number}>|null=null,
    whiteReturned:Readonly<{last:OriginalWhiteBrickReturnFoot;arrivalFrame:number}>|null=null;
  function sameWhiteFoot(a:OriginalWhiteBrickReturnFoot,b:OriginalWhiteBrickReturnFoot){
    return a.actor===b.actor&&a.visit===b.visit&&a.request===b.request&&a.heatFrame===b.heatFrame&&
      a.ventFrame===b.ventFrame&&a.body===b.body&&a.member===b.member&&a.frame===b.frame&&a.tick===b.tick&&
      a.x===b.x&&a.y===b.y&&a.z===b.z;
  }
  const beforeCell=(cell:KilnCell)=>scene.cells[cell[1]*scene.engineSize+cell[0]]!;
  function fixed(){
    return [...k.housing,k.heater,k.heatFoot,k.piston,k.lever,k.ventFoot,k.molten,k.contact,...duct].every(([x,y])=>
      packTile(grid.fieldsAt(x,y))===packTile(beforeCell([x,y])))&&
      code.components.size===2&&code.get(lever.id)===lever&&code.get(piston.id)===piston&&
      lever.x===k.lever[0]&&lever.y===k.lever[1]&&lever.kind==='SENSOR_LEVER'&&
      lever.outputs.length===1&&lever.outputs[0]===WireColor.RED&&
      piston.x===k.piston[0]&&piston.y===k.piston[1]&&piston.kind==='ACT_PISTON_ARM'&&
      code.wiredCellCount()===2&&code.wireAt(...k.lever,WireColor.RED)&&code.wireAt(...k.piston,WireColor.RED)&&
      !grid.isSolidAt(...k.molten)&&!grid.isSolidAt(...k.contact)&&k.housing.every(f=>grid.isSolidAt(...f));
  }
  /** Native final fence: no authority/actor callback is invoked here. */
  const nativeOpen=(requireEquipment=true)=>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    if(closed||db.nativeTransactionStatusSupported!==true||
        db.isTransactionActive?.()!==false||db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive'||
        db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])||
        room.db!==store||store.connection()!==db||
        room.status!==RoomStatus.OPEN||room.worldSaveHost!==world||world.roomId!==room.id||
        world.grid!==grid||world.fluid!==fluid||world.wiring!==code||world.worldSeed!==p.seed||
        (requireEquipment&&!fixed()))return false;
    const row=getRoom(store,room.id);
    return row?.id===room.id&&row.owner_id===room.ownerId&&row.world_seed===p.seed&&row.status===RoomStatus.CLOSED&&
      db.isTransactionActive?.()===false;
  };
  function opened(requireEquipment=true){
    const now=authority.opened();
    return !!now&&sameStamp(now,scope)&&nativeOpen(requireEquipment);
  }
  function molten(){
    if(fluid.kindAt(...k.molten)!==FluidKind.LAVA||fluid.kindAt(...k.contact)!==FluidKind.LAVA||
        fluid.totalConsumedLava!==0||fluid.totalConsumedByPhase!==0)return null;
    const source=fluid.amountAt(...k.molten),contact=fluid.amountAt(...k.contact);
    if(!Number.isSafeInteger(source)||!Number.isSafeInteger(contact)||source<0||contact<0||
        source+contact!==KILN_NATIVE_HOT_CHARGE)return null;
    const a=fluid.index(...k.molten),b=fluid.index(...k.contact);
    if(fluid.amount.some((n,i)=>n!==0&&i!==a&&i!==b))return null;
    return {source,contact};
  }
  if(!opened()||world.frame!==0||room.members.size||world.physics.bodies.size)
    throw Error('A live or unknown kiln may not be selected as a fresh native workshop');
  const fresh=molten(),s=loadWorldState(store,room.id);
  if(!fresh||fresh.source!==KILN_NATIVE_HOT_CHARGE||fresh.contact!==0||
      !s||!world.matchesR2SmallWaterCheckpoint(store,s)||!opened())
    throw Error('An old or unsaved kiln may not be mounted as fresh native work');
  prepared.delete(handle);

  function onDry(p:KilnCell,own:Body,point=center(p)){
    const t=grid.fieldsAt(...p);
    if(t.elev!==Elevation.GROUND||t.base!==BaseFluid.ROCK||t.floor!==2||t.obj!==0||
        fluid.amountAt(...p)!==0||!canEnter(null,t,0)||world.physics.isBlockedAt(point.x,point.y,RADIUS_PLAYER))return false;
    for(const b of world.physics.bodies.values()){
      if(b===own)continue;
      if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
          (Math.abs(b.z)<=Math.max(b.radius,RADIUS_PLAYER)&&Math.hypot(b.x-point.x,b.y-point.y)<b.radius+RADIUS_PLAYER))
        return false;
    }
    return true;
  }
  function at(a:Reading,p:KilnCell){
    const point=center(p);
    return a.z===0&&Math.abs(a.x-point.x)<=.22&&Math.abs(a.y-point.y)<=.22&&onDry(p,a.body,a);
  }
  const nativeActor=(seat:Seat,requireEquipment=true):Reading|null=>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    if(!nativeOpen(requireEquipment))return null;
    const {actorId}=seat,body=world.physics.bodies.get(actorId),member=room.members.get(actorId),vital=world.vitalsOf(actorId);
    const stored=store.get('room_players',{room_id:room.id,user_id:actorId});
    if(!member?.connected||member.userId!==actorId||!body||body.id!==actorId||body.radius!==RADIUS_PLAYER||
        !vital||vital.downed||!Number.isFinite(vital.hp)||vital.hp<=0||!room.playerState(actorId)||
        !stored||stored.user_id!==actorId||stored.room_id!==room.id||!(stored.snapshot_blob instanceof Uint8Array)||
        stored.snapshot_blob.length===0||![body.x,body.y,body.z,world.frame].every(Number.isFinite)||
        db.isTransactionActive?.()!==false)return null;
    return {seat,body,member,frame:world.frame,x:body.x,y:body.y,z:body.z};
  };
  function actor(s:S,requireEquipment=true):Reading|null{
    const seat=authority.seatOf(s);
    if(!seat||!sameStamp(seat,scope)||!id(seat.actorId)||!Number.isSafeInteger(seat.visit)||seat.visit<=0)return null;
    const pin=Object.freeze({...seat}),now=authority.opened();
    if(!now||!sameStamp(now,scope)||!authority.originalWriterCurrent(s,pin)||
        authority.currentSessionOf(pin.actorId)!==s)return null;
    return nativeActor(pin,requireEquipment);
  }
  /** Selected joint heat and vent mutations require a settled native foot.
   * MOVE can set vz before z changes. Keep the previous service range, but
   * prove the entire touched foot circle, not just its center tile.
   * Historical/retreat reads and the separate heat-only edition stay old. */
  function jointSettledWorkFoot(a:Reading){
    if(scope.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE)return true;
    const {body,x,y,z}=a,physics=world.physics,actorId=a.seat.actorId;
    const pose=world.playerPosition(actorId);
    if(!pose||physics.bodies.get(actorId)!==body||body.id!==actorId||
        body.x!==x||body.y!==y||body.z!==z||pose.x!==x||pose.y!==y||pose.z!==z||
        ![x,y,z].every(Number.isFinite)||z!==0||body.vz!==0||body.radius!==RADIUS_PLAYER||
        body.state!==BodyState.NORMAL||world.bodyStateOf(actorId)!==BodyState.NORMAL||
        body.carrying!==null||body.carriedBy!==null||
        physics.groundZAt(x,y)!==0||physics.isBlockedAt(x,y,RADIUS_PLAYER))return false;
    for(let cy=Math.floor(y-RADIUS_PLAYER);cy<=Math.floor(y+RADIUS_PLAYER);cy++){
      for(let cx=Math.floor(x-RADIUS_PLAYER);cx<=Math.floor(x+RADIUS_PLAYER);cx++){
        const dx=Math.max(cx-x,0,x-cx-1),dy=Math.max(cy-y,0,y-cy-1);
        if(dx*dx+dy*dy>=RADIUS_PLAYER*RADIUS_PLAYER)continue;
        if(cx<0||cy<0||cx>=scene.width||cy>=scene.height)return false;
        const t=grid.fieldsAt(cx,cy),i=fluid.index(cx,cy);
        if(t.elev!==Elevation.GROUND||t.base!==BaseFluid.ROCK||t.floor!==2||t.obj!==0||
            grid.isSolidAt(cx,cy)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||
            fluid.solid[i]!==0||fluid.amountAt(cx,cy)!==0||!canEnter(null,t,0)||
            physics.groundZAt(cx+.5,cy+.5)!==0)return false;
      }
    }
    return true;
  }
  /** A conservative read of the whole swept foot between two actual settled
   * samples. The native MOVE remains the movement writer. A partial/unknown
   * move, leap or off-road sample can lose evidence, never acquire permission. */
  function originalRetreatSweep(a:Reading,from:Readonly<{x:number;y:number}>){
    const minX=Math.min(a.x,from.x),maxX=Math.max(a.x,from.x),
      minY=Math.min(a.y,from.y),maxY=Math.max(a.y,from.y),r=RADIUS_PLAYER;
    const physics=world.physics;
    for(let cy=Math.floor(minY-r);cy<=Math.floor(maxY+r);cy++){
      for(let cx=Math.floor(minX-r);cx<=Math.floor(maxX+r);cx++){
        // Bounding rectangle of the two actual centres is a superset of
        // the native slide. Check every tile the swept circle could touch.
        const dx=Math.max(cx-maxX,minX-cx-1,0),dy=Math.max(cy-maxY,minY-cy-1,0);
        if(dx*dx+dy*dy>=r*r)continue;
        if(cx<0||cy<0||cx>=scene.width||cy>=scene.height)return false;
        const t=grid.fieldsAt(cx,cy),i=fluid.index(cx,cy);
        if(packTile(t)!==packTile(beforeCell([cx,cy]))||t.elev!==Elevation.GROUND||
           t.base!==BaseFluid.ROCK||t.floor!==2||t.obj!==0||grid.isSolidAt(cx,cy)||
           fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.solid[i]!==0||
           fluid.amountAt(cx,cy)!==0||!canEnter(null,t,0)||physics.groundZAt(cx+.5,cy+.5)!==0)return false;
      }
    }
    for(const body of physics.bodies.values()){
      if(body===a.body)continue;
      if(![body.x,body.y,body.z,body.radius].every(Number.isFinite)||body.radius<=0)return false;
      const dx=Math.max(minX-body.x,body.x-maxX,0),dy=Math.max(minY-body.y,body.y-maxY,0);
      if(Math.abs(body.z)<=Math.max(body.radius,r)&&dx*dx+dy*dy<(body.radius+r)**2)return false;
    }
    return true;
  }
  function originalRetreatFoot(s:S,request:unknown,from?:OriginalRetreatFoot):OriginalRetreatFoot|null{
    if(scope.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE||!id(request)||busy||trial.state!=='finished')return null;
    try{
      const saved=trial,h=saved.heat,v=saved.vent,a=actor(s);
      if(!a||!sameOwner(a,h)||request!==h.request||h.body!==a.body||h.member!==a.member||
         !Number.isSafeInteger(a.frame)||a.frame<0||v.frame<=h.frame||v.frame>a.frame||
         !jointSettledWorkFoot(a))return null;
      const tick=room.state.meta.tick,first=ventPath[0],last=ventPath[ventPath.length-1];
      if(!Number.isSafeInteger(tick)||tick<0||ventPath.length!==36||!first||!last||
         first[0]!==k.ventFoot[0]||first[1]!==k.ventFoot[1]||
         last[0]!==KILN_NODES.market[0]||last[1]!==KILN_NODES.market[1]||
         new Set(ventPath.map(([x,y])=>x+','+y)).size!==ventPath.length)return null;
      const index=ventPath.findIndex(([x,y])=>x===Math.floor(a.x)&&y===Math.floor(a.y));
      if(index<0||!onDry(ventPath[index]!,a.body,a))return null;
      if(from!==undefined){
        if(!issuedRetreatFeet.has(from)||from.actor!==a.seat.actorId||from.visit!==a.seat.visit||
           from.request!==request||from.heatFrame!==h.frame||from.ventFrame!==v.frame||
           from.body!==a.body||from.member!==a.member||from.cells!==ventPath.length||
           from.frame>a.frame||a.frame-from.frame>1||tick-from.tick!==a.frame-from.frame||
           Math.abs(index-from.index)>1)return null;
      }
      if(!originalRetreatSweep(a,from??a))return null;
      const start=index===0&&at(a,first),end=index===ventPath.length-1&&at(a,last);
      const now=nativeActor(a.seat);
      if(!now||trial!==saved||now.body!==a.body||now.member!==a.member||
         now.frame!==a.frame||now.x!==a.x||now.y!==a.y||now.z!==a.z||room.state.meta.tick!==tick||
         !jointSettledWorkFoot(now)||!originalRetreatSweep(now,from??now)||!nativeOpen())return null;
      const out=Object.freeze({actor:a.seat.actorId,visit:a.seat.visit,request,
        heatFrame:h.frame,ventFrame:v.frame,body:a.body,member:a.member,frame:a.frame,tick,
        x:a.x,y:a.y,z:a.z,index,cells:ventPath.length,start,end});
      issuedRetreatFeet.add(out);
      return out;
    }catch{return null;}
  }
  /** Separate selected first-piece return observation. Only already
   * authored connected dry K4/K3 approaches, including the existing
   * connecting retreat road; never require or substitute a K2 receipt. */
  function originalWhiteBrickReturnFoot(s:S,request:unknown,from?:OriginalWhiteBrickReturnFoot):OriginalWhiteBrickReturnFoot|null{
    if(!whiteOwner||scope.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE||!id(request)||busy||trial.state!=='finished')return null;
    try{
      const saved=trial,h=saved.heat,v=saved.vent,a=actor(s),tick=room.state.meta.tick;
      if(!a||!sameOwner(a,h)||request!==h.request||h.body!==a.body||h.member!==a.member||
         !Number.isSafeInteger(a.frame)||!Number.isSafeInteger(tick)||a.frame<0||tick<0||
         v.frame<=h.frame||v.frame>a.frame||!jointSettledWorkFoot(a))return null;
      const roads=[...heatPath,...ventPath,...expandNativeKilnPoints(KILN_ROADS.retreat)];
      const cell=roads.find(([x,y])=>x===Math.floor(a.x)&&y===Math.floor(a.y));
      if(!cell||!onDry(cell,a.body,a))return null;
      if(from!==undefined&&(!issuedWhiteBrickFeet.has(from)||from.actor!==a.seat.actorId||from.visit!==a.seat.visit||
         from.request!==request||from.heatFrame!==h.frame||from.ventFrame!==v.frame||
         from.body!==a.body||from.member!==a.member||from.frame>a.frame||a.frame-from.frame>1||
         tick-from.tick!==a.frame-from.frame||
         Math.abs(Math.floor(a.x)-Math.floor(from.x))+Math.abs(Math.floor(a.y)-Math.floor(from.y))>1))return null;
      if(!originalRetreatSweep(a,from??a))return null;
      const start=at(a,k.ventFoot),end=at(a,k.heatFoot),now=nativeActor(a.seat);
      if(!now||trial!==saved||now.body!==a.body||now.member!==a.member||
         now.frame!==a.frame||now.x!==a.x||now.y!==a.y||now.z!==a.z||room.state.meta.tick!==tick||
         !jointSettledWorkFoot(now)||!originalRetreatSweep(now,from??now)||!nativeOpen())return null;
      const result=Object.freeze({actor:a.seat.actorId,visit:a.seat.visit,request,heatFrame:h.frame,ventFrame:v.frame,
        body:a.body,member:a.member,frame:a.frame,tick,x:a.x,y:a.y,z:a.z,start,end});
      issuedWhiteBrickFeet.add(result);return result;
    }catch{return null;}
  }
  function beforeWhiteReturn(s:S){
    if(!whiteOwner||whiteReturnRequest===null||whiteReturned!==null)return null;
    try{
      const now=originalWhiteBrickReturnFoot(s,whiteReturnRequest);
      if(!now){whiteReturnTrace=null;return null;}
      if(whiteReturnTrace&&!sameWhiteFoot(whiteReturnTrace.last,now))whiteReturnTrace=null;
      if(whiteReturnTrace===null&&now.start)
        whiteReturnTrace=Object.freeze({last:now,originFrame:now.frame,acceptedMoves:0});
      return whiteReturnTrace&&sameWhiteFoot(whiteReturnTrace.last,now)?now:null;
    }catch{whiteReturnTrace=null;return null;}
  }
  function afterWhiteReturn(s:S,before:OriginalWhiteBrickReturnFoot|null,kind:'move'|'frame',accepted:boolean){
    if(!before||!whiteReturnTrace||!sameWhiteFoot(whiteReturnTrace.last,before)||
       whiteReturnRequest!==before.request||whiteReturned!==null)return;
    try{
      const trace=whiteReturnTrace,next=originalWhiteBrickReturnFoot(s,before.request,before),delta=kind==='move'?0:1;
      if(!next||next.frame!==before.frame+delta||next.tick!==before.tick+delta||
         next.body!==before.body||next.member!==before.member){whiteReturnTrace=null;return;}
      const moved=next.x!==before.x||next.y!==before.y||next.z!==before.z;
      if((kind==='frame'||!accepted)&&moved){whiteReturnTrace=null;return;}
      const acceptedMoves=trace.acceptedMoves+(kind==='move'&&accepted&&moved?1:0);
      if(!Number.isSafeInteger(acceptedMoves)){whiteReturnTrace=null;return;}
      if(next.end&&acceptedMoves>=24&&next.frame>trace.originFrame&&next.frame>next.ventFrame){
        whiteReturned=Object.freeze({last:next,arrivalFrame:next.frame});whiteReturnTrace=null;
      }else whiteReturnTrace=Object.freeze({last:next,originFrame:trace.originFrame,acceptedMoves});
    }catch{whiteReturnTrace=null;}
  }
  /** The selected trace owns the actual original synchronous command, not
   * a caller-declared verdict. The ordinary host continues to own its
   * original K2 trace and bell after-frame on the one native invocation. */
  const originalWhiteMovementCurrent=(s:S,cap:'move'|'scheduler')=>{
    try{
      if(!whiteOwner?.owns(s,cap)||room.applyMove!==whiteMove||room.step!==whiteStep||!nativeOpen(false))return false;
      const seat=authority.seatOf(s),now=authority.opened(),pin=room.pinPrivateNativeVisitBody(store,world,room.ownerId);
      return !!seat&&!!now&&sameStamp(seat,scope)&&sameStamp(now,scope)&&seat.actorId===room.ownerId&&
        seat.visit===1&&!!pin&&pin.current()&&authority.originalWriterCurrent(s,seat)&&
        authority.currentSessionOf(seat.actorId)===s&&nativeOpen(false)&&pin.current()&&whiteOwner.owns(s,cap);
    }catch{return false;}
  };
  function moveForWhiteReturn(s:S,intent:Parameters<RoomRuntime['applyMove']>[1]){
    const {x,y,z,tick,jump,speedMul}=intent;
    if(!originalWhiteMovementCurrent(s,'move')||
       ![x,y,z].every(Number.isFinite)||!Number.isSafeInteger(tick)||tick<0||speedMul!==1||
       x<.5||y<.5||x>world.sizeCells-.5||y>64-.5||z<0||z>3)
      throw Error('No actual selected Night move');
    // Motion is the old actual owner operation even when the optional
    // return sample is unavailable (e.g. downed or equipment changed).
    const before=beforeWhiteReturn(s),verdict=whiteMove.call(room,room.ownerId,{x,y,z,tick,speedMul:1,jump:jump===true});
    afterWhiteReturn(s,before,'move',verdict.allowed===true&&verdict.worldRejected!==true);
    return verdict;
  }
  function stepForWhiteReturn(s:S){
    if(!originalWhiteMovementCurrent(s,'scheduler'))throw Error('No actual selected Night frame');
    // Do not require a living foot to advance the real respawn scheduler.
    const before=beforeWhiteReturn(s);whiteStep.call(room,null);afterWhiteReturn(s,before,'frame',true);
  }
  /** Capture the actual idle original heat/vent trial and K3 settled
   * current foot. Inside the same native cut use only the pinned actual
   * local fields/actor, not a new idle authority read or another stroke. */
  const pinOriginalWhiteBrickK3=(s:S,request:unknown)=>{
    if(!whiteOwner?.owns(s,'white-brick')||typeof whiteOwnerPin!=='object'||whiteOwnerPin===null||
       typeof s!=='object'||s===null||scope.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE||
       !id(request)||busy||trial.state!=='finished')return null;
    try{
      const saved=trial,h=saved.heat,v=saved.vent,a=actor(s),state=room.state,roomTick=state.meta.tick,physics=world.physics,
        returned=whiteReturned;
      if(!returned||returned.last.request!==request||returned.last.heatFrame!==h.frame||returned.last.ventFrame!==v.frame||
         returned.last.body!==a?.body||returned.last.member!==a?.member||returned.arrivalFrame> (a?.frame??-1))return null;
      if(!a||a.seat.actorId!==room.ownerId||a.seat.visit!==1||!sameOwner(a,h)||h.request!==request||h.body!==a.body||h.member!==a.member||
         h.frame>=v.frame||v.frame>=a.frame||!Number.isSafeInteger(a.frame)||!Number.isSafeInteger(roomTick)||
         !at(a,k.heatFoot)||!jointSettledWorkFoot(a))return null;
      const current=(active:boolean)=>{
        try{
          if(closed||busy||trial!==saved||whiteReturned!==returned||!whiteOwner!.owns(s,'white-brick')||
             room.applyMove!==whiteMove||room.step!==whiteStep||
             readOriginalNodeSqliteNativeTransactionActive(db)!==active||db.isTransactionActive?.()!==active||
             room.db!==store||store.connection()!==db||room.status!==RoomStatus.OPEN||room.worldSaveHost!==world||
             world.roomId!==room.id||world.grid!==grid||world.fluid!==fluid||world.wiring!==code||world.worldSeed!==p.seed||
             world.physics!==physics||room.state!==state||world.frame!==a.frame||state.meta.tick!==roomTick||
             room.members.get(a.seat.actorId)!==a.member||!a.member.connected||a.member.userId!==a.seat.actorId||
             physics.bodies.get(a.seat.actorId)!==a.body||a.body.x!==a.x||a.body.y!==a.y||a.body.z!==a.z||
             !fixed()||grid.objIdAt(...k.heater)!==503||!off()||!at(a,k.heatFoot)||!jointSettledWorkFoot(a)||
             gas!==v.after||code.tickCount!==v.machineTickAfter||piston.state.strokes!==v.actualRetract)return false;
          const vital=world.vitalsOf(a.seat.actorId),value=molten(),stored=getRoom(store,room.id);
          if(!vital||vital.downed||!Number.isFinite(vital.hp)||vital.hp<=0||!value||
             value.source<=0||value.contact<=0||value.source!==h.moltenAfter||value.contact!==h.contactAfter||
             stored?.id!==room.id||stored.owner_id!==room.ownerId||stored.status!==RoomStatus.CLOSED||
             stored.world_seed!==p.seed||gas.inletAir+gas.outletAir!==gasAtRest.inletAir+gasAtRest.outletAir||
             gas.inletHeat+gas.outletHeat!==h.heatAdded)return false;
          const cells=[k.molten,k.contact,...k.housing,k.heater,k.heatFoot,k.piston,k.lever,k.ventFoot,...duct];
          return cells.every(([x,y])=>{
            const i=fluid.index(x,y),t=grid.fieldsAt(x,y),want=beforeCell([x,y]);
            return fluid.inBounds(x,y)&&i===y*scene.engineSize+x&&packTile(t)===packTile(want)&&
              fluid.elev[i]===t.elev&&fluid.base[i]===t.base&&fluid.solid[i]===Number(grid.isSolidAt(x,y));
          })&&k.housing.every(c=>fluid.solid[fluid.index(...c)]===1&&fluid.amountAt(...c)===0)&&
            fluid.solid[fluid.index(...k.molten)]===0&&fluid.solid[fluid.index(...k.contact)]===0&&
            readOriginalNodeSqliteNativeTransactionActive(db)===active&&db.isTransactionActive?.()===active;
        }catch{return false;}
      };
      if(!current(false)||!identical(a,actor(s),'heat')||!current(false))return null;
      const proof=Object.freeze({}) as OriginalNativeNightWhiteBrickSite;
      whiteSites.set(proof,Object.freeze({ownerPin:whiteOwnerPin,session:s,room,store,raw:db,world,
        actorId:a.seat.actorId,visit:a.seat.visit,frame:a.frame,roomTick,heatFrame:h.frame,ventFrame:v.frame,
        returnFrame:returned.arrivalFrame,request,body:a.body,member:a.member,moveMethod:whiteMove,stepMethod:whiteStep,current}));
      return proof;
    }catch{return null;}
  };
  function identical(a:Reading,now:Reading|null,side:'heat'|'vent'){
    return !!now&&now.seat.actorId===a.seat.actorId&&now.seat.visit===a.seat.visit&&now.body===a.body&&
      now.member===a.member&&now.frame===a.frame&&now.x===a.x&&now.y===a.y&&now.z===a.z&&
      at(now,side==='heat'?k.heatFoot:k.ventFoot)&&jointSettledWorkFoot(now);
  }
  function check(s:S,a:Reading,side:'heat'|'vent'){
    return authority.mayOperate(s,a.seat,side)===true&&identical(a,actor(s),side);
  }
  const sameOwner=(a:Reading,v:Readonly<{actor:string;visit:number}>)=>a.seat.actorId===v.actor&&a.seat.visit===v.visit;
  function heatRead(h:HeatWork){
    return Object.freeze({status:'own-local-kiln-heat' as const,request:h.request,visit:h.visit,frame:h.frame,
      moltenBefore:h.moltenBefore,moltenAfter:h.moltenAfter,contactBefore:h.contactBefore,contactAfter:h.contactAfter,
      heatAdded:h.heatAdded,units:'kiln-game-units' as const,durable:false as const});
  }
  function ventRead(h:HeatWork,v:VentWork){
    return Object.freeze({status:'own-local-kiln-vent-stroke' as const,request:h.request,visit:h.visit,frame:v.frame,
      heaterFrame:h.frame,graphTicks:Object.freeze([v.machineTickBefore,v.machineTickAfter] as const),
      extend:v.actualExtend,retract:v.actualRetract,movedAir:v.movedAir,movedHeat:v.movedHeat,
      exhaustBefore:Object.freeze({air:v.before.outletAir,heat:v.before.outletHeat}),
      exhaustAfter:Object.freeze({air:v.after.outletAir,heat:v.after.outletHeat}),
      units:'kiln-game-units' as const,durable:false as const,fixedChapter:false as const});
  }
  function off(){
    return lever.state.on===0&&piston.state.extended===0&&!code.liveAt(...k.piston,WireColor.RED)&&
      lever.params.togglePulse===0&&lever.pending.every(w=>!w.on)&&piston.pending.length===0;
  }
  function tickPulse(a:Reading){
    // Original lever evaluator emits one native delayed red transition;
    // native propagation, not direct assignment, drives the piston.
    if(!identical(a,nativeActor(a.seat),'vent'))throw Error('Lost native actor at kiln pulse');
    lever.params.togglePulse=1;
    try{code.tick();}finally{lever.params.togglePulse=0;}
    if(!identical(a,nativeActor(a.seat),'vent'))throw Error('Lost native actor inside kiln pulse');
    code.tick();
  }

  return Object.freeze({
    heat(s:S,request:unknown){
      if(!id(request)||busy||(whiteOwner!==null&&!whiteOwner.owns(s,'heat')))return miss('need-private-k3-request');
      busy=true;
      try{
        const a=actor(s);
        if(!a)return miss('no-current-private-kiln-seat');
        if(trial.state==='uncertain')return sameOwner(a,trial)&&request===trial.request?held:miss('kiln-needs-own-readback');
        if(trial.state!=='empty')return sameOwner(a,trial.heat)&&request===trial.heat.request?
          heatRead(trial.heat):miss('fixed-local-kiln-charge-already-in-use');
        if(!check(s,a,'heat'))return miss('need-real-k3-source-and-dry-retreat');
        // From here through the physical write there are no owner callbacks.
        const before=molten();
        if(!before||before.source!==KILN_NATIVE_HOT_CHARGE||before.contact!==0||gas!==gasAtRest||
            !heatPath.every(f=>onDry(f,a.body))||!identical(a,nativeActor(a.seat),'heat'))
          return miss('need-real-k3-source-and-dry-retreat');
        trial={state:'uncertain',actor:a.seat.actorId,visit:a.seat.visit,request,stage:'heat'};
        const actual=fluid.step(fluid.amount.length);
        if(!check(s,a,'heat'))return held;
        const after=molten(),gain=after?after.contact-before.contact:0;
        if(!after||!Number.isSafeInteger(gain)||gain<8||before.source-after.source!==gain||
            actual.moved!==gain||actual.truncated||actual.deferredCells||actual.phaseChanges||
            actual.consumedLava||actual.consumedByPhase||!heatPath.every(f=>onDry(f,a.body))||
            !identical(a,nativeActor(a.seat),'heat'))return held;
        gas=Object.freeze({...gasAtRest,inletHeat:gain});
        const proof=Object.freeze({actor:a.seat.actorId,visit:a.seat.visit,request,frame:a.frame,body:a.body,member:a.member,
          moltenBefore:before.source,moltenAfter:after.source,contactBefore:before.contact,
          contactAfter:after.contact,heatAdded:gain,gas});
        trial={state:'heated',heat:proof};
        return heatRead(proof);
      }catch{return trial.state==='uncertain'?held:miss('kiln-native-read-unavailable');}finally{busy=false;}
    },

    vent(s:S,request:unknown){
      if(!id(request)||busy||(whiteOwner!==null&&!whiteOwner.owns(s,'vent')))return miss('need-private-k4-request');
      busy=true;
      try{
        const a=actor(s);
        if(!a)return miss('no-current-private-kiln-seat');
        if(trial.state==='uncertain')return sameOwner(a,trial)&&request===trial.request?held:miss('kiln-needs-own-readback');
        if(trial.state==='finished')return sameOwner(a,trial.heat)&&request===trial.heat.request?
          ventRead(trial.heat,trial.vent):miss('fixed-local-kiln-charge-already-in-use');
        if(trial.state!=='heated'||!sameOwner(a,trial.heat)||request!==trial.heat.request||a.frame<=trial.heat.frame||
            trial.heat.body!==a.body||trial.heat.member!==a.member||!check(s,a,'vent'))
          return miss('need-own-real-k3-heat-and-dry-k4-retreat');
        const h=trial.heat,before=gas,stored=molten();
        const tick=code.tickCount, strokes=piston.state.strokes;
        const pressure=Math.floor((before.inletAir-before.outletAir)/2);
        if(!stored||stored.source!==h.moltenAfter||stored.contact!==h.contactAfter||!Number.isSafeInteger(tick)||
            !Number.isSafeInteger(strokes)||strokes<0||pressure<=0||gas!==h.gas||!off()||
            !ventPath.every(f=>onDry(f,a.body))||!identical(a,nativeActor(a.seat),'vent'))
          return miss('private-vent-baseline-unavailable');
        const stillLiquid=()=>{const value=molten();return value?.source===stored.source&&value.contact===stored.contact;};
        const stillExtended=()=>code.tickCount===tick+2&&lever.state.on===1&&piston.state.extended===1&&
          piston.state.strokes===strokes+1&&code.liveAt(...k.piston,WireColor.RED);
        trial={state:'uncertain',actor:a.seat.actorId,visit:a.seat.visit,request,stage:'vent'};
        tickPulse(a);
        if(!check(s,a,'vent')||!stillExtended()||!stillLiquid()||
            !ventPath.every(f=>onDry(f,a.body))||!identical(a,nativeActor(a.seat),'vent'))return held;
        const actualExtend=piston.state.strokes;
        // An observed native stroke drives the closed gameplay duct. The
        // exhausted volume derives from pressure and receiving capacity.
        // Both quantities have an actual before/after field, not a power flag.
        const air=Math.min(MAX_STROKE_GAS,pressure,before.inletAir,EXHAUST_CAPACITY-before.outletAir);
        const heat=Math.floor(before.inletHeat*air/before.inletAir);
        if(!Number.isSafeInteger(air)||!Number.isSafeInteger(heat)||air<=0||heat<=0||heat>before.inletHeat)return held;
        gas=Object.freeze({inletAir:before.inletAir-air,outletAir:before.outletAir+air,
          inletHeat:before.inletHeat-heat,outletHeat:before.outletHeat+heat});
        if(!check(s,a,'vent')||!stillExtended()||!stillLiquid()||
            !ventPath.every(f=>onDry(f,a.body))||!identical(a,nativeActor(a.seat),'vent'))return held;
        tickPulse(a);
        if(!check(s,a,'vent'))return held;
        const actualRetract=piston.state.strokes,after=gas;
        if(code.tickCount!==tick+4||actualRetract!==actualExtend+1||!off()||!stillLiquid()||
            !ventPath.every(f=>onDry(f,a.body))||!identical(a,nativeActor(a.seat),'vent')||
            after.inletAir+after.outletAir!==before.inletAir+before.outletAir||
            after.inletHeat+after.outletHeat!==before.inletHeat+before.outletHeat||
            after.outletAir-before.outletAir!==air||after.outletHeat-before.outletHeat!==heat)return held;
        const proof=Object.freeze({frame:a.frame,actualExtend,actualRetract,machineTickBefore:tick,
          machineTickAfter:code.tickCount,movedAir:air,movedHeat:heat,before,after});
        trial={state:'finished',heat:h,vent:proof};
        if(whiteOwner?.owns(s,'vent'))whiteReturnRequest=h.request;
        return ventRead(h,proof);
      }catch{return trial.state==='uncertain'?held:miss('kiln-native-read-unavailable');}finally{busy=false;}
    },
    readOwn(s:S,request:unknown){
      if(!id(request)||busy)return miss('need-private-kiln-request');
      try{
        const a=actor(s);
        if(!a)return miss('no-current-private-kiln-seat');
        if(trial.state==='uncertain')return sameOwner(a,trial)&&request===trial.request?held:miss('no-own-local-kiln-work');
        if(trial.state==='empty'||!sameOwner(a,trial.heat)||request!==trial.heat.request)return miss('no-own-local-kiln-work');
        return trial.state==='heated'?heatRead(trial.heat):ventRead(trial.heat,trial.vent);
      }catch{return miss('kiln-native-read-unavailable');}
    },
    retreat(s:S){
      if(busy)return miss('kiln-native-read-unavailable');
      try{
        const a=actor(s,false);
        if(!a)return miss('no-current-private-kiln-seat');
        const path=at(a,k.ventFoot)?ventPath:at(a,k.heatFoot)?heatPath:null;
        if(!path)return miss('not-at-native-kiln-service-foot');
        const clear:KilnCell[]=[];
        for(const f of path){if(!onDry(f,a.body))break;clear.push(f);}
        // A local physical reading, no admission, movement, or alternative
        // machine command, even when the machine result remains unknown.
        return Object.freeze({status:'local-kiln-checked-retreat' as const,frame:a.frame,
          locallyClear:Object.freeze(clear),reachesMarket:clear.length===path.length,publicEntry:false as const});
      }catch{return miss('kiln-native-read-unavailable');}
    },
    /** The selected joint host's explicit private descriptive read. Replay
     * neither machine command to recover its original recorded projection. */
    readOwnThermalEvidence(s:S,request:unknown){
      const unavailable=()=>miss('own-joint-thermal-evidence-unavailable');
      if(scope.mode!==NIGHT_KILN_PRIVATE_JOINT_MODE||!id(request)||busy)return unavailable();
      try{
        const saved=trial;
        if(saved.state==='empty'||saved.state==='uncertain')return unavailable();
        const a=actor(s),h=saved.heat;
        if(!a||!sameOwner(a,h)||h.request!==request||h.body!==a.body||h.member!==a.member||
           h.frame>a.frame||(saved.state==='finished'&&(saved.vent.frame<=h.frame||saved.vent.frame>a.frame)))
          return unavailable();
        const stamp=()=>{
          if(readOriginalNodeSqliteNativeTransactionActive(db)!==false||db.isTransactionActive?.()!==false)return null;
          const data=db.get('PRAGMA main.data_version',[])?.data_version,
            schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
            changes=db.get('SELECT total_changes() AS n',[])?.n;
          const values=[data,schema,changes,world.frame,room.state.meta.tick];
          return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&
            readOriginalNodeSqliteNativeTransactionActive(db)===false&&db.isTransactionActive?.()===false?
            JSON.stringify(values):null;
        };
        const before=stamp();
        if(before===null)return unavailable();
        // Original current station foot, independently of the historical
        // machine record; the old retreat prefix is not a promise to move.
        const retreatReading=()=>{
          if(!jointSettledWorkFoot(a))return null;
          const atHeat=at(a,k.heatFoot),atVent=at(a,k.ventFoot);
          if(atHeat===atVent)return null;
          const path=atHeat?heatPath:ventPath,clear:KilnCell[]=[];
          for(const f of path){if(!onDry(f,a.body))break;clear.push(f);}
          return Object.freeze({station:atHeat?'K3' as const:'K4' as const,frame:a.frame,
            locallyClear:Object.freeze(clear),reachesMarket:clear.length===path.length});
        };
        const retreat=retreatReading(),heat=heatRead(h),
          vent=saved.state==='finished'?ventRead(h,saved.vent):null;
        const same=(now:Reading|null)=>!!now&&sameOwner(now,h)&&now.body===a.body&&now.member===a.member&&
          now.frame===a.frame&&now.x===a.x&&now.y===a.y&&now.z===a.z;
        // Last external owner/seat check, then only original local native
        // state and raw connection reads. This snapshot is not an action root.
        const last=actor(s);
        if(!same(last)||busy||trial!==saved||!same(nativeActor(a.seat))||
           JSON.stringify(retreatReading())!==JSON.stringify(retreat)||stamp()!==before||
           !nativeOpen()||trial!==saved||stamp()!==before)return unavailable();
        // The old combined read remains historical. This additional
        // observation reads the actually present local game fields only
        // from the original presently occupied settled service foot.
        // It cannot run another heat/vent stroke or prove live heat flow.
        const currentLocalThermalPlant=(()=>{
          try{
            const state=room.state,physics=world.physics,graphTick=code.tickCount;
            const sameCurrent=()=>room.state===state&&world.physics===physics&&
              trial===saved&&world.frame===a.frame&&code.tickCount===graphTick&&
              stamp()===before&&same(nativeActor(a.seat))&&jointSettledWorkFoot(a);
            if(!Number.isSafeInteger(graphTick)||graphTick<0||!sameCurrent())return null;
            const observe=()=>{
              const heatFoot=at(a,k.heatFoot),ventFoot=at(a,k.ventFoot);
              if(heatFoot===ventFoot||!fixed()||!off())return null;
              // Original native packed/FLV capsule and its actual
              // isolated enclosure, not a rendered or historical amount.
              const cells=[k.molten,k.contact,...k.housing,k.heater,k.heatFoot,k.piston,k.lever,k.ventFoot,...duct];
              if(!cells.every(([x,y])=>{
                const i=fluid.index(x,y),t=grid.fieldsAt(x,y),want=beforeCell([x,y]);
                return fluid.inBounds(x,y)&&i===y*scene.engineSize+x&&
                  packTile(t)===packTile(want)&&fluid.elev[i]===t.elev&&fluid.base[i]===t.base&&
                  fluid.solid[i]===Number(grid.isSolidAt(x,y));
              })||!k.housing.every(c=>fluid.solid[fluid.index(...c)]===1&&fluid.amountAt(...c)===0)||
                  fluid.solid[fluid.index(...k.molten)]!==0||fluid.solid[fluid.index(...k.contact)]!==0)return null;
              const actual=molten(),ductState=gas,strokes=piston.state.strokes;
              if(!actual||actual.source<=0||actual.contact<=0||
                  actual.source!==fluid.amount[fluid.index(...k.molten)]||
                  actual.contact!==fluid.amount[fluid.index(...k.contact)]||
                  actual.source!==h.moltenAfter||actual.contact!==h.contactAfter||
                  !Number.isSafeInteger(strokes)||strokes<0||
                  !Object.isFrozen(ductState)||
                  ![ductState.inletAir,ductState.outletAir,ductState.inletHeat,ductState.outletHeat]
                    .every(n=>Number.isSafeInteger(n)&&n>=0)||
                  ductState.inletAir+ductState.outletAir!==gasAtRest.inletAir+gasAtRest.outletAir||
                  ductState.inletHeat+ductState.outletHeat!==h.heatAdded||
                  (saved.state==='heated'?(ductState!==h.gas||strokes!==0||graphTick!==0):
                    (ductState!==saved.vent.after||strokes!==saved.vent.actualRetract||
                      graphTick!==saved.vent.machineTickAfter)))return null;
              return {station:heatFoot?'K3' as const:'K4' as const,source:actual.source,contact:actual.contact,ductState,strokes};
            };
            const first=observe();
            if(first===null||!sameCurrent())return null;
            const second=observe();
            if(second===null||second.station!==first.station||second.source!==first.source||
                second.contact!==first.contact||second.ductState!==first.ductState||second.strokes!==first.strokes||
                !sameCurrent())return null;
            // The prior receipt is only a contradiction check above.
            // Return the actual current native amounts and abstract game
            // duct state, never temperatures or measured real-world gas.
            return Object.freeze({kind:'current-original-joint-kiln-local-thermal-plant' as const,
              station:second.station,visit:a.seat.visit,frame:a.frame,roomTick:state.meta.tick,graphTick,
              molten:Object.freeze({cell:k.molten,kilnGameUnits:second.source}),
              contact:Object.freeze({cell:k.contact,kilnGameUnits:second.contact}),
              gameDuct:Object.freeze({inletAir:second.ductState.inletAir,outletAir:second.ductState.outletAir,
                inletHeat:second.ductState.inletHeat,outletHeat:second.ductState.outletHeat}),
              units:'kiln-game-units' as const,pistonStrokes:second.strokes,controlAtRest:true as const,
              ongoingHeatOrFlowProved:false as const,actionAuthorityProved:false as const,
              materialOutputProved:false as const,durable:false as const});
          }catch{return null;}
        })();
        return Object.freeze({status:'own-joint-thermal-evidence' as const,visit:a.seat.visit,frame:a.frame,
          heat,vent,recordScope:'original-same-visit-work-history-only' as const,
          currentRetreat:retreat,currentRetreatRead:retreat===null?'unknown' as const:'read-available' as const,
          retreatScope:'original-local-prefix-read-only' as const,
          currentLocalThermalPlant,
          currentHeatProved:false as const,currentStockProved:false as const,newGoodsProved:false as const,
          actionAuthorityProved:false as const,durable:false as const,publicEntry:false as const,transportProved:false as const});
      }catch{return unavailable();}
    },
    // Server-only original joint movement observer. It neither moves a body
    // nor publishes a walk; the actual host must observe its accepted MOVE.
    originalRetreatFoot,
    ...(whiteOwner?{moveForWhiteReturn,stepForWhiteReturn,pinOriginalWhiteBrickK3}:{}),
    ownWorkUnconfirmed(){return trial.state==='uncertain';},
    withdraw(){closed=true;},
  });
}

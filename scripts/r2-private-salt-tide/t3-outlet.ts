/** Real private T3 device and scope consumer. The joint native factory
 * already owns the one WorldSim; this module never constructs a world,
 * admits anyone, calls the whole-world fluid step, or publishes a room. */
import { BaseFluid,Elevation,WireColor,packTile } from '../../shared/types/tile.ts';
import { canEnter } from '../../shared/world/passable.ts';
import { BodyState,RADIUS_PLAYER } from '../../shared/types/physics.ts';
import { SqliteDb,readOriginalNodeSqliteNativeTransactionActive } from '../../server/src/db/driver.sqlite.ts';
import { RoomStatus,RoomRole,getRoom } from '../../server/src/db/repo.ts';
import { RoomRuntime,MemberPresence } from '../../server/src/net/room.ts';
import { WorldSim } from '../../server/src/sim/world_sim.ts';
import { makeComponent } from '../../server/src/wiring/components.ts';
import { FluidKind } from '../../server/src/world/fluid.ts';
import { CHUNK_W } from '../../server/src/world/chunk.ts';
import { losBlocked } from '../../server/src/world/vision.ts';
import { SALT_STORY_WATER } from '../../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import type { SaltTideCell } from '../../server/src/world/chapters/salt_tide_strait_scene.ts';
import { SALT_T3_LAYOUT,SALT_T3_WORK_CHARGE } from './t3-layout.ts';
import { SALT_T3_T4_MAP,SALT_T3_T4_MODE,SALT_T3_T4_SEED,type buildSaltT3T4NativeScene } from './t3-t4-layout.ts';
import type { SaltT4NativeSubject } from './catch.ts';

const x=SALT_T3_LAYOUT, roomKey=/^r2:salt-t3-t4:[a-zA-Z0-9._-]{1,72}$/;
const command=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(value);
const deny=(why:string)=>Object.freeze({status:'denied' as const,why});
const pending=Object.freeze({status:'own-salt-t3-native-outlet-unconfirmed' as const});
const center=([a,b]:SaltTideCell)=>Object.freeze({x:a+.5,y:b+.5,z:0});
type Scene=ReturnType<typeof buildSaltT3T4NativeScene>;
type Body=SaltT4NativeSubject['body'];
type Member=SaltT4NativeSubject['member'];

export type SaltT3OutletCapability='diagnose'|'repair'|'read';
export interface SaltT3OutletOwner<S extends object>{
  current(s:S):SaltT4NativeSubject|null;
  permits(s:S,which:SaltT3OutletCapability):boolean;
  /** In the one actual host this also interlocks Room step/autosave/close
   * and its original native small-water writer. Never a retry operation. */
  retainUnknown(s:S):void;
}
declare const preparedType:unique symbol;
export type PreparedSaltT3Outlet=Readonly<{[preparedType]:true}>;
type Pin=Readonly<{world:WorldSim;scene:Scene;grid:WorldSim['grid'];fluid:WorldSim['fluid'];wire:WorldSim['wiring'];
  lever:ReturnType<typeof makeComponent>;gate:ReturnType<typeof makeComponent>;originalPlug:()=>boolean}>;
const prepared=new WeakMap<PreparedSaltT3Outlet,Pin>();

/** Called exactly once after the genuine combined WorldSim projection and
 * before Room/players. It adds only the two real private graph devices. */
export function prepareSaltT3WorkshopOnNativeWorld(o:Readonly<{
    world:WorldSim;scene:Scene;mode:typeof SALT_T3_T4_MODE;mapVersion:typeof SALT_T3_T4_MAP;
  }>){
  const {world,scene}=o,{grid,fluid,wiring:wire}=world;
  if(o.mode!==SALT_T3_T4_MODE||o.mapVersion!==SALT_T3_T4_MAP||scene.mapVersion!==o.mapVersion||
      !roomKey.test(world.roomId)||Object.getPrototypeOf(world)!==WorldSim.prototype||
      world.worldSeed!==SALT_T3_T4_SEED||world.frame!==0||world.physics.bodies.size||wire.components.size||
      scene.engineSize!==world.sizeCells||scene.engineSize!==104||scene.height!==72||scene.width!==104||
      scene.cells.length!==fluid.amount.length||scene.initialAmounts.length!==fluid.amount.length)
    throw Error('Salt T3 requires the actual new combined projection');
  const i=([a,b]:SaltTideCell)=>b*scene.engineSize+a;
  if(![x.stand,x.lever,x.wire,x.actuator,x.source,x.outlet,SALT_STORY_WATER.at,...x.housing,...scene.serviceRetreat].every(p=>
        packTile(grid.fieldsAt(...p))===packTile(scene.cells[i(p)]!)&&fluid.amountAt(...p)===scene.initialAmounts[i(p)])||
      grid.objIdAt(...x.lever)!==403||grid.objIdAt(...x.actuator)!==427||
      grid.objIdAt(...x.outlet)!==351||!grid.isSolidAt(...x.outlet))throw Error('The real T3 fixture did not project');
  const [cx,cy]=x.outlet,chunk=grid.getChunk(Math.floor(cx/CHUNK_W),Math.floor(cy/CHUNK_W));
  if(!chunk)throw Error('The original Salt T3 slot has no native chunk');
  const stamp=chunk.watchObject(cx%CHUNK_W,cy%CHUNK_W,351);
  const originalPlug=()=>world.grid===grid&&grid.getChunk(Math.floor(cx/CHUNK_W),Math.floor(cy/CHUNK_W))===chunk&&stamp();
  const lever=makeComponent('salt-t3-native-lever',403,...x.lever,{outputs:[WireColor.BLUE]});
  const gate=makeComponent('salt-t3-native-gate',427,...x.actuator);
  lever.params.togglePulse=0;
  if(lever.kind!=='SENSOR_LEVER'||gate.kind!=='WATER_SLUICE_GATE'||
      ![x.lever,x.wire,x.actuator].every(p=>wire.addWire(...p,WireColor.BLUE)))
    throw Error('The original Salt T3 blue open/close control is absent');
  wire.addComponent(lever);wire.addComponent(gate);
  const handle=Object.freeze({}) as PreparedSaltT3Outlet;
  prepared.set(handle,Object.freeze({world,scene,grid,fluid,wire,lever,gate,originalPlug}));
  return handle;
}

type Flow=NonNullable<ReturnType<WorldSim['fluid']['stepEnclosedWaterServiceEdge']>>;
type OwnerPoint=Readonly<{actorId:string;visit:number;body:Body;member:Member;frame:number;x:number;y:number;z:number}>;
type Fault=Readonly<{actorId:string;visit:number;body:Body;member:Member;request:string;frame:number;
  graphBefore:number;graphAfter:number;sample:Flow}>;
type Work =
  | {phase:'unasked'}
  | {phase:'unknown';faultRequest:string;repairRequest?:string}
  | {phase:'blocked';fault:Fault}
  | {phase:'restored';fault:Fault;repair:{request:string;frame:number;graphBefore:number;graphAfter:number;sample:Flow}};

export function bindSaltT3NativeOutlet<S extends object>(handle:PreparedSaltT3Outlet,room:RoomRuntime,seat:S,owner:SaltT3OutletOwner<S>){
  const p=prepared.get(handle),store=room.db;
  if(!p||!(store instanceof SqliteDb)||Object.getPrototypeOf(room)!==RoomRuntime.prototype||
      room.worldSaveHost!==p.world||room.id!==p.world.roomId||!roomKey.test(room.id))return null;
  const db=store.connection(),{world,scene,grid,fluid,wire,lever,gate,originalPlug}=p;
  const {physics,vitals}=world, state=room.state, stand=center(x.stand), i=([a,b]:SaltTideCell)=>b*scene.engineSize+a;
  let work:Work={phase:'unasked'},busy=false,closed=false;
  const knownRoot=()=>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    if(closed||room.status!==RoomStatus.OPEN||room.db!==store||store.connection()!==db||room.worldSaveHost!==world||
        room.state!==state||state.roomId!==room.id||world.roomId!==room.id||world.grid!==grid||world.fluid!==fluid||
        world.wiring!==wire||world.physics!==physics||world.vitals!==vitals||world.worldSeed!==SALT_T3_T4_SEED||
        db.nativeTransactionStatusSupported!==true||db.isTransactionActive?.()!==false||
        db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive'||db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||
        db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[]))return false;
    const row=getRoom(store,room.id);
    return row?.id===room.id&&row.owner_id===room.ownerId&&row.status===RoomStatus.CLOSED&&
      row.world_seed===world.worldSeed&&row.max_players===1&&db.isTransactionActive?.()===false;
  };
  const point=(a:SaltT4NativeSubject):OwnerPoint|null=>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    if(!knownRoot()||a.roomId!==room.id||a.actorId!==room.ownerId||!Number.isSafeInteger(a.visit)||a.visit<1||
        !Number.isSafeInteger(a.frame)||a.frame!==world.frame)return null;
    const member=room.members.get(a.actorId),body=physics.bodies.get(a.actorId),player=room.playerState(a.actorId),
      hp=vitals.get(a.actorId),saved=store.get('room_players',{room_id:room.id,user_id:a.actorId});
    if(!member||member!==a.member||member.userId!==a.actorId||member.role!==RoomRole.OWNER||!member.connected||
        room.members.size!==1||room.memberPresence(member)!==MemberPresence.ACTIVE||!body||body!==a.body||
        body.id!==a.actorId||body.radius!==RADIUS_PLAYER||!player||player.x!==body.x||player.y!==body.y||player.z!==body.z||
        ![body.x,body.y,body.z].every(Number.isFinite)||!hp||hp.downed||!Number.isFinite(hp.hp)||hp.hp<=0||
        saved?.room_id!==room.id||saved.user_id!==a.actorId||
        !(saved.snapshot_blob instanceof Uint8Array)||saved.snapshot_blob.length===0)return null;
    return Object.freeze({actorId:a.actorId,visit:a.visit,body,member,frame:world.frame,x:body.x,y:body.y,z:body.z});
  };
  function access(s:S,cap:SaltT3OutletCapability){
    if(s!==seat)return null;
    // The integration's tenant/body / permission callbacks run before all
    // final native checks; there is no external callback before a physical write.
    const p=owner.current(s),first=p&&point(Object.freeze({...p}));
    if(!first||owner.permits(s,cap)!==true)return null;
    const q=owner.current(s);
    if(!q)return null;
    const subject=Object.freeze({...q}),last=point(subject);
    if(!last||first.actorId!==last.actorId||first.visit!==last.visit||first.frame!==last.frame||
        first.body!==last.body||first.member!==last.member||first.x!==last.x||first.y!==last.y||first.z!==last.z)return null;
    return {subject,point:last};
  }
  const sameOwner=(a:OwnerPoint,f:Fault)=>a.actorId===f.actorId&&a.visit===f.visit&&a.body===f.body&&a.member===f.member;
  function unchanged(a:OwnerPoint,subject:SaltT4NativeSubject){
    const b=point(subject);
    return !!b&&a.body===b.body&&a.member===b.member&&a.visit===b.visit&&a.frame===b.frame&&a.x===b.x&&a.y===b.y&&a.z===b.z;
  }
  function dry(q:SaltTideCell,a:OwnerPoint,pos:Readonly<{x:number;y:number}>=center(q)){ /* 默认值会把 z 推成字面量 0;这里只读 x、y */
    const t=grid.fieldsAt(...q);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.obj===0&&t.floor===2&&fluid.amountAt(...q)===0&&
      canEnter(null,t,0)&&!physics.isBlockedAt(pos.x,pos.y,RADIUS_PLAYER)&&
      [...physics.bodies.values()].every(b=>b===a.body||
        ([b.x,b.y,b.z,b.radius].every(Number.isFinite)&&b.radius>0&&
          (Math.abs(b.z)>Math.max(b.radius,RADIUS_PLAYER)||Math.hypot(b.x-pos.x,b.y-pos.y)>=b.radius+RADIUS_PLAYER)));
  }
  // Only the actual T3 working foot, not a movement guard or a new route.
  // A native body may still have upward velocity on the z=0 frame.
  function groundedServiceFoot(a:OwnerPoint){
    const b=a.body,p=world.playerPosition(a.actorId);
    if(!p||p.x!==a.x||p.y!==a.y||p.z!==a.z||physics.bodies.get(a.actorId)!==b||b.id!==a.actorId||
      b.x!==a.x||b.y!==a.y||b.z!==0||a.z!==0||b.vz!==0||b.radius!==RADIUS_PLAYER||
      b.state!==BodyState.NORMAL||world.bodyStateOf(a.actorId)!==BodyState.NORMAL||
      b.carriedBy!==null||b.carrying!==null||!world.terrainCollision||physics.groundZAt(a.x,a.y)!==0||
      physics.isBlockedAt(a.x,a.y,RADIUS_PLAYER))return false;
    const cx=Math.floor(a.x),cy=Math.floor(a.y),[ax,ay]=x.actuator;
    for(let gy=cy-1;gy<=cy+1;gy++)for(let gx=cx-1;gx<=cx+1;gx++){
      const px=Math.min(Math.max(a.x,gx),gx+1),py=Math.min(Math.max(a.y,gy),gy+1);
      if(Math.hypot(a.x-px,a.y-py)>=RADIUS_PLAYER)continue;
      if(gx<0||gy<0||gx>=scene.width||gy>=scene.height)return false;
      const t=grid.fieldsAt(gx,gy),k=gy*scene.engineSize+gx,original=scene.cells[k]!;
      // Only the actual adjacent original soft actuator may be overlapped;
      // blue wiring on its original ground is not a new walking cell.
      const actuator=gx===ax&&gy===ay&&t.obj===427;
      if(packTile(t)!==packTile(original)||t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||
        (t.obj!==0&&!actuator)||grid.isSolidAt(gx,gy)||!canEnter(null,t,0)||
        fluid.elev[k]!==t.elev||fluid.base[k]!==t.base||fluid.solid[k]!==0||fluid.amountAt(gx,gy)!==0)return false;
    }
    return world.grid===grid&&world.fluid===fluid&&world.physics===physics&&world.frame===a.frame&&
      physics.bodies.get(a.actorId)===b&&b.x===a.x&&b.y===a.y&&b.z===0&&b.vz===0&&b.state===BodyState.NORMAL;
  }
  function service(a:OwnerPoint){
    return a.z===0&&Math.abs(a.x-stand.x)<=.22&&Math.abs(a.y-stand.y)<=.22&&groundedServiceFoot(a)&&
      dry(x.stand,a,a)&&scene.serviceRetreat.every(f=>dry(f,a))&&
      !losBlocked(a.x,a.y,x.lever[0]+.5,x.lever[1]+.5,(u,v)=>grid.isSolidAt(u,v));
  }
  const readout=()=>({source:fluid.amountAt(...x.source),receiver:fluid.amountAt(...x.outlet)});
  function fixed(plug:boolean){
    if(wire.components.size!==2||wire.get(lever.id)!==lever||wire.get(gate.id)!==gate||
        wire.wiredCellCount()!==3||lever.x!==x.lever[0]||lever.y!==x.lever[1]||
        lever.outputs.length!==1||lever.outputs[0]!==WireColor.BLUE||gate.x!==x.actuator[0]||gate.y!==x.actuator[1]||
        fluid.amountAt(...SALT_STORY_WATER.at)!==SALT_STORY_WATER.amount||
        ![x.lever,x.wire,x.actuator].every(q=>wire.wireAt(...q,WireColor.BLUE)))return false;
    if(![x.source,x.outlet,x.stand,x.lever,x.wire,x.actuator,x.originalSeparation,SALT_STORY_WATER.at,...x.housing].every(q=>{
      const k=i(q),base=scene.cells[k]!,expected=q===x.outlet&&!plug?{...base,obj:0}:base;
      return packTile(grid.fieldsAt(...q))===packTile(expected)&&fluid.base[k]===expected.base&&
        fluid.elev[k]===expected.elev&&(fluid.solid[k]!==0)===grid.isSolidAt(...q);
    }))return false;
    return (!plug||originalPlug())&&fluid.kindAt(...x.source)===FluidKind.WATER&&
      fluid.kindAt(...x.outlet)===FluidKind.WATER&&x.housing.every(q=>grid.isSolidAt(...q)&&fluid.amountAt(...q)===0);
  }
  const rest=()=>lever.state.on===0&&gate.state.open===0&&!wire.liveAt(...x.actuator,WireColor.BLUE)&&lever.params.togglePulse===0;
  const open=()=>lever.state.on===1&&gate.state.open===1&&wire.liveAt(...x.actuator,WireColor.BLUE)&&lever.params.togglePulse===0;
  function pulse(a:OwnerPoint,subject:SaltT4NativeSubject){
    if(!unchanged(a,subject)||!service(a))throw Error('Lost actual Salt T3 control foot');
    lever.params.togglePulse=1;
    try{wire.tick();}finally{lever.params.togglePulse=0;}
    if(!unchanged(a,subject)||!service(a))throw Error('Lost actual Salt T3 drive in native tick');
    wire.tick();
  }
  function hold(s:S){
    try{owner.retainUnknown(s);}catch{/* The private local latch cannot reopen. */}
    return pending;
  }
  const faultView=(f:Fault)=>Object.freeze({status:'own-original-salt-t3-outlet-blocked' as const,
    request:f.request,visit:f.visit,frame:f.frame,moved:f.sample.moved,source:f.sample.sourceAfter,
    receiver:f.sample.receiverAfter,graphBefore:f.graphBefore,graphAfter:f.graphAfter,durable:false as const});
  function repairedView(r:Extract<Work,{phase:'restored'}>){
    const p=r.repair;
    return Object.freeze({status:'own-salt-t3-local-aperture-restored' as const,faultRequest:r.fault.request,request:p.request,
      visit:r.fault.visit,frame:p.frame,moved:p.sample.moved,sourceBefore:p.sample.sourceBefore,sourceAfter:p.sample.sourceAfter,
      receiverBefore:p.sample.receiverBefore,receiverAfter:p.sample.receiverAfter,durable:false as const});
  }
  /** A known prior receipt is not a current water observation.  This
   * optional read is available only at the same currently occupied
   * original T3 service foot, without touching the graph or fluid. */
  function readCurrentLocalOutlet(act:NonNullable<ReturnType<typeof access>>,
      saved:Extract<Work,{phase:'blocked'|'restored'}>){
    try{
      const a=act.point,stamp=()=>{
        if(readOriginalNodeSqliteNativeTransactionActive(db)!==false||
           db.isTransactionActive?.()!==false||!knownRoot())return null;
        const data=db.get('PRAGMA main.data_version',[])?.data_version,
          schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
          changes=db.get('SELECT total_changes() AS n',[])?.n;
        const values=[data,schema,changes,world.frame,state.meta.tick,wire.tickCount];
        return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&
          readOriginalNodeSqliteNativeTransactionActive(db)===false&&db.isTransactionActive?.()===false?
          JSON.stringify(values):null;
      };
      const before=stamp();
      const sameFoot=()=>work===saved&&sameOwner(a,saved.fault)&&unchanged(a,act.subject)&&service(a);
      if(before===null||!sameFoot())return null;
      const sourceIndex=i(x.source),receiverIndex=i(x.outlet);
      const physical=()=>{
        const aperture=grid.objIdAt(...x.outlet);
        if(aperture!==351&&aperture!==0)return null;
        const plugged=aperture===351;
        if(!fixed(plugged)||!rest()||originalPlug()!==plugged||
            fluid.index(...x.source)!==sourceIndex||fluid.index(...x.outlet)!==receiverIndex||
            fluid.solid[sourceIndex]!==0||fluid.solid[receiverIndex]!==Number(plugged)||
            !x.housing.every(c=>fluid.solid[i(c)]===1&&fluid.amountAt(...c)===0))return null;
        const {source,receiver}=readout();
        if(fluid.amount[sourceIndex]!==source||fluid.amount[receiverIndex]!==receiver||
            ![source,receiver].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=SALT_T3_WORK_CHARGE)||
            source+receiver!==SALT_T3_WORK_CHARGE)return null;
        // The current physical image must not contradict the earlier
        // same-visit receipt.  Neither amount below is inferred from it.
        const prior=saved.phase==='blocked'?saved.fault.sample:saved.repair.sample;
        if(plugged!==(saved.phase==='blocked')||source!==prior.sourceAfter||receiver!==prior.receiverAfter||
            (plugged&&(source!==SALT_T3_WORK_CHARGE||receiver!==0))||
            (!plugged&&(source<=0||receiver<=0)))return null;
        return {plugged,source,receiver};
      };
      const one=physical();
      if(one===null||!sameFoot()||stamp()!==before)return null;
      const two=physical();
      if(two===null||two.plugged!==one.plugged||two.source!==one.source||two.receiver!==one.receiver||
          !sameFoot()||stamp()!==before)return null;
      return Object.freeze({kind:'current-original-salt-t3-local-outlet' as const,
        visit:a.visit,frame:a.frame,roomTick:state.meta.tick,graphTick:wire.tickCount,
        aperture:two.plugged?'original-plug-present' as const:'original-plug-removed' as const,
        source:Object.freeze({cell:x.source,gameWaterUnits:two.source}),
        receiver:Object.freeze({cell:x.outlet,gameWaterUnits:two.receiver}),
        controlAtRest:true as const,ongoingFlowProved:false as const,
        actionAuthorityProved:false as const,publicEntry:false as const,durable:false as const});
    }catch{return null;}
  }
  if(!knownRoot()||!fixed(true)||!rest()||readout().source!==SALT_T3_WORK_CHARGE||readout().receiver!==0)return null;
  prepared.delete(handle);
  return Object.freeze({
    diagnose(s:S,request:unknown){
      if(busy||!command(request))return deny('no-exact-private-salt-t3-request');
      busy=true;
      try{
        const act=access(s,'diagnose');if(!act)return deny('no-original-private-salt-t3-visit');
        if(work.phase==='unknown')return work.faultRequest===request?pending:deny('read-original-salt-t3-request');
        if(work.phase!=='unasked')return work.fault.request===request&&sameOwner(act.point,work.fault)?
          faultView(work.fault):deny('already-observed-local-outlet');
        const a=act.point,before=readout(),tick=wire.tickCount,prior=fluid.amount.slice();
        if(!Number.isSafeInteger(tick)||!fixed(true)||!rest()||before.source!==SALT_T3_WORK_CHARGE||before.receiver!==0||
            !service(a)||!unchanged(a,act.subject))return deny('salt-t3-original-closed-device-unconfirmed');
        work={phase:'unknown',faultRequest:request};
        pulse(a,act.subject);
        if(!open()||wire.tickCount!==tick+2||!fixed(true)||!unchanged(a,act.subject))return hold(s);
        const sample=fluid.stepEnclosedWaterServiceEdge(...x.source,...x.outlet);
        if(sample?.status!=='blocked'||sample.moved!==0||sample.sourceAfter!==before.source||
            sample.receiverAfter!==before.receiver||!fluid.amount.every((n,k)=>n===prior[k])||
            !fixed(true)||!service(a)||!unchanged(a,act.subject))return hold(s);
        pulse(a,act.subject);
        if(!rest()||wire.tickCount!==tick+4||!fixed(true)||!service(a)||!unchanged(a,act.subject)||
            !fluid.amount.every((n,k)=>n===prior[k]))return hold(s);
        const fault=Object.freeze({actorId:a.actorId,visit:a.visit,body:a.body,member:a.member,request,
          frame:a.frame,graphBefore:tick,graphAfter:wire.tickCount,sample});
        work={phase:'blocked',fault};return faultView(fault);
      }catch{return work.phase==='unknown'?hold(s):deny('private-salt-t3-native-read-unavailable');}
      finally{busy=false;}
    },
    repair(s:S,faultRequest:unknown,request:unknown){
      if(busy||!command(faultRequest)||!command(request)||faultRequest===request)return deny('need-two-exact-private-salt-t3-requests');
      busy=true;
      try{
        const act=access(s,'repair');if(!act)return deny('no-original-private-salt-t3-repair-owner');
        if(work.phase==='unknown')return work.repairRequest===request&&work.faultRequest===faultRequest?pending:deny('read-original-salt-t3-request');
        if(work.phase==='restored')return work.fault.request===faultRequest&&work.repair.request===request&&sameOwner(act.point,work.fault)?
          repairedView(work):deny('already-restored-local-outlet');
        const a=act.point;
        if(work.phase!=='blocked'||work.fault.request!==faultRequest||!sameOwner(a,work.fault)||a.frame<=work.fault.frame)
          return deny('need-own-original-fault-and-new-native-frame');
        const f=work.fault,before=readout(),tick=wire.tickCount,prior=fluid.amount.slice(),src=i(x.source),out=i(x.outlet);
        if(!Number.isSafeInteger(tick)||!fixed(true)||!rest()||before.source!==f.sample.sourceAfter||
            before.receiver!==f.sample.receiverAfter||!service(a)||!unchanged(a,act.subject))
          return deny('private-salt-t3-repair-preimage-changed');
        work={phase:'unknown',faultRequest,repairRequest:request};
        pulse(a,act.subject);
        // Original actuator intent must be observed, but its flowRate flag is
        // not evidence. Change only this exact physically blocked throat.
        if(!open()||wire.tickCount!==tick+2||!fixed(true)||!service(a)||!unchanged(a,act.subject))return hold(s);
        world.setCell(...x.outlet,{obj:0});
        if(!fixed(false)||originalPlug()||grid.isSolidAt(...x.outlet)||!unchanged(a,act.subject))return hold(s);
        const sample=fluid.stepEnclosedWaterServiceEdge(...x.source,...x.outlet);
        const exact=()=>!!sample&&sample.status==='moved'&&sample.moved>0&&before.source-sample.sourceAfter===sample.moved&&
          sample.receiverAfter-before.receiver===sample.moved&&fluid.amount[src]===sample.sourceAfter&&
          fluid.amount[out]===sample.receiverAfter&&fluid.amount.every((n,k)=>k===src||k===out||n===prior[k]);
        if(!sample||!exact()||!fixed(false)||!service(a)||!unchanged(a,act.subject)||!open())return hold(s);
        pulse(a,act.subject);
        if(!rest()||wire.tickCount!==tick+4||!fixed(false)||!exact()||!service(a)||!unchanged(a,act.subject))return hold(s);
        work={phase:'restored',fault:f,repair:Object.freeze({request,frame:a.frame,graphBefore:tick,graphAfter:wire.tickCount,sample})};
        return repairedView(work);
      }catch{return work.phase==='unknown'?hold(s):deny('private-salt-t3-repair-native-unavailable');}
      finally{busy=false;}
    },
    readOwn(s:S,request:unknown){
      if(busy||!command(request))return deny('no-private-salt-t3-inspection-request');
      busy=true;
      try{
        const a=access(s,'read');if(!a)return deny('no-original-private-salt-t3-read-owner');
        if(work.phase==='unknown')return work.faultRequest===request||work.repairRequest===request?pending:deny('no-own-private-salt-t3-result');
        if(work.phase==='unasked'||!sameOwner(a.point,work.fault))return deny('no-own-private-salt-t3-result');
        // These are the actual earlier same-visit receipts, not current
        // water observations. The additional nullable current observation
        // has its own native, same-frame service-foot proof.
        const saved=work;
        if(request===saved.fault.request)return Object.freeze({...faultView(saved.fault),
          recordScope:'same-visit-local-history' as const,laterRepairRecorded:saved.phase==='restored',
          currentLocalOutlet:readCurrentLocalOutlet(a,saved)});
        return saved.phase==='restored'&&request===saved.repair.request?
          Object.freeze({...repairedView(saved),recordScope:'same-visit-local-history' as const,
            currentLocalOutlet:readCurrentLocalOutlet(a,saved)}):
          deny('no-own-private-salt-t3-result');
      }catch{return deny('private-salt-t3-read-unavailable');}
      finally{busy=false;}
    },
    /** Both already-known original receipts, in one current native read.
     * Do not call diagnose/repair to recover prior results. */
    readOwnPairHistory(s:S,faultRequest:unknown,repairRequest:unknown){
      const unavailable=()=>deny('own-private-salt-t3-pair-history-unavailable');
      if(busy||!command(faultRequest)||!command(repairRequest)||faultRequest===repairRequest)return unavailable();
      busy=true;
      try{
        const saved=work,first=access(s,'read');
        if(!first||saved.phase!=='restored'||saved.fault.request!==faultRequest||saved.repair.request!==repairRequest||
           !sameOwner(first.point,saved.fault))return unavailable();
        const a=first.point,f=saved.fault,r=saved.repair;
        if(![f.frame,r.frame].every(n=>Number.isSafeInteger(n)&&n>=0)||f.frame>=r.frame||r.frame>a.frame||
           f.sample.status!=='blocked'||f.sample.moved!==0||f.sample.sourceBefore!==f.sample.sourceAfter||
           f.sample.receiverBefore!==f.sample.receiverAfter||
           r.sample.status!=='moved'||r.sample.moved<=0||r.sample.sourceBefore!==f.sample.sourceAfter||
           r.sample.receiverBefore!==f.sample.receiverAfter||
           r.sample.sourceBefore-r.sample.sourceAfter!==r.sample.moved||
           r.sample.receiverAfter-r.sample.receiverBefore!==r.sample.moved)return unavailable();
        const stamp=()=>{
          if(readOriginalNodeSqliteNativeTransactionActive(db)!==false||db.isTransactionActive?.()!==false)return null;
          const data=db.get('PRAGMA main.data_version',[])?.data_version,
            schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
            changes=db.get('SELECT total_changes() AS n',[])?.n;
          const values=[data,schema,changes,world.frame,state.meta.tick];
          return values.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0)&&
            readOriginalNodeSqliteNativeTransactionActive(db)===false&&db.isTransactionActive?.()===false?
            JSON.stringify(values):null;
        };
        const before=stamp();
        if(before===null||work!==saved||!unchanged(a,first.subject))return unavailable();
        // Both shapes are the original disclosed historical read-only
        // projections, independent of the current aperture or water level.
        const fault=Object.freeze({...faultView(f),recordScope:'same-visit-local-history' as const,laterRepairRecorded:true as const});
        const repair=Object.freeze({...repairedView(saved),recordScope:'same-visit-local-history' as const});
        // Last original owner/read access; only same raw native observations
        // afterwards. This is a snapshot, not a role or an action root.
        const last=access(s,'read');
        if(!last||!sameOwner(last.point,f)||work!==saved||!unchanged(a,last.subject)||
           stamp()!==before||!knownRoot()||work!==saved||stamp()!==before)return unavailable();
        return Object.freeze({status:'own-original-salt-t3-pair-history' as const,visit:a.visit,frame:a.frame,
          fault,repair,recordScope:'same-visit-local-history' as const,quantitiesAreHistoricalGameUnits:true as const,
          currentServiceFootProved:false as const,currentWaterProved:false as const,currentStockProved:false as const,
          newGoodsProved:false as const,t4ProgressProved:false as const,watchRightsProved:false as const,
          actionAuthorityProved:false as const,publicEntry:false as const,transportProved:false as const,durable:false as const});
      }catch{return unavailable();}finally{busy=false;}
    },
    unconfirmed(){return work.phase==='unknown';},
    close(){closed=true;},
  });
}

/** The one real normal Play Room for the explicitly selected native writer.
 * This registry neither identifies accounts nor permits actions. */
import { SqliteDb,pinOriginalOrdinaryWriter,isOriginalOwn711FileWriterPhase,isOriginalOwn711SelectedWriter,
  ORIGINAL_OWN_711_FILE_EDITION,type OriginalOrdinaryPlayWriterLease,
  type OriginalOrdinaryPlayWriterView,type SqlConnection } from '../db/driver.sqlite.ts';
import { RoomRole,RoomStatus } from '../db/repo.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type OriginalOrdinaryPlayMount=Readonly<{
  room:RoomRuntime;world:WorldSim;db:SqliteDb;raw:SqlConnection;
  writer:OriginalOrdinaryPlayWriterView;state:RoomRuntime['state'];flushNativeResidents:()=>void;
}>;
const mounts=new WeakMap<object,OriginalOrdinaryPlayMount>();
const mountedWorlds=new WeakMap<object,OriginalOrdinaryPlayMount>();
const mountedLeases=new WeakMap<OriginalOrdinaryPlayMount,OriginalOrdinaryPlayWriterLease>();
const own711ProvisionalMounts=new WeakMap<OriginalOrdinaryPlayWriterView,OriginalOrdinaryPlayMount>();
const own711MountPrototypes=new WeakMap<OriginalOrdinaryPlayMount,Readonly<{room:RoomRuntime;world:WorldSim}>>();
const own711PendingMounts=new WeakSet<OriginalOrdinaryPlayWriterView>();

export function isOriginalOrdinaryPlayWriterRoom(room:object):boolean{return mounts.has(room);}
export function originalOrdinaryPlayWriterRoom(room:RoomRuntime):OriginalOrdinaryPlayMount|null{
  return mounts.get(room)??null;
}
/** Negative routing/read alias. A damaged selected mount stays identifiable;
 * the actual writer/current native root must be verified separately. */
export function originalOrdinaryPlayWriterWorld(world:WorldSim):OriginalOrdinaryPlayMount|null{
  return mountedWorlds.get(world)??null;
}
function sameMountedRoom(p:OriginalOrdinaryPlayMount):boolean{
  return p.room.db===p.db&&p.room.id==='play'&&p.world.roomId==='play'&&
    p.room.worldSaveHost===p.world&&p.room.state===p.state&&p.state.roomId==='play'&&
    p.room.ownerId===p.writer.ownerId&&p.room.requireJoinToken===true&&
    SqliteDb.prototype.connection.call(p.db)===p.raw;
}
export function bindOriginalOrdinaryPlayWriterRoom(room:RoomRuntime,world:WorldSim,db:SqliteDb,
    lease:OriginalOrdinaryPlayWriterLease,flushNativeResidents:()=>void):OriginalOrdinaryPlayWriterView|null{
  if(mounts.has(room)||room.id!=='play'||room.db!==db||room.worldSaveHost!==world||
      room.state.roomId!=='play'||room.status!==RoomStatus.OPEN||room.members.size!==0||
      room.state.players.length!==0||world.roomId!=='play'||world.playerCount!==0||room.requireJoinToken!==true)return null;
  const raw=SqliteDb.prototype.connection.call(db);
  const writer=pinOriginalOrdinaryWriter(lease,db,raw,'play');
  if(!writer||writer.edition===ORIGINAL_OWN_711_FILE_EDITION)return null;
  const p=Object.freeze({room,world,db,raw,writer,state:room.state,flushNativeResidents});
  if(!sameMountedRoom(p)||!writer.schedulerIdle())return null;
  mounts.set(room,p);
  mountedWorlds.set(world,p);
  mountedLeases.set(p,lease);
  return writer;
}
/** One actual new #711 native Room and World, prior to any peer, ordinary
 * cold projection or step. This is a storage/world alias, not a live
 * writer or an admitted member. The real selected native file owns it. */
export async function bindOriginalOwn711ProvisionalRoom(room:RoomRuntime,world:WorldSim,db:SqliteDb,
    writer:OriginalOrdinaryPlayWriterView,phase:'installing'|'terminal'):Promise<boolean>{
  if(own711PendingMounts.has(writer))return false;
  own711PendingMounts.add(writer);
  try{
    // This new explicit selected operator is the only asynchronous path.
    // Read actual concrete constructors, not caller prototypes or callbacks,
    // without adding an eager World -> Room -> ordinary actions cycle.
    const [{RoomRuntime},{WorldSim}]=await Promise.all([import('./room.ts'),import('../sim/world_sim.ts')]);
    if(phase!=='installing'&&phase!=='terminal'||mounts.has(room)||mountedWorlds.has(world)||own711ProvisionalMounts.has(writer)||
        Object.getPrototypeOf(room)!==RoomRuntime.prototype||Object.getPrototypeOf(world)!==WorldSim.prototype||
        !RoomRuntime.prototype.hasActualOriginalOwn711RoomConstruction.call(room,world,db)||Object.getPrototypeOf(db)!==SqliteDb.prototype||room.id!=='play'||world.roomId!=='play'||
        room.status!==RoomStatus.OPEN||room.db!==db||room.worldSaveHost!==world||room.state.roomId!=='play'||
        room.ownerId!==writer.ownerId||room.requireJoinToken!==true||room.members.size!==0||room.state.players.length!==0||
        world.playerCount!==0||world.physics.bodies.has(writer.ownerId))return false;
    const raw=SqliteDb.prototype.connection.call(db);
    if(!isOriginalOwn711FileWriterPhase(writer,raw,phase,false))return false;
    const p=Object.freeze({room,world,db,raw,writer,state:room.state,flushNativeResidents:()=>{}});
    if(!sameMountedRoom(p)||!isOriginalOwn711FileWriterPhase(writer,raw,phase,false))return false;
    mounts.set(room,p);mountedWorlds.set(world,p);own711ProvisionalMounts.set(writer,p);
    own711MountPrototypes.set(p,Object.freeze({room:RoomRuntime.prototype,world:WorldSim.prototype}));
    return true;
  }catch{return false;}finally{own711PendingMounts.delete(writer);}
}
function realOwn711Mount(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,
    phase:'installing'|'terminal'|'live',inside:boolean){
  const p=own711ProvisionalMounts.get(writer),prototypes=p&&own711MountPrototypes.get(p);
  return p&&prototypes&&p.raw===raw&&mounts.get(p.room)===p&&mountedWorlds.get(p.world)===p&&
    Object.getPrototypeOf(p.room)===prototypes.room&&Object.getPrototypeOf(p.world)===prototypes.world&&
    prototypes.room.hasActualOriginalOwn711RoomConstruction.call(p.room,p.world,p.db)&&Object.getPrototypeOf(p.db)===SqliteDb.prototype&&sameMountedRoom(p)&&p.room.status===RoomStatus.OPEN&&
    isOriginalOwn711FileWriterPhase(writer,raw,phase,inside)?p:null;
}
export function isActualOriginalOwn711MountedRoomPrototype(room:RoomRuntime,world:WorldSim,raw:SqlConnection):boolean{
  try{
    const p=mounts.get(room),prototypes=p&&own711MountPrototypes.get(p);
    return !!p&&!!prototypes&&p.raw===raw&&p.world===world&&mountedWorlds.get(world)===p&&
      Object.getPrototypeOf(room)===prototypes.room&&Object.getPrototypeOf(world)===prototypes.world&&
      prototypes.room.hasActualOriginalOwn711RoomConstruction.call(room,world,p.db)&&sameMountedRoom(p);
  }catch{return false;}
}
/** The driver can observe only the actual lexical selected mount; it
 * cannot create this alias using a callback or a second room/world. */
export function isActualOriginalOwn711NativeMount(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,
    phase:'installing'|'terminal'|'live',inside:boolean,seat:'empty'|'offline'|'any'):boolean{
  try{
    const p=realOwn711Mount(writer,raw,phase,inside);
    if(!p)return false;
    if(seat==='empty')return p.room.members.size===0&&p.state.players.length===0&&p.world.playerCount===0&&
      !p.world.physics.bodies.has(writer.ownerId)&&realOwn711Mount(writer,raw,phase,inside)===p;
    if(seat==='offline'){
      const actor=writer.ownerId,member=p.room.members.get(actor),body=p.world.physics.bodies.get(actor),row=p.room.playerState(actor);
      return p.room.members.size===1&&p.state.players.length===1&&p.world.playerCount===1&&member?.userId===actor&&
        member.role===RoomRole.OWNER&&member.connected===false&&body?.id===actor&&row?.id===actor&&
        realOwn711Mount(writer,raw,phase,inside)===p;
    }
    return seat==='any'&&realOwn711Mount(writer,raw,phase,inside)===p;
  }catch{return false;}
}
export function originalOwn711NativeMountedWorld(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,
    phase:'installing'|'terminal'|'live',inside:boolean):WorldSim|null{
  try{return realOwn711Mount(writer,raw,phase,inside)?.world??null;}
  catch{return null;}
}
export function originalOwn711NativeMountedRoom(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,
    phase:'installing'|'terminal'|'live',inside:boolean):RoomRuntime|null{
  try{return realOwn711Mount(writer,raw,phase,inside)?.room??null;}
  catch{return null;}
}
/** Publish only the same provisional real selected mount after the native
 * live marker's confirmed commit. Neither the old ordinary mount nor the
 * caller can install a replacement room/world or a second writer. */
export function finishOriginalOwn711PlayWriterRoom(room:RoomRuntime,
    lease:OriginalOrdinaryPlayWriterLease):OriginalOrdinaryPlayWriterView|null{
  try{
    const p=mounts.get(room);
    if(!p||mountedLeases.has(p)||own711ProvisionalMounts.get(p.writer)!==p||
        pinOriginalOrdinaryWriter(lease,p.db,p.raw,'play')!==p.writer||
        !isOriginalOwn711SelectedWriter(p.writer,p.raw,'idle')||
        !isActualOriginalOwn711NativeMount(p.writer,p.raw,'live',false,'any'))return null;
    mountedLeases.set(p,lease);return p.writer;
  }catch{return null;}
}
/** Legacy unselected Room unchanged. This cheap frame stop is never a write
 * lease or substitute for the full native current(Raw,phase) before effects. */
export function originalOrdinaryPlayFrameMayAdvance(room:RoomRuntime):boolean{
  const p=mounts.get(room);
  return p===undefined||sameMountedRoom(p)&&p.writer.schedulerIdle();
}
/** A server-only storage read for the future selected connection composer,
 * never an actor or action pin. Keep the true opaque lease in this registry. */
export function pinOriginalOrdinaryPlayMountedWriter(room:RoomRuntime):OriginalOrdinaryPlayWriterView|null{
  const p=mounts.get(room),lease=p&&mountedLeases.get(p);
  return p&&lease&&sameMountedRoom(p)?pinOriginalOrdinaryWriter(lease,p.db,p.raw,'play'):null;
}

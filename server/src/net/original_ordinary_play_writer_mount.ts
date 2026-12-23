/** The one real normal Play Room for the explicitly selected native writer.
 * This registry neither identifies accounts nor permits actions. */
import { SqliteDb,pinOriginalOrdinaryWriter,type OriginalOrdinaryPlayWriterLease,
  type OriginalOrdinaryPlayWriterView,type SqlConnection } from '../db/driver.sqlite.ts';
import { RoomStatus } from '../db/repo.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type OriginalOrdinaryPlayMount=Readonly<{
  room:RoomRuntime;world:WorldSim;db:SqliteDb;raw:SqlConnection;
  writer:OriginalOrdinaryPlayWriterView;state:RoomRuntime['state'];flushNativeResidents:()=>void;
}>;
const mounts=new WeakMap<object,OriginalOrdinaryPlayMount>();
const mountedLeases=new WeakMap<OriginalOrdinaryPlayMount,OriginalOrdinaryPlayWriterLease>();

export function isOriginalOrdinaryPlayWriterRoom(room:object):boolean{return mounts.has(room);}
export function originalOrdinaryPlayWriterRoom(room:RoomRuntime):OriginalOrdinaryPlayMount|null{
  return mounts.get(room)??null;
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
  if(!writer)return null;
  const p=Object.freeze({room,world,db,raw,writer,state:room.state,flushNativeResidents});
  if(!sameMountedRoom(p)||!writer.schedulerIdle())return null;
  mounts.set(room,p);
  mountedLeases.set(p,lease);
  return writer;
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

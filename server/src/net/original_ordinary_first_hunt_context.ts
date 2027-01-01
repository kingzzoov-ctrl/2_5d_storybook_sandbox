/** Runtime contexts are candidates only until exact selected writer, actual
 * Room/World and native phase are read back. No schema/actor authority may
 * originate from a browser object or from an old-acquisition file. */
import { readOriginalFirstHuntGrowthIdentity,readOriginalMeadowBoboGrowthIdentity,ownsOriginalOwn711FileRoot,readOriginalNodeSqliteNativeTransactionActive,
  type SqlConnection } from '../db/driver.sqlite.ts';
import type { DbLike } from '../db/repo.ts';
import { originalOrdinaryPlayWriterRoom,isActualOriginalOwn711MountedRoomPrototype } from './original_ordinary_play_writer_mount.ts';
import { readOriginalFirstHuntActorTurn } from './original_ordinary_play_actor.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { GrowthStrikeCommand,GrowthReceiptEvidence } from '../../../shared/types/v1_original_first_hunt_growth.ts';
export type GrowthPhase='idle'|'active';
export type GrowthNativeContext=Readonly<{
  raw:SqlConnection;db:DbLike;room:RoomRuntime;world:WorldSim;ownerId:string;
  installation:string;worldGeneration:string;epoch:string;frame:number;nowMs:number;
  mode:'turn'|'install'|'capture'|'restore';actionRef:string|null;
  enlistRollback(fn:()=>boolean):boolean;
  current(phase:GrowthPhase):boolean;
  readStrikeSlot(phase:GrowthPhase):Readonly<{itemId:0|711;revision:number;count:number}>|null;
  invokeBasic(op:GrowthStrikeCommand,carrier?:object):Readonly<{allowed?:boolean;worldRejected?:boolean}>|null;
}>;
export type GrowthStage=Readonly<{kind:'denied'}>|Readonly<{
  kind:'staged';receipt:GrowthReceiptEvidence;verify(phase:GrowthPhase):boolean;
  rollback():boolean;publish():boolean;
}>;
export type GrowthActorTurn=Readonly<{
  room:RoomRuntime;ownerId:string;epoch:string;current(phase:GrowthPhase):boolean;
  readStrikeSlot(phase:GrowthPhase):Readonly<{itemId:0|711;revision:number;count:number}>|null;
  invokeBasic(op:GrowthStrikeCommand,context:GrowthNativeContext,carrier?:object):Readonly<{allowed?:boolean;worldRejected?:boolean}>|null;
}>;
const contexts=new WeakSet<object>();
export type GrowthContextInput=Readonly<{room:RoomRuntime;worldGeneration:string;frame:number;nowMs:number;variant?:'meadow-bobo';
  lane:Readonly<{mode:'turn';proof:object;actionRef:string|null;rollbackers:Array<()=>boolean>}>|Readonly<{mode:'install'}>|Readonly<{mode:'capture'|'restore';proof:object;epoch:string}>}>;
export function withGrowthNativeContext<T>(input:GrowthContextInput,fn:(ctx:GrowthNativeContext)=>T):T{
  const root=originalOrdinaryPlayWriterRoom(input.room),lane=input.lane;
  if(!root||!Number.isSafeInteger(input.nowMs)||input.nowMs<0||
     !Number.isSafeInteger(input.frame)||input.frame<0)throw Error('Actual first-hunt selected mount required');
  const {room,raw,db,world}=root,ownerId=room.ownerId,inside=lane.mode!=='turn',
    nativePhase=lane.mode==='restore'?'terminal':lane.mode==='install'?'installing':'live';
  const identity=input.variant==='meadow-bobo'?readOriginalMeadowBoboGrowthIdentity:readOriginalFirstHuntGrowthIdentity;
  const id=identity(raw,ownerId,nativePhase,inside);
  const turn=lane.mode==='turn'?readOriginalFirstHuntActorTurn(lane.proof,room,'idle'):null;
  if(!id||(lane.mode==='turn'&&!turn)||
     lane.mode!=='turn'&&lane.mode!=='install'&&!ownsOriginalOwn711FileRoot(lane.proof,raw,lane.mode==='capture'?'capture':'resume'))
    throw Error('Actual first-hunt owner turn or drain required');
  let running=true;
  const ctx:GrowthNativeContext=Object.freeze({room,raw,db,world,ownerId,installation:id.installation,
    worldGeneration:input.worldGeneration,frame:input.frame,nowMs:input.nowMs,mode:lane.mode,
    epoch:lane.mode==='turn'?turn!.epoch:lane.mode==='install'?'00000000000000000000000000000000':lane.epoch,actionRef:lane.mode==='turn'?lane.actionRef:null,
    enlistRollback(fn){return lane.mode==='turn'&&typeof fn==='function'&&ctx.current('active')&&
      (lane.rollbackers.push(fn)>0);},
    current(phase){
      try{return running&&world.frame===input.frame&&originalOrdinaryPlayWriterRoom(room)===root&&
        isActualOriginalOwn711MountedRoomPrototype(room,world,raw)&&
        readOriginalNodeSqliteNativeTransactionActive(raw)===(phase==='active')&&
        identity(raw,ownerId,nativePhase,phase==='active')?.installation===id.installation&&
        (lane.mode==='turn'?readOriginalFirstHuntActorTurn(lane.proof,room,phase)===turn:
          phase==='active'&&(lane.mode==='install'||ownsOriginalOwn711FileRoot(lane.proof,raw,lane.mode==='capture'?'capture':'resume')));}
      catch{return false;}
    },
    readStrikeSlot(phase){return ctx.current(phase)&&turn?turn.readStrikeSlot(phase):null;},
    invokeBasic(op,carrier){
      if(lane.mode!=='turn'||op.epoch!==turn?.epoch||!ctx.current('active'))return null;
      return turn.invokeBasic(op,ctx,carrier);
    },
  });
  contexts.add(ctx);
  try{if(!ctx.current(inside?'active':'idle'))throw Error('First-hunt phase changed');return fn(ctx);}
  finally{running=false;contexts.delete(ctx);}
}
export function readGrowthNativeContext(value:unknown,phase:GrowthPhase):GrowthNativeContext|null{
  try{return !!value&&typeof value==='object'&&contexts.has(value)&&(value as GrowthNativeContext).current(phase)?
    value as GrowthNativeContext:null;}catch{return null;}
}

/** Same native asset cut for the separately selected original #711 owner.
 * Mainhand core remains no-grant and count-invariant. The separate selected
 * original-acquisition-v1 mode can use one genuine original starter claim
 * and only the original approved materials and own first sword loop.
 * No public registrar accepts a guessed bag transition. */
import { SqliteDb,isOriginalOwn711SelectedWriter,isOriginalOwn711TerminalRaw,
  ownsOriginalOwn711FileRoot,readOriginalNodeSqliteNativeTransactionActive,readOriginalOwn711MechanicsMode as readOriginalOwn711NativeAssetMode,readOriginalFirstHuntGrowthIdentity,readOriginalMeadowBoboGrowthIdentity,type SqlConnection }
  from '../db/driver.sqlite.ts';
import { observePlayerLedger,ordinaryFinaleTownNativeUsers,PLAYER_LEDGER_VERSION,
  PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY,STARTING_INVENTORY_VERSION,claimStartingInventoryGrant,
  type DbLike,type NativePlayerLedgerWriteObserver } from '../db/repo.ts';
import { originalOrdinaryPlayWriterRoom,originalOrdinaryPlayWriterWorld,isActualOriginalOwn711MountedRoomPrototype } from './original_ordinary_play_writer_mount.ts';
import { readOriginalOwn711SlotImage,readOriginalOwn711GrantAbsence,readOriginalOwn711GrantState,
  readOriginalOwn711SelectedGrantWord,type OriginalOwn711GrantWord,type OriginalOwn711SlotImage } from './original_ordinary_wooden_sword_slot.ts';
import { readGrowthEconOwn711Core } from './original_ordinary_first_hunt_economy.ts';
import { readBoboEconOwn711Core } from './original_ordinary_bobo_economy.ts';
import { draftOriginalOwn711WorkBatch,originalOwn711InitialStarterGoods,originalOwn711LogicalWorkStage,originalOwn711WorkOpOf,
  type OriginalOwn711WorkBatch,type OriginalOwn711WorkBag,type OriginalOwn711WorkOp } from './original_ordinary_wooden_sword_acquisition_rules.ts';
import { isOriginalOwn711AcquireReceipt,type OriginalOwn711AcquireAct,type OriginalOwn711AcquireReceipt } from '../../../shared/types/v1_original_own_711_acquisition.ts';
import type { ActionPayload,RoomRuntime } from './room.ts';
import type { OriginalOwn711WorldActionPlan,OriginalOwn711WorldOffer,WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type Kind='initial'|'steady'|'terminal';
type Mount=NonNullable<ReturnType<typeof originalOrdinaryPlayWriterRoom>>;
type Bag=Readonly<{counts:ReadonlyMap<number,number>;total:number}>;
type Hot=Bag&Readonly<{initialEmpty:boolean;current(phase:Phase):boolean}>;
type Cold=Bag&Readonly<{raw:string;kind:'uninitialized'|'canonical-empty'|'canonical-positive'}>;
type Grant=OriginalOwn711GrantWord;
type WorkKind='starter'|'change';

/** The World accepts the WeakMap-registered object, never this shape alone.
 * No mutable snapshot map, write lease or count-changing action is exposed. */
export type Own711AssetCheckpoint=Readonly<{
  kind:Kind|WorkKind;
  observeSavedLedger:NativePlayerLedgerWriteObserver;
  append():void;
  confirm():void;
}>;
type State='ready'|'observed'|'appended'|'confirmed'|'rejected';
type Scope=Readonly<{
  root:Mount;actor:string;kind:Kind;hot:Hot;expected:Bag;oldCold:Cold;
  oldSlot:OriginalOwn711SlotImage;token:object|null;
  sameBody():boolean;
  currentBody(phase:Phase):boolean;
  grant:Grant;
}>;
type Entry={
  scope:Scope;state:State;afterCold:Cold|null;participant:Own711AssetCheckpoint;
  proof:object;oldCount:number;afterCount:number;
};
const checkpoints=new WeakMap<object,Entry>();
const countProofs=new WeakMap<object,Entry>();
const ownedPending=new WeakMap<RoomRuntime,Entry>();

const index=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
function copyBag(image:Bag):Bag|null{
  if(!index(image.total)||!(image.counts instanceof Map))return null;
  const counts=new Map<number,number>();
  let total=0;
  for(const [id,n] of image.counts){
    if(!index(id)||id===0||!index(n)||n===0||n>Number.MAX_SAFE_INTEGER-total)return null;
    counts.set(id,n);total+=n;
  }
  return total===image.total?Object.freeze({counts,total}):null;
}
function sameBag(a:Bag,b:Bag):boolean{
  return a.total===b.total&&a.counts.size===b.counts.size&&[...a.counts].every(([id,n])=>b.counts.get(id)===n);
}
const countOf=(b:Bag)=>b.counts.get(711)??0;
const sameCold=(a:Cold,b:Cold)=>a.kind===b.kind&&a.raw===b.raw&&sameBag(a,b);
/** The actual observePlayerLedger canonical label already requires the old
 * real serializer to reproduce these exact bytes. Check only the two native
 * codec fields: no quest/witness/diary/storage child can enter a fresh file. */
function actualEmptyCodec(c:Cold):boolean{
  if(c.kind!=='canonical-empty'||c.total!==0||c.counts.size!==0)return false;
  try{
    const fields=JSON.parse(c.raw) as Record<string,unknown>;
    return !!fields&&Object.getPrototypeOf(fields)===Object.prototype&&Object.keys(fields).length===2&&
      Object.hasOwn(fields,PLAYER_LEDGER_VERSION_KEY)&&Object.hasOwn(fields,PLAYER_LEDGER_TOTAL_KEY)&&
      fields[PLAYER_LEDGER_VERSION_KEY]===PLAYER_LEDGER_VERSION&&fields[PLAYER_LEDGER_TOTAL_KEY]===0;
  }catch{return false;}
}
function actualRaw(root:Mount,actor:string,phase:Phase,terminal=false):boolean{
  try{
    const {room,world,raw,db,writer,state}=root,inside=phase==='active';
    if(originalOrdinaryPlayWriterRoom(room)!==root||originalOrdinaryPlayWriterWorld(world)!==root||
       room.worldSaveHost!==world||room.db!==db||room.state!==state||room.id!=='play'||
       world.roomId!=='play'||state.roomId!=='play'||writer.ownerId!==actor||
       Object.getPrototypeOf(db)!==SqliteDb.prototype||db.connection!==SqliteDb.prototype.connection||
       db.get!==SqliteDb.prototype.get||db.select!==SqliteDb.prototype.select||db.update!==SqliteDb.prototype.update||
       db.insert!==SqliteDb.prototype.insert||db.delete!==SqliteDb.prototype.delete||db.exec!==SqliteDb.prototype.exec||
       db.transaction!==SqliteDb.prototype.transaction||SqliteDb.prototype.connection.call(db)!==raw||
       readOriginalNodeSqliteNativeTransactionActive(raw)!==inside||raw.isTransactionActive?.()!==inside)return false;
    const current=()=>terminal?isOriginalOwn711TerminalRaw(raw,actor,inside):isOriginalOwn711SelectedWriter(writer,raw,phase);
    if(!current())return false;
    // This existing pure base-users schema predicate grants no diary or
    // other gameplay rights. It proves the actual original users table,
    // its old autoindex/sole old room audit trigger and absence of shadows.
    const file=raw.all('PRAGMA database_list',[]).find(row=>row.name==='main')?.file;
    return typeof file==='string'&&file!==''&&file===writer.mainFile&&ordinaryFinaleTownNativeUsers(raw,file,inside)&&current();
  }catch{return false;}
}
function readCold(root:Mount,actor:string,phase:Phase,terminal=false):Cold|null{
  try{
    const {raw,db}=root;
    if(!actualRaw(root,actor,phase,terminal))return null;
    const first=raw.all('SELECT id,inventory_json FROM main.users LIMIT 2',[]),row=first[0];
    if(first.length!==1||!row||row.id!==actor||typeof row.inventory_json!=='string')return null;
    const read=observePlayerLedger(db,actor);
    let bag:Bag|null=null;
    if(read.kind==='uninitialized'&&row.inventory_json==='{}')bag=Object.freeze({counts:new Map<number,number>(),total:0});
    else if((read.kind==='canonical-positive'||read.kind==='canonical-empty')&&!read.ledger.drift)
      bag=copyBag(read.ledger);
    else return null;
    const later=raw.all('SELECT id,inventory_json FROM main.users LIMIT 2',[]);
    if(!bag||later.length!==1||later[0]?.id!==actor||later[0].inventory_json!==row.inventory_json||
       !actualRaw(root,actor,phase,terminal))return null;
    return Object.freeze({...bag,raw:row.inventory_json,kind:read.kind});
  }catch{return null;}
}
function slotAt(s:Scope):OriginalOwn711SlotImage|null{
  return readOriginalOwn711SlotImage(s.root.raw,s.actor);
}
function steadyGrant(root:Mount,actor:string,kind:Kind,phase:Phase,terminal=false):Grant|null{
  return kind==='initial'
    ? readOriginalOwn711NativeAssetMode(root.raw,actor,'live',phase==='active')==='mainhand-core'
      ? readOriginalOwn711GrantAbsence(root.raw,actor):null
    : readOriginalOwn711SelectedGrantWord(root.raw,actor,terminal?'terminal':'live',phase==='active');
}
function grantAt(s:Scope,phase:Phase,terminal=false):boolean{
  return steadyGrant(s.root,s.actor,s.kind,phase,terminal)===s.grant;
}
/** A genuine acquisition steady or terminal bag still needs its actual
 * matching World owned-ground presence. Old core absence never borrows it. */
function steadyLogicalGround(s:Scope,phase:Phase):boolean{
  if(!s.grant.startsWith('owned-v3:'))return true;
  const ports=workPorts(s.root);
  if(!ports)return false;
  const read=(which:'absent'|'dropped')=>ports.world.isActualOriginalOwn711WorldGround(s.root.raw,s.actor,phase,which);
  const absent=read('absent'),dropped=read('dropped');
  const within=s.root.raw,inside=phase==='active',nativePhase=s.kind==='terminal'&&phase==='idle'?'terminal':'live';
  const bobo=readOriginalMeadowBoboGrowthIdentity(within,s.actor,nativePhase,inside);
  const growth=readOriginalFirstHuntGrowthIdentity(within,s.actor,nativePhase,inside);
  const core=bobo?readBoboEconOwn711Core(within,s.actor,bobo.installation,s.expected):
    growth?readGrowthEconOwn711Core(within,s.actor,growth.installation,s.expected):s.expected;
  return absent!==dropped&&core!==null&&originalOwn711LogicalWorkStage(core,dropped?1:0)!==null&&
    read(dropped?'dropped':'absent')&&!read(dropped?'absent':'dropped');
}
function phaseAt(e:Entry,phase:Phase,checkSlot=true):boolean{
  const s=e.scope;
  if(e.state==='confirmed'||e.state==='rejected')return false;
  // Terminal is staged and appended in the real already-active capture
  // cut. Only positive terminal idle marker after that cut can confirm.
  if(s.kind==='terminal'&&phase==='idle'){
    if(e.state!=='appended'||!s.sameBody()||!s.hot.current('idle')||!actualRaw(s.root,s.actor,'idle',true)||!grantAt(s,'idle',true)||!steadyLogicalGround(s,'idle'))return false;
    const c=readCold(s.root,s.actor,'idle',true),hot=copyBag(s.hot);
    return !!c&&!!e.afterCold&&sameCold(c,e.afterCold)&&!!hot&&sameBag(hot,s.expected)&&
      slotAt(s)?.word===s.oldSlot.word&&
      s.sameBody()&&s.hot.current('idle')&&actualRaw(s.root,s.actor,'idle',true);
  }
  if(!s.currentBody(phase)||!actualRaw(s.root,s.actor,phase)||!grantAt(s,phase)||
     (s.kind==='terminal'&&(!s.token||!ownsOriginalOwn711FileRoot(s.token,s.root.raw,'capture'))))return false;
  const hot=copyBag(s.hot);
  if(!hot||!sameBag(hot,s.expected)||(checkSlot&&slotAt(s)?.word!==s.oldSlot.word))return false;
  // Before the old native users row observer, inspect the original cold
  // base. The actual observer only arrives after the old row was written.
  const cold=readCold(s.root,s.actor,phase);
  const expectedCold=e.state==='ready'?s.oldCold:e.afterCold;
  return !!cold&&!!expectedCold&&sameCold(cold,expectedCold)&&s.currentBody(phase)&&
    actualRaw(s.root,s.actor,phase)&&grantAt(s,phase)&&steadyLogicalGround(s,phase);
}
export function isActualOriginalOwn711AssetCheckpoint(checkpoint:Own711AssetCheckpoint,
    world:WorldSim,db:DbLike,roomId:string,phase:Phase):boolean{
  try{
    const work=workCheckpoints.get(checkpoint);
    if(work)return ownedWork.get(work.root.room)===work&&work.checkpoint===checkpoint&&work.root.world===world&&
      work.root.db===db&&roomId==='play'&&workCurrent(work,phase);
    const entry=checkpoints.get(checkpoint);
    return !!entry&&ownedPending.get(entry.scope.root.room)===entry&&entry.participant===checkpoint&&entry.scope.root.world===world&&
      entry.scope.root.db===db&&roomId==='play'&&phaseAt(entry,phase);
  }catch{return false;}
}
/** Read-only active proof used by the private CMB slot CAS. Only the
 * existing unchanged native asset cut or an exact actual accepted original
 * acquisition with its true AC and stored physical proof can qualify. */
export function isActualOriginalOwn711BagChangeProof(proof:object,room:RoomRuntime,raw:SqlConnection,
    actor:string,beforeCount:number,afterCount:number):boolean{
  try{
    const work=workProofs.get(proof);
    if(work)return work.kind==='change'&&ownedWork.get(room)===work&&work.root.room===room&&work.root.raw===raw&&
      work.actor===actor&&work.state==='observed'&&countOf(work.before)===beforeCount&&countOf(work.after)===afterCount&&
      workCurrent(work,'active',false)&&workPhysical(work,'active','stored');
    const e=countProofs.get(proof);
    return !!e&&ownedPending.get(room)===e&&e.scope.root.room===room&&e.scope.root.raw===raw&&e.scope.actor===actor&&
      e.oldCount===beforeCount&&e.afterCount===afterCount&&e.state==='observed'&&
      // The CMB stage independently pins the old and new strict slot. This
      // bag proof stays about the same whole bag/native root across its CAS.
      phaseAt(e,'active',false);
  }catch{return false;}
}
function build(s:Scope):Own711AssetCheckpoint{
  const proof=Object.freeze({});
  let entry:Entry;
  const fail=(message:string):never=>{
    entry.state='rejected';
    // A partly observed native cut or lost readback must stop the whole
    // selected writer, not permit another frame/repair/save over it.
    s.root.writer.holdUnknown();
    throw Error(message);
  };
  const checkpoint:Own711AssetCheckpoint=Object.freeze({
    kind:s.kind,
    observeSavedLedger(actor,source,dropped){
      if(entry.state!=='ready'||actor!==s.actor||dropped!==0||
         !s.currentBody('active')||!actualRaw(s.root,s.actor,'active')||!grantAt(s,'active')||
         (s.kind==='terminal'&&(!s.token||!ownsOriginalOwn711FileRoot(s.token,s.root.raw,'capture'))))
        fail('Original selected #711 users-row receipt is not its actual native root');
      const written=copyBag(source),after=readCold(s.root,s.actor,'active');
      if(!written||!after||after.kind==='uninitialized'||!sameBag(written,s.expected)||
         !sameBag(after,s.expected)||(s.kind==='initial'?!actualEmptyCodec(after):!sameCold(after,s.oldCold))||
         slotAt(s)?.word!==s.oldSlot.word||
         countOf(after)!==entry.afterCount||!s.currentBody('active')||!grantAt(s,'active')||!steadyLogicalGround(s,'active'))
        fail('Original selected #711 full native saved bag was not confirmed');
      entry.afterCold=after;
      entry.state='observed';
      if(!phaseAt(entry,'active'))fail('Original selected #711 native saved bag lost its owner/root');
    },
    append(){
      if(entry.state!=='observed'||!isActualOriginalOwn711BagChangeProof(proof,s.root.room,s.root.raw,s.actor,
          entry.oldCount,entry.afterCount)||entry.oldCount!==entry.afterCount||
         slotAt(s)?.word!==s.oldSlot.word)
        fail('Original selected #711 slot count or native saved bag is unconfirmed');
      // Existing slot is already right. This is strictly a no-DML append
      // for the genuine initial-empty/steady/terminal cut. No fake CMB revision,
      // grant or re-equip. Actual accepted equip/unequip has its own native
      // slot transaction. Count-changing source is intentionally not opened.
      entry.state='appended';
      if(!phaseAt(entry,'active'))fail('Original selected #711 unchanged slot cut lost its native proof');
    },
    confirm(){
      if(entry.state!=='appended'||!phaseAt(entry,'idle'))
        fail('Original selected #711 committed native bag/slot is unconfirmed');
      entry.state='confirmed';
      countProofs.delete(proof);
      if(ownedPending.get(s.root.room)===entry)ownedPending.delete(s.root.room);
    }
  });
  entry={scope:s,state:'ready',afterCold:null,participant:checkpoint,proof,
    oldCount:s.oldSlot.count,afterCount:countOf(s.expected)};
  checkpoints.set(checkpoint,entry);
  countProofs.set(proof,entry);
  ownedPending.set(s.root.room,entry);
  return checkpoint;
}
function prepare(room:RoomRuntime,actor:string,kind:Kind,token:object|null):Own711AssetCheckpoint|null{
  try{
    const root=originalOrdinaryPlayWriterRoom(room),phase:Phase=kind==='terminal'?'active':'idle';
    if(!root||root.room!==room||ownedPending.has(room)||ownedWork.has(room)||!actualRaw(root,actor,phase)||
       (kind==='terminal'&&(!token||!ownsOriginalOwn711FileRoot(token,root.raw,'capture'))))return null;
    const {world,state,raw,writer}=root;
    const member=room.members.get(actor),physics=world.physics,body=physics.bodies.get(actor);
    const frame=world.frame,tick=state.meta.tick;
    if(room.members.size!==1||world.playerCount!==1||!member||member.userId!==actor||
       !body||body.id!==actor||!index(frame)||!index(tick)||
       ![body.x,body.y,body.z].every(Number.isFinite))return null;
    const connected=member.connected;
    if(kind!=='terminal'&&!connected)return null;
    const pose=Object.freeze({x:body.x,y:body.y,z:body.z});
    const prototype=Object.getPrototypeOf(room) as RoomRuntime|null;
    const pinHot=room.pinOriginalOwn711HotBag,pinTerminalHot=room.pinOriginalOwn711TerminalHotBag;
    const sameHotMethod=()=>!!prototype&&Object.getPrototypeOf(room)===prototype&&
      typeof pinHot==='function'&&prototype.pinOriginalOwn711HotBag===pinHot&&room.pinOriginalOwn711HotBag===pinHot&&
      typeof pinTerminalHot==='function'&&prototype.pinOriginalOwn711TerminalHotBag===pinTerminalHot&&
      room.pinOriginalOwn711TerminalHotBag===pinTerminalHot;
    if(!sameHotMethod())return null;
    const hot=kind==='terminal'&&token?pinTerminalHot.call(room,actor,token):pinHot.call(room,actor);
    const expected=hot&&copyBag(hot);
    // The actual Room initialEmpty pin retains its real pending accepted
    // physical owner view for both native phases. It is not a caller flag.
    // This World-dependent leaf must not runtime-import the actor/Room/WS
    // graph (the old action table has an eager handler initializer).
    if(!hot||!expected||(kind==='initial'&&!hot.initialEmpty))return null;
    const sameBody=()=>{
      try{
        return sameHotMethod()&&room.members.size===1&&room.members.get(actor)===member&&member.userId===actor&&member.connected===connected&&
          world.playerCount===1&&world.physics===physics&&physics.bodies.get(actor)===body&&body.id===actor&&
          world.frame===frame&&state.meta.tick===tick&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z;
      }catch{return false;}
    };
    const currentBody=(p:Phase)=>{
      try{
        return sameBody()&&hot.current(p)&&actualRaw(root,actor,p)&&
          (!token||ownsOriginalOwn711FileRoot(token,raw,'capture'));
      }catch{return false;}
    };
    const cold=readCold(root,actor,phase),oldSlot=readOriginalOwn711SlotImage(raw,actor),grant=steadyGrant(root,actor,kind,phase);
    if(!currentBody(phase)||!cold||!oldSlot||!grant||countOf(expected)!==oldSlot.count)return null;
    if(kind==='initial'){
      if(!hot.initialEmpty||cold.kind!=='uninitialized'||cold.total!==0||expected.total!==0||
         !sameBag(cold,expected)||oldSlot.count!==0||oldSlot.itemId!==0||oldSlot.revision!==0||oldSlot.receipt!==null)return null;
    }else if(cold.kind==='uninitialized'||!sameBag(cold,expected))return null;
    const latestGrant=steadyGrant(root,actor,kind,phase);
    if(!currentBody(phase)||latestGrant!==grant||
       readOriginalOwn711SlotImage(raw,actor)?.word!==oldSlot.word)return null;
    const scope:Scope=Object.freeze({root,actor,kind,hot,expected,oldCold:cold,oldSlot,token,sameBody,currentBody,grant});
    const result=build(scope),entry=checkpoints.get(result);
    if(!entry||!phaseAt(entry,phase)){
      if(entry)entry.state='rejected';
      writer.holdUnknown();
      return null;
    }
    return result;
  }catch{return null;}
}
/** Initial true empty selected owner after its genuine accepted join and
 * before WELCOME only. Original grant must positively be absent. No
 * starter is given here, nor may an old uninitialized file be repaired. */
export function prepareOriginalOwn711InitialAssetCheckpoint(room:RoomRuntime,actor:string):Own711AssetCheckpoint|null{
  return prepare(room,actor,'initial',null);
}
/** Actual idle selected owner, unchanged full native bag. A discrepancy is
 * not a known loss; never auto-clear or invent a count-change receipt. */
export function prepareOriginalOwn711SteadyAssetCheckpoint(room:RoomRuntime,actor:string):Own711AssetCheckpoint|null{
  return prepare(room,actor,'steady',null);
}
/** Actual active selected final file cut, not an old generic close marker.
 * Host must positively confirm after its own terminal COMMIT before retire. */
export function prepareOriginalOwn711TerminalAssetCheckpoint(room:RoomRuntime,actor:string,token:object):Own711AssetCheckpoint|null{
  return prepare(room,actor,'terminal',token);
}

/* Original acquisition is a new opted mode on the same isolated selected
 * native file type. No change in ordinary actor or mainhand-core behavior. */
type WorkAct=ActionPayload&OriginalOwn711AcquireAct;
type WorkState='ready'|'checking-ac'|'begun'|'observed'|'appended'|'publishing'|'confirmed'|'refused'|'rejected';
type WorkSeat=Readonly<{permit:object;capacity:number;target:OriginalOwn711WorldOffer;current(phase:Phase):boolean}>;
type WorkRoom=RoomRuntime&{
  pinOriginalOwn711AcquisitionSeat(actor:string,input:WorkAct):WorkSeat|null;
  isActualOriginalOwn711StarterPermit(raw:SqlConnection,actor:string,permit:object,phase:Phase,capacity:number,grantedAt:number):boolean;
  stageOriginalOwn711AcquisitionAc(permit:object,op:WorkAct,proof:object,phase:'active'):boolean|null;
  stageOriginalOwn711AcquisitionSlot(permit:object,evidence:Readonly<{proof:object;beforeCount:number;afterCount:number}>):OriginalOwn711SlotImage|null;
  publishOriginalOwn711AcquisitionBag(permit:object,proof:object):boolean;
  publishOriginalOwn711StarterBag(permit:object,proof:object):boolean;
};
type WorkWorld=WorldSim&{
  prepareOriginalOwn711WorldAction(actor:string,permit:object,request:WorkAct,target:OriginalOwn711WorldOffer):OriginalOwn711WorldActionPlan|null;
  isActualOriginalOwn711WorldAction(plan:OriginalOwn711WorldActionPlan,actor:string,permit:object,request:WorkAct,
    phase:Phase,stage:'before'|'applied'|'stored'):boolean;
  isActualOriginalOwn711WorldGround(raw:SqlConnection,actor:string,phase:Phase,expected:'absent'|'dropped'):boolean;
};
type WorkEntry={
  kind:WorkKind;root:Mount;actor:string;room:WorkRoom;world:WorkWorld;permit:object;capacity:number;hot:Hot;
  frame:number;tick:number;grantedAt:number|null;
  request:WorkAct|null;op:OriginalOwn711WorkOp|null;plan:OriginalOwn711WorldActionPlan|null;
  batch:OriginalOwn711WorkBatch|null;seat(phase:Phase):boolean;
  before:Cold;after:Bag;slotBefore:OriginalOwn711SlotImage;slotAfter:OriginalOwn711SlotImage|null;
  grantBefore:Grant;grantAfter:Grant|null;coldAfter:Cold|null;state:WorkState;
  checkpoint:Own711AssetCheckpoint;proof:object;receipt:OriginalOwn711AcquireReceipt|null;
};
const workCheckpoints=new WeakMap<object,WorkEntry>();
const workProofs=new WeakMap<object,WorkEntry>();
const ownedWork=new WeakMap<RoomRuntime,WorkEntry>();
const workRoomMethods=['pinOriginalOwn711AcquisitionSeat','isActualOriginalOwn711StarterPermit',
  'stageOriginalOwn711AcquisitionAc','stageOriginalOwn711AcquisitionSlot',
  'publishOriginalOwn711AcquisitionBag','publishOriginalOwn711StarterBag','pinOriginalOwn711HotBag','playerState'] as const;
const workWorldMethods=['prepareOriginalOwn711WorldAction','isActualOriginalOwn711WorldAction',
  'isActualOriginalOwn711WorldGround'] as const;
function exactMethods<T extends object>(o:T,keys:readonly (keyof T)[]):boolean{
  const proto=Object.getPrototypeOf(o) as T|null;
  return !!proto&&keys.every(k=>typeof proto[k]==='function'&&o[k]===proto[k]);
}
function workPorts(root:Mount):Readonly<{room:WorkRoom;world:WorkWorld}>|null{
  const room=root.room as WorkRoom,world=root.world as WorkWorld;
  return isActualOriginalOwn711MountedRoomPrototype(room,world,root.raw)&&
    exactMethods(room,workRoomMethods)&&exactMethods(world,workWorldMethods)?{room,world}:null;
}
function acquisitionMode(root:Mount,actor:string,phase:Phase):boolean{
  return readOriginalOwn711NativeAssetMode(root.raw,actor,'live',phase==='active')==='original-acquisition-v1';
}
function noStoryCodec(cold:Cold,after:Bag):boolean{
  if(cold.kind!=='canonical-positive'||!sameBag(cold,after))return false;
  try{
    const fields=JSON.parse(cold.raw) as Record<string,unknown>;
    return !!fields&&Object.getPrototypeOf(fields)===Object.prototype&&Object.keys(fields).length===after.counts.size+2&&
      Object.hasOwn(fields,PLAYER_LEDGER_VERSION_KEY)&&Object.hasOwn(fields,PLAYER_LEDGER_TOTAL_KEY)&&
      fields[PLAYER_LEDGER_VERSION_KEY]===PLAYER_LEDGER_VERSION&&fields[PLAYER_LEDGER_TOTAL_KEY]===after.total&&
      [...after.counts].every(([id,n])=>Object.hasOwn(fields,String(id))&&fields[String(id)]===n);
  }catch{return false;}
}
function workPhysical(e:WorkEntry,phase:Phase,stage:'before'|'applied'|'stored'):boolean{
  try{
    if(e.kind==='starter')return e.request===null&&e.plan===null&&
      e.world.isActualOriginalOwn711WorldGround(e.root.raw,e.actor,phase,'absent');
    return e.plan!==null&&e.request!==null&&
      e.world.isActualOriginalOwn711WorldAction(e.plan,e.actor,e.permit,e.request,phase,stage);
  }catch{return false;}
}
function workOwner(e:WorkEntry,phase:Phase):boolean{
  try{
    const ports=workPorts(e.root);
    return ownedWork.get(e.room)===e&&!!ports&&ports.room===e.room&&ports.world===e.world&&
      e.root.world.frame===e.frame&&e.root.state.meta.tick===e.tick&&e.seat(phase)&&e.hot.current(phase)&&actualRaw(e.root,e.actor,phase)&&
      acquisitionMode(e.root,e.actor,phase)&&e.seat(phase);
  }catch{return false;}
}
function workGrant(e:WorkEntry,phase:Phase,after:boolean):boolean{
  const raw=e.root.raw;
  if(e.kind==='starter'&&!after)return readOriginalOwn711GrantState(raw,e.actor)?.word===e.grantBefore;
  const word=readOriginalOwn711SelectedGrantWord(raw,e.actor,'live',phase==='active');
  return word!==null&&word===(after?e.grantAfter:e.grantBefore);
}
function workCurrent(e:WorkEntry,phase:Phase,checkSlot=true):boolean{
  try{
    if(e.state==='refused'||e.state==='confirmed'||e.state==='rejected'||!workOwner(e,phase))return false;
    let c:Cold|null,slot:OriginalOwn711SlotImage;
    switch(e.state){
      case 'ready':case 'checking-ac':
        if(e.state==='checking-ac'&&phase!=='active'||!workPhysical(e,phase,'before'))return false;
        c=e.before;slot=e.slotBefore;break;
      case 'begun':
        if(phase!=='active'||(!workPhysical(e,phase,'before')&&!workPhysical(e,phase,'applied')))return false;
        c=e.before;slot=e.slotBefore;break;
      case 'observed':
        if(phase!=='active'||(!workPhysical(e,phase,'applied')&&!workPhysical(e,phase,'stored')))return false;
        c=e.coldAfter;slot=e.slotBefore;break;
      case 'appended':case 'publishing':
        if(e.state==='publishing'&&phase!=='idle'||!e.slotAfter||!workPhysical(e,phase,'stored'))return false;
        c=e.coldAfter;slot=e.slotAfter;break;
      default:return false;
    }
    const raw=readCold(e.root,e.actor,phase),post=e.state==='appended'||e.state==='publishing';
    return !!raw&&!!c&&sameCold(raw,c)&&workGrant(e,phase,post)&&
      (!checkSlot||readOriginalOwn711SlotImage(e.root.raw,e.actor)?.word===slot.word)&&
      workOwner(e,phase);
  }catch{return false;}
}
function workFail(e:WorkEntry,message:string):never{
  e.state='rejected';
  e.root.writer.holdUnknown();
  throw Error(message);
}
function workRelease(e:WorkEntry):void{
  workProofs.delete(e.proof);
  if(ownedWork.get(e.room)===e)ownedWork.delete(e.room);
}
function presentation(image:Bag):OriginalOwn711WorkBag{
  return Object.freeze({counts:new Map(image.counts),total:image.total});
}
/** Read a proposed whole ledger only for the actual compound native save.
 * The caller obtains a copy; substitution or later mutation cannot change
 * the registered after image compared against the actual write observer. */
export function readOriginalOwn711AcquisitionDraft(checkpoint:Own711AssetCheckpoint,room:RoomRuntime,actor:string,
    phase:Phase):OriginalOwn711WorkBag|null{
  const e=workCheckpoints.get(checkpoint);
  return e&&e.room===room&&e.actor===actor&&workCurrent(e,phase)?presentation(e.after):null;
}
type WorkProof=Readonly<{
  kind:WorkKind;actor:string;before:OriginalOwn711WorkBag;after:OriginalOwn711WorkBag;capacity:number;
  op:OriginalOwn711WorkOp|null;ops:OriginalOwn711WorkBatch['ops'];source:OriginalOwn711WorkBatch['source'];
}>;
/** Only the real concrete Room synchronous AC and committed publication
 * callbacks receive this exact one-use proof. No public method can register
 * a proof or promote a copied plan. The original bag remains warm until
 * after the same physical + users + slot + original grant root commits. */
export function readOriginalOwn711AcquisitionBagProof(proof:object,room:RoomRuntime,raw:SqlConnection,
    permit:object,phase:Phase,stage:'ac'|'publish'):WorkProof|null{
  const e=workProofs.get(proof);
  if(!e||e.room!==room||e.root.raw!==raw||e.permit!==permit||
     (stage==='ac'?(phase!=='active'||e.kind!=='change'||e.state!=='checking-ac'):
       (stage!=='publish'||phase!=='idle'||e.state!=='publishing'))||!workCurrent(e,phase))return null;
  // Copies cannot write a bag or affect the private reference.
  return Object.freeze({kind:e.kind,actor:e.actor,before:presentation(e.before),after:presentation(e.after),capacity:e.capacity,
    op:e.op,ops:e.batch?.ops??Object.freeze([]),source:e.batch?.source??null});
}
export type OriginalOwn711WorkStart=
  |Readonly<{kind:'ready';actor:string;permit:object;plan:OriginalOwn711WorldActionPlan;request:WorkAct}>
  |Readonly<{kind:'refused'}>;
/** The actual World native save root invokes this before the original
 * physical mutation or users write. The old Room AC must be the only
 * real check; its allowance here is not a committed result. World still
 * independently verifies and applies its lexical original plan. */
export function beginOriginalOwn711AssetWork(checkpoint:Own711AssetCheckpoint,world:WorldSim,db:DbLike,
    roomId:string):OriginalOwn711WorkStart|null{
  const e=workCheckpoints.get(checkpoint);
  if(!e||e.kind!=='change'||e.root.world!==world||e.root.db!==db||roomId!=='play'||e.state!=='ready'||
     !e.request||!e.plan||!e.op||!workCurrent(e,'active'))return null;
  e.state='checking-ac';
  let allowed:boolean|null=null;
  try{allowed=e.room.stageOriginalOwn711AcquisitionAc(e.permit,e.request,e.proof,'active');}
  catch{return workFail(e,'Original #711 actual AC outcome unknown');}
  if(!workCurrent(e,'active')||(allowed!==true&&allowed!==false))
    return workFail(e,'Original #711 actual AC outcome or native before cut unknown');
  if(allowed===false){e.state='refused';return Object.freeze({kind:'refused'});}
  e.state='begun';
  return Object.freeze({kind:'ready',actor:e.actor,permit:e.permit,plan:e.plan,request:e.request});
}
/** Only a positively denied real AC that never touched the world or SQL
 * can settle as no-run. The later idle root must still be the old exact
 * bag, slot, original grant and world plan. Unknown never retries. */
export function takeOriginalOwn711WorkRefusal(checkpoint:Own711AssetCheckpoint,room:RoomRuntime,actor:string):boolean{
  const e=workCheckpoints.get(checkpoint);
  if(!e||e.room!==room||e.actor!==actor||e.state!=='refused')return false;
  const raw=readCold(e.root,e.actor,'idle');
  if(!workOwner(e,'idle')||!raw||!sameCold(raw,e.before)||!workGrant(e,'idle',false)||
     !workPhysical(e,'idle','before')||readOriginalOwn711SlotImage(e.root.raw,e.actor)?.word!==e.slotBefore.word){
    e.state='rejected';e.root.writer.holdUnknown();return false;
  }
  e.state='confirmed';workRelease(e);return true;
}
/** After an attempted native save that did not positively report the
 * original completion, hold all selected writes. Never repair the world,
 * reverse a debit, replay a pickup or issue another blade by inference. */
export function holdOriginalOwn711WorkCheckpoint(checkpoint:Own711AssetCheckpoint,room:RoomRuntime,actor:string):void{
  const e=workCheckpoints.get(checkpoint);
  if(e?.room===room&&e.actor===actor&&ownedWork.get(room)===e&&e.state!=='confirmed'){
    e.state='rejected';e.root.writer.holdUnknown();
  }
}

function storeWorkStarterGrant(e:WorkEntry):Grant{
  const {raw,db}=e.root;
  const schema=()=>raw.get('PRAGMA main.schema_version',[])?.schema_version;
  const temp=()=>raw.get("SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN "+
    "('user_starting_inventory','schema_migrations') OR tbl_name COLLATE NOCASE IN "+
    "('user_starting_inventory','schema_migrations') LIMIT 1",[])===undefined;
  const version=schema(),at=e.grantedAt;
  if(e.kind!=='starter'||e.grantBefore!=='empty-v3'||!index(at)||!index(version)||!temp()||
     !workCurrent(e,'active')||e.state!=='observed')
    return workFail(e,'Original #711 exact first starter grant preimage is not current');
  // Native v3 must already be the exact empty original schema; the old
  // helper only re-observes its idempotent CREATE IF NOT EXISTS and inserts
  // its single real row. Never install/repair a missing or corrupt grant here.
  let claimed=false;
  try{claimed=claimStartingInventoryGrant(db,e.actor,STARTING_INVENTORY_VERSION,at);}
  catch{return workFail(e,'Original #711 old first starter claim outcome unknown');}
  if(!claimed||!temp()||schema()!==version||!workOwner(e,'active'))
    return workFail(e,'Original #711 exact first starter claim not confirmed');
  const state=readOriginalOwn711GrantState(raw,e.actor),word=readOriginalOwn711SelectedGrantWord(raw,e.actor,'live',true);
  if(state?.kind!=='owned-v3'||state.grantedAt!==at||word===null||state.word!==word||
     !workOwner(e,'active'))return workFail(e,'Original #711 old starter grant exact row unreadable');
  return word;
}
function workSlotMatches(e:WorkEntry,image:OriginalOwn711SlotImage|null):image is OriginalOwn711SlotImage{
  const old=e.slotBefore,before=countOf(e.before),after=countOf(e.after);
  return !!image&&old.count===before&&image.count===after&&
    (before===after?image.word===old.word:
      old.revision<Number.MAX_SAFE_INTEGER&&image.revision===old.revision+1&&
      image.itemId===(after===0?0:old.itemId)&&JSON.stringify(image.receipt)===JSON.stringify(old.receipt));
}
function buildWork(seed:Omit<WorkEntry,'checkpoint'|'proof'|'state'|'coldAfter'|'slotAfter'|'grantAfter'|'receipt'>):Own711AssetCheckpoint{
  let e:WorkEntry;
  const proof=Object.freeze({}),checkpoint:Own711AssetCheckpoint=Object.freeze({
    kind:seed.kind,
    observeSavedLedger(actor,source,dropped){
      if(e.state!==(e.kind==='starter'?'ready':'begun')||actor!==e.actor||dropped!==0||
         !workOwner(e,'active')||!workGrant(e,'active',false)||!workPhysical(e,'active','applied')||
         readOriginalOwn711SlotImage(e.root.raw,e.actor)?.word!==e.slotBefore.word)
        return workFail(e,'Original #711 work users-row observer lost its proven source');
      const actual=copyBag(source),raw=readCold(e.root,e.actor,'active');
      if(!actual||!sameBag(actual,e.after)||!raw||!noStoryCodec(raw,e.after))
        return workFail(e,'Original #711 work exact canonical users-row after image unconfirmed');
      e.coldAfter=raw;e.state='observed';
      if(!workCurrent(e,'active'))return workFail(e,'Original #711 work post-bag before append lost native proof');
    },
    append(){
      if(e.state!=='observed'||!workCurrent(e,'active')||!workPhysical(e,'active','stored'))
        return workFail(e,'Original #711 true stored world/terrain and bag work are not one exact root');
      // Exact room permit retained: the old slot CAS needs the original
      // complete logic, not individual op deltas or warm publication.
      let actualSlot:OriginalOwn711SlotImage|null;
      // Every accepted work permit needs the real Room/CMB handoff.
      // When the exact #711 count is unchanged the CMB branch performs
      // only a readback, advancing no slot revision and writing no DML.
      if(e.kind==='change'){
        try{actualSlot=e.room.stageOriginalOwn711AcquisitionSlot(e.permit,Object.freeze({
          proof,beforeCount:countOf(e.before),afterCount:countOf(e.after)}));}
        catch{return workFail(e,'Original #711 actual same-root slot update outcome unknown');}
      }else actualSlot=readOriginalOwn711SlotImage(e.root.raw,e.actor);
      if(!workSlotMatches(e,actualSlot)||readOriginalOwn711SlotImage(e.root.raw,e.actor)?.word!==actualSlot.word||
         !workCurrent(e,'active',false)||!workPhysical(e,'active','stored'))
        return workFail(e,'Original #711 work actual slot is not the same complete bag change');
      e.slotAfter=actualSlot;
      e.grantAfter=e.kind==='starter'?storeWorkStarterGrant(e):e.grantBefore;
      e.state='appended';
      if(!workCurrent(e,'active'))return workFail(e,'Original #711 root assets stopped matching before commit');
    },
    confirm(){
      if(e.state!=='appended'||!workCurrent(e,'idle'))
        return workFail(e,'Original #711 committed original bag, slot or physical work unconfirmed');
      e.state='publishing';
      let published=false;
      try{published=e.kind==='starter'?e.room.publishOriginalOwn711StarterBag(e.permit,proof):
        e.room.publishOriginalOwn711AcquisitionBag(e.permit,proof);}
      catch{return workFail(e,'Original #711 actual hot publication outcome unknown');}
      // The original Hot pin only authorizes the before image. After
      // one publication, obtain a new actual Room Hot proof and still
      // require the same connected owner, exact native cold and slot.
      const later=e.room.pinOriginalOwn711HotBag(e.actor),held=later&&copyBag(later),
        raw=readCold(e.root,e.actor,'idle'),slot=readOriginalOwn711SlotImage(e.root.raw,e.actor);
      if(published!==true||!later||!held||!sameBag(held,e.after)||!later.current('idle')||
         !raw||!e.coldAfter||!sameCold(raw,e.coldAfter)||!slot||!e.slotAfter||slot.word!==e.slotAfter.word||
         e.room.playerState(e.actor)?.weaponId!==slot.itemId||e.world.frame!==e.frame||e.root.state.meta.tick!==e.tick||
         !workGrant(e,'idle',true)||!workPhysical(e,'idle','stored')||!e.seat('idle')||!acquisitionMode(e.root,e.actor,'idle'))
        return workFail(e,'Original #711 actual committed same-owner bag and slot publication unconfirmed');
      if(e.request){
        const receipt=Object.freeze({frame:e.frame,tick:e.tick,beforeRevision:e.slotBefore.revision,afterRevision:slot.revision,
          beforeCount:e.slotBefore.count,afterCount:slot.count,beforeTotal:e.before.total,afterTotal:e.after.total,
          beforeMainhand:e.slotBefore.itemId,afterMainhand:slot.itemId});
        if(!isOriginalOwn711AcquireReceipt(receipt,e.request.op)||receipt.beforeRevision!==e.request.revision)
          return workFail(e,'Original #711 actual committed work receipt shape was not confirmed');
        e.receipt=receipt;
      }
      e.state='confirmed';workRelease(e);
    },
  });
  e={...seed,checkpoint,proof,state:'ready',coldAfter:null,slotAfter:null,grantAfter:null,receipt:null};
  workCheckpoints.set(checkpoint,e);workProofs.set(proof,e);ownedWork.set(seed.room,e);
  if(!workCurrent(e,'idle'))return workFail(e,'Original #711 initial scoped work source unavailable');
  return checkpoint;
}

/** Accepted actual pending first owner before WELCOME. Real initial shell,
 * the original v3 schema known empty and the actual Room original capacity
 * permit are necessary; no ordinary core save, reconnect or repair path. */
export function prepareOriginalOwn711StarterAssetCheckpoint(room:RoomRuntime,actor:string,permit:object,
    capacity:number,grantedAt:number):Own711AssetCheckpoint|null{
  try{
    const root=originalOrdinaryPlayWriterRoom(room),ports=root&&workPorts(root);
    if(!root||!ports||ownedPending.has(room)||ownedWork.has(room)||!actualRaw(root,actor,'idle')||
       !acquisitionMode(root,actor,'idle')||!index(grantedAt))return null;
    const current=(phase:Phase)=>ports.room.isActualOriginalOwn711StarterPermit(root.raw,actor,permit,phase,capacity,grantedAt);
    const hot=room.pinOriginalOwn711HotBag(actor),warm=hot&&copyBag(hot),before=readCold(root,actor,'idle'),
      slotBefore=readOriginalOwn711SlotImage(root.raw,actor),grant=readOriginalOwn711GrantState(root.raw,actor),
      after=originalOwn711InitialStarterGoods(capacity);
    if(!current('idle')||!hot?.initialEmpty||!hot.current('idle')||!warm||!before||
       before.kind!=='uninitialized'||before.raw!=='{}'||!sameBag(warm,before)||warm.total!==0||
       !slotBefore||slotBefore.itemId!==0||slotBefore.count!==0||slotBefore.revision!==0||slotBefore.receipt!==null||
       grant?.kind!=='empty-v3'||!after||!ports.world.isActualOriginalOwn711WorldGround(root.raw,actor,'idle','absent')||
       !current('idle'))return null;
    const expected=copyBag(after);
    if(!expected)return null;
    const frame=root.world.frame,tick=root.state.meta.tick;
    if(!index(frame)||!index(tick))return null;
    return buildWork({kind:'starter',root,actor,...ports,permit,capacity,hot,frame,tick,grantedAt,request:null,op:null,plan:null,batch:null,
      seat:current,before,after:expected,slotBefore,grantBefore:grant.word});
  }catch{return null;}
}

export type OriginalOwn711WorkPreparation=
  |Readonly<{kind:'ready';checkpoint:Own711AssetCheckpoint}>
  |Readonly<{kind:'refused'}>;
/** Actual parsed, same accepted physical owner command only. No vector,
 * product amount, coordinates as authority, fake drop ID or client grade.
 * Before any AC, require both the true native World candidate and the
 * exact complete old canonical bag/slot matching the true warm copy. */
export function prepareOriginalOwn711WorkAssetCheckpoint(room:RoomRuntime,actor:string,input:WorkAct):OriginalOwn711WorkPreparation|null{
  try{
    const root=originalOrdinaryPlayWriterRoom(room),ports=root&&workPorts(root);
    if(!root||!ports||ownedPending.has(room)||ownedWork.has(room)||!actualRaw(root,actor,'idle')||
       !acquisitionMode(root,actor,'idle'))return null;
    const seat=ports.room.pinOriginalOwn711AcquisitionSeat(actor,input),op=originalOwn711WorkOpOf(input.op),
      frame=root.world.frame,tick=root.state.meta.tick;
    if(!seat||op===null||!seat.current('idle')||!index(seat.capacity)||!index(frame)||!index(tick))return null;
    const hot=room.pinOriginalOwn711HotBag(actor),warm=hot&&copyBag(hot),before=readCold(root,actor,'idle'),
      slotBefore=readOriginalOwn711SlotImage(root.raw,actor),grantBefore=readOriginalOwn711SelectedGrantWord(root.raw,actor,'live',false);
    const current=()=>seat.current('idle')&&hot?.current('idle')===true&&root.world.frame===frame&&root.state.meta.tick===tick&&
      actualRaw(root,actor,'idle')&&acquisitionMode(root,actor,'idle');
    if(!hot||!warm||!before||!noStoryCodec(before,warm)||!slotBefore||slotBefore.count!==countOf(warm)||
       !grantBefore||!current())return null;
    const ground=(which:'absent'|'dropped')=>ports.world.isActualOriginalOwn711WorldGround(root.raw,actor,'idle',which);
    const absent=ground('absent'),dropped=ground('dropped');
    if(absent===dropped||!current())return null; // Neither proof (or contradictory proofs) is unknown.
    const priorGround=dropped?1:0;
    const batch=draftOriginalOwn711WorkBatch(op,warm,priorGround,seat.capacity),after=batch&&copyBag(batch.after);
    if(input.revision!==slotBefore.revision||!batch||!after){
      // Not a decision about an absent World plan. These exact native
      // facts alone prove we did not enter AC, world staging or SQL.
      const again=readCold(root,actor,'idle');
      return again&&sameCold(before,again)&&readOriginalOwn711SlotImage(root.raw,actor)?.word===slotBefore.word&&
        ground(dropped?'dropped':'absent')&&!ground(dropped?'absent':'dropped')&&
        readOriginalOwn711SelectedGrantWord(root.raw,actor,'live',false)===grantBefore&&current()?
        Object.freeze({kind:'refused'}):null;
    }
    const plan=ports.world.prepareOriginalOwn711WorldAction(actor,seat.permit,input,seat.target);
    if(!plan||!ports.world.isActualOriginalOwn711WorldAction(plan,actor,seat.permit,input,'idle','before')||!current())return null;
    const checkpoint=buildWork({kind:'change',root,actor,...ports,permit:seat.permit,capacity:seat.capacity,hot,frame,tick,grantedAt:null,
      request:input,op,plan,batch,seat:phase=>seat.current(phase),before,after,slotBefore,grantBefore});
    return Object.freeze({kind:'ready',checkpoint});
  }catch{return null;}
}
/** Actual one committed outcome owned by the still-active parsed ACT.
 * The carrier retains it on the real same physical ref; CHECK never calls
 * this writer or repeats the World, ledger, grant or equipment operations. */
export function takeOriginalOwn711WorkCommit(checkpoint:Own711AssetCheckpoint,room:RoomRuntime,actor:string,
    input:WorkAct):OriginalOwn711AcquireReceipt|null{
  const e=workCheckpoints.get(checkpoint);
  if(!e||e.kind!=='change'||e.state!=='confirmed'||e.room!==room||e.actor!==actor||e.request!==input||e.receipt===null)return null;
  const hold=()=>{e.state='rejected';e.root.writer.holdUnknown();return null;};
  try{
    if(!e.seat('idle')||e.root.world.frame!==e.frame||e.root.state.meta.tick!==e.tick||
       !workGrant(e,'idle',true)||!workPhysical(e,'idle','stored'))return hold();
    const raw=readCold(e.root,e.actor,'idle'),slot=readOriginalOwn711SlotImage(e.root.raw,e.actor),hot=room.pinOriginalOwn711HotBag(actor),
      actual=hot&&copyBag(hot);
    if(!raw||!e.coldAfter||!sameCold(raw,e.coldAfter)||!slot||slot.word!==e.slotAfter?.word||
       !actual||!sameBag(actual,e.after)||!hot?.current('idle')||room.playerState(actor)?.weaponId!==slot.itemId||!e.seat('idle'))return hold();
    const result=e.receipt;
    e.receipt=null;return result;
  }catch{return hold();}
}

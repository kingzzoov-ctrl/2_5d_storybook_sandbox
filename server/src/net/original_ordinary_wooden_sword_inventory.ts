/** Same native asset cut for the separately selected original #711 owner.
 * This is not an action broker, a material source, or the old issue sword.
 * Until a real approved logical bag-changing producer is present, only the
 * genuine initial known empty and unchanged-count no-grant asset cuts can issue
 * a participant. No public registrar accepts a guessed bag transition. */
import { SqliteDb,isOriginalOwn711SelectedWriter,isOriginalOwn711TerminalRaw,
  ownsOriginalOwn711FileRoot,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection }
  from '../db/driver.sqlite.ts';
import { observePlayerLedger,ordinaryFinaleTownNativeUsers,PLAYER_LEDGER_VERSION,
  PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY,type DbLike,type NativePlayerLedgerWriteObserver } from '../db/repo.ts';
import { originalOrdinaryPlayWriterRoom,originalOrdinaryPlayWriterWorld } from './original_ordinary_play_writer_mount.ts';
import { readOriginalOwn711SlotImage,readOriginalOwn711GrantAbsence,type OriginalOwn711SlotImage } from './original_ordinary_wooden_sword_slot.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type Kind='initial'|'steady'|'terminal';
type Mount=NonNullable<ReturnType<typeof originalOrdinaryPlayWriterRoom>>;
type Bag=Readonly<{counts:ReadonlyMap<number,number>;total:number}>;
type Hot=Bag&Readonly<{initialEmpty:boolean;current(phase:Phase):boolean}>;
type Cold=Bag&Readonly<{raw:string;kind:'uninitialized'|'canonical-empty'|'canonical-positive'}>;
type Grant='absent-v3'|'empty-v3';

/** The World accepts the WeakMap-registered object, never this shape alone.
 * No mutable snapshot map, write lease or count-changing action is exposed. */
export type Own711AssetCheckpoint=Readonly<{
  kind:Kind;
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
function grantAt(s:Scope):boolean{
  return readOriginalOwn711GrantAbsence(s.root.raw,s.actor)===s.grant;
}
function phaseAt(e:Entry,phase:Phase,checkSlot=true):boolean{
  const s=e.scope;
  if(e.state==='confirmed'||e.state==='rejected')return false;
  // Terminal is staged and appended in the real already-active capture
  // cut. Only positive terminal idle marker after that cut can confirm.
  if(s.kind==='terminal'&&phase==='idle'){
    if(e.state!=='appended'||!s.sameBody()||!s.hot.current('idle')||!actualRaw(s.root,s.actor,'idle',true)||!grantAt(s))return false;
    const c=readCold(s.root,s.actor,'idle',true),hot=copyBag(s.hot);
    return !!c&&!!e.afterCold&&sameCold(c,e.afterCold)&&!!hot&&sameBag(hot,s.expected)&&
      slotAt(s)?.word===s.oldSlot.word&&
      s.sameBody()&&s.hot.current('idle')&&actualRaw(s.root,s.actor,'idle',true);
  }
  if(!s.currentBody(phase)||!actualRaw(s.root,s.actor,phase)||!grantAt(s)||
     (s.kind==='terminal'&&(!s.token||!ownsOriginalOwn711FileRoot(s.token,s.root.raw,'capture'))))return false;
  const hot=copyBag(s.hot);
  if(!hot||!sameBag(hot,s.expected)||(checkSlot&&slotAt(s)?.word!==s.oldSlot.word))return false;
  // Before the old native users row observer, inspect the original cold
  // base. The actual observer only arrives after the old row was written.
  const cold=readCold(s.root,s.actor,phase);
  const expectedCold=e.state==='ready'?s.oldCold:e.afterCold;
  return !!cold&&!!expectedCold&&sameCold(cold,expectedCold)&&s.currentBody(phase)&&
    actualRaw(s.root,s.actor,phase)&&grantAt(s);
}
export function isActualOriginalOwn711AssetCheckpoint(checkpoint:Own711AssetCheckpoint,
    world:WorldSim,db:DbLike,roomId:string,phase:Phase):boolean{
  try{
    const entry=checkpoints.get(checkpoint);
    return !!entry&&ownedPending.get(entry.scope.root.room)===entry&&entry.participant===checkpoint&&entry.scope.root.world===world&&
      entry.scope.root.db===db&&roomId==='play'&&phaseAt(entry,phase);
  }catch{return false;}
}
/** Read-only active proof used by the private CMB slot CAS. This leaf has
 * no exported count-changing mint. Currently its genuine native asset
 * participants can attest only unchanged counts; a future approved old
 * logical producer must supply its own positive before/after source. */
export function isActualOriginalOwn711BagChangeProof(proof:object,room:RoomRuntime,raw:SqlConnection,
    actor:string,beforeCount:number,afterCount:number):boolean{
  try{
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
         !s.currentBody('active')||!actualRaw(s.root,s.actor,'active')||!grantAt(s)||
         (s.kind==='terminal'&&(!s.token||!ownsOriginalOwn711FileRoot(s.token,s.root.raw,'capture'))))
        fail('Original selected #711 users-row receipt is not its actual native root');
      const written=copyBag(source),after=readCold(s.root,s.actor,'active');
      if(!written||!after||after.kind==='uninitialized'||!sameBag(written,s.expected)||
         !sameBag(after,s.expected)||(s.kind==='initial'?!actualEmptyCodec(after):!sameCold(after,s.oldCold))||
         slotAt(s)?.word!==s.oldSlot.word||
         countOf(after)!==entry.afterCount||!s.currentBody('active')||!grantAt(s))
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
    if(!root||root.room!==room||ownedPending.has(room)||!actualRaw(root,actor,phase)||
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
    const cold=readCold(root,actor,phase),oldSlot=readOriginalOwn711SlotImage(raw,actor),grant=readOriginalOwn711GrantAbsence(raw,actor);
    if(!currentBody(phase)||!cold||!oldSlot||!grant||countOf(expected)!==oldSlot.count)return null;
    if(kind==='initial'){
      if(!hot.initialEmpty||cold.kind!=='uninitialized'||cold.total!==0||expected.total!==0||
         !sameBag(cold,expected)||oldSlot.count!==0||oldSlot.itemId!==0||oldSlot.revision!==0||oldSlot.receipt!==null)return null;
    }else if(cold.kind==='uninitialized'||!sameBag(cold,expected))return null;
    const latestGrant=readOriginalOwn711GrantAbsence(raw,actor);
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

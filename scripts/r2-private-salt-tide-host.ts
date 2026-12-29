/** No top-level installation. The optional owner-curated private host joins
 * exactly one original native world, room, actor writer and frame driver.
 * It registers neither a public room/listing nor a normal player route. */
import { randomUUID } from 'node:crypto';
import { R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,SqliteDb,claimFreshR2TerrainAllocation,readOriginalNodeSqliteNativeTransactionActive,
  type FreshR2TerrainAllocation,type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { type KeyParts,type Row,createRoom,getRoom,loadWorldState,loadReconnectSnapshot,RoomStatus,setRoomStatus,touchRoom,
  loadChunk,loadChunkRoofs,listRoomChunkCoords,
  PLAYER_EQUIPMENT_TABLE,STARTING_INVENTORY_TABLE,STARTING_INVENTORY_MIGRATION_VERSION,
  observePlayerLedger,savePlayerLedgers,
} from '../server/src/db/repo.ts';
import { RoomRuntime,type TrustedVisitLanding } from '../server/src/net/room.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { CHUNK_W,encodeRoofRle } from '../server/src/world/chunk.ts';
import { packFluidAmounts } from '../server/src/world/fluid.ts';
import { prepareSaltT4PrivateEncounter } from './r2-private-salt-tide/keeper.ts';
import type { LocalLaneCue } from './r2-private-salt-tide/lane-cue.ts';
import { BaseFluid,Elevation } from '../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { canEnter } from '../shared/world/passable.ts';
import { R2_REGION_NAMESPACE,R2_REGION_CONTENT_REVISION,type R2ProductionSave } from '../server/src/world/r2_production_regions.ts';
import { bindSaltT3NativeOutlet,prepareSaltT3WorkshopOnNativeWorld } from './r2-private-salt-tide/t3-outlet.ts';
import { SALT_T3_T4_MAP,SALT_T3_T4_MODE,SALT_T3_T4_SEED } from './r2-private-salt-tide/t3-t4-layout.ts';

import { pinPrivateRegionalNativeSchema } from './r2-private-regional-store-proof.ts';

const ownerName='r2_salt_t3_t4_joint_host_v1';
const ownerSlot='main.'+ownerName;
const actorTables=new Set(['users','room_players',PLAYER_EQUIPMENT_TABLE]);
const roomTables=new Set(['room_chunks','room_chunk_roofs','room_world_state','room_systems_state','room_runtime_state','room_events']);
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const sameDomain=(a:R2ProductionSave,b:R2ProductionSave)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
const sameBytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((x,i)=>x===b[i]);

const jointCaps=['admit','read','move','diagnose','repair','challenge','work','strike','wildlife','deliver','scheduler','finish'] as const;
export type SaltT3T4JointCap=(typeof jointCaps)[number];
interface JointOptions{
  readonly db:SqliteDb;
  readonly allocation:FreshR2TerrainAllocation;
  readonly domain:R2ProductionSave;
  readonly ownerId:string;
  readonly roomId:string;
  readonly mode:typeof SALT_T3_T4_MODE;
  readonly mapVersion:typeof SALT_T3_T4_MAP;
}
type JointSelection=Readonly<Omit<JointOptions,'db'>&{db:SqlConnection}>;
declare const ownerBrand:unique symbol;
export type SaltT3T4JointOwner<S extends object>=Readonly<{[ownerBrand]:(session:S)=>S}>;
interface OwnerLease{
  readonly selection:JointSelection;
  readonly session:object;
  readonly caps:ReadonlySet<SaltT3T4JointCap>;
  revoked:boolean;
}
const ownerLeases=new WeakMap<object,OwnerLease>();

/** Only the trusted assembly can hand off its actual server-held session
 * and explicit new-file selection. Never expose this factory or the opaque
 * lease to transport. The original room below creates the actual seat. */
export function selectSaltT3T4JointOwner<S extends object>(choice:JointOptions,serverOwnedSession:S,
    caps:readonly SaltT3T4JointCap[]){
  if(!serverOwnedSession||typeof serverOwnedSession!=='object'||Array.isArray(serverOwnedSession)||
      caps.some(cap=>!jointCaps.includes(cap)))throw Error('No exact joint Salt Tide owner selection');
  const selection:JointSelection=Object.freeze({...choice,db:choice.db.connection(),domain:Object.freeze({...choice.domain})});
  const handle=Object.freeze({}) as SaltT3T4JointOwner<S>;
  const state:OwnerLease={selection,session:serverOwnedSession,caps:new Set(caps),revoked:false};
  ownerLeases.set(handle,state);
  return Object.freeze({handle,revoke(){state.revoked=true;}});
}

function coldOriginal(db:SqlConnection,owner:string,active:boolean){
  const empty=['rooms','room_players','room_chunks','user_sessions','ai_alchemy_recipes','ai_item_instances','room_events'];
  if(db.isTransactionActive?.()!==active||db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[]))return false;
  if(empty.some(name=>db.get('SELECT 1 FROM main.'+name+' LIMIT 1',[])))return false;
  const people=db.all('SELECT * FROM main.users LIMIT 2',[]);
  const u=people[0];
  return people.length===1&&u?.id===owner&&u.inventory_json==='{}'&&
    u.talent_json==='[]'&&u.level===1&&u.exp===0&&u.hp===100&&u.max_hp===100&&u.pos_x===0&&u.pos_y===0&&
    u.pos_z===0&&u.dir===0&&u.state_flag===0&&u.weapon_id===null&&u.ai_weapon_recipe_hash===null&&
    u.held_item_id===null&&u.carrying_entity_id===null&&u.home_room_id===null&&db.isTransactionActive?.()===active;
}

/** Same actual native SQLite. Native RoomRuntime saves still own SQL
 * layout/grant/bytes. This adapter only narrows the owner-root write port. */
class JointSaltTideDb extends SqliteDb{
  private readonly actorId:string;
  private readonly roomId:string;
  private readonly check:(actor:boolean,active?:boolean)=>void;
  private readonly holdWrite:()=>void;
  private readonly knownDdl:(sql:string)=>Readonly<{version:number;name:string;checksum:string}>|null;
  private readonly strictFinish:()=>boolean;
  private pendingDdl:Readonly<{version:number;name:string;checksum:string}>|null=null;
  constructor(db:SqlConnection,actorId:string,roomId:string,check:(actor:boolean,active?:boolean)=>void,
      holdWrite:()=>void,knownDdl:(sql:string)=>Readonly<{version:number;name:string;checksum:string}>|null,
      strictFinish:()=>boolean){
    super(db);this.actorId=actorId;this.roomId=roomId;this.check=check;
    this.holdWrite=holdWrite;this.knownDdl=knownDdl;this.strictFinish=strictFinish;
  }
  override transaction<T>(fn:()=>T):T {
    try{
      const root=this.connection(),was=root.isTransactionActive?.(),strict=this.strictFinish();
      const exact=(active:boolean)=>root.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(root)===active;
      if((was!==true&&was!==false)||(strict&&!exact(was)))throw Error('Unconfirmed private native transaction entry');
      // A legacy txDepth alone cannot turn a lost native root into a new
      // SAVEPOINT. This additional strict proof belongs only to finish.
      const out=strict?super.transaction(()=>{
        if(!exact(true))throw Error('Unconfirmed native Salt final callback entry');
        const value=fn();
        if(!exact(true))throw Error('Unconfirmed native Salt final callback exit');
        return value;
      }):super.transaction(fn);
      if(root.isTransactionActive?.()!==was||(strict&&!exact(was)))throw Error('Unconfirmed private native transaction exit');
      return out;
    }catch(error){this.holdWrite();throw error;}
  }
  override exec(sql:string):void {
    try{
      const root=this.connection(),active=root.isTransactionActive?.(),entry=this.knownDdl(sql);
      if((active!==true&&active!==false)||!entry||this.pendingDdl!==null)
        throw Error('Unproved original private native DDL');
      this.check(false,active);
      const prior=root.get('SELECT version,name,checksum FROM main.schema_migrations WHERE version=?',[entry.version]);
      if(prior!==undefined&&(prior.version!==entry.version||prior.name!==entry.name||prior.checksum!==entry.checksum))
        throw Error('Unproved original private native migration registration');
      super.exec(sql);
      if(prior===undefined)this.pendingDdl=entry;
      else this.check(false,active);
    }catch(error){this.holdWrite();throw error;}
  }
  private apply<T>(table:string,row:Row,patch:Row|undefined,op:()=>T):T{
    try{return this.applyKnown(table,row,patch,op);}
    catch(error){this.holdWrite();throw error;}
  }
  private applyKnown<T>(table:string,row:Row,patch:Row|undefined,op:()=>T):T{
    const root=this.connection(),pending=this.pendingDdl;
    if(!actorTables.has(table)&&!roomTables.has(table)&&table!=='rooms'&&table!=='schema_migrations')
      throw Error('Unknown private regional native write table');
    if(pending!==null?(table!=='schema_migrations'||patch!==undefined||row.version!==pending.version||
        row.name!==pending.name||row.checksum!==pending.checksum||typeof row.applied_at!=='number'||
        !Number.isSafeInteger(row.applied_at)||row.applied_at<0):table==='schema_migrations')
      throw Error('Only the matching original native migration row may follow its DDL');
    const pinnedActor=actorTables.has(table);
    const subject=table==='users'?'id':'user_id';
    if(pinnedActor&&(row[subject]!==this.actorId||(table==='room_players'&&row.room_id!==this.roomId)||
        (patch&&(subject in patch||'room_id' in patch))))throw Error('Wrong private Salt Tide character write');
    if(table==='rooms'&&(row.id!==this.roomId||patch?.id!==undefined||
        (patch?.status!==undefined&&patch.status!==RoomStatus.CLOSED)))
      throw Error('The joint Salt Tide must not appear in room listings');
    if(roomTables.has(table)&&(row.room_id!==this.roomId||patch?.room_id!==undefined))throw Error('Wrong private Salt Tide map write');
    return this.transaction(()=>{
      this.check(pinnedActor);
      const hasBag=pinnedActor&&table==='users'&&(patch?.inventory_json!==undefined||row.inventory_json!==undefined);
      const before=hasBag?observePlayerLedger(this,this.actorId):undefined;
      if(before?.kind==='missing-user'||before?.kind==='unreadable'||before?.kind==='tolerated-empty'||
          before?.kind==='tolerated-positive')throw Error('Unproved original private Salt Tide bag before write');
      const result=op();
      if(pending!==null){
        if(this.pendingDdl!==pending||root.get('SELECT changes() AS n',[])?.n!==1)
          throw Error('Unconfirmed original private native migration row');
        const actual=root.get('SELECT version,name,checksum FROM main.schema_migrations WHERE version=?',[pending.version]);
        if(actual?.version!==pending.version||actual.name!==pending.name||actual.checksum!==pending.checksum)
          throw Error('Unconfirmed native migration original readback');
        this.pendingDdl=null;
      }
      if(table==='rooms'&&(typeof result==='number'?result!==1:root.get('SELECT changes() AS n',[])?.n!==1))
        throw Error('The original native private room row write was not confirmed');
      if(pinnedActor){
        if(typeof result==='number'?result!==1:root.get('SELECT changes() AS n',[])?.n!==1)
          throw Error('Private Salt Tide native character write not confirmed');
        if(before){
          const after=observePlayerLedger(this,this.actorId);
          if((after.kind!=='canonical-empty'&&after.kind!=='canonical-positive')||
              (before.ledger&&(!after.ledger||after.ledger.mainline<before.ledger.mainline||
               before.ledger.witness.some(w=>!after.ledger?.witness.includes(w))||
               Object.entries(before.ledger.quests).some(([q,n])=>(after.ledger?.quests[q]??0)<n))))
            throw Error('Private Salt Tide write lost original character proof');
        }
      }
      this.check(pinnedActor);return result;
    });
  }
  override insert(t:string,r:Row){return this.apply(t,r,undefined,()=>super.insert(t,r));}
  override update(t:string,r:KeyParts,p:Row){return this.apply(t,r,p,()=>super.update(t,r,p));}
  override delete(t:string,r:KeyParts){
    if(t==='room_events'){
      // The original bounded retention loop supplies only its chosen id.
      // This dedicated store can delete strictly one event of this room.
      const id=r.id;
      if(Reflect.ownKeys(r).length!==1||!Object.hasOwn(r,'id')||typeof id!=='number'||
          !Number.isSafeInteger(id)||id<=0){
        this.holdWrite();throw Error('Invalid original private room event retention key');
      }
      const own={id,room_id:this.roomId};
      return this.apply(t,own,undefined,()=>{
        const removed=super.delete(t,own);
        if(removed!==1)throw Error('Original private room event retention was not confirmed');
        return removed;
      });
    }
    if(t==='rooms'||t==='users'){
      this.holdWrite();throw Error('No private host room or profile deletion');
    }
    return this.apply(t,r,undefined,()=>super.delete(t,r));
  }
}

export function assembleSaltT3T4PrivateHost<S extends object>(opts:JointOptions,owner:SaltT3T4JointOwner<S>){
  const {roomId,ownerId,allocation,db:originalStore}=opts,domain=Object.freeze({...opts.domain});
  if(Object.getPrototypeOf(originalStore)!==SqliteDb.prototype)throw Error('Expected the actual fresh-file SQLite store');
  const db=SqliteDb.prototype.connection.call(originalStore);
  const scope=Object.freeze({...domain,db,installation:randomUUID(),roomId,
    mode:SALT_T3_T4_MODE,mapVersion:SALT_T3_T4_MAP});
  if(opts.mode!==scope.mode||opts.mapVersion!==scope.mapVersion||!/^r2:salt-t3-t4:[a-zA-Z0-9._-]{1,72}$/.test(roomId)||
      !key(ownerId)||!key(domain.worldSaveId)||!key(domain.saveEpoch)||domain.worldNamespace!==R2_REGION_NAMESPACE||
      domain.contentRevision!==R2_REGION_CONTENT_REVISION)throw Error('No explicit compatible joint workshop installation');
  const lease=ownerLeases.get(owner);
  function approved(){
    const p=lease?.selection;
    return lease?.revoked===false&&p?.db===db&&p.allocation===allocation&&p.roomId===roomId&&p.ownerId===ownerId&&
      p.mode===scope.mode&&p.mapVersion===scope.mapVersion&&sameDomain(p.domain,domain);
  }
  if(!approved())throw Error('The new joint workshop is not independently authorized');
  const allocationPin=claimFreshR2TerrainAllocation(allocation,db),schema=pinPrivateRegionalNativeSchema(db,ownerName);
  if(!allocationPin||!schema.known(false,false)||!coldOriginal(db,ownerId,false))
    throw Error('The joint workshop requires the exact fresh exclusive native file');
  let branded=false;
  const marker=[scope.installation,scope.worldNamespace,scope.contentRevision,scope.worldSaveId,scope.saveEpoch,roomId,ownerId,scope.mapVersion];
  type Phase='installing'|'ready'|'joining'|'occupied'|'parked'|'closed';
  const selector='slot=1 AND installation=? AND namespace=? AND content_rev=? AND world_save=? AND save_epoch=? AND room_id=? AND actor_id=? AND map_version=?';
  const phase=()=>db.get('SELECT phase FROM '+ownerSlot+' WHERE '+selector,marker)?.phase;
  let held=false,withdrawn=false,busy=true,localWorkHold=false;
  let writes:'install'|'seat'|'advance'|'wildlife'|'park'|'finish'|null='install';
  const noStarterGiftStorage=()=>db.get('SELECT 1 FROM main.sqlite_schema WHERE name=? LIMIT 1',[STARTING_INVENTORY_TABLE])===undefined&&
    db.get('SELECT 1 FROM main.schema_migrations WHERE version=?',[STARTING_INVENTORY_MIGRATION_VERSION])===undefined;
  const native=(active:boolean)=>!held&&!withdrawn&&approved()&&allocationPin()&&SqliteDb.prototype.connection.call(originalStore)===db&&
    schema.known(branded,active)&&noStarterGiftStorage();
  // The joint Combat factory consumes the pure disjoint T3/T4 scene before
  // this single native WorldSim/Cell/Fluid creation. T3 only mounts devices.
  const selected=prepareSaltT4PrivateEncounter({roomId,mode:scope.mode,mapVersion:scope.mapVersion}),world=selected.world;
  if(selected.mode!==scope.mode||selected.mapVersion!==scope.mapVersion||
      selected.scene.mapVersion!==scope.mapVersion||selected.seed!==SALT_T3_T4_SEED)
    throw Error('Wrong actual combined Salt Tide native projection');
  const scene=selected.scene;
  const outletHandle=prepareSaltT3WorkshopOnNativeWorld({world,scene,mode:scope.mode,mapVersion:scope.mapVersion});
  const clock=Object.freeze({nowMs:()=>Date.now()});
  const sourceRoom=()=>{
    if(!schema.formatMatches(scope.mapVersion))return false;
    const r=getRoom(originalStore,roomId);
    return r?.id===roomId&&r.owner_id===ownerId&&r.status===RoomStatus.CLOSED&&r.max_players===1&&
      r.world_seed===SALT_T3_T4_SEED;
  };
  if(!approved()||!native(false))throw Error('Joint workshop scope changed before any installation write');
  db.transaction(()=>{
    if(!native(true)||!coldOriginal(db,ownerId,true))throw Error('Wrong native database before joint room reservation');
    // Brand the private file atomically with the local owner slot and CLOSED room.
    db.exec(schema.formatDdl);
    db.exec(schema.ownerDdl);
    branded=true;
    if(!native(true))throw Error('The native private format or owner table is not exact');
    if(db.run('INSERT INTO main.'+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+' VALUES(1,?)',[scope.mapVersion]).changes!==1)
      throw Error('Private regional native format not written');
    if(db.run('INSERT INTO '+ownerSlot+" VALUES(1,'installing',?,?,?,?,?,?,?,?,NULL)",marker).changes!==1)
      throw Error('Joint native installation hold not written');
    const now=clock.nowMs();
    createRoom(originalStore,{id:roomId,ownerId,worldSeed:SALT_T3_T4_SEED,maxPlayers:1,nowMs:now});
    if(setRoomStatus(originalStore,roomId,RoomStatus.CLOSED,now)!==1||!sourceRoom()||phase()!=='installing'||!native(true))
      throw Error('Unconfirmed private closed room row');
  });
  if(!native(false)||phase()!=='installing'||!sourceRoom())throw Error('Unconfirmed joint room reservation');

  type NativePin=NonNullable<ReturnType<RoomRuntime['pinPrivateSaltTideVisitBody']>>;
  type ActualBody=NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
  type Command=Readonly<{session:S;cap:SaltT3T4JointCap}>;
  let command:Command|null=null, binding:{session:S;pin:NativePin}|null=null;
  const isPhase=(expected:Phase,visit:number|null)=>{
    const r=db.get('SELECT phase,visit FROM '+ownerSlot+' WHERE '+selector,marker);
    return r?.phase===expected&&r.visit===visit;
  };
  const finishNativePhase=(active:boolean)=>readOriginalNodeSqliteNativeTransactionActive(db)===active&&db.isTransactionActive?.()===active;
  function assertNativeWrite(actor:boolean,active=true){
    if(localWorkHold||!writes||!native(active)||!sourceRoom()||
        (writes==='finish'&&!finishNativePhase(active)))throw Error('Unowned or held native joint workshop write');
    if(isPhase('installing',null)&&writes==='install'&&!actor)return;
    if(command&&writes==='seat'&&command.cap==='admit'&&isPhase('joining',1))return;
    if(command&&binding&&command.session===binding.session&&binding.pin.current()&&isPhase('occupied',1)&&
        (writes==='advance'||writes==='park'))return;
    if(!actor&&writes==='finish'&&isPhase('parked',1))return;
    throw Error('Native joint workshop write has no original owner lease');
  }
  const holdNativeWrite=()=>{held=true;};
  const store=new JointSaltTideDb(db,ownerId,roomId,assertNativeWrite,holdNativeWrite,sql=>{
    const ddl=schema.originalLazyDdl(sql);
    return ddl?.version===STARTING_INVENTORY_MIGRATION_VERSION?null:ddl;
  },()=>writes==='finish');
  const foot=selected.entry,t4x=Math.floor(foot.x),t4y=Math.floor(foot.y);
  const room=new RoomRuntime({roomId,ownerId,clock,host:world,worldSeed:SALT_T3_T4_SEED,
    maxPlayers:1,requireJoinToken:false,spawnOrigin:foot},store);
  room.bindPrivateRegionalFrameFence(store,world,{
    current:()=>command?.cap==='scheduler'&&writes==='advance'&&nativeActor(command.session)!==null,
    hold:holdNativeWrite,
  });
  const nativeSaveUnknown=world.bindR2SmallWaterRoot(store,()=>{
    const activity=db.isTransactionActive?.();
    if(localWorkHold||(activity!==true&&activity!==false)||!native(activity)||!sourceRoom()||
        !['installing','ready','joining','occupied','parked'].includes(String(phase())))return undefined;
    return activity;
  });
  function exactSaved(first=false){
    if(!native(false)||!sourceRoom()||nativeSaveUnknown()!==false)return false;
    const s=loadWorldState(store,roomId),coords=listRoomChunkCoords(store,roomId);
    if(!s?.fluid_blob||s.room_id!==world.roomId||s.seed!==world.worldSeed||s.biome!==world.biomeName||
        s.size_cells!==world.sizeCells||!Number.isSafeInteger(s.frame)||s.frame<0||s.frame>world.frame||
        (first&&(world.frame!==0||!world.matchesR2SmallWaterCheckpoint(store,s)))||
        coords.length!==Math.ceil(world.sizeCells/CHUNK_W)**2||coords.length!==world.grid.chunks.size||
        !sameBytes(s.fluid_blob,packFluidAmounts(world.fluid)))return false;
    // Original small-room autosave may keep the exact water page on a
    // later clean frame. Do not report a new persisted terrain frame then.
    const span=Math.ceil(world.sizeCells/CHUNK_W);
    return coords.every(({cx,cy})=>{
      if(cx<0||cy<0||cx>=span||cy>=span)return false;
      const current=world.grid.getChunk(cx,cy),saved=loadChunk(store,roomId,cx,cy),roof=loadChunkRoofs(store,roomId,cx,cy);
      return !!current&&!!saved&&saved.room_id===roomId&&saved.chunk_x===cx&&saved.chunk_y===cy&&!!roof&&
        sameBytes(saved.tiles_blob,current.serialize())&&sameBytes(roof,encodeRoofRle(current.roofs));
    })&&native(false)&&sourceRoom()&&nativeSaveUnknown()===false;
  }
  if(!approved()||!native(false)||!sourceRoom()||!room.saveWorldNow('dispose')||!exactSaved(true)||
      world.frame!==0||room.members.size||world.physics.bodies.size)
    throw Error('The exact joint native map and its initial liquid did not persist');
  const firstSave=room.lastSaveReport;
  if(!firstSave||firstSave.tick!==0||firstSave.memRow!==1||firstSave.systemsRow!==1||
      firstSave.hpSaved||firstSave.hpSkipped||firstSave.ledgerSaved||firstSave.ledgerDropped||firstSave.systemsDropped)
    throw Error('Wrong original native empty joint checkpoint');
  db.transaction(()=>{
    if(!native(true)||!sourceRoom()||!isPhase('installing',null)||
        db.run('UPDATE '+ownerSlot+" SET phase='ready' WHERE "+selector+" AND phase='installing'",marker).changes!==1||
        !isPhase('ready',null))throw Error('Unconfirmed native joint ready owner scope');
  });
  if(!exactSaved(true)||!isPhase('ready',null))throw Error('The closed-row joint workshop never became ready');
  writes=null;
  function nativeActor(session:S){
    if(!binding||!command||binding.session!==session||command.session!==session||!native(false)||
        !sourceRoom()||!isPhase('occupied',1)||!binding.pin.current()||nativeSaveUnknown()!==false)return null;
    return Object.freeze({actorId:ownerId,visit:1,roomId,frame:world.frame,member:binding.pin.member,body:binding.pin.body});
  }
  let outlet:ReturnType<typeof bindSaltT3NativeOutlet<S>>=null;
  let keeper:ReturnType<typeof selected.bind<S>>=null;
  type JointKeeper=NonNullable<ReturnType<typeof selected.bind<S>>>;
  type RetreatFoot=NonNullable<ReturnType<JointKeeper['originalRetreatFoot']>>;
  type LocalReturn=Readonly<{visit:number;challengeFrame:number;
    originalPulseAtOrigin:Readonly<{request:string;frame:number;sequence:number}>|null;
    from:'original-t4-arena';originCell:readonly [number,number];originFrame:number;
    destination:'high-bank'|'west-refuge';arrivalFrame:number;acceptedMoves:number;
    scope:'confirmed-own-original-local-retreat';durable:false;fixedChapter:false;transportProved:false;publicEntry:false}>;
  let retreat:Readonly<{last:RetreatFoot;originCell:readonly [number,number];originFrame:number;
    acceptedMoves:number;leftArena:boolean}>|null=null,
    walked:Readonly<{body:RetreatFoot['body'];member:RetreatFoot['member'];receipt:LocalReturn}>|null=null;
  const sameRetreatFoot=(a:RetreatFoot,b:RetreatFoot)=>a.context===b.context&&a.actorId===b.actorId&&
    a.visit===b.visit&&a.body===b.body&&a.member===b.member&&a.frame===b.frame&&a.tick===b.tick&&
    a.x===b.x&&a.y===b.y&&a.z===b.z&&a.inArena===b.inArena&&a.destination===b.destination;
  const beginRetreat=(at:RetreatFoot)=>Object.freeze({last:at,originCell:Object.freeze([Math.floor(at.x),Math.floor(at.y)] as const),
    originFrame:at.frame,acceptedMoves:0,leftArena:false});
  function beforeRetreat(s:S){
    try{
      const now=keeper?.originalRetreatFoot(s,undefined,retreat===null)??null;
      if(!now){retreat=null;return null;}
      // A genuine new/re-entered arena foot starts a new observation only.
      // It does not revive the guard, restore water or replay a challenge.
      if(now.inArena){retreat=beginRetreat(now);return now;}
      if(!retreat||!sameRetreatFoot(retreat.last,now)){retreat=null;return null;}
      return now;
    }catch{retreat=null;return null;}
  }
  function afterRetreat(s:S,before:RetreatFoot|null,kind:'move'|'frame',accepted:boolean){
    if(!before||!retreat||!sameRetreatFoot(retreat.last,before))return;
    try{
      const trace=retreat,next=keeper?.originalRetreatFoot(s,before)??null,delta=kind==='frame'?1:0;
      if(!next||next.frame!==before.frame+delta||next.tick!==before.tick+delta||
         next.body!==before.body||next.member!==before.member){retreat=null;return;}
      const moved=next.x!==before.x||next.y!==before.y||next.z!==before.z;
      // Partial rejected native movement, passive physical displacement and
      // any jump/unknown are never the person's own accepted retreat.
      if((kind==='frame'||!accepted)&&moved||
         kind==='move'&&Math.hypot(next.x-before.x,next.y-before.y)>.19){retreat=null;return;}
      if(next.inArena){retreat=beginRetreat(next);return;}
      const ownMove=kind==='move'&&accepted&&moved,
        acceptedMoves=trace.acceptedMoves+(ownMove?1:0),
        leftArena=trace.leftArena||before.inArena&&ownMove;
      if(!leftArena||!Number.isSafeInteger(acceptedMoves)){retreat=null;return;}
      if(next.destination!==null&&acceptedMoves>0&&next.frame>trace.originFrame){
        const p=next.context.pulse,receipt:LocalReturn=Object.freeze({visit:next.visit,
          challengeFrame:next.context.challengeFrame,originalPulseAtOrigin:p===null?null:Object.freeze({request:p.request,frame:p.frame,sequence:p.sequence}),
          from:'original-t4-arena',originCell:trace.originCell,originFrame:trace.originFrame,
          destination:next.destination,arrivalFrame:next.frame,acceptedMoves,
          scope:'confirmed-own-original-local-retreat',durable:false,fixedChapter:false,transportProved:false,publicEntry:false});
        walked=Object.freeze({body:next.body,member:next.member,receipt});
        retreat=null;
      }else retreat=Object.freeze({...trace,last:next,acceptedMoves,leftArena});
    }catch{retreat=null;}
  }
  function ownT4Read(s:S){
    const original=keeper?.read(s);
    if(!original)return deny('no-native-salt-keeper');
    let returned:LocalReturn|null=null;
    try{
      const a=nativeActor(s),old=walked;
      if(a&&old&&a.member===old.member&&a.body===old.body&&a.visit===old.receipt.visit&&
         a.frame===original.frame&&a.frame>=old.receipt.arrivalFrame)returned=old.receipt;
    }catch{/* Keep the original keeper result; the added historical fact is unknown. */}
    return Object.freeze({...original,ownOriginalLocalRetreat:returned,
      returnRead:returned===null?'unknown' as const:'own-original-local-walk-observed' as const});
  }
  function holdLocalWork(){
    localWorkHold=true; // No subsequent native write, scheduled frame or final checkpoint.
    retreat=null;walked=null;
    keeper?.close();
  }
  function guardedWork(s:S,op:'diagnose'|'repair'|'work',request:unknown,repairRequest?:unknown){
    try{
      if(op==='work')return keeper?.crankOwn(s,request)??deny('no-native-joint-salt-keeper');
      if(op==='diagnose')return outlet?.diagnose(s,request)??deny('no-native-joint-salt-outlet');
      return outlet?.repair(s,request,repairRequest)??deny('no-native-joint-salt-outlet');
    }finally{if(outlet?.unconfirmed())holdLocalWork();}
  }
  function ownsPermission(s:S,cap:SaltT3T4JointCap){
    return approved()&&lease?.session===s&&lease.caps.has(cap);
  }
  function run<T>(s:S,cap:SaltT3T4JointCap,fn:()=>T,heldT3Inspection=false):T|ReturnType<typeof deny>{
    if(busy||held||withdrawn||!s||typeof s!=='object')return deny('private-joint-no-current-command');
    busy=true;
    try{
      if(!ownsPermission(s,cap)||!native(false)||!sourceRoom())return deny('private-joint-owner-scope-unavailable');
      if(localWorkHold&&!(cap==='read'&&heldT3Inspection))return deny('private-joint-unconfirmed-work-no-writes');
      command=Object.freeze({session:s,cap});
      return fn();
    }catch{
      try{if(writes!==null||db.isTransactionActive?.()!==false)held=true;}catch{held=true;}
      return deny(held?'private-joint-held':'private-joint-native-unavailable');
    }finally{writes=null;command=null;busy=false;}
  }
  function originalHighBankDry(){
    const t=world.grid.fieldsAt(t4x,t4y);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===0&&
      !world.grid.isSolidAt(t4x,t4y)&&world.fluid.amountAt(t4x,t4y)===0&&canEnter(null,t,0)&&
      !world.physics.isBlockedAt(foot.x,foot.y,RADIUS_PLAYER);
  }
  function coldEmptyFirstVisit(){
    const actual=observePlayerLedger(store,ownerId),l=actual.ledger;
    return actual.kind==='canonical-empty'&&!!l&&l.counts.size===0&&l.total===0&&l.mainline===0&&
      l.witness.length===0&&Object.keys(l.quests).length===0&&noStarterGiftStorage();
  }
  function nativeEmptyFirstVisit(){
    const l=room.exportPlayerLedgers().get(ownerId),starter=room.lastStartingInventory;
    return coldEmptyFirstVisit()&&!!l&&l.counts.size===0&&l.total===0&&room.authoritativeItemTotal(ownerId)===0&&
      (l.mainline??0)===0&&(l.witness?.length??0)===0&&Object.keys(l.quests??{}).length===0&&
      starter?.userId===ownerId&&starter.verdict==='SKIPPED'&&starter.granted.length===0&&starter.total===0;
  }
  function originalLiftJoin(session:S){
    if(binding||!isPhase('ready',null)||!exactSaved(true)||!originalHighBankDry()||room.members.size||world.physics.bodies.size||
        observePlayerLedger(store,ownerId).kind!=='uninitialized')
      return deny('private-joint-no-pristine-first-visit');
    let body:ActualBody|undefined,written=false;
    writes='seat';
    const landing:TrustedVisitLanding={
      actorId:ownerId,x:foot.x,y:foot.y,profileRoom:null,
      holdUncertainGrant(){held=true;},
      check(stage){
        if(command?.session!==session||command.cap!=='admit'||!native(true)||!sourceRoom()||!isPhase('joining',1)||
            room.worldSaveHost!==world||!originalHighBankDry()||!coldEmptyFirstVisit())return false;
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
    const bytes=db.transaction(()=>{
      if(!native(true)||!sourceRoom()||!isPhase('ready',null)||!originalHighBankDry()||
          observePlayerLedger(store,ownerId).kind!=='uninitialized'||
          db.run('UPDATE '+ownerSlot+" SET phase='joining',visit=1 WHERE "+selector+
            " AND phase='ready' AND visit IS NULL",marker).changes!==1)throw Error('Native first joint visit not reserved');
      // Initialize only this virgin owner row through the original same-root
      // writer. The unchanged native join recognizes the canonical empty
      // ledger and skips the starter grant before its DDL or any item write.
      const empty=savePlayerLedgers(store,new Map([[ownerId,{counts:new Map<number,number>(),total:0}]]),clock.nowMs());
      if(empty.saved!==1||empty.rows!==1||empty.skipped!==0||empty.dropped!==0||
          !native(true)||!isPhase('joining',1)||!coldEmptyFirstVisit())
        throw Error('Original private Salt first-visit empty ledger unconfirmed');
      const reply=room.join({userId:ownerId},landing);
      const saved=loadReconnectSnapshot(store,roomId,ownerId);
      if(!reply.ok||reply.resumed||!reply.snapshot?.length||!saved||!sameBytes(saved,reply.snapshot)||
          !written||!body||!landing.check('placed')||
          !nativeEmptyFirstVisit()||
          db.run('UPDATE '+ownerSlot+" SET phase='occupied' WHERE "+selector+
            " AND phase='joining' AND visit=1",marker).changes!==1||!isPhase('occupied',1)||!native(true))
        throw Error('Original native joint first arrival not committed-ready');
      return Uint8Array.from(reply.snapshot);
    });
    const stored=loadReconnectSnapshot(store,roomId,ownerId);
    const pin=room.pinPrivateSaltTideVisitBody(store,world,ownerId);
    if(!native(false)||!sourceRoom()||!isPhase('occupied',1)||!pin||pin.body!==body||!stored||
        !sameBytes(bytes,stored)||!pin.current()||!originalHighBankDry()||!nativeEmptyFirstVisit())
      throw Error('Private joint native arrival unconfirmed');
    binding={session,pin};
    outlet=bindSaltT3NativeOutlet(outletHandle,room,session,{
      current:nativeActor,
      permits(s,cap){return !!nativeActor(s)&&command?.cap===cap;},
      retainUnknown(s){if(binding?.session===s)holdLocalWork();},
    });
    keeper=selected.bind(room,session,{
      current:nativeActor,
      may(s,cap){return !!nativeActor(s)&&command?.cap===cap;},
      retainUnknown(s){if(binding?.session===s)holdLocalWork();},
    });
    if(!outlet||!keeper||!nativeActor(session))throw Error('Both Salt Tide consumers must bind the same committed native seat');
    return Object.freeze({status:'private-joint-native-member' as const,visit:1,roomId,mapVersion:scope.mapVersion,position:foot});
  }
  busy=false;

  function nativeMovement(s:S,input:unknown){
    const seat=nativeActor(s);
    if(!seat||!input||typeof input!=='object'||Array.isArray(input))return deny('no-real-joint-owner-move');
    const {x,y,z,tick,jump}=input as Partial<Parameters<RoomRuntime['applyMove']>[1]>;
    if(typeof x!=='number'||typeof y!=='number'||typeof z!=='number'||![x,y,z].every(Number.isFinite)||
        typeof tick!=='number'||!Number.isSafeInteger(tick)||tick<0||
        x<.5||y<.5||x>world.sizeCells-.5||y>selected.scene.height-.5||z<0||z>3)
      return deny('outside-the-current-joint-scene');
    if(z!==0||jump===true||seat.body.z!==0)return deny('outside-original-private-salt-dry-motion');
    const walk=(px:number,py:number)=>scene.walking[Math.floor(py)*scene.engineSize+Math.floor(px)]===true;
    const ax=seat.body.x,ay=seat.body.y,dx=x-ax,dy=y-ay;
    if(![ax,ay,dx,dy].every(Number.isFinite)||Math.hypot(dx,dy)>.19||
        ![0,.25,.5,.75,1].every(t=>walk(ax+t*dx,ay+t*dy)))
      return deny('outside-original-private-salt-dry-motion');
    const check=nativeActor(s);
    if(!check||check.member!==seat.member||check.body!==seat.body||check.frame!==seat.frame||
        check.body.x!==ax||check.body.y!==ay||check.body.z!==0)
      return deny('joint-move-owner-changed');
    const retreatBefore=beforeRetreat(s);
    const verdict=room.applyMove(ownerId,{x,y,z,tick,speedMul:1});
    const now=nativeActor(s);
    if(!now||now.body!==seat.body||now.member!==seat.member||now.frame!==seat.frame||
        !walk(now.body.x,now.body.y)||now.body.z!==0){
      retreat=null;
      return deny('joint-move-unconfirmed');
    }
    afterRetreat(s,retreatBefore,'move',verdict.allowed===true&&verdict.worldRejected!==true);
    return Object.freeze({status:'private-joint-native-move' as const,verdict,
      pose:Object.freeze({x:now.body.x,y:now.body.y,z:now.body.z}),frame:now.frame});
  }
  function advanceExact(s:S){
    const before=nativeActor(s);
    if(!before||!keeper||!room.hasAnyOnlineConnection()||room.members.size!==1||
        world.ordinaryAssetCommitUnknownFor(store,roomId))return deny('no-actual-ready-joint-room-frame');
    const retreatBefore=beforeRetreat(s);
    writes='advance';
    // Original scheduler path, not a simulated frame number. The private
    // Salt Keeper consumes exactly the one resulting authoritative native frame.
    room.step(null);
    const next=nativeActor(s);
    if(!next||next.member!==before.member||next.body!==before.body||next.frame!==before.frame+1||
        world.ordinaryAssetCommitUnknownFor(store,roomId))throw Error('Joint native room frame not confirmed');
    if(keeper.afterActualFrame(s,before.frame)!==true)
      throw Error('Native room advanced but the private Salt Keeper frame was not confirmed; never replay it');
    const after=nativeActor(s);
    if(!after||after.member!==next.member||after.body!==next.body||after.frame!==next.frame)
      throw Error('Joint physical Salt Keeper phase not confirmed');
    afterRetreat(s,retreatBefore,'frame',true);
    return Object.freeze({status:'private-joint-native-frame' as const,frame:after.frame});
  }
  function nativeWildAttack(s:S,target:unknown){
    const a=nativeActor(s);
    if(!a||!keeper)return deny('missing-real-private-salt-joint-target');
    writes='wildlife'; // Retain an unknown attack outcome, not a SQLite write lease.
    const verdict=keeper.attackWildlife(s,target),q=nativeActor(s);
    if(!q||q.body!==a.body||q.member!==a.member||q.frame!==a.frame||
        world.ordinaryAssetCommitUnknownFor(store,roomId))throw Error('Joint native Salt wildlife action unknown');
    return verdict;
  }
  function finishExact(s:S){
    const a=nativeActor(s);
    if(!a||!binding||!keeper||!outlet||!sourceRoom())return deny('no-valid-joint-owner-to-finish');
    writes='park';
    if(!room.saveWorldNow('leave')||!exactSaved()||!nativeActor(s))throw Error('Joint owner final map/profile save unknown');
    const release=db.transaction(()=>{
      if(!native(true)||!sourceRoom()||!binding?.pin.current()||!isPhase('occupied',1))
        throw Error('Changed original joint owner before final checkpoint');
      const confirmRemoval=room.checkpointVisit(store,ownerId);
      if(!binding?.pin.current()||db.run('UPDATE '+ownerSlot+" SET phase='parked' WHERE "+selector+
          " AND phase='occupied' AND visit=1",marker).changes!==1||!isPhase('parked',1)||!native(true))
        throw Error('Joint owner final native checkpoint not proved');
      return confirmRemoval;
    });
    if(!native(false)||!sourceRoom()||!isPhase('parked',1)||!binding.pin.current()||
        !release()||room.members.size||world.physics.bodies.has(ownerId)||room.playerState(ownerId))
      throw Error('Joint original owner removal not confirmed');
    binding=null;
    keeper.close();keeper=null;outlet.close();outlet=null;
    writes='finish';
    const finalTick=room.state.meta.tick,finalFrame=world.frame;
    if(!finishNativePhase(false)||!Number.isSafeInteger(finalTick)||finalTick<0||!Number.isSafeInteger(finalFrame)||finalFrame<0)
      throw Error('Unknown native Salt final clock');
    if(!room.saveWorldNow('dispose')||!exactSaved()||!room.closeSavedEmptyVisit(store)||
        !sourceRoom()||!native(false))throw Error('Private joint final closed checkpoint unknown');
    // The old Room's world_tick is throttled to every twenty real frames;
    // neither its final dispose nor closeSavedEmptyVisit writes that column.
    // Retain the actual last Room tick in this same final owner transition.
    // The true World terrain frame may be older and is not rewritten here.
    const finalNative=()=>room.status===RoomStatus.CLOSED&&room.state.meta.tick===finalTick&&world.frame===finalFrame&&
      room.lastSaveReport?.tick===finalTick&&room.members.size===0&&world.playerCount===0&&!world.physics.bodies.has(ownerId);
    const at=clock.nowMs(),prior=getRoom(originalStore,roomId);
    if(!finalNative()||!prior||!Number.isSafeInteger(at)||at<0||!Number.isSafeInteger(prior.world_tick)||
        prior.world_tick<0||prior.world_tick>finalTick||!Number.isSafeInteger(prior.last_active_at)||at<prior.last_active_at)
      throw Error('Unknown native Salt terminal row clock');
    function savedTerminalClock(){
      const row=getRoom(originalStore,roomId);
      return sourceRoom()&&finalNative()&&row?.world_tick===finalTick&&row.last_active_at===at;
    }
    if(!finishNativePhase(false))throw Error('Unknown native Salt final root entry');
    db.transaction(()=>{
      if(!native(true)||!sourceRoom()||!isPhase('parked',1)||!finalNative()||!finishNativePhase(true)||
          touchRoom(store,roomId,finalTick,at)!==1||!savedTerminalClock()||!finishNativePhase(true)||
          db.run('UPDATE '+ownerSlot+" SET phase='closed' WHERE "+selector+
          " AND phase='parked' AND visit=1",marker).changes!==1||!isPhase('closed',1)||
          !native(true)||!savedTerminalClock()||!finishNativePhase(true))throw Error('Joint close not confirmed');
    });
    if(!native(false)||!isPhase('closed',1)||!savedTerminalClock()||!finishNativePhase(false))
      throw Error('Joint close outcome unknown');
    withdrawn=true;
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
    diagnoseT3Own:(session:S,request:unknown)=>run(session,'diagnose',()=>guardedWork(session,'diagnose',request)),
    repairT3Own:(session:S,faultRequest:unknown,request:unknown)=>
      run(session,'repair',()=>guardedWork(session,'repair',faultRequest,request)),
    readOwnT3Work:(session:S,request:unknown)=>run(session,'read',()=>outlet?.readOwn(session,request)??deny('no-native-salt-outlet'),true),
    readOwnT3PairHistory:(session:S,faultRequest:unknown,repairRequest:unknown)=>
      run(session,'read',()=>outlet?.readOwnPairHistory(session,faultRequest,repairRequest)??deny('no-native-salt-outlet')),
    challengeT4Own:(session:S)=>run(session,'challenge',()=>keeper?.challenge(session)??deny('no-native-salt-keeper')),
    crankT4Own:(session:S,request:unknown)=>run(session,'work',()=>guardedWork(session,'work',request)),
    attackT4KeeperOwn:(session:S,target:unknown)=>run(session,'strike',()=>keeper?.attackKeeper(session,target)??deny('no-native-salt-keeper')),
    readT4KeeperOwn:(session:S)=>run(session,'read',()=>ownT4Read(session)),
    // Private actual rendering callback only; never a client's transport echo.
    noteT4WarningFromTrustedPresenter:(session:S,warning:LocalLaneCue)=>
      run(session,'deliver',()=>keeper?.deliveredWarning(session,warning)??false),
    attackNativeWildlifeOwn:(session:S,target:unknown)=>run(session,'wildlife',()=>nativeWildAttack(session,target)),
    finishOwner:(session:S)=>run(session,'finish',()=>finishExact(session)),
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
      withdrawn=true;
      // Never guess at a final profile save, stop the closed private object.
      keeper?.close();outlet?.close();
      return true;
    },
  });
}

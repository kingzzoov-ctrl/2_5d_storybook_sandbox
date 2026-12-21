/** Private to the explicit two-room host. A visit alone never authorizes a
 * freshly constructed world to overwrite the previous installation's save. */
import { createHash, randomUUID } from 'node:crypto';
import { SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import {
  BLOB_MAX_BYTES, observePlayerLedger, PLAYER_EQUIPMENT_TABLE, STARTING_INVENTORY_TABLE, WORLD_STATE_TABLE,
  type KeyParts, type Row,
} from '../db/repo.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { CAP, packFluidAmounts, readFluidAmounts } from '../world/fluid.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';

import type { LowlandsArea as Area } from './r2_lowlands_gates.ts';
const table='r2_lowlands_character_writer_v1';
const guarded=new Set(['users','room_players',PLAYER_EQUIPMENT_TABLE,STARTING_INVENTORY_TABLE]);
const scope='world_save=? AND save_epoch=? AND content_rev=? AND actor=? AND owner=? AND room_id=? AND region=? AND map=? AND visit=?';
function requireOne(changes:number) {
  if(changes!==1)throw Error('Lowlands character write was not confirmed');
}
function digest(raw:unknown) {
  if(typeof raw!=='string')throw Error('Invalid character ledger');
  return createHash('sha256').update(raw).digest('hex');
}

const sameBytes=(actual:unknown,expected:Uint8Array)=>actual instanceof Uint8Array&&
  actual.length===expected.length&&actual.every((byte,i)=>byte===expected[i]);
type FinalFluidPin={
  readonly live:()=>boolean;
  readonly origin:(row:Row)=>boolean;
  readonly prior:Uint8Array|null;
  readonly levels:Uint8Array;
};

/** Intercept native DbLike writes, including period saves, starter rollback
 * and reconnect refreshes. Nested transactions use the driver's savepoints.
 * Never let a top-level check done before BEGIN stand in for this check. */
class RoomDb extends SqliteDb {
  private readonly room:string;
  private readonly check:(actor:string,inventory?:unknown)=>void;
  private finalFluid:FinalFluidPin|null=null;
  constructor(db:SqlConnection,room:string,check:(actor:string,inventory?:unknown)=>void) {
    super(db);
    this.room=room;
    this.check=check;
  }
  private write<T>(name:string,key:Row,patch:Row|undefined,apply:()=>T):T {
    if(!guarded.has(name))return apply();
    const column=name==='users'?'id':'user_id', actor=key[column];
    if(typeof actor!=='string'||(name==='room_players'&&key.room_id!==this.room)||
        (patch&&(column in patch||'room_id' in patch)))throw Error('Invalid character key');
    return this.transaction(()=>{
      this.check(actor);
      const inventory=name==='users'?(patch??key).inventory_json:undefined;
      const before=inventory===undefined?undefined:observePlayerLedger(this,actor);
      if(before&&before.kind!=='missing-user'&&before.kind!=='uninitialized'&&
          before.kind!=='canonical-positive'&&before.kind!=='canonical-empty')
        throw Error('Unknown original character ledger');
      const result=apply();
      if(typeof result==='number')requireOne(result);
      else if(this.connection().get('SELECT changes() AS n',[])?.n!==1)throw Error('Missing character insert');
      if(before?.ledger) {
        // These three sections share users.inventory_json with the bag.
        // A missing quest registry must never erase previously committed facts.
        const after=observePlayerLedger(this,actor).ledger;
        if(!after||after.mainline<before.ledger.mainline||
            before.ledger.witness.some(id=>!after.witness.includes(id))||
            Object.entries(before.ledger.quests).some(([id,code])=>(after.quests[id]??0)<code))
          throw Error('Lowlands progress would regress');
      }
      this.check(actor,inventory);
      return result;
    });
  }
  /** The empty room's existing native dispose save, not a second writer.
   * A small room can omit a new water page while saving changed terrain. */
  saveFinalWorld(world:WorldSim,owns:()=>boolean,save:()=>boolean):boolean {
    const db=this.connection();
    const {grid,fluid,frame,sizeCells,worldSeed,biomeName}=world;
    if(this.finalFluid||db.isTransactionActive?.()!==false||!owns()||
        world.roomId!==this.room||sizeCells===512||fluid.width!==sizeCells||fluid.height!==sizeCells||
        fluid.amount.length!==sizeCells*sizeCells||12+fluid.amount.length*4>BLOB_MAX_BYTES)return false;
    if(fluid.amount.some((n,i)=>n<0||n>CAP||(n>0&&(fluid.solid[i]!==0||
        grid.isSolidAt(i%sizeCells,Math.floor(i/sizeCells))))))return false;
    const levels=packFluidAmounts(fluid),wet=fluid.amount.some(n=>n>0);
    const chunks=[...grid.chunks].map(([key,chunk])=>({key,chunk,version:chunk.version}));
    const origin=(row:Row)=>row.room_id===this.room&&row.seed===worldSeed&&
      row.size_cells===sizeCells&&row.biome===biomeName;
    const live=()=>owns()&&world.roomId===this.room&&world.grid===grid&&world.fluid===fluid&&
      world.frame===frame&&world.worldSeed===worldSeed&&world.sizeCells===sizeCells&&world.biomeName===biomeName&&
      grid.chunks.size===chunks.length&&chunks.every(({key,chunk,version})=>
        grid.chunks.get(key)===chunk&&chunk.version===version)&&sameBytes(packFluidAmounts(fluid),levels);
    const table=db.get('SELECT type FROM main.sqlite_master WHERE name=?',[WORLD_STATE_TABLE]);
    if(table&&table.type!=='table')return false;
    const old=table?this.get(WORLD_STATE_TABLE,{room_id:this.room}):undefined;
    if(old&&!origin(old))return false;
    let prior:Uint8Array|null=null;
    if(old&&old.fluid_blob!==null){
      const raw=old.fluid_blob, parsed=raw instanceof Uint8Array?readFluidAmounts(raw):null;
      if(!(raw instanceof Uint8Array)||!parsed||parsed.width!==sizeCells||parsed.height!==sizeCells||
          parsed.amount.some(n=>n<0||n>CAP))return false;
      prior=Uint8Array.from(raw);
    }
    if(!live()||db.isTransactionActive?.()!==false)return false;
    this.finalFluid={live,origin,prior,levels};
    try {
      if(!save()||!live()||db.isTransactionActive?.()!==false)return false;
      const row=this.get(WORLD_STATE_TABLE,{room_id:this.room});
      return !!row&&origin(row)&&(sameBytes(row.fluid_blob,levels)||
        (row.fluid_blob===null&&!wet&&prior===null))&&live()&&db.isTransactionActive?.()===false;
    } finally {this.finalFluid=null;}
  }
  override insert(name:string,row:Row) {
    return this.write(name,row,undefined,()=>super.insert(name,row));
  }
  override update(name:string,key:KeyParts,patch:Row) {
    const final=this.finalFluid, prior=final?.prior;
    if(final&&prior&&name===WORLD_STATE_TABLE&&patch.fluid_blob===null){
      const db=this.connection();
      if(key.room_id!==this.room||!final.origin(patch)||!final.live()||
          db.isTransactionActive?.()!==false)throw Error('Unconfirmed Lowlands final water scope');
      const committed=this.transaction(()=>{
        const before=super.get(name,key);
        if(db.isTransactionActive?.()!==true||!final.live()||!before||!final.origin(before)||
            !sameBytes(before.fluid_blob,prior)||!sameBytes(before.fluid_blob,final.levels))
          throw Error('Unconfirmed original Lowlands water page');
        // NULL from this native omission is not a command to clear water.
        // Keep the exact row bytes in place; a real new page is never replaced.
        const {fluid_blob:_omitted,...rest}=patch;
        const changed=super.update(name,key,rest);
        const row=super.get(name,key);
        if(changed!==1||!row||!final.origin(row)||row.frame!==rest.frame||
            row.updated_at!==rest.updated_at||!sameBytes(row.fluid_blob,prior)||!final.live()||
            db.isTransactionActive?.()!==true)throw Error('Unconfirmed Lowlands final water row');
        return changed;
      });
      if(db.isTransactionActive?.()!==false)throw Error('Unconfirmed Lowlands final water commit');
      return committed;
    }
    return this.write(name,key,patch,()=>super.update(name,key,patch));
  }
  override delete(name:string,key:KeyParts) {
    return this.write(name,key,undefined,()=>super.delete(name,key));
  }
}

export function bindLowlandsWriters(db:SqlConnection,domain:FormalDawnCreekDomain,
    rooms:Record<Area,string|undefined>,maps:Record<Area,string>,available:()=>boolean,canWrite:()=>boolean) {
  // users.id is file-wide. Scoping the PK by room, epoch or revision would
  // allow two owners to mutate the same users row. No expiry or login takeover.
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    actor TEXT PRIMARY KEY, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL,
    owner TEXT NOT NULL, room_id TEXT NOT NULL, region TEXT NOT NULL, map TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit>=0), ledger_hash TEXT, profile_room TEXT, profile_hash TEXT
  ) STRICT`);
  const owner=randomUUID(), base=[domain.worldSaveId,domain.saveEpoch,domain.contentRevision];
  const mounted=new Map<string,{region:Area;visit:number}>();
  function roomFor(region:Area){
    const room=rooms[region];
    if(!room)throw Error('Inactive Lowlands room');
    return room;
  }
  const args=(actor:string,region:Area,visit:number)=>[...base,actor,owner,roomFor(region),region,maps[region],visit];
  function requireTransaction() {
    if(!available()||!canWrite()||db.isTransactionActive?.()!==true)throw Error('Lost Lowlands write boundary');
  }
  // A precreated account may own a real bag. Without a source room,
  // never overwrite other profile fields with a default WorldSim body.
  function pristine(actor:string) {
    const saved=db.get(`SELECT
      EXISTS(SELECT 1 FROM users WHERE id=? AND NOT (
        level=1 AND exp=0 AND hp=100 AND max_hp=100 AND talent_json='[]' AND
        pos_x=0 AND pos_y=0 AND pos_z=0 AND dir=0 AND state_flag=0 AND
        weapon_id IS NULL AND ai_weapon_recipe_hash IS NULL AND held_item_id IS NULL AND
        carrying_entity_id IS NULL AND home_room_id IS NULL)) AS changed,
      EXISTS(SELECT 1 FROM room_players WHERE user_id=?) AS seated,
      EXISTS(SELECT 1 FROM sqlite_schema WHERE name=?) AS gear`,[actor,actor,PLAYER_EQUIPMENT_TABLE]);
    // The optional runtime table is installed lazily on the first world save.
    return saved?.changed===0&&saved.seated===0&&(saved.gear===0||
      (saved.gear===1&&db.get(`SELECT count(*) AS n FROM ${PLAYER_EQUIPMENT_TABLE} WHERE user_id=?`,[actor])?.n===0));
  }
  function stored(actor:string) {
    const user=db.get('SELECT inventory_json FROM users WHERE id=?',[actor]);
    return user?digest(user.inventory_json):null;
  }
  function profileDigest(actor:string,room:string) {
    const profile=db.get(`SELECT u.level,u.exp,u.hp,u.talent_json,u.dir,u.held_item_id,e.equipment_json,p.snapshot_blob
      FROM users u JOIN ${PLAYER_EQUIPMENT_TABLE} e ON e.user_id=u.id
      JOIN room_players p ON p.user_id=u.id WHERE u.id=? AND p.room_id=?`,[actor,room]);
    if(!profile||!(profile.snapshot_blob instanceof Uint8Array)||!profile.snapshot_blob.length||
        typeof profile.equipment_json!=='string'||!profile.equipment_json)throw Error('Missing character profile');
    const {snapshot_blob,...fields}=profile;
    return createHash('sha256').update(JSON.stringify(fields)).update(snapshot_blob).digest('hex');
  }
  function receipt(actor:string,region:Area,visit:number,checkProfile=false) {
    if(!available())throw Error('Closed Lowlands writer');
    const row=db.get(`SELECT ledger_hash,profile_room,profile_hash FROM ${table}
      JOIN r2_dawn_creek_active_visit USING(world_save,save_epoch,content_rev,actor,region,map,visit)
      WHERE ${scope}`,args(actor,region,visit));
    if(!row||row.ledger_hash!==stored(actor)||
       (row.profile_room!==null&&(typeof row.profile_room!=='string'||!Object.values(rooms).includes(row.profile_room)))||
       (visit>0&&row.profile_room===null))throw Error('Stale Lowlands character or visit');
    if(checkProfile&&typeof row.profile_room==='string'&&row.profile_hash!==profileDigest(actor,row.profile_room))
      throw Error('Changed handoff profile');
    return row.profile_room as string|null;
  }
  function check(region:Area,actor:string,inventory?:unknown) {
    requireTransaction();
    const seat=mounted.get(actor);
    if(!seat||seat.region!==region)throw Error('No mounted Lowlands writer');
    if(inventory!==undefined) {
      const kind=observePlayerLedger(adapters[region],actor).kind;
      if(kind!=='canonical-empty'&&kind!=='canonical-positive'&&kind!=='uninitialized')
        throw Error('Unconfirmed Lowlands inventory');
      requireOne(db.run(`UPDATE ${table} SET ledger_hash=? WHERE ${scope}`,
        [digest(inventory),...args(actor,region,seat.visit)]).changes);
    }
    receipt(actor,region,seat.visit);
    requireTransaction();
  }
  const adapter=(region:Area)=>new RoomDb(db,roomFor(region),(actor,inventory)=>check(region,actor,inventory));
  const highBank=rooms['orchard-valley']?adapter('orchard-valley'):null;
  const adapters={'dawn-town':adapter('dawn-town'),'creek-bay':adapter('creek-bay'),
    get 'orchard-valley'():RoomDb{
      if(!highBank)throw Error('Orchard writer is not installed');
      return highBank;
    },
  };
  return {
    adapters,
    pristine,
    /** Only called immediately after INSERT of visit zero, never on a restore. */
    begin(actor:string) {
      requireTransaction();
      if(!pristine(actor))throw Error('Existing profile has no verified Lowlands source');
      const region='dawn-town';
      requireOne(db.run(`INSERT INTO ${table}
        (world_save,save_epoch,content_rev,actor,owner,room_id,region,map,visit,ledger_hash)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,[...args(actor,region,0),stored(actor)]).changes);
      receipt(actor,region,0);
      requireTransaction();
    },
    mount(actor:string,region:Area,visit:number) {
      if(mounted.has(actor))throw Error('Already mounted');
      const profileRoom=receipt(actor,region,visit,true);
      if(profileRoom===null&&!pristine(actor))throw Error('Cannot initialize an existing character');
      mounted.set(actor,{region,visit});
      return profileRoom;
    },
    /** Switch the local write guard only while the old member is frozen.
     * Restore it on abort only with the old durable visit and hash present. */
    reserve(actor:string,from:Area,visit:number,to:Area) {
      requireTransaction();
      const previous=mounted.get(actor);
      if(from===to||!previous||previous.region!==from||previous.visit!==visit)
        throw Error('Missing source writer');
      const profileRoom=receipt(actor,to,visit+1,true);
      if(profileRoom!==rooms[from])throw Error('Wrong crossing profile');
      const pending={region:to,visit:visit+1};
      mounted.set(actor,pending);
      return {profileRoom,restore(){
        if(mounted.get(actor)!==pending||db.isTransactionActive?.()!==false)return false;
        receipt(actor,from,visit);
        mounted.set(actor,previous);
        return true;
      }};
    },
    current(actor:string,region:Area,visit:number) {
      const seat=mounted.get(actor);
      if(!seat||seat.region!==region||seat.visit!==visit)return false;
      try {receipt(actor,region,visit);return true;} catch {return false;}
    },
    /** Commit the source of the final reconnect blob even for a same-room exit.
     * reserve() may stage a target writer, never publish a member here. */
    move(actor:string,region:Area,visit:number,to:Area) {
      check(region,actor);
      const next=to===region?visit:visit+1;
      const profile=profileDigest(actor,roomFor(region));
      requireOne(db.run(`UPDATE ${table} SET profile_room=room_id,profile_hash=?,room_id=?,region=?,map=?,visit=? WHERE ${scope}`,
        [profile,roomFor(to),to,maps[to],next,...args(actor,region,visit)]).changes);
      requireTransaction();
    },
    verify(actor:string,region:Area,visit:number) {
      requireTransaction();
      receipt(actor,region,visit,true);
      requireTransaction();
    },
    unmount(actor:string) {mounted.delete(actor);},
  };
}

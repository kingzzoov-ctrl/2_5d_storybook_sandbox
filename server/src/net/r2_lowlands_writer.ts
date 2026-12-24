/** Private to the explicit two-room host. A visit alone never authorizes a
 * freshly constructed world to overwrite the previous installation's save. */
import { createHash, randomUUID } from 'node:crypto';
import {
  R2_PRIVATE_DAWN_RESIDENTS_EDITION, R2_PRIVATE_REGIONAL_WORKSHOP_MARKER, isPrivateFreshDawnResidentSource, SqliteDb,
  type SqlConnection,
} from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable } from '../db/r2_native_creek_witness_schema.ts';
import {
  observePlayerLedger, PLAYER_EQUIPMENT_TABLE, STARTING_INVENTORY_TABLE,
  type KeyParts, type Row,
} from '../db/repo.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';

import type { LowlandsArea as Area } from './r2_lowlands_gates.ts';
const table='r2_lowlands_character_writer_v1';
const writerDdl=`CREATE TABLE IF NOT EXISTS ${table} (
    actor TEXT PRIMARY KEY, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL,
    owner TEXT NOT NULL, room_id TEXT NOT NULL, region TEXT NOT NULL, map TEXT NOT NULL,
    visit INTEGER NOT NULL CHECK(visit>=0), ledger_hash TEXT, profile_room TEXT, profile_hash TEXT
  ) STRICT`;
const guarded=new Set(['users','room_players',PLAYER_EQUIPMENT_TABLE,STARTING_INVENTORY_TABLE]);
const scope='world_save=? AND save_epoch=? AND content_rev=? AND actor=? AND owner=? AND room_id=? AND region=? AND map=? AND visit=?';
function requireOne(changes:number) {
  if(changes!==1)throw Error('Lowlands character write was not confirmed');
}
function digest(raw:unknown) {
  if(typeof raw!=='string')throw Error('Invalid character ledger');
  return createHash('sha256').update(raw).digest('hex');
}

/** Intercept native DbLike writes, including period saves, starter rollback
 * and reconnect refreshes. Nested transactions use the driver's savepoints.
 * Never let a top-level check done before BEGIN stand in for this check. */
class RoomDb extends SqliteDb {
  private readonly room:string;
  private readonly check:(actor:string,inventory?:unknown)=>void;
  private bambooFrameHold:(()=>void)|null=null;
  private bambooUnconfirmed=false;
  private dawnResidentFrame=false;
  private dawnResidentWriter:Readonly<{held:()=>boolean;hold:()=>void}>|null=null;
  constructor(db:SqlConnection,room:string,check:(actor:string,inventory?:unknown)=>void) {
    super(db);
    this.room=room;
    this.check=check;
  }
  holdPrivateBambooFrame(){
    if(!this.room.startsWith('r2:windpass-active:')||this.bambooUnconfirmed)return;
    this.bambooUnconfirmed=true;
    try{this.bambooFrameHold?.();}catch{/* Same native source remains held. */}
  }
  runPrivateBambooFrame(hold:()=>void,run:()=>boolean):boolean {
    if(!this.room.startsWith('r2:windpass-active:')||this.bambooFrameHold!==null||
      this.bambooUnconfirmed||this.connection().isTransactionActive?.()!==false)return false;
    this.bambooFrameHold=hold;
    try{return run()===true&&!this.bambooUnconfirmed;}
    catch(error){this.holdPrivateBambooFrame();throw error;}
    finally{this.bambooFrameHold=null;}
  }
  bindPrivateDawnResidentWriter(guard:Readonly<{held:()=>boolean;hold:()=>void}>):void {
    const raw=this.connection(), tag=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
    if(this.dawnResidentWriter!==null||!/^r2:dawn:[A-Za-z0-9._-]{1,88}$/.test(this.room)||
       !isPrivateFreshDawnResidentSource(raw)||raw.isTransactionActive?.()!==false||
       raw.get('SELECT map_version FROM main.'+tag+' WHERE singleton=1',[])?.map_version!==R2_PRIVATE_DAWN_RESIDENTS_EDITION||
       raw.get('SELECT room FROM main.r2_dawn_native_roster_v1 WHERE slot=1',[])?.room!==this.room||guard.held())
      throw Error('Cannot bind a non-private Dawn resident writer');
    this.dawnResidentWriter=Object.freeze({held:guard.held,hold:guard.hold});
  }
  runPrivateDawnResidentFrame(run:()=>void):boolean {
    const g=this.dawnResidentWriter,raw=this.connection();
    if(!g||this.dawnResidentFrame||g.held()||raw.isTransactionActive?.()!==false)return false;
    this.dawnResidentFrame=true;
    try{
      run();
      if(g.held()||raw!==this.connection()||raw.isTransactionActive?.()!==false){g.hold();return false;}
      return true;
    }catch{g.hold();return false;}
    finally{this.dawnResidentFrame=false;}
  }
  private watchBambooWrite<T>(op:()=>T):T {
    const dawn=this.dawnResidentWriter;
    if(dawn?.held())throw Error('The private Dawn resident writer is held');
    if(dawn!==null&&this.dawnResidentFrame){
      try{
        const raw=this.connection(),before=raw.isTransactionActive?.();
        if(before!==true&&before!==false)throw Error('Native Dawn writer boundary unknown');
        const result=op();
        if(dawn.held()||raw!==this.connection()||raw.isTransactionActive?.()!==before)
          throw Error('Unconfirmed original operation in private Dawn frame');
        return result;
      }catch(error){dawn.hold();throw error;}
    }
    if(this.bambooUnconfirmed)throw Error('The private moving Windpass writer is held');
    if(this.bambooFrameHold===null)return op();
    try{return op();}catch(error){this.holdPrivateBambooFrame();throw error;}
  }
  override exec(sql:string):void {
    this.watchBambooWrite(()=>super.exec(sql));
  }
  override transaction<T>(fn:()=>T):T {
    return this.watchBambooWrite(()=>{
      if(this.bambooFrameHold===null)return super.transaction(fn);
      const root=this.connection(),before=root.isTransactionActive?.();
      if(before!==true&&before!==false)throw Error('Private moving Windpass transaction entry unknown');
      const out=super.transaction(fn);
      if(root.isTransactionActive?.()!==before)throw Error('Private moving Windpass transaction exit unknown');
      return out;
    });
  }
  private write<T>(name:string,key:Row,patch:Row|undefined,apply:()=>T):T {
    return this.watchBambooWrite(()=>{
      const dawn=this.dawnResidentWriter;
      if(dawn!==null&&name==='rooms'&&(key.id!==this.room||(patch!==undefined&&'id' in patch))){
        dawn.hold();throw Error('Wrong original Dawn room write');
      }
      const result=this.writeOriginal(name,key,patch,apply);
      if(dawn!==null&&name==='rooms'&&
          (typeof result==='number'?result!==1:this.connection().get('SELECT changes() AS n',[])?.n!==1)){
        dawn.hold();throw Error('Private Dawn original room row is unconfirmed');
      }
      if(this.bambooFrameHold!==null&&name==='rooms'&&(key.id!==this.room||
          (typeof result==='number'?result!==1:this.connection().get('SELECT changes() AS n',[])?.n!==1)))
        throw Error('Private moving Windpass native room row write is unknown');
      return result;
    });
  }
  private writeOriginal<T>(name:string,key:Row,patch:Row|undefined,apply:()=>T):T {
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
  override insert(name:string,row:Row) {
    return this.write(name,row,undefined,()=>super.insert(name,row));
  }
  override update(name:string,key:KeyParts,patch:Row) {
    return this.write(name,key,patch,()=>super.update(name,key,patch));
  }
  override delete(name:string,key:KeyParts) {
    return this.write(name,key,undefined,()=>super.delete(name,key));
  }
}

export function bindLowlandsWriters(db:SqlConnection,domain:FormalDawnCreekDomain,
    rooms:Record<Exclude<Area,'crimson-windpass'|'night-kiln'>,string|undefined>&Partial<Record<'crimson-windpass'|'night-kiln',string>>,
    maps:Record<Exclude<Area,'crimson-windpass'|'night-kiln'>,string>&Partial<Record<'crimson-windpass'|'night-kiln',string>>,
    available:()=>boolean,canWrite:()=>boolean) {
  // users.id is file-wide. Scoping the PK by room, epoch or revision would
  // allow two owners to mutate the same users row. No expiry or login takeover.
  db.exec(writerDdl);
  const owner=randomUUID(), base=[domain.worldSaveId,domain.saveEpoch,domain.contentRevision];
  const mounted=new Map<string,{region:Area;visit:number}>();
  function roomFor(region:Area){
    const room=rooms[region];
    if(!room)throw Error('Inactive Lowlands room');
    return room;
  }
  const args=(actor:string,region:Area,visit:number)=>{
    const map=maps[region];if(!map)throw Error('Inactive Lowlands map');
    return [...base,actor,owner,roomFor(region),region,map,visit];
  };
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
    return readMountedReceipt(actor,region,visit,checkProfile);
  }
  function readMountedReceipt(actor:string,region:Area,visit:number,checkProfile:boolean) {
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
  const windpass=rooms['crimson-windpass']?adapter('crimson-windpass'):null;
  const kiln=rooms['night-kiln']?adapter('night-kiln'):null;
  const adapters={'dawn-town':adapter('dawn-town'),'creek-bay':adapter('creek-bay'),
    get 'night-kiln'():RoomDb{
      if(!kiln)throw Error('Private K0 writer is not installed');
      return kiln;
    },
    get 'crimson-windpass'():RoomDb{
      if(!windpass)throw Error('Windpass writer is not installed');
      return windpass;
    },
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
    /** Read the existing actor-wide writer key, never acquire or renew it.
     * The outer original runtime separately pins file, visit and native body.
     * The stored profile may be the last handoff, not this tick's live position. */
    pinOriginalPublishedWriter(actor:string,region:Exclude<Area,'crimson-windpass'|'night-kiln'>,visit:number) {
      const seat=mounted.get(actor);
      if(seat?.region!==region||seat.visit!==visit||db.isTransactionActive?.()!==false)return null;
      const current=()=>{
        if(mounted.get(actor)!==seat||db.isTransactionActive?.()!==false)return false;
        try{
          if(!exactOriginalCreekWitnessTable(db,table,writerDdl,true,true))return false;
          const rows=db.all(`SELECT w.ledger_hash,w.profile_room,w.profile_hash
            FROM main.${table} w JOIN main.r2_dawn_creek_active_visit
              USING(world_save,save_epoch,content_rev,actor,region,map,visit)
            WHERE ${scope} LIMIT 2`,args(actor,region,visit));
          const actors=db.all('SELECT id,inventory_json FROM main.users WHERE id=? LIMIT 2',[actor]);
          const row=rows[0],self=actors[0],profile=row?.profile_room;
          return rows.length===1&&actors.length===1&&!!row&&!!self&&self.id===actor&&row.ledger_hash===digest(self.inventory_json)&&
            (profile===null?visit===0&&region==='dawn-town'&&row.profile_hash===null:
              typeof profile==='string'&&Object.values(rooms).includes(profile)&&
                typeof row.profile_hash==='string'&&/^[0-9a-f]{64}$/.test(row.profile_hash))&&
            mounted.get(actor)===seat&&db.isTransactionActive?.()===false;
        }catch{return false;}
      };
      return current()?current:null;
    },
    /** No external verifier. Re-read only the original first Dawn writer and
     * its real main visit after the caller's separate transport/owner checks. */
    pinOriginalCommittedFirstDawnWriter(actor:string) {
      const region='dawn-town',seat=mounted.get(actor);
      if(seat?.region!==region||seat.visit!==0)return null;
      const current=()=>{
        if(mounted.get(actor)!==seat||db.isTransactionActive?.()!==false)return false;
        try{
          return exactOriginalCreekWitnessTable(db,table,writerDdl,true,true)&&
            readMountedReceipt(actor,region,0,false)===null&&mounted.get(actor)===seat&&db.isTransactionActive?.()===false;
        }catch{return false;}
      };
      return current()?current:null;
    },
    /** No callbacks: the original mounted writer and main-store visit through C1's own commit. */
    pinCreekWitnessWriter(actor:string,visit:number){
      const region='creek-bay',seat=mounted.get(actor);
      if(seat?.region!==region||seat.visit!==visit)return null;
      const current=(inside:boolean)=>{
        if(mounted.get(actor)!==seat||db.isTransactionActive?.()!==inside)return false;
        try{
          if(!exactOriginalCreekWitnessTable(db,table,writerDdl,true,true))return false;
          const proof=db.all(`SELECT ledger_hash,profile_room FROM main.${table}
            JOIN main.r2_dawn_creek_active_visit USING(world_save,save_epoch,content_rev,actor,region,map,visit)
            WHERE ${scope} LIMIT 2`,args(actor,region,visit));
          const users=db.all('SELECT inventory_json FROM main.users WHERE id=? LIMIT 2',[actor]);
          const row=proof[0],user=users[0];
          return proof.length===1&&users.length===1&&!!row&&!!user&&typeof row.profile_room==='string'&&Object.values(rooms).includes(row.profile_room)&&
            row.ledger_hash===digest(user.inventory_json)&&mounted.get(actor)===seat&&db.isTransactionActive?.()===inside;
        }catch{return false;}
      };
      return current(false)?current:null;
    },
    /** No external callback, writes or authority grant. Used after the
     * privately authorized moving W0 adapter has taken its access decision. */
    pinPrivateWindpassWriter(actor:string,visit:number){
      const region='crimson-windpass',seat=mounted.get(actor);
      if(seat?.region!==region||seat.visit!==visit||!rooms[region]?.startsWith('r2:windpass-active:'))return null;
      const current=()=>{
        if(mounted.get(actor)!==seat||db.isTransactionActive?.()!==false)return false;
        try{readMountedReceipt(actor,region,visit,false);return mounted.get(actor)===seat&&db.isTransactionActive?.()===false;}
        catch{return false;}
      };
      return current()?current:null;
    },
    runPrivateWindpassBambooFrame(actor:string,visit:number,hold:()=>void,run:()=>boolean){
      const region='crimson-windpass',at=mounted.get(actor);
      if(!windpass||at?.region!==region||at.visit!==visit||db.isTransactionActive?.()!==false)return false;
      try{readMountedReceipt(actor,region,visit,false);}catch{return false;}
      if(mounted.get(actor)!==at)return false;
      return windpass.runPrivateBambooFrame(hold,run);
    },
    holdPrivateWindpassBambooFrame(){
      windpass?.holdPrivateBambooFrame();
    },
    /** Private selected south pair only. Captures the exact original mounted
     * object and native rows without availability/provider callbacks. */
    pinPrivateCreekKilnSouthWriter(actor:string,region:'creek-bay'|'night-kiln',visit:number,
        sourceProfile:string,inside:boolean,verifyHandoff:boolean){
      const seat=mounted.get(actor),kiln=rooms['night-kiln'];
      if(!seat||seat.region!==region||seat.visit!==visit||!kiln?.startsWith('r2:kiln-south-active:')||
          sourceProfile===rooms[region]||
          (sourceProfile!==rooms['dawn-town']&&sourceProfile!==rooms['creek-bay']&&sourceProfile!==kiln))return null;
      const current=(active:boolean)=>{
        try{
          if(mounted.get(actor)!==seat||db.nativeTransactionStatusSupported!==true||
              db.isTransactionActive?.()!==active||!exactOriginalCreekWitnessTable(db,table,writerDdl,true,true))
            return false;
          const rows=db.all(`SELECT ledger_hash,profile_room,profile_hash FROM main.${table}
            JOIN main.r2_dawn_creek_active_visit USING(world_save,save_epoch,content_rev,actor,region,map,visit)
            WHERE ${scope} LIMIT 2`,args(actor,region,visit));
          const users=db.all('SELECT inventory_json FROM main.users WHERE id=? LIMIT 2',[actor]),row=rows[0];
          return rows.length===1&&users.length===1&&row?.profile_room===sourceProfile&&
            row.ledger_hash===digest(users[0]?.inventory_json)&&
            (!verifyHandoff||row.profile_hash===profileDigest(actor,sourceProfile))&&
            mounted.get(actor)===seat&&db.isTransactionActive?.()===active;
        }catch{return false;}
      };
      return current(inside)?current:null;
    },
    /** The actual original locally mounted owner immediately before removal,
     * and the same persisted writer after removal. No provider, renewal,
     * resume, or new actor. The caller already pins the native file and C.
     * This is an equality key for one departure, not an archive manifest. */
    readOriginalFormalDepartureImage(actor:string,region:'dawn-town'|'creek-bay',visit:number,
        mountedHere:boolean,active:boolean):string|null {
      const room=roomFor(region),seat=mounted.get(actor);
      const phase=()=>db.nativeTransactionStatusSupported===true&&db.isTransactionActive?.()===active&&
        (mountedHere?!!seat&&seat.region===region&&seat.visit===visit&&mounted.get(actor)===seat:!mounted.has(actor));
      try{
        if(!phase()||readMountedReceipt(actor,region,visit,true)!==room)return null;
        const ledger=observePlayerLedger(adapters[region],actor);
        if(ledger.kind!=='canonical-empty'&&ledger.kind!=='canonical-positive')return null;
        const user=db.get('SELECT * FROM main.users WHERE id=?',[actor]);
        const p=db.get('SELECT * FROM main.room_players WHERE room_id=? AND user_id=?',[room,actor]);
        const bytes=p?.snapshot_blob;
        if(user?.id!==actor||typeof user.inventory_json!=='string'||!p||p.room_id!==room||p.user_id!==actor||
            p.role!=='OWNER'||!(bytes instanceof Uint8Array)||!bytes.length)return null;
        const gear=db.get('SELECT * FROM main.'+PLAYER_EQUIPMENT_TABLE+' WHERE user_id=?',[actor]);
        if(gear?.user_id!==actor||typeof gear.equipment_json!=='string')return null;
        const hash=createHash('sha256'),{snapshot_blob,...seatRow}=p;
        // No raw cookie, actor contents, native path or profile bytes escape.
        const key=hash.update(JSON.stringify([user,seatRow,gear])).update(bytes).digest('hex');
        return phase()&&readMountedReceipt(actor,region,visit,true)===room?key:null;
      }catch{return null;}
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

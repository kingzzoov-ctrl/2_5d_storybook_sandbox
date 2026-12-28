/** One owner-selected original town #513 generation. Only the actual default
 * native play assembly mounts it. No DDL, generic world recovery or public
 * right. A retiring or unknown marker never becomes an old drawer again. */
import { createHash,randomBytes } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { ORIGINAL_TOWN_OWN_STORAGE as SPEC } from '../../../shared/types/r2_original_town_own_storage.ts';
import { overworld,overworldCell } from '../../../shared/world/overworld.ts';
import { unpackTile } from '../../../shared/types/tile.ts';
import { CHUNK_W,Chunk } from '../world/chunk.ts';
import { WorldGrid } from '../world/grid.ts';
import { FluidField } from '../world/fluid.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { canFenceOriginalOrdinaryNpcJamConnection,fenceOriginalOrdinaryNpcJamConnection,
  hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,SqliteDb,type SqlConnection }
  from '../db/driver.sqlite.ts';
import { checksumOf,readSchemaSql,readWorldPersistenceSql,unpackChunkBlob,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,
  WORLD_PERSISTENCE_MIGRATION_VERSION,ordinaryFinaleTownNativeUsers,RoomStatus,type DbLike } from '../db/repo.ts';
import { ORIGINAL_TOWN_STORAGE_LEDGER_KEY,ORIGINAL_TOWN_STORAGE_GENERATION_EVENT_KIND as KIND,
  readOriginalTownStorageGeneration,type OriginalTownStorageGeneration,type OriginalTownStorageBasis }
  from '../db/original_town_own_storage_ledger.ts';
/* 这里只能做类型导入。`reset_world` 导入本模块,本模块再值导入 `room.ts` 就成环
 * (`room → action_table → reset_world`),先导入 `reset_world` 时启动即报 `resetWorld` 未初始化
 * (WS-FND-57 / 72)。挂载时要比对的原型由 `room.ts` 在类定义之后登记进来。 */
import type { RoomRuntime,WorldSaveHost } from './room.ts';
import type { ActionContext } from './actions/types.ts';
import { originalTownStorageHasWarmAlias } from './actions/open_chest.ts';
import type { OriginalNativeDepotTerrain } from './original_native_depot_cold.ts';

const ROOM='play';
const safe=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
type Marker=Readonly<{id:number;tick:number;stamp:number;raw:string;wire:OriginalTownStorageGeneration}>;
type Seen=Readonly<{kind:'absent'}>|Readonly<{kind:'unknown'}>|Readonly<{kind:'known';marker:Marker}>;
type Reset=Readonly<{noApply():void}>;
export type OriginalTownStorageNativePin=Readonly<{host:WorldSim;db:SqliteDb;raw:SqlConnection;file:string;
  basis:OriginalTownStorageBasis;current(active:boolean):boolean;
  currentStoredSite(active:boolean):boolean;currentUnstoredSite():boolean;rawIdleOrFence():boolean}>;
type Root=Readonly<{pin(actor:string):OriginalTownStorageNativePin|null;retire(ctx:ActionContext,reset:unknown):Reset|null}>;
const selected=new WeakMap<RoomRuntime,Root|null>();
const resetContexts=new WeakMap<ActionContext,RoomRuntime>();
const same=(a:Marker,b:Marker)=>a.id===b.id&&a.tick===b.tick&&a.stamp===b.stamp&&a.raw===b.raw;
const passive=Object.freeze({noApply(){/* no current active marker to restore */}});
let roomPrototype:RoomRuntime|undefined;
/** `room.ts` 在 `RoomRuntime` 定义之后调用;挂载只认这个原型的真实例,没登记就一律拒绝。 */
export function registerOriginalTownStorageRoomPrototype(prototype:RoomRuntime):void{roomPrototype=prototype;}

export function originalTownStorageSelected(room:RoomRuntime):boolean{return selected.has(room);}
export function pinOriginalTownStorage(room:RoomRuntime,actor:string):OriginalTownStorageNativePin|null{
  return selected.get(room)?.pin(actor)??null;
}
export function bindOriginalTownStorageResetContext(room:RoomRuntime,ctx:ActionContext):void{
  if(selected.has(room))resetContexts.set(ctx,room);
}
/** Called only after the old reset's own permission/confirm/seed/host checks. */
export function prepareOriginalTownStorageReset(ctx:ActionContext,reset:unknown):Reset|null|undefined{
  const room=resetContexts.get(ctx);
  if(room===undefined)return undefined;
  resetContexts.delete(ctx);
  return selected.get(room)?.retire(ctx,reset)??null;
}

function originalMainTable(raw:SqlConnection,name:string,ddl:string):boolean{
  const rows=raw.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema WHERE name COLLATE NOCASE=?',[name]);
  if(rows.length===0)return false;
  const expected=ddl.replace(/\r\n/g,'\n').match(new RegExp('^CREATE TABLE IF NOT EXISTS '+name+' \\(\\n[\\s\\S]*?^\\)(?: WITHOUT ROWID)?;','m'))?.[0];
  const normal=(s:string)=>s.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
  const row=rows[0],table=raw.all(`PRAGMA main.table_list('${name}')`,[]);
  if(!expected||rows.length!==1||row?.type!=='table'||row.name!==name||row.tbl_name!==name||
     !safe(row.rootpage)||!row.rootpage||typeof row.sql!=='string'||normal(row.sql)!==normal(expected)||
     table.length!==1||table[0]?.schema!=='main'||table[0].name!==name||table[0].type!=='table')
    throw Error('Original town storage source table is unconfirmed');
  return true;
}
function one(raw:SqlConnection,sql:string,args:readonly (string|number)[]){
  const rows=raw.all(sql,[...args]);if(rows.length>1)throw Error('Original town storage source is ambiguous');return rows[0];
}
function migration(raw:SqlConnection,version:number,name:string,ddl:string){
  const r=one(raw,'SELECT name,checksum FROM main.schema_migrations WHERE version=? LIMIT 2',[version]);
  if(r===undefined)return false;
  if(r.name!==name||r.checksum!==checksumOf(ddl))throw Error('Original town storage source schema changed');
  return true;
}

/** Actual index caller only, before the first peer. Keep the selected fixed
 * coordinate unavailable even when an old source cannot be confirmed.
 * Unselected rooms never reach this binding. */
export function mountOriginalTownStorageGeneration(room:RoomRuntime,world:WorldSaveHost,db:DbLike|null,
    terrain:OriginalNativeDepotTerrain|undefined):void{
  if(Object.getPrototypeOf(room)!==roomPrototype||room.id!==ROOM||selected.has(room))return;
  // The exact index caller selected this genuine play Room. Retain its
  // fixed-site refusal even if a later optional native/terrain proof fails.
  selected.set(room,null);
  let native:Root|null=null;
  try{
    if(!(world instanceof WorldSim)||!(db instanceof SqliteDb)||Object.getPrototypeOf(world)!==WorldSim.prototype||Object.getPrototypeOf(db)!==SqliteDb.prototype||
       world.roomId!==ROOM||world.sizeCells!==512||room.db!==db||room.worldSaveHost!==world||
       room.status!==RoomStatus.OPEN||room.state.roomId!==ROOM||room.state.players.length!==0||
       room.members.size!==0||world.playerCount!==0)return;
    native=makeRoot(room,world,db,terrain);
  }catch{/* This optional drawer is not ordinary room admission. */}
  if(native!==null)selected.set(room,native);
}

function makeRoot(room:RoomRuntime,world:WorldSim,db:SqliteDb,terrain:OriginalNativeDepotTerrain|undefined):Root|null{
  if(db.connection!==SqliteDb.prototype.connection||world.nativeAt!==WorldSim.prototype.nativeAt||
     world.blockAt!==WorldSim.prototype.blockAt||world.restoreWorldFromDb!==WorldSim.prototype.restoreWorldFromDb||
     world.resetWorld!==WorldSim.prototype.resetWorld)return null;
  const raw=SqliteDb.prototype.connection.call(db),grid=world.grid,fluid=world.fluid,physics=world.physics;
  if(!hasOriginalNodeSqliteAdapter(raw)||raw.nativeTransactionStatusSupported!==true)return null;
  const phase=(active:boolean)=>Object.getPrototypeOf(db)===SqliteDb.prototype&&db.connection===SqliteDb.prototype.connection&&
    SqliteDb.prototype.connection.call(db)===raw&&hasOriginalNodeSqliteAdapter(raw)&&
    raw.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(raw)===active;
  function rawIdleOrFence(){
    let idle=false;try{idle=phase(false);}catch{/* no idle proof */}
    if(!idle)try{if(canFenceOriginalOrdinaryNpcJamConnection(raw))fenceOriginalOrdinaryNpcJamConnection(raw);}
      catch{/* do not manufacture idle */}
    return idle;
  }
  function mainFile(){
    const files=raw.all('PRAGMA database_list',[]),main=files.filter(r=>r.name==='main'&&r.seq===0),file=main[0]?.file;
    return main.length===1&&typeof file==='string'&&file!==''&&file!==':memory:'&&
      files.every(r=>r.name==='main'||r.name==='temp'&&r.seq===1)&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined?file:null;
  }
  if(!phase(false))return null;
  const file=mainFile();if(file===null)return null;
  const initial=lstatSync(file,{bigint:true}),dv=raw.get('PRAGMA main.data_version',[])?.data_version;
  if(!initial.isFile()||initial.nlink!==1n||!safe(dv))return null;
  const seal=hash(JSON.stringify([SPEC.version,file,String(initial.dev),String(initial.ino)]));
  const baseDdl=readSchemaSql(),worldDdl=readWorldPersistenceSql();
  const roomCurrent=()=>Object.getPrototypeOf(room)===roomPrototype&&Object.getPrototypeOf(world)===WorldSim.prototype&&
    room.db===db&&room.worldSaveHost===world&&room.id===ROOM&&world.roomId===ROOM&&
    room.state.roomId===ROOM&&room.status!==RoomStatus.CLOSED&&world.sizeCells===512;
  const fileCurrent=(active:boolean)=>{
    try{
      if(!roomCurrent()||!phase(active)||mainFile()!==file||raw.get('PRAGMA main.data_version',[])?.data_version!==dv||
         !ordinaryFinaleTownNativeUsers(raw,file,active))return false;
      const now=lstatSync(file,{bigint:true});
      return now.isFile()&&now.nlink===1n&&now.dev===initial.dev&&now.ino===initial.ino&&
        raw.get('PRAGMA main.data_version',[])?.data_version===dv&&phase(active)&&roomCurrent();
    }catch{return false;}
  };
  const schemaCurrent=(active:boolean)=>{
    if(!fileCurrent(active))return false;
    return originalMainTable(raw,'schema_migrations',baseDdl)&&originalMainTable(raw,'rooms',baseDdl)&&
      originalMainTable(raw,'room_events',baseDdl)&&originalMainTable(raw,'room_chunks',baseDdl)&&
      migration(raw,MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,baseDdl)&&
      one(raw,'SELECT id FROM main.rooms WHERE id=? LIMIT 2',[ROOM])?.id===ROOM&&fileCurrent(active);
  };
  const authored=overworld('v1'),authoredCell=overworldCell(authored,SPEC.x,SPEC.y);
  const cx=Math.floor(SPEC.x/CHUNK_W),cy=Math.floor(SPEC.y/CHUNK_W),
    offset=(SPEC.y%CHUNK_W)*CHUNK_W+SPEC.x%CHUNK_W;
  const currentSite=()=>{
    try{
      if(world.grid!==grid||world.fluid!==fluid||world.physics!==physics||authoredCell?.obj!==SPEC.siteId||
         Object.getPrototypeOf(grid)!==WorldGrid.prototype||grid.getChunk!==WorldGrid.prototype.getChunk||
         grid.objIdAt!==WorldGrid.prototype.objIdAt||grid.cellAt!==WorldGrid.prototype.cellAt||
         grid.isSolidAt!==WorldGrid.prototype.isSolidAt||Object.getPrototypeOf(fluid)!==FluidField.prototype||
         fluid.width!==512||fluid.height!==512||fluid.elev.length!==512*512||fluid.solid.length!==512*512||
         world.nativeAt!==WorldSim.prototype.nativeAt||world.blockAt!==WorldSim.prototype.blockAt||
         world.ordinaryAssetCommitUnknownFor!==WorldSim.prototype.ordinaryAssetCommitUnknownFor||
         world.ordinaryAssetCommitUnknownFor(db,ROOM))return false;
      const chunk=grid.getChunk(cx,cy),packed=chunk?.cells[offset];
      if(!chunk||Object.getPrototypeOf(chunk)!==Chunk.prototype||chunk.cx!==cx||chunk.cy!==cy||
         !(chunk.cells instanceof Uint32Array)||chunk.cells.length!==CHUNK_W*CHUNK_W||packed===undefined||
         grid.cellAt(SPEC.x,SPEC.y)!==packed)return false;
      const f=unpackTile(packed),i=SPEC.y*fluid.width+SPEC.x;
      // Exact authorial physical structure, not simply nativeAt's same-id
      // marker. Wire/meta may change; only the actual old elev/solid FLV
      // projection is checked, not a new liquid/dry/actor-reach rule.
      return f.obj===SPEC.siteId&&f.elev===authoredCell.elev&&f.base===authoredCell.base&&f.floor===authoredCell.floor&&
        fluid.elev[i]===f.elev&&fluid.solid[i]===(grid.isSolidAt(SPEC.x,SPEC.y)?1:0)&&
        world.blockAt(SPEC.x,SPEC.y)===SPEC.siteId&&world.nativeAt(SPEC.x,SPEC.y);
    }catch{return false;}
  };
  function initialTerrain():'fresh'|'stored'|'chunks-only'|null {
    try{
      if(!terrain||terrain.db!==db||terrain.world!==world||terrain.grid!==grid||terrain.fluid!==fluid||
         terrain.root.raw!==raw||!terrain.root.current()||world.frame!==terrain.restored.frame||
         world.worldSeed!==terrain.restored.seed||world.playerCount!==0||!schemaCurrent(false)||!currentSite()||
         originalTownStorageHasWarmAlias())return null;
      const r=terrain.restored,packed=grid.getChunk(cx,cy)?.cells[offset];
      if(packed===undefined)return null;
      const installed=originalMainTable(raw,'room_world_state',worldDdl);
      if(installed!==migration(raw,WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,worldDdl))return null;
      const state=installed?one(raw,'SELECT seed,frame,size_cells FROM main.room_world_state WHERE room_id=? LIMIT 2',[ROOM]):undefined;
      const chunk=one(raw,'SELECT tiles_blob FROM main.room_chunks WHERE room_id=? AND chunk_x=? AND chunk_y=? LIMIT 2',[ROOM,cx,cy]);
      const anyChunk=raw.get('SELECT 1 FROM main.room_chunks WHERE room_id=? LIMIT 1',[ROOM])!==undefined;
      const noSave=!state&&!anyChunk&&!r.applied&&r.reason==='no-save';
      const good=noSave?packed===authored.tiles[SPEC.y*authored.size+SPEC.x]:r.applied&&r.reason==='ok'&&r.chunksMissing===0&&
        r.fluidSkippedSolid===0&&r.fluidUnreadable===0&&(!state||
          state.seed===world.worldSeed&&state.frame===world.frame&&state.size_cells===512)&&
        chunk?.tiles_blob instanceof Uint8Array&&unpackChunkBlob(chunk.tiles_blob)[offset]===packed;
      return good&&currentSite()&&terrain.root.current()&&schemaCurrent(false)?
        (noSave?'fresh':state?'stored':'chunks-only'):null;
    }catch{return null;}
  }
  const terrainKind=initialTerrain();
  let originalSite=terrainKind!==null;
  function read(active:boolean):Seen{
    try{
      if(!schemaCurrent(active))return {kind:'unknown'};
      const schema=raw.get('PRAGMA main.schema_version',[])?.schema_version;
      const rows=raw.all('SELECT id,room_id,tick,kind,actor_id,payload_json,created_at FROM main.room_events '+
        'WHERE room_id=? AND kind=? ORDER BY id LIMIT 3',[ROOM,KIND]);
      if(!safe(schema)||raw.get('PRAGMA main.schema_version',[])?.schema_version!==schema||!schemaCurrent(active))return {kind:'unknown'};
      if(rows.length===0)return {kind:'absent'};
      const r=rows[0],wire=readOriginalTownStorageGeneration(r?.payload_json);
      if(rows.length!==1||!r||!safe(r.id)||r.id===0||!safe(r.tick)||!safe(r.created_at)||r.room_id!==ROOM||
         r.kind!==KIND||r.actor_id!==null||typeof r.payload_json!=='string'||wire===null||wire[2]!==seal)return {kind:'unknown'};
      return {kind:'known',marker:Object.freeze({id:r.id,tick:r.tick,stamp:r.created_at,raw:r.payload_json,wire})};
    }catch{return {kind:'unknown'};}
  }
  function known(active:boolean,marker:Marker):boolean{
    const seen=read(active);return seen.kind==='known'&&same(marker,seen.marker);
  }
  function noPriorChild(active:boolean){
    if(!schemaCurrent(active))return false;
    // Existence only, no other actor IDs, content, amounts or drawer rows.
    const prior=raw.get(`SELECT 1 FROM main.users AS u WHERE typeof(u.inventory_json)<>'text'
      OR json_valid(u.inventory_json)<>1
      OR json_type(CASE WHEN json_valid(u.inventory_json)=1 THEN u.inventory_json ELSE '{}' END)<>'object'
      OR EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(u.inventory_json)=1 THEN u.inventory_json ELSE '{}' END) AS kv
        WHERE typeof(kv.key)='text' AND kv.key=?) LIMIT 1`,[ORIGINAL_TOWN_STORAGE_LEDGER_KEY]);
    return prior===undefined&&schemaCurrent(active);
  }
  function initialize(){
    // A legacy saved map may contain old native-looking pages after an
    // unarchived same-seed reset. Only actual newly generated no-save V1
    // is a positive initial original generation; no old cold guess.
    if(terrainKind!=='fresh'||!originalSite||!currentSite()||read(false).kind!=='absent')return;
    const tick=room.state.meta.tick,stamp=Date.now(),wire=JSON.stringify([1,randomBytes(32).toString('hex'),seal,'active']);
    if(!safe(tick)||!safe(stamp)||!noPriorChild(false))return;
    try{
      raw.transaction(()=>{
        if(read(true).kind!=='absent'||!noPriorChild(true)||!currentSite()||room.members.size!==0||
           room.state.players.length!==0||world.playerCount!==0)throw Error('Original town generation initialization changed');
        if(raw.run('INSERT INTO main.room_events(room_id,tick,kind,actor_id,payload_json,created_at) VALUES(?,?,?,NULL,?,?)',
            [ROOM,tick,KIND,wire,stamp]).changes!==1)throw Error('Original town generation insert unconfirmed');
        const after=read(true);
        if(after.kind!=='known'||after.marker.raw!==wire||!currentSite())throw Error('Original town generation no exact readback');
      });
    }catch{/* no retry or inferred known generation */}
    if(!rawIdleOrFence())originalSite=false;
    // Even a thrown commit can belong to the exact new known row; never mint again.
    const after=read(false);
    if(after.kind!=='known'||after.marker.raw!==wire)originalSite=false;
  }
  if(originalSite){
    try{
      const prior=read(false);
      if(prior.kind==='unknown')originalSite=false;
      else if(prior.kind==='absent'){
        if(terrainKind==='fresh')initialize();else originalSite=false;
      }else if(prior.marker.wire[3]!=='active')originalSite=false;
      // A real previously committed drawer required an actual terrain
      // checkpoint. Lost/no V5 with prior child is not generation recovery.
      else if(terrainKind!=='stored'&&!noPriorChild(false))originalSite=false;
    }catch{originalSite=false;/* ordinary play unchanged */}
  }
  function transition(before:Marker,state:'active'|'retiring',physical:()=>boolean):Marker|null{
    const wire=JSON.stringify([1,before.wire[1],before.wire[2],state]);
    const expected={...before,raw:wire,wire:readOriginalTownStorageGeneration(wire)!};
    if(!known(false,before)||!physical())return null;
    try{
      raw.transaction(()=>{
        if(!known(true,before)||!physical())throw Error('Original town generation retirement source changed');
        if(raw.run('UPDATE main.room_events SET payload_json=? WHERE id=? AND room_id=? AND kind=? AND actor_id IS NULL AND payload_json=? AND tick=? AND created_at=?',
          [wire,before.id,ROOM,KIND,before.raw,before.tick,before.stamp]).changes!==1||
          !known(true,expected)||!physical())throw Error('Original town generation transition unconfirmed');
      });
    }catch{/* no retry; exact actual idle readback is required below */}
    return rawIdleOrFence()&&known(false,expected)&&physical()?Object.freeze(expected):null;
  }
  const generationSource=(m:Marker)=>hash(JSON.stringify([SPEC.version,ROOM,SPEC.siteId,SPEC.x,SPEC.y,m.wire[1],seal]));
  return Object.freeze({
    pin(actor:string){
      if(!originalSite||!currentSite()||typeof actor!=='string'||!actor||!fileCurrent(false))return null;
      const m=read(false);if(m.kind!=='known'||m.marker.wire[3]!=='active')return null;
      const source=generationSource(m.marker);
      const storageId=hash(JSON.stringify([source,actor])).slice(0,32);
      const current=(active:boolean)=>originalSite&&currentSite()&&known(active,m.marker)&&fileCurrent(active);
      // Re-read the exact selected native chunk under the same source and
      // phase. The old checkpoint's aggregate dirty count is not this cell.
      const currentStoredSite=(active:boolean)=>{
        try{
          if(!current(active))return false;
          const packed=grid.getChunk(cx,cy)?.cells[offset];
          const r=one(raw,'SELECT room_id,chunk_x,chunk_y,tiles_blob FROM main.room_chunks WHERE room_id=? AND chunk_x=? AND chunk_y=? LIMIT 2',[ROOM,cx,cy]);
          return packed!==undefined&&r?.room_id===ROOM&&r.chunk_x===cx&&r.chunk_y===cy&&
            r.tiles_blob instanceof Uint8Array&&r.tiles_blob.byteLength===CHUNK_W*CHUNK_W*4&&
            unpackChunkBlob(r.tiles_blob)[offset]===packed&&grid.getChunk(cx,cy)?.cells[offset]===packed&&current(active);
        }catch{return false;}
      };
      // Read-only, genuinely never-saved original source. An absent row in
      // a previously saved map cannot substitute for a true stored cell.
      const currentUnstoredSite=()=>{
        try{
          if(terrainKind!=='fresh'||!current(false)||!noPriorChild(false)||
             raw.get('SELECT 1 FROM main.room_chunks WHERE room_id=? LIMIT 1',[ROOM])!==undefined)return false;
          const installed=originalMainTable(raw,'room_world_state',worldDdl);
          if(installed!==migration(raw,WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,worldDdl)||
             installed&&one(raw,'SELECT room_id FROM main.room_world_state WHERE room_id=? LIMIT 2',[ROOM])!==undefined)return false;
          return grid.getChunk(cx,cy)?.cells[offset]===authored.tiles[SPEC.y*authored.size+SPEC.x]&&current(false);
        }catch{return false;}
      };
      return current(false)?Object.freeze({host:world,db,raw,file,basis:Object.freeze({source,storageId}),current,currentStoredSite,currentUnstoredSite,rawIdleOrFence}):null;
    },
    retire(ctx:ActionContext,reset:unknown):Reset|null{
      if(ctx.host!==world||ctx.state!==room.state||ctx.action!=='RESET_WORLD'||reset!==WorldSim.prototype.resetWorld||
         world.resetWorld!==reset||!roomCurrent()||!fileCurrent(false))return null;
      const m=read(false);if(m.kind==='unknown')return null;
      if(m.kind==='absent'||m.marker.wire[3]==='retiring')return passive;
      const before=m.marker,source=generationSource(before),oldGrid=world.grid,oldFluid=world.fluid,oldPhysics=world.physics,
        oldFrame=world.frame,oldSeed=world.worldSeed,tick=room.state.meta.tick;
      // Only an actual current outstanding own storage attempt can make
      // this selected generation's retirement unprovable. No other actor
      // operation is held and no pending evidence is retired or repaired.
      const noPending=()=>roomPrototype!==undefined&&room.hasOriginalTownStoragePending===roomPrototype.hasOriginalTownStoragePending&&
        !room.hasOriginalTownStoragePending(source);
      if(!noPending())return null;
      const physical=()=>noPending()&&roomCurrent()&&ctx.host===world&&ctx.state===room.state&&world.resetWorld===reset&&room.state.meta.tick===tick&&
        world.grid===oldGrid&&world.fluid===oldFluid&&world.physics===oldPhysics&&world.frame===oldFrame&&world.worldSeed===oldSeed;
      const retired=transition(before,'retiring',physical);
      if(retired===null)return null;
      let used=false;
      return Object.freeze({noApply(){
        // Only the old handler's actual known-applied=false reaches here.
        // A thrown/true reset never calls it, even if old cold pages remain.
        if(used)return;used=true;
        try{if(physical()&&known(false,retired))transition(retired,'active',physical);}
        catch{/* An unconfirmed optional restoration cannot alter the old host's refusal. */}
      }});
    },
  });
}

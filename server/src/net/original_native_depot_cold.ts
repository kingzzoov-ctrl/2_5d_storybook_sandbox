/** Restore only the existing legacy native #515 shared stock before admission.
 * The original v4 replay ledger must be the same known cold checkpoint. */
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { WORLD_CENTER, overworld, overworldCell } from '../../../shared/world/overworld.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { WorldSim } from '../sim/world_sim.ts';
import type { RoomRuntime } from './room.ts';
import { listable, priceOf } from '../systems/depot.ts';
import { hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,SqliteDb,type SqlConnection } from '../db/driver.sqlite.ts';
import { checksumOf,readSchemaSql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  ROOM_SYSTEMS_MIGRATION_NAME,ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MAX_KEYS,
  WORLD_PERSISTENCE_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,
  ROOM_RUNTIME_MIGRATION_NAME,ROOM_RUNTIME_MIGRATION_VERSION,unpackChunkBlob,
  RoomStatus,type RoomSystemsSnapshot } from '../db/repo.ts';

export type OriginalNativeDepotTerrain=Readonly<{
  db:SqliteDb;world:WorldSim;grid:WorldSim['grid'];fluid:WorldSim['fluid'];
  restored:ReturnType<WorldSim['restoreWorldFromDb']>;root:OriginalDepotTerrainRoot;
}>;
type OriginalDepotTerrainRoot=Readonly<{raw:SqlConnection;current():boolean;stillTerrainRead():boolean}>;
type Stock=Readonly<Record<number,number>>;
const room='play';
const safe=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const plain=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const reject=():never=>{throw Error('原普通 #515 冷库存或原结算来源未确认，保留原库，拒绝用初始货架覆盖');};
const textHash=(x:Uint8Array)=>createHash('sha256').update(x).digest('hex');
const decode=(raw:string):unknown=>{try{return JSON.parse(raw);}catch{return reject();}};

/** Capture the original physical/native read before terrain restoration.
 * Later own NPC DDL may change schema_version, but not our data_version. */
export function pinOriginalNativeDepotTerrainRoot(db:SqliteDb):OriginalDepotTerrainRoot|null{
  try{
    if(Object.getPrototypeOf(db)!==SqliteDb.prototype||db.connection!==SqliteDb.prototype.connection)return null;
    const raw=SqliteDb.prototype.connection.call(db);
    const idle=()=>db.connection()===raw&&hasOriginalNodeSqliteAdapter(raw)&&
      raw.nativeTransactionStatusSupported===true&&raw.isTransactionActive?.()===false&&
      readOriginalNodeSqliteNativeTransactionActive(raw)===false;
    if(!idle())return null;
    function filename(){
      const files=raw.all('PRAGMA database_list',[]),main=files.filter(r=>r.name==='main'&&r.seq===0),file=main[0]?.file;
      return main.length===1&&typeof file==='string'&&file!==''&&file!==':memory:'&&
        files.every(r=>r.name==='main'||r.name==='temp'&&r.seq===1)&&
        raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined?file:null;
    }
    const file=filename();if(file===null)return null;
    const stat=lstatSync(file,{bigint:true}),schema=raw.get('PRAGMA main.schema_version',[])?.schema_version,
      data=raw.get('PRAGMA main.data_version',[])?.data_version;
    if(!stat.isFile()||stat.nlink!==1n||!safe(schema)||!safe(data))return null;
    const current=()=>{
      try{
        if(!idle()||filename()!==file||raw.get('PRAGMA main.data_version',[])?.data_version!==data)return false;
        const now=lstatSync(file,{bigint:true});
        return now.isFile()&&now.nlink===1n&&now.dev===stat.dev&&now.ino===stat.ino&&idle();
      }catch{return false;}
    };
    const stillTerrainRead=()=>{
      try{return current()&&raw.get('PRAGMA main.schema_version',[])?.schema_version===schema&&current();}
      catch{return false;}
    };
    return stillTerrainRead()?Object.freeze({raw,current,stillTerrainRead}):null;
  }catch{return null;}
}

export function prepareOriginalNativeDepotCold(db:SqliteDb,w:WorldSim,terrain:OriginalNativeDepotTerrain|undefined){
  if(!terrain||terrain.db!==db||terrain.world!==w||w.roomId!==room||w.sizeCells!==512||
     !(w instanceof WorldSim)||Object.getPrototypeOf(db)!==SqliteDb.prototype||
     db.connection!==SqliteDb.prototype.connection||w.grid!==terrain.grid||w.fluid!==terrain.fluid||
     w.playerCount!==0||w.frame!==terrain.restored.frame||w.worldSeed!==terrain.restored.seed||
     w.blockAt!==WorldSim.prototype.blockAt||w.nativeAt!==WorldSim.prototype.nativeAt||
     w.setStallStock!==WorldSim.prototype.setStallStock||w.stallStockOf!==WorldSim.prototype.stallStockOf||
     w.exportRoomSystemsSnapshot!==WorldSim.prototype.exportRoomSystemsSnapshot||
     w.exportRoomRuntimeSnapshot!==WorldSim.prototype.exportRoomRuntimeSnapshot||
     w.markOriginalNativeDepotAbsent!==WorldSim.prototype.markOriginalNativeDepotAbsent)return reject();
  const raw=SqliteDb.prototype.connection.call(db),grid=w.grid,fluid=w.fluid;
  if(terrain.root.raw!==raw||!terrain.root.current())return reject();
  // The prior schema pin covered the terrain read itself. Existing NPC
  // creation may have added unrelated native schemas since that read.
  const schema=raw.get('PRAGMA main.schema_version',[])?.schema_version;
  if(!safe(schema))return reject();
  const current=()=>terrain.root.current()&&db.connection()===raw&&w.grid===grid&&w.fluid===fluid&&
    w.frame===terrain.restored.frame&&w.worldSeed===terrain.restored.seed&&w.playerCount===0&&
    raw.get('PRAGMA main.schema_version',[])?.schema_version===schema&&terrain.root.current();
  const baseDdl=readSchemaSql(),systemsDdl=readRoomSystemsSql(),worldDdl=readWorldPersistenceSql(),runtimeDdl=readRoomRuntimeSql();
  const ddl=(all:string,name:string)=>all.replace(/\r\n/g,'\n').match(new RegExp('^CREATE TABLE IF NOT EXISTS '+name+' \\(\\n[\\s\\S]*?^\\)(?: WITHOUT ROWID)?;', 'm'))?.[0];
  const normal=(s:string)=>s.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
  function originalTable(name:string,all:string){
    const row=raw.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema WHERE name COLLATE NOCASE=?',[name]);
    if(row.length===0)return false;
    const expected=ddl(all,name),table=row[0],list=raw.all(`PRAGMA main.table_list('${name}')`,[]);
    if(!expected||row.length!==1||table?.name!==name||table.tbl_name!==name||table.type!=='table'||
       typeof table.sql!=='string'||!safe(table.rootpage)||!table.rootpage||normal(table.sql)!==normal(expected)||
       list.length!==1||list[0]?.schema!=='main'||list[0].name!==name||list[0].type!=='table')return reject();
    return true;
  }
  const one=(sql:string,args:readonly (number|string)[]):Record<string,unknown>|undefined=>{
    const rows=raw.all(sql,[...args]);if(rows.length>1)return reject();return rows[0];
  };
  function section(name:string,source:string,version:number,label:string){
    const table=originalTable(name,source),m=one('SELECT name,checksum FROM main.schema_migrations WHERE version=? LIMIT 2',[version]);
    if(table!==!!m||(m&&(m.name!==label||m.checksum!==checksumOf(source))))return reject();
    return table;
  }
  if(!originalTable('schema_migrations',baseDdl)||!originalTable('rooms',baseDdl)||
     !originalTable('room_players',baseDdl)||!originalTable('room_chunks',baseDdl))return reject();
  const systems=section('room_systems_state',systemsDdl,ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME),
    runtime=section('room_runtime_state',runtimeDdl,ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME),
    world=section('room_world_state',worldDdl,WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME);
  const authored=overworld('v1'),slots=[14,17,20].map(dx=>[WORLD_CENTER+dx,WORLD_CENTER+5] as const);
  function slotsCurrent(cold:boolean){
    const cells:(number|null)[]=[];
    for(const [x,y] of slots){
      const cx=Math.floor(x/CHUNK_W),cy=Math.floor(y/CHUNK_W),lx=x%CHUNK_W,ly=y%CHUNK_W;
      const idx=ly*CHUNK_W+lx,chunk=grid.getChunk(cx,cy),v=chunk?.cells[idx],obj=w.blockAt(x,y);
      if(overworldCell(authored,x,y)?.obj!==515||w.nativeAt(x,y)!==(obj===515))return reject();
      if(cold){
        const r=one('SELECT tiles_blob FROM main.room_chunks WHERE room_id=? AND chunk_x=? AND chunk_y=? LIMIT 2',[room,cx,cy]);
        // Original explicit RESET_WORLD can leave a positively empty live
        // grid. A missing counter stays physically absent; storage is shared.
        if(r===undefined){
          if(chunk!==undefined||obj!==0)return reject();
        }else if(v===undefined||!(r.tiles_blob instanceof Uint8Array)||unpackChunkBlob(r.tiles_blob)[idx]!==v)return reject();
      }else if(v===undefined||obj!==515)return reject();
      cells.push(v??null);
    }
    return cells;
  }
  function ledger(s:Record<string,unknown>|undefined):RoomSystemsSnapshot{
    if(s===undefined)return {dayIndex:0,keys:[]};
    if(typeof s.settled_json!=='string'||!safe(s.day_index)||!safe(s.key_count)||!safe(s.saved_at))return reject();
    const v4=decode(s.settled_json);
    if(!plain(v4)||v4.$v!==1||!Array.isArray(v4.keys)||v4.keys.length!==s.key_count||
       v4.keys.length>ROOM_SYSTEMS_MAX_KEYS)return reject();
    const keys:{key:string;at:number}[]=[],seen=new Set<string>();
    for(const e of v4.keys){
      if(!plain(e)||typeof e.key!=='string'||!e.key||e.key.trim()!==e.key||seen.has(e.key)||!safe(e.at))return reject();
      seen.add(e.key);keys.push({key:e.key,at:e.at});
    }
    if(JSON.stringify({$v:1,keys})!==s.settled_json)return reject();
    return {dayIndex:s.day_index,keys};
  }
  const read=()=>{
    if(!current())return reject();
    const s=systems?one('SELECT * FROM main.room_systems_state WHERE room_id=? LIMIT 2',[room]):undefined,
      r=runtime?one('SELECT depot_json,saved_at FROM main.room_runtime_state WHERE room_id=? LIMIT 2',[room]):undefined,
      t=world?one('SELECT * FROM main.room_world_state WHERE room_id=? LIMIT 2',[room]):undefined;
    const hasChunks=raw.get('SELECT 1 FROM main.room_chunks WHERE room_id=? LIMIT 1',[room])!==undefined;
    const noSavedTerrain=!t&&!hasChunks&&!terrain.restored.applied&&terrain.restored.reason==='no-save';
    if(noSavedTerrain&&!s&&!r){
      const old=one('SELECT world_tick,saved_at FROM main.rooms WHERE id=? LIMIT 2',[room]);
      if((!old||(old.world_tick===0&&old.saved_at===null))&&
         raw.get('SELECT 1 FROM main.room_players WHERE room_id=? LIMIT 1',[room])===undefined)
        return {kind:'fresh' as const,stock:null,snapshot:ledger(s),v4:false,image:JSON.stringify(slotsCurrent(false))};
    }
    // Older intentional formats can have no V5 scene or only saved chunks.
    // They do not prove any historical depot; only a known absence can use
    // these old supported terrain results, never nonempty stored stock.
    if(!noSavedTerrain&&(!terrain.restored.applied||terrain.restored.reason!=='ok'||
       (!t&&!hasChunks)||terrain.restored.chunksMissing!==0||terrain.restored.fluidSkippedSolid!==0||
       terrain.restored.fluidUnreadable!==0))return reject();
    if(t&&(t.room_id!==room||t.size_cells!==512||t.seed!==w.worldSeed||t.frame!==w.frame||
       !safe(t.updated_at)||(t.fluid_blob!==null&&!(t.fluid_blob instanceof Uint8Array))))return reject();
    const snapshot=ledger(s),cells=slotsCurrent(!noSavedTerrain);
    const worldImage=t?[t.room_id,t.seed,t.size_cells,t.biome,t.frame,t.updated_at,
      t.fluid_blob===null?null:textHash(t.fluid_blob as Uint8Array)]:null;
    const image=JSON.stringify([s?.settled_json??null,s?.day_index??null,s?.key_count??null,s?.saved_at??null,
      r?.depot_json??null,r?.saved_at??null,worldImage,cells]);
    // Positively uninstalled old V6, or its explicit omitted depot section
    // written alongside real V4. Installed V6 with an unexplained absent
    // row or any nonempty uncertain stock is NOT this compatibility branch.
    if(!runtime||r?.depot_json===''&&!!s&&r.saved_at===s.saved_at)
      return {kind:'legacy-missing' as const,stock:null,snapshot,v4:s!==undefined,image};
    if(!t||!s||!r||r.saved_at!==s.saved_at||typeof r.depot_json!=='string')return reject();
    const v6=decode(r.depot_json);
    if(!plain(v6)||v6.$v!==1||!plain(v6.data)||!plain(v6.data.stock))return reject();
    const stock:Record<number,number>={};
    for(const [k,n] of Object.entries(v6.data.stock)){
      const id=Number(k),price=priceOf(id);
      if(!safe(id)||id===0||String(id)!==k||!safe(n)||n===0||!listable(id).ok||
         price.kind!=='PRICED'||!safe(price.price)||price.price===0)return reject();
      stock[id]=n;
    }
    // Exact existing serializer; omitted sold-out IDs remain omitted.
    if(JSON.stringify({$v:1,data:{stock}})!==r.depot_json)return reject();
    return {kind:'stored' as const,stock:Object.freeze(stock) as Stock,snapshot,v4:true,image};
  };
  const expected=read(),defaultStock=JSON.stringify(w.stallStockOf());
  if(!current())return reject();
  return Object.freeze({
    finish(runtime:RoomRuntime){
      if(!current()||runtime.db!==db||runtime.worldSaveHost!==w||runtime.id!==room||
         runtime.status!==RoomStatus.OPEN||runtime.state.roomId!==room||runtime.state.players.length!==0||
         runtime.members.size!==0)return reject();
      const r=runtime.lastRoomSystemsRestore,now=read(),actual=w.exportRoomSystemsSnapshot();
      if(now.kind!==expected.kind||now.image!==expected.image||
         JSON.stringify(actual)!==JSON.stringify(expected.snapshot)||JSON.stringify(w.stallStockOf())!==defaultStock||
         (expected.v4?(!r?.applied||r.dropped!==0||r.keys!==expected.snapshot.keys.length||r.dayIndex!==expected.snapshot.dayIndex):
           (r?.applied!==false||(r.reason!=='no-table'&&r.reason!=='no-row')||r.keys!==0||r.dropped!==0)))return reject();
      if(expected.kind==='legacy-missing'){
        if(!current()||!w.markOriginalNativeDepotAbsent(db)||JSON.stringify(w.stallStockOf())!=='{}'||
           Object.hasOwn(w.exportRoomRuntimeSnapshot(),'depot')||!current()||read().image!==expected.image)return reject();
      }else if(expected.stock!==null){
        if(!current())return reject();
        w.setStallStock(expected.stock);
        if(JSON.stringify(w.stallStockOf())!==JSON.stringify(expected.stock)||!current()||read().image!==expected.image)return reject();
      }
    },
  });
}

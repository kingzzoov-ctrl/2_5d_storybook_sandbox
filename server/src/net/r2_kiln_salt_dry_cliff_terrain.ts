/** Inert native terrain and same-file cold readback for a separately
 * selected K8 / T1 source pair. It grants no visit, writer, route or transport. */
import { SqliteDb,pinFreshK8T1DryAllocationRead,type FreshK8T1DryAllocation } from '../db/driver.sqlite.ts';
import { selectK8T1DryScope,type K8T1DryScope } from '../db/r2_k8_t1_dry_allocation_scope.ts';
import { RoomStatus,packChunkBlob,readSchemaSql,readWorldPersistenceSql,type WorldStateRecord } from '../db/repo.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W,chunkKey,encodeRoofRle } from '../world/chunk.ts';
import { packFluidAmounts } from '../world/fluid.ts';
import { buildPrivateK8T1DryCliffPair,
  type K8T1DryCell,type PrivateK8T1DryPlan } from '../world/chapters/r2_kiln_salt_dry_cliff_pair.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { BaseFluid,Elevation,packTile } from '../../../shared/types/tile.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { RoomRuntime } from './room.ts';

type Side='night'|'salt';
type Plan=PrivateK8T1DryPlan;
type Sheet=Plan[Side];
type Foot=Readonly<{x:number;y:number;z:0}>;
const center=([x,y]:K8T1DryCell):Foot=>Object.freeze({x:x+.5,y:y+.5,z:0 as const});
const biome=Object.freeze({night:'CAVERN',salt:'OASIS'} as const);
const seed=Object.freeze({night:2908,salt:3781} as const);
const sides=Object.freeze(['night','salt'] as const);
const bytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((q,i)=>q===b[i]);
type Projection=Readonly<{sheet:Sheet;world:WorldSim;grid:WorldSim['grid'];fluid:WorldSim['fluid'];
  physics:WorldSim['physics'];foot:Foot;chunksAcross:number}>;
export type K8T1TerrainPair=Readonly<{choice:K8T1DryScope;night:Projection;salt:Projection}>;
type ColdRoom=Readonly<{room:RoomRuntime;world:WorldSim;store:SqliteDb}>;
type FixedChunk=Readonly<{tiles:Uint32Array;roof:Uint8Array}>;
type FixedNativeBase=Readonly<{chunks:ReadonlyMap<string,FixedChunk>;packed:Uint8Array;
  elev:Uint8Array;base:Uint8Array;solid:Uint8Array}>;
const issued=new WeakSet<K8T1TerrainPair>();
/** Never exposed through the returned world/pair. Copies include the real
 * backing words and roof bits of the last partial Salt chunks. */
const initialPaint=new WeakMap<Projection,FixedNativeBase>();
function pinPaint(p:Projection){
  const exact=new Map<string,FixedChunk>();
  for(let cy=0;cy<p.chunksAcross;cy++)for(let cx=0;cx<p.chunksAcross;cx++){
    const id=chunkKey(cx,cy),chunk=p.grid.chunks.get(id);
    if(!chunk)throw Error('Original projected regional chunk is absent');
    exact.set(id,Object.freeze({tiles:Uint32Array.from(chunk.cells),roof:Uint8Array.from(encodeRoofRle(chunk.roofs))}));
  }
  if(p.grid.chunks.size!==exact.size)throw Error('Native terrain used non-original projected chunk slots');
  const {fluid}=p;
  initialPaint.set(p,Object.freeze({chunks:exact,packed:Uint8Array.from(packFluidAmounts(fluid)),
    elev:Uint8Array.from(fluid.elev),base:Uint8Array.from(fluid.base),solid:Uint8Array.from(fluid.solid)}));
}
function playable(s:Sheet,x:number,y:number){
  return Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=0&&y>=0&&x<s.width&&y<s.height;
}
function dry(p:Projection,side:Side,[x,y]:K8T1DryCell){
  const {sheet,world,grid,fluid,physics}=p;
  if(!playable(sheet,x,y)||world.grid!==grid||world.fluid!==fluid||world.physics!==physics)return null;
  const t=grid.fieldsAt(x,y),scripted=sheet.tiles[y*sheet.engineSize+x]!;
  return t.elev===Elevation.GROUND&&t.base===(side==='night'?BaseFluid.ROCK:BaseFluid.GRASS)&&t.floor===2&&
    t.obj===0&&t.wire===0&&t.meta===0&&packTile(t)===packTile(scripted)&&fluid.amountAt(x,y)===0&&
    !grid.isSolidAt(x,y)&&!physics.isBlockedAt(x+.5,y+.5,RADIUS_PLAYER)&&canEnter(null,t,0)?t:null;
}
function nativeRetreat(p:Projection,side:Side){
  return p.sheet.retreat.every((f,i)=>{
    const t=dry(p,side,f);
    if(!t)return false;
    if(!i)return true;
    const prior=p.sheet.retreat[i-1]!,old=dry(p,side,prior);
    return !!old&&Math.abs(prior[0]-f[0])+Math.abs(prior[1]-f[1])===1&&canEnter(old,t,0)&&canEnter(t,old,0);
  });
}

export function prepareNativeK8T1DryCliffPair(provided:K8T1DryScope):K8T1TerrainPair {
  const choice=selectK8T1DryScope(provided);
  if(!choice)throw Error('An explicitly selected separate K8 / T1 pairing is required');
  const plan=buildPrivateK8T1DryCliffPair();
  function native(side:Side,roomId:string) {
    const sheet=plan[side],foot=center(sheet.foot);
    const world=new WorldSim({
      sizeCells:sheet.engineSize,roomId,seed:seed[side],biome:biome[side],collision:true,
      mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,allowFluidAdvance:()=>false,
      townCenter:foot,respawnPoint:foot,regionAt:(x,y)=>playable(sheet,x,y)?sheet.region:null,
      biomeAt:(x,y)=>playable(sheet,x,y)?biome[side]:null,
    });
    const {grid,fluid,physics}=world;
    for(let y=0;y<sheet.engineSize;y++)for(let x=0;x<sheet.engineSize;x++){
      const t=sheet.tiles[y*sheet.engineSize+x]!;
      world.setCell(x,y,t);
      const solid=grid.isSolidAt(x,y),i=fluid.index(x,y);
      fluid.setCell(x,y,{elev:t.elev,base:t.base,solid,amount:0});
      if(packTile(grid.fieldsAt(x,y))!==packTile(t)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||
          fluid.solid[i]!==Number(solid)||fluid.amountAt(x,y)!==0)
        throw Error('Native K8 / T1 projection differs from exact selected terrain');
    }
    // Salt is 104 wide: its last 16-wide chunk is genuinely partial.
    const out=Object.freeze({sheet,world,grid,fluid,physics,foot,chunksAcross:Math.ceil(sheet.engineSize/CHUNK_W)});
    if(!nativeRetreat(out,side)||world.frame!==0||physics.tickCount!==0||physics.bodies.size!==0)
      throw Error('No original native dry stop and same-side retreat');
    pinPaint(out);
    return out;
  }
  const pair=Object.freeze({choice,night:native('night',choice.nightRoomId),salt:native('salt',choice.saltRoomId)});
  issued.add(pair);
  return pair;
}

type OriginalObject=Readonly<{type:'table'|'index'|'trigger';name:string;table:string;sql:string|null}>;
const schemaText=(s:string)=>s.replace(/\r\n/g,'\n').trim().replace(/;$/,'')
  .replace(/^(CREATE (?:TABLE|INDEX|TRIGGER)) IF NOT EXISTS /,'$1 ');
const tableSpecs=Object.freeze([
  {name:'users',wr:0,auto:true,indices:[],trigger:null},
  {name:'rooms',wr:0,auto:true,indices:['idx_rooms_status_access','idx_rooms_owner'],trigger:'trg_rooms_status_change'},
  {name:'room_players',wr:0,auto:true,indices:['idx_room_players_user'],trigger:null},
  {name:'room_chunks',wr:1,auto:false,indices:['idx_room_chunks_updated'],trigger:null},
  {name:'room_chunk_roofs',wr:1,auto:false,indices:[],trigger:null},
  {name:'room_world_state',wr:0,auto:true,indices:[],trigger:null},
] as const);

/** Exact DDL from the original code's two schema artifacts, not merely a
 * table-name list. A WITHOUT ROWID PK has no implicit sqlite_schema row. */
function originalColdTableCatalog(){
  const base=readSchemaSql().replace(/\r\n/g,'\n'),terrain=readWorldPersistenceSql().replace(/\r\n/g,'\n');
  const result:{readonly table:string;readonly wr:number;readonly objects:readonly OriginalObject[]}[]=[];
  for(const spec of tableSpecs){
    const n=spec.name,src=n==='room_chunk_roofs'||n==='room_world_state'?terrain:base;
    const original=src.match(new RegExp('^CREATE TABLE IF NOT EXISTS '+n+' \\(\\n[\\s\\S]*?^\\)(?: WITHOUT ROWID)?;','m'))?.[0];
    if(original===undefined)return null;
    const objects:OriginalObject[]=[{type:'table',name:n,table:n,sql:schemaText(original)}];
    if(spec.auto)objects.push({type:'index',name:'sqlite_autoindex_'+n+'_1',table:n,sql:null});
    for(const name of spec.indices){
      const index=src.match(new RegExp('^CREATE INDEX IF NOT EXISTS '+name+'\\s[\\s\\S]*?;','m'))?.[0];
      if(index===undefined)return null;
      objects.push({type:'index',name,table:n,sql:schemaText(index)});
    }
    if(spec.trigger!==null){
      const trigger=src.match(new RegExp('^CREATE TRIGGER IF NOT EXISTS '+spec.trigger+'\\n[\\s\\S]*?^END;','m'))?.[0];
      if(trigger===undefined)return null;
      objects.push({type:'trigger',name:spec.trigger,table:n,sql:schemaText(trigger)});
    }
    result.push({table:n,wr:spec.wr,objects});
  }
  return result;
}

/** Read-only cold evidence for a future authorized K8/T1 room host. File
 * allocation and both real initial room saves are separate prerequisites.
 * This reader cannot install rooms, issue a visit, or move a member. */
export function pinNativeK8T1DryPairOnSameClosedFile(allocation:FreshK8T1DryAllocation,pair:K8T1TerrainPair,
    night:ColdRoom,salt:ColdRoom){
  if(!issued.has(pair)||night.room===salt.room||night.world===salt.world||night.store!==salt.store)return null;
  const store=night.store,file=pinFreshK8T1DryAllocationRead(allocation,store,pair.choice);
  if(file===null)return null;
  const sameFile=file,db=SqliteDb.prototype.connection.call(store);
  const ports=Object.freeze({night:Object.freeze({...night}),salt:Object.freeze({...salt})});
  let original:ReturnType<typeof originalColdTableCatalog>;
  try{original=originalColdTableCatalog();}catch{return null;}
  if(original===null)return null;
  const catalog=original;
  // Original SqliteDb construction would execute PRAGMAs. All actual SQL
  // reads use the same frozen native raw held by the separate issuer.
  function originalNativeTables(){
    return catalog.every(({table,wr,objects})=>{
      const items=db.all("PRAGMA main.table_list('"+table+"')",[]),row=items[0];
      if(items.length!==1||row?.schema!=='main'||row.name!==table||row.type!=='table'||row.wr!==wr||row.strict!==0)
        return false;
      const rows=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR '+
        'tbl_name COLLATE NOCASE=? OR name COLLATE NOCASE=?',[table,table,'sqlite_autoindex_'+table+'_1']);
      return rows.length===objects.length&&objects.every(o=>rows.some(r=>r.name===o.name&&r.type===o.type&&
        r.tbl_name===o.table&&(o.sql===null?r.sql===null:typeof r.sql==='string'&&schemaText(r.sql)===o.sql)));
    });
  }
  function originalOnlyTwo(){
    const rooms=db.all('SELECT id,owner_id,status FROM main.rooms LIMIT 3',[]);
    const users=db.all('SELECT id FROM main.users LIMIT 2',[]);
    return users.length===1&&users[0]?.id===pair.choice.ownerId&&rooms.length===2&&sides.every(side=>
      rooms.some(r=>r.id===ports[side].room.id&&r.owner_id===pair.choice.ownerId&&r.status===RoomStatus.CLOSED))&&
      db.get('SELECT 1 FROM main.room_players LIMIT 1',[])===undefined;
  }
  function readNativeWorld(roomId:string,size:number,tileSeed:number,where:string):WorldStateRecord|null {
    const rows=db.all('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state'+
      ' WHERE room_id=? LIMIT 2',[roomId]),r=rows[0];
    if(rows.length!==1||r?.room_id!==roomId||r.seed!==tileSeed||r.size_cells!==size||r.biome!==where||
        r.frame!==0||!(r.fluid_blob instanceof Uint8Array)||typeof r.updated_at!=='number'||
        !Number.isSafeInteger(r.updated_at)||r.updated_at<0)return null;
    return {room_id:roomId,seed:tileSeed,size_cells:size,biome:where,frame:0,fluid_blob:r.fluid_blob,updated_at:r.updated_at};
  }
  function coldRoom(side:Side){
    const {room,world}=ports[side],p=pair[side],initial=initialPaint.get(p);
    if(!initial)return false;
    if(Object.getPrototypeOf(room)!==RoomRuntime.prototype||Object.getPrototypeOf(world)!==WorldSim.prototype||
        world!==p.world||world.grid!==p.grid||world.fluid!==p.fluid||world.physics!==p.physics||
        ports[side].store!==store||room.db!==store||
        room.worldSaveHost!==world||room.id!==world.roomId||room.state.roomId!==room.id||
        room.ownerId!==pair.choice.ownerId||room.maxPlayers!==1||room.status!==RoomStatus.OPEN||
        room.members.size!==0||room.state.players.length!==0||world.frame!==0||room.state.meta.tick!==0||
        world.physics.tickCount!==0||world.physics.bodies.size!==0||world.dirtyChunkCount()!==0||
        !world.terrainCollision||world.worldSeed!==seed[side]||world.biomeName!==biome[side]||
        world.sizeCells!==p.sheet.engineSize||
        room.id!==(side==='night'?pair.choice.nightRoomId:pair.choice.saltRoomId))return false;
    const rows=db.all('SELECT id,owner_id,max_players,world_seed,world_tick,status FROM main.rooms WHERE id=? LIMIT 2',[room.id]),row=rows[0];
    if(rows.length!==1||row?.id!==room.id||row.owner_id!==pair.choice.ownerId||
        row.max_players!==1||row.world_seed!==world.worldSeed||row.world_tick!==0||row.status!==RoomStatus.CLOSED)return false;
    const saved=readNativeWorld(room.id,p.sheet.engineSize,seed[side],biome[side]),f=world.fluid;
    const limit=p.chunksAcross**2+1;
    const chunks=db.all('SELECT chunk_x AS cx,chunk_y AS cy,tiles_blob FROM main.room_chunks WHERE room_id=? LIMIT ?',[room.id,limit]);
    const roofs=db.all('SELECT chunk_x AS cx,chunk_y AS cy,roofs_blob FROM main.room_chunk_roofs WHERE room_id=? LIMIT ?',[room.id,limit]);
    // The original writer must own the actual main row, and hot+durable must
    // also still match the original privately copied image, not just each other.
    if(!saved?.fluid_blob||!WorldSim.prototype.matchesR2SmallWaterCheckpoint.call(world,store,saved)||
        !bytes(saved.fluid_blob,initial.packed)||!bytes(packFluidAmounts(f),initial.packed)||
        !bytes(f.elev,initial.elev)||!bytes(f.base,initial.base)||!bytes(f.solid,initial.solid)||
        chunks.length!==p.chunksAcross**2||roofs.length!==chunks.length||chunks.length!==initial.chunks.size||
        chunks.length!==world.grid.chunks.size)return false;
    const expected=(cx:unknown,cy:unknown)=>{
      if(typeof cx!=='number'||typeof cy!=='number'||!Number.isSafeInteger(cx)||!Number.isSafeInteger(cy)||
          cx<0||cy<0||cx>=p.chunksAcross||cy>=p.chunksAcross)return null;
      return chunkKey(cx,cy);
    };
    const coveredChunks=new Set<string>(),coveredRoofs=new Set<string>();
    const allChunks=chunks.every(({cx,cy,tiles_blob})=>{
      const id=expected(cx,cy);
      if(id===null||coveredChunks.has(id))return false;coveredChunks.add(id);
      const live=world.grid.chunks.get(id),fixed=initial.chunks.get(id);
      return !!live&&!!fixed&&tiles_blob instanceof Uint8Array&&bytes(tiles_blob,packChunkBlob(fixed.tiles))&&
        live.cells.length===fixed.tiles.length&&live.cells.every((cell,i)=>cell===fixed.tiles[i]);
    });
    const allRoofs=roofs.every(({cx,cy,roofs_blob})=>{
      const id=expected(cx,cy);
      if(id===null||coveredRoofs.has(id))return false;coveredRoofs.add(id);
      const live=world.grid.chunks.get(id),fixed=initial.chunks.get(id);
      return !!live&&!!fixed&&roofs_blob instanceof Uint8Array&&bytes(roofs_blob,fixed.roof)&&
        bytes(encodeRoofRle(live.roofs),fixed.roof);
    });
    return allChunks&&allRoofs&&nativeRetreat(p,side);
  }
  const version=()=>{
    const observed=db.get('PRAGMA main.data_version',[])?.data_version;
    return typeof observed==='number'&&Number.isSafeInteger(observed)&&observed>=0?observed:null;
  };
  function read(){
    try{
      if(!sameFile(false))return null;
      const first=version();
      if(first===null)return null;
      // This is the original native DEFERRED transaction on the real raw.
      // Body does only read PRAGMAs and SELECTs, never a write/lease/mount.
      // The first main catalog read fixes one SQLite snapshot for BOTH rooms.
      const result=db.transaction(()=>{
        if(!sameFile(true)||!originalNativeTables()||!originalOnlyTwo()||!sides.every(coldRoom)||!sameFile(true))
          return null;
        return Object.freeze({status:'native-private-cold-feet' as const,revision:pair.choice.revision,
          night:Object.freeze({roomId:ports.night.room.id,mapVersion:pair.night.sheet.mapVersion,foot:pair.night.foot,
            returnCells:pair.night.sheet.retreat}),
          salt:Object.freeze({roomId:ports.salt.room.id,mapVersion:pair.salt.sheet.mapVersion,foot:pair.salt.foot,
            returnCells:pair.salt.sheet.retreat}),
          writeAuthority:false as const,publicEntry:false as const});
      });
      // No proof on an unknown exit or after another connection's intervening
      // main commit; neither this result nor its version proves a WRITE.
      return result!==null&&sameFile(false)&&version()===first?result:null;
    }catch{return null;}
  }
  return read()?.status==='native-private-cold-feet'?Object.freeze({read}):null;
}

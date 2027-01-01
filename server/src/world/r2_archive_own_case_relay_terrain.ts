import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { BaseFluid } from '../../../shared/types/tile.ts';
import { SqliteDb,type SqlConnection } from '../db/driver.sqlite.ts';
import { saveChunkBatch,saveWorldState,unpackChunkBlob } from '../db/repo.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { WorldGrid } from './grid.ts';
import { Chunk,CHUNK_W,encodeRoofRle } from './chunk.ts';
import { FluidField,packFluidAmounts,readFluidAmounts } from './fluid.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { ARCHIVE_CASE_RELAY_BIOME,ARCHIVE_CASE_RELAY_LANDING,ARCHIVE_CASE_RELAY_SEED,ARCHIVE_CASE_RELAY_SIDE,
  archiveCaseRelayLogicalCell,archiveCaseRelayPackedAt,archiveCaseRelayTiles } from './r2_archive_own_case_relay_layout.ts';
import { archiveCaseRelayDryFoot,archiveCaseRelayNativeWord } from './r2_archive_own_case_relay_footing.ts';
import { archiveCaseRelayCounter } from '../../../shared/types/r2_original_archive_case_relay_private_play.ts';

const worlds=new WeakMap<WorldSim,string>(),roofBytes=encodeRoofRle(new Uint16Array(256));
const side=ARCHIVE_CASE_RELAY_SIDE, seed=ARCHIVE_CASE_RELAY_SEED, biome=ARCHIVE_CASE_RELAY_BIOME;
const bytesEqual=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const hex=(a:Uint8Array)=>Buffer.from(a).toString('hex');
const logical=(x:number,y:number)=>archiveCaseRelayLogicalCell(Math.floor(x),Math.floor(y));
export function createArchiveCaseRelayNativeWorld(roomId:string):WorldSim{
  const w=new WorldSim({roomId,sizeCells:side,seed,biome,collision:true,mobs:false,wiring:false,camps:[],altars:[],
    archiveSink:null,regionAt:(x,y)=>logical(x,y)?'clockwork-archive':null,biomeAt:()=>null,allowFluidAdvance:()=>false});
  worlds.set(w,roomId);return w;
}
export function isArchiveCaseRelayNativeWorld(w:WorldSim,roomId:string):boolean{
  return worlds.get(w)===roomId&&w.roomId===roomId&&Object.getPrototypeOf(w)===WorldSim.prototype&&
    w.setCell===WorldSim.prototype.setCell&&w.restoreWorldFromDb===WorldSim.prototype.restoreWorldFromDb&&
    w.sizeCells===side&&w.worldSeed===seed&&w.biomeName===biome&&w.terrainCollision&&!w.wiringOn&&
    Object.getPrototypeOf(w.grid)===WorldGrid.prototype&&Object.getPrototypeOf(w.fluid)===FluidField.prototype&&
    Object.getPrototypeOf(w.physics)===PhysicsWorld.prototype&&w.fluid.width===side&&w.fluid.height===side;
}
type Scope=Readonly<{roomId:string;world:WorldSim;db:SqliteDb;raw:SqlConnection}>;
type Cut=Readonly<{frame:number;nowMs:number;fluid:Uint8Array;digest:string}>;
export function archiveCaseRelayHotTerrain(w:WorldSim,roomId:string):boolean{
  if(!isArchiveCaseRelayNativeWorld(w,roomId)||CHUNK_W!==16||w.grid.chunks.size!==16||
    w.grid.cellAt!==WorldGrid.prototype.cellAt||w.grid.getChunk!==WorldGrid.prototype.getChunk||
    w.fluid.index!==FluidField.prototype.index||w.fluid.amountAt!==FluidField.prototype.amountAt||
    w.physics.isBlockedAt!==PhysicsWorld.prototype.isBlockedAt||w.physics.groundZAt!==PhysicsWorld.prototype.groundZAt)return false;
  for(let y=0;y<64;++y)for(let x=0;x<64;++x)if(archiveCaseRelayNativeWord(w,x,y)===null)return false;
  return true;
}
export function archiveCaseRelayStoredTerrain(raw:SqlConnection,roomId:string):Cut|null{
  try{
    if(raw.get('SELECT 1 AS mixed FROM main.room_chunks WHERE room_id IS NOT ? UNION ALL '+
      'SELECT 1 FROM main.room_chunk_roofs WHERE room_id IS NOT ? UNION ALL '+
      'SELECT 1 FROM main.room_world_state WHERE room_id IS NOT ? LIMIT 1',[roomId,roomId,roomId]))return null;
    const r=raw.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state WHERE room_id=?',[roomId]);
    const pages=raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 17',[roomId]);
    const roofs=raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 17',[roomId]);
    if(!r||r.room_id!==roomId||r.seed!==seed||r.size_cells!==side||r.biome!==biome||!archiveCaseRelayCounter(r.frame)||
      r.frame>0xffffffff||!archiveCaseRelayCounter(r.updated_at)||!(r.fluid_blob instanceof Uint8Array)||
      pages.length!==16||roofs.length!==16)return null;
    const a=readFluidAmounts(r.fluid_blob),born=pages[0]?.updated_at;
    if(r.fluid_blob.length!==12+4096*4||!a||a.width!==64||a.height!==64||!a.amount.every(n=>n===0)||
      !archiveCaseRelayCounter(born)||born>r.updated_at||r.frame===0&&born!==r.updated_at)return null;
    const image=[];
    for(let i=0;i<16;i++){
      const cx=i%4,cy=i>>2,t=pages[i]!,q=roofs[i]!;
      if(t.chunk_x!==cx||t.chunk_y!==cy||q.chunk_x!==cx||q.chunk_y!==cy||t.version!==1||
        t.updated_at!==born||q.updated_at!==born||!(t.tiles_blob instanceof Uint8Array)||t.tiles_blob.length!==1024||
        !(q.roofs_blob instanceof Uint8Array)||!bytesEqual(q.roofs_blob,roofBytes))return null;
      const cells=unpackChunkBlob(t.tiles_blob);
      for(let j=0;j<256;j++)if(cells[j]!==archiveCaseRelayPackedAt(cx*16+(j&15),cy*16+(j>>4)))return null;
      image.push([cx,cy,t.version,born,hex(t.tiles_blob),hex(q.roofs_blob)]);
    }
    const fluid=Uint8Array.from(r.fluid_blob);
    return Object.freeze({frame:r.frame,nowMs:r.updated_at,fluid,
      digest:createHash('sha256').update(JSON.stringify([roomId,seed,side,biome,r.frame,r.updated_at,hex(fluid),image]),'utf8').digest('hex')});
  }catch{return null;}
}
function save(s:Scope,frame:number,nowMs:number,fluid:Uint8Array){
  saveWorldState(s.db,{roomId:s.roomId,seed,sizeCells:side,biome,frame,nowMs,fluid});
}
export function installArchiveCaseRelayNativeTerrain(s:Scope,nowMs:number,current:()=>boolean):string|null{
  const {world:w,raw,roomId}=s;
  if(!current()||!isArchiveCaseRelayNativeWorld(w,roomId)||w.frame!==0||w.physics.bodies.size!==0||
    w.grid.chunks.size!==0||w.fluid.base.some(v=>v!==BaseFluid.VOID)||
    w.fluid.amount.some(v=>v!==0)||w.fluid.elev.some(v=>v!==0)||w.fluid.solid.some(v=>v!==0)||
    ['room_chunks','room_chunk_roofs','room_world_state'].some(t=>raw.get('SELECT 1 FROM main.'+t+' LIMIT 1',[])))return null;
  const cells=archiveCaseRelayTiles();
  for(let y=0;y<64;++y)for(let x=0;x<64;++x)WorldSim.prototype.setCell.call(w,x,y,cells[y*64+x]!);
  const l=ARCHIVE_CASE_RELAY_LANDING;
  if(!current()||!archiveCaseRelayHotTerrain(w,roomId)||!archiveCaseRelayDryFoot(w,l.x,l.y,l.z,true))return null;
  const pages=[];
  for(let cy=0;cy<4;++cy)for(let cx=0;cx<4;++cx){
    const c=w.grid.getChunk(cx,cy);
    if(!c||Object.getPrototypeOf(c)!==Chunk.prototype||c.cx!==cx||c.cy!==cy||
        c.serialize!==Chunk.prototype.serialize||!c.roofs.every(v=>v===0))return null;
    pages.push({cx,cy,blob:c.serialize(),roofs:encodeRoofRle(c.roofs)});
  }
  if(saveChunkBatch(s.db,roomId,pages,nowMs)!==16||!current())return null;
  save(s,0,nowMs,packFluidAmounts(w.fluid));
  const cut=archiveCaseRelayStoredTerrain(raw,roomId);
  return cut?.frame===0&&cut.nowMs===nowMs&&current()?cut.digest:null;
}
export function captureArchiveCaseRelayNativeTerrain(s:Scope,frame:number,nowMs:number,current:()=>boolean):string|null{
  const {world:w,raw,roomId}=s;
  const first=archiveCaseRelayStoredTerrain(raw,roomId);
  if(!first||!current()||frame!==w.frame||frame<first.frame||nowMs<first.nowMs||!archiveCaseRelayHotTerrain(w,roomId)||
    !bytesEqual(packFluidAmounts(w.fluid),first.fluid))return null;
  if(first.frame!==frame)save(s,frame,nowMs,first.fluid);
  const after=archiveCaseRelayStoredTerrain(raw,roomId);
  return after?.frame===frame&&after.nowMs===(first.frame===frame?first.nowMs:nowMs)&&current()?after.digest:null;
}
export function restoreArchiveCaseRelayNativeTerrain(s:Scope,frame:number,digest:string,current:()=>boolean):boolean{
  const {world:w,raw,roomId}=s;
  const first=archiveCaseRelayStoredTerrain(raw,roomId);
  if(!first||first.frame!==frame||first.digest!==digest||!current()||!isArchiveCaseRelayNativeWorld(w,roomId)||
    w.frame!==0||w.grid.chunks.size!==0||w.physics.bodies.size!==0||w.playerCount!==0)return false;
  const r=WorldSim.prototype.restoreWorldFromDb.call(w,s.db,roomId);
  if(!r.applied||r.reason!=='ok'||r.seedAdopted||r.seed!==seed||r.storedSeed!==seed||r.frame!==frame||
    r.chunksLoaded!==16||r.roofsLoaded!==16||r.chunksMissing!==0||r.roofsMissing!==0||
    r.fluidCells!==0||r.fluidSkippedSolid!==0||r.fluidUnreadable!==0||!archiveCaseRelayHotTerrain(w,roomId)||
    !bytesEqual(packFluidAmounts(w.fluid),first.fluid)||!current())return false;
  return archiveCaseRelayStoredTerrain(raw,roomId)?.digest===digest;
}

/** Exact 25-page V5 terrain + roof/zero FLV for the selected original W8 map. */
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { unpackTile } from '../../../shared/types/tile.ts';
import { packChunkBlob, saveChunk, saveChunkRoofs, saveWorldState, type DbLike } from '../db/repo.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W,encodeRoofRle } from './chunk.ts';
import { FluidField,packFluidAmounts } from './fluid.ts';
import { originalWindShiftOrderLayout,WIND_SHIFT_ORDER_SIDE,WIND_SHIFT_ORDER_PAGES,WIND_SHIFT_ORDER_SEED,
  WIND_SHIFT_ORDER_MAP,WIND_SHIFT_ORDER_LANDING } from './r2_wind_own_shift_order_layout.ts';
import { isOriginalWindShiftOrderWorld,windShiftOrderNativeWord,windShiftOrderDryFoot } from './r2_wind_own_shift_order_geometry.ts';
import { windShiftOrderFrame } from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';

const SIDE=WIND_SHIFT_ORDER_SIDE,AXIS=SIDE/CHUNK_W,CELLS=CHUNK_W*CHUNK_W;
let immutableBytes:Readonly<{roof:Uint8Array;zero:Uint8Array}>|undefined;
function sectionBytes(){return immutableBytes??=Object.freeze({
  roof:encodeRoofRle(new Uint16Array(CELLS)),zero:packFluidAmounts(new FluidField(SIDE,SIDE)),
});}
const bytes=(x:unknown,y:Uint8Array)=>x instanceof Uint8Array&&x.byteLength===y.byteLength&&x.every((v,i)=>v===y[i]);
const time=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
function page(cx:number,cy:number){
  const source=originalWindShiftOrderLayout().words,c=new Uint32Array(CELLS);
  for(let i=0;i<CELLS;i++)c[i]=source[(cy*CHUNK_W+Math.floor(i/CHUNK_W))*SIDE+cx*CHUNK_W+i%CHUNK_W]!;
  return packChunkBlob(c);
}
export function readOriginalWindShiftOrderTerrain(raw:SqlConnection,roomId:string,expectedFrame?:number){
  try{
    const {roof,zero}=sectionBytes();
    const state=raw.all('SELECT * FROM main.room_world_state',[]),tiles=raw.all(
      'SELECT * FROM main.room_chunks ORDER BY chunk_y,chunk_x',[]),roofs=raw.all(
      'SELECT * FROM main.room_chunk_roofs ORDER BY chunk_y,chunk_x',[]);
    const r=state[0],bornAt=tiles[0]?.updated_at;
    if(state.length!==1||!r||r.room_id!==roomId||r.seed!==WIND_SHIFT_ORDER_SEED||r.size_cells!==SIDE||
       r.biome!=='MEADOW'||!windShiftOrderFrame(r.frame)||(expectedFrame!==undefined&&r.frame!==expectedFrame)||
       !time(r.updated_at)||!time(bornAt)||r.updated_at<bornAt||!bytes(r.fluid_blob,zero)||
       tiles.length!==WIND_SHIFT_ORDER_PAGES||roofs.length!==WIND_SHIFT_ORDER_PAGES)return null;
    const digest=createHash('sha256').update(JSON.stringify([WIND_SHIFT_ORDER_MAP,roomId,r.frame,r.updated_at,bornAt]));
    for(let i=0;i<WIND_SHIFT_ORDER_PAGES;i++){
      const cx=i%AXIS,cy=Math.floor(i/AXIS),t=tiles[i],rf=roofs[i],expected=page(cx,cy);
      if(!t||!rf||t.room_id!==roomId||rf.room_id!==roomId||t.chunk_x!==cx||rf.chunk_x!==cx||t.chunk_y!==cy||
         rf.chunk_y!==cy||t.version!==1||t.updated_at!==bornAt||rf.updated_at!==bornAt||
         !bytes(t.tiles_blob,expected)||!bytes(rf.roofs_blob,roof))return null;
      digest.update(expected).update(roof);
    }
    digest.update(zero);
    return Object.freeze({frame:r.frame,updatedAt:r.updated_at,digest:digest.digest('hex')});
  }catch{return null;}
}
export function isCurrentOriginalWindShiftOrderTerrain(world:WorldSim){
  if(!isOriginalWindShiftOrderWorld(world)||world.grid.chunks.size!==WIND_SHIFT_ORDER_PAGES)return false;
  for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++)if(windShiftOrderNativeWord(world,x,y)===null)return false;
  return Buffer.compare(packFluidAmounts(world.fluid),sectionBytes().zero)===0;
}
function empty(world:WorldSim){
  return isOriginalWindShiftOrderWorld(world)&&world.frame===0&&world.grid.chunks.size===0&&
    world.physics.bodies.size===0&&world.playerCount===0;
}
export function installOriginalWindShiftOrderTerrain(raw:SqlConnection,db:DbLike,world:WorldSim,nowMs:number){
  if(!empty(world)||!time(nowMs)||raw.get('SELECT 1 FROM main.room_world_state LIMIT 1',[])||
     raw.get('SELECT 1 FROM main.room_chunks LIMIT 1',[])||raw.get('SELECT 1 FROM main.room_chunk_roofs LIMIT 1',[]))return null;
  const {roof,zero}=sectionBytes(),words=originalWindShiftOrderLayout().words;
  for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++)WorldSim.prototype.setCell.call(world,x,y,unpackTile(words[y*SIDE+x]!));
  if(!isCurrentOriginalWindShiftOrderTerrain(world)||!windShiftOrderDryFoot(world,WIND_SHIFT_ORDER_LANDING.x,WIND_SHIFT_ORDER_LANDING.y))return null;
  for(let cy=0;cy<AXIS;cy++)for(let cx=0;cx<AXIS;cx++){
    saveChunk(db,world.roomId,cx,cy,page(cx,cy),nowMs);
    saveChunkRoofs(db,world.roomId,cx,cy,roof,nowMs);
  }
  saveWorldState(db,{roomId:world.roomId,seed:WIND_SHIFT_ORDER_SEED,sizeCells:SIDE,biome:'MEADOW',frame:0,fluid:zero,nowMs});
  return readOriginalWindShiftOrderTerrain(raw,world.roomId,0);
}
export function restoreOriginalWindShiftOrderTerrain(raw:SqlConnection,db:DbLike,world:WorldSim,frame:number){
  if(!empty(world))return null;
  const before=readOriginalWindShiftOrderTerrain(raw,world.roomId,frame);
  if(!before)return null;
  const r=WorldSim.prototype.restoreWorldFromDb.call(world,db,world.roomId);
  const after=readOriginalWindShiftOrderTerrain(raw,world.roomId,frame);
  return r.applied&&!r.seedAdopted&&r.frame===frame&&r.chunksLoaded===WIND_SHIFT_ORDER_PAGES&&
    r.roofsLoaded===WIND_SHIFT_ORDER_PAGES&&!r.chunksMissing&&!r.roofsMissing&&!r.fluidCells&&!r.fluidUnreadable&&
    !r.fluidSkippedSolid&&after?.digest===before.digest&&isCurrentOriginalWindShiftOrderTerrain(world)?after:null;
}
export function captureOriginalWindShiftOrderTerrain(raw:SqlConnection,db:DbLike,world:WorldSim,nowMs:number){
  const old=readOriginalWindShiftOrderTerrain(raw,world.roomId);
  if(!old||world.frame<old.frame||!time(nowMs)||nowMs<old.updatedAt||!isCurrentOriginalWindShiftOrderTerrain(world))return null;
  saveWorldState(db,{roomId:world.roomId,seed:WIND_SHIFT_ORDER_SEED,sizeCells:SIDE,
    biome:'MEADOW',frame:world.frame,fluid:sectionBytes().zero,nowMs});
  return readOriginalWindShiftOrderTerrain(raw,world.roomId,world.frame);
}

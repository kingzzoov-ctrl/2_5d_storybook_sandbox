import {createHash} from 'node:crypto';
import { WorldSim } from '../sim/world_sim.ts';
import { FluidField, packFluidAmounts, readFluidAmounts } from './fluid.ts';
import { Chunk, EMPTY_TILE, encodeRoofRle } from './chunk.ts';
import { WorldGrid } from './grid.ts';
import { saveChunk,saveChunkRoofs,loadWorldState,saveWorldState } from '../db/repo.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readSugarOwnLocalRoot,type SugarOwnLocalRoot} from '../db/r2_original_sugar_own_local_private_file.ts';
import {sugarGrainIndex} from '../../../shared/types/r2_original_sugar_own_local_private_play.ts';
import {sugarDigest,type SugarOwnJournal} from '../db/r2_original_sugar_own_local_journal.ts';
import {SUGAR_SIDE,SUGAR_HEIGHT,SUGAR_PAGES,SUGAR_GRAINS,sugarOwnLocalCell,sugarOwnLocalRoof,sugarOwnLocalWater,sugarOwnLocalWord} from './r2_sugar_own_local_layout.ts';

const SEED=751, BIOME='DESSERT', TOTAL=SUGAR_PAGES*SUGAR_PAGES;
function inside(x:number,y:number){return x>=0&&y>=0&&x<SUGAR_SIDE&&y<SUGAR_HEIGHT;}
export function newSugarOwnTerrainWorld(roomId:string){
  return new WorldSim({sizeCells:SUGAR_SIDE,seed:SEED,roomId,biome:BIOME,collision:true,wiring:false,mobs:false,camps:[],altars:[],
    archiveSink:null,regionAt:(x,y)=>inside(x,y)?'sugar-tide-shoal':null,biomeAt:(x,y)=>inside(x,y)?BIOME:null,allowFluidAdvance:()=>false});
}
const bytes=(v:unknown):v is Uint8Array=>v instanceof Uint8Array;
const same=(a:unknown,b:Uint8Array)=>bytes(a)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const maskOf=(i:SugarOwnJournal)=>i.state.grains.reduce((m,g)=>m|(1<<sugarGrainIndex(g.at)),0);
function page(cx:number,cy:number,mask:number){
  let version=1;
  for(let i=0;i<SUGAR_GRAINS.length;i++){
    const [x,y]=SUGAR_GRAINS[i]!.cell;
    // WorldSim.setCell writes changed OBJ through Chunk.writeCell (+1) and
    // explicitly marks the same native cell dirty (+1). The disk page must
    // precommit the exact resulting native page version, not a logical +1.
    if((mask&(1<<i))&&Math.floor(x/16)===cx&&Math.floor(y/16)===cy)version+=2;
  }
  const data=new Uint8Array(1024),roof=new Uint16Array(256),dv=new DataView(data.buffer);
  for(let i=0;i<256;i++){
    const x=cx*16+i%16,y=cy*16+(i>>4);
    dv.setUint32(i*4,sugarOwnLocalWord(x,y,mask)??EMPTY_TILE,true);
    if(x<SUGAR_SIDE&&y<SUGAR_SIDE)roof[i]=sugarOwnLocalRoof(x,y);
  }
  return {data,roof,roofBytes:encodeRoofRle(roof),version};
}
const expectedPages=new Map<number,ReadonlyArray<ReturnType<typeof page>>>();
function pages(mask:number){
  let p=expectedPages.get(mask);
  if(!p){p=Array.from({length:TOTAL},(_,i)=>page(i%SUGAR_PAGES,Math.floor(i/SUGAR_PAGES),mask));expectedPages.set(mask,p);}
  return p;
}
export type SugarTerrainCut=Readonly<{frame:number;mask:number;digest:string}>;
export function readSugarOwnTerrainCut(raw:SqlConnection,roomId:string,image:SugarOwnJournal):SugarTerrainCut|null{
  try{
    const mask=maskOf(image),p=pages(mask);
    const d=raw.all('SELECT room_id,chunk_x,chunk_y,tiles_blob,version FROM room_chunks ORDER BY chunk_y,chunk_x',[]);
    const r=raw.all('SELECT room_id,chunk_x,chunk_y,roofs_blob FROM room_chunk_roofs ORDER BY chunk_y,chunk_x',[]);
    const ws=raw.all('SELECT room_id,seed,size_cells,biome,frame,fluid_blob FROM room_world_state',[]);
    const w=ws[0];
    if(d.length!==TOTAL||r.length!==TOTAL||ws.length!==1||!w||w.room_id!==roomId||w.seed!==SEED||w.size_cells!==SUGAR_SIDE||
      w.biome!==BIOME||typeof w.frame!=='number'||!Number.isSafeInteger(w.frame)||w.frame<0||!bytes(w.fluid_blob))return null;
    const fluid=readFluidAmounts(w.fluid_blob);
    if(!fluid||fluid.width!==SUGAR_SIDE||fluid.height!==SUGAR_SIDE||!fluid.amount.every((v,i)=>v===sugarOwnLocalWater(i%SUGAR_SIDE,Math.floor(i/SUGAR_SIDE))))return null;
    const checks:string[][]=[];
    for(let i=0;i<p.length;i++){
      const x=i%SUGAR_PAGES,y=Math.floor(i/SUGAR_PAGES),dr=d[i]!,rr=r[i]!,e=p[i]!;
      if(dr.room_id!==roomId||rr.room_id!==roomId||dr.chunk_x!==x||rr.chunk_x!==x||dr.chunk_y!==y||rr.chunk_y!==y||
        dr.version!==e.version||!same(dr.tiles_blob,e.data)||!same(rr.roofs_blob,e.roofBytes))return null;
      checks.push([String(e.version),hash(dr.tiles_blob as Uint8Array),hash(rr.roofs_blob as Uint8Array)]);
    }
    return Object.freeze({frame:w.frame,mask,digest:sugarDigest(['sugar-terrain@1',roomId,SEED,SUGAR_SIDE,BIOME,w.frame,mask,hash(w.fluid_blob),checks])});
  }catch{return null;}
}
function real(w:WorldSim){return Object.getPrototypeOf(w)===WorldSim.prototype&&Object.getPrototypeOf(w.grid)===WorldGrid.prototype
  &&Object.getPrototypeOf(w.fluid)===FluidField.prototype&&w.fluid.width===SUGAR_SIDE&&w.fluid.height===SUGAR_SIDE&&w.terrainCollision;}
function projectFluids(w:WorldSim,mask:number){
  for(let y=0;y<SUGAR_SIDE;y++)for(let x=0;x<SUGAR_SIDE;x++){
    const t=sugarOwnLocalCell(x,y,mask)!;
    FluidField.prototype.setCell.call(w.fluid,x,y,{base:t.base,elev:t.elev,
      solid:WorldGrid.prototype.isSolidAt.call(w.grid,x,y),amount:sugarOwnLocalWater(x,y)});
  }
}
export function verifySugarOwnHotTerrain(w:WorldSim,mask:number){
  if(!real(w)||w.grid.chunks.size!==TOTAL)return false;
  const p=pages(mask);
  return p.every((e,i)=>{
    const c=WorldGrid.prototype.getChunk.call(w.grid,i%SUGAR_PAGES,Math.floor(i/SUGAR_PAGES));
    return !!c&&Object.getPrototypeOf(c)===Chunk.prototype&&c.version===e.version&&same(Chunk.prototype.serialize.call(c),e.data)
      &&c.roofs.every((v,k)=>v===e.roof[k]);
  })&&Array.from({length:SUGAR_SIDE*SUGAR_SIDE},(_,i)=>i).every(i=>{
    const x=i%SUGAR_SIDE,y=Math.floor(i/SUGAR_SIDE);
    return FluidField.prototype.amountAt.call(w.fluid,x,y)===sugarOwnLocalWater(x,y);
  });
}
export function installSugarOwnTerrain(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='install'||!real(r.world)||r.world.playerCount!==0||r.world.frame!==0)throw Error('Sugar terrain install scope');
  const w=r.world;
  for(let y=0;y<SUGAR_SIDE;y++)for(let x=0;x<SUGAR_SIDE;x++){
    WorldSim.prototype.setCell.call(w,x,y,sugarOwnLocalCell(x,y,0)!);
    const roof=sugarOwnLocalRoof(x,y);if(roof)WorldGrid.prototype.setRoof.call(w.grid,x,y,roof);
  }
  projectFluids(w,0);
  for(let i=0;i<TOTAL;i++){
    const cx=i%SUGAR_PAGES,cy=Math.floor(i/SUGAR_PAGES),c=w.grid.getChunk(cx,cy)!;
    c.version=1;c.markSaved();
    saveChunk(r.db,r.room.id,cx,cy,Chunk.prototype.serialize.call(c),r.nowMs,1);
    saveChunkRoofs(r.db,r.room.id,cx,cy,encodeRoofRle(c.roofs),r.nowMs);
  }
  saveWorldState(r.db,{roomId:r.room.id,seed:SEED,sizeCells:SUGAR_SIDE,biome:BIOME,frame:0,fluid:packFluidAmounts(w.fluid),nowMs:r.nowMs});
  const cut=readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage);
  if(!cut||cut.frame!==0||!verifySugarOwnHotTerrain(w,0)||!r.current())throw Error('Sugar terrain install readback');
  return cut;
}
export function resumeSugarOwnTerrain(root:SugarOwnLocalRoot,raw:SqlConnection,expected:SugarTerrainCut){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='resume'||!real(r.world)||r.world.playerCount!==0)return false;
  const f=readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage);
  if(!f||JSON.stringify(f)!==JSON.stringify(expected))return false;
  const restore=WorldSim.prototype.restoreWorldFromDb.call(r.world,r.db,r.room.id);
  if(!restore.applied||restore.seed!==SEED||restore.frame!==f.frame||restore.chunksLoaded!==TOTAL||restore.roofsLoaded!==TOTAL||
     restore.chunksMissing!==0||restore.roofsMissing!==0||restore.fluidCells!==10||restore.fluidUnreadable!==0||restore.fluidSkippedSolid!==0)return false;
  projectFluids(r.world,f.mask);
  for(const [i,e] of pages(f.mask).entries()){
    const c=r.world.grid.getChunk(i%SUGAR_PAGES,Math.floor(i/SUGAR_PAGES));if(!c)return false;
    c.version=e.version;c.markSaved();
  }
  return verifySugarOwnHotTerrain(r.world,f.mask)&&r.current();
}
export type SugarCropWrite=Readonly<{grain:0|1|2|3;old:SugarTerrainCut;next:SugarTerrainCut}>;
export function stageSugarOwnCrop(root:SugarOwnLocalRoot,raw:SqlConnection,next:SugarOwnJournal,grain:0|1|2|3):SugarCropWrite{
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='chapter')throw Error('Sugar crop scope');
  const old=readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage),n=maskOf(next),[x,y]=SUGAR_GRAINS[grain]!.cell;
  if(!old||n!==(old.mask|(1<<grain))||n===old.mask||!verifySugarOwnHotTerrain(r.world,old.mask))
    throw Error('Sugar crop exact prior missing');
  const cx=Math.floor(x/16),cy=Math.floor(y/16),p=pages(n)[cy*SUGAR_PAGES+cx]!;
  saveChunk(r.db,r.room.id,cx,cy,p.data,r.nowMs,p.version);
  const after=readSugarOwnTerrainCut(raw,r.room.id,next);
  if(!after||after.frame!==old.frame||after.mask!==n||!r.current())throw Error('Sugar crop exact staged cut missing');
  return Object.freeze({grain,old,next:after});
}
export function publishSugarOwnCrop(root:SugarOwnLocalRoot,raw:SqlConnection,w:SugarCropWrite){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.operation!=='chapter'||!r.current()||!verifySugarOwnHotTerrain(r.world,w.old.mask)||
    readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage)?.digest!==w.next.digest)return false;
  const [x,y]=SUGAR_GRAINS[w.grain]!.cell;
  WorldSim.prototype.setCell.call(r.world,x,y,{obj:0});
  const c=r.world.grid.getChunk(Math.floor(x/16),Math.floor(y/16));
  if(!c||!verifySugarOwnHotTerrain(r.world,w.next.mask)||!r.current())return false;
  c.markSaved();return true;
}
export function captureSugarOwnTerrain(root:SugarOwnLocalRoot,raw:SqlConnection):SugarTerrainCut{
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='capture')throw Error('Sugar terrain capture scope');
  const old=readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage);
  if(!old||old.frame>r.frame||!verifySugarOwnHotTerrain(r.world,old.mask))throw Error('Sugar terrain capture unequal');
  const now=loadWorldState(r.db,r.room.id);
  if(!now?.fluid_blob||!same(packFluidAmounts(r.world.fluid),now.fluid_blob))throw Error('Sugar terrain water changed');
  if(raw.run('UPDATE main.room_world_state SET frame=?,updated_at=? WHERE room_id=? AND seed=? AND size_cells=? AND biome=? AND frame=? AND fluid_blob=?',
    [r.frame,r.nowMs,r.room.id,SEED,SUGAR_SIDE,BIOME,old.frame,now.fluid_blob]).changes!==1)throw Error('Sugar exact captured frame CAS missed');
  const cut=readSugarOwnTerrainCut(raw,r.room.id,r.chapterImage);
  if(!cut||cut.frame!==r.frame||cut.mask!==old.mask||!r.current())throw Error('Sugar terrain cold source mismatch');
  return cut;
}

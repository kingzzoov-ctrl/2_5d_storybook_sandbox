/** Native physical world for an explicitly selected nine-region File only.
 * The trusted Room port owns seats and profiles; this module owns V5 geometry
 * and genuine physical proof. No legacy selection or public registry is used. */
import { createHash } from 'node:crypto';
import { BaseFluid, Elevation, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER, type DynamicBody } from '../../../shared/types/physics.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import { saveChunk, saveChunkBatch, saveWorldState, unpackChunkBlob } from '../db/repo.ts';
import { nineCounter, nineDigest, nineRef, type NineCheckpoint, type NineLeg, type NineLegId, type NineLocation,
  type NineNativeRoom, type NineRootView, type NineScope, type NineWorldFactory, type NineBodyPin,
  type NineNativeStage, type NineCrossStage, type NineMoveStage, type NineFoot } from '../db/r2_nine_region_contract.ts';
import { isCurrentNineRootView, isNineRegionNativeRaw, readNineNativeTransactionActive } from '../db/r2_nine_region_file.ts';
import { createNineRoomPort } from '../net/r2_nine_region_room_port.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { Chunk, encodeRoofRle } from '../world/chunk.ts';
import { FluidField, FluidKind, packFluidAmounts, readFluidAmounts } from '../world/fluid.ts';
import { WorldGrid } from '../world/grid.ts';
import { NINE_INITIAL_TERRAIN, NINE_LOCATIONS, NINE_REGION_SITES,
  isNineOriginalCreekBridge, nineExpectedRoof, nineExpectedWord, nineFluidBase, nineFluidShape, nineFoot,
  nineInitialFluid, nineLegPads, nineLogicalCell, ninePageAxis, nineRegionLayout, nineRoadWord,
  validNineTerrainState, type NineTerrainState } from '../world/r2_nine_region_layout.ts';
import { SALT_OWN_BEACON_DIALS, saltOwnBeaconPairIndex, type SaltOwnBeaconPair } from '../world/r2_salt_own_beacon_layout.ts';
import type { CreekBayRoute } from '../world/chapters/creek_bay_graybox.ts';
import { DOS_GATES } from '../world/r2_dawn_creek_orchard_sugar_layout.ts';
import { NIGHT_OWN_RACK_SHIFT_STOCK, NIGHT_OWN_RACK_SHIFT_RACK } from '../world/r2_night_own_rack_shift_layout.ts';
import { creekBayDownstreamInRange } from '../world/chapters/creek_bay_hydraulics.ts';
import { FIRST_WHEAT } from '../world/chapters/orchard_valley_scene.ts';
import { WorldSim } from './world_sim.ts';

export type NineRoomPort=Readonly<{
  rooms:Readonly<Record<NineLocation,NineNativeRoom>>;
  install(at:NineCheckpoint,foot:NineFoot):boolean;
  resume(at:NineCheckpoint,beforeJoin:()=>boolean):boolean;
  capture(at:NineCheckpoint):boolean;
  pin(at:NineCheckpoint):NineBodyPin|null;
  validateHot(at:NineCheckpoint):boolean;
  stageMove(view:NineRootView,foot:NineFoot):NineMoveStage|null;
  stageTransfer(view:NineRootView,at:NineCheckpoint,foot:NineFoot):NineCrossStage|null;
  publishBag(view:NineRootView,before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>):boolean;
  hold():void;
}>;
const physical=new WeakMap<WorldSim,NineLocation>();
const installed=new WeakMap<WorldSim,Install>();
const orchardBirth=new WeakMap<WorldSim,ReturnType<typeof WorldSim.createNineRegionOrchardWorld>>();
const equal=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const sha=(data:string|Uint8Array)=>createHash('sha256').update(data).digest('hex');
const sameFoot=(a:NineFoot,b:NineFoot)=>a.x===b.x&&a.y===b.y&&a.z===b.z;
const frame=(n:unknown):n is number=>nineCounter(n)&&n<=0xffffffff;
const phase=(raw:SqlConnection,active:boolean)=>isNineRegionNativeRaw(raw)&&readNineNativeTransactionActive(raw)===active;
const finite=(x:number)=>Number.isFinite(x)&&!Object.is(x,-0);
const frameNow=()=>Math.floor(Date.now());
const versionTag='nine-v5-physical-cut@1';
type PageCut=Readonly<{cx:number;cy:number;version:number;tiles:Uint8Array;roofs:Uint8Array;updatedAt:number}>;
type Saved=Readonly<{region:NineLocation;room:string;frame:number;updatedAt:number;
  fluid:Uint8Array;pages:readonly PageCut[];positive:number;check:string}>;
type Pending=Readonly<{before:NineTerrainState;next:NineTerrainState;region:NineLocation;old:Saved;updated:Saved}>;
type Install={scope:NineScope;db:SqliteDb;raw:SqlConnection;port:NineRoomPort; state:NineTerrainState;
  ready:boolean; held:boolean; pending:Pending|null; lease:NineRootView|null};
export const nineTerrainEpoch=(scope:NineScope,r:NineLocation)=>sha(JSON.stringify([
  'nine-region-terrain@1',scope.bindingDigest,scope.installation,scope.roomIds[r],NINE_REGION_SITES[r].version,
]));
const prefix=(r:NineLocation)=>'r2:nine:'+r+':';
export function createNineRegionWorld(r:NineLocation,id:string):WorldSim {
  if(!NINE_LOCATIONS.includes(r)||!id.startsWith(prefix(r))||
     /^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(id.slice(prefix(r).length))?.[0]!==id.slice(prefix(r).length))
    throw Error('Nine-region world requires an exact private room ID');
  const m=NINE_REGION_SITES[r],entry=nineFoot(m.entry);
  let w:WorldSim;
  if(r==='orchard'){
    const born=WorldSim.createNineRegionOrchardWorld(id);w=born.world;orchardBirth.set(w,born);
  }else{
    w=new WorldSim({roomId:id,seed:m.seed,sizeCells:m.width,biome:m.biome,collision:true,
      mobs:r==='creek',wiring:false,camps:[],altars:[],archiveSink:null,townCenter:entry,respawnPoint:entry,
      regionAt:(x,y)=>nineLogicalCell(r,Math.floor(x),Math.floor(y))?m.region:null,
      biomeAt:(x,y)=>nineLogicalCell(r,Math.floor(x),Math.floor(y))?m.localBiome:null,
      allowFluidAdvance:()=>false});
  }
  physical.set(w,r);
  if(!hasNineWorldIdentity(w,r))throw Error('Wrong native WorldSim origin for nine-region room');
  return w;
}
export function hasNineWorldIdentity(w:WorldSim,r:NineLocation):boolean {
  const m=NINE_REGION_SITES[r],n=m.width*m.width,f=w.fluid;
  return physical.get(w)===r&&Object.getPrototypeOf(w)===WorldSim.prototype&&w.roomId.startsWith(prefix(r))&&
    w.worldSeed===m.seed&&w.sizeCells===m.width&&w.biomeName===m.biome&&w.terrainCollision===true&&!w.wiringOn&&frame(w.frame)&&
    Object.getPrototypeOf(w.grid)===WorldGrid.prototype&&Object.getPrototypeOf(f)===FluidField.prototype&&
    Object.getPrototypeOf(w.physics)===PhysicsWorld.prototype&&w.physics.bodies instanceof Map&&w.grid.chunks instanceof Map&&
    w.playerPosition===WorldSim.prototype.playerPosition&&w.vitalsOf===WorldSim.prototype.vitalsOf&&
    w.setCell===WorldSim.prototype.setCell&&w.grid.cellAt===WorldGrid.prototype.cellAt&&w.grid.roofAt===WorldGrid.prototype.roofAt&&
    f.width===m.width&&f.height===m.width&&f.amount instanceof Int32Array&&f.amount.length===n&&
    [f.base,f.solid,f.elev].every(a=>a instanceof Uint8Array&&a.length===n);
}
const atOwn=(h:Install,w:WorldSim,r:NineLocation)=>
  !h.held&&installed.get(w)===h&&h.port.rooms[r].world===w&&h.port.rooms[r].room.id===w.roomId&&
  h.port.rooms[r].terrainEpochRef===nineTerrainEpoch(h.scope,r)&&hasNineWorldIdentity(w,r);
export function readNineTerrainState(w:WorldSim):NineTerrainState|null {
  const h=installed.get(w),r=physical.get(w);
  return h&&r&&atOwn(h,w,r)?h.state:null;
}
export function nineOrchardBirth(w:WorldSim) {
  const h=installed.get(w);return h&&atOwn(h,w,'orchard')?orchardBirth.get(w)??null:null;
}
function page(w:WorldSim,cx:number,cy:number){
  const p=WorldGrid.prototype.getChunk.call(w.grid,cx,cy);
  return p&&Object.getPrototypeOf(p)===Chunk.prototype&&p.cx===cx&&p.cy===cy&&p.serialize===Chunk.prototype.serialize&&
    frame(p.version)&&p.cells instanceof Uint32Array&&p.cells.length===256&&p.roofs instanceof Uint16Array&&p.roofs.length===256?p:null;
}
export function readNineTerrain(w:WorldSim,r:NineLocation,x:number,y:number,expected?:NineTerrainState){
  const h=installed.get(w),s=expected??h?.state;
  if(!h||!s||!atOwn(h,w,r)||!nineLogicalCell(r,x,y))return null;
  const p=page(w,x>>4,y>>4),i=(y%16)*16+x%16,word=nineExpectedWord(r,x,y,s),roof=nineExpectedRoof(r,x,y);
  if(word===null||!p||p.cells[i]!==word||p.roofs[i]!==roof||w.grid.cellAt(x,y)!==word||w.grid.roofAt(x,y)!==roof)return null;
  const t=unpackTile(word),f=w.fluid,j=f.index(x,y),amount=f.amountAt(x,y),kind=f.kindAt(x,y);
  if(j!==y*NINE_REGION_SITES[r].width+x||f.amount[j]!==amount||f.elev[j]!==t.elev||
     f.base[j]!==nineFluidBase(r,x,y,t.base)||f.solid[j]!==Number(w.grid.isSolidAt(x,y)))return null;
  return Object.freeze({word,roof,amount,kind,tile:t});
}
function footprint(w:WorldSim,r:NineLocation,x:number,y:number,dry:boolean,roadOnly=false):boolean{
  const radius=RADIUS_PLAYER,p=w.physics,s=installed.get(w)?.state;
  if(!s||!finite(x)||!finite(y)||PhysicsWorld.prototype.isBlockedAt.call(p,x,y,radius))return false;
  const z=PhysicsWorld.prototype.groundZAt.call(p,x,y);
  if(z!==0&&(dry||r!=='creek'||z!==-1))return false;
  for(let cy=Math.floor(y-radius);cy<=Math.floor(y+radius);cy++)for(let cx=Math.floor(x-radius);cx<=Math.floor(x+radius);cx++){
    const dx=x-Math.max(cx,Math.min(cx+1,x)),dy=y-Math.max(cy,Math.min(cy+1,y));
    if(dx*dx+dy*dy>=radius*radius)continue;
    const v=readNineTerrain(w,r,cx,cy,s);
    if(!v||!canEnter(null,v.tile,0)||PhysicsWorld.prototype.isSolidCell.call(p,cx,cy))return false;
    if(v.amount===0&&v.kind===FluidKind.NONE&&nineRoadWord(r,v.word))continue;
    if(!roadOnly&&v.amount===0&&v.kind===FluidKind.NONE&&v.tile.elev===Elevation.GROUND&&
        (r==='orchard'&&v.tile.base===BaseFluid.GRASS||
          r==='sugar'&&v.tile.floor===2&&v.tile.base===BaseFluid.GOLD_SAND))continue;
    if(!dry&&!roadOnly&&(r==='creek'&&v.kind===FluidKind.WATER&&isNineOriginalCreekBridge(v.word)||
      r==='sugar'&&v.tile.elev===Elevation.GROUND&&v.tile.floor===2&&
        (v.tile.base===BaseFluid.GOLD_SAND||v.tile.base===BaseFluid.SHALLOW_WATER)))continue;
    return false;
  }
  return true;
}
function bodyCurrent(w:WorldSim,r:NineLocation,id:string,b:DynamicBody,roadOnly=false):boolean {
  const q=w.playerPosition(id),v=w.vitalsOf(id);
  return w.playerCount===1&&w.physics.bodies.get(id)===b&&b.id===id&&b.z===0&&b.vz===0&&
    b.radius===RADIUS_PLAYER&&b.state===BodyState.NORMAL&&w.bodyStateOf(id)===BodyState.NORMAL&&
    b.carrying===null&&b.carriedBy===null&&!w.isPlayerAfk(id)&&!!q&&q.x===b.x&&q.y===b.y&&q.z===b.z&&
    !!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&footprint(w,r,b.x,b.y,roadOnly,roadOnly);
}
export function readNineLocalBody(w:WorldSim,r:NineLocation,id:string){
  const b=w.physics.bodies.get(id),f=w.frame;
  if(!b||!bodyCurrent(w,r,id,b))return null;
  const foot=Object.freeze({x:b.x,y:b.y,z:b.z});
  const current=()=>f===w.frame&&sameFoot(foot,b)&&bodyCurrent(w,r,id,b);
  return Object.freeze({body:b,frame:f,foot,current});
}
export function nineCanMove(w:WorldSim,r:NineLocation,x:number,y:number):boolean {
  return footprint(w,r,x,y,false);
}
function free(w:WorldSim,r:NineLocation,q:NineFoot,except:DynamicBody|null){
  if(!footprint(w,r,q.x,q.y,true,true))return false;
  for(const b of w.physics.bodies.values()){
    if(b===except)continue;
    if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
      (Math.floor(b.x)===Math.floor(q.x)&&Math.floor(b.y)===Math.floor(q.y))||
      (Math.abs(b.z-q.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-q.x,b.y-q.y)<RADIUS_PLAYER+b.radius))return false;
  }
  return true;
}
type Pair=NonNullable<ReturnType<typeof nineLegPads>>;
function padCurrent(h:Install,p:Pair['origin']):boolean {
  const w=h.port.rooms[p.region].world;
  if(!atOwn(h,w,p.region)||!p.walk.every(([x,y])=>footprint(w,p.region,x+.5,y+.5,true,true)))return false;
  if(!p.sealed.every(([x,y])=>{
    const v=readNineTerrain(w,p.region,x,y);return !!v&&v.tile.obj===351&&v.amount===0&&
      v.kind===FluidKind.NONE&&PhysicsWorld.prototype.isSolidCell.call(w.physics,x,y);
  }))return false;
  if(p.marker){
    const v=readNineTerrain(w,p.region,...p.marker[0]);if(!v||v.tile.obj!==p.marker[1]||v.amount!==0)return false;
  }
  return true;
}
function landing(h:Install,p:Pair,owner:string,source:NineBodyPin){
  const from=h.port.rooms[p.origin.region].world,to=h.port.rooms[p.destination.region].world,q=nineFoot(p.destination.cell);
  const f=from.frame,g=to.frame,sourceFoot=source.foot;
  const before=()=>source.current()&&source.frame===f&&to.frame===g&&from.frame===f&&
    sameFoot(sourceFoot,source.body)&&Math.floor(sourceFoot.x)===p.origin.cell[0]&&Math.floor(sourceFoot.y)===p.origin.cell[1]&&
    bodyCurrent(from,p.origin.region,owner,source.body,true)&&padCurrent(h,p.origin)&&padCurrent(h,p.destination);
  const eligible=()=>before()&&to.playerCount===0&&!to.physics.bodies.has(owner)&&free(to,p.destination.region,q,null);
  const staged=(a:NineBodyPin)=>from.frame===f&&to.frame===g&&a.current()&&a.frame===g&&a.body!==source.body&&
    a.bodyRef!==source.bodyRef&&sameFoot(q,a.body)&&sameFoot(q,a.foot)&&bodyCurrent(to,p.destination.region,owner,a.body,true)&&
    free(to,p.destination.region,q,a.body)&&padCurrent(h,p.destination);
  return eligible()?Object.freeze({at:q,eligible,staged}):null;
}
const isFrameStep=(old:NineBodyPin,g:NineBodyPin)=>g.frame===old.frame+1&&g.tick===old.tick+1&&
  g.body===old.body&&g.bodyRef===old.bodyRef&&g.terrainEpochRef===old.terrainEpochRef;
function touches([x,y]:readonly[number,number],cx:number,cy:number){return (x>>4)===cx&&(y>>4)===cy;}
function pageVersion(r:NineLocation,cx:number,cy:number,s:NineTerrainState):number {
  const on=(p:readonly[number,number])=>touches(p,cx,cy);
  if(r==='creek'&&s.creekRoute&&DOS_GATES[s.creekRoute].some(on))return 2;
  if(r==='orchard'&&!s.orchardFirstWheat&&on(FIRST_WHEAT.soil))return 2;
  if(r==='kiln')return 1+Number(on(NIGHT_OWN_RACK_SHIFT_STOCK))*s.night.stockChanges+
    Number(on(NIGHT_OWN_RACK_SHIFT_RACK))*s.night.rackChanges;
  if(r==='salt'){
    const i=saltOwnBeaconPairIndex(s.saltDial);
    return 1+Number(on(SALT_OWN_BEACON_DIALS.head))*(Number(i>=1)+Number(i>=4))+
      Number(on(SALT_OWN_BEACON_DIALS.island))*(Number(i>=2)+Number(i>=3));
  }
  return 1;
}
const roofPages=new Map<string,Uint8Array>();
function expectedRoofs(r:NineLocation,cx:number,cy:number):Uint8Array{
  const key=JSON.stringify([r,cx,cy]),old=roofPages.get(key);if(old)return old;
  const out=encodeRoofRle(Uint16Array.from({length:256},(_,i)=>
    nineExpectedRoof(r,cx*16+i%16,cy*16+Math.floor(i/16))));
  roofPages.set(key,out);return out;
}
function saved(h:Install,r:NineLocation,s:NineTerrainState):Saved|'empty'|null{
  const raw=h.raw,room=h.scope.roomIds[r],m=NINE_REGION_SITES[r],a=ninePageAxis(r),n=a*a;
  const row=raw.get('SELECT room_id,seed,size_cells,biome,frame,updated_at,fluid_blob FROM main.room_world_state WHERE room_id=?',[room]);
  const cells=raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT '+String(n+1),[room]);
  const roofs=raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT '+String(n+1),[room]);
  if(!row&&!cells.length&&!roofs.length)return 'empty';
  if(!row||row.room_id!==room||row.seed!==m.seed||row.size_cells!==m.width||row.biome!==m.biome||
    !frame(row.frame)||!nineCounter(row.updated_at)||!(row.fluid_blob instanceof Uint8Array)||
    row.fluid_blob.length!==12+4*m.width*m.width||cells.length!==n||roofs.length!==n)return null;
  const fluid=Uint8Array.from(row.fluid_blob),f=readFluidAmounts(fluid),wetHash=sha(fluid);
  if(!f||f.width!==m.width||f.height!==m.width||!nineFluidShape(r,s,f.amount)||
    r==='creek'&&s.creekRoute&&wetHash!==s.creekFluidDigest)return null;
  const ps:PageCut[]=[],hsh=createHash('sha256'),born=roofs[0]?.updated_at;
  if(!nineCounter(born)||born>row.updated_at)return null;
  for(let i=0;i<n;i++){
    const c=cells[i]!,v=roofs[i]!,cx=i%a,cy=Math.floor(i/a),vExpected=pageVersion(r,cx,cy,s);
    if(c.chunk_x!==cx||c.chunk_y!==cy||v.chunk_x!==cx||v.chunk_y!==cy||c.version!==vExpected||
      !nineCounter(c.updated_at)||c.updated_at<born||c.updated_at>row.updated_at||(c.version===1&&c.updated_at!==born)||
      v.updated_at!==born||!(c.tiles_blob instanceof Uint8Array)||c.tiles_blob.length!==1024||
      !(v.roofs_blob instanceof Uint8Array)||!equal(v.roofs_blob,expectedRoofs(r,cx,cy)))return null;
    const parsed=unpackChunkBlob(c.tiles_blob);
    for(let j=0;j<256;j++)if(parsed[j]!==nineExpectedWord(r,cx*16+j%16,cy*16+Math.floor(j/16),s))return null;
    const p=Object.freeze({cx,cy,version:vExpected,tiles:Uint8Array.from(c.tiles_blob),roofs:Uint8Array.from(v.roofs_blob),updatedAt:c.updated_at});
    ps.push(p);hsh.update(JSON.stringify([cx,cy,vExpected,p.updatedAt])).update(p.tiles).update(p.roofs);
  }
  const check=sha(JSON.stringify([versionTag,r,m.version,room,m.seed,m.width,m.biome,row.frame,row.updated_at,hsh.digest('hex'),wetHash]));
  return Object.freeze({region:r,room,frame:row.frame,updatedAt:row.updated_at,fluid,pages:Object.freeze(ps),check,
    positive:f.amount.reduce((n,x)=>n+Number(x>0),0)});
}
function uniqueRows(h:Install):boolean{
  const ids=NINE_LOCATIONS.map(r=>h.scope.roomIds[r]),slots=ids.map(()=>'?').join(',');
  return new Set(ids).size===ids.length&&!h.raw.get(
    'SELECT 1 FROM main.room_chunks WHERE room_id NOT IN ('+slots+') UNION ALL '+
    'SELECT 1 FROM main.room_chunk_roofs WHERE room_id NOT IN ('+slots+') UNION ALL '+
    'SELECT 1 FROM main.room_world_state WHERE room_id NOT IN ('+slots+') LIMIT 1',[...ids,...ids,...ids]);
}
function settleFluid(w:WorldSim,r:NineLocation,s:NineTerrainState,b:Uint8Array):boolean {
  const f=readFluidAmounts(b),n=NINE_REGION_SITES[r].width;if(!f||f.width!==n||f.height!==n||!nineFluidShape(r,s,f.amount))return false;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const word=nineExpectedWord(r,x,y,s);if(word===null)return false;
    const t=unpackTile(word);
    FluidField.prototype.setCell.call(w.fluid,x,y,{elev:t.elev,base:nineFluidBase(r,x,y,t.base),
      solid:w.grid.isSolidAt(x,y),amount:f.amount[y*n+x]!});
  }
  return equal(b,packFluidAmounts(w.fluid));
}
function agrees(h:Install,r:NineLocation,c:Saved,s:NineTerrainState,exactFrame:boolean):boolean{
  const w=h.port.rooms[r].world;
  if(!atOwn(h,w,r)||(exactFrame?w.frame!==c.frame:w.frame<c.frame)||w.grid.chunks.size!==c.pages.length||
    !equal(c.fluid,packFluidAmounts(w.fluid)))return false;
  for(const p of c.pages){
    const q=page(w,p.cx,p.cy);
    if(!q||q.version!==p.version||!equal(q.serialize(),p.tiles)||!equal(encodeRoofRle(q.roofs),p.roofs))return false;
  }
  const m=NINE_REGION_SITES[r],f=w.fluid;
  for(let y=0;y<m.width;y++)for(let x=0;x<m.width;x++){
    const word=nineExpectedWord(r,x,y,s);if(word===null||w.grid.cellAt(x,y)!==word)return false;
    const t=unpackTile(word),i=y*m.width+x;
    if(f.index(x,y)!==i||f.base[i]!==nineFluidBase(r,x,y,t.base)||f.elev[i]!==t.elev||
      f.solid[i]!==Number(w.grid.isSolidAt(x,y)))return false;
  }
  return true;
}
function writeState(h:Install,r:NineLocation,b:Uint8Array,n:number,now:number){
  const m=NINE_REGION_SITES[r];
  saveWorldState(h.db,{roomId:h.scope.roomIds[r],seed:m.seed,sizeCells:m.width,biome:m.biome,frame:n,nowMs:now,fluid:b});
}
function fresh(w:WorldSim){
  return w.frame===0&&w.playerCount===0&&w.physics.bodies.size===0&&w.grid.chunks.size===0&&
    w.fluid.amount.every(x=>x===0)&&w.fluid.base.every(x=>x===BaseFluid.VOID)&&w.fluid.elev.every(x=>x===0)&&w.fluid.solid.every(x=>x===0);
}
function installTerrain(h:Install,r:NineLocation,now:number){
  const w=h.port.rooms[r].world,n=NINE_REGION_SITES[r].width,a=ninePageAxis(r);
  if(!atOwn(h,w,r)||!fresh(w)||!phase(h.raw,true)||saved(h,r,NINE_INITIAL_TERRAIN)!=='empty')return false;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const word=nineExpectedWord(r,x,y);if(word===null)return false;
    const t=unpackTile(word),roof=nineExpectedRoof(r,x,y);
    WorldSim.prototype.setCell.call(w,x,y,t);
    if(roof)WorldGrid.prototype.setRoof.call(w.grid,x,y,roof);
    FluidField.prototype.setCell.call(w.fluid,x,y,{elev:t.elev,base:nineFluidBase(r,x,y,t.base),
      solid:w.grid.isSolidAt(x,y),amount:nineInitialFluid(r,x,y)});
  }
  const p=[];
  for(let cy=0;cy<a;cy++)for(let cx=0;cx<a;cx++){
    const q=page(w,cx,cy);if(!q)return false;
    q.version=1;q.markSaved();
    p.push({cx,cy,blob:q.serialize(),roofs:encodeRoofRle(q.roofs)});
  }
  if(saveChunkBatch(h.db,w.roomId,p,now)!==a*a)return false;
  writeState(h,r,packFluidAmounts(w.fluid),0,now);
  const c=saved(h,r,NINE_INITIAL_TERRAIN);
  return !!c&&c!=='empty'&&agrees(h,r,c,NINE_INITIAL_TERRAIN,true);
}
function restoreTerrain(h:Install,r:NineLocation,c:Saved,s:NineTerrainState){
  const w=h.port.rooms[r].world;
  if(!atOwn(h,w,r)||!fresh(w)||!phase(h.raw,true))return false;
  const restored=WorldSim.prototype.restoreWorldFromDb.call(w,h.db,w.roomId),n=ninePageAxis(r)**2;
  if(!restored.applied||restored.seedAdopted||restored.seed!==w.worldSeed||restored.storedSeed!==w.worldSeed||
    restored.frame!==c.frame||restored.chunksLoaded!==n||restored.chunksMissing!==0||restored.roofsLoaded!==n||
    restored.roofsMissing!==0||restored.fluidCells!==c.positive||restored.fluidSkippedSolid!==0||restored.fluidUnreadable!==0)return false;
  return settleFluid(w,r,s,c.fluid)&&agrees(h,r,c,s,true);
}
type CK=Readonly<{cuts:readonly string[];state:NineTerrainState}>;
function decodeCut(h:Install,at:NineCheckpoint,cut:string):CK|null{
  if(typeof cut!=='string'||cut.length>4096)return null;
  try{
    const x=JSON.parse(cut);
    if(!Array.isArray(x)||x.length!==12||x[0]!==versionTag||x[1]!==h.scope.bindingDigest||x[2]!==h.scope.installation||
      x[3]!==at.region||x[4]!==at.visit||x[5]!==at.writerGeneration||x[6]!==at.bodyRef||
      x[7]!==at.checkpoint||x[8]!==at.inboundRef||x[9]!==at.inboundSeam||!Array.isArray(x[10])||x[10].length!==12||!x[10].every(nineDigest))return null;
    const z=x[11];
    if(!Array.isArray(z)||z.length!==8||(z[0]!==null&&z[0]!=='repair'&&z[0]!=='courier'&&z[0]!=='ecology')||
      !(z[1]===null||nineDigest(z[1]))||typeof z[2]!=='boolean'||
      (z[3]!=='stock'&&z[3]!=='held'&&z[3]!=='rack')||!nineCounter(z[4])||!nineCounter(z[5])||
      !nineCounter(z[6])||!nineCounter(z[7]))return null;
    const s:NineTerrainState=Object.freeze({creekRoute:z[0],creekFluidDigest:z[1],orchardFirstWheat:z[2],
      night:Object.freeze({stage:z[3],stockChanges:z[4],rackChanges:z[5]}),saltDial:Object.freeze([z[6],z[7]] as const)});
    if(!validNineTerrainState(s)||cut!==encodeCut(h,at,x[10],s))return null;
    return Object.freeze({cuts:Object.freeze(x[10].slice()),state:s});
  }catch{return null;}
}
function encodeCut(h:Install,at:NineCheckpoint,cuts:readonly string[],s:NineTerrainState){
  return JSON.stringify([versionTag,h.scope.bindingDigest,h.scope.installation,at.region,at.visit,at.writerGeneration,
    at.bodyRef,at.checkpoint,at.inboundRef,at.inboundSeam,cuts,[s.creekRoute,s.creekFluidDigest,s.orchardFirstWheat,s.night.stage,
    s.night.stockChanges,s.night.rackChanges,s.saltDial[0],s.saltDial[1]]]);
}
export type NineTerrainTransition=
  |Readonly<{kind:'creek-water';route:CreekBayRoute;before:Uint8Array;after:Uint8Array}>
  |Readonly<{kind:'orchard-wheat'}>
  |Readonly<{kind:'night-crate';before:NineTerrainState['night'];after:NineTerrainState['night']}>
  |Readonly<{kind:'salt-dial';before:SaltOwnBeaconPair;after:SaltOwnBeaconPair}>;
const sameNight=(a:NineTerrainState['night'],b:NineTerrainState['night'])=>
  a.stage===b.stage&&a.stockChanges===b.stockChanges&&a.rackChanges===b.rackChanges;
const samePair=(a:SaltOwnBeaconPair,b:SaltOwnBeaconPair)=>a[0]===b[0]&&a[1]===b[1];
const sameCount=(s:NineTerrainState,t:NineTerrainState)=>s.creekRoute===t.creekRoute&&s.creekFluidDigest===t.creekFluidDigest&&
  s.orchardFirstWheat===t.orchardFirstWheat&&sameNight(s.night,t.night)&&samePair(s.saltDial,t.saltDial);
/** Lane provided exact authorized transition, not arbitrary coordinates. Stage
 * V5 and FLV in the same actual native tx; publish hot only after readback. */
export function stageNineTerrainTransition(view:NineRootView,v:NineTerrainTransition):NineNativeStage|null{
  const w=view.world,r=view.region,h=installed.get(w);
  if(!h||h.lease!==view||h.pending||!atOwn(h,w,r)||h.raw!==view.raw||h.db!==view.db||
    !isCurrentNineRootView(view)||!view.mutationCurrent()||!phase(h.raw,true))return null;
  const s=h.state,old=saved(h,r,s);if(!old||old==='empty'||!agrees(h,r,old,s,false))return null;
  const next={...s};let fluid=old.fluid;
  if(v.kind==='creek-water'){
    if(r!=='creek'||s.creekRoute!==null||!Object.hasOwn(DOS_GATES,v.route)||!(v.after instanceof Uint8Array)||
      !(v.before instanceof Uint8Array)||!equal(v.before,old.fluid))return null;
    const f=readFluidAmounts(v.after);if(!f||!creekBayDownstreamInRange({split:f.amount[40*96+57]??-1,homes:f.amount[43*96+48]??-1,
      nursery:f.amount[48*96+61]??-1}))return null;
    next.creekRoute=v.route;fluid=Uint8Array.from(v.after);next.creekFluidDigest=sha(fluid);
    if(!nineFluidShape(r,next,f.amount))return null;
  }else if(v.kind==='orchard-wheat'){
    if(r!=='orchard'||!s.orchardFirstWheat)return null;next.orchardFirstWheat=false;
  }else if(v.kind==='night-crate'){
    if(r!=='kiln'||!sameNight(s.night,v.before))return null;
    const a=v.before,b=v.after;
    const use=a.stage==='stock'&&b.stage==='held'||a.stage==='held'&&b.stage==='stock';
    if(use?b.stockChanges!==a.stockChanges+1||b.rackChanges!==a.rackChanges:
      a.stage!=='held'||b.stage!=='rack'||b.stockChanges!==a.stockChanges||b.rackChanges!==a.rackChanges+1)return null;
    next.night=Object.freeze({...b});
  }else if(v.kind==='salt-dial'){
    if(r!=='salt'||!samePair(s.saltDial,v.before)||saltOwnBeaconPairIndex(v.after)!==saltOwnBeaconPairIndex(v.before)+1)return null;
    next.saltDial=Object.freeze([...v.after] as [number,number]);
  }else return null;
  const frozen=Object.freeze(next);
  if(!validNineTerrainState(frozen)||sameCount(s,frozen))return null;
  const now=Math.max(old.updatedAt,view.nowMs);if(!nineCounter(now))return null;
  for(const p of old.pages){
    const ver=pageVersion(r,p.cx,p.cy,frozen);
    if(ver===p.version)continue;
    if(ver!==p.version+1)throw Error('Nonlocal nine-region tile mutation');
    const q=Chunk.deserialize(p.tiles,p.cx,p.cy);
    for(let j=0;j<256;j++){
      const word=nineExpectedWord(r,p.cx*16+j%16,p.cy*16+Math.floor(j/16),frozen);
      if(word===null)throw Error('Missing exact selected terrain word');q.cells[j]=word;
    }
    saveChunk(h.db,old.room,p.cx,p.cy,q.serialize(),now,ver);
  }
  writeState(h,r,fluid,w.frame,now);
  const updated=saved(h,r,frozen);
  if(!updated||updated==='empty'||!view.mutationCurrent()||!phase(h.raw,true))throw Error('Nine-region tile cut not staged exactly');
  const st=Object.freeze({before:s,next:frozen,region:r,old,updated});h.pending=st;
  const held=()=>h.pending===st&&atOwn(h,w,r)&&phase(h.raw,false)&&h.state===s;
  return Object.freeze({
    commit(){
      if(!held())return false;
      const done=saved(h,r,frozen);
      if(!done||done==='empty'||done.check!==updated.check||!agrees(h,r,old,s,false))return false;
      for(let i=0;i<done.pages.length;i++){
        const a=old.pages[i]!,b=done.pages[i]!;if(a.version===b.version)continue;
        const p=page(w,b.cx,b.cy);if(!p)return false;
        const nx=unpackChunkBlob(b.tiles),ox=unpackChunkBlob(a.tiles);
        for(let j=0;j<256;j++)if(nx[j]!==ox[j])WorldSim.prototype.setCell.call(w,b.cx*16+j%16,b.cy*16+Math.floor(j/16),unpackTile(nx[j]!));
        p.version=b.version;p.markSaved();
      }
      if(!settleFluid(w,r,frozen,done.fluid)||!agrees(h,r,done,frozen,true))return false;
      h.state=frozen;h.pending=null;return true;
    },
    rollback(){
      if(!held())return false;
      const previous=saved(h,r,s);if(!previous||previous==='empty'||previous.check!==old.check||!agrees(h,r,old,s,false))return false;
      h.pending=null;return true;
    },
  });
}
function bindPhysical(scope:NineScope,db:SqliteDb,raw:SqlConnection):Install|null{
  if(Object.getPrototypeOf(db)!==SqliteDb.prototype||SqliteDb.prototype.connection.call(db)!==raw||
     !isNineRegionNativeRaw(raw)||!phase(raw,true)||!nineDigest(scope.bindingDigest)||!nineRef(scope.installation))return null;
  nineRegionLayout();
  const worlds=Object.freeze(Object.fromEntries(NINE_LOCATIONS.map(r=>[r,createNineRegionWorld(r,scope.roomIds[r])]))) as Readonly<Record<NineLocation,WorldSim>>;
  const epochs=Object.freeze(Object.fromEntries(NINE_LOCATIONS.map(r=>[r,nineTerrainEpoch(scope,r)]))) as Readonly<Record<NineLocation,string>>;
  const port=createNineRoomPort(scope,db,raw,worlds,epochs);if(!port)return null;
  const h:Install={scope,db,raw,port,state:NINE_INITIAL_TERRAIN,ready:false,held:false,pending:null,lease:null};
  for(const r of NINE_LOCATIONS){
    const {room,world,terrainEpochRef}=port.rooms[r];
    if(room.id!==world.roomId||world!==worlds[r]||room.id!==scope.roomIds[r]||room.db!==db||room.ownerId!==scope.ownerId||
      room.worldSaveHost!==world||terrainEpochRef!==nineTerrainEpoch(scope,r))return null;
    installed.set(world,h);
  }
  return h;
}
export const createNineNativeHost:NineWorldFactory=(scope,db,raw,_section)=>{
  const h=bindPhysical(scope,db,raw);if(!h)return null;
  const port=h.port,hold=()=>{h.held=true;h.lease=null;port.hold();};
  function cutAll(s:NineTerrainState){
    if(!uniqueRows(h))return null;
    const p:Saved[]=[];
    for(const r of NINE_LOCATIONS){const c=saved(h,r,s);if(!c||c==='empty')return null;p.push(c);}
    return p;
  }
  function pin(at:NineCheckpoint):NineBodyPin|null{
    if(h.held||!h.ready)return null;
    const r=at.region,w=port.rooms[r].world,p=port.pin(at);
    if(!p?.current()||p.bodyRef!==at.bodyRef||p.frame!==w.frame||p.tick!==w.frame||p.terrainEpochRef!==nineTerrainEpoch(scope,r)||
      !sameFoot(p.foot,p.body)||!bodyCurrent(w,r,scope.ownerId,p.body))return null;
    return p;
  }
  function geometry(view:NineRootView,id:NineLegId){
    if(h.held||!h.ready||h.pending||view.db!==db||view.raw!==raw||view.installation!==scope.installation||
      !isCurrentNineRootView(view)||!view.current()||view.ownerId!==scope.ownerId)return null;
    const e=nineLegPads(id);if(!e||e.origin.region!==view.region)return null;
    const p=pin(view);if(!p)return null;
    return {e,p};
  }
  function leg(view:NineRootView,id:NineLegId):NineLeg|null{
    const g=geometry(view,id);if(!g||!landing(h,g.e,scope.ownerId,g.p))return null;
    const from=view.region,to=g.e.destination.region;
    // Physical geography alone never grants chapter work. Landing identity is
    // independent of ordinal; domain lane custody/first-work checks follow.
    return Object.freeze({id,from,to,checkpoint:id});
  }
  return Object.freeze({
    rooms:port.rooms,
    install(at:NineCheckpoint,beforeJoin:()=>boolean){
      if(typeof beforeJoin!=='function'||h.held||h.ready||at.visit!==0||at.region!=='dawn'||!phase(raw,true)||!uniqueRows(h))return false;
      const now=frameNow();
      for(const r of NINE_LOCATIONS)if(!installTerrain(h,r,now)){hold();return false;}
      h.ready=true;
      const entry=nineFoot(NINE_REGION_SITES.dawn.entry);
      if(beforeJoin()!==true||!NINE_LOCATIONS.every(r=>port.rooms[r].world.playerCount===0&&port.rooms[r].room.members.size===0&&
        !port.rooms[r].world.physics.bodies.has(scope.ownerId))||!free(port.rooms.dawn.world,'dawn',entry,null)||
        !port.install(at,entry)||!pin(at)){hold();return false;}
      return true;
    },
    resume(at:NineCheckpoint,cut:string,beforeJoin:()=>boolean){
      if(typeof beforeJoin!=='function'||h.held||h.ready||!phase(raw,true))return false;
      const parsed=decodeCut(h,at,cut),p=parsed&&cutAll(parsed.state);
      if(!parsed||!p||!p.every((c,i)=>c.check===parsed.cuts[i]))return false;
      h.state=parsed.state;
      for(const c of p)if(!restoreTerrain(h,c.region,c,parsed.state)){hold();return false;}
      h.ready=true;
      let callbacks=0;
      const boot=()=>++callbacks===1&&beforeJoin()===true&&NINE_LOCATIONS.every(r=>
        port.rooms[r].world.playerCount===0&&port.rooms[r].room.members.size===0&&!port.rooms[r].world.physics.bodies.has(scope.ownerId));
      if(!port.resume(at,boot)||callbacks!==1||!pin(at)){hold();return false;}
      return true;
    },
    capture(at:NineCheckpoint){
      if(h.held||!h.ready||!phase(raw,true)||!pin(at)||!port.capture(at))return null;
      const s=h.pending?.next??h.state,r=at.region,w=port.rooms[r].world,c=saved(h,r,s);
      if(!c||c==='empty'||w.frame<c.frame)return null;
      const pending=h.pending;
      if(pending){
        if(pending.region!==r||pending.updated.check!==c.check||w.frame!==c.frame||!agrees(h,r,pending.old,h.state,false))return null;
      }else{
        if(!agrees(h,r,c,s,false))return null;
        if(w.frame!==c.frame)writeState(h,r,c.fluid,w.frame,Math.max(c.updatedAt,frameNow()));
      }
      const p=cutAll(s);
      return p&&p.every(v=>port.rooms[v.region].world.frame===v.frame)&&pin(at)?
        encodeCut(h,at,p.map(v=>v.check),s):null;
    },
    validateCut(at:NineCheckpoint,cut:string){
      if(h.held||!phase(raw,true)&&!phase(raw,false))return false;
      const d=decodeCut(h,at,cut),p=d&&cutAll(d.state);
      return !!d&&!!p&&p.every((c,i)=>c.check===d.cuts[i]);
    },
    validateHotCut(at:NineCheckpoint,cut:string){
      if(h.held||!h.ready||h.pending||!phase(raw,true)&&!phase(raw,false))return false;
      const d=decodeCut(h,at,cut),p=d&&cutAll(d.state);
      return !!d&&!!p&&sameCount(h.state,d.state)&&!!pin(at)&&port.validateHot(at)&&
        NINE_LOCATIONS.every(r=>r===at.region||port.rooms[r].world.playerCount===0&&
          port.rooms[r].room.members.size===0&&!port.rooms[r].world.physics.bodies.has(scope.ownerId))&&
        p.every((c,i)=>c.check===d.cuts[i]&&agrees(h,c.region,c,d.state,true));
    },
    pin,leg,
    presentGround(view:NineRootView,x:number,y:number):'.'|'X'|'~'|'#'|'?'{
      if(view.raw!==raw||view.db!==db||!isCurrentNineRootView(view)||!view.current()||!pin(view))return '?';
      const t=readNineTerrain(view.world,view.region,x,y);if(!t)return '?';
      if(isNineOriginalCreekBridge(t.word)&&view.region==='creek')return '#';
      if(t.amount>0)return '~';
      if(!canEnter(null,t.tile,0)||view.world.physics.isSolidCell(x,y))return 'X';
      return '.';
    },
    stageMove(view:NineRootView,dx:number,dy:number){
      if(!phase(raw,true)||!isCurrentNineRootView(view)||!view.mutationCurrent()||h.pending||
        ![dx,dy].every(v=>v===-1||v===0||v===1)||Math.abs(dx)+Math.abs(dy)>1||view.raw!==raw)return null;
      const p=pin(view),w=view.world,r=view.region;if(!p)return null;
      const x=p.foot.x+.1*dx,y=p.foot.y+.1*dy,aim=Object.freeze({x,y,z:0 as const});
      if(!footprint(w,r,x,y,false)||!footprint(w,r,(x+p.foot.x)/2,(y+p.foot.y)/2,false))return null;
      const st=port.stageMove(view,aim);if(!st)return null;
      if(!st.moved.current()||!isFrameStep(p,st.moved)||!bodyCurrent(w,r,scope.ownerId,st.moved.body)||
        !sameFoot(st.moved.foot,st.moved.body)){
        // A physical frame is not reversible with a coordinate assignment.
        hold();throw Error('Nine-region native movement cut uncertain');
      }
      return st;
    },
    stageCross(view:NineRootView,value:NineLeg,at:NineCheckpoint){
      if(!phase(raw,true)||!view.mutationCurrent()||at.visit!==view.visit+1||
        at.writerGeneration!==view.writerGeneration+1||at.inboundSeam!==value.id||at.bodyRef===view.bodyRef)return null;
      const g=geometry(view,value.id);
      if(!g||value.from!==view.region||value.to!==g.e.destination.region||at.region!==value.to||
        value.checkpoint!==value.id||at.checkpoint!==value.checkpoint)return null;
      const l=landing(h,g.e,scope.ownerId,g.p);
      if(!l||!l.eligible())return null;
      const st=port.stageTransfer(view,at,l.at);if(!st)return null;
      if(!l.staged(st.landed)||st.landed.bodyRef!==at.bodyRef||st.landed.terrainEpochRef!==nineTerrainEpoch(scope,at.region)){
        hold();throw Error('Nine-region native arrival cut uncertain');
      }
      return st;
    },
    publishBag(view:NineRootView,before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>){
      return !h.held&&(phase(raw,true)?view.mutationCurrent():phase(raw,false))&&view.raw===raw&&
        isCurrentNineRootView(view)&&view.current()&&!!pin(view)&&port.publishBag(view,before,next);
    },
    withChapterTerrainStage<T>(view:NineRootView,work:()=>T):T {
      if(h.held||!h.ready||h.lease||h.pending||view.raw!==raw||!phase(raw,true)||
        !isCurrentNineRootView(view)||!view.mutationCurrent())throw Error('No current nine-region terrain scope');
      h.lease=view;
      try{return work();}finally{h.lease=null;}
    },
    hold,
  });
};

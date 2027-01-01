/** Native physical evidence for the one separately branded five-room File.
 * Exact V5 tile/roof and FLV1 underlay, no ordinary room/portal authority. */
import {createHash} from 'node:crypto';
import {BaseFluid,Elevation,unpackTile,packTile} from '../../../shared/types/tile.ts';
import {BodyState,RADIUS_PLAYER,TICK_HZ,type DynamicBody} from '../../../shared/types/physics.ts';
import {BRIDGE_OBJS,canEnter} from '../../../shared/world/passable.ts';
import {SqliteDb,hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection} from '../db/driver.sqlite.ts';
import {saveChunk,saveChunkBatch,saveWorldState,unpackChunkBlob,loadRoomSystemsState,saveRoomSystemsState,ROOM_SYSTEMS_MAX_KEYS,type WorldStateRecord} from '../db/repo.ts';
import {readDawnCreekOrchardSugarRoot,readDawnCreekOrchardSugarRoomRoot,type DawnCreekOrchardSugarRoot}
  from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import {dawnCreekOrchardSugarRegions,nextDawnCreekOrchardSugarCrossing,dcosVoyageFramesLeft,ORCHARD_SUGAR_FERRY_TICKS,type DawnCreekOrchardSugarRegion as Side,
  type DawnCreekOrchardSugarCrossingActionName as CrossingAction} from '../db/r2_dawn_creek_orchard_sugar_crossing_journal.ts';
import {RoomRuntime} from '../net/room.ts';
import {PhysicsWorld} from '../physics/world.ts';
import type {CreekOrchardChapterState} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {CHUNK_W,Chunk,encodeRoofRle} from '../world/chunk.ts';
import {CAP,FluidField,FluidKind,packFluidAmounts,readFluidAmounts} from '../world/fluid.ts';
import {WorldGrid} from '../world/grid.ts';
import {CREEK_BAY_GRAYBOX,type CreekBayRoute} from '../world/chapters/creek_bay_graybox.ts';
import {createCreekBayRepairHydraulicTrial,createCreekBayCourierHydraulicTrial,createCreekBayEcologyHydraulicTrial,
  creekBayDownstreamInRange,readCreekBayHydraulicGauges} from '../world/chapters/creek_bay_hydraulics.ts';
import {formalPostTrialInput} from '../world/chapters/creek_bay_post_stations.ts';
import {DAWN_TOWN_TWO_WATERLINES} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import {FIRST_WHEAT,ORCHARD_NODES,ORCHARD_PLOTS,ORCHARD_SITES} from '../world/chapters/orchard_valley_scene.ts';
import {DOS_SITES as S,DOS_PADS,DOS_PATHS,DOS_ORIGINAL_SEAMS,DOS_GATES as GATES,DOS_BED as BED,
  dawnCreekOrchardSugarLayout as layout,dosAuthoredCreekAdultRange,dosExpectedWord,dosDryRoad,dosOriginalBridge,
  dosExpectedRoof,dosOriginalAmount} from '../world/r2_dawn_creek_orchard_sugar_layout.ts';
import type {OrchardCropColdCell} from '../net/r2_orchard_private_crop_checkpoint.ts';
import {creekSolverIdentity} from './r2_creek_repair_works.ts';
import {WorldSim,type OriginalOrchardPersonalFullClock} from './world_sim.ts';
export {DAWN_CREEK_ORCHARD_SUGAR_NATIVE_LANDINGS,DOS_SITES as DAWN_CREEK_ORCHARD_SUGAR_NATIVE_SITES}
  from '../world/r2_dawn_creek_orchard_sugar_layout.ts';

type Phase='idle'|'active';
type Cell=readonly[number,number];
type Chapter=Readonly<{route:CreekOrchardChapterState['route'];water:
  Pick<NonNullable<CreekOrchardChapterState['water']>,'terrainRevision'|'fluidDigest'|'split'|'homes'|'nursery'>|null}>;
type ReadRoot=NonNullable<ReturnType<typeof readDawnCreekOrchardSugarRoot>>;
type ReadRoom=NonNullable<ReturnType<typeof readDawnCreekOrchardSugarRoomRoot>>;
const SECTION='dawn-creek-orchard-sugar-native-terrain@1';
const pagesPerSide=(side:Side)=>Math.ceil(S[side].width/16);
const roofBytes=(side:Side,cx:number,cy:number)=>encodeRoofRle(Uint16Array.from({length:256},(_,j)=>dosExpectedRoof(side,cx*16+j%16,cy*16+(j>>4))));
const isWhole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&!Object.is(n,-0);
const isFrame=(n:unknown):n is number=>isWhole(n)&&n<=0xffffffff;
const isHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.exec(v)?.[0]===v;
const isRoute=(v:unknown):v is CreekBayRoute=>v==='repair'||v==='courier'||v==='ecology';
const sha=(a:Uint8Array)=>createHash('sha256').update(a).digest('hex');
function equal(a:ArrayLike<number>,b:ArrayLike<number>){
  if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true;
}
const inSquare=(x:number,y:number,w:number,h:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<w&&y<h;
const slot=(x:number,y:number,w:number)=>y*w+x;
const pageSlot=(x:number,y:number)=>(y%16)*16+x%16;
const creekWidth=S.creek.width;
const idx=([x,y]:Cell)=>slot(x,y,creekWidth);
const at=(p:{x:number;y:number},[x,y]:Cell)=>Math.floor(p.x)===x&&Math.floor(p.y)===y;
const aSource=slot(...DAWN_TOWN_TWO_WATERLINES.A.cell,32),bSource=slot(...DAWN_TOWN_TWO_WATERLINES.B.cell,32);
const orchardBorn=new WeakMap<WorldSim,ReturnType<typeof WorldSim.createDawnCreekOrchardSugarOrchardWorld>>();
let adultRangeProved=false;
const made=new WeakMap<WorldSim,Side>(),touched=new WeakSet<WorldSim>();
const installed=new WeakMap<WorldSim,Readonly<{side:Side;roomId:string;epoch:string}>>();
export function createDawnCreekOrchardSugarWorld(side:Side,roomId:string):WorldSim{
  const prefix='r2:dcos:'+side+':',suffix=typeof roomId==='string'&&roomId.startsWith(prefix)?roomId.slice(prefix.length):'';
  if(!dawnCreekOrchardSugarRegions.includes(side)||/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(suffix)?.[0]!==suffix||
     CHUNK_W!==16||CAP!==1000||TICK_HZ*15!==ORCHARD_SUGAR_FERRY_TICKS||aSource!==327||bSource!==461||
     DAWN_TOWN_TWO_WATERLINES.A.initialWater!==250||DAWN_TOWN_TWO_WATERLINES.B.initialWater!==350)
    throw Error('Missing exact original five-room selection');
  layout();
  if(!adultRangeProved){
    if(!dosAuthoredCreekAdultRange(WorldSim.DESPAWN_DISTANCE))throw Error('Original Creek protected adult native range changed');
    adultRangeProved=true;
  }
  if(side==='orchard'){
    const born=WorldSim.createDawnCreekOrchardSugarOrchardWorld(roomId);
    orchardBorn.set(born.world,born);made.set(born.world,side);return born.world;
  }
  const m=S[side],inside=(x:number,y:number)=>inSquare(x,y,m.width,m.height),
    entry=Object.freeze({x:m.entry[0]+.5,y:m.entry[1]+.5,z:0});
  const w=new WorldSim({roomId,seed:m.seed,sizeCells:m.width,biome:m.biome,collision:true,
    mobs:side==='creek',wiring:false,camps:[],altars:[],archiveSink:null,townCenter:entry,respawnPoint:entry,
    regionAt:(x,y)=>inside(x,y)?m.region:null,biomeAt:(x,y)=>inside(x,y)?m.localBiome:null,allowFluidAdvance:()=>false});
  made.set(w,side);return w;
}
const nativePhase=(raw:SqlConnection,p:Phase)=>hasOriginalNodeSqliteAdapter(raw)&&
  readOriginalNodeSqliteNativeTransactionActive(raw)===(p==='active');
function pair(v:ReadRoot,side:Side,raw:SqlConnection){
  const m=v.rooms[side],r=m?.room,w=m?.world;
  if(!r||!w||Object.getPrototypeOf(r)!==RoomRuntime.prototype||Object.getPrototypeOf(v.db)!==SqliteDb.prototype||
     SqliteDb.prototype.connection.call(v.db)!==raw||r.db!==v.db||r.worldSaveHost!==w||
     r.id!==w.roomId||r.state.roomId!==r.id||r.ownerId!==v.ownerId||!genuineWorld(w,side))return null;
  return m;
}
function genuineWorld(w:WorldSim,side:Side){
  const m=S[side],{grid,physics,fluid}=w,n=m.width*m.width;
  return Object.getPrototypeOf(w)===WorldSim.prototype&&made.get(w)===side&&w.worldSeed===m.seed&&
    w.biomeName===m.biome&&w.sizeCells===m.width&&w.terrainCollision===true&&!w.wiringOn&&isFrame(w.frame)&&
    w.setCell===WorldSim.prototype.setCell&&w.playerPosition===WorldSim.prototype.playerPosition&&
    w.vitalsOf===WorldSim.prototype.vitalsOf&&w.bodyStateOf===WorldSim.prototype.bodyStateOf&&
    w.isPlayerAfk===WorldSim.prototype.isPlayerAfk&&w.restoreWorldFromDb===WorldSim.prototype.restoreWorldFromDb&&
    Object.getPrototypeOf(grid)===WorldGrid.prototype&&grid.cellAt===WorldGrid.prototype.cellAt&&
    grid.getChunk===WorldGrid.prototype.getChunk&&grid.floorIdAt===WorldGrid.prototype.floorIdAt&&grid.isSolidAt===WorldGrid.prototype.isSolidAt&&grid.roofAt===WorldGrid.prototype.roofAt&&
    Object.getPrototypeOf(physics)===PhysicsWorld.prototype&&physics.isBlockedAt===PhysicsWorld.prototype.isBlockedAt&&
    physics.isSolidCell===PhysicsWorld.prototype.isSolidCell&&physics.groundZAt===PhysicsWorld.prototype.groundZAt&&
    Object.getPrototypeOf(fluid)===FluidField.prototype&&fluid.width===m.width&&fluid.height===m.width&&
    fluid.amountAt===FluidField.prototype.amountAt&&fluid.kindAt===FluidField.prototype.kindAt&&
    fluid.setCell===FluidField.prototype.setCell&&fluid.index===FluidField.prototype.index&&
    fluid.amount instanceof Int32Array&&fluid.amount.length===n&&
    [fluid.base,fluid.solid,fluid.elev].every(a=>a instanceof Uint8Array&&a.length===n);
}
function roomView(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,side:Side,
    op:Parameters<typeof readDawnCreekOrchardSugarRoomRoot>[1],phase:Phase):ReadRoom|null{
  if(!nativePhase(raw,phase))return null;
  const v=readDawnCreekOrchardSugarRoot(root,raw,phase);
  if(!v||!v.current())return null;
  const m=pair(v,side,raw);
  return m?readDawnCreekOrchardSugarRoomRoot(root,op,m.room,m.world,raw,phase):null;
}
type Physical=Readonly<{side:Side;world:WorldSim;grid:WorldGrid;physics:PhysicsWorld;fluid:FluidField;
  bodies:PhysicsWorld['bodies'];base:Uint8Array;solid:Uint8Array;elev:Uint8Array;amount:Int32Array}>;
function pinPhysical(world:WorldSim,side:Side):Physical|null{
  const n=pagesPerSide(side);if(!genuineWorld(world,side)||world.grid.chunks.size!==n*n)return null;
  const {grid,physics,fluid}=world;
  return Object.freeze({side,world,grid,physics,fluid,bodies:physics.bodies,base:fluid.base,solid:fluid.solid,elev:fluid.elev,amount:fluid.amount});
}
function held(p:Physical){
  const {world,grid,physics,fluid}=p;
  return genuineWorld(world,p.side)&&world.grid===grid&&world.physics===physics&&world.fluid===fluid&&physics.bodies===p.bodies&&
    fluid.base===p.base&&fluid.solid===p.solid&&fluid.elev===p.elev&&fluid.amount===p.amount&&
    grid.chunks.size===pagesPerSide(p.side)**2;
}
function page(p:Physical,cx:number,cy:number){
  const q=p.grid.getChunk(cx,cy);
  return q&&Object.getPrototypeOf(q)===Chunk.prototype&&q.cx===cx&&q.cy===cy&&q.serialize===Chunk.prototype.serialize&&
    isFrame(q.version)&&q.cells instanceof Uint32Array&&q.cells.length===256&&q.roofs instanceof Uint16Array&&q.roofs.length===256?q:null;
}
function routeOf(c:Chapter|undefined):CreekBayRoute|null|false{
  if(c===undefined||c.water===null)return null;
  return isRoute(c.route)&&c.water.terrainRevision===1&&isHash(c.water.fluidDigest)?c.route:false;
}
function currentPhysical(v:ReadRoot,side:Side,raw:SqlConnection){
  const m=pair(v,side,raw);if(!m)return null;
  const h=installed.get(m.world);
  return h?.side===side&&h.epoch===m.terrainEpochRef&&h.roomId===m.room.id?pinPhysical(m.world,side):null;
}
function expectedBase(side:Side,i:number,base:number){
  return side==='dawn'&&i!==aSource&&i!==bSource?BaseFluid.VOID:base;
}
function tileAt(p:Physical,x:number,y:number,route:CreekBayRoute|null,orchardWheat=true,wholeSquare=false){
  const m=S[p.side],i=slot(x,y,m.width);
  if(!inSquare(x,y,m.width,wholeSquare?m.width:m.height))return null;
  const q=page(p,x>>4,y>>4),j=pageSlot(x,y),word=dosExpectedWord(p.side,x,y,route,orchardWheat);
  if(word===null||!q||q.cells[j]!==word||p.grid.cellAt(x,y)!==word||q.roofs[j]!==dosExpectedRoof(p.side,x,y)||p.grid.roofAt(x,y)!==dosExpectedRoof(p.side,x,y))return null;
  const tile=unpackTile(word);
  if(p.elev[i]!==tile.elev||p.solid[i]!==Number(p.grid.isSolidAt(x,y))||p.fluid.index(x,y)!==i||
     p.base[i]!==expectedBase(p.side,i,tile.base)||p.fluid.amountAt(x,y)!==p.amount[i])return null;
  return {tile,word,amount:p.amount[i]!,kind:p.fluid.kindAt(x,y)};
}
function footprint(p:Physical,x:number,y:number,r:number,route:CreekBayRoute|null,orchardWheat:boolean,
    dry:boolean,roadOnly=false){
  if(!Number.isFinite(x)||!Number.isFinite(y)||r!==RADIUS_PLAYER||p.physics.isBlockedAt(x,y,r))return false;
  // The PhysicsWorld frozen vertical integrator clamps a player's real body z to zero
  // on authored DEEP bridge decks; terrain groundZ=-1 is not a body position.
  const z=p.physics.groundZAt(x,y);
  if((dry&&z!==0)||(!dry&&z!==0&&!(p.side==='creek'&&z===-1)))return false;
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);cy++)for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);cx++){
    const dx=x-Math.max(cx,Math.min(cx+1,x)),dy=y-Math.max(cy,Math.min(cy+1,y));if(dx*dx+dy*dy>=r*r)continue;
    const t=tileAt(p,cx,cy,route,orchardWheat);if(!t||!canEnter(null,t.tile,0)||p.physics.isSolidCell(cx,cy))return false;
    if(t.amount===0&&t.kind===FluidKind.NONE&&dosDryRoad(p.side,t.word))continue;
    if(!roadOnly&&t.tile.elev===Elevation.GROUND&&t.amount===0&&t.kind===FluidKind.NONE&&
       (p.side==='orchard'&&t.tile.base===BaseFluid.GRASS||
        p.side==='sugar'&&t.tile.floor===2&&t.tile.base===BaseFluid.GOLD_SAND||
        (p.side==='dawn'||p.side==='creek')&&t.tile.floor===2&&t.tile.base===BaseFluid.GRASS))continue;
    if(!dry&&p.side==='sugar'&&t.tile.elev===Elevation.GROUND&&t.tile.floor===2&&
       (t.tile.base===BaseFluid.GOLD_SAND||t.tile.base===BaseFluid.SHALLOW_WATER)&&t.amount>=0&&t.amount<=CAP)continue;
    if(!dry&&p.side==='creek'&&BRIDGE_OBJS.has(t.tile.obj)&&dosOriginalBridge(t.word)&&
       t.kind===FluidKind.WATER&&t.amount>=0&&t.amount<=CAP)continue;
    return false;
  }
  return held(p);
}
function exactBody(p:Physical,owner:string,b:DynamicBody,route:CreekBayRoute|null,orchardWheat:boolean,roadOnly=false,dry=true){
  const w=p.world,q=w.playerPosition(owner),live=w.vitalsOf(owner);
  return w.playerCount===1&&p.bodies.get(owner)===b&&b.id===owner&&b.z===0&&b.vz===0&&b.radius===RADIUS_PLAYER&&
    b.state===BodyState.NORMAL&&w.bodyStateOf(owner)===BodyState.NORMAL&&b.carrying===null&&b.carriedBy===null&&
    !w.isPlayerAfk(owner)&&!!q&&q.x===b.x&&q.y===b.y&&q.z===b.z&&!!live&&!live.downed&&
    Number.isFinite(live.hp)&&live.hp>0&&footprint(p,b.x,b.y,b.radius,route,orchardWheat,dry,roadOnly);
}
export function canDawnCreekOrchardSugarMove(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,world:WorldSim,x:number,y:number){
  try{
    const bit=readOriginalNodeSqliteNativeTransactionActive(raw);if(bit!==true&&bit!==false)return false;
    const phase=bit?'active':'idle',v=readDawnCreekOrchardSugarRoot(root,raw,phase);
    if(!v||!v.current()||!nativePhase(raw,phase))return false;
    const side=dawnCreekOrchardSugarRegions.find(k=>v.rooms[k].world===world);if(!side)return false;
    const p=currentPhysical(v,side,raw),route=routeOf(v.chapterImage?.state);
    return !!p&&route!==false&&typeof v.orchardWheat==='boolean'&&footprint(p,x,y,RADIUS_PLAYER,route,v.orchardWheat,false)&&v.current()&&nativePhase(raw,phase);
  }catch{return false;}
}

type PageCut=Readonly<{cx:number;cy:number;version:number;tiles:Uint8Array;roofs:Uint8Array;updatedAt:number}>;
type Cut=Readonly<{side:Side;state:WorldStateRecord&{fluid_blob:Uint8Array};pages:readonly PageCut[];positive:number;
  route:CreekBayRoute|null;orchardWheat:boolean}>;
function pageVersion(side:Side,route:CreekBayRoute|null,orchardWheat:boolean,cx:number,cy:number){
  const on=([x,y]:Cell)=>(x>>4)===cx&&(y>>4)===cy;
  if(side==='creek'&&route&&GATES[route].some(on))return 2;
  if(side==='orchard'&&!orchardWheat&&on(FIRST_WHEAT.soil))return 3;
  return 1;
}
function firstAmount(side:Side,i:number){
  if(side==='dawn')return i===aSource?250:i===bSource?350:0;
  const n=S[side].width;return dosOriginalAmount(side,i%n,Math.floor(i/n));
}
function readCut(raw:SqlConnection,side:Side,id:string,c?:Chapter,orchardWheat=true):Cut|'empty'|null{
  const m=S[side],axis=pagesPerSide(side),max=axis*axis,keep=side==='orchard'?orchardWheat:true;
  const route=side==='creek'?routeOf(c):null;if(route===false||typeof keep!=='boolean')return null;
  const state=raw.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state WHERE room_id=?',[id]);
  const rows=raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT '+String(max+1),[id]);
  const roofs=raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT '+String(max+1),[id]);
  if(!state&&!rows.length&&!roofs.length)return 'empty';
  if(!state||state.room_id!==id||state.seed!==m.seed||state.size_cells!==m.width||state.biome!==m.biome||
     !isFrame(state.frame)||!isWhole(state.updated_at)||rows.length!==max||roofs.length!==max||
     !(state.fluid_blob instanceof Uint8Array)||state.fluid_blob.length!==12+m.width*m.width*4)return null;
  const f=readFluidAmounts(state.fluid_blob);if(!f||f.width!==m.width||f.height!==m.width)return null;
  const gateSet=new Set<number>(route?GATES[route].map(idx):[]);
  if(route){
    const v=c?.water,start=layout().creekAmounts;
    if(!v||!isHash(v.fluidDigest)||sha(state.fluid_blob)!==v.fluidDigest||!creekBayDownstreamInRange(v)||
       v.split!==f.amount[idx([57,40])]||v.homes!==f.amount[idx([48,43])]||v.nursery!==f.amount[idx([61,48])]||
       f.amount[idx([71,56])]!==0||f.amount.reduce((a,b)=>a+b,0)!==117595||
       f.amount.some((n,i)=>!isWhole(n)||n>CAP||(start[i]===0&&!gateSet.has(i)&&n!==0))||
       [...gateSet].some(i=>f.amount[i]!<200))return null;
    for(let y=55;y<=57;y++)for(let x=68;x<=70;x++)if(f.amount[slot(x,y,m.width)]!==start[slot(x,y,m.width)])return null;
  }else if(f.amount.some((n,i)=>n!==firstAmount(side,i)))return null;
  const p:PageCut[]=[],born=roofs[0]?.updated_at;
  if(!isWhole(born)||state.updated_at<born||state.frame===0&&state.updated_at!==born)return null;
  for(let i=0;i<max;i++){
    const cx=i%axis,cy=Math.floor(i/axis),r=rows[i],q=roofs[i],version=pageVersion(side,route,keep,cx,cy);
    if(!r||!q||r.chunk_x!==cx||r.chunk_y!==cy||q.chunk_x!==cx||q.chunk_y!==cy||
       r.version!==version||!isWhole(r.updated_at)||r.updated_at<born||r.updated_at>state.updated_at||
       (version===1&&r.updated_at!==born)||q.updated_at!==born||
       !(r.tiles_blob instanceof Uint8Array)||r.tiles_blob.byteLength!==1024||
       !(q.roofs_blob instanceof Uint8Array)||!equal(q.roofs_blob,roofBytes(side,cx,cy)))return null;
    const cells=unpackChunkBlob(r.tiles_blob);
    for(let j=0;j<256;j++)if(cells[j]!==dosExpectedWord(side,cx*16+j%16,cy*16+Math.floor(j/16),route,keep))return null;
    p.push(Object.freeze({cx,cy,version,tiles:Uint8Array.from(r.tiles_blob),roofs:Uint8Array.from(q.roofs_blob),updatedAt:r.updated_at}));
  }
  return Object.freeze({side,state:Object.freeze({room_id:id,seed:m.seed,size_cells:m.width,biome:m.biome,
    frame:state.frame,updated_at:state.updated_at,fluid_blob:Uint8Array.from(state.fluid_blob)}),pages:Object.freeze(p),
    positive:f.amount.reduce((n,a)=>n+Number(a>0),0),route,orchardWheat:keep});
}
function section(c:Cut,side:Side){
  const h=createHash('sha256');
  for(const p of c.pages){
    h.update(JSON.stringify([p.cx,p.cy,p.version,p.updatedAt]),'utf8');h.update(p.tiles);h.update(p.roofs);
  }
  const q=c.state;
  return JSON.stringify([SECTION,side,S[side].version,q.room_id,q.seed,q.size_cells,q.biome,q.frame,q.updated_at,c.route,
    c.orchardWheat,h.digest('hex'),sha(q.fluid_blob)]);
}
export function inspectDawnCreekOrchardSugarTerrain(raw:SqlConnection,side:Side,roomId:string,frame:number,c?:Chapter,orchardWheat=true){
  try{
    if(!hasOriginalNodeSqliteAdapter(raw)||!dawnCreekOrchardSugarRegions.includes(side)||!isFrame(frame))return null;
    const r=readCut(raw,side,roomId,c,orchardWheat);return r&&r!=='empty'&&r.state.frame===frame?section(r,side):null;
  }catch{return null;}
}
function geometricAgreement(p:Physical,cut:Cut,exactFrame:boolean){
  if(p.side!==cut.side||!held(p)||(exactFrame?cut.state.frame!==p.world.frame:cut.state.frame>p.world.frame)||
     !equal(cut.state.fluid_blob,packFluidAmounts(p.fluid)))return false;
  const n=S[p.side].width;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(!tileAt(p,x,y,cut.route,cut.orchardWheat,true))return false;
  return cut.pages.every(v=>{
    const c=page(p,v.cx,v.cy);return !!c&&equal(c.serialize(),v.tiles)&&equal(encodeRoofRle(c.roofs),v.roofs);
  })&&held(p);
}
function fresh(v:ReadRoom){
  const {room,world:w}=v;
  return w.frame===0&&room.state.meta.tick===0&&w.playerCount===0&&room.members.size===0&&w.physics.bodies.size===0&&
    w.grid.chunks.size===0&&w.fluid.amount.every(n=>n===0)&&w.fluid.elev.every(n=>n===0)&&
    w.fluid.base.every(n=>n===BaseFluid.VOID)&&w.fluid.solid.every(n=>n===0);
}
function saveState(v:ReadRoom,side:Side,frame:number,bytes:Uint8Array){
  const m=S[side];saveWorldState(v.db,{roomId:v.room.id,seed:m.seed,sizeCells:m.width,biome:m.biome,nowMs:v.nowMs,frame,fluid:bytes});
}
function recordInstallation(v:ReadRoom,side:Side){
  installed.set(v.world,Object.freeze({side,epoch:v.terrainEpochRef,roomId:v.room.id}));
}
function packageCurrent(v:ReadRoom,side:Side){
  const h=installed.get(v.world);return !!h&&h.side===side&&h.epoch===v.terrainEpochRef&&h.roomId===v.room.id;
}
function sameFileTerrainRows(v:ReadRoot,raw:SqlConnection){
  const ids=dawnCreekOrchardSugarRegions.map(k=>v.rooms[k].room.id);
  if(new Set(ids).size!==5)return false;
  const filter=ids.map(()=> 'room_id IS NOT ?').join(' AND ');
  return !raw.get('SELECT 1 FROM main.room_chunks WHERE '+filter+' UNION ALL SELECT 1 FROM main.room_chunk_roofs WHERE '+filter+
    ' UNION ALL SELECT 1 FROM main.room_world_state WHERE '+filter+' LIMIT 1',[...ids,...ids,...ids]);
}
export function installDawnCreekOrchardSugarTerrain(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,side:Side){
  const v=roomView(root,raw,side,'install','active');
  if(!v||!v.current()||!isWhole(v.nowMs)||!fresh(v)||touched.has(v.world)||!sameFileTerrainRows(v,raw)||
     readCut(raw,side,v.room.id,undefined,true)!=='empty')return null;
  const w=v.world,n=S[side].width;touched.add(w);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const word=dosExpectedWord(side,x,y);if(word===null)throw Error('Missing authored five-room tile');
    const t=unpackTile(word),i=slot(x,y,n);
    WorldSim.prototype.setCell.call(w,x,y,t);
    const roof=dosExpectedRoof(side,x,y);if(roof)WorldGrid.prototype.setRoof.call(w.grid,x,y,roof);
    FluidField.prototype.setCell.call(w.fluid,x,y,{elev:t.elev,base:expectedBase(side,i,t.base),
      solid:w.grid.isSolidAt(x,y),amount:firstAmount(side,i)});
  }
  const p=pinPhysical(w,side);
  if(!p||!v.current()||!nativePhase(raw,'active'))throw Error('Five-room selected native installation lost current root');
  const pages=[];
  for(let cy=0;cy<pagesPerSide(side);cy++)for(let cx=0;cx<pagesPerSide(side);cx++){
    const q=page(p,cx,cy);if(!q)throw Error('Missing exact native page');
    q.version=1;q.markSaved();
    pages.push({cx,cy,blob:q.serialize(),roofs:encodeRoofRle(q.roofs)});
  }
  if(saveChunkBatch(v.db,v.room.id,pages,v.nowMs)!==pages.length)throw Error('Incomplete original native terrain write');
  saveState(v,side,0,packFluidAmounts(w.fluid));
  const cut=readCut(raw,side,v.room.id,undefined,true);
  if(!cut||cut==='empty'||!geometricAgreement(p,cut,true)||!v.current()||!nativePhase(raw,'active'))
    throw Error('Unconfirmed five-room terrain installation');
  recordInstallation(v,side);return section(cut,side);
}
export function captureDawnCreekOrchardSugarTerrain(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,side:Side){
  const v=roomView(root,raw,side,'capture','active');
  if(!v||!v.current()||!isWhole(v.nowMs)||!packageCurrent(v,side)||!sameFileTerrainRows(v,raw))return null;
  const w=v.world,p=pinPhysical(w,side),before=readCut(raw,side,v.room.id,v.chapterImage?.state,v.orchardWheat);
  if(!p||!before||before==='empty'||v.room.state.meta.tick!==w.frame||v.nowMs<before.state.updated_at||
     !geometricAgreement(p,before,false))return null;
  if(w.frame===before.state.frame)return v.current()?section(before,side):null;
  const m=S[side];
  saveWorldState(v.db,{roomId:v.room.id,seed:m.seed,sizeCells:m.width,biome:m.biome,
    nowMs:v.nowMs,frame:w.frame,preserveFluidFrom:before.state});
  const cut=readCut(raw,side,v.room.id,v.chapterImage?.state,v.orchardWheat);
  if(!cut||cut==='empty'||cut.state.updated_at!==v.nowMs||!geometricAgreement(p,cut,true)||!v.current()||!nativePhase(raw,'active'))
    throw Error('Unconfirmed five-room terminal terrain cut');
  return section(cut,side);
}
export function resumeDawnCreekOrchardSugarTerrain(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,side:Side,sealed:string){
  const v=roomView(root,raw,side,'resume','active');
  if(!v||!v.current()||!fresh(v)||touched.has(v.world)||typeof sealed!=='string'||sealed.length>4096||!sameFileTerrainRows(v,raw))return false;
  const w=v.world,n=S[side].width,cut=readCut(raw,side,v.room.id,v.chapterImage?.state,v.orchardWheat);
  if(!cut||cut==='empty'||section(cut,side)!==sealed||cut.state.frame!==v.frame)return false;
  const meta=()=>[raw.get('SELECT total_changes() AS n',[])?.n,raw.get('PRAGMA main.schema_version',[])?.schema_version,
    raw.get('PRAGMA main.data_version',[])?.data_version];
  const before=meta();if(!before.every(isWhole))return false;
  touched.add(w);
  const r=WorldSim.prototype.restoreWorldFromDb.call(w,v.db,v.room.id),pages=pagesPerSide(side)**2;
  if(!r.applied||r.seedAdopted||r.seed!==S[side].seed||r.storedSeed!==S[side].seed||r.frame!==cut.state.frame||
     r.chunksLoaded!==pages||r.chunksMissing!==0||r.roofsLoaded!==pages||r.roofsMissing!==0||
     r.fluidCells!==cut.positive||r.fluidSkippedSolid!==0||r.fluidUnreadable!==0)
    throw Error('Five-room original V5/FLV1 could not cold restore exactly');
  const p=pinPhysical(w,side);if(!p)throw Error('Five-room native pages missing after cold restore');
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const word=dosExpectedWord(side,x,y,cut.route,cut.orchardWheat);
    if(word===null||p.grid.cellAt(x,y)!==word)throw Error('Five-room cold tile mismatch');
    FluidField.prototype.setCell.call(w.fluid,x,y,{base:expectedBase(side,slot(x,y,n),unpackTile(word).base)});
  }
  const again=readCut(raw,side,v.room.id,v.chapterImage?.state,v.orchardWheat);
  if(!again||again==='empty'||section(again,side)!==sealed||!geometricAgreement(p,again,true)||
     !meta().every((x,i)=>x===before[i])||w.playerCount!==0||w.physics.bodies.size!==0||v.room.members.size!==0||
     !v.current()||!nativePhase(raw,'active'))throw Error('Five-room cold native readback changed');
  recordInstallation(v,side);return true;
}


const ORCHARD_CLOCK='dcos-orchard-native-clock@1';
function clockV4(raw:SqlConnection,id:string){
  const row=raw.get('SELECT room_id,day_index,settled_json,key_count,saved_at FROM main.room_systems_state WHERE room_id=?',[id]);
  if(!row||row.room_id!==id||!isWhole(row.day_index)||!isWhole(row.key_count)||row.key_count>ROOM_SYSTEMS_MAX_KEYS||
     !isWhole(row.saved_at)||typeof row.settled_json!=='string'||
     raw.get('SELECT 1 FROM main.room_systems_state WHERE room_id IS NOT ? LIMIT 1',[id]))return null;
  const v:unknown=JSON.parse(row.settled_json);if(!v||typeof v!=='object'||Array.isArray(v))return null;
  const shape=v as Record<string,unknown>,keys=shape.keys;
  if(shape.$v!==1||!Array.isArray(keys)||keys.length!==row.key_count)return null;
  const seen=new Set<string>(),canonical:{key:string;at:number}[]=[];
  for(const e of keys){
    if(!e||typeof e!=='object'||Array.isArray(e)||typeof e.key!=='string'||e.key.length===0||e.key.trim()!==e.key||
       !isWhole(e.at)||seen.has(e.key))return null;
    seen.add(e.key);canonical.push({key:e.key,at:e.at});
  }
  if(row.settled_json!==JSON.stringify({$v:1,keys:canonical}))return null;
  return Object.freeze({dayIndex:row.day_index,keys:canonical,at:row.saved_at,
    digest:createHash('sha256').update(row.settled_json,'utf8').digest('hex')});
}
function clockSeal(id:string,c:OriginalOrchardPersonalFullClock,r:NonNullable<ReturnType<typeof clockV4>>){
  return JSON.stringify([ORCHARD_CLOCK,id,c.frame,c.hour,c.dayIndex,c.dayFraction,c.weather,r.at,r.keys.length,r.digest]);
}
function readOrchardClock(raw:SqlConnection,id:string,frame:number,saved:string):OriginalOrchardPersonalFullClock|null{
  if(!hasOriginalNodeSqliteAdapter(raw)||!isFrame(frame)||typeof saved!=='string'||saved.length>512)return null;
  const r=clockV4(raw,id),a:unknown=JSON.parse(saved);
  if(!r||!Array.isArray(a)||a.length!==10)return null;
  const [k,room,f,hour,dayIndex,dayFraction,weather,at,count,digest]=a;
  if(k!==ORCHARD_CLOCK||room!==id||f!==frame||!Number.isFinite(hour)||hour<0||hour>=24||
     dayIndex!==r.dayIndex||!Number.isFinite(dayFraction)||dayFraction<0||dayFraction>=1||Object.is(dayFraction,-0)||
     (weather!=='CLEAR'&&weather!=='RAIN'&&weather!=='STORM')||at!==r.at||count!==r.keys.length||digest!==r.digest)return null;
  const c=Object.freeze({frame,hour,dayIndex,dayFraction,weather});
  return saved===clockSeal(id,c,r)?c:null;
}
export function inspectDcosOrchardClock(raw:SqlConnection,orchardRoomId:string,frame:number,saved:string):string|null{
  try{return readOrchardClock(raw,orchardRoomId,frame,saved)?saved:null;}catch{return null;}
}
export function captureDcosOrchardClock(root:DawnCreekOrchardSugarRoot,raw:SqlConnection):string|null{
  const v=roomView(root,raw,'orchard','capture','active');
  if(!v||!v.current()||!packageCurrent(v,'orchard')||!nativePhase(raw,'active')||!isWhole(v.nowMs))return null;
  const actual=orchardBorn.get(v.world),clock=actual?.read(),prior=clockV4(raw,v.room.id);
  if(!clock||clock.frame!==v.world.frame||clock.frame!==v.room.state.meta.tick||
     prior&&(prior.at>v.nowMs||prior.dayIndex>clock.dayIndex)||
     raw.get('SELECT 1 FROM main.room_systems_state WHERE room_id IS NOT ? LIMIT 1',[v.room.id]))return null;
  const snap=WorldSim.prototype.exportRoomSystemsSnapshot.call(v.world),n=raw.get('SELECT total_changes() AS n',[])?.n;
  if(snap.dayIndex!==clock.dayIndex||!isWhole(n))return null;
  const before=raw.get('SELECT 1 FROM main.room_systems_state WHERE room_id=?',[v.room.id]);
  if(before&&!prior)return null;
  const done=saveRoomSystemsState(v.db,v.room.id,snap,v.nowMs,true),read=loadRoomSystemsState(v.db,v.room.id),r=clockV4(raw,v.room.id);
  if(done.row!==1||done.dropped!==0||!r||r.at!==v.nowMs||r.dayIndex!==snap.dayIndex||
     !read.ok||read.dropped!==0||read.state.dayIndex!==r.dayIndex||done.keys!==r.keys.length||
     JSON.stringify(snap.keys)!==JSON.stringify(r.keys)||JSON.stringify(read.state.keys)!==JSON.stringify(r.keys)||
     raw.get('SELECT total_changes() AS n',[])?.n!==n+1||JSON.stringify(actual?.read())!==JSON.stringify(clock)||
     !v.current()||!nativePhase(raw,'active'))throw Error('Orchard terminal native clock/ledger did not read back');
  return clockSeal(v.room.id,clock,r);
}
export function restoreDcosOrchardClock(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,saved:string):boolean{
  const v=roomView(root,raw,'orchard','resume','active');
  if(!v||!v.current()||!packageCurrent(v,'orchard')||v.world.playerCount!==0||v.room.members.size!==0||
     v.world.physics.bodies.size!==0)return false;
  const real=orchardBorn.get(v.world),clock=readOrchardClock(raw,v.room.id,v.world.frame,saved);
  if(!real||!clock||real.restored()||clock.frame!==v.frame)return false;
  const r=WorldSim.prototype.restoreRoomSystemsFromDb.call(v.world,v.db,v.room.id),row=clockV4(raw,v.room.id);
  if(!r.applied||r.reason!=='ok'||r.dropped!==0||r.dayIndex!==clock.dayIndex||!row||r.keys!==row.keys.length||
     r.added!==row.keys.length||!real.restoreSelected(clock)||!v.current()||!nativePhase(raw,'active'))
    throw Error('Orchard cold continuation must restore the original V4 clock without a fake player');
  return true;
}
export function restoreDcosOrchardCrops(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,cells:readonly OrchardCropColdCell[]){
  const v=roomView(root,raw,'orchard','resume','active');
  if(!v||!v.current()||!packageCurrent(v,'orchard')||v.world.playerCount!==0||v.room.members.size!==0||
     v.world.physics.bodies.size!==0||!Array.isArray(cells)||cells.length>5)return null;
  const real=orchardBorn.get(v.world);if(!real?.restored()||real.cropsRestored())return null;
  const plots=new Set<number>(),plants=new Set<number>();
  for(const cell of cells){
    if(!Array.isArray(cell)||cell.length!==3)return null;
    const [plot,plant,growth]=cell;
    if(!isWhole(plot)||plot<1||plot>5||plots.has(plot)||!isWhole(plant)||plant===0||plants.has(plant)||
       (growth!==null&&(!Array.isArray(growth)||growth.length!==2||
         !growth.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1&&!Object.is(n,-0)))))return null;
    plots.add(plot);plants.add(plant);
  }
  const restored=real.restoreCrops(cells);
  return restored&&restored.size===cells.length&&v.current()&&nativePhase(raw,'active')&&v.world.playerCount===0&&
    v.world.physics.bodies.size===0?restored:null;
}

type WaterValues=Readonly<{fluidDigest:string;terrainRevision:1;split:number;homes:number;nursery:number;nestProtected:true}>;
type WaterPlan=Readonly<{values:WaterValues}>;
type WaterPlanData=Readonly<{raw:SqlConnection;world:WorldSim;room:RoomRuntime;ownerId:string;epoch:ReadRoom['terrainEpochRef'];frame:number;
  route:CreekBayRoute;before:Cut;bytes:Uint8Array;amounts:Readonly<Int32Array>;values:WaterValues}>;
const plans=new WeakMap<WaterPlan,WaterPlanData>();
const staged=new WeakSet<WaterPlan>();
const published=new WeakSet<WaterPlan>();
function checkWaterRoom(v:ReadRoom){
  return v.region==='creek'&&v.visit===1&&packageCurrent(v,'creek')&&v.current()&&v.room.state.meta.tick===v.world.frame;
}
export function prepareDawnCreekOrchardSugarWater(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,route:CreekBayRoute):WaterPlan|null{
  try{
    const v=roomView(root,raw,'creek','chapter','active'),s=v?.chapterImage?.state;
    if(!v||!s||!checkWaterRoom(v)||!isRoute(route)||s.route!==route||s.water!==null)return null;
    const w=v.world,p=pinPhysical(w,'creek'),before=readCut(raw,'creek',v.room.id,s);
    if(!p||!before||before==='empty'||!geometricAgreement(p,before,false))return null;
    const source=formalPostTrialInput(w.fluid,true);if(!source)return null;
    const opts={...creekSolverIdentity(v),mode:'in-process-hydraulics',backend:'memory',
      contentKey:CREEK_BAY_GRAYBOX.contentKey,mapVersion:S.creek.version,route} as const;
    const fn=route==='repair'?createCreekBayRepairHydraulicTrial:route==='courier'?createCreekBayCourierHydraulicTrial:
      createCreekBayEcologyHydraulicTrial;
    const trial=fn(opts,source,layout().shop.bench.at);
    if(!trial?.openSource())return null;
    for(let i=0;i<64&&trial.phase()==='source-flow';i++)trial.step();
    if(!trial.openTail())return null;
    for(let i=0;i<448&&trial.phase()==='tail-flow';i++)trial.step();
    const solution=route==='repair'?trial.cloneObservedRepair():route==='courier'?trial.cloneObservedCandidate():trial.cloneObservedEcology();
    if(!solution||!formalPostTrialInput(solution.field,true)||solution.gates.length!==2||
       !solution.gates.every((g,i)=>idx(g.at)===idx(GATES[route][i]!)&&packTile(g.before)===layout().words.creek[idx(g.at)]&&
         packTile(g.after)===BED)||!geometricAgreement(p,before,false)||!v.current())return null;
    const gauges=readCreekBayHydraulicGauges(solution.field),old=readCreekBayHydraulicGauges(w.fluid),bytes=packFluidAmounts(solution.field);
    if(!creekBayDownstreamInRange(gauges)||gauges.homes<=old.homes||gauges.nursery<=old.nursery||
       gauges.nest!==old.nest||solution.field.total()!==w.fluid.total())return null;
    const values=Object.freeze({fluidDigest:sha(bytes),terrainRevision:1 as const,split:gauges.split,homes:gauges.homes,
      nursery:gauges.nursery,nestProtected:true as const});
    const plan=Object.freeze({values});
    plans.set(plan,Object.freeze({raw,world:w,room:v.room,ownerId:v.ownerId,epoch:v.terrainEpochRef,frame:w.frame,
      route,before,bytes,amounts:Int32Array.from(solution.field.amount),values}));
    return plan;
  }catch{return null;}
}
const samePlan=(d:WaterPlanData,v:ReadRoom,raw:SqlConnection)=>d.raw===raw&&d.world===v.world&&
  d.room===v.room&&d.ownerId===v.ownerId&&d.epoch===v.terrainEpochRef&&d.frame===v.world.frame&&checkWaterRoom(v);
function matchesWater(v:ReadRoom,d:WaterPlanData){
  const c=v.chapterImage?.state,w=c?.water;
  return c?.route===d.route&&!!w&&w.terrainRevision===1&&w.fluidDigest===d.values.fluidDigest&&
    w.split===d.values.split&&w.homes===d.values.homes&&w.nursery===d.values.nursery;
}
/** Only the two solved original gates and the complete solver FLV1 are
 * staged. The exact physical preimage stays hot until same-root commit. */
export function stageDawnCreekOrchardSugarWater(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,plan:WaterPlan){
  const d=plans.get(plan),v=roomView(root,raw,'creek','chapter','active'),s=v?.chapterImage?.state;
  if(!d||!v||!s||!samePlan(d,v,raw)||staged.has(plan)||s.water!==null||
     !isWhole(v.nowMs)||v.nowMs<d.before.state.updated_at)return false;
  const p=pinPhysical(v.world,'creek'),before=readCut(raw,'creek',v.room.id,s);
  if(!p||!before||before==='empty'||section(before,'creek')!==section(d.before,'creek')||
     !geometricAgreement(p,before,false))return false;
  const physicalWinner:Chapter={route:d.route,water:d.values};
  return v.withChapterTerrainStage(()=>{
    if(!v.current()||!nativePhase(raw,'active'))throw Error('Native selected first water lost its one writer');
    for(const [x,y] of GATES[d.route]){
      const cx=x>>4,cy=y>>4,q=page(p,cx,cy);
      if(!q)throw Error('Original gate page absent');
      const copy=new Chunk(cx,cy);copy.cells.set(q.cells);copy.cells[pageSlot(x,y)]=BED;
      saveChunk(v.db,v.room.id,cx,cy,copy.serialize(),v.nowMs,2);
    }
    saveState(v,'creek',d.frame,d.bytes);
    const after=readCut(raw,'creek',v.room.id,physicalWinner);
    if(!after||after==='empty'||after.state.frame!==d.frame||after.state.updated_at!==v.nowMs||
       !equal(after.state.fluid_blob,d.bytes)||!v.current()||!nativePhase(raw,'active'))
      throw Error('Original five-room first-water physical output not confirmed inside its writer');
    staged.add(plan);return true;
  })===true;
}
/** Exact native success is required before publishing two tile words and
 * the solved water amounts to this same World. A false result is held. */
export function publishDawnCreekOrchardSugarWater(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,plan:WaterPlan){
  try{
    const d=plans.get(plan),v=roomView(root,raw,'creek','chapter-read','idle');
    if(!d||!v||!samePlan(d,v,raw)||!staged.has(plan)||published.has(plan)||!matchesWater(v,d))return false;
    const w=v.world,p=pinPhysical(w,'creek'),cut=readCut(raw,'creek',v.room.id,v.chapterImage?.state);
    if(!p||!cut||cut==='empty'||cut.state.frame!==d.frame||!equal(cut.state.fluid_blob,d.bytes)||
       !geometricAgreement(p,d.before,false))return false;
    published.add(plan);
    for(const [x,y] of GATES[d.route]){
      const t=unpackTile(BED);WorldSim.prototype.setCell.call(w,x,y,t);
      FluidField.prototype.setCell.call(w.fluid,x,y,{elev:t.elev,base:t.base,solid:false});
    }
    for(let i=0;i<d.amounts.length;i++)if(w.fluid.amount[i]!==d.amounts[i])
      FluidField.prototype.setCell.call(w.fluid,i%creekWidth,Math.floor(i/creekWidth),{amount:d.amounts[i]!});
    return geometricAgreement(p,cut,true)&&v.current()&&nativePhase(raw,'idle');
  }catch{return false;}
}

/** Re-prove the actual committed image against hot native bytes; absence,
 * a DB-only match, or a stale terrain root never confirms a client action. */
export function confirmsDawnCreekOrchardSugarCurrentTerrain(root:DawnCreekOrchardSugarRoot,raw:SqlConnection):boolean {
  try {
    const v=readDawnCreekOrchardSugarRoot(root,raw,'idle');
    if(!v||!nativePhase(raw,'idle')||!v.current()||!v.chapterImage)return false;
    const pairNow=pair(v,'creek',raw),p=currentPhysical(v,'creek',raw);
    if(!pairNow||!p||pairNow.room.state.meta.tick!==p.world.frame)return false;
    const cut=readCut(raw,'creek',pairNow.room.id,v.chapterImage.state);
    return !!cut&&cut!=='empty'&&geometricAgreement(p,cut,false)&&v.current()&&nativePhase(raw,'idle');
  }catch{return false;}
}

/** A marker word or a historical receipt only delimits the operation's
 * original site; the true Room pin and live selected File still own it. */
export function pinDawnCreekOrchardSugarLocalAction(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,side:Side){
  try{
    const v=roomView(root,raw,side,phase==='active'?'chapter':'chapter-read',phase);
    if(!v||v.region!==side||!packageCurrent(v,side)||!nativePhase(raw,phase)||
       v.room.state.meta.tick!==v.world.frame)return null;
    const p=pinPhysical(v.world,side),route=routeOf(v.chapterImage?.state),orchardWheat=v.orchardWheat,
      pin=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(v.room,root,v.world);
    if(!p||route===false||typeof orchardWheat!=='boolean'||!pin||pin.frame!==v.world.frame||!pin.current()||
       !exactBody(p,v.ownerId,pin.body,route,orchardWheat,false,side!=='sugar'))return null;
    const {x,y,z}=pin.body,f=pin.frame;
    const current=()=>v.current()&&nativePhase(raw,phase)&&held(p)&&pin.current()&&
      pin.body.x===x&&pin.body.y===y&&pin.body.z===z&&exactBody(p,v.ownerId,pin.body,route,orchardWheat,false,side!=='sugar')&&
      v.world.frame===f&&v.room.state.meta.tick===f;
    return current()?Object.freeze({view:v,body:pin.body,bodyRef:pin.bodyRef,x,y,z,frame:f,afk:pin.afk,current,
      dry:(x1:number,y1:number,r=RADIUS_PLAYER)=>footprint(p,x1,y1,r,route,orchardWheat,true),
      exactTile:(x1:number,y1:number)=>tileAt(p,x1,y1,route,orchardWheat)}):null;
  }catch{return null;}
}
export function pinDawnCreekOrchardSugarCreekAction(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase){
  const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'creek');
  return p?.view.visit===1?p:null;
}


const ownOrchardStations=Object.freeze({
  G:{foot:ORCHARD_NODES.gate,markers:[]},H:{foot:ORCHARD_NODES.drying,markers:[ORCHARD_SITES.drySign]},
  F:{foot:ORCHARD_NODES.floodedEdge,markers:[ORCHARD_SITES.wetSign]},
  J:{foot:ORCHARD_NODES.farm,markers:[ORCHARD_SITES.farmLedger]},
  M:{foot:ORCHARD_NODES.west,markers:[ORCHARD_SITES.westMill,ORCHARD_SITES.westScale]},
  N:{foot:ORCHARD_NODES.east,markers:[ORCHARD_SITES.eastMill,ORCHARD_SITES.eastScale]},
  K:{foot:ORCHARD_NODES.ferry,markers:[ORCHARD_SITES.ferryLedger]},
});
/** The exact Orchard landmarks of this independently selected room only.
 * Using the old `r2:orchard:` branded authority would reject genuine rooms here. */
export function pinDcosOrchardStation(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,
    station:keyof typeof ownOrchardStations){
  const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'orchard');
  if(!p||p.afk||!Object.hasOwn(ownOrchardStations,station))return null;
  const s=ownOrchardStations[station],w=p.view.world;
  const current=()=>p.current()&&at(p,s.foot)&&p.dry(p.x,p.y)&&w.biomeOfCell(...s.foot)==='VALLEY'&&
    w.grid.floorIdAt(...s.foot)===302&&!!p.exactTile(...s.foot)&&s.markers.every(m=>{
      const t=p.exactTile(...m.at);return !!t&&t.tile.obj===m.obj&&t.amount===0&&w.biomeOfCell(...m.at)==='VALLEY';
    });
  return current()?Object.freeze({...p,actor:p.view.ownerId,station,foot:s.foot,current}):null;
}
const ownPlotRoad=Object.freeze([...Array.from({length:15},(_,i)=>[4+i,16] as const),
  ...Array.from({length:6},(_,i)=>[18,15-i] as const)]);
export function pinDcosOrchardPlot(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,plot:number){
  const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'orchard'),s=isWhole(plot)?ORCHARD_PLOTS[plot-1]:undefined;
  if(!p||p.afk||!s)return null;
  const w=p.view.world;
  const current=()=>p.current()&&p.view.visit===2&&at(p,s.foot)&&p.dry(p.x,p.y)&&w.biomeOfCell(...s.foot)==='VALLEY'&&
    w.biomeOfCell(...s.soil)==='VALLEY'&&w.grid.floorIdAt(...s.foot)===302&&w.grid.floorIdAt(...s.soil)===301&&
    !!p.exactTile(...s.foot)&&p.exactTile(...s.soil)?.amount===0&&
    ownPlotRoad.every(([x,y])=>{const t=p.exactTile(x,y);return !!t&&t.amount===0&&dosDryRoad('orchard',t.word);});
  return current()?Object.freeze({...p,actor:p.view.ownerId,number:plot,foot:s.foot,soil:s.soil,current}):null;
}

const pendingWheat=new WeakMap<WorldSim,object>();
/** The only dynamic Orchard word is the original first standing wheat.
 * The old world and its special author gate are not mutated by this view. */
export function stageDawnCreekOrchardSugarFirstWheat(root:DawnCreekOrchardSugarRoot,raw:SqlConnection){
  const pin=pinDawnCreekOrchardSugarLocalAction(root,raw,'active','orchard'),v=pin?.view;
  if(!pin||!v||pin.afk||v.visit!==2||!v.orchardWheat||!isWhole(v.nowMs)||pendingWheat.has(v.world)||
     !at(pin,FIRST_WHEAT.foot)||!pin.dry(pin.x,pin.y)||!pin.current())return null;
  const [x,y]=FIRST_WHEAT.soil,cx=x>>4,cy=y>>4,p=pinPhysical(v.world,'orchard');
  if(!p||pin.exactTile(x,y)?.tile.obj!==123)return null;
  const before=readCut(raw,'orchard',v.room.id,undefined,true),q=page(p,cx,cy),
    word=dosExpectedWord('orchard',x,y,null,false);
  if(!before||before==='empty'||!q||word===null||unpackTile(word).obj!==0||v.nowMs<before.state.updated_at||
     !geometricAgreement(p,before,false))return null;
  const trial=new Chunk(cx,cy);trial.cells.set(q.cells);trial.cells[pageSlot(x,y)]=word;
  const bytes=trial.serialize(),life=Object.freeze({}),writtenCut:{value:Cut|null}={value:null};
  const ok=v.withChapterTerrainStage(()=>{
    const changes=raw.get('SELECT total_changes() AS n',[])?.n;
    if(!isWhole(changes)||!pin.current()||!nativePhase(raw,'active'))throw Error('Original Orchard first-wheat writer lost scope');
    saveChunk(v.db,v.room.id,cx,cy,bytes,v.nowMs,pageVersion('orchard',null,false,cx,cy));
    saveState(v,'orchard',pin.frame,before.state.fluid_blob);
    const cut=readCut(raw,'orchard',v.room.id,undefined,false);
    if(!cut||cut==='empty'||cut.state.frame!==pin.frame||cut.state.updated_at!==v.nowMs||
       !equal(cut.state.fluid_blob,before.state.fluid_blob)||raw.get('SELECT total_changes() AS n',[])?.n!==changes+2||
       cut.pages.some((b,i)=>{
         const a=before.pages[i]!;
         return b.cx!==a.cx||b.cy!==a.cy||!equal(b.roofs,a.roofs)||
           (b.cx===cx&&b.cy===cy? !equal(b.tiles,bytes) :
             b.version!==a.version||b.updatedAt!==a.updatedAt||!equal(b.tiles,a.tiles));
       })||!pin.current()||!nativePhase(raw,'active'))throw Error('First-wheat physical page did not read back');
    writtenCut.value=cut;return true;
  });
  if(ok!==true||!writtenCut.value)return null;
  const committedSection=section(writtenCut.value,'orchard'),beforeSection=section(before,'orchard');
  pendingWheat.set(v.world,life);
  const inspect=(idleRoot:DawnCreekOrchardSugarRoot,expected:boolean)=>{
    if(pendingWheat.get(v.world)!==life)return null;
    const read=roomView(idleRoot,raw,'orchard','chapter-read','idle');
    if(!read||!read.current()||read.world!==v.world||read.room!==v.room||read.db!==v.db||read.ownerId!==v.ownerId||
       read.terrainEpochRef!==v.terrainEpochRef||read.frame!==pin.frame||read.visit!==2||read.orchardWheat!==expected)return null;
    const b=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(read.room,idleRoot,read.world);
    if(!b?.current()||b.body!==pin.body||b.bodyRef!==pin.bodyRef||b.body.x!==pin.x||b.body.y!==pin.y||b.body.z!==pin.z||
       !geometricAgreement(p,before,false))return null;
    const cut=readCut(raw,'orchard',read.room.id,undefined,expected);
    return cut&&cut!=='empty'&&read.current()&&b.current()?{read,b,cut}:null;
  };
  return Object.freeze({
    publish(idleRoot:DawnCreekOrchardSugarRoot){
      try{
        const now=inspect(idleRoot,false);
        if(!now||section(now.cut,'orchard')!==committedSection)return false;
        WorldSim.prototype.setCell.call(v.world,x,y,unpackTile(word));
        if(!now.b.current()||!now.read.current()||!nativePhase(raw,'idle')||!geometricAgreement(p,now.cut,true))return false;
        pendingWheat.delete(v.world);return true;
      }catch{return false;}
    },
    rollback(idleRoot:DawnCreekOrchardSugarRoot){
      try{
        const now=inspect(idleRoot,true);
        if(!now||section(now.cut,'orchard')!==beforeSection)return false;
        pendingWheat.delete(v.world);return now.read.current()&&now.b.current()&&nativePhase(raw,'idle');
      }catch{return false;}
    },
  });
}

function freeLanding(p:Physical,q:{x:number;y:number;z:number},route:CreekBayRoute|null,orchardWheat:boolean,except:DynamicBody|null){
  if(!footprint(p,q.x,q.y,RADIUS_PLAYER,route,orchardWheat,true,true))return false;
  for(const b of p.bodies.values()){
    if(b===except)continue;
    if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
       (Math.floor(b.x)===Math.floor(q.x)&&Math.floor(b.y)===Math.floor(q.y))||
       (Math.abs(b.z-q.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-q.x,b.y-q.y)<RADIUS_PLAYER+b.radius))return false;
  }
  return true;
}
function seam(p:Physical,id:keyof typeof DOS_ORIGINAL_SEAMS,route:CreekBayRoute|null,orchardWheat:boolean){
  const s=DOS_ORIGINAL_SEAMS[id];
  if(s.side!==p.side||!s.path.every(([x,y])=>{
    const t=tileAt(p,x,y,route,orchardWheat);
    return !!t&&dosDryRoad(p.side,t.word)&&footprint(p,x+.5,y+.5,RADIUS_PLAYER,route,orchardWheat,true,true);
  }))return false;
  if('marker' in s){
    const t=tileAt(p,s.marker[0][0],s.marker[0][1],route,orchardWheat);if(!t||t.tile.obj!==s.marker[1]||t.amount!==0)return false;
  }
  return true;
}
function originalSeam(action:CrossingAction,p:Physical,q:Physical,route:CreekBayRoute|null,orchardWheat:boolean){
  const either=(id:keyof typeof DOS_ORIGINAL_SEAMS)=>{
    const which=DOS_ORIGINAL_SEAMS[id].side;
    return seam(p.side===which?p:q,id,route,orchardWheat);
  };
  if(action==='depart-north'||action==='return-north')return either('creekNorth')&&either('orchardG');
  if(action==='board-k'||action==='land-k')return either('orchardK')&&either('ferry');
  if(action==='land-north'||action==='board-north')return either('ferry')&&either('sugarNorth');
  return true;
}

/** Exact original K board or true northern berth, not the old route cards. */
export function pinDawnCreekOrchardSugarSupplySite(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,
    action:'load'|'cancel-load'|'return-note'|'unload'){
  try{
    if(action!=='load'&&action!=='cancel-load'&&action!=='return-note'&&action!=='unload')return null;
    const side:Side=action==='unload'?'sugar':'orchard',pin=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,side);
    if(!pin||pin.afk||!pin.dry(pin.x,pin.y))return null;
    const v=pin.view,p=pinPhysical(v.world,side),ref=action==='unload'?'sugarNorth':'orchardK';
    if(!p||v.visit!==(action==='unload'?4:action==='return-note'?6:2)||
       v.freight.phase!==(action==='unload'?'north-landing':action==='return-note'?'received':action==='load'?'at-k':'loaded')||
       !at(pin,action==='unload'?DOS_PADS.sugarNorth:DOS_PADS.orchardK)||
       !seam(p,ref,null,v.orchardWheat)||!pin.current())return null;
    return pin;
  }catch{return null;}
}

/** Positive preflight and staged target reflect two physical rooms, but
 * never choose transaction outcome. The File reads back and settles. */
export function pinDawnCreekOrchardSugarNativeCrossing(root:DawnCreekOrchardSugarRoot,raw:SqlConnection,phase:Phase,action:CrossingAction){
  try{
    if(!Object.hasOwn(DOS_PATHS,action)||!nativePhase(raw,phase))return null;
    const v=readDawnCreekOrchardSugarRoot(root,raw,phase),s=DOS_PATHS[action],{from,to}=s;
    if(!v||!v.current()||v.region!==from||v.prior===null||!sameFileTerrainRows(v,raw)||
       action==='depart-west'&&(!v.business.bookmark.bookmark||v.world.frame<=v.business.bookmark.bookmark.frame)||
       !nextDawnCreekOrchardSugarCrossing(v.journal,action)||
       action==='depart-north'&&!v.chapter||action==='board-k'&&v.freight.phase!=='loaded'||
       action==='land-north'&&v.freight.phase!=='outbound'||
       action==='board-north'&&(!v.freight.events.some(e=>e.action==='unload')||v.business.sugar.held==='carrier')||
       (action==='land-north'||action==='land-k')&&dcosVoyageFramesLeft(v.journal,v.world.frame)!==0||
       action==='return-north'&&v.freight.phase==='loaded')return null;
    const a=pair(v,from,raw),b=pair(v,to,raw),p=currentPhysical(v,from,raw),q=currentPhysical(v,to,raw),
      route=routeOf(v.chapterImage?.state),orchardWheat=v.orchardWheat;
    if(!a||!b||a.room===b.room||a.room.id===b.room.id||a.world===b.world||!p||!q||route===false||typeof orchardWheat!=='boolean'||
       p.grid===q.grid||p.fluid===q.fluid||p.physics===q.physics||p.bodies===q.bodies||
       pendingWheat.has(v.rooms.orchard.world)||!originalSeam(action,p,q,route,orchardWheat))return null;
    const on=a.room,off=b.room,one=a.world,two=b.world,f=one.frame,g=two.frame,
      pin=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(on,root,one);
    if(!pin?.current()||pin.afk||pin.frame!==f||!isHash(pin.bodyRef)||!at(pin.body,s.foot))return null;
    const {body,bodyRef}=pin,{x,y,z}=body,landing=s.landing;
    const origin=readCut(raw,from,on.id,v.chapterImage?.state,v.orchardWheat),
      destination=readCut(raw,to,off.id,v.chapterImage?.state,v.orchardWheat);
    if(!origin||origin==='empty'||!destination||destination==='empty'||!geometricAgreement(p,origin,false)||
       !geometricAgreement(q,destination,false))return null;
    const fixed=()=>v.current()&&nativePhase(raw,phase)&&on.state.meta.tick===f&&off.state.meta.tick===g&&
      one.frame===f&&two.frame===g&&on.members.size===1&&on.members.has(v.ownerId)&&held(p)&&held(q)&&
      pin.current()&&body.x===x&&body.y===y&&body.z===z&&at(body,s.foot)&&exactBody(p,v.ownerId,body,route,orchardWheat,true);
    const current=()=>fixed()&&RoomRuntime.prototype.confirmsDawnCreekOrchardSugarRoomAbsent.call(off,root,two)&&
      !q.bodies.has(v.ownerId)&&freeLanding(q,landing,route,orchardWheat,null)&&fixed();
    const staged=(target:DynamicBody,targetRef:string,targetRoot:DawnCreekOrchardSugarRoot=root)=>{
      try{
        if(!fixed()||!isHash(targetRef)||target===body||targetRef===bodyRef||off.members.size!==1||!off.members.has(v.ownerId))return false;
        const got=RoomRuntime.prototype.pinDawnCreekOrchardSugarActor.call(off,targetRoot,two);
        return !!got&&got.current()&&got.frame===g&&got.body===target&&got.bodyRef===targetRef&&
          target.x===landing.x&&target.y===landing.y&&target.z===landing.z&&exactBody(q,v.ownerId,target,route,orchardWheat,true)&&
          freeLanding(q,landing,route,orchardWheat,target)&&got.current()&&fixed();
      }catch{return false;}
    };
    return current()?Object.freeze({from,to,source:Object.freeze({roomId:on.id,frame:f,bodyRef,body}),
      target:Object.freeze({roomId:off.id,frame:g,...landing}),current,staged}):null;
  }catch{return null;}
}

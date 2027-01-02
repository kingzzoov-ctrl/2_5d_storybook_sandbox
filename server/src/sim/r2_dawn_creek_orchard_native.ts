/** @5 selected native terrain. World, Room and v5 FLV1 rows are checked
 * together on the true selected file's root; a cut or a dry coordinate is
 * evidence, not an admission. @1–4 and original standalone rooms are unchanged. */
import {createHash} from 'node:crypto';
import {BaseFluid,Elevation,packTile,unpackTile} from '../../../shared/types/tile.ts';
import {BodyState,RADIUS_PLAYER,type DynamicBody} from '../../../shared/types/physics.ts';
import {BRIDGE_OBJS,canEnter} from '../../../shared/world/passable.ts';
import {DAWN_CREEK_THRESHOLDS} from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import {SqliteDb,hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection} from '../db/driver.sqlite.ts';
import {saveChunk,saveChunkBatch,saveWorldState,unpackChunkBlob,type WorldStateRecord} from '../db/repo.ts';
import {readDawnCreekOrchardRoot,readDawnCreekOrchardRoomRoot,type DawnCreekOrchardRoot} from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import type {DawnCreekOrchardCrossingActionName,DawnCreekOrchardRegion} from '../db/r2_dawn_creek_orchard_crossing_journal.ts';
import {RoomRuntime} from '../net/room.ts';
import {PhysicsWorld} from '../physics/world.ts';
import type {CreekOrchardChapterState} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {CHUNK_W,Chunk,encodeRoofRle} from '../world/chunk.ts';
import {CAP,FluidField,FluidKind,packFluidAmounts,readFluidAmounts} from '../world/fluid.ts';
import {WorldGrid} from '../world/grid.ts';
import {CREEK_BAY_GRAYBOX,type CreekBayRoute} from '../world/chapters/creek_bay_graybox.ts';
import {buildCreekBayHydraulicTerrain,CREEK_BAY_HYDRAULIC_MAP_VERSION,createCreekBayRepairHydraulicTrial,
  createCreekBayCourierHydraulicTrial,createCreekBayEcologyHydraulicTrial,creekBayDownstreamInRange,
  readCreekBayHydraulicGauges} from '../world/chapters/creek_bay_hydraulics.ts';
import {formalPostTrialInput,planFormalCreekPostStations} from '../world/chapters/creek_bay_post_stations.ts';
import {planCreekSupplySites} from '../world/chapters/creek_bay_supply_sites.ts';
import {CREEK_ORCHARD_PADS} from '../world/chapters/creek_orchard_thresholds.ts';
import {buildDawnTownTwoWaterlinesScene,DAWN_TOWN_TWO_WATERLINES_VERSION} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import {buildOrchardValleyScene,ORCHARD_MAP} from '../world/chapters/orchard_valley_scene.ts';
import {creekSolverIdentity} from './r2_creek_repair_works.ts';
import {WorldSim} from './world_sim.ts';

type Side=DawnCreekOrchardRegion;
type LocalSide=Exclude<Side,'dawn'>;
type Phase='idle'|'active';
type Cell=readonly[number,number];
type Chapter=Readonly<{route:CreekOrchardChapterState['route'];water:
  Pick<NonNullable<CreekOrchardChapterState['water']>,'terrainRevision'|'fluidDigest'|'split'|'homes'|'nursery'>|null}>;
type ReadRoot=NonNullable<ReturnType<typeof readDawnCreekOrchardRoot>>;
type ReadRoom=NonNullable<ReturnType<typeof readDawnCreekOrchardRoomRoot>>;
type Epoch=ReadRoom['terrainEpochRef'];
const center=([x,y]:Cell)=>Object.freeze({x:x+.5,y:y+.5,z:0 as const});
export const DAWN_CREEK_ORCHARD_NATIVE_SITES=Object.freeze({
  dawn:Object.freeze({region:'dawn-town' as const,version:DAWN_TOWN_TWO_WATERLINES_VERSION,
    width:32,height:24,seed:740,biome:'MEADOW' as const,west:DAWN_CREEK_THRESHOLDS.town.crossing}),
  creek:Object.freeze({region:'creek-bay' as const,version:CREEK_BAY_HYDRAULIC_MAP_VERSION,
    width:96,height:72,seed:0x7258,biome:'MEADOW' as const,west:DAWN_CREEK_THRESHOLDS.creek.crossing,north:CREEK_ORCHARD_PADS.creek.crossing}),
  orchard:Object.freeze({region:'orchard-valley' as const,version:ORCHARD_MAP,
    width:48,height:30,seed:743,biome:'VALLEY' as const,north:CREEK_ORCHARD_PADS.orchard.crossing}),
});
const S=DAWN_CREEK_ORCHARD_NATIVE_SITES;
const paths=Object.freeze({
  'depart-west':{from:'dawn',to:'creek',foot:S.dawn.west,landing:center(S.creek.west)},
  'depart-north':{from:'creek',to:'orchard',foot:S.creek.north,landing:center(S.orchard.north)},
  'return-north':{from:'orchard',to:'creek',foot:S.orchard.north,landing:center(S.creek.north)},
  'return-west':{from:'creek',to:'dawn',foot:S.creek.west,landing:center(S.dawn.west)},
} as const);
export const DAWN_CREEK_ORCHARD_NATIVE_LANDINGS=Object.freeze({
  'depart-west':paths['depart-west'].landing,'depart-north':paths['depart-north'].landing,
  'return-north':paths['return-north'].landing,'return-west':paths['return-west'].landing,
});
const GATES=Object.freeze({
  repair:[[51,11],[56,40]],courier:[[54,11],[57,39]],ecology:[[55,8],[58,40]],
} as const satisfies Record<CreekBayRoute,readonly[Cell,Cell]>);
const BED=packTile({elev:Elevation.DEEP,base:BaseFluid.SHALLOW_WATER,obj:0,floor:0,meta:0,wire:0});
/** Exact existing hydraulic bridge words in creek_bay_hydraulics. The bridge
 * object is the actual public elevated passage; underneath, the packed BED
 * remains DEEP/SHALLOW_WATER with floor=0 (not a fictitious dry floor slot). */
const ORIGINAL_CREEK_BRIDGE_WORDS:ReadonlySet<number>=new Set([
  packTile({...unpackTile(BED),obj:381}),
  packTile({...unpackTile(BED),obj:381,meta:1<<2}),
]);
const isOriginalCreekBridge=(word:number)=>ORIGINAL_CREEK_BRIDGE_WORDS.has(word);
const DRY_ROAD=packTile({elev:Elevation.GROUND,base:BaseFluid.GRASS,obj:0,floor:2,meta:0,wire:0});
const ROOFS=encodeRoofRle(new Uint16Array(256));
const SECTION='dawn-creek-orchard-native-terrain@1';
const isWhole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&!Object.is(n,-0);
const isFrame=(n:unknown):n is number=>isWhole(n)&&n<=0xffffffff;
const isHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const sha=(a:Uint8Array)=>createHash('sha256').update(a).digest('hex');
function equal(a:ArrayLike<number>,b:ArrayLike<number>){
  if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true;
}
const inSquare=(x:number,y:number,w:number,h:number)=>
  Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<w&&y<h;
const slot=(x:number,y:number,w:number)=>y*w+x;
const pageSlot=(x:number,y:number)=>(y%CHUNK_W)*CHUNK_W+x%CHUNK_W;
const isRoute=(v:unknown):v is CreekBayRoute=>v==='repair'||v==='courier'||v==='ecology';
const creekWidth=S.creek.width;
const idx=([x,y]:Cell)=>slot(x,y,creekWidth);
const at=(p:{x:number;y:number},[x,y]:Cell)=>Math.floor(p.x)===x&&Math.floor(p.y)===y;
const localSide=(v:unknown):v is LocalSide=>v==='creek'||v==='orchard';

function authored(){
  const d=buildDawnTownTwoWaterlinesScene(),c=buildCreekBayHydraulicTerrain(),o=buildOrchardValleyScene();
  if(CHUNK_W!==16||CAP!==1000||
      d.engineSize!==S.dawn.width||d.width!==S.dawn.width||d.height!==S.dawn.height||d.mapVersion!==S.dawn.version||
      c.engineSize!==S.creek.width||c.width!==S.creek.width||c.height!==S.creek.height||c.mapVersion!==S.creek.version||
      o.engineSize!==S.orchard.width||o.width!==S.orchard.width||o.height!==S.orchard.height||
      o.entry[0]!==S.orchard.north[0]||o.entry[1]!==S.orchard.north[1]||
      c.initialAmounts.length!==c.engineSize*c.engineSize||
      c.initialAmounts.reduce((a,b)=>a+b,0)!==117595||
      !c.initialAmounts.every(n=>isWhole(n)&&n<=CAP))throw Error('Original @5 terrain layout drift');
  const peek=(x:number,y:number)=>inSquare(x,y,c.width,c.height)?c.cells[slot(x,y,c.width)]:undefined;
  const water=(x:number,y:number)=>c.initialAmounts[slot(x,y,c.width)]??-1;
  const shop=planCreekSupplySites(c.mapVersion,peek);
  const post=planFormalCreekPostStations(c.mapVersion,peek,water,false);
  if(!shop||!post)throw Error('Missing original +5 Creek workshop/post placement');
  const creek=c.cells.map(packTile);
  const mount=(p:Cell,obj:number)=>{
    const i=idx(p),w=c.cells[i];
    if(!w||creek[i]!==packTile(w)||w.obj!==0||w.elev!==Elevation.GROUND||w.base!==BaseFluid.GRASS||w.floor!==2||c.initialAmounts[i]!==0)
      throw Error('Original Creek fixture cannot mount on its actual dry apron');
    creek[i]=packTile({...w,obj});
  };
  mount(shop.bench.at,shop.bench.itemId);
  for(const s of Object.values(post))mount(s.marker,s.obj);
  const dawn=d.tiles.map(packTile),orchard=o.tiles.map(packTile);
  const dry=(w:readonly number[],p:Cell,width:number)=>w[slot(...p,width)]===DRY_ROAD;
  if(!dry(dawn,S.dawn.west,S.dawn.width)||!dry(creek,S.creek.west,S.creek.width)||
     !dry(creek,S.creek.north,S.creek.width)||!dry(orchard,S.orchard.north,S.orchard.width)||
     c.initialAmounts[idx(S.creek.west)]!==0||c.initialAmounts[idx(S.creek.north)]!==0)
    throw Error('Original @5 thresholds changed');
  if(Object.values(GATES).flat().some(p=>unpackTile(creek[idx(p)]!).obj!==351||c.initialAmounts[idx(p)]!==0))
    throw Error('Original @5 hydraulic gate drift');
  // The original WorldSim still despawns wildlife >80 cells away. Prove
  // a conservative rectangle-to-rectangle bound for EVERY admitted
  // original player cell and the full adult HOME/TAKE/RETURN bank, even
  // when its body is between the exact positive waypoint captures. This
  // is a map invariant, not a generic no-despawn mutation.
  for(let i=0;i<creek.length;i++){
    const tile=unpackTile(creek[i]!);
    const walk=canEnter(null,tile,0)&&
      ((tile.floor===2&&tile.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS)||
       (BRIDGE_OBJS.has(tile.obj)&&isOriginalCreekBridge(creek[i]!)));
    if(!walk)continue;
    const x=i%c.width,y=Math.floor(i/c.width);
    const dx=Math.max(Math.abs(x-67.59),Math.abs(x+1-65.41)),
      dy=Math.max(Math.abs(y-53.59),Math.abs(y+1-52.41));
    if(Math.hypot(dx,dy)>WorldSim.DESPAWN_DISTANCE)throw Error('Original Creek player room exceeds its native protected adult range');
  }
  const orchardAmounts=o.tiles.map(t=>t.elev===Elevation.DEEP?CAP:0);
  return Object.freeze({words:Object.freeze({dawn:Object.freeze(dawn),creek:Object.freeze(creek),orchard:Object.freeze(orchard)}),
    amounts:Object.freeze({creek:c.initialAmounts,orchard:Object.freeze(orchardAmounts)}),shop,post});
}
let original:ReturnType<typeof authored>|undefined;
const layout=()=>original??=authored();

const made=new WeakMap<WorldSim,LocalSide>();
const installed=new WeakMap<WorldSim,Readonly<{side:LocalSide;rootRef:Epoch;regionId:string}>>();
const touched=new WeakSet<WorldSim>();
export function createDawnCreekOrchardWorld(side:LocalSide,roomId:string):WorldSim{
  if(!localSide(side)||typeof roomId!=='string'||!roomId.length)throw Error('Missing native room identity');
  layout();
  const m=S[side],inside=(x:number,y:number)=>inSquare(x,y,m.width,m.height);
  const w=new WorldSim({roomId,seed:m.seed,sizeCells:m.width,biome:m.biome,collision:true,
    mobs:side==='creek',wiring:false,camps:[],altars:[],archiveSink:null,
    regionAt:(x,y)=>inside(x,y)?m.region:null,biomeAt:(x,y)=>inside(x,y)?m.biome:null,
    // First water is the conserved original two-valve solver image, installed
    // atomically. No unrelated ambient steps may mutate that exact receipt.
    allowFluidAdvance:()=>false});
  made.set(w,side);return w;
}

const nativePhase=(raw:SqlConnection,p:Phase)=>hasOriginalNodeSqliteAdapter(raw)&&
  readOriginalNodeSqliteNativeTransactionActive(raw)===(p==='active');
function pair(v:ReadRoot,side:Side,raw:SqlConnection){
  const m=v.rooms[side],r=m?.room,w=m?.world;
  if(!r||!w||Object.getPrototypeOf(r)!==RoomRuntime.prototype||Object.getPrototypeOf(v.db)!==SqliteDb.prototype||
     SqliteDb.prototype.connection.call(v.db)!==raw||r.db!==v.db||r.worldSaveHost!==w||
     r.id!==w.roomId||r.ownerId!==v.ownerId||!genuineWorld(w,side))return null;
  return m;
}
function genuineWorld(w:WorldSim,side:Side){
  const s=S[side],{grid,physics,fluid}=w,n=s.width*s.width;
  return Object.getPrototypeOf(w)===WorldSim.prototype&&(side==='dawn'||made.get(w)===side)&&
    w.worldSeed===s.seed&&w.sizeCells===s.width&&w.terrainCollision===true&&isFrame(w.frame)&&
    w.setCell===WorldSim.prototype.setCell&&w.playerPosition===WorldSim.prototype.playerPosition&&
    w.vitalsOf===WorldSim.prototype.vitalsOf&&w.bodyStateOf===WorldSim.prototype.bodyStateOf&&
    w.isPlayerAfk===WorldSim.prototype.isPlayerAfk&&w.restoreWorldFromDb===WorldSim.prototype.restoreWorldFromDb&&
    Object.getPrototypeOf(grid)===WorldGrid.prototype&&grid.cellAt===WorldGrid.prototype.cellAt&&
    grid.getChunk===WorldGrid.prototype.getChunk&&grid.isSolidAt===WorldGrid.prototype.isSolidAt&&
    grid.roofAt===WorldGrid.prototype.roofAt&&
    Object.getPrototypeOf(physics)===PhysicsWorld.prototype&&physics.isBlockedAt===PhysicsWorld.prototype.isBlockedAt&&
    physics.isSolidCell===PhysicsWorld.prototype.isSolidCell&&physics.groundZAt===PhysicsWorld.prototype.groundZAt&&
    Object.getPrototypeOf(fluid)===FluidField.prototype&&fluid.width===s.width&&fluid.height===s.width&&
    fluid.amountAt===FluidField.prototype.amountAt&&fluid.kindAt===FluidField.prototype.kindAt&&
    fluid.setCell===FluidField.prototype.setCell&&fluid.index===FluidField.prototype.index&&
    fluid.amount instanceof Int32Array&&fluid.amount.length===n&&
    [fluid.base,fluid.solid,fluid.elev].every(a=>a instanceof Uint8Array&&a.length===n);
}
function roomView(root:DawnCreekOrchardRoot,raw:SqlConnection,side:Side,
    op:Parameters<typeof readDawnCreekOrchardRoomRoot>[1],phase:Phase):ReadRoom|null{
  if(!nativePhase(raw,phase))return null;
  const v=readDawnCreekOrchardRoot(root,raw,phase);
  if(!v||!v.current())return null;
  const m=pair(v,side,raw);
  return m?readDawnCreekOrchardRoomRoot(root,op,m.room,m.world,raw,phase):null;
}
type Physical=Readonly<{side:Side;world:WorldSim;grid:WorldGrid;physics:PhysicsWorld;fluid:FluidField;
  bodies:PhysicsWorld['bodies'];base:Uint8Array;solid:Uint8Array;elev:Uint8Array;amount:Int32Array}>;
function pinPhysical(world:WorldSim,side:Side):Physical|null{
  const size=S[side].width/CHUNK_W;if(!genuineWorld(world,side)||world.grid.chunks.size!==size*size)return null;
  const {grid,physics,fluid}=world;
  return Object.freeze({side,world,grid,physics,fluid,bodies:physics.bodies,base:fluid.base,solid:fluid.solid,elev:fluid.elev,amount:fluid.amount});
}
function held(p:Physical){
  const {world,grid,physics,fluid}=p;
  return genuineWorld(world,p.side)&&world.grid===grid&&world.physics===physics&&world.fluid===fluid&&physics.bodies===p.bodies&&
    fluid.base===p.base&&fluid.solid===p.solid&&fluid.elev===p.elev&&fluid.amount===p.amount&&
    grid.chunks.size===(S[p.side].width/CHUNK_W)**2;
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
function expectedWord(side:Side,i:number,route:CreekBayRoute|null){
  return side==='creek'&&route&&GATES[route].some(g=>idx(g)===i)?BED:layout().words[side][i];
}
function tileAt(p:Physical,x:number,y:number,route:CreekBayRoute|null,wholeSquare=false){
  const s=S[p.side],i=slot(x,y,s.width);
  if(!inSquare(x,y,s.width,wholeSquare?s.width:s.height))return null;
  const q=page(p,x>>4,y>>4),j=pageSlot(x,y),word=expectedWord(p.side,i,route);
  if(word===undefined||!q||q.cells[j]!==word||p.grid.cellAt(x,y)!==word||q.roofs[j]!==0||p.grid.roofAt(x,y)!==0)return null;
  const tile=unpackTile(word);
  if(p.elev[i]!==tile.elev||p.solid[i]!==Number(p.grid.isSolidAt(x,y))||p.fluid.index(x,y)!==i||
     (p.side==='dawn'?p.base[i]!==tile.base&&!(p.base[i]===BaseFluid.VOID&&p.amount[i]===0):p.base[i]!==tile.base))return null;
  return {tile,word,amount:p.amount[i]!,kind:p.fluid.kindAt(x,y)};
}
function footprint(p:Physical,x:number,y:number,r:number,route:CreekBayRoute|null,dry:boolean,roadOnly=false){
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(r)||r<=0||p.physics.isBlockedAt(x,y,r))return false;
  const z=p.physics.groundZAt(x,y);
  if((dry&&z!==0)||(!dry&&z!==0&&!(p.side==='creek'&&z===-1)))return false;
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);cy++)for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);cx++){
    const dx=x-Math.max(cx,Math.min(cx+1,x)),dy=y-Math.max(cy,Math.min(cy+1,y));if(dx*dx+dy*dy>=r*r)continue;
    const t=tileAt(p,cx,cy,route);if(!t||!canEnter(null,t.tile,0)||p.physics.isSolidCell(cx,cy))return false;
    if(t.word===DRY_ROAD&&t.amount===0&&t.kind===FluidKind.NONE)continue;
    if(!roadOnly&&t.tile.elev===Elevation.GROUND&&t.tile.base===BaseFluid.GRASS&&t.tile.floor===2&&
       t.amount===0&&t.kind===FluidKind.NONE)continue;
    if(!dry&&p.side==='creek'&&BRIDGE_OBJS.has(t.tile.obj)&&isOriginalCreekBridge(t.word)&&
       t.kind===FluidKind.WATER&&t.amount>=0&&t.amount<=CAP)continue;
    return false;
  }
  return held(p);
}
function currentPhysical(v:ReadRoot,side:Side,raw:SqlConnection){
  const m=pair(v,side,raw);if(!m)return null;
  const hold=installed.get(m.world);
  if(side!=='dawn'&&(!hold||hold.side!==side||hold.rootRef!==m.terrainEpochRef||hold.regionId!==m.room.id))return null;
  return pinPhysical(m.world,side);
}
function exactBody(p:Physical,owner:string,b:DynamicBody,route:CreekBayRoute|null,roadOnly=false){
  const w=p.world,q=w.playerPosition(owner),live=w.vitalsOf(owner);
  return w.playerCount===1&&p.bodies.get(owner)===b&&b.id===owner&&b.z===0&&b.vz===0&&b.radius===RADIUS_PLAYER&&
    b.state===BodyState.NORMAL&&w.bodyStateOf(owner)===BodyState.NORMAL&&b.carrying===null&&b.carriedBy===null&&
    !w.isPlayerAfk(owner)&&!!q&&q.x===b.x&&q.y===b.y&&q.z===b.z&&!!live&&!live.downed&&
    Number.isFinite(live.hp)&&live.hp>0&&footprint(p,b.x,b.y,b.radius,route,true,roadOnly);
}
export function canDawnCreekOrchardMove(root:DawnCreekOrchardRoot,raw:SqlConnection,world:WorldSim,x:number,y:number){
  try{
    const phaseBit=readOriginalNodeSqliteNativeTransactionActive(raw);
    if(phaseBit!==true&&phaseBit!==false)return false;
    const phase=phaseBit?'active':'idle',v=readDawnCreekOrchardRoot(root,raw,phase);
    if(!v||!nativePhase(raw,phase)||!v.current())return false;
    const side=(['dawn','creek','orchard'] as const).find(k=>v.rooms[k].world===world);
    if(!side)return false;
    const p=currentPhysical(v,side,raw),route=routeOf(v.chapterImage?.state);
    return !!p&&route!==false&&footprint(p,x,y,RADIUS_PLAYER,route,false)&&v.current()&&nativePhase(raw,phase);
  }catch{return false;}
}

/** Initial and solved local file cuts differ by exactly the original route's
 * two gates and the real solver's FLV1 bytes. No DB fallback is accepted. */
type PageCut=Readonly<{cx:number;cy:number;version:number;tiles:Uint8Array;roofs:Uint8Array;updatedAt:number}>;
type Cut=Readonly<{state:WorldStateRecord&{fluid_blob:Uint8Array};pages:readonly PageCut[];positive:number;route:CreekBayRoute|null}>;
function readCut(raw:SqlConnection,side:LocalSide,id:string,c?:Chapter):Cut|'empty'|null{
  const s=S[side],axis=s.width/CHUNK_W,max=axis*axis,start=layout().amounts[side];
  const route=side==='creek'?routeOf(c):null;if(route===false)return null;
  const state=raw.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state WHERE room_id=?',[id]);
  const rows=raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT '+String(max+1),[id]);
  const roofs=raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT '+String(max+1),[id]);
  if(!state&&!rows.length&&!roofs.length)return 'empty';
  if(!state||state.room_id!==id||state.seed!==s.seed||state.size_cells!==s.width||state.biome!==s.biome||
     !isFrame(state.frame)||!isWhole(state.updated_at)||rows.length!==max||roofs.length!==max||
     !(state.fluid_blob instanceof Uint8Array)||state.fluid_blob.byteLength!==12+s.width*s.width*4)return null;
  const f=readFluidAmounts(state.fluid_blob);
  if(!f||f.width!==s.width||f.height!==s.width)return null;
  const gates=route?GATES[route]:[],gateSet=new Set<number>(gates.map(idx));
  if(route){
    const w=c?.water;
    if(!w||!isHash(w.fluidDigest)||sha(state.fluid_blob)!==w.fluidDigest||
       !creekBayDownstreamInRange(w)||w.split!==f.amount[idx([57,40])]||w.homes!==f.amount[idx([48,43])]||
       w.nursery!==f.amount[idx([61,48])]||f.amount[idx([71,56])]!==0||
       f.amount.reduce((a,b)=>a+b,0)!==117595||
       f.amount.some((n,i)=>!isWhole(n)||n>CAP||(start[i]===0&&!gateSet.has(i)&&n!==0))||
       [...gateSet].some(i=>f.amount[i]!<200))return null;
    for(let y=55;y<=57;y++)for(let x=68;x<=70;x++)if(f.amount[slot(x,y,s.width)]!==start[slot(x,y,s.width)])return null;
  }else if(!equal(f.amount,start))return null;
  const chunks=new Set(gates.map(([x,y])=>(y>>4)*axis+(x>>4))),p:PageCut[]=[];
  const born=roofs[0]?.updated_at;if(!isWhole(born)||state.updated_at<born)return null;
  for(let i=0;i<max;i++){
    const cx=i%axis,cy=Math.floor(i/axis),row=rows[i],r=roofs[i],changed=chunks.has(i);
    if(!row||!r||row.chunk_x!==cx||row.chunk_y!==cy||r.chunk_x!==cx||r.chunk_y!==cy||
       !isWhole(row.version)||row.version!==(changed?2:1)||!isWhole(row.updated_at)||row.updated_at<born||row.updated_at>state.updated_at||
       (!changed&&row.updated_at!==born)||r.updated_at!==born||
       !(row.tiles_blob instanceof Uint8Array)||row.tiles_blob.byteLength!==1024||
       !(r.roofs_blob instanceof Uint8Array)||!equal(r.roofs_blob,ROOFS))return null;
    const cells=unpackChunkBlob(row.tiles_blob);
    for(let j=0;j<256;j++){
      const x=cx*16+j%16,y=cy*16+Math.floor(j/16),n=slot(x,y,s.width);
      if(cells[j]!==expectedWord(side,n,route))return null;
    }
    p.push(Object.freeze({cx,cy,version:row.version,tiles:row.tiles_blob,roofs:r.roofs_blob,updatedAt:row.updated_at}));
  }
  return Object.freeze({state:Object.freeze({room_id:id,seed:s.seed,size_cells:s.width,biome:s.biome,
    frame:state.frame,updated_at:state.updated_at,fluid_blob:state.fluid_blob}),pages:Object.freeze(p),
    positive:f.amount.reduce((n,a)=>n+Number(a>0),0),route});
}
function section(c:Cut,side:LocalSide){
  const h=createHash('sha256');
  for(const p of c.pages){h.update(p.tiles);h.update(p.roofs);}
  const q=c.state;
  return JSON.stringify([SECTION,side,S[side].version,q.room_id,q.seed,q.size_cells,q.biome,q.frame,q.updated_at,
    c.route,h.digest('hex'),sha(q.fluid_blob)]);
}
export function inspectDawnCreekOrchardTerrain(raw:SqlConnection,side:LocalSide,roomId:string,frame:number,c?:Chapter){
  try{
    if(!hasOriginalNodeSqliteAdapter(raw)||!localSide(side)||!isFrame(frame))return null;
    const r=readCut(raw,side,roomId,c);return r&&r!=='empty'&&r.state.frame===frame?section(r,side):null;
  }catch{return null;}
}
function geometricAgreement(p:Physical,cut:Cut,side:LocalSide,exactFrame:boolean){
  if(p.side!==side||!held(p)||(exactFrame?cut.state.frame!==p.world.frame:cut.state.frame>p.world.frame)||
     !equal(cut.state.fluid_blob,packFluidAmounts(p.fluid)))return false;
  const w=S[side].width;
  for(let y=0;y<w;y++)for(let x=0;x<w;x++)if(!tileAt(p,x,y,cut.route,true))return false;
  return cut.pages.every(q=>{
    const c=page(p,q.cx,q.cy);
    return !!c&&equal(c.serialize(),q.tiles)&&equal(encodeRoofRle(c.roofs),q.roofs);
  })&&held(p);
}
function fresh(v:ReadRoom){
  const {room,world:w}=v;
  return w.frame===0&&room.state.meta.tick===0&&w.playerCount===0&&room.members.size===0&&
    w.physics.bodies.size===0&&w.grid.chunks.size===0&&w.fluid.amount.every(n=>n===0)&&
    w.fluid.elev.every(n=>n===0)&&w.fluid.base.every(n=>n===BaseFluid.VOID)&&w.fluid.solid.every(n=>n===0);
}
function saveState(v:ReadRoom,side:LocalSide,frame:number,bytes:Uint8Array){
  const s=S[side];saveWorldState(v.db,{roomId:v.room.id,seed:s.seed,sizeCells:s.width,biome:s.biome,nowMs:v.nowMs,frame,fluid:bytes});
}
function recordInstallation(v:ReadRoom,side:LocalSide){
  installed.set(v.world,Object.freeze({side,rootRef:v.terrainEpochRef,regionId:v.room.id}));
}
function packageCurrent(v:ReadRoom,side:LocalSide){
  const x=installed.get(v.world);return !!x&&x.side===side&&x.rootRef===v.terrainEpochRef&&x.regionId===v.room.id;
}
export function installDawnCreekOrchardTerrain(root:DawnCreekOrchardRoot,raw:SqlConnection,side:LocalSide){
  const v=roomView(root,raw,side,'install','active');
  if(!v||!v.current()||!isWhole(v.nowMs)||!fresh(v)||touched.has(v.world)||readCut(raw,side,v.room.id)!=='empty')return null;
  const w=v.world,n=S[side].width,{words,amounts}=layout();touched.add(w);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=slot(x,y,n),t=unpackTile(words[side][i]!);
    WorldSim.prototype.setCell.call(w,x,y,t);
    FluidField.prototype.setCell.call(w.fluid,x,y,{elev:t.elev,base:t.base,solid:w.grid.isSolidAt(x,y),amount:amounts[side][i]!});
  }
  const p=pinPhysical(w,side);
  if(!p||!v.current()||!nativePhase(raw,'active'))throw Error('Unknown selected native terrain installation');
  const pages=[];
  for(let y=0;y<n/16;y++)for(let x=0;x<n/16;x++){
    const q=page(p,x,y);if(!q)throw Error('Missing original native tile page');
    pages.push({cx:x,cy:y,blob:q.serialize(),roofs:encodeRoofRle(q.roofs)});
  }
  if(saveChunkBatch(v.db,v.room.id,pages,v.nowMs)!==pages.length)throw Error('Incomplete native initial tile cut');
  saveState(v,side,0,packFluidAmounts(w.fluid));
  const cut=readCut(raw,side,v.room.id);
  if(!cut||cut==='empty'||!geometricAgreement(p,cut,side,true)||!v.current()||!nativePhase(raw,'active'))
    throw Error('Unconfirmed native initial terrain cut');
  recordInstallation(v,side);return section(cut,side);
}
export function captureDawnCreekOrchardTerrain(root:DawnCreekOrchardRoot,raw:SqlConnection,side:LocalSide){
  const v=roomView(root,raw,side,'capture','active');
  if(!v||!v.current()||!isWhole(v.nowMs)||!packageCurrent(v,side))return null;
  const w=v.world,p=pinPhysical(w,side),before=readCut(raw,side,v.room.id,v.chapterImage?.state);
  if(!p||!before||before==='empty'||v.room.state.meta.tick!==w.frame||v.nowMs<before.state.updated_at||
     !geometricAgreement(p,before,side,false))return null;
  if(w.frame===before.state.frame)return v.current()?section(before,side):null;
  saveWorldState(v.db,{roomId:v.room.id,seed:S[side].seed,sizeCells:S[side].width,biome:S[side].biome,
    nowMs:v.nowMs,frame:w.frame,preserveFluidFrom:before.state});
  const cut=readCut(raw,side,v.room.id,v.chapterImage?.state);
  if(!cut||cut==='empty'||cut.state.updated_at!==v.nowMs||!geometricAgreement(p,cut,side,true)||!v.current()||
     !nativePhase(raw,'active'))throw Error('Unconfirmed native terminal terrain cut');
  return section(cut,side);
}
export function resumeDawnCreekOrchardTerrain(root:DawnCreekOrchardRoot,raw:SqlConnection,side:LocalSide,sealed:string){
  const v=roomView(root,raw,side,'resume','active');
  if(!v||!v.current()||!fresh(v)||touched.has(v.world)||typeof sealed!=='string'||sealed.length>4096)return false;
  const w=v.world,n=S[side].width,cut=readCut(raw,side,v.room.id,v.chapterImage?.state);
  if(!cut||cut==='empty'||section(cut,side)!==sealed)return false;
  const readMeta=()=>[raw.get('SELECT total_changes() AS n',[])?.n,
    raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('PRAGMA main.data_version',[])?.data_version];
  const pre=readMeta();if(!pre.every(isWhole))return false;
  touched.add(w);
  const r=WorldSim.prototype.restoreWorldFromDb.call(w,v.db,v.room.id),pages=(n/16)**2;
  if(!r.applied||r.seedAdopted||r.seed!==S[side].seed||r.storedSeed!==S[side].seed||r.frame!==cut.state.frame||
     r.chunksLoaded!==pages||r.chunksMissing!==0||r.roofsLoaded!==pages||r.roofsMissing!==0||
     r.fluidCells!==cut.positive||r.fluidSkippedSolid!==0||r.fluidUnreadable!==0)
    throw Error('Original @5 v5 pages or FLV1 are incomplete');
  const p=pinPhysical(w,side);
  if(!p)throw Error('Original @5 native pages are not physically installed');
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const word=expectedWord(side,slot(x,y,n),cut.route);
    if(word===undefined||p.grid.cellAt(x,y)!==word)throw Error('Restored @5 packed tile drift');
    FluidField.prototype.setCell.call(w.fluid,x,y,{base:unpackTile(word).base});
  }
  const again=readCut(raw,side,v.room.id,v.chapterImage?.state);
  if(!again||again==='empty'||section(again,side)!==sealed||!geometricAgreement(p,again,side,true)||
     !readMeta().every((x,i)=>x===pre[i])||w.playerCount!==0||w.physics.bodies.size!==0||v.room.members.size!==0||
     !v.current()||!nativePhase(raw,'active'))throw Error('Original @5 cold terrain disagrees');
  recordInstallation(v,side);return true;
}

type WaterValues=Readonly<{fluidDigest:string;terrainRevision:1;split:number;homes:number;nursery:number;nestProtected:true}>;
type WaterPlan=Readonly<{values:WaterValues}>;
type WaterPlanData=Readonly<{raw:SqlConnection;world:WorldSim;room:RoomRuntime;ownerId:string;epoch:Epoch;frame:number;
  route:CreekBayRoute;before:Cut;bytes:Uint8Array;amounts:Readonly<Int32Array>;values:WaterValues}>;
const plans=new WeakMap<WaterPlan,WaterPlanData>();
const staged=new WeakSet<WaterPlan>();
const published=new WeakSet<WaterPlan>();
function checkWaterRoom(v:ReadRoom){
  return v.region==='creek'&&v.visit===1&&packageCurrent(v,'creek')&&v.current()&&v.room.state.meta.tick===v.world.frame;
}
export function prepareDawnCreekOrchardWater(root:DawnCreekOrchardRoot,raw:SqlConnection,route:CreekBayRoute):WaterPlan|null{
  try{
    const v=roomView(root,raw,'creek','chapter','active'),s=v?.chapterImage?.state;
    if(!v||!s||!checkWaterRoom(v)||!isRoute(route)||s.route!==route||s.water!==null)return null;
    const w=v.world,p=pinPhysical(w,'creek'),before=readCut(raw,'creek',v.room.id,s);
    if(!p||!before||before==='empty'||!geometricAgreement(p,before,'creek',false))return null;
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
         packTile(g.after)===BED)||!geometricAgreement(p,before,'creek',false)||!v.current())return null;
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
export function stageDawnCreekOrchardWater(root:DawnCreekOrchardRoot,raw:SqlConnection,plan:WaterPlan){
  const d=plans.get(plan),v=roomView(root,raw,'creek','chapter','active'),s=v?.chapterImage?.state;
  if(!d||!v||!s||!samePlan(d,v,raw)||staged.has(plan)||s.water!==null||
     !isWhole(v.nowMs)||v.nowMs<d.before.state.updated_at)return false;
  const p=pinPhysical(v.world,'creek'),before=readCut(raw,'creek',v.room.id,s);
  if(!p||!before||before==='empty'||section(before,'creek')!==section(d.before,'creek')||
     !geometricAgreement(p,before,'creek',false))return false;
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
      throw Error('Original @5 first-water physical output not confirmed inside its writer');
    staged.add(plan);return true;
  })===true;
}
/** Exact native success is required before publishing two tile words and
 * the solved water amounts to this same World. A false result is held. */
export function publishDawnCreekOrchardWater(root:DawnCreekOrchardRoot,raw:SqlConnection,plan:WaterPlan){
  try{
    const d=plans.get(plan),v=roomView(root,raw,'creek','chapter-read','idle');
    if(!d||!v||!samePlan(d,v,raw)||!staged.has(plan)||published.has(plan)||!matchesWater(v,d))return false;
    const w=v.world,p=pinPhysical(w,'creek'),cut=readCut(raw,'creek',v.room.id,v.chapterImage?.state);
    if(!p||!cut||cut==='empty'||cut.state.frame!==d.frame||!equal(cut.state.fluid_blob,d.bytes)||
       !geometricAgreement(p,d.before,'creek',false))return false;
    published.add(plan);
    for(const [x,y] of GATES[d.route]){
      const t=unpackTile(BED);WorldSim.prototype.setCell.call(w,x,y,t);
      FluidField.prototype.setCell.call(w.fluid,x,y,{elev:t.elev,base:t.base,solid:false});
    }
    for(let i=0;i<d.amounts.length;i++)if(w.fluid.amount[i]!==d.amounts[i])
      FluidField.prototype.setCell.call(w.fluid,i%creekWidth,Math.floor(i/creekWidth),{amount:d.amounts[i]!});
    return geometricAgreement(p,cut,'creek',true)&&v.current()&&nativePhase(raw,'idle');
  }catch{return false;}
}

/** Re-prove the actual committed image against hot native bytes; absence,
 * a DB-only match, or a stale terrain root never confirms a client action. */
export function confirmsDawnCreekOrchardCurrentTerrain(root:DawnCreekOrchardRoot,raw:SqlConnection):boolean {
  try {
    const v=readDawnCreekOrchardRoot(root,raw,'idle');
    if(!v||!nativePhase(raw,'idle')||!v.current()||!v.chapterImage)return false;
    const pairNow=pair(v,'creek',raw),p=currentPhysical(v,'creek',raw);
    if(!pairNow||!p||pairNow.room.state.meta.tick!==p.world.frame)return false;
    const cut=readCut(raw,'creek',pairNow.room.id,v.chapterImage.state);
    return !!cut&&cut!=='empty'&&geometricAgreement(p,cut,'creek',false)&&v.current()&&nativePhase(raw,'idle');
  }catch{return false;}
}
export function pinDawnCreekOrchardCreekAction(root:DawnCreekOrchardRoot,raw:SqlConnection,phase:Phase){
  try{
    const v=roomView(root,raw,'creek',phase==='active'?'chapter':'chapter-read',phase);
    if(!v||!checkWaterRoom(v)||!nativePhase(raw,phase))return null;
    const p=pinPhysical(v.world,'creek'),route=routeOf(v.chapterImage?.state);
    const body=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(v.room,root,v.world);
    if(!p||route===false||!body||body.frame!==v.world.frame||!body.current()||!exactBody(p,v.ownerId,body.body,route))return null;
    const {x,y,z}=body.body;
    const current=()=>v.current()&&nativePhase(raw,phase)&&held(p)&&body.current()&&body.body.x===x&&body.body.y===y&&
      body.body.z===z&&exactBody(p,v.ownerId,body.body,route);
    return current()?Object.freeze({view:v,body:body.body,x,y,z,frame:body.frame,current,
      dry:(x1:number,y1:number,radius:number)=>footprint(p,x1,y1,radius,route,true),
      exactTile:(x1:number,y1:number)=>tileAt(p,x1,y1,route)}):null;
  }catch{return null;}
}
function freeLanding(p:Physical,q:{x:number;y:number;z:number},route:CreekBayRoute|null,except:DynamicBody|null){
  if(!footprint(p,q.x,q.y,RADIUS_PLAYER,route,true,true))return false;
  for(const b of p.bodies.values()){
    if(b===except)continue;
    if(![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0||
       (Math.floor(b.x)===Math.floor(q.x)&&Math.floor(b.y)===Math.floor(q.y))||
       (Math.abs(b.z-q.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-q.x,b.y-q.y)<RADIUS_PLAYER+b.radius))return false;
  }
  return true;
}
/** Entry pads remain original cells; neither display nor raw coordinates
 * can stand in for original body, empty side, writer, route or actual CAS. */
export function pinDawnCreekOrchardNativeCrossing(root:DawnCreekOrchardRoot,raw:SqlConnection,phase:Phase,
    action:DawnCreekOrchardCrossingActionName){
  try{
    if(!Object.hasOwn(paths,action)||!nativePhase(raw,phase))return null;
    const v=readDawnCreekOrchardRoot(root,raw,phase),s=paths[action],from=s.from,to=s.to;
    if(!v||!v.current()||v.region!==from)return null;
    const a=pair(v,from,raw),b=pair(v,to,raw),p=currentPhysical(v,from,raw),q=currentPhysical(v,to,raw),route=routeOf(v.chapterImage?.state);
    if(!a||!b||a.room===b.room||a.room.id===b.room.id||a.world===b.world||!p||!q||route===false)return null;
    const on=a.room,off=b.room,one=a.world,two=b.world,f=one.frame,g=two.frame,
      pin=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(on,root,one);
    if(!pin?.current()||pin.frame!==f||!isHash(pin.bodyRef)||!at(pin.body,s.foot))return null;
    const {body,bodyRef}=pin,{x,y,z}=body,landing=s.landing;
    const fixed=()=>v.current()&&nativePhase(raw,phase)&&on.state.meta.tick===f&&off.state.meta.tick===g&&
      one.frame===f&&two.frame===g&&on.members.size===1&&on.members.has(v.ownerId)&&held(p)&&held(q)&&
      pin.current()&&body.x===x&&body.y===y&&body.z===z&&at(body,s.foot)&&exactBody(p,v.ownerId,body,route,true);
    const current=()=>fixed()&&RoomRuntime.prototype.confirmsDawnCreekOrchardRoomAbsent.call(off,root,two)&&
      !q.bodies.has(v.ownerId)&&freeLanding(q,landing,route,null)&&fixed();
    const staged=(target:DynamicBody,targetRef:string)=>{
      try{
        if(!fixed()||!isHash(targetRef)||target===body||targetRef===bodyRef||off.members.size!==1||!off.members.has(v.ownerId))
          return false;
        const got=RoomRuntime.prototype.pinDawnCreekOrchardActor.call(off,root,two);
        return !!got&&got.current()&&got.frame===g&&got.body===target&&got.bodyRef===targetRef&&
          target.x===landing.x&&target.y===landing.y&&target.z===landing.z&&exactBody(q,v.ownerId,target,route,true)&&
          freeLanding(q,landing,route,target)&&got.current()&&fixed();
      }catch{return false;}
    };
    return current()?Object.freeze({from,to,source:Object.freeze({roomId:on.id,frame:f,bodyRef,body}),
      target:Object.freeze({roomId:off.id,frame:g,...landing}),current,staged}):null;
  }catch{return null;}
}

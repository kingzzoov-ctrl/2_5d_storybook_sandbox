// Registration of real room and service instances, never an admission or a route grant.
import { SqliteDb, type SqlConnection } from '../db/driver.sqlite.ts';
import { getRoom, listRoomChunkCoords, loadChunkCells, loadChunkRoofs, loadWorldState, RoomStatus, type DbLike } from '../db/repo.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { BaseFluid, Elevation, packTile, type TileFields } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { CHUNK_W, encodeRoofRle } from './chunk.ts';
import { CAP, packFluidAmounts } from './fluid.ts';
import { NIGHT_KILN_CHAPTER, KILN_NODES } from './chapters/night_kiln_scene.ts';
import { SALT_TIDE_CHAPTER, SALT_TIDE_NODES } from './chapters/salt_tide_strait_scene.ts';
import { buildSaltHighBankMaintenanceAuthorScene, SALT_ARCHIVE_CUT, SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
} from './chapters/salt_archive_landing_scene.ts';
import { buildSugarCoolReturnAuthorScene, SHOAL_NODES, SUGAR_COOL_RETURN_AUTHOR_MAP, SUGAR_TIDE_CHAPTER,
} from './chapters/sugar_tide_shoal_scene.ts';
import { buildCloudDockServiceCircuitsLayout, CLOUD_DOCK_CHAPTER, CLOUD_DOCK_NODES, CLOUD_DOCK_SERVICE_CIRCUITS_MAP,
  CLOUD_WIND_SCREEN } from './chapters/cloud_cable_isles_scene.ts';
import { ARCHIVE_CHAPTER, ARCHIVE_NODES, ARCHIVE_SCREEN } from './chapters/clockwork_archive_scene.ts';
import { ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP, buildArchiveFoyerServiceCircuitLayout, buildNightKilnMaintenanceAuthorScene,
  KILN_ARCHIVE_EXIT, NIGHT_KILN_MAINTENANCE_AUTHOR_MAP, RELAY_PADS } from './chapters/kiln_archive_case_scene.ts';
import { DAWN_TOWN_VERSION } from './chapters/dawn_town_scene.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './chapters/creek_bay_hydraulics.ts';
import { ORCHARD_MAP } from './chapters/orchard_valley_scene.ts';

export const R2_REGION_CONTENT_REVISION='r2-region-content-set@1';
export const R2_REGION_NAMESPACE='storybook-r2';

export const R2_PRODUCTION_REGION_KEYS=Object.freeze([
  'dawn-town','creek-bay','orchard-valley','crimson-windpass','night-kiln','salt-tide-strait',
  'sugar-tide-shoal','cloud-cable-isles','clockwork-archive',
] as const);
export type R2ProductionRegion=typeof R2_PRODUCTION_REGION_KEYS[number];
// Only these reviewed geography versions are installable here. Adding more
// requires a named registered production map, not just an author scene ID.
const approved:Readonly<Partial<Record<R2ProductionRegion,string>>>=Object.freeze({
  'dawn-town':DAWN_TOWN_VERSION,'creek-bay':CREEK_BAY_HYDRAULIC_MAP_VERSION,'orchard-valley':ORCHARD_MAP,
});
const keys:ReadonlySet<unknown>=new Set(R2_PRODUCTION_REGION_KEYS);
export const isR2ProductionRegion=(v:unknown):v is R2ProductionRegion=>keys.has(v);
export type R2RegionServices=Readonly<Record<'fixedChapter'|'gameplay',()=>readonly string[]>&{
  /** Actual installed partial fixed steps; never satisfies the full chapter. */
  fixedMilestones?:()=>readonly string[];
}>;
export type R2ProductionSave=Readonly<{worldNamespace:typeof R2_REGION_NAMESPACE;
  contentRevision:typeof R2_REGION_CONTENT_REVISION;worldSaveId:string;saveEpoch:string}>;
type RoomHeader=Readonly<R2ProductionSave&{region:R2ProductionRegion;mapVersion:string;roomId:string}>;
type RealRoom=Readonly<{
  /** Actual, still-open room metadata, not an author layout or a requester header. */
  current():Readonly<{db:SqlConnection;room:RoomHeader}>|null;
  services:R2RegionServices;
}>;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(v);
const same=(a:R2ProductionSave,b:R2ProductionSave)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

export function createR2ProductionRegions(db:SqlConnection,save:R2ProductionSave,
  opened:()=>Readonly<{db:SqlConnection;domain:R2ProductionSave}>|null){
  const pin=Object.freeze({...save});
  if(pin.worldNamespace!==R2_REGION_NAMESPACE||pin.contentRevision!==R2_REGION_CONTENT_REVISION||
     !id(pin.worldSaveId)||!id(pin.saveEpoch))throw Error('R2 world must bind a real versioned save');
  const rooms=new Map<R2ProductionRegion,{expected:RoomHeader;port:RealRoom;retired:boolean}>();
  const roomIds=new Set<string>();
  let closed=false;
  function saveStillOpen(){
    if(closed)return false;
    try{
      const s=opened();
      if(s?.db===db&&same(pin,s.domain))return true;
    }catch { /* Ambiguous realm is not usable. */ }
    closed=true;return false;
  }
  function live(expected:RoomHeader,port:RealRoom){
    if(!saveStillOpen())return false;
    try{
      const n=port.current();
      return n?.db===db&&same(n.room,pin)&&n.room.region===expected.region&&
        n.room.mapVersion===expected.mapVersion&&n.room.roomId===expected.roomId;
    }catch{return false;}
  }
  function current(region:R2ProductionRegion){
    const r=rooms.get(region);
    if(!r||r.retired)return null;
    if(!live(r.expected,r.port)){r.retired=true;return null;}
    return r;
  }
  const serviceKeys=(read:()=>readonly string[])=>{
    try{const result=read();return Object.freeze(Array.isArray(result)?[...new Set(result.filter(id))]:[]);}
    catch{return Object.freeze([] as string[]);}
  };
  return Object.freeze({
    register(region:R2ProductionRegion,mapVersion:string,roomId:string,port:RealRoom){
      if(!isR2ProductionRegion(region)||approved[region]!==mapVersion||!id(roomId)||rooms.has(region)||roomIds.has(roomId))return false;
      const expected=Object.freeze({...pin,region,mapVersion,roomId});
      if(!live(expected,port))return false;
      rooms.set(region,{expected,port,retired:false});roomIds.add(roomId);return true;
    },
    accepts(region:R2ProductionRegion,mapVersion:string){return current(region)?.expected.mapVersion===mapVersion;},
    /** Status only: never exposes raw witnesses, movement authority, or a room object. */
    regions(){
      return Object.freeze(R2_PRODUCTION_REGION_KEYS.map(region=>{
        const r=current(region);
        const fixedChapter=r?serviceKeys(r.port.services.fixedChapter):Object.freeze([] as string[]);
        const gameplay=r?serviceKeys(r.port.services.gameplay):Object.freeze([] as string[]);
        const requirements = !r ? ['production-room','fixed-chapter','gameplay'] :
          [...(!fixedChapter.length?['fixed-chapter']:[]),...(!gameplay.length?['gameplay']:[])];
        return Object.freeze({region,mapVersion:r?.expected.mapVersion??null,status:r?'room-registered':'closed',
          fixedChapter,...(r?.port.services.fixedMilestones?{fixedMilestones:serviceKeys(r.port.services.fixedMilestones)}:{}),
          gameplay,closedRequirements:Object.freeze(requirements),publicEntry:false as const});
      }));
    },
    retire(){closed=true;rooms.clear();roomIds.clear();},
  });
}

/** Exact sealed map content. This list deliberately does not extend approved/accepts. */
type Cell=readonly [number,number];
type Layout=Readonly<{
  width:number;height:number;engineSize:number;mapVersion:string;underlay:string;
  cells:readonly Readonly<TileFields>[];initialAmounts?:readonly number[];
}>;
type Recipe=Readonly<{
  mapVersion:string;sourceMap:string;seed:number;biome:string;surface:BaseFluid;
  width:number;height:number;wetCells:number;waterUnits:number;
  build:()=>Layout;originalFeet:readonly Cell[];closedRocks:readonly Cell[];
}>;
const c=(x:number,y:number):Cell=>Object.freeze([x,y] as const);
const lateRecipes=Object.freeze({
  [NIGHT_KILN_CHAPTER]:{
    mapVersion:'night-kiln-sealed-native-terrain@1',sourceMap:NIGHT_KILN_MAINTENANCE_AUTHOR_MAP,
    seed:779,biome:'CAVERN',surface:BaseFluid.ROCK,width:96,height:64,wetCells:0,waterUnits:0,
    build:buildNightKilnMaintenanceAuthorScene,
    originalFeet:[KILN_NODES.creek,KILN_NODES.fork,KILN_ARCHIVE_EXIT.anchor],
    closedRocks:[c(14,8),KILN_NODES.closedCoast,KILN_NODES.closedDeep,KILN_NODES.closedSweets],
  },
  [SALT_TIDE_CHAPTER]:{
    mapVersion:'salt-tide-strait-sealed-native-terrain@1',sourceMap:SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
    seed:786,biome:'OASIS',surface:BaseFluid.GRASS,width:104,height:72,wetCells:1,waterUnits:480,
    build:buildSaltHighBankMaintenanceAuthorScene,
    originalFeet:[SALT_TIDE_NODES.riverBank,SALT_TIDE_NODES.gauge,SALT_ARCHIVE_CUT],
    closedRocks:[c(0,35),c(40,46),SALT_TIDE_NODES.cloudClosed,SALT_TIDE_NODES.arenaClosed],
  },
  [SUGAR_TIDE_CHAPTER]:{
    mapVersion:'sugar-tide-shoal-sealed-native-terrain@1',sourceMap:SUGAR_COOL_RETURN_AUTHOR_MAP,
    seed:751,biome:'DESSERT',surface:BaseFluid.GOLD_SAND,width:88,height:64,wetCells:9,waterUnits:2340,
    build:buildSugarCoolReturnAuthorScene,
    originalFeet:[SHOAL_NODES.orchardQuay,SHOAL_NODES.desk,SHOAL_NODES.oven,SHOAL_NODES.receiving],
    closedRocks:[c(10,0),SHOAL_NODES.closedRidge,SHOAL_NODES.closedSail],
  },
  [CLOUD_DOCK_CHAPTER]:{
    mapVersion:'cloud-cable-isles-sealed-native-terrain@1',sourceMap:CLOUD_DOCK_SERVICE_CIRCUITS_MAP,
    seed:792,biome:'SKYSEA',surface:BaseFluid.GRASS,width:64,height:40,wetCells:0,waterUnits:0,
    build:buildCloudDockServiceCircuitsLayout,
    originalFeet:[CLOUD_DOCK_NODES.windEntry,CLOUD_DOCK_NODES.windDock,CLOUD_DOCK_NODES.leeDock,CLOUD_DOCK_NODES.leeEntry],
    closedRocks:[CLOUD_WIND_SCREEN,CLOUD_DOCK_NODES.closedDescent,CLOUD_DOCK_NODES.closedWhale,c(51,22),c(51,26)],
  },
  [ARCHIVE_CHAPTER]:{
    mapVersion:'clockwork-archive-sealed-native-terrain@1',sourceMap:ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP,
    seed:791,biome:'RUINS',surface:BaseFluid.GRASS,width:64,height:40,wetCells:0,waterUnits:0,
    build:buildArchiveFoyerServiceCircuitLayout,
    originalFeet:[ARCHIVE_NODES.freight,ARCHIVE_NODES.landing,ARCHIVE_NODES.foyer,RELAY_PADS.south],
    closedRocks:[ARCHIVE_SCREEN,ARCHIVE_NODES.closedDial,c(43,25),c(43,27),c(37,32),c(61,31)],
  },
} as const satisfies Readonly<Partial<Record<R2ProductionRegion,Recipe>>>);
type LateRegion=keyof typeof lateRecipes;
const isLateRegion=(v:unknown):v is LateRegion=>typeof v==='string'&&Object.hasOwn(lateRecipes,v);
const copyCells=(xs:readonly Cell[])=>Object.freeze(xs.map(([x,y])=>c(x,y)));
export const R2_SEALED_LATE_TERRAIN_MANIFEST=Object.freeze(
  (Object.keys(lateRecipes) as LateRegion[]).map(region=>{
    const {mapVersion,sourceMap,width,height,wetCells,waterUnits,originalFeet,closedRocks}=lateRecipes[region];
    return Object.freeze({region,mapVersion,sourceMap,width,height,wetCells,waterUnits,
      originalFeet:copyCells(originalFeet),closedRocks:copyCells(closedRocks),publicEntry:false as const});
  }),
);
export type R2SealedLateTerrainRequest=Readonly<{region:string;mapVersion:string;roomId:string}>;
declare const preparedLateBrand:unique symbol;
export type R2SealedLateTerrainHandle=Readonly<{[preparedLateBrand]:true}>;
type Page=Readonly<{cx:number;cy:number;cells:Uint32Array;roof:Uint8Array}>;
interface TerrainPin {
  readonly region:LateRegion;readonly roomId:string;readonly recipe:Recipe;readonly world:WorldSim;
  readonly grid:WorldSim['grid'];readonly fluid:WorldSim['fluid'];
  readonly pages:readonly Page[];readonly water:Uint8Array;readonly underlay:string;
}
const preparedTerrain=new WeakMap<R2SealedLateTerrainHandle,TerrainPin>();
const usedWorlds=new WeakSet<WorldSim>();
const bytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((x,i)=>x===b[i]);

/** One actual native constructor for all five layouts. The new WorldSim
 * belongs only to the future trusted sealed host, never to a caller-supplied factory. */
export function prepareR2SealedLateTerrain(request:R2SealedLateTerrainRequest){
  const {region,mapVersion,roomId}=request;
  if(!isLateRegion(region)||mapVersion!==lateRecipes[region].mapVersion||typeof roomId!=='string'||
      !/^r2:late-terrain:[a-zA-Z0-9._-]{1,88}$/.test(roomId))throw Error('Unknown exact sealed terrain selection');
  const recipe:Recipe=lateRecipes[region], l=recipe.build(), {width,height,engineSize,cells,initialAmounts}=l;
  if(l.mapVersion!==recipe.sourceMap||width!==recipe.width||height!==recipe.height||
      engineSize!==width||engineSize>128||height>engineSize||cells.length!==engineSize*engineSize||
      (initialAmounts!==undefined&&initialAmounts.length!==cells.length))throw Error('Changed original sealed terrain rectangle');
  const inside=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<width&&y<height;
  const original=([x,y]:Cell)=>inside(x,y)?cells[y*engineSize+x]:undefined;
  const amountAt=(i:number)=>initialAmounts===undefined?0:initialAmounts[i];
  function rock(t:Readonly<TileFields>|undefined){
    return t?.elev===Elevation.GROUND&&t.base===BaseFluid.ROCK&&t.floor===0&&t.obj===351&&t.wire===0&&t.meta===0;
  }
  let wet=0,total=0;
  for(let i=0;i<cells.length;i++){
    const t=cells[i],x=i%engineSize,y=Math.floor(i/engineSize),a=amountAt(i);
    if(!t||!Number.isSafeInteger(a)||a<0||a>CAP||(a>0&&(t.base!==BaseFluid.SHALLOW_WATER||t.obj!==0||!inside(x,y)))||
        (!inside(x,y)&&!rock(t)))throw Error('Changed original sealed water or padding');
    if(a>0){wet++;total+=a;}
  }
  if(wet!==recipe.wetCells||total!==recipe.waterUnits||recipe.closedRocks.some(p=>!rock(original(p)))||
      recipe.originalFeet.some(p=>{
        const t=original(p);
        return !t||t.elev!==Elevation.GROUND||t.base!==recipe.surface||t.floor!==2||t.obj!==0||!canEnter(null,t,0);
      }))throw Error('Changed original sealed foot, wall or standing water');
  const world=new WorldSim({roomId,sizeCells:engineSize,seed:recipe.seed,biome:recipe.biome,collision:true,mobs:false,wiring:false,
    camps:[],altars:[],archiveSink:null,allowFluidAdvance:()=>false,
    regionAt:(x,y)=>inside(x,y)?region:null,biomeAt:(x,y)=>inside(x,y)?recipe.biome:null});
  if(Object.getPrototypeOf(world)!==WorldSim.prototype||usedWorlds.has(world)||world.roomId!==roomId||
      world.worldSeed!==recipe.seed||world.sizeCells!==engineSize||world.frame!==0||world.biomeName!==recipe.biome||
      world.grid.chunks.size||world.physics.bodies.size)throw Error('Cannot replace a live or existing world with sealed terrain');
  usedWorlds.add(world);
  const {grid,fluid}=world;
  for(let i=0;i<cells.length;i++){
    const t=cells[i]!,x=i%engineSize,y=Math.floor(i/engineSize),amount=amountAt(i);
    world.setCell(x,y,t);
    fluid.setCell(x,y,{elev:t.elev,base:t.base,solid:grid.isSolidAt(x,y),amount});
    if(fluid.amountAt(x,y)!==amount||packTile(grid.fieldsAt(x,y))!==packTile(t))
      throw Error('Native sealed projection differs from the original');
  }
  if(world.grid!==grid||world.fluid!==fluid||world.frame!==0||recipe.originalFeet.some(([x,y])=>
      fluid.amountAt(x,y)!==0||world.physics.isBlockedAt(x+.5,y+.5,RADIUS_PLAYER)))
    throw Error('Native sealed terrain foot changed');
  const span=Math.ceil(engineSize/CHUNK_W),pages:Page[]=[];
  if(grid.chunks.size!==span*span)throw Error('Incomplete sealed native page coverage');
  for(let cy=0;cy<span;cy++)for(let cx=0;cx<span;cx++){
    const chunk=grid.getChunk(cx,cy);
    if(!chunk)throw Error('Missing sealed native page');
    pages.push({cx,cy,cells:Uint32Array.from(chunk.cells),roof:Uint8Array.from(encodeRoofRle(chunk.roofs))});
  }
  const handle=Object.freeze({}) as R2SealedLateTerrainHandle;
  preparedTerrain.set(handle,{world,grid,fluid,pages,water:Uint8Array.from(packFluidAmounts(fluid)),
    region,roomId,recipe,underlay:l.underlay});
  return Object.freeze({handle,world});
}

/** 本注册表只读房间的这几项。按结构声明,world 层不反向引用 net;真实的 RoomRuntime 天然满足。 */
type SealedRoom=Readonly<{
  id:string;ownerId:string;status:RoomStatus;db:DbLike|null;worldSaveHost:unknown;members:Readonly<{size:number}>;
  lastSaveError:string|null;lastSaveReason:string|null;
  lastSaveReport:Readonly<{tick:number;memRow:number;systemsRow:number;hpSaved:number;hpSkipped:number;
    ledgerSaved:number;ledgerDropped:number;systemsDropped:number}>|null;
}>;

type PrivateRoomPin=Readonly<{
  db:SqlConnection;domain:R2ProductionSave;installation:string;room:SealedRoom;
  region:string;mapVersion:string;phase:'sealed-native-ready';
}>;

/** Readback registry for a separately authorized native closed-row checkpoint.
 * Does NOT create or start a room, write storage, register normal admission,
 * reuse an old route or select a map on the caller's behalf. */
export function createR2SealedLateTerrainRegistry(db:SqlConnection,domain:R2ProductionSave,installation:string,
    opened:()=>Readonly<{db:SqlConnection;domain:R2ProductionSave;installation:string}>|null) {
  const scope=Object.freeze({...domain});
  if(db.nativeTransactionStatusSupported!==true||scope.worldNamespace!==R2_REGION_NAMESPACE||
      scope.contentRevision!==R2_REGION_CONTENT_REVISION||!id(scope.worldSaveId)||!id(scope.saveEpoch)||!id(installation))
    throw Error('Missing original sealed native scope');
  const entries=new Map<LateRegion,{pin:TerrainPin;port:()=>PrivateRoomPin|null;room:SealedRoom;retired:boolean}>();
  const roomIds=new Set<string>();
  let withdrawn=false;
  function samePrivateRoom(pin:TerrainPin,room:SealedRoom,port:()=>PrivateRoomPin|null){
    if(withdrawn)return false;
    const o=opened(), p=port();
    return o?.db===db&&same(o.domain,scope)&&o.installation===installation&&p?.db===db&&
      p.phase==='sealed-native-ready'&&same(p.domain,scope)&&p.installation===installation&&
      p.room===room&&p.region===pin.region&&p.mapVersion===pin.recipe.mapVersion;
  }
  function exactSaved(pin:TerrainPin,room:SealedRoom,port:()=>PrivateRoomPin|null){
    const store=room.db, w=pin.world;
    function nativePinned(){
      const report=room.lastSaveReport;
      return room.db===store&&room.id===pin.roomId&&room.status===RoomStatus.OPEN&&room.worldSaveHost===w&&
        Object.getPrototypeOf(w)===WorldSim.prototype&&w.roomId===pin.roomId&&w.worldSeed===pin.recipe.seed&&
        w.biomeName===pin.recipe.biome&&w.sizeCells===pin.recipe.width&&
        room.members.size===0&&w.physics.bodies.size===0&&w.frame===0&&w.grid===pin.grid&&w.fluid===pin.fluid&&
        w.dirtyChunkCount()===0&&room.lastSaveError===null&&room.lastSaveReason==='dispose'&&
        !!report&&report.tick===0&&report.memRow===1&&report.systemsRow===1&&
        !report.hpSaved&&!report.hpSkipped&&!report.ledgerSaved&&!report.ledgerDropped&&!report.systemsDropped;
    }
    if(db.isTransactionActive?.()!==false||!(store instanceof SqliteDb)||store.connection()!==db||
        !samePrivateRoom(pin,room,port)||!nativePinned())return false;
    const exact=db.transaction(()=>{
      if(db.isTransactionActive?.()!==true||!samePrivateRoom(pin,room,port)||!nativePinned())return false;
      const row=getRoom(store,pin.roomId), s=loadWorldState(store,pin.roomId);
      if(row?.id!==pin.roomId||row.owner_id!==room.ownerId||row.status!==RoomStatus.CLOSED||row.world_seed!==pin.recipe.seed||
          s?.room_id!==pin.roomId||s.frame!==0||s.seed!==pin.recipe.seed||s.biome!==pin.recipe.biome||
          s.size_cells!==w.sizeCells||!(s.fluid_blob instanceof Uint8Array)||!w.matchesR2SmallWaterCheckpoint(store,s)||
          !bytes(s.fluid_blob,pin.water)||!bytes(packFluidAmounts(w.fluid),pin.water)||
          w.grid.chunks.size!==pin.pages.length||listRoomChunkCoords(store,pin.roomId).length!==pin.pages.length||
          db.get('SELECT 1 FROM main.room_players WHERE room_id=? LIMIT 1',[pin.roomId]))return false;
      for(const old of pin.pages){
        const t=loadChunkCells(store,pin.roomId,old.cx,old.cy), roof=loadChunkRoofs(store,pin.roomId,old.cx,old.cy);
        const live=w.grid.getChunk(old.cx,old.cy);
        if(!t||!roof||!live||t.length!==old.cells.length||live.cells.length!==old.cells.length||
            !t.every((v,i)=>v===old.cells[i]&&v===live.cells[i])||
            !bytes(roof,old.roof)||!bytes(encodeRoofRle(live.roofs),old.roof))return false;
      }
      return samePrivateRoom(pin,room,port)&&nativePinned()&&bytes(packFluidAmounts(w.fluid),pin.water);
    });
    return exact&&db.isTransactionActive?.()===false&&samePrivateRoom(pin,room,port)&&nativePinned()&&
      bytes(packFluidAmounts(w.fluid),pin.water);
  }
  return Object.freeze({
    register(handle:R2SealedLateTerrainHandle,room:SealedRoom,port:()=>PrivateRoomPin|null){
      try{
        const pin=preparedTerrain.get(handle);
        if(!pin||entries.has(pin.region)||roomIds.has(pin.roomId)||!exactSaved(pin,room,port))return false;
        entries.set(pin.region,{pin,port,room,retired:false});roomIds.add(pin.roomId);preparedTerrain.delete(handle);
        return true;
      }catch{return false;}
    },
    status(region:string){
      if(!isLateRegion(region))return null;
      const e=entries.get(region);
      if(!e||e.retired)return null;
      try{
        if(db.isTransactionActive?.()!==false)return null;
        if(exactSaved(e.pin,e.room,e.port)){
          const {recipe,roomId,underlay}=e.pin;
          return Object.freeze({status:'sealed-native-terrain' as const,region,roomId,
            mapVersion:recipe.mapVersion,sourceMap:recipe.sourceMap,underlay,frame:0 as const,
            width:recipe.width,height:recipe.height,terrainPersisted:true as const,
            passage:false as const,fixedChapter:false as const,gameplay:false as const,publicEntry:false as const});
        }
      }catch{/* Missing or unreadable is never an active native result. */}
      e.retired=true;
      return null;
    },
    withdraw(){withdrawn=true;entries.clear();roomIds.clear();},
  });
}

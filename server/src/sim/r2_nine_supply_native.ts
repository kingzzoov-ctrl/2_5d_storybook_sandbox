/** Supply evidence requires a current new-file writer and real original fixtures. */
import {createHash} from 'node:crypto';
import {BaseFluid,Elevation,unpackTile,packTile} from '../../../shared/types/tile.ts';
import {BodyState,RADIUS_PLAYER,type DynamicBody} from '../../../shared/types/physics.ts';
import {BRIDGE_OBJS,canEnter} from '../../../shared/world/passable.ts';
import {SqliteDb,type SqlConnection} from '../db/driver.sqlite.ts';
import {isNineRegionNativeRaw,readNineNativeTransactionActive} from '../db/r2_nine_region_file.ts';
import {loadRoomSystemsState,saveRoomSystemsState,ROOM_SYSTEMS_MAX_KEYS} from '../db/repo.ts';
import {readNineSupplyRoot,readNineSupplyRoomRoot,type NineSupplyRoot} from '../db/r2_nine_supply_view.ts';
import {RoomRuntime} from '../net/room.ts';
import {PhysicsWorld} from '../physics/world.ts';
import type {CreekOrchardChapterState} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {Chunk} from '../world/chunk.ts';
import {CAP,FluidField,FluidKind,packFluidAmounts} from '../world/fluid.ts';
import {WorldGrid} from '../world/grid.ts';
import {CREEK_BAY_GRAYBOX,type CreekBayRoute} from '../world/chapters/creek_bay_graybox.ts';
import {createCreekBayRepairHydraulicTrial,createCreekBayCourierHydraulicTrial,createCreekBayEcologyHydraulicTrial,
  creekBayDownstreamInRange,readCreekBayHydraulicGauges} from '../world/chapters/creek_bay_hydraulics.ts';
import {formalPostTrialInput} from '../world/chapters/creek_bay_post_stations.ts';
import {DAWN_TOWN_TWO_WATERLINES} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import {FIRST_WHEAT,ORCHARD_NODES,ORCHARD_PLOTS,ORCHARD_SITES} from '../world/chapters/orchard_valley_scene.ts';
import {DOS_SITES as S,DOS_PADS,DOS_ORIGINAL_SEAMS,DOS_GATES as GATES,DOS_BED as BED,
  dawnCreekOrchardSugarLayout as layout,dosExpectedWord,dosDryRoad,dosOriginalBridge,dosExpectedRoof}
  from '../world/r2_dawn_creek_orchard_sugar_layout.ts';
import type {OrchardCropColdCell} from '../net/r2_orchard_private_crop_checkpoint.ts';
import {creekSolverIdentity} from './r2_creek_repair_works.ts';
import {WorldSim,type OriginalOrchardPersonalFullClock} from './world_sim.ts';
import {hasNineWorldIdentity,nineOrchardBirth,stageNineTerrainTransition} from './r2_nine_region_native_world.ts';
type Side='dawn'|'creek'|'orchard'|'ferry'|'sugar';


type Phase='idle'|'active';
type Cell=readonly[number,number];
type Chapter=Readonly<{route:CreekOrchardChapterState['route'];water:
  Pick<NonNullable<CreekOrchardChapterState['water']>,'terrainRevision'|'fluidDigest'|'split'|'homes'|'nursery'>|null}>;
type ReadRoot=NonNullable<ReturnType<typeof readNineSupplyRoot>>;
type ReadRoom=NonNullable<ReturnType<typeof readNineSupplyRoomRoot>>;
const pagesPerSide=(side:Side)=>Math.ceil(S[side].width/16);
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
const nativePhase=(raw:SqlConnection,p:Phase)=>isNineRegionNativeRaw(raw)&&
  readNineNativeTransactionActive(raw)===(p==='active');
function pair(v:ReadRoot,side:Side,raw:SqlConnection){
  const m=v.rooms[side],r=m?.room,w=m?.world;
  if(!r||!w||Object.getPrototypeOf(r)!==RoomRuntime.prototype||Object.getPrototypeOf(v.db)!==SqliteDb.prototype||
     SqliteDb.prototype.connection.call(v.db)!==raw||r.db!==v.db||r.worldSaveHost!==w||
     r.id!==w.roomId||r.state.roomId!==r.id||r.ownerId!==v.ownerId||!genuineWorld(w,side))return null;
  return m;
}
function genuineWorld(w:WorldSim,side:Side){
  const m=S[side],{grid,physics,fluid}=w,n=m.width*m.width;
  return Object.getPrototypeOf(w)===WorldSim.prototype&&hasNineWorldIdentity(w,side)&&w.worldSeed===m.seed&&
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
function roomView(root:NineSupplyRoot,raw:SqlConnection,side:Side,
    op:Parameters<typeof readNineSupplyRoomRoot>[1],phase:Phase):ReadRoom|null{
  if(!nativePhase(raw,phase))return null;
  const v=readNineSupplyRoot(root,raw,phase);
  if(!v||!v.current())return null;
  const m=pair(v,side,raw);
  return m?readNineSupplyRoomRoot(root,op,m.room,m.world,raw,phase):null;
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

const ORCHARD_CLOCK='nine-supply-orchard-native-clock@1';
function clockV4(raw:SqlConnection,id:string){
  const row=raw.get('SELECT room_id,day_index,settled_json,key_count,saved_at FROM main.room_systems_state WHERE room_id=?',[id]);
  if(!row||row.room_id!==id||!isWhole(row.day_index)||!isWhole(row.key_count)||row.key_count>ROOM_SYSTEMS_MAX_KEYS||
     !isWhole(row.saved_at)||typeof row.settled_json!=='string')return null;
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
  if(!isNineRegionNativeRaw(raw)||!isFrame(frame)||typeof saved!=='string'||saved.length>512)return null;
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
export function captureDcosOrchardClock(root:NineSupplyRoot,raw:SqlConnection):string|null{
  const v=roomView(root,raw,'orchard','capture','active');
  if(!v||!v.current()||!nativePhase(raw,'active')||!isWhole(v.nowMs))return null;
  const actual=nineOrchardBirth(v.world),clock=actual?.read(),prior=clockV4(raw,v.room.id);
  if(!clock||clock.frame!==v.world.frame||clock.frame!==v.room.state.meta.tick||
     prior&&(prior.at>v.nowMs||prior.dayIndex>clock.dayIndex))return null;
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
export function restoreDcosOrchardClock(root:NineSupplyRoot,raw:SqlConnection,saved:string):boolean{
  const v=roomView(root,raw,'orchard','resume','active');
  if(!v||!v.current()||v.world.playerCount!==0||v.room.members.size!==0||
     v.world.physics.bodies.size!==0)return false;
  const real=nineOrchardBirth(v.world),clock=readOrchardClock(raw,v.room.id,v.world.frame,saved);
  if(!real||!clock||real.restored()||clock.frame!==v.frame)return false;
  const r=WorldSim.prototype.restoreRoomSystemsFromDb.call(v.world,v.db,v.room.id),row=clockV4(raw,v.room.id);
  if(!r.applied||r.reason!=='ok'||r.dropped!==0||r.dayIndex!==clock.dayIndex||!row||r.keys!==row.keys.length||
     r.added!==row.keys.length||!real.restoreSelected(clock)||!v.current()||!nativePhase(raw,'active'))
    throw Error('Orchard cold continuation must restore the original V4 clock without a fake player');
  return true;
}
export function restoreDcosOrchardCrops(root:NineSupplyRoot,raw:SqlConnection,cells:readonly OrchardCropColdCell[]){
  const v=roomView(root,raw,'orchard','resume','active');
  if(!v||!v.current()||v.world.playerCount!==0||v.room.members.size!==0||
     v.world.physics.bodies.size!==0||!Array.isArray(cells)||cells.length>5)return null;
  const real=nineOrchardBirth(v.world);if(!real?.restored()||real.cropsRestored())return null;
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
  route:CreekBayRoute;before:Uint8Array;bytes:Uint8Array;values:WaterValues}>;
const plans=new WeakMap<WaterPlan,WaterPlanData>();
const staged=new WeakMap<WaterPlan,NonNullable<ReturnType<typeof stageNineTerrainTransition>>>();
function checkWaterRoom(v:ReadRoom){
  return v.region==='creek'&&v.cut?.stage==='creek-work'&&v.current()&&v.room.state.meta.tick===v.world.frame;
}
export function prepareDawnCreekOrchardSugarWater(root:NineSupplyRoot,raw:SqlConnection,route:CreekBayRoute):WaterPlan|null{
  try{
    const v=roomView(root,raw,'creek','chapter','active'),s=v?.chapterImage.state;
    if(!v||!s||!checkWaterRoom(v)||!isRoute(route)||s.route!==route||s.water!==null)return null;
    const w=v.world,p=pinPhysical(w,'creek'),before=packFluidAmounts(w.fluid);
    if(!p||!GATES[route].every(([x,y])=>!!tileAt(p,x,y,null)))return null;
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
         packTile(g.after)===BED)||!equal(before,packFluidAmounts(w.fluid))||!v.current())return null;
    const gauges=readCreekBayHydraulicGauges(solution.field),old=readCreekBayHydraulicGauges(w.fluid),bytes=packFluidAmounts(solution.field);
    if(!creekBayDownstreamInRange(gauges)||gauges.homes<=old.homes||gauges.nursery<=old.nursery||
       gauges.nest!==old.nest||solution.field.total()!==w.fluid.total())return null;
    const values=Object.freeze({fluidDigest:sha(bytes),terrainRevision:1 as const,split:gauges.split,homes:gauges.homes,
      nursery:gauges.nursery,nestProtected:true as const}),plan=Object.freeze({values});
    plans.set(plan,Object.freeze({raw,world:w,room:v.room,ownerId:v.ownerId,epoch:v.terrainEpochRef,frame:w.frame,route,before,bytes,values}));
    return plan;
  }catch{return null;}
}
const samePlan=(d:WaterPlanData,v:ReadRoom,raw:SqlConnection)=>d.raw===raw&&d.world===v.world&&
  d.room===v.room&&d.ownerId===v.ownerId&&d.epoch===v.terrainEpochRef&&d.frame===v.world.frame&&checkWaterRoom(v);
export function stageDawnCreekOrchardSugarWater(root:NineSupplyRoot,raw:SqlConnection,plan:WaterPlan){
  const d=plans.get(plan),v=roomView(root,raw,'creek','chapter','active');
  if(!d||!v?.host||!samePlan(d,v,raw)||staged.has(plan)||v.chapterImage.state.water!==null||
     !equal(d.before,packFluidAmounts(v.world.fluid)))return false;
  const h=v.host,s=h.withChapterTerrainStage(()=>stageNineTerrainTransition(h,{kind:'creek-water',route:d.route,before:d.before,after:d.bytes}));
  if(!s)return false;
  staged.set(plan,s);return true;
}
export function publishDawnCreekOrchardSugarWater(root:NineSupplyRoot,raw:SqlConnection,plan:WaterPlan){
  const d=plans.get(plan),v=roomView(root,raw,'creek','chapter-read','idle'),s=staged.get(plan);
  const w=v?.chapterImage.state.water;
  if(!d||!v||!s||!samePlan(d,v,raw)||v.chapterImage.state.route!==d.route||
    !w||w.fluidDigest!==d.values.fluidDigest||w.split!==d.values.split||w.homes!==d.values.homes||
    w.nursery!==d.values.nursery)return false;
  return s.commit()&&equal(packFluidAmounts(v.world.fluid),d.bytes)&&v.current();
}
export function rollbackDawnCreekOrchardSugarWater(root:NineSupplyRoot,raw:SqlConnection,plan:WaterPlan){
  const d=plans.get(plan),v=roomView(root,raw,'creek','chapter-read','idle'),s=staged.get(plan);
  return !!d&&!!v&&!!s&&samePlan(d,v,raw)&&s.rollback()&&equal(packFluidAmounts(v.world.fluid),d.before)&&v.current();
}

/** One authorized move's dry-foot witness may be re-read after the native
 * frame, without reviving the expired old frame pin. Wet decks remain
 * legal MOVE terrain, but cannot publish an ecology body checkpoint. */
export function pinNineSupplyCreekEcologyMove(root:NineSupplyRoot,raw:SqlConnection):(()=>boolean)|null{
  const v=roomView(root,raw,'creek','move','active');
  if(!v||v.region!=='creek'||v.cut?.stage!=='creek-work'||!v.current())return null;
  const physical=pinPhysical(v.world,'creek'),route=routeOf(v.chapterImage.state),pin=v.pinOwner(),frame=v.frame;
  if(!physical||route===false||!pin?.current()||pin.body!==v.body||pin.frame!==frame)return null;
  const dry=()=>v.moveLease()&&nativePhase(raw,'active')&&held(physical)&&
    (v.world.frame===frame||v.world.frame===frame+1)&&v.room.state.meta.tick===v.world.frame&&
    exactBody(physical,v.ownerId,pin.body,route,v.orchardWheat,false,true);
  return dry()?dry:null;
}

export function pinDawnCreekOrchardSugarLocalAction(root:NineSupplyRoot,raw:SqlConnection,phase:Phase,side:Side){
  try{
    const v=roomView(root,raw,side,phase==='active'?'chapter':'chapter-read',phase);
    if(!v||v.region!==side||!nativePhase(raw,phase)||
       v.room.state.meta.tick!==v.world.frame)return null;
    const p=pinPhysical(v.world,side),route=routeOf(v.chapterImage?.state),orchardWheat=v.orchardWheat,
      pin=v.pinOwner();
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
export function pinDawnCreekOrchardSugarCreekAction(root:NineSupplyRoot,raw:SqlConnection,phase:Phase){
  const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'creek');
  return p?.view.cut?.stage==='creek-work'?p:null;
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
export function pinDcosOrchardStation(root:NineSupplyRoot,raw:SqlConnection,phase:Phase,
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
export function pinDcosOrchardPlot(root:NineSupplyRoot,raw:SqlConnection,phase:Phase,plot:number){
  const p=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'orchard'),s=isWhole(plot)?ORCHARD_PLOTS[plot-1]:undefined;
  if(!p||p.afk||!s)return null;
  const w=p.view.world;
  const current=()=>p.current()&&p.view.cut?.stage==='orchard-work'&&at(p,s.foot)&&p.dry(p.x,p.y)&&w.biomeOfCell(...s.foot)==='VALLEY'&&
    w.biomeOfCell(...s.soil)==='VALLEY'&&w.grid.floorIdAt(...s.foot)===302&&w.grid.floorIdAt(...s.soil)===301&&
    !!p.exactTile(...s.foot)&&p.exactTile(...s.soil)?.amount===0&&
    ownPlotRoad.every(([x,y])=>{const t=p.exactTile(x,y);return !!t&&t.amount===0&&dosDryRoad('orchard',t.word);});
  return current()?Object.freeze({...p,actor:p.view.ownerId,number:plot,foot:s.foot,soil:s.soil,current}):null;
}



export function stageDawnCreekOrchardSugarFirstWheat(root:NineSupplyRoot,raw:SqlConnection){
  const pin=pinDawnCreekOrchardSugarLocalAction(root,raw,'active','orchard'),v=pin?.view;
  if(!pin||!v?.host||pin.afk||v.cut?.stage!=='orchard-work'||!v.orchardWheat||
     !at(pin,FIRST_WHEAT.foot)||!pin.dry(pin.x,pin.y)||pin.exactTile(...FIRST_WHEAT.soil)?.tile.obj!==123||!pin.current())return null;
  const h=v.host,staged=h.withChapterTerrainStage(()=>stageNineTerrainTransition(h,{kind:'orchard-wheat'}));
  if(!staged)return null;
  const after=(r:NineSupplyRoot,expected:boolean)=>{
    const d=roomView(r,raw,'orchard','chapter-read','idle'),p=d?.pinOwner();
    return !!d&&!!p&&p.body===pin.body&&p.bodyRef===pin.bodyRef&&d.terrainEpochRef===v.terrainEpochRef&&
      d.frame===pin.frame&&d.orchardWheat===expected&&d.current();
  };
  return Object.freeze({publish:(r:NineSupplyRoot)=>after(r,false)&&staged.commit(),
    rollback:(r:NineSupplyRoot)=>after(r,true)&&staged.rollback()});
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
export function pinDawnCreekOrchardSugarSupplySite(root:NineSupplyRoot,raw:SqlConnection,phase:Phase,
    action:'load'|'cancel-load'|'return-note'|'unload'){
  try{
    if(action!=='load'&&action!=='cancel-load'&&action!=='return-note'&&action!=='unload')return null;
    const side:Side=action==='unload'?'sugar':'orchard',pin=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,side);
    if(!pin||pin.afk||!pin.dry(pin.x,pin.y))return null;
    const v=pin.view,p=pinPhysical(v.world,side),ref=action==='unload'?'sugarNorth':'orchardK';
    if(!p||v.cut?.stage!==(action==='unload'?'sugar-work':action==='return-note'?'orchard-receipt':'orchard-work')||
       v.freight.phase!==(action==='unload'?'north-landing':action==='return-note'?'received':action==='load'?'at-k':'loaded')||
       !at(pin,action==='unload'?DOS_PADS.sugarNorth:DOS_PADS.orchardK)||
       !seam(p,ref,null,v.orchardWheat)||!pin.current())return null;
    return pin;
  }catch{return null;}
}

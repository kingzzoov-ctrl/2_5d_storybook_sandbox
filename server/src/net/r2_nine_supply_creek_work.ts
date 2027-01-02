/** Native original work for the private selected five-room original Creek visit. The same selected
 * chapter commit owns the finite pockets, same original batch/parcel, and
 * actions. Nothing debits the ordinary player bag or exposes a room writer. */
import {createHash,randomUUID} from 'node:crypto';
import {BaseFluid,Elevation} from '../../../shared/types/tile.ts';
import type {DynamicBody} from '../../../shared/types/physics.ts';
import {isSolidObj} from '../../../shared/world/passable.ts';
import {type SqlConnection} from '../db/driver.sqlite.ts';
import type {DcosBusinessImage} from '../db/r2_nine_supply_business_journal.ts';
import {isNineRegionNativeRaw,readNineNativeTransactionActive} from '../db/r2_nine_region_file.ts';
import {readNineSupplyRoot,readNineSupplyRoomRoot,type NineSupplyRoot}
  from '../db/r2_nine_supply_view.ts';
import {CREEK_PROTECTED_ADULT,MobHost} from '../mobs/host.ts';
import type {RoomRuntime} from './room.ts';
import {CREEK_ORCHARD_CHAPTER_ACTIONS,canAttemptCreekOrchardChapterAction,parseCreekOrchardChapterCommand,
  type CreekOrchardChapterAction,type CreekOrchardChapterCommand,type CreekOrchardChapterDetail,
  type CreekOrchardChapterEvidence,type CreekOrchardChapterState} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {CREEK_BAY_GRAYBOX,type GrayboxCell} from '../world/chapters/creek_bay_graybox.ts';
import {CREEK_BAY_HYDRAULIC_MAP_VERSION,creekBayDownstreamInRange,readCreekBayHydraulicGauges}
  from '../world/chapters/creek_bay_hydraulics.ts';
import {CREEK_POST_STATIONS,planFormalCreekPostStations} from '../world/chapters/creek_bay_post_stations.ts';
import {CREEK_SUPPLY_BENCH,CREEK_SUPPLY_SITES,planCreekSupplySites} from '../world/chapters/creek_bay_supply_sites.ts';
import {CREEK_BAY_WORKSHOP_BOARD} from '../world/chapters/creek_bay_terrain.ts';
import {FluidKind,packFluidAmounts} from '../world/fluid.ts';
import {losBlocked} from '../world/vision.ts';
import {D3_BEAVER_SHORE} from '../sim/r2_creek_beaver_shore.ts';
import {CREEK_D1_STATIONS,isCreekD1BenchStand,isCreekD1ControlStand} from '../sim/r2_creek_repair_works.ts';
import {DOS_SITES as S} from '../world/r2_dawn_creek_orchard_sugar_layout.ts';
import {pinDawnCreekOrchardSugarCreekAction,prepareDawnCreekOrchardSugarWater,
  publishDawnCreekOrchardSugarWater,rollbackDawnCreekOrchardSugarWater,stageDawnCreekOrchardSugarWater,pinDawnCreekOrchardSugarLocalAction,pinNineSupplyCreekEcologyMove} from '../sim/r2_nine_supply_native.ts';
import {WorldSim} from '../sim/world_sim.ts';

type DawnCreekOrchardSugarChapterWork=(root:NineSupplyRoot,
  register:(settle:(root:NineSupplyRoot,outcome:'committed'|'rolled-back')=>boolean)=>boolean)=>CreekOrchardChapterEvidence|null;
type Pos=Readonly<{x:number;y:number;z?:number}>;
type Cell=GrayboxCell;
type WorkPin=NonNullable<ReturnType<typeof pinDawnCreekOrchardSugarCreekAction>>;
type Epoch=WorkPin['view']['terrainEpochRef'];
type Chapter=CreekOrchardChapterState;
type Action=CreekOrchardChapterAction;
type Detail=CreekOrchardChapterDetail;
type Part=Readonly<{lot:string;count:1|2}>;
type Rover=NonNullable<ReturnType<MobHost['runtimeOf']>>;
const F=[24,32] as const,I=[54,10] as const,M=[28,16] as const,P=[38,49] as const,N=[61,48] as const;
const VALVE=[71,56] as const,TURN_MIDDLE=[66,53] as const;
const H=D3_BEAVER_SHORE.view,HOME=D3_BEAVER_SHORE.adultHome,TAKE=D3_BEAVER_SHORE.adultPickup,
  TURN=D3_BEAVER_SHORE.adultDeposits,RACK=D3_BEAVER_SHORE.rack,OPERATE=D3_BEAVER_SHORE.control;
const R=Object.freeze({width:S.creek.width,height:S.creek.height});
const sourceActions=Object.freeze({'gather-pine':'pine','gather-stones':'stones',
  'gather-grass-west':'grassWest','gather-grass-east':'grassEast'} as const);
const sourceAction=(a:Action):a is keyof typeof sourceActions=>Object.hasOwn(sourceActions,a);
const hash=(...v:unknown[])=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<=0xffffffff&&!Object.is(n,-0);
const ref=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@#/-]{0,127}$/.test(s);
const cell=([x,y]:Cell)=>({x:x+.5,y:y+.5});
const near=(q:Pos,[x,y]:Cell,r:number)=>Math.hypot(q.x-x-.5,q.y-y-.5)<=r;
const on=(q:Pos,[x,y]:Cell)=>Math.floor(q.x)===x&&Math.floor(q.y)===y;
const inCreek=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<R.width&&y<R.height;

function onRoad(w:WorldSim,[x,y]:Cell,object=0){
  if(!inCreek(x,y))return false;
  const t=w.grid.fieldsAt(x,y);
  return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===object&&t.wire===0&&
    w.fluid.amountAt(x,y)===0&&w.fluid.kindAt(x,y)===FluidKind.NONE;
}
function atWorkPocket(pin:WorkPin,where:Cell,obj:number){
  const {x,y,view:{world:w}}=pin;
  return pin.current()&&onRoad(w,where,obj)&&onRoad(w,[Math.floor(x),Math.floor(y)])&&near(pin,where,2.5)&&
    !losBlocked(x,y,where[0]+.5,where[1]+.5,(cx,cy)=>(cx!==where[0]||cy!==where[1])&&
      (!inCreek(cx,cy)||!onRoad(w,[cx,cy])||isSolidObj(w.grid.objIdAt(cx,cy))))&&pin.current();
}
function liveShop(pin:WorkPin){
  const w=pin.view.world;
  return planCreekSupplySites(CREEK_BAY_HYDRAULIC_MAP_VERSION,(x,y)=>inCreek(x,y)?w.grid.fieldsAt(x,y):undefined)&&
    onRoad(w,CREEK_SUPPLY_BENCH.at,CREEK_SUPPLY_BENCH.itemId)&&
    onRoad(w,CREEK_BAY_WORKSHOP_BOARD.at,CREEK_BAY_WORKSHOP_BOARD.obj)&&pin.current();
}
function atPost(pin:WorkPin,station:keyof typeof CREEK_POST_STATIONS){
  const w=pin.view.world,b=CREEK_POST_STATIONS[station];
  return on(pin,b.foot)&&onRoad(w,b.foot)&&onRoad(w,b.marker,b.obj)&&
    !!planFormalCreekPostStations(CREEK_BAY_HYDRAULIC_MAP_VERSION,(x,y)=>inCreek(x,y)?w.grid.fieldsAt(x,y):undefined,
      (x,y)=>w.fluid.amountAt(x,y),true)&&pin.current();
}
function readWet(w:WorldSim,where:Cell){
  const n=w.fluid.amountAt(...where);
  return whole(n)&&n>0&&n<=1000&&w.fluid.kindAt(...where)===FluidKind.WATER&&!w.grid.isSolidAt(...where)?n:null;
}
function nest(w:WorldSim){
  const rock=w.grid.fieldsAt(...RACK);
  if(w.grid.objIdAt(...VALVE)!==351||w.fluid.amountAt(...VALVE)!==0||rock.obj!==351||
     rock.base!==BaseFluid.ROCK||rock.elev!==Elevation.GROUND||w.fluid.amountAt(...RACK)!==0||
     ![H,HOME,TURN,TURN_MIDDLE,TAKE].every(point=>onRoad(w,point)))return null;
  const ns:number[]=[];
  for(let y=55;y<=57;y++)for(let x=68;x<=70;x++){
    const n=readWet(w,[x,y]);if(n===null||n<280||n>650)return null;ns.push(n);
  }
  return Object.freeze(ns);
}
type NativeStage='pick'|'deposit'|'home';
const stateStage=(h:Chapter['shore']):NativeStage|null=>h===null?null:
  h.phase==='carrying'?'pick':h.phase==='deposited'?'deposit':h.phase==='home'||h.phase==='relocated'?'home':null;
type NativeCommand=CreekOrchardChapterCommand;
type Pending=Readonly<{stage:NativeStage;token:string;seatRef:string;frame:number;
  at:readonly[number,number];command:NativeCommand}>;
type Beaver={raw:SqlConnection;world:WorldSim;room:RoomRuntime;epoch:Epoch;ownerId:string;body:DynamicBody;adult:Rover;
  pending:Pending|null;flight:Readonly<{next:Cell|null;frame:number}>|null;};
const beavers=new WeakMap<WorldSim,Beaver>();
const originalStage=Object.freeze({pick:TAKE,deposit:TURN,home:HOME} as const);
const nativeName=Object.freeze({pick:'native-beaver-pick',deposit:'native-beaver-deposit',home:'native-beaver-home'} as const);
const isNative=(a:Action)=>a===nativeName.pick||a===nativeName.deposit||a===nativeName.home;
const pathPosition=(p:Pos)=>(Math.abs(p.x-65.5)<.09&&p.y>=52.41&&p.y<=53.59)||
  (Math.abs(p.y-53.5)<.09&&p.x>=65.41&&p.x<=67.59);
function realBeaver(b:Beaver):DynamicBody|null{
  const w=b.world,h=w.mobHost,r=MobHost.prototype.runtimeOf.call(h,CREEK_PROTECTED_ADULT),p=w.physics.bodies.get(CREEK_PROTECTED_ADULT);
  return Object.getPrototypeOf(w)===WorldSim.prototype&&Object.getPrototypeOf(h)===MobHost.prototype&&
    h.runtimeOf===MobHost.prototype.runtimeOf&&r===b.adult&&r?.id===CREEK_PROTECTED_ADULT&&r.def.id==='mob_beaver'&&r.alive&&
    p===b.body&&p?.id===CREEK_PROTECTED_ADULT&&p.z===0&&[p.x,p.y,r.x,r.y].every(Number.isFinite)&&
    Math.hypot(p.x-r.x,p.y-r.y)<.01?p:null;
}
const adultCutTag='nine-supply-protected-creek-adult@1';
function poseScope(j:DcosBusinessImage){
  const s=j.scope;
  return hash(adultCutTag,s.ownerId,s.worldSaveId,s.saveEpoch,s.installation,s.creekRoomId);
}
function poseShore(j:DcosBusinessImage){
  const h=j.chapterImage.state.shore;
  return h?hash(h.token,h.phase,h.frame,h.animalAt):null;
}
function poseAt(j:DcosBusinessImage,p:Pos,frame:number){
  const h=j.chapterImage.state.shore;
  // A local protected adult may be between the last durable receipt and
  // its next checkpoint. A completed or never-started route is at HOME.
  if(h!==null&&(!whole(h.frame)||h.frame>frame))return false;
  return whole(frame)&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&pathPosition(p)&&
    (h!==null&&h.phase!=='home'&&h.phase!=='relocated'||near(p,HOME,.07));
}
export function parseNineSupplyCreekAdultCut(raw:unknown,j:DcosBusinessImage,frame:number):Readonly<{x:number;y:number}>|null{
  try{
    if(typeof raw!=='string'||raw.length>512)return null;
    const a:unknown=JSON.parse(raw);
    if(!Array.isArray(a)||a.length!==6||a[0]!==adultCutTag||a[1]!==poseScope(j)||a[2]!==poseShore(j)||a[3]!==frame||
       typeof a[4]!=='number'||typeof a[5]!=='number'||JSON.stringify(a)!==raw)return null;
    const p=Object.freeze({x:a[4],y:a[5]});
    return poseAt(j,p,frame)?p:null;
  }catch{return null;}
}
export function readNineSupplyCreekAdultCut(root:NineSupplyRoot,raw:SqlConnection):string|null{
  try{
    const tx=readNineNativeTransactionActive(raw);
    if(tx!==true&&tx!==false)return null;
    const v=readNineSupplyRoot(root,raw,tx?'active':'idle'),m=v?.rooms.creek,b=m&&beavers.get(m.world),p=b&&realBeaver(b);
    if(!v||!m||!b||!p||!v.current()||b.raw!==raw||b.room!==m.room||b.epoch!==m.terrainEpochRef||
       b.ownerId!==v.ownerId||b.pending||b.flight||m.world.frame!==m.room.state.meta.tick||
       !poseAt(v.business,p,m.world.frame)||!onRoad(m.world,[Math.floor(p.x),Math.floor(p.y)])||!nest(m.world))return null;
    const s=JSON.stringify([adultCutTag,poseScope(v.business),poseShore(v.business),m.world.frame,p.x,p.y]);
    return parseNineSupplyCreekAdultCut(s,v.business,m.world.frame)&&v.current()&&readNineNativeTransactionActive(raw)===tx?s:null;
  }catch{return null;}
}
/** selected five-room original exclusively: one genuine MobHost protected adult on the original
 * dry HOME. No world action or ordinary interaction can run this branch. */
export function initializeDawnCreekOrchardSugarBeaver(root:NineSupplyRoot,raw:SqlConnection,op:'install'|'resume',saved?:string){
  if(!isNineRegionNativeRaw(raw)||readNineNativeTransactionActive(raw)!==true||
     (op!=='install'&&op!=='resume'))return false;
  const all=readNineSupplyRoot(root,raw,'active'),m=all?.rooms.creek;
  if(!all||!m||!all.current())return false;
  const v=readNineSupplyRoomRoot(root,op,m.room,m.world,raw,'active');
  if(!v||!v.current()||v.room!==m.room||v.world!==m.world||v.terrainEpochRef!==m.terrainEpochRef||
     Object.getPrototypeOf(v.world)!==WorldSim.prototype||Object.getPrototypeOf(v.world.mobHost)!==MobHost.prototype||
     v.world.roomId!==v.room.id||v.ownerId!==v.room.ownerId||v.world.worldSeed!==S.creek.seed||v.world.sizeCells!==R.width||
     v.world.physics.bodies.size!==0||v.world.playerCount!==0||v.room.members.size!==0||
     v.world.mobHost.runtimes().length!==0||beavers.has(v.world)||!nest(v.world))return false;
  const w=v.world,home=cell(HOME);
  const p=op==='resume'?parseNineSupplyCreekAdultCut(saved,v.business,w.frame):saved===undefined?home:null;
  if(!p||!poseAt(v.business,p,w.frame)||!onRoad(w,[Math.floor(p.x),Math.floor(p.y)]))return false;
  if(WorldSim.prototype.addMob.call(w,CREEK_PROTECTED_ADULT,'VALLEY',p.x,p.y,{...home,leash:4})!=='CREATED')
    throw Error('Unknown original protected adult creation');
  const body=w.physics.bodies.get(CREEK_PROTECTED_ADULT),adult=MobHost.prototype.runtimeOf.call(w.mobHost,CREEK_PROTECTED_ADULT);
  if(!body||!adult)throw Error('Original protected adult lacks its real body');
  const b:Beaver={raw,world:w,room:v.room,ownerId:v.ownerId,epoch:v.terrainEpochRef,body,adult,pending:null,flight:null};
  beavers.set(w,b);
  if(!MobHost.prototype.installCreekAdult.call(w.mobHost,p0=>{
    const f=b.flight,q=realBeaver(b);
    if(!f||!f.next||!q||w.frame!==f.frame||p0.x!==b.adult.x||p0.y!==b.adult.y)return null;
    return cell(f.next);
  })||!realBeaver(b)||body.x!==p.x||body.y!==p.y||!poseAt(v.business,body,w.frame)||!v.current()||readNineNativeTransactionActive(raw)!==true)
    throw Error('Unknown protected adult native policy mount');
  return true;
}
function originalBeaver(pin:WorkPin){
  const {view:v}=pin,b=beavers.get(v.world);
  return b&&b.raw===v.raw&&b.room===v.room&&b.epoch===v.terrainEpochRef&&b.ownerId===v.ownerId&&realBeaver(b)?b:null;
}
/** Only the real actor's synchronous original World frame can feed the mob
 * policy a waypoint. Record TAKE, TURN, HOME after actual body readback;
 * animation, timers, clicks and the cold chapter state cannot fake them. */
export function advanceDawnCreekOrchardSugarNativeFrame(root:NineSupplyRoot,raw:SqlConnection,w:WorldSim,advance:()=>boolean){
  const v=readNineSupplyRoot(root,raw,'active'),room=v?.rooms.creek.room;
  if(!v||!room||v.region!=='creek'||v.world!==w||v.room!==room||!v.current()||
     readNineNativeTransactionActive(raw)!==true)return false;
  const local=readNineSupplyRoomRoot(root,'move',room,w,raw,'active'),b=beavers.get(w),
    pin=local?.pinOwner(),before=w.frame,d=b&&realBeaver(b);
  const seat=local?.seatRef,s=v.chapterImage?.state,shore=s?.shore;
  if(!local||!local.current()||!b||!d||b.raw!==raw||b.room!==room||b.epoch!==local.terrainEpochRef||
     !pin?.current()||pin.frame!==before||!whole(before)||before===0xffffffff||!ref(seat)||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(seat)||b.flight||!nest(w))return false;
  if(b.pending)return false;
  const active=local.cut?.stage==='creek-work'&&s?.route==='ecology'&&s.water===null&&!!shore&&whole(shore.frame)&&!pin.afk;
  const dry=active?pinNineSupplyCreekEcologyMove(root,raw):null;
  let next:Cell|null=null,stage:NativeStage|null=null;
  if(dry&&shore&&shore.phase==='offered'){next=d.y<53.49?TURN:TAKE;stage='pick';}
  else if(dry&&shore&&shore.phase==='carrying'){next=TURN;stage='deposit';}
  else if(dry&&shore&&shore.phase==='deposited'){next=HOME;stage='home';}
  // A safe wet bridge crossing or temporary absence does not move, reset
  // or synthesize the protected adult's unfinished same-file route.
  else if(!active&&(!shore||shore.phase==='home'||shore.phase==='relocated')&&!near(d,HOME,.07))
    next=d.x>65.51?TURN:HOME;
  b.flight=Object.freeze({next,frame:before+1});
  let advanced=false;
  try{advanced=advance()===true;}finally{b.flight=null;}
  const after=realBeaver(b),f=w.frame;
  if(!advanced||!after||f!==before+1||room.state.meta.tick!==f||!local.moveLease()||
     readNineNativeTransactionActive(raw)!==true)return false;
  if(dry?.()&&stage&&shore&&next===originalStage[stage]&&f>shore.frame&&near(after,next,.07)&&onRoad(w,next)&&pathPosition(after)){
    let request=randomUUID();while(request===seat)request=randomUUID();
    const attemptEpoch=seat;
    b.pending=Object.freeze({stage,token:shore.token,seatRef:seat,frame:f,at:Object.freeze([after.x,after.y] as const),
      command:Object.freeze({action:nativeName[stage],ref:request,attemptEpoch})});
  }
  return true;
}
function pinBeaverCheckpoint(root:NineSupplyRoot,raw:SqlConnection,phase:'idle'|'active'){
  const v=readNineSupplyRoot(root,raw,phase);
  if(!v||!v.current()||v.region!=='creek'||v.cut?.stage!=='creek-work'||v.operation!==(phase==='idle'?'chapter-read':'chapter')||
     !isNineRegionNativeRaw(raw)||readNineNativeTransactionActive(raw)!==(phase==='active'))return null;
  const b=beavers.get(v.world),q=b?.pending,p=b&&realBeaver(b),
    h=v.chapterImage.state.shore,pin=pinDawnCreekOrchardSugarLocalAction(root,raw,phase,'creek');
  if(!b||!q||!p||!pin?.current()||pin.afk||!h||v.chapterImage.state.route!=='ecology'||
     v.chapterImage.state.water!==null||h.token!==q.token||b.raw!==raw||b.room!==v.room||b.epoch!==v.terrainEpochRef||
     b.ownerId!==v.ownerId||q.seatRef!==v.seatRef||v.world.frame!==q.frame||p.x!==q.at[0]||p.y!==q.at[1]||
     !near(p,originalStage[q.stage],.07)||!onRoad(v.world,originalStage[q.stage])||!nest(v.world)||
     (q.stage==='pick'?h.phase!=='offered':q.stage==='deposit'?h.phase!=='carrying':h.phase!=='deposited')||
     !v.current()||!pin.current())return null;
  return {v,b,q,pin};
}
/** Every command is generated from the one actual reached waypoint by the
 * server, never by a player or a generic scheduler. */
export function readDawnCreekOrchardSugarNativeBeaverCommand(root:NineSupplyRoot,raw:SqlConnection,phase:'idle'|'active'='idle'):
    Readonly<{status:'none'}>|Readonly<{status:'ready';command:NativeCommand}>|null{
  try {
    const v=readNineSupplyRoot(root,raw,phase),b=v&&beavers.get(v.world);
    if(!v||!b||!v.current()||v.region!=='creek'||v.cut?.stage!=='creek-work'||v.operation!==(phase==='active'?'chapter':'chapter-read')||!ref(v.seatRef)||
       b.raw!==raw||b.room!==v.room||b.epoch!==v.terrainEpochRef||b.ownerId!==v.ownerId||!realBeaver(b)||
       readNineNativeTransactionActive(raw)!==(phase==='active'))return null;
    if(!b.pending)return Object.freeze({status:'none' as const});
    const got=pinBeaverCheckpoint(root,raw,phase);
    return got?Object.freeze({status:'ready' as const,command:got.q.command}):null;
  }catch{return null;}
}
export function canSealDawnCreekOrchardSugarBeaver(root:NineSupplyRoot,raw:SqlConnection):boolean{
  try{
    const transaction=readNineNativeTransactionActive(raw);
    if(transaction!==true&&transaction!==false)return false;
    const v=readNineSupplyRoot(root,raw,transaction?'active':'idle'),m=v?.rooms.creek;
    const b=m&&beavers.get(m.world),p=b&&realBeaver(b);
    return !!v&&!!m&&!!b&&!!p&&b.raw===raw&&b.room===m.room&&b.ownerId===v.ownerId&&b.epoch===m.terrainEpochRef&&
      !b.pending&&!b.flight&&pathPosition(p)&&!!nest(m.world)&&v.current()&&
      readNineNativeTransactionActive(raw)===transaction;
  }catch{return false;}
}
function items(s:Chapter,item:101|106|118|151|160,qty:1|2):readonly Part[]|null{
  const out:Part[]=[];
  let left:number=qty;
  for(const l of s.lots){
    if(l.item!==item||l.remaining<1||!ref(l.ref))continue;
    if(item===151&&l.remaining!==2)continue;
    const n=Math.min(l.remaining,left);
    if(n!==1&&n!==2)return null;
    out.push(Object.freeze({lot:l.ref,count:n}));left-=n;
    if(left===0)return Object.freeze(out);
  }
  return null;
}
function batch(s:Chapter,tie:'rope'|'stone'){
  const board=items(s,151,2),other=tie==='rope'?items(s,160,1):items(s,106,2);
  return board&&other&&board.length===1&&(tie==='rope'||other.length===2)?Object.freeze([...board,...other]):null;
}
function view(pin:WorkPin):Chapter|null{
  const v=pin.view,s=v.chapterImage?.state;
  return pin.current()&&v.region==='creek'&&v.cut?.stage==='creek-work'&&s&&s.scope.ownerId===v.ownerId&&s.scope.creekRoomId===v.room.id&&
    s.scope.worldSaveId===v.worldSaveId&&s.scope.saveEpoch===v.saveEpoch&&s.scope.installation===v.installation?s:null;
}
function waterValues(pin:WorkPin,s:Chapter){
  const w=s.water,f=pin.view.world.fluid;
  if(!w||w.terrainRevision!==1)return null;
  const split=readWet(pin.view.world,CREEK_BAY_GRAYBOX.water.split.at);
  const homes=readWet(pin.view.world,CREEK_BAY_GRAYBOX.water.recipients[0]!.at),nursery=readWet(pin.view.world,N);
  if(split===null||homes===null||nursery===null||split!==w.split||homes!==w.homes||nursery!==w.nursery||
     !creekBayDownstreamInRange({split,homes,nursery})||!nest(pin.view.world))return null;
  const fluidDigest=createHash('sha256').update(packFluidAmounts(f)).digest('hex');
  return fluidDigest===w.fluidDigest&&pin.current()?{token:w.token,terrainRevision:w.terrainRevision,fluidDigest,split,homes,nursery}:null;
}
function eligible(pin:WorkPin,s:Chapter,a:Action){
  const {x,y,frame,view:v}=pin,w=v.world,f=w.fluid,seat=v.seatRef;
  if(isNative(a)||!canAttemptCreekOrchardChapterAction(s,a)||!ref(seat)||!pin.current())return false;
  switch(a){
    case 'observe-downstream':return near(pin,F,2.5)&&onRoad(w,[Math.floor(x),Math.floor(y)])&&
      (!s.intake||frame>s.intake.frame)&&readWet(w,CREEK_BAY_GRAYBOX.water.recipients[0]!.at)!==null&&readWet(w,N)!==null;
    case 'observe-intake':return near(pin,I,3)&&onRoad(w,[Math.floor(x),Math.floor(y)])&&
      (!s.downstream||frame>s.downstream.frame)&&readWet(w,I)!==null&&readWet(w,CREEK_BAY_GRAYBOX.water.split.at)!==null;
    case 'choose-repair':return near(pin,M,2.5)&&!!liveShop(pin);
    case 'choose-courier':return near(pin,P,2.5)&&onRoad(w,CREEK_POST_STATIONS.intake.marker,CREEK_POST_STATIONS.intake.obj);
    case 'choose-ecology':return near(pin,H,2.5)&&!!nest(w);
    case 'borrow-workshop-axe':return !!liveShop(pin)&&atWorkPocket(pin,CREEK_SUPPLY_BENCH.at,502)&&
      !(s.axe?.phase==='loaned'&&s.axe.seatRef===seat);
    case 'return-workshop-axe':return s.axe?.phase==='loaned'&&s.axe.seatRef===seat&&
      !!liveShop(pin)&&atWorkPocket(pin,CREEK_SUPPLY_BENCH.at,502);
    case 'gather-pine':case 'gather-stones':case 'gather-grass-west':case 'gather-grass-east':{
      const d=CREEK_SUPPLY_SITES[sourceActions[a]];
      return !!liveShop(pin)&&atWorkPocket(pin,d.at,0)&&s.lots.filter(l=>l.site===sourceActions[a]).length<d.count&&
        (a!=='gather-pine'||s.axe?.phase==='loaned'&&s.axe.seatRef===seat);
    }
    case 'craft-boards':case 'craft-rope':return !!liveShop(pin)&&atWorkPocket(pin,CREEK_SUPPLY_BENCH.at,502)&&
      !!(a==='craft-boards'?items(s,101,1):items(s,118,2));
    case 'fit-rope':case 'fit-stone':case 'release-fit':return !!liveShop(pin)&&isCreekD1BenchStand(pin,w.grid,f,R)&&
      (a==='release-fit'?!!s.fit:!!batch(s,a==='fit-rope'?'rope':'stone'));
    case 'repair-water':return !!s.fit&&frame>s.fit.frame&&isCreekD1ControlStand(pin,w.grid,f,R);
    case 'take-post':return atPost(pin,'intake');
    case 'stamp-post':return !!s.parcel&&frame>s.parcel.frame&&atPost(pin,'stamp');
    case 'receive-post':return !!s.parcel&&frame>s.parcel.frame&&atPost(pin,'receive');
    case 'courier-water':return !!s.parcel&&frame>=s.parcel.frame&&atPost(pin,'receive');
    case 'return-post':return !!s.parcel&&(s.parcel.phase==='sealed'?frame>=s.parcel.frame:frame>s.parcel.frame)&&atPost(pin,'intake');
    case 'survey-beaver':case 'offer-rack':case 'release-rack':case 'observe-beaver-relocated':{
      const b=originalBeaver(pin),body=b&&realBeaver(b),h=s.shore,at=h?.animalAt;
      if(!b||!body||b.pending||!near(body,HOME,.07)||!near(pin,H,1.2)||!nest(w)||
         !onRoad(w,[Math.floor(x),Math.floor(y)]))return false;
      if(a==='survey-beaver')return true;
      if(a==='offer-rack')return !!batch(s,'rope')&&!!h&&frame>=h.frame;
      if(a==='release-rack')return h?.phase==='offered'&&!at;
      return h?.phase==='home'&&!!at&&h.pickFrame!==null&&h.depositFrame!==null&&h.homeFrame!==null&&
        body.x===at[0]&&body.y===at[1]&&frame>=h.homeFrame;
    }
    case 'ecology-water':return !!s.shore&&frame>s.shore.frame&&near(pin,OPERATE,1.2)&&
      onRoad(w,[Math.floor(x),Math.floor(y)])&&!!nest(w);
    case 'witness-nursery':return !!s.water&&frame>s.water.frame&&near(pin,N,4)&&y>N[1]+.5&&
      onRoad(w,[Math.floor(x),Math.floor(y)])&&!!waterValues(pin,s);
  }
}
export function readDawnCreekOrchardSugarWorkOffers(root:NineSupplyRoot,raw:SqlConnection,phase:'idle'|'active'='idle'){
  try{
    const p=pinDawnCreekOrchardSugarCreekAction(root,raw,phase),s=p&&view(p);
    return p&&s&&p.current()?Object.freeze(CREEK_ORCHARD_CHAPTER_ACTIONS.filter(a=>eligible(p,s,a))):null;
  }catch{return null;}
}
function genuineDetail(pin:WorkPin,s:Chapter,a:Action,key:string):Detail|null{
  const w=pin.view.world,seatRef=pin.view.seatRef;
  if(!ref(seatRef))return null;
  if(sourceAction(a)){
    const item=CREEK_SUPPLY_SITES[sourceActions[a]].itemId;
    if(item===101)return s.axe?.phase==='loaned'&&s.axe.seatRef===seatRef?
      {kind:'source',item:101,quantity:1,toolRef:s.axe.token,loanSeatRef:seatRef}:null;
    return {kind:'source',item,quantity:1};
  }
  switch(a){
    case 'observe-downstream':case 'observe-intake':{
      const g=readCreekBayHydraulicGauges(w.fluid);
      return {kind:'sample',values:a==='observe-downstream'?[g.homes,g.nursery]:[g.inlet,g.split]};
    }
    case 'choose-repair':case 'choose-courier':case 'choose-ecology':return {kind:'choice'};
    case 'borrow-workshop-axe':return {kind:'axe-loan',seatRef,token:'creek-axe:'+key,phase:'loaned'};
    case 'return-workshop-axe':return s.axe?{kind:'axe-loan',seatRef,token:s.axe.token,phase:'returned'}:null;
    case 'craft-boards':case 'craft-rope':{
      const a1=a==='craft-boards',parts=items(s,a1?101:118,a1?1:2);
      return parts?{kind:'craft',item:a1?151:160,quantity:a1?2:1,parts}:null;
    }
    case 'fit-rope':case 'fit-stone':{
      const parts=batch(s,a==='fit-rope'?'rope':'stone');return parts?{kind:'fit',token:'d1:'+key,parts}:null;
    }
    case 'release-fit':return s.fit?{kind:'release',token:s.fit.token}:null;
    // The physical P/J/U marker pin above controls transitions of this one
    // original cargo object in a private same-file durable station slot.
    case 'take-post':return {kind:'parcel',token:'d2-formal:'+String(s.seq+1),phase:'sealed'};
    case 'stamp-post':case 'receive-post':case 'return-post':return s.parcel?{kind:'parcel',token:s.parcel.token,
      phase:a==='stamp-post'?'stamped':a==='receive-post'?'received':'returned'}:null;
    case 'survey-beaver':{
      const levels=nest(w);return levels?{kind:'survey',token:'d3:'+key,adultId:CREEK_PROTECTED_ADULT,nest:levels}:null;
    }
    case 'offer-rack':{
      const parts=batch(s,'rope');return s.shore&&parts?{kind:'rack',token:s.shore.token,parts}:null;
    }
    case 'release-rack':return s.shore?{kind:'release',token:s.shore.token}:null;
    case 'observe-beaver-relocated':{
      const h=s.shore;
      return h?.phase==='home'&&h.pickFrame!==null&&h.depositFrame!==null&&h.homeFrame!==null?
        {kind:'relocated',adultId:CREEK_PROTECTED_ADULT,token:h.token,
          pickFrame:h.pickFrame,depositFrame:h.depositFrame,homeFrame:h.homeFrame}:null;
    }
    case 'native-beaver-pick':case 'native-beaver-deposit':case 'native-beaver-home':return null;
    case 'witness-nursery':{const g=waterValues(pin,s);return g?{kind:'witness',...g}:null;}
    // Writes only after the actual solved physical image below.
    case 'repair-water':case 'courier-water':case 'ecology-water':return null;
  }
}
export function dawnCreekOrchardSugarCreekWork(raw:SqlConnection,command:CreekOrchardChapterCommand):DawnCreekOrchardSugarChapterWork{
  const c=parseCreekOrchardChapterCommand(command);
  return (root,register)=>{
    if(c&&isNative(c.action)){
      const a=pinBeaverCheckpoint(root,raw,'active'),q=a?.q;
      if(!a||!q||q.command.action!==c.action||q.command.ref!==c.ref||q.command.attemptEpoch!==c.attemptEpoch)return null;
      if(!register((r,outcome)=>{
        if(outcome==='rolled-back')return true;
        const v=readNineSupplyRoot(r,raw,'idle'),h=v?.chapterImage.state.shore,at=h?.animalAt,p=realBeaver(a.b);
        if(!v||!p||!v.current()||v.operation!=='chapter-read'||v.seatRef!==q.seatRef||v.world!==a.b.world||
           !h||h.token!==q.token||stateStage(h)!==q.stage||h.frame!==q.frame||!at||at[0]!==q.at[0]||at[1]!==q.at[1]||
           a.b.pending!==q||p.x!==q.at[0]||p.y!==q.at[1])return false;
        a.b.pending=null;return v.current();
      }))return null;
      const detail:Detail=Object.freeze({kind:'beaver-stage',adultId:CREEK_PROTECTED_ADULT,token:q.token,stage:q.stage,at:q.at});
      const again=pinBeaverCheckpoint(root,raw,'active');
      return again?.q===q?Object.freeze({frame:q.frame,visit:1,
        nativeRef:'nine-beaver:'+hash(a.v.chapterImage.state.scope,q.command,q.token,q.frame,q.at),detail}):null;
    }
    const p=c&&pinDawnCreekOrchardSugarCreekAction(root,raw,'active'),s=p&&view(p);
    if(!c||!p||!s||!eligible(p,s,c.action))return null;
    const key=hash('native-nine-creek-work@1',s.scope,p.view.seatRef,p.frame,s.seq,c.action,c.ref,c.attemptEpoch);
    const own=(detail:Detail):CreekOrchardChapterEvidence=>Object.freeze({frame:p.frame,visit:1,
      nativeRef:'nine-work:'+key,detail:Object.freeze(detail)});
    if(c.action==='repair-water'||c.action==='courier-water'||c.action==='ecology-water'){
      const route=c.action==='repair-water'?'repair':c.action==='courier-water'?'courier':'ecology';
      const token=route==='repair'?s.fit?.token:route==='courier'?s.parcel?.token:s.shore?.token;
      if(s.route!==route||!token||!p.current()||!nest(p.view.world))return null;
      const plan=prepareDawnCreekOrchardSugarWater(root,raw,route);
      if(!plan||!p.current())return null;
      if(!register((post,outcome)=>outcome==='committed'?publishDawnCreekOrchardSugarWater(post,raw,plan):rollbackDawnCreekOrchardSugarWater(post,raw,plan)))
        return null;
      if(!stageDawnCreekOrchardSugarWater(root,raw,plan)||!p.current())throw Error('Selected Creek original water staging cannot be verified');
      return own({kind:'water',token,...plan.values});
    }
    // The original intake will not accept the one irreplaceable stamped
    // cargo if its authentic U can no longer commission working first water.
    // This isolated solver preparation is read-only and grants no water.
    if(c.action==='receive-post'&&(!prepareDawnCreekOrchardSugarWater(root,raw,'courier')||!p.current()))return null;
    const d=genuineDetail(p,s,c.action,key);
    return d&&p.current()&&eligible(p,s,c.action)?own(d):null;
  };
}

/** Read-only original site hints, based on the actual validated chapter
 * ledger. Coordinates identify authored sites, not a guaranteed offer. */
export function projectDcosCreekGuide(s:Chapter):readonly string[]{
  const at=([x,y]:Cell)=>'（'+x+'，'+y+'）',bench=CREEK_SUPPLY_BENCH.at;
  if(s.completed)return Object.freeze(['本人苗圃见证已经入卷；南崖候查原出入口。']);
  if(!s.downstream||!s.intake)return Object.freeze([
    ...(!s.downstream?['到下游 F '+at(F)+'附近原干路观察。']:[]),
    ...(!s.intake?['到引水口 I '+at(I)+'附近原干路观察。']:[]),
  ]);
  if(!s.route)return Object.freeze([
    '两处原观察已入卷。三路只选其一：修水 M '+at(M)+'；邮班 P '+at(P)+'；河狸护岸 H '+at(H)+'。']);
  const loan=s.axe?.phase==='loaned'?['原工作斧若仍由当前本人借持，可回工作台'+at(bench)+'归还。']:[];
  if(s.water)return Object.freeze(['首水已记录；从苗圃 N '+at(N)+'南侧原干路亲看水。',...loan]);
  if(s.route==='courier'){
    const next=s.parcel?.phase==='sealed'?['沿原邮路去盖章点'+at(CREEK_POST_STATIONS.stamp.foot)+'；亦可在取件处撤回。']:
      s.parcel?.phase==='stamped'?['到实收站'+at(CREEK_POST_STATIONS.receive.foot)+'交托同一实件；若撤回仍回取件处。']:
      s.parcel?.phase==='received'?['到实收站'+at(CREEK_POST_STATIONS.receive.foot)+'完成原首水操作。']:
      s.parcel?.phase==='returned'?['原件已经撤回。']:['到取件站'+at(CREEK_POST_STATIONS.intake.foot)+'取唯一原件。'];
    return Object.freeze(next);
  }
  if(s.route==='repair'&&s.fit)return Object.freeze([
    '已登记原装配；到水控'+at(CREEK_D1_STATIONS.control)+'实操，若撤回则回装配台'+at(CREEK_D1_STATIONS.bench)+'。',...loan]);
  if(s.route==='ecology'&&s.shore&&s.shore.phase!=='surveyed'&&s.shore.phase!=='withdrawn'){
    const ph=s.shore.phase;
    return Object.freeze([ph==='relocated'?'到原控制点'+at(OPERATE)+'实操首水。':
      ph==='home'?'到 H '+at(H)+'亲看已归位的原河狸。':
      '原护岸已放入材料：在干路原地等候或行走，让真实河狸完成取件、交托及归巢。',...loan]);
  }
  const lines:string[]=[];
  if(s.route==='ecology'&&(!s.shore||s.shore.phase==='withdrawn'))lines.push('到 H '+at(H)+'亲查原护岸。');
  if(s.route==='repair'&&(batch(s,'rope')||batch(s,'stone')))lines.push('原同批配料已齐；到装配台'+at(CREEK_D1_STATIONS.bench)+'选实装。');
  if(s.route==='ecology'&&s.shore?.phase==='surveyed'&&batch(s,'rope'))lines.push('原同批绳料已齐；到 H '+at(H)+'放入原护岸架。');
  if(!items(s,151,2))lines.push('木板：工作台'+at(bench)+'借原斧，去松木口'+at(CREEK_SUPPLY_SITES.pine.at)+'取得原木，再回台制作。');
  if(s.route==='ecology'||!items(s,106,2))if(!items(s,160,1))lines.push('绳：去两处原草口'+at(CREEK_SUPPLY_SITES.grassWest.at)+'、'+at(CREEK_SUPPLY_SITES.grassEast.at)+'，回台'+at(bench)+'制作。');
  if(s.route==='repair'&&!items(s,106,2)&&!items(s,160,1))lines.push('也可走石扣配料：原石口'+at(CREEK_SUPPLY_SITES.stones.at)+'。');
  return Object.freeze([...lines,...loan]);
}

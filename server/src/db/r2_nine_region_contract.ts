/** One selected nine-region edition; old independent proofs are not accepted here. */
import type {DynamicBody} from '../../../shared/types/physics.ts';
import type {RoomRuntime} from '../net/room.ts';
import type {WorldSim} from '../sim/world_sim.ts';
import type {SqlConnection,SqliteDb} from './driver.sqlite.ts';

export const NINE_FORMAT='r2-nine-region-mainline-v1' as const;
export const NINE_EDITION='nine-region-same-file@1' as const;
export const NINE_FILE_BASENAME='r2-nine-region-mainline.sqlite' as const;
export const NINE_LANDS=Object.freeze(['dawn','creek','orchard','wind','kiln','salt','sugar','cloud','archive'] as const);
export const NINE_LOCATIONS=Object.freeze([...NINE_LANDS,'ferry','wind-bridge','salt-bridge'] as const);
export const NINE_LANES=Object.freeze(['supply','wind-cloud','night-salt-archive'] as const);
export const NINE_LEGS=Object.freeze([
  'west-out','west-back','orchard-out','orchard-back','wind-out','wind-back','kiln-out','kiln-back','archive-out','archive-back',
  'board-k','land-north','board-north','land-k',
  'wind-bridge-from-w8','wind-bridge-to-cloud','wind-bridge-from-cloud','wind-bridge-to-w8',
  'salt-bridge-from-k8','salt-bridge-to-t1','salt-bridge-from-t1','salt-bridge-to-k8',
] as const);
export type NineLand=typeof NINE_LANDS[number];
export type NineLocation=typeof NINE_LOCATIONS[number];
export type NineLane=typeof NINE_LANES[number];
export type NineLegId=typeof NINE_LEGS[number];
export type NineScalar=string|number|boolean|null;
export type NineArgs=Readonly<Record<string,NineScalar>>;
export type NineCommand=Readonly<{ref:string;op:string;args:NineArgs}>;
export type NineOffer=Readonly<{op:string;args:NineArgs}>;
export type NineScope=Readonly<{ownerId:string;worldSaveId:string;saveEpoch:string;installation:string;
  bindingDigest:string;scope:string;roomIds:Readonly<Record<NineLocation,string>>}>;
export type NineCheckpoint=Readonly<{region:NineLocation;visit:number;writerGeneration:number;
  inboundSeam:NineLegId|'dawn-start';inboundRef:string|null;checkpoint:string;bodyRef:string}>;
export type NineLeg=Readonly<{id:NineLegId;from:NineLocation;to:NineLocation;checkpoint:string}>;
export type NineFoot=Readonly<{x:number;y:number;z:number}>;
export type NineReceiptData=Readonly<{kind:string;witness:NineArgs}>;
export type NineReceipt=NineCommand&Readonly<{at:NineCheckpoint;target:NineCheckpoint|null;frame:number;tick:number;seatRef:string|null;attemptEpoch:string|null;
  targetFrame:number|null;targetTick:number|null;terrainEpochRef:string;targetTerrainEpochRef:string|null;foot:NineFoot;targetFoot:NineFoot|null;lane:NineLane|'world';data:NineReceiptData;
  /* Per-lane same-transaction transfer evidence, not an independently payable receipt. */
  crossing:Readonly<Partial<Record<NineLane,NineReceiptData>>>|null}>;
export type NineNativeRoom=Readonly<{room:RoomRuntime;world:WorldSim;terrainEpochRef:string}>;
export type NineBodyPin=Readonly<{body:DynamicBody;bodyRef:string;foot:NineFoot;frame:number;tick:number;terrainEpochRef:string;current():boolean}>;
export type NineRoomLifecycleView=NineScope&Readonly<{
  room:RoomRuntime;world:WorldSim;rooms:Readonly<Record<NineLocation,NineNativeRoom>>;
  region:NineLocation;nowMs:number;raw:SqlConnection;db:SqliteDb;terrainEpochRef:string;phase:'idle'|'active';
  current():boolean;mutationCurrent():boolean;ambientCurrent():boolean;
}>;
export type NineRootView=NineRoomLifecycleView&NineCheckpoint&Readonly<{
  operation:'install'|'resume'|'move'|'cross'|'chapter'|'chapter-read'|'capture'|'pin';
  body:DynamicBody;foot:NineFoot;frame:number;tick:number;seatRef:string|null;attemptEpoch:string|null;
  history:readonly NineReceipt[];
  pinOwner():NineBodyPin|null;
  publishBag(before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>):boolean;
  withChapterTerrainStage<T>(work:()=>T):T;
}>;
export type NineNativeStage=Readonly<{commit():boolean;rollback():boolean}>;
export type NinePrepared=Readonly<{next:string;receipt:NineReceiptData;
  commit(after:NineRootView):boolean;rollback(before:NineRootView|null):boolean}>;
export type NineCrossStage=NineNativeStage&Readonly<{landed:NineBodyPin}>;
export type NineMoveStage=NineNativeStage&Readonly<{moved:NineBodyPin}>;
export type NineWorldHost=Readonly<{
  rooms:Readonly<Record<NineLocation,NineNativeRoom>>;
  install(at:NineCheckpoint,beforeJoin:()=>boolean):boolean;
  resume(at:NineCheckpoint,cut:string,beforeJoin:()=>boolean):boolean;
  capture(at:NineCheckpoint):string|null;
  validateCut(at:NineCheckpoint,cut:string):boolean;
  validateHotCut(at:NineCheckpoint,cut:string):boolean;
  pin(at:NineCheckpoint):NineBodyPin|null;
  leg(view:NineRootView,id:NineLegId):NineLeg|null;
  /** Null is a clean refusal before effects; uncertain native mutations throw. */
  stageMove(view:NineRootView,x:number,y:number):NineMoveStage|null;
  stageCross(view:NineRootView,leg:NineLeg,at:NineCheckpoint):NineCrossStage|null;
  publishBag(view:NineRootView,before:ReadonlyMap<number,number>,next:ReadonlyMap<number,number>):boolean;
  withChapterTerrainStage<T>(view:NineRootView,work:()=>T):T;
  presentGround?(view:NineRootView,x:number,y:number):'.'|'X'|'~'|'#'|'?';
  hold():void;
}>;
export type NineWorldFactory=(scope:NineScope,db:SqliteDb,raw:SqlConnection,
  section:(lane:NineLane)=>string|null)=>NineWorldHost|null;
export type NineLanePort=Readonly<{
  lane:NineLane;
  declarations?:readonly Readonly<{name:string;sql:string}>[];
  initial(scope:NineScope,rooms:Readonly<Record<NineLocation,NineNativeRoom>>):string;
  validate(section:string,scope:NineScope):boolean;
  installRoom?(view:NineRoomLifecycleView,section:string):boolean;
  resumeRoom?(view:NineRoomLifecycleView,section:string):boolean;
  /** Optional live record only; do not terminalize an active native actor. */
  checkpointRoom?(view:NineRoomLifecycleView,section:string):boolean;
  /** Terminal cut only, after the verified external drain. */
  captureRoom?(view:NineRoomLifecycleView,section:string):boolean;
  /** Pure preflight; false may not conceal native changes. */
  beforeStep?(view:NineRootView,section:string):boolean;
  /** Null means no lasting lane effect or actual frame. Throw on uncertainty,
     including an exception before a native settlement handle is returned. */
  aroundStep?(view:NineRootView,section:string,advance:()=>NineMoveStage|null):NineMoveStage|null;
  validateWorld?(view:NineRootView,section:string):boolean;
  capture?(view:NineRootView,section:string):NinePrepared|null;
  offers(view:NineRootView,section:string):readonly NineOffer[];
  guide?(view:NineRootView,section:string):readonly string[];
  /** Null is a clean rejection before effects. Any staged mutation must return
     a settlement handle or throw; do not turn a partial native failure into null. */
  prepare(view:NineRootView,section:string,command:NineCommand):NinePrepared|null;
  allowCross?(view:NineRootView,section:string,leg:NineLeg):boolean;
  /* undefined: valid no-op outside the lane, null: clean deny. Neither may
     conceal a lane mutation. Throw on any uncertain effect before settlement. */
  prepareCross?(from:NineRootView,to:NineRootView,section:string,leg:NineLeg,draft:NineReceipt):NinePrepared|undefined|null;
  prepareStep?(from:NineRootView,to:NineRootView,section:string,draft:NineReceipt):NinePrepared|undefined|null;
}>;
export type NineTerminalReceipt=Readonly<{format:typeof NINE_FORMAT;worldSaveId:string;saveEpoch:string;
  installation:string;physicalDigest:string;terminalChecksum:string;visit:number;writerGeneration:number;
  region:NineLocation;frames:Readonly<Record<NineLocation,number>>}>;

export const nineCounter=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
export const nineText=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v);
export const nineRef=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export const nineDigest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
export const nineLocation=(x:unknown):x is NineLocation=>NINE_LOCATIONS.some(r=>r===x);
export const nineLegId=(x:unknown):x is NineLegId=>NINE_LEGS.some(r=>r===x);
export const nineLane=(x:unknown):x is NineLane=>NINE_LANES.some(r=>r===x);
export const nineObject=(v:unknown):v is Record<string,unknown>=>{
  if(!v||typeof v!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(v)))return false;
  const d=Object.getOwnPropertyDescriptors(v);
  return Reflect.ownKeys(d).every(k=>typeof k==='string'&&Object.hasOwn(d[k],'value')&&d[k].enumerable===true&&
    !['__proto__','prototype','constructor'].includes(k));
};
export const nineExact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>
  nineObject(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));

export function parseNineArgs(value:unknown):NineArgs|null{
  if(!nineObject(value))return null;
  const ks=Object.keys(value).sort(),out:Record<string,NineScalar>=Object.create(null);
  if(ks.length>40)return null;
  for(const k of ks){
    const v=value[k];
    if(!nineText(k)||!(v===null||typeof v==='boolean'||(typeof v==='string'&&v.length<=4096)||
      (typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=Number.MAX_SAFE_INTEGER&&!Object.is(v,-0))))return null;
    out[k]=v;
  }
  return Object.freeze(out);
}
export function parseNineCommand(value:unknown):NineCommand|null{
  if(!nineExact(value,['ref','op','args'])||!nineRef(value.ref)||!nineText(value.op))return null;
  const args=parseNineArgs(value.args);
  return args?Object.freeze({ref:value.ref,op:value.op,args}):null;
}
export function parseNineOffer(value:unknown):NineOffer|null{
  if(!nineExact(value,['op','args'])||!nineText(value.op))return null;
  const args=parseNineArgs(value.args);
  return args?Object.freeze({op:value.op,args}):null;
}
export function parseNineReceiptData(value:unknown):NineReceiptData|null{
  if(!nineExact(value,['kind','witness'])||!nineText(value.kind))return null;
  const witness=parseNineArgs(value.witness);
  return witness?Object.freeze({kind:value.kind,witness}):null;
}
export function parseNineCheckpoint(v:unknown):NineCheckpoint|null{
  if(!nineExact(v,['region','visit','writerGeneration','inboundSeam','inboundRef','checkpoint','bodyRef'])||
    !nineLocation(v.region)||!nineCounter(v.visit)||!nineCounter(v.writerGeneration)||v.writerGeneration<v.visit||
    !nineText(v.checkpoint)||!nineRef(v.bodyRef))return null;
  if(v.visit===0){
    if(v.inboundSeam!=='dawn-start'||v.inboundRef!==null||v.region!=='dawn'||v.checkpoint!=='dawn-start')return null;
  }else if(!nineLegId(v.inboundSeam)||!nineRef(v.inboundRef))return null;
  return Object.freeze({region:v.region,visit:v.visit,writerGeneration:v.writerGeneration,
    inboundSeam:v.inboundSeam as NineCheckpoint['inboundSeam'],inboundRef:v.inboundRef as string|null,checkpoint:v.checkpoint,bodyRef:v.bodyRef});
}
export function parseNineTerminalReceipt(v:unknown):NineTerminalReceipt|null{
  if(!nineExact(v,['format','worldSaveId','saveEpoch','installation','physicalDigest','terminalChecksum','visit','writerGeneration','region','frames'])||
    v.format!==NINE_FORMAT||!nineText(v.worldSaveId)||!nineText(v.saveEpoch)||!nineRef(v.installation)||
    !nineDigest(v.physicalDigest)||!nineDigest(v.terminalChecksum)||!nineCounter(v.visit)||!nineCounter(v.writerGeneration)||
    v.writerGeneration<v.visit||!nineLocation(v.region)||!nineExact(v.frames,NINE_LOCATIONS)||!NINE_LOCATIONS.every(r=>nineCounter((v.frames as Record<string,unknown>)[r])))return null;
  const frames=Object.freeze(Object.fromEntries(NINE_LOCATIONS.map(r=>[r,(v.frames as Record<string,unknown>)[r]]))) as Readonly<Record<NineLocation,number>>;
  return Object.freeze({format:NINE_FORMAT,worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch,installation:v.installation,
    physicalDigest:v.physicalDigest,terminalChecksum:v.terminalChecksum,visit:v.visit,writerGeneration:v.writerGeneration,region:v.region,frames});
}

/** A privately staged, loaded Orchard shaft. It never crafts or moves grain. */
import type { MILL_RACES } from '../world/chapters/orchard_valley_scene.ts';

export const ORCHARD_LOADED_SHAFT='orchard-loaded-shaft@1';
type Side=keyof typeof MILL_RACES;
type Unit=Readonly<{issue:number;ordinal:1|2;pickupRequest:string;plant:number;visit:number}>;
export type OrchardShaftLoad=Readonly<{
  actorId:string;visit:number;side:Side;reservationRequest:string;units:readonly [Unit,Unit];
}>;
type Pulse=Readonly<{flow:number;drop:number;frame:number}>;
export type OrchardShaftWork=Readonly<{
  side:Side;frame:number;waterMoved:number;drop:number;
  hydraulicWork:number;grainWork:number;bearingLoss:number;dissipated:number;
  shaftFrom:number;shaftTo:number;sector:number;revolution:boolean;fed:2;
}>;
type Outcome='committed'|'rolled-back'|'unknown';
export type OrchardShaftBinding=Readonly<{
  load:OrchardShaftLoad;
  sameActiveRoot():boolean;
  sameLiveOperator():boolean;
}>;
export type OrchardShaftColdPaid=Readonly<{
  side:Side; j:string; frame:number; units:string; from:number; to:number;
}>;
export type OrchardShaftColdOperation='capture'|'resume';
export interface OrchardShaftColdAuthority {
  readonly mode:'fresh'|'reopen';
  readonly ownerId:string;
  readonly visit:2;
  /** The actual paid writer exposes this only while assembling or checking
   * its own authenticated closed cut from the real native scale rows. */
  paid(root:object,operation:OrchardShaftColdOperation):readonly OrchardShaftColdPaid[]|null;
}
export interface OrchardShaftAuthority {
  readonly version:typeof ORCHARD_LOADED_SHAFT;
  readonly privateCold?:OrchardShaftColdAuthority;
  /** Must use the original active owner root and its live in-station load,
   * never a request payload or the previous diagnostic brake receipt. */
  readLoadedRoot(root:object,side:Side):OrchardShaftBinding|null;
  /** The caller owns the outer commit proof and shared save pause. An idle
   * connection or moved shaft draft alone is not a confirmed settlement. */
  readOwnedOutcome(root:object,load:OrchardShaftLoad,work:OrchardShaftWork):Outcome;
}
type Drive=Readonly<{
  current(side:Side):boolean;
  frame():number;
  pulse(side:Side):Pulse|null;
}>;
type Hopper=Readonly<{root:object;side:Side;binding:OrchardShaftBinding;frame:number}>;
type Pending=Readonly<{root:object;binding:OrchardShaftBinding;hopper:Hopper;
  work:OrchardShaftWork;stillMounted:()=>boolean}>;
const sectors=16;
const drag={west:8,east:11} as const;
const grainResistance=7;
const toothEntry=12;
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const int=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const originalUnit=(u:Unit,visit:number)=>!!u&&Object.isFrozen(u)&&int(u.issue,3)&&int(u.plant,1)&&
  u.plant<u.issue&&(u.ordinal===1||u.ordinal===2)&&key(u.pickupRequest)&&u.visit===visit;
function validLoad(load:OrchardShaftLoad|null,side:Side):load is OrchardShaftLoad{
  if(!load||!Object.isFrozen(load)||load.side!==side||!key(load.actorId)||!key(load.reservationRequest)||
     !int(load.visit,2)||!Array.isArray(load.units)||!Object.isFrozen(load.units)||load.units.length!==2)return false;
  const [a,b]=load.units;
  return originalUnit(a,load.visit)&&originalUnit(b,load.visit)&&
    (a.issue===b.issue?(a.ordinal===1&&b.ordinal===2&&a.plant===b.plant&&a.pickupRequest===b.pickupRequest):
      a.issue<b.issue&&a.plant!==b.plant&&a.pickupRequest!==b.pickupRequest);
}

/** One conservative candidate tuning, independent of the old test brake.
 * Work is fresh water × head. The bearing and the two grains resist each
 * sector. Unused energy is dissipated; shaft position is not stored power. */
function travel(side:Side,pulse:Pulse,from:number):OrchardShaftWork|null{
  const {flow,drop,frame}=pulse;
  if(!int(flow,1)||drop!==1||!int(frame)||!int(from)||from>Number.MAX_SAFE_INTEGER-sectors)return null;
  const hydraulicWork=flow*drop;
  let steps=0,grainWork=0,bearingLoss=0;
  for(;steps<sectors;steps++){
    const phase=(from+steps)%sectors;
    const burr=2*grainResistance+(phase%4===0?toothEntry:0);
    if(grainWork+bearingLoss+burr+drag[side]>hydraulicWork)break;
    grainWork+=burr;
    bearingLoss+=drag[side];
  }
  if(steps===0)return null;
  const to=from+steps;
  return Object.freeze({side,frame,waterMoved:flow,drop,hydraulicWork,grainWork,bearingLoss,
    dissipated:hydraulicWork-grainWork-bearingLoss,shaftFrom:from,shaftTo:to,sector:to%sectors,
    revolution:steps===sectors,fed:2});
}

/** Called only with the pulse of the same mounted native race, never a brake row. */
export function bindOrchardLoadedShaft(authority:OrchardShaftAuthority,drive:Drive){
  if(authority.version!==ORCHARD_LOADED_SHAFT)throw Error('Unknown Orchard loaded-shaft profile');
  const location:Record<Side,number>={west:0,east:0};
  const cold=authority.privateCold;
  let coldReady=cold?.mode!=='reopen';
  let busy=false,pending:Pending|undefined,hopper:Hopper|undefined;
  const filledOrders=new Set<string>(),processedUnits=new Set<string>();
  const orderKey=(load:OrchardShaftLoad)=>JSON.stringify([load.actorId,load.visit,load.side,load.reservationRequest]);
  const unitKey=(load:OrchardShaftLoad,u:Unit)=>JSON.stringify([load.actorId,u.visit,u.issue,u.ordinal,u.pickupRequest,u.plant]);
  const blocked=()=>busy||pending!==undefined||hopper!==undefined;
  function stage(root:object,side:Side){
    if(!coldReady||blocked()||(side!=='west'&&side!=='east'))return null;
    busy=true;
    let unsafeWater=false;
    try{
      const binding=authority.readLoadedRoot(root,side);
      const from=location[side],frame=drive.frame(),load=binding?.load??null;
      if(!binding||!validLoad(load,side)||filledOrders.has(orderKey(load))||
         load.units.some(u=>processedUnits.has(unitKey(load,u)))||!drive.current(side)||
         !int(from)||from>Number.MAX_SAFE_INTEGER-sectors||!int(frame))return null;
      const stillMounted=()=>drive.frame()===frame&&drive.current(side)&&location[side]===from&&
        binding.sameLiveOperator();
      if(!binding.sameActiveRoot()||!stillMounted())return null;
      // This physical mill now holds the exact two units for this work root.
      // Until the owner confirms the asset commit it is a staged, locked hopper.
      const charged=Object.freeze({root,side,binding,frame});
      hopper=charged;
      // The old race owns the closed lift, actual scheduler and restoration.
      unsafeWater=true;
      const pulse=drive.pulse(side);
      unsafeWater=false;
      if(!pulse||pulse.frame!==frame)return null;
      const work=travel(side,pulse,from);
      if(!work||!binding.sameActiveRoot()||!stillMounted()||hopper!==charged)return null;
      pending={root,binding,hopper:charged,work,stillMounted};
      return work;
    }finally{
      if(!pending&&!unsafeWater&&hopper?.root===root)hopper=undefined;
      busy=false;
    }
  }
  /** The future durable writer rechecks this exact completed load inside its
   * original SQL root, before accepting any item/scale output. */
  function recheckPrepared(root:object,work:OrchardShaftWork){
    const p=pending;
    return !busy&&!!p&&p.root===root&&p.work===work&&hopper===p.hopper&&work.revolution&&
      p.binding.sameActiveRoot()&&p.stillMounted();
  }
  function finish(root:object){
    const p=pending;
    if(busy||!p||p.root!==root)return null;
    busy=true;
    try{
      const {load}=p.binding;
      const outcome=authority.readOwnedOutcome(root,load,p.work);
      if(outcome==='rolled-back'){
        hopper=undefined;
        pending=undefined;
        return Object.freeze({status:'shaft-work-rolled-back' as const});
      }
      // Unknown leaves the same staged proof in place; never rerun the pulse.
      // Only the same world, same device and initial shaft may publish it.
      if(outcome!=='committed')return null;
      // A historical commit may be read by its owner, but never replay it or
      // publish mechanical state onto a replacement operator or station.
      if(hopper!==p.hopper||!p.stillMounted())return Object.freeze({status:'shaft-work-committed-unpublished' as const});
      location[p.work.side]=p.work.shaftTo;
      if(p.work.revolution){
        filledOrders.add(orderKey(load));
        for(const unit of load.units)processedUnits.add(unitKey(load,unit));
      }
      hopper=undefined;
      pending=undefined;
      return Object.freeze({status:'shaft-work-published' as const,work:p.work});
    }finally{busy=false;}
  }
  /** Restore mechanical terminal state only. The original load, result and
   * live operator guards are never recreated from this historical image. */
  function coldState(root:object,operation:OrchardShaftColdOperation){
    const paid=cold?.paid(root,operation),frame=drive.frame();
    if(!cold||!paid||!key(cold.ownerId)||cold.visit!==2||paid.length>256||!int(frame)||
        blocked()||!drive.current('west')||!drive.current('east'))return null;
    const wanted={west:0,east:0},orders=new Set<string>(),units=new Set<string>();
    let last=-1;
    for(const row of paid){
      if((row.side!=='west'&&row.side!=='east')||!key(row.j)||!int(row.frame)||row.frame<=last||row.frame>frame||
          !int(row.from)||!int(row.to)||row.from!==wanted[row.side]||row.to!==row.from+sectors)return null;
      const order=JSON.stringify([cold.ownerId,cold.visit,row.side,row.j]);
      if(orders.has(order))return null;
      orders.add(order);
      const parsed:unknown=JSON.parse(row.units);
      if(!Array.isArray(parsed)||parsed.length!==2||JSON.stringify(parsed)!==row.units)return null;
      const pair:Unit[]=[];
      for(const v of parsed){
        if(!Array.isArray(v)||v.length!==5)return null;
        const [issue,ordinal,pickupRequest,plant,visit]=v as unknown[];
        if(!int(issue,3)||!int(plant,1)||plant>=issue||(ordinal!==1&&ordinal!==2)||
            !key(pickupRequest)||visit!==cold.visit)return null;
        const unit=JSON.stringify([cold.ownerId,cold.visit,issue,ordinal,pickupRequest,plant]);
        if(units.has(unit))return null;
        units.add(unit);
        pair.push(Object.freeze({issue,ordinal,pickupRequest,plant,visit}));
      }
      const load=Object.freeze({actorId:cold.ownerId,visit:cold.visit,side:row.side,reservationRequest:row.j,
        units:Object.freeze([pair[0]!,pair[1]!] as const)});
      if(!validLoad(load,row.side))return null;
      last=row.frame;
      wanted[row.side]=row.to;
    }
    const image=(states:Readonly<Record<Side,number>>,a:Set<string>,b:Set<string>)=>
      JSON.stringify(['orchard-loaded-shaft-cut@1',frame,states.west,states.east,[...a].sort(),[...b].sort()]);
    const encoded=image(wanted,orders,units);
    const unchanged=()=>!blocked()&&drive.frame()===frame&&drive.current('west')&&drive.current('east')&&
      cold.paid(root,operation)===paid;
    return unchanged()?{image:encoded,actual:()=>image(location,filledOrders,processedUnits),wanted,orders,units,unchanged}:null;
  }
  const privateCold=cold===undefined?undefined:Object.freeze({
    captureInOwnerRoot(root:object){
      try{
        const state=coldReady?coldState(root,'capture'):null;
        return state&&state.actual()===state.image&&state.unchanged()?state.image:null;
      }catch{return null;}
    },
    resumeInOwnerRoot(root:object,image:unknown){
      try{
        if(coldReady||location.west!==0||location.east!==0||filledOrders.size||processedUnits.size)return false;
        const state=coldState(root,'resume');
        if(!state||state.image!==image||!state.unchanged())return false;
        location.west=state.wanted.west;location.east=state.wanted.east;
        for(const order of state.orders)filledOrders.add(order);
        for(const unit of state.units)processedUnits.add(unit);
        if(state.actual()!==image||!state.unchanged())return false;
        coldReady=true;
        return true;
      }catch{return false;}
    },
  });
  return Object.freeze({blocked,stage,recheckPrepared,finish,...(privateCold===undefined?{}:{privateCold})});
}

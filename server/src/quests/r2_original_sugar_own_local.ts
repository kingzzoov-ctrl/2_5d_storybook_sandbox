/** Deterministic personal Sugar Tide custody grammar. No raw handle, map,
 * account, host clock or actual material authority is created here. */
export const SUGAR_LOCAL_PUBLIC=Object.freeze([
  'read-low-marker','read-low-gauge','read-north-gauge','file-survey',
  'gather-nw','gather-sw','gather-ne','gather-se','mill','bake',
  'choose-north','choose-south','park','retrieve','sign-dry','withdraw-sign','receive',
] as const);
export type SugarLocalPublicAction=typeof SUGAR_LOCAL_PUBLIC[number];
export type SugarLocalAction=SugarLocalPublicAction|'native-wet'|'native-expired';
export type SugarSlot='north'|'south'|'receiving';
export type SugarRoute=Exclude<SugarSlot,'receiving'>;
export type SugarGrain='gather-nw'|'gather-sw'|'gather-ne'|'gather-se';
export type SugarLocalScope=Readonly<{worldSaveId:string;saveEpoch:string;ownerId:string;
  installation:string;roomId:string;terrainEpochRef:string}>;
export type SugarLocalCommand=Readonly<{action:SugarLocalAction;ref:string;attemptEpoch:string}>;
export type SugarCondition=Readonly<{frame:number;spent:number;wet:boolean}>;
export const SUGAR_FRESH_UNITS=15360;
export const SUGAR_MAX_EVENTS=192;
export type SugarOwnDetail=
  |Readonly<{kind:'site'}>
  |Readonly<{kind:'gauge';fixtureRef:string;amount:180|260}>
  |Readonly<{kind:'grain';grain:SugarGrain}>
  |Readonly<{kind:'mill';grains:readonly[string,string]}>
  |Readonly<{kind:'bake';flour:readonly[string,string];duty:string}>
  |Readonly<{kind:'custody';route:SugarRoute;lot:string;slot:SugarSlot;travel:boolean;duty:string|null}>
  |Readonly<{kind:'exposure';lot:string}>;
export type SugarOwnEvidence=Readonly<{frame:number;nativeRef:string;condition:SugarCondition|null;detail:SugarOwnDetail}>;
export type SugarOwnReceipt=Readonly<{seq:number;command:SugarLocalCommand;evidence:SugarOwnEvidence}>;
type Gauge=Readonly<{ref:string;frame:number;fixtureRef:string;amount:180|260}>;
type Grain=Readonly<{at:SugarGrain;ref:string}>;
type Flour=Readonly<{ref:string;grains:readonly[string,string]}>;
export type SugarOwnState=Readonly<{
  scope:SugarLocalScope;seq:number;frame:number;lowMarker:string|null;low:Gauge|null;north:Gauge|null;survey:string|null;
  grains:readonly Grain[];flour:readonly Flour[];lot:string|null;held:'empty'|'bag'|SugarSlot;
  route:SugarRoute|null;chose:string|null;parked:string|null;retrieved:string|null;signed:string|null;
  received:string|null;condition:SugarCondition|null;
}>;
export const sugarId=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,183}$/.exec(x)?.[0]===x;
export const sugarUuid=(x:unknown):x is string=>typeof x==='string'&&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.exec(x)?.[0]===x;
export const sugarHash=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.exec(x)?.[0]===x;
export const sugarFrame=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=0xffffffff&&!Object.is(x,-0);
function exact(x:unknown,k:readonly string[]):x is Record<string,unknown>{
  return !!x&&typeof x==='object'&&!Array.isArray(x)&&
    (Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null)&&
    Reflect.ownKeys(x).length===k.length&&k.every(y=>Object.hasOwn(Object.getOwnPropertyDescriptor(x,y)??{},'value'));
}
export const isSugarLocalPublicAction=(x:unknown):x is SugarLocalPublicAction=>
  typeof x==='string'&&SUGAR_LOCAL_PUBLIC.some(a=>a===x);
export const isSugarLocalExposureAction=(x:unknown):x is 'native-wet'|'native-expired'=>x==='native-wet'||x==='native-expired';
export const sugarGrain=(x:unknown):x is SugarGrain=>x==='gather-nw'||x==='gather-sw'||x==='gather-ne'||x==='gather-se';
export const SUGAR_GRAIN_ACTIONS=Object.freeze(['gather-nw','gather-sw','gather-ne','gather-se'] as const);
export function sugarGrainIndex(v:SugarGrain):0|1|2|3{return SUGAR_GRAIN_ACTIONS.indexOf(v) as 0|1|2|3;}
const sugarRoute=(x:unknown):x is SugarRoute=>x==='north'||x==='south';
export function parseSugarLocalScope(x:unknown):SugarLocalScope|null{
  try{
    if(!exact(x,['worldSaveId','saveEpoch','ownerId','installation','roomId','terrainEpochRef'])||
       !sugarId(x.worldSaveId)||!sugarId(x.saveEpoch)||!sugarId(x.ownerId)||!sugarUuid(x.installation)||
       !sugarId(x.roomId)||!x.roomId.startsWith('r2:sugar-own-local:')||!sugarHash(x.terrainEpochRef))return null;
    return Object.freeze({worldSaveId:x.worldSaveId,saveEpoch:x.saveEpoch,ownerId:x.ownerId,installation:x.installation,
      roomId:x.roomId,terrainEpochRef:x.terrainEpochRef});
  }catch{return null;}
}
export function parseSugarLocalCommand(x:unknown):SugarLocalCommand|null{
  try{
    if(!exact(x,['action','ref','attemptEpoch'])||!(isSugarLocalPublicAction(x.action)||isSugarLocalExposureAction(x.action))||
       !sugarUuid(x.ref)||!sugarUuid(x.attemptEpoch)||x.ref===x.attemptEpoch)return null;
    return Object.freeze({action:x.action,ref:x.ref,attemptEpoch:x.attemptEpoch});
  }catch{return null;}
}
export function parseSugarCondition(x:unknown):SugarCondition|null{
  try{return exact(x,['frame','spent','wet'])&&sugarFrame(x.frame)&&sugarFrame(x.spent)&&x.spent<=SUGAR_FRESH_UNITS&&
    typeof x.wet==='boolean'?Object.freeze({frame:x.frame,spent:x.spent,wet:x.wet}):null;}
  catch{return null;}
}
const pair=(x:unknown):readonly[string,string]|null=>Array.isArray(x)&&Object.getPrototypeOf(x)===Array.prototype&&
  Reflect.ownKeys(x).length===3&&x.length===2&&sugarUuid(x[0])&&sugarUuid(x[1])&&x[0]!==x[1]?
    Object.freeze([x[0],x[1]] as const):null;
function detail(x:unknown):SugarOwnDetail|null{
  if(exact(x,['kind'])&&x.kind==='site')return Object.freeze({kind:'site'});
  if(exact(x,['kind','fixtureRef','amount'])&&x.kind==='gauge'&&sugarHash(x.fixtureRef)&&(x.amount===180||x.amount===260))
    return Object.freeze({kind:'gauge',fixtureRef:x.fixtureRef,amount:x.amount});
  if(exact(x,['kind','grain'])&&x.kind==='grain'&&sugarGrain(x.grain))return Object.freeze({kind:'grain',grain:x.grain});
  if(exact(x,['kind','grains'])&&x.kind==='mill'){const grains=pair(x.grains);return grains?Object.freeze({kind:'mill',grains}):null;}
  if(exact(x,['kind','flour','duty'])&&x.kind==='bake'&&sugarHash(x.duty)){
    const flour=pair(x.flour);return flour?Object.freeze({kind:'bake',flour,duty:x.duty}):null;
  }
  if(exact(x,['kind','route','lot','slot','travel','duty'])&&x.kind==='custody'&&sugarRoute(x.route)&&sugarUuid(x.lot)&&
     (x.slot===x.route||x.slot==='receiving')&&typeof x.travel==='boolean'&&(x.duty===null||sugarHash(x.duty)))
    return Object.freeze({kind:'custody',route:x.route,lot:x.lot,slot:x.slot,travel:x.travel,duty:x.duty});
  if(exact(x,['kind','lot'])&&x.kind==='exposure'&&sugarUuid(x.lot))return Object.freeze({kind:'exposure',lot:x.lot});
  return null;
}
export function parseSugarOwnEvidence(x:unknown):SugarOwnEvidence|null{
  try{
    if(!exact(x,['frame','nativeRef','condition','detail'])||!sugarFrame(x.frame)||!sugarHash(x.nativeRef))return null;
    const c=parseSugarCondition(x.condition),d=detail(x.detail);
    return d&&(x.condition===null||c?.frame===x.frame)?Object.freeze({frame:x.frame,nativeRef:x.nativeRef,condition:c,detail:d}):null;
  }catch{return null;}
}
export const emptySugarOwnState=(scope:SugarLocalScope):SugarOwnState=>Object.freeze({
  scope,seq:0,frame:0,lowMarker:null,low:null,north:null,survey:null,grains:Object.freeze([]),flour:Object.freeze([]),
  lot:null,held:'empty',route:null,chose:null,parked:null,retrieved:null,signed:null,received:null,condition:null,
});
export function sugarUnusedGrains(s:SugarOwnState){
  const used=new Set(s.flour.flatMap(x=>x.grains));
  return s.grains.filter(x=>!used.has(x.ref)).map(x=>x.ref);
}
export function sugarOwnedCounts(s:SugarOwnState):readonly[number,number,number]{
  return s.lot?Object.freeze([0,0,s.held==='bag'?1:0] as const):Object.freeze([sugarUnusedGrains(s).length,s.flour.length,0] as const);
}
export function validSugarConditionAdvance(from:SugarCondition,to:SugarCondition,held:SugarOwnState['held']){
  if(to.frame<from.frame||to.spent<from.spent||from.wet&&!to.wet)return false;
  const elapsed=to.frame-from.frame;
  if(held==='receiving')return to.spent===from.spent&&to.wet===from.wet;
  if(to.wet!==from.wet&&(held!=='bag'||elapsed===0))return false;
  return to.spent>=Math.min(SUGAR_FRESH_UNITS,from.spent+elapsed*(held==='south'?4:1))&&
    to.spent<=Math.min(SUGAR_FRESH_UNITS,from.spent+elapsed*(held==='north'?1:4));
}
export function sugarCanAttempt(s:SugarOwnState,a:SugarLocalAction){
  if(s.seq>=SUGAR_MAX_EVENTS||s.received)return false;
  if(a==='read-low-marker')return !s.lowMarker;
  if(a==='read-low-gauge')return !!s.lowMarker&&!s.low;
  if(a==='read-north-gauge')return !!s.low&&!s.north;
  if(a==='file-survey')return !!s.low&&!!s.north&&!s.survey;
  if(sugarGrain(a))return !!s.survey&&!s.grains.some(g=>g.at===a)&&!s.lot;
  if(a==='mill')return !!s.survey&&!s.lot&&s.flour.length<2&&sugarUnusedGrains(s).length>=2;
  if(a==='bake')return s.flour.length===2&&!s.lot;
  if(!s.lot||!s.condition)return false;
  if(a==='native-wet')return s.held==='bag'&&!s.condition.wet;
  if(a==='native-expired')return s.condition.spent<SUGAR_FRESH_UNITS;
  if(a==='choose-north'||a==='choose-south')return s.held==='bag'&&!s.signed;
  if(!s.route)return false;
  if(a==='park')return s.held==='bag'&&!s.signed;
  if(a==='retrieve')return s.held===s.route;
  if(a==='sign-dry')return s.held==='bag'&&!!s.parked&&!!s.retrieved&&!s.signed;
  if(a==='withdraw-sign')return s.held==='bag'&&!!s.signed;
  return a==='receive'&&s.held==='bag'&&!!s.signed;
}
export function applySugarOwnReceipt(s:SugarOwnState,r:SugarOwnReceipt):SugarOwnState|null{
  const {action:a,ref}=r.command,{frame,condition:c,detail:d}=r.evidence;
  if(r.seq!==s.seq+1||frame<s.frame||!sugarCanAttempt(s,a))return null;
  if(s.lot){
    if(!c||!s.condition||!validSugarConditionAdvance(s.condition,c,s.held))return null;
    if(a==='native-wet'?!c.wet:c.wet!==s.condition.wet)return null;
    if(s.condition.spent<SUGAR_FRESH_UNITS&&c.spent===SUGAR_FRESH_UNITS&&a!=='native-expired'&&a!=='native-wet'||
       a==='native-expired'&&c.spent!==SUGAR_FRESH_UNITS)return null;
  }else if(a==='bake'?!c||c.spent!==0||c.wet:c!==null)return null;
  const next=(x:Partial<SugarOwnState>)=>Object.freeze({...s,...x,seq:r.seq,frame,condition:c});
  switch(a){
    case 'read-low-marker':return d.kind==='site'?next({lowMarker:ref}):null;
    case 'read-low-gauge':
    case 'read-north-gauge':{
      if(d.kind!=='gauge'||d.amount!==(a==='read-low-gauge'?260:180)||
         a==='read-north-gauge'&&(!s.low||frame<=s.low.frame||d.fixtureRef===s.low.fixtureRef))return null;
      const proof=Object.freeze({ref,frame,fixtureRef:d.fixtureRef,amount:d.amount});
      return a==='read-low-gauge'?next({low:proof}):next({north:proof});
    }
    case 'file-survey':return d.kind==='site'&&s.north&&frame>s.north.frame?next({survey:ref}):null;
    case 'gather-nw':case 'gather-sw':case 'gather-ne':case 'gather-se':
      return d.kind==='grain'&&d.grain===a?next({grains:Object.freeze([...s.grains,Object.freeze({at:a,ref})])}):null;
    case 'mill':{
      const grains=sugarUnusedGrains(s);
      return d.kind==='mill'&&d.grains[0]===grains[0]&&d.grains[1]===grains[1]?
        next({flour:Object.freeze([...s.flour,Object.freeze({ref,grains:d.grains})])}):null;
    }
    case 'bake':return d.kind==='bake'&&d.flour[0]===s.flour[0]?.ref&&d.flour[1]===s.flour[1]?.ref?
      next({lot:ref,held:'bag'}):null;
    case 'native-wet':case 'native-expired':return d.kind==='exposure'&&d.lot===s.lot?next({}):null;
    case 'choose-north':case 'choose-south':{
      const route=a==='choose-north'?'north':'south';
      return d.kind==='custody'&&d.route===route&&d.slot===route&&d.lot===s.lot&&d.duty===null&&!d.travel?
        next({route,chose:ref,parked:null,retrieved:null,signed:null}):null;
    }
    default:{
      if(d.kind!=='custody'||d.lot!==s.lot||d.route!==s.route||!c||!s.route||
         d.slot!==(a==='receive'?'receiving':s.route)||(a!=='receive'&&d.duty!==null))return null;
      if(a==='park')return d.travel?next({held:s.route,parked:ref,retrieved:null}):null;
      if(a==='retrieve')return !d.travel?next({held:'bag',retrieved:ref}):null;
      if(a==='sign-dry')return d.travel&&!c.wet&&c.spent<SUGAR_FRESH_UNITS?next({signed:ref}):null;
      if(a==='withdraw-sign')return !d.travel?next({signed:null,route:null,chose:null,parked:null,retrieved:null}):null;
      return d.travel&&d.duty&&!c.wet&&c.spent<SUGAR_FRESH_UNITS?next({held:'receiving',received:ref}):null;
    }
  }
}

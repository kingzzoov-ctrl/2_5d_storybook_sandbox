/** Pure first-mill supply replay. It cannot grant a seat, a tile, a crop or
 * any freight authority. The selected File writer supplies observed evidence. */
import { SUGAR_FRESH_UNITS, type SugarCondition } from './r2_original_sugar_own_local.ts';
import type { DcosBusinessCommand } from '../../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts';

export const DCOS_ORCHARD_ACTIONS=Object.freeze(['file-g','observe-h','observe-f','brake-m','brake-n','file-survey','take-first-wheat',
  'sow','harvest','pickup','reserve-j','cancel-j','file-j','mill-m','mill-n','file-paid-pair','handoff-k','dry-seal-k'] as const);
export const DCOS_SUGAR_ACTIONS=Object.freeze(['read-low','read-north','dispatch','bake','choose-north','choose-south','place-north','place-south','take-north','take-south',
  'sign-dry','receive','read-k-receipt'] as const);
export const DCOS_FREIGHT_LOCAL_ACTIONS=Object.freeze(['load','unload','cancel-load'] as const);
export const isDcosOrchardAction=(x:unknown):x is typeof DCOS_ORCHARD_ACTIONS[number]=>(DCOS_ORCHARD_ACTIONS as readonly unknown[]).includes(x);
export const isDcosSugarAction=(x:unknown):x is typeof DCOS_SUGAR_ACTIONS[number]=>(DCOS_SUGAR_ACTIONS as readonly unknown[]).includes(x);
export const isDcosFreightLocal=(x:unknown):x is typeof DCOS_FREIGHT_LOCAL_ACTIONS[number]=>(DCOS_FREIGHT_LOCAL_ACTIONS as readonly unknown[]).includes(x);
export const dcosFrame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
export const dcosHex=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
export const dcosRef=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(v)?.[0]===v;
export const dcosTag=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,191}$/.exec(v)?.[0]===v;
export const dcosKeys=(o:unknown,k:readonly string[]):o is Record<string,unknown>=>
  !!o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
export type DcosSupplyEvidence=Readonly<{
  frame:number;terrainEpochRef:string;roomId:string;foot:readonly [number,number];source:string;person:string|null;binding:string|null;
  condition:SugarCondition|null;path:'out'|'delivery'|null;shade:'north'|'south'|null;
}>;
export function readDcosSupplyEvidence(x:unknown):DcosSupplyEvidence|null{
  if(!dcosKeys(x,['frame','terrainEpochRef','roomId','foot','source','person','binding','condition','path','shade'])||
    !dcosFrame(x.frame)||!dcosHex(x.terrainEpochRef)||!dcosTag(x.roomId)||!dcosHex(x.source)||!Array.isArray(x.foot)||x.foot.length!==2||
    !x.foot.every(a=>typeof a==='number'&&Number.isFinite(a)&&a>=0&&a<256&&!Object.is(a,-0))||
    x.person!==null&&!dcosTag(x.person)||x.binding!==null&&!dcosHex(x.binding)||
    x.path!==null&&x.path!=='out'&&x.path!=='delivery'||x.shade!==null&&x.shade!=='north'&&x.shade!=='south')return null;
  const q=x.condition;
  if(q!==null&&(!dcosKeys(q,['frame','spent','wet'])||q.frame!==x.frame||!dcosFrame(q.spent)||q.spent>SUGAR_FRESH_UNITS||typeof q.wet!=='boolean'))return null;
  return Object.freeze({frame:x.frame,terrainEpochRef:x.terrainEpochRef,roomId:x.roomId,foot:Object.freeze([x.foot[0],x.foot[1]] as [number,number]),
    source:x.source,person:x.person,binding:x.binding,condition:q===null?null:Object.freeze({frame:x.frame,spent:q.spent as number,wet:q.wet as boolean}),
    path:x.path,shade:x.shade});
}
type W=Readonly<{plot:number;plant:number;seed:string;harvest:string|null}>;
type J=Readonly<{ref:string;units:readonly string[];filed:boolean}>;
type M=Readonly<{ref:string;frame:number;units:readonly string[];person:string}>;
export type DcosOrchard=Readonly<{
  arrived:string|null;h:string|null;f:string|null;westBrake:string|null;eastBrake:string|null;survey:string|null;natural:string|null;
  units:readonly string[];fields:readonly W[];plants:number;cropSteps:number;j:J|null;west:M|null;east:M|null;
  paid:string|null;k:Readonly<{ref:string;frame:number;person:string}>|null;seal:string|null;
}>;
const frozen=<T>(xs:readonly T[])=>Object.freeze([...xs]);
export const emptyDcosOrchard=():DcosOrchard=>Object.freeze({
  arrived:null,h:null,f:null,westBrake:null,eastBrake:null,survey:null,natural:null,units:frozen([]),fields:frozen([]),plants:0,cropSteps:0,
  j:null,west:null,east:null,paid:null,k:null,seal:null,
});
export const dcosOrchardBag=(s:DcosOrchard):ReadonlyMap<number,number>=>new Map<number,number>([
  ...(s.units.length?[[123,s.units.length] as const]:[]),
  ...(s.k||!s.west&&!s.east?[]:[[163,Number(!!s.west)+Number(!!s.east)] as const]),
]);
export type DcosSupplyCommand=Pick<DcosBusinessCommand,'op'|'ref'|'attemptEpoch'>&
  Readonly<{plot?:number;plant?:number;jRef?:string;kRef?:string}>;
const members=(s:DcosOrchard)=>s.fields.length===0&&s.units.length===5;
export function advanceDcosOrchard(s:DcosOrchard,c:DcosSupplyCommand,e:DcosSupplyEvidence):DcosOrchard|null{
  const {op,ref}=c,field=s.fields.find(x=>x.plot===c.plot),fit=dcosFrame(c.plot)&&c.plot>=1&&c.plot<=5,plot=c.plot!;
  if(e.condition!==null||e.path!==null||e.shade!==null||e.binding!==null||s.seal)return null;
  const next=(v:Partial<DcosOrchard>)=>Object.freeze({...s,...v});
  const setField=(v:W)=>frozen([...s.fields.filter(x=>x.plot!==v.plot),Object.freeze(v)].sort((a,b)=>a.plot-b.plot));
  const own=!!e.person;
  switch(op){
    case 'file-g':return !s.arrived?next({arrived:ref}):null;
    case 'observe-h':return s.arrived&&!s.survey?next({h:ref}):null;
    case 'observe-f':return s.arrived&&!s.survey?next({f:ref}):null;
    case 'brake-m':return s.h&&s.f&&!s.survey?next({westBrake:ref}):null;
    case 'brake-n':return s.h&&s.f&&!s.survey?next({eastBrake:ref}):null;
    case 'file-survey':return s.westBrake&&s.eastBrake&&!s.survey?next({survey:ref}):null;
    case 'take-first-wheat':return s.survey&&!s.natural?next({natural:ref,units:frozen([ref+':1'])}):null;
    case 'sow':{
      // The exact source lots, not a bag count, cycle through the five old plots.
      // Keep the authored finite first-stock proof; no unrelated grain enters J.
      const unit=s.units[0];
      if(!s.natural||!fit||field||s.j||s.paid||!unit||s.units.length>=5||s.cropSteps>=36)return null;
      return next({plants:s.cropSteps+1,cropSteps:s.cropSteps+1,units:frozen(s.units.slice(1)),
        fields:setField({plot,plant:s.cropSteps+1,seed:unit,harvest:null})});
    }
    case 'harvest':return field&&field.plant===c.plant&&!field.harvest&&!s.j&&s.cropSteps<36?
      next({cropSteps:s.cropSteps+1,fields:setField({...field,harvest:ref})}):null;
    case 'pickup':return field&&field.plant===c.plant&&field.harvest&&!s.j&&s.cropSteps<36&&s.units.length<=3?
      next({cropSteps:s.cropSteps+1,units:frozen([...s.units,ref+':1',ref+':2']),fields:frozen(s.fields.filter(x=>x!==field))}):null;
    case 'reserve-j':return own&&members(s)&&!s.j&&!s.paid?next({j:Object.freeze({ref,units:frozen(s.units),filed:false})}):null;
    case 'cancel-j':return own&&s.j&&c.jRef===s.j.ref&&!s.west&&!s.east&&!s.paid?next({j:null}):null;
    case 'file-j':return own&&s.j&&!s.j.filed&&!s.west&&!s.east?next({j:Object.freeze({...s.j,filed:true})}):null;
    case 'mill-m':case 'mill-n':{
      if(!e.person||!s.j?.filed||s.j.ref!==c.jRef||s.paid||s.k)return null;
      const west=op==='mill-m';
      if(west?s.west:s.east)return null;
      const units=s.j.units.slice(west?0:2,west?2:4);
      if(units.length!==2||!units.every(x=>s.units.includes(x)))return null;
      const m=Object.freeze({ref,frame:e.frame,units:frozen(units),person:e.person});
      return next({...(west?{west:m}:{east:m}),units:frozen(s.units.filter(x=>!units.includes(x)))});
    }
    case 'file-paid-pair':return own&&s.j?.filed&&s.west&&s.east&&!s.paid&&s.units.length===1&&s.units[0]===s.j.units[4]?
      next({paid:ref}):null;
    case 'handoff-k':return e.person&&s.paid&&s.j?.ref===c.jRef&&!s.k&&s.west&&s.east?
      next({k:Object.freeze({ref,frame:e.frame,person:e.person})}):null;
    case 'dry-seal-k':return e.person&&s.k?.person===e.person&&s.k.ref===c.kRef&&e.frame>s.k.frame&&s.units.length===1?
      next({seal:ref}):null;
    default:return null;
  }
}
export type DcosShelf='north'|'south';
export type DcosSugar=Readonly<{
  low:string|null;north:string|null;dispatch:string|null;batch:string|null;baked:string|null;
  held:'none'|'carrier'|DcosShelf|'receiving';route:DcosShelf|null;park:string|null;take:string|null;
  signed:string|null;received:string|null;quarantined:boolean;condition:SugarCondition|null;
}>;
export const emptyDcosSugar=():DcosSugar=>Object.freeze({low:null,north:null,dispatch:null,batch:null,baked:null,held:'none',
  route:null,park:null,take:null,signed:null,received:null,quarantined:false,condition:null});
function fitCondition(from:SugarCondition,to:SugarCondition,s:DcosSugar){
  if(to.frame<from.frame||to.spent<from.spent||from.wet&&!to.wet)return false;
  const n=to.frame-from.frame;
  if(s.held==='receiving')return to.spent===from.spent&&to.wet===from.wet;
  if(to.wet!==from.wet&&(s.held!=='carrier'||n===0))return false;
  return to.spent>=Math.min(SUGAR_FRESH_UNITS,from.spent+n*(s.held==='south'?4:1))&&
    to.spent<=Math.min(SUGAR_FRESH_UNITS,from.spent+n*(s.held==='north'?1:4));
}
export function advanceDcosSugar(s:DcosSugar,c:DcosSupplyCommand,e:DcosSupplyEvidence):DcosSugar|null{
  const {op,ref}=c,z=e.condition;
  if(s.received||op==='read-k-receipt')return null;
  if(s.condition?(!z||!fitCondition(s.condition,z,s)):
      op==='bake'?(!z||z.spent!==0||z.wet):z!==null)return null;
  const next=(v:Partial<DcosSugar>)=>Object.freeze({...s,...v,condition:z});
  const dry=!!z&&!z.wet&&z.spent<SUGAR_FRESH_UNITS;
  const noRoute=e.shade===null&&e.path===null;
  switch(op){
    case 'read-low':return !s.low&&!s.batch&&noRoute&&e.binding===null&&e.person===null?next({low:ref}):null;
    case 'read-north':return s.low&&!s.north&&!s.batch&&noRoute&&e.binding===null&&e.person===null?next({north:ref}):null;
    case 'dispatch':return s.low&&s.north&&!s.dispatch&&e.binding&&noRoute?
      next({dispatch:ref,batch:e.binding}):null;
    case 'bake':return s.dispatch&&s.batch===e.binding&&!!e.person&&!s.baked&&noRoute?
      next({baked:ref,held:'carrier'}):null;
    case 'choose-north':case 'choose-south':{
      const side=op==='choose-north'?'north':'south';
      return s.held==='carrier'&&!s.park&&!s.signed&&dry&&e.shade===side&&e.binding===s.batch&&e.path===null?
        next({route:side,park:null,take:null}):null;
    }
    case 'place-north':case 'place-south':{
      const side=op==='place-north'?'north':'south';
      if(s.held!=='carrier'||s.quarantined||s.route!==null&&s.route!==side||
         e.shade!==side||e.binding!==s.batch||!z)return null;
      // Preserve the original reversible valid dry shelf turn. Any other
      // placement is only final physical retention at this one original
      // shelf: bad condition, incomplete path or abandoning a signed batch
      // never creates a new pickup, dry receipt, or receiving entitlement.
      if(s.route===side&&!s.signed&&dry&&e.path==='out')return next({held:side,park:ref,take:null});
      return e.path===null?next({held:side,route:side,park:ref,take:null,quarantined:true}):null;
    }
    case 'take-north':case 'take-south':{
      const side=op==='take-north'?'north':'south';
      return !s.quarantined&&!s.signed&&s.held===side&&s.route===side&&s.park&&e.shade===side&&e.path===null&&e.binding===s.batch&&dry?
        next({held:'carrier',take:ref}):null;
    }
    case 'sign-dry':return !s.quarantined&&s.held==='carrier'&&s.route===e.shade&&s.park&&s.take&&!s.signed&&e.path==='out'&&e.binding===s.batch&&dry?
      next({signed:ref}):null;
    case 'receive':return !s.quarantined&&s.held==='carrier'&&s.route===e.shade&&s.signed&&e.path==='delivery'&&e.binding===s.batch&&e.person&&dry?
      next({held:'receiving',received:ref}):null;
    default:return null;
  }
}

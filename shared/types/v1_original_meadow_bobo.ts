/** Private same-file owner wire. Only short typed references are accepted:
 * no balance, item count, target coordinates, level or writer on the wire. */
import { exactGrowthObject,isGrowthEpoch,isGrowthRef,type GrowthProgress } from './v1_original_first_hunt_growth.ts';
export { exactGrowthObject,isGrowthEpoch,isGrowthRef };
export const MEADOW_BOBO_EDITION='v1-original-meadow-bobo@1' as const;
export const MEADOW_BOBO_ACTIONS=Object.freeze([
  'hunt-strike','pickup','make-tea','drink-tea',
  'bobo-gather','bobo-mill','bobo-bake','bobo-summon','bobo-strike','bobo-leave','bobo-pickup',
  'bobo-equip-hammer','bobo-unequip-hammer','bobo-equip-armor','bobo-unequip-armor',
] as const);
export type BoboAction=typeof MEADOW_BOBO_ACTIONS[number];
export const isBoboAction=(v:unknown):v is BoboAction=>typeof v==='string'&&(MEADOW_BOBO_ACTIONS as readonly string[]).includes(v);
export type BoboAsk=Readonly<{t:'growth-act';edition:typeof MEADOW_BOBO_EDITION;epoch:string;id:string;kind:BoboAction;offer:string}>|
  Readonly<{t:'growth-check';edition:typeof MEADOW_BOBO_EDITION;epoch:string;attemptEpoch:string;id:string;kind:BoboAction}>;
export type BoboOffer=Readonly<{key:string;kind:BoboAction;label:string}>;
export type BoboGearView=Readonly<{weapon:0|719;armor:0|727;hammerCount:number;armorCount:number}>;
export type BoboProgress=GrowthProgress;
export type BoboView=Readonly<{t:'growth-view';edition:typeof MEADOW_BOBO_EDITION;epoch:string;
  progress:BoboProgress|null;gear:BoboGearView|null;state:Readonly<Record<string,unknown>>|null;
  offers:readonly BoboOffer[];blocked:boolean}>;
export type BoboReply=Readonly<{t:'growth-result';edition:typeof MEADOW_BOBO_EDITION;epoch:string;
  attemptEpoch:string;id:string;kind:BoboAction;status:'committed'|'historical'|'not-run'|'unknown';
  receipt:Readonly<Record<string,unknown>>|null}>;
export function readBoboAsk(v:unknown):BoboAsk|null{
  if(exactGrowthObject(v,['t','edition','epoch','id','kind','offer'])&&v.t==='growth-act'&&v.edition===MEADOW_BOBO_EDITION&&
     isGrowthEpoch(v.epoch)&&isGrowthRef(v.id)&&isBoboAction(v.kind)&&isGrowthRef(v.offer))
    return Object.freeze({t:v.t,edition:MEADOW_BOBO_EDITION,epoch:v.epoch,id:v.id,kind:v.kind,offer:v.offer});
  if(exactGrowthObject(v,['t','edition','epoch','attemptEpoch','id','kind'])&&v.t==='growth-check'&&v.edition===MEADOW_BOBO_EDITION&&
     isGrowthEpoch(v.epoch)&&isGrowthEpoch(v.attemptEpoch)&&isGrowthRef(v.id)&&isBoboAction(v.kind))
    return Object.freeze({t:v.t,edition:MEADOW_BOBO_EDITION,epoch:v.epoch,attemptEpoch:v.attemptEpoch,id:v.id,kind:v.kind});
  return null;
}

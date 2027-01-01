/** Lexical economy claims. No capability is derivable from an action, SQL
 * row, or client object. The World/Room verify the same active native ctx. */
import type { GrowthNativeContext,GrowthPhase } from './original_ordinary_first_hunt_context.ts';
import { readBoboNativeContext } from './original_ordinary_bobo_context.ts';
import type { BoboEconomyEvent,BoboGear } from './original_ordinary_bobo_economy_domain.ts';

export type BoboBagImage=Readonly<{json:string;at:number;hp:number;maxHp:number;total:number;counts:ReadonlyMap<number,number>}>;
export type BoboBagTurn=Readonly<{kind:BoboEconomyEvent['kind'];before:BoboBagImage;
  after:Pick<BoboBagImage,'json'|'total'|'counts'>;ops:readonly Readonly<{itemId:number;delta:number}>[]}>;
export type BoboWorldClaim=Readonly<{event:BoboEconomyEvent;beforeGear:BoboGear;afterGear:BoboGear}>;
export type BoboWorldLeg=Readonly<{apply():boolean;current(phase:GrowthPhase):boolean;publish():boolean}>;
type Key=Readonly<{bag:BoboBagTurn;world:BoboWorldClaim;berry:object|null}>;
const keys=new WeakMap<GrowthNativeContext,Key>();
/** Only the separate economy core calls this while it owns the checked turn.
 * Passing this leaf a fabricated context cannot mint a privilege. */
export function bindBoboEconPermit(ctx:GrowthNativeContext,bag:BoboBagTurn,world:BoboWorldClaim,berry:object|null):boolean{
  if(readBoboNativeContext(ctx,'active')!==ctx||ctx.mode!=='turn'||!ctx.actionRef||keys.has(ctx))return false;
  keys.set(ctx,Object.freeze({bag,world,berry}));return true;
}
export function readBoboBagTurn(ctx:GrowthNativeContext,p:BoboBagTurn,phase:GrowthPhase):boolean{
  return readBoboNativeContext(ctx,phase)===ctx&&keys.get(ctx)?.bag===p;
}
export function readBoboWorldClaim(ctx:GrowthNativeContext,p:BoboWorldClaim,phase:GrowthPhase):boolean{
  return readBoboNativeContext(ctx,phase)===ctx&&keys.get(ctx)?.world===p;
}
export function readBoboBerrySpendPermit(ctx:GrowthNativeContext,token:object,berries:readonly string[]):boolean{
  if(readBoboNativeContext(ctx,'active')!==ctx)return false;
  const p=keys.get(ctx),e=p?.world.event;
  return p?.berry===token&&e?.kind==='bobo-bake'&&e.berries===berries;
}
export function isBoboBagOps(turn:BoboBagTurn):boolean{
  const p=turn.ops;
  const op=(i:number,id:number,d:number)=>p[i]?.itemId===id&&p[i]?.delta===d;
  switch(turn.kind){
    case 'bobo-gather':return p.length===1&&(op(0,123,1)||op(0,128,1));
    case 'bobo-mill':return p.length===2&&op(0,123,-2)&&op(1,163,1);
    case 'bobo-bake':return p.length===4&&op(0,121,-20)&&op(1,128,-5)&&op(2,163,-5)&&op(3,734,1);
    case 'bobo-pay':return p.length===1&&op(0,734,-1);
    case 'bobo-pickup':return p.length===1&&(op(0,704,1)||op(0,719,1)||op(0,727,1));
    case 'bobo-equip-hammer':case 'bobo-unequip-hammer':case 'bobo-equip-armor':case 'bobo-unequip-armor':
      return p.length===0;
    default:return false;
  }
}

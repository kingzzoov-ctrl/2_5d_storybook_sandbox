/** Source ABI for the separately selected original V1 first-hunt edition.
 * No wire field is an account, location, item-count, award, clock or writer. */
export const FIRST_HUNT_EDITION='v1-original-first-hunt-growth@1' as const;
export const FIRST_HUNT_PAGE='/play-growth';
export const FIRST_HUNT_SOCKET='/play-growth/original';
export const FIRST_HUNT_ACTIONS=['hunt-strike','pickup','make-tea','drink-tea'] as const;
export type GrowthAction=typeof FIRST_HUNT_ACTIONS[number];
export type GrowthDropIdentity=Readonly<{ref:string;lifeRef:string;itemId:121|162|755;x:number;y:number}>;
export type GrowthStrikeCommand=Readonly<{epoch:string;id:string;kind:'hunt-strike';lifeRef:string;mobId:string;revision:number}>;
export type GrowthEconCommand=Readonly<{epoch:string;id:string;kind:'pickup';drop:GrowthDropIdentity}>|
  Readonly<{epoch:string;id:string;kind:'make-tea'|'drink-tea'}>;
export type GrowthCommand=GrowthStrikeCommand|GrowthEconCommand;
export type GrowthOfferTarget=GrowthCommand extends infer T?T extends GrowthCommand?Omit<T,'epoch'|'id'>:never:never;
export type GrowthOffer=Readonly<{key:string;kind:GrowthAction;label:string}>;
export type GrowthProgress=Readonly<{level:number;exp:number;next:number;hp:number;maxHp:number;teaHalfSeconds:number;teaMoveMultiplier:number}>;
export type GrowthReceiptEvidence=Readonly<Record<string,unknown>>;
export type GrowthReply=Readonly<{t:'growth-result';edition:typeof FIRST_HUNT_EDITION;epoch:string;
  attemptEpoch:string;id:string;kind:GrowthAction;status:'committed'|'historical'|'not-run'|'unknown';
  receipt:GrowthReceiptEvidence|null}>;
export const isGrowthEpoch=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.exec(v)?.[0]===v;
export const isGrowthRef=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(v)?.[0]===v;
export const isGrowthOfferKey=isGrowthRef;
export const isGrowthAction=(v:unknown):v is GrowthAction=>typeof v==='string'&&(FIRST_HUNT_ACTIONS as readonly string[]).includes(v);
export function exactGrowthObject(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype&&
    Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
}
export type GrowthAsk=Readonly<{t:'growth-act';edition:typeof FIRST_HUNT_EDITION;epoch:string;id:string;kind:GrowthAction;offer:string}>|
  Readonly<{t:'growth-check';edition:typeof FIRST_HUNT_EDITION;epoch:string;attemptEpoch:string;id:string;kind:GrowthAction}>;
export function readGrowthAsk(v:unknown):GrowthAsk|null{
  if(!v||typeof v!=='object')return null;
  const q=v as Record<string,unknown>;
  if(q.edition!==FIRST_HUNT_EDITION||!isGrowthEpoch(q.epoch)||!isGrowthRef(q.id)||!isGrowthAction(q.kind))return null;
  if(q.t==='growth-act'&&exactGrowthObject(q,['t','edition','epoch','id','kind','offer'])&&isGrowthOfferKey(q.offer))
    return Object.freeze({t:q.t,edition:FIRST_HUNT_EDITION,epoch:q.epoch as string,id:q.id as string,
      kind:q.kind as GrowthAction,offer:q.offer});
  if(q.t==='growth-check'&&exactGrowthObject(q,['t','edition','epoch','attemptEpoch','id','kind'])&&isGrowthEpoch(q.attemptEpoch))
    return Object.freeze({t:q.t,edition:FIRST_HUNT_EDITION,epoch:q.epoch as string,id:q.id as string,
      kind:q.kind as GrowthAction,attemptEpoch:q.attemptEpoch});
  return null;
}

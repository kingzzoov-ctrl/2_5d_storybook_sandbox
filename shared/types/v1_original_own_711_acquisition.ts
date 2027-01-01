/** Private original owner acquisition wire. An offer is an opaque display
 * selector; only the actual selected native file, owner and issuing live
 * carrier can prove what it denotes. Nothing in this wire grants an item,
 * resolves a coordinate, signs a source, or authorizes a generic action. */
import { ORIGINAL_OWN_711_MAINHAND,originalOwn711Hand,originalOwn711Index,originalOwn711Ref,
  type OriginalOwn711Mainhand } from './v1_original_own_711_mainhand.ts';

export const ORIGINAL_OWN_711_ACQUIRE_ACTION='ORIGINAL_OWN_711_ACQUIRE' as const;
export const ORIGINAL_OWN_711_ACQUIRE_CHECK='ORIGINAL_OWN_711_ACQUIRE_CHECK' as const;

export type OriginalOwn711AcquireOp=
  'craft-rope'|'gather-pine'|'craft-sword'|'drop-sword'|'pickup-sword';
type Edition=typeof ORIGINAL_OWN_711_MAINHAND;
type AcquireIdentity=Readonly<{edition:Edition;epoch:string;ref:string;revision:number;
  op:OriginalOwn711AcquireOp;offer:string}>;
export type OriginalOwn711AcquireAct=AcquireIdentity&Readonly<{t:'own711AcquireAct'}>;
/** Pure same-physical lookup. Absence does not prove not-run; CHECK never ACTs. */
export type OriginalOwn711AcquireCheck=AcquireIdentity&Readonly<{t:'own711AcquireCheck';attemptEpoch:string}>;
export type OriginalOwn711AcquireOffer=
  | Readonly<{op:'gather-pine';offer:string;cellX:number;cellY:number}>
  | Readonly<{op:Exclude<OriginalOwn711AcquireOp,'gather-pine'>;offer:string}>;
export type OriginalOwn711AcquireBag=Readonly<{
  items:readonly (readonly [itemId:number,count:number])[];total:number;capacity:number;
}>;
export type OriginalOwn711AcquireSnapshot=
  | Readonly<{kind:'known';frame:number;tick:number;revision:number;accepting:boolean;
      bag:OriginalOwn711AcquireBag;offers:readonly OriginalOwn711AcquireOffer[]}>
  | Readonly<{kind:'unavailable';frame:null;tick:null;revision:null;accepting:false;
      bag:null;offers:readonly []}>;
export type OriginalOwn711AcquireView=Readonly<{t:'own711AcquireView';edition:Edition;epoch:string;
  view:OriginalOwn711AcquireSnapshot}>;
/** A single same-root positive commit observation at its original time, not
 * the current bag after a later action. Current bag/gear uses actual newer
 * ROOM, INV and selected read-only views. No cross-carrier replay. */
export type OriginalOwn711AcquireReceipt=Readonly<{
  frame:number;tick:number;beforeRevision:number;afterRevision:number;
  beforeCount:number;afterCount:number;beforeTotal:number;afterTotal:number;
  beforeMainhand:OriginalOwn711Mainhand;afterMainhand:OriginalOwn711Mainhand;
}>;
export type OriginalOwn711AcquireResult=AcquireIdentity&Readonly<{
  t:'own711AcquireResult';attemptEpoch:string;
}> & (Readonly<{status:'committed';receipt:OriginalOwn711AcquireReceipt}> |
     Readonly<{status:'not-run'|'held';receipt:null}>);

const exact=(v:unknown,fields:readonly string[]):v is Record<string,unknown>=>v!==null&&
  typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===fields.length&&
  fields.every(k=>Object.hasOwn(v,k));
export const isOriginalOwn711AcquireOp=(v:unknown):v is OriginalOwn711AcquireOp=>
  v==='craft-rope'||v==='gather-pine'||v==='craft-sword'||v==='drop-sword'||v==='pickup-sword';
const identity=(v:Record<string,unknown>)=>v.edition===ORIGINAL_OWN_711_MAINHAND&&
  originalOwn711Ref(v.epoch)&&originalOwn711Ref(v.ref)&&originalOwn711Index(v.revision)&&
  isOriginalOwn711AcquireOp(v.op)&&originalOwn711Ref(v.offer);
const ids=['t','edition','epoch','ref','revision','op','offer'] as const;
export function isOriginalOwn711AcquireAct(v:unknown):v is OriginalOwn711AcquireAct{
  return exact(v,ids)&&v.t==='own711AcquireAct'&&identity(v);
}
export function isOriginalOwn711AcquireCheck(v:unknown):v is OriginalOwn711AcquireCheck{
  return exact(v,[...ids,'attemptEpoch'])&&v.t==='own711AcquireCheck'&&identity(v)&&v.attemptEpoch===v.epoch;
}
const cell=(n:unknown):n is number=>originalOwn711Index(n)&&n<512;
export function isOriginalOwn711AcquireOffer(v:unknown):v is OriginalOwn711AcquireOffer{
  if(exact(v,['op','offer','cellX','cellY']))
    return v.op==='gather-pine'&&originalOwn711Ref(v.offer)&&cell(v.cellX)&&cell(v.cellY);
  return exact(v,['op','offer'])&&isOriginalOwn711AcquireOp(v.op)&&v.op!=='gather-pine'&&originalOwn711Ref(v.offer);
}
export function isOriginalOwn711AcquireBag(v:unknown):v is OriginalOwn711AcquireBag{
  if(!exact(v,['items','total','capacity'])||!Array.isArray(v.items)||v.items.length>128||
    !originalOwn711Index(v.total)||!originalOwn711Index(v.capacity)||v.capacity===0||v.total>v.capacity)return false;
  let last=0,sum=0;
  for(const pair of v.items){
    if(!Array.isArray(pair)||pair.length!==2||Reflect.ownKeys(pair).length!==3) return false;
    const [id,count]=pair;
    if(!originalOwn711Index(id)||id<=last||!originalOwn711Index(count)||count===0||
       count>Number.MAX_SAFE_INTEGER-sum)return false;
    last=id;sum+=count;
  }
  return sum===v.total;
}
const noOffers:readonly []=Object.freeze([] as const);
export function unavailableOriginalOwn711Acquire():OriginalOwn711AcquireSnapshot{
  return Object.freeze({kind:'unavailable',frame:null,tick:null,revision:null,accepting:false,bag:null,offers:noOffers});
}
export function isOriginalOwn711AcquireSnapshot(v:unknown):v is OriginalOwn711AcquireSnapshot{
  if(!exact(v,['kind','frame','tick','revision','accepting','bag','offers'])||
    !Array.isArray(v.offers)||v.offers.length>32)return false;
  if(v.kind==='unavailable')return v.frame===null&&v.tick===null&&v.revision===null&&
    v.accepting===false&&v.bag===null&&v.offers.length===0;
  if(v.kind!=='known'||!originalOwn711Index(v.frame)||!originalOwn711Index(v.tick)||!originalOwn711Index(v.revision)||
    typeof v.accepting!=='boolean'||!isOriginalOwn711AcquireBag(v.bag)||(!v.accepting&&v.offers.length!==0))return false;
  const refs=new Set<string>(),meaning=new Set<string>();
  for(const row of v.offers){
    if(!isOriginalOwn711AcquireOffer(row)||refs.has(row.offer))return false;
    const key=row.op==='gather-pine'?[row.op,row.cellX,row.cellY].join(':'):row.op;
    if(meaning.has(key))return false;
    refs.add(row.offer);meaning.add(key);
  }
  return true;
}
export function isOriginalOwn711AcquireView(v:unknown):v is OriginalOwn711AcquireView{
  return exact(v,['t','edition','epoch','view'])&&v.t==='own711AcquireView'&&
    v.edition===ORIGINAL_OWN_711_MAINHAND&&originalOwn711Ref(v.epoch)&&isOriginalOwn711AcquireSnapshot(v.view);
}
export function isOriginalOwn711AcquireReceipt(v:unknown,op:OriginalOwn711AcquireOp):v is OriginalOwn711AcquireReceipt{
  if(!exact(v,['frame','tick','beforeRevision','afterRevision','beforeCount','afterCount','beforeTotal','afterTotal',
       'beforeMainhand','afterMainhand'])||
     !originalOwn711Index(v.frame)||!originalOwn711Index(v.tick)||
     !originalOwn711Index(v.beforeRevision)||!originalOwn711Index(v.afterRevision)||
     !originalOwn711Index(v.beforeCount)||!originalOwn711Index(v.afterCount)||
     !originalOwn711Index(v.beforeTotal)||!originalOwn711Index(v.afterTotal)||
     !originalOwn711Hand(v.beforeMainhand)||!originalOwn711Hand(v.afterMainhand)||
     v.beforeCount>v.beforeTotal||v.afterCount>v.afterTotal||
     (v.beforeCount===0&&v.beforeMainhand!==0)||(v.afterCount===0&&v.afterMainhand!==0))return false;
  // This edition acquires exactly one original sword. The generic
  // core count-slot guard still preserves a genuinely held 2→1 elsewhere;
  // this selected wire never offers or reports credit for a second sword.
  const total=v.beforeTotal,after=v.afterTotal,beforeCount=v.beforeCount,count=v.afterCount;
  switch(op){
    case 'craft-rope':
      if(total!==7||after!==6||beforeCount!==0||count!==0)return false;break;
    case 'gather-pine':
      if((total!==6&&total!==7)||after!==total+1||beforeCount!==0||count!==0)return false;break;
    case 'craft-sword':
      if(total!==8||after!==4||beforeCount!==0||count!==1)return false;break;
    case 'drop-sword':
      if(total!==4||after!==3||beforeCount!==1||count!==0)return false;break;
    case 'pickup-sword':
      if(total!==3||after!==4||beforeCount!==0||count!==1)return false;break;
    default:return false;
  }
  return v.afterRevision-v.beforeRevision===(beforeCount===count?0:1)&&
    v.afterMainhand===(count===0?0:v.beforeMainhand);
}
export function isOriginalOwn711AcquireResult(v:unknown):v is OriginalOwn711AcquireResult{
  if(!exact(v,[...ids,'attemptEpoch','status','receipt'])||v.t!=='own711AcquireResult'||!identity(v)||
    v.attemptEpoch!==v.epoch||!isOriginalOwn711AcquireOp(v.op))return false;
  if(v.status==='not-run'||v.status==='held')return v.receipt===null;
  return v.status==='committed'&&isOriginalOwn711AcquireReceipt(v.receipt,v.op)&&v.receipt.beforeRevision===v.revision;
}

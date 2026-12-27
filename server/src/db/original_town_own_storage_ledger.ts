/** Original town #513 own drawer is optional personal cold metadata, never
 * a bag item, public box, actor admission or SQL write. This module only
 * reads/canonicalizes the exact selected child; callers own real scope. */
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { ORIGINAL_TOWN_OWN_STORAGE,originalTownStorageRef,originalTownStorageRevision,
  type OriginalTownOwnStorageRequest,type OriginalTownOwnStorageRow } from '../../../shared/types/r2_original_town_own_storage.ts';

export const ORIGINAL_TOWN_STORAGE_LEDGER_KEY='$town513';
// Reserved only for the selected native play room's durable lifecycle guard.
export const ORIGINAL_TOWN_STORAGE_GENERATION_EVENT_KIND='ORIGINAL_TOWN_513_GENERATION_V1';
type Mutation=Extract<OriginalTownOwnStorageRequest,{op:'STORE'|'TAKE'}>;
export type OriginalTownStorageBasis=Readonly<{storageId:string;source:string}>;
export type OriginalTownStorageReceipt=readonly [ref:string,op:'STORE'|'TAKE',itemId:number,delta:number,beforeRev:number];
export type OriginalTownStorageWire=readonly [version:1,storageId:string,source:string,rev:number,
  rows:readonly (readonly [itemId:number,count:number])[],last:OriginalTownStorageReceipt|null];
export type OriginalTownStorageField=
  |Readonly<{kind:'absent'|'unreadable'|'blocked'}>
  |Readonly<{kind:'known';value:OriginalTownStorageWire}>
  |Readonly<{kind:'opaque';value:unknown}>;
export type PreservedOriginalTownStorage=Extract<OriginalTownStorageField,{kind:'known'|'opaque'}>;

const spec=ORIGINAL_TOWN_OWN_STORAGE;
const whole=(n:unknown,min:number,max=Number.MAX_SAFE_INTEGER):n is number=>
  typeof n==='number'&&Number.isSafeInteger(n)&&n>=min&&n<=max;
const id=(n:unknown):n is number=>whole(n,1)&&ITEM_BY_ID.has(n);
const sourceId=(s:unknown):s is string=>typeof s==='string'&&s.length===64&&/^[0-9a-f]{64}$/.test(s);

/** Pure lifecycle record. The nonce and file seal identify a generation,
 * never mint a native owner, room, terrain, reset or storage right. */
export type OriginalTownStorageGeneration=readonly [version:1,nonce:string,fileSeal:string,state:'active'|'retiring'];
export function readOriginalTownStorageGeneration(raw:unknown):OriginalTownStorageGeneration|null{
  if(typeof raw!=='string')return null;
  try{
    const g:unknown=JSON.parse(raw);
    if(!Array.isArray(g)||g.length!==4||g[0]!==1||!sourceId(g[1])||!sourceId(g[2])||
       (g[3]!=='active'&&g[3]!=='retiring')||JSON.stringify(g)!==raw)return null;
    return Object.freeze([1,g[1],g[2],g[3]] as const);
  }catch{return null;}
}


function readWire(raw:unknown):OriginalTownStorageWire|null{
  if(!Array.isArray(raw)||raw.length!==6)return null;
  const [version,storageId,source,rev,stacks,last]=raw;
  if(version!==1||!originalTownStorageRef(storageId)||!sourceId(source)||!whole(rev,0)||
     !Array.isArray(stacks)||stacks.length>spec.slots)return null;
  const rows:(readonly [number,number])[]=[];
  let prev=0,total=0;
  for(const r of stacks){
    if(!Array.isArray(r)||r.length!==2||!id(r[0])||r[0]<=prev||!whole(r[1],1,spec.maxItems))return null;
    total+=r[1];
    if(total>spec.maxItems)return null;
    rows.push(Object.freeze([r[0],r[1]] as const));prev=r[0];
  }
  let receipt:OriginalTownStorageReceipt|null=null;
  if(rev===0){
    if(rows.length!==0||last!==null)return null;
  }else{
    if(!Array.isArray(last)||last.length!==5)return null;
    const [ref,op,itemId,delta,beforeRev]=last;
    if(!originalTownStorageRef(ref)||(op!=='STORE'&&op!=='TAKE')||!id(itemId)||
       !whole(delta,-spec.maxItems,spec.maxItems)||(op==='STORE'?delta<=0:delta>=0)||
       !whole(beforeRev,0)||beforeRev!==rev-1)return null;
    // A last receipt must have a possible exact old drawer predecessor, not
    // just match the new row. Reverse the signed delta under the same limits.
    const afterCount=rows.find(r=>r[0]===itemId)?.[1]??0,priorCount=afterCount-delta;
    const priorTotal=total-delta,priorSlots=rows.length+(afterCount===0&&priorCount>0?1:afterCount>0&&priorCount===0?-1:0);
    if(!whole(priorCount,0,spec.maxItems)||!whole(priorTotal,0,spec.maxItems)||!whole(priorSlots,0,spec.slots)||
       (beforeRev===0&&(priorTotal!==0||priorSlots!==0)))return null;
    receipt=Object.freeze([ref,op,itemId,delta,beforeRev] as const);
  }
  return Object.freeze([1,storageId,source,rev,Object.freeze(rows),receipt] as const);
}

/** Only exact original writer-shaped JSON permits a child's exact preservation
 * via ordinary serialization. Noncanonical raw bearing the field is blocked,
 * not quietly parsed/re-encoded. Valid JSON with a malformed child may be
 * preserved as opaque on an old bag write, but is never storage authority. */
export function originalTownStorageField(raw:unknown):OriginalTownStorageField{
  if(typeof raw!=='string')return {kind:'unreadable'};
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{
    // The whole row is unreadable. A surviving literal or escaped JSON key
    // cannot be treated as absence, even when its original value is truncated.
    const tokens=raw.match(/"(?:[^"\\]|\\.)*"/g)??[];
    const hasField=tokens.some(token=>{try{return JSON.parse(token)===ORIGINAL_TOWN_STORAGE_LEDGER_KEY;}catch{return false;}});
    return {kind:hasField?'blocked':'unreadable'};
  }
  if(parsed===null||typeof parsed!=='object'||Array.isArray(parsed))return {kind:'unreadable'};
  if(!Object.hasOwn(parsed,ORIGINAL_TOWN_STORAGE_LEDGER_KEY))return {kind:'absent'};
  try{
    if(JSON.stringify(parsed)!==raw)return {kind:'blocked'};
    const value=(parsed as Record<string,unknown>)[ORIGINAL_TOWN_STORAGE_LEDGER_KEY],known=readWire(value);
    return known!==null&&JSON.stringify(known)===JSON.stringify(value)
      ? {kind:'known',value:known}:{kind:'opaque',value};
  }catch{return {kind:'blocked'};}
}

export function originalTownStoragePreserved(field:OriginalTownStorageField):field is PreservedOriginalTownStorage{
  return field.kind==='known'||field.kind==='opaque';
}

export function originalTownStorageFieldMatches(before:OriginalTownStorageField,after:OriginalTownStorageField):boolean{
  try{return before.kind==='absent'?after.kind==='absent':
    originalTownStoragePreserved(before)&&originalTownStoragePreserved(after)&&
    JSON.stringify(before.value)===JSON.stringify(after.value);}catch{return false;}
}

export function emptyOriginalTownStorage(basis:OriginalTownStorageBasis):OriginalTownStorageWire|null{
  if(!originalTownStorageRef(basis.storageId)||!sourceId(basis.source))return null;
  return Object.freeze([1,basis.storageId,basis.source,0,Object.freeze([]),null] as const);
}

/** Caller must already have an exact same original owner row. Absent is
 * only the owner-selected new empty baseline, never historical recovery. */
export function originalTownStorageForBasis(field:OriginalTownStorageField,basis:OriginalTownStorageBasis):OriginalTownStorageWire|null{
  if(field.kind==='absent')return emptyOriginalTownStorage(basis);
  return field.kind==='known'&&field.value[1]===basis.storageId&&field.value[2]===basis.source?field.value:null;
}

export function originalTownStorageRevisionOf(w:OriginalTownStorageWire):string{return w[1]+':'+w[3];}
export function originalTownStorageRowsOf(w:OriginalTownStorageWire):readonly OriginalTownOwnStorageRow[]{
  return w[4].map(([itemId,count])=>({itemId,count}));
}

/** Pure existing old STORE/TAKE result for this one drawer, no AC/SQL.
 * A newer revision or exact known prior request never becomes another write. */
export function draftOriginalTownStorageTransfer(before:OriginalTownStorageWire,request:Mutation):OriginalTownStorageWire|null{
  const rev=originalTownStorageRevision(request.revision);
  if(!rev||rev.storageId!==before[1]||rev.rev!==before[3]||rev.rev===Number.MAX_SAFE_INTEGER||
     !originalTownStorageRef(request.ref)||request.ref===before[5]?.[0]||!id(request.itemId)||
     !whole(request.count,-spec.maxItems,spec.maxItems)||
     (request.op==='STORE'?request.count<=0:request.op==='TAKE'?request.count>=0:true))return null;
  const stacks=new Map<number,number>(before[4]),next=(stacks.get(request.itemId)??0)+request.count;
  if(!whole(next,0,spec.maxItems))return null;
  if(next===0)stacks.delete(request.itemId);else stacks.set(request.itemId,next);
  const rows=[...stacks].sort((a,b)=>a[0]-b[0]);
  if(rows.length>spec.slots||rows.reduce((sum,r)=>sum+r[1],0)>spec.maxItems)return null;
  return readWire([1,before[1],before[2],before[3]+1,rows,
    [request.ref,request.op,request.itemId,request.count,before[3]]]);
}

/**
 * Original selected owner #711 acquisition: pure exact logical images.
 * This is not a source, action permit, grant record or persistence writer.
 * Callers still need the same actual selected native seat, one original
 * AC batch, the original physical station/tree/ground fact and a committed
 * same-root bag/slot/world receipt. Never admit a supplied image as authority.
 */
import { ITEM_BY_ID, matchRecipeByTags } from '../../../shared/constants/items.ts';
import { planStartingInventory } from '../../../shared/constants/starting_inventory.ts';
import { carryCapacityOfLevel,carryItemCapacity } from '../combat/progression.ts';
import type { OriginalOwn711AcquireOp } from '../../../shared/types/v1_original_own_711_acquisition.ts';

export type OriginalOwn711WorkOp='rope'|'gather-pine'|'sword'|'drop-sword'|'take-sword';
export type OriginalOwn711WorkKind='starter'|OriginalOwn711WorkOp;
export function originalOwn711WorkOpOf(op:OriginalOwn711AcquireOp):OriginalOwn711WorkOp|null{
  switch(op){
    case 'craft-rope':return 'rope';
    case 'gather-pine':return 'gather-pine';
    case 'craft-sword':return 'sword';
    case 'drop-sword':return 'drop-sword';
    case 'pickup-sword':return 'take-sword';
    default:return null;
  }
}
export type OriginalOwn711WorkStage='starter-bag'|'rope-made'|'one-pine'|'two-pines'|'sword-held'|'sword-ground';
export type OriginalOwn711WorkBag=Readonly<{counts:ReadonlyMap<number,number>;total:number}>;
export type OriginalOwn711PlainInventoryOp=Readonly<{itemId:number;delta:number}>;
export type OriginalOwn711WorkBatch=Readonly<{
  op:OriginalOwn711WorkOp;
  beforeStage:OriginalOwn711WorkStage;
  afterStage:OriginalOwn711WorkStage;
  before:OriginalOwn711WorkBag;
  after:OriginalOwn711WorkBag;
  ops:readonly OriginalOwn711PlainInventoryOp[];
  source:Readonly<{itemId:number;purpose:'craft'|'gather'|'pickup'}>|null;
}>;
type Row=readonly [number,number];
// The frozen scope rejects a changed source instead of silently opening a
// different loadout, producer, recipe, stage or source slot.
const starterRows=[[101,2],[106,2],[118,2],[201,1]] as const satisfies readonly Row[];
const ropeRows=[[101,2],[106,2],[160,1],[201,1]] as const satisfies readonly Row[];
const pine1Rows=[[101,3],[106,2],[160,1],[201,1]] as const satisfies readonly Row[];
const pine2Rows=[[101,4],[106,2],[160,1],[201,1]] as const satisfies readonly Row[];
const swordRows=[[106,2],[201,1],[711,1]] as const satisfies readonly Row[];
const groundRows=[[106,2],[201,1]] as const satisfies readonly Row[];

const safe=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;

function exact(image:OriginalOwn711WorkBag,rows:readonly Row[],total:number):boolean{
  return image.counts instanceof Map&&image.total===total&&image.counts.size===rows.length&&
    rows.every(([itemId,count])=>image.counts.get(itemId)===count);
}

/** Old level-one *item* capacity and table only. Eight load slots are
 * 160 pieces in this actual frozen source; the recipe order does not
 * depend on being at capacity. No actual grant or out-of-scope output. */
export function originalOwn711InitialStarterGoods(capacity:number):OriginalOwn711WorkBag|null{
  const original=carryItemCapacity(carryCapacityOfLevel(1));
  if(original!==160||capacity!==original)return null;
  const plan=planStartingInventory(capacity);
  if(!plan.ok||plan.capacity!==original||plan.total!==7||plan.truncated.length!==0||
     plan.granted.length!==starterRows.length||!starterRows.every(([id,n],i)=>
       plan.granted[i]?.itemId===id&&plan.granted[i]?.count===n))return null;
  return Object.freeze({counts:new Map<number,number>(plan.granted.map(({itemId,count})=>[itemId,count] as const)),total:plan.total});
}

/** A logical pair after the native reader has proven both sources.
 * The argument ownGround is not a ground receipt. An unknown physical
 * source must not call this reader with a synthesized zero. */
export function originalOwn711LogicalWorkStage(image:OriginalOwn711WorkBag,ownGround:0|1):OriginalOwn711WorkStage|null{
  if(ownGround===1)return exact(image,groundRows,3)?'sword-ground':null;
  if(ownGround!==0)return null;
  if(exact(image,starterRows,7))return 'starter-bag';
  if(exact(image,ropeRows,6))return 'rope-made';
  if(exact(image,pine1Rows,7))return 'one-pine';
  if(exact(image,pine2Rows,8))return 'two-pines';
  if(exact(image,swordRows,4))return 'sword-held';
  return null;
}

function originalWorkRecipe(itemId:160|711,counts:ReadonlyMap<number,number>):readonly OriginalOwn711PlainInventoryOp[]|null{
  const def=ITEM_BY_ID.get(itemId);
  if(!def||def.station!==502||def.recipeAnyTag!==undefined||!def.recipe||
     (def.output!==undefined&&def.output!==1))return null;
  const exactOld=itemId===160?[[118,2]] as const:[[101,4],[160,1]] as const;
  if(Object.keys(def.recipe).length!==exactOld.length||!exactOld.every(([id,n])=>def.recipe?.[id]===n))return null;
  const actual=matchRecipeByTags(itemId,Object.fromEntries(counts));
  if(!actual.ok||Object.keys(actual.consumed).length!==exactOld.length||
     !exactOld.every(([id,n])=>actual.consumed[id]===n))return null;
  const spent=Object.entries(actual.consumed).map(([id,n])=>Object.freeze({itemId:Number(id),delta:-n}));
  if(spent.length!==exactOld.length||spent.some((v,i)=>v.itemId!==exactOld[i]?.[0]||v.delta!==-exactOld[i]![1]))return null;
  return Object.freeze([...spent,Object.freeze({itemId,delta:1})]);
}

/** Plan one approved existing source operation, never arbitrary item changes.
 * Exact stage rejects duplicate production before any material/AC call.
 * The only sword unit can leave and reenter the bag, never auto-equip. */
export function draftOriginalOwn711WorkBatch(op:OriginalOwn711WorkOp,image:OriginalOwn711WorkBag,ownGround:0|1,
    capacity:number):OriginalOwn711WorkBatch|null{
  if(!safe(capacity)||capacity<carryItemCapacity(carryCapacityOfLevel(1))||image.total>capacity)return null;
  const beforeStage=originalOwn711LogicalWorkStage(image,ownGround);
  if(beforeStage===null)return null;
  let next:OriginalOwn711WorkStage,ground:0|1=0,ops:readonly OriginalOwn711PlainInventoryOp[]|null,
    source:OriginalOwn711WorkBatch['source']=null;
  switch(op){
    case 'rope':
      if(beforeStage!=='starter-bag')return null;
      next='rope-made';ops=originalWorkRecipe(160,image.counts);
      source=Object.freeze({itemId:160,purpose:'craft'});break;
    case 'gather-pine':
      if((beforeStage!=='rope-made'&&beforeStage!=='one-pine')||image.counts.get(201)!==1||
         !ITEM_BY_ID.has(101)||!ITEM_BY_ID.has(201))return null;
      next=beforeStage==='rope-made'?'one-pine':'two-pines';
      ops=Object.freeze([Object.freeze({itemId:101,delta:1})]);
      source=Object.freeze({itemId:101,purpose:'gather'});break;
    case 'sword':
      if(beforeStage!=='two-pines')return null;
      next='sword-held';ops=originalWorkRecipe(711,image.counts);
      source=Object.freeze({itemId:711,purpose:'craft'});break;
    case 'drop-sword':
      if(beforeStage!=='sword-held')return null;
      next='sword-ground';ground=1;
      ops=Object.freeze([Object.freeze({itemId:711,delta:-1})]);break;
    case 'take-sword':
      if(beforeStage!=='sword-ground')return null;
      next='sword-held';
      ops=Object.freeze([Object.freeze({itemId:711,delta:1})]);
      source=Object.freeze({itemId:711,purpose:'pickup'});break;
    default:return null;
  }
  if(ops===null)return null;
  const counts=new Map(image.counts),before=Object.freeze({counts:new Map(image.counts),total:image.total});
  let total=image.total;
  for(const {itemId,delta} of ops){
    const n=(counts.get(itemId)??0)+delta;
    if(!safe(n))return null;
    if(n===0)counts.delete(itemId);else counts.set(itemId,n);
    total+=delta;
    if(!safe(total))return null;
  }
  const after=Object.freeze({counts,total});
  if(total>capacity||originalOwn711LogicalWorkStage(after,ground)!==next)return null;
  return Object.freeze({op,beforeStage,afterStage:next,before,after,ops,source});
}

/** Bobo-only original material and equipped-unit provenance. Frozen records
 * are evidence, not permission; actual Room, World and SQLite prove every leg. */
import { ITEM_BY_ID,matchRecipeByTags } from '../../../shared/constants/items.ts';
import { ItemCategory } from '../../../shared/types/entities.ts';
import { OBJ_MASK } from '../../../shared/types/tile.ts';
import { overworld,overworldCell } from '../../../shared/world/overworld.ts';
import type { BoboLootIdentity } from '../bosses/original_ordinary_meadow_bobo.ts';

export const BOBO_MILL=Object.freeze({id:509,x:155,y:259,out:163});
export const BOBO_OVEN=Object.freeze({id:508,x:281,y:387,out:734});
export const BOBO_ALTAR=Object.freeze({x:212,y:312,z:1});
export const BOBO_EXTRA_IDS=Object.freeze([123,128,163,704,719,727,734] as const);
export type BoboExtraId=typeof BOBO_EXTRA_IDS[number];
export type BoboMaterial=123|128;
export type BoboGear=Readonly<{weapon:0|719;armor:0|727}>;
export const BOBO_EMPTY_GEAR:BoboGear=Object.freeze({weapon:0,armor:0});
export const BOBO_EQUIP_KINDS=Object.freeze(['bobo-equip-hammer','bobo-unequip-hammer','bobo-equip-armor','bobo-unequip-armor'] as const);
export type BoboEquipAction=typeof BOBO_EQUIP_KINDS[number];
export type BoboCraftKind='bobo-mill'|'bobo-bake';
export type BoboEconOffer=Readonly<
  {kind:'bobo-gather';x:number;y:number;itemId:BoboMaterial}|
  {kind:BoboCraftKind|BoboEquipAction}|
  {kind:'bobo-pickup';drop:BoboLootIdentity}
>;
type Base=Readonly<{ref:string;frame:number}>;
export type BoboGather=Base&Readonly<{kind:'bobo-gather';x:number;y:number;itemId:BoboMaterial;before:number;after:number;due:number}>;
export type BoboEconomyEvent=BoboGather|
  (Base&Readonly<{kind:'bobo-mill';wheat:readonly [string,string]}>)|
  (Base&Readonly<{kind:'bobo-bake';honey:readonly string[];flour:readonly string[];berries:readonly string[]}>)|
  (Base&Readonly<{kind:'bobo-pay';attemptId:string;offeringRef:string}>)|
  (Base&Readonly<{kind:'bobo-pickup';drop:BoboLootIdentity;countBefore:number}>)|
  (Base&Readonly<{kind:BoboEquipAction}>);
type Cold=Readonly<{frame:number;hp:number;maxHp:number}>;
export type BoboEconImage=Readonly<{v:1;events:readonly BoboEconomyEvent[];cold:Cold|null}>;
export const EMPTY_BOBO_ECON:BoboEconImage=Object.freeze({v:1,events:Object.freeze([]),cold:null});
export const BOBO_MAX_EVENTS=8_192;
const MAX_RAW=2_097_152;
const uuidRE=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const actionRE=/^[0-9a-f]{32}:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type Obj=Record<string,unknown>;
const obj=(v:unknown):v is Obj=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
function exact(v:unknown,keys:readonly string[]):v is Obj{
  return obj(v)&&Object.keys(v).length===keys.length&&keys.every((k,i)=>Object.keys(v)[i]===k);
}
export const boboCount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const frameOf=(v:unknown):v is number=>boboCount(v)&&v<=0xffffffff;
const coord=(v:unknown):v is number=>boboCount(v)&&v<512;
const point=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<512&&!Object.is(v,-0);
const ref=(v:unknown):v is string=>typeof v==='string'&&v.length===69&&actionRE.test(v);
export const boboAttemptId=(v:unknown):v is string=>typeof v==='string'&&v.length===36&&uuidRE.test(v);
function activePositive(v:unknown):v is number{return typeof v==='number'&&Number.isFinite(v)&&v>0;}
export function readBoboEconomyLootIdentity(v:unknown):BoboLootIdentity|null{
  if(!exact(v,['ref','attemptId','itemId','x','y','originalCount'])||!boboAttemptId(v.attemptId)||
     (v.itemId!==704&&v.itemId!==719&&v.itemId!==727)||v.ref!==v.attemptId+':'+v.itemId||
     !point(v.x)||!point(v.y)||!boboCount(v.originalCount)||v.originalCount<1)return null;
  return Object.freeze({ref:v.ref,attemptId:v.attemptId,itemId:v.itemId,x:v.x,y:v.y,originalCount:v.originalCount});
}
export function boboAuthoredMaterial(x:number,y:number,itemId:BoboMaterial):Readonly<{before:number;after:number}>|null{
  if(!coord(x)||!coord(y)||ITEM_BY_ID.get(itemId)?.category!==ItemCategory.NATURAL)return null;
  const map=overworld('v1'),c=overworldCell(map,x,y);
  if(map.size!==512||!c||c.obj!==itemId)return null;
  const before=map.tiles[y*512+x]!;
  return Object.freeze({before,after:((before&~OBJ_MASK)>>>0)});
}
export function matchesBoboOriginalRecipe(kind:BoboCraftKind,bag:ReadonlyMap<number,number>):boolean{
  const f=kind==='bobo-mill'?BOBO_MILL:BOBO_OVEN;
  const wanted=kind==='bobo-mill'?{123:2} as Record<number,number>:{121:20,128:5,163:5};
  const def=ITEM_BY_ID.get(f.out),src=def?.recipe;
  if(!def||def.station!==f.id||!src||def.recipeAnyTag!==undefined||(def.output??1)!==1||
     Object.keys(src).length!==Object.keys(wanted).length||
     !Object.entries(wanted).every(([i,n])=>src[Number(i)]===n))return false;
  const result=matchRecipeByTags(f.out,Object.fromEntries(bag)),got=result.ok?result.consumed:null;
  return !!got&&Object.keys(got).length===Object.keys(wanted).length&&Object.entries(wanted).every(([i,n])=>got[Number(i)]===n);
}
type LootReplay=Readonly<{identity:BoboLootIdentity;taken:number}>;
export type BoboEconReplay=Readonly<{image:BoboEconImage;gear:BoboGear;counts:ReadonlyMap<number,number>;
  wheat:readonly string[];honey:readonly string[];flour:readonly string[];offerings:readonly string[];
  paid:ReadonlyMap<string,string>;picked:ReadonlyMap<string,LootReplay>;bakes:ReadonlyMap<string,readonly string[]>}>;
const listRefs=(v:unknown,n:number):v is string[]=>Array.isArray(v)&&v.length===n&&v.every(ref)&&new Set(v).size===n;
const sameList=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((x,i)=>x===b[i]);
function debit(q:Set<string>,ids:readonly string[]):boolean{
  const first=[...q].slice(0,ids.length);
  if(!sameList(first,ids))return false;
  for(const id of ids)q.delete(id);
  return true;
}
export function readBoboEconWord(raw:unknown):BoboEconReplay|null{
  if(typeof raw!=='string'||raw.length>MAX_RAW)return null;
  try{
    const parsed:unknown=JSON.parse(raw);
    if(!exact(parsed,['v','events','cold'])||parsed.v!==1||!Array.isArray(parsed.events)||parsed.events.length>BOBO_MAX_EVENTS)return null;
    const unique=new Set<string>(),wheat=new Set<string>(),honey=new Set<string>(),flour=new Set<string>(),offerings=new Set<string>(),
      paid=new Map<string,string>(),picked=new Map<string,LootReplay>(),bakes=new Map<string,readonly string[]>(),
      berries=new Set<string>(),gathered=new Map<number,number>(),counts=new Map<number,number>(),events:BoboEconomyEvent[]=[];
    let frame=0,weapon:BoboGear['weapon']=0,armor:BoboGear['armor']=0;
    for(const e of parsed.events as unknown[]){
      if(!obj(e)||!ref(e.ref)||unique.has(e.ref)||!frameOf(e.frame)||e.frame<frame)return null;
      unique.add(e.ref);frame=e.frame;
      const common={ref:e.ref,frame:e.frame};
      if(e.kind==='bobo-gather'&&exact(e,['kind','ref','frame','x','y','itemId','before','after','due'])){
        if(!coord(e.x)||!coord(e.y)||(e.itemId!==123&&e.itemId!==128)||!frameOf(e.due)||e.due<=frame)return null;
        const source=boboAuthoredMaterial(e.x,e.y,e.itemId),cell=e.y*512+e.x;
        if(!source||source.before!==e.before||source.after!==e.after||frame<(gathered.get(cell)??0))return null;
        gathered.set(cell,e.due);(e.itemId===123?wheat:honey).add(e.ref);
        events.push(Object.freeze({kind:e.kind,...common,x:e.x,y:e.y,itemId:e.itemId,before:source.before,after:source.after,due:e.due}));
      }else if(e.kind==='bobo-mill'&&exact(e,['kind','ref','frame','wheat'])){
        if(!listRefs(e.wheat,2)||!debit(wheat,e.wheat))return null;
        flour.add(e.ref);
        events.push(Object.freeze({kind:e.kind,...common,wheat:Object.freeze([e.wheat[0]!,e.wheat[1]!] as const)}));
      }else if(e.kind==='bobo-bake'&&exact(e,['kind','ref','frame','honey','flour','berries'])){
        if(!listRefs(e.honey,5)||!listRefs(e.flour,5)||!listRefs(e.berries,20)||e.berries.some(r=>berries.has(r))||
           !debit(honey,e.honey)||!debit(flour,e.flour))return null;
        for(const id of e.berries)berries.add(id);
        const used=Object.freeze([...e.berries]);
        bakes.set(e.ref,used);offerings.add(e.ref);
        events.push(Object.freeze({kind:e.kind,...common,honey:Object.freeze([...e.honey]),flour:Object.freeze([...e.flour]),berries:used}));
      }else if(e.kind==='bobo-pay'&&exact(e,['kind','ref','frame','attemptId','offeringRef'])){
        if(!boboAttemptId(e.attemptId)||paid.has(e.attemptId)||!ref(e.offeringRef)||!debit(offerings,[e.offeringRef]))return null;
        paid.set(e.attemptId,e.ref);
        events.push(Object.freeze({kind:e.kind,...common,attemptId:e.attemptId,offeringRef:e.offeringRef}));
      }else if(e.kind==='bobo-pickup'&&exact(e,['kind','ref','frame','drop','countBefore'])){
        const d=readBoboEconomyLootIdentity(e.drop);
        if(!d||!paid.has(d.attemptId))return null;
        const prior=picked.get(d.ref),already=prior?.taken??0;
        if(e.countBefore!==d.originalCount-already||!boboCount(e.countBefore)||e.countBefore===0||
           prior&&JSON.stringify(prior.identity)!==JSON.stringify(d))return null;
        picked.set(d.ref,Object.freeze({identity:d,taken:already+1}));
        counts.set(d.itemId,(counts.get(d.itemId)??0)+1);
        events.push(Object.freeze({kind:e.kind,...common,drop:d,countBefore:e.countBefore}));
      }else if(exact(e,['kind','ref','frame'])){
        if(e.kind==='bobo-equip-hammer'&&weapon===0&&(counts.get(719)??0)>0)weapon=719;
        else if(e.kind==='bobo-unequip-hammer'&&weapon===719)weapon=0;
        else if(e.kind==='bobo-equip-armor'&&armor===0&&(counts.get(727)??0)>0)armor=727;
        else if(e.kind==='bobo-unequip-armor'&&armor===727)armor=0;
        else return null;
        events.push(Object.freeze({kind:e.kind,...common}));
      }else return null;
    }
    for(const [id,n] of [[123,wheat.size],[128,honey.size],[163,flour.size],[734,offerings.size]] as const)if(n)counts.set(id,n);
    let cold:Cold|null=null;
    if(parsed.cold!==null){
      const c=parsed.cold;
      if(!exact(c,['frame','hp','maxHp'])||!frameOf(c.frame)||c.frame<frame||!activePositive(c.hp)||c.hp<1||
         !boboCount(c.maxHp)||c.maxHp<c.hp)return null;
      cold=Object.freeze({frame:c.frame,hp:c.hp,maxHp:c.maxHp});
    }
    const image=Object.freeze({v:1 as const,events:Object.freeze(events),cold});
    if(JSON.stringify(image)!==raw)return null;
    return Object.freeze({image,gear:Object.freeze({weapon,armor}),counts,wheat:Object.freeze([...wheat]),
      honey:Object.freeze([...honey]),flour:Object.freeze([...flour]),offerings:Object.freeze([...offerings]),paid,picked,bakes});
  }catch{return null;}
}
export function appendBoboEcon(prior:BoboEconReplay,event:BoboEconomyEvent):BoboEconReplay|null{
  if(prior.image.events.length>=BOBO_MAX_EVENTS)return null;
  return readBoboEconWord(JSON.stringify({v:1,events:[...prior.image.events,event],cold:null}));
}

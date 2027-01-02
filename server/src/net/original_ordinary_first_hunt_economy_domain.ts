/** Server-only economy evidence for the explicitly selected first-hunt file.
 * Replay proves provenance; a state, identifier or number is not authority.
 * The actual File root, native World legs and Room AC own all mutations. */
import { ITEM_BY_ID,matchRecipeByTags } from '../../../shared/constants/items.ts';
import { TICK_HZ,SLOW_TICK_HZ } from '../../../shared/types/physics.ts';
import { growthDropIdentity,type GrowthDropIdentity } from '../combat/original_ordinary_growth_combat.ts';
import { CookBranch,FOOD_BY_ID,SOUP_POT_ID,foodBuffFrom,type FoodBuff } from '../combat/cooking.ts';

export const FIRST_HUNT_TEA=601;
export const FIRST_HUNT_BERRY=121;
export const FIRST_HUNT_POT_X=270;
export const FIRST_HUNT_POT_Y=251;
export const FIRST_HUNT_POT=506;
export const FIRST_HUNT_ECON_MAX_WORD=2_097_152;
const MAX_EVENTS=8_192;
const SLOW_FRAMES=TICK_HZ/SLOW_TICK_HZ;
const ACTION_KEY=/^[0-9a-f]{32}:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const growthSafeCount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const positive=(v:unknown):v is number=>growthSafeCount(v)&&v>0;
type Word=Record<string,unknown>;
const word=(v:unknown):v is Word=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const shape=(v:unknown,keys:readonly string[]):v is Word=>word(v)&&Object.keys(v).length===keys.length&&keys.every((k,i)=>Object.keys(v)[i]===k);
export function canonicalGrowthDrop(d:unknown):GrowthDropIdentity|null{
  if(!growthDropIdentity(d))return null;
  return Object.freeze({ref:d.ref,lifeRef:d.lifeRef,itemId:d.itemId,x:d.x,y:d.y});
}
type Pick=Readonly<{kind:'pickup';ref:string;frame:number;drop:GrowthDropIdentity}>;
type Make=Readonly<{kind:'make-tea';ref:string;frame:number;berries:readonly [string,string]}>;
type Drink=Readonly<{kind:'drink-tea';ref:string;frame:number;brewRef:string;
  hpBefore:number;hpAfter:number;maxHp:number;healedHp:number}>;
type BoboBerries=Readonly<{kind:'bobo-bake-berries';ref:string;frame:number;berries:readonly string[]}>;
export type GrowthEconEvent=Pick|Make|Drink|BoboBerries;
export type GrowthTeaDose=Readonly<{ref:string;remainingSec:number}>;
type ColdTea=Readonly<{frame:number;hp:number;maxHp:number;doses:readonly GrowthTeaDose[]}>;
export type GrowthEconImage=Readonly<{v:1;events:readonly GrowthEconEvent[];cold:ColdTea|null}>;
export type GrowthEconReplay=Readonly<{image:GrowthEconImage;picked:ReadonlyMap<string,GrowthDropIdentity>;
  berries:readonly string[];brews:readonly string[];drinks:readonly Drink[];counts:ReadonlyMap<number,number>;boboBakes:ReadonlyMap<string,readonly string[]>;bobo:boolean}>;
export const EMPTY_GROWTH_ECON:GrowthEconImage=Object.freeze({v:1,events:Object.freeze([]),cold:null});
const frame=(f:unknown):f is number=>growthSafeCount(f)&&f<=0xffffffff;
const ref=(r:unknown):r is string=>typeof r==='string'&&r.length===69&&ACTION_KEY.test(r);
const hp=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
export function growthTeaDefinition(){
  const food=FOOD_BY_ID.get(FIRST_HUNT_TEA);
  return food&&FOOD_BY_ID.get(FIRST_HUNT_TEA)===food&&SOUP_POT_ID===FIRST_HUNT_POT&&food.id===FIRST_HUNT_TEA&&
    food.branch===CookBranch.NORMAL&&food.station===SOUP_POT_ID&&food.durationSec===600&&food.instantHealHp===40&&
    food.statMods.moveMul===1.15&&Object.keys(food.statMods).length===1&&food.flags.drink===1&&
    Object.keys(food.flags).length===1?food:null;
}
export function matchesGrowthTeaRecipe(bag:ReadonlyMap<number,number>):boolean{
  const def=ITEM_BY_ID.get(FIRST_HUNT_TEA),r=def?.recipe;
  if(!growthTeaDefinition()||def?.station!==FIRST_HUNT_POT||!r||Object.keys(r).length!==1||
    r[FIRST_HUNT_BERRY]!==2||def.recipeAnyTag!==undefined||(def.output??1)!==1)return false;
  const actual=matchRecipeByTags(FIRST_HUNT_TEA,Object.fromEntries(bag)),spent=actual.ok?actual.consumed:null;
  return !!spent&&Object.keys(spent).length===1&&spent[FIRST_HUNT_BERRY]===2;
}
export function growthTeaNativeBuff(remainingSec:number):FoodBuff|null{
  const d=growthTeaDefinition();
  if(!d||typeof remainingSec!=='number'||!Number.isFinite(remainingSec)||remainingSec<=0||remainingSec>d.durationSec||
    !positive(remainingSec*SLOW_TICK_HZ))return null;
  return {...foodBuffFrom(d),remainingSec};
}
export function growthTeaNativeWire(b:FoodBuff):number|null{
  const next=growthTeaNativeBuff(b.remainingSec);
  return next&&JSON.stringify(b)===JSON.stringify(next)?next.remainingSec:null;
}
export function expectedGrowthTeaDoses(drinks:readonly Drink[],at:number):readonly GrowthTeaDose[]|null{
  const def=growthTeaDefinition();
  if(!def||!frame(at)||!positive(SLOW_FRAMES))return null;
  const out:GrowthTeaDose[]=[];
  for(const d of drinks){
    if(!frame(d.frame)||d.frame>at)return null;
    const elapsed=Math.floor(at/SLOW_FRAMES)-Math.floor(d.frame/SLOW_FRAMES);
    const remainingSec=def.durationSec-elapsed/SLOW_TICK_HZ;
    if(remainingSec>0)out.push(Object.freeze({ref:d.ref,remainingSec}));
  }
  return Object.freeze(out);
}
export function readGrowthEconWord(raw:unknown,allowBobo=false):GrowthEconReplay|null{
  if(typeof raw!=='string'||raw.length>FIRST_HUNT_ECON_MAX_WORD)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!shape(v,['v','events','cold'])||v.v!==1||!Array.isArray(v.events)||v.events.length>MAX_EVENTS)return null;
    const events:GrowthEconEvent[]=[],drinks:Drink[]=[],used=new Set<string>(),picked=new Map<string,GrowthDropIdentity>(),
      lifeGoods=new Set<string>(),berries=new Map<string,GrowthDropIdentity>(),brews=new Set<string>(),counts=new Map<number,number>();
    const boboBakes=new Map<string,readonly string[]>();
    let priorFrame=0;
    for(const e of v.events as unknown[]){
      if(!word(e)||!ref(e.ref)||used.has(e.ref)||!frame(e.frame)||e.frame<priorFrame)return null;
      used.add(e.ref);priorFrame=e.frame;
      if(e.kind==='pickup'&&shape(e,['kind','ref','frame','drop'])){
        const q=canonicalGrowthDrop(e.drop);
        if(!q||JSON.stringify(q)!==JSON.stringify(e.drop)||picked.has(q.ref))return null;
        const lifeItem=q.lifeRef+'|'+q.itemId;
        if(lifeGoods.has(lifeItem))return null;
        lifeGoods.add(lifeItem);picked.set(q.ref,q);
        if(q.itemId===FIRST_HUNT_BERRY)berries.set(q.ref,q);
        counts.set(q.itemId,(counts.get(q.itemId)??0)+1);
        events.push(Object.freeze({kind:e.kind,ref:e.ref,frame:e.frame,drop:q}));
      }else if(e.kind==='make-tea'&&shape(e,['kind','ref','frame','berries'])){
        if(!Array.isArray(e.berries)||e.berries.length!==2)return null;
        const fifo=berries.keys(),first=fifo.next().value,second=fifo.next().value;
        if(!first||!second||first!==e.berries[0]||second!==e.berries[1]||
          berries.get(first)?.lifeRef===berries.get(second)?.lifeRef)return null;
        berries.delete(first);berries.delete(second);brews.add(e.ref);
        const stock=(counts.get(FIRST_HUNT_BERRY)??0)-2;
        if(stock<0)return null;
        if(stock===0)counts.delete(FIRST_HUNT_BERRY);else counts.set(FIRST_HUNT_BERRY,stock);
        counts.set(FIRST_HUNT_TEA,(counts.get(FIRST_HUNT_TEA)??0)+1);
        events.push(Object.freeze({kind:e.kind,ref:e.ref,frame:e.frame,berries:Object.freeze([first,second] as const)}));
      }else if(allowBobo&&e.kind==='bobo-bake-berries'&&shape(e,['kind','ref','frame','berries'])){
        const first=[...berries.keys()].slice(0,20),submitted=e.berries;
        if(first.length!==20||!Array.isArray(submitted)||submitted.length!==20||first.some((r,i)=>r!==submitted[i]))return null;
        for(const r of first)berries.delete(r);
        const stock=(counts.get(FIRST_HUNT_BERRY)??0)-20;if(stock<0)return null;
        if(stock===0)counts.delete(FIRST_HUNT_BERRY);else counts.set(FIRST_HUNT_BERRY,stock);
        const spent=Object.freeze(first);boboBakes.set(e.ref,spent);
        events.push(Object.freeze({kind:e.kind,ref:e.ref,frame:e.frame,berries:spent}));
      }else if(e.kind==='drink-tea'&&shape(e,['kind','ref','frame','brewRef','hpBefore','hpAfter','maxHp','healedHp'])){
        const real=growthTeaDefinition();
        if(!real||!ref(e.brewRef)||brews.keys().next().value!==e.brewRef||!hp(e.hpBefore)||!hp(e.hpAfter)||
          !positive(e.maxHp)||e.hpBefore>e.maxHp||e.hpAfter!==Math.min(e.maxHp,e.hpBefore+real.instantHealHp)||
          e.healedHp!==e.hpAfter-e.hpBefore)return null;
        brews.delete(e.brewRef);
        const stock=(counts.get(FIRST_HUNT_TEA)??0)-1;
        if(stock<0)return null;
        if(stock===0)counts.delete(FIRST_HUNT_TEA);else counts.set(FIRST_HUNT_TEA,stock);
        const d=Object.freeze({kind:e.kind,ref:e.ref,frame:e.frame,brewRef:e.brewRef,
          hpBefore:e.hpBefore,hpAfter:e.hpAfter,maxHp:e.maxHp,healedHp:e.hpAfter-e.hpBefore});
        events.push(d);drinks.push(d);
      }else return null;
    }
    let cold:ColdTea|null=null;
    if(v.cold!==null){
      if(!shape(v.cold,['frame','hp','maxHp','doses'])||!frame(v.cold.frame)||v.cold.frame<priorFrame||
        !hp(v.cold.hp)||!positive(v.cold.maxHp)||v.cold.hp>v.cold.maxHp||Math.trunc(v.cold.hp)<1)return null;
      const exact=expectedGrowthTeaDoses(drinks,v.cold.frame);
      if(!exact||JSON.stringify(exact)!==JSON.stringify(v.cold.doses))return null;
      cold=Object.freeze({frame:v.cold.frame,hp:v.cold.hp,maxHp:v.cold.maxHp,doses:exact});
    }
    const image=Object.freeze({v:1 as const,events:Object.freeze(events),cold});
    if(JSON.stringify(image)!==raw)return null;
    return Object.freeze({image,picked,berries:Object.freeze([...berries.keys()]),brews:Object.freeze([...brews]),
      drinks:Object.freeze(drinks),counts,boboBakes,bobo:allowBobo});
  }catch{return null;}
}
export function appendGrowthEcon(prior:GrowthEconReplay,event:GrowthEconEvent){
  if(prior.image.events.length>=MAX_EVENTS)return null;
  return readGrowthEconWord(JSON.stringify({v:1,events:[...prior.image.events,event],cold:null}),prior.bobo);
}
export function growthEconomyHasCapacity(prior:GrowthEconReplay,actionRef:string){
  return ref(actionRef)&&prior.image.events.length<MAX_EVENTS&&!prior.image.events.some(e=>e.ref===actionRef);
}

/** Pure cut and frame rules for the separately selected native meadow first
 * boss. No token authority, inventory mutation, network or room assignment. */
import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';
import { ORDINARY_MEADOW_BOBO_P1 } from '../../../shared/content/ordinary_meadow_bobo_first_ring.ts';
import { TICK_HZ,type DynamicBody } from '../../../shared/types/physics.ts';
import { growthProgressFact,growthRecordRef,growthWorldGeneration,originalGrowthSlime,
  projectOriginalGrowthProgress,sameOriginalGrowthProgress,type GrowthNativePhase,type GrowthProgress
} from '../combat/original_ordinary_growth_combat.ts';
import { createProgress,gainExp } from '../combat/progression.ts';
import { rollPersonalLoot,RAID_PARTICIPATION_RADIUS } from './raid.ts';
import { CAST_INTERVAL_SEC,JELLY_SPLIT_COUNT,skillWarnGeoms,type BossState } from './phases.ts';
import { WarnShape,type WarnGeom } from '../mobs/geometry.ts';

export const BOBO=ORDINARY_MEADOW_BOBO_P1;
/** Frozen observed stock ordinary SlimeAi locomotion (behaviors.ts). */
export const BOBO_STOCK_SLIME_MOVE_SPEED=3.0;
export const BOBO_SPLIT_FRAMES=10*TICK_HZ;
export const BOBO_P3_WINDUP=1.5*TICK_HZ;
export const BOBO_LOOT_ITEMS=Object.freeze([704,719,727] as const);
export type BoboLootItem=typeof BOBO_LOOT_ITEMS[number];
export type BoboTarget='boss'|0|1|2|3|4|5;
export type BoboOperation=Readonly<{epoch:string;id:string}>&(
  Readonly<{kind:'bobo-summon'}>|
  Readonly<{kind:'bobo-leave';attemptId:string}>|
  Readonly<{kind:'bobo-strike';attemptId:string;target:BoboTarget;revision:number}>);
export type BoboLootIdentity=Readonly<{ref:string;attemptId:string;itemId:BoboLootItem;x:number;y:number;originalCount:number}>;
export type BoboLootRow=Readonly<{identity:BoboLootIdentity;index:number|null;remaining:number}>;
export type BoboLootCut=readonly BoboLootRow[];
export type BoboLootStaging=Readonly<{identity:BoboLootIdentity;countBefore:number;stageTake():boolean;after(phase:GrowthNativePhase):boolean}>;
export type BoboVictory=Readonly<{
  x:number;y:number;damage:number;share:number;credited:number;progressBefore:GrowthProgress;progressAfter:GrowthProgress;
  drops:readonly BoboLootIdentity[];
}>;
export type BoboCombatFact=Readonly<{epoch:string;id:string;frame:number;attemptId:string}>&(
  Readonly<{kind:'bobo-summon'}>|
  Readonly<{kind:'bobo-leave';reason:'walked-out'|'respawned';exitFrame:number}>|
  Readonly<{kind:'bobo-strike';target:BoboTarget;revision:number;hpBefore:number;hpAfter:number;victory:BoboVictory|null}>);

export const boboSafe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
export const boboNumber=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const hp=(v:unknown,max:number):v is number=>boboNumber(v)&&v>=0&&v<=max&&!Object.is(v,-0);
const coord=(v:unknown):v is number=>hp(v,512)&&v<512;
export const boboExact=(v:unknown,ks:readonly string[]):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&
  Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===ks.length&&ks.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);return !!d&&d.enumerable&&'value' in d;
  });
const dense=(v:unknown,max:number):v is unknown[]=>Array.isArray(v)&&Object.getPrototypeOf(v)===Array.prototype&&
  v.length<=max&&Reflect.ownKeys(v).length===v.length+1&&Array.from({length:v.length},(_,i)=>Object.getOwnPropertyDescriptor(v,i))
    .every(d=>!!d&&d.enumerable&&'value' in d);
export const boboLootItem=(v:unknown):v is BoboLootItem=>v===704||v===719||v===727;
export const boboTarget=(v:unknown):v is BoboTarget=>v==='boss'||boboSafe(v)&&v<6;
export const boboSlot=(v:unknown):v is Exclude<BoboTarget,'boss'>=>boboSafe(v)&&v<6;
export function originalMeadowBoboDefinition(){
  const def=BOSS_BY_ID.get(BOBO.boss),slime=originalGrowthSlime();
  return def?.id===BOBO.boss&&def.biome==='MEADOW'&&def.level===5&&def.baseHp===2500&&def.exp===800&&
    def.summonItem===BOBO.item&&def.phases.length===3&&[1,.5,.25].every((v,i)=>def.phases[i]?.hpThreshold===v)&&
    def.loot.length===3&&BOBO_LOOT_ITEMS.every((v,i)=>def.loot[i]===v)&&
    slime?.hp===90&&JELLY_SPLIT_COUNT===6&&TICK_HZ===32?Object.freeze({def,slime}):null;
}
export function boboOperation(v:unknown):v is BoboOperation {
  if(v===null||typeof v!=='object')return false;
  const k=Object.getOwnPropertyDescriptor(v,'kind')?.value;
  const base=['kind','epoch','id'];
  const keys=k==='bobo-summon'?base:k==='bobo-leave'?[...base,'attemptId']:
    k==='bobo-strike'?[...base,'attemptId','target','revision']:null;
  return !!keys&&boboExact(v,keys)&&growthRecordRef(v.epoch)&&growthWorldGeneration(v.id)&&
    (k==='bobo-summon'||growthWorldGeneration(v.attemptId))&&
    (k!=='bobo-strike'||boboTarget(v.target)&&boboSafe(v.revision));
}
export function boboLootIdentity(v:unknown):v is BoboLootIdentity{
  return boboExact(v,['ref','attemptId','itemId','x','y','originalCount'])&&growthWorldGeneration(v.attemptId)&&
    boboLootItem(v.itemId)&&v.ref===v.attemptId+':'+v.itemId&&coord(v.x)&&coord(v.y)&&boboSafe(v.originalCount)&&v.originalCount>0;
}
export function boboLootCut(v:unknown):v is BoboLootCut{
  if(!dense(v,4095))return false;
  const refs=new Set<string>(),indices=new Set<number>();
  for(const e of v){
    if(!boboExact(e,['identity','index','remaining'])||!boboLootIdentity(e.identity)||refs.has(e.identity.ref)||
      !boboSafe(e.remaining)||e.remaining>e.identity.originalCount||
      (e.index===null?e.remaining!==0:!boboSafe(e.index)||e.remaining<1||indices.has(e.index)))return false;
    refs.add(e.identity.ref);if(boboSafe(e.index))indices.add(e.index);
  }
  return true;
}
/** Actual solo root uses the same original raid algorithm, including
 * its deterministic per-owner scatter and existing quantity roll. */
export function boboRoll(owner:string,x:number,y:number,damage:number){
  if(typeof owner!=='string'||owner.length===0||!coord(x)||!coord(y)||
    !boboNumber(damage)||damage<=0||Math.hypot(x-BOBO.x,y-BOBO.y)>RAID_PARTICIPATION_RADIUS||
    !originalMeadowBoboDefinition())return null;
  const orbs=rollPersonalLoot(BOBO.boss,[{id:owner,contributed:true,damageDealt:damage,x,y}]);
  const o=orbs[0];
  return orbs.length===1&&o?.ownerId===owner&&o.exp===800&&coord(o.x)&&coord(o.y)&&o.entries.length===3&&
    o.entries.every((e,i)=>e.itemId===BOBO_LOOT_ITEMS[i]&&boboSafe(e.count)&&e.count>0)?o:null;
}
export function boboVictory(owner:string,id:string,v:unknown):v is BoboVictory{
  if(!boboExact(v,['x','y','damage','share','credited','progressBefore','progressAfter','drops'])||
     !coord(v.x)||!coord(v.y)||!boboNumber(v.damage)||
     !boboSafe(v.credited)||!growthProgressFact(v.progressBefore)||!growthProgressFact(v.progressAfter)||
     !dense(v.drops,3)||v.drops.length!==3)return false;
  const roll=boboRoll(owner,v.x,v.y,v.damage);
  if(!roll||v.share!==roll.exp)return false;
  const p=createProgress(owner),b=v.progressBefore;
  const award=gainExp({...p,level:b.level,exp:b.exp,totalExp:b.totalExp},roll.exp);
  const projected=projectOriginalGrowthProgress(owner,award.progress);
  return award.gained===v.credited&&projected!==null&&sameOriginalGrowthProgress(projected,v.progressAfter)&&
    v.drops.every((d,i)=>boboLootIdentity(d)&&d.attemptId===id&&d.itemId===roll.entries[i]?.itemId&&
      d.originalCount===roll.entries[i]?.count&&d.x===roll.x&&d.y===roll.y);
}
export function boboCombatFact(owner:string,v:unknown):v is BoboCombatFact{
  if(v===null||typeof v!=='object')return false;
  const k=Object.getOwnPropertyDescriptor(v,'kind')?.value,base=['kind','epoch','id','frame','attemptId'];
  const keys=k==='bobo-summon'?base:k==='bobo-leave'?[...base,'reason','exitFrame']:
    k==='bobo-strike'?[...base,'target','revision','hpBefore','hpAfter','victory']:null;
  if(!keys||!boboExact(v,keys)||!growthRecordRef(v.epoch)||!growthWorldGeneration(v.id)||
    !growthWorldGeneration(v.attemptId)||!boboSafe(v.frame))return false;
  if(k==='bobo-summon')return v.attemptId===v.id;
  if(k==='bobo-leave')return v.attemptId!==v.id&&(v.reason==='walked-out'||v.reason==='respawned')&&
    boboSafe(v.exitFrame)&&v.exitFrame<=v.frame;
  if(!boboTarget(v.target)||!boboSafe(v.revision)||v.attemptId===v.id||
    !hp(v.hpBefore,v.target==='boss'?2500:90)||v.hpBefore<=0||!hp(v.hpAfter,v.hpBefore))return false;
  return v.target==='boss'&&v.hpAfter===0?boboVictory(owner,v.attemptId,v.victory):v.victory===null;
}

export type BoboCast=Readonly<{geometry:WarnGeom;serial:number;frame:number;dueFrame:number;body:DynamicBody}>;
/** P3 is locked to the original pose/sector at the original cast, never a
 * live attack-following retarget. Original 8 Hz cadence makes 48 exact. */
export function openOriginalBoboP3(st:BossState,body:DynamicBody,frame:number):BoboCast|null {
  if(st.def!==originalMeadowBoboDefinition()?.def||st.phaseIndex!==2||st.hp<=0||
    !boboSafe(st.casts)||!boboSafe(frame)||!boboSafe(frame+BOBO_P3_WINDUP)||
    frame%(TICK_HZ/BOBO.bossRateHz)!==0||![body.x,body.y,body.z].every(Number.isFinite))return null;
  const list=skillWarnGeoms(st,{x:body.x,y:body.y},frame/TICK_HZ),g=list[0];
  if(list.length!==1||g?.kind!==WarnShape.SECTOR||g.cx!==BOBO.x||g.cy!==BOBO.y||g.radius!==6||
    g.halfDeg!==22.5||g.warnSec!==1.5)return null;
  return Object.freeze({geometry:Object.freeze({...g}),serial:st.casts,frame,dueFrame:frame+BOBO_P3_WINDUP,body});
}
export function enterOriginalBoboPhase(st:BossState,phase:1|2):void{
  st.phaseIndex=phase;st.phaseSec=0;
  st.castCd=CAST_INTERVAL_SEC[BOBO.boss]![phase]!;
  st.pointerDeg=0;
}

export type BoboWorldOperation='install'|'state'|'summon'|'leave'|'strike'|'loot'|'cut';
export type BoboCombatOffer=
  |Readonly<{kind:'bobo-summon'}>
  |Readonly<{kind:'bobo-leave';attemptId:string}>
  |Readonly<{kind:'bobo-strike';attemptId:string;target:BoboTarget;revision:number}>;
export type BoboEpisodePin=Readonly<{kind:'empty'}>|
  Readonly<{kind:'open';attemptId:string;revision:number;merged:boolean}>|
  Readonly<{kind:'closing';attemptId:string;reason:'victory'|'leave'}>;
export type BoboCombatView=Readonly<{
  attemptId:string;frame:number;revision:number;phase:0|1|2;hp:number;maxHp:number;
  x:number;y:number;z:number;splitUntil:number|null;mergedHp:number|null;
  exit:null|Readonly<{reason:'walked-out'|'respawned';frame:number}>;
  parts:readonly Readonly<{slot:Exclude<BoboTarget,'boss'>;x:number;y:number;z:number;hp:number;maxHp:number}>[];
  owner:null|Readonly<{x:number;y:number;z:number}>;
  warning:null|Readonly<{geometry:WarnGeom;dueFrame:number;openedFrame:number}>;
}>;
export type BoboCombatWorldStage=Readonly<{
  fact:BoboCombatFact;verify(phase:GrowthNativePhase):boolean;rollback():boolean;publish():boolean;
}>;

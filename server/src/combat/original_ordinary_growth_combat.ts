/** Closed facts for the separately chosen original V1 first hunt. These
 * parsers raise no authority: only the actual native Room/World/write root
 * can observe and commit one of these values. The old formulas are reused. */
import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { MAX_LEVEL,expToNext,statsAtLevel } from '../../../shared/types/entities.ts';
import { createProgress,cumulativeExp,gainExp,isTalentUnlocked,KillLedger,settleMobExp,type PlayerProgress,type ShareResult } from './progression.ts';

export const GROWTH_SLIME='mob_slime_green' as const;
export type GrowthDropItem=121|162|755;
export type GrowthNativePhase='idle'|'active';
export type GrowthLifeIdentity=Readonly<{
  lifeRef:string;worldGeneration:string;mobId:string;campId:string;seat:number;
}>;
export type GrowthDropIdentity=Readonly<{
  ref:string;lifeRef:string;itemId:GrowthDropItem;x:number;y:number;
}>;
export type GrowthStrikeCommand=Readonly<{
  kind:'hunt-strike';epoch:string;id:string;lifeRef:string;mobId:string;revision:number;
}>;
export type GrowthProgress=Readonly<{
  level:number;exp:number;totalExp:number;maxHp:number;dmgMul:number;carrySlots:number;next:number;
}>;
export type GrowthKillSettlement=Readonly<{share:number;credited:number;drops:readonly GrowthDropIdentity[]}>;
export type GrowthStrikeFact=Readonly<{
  kind:'hunt-strike';epoch:string;id:string;revision:number;frame:number;life:GrowthLifeIdentity;
  strike:'miss'|'hit'|'kill';hpBefore:number;hpAfter:number;
  progressBefore:GrowthProgress;progressAfter:GrowthProgress;settlement:GrowthKillSettlement|null;
}>;

const plain=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const fields=(v:unknown,ks:readonly string[]):v is Record<string,unknown>=>plain(v)&&
  Reflect.ownKeys(v).length===ks.length&&ks.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k); return !!d&&d.enumerable&&'value' in d;
  });
const safe=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&!Object.is(v,-0);
const point=(v:unknown):v is number=>number(v)&&v<512;
const uuidWord='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const uuidRe=new RegExp('^'+uuidWord+'$');
const lifeRe=new RegExp('^'+uuidWord+'/'+uuidWord+'$');
const same=(p:RegExp,v:unknown):v is string=>typeof v==='string'&&p.exec(v)?.[0]===v;
export const growthWorldGeneration=(v:unknown):v is string=>same(uuidRe,v);
export const growthLifeRef=(v:unknown):v is string=>same(lifeRe,v);
export const growthRecordRef=(v:unknown):v is string=>same(/^[0-9a-f]{32}$/,v);
export function growthSlimeId(v:unknown):v is string {
  if(typeof v!=='string'||v.length>64)return false;
  const m=/^mob_slime_green#([1-9][0-9]*)$/.exec(v);
  return m?.[0]===v&&safe(Number(m[1]));
}
export function originalGrowthSlime(){
  const d=MOB_BY_ID.get(GROWTH_SLIME);
  return d?.id===GROWTH_SLIME&&d.biome==='MEADOW'&&d.level===2&&d.hp===90&&d.exp===25&&
    fields(d.drops,['121','162','755'])&&d.drops[121]===1&&d.drops[162]===1&&d.drops[755]===1?d:null;
}
export function growthStrikeCommand(v:unknown):v is GrowthStrikeCommand {
  return fields(v,['kind','epoch','id','lifeRef','mobId','revision'])&&v.kind==='hunt-strike'&&
    growthRecordRef(v.epoch)&&growthWorldGeneration(v.id)&&growthLifeRef(v.lifeRef)&&growthSlimeId(v.mobId)&&safe(v.revision);
}
export function growthLifeIdentity(v:unknown):v is GrowthLifeIdentity {
  return fields(v,['lifeRef','worldGeneration','mobId','campId','seat'])&&growthLifeRef(v.lifeRef)&&
    growthWorldGeneration(v.worldGeneration)&&v.lifeRef.startsWith(v.worldGeneration+'/')&&growthSlimeId(v.mobId)&&
    same(/^camp_meadow_[a-zA-Z0-9_-]{1,80}$/,v.campId)&&safe(v.seat)&&v.seat<64;
}
export const growthDropItem=(id:unknown):id is GrowthDropItem=>id===121||id===162||id===755;
export function growthDropIdentity(v:unknown):v is GrowthDropIdentity {
  return fields(v,['ref','lifeRef','itemId','x','y'])&&growthLifeRef(v.lifeRef)&&growthDropItem(v.itemId)&&
    v.ref===v.lifeRef+':'+v.itemId&&point(v.x)&&point(v.y);
}
export function growthProgressFact(v:unknown):v is GrowthProgress{
  if(!fields(v,['level','exp','totalExp','maxHp','dmgMul','carrySlots','next'])||
    !safe(v.level)||v.level<1||v.level>MAX_LEVEL||!safe(v.exp)||!safe(v.totalExp))return false;
  const sameLevel=v.level===MAX_LEVEL?0:expToNext(v.level),s=statsAtLevel(v.level);
  return v.next===sameLevel&&(sameLevel===0?v.exp===0:v.exp<sameLevel)&&
    v.totalExp===cumulativeExp(v.level)+v.exp&&v.maxHp===s.maxHp&&v.dmgMul===s.dmgMul&&v.carrySlots===s.carrySlots;
}
export function projectOriginalGrowthProgress(actor:string,p:PlayerProgress|undefined):GrowthProgress|null{
  if(p&&p.playerId!==actor)return null;
  const native=p??createProgress(actor);
  const value=Object.freeze({level:native.level,exp:native.exp,totalExp:native.totalExp,maxHp:native.maxHp,
    dmgMul:native.dmgMul,carrySlots:native.carrySlots,next:native.level===MAX_LEVEL?0:expToNext(native.level)});
  return growthProgressFact(value)?value:null;
}
export function sameOriginalGrowthProgress(a:GrowthProgress,b:GrowthProgress):boolean{
  return a.level===b.level&&a.exp===b.exp&&a.totalExp===b.totalExp&&a.maxHp===b.maxHp&&a.dmgMul===b.dmgMul&&
    a.carrySlots===b.carrySlots&&a.next===b.next;
}
const realDrops=(v:unknown,life:GrowthLifeIdentity):v is readonly GrowthDropIdentity[]=>{
  if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||Reflect.ownKeys(v).length!==4||v.length!==3)return false;
  const got=[0,1,2].map(i=>Object.getOwnPropertyDescriptor(v,i)?.value);
  const [a,b,c]=got;
  return growthDropIdentity(a)&&growthDropIdentity(b)&&growthDropIdentity(c)&&
    a.itemId===121&&b.itemId===162&&c.itemId===755&&got.every(d=>d.lifeRef===life.lifeRef&&d.x===a.x&&d.y===a.y);
};
export function growthStrikeFact(v:unknown):v is GrowthStrikeFact{
  if(!fields(v,['kind','epoch','id','revision','frame','life','strike','hpBefore','hpAfter','progressBefore','progressAfter','settlement'])||
    v.kind!=='hunt-strike'||!growthRecordRef(v.epoch)||!growthWorldGeneration(v.id)||!safe(v.revision)||!safe(v.frame)||
    !growthLifeIdentity(v.life)||!number(v.hpBefore)||v.hpBefore<=0||!number(v.hpAfter)||v.hpAfter>v.hpBefore||
    !growthProgressFact(v.progressBefore)||!growthProgressFact(v.progressAfter))return false;
  const def=originalGrowthSlime();
  if(!def||v.hpBefore>def.hp)return false;
  if(v.strike==='miss'||v.strike==='hit')return v.hpAfter>0&&
    (v.strike==='miss'?v.hpAfter===v.hpBefore:v.hpAfter<v.hpBefore)&&v.settlement===null&&
    sameOriginalGrowthProgress(v.progressBefore,v.progressAfter);
  if(v.strike!=='kill'||v.hpAfter!==0||!fields(v.settlement,['share','credited','drops'])||
    !safe(v.settlement.share)||v.settlement.share<=0||!safe(v.settlement.credited)||
    !realDrops(v.settlement.drops,v.life))return false;
  const before=v.progressBefore,initial=createProgress('original-first-hunt-fact-check');
  // This pure check does not post XP to the actual body. It rejects persisted
  // evidence inconsistent with the original single awake claimant and curve.
  const award=settleMobExp(new KillLedger(),{mobInstanceId:v.life.mobId,mobLevel:def.level,baseExp:def.exp,
    participants:[{playerId:initial.playerId,distance:0,level:before.level,afk:false,expBonusMul:1,
      hasDreamTalent:isTalentUnlocked(before.level,'talent_dream_revelation')}]}).total;
  const expected=gainExp({...initial,level:before.level,exp:before.exp,totalExp:before.totalExp},award);
  const after=projectOriginalGrowthProgress(initial.playerId,expected.progress);
  return v.settlement.share===award&&v.settlement.credited===expected.gained&&after!==null&&
    sameOriginalGrowthProgress(v.progressAfter,after);
}
export function originalGrowthOwnShare(actor:string,life:GrowthLifeIdentity,result:ShareResult):number|null{
  const row=result.entries[0];
  return result.mobInstanceId===life.mobId&&!result.deduped&&!result.capped&&result.entries.length===1&&
    result.participantCount===1&&result.partyMul===1&&result.outOfRangeCount===0&&row?.playerId===actor&&
    row.inRadius&&!row.afkApplied&&!row.scaledDown&&row.partyMul===1&&Number.isFinite(row.bonusMul)&&row.bonusMul>0&&
    safe(row.share)&&row.share>0&&result.total===row.share?row.share:null;
}

/** Lexical transport between the genuine selected World stage and the one
 * existing Room AC call. It carries no client object or unselected writer.
 * Re-use cannot run an extra old attack or submit an extra cooldown. */
type StrikeCarrier<T=unknown>=Readonly<{
  room:object;world:object;actor:string;mobId:string;active():boolean;
  attack():T;defer(commit:()=>boolean):boolean;
}>;
const strikeCarriers=new WeakMap<object,StrikeCarrier>();
export function pinOriginalGrowthStrikeCarrier<T>(input:Readonly<{
  room:object;world:object;actor:string;mobId:string;active():boolean;attack():T;
}>){
  let spent=false,committed=false,poster:(()=>boolean)|null=null;
  const token=Object.freeze({});
  const carrier:StrikeCarrier<T>=Object.freeze({
    room:input.room,world:input.world,actor:input.actor,mobId:input.mobId,active:input.active,
    attack:()=>{
      if(spent||!input.active())throw Error('Original growth native strike carrier is stale');
      spent=true;return input.attack();
    },
    defer:(commit:()=>boolean)=>{
      if(!spent||poster||!input.active())return false;
      poster=commit;return true;
    },
  });
  strikeCarriers.set(token,carrier);
  return Object.freeze({token,
    touched:()=>spent,
    cooldown:()=>poster!==null,
    discard:()=>{strikeCarriers.delete(token);poster=null;},
    publish:()=>{
      if(committed)return false;
      committed=true;strikeCarriers.delete(token);
      return poster===null||poster()===true;
    },
  });
}
export function readOriginalGrowthStrikeCarrier<T>(token:unknown,room:object,world:object|null,
    actor:string,mobId:unknown,claimedBonus:number,useSkill:boolean):StrikeCarrier<T>|null{
  try {
    const p=typeof token==='object'&&token!==null?strikeCarriers.get(token):undefined;
    return p&&p.room===room&&p.world===world&&p.actor===actor&&p.mobId===mobId&&claimedBonus===0&&!useSkill&&p.active()?
      p as StrikeCarrier<T>:null;
  }catch{return null;}
}

export type GrowthWorldOperation='install'|'restore-progress'|'strike-offer'|'strike-act'|
  'ground-read'|'ground-take'|'snapshot'|'write-cut'|'terminal';
export interface GrowthWorldPermit {
  readonly ownerId:string;
  readonly installation:string;
  readonly worldGeneration:string;
  current(phase:GrowthNativePhase):boolean;
  readStrikeSlot(phase:GrowthNativePhase):Readonly<{itemId:0|711;revision:number;count:number}>|null;
  enlistRollback(roll:()=>boolean):boolean;
}

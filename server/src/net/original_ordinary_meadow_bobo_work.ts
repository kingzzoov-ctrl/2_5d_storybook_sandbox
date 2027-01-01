/** Compound original gameplay under the one real selected file. Never
 * use a payment receipt instead of staging the real debit, or write V6
 * twice because two feature leaves describe the same physical cut. */
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { readOriginalOwn711CanonicalBag } from './original_ordinary_wooden_sword_slot.ts';
import { readGrowthCombatProgress,stageGrowthCombatProjection } from '../db/original_ordinary_growth_combat_store.ts';
import { BOBO_COMBAT_DDL,boboCombatCatalog,installFreshBoboCombat,canSummonBoboCombat,
  stageBoboSummon,stageBoboStrike,stageBoboLeave,stageBoboCombatProjection,readBoboCombatOffers,readBoboCombatState,
  captureBoboCombatTerminal,readBoboCombatTerminalEconomy,restoreBoboCombatTerminal,
  mayCaptureBoboCombat,mayCaptureBoboCombatRoot } from '../db/original_ordinary_bobo_combat_store.ts';
import type { BoboOperation } from '../bosses/original_ordinary_meadow_bobo.ts';
import { BOBO_ECON_DDL,boboEconCatalog,installBoboEconHead,stageBoboEcon,readBoboEconOffers,readBoboEconHasOffering,
  captureBoboEconTerminal,observeBoboEconTerminal,restoreBoboEconTerminal,prepareBoboEconRestoreGear,
  boboEconMaxHp,readBoboEconGear,readBoboEconTerminalHp,verifyBoboEconCombat,type BoboEconOffer } from './original_ordinary_bobo_economy.ts';
import { readBoboNativeContext,type GrowthNativeContext,type GrowthStage } from './original_ordinary_bobo_context.ts';
import { originalFirstHuntWork as inherited } from './original_ordinary_first_hunt_work.ts';
import { growthEconTeaHalfSeconds,growthEconTeaMoveMultiplier } from './original_ordinary_first_hunt_economy.ts';
import type { GrowthCommand,GrowthOfferTarget,GrowthReceiptEvidence } from '../../../shared/types/v1_original_first_hunt_growth.ts';
import type { BoboGearView,BoboProgress } from '../../../shared/types/v1_original_meadow_bobo.ts';

type WithoutRef<T>=T extends unknown?Omit<T,'epoch'|'id'>:never;
type WithRef<T>=T extends unknown?Readonly<T&{epoch:string;id:string}>:never;
export type BoboCommand=GrowthCommand|BoboOperation|WithRef<BoboEconOffer>;
export type BoboOfferTarget=GrowthOfferTarget|WithoutRef<BoboOperation>|BoboEconOffer;
type Offer=Readonly<{op:BoboOfferTarget;label:string}>;
type Staged=Extract<GrowthStage,{kind:'staged'}>;
type Phase=Parameters<Staged['verify']>[0];
type Proof=Readonly<{verify(phase:Phase):boolean}>;
const denied=Object.freeze({kind:'denied' as const});
const native=(ctx:GrowthNativeContext,p:Phase)=>readBoboNativeContext(ctx,p)===ctx;
const catalog=(raw:SqlConnection)=>inherited.catalog(raw)&&boboCombatCatalog(raw)&&boboEconCatalog(raw);
function gear(ctx:GrowthNativeContext):BoboGearView|null{
  if(!native(ctx,'idle'))return null;
  const own=readBoboEconGear(ctx.raw,ctx.ownerId,ctx.installation),actual=readOriginalOwn711CanonicalBag(ctx.room,ctx.ownerId,'idle'),
    worn=ctx.world.readOriginalBoboEquippedWearing===WorldSim.prototype.readOriginalBoboEquippedWearing?
      ctx.world.readOriginalBoboEquippedWearing(ctx.ownerId):null;
  if(!own||!actual||!worn||worn.includes(719)!==(own.weapon===719)||worn.includes(727)!==(own.armor===727))return null;
  const hammerCount=actual.counts.get(719)??0,armorCount=actual.counts.get(727)??0;
  if(own.weapon===719&&hammerCount<1||own.armor===727&&armorCount<1||!native(ctx,'idle'))return null;
  return Object.freeze({...own,hammerCount,armorCount});
}
const oldKind=(op:BoboCommand):op is GrowthCommand=>
  op.kind==='hunt-strike'||op.kind==='pickup'||op.kind==='make-tea'||op.kind==='drink-tea';
function pairEconomy(word:string){
  try{
    const value=JSON.parse(word);
    return value&&typeof value.ordinary==='string'&&typeof value.bobo==='string'&&
      JSON.stringify({ordinary:value.ordinary,bobo:value.bobo})===word?{ordinary:value.ordinary as string,bobo:value.bobo as string}:null;
  }catch{return null;}
}
function compound(ctx:GrowthNativeContext,legs:readonly Staged[],receipt:GrowthReceiptEvidence,saveV6:boolean):GrowthStage{
  // Inherited actions have already staged the single real V6 row. New actions
  // explicitly stage it once. The Bobo metadata checks its exact actual word.
  const cut:Proof|null=saveV6?stageGrowthCombatProjection(ctx):null,
    episode:Proof|null=stageBoboCombatProjection(ctx);
  const persisted=(p:Phase)=>native(ctx,p)&&(!saveV6||!!cut&&cut.verify(p))&&!!episode&&episode.verify(p);
  const verify=(p:Phase)=>persisted(p)&&legs.every(s=>s.verify(p));
  if(!verify('active'))throw Error('Original Bobo compound cut did not read back');
  return Object.freeze({kind:'staged',receipt,verify,
    rollback(){return [...legs].reverse().every(s=>s.rollback());},
    // A real strike/retirement may consume its pre-publish World proof.
    // Each leaf must publish successfully, then the shared durable cut
    // (which is not the consumed proof) must still be current.
    publish(){return verify('idle')&&legs.every(s=>s.publish())&&persisted('idle');}});
}
function stage(ctx:GrowthNativeContext,op:BoboCommand):GrowthStage{
  if(!native(ctx,'active')||ctx.mode!=='turn'||ctx.actionRef!==op.id||ctx.epoch!==op.epoch)
    throw Error('Actual selected Bobo turn required');
  if(oldKind(op)){
    const currentGear=readBoboEconGear(ctx.raw,ctx.ownerId,ctx.installation);
    if(!currentGear||!mayCaptureBoboCombatRoot(ctx.raw,ctx.ownerId,ctx.installation)||
       op.kind==='hunt-strike'&&currentGear.weapon!==0)return denied;
    const s=inherited.stage(ctx,op);
    return s.kind==='denied'?s:compound(ctx,[s],s.receipt,false);
  }
  if(op.kind==='bobo-summon'){
    const selectedGear=readBoboEconGear(ctx.raw,ctx.ownerId,ctx.installation),wood=ctx.readStrikeSlot('active');
    if(!selectedGear||!wood||selectedGear.weapon!==719&&wood.itemId!==711||!canSummonBoboCombat(ctx,'active'))return denied;
    // The payment object is nominal and transaction-bound. A browser can
    // choose this offer but cannot supply a payer, item, amount, or balance.
    const paid=stageBoboEcon(ctx,{kind:'bobo-pay',attemptId:op.id});
    if(paid.kind==='denied')return paid;
    const attack=stageBoboSummon(ctx,op,paid);
    if(attack.kind==='denied')throw Error('Actual Bobo summon after staged original payment uncertain');
    return compound(ctx,[paid,attack],Object.freeze({payment:paid.receipt,combat:attack.receipt}),true);
  }
  if(op.kind==='bobo-strike'||op.kind==='bobo-leave'){
    const s=op.kind==='bobo-strike'?stageBoboStrike(ctx,op):stageBoboLeave(ctx,op);
    return s.kind==='denied'?s:compound(ctx,[s],s.receipt,true);
  }
  if(op.kind==='bobo-pickup'){
    if(ctx.world.prepareOriginalBoboLootTake!==WorldSim.prototype.prepareOriginalBoboLootTake)
      throw Error('Original Bobo ground consumer changed');
    const ground=WorldSim.prototype.prepareOriginalBoboLootTake.call(ctx.world,ctx,op.drop);
    if(!ground)return denied;
    const s=stageBoboEcon(ctx,{kind:op.kind,ground});
    return s.kind==='denied'?s:compound(ctx,[s],s.receipt,true);
  }
  const s=op.kind==='bobo-gather'?stageBoboEcon(ctx,{kind:op.kind,x:op.x,y:op.y,itemId:op.itemId}):
    stageBoboEcon(ctx,{kind:op.kind});
  return s.kind==='denied'?s:compound(ctx,[s],s.receipt,true);
}
const equipLabels=Object.freeze({
  'bobo-mill':'原磨坊磨制麦香精面粉',
  'bobo-bake':'原烤炉使用三种实物制作祭品',
  'bobo-equip-hammer':'装备实拾的波波战锤',
  'bobo-unequip-hammer':'卸下波波战锤，恢复本人原木剑槽',
  'bobo-equip-armor':'装备实拾的波波铠甲',
  'bobo-unequip-armor':'卸下波波铠甲',
});
function offers(ctx:GrowthNativeContext):readonly Offer[]|null{
  if(!native(ctx,'idle'))return null;
  const boss=readBoboCombatOffers(ctx),economy=readBoboEconOffers(ctx),g=gear(ctx);
  if(!boss||!economy||!g)return null;
  const canPay=boss.some(op=>op.kind==='bobo-summon')&&
    (g.weapon===719||ctx.readStrikeSlot('idle')?.itemId===711)&&readBoboEconHasOffering(ctx)===true;
  const out:Offer[]=[];
  for(const op of boss)if(op.kind!=='bobo-summon'||canPay)out.push(Object.freeze({op,label:
    op.kind==='bobo-summon'?'交付实作祭品，在原草甸祭坛召唤波波':
    op.kind==='bobo-leave'?'确认刚才真实离场；本次祭品不退':
    'target' in op&&op.target!=='boss'?'普攻当前分裂体 '+String(op.target+1):'普攻当前原波波'}));
  for(const op of economy)out.push(Object.freeze({op,label:op.kind==='bobo-gather'?
    '采本人脚边的'+(op.itemId===123?'原小麦':'原蜂蜜')+' ('+op.x+'，'+op.y+')':
    op.kind==='bobo-pickup'?'拾取当前脚边的原波波掉落 #'+String(op.drop.itemId):equipLabels[op.kind]}));
  if(mayCaptureBoboCombatRoot(ctx.raw,ctx.ownerId,ctx.installation)){
    const ordinary=inherited.offers(ctx);
    if(!ordinary)return null;
    for(const a of ordinary)if(a.op.kind!=='hunt-strike'||g.weapon===0)out.push(a);
  }
  return native(ctx,'idle')?Object.freeze(out.slice(0,64)):null;
}
function verifyCold(raw:SqlConnection,owner:string,installation:string,frame:number,combat:string,economy:string,bobo:string):boolean{
  const econ=pairEconomy(economy);
  if(!econ||!catalog(raw)||!inherited.verifyCold(raw,owner,installation,frame,combat,econ.ordinary)||
     readBoboEconTerminalHp(raw,owner,installation,frame)?.word!==econ.bobo)return false;
  const link=readBoboCombatTerminalEconomy(raw,owner,installation,frame,bobo);
  return !!link&&verifyBoboEconCombat(raw,owner,installation,frame,link.expectedPaid,link.cut);
}
export const boboWork=Object.freeze({
  catalog,stage,offers,gear,verifyCold,
  install(ctx:GrowthNativeContext):boolean{
    if(!native(ctx,'active')||ctx.mode!=='install'||!inherited.install(ctx))return false;
    for(const ddl of [...BOBO_COMBAT_DDL,BOBO_ECON_DDL])ctx.raw.exec(ddl.replace('CREATE TABLE ','CREATE TABLE main.'));
    return catalog(ctx.raw)&&installFreshBoboCombat(ctx)&&!!installBoboEconHead(ctx)&&native(ctx,'active');
  },
  moveScale(ctx:GrowthNativeContext){return native(ctx,'idle')?inherited.moveScale(ctx):null;},
  progress(ctx:GrowthNativeContext):BoboProgress|null{
    if(!native(ctx,'idle'))return null;
    const p=readGrowthCombatProgress(ctx),v=ctx.world.vitalsOf(ctx.ownerId),wear=readBoboEconGear(ctx.raw,ctx.ownerId,ctx.installation),
      teaHalfSeconds=growthEconTeaHalfSeconds(ctx),teaMoveMultiplier=growthEconTeaMoveMultiplier(ctx);
    if(!p||!v||!wear||p.maxHp!==boboEconMaxHp(p.level,{weapon:0,armor:0})||v.maxHp!==boboEconMaxHp(p.level,wear)||
       !Number.isFinite(v.hp)||v.hp<0||v.hp>v.maxHp||teaHalfSeconds===null||teaMoveMultiplier===null||!native(ctx,'idle'))return null;
    return Object.freeze({level:p.level,exp:p.exp,next:p.next,hp:v.hp,maxHp:v.maxHp,teaHalfSeconds,teaMoveMultiplier});
  },
  state(ctx:GrowthNativeContext){
    if(!native(ctx,'idle'))return null;
    const battle=readBoboCombatState(ctx);
    return native(ctx,'idle')?Object.freeze({battle}):null;
  },
  capture(ctx:GrowthNativeContext){
    if(!native(ctx,'active')||!mayCaptureBoboCombat(ctx))return null;
    const original=inherited.capture(ctx),bobo=captureBoboCombatTerminal(ctx),econ=captureBoboEconTerminal(ctx);
    return original&&bobo&&econ&&observeBoboEconTerminal(ctx)===econ&&native(ctx,'active')?
      Object.freeze({combat:original.combat,econ:JSON.stringify({ordinary:original.econ,bobo:econ}),bobo}):null;
  },
  prepareRestore(ctx:GrowthNativeContext,economy:string){
    const econ=pairEconomy(economy);
    return !!econ&&native(ctx,'active')&&prepareBoboEconRestoreGear(ctx,econ.bobo)&&native(ctx,'active');
  },
  restore(ctx:GrowthNativeContext,combat:string,economy:string,bobo:string){
    const econ=pairEconomy(economy);
    return !!econ&&native(ctx,'active')&&inherited.restore(ctx,combat,econ.ordinary)&&
      restoreBoboCombatTerminal(ctx,bobo)&&restoreBoboEconTerminal(ctx,econ.bobo)&&native(ctx,'active');
  },
});

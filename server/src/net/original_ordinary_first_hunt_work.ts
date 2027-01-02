/** Single-file native glue: old combat/recipe/vitals conclusions are
 * actual independently staged leaves, not UI-derived facts. */
import { WorldSim } from '../sim/world_sim.ts';
import { GROWTH_COMBAT_DDL,growthCombatCatalog,GROWTH_COMBAT_KILL,stageGrowthStrike,stageGrowthCombatProjection,
  readGrowthCombatProgress,readGrowthStrikeOffers,readGrowthDropOffers,
  captureGrowthCombatTerminal,restoreGrowthCombatTerminal,restoreGrowthCombatOwnerProgress,
  verifyGrowthCombatTerminalRaw,installFreshGrowthCombat } from '../db/original_ordinary_growth_combat_store.ts';
import { GROWTH_ECON_DDL,growthEconCatalog,installGrowthEconHead,stageGrowthEcon,
  captureGrowthEconTerminal,observeGrowthEconTerminal,restoreGrowthEconTerminal,readGrowthEconTerminalHp,
  readGrowthEconOffers,growthEconTeaHalfSeconds,growthEconTeaMoveMultiplier,verifyGrowthEconPickedGround } from './original_ordinary_first_hunt_economy.ts';
import type { GrowthWork } from './original_ordinary_first_hunt_store.ts';
import type { GrowthOfferTarget } from '../../../shared/types/v1_original_first_hunt_growth.ts';
const denied=Object.freeze({kind:'denied' as const});
const labels=Object.freeze({121:'露水甜莓',162:'高弹果冻胶',755:'金币'});
function combatSchema(raw:Parameters<GrowthWork['catalog']>[0]){
  return Object.entries(growthCombatCatalog).every(([table,ddl])=>{
    const a=raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
      [table,table]),t=a.find(r=>r.type==='table');
    const expected=table===GROWTH_COMBAT_KILL?'sqlite_autoindex_'+table+'_2':null;
    return a.length===(expected?2:1)&&t?.name===table&&t.tbl_name===table&&t.sql===ddl&&
      typeof t.rootpage==='number'&&t.rootpage>0&&a.every(x=>x===t||
        x.type==='index'&&x.name===expected&&x.tbl_name===table&&x.sql===null&&typeof x.rootpage==='number'&&x.rootpage>0);
  });
}
const catalog=(raw:Parameters<GrowthWork['catalog']>[0])=>combatSchema(raw)&&growthEconCatalog(raw);
export const originalFirstHuntWork:GrowthWork=Object.freeze<GrowthWork>({
  catalog,
  install(ctx){
    if(!ctx.current('active')||ctx.mode!=='install')return false;
    for(const ddl of [...GROWTH_COMBAT_DDL,...GROWTH_ECON_DDL])ctx.raw.exec(ddl.replace('CREATE TABLE ','CREATE TABLE main.'));
    return catalog(ctx.raw)&&installFreshGrowthCombat(ctx)&&!!installGrowthEconHead(ctx)&&ctx.current('active');
  },
  stage(ctx,op){
    if(!ctx.current('active')||ctx.mode!=='turn'||ctx.actionRef!==op.id||ctx.epoch!==op.epoch)
      throw Error('First-hunt one actual accepted turn required');
    if(op.kind==='hunt-strike')return stageGrowthStrike(ctx,op);
    if(op.kind==='pickup'&&ctx.world.prepareOriginalGrowthGroundTake!==WorldSim.prototype.prepareOriginalGrowthGroundTake)
      throw Error('First-hunt original ground authority changed');
    const ground=op.kind==='pickup'?WorldSim.prototype.prepareOriginalGrowthGroundTake.call(ctx.world,ctx,op.drop):null;
    if(op.kind==='pickup'&&!ground)return denied;
    const s=stageGrowthEcon(ctx,op.kind==='pickup'?{kind:'pickup',ground:ground!}:{kind:op.kind});
    if(s.kind==='denied')return s;
    const cut=stageGrowthCombatProjection(ctx);
    if(!cut||!s.verify('active')||!cut.verify('active'))throw Error('Original same-root growth/production cut did not read back');
    return Object.freeze({...s,verify(phase){return s.verify(phase)&&cut.verify(phase);},
      publish(){return cut.verify('idle')&&s.publish()&&cut.verify('idle');}});
  },
  offers(ctx){
    const hits=readGrowthStrikeOffers(ctx),drops=readGrowthDropOffers(ctx),actions=readGrowthEconOffers(ctx);
    if(!actions||!ctx.current('idle'))return null;
    const out:Array<Readonly<{op:GrowthOfferTarget;label:string}>>=[];
    for(const h of hits??[])out.push(Object.freeze({op:Object.freeze({kind:'hunt-strike' as const,...h}),label:'普攻当前甜莓果冻怪'}));
    for(const item of drops??[])out.push(Object.freeze({op:Object.freeze({kind:'pickup' as const,drop:item}),label:'拾取原掉落 '+labels[item.itemId]}));
    for(const kind of actions)out.push(Object.freeze({op:Object.freeze({kind}),label:kind==='make-tea'?'原镇锅：两莓制一杯果茶':'本人饮用原果茶'}));
    return Object.freeze(out.slice(0,64));
  },
  moveScale: growthEconTeaMoveMultiplier,
  progress(ctx){
    const p=readGrowthCombatProgress(ctx),v=ctx.world.vitalsOf(ctx.ownerId),
      teaHalfSeconds=growthEconTeaHalfSeconds(ctx),teaMoveMultiplier=growthEconTeaMoveMultiplier(ctx);
    if(!p||!v||v.maxHp!==p.maxHp||teaHalfSeconds===null||teaMoveMultiplier===null||!ctx.current('idle'))return null;
    return Object.freeze({level:p.level,exp:p.exp,next:p.next,hp:v.hp,maxHp:v.maxHp,teaHalfSeconds,teaMoveMultiplier});
  },
  capture(ctx){
    const combat=captureGrowthCombatTerminal(ctx);
    if(!combat)return null;
    const econ=captureGrowthEconTerminal(ctx);
    return econ&&observeGrowthEconTerminal(ctx)===econ&&ctx.current('active')?Object.freeze({combat,econ}):null;
  },
  verifyCold(raw,ownerId,installation,frame,combat,econ){
    return verifyGrowthCombatTerminalRaw(raw,ownerId,installation,frame,combat)&&
      readGrowthEconTerminalHp(raw,ownerId,installation,frame)?.word===econ&&
      verifyGrowthEconPickedGround(raw,ownerId,installation,frame,econ,combat);
  },
  restore(ctx,combat,econ){
    return restoreGrowthCombatTerminal(ctx,combat)&&restoreGrowthCombatOwnerProgress(ctx,combat)&&
      restoreGrowthEconTerminal(ctx,econ)&&ctx.current('active');
  },
});

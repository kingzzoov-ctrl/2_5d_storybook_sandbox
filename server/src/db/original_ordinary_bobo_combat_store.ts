/** Selected Bobo native World + SQL composition, never a second V6 writer.
 * The exact outer actor/File owns same-root begin/commit/unknown/retry. */
import { WorldSim } from '../sim/world_sim.ts';
import { readBoboNativeContext } from '../net/original_ordinary_bobo_context.ts';
import { readBoboPaidOffering } from '../net/original_ordinary_bobo_economy.ts';
import type { GrowthNativeContext } from '../net/original_ordinary_first_hunt_context.ts';
import type { SqlConnection } from './driver.sqlite.ts';
import {
  boboCombatCatalog,BOBO_COMBAT_DDL,BOBO_COMBAT_CATALOG,BOBO_ATTEMPT,BOBO_STATE,appendBoboFact,boboAttemptOpen,
  BOBO_MAX_EVENTS,boboReadWorldWord,hasBoboPaidAttemptId,readBoboLast,readBoboStateWord,replayBobo,writeBoboStateWord,type Scope,
} from './original_ordinary_bobo_records.ts';
import {
  boboOperation,boboSafe,type BoboCombatWorldStage,type BoboOperation,type BoboEpisodePin,
} from '../bosses/original_ordinary_meadow_bobo.ts';

export { boboCombatCatalog,BOBO_COMBAT_DDL,BOBO_COMBAT_CATALOG,BOBO_ATTEMPT,BOBO_STATE } from './original_ordinary_bobo_records.ts';
type Phase='active'|'idle';
const denied=Object.freeze({kind:'denied'} as const);
const allowed=(ctx:GrowthNativeContext,phase:Phase)=>readBoboNativeContext(ctx,phase)===ctx&&
  Object.getPrototypeOf(ctx.world)===WorldSim.prototype&&
  ctx.raw.nativeTransactionStatusSupported===true&&ctx.raw.isTransactionActive?.()===(phase==='active')&&ctx.current(phase);
const exactWorld=(ctx:GrowthNativeContext,k:keyof WorldSim)=>ctx.world[k]===WorldSim.prototype[k];

export function installFreshBoboCombat(ctx:GrowthNativeContext):boolean{
  if(ctx.mode!=='install'||!allowed(ctx,'active')||!boboCombatCatalog(ctx.raw)||readBoboLast(ctx)!==null||
    readBoboStateWord(ctx)!==null||!exactWorld(ctx,'installOriginalBobo'))return false;
  return ctx.world.installOriginalBobo(ctx,null)&&allowed(ctx,'active');
}

export function canSummonBoboCombat(ctx:GrowthNativeContext,phase:Phase):boolean{
  try{
    if(!allowed(ctx,phase)||ctx.mode!=='turn'||!exactWorld(ctx,'canSummonOriginalBobo'))return false;
    const last=readBoboLast(ctx);
    return (!last||last.closes!==0)&&(last?.seq??0)<BOBO_MAX_EVENTS-1&&
      (ctx.actionRef===null||!hasBoboPaidAttemptId(ctx,ctx.actionRef))&&
      ctx.world.canSummonOriginalBobo(ctx,phase)&&allowed(ctx,phase);
  }catch{return false;}
}
function stage(ctx:GrowthNativeContext,op:BoboOperation,paid?:object){
  if(!allowed(ctx,'active')||ctx.mode!=='turn'||ctx.actionRef!==op.id||ctx.epoch!==op.epoch||!boboOperation(op))return denied;
  const previous=readBoboLast(ctx),open=previous!==null&&previous.closes===0;
  if(op.kind==='bobo-summon'?open||hasBoboPaidAttemptId(ctx,op.id):
      !previous||!open||previous.fact.attemptId!==op.attemptId)return denied;
  const seq=previous?.seq??0;
  if(seq>=BOBO_MAX_EVENTS||op.kind!=='bobo-leave'&&seq>=BOBO_MAX_EVENTS-1)return denied;
  if(ctx.raw.get('SELECT seq FROM main.'+BOBO_ATTEMPT+' WHERE epoch=? AND action_id=? LIMIT 1',[op.epoch,op.id]))return denied;
  let out:BoboCombatWorldStage|null;
  if(op.kind==='bobo-summon'){
    if(!paid||!exactWorld(ctx,'stageOriginalBoboSummon')||!readBoboPaidOffering(paid,ctx,op.id,'active'))return denied;
    out=ctx.world.stageOriginalBoboSummon(ctx,op,paid);
  }else if(op.kind==='bobo-leave'){
    if(!exactWorld(ctx,'stageOriginalBoboLeave'))return denied;
    out=ctx.world.stageOriginalBoboLeave(ctx,op);
  }else{
    if(!exactWorld(ctx,'stageOriginalBoboStrike'))return denied;
    out=ctx.world.stageOriginalBoboStrike(ctx,op);
  }
  if(!out)return denied;
  if(!out.verify('active')||out.fact.kind!==op.kind||out.fact.id!==op.id||out.fact.epoch!==op.epoch||
    out.fact.frame!==ctx.frame||out.fact.attemptId!==(op.kind==='bobo-summon'?op.id:op.attemptId))
    throw Error('The same selected native Bobo action did not read back');
  const row=appendBoboFact(ctx,out.fact,previous);
  if(!row)throw Error('The original Bobo native attempt journal write is unknown');
  const verify=(p:Phase)=>{
    try{
      const now=readBoboLast(ctx);
      return allowed(ctx,p)&&now?.seq===row.seq&&now.word===row.word&&out.verify(p)&&allowed(ctx,p);
    }catch{return false;}
  };
  if(!verify('active'))throw Error('The exact paid Bobo action cannot be confirmed');
  return Object.freeze({kind:'staged' as const,receipt:out.fact,verify,rollback:out.rollback,
    publish:()=>verify('idle')&&out.publish()});
}
export function stageBoboSummon(ctx:GrowthNativeContext,op:BoboOperation,paid:object){
  if(op.kind!=='bobo-summon')return denied;
  // This has to be run after the real debit. Refusal must abort that same
  // root, never turn a genuine debit into a paid-without-boss success.
  const got=stage(ctx,op,paid);
  if(got.kind==='denied'&&readBoboPaidOffering(paid,ctx,op.id,'active'))
    throw Error('A true Bobo offering debit cannot commit without its native attempt');
  return got;
}
export function stageBoboLeave(ctx:GrowthNativeContext,op:BoboOperation){return op.kind==='bobo-leave'?stage(ctx,op):denied;}
export function stageBoboStrike(ctx:GrowthNativeContext,op:BoboOperation){return op.kind==='bobo-strike'?stage(ctx,op):denied;}
export function readBoboCombatState(ctx:GrowthNativeContext){
  return allowed(ctx,'idle')&&exactWorld(ctx,'readOriginalBoboState')?ctx.world.readOriginalBoboState(ctx):null;
}
export function readBoboCombatOffers(ctx:GrowthNativeContext){
  try{
    if(!allowed(ctx,'idle')||!exactWorld(ctx,'readOriginalBoboCombatOffers')||!exactWorld(ctx,'readOriginalBoboState')||
      !exactWorld(ctx,'readOriginalBoboEpisodePin'))return null;
    const row=readBoboLast(ctx),active=row&&row.closes===0?row.fact.attemptId:null,
      battle=ctx.world.readOriginalBoboState(ctx),physical=ctx.world.readOriginalBoboEpisodePin(ctx,'idle');
    if(active!==(battle?.attemptId??null)||!matchesEpisode(row,physical)||physical?.kind==='closing')return null;
    const opts=ctx.world.readOriginalBoboCombatOffers(ctx);
    return opts&&(row?.seq??0)>=BOBO_MAX_EVENTS-1?Object.freeze(opts.filter(o=>o.kind==='bobo-leave')):opts;
  }catch{return null;}
}
/** Match durable attempt identity to the real native parent; only a
 * verified retirement may be between closed journal and empty live view.
 * The legitimate one actual merge can increment the native revision once
 * without a second player action or XP event. */
function matchesEpisode(row:ReturnType<typeof readBoboLast>,hot:BoboEpisodePin|null):boolean{
  if(!hot)return false;
  if(!row)return hot.kind==='empty';
  if(row.closes!==0)return hot.kind==='empty'||hot.kind==='closing'&&hot.attemptId===row.fact.attemptId&&
    hot.reason===(row.closes===2?'victory':'leave');
  if(hot.kind!=='open'||hot.attemptId!==row.fact.attemptId)return false;
  if(row.fact.kind==='bobo-summon')return hot.revision===0&&!hot.merged;
  if(row.fact.kind!=='bobo-strike')return false;
  const expected=row.fact.revision+1;
  return hot.revision===expected||hot.merged&&hot.revision===expected+1;
}
export function stageBoboCombatProjection(ctx:GrowthNativeContext){
  if(!allowed(ctx,'active')||!exactWorld(ctx,'readOriginalBoboCut')||!exactWorld(ctx,'readOriginalBoboEpisodePin'))return null;
  const row=readBoboLast(ctx),physical=ctx.world.readOriginalBoboEpisodePin(ctx,'active');
  if(!matchesEpisode(row,physical))return null;
  const cut=ctx.world.readOriginalBoboCut(ctx,'active'),dropsWord=cut&&boboReadWorldWord(ctx,cut,ctx.nowMs);
  if(!cut||!dropsWord)return null;
  const head=writeBoboStateWord(ctx,{frame:ctx.frame,dropsWord,cut});
  if(!head)return null;
  const word=JSON.stringify(head);
  const verify=(phase:Phase)=>{
    try{
      return allowed(ctx,phase)&&JSON.stringify(readBoboStateWord(ctx))===word&&
        JSON.stringify(ctx.world.readOriginalBoboCut(ctx,phase))===JSON.stringify(cut)&&
        boboReadWorldWord(ctx,cut,ctx.nowMs)===dropsWord&&
        (readBoboLast(ctx)?.seq??0)===head.seq&&readBoboLast(ctx)?.word===row?.word&&
        matchesEpisode(row,ctx.world.readOriginalBoboEpisodePin(ctx,phase))&&allowed(ctx,phase);
    }catch{return false;}
  };
  return verify('active')?Object.freeze({head,cut,dropsWord,verify}):null;
}
function rawClosedCut(scope:Scope,frame:number,word:string){
  try{
    if(!boboSafe(frame)||typeof word!=='string'||!boboCombatCatalog(scope.raw))return null;
    const h=readBoboStateWord(scope);
    if(!h||h.frame!==frame||JSON.stringify(h)!==word)return null;
    const evidence=replayBobo(scope,h,true);
    return evidence?Object.freeze({...h,...evidence}):null;
  }catch{return null;}
}
export function readBoboCombatTerminalRaw(raw:SqlConnection,ownerId:string,installation:string,frame:number,word:string){
  return rawClosedCut({raw,ownerId,installation},frame,word);
}
export function verifyBoboCombatTerminalRaw(raw:SqlConnection,ownerId:string,installation:string,frame:number,word:string):boolean{
  return readBoboCombatTerminalRaw(raw,ownerId,installation,frame,word)!==null;
}
export function readBoboCombatTerminalEconomy(raw:SqlConnection,ownerId:string,installation:string,frame:number,word:string){
  const e=readBoboCombatTerminalRaw(raw,ownerId,installation,frame,word);
  return e?Object.freeze({expectedPaid:e.expectedPaid,cut:e.cut}):null;
}
export function readBoboPaidAttempts(raw:SqlConnection,ownerId:string,installation:string,frame:number){
  try{
    const scope={raw,ownerId,installation},h=readBoboStateWord(scope);
    return h?.frame===frame?replayBobo(scope,h,false)?.expectedPaid??null:null;
  }catch{return null;}
}
export function mayCaptureBoboCombatRoot(raw:SqlConnection,ownerId:string,installation:string):boolean{
  try{ return boboCombatCatalog(raw)&&!boboAttemptOpen({raw,ownerId,installation}); }catch{return false;}
}
export function mayCaptureBoboCombat(ctx:GrowthNativeContext):boolean{
  const phase=ctx.mode==='turn'?'idle':'active';
  return allowed(ctx,phase)&&exactWorld(ctx,'mayCaptureOriginalBobo')&&
    mayCaptureBoboCombatRoot(ctx.raw,ctx.ownerId,ctx.installation)&&ctx.world.mayCaptureOriginalBobo(ctx,phase);
}
export function captureBoboCombatTerminal(ctx:GrowthNativeContext):string|null{
  if(ctx.mode!=='capture'||!mayCaptureBoboCombat(ctx))return null;
  const image=stageBoboCombatProjection(ctx);
  if(!image||!image.verify('active'))return null;
  const word=JSON.stringify(image.head);
  return verifyBoboCombatTerminalRaw(ctx.raw,ctx.ownerId,ctx.installation,ctx.frame,word)?word:null;
}
export function restoreBoboCombatTerminal(ctx:GrowthNativeContext,word:string):boolean{
  if(ctx.mode!=='restore'||!allowed(ctx,'active')||!exactWorld(ctx,'installOriginalBobo'))return false;
  const got=readBoboCombatTerminalRaw(ctx.raw,ctx.ownerId,ctx.installation,ctx.frame,word);
  return !!got&&ctx.world.installOriginalBobo(ctx,got.cut)&&allowed(ctx,'active');
}

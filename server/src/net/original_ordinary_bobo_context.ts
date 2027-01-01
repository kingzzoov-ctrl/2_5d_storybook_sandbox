/** Meadow Bobo extends only the genuine separately selected native context.
 * The old context constructor without this explicit variant still requires
 * the original first-hunt physical root. */
import { readOriginalMeadowBoboGrowthIdentity,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { withGrowthNativeContext,readGrowthNativeContext,
  type GrowthContextInput,type GrowthNativeContext,type GrowthPhase } from './original_ordinary_first_hunt_context.ts';
export type { GrowthNativeContext,GrowthStage } from './original_ordinary_first_hunt_context.ts';
export function withBoboNativeContext<T>(input:Omit<GrowthContextInput,'variant'>,fn:(ctx:GrowthNativeContext)=>T):T{
  return withGrowthNativeContext({...input,variant:'meadow-bobo'},ctx=>{
    if(!readBoboNativeContext(ctx,input.lane.mode==='turn'?'idle':'active'))throw Error('Actual selected Meadow Bobo native root changed');
    return fn(ctx);
  });
}
export function readBoboNativeContext(value:unknown,phase:GrowthPhase):GrowthNativeContext|null{
  try{
    const ctx=readGrowthNativeContext(value,phase);
    if(!ctx)return null;
    const phaseOf=ctx.mode==='restore'?'terminal':ctx.mode==='install'?'installing':'live';
    return readOriginalMeadowBoboGrowthIdentity(ctx.raw,ctx.ownerId,phaseOf,phase==='active')?.installation===ctx.installation?ctx:null;
  }catch{return null;}
}
export function isActualBoboEconRaw(raw:SqlConnection,ownerId:string,installation:string):boolean{
  const active=readOriginalNodeSqliteNativeTransactionActive(raw);
  return typeof active==='boolean'&&(['installing','live','terminal'] as const).some(phase=>
    readOriginalMeadowBoboGrowthIdentity(raw,ownerId,phase,active)?.installation===installation);
}

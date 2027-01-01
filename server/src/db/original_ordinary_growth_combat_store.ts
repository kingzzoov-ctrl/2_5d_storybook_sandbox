/** Native selected V1 growth root integration. SQL is used only inside the
 * exact supplier's active File lease. No public caller can supply a World,
 * owner or op authority; World re-proves its real Room permit at each write. */
import { WorldSim } from '../sim/world_sim.ts';
import { growthDropIdentity,growthProgressFact,growthStrikeCommand,growthStrikeFact,
  type GrowthNativePhase,type GrowthProgress,type GrowthStrikeCommand,type GrowthStrikeFact,
  type GrowthWorldPermit,sameOriginalGrowthProgress } from '../combat/original_ordinary_growth_combat.ts';
import type { GrowthGroundCut } from '../combat/original_ordinary_growth_ground.ts';
import { isOriginalMeadowBoboSelectedRaw,type SqlConnection } from './driver.sqlite.ts';
import { readBoboVictoryProgression } from './original_ordinary_bobo_records.ts';
import { readBoboEconGear } from '../net/original_ordinary_bobo_economy.ts';
import { combatantStats } from '../combat/weapons.ts';

export const GROWTH_COMBAT_STATE='ordinary_growth_combat_state' as const;
export const GROWTH_COMBAT_KILL='ordinary_growth_combat_kill' as const;
const stateDDL='CREATE TABLE '+GROWTH_COMBAT_STATE+
  ' (installation TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL CHECK(version>=1), frame INTEGER NOT NULL CHECK(frame>=0), drops_word TEXT NOT NULL, projection_json TEXT NOT NULL, progress_json TEXT NOT NULL) WITHOUT ROWID';
const killDDL='CREATE TABLE '+GROWTH_COMBAT_KILL+
  ' (life_ref TEXT PRIMARY KEY NOT NULL, installation TEXT NOT NULL, action_epoch TEXT NOT NULL, action_id TEXT NOT NULL, fact_json TEXT NOT NULL, UNIQUE(installation,action_epoch,action_id)) WITHOUT ROWID';
export const GROWTH_COMBAT_DDL=Object.freeze([stateDDL,killDDL] as const);
export const growthCombatCatalog=Object.freeze({[GROWTH_COMBAT_STATE]:stateDDL,[GROWTH_COMBAT_KILL]:killDDL});
export interface GrowthCombatStoreContext extends GrowthWorldPermit {
  readonly raw:SqlConnection;
  readonly world:WorldSim;
  readonly nowMs:number;
  invokeBasic(op:GrowthStrikeCommand,carrier?:object):void;
}
type NativeScope=Readonly<{raw:SqlConnection;ownerId:string;installation:string}>;
type NativeImage=Readonly<{frame:number;dropsWord:string;cut:GrowthGroundCut;progress:GrowthProgress}>;
type StateRecord=Readonly<NativeImage&{version:number;projectionJson:string;progressJson:string}>;
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>v!==null&&
  typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&Reflect.ownKeys(v).length===keys.length&&
  keys.every(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !!d&&d.enumerable&&'value' in d;});
const active=(c:GrowthCombatStoreContext,phase:GrowthNativePhase)=>Object.getPrototypeOf(c.world)===WorldSim.prototype&&
  c.raw.nativeTransactionStatusSupported===true&&c.raw.isTransactionActive?.()===(phase==='active')&&c.current(phase);
function projection(v:unknown):v is GrowthGroundCut{
  if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length>4096||
    Reflect.ownKeys(v).length!==v.length+1)return false;
  const refs=new Set<string>(),indices=new Set<number>();
  for(let j=0;j<v.length;j++){
    const k=Object.getOwnPropertyDescriptor(v,j)?.value;
    if(!exact(k,['identity','index'])||!growthDropIdentity(k.identity)||refs.has(k.identity.ref)||
      !(k.index===null||int(k.index)&&!indices.has(k.index)))return false;
    refs.add(k.identity.ref);if(k.index!==null)indices.add(k.index);
  }
  return true;
}
function canonicalImage(v:unknown):v is NativeImage{
  return exact(v,['frame','dropsWord','cut','progress'])&&int(v.frame)&&typeof v.dropsWord==='string'&&v.dropsWord.length>0&&
    projection(v.cut)&&growthProgressFact(v.progress);
}
function readState(ctx:NativeScope):StateRecord|null{
  const rows=ctx.raw.all('SELECT installation,version,frame,drops_word,projection_json,progress_json FROM main.'+
    GROWTH_COMBAT_STATE+' LIMIT 2',[]);
  if(!rows.length)return null;
  const r=rows[0];
  if(rows.length!==1||!r||r.installation!==ctx.installation||!int(r.version)||r.version<1||!int(r.frame)||
    typeof r.drops_word!=='string'||typeof r.projection_json!=='string'||typeof r.progress_json!=='string')
    throw Error('Original growth combat state row is ambiguous');
  const cut:unknown=JSON.parse(r.projection_json),progress:unknown=JSON.parse(r.progress_json);
  const image={frame:r.frame,dropsWord:r.drops_word,cut,progress};
  if(!canonicalImage(image)||JSON.stringify(image.cut)!==r.projection_json||JSON.stringify(image.progress)!==r.progress_json)
    throw Error('Original growth combat state words are not canonical');
  return Object.freeze({...image,version:r.version,projectionJson:r.projection_json,progressJson:r.progress_json});
}
function sameState(s:StateRecord|null,version:number,image:NativeImage):boolean{
  return s?.version===version&&s.frame===image.frame&&s.dropsWord===image.dropsWord&&
    s.projectionJson===JSON.stringify(image.cut)&&s.progressJson===JSON.stringify(image.progress);
}
function exactNativeMax(ctx:NativeScope,progress:GrowthProgress):number|null{
  if(!isOriginalMeadowBoboSelectedRaw(ctx.raw))return progress.maxHp;
  const gear=readBoboEconGear(ctx.raw,ctx.ownerId,ctx.installation);
  if(!gear)return null;
  const max=combatantStats(progress.level,[gear.weapon,gear.armor].filter(n=>n!==0)).maxHp;
  return int(max)&&max>=progress.maxHp?max:null;
}
function physicalImage(ctx:NativeScope,image:NativeImage):boolean{
  const rows=ctx.raw.all('SELECT room_id,drops_json FROM main.room_runtime_state LIMIT 2',[]);
  const owners=ctx.raw.all('SELECT id,level,exp,max_hp FROM main.users LIMIT 2',[]);
  return rows.length===1&&rows[0]?.room_id==='play'&&rows[0].drops_json===image.dropsWord&&
    owners.length===1&&owners[0]?.id===ctx.ownerId&&owners[0].level===image.progress.level&&
    owners[0].exp===image.progress.exp&&owners[0].max_hp===exactNativeMax(ctx,image.progress);
}
/** The file is a single selected owner: every committed original kill
 * has exactly its original three retained identities, gone or present.
 * Validate both directions; an omitted full trio is not a valid cold cut. */
function legitimateProjection(ctx:NativeScope,image:NativeImage):boolean{
  const rows=ctx.raw.all('SELECT installation,life_ref,action_epoch,action_id,fact_json FROM main.'+
    GROWTH_COMBAT_KILL+' LIMIT 1366',[]);
  if(rows.length>1365||image.cut.length!==rows.length*3)return false;
  const facts:Pick<GrowthStrikeFact,'frame'|'progressBefore'|'progressAfter'>[]=[],
    all=new Map<string,NonNullable<GrowthStrikeFact['settlement']>['drops'][number]>();
  const lifeKeys=new Set<string>(),actKeys=new Set<string>();
  for(const row of rows){
    if(row.installation!==ctx.installation||typeof row.life_ref!=='string'||typeof row.fact_json!=='string')return false;
    const fact:unknown=JSON.parse(row.fact_json);
    if(!growthStrikeFact(fact)||fact.strike!=='kill'||fact.life.lifeRef!==row.life_ref||
      fact.epoch!==row.action_epoch||fact.id!==row.action_id||lifeKeys.has(row.life_ref)||
      actKeys.has(fact.epoch+':'+fact.id)||JSON.stringify(fact)!==row.fact_json||!fact.settlement||fact.frame>image.frame)return false;
    lifeKeys.add(row.life_ref);actKeys.add(fact.epoch+':'+fact.id);
    facts.push(fact);
    for(const d of fact.settlement.drops){
      if(all.has(d.ref))return false;
      all.set(d.ref,d);
    }
  }
  for(const {identity:d} of image.cut){
    const got=all.get(d.ref);
    if(!got||got.lifeRef!==d.lifeRef||got.itemId!==d.itemId||got.x!==d.x||got.y!==d.y)return false;
    all.delete(d.ref);
  }
  if(all.size!==0)return false;
  if(isOriginalMeadowBoboSelectedRaw(ctx.raw)){
    const wins=readBoboVictoryProgression(ctx.raw,ctx.ownerId,ctx.installation,image.frame);
    if(wins===null)return false;
    for(const awarded of wins)facts.push(awarded);
  }
  // Existing Room AC permits only one attack within its cooldown window.
  // Real old frames are monotonically restored in this selected same file.
  // The new independent history cannot skip credited growth or import XP
  // from a different seed/cut. Each fact passed the original share formula.
  facts.sort((a,b)=>a.frame-b.frame);
  let prior:GrowthProgress|null=null,last=-1;
  for(const f of facts){
    if(f.frame<=last||(!prior?(f.progressBefore.level!==1||f.progressBefore.exp!==0||f.progressBefore.totalExp!==0):
      !sameOriginalGrowthProgress(prior,f.progressBefore)))return false;
    prior=f.progressAfter;last=f.frame;
  }
  return prior?sameOriginalGrowthProgress(prior,image.progress):
    image.progress.level===1&&image.progress.exp===0&&image.progress.totalExp===0;
}
function readNativeOwnerWord(ctx:NativeScope,image:NativeImage):string|null{
  const rows=ctx.raw.all('SELECT id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,inventory_json,updated_at FROM main.users LIMIT 2',[]);
  const u=rows[0];
  if(rows.length!==1||u?.id!==ctx.ownerId||u.level!==image.progress.level||u.exp!==image.progress.exp||
    u.max_hp!==exactNativeMax(ctx,image.progress)||!int(u.hp)||typeof u.max_hp!=='number'||u.hp>u.max_hp||
    ![u.pos_x,u.pos_y,u.pos_z].every(v=>typeof v==='number'&&Number.isFinite(v))||
    typeof u.inventory_json!=='string'||!int(u.updated_at))return null;
  return JSON.stringify(u);
}
function installImage(ctx:GrowthCombatStoreContext,image:NativeImage){
  if(!active(ctx,'active')||!canonicalImage(image)||!physicalImage(ctx,image))return null;
  const ownerWord=readNativeOwnerWord(ctx,image);
  if(!ownerWord)return null;
  const before=readState(ctx),version=(before?.version??0)+1;
  if(!int(version)||before&&image.frame<before.frame)return null;
  if(!before&&ctx.raw.get('SELECT life_ref FROM main.'+GROWTH_COMBAT_KILL+' LIMIT 1',[])!==undefined)return null;
  const cut=JSON.stringify(image.cut),progress=JSON.stringify(image.progress);
  let rows:number;
  if(!before)rows=ctx.raw.run('INSERT INTO main.'+GROWTH_COMBAT_STATE+' VALUES(?,?,?,?,?,?)',
    [ctx.installation,version,image.frame,image.dropsWord,cut,progress]).changes;
  else rows=ctx.raw.run('UPDATE main.'+GROWTH_COMBAT_STATE+
    ' SET version=?,frame=?,drops_word=?,projection_json=?,progress_json=?'+
    ' WHERE installation=? AND version=? AND frame=? AND drops_word=? AND projection_json=? AND progress_json=?',
    [version,image.frame,image.dropsWord,cut,progress,ctx.installation,before.version,before.frame,
      before.dropsWord,before.projectionJson,before.progressJson]).changes;
  const verify=(phase:GrowthNativePhase)=>{
    try{return active(ctx,phase)&&sameState(readState(ctx),version,image)&&physicalImage(ctx,image)&&
      readNativeOwnerWord(ctx,image)===ownerWord&&active(ctx,phase);}
    catch{return false;}
  };
  return rows===1&&verify('active')?Object.freeze({image,version,verify}):null;
}

/** Share one native writer after actual ground/XP/tea changes in the selected
 * action. A caller cannot update an independent fake V6/state mirror. */
function stageProjection(ctx:GrowthCombatStoreContext){
  if(!active(ctx,'active')||ctx.world.stageOriginalGrowthAssetCut!==WorldSim.prototype.stageOriginalGrowthAssetCut||
    !int(ctx.nowMs))return null;
  const post=WorldSim.prototype.stageOriginalGrowthAssetCut.call(ctx.world,ctx,ctx.nowMs);
  if(!post)return null;
  return installImage(ctx,{frame:post.frame,dropsWord:post.dropsWord,cut:post.cut,progress:post.progress});
}
export function stageGrowthCombatProjection(ctx:GrowthCombatStoreContext){
  const out=stageProjection(ctx);
  const verify=(p:GrowthNativePhase)=>{
    try{return !!out&&out.verify(p)&&legitimateProjection(ctx,out.image)&&active(ctx,p);}
    catch{return false;}
  };
  return out&&verify('active')?Object.freeze({...out,verify}):null;
}
export function readGrowthCombatProgress(ctx:GrowthCombatStoreContext){
  return active(ctx,'idle')&&ctx.world.readOriginalGrowthCombatProgress===WorldSim.prototype.readOriginalGrowthCombatProgress?
    WorldSim.prototype.readOriginalGrowthCombatProgress.call(ctx.world,ctx):null;
}
export function readGrowthStrikeOffers(ctx:GrowthCombatStoreContext){
  return active(ctx,'idle')&&ctx.world.readOriginalGrowthStrikeOffers===WorldSim.prototype.readOriginalGrowthStrikeOffers?
    WorldSim.prototype.readOriginalGrowthStrikeOffers.call(ctx.world,ctx):null;
}
export function readGrowthDropOffers(ctx:GrowthCombatStoreContext){
  return active(ctx,'idle')&&ctx.world.readOriginalGrowthDropOffers===WorldSim.prototype.readOriginalGrowthDropOffers?
    WorldSim.prototype.readOriginalGrowthDropOffers.call(ctx.world,ctx):null;
}
export function stageGrowthStrike(ctx:GrowthCombatStoreContext,op:GrowthStrikeCommand){
  if(!active(ctx,'active')||!growthStrikeCommand(op)||
    ctx.world.prepareOriginalGrowthStrike!==WorldSim.prototype.prepareOriginalGrowthStrike)return {kind:'denied'} as const;
  // Both a ref and its real life are independently unique on this physical
  // file. A prior cold fact is read-only through the outer File; never replay.
  const duplicate=()=>ctx.raw.get('SELECT life_ref FROM main.'+GROWTH_COMBAT_KILL+
    ' WHERE life_ref=? OR (installation=? AND action_epoch=? AND action_id=?) LIMIT 1',
    [op.lifeRef,ctx.installation,op.epoch,op.id])!==undefined;
  if(duplicate())return {kind:'denied'} as const;
  const run=WorldSim.prototype.prepareOriginalGrowthStrike.call(ctx.world,ctx,op);
  if(!run)return {kind:'denied'} as const;
  const out=run.apply(token=>ctx.invokeBasic(op,token));
  if(out.kind==='denied')return out;
  const fact=out.fact;
  if(!growthStrikeFact(fact)||fact.life.worldGeneration!==ctx.worldGeneration||fact.life.lifeRef!==op.lifeRef||
    fact.revision!==op.revision||fact.epoch!==op.epoch||fact.id!==op.id||!run.after('active'))
    throw Error('Original growth strike cannot certify hot candidate');
  const cut=stageProjection(ctx);
  if(!cut||cut.image.frame!==fact.frame||JSON.stringify(cut.image.progress)!==JSON.stringify(fact.progressAfter))
    throw Error('Original growth exact strike cut could not be written');
  const killRow=JSON.stringify(fact),killed=fact.strike==='kill';
  if(killed&&ctx.raw.run('INSERT INTO main.'+GROWTH_COMBAT_KILL+' VALUES(?,?,?,?,?)',
    [op.lifeRef,ctx.installation,op.epoch,op.id,killRow]).changes!==1)
    throw Error('Original growth native unique death receipt write is unconfirmed');
  const verify=(p:GrowthNativePhase)=>{
    try{
      if(!run.after(p)||!cut.verify(p)||!legitimateProjection(ctx,cut.image))return false;
      if(!killed)return !duplicate()&&active(ctx,p);
      const r=ctx.raw.get('SELECT installation,life_ref,action_epoch,action_id,fact_json FROM main.'+
        GROWTH_COMBAT_KILL+' WHERE life_ref=?',[op.lifeRef]);
      return r?.installation===ctx.installation&&r.life_ref===op.lifeRef&&r.action_epoch===op.epoch&&
        r.action_id===op.id&&r.fact_json===killRow&&active(ctx,p);
    }catch{return false;}
  };
  if(!verify('active'))throw Error('Original growth exact raw strike result did not read back');
  return {kind:'staged',receipt:fact as GrowthStrikeFact,verify,rollback:run.rollback,
    publish:()=>verify('idle')&&run.publish()} as const;
}

/** Used after the unchanged actual selected V6/native player terminal save.
 * It seals the complete projection of those same physical rows. */
export function captureGrowthCombatTerminal(ctx:GrowthCombatStoreContext):string|null{
  if(!active(ctx,'active')||ctx.world.readOriginalGrowthCombatTerminal!==WorldSim.prototype.readOriginalGrowthCombatTerminal)return null;
  const image=WorldSim.prototype.readOriginalGrowthCombatTerminal.call(ctx.world,ctx,'active');
  const saved=image&&legitimateProjection(ctx,image)&&installImage(ctx,image);
  return saved&&saved.verify('active')?JSON.stringify({installation:ctx.installation,
    version:saved.version,frame:saved.image.frame,dropsWord:saved.image.dropsWord,cut:saved.image.cut,progress:saved.image.progress}):null;
}
function readRawTerminal(ctx:NativeScope,word:string,frame?:number){
  try{
    const s:unknown=JSON.parse(word);
    if(!exact(s,['installation','version','frame','dropsWord','cut','progress'])||s.installation!==ctx.installation||
      !int(s.version)||!int(s.frame)||typeof s.dropsWord!=='string'||!projection(s.cut)||!growthProgressFact(s.progress))return null;
    const image={frame:s.frame,dropsWord:s.dropsWord,cut:s.cut,progress:s.progress};
    const ordered={installation:ctx.installation,version:s.version,...image};
    return (frame===undefined||image.frame===frame)&&JSON.stringify(ordered)===word&&
      sameState(readState(ctx),s.version,image)&&physicalImage(ctx,image)&&legitimateProjection(ctx,image)?image:null;
  }catch{return null;}
}
/** Raw matched terminal section before a real World or body is restored.
 * The outer file owns identity and native transaction/engine authentication. */
export function verifyGrowthCombatTerminalRaw(raw:SqlConnection,ownerId:string,installation:string,frame:number,word:string):boolean{
  return int(frame)&&readRawTerminal({raw,ownerId,installation},word,frame)!==null;
}
/** Rebind exact restored V6 identities before first publication. If the old
 * authenticated restore installs the body in a later turn, call the separate
 * progress proof then; do not run gainExp or create a second body. */
export function restoreGrowthCombatTerminal(ctx:GrowthCombatStoreContext,word:string,phase:GrowthNativePhase='active'):boolean{
  const image=active(ctx,phase)?readRawTerminal(ctx,word):null;
  return !!image&&ctx.world.installOriginalGrowthCombat===WorldSim.prototype.installOriginalGrowthCombat&&
    WorldSim.prototype.installOriginalGrowthCombat.call(ctx.world,ctx,phase,image.cut)&&active(ctx,phase);
}
export function restoreGrowthCombatOwnerProgress(ctx:GrowthCombatStoreContext,word:string,phase:GrowthNativePhase='active'):boolean{
  const image=active(ctx,phase)?readRawTerminal(ctx,word):null;
  return !!image&&ctx.world.restoreOriginalGrowthCombatProgress===WorldSim.prototype.restoreOriginalGrowthCombatProgress&&
    WorldSim.prototype.restoreOriginalGrowthCombatProgress.call(ctx.world,ctx,image.progress,phase)&&active(ctx,phase);
}
export function installFreshGrowthCombat(ctx:GrowthCombatStoreContext,phase:GrowthNativePhase='active'):boolean{
  return active(ctx,phase)&&readState(ctx)===null&&
    ctx.raw.get('SELECT life_ref FROM main.'+GROWTH_COMBAT_KILL+' LIMIT 1',[])===undefined&&
    ctx.world.installOriginalGrowthCombat===WorldSim.prototype.installOriginalGrowthCombat&&
    WorldSim.prototype.installOriginalGrowthCombat.call(ctx.world,ctx,phase,null);
}

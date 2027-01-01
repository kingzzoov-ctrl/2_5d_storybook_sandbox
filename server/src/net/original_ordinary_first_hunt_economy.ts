/** Exact, separately selected ordinary economy cut. All writers run inside
 * the File's existing native transaction. No function opens a transaction,
 * creates a writer, substitutes an old file, or sends a gameplay receipt. */
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { SLOW_TICK_HZ } from '../../../shared/types/physics.ts';
import { observePlayerLedger,PLAYER_LEDGER_ITEM_MAX,PLAYER_LEDGER_VERSION } from '../db/repo.ts';
import { readGrowthNativeContext,type GrowthNativeContext } from './original_ordinary_first_hunt_context.ts';
import { isActualBoboEconRaw,readBoboNativeContext } from './original_ordinary_bobo_context.ts';
import { readBoboBerrySpendPermit } from './original_ordinary_bobo_economy_permit.ts';
import type { GrowthGroundStaging } from '../combat/original_ordinary_growth_ground.ts';
import { FIRST_HUNT_BERRY,FIRST_HUNT_TEA,EMPTY_GROWTH_ECON,canonicalGrowthDrop,growthSafeCount,
  readGrowthEconWord,appendGrowthEcon,growthEconomyHasCapacity,expectedGrowthTeaDoses,matchesGrowthTeaRecipe,
  type GrowthEconEvent,type GrowthEconReplay } from './original_ordinary_first_hunt_economy_domain.ts';

import { GROWTH_ECON_HEAD,growthEconCatalog } from '../db/original_ordinary_first_hunt_economy_schema.ts';
export { GROWTH_ECON_HEAD,GROWTH_ECON_DDL,growthEconCatalog } from '../db/original_ordinary_first_hunt_economy_schema.ts';
type Phase='active'|'idle';
export type GrowthEconInput=Readonly<{kind:'pickup';ground:GrowthGroundStaging}>|Readonly<{kind:'make-tea'}>|Readonly<{kind:'drink-tea'}>;
type EconoAction=GrowthEconInput['kind'];
export type GrowthEconOp=Readonly<{itemId:number;delta:number}>;
type Bag=Readonly<{json:string;at:number;hp:number;maxHp:number;total:number;counts:ReadonlyMap<number,number>}>;
export type GrowthEconBagTurn=Readonly<{kind:EconoAction;before:Bag;after:Readonly<{json:string;total:number;counts:ReadonlyMap<number,number>}>;
  ops:readonly GrowthEconOp[]}>;
export type GrowthEconBagLeg=Readonly<{kind:'denied'}>|Readonly<{kind:'ready';
  current(phase:Phase,hot:'before'|'after'):boolean;publish():boolean}>;
export type GrowthDrinkNativeObservation=Readonly<{hpBefore:number;hpAfter:number;maxHp:number;healedHp:number}>;
export type GrowthEconWorldLeg=Readonly<{
  current(phase:Phase,warm:'before'|'after'):boolean;
  readDoses(phase:Phase):readonly number[]|null;
  applyTea():GrowthDrinkNativeObservation;
  rollback():boolean;
}>;
type Permit=Readonly<{purpose:'turn';turn:GrowthEconBagTurn}>|Readonly<{purpose:'restore';seconds:readonly number[]}>;
const permits=new WeakMap<GrowthNativeContext,Permit>();
export function readGrowthEconBagTurn(ctx:GrowthNativeContext,turn:GrowthEconBagTurn,phase:Phase):boolean{
  const a=permits.get(ctx);
  return a?.purpose==='turn'&&a.turn===turn&&readGrowthNativeContext(ctx,phase)===ctx&&ctx.mode==='turn';
}
export function readGrowthEconRestorePermit(ctx:GrowthNativeContext,seconds:readonly number[]):boolean{
  const a=permits.get(ctx);
  return a?.purpose==='restore'&&a.seconds===seconds&&readGrowthNativeContext(ctx,'active')===ctx&&ctx.mode==='restore';
}
export type GrowthEconReceipt=Readonly<
  {kind:'pickup';dropRef:string;lifeRef:string;itemId:number;count:1;bagTotal:number}|
  {kind:'make-tea';brewRef:string;station:506;inputId:121;inputCount:2;itemId:601;count:1;bagTotal:number}|
  {kind:'drink-tea';brewRef:string;itemId:601;consumed:1;hpBefore:number;hpAfter:number;healedHp:number;maxHp:number;
    remainingSec:number;startedFrame:number;bagTotal:number}>;
export type GrowthEconStage=Readonly<{kind:'denied'}>|Readonly<{kind:'staged';receipt:GrowthEconReceipt;
  verify(phase:Phase):boolean;rollback():boolean;publish():boolean}>;
const deny=Object.freeze({kind:'denied'} as const);
function fail():never{throw Error('Unconfirmed first-hunt economy cut');}
const same=(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>)=>a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
const nativeSame=(ctx:GrowthNativeContext,phase:Phase)=>readGrowthNativeContext(ctx,phase)===ctx;
const ownedIds=Object.freeze([121,162,601,755] as const);
const isKnownBag=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
type Head=Readonly<{raw:string;count:number;replay:GrowthEconReplay}>;
function head(ctx:GrowthNativeContext,phase:Phase):Head|null{
  try{
    if(!nativeSame(ctx,phase)||!growthEconCatalog(ctx.raw))return null;
    const rows=ctx.raw.all('SELECT slot,owner_id,installation,event_count,state_json FROM main.'+GROWTH_ECON_HEAD+' LIMIT 2',[]);
    const r=rows[0];
    if(rows.length!==1||r?.slot!==1||r.owner_id!==ctx.ownerId||r.installation!==ctx.installation||
      !growthSafeCount(r.event_count)||typeof r.state_json!=='string')return null;
    const replay=readGrowthEconWord(r.state_json,readBoboNativeContext(ctx,phase)===ctx);
    if(!replay||replay.image.events.length!==r.event_count||!nativeSame(ctx,phase))return null;
    return Object.freeze({raw:r.state_json,count:r.event_count,replay});
  }catch{return null;}
}
export function installGrowthEconHead(ctx:GrowthNativeContext):string{
  if(!nativeSame(ctx,'active')||ctx.mode!=='install'||ctx.frame!==0||!growthEconCatalog(ctx.raw)||
    ctx.raw.all('SELECT slot FROM main.'+GROWTH_ECON_HEAD+' LIMIT 2',[]).length!==0)return fail();
  const raw=JSON.stringify(EMPTY_GROWTH_ECON);
  if(ctx.raw.run('INSERT INTO main.'+GROWTH_ECON_HEAD+' (slot,owner_id,installation,event_count,state_json) VALUES(1,?,?,0,?)',
    [ctx.ownerId,ctx.installation,raw]).changes!==1||head(ctx,'active')?.raw!==raw)return fail();
  return raw;
}
function bag(ctx:GrowthNativeContext,phase:Phase):Bag|null{
  try{
    if(!nativeSame(ctx,phase))return null;
    const rows=ctx.raw.all('SELECT id,inventory_json,updated_at,hp,max_hp FROM main.users LIMIT 2',[]);
    const b=rows[0],r=observePlayerLedger(ctx.db,ctx.ownerId);
    if(rows.length!==1||b?.id!==ctx.ownerId||typeof b.inventory_json!=='string'||b.inventory_json.length>131072||
      !growthSafeCount(b.updated_at)||!growthSafeCount(b.hp)||!growthSafeCount(b.max_hp)||b.max_hp<1||b.hp>b.max_hp||
      (r.kind!=='canonical-empty'&&r.kind!=='canonical-positive'))return null;
    const parsed:unknown=JSON.parse(b.inventory_json);
    if(!isKnownBag(parsed)||parsed.$v!==PLAYER_LEDGER_VERSION||parsed.$total!==r.ledger.total||
      Object.keys(parsed).filter(k=>/^[1-9][0-9]*$/.test(k)).length!==r.ledger.counts.size||
      ![...r.ledger.counts].every(([id,n])=>parsed[String(id)]===n))return null;
    const q=ctx.raw.get('SELECT id,inventory_json,updated_at,hp,max_hp FROM main.users WHERE id=?',[ctx.ownerId]);
    if(!q||q.id!==b.id||q.inventory_json!==b.inventory_json||q.updated_at!==b.updated_at||q.hp!==b.hp||q.max_hp!==b.max_hp||
      !nativeSame(ctx,phase))return null;
    return Object.freeze({json:b.inventory_json,at:b.updated_at,hp:b.hp,maxHp:b.max_hp,total:r.ledger.total,
      counts:new Map(r.ledger.counts)});
  }catch{return null;}
}
function sameBag(a:Bag|null,b:Bag):boolean{
  return !!a&&a.json===b.json&&a.at===b.at&&a.hp===b.hp&&a.maxHp===b.maxHp&&a.total===b.total&&same(a.counts,b.counts);
}
function tracks(replay:GrowthEconReplay,b:ReadonlyMap<number,number>):boolean{
  return ownedIds.every(id=>(b.get(id)??0)===(replay.counts.get(id)??0));
}
function deltaBag(before:Bag,ops:readonly GrowthEconOp[]):GrowthEconBagTurn['after']|null{
  const data:unknown=JSON.parse(before.json);
  if(!isKnownBag(data))return null;
  const n=new Map(before.counts);
  let total=before.total;
  for(const o of ops){
    const next=(n.get(o.itemId)??0)+o.delta;
    if(!growthSafeCount(next))return null;
    if(next===0){n.delete(o.itemId);delete data[String(o.itemId)];}
    else {n.set(o.itemId,next);data[String(o.itemId)]=next;}
    total+=o.delta;
  }
  if(n.size>PLAYER_LEDGER_ITEM_MAX||!growthSafeCount(total))return null;
  data.$total=total;
  return Object.freeze({counts:n,json:JSON.stringify(data),total});
}
function checkDoses(replay:GrowthEconReplay,frame:number,doses:readonly number[]|null):boolean{
  const e=expectedGrowthTeaDoses(replay.drinks,frame);
  return !!doses&&!!e&&doses.length===e.length&&doses.every((x,i)=>x===e[i]?.remainingSec);
}
function writeHead(ctx:GrowthNativeContext,previous:Head,next:GrowthEconReplay){
  if(head(ctx,'active')?.raw!==previous.raw)return fail();
  const word=JSON.stringify(next.image);
  if(ctx.raw.run('UPDATE main.'+GROWTH_ECON_HEAD+' SET event_count=?,state_json=?'+
    ' WHERE slot=1 AND owner_id=? AND installation=? AND event_count=? AND state_json=?',
    [next.image.events.length,word,ctx.ownerId,ctx.installation,previous.count,previous.raw]).changes!==1||
    head(ctx,'active')?.raw!==word)return fail();
  return word;
}
export function stageGrowthEcon(ctx:GrowthNativeContext,op:GrowthEconInput):GrowthEconStage{
  if(!nativeSame(ctx,'active')||ctx.mode!=='turn'||!ctx.actionRef||permits.has(ctx)||!growthSafeCount(ctx.nowMs))return fail();
  const ref=ctx.epoch+':'+ctx.actionRef,prior=head(ctx,'active'),before=bag(ctx,'active');
  if(!prior||!before||!tracks(prior.replay,before.counts)||ctx.nowMs<before.at)return fail();
  if(!growthEconomyHasCapacity(prior.replay,ref))return deny;
  if(ctx.world.prepareOriginalFirstHuntEconWorld!==Object.getPrototypeOf(ctx.world).prepareOriginalFirstHuntEconWorld||
    ctx.room.prepareOriginalFirstHuntEconBag!==Object.getPrototypeOf(ctx.room).prepareOriginalFirstHuntEconBag)return fail();
  const leg=ctx.world.prepareOriginalFirstHuntEconWorld(ctx,op.kind);
  if(!leg)return deny;
  const hotHp=ctx.world.vitalsOf(ctx.ownerId);
  if(!hotHp||hotHp.downed||!Number.isFinite(hotHp.hp)||hotHp.hp<=0||hotHp.hp>hotHp.maxHp||hotHp.maxHp!==before.maxHp||
    !leg.current('active','before')||!checkDoses(prior.replay,ctx.frame,leg.readDoses('active')))return fail();
  const ground=op.kind==='pickup'?op.ground:null;
  const drop=ground===null?null:canonicalGrowthDrop(ground.identity);
  let event:GrowthEconEvent|null=null;
  let ops:readonly GrowthEconOp[];
  if(op.kind==='pickup'){
    if(!ground||!drop||prior.replay.picked.has(drop.ref))return deny;
    if(!ctx.world.ownsOriginalGrowthGroundStage(ctx,ground,ground.identity))return fail();
    const state=ground.observe();
    if(state==='gone')return deny;
    if(state!=='present')return fail();
    event=Object.freeze({kind:'pickup',ref,frame:ctx.frame,drop});
    ops=Object.freeze([Object.freeze({itemId:drop.itemId,delta:1})]);
  }else if(op.kind==='make-tea'){
    const a=prior.replay.berries[0],b=prior.replay.berries[1];
    if(!a||!b||!matchesGrowthTeaRecipe(before.counts))return deny;
    event=Object.freeze({kind:'make-tea',ref,frame:ctx.frame,berries:Object.freeze([a,b] as const)});
    ops=Object.freeze([Object.freeze({itemId:FIRST_HUNT_BERRY,delta:-2}),Object.freeze({itemId:FIRST_HUNT_TEA,delta:1})]);
  }else if(op.kind==='drink-tea'){
    if(!prior.replay.brews[0]||!(before.counts.get(FIRST_HUNT_TEA)??0))return deny;
    ops=Object.freeze([Object.freeze({itemId:FIRST_HUNT_TEA,delta:-1})]);
  }else return fail();
  const after=deltaBag(before,ops);
  if(!after)return deny;
  let next=event?appendGrowthEcon(prior.replay,event):null;
  if(event&&(!next||!tracks(next,after.counts)))return fail();
  const turn=Object.freeze({kind:op.kind,before,after,ops}),permit=Object.freeze({purpose:'turn' as const,turn});
  permits.set(ctx,permit);
  try{
    const room=ctx.room.prepareOriginalFirstHuntEconBag(ctx,turn);
    if(!room)return fail();
    if(room.kind==='denied')return deny;
    if(!room.current('active','before')||!sameBag(bag(ctx,'active'),before)||!leg.current('active','before'))return fail();
    const rollback=():boolean=>{
      if(!nativeSame(ctx,'idle')||head(ctx,'idle')?.raw!==prior.raw||!sameBag(bag(ctx,'idle'),before)||
        !room.current('idle','before'))return false;
      // The native ground stage has separately enlisted its exact row undo.
      if(!leg.rollback()||!leg.current('idle','before')||!checkDoses(prior.replay,ctx.frame,leg.readDoses('idle')))return false;
      return nativeSame(ctx,'idle');
    };
    const enlisted:unknown=ctx.enlistRollback(rollback);
    if(enlisted===false)return fail();
    let savedHp=Math.trunc(hotHp.hp),receipt:GrowthEconReceipt;
    if(op.kind==='pickup'&&ground&&drop){
      if(!ground.stageTake()||!ground.after('active'))return fail();
      receipt=Object.freeze({kind:'pickup',dropRef:drop.ref,lifeRef:drop.lifeRef,itemId:drop.itemId,count:1,bagTotal:after.total});
    }else if(op.kind==='make-tea'){
      receipt=Object.freeze({kind:'make-tea',brewRef:ref,station:506,inputId:121,inputCount:2,itemId:601,count:1,bagTotal:after.total});
    }else if(op.kind==='drink-tea'){
      const d=leg.applyTea(),brewRef=prior.replay.brews[0];
      if(!brewRef||d.hpBefore!==hotHp.hp||d.maxHp!==before.maxHp)return fail();
      savedHp=Math.trunc(d.hpAfter);
      event=Object.freeze({kind:'drink-tea',ref,frame:ctx.frame,brewRef,hpBefore:d.hpBefore,hpAfter:d.hpAfter,maxHp:d.maxHp,healedHp:d.healedHp});
      next=appendGrowthEcon(prior.replay,event);
      const seconds=leg.readDoses('active'),remainingSec=seconds?.[seconds.length-1];
      if(remainingSec===undefined)return fail();
      receipt=Object.freeze({kind:'drink-tea',brewRef,itemId:601,consumed:1,...d,remainingSec,startedFrame:ctx.frame,bagTotal:after.total});
    }else return fail();
    if(!next||!tracks(next,after.counts)||!leg.current('active','after')||
      !checkDoses(next,ctx.frame,leg.readDoses('active'))||!sameBag(bag(ctx,'active'),before)||
      !room.current('active','before'))return fail();
    const verifiedNext=next,nextWord=writeHead(ctx,prior,verifiedNext);
    if(ctx.raw.run('UPDATE main.users SET inventory_json=?,hp=?,updated_at=? WHERE id=? AND inventory_json=? AND hp=? AND max_hp=? AND updated_at=?',
      [after.json,savedHp,ctx.nowMs,ctx.ownerId,before.json,before.hp,before.maxHp,before.at]).changes!==1)return fail();
    const committed=Object.freeze({json:after.json,counts:after.counts,total:after.total,at:ctx.nowMs,hp:savedHp,maxHp:before.maxHp});
    let published=false,enteredPublish=false;
    const verify=(phase:Phase)=>head(ctx,phase)?.raw===nextWord&&sameBag(bag(ctx,phase),committed)&&
      (!ground||ground.after(phase))&&leg.current(phase,'after')&&checkDoses(verifiedNext,ctx.frame,leg.readDoses(phase))&&
      room.current(phase,published?'after':'before')&&nativeSame(ctx,phase);
    if(!verify('active'))return fail();
    const publish=()=>{
      if(enteredPublish||!verify('idle')||permits.has(ctx))return false;
      enteredPublish=true;
      permits.set(ctx,permit);
      try{if(!room.publish())return false;published=true;return verify('idle');}
      finally{permits.delete(ctx);}
    };
    return Object.freeze({kind:'staged',receipt,verify,rollback,publish});
  }finally{permits.delete(ctx);}
}
/** File asks for the exact current tea cut before releasing its retained
 * offline owner body. Every dose must be the already live original buff. */
export function captureGrowthEconTerminal(ctx:GrowthNativeContext):string{
  if(!nativeSame(ctx,'active')||ctx.mode!=='capture')return fail();
  const h=head(ctx,'active'),b=bag(ctx,'active');
  if(!h||!b||!tracks(h.replay,b.counts))return fail();
  const actual=ctx.world.readOriginalFirstHuntTeaDoses(ctx,'active');
  if(!checkDoses(h.replay,ctx.frame,actual))return fail();
  const expected=expectedGrowthTeaDoses(h.replay.drinks,ctx.frame);
  if(!expected||!actual)return fail();
  const doses=expected.map((d,i)=>Object.freeze({ref:d.ref,remainingSec:actual[i]!}));
  const vitals=ctx.world.vitalsOf(ctx.ownerId);
  if(!vitals||vitals.downed||!Number.isFinite(vitals.hp)||vitals.hp<1||vitals.hp>vitals.maxHp||
    vitals.maxHp!==b.maxHp||Math.trunc(vitals.hp)!==b.hp||!nativeSame(ctx,'active'))return fail();
  const raw=JSON.stringify({v:1,events:h.replay.image.events,cold:{frame:ctx.frame,hp:vitals.hp,maxHp:vitals.maxHp,doses}});
  const next=readGrowthEconWord(raw,h.replay.bobo);
  if(!next)return fail();
  return raw===h.raw?raw:writeHead(ctx,h,next);
}
export function observeGrowthEconTerminal(ctx:GrowthNativeContext):string|null{
  if(ctx.mode!=='capture'&&ctx.mode!=='restore')return null;
  const phase:Phase=nativeSame(ctx,'active')?'active':'idle';
  const h=head(ctx,phase),b=bag(ctx,phase);
  const cold=h?.replay.image.cold;
  if(!h||!b||!cold||!tracks(h.replay,b.counts)||cold.frame!==ctx.frame||
    Math.trunc(cold.hp)!==b.hp||cold.maxHp!==b.maxHp)return null;
  if(ctx.mode==='capture'){
    const live=ctx.world.vitalsOf(ctx.ownerId);
    if(!live||live.downed||live.hp!==cold.hp||live.maxHp!==cold.maxHp||
      !checkDoses(h.replay,ctx.frame,ctx.world.readOriginalFirstHuntTeaDoses(ctx,phase)))return null;
  }
  return h.raw;
}
export function restoreGrowthEconTerminal(ctx:GrowthNativeContext,word:string):boolean{
  if(!nativeSame(ctx,'active')||ctx.mode!=='restore'||permits.has(ctx)||observeGrowthEconTerminal(ctx)!==word)return false;
  const stored=readGrowthEconWord(word,readBoboNativeContext(ctx,'active')===ctx);
  const cold=stored?.image.cold;
  if(!stored||!cold||cold.frame!==ctx.frame)return false;
  const live=ctx.world.vitalsOf(ctx.ownerId);
  if(!live||live.downed||live.hp!==cold.hp||live.maxHp!==cold.maxHp)return false;
  const seconds=Object.freeze(cold.doses.map(d=>d.remainingSec));
  permits.set(ctx,Object.freeze({purpose:'restore',seconds}));
  try{
    return ctx.world.restoreOriginalFirstHuntTeaDoses(ctx,seconds)&&
      checkDoses(stored,ctx.frame,ctx.world.readOriginalFirstHuntTeaDoses(ctx,'active'))&&
      observeGrowthEconTerminal(ctx)===word&&nativeSame(ctx,'active');
  }finally{permits.delete(ctx);}
}

/** Read-only exact HP side of a sealed native terminal cut. The holder must
 * separately prove the real growth marker/root, sole owner, old FULL's
 * original U16 round, file digest, and actual snapshot/restore, not infer a
 * writer from a valid number. Cold restore never heals or consumes again. */
export function readGrowthEconTerminalHp(raw:SqlConnection,owner:string,installation:string,frame:number):
    Readonly<{hp:number;maxHp:number;word:string}>|null{
  try{
    if(!growthEconCatalog(raw))return null;
    const all=raw.all('SELECT slot,owner_id,installation,event_count,state_json FROM main.'+GROWTH_ECON_HEAD+' LIMIT 2',[]);
    const r=all[0],b=raw.get('SELECT id,hp,max_hp FROM main.users WHERE id=?',[owner]);
    if(all.length!==1||r?.slot!==1||r.owner_id!==owner||r.installation!==installation||
      typeof r.state_json!=='string'||b?.id!==owner)return null;
    const i=readGrowthEconWord(r.state_json,isActualBoboEconRaw(raw,owner,installation)),cold=i?.image.cold;
    if(!i||!cold||i.image.events.length!==r.event_count||cold.frame!==frame||
      b.hp!==Math.trunc(cold.hp)||b.max_hp!==cold.maxHp)return null;
    return Object.freeze({hp:cold.hp,maxHp:cold.maxHp,word:r.state_json});
  }catch{return null;}
}

/** Bounded real current selected-owner offers. These are never a durable
 * receipt or a reserved ingredient; active work repeats the native check. */
export function readGrowthEconOffers(ctx:GrowthNativeContext):readonly ('make-tea'|'drink-tea')[]|null{
  try{
    if(ctx.mode!=='turn'||ctx.actionRef!==null||!nativeSame(ctx,'idle'))return null;
    const h=head(ctx,'idle'),b=bag(ctx,'idle');
    if(!h||!b||!tracks(h.replay,b.counts))return null;
    const warm=ctx.room.pinOriginalOwn711HotBag(ctx.ownerId);
    if(!warm||warm.total!==b.total||!same(warm.counts,b.counts)||!warm.current('idle'))return null;
    const doses=ctx.world.readOriginalFirstHuntTeaDoses(ctx,'idle');
    if(!checkDoses(h.replay,ctx.frame,doses))return null;
    const ready:('make-tea'|'drink-tea')[]=[];
    if(h.replay.berries.length>=2&&matchesGrowthTeaRecipe(b.counts)&&
      ctx.world.prepareOriginalFirstHuntEconWorld(ctx,'make-tea','idle')?.current('idle','before'))ready.push('make-tea');
    if(h.replay.brews.length>0&&(b.counts.get(FIRST_HUNT_TEA)??0)>0&&
      ctx.world.prepareOriginalFirstHuntEconWorld(ctx,'drink-tea','idle')?.current('idle','before'))ready.push('drink-tea');
    return warm.current('idle')&&nativeSame(ctx,'idle')?Object.freeze(ready):null;
  }catch{return null;}
}
/** Logical half-seconds until the last still-real tea dose expires. The
 * original combined multiplier may fall sooner as earlier doses expire. */
export function growthEconTeaHalfSeconds(ctx:GrowthNativeContext):number|null{
  if(ctx.mode!=='turn'||ctx.actionRef!==null||!nativeSame(ctx,'idle'))return null;
  const h=head(ctx,'idle'),doses=ctx.world.readOriginalFirstHuntTeaDoses(ctx,'idle');
  if(!h||!doses||!checkDoses(h.replay,ctx.frame,doses)||!nativeSame(ctx,'idle'))return null;
  let longest=0;
  for(const d of doses)longest=Math.max(longest,d);
  return longest*SLOW_TICK_HZ;
}

/** Actual old-world installed physics cap, rather than a newly applied
 * FoodBuff that has not reached the native slow-frame physics yet. */
export function growthEconTeaMoveMultiplier(ctx:GrowthNativeContext):number|null{
  if(ctx.mode!=='turn'||ctx.actionRef!==null||!nativeSame(ctx,'idle'))return null;
  const v=ctx.world.readOriginalFirstHuntTeaMoveMultiplier(ctx);
  return v!==null&&nativeSame(ctx,'idle')?v:null;
}

/** Cross-section consistency only: the File must FIRST verify the actual
 * native combat projection and committed kill sources. No valid shape alone
 * proves a death, a native stack or a right to restore the file. */
export function verifyGrowthEconPickedGround(raw:SqlConnection,owner:string,installation:string,frame:number,
    econWord:string,combatWord:string):boolean{
  try{
    if(readGrowthEconTerminalHp(raw,owner,installation,frame)?.word!==econWord)return false;
    const e=readGrowthEconWord(econWord,isActualBoboEconRaw(raw,owner,installation)),c:unknown=JSON.parse(combatWord);
    if(!e||!isKnownBag(c)||c.installation!==installation||c.frame!==frame||!Array.isArray(c.cut)||c.cut.length>4096)return false;
    const ground=new Map<string,Readonly<{identity:NonNullable<ReturnType<typeof canonicalGrowthDrop>>;index:number|null}>>();
    for(const value of c.cut as unknown[]){
      if(!isKnownBag(value)||Object.keys(value).length!==2||!(value.index===null||growthSafeCount(value.index)))return false;
      const d=canonicalGrowthDrop(value.identity);
      if(!d||ground.has(d.ref))return false;
      ground.set(d.ref,{identity:d,index:value.index});
    }
    for(const [ref,picked] of e.picked){
      const q=ground.get(ref);
      if(!q||q.index!==null||JSON.stringify(q.identity)!==JSON.stringify(picked))return false;
    }
    return true;
  }catch{return false;}
}

/** Projection for the existing #711 source-stage reader, never an inventory
 * image or a writing permission. The real selected-growth marker/phase is
 * checked by Room first. Extra units must be proved by this exact physical
 * economic head and original complete owner row before omitting them from
 * the distinct #711-stage arithmetic. */
export function readGrowthEconOwn711Core(raw:SqlConnection,owner:string,installation:string,
  whole:Readonly<{counts:ReadonlyMap<number,number>;total:number}>):Readonly<{counts:ReadonlyMap<number,number>;total:number}>|null{
  try{
    if(!growthEconCatalog(raw)||!growthSafeCount(whole.total))return null;
    const heads=raw.all('SELECT slot,owner_id,installation,event_count,state_json FROM main.'+GROWTH_ECON_HEAD+' LIMIT 2',[]);
    const r=heads[0],players=raw.all('SELECT id,inventory_json FROM main.users LIMIT 2',[]),u=players[0];
    if(heads.length!==1||r?.slot!==1||r.owner_id!==owner||r.installation!==installation||
      !growthSafeCount(r.event_count)||typeof r.state_json!=='string'||players.length!==1||
      u?.id!==owner||typeof u.inventory_json!=='string'||u.inventory_json.length>131072)return null;
    const data:unknown=JSON.parse(u.inventory_json),growth=readGrowthEconWord(r.state_json,isActualBoboEconRaw(raw,owner,installation));
    if(!growth||growth.image.events.length!==r.event_count||!isKnownBag(data)||data.$v!==PLAYER_LEDGER_VERSION||
      data.$total!==whole.total||Object.keys(data).filter(k=>/^[1-9][0-9]*$/.test(k)).length!==whole.counts.size||
      ![...whole.counts].every(([id,n])=>growthSafeCount(id)&&id>0&&growthSafeCount(n)&&n>0&&data[String(id)]===n)||
      [...whole.counts.values()].reduce((n,k)=>n+k,0)!==whole.total||!tracks(growth,whole.counts))return null;
    const counts=new Map(whole.counts);
    for(const id of ownedIds)counts.delete(id);
    const total=[...counts.values()].reduce((n,k)=>n+k,0);
    const q=raw.get('SELECT id,inventory_json FROM main.users WHERE id=?',[owner]),
      same=raw.get('SELECT state_json,event_count FROM main.'+GROWTH_ECON_HEAD+
        ' WHERE slot=1 AND owner_id=? AND installation=?',[owner,installation]);
    return q?.id===owner&&q.inventory_json===u.inventory_json&&same?.state_json===r.state_json&&same.event_count===r.event_count&&
      growthSafeCount(total)?Object.freeze({counts,total}):null;
  }catch{return null;}
}

/** This is the one deduction of the twenty original picked berries.
 * It stages only provenance; the same Bobo outer turn still owns bag CAS,
 * native oven work, and the second joint proof, or all are rolled back. */
export function stageGrowthBoboBerries(ctx:GrowthNativeContext,token:object,berries:readonly string[]){
  if(ctx.mode!=='turn'||ctx.actionRef===null||readBoboNativeContext(ctx,'active')!==ctx||
     !readBoboBerrySpendPermit(ctx,token,berries))return null;
  const old=head(ctx,'active'),b=bag(ctx,'active'),ref=ctx.epoch+':'+ctx.actionRef;
  if(!old||!b||!old.replay.bobo||!tracks(old.replay,b.counts)||berries.length!==20||
     berries.some((r,i)=>r!==old.replay.berries[i]))return null;
  const next=appendGrowthEcon(old.replay,Object.freeze({kind:'bobo-bake-berries',ref,frame:ctx.frame,berries}));
  if(!next)return null;
  const word=writeHead(ctx,old,next);
  return Object.freeze({verify(phase:Phase){
    const now=head(ctx,phase),after=bag(ctx,phase);
    return readBoboNativeContext(ctx,phase)===ctx&&now?.raw===word&&!!after&&tracks(next,after.counts);
  },rollback(){return readBoboNativeContext(ctx,'idle')===ctx&&head(ctx,'idle')?.raw===old.raw&&sameBag(bag(ctx,'idle'),b);}});
}
export function readGrowthBoboBerries(ctx:GrowthNativeContext,phase:Phase):readonly string[]|null{
  if(readBoboNativeContext(ctx,phase)!==ctx)return null;
  const h=head(ctx,phase),b=bag(ctx,phase);
  return h?.replay.bobo&&b&&tracks(h.replay,b.counts)?h.replay.berries:null;
}
export function readGrowthBoboBakes(raw:SqlConnection,owner:string,installation:string):ReadonlyMap<string,readonly string[]>|null{
  try{
    if(!isActualBoboEconRaw(raw,owner,installation)||!growthEconCatalog(raw))return null;
    const a=raw.all('SELECT slot,owner_id,installation,event_count,state_json FROM main.'+GROWTH_ECON_HEAD+' LIMIT 2',[]);
    const r=a[0],e=readGrowthEconWord(r?.state_json,true);
    return a.length===1&&r?.slot===1&&r.owner_id===owner&&r.installation===installation&&
      e?.image.events.length===r.event_count&&e?e.boboBakes:null;
  }catch{return null;}
}

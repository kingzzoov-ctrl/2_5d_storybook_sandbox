/** Selected original Meadow Bobo; an economy operation never owns a second
 * transaction. The old material writers, Room AC, and combat ground are
 * genuine participants in the one selected File root. */
import { readOriginalMeadowBoboGrowthIdentity,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { observePlayerLedger,PLAYER_LEDGER_ITEM_MAX,PLAYER_LEDGER_VERSION } from '../db/repo.ts';
import { combatantStats } from '../combat/weapons.ts';
import type { BoboLootIdentity,BoboLootStaging } from '../bosses/original_ordinary_meadow_bobo.ts';
import type { GrowthNativeContext,GrowthPhase } from './original_ordinary_first_hunt_context.ts';
import { isActualBoboEconRaw,readBoboNativeContext } from './original_ordinary_bobo_context.ts';
import { readOriginalOwn711GrantState,readOriginalOwn711SlotImage } from './original_ordinary_wooden_sword_slot.ts';
import { GROWTH_ECON_HEAD,growthEconCatalog } from '../db/original_ordinary_first_hunt_economy_schema.ts';
import { EMPTY_GROWTH_ECON } from './original_ordinary_first_hunt_economy_domain.ts';
import { readGrowthBoboBakes,readGrowthBoboBerries,readGrowthEconOwn711Core,stageGrowthBoboBerries }
  from './original_ordinary_first_hunt_economy.ts';
import { BOBO_ECON_HEAD,boboEconCatalog } from '../db/original_ordinary_bobo_economy_schema.ts';
import { bindBoboEconPermit,type BoboBagImage,type BoboBagTurn,type BoboWorldClaim }
  from './original_ordinary_bobo_economy_permit.ts';
import { appendBoboEcon,boboAttemptId,boboCount,BOBO_ALTAR,BOBO_EQUIP_KINDS,BOBO_EXTRA_IDS,BOBO_MILL,BOBO_OVEN,
  EMPTY_BOBO_ECON,matchesBoboOriginalRecipe,readBoboEconomyLootIdentity,readBoboEconWord,
  type BoboCraftKind,type BoboEconOffer,type BoboEconReplay,type BoboEconomyEvent,type BoboEquipAction,
  type BoboGear,type BoboMaterial } from './original_ordinary_bobo_economy_domain.ts';

export { BOBO_ECON_DDL,boboEconCatalog } from '../db/original_ordinary_bobo_economy_schema.ts';
export type { BoboEconOffer,BoboGear } from './original_ordinary_bobo_economy_domain.ts';
export type BoboEconInput=Readonly<
  {kind:'bobo-gather';x:number;y:number;itemId:BoboMaterial}|
  {kind:BoboCraftKind|BoboEquipAction}|
  {kind:'bobo-pay';attemptId:string}|
  {kind:'bobo-pickup';ground:BoboLootStaging}>;
export type BoboEconReceipt=Readonly<{kind:BoboEconomyEvent['kind'];event:BoboEconomyEvent;bagTotal:number;
  equipment:BoboGear;hp:number;maxHp:number;station:508|509|null}>;
export type BoboEconStage=Readonly<{kind:'denied'}>|Readonly<{kind:'staged';receipt:BoboEconReceipt;
  verify(phase:GrowthPhase):boolean;rollback():boolean;publish():boolean}>;
type Staged=Extract<BoboEconStage,{kind:'staged'}>;
type Head=Readonly<{word:string;replay:BoboEconReplay}>;
const denied=Object.freeze({kind:'denied'} as const),paid=new WeakMap<object,Readonly<{ctx:GrowthNativeContext;attemptId:string;stage:Staged}>>();
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const same=(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>)=>a.size===b.size&&[...a].every(([i,n])=>b.get(i)===n);
const seq=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((e,i)=>e===b[i]);
const phaseOk=(ctx:GrowthNativeContext,phase:GrowthPhase)=>readBoboNativeContext(ctx,phase)===ctx;
function fail():never{throw Error('Unconfirmed original Bobo economy cut');}
const proto=(owner:object,name:string)=>Reflect.get(owner,name)===Reflect.get(Object.getPrototypeOf(owner),name);

export function boboEconMaxHp(level:number,gear:BoboGear):number{
  return combatantStats(level,[gear.weapon,gear.armor].filter(n=>n!==0)).maxHp;
}
function rawHead(raw:SqlConnection,owner:string,installation:string):Head|null{
  try{
    if(!isActualBoboEconRaw(raw,owner,installation)||!boboEconCatalog(raw))return null;
    const a=raw.all('SELECT slot,owner_id,installation,event_count,state_json FROM main.'+BOBO_ECON_HEAD+' LIMIT 2',[]),r=a[0];
    if(a.length!==1||r?.slot!==1||r.owner_id!==owner||r.installation!==installation||
      !boboCount(r.event_count)||typeof r.state_json!=='string')return null;
    const replay=readBoboEconWord(r.state_json);
    return replay&&replay.image.events.length===r.event_count?Object.freeze({word:r.state_json,replay}):null;
  }catch{return null;}
}
function nativeUsers(raw:SqlConnection,owner:string):BoboBagImage|null{
  try{
    const a=raw.all('SELECT id,inventory_json,updated_at,hp,max_hp FROM main.users LIMIT 2',[]),u=a[0];
    if(a.length!==1||u?.id!==owner||typeof u.inventory_json!=='string'||u.inventory_json.length>131072||
      !boboCount(u.updated_at)||!boboCount(u.hp)||!boboCount(u.max_hp)||u.max_hp<1||u.hp>u.max_hp)return null;
    const p:unknown=JSON.parse(u.inventory_json);
    if(!obj(p)||p.$v!==PLAYER_LEDGER_VERSION||!boboCount(p.$total))return null;
    const counts=new Map<number,number>();let total=0;
    for(const [k,n] of Object.entries(p)){
      if(k==='$v'||k==='$total')continue;
      if(k==='$q'&&obj(n)||k==='$m'&&boboCount(n)&&n>0||k==='$qp'&&Array.isArray(n)&&n.every(i=>typeof i==='string'&&i.length>0))continue;
      const i=Number(k);
      if(!boboCount(i)||i<1||String(i)!==k||!boboCount(n)||n<1)return null;
      counts.set(i,n);total+=n;
    }
    if(counts.size>PLAYER_LEDGER_ITEM_MAX||total!==p.$total)return null;
    const q=raw.get('SELECT id,inventory_json,updated_at,hp,max_hp FROM main.users WHERE id=?',[owner]);
    if(!q||q.id!==u.id||q.inventory_json!==u.inventory_json||q.updated_at!==u.updated_at||q.hp!==u.hp||q.max_hp!==u.max_hp)return null;
    return Object.freeze({json:u.inventory_json,at:u.updated_at,hp:u.hp,maxHp:u.max_hp,total,counts});
  }catch{return null;}
}
const equalBag=(a:BoboBagImage|null,b:BoboBagImage)=>!!a&&a.json===b.json&&a.at===b.at&&a.hp===b.hp&&a.maxHp===b.maxHp&&same(a.counts,b.counts);
function bag(ctx:GrowthNativeContext,phase:GrowthPhase):BoboBagImage|null{
  if(!phaseOk(ctx,phase))return null;
  const b=nativeUsers(ctx.raw,ctx.ownerId),l=observePlayerLedger(ctx.db,ctx.ownerId);
  return b&&(l.kind==='canonical-empty'||l.kind==='canonical-positive')&&l.ledger.total===b.total&&
    same(l.ledger.counts,b.counts)&&phaseOk(ctx,phase)?b:null;
}
function cross(raw:SqlConnection,owner:string,installation:string,s:BoboEconReplay,b:BoboBagImage):boolean{
  if(!BOBO_EXTRA_IDS.every(id=>(s.counts.get(id)??0)===(b.counts.get(id)??0)))return false;
  const bakes=readGrowthBoboBakes(raw,owner,installation);
  return !!bakes&&s.bakes.size===bakes.size&&[...s.bakes].every(([k,r])=>{const d=bakes.get(k);return !!d&&seq(r,d);});
}
function head(ctx:GrowthNativeContext,phase:GrowthPhase):Head|null{
  return phaseOk(ctx,phase)?rawHead(ctx.raw,ctx.ownerId,ctx.installation):null;
}
function writeHead(ctx:GrowthNativeContext,h:Head,r:BoboEconReplay):string{
  const word=JSON.stringify(r.image);
  if(head(ctx,'active')?.word!==h.word||
     ctx.raw.run('UPDATE main.'+BOBO_ECON_HEAD+' SET event_count=?,state_json=?'+
      ' WHERE slot=1 AND owner_id=? AND installation=? AND event_count=? AND state_json=?',
      [r.image.events.length,word,ctx.ownerId,ctx.installation,h.replay.image.events.length,h.word]).changes!==1||
     head(ctx,'active')?.word!==word)return fail();
  return word;
}
export function installBoboEconHead(ctx:GrowthNativeContext):string{
  if(!phaseOk(ctx,'active')||ctx.mode!=='install'||ctx.frame!==0||!boboEconCatalog(ctx.raw)||
    ctx.raw.all('SELECT slot FROM main.'+BOBO_ECON_HEAD+' LIMIT 2',[]).length!==0)return fail();
  const word=JSON.stringify(EMPTY_BOBO_ECON);
  if(ctx.raw.run('INSERT INTO main.'+BOBO_ECON_HEAD+' (slot,owner_id,installation,event_count,state_json) VALUES(1,?,?,0,?)',
    [ctx.ownerId,ctx.installation,word]).changes!==1||head(ctx,'active')?.word!==word||
    !proto(ctx.world,'bindOriginalBoboEconGear')||!ctx.world.bindOriginalBoboEconGear(ctx,word))return fail();
  return word;
}
/** Native exactly ungranted first JOIN. An empty/unknown historical bag
 * is not such a row: require a fresh selected file, real prior V3 empty
 * marker, zero original durable slot including no receipt, and BOTH
 * exactly empty economy heads. No writer or starter operation is granted. */
export function readBoboFreshUninitializedGearRaw(raw:SqlConnection,owner:string,installation:string):BoboGear|null{
  try{
    const inside=readOriginalNodeSqliteNativeTransactionActive(raw);
    if(typeof inside!=='boolean'||raw.isTransactionActive?.()!==inside)return null;
    const current=()=>readOriginalNodeSqliteNativeTransactionActive(raw)===inside&&raw.isTransactionActive?.()===inside&&
      (['installing','live'] as const).some(p=>readOriginalMeadowBoboGrowthIdentity(raw,owner,p,inside)?.installation===installation);
    const noHistory=()=>['ordinary_growth_combat_kill','ordinary_growth_combat_state',
      'v1_meadow_bobo_attempt','v1_meadow_bobo_combat_state','v1_meadow_bobo_receipt']
      .every(table=>raw.get('SELECT 1 FROM main.'+table+' LIMIT 1',[])===undefined);
    if(!current()||!growthEconCatalog(raw)||!noHistory())return null;
    const fresh=raw.all('SELECT id,inventory_json,level,exp,hp,max_hp FROM main.users LIMIT 2',[]),u=fresh[0],
      h=rawHead(raw,owner,installation),grant=readOriginalOwn711GrantState(raw,owner),slot=readOriginalOwn711SlotImage(raw,owner),
      old=raw.all('SELECT slot,owner_id,installation,event_count,state_json FROM main.'+GROWTH_ECON_HEAD+' LIMIT 2',[]);
    if(fresh.length!==1||u?.id!==owner||u.inventory_json!=='{}'||u.level!==1||u.exp!==0||
      u.hp!==boboEconMaxHp(1,{weapon:0,armor:0})||u.max_hp!==u.hp||
      h?.word!==JSON.stringify(EMPTY_BOBO_ECON)||grant?.kind!=='empty-v3'||
      slot?.itemId!==0||slot.count!==0||slot.revision!==0||slot.receipt!==null||
      old.length!==1||old[0]?.slot!==1||old[0].owner_id!==owner||old[0].installation!==installation||
      old[0].event_count!==0||old[0].state_json!==JSON.stringify(EMPTY_GROWTH_ECON))return null;
    const again=raw.get('SELECT id,inventory_json,level,exp,hp,max_hp FROM main.users WHERE id=?',[owner]);
    return current()&&noHistory()&&JSON.stringify(again)===JSON.stringify(u)&&
      readOriginalOwn711GrantState(raw,owner)?.word===grant.word&&readOriginalOwn711SlotImage(raw,owner)?.word===slot.word&&
      rawHead(raw,owner,installation)?.word===h.word?h.replay.gear:null;
  }catch{return null;}
}
export function readBoboEconGear(raw:SqlConnection,owner:string,installation:string):BoboGear|null{
  const h=rawHead(raw,owner,installation),b=nativeUsers(raw,owner);
  return h&&b&&cross(raw,owner,installation,h.replay,b)?h.replay.gear:
    b===null?readBoboFreshUninitializedGearRaw(raw,owner,installation):null;
}
/** The World restores only from this checked physical journal, never a
 * caller-provided gear list. Cold continuation does not heal. */
export function readBoboEconGearWord(ctx:GrowthNativeContext,word:string):BoboGear|null{
  if((ctx.mode!=='install'&&ctx.mode!=='restore')||!phaseOk(ctx,'active'))return null;
  const h=head(ctx,'active');
  if(!h||h.word!==word||(ctx.mode==='install'?h.replay.image.events.length!==0||h.replay.image.cold!==null:
      h.replay.image.cold?.frame!==ctx.frame))return null;
  return readBoboEconGear(ctx.raw,ctx.ownerId,ctx.installation);
}
export function readBoboEconOwn711Core(raw:SqlConnection,owner:string,installation:string,
  whole:Readonly<{counts:ReadonlyMap<number,number>;total:number}>):Readonly<{counts:ReadonlyMap<number,number>;total:number}>|null{
  const h=rawHead(raw,owner,installation),b=nativeUsers(raw,owner);
  if(!h||!b||b.total!==whole.total||!same(b.counts,whole.counts)||!cross(raw,owner,installation,h.replay,b))return null;
  const old=readGrowthEconOwn711Core(raw,owner,installation,whole);if(!old)return null;
  const counts=new Map(old.counts);let total=old.total;
  for(const id of BOBO_EXTRA_IDS){total-=counts.get(id)??0;counts.delete(id);}
  return boboCount(total)?Object.freeze({counts,total}):null;
}

const ops=(...a:readonly [number,number][])=>Object.freeze(a.map(([itemId,delta])=>Object.freeze({itemId,delta})));
function buildAfter(b:BoboBagImage,o:BoboBagTurn['ops']):BoboBagTurn['after']|null{
  const counts=new Map(b.counts),d:unknown=JSON.parse(b.json);let total=b.total;
  if(!obj(d))return null;
  for(const {itemId,delta} of o){
    const n=(counts.get(itemId)??0)+delta;
    if(!boboCount(n))return null;
    if(n){counts.set(itemId,n);d[String(itemId)]=n;}else{counts.delete(itemId);delete d[String(itemId)];}
    total+=delta;
  }
  if(!boboCount(total)||counts.size>PLAYER_LEDGER_ITEM_MAX)return null;
  d.$total=total;return Object.freeze({counts,total,json:JSON.stringify(d)});
}
export function stageBoboEcon(ctx:GrowthNativeContext,input:BoboEconInput):BoboEconStage{
  if(ctx.mode!=='turn'||!ctx.actionRef||!phaseOk(ctx,'active')||!boboCount(ctx.nowMs)||
    !proto(ctx.world,'readOriginalBoboEconomyFixture')||!proto(ctx.world,'prepareOriginalBoboEconWorld')||
    !proto(ctx.room,'prepareOriginalFirstHuntEconBag'))return fail();
  const h=head(ctx,'active'),b=bag(ctx,'active'),world=ctx.world,v=world.vitalsOf(ctx.ownerId);
  if(!h||!b||!cross(ctx.raw,ctx.ownerId,ctx.installation,h.replay,b)||ctx.nowMs<b.at||!v||
    !Number.isFinite(v.hp)||v.hp>v.maxHp||v.maxHp!==b.maxHp)return fail();
  if(v.downed||v.hp<1)return denied;
  const s=h.replay,kind=input.kind,frame=ctx.frame,ref=ctx.epoch+':'+ctx.actionRef;
  let event:BoboEconomyEvent,move:BoboBagTurn['ops'],ground:BoboLootStaging|null=null;
  switch(kind){
    case 'bobo-gather':{
      const f=world.readOriginalBoboEconomyFixture(ctx,'active',kind,input.x,input.y,input.itemId);
      if(!f||f.kind!=='bobo-gather'||f.persisted!==f.before&&!s.image.events.some(e=>e.kind==='bobo-gather'&&
        e.x===input.x&&e.y===input.y&&e.itemId===input.itemId&&e.due<=frame))return denied;
      event=Object.freeze({kind,ref,frame,x:input.x,y:input.y,itemId:input.itemId,before:f.before,after:f.after,due:f.due});
      move=ops([input.itemId,1]);break;
    }
    case 'bobo-mill':{
      const a=s.wheat;
      if(a.length<2||!matchesBoboOriginalRecipe(kind,b.counts)||
         !world.readOriginalBoboEconomyFixture(ctx,'active',kind,BOBO_MILL.x,BOBO_MILL.y,BOBO_MILL.id))return denied;
      event=Object.freeze({kind,ref,frame,wheat:Object.freeze([a[0]!,a[1]!] as const)});move=ops([123,-2],[163,1]);break;
    }
    case 'bobo-bake':{
      const berries=readGrowthBoboBerries(ctx,'active');
      if(!berries||berries.length<20||s.honey.length<5||s.flour.length<5||!matchesBoboOriginalRecipe(kind,b.counts)||
        !world.readOriginalBoboEconomyFixture(ctx,'active',kind,BOBO_OVEN.x,BOBO_OVEN.y,BOBO_OVEN.id))return denied;
      event=Object.freeze({kind,ref,frame,honey:Object.freeze(s.honey.slice(0,5)),flour:Object.freeze(s.flour.slice(0,5)),
        berries:Object.freeze(berries.slice(0,20))});
      move=ops([121,-20],[128,-5],[163,-5],[734,1]);break;
    }
    case 'bobo-pay':{
      const offeringRef=s.offerings[0];
      if(!offeringRef||!boboAttemptId(input.attemptId)||s.paid.has(input.attemptId)||
        !world.readOriginalBoboEconomyFixture(ctx,'active',kind,BOBO_ALTAR.x,BOBO_ALTAR.y))return denied;
      event=Object.freeze({kind,ref,frame,attemptId:input.attemptId,offeringRef});move=ops([734,-1]);break;
    }
    case 'bobo-pickup':{
      ground=input.ground;
      if(!proto(world,'ownsOriginalBoboLootStage')||!world.ownsOriginalBoboLootStage(ctx,ground))return denied;
      const drop=readBoboEconomyLootIdentity(ground.identity);
      if(!drop||!s.paid.has(drop.attemptId))return fail();
      event=Object.freeze({kind,ref,frame,drop,countBefore:ground.countBefore});move=ops([drop.itemId,1]);break;
    }
    default:{
      if(!BOBO_EQUIP_KINDS.includes(kind))return denied;
      event=Object.freeze({kind,ref,frame});move=ops();break;
    }
  }
  const next=appendBoboEcon(s,event),after=buildAfter(b,move);
  if(!next||!after)return denied;
  const turn:BoboBagTurn=Object.freeze({kind,before:b,after,ops:move}),
    claim:BoboWorldClaim=Object.freeze({event,beforeGear:s.gear,afterGear:next.gear}),
    berry=event.kind==='bobo-bake'?Object.freeze({}):null;
  if(!bindBoboEconPermit(ctx,turn,claim,berry))return fail();
  const room=ctx.room.prepareOriginalFirstHuntEconBag(ctx,turn);
  if(!room)return fail();if(room.kind==='denied')return denied;
  const phys=world.prepareOriginalBoboEconWorld(ctx,claim);
  if(!phys)return denied;
  const oldHp=v.hp,oldMax=v.maxHp;
  let berryLeg:ReturnType<typeof stageGrowthBoboBerries>=null;
  const rollback=()=>phaseOk(ctx,'idle')&&head(ctx,'idle')?.word===h.word&&
      equalBag(bag(ctx,'idle'),b)&&cross(ctx.raw,ctx.ownerId,ctx.installation,s,b)&&
      (!berryLeg||berryLeg.rollback())&&room.current('idle','before');
  if(!ctx.enlistRollback(rollback)||!room.current('active','before'))return fail();
  berryLeg=event.kind==='bobo-bake'&&berry?stageGrowthBoboBerries(ctx,berry,event.berries):null;
  if(event.kind==='bobo-bake'&&!berryLeg)return fail();
  if(!phys.apply()||(ground&&(!ground.stageTake()||!ground.after('active')))||!phys.current('active')||
    !equalBag(bag(ctx,'active'),b)||v.maxHp!==boboEconMaxHp(world.levelOf(ctx.ownerId),next.gear)||
    v.hp!==Math.min(oldHp,v.maxHp))return fail();
  const exactHp=v.hp,exactMax=v.maxHp;
  const word=writeHead(ctx,h,next),committed=Object.freeze({...after,at:ctx.nowMs,hp:Math.trunc(exactHp),maxHp:exactMax});
  if(ctx.raw.run('UPDATE main.users SET inventory_json=?,hp=?,max_hp=?,updated_at=?'+
    ' WHERE id=? AND inventory_json=? AND hp=? AND max_hp=? AND updated_at=?',
    [after.json,committed.hp,committed.maxHp,ctx.nowMs,ctx.ownerId,b.json,b.hp,b.maxHp,b.at]).changes!==1)return fail();
  let published=false,entered=false;
  const verify=(phase:GrowthPhase)=>head(ctx,phase)?.word===word&&equalBag(bag(ctx,phase),committed)&&
    cross(ctx.raw,ctx.ownerId,ctx.installation,next,committed)&&v.hp===exactHp&&v.maxHp===exactMax&&phys.current(phase)&&
    (!ground||ground.after(phase))&&(!berryLeg||berryLeg.verify(phase))&&room.current(phase,published?'after':'before');
  const receipt:BoboEconReceipt=Object.freeze({kind,event,bagTotal:after.total,equipment:next.gear,hp:exactHp,maxHp:exactMax,
     station:kind==='bobo-mill'?509:kind==='bobo-bake'?508:null});
  const stage:Staged=Object.freeze({kind:'staged',receipt,verify,rollback,publish(){
    if(entered||!verify('idle'))return false;
    entered=true;if(!phys.publish()||!room.publish())return false;
    published=true;return verify('idle');
  }});
  if(!verify('active')||oldMax!==b.maxHp)return fail();
  if(event.kind==='bobo-pay')paid.set(stage,Object.freeze({ctx,attemptId:event.attemptId,stage}));
  return stage;
}
export function readBoboPaidOffering(staged:object,ctx:GrowthNativeContext,attemptId:string,phase:GrowthPhase):boolean{
  const p=paid.get(staged);
  return !!p&&p.ctx===ctx&&p.attemptId===attemptId&&phaseOk(ctx,phase)&&p.stage.verify(phase);
}

export function readBoboEconHasOffering(ctx:GrowthNativeContext):boolean|null{
  try{
    if(ctx.mode!=='turn'||ctx.actionRef!==null||!phaseOk(ctx,'idle')||!proto(ctx.world,'readOriginalBoboEconomyFixture'))return null;
    const h=head(ctx,'idle'),b=bag(ctx,'idle');
    if(!h||!b||!cross(ctx.raw,ctx.ownerId,ctx.installation,h.replay,b))return null;
    return h.replay.offerings.length>0&&ctx.world.readOriginalBoboEconomyFixture(ctx,'idle','bobo-pay',BOBO_ALTAR.x,BOBO_ALTAR.y)!==null;
  }catch{return null;}
}
export function readBoboEconOffers(ctx:GrowthNativeContext):readonly BoboEconOffer[]|null{
  try{
    if(ctx.mode!=='turn'||ctx.actionRef!==null||!phaseOk(ctx,'idle')||!proto(ctx.world,'readOriginalBoboEconomyFixtures')||
       !proto(ctx.world,'readOriginalBoboLoot'))return null;
    const h=head(ctx,'idle'),b=bag(ctx,'idle'),f=ctx.world.readOriginalBoboEconomyFixtures(ctx),
      g=ctx.world.readOriginalBoboLoot(ctx),r=readGrowthBoboBerries(ctx,'idle'),v=ctx.world.vitalsOf(ctx.ownerId);
    if(!h||!b||!f||!g||!r||!v||!cross(ctx.raw,ctx.ownerId,ctx.installation,h.replay,b))return null;
    if(v.downed||v.hp<1)return Object.freeze([]);
    const s=h.replay;
    const a:BoboEconOffer[]=f.filter(o=>o.kind==='bobo-gather'||
      o.kind==='bobo-mill'&&s.wheat.length>=2&&matchesBoboOriginalRecipe(o.kind,b.counts)||
      o.kind==='bobo-bake'&&r.length>=20&&s.honey.length>=5&&s.flour.length>=5&&matchesBoboOriginalRecipe(o.kind,b.counts));
    for(const drop of g)if(s.paid.has(drop.attemptId))a.push(Object.freeze({kind:'bobo-pickup',drop}));
    if(s.gear.weapon===719)a.push(Object.freeze({kind:'bobo-unequip-hammer'}));
    else if((s.counts.get(719)??0)>0&&ctx.world.readOriginalBoboEquippedWearing(ctx.ownerId)?.includes(711))
      a.push(Object.freeze({kind:'bobo-equip-hammer'}));
    if(s.gear.armor===727)a.push(Object.freeze({kind:'bobo-unequip-armor'}));
    else if((s.counts.get(727)??0)>0)a.push(Object.freeze({kind:'bobo-equip-armor'}));
    return Object.freeze(a);
  }catch{return null;}
}
function hotTerminal(ctx:GrowthNativeContext,phase:GrowthPhase){
  if(!phaseOk(ctx,phase)||!proto(ctx.world,'readOriginalBoboEquippedWearing')||
     !proto(ctx.world,'verifyOriginalBoboMaterialCut'))return null;
  const h=head(ctx,phase),b=bag(ctx,phase),v=ctx.world.vitalsOf(ctx.ownerId),w=ctx.world.readOriginalBoboEquippedWearing(ctx.ownerId);
  if(!h||!b||!v||!w||v.downed||v.hp<1||Math.trunc(v.hp)!==b.hp||v.maxHp!==b.maxHp||
    v.maxHp!==boboEconMaxHp(ctx.world.levelOf(ctx.ownerId),h.replay.gear)||
    w.includes(719)!==(h.replay.gear.weapon===719)||w.includes(727)!==(h.replay.gear.armor===727)||
    !cross(ctx.raw,ctx.ownerId,ctx.installation,h.replay,b)||
    !ctx.world.verifyOriginalBoboMaterialCut(ctx,phase,h.replay.image.events))return null;
  return {h,v};
}
export function captureBoboEconTerminal(ctx:GrowthNativeContext):string{
  const p=ctx.mode==='capture'?hotTerminal(ctx,'active'):null;
  if(!p)return fail();
  const cold=Object.freeze({frame:ctx.frame,hp:p.v.hp,maxHp:p.v.maxHp});
  const r=readBoboEconWord(JSON.stringify({v:1,events:p.h.replay.image.events,cold}));
  if(!r)return fail();
  return writeHead(ctx,p.h,r);
}
/** Read-only capture projection during the exact native drain. */
export function observeBoboEconTerminal(ctx:GrowthNativeContext):string|null{
  const p=hotTerminal(ctx,'active'),cold=p?.h.replay.image.cold;
  return p&&cold?.frame===ctx.frame&&cold.hp===p.v.hp&&cold.maxHp===p.v.maxHp?p.h.word:null;
}
export function readBoboEconTerminalHp(raw:SqlConnection,owner:string,installation:string,frame:number):
    Readonly<{hp:number;maxHp:number;word:string}>|null{
  const h=rawHead(raw,owner,installation),b=nativeUsers(raw,owner),c=h?.replay.image.cold;
  return h&&b&&c?.frame===frame&&Math.trunc(c.hp)===b.hp&&c.maxHp===b.maxHp&&
    cross(raw,owner,installation,h.replay,b)?Object.freeze({hp:c.hp,maxHp:c.maxHp,word:h.word}):null;
}
export function prepareBoboEconRestoreGear(ctx:GrowthNativeContext,word:string):boolean{
  return ctx.mode==='restore'&&phaseOk(ctx,'active')&&
    readBoboEconTerminalHp(ctx.raw,ctx.ownerId,ctx.installation,ctx.frame)?.word===word&&
    proto(ctx.world,'bindOriginalBoboEconGear')&&ctx.world.bindOriginalBoboEconGear(ctx,word);
}
export function restoreBoboEconTerminal(ctx:GrowthNativeContext,word:string):boolean{
  return ctx.mode==='restore'&&observeBoboEconTerminal(ctx)===word;
}
export function verifyBoboEconCombat(raw:SqlConnection,owner:string,installation:string,frame:number,
  expectedPaid:readonly Readonly<{attemptId:string;paymentRef:string}>[],
  cut:readonly Readonly<{identity:BoboLootIdentity;index:number|null;remaining:number}>[]):boolean{
  const h=rawHead(raw,owner,installation),c=h?.replay.image.cold;
  if(!h||c?.frame!==frame)return false;
  const s=h.replay;
  if(s.paid.size!==expectedPaid.length||new Set(expectedPaid.map(p=>p.attemptId)).size!==expectedPaid.length||
     !expectedPaid.every(p=>s.paid.get(p.attemptId)===p.paymentRef))return false;
  const refs=new Set<string>();
  for(const row of cut){
    const i=readBoboEconomyLootIdentity(row.identity);
    if(!i||refs.has(i.ref)||!s.paid.has(i.attemptId)||!boboCount(row.remaining)||
      (row.remaining===0?row.index!==null:!boboCount(row.index)))return false;
    refs.add(i.ref);
    const pick=s.picked.get(i.ref),n=pick?.taken??0;
    if(i.originalCount!==n+row.remaining||pick&&JSON.stringify(pick.identity)!==JSON.stringify(i))return false;
  }
  return [...s.picked.keys()].every(r=>refs.has(r));
}

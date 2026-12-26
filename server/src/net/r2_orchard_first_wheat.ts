/** A single natural plant per fresh high-bank installation. The plot is a
 * projection of a durable source, never a respawn point or a per-player gift. */
import { bindOrchardCrops, type OrchardJHost } from './r2_orchard_crop_cycle.ts';
import type { OrchardChapterRoot } from '../quests/r2_orchard_first_chapter.ts';
import { createHash } from 'node:crypto';
import type { SqliteDb } from '../db/driver.sqlite.ts';
import { observePlayerLedger } from '../db/repo.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { FIRST_WHEAT, ORCHARD_MAP, ORCHARD_FIELDS } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState, type FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime } from './room.ts';

type Seat = Readonly<{actorId:string;visit:number}>;
type Plan = Extract<ReturnType<RoomRuntime['stageVisitFirstWheat']>,{ok:true}>;
type Receipt = Seat & {request:string;before:string;after:string};
// Only the live original writer can pass continuity to the first native sow.
type Issued = Receipt & {sameSingletonBody:(()=>boolean)|undefined};
type Held = Omit<Receipt,'after'> & {
  committed?:Issued & {plan:Plan};
  removed?:{version:number;result:Extract<ReturnType<WorldSim['breakBlock']>,{ok:true}>};
};
type Context<S> = {
  store:SqliteDb; domain:FormalDawnCreekDomain; installation:string;
  room:RoomRuntime; world:WorldSim;
  seat(s:S, recovery:boolean):Seat|null;
  atPlot(actor:string,plot?:number):boolean;
  pause(value:boolean):void;
  revoked(actor:string,visit:number):boolean;
  grainReservation?:OrchardJHost<S>;
  ownsNativeMillRoot?(s:S,root:object,side:'west'|'east'):boolean;
  ownsStoryJRoot?(s:S,root:OrchardChapterRoot,step:3|4,a?:Seat):boolean;
};
const table='r2_orchard_first_wheat_v1';
const {soil:[x,y],foot:[fx,fy]}=FIRST_WHEAT;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const unknown=()=>deny('wheat-commit-unconfirmed');
const validRequest=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id);
const receipt=(c:Receipt)=>Object.freeze({status:'own-wheat-receipt' as const,request:c.request,
  visit:c.visit,itemId:123 as const,quantity:1 as const,destination:'ordinary-bag' as const});

export function bindOrchardFirstWheat<S>(ctx:Context<S>) {
  const {store,domain,installation,room,world:w}=ctx, db=store.connection();
  const idle=()=>dawnCreekTransactionState(db)==='idle';
  const active=()=>dawnCreekTransactionState(db)==='active';
  const origin={installation,world_save:domain.worldSaveId,save_epoch:domain.saveEpoch,
    content_rev:domain.contentRevision,room_id:room.id,map:ORCHARD_MAP,fields:ORCHARD_FIELDS,x,y,fx,fy};
  const columns=Object.keys(origin);
  const scope=columns.map(name=>name+'=?').join(' AND ');
  const args=Object.values(origin);
  let held:Held|null=null,busy=false;
  function digest(actor:string){
    const value=store.get('users',{id:actor})?.inventory_json;
    if(typeof value!=='string')throw Error('Missing original wheat ledger');
    return createHash('sha256').update(value).digest('hex');
  }
  // A missing or unrecognizable row is never "available".
  function read():Receipt|null {
    const row=db.get(`SELECT * FROM ${table} WHERE slot=1 AND ${scope}`,args);
    if(!row)throw Error('Unknown wheat origin');
    if(row.state==='ready'&&row.actor===null&&row.visit===null&&row.request===null&&
       row.before_hash===null&&row.after_hash===null)return null;
    if(row.state!=='taken'||!validRequest(row.actor)||!validRequest(row.request)||
       typeof row.visit!=='number'||!Number.isSafeInteger(row.visit)||row.visit<1||
       typeof row.before_hash!=='string'||typeof row.after_hash!=='string'||row.before_hash===row.after_hash||
       !/^[a-f0-9]{64}$/.test(row.before_hash)||!/^[a-f0-9]{64}$/.test(row.after_hash))
      throw Error('Invalid wheat receipt');
    return {actorId:row.actor,visit:row.visit,request:row.request,before:row.before_hash,after:row.after_hash};
  }
  let issued:Issued|undefined,initialLots:(()=>boolean)|undefined;
  const crops=bindOrchardCrops<S>({...ctx,digest,source(){
    if(!issued||held||busy||plant)return null;
    const row=read();
    if(!row||!matches(row,issued))return null;
    return {...row,sameSingletonBody:issued.sameSingletonBody,initialLots};
  }});
  function install(){
    crops.install();
    if(!active())throw Error('No installation transaction');
    db.exec(`CREATE TABLE ${table} (
      slot INTEGER PRIMARY KEY CHECK(slot=1), installation TEXT NOT NULL, world_save TEXT NOT NULL,
      save_epoch TEXT NOT NULL,content_rev TEXT NOT NULL,room_id TEXT NOT NULL,map TEXT NOT NULL,
      fields TEXT NOT NULL,x INTEGER NOT NULL,y INTEGER NOT NULL,fx INTEGER NOT NULL,fy INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('ready','taken')),actor TEXT,visit INTEGER,request TEXT,
      before_hash TEXT,after_hash TEXT
    ) STRICT`);
    if(db.run(`INSERT INTO ${table}(slot,${columns.join(',')},state)
      VALUES(1,${columns.map(()=>'?').join(',')},'ready')`,args).changes!==1||read()!==null)
      throw Error('Unknown initial wheat state');
  }
  const chunk=()=>w.grid.getChunk(Math.floor(x/16),Math.floor(y/16));
  let plant:ReturnType<typeof chunk>,version=-1;
  function clear(obj:number) {
    return w.grid.objIdAt(x,y)===obj&&w.grid.floorIdAt(x,y)===301&&w.cropAt(x,y)===undefined&&
      w.fluid.amountAt(x,y)===0&&!w.grid.isSolidAt(x,y);
  }
  function mount(){
    if(!idle()||plant||read()!==null||!clear(0))throw Error('No verified natural wheat');
    w.setCell(x,y,{obj:123});
    plant=chunk();
    if(!plant||!clear(123))throw Error('Wheat not installed');
    version=plant.version;
  }
  function original(actor:string){
    return !!plant&&chunk()===plant&&plant.version===version&&clear(123)&&w.gatherMulOfPlayer(actor)===1;
  }
  function same(a:Seat|null,b:Seat){return !!a&&a.actorId===b.actorId&&a.visit===b.visit;}
  function matches(a:Receipt|null,b:Receipt){
    return !!a&&same(a,b)&&a.request===b.request&&a.before===b.before&&a.after===b.after;
  }
  function finish(c:Held,verified:(a:Seat)=>boolean){
    if(!idle()||!verified(c))return unknown();
    const saved=read(),now=digest(c.actorId);
    if(!idle()||!verified(c))return unknown();
    const staged=c.committed;
    if(!saved&&!c.removed&&now===c.before&&original(c.actorId)&&(!staged||staged.plan.current())){
      held=null;
      ctx.pause(false);
      return deny('wheat-rolled-back');
    }
    if(!staged||!matches(saved,staged)||now!==staged.after||!staged.plan.current())return unknown();
    // Publishing checks SQLite again. Retain the exact native removal and
    // its one-shot callback if that check transiently fails after the break.
    if(!c.removed){
      if(!plant||!original(c.actorId))return unknown();
      const result=w.breakBlock(x,y,c.actorId,'after-inventory');
      if(!result.ok||result.objId!==123||result.gatherMul!==1)return unknown();
      c.removed={version:plant.version,result};
    }
    if(!plant||chunk()!==plant||plant.version!==c.removed.version||!clear(0)||
        !staged.plan.publish())return unknown();
    plant=undefined;
    initialLots=room.pinOrchardLots(staged.actorId);
    issued={actorId:staged.actorId,visit:staged.visit,request:staged.request,before:staged.before,after:staged.after,
      sameSingletonBody:staged.sameSingletonBody};
    held=null;
    ctx.pause(false);
    c.removed.result.recordGatherAfterInventory?.(1);
    return receipt(staged);
  }
  function reconcile(s:S,request:unknown){
    if(busy||!held||request!==held.request)return deny('no-held-wheat');
    busy=true;
    try{return finish(held,a=>same(ctx.seat(s,true),a));}catch{return unknown();}finally{busy=false;}
  }
  function lookup(s:S,request:unknown){
    if(busy||held||!idle()||!validRequest(request))return deny('wheat-unavailable');
    busy=true;
    try{
      const a=ctx.seat(s,false);
      if(!a)return deny('no-orchard-seat');
      const c=read();
      return c&&c.actorId===a.actorId&&c.request===request&&idle()&&same(ctx.seat(s,false),a)?
        receipt(c):deny('no-own-wheat-receipt');
    }catch{return deny('wheat-unavailable');}finally{busy=false;}
  }
  function gather(s:S,request:unknown){
    if(held)return unknown();
    if(busy||!idle()||!validRequest(request))return deny('wheat-unavailable');
    busy=true;
    const attempt:{pending?:Held}={};
    try{
      const a=ctx.seat(s,false);
      if(!a||!idle())return deny('no-orchard-seat');
      const {actorId,visit}=a;
      const allowed=()=>same(ctx.seat(s,false),a)&&ctx.atPlot(actorId)&&original(actorId);
      const result=db.transaction(()=>{
        if(!active()||!same(ctx.seat(s,false),a))throw Error('Lost Orchard seat');
        const prior=read();
        if(prior)return same(prior,a)&&prior.request===request?receipt(prior):deny('wheat-already-taken');
        if(!allowed())return deny('not-at-original-wheat');
        const before=digest(actorId);
        // The staged gather rewrites the whole bag. A current persisted hash
        // alone does not establish that the writer's live bag is its preimage.
        const cold=observePlayerLedger(store,actorId);
        if(cold.kind!=='canonical-positive'&&cold.kind!=='canonical-empty')
          return deny('wheat-bag-unconfirmed');
        const hot=room.exportPlayerLedgers().get(actorId),savedBag=cold.ledger;
        if(!hot||savedBag.total!==hot.total||savedBag.counts.size!==hot.counts.size||
           [...savedBag.counts].some(([id,n])=>hot.counts.get(id)!==n)||
           !allowed()||digest(actorId)!==before||!active())
          return deny('wheat-bag-unconfirmed');
        // From the first possible character write an unknown outcome always
        // retains the request and original digest, even if staging throws.
        attempt.pending={actorId,visit,request,before};
        const plan=room.stageVisitFirstWheat(store,actorId,x,y);
        if(!plan.ok){delete attempt.pending;return deny(plan.reason);}
        const after=digest(actorId);
        if(before===after||plan.produced!==1||plan.consumed.length!==0||!plan.current()||!allowed())
          throw Error('Unconfirmed original wheat transfer');
        // The current pre-grant bag really had zero wheat. Do not infer
        // lineage from a later singleton or from the historical hash alone.
        const member=room.members.get(actorId),body=w.physics.bodies.get(actorId);
        const sameSingletonBody=(savedBag.counts.get(123)??0)===0&&member!==undefined&&member.connected&&body!==undefined
          ? ()=>room.members.get(actorId)===member&&member.connected&&w.physics.bodies.get(actorId)===body
          : undefined;
        const c={actorId,visit,request,before,after,plan,sameSingletonBody};
        if(db.run(`UPDATE ${table} SET state='taken',actor=?,visit=?,request=?,before_hash=?,after_hash=?
          WHERE slot=1 AND ${scope} AND state='ready' AND actor IS NULL AND visit IS NULL
          AND request IS NULL AND before_hash IS NULL AND after_hash IS NULL`,
          [actorId,visit,request,before,after,...args]).changes!==1||!matches(read(),c)||
          !allowed()||!plan.current()||digest(actorId)!==after||!active())
          throw Error('Wheat origin changed');
        attempt.pending.committed=c;
        return receipt(c);
      });
      const candidate=attempt.pending;
      if(!candidate)return idle()&&same(ctx.seat(s,false),a)?result:deny('wheat-unavailable');
      held=candidate;
      ctx.pause(true);
      delete attempt.pending;
      return finish(candidate,a=>same(ctx.seat(s,true),a));
    }catch{
      if(held)return unknown();
      if(attempt.pending){
        held=attempt.pending;
        ctx.pause(true);
        return unknown();
      }
      return deny('wheat-unavailable');
    }finally{busy=false;}
  }
  function settleRevoked(actor:string,visit:number){
    if(busy)return false;
    const c=held;
    if(!c)return crops.settleRevoked(actor,visit);
    if(c.actorId!==actor||c.visit!==visit)return false;
    busy=true;
    try{
      finish(c,()=>ctx.revoked(actor,visit));
      return !held;
    }catch{return false;}finally{busy=false;}
  }
  return {install,mount,settleRevoked,ownsActiveJRoot:crops.ownsActiveJRoot,readJForNativeMill:crops.readJForNativeMill,
    readJForChapter:crops.readJForChapter,
    actions:Object.freeze({gather,lookup,reconcile,crops:crops.actions})};
}

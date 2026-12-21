/** One fresh Orchard installation. The SQL journal owns each transition.
 * Live references identify the exact plant and the exact two-grain drop. */
import type { SqliteDb } from '../db/driver.sqlite.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { ORCHARD_PLOTS } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime } from './room.ts';

type Seat=Readonly<{actorId:string;visit:number}>;
type Plant=NonNullable<ReturnType<WorldSim['plantHandWheat']>>;
type Lot=NonNullable<ReturnType<Plant['harvest']>>;
type Plan=Extract<ReturnType<RoomRuntime['stageVisitFarm']>,{ok:true}>;
type Action='sow'|'harvest'|'pickup';
type Row=Seat & {seq:number;request:string;action:Action;plot:number;plant:number;balance:number;
  before:string;after:string;source:string};
type SeedUnit=Readonly<{issueSeq:number;request:string;ordinal:1|2}>;
type Live={plant:number;crop:Plant;seed:Row;seedUnit:SeedUnit;harvest?:Row;lot?:Lot};
type Attempt={row:Row;previous:Live|undefined;seedUnit?:SeedUnit;plan?:Plan;written:boolean;published?:Live};
interface Host<S>{
  store:SqliteDb;room:RoomRuntime;world:WorldSim;installation:string;
  seat(s:S,recovery:boolean):Seat|null;
  atPlot(actor:string,plot:number):boolean;
  source():{actorId:string;after:string;request:string}|null;
  digest(actor:string):string;
  pause(value:boolean):void;
  revoked(actor:string,visit:number):boolean;
}
const table='r2_orchard_crop_cycle_v1';
const seeds='r2_orchard_sow_seed_v1';
const units='r2_orchard_pickup_unit_v1';
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const unknown=()=>deny('crop-commit-unconfirmed');
const valid=(request:unknown):request is string=>typeof request==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(request);
const result=(r:Row)=>Object.freeze({status:'own-crop-receipt' as const,request:r.request,visit:r.visit,
  action:r.action,plot:r.plot,plant:r.plant,lot:r.action==='sow'?null:r.plant,
  bagDelta:r.action==='sow'?-1:r.action==='pickup'?2:0,groundDelta:r.action==='harvest'?2:r.action==='pickup'?-2:0,
  earnedAfter:r.balance});

export function bindOrchardCrops<S>(host:Host<S>){
  const {store,world:w,installation,room}=host,db=store.connection();
  const idle=()=>dawnCreekTransactionState(db)==='idle';
  const active=()=>dawnCreekTransactionState(db)==='active';
  const plots=new Map<number,Live>();
  let last:Row|undefined,held:Attempt|undefined,busy=false;
  function install(){
    if(!active())throw Error('No crop installation transaction');
    db.exec(`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY CHECK(seq>0),installation TEXT NOT NULL,source TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>0),request TEXT NOT NULL UNIQUE,
      action TEXT NOT NULL CHECK(action IN ('sow','harvest','pickup')),plot INTEGER NOT NULL CHECK(plot BETWEEN 1 AND 5),
      plant INTEGER NOT NULL CHECK(plant>0 AND plant<=seq),balance INTEGER NOT NULL CHECK(balance>=0),
      before_hash TEXT NOT NULL,after_hash TEXT NOT NULL, UNIQUE(plant,action)
    ) STRICT`);
    // Fresh installations only. Never backfill an inferred seed for v1 rows.
    db.exec(`CREATE TABLE ${seeds} (
      installation TEXT NOT NULL,source TEXT NOT NULL,actor TEXT NOT NULL,
      sow_seq INTEGER PRIMARY KEY CHECK(sow_seq>0),
      issue_seq INTEGER NOT NULL CHECK(issue_seq>=0 AND issue_seq<sow_seq),
      issue_request TEXT NOT NULL,
      ordinal INTEGER NOT NULL CHECK(ordinal IN (1,2) AND (issue_seq>0 OR ordinal=1)),
      FOREIGN KEY(sow_seq) REFERENCES ${table}(seq),
      UNIQUE(installation,issue_seq,ordinal)
    ) STRICT`);
    db.exec(`CREATE TABLE ${units} (
      installation TEXT NOT NULL,source TEXT NOT NULL,actor TEXT NOT NULL,
      issue_seq INTEGER NOT NULL CHECK(issue_seq>0),issue_request TEXT NOT NULL,
      ordinal INTEGER NOT NULL CHECK(ordinal IN (1,2)),
      PRIMARY KEY(installation,issue_seq,ordinal),
      FOREIGN KEY(issue_seq) REFERENCES ${table}(seq)
    ) STRICT`);
  }
  function read(request?:string){
    const row=db.get(`SELECT * FROM ${table} `+(request===undefined?'ORDER BY seq DESC LIMIT 1':'WHERE request=?'),
      request===undefined?[]:[request]);
    if(!row)return undefined;
    const {seq,source,actor,visit,action,plot,plant,balance,before_hash:before,after_hash:after}=row;
    if(row.installation!==installation||typeof source!=='string'||!valid(actor)||!valid(row.request)||
       typeof seq!=='number'||typeof visit!=='number'||typeof plant!=='number'||typeof plot!=='number'||
       typeof balance!=='number'||![seq,visit,plant,plot,balance].every(Number.isSafeInteger)||
       seq<1||visit<1||plant<1||plant>seq||plot<1||plot>5||balance<0||
       (action!=='sow'&&action!=='harvest'&&action!=='pickup')||((action==='sow')!==(seq===plant))||
       typeof before!=='string'||typeof after!=='string'||![source,before,after].every(x=>/^[a-f0-9]{64}$/.test(x))||
       ((action==='harvest')!==(before===after)))throw Error('Invalid crop receipt');
    const parsed:Row={seq,source,actorId:actor,visit,request:row.request,action,plot,plant,balance,before,after};
    return parsed;
  }
  function same(a:Row|undefined,b:Row|undefined){
    if(!a||!b)return a===b;
    return a.seq===b.seq&&a.source===b.source&&a.actorId===b.actorId&&a.visit===b.visit&&
      a.request===b.request&&a.action===b.action&&a.plot===b.plot&&a.plant===b.plant&&
      a.balance===b.balance&&a.before===b.before&&a.after===b.after;
  }
  function current(s:S,row:Seat,recovery=false){
    const seat=host.seat(s,recovery),source=host.source();
    return !!seat&&seat.actorId===row.actorId&&seat.visit===row.visit&&source?.actorId===row.actorId&&
      (!last||last.actorId===row.actorId&&last.source===source.after);
  }
  // An ordinal is a unit of the original stack, not a new item ID or grant.
  // No point/quantity reconstruction: this pair is written with native PICKUP.
  function pickupUnits(r:Row):boolean {
    const rows=db.all(`SELECT installation,source,actor,issue_seq,issue_request,ordinal
      FROM ${units} WHERE installation=? AND issue_seq=? ORDER BY ordinal`,[installation,r.seq]);
    if(rows.length===0)return false;
    if(r.action!=='pickup'||rows.length!==2||rows.some((x,i)=>x.installation!==installation||
       x.source!==r.source||x.actor!==r.actorId||x.issue_seq!==r.seq||
       x.issue_request!==r.request||x.ordinal!==i+1))throw Error('Invalid Orchard pickup units');
    return true;
  }
  function readSeed(r:Row):SeedUnit|undefined {
    const x=db.get(`SELECT * FROM ${seeds} WHERE sow_seq=?`,[r.seq]);
    if(!x)return undefined;
    const {issue_seq:issueSeq,issue_request:request,ordinal}=x;
    if(r.action!=='sow'||x.installation!==installation||x.source!==r.source||x.actor!==r.actorId||
       !valid(request)||typeof issueSeq!=='number'||!Number.isSafeInteger(issueSeq)||issueSeq<0||issueSeq>=r.seq||
       (ordinal!==1&&ordinal!==2)||(issueSeq===0&&ordinal!==1))throw Error('Invalid original seed debit');
    if(issueSeq>0){
      const p=read(request);
      if(!p||p.action!=='pickup'||p.seq!==issueSeq||p.actorId!==r.actorId||
         p.source!==r.source||!pickupUnits(p))throw Error('Unconfirmed original pickup units');
    }
    return {issueSeq,request,ordinal};
  }
  function sameSeed(a:SeedUnit|undefined,b:SeedUnit|undefined){
    return !!a&&!!b&&a.issueSeq===b.issueSeq&&a.request===b.request&&a.ordinal===b.ordinal;
  }
  function chooseSeed(r:Row,original:string):SeedUnit|undefined {
    const head=last;
    const root=db.get(`SELECT issue_request,sow_seq,source,actor FROM ${seeds}
      WHERE installation=? AND issue_seq=0 AND ordinal=1`,[installation]);
    // The source callback already verified actual first gather and publication.
    if(!head){
      if(root||r.seq!==1)throw Error('Unknown first seed assignment');
      return {issueSeq:0,request:original,ordinal:1};
    }
    if(!root||root.issue_request!==original||root.sow_seq!==1||
       root.source!==r.source||root.actor!==r.actorId)throw Error('Missing first seed assignment');
    // Allocate only a durably issued unit from a fully published own pickup.
    const x=db.get(`SELECT u.issue_seq,u.issue_request,u.ordinal FROM ${units} u
      JOIN ${table} p ON p.seq=u.issue_seq AND p.installation=u.installation AND p.source=u.source
        AND p.actor=u.actor AND p.request=u.issue_request
      LEFT JOIN ${seeds} s ON s.installation=u.installation AND s.issue_seq=u.issue_seq AND s.ordinal=u.ordinal
      WHERE u.installation=? AND u.source=? AND u.actor=? AND p.action='pickup' AND u.issue_seq<=?
        AND s.sow_seq IS NULL
      ORDER BY u.issue_seq DESC,u.ordinal LIMIT 1`,[installation,r.source,r.actorId,head.seq]);
    if(!x)return undefined;
    const {issue_seq:seq,issue_request:request,ordinal}=x;
    const p=valid(request)?read(request):undefined;
    if(!p||p.seq!==seq||p.action!=='pickup'||p.actorId!==r.actorId||p.source!==r.source||
       p.seq>head.seq||(ordinal!==1&&ordinal!==2)||!pickupUnits(p))throw Error('Unconfirmed source of Orchard seed');
    return {issueSeq:p.seq,request:p.request,ordinal};
  }
  // Another plot may have advanced the journal head in the meantime.
  // Also verify the exact earlier receipts behind this live plant and lot.
  function backed(live:Live|undefined){
    return !live||same(read(live.seed.request),live.seed)&&sameSeed(readSeed(live.seed),live.seedUnit)&&
      (!live.harvest||same(read(live.harvest.request),live.harvest));
  }
  function physical(c:Attempt){
    const {row:r,previous}=c,[x,y]=ORCHARD_PLOTS[r.plot-1]!.soil;
    if(plots.get(r.plot)!==previous||w.grid.floorIdAt(x,y)!==301||w.grid.objIdAt(x,y)!==0||
       w.fluid.amountAt(x,y)!==0)return false;
    if(r.action==='sow')return !previous&&!w.cropAt(x,y);
    if(!previous||previous.plant!==r.plant)return false;
    return r.action==='harvest'?!previous.lot&&previous.crop.ripe():
      previous.lot?.present()===true&&!w.cropAt(x,y);
  }
  function finish(c:Attempt,verified:(a:Seat)=>boolean){
    const r=c.row;
    if(!idle()||!verified(r)||host.source()?.after!==r.source||host.source()?.actorId!==r.actorId)return unknown();
    const saved=read(r.request),head=read(),now=host.digest(r.actorId);
    const seed=r.action==='sow'?readSeed(r):undefined;
    const issued=r.action==='pickup'&&pickupUnits(r);
    if(!backed(c.previous)||!idle()||!verified(r)||c.plan&&!c.plan.current())return unknown();
    if(!saved&&!seed&&!issued&&!c.published&&same(last,head)&&now===r.before&&physical(c)){
      held=undefined;
      host.pause(false);
      return deny('crop-rolled-back');
    }
    if(!c.written||!same(saved,r)||!same(head,r)||now!==r.after||
       (r.action==='sow'&&!sameSeed(seed,c.seedUnit))||(r.action==='pickup'&&!issued))return unknown();
    // A transient database read failure during bag publication must not repeat
    // a successful native sow, harvest or removal.
    if(!c.published){
      if(!physical(c))return unknown();
      if(r.action==='sow'){
        if(!seed)return unknown();
        const crop=w.plantHandWheat(...ORCHARD_PLOTS[r.plot-1]!.soil);
        if(!crop)return unknown();
        c.published={plant:r.plant,crop,seed:r,seedUnit:seed};
      }else if(r.action==='harvest'){
        const lot=c.previous!.crop.harvest();
        if(!lot)return unknown();
        c.published={...c.previous!,lot,harvest:r};
      }else{
        if(!c.previous!.lot!.take())return unknown();
        c.published=c.previous;
      }
    }
    if(r.action==='sow'?!c.published?.crop.current():r.action==='harvest'?
       !c.published?.lot?.present():c.published?.lot?.present()!==false)return unknown();
    if(r.action!=='harvest'&&!c.plan?.publish())return unknown();
    if(r.action==='pickup')plots.delete(r.plot);
    else plots.set(r.plot,c.published!);
    last=r;
    held=undefined;
    host.pause(false);
    return result(r);
  }
  function run(s:S,request:unknown,action:Action,plot:number,plant?:number){
    if(held)return unknown();
    if(busy||!idle()||!valid(request)||!Number.isInteger(plot)||plot<1||plot>ORCHARD_PLOTS.length||
       (action!=='sow'&&!Number.isSafeInteger(plant)))return deny('invalid-crop-action');
    busy=true;
    const attempt:{pending?:Attempt}={};
    try{
      const a=host.seat(s,false),source=host.source();
      if(!a||!source||source.request===request||!current(s,a)||!idle())return deny('no-own-wheat');
      const {actorId,visit}=a;
      const out=db.transaction(()=>{
        if(!active()||!current(s,a)||!same(last,read()))throw Error('Stale crop writer');
        const prior=read(request);
        if(prior){
          if(prior.actorId!==actorId||prior.source!==source.after||prior.visit!==visit||
             prior.action!==action||prior.plot!==plot||(action!=='sow'&&prior.plant!==plant))
            return deny('crop-request-conflict');
          return prior.action==='pickup'&&!pickupUnits(prior)?unknown():result(prior);
        }
        const seq=(last?.seq??0)+1,credit=last?.balance??1;
        const balance=credit+(action==='sow'?-1:action==='pickup'?2:0);
        if(balance<0||!Number.isSafeInteger(seq)||!Number.isSafeInteger(balance))return deny('no-earned-seed');
        const before=host.digest(actorId);
        const row:Row={seq,actorId,visit,request,action,plot,plant:action==='sow'?seq:plant!,
          source:source.after,before,after:before,balance};
        const c:Attempt={row,previous:plots.get(plot),written:false};
        const allowed=()=>backed(c.previous)&&physical(c)&&current(s,a)&&host.atPlot(actorId,plot)&&host.source()?.after===row.source;
        if(!allowed())return deny('wrong-plot-or-stage');
        if(action==='sow'){
          const seed=chooseSeed(row,source.request);
          if(!seed)return deny('no-backed-seed-unit');
          c.seedUnit=seed;
        }
        const [x,y]=ORCHARD_PLOTS[plot-1]!.soil;
        if(action==='harvest'&&!room.authorize(actorId,'GATHER').allowed)return deny('harvest-not-allowed');
        attempt.pending=c;
        if(action!=='harvest'){
          const plan=room.stageVisitFarm(store,actorId,x,y,action,()=>physical(c));
          if(!plan.ok){delete attempt.pending;return deny(plan.reason);}
          c.plan=plan;
          if(action==='sow'?plan.produced!==0||plan.consumed.length!==1||plan.consumed[0]?.itemId!==123||
             plan.consumed[0].quantity!==1:plan.produced!==2||plan.consumed.length!==0)
            throw Error('Unexpected crop transfer');
          row.after=host.digest(actorId);
        }
        if(!allowed()||!same(last,read())||db.run(`INSERT INTO ${table}
          (seq,installation,source,actor,visit,request,action,plot,plant,balance,before_hash,after_hash)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,[seq,installation,row.source,actorId,visit,request,action,
            plot,row.plant,balance,before,row.after]).changes!==1||!same(read(request),row)||
           !same(read(),row)||!allowed()||host.digest(actorId)!==row.after||
           (c.plan&&!c.plan.current())||!active())throw Error('Unconfirmed crop settlement');
        if(action==='pickup'){
          const own=[installation,row.source,actorId,seq,request];
          if(db.run(`INSERT INTO ${units}
            (installation,source,actor,issue_seq,issue_request,ordinal) VALUES(?,?,?,?,?,1),(?,?,?,?,?,2)`,
            [...own,...own]).changes!==2||!pickupUnits(row)||!allowed()||
             !c.plan?.current()||!active())throw Error('Unconfirmed Orchard pickup units');
        }
        if(c.seedUnit){
          const s=c.seedUnit;
          if(db.run(`INSERT INTO ${seeds}
            (installation,source,actor,sow_seq,issue_seq,issue_request,ordinal) VALUES(?,?,?,?,?,?,?)`,
            [installation,row.source,actorId,seq,s.issueSeq,s.request,s.ordinal]).changes!==1||
             !sameSeed(readSeed(row),s)||!allowed()||!c.plan?.current()||!active())
            throw Error('Unconfirmed original seed debit');
        }
        c.written=true;
        return result(row);
      });
      const c=attempt.pending;
      if(!c)return idle()&&current(s,a)?out:deny('crop-unavailable');
      held=c;
      host.pause(true);
      return finish(c,a=>current(s,a,true));
    }catch{
      if(attempt.pending){held=attempt.pending;host.pause(true);return unknown();}
      return deny('crop-unavailable');
    }finally{busy=false;}
  }
  function reconcile(s:S,request:unknown){
    if(busy||!held||request!==held.row.request)return deny('no-held-crop');
    busy=true;
    try{return finish(held,a=>current(s,a,true));}catch{return unknown();}finally{busy=false;}
  }
  function inspect(s:S,request?:unknown){
    if(busy||held||!idle())return deny('crop-unavailable');
    busy=true;
    try{
      const a=host.seat(s,false);
      if(!a||!current(s,a)||!same(read(),last))return deny('no-own-wheat');
      if(request!==undefined){
        const r=valid(request)?read(request):undefined;
        return r&&r.actorId===a.actorId&&r.source===host.source()?.after&&
          (r.action!=='pickup'||pickupUnits(r))&&current(s,a)&&idle()?
          result(r):deny('no-own-crop-receipt');
      }
      for(const p of plots.values())if(!backed(p))return unknown();
      const cells=Array.from(plots,([plot,p])=>Object.freeze({plot,plant:p.plant,
        progress:p.lot?null:p.crop.progress(),ground:p.lot?.present()?2:0}));
      if(cells.some(c=>c.progress===null&&c.ground!==2)||!current(s,a)||!idle())return unknown();
      return Object.freeze({status:'own-crops' as const,earned:last?.balance??1,plots:Object.freeze(cells)});
    }catch{return deny('crop-unavailable');}finally{busy=false;}
  }
  // No client session or request is minted. Only the internal attempt
  // already held for this exact, explicitly revoked visit may be completed.
  function settleRevoked(actor:string,visit:number){
    const c=held;
    if(!c||busy||c.row.actorId!==actor||c.row.visit!==visit)return false;
    busy=true;
    try{
      finish(c,()=>host.revoked(actor,visit));
      return !held;
    }catch{return false;}finally{busy=false;}
  }
  return {install,settleRevoked,actions:Object.freeze({inspect,reconcile,
    sow:(s:S,request:string,plot:number)=>run(s,request,'sow',plot),
    harvest:(s:S,request:string,plot:number,plant:number)=>run(s,request,'harvest',plot,plant),
    pickup:(s:S,request:string,plot:number,plant:number)=>run(s,request,'pickup',plot,plant),
  })};
}

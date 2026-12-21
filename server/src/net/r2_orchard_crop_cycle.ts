/** One fresh Orchard installation. The SQL journal owns each transition.
 * Live references identify the exact plant and the exact two-grain drop. */
import type { SqliteDb } from '../db/driver.sqlite.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { ORCHARD_PLOTS } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime } from './room.ts';

type Seat=Readonly<{actorId:string;visit:number}>;
type WheatOrigin=Seat & {after:string;request:string};
type NaturalSeed=Readonly<{request:string;visit:number}>;
type DerivedSeed=Readonly<{issue:number;ordinal:1|2}>;
type Plant=NonNullable<ReturnType<WorldSim['plantHandWheat']>>;
type Lot=NonNullable<ReturnType<Plant['harvest']>>;
type Plan=Extract<ReturnType<RoomRuntime['stageVisitFarm']>,{ok:true}>;
type Action='sow'|'harvest'|'pickup';
type Row=Seat & {seq:number;request:string;action:Action;plot:number;plant:number;balance:number;
  before:string;after:string;source:string;natural:NaturalSeed|null;issuedPair:boolean;derived:DerivedSeed|null};
type Live={plant:number;crop:Plant;seed:Row;harvest?:Row;lot?:Lot};
type Attempt={row:Row;previous:Live|undefined;plan?:Plan;written:boolean;published?:Live};
interface Host<S>{
  store:SqliteDb;room:RoomRuntime;world:WorldSim;installation:string;
  seat(s:S,recovery:boolean):Seat|null;
  atPlot(actor:string,plot:number):boolean;
  source():WheatOrigin|null;
  digest(actor:string):string;
  pause(value:boolean):void;
  revoked(actor:string,visit:number):boolean;
}
const table='r2_orchard_crop_cycle_v1';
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
  let last:Row|undefined,exactRoot:Row|undefined,held:Attempt|undefined,busy=false;
  function install(){
    if(!active())throw Error('No crop installation transaction');
    db.exec(`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY CHECK(seq>0),installation TEXT NOT NULL,source TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>0),request TEXT NOT NULL UNIQUE,
      action TEXT NOT NULL CHECK(action IN ('sow','harvest','pickup')),plot INTEGER NOT NULL CHECK(plot BETWEEN 1 AND 5),
      plant INTEGER NOT NULL CHECK(plant>0 AND plant<=seq),balance INTEGER NOT NULL CHECK(balance>=0),
      before_hash TEXT NOT NULL,after_hash TEXT NOT NULL,natural_request TEXT,natural_visit INTEGER,
      issued_pair INTEGER NOT NULL CHECK(issued_pair=0 OR (issued_pair=2 AND action='pickup')),
      seed_issue INTEGER REFERENCES ${table}(seq),seed_ordinal INTEGER,
      CHECK((natural_request IS NULL AND natural_visit IS NULL) OR
        (seq=1 AND action='sow' AND natural_request IS NOT NULL AND natural_visit IS NOT NULL AND
         natural_visit>0 AND natural_visit<=visit)),
      CHECK((seed_issue IS NULL AND seed_ordinal IS NULL) OR
        (action='sow' AND seed_issue IS NOT NULL AND seed_ordinal IS NOT NULL AND
         seed_issue>1 AND seed_issue<seq AND seed_ordinal IN (1,2))),
      UNIQUE(plant,action),UNIQUE(installation,seed_issue,seed_ordinal)
    ) STRICT`);
  }
  function read(request?:string|number){
    const query=request===undefined?'ORDER BY seq DESC LIMIT 1':typeof request==='number'?'WHERE seq=?':'WHERE request=?';
    return decode(db.get(`SELECT * FROM ${table} `+query,request===undefined?[]:[request]));
  }
  function decode(row:ReturnType<typeof db.get>){
    if(!row)return undefined;
    const {seq,source,actor,visit,action,plot,plant,balance,before_hash:before,after_hash:after,
      natural_request:naturalRequest,natural_visit:naturalVisit,issued_pair:issued,
      seed_issue:issue,seed_ordinal:ordinal}=row;
    if(row.installation!==installation||typeof source!=='string'||!valid(actor)||!valid(row.request)||
       typeof seq!=='number'||typeof visit!=='number'||typeof plant!=='number'||typeof plot!=='number'||
       typeof balance!=='number'||![seq,visit,plant,plot,balance].every(Number.isSafeInteger)||
       seq<1||visit<1||plant<1||plant>seq||plot<1||plot>5||balance<0||
       (action!=='sow'&&action!=='harvest'&&action!=='pickup')||((action==='sow')!==(seq===plant))||
       typeof before!=='string'||typeof after!=='string'||![source,before,after].every(x=>/^[a-f0-9]{64}$/.test(x))||
       ((action==='harvest')!==(before===after)))throw Error('Invalid crop receipt');
    let natural:NaturalSeed|null=null;
    if(naturalRequest!==null||naturalVisit!==null){
      if(seq!==1||action!=='sow'||!valid(naturalRequest)||naturalRequest===row.request||
         typeof naturalVisit!=='number'||!Number.isSafeInteger(naturalVisit)||
         naturalVisit<1||naturalVisit>visit)throw Error('Invalid original natural seed proof');
      natural={request:naturalRequest,visit:naturalVisit};
    }
    if(issued!==0&&(issued!==2||action!=='pickup'))throw Error('Invalid Orchard issued pair');
    let derived:DerivedSeed|null=null;
    if(issue!==null||ordinal!==null){
      if(action!=='sow'||natural||typeof issue!=='number'||!Number.isSafeInteger(issue)||
         issue<2||issue>=seq||(ordinal!==1&&ordinal!==2))throw Error('Invalid Orchard derived seed');
      derived={issue,ordinal};
    }
    const parsed:Row={seq,source,actorId:actor,visit,request:row.request,action,plot,plant,balance,before,after,
      natural,issuedPair:issued===2,derived};
    return parsed;
  }
  function same(a:Row|undefined,b:Row|undefined){
    if(!a||!b)return a===b;
    return a.seq===b.seq&&a.source===b.source&&a.actorId===b.actorId&&a.visit===b.visit&&
      a.request===b.request&&a.action===b.action&&a.plot===b.plot&&a.plant===b.plant&&
      a.balance===b.balance&&a.before===b.before&&a.after===b.after&&
      a.natural?.request===b.natural?.request&&a.natural?.visit===b.natural?.visit&&a.issuedPair===b.issuedPair&&
      a.derived?.issue===b.derived?.issue&&a.derived?.ordinal===b.derived?.ordinal;
  }
  function sourceBacks(r:Row,origin:WheatOrigin|null){
    return !!origin&&origin.actorId===r.actorId&&origin.after===r.source&&
      (r.natural===null||r.natural.request===origin.request&&r.natural.visit===origin.visit);
  }
  function current(s:S,row:Seat,recovery=false){
    const seat=host.seat(s,recovery),source=host.source();
    return !!seat&&seat.actorId===row.actorId&&seat.visit===row.visit&&source?.actorId===row.actorId&&
      (!last||last.actorId===row.actorId&&last.source===source.after);
  }
  function originalLot(seed:Row|undefined,harvest:Row|undefined,pickup:Row) {
    return !!seed&&!!harvest&&pickup.action==='pickup'&&seed.action==='sow'&&harvest.action==='harvest'&&
      seed.seq===pickup.plant&&harvest.plant===pickup.plant&&seed.seq<harvest.seq&&harvest.seq<pickup.seq&&
      seed.actorId===pickup.actorId&&harvest.actorId===pickup.actorId&&
      seed.source===pickup.source&&harvest.source===pickup.source&&seed.plot===pickup.plot&&harvest.plot===pickup.plot&&
      seed.visit<=harvest.visit&&harvest.visit<=pickup.visit&&(seed.natural!==null||seed.derived!==null);
  }
  function signedLot(r:Row) {
    const harvest=decode(db.get(`SELECT * FROM ${table} WHERE plant=? AND action='harvest'`,[r.plant]));
    return originalLot(read(r.plant),harvest,r);
  }
  function backedUnit(u:DerivedSeed,qualified:Row) {
    const p=read(u.issue);
    return !!p&&p.issuedPair&&p.seq<qualified.seq&&p.actorId===qualified.actorId&&
      p.source===qualified.source&&p.visit<=qualified.visit&&signedLot(p);
  }
  function witnessed(r:Row) {
    return (!r.issuedPair||signedLot(r))&&(!r.derived||backedUnit(r.derived,r));
  }
  function firstFree(head:Row,next:Row):DerivedSeed|null {
    const limit=head.balance+1;
    if(!Number.isSafeInteger(limit))throw Error('Invalid Orchard custody balance');
    // A SQL row beyond the original hot-published head is never an issued unit.
    const rows=db.all(`SELECT p.seq AS issue,o.ordinal FROM ${table} p
      CROSS JOIN (SELECT 1 AS ordinal UNION ALL SELECT 2) o
      WHERE p.installation=? AND p.source=? AND p.actor=? AND p.action='pickup' AND p.issued_pair=2 AND p.seq<=?
        AND NOT EXISTS (SELECT 1 FROM ${table} s WHERE s.installation=p.installation AND
          s.seed_issue=p.seq AND s.seed_ordinal=o.ordinal)
      ORDER BY p.seq,o.ordinal LIMIT ?`,[installation,next.source,next.actorId,head.seq,limit]);
    if(rows.length!==head.balance)throw Error('Orchard free units no longer match the published journal');
    const first=rows[0];
    if(!first)return null;
    const {issue,ordinal}=first;
    if(typeof issue!=='number'||!Number.isSafeInteger(issue)||issue<2||
       (ordinal!==1&&ordinal!==2))throw Error('Invalid Orchard free unit');
    const unit:DerivedSeed={issue,ordinal};
    if(!backedUnit(unit,next))throw Error('Unconfirmed own Orchard unit');
    return unit;
  }
  // Another plot may have advanced the journal head in the meantime.
  // Also verify the exact earlier receipts behind this live plant and lot.
  function backed(live:Live|undefined){
    return !live||same(read(live.seed.request),live.seed)&&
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
    if(!idle()||!verified(r)||!sourceBacks(r,host.source()))return unknown();
    const saved=read(r.request),head=read(),now=host.digest(r.actorId);
    if(!backed(c.previous)||!idle()||!verified(r)||!sourceBacks(r,host.source())||
       c.plan&&!c.plan.current())return unknown();
    if(!saved&&!c.published&&same(last,head)&&now===r.before&&physical(c)){
      held=undefined;
      host.pause(false);
      return deny('crop-rolled-back');
    }
    if(!c.written||!same(saved,r)||!same(head,r)||now!==r.after||!witnessed(r)||!idle())return unknown();
    // A transient database read failure during bag publication must not repeat
    // a successful native sow, harvest or removal.
    if(!c.published){
      if(!physical(c))return unknown();
      if(r.action==='sow'){
        const crop=w.plantHandWheat(...ORCHARD_PLOTS[r.plot-1]!.soil);
        if(!crop)return unknown();
        c.published={plant:r.plant,crop,seed:r};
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
    if(r.natural!==null)exactRoot=r;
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
          if(!sourceBacks(prior,source)||prior.visit!==visit||prior.action!==action||prior.plot!==plot||
             (action!=='sow'&&prior.plant!==plant))return deny('crop-request-conflict');
          return witnessed(prior)?result(prior):unknown();
        }
        const seq=(last?.seq??0)+1,credit=last?.balance??1;
        const balance=credit+(action==='sow'?-1:action==='pickup'?2:0);
        if(balance<0||!Number.isSafeInteger(seq)||!Number.isSafeInteger(balance))return deny('no-earned-seed');
        const before=host.digest(actorId);
        const row:Row={seq,actorId,visit,request,action,plot,plant:action==='sow'?seq:plant!,
          source:source.after,before,after:before,balance,natural:null,issuedPair:false,derived:null};
        const c:Attempt={row,previous:plots.get(plot),written:false};
        const allowed=()=>backed(c.previous)&&physical(c)&&current(s,a)&&host.atPlot(actorId,plot)&&
          sourceBacks(row,host.source());
        if(!allowed())return deny('wrong-plot-or-stage');
        const [x,y]=ORCHARD_PLOTS[plot-1]!.soil;
        if(action==='harvest'&&!room.authorize(actorId,'GATHER').allowed)return deny('harvest-not-allowed');
        let expectedTrackedWheat:number|undefined;
        if(exactRoot&&action!=='harvest'){
          if(!last||!sourceBacks(exactRoot,source)||!same(read(exactRoot.request),exactRoot))return unknown();
          expectedTrackedWheat=last.balance;
          const unit=firstFree(last,row);
          if(action==='sow'){
            if(!unit)return deny('no-backed-derived-unit');
            row.derived=unit;
          }else if(!originalLot(c.previous?.seed,c.previous?.harvest,row))return unknown();
        }
        attempt.pending=c;
        if(action!=='harvest'){
          const traceNatural=action==='sow'&&last===undefined;
          const plan=room.stageVisitFarm(store,actorId,x,y,action,()=>physical(c),traceNatural,expectedTrackedWheat);
          if(!plan.ok){delete attempt.pending;return deny(plan.reason);}
          c.plan=plan;
          if(action==='sow'?plan.produced!==0||plan.consumed.length!==1||plan.consumed[0]?.itemId!==123||
             plan.consumed[0].quantity!==1:plan.produced!==2||plan.consumed.length!==0)
            throw Error('Unexpected crop transfer');
          if(plan.soleSettledSeed){
            if(!traceNatural||seq!==1||source.visit>visit)throw Error('Unexpected natural seed provenance');
            row.natural={request:source.request,visit:source.visit};
          }
          if(action==='pickup'&&expectedTrackedWheat!==undefined)row.issuedPair=true;
          row.after=host.digest(actorId);
        }
        if(!allowed()||!same(last,read())||db.run(`INSERT INTO ${table}
          (seq,installation,source,actor,visit,request,action,plot,plant,balance,before_hash,after_hash,
           natural_request,natural_visit,issued_pair,seed_issue,seed_ordinal)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[seq,installation,row.source,actorId,visit,request,action,
            plot,row.plant,balance,before,row.after,row.natural?.request??null,row.natural?.visit??null,
            row.issuedPair?2:0,row.derived?.issue??null,row.derived?.ordinal??null]).changes!==1||!same(read(request),row)||
           !same(read(),row)||!witnessed(row)||!allowed()||host.digest(actorId)!==row.after||
           (c.plan&&!c.plan.current())||!active())throw Error('Unconfirmed crop settlement');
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
        return r&&r.actorId===a.actorId&&sourceBacks(r,host.source())&&witnessed(r)&&current(s,a)&&idle()?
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

/** One fresh Orchard installation. The SQL journal owns each transition.
 * Live references identify the exact plant and the exact two-grain drop. */
import type { SqliteDb } from '../db/driver.sqlite.ts';
import { observePlayerLedger } from '../db/repo.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { ORCHARD_PLOTS } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime } from './room.ts';

type Seat=Readonly<{actorId:string;visit:number}>;
type Origin=Readonly<{actorId:string;after:string;request:string;visit?:number;sameSingletonBody?:(()=>boolean)|undefined}>;
type Plant=NonNullable<ReturnType<WorldSim['plantHandWheat']>>;
type Lot=NonNullable<ReturnType<Plant['harvest']>>;
type Plan=Extract<ReturnType<RoomRuntime['stageVisitFarm']>,{ok:true}>;
type Action='sow'|'harvest'|'pickup';
type Row=Seat & {seq:number;request:string;action:Action;plot:number;plant:number;balance:number;
  before:string;after:string;source:string};
type PairBasis=Pick<Row,'actorId'|'visit'|'source'|'before'>;
type Live={plant:number;crop:Plant;seed:Row;harvest?:Row;lot?:Lot};
type FirstPair=Readonly<{pickup:Row;seed:Row;harvest:Row;nativeRequest:string;originalBody:()=>boolean}>;
type SeedUnit=Readonly<{issue:3;ordinal:1|2}>;
type Attempt={row:Row;previous:Live|undefined;plan?:Plan;written:boolean;published?:Live;firstPair?:FirstPair};
interface Host<S>{
  store:SqliteDb;room:RoomRuntime;world:WorldSim;installation:string;
  seat(s:S,recovery:boolean):Seat|null;
  atPlot(actor:string,plot:number):boolean;
  source():Origin|null;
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
  let last:Row|undefined,held:Attempt|undefined,busy=false;
  // A SQL pickup can precede its native ground removal and hot bag publish.
  // Hold same-live-world continuity only after the original finish succeeds.
  let publishedFirstPair:FirstPair|undefined;
  let nativeWitnessInstalled=false;
  function install(){
    if(!active())throw Error('No crop installation transaction');
    db.exec(`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY CHECK(seq>0),installation TEXT NOT NULL,source TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>0),request TEXT NOT NULL UNIQUE,
      action TEXT NOT NULL CHECK(action IN ('sow','harvest','pickup')),plot INTEGER NOT NULL CHECK(plot BETWEEN 1 AND 5),
      plant INTEGER NOT NULL CHECK(plant>0 AND plant<=seq),balance INTEGER NOT NULL CHECK(balance>=0),
      before_hash TEXT NOT NULL,after_hash TEXT NOT NULL,
      native_first_wheat_request TEXT CHECK(native_first_wheat_request IS NULL OR
        (seq=1 AND action='sow' AND plant=1 AND balance=0 AND before_hash=source AND native_first_wheat_request<>request)),
      seed_issue INTEGER REFERENCES ${table}(seq),seed_ordinal INTEGER,
      CHECK((seed_issue IS NULL AND seed_ordinal IS NULL) OR
        (action='sow' AND seq>3 AND seed_issue IS NOT NULL AND seed_issue=3 AND
         seed_ordinal IS NOT NULL AND seed_ordinal IN (1,2))),
      UNIQUE(plant,action),UNIQUE(installation,seed_issue,seed_ordinal)
    ) STRICT`);
    nativeWitnessInstalled=true;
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
  // Evidence only. Existing installs and unconfirmed optional reads still
  // use the same original sow and never refer to the optional column in SQL.
  function naturalRequest(r:Row,origin:Origin):string|null {
    const sameBody=origin.sameSingletonBody;
    if(!nativeWitnessInstalled||r.seq!==1||r.action!=='sow'||r.visit!==origin.visit||r.before!==origin.after||
       origin.actorId!==r.actorId||!valid(origin.request)||origin.request===r.request)return null;
    try {
      if(!active()||sameBody===undefined||!sameBody()||
         !db.all(`PRAGMA table_info(${table})`,[]).some(col=>col.name==='native_first_wheat_request'&&
           col.type==='TEXT'&&col.notnull===0&&col.pk===0))return null;
      const observed=observePlayerLedger(store,r.actorId);
      if(observed.kind!=='canonical-positive'||observed.ledger.counts.get(123)!==1)return null;
      const hot=room.exportPlayerLedgers().get(r.actorId),cold=observed.ledger;
      return hot&&hot.total===cold.total&&hot.counts.size===cold.counts.size&&
        [...cold.counts].every(([id,n])=>hot.counts.get(id)===n)&&
        host.digest(r.actorId)===r.before&&active()&&sameBody()
        ? origin.request:null;
    }catch{return null;}
  }
  function addReceipt(r:Row,natural:string|null,unit:SeedUnit|null){
    const fields='seq,installation,source,actor,visit,request,action,plot,plant,balance,before_hash,after_hash';
    const values=[r.seq,installation,r.source,r.actorId,r.visit,r.request,r.action,
      r.plot,r.plant,r.balance,r.before,r.after];
    // The optional witness belongs to the original row, not a new inventory
    // or authorization. No marker is read by the existing behavior.
    if(unit!==null)return db.run(`INSERT INTO ${table} (${fields},seed_issue,seed_ordinal)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[...values,unit.issue,unit.ordinal]);
    return natural===null?db.run(`INSERT INTO ${table} (${fields}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,values):
      db.run(`INSERT INTO ${table} (${fields},native_first_wheat_request) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,[...values,natural]);
  }
  function canMarkPair(){
    if(!nativeWitnessInstalled||!active())return false;
    const columns=db.all(`PRAGMA table_info(${table})`,[]);
    return ['seed_issue','seed_ordinal'].every(key=>columns.some(c=>c.name===key&&
      c.type==='INTEGER'&&c.notnull===0&&c.pk===0));
  }
  function settledWheat(r:PairBasis,count:number){
    const observed=observePlayerLedger(store,r.actorId);
    if(observed.kind!=='canonical-positive'&&observed.kind!=='canonical-empty')return false;
    const cold=observed.ledger,hot=room.exportPlayerLedgers().get(r.actorId);
    return (cold.counts.get(123)??0)===count&&!!hot&&hot.total===cold.total&&hot.counts.size===cold.counts.size&&
      [...cold.counts].every(([id,n])=>hot.counts.get(id)===n)&&host.digest(r.actorId)===r.before&&active();
  }
  function sameOrigin(a:PairBasis,b:PairBasis){return a.actorId===b.actorId&&a.source===b.source;}
  function firstPairForPickup(r:Row,origin:Origin,live:Live|undefined):FirstPair|undefined {
    const seed=live?.seed,cut=live?.harvest;
    if(r.action!=='pickup'||r.seq!==3||r.plant!==1||!seed||!cut||cut!==last||
       seed.seq!==1||seed.action!=='sow'||cut.seq!==2||cut.action!=='harvest'||
       seed.plant!==1||cut.plant!==1||seed.plot!==r.plot||cut.plot!==r.plot||
       !sameOrigin(seed,r)||!sameOrigin(cut,r)||seed.visit>cut.visit||cut.visit>r.visit)return undefined;
    try {
      if(!canMarkPair()||!live?.lot?.present()||!backed(live))return undefined;
      const signed=db.get(`SELECT * FROM ${table} WHERE seq=?`,[seed.seq]);
      if(!signed||signed.native_first_wheat_request!==origin.request||
         origin.actorId!==r.actorId||origin.visit!==seed.visit||origin.after!==r.source)return undefined;
      const member=room.members.get(r.actorId),body=w.physics.bodies.get(r.actorId);
      if(member===undefined||!member.connected||body===undefined||!settledWheat(r,0))return undefined;
      return {pickup:r,seed,harvest:cut,nativeRequest:origin.request,originalBody:()=>room.members.get(r.actorId)===member&&
        member.connected&&w.physics.bodies.get(r.actorId)===body};
    }catch{return undefined;}
  }
  function firstPairSpent(r:PairBasis,origin:Origin,readExhausted=false):number|null {
    const pair=publishedFirstPair,head=last;
    if(!pair||!head||pair.pickup.visit!==r.visit||!sameOrigin(pair.pickup,r)||
       origin.request!==pair.nativeRequest||origin.visit!==pair.seed.visit||origin.actorId!==r.actorId||
       origin.after!==r.source||head.seq<pair.pickup.seq||head.seq-pair.pickup.seq>4||
       r.before!==head.after)return null;
    try {
      if(!canMarkPair()||!pair.originalBody()||!same(read(pair.pickup.request),pair.pickup)||
         !same(read(pair.seed.request),pair.seed)||!same(read(pair.harvest.request),pair.harvest)||
         db.get(`SELECT * FROM ${table} WHERE seq=?`,[pair.seed.seq])?.native_first_wheat_request!==pair.nativeRequest)
        return null;
      // The original pickup is the issue. Advancing past an unmarked spend
      // or another pickup never turns a count that matches into an unused unit.
      const tail=db.all(`SELECT * FROM ${table} WHERE seq>? AND seq<=? ORDER BY seq LIMIT 5`,[pair.pickup.seq,head.seq]);
      if(tail.length!==head.seq-pair.pickup.seq)return null;
      let spent=0,linked=pair.pickup.after;
      for(const [i,row] of tail.entries()){
        const after=row.after_hash;
        if(row.seq!==pair.pickup.seq+i+1||row.installation!==installation||row.actor!==r.actorId||
           row.source!==r.source||row.visit!==r.visit||row.before_hash!==linked||
           typeof after!=='string'||!/^[a-f0-9]{64}$/.test(after))return null;
        if(row.action==='harvest'&&after===linked&&row.seed_issue===null&&row.seed_ordinal===null)continue;
        if(row.action!=='sow'||after===linked||row.seed_issue!==3||row.seed_ordinal!==spent+1||spent>=2)return null;
        spent++;
        linked=after;
      }
      if(linked!==head.after||linked!==r.before||(!readExhausted&&spent>=2)||
         !settledWheat(r,2-spent)||!pair.originalBody())return null;
      return spent;
    }catch{return null;}
  }
  function firstPairUnit(r:Row,origin:Origin):SeedUnit|null {
    if(r.action!=='sow')return null;
    const spent=firstPairSpent(r,origin);
    return spent===null?null:{issue:3,ordinal:spent===0?1:2};
  }
  // Existing own-crops read: attest currently unspent native ordinals only.
  // This creates no reservation, new receipt, stocking or mill permission.
  function readFirstPair(s:S,a:Seat){
    const pair=publishedFirstPair,head=last,frame=w.frame,grid=w.grid,field=w.fluid;
    if(!pair||!head||pair.pickup.actorId!==a.actorId||pair.pickup.visit!==a.visit||!idle())return null;
    try {
      const origin=host.source();
      if(!origin||origin.actorId!==a.actorId)return null;
      const original=()=>pair===publishedFirstPair&&head===last&&pair.originalBody()&&
        w.frame===frame&&w.grid===grid&&w.fluid===field&&current(s,a);
      const spent=db.transaction(()=>{
        if(!active()||!original()||!same(read(),head))return null;
        const witness=firstPairSpent({...a,source:origin.after,before:host.digest(a.actorId)},origin,true);
        return witness!==null&&original()&&active()?witness:null;
      });
      if((spent!==0&&spent!==1&&spent!==2)||!idle()||!original()||!same(read(),head)||
         host.digest(a.actorId)!==head.after||!original()||!idle())return null;
      const ordinals: (1|2)[]=spent===0?[1,2]:spent===1?[2]:[];
      return Object.freeze({pickupRequest:pair.pickup.request,plant:pair.pickup.plant,visit:a.visit,
        remainingOrdinals:Object.freeze(ordinals)});
    }catch{return null;}
  }
  function current(s:S,row:Seat,recovery=false){
    const seat=host.seat(s,recovery),source=host.source();
    return !!seat&&seat.actorId===row.actorId&&seat.visit===row.visit&&source?.actorId===row.actorId&&
      (!last||last.actorId===row.actorId&&last.source===source.after);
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
    if(!idle()||!verified(r)||host.source()?.after!==r.source||host.source()?.actorId!==r.actorId)return unknown();
    const saved=read(r.request),head=read(),now=host.digest(r.actorId);
    if(!backed(c.previous)||!idle()||!verified(r)||c.plan&&!c.plan.current())return unknown();
    if(!saved&&!c.published&&same(last,head)&&now===r.before&&physical(c)){
      held=undefined;
      host.pause(false);
      return deny('crop-rolled-back');
    }
    if(!c.written||!same(saved,r)||!same(head,r)||now!==r.after)return unknown();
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
    if(r.action==='pickup'){
      plots.delete(r.plot);
      // Any later different pickup mingles stock for this deliberately narrow proof.
      publishedFirstPair=c.firstPair;
    }else plots.set(r.plot,c.published!);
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
        if(prior)return prior.actorId===actorId&&prior.source===source.after&&prior.visit===visit&&
          prior.action===action&&prior.plot===plot&&(action==='sow'||prior.plant===plant)?
          result(prior):deny('crop-request-conflict');
        const seq=(last?.seq??0)+1,credit=last?.balance??1;
        const balance=credit+(action==='sow'?-1:action==='pickup'?2:0);
        if(balance<0||!Number.isSafeInteger(seq)||!Number.isSafeInteger(balance))return deny('no-earned-seed');
        const before=host.digest(actorId);
        const row:Row={seq,actorId,visit,request,action,plot,plant:action==='sow'?seq:plant!,
          source:source.after,before,after:before,balance};
        const c:Attempt={row,previous:plots.get(plot),written:false};
        const allowed=()=>backed(c.previous)&&physical(c)&&current(s,a)&&host.atPlot(actorId,plot)&&host.source()?.after===row.source;
        if(!allowed())return deny('wrong-plot-or-stage');
        const [x,y]=ORCHARD_PLOTS[plot-1]!.soil;
        if(action==='harvest'&&!room.authorize(actorId,'GATHER').allowed)return deny('harvest-not-allowed');
        const natural=naturalRequest(row,source);
        const firstPair=firstPairForPickup(row,source,c.previous);
        if(firstPair)c.firstPair=firstPair;
        const unit=firstPairUnit(row,source);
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
        if(!allowed()||!same(last,read())||addReceipt(row,natural,unit).changes!==1||!same(read(request),row)||
           !same(read(),row)||!allowed()||host.digest(actorId)!==row.after||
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
        return r&&r.actorId===a.actorId&&r.source===host.source()?.after&&current(s,a)&&idle()?
          result(r):deny('no-own-crop-receipt');
      }
      for(const p of plots.values())if(!backed(p))return unknown();
      const cells=Array.from(plots,([plot,p])=>Object.freeze({plot,plant:p.plant,
        progress:p.lot?null:p.crop.progress(),ground:p.lot?.present()?2:0}));
      const firstPair=readFirstPair(s,a);
      if(cells.some(c=>c.progress===null&&c.ground!==2)||!current(s,a)||!idle())return unknown();
      return Object.freeze({status:'own-crops' as const,earned:last?.balance??1,plots:Object.freeze(cells),
        ...(firstPair===null?{}:{firstPair})});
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

/** Native private K first custody only: no withdrawal, freight or chapter. */
import { readOriginalNodeSqliteNativeTransactionActive,type SqliteDb } from '../db/driver.sqlite.ts';
import { observePlayerLedger } from '../db/repo.ts';
import { ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import { orchardMillLedgerHash, parseOriginalOrchardColdAttempts, parseOriginalOrchardColdImage,
  pinOriginalOrchardOwnLocalCold, type OriginalOrchardOwnColdSection, type OriginalOrchardOwnColdSelection,
  type OriginalOrchardKInventoryOwner, type OriginalOrchardKLoad } from './r2_orchard_mill_inventory_scope.ts';
import type { OriginalOrchardKSource } from './r2_orchard_native_mill_product.ts';
import type { RoomRuntime } from './room.ts';

export const ORCHARD_NATIVE_K='orchard-native-k-custody@1';
type Seat=Readonly<{actorId:string;visit:number}>;
type Duty=Readonly<{frame:number;personId:'r2-orchard-ferryman';revision:1}>;
type Host<S>=Readonly<{
  db:SqliteDb;room:RoomRuntime;installation:string;
  ownLocalCold?:OriginalOrchardOwnColdSelection;
  current(s:S,recovery:boolean):Seat|null;
  detached(actor:string,visit:number):boolean;
  currentFerry(s:S,root:object):Duty|null;
  paidMills(s:S,root:object,j:string):OriginalOrchardKSource|null;
  hold(value:boolean):void;
  /** No write authority. The separately selected packing action supplies
   * only its own exact root and same mounted original actor. */
  packing?:Readonly<{
    ownsRoot(s:S,root:object,request:string,phase:'active'|'recovery'):boolean;
    current(s:S,recovery:boolean):Seat|null;
    ownsDetachedRoot(actor:string,visit:number,root:object,request:string):boolean;
    ownsHistoryRoot?(s:S,root:object,request:string):boolean;
  }>;
}>;
type Row=Readonly<{
  j:string;request:string;west:string;east:string;seed:string;westUnits:string;eastUnits:string;
  frame:number;before:string;after:string;flour:number;
}>;
export type OriginalOrchardKLocalDeposit=Row&Readonly<{
  kind:'original-orchard-k-local-deposit@1';installation:string;roomId:string;actorId:string;visit:number;
}>;
export type OriginalOrchardKLocalRead=Readonly<{deposit:OriginalOrchardKLocalDeposit;current():boolean}>;
type Pending<S>={
  s:S;seat:Seat;request:string;root:object;duty:Duty;origin:OriginalOrchardKSource;load:OriginalOrchardKLoad;
  plan?:Extract<ReturnType<RoomRuntime['stageVisitOriginalOrchardK']>,{ok:true}>;
  next?:Row;committed:boolean;published:boolean;
};
const table='r2_orchard_first_k_custody_v1';
const DDL=`(
  installation TEXT NOT NULL,room TEXT NOT NULL,actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),
  j TEXT NOT NULL,request TEXT NOT NULL,west TEXT NOT NULL,east TEXT NOT NULL CHECK(east<>west),
  seed TEXT NOT NULL,west_units TEXT NOT NULL,east_units TEXT NOT NULL,
  ferry_x INTEGER NOT NULL,ferry_y INTEGER NOT NULL,frame INTEGER NOT NULL CHECK(frame>=0),
  before_hash TEXT NOT NULL,after_hash TEXT NOT NULL CHECK(after_hash<>before_hash),
  flour INTEGER NOT NULL CHECK(flour>=0),
  PRIMARY KEY(installation,actor,visit,j),UNIQUE(installation,actor,request)
) STRICT`;
const [ferryX,ferryY]=ORCHARD_SITES.ferryLedger.at;
const key=(u:unknown):u is string=>typeof u==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(u);
const hash=(u:unknown):u is string=>typeof u==='string'&&/^[a-f0-9]{64}$/.test(u);
const int=(u:unknown,min=0):u is number=>typeof u==='number'&&Number.isSafeInteger(u)&&u>=min;
const equal=(a:Seat|null,b:Seat)=>!!a&&a.actorId===b.actorId&&a.visit===b.visit;
const sameDuty=(a:Duty|null,b:Duty)=>!!a&&a.frame===b.frame&&a.revision===b.revision&&a.personId===b.personId;
const sameRow=(a:Row|null,b:Row)=>a!==null&&a.j===b.j&&a.request===b.request&&a.west===b.west&&a.east===b.east&&
  a.seed===b.seed&&a.westUnits===b.westUnits&&a.eastUnits===b.eastUnits&&a.frame===b.frame&&
  a.before===b.before&&a.after===b.after&&a.flour===b.flour;
const sameOrigin=(a:OriginalOrchardKSource|null,b:OriginalOrchardKSource)=>!!a&&
  a.actorId===b.actorId&&a.visit===b.visit&&a.j===b.j&&a.west===b.west&&a.east===b.east&&a.seed===b.seed&&
  a.westUnits===b.westUnits&&a.eastUnits===b.eastUnits&&a.before===b.before&&a.flour===b.flour&&a.lastFrame===b.lastFrame;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const unknown=()=>deny('orchard-k-custody-outcome-unconfirmed');
const reply=(a:Seat,r:Row)=>Object.freeze({status:'own-orchard-k-receipt' as const,custody:'held-at-k' as const,
  visit:a.visit,request:r.request,j:r.j,desk:Object.freeze([ferryX,ferryY] as const),itemId:163 as const,count:2 as const});

export function bindOriginalOrchardK<S>(host:Host<S>){
  const {db,room,installation}=host,sql=db.connection(),act=()=>dawnCreekTransactionState(sql)==='active',
    idle=()=>dawnCreekTransactionState(sql)==='idle';
  const cold=host.ownLocalCold&&pinOriginalOrchardOwnLocalCold(room,db,installation,host.ownLocalCold);
  let coldReady=cold?.mode!=='reopen';
  const published=new Map<string,Row>(),restored=new Set<string>();
  const admission=()=>!cold||(coldReady&&(act()?cold.businessCurrent('active'):idle()&&cold.businessCurrent('idle')));
  const ownSeat=(a:Seat|null)=>admission()&&(!cold||cold.accepts(a));
  const proved=(r:Row)=>{const p=published.get(r.request);return p!==undefined&&sameRow(r,p);};
  const history=(a:Seat,r:Row)=>restored.has(r.request)
    ?Object.freeze({...reply(a,r),provenance:'own-closed-cut' as const}):reply(a,r);
  const keys=[table,table],names='name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?';
  let schemaPin:string|undefined,busy=false,staged:Pending<S>|undefined,held:Pending<S>|undefined;
  let opening:Readonly<{s:S;seat:Seat;root:object}>|undefined;
  const attempted=new Set<string>(),attemptLimit=256;
  const ownsReadRoot=(s:S,root:object)=>act()&&admission()&&opening?.root===root&&opening.s===s;
  const ownsAttendanceRoot=(root:object)=>act()&&admission()&&opening?.root===root;
  const hasShadow=()=>sql.get('SELECT 1 FROM temp.sqlite_schema WHERE '+names+' LIMIT 1',keys)!==undefined;
  function schemaIdentity(){
    if(hasShadow())return undefined;
    const rows=sql.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+names+
      ' ORDER BY name COLLATE BINARY LIMIT 4',keys);
    if(rows.length!==3||!rows.every(r=>r.tbl_name===table&&int(r.rootpage,1)&&
       (r.name===table?r.type==='table'&&r.sql===`CREATE TABLE ${table}${DDL}`:
        r.type==='index'&&r.sql===null&&(r.name===`sqlite_autoindex_${table}_1`||r.name===`sqlite_autoindex_${table}_2`))))
      return undefined;
    return JSON.stringify(rows.map(r=>[r.name,r.rootpage]));
  }
  function schema(){
    if(!admission()||schemaPin===undefined||schemaIdentity()!==schemaPin)throw Error('Changed original K custody schema');
  }
  function install(){
    if(!act()||hasShadow()||(cold&&!cold.installingCurrent('active')))
      throw Error('No original Orchard installation root');
    sql.exec(`CREATE TABLE main.${table}${DDL}`);
    schemaPin=schemaIdentity();
    if(cold){
      if(schemaPin===undefined||schemaIdentity()!==schemaPin||!cold.installingCurrent('active'))throw Error('Changed original K custody schema');
    }else schema();
  }
  function decode(a:Seat,r:Record<string,unknown>):Row{
    if((cold&&(!cold.accepts(a)||r.installation!==installation||r.actor!==a.actorId||r.j===r.request))||
       r.room!==room.id||r.visit!==a.visit||!key(r.j)||!key(r.request)||!key(r.west)||!key(r.east)||
       r.east===r.west||r.ferry_x!==ferryX||r.ferry_y!==ferryY||!int(r.frame)||!int(r.flour)||
       !hash(r.before_hash)||!hash(r.after_hash)||r.before_hash===r.after_hash||
       typeof r.seed!=='string'||typeof r.west_units!=='string'||typeof r.east_units!=='string')
      throw Error('Unknown original K custody row');
    return {j:r.j,request:r.request,west:r.west,east:r.east,seed:r.seed,westUnits:r.west_units,eastUnits:r.east_units,
      frame:r.frame,before:r.before_hash,after:r.after_hash,flour:r.flour};
  }
  function readJob(a:Seat,j:string){
    schema();
    const r=sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND visit=? AND j=?`,
      [installation,a.actorId,a.visit,j]);
    return r?decode(a,r):null;
  }
  function readRequest(a:Seat,request:string){
    schema();
    const r=sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND request=?`,
      [installation,a.actorId,request]);
    return r?decode(a,r):null;
  }
  /** Read the committed source already in local K custody. The caller
   * neither re-hands it over nor gets a path to an original bag or J. */
  function readForOwnedPacking(s:S,root:object,request:string,phase:'active'|'recovery'):OriginalOrchardKLocalDeposit|null{
    const input=host.packing,recovery=phase==='recovery',rightPhase=()=>recovery?idle():act();
    if(!input||busy||held||!key(request)||!rightPhase()||!input.ownsRoot(s,root,request,phase))return null;
    const a=input.current(s,recovery);
    if(!a||!int(a.visit,2)||!key(a.actorId))return null;
    const row=readRequest(a,request);
    return row&&row.request===request&&(!cold||proved(row))&&ownSeat(a)&&equal(input.current(s,recovery),a)&&
      input.ownsRoot(s,root,request,phase)&&rightPhase()?
      Object.freeze({...row,kind:'original-orchard-k-local-deposit@1' as const,
        installation,roomId:room.id,actorId:a.actorId,visit:a.visit}):null;
  }
  function readForDetachedPacking(actor:string,visit:number,root:object,request:string):OriginalOrchardKLocalDeposit|null{
    const p=host.packing,a=Object.freeze({actorId:actor,visit});
    if(!p||busy||held||!key(actor)||!int(visit,2)||!key(request)||!idle()||
       !p.ownsDetachedRoot(actor,visit,root,request))return null;
    const r=readRequest(a,request);
    return r&&r.request===request&&(!cold||proved(r))&&ownSeat(a)&&p.ownsDetachedRoot(actor,visit,root,request)&&idle()?
      Object.freeze({...r,kind:'original-orchard-k-local-deposit@1' as const,installation,roomId:room.id,actorId:actor,visit}):null;
  }
  /** Read only under the dry-seal service's separately minted idle query
   * root; the existing active/recovery packing contracts are not widened. */
  function readForOwnPackingHistory(s:S,root:object,request:string):OriginalOrchardKLocalRead|null{
    const input=host.packing;
    const local=()=>!busy&&!held&&db.connection()===sql&&idle()&&
      readOriginalNodeSqliteNativeTransactionActive(sql)===false&&input?.ownsHistoryRoot?.(s,root,request)===true;
    if(!input?.ownsHistoryRoot||!key(request)||!local())return null;
    const a=input.current(s,false);
    if(!a||!int(a.visit,2)||!key(a.actorId)||!local())return null;
    const who=Object.freeze({actorId:a.actorId,visit:a.visit}),row=readRequest(who,request);
    if(!row||row.request!==request||!ownSeat(who)||(cold&&!proved(row))||!equal(input.current(s,false),who))return null;
    const current=()=>local()&&sameRow(readRequest(who,request),row)&&sameRow(readJob(who,row.j),row)&&local();
    const deposit=Object.freeze({...row,kind:'original-orchard-k-local-deposit@1' as const,
      installation,roomId:room.id,actorId:who.actorId,visit:who.visit});
    return current()?Object.freeze({deposit,current}):null;
  }
  const digest=(a:Seat)=>orchardMillLedgerHash(sql.get('SELECT inventory_json FROM main.users WHERE id=?',[a.actorId])?.inventory_json);
  function stillOwned(c:Pending<S>,beforeInsert:boolean){
    return act()&&staged===c&&opening?.root===c.root&&opening.s===c.s&&opening.seat===c.seat&&
      equal(host.current(c.s,false),c.seat)&&sameDuty(host.currentFerry(c.s,c.root),c.duty)&&
      sameOrigin(host.paidMills(c.s,c.root,c.origin.j),c.origin)&&
      (!beforeInsert||readJob(c.seat,c.origin.j)===null)&&equal(host.current(c.s,false),c.seat)&&act();
  }
  const bagAuthority=Object.freeze<OriginalOrchardKInventoryOwner>({
    activeLoad(root){
      const c=staged;
      return c?.root===root&&stillOwned(c,true)?c.load:null;
    },
    committed(root,load,bag){
      const c=held;
      if(!c||c.root!==root||c.load!==load||!c.committed||!c.next||!c.plan||!idle())return false;
      const current=readJob(c.seat,c.origin.j),planned=c.plan.bag;
      return planned.before===bag.before&&planned.after===bag.after&&planned.wheatAfter===bag.wheatAfter&&
        planned.flourAfter===bag.flourAfter&&sameRow(current,c.next)&&digest(c.seat)===bag.after&&idle();
    },
  });
  function finish(c:Pending<S>,valid:(a:Seat)=>boolean){
    if(held!==c||!idle()||!valid(c.seat))return unknown();
    const r=readJob(c.seat,c.origin.j),d=digest(c.seat);
    if(c.next&&c.plan&&sameRow(r,c.next)&&d===c.plan.bag.after&&idle()){
      c.committed=true;
      if(!c.published){
        if(!c.plan.publish())return unknown();
        c.published=true;
      }
      if(!idle()||!valid(c.seat)||!ownSeat(c.seat))return unknown();
      if(cold)published.set(c.next.request,Object.freeze({...c.next}));
      held=undefined;
      host.hold(false);
      return reply(c.seat,c.next);
    }
    if(!c.committed&&!c.published&&r===null&&d===c.load.bagBefore&&idle()&&valid(c.seat)){
      held=undefined;
      host.hold(false);
      return deny('original-k-not-handed-over');
    }
    return unknown();
  }
  function handoff(s:S,j:unknown,request:unknown){
    if(held)return unknown();
    if(busy||!idle()||!key(request)||!key(j)||j===request)return deny('original-k-unavailable');
    busy=true;
    let attempt:Pending<S>|undefined;
    try{
      const a=host.current(s,false);
      if(!a||!int(a.visit,2)||!idle()||!ownSeat(a))return deny('no-own-orchard-visit');
      const out=sql.transaction(()=>{
        if(!act()||!equal(host.current(s,false),a))return deny('no-own-orchard-visit');
        const old=readRequest(a,request);
        if(old)return old.j===j&&(!cold||proved(old))?history(a,old):deny('original-k-request-conflict');
        const runKey=JSON.stringify([a.actorId,a.visit,request]);
        if(attempted.has(runKey))return deny('original-k-request-already-attempted');
        if(attempted.size>=attemptLimit)return deny('original-k-attempt-register-unavailable');
        if(readJob(a,j)!==null)return deny('original-k-job-already-handed-over');
        const root=Object.freeze({});
        opening={s,seat:a,root};
        const duty=host.currentFerry(s,root),origin=host.paidMills(s,root,j);
        if(!duty||duty.personId!=='r2-orchard-ferryman'||duty.revision!==1||!int(duty.frame)||
           !origin||!equal(origin,a)||origin.j!==j||origin.lastFrame>=duty.frame)
          return deny('need-original-k-ferryman-and-cargo');
        const storedBag=observePlayerLedger(db,a.actorId),before=digest(a);
        if(storedBag.kind!=='canonical-positive'||!hash(before)||origin.before!==before||
           storedBag.ledger.counts.get(163)!==origin.flour||!int(origin.flour,2)||storedBag.ledger.counts.get(123)!==1)
          return deny('original-k-two-mill-cargo-unconfirmed');
        const load:OriginalOrchardKLoad=Object.freeze({...a,frame:duty.frame,request,
          bagBefore:before,flourBefore:origin.flour,wheatBefore:1});
        const c:Pending<S>={s,seat:a,request,root,duty,origin,load,committed:false,published:false};
        staged=c;
        if(!stillOwned(c,true))return deny('changed-original-k-ferryman-or-cargo');
        attempted.add(runKey);
        attempt=c;
        const plan=room.stageVisitOriginalOrchardK(db,a.actorId,root);
        if(!plan.ok){attempt=undefined;return deny(plan.reason);}
        c.plan=plan;
        const bag=plan.bag;
        if(bag.before!==before||bag.flourAfter!==origin.flour-2||bag.wheatAfter!==1||
           digest(a)!==bag.after||!plan.current()||!stillOwned(c,true))
          throw Error('Unconfirmed original K custody cargo');
        const next:Row={j,request,west:origin.west,east:origin.east,seed:origin.seed,
          westUnits:origin.westUnits,eastUnits:origin.eastUnits,frame:duty.frame,before,after:bag.after,flour:bag.flourAfter};
        c.next=next;
        schema();
        const written=sql.run(`INSERT INTO main.${table}(installation,room,actor,visit,j,request,west,east,seed,
          west_units,east_units,ferry_x,ferry_y,frame,before_hash,after_hash,flour)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[installation,room.id,a.actorId,a.visit,j,request,next.west,
          next.east,next.seed,next.westUnits,next.eastUnits,ferryX,ferryY,next.frame,next.before,next.after,next.flour]);
        if(written.changes!==1||!sameRow(readJob(a,j),next)||!sameRow(readRequest(a,request),next)||
           digest(a)!==bag.after||!plan.current()||!stillOwned(c,false))throw Error('Unconfirmed K custody settlement');
        return reply(a,next);
      });
      staged=undefined;
      opening=undefined;
      if(!attempt)return idle()&&equal(host.current(s,false),a)?out:unknown();
      held=attempt;
      const answer=finish(attempt,b=>equal(host.current(s,false),b));
      if(held)host.hold(true);
      return answer;
    }catch{
      if(attempt){held=attempt;host.hold(true);return unknown();}
      return deny('original-k-unavailable');
    }finally{staged=undefined;opening=undefined;busy=false;}
  }
  function reconcile(s:S,request:unknown){
    const c=held;
    if(!c||busy||request!==c.request)return deny('no-held-original-k-request');
    busy=true;
    try{return finish(c,a=>equal(host.current(s,true),a));}
    catch{return unknown();}finally{busy=false;}
  }
  function readOwn(s:S,request:unknown){
    if(busy||!idle()||!key(request))return deny('original-k-unavailable');
    try{
      const a=host.current(s,held!==undefined);
      if(!a||!ownSeat(a))return deny('no-own-original-k-receipt');
      const r=readRequest(a,request),c=held;
      if(!idle()||!equal(host.current(s,held!==undefined),a))return unknown();
      if(c&&equal(a,c.seat)&&request===c.request){
        if(!r||!c.next||!c.plan||!sameRow(r,c.next)||digest(a)!==c.plan.bag.after)return unknown();
        return Object.freeze({status:'own-orchard-k-cold-only' as const,receipt:reply(a,r)});
      }
      return r?(!cold||proved(r)?history(a,r):unknown()):deny('no-own-original-k-receipt');
    }catch{return unknown();}
  }
  function settleRevoked(actor:string,visit:number){
    const c=held;
    if(!c||busy||c.seat.actorId!==actor||c.seat.visit!==visit)return false;
    busy=true;
    try{finish(c,()=>host.detached(actor,visit));return held===undefined;}
    catch{return false;}finally{busy=false;}
  }
  function closedCustody(shape:string,frame:number){
    if(!cold||schemaIdentity()!==shape)return null;
    const seat={actorId:cold.ownerId,visit:cold.visit};
    const rows=sql.all(`SELECT * FROM main.${table} ORDER BY request COLLATE BINARY LIMIT 257`,[]);
    if(rows.length>256)return null;
    const proof:Row[]=[];
    for(const data of rows){
      const r=Object.freeze(decode(seat,data));
      if(r.frame>frame)return null;
      const units=new Set<string>();
      for(const [raw,count] of [[r.westUnits,2],[r.eastUnits,2],[r.seed,1]] as const){
        const parsed:unknown=JSON.parse(raw);
        if(!Array.isArray(parsed)||JSON.stringify(parsed)!==raw||
           (count===2&&parsed.length!==2))return null;
        for(const grain of count===1?[parsed]:parsed){
          if(!Array.isArray(grain)||grain.length!==5)return null;
          const [issue,ordinal,pickup,plant,visit]=grain as unknown[];
          if(!int(issue,3)||!int(plant,1)||plant>=issue||(ordinal!==1&&ordinal!==2)||!key(pickup)||visit!==seat.visit)
            return null;
          units.add(JSON.stringify([issue,ordinal]));
        }
      }
      if(units.size!==5)return null;
      proof.push(r);
    }
    return Object.freeze(proof);
  }
  const cutFree=()=>!busy&&!opening&&!staged&&!held;
  const privateCold:OriginalOrchardOwnColdSection|undefined=cold===undefined?undefined:Object.freeze({
    captureInOwnerRoot(root:object){
      try{
        const shape=schemaPin;
        if(!shape||!coldReady||!cutFree())return null;
        const cut=cold.cut(root,'capture'),rows=cut&&closedCustody(shape,cut.frame);
        const tries=parseOriginalOrchardColdAttempts([...attempted].sort(),cold.ownerId);
        if(!cut||!rows||!tries||rows.length!==published.size||
           rows.some(r=>!proved(r)||!attempted.has(JSON.stringify([cold.ownerId,cold.visit,r.request])))||
           !cut.same()||JSON.stringify(closedCustody(shape,cut.frame))!==JSON.stringify(rows)||!cut.same())return null;
        return JSON.stringify(['orchard-own-k-custody-cut@1',installation,room.id,cold.ownerId,cold.visit,
          cut.frame,cut.digest,shape,tries,rows]);
      }catch{return null;}
    },
    resumeInOwnerRoot(root:object,image:unknown){
      try{
        const raw=parseOriginalOrchardColdImage(image,10);
        if(cold.mode!=='reopen'||coldReady||schemaPin!==undefined||!cutFree()||attempted.size||
           published.size||restored.size||!raw||raw[0]!=='orchard-own-k-custody-cut@1'||raw[1]!==installation||
           raw[2]!==room.id||raw[3]!==cold.ownerId||raw[4]!==cold.visit||typeof raw[7]!=='string')return false;
        const shape=raw[7],cut=cold.cut(root,'resume'),tries=parseOriginalOrchardColdAttempts(raw[8],cold.ownerId);
        const rows=cut&&closedCustody(shape,cut.frame);
        if(!cut||cut.frame!==raw[5]||cut.digest!==raw[6]||!rows||!tries||JSON.stringify(rows)!==JSON.stringify(raw[9]))return false;
        const numbers=new Set(tries);
        if(rows.some(r=>!numbers.has(JSON.stringify([cold.ownerId,cold.visit,r.request])))||
           !cut.same()||JSON.stringify(closedCustody(shape,cut.frame))!==JSON.stringify(rows)||!cut.same())return false;
        for(const r of rows){published.set(r.request,r);restored.add(r.request);}
        for(const attempt of tries)attempted.add(attempt);
        schemaPin=shape;coldReady=true;
        return true;
      }catch{return false;}
    },
  });
  /** Internal cold seal's read of an already published own deposit. It
   * never opens this K writer or replaces a new live K/seal root. */
  function ownLocalDepositInColdRoot(root:object,operation:'capture'|'resume',request:string):OriginalOrchardKLocalDeposit|null{
    try{
      if(!cold||!coldReady||!cutFree()||!key(request))return null;
      const cut=cold.cut(root,operation),who={actorId:cold.ownerId,visit:cold.visit},shape=schemaPin;
      if(!cut||shape===undefined||schemaIdentity()!==shape||!cut.same())return null;
      // The exact original K rows are readable only in this genuine A
      // cold cut. The ordinary admission/read path stays strictly live.
      const source=sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND request=?`,
        [installation,who.actorId,request]);
      const r=source?decode(who,source):null;
      if(!r||r.frame>cut.frame||r.request!==request||!proved(r)||!cut.same())return null;
      const byJ=sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND visit=? AND j=?`,
        [installation,who.actorId,who.visit,r.j]);
      if(!byJ||!sameRow(decode(who,byJ),r)||schemaIdentity()!==shape||!cut.same())return null;
      return Object.freeze({...r,...who,kind:'original-orchard-k-local-deposit@1' as const,installation,roomId:room.id});
    }catch{return null;}
  }
  return Object.freeze({install,ownsReadRoot,ownsAttendanceRoot,bagAuthority,readForOwnedPacking,readForDetachedPacking,readForOwnPackingHistory,
    ...(privateCold===undefined?{}:{privateCold,ownLocalDepositInColdRoot}),
    actions:Object.freeze({handoff,readOwn,reconcile}),settleRevoked});
}

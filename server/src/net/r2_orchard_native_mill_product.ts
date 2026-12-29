/** Native private first-job writer candidate. No boot path is registered here. */
import { readOriginalNodeSqliteNativeTransactionActive,type SqliteDb } from '../db/driver.sqlite.ts';
import { observePlayerLedger } from '../db/repo.ts';
import { ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import type { OrchardShaftColdPaid, OrchardShaftLoad, OrchardShaftWork } from '../sim/r2_orchard_loaded_shaft.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import type { OrchardOwnedMillWork } from './r2_orchard_mills.ts';
import { orchardMillLedgerHash, parseOriginalOrchardColdAttempts, parseOriginalOrchardColdImage,
  pinOriginalOrchardOwnLocalCold, type OriginalOrchardOwnColdSection, type OriginalOrchardOwnColdSelection,
  type OriginalOrchardOwnColdOperation, type OriginalOrchardInventoryOwner,
  type OriginalOrchardMillBag, type OriginalOrchardMillLoad } from './r2_orchard_mill_inventory_scope.ts';
import type { RoomRuntime } from './room.ts';
import type { OrchardChapterJ, OrchardChapterMills, OrchardChapterRoot } from '../quests/r2_orchard_first_chapter.ts';

type Side='west'|'east';
type Grain=OrchardShaftLoad['units'][number];
type Seat=Readonly<{actorId:string;visit:number}>;
export type OriginalMillingReservation=Seat & Readonly<{
  request:string;bagBefore:string;west:readonly [Grain,Grain];east:readonly [Grain,Grain];seed:Grain;
}>;
type LocalKChapterJ=OriginalMillingReservation&OrchardChapterJ;
type Scale=Readonly<{frame:number;roleRevision:1;keeper:'r2-orchard-laojiang';x:number;y:number}>;
type Outcome='committed'|'rolled-back'|'unknown';
type Shaft=Readonly<{
  privateCold?:OriginalOrchardOwnColdSection;
  stage(root:object,side:Side):OrchardShaftWork|null;
  recheckPrepared(root:object,work:OrchardShaftWork):boolean;
  finish(root:object):Readonly<{status:'shaft-work-published'|'shaft-work-rolled-back'|'shaft-work-committed-unpublished'}>|null;
}>;
type Host<S>=Readonly<{
  db:SqliteDb;room:RoomRuntime;installation:string;
  ownLocalCold?:OriginalOrchardOwnColdSelection;
  current(s:S,recovery:boolean):Seat|null;
  detached(actor:string,visit:number):boolean;
  /** Private projection of the approved actual same-visit J writer, not its public historical reply. */
  currentJ(s:S,root:object,request:string,side:Side):OriginalMillingReservation|null;
  /** Separate native K reader root only, not the ordinary receipt export. */
  ownsKReadRoot?(s:S,root:object):boolean;
  /** The explicitly combined fresh edition reads an active J under the K
   * root and matches its original four-step file. It never authorizes work. */
  localKChapter?:Readonly<{
    currentJ(s:S,root:object,request:string):LocalKChapterJ|null;
    ownsCompleted(s:S,root:object,j:LocalKChapterJ,mills:OrchardChapterMills):boolean;
  }>;
  ownsChapterReadRoot?(s:S,root:OrchardChapterRoot,a?:Seat):boolean;
  ownsChapterLoadRoot?(s:S,root:OrchardChapterRoot,a:Seat):boolean;
  chapterJ?(s:S,root:OrchardChapterRoot,request:string):OriginalMillingReservation&Readonly<{frame:number;releaseFrame:number|null;stock:OrchardChapterMills['jStock']}>|null;
  /** Actual same-frame, same-root native incumbent and original #509/#516 at this side. */
  currentScale(s:S,root:object,side:Side):Scale|null;
  /** A distinct held business state; never put it into the fluid restoration flag. */
  hold(value:boolean):void;
}>;
type Row=Readonly<{
  request:string;j:string;visit:number;side:Side;units:string;seed:string;before:string;after:string;
  wheat:number;flour:number;frame:number;x:number;y:number;work:string;
}>;
type Plan=Extract<ReturnType<RoomRuntime['stageVisitOriginalOrchardMill']>,{ok:true}>;
type Job<S>=Readonly<{s:S;seat:Seat;j:OriginalMillingReservation;root:object;request:string;
  side:Side;scale:Scale;load:OrchardShaftLoad}>;
type Held<S>={job:Job<S>;work?:OrchardShaftWork;input?:OriginalOrchardMillLoad;plan?:Plan;row?:Row;
  outcome:Outcome;shaftPublished:boolean;bagPublished:boolean};
const table='r2_orchard_first_mill_scale_receipt_v1';
const body=`(
  installation TEXT NOT NULL,room TEXT NOT NULL,actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),
  j TEXT NOT NULL,request TEXT NOT NULL,side TEXT NOT NULL CHECK(side IN ('west','east')),
  units TEXT NOT NULL,seed TEXT NOT NULL,before_hash TEXT NOT NULL,after_hash TEXT NOT NULL CHECK(after_hash<>before_hash),
  wheat INTEGER NOT NULL CHECK(wheat>=1),flour INTEGER NOT NULL CHECK(flour>=1),frame INTEGER NOT NULL CHECK(frame>=0),
  scale_x INTEGER NOT NULL,scale_y INTEGER NOT NULL,work TEXT NOT NULL,
  PRIMARY KEY(installation,actor,visit,j,side),UNIQUE(installation,actor,request)
) STRICT`;
const valid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const int=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const unconfirmed=()=>deny('orchard-mill-outcome-unconfirmed');
const equal=(a:Seat|null,b:Seat)=>!!a&&a.actorId===b.actorId&&a.visit===b.visit;
const grain=(g:Grain)=>[g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit] as const;
const unitData=(a:readonly Grain[])=>JSON.stringify(a.map(grain));
const seedData=(s:Grain)=>JSON.stringify(grain(s));
const signedJ=(r:OriginalMillingReservation)=>JSON.stringify([r.actorId,r.visit,r.request,r.bagBefore,
  unitData(r.west),unitData(r.east),seedData(r.seed)]);
export type OriginalOrchardKSource=Readonly<Seat & {
  j:string;west:string;east:string;seed:string;westUnits:string;eastUnits:string;
  before:string;flour:number;lastFrame:number;
}>;
export const ORCHARD_NATIVE_FIRST_MILL='orchard-native-first-mill@1';
const scale=Object.freeze({west:ORCHARD_SITES.westScale.at,east:ORCHARD_SITES.eastScale.at});
const sideOf=(s:unknown):s is Side=>s==='west'||s==='east';
const sameScale=(a:Scale|null,b:Scale)=>!!a&&a.keeper===b.keeper&&a.frame===b.frame&&
  a.x===b.x&&a.y===b.y&&a.roleRevision===b.roleRevision;
const sameRow=(a:Row|null,b:Row)=>a!==null&&a.request===b.request&&a.j===b.j&&a.visit===b.visit&&a.side===b.side&&
  a.units===b.units&&a.seed===b.seed&&a.before===b.before&&a.after===b.after&&a.wheat===b.wheat&&a.flour===b.flour&&
  a.frame===b.frame&&a.x===b.x&&a.y===b.y&&a.work===b.work;
const packWork=(w:OrchardShaftWork)=>JSON.stringify([w.side,w.frame,w.waterMoved,w.drop,w.hydraulicWork,w.grainWork,
  w.bearingLoss,w.dissipated,w.shaftFrom,w.shaftTo,w.sector,w.revolution,w.fed]);
function completeWorkRecord(raw:string,side:Side,frame:number){
  const w:unknown=JSON.parse(raw);
  if(!Array.isArray(w)||w.length!==13)return false;
  const [which,at,water,head,energy,grainWork,bearingLoss,dissipated,from,to,sector,revolution,fed]=w as unknown[];
  return which===side&&at===frame&&int(water,1)&&head===1&&energy===water&&int(grainWork,1)&&int(bearingLoss,1)&&
    int(dissipated)&&grainWork+bearingLoss+dissipated===energy&&int(from)&&int(to)&&to===from+16&&
    sector===to%16&&revolution===true&&fed===2&&JSON.stringify(w)===raw;
}
const reply=(r:Row)=>Object.freeze({status:'own-orchard-mill-scale-receipt' as const,side:r.side,j:r.j,request:r.request,
  visit:r.visit,frame:r.frame,scale:Object.freeze([r.x,r.y] as const),itemId:163 as const,produced:1 as const});

export function bindNativeOrchardMillProduct<S>(host:Host<S>){
  const {db,room,installation}=host,sql=db.connection();
  const act=()=>dawnCreekTransactionState(sql)==='active',idle=()=>dawnCreekTransactionState(sql)==='idle';
  const cold=host.ownLocalCold&&pinOriginalOrchardOwnLocalCold(room,db,installation,host.ownLocalCold);
  let coldReady=cold?.mode!=='reopen';
  const purchased=new Map<string,Row>(),restored=new Set<string>();
  let shaftCut:Readonly<{root:object;operation:OriginalOrchardOwnColdOperation;
    paid:readonly OrchardShaftColdPaid[];current():boolean}>|undefined;
  const admission=()=>!cold||(coldReady&&(act()?cold.businessCurrent('active'):idle()&&cold.businessCurrent('idle')));
  const ownSeat=(a:Seat|null)=>admission()&&(!cold||cold.accepts(a));
  const keys=[table,table];
  const relevant='name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?';
  let pin:string|undefined,drive:Shaft|undefined,active:Held<S>|undefined,held:Held<S>|undefined,busy=false;
  // Only live on the synchronous publication stack. The captured session
  // identifies the staged operator. The current verified connection (or
  // permanent-revocation cleanup) must authorize this exact held visit.
  let publishing:Readonly<{attempt:Held<S>;valid:(seat:Seat)=>boolean}>|undefined;
  let opening:Readonly<{root:object;s:S;seat:Seat;side:Side}>|undefined;
  // The private installation cannot reopen on another writer. Keep the
  // first native attempt of each request terminal in this installation,
  // even when rollback leaves no paid scale row. Never evict and reuse.
  const attempted=new Set<string>();
  const attemptKey=(a:Seat,request:string)=>JSON.stringify([a.actorId,a.visit,request]);
  const attemptLimit=256;
  const ownsDispatchRoot=(root:object,s:S,side:Side)=>act()&&admission()&&opening?.root===root&&opening.s===s&&opening.side===side;
  const ownsAttendanceRoot=(root:object,side:Side)=>act()&&admission()&&opening?.root===root&&opening.side===side;
  const shadow=()=>sql.get('SELECT 1 FROM temp.sqlite_schema WHERE '+relevant+' LIMIT 1',keys)!==undefined;
  function identity(){
    if(shadow())return undefined;
    const rows=sql.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+relevant+
      ' ORDER BY name COLLATE BINARY LIMIT 4',keys);
    if(rows.length!==3||!rows.every(r=>r.tbl_name===table&&int(r.rootpage,1)&&
       (r.name===table?r.type==='table'&&r.sql===`CREATE TABLE ${table}${body}`:
        (r.name===`sqlite_autoindex_${table}_1`||r.name===`sqlite_autoindex_${table}_2`)&&r.type==='index'&&r.sql===null)))
      return undefined;
    return JSON.stringify(rows.map(r=>[r.name,r.rootpage]));
  }
  function schema(){
    if(!admission()||pin===undefined||identity()!==pin)throw Error('Original Orchard mill journal changed');
  }
  function install(){
    if(!act()||shadow()||(cold&&!cold.installingCurrent('active')))
      throw Error('No original Orchard installation root');
    sql.exec(`CREATE TABLE main.${table}${body}`);
    pin=identity();
    if(cold){
      if(pin===undefined||identity()!==pin||!cold.installingCurrent('active'))throw Error('Original Orchard mill journal changed');
    }else schema();
  }
  function attachDrive(native:Shaft){
    const selected=cold?.mode==='reopen'&&!coldReady;
    if(drive||!idle()||(selected?(!native.privateCold||cold?.current('idle')!==true):pin===undefined)||
        (cold!==undefined&&native.privateCold===undefined))throw Error('No verified original mill drive attachment');
    drive=native;
  }
  function row(a:Seat,request:string):Row|null{
    schema();
    const r=sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND request=?`,
      [installation,a.actorId,request]);
    return r?decodeRow(a,r,request):null;
  }
  function decodeRow(a:Seat,r:Record<string,unknown>,request:string):Row {
    if((cold&&(!cold.accepts(a)||r.installation!==installation||r.actor!==a.actorId||!valid(request)||r.j===request))||
       r.room!==room.id||r.visit!==a.visit||r.request!==request||!valid(r.j)||!sideOf(r.side)||!hash(r.before_hash)||
       !hash(r.after_hash)||r.before_hash===r.after_hash||!int(r.wheat,1)||!int(r.flour,1)||!int(r.frame)||
       r.scale_x!==scale[r.side][0]||r.scale_y!==scale[r.side][1]||typeof r.units!=='string'||
       typeof r.seed!=='string'||typeof r.work!=='string'||!completeWorkRecord(r.work,r.side,r.frame))
      throw Error('Unconfirmed original mill scale receipt');
    return {request,j:r.j,visit:a.visit,side:r.side,units:r.units,seed:r.seed,before:r.before_hash,after:r.after_hash,
      wheat:r.wheat,flour:r.flour,frame:r.frame,x:r.scale_x,y:r.scale_y,work:r.work};
  }
  function previous(a:Seat,request:string,side:Side){
    schema();
    const found=sql.get(`SELECT request FROM main.${table} WHERE installation=? AND actor=? AND visit=? AND j=? AND side=?`,
      [installation,a.actorId,a.visit,request,side])?.request;
    if(found!==undefined&&!valid(found))throw Error('Changed original mill request');
    const existing=found===undefined?null:row(a,found);
    if(cold&&existing&&!proved(existing))throw Error('Original paid side is not confirmed');
    return existing;
  }
  const proved=(r:Row)=>{const q=purchased.get(r.request);return q!==undefined&&sameRow(r,q);};
  const history=(r:Row)=>restored.has(r.request)
    ?Object.freeze({...reply(r),provenance:'own-closed-cut' as const}):reply(r);
  const digest=(actor:string)=>orchardMillLedgerHash(sql.get('SELECT inventory_json FROM main.users WHERE id=?',[actor])?.inventory_json);
  function originalJob(c:Held<S>){
    const {s,seat,root,scale:expected,j,side}=c.job;
    const booking=host.currentJ(s,root,j.request,side);
    return ownsDispatchRoot(root,s,side)&&active===c&&equal(host.current(s,false),seat)&&booking!==null&&signedJ(booking)===signedJ(j)&&
      sameScale(host.currentScale(s,root,side),expected)&&equal(host.current(s,false),seat)&&act();
  }
  const raceAuthority=Object.freeze<OrchardOwnedMillWork<S>>({
    version:'orchard-loaded-shaft@1',
    ...(cold===undefined?{}:{privateCold:Object.freeze({
      mode:cold.mode,ownerId:cold.ownerId,visit:cold.visit,
      paid(root:object,operation:OriginalOrchardOwnColdOperation){
        const c=shaftCut;
        return c?.root===root&&c.operation===operation&&c.current()?c.paid:null;
      },
    })}),
    activeLoad(root,side){
      const c=active;
      return c?.job.root===root&&c.job.side===side&&originalJob(c)?{session:c.job.s,load:c.job.load}:null;
    },
    settledOriginalOperator(root,s,load){
      const c=held,p=publishing;
      if(!c||p?.attempt!==c||c.outcome!=='committed'||c.job.root!==root||c.job.s!==s||c.job.load!==load||
         !idle()||!p.valid(c.job.seat)||!c.plan?.current()||!idle())return null;
      return c.job.seat;
    },
    ownedOutcome(root,load,work){
      const c=held;
      return c?.job.root===root&&c.job.load===load&&c.work===work&&idle()?c.outcome:'unknown';
    },
  });
  const bagAuthority=Object.freeze<OriginalOrchardInventoryOwner>({
    activeLoad(root){
      const c=active;
      return c?.job.root===root&&c.input&&originalJob(c)?c.input:null;
    },
    recheckPrepared(root,work){
      const c=active;
      return c?.job.root===root&&c.work===work&&!!c.work&&originalJob(c)&&drive?.recheckPrepared(root,c.work)===true;
    },
    committed(root,load,bag){
      const c=held,r=c?.row;
      return !!c&&!!r&&c.job.root===root&&c.input===load&&c.outcome==='committed'&&idle()&&
        r.before===bag.before&&r.after===bag.after&&r.wheat===bag.wheatAfter&&r.flour===bag.flourAfter&&
        sameRow(row(c.job.seat,r.request),r)&&digest(rActor(c))===r.after&&idle();
    },
  });
  const rActor=(c:Held<S>)=>c.job.seat.actorId;

  function finish(c:Held<S>,valid:(a:Seat)=>boolean){
    if(held!==c||!idle()||!valid(c.job.seat))return unconfirmed();
    const {root,seat,request}=c.job,observed=row(seat,request);
    if(c.row&&sameRow(observed,c.row)&&digest(seat.actorId)===c.row.after){
      c.outcome='committed';
      if(!c.shaftPublished){
        if(publishing||!valid(seat)||!c.plan?.current()||!idle())return unconfirmed();
        publishing={attempt:c,valid};
        try{
          if(drive?.finish(root)?.status!=='shaft-work-published')return unconfirmed();
          c.shaftPublished=true;
        }finally{publishing=undefined;}
      }
      if(!c.bagPublished){
        if(!idle()||!valid(seat)||!c.plan?.publish())return unconfirmed();
        c.bagPublished=true;
      }
      if(!idle()||!valid(seat)||!ownSeat(seat))return unconfirmed();
      if(cold)purchased.set(c.row.request,Object.freeze({...c.row}));
      held=undefined;
      host.hold(false);
      return reply(c.row);
    }
    // The original plan never publishes before confirmation. A definite absent
    // row with the exact old cold preimage means rollback, not another pulse.
    const before=c.input?.bagBefore??c.job.j.bagBefore;
    if(!observed&&digest(seat.actorId)===before&&c.outcome!=='committed'&&!c.shaftPublished){
      c.outcome='rolled-back';
      if(c.work&&drive?.finish(root)?.status!=='shaft-work-rolled-back')return unconfirmed();
      held=undefined;
      host.hold(false);
      return deny('orchard-original-mill-not-completed');
    }
    return unconfirmed();
  }

  type OriginalSecond=Readonly<Seat&{firstRequest:string;frame:number;nativeDuringDebit():boolean}>;
  const freshlyPublishedSecondScales=new WeakSet<object>();
  function grindCore(s:S,jRequest:unknown,request:unknown,side:unknown,second?:OriginalSecond){
    if(held)return unconfirmed();
    const shaft=drive;
    if(!shaft||busy||!idle()||!valid(jRequest)||!valid(request)||jRequest===request||!sideOf(side))
      return deny('orchard-original-mill-unavailable');
    busy=true;
    let attempt:Held<S>|undefined;
    try{
      const a=host.current(s,false);
      if(!a||!int(a.visit,2)||!idle()||!ownSeat(a))return deny('no-own-orchard-visit');
      const result=sql.transaction(()=>{
        if(!act()||!equal(host.current(s,false),a))return deny('no-own-orchard-visit');
        if(second&&!equal(a,second))return deny('not-current-original-second-mill');
        const prior=row(a,request);
        if(prior)return !second&&prior.j===jRequest&&prior.side===side&&(!cold||proved(prior))?
          history(prior):deny('mill-request-conflict');
        const identity=attemptKey(a,request);
        if(attempted.has(identity))return deny('original-mill-request-already-attempted');
        if(attempted.size>=attemptLimit)return deny('original-mill-attempt-register-unavailable');
        if(previous(a,jRequest,side))return deny('original-side-already-processed');
        const root=Object.freeze({});
        opening={root,s,seat:a,side};
        const j=host.currentJ(s,root,jRequest,side),site=host.currentScale(s,root,side);
        if(!j||!equal(j,a)||j.request!==jRequest||!hash(j.bagBefore)||!site||!int(site.frame)||
           site.keeper!=='r2-orchard-laojiang'||site.roleRevision!==1||
           site.x!==scale[side][0]||site.y!==scale[side][1])return deny('need-own-original-j-grains-and-mill-keeper');
        const opposite=side==='west'?'east':'west';
        const earlier=previous(a,jRequest,opposite),before=earlier?.after??j.bagBefore;
        if(second&&(!earlier||earlier.request!==second.firstRequest||earlier.wheat!==3||site.frame!==second.frame))
          return deny('need-confirmed-first-original-mill');
        if(earlier&&(earlier.units!==unitData(j[opposite])||earlier.seed!==seedData(j.seed)||earlier.before!==j.bagBefore||
           earlier.wheat!==3||earlier.frame>=site.frame))return deny('changed-other-original-mill');
        const storedBag=observePlayerLedger(db,a.actorId);
        const wheat=earlier?3:5;
        if(storedBag.kind!=='canonical-positive'||digest(a.actorId)!==before||storedBag.ledger.counts.get(123)!==wheat)
          return deny('original-j-grain-stock-unconfirmed');
        if(second&&!second.nativeDuringDebit())return deny('changed-current-personal-mill-foot');
        const load:OrchardShaftLoad=Object.freeze({...a,side,reservationRequest:j.request,
          units:Object.freeze([j[side][0],j[side][1]] as const)});
        const job:Job<S>={s,seat:a,j,root,request,side,scale:site,load};
        const c:Held<S>={job,outcome:'unknown',shaftPublished:false,bagPublished:false};
        attempted.add(identity);
        active=attempt=c;
        const w=shaft.stage(root,side);
        if(!w)return deny('no-original-loaded-water-stroke');
        c.work=w;
        // Record the original preimage for a known nonproductive stroke too.
        c.input=Object.freeze({...a,side,frame:site.frame,request,work:w,wheatBefore:wheat,bagBefore:before,
          units:load.units,keptSeed:j.seed});
        if(!w.revolution||!shaft.recheckPrepared(root,w)||!originalJob(c))
          return deny('original-mill-load-did-not-complete');
        const plan=room.stageVisitOriginalOrchardMill(db,a.actorId,root);
        if(!plan.ok)return deny(plan.reason);
        c.plan=plan;
        if(!plan.millBag||plan.consumed.length!==1||plan.consumed[0]?.itemId!==123||
          plan.consumed[0].quantity!==2||plan.produced!==1||plan.millBag.before!==before||
          plan.millBag.wheatAfter!==wheat-2||plan.millBag.flourAfter!==(storedBag.ledger.counts.get(163)??0)+1||
          digest(a.actorId)!==plan.millBag.after||!plan.current()||!originalJob(c)||!shaft.recheckPrepared(root,w))
          throw Error('Unconfirmed original flour transfer');
        const r:Row={request,j:jRequest,visit:a.visit,side,units:unitData(load.units),seed:seedData(j.seed),
          before,after:plan.millBag.after,wheat:plan.millBag.wheatAfter,flour:plan.millBag.flourAfter,
          frame:site.frame,x:site.x,y:site.y,work:packWork(w)};
        c.row=r;
        schema();
        if(sql.run(`INSERT INTO main.${table}(installation,room,actor,visit,j,request,side,units,seed,
          before_hash,after_hash,wheat,flour,frame,scale_x,scale_y,work) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [installation,room.id,a.actorId,a.visit,jRequest,request,side,r.units,r.seed,r.before,r.after,r.wheat,r.flour,
            r.frame,r.x,r.y,r.work]).changes!==1||!sameRow(row(a,request),r)||digest(a.actorId)!==r.after||
           !originalJob(c)||!plan.current()||!shaft.recheckPrepared(root,w)||!act()||
           (second&&!second.nativeDuringDebit()))throw Error('Unconfirmed original scale settlement');
        return reply(r);
      });
      active=undefined;
      opening=undefined;
      const c=attempt;
      if(!c?.work)return idle()&&equal(host.current(s,false),a)?result:unconfirmed();
      held=c;
      // One synchronous publication attempt before entering the durable recovery pause.
      const done=finish(c,b=>equal(host.current(s,false),b));
      if(held)host.hold(true);
      if(second&&done.status==='own-orchard-mill-scale-receipt'&&c.input?.wheatBefore===3&&c.row?.wheat===1&&
          c.row.request===request&&c.row.j===jRequest&&c.row.side===side&&c.row.frame===second.frame)
        freshlyPublishedSecondScales.add(done);
      return done;
    }catch{
      if(attempt?.work){held=attempt;host.hold(true);return unconfirmed();}
      return deny('orchard-original-mill-unavailable');
    }finally{active=undefined;opening=undefined;busy=false;}
  }
  function reconcile(s:S,request:unknown){
    const c=held;
    if(!c||busy||c.job.request!==request)return deny('no-held-original-mill');
    busy=true;
    try{return finish(c,a=>equal(host.current(s,true),a));}
    catch{return unconfirmed();}finally{busy=false;}
  }
  function readOwn(s:S,request:unknown){
    if(busy||!idle()||!valid(request))return deny('orchard-original-mill-unavailable');
    try {
      const a=host.current(s,held!==undefined),r=a&&row(a,request);
      if(!a||!r||!idle()||!ownSeat(a)||!equal(host.current(s,held!==undefined),a))
        return deny('no-own-original-mill-receipt');
      if(held?.job.request===r.request&&equal(a,held.job.seat)){
        if(!held.row||!sameRow(r,held.row)||digest(a.actorId)!==r.after)return unconfirmed();
        return Object.freeze({status:'own-orchard-mill-cold-only' as const,receipt:reply(r)});
      }
      return !cold||proved(r)?history(r):unconfirmed();
    }catch{return unconfirmed();}
  }
  /** Only the actual selected personal-chapter caller couples a new second
   * scale to its separate own chapter read/write. Existing native receipts
   * and reconciliations never mint a second 'fresh' outcome. */
  function workSecondForPersonalChapter(s:S,expected:Readonly<Seat&{j:string;wheel:Side;frame:number;
        nativeDuringDebit():boolean}>,request:string){
    const refuse=(reason:string)=>Object.freeze({scale:deny(reason),freshSecond:false as const});
    let began=false;
    try{
      if(!host.ownsChapterReadRoot||held||busy||!idle()||!valid(request)||!valid(expected.j)||
         request===expected.j||!sideOf(expected.wheel)||!int(expected.frame))return refuse('need-current-personal-mill');
      const a=host.current(s,false);
      if(!a||!equal(a,expected)||!idle()||row(a,request)||previous(a,expected.j,expected.wheel))
        return refuse('read-original-mill-before-another-request');
      const first=previous(a,expected.j,expected.wheel==='west'?'east':'west');
      if(!first||first.wheat!==3||first.frame>=expected.frame||!idle()||!equal(host.current(s,false),a))
        return refuse('need-confirmed-first-original-mill');
      began=true;
      const scale=grindCore(s,expected.j,request,expected.wheel,Object.freeze({
        actorId:a.actorId,visit:a.visit,firstRequest:first.request,frame:expected.frame,nativeDuringDebit:expected.nativeDuringDebit,
      }));
      return Object.freeze({scale,freshSecond:freshlyPublishedSecondScales.has(scale)});
    }catch{return refuse(began?'orchard-mill-outcome-unconfirmed':'read-original-mill-before-another-request');}
  }
  /** Private K root may prove exact origin and the unique two paid side
   * chain. The K writer separately proves its own bag and original desk. */
  function readForOwnedK(s:S,root:object,jRequest:string):OriginalOrchardKSource|null{
    if(held||busy||!act()||!valid(jRequest)||host.ownsKReadRoot?.(s,root)!==true)return null;
    const a=host.current(s,false);
    if(!a||!ownSeat(a)||(cold&&!host.localKChapter))return null;
    const local=host.localKChapter;
    const trueActive=()=>db.connection()===sql&&readOriginalNodeSqliteNativeTransactionActive(sql)===true;
    if(local&&!trueActive())return null;
    const chapterJ=local?.currentJ(s,root,jRequest);
    const j=local?chapterJ:host.currentJ(s,root,jRequest,'west');
    if(!j||!equal(j,a)||j.request!==jRequest)return null;
    const paid=ownPaidPair(a,j);
    if(!paid)return null;
    if(local){
      if(!chapterJ||chapterJ.releaseFrame!==null||!int(chapterJ.frame)||paid.first.frame<chapterJ.frame)return null;
      const westWork=(JSON.parse(paid.west.work) as unknown[])[4],eastWork=(JSON.parse(paid.east.work) as unknown[])[4];
      if(!int(westWork,1)||!int(eastWork,1))return null;
      const evidence:OrchardChapterMills=Object.freeze({...a,j:jRequest,
        west:paid.west.request,east:paid.east.request,westFrame:paid.west.frame,eastFrame:paid.east.frame,
        westWork,eastWork,jFrame:chapterJ.frame,jBefore:chapterJ.bagBefore,jStock:chapterJ.stock});
      if(!local.ownsCompleted(s,root,chapterJ,evidence))return null;
      const current=local.currentJ(s,root,jRequest);
      if(!current||current.releaseFrame!==null||current.frame!==chapterJ.frame||
         current.firstPickupRequest!==chapterJ.firstPickupRequest||signedJ(current)!==signedJ(chapterJ)||
         JSON.stringify(current.stock)!==JSON.stringify(chapterJ.stock))return null;
    }
    if(!equal(host.current(s,false),a)||host.ownsKReadRoot?.(s,root)!==true||!act()||(local&&!trueActive()))return null;
    const {west,east,seed,last}=paid;
    return Object.freeze({...a,j:jRequest,west:west.request,east:east.request,seed,
      westUnits:west.units,eastUnits:east.units,before:last.after,flour:last.flour,lastFrame:last.frame});
  }
  function ownPaidPair(a:Seat,j:OriginalMillingReservation){
    const west=previous(a,j.request,'west'),east=previous(a,j.request,'east'),seed=seedData(j.seed);
    if(!west||!east||west.request===east.request||west.units!==unitData(j.west)||east.units!==unitData(j.east)||
       west.seed!==seed||east.seed!==seed)return null;
    const pair=west.before===j.bagBefore&&west.after===east.before?[west,east] as const:
      east.before===j.bagBefore&&east.after===west.before?[east,west] as const:null;
    if(!pair||pair[0].wheat!==3||pair[1].wheat!==1||pair[0].flour<1||pair[1].flour!==pair[0].flour+1||
       pair[1].frame<=pair[0].frame||pair[1].after===j.bagBefore)return null;
    return {west,east,seed,first:pair[0],last:pair[1]};
  }
  function unpaidForChapter(s:S,root:OrchardChapterRoot,a:Seat,request:string){
    const current=()=>!held&&!busy&&act()&&host.ownsChapterLoadRoot?.(s,root,a)===true&&
      ownSeat(a)&&equal(host.current(s,false),a)&&act();
    return valid(request)&&current()&&!previous(a,request,'west')&&!previous(a,request,'east')&&current();
  }
  /** Same original committed scales only. Do not consult K or claim that the
   * flour or seed is still in the player's bag. No asset writer is exposed. */
  function readForChapter(s:S,root:OrchardChapterRoot,request:string):OrchardChapterMills|null{
    if(held||busy||!act()||!valid(request)||host.ownsChapterReadRoot?.(s,root)!==true)return null;
    const a=host.current(s,false),j=host.chapterJ?.(s,root,request);
    if(!a||!ownSeat(a)||!j||!equal(j,a)||j.request!==request||host.ownsChapterReadRoot?.(s,root,a)!==true)return null;
    const proof=ownPaidPair(a,j);
    if(!proof||proof.first.frame<j.frame||(j.releaseFrame!==null&&proof.last.frame>j.releaseFrame))return null;
    const westWork=(JSON.parse(proof.west.work) as unknown[])[4],eastWork=(JSON.parse(proof.east.work) as unknown[])[4];
    return int(westWork,1)&&int(eastWork,1)&&equal(host.current(s,false),a)&&act()&&
      host.ownsChapterReadRoot?.(s,root,a)===true?Object.freeze({...a,j:request,
        west:proof.west.request,east:proof.east.request,westFrame:proof.west.frame,eastFrame:proof.east.frame,
        westWork,eastWork,jFrame:j.frame,jBefore:j.bagBefore,jStock:j.stock}):null;
  }
  function settleRevoked(actor:string,visit:number){
    const c=held;
    if(!c||busy||c.job.seat.actorId!==actor||c.job.seat.visit!==visit)return false;
    busy=true;
    try{finish(c,()=>host.detached(actor,visit));return held===undefined;}
    catch{return false;}finally{busy=false;}
  }
  function closedPaid(readyPin:string,at:number){
    if(!cold||identity()!==readyPin)return null;
    const actor={actorId:cold.ownerId,visit:cold.visit};
    const found=sql.all(`SELECT * FROM main.${table} ORDER BY frame,request COLLATE BINARY LIMIT 257`,[]);
    if(found.length>256)return null;
    const rows:Row[]=[],mechanics:OrchardShaftColdPaid[]=[],stock=new Map<string,Row[]>();
    for(const data of found){
      if(!valid(data.request))return null;
      const row=Object.freeze(decodeRow(actor,data,data.request));
      if(row.frame>at)return null;
      const list=stock.get(row.j)??[],first=list[0];
      if(!first?row.wheat!==3:list.length!==1||row.wheat!==1||row.side===first.side||
          row.before!==first.after||row.after===first.before||row.frame<=first.frame||
          row.seed!==first.seed||row.flour!==first.flour+1)return null;
      list.push(row);stock.set(row.j,list);rows.push(row);
      const work=JSON.parse(row.work) as unknown[],from=work[8],to=work[9];
      if(!int(from)||!int(to))return null;
      mechanics.push(Object.freeze({side:row.side,j:row.j,frame:row.frame,units:row.units,from,to}));
    }
    return {rows:Object.freeze(rows),mechanics:Object.freeze(mechanics)};
  }
  const cutFree=()=>!busy&&!active&&!held&&!opening&&!publishing&&!shaftCut;
  const privateCold:OriginalOrchardOwnColdSection|undefined=cold===undefined?undefined:Object.freeze({
    captureInOwnerRoot(root:object){
      try{
        const native=drive?.privateCold,shape=pin;
        if(!native||!shape||!coldReady||!cutFree())return null;
        const cut=cold.cut(root,'capture'),selected=cut&&closedPaid(shape,cut.frame);
        const list=parseOriginalOrchardColdAttempts([...attempted].sort(),cold.ownerId);
        if(!cut||!selected||!list||selected.rows.length!==purchased.size||
           selected.rows.some(r=>!proved(r)||!attempted.has(attemptKey({actorId:cold.ownerId,visit:cold.visit},r.request))))return null;
        const current=()=>cut.same()&&identity()===shape&&!busy&&!held&&coldReady;
        const marker={root,operation:'capture' as const,paid:selected.mechanics,current};
        shaftCut=marker;
        try{
          const shaft=native.captureInOwnerRoot(root);
          if(shaft===null||!current())return null;
          const after=closedPaid(shape,cut.frame);
          return after&&JSON.stringify(after.rows)===JSON.stringify(selected.rows)&&current()?
            JSON.stringify(['orchard-own-mill-cut@1',installation,room.id,cold.ownerId,cold.visit,cut.frame,
              cut.digest,shape,list,selected.rows,shaft]):null;
        }finally{if(shaftCut===marker)shaftCut=undefined;}
      }catch{return null;}
    },
    resumeInOwnerRoot(root:object,image:unknown){
      try{
        const native=drive?.privateCold,raw=parseOriginalOrchardColdImage(image,11);
        if(!native||cold.mode!=='reopen'||coldReady||pin!==undefined||!cutFree()||attempted.size||
           purchased.size||restored.size||!raw||raw[0]!=='orchard-own-mill-cut@1'||raw[1]!==installation||
           raw[2]!==room.id||raw[3]!==cold.ownerId||raw[4]!==cold.visit||typeof raw[7]!=='string'||
           typeof raw[10]!=='string')return false;
        const shape=raw[7],cut=cold.cut(root,'resume'),list=parseOriginalOrchardColdAttempts(raw[8],cold.ownerId);
        const paid=cut&&closedPaid(shape,cut.frame),actor={actorId:cold.ownerId,visit:cold.visit};
        if(!cut||cut.frame!==raw[5]||cut.digest!==raw[6]||!list||!paid||
           JSON.stringify(paid.rows)!==JSON.stringify(raw[9]))return false;
        const attempts=new Set(list);
        if(paid.rows.some(r=>!attempts.has(attemptKey(actor,r.request))))return false;
        const current=()=>cut.same()&&identity()===shape&&!busy&&!held&&!coldReady&&pin===undefined;
        const marker={root,operation:'resume' as const,paid:paid.mechanics,current};
        shaftCut=marker;
        try{
          if(!current()||!native.resumeInOwnerRoot(root,raw[10])||!current())return false;
          const after=closedPaid(shape,cut.frame);
          if(!after||JSON.stringify(after.rows)!==JSON.stringify(paid.rows)||!current())return false;
          for(const request of list)attempted.add(request);
          for(const r of paid.rows){purchased.set(r.request,r);restored.add(r.request);}
          pin=shape;coldReady=true;
          return true;
        }finally{if(shaftCut===marker)shaftCut=undefined;}
      }catch{return false;}
    },
  });
  return Object.freeze({install,attachDrive,ownsDispatchRoot,ownsAttendanceRoot,raceAuthority,bagAuthority,
    ...(privateCold===undefined?{}:{privateCold}),
    grind:(s:S,jRequest:unknown,request:unknown,side:unknown)=>grindCore(s,jRequest,request,side),
    reconcile,readOwn,readForOwnedK,readForChapter,unpaidForChapter,workSecondForPersonalChapter,settleRevoked,pending:()=>held!==undefined});
}

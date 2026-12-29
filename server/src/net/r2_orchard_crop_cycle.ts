/** One fresh Orchard installation. The SQL journal owns each transition.
 * Live references identify the exact plant and the exact two-grain drop. */
import type { SqliteDb } from '../db/driver.sqlite.ts';
import { createHash } from 'node:crypto';
import { CROP_MATURE_DAYS } from '../systems/wiring.ts';
import { mayReadPrivateOrchardCropFile, ownsPrivateOrchardCropRoot, privateCropFraction, privateCropInt, privateOrchardCropSchema,
  PRIVATE_ORCHARD_COLD_CROP_EDITION, type OrchardCropColdCell, type OrchardCropColdState,
  type OrchardPrivateColdCropBinding, type OrchardPrivateCropPhase } from './r2_orchard_private_crop_checkpoint.ts';
import { observePlayerLedger } from '../db/repo.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { ORCHARD_PLOTS } from '../world/chapters/orchard_valley_scene.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime } from './room.ts';
import { bindOrchardJReservation, type JGrain, type JStock } from './r2_orchard_j_reservation.ts';
import type { OrchardChapterRoot } from '../quests/r2_orchard_first_chapter.ts';
import { ownsOriginalOrchardPrivateWorldRoot, readOriginalOrchardPrivateFile, restoreOriginalOrchardPrivateCropRoot } from '../db/r2_original_orchard_private_file.ts';

type Seat=Readonly<{actorId:string;visit:number}>;
export type OrchardJHost<S>=Readonly<{
  atJ(s:S,a:Seat):boolean;
  keeper(s:S,root:object):Readonly<{frame:number;revision:number;personId:string}>|null;
}>;
type Origin=Readonly<{actorId:string;after:string;request:string;visit?:number;initialLots?:(()=>boolean)|undefined;sameSingletonBody?:(()=>boolean)|undefined}>;
type Plant=NonNullable<ReturnType<WorldSim['plantHandWheat']>>;
type Lot=NonNullable<ReturnType<Plant['harvest']>>;
type Plan=Extract<ReturnType<RoomRuntime['stageVisitFarm']>,{ok:true}>;
type Action='sow'|'harvest'|'pickup';
type Row=Seat & {seq:number;request:string;action:Action;plot:number;plant:number;balance:number;
  before:string;after:string;source:string};
type PairBasis=Pick<Row,'actorId'|'visit'|'source'|'before'>;
type Live={plant:number;crop?:Plant;seed:Row;harvest?:Row;lot?:Lot};
type FirstPair=Readonly<{pickup:Row;seed:Row;harvest:Row;nativeRequest:string;originalBody:()=>boolean}>;
type SeedUnit=Readonly<{issue:number;ordinal:1|2}>;
type Grain=SeedUnit & Readonly<{pickupRequest:string;plant:number;visit:number}>;
type StockStep=Readonly<{row:Row;unit:SeedUnit|null;issued:boolean}>;
type ColdStep=StockStep&Readonly<{native:string|null}>;
type ColdOpen=Readonly<{plant:number;seed:Row;harvest?:Row}>;
type ExactStock=Readonly<{first:FirstPair;original:()=>boolean;steps:readonly StockStep[];free:readonly Grain[]}>;
type Attempt={row:Row;previous:Live|undefined;plan?:Plan;written:boolean;published?:Live;
  firstPair?:FirstPair;stock?:ExactStock;natural?:string|null;unit?:SeedUnit|null};
interface Host<S>{
  store:SqliteDb;room:RoomRuntime;world:WorldSim;installation:string;
  seat(s:S,recovery:boolean):Seat|null;
  atPlot(actor:string,plot:number):boolean;
  source():Origin|null;
  digest(actor:string):string;
  pause(value:boolean):void;
  revoked(actor:string,visit:number):boolean;
  grainReservation?:OrchardJHost<S>;
  ownsNativeMillRoot?(s:S,root:object,side:'west'|'east'):boolean;
  ownsStoryJRoot?(s:S,root:OrchardChapterRoot,step:3|4,a?:Seat):boolean;
  privateCold?:OrchardPrivateColdCropBinding;
}
const table='r2_orchard_crop_cycle_v1';
const cropDdl=`CREATE TABLE ${table} (
      seq INTEGER PRIMARY KEY CHECK(seq>0),installation TEXT NOT NULL,source TEXT NOT NULL,
      actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>0),request TEXT NOT NULL UNIQUE,
      action TEXT NOT NULL CHECK(action IN ('sow','harvest','pickup')),plot INTEGER NOT NULL CHECK(plot BETWEEN 1 AND 5),
      plant INTEGER NOT NULL CHECK(plant>0 AND plant<=seq),balance INTEGER NOT NULL CHECK(balance>=0),
      before_hash TEXT NOT NULL,after_hash TEXT NOT NULL,
      native_first_wheat_request TEXT CHECK(native_first_wheat_request IS NULL OR
        (seq=1 AND action='sow' AND plant=1 AND balance=0 AND before_hash=source AND native_first_wheat_request<>request)),
      seed_issue INTEGER REFERENCES ${table}(seq),seed_ordinal INTEGER,
      issued_pair INTEGER NOT NULL DEFAULT 0 CHECK(issued_pair=0 OR (issued_pair=2 AND seq>=3 AND action='pickup')),
      CHECK((seed_issue IS NULL AND seed_ordinal IS NULL) OR
        (action='sow' AND seed_issue IS NOT NULL AND seed_issue BETWEEN 3 AND seq-1 AND
         seed_ordinal IS NOT NULL AND seed_ordinal IN (1,2))),
      UNIQUE(plant,action),UNIQUE(installation,seed_issue,seed_ordinal)
    ) STRICT`;
// A first stock proof stays bounded. Longer or uncertain chains keep the old crop actions.
const MAX_FIRST_STOCK_STEPS=36;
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
  let publishedFirstPair:FirstPair|undefined,publishedStock:ExactStock|undefined;
  let currentLots:(()=>boolean)|undefined;
  let nativeWitnessInstalled=false;
  const reservation=host.grainReservation, chosen=host.privateCold,ownerFile=chosen?.file;
  const fileView=ownerFile===undefined?null:readOriginalOrchardPrivateFile(ownerFile);
  const selectedFile=()=>!!chosen&&Object.isFrozen(chosen)&&chosen.edition===PRIVATE_ORCHARD_COLD_CROP_EDITION&&
    chosen.visit===2&&ownerFile!==undefined&&!!fileView&&chosen.file===ownerFile&&
    readOriginalOrchardPrivateFile(ownerFile)===fileView&&fileView.raw===db&&fileView.installation===installation&&
    fileView.roomId===room.id&&fileView.ownerId===chosen.actorId;
  const installing=(phase:'idle'|'active')=>selectedFile()&&fileView?.installingRoomCurrent(room,w,phase)===true;
  if(chosen&&(!selectedFile()||!(fileView?.ownsRoom(room,w)===true||installing('idle'))))
    throw Error('Private Orchard crops require the actual selected native file and original Room');
  const cold=chosen?Object.freeze({db,room,world:w,installation,binding:chosen}):null;
  const ownCold=(root:object,phase:OrchardPrivateCropPhase)=>cold!==null&&fileView!==null&&selectedFile()&&
    fileView.ownsRoom(room,w)&&ownsOriginalOrchardPrivateWorldRoot(root,phase,w,db)&&
    ownsPrivateOrchardCropRoot(cold,root,phase)&&selectedFile()&&
    fileView.ownsRoom(room,w)&&ownsOriginalOrchardPrivateWorldRoot(root,phase,w,db);
  const ownRead=()=>cold!==null&&fileView!==null&&selectedFile()&&fileView.ownsRoom(room,w)&&
    fileView.current('idle')&&mayReadPrivateOrchardCropFile(cold)&&selectedFile()&&fileView.current('idle');
  // Selected native owner business is live only; cold journal proof below
  // runs on the authentic terminal capture/resume root, not this gate.
  function liveBusinessPin(){
    if(!chosen||!fileView||!selectedFile())return null;
    const nativePhase=dawnCreekTransactionState(db);
    if(nativePhase!=='idle'&&nativePhase!=='active')return null;
    const body=room.pinOriginalDetachedLowlandsActor(store,w,chosen.actorId);
    const current=()=>selectedFile()&&fileView.ownsRoom(room,w)&&fileView.current(nativePhase)&&
      dawnCreekTransactionState(db)===nativePhase&&body?.()===true;
    return current()?current:null;
  }
  function businessSeat(s:S,recovery:boolean){
    if(!chosen)return host.seat(s,recovery);
    const current=liveBusinessPin();
    if(!current)return null;
    const a=host.seat(s,recovery);
    return a?.actorId===chosen.actorId&&a.visit===2&&current()?a:null;
  }
  function businessRevoked(actor:string,visit:number){
    if(!chosen)return host.revoked(actor,visit);
    const current=liveBusinessPin();
    return actor===chosen.actorId&&visit===2&&current!==null&&host.revoked(actor,visit)&&current();
  }
  let coldReopened=false;
  const j=reservation===undefined?null:bindOrchardJReservation<S>({
    db,room:room.id,installation,current:(s,recovery)=>businessSeat(s,recovery),frame:()=>w.frame,stock:readStockAtJ,
    atJ:(s,a)=>reservation.atJ(s,a),keeper:(s,root)=>reservation.keeper(s,root),
    cropBusy:()=>busy||held!==undefined,pause:value=>host.pause(value),
    ...(chosen?{privateCold:Object.freeze({file:chosen.file,room,world:w,actorId:chosen.actorId,visit:chosen.visit,
      owns:ownCold,mayRead:ownRead})}:{}),
  });
  function install(){
    if(!active()||(chosen&&!installing('active')))throw Error('No crop installation transaction');
    db.exec(cropDdl);
    j?.install();
    if(chosen&&!installing('active'))throw Error('Changed selected original Orchard crop installation');
    nativeWitnessInstalled=true;
  }
  function read(request?:string){
    return decode(db.get(`SELECT * FROM ${table} `+(request===undefined?'ORDER BY seq DESC LIMIT 1':'WHERE request=?'),
      request===undefined?[]:[request]));
  }
  function decode(row:ReturnType<typeof db.get>){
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
  // Missing optional evidence keeps legacy planting available. A failed SQL
  // read instead aborts before staging: avoid committing an untraceable spend.
  function naturalRequest(r:Row,origin:Origin):string|null {
    const sameBody=origin.sameSingletonBody;
    if(!nativeWitnessInstalled||r.seq!==1||r.action!=='sow'||r.visit!==origin.visit||r.before!==origin.after||
       origin.actorId!==r.actorId||!valid(origin.request)||origin.request===r.request)return null;
    if(!active()||!origin.initialLots?.()||sameBody===undefined||!sameBody()||
       !db.all(`PRAGMA table_info(${table})`,[]).some(col=>col.name==='native_first_wheat_request'&&
         col.type==='TEXT'&&col.notnull===0&&col.pk===0))return null;
    const observed=observePlayerLedger(store,r.actorId);
    if(observed.kind!=='canonical-positive'||observed.ledger.counts.get(123)!==1)return null;
    const hot=room.exportPlayerLedgers().get(r.actorId),cold=observed.ledger;
    return hot&&hot.total===cold.total&&hot.counts.size===cold.counts.size&&
      [...cold.counts].every(([id,n])=>hot.counts.get(id)===n)&&
      host.digest(r.actorId)===r.before&&active()&&sameBody()
      ? origin.request:null;
  }
  function addReceipt(r:Row,natural:string|null,unit:SeedUnit|null,issuedPair:boolean){
    const fields='seq,installation,source,actor,visit,request,action,plot,plant,balance,before_hash,after_hash';
    const values=[r.seq,installation,r.source,r.actorId,r.visit,r.request,r.action,
      r.plot,r.plant,r.balance,r.before,r.after];
    // The optional witness belongs to the original row, not a new inventory
    // or authorization. No marker is read by the existing behavior.
    if(issuedPair)return db.run(`INSERT INTO ${table} (${fields},issued_pair)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,2)`,values);
    if(unit!==null)return db.run(`INSERT INTO ${table} (${fields},seed_issue,seed_ordinal)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[...values,unit.issue,unit.ordinal]);
    return natural===null?db.run(`INSERT INTO ${table} (${fields}) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,values):
      db.run(`INSERT INTO ${table} (${fields},native_first_wheat_request) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,[...values,natural]);
  }
  function confirmReceipt(c:Attempt){
    const raw=db.get(`SELECT * FROM ${table} WHERE request=?`,[c.row.request]);
    if(!raw||!same(decode(raw),c.row))return false;
    if(c.natural!=null&&raw.native_first_wheat_request!==c.natural)return false;
    if(c.unit&&(raw.seed_issue!==c.unit.issue||raw.seed_ordinal!==c.unit.ordinal))return false;
    const mark=c.stock?.steps.at(-1);
    if(mark&&(raw.issued_pair!==(mark.issued?2:0)||raw.seed_issue!==(mark.unit?.issue??null)||
       raw.seed_ordinal!==(mark.unit?.ordinal??null)))return false;
    return true;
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
       !sameOrigin(seed,r)||!sameOrigin(cut,r)||seed.visit!==cut.visit||cut.visit!==r.visit||
       !currentLots?.()||!origin.sameSingletonBody?.())return undefined;
    if(!canMarkPair()||!live?.lot?.present()||!backed(live))return undefined;
    const signed=db.get(`SELECT * FROM ${table} WHERE seq=?`,[seed.seq]);
    if(!signed||signed.native_first_wheat_request!==origin.request||
       origin.actorId!==r.actorId||origin.visit!==seed.visit||origin.after!==r.source)return undefined;
    const member=room.members.get(r.actorId),body=w.physics.bodies.get(r.actorId);
    if(member===undefined||!member.connected||body===undefined||!settledWheat(r,0))return undefined;
    return {pickup:r,seed,harvest:cut,nativeRequest:origin.request,originalBody:()=>currentLots?.()===true&&room.members.get(r.actorId)===member&&
      member.connected&&w.physics.bodies.get(r.actorId)===body};
  }
  function firstPairSpent(r:PairBasis,origin:Origin,readExhausted=false):number|null {
    const pair=publishedFirstPair,head=last;
    if(!pair||!head||pair.pickup.visit!==r.visit||!sameOrigin(pair.pickup,r)||
       origin.request!==pair.nativeRequest||origin.visit!==pair.seed.visit||origin.actorId!==r.actorId||
       origin.after!==r.source||head.seq<pair.pickup.seq||head.seq-pair.pickup.seq>4||
       r.before!==head.after)return null;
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
  const twoGrains=(r:Row):readonly Grain[]=>Object.freeze(([1,2] as const).map(ordinal=>Object.freeze({
    issue:r.seq,ordinal,pickupRequest:r.request,plant:r.plant,visit:r.visit,
  })));
  function sameStockHead(stock:ExactStock,head:Row,origin:Origin){
    const {first,steps}=stock;
    if(!active()||!stock.original()||steps.at(-1)?.row!==head||first.pickup.visit!==head.visit||
       !sameOrigin(first.pickup,head)||origin.visit!==first.seed.visit||origin.request!==first.nativeRequest||
       origin.actorId!==head.actorId||origin.after!==head.source||steps.length<1||steps.length>MAX_FIRST_STOCK_STEPS||
       !same(read(first.seed.request),first.seed)||!same(read(first.harvest.request),first.harvest)||
       db.get(`SELECT native_first_wheat_request FROM ${table} WHERE seq=1`,[])?.native_first_wheat_request!==first.nativeRequest)
      return false;
    const saved=db.all(`SELECT * FROM ${table} WHERE seq>=? AND seq<=? ORDER BY seq LIMIT ?`,
      [first.pickup.seq,head.seq,MAX_FIRST_STOCK_STEPS+1]);
    return saved.length===steps.length&&saved.every((raw,i)=>{
      const step=steps[i]!;
      return same(decode(raw),step.row)&&raw.issued_pair===(step.issued?2:0)&&
        raw.seed_issue===(step.unit?.issue??null)&&raw.seed_ordinal===(step.unit?.ordinal??null);
    })&&stock.original()&&active();
  }
  function stockForNext(r:Row,origin:Origin,live:Live|undefined,first:FirstPair|undefined,oldUnit:SeedUnit|null,
      locked:readonly JGrain[]|null):
      ExactStock|undefined {
    if(first) {
      // The first pickup already verified the native lot and the original empty wheat bag.
      // This larger proof does not adopt children from a previous visit or a different body.
      if(first.pickup!==r||first.seed.visit!==r.visit||first.harvest.visit!==r.visit||
         r.balance!==2||!active()||!db.all(`PRAGMA table_info(${table})`,[]).some(col=>
           col.name==='issued_pair'&&col.type==='INTEGER'&&col.notnull===1&&col.pk===0))return undefined;
      const grid=w.grid,field=w.fluid,original=()=>w.grid===grid&&w.fluid===field&&
        origin.sameSingletonBody?.()===true&&first.originalBody();
      if(!original())return undefined;
      return {first,original,steps:[{row:r,unit:null,issued:true}],free:twoGrains(r)};
    }
    const stock=publishedStock,head=last;
    if(!stock||!head||stock.steps.length>=MAX_FIRST_STOCK_STEPS||r.visit!==head.visit||
       !sameOrigin(r,head)||r.seq!==head.seq+1||r.before!==head.after||
       !sameStockHead(stock,head,origin)||!settledWheat(r,stock.free.length))return undefined;
    let unit:SeedUnit|null=null,issued=false,free=stock.free;
    if(r.action==='sow') {
      const sameUnit=(a:JGrain,b:JGrain)=>a.issue===b.issue&&a.ordinal===b.ordinal&&a.visit===b.visit&&
        a.plant===b.plant&&a.pickupRequest===b.pickupRequest;
      if(locked&&!locked.every(a=>free.some(b=>sameUnit(a,b))))return undefined;
      const available=locked?free.filter(a=>!locked.some(b=>sameUnit(a,b))):free;
      const firstFree=available[0];
      // The native crop debit remains one #123. Never label it as a reserved unit
      // or guess across different unreserved lots.
      if(!firstFree||!available.every(g=>g.issue===firstFree.issue)||
         (firstFree.issue===3?oldUnit===null||oldUnit.issue!==3||oldUnit.ordinal!==firstFree.ordinal:oldUnit!==null))
        return undefined;
      unit={issue:firstFree.issue,ordinal:firstFree.ordinal};
      free=free.filter(g=>g!==firstFree);
    } else {
      if(!live||!stock.steps.some(step=>step.row===live.seed&&step.unit!==null))return undefined;
      if(r.action==='pickup') {
        if(!live.lot?.present()||!stock.steps.some(step=>step.row===live.harvest))return undefined;
        free=[...free,...twoGrains(r)];
        issued=true;
      }
    }
    if(free.length!==r.balance||!stock.original()||!active())return undefined;
    return {...stock,steps:[...stock.steps,{row:r,unit,issued}],free};
  }
  function readOwnGrownStock(s:S,a:Seat){
    const stock=publishedStock,head=last,frame=w.frame;
    if(!stock||!head||stock.free.length<5||head.actorId!==a.actorId||head.visit!==a.visit||!idle())return null;
    try {
      const origin=host.source();
      if(!origin)return null;
      const original=()=>publishedStock===stock&&head===last&&w.frame===frame&&stock.original()&&current(s,a);
      const known=db.transaction(()=>active()&&original()&&same(read(),head)&&sameStockHead(stock,head,origin)&&
        settledWheat({...a,source:origin.after,before:head.after},stock.free.length)&&original()&&active());
      if(!known||!idle()||!original()||!same(read(),head)||host.digest(a.actorId)!==head.after||!original()||!idle())
        return null;
      return Object.freeze({firstPickupRequest:stock.first.pickup.request,visit:a.visit,
        through:head.seq,units:Object.freeze([...stock.free])});
    }catch{return null;}
  }
  /** The next writer re-reads inside its own root; the standalone snapshot is never a credential. */
  function readStockAtJ(s:S,a:Seat,root:object):JStock|null{
    const stock=publishedStock,head=last,source=host.source(),frame=w.frame;
    if(!active()||j?.ownsActiveRoot(root)!==true||!stock||!head||!source||head.actorId!==a.actorId||head.visit!==a.visit||!current(s,a)||
       !same(read(),head)||!sameStockHead(stock,head,source)||
       !settledWheat({...a,source:source.after,before:head.after},stock.free.length)||
       w.frame!==frame||!stock.original()||!current(s,a)||!active())return null;
    return Object.freeze({firstPickupRequest:stock.first.pickup.request,through:head.seq,digest:head.after,units:stock.free});
  }
  function current(s:S,row:Seat,recovery=false){
    const seat=businessSeat(s,recovery),source=host.source();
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
    return r.action==='harvest'?!previous.lot&&previous.crop?.ripe()===true:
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
    if(!c.written||!same(saved,r)||!same(head,r)||now!==r.after||!confirmReceipt(c))return unknown();
    const origin=host.source();
    const continuous=origin?.sameSingletonBody?.()===true&&origin.visit===r.visit&&
      (r.seq===1?c.natural===origin.request&&origin.initialLots?.()===true:currentLots?.()===true);
    // A transient database read failure during bag publication must not repeat
    // a successful native sow, harvest or removal.
    if(!c.published){
      if(!physical(c))return unknown();
      if(r.action==='sow'){
        const crop=w.plantHandWheat(...ORCHARD_PLOTS[r.plot-1]!.soil);
        if(!crop)return unknown();
        c.published={plant:r.plant,crop,seed:r};
      }else if(r.action==='harvest'){
        const lot=c.previous!.crop?.harvest();
        if(!lot)return unknown();
        c.published={...c.previous!,lot,harvest:r};
      }else{
        if(!c.previous!.lot!.take())return unknown();
        c.published=c.previous;
      }
    }
    if(r.action==='sow'?!c.published?.crop?.current():r.action==='harvest'?
       !c.published?.lot?.present():c.published?.lot?.present()!==false)return unknown();
    if(r.action!=='harvest'&&!c.plan?.publish())return unknown();
    // Advance only through our own successful publication. Never reacquire
    // continuity after an independent write or materialization replacement.
    if(!continuous)currentLots=undefined;
    else if(r.action!=='harvest')currentLots=room.pinOrchardLots(r.actorId);
    if(r.action==='pickup'){
      plots.delete(r.plot);
      // Any later different pickup mingles stock for this deliberately narrow proof.
      publishedFirstPair=c.firstPair;
    }else plots.set(r.plot,c.published!);
    // A missing optional witness cannot block a crop. It does end this exact proof.
    // Publish stock only after the native crop/lot transition and original hot bag succeed.
    publishedStock=c.stock;
    last=r;
    held=undefined;
    host.pause(false);
    return result(r);
  }
  function run(s:S,request:unknown,action:Action,plot:number,plant?:number){
    if(held||j?.held())return unknown();
    if(busy||j?.busy()||!idle()||!valid(request)||!Number.isInteger(plot)||plot<1||plot>ORCHARD_PLOTS.length||
       (action!=='sow'&&!Number.isSafeInteger(plant)))return deny('invalid-crop-action');
    busy=true;
    const attempt:{pending?:Attempt}={};
    try{
      const a=businessSeat(s,false),source=host.source();
      if(!a||!source||source.request===request||!current(s,a)||!idle())return deny('no-own-wheat');
      const {actorId,visit}=a;
      const out=db.transaction(()=>{
        if(!active()||!current(s,a)||!same(last,read()))throw Error('Stale crop writer');
        const prior=read(request);
        if(prior)return prior.actorId===actorId&&prior.source===source.after&&prior.visit===visit&&
          prior.action===action&&prior.plot===plot&&(action==='sow'||prior.plant===plant)?
          result(prior):deny('crop-request-conflict');
        const locked=action==='sow'?j?.reservedForSow(a)??null:null;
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
        c.stock=stockForNext(row,source,c.previous,c.firstPair,unit,locked);
        const mark=c.stock?.steps.at(-1);
        c.natural=natural;
        c.unit=mark?.unit??unit;
        if(locked&&!mark?.unit)return deny('orchard-first-grains-reserved-or-free-grain-unconfirmed');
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
        if(!allowed()||!same(last,read())||addReceipt(row,natural,c.unit,mark?.issued===true).changes!==1||
           !confirmReceipt(c)||(locked!==null&&c.stock===undefined)||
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
    if(j?.held())return j.reconcile(s,request);
    if(busy||!held||request!==held.row.request)return deny('no-held-crop');
    busy=true;
    try{return finish(held,a=>current(s,a,true));}catch{return unknown();}finally{busy=false;}
  }
  function inspect(s:S,request?:unknown){
    if(busy||held||j?.busy()||j?.held()||!idle())return deny('crop-unavailable');
    busy=true;
    try{
      const a=businessSeat(s,false);
      if(!a||!current(s,a)||!same(read(),last))return deny('no-own-wheat');
      if(request!==undefined){
        const r=valid(request)?read(request):undefined;
        return r&&r.actorId===a.actorId&&r.source===host.source()?.after&&current(s,a)&&idle()?
          result(r):deny('no-own-crop-receipt');
      }
      for(const p of plots.values())if(!backed(p))return unknown();
      const cells=Array.from(plots,([plot,p])=>Object.freeze({plot,plant:p.plant,
        progress:p.lot?null:p.crop?.progress()??null,ground:p.lot?.present()?2:0}));
      const firstPair=readFirstPair(s,a);
      let ownGrownStock:ReturnType<typeof readOwnGrownStock>=null;
      try{if(!j?.hidesFreeStock(a))ownGrownStock=readOwnGrownStock(s,a);}catch{/* Only omit the optional stock proof. */}
      if(cells.some(c=>c.progress===null&&c.ground!==2)||!current(s,a)||!idle())return unknown();
      return Object.freeze({status:'own-crops' as const,earned:last?.balance??1,plots:Object.freeze(cells),
        ...(firstPair===null?{}:{firstPair}),...(ownGrownStock===null?{}:{ownGrownStock})});
    }catch{return deny('crop-unavailable');}finally{busy=false;}
  }
  // No client session or request is minted. Only the internal attempt
  // already held for this exact, explicitly revoked visit may be completed.
  function settleRevoked(actor:string,visit:number){
    if(j?.held())return j.settleRevoked(actor,visit,()=>businessRevoked(actor,visit));
    const c=held;
    if(!c||busy||c.row.actorId!==actor||c.row.visit!==visit)return false;
    busy=true;
    try{
      finish(c,()=>businessRevoked(actor,visit));
      return !held;
    }catch{return false;}finally{busy=false;}
  }
  function readJForNativeMill(s:S,root:object,request:string,side:'west'|'east'){
    if(!j||busy||held||j.held()||!active()||host.ownsNativeMillRoot?.(s,root,side)!==true)return null;
    const a=businessSeat(s,false);
    if(!a||!current(s,a))return null;
    const original=host.source()?.sameSingletonBody;
    if(!original?.()||!currentLots?.())return null;
    const out=j.readInOwnedMillRoot(a,request);
    return active()&&current(s,a)&&host.ownsNativeMillRoot?.(s,root,side)===true&&original()&&currentLots()?out:null;
  }
  function readJForChapter(s:S,root:OrchardChapterRoot,step:3|4,request?:string){
    if(!j||busy||held||j.held()||!active()||host.ownsStoryJRoot?.(s,root,step)!==true)return null;
    const a=businessSeat(s,false);
    if(!a||!current(s,a)||host.ownsStoryJRoot?.(s,root,step,a)!==true)return null;
    const result=j.readForOwnedChapter(a,request);
    return active()&&current(s,a)&&host.ownsStoryJRoot?.(s,root,step,a)===true?result:null;
  }
  // Fold only the selected file's actual sequential journal. It can explain
  // original plant/lot identity, never fabricate a missing native checkpoint.
  function readColdCropLedger(root:object,phase:OrchardPrivateCropPhase,origin:Origin|null){
    if(!chosen||!ownCold(root,phase)||busy||held||!j?.privateCold||j.held()||j.busy())return null;
    const schema=privateOrchardCropSchema(db,table,cropDdl,3);
    const count=db.get(`SELECT count(*) AS n FROM main.${table}`,[])?.n;
    if(schema===null||!privateCropInt(count)||(count!==0&&(origin?.actorId!==chosen.actorId||origin.visit!==2)))
      return null;
    const hash=createHash('sha256').update(JSON.stringify([schema,installation,chosen.actorId,chosen.visit,count])+'\n');
    const open=new Map<number,ColdOpen>(),prefix:ColdStep[]=[];
    let cursor=0,head:Row|undefined;
    while(cursor<count){
      const rows=db.all(`SELECT * FROM main.${table} WHERE seq>? ORDER BY seq LIMIT 128`,[cursor]);
      if(rows.length===0||rows.length>count-cursor)return null;
      for(const raw of rows){
        const r=decode(raw);
        if(!r||!origin||r.seq!==cursor+1||r.actorId!==chosen.actorId||r.visit!==chosen.visit||
           r.source!==origin.after||r.request===origin.request||r.balance!==(head?.balance??1)+
             (r.action==='sow'?-1:r.action==='pickup'?2:0))return null;
        const prior=open.get(r.plot);
        if(r.action==='sow'){
          if(prior)return null;
          open.set(r.plot,{plant:r.plant,seed:r});
        }else{
          if(!prior||prior.plant!==r.plant||(r.action==='harvest')!==(prior.harvest===undefined))return null;
          if(r.action==='harvest')open.set(r.plot,{...prior,harvest:r});
          else open.delete(r.plot);
        }
        const nat=raw.native_first_wheat_request,issue=raw.seed_issue,ordinal=raw.seed_ordinal,issued=raw.issued_pair;
        if((nat!==null&&(r.seq!==1||r.action!=='sow'||nat!==origin.request||r.before!==r.source))||
           (issue===null?ordinal!==null:r.action!=='sow'||!privateCropInt(issue,3)||issue>=r.seq||
             (ordinal!==1&&ordinal!==2))||
           (issued!==0&&(issued!==2||r.seq<3||r.action!=='pickup')))return null;
        const unit:SeedUnit|null=privateCropInt(issue,3)&&(ordinal===1||ordinal===2)?{issue,ordinal}:null;
        if(r.seq<=MAX_FIRST_STOCK_STEPS+2)prefix.push({row:r,unit,issued:issued===2,native:nat as string|null});
        hash.update(JSON.stringify([r.seq,r.request,r.action,r.plot,r.plant,r.balance,r.before,r.after,r.source,
          nat,issue,ordinal,issued])+'\n');
        head=r;
        cursor=r.seq;
      }
    }
    return ownCold(root,phase)&&privateOrchardCropSchema(db,table,cropDdl,3)===schema?
      {schema,journal:hash.digest('hex'),head,open,prefix}:null;
  }

  const grainSignature=(units:readonly JGrain[])=>JSON.stringify([...units].sort((a,b)=>a.issue-b.issue||a.ordinal-b.ordinal)
    .map(g=>[g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit]));
  function derivePrivateCropStock(prefix:readonly ColdStep[],origin:Origin|null){
    const [a,b,c]=prefix,available=new Map<number,Readonly<{steps:readonly StockStep[];free:readonly Grain[]}>>();
    if(!a||!b||!c||!origin||a.native!==origin.request||a.row.action!=='sow'||b.row.action!=='harvest'||
       c.row.action!=='pickup'||a.row.plant!==1||b.row.plant!==1||c.row.plant!==1||
       a.row.plot!==b.row.plot||a.row.plot!==c.row.plot||a.unit||b.unit||c.unit||
       a.issued||b.issued||c.row.balance!==2)
      return {first:null,available};
    const first={seed:a.row,harvest:b.row,pickup:c.row,nativeRequest:origin.request};
    if(!c.issued)return {first,available};
    let steps:StockStep[]=[c],free:readonly Grain[]=twoGrains(c.row),head=c.row;
    available.set(head.seq,{steps,free});
    for(const x of prefix.slice(3)){
      const row=x.row;
      if(row.before!==head.after||steps.length>=MAX_FIRST_STOCK_STEPS)break;
      if(row.action==='sow'){
        const unit=x.unit;
        if(!unit||x.issued)break;
        const at=free.findIndex(g=>g.issue===unit.issue&&g.ordinal===unit.ordinal);
        if(at<0)break;
        free=free.filter((_,i)=>i!==at);
      }else{
        const seed=steps.find(s=>s.row.seq===row.plant&&s.row.action==='sow'&&s.unit!==null);
        if(!seed||x.unit||x.issued!==(row.action==='pickup'))break;
        if(row.action==='pickup')free=[...free,...twoGrains(row)];
      }
      if(free.length!==row.balance)break;
      steps=[...steps,x];
      head=row;
      available.set(head.seq,{steps,free});
    }
    return {first,available};
  }
  function verifyPrivateJ(proof:ReturnType<typeof derivePrivateCropStock>){
    return (r:JStock)=>{
      const source=proof.available.get(r.through),head=source?.steps.at(-1)?.row;
      return !!source&&!!head&&proof.first?.pickup.request===r.firstPickupRequest&&head.after===r.digest&&
        source.free.length===5&&grainSignature(source.free)===grainSignature(r.units);
    };
  }

  // Use the captured native closures as well as the actual world elements.
  // A coordinate or a loose #123 pile by itself is never an original lot.
  function pinPrivateCropCells(known:ReadonlyMap<number,ColdOpen>,origin:Origin|null):readonly OrchardCropColdCell[]|null{
    if(plots.size!==known.size)return null;
    const out:OrchardCropColdCell[]=[],ground=w.groundItemsNear(0,0,Number.POSITIVE_INFINITY);
    let plants=0,lots=0;
    for(const [offset,{soil:[x,y]}] of ORCHARD_PLOTS.entries()){
      const plot=offset+1,k=known.get(plot),p=plots.get(plot),actual=w.cropAt(x,y);
      const drops=ground.filter(g=>g.x===x+.5&&g.y===y+.5);
      if(w.grid.floorIdAt(x,y)!==301||w.grid.objIdAt(x,y)!==(plot===3&&!origin?123:0)||
         w.grid.isSolidAt(x,y)||w.fluid.amountAt(x,y)!==0)return null;
      if(!k){if(p||actual||drops.length!==0)return null;continue;}
      if(!p||p.plant!==k.plant||!same(p.seed,k.seed)||!same(p.harvest,k.harvest))return null;
      if(k.harvest){
        if(!p.lot?.present()||actual||drops.length!==1||drops[0]?.itemId!==123||drops[0].count!==2)return null;
        out.push(Object.freeze([plot,p.plant,null] as const));lots++;
      }else{
        if(p.lot||!p.crop?.current()||!actual||actual.x!==x||actual.y!==y||actual.cropId!==123||
           actual.matureDays!==CROP_MATURE_DAYS||!privateCropFraction(actual.progress)||!privateCropFraction(actual.moisture)||
           p.crop.progress()!==actual.progress||drops.length!==0)return null;
        out.push(Object.freeze([plot,p.plant,Object.freeze([actual.progress,actual.moisture] as const)] as const));plants++;
      }
    }
    return w.crops().length===plants&&ground.length===lots?Object.freeze(out):null;
  }

  function capturePrivateCold(root:object,origin:Origin|null):OrchardCropColdState|null{
    const l=readColdCropLedger(root,'capture',origin);
    if(!l||!nativeWitnessInstalled||!same(l.head,last))return null;
    const cells=pinPrivateCropCells(l.open,origin),replay=derivePrivateCropStock(l.prefix,origin);
    const jProof=j?.privateCold?.read(root,'capture',verifyPrivateJ(replay));
    if(!cells||!jProof||!ownCold(root,'capture'))return null;
    const lots=origin?.sameSingletonBody?.()===true&&currentLots?.()===true;
    const first=publishedFirstPair,stock=publishedStock;
    const pair=lots&&first?.originalBody()===true;
    if(pair&&(!replay.first||!first||!same(first.seed,replay.first.seed)||
       !same(first.harvest,replay.first.harvest)||!same(first.pickup,replay.first.pickup)||
       first.nativeRequest!==replay.first.nativeRequest))return null;
    const keepStock=lots&&stock?.original()===true;
    if(keepStock){
      const source=l.head&&replay.available.get(l.head.seq);
      if(!source||!stock||!last||!origin||!sameStockHead(stock,last,origin)||
         grainSignature(stock.free)!==grainSignature(source.free))return null;
    }
    return ownCold(root,'capture')?Object.freeze({schema:l.schema,journal:l.journal,head:l.head?.seq??0,lots,pair,
      stock:keepStock,j:jProof.key,cells}):null;
  }

  function resumePrivateCold(root:object,origin:Origin|null,saved:OrchardCropColdState,sameBody:()=>boolean,section:string){
    if(!cold||coldReopened||nativeWitnessInstalled||last||plots.size!==0||currentLots||
       publishedStock||publishedFirstPair||!sameBody())return false;
    const l=readColdCropLedger(root,'resume',origin);
    if(!l||l.schema!==saved.schema||l.journal!==saved.journal||(l.head?.seq??0)!==saved.head||
       l.open.size!==saved.cells.length)return false;
    for(const [plot,plant,growth] of saved.cells){
      const p=l.open.get(plot);
      if(!p||p.plant!==plant||(growth===null)!==(p.harvest!==undefined))return false;
    }
    const replay=derivePrivateCropStock(l.prefix,origin),checkJ=verifyPrivateJ(replay);
    const record=j?.privateCold?.read(root,'resume',checkJ);
    const stock=saved.stock?replay.available.get(saved.head):undefined;
    if(record?.key!==saved.j||(saved.stock&&!stock)||((saved.stock||saved.pair)&&!replay.first)||
       !sameBody()||!ownCold(root,'resume'))return false;
    coldReopened=true;
    const world=restoreOriginalOrchardPrivateCropRoot(root,w,db,section);
    if(!world||world.size!==l.open.size||!sameBody()||
       !j?.privateCold?.reopen(root,saved.j,checkJ)||!ownCold(root,'resume'))return false;
    for(const [plot,p] of l.open){
      const version=world.get(plot);
      if(!version||(p.harvest?version.lot?.present()!==true:version.crop?.current()!==true))return false;
      plots.set(plot,{...p,...version});
    }
    const hot=pinPrivateCropCells(l.open,origin);
    if(!hot||JSON.stringify(hot)!==JSON.stringify(saved.cells)||!sameBody())return false;
    if(saved.lots){
      if(!origin?.sameSingletonBody?.())return false;
      const pin=room.pinOrchardLots(cold.binding.actorId);
      if(!pin())return false;
      currentLots=pin;
    }
    const originalBody=()=>currentLots?.()===true&&sameBody();
    if(saved.pair&&replay.first)publishedFirstPair={...replay.first,originalBody};
    if(stock&&replay.first){
      const grid=w.grid,field=w.fluid;
      publishedStock={...stock,first:{...replay.first,originalBody},original:()=>w.grid===grid&&w.fluid===field&&
        origin?.sameSingletonBody?.()===true&&originalBody()};
    }
    last=l.head;
    nativeWitnessInstalled=true;
    return same(read(),last)&&sameBody()&&ownCold(root,'resume');
  }
  function readPrivateOwnCurrentJ(s:S){
    if(!chosen||!cold||busy||held||!idle()||!mayReadPrivateOrchardCropFile(cold))return null;
    try{
      const a=businessSeat(s,false);
      if(a?.actorId!==chosen.actorId||a.visit!==chosen.visit||!current(s,a))return null;
      const r=j?.privateCold?.current(s);
      return r&&current(s,a)&&idle()&&mayReadPrivateOrchardCropFile(cold)?r:null;
    }catch{return null;}
  }
  return {install,settleRevoked,readJForNativeMill,readJForChapter,ownsActiveJRoot:(root:object)=>j?.ownsActiveRoot(root)===true,
    ...(chosen?{privateCold:Object.freeze({capture:capturePrivateCold,resume:resumePrivateCold,currentJ:readPrivateOwnCurrentJ})}:{}),
    actions:Object.freeze({inspect,reconcile,...(j?{grainReservation:j.actions}:{}),
    sow:(s:S,request:string,plot:number)=>run(s,request,'sow',plot),
    harvest:(s:S,request:string,plot:number,plant:number)=>run(s,request,'harvest',plot,plant),
    pickup:(s:S,request:string,plot:number,plant:number)=>run(s,request,'pickup',plot,plant),
  })};
}

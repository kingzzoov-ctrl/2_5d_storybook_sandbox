/** One physical Dawn #502, two independent server-selected operations. Never
 * accept prices, recipes, visit numbers, coordinates or actor ids on the wire. */
import { createHash } from 'node:crypto';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { DAWN_TOWN_SITES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { SqliteDb, hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import { dawnCreekTransactionState, type FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';

type Product = 151 | 201;
type Seat = {actor:string;visit:number};
type Journal = {phase:number;route:'postal'|'workshop'|null;pending:string|null};
type Plan = Extract<ReturnType<RoomRuntime['stageVisitBench']>,{ok:true}>;
type Candidate = Seat & {request:string;product:Product;before:string;page:Journal;
  staged?:{plan:Plan;after:string}};
export interface DawnBenchAuthority<S> {
  approved(s:S,actor:string,visit:number,product:Product):boolean;
  /** Read-only check of the same live body, current session and durable writer.
   * This check must also be available while gameplay and saves are paused. */
  current(s:S,actor:string,visit:number):boolean;
  pause(value:boolean):void;
  revoked?(actor:string,visit:number):boolean;
}
interface DawnBenchContext<S> {
  room:RoomRuntime;
  store:SqliteDb;
  roomId:string;
  domain:FormalDawnCreekDomain;
  authority:DawnBenchAuthority<S>;
  seat(s:S):Seat|null;
  atBench(s:S,seat:Seat):boolean;
  journal(actor:string):Journal;
}
const table='r2_dawn_bench_action_v1';
const openingTable='r2_dawn_opening_v1';
const where='world_save=? AND save_epoch=? AND content_rev=? AND actor=?';
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const uncertain=()=>deny('bench-commit-unconfirmed');
export const dawnBenchRequest=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const bench=DAWN_TOWN_SITES.bench;
function expected(product:Product) {
  return product===151?{wood:1,stone:0,made:2}:{wood:2,stone:2,made:1};
}

export function bindDawnBench<S>(ctx:DawnBenchContext<S>) {
  const {store,room,domain,roomId,authority}=ctx, db=store.connection();
  const base=[domain.worldSaveId,domain.saveEpoch,domain.contentRevision];
  const owner=(actor:string)=>[...base,actor];
  const idle=()=>dawnCreekTransactionState(db)==='idle';
  const active=()=>dawnCreekTransactionState(db)==='active';
  if(!idle()||bench.obj!==502||room.id!==roomId)throw Error('Invalid Dawn bench binding');
  const ownTableDdl=`CREATE TABLE IF NOT EXISTS ${table} (
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    request_id TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit>=0), room_id TEXT NOT NULL,
    map TEXT NOT NULL, station INTEGER NOT NULL CHECK(station=502), x INTEGER NOT NULL, y INTEGER NOT NULL,
    product INTEGER NOT NULL, wood INTEGER NOT NULL, stone INTEGER NOT NULL, made INTEGER NOT NULL,
    before_hash TEXT NOT NULL, after_hash TEXT NOT NULL,
    PRIMARY KEY(world_save,save_epoch,content_rev,actor,request_id),
    CHECK((product=151 AND wood=1 AND stone=0 AND made=2) OR
          (product=201 AND wood=2 AND stone=2 AND made=1))
  ) STRICT;`;
  const ownWoodIndexDdl=`CREATE UNIQUE INDEX IF NOT EXISTS r2_dawn_one_wood_shift_v1 ON ${table}
    (world_save,save_epoch,content_rev,actor) WHERE product=151;`;
  db.exec(`${ownTableDdl}\n  ${ownWoodIndexDdl}`);
  let held:Candidate|null=null, busy=false;
  function digest(actor:string) {
    const raw=store.get('users',{id:actor})?.inventory_json;
    if(typeof raw!=='string')throw Error('Missing ordinary inventory');
    return createHash('sha256').update(raw).digest('hex');
  }
  function checkedOriginal(actor:string,request:string,row:Record<string,unknown>|undefined,knownPage?:Journal) {
    if(!row)return null;
    if(row.product!==151&&row.product!==201)throw Error('Unknown bench operation');
    const {wood,stone,made}=expected(row.product);
    if(row.room_id!==roomId||row.map!==DAWN_TOWN_VERSION||row.station!==bench.obj||
       row.x!==bench.at[0]||row.y!==bench.at[1]||row.request_id!==request||
       row.wood!==wood||row.stone!==stone||row.made!==made||
       typeof row.visit!=='number'||!Number.isSafeInteger(row.visit)||row.visit<0||
       typeof row.before_hash!=='string'||typeof row.after_hash!=='string'||
       !/^[a-f0-9]{64}$/.test(row.before_hash)||!/^[a-f0-9]{64}$/.test(row.after_hash))
      throw Error('Invalid bench action receipt');
    if(row.product===151) {
      const page=knownPage??ctx.journal(actor);
      if(page.phase<4||page.route!=='workshop'||page.pending!==null)throw Error('Unpaired wood receipt');
    }
    const result=Object.freeze({status:'own-bench-receipt' as const,request,visit:row.visit,
      station:bench.obj,product:row.product,produced:made,woodSpent:wood,stoneSpent:stone});
    return {result,after:row.after_hash,before:row.before_hash};
  }
  function original(actor:string,request:string) {
    return checkedOriginal(actor,request,
      db.get(`SELECT * FROM ${table} WHERE ${where} AND request_id=?`,[...owner(actor),request]));
  }
  function authorized(s:S,a:Seat,product:Product) {
    return authority.current(s,a.actor,a.visit)&&authority.approved(s,a.actor,a.visit,product)===true&&
      ctx.atBench(s,a)&&ITEM_BY_ID.get(product)?.station===bench.obj;
  }
  function finish(c:Candidate,verified:()=>boolean,rollbackOnly=false) {
    // Even a failed stage can have reached the character write. Retry only
    // the held operation's projection, never its recipe or SQL mutation.
    if(!idle()||!verified())return uncertain();
    const row=original(c.actor,c.request),bag=digest(c.actor),page=ctx.journal(c.actor);
    const samePage=page.phase===c.page.phase&&page.route===c.page.route&&page.pending===c.page.pending;
    if(!idle()||!verified()||(c.staged&&!c.staged.plan.current()))return uncertain();
    if(!row&&bag===c.before&&samePage){
      held=null;
      if(!rollbackOnly)authority.pause(false);
      return deny('bench-rolled-back');
    }
    if(rollbackOnly)return uncertain();
    if(!row||!c.staged||row.result.visit!==c.visit||row.result.product!==c.product||
       row.before!==c.before||row.after!==c.staged.after||bag!==c.staged.after||
       (c.product===151?page.phase!==4:!samePage)||!c.staged.plan.publish())return uncertain();
    held=null;
    authority.pause(false);
    return row.result;
  }
  function settleRevoked(actor:string,visit:number){
    const c=held;
    if(!c||busy||c.actor!==actor||c.visit!==visit)return false;
    busy=true;
    try{
      finish(c,()=>authority.revoked?.(actor,visit)===true);
      return !held;
    }catch{return false;}finally{busy=false;}
  }
  function recover(s:S,request:unknown) {
    const c=held;
    if(!c||busy||!dawnBenchRequest(request)||request!==c.request)return deny('no-matching-held-action');
    busy=true;
    try {return finish(c,()=>authority.current(s,c.actor,c.visit));} catch {return uncertain();} finally {busy=false;}
  }
  function read(s:S,request:unknown) {
    if(held||busy||!idle()||!dawnBenchRequest(request))return deny('bench-read-unavailable');
    try {
      const a=ctx.seat(s);
      if(!a||!authority.current(s,a.actor,a.visit))return deny('no-current-dawn-seat');
      const row=original(a.actor,request);
      return row&&idle()&&authority.current(s,a.actor,a.visit)?row.result:deny('no-own-bench-receipt');
    } catch {return deny('bench-read-unavailable');}
  }
  /** Existing own Dawn page only. Discover the one original paid wood action
   * without a caller-cached request id; never infer it from current contents. */
  function readWoodShift(s:S,pinned:Seat,phase:number,sameBody:()=>boolean) {
    if(held||busy||!idle()||!Number.isSafeInteger(pinned.visit)||pinned.visit<0||
        !Number.isSafeInteger(phase)||phase<4||phase>6)return null;
    busy=true;
    try {
      const a=ctx.seat(s);
      if(!a||a.actor!==pinned.actor||a.visit!==pinned.visit||
         !authority.current(s,a.actor,a.visit)||!sameBody()||!idle())return null;
      for(const name of [table,openingTable]) {
        const native=db.all(`PRAGMA main.table_list('${name}')`,[]);
        const found=native[0];
        if(native.length!==1||found?.schema!=='main'||found.name!==name||
           found.type!=='table'||found.strict!==1)return null;
      }
      // Do not pair a native receipt with a shadowed opening page.
      const temp=db.all(`SELECT name FROM sqlite_temp_schema
        WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)`,
        [table,openingTable,table,openingTable]);
      if(temp.length!==0)return null;
      const rows=db.all(`SELECT b.*,m.phase AS own_phase,m.route AS own_route,m.pending AS own_pending
        FROM main.${table} b JOIN main.${openingTable} m USING(world_save,save_epoch,content_rev,actor)
        WHERE b.world_save=? AND b.save_epoch=? AND b.content_rev=? AND b.actor=? AND b.product=151 LIMIT 2`,
        owner(a.actor));
      const row=rows[0];
      if(rows.length!==1||!row||!dawnBenchRequest(row.request_id)||row.own_phase!==phase||
         row.own_route!=='workshop'||row.own_pending!==null)return null;
      const receipt=checkedOriginal(a.actor,row.request_id,row,{phase,route:'workshop',pending:null});
      return receipt&&receipt.result.product===151&&receipt.result.visit<=a.visit&&
        receipt.before!==receipt.after&&sameBody()&&idle()?receipt.result:null;
    }catch{return null;}finally{busy=false;}
  }
  /** Historic paid #151 proof for the selected original owner service.
   * Its exact receipt is unchanged by a later valid visit or ordinary bag use.
   * The trusted chapter caller supplies the current native phase, not a client. */
  function confirmsOriginalPaidWoodShift(actor:string,phase:number,inside:boolean):boolean {
    if(held||busy||actor!==room.ownerId||!Number.isSafeInteger(phase)||phase<4||phase>6)return false;
    try{
      const current=()=>room.id===roomId&&room.db===store&&SqliteDb.prototype.connection.call(store)===db&&
        hasOriginalNodeSqliteAdapter(db)&&db.nativeTransactionStatusSupported===true&&
        db.isTransactionActive?.()===inside&&readOriginalNodeSqliteNativeTransactionActive(db)===inside;
      if(!current())return false;
      const nativeNames=[table,'r2_dawn_one_wood_shift_v1','sqlite_autoindex_'+table+'_1'];
      const schema=(v:string)=>v.replace(/\r\n/g,'\n').trim().replace(/;$/,'')
        .replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ')
        .replace(/^CREATE UNIQUE INDEX IF NOT EXISTS /,'CREATE UNIQUE INDEX ');
      const originalSchema=()=>{
        const source=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+
          'name COLLATE NOCASE IN (?,?,?) OR tbl_name COLLATE NOCASE=?',[...nativeNames,table]);
        const info=db.all(`PRAGMA main.table_list('${table}')`,[]);
        const temp=db.all('SELECT name FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN (?,?,?,?) OR '+
          'tbl_name COLLATE NOCASE IN (?,?)',[...nativeNames,openingTable,table,openingTable]);
        const sourceObject=(type:string,name:string,ddl:string|null)=>source.some(r=>
          r.type===type&&r.name===name&&r.tbl_name===table&&Number.isSafeInteger(r.rootpage)&&
          typeof r.rootpage==='number'&&r.rootpage>0&&
          (ddl===null?r.sql===null:typeof r.sql==='string'&&schema(r.sql)===schema(ddl)));
        return source.length===3&&info.length===1&&info[0]?.schema==='main'&&info[0].name===table&&
          info[0].type==='table'&&info[0].strict===1&&info[0].wr===0&&temp.length===0&&
          sourceObject('table',table,ownTableDdl)&&sourceObject('index',nativeNames[1]!,ownWoodIndexDdl)&&
          sourceObject('index',nativeNames[2]!,null);
      };
      const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
      const schemaVersion=db.get('PRAGMA main.schema_version',[])?.schema_version;
      const changes=db.get('SELECT total_changes() AS n',[])?.n;
      const unchanged=()=>current()&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
        db.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&db.get('SELECT total_changes() AS n',[])?.n===changes;
      if(!Number.isSafeInteger(dataVersion)||!Number.isSafeInteger(schemaVersion)||!Number.isSafeInteger(changes)||
          !originalSchema()||!unchanged())return false;
      const read=()=>db.all(`SELECT b.*,m.phase AS own_phase,m.route AS own_route,m.pending AS own_pending
        FROM main.${table} b JOIN main.${openingTable} m USING(world_save,save_epoch,content_rev,actor)
        WHERE b.world_save=? AND b.save_epoch=? AND b.content_rev=? AND b.actor=? AND b.product=151 LIMIT 2`,owner(actor));
      const rows=read(),row=rows[0];
      if(rows.length!==1||!row||row.visit!==0||!dawnBenchRequest(row.request_id)||row.own_phase!==phase||
          row.own_route!=='workshop'||row.own_pending!==null)return false;
      const receipt=checkedOriginal(actor,row.request_id,row,{phase,route:'workshop',pending:null});
      if(receipt?.result.product!==151||receipt.result.visit!==0||receipt.before===receipt.after)return false;
      const again=read();
      return again.length===1&&Object.keys(again[0]!).length===Object.keys(row).length&&
        Object.entries(row).every(([k,v])=>Object.hasOwn(again[0]!,k)&&Object.is(again[0]![k],v))&&
        originalSchema()&&unchanged();
    }catch{return false;}
  }
  function run(s:S,request:unknown,product:Product) {
    if(held)return uncertain();
    if(busy||!idle())return deny('bench-needs-outer-transaction');
    if(!dawnBenchRequest(request))return deny('bad-action-id');
    busy=true;
    const attempt:{pending?:Candidate}={};
    let readyToCommit=false;
    try {
      const selected=ctx.seat(s);
      if(!selected||!authority.current(s,selected.actor,selected.visit)||!idle())return deny('no-current-dawn-seat');
      const {actor,visit}=selected;
      const outcome=db.transaction(()=>{
        if(!active()||!authority.current(s,actor,visit))throw Error('Changed bench seat');
        const prior=original(actor,request);
        if(prior)return prior.result.product===product&&prior.result.visit===visit?
          prior.result:deny('bench-request-conflict');
        const journal=ctx.journal(actor);
        if(journal.pending!==null)return Object.freeze({status:'workshop-review-required' as const});
        if(product===151&&(journal.phase!==2||journal.route!=='workshop'))return deny('wood-shift-not-selected');
        if(!authorized(s,selected,product))return deny('bench-not-authorized-or-out-of-reach');
        const before=digest(actor);
        attempt.pending={actor,visit,request,product,before,page:journal};
        const plan=room.stageVisitBench(store,actor,product);
        if(!plan.ok){delete attempt.pending;return deny(plan.reason);}
        const {wood,stone,made}=expected(product);
        const spent=new Map(plan.consumed.map(op=>[op.itemId,op.quantity]));
        if(plan.produced!==made||spent.size!==plan.consumed.length||spent.size!==(stone?2:1)||
           spent.get(101)!==wood||(spent.get(106)??0)!==stone)throw Error('Unexpected bench recipe');
        const after=digest(actor);
        if(product===151&&db.run(`UPDATE r2_dawn_opening_v1 SET phase=4 WHERE ${where}
            AND phase=2 AND route='workshop' AND pending IS NULL`,owner(actor)).changes!==1)
          throw Error('Stale wood shift');
        const written=db.run(`INSERT INTO ${table}
          (world_save,save_epoch,content_rev,actor,request_id,visit,room_id,map,station,x,y,product,wood,stone,made,before_hash,after_hash)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [...owner(actor),request,visit,roomId,DAWN_TOWN_VERSION,bench.obj,...bench.at,product,wood,stone,made,before,after]);
        const saved=original(actor,request);
        if(written.changes!==1||!saved||saved.result.product!==product||saved.result.visit!==visit||
           saved.before!==before||saved.after!==after||!authorized(s,selected,product)||
           !plan.current()||digest(actor)!==after||!active())throw Error('Unconfirmed bench transaction');
        attempt.pending.staged={plan,after};
        readyToCommit=true;
        return saved.result;
      });
      const candidate=attempt.pending;
      if(!candidate)return idle()?outcome:deny('bench-store-unavailable');
      held=candidate;
      authority.pause(true);
      return finish(candidate,()=>authority.current(s,actor,visit));
    } catch {
      const candidate=attempt.pending;
      if(candidate) {
        held=candidate;
        if(candidate.product===151&&!readyToCommit){
          // The original outer callback failed before COMMIT. Check only
          // for a confirmed rollback while the original bench is still
          // authorized, before the existing pause blocks ordinary actions.
          try{
            const result=finish(candidate,()=>idle()&&authorized(s,candidate,151)&&idle(),true);
            if(result.status==='denied'&&result.reason==='bench-rolled-back')return result;
          }catch{/* Keep the original pause if readback is unavailable. */}
        }
        authority.pause(true);
        return uncertain();
      }
      return deny('bench-store-unavailable');
    } finally {busy=false;}
  }
  return Object.freeze({run,read,readWoodShift,confirmsOriginalPaidWoodShift,recover,settleRevoked});
}

/** One physical Dawn #502, two independent server-selected operations. Never
 * accept prices, recipes, visit numbers, coordinates or actor ids on the wire. */
import { createHash } from 'node:crypto';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { DAWN_TOWN_SITES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import type { SqliteDb } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import { dawnCreekTransactionState, type FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';

type Product = 151 | 201;
type Seat = {actor:string;visit:number};
type Journal = {phase:number;route:'postal'|'workshop'|null;pending:string|null};
type Plan = Extract<ReturnType<RoomRuntime['stageVisitBench']>,{ok:true}>;
type Candidate = Seat & {request:string;product:Product;plan:Plan;after:string};
export interface DawnBenchAuthority<S> {
  approved(s:S,actor:string,visit:number,product:Product):boolean;
  /** Read-only check of the same live body, current session and durable writer.
   * This check must also be available while gameplay and saves are paused. */
  current(s:S,actor:string,visit:number):boolean;
  pause(value:boolean):void;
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
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    request_id TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit>=0), room_id TEXT NOT NULL,
    map TEXT NOT NULL, station INTEGER NOT NULL CHECK(station=502), x INTEGER NOT NULL, y INTEGER NOT NULL,
    product INTEGER NOT NULL, wood INTEGER NOT NULL, stone INTEGER NOT NULL, made INTEGER NOT NULL,
    before_hash TEXT NOT NULL, after_hash TEXT NOT NULL,
    PRIMARY KEY(world_save,save_epoch,content_rev,actor,request_id),
    CHECK((product=151 AND wood=1 AND stone=0 AND made=2) OR
          (product=201 AND wood=2 AND stone=2 AND made=1))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS r2_dawn_one_wood_shift_v1 ON ${table}
    (world_save,save_epoch,content_rev,actor) WHERE product=151;`);
  let held:Candidate|null=null, busy=false;
  function digest(actor:string) {
    const raw=store.get('users',{id:actor})?.inventory_json;
    if(typeof raw!=='string')throw Error('Missing ordinary inventory');
    return createHash('sha256').update(raw).digest('hex');
  }
  function original(actor:string,request:string) {
    const row=db.get(`SELECT * FROM ${table} WHERE ${where} AND request_id=?`,[...owner(actor),request]);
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
      const page=ctx.journal(actor);
      if(page.phase<4||page.route!=='workshop'||page.pending!==null)throw Error('Unpaired wood receipt');
    }
    const result=Object.freeze({status:'own-bench-receipt' as const,request,visit:row.visit,
      station:bench.obj,product:row.product,produced:made,woodSpent:wood,stoneSpent:stone});
    return {result,after:row.after_hash,before:row.before_hash};
  }
  function authorized(s:S,a:Seat,product:Product) {
    return authority.current(s,a.actor,a.visit)&&authority.approved(s,a.actor,a.visit,product)===true&&
      ctx.atBench(s,a)&&ITEM_BY_ID.get(product)?.station===bench.obj;
  }
  function finish(s:S,c:Candidate) {
    // A receipt and the current writer's exact post-image must both exist.
    // Never restore a guessed quantity, re-run the handler or debit on recovery.
    if(!idle()||!authority.current(s,c.actor,c.visit)||!c.plan.current())return uncertain();
    const row=original(c.actor,c.request);
    if(!row||row.result.visit!==c.visit||row.result.product!==c.product||
       row.after!==c.after||digest(c.actor)!==c.after||!idle()||
       !authority.current(s,c.actor,c.visit)||!c.plan.publish())return uncertain();
    held=null;
    authority.pause(false);
    return row.result;
  }
  function recover(s:S,request:unknown) {
    const c=held;
    if(!c||busy||!dawnBenchRequest(request)||request!==c.request)return deny('no-matching-held-action');
    busy=true;
    try {return finish(s,c);} catch {return uncertain();} finally {busy=false;}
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
  function run(s:S,request:unknown,product:Product) {
    if(held)return uncertain();
    if(busy||!idle())return deny('bench-needs-outer-transaction');
    if(!dawnBenchRequest(request))return deny('bad-action-id');
    busy=true;
    let candidate:Candidate|null=null;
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
        const plan=room.stageVisitBench(store,actor,product);
        if(!plan.ok)return deny(plan.reason);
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
        candidate={actor,visit,request,product,plan,after};
        return saved.result;
      });
      if(!candidate)return idle()?outcome:deny('bench-store-unavailable');
      held=candidate;
      authority.pause(true);
      return finish(s,candidate);
    } catch {
      if(candidate) {
        held=candidate;
        authority.pause(true);
        return uncertain();
      }
      if(!idle())authority.pause(true);
      return deny('bench-store-unavailable');
    } finally {busy=false;}
  }
  return Object.freeze({run,read,recover});
}

import type { SqlConnection, SqliteDb } from './driver.sqlite.ts';
import { observePlayerLedger, readSchemaSql, type PlayerLedgerSnapshot } from './repo.ts';
import type { SwordIssueDraft } from './v1_sword_issues.ts';
import { CLOSED_SWORD_SLOT, CLOSED_SWORD_SLOT_OWNER_KEY, CLOSED_SWORD_SLOT_OWNER_KEY_SQL, CLOSED_SWORD_SLOT_SQL,
  openClosedSwordSlot, type ClosedSwordSlot } from './v1_sword_closed_slot.ts';

const OWNER='v1_sword_custody_owner';
const UNIT='v1_sword_custody_unit';
const ISSUE='v1_sword_source_issue';
const INSTALL='v1_sword_source_installation';
const OWNER_SQL=`CREATE TABLE ${OWNER} (
  actor_id TEXT PRIMARY KEY NOT NULL, epoch INTEGER NOT NULL CHECK(epoch>0),
  revision INTEGER NOT NULL CHECK(revision>0), sword_count INTEGER NOT NULL CHECK(sword_count>=0),
  FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID`;
const UNIT_SQL=`CREATE TABLE ${UNIT} (
  actor_id TEXT NOT NULL, issue_epoch INTEGER NOT NULL CHECK(issue_epoch>0),
  issue_seq INTEGER NOT NULL CHECK(issue_seq>0),
  PRIMARY KEY(issue_epoch,issue_seq), FOREIGN KEY(actor_id) REFERENCES ${OWNER}(actor_id) ON DELETE CASCADE,
  FOREIGN KEY(issue_epoch,issue_seq) REFERENCES ${ISSUE}(epoch,seq) ON DELETE CASCADE
) STRICT, WITHOUT ROWID`;

const withLf=(sql:unknown)=>typeof sql==='string'?sql.replace(/\r\n/g,'\n'):null;
type BaselineWriters=Readonly<{users:string; roomStatusTrigger:string}>;
let baselineWriters:BaselineWriters|undefined;
function expectedBaselineWriters():BaselineWriters {
  if (baselineWriters) return baselineWriters;
  // The original migration's own source, not a second handwritten DDL.
  const sql=withLf(readSchemaSql())!;
  const users=sql.match(/^CREATE TABLE IF NOT EXISTS users \(\n[\s\S]*?^\);/m)?.[0];
  const trigger=sql.match(/^CREATE TRIGGER IF NOT EXISTS trg_rooms_status_change\n[\s\S]*?^END;/m)?.[0];
  if (!users||!trigger) throw Error('Missing original V1 baseline writer definitions');
  baselineWriters=Object.freeze({
    users:users.replace('CREATE TABLE IF NOT EXISTS ','CREATE TABLE ').slice(0,-1),
    roomStatusTrigger:trigger.replace('CREATE TRIGGER IF NOT EXISTS ','CREATE TRIGGER ').slice(0,-1),
  });
  return baselineWriters;
}

function custodyObjects(c:SqlConnection,source:'main'|'temp') {
  const names=[OWNER,UNIT,CLOSED_SWORD_SLOT,CLOSED_SWORD_SLOT_OWNER_KEY];
  return c.all('SELECT type,name,tbl_name,sql FROM '+source+'.sqlite_schema '+
    'WHERE name COLLATE NOCASE IN (?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?)',[...names,...names]);
}

export type SwordCustodyLayout='source-only'|'custody'|'closed-slot';

/** Source-only and old custody files are recognized without an in-place slot upgrade. */
export function readSwordCustodyLayout(c: SqlConnection): SwordCustodyLayout {
  const tables=custodyObjects(c,'main');
  if (custodyObjects(c,'temp').length) throw Error('Shadowed V1 sword custody');
  if (!tables.length) return 'source-only';
  // STRICT WITHOUT ROWID has no separate PK schema index row. The slot's
  // deferred revision reference allows exactly its one named composite index.
  const table=(n:string,sql:string)=>tables.some(r=>r.type==='table'&&r.name===n&&r.tbl_name===n&&r.sql===sql);
  const hasSlot=tables.length===4&&table(CLOSED_SWORD_SLOT,CLOSED_SWORD_SLOT_SQL)&&
    tables.some(r=>r.type==='index'&&r.name===CLOSED_SWORD_SLOT_OWNER_KEY&&r.tbl_name===OWNER&&
      r.sql===CLOSED_SWORD_SLOT_OWNER_KEY_SQL);
  if ((tables.length!==2&&!hasSlot)||!table(OWNER,OWNER_SQL)||!table(UNIT,UNIT_SQL)) {
    throw Error('Unrecognized V1 sword custody schema');
  }
  // The original ledger writer uses unqualified users. Do not authorize a subject whose
  // write could be shadowed, indirectly triggered from another saved asset, or attached.
  const files=c.all('PRAGMA database_list',[]);
  if (files.filter(r=>r.name==='main').length!==1||files.some(r=>r.name!=='main'&&r.name!=='temp')||
      c.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined) {
    throw Error('Unrecognized V1 sword custody connection scope');
  }
  const writers=c.all("SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE type='trigger' OR "+
    'name COLLATE NOCASE IN (?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?)',
    ['users',INSTALL,ISSUE,'users',INSTALL,ISSUE]);
  const expected=expectedBaselineWriters();
  const exactTable=(n:string)=>writers.some(r=>r.type==='table'&&r.name===n&&r.tbl_name===n&&typeof r.sql==='string');
  const pk=(n:string)=>writers.some(r=>r.type==='index'&&r.name==='sqlite_autoindex_'+n+'_1'&&r.tbl_name===n&&r.sql===null);
  if (writers.length!==6||!exactTable('users')||!exactTable(INSTALL)||!exactTable(ISSUE)||
      !pk('users')||!pk(ISSUE)||
      !writers.some(r=>r.type==='table'&&r.name==='users'&&withLf(r.sql)===expected.users)||
      !writers.some(r=>r.type==='trigger'&&r.name==='trg_rooms_status_change'&&r.tbl_name==='rooms'&&
        withLf(r.sql)===expected.roomStatusTrigger)) throw Error('Unrecognized V1 sword custody source writer objects');
  return hasSlot?'closed-slot':'custody';
}

/** Only the fresh source installation calls this in its existing native root. */
export function installSwordCustody(c: SqlConnection): void {
  if (c.nativeTransactionStatusSupported!==true || c.isTransactionActive?.()!==true ||
      c.get('PRAGMA foreign_keys',[])?.foreign_keys!==1 || readSwordCustodyLayout(c)!=='source-only') {
    throw Error('V1 sword custody requires a fresh native source installation');
  }
  c.exec(`${OWNER_SQL};\n${UNIT_SQL};\n${CLOSED_SWORD_SLOT_OWNER_KEY_SQL};\n${CLOSED_SWORD_SLOT_SQL};`);
  if (readSwordCustodyLayout(c)!=='closed-slot') throw Error('V1 closed sword custody schema not confirmed');
}

export type SwordLedgerWrite=Readonly<{source:PlayerLedgerSnapshot; dropped:number}>;
export type SwordLedgerWrites=ReadonlyMap<string,SwordLedgerWrite>;
export type CurrentSwordUnits=Readonly<{
  epoch:number; revision:number; units:readonly Readonly<{epoch:number;seq:number}>[];
  /** Storage-only in the latest fresh private edition; never chooses a unit. */
  closedSlot?:ClosedSwordSlot;
}>;
type Live=Readonly<{
  bag:ReadonlyMap<number,number>|null; current:(()=>boolean)|null;
  count:number; revision:number; units:readonly number[]; dirty:boolean;
}>;
type Materialized=Readonly<{ units:readonly number[]; saved:PlayerLedgerSnapshot }>;

export interface SwordCustodyPlan {
  readonly actors: ReadonlySet<string>;
  accepts(actor:string,written:SwordLedgerWrites):boolean;
  append(issued:readonly SwordIssueDraft[],written:SwordLedgerWrites):void;
  confirm():void;
}
export interface SwordCustody {
  assertWriter(active:boolean):void;
  bindCraft(actor:string,bag:ReadonlyMap<number,number>,current:()=>boolean):void;
  noteNativeWrite(actor:string,bag:ReadonlyMap<number,number>,before:number,after:number,delta:number):void;
  forget(actor:string):void;
  prepare(ledgers:ReadonlyMap<string,PlayerLedgerSnapshot>):SwordCustodyPlan|null;
  /** Internal current logical-player read. No raw wire client or equipment consumer. */
  read(actor:string,bag:ReadonlyMap<number,number>):CurrentSwordUnits|null;
}

const uint=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const itemCount=(items:ReadonlyMap<number,number>)=>items.get(711)??0;

/** Match real positive counts + total; zero entry removal is the only acceptable loss. */
function verifiedInventory(saved:PlayerLedgerSnapshot,current:PlayerLedgerSnapshot):number|null {
  if (!uint(current.total) || saved.total!==current.total) return null;
  let sum=0, positive=0, zero=0;
  for (const [id,qty] of current.counts) {
    if (!uint(id)||id===0||!uint(qty)) return null;
    if (qty===0) { zero++; continue; }
    if (saved.counts.get(id)!==qty) return null;
    positive++; sum+=qty;
  }
  return positive===saved.counts.size && sum===current.total ? zero : null;
}

export function openSwordCustody(db:SqliteDb,epoch:number,owns:(active:boolean)=>boolean):SwordCustody|null {
  const c=db.connection();
  const native=(active:boolean)=>db.connection()===c&&owns(active)&&c.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
    c.get('PRAGMA writable_schema',[])?.writable_schema===0&&c.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0;
  if (!native(false)) throw Error('V1 sword custody requires its original source writer');
  const layout=readSwordCustodyLayout(c);
  if (layout==='source-only') return null;
  const slot=layout==='closed-slot'?openClosedSwordSlot(c,epoch,native):null;
  type SlotVersion=ReturnType<NonNullable<typeof slot>['afterReplacingOwner']>;
  const byActor=new Map<string,Live>();
  let revision=0, disabled=false;
  const empty=Object.freeze([] as number[]);
  const next=()=>{
    if (revision>=Number.MAX_SAFE_INTEGER) { disabled=true; byActor.clear(); return 0; }
    return ++revision;
  };
  const inScope=(s:Live):boolean=>!!s.bag&&s.current?.()===true&&itemCount(s.bag)===s.count;
  const getOwner=(actor:string)=>c.get(`SELECT epoch,revision,sword_count FROM main.${OWNER} WHERE actor_id=?`,[actor]);
  const forget=(actor:string)=>{
    const old=byActor.get(actor);
    if (!old||!old.bag||disabled) return;
    const rev=next();
    if (rev) byActor.set(actor,{bag:null,current:null,count:0,revision:rev,units:empty,dirty:true});
  };
  const sameStored=(actor:string,s:Live,units:readonly number[]):boolean=>{
    const row=getOwner(actor);
    if (row?.epoch!==epoch||row.revision!==s.revision||row.sword_count!==s.count) return false;
    const out=c.all(`SELECT unit.issue_epoch,unit.issue_seq,issue.actor_id AS issue_owner,
      issue.item_id,issue.ordinal FROM main.${UNIT} AS unit
      LEFT JOIN main.${ISSUE} AS issue ON issue.epoch=unit.issue_epoch AND issue.seq=unit.issue_seq
      WHERE unit.actor_id=? ORDER BY unit.issue_seq`,[actor]);
    return out.length===units.length&&out.every((r,i)=>r.issue_epoch===epoch&&r.issue_seq===units[i]&&
      r.issue_owner===actor&&r.item_id===711&&r.ordinal===1);
  };
  function readCanonical(actor:string, s:Live, receipt:PlayerLedgerSnapshot):number|null {
    if (!inScope(s)||itemCount(receipt.counts)!==s.count) return null;
    const v=observePlayerLedger(db,actor);
    if (v.kind!=='canonical-positive' && v.kind!=='canonical-empty') return null;
    // Receipt must represent the very same live bag, not another snapshot with a sword count.
    if (verifiedInventory(v.ledger,{...receipt,counts:s.bag!})===null) return null;
    return verifiedInventory(v.ledger,receipt);
  }
  return Object.freeze({
    assertWriter(active:boolean){
      try { if (native(active)) return; } catch { /* Unknown schema/connection cannot issue a witness. */ }
      for (const actor of byActor.keys()) forget(actor);
      throw Error('Unconfirmed V1 sword custody source writer');
    },
    bindCraft(actor:string,bag:ReadonlyMap<number,number>,current:()=>boolean){
      const count=itemCount(bag), old=byActor.get(actor);
      if (disabled||!actor||!current()||!uint(count)||count===0) { forget(actor); return; }
      if (old?.bag===bag&&inScope(old)) return;
      const rev=next();
      if (rev) byActor.set(actor,{bag,current,count,revision:rev,units:empty,dirty:true});
    },
    noteNativeWrite(actor:string,bag:ReadonlyMap<number,number>,before:number,after:number,delta:number){
      const old=byActor.get(actor);
      if (!old||disabled) return;
      if (!uint(before)||!uint(after)||!Number.isSafeInteger(delta)||before+delta!==after||
          old.bag!==bag||old.count!==before||old.current?.()!==true||itemCount(bag)!==after) { forget(actor); return; }
      if (before===after) return;
      const rev=next();
      if (rev) byActor.set(actor,{...old,count:after,revision:rev,dirty:true,units:after<before?empty:old.units});
    },
    forget,
    prepare(ledgers:ReadonlyMap<string,PlayerLedgerSnapshot>):SwordCustodyPlan|null{
      if (disabled) return null;
      // A lost actor basis is retired even when the original exporter omits a missing or zero bag.
      for (const [actor,s] of byActor) if (s.bag&&!inScope(s)) forget(actor);
      const states=new Map([...byActor].filter(([,s])=>s.dirty));
      if (!states.size||disabled) return null;
      let materialized:Map<string,Materialized|null>|null=null;
      const slotVersions=new Map<string,SlotVersion>();
      const pinned=(actor:string,s:Live)=>byActor.get(actor)===s&&!disabled;
      const accepts=(actor:string,written:SwordLedgerWrites)=>{
        const s=states.get(actor), ledger=ledgers.get(actor), receipt=written.get(actor);
        if (!s||!pinned(actor,s)||!ledger||receipt?.source!==ledger) return false;
        const zero=readCanonical(actor,s,ledger);
        return zero!==null&&receipt.dropped===zero;
      };
      return {
        actors:new Set(states.keys()),
        accepts,
        append(issued:readonly SwordIssueDraft[],written:SwordLedgerWrites){
          if (!native(true)||materialized!==null) throw Error('V1 sword custody requires its original asset root');
          const issuedTo=new Map<string,number[]>();
          for (const d of issued) {
            const seqs=issuedTo.get(d.actor)??[];
            seqs.push(d.seq); issuedTo.set(d.actor,seqs);
          }
          const done=new Map<string,Materialized|null>();
          for (const [actor,s] of states) {
            if (!pinned(actor,s)) throw Error('V1 sword custody changed inside checkpoint');
            const additions=issuedTo.get(actor)??empty;
            const ledger=ledgers.get(actor);
            const good=ledger!==undefined&&accepts(actor,written);
            if (!good&&additions.length) throw Error('V1 sword issue lost exact native custody after write');
            const units=good?Object.freeze([...s.units,...additions].sort((a,b)=>a-b)):empty;
            if (units.length>s.count||new Set(units).size!==units.length) throw Error('Invalid V1 sword custody unit set');
            const beforeSlot=slot?.beforeReplacingOwner(actor)??null;
            if (c.run(`DELETE FROM main.${OWNER} WHERE actor_id=?`,[actor]).changes>1)
              throw Error('V1 sword custody owner is not unique');
            if (good) {
              if (c.run(`INSERT INTO main.${OWNER}(actor_id,epoch,revision,sword_count) VALUES(?,?,?,?)`,
                [actor,epoch,s.revision,s.count]).changes!==1) throw Error('V1 sword custody owner did not write once');
              for (const seq of units) {
                if (c.run(`INSERT INTO main.${UNIT}(actor_id,issue_epoch,issue_seq)
                  SELECT actor_id,epoch,seq FROM main.${ISSUE} WHERE actor_id=? AND epoch=? AND seq=? AND item_id=711 AND ordinal=1`,
                  [actor,epoch,seq]).changes!==1) throw Error('V1 sword custody lacks its own historical issue');
              }
              done.set(actor,{units,saved:ledger});
            } else {
              done.set(actor,null);
            }
            // Old slot FK is deferred: it follows this exact new custody row
            // or drops its witness before the original checkpoint commits.
            if (slot) slotVersions.set(actor,slot.afterReplacingOwner(actor,beforeSlot,good?s.revision:null));
          }
          if (!native(true)) throw Error('V1 sword custody writer changed in checkpoint');
          materialized=done;
        },
        confirm(){
          if (!native(false)||materialized===null) throw Error('Unknown V1 sword custody commit');
          for (const [actor,s] of states) {
            const result=materialized.get(actor);
            if (!pinned(actor,s)||result===undefined||(result===null
                ? getOwner(actor)!==undefined || c.get(`SELECT 1 FROM main.${UNIT} WHERE actor_id=? LIMIT 1`,[actor])!==undefined
                : !sameStored(actor,s,result.units)||readCanonical(actor,s,result.saved)===null)) {
              throw Error('V1 sword custody did not read back after commit');
            }
            const v=slotVersions.get(actor);
            if (slot&&(v===undefined||!slot.committed(actor,v))) throw Error('Closed sword slot did not read back after commit');
          }
          if (!native(false)) throw Error('V1 sword custody writer changed after checkpoint');
          for (const [actor,s] of states) {
            const result=materialized.get(actor);
            if (result) byActor.set(actor,{...s,units:result.units,dirty:false});
            else byActor.delete(actor);
          }
        },
      };
    },
    read(actor:string,bag:ReadonlyMap<number,number>):CurrentSwordUnits|null{
      const s=byActor.get(actor);
      if (!s||s.dirty||disabled) return null;
      try {
        const saved=s.bag===bag&&inScope(s)&&native(false)?observePlayerLedger(db,actor):null;
        if (saved && (saved.kind==='canonical-positive'||saved.kind==='canonical-empty') &&
            itemCount(saved.ledger.counts)===s.count&&sameStored(actor,s,s.units)&&native(false)&&inScope(s)) {
          const closedSlot=slot?.readCurrent(actor,s.revision);
          if (slot&&closedSlot==null) { forget(actor); return null; }
          if (!inScope(s)) { forget(actor); return null; }
          const units=Object.freeze(s.units.map(seq=>Object.freeze({epoch,seq})));
          return Object.freeze({epoch,revision:s.revision,units,...(closedSlot?{closedSlot}:{})});
        }
      } catch { /* Treat a real read failure as unknown, never as an empty slot. */ }
      forget(actor);
      return null;
    },
  });
}

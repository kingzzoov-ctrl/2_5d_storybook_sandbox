import type { SqlConnection, SqliteDb } from './driver.sqlite.ts';
import { observePlayerLedger, type NativePlayerLedgerWriteObserver, type PlayerLedgerSnapshot } from './repo.ts';
import { installSwordCustody, openSwordCustody, readSwordCustodyLayout,
  type SwordCustody, type SwordCustodyLayout } from './v1_sword_custody.ts';

export const V1_SWORD_SAVE_MARKER = 'v1_sword_source_installation';
const ISSUES = 'v1_sword_source_issue';
const FORMAT = 'ordinary-v1-sword-source@1';
const SLOT_FORMAT = 'ordinary-v1-sword-source-closed-slot@1';
const installSql=(format:typeof FORMAT|typeof SLOT_FORMAT)=>`CREATE TABLE ${V1_SWORD_SAVE_MARKER} (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), room_id TEXT NOT NULL,
  format TEXT NOT NULL CHECK(format='${format}'),
  epoch INTEGER NOT NULL CHECK(epoch>=0)
) STRICT`;
const ISSUE_SQL = `CREATE TABLE ${ISSUES} (
  epoch INTEGER NOT NULL CHECK(epoch>0), seq INTEGER NOT NULL CHECK(seq>0), actor_id TEXT NOT NULL,
  frame INTEGER NOT NULL CHECK(frame>=0), count_after INTEGER NOT NULL CHECK(count_after>0),
  item_id INTEGER NOT NULL CHECK(item_id=711), ordinal INTEGER NOT NULL CHECK(ordinal=1),
  PRIMARY KEY(epoch,seq), FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE CASCADE
) STRICT`;

export type SwordSaveMode = 'create' | 'resume';
export interface SwordIssueDraft {
  readonly actor: string;
  readonly seq: number;
  readonly frame: number;
  readonly countAfter: number;
}

/** A room prepares one attachment for its original ordinary asset transaction. */
export interface SwordCheckpoint {
  readonly assertCustodyRoot?: (active:boolean)=>void;
  readonly observeSavedLedger?: NativePlayerLedgerWriteObserver;
  append(): void;
  confirm(): void;
}

export interface SwordSourceWriter {
  readonly db: SqliteDb;
  readonly roomId: string;
  readonly epoch: number;
  readonly custody: SwordCustody | null;
  allocate(actor: string, frame: number, countAfter: number): SwordIssueDraft;
  append(pending: readonly SwordIssueDraft[], ledgers: ReadonlyMap<string, PlayerLedgerSnapshot>): void;
  confirms(pending: readonly SwordIssueDraft[]): boolean;
}

function sameBag(saved: PlayerLedgerSnapshot, current: PlayerLedgerSnapshot): boolean {
  if (saved.total !== current.total) return false;
  let n=0;
  for (const [id,count] of current.counts) {
    if (!Number.isSafeInteger(id) || id<=0 || !Number.isSafeInteger(count) || count<0) return false;
    if (count>0) { n++; if (saved.counts.get(id)!==count) return false; }
  }
  return saved.counts.size===n;
}

const openedWriters = new WeakSet<SwordSourceWriter>();
export function isSwordSourceWriter(writer: SwordSourceWriter): boolean {
  return openedWriters.has(writer);
}

function nativePhase(c: SqlConnection, active: boolean): boolean {
  return c.nativeTransactionStatusSupported===true && c.isTransactionActive?.()===active &&
    c.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive';
}

export type SwordSourceStamp=Readonly<{epoch:number; layout:SwordCustodyLayout}>;
const sameStamp=(a:SwordSourceStamp,b:SwordSourceStamp)=>a.epoch===b.epoch&&a.layout===b.layout;
const formatFor=(layout:SwordCustodyLayout)=>layout==='closed-slot'?SLOT_FORMAT:FORMAT;

/** Read-only exact format, layout and room check before any normal boot write. */
export function readSwordSourceStamp(c:SqlConnection,roomId:string,allowUnclaimed=false):SwordSourceStamp {
  const schema=(name:string)=>c.get("SELECT sql FROM main.sqlite_master WHERE type='table' AND name=?",[name])?.sql;
  const layout=readSwordCustodyLayout(c), format=formatFor(layout);
  if (schema(V1_SWORD_SAVE_MARKER)!==installSql(format)||schema(ISSUES)!==ISSUE_SQL||
      c.get("SELECT 1 FROM main.sqlite_master WHERE type='trigger' AND tbl_name IN (?,?) LIMIT 1",
        [V1_SWORD_SAVE_MARKER,ISSUES])!==undefined) throw Error('Unrecognized V1 sword source schema');
  const old=c.get(`SELECT room_id,format,epoch FROM main.${V1_SWORD_SAVE_MARKER} WHERE singleton=1`,[]), n=old?.epoch;
  if (!roomId||old===undefined||old.room_id!==roomId||old.format!==format||typeof n!=='number'||
      !Number.isSafeInteger(n)||n<(allowUnclaimed?0:1)) throw Error('Wrong V1 sword installation');
  return Object.freeze({epoch:n,layout});
}

function advanceSwordEpoch(c:SqlConnection,roomId:string,expected:SwordSourceStamp,allowUnclaimed:boolean):number {
  if (!nativePhase(c,true)||!sameStamp(readSwordSourceStamp(c,roomId,allowUnclaimed),expected)||
      expected.epoch>=Number.MAX_SAFE_INTEGER) throw Error('V1 sword writer epoch is not current');
  if (c.run(`UPDATE main.${V1_SWORD_SAVE_MARKER} SET epoch=? WHERE singleton=1 AND room_id=? AND format=? AND epoch=?`,
    [expected.epoch+1,roomId,formatFor(expected.layout),expected.epoch]).changes!==1) {
    throw Error('V1 sword writer epoch did not advance');
  }
  return expected.epoch+1;
}

/** This must be the first write on an existing known edition, before the wrapper runs its PRAGMAs. */
export function claimSwordSourceResume(c:SqlConnection,roomId:string,expected:SwordSourceStamp):number {
  if (!nativePhase(c,false)||!sameStamp(readSwordSourceStamp(c,roomId),expected)||expected.epoch>=Number.MAX_SAFE_INTEGER) {
    throw Error('Unknown V1 sword writer');
  }
  const epoch=c.transaction(()=>advanceSwordEpoch(c,roomId,expected,false));
  if (!nativePhase(c,false)||!sameStamp(readSwordSourceStamp(c,roomId),{epoch,layout:expected.layout})) {
    throw Error('V1 sword writer resume not confirmed');
  }
  return epoch;
}

const writerDatabases = new WeakSet<SqliteDb>();

/** Local-to-this-save #711 history, and optional current-epoch custody on a new private save. No equipment. */
export function openSwordSourceWriter(db: SqliteDb, roomId: string, resumedEpoch: number | null): SwordSourceWriter {
  const c=db.connection();
  const phase=(active:boolean) => db.connection()===c && nativePhase(c,active);
  if (!roomId || !phase(false) || writerDatabases.has(db)) throw Error('Unknown V1 sword writer');
  const epoch=resumedEpoch ?? db.transaction(()=>{
    if (!phase(true)) throw Error('V1 sword writer did not enter its native root');
    if (c.get('SELECT id FROM main.users LIMIT 1',[]) || c.get('SELECT id FROM main.rooms LIMIT 1',[])) {
      throw Error('V1 sword source must start on a fresh save');
    }
    c.exec(`${installSql(SLOT_FORMAT)};\n${ISSUE_SQL};`);
    if (c.run(`INSERT INTO main.${V1_SWORD_SAVE_MARKER}(singleton,room_id,format,epoch) VALUES(1,?,?,0)`,
      [roomId,SLOT_FORMAT]).changes!==1) throw Error('V1 sword installation did not write once');
    installSwordCustody(c);
    return advanceSwordEpoch(c,roomId,{epoch:0,layout:'closed-slot'},true);
  });
  const initial=readSwordSourceStamp(c,roomId);
  const owns=(active:boolean) => {
    if (!phase(active)) return false;
    if (initial.layout!=='source-only') return sameStamp(readSwordSourceStamp(c,roomId),initial);
    const m=c.get(`SELECT room_id,format,epoch FROM main.${V1_SWORD_SAVE_MARKER} WHERE singleton=1`,[]);
    return m!==undefined && m.room_id===roomId && m.format===FORMAT && m.epoch===epoch;
  };
  if (initial.epoch!==epoch || !owns(false)) throw Error('V1 sword writer initialization not confirmed');
  let seq=0;
  const issued=new WeakSet<SwordIssueDraft>();
  const read=(d:SwordIssueDraft) => c.get(`SELECT actor_id,frame,count_after,item_id,ordinal FROM main.${ISSUES} WHERE epoch=? AND seq=?`,[epoch,d.seq]);
  const writer: SwordSourceWriter = {
    db,roomId,epoch,custody:openSwordCustody(db,epoch,owns),
    allocate(actor,frame,countAfter) {
      if (!actor || !Number.isSafeInteger(frame) || frame<0 || !Number.isSafeInteger(countAfter) || countAfter<1 || seq>=Number.MAX_SAFE_INTEGER) {
        throw Error('Invalid V1 sword craft basis');
      }
      const d=Object.freeze({actor,seq:++seq,frame,countAfter});
      issued.add(d);
      return d;
    },
    append(pending,ledgers) {
      if (!owns(true)) throw Error('V1 sword issue requires its original write transaction');
      const latest=new Map<string,SwordIssueDraft>();
      for (const d of pending) {
        const old=latest.get(d.actor);
        if (!issued.has(d) || (old && (d.seq<=old.seq || d.countAfter!==old.countAfter+1))) throw Error('Invalid new sword issue chain');
        latest.set(d.actor,d);
      }
      for (const d of latest.values()) {
        const delivered=ledgers.get(d.actor);
        const saved=observePlayerLedger(db,d.actor);
        if (delivered===undefined || delivered.counts.get(711)!==d.countAfter ||
            saved.kind!=='canonical-positive' || !sameBag(saved.ledger,delivered)) {
          throw Error('V1 sword issue has no exact saved personal bag');
        }
      }
      for (const d of pending) {
        if (c.run(`INSERT INTO main.${ISSUES}(epoch,seq,actor_id,frame,count_after,item_id,ordinal) VALUES(?,?,?,?,?,711,1)`,
          [epoch,d.seq,d.actor,d.frame,d.countAfter]).changes!==1) throw Error('V1 sword issue did not write once');
      }
      if (!owns(true)) throw Error('V1 sword writer changed before commit');
    },
    confirms(pending) {
      if (!owns(false)) return false;
      return pending.every(d=>{
        const row=read(d);
        return issued.has(d) && row!==undefined && row.actor_id===d.actor && row.frame===d.frame &&
          row.count_after===d.countAfter && row.item_id===711 && row.ordinal===1;
      });
    },
  };
  writerDatabases.add(db);
  openedWriters.add(writer);
  return Object.freeze(writer);
}

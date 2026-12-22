import type { SqlConnection } from './driver.sqlite.ts';

export const CLOSED_SWORD_SLOT = 'v1_sword_closed_weapon_slot';
export const CLOSED_SWORD_SLOT_OWNER_KEY = 'v1_sword_closed_slot_owner_revision';
const OWNER = 'v1_sword_custody_owner';
export const CLOSED_SWORD_SLOT_OWNER_KEY_SQL =
  `CREATE UNIQUE INDEX ${CLOSED_SWORD_SLOT_OWNER_KEY} ON ${OWNER}(actor_id,epoch,revision)`;
export const CLOSED_SWORD_SLOT_SQL = `CREATE TABLE ${CLOSED_SWORD_SLOT} (
  actor_id TEXT PRIMARY KEY NOT NULL, slot_key TEXT NOT NULL CHECK(slot_key='main-hand'),
  writer_epoch INTEGER NOT NULL CHECK(writer_epoch>0), slot_revision INTEGER NOT NULL CHECK(slot_revision>0),
  state TEXT NOT NULL CHECK(state IN ('closed-empty','unconfirmed')),
  custody_epoch INTEGER, custody_revision INTEGER,
  equipped_issue_epoch INTEGER CHECK(equipped_issue_epoch IS NULL),
  equipped_issue_seq INTEGER CHECK(equipped_issue_seq IS NULL),
  CHECK((state='closed-empty' AND custody_epoch IS NOT NULL AND custody_epoch=writer_epoch AND
          custody_revision IS NOT NULL AND custody_revision>0) OR
        (state='unconfirmed' AND custody_epoch IS NULL AND custody_revision IS NULL)),
  FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(actor_id,custody_epoch,custody_revision) REFERENCES ${OWNER}(actor_id,epoch,revision)
    DEFERRABLE INITIALLY DEFERRED
) STRICT, WITHOUT ROWID`;

type SlotVersion = Readonly<{ writerEpoch:number; revision:number; custodyRevision:number|null }>;
export type ClosedSwordSlot = Readonly<{
  slot:'main-hand'; state:'closed-empty'; equipped:null;
  writerEpoch:number; revision:number; custodyRevision:number;
}>;
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const state=(revision:number|null)=>revision===null?'unconfirmed':'closed-empty';

/** This attachment has no action or setter for equipped identity. The only
 * possible committed state is a closed slot against one exact custody owner,
 * or unknown with no borrowed witness. */
export function openClosedSwordSlot(c:SqlConnection,epoch:number,native:(active:boolean)=>boolean) {
  function read(actor:string):SlotVersion|null {
    const r=c.get(`SELECT slot_key,writer_epoch,slot_revision,state,custody_epoch,custody_revision,
      equipped_issue_epoch,equipped_issue_seq FROM main.${CLOSED_SWORD_SLOT} WHERE actor_id=?`,[actor]);
    if (!r) return null;
    if (r.slot_key!=='main-hand'||!positive(r.writer_epoch)||r.writer_epoch>epoch||!positive(r.slot_revision)||
        r.equipped_issue_epoch!==null||r.equipped_issue_seq!==null) throw Error('Unknown closed sword slot row');
    if (r.state==='unconfirmed'&&r.custody_epoch===null&&r.custody_revision===null) {
      return {writerEpoch:r.writer_epoch,revision:r.slot_revision,custodyRevision:null};
    }
    const owner=c.get(`SELECT epoch,revision FROM main.${OWNER} WHERE actor_id=?`,[actor]);
    if (r.state!=='closed-empty'||r.custody_epoch!==r.writer_epoch||!positive(r.custody_revision)||
        !owner||owner.epoch!==r.writer_epoch||owner.revision!==r.custody_revision) throw Error('Closed sword slot lost its own custody revision');
    return {writerEpoch:r.writer_epoch,revision:r.slot_revision,custodyRevision:r.custody_revision};
  }
  function same(actor:string,expected:SlotVersion|null) {
    const found=read(actor);
    return expected===null?found===null:found!==null&&found.writerEpoch===expected.writerEpoch&&
      found.revision===expected.revision&&found.custodyRevision===expected.custodyRevision;
  }
  return Object.freeze({
    beforeReplacingOwner(actor:string) {
      if (!native(true)) throw Error('Closed sword slot needs the same native asset root');
      return read(actor);
    },
    afterReplacingOwner(actor:string, previous:SlotVersion|null, custodyRevision:number|null):SlotVersion|null {
      if (!native(true)) throw Error('Closed sword slot needs the same native asset root');
      if (previous===null&&custodyRevision===null) {
        if (!same(actor,null)) throw Error('Unexpected closed sword slot row in checkpoint');
        return null; // no slot or confirmed-empty badge for an unknown first actor
      }
      if (previous?.revision===Number.MAX_SAFE_INTEGER||(custodyRevision!==null&&!positive(custodyRevision)))
        throw Error('Closed sword slot revision exhausted');
      const slot:SlotVersion={writerEpoch:epoch,revision:(previous?.revision??0)+1,custodyRevision};
      const custodyEpoch=custodyRevision===null?null:epoch;
      const changed=previous===null?
        c.run(`INSERT INTO main.${CLOSED_SWORD_SLOT}
          (actor_id,slot_key,writer_epoch,slot_revision,state,custody_epoch,custody_revision)
          VALUES(?,'main-hand',?,?,?,?,?)`,
          [actor,epoch,slot.revision,state(custodyRevision),custodyEpoch,custodyRevision]).changes:
        c.run(`UPDATE main.${CLOSED_SWORD_SLOT} SET writer_epoch=?,slot_revision=?,state=?,custody_epoch=?,custody_revision=?
          WHERE actor_id=? AND writer_epoch=? AND slot_revision=?`,
          [epoch,slot.revision,state(custodyRevision),custodyEpoch,custodyRevision,actor,previous.writerEpoch,previous.revision]).changes;
      if (changed!==1||!same(actor,slot)) throw Error('Closed sword slot did not write its own revision');
      return slot;
    },
    committed(actor:string,expected:SlotVersion|null):boolean {
      return native(false)&&same(actor,expected);
    },
    readCurrent(actor:string,custodyRevision:number):ClosedSwordSlot|null {
      const slot=native(false)?read(actor):null;
      if (!slot||slot.writerEpoch!==epoch||slot.custodyRevision!==custodyRevision||!native(false)) return null;
      return Object.freeze({slot:'main-hand',state:'closed-empty',equipped:null,
        writerEpoch:slot.writerEpoch,revision:slot.revision,custodyRevision});
    },
  });
}

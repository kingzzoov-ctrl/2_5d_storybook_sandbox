import type { SqlConnection } from './driver.sqlite.ts';
import { parseOriginalWindShiftOrderJournal } from './r2_original_wind_shift_order_journal.ts';
import type { WindShiftOrderScope } from '../quests/r2_original_wind_shift_order_story.ts';

export const ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_TABLE='r2_original_wind_shift_order_journal_v1';
export const ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_SCHEMA=`CREATE TABLE r2_original_wind_shift_order_journal_v1 (
  slot INTEGER PRIMARY KEY NOT NULL CHECK(slot=1),
  room_id TEXT NOT NULL, owner_id TEXT NOT NULL, world_save_id TEXT NOT NULL, save_epoch TEXT NOT NULL,
  installation TEXT NOT NULL, appointment_version TEXT NOT NULL, body TEXT NOT NULL
) STRICT`;
export const ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_CAS=`UPDATE r2_original_wind_shift_order_journal_v1 SET body=?
WHERE slot=1 AND room_id=? AND owner_id=? AND world_save_id=? AND save_epoch=? AND installation=?
AND appointment_version=? AND body=?`;
export function originalWindShiftOrderJournalKey(s:WindShiftOrderScope){
  return [s.roomId,s.ownerId,s.worldSaveId,s.saveEpoch,s.installation,s.appointmentVersion] as const;
}
export function readOriginalWindShiftOrderJournal(raw:SqlConnection,s:WindShiftOrderScope){
  try{
    const rows=raw.all('SELECT * FROM main.r2_original_wind_shift_order_journal_v1',[]);
    if(rows.length!==1)return null;
    const row=rows[0];
    return row.slot===1&&row.room_id===s.roomId&&row.owner_id===s.ownerId&&row.world_save_id===s.worldSaveId&&
      row.save_epoch===s.saveEpoch&&row.installation===s.installation&&row.appointment_version===s.appointmentVersion?
      parseOriginalWindShiftOrderJournal(s,row.body):null;
  }catch{return null;}
}
export function installOriginalWindShiftOrderJournal(raw:SqlConnection,s:WindShiftOrderScope):void{
  raw.exec(ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_SCHEMA);
  const result=raw.run(`INSERT INTO r2_original_wind_shift_order_journal_v1
    (slot,room_id,owner_id,world_save_id,save_epoch,installation,appointment_version,body)
    VALUES (1,?,?,?,?,?,?,'[]')`,[...originalWindShiftOrderJournalKey(s)]);
  if(result.changes!==1||!readOriginalWindShiftOrderJournal(raw,s))throw new Error('wind journal not installed');
}

/** Selected Sugar local file only; all three physical slots are owned by
 * this installation and indexed by actual fixture identity. */
export const SUGAR_OWN_LOCAL_JOURNAL_TABLE='r2_sugar_own_local_journal_v1';
export const SUGAR_OWN_LOCAL_SLOTS_TABLE='r2_sugar_own_local_slots_v1';
export const SUGAR_OWN_LOCAL_OVEN_TABLE='r2_sugar_own_local_oven_v1';
export const SUGAR_OWN_LOCAL_RESIDENTS_TABLE='r2_sugar_own_local_residents_v1';
export const SUGAR_OWN_LOCAL_JOURNAL_DDL='CREATE TABLE '+SUGAR_OWN_LOCAL_JOURNAL_TABLE+
  ' (slot INTEGER PRIMARY KEY CHECK(slot=1), world_save TEXT NOT NULL, save_epoch TEXT NOT NULL,'+
  ' owner_id TEXT NOT NULL, installation TEXT NOT NULL, room_id TEXT NOT NULL, terrain_epoch TEXT NOT NULL, body TEXT NOT NULL) STRICT';
export const SUGAR_OWN_LOCAL_SLOTS_DDL='CREATE TABLE '+SUGAR_OWN_LOCAL_SLOTS_TABLE+
  ' (slot INTEGER PRIMARY KEY CHECK(slot BETWEEN 1 AND 3), kind TEXT NOT NULL, source_ref TEXT NOT NULL,'+
  ' revision INTEGER NOT NULL CHECK(revision>=0), lot_ref TEXT, item_id INTEGER, quantity INTEGER NOT NULL,'+
  " CHECK((slot=1 AND kind='north') OR (slot=2 AND kind='south') OR (slot=3 AND kind='receiving')),"+
  ' CHECK((lot_ref IS NULL AND item_id IS NULL AND quantity=0) OR (lot_ref IS NOT NULL AND item_id=602 AND quantity=1))) STRICT';
export const SUGAR_OWN_LOCAL_OVEN_DDL='CREATE TABLE '+SUGAR_OWN_LOCAL_OVEN_TABLE+
  ' (slot INTEGER PRIMARY KEY CHECK(slot=1), source_ref TEXT NOT NULL, lot_ref TEXT,'+
  " state TEXT NOT NULL CHECK((state='ready' AND lot_ref IS NULL) OR (state='spent' AND lot_ref IS NOT NULL))) STRICT";
export const SUGAR_OWN_LOCAL_RESIDENTS_DDL='CREATE TABLE '+SUGAR_OWN_LOCAL_RESIDENTS_TABLE+
  ' (slot INTEGER PRIMARY KEY CHECK(slot BETWEEN 1 AND 2), source_ref TEXT NOT NULL, person_ref TEXT NOT NULL,'+
  ' body TEXT NOT NULL) STRICT';
export const SUGAR_OWN_LOCAL_JOURNAL_EMPTY='[]';

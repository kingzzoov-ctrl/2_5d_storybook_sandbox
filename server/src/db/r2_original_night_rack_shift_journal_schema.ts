/** Sole selected original owner-local Night Kiln rack/shift journal schema.
 * The old rehearsal and ordinary migrations do not install this table. */
export const ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE = 'r2_original_night_rack_shift_journal_v1';
export const ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_DDL =
  'CREATE TABLE ' + ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE + ' (' +
  'slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, installation TEXT NOT NULL, ' +
  'owner_id TEXT NOT NULL, room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, ' +
  'binding_digest TEXT NOT NULL, map_version TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit=0), ' +
  'revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 10), journal TEXT NOT NULL) STRICT';

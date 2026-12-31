/** Only the explicit owner-local original Salt solo beacon file can install
 * this schema, under its fresh native install root. No legacy table or
 * default migration imports this declaration. */
export const ORIGINAL_SALT_BEACON_MECHANICAL_TABLE = 'r2_original_salt_beacon_mechanical_v1';
export const ORIGINAL_SALT_BEACON_MECHANICAL_DDL = 'CREATE TABLE ' + ORIGINAL_SALT_BEACON_MECHANICAL_TABLE + ' (' +
  'slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, installation TEXT NOT NULL, ' +
  'owner_id TEXT NOT NULL, room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, ' +
  'binding_digest TEXT NOT NULL, map_version TEXT NOT NULL, visit INTEGER NOT NULL CHECK(visit=0), ' +
  'revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 8), journal TEXT NOT NULL) STRICT';

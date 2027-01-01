/** Exact, inert DDL for the independently selected Salt original archive.
 * The selected native file is the only installer of this table. */
export const ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE='r2_original_salt_beacon_archive_v1';
export const ORIGINAL_SALT_OWN_BEACON_ARCHIVE_DDL='CREATE TABLE '+ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE+
  ' (sequence INTEGER PRIMARY KEY CHECK(sequence BETWEEN 1 AND 3), payload TEXT NOT NULL CHECK(length(payload) BETWEEN 1 AND 65536)) STRICT';

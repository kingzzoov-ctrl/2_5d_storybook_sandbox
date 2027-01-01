export const ARCHIVE_CASE_RELAY_JOURNAL='r2_original_archive_case_relay_journal_v1';
export const ARCHIVE_CASE_RELAY_MARKER='r2_original_archive_case_relay_file_v1';
export const ARCHIVE_CASE_RELAY_JOURNAL_DDL='CREATE TABLE '+ARCHIVE_CASE_RELAY_JOURNAL+
  ' (slot INTEGER PRIMARY KEY CHECK(slot=1), world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, owner_id TEXT NOT NULL,'+
  ' room_id TEXT NOT NULL, installation TEXT NOT NULL, body TEXT NOT NULL) STRICT';
export const ARCHIVE_CASE_RELAY_MARKER_DDL='CREATE TABLE '+ARCHIVE_CASE_RELAY_MARKER+
  ' (slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL, map_version TEXT NOT NULL, format TEXT NOT NULL,'+
  ' owner_id TEXT NOT NULL, room_id TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, installation TEXT NOT NULL,'+
  ' binding_digest TEXT NOT NULL, physical_digest TEXT NOT NULL, boot INTEGER NOT NULL CHECK(boot>=0),'+
  " state TEXT NOT NULL CHECK(state IN ('installing','live','terminal')), terminal TEXT,"+
  " CHECK((state='terminal' AND terminal IS NOT NULL) OR (state<>'terminal' AND terminal IS NULL))) STRICT";

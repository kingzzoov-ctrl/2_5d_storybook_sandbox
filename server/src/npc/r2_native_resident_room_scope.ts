// One portable partition binding for native NPC rows and their cold genealogy.
import type { SqlConnection } from '../db/driver.sqlite.ts';

export interface R2NativeResidentRoomScope {
  readonly worldNamespace: 'storybook-r2';
  readonly contentRevision: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly regionKey: string;
  readonly mapVersion: string;
  readonly roomId: string;
}
const columns = ['room_id', 'world_namespace', 'content_revision', 'world_save', 'save_epoch', 'region_key', 'map_version'];
const args = (s: R2NativeResidentRoomScope) =>
  [s.roomId, s.worldNamespace, s.contentRevision, s.worldSaveId, s.saveEpoch, s.regionKey, s.mapVersion];
const where = columns.map(c => c + '=?').join(' AND ');

/** Read-only. A missing/mismatched partition is never adopted by a service. */
export function matchesR2NativeResidentRoom(db: SqlConnection, scope: R2NativeResidentRoomScope): boolean {
  return db.get('SELECT 1 FROM r2_native_resident_room_scope_v1 WHERE ' + where, args(scope)) !== undefined;
}

const token = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(v);
const nativeTables = ['npcs', 'npc_genealogy'] as const;

/** Trusted save assembly only, before starting the resident simulation. Pass
 * the intended native roster (empty for a deliberately unpopulated room).
 * A populated room without its own pin requires an explicit verified migration. */
export function pinR2NativeResidentRoom(
  db: SqlConnection, input: R2NativeResidentRoomScope, intendedNpcIds: readonly string[],
): void {
  const scope = Object.freeze({ ...input }), values = args(scope), ids = [...intendedNpcIds];
  if (scope.worldNamespace !== 'storybook-r2' || !values.every(token) || !ids.every(token) ||
    new Set(ids).size !== ids.length || db.isTransactionActive?.() !== false)
    throw Error('Requires an opened R2 native room, exact roster and outermost SQLite connection');
  db.transaction(() => {
    if (db.isTransactionActive?.() !== true) throw Error('Unverified native resident room transaction');
    db.exec(`CREATE TABLE IF NOT EXISTS r2_native_resident_room_scope_v1 (
      room_id TEXT PRIMARY KEY, world_namespace TEXT NOT NULL, content_revision TEXT NOT NULL,
      world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, region_key TEXT NOT NULL, map_version TEXT NOT NULL
    ) STRICT;`);
    const existing = db.get('SELECT room_id FROM r2_native_resident_room_scope_v1 WHERE room_id=?', [scope.roomId]);
    if (existing && !matchesR2NativeResidentRoom(db, scope)) throw Error('Native resident room belongs to another save version');
    for (const table of nativeTables) {
      const native = db.get('SELECT type FROM sqlite_master WHERE name=? COLLATE NOCASE', [table]);
      if (!native) continue; // Fresh store: no native tables yet.
      if (native.type !== 'table') throw Error('Unverified native resident storage');
      if (!existing && db.get('SELECT 1 FROM ' + table + ' WHERE room_id=? LIMIT 1', [scope.roomId]))
        throw Error('Cannot claim a populated native room without verified migration');
      for (const id of ids) {
        const prior = db.get('SELECT room_id FROM ' + table + ' WHERE npc_id=?', [id]);
        if (prior && prior.room_id !== scope.roomId) throw Error('Native NPC ID belongs to another room');
      }
    }
    if (!existing) {
      const result = db.run('INSERT INTO r2_native_resident_room_scope_v1 (' + columns.join(',') +
        ') VALUES (?,?,?,?,?,?,?)', values);
      if (result.changes !== 1) throw Error('Native resident room was not pinned');
    }
  });
  if (db.isTransactionActive?.() !== false) throw Error('Native resident room pin is not confirmed committed');
}

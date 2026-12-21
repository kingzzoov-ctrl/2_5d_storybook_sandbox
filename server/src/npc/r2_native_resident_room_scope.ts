// Portable partition binding for native NPC rows, their initial ID plan and cold genealogy.
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { NpcDef } from './defs.ts';

export interface R2NativeResidentRoomScope {
  readonly worldNamespace: 'storybook-r2';
  readonly contentRevision: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly regionKey: string;
  readonly mapVersion: string;
  readonly roomId: string;
}
/** Use the actual outgoing native defs, not aliases from a chapter or author scene. */
type FinalDefs = readonly Readonly<Pick<NpcDef, 'id'>>[];

const columns = ['room_id', 'world_namespace', 'content_revision', 'world_save', 'save_epoch', 'region_key', 'map_version'];
const args = (s: R2NativeResidentRoomScope) =>
  [s.roomId, s.worldNamespace, s.contentRevision, s.worldSaveId, s.saveEpoch, s.regionKey, s.mapVersion];
const where = columns.map(c => 'p.' + c + '=?').join(' AND ');
const token = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.test(v);
const nativeTables = ['npcs', 'npc_genealogy'] as const;

function finalIds(defs: FinalDefs): string[] | null {
  const ids = Array.from(defs, def => def?.id);
  return ids.every(token) && new Set(ids).size === ids.length ? ids.sort() : null;
}
function reservedIds(db: SqlConnection, roomId: string) {
  return db.all('SELECT npc_id FROM r2_native_resident_id_reservation_v1 WHERE room_id=? ORDER BY npc_id', [roomId]);
}
function sameIds(ids: readonly string[], rows: readonly Record<string, unknown>[]): boolean {
  return rows.length === ids.length && rows.every((row, i) => row.npc_id === ids[i]);
}

function verifyNativeRows(db: SqlConnection, roomId: string, ids: readonly string[], needsEmptyRoom: boolean): void {
  const seen = new Set<string>();
  for (const table of nativeTables) {
    const native = db.get('SELECT type FROM sqlite_master WHERE name=? COLLATE NOCASE', [table]);
    if (!native) continue; // Fresh store: no native tables yet.
    if (native.type !== 'table') throw Error('Unverified native resident storage');
    if (needsEmptyRoom && db.get('SELECT 1 FROM ' + table + ' WHERE room_id=? LIMIT 1', [roomId]))
      throw Error('Cannot reserve a populated native room without verified migration');
    for (const id of ids) {
      const prior = db.get('SELECT room_id FROM ' + table + ' WHERE npc_id=?', [id]);
      if (!prior) continue;
      if (prior.room_id !== roomId) throw Error('Native NPC ID belongs to another room');
      // A same-room archive cannot coexist with a loadable row for this ID.
      if (seen.has(id)) throw Error('Native NPC ID has both live and archived rows');
      seen.add(id);
    }
  }
}

/** Scope and complete ID seal only. This does not prove anyone has a body. */
export function matchesR2NativeResidentRoom(db: SqlConnection, scope: R2NativeResidentRoomScope): boolean {
  return db.get('SELECT 1 FROM r2_native_resident_room_scope_v1 p JOIN r2_native_authored_roster_v1 m ON m.room_id=p.room_id ' +
    'WHERE ' + where + ' AND m.resident_count=(SELECT COUNT(*) FROM r2_native_resident_id_reservation_v1 r WHERE r.room_id=p.room_id)',
  args(scope)) !== undefined;
}

/** Intended for the explicit native loader, immediately before using the
 * exact same defs. Read-only; uncommitted or changed ID plans cannot load. */
export function matchesR2NativeResidentDefs(db: SqlConnection, scope: R2NativeResidentRoomScope, defs: FinalDefs): boolean {
  try {
    const ids = finalIds(defs);
    if (ids === null || db.isTransactionActive?.() !== false || !matchesR2NativeResidentRoom(db, scope) ||
      !sameIds(ids, reservedIds(db, scope.roomId))) return false;
    // Existing native writers do not use this reservation table. Refuse a
    // conflict that appeared between reserving and asking to load.
    verifyNativeRows(db, scope.roomId, ids, false);
    return db.isTransactionActive?.() === false;
  } catch { return false; }
}

/** Trusted save assembly only, before native loading. Scope, seal and global
 * reservations are one commit; even a deliberately empty plan gets its own
 * seal. Existing populated rooms without a verified seal require migration. */
export function pinR2NativeResidentRoom(db: SqlConnection, input: R2NativeResidentRoomScope, defs: FinalDefs): void {
  const scope = Object.freeze({ ...input }), values = args(scope), ids = finalIds(defs);
  if (scope.worldNamespace !== 'storybook-r2' || !values.every(token) || ids === null || db.isTransactionActive?.() !== false)
    throw Error('Requires an opened R2 native room, final resident defs and outermost SQLite connection');
  db.transaction(() => {
    if (db.isTransactionActive?.() !== true) throw Error('Unverified native resident room transaction');
    db.exec(`CREATE TABLE IF NOT EXISTS r2_native_resident_room_scope_v1 (
      room_id TEXT PRIMARY KEY, world_namespace TEXT NOT NULL, content_revision TEXT NOT NULL,
      world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, region_key TEXT NOT NULL, map_version TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_native_authored_roster_v1 (
      room_id TEXT PRIMARY KEY REFERENCES r2_native_resident_room_scope_v1(room_id),
      resident_count INTEGER NOT NULL CHECK(resident_count>=0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_native_resident_id_reservation_v1 (
      npc_id TEXT PRIMARY KEY NOT NULL, room_id TEXT NOT NULL REFERENCES r2_native_authored_roster_v1(room_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS r2_native_resident_id_reservation_room_v1
      ON r2_native_resident_id_reservation_v1(room_id,npc_id);`);
    const existing = db.get('SELECT room_id FROM r2_native_resident_room_scope_v1 WHERE room_id=?', [scope.roomId]);
    if (existing && !db.get('SELECT 1 FROM r2_native_resident_room_scope_v1 p WHERE ' + where, values))
      throw Error('Native resident room belongs to another save version');
    const seal = db.get('SELECT resident_count FROM r2_native_authored_roster_v1 WHERE room_id=?', [scope.roomId]);
    const reserved = reservedIds(db, scope.roomId);
    if (seal) {
      if (!existing || seal.resident_count !== ids.length || !sameIds(ids, reserved))
        throw Error('Native room already has a different sealed roster');
    } else if (reserved.length) {
      throw Error('Native resident reservations lack a verified room seal');
    }
    verifyNativeRows(db, scope.roomId, ids, !seal);
    if (seal) return; // Exact reboot, no changes even if residents have since aged or retired.
    if (!existing) {
      const result = db.run('INSERT INTO r2_native_resident_room_scope_v1 (' + columns.join(',') +
        ') VALUES (?,?,?,?,?,?,?)', values);
      if (result.changes !== 1) throw Error('Native resident room was not pinned');
    }
    if (db.run('INSERT INTO r2_native_authored_roster_v1 (room_id,resident_count) VALUES (?,?)',
      [scope.roomId, ids.length]).changes !== 1) throw Error('Native resident roster was not sealed');
    for (const id of ids) {
      // Same DB-wide identity axis as both native tables. A conflicting room
      // cannot commit this ID even if neither room has created a resident yet.
      if (db.run('INSERT INTO r2_native_resident_id_reservation_v1 (npc_id,room_id) VALUES (?,?) ' +
        'ON CONFLICT(npc_id) DO NOTHING', [id, scope.roomId]).changes !== 1)
        throw Error('Native NPC ID is already reserved');
    }
  });
  if (db.isTransactionActive?.() !== false) throw Error('Native resident room pin is not confirmed committed');
}

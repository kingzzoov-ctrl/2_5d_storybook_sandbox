/** Native V5 terrain checkpoint of only the new owner-local Salt beacon
 * room. V6 owner carriage and journal writes remain in the same actual
 * outer Host root, never a generic restore, auto-save or independent txn. */
import { SqliteDb, hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive }
  from '../db/driver.sqlite.ts';
import { checksumOf, readSchemaSql, readWorldPersistenceSql,
  MIGRATION_BASELINE_NAME, MIGRATION_BASELINE_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME, WORLD_PERSISTENCE_MIGRATION_VERSION,
  saveChunkBatch, saveWorldState, unpackChunkBlob, type WorldStateRecord } from '../db/repo.ts';
import { readOriginalSaltOwnBeaconFile, ownsOriginalSaltOwnBeaconWorldRoot, readOriginalSaltOwnBeaconWorldRoot,
  type OriginalSaltOwnBeaconFile } from '../db/r2_original_salt_beacon_private_file.ts';
import type { OriginalSaltOwnBeaconHandle } from '../net/r2_original_salt_beacon_private_actor.ts';
import type { RoomRuntime } from '../net/room.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { faceDir } from '../../../shared/types/tile.ts';
import { CHUNK_W, encodeRoofRle } from './chunk.ts';
import { readFluidAmounts } from './fluid.ts';
import {
  SALT_OWN_WORLD_SIDE, SALT_OWN_WORLD_SEED, SALT_OWN_WORLD_FALLBACK_BIOME, SALT_OWN_WORLD_PAGE_AXIS,
  SALT_OWN_WORLD_PAGES, SALT_OWN_BEACON_DIALS, originalSaltOwnBeaconLayout, saltOwnBeaconPairIndex,
  type SaltOwnBeaconPair,
} from './r2_salt_own_beacon_layout.ts';
import {
  isOriginalSaltOwnBeaconWorld, readOriginalSaltOwnBeaconGeometry,
  type SaltOwnBeaconSiteProof, type SaltOwnBeaconTerrainImage, type SaltOwnBeaconTurn,
} from './r2_salt_own_beacon_geometry.ts';

export const SALT_OWN_TERRAIN_SECTION = 'salt-own-beacon-native-terrain@1';
const SIDE = SALT_OWN_WORLD_SIDE, AXIS = SALT_OWN_WORLD_PAGE_AXIS, PAGES = SALT_OWN_WORLD_PAGES;
const CELLS = CHUNK_W * CHUNK_W;
const FLV_BYTES = 12 + SIDE * SIDE * 4;
const roofBytes = encodeRoofRle(new Uint16Array(CELLS));
const names = [
  { name: 'schema_migrations', book: 'base', columns: 4, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_schema_migrations_1', origin: 'u', present: true, keys: [['name', 0]] }] },
  { name: 'room_chunks', book: 'base', columns: 6, wr: 1,
    indexes: [
      { name: 'sqlite_autoindex_room_chunks_1', origin: 'pk', present: false,
        keys: [['room_id', 0], ['chunk_x', 0], ['chunk_y', 0]] },
      { name: 'idx_room_chunks_updated', origin: 'c', present: true, keys: [['room_id', 0], ['updated_at', 1]] },
    ] },
  { name: 'room_chunk_roofs', book: 'world', columns: 5, wr: 1,
    indexes: [{ name: 'sqlite_autoindex_room_chunk_roofs_1', origin: 'pk', present: false,
      keys: [['room_id', 0], ['chunk_x', 0], ['chunk_y', 0]] }] },
  { name: 'room_world_state', book: 'world', columns: 7, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_room_world_state_1', origin: 'pk', present: true, keys: [['room_id', 0]] }] },
] as const;
const rootCount = 7;
const whole = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
function equal(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
const compact = (sql: string) => sql.trim()
  .replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS (?=\w)/, 'CREATE $1 ').replace(/;$/, '').replace(/\s+/g, ' ');
function declaration(book: string, kind: 'TABLE' | 'INDEX', name: string) {
  // All names are exact literals listed above. This is comparison, not DDL.
  const start = new RegExp('^CREATE ' + kind + ' IF NOT EXISTS ' + name + '(?=[\\s(])', 'm').exec(book);
  const end = start ? book.indexOf(';', start.index) : -1;
  return start && end > start.index ? compact(book.slice(start.index, end)) : null;
}
const { head, island, unused } = SALT_OWN_BEACON_DIALS;
const axisOf = (n: number) => Math.floor(n / CHUNK_W);
const pageOf = (x: number, y: number) => axisOf(y) * AXIS + axisOf(x);
const headPage = pageOf(...head), islandPage = pageOf(...island);
const indexOf = (x: number, y: number) => y % CHUNK_W * CHUNK_W + x % CHUNK_W;
const pageVersion = (i: number, pair: SaltOwnBeaconPair) => i === headPage
  ? (pair[0] === 3 ? 3 : pair[0] === 1 ? 2 : 1) : i === islandPage ? 1 + pair[1] : 1;

type Phase = 'idle' | 'active';
type Use = 'install' | 'turn' | 'capture' | 'resume';
type SavedPage = Readonly<{
  cx: number; cy: number; version: number; tilesAt: number; roofAt: number;
  blob: Uint8Array; roofs: Uint8Array; cells: Uint32Array;
}>;
type NativeCut = Readonly<{
  state: WorldStateRecord & { fluid_blob: Uint8Array };
  roots: readonly number[];
  pages: readonly SavedPage[];
  pair: SaltOwnBeaconPair;
  words: readonly [number, number];
  other4: readonly [number, number, number, number];
}>;
export type SaltOwnBeaconMechanicalData = Readonly<{
  frame: number;
  storedFrame: number;
  pair: SaltOwnBeaconPair;
  words: readonly [number, number];
  other4: readonly [number, number, number, number];
}>;
export type SaltOwnBeaconMechanicalCut = SaltOwnBeaconMechanicalData & Readonly<{ current(): boolean }>;
const checkpointBrand: unique symbol = Symbol('real same-root original Salt turn checkpoint');
export type SaltOwnBeaconTurnCheckpoint = Readonly<{
  [checkpointBrand]: true;
  before: SaltOwnBeaconMechanicalData;
  after: SaltOwnBeaconMechanicalData;
  op: SaltOwnBeaconTurn;
  evidence: SaltOwnBeaconSiteProof;
  target: readonly [number, number];
  current(phase: Phase): boolean;
}>;

const bound = new WeakMap<OriginalSaltOwnBeaconFile, Readonly<{
  room: RoomRuntime; world: WorldSim; terrain: OriginalSaltOwnBeaconTerrain;
}>>();
export type OriginalSaltOwnBeaconTerrain = ReturnType<typeof makeTerrain>;
export function readOriginalSaltOwnBeaconTerrain(file: OriginalSaltOwnBeaconFile, room: RoomRuntime,
    world: WorldSim): OriginalSaltOwnBeaconTerrain | null {
  const found = bound.get(file);
  return found && found.room === room && found.world === world ? found.terrain : null;
}
export function createOriginalSaltOwnBeaconTerrain(file: OriginalSaltOwnBeaconFile, room: RoomRuntime,
    world: WorldSim): OriginalSaltOwnBeaconTerrain {
  const existing = readOriginalSaltOwnBeaconTerrain(file, room, world);
  if (existing) return existing;
  const f = readOriginalSaltOwnBeaconFile(file), g = readOriginalSaltOwnBeaconGeometry(file, room, world);
  if (!f || !g || bound.has(file) || !f.ownsRoom(room, world) || world.roomId !== f.roomId ||
      room.id !== f.roomId || room.ownerId !== f.ownerId || room.worldSaveHost !== world ||
      room.db !== f.db || Object.getPrototypeOf(f.db) !== SqliteDb.prototype ||
      SqliteDb.prototype.connection.call(f.db) !== f.raw ||
      !hasOriginalNodeSqliteAdapter(f.raw) || !isOriginalSaltOwnBeaconWorld(world))
    throw Error('Wrong selected original Salt native terrain carrier');
  const terrain = makeTerrain(file, room, world, f, g);
  bound.set(file, Object.freeze({ room, world, terrain }));
  return terrain;
}
function sameNative(a: NativeCut, b: NativeCut) {
  return b.state.room_id === a.state.room_id && b.state.seed === a.state.seed &&
    b.state.size_cells === a.state.size_cells && b.state.biome === a.state.biome && b.state.frame === a.state.frame &&
    b.state.updated_at === a.state.updated_at && equal(b.state.fluid_blob, a.state.fluid_blob) &&
    equal(a.roots, b.roots) && equal(a.words, b.words) && equal(a.other4, b.other4) &&
    a.pages.length === b.pages.length && a.pages.every((p, i) => {
      const q = b.pages[i];
      return q !== undefined && q.cx === p.cx && q.cy === p.cy && q.version === p.version &&
        q.tilesAt === p.tilesAt && q.roofAt === p.roofAt && equal(q.blob, p.blob) && equal(q.roofs, p.roofs);
    });
}
function asData(n: NativeCut, frame: number): SaltOwnBeaconMechanicalData {
  return Object.freeze({ frame, storedFrame: n.state.frame, pair: n.pair, words: n.words, other4: n.other4 });
}
function makeTerrain(file: OriginalSaltOwnBeaconFile, room: RoomRuntime, world: WorldSim,
    identity: NonNullable<ReturnType<typeof readOriginalSaltOwnBeaconFile>>,
    geometry: NonNullable<ReturnType<typeof readOriginalSaltOwnBeaconGeometry>>) {
  const { raw, db, roomId, ownerId, installation, worldSaveId, saveEpoch, bindingDigest } = identity;
  const layout = originalSaltOwnBeaconLayout();
  let books: Readonly<{ base: string; world: string }> | undefined;
  let restoring = false;
  const usedTurn = new WeakSet<object>();
  function inPhase(phase: Phase, scope: 'live' | 'selected') {
    const f = readOriginalSaltOwnBeaconFile(file), active = phase === 'active';
    return !!f && f.raw === raw && f.db === db && f.roomId === roomId && f.ownerId === ownerId &&
      f.installation === installation && f.worldSaveId === worldSaveId && f.saveEpoch === saveEpoch &&
      f.bindingDigest === bindingDigest && f.ownsRoom(room, world) &&
      room.db === db && room.id === roomId && room.ownerId === ownerId && room.worldSaveHost === world &&
      SqliteDb.prototype.connection.call(db) === raw && isOriginalSaltOwnBeaconWorld(world) &&
      raw.nativeTransactionStatusSupported === true && raw.isTransactionActive?.() === active &&
      hasOriginalNodeSqliteAdapter(raw) && readOriginalNodeSqliteNativeTransactionActive(raw) === active &&
      (f.current(phase) ||
        (scope === 'selected' &&
          (f.installingRoomCurrent(room, world, phase) || f.coldCurrent(phase))));
  }
  function owns(root: object, use: Use) {
    return inPhase('active', use === 'install' || use === 'resume' ? 'selected' : 'live') &&
      ownsOriginalSaltOwnBeaconWorldRoot(root, use, world, raw);
  }
  function schema(): readonly number[] | null {
    const databases = raw.all('PRAGMA database_list', []);
    // Repo's existing canonical small-map writers use unqualified names.
    // Actual selected authority allows only main and an empty intrinsic temp.
    if (databases.length < 1 || databases.length > 2 || databases[0]?.seq !== 0 ||
        databases[0]?.name !== 'main' || typeof databases[0]?.file !== 'string' || !databases[0].file ||
        (databases.length === 2 && (databases[1]?.seq !== 1 || databases[1]?.name !== 'temp' ||
          databases[1]?.file !== '' || raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1', []) !== undefined))) return null;
    books ??= Object.freeze({ base: readSchemaSql(), world: readWorldPersistenceSql() });
    const versions = [
      [MIGRATION_BASELINE_VERSION, MIGRATION_BASELINE_NAME, books.base],
      [WORLD_PERSISTENCE_MIGRATION_VERSION, WORLD_PERSISTENCE_MIGRATION_NAME, books.world],
    ] as const;
    const migrations = raw.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version IN (?,?) ' +
      'OR name COLLATE NOCASE IN (?,?) ORDER BY version', [...versions.map(v => v[0]), ...versions.map(v => v[1])]);
    if (migrations.length !== versions.length || !versions.every(([v, n, sql], i) =>
        migrations[i]?.version === v && migrations[i]?.name === n && migrations[i]?.checksum === checksumOf(sql))) return null;
    const tables = names.map(t => t.name);
    const rows = raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ' +
      'WHERE name COLLATE NOCASE IN (?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?) ORDER BY name COLLATE BINARY',
      [...tables, ...tables]);
    if (rows.length !== rootCount) return null;
    const roots: number[] = [];
    for (const spec of names) {
      const expected = declaration(books[spec.book], 'TABLE', spec.name);
      const actual = rows.find(t => t.name === spec.name);
      const shapes = raw.all("PRAGMA main.table_list('" + spec.name + "')", []);
      const main = shapes[0];
      if (!expected || actual?.type !== 'table' || actual.tbl_name !== spec.name ||
          typeof actual.sql !== 'string' || compact(actual.sql) !== expected ||
          !whole(actual.rootpage) || actual.rootpage < 2 || shapes.length !== 1 ||
          main?.schema !== 'main' || main.name !== spec.name || main.type !== 'table' ||
          main.ncol !== spec.columns || main.wr !== spec.wr || main.strict !== 0) return null;
      roots.push(actual.rootpage);
      const indices = raw.all("PRAGMA main.index_list('" + spec.name + "')", []);
      if (indices.length !== spec.indexes.length) return null;
      for (const index of spec.indexes) {
        const row = indices.find(r => r.name === index.name);
        if (!row || row.origin !== index.origin || row.unique !== (index.origin === 'c' ? 0 : 1) || row.partial !== 0)
          return null;
        const keys = raw.all("PRAGMA main.index_xinfo('" + index.name + "')", []).filter(k => k.key === 1);
        if (keys.length !== index.keys.length || !index.keys.every(([name, desc], i) =>
            keys[i]?.seqno === i && keys[i]?.name === name && keys[i]?.desc === desc && keys[i]?.coll === 'BINARY')) return null;
        const btree = rows.find(r => r.name === index.name);
        if (!index.present) {
          if (btree) return null;
          continue;
        }
        if (btree?.type !== 'index' || btree.tbl_name !== spec.name || !whole(btree.rootpage) || btree.rootpage < 2) return null;
        if (index.origin === 'c') {
          const sql = declaration(books[spec.book], 'INDEX', index.name);
          if (!sql || typeof btree.sql !== 'string' || compact(btree.sql) !== sql) return null;
        } else if (btree.sql !== null) return null;
        roots.push(btree.rootpage);
      }
    }
    return roots.length === rootCount && new Set(roots).size === rootCount ? Object.freeze(roots) : null;
  }
  function native(): NativeCut | 'fresh' | null {
    const roots = schema();
    if (!roots || raw.get('SELECT 1 AS mixed FROM main.room_chunks WHERE room_id IS NOT ? ' +
      'UNION ALL SELECT 1 FROM main.room_chunk_roofs WHERE room_id IS NOT ? ' +
      'UNION ALL SELECT 1 FROM main.room_world_state WHERE room_id IS NOT ? LIMIT 1', [roomId, roomId, roomId])) return null;
    const row = raw.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at ' +
      'FROM main.room_world_state WHERE room_id=?', [roomId]);
    const tiles = raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at ' +
      'FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 50', [roomId]);
    const roofs = raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at ' +
      'FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 50', [roomId]);
    if (row === undefined && tiles.length === 0 && roofs.length === 0) return 'fresh';
    if (!row || row.room_id !== roomId || row.seed !== SALT_OWN_WORLD_SEED || row.size_cells !== SIDE ||
        row.biome !== SALT_OWN_WORLD_FALLBACK_BIOME || !whole(row.frame) || !whole(row.updated_at) ||
        !(row.fluid_blob instanceof Uint8Array) || row.fluid_blob.byteLength !== FLV_BYTES ||
        tiles.length !== PAGES || roofs.length !== PAGES) return null;
    const amounts = readFluidAmounts(row.fluid_blob);
    if (!amounts || amounts.width !== SIDE || amounts.height !== SIDE ||
        !amounts.amount.every((v, j) => v === (j === 46 * SIDE + 41 ? 480 : 0))) return null;
    const pages: SavedPage[] = [];
    for (let i = 0; i < PAGES; i += 1) {
      const cx = i % AXIS, cy = Math.floor(i / AXIS), t = tiles[i], r = roofs[i];
      if (!t || !r || t.chunk_x !== cx || t.chunk_y !== cy || r.chunk_x !== cx || r.chunk_y !== cy ||
          !whole(t.version) || !whole(t.updated_at) || !whole(r.updated_at) ||
          !(t.tiles_blob instanceof Uint8Array) || t.tiles_blob.byteLength !== CELLS * 4 ||
          !(r.roofs_blob instanceof Uint8Array) || !equal(r.roofs_blob, roofBytes)) return null;
      pages.push(Object.freeze({ cx, cy, version: t.version, tilesAt: t.updated_at, roofAt: r.updated_at,
        blob: t.tiles_blob, roofs: r.roofs_blob, cells: unpackChunkBlob(t.tiles_blob) }));
    }
    const at = (x: number, y: number) => pages[pageOf(x, y)]!.cells[indexOf(x, y)]!;
    const words = Object.freeze([at(...head), at(...island)] as const);
    const pair = Object.freeze([faceDir(words[0]), faceDir(words[1])] as const);
    const other4 = Object.freeze([at(...unused[0]), at(...unused[1]), at(...unused[2]), at(...unused[3])] as const);
    if (saltOwnBeaconPairIndex(pair) < 0) return null;
    for (let i = 0; i < pages.length; i += 1) {
      const p = pages[i]!;
      if (p.version !== pageVersion(i, pair)) return null;
      for (let j = 0; j < CELLS; j += 1) {
        const x = p.cx * CHUNK_W + j % CHUNK_W, y = p.cy * CHUNK_W + Math.floor(j / CHUNK_W);
        if (p.cells[j] !== layout.packedAt(x, y, pair)) return null;
      }
    }
    return Object.freeze({ roots, pages: Object.freeze(pages), pair, words, other4,
      state: Object.freeze({ room_id: roomId, seed: SALT_OWN_WORLD_SEED, size_cells: SIDE,
        biome: SALT_OWN_WORLD_FALLBACK_BIOME, frame: row.frame, updated_at: row.updated_at, fluid_blob: row.fluid_blob }),
    });
  }
  function section(n: NativeCut) {
    return JSON.stringify([SALT_OWN_TERRAIN_SECTION, roomId, installation, worldSaveId, saveEpoch,
      layout.map, n.state.frame, n.state.updated_at, n.pair, n.roots,
      n.pages.map(p => [p.version, p.tilesAt, p.roofAt])]);
  }
  function congruent(saved: NativeCut, hot: SaltOwnBeaconTerrainImage, exactFrame: boolean) {
    if ((exactFrame ? saved.state.frame !== hot.frame : saved.state.frame > hot.frame) ||
        !equal(saved.pair, hot.pair) || !equal(saved.words, hot.words) || !equal(saved.other4, hot.other4)) return false;
    const bytes = hot.readBytes();
    return bytes !== null && bytes.pages.length === PAGES && equal(bytes.fluid, saved.state.fluid_blob) &&
      bytes.pages.every((p, i) => {
        const s = saved.pages[i];
        return s !== undefined && p.cx === s.cx && p.cy === s.cy && equal(p.blob, s.blob) && equal(p.roofs, s.roofs);
      });
  }
  function pairRead(phase: Phase, scope: 'live' | 'selected', exactFrame = false) {
    if (!inPhase(phase, scope)) return null;
    const seen = native(), image = geometry.captureTerrain(phase);
    return seen && seen !== 'fresh' && image && congruent(seen, image, exactFrame) &&
      inPhase(phase, scope) && image.current() ? { seen, image } : null;
  }
  function projection(first: NonNullable<ReturnType<typeof pairRead>>, phase: Phase, scope: 'live' | 'selected',
      exactFrame = false): SaltOwnBeaconMechanicalCut {
    const requireCurrent = () => {
      try {
        if (!first.image.current() || !inPhase(phase, scope)) return false;
        const now = pairRead(phase, scope, exactFrame);
        return !!now && now.image.frame === first.image.frame && sameNative(first.seen, now.seen);
      } catch { return false; }
    };
    return Object.freeze({ ...asData(first.seen, first.image.frame), current: requireCurrent });
  }
  function readMechanicalCut(phase: Phase): SaltOwnBeaconMechanicalCut | null {
    try {
      const first = pairRead(phase, 'live');
      return first ? projection(first, phase, 'live') : null;
    } catch { return null; }
  }
  function readMechanicalCutCold(root: object, use: 'capture' | 'resume'): SaltOwnBeaconMechanicalCut | null {
    try {
      if (!owns(root, use)) return null;
      const scope = use === 'resume' ? 'selected' : 'live';
      const first = pairRead('active', scope, use === 'resume');
      if (!first || !owns(root, use)) return null;
      const view = projection(first, 'active', scope, use === 'resume');
      return Object.freeze({ ...view, current: () => owns(root, use) && view.current() && owns(root, use) });
    } catch { return null; }
  }
  function idleCurrent(): boolean {
    try { return pairRead('idle', 'selected') !== null; } catch { return false; }
  }
  function saveFrame(frame: number, nowMs: number, old: NativeCut | 'fresh', fluid: Uint8Array) {
    saveWorldState(db, { roomId, seed: SALT_OWN_WORLD_SEED, sizeCells: SIDE,
      biome: SALT_OWN_WORLD_FALLBACK_BIOME, frame, nowMs,
      ...(old === 'fresh' ? { fluid } : { preserveFluidFrom: old.state }),
    });
  }
  function installFreshInOwnerRoot(root: object, nowMs: number): string | null {
    if (!whole(nowMs) || !owns(root, 'install') ||
        readOriginalSaltOwnBeaconWorldRoot(root, 'install', world, raw)?.nowMs !== nowMs ||
        native() !== 'fresh' || !owns(root, 'install')) return null;
    if (!geometry.installFreshInOwnerRoot(root)) return null;
    const hot = geometry.captureTerrain('active'), data = hot?.readBytes();
    if (!hot || !data || hot.frame !== 0 || saltOwnBeaconPairIndex(hot.pair) !== 0 ||
        !owns(root, 'install') || !hot.current() || native() !== 'fresh') throw Error('Original Salt fresh source changed');
    if (saveChunkBatch(db, roomId, data.pages, nowMs) !== PAGES) throw Error('Original Salt initial native pages not written');
    saveFrame(0, nowMs, 'fresh', data.fluid);
    const after = pairRead('active', 'selected', true);
    if (!after || after.seen.state.updated_at !== nowMs || saltOwnBeaconPairIndex(after.seen.pair) !== 0 ||
        !after.seen.pages.every(p => p.version === 1 && p.tilesAt === nowMs && p.roofAt === nowMs) ||
        !hot.current() || !owns(root, 'install')) throw Error('Original Salt initial native terrain readback failed');
    return section(after.seen);
  }
  function captureInOwnerRoot(root: object, nowMs: number): string | null {
    if (!whole(nowMs) || !owns(root, 'capture') ||
        readOriginalSaltOwnBeaconWorldRoot(root, 'capture', world, raw)?.nowMs !== nowMs) return null;
    const before = pairRead('active', 'live'), bytes = before?.image.readBytes();
    if (!before || !bytes || !owns(root, 'capture') || !before.image.current()) return null;
    // Terminal root advances only its native frame if real movement elapsed.
    // No copy of any tile, roof or FLV page is written at close.
    const advances = before.seen.state.frame !== before.image.frame;
    if (advances) saveFrame(before.image.frame, nowMs, before.seen, bytes.fluid);
    const after = pairRead('active', 'live', true);
    if (!after || !before.image.current() || !owns(root, 'capture') ||
        !sameNative({ ...before.seen, state: { ...before.seen.state, frame: before.image.frame,
          updated_at: advances ? nowMs : before.seen.state.updated_at } }, after.seen))
      throw Error('Original Salt terminal native cut changed');
    return section(after.seen);
  }
  function verifiedStoredCold(root: object, sealed: unknown): NativeCut | null {
    if (!owns(root, 'resume') || typeof sealed !== 'string' || sealed.length > 4096) return null;
    const lease = readOriginalSaltOwnBeaconWorldRoot(root, 'resume', world, raw);
    if (!lease || lease.file !== file || lease.room !== room || lease.world !== world ||
        lease.sections?.terrain !== sealed) return null;
    const before = native();
    return before && before !== 'fresh' && before.state.frame === lease.frame && section(before) === sealed &&
      owns(root, 'resume') ? before : null;
  }
  /** Cold preflight of the saved physical image only. It gives ECO and the
   * Host's other sealed sections a way to check this exact prefix before
   * constructing any live body or exposing the actual restored World. */
  function readStoredColdSource(root: object, sealed: unknown): SaltOwnBeaconMechanicalCut | null {
    try {
      const first = verifiedStoredCold(root, sealed);
      if (!first) return null;
      return Object.freeze({
        ...asData(first, first.state.frame),
        current() {
          try {
            const again = verifiedStoredCold(root, sealed);
            return again !== null && sameNative(first, again);
          } catch { return false; }
        },
      });
    } catch { return null; }
  }
  function restoreInOwnerRoot(root: object, sealed: unknown): boolean {
    if (restoring || world.restoreWorldFromDb !== WorldSim.prototype.restoreWorldFromDb || world.frame !== 0 ||
        room.members.size !== 0 || world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
        world.grid.chunks.size !== 0) return false;
    const before = verifiedStoredCold(root, sealed);
    const counters = () => [
      raw.get('SELECT total_changes() AS n', [])?.n,
      raw.get('PRAGMA main.schema_version', [])?.schema_version,
      raw.get('PRAGMA main.data_version', [])?.data_version,
    ];
    const counts = counters();
    if (!before || !counts.every(whole) || !owns(root, 'resume')) return false;
    restoring = true;
    // The tolerant general reader is invoked only on the whole positively
    // validated exact cut above. Any mismatch keeps this World unpublished;
    // do not repair storage, re-seed, add a missing page or rerun restore.
    const restored = WorldSim.prototype.restoreWorldFromDb.call(world, db, roomId);
    const after = pairRead('active', 'selected', true);
    if (!restored.applied || restored.seedAdopted || restored.seed !== SALT_OWN_WORLD_SEED ||
        restored.storedSeed !== SALT_OWN_WORLD_SEED || restored.frame !== before.state.frame ||
        restored.chunksLoaded !== PAGES || restored.chunksMissing !== 0 ||
        restored.roofsLoaded !== PAGES || restored.roofsMissing !== 0 ||
        restored.fluidCells !== 1 || restored.fluidUnreadable !== 0 || restored.fluidSkippedSolid !== 0 ||
        !after || !sameNative(before, after.seen) || !counters().every((v, i) => v === counts[i]) ||
        room.members.size !== 0 || world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
        !after.image.current() || !owns(root, 'resume'))
      throw Error('Original Salt cold native terrain restore is incomplete');
    return true;
  }
  function turnAndCheckpoint(root: object, h: OriginalSaltOwnBeaconHandle, proof: SaltOwnBeaconSiteProof,
      op: SaltOwnBeaconTurn, nowMs: number): SaltOwnBeaconTurnCheckpoint | null {
    if (!whole(nowMs) || usedTurn.has(root) || !owns(root, 'turn') ||
        readOriginalSaltOwnBeaconWorldRoot(root, 'turn', world, raw)?.nowMs !== nowMs) return null;
    const before = pairRead('active', 'live');
    if (!before || !geometry.isCurrentSiteProof(h, proof, 'active') ||
        before.image.frame !== proof.frame || !owns(root, 'turn')) return null;
    // Root permit is single-use even if it refuses or its actual mutation
    // later throws. A caller never retries that current native root.
    usedTurn.add(root);
    const result = geometry.turnInOwnerRoot(root, h, proof, op);
    if (!result) return null;
    const afterBytes = result.after.readBytes(), [x, y] = result.target, target = pageOf(x, y);
    const oldWorld = before.seen;
    if (!afterBytes || !equal(result.before.words, oldWorld.words) || !equal(result.before.other4, oldWorld.other4) ||
        result.before.frame !== before.image.frame || result.after.frame !== before.image.frame ||
        !equal(oldWorld.state.fluid_blob, afterBytes.fluid) || !result.end.current() || !owns(root, 'turn') ||
        !afterBytes.pages.every((p, i) => {
          const old = oldWorld.pages[i];
          if (!old || old.cx !== p.cx || old.cy !== p.cy || !equal(old.roofs, p.roofs)) return false;
          if (i !== target) return equal(old.blob, p.blob);
          const at = indexOf(x, y) * 4;
          return p.blob.length === old.blob.length && p.blob.every((v, j) => j >= at && j < at + 4 || v === old.blob[j]) &&
            p.blob.some((v, j) => j >= at && j < at + 4 && v !== old.blob[j]);
        })) throw Error('Original Salt native turn physical cut changed');
    const page = afterBytes.pages[target]!;
    // V5 updates only the actual changed packed page and true frame. All
    // roof rows (including target) and FLV1 bytes remain untouched in SQL.
    if (saveChunkBatch(db, roomId, [{ cx: page.cx, cy: page.cy, blob: page.blob }], nowMs) !== 1)
      throw Error('Original Salt turn page not written');
    saveFrame(result.after.frame, nowMs, oldWorld, afterBytes.fluid);
    const after = pairRead('active', 'live', true);
    if (!after || !equal(after.seen.roots, oldWorld.roots) || !equal(after.seen.words, result.after.words) ||
        !equal(after.seen.state.fluid_blob, oldWorld.state.fluid_blob) || after.seen.state.updated_at !== nowMs ||
        !after.seen.pages.every((p, i) => {
          const old = oldWorld.pages[i]!;
          return p.roofAt === old.roofAt && equal(p.roofs, old.roofs) &&
            (i === target ? p.version === old.version + 1 && p.tilesAt === nowMs && equal(p.blob, page.blob)
              : p.version === old.version && p.tilesAt === old.tilesAt && equal(p.blob, old.blob));
        }) || !result.end.current() || !result.after.current() || !owns(root, 'turn'))
      throw Error('Original Salt native turn checkpoint readback is uncertain');
    const committedView = after.seen, frame = after.image.frame;
    return Object.freeze({
      [checkpointBrand]: true as const, op, evidence: result.evidence, target: result.target,
      before: asData(oldWorld, result.before.frame), after: asData(committedView, frame),
      current(phase: Phase) {
        try {
          if (phase === 'active' && (!owns(root, 'turn') || !result.end.current())) return false;
          const n = pairRead(phase, 'live', true);
          // On idle the active-issued station predicate is deliberately not
          // reused. Host checks the current physical H and exact request.
          return n !== null && n.image.frame === frame && sameNative(committedView, n.seen);
        } catch { return false; }
      },
    });
  }
  return Object.freeze({ idleCurrent, readMechanicalCut, readMechanicalCutCold, readStoredColdSource,
    installFreshInOwnerRoot, captureInOwnerRoot, restoreInOwnerRoot, turnAndCheckpoint });
}

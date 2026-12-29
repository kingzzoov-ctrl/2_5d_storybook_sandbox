/** Selected Orchard terrain, original frame and native day ledger in one
 * owner checkpoint. No legacy mapping, generic restore or independent
 * lifecycle. The caller owns the exact private file and exclusive root. */
import type { WorldSim, OriginalOrchardPersonalFullClock } from '../sim/world_sim.ts';
import {
  SqliteDb, hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive,
} from '../db/driver.sqlite.ts';
import {
  checksumOf, loadRoomSystemsState, readSchemaSql, readRoomSystemsSql, readWorldPersistenceSql,
  MIGRATION_BASELINE_NAME, MIGRATION_BASELINE_VERSION, ROOM_SYSTEMS_MIGRATION_NAME, ROOM_SYSTEMS_MIGRATION_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME,
  WORLD_PERSISTENCE_MIGRATION_VERSION, saveChunkBatch, saveRoomSystemsState, saveWorldState, unpackChunkBlob,
  type RoomSystemsSnapshot, type WorldStateRecord,
} from '../db/repo.ts';
import {
  ORIGINAL_ORCHARD_PRIVATE_TERRAIN_SECTION as edition, ownsOriginalOrchardPrivateWorldRoot,
  readOriginalOrchardPrivateClockRoot, restoreOriginalOrchardPrivateClockRoot,
} from '../db/r2_original_orchard_private_file.ts';
import { CHUNK_W, Chunk, encodeRoofRle } from './chunk.ts';
import { FluidField, packFluidAmounts, readFluidAmounts } from './fluid.ts';
import { unpackTile } from '../../../shared/types/tile.ts';
import {
  bindOriginalOrchardPersonalFullGeometry, isOriginalOrchardPersonalFullWorld, originalOrchardPersonalFullLayout,
} from './r2_orchard_personal_full_geometry.ts';

const originalFallbackBiome = 'MEADOW'; // Authored in-room query is VALLEY; seed fallback is original MEADOW.
const cellCount = CHUNK_W * CHUNK_W;
const authoredTables = [
  { name: 'schema_migrations', book: 'base', columns: 4, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_schema_migrations_1', origin: 'u', present: true,
      keys: [['name', 0]] }] },
  { name: 'room_chunks', book: 'base', columns: 6, wr: 1,
    indexes: [
      { name: 'sqlite_autoindex_room_chunks_1', origin: 'pk', present: false,
        keys: [['room_id', 0], ['chunk_x', 0], ['chunk_y', 0]] },
      { name: 'idx_room_chunks_updated', origin: 'c', present: true,
        keys: [['room_id', 0], ['updated_at', 1]] },
    ] },
  { name: 'room_chunk_roofs', book: 'world', columns: 5, wr: 1,
    indexes: [{ name: 'sqlite_autoindex_room_chunk_roofs_1', origin: 'pk', present: false,
      keys: [['room_id', 0], ['chunk_x', 0], ['chunk_y', 0]] }] },
  { name: 'room_world_state', book: 'world', columns: 7, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_room_world_state_1', origin: 'pk', present: true,
      keys: [['room_id', 0]] }] },
  { name: 'room_systems_state', book: 'day', columns: 5, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_room_systems_state_1', origin: 'pk', present: true,
      keys: [['room_id', 0]] }] },
] as const;
const rootCount = 9;
function declaration(book: string, kind: 'TABLE' | 'INDEX', name: string): string | null {
  // The name is one of the finite literal original declarations above.
  const head = new RegExp('^CREATE ' + kind + ' IF NOT EXISTS ' + name + '(?=[\\s(])', 'm').exec(book);
  if (!head) return null;
  const end = book.indexOf(';', head.index);
  return end > head.index ? compact(book.slice(head.index, end)) : null;
}
function compact(sql: string) {
  // Compare original declaration only; do not execute or normalize schema.
  return sql.trim().replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS (?=\w)/, 'CREATE $1 ').replace(/;$/, '')
    .replace(/\s+/g, ' ');
}
const safeInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
const fraction = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1 && !Object.is(n, -0);
const hour = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 24;
const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const sameSystems = (a: RoomSystemsSnapshot, b: RoomSystemsSnapshot) =>
  a.dayIndex === b.dayIndex && JSON.stringify(a.keys) === JSON.stringify(b.keys);
const sameClock = (a: OriginalOrchardPersonalFullClock | null, b: OriginalOrchardPersonalFullClock) =>
  a?.frame === b.frame && a.hour === b.hour && a.dayIndex === b.dayIndex && a.dayFraction === b.dayFraction && a.weather === b.weather;
const roofBytes = encodeRoofRle(new Uint16Array(cellCount));
type StoredPage = Readonly<{ cx: number; cy: number; tiles: Uint8Array; cells: Uint32Array; roofs: Uint8Array }>;
type Native = Readonly<{
  world: WorldStateRecord; pages: readonly StoredPage[]; systems: RoomSystemsSnapshot;
  fluid: Uint8Array; wetCells: number; originalWheat: boolean; schemaRoots: readonly number[];
}>;
type Checkpoint = Readonly<OriginalOrchardPersonalFullClock & { originalWheat: boolean; schemaRoots: readonly number[] }>;
type OwnerPhase = 'capture' | 'resume';

export function createOriginalOrchardPersonalFullTerrain(world: WorldSim, store: SqliteDb) {
  const db = SqliteDb.prototype.connection.call(store), room = world.roomId;
  const geometry = bindOriginalOrchardPersonalFullGeometry(world), layout = originalOrchardPersonalFullLayout();
  let restoring = false;
  let books: Readonly<{ base: string; day: string; world: string }> | undefined;
  function exactSchema(): readonly number[] | null {
    // Only read the already installed canonical original v1, v4 and v5.
    // Reopen does not run DDL, write a migration row or reinterpret old tables.
    books ??= Object.freeze({ base: readSchemaSql(), day: readRoomSystemsSql(), world: readWorldPersistenceSql() });
    const versions = [
      [MIGRATION_BASELINE_VERSION, MIGRATION_BASELINE_NAME, books.base],
      [ROOM_SYSTEMS_MIGRATION_VERSION, ROOM_SYSTEMS_MIGRATION_NAME, books.day],
      [WORLD_PERSISTENCE_MIGRATION_VERSION, WORLD_PERSISTENCE_MIGRATION_NAME, books.world],
    ] as const;
    const migrations = db.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version IN (?,?,?) ' +
      'OR name COLLATE NOCASE IN (?,?,?) ORDER BY version', [...versions.map(v => v[0]), ...versions.map(v => v[1])]);
    if (migrations.length !== versions.length || !versions.every(([v, n, sql], i) =>
        migrations[i]?.version === v && migrations[i]?.name === n && migrations[i]?.checksum === checksumOf(sql))) return null;
    const names = authoredTables.map(t => t.name);
    const rows = db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ' +
      'WHERE name COLLATE NOCASE IN (?,?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?,?) ORDER BY name COLLATE BINARY',
      [...names, ...names]);
    if (rows.length !== rootCount) return null; // no extra trigger, view, alias, or index
    const roots: number[] = [];
    for (const spec of authoredTables) {
      const expected = declaration(books[spec.book], 'TABLE', spec.name);
      const entry = rows.find(t => t.name === spec.name);
      const table = db.all("PRAGMA main.table_list('" + spec.name + "')", []);
      if (!expected || entry?.type !== 'table' || entry.tbl_name !== spec.name ||
          typeof entry.sql !== 'string' || compact(entry.sql) !== expected ||
          !safeInt(entry.rootpage) || entry.rootpage < 2 || table.length !== 1 ||
          table[0]?.schema !== 'main' || table[0]?.name !== spec.name || table[0]?.type !== 'table' ||
          table[0]?.ncol !== spec.columns || table[0]?.wr !== spec.wr || table[0]?.strict !== 0) return null;
      roots.push(entry.rootpage);
      const indices = db.all("PRAGMA main.index_list('" + spec.name + "')", []);
      if (indices.length !== spec.indexes.length) return null;
      for (const index of spec.indexes) {
        const row = indices.find(r => r.name === index.name);
        if (!row || row.origin !== index.origin || row.unique !== (index.origin === 'c' ? 0 : 1) || row.partial !== 0)
          return null;
        const keys = db.all("PRAGMA main.index_xinfo('" + index.name + "')", []).filter(k => k.key === 1);
        if (keys.length !== index.keys.length || !index.keys.every(([name, desc], i) =>
            keys[i]?.seqno === i && keys[i]?.name === name && keys[i]?.desc === desc && keys[i]?.coll === 'BINARY'))
          return null;
        const btree = rows.find(r => r.name === index.name);
        // A WITHOUT ROWID primary index shares its table root and has no
        // separate sqlite_schema row, unlike a rowid-table autoindex.
        if (!index.present) {
          if (btree) return null;
          continue;
        }
        if (btree?.type !== 'index' || btree.tbl_name !== spec.name || !safeInt(btree.rootpage) || btree.rootpage < 2)
          return null;
        if (index.origin === 'c') {
          const sql = declaration(books.base, 'INDEX', index.name);
          if (!sql || typeof btree.sql !== 'string' || compact(btree.sql) !== sql) return null;
        } else if (btree.sql !== null) return null;
        roots.push(btree.rootpage);
      }
    }
    return roots.length === rootCount && new Set(roots).size === rootCount ? Object.freeze(roots) : null;
  }
  function owns(root: object, op: OwnerPhase) {
    return isOriginalOrchardPersonalFullWorld(world) && world.roomId === room &&
      SqliteDb.prototype.connection.call(store) === db && hasOriginalNodeSqliteAdapter(db) &&
      db.nativeTransactionStatusSupported === true && db.isTransactionActive?.() === true &&
      readOriginalNodeSqliteNativeTransactionActive(db) === true &&
      ownsOriginalOrchardPrivateWorldRoot(root, op, world, db);
  }
  function encode(basis: Checkpoint) {
    return JSON.stringify([edition, room, basis.frame, basis.hour, basis.dayIndex, basis.dayFraction, basis.weather, basis.originalWheat, basis.schemaRoots]);
  }
  function decode(section: unknown): Checkpoint | null {
    if (typeof section !== 'string' || section.length > 320) return null;
    let s: unknown;
    try { s = JSON.parse(section); } catch { return null; }
    if (!Array.isArray(s) || s.length !== 9 || s[0] !== edition || s[1] !== room ||
        !safeInt(s[2]) || !hour(s[3]) || !safeInt(s[4]) || !fraction(s[5]) ||
        (s[6] !== 'CLEAR' && s[6] !== 'RAIN' && s[6] !== 'STORM') || typeof s[7] !== 'boolean' ||
        !Array.isArray(s[8]) || s[8].length !== rootCount || !s[8].every(r => safeInt(r) && r >= 2) ||
        new Set(s[8]).size !== rootCount)
      return null;
    const basis: Checkpoint = Object.freeze({ frame: s[2], hour: s[3], dayIndex: s[4], dayFraction: s[5],
      weather: s[6], originalWheat: s[7], schemaRoots: Object.freeze([...s[8]]) });
    return encode(basis) === section ? basis : null;
  }
  function native(schemaRoots = exactSchema()): Native | 'fresh' | null {
    if (!schemaRoots) return null;
    // This new file has exactly one native Room. Nullable or foreign room
    // keys in any of its four terrain/day tables mean this is not its cut.
    const foreign = db.get('SELECT 1 AS mixed FROM main.room_chunks WHERE room_id IS NOT ? ' +
      'UNION ALL SELECT 1 FROM main.room_chunk_roofs WHERE room_id IS NOT ? ' +
      'UNION ALL SELECT 1 FROM main.room_world_state WHERE room_id IS NOT ? ' +
      'UNION ALL SELECT 1 FROM main.room_systems_state WHERE room_id IS NOT ? LIMIT 1',
      [room, room, room, room]);
    if (foreign !== undefined) return null;
    const row = db.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at FROM main.room_world_state WHERE room_id=?', [room]);
    const daily = db.get('SELECT room_id,day_index,settled_json,key_count FROM main.room_systems_state WHERE room_id=?', [room]);
    const tiles = db.all('SELECT chunk_x,chunk_y,tiles_blob FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 10', [room]);
    const roofs = db.all('SELECT chunk_x,chunk_y,roofs_blob FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 10', [room]);
    if (row === undefined && daily === undefined && tiles.length === 0 && roofs.length === 0) return 'fresh';
    if (!row || !daily || row.room_id !== room || row.seed !== layout.seed || row.size_cells !== layout.side ||
        row.biome !== originalFallbackBiome || !safeInt(row.frame) || !safeInt(row.updated_at) ||
        !(row.fluid_blob instanceof Uint8Array) || row.fluid_blob.length !== 12 + layout.side * layout.side * 4 ||
        daily.room_id !== room || !safeInt(daily.day_index) || !safeInt(daily.key_count) ||
        typeof daily.settled_json !== 'string' || tiles.length !== layout.pages || roofs.length !== layout.pages) return null;
    const systems = loadRoomSystemsState(store, room);
    if (!systems.ok || systems.dropped !== 0 || systems.state.dayIndex !== daily.day_index ||
        systems.state.keys.length !== daily.key_count ||
        daily.settled_json !== JSON.stringify({ $v: 1, keys: systems.state.keys })) return null;
    const fluid = row.fluid_blob, amounts = readFluidAmounts(fluid);
    if (!amounts || amounts.width !== layout.side || amounts.height !== layout.side) return null;
    let originalWheat = false, wetCells = 0;
    const pages: StoredPage[] = [];
    for (let i = 0; i < layout.pages; i++) {
      const p = tiles[i], r = roofs[i], cx = i % 3, cy = Math.floor(i / 3);
      if (!p || !r || p.chunk_x !== cx || p.chunk_y !== cy || r.chunk_x !== cx || r.chunk_y !== cy ||
          !(p.tiles_blob instanceof Uint8Array) || p.tiles_blob.length !== cellCount * 4 ||
          !(r.roofs_blob instanceof Uint8Array) || !sameBytes(r.roofs_blob, roofBytes)) return null;
      const cells = unpackChunkBlob(p.tiles_blob);
      for (let j = 0; j < cellCount; j++) {
        const x = cx * CHUNK_W + j % CHUNK_W, y = cy * CHUNK_W + Math.floor(j / CHUNK_W);
        const base = layout.at(x, y, false), planted = layout.at(x, y, true), saved = cells[j];
        if (!base || !planted || (saved !== base.packed && saved !== planted.packed) ||
            amounts.amount[y * layout.side + x] !== base.amount) return null;
        if (saved !== base.packed) originalWheat = true;
        if (base.amount > 0) wetCells += 1;
      }
      pages.push(Object.freeze({ cx, cy, tiles: p.tiles_blob, cells, roofs: r.roofs_blob }));
    }
    const saved = Object.freeze({ room_id: room, seed: layout.seed, size_cells: layout.side,
      biome: originalFallbackBiome, frame: row.frame, fluid_blob: fluid, updated_at: row.updated_at });
    return Object.freeze({ world: saved, pages, systems: systems.state, fluid, wetCells, originalWheat, schemaRoots });
  }

  function captureInOwnerRoot(root: object, nowMs: number): string | null {
    if (!safeInt(nowMs) || !owns(root, 'capture')) return null;
    const terrain = geometry.captureTerrain(), clock = readOriginalOrchardPrivateClockRoot(root, 'capture', world, db);
    const systems = world.exportRoomSystemsSnapshot(), schemaRoots = exactSchema(), prior = native(schemaRoots);
    if (!terrain || !clock || !schemaRoots || !prior || terrain.frame !== clock.frame || systems.dayIndex !== clock.dayIndex ||
        (prior !== 'fresh' && (prior.world.frame > clock.frame || prior.systems.dayIndex > clock.dayIndex ||
          (!prior.originalWheat && terrain.originalWheat)))) return null;
    const fluid = packFluidAmounts(world.fluid);
    if (prior !== 'fresh' && !sameBytes(prior.fluid, fluid)) return null;
    const pages = terrain.pages.map(page => {
      const chunk = world.grid.getChunk(page.cx, page.cy);
      if (!chunk || chunk.serialize !== Chunk.prototype.serialize || chunk.version !== page.version)
        throw Error('Original Orchard page changed before checkpoint');
      return { cx: page.cx, cy: page.cy, blob: chunk.serialize(), roofs: encodeRoofRle(chunk.roofs) };
    });
    const changed = prior === 'fresh' ? pages : pages.filter((p, i) =>
      !sameBytes(p.blob, prior.pages[i]!.tiles) || !sameBytes(p.roofs, prior.pages[i]!.roofs));
    if (!terrain.current() || !sameClock(readOriginalOrchardPrivateClockRoot(root, 'capture', world, db), clock) ||
        !owns(root, 'capture')) return null;
    // Real native readers/writers, in the caller's outer root. Never mark
    // chunks saved before commit or reuse the legacy optional frame write.
    if (changed.length && saveChunkBatch(store, room, changed, nowMs) !== changed.length)
      throw Error('Original Orchard terrain page write was not exact');
    const written = saveRoomSystemsState(store, room, systems, nowMs, true);
    if (written.row !== 1 || written.keys !== systems.keys.length || written.dropped !== 0)
      throw Error('Original Orchard native day write was not exact');
    saveWorldState(store, {
      roomId: room, seed: layout.seed, sizeCells: layout.side, biome: originalFallbackBiome, frame: clock.frame, nowMs,
      ...(prior === 'fresh' ? { fluid } : { preserveFluidFrom: prior.world }),
    });
    const after = native();
    if (!after || after === 'fresh' || !sameBytes(after.schemaRoots, schemaRoots) ||
        after.world.frame !== clock.frame || after.world.updated_at !== nowMs ||
        after.originalWheat !== terrain.originalWheat || !sameBytes(after.fluid, fluid) || !sameSystems(after.systems, systems) ||
        !after.pages.every((p, i) => sameBytes(p.tiles, pages[i]!.blob) && sameBytes(p.roofs, pages[i]!.roofs)) ||
        !terrain.current() || !sameClock(readOriginalOrchardPrivateClockRoot(root, 'capture', world, db), clock) ||
        !owns(root, 'capture')) throw Error('Original Orchard terrain checkpoint readback changed');
    return encode({ ...clock, originalWheat: terrain.originalWheat, schemaRoots });
  }

  function restoreInOwnerRoot(root: object, section: unknown): boolean {
    if (restoring || !owns(root, 'resume')) return false;
    const checkpoint = decode(section), before = native();
    if (!checkpoint || !before || before === 'fresh' || !sameBytes(before.schemaRoots, checkpoint.schemaRoots) ||
        before.world.frame !== checkpoint.frame || before.systems.dayIndex !== checkpoint.dayIndex ||
        before.originalWheat !== checkpoint.originalWheat ||
        world.frame !== 0 || world.playerCount !== 0 || world.physics.bodies.size !== 0)
      return false;
    const coldHasMap = world.grid.chunks.size !== 0;
    if (coldHasMap && geometry.captureTerrain()?.originalWheat !== false) return false;
    if (!owns(root, 'resume')) return false;
    // From this point a refusal requires that the caller discard the
    // unpublished hot world. Never retry a partial install or start ticking.
    restoring = true;
    const result = world.restoreWorldFromDb(store, room);
    if (!result.applied || result.seedAdopted || result.seed !== layout.seed || result.storedSeed !== layout.seed ||
        result.frame !== checkpoint.frame || result.chunksLoaded !== layout.pages || result.chunksMissing !== 0 ||
        result.roofsLoaded !== layout.pages || result.roofsMissing !== 0 || result.fluidSkippedSolid !== 0 ||
        result.fluidUnreadable !== 0 || result.fluidCells !== before.wetCells)
      throw Error('Original Orchard native terrain cold restore is incomplete');
    const { fluid, grid } = world;
    if (!owns(root, 'resume') || fluid.setCell !== FluidField.prototype.setCell ||
        !sameBytes(packFluidAmounts(fluid), before.fluid)) throw Error('Original Orchard cold water amounts changed');
    for (const page of before.pages) {
      const chunk = grid.getChunk(page.cx, page.cy);
      if (!chunk || !sameBytes(chunk.cells, page.cells) || chunk.roofs.some(n => n !== 0))
        throw Error('Original Orchard cold packed terrain changed');
      // v5 restores real amounts and terrain, not the native FLV base
      // projection. Restore only the basis of those exact proven cells.
      for (let i = 0; i < cellCount; i++) {
        const x = page.cx * CHUNK_W + i % CHUNK_W, y = page.cy * CHUNK_W + Math.floor(i / CHUNK_W);
        fluid.setCell(x, y, { base: unpackTile(page.cells[i]!).base });
      }
    }
    const restoredSystems = world.restoreRoomSystemsFromDb(store, room);
    if (!restoredSystems.applied || restoredSystems.dropped !== 0 || restoredSystems.dayIndex !== checkpoint.dayIndex ||
        !sameSystems(world.exportRoomSystemsSnapshot(), before.systems) ||
        !restoreOriginalOrchardPrivateClockRoot(root, world, db, section))
      throw Error('Original Orchard true day clock cold restore is incomplete');
    const terrain = geometry.captureTerrain(), schemaRoots = exactSchema();
    if (!terrain || !schemaRoots || !sameBytes(schemaRoots, checkpoint.schemaRoots) ||
        terrain.frame !== checkpoint.frame || terrain.originalWheat !== checkpoint.originalWheat ||
        world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
        !sameBytes(packFluidAmounts(fluid), before.fluid) ||
        !sameClock(readOriginalOrchardPrivateClockRoot(root, 'resume', world, db), checkpoint) ||
        !terrain.current() || !owns(root, 'resume')) throw Error('Original Orchard cold terrain readback changed');
    return true;
  }
  return Object.freeze({ captureInOwnerRoot, restoreInOwnerRoot });
}

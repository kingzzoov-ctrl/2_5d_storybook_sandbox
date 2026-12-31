/** Exact V5 cuts for one selected original Night Kiln empty crate. Fresh,
 * take, rack and clean terminal use the actual same owner file transaction.
 * No generic chest, player bag, FLV/roof change or independent transaction. */
import { SqliteDb, hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive }
  from '../db/driver.sqlite.ts';
import {
  checksumOf, readSchemaSql, readWorldPersistenceSql, MIGRATION_BASELINE_NAME, MIGRATION_BASELINE_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME, WORLD_PERSISTENCE_MIGRATION_VERSION, saveChunk, saveChunkBatch, saveWorldState,
  unpackChunkBlob, type WorldStateRecord,
} from '../db/repo.ts';
import {
  readOriginalNightOwnRackShiftFile, readOriginalNightOwnRackShiftWorldRoot, type OriginalNightOwnRackShiftFile,
} from '../db/r2_original_night_rack_shift_private_file.ts';
import type { RoomRuntime } from '../net/room.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W, encodeRoofRle } from './chunk.ts';
import { readFluidAmounts } from './fluid.ts';
import {
  NIGHT_OWN_RACK_SHIFT_SIDE, NIGHT_OWN_RACK_SHIFT_SEED, NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME,
  NIGHT_OWN_RACK_SHIFT_PAGE_AXIS, NIGHT_OWN_RACK_SHIFT_PAGES, NIGHT_OWN_RACK_SHIFT_STOCK,
  NIGHT_OWN_RACK_SHIFT_RACK, originalNightOwnRackShiftCrateTransition, originalNightOwnRackShiftLayout,
  type NightOwnRackShiftFoot, type NightOwnRackShiftStage,
} from './r2_night_own_rack_shift_layout.ts';
import {
  isOriginalNightOwnRackShiftWorld, readOriginalNightOwnRackShiftGeometry,
  type NightOwnRackShiftStepProof, type NightOwnRackShiftTerrainImage,
} from './r2_night_own_rack_shift_geometry.ts';

export const NIGHT_OWN_RACK_SHIFT_TERRAIN_SECTION = 'night-own-rack-shift-native-terrain@1';
const SIDE = NIGHT_OWN_RACK_SHIFT_SIDE, AXIS = NIGHT_OWN_RACK_SHIFT_PAGE_AXIS, PAGES = NIGHT_OWN_RACK_SHIFT_PAGES;
const CELLS = CHUNK_W * CHUNK_W, FLV_BYTES = 12 + SIDE * SIDE * 4;
const roofBytes = encodeRoofRle(new Uint16Array(CELLS));
const pageIndex = (x: number, y: number) => Math.floor(y / CHUNK_W) * AXIS + Math.floor(x / CHUNK_W);
const slotIndex = (x: number, y: number) => (y % CHUNK_W) * CHUNK_W + (x % CHUNK_W);
const STOCK_PAGE = pageIndex(...NIGHT_OWN_RACK_SHIFT_STOCK), RACK_PAGE = pageIndex(...NIGHT_OWN_RACK_SHIFT_RACK);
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

const u32 = (n: unknown): n is number => whole(n) && n <= 0xffffffff;


type Phase = 'idle' | 'active';
type Use = 'install' | 'turn' | 'capture' | 'resume';
type SavedPage = Readonly<{
  cx: number; cy: number; version: number; tilesAt: number; roofAt: number; blob: Uint8Array; roofs: Uint8Array;
}>;
type NativeCut = Readonly<{
  stage: NightOwnRackShiftStage;
  state: Readonly<WorldStateRecord & { fluid_blob: Uint8Array }>;
  roots: readonly number[];
  pages: readonly SavedPage[];
}>;
type Pair = Readonly<{ seen: NativeCut; image: NightOwnRackShiftTerrainImage }>;
export type NightOwnRackShiftTerrainCut = Readonly<{
  stage: NightOwnRackShiftStage; frame: number; storedFrame: number; anchor: string; current(): boolean;
}>;

const bound = new WeakMap<OriginalNightOwnRackShiftFile, Readonly<{
  room: RoomRuntime; world: WorldSim; terrain: OriginalNightOwnRackShiftTerrain;
}>>();
export type OriginalNightOwnRackShiftTerrain = ReturnType<typeof makeTerrain>;
export function readOriginalNightOwnRackShiftTerrain(file: OriginalNightOwnRackShiftFile, room: RoomRuntime,
    world: WorldSim): OriginalNightOwnRackShiftTerrain | null {
  const found = bound.get(file);
  return found && found.room === room && found.world === world ? found.terrain : null;
}
export function createOriginalNightOwnRackShiftTerrain(file: OriginalNightOwnRackShiftFile, room: RoomRuntime,
    world: WorldSim): OriginalNightOwnRackShiftTerrain {
  const existing = readOriginalNightOwnRackShiftTerrain(file, room, world);
  if (existing) return existing;
  const f = readOriginalNightOwnRackShiftFile(file), geometry = readOriginalNightOwnRackShiftGeometry(file, room, world);
  if (!f || !geometry || bound.has(file) || !f.ownsRoom(room, world) || world.roomId !== f.roomId ||
      room.id !== f.roomId || room.ownerId !== f.ownerId || room.worldSaveHost !== world ||
      room.db !== f.db || Object.getPrototypeOf(f.db) !== SqliteDb.prototype ||
      SqliteDb.prototype.connection.call(f.db) !== f.raw ||
      !hasOriginalNodeSqliteAdapter(f.raw) || !isOriginalNightOwnRackShiftWorld(world) || STOCK_PAGE === RACK_PAGE)
    throw Error('Wrong selected original Night Kiln native terrain carrier');
  const terrain = makeTerrain(file, room, world, f, geometry);
  bound.set(file, Object.freeze({ room, world, terrain }));
  return terrain;
}

function sameNative(a: NativeCut, b: NativeCut) {
  return a.stage === b.stage && b.state.room_id === a.state.room_id && b.state.seed === a.state.seed &&
    b.state.size_cells === a.state.size_cells && b.state.biome === a.state.biome && b.state.frame === a.state.frame &&
    b.state.updated_at === a.state.updated_at && equal(b.state.fluid_blob, a.state.fluid_blob) &&
    equal(a.roots, b.roots) && a.pages.length === b.pages.length && a.pages.every((p, i) => {
      const q = b.pages[i];
      return q !== undefined && q.cx === p.cx && q.cy === p.cy && q.version === p.version &&
        q.tilesAt === p.tilesAt && q.roofAt === p.roofAt && equal(q.blob, p.blob) && equal(q.roofs, p.roofs);
    });
}

function makeTerrain(file: OriginalNightOwnRackShiftFile, room: RoomRuntime, world: WorldSim,
    identity: NonNullable<ReturnType<typeof readOriginalNightOwnRackShiftFile>>,
    geometry: NonNullable<ReturnType<typeof readOriginalNightOwnRackShiftGeometry>>) {
  const { raw, db, roomId, ownerId, installation, worldSaveId, saveEpoch, bindingDigest } = identity;
  const layout = originalNightOwnRackShiftLayout();
  type Root = NonNullable<ReturnType<typeof readOriginalNightOwnRackShiftWorldRoot>>;
  type Pending = Readonly<{ root: object; turn: Root; cut: NativeCut; prior: NativeCut; foot: NightOwnRackShiftFoot }>;
  let books: Readonly<{ base: string; world: string }> | undefined;
  let restoring = false;
  let established: NativeCut | null = null;
  let installAfter: Readonly<{ root: object; cut: NativeCut }> | null = null;
  let captureAfter: Readonly<{ root: object; cut: NativeCut }> | null = null;
  let writingRoot: object | null = null, pending: Pending | null = null, verifiedIdle: Pending | null = null;

  function actualNativePhase(phase: Phase) {
    const active = phase === 'active';
    return raw.nativeTransactionStatusSupported === true && raw.isTransactionActive?.() === active &&
      hasOriginalNodeSqliteAdapter(raw) && readOriginalNodeSqliteNativeTransactionActive(raw) === active;
  }

  function inPhase(phase: Phase, scope: 'live' | 'selected') {
    const f = readOriginalNightOwnRackShiftFile(file);
    return !!f && f.raw === raw && f.db === db && f.roomId === roomId && f.ownerId === ownerId &&
      f.installation === installation && f.worldSaveId === worldSaveId && f.saveEpoch === saveEpoch &&
      f.bindingDigest === bindingDigest && f.ownsRoom(room, world) &&
      room.db === db && room.id === roomId && room.ownerId === ownerId && room.worldSaveHost === world &&
      SqliteDb.prototype.connection.call(db) === raw && isOriginalNightOwnRackShiftWorld(world) && actualNativePhase(phase) &&
      (f.current(phase) || (scope === 'selected' &&
        (f.installingRoomCurrent(room, world, phase) || f.coldCurrent(phase))));
  }

  function rootOf(root: object, use: Use) {
    if (!inPhase('active', use === 'capture' || use === 'turn' ? 'live' : 'selected')) return null;
    const r = readOriginalNightOwnRackShiftWorldRoot(root, use, world, raw);
    return r && r.file === file && r.room === room && r.world === world && r.raw === raw && r.db === db &&
      u32(r.frame) && r.tick === r.frame && whole(r.nowMs) ? r : null;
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
      'FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 37', [roomId]);
    const roofs = raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at ' +
      'FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 37', [roomId]);
    if (row === undefined && tiles.length === 0 && roofs.length === 0) return 'fresh';
    if (!row || row.room_id !== roomId || row.seed !== NIGHT_OWN_RACK_SHIFT_SEED || row.size_cells !== SIDE ||
        row.biome !== NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME || !u32(row.frame) || !whole(row.updated_at) ||
        !(row.fluid_blob instanceof Uint8Array) || row.fluid_blob.byteLength !== FLV_BYTES ||
        tiles.length !== PAGES || roofs.length !== PAGES) return null;
    const amounts = readFluidAmounts(row.fluid_blob);
    if (!amounts || amounts.width !== SIDE || amounts.height !== SIDE || !amounts.amount.every(v => v === 0)) return null;
    // Infer only materialized physical stage from the two genuine raw words,
    // never owner custody, proof, sequence, progress, or old file authority.
    const bornAt = roofs[0]?.updated_at;
    if (!whole(bornAt) || row.updated_at < bornAt || row.frame === 0 && row.updated_at !== bornAt) return null;
    const images: Uint32Array[] = [], pages: SavedPage[] = [];
    for (let i = 0; i < PAGES; i += 1) {
      const cx = i % AXIS, cy = Math.floor(i / AXIS), t = tiles[i], r = roofs[i];
      if (!t || !r || t.chunk_x !== cx || t.chunk_y !== cy || r.chunk_x !== cx || r.chunk_y !== cy ||
          (t.version !== 1 && t.version !== 2) || !whole(t.updated_at) ||
          t.updated_at < bornAt || t.updated_at > row.updated_at || r.updated_at !== bornAt ||
          !(t.tiles_blob instanceof Uint8Array) || t.tiles_blob.byteLength !== CELLS * 4 ||
          !(r.roofs_blob instanceof Uint8Array) || !equal(r.roofs_blob, roofBytes)) return null;
      const blob = Uint8Array.from(t.tiles_blob);
      images.push(unpackChunkBlob(blob));
      pages.push(Object.freeze({ cx, cy, version: t.version, tilesAt: t.updated_at, roofAt: bornAt,
        blob, roofs: Uint8Array.from(r.roofs_blob) }));
    }
    const stockWord = images[STOCK_PAGE]?.[slotIndex(...NIGHT_OWN_RACK_SHIFT_STOCK)];
    const rackWord = images[RACK_PAGE]?.[slotIndex(...NIGHT_OWN_RACK_SHIFT_RACK)];
    const stage = (['stock', 'held', 'rack'] as const).find(s =>
      layout.packedAt(...NIGHT_OWN_RACK_SHIFT_STOCK, s) === stockWord &&
      layout.packedAt(...NIGHT_OWN_RACK_SHIFT_RACK, s) === rackWord);
    if (!stage || (stage !== 'stock' && row.frame === 0) ||
        (stage === 'rack' && pages[RACK_PAGE]!.tilesAt < pages[STOCK_PAGE]!.tilesAt)) return null;
    for (let i = 0; i < PAGES; i += 1) {
      const p = pages[i]!, cells = images[i]!;
      const revised = (i === STOCK_PAGE && stage !== 'stock') || (i === RACK_PAGE && stage === 'rack');
      if (p.version !== (revised ? 2 : 1) || (revised ? p.tilesAt < bornAt : p.tilesAt !== bornAt)) return null;
      for (let j = 0; j < CELLS; j += 1) {
        const x = p.cx * CHUNK_W + j % CHUNK_W, y = p.cy * CHUNK_W + Math.floor(j / CHUNK_W);
        if (cells[j] !== layout.packedAt(x, y, stage)) return null;
      }
    }
    return Object.freeze({ stage, roots, pages: Object.freeze(pages), state: Object.freeze({
      room_id: roomId, seed: NIGHT_OWN_RACK_SHIFT_SEED, size_cells: SIDE,
      biome: NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME, frame: row.frame, updated_at: row.updated_at,
      fluid_blob: Uint8Array.from(row.fluid_blob),
    }) });
  }

  function section(n: NativeCut): string {
    return JSON.stringify([NIGHT_OWN_RACK_SHIFT_TERRAIN_SECTION, roomId, installation, worldSaveId, saveEpoch,
      bindingDigest, layout.map, NIGHT_OWN_RACK_SHIFT_SEED, SIDE, NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME,
      n.stage, n.state.frame, n.state.updated_at, n.roots, n.pages.map(p => [p.version, p.tilesAt, p.roofAt])]);
  }

  function congruent(saved: NativeCut, hot: NightOwnRackShiftTerrainImage, exactFrame: boolean): boolean {
    if (saved.stage !== hot.stage || (exactFrame ? saved.state.frame !== hot.frame : saved.state.frame > hot.frame))
      return false;
    const b = hot.readBytes();
    return b !== null && b.pages.length === PAGES && equal(b.fluid, saved.state.fluid_blob) &&
      b.pages.every((p, i) => {
        const s = saved.pages[i];
        return s !== undefined && p.cx === s.cx && p.cy === s.cy && equal(p.blob, s.blob) && equal(p.roofs, s.roofs);
      });
  }

  function pairRead(phase: Phase, scope: 'live' | 'selected', exactFrame: boolean,
      expected: NativeCut | null): Pair | null {
    if (!inPhase(phase, scope)) return null;
    const seen = native(), image = geometry.captureTerrain(phase);
    return seen && seen !== 'fresh' && (!expected || sameNative(expected, seen)) &&
      image && congruent(seen, image, exactFrame) && inPhase(phase, scope) && image.current()
      ? { seen, image } : null;
  }

  function samePair(first: Pair, phase: Phase, scope: 'live' | 'selected', exact: boolean): boolean {
    if (!first.image.current()) return false;
    const again = pairRead(phase, scope, exact, first.seen);
    return !!again && again.image.frame === first.image.frame && first.image.current();
  }

  function cutOf(first: Pair, current: () => boolean): NightOwnRackShiftTerrainCut {
    return Object.freeze({ stage: first.seen.stage, frame: first.image.frame, storedFrame: first.seen.state.frame,
      anchor: section(first.seen), current });
  }

  function readTerrainCut(phase: Phase = 'idle'): NightOwnRackShiftTerrainCut | null {
    try {
      const expected = established;
      if (!expected || writingRoot || pending) return null;
      const first = pairRead(phase, 'live', false, expected);
      return first ? cutOf(first, () => {
        try {
          return !writingRoot && !pending && established === expected &&
            samePair(first, phase, 'live', false) && established === expected;
        } catch { return false; }
      }) : null;
    } catch { return null; }
  }

  function readTerrainCutCold(root: object, use: 'capture' | 'resume'): NightOwnRackShiftTerrainCut | null {
    try {
      const r = rootOf(root, use), scope = use === 'capture' ? 'live' : 'selected';
      const expected = use === 'resume' ? established : captureAfter?.root === root ? captureAfter.cut : null;
      if (!r || !expected || writingRoot || pending || r.frame !== world.frame) return null;
      const first = pairRead('active', scope, true, expected);
      if (!first || first.image.frame !== r.frame || rootOf(root, use) !== r) return null;
      return cutOf(first, () => {
        try {
          return !writingRoot && !pending && rootOf(root, use) === r &&
            samePair(first, 'active', scope, true) && rootOf(root, use) === r;
        } catch { return false; }
      });
    } catch { return null; }
  }

  function idleCurrent(): boolean {
    return readTerrainCut('idle') !== null;
  }

  function saveFrame(frame: number, nowMs: number, old: NativeCut | null, fluid: Uint8Array) {
    saveWorldState(db, { roomId, seed: NIGHT_OWN_RACK_SHIFT_SEED, sizeCells: SIDE,
      biome: NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME, frame, nowMs,
      ...(old ? { preserveFluidFrom: old.state } : { fluid }),
    });
  }

  function installFreshInOwnerRoot(root: object, nowMs: number): string | null {
    const r = rootOf(root, 'install');
    if (established || installAfter || !r || r.nowMs !== nowMs || r.frame !== 0 || world.frame !== 0 ||
        native() !== 'fresh' || rootOf(root, 'install') !== r) return null;
    if (!geometry.installFreshInOwnerRoot(root)) return null;
    const hot = geometry.captureTerrain('active'), data = hot?.readBytes();
    if (!hot || !data || hot.stage !== 'stock' || hot.frame !== 0 || data.pages.length !== PAGES ||
        rootOf(root, 'install') !== r || !hot.current() || native() !== 'fresh')
      throw Error('Original Night Kiln fresh native terrain changed');
    if (saveChunkBatch(db, roomId, data.pages, nowMs) !== PAGES)
      throw Error('Original Night Kiln original pages not written exactly once');
    saveFrame(0, nowMs, null, data.fluid);
    const after = pairRead('active', 'selected', true, null);
    if (!after || after.seen.stage !== 'stock' || after.seen.state.updated_at !== nowMs ||
        !after.seen.pages.every(p => p.version === 1 && p.tilesAt === nowMs && p.roofAt === nowMs) ||
        !hot.current() || rootOf(root, 'install') !== r)
      throw Error('Original Night Kiln initial native V5 readback failed');
    established = after.seen;
    installAfter = Object.freeze({ root, cut: after.seen });
    return section(after.seen);
  }

  function readFreshInstalledCut(root: object): NightOwnRackShiftTerrainCut | null {
    try {
      const r = rootOf(root, 'install'), pinned = installAfter;
      if (!r || !pinned || pinned.root !== root || established !== pinned.cut || r.frame !== 0 ||
          pinned.cut.stage !== 'stock') return null;
      const first = pairRead('active', 'selected', true, pinned.cut);
      if (!first || rootOf(root, 'install') !== r) return null;
      return cutOf(first, () => {
        try {
          return installAfter === pinned && established === pinned.cut && rootOf(root, 'install') === r &&
            samePair(first, 'active', 'selected', true) && rootOf(root, 'install') === r;
        } catch { return false; }
      });
    } catch { return null; }
  }

  function captureInOwnerRoot(root: object, nowMs: number): string | null {
    const r = rootOf(root, 'capture'), expected = established;
    if (!r || !expected || writingRoot || pending || captureAfter?.root === root || r.nowMs !== nowMs ||
        r.frame !== world.frame || nowMs < expected.state.updated_at) return null;
    const before = pairRead('active', 'live', false, expected), bytes = before?.image.readBytes();
    if (!before || !bytes || r.frame !== before.image.frame || !before.image.current() ||
        rootOf(root, 'capture') !== r) return null;
    const advances = before.seen.state.frame !== r.frame;
    if (advances) saveFrame(r.frame, nowMs, before.seen, bytes.fluid);
    const wanted = { ...before.seen, state: { ...before.seen.state,
      frame: r.frame, updated_at: advances ? nowMs : before.seen.state.updated_at } };
    const after = pairRead('active', 'live', true, wanted);
    if (!after || !before.image.current() || rootOf(root, 'capture') !== r)
      throw Error('Original Night Kiln terminal V5 cut changed');
    captureAfter = Object.freeze({ root, cut: after.seen });
    return section(after.seen);
  }

  /** Caller must also establish the original canonical same-actor ordered
   * journal action on this exact root. No substitute SQL/write-on-replay. */
  function writeCrateInOwnerWork(root: object, proof: NightOwnRackShiftStepProof,
      nowMs: number): NightOwnRackShiftTerrainCut | null {
    const r = rootOf(root, 'turn'), expected = established, move = originalNightOwnRackShiftCrateTransition(proof.step);
    if (!r?.actor || !r.turn || r.turn.command.op !== proof.step || !move || !expected || writingRoot || pending ||
        proof.stage !== move.from || expected.stage !== move.from || r.nowMs !== nowMs ||
        r.frame !== world.frame || r.frame !== proof.frame || r.tick !== proof.roomTick ||
        r.frame < expected.state.frame || nowMs < expected.state.updated_at ||
        !r.actor.current('active') || !geometry.isCurrentStepProof(r.turn.handle, proof, 'active')) return null;
    const before = pairRead('active', 'live', false, expected);
    if (!before || !before.image.current() || rootOf(root, 'turn') !== r ||
        !geometry.isCurrentStepProof(r.turn.handle, proof, 'active')) return null;
    const n = pageIndex(...move.at), slot = slotIndex(...move.at), prior = before.seen.pages[n];
    if (!prior || prior.version !== 1 || !actualNativePhase('active')) return null;
    const count = raw.get('SELECT total_changes() AS n', [])?.n;
    if (!whole(count) || rootOf(root, 'turn') !== r) return null;

    writingRoot = root;
    // After entering this synchronous branch an exception/unknown may have
    // changed the hot cell. Never compensate, replay, or reopen that lane.
    const hot = geometry.applyCrateInOwnerTurn(root, proof);
    if (!hot) {
      writingRoot = null;
      return null;
    }
    const data = hot.readBytes(), currentPage = data?.pages[n];
    if (!data || !currentPage || hot.stage !== move.to || hot.frame !== r.frame || !hot.current() ||
        currentPage.cx !== prior.cx || currentPage.cy !== prior.cy ||
        currentPage.blob.byteLength !== CELLS * 4 || !equal(data.fluid, before.seen.state.fluid_blob) ||
        data.pages.length !== PAGES || !data.pages.every((p, i) => {
          const old = before.seen.pages[i]!;
          return p.cx === old.cx && p.cy === old.cy && equal(p.roofs, old.roofs) &&
            (i === n || equal(p.blob, old.blob));
        })) throw Error('Original Night Kiln hot crate cut changed unrelated terrain');
    const oldWords = unpackChunkBlob(prior.blob), newWords = unpackChunkBlob(currentPage.blob);
    if (oldWords[slot] !== layout.packedAt(...move.at, move.from) ||
        newWords[slot] !== layout.packedAt(...move.at, move.to) || oldWords[slot] === newWords[slot] ||
        !oldWords.every((v, i) => i === slot || v === newWords[i]) ||
        rootOf(root, 'turn') !== r || !r.actor.current('active'))
      throw Error('Original Night Kiln crate is not the exact original single-slot change');
    saveChunk(db, roomId, prior.cx, prior.cy, currentPage.blob, nowMs, prior.version + 1);
    saveFrame(r.frame, nowMs, before.seen, data.fluid);
    const wanted: NativeCut = {
      ...before.seen, stage: move.to,
      state: { ...before.seen.state, frame: r.frame, updated_at: nowMs },
      pages: before.seen.pages.map((p, i) => i === n ?
        { ...p, version: p.version + 1, tilesAt: nowMs, blob: currentPage.blob } : p),
    };
    const after = pairRead('active', 'live', true, wanted);
    if (!after || raw.get('SELECT total_changes() AS n', [])?.n !== count + 2 ||
        rootOf(root, 'turn') !== r || !r.actor.current('active') || !hot.current())
      throw Error('Original Night Kiln active native crate readback is uncertain');
    pending = Object.freeze({ root, turn: r, cut: after.seen, prior: expected, foot: proof.foot });
    const cut = readTerrainWorkCut(root, 'active');
    if (!cut) throw Error('Original Night Kiln actual work cut is uncertain');
    return cut;
  }

  function workCurrent(p: Pending, phase: Phase): boolean {
    const a = p.turn.actor;
    return pending === p && established === p.prior && writingRoot === p.root &&
      !!a && a.current(phase) && world.frame === p.turn.frame && room.state.meta.tick === p.turn.tick &&
      inPhase(phase, 'live') && (phase === 'idle' || rootOf(p.root, 'turn') === p.turn);
  }

  function readTerrainWorkCut(root: object, phase: Phase): NightOwnRackShiftTerrainCut | null {
    try {
      const p = pending;
      if (!p || p.root !== root || !workCurrent(p, phase)) return null;
      const first = pairRead(phase, 'live', true, p.cut);
      if (!first || !workCurrent(p, phase)) return null;
      return cutOf(first, () => {
        try {
          if (!workCurrent(p, phase) || !samePair(first, phase, 'live', true) || !workCurrent(p, phase)) return false;
          if (phase === 'idle') verifiedIdle = p;
          return true;
        } catch { return false; }
      });
    } catch { return null; }
  }

  /** Called synchronously by the sole Host candidate settler after its active
   * and idle combined readbacks. No new SQLite query or writer runs here. */
  function acceptCommittedCrateWork(root: object): boolean {
    try {
      const p = pending, a = p?.turn.actor;
      if (!p || !a || p.root !== root || verifiedIdle !== p || established !== p.prior || writingRoot !== root ||
          !actualNativePhase('idle') || room.db !== db || room.worldSaveHost !== world || room.id !== roomId ||
          room.ownerId !== ownerId || room.state.meta.tick !== p.turn.tick || room.members.size !== 1 ||
          world.playerCount !== 1 || world.physics.bodies.size !== 1 || world.physics.bodies.get(ownerId) !== a.body ||
          a.body.x !== p.foot[0] || a.body.y !== p.foot[1] || a.body.z !== p.foot[2] ||
          !geometry.hotShapeCurrent(p.turn.frame, p.cut.stage)) return false;
      established = p.cut;
      pending = null;
      writingRoot = null;
      verifiedIdle = null;
      return true;
    } catch { return false; }
  }

  function verifiedStoredCold(root: object, sealed: unknown): NativeCut | null {
    const r = rootOf(root, 'resume');
    if (!r || typeof sealed !== 'string' || sealed.length > 4096 || r.sections?.terrain !== sealed) return null;
    const before = native();
    return before && before !== 'fresh' && before.state.frame === r.frame && section(before) === sealed &&
      rootOf(root, 'resume') === r ? before : null;
  }

  function readStoredColdSource(root: object, sealed: unknown): NightOwnRackShiftTerrainCut | null {
    try {
      const first = verifiedStoredCold(root, sealed);
      if (!first) return null;
      return Object.freeze({
        stage: first.stage, frame: first.state.frame, storedFrame: first.state.frame, anchor: section(first),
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
    if (restoring || established || world.restoreWorldFromDb !== WorldSim.prototype.restoreWorldFromDb ||
        world.frame !== 0 || room.members.size !== 0 || world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
        world.grid.chunks.size !== 0) return false;
    const r = rootOf(root, 'resume'), before = verifiedStoredCold(root, sealed);
    const counters = () => [
      raw.get('SELECT total_changes() AS n', [])?.n,
      raw.get('PRAGMA main.schema_version', [])?.schema_version,
      raw.get('PRAGMA main.data_version', [])?.data_version,
    ];
    if (!r || !before) return false;
    const counts = counters();
    if (!counts.every(whole) || rootOf(root, 'resume') !== r) return false;
    restoring = true;
    const restored = WorldSim.prototype.restoreWorldFromDb.call(world, db, roomId);
    if (!restored.applied || restored.seedAdopted || restored.seed !== NIGHT_OWN_RACK_SHIFT_SEED ||
        restored.storedSeed !== NIGHT_OWN_RACK_SHIFT_SEED || restored.frame !== before.state.frame ||
        restored.chunksLoaded !== PAGES || restored.chunksMissing !== 0 ||
        restored.roofsLoaded !== PAGES || restored.roofsMissing !== 0 ||
        restored.fluidCells !== 0 || restored.fluidUnreadable !== 0 || restored.fluidSkippedSolid !== 0 ||
        rootOf(root, 'resume') !== r || !geometry.acceptRestoredInOwnerRoot(root, before.stage))
      throw Error('Original Night Kiln native restore did not materialize the original complete terrain');
    const after = pairRead('active', 'selected', true, before);
    if (!after || !counters().every((v, i) => v === counts[i]) ||
        room.members.size !== 0 || world.playerCount !== 0 || world.physics.bodies.size !== 0 ||
        !after.image.current() || rootOf(root, 'resume') !== r)
      throw Error('Original Night Kiln cold native terrain/source readback is uncertain');
    established = after.seen;
    return true;
  }

  return Object.freeze({
    idleCurrent, readTerrainCut, readTerrainCutCold, readStoredColdSource, readFreshInstalledCut,
    installFreshInOwnerRoot, captureInOwnerRoot, restoreInOwnerRoot,
    writeCrateInOwnerWork, readTerrainWorkCut, acceptCommittedCrateWork,
  });
}

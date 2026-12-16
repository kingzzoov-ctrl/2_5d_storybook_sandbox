import { isAbsolute } from 'node:path';
import type { SqlConnection } from './driver.sqlite.ts';

/**
 * Dedicated R2 engineering store, no file opening, startup, migration, room
 * middleware, public water state, normal inventory, or reward authority.
 * An already-staged sealed consignment is an actor-owned custody row. The
 * trusted installer supplies ready rows; this module cannot prove the run
 * through the map or accept a player-supplied arrival attestation.
 */
const CONTENT = 'storybook-r2-preview@1';
const CHAPTER = 'creek-bay';
const MAP = 'creek-bay-graybox@2';
const SCHEMA = 1;
const MAX_REV = Number.MAX_SAFE_INTEGER;
const defs = [
  ['r2_creek_identity', `CREATE TABLE r2_creek_identity (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    schema_version INTEGER NOT NULL CHECK (schema_version > 0),
    content_key TEXT NOT NULL,
    chapter TEXT NOT NULL,
    map_version TEXT NOT NULL,
    world_save_id TEXT NOT NULL,
    save_epoch TEXT NOT NULL
  ) STRICT`],
  ['r2_creek_actor', `CREATE TABLE r2_creek_actor (
    actor_id TEXT PRIMARY KEY NOT NULL
  ) STRICT`],
  ['r2_creek_custody', `CREATE TABLE r2_creek_custody (
    claim_id TEXT PRIMARY KEY NOT NULL,
    actor_id TEXT NOT NULL REFERENCES r2_creek_actor(actor_id),
    revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND ${MAX_REV}),
    stage TEXT NOT NULL CHECK (stage IN ('ready', 'consumed')),
    UNIQUE (claim_id, actor_id)
  ) STRICT`],
  ['r2_creek_work_receipt', `CREATE TABLE r2_creek_work_receipt (
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    claim_id TEXT NOT NULL UNIQUE,
    prior_revision INTEGER NOT NULL CHECK (prior_revision BETWEEN 0 AND ${MAX_REV - 1}),
    consumed_revision INTEGER NOT NULL CHECK (consumed_revision = prior_revision + 1),
    PRIMARY KEY (actor_id, request_id),
    FOREIGN KEY (claim_id, actor_id) REFERENCES r2_creek_custody(claim_id, actor_id)
  ) STRICT`],
] as const;
const installedSchema = new Map<string, string>(defs);
type Storage = { readonly kind: 'memory' } | { readonly kind: 'disposable-file'; readonly exactPath: string };

export interface R2CreekBayStoreScope {
  readonly contentKey: string;
  readonly chapter: string;
  readonly mapVersion: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
}
interface ReadyClaim {
  readonly claimId: string;
  readonly actorId: string;
  readonly revision: number;
}
export type R2CreekBayStoreOptions = {
  readonly storage: Storage;
  readonly scope: R2CreekBayStoreScope;
  /** Explicitly approve the same roster each time. No public actor lookup. */
  readonly actors: readonly string[];
} & (
  | { readonly mode: 'create-fresh'; readonly readyClaims: readonly ReadyClaim[] }
  | { readonly mode: 'reopen' }
);
const seatBrand: unique symbol = Symbol('R2 durable receipt seat');
export interface R2CreekBayStoreSeat { readonly [seatBrand]: true }
export interface R2CreekBayReceiveRequest {
  readonly scope: R2CreekBayStoreScope;
  readonly requestId: string;
  readonly claimId: string;
  readonly expectedCustodyRev: number;
}
type Denial = 'FOREIGN_SEAT' | 'INVALID_REQUEST' | 'WRONG_SCOPE' | 'REQUEST_CONFLICT' |
  'CLAIM_UNAVAILABLE' | 'CLAIM_ALREADY_CONSUMED' | 'STALE_CUSTODY_REV';
const deny = <R extends Denial>(reason: R) => ({ status: 'denied' as const, reason });

const exactKeys = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const validId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 128 && !/[^a-zA-Z0-9._-]/.test(v);
const validRev = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const scopeKeys = ['contentKey', 'chapter', 'mapVersion', 'worldSaveId', 'saveEpoch'] as const;
function validScope(v: unknown): v is R2CreekBayStoreScope {
  return exactKeys(v, scopeKeys) && v.contentKey === CONTENT && v.chapter === CHAPTER && v.mapVersion === MAP &&
    validId(v.worldSaveId) && validId(v.saveEpoch);
}
function sameScope(a: R2CreekBayStoreScope, b: R2CreekBayStoreScope) {
  return scopeKeys.every(k => a[k] === b[k]);
}
function validateOptions(o: R2CreekBayStoreOptions) {
  const common = ['mode', 'storage', 'scope', 'actors'] as const;
  if (o === null || typeof o !== 'object' || (o.mode !== 'create-fresh' && o.mode !== 'reopen') ||
      !exactKeys(o, o.mode === 'create-fresh' ? [...common, 'readyClaims'] : common) || !validScope(o.scope)) {
    throw new Error('Invalid or unsupported isolated R2 store scope');
  }
  const st = o.storage;
  if ((st?.kind === 'memory' && !exactKeys(st, ['kind'])) ||
      (st?.kind === 'disposable-file' && (!exactKeys(st, ['kind', 'exactPath']) ||
        typeof st.exactPath !== 'string' || st.exactPath.includes('\0') || !isAbsolute(st.exactPath))) ||
      (st?.kind !== 'memory' && st?.kind !== 'disposable-file')) {
    throw new Error('R2 store needs explicit dedicated memory or an exact disposable file');
  }
  const actors = Array.isArray(o.actors) && [...o.actors];
  if (!actors || actors.length < 1 || actors.length > 64 || !actors.every(validId) || new Set(actors).size !== actors.length) {
    throw new Error('Invalid R2 installer actor roster');
  }
  const claims = o.mode === 'create-fresh' ? (Array.isArray(o.readyClaims) && [...o.readyClaims]) : [];
  if (!claims || claims.length > 256 || claims.some(c => !exactKeys(c, ['claimId', 'actorId', 'revision']) ||
      !validId(c.claimId) || !validId(c.actorId) || !actors.includes(c.actorId) || !validRev(c.revision) || c.revision >= MAX_REV) ||
      new Set(claims.map(c => c.claimId)).size !== claims.length) throw new Error('Invalid staged ready custody');
  return { mode: o.mode, scope: Object.freeze({ ...o.scope }), storage: Object.freeze({ ...st }),
    actors: [...actors].sort(), claims: claims.map(c => ({ ...c })) };
}

function requireDedicated(conn: SqlConnection, storage: Storage) {
  const dbs = conn.all('PRAGMA database_list', []);
  if (dbs.length !== 1 || dbs[0]?.name !== 'main' ||
      dbs[0].file !== (storage.kind === 'memory' ? '' : storage.exactPath) ||
      conn.get('PRAGMA foreign_keys', [])?.foreign_keys !== 1 ||
      conn.get('PRAGMA application_id', [])?.application_id !== 0 ||
      conn.get('PRAGMA user_version', [])?.user_version !== 0) {
    throw new Error('Unapproved SQLite connection for R2');
  }
  // Read the existing settings, never tune the connection (especially not
  // a foreign file). File-backed rollback must use a persistent journal and
  // FULL/EXTRA writes. This does not claim hardware/power-failure validation.
  const journal = conn.get('PRAGMA journal_mode', [])?.journal_mode;
  if (storage.kind === 'memory') {
    if (journal !== 'memory') throw new Error('Invalid isolated memory journal');
  } else {
    const sync = conn.get('PRAGMA synchronous', [])?.synchronous;
    if (!(journal === 'delete' || journal === 'truncate' || journal === 'persist' || journal === 'wal') ||
        (sync !== 2 && sync !== 3)) throw new Error('Unsafe journal or synchronous mode for R2 disposable file');
  }
}

function catalog(conn: SqlConnection) {
  return conn.all('SELECT type, name, tbl_name, sql FROM main.sqlite_schema ORDER BY name', []);
}
function verifyEmpty(conn: SqlConnection) {
  if (catalog(conn).length !== 0) throw new Error('R2 bootstrap refuses nonempty SQLite schema');
}
function verifyStore(conn: SqlConnection, scope: R2CreekBayStoreScope, actors: readonly string[]) {
  const rows = catalog(conn);
  const names = new Set<string>();
  for (const r of rows) {
    if (r.type === 'table' && typeof r.name === 'string' && r.tbl_name === r.name &&
        installedSchema.get(r.name) === r.sql) {
      names.add(r.name);
    } else if (!(r.type === 'index' && r.sql === null && typeof r.tbl_name === 'string' &&
                 installedSchema.has(r.tbl_name) && typeof r.name === 'string' &&
                 r.name.startsWith('sqlite_autoindex_' + r.tbl_name + '_'))) {
      throw new Error('Unknown SQLite schema object in R2 store');
    }
  }
  if (names.size !== defs.length) throw new Error('Missing isolated R2 schema');
  const marker = conn.get('SELECT schema_version, content_key, chapter, map_version, world_save_id, save_epoch FROM main.r2_creek_identity WHERE singleton = 1', []);
  if (!marker || marker.schema_version !== SCHEMA || marker.content_key !== scope.contentKey || marker.chapter !== scope.chapter ||
      marker.map_version !== scope.mapVersion || marker.world_save_id !== scope.worldSaveId || marker.save_epoch !== scope.saveEpoch) {
    throw new Error('Foreign R2 store marker, scope, or schema version');
  }
  const roster = conn.all('SELECT actor_id FROM main.r2_creek_actor ORDER BY actor_id', []);
  if (roster.length !== actors.length || roster.some((r, i) => r.actor_id !== actors[i])) {
    throw new Error('Foreign R2 installer actor roster');
  }
}

/** The dedicated connection cannot join an ambient transaction. A failed
 * BEGIN is outside the catch so it cannot roll back another owner's work. */
function immediate<T>(conn: SqlConnection, run: () => T): T {
  conn.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    conn.exec('COMMIT');
    return result;
  } catch (error) {
    try { conn.exec('ROLLBACK'); }
    catch (rollback) { throw new AggregateError([error, rollback], 'Uncertain R2 transaction; reopen and inspect its receipt'); }
    throw error;
  }
}

type SqlRow = Record<string, unknown>;
function idFromRow(v: unknown): string {
  if (!validId(v)) throw new Error('Invalid ID in isolated R2 row');
  return v;
}
function revFromRow(v: unknown): number {
  if (!validRev(v)) throw new Error('Invalid revision in isolated R2 row');
  return v;
}

function decodeReceipt(scope: R2CreekBayStoreScope, actorId: string, row: SqlRow) {
  const claimId = idFromRow(row.claim_id);
  const requestId = idFromRow(row.request_id);
  const priorCustodyRev = revFromRow(row.prior_revision), consumedCustodyRev = revFromRow(row.consumed_revision);
  if (priorCustodyRev + 1 !== consumedCustodyRev) throw new Error('Inconsistent receipt revision');
  return {
    kind: 'sealed-spares-received' as const,
    receiptKey: JSON.stringify([scope.worldSaveId, scope.saveEpoch, actorId, 'sealed-spares-received', claimId]),
    actorId, claimId, requestId, priorCustodyRev, consumedCustodyRev,
  };
}

/**
 * No implicit destination: pass a caller-owned dedicated connection and an
 * explicit disposable path or memory authorization. Neither opening,
 * deleting, closing, altering connection pragmas nor migrating v1 is this
 * store's job. Only the trusted local installer sees issued seats.
 */
export function createR2CreekBayStore(conn: SqlConnection, options: R2CreekBayStoreOptions) {
  const { mode, scope, storage, actors, claims } = validateOptions(options);
  function preflight() {
    requireDedicated(conn, storage);
    verifyStore(conn, scope, actors);
  }
  if (mode === 'create-fresh') {
    // Even BEGIN IMMEDIATE is deferred until a read-only preflight has
    // rejected unknown targets. Lock and recheck to close the create race.
    requireDedicated(conn, storage);
    verifyEmpty(conn);
    immediate(conn, () => {
      requireDedicated(conn, storage);
      verifyEmpty(conn);
      for (const [, sql] of defs) conn.exec(sql);
      conn.run(
        'INSERT INTO main.r2_creek_identity(singleton,schema_version,content_key,chapter,map_version,world_save_id,save_epoch) VALUES (1,?,?,?,?,?,?)',
        [SCHEMA, scope.contentKey, scope.chapter, scope.mapVersion, scope.worldSaveId, scope.saveEpoch],
      );
      for (const actorId of actors) conn.run('INSERT INTO main.r2_creek_actor(actor_id) VALUES (?)', [actorId]);
      for (const c of claims) conn.run(
        'INSERT INTO main.r2_creek_custody(claim_id,actor_id,revision,stage) VALUES (?,?,?,\'ready\')',
        [c.claimId, c.actorId, c.revision],
      );
      preflight();
    });
  } else {
    preflight();
  }

  const members = new Map<R2CreekBayStoreSeat, string>();
  const seats = Object.freeze(actors.map(actorId => {
    const seat: R2CreekBayStoreSeat = Object.freeze({ [seatBrand]: true as const });
    members.set(seat, actorId);
    return Object.freeze({ actorId, seat });
  }));

  return {
    scope,
    seats,
    readOwn(seat: R2CreekBayStoreSeat) {
      const actorId = members.get(seat);
      if (actorId === undefined) return deny('FOREIGN_SEAT');
      preflight();
      // Read the same scope and actor with custody and receipts in one SQL
      // snapshot. LEFT JOIN distinguishes no claims from a changed identity.
      const snapshot = conn.all(`SELECT c.claim_id, c.revision, c.stage, r.request_id, r.prior_revision, r.consumed_revision
        FROM main.r2_creek_identity i JOIN main.r2_creek_actor a ON a.actor_id = ?
        LEFT JOIN main.r2_creek_custody c ON c.actor_id = a.actor_id
        LEFT JOIN main.r2_creek_work_receipt r ON r.claim_id = c.claim_id AND r.actor_id = c.actor_id
        WHERE i.singleton = 1 AND i.schema_version = ? AND i.content_key = ? AND i.chapter = ?
        AND i.map_version = ? AND i.world_save_id = ? AND i.save_epoch = ? ORDER BY c.claim_id`,
      [actorId, SCHEMA, scope.contentKey, scope.chapter, scope.mapVersion, scope.worldSaveId, scope.saveEpoch]);
      if (snapshot.length === 0) throw new Error('R2 scope or actor changed during read');
      const own = snapshot.filter(row => row.claim_id !== null);
      return {
        status: 'owned' as const,
        claims: own.map(r => {
          if ((r.stage !== 'ready' && r.stage !== 'consumed') ||
              (r.stage === 'ready' ? r.request_id !== null : r.request_id === null || r.revision !== r.consumed_revision)) {
            throw new Error('Inconsistent custody and receipt');
          }
          return { claimId: idFromRow(r.claim_id), revision: revFromRow(r.revision), stage: r.stage };
        }),
        receipts: own.filter(r => r.request_id !== null).map(r => decodeReceipt(scope, actorId, r)),
      };
    },
    receive(seat: R2CreekBayStoreSeat, request: R2CreekBayReceiveRequest) {
      const actorId = members.get(seat);
      if (actorId === undefined) return deny('FOREIGN_SEAT');
      if (!exactKeys(request, ['scope', 'requestId', 'claimId', 'expectedCustodyRev']) ||
          !validId(request.requestId) || !validId(request.claimId) ||
          !validRev(request.expectedCustodyRev) || request.expectedCustodyRev >= MAX_REV) return deny('INVALID_REQUEST');
      if (!validScope(request.scope) || !sameScope(scope, request.scope)) return deny('WRONG_SCOPE');
      const { requestId, claimId, expectedCustodyRev } = request;
      preflight();
      return immediate(conn, () => {
        preflight();
        const known = conn.get(`SELECT r.request_id, r.claim_id, r.prior_revision, r.consumed_revision,
          c.stage AS custody_stage, c.revision AS custody_revision
          FROM main.r2_creek_work_receipt r JOIN main.r2_creek_custody c
          ON c.claim_id = r.claim_id AND c.actor_id = r.actor_id
          WHERE r.actor_id = ? AND r.request_id = ?`, [actorId, requestId]);
        if (known) {
          if (known.claim_id !== claimId || known.prior_revision !== expectedCustodyRev) return deny('REQUEST_CONFLICT');
          if (known.custody_stage !== 'consumed' || known.custody_revision !== known.consumed_revision) {
            throw new Error('Inconsistent custody replay');
          }
          return { status: 'replayed' as const, receipt: decodeReceipt(scope, actorId, known) };
        }

        const row = conn.get('SELECT stage, revision FROM main.r2_creek_custody WHERE claim_id = ? AND actor_id = ?', [claimId, actorId]);
        if (!row) return deny('CLAIM_UNAVAILABLE'); // Missing and owned by someone else look identical.
        if (row.stage === 'consumed') return deny('CLAIM_ALREADY_CONSUMED');
        if (row.stage !== 'ready') throw new Error('Invalid staged sealed consignment');
        if (row.revision !== expectedCustodyRev) return deny('STALE_CUSTODY_REV');
        const update = conn.run(`UPDATE main.r2_creek_custody SET stage = 'consumed', revision = revision + 1
          WHERE claim_id = ? AND actor_id = ? AND stage = 'ready' AND revision = ?`,
        [claimId, actorId, expectedCustodyRev]);
        if (update.changes !== 1) throw new Error('Custody CAS did not consume exactly one unit');
        const received = conn.run(`INSERT INTO main.r2_creek_work_receipt
          (actor_id,request_id,claim_id,prior_revision,consumed_revision) VALUES (?,?,?,?,?)`,
        [actorId, requestId, claimId, expectedCustodyRev, expectedCustodyRev + 1]);
        if (received.changes !== 1) throw new Error('Custody receipt not recorded');
        const stored = conn.get(`SELECT request_id, claim_id, prior_revision, consumed_revision
          FROM main.r2_creek_work_receipt WHERE actor_id = ? AND request_id = ?`, [actorId, requestId]);
        if (!stored) throw new Error('Missing custody receipt after insert');
        return { status: 'committed' as const, receipt: decodeReceipt(scope, actorId, stored) };
      });
    },
  };
}

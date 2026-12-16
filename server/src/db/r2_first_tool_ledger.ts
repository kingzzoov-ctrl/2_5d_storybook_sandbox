import { isAbsolute } from 'node:path';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { DAWN_TOWN_CONTENT, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import type { SqlConnection } from './driver.sqlite.ts';

const VERSION = 'r2-first-tool@1';
const RECIPE = Object.freeze({ station: 502, product: 201, logs: 2, stones: 2, quantity: 1 });
const MAX = 9999;
const definitions = [
  ['r2_first_tool_identity', `CREATE TABLE r2_first_tool_identity (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1), version TEXT NOT NULL,
    content_key TEXT NOT NULL, map_version TEXT NOT NULL, save_id TEXT NOT NULL, epoch TEXT NOT NULL
  ) STRICT`],
  ['r2_first_tool_stock', `CREATE TABLE r2_first_tool_stock (
    actor_id TEXT PRIMARY KEY NOT NULL,
    logs INTEGER NOT NULL CHECK(logs BETWEEN 0 AND 9999), stones INTEGER NOT NULL CHECK(stones BETWEEN 0 AND 9999),
    tool_slots INTEGER NOT NULL CHECK(tool_slots IN (0,1)),
    axes INTEGER NOT NULL CHECK(axes BETWEEN 0 AND tool_slots)
  ) STRICT`],
  ['r2_first_tool_receipt', `CREATE TABLE r2_first_tool_receipt (
    actor_id TEXT PRIMARY KEY NOT NULL REFERENCES r2_first_tool_stock(actor_id),
    station INTEGER NOT NULL CHECK(station = 502), product INTEGER NOT NULL CHECK(product = 201),
    logs INTEGER NOT NULL CHECK(logs = 2), stones INTEGER NOT NULL CHECK(stones = 2),
    quantity INTEGER NOT NULL CHECK(quantity = 1)
  ) STRICT`],
] as const;
const indexes = definitions.slice(1).map(([name]) => [name, 'sqlite_autoindex_' + name + '_1'] as const);
const identifier = (x: unknown) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x);
const count = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= MAX;
const exact = (x: unknown, keys: readonly string[]) => x !== null && typeof x === 'object' &&
  Reflect.ownKeys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });

export interface R2FirstToolLedgerScope {
  readonly contentKey: typeof DAWN_TOWN_CONTENT;
  readonly mapVersion: typeof DAWN_TOWN_VERSION;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
}
interface LedgerBase {
  readonly exactDisposablePath: string;
  readonly scope: R2FirstToolLedgerScope;
  readonly authorizedActors: readonly string[];
}
/** Installer-approved, test-only personal stock. Not an actor request,
 * natural gathering, a quest reward, or interchangeable public stock. */
export interface ProvisionedFirstToolMaterials {
  readonly actorId: string;
  readonly logs: number;
  readonly stones: number;
  readonly toolSlots: 0 | 1;
}
export type R2FirstToolLedgerStart = LedgerBase & {
  readonly mode: 'fresh-first-tool-ledger@1';
  readonly provisioned: readonly ProvisionedFirstToolMaterials[];
};
export type R2FirstToolLedgerRead = LedgerBase & { readonly mode: 'read-first-tool-ledger@1' };
const keys = ['mode', 'exactDisposablePath', 'scope', 'authorizedActors'] as const;

function validate(o: LedgerBase) {
  const { scope: s, exactDisposablePath: path, authorizedActors: members } = o;
  if (!exact(s, ['contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch']) ||
      s.contentKey !== DAWN_TOWN_CONTENT || s.mapVersion !== DAWN_TOWN_VERSION ||
      !identifier(s.worldSaveId) || !identifier(s.saveEpoch) ||
      typeof path !== 'string' || !isAbsolute(path) || path.includes('\0') ||
      !Array.isArray(members) || members.length < 1 || members.length > 4 ||
      !Array.from(members).every(identifier) || new Set(members).size !== members.length) {
    throw new Error('Expected explicit Dawn first-tool file and scope');
  }
  const item = ITEM_BY_ID.get(RECIPE.product);
  if (item?.station !== RECIPE.station || !exact(item.recipe, ['101', '106']) ||
      item.recipe?.[101] !== RECIPE.logs || item.recipe?.[106] !== RECIPE.stones ||
      (item.output ?? 1) !== RECIPE.quantity || item.recipeAnyTag?.length) {
    throw new Error('Unexpected authored first-tool recipe version');
  }
  return { path, scope: Object.freeze({ ...s }), roster: Object.freeze([...members].sort()) };
}
type Config = ReturnType<typeof validate>;

function requireConnection(db: SqlConnection, path: string) {
  const files = db.all('PRAGMA database_list', []);
  const sync = db.get('PRAGMA synchronous', [])?.synchronous;
  if (files.length !== 1 || files[0]?.name !== 'main' || files[0].file !== path ||
      db.get('PRAGMA journal_mode', [])?.journal_mode !== 'delete' || (sync !== 2 && sync !== 3) ||
      db.get('PRAGMA foreign_keys', [])?.foreign_keys !== 1 ||
      db.get('PRAGMA user_version', [])?.user_version !== 0 || db.get('PRAGMA application_id', [])?.application_id !== 0) {
    throw new Error('Unapproved first-tool SQLite connection');
  }
}
const allSchema = (db: SqlConnection) => db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema', []);
const marker = (c: Config) => [VERSION, c.scope.contentKey, c.scope.mapVersion, c.scope.worldSaveId, c.scope.saveEpoch];
const markerWhere = 'm.singleton=1 AND m.version=? AND m.content_key=? AND m.map_version=? AND m.save_id=? AND m.epoch=?';
function verify(db: SqlConnection, c: Config) {
  requireConnection(db, c.path);
  const tables = allSchema(db);
  if (tables.length !== definitions.length + indexes.length ||
      !definitions.every(([name, sql]) => tables.some(t => t.type === 'table' && t.name === name && t.tbl_name === name && t.sql === sql)) ||
      !indexes.every(([tbl, idx]) => tables.some(t => t.type === 'index' && t.tbl_name === tbl && t.name === idx && t.sql === null))) {
    throw new Error('Unknown first-tool schema');
  }
  if (!db.get('SELECT m.singleton FROM main.r2_first_tool_identity m WHERE ' + markerWhere, marker(c))) {
    throw new Error('Foreign first-tool save/epoch');
  }
  const actors = db.all('SELECT actor_id FROM main.r2_first_tool_stock ORDER BY actor_id', []);
  if (actors.length !== c.roster.length || !actors.every((a, i) => a.actor_id === c.roster[i])) {
    throw new Error('Foreign first-tool actor roster');
  }
}
function transact<T>(db: SqlConnection, run: () => T) {
  // A failed BEGIN belongs to the caller; never roll back an ambient owner transaction.
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = run();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* Reply is uncertain: re-read this exact journal. */ }
    throw e;
  }
}
function own(db: SqlConnection, c: Config, actor: string) {
  const row = db.get(`SELECT s.logs, s.stones, s.axes, s.tool_slots, r.station, r.product, r.quantity,
    r.logs AS used_logs, r.stones AS used_stones FROM main.r2_first_tool_identity m
    JOIN main.r2_first_tool_stock s ON s.actor_id=? LEFT JOIN main.r2_first_tool_receipt r ON r.actor_id=s.actor_id
    WHERE ${markerWhere}`, [actor, ...marker(c)]);
  if (!row || !count(row.logs) || !count(row.stones) || (row.axes !== 0 && row.axes !== 1) ||
      (row.tool_slots !== 0 && row.tool_slots !== 1) || row.axes > row.tool_slots ||
      (row.axes === 0 ? row.station !== null :
        row.station !== RECIPE.station || row.product !== RECIPE.product || row.quantity !== RECIPE.quantity ||
        row.used_logs !== RECIPE.logs || row.used_stones !== RECIPE.stones)) throw new Error('Inconsistent first-tool journal');
  const receipt = row.axes === 0 ? null : Object.freeze({
    key: JSON.stringify([VERSION, c.scope.worldSaveId, c.scope.saveEpoch, actor]),
    recipe: 'authored' as const, station: RECIPE.station,
    consumed: Object.freeze({ 101: RECIPE.logs, 106: RECIPE.stones }),
    made: Object.freeze({ itemId: RECIPE.product, quantity: RECIPE.quantity }),
  });
  return Object.freeze({ status: 'owned' as const, stock: Object.freeze({ 101: row.logs, 106: row.stones, 201: row.axes }),
    toolSlots: row.tool_slots, receipt });
}
function readBound(db: SqlConnection, c: Config, actorId: string) {
  return () => {
    try { verify(db, c); return own(db, c, actorId); }
    catch { return deny('ledger-unavailable'); }
  };
}

/** Trusted isolated authoring adapter; not a public/session API. Caller owns
 * the already allocated disposable SQLite file and controls its lifetime. */
export function createR2FirstToolLedger(db: SqlConnection, options: R2FirstToolLedgerStart) {
  if (!exact(options, [...keys, 'provisioned']) || options.mode !== 'fresh-first-tool-ledger@1') {
    throw new Error('Explicit fresh first-tool install required');
  }
  const c = validate(options);
  const rows = options.provisioned;
  if (!Array.isArray(rows) || rows.length !== c.roster.length || !Array.from(rows).every(r =>
      exact(r, ['actorId', 'logs', 'stones', 'toolSlots']) && c.roster.includes(r.actorId) &&
      count(r.logs) && count(r.stones) && (r.toolSlots === 0 || r.toolSlots === 1)) ||
      new Set(rows.map(r => r.actorId)).size !== rows.length) throw new Error('Explicit personal starter materials required');
  requireConnection(db, c.path);
  if (allSchema(db).length !== 0) throw new Error('Refusing nonempty first-tool file');
  transact(db, () => {
    requireConnection(db, c.path);
    if (allSchema(db).length !== 0) throw new Error('Refusing nonempty first-tool file');
    for (const [, ddl] of definitions) db.exec(ddl);
    db.run('INSERT INTO main.r2_first_tool_identity VALUES(1,?,?,?,?,?)', marker(c));
    for (const r of rows) db.run('INSERT INTO main.r2_first_tool_stock VALUES(?,?,?,?,0)', [r.actorId, r.logs, r.stones, r.toolSlots]);
    verify(db, c);
  });
  return Object.freeze(c.roster.map(actorId => Object.freeze({
    actorId,
    readOwn: readBound(db, c, actorId),
    craftOwn() {
      try {
        verify(db, c);
        return transact(db, () => {
          verify(db, c);
          const before = own(db, c, actorId);
          if (before.receipt) return { status: 'replayed' as const, receipt: before.receipt };
          if (before.stock[101] < RECIPE.logs || before.stock[106] < RECIPE.stones) return deny('missing-materials');
          if (!before.toolSlots) return deny('no-tool-space');
          const spent = db.run(`UPDATE main.r2_first_tool_stock SET logs=logs-?,stones=stones-?,axes=axes+1
            WHERE actor_id=? AND axes=0 AND tool_slots=1 AND logs>=? AND stones>=?`,
            [RECIPE.logs, RECIPE.stones, actorId, RECIPE.logs, RECIPE.stones]);
          if (spent.changes !== 1) throw new Error('First-tool stock changed');
          const made = db.run('INSERT INTO main.r2_first_tool_receipt VALUES(?,?,?,?,?,?)',
            [actorId, RECIPE.station, RECIPE.product, RECIPE.logs, RECIPE.stones, RECIPE.quantity]);
          const after = own(db, c, actorId);
          if (made.changes !== 1 || !after.receipt || after.stock[101] !== before.stock[101] - RECIPE.logs ||
              after.stock[106] !== before.stock[106] - RECIPE.stones) throw new Error('Inconsistent first-tool settlement');
          return { status: 'crafted' as const, receipt: after.receipt };
        });
      } catch { return deny('ledger-unavailable'); }
    },
  })));
}

/** Durable personal history only; no way to resume writes or a world. */
export function reopenR2FirstToolLedger(db: SqlConnection, options: R2FirstToolLedgerRead) {
  if (!exact(options, keys) || options.mode !== 'read-first-tool-ledger@1') {
    throw new Error('Explicit read-only first-tool reopen required');
  }
  const c = validate(options);
  verify(db, c);
  return Object.freeze(c.roster.map(actorId => Object.freeze({ actorId, readOwn: readBound(db, c, actorId) })));
}

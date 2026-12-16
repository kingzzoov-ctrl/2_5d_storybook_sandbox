import { isAbsolute } from 'node:path';
import { types } from 'node:util';
import {
  draftR2RecipeOffline, normalizeR2RecipeMaterials, reviewR2RecipeDraft,
  R2_RECIPE_MATERIALS, R2_RECIPE_REVIEW, R2_RECIPE_ORIGIN, type R2ReviewedRecipe,
} from '../alchemy/r2_generated_recipe_policy.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';

const VERSION = 'r2-recipe-discovery@1';
const TTL = 30_000;
const OFFER_LIMIT = 32;
const MAX_STOCK = 999;
const MAX_BAG = 8;
/** Connection handles belong to the trusted fixture host. If cleanup is
 * uncertain, read only through a genuinely separate native connection. */
const quarantined = new WeakSet<SqlConnection>();
function requireCleanHandle(db: SqlConnection) {
  if (quarantined.has(db)) throw new Error('Quarantined recipe SQL connection');
}
const schemas = {
  rd_scope: `CREATE TABLE rd_scope(singleton INTEGER PRIMARY KEY CHECK(singleton=1), scope TEXT NOT NULL) STRICT`,
  rd_actor: `CREATE TABLE rd_actor(actor TEXT PRIMARY KEY NOT NULL, capacity INTEGER NOT NULL CHECK(capacity BETWEEN 0 AND 8)) STRICT`,
  rd_stock: `CREATE TABLE rd_stock(actor TEXT NOT NULL REFERENCES rd_actor(actor), ingredient INTEGER NOT NULL,
    count INTEGER NOT NULL CHECK(count BETWEEN 0 AND 999), PRIMARY KEY(actor,ingredient)) STRICT`,
  rd_definition: `CREATE TABLE rd_definition(item TEXT PRIMARY KEY NOT NULL, recipe TEXT NOT NULL, review TEXT NOT NULL,
    origin TEXT NOT NULL, label TEXT NOT NULL, palette TEXT NOT NULL, first_actor TEXT NOT NULL, first_order TEXT NOT NULL,
    FOREIGN KEY(first_actor,first_order) REFERENCES rd_receipt(actor,ord) DEFERRABLE INITIALLY DEFERRED) STRICT`,
  rd_bag: `CREATE TABLE rd_bag(actor TEXT NOT NULL REFERENCES rd_actor(actor), ord TEXT NOT NULL,
    item TEXT NOT NULL REFERENCES rd_definition(item), PRIMARY KEY(actor,ord)) STRICT`,
  rd_receipt: `CREATE TABLE rd_receipt(actor TEXT NOT NULL, ord TEXT NOT NULL, consumed TEXT NOT NULL,
    PRIMARY KEY(actor,ord), FOREIGN KEY(actor,ord) REFERENCES rd_bag(actor,ord)) STRICT`,
} as const;
type Table = keyof typeof schemas;
const tables = Object.keys(schemas) as Table[];
const anchor = ['mode', 'exactDisposablePath', 'worldSaveId', 'saveEpoch', 'authorizedActors'] as const;
const str = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(x);
const natural = (x: unknown, max: number): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= max;
const ownFields = (v: unknown, keys: readonly string[]) => !!v && typeof v === 'object' && !types.isProxy(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null) &&
  Reflect.ownKeys(v).length === keys.length && keys.every(k => {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return d !== undefined && 'value' in d;
  });
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const seal: unique symbol = Symbol('own unpaid recipe offer');
export interface R2RecipeOffer { readonly [seal]: true }
type Provision = { readonly actorId: string; readonly counts: readonly number[]; readonly capacity: number };
interface LedgerAnchor {
  readonly exactDisposablePath: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
export type R2RecipeDiscoveryStart = LedgerAnchor & {
  readonly mode: 'fresh-offline-r2-recipe-discovery@1';
  /** Same order as R2_RECIPE_MATERIALS. Trusted fixture stock, not gathering. */
  readonly provisioned: readonly Provision[];
  /** Trusted fixture clock only, not client timestamp or a scheduled service. */
  readonly nowMs: () => number;
};
export type R2RecipeDiscoveryRead = LedgerAnchor & { readonly mode: 'read-offline-r2-recipe-discovery@1' };

function config(o: LedgerAnchor) {
  const path = o.exactDisposablePath, actors = Array.from(o.authorizedActors ?? []);
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0') ||
      !str(o.worldSaveId) || !str(o.saveEpoch) || actors.length < 1 || actors.length > 4 ||
      !actors.every(str) || new Set(actors).size !== actors.length) throw new Error('Need exact disposable recipe ledger and roster');
  actors.sort();
  return { path, actors, identity: JSON.stringify([VERSION, o.worldSaveId, o.saveEpoch, actors]) };
}
type Config = ReturnType<typeof config>;
function requireFile(db: SqlConnection, path: string) {
  requireCleanHandle(db);
  const files = db.all('PRAGMA database_list', []);
  const sync = db.get('PRAGMA synchronous', [])?.synchronous;
  if (files.length !== 1 || files[0]?.name !== 'main' || files[0].file !== path ||
      db.get('PRAGMA journal_mode', [])?.journal_mode !== 'delete' || (sync !== 2 && sync !== 3) ||
      db.get('PRAGMA foreign_keys', [])?.foreign_keys !== 1 || db.get('PRAGMA user_version', [])?.user_version !== 0 ||
      db.get('PRAGMA application_id', [])?.application_id !== 0) throw new Error('Unapproved recipe SQL connection');
}
const schema = (db: SqlConnection) => db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema', []);
function verify(db: SqlConnection, c: Config) {
  requireFile(db, c.path);
  const rows = schema(db);
  if (rows.length !== tables.length * 2 - 1 || !tables.every(table =>
      rows.some(r => r.type === 'table' && r.name === table && r.tbl_name === table && r.sql === schemas[table]) &&
      (table === 'rd_scope' || rows.some(r => r.type === 'index' && r.name === 'sqlite_autoindex_' + table + '_1' &&
        r.tbl_name === table && r.sql === null)))) throw new Error('Foreign recipe ledger schema');
  if (db.get('SELECT scope FROM main.rd_scope WHERE singleton=1', [])?.scope !== c.identity ||
      db.all('SELECT actor FROM main.rd_actor ORDER BY actor', []).map(r => r.actor).join('/') !== c.actors.join('/')) {
    throw new Error('Foreign recipe ledger scope or actor roster');
  }
}
function transaction<T>(db: SqlConnection, action: () => T, write = true) {
  requireCleanHandle(db);
  // Failure opening a transaction must not roll back a transaction owned by
  // the host. Reads also own their fence so they cannot see ambient changes.
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const outcome = action();
    db.exec(write ? 'COMMIT' : 'END');
    return outcome;
  } catch (error) {
    try { db.exec('ROLLBACK'); }
    catch {
      // Either nothing was committed and local rows are still visible, or
      // COMMIT really ran and its response was lost. This handle proves neither.
      quarantined.add(db);
    }
    throw error;
  }
}
function verifiedRead<T>(db: SqlConnection, c: Config, read: () => T) {
  return transaction(db, () => { verify(db,c); return read(); }, false);
}
function one(db: SqlConnection, sql: string, args: readonly unknown[]) {
  if (db.run(sql, args).changes !== 1) throw new Error('Incomplete recipe write');
}
function canonicalDraft(items: readonly number[]) {
  const draft = draftR2RecipeOffline(items);
  if (!draft) return null;
  return reviewR2RecipeDraft(items, draft);
}
type Receipt = Readonly<{
  order: string; paid: true; firstPaid: boolean; origin: typeof R2_RECIPE_ORIGIN;
  consumed: readonly number[]; made: R2ReviewedRecipe & { readonly quantity: 1 };
}>;

function definition(db: SqlConnection, item: unknown) {
  if (typeof item !== 'string') throw new Error('Invalid registered item key');
  const d = db.get('SELECT * FROM main.rd_definition WHERE item=?', [item]);
  if (!d) return null;
  if (typeof d.recipe !== 'string' || !/^\d{3}(?:_\d{3}){1,2}$/.test(d.recipe) ||
      d.origin !== R2_RECIPE_ORIGIN || d.review !== R2_RECIPE_REVIEW || !str(d.first_actor) || !str(d.first_order)) {
    throw new Error('Unrecognized recorded recipe');
  }
  const reviewed = reviewR2RecipeDraft(d.recipe.split('_').map(Number),
    JSON.stringify({ label: d.label, palette: d.palette, archetype: 'keepsake-charm' }));
  if (!reviewed || reviewed.recipeKey !== d.recipe || reviewed.itemKey !== item) throw new Error('Noncanonical recipe definition');
  return { reviewed, firstActor: d.first_actor, firstOrder: d.first_order };
}
function receipt(db: SqlConnection, actor: string, order: string): Receipt | null {
  const row = db.get(`SELECT r.consumed,b.item FROM main.rd_receipt r INNER JOIN main.rd_bag b
    ON r.actor=b.actor AND r.ord=b.ord WHERE r.actor=? AND r.ord=?`, [actor, order]);
  if (!row) return null;
  const d = definition(db, row.item);
  if (!d || row.consumed !== d.reviewed.recipeKey || !db.get(
    'SELECT item FROM main.rd_bag WHERE actor=? AND ord=? AND item=?', [d.firstActor, d.firstOrder, row.item])) {
    throw new Error('Recipe receipt could not resolve its owned item/first registrar');
  }
  return Object.freeze({ order, paid: true, origin: R2_RECIPE_ORIGIN,
    firstPaid: actor === d.firstActor && order === d.firstOrder,
    consumed: Object.freeze(d.reviewed.recipeKey.split('_').map(Number)), made: Object.freeze({ ...d.reviewed, quantity: 1 }) });
}
function stock(db: SqlConnection, actor: string) {
  const rows = db.all('SELECT ingredient,count FROM main.rd_stock WHERE actor=? ORDER BY ingredient', [actor]);
  if (rows.length !== R2_RECIPE_MATERIALS.length ||
      !rows.every((r, i) => r.ingredient === R2_RECIPE_MATERIALS[i] && natural(r.count, MAX_STOCK))) {
    throw new Error('Foreign recipe material stock');
  }
  return rows.map(r => r.count as number);
}
function owned(db: SqlConnection, actor: string) {
  const orders = db.all('SELECT ord FROM main.rd_bag WHERE actor=? ORDER BY ord', [actor]);
  const receipts = orders.map(r => {
    if (!str(r.ord)) throw new Error('Invalid owned recipe order');
    const rct = receipt(db, actor, r.ord);
    if (!rct) throw new Error('Incomplete owned recipe item');
    return rct;
  });
  return Object.freeze({ status: 'owned' as const, stock: Object.freeze(stock(db, actor)), receipts: Object.freeze(receipts) });
}
function readOwn(db: SqlConnection, c: Config, actor: string) {
  return () => {
    try { return verifiedRead(db,c,() => owned(db, actor)); }
    catch { return deny('ledger-unavailable'); }
  };
}
type Pending = {
  readonly order: string; readonly token: R2RecipeOffer; readonly reviewed: R2ReviewedRecipe;
  readonly materials: readonly number[]; readonly deadline: number;
};

/** Trusted explicit authoring fixture only; no station claims, public entry,
 * network, old store, ambient inventory or playable realm. Policy approves
 * inert cosmetics, not model-proposed gameplay or production provenance. */
export function installR2RecipeDiscovery(db: SqlConnection, o: R2RecipeDiscoveryStart) {
  if (!ownFields(o, [...anchor, 'provisioned', 'nowMs']) || o.mode !== 'fresh-offline-r2-recipe-discovery@1' ||
      typeof o.nowMs !== 'function') throw new Error('Explicit fresh recipe discovery required');
  const c = config(o), rows = Array.from(o.provisioned ?? []), clock = o.nowMs;
  if (rows.length !== c.actors.length || !rows.every(r => ownFields(r, ['actorId','counts','capacity']) &&
      c.actors.includes(r.actorId) && natural(r.capacity, MAX_BAG) && Array.isArray(r.counts) &&
      r.counts.length === R2_RECIPE_MATERIALS.length && Array.from(r.counts).every(n => natural(n, MAX_STOCK))) ||
      new Set(rows.map(r => r.actorId)).size !== rows.length) throw new Error('Need provisioned own recipe materials');
  requireFile(db,c.path);
  if (schema(db).length) throw new Error('Nonempty recipe file cannot be installed');
  transaction(db, () => {
    requireFile(db,c.path);
    if (schema(db).length) throw new Error('Nonempty recipe file cannot be installed');
    for (const table of tables) db.exec(schemas[table]);
    one(db,'INSERT INTO main.rd_scope VALUES(1,?)',[c.identity]);
    for (const {actorId, counts, capacity} of rows) {
      one(db,'INSERT INTO main.rd_actor VALUES(?,?)',[actorId,capacity]);
      R2_RECIPE_MATERIALS.forEach((n,i) => one(db,'INSERT INTO main.rd_stock VALUES(?,?,?)',[actorId,n,counts[i]]));
    }
    verify(db,c);
  });
  let lastClock = 0;
  function time() {
    const now = clock();
    if (!natural(now,Number.MAX_SAFE_INTEGER-TTL) || now < lastClock) throw new Error('Invalid recipe fixture clock');
    lastClock = now;
    return now;
  }
  return Object.freeze(c.actors.map(actorId => {
    let active: Pending | null = null;
    const used = new Set<string>();
    const paidTokens = new WeakMap<R2RecipeOffer, string>();
    const replay = (rct: Receipt) => ({ status: 'replayed' as const, receipt: rct });
    function paid(p: Pending) { paidTokens.set(p.token, p.order); if (active === p) active = null; }
    const view = (p: Pending) => Object.freeze({ status: 'candidate-unpaid' as const, token: p.token,
      review: p.reviewed.review, label: p.reviewed.label, palette: p.reviewed.palette, expiresAt: p.deadline });
    return Object.freeze({ actorId, port: Object.freeze({
      readOwn: readOwn(db,c,actorId),
      prepareOwn(order: string, materialIds: readonly number[]) {
        if (!str(order)) return deny('invalid-order');
        const items = normalizeR2RecipeMaterials(materialIds);
        const reviewed = items && canonicalDraft(items);
        if (!items || !reviewed) return deny('no-reviewed-draft');
        try {
          const prior = verifiedRead(db,c,() => receipt(db,actorId,order));
          if (prior) {
            if (prior.made.itemKey !== reviewed.itemKey) return deny('order-changed');
            if (active?.order === order) paid(active);
            return replay(prior);
          }
          const now = time();
          if (active && active.deadline <= now) active = null;
          if (active) {
            if (active.order !== order) return deny('finish-own-offer');
            return active.reviewed.itemKey === reviewed.itemKey ? view(active) : deny('order-changed');
          }
          if (used.has(order) || used.size >= OFFER_LIMIT) return deny('closed-order');
          used.add(order);
          const token = Object.freeze({ [seal]: true as const });
          active = Object.freeze({ order, token, reviewed, materials: items, deadline: now + TTL });
          return view(active);
        } catch { return deny('ledger-unavailable'); }
      },
      cancelOwn(token: R2RecipeOffer) {
        if (!active || active.token !== token) return deny('foreign-or-stale-offer');
        try {
          // If a prior COMMIT response was lost, never claim its offer cancelled.
          const order = active.order;
          const prior = verifiedRead(db,c,() => receipt(db,actorId,order));
          if (prior) { paid(active); return replay(prior); }
          active = null;
          return { status: 'cancelled-unpaid' as const };
        } catch { return deny('ledger-unavailable'); }
      },
      confirmOwn(token: R2RecipeOffer) {
        const p = active?.token === token ? active : null;
        const past = p ? undefined : paidTokens.get(token);
        if (!p && !past) return deny('foreign-or-stale-offer');
        try {
          const prior = verifiedRead(db,c,() => receipt(db,actorId,p?.order ?? past!));
          if (prior) { if (p) paid(p); return replay(prior); }
          if (!p) return deny('ledger-unavailable');
          if (p.deadline <= time()) { active = null; return deny('offer-expired'); }
          const result = transaction(db, () => {
            verify(db,c);
            const prior = receipt(db,actorId,p.order);
            if (prior) return replay(prior);
            const capacity = db.get('SELECT capacity FROM main.rd_actor WHERE actor=?',[actorId])?.capacity;
            const held = db.get('SELECT count(*) AS n FROM main.rd_bag WHERE actor=?',[actorId])?.n;
            if (!natural(capacity,MAX_BAG) || !natural(held,MAX_BAG) || held > capacity) throw new Error('Invalid real bag');
            if (held === capacity) return deny('bag-full');
            const before = stock(db,actorId), cost = R2_RECIPE_MATERIALS.map(n => p.materials.filter(m => m === n).length);
            if (cost.some((n,i) => n > before[i]!)) return deny('missing-materials');
            const d = p.reviewed, existing = definition(db,d.itemKey);
            if (existing && JSON.stringify(existing.reviewed) !== JSON.stringify(d)) return deny('definition-changed');
            cost.forEach((n,i) => {
              if (n) one(db,`UPDATE main.rd_stock SET count=count-? WHERE actor=? AND ingredient=? AND count=? AND count>=?`,
                [n,actorId,R2_RECIPE_MATERIALS[i],before[i],n]);
            });
            if (!existing) one(db,'INSERT INTO main.rd_definition VALUES(?,?,?,?,?,?,?,?)',
              [d.itemKey,d.recipeKey,d.review,R2_RECIPE_ORIGIN,d.label,d.palette,actorId,p.order]);
            one(db,'INSERT INTO main.rd_bag VALUES(?,?,?)',[actorId,p.order,d.itemKey]);
            one(db,'INSERT INTO main.rd_receipt VALUES(?,?,?)',[actorId,p.order,d.recipeKey]);
            const issued = receipt(db,actorId,p.order);
            if (!issued || issued.firstPaid !== !existing ||
                !stock(db,actorId).every((n,i) => n === before[i]! - cost[i]!)) throw new Error('Recipe settlement mismatch');
            return { status: 'credited' as const, receipt: issued };
          });
          if (result.status !== 'denied') paid(p);
          return result;
        } catch { return deny('ledger-unavailable'); }
      },
    }) });
  }));
}

/** Only durable own reads. No offer, writer, resume, or world hydration.
 * The host retains responsibility for obtaining its authenticated actor roster. */
export function reopenR2RecipeDiscovery(db: SqlConnection, o: R2RecipeDiscoveryRead) {
  if (!ownFields(o,anchor) || o.mode !== 'read-offline-r2-recipe-discovery@1') throw new Error('Explicit recipe-ledger read required');
  const c = config(o);
  verifiedRead(db,c,() => undefined);
  return Object.freeze(c.actors.map(actorId => Object.freeze({ actorId, port: Object.freeze({ readOwn: readOwn(db,c,actorId) }) })));
}

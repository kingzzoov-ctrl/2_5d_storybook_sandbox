import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../world/chapters/creek_bay_hydraulics.ts';
import type { R2CreekBayCourierTrip } from './r2_creek_bay_courier.ts';
import {
  createR2CreekBayCourierStoryPreview, type R2CreekBayCourierStoryOptions, type R2CreekBayWaterCommissioner,
} from './r2_creek_bay_preview.ts';

const CHAPTER = CREEK_BAY_GRAYBOX.chapter, SCHEMA = 1, ROUTE = 'courier';
const STEPS = ['accepted', 'prepared-checkpoint', 'work', 'witnessed'] as const;
type Stage = typeof STEPS[number];
type WorkMode = 'original' | 'equivalent';
type Evidence = { readonly mode: WorkMode; readonly digest: string };
type Step = { readonly stage: Stage; readonly evidence: Evidence | null };
type Scope = Pick<R2CreekBayCourierStoryOptions, 'contentKey' | 'mapVersion' | 'saveEpoch' | 'worldSaveId'>;
type Story = ReturnType<typeof createR2CreekBayCourierStoryPreview>;
const scopeFields = ['contentKey', 'mapVersion', 'saveEpoch', 'worldSaveId'] as const;
const validId = (x: unknown): x is string =>
  typeof x === 'string' && x.length > 0 && x.length <= 128 && !/[^a-zA-Z0-9._-]/.test(x);
const validMode = (x: unknown): x is WorkMode => x === 'original' || x === 'equivalent';
const validDigest = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const exact = (x: unknown, fields: readonly string[]) =>
  x !== null && typeof x === 'object' && Reflect.ownKeys(x).length === fields.length && fields.every(k => Object.hasOwn(x, k));
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const unavailable = () => denied('STORY_JOURNAL_UNAVAILABLE');

/** Dedicated file: no other R2 subsystem shares its schema or its transactions. */
const definitions = {
  r2_creek_story_identity: `CREATE TABLE r2_creek_story_identity (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    schema_version INTEGER NOT NULL CHECK (schema_version = 1),
    content_key TEXT NOT NULL, map_version TEXT NOT NULL, chapter TEXT NOT NULL,
    world_save_id TEXT NOT NULL, save_epoch TEXT NOT NULL
  ) STRICT`,
  r2_creek_story_actor: `CREATE TABLE r2_creek_story_actor (actor_id TEXT PRIMARY KEY NOT NULL) STRICT`,
  r2_creek_story_step: `CREATE TABLE r2_creek_story_step (
    actor_id TEXT NOT NULL REFERENCES r2_creek_story_actor(actor_id),
    ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 1 AND 4),
    route TEXT NOT NULL CHECK (route = 'courier'),
    work_mode TEXT, work_digest TEXT,
    CHECK ((ordinal <= 2 AND work_mode IS NULL AND work_digest IS NULL)
      OR (ordinal >= 3 AND work_mode IS NOT NULL AND work_mode IN ('original','equivalent')
      AND work_digest IS NOT NULL AND length(work_digest) = 64 AND work_digest NOT GLOB '*[^0-9a-f]*')),
    PRIMARY KEY (actor_id, ordinal)
  ) STRICT`,
} as const;
const autoIndices = ['sqlite_autoindex_r2_creek_story_actor_1', 'sqlite_autoindex_r2_creek_story_step_1'];

export interface R2CreekStoryJournalStart {
  readonly mode: 'in-process-creek-story-journal@1';
  readonly exactDisposablePath: string;
  readonly story: R2CreekBayCourierStoryOptions;
}
export interface R2CreekStoryJournalRead {
  readonly mode: 'read-creek-story-journal@1';
  readonly exactDisposablePath: string;
  readonly scope: Scope;
  readonly authorizedActors: readonly string[];
}

function scopeOf(source: Scope): Scope {
  if (!source || source.contentKey !== CREEK_BAY_GRAYBOX.contentKey || source.mapVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION ||
      !validId(source.worldSaveId) || !validId(source.saveEpoch)) throw new Error('Wrong story journal scope');
  return Object.freeze({ contentKey: source.contentKey, mapVersion: source.mapVersion, worldSaveId: source.worldSaveId, saveEpoch: source.saveEpoch });
}
function rosterOf(source: readonly string[]) {
  if (!Array.isArray(source) || source.length < 1 || source.length > 2 ||
      !Array.from(source).every(validId) || new Set(source).size !== source.length) throw new Error('Wrong story journal roster');
  return Object.freeze([...source].sort());
}
const quarantined = new WeakSet<SqlConnection>();
function requireUsable(conn: SqlConnection) {
  if (quarantined.has(conn)) throw new Error('Quarantined story journal connection; use a fresh native reader');
}
function requireTarget(conn: SqlConnection, path: string) {
  requireUsable(conn);
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) throw new Error('An exact disposable story file is required');
  const files = conn.all('PRAGMA database_list', []);
  const journal = conn.get('PRAGMA journal_mode', [])?.journal_mode;
  const sync = conn.get('PRAGMA synchronous', [])?.synchronous;
  if (files.length !== 1 || files[0]?.name !== 'main' || files[0].file !== path ||
      conn.get('PRAGMA foreign_keys', [])?.foreign_keys !== 1 ||
      conn.get('PRAGMA application_id', [])?.application_id !== 0 || conn.get('PRAGMA user_version', [])?.user_version !== 0 ||
      journal !== 'delete' || (sync !== 2 && sync !== 3)) {
    throw new Error('Unapproved story SQLite target or durability settings');
  }
}
const catalog = (conn: SqlConnection) => conn.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema ORDER BY name', []);
function transaction<T>(conn: SqlConnection, work: () => T, write = true) {
  requireUsable(conn);
  // BEGIN must belong to us. A failed start is not permission to roll back
  // somebody else's transaction or read their uncommitted state.
  conn.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = work();
    conn.exec(write ? 'COMMIT' : 'END');
    return result;
  } catch (failure) {
    try { conn.exec('ROLLBACK'); }
    catch (rollback) {
      // A lost successful COMMIT reply and a still-uncommitted local write
      // can look alike to this handle. Neither may be published from it.
      quarantined.add(conn);
      throw new AggregateError([failure, rollback], 'Uncertain story journal; inspect same scope on a fresh native reader');
    }
    throw failure;
  }
}
const scopeParams = (scope: Scope) => [SCHEMA, scope.contentKey, scope.mapVersion, CHAPTER, scope.worldSaveId, scope.saveEpoch];
const scopeWhere = 'i.singleton = 1 AND i.schema_version = ? AND i.content_key = ? AND i.map_version = ? AND i.chapter = ? AND i.world_save_id = ? AND i.save_epoch = ?';
function verifyArchive(conn: SqlConnection, path: string, scope: Scope, actors: readonly string[]) {
  requireTarget(conn, path);
  const rows = catalog(conn);
  if (rows.length !== Object.keys(definitions).length + autoIndices.length ||
      !Object.entries(definitions).every(([name, sql]) =>
        rows.some(r => r.type === 'table' && r.name === name && r.tbl_name === name && r.sql === sql)) ||
      !autoIndices.every((name, i) => rows.some(r => r.type === 'index' && r.name === name && r.sql === null &&
        r.tbl_name === (i === 0 ? 'r2_creek_story_actor' : 'r2_creek_story_step')))) throw new Error('Unknown story journal catalog');
  if (!conn.get('SELECT i.singleton FROM main.r2_creek_story_identity i WHERE ' + scopeWhere, scopeParams(scope))) {
    throw new Error('Foreign story journal world/epoch/version');
  }
  const roster = conn.all('SELECT actor_id FROM main.r2_creek_story_actor ORDER BY actor_id', []);
  if (roster.length !== actors.length || roster.some((r, i) => r.actor_id !== actors[i])) throw new Error('Foreign story journal roster');
}
function ownSteps(conn: SqlConnection, scope: Scope, actorId: string): Step[] {
  const rows = conn.all(`SELECT s.ordinal,s.route,s.work_mode,s.work_digest
    FROM main.r2_creek_story_identity i JOIN main.r2_creek_story_actor a ON a.actor_id = ?
    LEFT JOIN main.r2_creek_story_step s ON s.actor_id = a.actor_id WHERE ${scopeWhere} ORDER BY s.ordinal`,
    [actorId, ...scopeParams(scope)]);
  if (rows.length === 0) throw new Error('Story identity or actor unavailable');
  if (rows.length === 1 && rows[0]!.ordinal === null) return [];
  if (rows.length > STEPS.length) throw new Error('Corrupt story length');
  const steps = rows.map((r, i): Step => {
    if (r.ordinal !== i + 1 || r.route !== ROUTE) throw new Error('Noncontiguous story checkpoint');
    if (i < 2 && r.work_mode === null && r.work_digest === null) return { stage: STEPS[i]!, evidence: null };
    if (i >= 2 && validMode(r.work_mode) && validDigest(r.work_digest)) {
      return { stage: STEPS[i]!, evidence: { mode: r.work_mode, digest: r.work_digest } };
    }
    throw new Error('Corrupt story checkpoint evidence');
  });
  if (steps.length === 4 && !sameEvidence(steps[2]!.evidence, steps[3]!.evidence)) throw new Error('Witness does not match own work');
  return steps;
}
function sameEvidence(a: Evidence | null, b: Evidence | null) {
  return a?.mode === b?.mode && a?.digest === b?.digest;
}
function receipt(scope: Scope, actorId: string, step: Step) {
  return Object.freeze({
    key: JSON.stringify(['r2-creek-story', scope.worldSaveId, scope.saveEpoch, CHAPTER, actorId, step.stage]),
    stage: step.stage, route: ROUTE, workMode: step.evidence?.mode ?? null,
  });
}
function reader(conn: SqlConnection, path: string, scope: Scope, roster: readonly string[], actorId: string) {
  return () => {
    try {
      return transaction(conn, () => {
        verifyArchive(conn, path, scope, roster);
        return { status: 'owned-milestones' as const, milestones: ownSteps(conn, scope, actorId).map(step => receipt(scope, actorId, step)) };
      }, false);
    } catch { return unavailable(); }
  };
}

/** Read-only restart surface: no room, position, progress injection, or writer. */
export function reopenR2CreekStoryJournal(conn: SqlConnection, options: R2CreekStoryJournalRead) {
  if (!exact(options, ['mode', 'exactDisposablePath', 'scope', 'authorizedActors']) || options.mode !== 'read-creek-story-journal@1' ||
      !exact(options.scope, scopeFields)) throw new Error('Explicit read-only story journal options required');
  const { exactDisposablePath: path } = options, scope = scopeOf(options.scope), roster = rosterOf(options.authorizedActors);
  // Preflight without SQL writes; then obtain a fresh read fence before
  // handing out any capabilities. Caller owns a distinct native connection
  // for recovery, not a new adapter over the same uncertain writer.
  verifyArchive(conn, path, scope, roster);
  transaction(conn, () => verifyArchive(conn, path, scope, roster), false);
  return Object.freeze(roster.map(actorId => Object.freeze({ actorId, readOwn: reader(conn, path, scope, roster, actorId) })));
}

/**
 * This is an actor-private durable record of newly verified captive #752
 * actions, NOT hydration, a rewarded receipt, a durable water state, or an
 * atomic transaction with #738 custody. No path is opened or deleted here.
 * Only the trusted installer receives host preview/commissioner (the exact
 * existing #752 authority), and dispatches only the right bound player port.
 */
export function startR2CreekStoryJournal(
  options: R2CreekStoryJournalStart, archive: SqlConnection, custodyMemory: SqlConnection,
  installHost: (host: Readonly<{ preview: Story; commissioner: R2CreekBayWaterCommissioner }>) => void,
) {
  if (!exact(options, ['mode', 'exactDisposablePath', 'story']) || options.mode !== 'in-process-creek-story-journal@1' ||
      archive === custodyMemory || typeof installHost !== 'function') throw new Error('Explicit dedicated story journal installation required');
  const { story, exactDisposablePath: path } = options;
  const scope = scopeOf(story), roster = rosterOf(story.authorizedActors);
  requireTarget(archive, path);
  if (catalog(archive).length !== 0) throw new Error('Refusing nonempty story journal target');
  let commissioner: R2CreekBayWaterCommissioner | undefined;
  const preview = createR2CreekBayCourierStoryPreview(story, { connection: custodyMemory, storage: { kind: 'memory' } },
    controller => { commissioner = controller; });
  if (!commissioner) throw new Error('Missing trusted captive story installation');
  transaction(archive, () => {
    requireTarget(archive, path);
    if (catalog(archive).length !== 0) throw new Error('Refusing nonempty story journal target');
    for (const sql of Object.values(definitions)) archive.exec(sql);
    if (archive.run(`INSERT INTO main.r2_creek_story_identity
      (singleton,schema_version,content_key,map_version,chapter,world_save_id,save_epoch) VALUES (1,?,?,?,?,?,?)`, scopeParams(scope)).changes !== 1) {
      throw new Error('Missing story journal marker');
    }
    for (const actorId of roster) {
      if (archive.run('INSERT INTO main.r2_creek_story_actor(actor_id) VALUES (?)', [actorId]).changes !== 1) {
        throw new Error('Missing story actor');
      }
    }
    verifyArchive(archive, path, scope, roster);
  });

  const ports = preview.seats.map(({ actorId, seat }) => {
    let trip: R2CreekBayCourierTrip | null = null;
    const readOwn = reader(archive, path, scope, roster, actorId);
    function prerequisite(count: number) {
      const result = readOwn();
      if (result.status === 'denied') return result;
      return result.milestones.length >= count ? null : denied('STORY_ORDER_REQUIRED');
    }
    function append(step: Step) {
      const ordinal = STEPS.indexOf(step.stage) + 1;
      try {
        verifyArchive(archive, path, scope, roster);
        return transaction(archive, () => {
          verifyArchive(archive, path, scope, roster);
          const existing = ownSteps(archive, scope, actorId);
          const known = existing[ordinal - 1];
          if (known) return sameEvidence(known.evidence, step.evidence)
            ? { status: 'replayed' as const, receipt: receipt(scope, actorId, known) } : denied('STORY_EVIDENCE_CONFLICT');
          if (existing.length !== ordinal - 1 || (ordinal === 4 && !sameEvidence(existing[2]!.evidence, step.evidence))) {
            return denied('STORY_ORDER_REQUIRED');
          }
          const write = archive.run(
            'INSERT INTO main.r2_creek_story_step(actor_id,ordinal,route,work_mode,work_digest) VALUES (?,?,?,?,?)',
            [actorId, ordinal, ROUTE, step.evidence?.mode ?? null, step.evidence?.digest ?? null],
          );
          const wrote = ownSteps(archive, scope, actorId)[ordinal - 1];
          if (write.changes !== 1 || !wrote || !sameEvidence(wrote.evidence, step.evidence)) throw new Error('No consistent story append');
          return { status: 'saved' as const, receipt: receipt(scope, actorId, wrote) };
        });
      } catch { return unavailable(); }
    }
    function stageView() {
      const state = preview.view(seat);
      return state.status === 'view' && state.actorId === actorId &&
        state.fixedQuest.status === 'accepted' && state.fixedQuest.route === ROUTE ? state : null;
    }
    function workEvidence(state: NonNullable<ReturnType<typeof stageView>> | null) {
      if (!state || !state.courierStory.prepared || !state.personal.preparedRoutes.includes(ROUTE) ||
          !validMode(state.courierStory.work) || !state.personal.contributedRoutes.includes(ROUTE)) return null;
      const held = preview.readCourierReceipts(seat);
      if (held.status !== 'courier-receipts' || held.receipts.length !== 1) return null;
      const row = held.receipts[0]!;
      if (row.actorId !== actorId || row.kind !== 'sealed-spares-received' ||
          row.receiptKey !== JSON.stringify([scope.worldSaveId, scope.saveEpoch, actorId, row.kind, row.claimId])) return null;
      return { mode: state.courierStory.work, digest: createHash('sha256').update(row.receiptKey).digest('hex') };
    }
    return Object.freeze({ actorId, port: Object.freeze({
      readOwn,
      position: () => {
        const view = preview.view(seat);
        return view.status === 'view' ? { status: 'position' as const, position: view.position } : view;
      },
      move: (dx: number, dy: number) => preview.move(seat, dx, dy),
      accept() {
        const unmet = prerequisite(0);
        if (unmet) return unmet;
        const result = preview.acceptFixedCh01(seat, ROUTE);
        if (result.status === 'denied') return result;
        return stageView() !== null ? append({ stage: 'accepted', evidence: null }) : denied('STORY_FACT_UNAVAILABLE');
      },
      pickup() {
        const unmet = prerequisite(1);
        if (unmet) return unmet;
        const lodged = preview.beginCourierTrip(seat);
        if (lodged.status === 'denied') return lodged;
        const own = stageView();
        const saved = own?.courierStory.prepared && own.personal.preparedRoutes.includes(ROUTE)
          ? append({ stage: 'prepared-checkpoint', evidence: null }) : denied('STORY_FACT_UNAVAILABLE');
        if (saved.status === 'denied') {
          // No durable confirmation was returned. Release this provisional
          // in-memory checkout. A quarantined archive remains unavailable;
          // only a separate reader establishes what actually persisted.
          preview.cancelCourierTrip(seat, lodged.trip);
          return saved;
        }
        trip = lodged.trip;
        return saved;
      },
      check: () => trip === null ? denied('NO_ACTIVE_STORY_TRIP') : preview.checkCourierTrip(seat, trip),
      receive() {
        const unmet = prerequisite(2);
        if (unmet) return unmet;
        if (trip === null) return denied('NO_ACTIVE_STORY_TRIP');
        const delivered = preview.receiveCourierTrip(seat, trip);
        return delivered.status === 'denied' ? delivered : { status: delivered.status, kind: 'own-delivery' as const };
      },
      cancel() {
        if (trip === null) return denied('NO_ACTIVE_STORY_TRIP');
        const left = preview.cancelCourierTrip(seat, trip);
        trip = null;
        return left;
      },
      recordWork() {
        const unmet = prerequisite(2);
        if (unmet) return unmet;
        const done = preview.recordCourierWork(seat);
        if (done.status === 'denied') return done;
        const fact = workEvidence(stageView());
        return fact === null || fact.mode !== done.mode ? denied('STORY_FACT_UNAVAILABLE') : append({ stage: 'work', evidence: fact });
      },
      witness() {
        const unmet = prerequisite(3);
        if (unmet) return unmet;
        const observed = preview.witnessCourierMinimum(seat);
        if (observed.status === 'denied') return observed;
        const state = stageView(), fact = workEvidence(state);
        if (!state?.courierStory.witnessedMinimum || !state.personal.witnessedMinimum || fact === null) return denied('STORY_FACT_UNAVAILABLE');
        return append({ stage: 'witnessed', evidence: fact });
      },
    }) });
  });
  installHost(Object.freeze({ preview, commissioner }));
  return Object.freeze(ports);
}

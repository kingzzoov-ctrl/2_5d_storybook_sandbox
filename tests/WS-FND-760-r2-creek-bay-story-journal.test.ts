/** #760: native SQLite in newly allocated TMPDIR fixture, only captive
 * #752 evidence. No production connection, live world hydration or reward. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import {
  reopenR2CreekStoryJournal, startR2CreekStoryJournal,
  type R2CreekStoryJournalRead, type R2CreekStoryJournalStart,
} from '../server/src/sim/r2_creek_bay_story_journal.ts';

const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'creek-story-journal-760', saveEpoch: 'e1' } as const;
const roster = ['birch', 'alder'] as const;
const opts = (path: string): R2CreekStoryJournalStart => ({
  mode: 'in-process-creek-story-journal@1', exactDisposablePath: path,
  story: { ...scope, mode: 'in-process-courier-story-preview', backend: 'memory',
    authorizedActors: roster, hydraulicOperators: ['alder'], waterPublishers: ['alder'] },
});
const readOpts = (path: string): R2CreekStoryJournalRead => ({
  mode: 'read-creek-story-journal@1', exactDisposablePath: path, scope, authorizedActors: roster,
});
type Host = Parameters<Parameters<typeof startR2CreekStoryJournal>[3]>[0];
type Member = ReturnType<typeof startR2CreekStoryJournal>[number];
type Road = readonly [number, number];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const unavailable = deny('STORY_JOURNAL_UNAVAILABLE');
const order = deny('STORY_ORDER_REQUIRED');
function open(path: string, readOnly = false) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => Native };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
function schema(db: SqlConnection) {
  return db.all('SELECT type,name,sql FROM main.sqlite_schema ORDER BY name', []);
}
function fixture(run: (path: string, archive: SqlConnection, memory: SqlConnection, closeArchive: () => void) => void) {
  const folder = mkdtempSync(join(tmpdir(), 'r2-story-journal-760-'));
  const path = join(folder, 'private-story.sqlite');
  const archive = open(path), memory = open(':memory:');
  let closed = false;
  const closeArchive = () => { if (!closed) { archive.close(); closed = true; } };
  try {
    createR2CreekBayStore(memory, {
      mode: 'create-fresh', storage: { kind: 'memory' }, scope: { ...scope, chapter: 'creek-bay' }, actors: roster,
      readyClaims: [{ actorId: 'alder', claimId: 'seal-alder', revision: 4 }, { actorId: 'birch', claimId: 'seal-birch', revision: 8 }],
    });
    run(path, archive, memory, closeArchive);
  } finally {
    closeArchive();
    memory.close();
    unlinkSync(path);
    rmdirSync(folder);
  }
}
function start(path: string, archive: SqlConnection, memory: SqlConnection) {
  let host: Host | undefined;
  const crew = startR2CreekStoryJournal(opts(path), archive, memory, h => { host = h; });
  const a = crew.find(x => x.actorId === 'alder')?.port, b = crew.find(x => x.actorId === 'birch')?.port;
  if (!host || !a || !b) throw new Error('Expected genuine scoped per-actor ports');
  return { host, a, b };
}
function read(port: Pick<Member['port'], 'readOwn'>) {
  const r = port.readOwn();
  if (r.status !== 'owned-milestones') throw new Error('Expected actor-private committed milestones');
  return r.milestones;
}
function bookmarked(port: Pick<Member['port'], 'readOwn'>) {
  return read(port).map(row => [row.stage, row.route, row.workMode]);
}
const rows = (mode: 'original' | 'equivalent') =>
  [['accepted', 'courier', null], ['prepared-checkpoint', 'courier', null], ['work', 'courier', mode], ['witnessed', 'courier', mode]];
function position(port: Member['port']) {
  const r = port.position();
  if (r.status !== 'position') throw new Error('No actual actor position');
  return r.position;
}
function walk(port: Member['port'], ...road: Road[]) {
  let { x, y } = position(port);
  for (const [cx, cy] of road) {
    const tx = cx + .5, ty = cy + .5;
    for (let i = 0; x !== tx || y !== ty; i++) {
      if (i > 420) throw new Error('Actual collision route did not reach waypoint');
      const dx = Math.sign(tx - x) * Math.min(.25, Math.abs(tx - x));
      const dy = dx === 0 ? Math.sign(ty - y) * Math.min(.25, Math.abs(ty - y)) : 0;
      const move = port.move(dx, dy);
      if (move.status !== 'moved') throw new Error('Physical walk blocked at ' + x + ',' + y);
      ({ x, y } = move.position);
    }
  }
}
function accept(port: Member['port']) {
  walk(port, [24, 34], [24, 20], [28, 20], [28, 16]);
  const accepted = port.accept();
  if (accepted.status !== 'saved') throw new Error('Not an actual accepted route: ' + JSON.stringify(accepted));
  return accepted.receipt;
}
const post = (p: Member['port']) => walk(p, [32, 16], [32, 39], [38, 39], [38, 49]);
function deliver(p: Member['port']) {
  walk(p, [38, 45]);
  eq(p.check().status, 'checked');
  walk(p, [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
  eq(p.receive(), { status: 'committed', kind: 'own-delivery' });
}
function commission(host: Host) {
  const s = host.preview.seats.find(m => m.actorId === 'alder')?.seat;
  if (!s) throw new Error('No existing trusted #752 operator');
  const valve = host.preview.beginValveTrial(s, 'courier');
  if (valve.status !== 'started') throw new Error('No physical valve trial');
  for (let n = 0; n < 4; n++) eq(host.preview.stepValveTrial(s, valve.handle).status, 'trial');
  eq(host.preview.openValveTail(s, valve.handle).status, 'trial');
  for (let n = 0; n < 96; n++) eq(host.preview.stepValveTrial(s, valve.handle).status, 'trial');
  const verified = host.commissioner.issue(s, valve.handle, 0);
  if (verified.status !== 'hydraulic-ready') throw new Error('Missing actual established gauge values');
  eq(verified.stableSamples.map(r => r.frame), [68, 84, 100]);
  eq(host.commissioner.commission(s, verified.handoff, 0).status, 'commissioned');
}
function mustThrow(run: () => unknown, expected: string) {
  let fault: unknown;
  try { run(); } catch (e) { fault = e; }
  ok(fault instanceof Error && fault.message.includes(expected), 'Observed ' + String(fault));
}

test('FND760-1 refuses wrong target, invalid installer, unsafe journal and existing non-story schema before any write', () =>
  fixture((path, archive, memory) => {
    let wrote = 0, leaked = false;
    const guarded: SqlConnection = { ...archive,
      exec(sql) { wrote++; archive.exec(sql); }, run(sql, input) { wrote++; return archive.run(sql, input); },
    };
    const install = () => { leaked = true; };
    mustThrow(() => startR2CreekStoryJournal(opts(path + '.wrong'), guarded, memory, install), 'Unapproved');
    mustThrow(() => startR2CreekStoryJournal(opts(path), archive, archive, install), 'Explicit');
    mustThrow(() => startR2CreekStoryJournal({ ...opts(path), story: { ...opts(path).story, hydraulicOperators: ['foreign'] } },
      guarded, memory, install), 'operator');
    eq(schema(archive), []);
    archive.exec('PRAGMA journal_mode=MEMORY');
    mustThrow(() => startR2CreekStoryJournal(opts(path), guarded, memory, install), 'Unapproved');
    archive.exec('PRAGMA journal_mode=DELETE');
    archive.exec('CREATE TABLE foreign_fixture(payload TEXT); INSERT INTO foreign_fixture VALUES (\'test-only original\')');
    const before = schema(archive);
    mustThrow(() => startR2CreekStoryJournal(opts(path), guarded, memory, install), 'nonempty');
    mustThrow(() => reopenR2CreekStoryJournal(guarded, readOpts(path)), 'catalog');
    eq(schema(archive), before);
    eq(archive.all('SELECT * FROM foreign_fixture', []), [{ payload: 'test-only original' }]);
    eq(wrote, 0); eq(leaked, false);
  }));

test('FND760-2 actual route and both private stories persist; same witness replays through reopen including late own work', () =>
  fixture((path, archive, memory, closeArchive) => {
    const { host, a, b } = start(path, archive, memory);
    eq(a.pickup(), order); eq(a.witness(), order);
    eq(a.accept(), deny('FIXED_BOARD_OUT_OF_REACH'));
    for (const k of ['actorId', 'seat', 'publish', 'commission', 'world', 'reward', 'claim', 'append', 'stage']) ok(!Object.hasOwn(a, k));
    const took = accept(a);
    eq(a.accept(), { status: 'replayed', receipt: took });
    eq(Reflect.apply(b.accept, a, ['alder', took, { at: [28,16] }]), deny('FIXED_BOARD_OUT_OF_REACH'));
    eq(read(b), []);
    eq(a.pickup(), deny('D2_OUT_OF_REACH'));
    post(a); eq(a.pickup().status, 'saved');
    eq(a.witness(), order);
    deliver(a);
    eq(a.recordWork().status, 'saved');
    eq(a.witness(), deny('D2_WITNESS_WATER_UNAVAILABLE'));
    commission(host);
    eq(bookmarked(a), rows('original').slice(0, 3));
    eq(read(b), []);
    const witness = a.witness();
    if (witness.status !== 'saved') throw new Error('Missing durable own U witness');
    eq(a.witness(), { status: 'replayed', receipt: witness.receipt });
    accept(b); post(b); eq(b.pickup().status, 'saved'); deliver(b);
    eq(b.recordWork().status, 'saved'); eq(b.witness().status, 'saved');
    eq(bookmarked(a), rows('original')); eq(bookmarked(b), rows('equivalent'));
    const aBefore = read(a), bBefore = read(b);
    eq(memory.get('SELECT count(*) AS n FROM r2_creek_work_receipt', [])?.n, 2);
    eq(archive.get('SELECT count(*) AS n FROM r2_creek_story_step', [])?.n, 8);
    eq(archive.all("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name", []).map(r => r.name),
      ['r2_creek_story_actor', 'r2_creek_story_identity', 'r2_creek_story_step']);
    closeArchive();
    const reopened = open(path, true);
    try {
      let writes = 0, readQueries = 0;
      const strictlyRead: SqlConnection = { ...reopened,
        exec(sql) {
          if (sql === 'BEGIN') readQueries++;
          if (sql === 'BEGIN' || sql === 'END' || sql === 'ROLLBACK') return reopened.exec(sql);
          writes++; throw new Error('Write attempted');
        },
        run() { writes++; throw new Error('Write attempted'); } };
      const [oldA, oldB] = reopenR2CreekStoryJournal(strictlyRead, readOpts(path));
      eq(oldA.actorId, 'alder'); eq(oldB.actorId, 'birch');
      eq(read(oldA), aBefore); eq(read(oldB), bBefore);
      eq(Reflect.apply(oldB.readOwn, oldA, ['alder', witness.receipt]), { status: 'owned-milestones', milestones: bBefore });
      ok(!Object.hasOwn(oldA, 'witness') && !Object.hasOwn(oldA, 'position'));
      eq(writes, 0);
      ok(readQueries >= 3);
    } finally { reopened.close(); }
  }));

test('FND760-3 a real INSERT rolls back; a lost committed response is recovered only by exact fresh native read', () =>
  fixture((path, archive, memory) => {
    let fault: 'none' | 'prepared-insert' | 'after-commit' = 'none';
    const injected: SqlConnection = { ...archive,
      run(sql, args) {
        const changed = archive.run(sql, args);
        if (fault === 'prepared-insert' && sql.startsWith('INSERT INTO main.r2_creek_story_step') && args[1] === 2) {
          fault = 'none'; throw new Error('Fixture fault after actual insert');
        }
        return changed;
      },
      exec(sql) {
        archive.exec(sql);
        if (fault === 'after-commit' && sql === 'COMMIT') {
          fault = 'none'; throw new Error('Fixture lost committed reply');
        }
      },
    };
    const { a, b } = start(path, injected, memory);
    accept(a); post(a);
    fault = 'prepared-insert';
    eq(a.pickup(), unavailable);
    eq(a.check(), deny('NO_ACTIVE_STORY_TRIP'));
    eq(memory.get('SELECT stage FROM r2_creek_custody WHERE actor_id = ?', ['alder']), { stage: 'ready' });
    function freshOwn() {
      const reopened = open(path, true);
      try { return reopenR2CreekStoryJournal(reopened, readOpts(path)).map(read); }
      finally { reopened.close(); }
    }
    eq(freshOwn()[0].map(r => r.stage), ['accepted']);
    eq(a.pickup().status, 'saved'); deliver(a);
    fault = 'after-commit';
    eq(a.recordWork(), unavailable);
    const [retained, other] = freshOwn();
    eq(retained.map(r => r.stage), ['accepted', 'prepared-checkpoint', 'work']);
    eq(other, []);
    eq(a.recordWork(), unavailable); // the lost reply quarantined this writer
    eq(a.readOwn(), unavailable); eq(b.readOwn(), unavailable);
    mustThrow(() => reopenR2CreekStoryJournal(injected, readOpts(path)), 'Quarantined');
    eq(archive.get('SELECT count(*) AS n FROM r2_creek_story_step', [])?.n, 3);
    eq(memory.get('SELECT count(*) AS n FROM r2_creek_work_receipt', [])?.n, 1);
  }));

test('FND760-4 reject mismatched world/epoch/roster, and replay cannot start a new in-memory writer or grant', () =>
  fixture((path, archive, memory) => {
    const { a } = start(path, archive, memory);
    const accepted = accept(a);
    const o = readOpts(path);
    mustThrow(() => reopenR2CreekStoryJournal(archive, { ...o, scope: { ...scope, worldSaveId: 'other' } }), 'Foreign');
    mustThrow(() => reopenR2CreekStoryJournal(archive, { ...o, scope: { ...scope, saveEpoch: 'e2' } }), 'Foreign');
    mustThrow(() => reopenR2CreekStoryJournal(archive, { ...o, authorizedActors: ['alder'] }), 'roster');
    mustThrow(() => reopenR2CreekStoryJournal(archive, { ...o, scope: { ...scope, mapVersion: 'creek-bay-graybox@1' } }), 'Wrong');
    let exposed = false;
    mustThrow(() => startR2CreekStoryJournal(opts(path), archive, memory, () => { exposed = true; }), 'nonempty');
    eq(exposed, false);
    eq(read(reopenR2CreekStoryJournal(archive, o)[0]), [accepted]);
    archive.exec('CREATE TABLE unapproved_fixture(x TEXT)');
    mustThrow(() => reopenR2CreekStoryJournal(archive, o), 'catalog');
    eq(a.readOwn(), unavailable); // Existing bound reader also fails closed.
    eq(a.accept(), unavailable);
    eq(archive.get('SELECT count(*) AS n FROM r2_creek_story_step', [])?.n, 1);
  }));

test('FND804-1 a COMMIT+ROLLBACK fault cannot turn a genuinely uncommitted private checkpoint into a durable one', () =>
  fixture((path, archive, memory, closeArchive) => {
    let fault = false;
    const blocked: string[] = [];
    const writer: SqlConnection = { ...archive,
      exec(sql) {
        if (fault && (sql === 'COMMIT' || sql === 'ROLLBACK')) {
          blocked.push(sql);
          throw new Error('Fixture stops before native statement ' + sql);
        }
        archive.exec(sql);
      },
    };
    const { a, b } = start(path, writer, memory);
    const accepted = accept(a); post(a);
    fault = true;
    eq(a.pickup(), unavailable);
    eq(blocked, ['COMMIT', 'ROLLBACK']);
    // This is really a local, uncommitted native row, not a fake result.
    eq(archive.all('SELECT ordinal FROM r2_creek_story_step ORDER BY ordinal', []), [{ ordinal: 1 }, { ordinal: 2 }]);
    eq(a.readOwn(), unavailable); eq(b.readOwn(), unavailable);
    eq(a.pickup(), unavailable); eq(a.receive(), unavailable); eq(a.witness(), unavailable);
    eq(a.check(), deny('NO_ACTIVE_STORY_TRIP'));
    eq(memory.get('SELECT stage FROM r2_creek_custody WHERE actor_id = ?', ['alder']), { stage: 'ready' });
    mustThrow(() => reopenR2CreekStoryJournal(writer, readOpts(path)), 'Quarantined');
    eq(blocked, ['COMMIT', 'ROLLBACK']);
    const fresh = open(path, true);
    try {
      const [alder, birch] = reopenR2CreekStoryJournal(fresh, readOpts(path));
      eq(read(alder), [accepted]); eq(read(birch), []);
      closeArchive();
      eq(read(alder), [accepted]); eq(read(birch), []);
    } finally { fresh.close(); }
  }));

test('FND804-2 an ambient host transaction cannot impersonate an owned snapshot or be rolled back on failed read', () =>
  fixture((path, archive, memory) => {
    const { a, b } = start(path, archive, memory);
    const accepted = accept(a);
    archive.exec('BEGIN IMMEDIATE');
    eq(a.readOwn(), unavailable); eq(b.readOwn(), unavailable);
    eq(a.accept(), unavailable);
    mustThrow(() => reopenR2CreekStoryJournal(archive, readOpts(path)), 'transaction');
    // The journal did not roll back the host's currently owned transaction.
    archive.exec('ROLLBACK');
    eq(read(a), [accepted]); eq(read(b), []);
  }));

report('WS-FND-760');

/** #766 reads actual #760 records from newly allocated SQLite files. No
 * saved world, network, UI, inventory, or reward. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import {
  startR2CreekStoryJournal, type R2CreekStoryJournalRead, type R2CreekStoryJournalStart,
} from '../server/src/sim/r2_creek_bay_story_journal.ts';
import { installR2CreekStoryResume } from '../server/src/sim/r2_creek_bay_story_resume.ts';

const MODE = 'in-process-creek-story-resume@1';
const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2', worldSaveId: 'r2-creek-resume-766', saveEpoch: 'e1',
} as const;
const roster = ['birch', 'alder'] as const;
function readOptions(path: string): R2CreekStoryJournalRead {
  return { mode: 'read-creek-story-journal@1', exactDisposablePath: path, scope, authorizedActors: roster };
}
function writeOptions(path: string): R2CreekStoryJournalStart {
  return { mode: 'in-process-creek-story-journal@1', exactDisposablePath: path, story: {
    ...scope, mode: 'in-process-courier-story-preview', backend: 'memory', authorizedActors: roster,
    hydraulicOperators: ['alder'], waterPublishers: ['alder'],
  } };
}
type Host = Parameters<Parameters<typeof startR2CreekStoryJournal>[3]>[0];
type Player = ReturnType<typeof startR2CreekStoryJournal>[number]['port'];
type Grant = ReturnType<typeof installR2CreekStoryResume>[number];
type Session = Extract<ReturnType<Grant['open']>, { status: 'history-connected' }>['session'];
type Cell = readonly [number, number];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const unavailable = deny('STORY_JOURNAL_UNAVAILABLE');
const stale = deny('STALE_STORY_READ');
const closed = deny('STORY_HISTORY_CLOSED');
const fresh = { status: 'acknowledged', replayed: false } as const;
const repeat = { status: 'acknowledged', replayed: true } as const;
const refresh = { status: 'refresh', reason: 'STORY_HISTORY_CHANGED' } as const;

function open(path: string, readOnly = false) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: new (path: string, options: { readOnly: boolean }) => Native;
  };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
function fixture(run: (setup: {
  path: string; a: Player; b: Player; host: Host; closeWriter(): void; writer: SqlConnection;
}) => void) {
  const folder = mkdtempSync(join(tmpdir(), 'r2-creek-resume-766-'));
  const path = join(folder, 'fresh-own-story.sqlite');
  const writer = open(path), custody = open(':memory:');
  let ended = false;
  const closeWriter = () => { if (!ended) { writer.close(); ended = true; } };
  try {
    createR2CreekBayStore(custody, {
      mode: 'create-fresh', storage: { kind: 'memory' }, scope: { ...scope, chapter: 'creek-bay' }, actors: roster,
      readyClaims: [{ actorId: 'alder', claimId: 'case-a', revision: 2 }, { actorId: 'birch', claimId: 'case-b', revision: 9 }],
    });
    let host: Host | undefined;
    const paired = startR2CreekStoryJournal(writeOptions(path), writer, custody, h => { host = h; });
    const a = paired.find(m => m.actorId === 'alder')?.port, b = paired.find(m => m.actorId === 'birch')?.port;
    if (!host || !a || !b) throw new Error('Missing actual isolated story writer');
    run({ path, a, b, host, closeWriter, writer });
  } finally {
    closeWriter();
    custody.close();
    unlinkSync(path);
    rmdirSync(folder);
  }
}

function walk(player: Player, ...cells: Cell[]) {
  const position = player.position();
  if (position.status !== 'position') throw new Error('Missing physical actor');
  let { x, y } = position.position;
  for (const [cx, cy] of cells) {
    const tx = cx + .5, ty = cy + .5;
    for (let n = 0; x !== tx || y !== ty; n++) {
      if (n > 410) throw new Error('Could not reach installed story point');
      const dx = Math.sign(tx - x) * Math.min(.25, Math.abs(tx - x));
      const dy = dx === 0 ? Math.sign(ty - y) * Math.min(.25, Math.abs(ty - y)) : 0;
      const step = player.move(dx, dy);
      if (step.status !== 'moved') throw new Error('Collision route blocked at ' + x + ',' + y);
      ({ x, y } = step.position);
    }
  }
}
function accept(p: Player) {
  walk(p, [24, 34], [24, 20], [28, 20], [28, 16]);
  eq(p.accept().status, 'saved');
}
function prepare(p: Player) {
  walk(p, [32, 16], [32, 39], [38, 39], [38, 49]);
  eq(p.pickup().status, 'saved');
}
function deliver(p: Player) {
  walk(p, [38, 45]);
  eq(p.check().status, 'checked');
  walk(p, [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
  eq(p.receive().status, 'committed');
  eq(p.recordWork().status, 'saved');
}
function commission(host: Host) {
  const seat = host.preview.seats.find(m => m.actorId === 'alder')?.seat;
  if (!seat) throw new Error('Trusted water driver not installed');
  const begin = host.preview.beginValveTrial(seat, 'courier');
  if (begin.status !== 'started') throw new Error('No true cloned hydraulic candidate');
  for (let i = 0; i < 4; i++) eq(host.preview.stepValveTrial(seat, begin.handle).status, 'trial');
  eq(host.preview.openValveTail(seat, begin.handle).status, 'trial');
  for (let i = 0; i < 96; i++) eq(host.preview.stepValveTrial(seat, begin.handle).status, 'trial');
  const fact = host.commissioner.issue(seat, begin.handle, 0);
  if (fact.status !== 'hydraulic-ready') throw new Error('Expected stable real water');
  eq(fact.stableSamples.map(o => o.frame), [68, 84, 100]);
  eq(host.commissioner.commission(seat, fact.handoff, 0).status, 'commissioned');
}
function connect(grant: Grant) {
  const r = grant.open();
  if (r.status !== 'history-connected') throw new Error('No fresh bound history session');
  return r.session;
}
function view(session: Session) {
  const v = session.read();
  if (v.status !== 'story-history') throw new Error('No actual committed history');
  return v;
}
const stages = (session: Session) => view(session).milestones.map(m => m.stage);
function throws(run: () => unknown, fragment: string) {
  let error: unknown;
  try { run(); } catch (e) { error = e; }
  ok(error instanceof Error && error.message.toLowerCase().includes(fragment.toLowerCase()), 'Observed ' + String(error));
}

test('FND766-1 close writer, reopen real native read-only archive and expose only own committed accepted story', () =>
  fixture(({ path, a, closeWriter }) => {
    accept(a); closeWriter();
    const db = open(path, true);
    try {
      // This approval covers only the fresh fixture; the native gate itself
      // must refuse a write even independent of the adapter.
      throws(() => db.run('INSERT INTO r2_creek_story_actor(actor_id) VALUES (?)', ['unexpected']), 'readonly');
      let attemptedWrites = 0, readTransactions = 0;
      const guard: SqlConnection = { ...db,
        exec(sql) {
          if (sql === 'BEGIN') readTransactions++;
          if (sql === 'BEGIN' || sql === 'END' || sql === 'ROLLBACK') return db.exec(sql);
          attemptedWrites++; throw new Error('Resume attempted a write');
        },
        run() { attemptedWrites++; throw new Error('Resume attempted a write'); },
      };
      const [ga, gb] = installR2CreekStoryResume(MODE, guard, readOptions(path));
      eq([ga.actorId, gb.actorId], ['alder', 'birch']);
      const first = connect(ga), second = connect(gb);
      const v = view(first), empty = view(second);
      eq(v.mode, 'history-only');
      eq(v.milestones, [{ stage: 'accepted', route: 'courier', workMode: null }]);
      eq(empty.milestones, []);
      ok(Object.isFrozen(v) && Object.isFrozen(v.milestones) && Object.isFrozen(v.milestones[0]));
      eq(Reflect.set(v.milestones[0]!, 'stage', 'witnessed'), false);
      for (const k of ['key', 'receipt', 'actorId', 'seat', 'position', 'world', 'reward', 'claim']) {
        ok(!Object.hasOwn(v, k) && !Object.hasOwn(v.milestones[0]!, k));
      }
      eq(first.acknowledge({ ...v.token }), stale);
      eq(second.acknowledge(v.token), stale);
      eq(first.acknowledge(empty.token), stale);
      eq(first.acknowledge(v.token), fresh);
      eq(first.acknowledge(v.token), repeat);
      eq(view(first).acknowledged, true);
      eq(view(second).acknowledged, false);
      eq(attemptedWrites, 0);
      ok(readTransactions >= 3);
    } finally { db.close(); }
  }));

test('FND766-2 own new durable checkpoint invalidates old read; another actor appending does not', () =>
  fixture(({ path, a, b, writer }) => {
    accept(a);
    const db = open(path, true);
    try {
      const [ga, gb] = installR2CreekStoryResume(MODE, db, readOptions(path));
      const mine = connect(ga), other = connect(gb);
      const a0 = view(mine), b0 = view(other);
      accept(b);
      // Freshness is over own committed receipts, never a public/global rev.
      eq(mine.acknowledge(a0.token), fresh);
      eq(other.acknowledge(b0.token), refresh);
      eq(other.acknowledge(b0.token), stale);
      const b1 = view(other);
      eq(other.acknowledge(b1.token), fresh);
      ok(view(mine).token === a0.token);
      prepare(a); // actual P pickup and both #752 projections, not raw fixture SQL
      eq(mine.acknowledge(a0.token), refresh);
      eq(mine.acknowledge(a0.token), stale);
      eq(other.acknowledge(b1.token), repeat);
      const a1 = view(mine);
      ok(a1.token !== a0.token);
      eq(a1.acknowledged, false);
      eq(stages(mine), ['accepted', 'prepared-checkpoint']);
      eq(stages(other), ['accepted']);
      eq(mine.acknowledge(a1.token), fresh);
      eq(writer.get('SELECT count(*) AS n FROM r2_creek_story_step', [])?.n, 3);
    } finally { db.close(); }
  }));

test('FND766-3 closing revokes handles; reconnect can only acknowledge a fresh read in its new session', () =>
  fixture(({ path, a }) => {
    accept(a);
    const db = open(path, true);
    try {
      const [ga] = installR2CreekStoryResume(MODE, db, readOptions(path));
      const before = connect(ga), v = view(before);
      eq(ga.open(), deny('STORY_HISTORY_ALREADY_OPEN'));
      eq(before.acknowledge(v.token), fresh);
      before.close();
      eq(before.read(), closed);
      eq(before.acknowledge(v.token), closed);
      const after = connect(ga);
      before.close(); // old duplicate close cannot release the new lock
      eq(ga.open(), deny('STORY_HISTORY_ALREADY_OPEN'));
      eq(after.acknowledge(v.token), stale);
      const seen = view(after);
      eq(seen.milestones, v.milestones);
      eq(seen.acknowledged, false);
      const [different] = installR2CreekStoryResume(MODE, db, readOptions(path));
      const elsewhere = connect(different);
      eq(elsewhere.acknowledge(seen.token), stale);
      eq(after.acknowledge(seen.token), fresh);
      after.close();
    } finally { db.close(); }
  }));

test('FND766-4 physical work plus installed water witness survives file reopen, without play or reward authority', () =>
  fixture(({ path, a, b, host, closeWriter }) => {
    accept(a); prepare(a); deliver(a); commission(host);
    eq(a.witness().status, 'saved');
    accept(b); // a later actor still has only her own accepted step
    closeWriter();
    const db = open(path, true);
    try {
      const [ga, gb] = installR2CreekStoryResume(MODE, db, readOptions(path));
      const saved = connect(ga), other = connect(gb);
      const v = view(saved);
      eq(v.milestones, [
        { stage: 'accepted', route: 'courier', workMode: null },
        { stage: 'prepared-checkpoint', route: 'courier', workMode: null },
        { stage: 'work', route: 'courier', workMode: 'original' },
        { stage: 'witnessed', route: 'courier', workMode: 'original' },
      ]);
      const bOnly = view(other);
      eq(bOnly.milestones.length, 1); eq(bOnly.milestones[0]?.stage, 'accepted');
      for (const slot of [ga, saved, v]) {
        for (const k of ['move', 'publish', 'receive', 'world', 'position', 'restore', 'grant', 'witness', 'approve', 'reward']) {
          ok(!Object.hasOwn(slot, k), 'History-only port exposes ' + k);
        }
      }
      eq(saved.acknowledge(v.token), fresh);
      eq(other.acknowledge(v.token), stale);
    } finally { db.close(); }
  }));

test('FND766-5 reject another scope and revoke unverifiable snapshot without acknowledging stale data', () =>
  fixture(({ path, a, writer }) => {
    accept(a);
    const db = open(path, true);
    try {
      const opts = readOptions(path);
      throws(() => installR2CreekStoryResume('unknown' as typeof MODE, db, opts), 'explicit');
      throws(() => installR2CreekStoryResume(MODE, db, { ...opts, exactDisposablePath: path + '.other' }), 'unapproved');
      throws(() => installR2CreekStoryResume(MODE, db, { ...opts, scope: { ...scope, saveEpoch: 'e2' } }), 'foreign');
      throws(() => installR2CreekStoryResume(MODE, db, { ...opts, authorizedActors: ['alder'] }), 'roster');
      const [ga] = installR2CreekStoryResume(MODE, db, opts);
      const s = connect(ga), v = view(s);
      eq(s.acknowledge(v.token), fresh);
      writer.exec('CREATE TABLE invalid_fixture(x TEXT)');
      eq(s.acknowledge(v.token), unavailable);
      eq(s.acknowledge(v.token), stale);
      eq(s.read(), unavailable);
      throws(() => installR2CreekStoryResume(MODE, db, opts), 'catalog');
      eq(writer.get('SELECT count(*) AS n FROM r2_creek_story_step', [])?.n, 1);
    } finally { db.close(); }
  }));

report('WS-FND-766');

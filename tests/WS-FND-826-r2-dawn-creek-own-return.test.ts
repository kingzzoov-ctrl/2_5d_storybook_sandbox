/** True physical return and private native journal read; no browser, public transport or branch grant. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { reopenR2CreekStoryJournal } from '../server/src/sim/r2_creek_bay_story_journal.ts';
import { installDawnCreekJournalLocalSessions, installDawnCreekLocalSessions } from '../server/src/sim/r2_dawn_creek_local_session.ts';
import type { DawnCreekJournalPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';

const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'sealed-courier-return-826', saveEpoch: 'fresh' } as const;
const roster = ['birch', 'alder'] as const;
const mode = 'in-process-dawn-creek-journal-controls@1';
const options = (path: string): DawnCreekJournalPassageOptions => ({
  mode: 'in-process-dawn-creek-journal-passage@1', exactDisposablePath: path, waterPublishers: ['alder'],
  passage: { mode: 'in-process-dawn-creek@1', backend: 'memory', contentKey: scope.contentKey,
    townVersion: 'dawn-town-first-shift@1', creekVersion: scope.mapVersion, worldSaveId: scope.worldSaveId,
    saveEpoch: scope.saveEpoch, authorizedActors: roster, hydraulicOperators: ['alder'] },
});
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
type Grant = ReturnType<typeof installDawnCreekJournalLocalSessions>[number];
type Session = Extract<ReturnType<Grant['open']>, { status: 'connected' }>['session'];
type Operators = Parameters<Parameters<typeof installDawnCreekJournalLocalSessions>[4]>[0];
type Cell = readonly [number, number];

function openSqlite(path: string, readOnly = false): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => Native };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
function fixture(run: (memory: SqlConnection, archive: SqlConnection, path: string, closeArchive: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-courier-return-826-')), path = join(dir, 'journal.sqlite');
  const memory = openSqlite(':memory:'), archive = openSqlite(path);
  let open = true;
  const closeArchive = () => { if (open) { open = false; archive.close(); } };
  try {
    createR2CreekBayStore(memory, { mode: 'create-fresh', storage: { kind: 'memory' },
      scope: { ...scope, chapter: 'creek-bay' }, actors: roster,
      readyClaims: [{ actorId: 'alder', claimId: 'first-alder', revision: 4 },
        { actorId: 'birch', claimId: 'later-birch', revision: 8 }] });
    run(memory, archive, path, closeArchive);
  } finally { closeArchive(); memory.close(); unlinkSync(path); rmdirSync(dir); }
}
function open(grant: Grant): Session {
  const r = grant.open();
  if (r.status !== 'connected') throw Error('Expected real private session');
  return r.session;
}
function live(session: Session) {
  const r = session.read();
  if (r.status !== 'live' || !r.position) throw Error('Expected current own native position');
  return { ...r, position: r.position };
}
function command(session: Session, op: string) {
  const { ack, visit } = live(session);
  return { seq: ack + 1, visit, op };
}
function action(session: Session, op: string, status: string, reason?: string) {
  const request = command(session, op), r = session.send(request);
  if (r.status !== 'ack') throw Error('Expected acknowledged ' + op + ': ' + r.reason);
  eq(r.result, reason === undefined ? { status } : { status, reason });
  eq(Object.keys(r).sort(), ['frame', 'replayed', 'result', 'seq', 'status']);
  eq(Object.keys(r.frame).sort(), ['ack', 'area', 'pending', 'position', 'status', 'visit']);
  ok(Object.isFrozen(r.result) && !r.replayed);
  return { request, result: r.result };
}
function walk(session: Session, ...cells: Cell[]) {
  for (const [cx, cy] of cells) {
    const xx = cx + 0.5, yy = cy + 0.5;
    for (let steps = 330;;) {
      const { ack, visit, position: { x, y } } = live(session);
      if (x === xx && y === yy) break;
      if (steps-- === 0) throw Error('Safe route did not reach ' + xx + ',' + yy);
      const dx = Math.sign(xx - x), dy = dx ? 0 : Math.sign(yy - y);
      const r = session.send({ seq: ack + 1, visit, op: 'move', x: dx, y: dy });
      if (r.status !== 'ack' || r.result.status !== 'moved') throw Error('Real move blocked at ' + x + ',' + y);
    }
  }
}
function enter(session: Session) {
  walk(session, [10, 12], [9, 11]); action(session, 'bucket', 'observed-empty-fountain');
  walk(session, [10, 12]); action(session, 'choose-postal', 'chosen');
  walk(session, [10, 5], [25, 5]); action(session, 'take-shift', 'checked-out');
  walk(session, [25, 16], [16, 16]); action(session, 'finish-shift', 'first-shift-complete');
  walk(session, [25, 16]); action(session, 'lamp', 'observed-return-lamp');
  walk(session, [10, 16], [10, 12], [4, 12]); action(session, 'sign', 'personal-bookmark');
  action(session, 'report-courier-return', 'denied', 'physical-return-required');
  walk(session, [2, 12]); action(session, 'prepare-crossing', 'ready');
  action(session, 'cross', 'crossed');
  eq(live(session).position, { x: 0.5, y: 34.5, z: 0 });
}
function board(session: Session) { walk(session, [6, 34], [24, 34], [24, 20], [28, 20], [28, 16]); }
function deliver(session: Session) {
  board(session); action(session, 'accept-courier', 'saved');
  walk(session, [32, 16], [32, 39], [38, 39], [38, 49]); action(session, 'collect', 'saved');
  walk(session, [38, 45]); action(session, 'check', 'checked');
  walk(session, [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
  action(session, 'receive', 'committed');
}
function backToTown(session: Session, fromWork: boolean) {
  if (fromWork) walk(session, [42, 21], [42, 16], [28, 16], [28, 20], [24, 20], [24, 34], [6, 34], [0, 34]);
  const before = live(session).visit;
  action(session, 'prepare-crossing', 'ready');
  action(session, 'report-courier-return', 'denied', 'passage-pending');
  action(session, 'cancel-crossing', 'cancelled');
  eq(live(session).visit, before);
  action(session, 'report-courier-return', 'denied', 'wrong-area');
  action(session, 'prepare-crossing', 'ready');
  const crossed = action(session, 'cross', 'crossed');
  eq(live(session).area, 'dawn-town');
  eq(live(session).position, { x: 2.5, y: 12.5, z: 0 });
  const r = session.send(crossed.request);
  ok(r.status === 'ack' && r.replayed);
  eq(live(session).visit, before + 1);
  eq(session.send({ ...command(session, 'report-courier-return'), visit: before }), denied('stale-visit'));
}
function approachBoard(session: Session) {
  action(session, 'report-courier-return', 'denied', 'return-board-out-of-reach');
  walk(session, [4, 12]);
  eq(live(session).position, { x: 4.5, y: 12.5, z: 0 });
}
function commission(operators: Operators) {
  const op = operators[0]!.port;
  eq(op.begin(), { status: 'started' });
  for (let i = 0; i < 4; i++) eq(op.step(), { status: 'trial' });
  eq(op.openTail(), { status: 'trial' });
  for (let i = 0; i < 96; i++) eq(op.step(), { status: 'trial' });
  eq(op.installMinimum(), { status: 'commissioned', publicRev: 1, observedFrames: [68, 84, 100] });
}
function journal(path: string, run: (r: readonly [string, ('original' | 'equivalent' | null)[]][]) => void) {
  const reader = openSqlite(path, true);
  try {
    run(reopenR2CreekStoryJournal(reader, {
      mode: 'read-creek-story-journal@1', exactDisposablePath: path, scope, authorizedActors: roster,
    }).map(({ actorId, readOwn }) => {
      const r = readOwn();
      if (r.status !== 'owned-milestones') throw Error('Expected real durable own file');
      return [actorId, r.milestones.map(m => m.workMode)];
    }));
  } finally { reader.close(); }
}

test('FND826-1 the original and late player each walk back and can only report their own witnessed courier return', () =>
  fixture((memory, archive, path, closeArchive) => {
    const capture: { operators?: Operators } = {};
    const [bGrant, aGrant] = installDawnCreekJournalLocalSessions(mode, options(path), memory, archive,
      operators => { capture.operators = operators; });
    const a = open(aGrant), b = open(bGrant);
    enter(a); deliver(a); action(a, 'record-courier-work', 'saved');
    commission(capture.operators!);
    action(a, 'witness-minimum', 'saved');
    action(a, 'report-courier-return', 'denied', 'wrong-area');
    const before = live(b);
    backToTown(a, true); approachBoard(a);
    eq(live(b), before);
    const malformed = command(a, 'report-courier-return');
    for (const extra of [{ actorId: 'birch' }, { proof: 'witnessed' }, { x: 4.5, y: 12.5 }])
      eq(a.send({ ...malformed, ...extra }), denied('invalid-command'));
    eq(live(a).ack, malformed.seq - 1);
    const reported = action(a, 'report-courier-return', 'return-confirmed');
    const again = a.send(reported.request);
    if (again.status !== 'ack' || !again.replayed) throw Error('Exact own observation must replay');
    eq(again.result, {status:'return-confirmed'});
    action(a, 'report-courier-return', 'return-confirmed');
    journal(path, r => eq(r, [['alder', [null, null, 'original', 'original']], ['birch', []]]));

    enter(b); backToTown(b, false); approachBoard(b);
    action(b, 'report-courier-return', 'denied', 'own-witness-required');
    walk(b, [2, 12]);
    action(b, 'prepare-crossing', 'ready'); action(b, 'cross', 'crossed');
    deliver(b); action(b, 'record-courier-work', 'saved');
    action(b, 'witness-minimum', 'saved');
    backToTown(b, true); approachBoard(b);
    const aPending = command(a, 'report-courier-return');
    a.close();
    eq(a.send(aPending), denied('closed'));
    eq(a.read(), denied('closed'));
    action(b, 'report-courier-return', 'return-confirmed');
    closeArchive();
    // An older observation cannot substitute for a fresh durable read.
    action(b, 'report-courier-return', 'denied', 'STORY_JOURNAL_UNAVAILABLE');
    journal(path, r => eq(r, [['alder', [null, null, 'original', 'original']],
      ['birch', [null, null, 'equivalent', 'equivalent']]]));
    b.close();
  }));

test('FND826-2 the original mode still rejects the new action before acknowledgement', () =>
  fixture((memory, archive, path) => {
    const [grant] = installDawnCreekLocalSessions('in-process-dawn-creek-controls@1', options(path).passage, memory);
    const player = open(grant), before = player.read();
    eq(player.send(command(player, 'report-courier-return')), denied('invalid-command'));
    eq(player.read(), before);
    eq(archive.all('SELECT name FROM sqlite_schema', []), []);
    player.close();
  }));

report('WS-FND-826');

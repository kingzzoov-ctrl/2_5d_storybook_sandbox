/** Actual isolated local controls, not browser, authentication or public transport. */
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
  worldSaveId: 'sealed-journal-local-818', saveEpoch: 'fresh' } as const;
const roster = ['birch', 'alder'] as const;
const mode = 'in-process-dawn-creek-journal-controls@1';
const options = (path: string): DawnCreekJournalPassageOptions => ({
  mode: 'in-process-dawn-creek-journal-passage@1', exactDisposablePath: path, waterPublishers: ['alder'],
  passage: { mode: 'in-process-dawn-creek@1', backend: 'memory', contentKey: scope.contentKey,
    townVersion: 'dawn-town-first-shift@1', creekVersion: scope.mapVersion, worldSaveId: scope.worldSaveId,
    saveEpoch: scope.saveEpoch, authorizedActors: roster, hydraulicOperators: ['alder'] },
});
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const inactive = denied('operator-session-inactive');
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
  const dir = mkdtempSync(join(tmpdir(), 'r2-journal-controls-818-')), path = join(dir, 'journal.sqlite');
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
  walk(session, [2, 12]); action(session, 'prepare-crossing', 'ready');
  action(session, 'witness-minimum', 'denied', 'passage-pending');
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
function leave(session: Session) {
  walk(session, [42, 21], [42, 16], [28, 16], [28, 20], [24, 20], [24, 34], [6, 34], [0, 34]);
  action(session, 'prepare-crossing', 'ready');
  const crossed = action(session, 'cross', 'crossed');
  eq(live(session).area, 'dawn-town');
  const r = session.send(crossed.request);
  ok(r.status === 'ack' && r.replayed);
  eq(live(session).visit, 2);
  eq(session.send({ ...command(session, 'record-courier-work'), visit: 1 }), denied('stale-visit'));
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

test('FND818-1 both private routes act via #754 real same visit, shared water only via the trusted live operator', () =>
  fixture((memory, archive, path, closeArchive) => {
    const capture: { operators?: Operators } = {};
    const grants = installDawnCreekJournalLocalSessions(mode, options(path), memory, archive, operators => {
      eq(operators.map(a => a.actorId), ['alder']);
      eq(operators[0]!.port.begin(), inactive);
      eq(operators[0]!.port.installMinimum(), inactive);
      capture.operators = operators;
    });
    const operator = capture.operators![0]!.port, [bGrant, aGrant] = grants;
    eq(grants.map(g => g.actorId), ['birch', 'alder']);
    eq(Object.keys(aGrant).sort(), ['actorId', 'open']);
    const b = open(bGrant);
    const bBeforeOther = live(b);
    eq(operator.begin(), inactive);
    const a = open(aGrant);
    eq(Object.keys(a).sort(), ['close', 'read', 'send']);
    eq(aGrant.open(), denied('grant-used'));
    eq(operator.begin(), denied('operator-not-in-creek'));
    action(a, 'record-courier-work', 'denied', 'wrong-area');
    enter(a);
    eq(live(b), bBeforeOther);
    eq(operator.begin(), denied('VALVE_ROUTE_REQUIRED'));
    const malformed = command(a, 'record-courier-work');
    for (const request of [
      { ...malformed, actorId: 'birch' }, { ...malformed, evidence: 'original' }, { ...malformed, x: 57, y: 21 },
      ...['history', 'begin', 'step', 'openTail', 'installMinimum'].map(op => ({ ...malformed, op })),
    ]) eq(a.send(request), denied('invalid-command'));
    eq(live(a).ack, malformed.seq - 1);
    eq(a.send({ ...malformed, visit: 0 }), denied('stale-visit'));
    action(a, 'witness-minimum', 'denied', 'STORY_ORDER_REQUIRED');
    journal(path, r => eq(r, [['alder', []], ['birch', []]]));
    deliver(a);
    const work = action(a, 'record-courier-work', 'saved');
    const replay = a.send(work.request);
    if (replay.status !== 'ack' || !replay.replayed) throw Error('Expected exact last-command replay');
    eq(replay.result, { status: 'saved' }); // no mode, files, actor, rows or receipts
    eq(a.send({ ...work.request, op: 'witness-minimum' }), denied('sequence-conflict'));
    action(a, 'witness-minimum', 'denied', 'D2_WITNESS_WATER_UNAVAILABLE');
    eq(Reflect.apply(operator.begin, null, ['birch']), denied('unexpected-journal-passage-input'));
    eq(operator.begin(), { status: 'started' });
    for (let i = 0; i < 4; i++) eq(operator.step(), { status: 'trial' });
    eq(operator.openTail(), { status: 'trial' });
    for (let i = 0; i < 96; i++) eq(operator.step(), { status: 'trial' });
    eq(operator.installMinimum(), { status: 'commissioned', publicRev: 1, observedFrames: [68, 84, 100] });
    action(a, 'witness-minimum', 'saved');
    journal(path, r => eq(r, [['alder', [null, null, 'original', 'original']], ['birch', []]]));

    enter(b);
    action(b, 'witness-minimum', 'denied', 'STORY_ORDER_REQUIRED');
    deliver(b);
    action(b, 'witness-minimum', 'denied', 'STORY_ORDER_REQUIRED');
    action(b, 'record-courier-work', 'saved');
    action(b, 'witness-minimum', 'saved');
    leave(a);
    eq(operator.begin(), denied('stale-visit'));
    action(a, 'prepare-crossing', 'ready');
    action(a, 'cross', 'crossed');
    eq(live(a).visit, 3);
    eq(live(a).position, { x: 0.5, y: 34.5, z: 0 });
    eq(operator.begin(), denied('VALVE_OUT_OF_REACH'));
    const ownBeforeClose = command(a, 'witness-minimum'), otherBeforeClose = live(b);
    a.close(); a.close();
    eq(aGrant.open(), denied('grant-used'));
    eq(a.send(ownBeforeClose), denied('closed')); eq(a.read(), denied('closed'));
    for (const invoke of [operator.begin, operator.step, operator.openTail, operator.installMinimum]) eq(invoke(), inactive);
    eq(live(b), otherBeforeClose);
    action(b, 'witness-minimum', 'replayed');
    b.close();
    closeArchive();
    journal(path, r => eq(r, [['alder', [null, null, 'original', 'original']], ['birch', [null, null, 'equivalent', 'equivalent']]]));
  }));

test('FND818-2 wrong explicit mode unopened; legacy uses exact original shape, rejects both new ops without a write', () =>
  fixture((memory, archive, path) => {
    let installed = false, rejected = false;
    try {
      installDawnCreekJournalLocalSessions('in-process-dawn-creek-controls@1' as never, options(path), memory, archive, () => { installed = true; });
    } catch (e) { rejected = e instanceof Error && e.message.includes('Explicit'); }
    ok(rejected && !installed);
    eq(archive.all('SELECT name FROM sqlite_schema', []), []);
    const [_peer, grant] = installDawnCreekLocalSessions('in-process-dawn-creek-controls@1', options(path).passage, memory);
    const s = open(grant), before = s.read();
    for (const op of ['record-courier-work', 'witness-minimum']) eq(s.send(command(s, op)), denied('invalid-command'));
    eq(s.read(), before);
    const x = s.send({ ...command(s, 'move'), x: 1, y: 0 });
    eq(x, { status: 'ack', seq: 1, replayed: false, result: { status: 'moved' },
      frame: { status: 'live', visit: 0, ack: 1, area: 'dawn-town', position: { x: 5, y: 12.5, z: 0 }, pending: false } });
    s.close();
    eq(s.read(), denied('closed'));
    eq(archive.all('SELECT name FROM sqlite_schema', []), []);
  }));


test('FND818-3 closing at the actual active valve invalidates the held authority without commissioning', () =>
  fixture((memory, archive, path) => {
    const capture: { operators?: Operators } = {};
    const [bGrant, aGrant] = installDawnCreekJournalLocalSessions(mode, options(path), memory, archive,
      operators => { capture.operators = operators; });
    const operator = capture.operators![0]!.port, a = open(aGrant);
    enter(a); deliver(a); action(a, 'record-courier-work', 'saved');
    eq(operator.begin(), { status: 'started' });
    eq(operator.step(), { status: 'trial' });
    a.close();
    eq(operator.step(), inactive); eq(operator.openTail(), inactive); eq(operator.installMinimum(), inactive);
    eq(aGrant.open(), denied('grant-used'));

    const b = open(bGrant);
    enter(b); deliver(b); action(b, 'record-courier-work', 'saved');
    action(b, 'witness-minimum', 'denied', 'D2_WITNESS_WATER_UNAVAILABLE');
    journal(path, r => eq(r, [['alder', [null, null, 'original']], ['birch', [null, null, 'original']]]));
    b.close();
  }));

report('WS-FND-818');

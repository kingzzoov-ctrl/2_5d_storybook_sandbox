/** Actual isolated local controls, not browser, authentication or public transport. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekJournalBrowserHosts } from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import type { DawnCreekJournalPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';

const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'sealed-journal-host-831', saveEpoch: 'fresh' } as const;
const roster = ['birch', 'alder'] as const;
const mode = 'in-process-r2-dawn-creek-journal-room-binding@1';
const options = (path: string): DawnCreekJournalPassageOptions => ({
  mode: 'in-process-dawn-creek-journal-passage@1', exactDisposablePath: path, waterPublishers: ['alder'],
  passage: { mode: 'in-process-dawn-creek@1', backend: 'memory', contentKey: scope.contentKey,
    townVersion: 'dawn-town-first-shift@1', creekVersion: scope.mapVersion, worldSaveId: scope.worldSaveId,
    saveEpoch: scope.saveEpoch, authorizedActors: roster, hydraulicOperators: ['alder'] },
});
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const inactive = denied('operator-session-inactive');
type Binding=ReturnType<typeof installDawnCreekJournalBrowserHosts>[number];
type Session=Extract<ReturnType<Binding['open']>,{status:'connected'}>['port'];
type Operators=Parameters<Parameters<typeof installDawnCreekJournalBrowserHosts>[4]>[0];
type Cell = readonly [number, number];

function openSqlite(path: string, readOnly = false): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => Native };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
function fixture(run: (memory: SqlConnection, archive: SqlConnection, path: string, closeArchive: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-journal-host-831-')), path = join(dir, 'journal.sqlite');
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
function open(grant:Binding) {
  const result=grant.open();
  if(result.status!=='connected')throw Error('Expected real stable own visit');
  return result.port;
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
  const crossed=action(session, 'cross', 'crossed');
  eq(live(session).position,{x:.5,y:34.5,z:0});
  return crossed.request;
}
function board(session: Session) { walk(session, [6, 34], [24, 34], [24, 20], [28, 20], [28, 16]); }
function deliver(session: Session) {
  board(session); action(session, 'accept-courier', 'saved');
  walk(session, [32, 16], [32, 39], [38, 39], [38, 49]); action(session, 'collect', 'saved');
  walk(session, [38, 45]); action(session, 'check', 'checked');
  walk(session, [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
  action(session, 'receive', 'committed');
}


test('FND831 opt-in owner host carries one stable port across actual chapter work, replay and close',()=>
  fixture((memory,archive,path)=>{
    const capture:{operators?:Operators}={};
    const [b,a]=installDawnCreekJournalBrowserHosts('in-process-r2-dawn-creek-journal-browser-host@1',{
      profile:mode,rooms:{'dawn-town':'dawn-journal-air','creek-bay':'creek-journal-air'},journal:options(path),
    },memory,archive,operators=>{capture.operators=operators;});
    if(!a||!b)throw Error('Missing genuine fixture seats');
    const operator=capture.operators?.[0]?.port;
    if(!operator)throw Error('Missing installer-only operator');
    eq(operator.begin(),inactive);
    const own=open(a),peer=open(b),peerBefore=live(peer);
    eq(Object.keys(a).sort(),['actorId','open','revoke']);
    eq(Object.keys(own).sort(),['close','read','send']);
    eq(a.open(),denied('grant-used'));
    const crossing=enter(own);
    eq([live(own).area,live(own).visit],['creek-bay',1]);
    const prior=live(own);
    const crossedReplay=own.send(crossing);
    ok(crossedReplay.status==='ack'&&crossedReplay.replayed&&crossedReplay.result.status==='crossed');
    eq(live(own),prior);
    eq(own.send({...command(own,'record-courier-work'),actorId:'birch'}),denied('invalid-command'));
    eq(own.send(command(own,'installMinimum')),denied('invalid-command'));
    eq(own.send({...command(own,'witness-minimum'),visit:0}),denied('stale-visit'));
    action(own,'witness-minimum','denied','STORY_ORDER_REQUIRED');
    deliver(own);
    action(own,'record-courier-work','saved');
    eq(operator.begin(),{status:'started'});
    for(let i=0;i<4;i++)eq(operator.step(),{status:'trial'});
    eq(operator.openTail(),{status:'trial'});
    for(let i=0;i<96;i++)eq(operator.step(),{status:'trial'});
    eq(operator.installMinimum(),{status:'commissioned',publicRev:1,observedFrames:[68,84,100]});
    action(own,'witness-minimum','saved');
    eq(live(peer),peerBefore);
    walk(own,[42,21],[42,16],[28,16],[28,20],[24,20],[24,34],[6,34],[0,34]);
    action(own,'prepare-crossing','ready');
    action(own,'cross','crossed');
    eq([live(own).area,live(own).visit],['dawn-town',2]);
    eq(own.send(crossing),denied('out-of-sequence'));
    own.close();own.close();
    eq(a.open(),denied('closed'));
    eq(own.read(),denied('closed'));
    eq(operator.begin(),inactive);
    eq(live(peer),peerBefore);
  }));
report('WS-FND-831');

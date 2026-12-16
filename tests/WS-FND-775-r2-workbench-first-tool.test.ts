/** Offline authoring slice. Approved fixture starter stock is not gathered. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { reopenR2FirstToolLedger, type ProvisionedFirstToolMaterials } from '../server/src/db/r2_first_tool_ledger.ts';
import { installR2FirstToolWorkbench } from '../server/src/sim/r2_first_tool_workbench.ts';

const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: 'dawn-town-first-shift@1',
  worldSaveId: 'first-tool-775', saveEpoch: 'first',
} as const;
const actors = ['reed', 'alder'] as const;
const stock: readonly ProvisionedFirstToolMaterials[] = [
  { actorId: 'reed', logs: 3, stones: 3, toolSlots: 1 },
  { actorId: 'alder', logs: 2, stones: 2, toolSlots: 1 },
];
const readOpts = (path: string) => ({ mode: 'read-first-tool-ledger@1' as const, exactDisposablePath: path, scope, authorizedActors: actors });
const opts = (path: string, provisioned = stock) => ({
  mode: 'in-process-r2-first-tool-workbench@1' as const,
  town: { mode: 'in-process-dawn-town' as const, backend: 'memory' as const, ...scope, authorizedActors: actors },
  // Deliberately reverse from actual town order. Pair trusted actor IDs, not indexes.
  ledger: { ...readOpts(path), mode: 'fresh-first-tool-ledger@1' as const, authorizedActors: ['alder', 'reed'], provisioned },
});
type Port = ReturnType<typeof installR2FirstToolWorkbench>[number]['port'];
type Reader = Pick<Port, 'readOwn'>;
type Cell = readonly [number, number];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });

function open(path: string, readOnly = false): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const m = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (name: string, o: { readOnly: boolean }) => Native };
  return nodeSqliteConnection(new m.DatabaseSync(path, { readOnly }));
}
function fixture(run: (connection: SqlConnection, path: string, close: () => void) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-tool-775-')), path = join(dir, 'fresh-first-tool.sqlite');
  const db = open(path);
  let closed = false;
  const close = () => { if (!closed) { closed = true; db.close(); } };
  try { run(db, path, close); }
  finally { close(); unlinkSync(path); rmdirSync(dir); }
}
function view(s: Reader) {
  const r = s.readOwn();
  if (r.status !== 'owned') throw new Error('Missing own native stock');
  return r;
}
function walk(s: Port, ...cells: Cell[]) {
  for (const [cx, cy] of cells) {
    for (let i = 0; i < 220; i++) {
      const pos = s.position();
      if (pos.status !== 'position') throw new Error('Missing actual Town body');
      const { x, y } = pos.position, tx = cx + .5, ty = cy + .5;
      if (x === tx && y === ty) break;
      const dx = Math.sign(tx - x) * Math.min(.25, Math.abs(tx - x));
      const dy = dx ? 0 : Math.sign(ty - y) * Math.min(.25, Math.abs(ty - y));
      if (s.move(dx, dy).status !== 'moved') throw new Error('Actual collision blocked at ' + x + ',' + y);
    }
    eq(s.position(), { status: 'position', position: { x: cx + .5, y: cy + .5, z: 0 } });
  }
}
const toBench = (s: Port) => walk(s, [4,12], [10,12], [10,5]);
function sawThrow(run: () => unknown, message: string) {
  let seen = false;
  try { run(); } catch (e) { seen = e instanceof Error && e.message.includes(message); }
  ok(seen, 'Expected failure: ' + message);
}

test('FND775-1 exact fresh file and same authored scene/world actors only; no writes or reformats on incompatible install', () =>
  fixture((db, path) => {
    const o = opts(path);
    sawThrow(() => installR2FirstToolWorkbench({ ...o, ledger: { ...o.ledger, scope: { ...scope, saveEpoch: 'other' } } }, db), 'same town');
    sawThrow(() => installR2FirstToolWorkbench({ ...o, ledger: { ...o.ledger, authorizedActors: ['reed', 'copied'] } }, db), 'same town');
    sawThrow(() => installR2FirstToolWorkbench({ ...o, ledger: { ...o.ledger, exactDisposablePath: path + '.wrong' } }, db), 'Unapproved');
    sawThrow(() => installR2FirstToolWorkbench(opts(path, [stock[0]!, stock[0]!]), db), 'personal starter');
    eq(db.all('SELECT name FROM sqlite_schema', []), []);
    db.exec('CREATE TABLE marker_original(x TEXT); INSERT INTO marker_original VALUES (\'unrelated fixture\')');
    sawThrow(() => installR2FirstToolWorkbench(o, db), 'nonempty');
    eq(db.all('SELECT x FROM marker_original', []), [{ x: 'unrelated fixture' }]);
  }));

test('FND775-2 actual 502 foothold and independently owned stock at the same bench, with exact authored consumption and reopen', () =>
  fixture((db, path, close) => {
    const [a, b] = installR2FirstToolWorkbench(opts(path), db);
    eq([a.actorId, b.actorId], actors);
    const a0 = view(a.port), b0 = view(b.port);
    eq(a.port.craft(), deny('workbench-out-of-reach'));
    eq(a.port.move(8, -7), deny('invalid-probe'));
    walk(a.port, [4,12], [10,12]);
    eq(a.port.craft(), deny('workbench-out-of-reach'));
    walk(a.port, [10,5]);
    eq(Reflect.apply(b.port.craft, a.port, [a.actorId, { stationary: true }, { x: 10.5, y: 5.5 }]),
      deny('workbench-out-of-reach'));
    eq(view(a.port), a0); eq(view(b.port), b0);
    const made = a.port.craft();
    if (made.status !== 'crafted') throw new Error('Not a physical authored craft: ' + JSON.stringify(made));
    eq(made.receipt.consumed, { 101: 2, 106: 2 });
    eq(made.receipt.made, { itemId: 201, quantity: 1 });
    eq(made.receipt.recipe, 'authored'); eq(made.receipt.station, 502);
    eq(view(a.port).stock, { 101: 1, 106: 1, 201: 1 });
    eq(view(b.port), b0);
    eq(a.port.craft(), { status: 'replayed', receipt: made.receipt });
    toBench(b.port);
    const another = b.port.craft();
    ok(another.status === 'crafted' && another.receipt.key !== made.receipt.key);
    eq(view(b.port).stock, { 101: 0, 106: 0, 201: 1 });
    for (const k of ['actorId', 'grant', 'progress', 'gather', 'commission', 'playerInventory']) ok(!(k in a.port));
    close();
    const reopened = open(path, true);
    try {
      const [ra, rb] = reopenR2FirstToolLedger(reopened, readOpts(path));
      eq([ra.actorId, rb.actorId], ['alder', 'reed']);
      eq(view(rb).receipt, made.receipt);
      eq(view(ra).stock, { 101: 0, 106: 0, 201: 1 });
      ok(!('craftOwn' in ra) && !('move' in rb));
      eq(reopened.get('SELECT count(*) AS n FROM r2_first_tool_receipt', [])?.n, 2);
    } finally { reopened.close(); }
  }));

test('FND775-3 exact material multiset or capacity failure does not create any hold, debit or receipt', () =>
  fixture((db, path) => {
    const [a, b] = installR2FirstToolWorkbench(opts(path, [
      { actorId: 'reed', logs: 4, stones: 1, toolSlots: 1 },
      { actorId: 'alder', logs: 4, stones: 4, toolSlots: 0 },
    ]), db);
    toBench(a.port); toBench(b.port);
    const before = [view(a.port), view(b.port)];
    eq(a.port.craft(), deny('missing-materials')); eq(b.port.craft(), deny('no-tool-space'));
    eq([view(a.port), view(b.port)], before);
    eq(db.get('SELECT count(*) AS n FROM r2_first_tool_receipt', [])?.n, 0);
  }));

test('FND775-4 fault between native inventory UPDATE and receipt rolls back; lost COMMIT reply recovers once from read-only reopen', () =>
  fixture((db, path) => {
    let fail: 'none' | 'before-receipt' | 'after-commit' = 'none';
    let writeObserved = false;
    const injected: SqlConnection = { ...db,
      run(sql, params) {
        if (fail === 'before-receipt' && sql.startsWith('INSERT INTO main.r2_first_tool_receipt')) {
          fail = 'none';
          writeObserved = db.get('SELECT axes FROM r2_first_tool_stock WHERE actor_id=?', ['reed'])?.axes === 1;
          throw new Error('Inject a failure after native stock update');
        }
        return db.run(sql, params);
      },
      exec(sql) {
        db.exec(sql);
        if (fail === 'after-commit' && sql === 'COMMIT') {
          fail = 'none'; throw new Error('Inject lost result after COMMIT');
        }
      },
    };
    const [a, b] = installR2FirstToolWorkbench(opts(path), injected);
    toBench(a.port);
    const a0 = view(a.port), b0 = view(b.port);
    fail = 'before-receipt';
    eq(a.port.craft(), deny('ledger-unavailable'));
    ok(writeObserved);
    eq(view(a.port), a0);
    eq(db.get('SELECT count(*) AS n FROM r2_first_tool_receipt', [])?.n, 0);

    fail = 'after-commit';
    eq(a.port.craft(), deny('ledger-unavailable'));
    const ro = open(path, true);
    try {
      const [other, own] = reopenR2FirstToolLedger(ro, readOpts(path));
      const r = view(own);
      if (r.receipt === null) throw new Error('Lost reply had no durable own receipt');
      eq(r.stock, { 101: 1, 106: 1, 201: 1 });
      eq(view(other), b0);
      eq(a.port.craft(), { status: 'replayed', receipt: r.receipt });
      eq(view(own), r);
      eq(ro.get('SELECT count(*) AS n FROM r2_first_tool_receipt', [])?.n, 1);
      sawThrow(() => reopenR2FirstToolLedger(ro, { ...readOpts(path), scope: { ...scope, saveEpoch: 'foreign' } }), 'Foreign');
      sawThrow(() => reopenR2FirstToolLedger(ro, { ...readOpts(path), authorizedActors: ['reed'] }), 'roster');
    } finally { ro.close(); }
  }));

report('WS-FND-775');

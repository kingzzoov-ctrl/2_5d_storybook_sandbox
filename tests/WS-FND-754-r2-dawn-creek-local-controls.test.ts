import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { bindDawnCreekLocalControls, type DawnCreekControlAction } from '../client/src/net/r2_dawn_creek_local_controls.ts';
import type { KeyboardEventTarget } from '../client/src/net/input.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import type { DawnCreekPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';
import { installDawnCreekLocalSessions } from '../server/src/sim/r2_dawn_creek_local_session.ts';

const mode = 'in-process-dawn-creek-controls@1';
const options: DawnCreekPassageOptions = {
  mode: 'in-process-dawn-creek@1', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  townVersion: 'dawn-town-first-shift@1', creekVersion: 'creek-bay-graybox@2',
  worldSaveId: 'local-controls-754', saveEpoch: 'epoch-1',
  authorizedActors: ['reed', 'birch'], hydraulicOperators: ['birch'],
};
type Grant = ReturnType<typeof installDawnCreekLocalSessions>[number];
type Session = Extract<ReturnType<Grant['open']>, { status: 'connected' }>['session'];
type Controller = ReturnType<typeof bindDawnCreekLocalControls>;
type Key = Parameters<KeyboardEventTarget['addEventListener']>[0];
type EventListener = Parameters<KeyboardEventTarget['addEventListener']>[1];
type Cell = readonly [number, number];
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });

class TestKeys implements KeyboardEventTarget {
  readonly listeners = new Map<Key, Set<EventListener>>();
  addEventListener(type: Key, fn: EventListener) {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(fn);
    this.listeners.set(type, set);
  }
  removeEventListener(type: Key, fn: EventListener) { this.listeners.get(type)?.delete(fn); }
  emit(type: Key, key = '') { this.listeners.get(type)?.forEach(fn => fn({ key })); }
}
function fixture(run: (a: Grant, b: Grant, db: SqlConnection) => void) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const lib = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => Native };
  const connection = nodeSqliteConnection(new lib.DatabaseSync(':memory:'));
  try {
    createR2CreekBayStore(connection, {
      mode: 'create-fresh', storage: { kind: 'memory' }, actors: options.authorizedActors,
      scope: {
        contentKey: options.contentKey, chapter: 'creek-bay', mapVersion: options.creekVersion,
        worldSaveId: options.worldSaveId, saveEpoch: options.saveEpoch,
      },
      readyClaims: [{ actorId: 'reed', claimId: 'seal-reed-754', revision: 4 }],
    });
    const [a, b] = installDawnCreekLocalSessions(mode, options, connection);
    eq([a.actorId, b.actorId], ['reed', 'birch']);
    run(a, b, connection);
  } finally { connection.close(); }
}
function open(grant: Grant) {
  const r = grant.open();
  if (r.status !== 'connected') throw new Error('Missing local member session');
  return r.session;
}
function frame(s: Session | Controller) {
  const r = 'read' in s ? s.read() : s.view();
  if (r.status !== 'live' || r.position === null) throw new Error('Missing authoritative body');
  return { ...r, position: r.position };
}
function control(g: Grant) {
  const port = open(g), keys = new TestKeys();
  return { port, keys, c: bindDawnCreekLocalControls(port, keys) };
}
function action(c: Controller, op: DawnCreekControlAction, status: string, reason?: string) {
  const r = c.action(op);
  if (r.status !== 'ack') throw new Error('Action never reached the host: ' + r.reason);
  eq(r.result, reason === undefined ? { status } : { status, reason });
}
function walk(c: Controller, keys: TestKeys, input: 'keys' | 'stick', ...cells: Cell[]) {
  for (const [cx, cy] of cells) {
    const xx = cx + 0.5, yy = cy + 0.5;
    for (let i = 0; i < 300; i++) {
      const { position: { x, y } } = frame(c);
      if (x === xx && y === yy) break;
      const dx = Math.sign(xx - x), dy = dx ? 0 : Math.sign(yy - y);
      if (input === 'stick') {
        c.startStick(20, 20);
        c.moveStick(20 + 128 * dx, 20 + 128 * dy);
      } else keys.emit('keydown', dx > 0 ? 'd' : dx < 0 ? 'a' : dy > 0 ? 's' : 'w');
      const moved = c.sample();
      if (input === 'stick') c.endStick(); else keys.emit('blur');
      if (moved.status !== 'ack' || moved.result.status !== 'moved') throw new Error('Real movement blocked at ' + x + ',' + y);
    }
    eq(frame(c).position, { x: xx, y: yy, z: 0 });
  }
}
function sign(c: Controller, keys: TestKeys) {
  walk(c, keys, 'keys', [10, 12], [9, 11]);
  action(c, 'bucket', 'observed-empty-fountain');
  walk(c, keys, 'keys', [10, 12]);
  action(c, 'choose-workshop', 'chosen');
  walk(c, keys, 'keys', [10, 5]);
  action(c, 'take-shift', 'checked-out');
  action(c, 'set-stop', 'practice-jig');
  action(c, 'press', 'practice-jig');
  action(c, 'finish-shift', 'first-shift-complete');
  walk(c, keys, 'keys', [25, 5], [25, 16]);
  action(c, 'lamp', 'observed-return-lamp');
  walk(c, keys, 'keys', [10, 16], [10, 12], [4, 12]);
  action(c, 'sign', 'personal-bookmark');
}
function exit(c: Controller, keys: TestKeys) {
  sign(c, keys);
  action(c, 'prepare-crossing', 'denied', 'gate-unavailable');
  walk(c, keys, 'keys', [2, 12]);
  action(c, 'prepare-crossing', 'ready');
  action(c, 'cross', 'crossed');
}

test('FND754-1 connected controls drive a complete real first shift, round trip, and private D2 handoff', () => fixture((a, b, db) => {
  const { c, keys } = control(a);
  const other = control(b);
  const initialOther = other.port.read();
  exit(c, keys);
  eq(frame(c).area, 'creek-bay');
  eq(frame(c).position, { x: 0.5, y: 34.5, z: 0 });
  action(c, 'accept-courier', 'denied', 'FIXED_BOARD_OUT_OF_REACH');
  walk(c, keys, 'stick', [6, 34], [24, 34], [24, 20], [28, 20], [28, 16]);
  action(c, 'accept-courier', 'accepted');
  walk(c, keys, 'stick', [32, 16], [32, 39], [38, 39], [38, 49]);
  action(c, 'collect', 'carrying');
  action(c, 'receive', 'denied', 'D2_WRONG_STAGE');
  walk(c, keys, 'stick', [38, 45]);
  action(c, 'check', 'checked');
  walk(c, keys, 'stick', [48, 45], [48, 34], [55, 34], [55, 27], [56, 27], [56, 21], [57, 21]);
  action(c, 'receive', 'committed');
  action(c, 'receive', 'replayed');
  eq(db.all('SELECT actor_id, claim_id, consumed_revision FROM r2_creek_work_receipt', []),
    [{ actor_id: 'reed', claim_id: 'seal-reed-754', consumed_revision: 5 }]);
  action(c, 'prepare-crossing', 'denied', 'gate-unavailable');
  walk(c, keys, 'stick', [42, 21], [42, 16], [28, 16], [28, 20], [24, 20], [24, 34], [6, 34], [0, 34]);
  action(c, 'prepare-crossing', 'ready');
  action(c, 'cross', 'crossed');
  eq(frame(c).area, 'dawn-town');
  eq(frame(c).visit, 2);
  eq(frame(c).position, { x: 2.5, y: 12.5, z: 0 });
  eq(other.port.read(), initialOther);
  action(other.c, 'sign', 'denied', 'wrong-stage');
  c.dispose(); other.c.dispose();
}));

test('FND754-2 strict shape and one-shot seat: no actor, target, coordinates, proof, forged getter or foreign operation', () => fixture((a, b, db) => {
  const s = open(a), other = open(b);
  const before = frame(s), beforeOther = frame(other);
  eq(a.open(), denied('grant-used'));
  for (const patch of [
    { actorId: 'birch' }, { destination: 'creek-bay' }, { coordinates: [2, 12] }, { bookmark: true },
    { userId: 'birch' }, { x: Infinity }, { x: 1.01 }, { seq: 1.1 }, { visit: -1 }, { op: 'water' },
    { op: 'collect', x: undefined, y: undefined },
  ]) eq(s.send({ seq: 1, visit: 0, op: 'move', x: 0, y: 0, ...patch }), denied('invalid-command'));
  let getterUsed = false;
  eq(s.send({ seq: 1, visit: 0, get op() { getterUsed = true; return 'sign'; } }), denied('invalid-command'));
  ok(!getterUsed);
  let proxyUsed = false;
  const raw = { seq: 1, visit: 0, op: 'move', x: 1, y: 0 };
  const bad = new Proxy(raw, { getPrototypeOf() { proxyUsed = true; return Object.prototype; } });
  const revoked = Proxy.revocable(raw, {});
  revoked.revoke();
  eq(s.send(bad), denied('invalid-command'));
  eq(s.send(revoked.proxy), denied('invalid-command'));
  ok(!proxyUsed, 'Authority does not execute reflection traps');
  eq(s.send({ seq: 3, visit: 0, op: 'cross' }), denied('out-of-sequence'));
  eq(s.send({ seq: 1, visit: 2, op: 'cross' }), denied('stale-visit'));
  eq(frame(s), before);
  eq(frame(other), beforeOther);
  const r = s.send({ seq: 1, visit: 0, op: 'collect' });
  ok(r.status === 'ack' && r.result.status === 'denied' && r.result.reason === 'wrong-area');
  eq(db.all('SELECT * FROM r2_creek_work_receipt', []), []);
  for (const key of ['actorId', 'token', 'proof', 'roomId', 'session', 'inventory', 'connection', 'current']) {
    ok(!(key in frame(s)) && !(key in s) && !(key in r));
  }
}));

test('FND754-3 both inputs are live, joystick outranks keys, blur releases both, and diagonal/body collision are authoritative', () => fixture(a => {
  const { c, keys } = control(a);
  keys.emit('keydown', 'd');
  c.startStick(0, 0);
  c.moveStick(0, -89);
  c.sample();
  eq(frame(c).position, { x: 4.5, y: 12.25, z: 0 });
  keys.emit('blur');
  c.sample();
  eq(frame(c).position, { x: 4.5, y: 12.25, z: 0 });
  keys.emit('keydown', 'd');
  keys.emit('keydown', 'w');
  const r = c.sample();
  const { x, y } = frame(c).position;
  ok(r.status === 'ack' && r.result.status === 'moved' && x > 4.5 && y < 12.25);
  ok(Math.hypot(x - 4.5, y - 12.25) <= 0.25 + 1e-13);
  keys.emit('keyup', 'd');
  for (let i = 0; i < 32; i++) c.sample();
  const blocked = c.sample();
  ok(blocked.status === 'ack' && blocked.result.status === 'blocked');
  ok(frame(c).position.y > 9, 'The actual exterior terrain stops movement');
  c.dispose();
}));

test('FND754-4 replay does not move or recross, delayed prior-visit commands cannot actuate and crossing clears held controls', () => fixture(a => {
  const { c, keys, port } = control(a);
  const east = { seq: 1, visit: 0, op: 'move', x: 1, y: 0 };
  const moved = port.send(east);
  const replayed = port.send(east);
  ok(moved.status === 'ack' && !moved.replayed && replayed.status === 'ack' && replayed.replayed);
  eq(frame(port).position, { x: 4.75, y: 12.5, z: 0 });
  eq(port.send({ ...east, x: -1 }), denied('sequence-conflict'));
  // Acknowledge the externally consumed seq and resync this controller.
  eq(c.action('bucket'), denied('sequence-conflict'));
  sign(c, keys);
  walk(c, keys, 'keys', [2, 12]);
  action(c, 'prepare-crossing', 'ready');
  keys.emit('keydown', 'd');
  c.startStick(5, 5); c.moveStick(4, 133);
  const seq = frame(port).ack + 1;
  action(c, 'cross', 'crossed');
  const replayCross = port.send({ seq, visit: 0, op: 'cross' });
  ok(replayCross.status === 'ack' && replayCross.replayed && replayCross.result.status === 'crossed');
  eq(port.send({ seq: seq + 1, visit: 0, op: 'move', x: 1, y: 0 }), denied('stale-visit'));
  const stable = c.sample();
  ok(stable.status === 'ack' && stable.result.status === 'idle');
  eq(frame(c).position, { x: 0.5, y: 34.5, z: 0 });
  eq(frame(c).visit, 1);
  c.dispose();
}));

test('FND754-5 pending crossing can cancel; closing invalidates raw session and all controls without affecting the other player', () => fixture((a, b) => {
  const { c, keys, port } = control(a);
  const other = control(b);
  sign(c, keys);
  walk(c, keys, 'keys', [2, 12]);
  action(c, 'prepare-crossing', 'ready');
  ok(frame(c).pending);
  keys.emit('keydown', 'd');
  const held = c.sample();
  ok(held.status === 'ack' && held.result.reason === 'passage-pending');
  action(c, 'cancel-crossing', 'cancelled');
  ok(!frame(c).pending);
  eq(frame(c).position, { x: 2.5, y: 12.5, z: 0 });
  action(c, 'cross', 'denied', 'no-pending-crossing');
  action(c, 'prepare-crossing', 'ready');
  const seq = frame(c).ack + 1;
  c.dispose();
  eq(c.sample(), denied('closed'));
  eq(port.read(), denied('closed'));
  eq(port.send({ seq, visit: 0, op: 'cross' }), denied('closed'));
  eq(a.open(), denied('grant-used'));
  eq([...keys.listeners.values()].reduce((n, s) => n + s.size, 0), 0);
  exit(other.c, other.keys);
  eq(frame(other.c).area, 'creek-bay');
  other.c.dispose();
}));

report('WS-FND-754');

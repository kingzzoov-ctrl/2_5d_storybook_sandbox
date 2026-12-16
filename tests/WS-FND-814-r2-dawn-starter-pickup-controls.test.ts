/** Offline engineering: actual SQLite and WorldSim, detached CPU Three, DOM /
 * EventTarget double. Not a browser, handset, screen reader or player test. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { secondsToTicks } from '../shared/types/physics.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { installDawnStarterEconomyWithPickup } from '../server/src/sim/r2_dawn_starter_pickup_port.ts';
import { dawnStarterEconomyVisualOf } from '../server/src/sim/r2_dawn_starter_foraging.ts';
import { DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';
import { mountDawnStarterEconomySceneView } from '../client/src/three/r2_dawn_starter_economy_scene_view.ts';
import { mountR2DawnStarterPickupControls, type R2DawnStarterPickupPort } from '../client/src/ui/r2_dawn_starter_pickup_controls.ts';

type Seat = ReturnType<typeof installDawnStarterEconomyWithPickup>['seats'][number];
type Port = Seat['port'];
type Cell = readonly [number, number];
const nearBranch = [7, 12] as const;
const nearPebble = [11, 12] as const;
const nearOuter = [16, 17] as const;
const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: DAWN_STARTER_ECONOMY_MAP, worldSaveId: 'starter-pickup-814', saveEpoch: 'fixture',
} as const;
function fixture(run: (db: SqlConnection, path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-dawn-pickup-814-')), path = join(dir, 'receipt.sqlite');
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => Native };
  const db = nodeSqliteConnection(new sqlite.DatabaseSync(path));
  try { run(db, path); } finally { db.close(); unlinkSync(path); rmdirSync(dir); }
}
const install = (db: SqlConnection, path: string) => installDawnStarterEconomyWithPickup({
  mode: 'in-process-r2-dawn-starter-economy@1',
  ledger: { mode: 'fresh-first-tool-foraging@2', exactDisposablePath: path, scope, authorizedActors: ['a', 'b'] },
  potionProvisions: [{ actorId: 'a', jam: 0, bottles: 0 }, { actorId: 'b', jam: 0, bottles: 0 }],
}, db);
function actual(port: Port) {
  const body = port.view();
  if (body.status !== 'view') throw new Error('Missing actual own body');
  return body;
}
function walk(port: Port, ...cells: Cell[]) {
  let { x, y } = actual(port).position;
  for (const [xx, yy] of cells) {
    const tx = xx + 0.5, ty = yy + 0.5;
    for (let steps = 512; x !== tx || y !== ty;) {
      if (--steps === 0) throw new Error('Could not reach the native Dawn point');
      const dx = Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const next = port.move(dx, dy);
      if (next.status !== 'moved' || !next.position) throw new Error('Native collision at ' + x + ',' + y);
      ({ x, y } = next.position);
    }
  }
}
function token(port: R2DawnStarterPickupPort, kind: 'branch' | 'pebble') {
  const choices = port.read();
  if (choices.state !== 'ready') throw new Error('Expected current real nearby material');
  const row = choices.choices.find(x => x.kind === kind);
  if (!row) throw new Error('Missing nearby kind');
  return row.ticket;
}
const receiptCount = (db: SqlConnection) => db.get('SELECT count(*) AS n FROM main.r2_ft2_source', [])?.n;
const writes = (db: SqlConnection) => db.get('SELECT total_changes() AS n', [])?.n;

class Dom {
  activeElement: ElementDouble | null = null;
  readonly body = this.createElement('body');
  createElement(tag: string) { return new ElementDouble(this, tag); }
}
class ElementDouble extends EventTarget {
  readonly children: ElementDouble[] = [];
  readonly attrs = new Map<string, string>();
  readonly style: Record<string, string> = {};
  parentNode: ElementDouble | null = null;
  tabIndex = -1;
  type = '';
  textContent = '';
  readonly ownerDocument: Dom;
  readonly tag: string;
  constructor(doc: Dom, tag: string) { super(); this.ownerDocument = doc; this.tag = tag; }
  get isConnected(): boolean {
    return this === this.ownerDocument.body || this.parentNode?.isConnected === true;
  }
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  append(...children: ElementDouble[]) {
    for (const c of children) { c.remove(); this.children.push(c); c.parentNode = this; }
  }
  remove() {
    const p = this.parentNode;
    if (p) p.children.splice(p.children.indexOf(this), 1);
    this.parentNode = null;
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
  }
  focus() { if (this.isConnected) this.ownerDocument.activeElement = this; }
  click() { this.dispatchEvent(new Event('click')); }
}
function find(root: ElementDouble, match: (child: ElementDouble) => boolean): ElementDouble[] {
  return root.children.flatMap(child => [...(match(child) ? [child] : []), ...find(child, match)]);
}
const buttons = (host: ElementDouble) => find(host, x => x.tag === 'button');
const status = (host: ElementDouble) => find(host, x => x.attrs.get('role') === 'status')[0]!;
function ui(port: R2DawnStarterPickupPort) {
  const doc = new Dom(), host = doc.createElement('div'), sibling = doc.createElement('p');
  sibling.textContent = 'owned by another widget';
  host.append(sibling);
  doc.body.append(host);
  const controls = mountR2DawnStarterPickupControls(host as unknown as HTMLElement, port);
  return { doc, host, sibling, controls };
}

type SceneNode = { name: string; visible: boolean; children: SceneNode[] };
const threePackage: string = 'three';
const three = await import(threePackage) as { Group: new () => SceneNode };
const activeHintCount = (root: SceneNode) => root.children[0]?.children
  .filter(x => x.name === 'own-unrecorded-source' && x.visible).length;

test('FND814-1 real body shares #808 view; display and gestures do not write, explicit native button click picks one own branch', () => fixture((db, path) => {
  const [a, b] = install(db, path).seats;
  const initialB = actual(b.port), mark = writes(db), root = new three.Group();
  const view = dawnStarterEconomyVisualOf(a.port);
  ok(view !== null && dawnStarterEconomyVisualOf(b.port) !== view);
  const show = mountDawnStarterEconomySceneView('r2-dawn-starter-economy-visual@1', three, root, view);
  const panel = ui(a.pickup);
  try {
    eq(panel.controls.refresh(), 'no-nearby');
    eq(buttons(panel.host).length, 0);
    walk(a.port, n.gate, nearBranch);
    eq(show.reconcile(), 'present');
    eq(activeHintCount(root), 1);
    eq(panel.controls.refresh(), 'ready');
    const [action] = buttons(panel.host);
    eq([action.tag, action.type, action.textContent, action.style.minBlockSize], ['button', 'button', '拾起干枝', '44px']);
    eq(action.parentNode?.style.flexWrap, 'wrap');
    eq(status(panel.host).attrs.get('aria-live'), 'polite');
    // Standard button semantics provide Enter/Space in a browser. This double
    // checks that no second custom pointer/key handler can perform the action.
    action.focus();
    for (const kind of ['pointerdown', 'touchstart', 'keydown', 'keyup']) action.dispatchEvent(new Event(kind));
    eq(writes(db), mark);
    eq(panel.doc.activeElement === action, true);
    action.click();
    eq(actual(a.port).stock, { 101: 1, 106: 0, 201: 0 });
    eq(actual(b.port), initialB);
    eq(receiptCount(db), 1);
    eq(status(panel.host).textContent, '已拾起干枝。');
    eq(panel.doc.activeElement === status(panel.host), true);
    eq(buttons(panel.host).length, 0);
    eq([show.reconcile(), activeHintCount(root)], ['present', 0]);
    action.click();
    eq(receiptCount(db), 1);
    walk(b.port, n.gate, nearBranch);
    eq(b.pickup.activate(token(b.pickup, 'branch')), 'picked');
    eq(actual(b.port).stock, { 101: 1, 106: 0, 201: 0 });
    eq(receiptCount(db), 2);
  } finally { panel.controls.dispose(); show.dispose(); }
  eq(root.children.length, 0);
  eq(panel.host.children[0] === panel.sibling, true);
  ok(actual(a.port).health.hp > 0); // Disposing the UI never closes the body.
}));

test('FND814-2 current tickets are opaque, separate by seat, refreshed and rechecked at real physically reachable pebbles', () => fixture((db, path) => {
  const [a, b] = install(db, path).seats;
  walk(a.port, n.gate, n.fountain, nearPebble);
  walk(b.port, n.gate, n.fountain, nearPebble);
  const aOld = token(a.pickup, 'pebble'), bOwn = token(b.pickup, 'pebble');
  eq(Object.keys(aOld), []);
  ok(Object.isFrozen(aOld));
  eq(b.pickup.activate(aOld), 'expired');
  eq(a.pickup.activate({ ...aOld }), 'expired');
  const aFresh = token(a.pickup, 'pebble');
  eq(a.pickup.activate(aOld), 'expired');
  walk(a.port, n.fountain, n.gate);
  eq(a.pickup.activate(aFresh), 'not-available');
  eq(receiptCount(db), 0);
  eq(b.pickup.activate(bOwn), 'picked', 'A moving away does not consume B’s own opportunity');
  eq(b.pickup.activate(bOwn), 'expired');
  walk(a.port, n.fountain, nearPebble);
  const panel = ui(a.pickup);
  try {
    eq(buttons(panel.host)[0]!.textContent, '拾起圆石');
    buttons(panel.host)[0]!.click();
    eq([actual(a.port).stock[106], actual(b.port).stock[106], receiptCount(db)], [1, 1, 2]);
    eq(a.pickup.read(), { state: 'already-picked' });
  } finally { panel.controls.dispose(); }
}));

test('FND814-3 held, detached, downed or closed buttons cannot write; other seat can still act', () => fixture((db, path) => {
  const game = install(db, path), [a, b] = game.seats;
  walk(a.port, n.gate, n.fountain, [10, 16], n.outer, nearOuter);
  const panel = ui(a.pickup);
  const old = buttons(panel.host)[0]!;
  panel.controls.refresh();
  eq(old.textContent, '');
  old.click();
  const before = buttons(panel.host)[0]!;
  panel.host.remove();
  before.click();
  eq(receiptCount(db), 0);
  panel.doc.body.append(panel.host);
  eq(a.port.choosePractice(true).status, 'practice-opted-in');
  for (let i = 0; i < 3; i++) {
    eq(a.port.tryPracticeOwn().status, 'practice-hit-own');
    if (i < 2) eq(game.advanceOwnFixture(secondsToTicks(0.5)).status, 'advanced-fixture');
  }
  eq(actual(a.port).health.downed, true);
  before.click();
  eq(buttons(panel.host).length, 0);
  eq(panel.controls.refresh(), 'downed');
  eq(receiptCount(db), 0);
  eq(a.port.close(), true);
  eq(panel.controls.refresh(), 'closed');
  panel.controls.dispose();

  walk(b.port, n.gate, n.fountain, [10, 16], n.outer, nearOuter);
  const other = ui(b.pickup);
  const held = buttons(other.host)[0]!;
  other.controls.dispose();
  held.click();
  eq(receiptCount(db), 0);
  const next = ui(b.pickup); // Same real seat; only the UI was destroyed.
  try {
    buttons(next.host)[0]!.click();
    eq([actual(b.port).stock[101], receiptCount(db)], [1, 1]);
    walk(b.port, n.outer, [10, 16], n.fountain, nearPebble);
    eq(next.controls.refresh(), 'ready');
    const afterClose = buttons(next.host)[0]!;
    eq(b.port.close(), true);
    afterClose.click();
    eq(next.controls.refresh(), 'closed');
    eq(receiptCount(db), 1);
  } finally { next.controls.dispose(); }
}));

test('FND814-4 genuine rolled-back site write is not rendered as a successful pickup and may be explicitly retried', () => fixture((db, path) => {
  let failOnce = false;
  const guarded: SqlConnection = { ...db, run(sql, args) {
    const native = db.run(sql, args);
    if (failOnce && sql.startsWith('INSERT INTO main.r2_ft2_source')) {
      failOnce = false;
      throw new Error('OFFLINE_FIXTURE_DETAIL');
    }
    return native;
  } };
  const [a] = install(guarded, path).seats;
  walk(a.port, n.gate, nearBranch);
  const panel = ui(a.pickup);
  try {
    failOnce = true;
    buttons(panel.host)[0]!.click();
    eq(status(panel.host).textContent, '本次拾取未确认，请查看现场。');
    eq([actual(a.port).stock[101], receiptCount(db)], [0, 0]);
    buttons(panel.host)[0]!.click();
    eq(status(panel.host).textContent, '已拾起干枝。');
    eq([actual(a.port).stock[101], receiptCount(db)], [1, 1]);
  } finally { panel.controls.dispose(); }
}));

report('WS-FND-814');

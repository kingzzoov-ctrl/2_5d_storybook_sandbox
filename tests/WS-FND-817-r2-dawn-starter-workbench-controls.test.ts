/** Offline same-body WorldSim/native SQLite; DOM / EventTarget double only.
 * A click tests an authored receipt, not touch UX, equip/use or a live room. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { reopenR2StarterForageLedger } from '../server/src/db/r2_first_tool_ledger.ts';
import { dawnStarterEconomyVisualOf, dawnStarterWorkbenchOf } from '../server/src/sim/r2_dawn_starter_foraging.ts';
import { installDawnStarterEconomyWithPickup } from '../server/src/sim/r2_dawn_starter_pickup_port.ts';
import { DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';
import { mountR2DawnStarterPickupControls } from '../client/src/ui/r2_dawn_starter_pickup_controls.ts';
import { mountR2DawnStarterWorkbenchControls, type R2DawnStarterWorkbenchPort } from '../client/src/ui/r2_dawn_starter_workbench_controls.ts';

type Seat = ReturnType<typeof installDawnStarterEconomyWithPickup>['seats'][number];
type Port = Seat['port'];
type Cell = readonly [number, number];
const roster = ['alder', 'birch'] as const;
const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: DAWN_STARTER_ECONOMY_MAP, worldSaveId: 'starter-workbench-817', saveEpoch: 'fixture',
} as const;
const readConfig = (path: string) => ({ mode: 'read-first-tool-foraging@2' as const, exactDisposablePath: path, scope, authorizedActors: roster });
const install = (db: SqlConnection, path: string) => installDawnStarterEconomyWithPickup({
  mode: 'in-process-r2-dawn-starter-economy@1',
  ledger: { ...readConfig(path), mode: 'fresh-first-tool-foraging@2' },
  potionProvisions: roster.map(actorId => ({ actorId, jam: 0, bottles: 0 })),
}, db);

function native(path: string, readOnly = false) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const api = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: new (path: string, options: { readOnly: boolean }) => Native;
  };
  return nodeSqliteConnection(new api.DatabaseSync(path, { readOnly }));
}
function fixture(fn: (db: SqlConnection, path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-dawn-workbench-817-')), path = join(dir, 'first-tool.sqlite');
  const db = native(path);
  try { fn(db, path); } finally { db.close(); unlinkSync(path); rmdirSync(dir); }
}
function own(port: Port) {
  const body = port.view();
  if (body.status !== 'view') throw new Error('Missing real economy body');
  return body;
}
function walk(port: Port, ...cells: Cell[]) {
  let { x, y } = own(port).position;
  for (const [cx, cy] of cells) {
    const tx = cx + 0.5, ty = cy + 0.5;
    for (let attempt = 600; x !== tx || y !== ty;) {
      if (--attempt <= 0) throw new Error('Did not reach native Dawn waypoint');
      const dx = Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const next = port.move(dx, dy);
      if (next.status !== 'moved' || !next.position) throw new Error('Native collision at ' + x + ',' + y);
      ({ x, y } = next.position);
    }
  }
}
function workbench(s: Seat) {
  const w = dawnStarterWorkbenchOf(s.port);
  if (!w) throw new Error('Expected exact original economy port');
  return w;
}
function offer(port: R2DawnStarterWorkbenchPort) {
  const v = port.read();
  if (v.state !== 'ready') throw new Error('Expected a live on-site workbench and materials');
  return v.ticket;
}
const receiptCount = (db: SqlConnection) => db.get('SELECT count(*) AS n FROM main.r2_ft2_craft', [])?.n;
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
  hidden = false;
  disabled = false;
  textContent = '';
  readonly ownerDocument: Dom;
  readonly tag: string;
  constructor(doc: Dom, tag: string) { super(); this.ownerDocument = doc; this.tag = tag; }
  get isConnected(): boolean { return this === this.ownerDocument.body || this.parentNode?.isConnected === true; }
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
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}
function find(node: ElementDouble, match: (child: ElementDouble) => boolean): ElementDouble[] {
  return node.children.flatMap(child => [...(match(child) ? [child] : []), ...find(child, match)]);
}
const buttons = (h: ElementDouble) => find(h, x => x.tag === 'button');
const status = (h: ElementDouble) => find(h, x => x.attrs.get('role') === 'status')[0]!;
function host() {
  const doc = new Dom(), element = doc.createElement('div'), other = doc.createElement('aside');
  other.textContent = 'separately owned';
  element.append(other);
  doc.body.append(element);
  return { doc, element, other, asHtml: element as unknown as HTMLElement };
}
function panel(port: R2DawnStarterWorkbenchPort) {
  const h = host(), controls = mountR2DawnStarterWorkbenchControls(h.asHtml, port);
  return { ...h, controls, button: buttons(h.element)[0]! };
}
function gatherRoute(seat: Seat, choose: (kind: 'branch' | 'pebble') => void) {
  walk(seat.port, n.gate, [7, 12]); choose('branch');
  walk(seat.port, n.fountain, [11, 12]); choose('pebble');
  walk(seat.port, n.fountain, [10, 16], n.outer, [16, 17]); choose('branch');
  walk(seat.port, n.outer, [10, 16], n.fountain, [22, 12]); choose('pebble');
}
function gather(seat: Seat) {
  gatherRoute(seat, kind => {
    const view = seat.pickup.read();
    if (view.state !== 'ready') throw new Error('Expected real authored starter supplies');
    const pick = view.choices.find(c => c.kind === kind);
    if (!pick) throw new Error('Wrong site for this real body');
    eq(seat.pickup.activate(pick.ticket), 'picked');
  });
  walk(seat.port, [22, 5], n.workshop);
}
function visualAxe(port: Port) {
  const v = dawnStarterEconomyVisualOf(port)?.read();
  if (v?.status !== 'present') throw new Error('Expected original #808 visual port');
  return v.carried.firstAxe;
}

test('FND817-1 actual #814 clicks gather four own materials, followed by an on-site #502 button and genuine private #201 receipt', () => fixture((db, path) => {
  const [a, b] = install(db, path).seats, aBench = workbench(a);
  eq(dawnStarterWorkbenchOf({ ...a.port }), null);
  eq(dawnStarterWorkbenchOf(dawnStarterEconomyVisualOf(a.port)), null);
  eq(workbench(a) === aBench, true);
  eq(aBench === workbench(b), false);
  const forge = panel(aBench), h = host(), gatherUI = mountR2DawnStarterPickupControls(h.asHtml, a.pickup);
  try {
    eq(forge.controls.refresh(), 'out-of-reach');
    eq(forge.button.hidden, true);
    walk(b.port, n.gate, n.fountain, n.workshop);
    eq(workbench(b).read(), { state: 'missing-materials', missing: { wood: 2, stone: 2 } });
    let pickups = 0;
    gatherRoute(a, kind => {
      eq(gatherUI.refresh(), 'ready');
      const gatherButton = buttons(h.element).find(x => x.textContent === (kind === 'branch' ? '拾起干枝' : '拾起圆石'));
      if (!gatherButton) throw new Error('Native button not presented for this actual approach');
      gatherButton.click();
      if (++pickups === 1) {
        walk(a.port, n.fountain, n.workshop);
        eq(aBench.read(), { state: 'missing-materials', missing: { wood: 1, stone: 2 } });
        eq(forge.controls.refresh(), 'missing-materials');
        eq(status(forge.element).textContent, '还缺暖松木料 ×1、云母圆石 ×2。');
        eq(forge.button.hidden, true);
      }
    });
    eq(own(a.port).stock, { 101: 2, 106: 2, 201: 0 });
    eq(forge.controls.refresh(), 'out-of-reach'); // Carrying all materials is not being at the bench.
    walk(a.port, [22, 5], n.workshop);
    const checkpoint = writes(db);
    eq(forge.controls.refresh(), 'ready');
    eq(forge.button === buttons(forge.element)[0]!, true);
    eq([forge.button.tag, forge.button.type, forge.button.hidden, forge.button.style.minBlockSize], ['button', 'button', false, '44px']);
    eq(status(forge.element).textContent, '制作会用掉暖松木料 ×2、云母圆石 ×2。');
    eq(status(forge.element).attrs.get('aria-live'), 'polite');
    forge.button.focus();
    for (const kind of ['pointerdown', 'touchstart', 'keydown', 'keyup']) forge.button.dispatchEvent(new Event(kind));
    eq(writes(db), checkpoint);
    eq([visualAxe(a.port), visualAxe(b.port)], [false, false]);
    forge.button.click();
    eq([visualAxe(a.port), visualAxe(b.port)], [true, false]);
    eq(own(a.port).stock, { 101: 0, 106: 0, 201: 1 });
    eq(own(a.port).crafted, { station: 502, consumed: { 101: 2, 106: 2 }, itemId: 201, quantity: 1 });
    eq(own(b.port).stock, { 101: 0, 106: 0, 201: 0 });
    eq(receiptCount(db), 1);
    eq(forge.doc.activeElement === status(forge.element), true);
    eq([status(forge.element).textContent, forge.button.disabled], ['已制作暖松石刃斧。', true]);
    forge.button.dispatchEvent(new Event('click'));
    eq(receiptCount(db), 1);
    const ro = native(path, true);
    try {
      const [storedA, storedB] = reopenR2StarterForageLedger(ro, readConfig(path));
      const x = storedA.readOwn(), y = storedB.readOwn();
      if (x.status !== 'owned' || y.status !== 'owned') throw new Error('Expected independently reopened own receipts');
      eq([x.crafted, y.crafted], [own(a.port).crafted, null]);
    } finally { ro.close(); }
  } finally { forge.controls.dispose(); gatherUI.dispose(); }
  eq(forge.element.children[0] === forge.other, true);
  eq(own(a.port).stock[201], 1);
}));

test('FND817-2 copied, foreign and stale tickets never craft; real authority is rechecked after the holder walks away', () => fixture((db, path) => {
  const [a, b] = install(db, path).seats, ab = workbench(a), bb = workbench(b);
  gather(a); gather(b);
  const a0 = offer(ab), b0 = offer(bb);
  eq(Object.keys(a0), []);
  ok(Object.isFrozen(a0));
  eq(ab.activate({ ...a0 }), 'expired');
  eq(bb.activate(a0), 'expired');
  const a1 = offer(ab);
  eq(ab.activate(a0), 'expired');
  walk(a.port, n.fountain);
  eq(ab.activate(a1), 'not-available');
  eq(own(a.port).stock, { 101: 2, 106: 2, 201: 0 });
  eq(receiptCount(db), 0);
  eq(bb.activate(b0), 'made');
  eq(bb.activate(b0), 'expired');
  eq(own(b.port).stock, { 101: 0, 106: 0, 201: 1 });
  walk(a.port, n.workshop);
  const a2 = offer(ab);
  eq(a.port.craftOwn().status, 'crafted'); // Another genuine local caller, not this UI.
  eq(ab.activate(a2), 'already-made');
  eq(ab.read(), { state: 'made' });
  eq(receiptCount(db), 2);
}));

test('FND817-3 actual thrown craft write rolls back the original materials, detached/closed controls do not act', () => fixture((db, path) => {
  let fail = false;
  const guarded: SqlConnection = { ...db, run(sql, args) {
    const actual = db.run(sql, args);
    if (fail && sql.startsWith('INSERT INTO main.r2_ft2_craft')) {
      fail = false;
      throw new Error('PRIVATE_OFFLINE_FIXTURE');
    }
    return actual;
  } };
  const [a, b] = install(guarded, path).seats;
  gather(a); gather(b);
  const forge = panel(workbench(a));
  try {
    forge.element.remove();
    forge.button.click();
    eq(receiptCount(db), 0);
    forge.doc.body.append(forge.element);
    fail = true;
    forge.button.click();
    eq(status(forge.element).textContent, '本次制作未确认，请查看自己的材料和制作记录。');
    eq(own(a.port).stock, { 101: 2, 106: 2, 201: 0 });
    eq([receiptCount(db), visualAxe(a.port), forge.button.hidden], [0, false, false]);
    forge.button.click();
    eq([receiptCount(db), visualAxe(a.port)], [1, true]);
  } finally { forge.controls.dispose(); }
  const closing = panel(workbench(b));
  try {
    eq(closing.controls.refresh(), 'ready');
    eq(b.port.close(), true);
    closing.button.click();
    eq(closing.controls.refresh(), 'closed');
    eq(receiptCount(db), 1);
  } finally { closing.controls.dispose(); }
}));

report('WS-FND-817');

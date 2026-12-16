/** Signed props in CPU Three, real walked WorldSim and native SQLite beneath
 * a DOM/EventTarget double. No browser, GPU, handheld or transport claim. */
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { claimDawnStarterJourney } from '../shared/types/dawn_starter_journey_seat.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { reopenR2StarterForageLedger } from '../server/src/db/r2_first_tool_ledger.ts';
import { installDawnStarterJourneySeats } from '../server/src/sim/r2_dawn_starter_journey_port.ts';
import { DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';
import { bindR2DawnStarterPropArt } from '../client/src/three/r2_dawn_starter_prop_art.ts';
import { mountDawnStarterJourney } from '../client/src/three/r2_dawn_starter_journey_scene.ts';

type Cell = readonly [number, number];
type Point = { x: number; y: number; z: number };
type Node = { name: string; position: Point; visible: boolean; children: Node[]; add(child: Node): void };
const pkg: string = 'three';
const three: { Group: new () => Node; Sprite: new (...args: never[]) => Node } = await import(pkg);
const assets = new URL('../art/r2/source/environments/dawn-town/starter-economy/v1/', import.meta.url);
const manifest = readFileSync(new URL('r2-dawn-starter-economy-art-v1.json', assets));
const png = readFileSync(new URL('r2-dawn-starter-economy-alpha-v1.png', assets));

function needed<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error('Missing ' + what);
  return value;
}
function decode(bytes: Uint8Array) {
  const b = Buffer.from(bytes), width = b.readUInt32BE(16), height = b.readUInt32BE(20);
  eq([width, height, b[24], b[25], b[28]], [512, 512, 8, 6, 0]);
  const idat: Buffer[] = [];
  for (let at = 8; at + 12 <= b.length;) {
    const len = b.readUInt32BE(at), name = b.toString('ascii', at + 4, at + 8);
    if (at + 12 + len > b.length) throw new Error('Truncated fixture PNG');
    if (name === 'IEND') break;
    if (name === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  const stride = width * 4, exact = (stride + 1) * height, raw = inflateSync(Buffer.concat(idat), { maxOutputLength: exact });
  eq(raw.length, exact);
  const rgba = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const at = y * stride, line = at + y, filter = raw[line]!;
    ok(filter <= 4);
    for (let x = 0; x < stride; x++) {
      const i = at + x, a = x < 4 ? 0 : rgba[i - 4]!, b = y === 0 ? 0 : rgba[i - stride]!;
      const c = x < 4 || y === 0 ? 0 : rgba[i - stride - 4]!, base = a + b - c;
      const aa = Math.abs(base - a), bb = Math.abs(base - b), cc = Math.abs(base - c);
      const paeth = aa <= bb && aa <= cc ? a : bb <= cc ? b : c;
      rgba[i] = raw[line + 1 + x]! + (filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth);
    }
  }
  return { width, height, rgba };
}
const art = needed(await bindR2DawnStarterPropArt(manifest, png, decode), 'actual signed Dawn props');
const profile = 'r2-dawn-starter-detached-journey@1';
const actors = ['alder', 'birch'] as const;
const scope = {
  contentKey: 'storybook-r2-preview@1', mapVersion: DAWN_STARTER_ECONOMY_MAP, worldSaveId: 'starter-journey-822', saveEpoch: 'one',
} as const;
const reader = (path: string) => ({
  mode: 'read-first-tool-foraging@2' as const, exactDisposablePath: path, scope, authorizedActors: actors,
});
function native(path: string, readOnly = false) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: new (p: string, options: { readOnly: boolean }) => Native;
  };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
function fresh(db: SqlConnection, path: string) {
  return installDawnStarterJourneySeats('in-process-r2-dawn-starter-journey@1', {
    mode: 'in-process-r2-dawn-starter-economy@1',
    ledger: { ...reader(path), mode: 'fresh-first-tool-foraging@2' },
    potionProvisions: actors.map(actorId => ({ actorId, jam: 0, bottles: 0 })),
  }, db);
}
function fixture(run: (db: SqlConnection, path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-dawn-journey-822-')), path = join(dir, 'same-seat.sqlite');
  const db = native(path);
  try { run(db, path); } finally { db.close(); unlinkSync(path); rmdirSync(dir); }
}

class Doc extends EventTarget {
  readonly body = this.createElement('body');
  readonly defaultView = new EventTarget();
  activeElement: Elem | null = null;
  hidden = false;
  createElement(tag: string) { return new Elem(this, tag); }
}
class Elem extends EventTarget {
  readonly children: Elem[] = [];
  readonly attrs = new Map<string, string>();
  readonly style: Record<string, string> = {};
  private captured: number | null = null;
  parentNode: Elem | null = null;
  hidden = false;
  disabled = false;
  tabIndex = -1;
  type = '';
  textContent = '';
  readonly ownerDocument: Doc;
  readonly tag: string;
  constructor(doc: Doc, tag: string) { super(); this.ownerDocument = doc; this.tag = tag; }
  get isConnected(): boolean { return this === this.ownerDocument.body || this.parentNode?.isConnected === true; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  append(...children: Elem[]) {
    for (const c of children) { c.remove(); c.parentNode = this; this.children.push(c); }
  }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
  }
  focus() { if (this.isConnected) this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click', { cancelable: true })); }
  setPointerCapture(id: number) { this.captured = id; }
  hasPointerCapture(id: number) { return this.captured === id; }
  releasePointerCapture(id: number) { if (this.captured === id) this.captured = null; }
}
function find(node: Elem, fn: (child: Elem) => boolean): Elem[] {
  return node.children.flatMap(child => [...(fn(child) ? [child] : []), ...find(child, fn)]);
}
const scene = (root: Node) => needed(root.children.find(c => c.name === 'dawn-starter-economy-view'), 'actual scene');
const part = (root: Node, name: string) => needed(root.children.find(c => c.name === name), name);
const body = (root: Node) => part(scene(root), 'own-body');
const point = ({ x, y, z }: Point) => [x, y, z];
const hints = (root: Node) => scene(root).children.filter(n => n.name === 'own-unrecorded-source' && n.visible).length;
const button = (root: Elem, text: string) => needed(find(root, e => e.tag === 'button' && !e.hidden && !e.disabled && e.textContent === text)[0], text);
const shell = (root: Elem) => needed(find(root, e => e.attrs.get('aria-label') === '晨曦镇 · 做一把斧')[0], 'journey shell');
function key(e: Elem, type: 'keydown' | 'keyup', name: string) {
  e.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
    key: name, altKey: false, ctrlKey: false, metaKey: false, isComposing: false,
  }));
}
function pointer(e: Elem, type: string, x: number, id = 1) {
  e.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
    pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: 20,
  }));
}
function surface() {
  const doc = new Doc(), host = doc.createElement('div'), unrelated = doc.createElement('aside');
  const root = new three.Group(), otherGroup = new three.Group();
  host.append(unrelated); doc.body.append(host); root.add(otherGroup);
  return { doc, host, unrelated, root, otherGroup, asHtml: host as unknown as HTMLElement };
}
type Surface = ReturnType<typeof surface>;
function attach(s: Surface, seat: unknown) {
  return mountDawnStarterJourney({ profile, host: s.asHtml, root: s.root, three, art, seat });
}
type Control = ReturnType<typeof attach>;
function walk(s: Surface, ui: Control, ...cells: Cell[]) {
  const input = shell(s.host);
  for (const [x, y] of cells) {
    const tx = x + 0.5, ty = y + 0.5;
    for (let n = 650; n > 0; n--) {
      const p = body(s.root).position;
      if (p.x === tx && p.y === ty) break;
      const name = p.x === tx ? (p.y < ty ? 's' : 'w') : p.x < tx ? 'd' : 'a';
      key(input, 'keydown', name);
      try { eq(ui.step(), 'moved', 'Real keyboard walk from ' + point(p).join(',')); }
      finally { key(input, 'keyup', name); }
    }
    eq(point(body(s.root).position), [tx, ty, 0]);
  }
}
function rejects(fn: () => unknown, part: string) {
  let found = false;
  try { fn(); } catch (error) { found = error instanceof Error && error.message.includes(part); }
  ok(found, 'Expected ' + part);
}

test('FND822-1 one actual keyboard/touch scene walks, picks four supplies and forges, without consuming another seat’s source', () => fixture((db, path) => {
  const [a, b] = fresh(db, path), worldA = surface(), worldB = surface();
  eq(Object.keys(a.journey), ['profile']);
  const u = attach(worldA, a.journey), v = attach(worldB, b.journey);
  try {
    const aShell = shell(worldA.host), pad = needed(find(aShell, e => e.attrs.get('aria-hidden') === 'true')[0], 'native touch adapter');
    ok(part(scene(worldA.root), 'workbench') instanceof three.Sprite);
    ok(part(scene(worldA.root), 'branch') instanceof three.Sprite);
    const bStart = point(body(worldB.root).position);
    pointer(pad, 'pointerdown', 20);
    pointer(pad, 'pointermove', 160, 9); // not the captured touch
    eq(u.step(), 'idle');
    pointer(pad, 'pointermove', 160);
    eq(u.step(), 'moved');
    eq(point(body(worldA.root).position), [4.75, 12.5, 0]);
    pointer(pad, 'pointercancel', 160);
    eq([pad.hasPointerCapture(1), u.step()], [false, 'idle']);

    walk(worldA, u, n.gate, [7, 12]);
    const branch = button(worldA.host, '拾起干枝');
    eq(hints(worldA.root), 1);
    branch.click();
    eq(hints(worldA.root), 0);
    walk(worldA, u, n.fountain, [11, 12]); button(worldA.host, '拾起圆石').click();
    walk(worldA, u, n.fountain, [10, 16], n.outer, [16, 17]); button(worldA.host, '拾起干枝').click();
    walk(worldA, u, n.outer, [10, 16], n.fountain, [22, 12]); button(worldA.host, '拾起圆石').click();
    eq(find(worldA.host, e => e.tag === 'button' && e.textContent === '制作暖松石刃斧')[0]?.hidden, true);
    walk(worldA, u, [22, 5], n.workshop);
    eq(part(body(worldA.root), 'own-first-axe').visible, false);
    button(worldA.host, '制作暖松石刃斧').click();
    eq(part(body(worldA.root), 'own-first-axe').visible, true);
    ok(find(worldA.host, e => e.textContent === '已制作暖松石刃斧。').length === 1);
    eq(point(body(worldB.root).position), bStart);
    eq(part(body(worldB.root), 'own-first-axe').visible, false);
    walk(worldB, v, n.gate, [7, 12]);
    eq(hints(worldB.root), 1);
    button(worldB.host, '拾起干枝').click();

    const bShell = shell(worldB.host);
    key(bShell, 'keydown', 'w');
    let blocked = false;
    for (let i = 0; i < 20 && !blocked; i++) {
      const before = body(worldB.root).position.y;
      blocked = v.step() === 'blocked';
      if (blocked) {
        const corrected = body(worldB.root).position.y;
        ok(corrected > 11 && corrected < before && before - corrected <= 0.25,
          'a real partial slide must render the engine correction without entering the wall');
      }
    }
    ok(blocked, 'authored wall is a native collision, not a render prediction');
    const atWall = point(body(worldB.root).position);
    bShell.dispatchEvent(new Event('blur'));
    eq(v.step(), 'idle');
    eq(point(body(worldB.root).position), atWall);

    const reopened = native(path, true);
    try {
      const [first, second] = reopenR2StarterForageLedger(reopened, reader(path)).map(x => x.readOwn());
      if (first.status !== 'owned' || second.status !== 'owned') throw new Error('Expected actual private receipts after reopen');
      eq(first.stock, { 101: 0, 106: 0, 201: 1 });
      eq(first.crafted, { station: 502, consumed: { 101: 2, 106: 2 }, itemId: 201, quantity: 1 });
      eq(second.stock, { 101: 1, 106: 0, 201: 0 });
      eq(second.crafted, null);
    } finally { reopened.close(); }
  } finally { u.dispose(); v.dispose(); }
  eq(worldA.root.children[0] === worldA.otherGroup, true);
  eq(worldA.host.children[0] === worldA.unrelated, true);
  eq(worldA.root.children.length, 1);
  eq(worldB.root.children.length, 1);
}));

test('FND822-2 forged refs and double mounts fail; detached, released or closed input never controls the remounted seat', () => fixture((db, path) => {
  const [a] = fresh(db, path), first = surface(), other = surface();
  rejects(() => attach(first, { ...a.journey }), 'reference');
  eq(first.host.children.length, 1);
  const old = needed(claimDawnStarterJourney(a.journey), 'original lease');
  eq(claimDawnStarterJourney(a.journey), null);
  old.release();
  eq(old.move(0.25, 0), 'closed');
  eq(old.pickup.read(), { state: 'closed' });
  eq(old.workbench.activate({}), 'expired');
  rejects(() => mountDawnStarterJourney({
    profile, host: first.asHtml, three, root: first.root, art: { profile: art.profile }, seat: a.journey,
  }), 'Reviewed');
  eq(first.host.children.length, 1);

  const one = attach(first, a.journey);
  try {
    rejects(() => attach(other, a.journey), 'reference');
    walk(first, one, n.gate, [7, 12]);
    const held = button(first.host, '拾起干枝');
    first.host.remove();
    held.click();
    eq(one.step(), 'unavailable');
    eq(body(first.root).visible, false);
    eq(db.get('SELECT count(*) AS n FROM main.r2_ft2_source', [])?.n, 0);
    first.doc.body.append(first.host);
    eq(one.refresh(), 'present');
    held.click();
    eq(db.get('SELECT count(*) AS n FROM main.r2_ft2_source', [])?.n, 0);
  } finally { one.dispose(); }
  const two = attach(other, a.journey);
  try {
    eq(one.step(), 'closed');
    eq(point(body(other.root).position), [7.5, 12.5, 0]); // UI release did not recreate the original body.
    const held = button(other.host, '拾起干枝');
    eq(a.close(), true);
    held.click();
    eq(two.step(), 'closed');
    eq(body(other.root).visible, false);
    eq(db.get('SELECT count(*) AS n FROM main.r2_ft2_source', [])?.n, 0);
  } finally { two.dispose(); }
  rejects(() => attach(first, a.journey), 'reference'); // Only trusted close retires the reference.
}));

report('WS-FND-822');

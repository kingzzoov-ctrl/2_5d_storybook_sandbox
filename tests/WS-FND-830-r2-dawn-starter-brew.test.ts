/** Same-body #505 brew. Real WorldSim, temporary ledger, signed CPU Three art
 * and DOM/EventTarget double; no browser, phone or long-term potion storage. */
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { secondsToTicks } from '../shared/types/physics.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { installDawnStarterJourneySeats } from '../server/src/sim/r2_dawn_starter_journey_port.ts';
import { dawnStarterBrewOf, dawnStarterEconomyVisualOf, installDawnStarterEconomy } from '../server/src/sim/r2_dawn_starter_foraging.ts';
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
function native(path: string, readOnly = false) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: new (p: string, options: { readOnly: boolean }) => Native;
  };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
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
const button = (root: Elem, text: string) => needed(find(root, e => e.tag === 'button' && !e.hidden && !e.disabled && e.textContent === text)[0], text);
const shell = (root: Elem) => needed(find(root, e => e.attrs.get('aria-label') === '晨曦镇 · 做一把斧')[0], 'journey shell');
function key(e: Elem, type: 'keydown' | 'keyup', name: string) {
  e.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
    key: name, altKey: false, ctrlKey: false, metaKey: false, isComposing: false,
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

const actors = ['alder', 'birch'] as const;
const scope = { contentKey:'storybook-r2-preview@1', mapVersion:DAWN_STARTER_ECONOMY_MAP,
  worldSaveId:'starter-brew-830', saveEpoch:'one' } as const;

function options(path: string, jamForBirch = 0) {
  return {
    mode:'in-process-r2-dawn-starter-economy@1' as const,
    ledger:{ mode:'fresh-first-tool-foraging@2' as const, exactDisposablePath:path, scope, authorizedActors:actors },
    potionProvisions:[{ actorId:'alder', jam:4, bottles:4 }, { actorId:'birch', jam:jamForBirch, bottles:1 }],
  };
}
const label = '酿制甜莓瞬回生命药水';
const nearVat = [12, 5] as const;
const atVat = [n.gate, n.fountain, n.workshop, nearVat] as const;
const brewed = (s: Surface) => part(body(s.root), 'own-berry-potion').visible;
const hasBrewButton = (s: Surface) => find(s.host, e => e.tag === 'button' && e.textContent === label && !e.hidden && !e.disabled).length === 1;
function line(s: Surface) {
  const pane = needed(find(s.host, e => e.attrs.get('aria-label') === '甜莓药缸')[0], 'brew pane');
  return needed(find(pane, e => e.attrs.get('role') === 'status')[0], 'brew status').textContent;
}
type EconomyPort = ReturnType<typeof installDawnStarterEconomy>['seats'][number]['port'];
function nativeView(p: EconomyPort) {
  const view = p.view();
  if (view.status !== 'view') throw new Error('Expected existing actual Dawn body');
  return view;
}
function nativeWalk(p: EconomyPort, ...cells: Cell[]) {
  let { x, y } = nativeView(p).position;
  for (const [cx, cy] of cells) {
    const tx = cx + 0.5, ty = cy + 0.5;
    for (let steps = 560; x !== tx || y !== ty;) {
      if (--steps === 0) throw new Error('Unreachable actual Dawn route');
      const dx = Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const step = p.move(dx, dy);
      if (step.status !== 'moved' || !step.position) throw new Error('Native collision at ' + x + ',' + y);
      ({ x, y } = step.position);
    }
  }
}
function offer(p: EconomyPort) {
  const brew = needed(dawnStarterBrewOf(p), 'exact same-body brew'), view = brew.read();
  if (view.state !== 'ready') throw new Error('Expected physically qualified local brew');
  return { brew, ticket: view.ticket };
}
const writes = (db: SqlConnection) => db.get('SELECT total_changes() AS n', [])?.n;

test('FND830-1 one authored #822 scene walks to the real private vat; only explicit clicks brew and show its own potion', () => fixture((db, path) => {
  const [a, b] = installDawnStarterJourneySeats('in-process-r2-dawn-starter-journey@1', options(path), db);
  const aWorld = surface(), bWorld = surface(), aUI = attach(aWorld, a.journey), bUI = attach(bWorld, b.journey);
  try {
    const before = writes(db);
    eq(line(aWorld), '走到甜莓药缸旁才能酿制。');
    eq(hasBrewButton(aWorld), false);
    eq([brewed(aWorld), brewed(bWorld)], [false, false]);
    walk(aWorld, aUI, ...atVat);
    walk(bWorld, bUI, ...atVat);
    ok(part(scene(aWorld.root), 'potion-vat') instanceof three.Sprite);
    eq(line(bWorld), '还缺甜莓浓缩果酱。');
    eq(hasBrewButton(bWorld), false);
    const click = button(aWorld.host, label);
    eq([click.tag, click.type, click.style.minBlockSize], ['button', 'button', '44px']);
    eq(line(aWorld), '需甜莓浓缩果酱 ×1、陶瓷空药水瓶 ×1。');
    for (const type of ['pointerdown','touchstart','keydown','keyup']) click.dispatchEvent(new Event(type));
    eq([brewed(aWorld), brewed(bWorld)], [false, false]);
    click.focus();
    click.click();
    eq([brewed(aWorld), brewed(bWorld)], [true, false]);
    eq(line(aWorld), '已酿成甜莓瞬回生命药水。');
    eq(line(bWorld), '还缺甜莓浓缩果酱。');
    click.click(); click.click();
    eq(line(aWorld), '已酿成甜莓瞬回生命药水。');
    eq(hasBrewButton(aWorld), false);
    eq(aUI.refresh(), 'present');
    eq(line(aWorld), '这次行程的药水袋已满。');
    click.dispatchEvent(new Event('click'));
    eq(writes(db), before); // Potions never use the SQLite first-tool ledger.
    eq(a.close(), true);
    eq(aUI.step(), 'closed');
    eq(body(aWorld.root).visible, false);
    eq(hasBrewButton(aWorld), false);
    eq(brewed(bWorld), false);
  } finally { aUI.dispose(); bUI.dispose(); }
}));

test('FND830-2 exact tickets stay private, go stale, and recheck real vat reach before changing the original own recipe stock', () => fixture((db, path) => {
  const [a, b] = installDawnStarterEconomy(options(path, 1), db).seats.map(s => s.port);
  eq(dawnStarterBrewOf({ ...a }), null);
  eq(dawnStarterBrewOf(dawnStarterEconomyVisualOf(a)), null);
  nativeWalk(a, ...atVat);
  nativeWalk(b, ...atVat);
  const x = offer(a), y = offer(b);
  eq(Object.keys(x.ticket), []);
  eq(x.brew.activate({ ...x.ticket }), 'expired');
  eq(y.brew.activate(x.ticket), 'expired');
  const newer = offer(a);
  eq(x.brew.activate(x.ticket), 'expired');
  nativeWalk(a, n.workshop, n.fountain);
  eq(newer.brew.activate(newer.ticket), 'not-available');
  eq(nativeView(a).potionStock, { 164:4, 165:4, 732:0 });
  eq(y.brew.activate(y.ticket), 'brewed');
  eq(y.brew.activate(y.ticket), 'expired');
  eq(nativeView(b).potionStock, { 164:0, 165:0, 732:1 });
  nativeWalk(a, n.workshop, nearVat);
  const actual = offer(a);
  eq(actual.brew.activate(actual.ticket), 'brewed');
  eq(nativeView(a).potionStock, { 164:3, 165:3, 732:1 });
  eq(nativeView(a).health, { hp:100, maxHp:100, downed:false });
  const after = offer(a);
  eq(a.close(), true);
  eq(after.brew.activate(after.ticket), 'not-available');
  eq(after.brew.read(), { state:'closed' });
}));

test('FND830-3 an original ready offer never brews after its real body is downed', () => fixture((db, path) => {
  const game = installDawnStarterEconomy(options(path, 1), db);
  const [a, b] = game.seats.map(s => s.port);
  nativeWalk(a, ...atVat);
  const formerly = offer(a), baseline = nativeView(a).potionStock;
  // Existing trusted fixture exercise only: not an exposed journey control.
  nativeWalk(a, n.workshop, n.fountain, [10, 16], n.outer, [16, 17]);
  eq(a.choosePractice(true).status, 'practice-opted-in');
  for (let i = 0; i < 3; i++) {
    eq(a.tryPracticeOwn().status, 'practice-hit-own');
    if (i < 2) eq(game.advanceOwnFixture(secondsToTicks(0.5)).status, 'advanced-fixture');
  }
  eq(nativeView(a).health.downed, true);
  eq(formerly.brew.activate(formerly.ticket), 'not-available');
  eq(formerly.brew.read(), { state:'downed' });
  eq(nativeView(a).potionStock, baseline);
  eq(nativeView(b).potionStock, { 164:1, 165:1, 732:0 });
}));

report('WS-FND-830');

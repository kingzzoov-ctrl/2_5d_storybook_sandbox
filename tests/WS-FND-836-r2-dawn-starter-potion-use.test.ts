/** Same legitimate seat; authored fixture, native HP/frame, disposable SQLite
 * and signed Three/DOM engineering doubles. No browser or actual medication. */
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { claimDawnStarterJourney, type DawnStarterTrainingPort, type DawnTrainingAction } from '../shared/types/dawn_starter_journey_seat.ts';
import { secondsToTicks } from '../shared/types/physics.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { installDawnStarterJourneySeats, installDawnStarterTrainingSeats } from '../server/src/sim/r2_dawn_starter_journey_port.ts';
import { CONSUMABLE_BY_ID } from '../server/src/combat/weapons.ts';
import { DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';
import { bindR2DawnStarterPropArt } from '../client/src/three/r2_dawn_starter_prop_art.ts';
import { mountDawnStarterJourney } from '../client/src/three/r2_dawn_starter_journey_scene.ts';

type Cell = readonly [number, number];
type Point = { x: number; y: number; z: number };
type Node = { name: string; position: Point; scale: Point; visible: boolean; children: Node[]; add(child: Node): void };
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
  const dir = mkdtempSync(join(tmpdir(), 'r2-dawn-potion-use-836-')), path = join(dir, 'same-seat.sqlite');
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
const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: DAWN_STARTER_ECONOMY_MAP,
  worldSaveId: 'starter-training-836', saveEpoch: 'one' } as const;
function options(path: string) {
  return {
    mode: 'in-process-r2-dawn-starter-economy@1' as const,
    ledger: { mode: 'fresh-first-tool-foraging@2' as const, exactDisposablePath: path, scope, authorizedActors: actors },
    potionProvisions: [{ actorId: 'alder', jam: 2, bottles: 2 }, { actorId: 'birch', jam: 1, bottles: 1 }],
  };
}
const train = (path: string, db: SqlConnection) =>
  installDawnStarterTrainingSeats('in-process-r2-dawn-starter-training@1', options(path), db);
const vat = [12, 5] as const;
const shoulder = [16, 17] as const;
const toVat = [n.gate, n.fountain, n.workshop, vat] as const;
const toPost = [n.gate, n.fountain, [10, 16], n.outer, shoulder] as const;
const vatToPost = [n.workshop, n.fountain, [10, 16], n.outer, shoulder] as const;
const joinLabel = '同意软垫桩练习', hitLabel = '试一次软垫桩', leaveLabel = '退出软垫桩练习';
const drinkLabel = '饮用甜莓瞬回生命药水', brewLabel = '酿制甜莓瞬回生命药水';
const duration = secondsToTicks(needed(CONSUMABLE_BY_ID.get(732), 'authored potion effect').cooldownSec);
const pane = (s: Surface) => needed(find(s.host, el => el.attrs.get('aria-label') === '软垫桩与本场药水')[0], 'training pane');
const visibleButton = (s: Surface, text: string) => find(s.host, e => e.tag === 'button' && e.textContent === text && !e.hidden && !e.disabled).length === 1;
const phrase = (s: Surface, text: string) => find(pane(s), el => el.textContent === text).length === 1;
const writes = (db: SqlConnection) => db.get('SELECT total_changes() AS count', [])?.count;
const bar = (s: Surface) => part(body(s.root), 'own-health');
const hasPotion = (s: Surface) => part(body(s.root), 'own-berry-potion').visible;
const ratio = (node: Node) => node.scale.x;
function tin(p: DawnStarterTrainingPort) {
  const view = p.read();
  if (view.state !== 'present') throw new Error('Expected live training view');
  return view;
}
function offer(p: DawnStarterTrainingPort, action: DawnTrainingAction) {
  return needed(tin(p).choices.find(choice => choice.action === action), 'offer: ' + action).ticket;
}

test('FND836-1 real own walk, explicit native brew, opt-in and hit; exact simulation cooldown and an explicit heal only affect that seat', () => fixture((db, path) => {
  const game = train(path, db), [a, b] = game.seats;
  eq(Object.keys(game), ['seats', 'advanceFrames']);
  const x = surface(), y = surface(), xUI = attach(x, a.journey), yUI = attach(y, b.journey);
  try {
    const before = writes(db);
    ok(phrase(x, '角色生命：100/100'));
    ok(phrase(x, '走到软垫桩旁才能选择或进行练习。'));
    eq([joinLabel, hitLabel, leaveLabel, drinkLabel].some(k => visibleButton(x, k)), false);
    eq(game.advanceFrames(0), { status: 'denied', reason: 'invalid-fixture-frames' });
    eq(Reflect.apply(game.advanceFrames, game, [1, b.journey]), { status: 'denied', reason: 'invalid-fixture-frames' });
    ok(!Object.hasOwn(xUI, 'advanceFrames') && !Object.hasOwn(a.journey, 'advanceFrames'));

    walk(x, xUI, ...toVat);
    button(x.host, brewLabel).click();
    button(x.host, brewLabel).click();
    walk(y, yUI, ...toVat);
    button(y.host, brewLabel).click(); // Both bodies really hold this item class.
    const bFoot = point(body(y.root).position);
    eq([hasPotion(x), hasPotion(y)], [true, true]);
    ok(phrase(x, '角色生命已满，不会消耗药水。'));
    eq(visibleButton(x, drinkLabel), false);
    walk(x, xUI, ...vatToPost);
    ok(part(scene(x.root), 'practice-post') instanceof three.Sprite);
    const consent = button(x.host, joinLabel);
    eq([consent.type, consent.style.minBlockSize], ['button', '44px']);
    for (const name of ['pointerdown', 'pointerup', 'touchstart', 'keydown', 'keyup']) consent.dispatchEvent(new Event(name));
    ok(visibleButton(x, joinLabel) && !visibleButton(x, hitLabel));
    consent.focus(); consent.click();
    const feedback = needed(find(pane(x), el => el.attrs.get('role') === 'status')[0], 'live action feedback');
    eq(x.doc.activeElement, feedback);
    ok(phrase(x, '已同意练习。角色尚未试练。'));
    eq(ratio(bar(x)), 1);
    button(x.host, hitLabel).click();
    ok(phrase(x, '角色生命：65/100'));
    eq(ratio(bar(x)), 0.65);
    eq(visibleButton(x, hitLabel), false);
    ok(visibleButton(x, leaveLabel));
    button(x.host, drinkLabel).click();
    ok(phrase(x, '已饮用本场药水，并恢复角色生命。'));
    ok(phrase(x, '角色生命：100/100'));
    eq([ratio(bar(x)), hasPotion(x)], [1, true]); // One of the two native doses remains.

    eq(game.advanceFrames(duration - 1), { status: 'advanced-fixture', frame: duration - 1 });
    eq(xUI.refresh(), 'present');
    button(x.host, hitLabel).click();
    ok(phrase(x, '药水还需等待 1 个模拟帧。'));
    eq([ratio(bar(x)), hasPotion(x), visibleButton(x, drinkLabel)], [0.65, true, false]);
    // Rendering and movement input have no authority over the shared fixture frame.
    eq(xUI.step(), 'idle');
    xUI.refresh(); xUI.refresh();
    ok(phrase(x, '药水还需等待 1 个模拟帧。'));
    eq(game.advanceFrames(1), { status: 'advanced-fixture', frame: duration });
    eq(xUI.refresh(), 'present');
    eq([ratio(bar(x)), hasPotion(x), visibleButton(x, drinkLabel)], [0.65, true, true]);
    button(x.host, drinkLabel).click();
    eq([ratio(bar(x)), hasPotion(x), visibleButton(x, drinkLabel)], [1, false, false]);
    ok(phrase(x, '本场没有可饮用的甜莓药水。'));
    yUI.refresh();
    eq([ratio(bar(y)), hasPotion(y), point(body(y.root).position)], [1, true, bFoot]);
    ok(phrase(y, '角色生命已满，不会消耗药水。'));
    eq(writes(db), before); // Does not debit or record the persistent first-tool ledger.
  } finally { xUI.dispose(); yUI.dispose(); a.close(); b.close(); }
}));

test('FND836-2 stale, copied and other-seat offers or a detached old lease never authorize practice; current real location and consent are rechecked', () => fixture((db, path) => {
  const game = train(path, db), [a, b] = game.seats;
  eq(claimDawnStarterJourney({ ...a.journey }), null);
  for (const seat of [a, b]) {
    const s = surface(), ui = attach(s, seat.journey);
    try { walk(s, ui, ...toPost); } finally { ui.dispose(); }
  }
  const original = needed(claimDawnStarterJourney(a.journey), 'original lease A');
  const other = needed(claimDawnStarterJourney(b.journey), 'original lease B');
  const aPort = needed(original.training, 'A training port'), bPort = needed(other.training, 'B training port');
  const aOffer = offer(aPort, 'join'), bOffer = offer(bPort, 'join');
  eq([Object.keys(aOffer), aPort.activate({ ...aOffer }), bPort.activate(aOffer)], [[], 'expired', 'expired']);
  eq(Reflect.apply(aPort.activate, aPort, [aOffer, bOffer]), 'expired');
  const laterA = offer(aPort, 'join');
  eq(aPort.activate(aOffer), 'expired');
  original.release();
  eq(aPort.read(), { state: 'closed' });
  const current = needed(claimDawnStarterJourney(a.journey), 'fresh lease A');
  const currentPort = needed(current.training, 'fresh training port');
  eq(currentPort.activate(laterA), 'expired'); // Before its first read, not only after new offers.
  eq(aPort.activate(laterA), 'expired');
  const join = offer(currentPort, 'join');
  eq(currentPort.activate(join), 'joined');
  eq(currentPort.activate(join), 'expired');
  const previousSpot = offer(currentPort, 'practice');
  for (let i = 0; i < 4; i++) eq(current.move(0, -.25), 'moved');
  for (let i = 0; i < 12; i++) eq(current.move(-.25, 0), 'moved');
  eq(currentPort.activate(previousSpot), 'not-available');
  eq(tin(currentPort).health, { hp: 100, maxHp: 100 });
  eq(tin(currentPort).practice, 'out-of-reach');
  for (let i = 0; i < 12; i++) eq(current.move(.25, 0), 'moved');
  for (let i = 0; i < 4; i++) eq(current.move(0, .25), 'moved');
  eq(currentPort.activate(offer(currentPort, 'leave')), 'left');
  eq(tin(currentPort).choices.map(c => c.action), ['join']);
  eq(bPort.activate(bOffer), 'joined'); // B has an independent, still unspent choice.
  const bHit = offer(bPort, 'practice');
  eq(a.close(), true);
  eq(a.close(), false);
  eq(currentPort.read(), { state: 'closed' });
  eq(game.advanceFrames(1), { status: 'advanced-fixture', frame: 1 });
  eq(tin(bPort).health, { hp: 100, maxHp: 100 });
  eq(b.close(), true);
  eq(bPort.activate(bHit), 'expired');
  eq(game.advanceFrames(1), { status: 'denied', reason: 'fixture-closed' });
}));

test('FND836-3 downed avoids drink or action even with a potion; removed native button/host cannot train while off DOM', () => fixture((db, path) => {
  const game = train(path, db), [a, b] = game.seats;
  const s = surface(), ui = attach(s, a.journey), before = writes(db);
  try {
    walk(s, ui, ...toVat);
    button(s.host, brewLabel).click();
    walk(s, ui, ...vatToPost);
    const consent = button(s.host, joinLabel);
    s.host.remove();
    consent.dispatchEvent(new Event('click'));
    s.doc.body.append(s.host);
    ui.refresh();
    ok(visibleButton(s, joinLabel) && !visibleButton(s, hitLabel));
    eq(ratio(bar(s)), 1);
    consent.click();
    for (let hit = 0; hit < 3; hit++) {
      button(s.host, hitLabel).click();
      if (hit < 2) {
        eq(game.advanceFrames(secondsToTicks(0.5)).status, 'advanced-fixture');
        ui.refresh();
      }
    }
    eq([ratio(bar(s)), hasPotion(s), visibleButton(s, drinkLabel)], [0, true, false]);
    ok(phrase(s, '角色已倒地，不能饮用药水。'));
    ok(phrase(s, '角色生命：0/100'));
    ui.dispose();
    consent.dispatchEvent(new Event('click'));
    eq(s.host.children, [s.unrelated]);
    eq(s.root.children, [s.otherGroup]);
    eq(writes(db), before);
  } finally { ui.dispose(); a.close(); b.close(); }
}));

test('FND836-4 original journey keeps the former ref, grant/UI and return shape with only the already approved brew', () => fixture((db, path) => {
  const seats = installDawnStarterJourneySeats('in-process-r2-dawn-starter-journey@1', options(path), db);
  ok(Array.isArray(seats) && Object.isFrozen(seats));
  ok(!Object.hasOwn(seats, 'advanceFrames'));
  const [a, b] = seats;
  try {
    eq(Object.keys(a), ['actorId', 'journey', 'close']);
    eq(Object.keys(a.journey), ['profile']);
    const lease = needed(claimDawnStarterJourney(a.journey), 'ordinary lease');
    eq(Object.keys(lease), ['current', 'visual', 'pickup', 'workbench', 'brew', 'move', 'release']);
    lease.release();
    const s = surface(), ui = attach(s, a.journey);
    try {
      eq(find(s.host, el => el.attrs.get('aria-label') === '软垫桩与本场药水').length, 0);
      walk(s, ui, ...toVat);
      button(s.host, brewLabel).click();
      eq(hasPotion(s), true);
      eq(visibleButton(s, drinkLabel), false);
    } finally { ui.dispose(); }
  } finally { a.close(); b.close(); }
}));

report('WS-FND-836');

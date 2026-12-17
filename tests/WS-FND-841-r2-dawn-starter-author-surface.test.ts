/** One actual, explicitly started Dawn author scene. Native WorldSim and
 * SQLite, real signed Three art; DOM/animation double, no device or browser. */
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { claimDawnStarterJourney, type DawnStarterJourneyRef } from '../shared/types/dawn_starter_journey_seat.ts';
import { TICK_MS } from '../shared/types/physics.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { installDawnStarterTrainingSeats } from '../server/src/sim/r2_dawn_starter_journey_port.ts';
import { reopenR2StarterForageLedger } from '../server/src/db/r2_first_tool_ledger.ts';
import { DAWN_TOWN_NODES as n } from '../server/src/world/chapters/dawn_town_scene.ts';
import { DAWN_STARTER_ECONOMY_MAP } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';
import { bindR2DawnStarterPropArt } from '../client/src/three/r2_dawn_starter_prop_art.ts';
import { mountDawnStarterAuthorSurface } from '../client/src/three/r2_dawn_starter_author_surface.ts';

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
const profile = 'r2-dawn-starter-author-surface@1';
function native(path: string, readOnly = false) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: new (p: string, options: { readOnly: boolean }) => Native;
  };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
function fixture(run: (db: SqlConnection, path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-dawn-author-841-')), path = join(dir, 'same-seat.sqlite');
  const db = native(path);
  try { run(db, path); } finally { db.close(); unlinkSync(path); rmdirSync(dir); }
}

class Frames extends EventTarget {
  private serial = 0;
  private now = 0;
  readonly pending = new Map<number, FrameRequestCallback>();
  readonly canceled: number[] = [];
  rejectNext = false;
  requestAnimationFrame(cb: FrameRequestCallback) {
    if (this.rejectNext) { this.rejectNext = false; throw new Error('Injected local scheduling failure'); }
    const id = this.serial++;
    this.pending.set(id, cb);
    return id;
  }
  cancelAnimationFrame(id: number) { this.canceled.push(id); this.pending.delete(id); }
  raw() { return needed([...this.pending.values()][0], 'scheduled author callback'); }
  draw(delta = TICK_MS + 1) {
    const [id, fn] = needed([...this.pending][0], 'next author callback');
    this.pending.delete(id);
    fn(this.now += delta);
    return fn;
  }
}
class Doc extends EventTarget {
  readonly body = this.createElement('body');
  readonly defaultView = new Frames();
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
  get firstElementChild(): Elem | null { return this.children[0] ?? null; }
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
const actors = ['alder', 'birch'] as const;
const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: DAWN_STARTER_ECONOMY_MAP,
  worldSaveId: 'dawn-author-841', saveEpoch: 'one' } as const;
const reader = (path: string) => ({
  mode: 'read-first-tool-foraging@2' as const, exactDisposablePath: path, scope, authorizedActors: actors,
});
const gameFor = (path: string, db: SqlConnection) => installDawnStarterTrainingSeats('in-process-r2-dawn-starter-training@1', {
  mode: 'in-process-r2-dawn-starter-economy@1',
  ledger: { ...reader(path), mode: 'fresh-first-tool-foraging@2' },
  potionProvisions: actors.map(actorId => ({ actorId, jam: 1, bottles: 1 })),
}, db);
const startLabel = '开始本地演练', leaveLabel = '退出本地演练', title = '晨曦镇 · 本地工程演练';
const hasScene = (s: Surface) => s.root.children.some(c => c.name === 'dawn-starter-economy-view');
const outer = (s: Surface) => needed(find(s.host, e => e.attrs.get('aria-label') === title)[0], 'author shell');
const status = (s: Surface) => needed(outer(s).children.find(e => e.attrs.get('role') === 'status'), 'outer status').textContent;
const axe = (s: Surface) => part(body(s.root), 'own-first-axe').visible;
const setupOptions = (s: Surface, seat: DawnStarterJourneyRef) => ({ profile, host: s.asHtml, root: s.root, three, art, seat } as const);
const attach = (s: Surface, seat: DawnStarterJourneyRef) => mountDawnStarterAuthorSurface(setupOptions(s, seat));

function pointer(e: Elem, type: string, x: number, id = 1) {
  e.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
    pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: 20,
  }));
}
function walk(s: Surface, ...cells: Cell[]) {
  const input = shell(s.host);
  for (const [x, y] of cells) {
    const tx = x + .5, ty = y + .5;
    for (let i = 0; i < 520; i++) {
      const p = body(s.root).position;
      if (p.x === tx && p.y === ty) break;
      const direction = p.x === tx ? (p.y < ty ? 's' : 'w') : p.x < tx ? 'd' : 'a';
      key(input, 'keydown', direction);
      try { s.doc.defaultView.draw(); }
      finally { key(input, 'keyup', direction); }
    }
    eq(point(body(s.root).position), [tx, ty, 0]);
  }
}
function rejects(f: () => unknown) {
  let rejected = false;
  try { f(); } catch { rejected = true; }
  ok(rejected, 'Expected author surface preflight to reject');
}

test('FND841-1 explicit author start drives the genuine own body from touch and keys through actual first-axe inputs; exiting preserves that seat', () => fixture((db, path) => {
  const game = gameFor(path, db), [a, b] = game.seats;
  const x = surface(), y = surface(), ux = attach(x, a.journey), uy = attach(y, b.journey);
  try {
    const start = button(x.host, startLabel), clock = x.doc.defaultView;
    eq([start.type, start.style.minBlockSize], ['button', '44px']);
    eq([hasScene(x), hasScene(y), clock.pending.size, ux.refresh()], [false, false, 0, 'stopped']);
    eq(status(x), '尚未开始本地演练。');
    const stillFree = needed(claimDawnStarterJourney(a.journey), 'idle surface has not claimed A');
    stillFree.release();
    pointer(start, 'pointerdown', 20);
    start.dispatchEvent(new Event('keydown'));
    eq([hasScene(x), clock.pending.size], [false, 0]);
    start.click();
    button(y.host, startLabel).click();
    eq([hasScene(x), hasScene(y), clock.pending.size, ux.refresh()], [true, true, 1, 'running']);
    const kid = shell(x.host), pad = needed(find(kid, e => e.attrs.get('aria-hidden') === 'true')[0], 'actual existing pointer capture adapter');
    eq(x.doc.activeElement, kid);
    ok(part(scene(x.root), 'workbench') instanceof three.Sprite);
    ok(find(kid, e => e.attrs.get('aria-label') === '软垫桩与本场药水').length === 1);
    const bStart = point(body(y.root).position);

    clock.draw(); // Establishes the UI cadence baseline, not an engine frame.
    pointer(pad, 'pointerdown', 20);
    pointer(pad, 'pointermove', 160, 9);
    clock.draw();
    eq(point(body(x.root).position), [4.5, 12.5, 0]); // Only the captured touch counts.
    pointer(pad, 'pointermove', 160);
    clock.draw(40_000); // A stalled page grants one step only, never catch-up.
    eq(point(body(x.root).position), [4.75, 12.5, 0]);
    clock.draw(1);
    eq(point(body(x.root).position), [4.75, 12.5, 0]);
    pointer(pad, 'pointercancel', 160);
    clock.draw();
    eq([pad.hasPointerCapture(1), ...point(body(x.root).position)], [false, 4.75, 12.5, 0]);

    walk(x, n.gate, [7, 12]); button(x.host, '拾起干枝').click();
    walk(x, n.fountain, [11, 12]); button(x.host, '拾起圆石').click();
    walk(x, n.fountain, [10, 16], n.outer, [16, 17]); button(x.host, '拾起干枝').click();
    walk(x, n.outer, [10, 16], n.fountain, [22, 12]); button(x.host, '拾起圆石').click();
    walk(x, [22, 5], n.workshop);
    eq(axe(x), false);
    button(x.host, '制作暖松石刃斧').click();
    eq([axe(x), axe(y), point(body(y.root).position)], [true, false, bStart]);
    const atBench = point(body(x.root).position);
    eq(game.advanceFrames(1), { status: 'advanced-fixture', frame: 1 }); // Real engine time was not the browser sampler.
    const ro = native(path, true);
    try {
      const [first, second] = reopenR2StarterForageLedger(ro, reader(path)).map(row => row.readOwn());
      if (first.status !== 'owned' || second.status !== 'owned') throw new Error('Missing real private ledger');
      eq(first.stock, { 101: 0, 106: 0, 201: 1 });
      eq(first.crafted, { station: 502, consumed: { 101: 2, 106: 2 }, itemId: 201, quantity: 1 });
      eq(second.stock, { 101: 0, 106: 0, 201: 0 });
    } finally { ro.close(); }

    button(x.host, leaveLabel).click();
    eq([hasScene(x), clock.pending.size, ux.refresh()], [false, 0, 'stopped']);
    eq(x.doc.activeElement, start);
    start.click();
    eq([axe(x), point(body(x.root).position)], [true, atBench]);
    eq([hasScene(y), axe(y)], [true, false]);
  } finally { ux.dispose(); uy.dispose(); a.close(); b.close(); }
  eq(x.host.children, [x.unrelated]);
  eq(x.root.children, [x.otherGroup]);
}));

test('FND841-2 background, stale scheduled frame, host detachment and actual seat retirement clean up without auto-resuming', () => fixture((db, path) => {
  const game = gameFor(path, db), [a, b] = game.seats;
  const s = surface(), ui = attach(s, a.journey), clock = s.doc.defaultView;
  try {
    button(s.host, startLabel).click();
    const oldInputs = shell(s.host), used = clock.draw();
    key(oldInputs, 'keydown', 'd');
    used(2_000); // Already consumed callback must not obtain another scheduling slot.
    eq([clock.pending.size, ...point(body(s.root).position)], [1, 4.5, 12.5, 0]);
    clock.draw();
    const oldFoot = point(body(s.root).position), unpainted = clock.raw();
    s.doc.hidden = true;
    s.doc.dispatchEvent(new Event('visibilitychange'));
    eq([hasScene(s), clock.pending.size], [false, 0]);
    ok(clock.canceled.length > 0);
    unpainted(70_000);
    eq(clock.pending.size, 0);
    s.doc.hidden = false;
    s.doc.dispatchEvent(new Event('visibilitychange'));
    eq([hasScene(s), clock.pending.size], [false, 0]); // Foreground return is not start.
    button(s.host, startLabel).click();
    key(oldInputs, 'keydown', 'd');
    unpainted(90_000); // Old callback cannot act on the freshly mounted same seat.
    clock.draw(); clock.draw();
    eq(point(body(s.root).position), oldFoot);
    s.doc.defaultView.dispatchEvent(new Event('pagehide'));
    eq([hasScene(s), clock.pending.size], [false, 0]);
    button(s.host, startLabel).click();
    s.host.remove();
    clock.draw();
    eq([hasScene(s), clock.pending.size], [false, 0]);
    s.doc.body.append(s.host);
    eq(hasScene(s), false);
    button(s.host, startLabel).click();
    eq(point(body(s.root).position), oldFoot);
    eq(a.close(), true);
    eq(ui.refresh(), 'unavailable');
    eq([hasScene(s), clock.pending.size], [false, 0]);
    button(s.host, startLabel).click();
    eq([hasScene(s), clock.pending.size], [false, 0]);
    eq(status(s), '本地席位或画面暂不可用。未连接账号或房间。');
  } finally { ui.dispose(); a.close(); b.close(); }
  eq(ui.refresh(), 'disposed');
  eq([s.host.children, s.root.children], [[s.unrelated], [s.otherGroup]]);
}));

test('FND841-3 duplicate and copied seats or unapproved art cannot bind; real seat is claimable after releasing only its own author view', () => fixture((db, path) => {
  const game = gameFor(path, db), [a, b] = game.seats;
  const real = surface(), duplicate = surface(), copy = surface(), suspect = surface(), unable = surface();
  rejects(() => Reflect.apply(mountDawnStarterAuthorSurface, null, [{ ...setupOptions(real, a.journey), profile: 'default' }]));
  eq(real.host.children, [real.unrelated]);
  const good = attach(real, a.journey), double = attach(duplicate, a.journey);
  const fake = attach(copy, { ...a.journey });
  const unsigned = mountDawnStarterAuthorSurface({ ...setupOptions(suspect, a.journey), art: { profile: art.profile } });
  const failedSchedule = attach(unable, a.journey);
  try {
    unable.doc.defaultView.rejectNext = true;
    button(unable.host, startLabel).click();
    eq([hasScene(unable), unable.doc.defaultView.pending.size, failedSchedule.refresh()], [false, 0, 'stopped']);
    eq(status(unable), '本地席位或画面暂不可用。未连接账号或房间。');
    rejects(() => attach(real, a.journey));
    button(suspect.host, startLabel).click();
    eq([hasScene(suspect), suspect.doc.defaultView.pending.size], [false, 0]);
    button(real.host, startLabel).click();
    button(duplicate.host, startLabel).click();
    button(copy.host, startLabel).click();
    eq([hasScene(real), hasScene(duplicate), hasScene(copy)], [true, false, false]);
    eq([duplicate.doc.defaultView.pending.size, copy.doc.defaultView.pending.size], [0, 0]);
    const startBefore = point(body(real.root).position), old = real.doc.defaultView.raw();
    good.dispose();
    old(0);
    eq([real.doc.defaultView.pending.size, real.doc.defaultView.canceled], [0, [0]]);
    button(duplicate.host, startLabel).click();
    eq(point(body(duplicate.root).position), startBefore);
    eq(hasScene(suspect), false);
  } finally { good.dispose(); double.dispose(); fake.dispose(); unsigned.dispose(); failedSchedule.dispose(); a.close(); b.close(); }
  for (const s of [real, duplicate, copy, suspect, unable]) eq([s.host.children, s.root.children], [[s.unrelated], [s.otherGroup]]);
}));

report('WS-FND-841');

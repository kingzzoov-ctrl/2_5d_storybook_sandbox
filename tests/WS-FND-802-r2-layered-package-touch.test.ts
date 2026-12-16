/** Exact emitted ESM, actual signed bytes and private in-process room/sequence.
 * DOM, pointer capture and PNG canvas are engineering fixtures, not browser
 * or device evidence; the embedder runs no server, network or renderer. */
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as vm from 'node:vm';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekBrowserHosts } from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import { buildDawnCreekSceneArtData } from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import type { DawnCreekControlPort } from '../client/src/net/r2_dawn_creek_local_controls.ts';
import type { KeyboardEventTarget } from '../client/src/net/input.ts';
import type { mountDawnCreekLayeredScene } from '../client/src/three/r2_dawn_creek_layered_scene.ts';

if (!process.execArgv.includes('--experimental-vm-modules')) {
  const child = spawnSync(process.execPath, [...process.execArgv, '--experimental-vm-modules',
    fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}
type Actor = NonNullable<Awaited<ReturnType<typeof mountDawnCreekLayeredScene>>>;
type Builder = { buildLayeredLocalPackage(): Promise<{ files: Map<string, Buffer> }> };
const loader = await import(new URL('../scripts/build-r2-layered-local-mount.mjs', import.meta.url).href) as Builder;
const artifact = await loader.buildLayeredLocalPackage();
const fileName = 'layered-local-mount.mjs';
const file = artifact.files.get(fileName);
if (!file) throw Error('Missing actual closed emitted module');

function rgba(bytes: Uint8Array) {
  const b = Buffer.from(bytes), width = b.readUInt32BE(16), height = b.readUInt32BE(20);
  if (width !== 512 || (height !== 512 && height !== 256) || b[24] !== 8 || b[25] !== 6 || b[28] !== 0)
    throw Error('Wrong approved PNG profile');
  const idats: Uint8Array[] = [];
  for (let off = 8; off + 12 <= b.length;) {
    const n = b.readUInt32BE(off), tag = b.toString('ascii', off + 4, off + 8);
    if (off + 12 + n > b.length) throw Error('Truncated PNG');
    if (tag === 'IDAT') idats.push(b.subarray(off + 8, off + 8 + n));
    off += 12 + n;
    if (tag === 'IEND') break;
  }
  const stride = width * 4, size = (stride + 1) * height;
  const rows = inflateSync(Buffer.concat(idats), { maxOutputLength: size });
  if (rows.length !== size) throw Error('Wrong approved PNG scanlines');
  const data = new Uint8ClampedArray(stride * height), rgba8 = new Uint8Array(data.buffer);
  for (let y = 0; y < height; y++) for (let x = 0; x < stride; x++) {
    const i = y * stride + x, j = y * (stride + 1), filter = rows[j]!;
    const l = x < 4 ? 0 : rgba8[i - 4]!, u = y === 0 ? 0 : rgba8[i - stride]!;
    const c = x < 4 || y === 0 ? 0 : rgba8[i - stride - 4]!;
    const dl = Math.abs(u - c), du = Math.abs(l - c), dc = Math.abs(l + u - 2 * c);
    const p = dl <= du && dl <= dc ? l : du <= dc ? u : c;
    if (filter > 4) throw Error('Wrong PNG row filter');
    rgba8[i] = rows[j + x + 1]! + (filter === 0 ? 0 : filter === 1 ? l : filter === 2 ? u : filter === 3 ? (l + u) >> 1 : p);
  }
  return { width, height, data };
}

class PointerFixture extends Event {
  readonly pointerType = 'touch';
  readonly button = 0;
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  constructor(type: string, id: number, x: number, y: number) {
    super(type, { bubbles: true, cancelable: true });
    this.pointerId = id; this.clientX = x; this.clientY = y;
  }
}
type DomIdentity = Readonly<{ doc: FixtureDocument; name: string; namespace: string }>;
const domIdentities = new WeakMap<object, DomIdentity>();
const identity = (v: object) => {
  const d = domIdentities.get(v);
  if (!d) throw TypeError('Not an actual fixture node');
  return d;
};
class FixtureNode extends EventTarget {
  parent: FixtureElement | null = null;
  constructor(doc: FixtureDocument, name: string, namespace: string) {
    super(); domIdentities.set(this, { doc, name, namespace });
  }
  get ownerDocument() { return identity(this).doc; }
  get isConnected(): boolean {
    const d = identity(this).doc;
    let n: FixtureNode | null = this;
    while (n !== null && n !== d.root) n = n.parent;
    return n === d.root;
  }
}
class FixtureElement extends FixtureNode {
  readonly children: FixtureElement[] = [];
  readonly captures = new Set<number>();
  readonly attrs = new Map<string, string>();
  readonly style = { cssText: '', transform: '', opacity: '' };
  textContent = '';
  get namespaceURI() { return identity(this).namespace; }
  get localName() { return identity(this).name; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  append(...nodes: FixtureElement[]) {
    for (const n of nodes) { n.remove(); n.parent = this; this.children.push(n); }
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  setPointerCapture(id: number) { this.captures.add(id); }
  hasPointerCapture(id: number) { return this.captures.has(id); }
  releasePointerCapture(id: number) {
    if (this.captures.delete(id)) this.dispatchEvent(new PointerFixture('lostpointercapture', id, 0, 0));
  }
  pointer(type: string, id: number, x = 80, y = 80) {
    const e = new PointerFixture(type, id, x, y);
    this.dispatchEvent(e);
    return e;
  }
}
class FixtureDocument extends EventTarget {
  readonly root = this.createElement('html');
  readonly body = this.createElement('body');
  readonly defaultView = new EventTarget();
  hidden = false;
  constructor() { super(); this.root.append(this.body); }
  createElement(name: string) { return new FixtureElement(this, name, 'http://www.w3.org/1999/xhtml'); }
}
const doc = new FixtureDocument();
function container(d = doc) {
  const t = d.createElement('aside');
  d.body.append(t);
  return t;
}
class CanvasDouble {
  constructor(width: number, height: number) { this.width = width; this.height = height; }
  width: number;
  height: number;
  getContext() {
    let image: ReturnType<typeof rgba> | undefined;
    return { drawImage(v: ReturnType<typeof rgba>) { image = v; }, getImageData() { return image; } };
  }
}
function barrier() {
  let reached!: () => void, release!: () => void;
  const arrived = new Promise<void>(r => { reached = r; });
  const open = new Promise<void>(r => { release = r; });
  return { arrived, release, async wait() { reached(); await open; } };
}
let holdFetch: ReturnType<typeof barrier> | null = null;
let holdBitmap: ReturnType<typeof barrier> | null = null;
const requests: string[] = [];
let documentReads = 0, bitmaps = 0;
const origin = new URL('https://r2-touch-fixture.invalid/sealed/');
const context = vm.createContext({
  URL, ArrayBuffer, DataView, Uint8Array, Uint8ClampedArray, Blob, AbortController, TextDecoder,
  setTimeout, clearTimeout, crypto: globalThis.crypto, isSecureContext: true, location: origin,
  Node: FixtureNode, Element: FixtureElement, OffscreenCanvas: CanvasDouble,
  createImageBitmap: async (blob: Blob) => {
    bitmaps++;
    const hold: ReturnType<typeof barrier> | null = holdBitmap;
    holdBitmap = null;
    if (hold) await hold.wait();
    return { ...rgba(new Uint8Array(await blob.arrayBuffer())), close() {} };
  },
  fetch: async (url: URL, options: RequestInit) => {
    if (!url.href.startsWith(origin.href) || options.mode !== 'same-origin' || options.credentials !== 'omit' ||
      options.redirect !== 'error' || !options.signal) throw Error('Unexpected package fixture fetch');
    const key = url.href.slice(origin.href.length), bytes = artifact.files.get(key);
    if (!key.startsWith('assets/') || !bytes) throw Error('Unapproved package resource');
    requests.push(key);
    const hold: ReturnType<typeof barrier> | null = holdFetch;
    holdFetch = null;
    if (hold) await hold.wait();
    return new Response(Uint8Array.from(bytes));
  },
});
Object.defineProperty(context, 'document', { get() { documentReads++; return doc; } });
const esm = new vm.SourceTextModule(file.toString('utf8'), { context,
  identifier: new URL(fileName, origin).href, initializeImportMeta(meta) { meta.url = new URL(fileName, origin).href; } });
await esm.link(() => { throw Error('The emitted module must be closed'); });
await esm.evaluate();

type Kind = Parameters<KeyboardEventTarget['addEventListener']>[0];
type Handler = Parameters<KeyboardEventTarget['addEventListener']>[1];
class Keys implements KeyboardEventTarget {
  readonly handlers = new Map<Kind, Set<Handler>>();
  addEventListener(kind: Kind, h: Handler) {
    const set = this.handlers.get(kind) ?? new Set<Handler>();
    set.add(h); this.handlers.set(kind, set);
  }
  removeEventListener(kind: Kind, h: Handler) { this.handlers.get(kind)?.delete(h); }
  emit(kind: Kind, key: string) { this.handlers.get(kind)?.forEach(h => h({ key })); }
  count() { return [...this.handlers.values()].reduce((n, s) => n + s.size, 0); }
}
type Root = { readonly isGroup: true; readonly children: readonly unknown[];
  addEventListener(kind: 'childadded', f: () => void): void; removeEventListener(kind: 'childadded', f: () => void): void };
const threeName: string = 'three';
const three = await import(threeName) as { Group: new () => Root };
const mode = 'in-process-r2-layered-local-package@1';
const terrain = buildDawnCreekSceneArtData();
const scope = { contentKey: 'storybook-r2-preview@1', worldSaveId: 'package-touch-802', saveEpoch: 'first' } as const;
type Options = { port: DawnCreekControlPort; keyboard: Keys; roots: Record<'dawn-town' | 'creek-bay', Root>;
  terrain: unknown; touchHost?: unknown };
const { mountR2LayeredLocalPackage: mount } = esm.namespace as unknown as {
  mountR2LayeredLocalPackage: (mode: string, options: Options) => Promise<Actor | null>;
};
type Native = Parameters<typeof nodeSqliteConnection>[0];
const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => Native };
function fixture() {
  const db = nodeSqliteConnection(new sqlite.DatabaseSync(':memory:'));
  const actors = ['reed', 'birch'] as const;
  createR2CreekBayStore(db, { mode: 'create-fresh', storage: { kind: 'memory' }, actors, readyClaims: [],
    scope: { ...scope, chapter: 'creek-bay', mapVersion: 'creek-bay-graybox@2' } });
  const grants = installDawnCreekBrowserHosts('in-process-r2-dawn-creek-browser-host@1', {
    profile: 'in-process-r2-dawn-creek-room-binding@1', rooms: { 'dawn-town': 'test-dawn', 'creek-bay': 'test-creek' },
    passage: { ...scope, mode: 'in-process-dawn-creek@1', backend: 'memory', townVersion: 'dawn-town-first-shift@1',
      creekVersion: 'creek-bay-graybox@2', authorizedActors: actors, hydraulicOperators: ['reed'] },
  }, db);
  const [a, b] = grants.map(g => g.open());
  if (a?.status !== 'connected' || b?.status !== 'connected') throw Error('Need actual scoped local seats');
  const keyboard = new Keys(), roots = { 'dawn-town': new three.Group(), 'creek-bay': new three.Group() };
  // Emitted code is in a VM realm, not the host's JS realm. Normalize only
  // its plain generated command data exactly as FND771's engineering relay.
  // All acknowledgement, movement and sequence checks remain the real port.
  const port: DawnCreekControlPort = { read: a.port.read, close: a.port.close,
    send: command => a.port.send(structuredClone(command)) };
  const options = { port, keyboard, roots, terrain };
  return { options, a: a.port, b: b.port, close: () => { for (const g of grants) g.revoke(); db.close(); } };
}
function body(port: DawnCreekControlPort) {
  const p = port.read();
  if (p.status !== 'live' || !p.position) throw Error('Missing trusted actor position');
  return { ...p, position: p.position };
}
function step(actor: Actor, port: DawnCreekControlPort, result: string) {
  const before = body(port), out = actor.sample();
  if (out.status !== 'ack') throw Error('Expected genuine acknowledged local step');
  eq([out.seq, out.replayed, out.result.status], [before.ack + 1, false, result]);
  return body(port).position;
}
async function reject(run: () => Promise<unknown>) {
  try { await run(); return ''; } catch (e) { return String(e); }
}
function clean(f: ReturnType<typeof fixture>) {
  return [f.options.roots['dawn-town'].children.length, f.options.roots['creek-bay'].children.length,
    f.options.keyboard.count(), f.a.read().status, f.b.read().status];
}
async function pauseWhile(pause: ReturnType<typeof barrier>, operation: Promise<Actor | null>, host: FixtureElement) {
  await Promise.race([pause.arrived, operation.then(() => { throw Error('The intended stage never ran'); })]);
  host.remove();
  pause.release();
  return operation;
}

const boot = [documentReads, requests.length, bitmaps];
const legacy = fixture();
const old = await mount(mode, legacy.options);
test('FND802-1 the shipped module imports inert; omitting touch preserves the exact keyboard path and never reads document', () => {
  try {
    eq(boot, [0, 0, 0]);
    eq([documentReads, requests.length, bitmaps], [0, 4, 2]);
    if (!old) throw Error('Previously shipped no-touch mount must work');
    legacy.options.keyboard.emit('keydown', 'd');
    eq(step(old, legacy.a, 'moved'), { x: 4.75, y: 12.5, z: 0 });
    eq(body(legacy.b).ack, 0);
  } finally { old?.dispose(); legacy.close(); }
});

const phone = fixture(), target = container();
const kept = doc.createElement('p'); target.append(kept);
const active = await mount(mode, { ...phone.options, touchHost: target });
test('FND802-2 explicit packaged touch moves the true owned actor, cancels, and removes only its own input on close', () => {
  try {
    if (!active) throw Error('Explicit package touch must mount, not silently fall back');
    const pad = target.children[1]?.children[1];
    if (!pad) throw Error('Missing actual emitted thumb pad');
    ok(pad.style.cssText.includes('touch-action:none'));
    ok(pad.pointer('pointerdown', 7).defaultPrevented);
    eq(body(phone.a).ack, 0);
    pad.pointer('pointermove', 7, 160, 80);
    eq(step(active, phone.a, 'moved'), { x: 4.75, y: 12.5, z: 0 });
    pad.pointer('pointercancel', 7);
    eq(pad.captures.size, 0);
    eq(step(active, phone.a, 'idle'), { x: 4.75, y: 12.5, z: 0 });
    eq(body(phone.b).ack, 0);
    active.dispose();
    eq(target.children.length, 1);
    ok(target.children[0] === kept);
    eq(phone.a.read(), { status: 'denied', reason: 'closed' });
    eq(body(phone.b).ack, 0);
  } finally { active?.dispose(); target.remove(); phone.close(); }
});

const malformed = fixture(), readBefore = requests.length;
let optionReads = 0, impersonatorReads = 0, portReads = 0;
const preflightPort: DawnCreekControlPort = { ...malformed.a, read() { portReads++; return malformed.a.read(); } };
const wrongOptions = { ...malformed.options, port: preflightPort };
const foreignDoc = new FixtureDocument();
const impostor = { get ownerDocument() { impersonatorReads++; return doc; }, isConnected: true };
const denied: string[] = [];
for (const bad of [null, doc.body, doc.root, container(foreignDoc), doc.createElement('div'), impostor]) {
  denied.push(await reject(() => mount(mode, { ...wrongOptions, touchHost: bad })));
}
const getter = await reject(() => mount(mode, { ...wrongOptions,
  get touchHost() { optionReads++; return doc.body; } }));
test('FND802-3 malformed, cross-page or detached targets do not inspect the port, trigger lookalike getters, or fetch', () => {
  try {
    ok(denied.every(s => s.includes('connected same-page HTML container')));
    ok(getter.includes('explicit data option'));
    eq([requests.length, portReads, optionReads, impersonatorReads], [readBefore, 0, 0, 0]);
    eq(clean(malformed), [0, 0, 0, 'live', 'live']);
  } finally { malformed.close(); }
});

const asset = fixture(), assetHost = container(), beforeBitmaps = bitmaps;
const duringFetch = holdFetch = barrier();
const afterFetch = await pauseWhile(duringFetch, mount(mode, { ...asset.options, touchHost: assetHost }), assetHost);
test('FND802-4 dismissal while actual sealed assets are fetched never starts decoding or consumes local authority', () => {
  try {
    eq(afterFetch, null);
    eq(bitmaps, beforeBitmaps);
    eq(assetHost.children.length, 0);
    eq(clean(asset), [0, 0, 0, 'live', 'live']);
  } finally { asset.close(); }
});

const decode = fixture(), decodeHost = container(), decodeBefore = bitmaps;
const duringBitmap = holdBitmap = barrier();
const stale = await pauseWhile(duringBitmap, mount(mode, { ...decode.options, touchHost: decodeHost }), decodeHost);
const closedState = clean(decode), doneDecoding = bitmaps;
doc.body.append(decodeHost);
const retry = await mount(mode, { ...decode.options, touchHost: decodeHost });
test('FND802-5 dismissal during real signed art decode leaves no pad/Three/input/consumption and the same admitted port can retry', () => {
  try {
    eq(doneDecoding - decodeBefore, 2);
    eq(stale, null);
    eq(closedState, [0, 0, 0, 'live', 'live']);
    if (!retry) throw Error('A dismissed pre-bind port must remain eligible');
    ok(decodeHost.children[0]?.children[1]?.style.cssText.includes('touch-action:none'));
    eq(body(decode.a).ack, 0);
    eq(body(decode.b).ack, 0);
  } finally { retry?.dispose(); decodeHost.remove(); decode.close(); }
});
const interrupted = fixture(), interruptHost = container();
const root = interrupted.options.roots['dawn-town'];
const drop = () => interruptHost.remove();
root.addEventListener('childadded', drop);
const interruptedView = await mount(mode, { ...interrupted.options, touchHost: interruptHost });
root.removeEventListener('childadded', drop);
test('FND802-6 losing the host synchronously during existing Three attachment rolls back without retiring the port', () => {
  try {
    eq(interruptedView, null);
    ok(!interruptHost.isConnected);
    eq(interruptHost.children.length, 0);
    eq(clean(interrupted), [0, 0, 0, 'live', 'live']);
  } finally { interruptedView?.dispose(); interrupted.close(); }
});
report('WS-FND-802');

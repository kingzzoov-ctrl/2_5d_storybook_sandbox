/** Builds real emitted module bytes and imports them in an offline VM. No
 * browser, listener or GPU. Fetch and PNG platform APIs are fixture ports. */
import { spawnSync } from 'node:child_process';
import { inflateSync } from 'node:zlib';
import * as vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekLocalSessions } from '../server/src/sim/r2_dawn_creek_local_session.ts';
import type { DawnCreekControlAction, DawnCreekControlPort, DawnCreekControlFrame } from '../client/src/net/r2_dawn_creek_local_controls.ts';
import type { KeyboardEventTarget } from '../client/src/net/input.ts';
import type { R2AtlasDecoded } from '../client/src/three/r2_actor_atlas.ts';

if (!process.execArgv.includes('--experimental-vm-modules')) {
  const child = spawnSync(process.execPath, [...process.execArgv, '--experimental-vm-modules', fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

function decode(input: Uint8Array): R2AtlasDecoded {
  const b = Buffer.from(input);
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  if (!((w === 512 && h === 512) || (w === 1024 && h === 1024)) || b[24] !== 8 || b[25] !== 6 || b[28] !== 0) {
    throw new Error('Unexpected fixture PNG');
  }
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 12 <= b.length;) {
    const n = b.readUInt32BE(p), kind = b.toString('ascii', p + 4, p + 8);
    if (p + 12 + n > b.length) throw new Error('Truncated PNG');
    if (kind === 'IDAT') idat.push(b.subarray(p+8,p+8+n));
    p += n + 12;
    if (kind === 'IEND') break;
  }
  const stride = w*4, bytes = h*(stride+1);
  const filtered = inflateSync(Buffer.concat(idat), { maxOutputLength: bytes });
  if (filtered.length !== bytes) throw new Error('Wrong fixture inflate size');
  const rgba = new Uint8Array(w*h*4);
  for (let y = 0; y < h; y++) {
    const row = y*stride, inRow = row+y;
    const f = filtered[inRow]!;
    if (f > 4) throw new Error('Unexpected PNG row filter');
    for (let x = 0; x < stride; x++) {
      const left = x < 4 ? 0 : rgba[row+x-4]!, above = y === 0 ? 0 : rgba[row+x-stride]!;
      const corner = y === 0 || x < 4 ? 0 : rgba[row+x-stride-4]!;
      let predictor = 0;
      if (f === 1) predictor = left;
      if (f === 2) predictor = above;
      if (f === 3) predictor = (left+above)>>1;
      if (f === 4) {
        // paeth(a,b,c) = closest sample to a+b-c, ties resolved a then b.
        const a = Math.abs(above-corner), b = Math.abs(left-corner), c = Math.abs(left+above-2*corner);
        predictor = a <= b && a <= c ? left : b <= c ? above : corner;
      }
      rgba[row+x] = filtered[inRow+1+x]! + predictor;
    }
  }
  return { width: w, height: h, rgba };
}

type Artifact = {
  fileName: string;
  type: 'chunk' | 'asset';
  source?: string | Uint8Array;
  code?: string;
};
type Evidence = { files: string[]; entry: string; pages: number; mountEntry?: string };
type Builder = {
  buildR2BrowserCandidate(options?: { includeLocalMount: boolean }): Promise<{ output: Artifact[]; evidence: Evidence }>;
  verifyR2BrowserArtifacts(output: Artifact[], options: { includeLocalMount: boolean }): Evidence;
};
type Keys = Parameters<KeyboardEventTarget['addEventListener']>[0];
type Handler = Parameters<KeyboardEventTarget['addEventListener']>[1];
class Keyboard implements KeyboardEventTarget {
  readonly handles = new Map<Keys, Set<Handler>>();
  addEventListener(type: Keys, fn: Handler) {
    const set = this.handles.get(type) ?? new Set<Handler>();
    set.add(fn);
    this.handles.set(type, set);
  }
  removeEventListener(type: Keys, fn: Handler) { this.handles.get(type)?.delete(fn); }
  emit(type: Keys, key = '') { this.handles.get(type)?.forEach(fn => fn({ key })); }
  size() { return [...this.handles.values()].reduce((n, s) => n + s.size, 0); }
}
interface N3 {
  readonly isObject3D: true;
  readonly children: readonly N3[];
  readonly position: { x: number; y: number; z: number };
  add(node: N3): unknown;
}
type PublishedActor = {
  sample(): ReturnType<DawnCreekControlPort['send']>;
  action(op: DawnCreekControlAction): ReturnType<DawnCreekControlPort['send']>;
  startStick(x: number, y: number): void;
  moveStick(x: number, y: number): void;
  endStick(): void;
  dispose(): void;
};
type Mount = (mode: string, config?: {
  port: DawnCreekControlPort;
  keyboard: Keyboard;
  roots: Record<'dawn-town' | 'creek-bay', N3>;
}) => Promise<PublishedActor | null>;

const mode = 'in-process-r2-browser-local-mount@1';
const moduleName: string = 'three';
const native = await import(moduleName) as { Group: new () => N3 };
const builder = await import(new URL('../scripts/build-r2-browser-candidate.mjs', import.meta.url).href) as Builder;
const { output, evidence } = await builder.buildR2BrowserCandidate({ includeLocalMount: true });
if (!evidence.mountEntry) throw new Error('No standalone published mount entry');
const mountPath = evidence.mountEntry;
const emitted = new Map(output.map(f => [f.fileName, f]));

const site = new URL('https://r2-offline.invalid/frozen-package/');
const reads: string[] = [];
let corrupt = false, decoded = 0, bitmapCloses = 0, docReads = 0;
class Canvas {
  private image: R2AtlasDecoded | null = null;
  width: number;
  height: number;
  constructor(width: number, height: number) { this.width = width; this.height = height; }
  getContext() {
    return {
      drawImage: (image: R2AtlasDecoded) => { this.image = image; },
      getImageData: () => {
        if (!this.image) throw new Error('No PNG drawn into fixture');
        return { width: this.width, height: this.height, data: Uint8ClampedArray.from(this.image.rgba) };
      },
    };
  }
}
const context = vm.createContext({
  URL, Uint8Array, Uint8ClampedArray, Blob, AbortController, setTimeout, clearTimeout, crypto,
  location: site, isSecureContext: true, OffscreenCanvas: Canvas,
  document: { baseURI: site.href, getElementById() { docReads++; throw new Error('Import auto-ran the HTML startup'); } },
  createImageBitmap: async (blob: Blob) => {
    decoded++;
    return { ...decode(new Uint8Array(await blob.arrayBuffer())), close() { bitmapCloses++; } };
  },
  fetch: (url: URL, options: RequestInit) => {
    if (url.origin !== site.origin || !url.href.startsWith(site.href) || options.mode !== 'same-origin' ||
        options.credentials !== 'omit' || options.redirect !== 'error' || !options.signal) {
      throw new Error('Unexpected artifact fetch');
    }
    const key = url.href.slice(site.href.length);
    const load = emitted.get(key);
    if (!key.endsWith('.png') || !(load?.source instanceof Uint8Array)) throw new Error('Unexpected read outside the sealed PNGs');
    reads.push(key);
    const bytes = Uint8Array.from(load.source);
    if (corrupt && key.includes('human-flat-')) bytes[bytes.length - 1]! ^= 1;
    // Response provides an actual ReadableStream, but opens no socket.
    return Promise.resolve(new Response(bytes));
  },
});
const graph = new Map<string, vm.SourceTextModule>();
function sourceModule(file: string): vm.SourceTextModule {
  const known = graph.get(file);
  if (known) return known;
  const chunk = emitted.get(file);
  if (chunk?.type !== 'chunk' || typeof chunk.code !== 'string') throw new Error('No emitted module: ' + file);
  const url = new URL(file, site).href;
  const m = new vm.SourceTextModule(chunk.code, { context, identifier: url,
    initializeImportMeta(meta) { meta.url = url; },
  });
  graph.set(file, m);
  return m;
}
const mod = sourceModule(mountPath);
await mod.link((id, parent) => {
  const href = new URL(id, parent.identifier).href;
  if (!href.startsWith(site.href)) throw new Error('External package module');
  return sourceModule(href.slice(site.href.length));
});
await mod.evaluate();
const mount = (mod.namespace as unknown as { mountR2BrowserLocalActor: Mount }).mountR2BrowserLocalActor;
const inert = { docReads, feeds: reads.length, decoded };
async function rejection(run: () => Promise<unknown>) {
  try { await run(); return ''; } catch (failure) { return String(failure); }
}
const withoutPort = await rejection(() => mount(mode));
const wrongMode = await rejection(() => mount('asset-only'));
const unboundReads = reads.length;

const scope = { contentKey: 'storybook-r2-preview@1', worldSaveId: 'browser-763', saveEpoch: 'one' } as const;
const actorIds = ['alder', 'birch'] as const;
type NativeDb = Parameters<typeof nodeSqliteConnection>[0];
const builtin = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => NativeDb };
const db = nodeSqliteConnection(new builtin.DatabaseSync(':memory:'));
createR2CreekBayStore(db, {
  mode: 'create-fresh', storage: { kind: 'memory' }, actors: actorIds, readyClaims: [],
  scope: { ...scope, mapVersion: 'creek-bay-graybox@2', chapter: 'creek-bay' },
});
const installer = installDawnCreekLocalSessions('in-process-dawn-creek-controls@1', {
  mode: 'in-process-dawn-creek@1', backend: 'memory', ...scope,
  townVersion: 'dawn-town-first-shift@1', creekVersion: 'creek-bay-graybox@2',
  authorizedActors: actorIds, hydraulicOperators: ['alder'],
}, db);
function open(index: number) {
  const o = installer[index]!.open();
  if (o.status !== 'connected') throw new Error('Missing actual captive actor');
  return o.session;
}
const own = open(0), other = open(1);
const keys = new Keyboard(), otherKeys = new Keyboard();
const town = new native.Group(), creek = new native.Group(), roots = { 'dawn-town': town, 'creek-bay': creek };
// Copy into the trusted host realm: that session validates plain records from
// its own realm. This synchronous VM relay is test fixture only, not a shipped
// Node/browser IPC implementation or authenticated visitor connector.
function relay(port: DawnCreekControlPort): DawnCreekControlPort {
  return { read: port.read, close: port.close, send: command => port.send(structuredClone(command)) };
}
const actor = await mount(mode, { port: relay(own), keyboard: keys, roots });
if (!actor) throw new Error('Did not attach compiled local actor');
const draw = actor;
corrupt = true;
const broken = await mount(mode, { port: relay(other), keyboard: otherKeys, roots });
corrupt = false;
function pose(): DawnCreekControlFrame & { position: NonNullable<DawnCreekControlFrame['position']> } {
  const frame = own.read();
  if (frame.status !== 'live' || !frame.position) throw new Error('No own body');
  return { ...frame, position: frame.position };
}
const xy = (point: N3['position']) => [point.x, point.y, point.z];
function sprite(root: N3) {
  const item = root.children[0]?.children[0];
  if (!item?.isObject3D) throw new Error('Real packaged Three sprite was not attached');
  return item;
}
function act(action: DawnCreekControlAction, status: string) {
  const r = draw.action(action);
  if (r.status !== 'ack' || r.result.status !== status) throw new Error('Wrong own action resulting from published module: ' + JSON.stringify(r));
}
type Cell = readonly [number, number];
function walk(kind: 'key' | 'stick', ...points: Cell[]) {
  for (const [cx, cy] of points) {
    const x = cx + 0.5, y = cy + 0.5;
    for (let i = 0; i < 200; i++) {
      const curr = pose().position, dx = Math.sign(x - curr.x), dy = dx ? 0 : Math.sign(y - curr.y);
      if (!dx && !dy) break;
      if (kind === 'stick') { draw.startStick(5, 5); draw.moveStick(5 + 128 * dx, 5 + 128 * dy); }
      else keys.emit('keydown', dx > 0 ? 'd' : dx < 0 ? 'a' : dy > 0 ? 's' : 'w');
      const r = draw.sample();
      if (kind === 'stick') draw.endStick(); else keys.emit('blur');
      if (r.status !== 'ack' || r.result.status !== 'moved') throw new Error('Did not walk through actual collision');
    }
    const s = pose();
    eq(xy(s.position), [x, y, 0]);
    eq(xy(sprite(roots[s.area]).position), [x, y, 0]);
  }
}

test('FND763-1 actual optional ES entry is inert on import, does not request art or bind absent authority, and remains outside HTML launch', () => {
  eq(inert, { docReads: 0, feeds: 0, decoded: 0 });
  eq(unboundReads, 0);
  ok(/installer-bound local port/.test(withoutPort));
  ok(/Explicit R2 candidate mount/.test(wrongMode));
  ok(mountPath !== evidence.entry && /^assets\//.test(mountPath));
  const html = String(emitted.get('index.html')?.source);
  ok(!html.includes(mountPath) && html.includes('房间未连接'));
  let invalid = false;
  try { builder.verifyR2BrowserArtifacts(output, { includeLocalMount: false }); }
  catch { invalid = true; }
  ok(invalid, 'Cannot pass opt-in artifact as static verification-only variant');
});

test('FND763-2 real bound host actor appears from signed packaged pixels; tampered page cannot take a second actor', () => {
  eq(reads.length, 4);
  eq(bitmapCloses, 2); eq(decoded, 2);
  eq(broken, null);
  eq(otherKeys.size(), 0);
  const b = other.read();
  ok(b.status === 'live' && b.ack === 0 && b.position?.x === 4.75);
  eq(town.children.length, 1); eq(creek.children.length, 0);
  eq(xy(sprite(town).position), [4.5, 12.5, 0]);
});

test('FND763-3 actual emitted controls carry the bound actor through the physical gate, not a packaged game or guessed frame', () => {
  walk('key', [10, 12], [9, 11]); act('bucket', 'observed-empty-fountain');
  walk('key', [10, 12]); act('choose-postal', 'chosen');
  walk('key', [10, 5], [25, 5]); act('take-shift', 'checked-out');
  walk('key', [25, 16], [16, 16]); act('finish-shift', 'first-shift-complete');
  walk('key', [25, 16]); act('lamp', 'observed-return-lamp');
  walk('key', [10, 16], [10, 12], [4, 12]); act('sign', 'personal-bookmark');
  act('prepare-crossing', 'denied');
  walk('key', [2, 12]); act('prepare-crossing', 'ready'); act('cancel-crossing', 'cancelled');
  eq(town.children.length, 1); eq(creek.children.length, 0);
  act('prepare-crossing', 'ready'); act('cross', 'crossed');
  eq(town.children.length, 0); eq(creek.children.length, 1);
  eq(xy(sprite(creek).position), [0.5, 34.5, 0]);
  walk('stick', [6, 34], [0, 34]);
  act('prepare-crossing', 'ready'); act('cross', 'crossed');
  eq(pose().visit, 2); eq(xy(sprite(town).position), [2.5, 12.5, 0]);
  const b = other.read();
  ok(b.status === 'live' && b.visit === 0 && b.ack === 0);
  draw.dispose(); draw.dispose();
  eq(town.children.length, 0); eq(creek.children.length, 0); eq(keys.size(), 0);
  eq(own.read(), { status: 'denied', reason: 'closed' });
});

const atClose = reads.length;
const onClosed = await mount(mode, { port: relay(own), keyboard: keys, roots });
test('FND763-4 closed port stays unmounted and triggers no additional asset access', () => {
  eq(onClosed, null); eq(reads.length, atClose); eq(docReads, 0);
});
test('FND763-5 artifact gate refuses the connected export in static HTML and catches a stripped mount symbol', () => {
  function refused(changed: Artifact[], reason = /separate explicit mount export/) {
    let err = '';
    try { builder.verifyR2BrowserArtifacts(changed, { includeLocalMount: true }); }
    catch (e) { err = String(e); }
    ok(reason.test(err), 'Candidate did not reject the altered startup contract');
  }
  refused(output.map(item => item.fileName !== 'index.html' ? item : {
    ...item, source: String(item.source).replace('</head>', '<link rel="modulepreload" href="./' + mountPath + '"></head>'),
  }));
  refused(output.map(item => item.fileName !== mountPath ? item : { ...item, exports: [] }));
  refused(output.map(item => item.fileName !== mountPath ? item : { ...item, imports: [], dynamicImports: [] }), /mount closure missing/);
});
other.close(); db.close();
report('WS-FND-763');

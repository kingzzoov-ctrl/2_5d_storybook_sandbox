/** Offline CPU: actual #754 session → real Three #755 scene, no DOM or GPU. */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { bindDawnCreekLocalActor } from '../client/src/three/r2_dawn_creek_local_actor.ts';
import type { R2AtlasDecoded, R2AtlasMaterial, R2AtlasSprite, R2AtlasTexture } from '../client/src/three/r2_actor_atlas.ts';
import type { KeyboardEventTarget } from '../client/src/net/input.ts';
import { installDawnCreekLocalSessions } from '../server/src/sim/r2_dawn_creek_local_session.ts';
import type { DawnCreekPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';

interface XY { readonly x: number; readonly y: number }
interface XYZ extends XY { readonly z: number }
interface WorldVector extends XYZ {
  set(x: number, y: number, z: number): unknown;
  project(camera: Node3): WorldVector;
}
interface Node3 {
  readonly position: WorldVector;
  readonly parent: Container | null;
  updateMatrixWorld(force: boolean): void;
}
interface Container extends Node3 {
  readonly children: readonly Node3[];
  add(node: Node3): unknown;
}
interface PixelTexture extends R2AtlasTexture {
  readonly image: { readonly data: Uint8Array; readonly width: number; readonly height: number };
  updateMatrix(): void;
  transformUv(uv: XY): XY;
}
interface Sprite extends Node3, R2AtlasSprite {
  readonly material: R2AtlasMaterial & { readonly map: PixelTexture | null };
}
interface Ray {
  setFromCamera(point: XY, camera: Node3): void;
  intersectObject(object: Node3, recursive: boolean): readonly { readonly uv?: XY; readonly point: XYZ }[];
}
// Test only: narrow the real optional Three constructors, without adding package types.
interface FixtureThree {
  readonly NearestFilter: number;
  readonly Group: new () => Container;
  readonly Scene: new () => Container;
  readonly Sprite: new (material: R2AtlasMaterial) => Sprite;
  readonly OrthographicCamera: new (l: number, r: number, t: number, b: number, n: number, f: number) => Node3;
  readonly Vector3: new (x: number, y: number, z: number) => WorldVector;
  readonly Raycaster: new () => Ray;
}
function canProbe(value: unknown): value is FixtureThree {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return Number.isInteger(v.NearestFilter)
    && ['Group','Scene','Sprite','OrthographicCamera','Vector3','Raycaster'].every((k) => typeof v[k] === 'function');
}
const moduleName: string = 'three';
const imported: unknown = await import(moduleName);
if (!canProbe(imported)) throw new Error('Installed renderer lacks the CPU Three fixture primitives');
const Native = imported;

function need<T>(x: T | null | undefined): T {
  if (x == null) throw new Error('Expected actual reviewed R2 presentation');
  return x;
}
const original = new URL('../assets/r2/actor-atlas-v1/', import.meta.url);
const files = {
  human: readFileSync(new URL('human-flat.png', original)),
  creatures: readFileSync(new URL('creatures.png', original)),
};
const manifest: unknown = JSON.parse(readFileSync(new URL('rects.json', original), 'utf8'));

// Independent fixture decoder for exact noninterlaced RGBA PNGs. This is not a
// client loader. The production atlas verifies the fixed SHA/shape first.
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

type Key = Parameters<KeyboardEventTarget['addEventListener']>[0];
type Handler = Parameters<KeyboardEventTarget['addEventListener']>[1];
type Cell = readonly [number, number];
class TestKeys implements KeyboardEventTarget {
  readonly listeners = new Map<Key, Set<Handler>>();
  addEventListener(type: Key, fn: Handler) {
    const handlers = this.listeners.get(type) ?? new Set<Handler>();
    handlers.add(fn);
    this.listeners.set(type, handlers);
  }
  removeEventListener(type: Key, fn: Handler) { this.listeners.get(type)?.delete(fn); }
  emit(type: Key, key = '') { this.listeners.get(type)?.forEach(fn => fn({ key })); }
}

const opts: DawnCreekPassageOptions = {
  mode: 'in-process-dawn-creek@1', backend: 'memory',
  contentKey: 'storybook-r2-preview@1', townVersion: 'dawn-town-first-shift@1', creekVersion: 'creek-bay-graybox@2',
  worldSaveId: 'r2-local-actor-757', saveEpoch: 'e1', authorizedActors: ['reed', 'birch'], hydraulicOperators: ['reed'],
};
const mode = 'in-process-dawn-creek-actor@1';
type Actor = NonNullable<Awaited<ReturnType<typeof bindDawnCreekLocalActor>>>;
function sqlite() {
  type NativeDb = Parameters<typeof nodeSqliteConnection>[0];
  const lib = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (name: string) => NativeDb };
  return nodeSqliteConnection(new lib.DatabaseSync(':memory:'));
}
function fixture() {
  const db = sqlite();
  createR2CreekBayStore(db, {
    mode: 'create-fresh', storage: { kind: 'memory' }, actors: opts.authorizedActors,
    scope: {
      contentKey: opts.contentKey, chapter: 'creek-bay', mapVersion: opts.creekVersion,
      worldSaveId: opts.worldSaveId, saveEpoch: opts.saveEpoch,
    },
    readyClaims: [],
  });
  const members = installDawnCreekLocalSessions('in-process-dawn-creek-controls@1', opts, db);
  const town = new Native.Scene(), creek = new Native.Scene();
  const sharedTown = new Native.Group(), sharedCreek = new Native.Group();
  town.add(sharedTown); creek.add(sharedCreek);
  function root(scene: Container) {
    return { add(group: unknown) {
      if (!(group instanceof Native.Group)) throw new Error('Actor did not mount an actual Three group');
      scene.add(group);
    } };
  }
  const art = { three: Native, manifest, png: files, decode, roots: { 'dawn-town': root(town), 'creek-bay': root(creek) } };
  function connect(index: number) {
    const live = members[index]!.open();
    if (live.status !== 'connected') throw new Error('Expected actual local session');
    return live.session;
  }
  return { db, art, town, creek, sharedTown, sharedCreek, connect };
}
function placed(scene: Container, index = 1) {
  const group = scene.children[index];
  if (!(group instanceof Native.Group) || group.children.length !== 1) throw new Error('Expected one controlled Three sprite');
  const sprite = group.children[0];
  if (!(sprite instanceof Native.Sprite)) throw new Error('Expected actual Three.Sprite');
  return { group, sprite };
}
function at(actor: Actor) {
  const result = actor.reconcile();
  if (result.status !== 'shown') throw new Error('No authoritative local actor');
  return result;
}
function walk(actor: Actor, keys: TestKeys, kind: 'keys' | 'stick', ...points: Cell[]) {
  for (const [cx, cy] of points) {
    for (let i = 0; i < 200; i++) {
      const { x, y } = at(actor).foot;
      const dx = Math.sign(cx + 0.5 - x), dy = dx ? 0 : Math.sign(cy + 0.5 - y);
      if (!dx && !dy) break;
      if (kind === 'keys') keys.emit('keydown', dx ? (dx > 0 ? 'd' : 'a') : (dy > 0 ? 's' : 'w'));
      else { actor.startStick(10, 10); actor.moveStick(10 + 128 * dx, 10 + 128 * dy); }
      const r = actor.sample();
      if (kind === 'keys') keys.emit('blur'); else actor.endStick();
      if (r.status !== 'ack' || r.result.status !== 'moved') throw new Error('Cannot walk from ' + x + ',' + y);
      if (r.frame.status !== 'live') throw new Error('No authoritative movement acknowledgement');
      eq(at(actor).foot, r.frame.position);
    }
    eq(at(actor).foot, { x: cx + 0.5, y: cy + 0.5, z: 0 });
  }
}
function act(actor: Actor, op: Parameters<Actor['action']>[0], status: string) {
  const r = actor.action(op);
  if (r.status !== 'ack' || r.result.status !== status) throw new Error('Wrong actual result: ' + JSON.stringify(r));
  return r;
}
const xyz = (v: XYZ) => [v.x, v.y, v.z];
function signedPixel(scene: Container, s: Sprite, at: XYZ) {
  const camera = new Native.OrthographicCamera(-128,128,128,-128,0.1,100);
  camera.position.set(0,0,25);
  camera.updateMatrixWorld(true);
  scene.updateMatrixWorld(true);
  const ray = new Native.Raycaster();
  ray.setFromCamera(new Native.Vector3(at.x, at.y, at.z).project(camera), camera);
  const { uv, point } = need(ray.intersectObject(s, false)[0]);
  const map = need(s.material.map);
  map.updateMatrix();
  const spriteUv = { x: need(uv).x, y: need(uv).y };
  const uvInAtlas = map.transformUv(need(uv));
  const { width, height, data } = map.image;
  const i = (Math.floor(uvInAtlas.y * height) * width + Math.floor(uvInAtlas.x * width)) * 4;
  return { point, uv: spriteUv, colour: [...data.subarray(i, i + 4)] };
}

const f = fixture(), keys = new TestKeys(), otherKeys = new TestKeys();
const firstPort = f.connect(0), otherPort = f.connect(1);
const mounting = bindDawnCreekLocalActor(mode, firstPort, keys, f.art);
const duplicateKeys = new TestKeys();
const duplicate = await bindDawnCreekLocalActor(mode, firstPort, duplicateKeys, f.art);
const actor = need(await mounting);
const other = need(await bindDawnCreekLocalActor(mode, otherPort, otherKeys, f.art));
const refused = fixture(), untouched = refused.connect(0);
const corrupt = Uint8Array.from(files.human);
corrupt[corrupt.length - 1]! ^= 1;
const refusedKeys = new TestKeys();
const rejected = await bindDawnCreekLocalActor(mode, untouched, refusedKeys, {
  ...refused.art, png: { ...files, human: corrupt },
});

test('FND757-1 actual bound initial body, signed ray sampling and independent actors', () => {
  ok(duplicate === null, 'A second binding for the same live session must not be constructed');
  eq(duplicateKeys.listeners.size, 0);
  const a = placed(f.town), b = placed(f.town, 2);
  eq(xyz(a.sprite.position), [4.5, 12.5, 0]);
  eq(xyz(b.sprite.position), [4.75, 12.5, 0]);
  eq(at(actor).direction, 'S'); eq(at(other).direction, 'S');
  eq(f.creek.children.length, 1);
  // At the authored pivot, Three's world intersection matches the position
  // without a second +0.5; near the center it samples the known signed texel.
  const foot = at(actor).foot;
  const pivot = signedPixel(f.town, a.sprite, foot);
  eq(xyz(pivot.point), [4.5, 12.5, 0]);
  eq([pivot.uv!.x, pivot.uv!.y], [0.5, 19 / 128]);
  const pixel = { x: foot.x + 0.5 / 128, y: foot.y + 48.5 / 128, z: foot.z };
  eq(signedPixel(f.town, a.sprite, pixel).colour, [74,54,46,255]);
  keys.emit('keydown', 'd');
  actor.sample();
  keys.emit('blur');
  eq(at(actor).foot, { x: 4.75, y: 12.5, z: 0 });
  eq(at(actor).direction, 'E');
  eq(xyz(placed(f.town).sprite.position), [4.75, 12.5, 0]);
  // The approved E frame has a different signed horizontal atlas rectangle.
  ok(placed(f.town).sprite.material.map?.offset.x !== a.sprite.material.map?.offset.x);
  eq(placed(f.town, 2).sprite, b.sprite);
  eq(xyz(b.sprite.position), [4.75, 12.5, 0]);
});

test('FND757-2 signed actor follows own physical trip and not pending/cancelled phase, then returns only to own root', () => {
  walk(actor, keys, 'keys', [10, 12], [9, 11]); act(actor, 'bucket', 'observed-empty-fountain');
  walk(actor, keys, 'keys', [10, 12]); act(actor, 'choose-workshop', 'chosen');
  walk(actor, keys, 'keys', [10, 5]);
  act(actor, 'take-shift', 'checked-out'); act(actor, 'set-stop', 'practice-jig');
  act(actor, 'press', 'practice-jig'); act(actor, 'finish-shift', 'first-shift-complete');
  walk(actor, keys, 'keys', [25, 5], [25, 16]); act(actor, 'lamp', 'observed-return-lamp');
  walk(actor, keys, 'keys', [10, 16], [10, 12], [4, 12]); act(actor, 'sign', 'personal-bookmark');
  act(actor, 'prepare-crossing', 'denied');
  walk(actor, keys, 'keys', [2, 12]);
  const home = placed(f.town);
  act(actor, 'prepare-crossing', 'ready');
  eq(at(actor).visit, 0);
  act(actor, 'cancel-crossing', 'cancelled');
  eq(placed(f.town).group, home.group); eq(f.creek.children.length, 1);
  act(actor, 'prepare-crossing', 'ready');
  act(actor, 'cross', 'crossed');
  eq(at(actor).visit, 1); eq(at(actor).area, 'creek-bay');
  eq(at(actor).direction, 'W'); // Cross-map coordinate change is not facing input.
  eq(placed(f.creek).sprite, home.sprite); eq(placed(f.creek).group, home.group);
  eq(xyz(placed(f.creek).sprite.position), [0.5, 34.5, 0]);
  eq(home.group.parent, f.creek);
  eq(f.town.children.length, 2);
  eq(at(other).visit, 0);
  walk(actor, keys, 'stick', [6, 34], [24, 34], [24, 20], [28, 20], [28, 16]);
  act(actor, 'accept-courier', 'accepted');
  eq(xyz(placed(f.creek).sprite.position), [28.5, 16.5, 0]);
  act(actor, 'prepare-crossing', 'denied');
  walk(actor, keys, 'stick', [28, 20], [24, 20], [24, 34], [6, 34], [0, 34]);
  act(actor, 'prepare-crossing', 'ready');
  act(actor, 'cross', 'crossed');
  eq(at(actor).visit, 2); eq(at(actor).area, 'dawn-town');
  eq(home.group.parent, f.town);
  eq(xyz(placed(f.town, 2).sprite.position), [2.5, 12.5, 0]);
  eq(f.creek.children.length, 1);
});

test('FND757-3 blocked, absent and closed frames cannot place guessed sprites or alter another member', () => {
  const { group } = placed(f.town, 2), neighbour = placed(f.town).group;
  keys.emit('keydown', 'a');
  for (let i = 0; i < 20; i++) actor.sample();
  keys.emit('blur');
  const blocked = (keys.emit('keydown', 'a'), actor.sample());
  ok(blocked.status === 'ack' && blocked.result.status === 'blocked' && blocked.frame.status === 'live');
  if (blocked.status === 'ack' && blocked.frame.status === 'live') eq(at(actor).foot, blocked.frame.position);
  // No placeholder at the origin, or stale ghost after support ended.
  firstPort.close();
  eq(actor.reconcile(), { status: 'hidden', reason: 'no-body' });
  ok(group.parent === null, 'Closing the local port must detach its visible actor immediately on reconcile'); eq(group.children.length, 0);
  eq(neighbour.parent, f.town);
  actor.dispose(); actor.dispose();
  eq(actor.reconcile(), { status: 'hidden', reason: 'closed' });
  eq([...keys.listeners.values()].reduce((r, set) => r + set.size, 0), 0);
  eq(placed(f.town).group, neighbour);
  other.dispose();
  eq(neighbour.parent, null);
  eq(f.town.children.length, 1); eq(f.town.children[0], f.sharedTown);
  eq(f.creek.children.length, 1); eq(f.creek.children[0], f.sharedCreek);
});

test('FND757-4 tampered artwork cannot mount or take over input', () => {
  eq(rejected, null);
  eq(refused.town.children.length, 1); eq(refused.creek.children.length, 1);
  ok(untouched.read().status === 'live');
  eq(refusedKeys.listeners.size, 0);
});

f.db.close(); untouched.close(); refused.db.close();
report('WS-FND-757');

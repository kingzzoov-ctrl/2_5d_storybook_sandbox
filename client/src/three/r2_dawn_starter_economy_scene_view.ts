/** Detached CPU Three view of one already-bound R2 Dawn economy source.
 * Terrain and fixtures are authored geometry, not collision or availability
 * authority. This view cannot move, acquire, craft, heal, close, or restore a seat.
 */
import { makeR2DawnStarterPropSprites, type R2DawnStarterPropArt } from './r2_dawn_starter_prop_art.ts';

const PROFILE = 'r2-dawn-starter-economy-visual@1';
const MAP = 'dawn-town-starter-economy@1';
const WIDTH = 32, HEIGHT = 24;
const FIXTURE_COUNTS = {
  fountain: 1, notice: 4, workbench: 1, lamp: 1,
  'potion-vat': 1, 'practice-post': 1, branch: 2, pebble: 2,
} as const;
type Fixture = keyof typeof FIXTURE_COUNTS;
type Ground = 'road' | 'wall';
type XY = Readonly<{ x: number; y: number }>;
type Prop = XY & Readonly<{ kind: Fixture }>;
type MapView = Readonly<{ ground: Ground[]; props: Prop[] }>;
type Body = XY & Readonly<{ z: number }>;
type PrivateView = Readonly<{ foot: Body; hpRatio: number; downed: boolean; axe: boolean; potion: boolean; unrecorded: Set<string> }>;

type Vector = { set(x: number,y: number,z: number): unknown };
type Disposal = { dispose(): void };
type Object3 = { name: string; position: Vector; scale: Vector; visible: boolean; removeFromParent(): unknown };
type Group = Object3 & { readonly isGroup: true; add(...children: Object3[]): unknown; clear(): unknown };
type Batch = Object3 & Disposal & { setMatrixAt(i: number, m: Matrix): void; instanceMatrix: { needsUpdate: boolean } };
type Matrix = { makeScale(x: number,y: number,z: number): Matrix; setPosition(x: number,y: number,z: number): Matrix };
type Three = {
  Group: new () => Group;
  BoxGeometry: new (x: number,y: number,z: number) => Disposal;
  MeshBasicMaterial: new (properties: { color: number }) => Disposal;
  Mesh: new (geometry: Disposal, material: Disposal) => Object3;
  InstancedMesh: new (geometry: Disposal, material: Disposal, count: number) => Batch;
  Matrix4: new () => Matrix;
};
const mounted = new WeakSet<Group>();
const key = (x: number,y: number) => x + ':' + y;
const own = (o: object, k: PropertyKey): unknown => {
  const d = Object.getOwnPropertyDescriptor(o, k);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
};
function row(v: unknown, keys: readonly string[]): v is object {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === null) &&
    Reflect.ownKeys(v).length === keys.length && keys.every(k => own(v, k) !== undefined);
}
function items(v: unknown, max: number): unknown[] | null {
  if (!Array.isArray(v)) return null;
  const n = own(v, 'length');
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > max ||
      Reflect.ownKeys(v).length !== n + 1) return null;
  return Array.from({ length: n }, (_, i) => own(v, String(i)));
}
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const onMap = (x: unknown,y: unknown) => finite(x) && finite(y) && x >= 0 && y >= 0 && x < WIDTH && y < HEIGHT;
const fixtureKind = (s: unknown): s is Fixture => typeof s === 'string' && Object.hasOwn(FIXTURE_COUNTS, s);
function mapOf(input: unknown): MapView | null {
  if (!row(input, ['profile','mapVersion','width','height','ground','fixtures']) ||
      own(input,'profile') !== PROFILE || own(input,'mapVersion') !== MAP ||
      own(input,'width') !== WIDTH || own(input,'height') !== HEIGHT) return null;
  const ground = items(own(input,'ground'), WIDTH * HEIGHT), fixtures = items(own(input,'fixtures'), 13);
  if (!ground || ground.length !== WIDTH * HEIGHT || !ground.every(v => v === 'road' || v === 'wall') ||
      !fixtures || fixtures.length !== 13) return null;
  const props: Prop[] = [], seen = new Set<string>(), counts = new Map<Fixture,number>();
  for (const f of fixtures) {
    if (!row(f,['x','y','kind'])) return null;
    const x = own(f,'x'), y = own(f,'y'), kind = own(f,'kind');
    if (!finite(x) || !finite(y) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !onMap(x,y) ||
        !fixtureKind(kind) || ground[y*WIDTH+x] !== 'road' || seen.has(key(x,y))) return null;
    seen.add(key(x,y));
    counts.set(kind,(counts.get(kind) ?? 0) + 1);
    props.push({ x,y,kind });
  }
  if (!Object.entries(FIXTURE_COUNTS).every(([kind,n]) => fixtureKind(kind) && counts.get(kind) === n)) return null;
  return { ground, props };
}
function frameOf(input: unknown, sites: ReadonlyMap<string, Fixture>): PrivateView | null {
  if (!row(input, ['status','foot','health','carried','sources']) || own(input,'status') !== 'present') return null;
  const foot = own(input,'foot'), health = own(input,'health'), carried = own(input,'carried');
  const nearby = items(own(input,'sources'), 4);
  if (!row(foot,['x','y','z']) || !row(health,['hp','maxHp','downed']) || !row(carried,['firstAxe','berryPotion']) || !nearby) return null;
  const x = own(foot,'x'), y = own(foot,'y'), z = own(foot,'z');
  const hp = own(health,'hp'), max = own(health,'maxHp'), downed = own(health,'downed');
  const axe = own(carried,'firstAxe'), potion = own(carried,'berryPotion');
  if (!finite(x) || !finite(y) || !onMap(x,y) || z !== 0 ||
      !finite(hp) || !finite(max) || max <= 0 || hp < 0 || hp > max ||
      typeof downed !== 'boolean' || (hp === 0) !== downed || (downed && nearby.length !== 0) ||
      typeof axe !== 'boolean' || typeof potion !== 'boolean') return null;
  const seen = new Set<string>(), unrecorded = new Set<string>();
  for (const s of nearby) {
    if (!row(s,['x','y','kind','unrecorded'])) return null;
    const i = own(s,'x'), j = own(s,'y'), kind = own(s,'kind'), available = own(s,'unrecorded');
    if (!finite(i) || !finite(j) || !Number.isSafeInteger(i) || !Number.isSafeInteger(j) ||
        (kind !== 'branch' && kind !== 'pebble') || typeof available !== 'boolean') return null;
    const id = key(i,j);
    if (sites.get(id) !== kind || seen.has(id)) return null;
    seen.add(id);
    if (available) unrecorded.add(id);
  }
  return { foot: { x,y,z }, hpRatio: hp/max, downed, axe, potion, unrecorded };
}
function isThree(o: unknown): o is Three {
  if (!o || typeof o !== 'object') return false;
  const t = o as Partial<Three>;
  return [t.Group,t.BoxGeometry,t.MeshBasicMaterial,t.Mesh,t.InstancedMesh,t.Matrix4].every(f => typeof f === 'function');
}
function isRoot(o: unknown): o is Group {
  if (!o || typeof o !== 'object') return false;
  const g = o as Partial<Group>;
  return g.isGroup === true && typeof g.add === 'function';
}
const safely = (work:()=>void) => { try { work(); } catch { /* still release other owned handles */ } };
type Shape = readonly [w:number,d:number,h:number,z:number,color:number];
const propShapes: Readonly<Record<Fixture,Shape>> = {
  fountain: [.75,.75,.42,.21,0x6a9a9a], notice: [.58,.19,.69,.35,0x9d7047],
  workbench: [.88,.59,.48,.24,0xb27549], lamp: [.28,.28,.72,.36,0xeabb65],
  'potion-vat': [.61,.61,.56,.28,0x659784], 'practice-post': [.34,.34,.7,.35,0xae735b],
  branch: [.79,.16,.12,.06,0x946346], pebble: [.29,.31,.17,.085,0xa2a8ac],
};

export function mountDawnStarterEconomySceneView(
  mode: typeof PROFILE, three: unknown, root: unknown, input: unknown, propArt?: R2DawnStarterPropArt,
) {
  if (mode !== PROFILE || !isThree(three) || !isRoot(root) || !row(input,['map','read'])) {
    throw new Error('Explicit detached Dawn economy visual source required');
  }
  const map = mapOf(own(input,'map')), read = own(input,'read');
  if (!map || typeof read !== 'function') throw new Error('Wrong Dawn economy visual scope');
  if (mounted.has(root)) throw new Error('Dawn economy root already mounted');
  // An explicitly supplied but unrecognized pack fails before any scene attaches.
  const art = propArt === undefined ? null : makeR2DawnStarterPropSprites(three, propArt);
  const t = three, target = root, readSnapshot = read as () => unknown;
  const resources: Disposal[] = [];
  const sources = new Map<string,Fixture>();
  const highlights = new Map<string,Object3>();
  let group: Group | null = null;
  let body: Group | null = null;
  let bar: Object3 | null = null, axe: Object3 | null = null, potion: Object3 | null = null;
  let disposed = false, generation = 0;
  const track = <T extends Disposal>(o:T):T => { resources.push(o); return o; };
  function hide() {
    if (body) { body.visible = false; body.position.set(0,0,0); body.scale.set(1,1,1); }
    if (bar) { bar.scale.set(0,1,1); bar.visible = false; }
    if (axe) axe.visible = false;
    if (potion) potion.visible = false;
    for (const mark of highlights.values()) mark.visible = false;
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    generation++;
    safely(hide);
    const retired = group;
    if (retired) { safely(() => retired.removeFromParent()); safely(() => retired.clear()); }
    art?.dispose();
    for (const item of resources.reverse()) safely(() => item.dispose());
    resources.length = 0;
    highlights.clear();
    sources.clear();
    mounted.delete(target);
  }
  function box(name: string, shape: Shape, x: number, y: number) {
    const [w,d,h,z,color] = shape;
    const g = track(new t.BoxGeometry(w,d,h)), m = track(new t.MeshBasicMaterial({ color }));
    const result = new t.Mesh(g,m);
    result.name = name;
    result.position.set(x,y,z);
    return result;
  }
  function reconcile(): 'present' | 'unavailable' | 'closed' | 'superseded' {
    if (disposed) return 'closed';
    const requested = ++generation;
    let frame: PrivateView | null;
    try { frame = frameOf(readSnapshot(), sources); } catch { frame = null; }
    if (disposed || generation !== requested) return 'superseded';
    if (!frame || !body || !bar || !axe || !potion) { hide(); return 'unavailable'; }
    body.position.set(frame.foot.x,frame.foot.y,frame.foot.z);
    body.scale.set(1,1,frame.downed ? 0.34 : 1);
    body.visible = true;
    bar.scale.set(frame.hpRatio,1,1);
    bar.visible = frame.hpRatio > 0;
    axe.visible = frame.axe;
    potion.visible = frame.potion;
    for (const [id,mark] of highlights) mark.visible = frame.unrecorded.has(id);
    return 'present';
  }

  mounted.add(target);
  try {
    group = new t.Group();
    group.name = 'dawn-starter-economy-view';
    const matrix = new t.Matrix4();
    for (const kind of ['road','wall'] as const) {
      const positions: number[] = [];
      for (let i = 0; i < map.ground.length; i++) if (map.ground[i] === kind) positions.push(i);
      const wall = kind === 'wall';
      const g = track(new t.BoxGeometry(1,1,wall ? .62 : .10));
      const m = track(new t.MeshBasicMaterial({ color: wall ? 0x716c69 : 0xa8ac84 }));
      const batch = track(new t.InstancedMesh(g,m,positions.length));
      batch.name = 'terrain-' + kind;
      for (const [j,i] of positions.entries()) {
        matrix.makeScale(1,1,1).setPosition(i%WIDTH+.5,Math.floor(i/WIDTH)+.5,wall ? .31 : -.05);
        batch.setMatrixAt(j,matrix);
      }
      batch.instanceMatrix.needsUpdate = true;
      group.add(batch);
    }
    for (const p of map.props) {
      const shape = propShapes[p.kind];
      const marker = art?.create(p.kind,p.x+.5,p.y+.5,shape[0],shape[2]) ?? box(p.kind,shape,p.x+.5,p.y+.5);
      group.add(marker);
      if (p.kind === 'branch' || p.kind === 'pebble') {
        const id = key(p.x,p.y), visible = box('own-unrecorded-source',[.20,.20,.05,.24,0xf1d87b],p.x+.5,p.y+.5);
        sources.set(id,p.kind);
        highlights.set(id,visible);
        group.add(visible);
      }
    }
    body = new t.Group();
    body.name = 'own-body';
    body.add(box('body-marker',[.32,.28,.48,.24,0xb6775a],0,0));
    bar = box('own-health',[.56,.075,.04,.65,0x73b781],0,0);
    axe = box('own-first-axe',[.12,.12,.16,.43,0xc2a276],-.24,0);
    potion = box('own-berry-potion',[.12,.12,.16,.43,0x8e8ad0],.24,0);
    body.add(bar,axe,potion);
    group.add(body);
    hide();
    target.add(group);
    reconcile();
    return Object.freeze({ reconcile, dispose });
  } catch (e) { dispose(); throw e; }
}

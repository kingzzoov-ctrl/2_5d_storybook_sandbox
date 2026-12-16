/** CPU-only R2 static art -> detached real Three scene. No DOM, game or save. */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createR2ActorSpriteStage, type R2ActorArtDraw, type R2ActorArtFoot, type R2ActorSpriteStage,
} from '../client/src/three/r2_actor_sprite_stage.ts';
import type { R2AtlasDecoded, R2AtlasMaterial, R2AtlasSprite, R2AtlasTexture } from '../client/src/three/r2_actor_atlas.ts';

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

const stage = need(await createR2ActorSpriteStage(Native,manifest,files,decode));
const foreign = need(await createR2ActorSpriteStage(Native,manifest,files,decode));
const unsupportedRenderer = await createR2ActorSpriteStage({},manifest,files,decode);
const tampered = Uint8Array.from(files.human);
tampered[tampered.length-1] = tampered[tampered.length-1]! ^ 1;
let tamperedDecodeCalls = 0;
const rejected = await createR2ActorSpriteStage(Native,manifest,{...files,human:tampered},(bytes) => {
  tamperedDecodeCalls++; return decode(bytes);
});

function root(s: R2ActorSpriteStage) {
  const g = s.group;
  if (!(g instanceof Native.Group)) throw new Error('Stage did not attach a real Three.Group');
  return g;
}
function sprite(g: Container, i: number) {
  const s = g.children[i];
  if (!(s instanceof Native.Sprite)) throw new Error('Stage did not attach a real Three.Sprite');
  return s;
}
const xyz = (v: XYZ) => [v.x,v.y,v.z];
const source = 'r2-reviewed-static-art' as const;
const adult = {source, kind:'human', look:{stage:'ADULT', look:'tide',direction:'S',pose:'idle',physicalHand:null}} as const;
const child = {source, kind:'human', look:{stage:'CHILD', look:'kiln',direction:'W',pose:'idle',physicalHand:'right'}} as const;
const king = {source,kind:'creature',look:{kind:'jelly-king',pose:'idle',sample:1}} as const;
const home = {x:2.125,y:1.75,z:-2.25} as const;
const group = root(stage), otherGroup = root(foreign);
const scene = new Native.Scene(), outside = new Native.Group();
const camera = new Native.OrthographicCamera(-12,12,12,-12,0.1,80);
camera.position.set(0,0,25);
camera.updateMatrixWorld(true);
const ray = new Native.Raycaster();

function hit(s: Sprite, at: R2ActorArtFoot) {
  scene.updateMatrixWorld(true);
  ray.setFromCamera(new Native.Vector3(at.x,at.y,at.z).project(camera),camera);
  return need(ray.intersectObject(s,false)[0]);
}
function close(a: number, b: number, why: string) { ok(Math.abs(a-b) < 1e-8, why); }
function assertFoot(s: Sprite, foot: R2ActorArtFoot, expectedU: number, expectedV: number) {
  const r = hit(s,foot), uv = need(r.uv);
  close(r.point.x,foot.x,'ground X'); close(r.point.y,foot.y,'ground Y'); close(r.point.z,foot.z,'ground Z');
  close(uv.x,expectedU,'foot centre U'); close(uv.y,expectedV,'foot centre V');
}
// Sample the actual signed PNG via the CPU sprite and texture transforms.
// This is nearest sampling in the test, not evidence of a WebGL draw.
function texel(s: Sprite, foot: R2ActorArtFoot, px: number, py: number,
  cell: number, pivotX: number, pivotY: number): readonly number[] {
  const p = {x:foot.x + (px+0.5-pivotX)/cell*s.scale.x,
    y:foot.y + (pivotY-py-0.5)/cell*s.scale.y, z:foot.z};
  const t = need(s.material.map);
  eq([t.magFilter,t.minFilter,t.flipY,t.generateMipmaps,t.premultiplyAlpha,t.colorSpace],
    [Native.NearestFilter,Native.NearestFilter,true,false,false,'srgb']);
  t.updateMatrix();
  const uv = t.transformUv(need(hit(s,p).uv));
  const {width,height,data} = t.image, x = Math.floor(uv.x*width), y = Math.floor(uv.y*height);
  ok(x>=0 && x<width && y>=0 && y<height,'sample is in declared original page bounds');
  const i = (y*width+x)*4;
  return [...data.subarray(i,i+4)];
}

test('FND755-1 real atlas binds to an initially detached group, and refuses unsigned assets/no renderer', () => {
  eq(unsupportedRenderer,null); eq(rejected,null); eq(tamperedDecodeCalls,0);
  eq(group.parent,null); eq(group.children.length,0); eq(otherGroup.parent,null);
  scene.add(outside);
  scene.add(group);
  eq(group.parent,scene);
});

test('FND755-2 actual CPU camera proves real adult/child feet and nearest signed atlas texels', () => {
  const first = need(stage.mount(adult,home,2.875));
  const nextFoot = {x:-3.5,y:1.25,z:2.75};
  const second = need(stage.mount(child,nextFoot,3.25));
  try {
    const a = sprite(group,0), b = sprite(group,1);
    eq(a.parent,group); eq(b.parent,group);
    eq(xyz(a.position),xyz(home)); eq(xyz(b.position),xyz(nextFoot));
    assertFoot(a,home,.5,19/128);
    assertFoot(b,nextFoot,.5,19/128);
    // Golden bytes read separately from the original signed art pages. The
    // neighbouring nonuniform texels expose wrong frame or UV orientation.
    eq(texel(a,home,64,60,128,64,109),[74,54,46,255]);
    eq(texel(a,home,63,60,128,64,109),[101,82,70,255]);
    eq(texel(a,home,64.24,60,128,64,109),[74,54,46,255]);
    eq(texel(a,home,64,98,128,64,109)[3],0);
    eq(texel(b,nextFoot,64,60,128,64,109),[156,102,77,255]);
    eq(texel(b,nextFoot,64,61,128,64,109),[104,72,57,255]);
  } finally { stage.unmount(first); stage.unmount(second); }
  eq(group.children.length,0);
});

test('FND755-3 explicit 256px boss frame uses its own art pivot at the same world units', () => {
  const h = need(stage.mount(king,home,2.875));
  try {
    const s = sprite(group,0);
    eq(xyz(s.scale),[2.875,2.875,1]);
    assertFoot(s,home,.5,40/256);
    eq(texel(s,home,128,120,256,128,216),[158,195,108,255]);
    eq(texel(s,home,128,170,256,128,216),[218,229,163,255]);
  } finally { stage.unmount(h); }
});

test('FND755-4 unsupported age, staged pose, left hand, unrelated scope or malformed position do not draw', () => {
  const notStatic = {...adult,source:'legacy-or-projected'} as unknown as R2ActorArtDraw;
  const visualOnly = {status:'ready',stage:'CHILD',visual:{kind:'authored',visualKey:'unbound'}} as unknown as R2ActorArtDraw;
  function absent(draw: R2ActorArtDraw, foot: R2ActorArtFoot, size: number) {
    const accepted = stage.mount(draw,foot,size);
    if (accepted) stage.unmount(accepted);
    eq(accepted,null);
  }
  for (const draw of [
    {...child,look:{...child.look,stage:'TEEN'}}, {...child,look:{...child.look,physicalHand:'left'}},
    {...child,look:{...child.look,pose:'measure'}}, {...king,look:{...king.look,pose:'p1-impact'}}, notStatic, visualOnly,
  ]) absent(draw,home,1);
  for (const size of [NaN,0,Infinity,-1,Number.MAX_VALUE,Number.MIN_VALUE]) absent(child,home,size);
  for (const x of [NaN,Infinity,Number.MAX_VALUE]) absent(child,{...home,x},1);
  eq(group.children.length,0);
});

test('FND755-5 moves and removes only stage-owned placements, disposes shared art once', () => {
  const h = need(stage.mount(adult,home,1)), duplicate = need(stage.mount(adult,home,2));
  const s = sprite(group,0), other = sprite(group,1), neighbour = need(foreign.mount(adult,home,3));
  eq(s.material,other.material);
  eq(foreign.move(h,{x:1,y:2,z:3}),false);
  eq(stage.unmount(neighbour),false);
  eq(stage.move({...h},{x:1,y:2,z:3}),false);
  eq(stage.move(h,{x:NaN,y:2,z:3}),false);
  eq(xyz(s.position),xyz(home));
  const relocated = {x:3,y:4,z:5};
  ok(stage.move(h,relocated)); assertFoot(s,relocated,.5,19/128);
  let material = 0, texture = 0;
  s.material.addEventListener('dispose',()=>{material++;});
  need(s.material.map).addEventListener('dispose',()=>{texture++;});
  ok(stage.unmount(h)); eq(s.parent,null);
  eq(stage.unmount(h),false); eq(stage.move(h,home),false);
  eq([material,texture],[0,0]);
  stage.dispose(); stage.dispose();
  ok(other.parent === null,'disposal must detach its remaining sprite');
  ok(group.parent === null,'disposal must detach its preview group');
  eq(group.children.length,0);
  eq([material,texture],[1,1]);
  eq(outside.parent,scene);
  eq(otherGroup.children.length,1);
  eq(stage.move(duplicate,home),false);
  eq(stage.mount(child,home,1),null);
  foreign.dispose();
});
report('WS-FND-755');

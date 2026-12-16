/** Offline 744: reviewed binary pages -> actual CPU Three materials/sprites. No canvas, game, GL, or network. */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  bindR2ActorAtlas, type R2AtlasDecoded, type R2AtlasBackend, type R2AtlasTexture, type R2AtlasMaterial, type R2AtlasSprite,
} from '../client/src/three/r2_actor_atlas.ts';

// This optional renderer has no declarations in the repo; validate only the
// constructors/constants actually used, and give the adapter the typed port.
interface InstalledThree {
  readonly NearestFilter: number;
  readonly SRGBColorSpace: string;
  readonly DataTexture: new (pixels: Uint8Array, width: number, height: number) => R2AtlasTexture;
  readonly SpriteMaterial: new (opts: {map: R2AtlasTexture; transparent: boolean}) => R2AtlasMaterial;
  readonly Sprite: new (material: R2AtlasMaterial) => R2AtlasSprite;
}
function usable(v: unknown): v is InstalledThree {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  return Number.isInteger(m.NearestFilter) && m.SRGBColorSpace === 'srgb'
    && typeof m.DataTexture === 'function' && typeof m.SpriteMaterial === 'function' && typeof m.Sprite === 'function';
}
const threePackage: string = 'three';
const THREE: unknown = await import(threePackage);
if (!usable(THREE)) throw new Error('The installed Three renderer did not supply the fixture constructors');
const Native = THREE;
const backend: R2AtlasBackend = {
  nearest: Native.NearestFilter,
  sRGB: Native.SRGBColorSpace,
  makeTexture: (pixels,w,h) => new Native.DataTexture(pixels,w,h),
  makeMaterial: (map) => new Native.SpriteMaterial({map,transparent:true}),
  makeSprite: (material) => new Native.Sprite(material),
};
const xy = (v: {x:number;y:number}) => [v.x,v.y];
const xyz = (v: {x:number;y:number;z:number}) => [...xy(v),v.z];

const here = new URL('../assets/r2/actor-atlas-v1/', import.meta.url);
const png = {
  human: readFileSync(new URL('human-flat.png', here)),
  creatures: readFileSync(new URL('creatures.png', here)),
};
const manifest = JSON.parse(readFileSync(new URL('rects.json', here), 'utf8')) as {
  version: string;
  pages: { id: string; filename: string; sha256: string }[];
  frames: { key: string; page: string; rect: { x: number; y: number; w: number; h: number }; foot: { x: number; y: number } }[];
};
function need<T>(v: T | undefined | null): T {
  if (v == null) throw new Error('Expected an exact atlas result');
  return v;
}
// Test-only decoder for the signed, non-interlaced RGBA8 fixtures. Explicit
// output limit: an unexpected PNG can never grow a test allocation unchecked.
function decode(bytes: Uint8Array): R2AtlasDecoded {
  const png = Buffer.from(bytes);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  if (!((width === 512 && height === 512) || (width === 1024 && height === 1024))
    || png[24] !== 8 || png[25] !== 6 || png[28] !== 0) throw new Error('Fixture format');
  const idats: Uint8Array[] = [];
  let cursor = 8;
  while (cursor + 12 <= png.length) {
    const len = png.readUInt32BE(cursor);
    const chunk = png.toString('ascii', cursor + 4, cursor + 8);
    if (cursor + len + 12 > png.length) throw new Error('Truncated PNG');
    if (chunk === 'IDAT') idats.push(png.subarray(cursor + 8, cursor + 8 + len));
    cursor += len + 12;
    if (chunk === 'IEND') break;
  }
  const stride = width * 4, bound = (stride + 1) * height;
  const raw = inflateSync(Buffer.concat(idats), { maxOutputLength: bound });
  if (raw.length !== bound) throw new Error('Inflate size');
  const rgba = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const ri = y * (stride + 1), row = y * stride, mode = raw[ri]!;
    if (mode > 4) throw new Error('Unexpected PNG filter');
    for (let x = 0; x < stride; x += 1) {
      const a = x >= 4 ? rgba[row + x - 4]! : 0;
      const b = y > 0 ? rgba[row + x - stride]! : 0;
      const c = y > 0 && x >= 4 ? rgba[row + x - stride - 4]! : 0;
      const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
      const paeth = da <= db && da <= dc ? a : db <= dc ? b : c;
      rgba[row + x] = raw[ri + 1 + x]! + (mode === 0 ? 0 : mode === 1 ? a : mode === 2 ? b : mode === 3 ? ((a + b) >> 1) : paeth);
    }
  }
  return {width,height,rgba};
}
const fixtures: R2AtlasDecoded[] = [];
const atlas = need(await bindR2ActorAtlas(manifest, png, (bytes) => {
  const page = decode(bytes);
  fixtures.push(page);
  return page;
},backend));
const view = { stage: 'CHILD', look: 'kiln', direction: 'W', pose: 'idle', physicalHand: 'right' } as const;
const tide = { stage: 'ADULT', look: 'tide', direction: 'S', pose: 'idle', physicalHand: null } as const;
const ordinary = { kind: 'berry-jelly', pose: 'idle', sample: 0 } as const;
const getMap = (s: R2AtlasSprite): R2AtlasTexture => need(s.material.map);
const imageOf = (t: R2AtlasTexture) => t.image as R2AtlasDecoded & { readonly data: Uint8Array };
const bind = (m: unknown, bytes = png) => bindR2ActorAtlas(m, bytes, decode, backend);

test('FND744-1 actual signed PNGs bind nearest/sRGB/non-mip CPU images, exact units and scene anchor', () => {
  const h = need(atlas.human(view, 2.75));
  const c = need(atlas.creature(ordinary, 1.33));
  ok(h instanceof Native.Sprite && c instanceof Native.Sprite);
  const t = getMap(h), beast = getMap(c);
  eq([imageOf(t).width, imageOf(t).height, imageOf(t).data.length], [512,512,1_048_576]);
  eq([imageOf(beast).width, imageOf(beast).height, imageOf(beast).data.length], [1024,1024,4_194_304]);
  ok(imageOf(t).data.some((v,i) => i%4===3 && v===255), 'data really came from nonempty translucent RGBA art');
  for (const page of [t, beast]) {
    eq([page.magFilter,page.minFilter,page.colorSpace,page.flipY,page.generateMipmaps,page.premultiplyAlpha],
      [Native.NearestFilter,Native.NearestFilter,Native.SRGBColorSpace,true,false,false]);
  }
  eq(xyz(h.scale), [2.75,2.75,1]);
  eq(xy(h.center), [.5,.1484375]);
  eq(xy(t.offset), [.75,0]);
  eq(xy(t.repeat), [.25,.25]);
  eq(xy(c.center), [.5,.1875]);
});

test('FND744-2 mixed idle creatures use explicit 128/256 rectangle and page size with actual UV/feet', () => {
  const ordinaryMap = getMap(need(atlas.creature(ordinary, 1)));
  const elite = need(atlas.creature({kind:'foldback',pose:'idle',sample:0}, 1.25));
  const boss = need(atlas.creature({kind:'jelly-king',pose:'idle',sample:0}, 4));
  eq(xy(ordinaryMap.offset),[0,.875]);
  eq(xy(getMap(elite).offset),[.5,.875]);
  eq(xy(getMap(elite).repeat),[.125,.125]);
  eq(xy(getMap(boss).offset),[0,.25]);
  eq(xy(getMap(boss).repeat),[.25,.25]);
  eq(xy(boss.center),[.5,.15625]);
  eq(xyz(boss.scale),[4,4,1],'texture frame width must not turn into world size');
});

test('FND744-3 frames share an owned page Source without sharing mutable UV view; decoded bytes are isolated', () => {
  const a=need(atlas.human(tide,2));
  const b=need(atlas.human(view,2));
  eq(need(atlas.human(view,1)).material,b.material);
  const first=getMap(a),second=getMap(b),creature=getMap(need(atlas.creature(ordinary,1)));
  ok(first!==second && first.source===second.source && first.source!==creature.source);
  eq(xy(first.offset),[0,.75]);
  eq(xy(second.offset),[.75,0]);
  need(fixtures[0]).rgba.fill(0);
  ok(imageOf(first).data.some((b,i) => i%4===3&&b>0),'caller decoder buffer must not alias the bound atlas');
});

test('FND744-4 no wrong-age substitute, unsupported look/hand/pose, or staged art is made available', () => {
  for (const r of [
    { ...view, stage:'TEEN' }, {...view, stage:'RETIRED'}, {...view, look:'foreign'}, {...view, pose:'measure'},
    {...view, direction:'NE'}, {...view, physicalHand:'left'}, {...view, physicalHand:null},
  ]) eq(atlas.human(r,3),null);
  eq(atlas.human(view,0),null);
  eq(atlas.human(view,Infinity),null);
  for (const r of [
    {...ordinary,pose:'windup'}, {...ordinary,pose:'recover'}, {...ordinary,sample:3},
    {...ordinary,sample:1.8}, {...ordinary,kind:'811'}, {...ordinary,kind:'toString'},
    {kind:'jelly-king',pose:'p1-impact',sample:0}, {kind:'jelly-king',pose:'idle',sample:2},
  ]) eq(atlas.creature(r,1),null);
});

const edits: [string,(m: typeof manifest)=>void][] = [
 ['other schema', (m) => { m.version='legacy'; }],
 ['external path',(m)=>{m.pages[0]!.filename='other.png';}],
 ['unknown digest',(m)=>{m.pages[0]!.sha256='0'.repeat(64);}],
 ['wrong actor rectangle',(m)=>{m.frames[0]!.rect.x=128;}],
 ['wrong foot',(m)=>{m.frames[0]!.foot.y=104;}],
 ['new staged slot',(m)=>{m.frames[23]!.key='jelly-king.p1-windup.00';}],
 ['duplicate frame',(m)=>{m.frames[1]=m.frames[0]!;}],
 ['missing record',(m)=>{m.frames.pop();}],
 ['extra unknown metadata',(m)=>{m.frames.push(m.frames[0]!);}],
];
const changed = await Promise.all(edits.map(async ([why,edit]) => {
  const copy = structuredClone(manifest);
  edit(copy);
  return [why, await bind(copy)] as const;
}));
const notSigned = Uint8Array.from(png.human);
notSigned[notSigned.length - 2] = notSigned[notSigned.length - 2]! ^ 1;
let corruptDecode = 0;
const wrongBytes = await bindR2ActorAtlas(manifest,{...png,human:notSigned},()=>{corruptDecode++;throw Error('tampered first image must not decode');},backend);
let badDimension = 0;
const wrongSize = await bindR2ActorAtlas(manifest,png,(bytes)=>{badDimension++;return {...decode(bytes),width:1024};},backend);
let badEdge = 0;
const gutter = await bindR2ActorAtlas(manifest,png,(bytes)=>{badEdge++;const a=decode(bytes);a.rgba[3]=255;return a;},backend);

test('FND744-5 reordered/malformed pack or tampered bytes, decode shape and alpha rim fail closed', () => {
  for (const [why,result] of changed) eq(result,null,why);
  eq(wrongBytes,null);eq(corruptDecode,0);
  eq(wrongSize,null);eq(badDimension,1);
  eq(gutter,null);eq(badEdge,1);
});

test('FND744-6 disposing the owned adapter clears cached materials exactly once and refuses new views', () => {
  const a=need(atlas.human(tide,1));
  let material=0;
  let view=0;
  a.material.addEventListener('dispose',()=>{material++;});
  getMap(a).addEventListener('dispose',()=>{view++;});
  atlas.dispose();
  atlas.dispose();
  eq([material,view],[1,1]);
  eq(atlas.human(tide,1),null);
  eq(atlas.creature(ordinary,1),null);
});
report('WS-FND-744');

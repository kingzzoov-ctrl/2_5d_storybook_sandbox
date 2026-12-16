/** Offline real signed R2 art -> owned CPU Three sprite. No browser, GL,
 * game authority, room, launch, or device performance result.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  bindR2LayeredActorArt, type R2LayeredArtDraw, type R2LayeredArtFiles,
  type R2LayeredArtFoot, type R2LayeredArtView,
} from '../client/src/three/r2_layered_actor_art.ts';
import type { R2AtlasDecoded, R2AtlasMaterial, R2AtlasSprite, R2AtlasTexture } from '../client/src/three/r2_actor_atlas.ts';

interface XY { readonly x:number; readonly y:number }
interface XYZ extends XY { readonly z:number }
interface Vector extends XYZ { set(x:number,y:number,z:number):unknown; project(camera:Node3):Vector }
interface Node3 { readonly position:Vector; readonly parent:Node3|null; updateMatrixWorld(force:boolean):void }
interface Scene extends Node3 { add(o:Node3):void; readonly children:readonly Node3[] }
interface Tex extends R2AtlasTexture {
  readonly image:{readonly data:Uint8Array;readonly width:number;readonly height:number};
  updateMatrix():void;
  transformUv(uv:XY):XY;
}
interface NativeSprite extends R2AtlasSprite,Node3 {
  readonly material:R2AtlasMaterial & { readonly map:Tex|null };
}
interface FixtureThree {
  readonly NearestFilter:number;
  readonly Scene:new()=>Scene;
  readonly Group:new()=>Node3;
  readonly Sprite:new(m:R2AtlasMaterial)=>NativeSprite;
  readonly OrthographicCamera:new(l:number,r:number,t:number,b:number,n:number,f:number)=>Node3;
  readonly Vector3:new(x:number,y:number,z:number)=>Vector;
  readonly Raycaster:new()=>{setFromCamera(v:XY,c:Node3):void;
    intersectObject(o:Node3,recursive:boolean):readonly {readonly point:XYZ; readonly uv?:XY}[]};
}
function installed(v:unknown):v is FixtureThree {
  if (typeof v!=='object' || v===null) return false;
  const t=v as Record<string,unknown>;
  return Number.isInteger(t.NearestFilter)
    && ['Scene','Group','Sprite','OrthographicCamera','Vector3','Raycaster'].every(k=>typeof t[k]==='function');
}
const packageName:string='three';
const optional:unknown=await import(packageName);
if (!installed(optional)) throw new Error('Three fixture primitives unavailable');
const Native=optional;
function need<T>(value:T|null|undefined):T {
  if (value==null) throw new Error('Expected a bound, reviewed art view');
  return value;
}
const assets=new URL('../art/r2/source/humanoids/',import.meta.url);
const known:R2LayeredArtFiles={
  back:{manifest:readFileSync(new URL('composition/v1/neutral-backing-front-v1.json',assets)),
    png:readFileSync(new URL('composition/v1/neutral-backing-front-v1.png',assets))},
  face:{manifest:readFileSync(new URL('face-components/v1/r2-face-components-v1.json',assets)),
    png:readFileSync(new URL('face-components/v1/r2-face-components-alpha-v1.png',assets))},
};

// Test-only decoder for the real approved straight RGBA8 pages, not a
// substitute for browser bitmap/readback or a new supported PNG profile.
function decode(png:Uint8Array):R2AtlasDecoded {
  const b=Buffer.from(png), w=b.readUInt32BE(16), h=b.readUInt32BE(20);
  if (w!==512 || (h!==512 && h!==256) || b[24]!==8 || b[25]!==6 || b[28]!==0) throw new Error('Wrong fixture PNG');
  const idat:Uint8Array[]=[];
  for (let i=8;i+12<=b.length;) {
    const n=b.readUInt32BE(i), tag=b.toString('ascii',i+4,i+8);
    if (i+12+n>b.length) throw new Error('Truncated fixture PNG');
    if (tag==='IDAT') idat.push(b.subarray(i+8,i+8+n));
    i+=12+n;
    if (tag==='IEND') break;
  }
  const stride=w*4, size=(stride+1)*h, data=inflateSync(Buffer.concat(idat),{maxOutputLength:size});
  if (data.length!==size) throw new Error('Wrong PNG inflate size');
  const rgba=new Uint8Array(stride*h);
  for (let y=0;y<h;y++) {
    const line=y*stride, k=line+y, mode=data[k]!;
    if (mode>4) throw new Error('Unknown PNG row filter');
    for (let x=0;x<stride;x++) {
      const l=x<4?0:rgba[line+x-4]!, u=y===0?0:rgba[line+x-stride]!,
        c=y===0 || x<4?0:rgba[line+x-stride-4]!;
      const dl=Math.abs(u-c), du=Math.abs(l-c), dc=Math.abs(l+u-2*c);
      const paeth=dl<=du && dl<=dc?l:du<=dc?u:c;
      rgba[line+x]=data[k+1+x]!+(mode===0?0:mode===1?l:mode===2?u:mode===3?(l+u)>>1:paeth);
    }
  }
  return {width:w,height:h,rgba};
}
const bind=(f=known)=>bindR2LayeredActorArt(Native,f,decode);
const art=need(await bind());
const source='r2-reviewed-layered-art@1' as const;
const adult={source,stage:'ADULT',direction:'S',pose:'idle',mouth:'rest-01'} as const;
const child={...adult,stage:'CHILD'} as const;
const step={...child,direction:'E'} as const;
const north={...adult,direction:'N',mouth:null} as const;
const foot={x:2.125,y:1.25,z:-3.5} as const;
const worldSize=2.875;
function sprite(view:R2LayeredArtView):NativeSprite {
  if (!(view.sprite instanceof Native.Sprite)) throw new Error('A real Three.Sprite was required');
  return view.sprite;
}
function map(v:R2LayeredArtView) { return need(sprite(v).material.map); }
const pixel=(r:Uint8Array,x:number,y:number) => [...r.subarray((y*128+x)*4,(y*128+x)*4+4)];
const xyz=(v:XYZ)=>[v.x,v.y,v.z];

const pending={back:{manifest:Uint8Array.from(known.back.manifest),png:Uint8Array.from(known.back.png)},
  face:{manifest:Uint8Array.from(known.face.manifest),png:Uint8Array.from(known.face.png)}};
const originalViews:Uint8Array[]=[];
const aliasTask=bindR2LayeredActorArt(Native,pending,(bytes)=>{
  const page=decode(bytes); originalViews.push(page.rgba);return page;
});
for (const p of Object.values(pending)) {p.manifest.fill(0);p.png.fill(0);}
const isolated=need(await aliasTask);
for (const buffer of originalViews) buffer.fill(0);

test('FND768-1 copies both real manifests and PNGs before awaiting, and owns decoded pixels',()=>{
  eq(originalViews.length,2);
  const v=need(isolated.createView(adult,foot,worldSize)), t=map(v);
  eq([t.image.width,t.image.height,t.image.data.length],[128,128,65536]);
  eq(pixel(t.image.data,70,23),[96,66,54,255]);
  isolated.dispose();
});

function probe(s:NativeSprite,scene:Scene,point:XYZ) {
  const camera=new Native.OrthographicCamera(-10,10,10,-10,0.1,80);
  camera.position.set(0,0,24);
  camera.updateMatrixWorld(true);scene.updateMatrixWorld(true);
  const ray=new Native.Raycaster();
  ray.setFromCamera(new Native.Vector3(point.x,point.y,point.z).project(camera),camera);
  return need(ray.intersectObject(s,false)[0]);
}
function close(a:number,b:number,label:string){ok(Math.abs(a-b)<1e-8,label);}
function nearest(v:R2LayeredArtView, scene:Scene, px:number,py:number){
  const s=sprite(v), a=map(v);
  const point={x:foot.x+(px+.5-64)*worldSize/128,
    y:foot.y+(109-py-.5)*worldSize/128,z:foot.z};
  a.updateMatrix();
  const uv=a.transformUv(need(probe(s,scene,point).uv));
  return pixel(a.image.data,Math.floor(uv.x*128),Math.floor(uv.y*128));
}

test('FND768-2 real CPU sprite puts authored feet at requested world point; actual fore hair covers brows',()=>{
  const scene=new Native.Scene(), v=need(art.createView(adult,foot,worldSize));
  try {
    const s=sprite(v), a=map(v);
    eq(s.parent,null);scene.add(s);
    eq(xyz(s.position),xyz(foot));eq(xyz(s.scale),[worldSize,worldSize,1]);
    eq([a.magFilter,a.minFilter,a.flipY,a.generateMipmaps,a.premultiplyAlpha,a.colorSpace],
      [Native.NearestFilter,Native.NearestFilter,true,false,false,'srgb']);
    const r=probe(s,scene,foot), uv=need(r.uv);
    close(r.point.x,foot.x,'foot X');close(r.point.y,foot.y,'foot Y');close(r.point.z,foot.z,'foot Z');
    close(uv.x,.5,'pinned foot U');close(uv.y,19/128,'pinned foot V');
    // Independent decode audited the actual signed inputs at (70,23):
    // bare [215,155,113,255], brow [116,76,60,243], hair [73,52,46,132].
    // Putting the brow in front would yield [117,77,61,255].
    eq(nearest(v,scene,70,23),[96,66,54,255]);
    eq(nearest(v,scene,70.2,23),[96,66,54,255]);
    eq(nearest(v,scene,71,23),[97,68,56,255]);
  } finally {v.detach();}
  eq(scene.children.length,0);
});

test('FND768-3 real phase/direction/crop, four slots, and a mouth-only change; rear is face-free',()=>{
  const views=[child,{...child,mouth:'smile-01'},step,north].map(d=>need(art.createView(d,foot,worldSize)));
  try {
    const [rest,smile,e,n]=views.map(x=>map(x).image.data);
    eq(pixel(e!,74,40),[86,60,51,255]);
    // Each slot has real ink. The surrounding skin is still the signed child
    // palette rather than pixels from an adult or the old whole face plate.
    eq(pixel(rest!,69,45),[66,46,42,255]); // eye
    eq(pixel(rest!,63,47),[140,79,61,255]); // independently sampled nose over child skin
    eq(pixel(rest!,64,52),[181,121,96,255]); // rest mouth
    const p=rest!, q=smile!;
    const changed:XY[]=[];
    for (let y=0;y<128;y++) for (let x=0;x<128;x++) {
      const i=(y*128+x)*4;
      if ([0,1,2,3].some(c=>p[i+c]!==q[i+c])) changed.push({x,y});
    }
    eq(changed.length,31);
    ok(changed.every(({x,y})=>x>=60 && x<=67 && y>=49 && y<=53),'only the approved mouth area changes');
    eq(pixel(n!,64,23),[162,116,80,255]); // actual rear hair, no fallback face
    eq(pixel(p,0,0),[0,0,0,0]);
  } finally {for(const v of views)v.detach();}
});

const changed=(v:Uint8Array)=>{const r=Uint8Array.from(v);r[r.length-2]=r[r.length-2]!^1;return r;};
const edits:R2LayeredArtFiles[]=[
  {...known,back:{...known.back,manifest:changed(known.back.manifest)}},
  {...known,back:{...known.back,png:changed(known.back.png)}},
  {...known,face:{...known.face,manifest:changed(known.face.manifest)}},
  {...known,face:{...known.face,png:changed(known.face.png)}},
  {back:known.face,face:known.back},
];
let unapprovedDecode=0;
const rejected=await Promise.all(edits.map(f=>bindR2LayeredActorArt(Native,f,()=>{
  unapprovedDecode++;throw new Error('Tampered art must not reach decoder');
})));
const wrongRect=await bindR2LayeredActorArt(Native,known,bytes=>{
  const p=decode(bytes);return p.height===256?{...p,height:512}:p;
});
const dirtyRim=await bindR2LayeredActorArt(Native,known,bytes=>{
  const p=decode(bytes);if(p.height===256)p.rgba[3]=255;return p;
});
const unavailable=await bindR2LayeredActorArt({},known,decode);
test('FND768-4 tamper, stale/mixed pages, invalid decoded dimensions or alpha rim never present art',()=>{
  for(const x of rejected)eq(x,null);
  eq(unapprovedDecode,0);eq(wrongRect,null);eq(dirtyRim,null);eq(unavailable,null);
});

test('FND768-5 no missing-stage fallback, legacy projection, arbitrary slots, or invalid scale',()=>{
  const incompatible=[
    {...adult,stage:'TEEN'}, {...adult,direction:'SW'}, {...adult,pose:'measure'},
    {...adult,mouth:'other'}, {...adult,mouth:null}, {...north,mouth:'smile-01'},
    {...adult,actorId:'not-art'}, {...adult,source:'legacy-or-authorized-projection'},
  ];
  function absent(r:R2LayeredArtDraw,p:R2LayeredArtFoot,size:number){
    const v=art.createView(r,p,size); if(v)v.detach();eq(v,null);
  }
  for(const r of incompatible)absent(r as R2LayeredArtDraw,foot,1);
  for(const n of [NaN,Infinity,0,-1,Number.MAX_VALUE,Number.MIN_VALUE])absent(adult,foot,n);
  for(const z of [NaN,Infinity,Number.MAX_VALUE])absent(child,{...foot,z},1);
});

test('FND768-6 exactly 14 allowed variants; detach and disposal affect only owned views and shared art',()=>{
  const scenes=new Native.Scene(), outside=new Native.Group();
  scenes.add(outside);
  const variants=new Set<Tex>(), handles:R2LayeredArtView[]=[];
  for(const stage of ['ADULT','CHILD'])for(const direction of ['S','E','N','W']){
    for(const mouth of direction==='N'?[null]:['rest-01','smile-01']){
      const v=need(art.createView({...adult,stage,direction,mouth},foot,2));
      scenes.add(sprite(v));variants.add(map(v));handles.push(v);
    }
  }
  eq(variants.size,14);
  const same=need(art.createView(adult,foot,1)), first=need(handles[0]);
  scenes.add(sprite(same));
  ok(map(same)===map(first) && sprite(same)!==sprite(first));
  let releasedTex=0,releasedMaterial=0;
  for(const v of handles){
    map(v).addEventListener('dispose',()=>{releasedTex++;});
    sprite(v).material.addEventListener('dispose',()=>{releasedMaterial++;});
  }
  same.detach();same.detach();
  eq(sprite(same).parent,null);eq([releasedTex,releasedMaterial],[0,0]);
  art.dispose();art.dispose();
  eq([releasedTex,releasedMaterial],[14,14]);
  for(const v of handles)ok(sprite(v).parent===null,'pack detaches owned view');
  ok(outside.parent===scenes && scenes.children.length===1,'outside is untouched');
  eq(art.createView(adult,foot,1),null);
});
report('WS-FND-768');

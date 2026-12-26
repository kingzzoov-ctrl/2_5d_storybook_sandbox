/** Render the real signed Creek landmarks over #772's original public
 * projection. This is a CPU-only offline fixture, not a player session.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {inflateSync} from 'node:zlib';
import type {R2AtlasDecoded} from '../client/src/three/r2_actor_atlas.ts';
import {buildR2CreekCourierWayfindingStage} from '../client/src/three/r2_creek_courier_wayfinding_stage.ts';
import {mountDawnCreekTerrainStage} from '../client/src/three/r2_dawn_creek_terrain_stage.ts';
import {buildDawnCreekSceneArtData} from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[WS-FND-828] ${gatePassed}/${gateTotal} 通过`));

type XY={x:number;y:number};
type Position=XY&{z:number;set(x:number,y:number,z:number):unknown};
type Disposable={addEventListener(type:'dispose',f:()=>void):void};
type Node={name:string;readonly parent:Node|null;readonly children:Node[];readonly position:Position;
  readonly scale:Position;add(...objects:Node[]):void;updateMatrixWorld(force:boolean):void};
type Group=Node&Parameters<typeof mountDawnCreekTerrainStage>[2]['creek-bay'];
type Tex=Disposable&{readonly image:{data:Uint8Array;width:number;height:number};
  readonly magFilter:number; readonly minFilter:number; readonly flipY:boolean;readonly colorSpace:string;
  readonly generateMipmaps:boolean;readonly premultiplyAlpha:boolean;transformUv(uv:XY):XY};
type Mat=Disposable&{readonly map:Tex;readonly transparent:boolean;readonly depthWrite:boolean};
type Sprite=Node&{readonly center:XY;readonly material:Mat};
type Batch=Node&{readonly isInstancedMesh:true;readonly count:number;readonly instanceMatrix:{array:Float32Array}};
type Three={
  Group:new()=>Group;Sprite:new(m:Mat)=>Sprite;
  DataTexture:new(pixels:Uint8Array,w:number,h:number)=>Tex;
  SpriteMaterial:new(options:{map:Tex;transparent:true;depthWrite:false})=>Mat;
  OrthographicCamera:new(l:number,r:number,t:number,b:number,n:number,f:number)=>Node;
  Raycaster:new()=>{setFromCamera(v:XY,c:Node):void;intersectObject(o:Node,recursive:boolean):readonly {uv?:XY}[]};
  NearestFilter:number;
};
const pkg:string='three', three:Three=await import(pkg);
const assets=new URL('../art/r2/source/environments/creek-bay/courier-wayfinding/v1/',import.meta.url);
const png=readFileSync(new URL('r2-creek-courier-alpha-v1.png',assets));
const manifest=readFileSync(new URL('r2-creek-courier-art-v1.json',assets));
const mode='r2-creek-courier-detached-wayfinding@1';
const data=buildDawnCreekSceneArtData();

function decode(bytes:Uint8Array):R2AtlasDecoded {
  const b=Buffer.from(bytes),width=b.readUInt32BE(16),height=b.readUInt32BE(20),cols=width*4;
  assert.deepEqual([width,height,b[24],b[25],b[28]],[512,512,8,6,0]);
  const chunks:Uint8Array[]=[];
  for(let i=8;i+12<=b.length;) {
    const n=b.readUInt32BE(i), kind=b.toString('ascii',i+4,i+8);
    assert.ok(i+12+n<=b.length);
    if(kind==='IDAT')chunks.push(b.subarray(i+8,i+8+n));
    if(kind==='IEND')break;
    i+=12+n;
  }
  const length=(cols+1)*height,buf=inflateSync(Buffer.concat(chunks),{maxOutputLength:length});
  assert.equal(buf.length,length);
  const rgba=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<cols;x++){
    const i=y*cols+x,r=y*(cols+1),filter=buf[r]!;
    const l=x<4?0:rgba[i-4]!,a=y===0?0:rgba[i-cols]!,c=y===0||x<4?0:rgba[i-cols-4]!;
    const dl=Math.abs(a-c),da=Math.abs(l-c),dc=Math.abs(l+a-2*c);
    const paeth=dl<=da&&dl<=dc?l:da<=dc?a:c;
    assert.ok(filter<=4);
    rgba[i]=buf[r+x+1]!+(filter===0?0:filter===1?l:filter===2?a:filter===3?(l+a)>>1:paeth);
  }
  return {width,height,rgba};
}
const build=()=>buildR2CreekCourierWayfindingStage(mode,three,data,manifest,png,decode);
const fixtures=[
  ['workshop-board',26,15,128,110,[247,231,182,255],180,164,.66,.69],
  ['echo-post-board',36,48,130,145,[56,62,75,255],183,119,.66,.69],
  ['fork-lantern',36,44,126,179,[236,211,156,255],88,64,.23,.72],
  ['upper-gate-handoff-board',58,23,126,123,[228,213,165,255],105,148,.66,.69],
] as const;
function need<T>(x:T|null|undefined):T {assert.ok(x!=null);return x;}
function group(x:unknown):Group {assert.ok(x instanceof three.Group);return x;}
function sprite(x:unknown):Sprite {assert.ok(x instanceof three.Sprite);return x;}
function child(n:Node,name:string):Node {return need(n.children.find(c=>c.name===name));}
function batch(v:Node):Batch {
  assert.ok('isInstancedMesh' in v&&v.isInstancedMesh===true);
  return v as Batch;
}
const draw=(root:Node,r:'dawn-town'|'creek-bay')=>child(root,r+':authored-baseline');
const overlay=(root:Node)=>child(root,'creek-bay:courier-wayfinding');
const vec=(v:Position)=>[v.x,v.y,v.z];
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
function sample(t:Tex,u:number,v:number) {
  const i=(Math.floor(v*t.image.height)*t.image.width+Math.floor(u*t.image.width))*4;
  return [...t.image.data.subarray(i,i+4)];
}
function atPixel(t:Tex,x:number,y:number) {
  return sample(t,(x+.5)/256,1-(y+.5)/256);
}

test('FND828 real #772 meshes are identical except four Creek marker shells, with the true road below them and no duplicate sprites',async()=>{
  const oldRoots={'dawn-town':new three.Group(),'creek-bay':new three.Group()};
  const old=mountDawnCreekTerrainStage(three,data,oldRoots), fresh=await build();
  try {
    const oldCreek=draw(oldRoots['creek-bay'],'creek-bay'), creek=group(fresh.roots['creek-bay']);
    const newCreek=draw(creek,'creek-bay'), outer=overlay(creek);
    const town=draw(group(fresh.roots['dawn-town']),'dawn-town');
    const originalTown=draw(oldRoots['dawn-town'],'dawn-town');
    const excluded=['board-post','board-panel','lamp-post','lamp-cap'];
    assert.deepEqual(newCreek.children.map(n=>n.name),oldCreek.children.map(n=>n.name).filter(k=>!excluded.includes(k)));
    assert.equal(batch(child(oldCreek,'board-panel')).count,3);
    assert.equal(batch(child(oldCreek,'lamp-cap')).count,1);
    for(const n of newCreek.children) {
      const ox=batch(child(oldCreek,n.name)),nx=batch(n);
      assert.equal(nx.count,ox.count);
      assert.deepEqual(nx.instanceMatrix.array,ox.instanceMatrix.array); // includes road, bridge, water, barrier and plugs
    }
    for(const n of originalTown.children) {
      assert.deepEqual(batch(child(town,n.name)).instanceMatrix.array,batch(n).instanceMatrix.array);
    }
    assert.deepEqual(town.children.map(n=>n.name),originalTown.children.map(n=>n.name));
    assert.equal(outer.children.length,4);
    const touched=[...fixtures].map(([name,x,y])=>{
      const s=sprite(child(outer,name));
      assert.deepEqual(vec(s.position),[x+.5,y+.5,0]);
      return data.creek.marks[y*96+x];
    });
    assert.deepEqual(touched,['board','board','lamp','board']);
    assert.equal(data.creek.marks[21*96+57],'road');
    assert.ok(!outer.children.some(n=>n.position.x===57.5&&n.position.y===21.5));
  } finally {old.dispose();fresh.dispose();}
});

test('FND828 verified original alpha colors, painted aspect, true feet and native CPU Three raycast',async()=>{
  const stage=await build(), root=group(stage.roots['creek-bay']);
  try {
    const have=new Set<Tex>();
    for(const [name,,,px,py,expected,w,h,limitW,limitH] of fixtures) {
      const s=sprite(child(overlay(root),name)), m=s.material, t=m.map;
      have.add(t);
      const size=256*Math.min(limitW/w,limitH/h);
      assert.deepEqual(vec(s.scale),[size,size,1]);
      assert.deepEqual([s.center.x,s.center.y],[.5,.1875]);
      assert.deepEqual([t.image.width,t.image.height,t.image.data.byteLength],[256,256,262144]);
      assert.deepEqual([t.minFilter,t.magFilter,t.flipY,t.generateMipmaps,t.premultiplyAlpha,t.colorSpace],
        [three.NearestFilter,three.NearestFilter,false,false,false,'srgb']);
      assert.deepEqual([m.transparent,m.depthWrite],[true,false]);
      assert.deepEqual(atPixel(t,px,py),expected);assert.equal(sample(t,.01,.01)[3],0);
    }
    assert.equal(have.size,4);assert.equal([...have].reduce((n,t)=>n+t.image.data.length,0),1048576);
    const s=sprite(child(overlay(root),'upper-gate-handoff-board'));
    const camera=new three.OrthographicCamera(-1,1,1,-1,.1,20);
    camera.position.set(s.position.x,s.position.y,6);camera.updateMatrixWorld(true);root.updateMatrixWorld(true);
    const ray=new three.Raycaster(), at=(xy:XY)=>{
      ray.setFromCamera(xy,camera);
      return need(need(ray.intersectObject(s,false)[0]).uv);
    };
    const anchor=at({x:0,y:0});
    near(anchor.x,.5);near(anchor.y,.1875);
    const u=126.5/256,v=1-123.5/256;
    const hit=at({x:(u-s.center.x)*s.scale.x,y:(v-s.center.y)*s.scale.y});
    const uv=s.material.map.transformUv(hit);
    near(uv.x,u);near(uv.y,v);
    assert.deepEqual(sample(s.material.map,uv.x,uv.y),[228,213,165,255]);
  } finally {stage.dispose();}
});

test('FND828 wrong site or original bytes and an invalid decode fail before Three allocations',async()=>{
  let decoded=0,groups=0;
  class Counter extends three.Group{constructor(){super();groups++;}}
  const backend={...three,Group:Counter}, count=(bytes:Uint8Array)=>{decoded++;return decode(bytes);};
  const badMap={...data,creek:{...data.creek,marks:[...data.creek.marks]}};
  badMap.creek.marks[44*96+36]='board';
  await assert.rejects(buildR2CreekCourierWayfindingStage(mode,backend,badMap,manifest,png,count),/Missing authored/);
  const badM=Buffer.from(manifest),badP=Buffer.from(png);
  badM[14]^=1;badP[badP.length-1]^=1;
  await assert.rejects(buildR2CreekCourierWayfindingStage(mode,backend,data,badM,png,count),/digest mismatch/);
  await assert.rejects(buildR2CreekCourierWayfindingStage(mode,backend,data,manifest,badP,count),/digest mismatch/);
  assert.deepEqual([decoded,groups],[0,0]);
  await assert.rejects(buildR2CreekCourierWayfindingStage(mode,backend,data,manifest,png,b=>({...decode(b),width:511})),/Wrong Creek art RGBA/);
  await assert.rejects(buildR2CreekCourierWayfindingStage(mode,backend,data,manifest,png,b=>{const r=decode(b);r.rgba[3]=255;return r;}),/Unexpected Creek art alpha rim/);
  assert.equal(groups,0);
});

test('FND828 mounts own snapshots and dispose only native resources of the requested detached roots',async()=>{
  const m=Buffer.from(manifest),p=Buffer.from(png), mutable={...data,creek:{...data.creek,marks:[...data.creek.marks]}};
  const seen:R2AtlasDecoded[]=[];
  const pending=buildR2CreekCourierWayfindingStage(mode,three,mutable,m,p,b=>{const a=decode(b);seen.push(a);return a;});
  m.fill(0);p.fill(0);mutable.creek.marks[15*96+26]='wall';
  const a=await pending,b=await build();
  need(seen[0]).rgba.fill(0);
  const aRoot=group(a.roots['creek-bay']), bRoot=group(b.roots['creek-bay']);
  const container=new three.Group(),sentinel=new three.Group();
  container.add(sentinel,group(a.roots['dawn-town']),aRoot,bRoot);
  const aArt=overlay(aRoot), bArt=overlay(bRoot), aMaterial=sprite(child(aArt,'workshop-board')).material;
  const bMaterial=sprite(child(bArt,'workshop-board')).material;
  let textures=0,materials=0,other=0;
  for(const n of aArt.children){const m=sprite(n).material;m.addEventListener('dispose',()=>materials++);m.map.addEventListener('dispose',()=>textures++);}
  bMaterial.map.addEventListener('dispose',()=>other++);
  try {
    assert.notEqual(aMaterial.map,bMaterial.map);assert.notEqual(aMaterial.map.image.data,bMaterial.map.image.data);
    assert.deepEqual(atPixel(aMaterial.map,128,110),[247,231,182,255]);
    a.dispose();a.dispose();
    assert.deepEqual([textures,materials,other],[4,4,0]);assert.deepEqual(container.children,[sentinel,bRoot]);
    assert.deepEqual(atPixel(bMaterial.map,128,110),[247,231,182,255]);
  } finally {a.dispose();b.dispose();}
  assert.equal(other,1);assert.deepEqual(container.children,[sentinel]);
});

test('FND828 partial real sprite mount failure unwinds every already created art handle',async()=>{
  let textures=0,materials=0,calls=0;
  class WatchedTexture extends three.DataTexture{
    constructor(...p:ConstructorParameters<Three['DataTexture']>){super(...p);this.addEventListener('dispose',()=>textures++);}
  }
  class WatchedMaterial extends three.SpriteMaterial{
    constructor(...p:ConstructorParameters<Three['SpriteMaterial']>){super(...p);this.addEventListener('dispose',()=>materials++);}
  }
  class Stop extends three.Sprite{
    constructor(...p:ConstructorParameters<Three['Sprite']>){super(...p);if(++calls===3)throw new Error('controlled sprite construction interruption');}
  }
  await assert.rejects(buildR2CreekCourierWayfindingStage(mode,{...three,DataTexture:WatchedTexture,SpriteMaterial:WatchedMaterial,Sprite:Stop},
    data,manifest,png,decode),/controlled sprite construction interruption/);
  assert.deepEqual([calls,textures,materials],[3,3,3]);
});

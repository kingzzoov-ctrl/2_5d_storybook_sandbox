/** Actual signed PNG and native CPU Three over the same Dawn fixture body.
 * No browser/GPU/device, active entry, or production ledger is involved.
 */
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import type { R2AtlasDecoded } from '../client/src/three/r2_actor_atlas.ts';
import { bindR2DawnStarterPropArt, makeR2DawnStarterPropSprites } from '../client/src/three/r2_dawn_starter_prop_art.ts';
import { mountDawnStarterEconomySceneView } from '../client/src/three/r2_dawn_starter_economy_scene_view.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { dawnStarterEconomyVisualOf, installDawnStarterEconomy } from '../server/src/sim/r2_dawn_starter_foraging.ts';
import { DAWN_STARTER_ECONOMY_MAP } from '../server/src/world/chapters/dawn_starter_foraging_scene.ts';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[WS-FND-819] ${gatePassed}/${gateTotal} 通过`));

type XY = Readonly<{x:number;y:number}>;
type Vector = XY & { readonly z:number; set(x:number,y:number,z:number):unknown };
type Disposable = { addEventListener(event:'dispose',fn:()=>void):unknown; dispose():void };
type Node = { name:string; readonly position:Vector; readonly scale:Vector; readonly visible:boolean;
  readonly children:Node[]; readonly parent:Node|null; add(...children:Node[]):unknown; updateMatrixWorld(force:boolean):void };
type Group = Node & { addEventListener(event:'childadded',fn:()=>void):unknown; removeEventListener(event:'childadded',fn:()=>void):unknown };
type Tex = Disposable & { readonly image:{readonly data:Uint8Array;readonly width:number;readonly height:number};
  readonly magFilter:number; readonly minFilter:number; readonly generateMipmaps:boolean; readonly flipY:boolean;
  readonly premultiplyAlpha:boolean; readonly colorSpace:string; readonly format:number; readonly type:number;
  transformUv(uv:XY):XY; };
type Mat = Disposable & { readonly map:Tex; readonly transparent:boolean; readonly depthWrite:boolean };
type Sprite = Node & { readonly isSprite:true; readonly center:XY; readonly material:Mat };
type Three = {
  readonly Group:new()=>Group; readonly Sprite:new(material:Mat)=>Sprite;
  readonly DataTexture:new(bytes:Uint8Array,width:number,height:number)=>Tex;
  readonly SpriteMaterial:new(props:{map:Tex;transparent:true;depthWrite:false})=>Mat;
  readonly OrthographicCamera:new(l:number,r:number,t:number,b:number,n:number,f:number)=>Node;
  readonly Raycaster:new()=>{setFromCamera(v:XY,c:Node):void;intersectObject(o:Node,deep:boolean):readonly {uv?:XY}[]};
  readonly NearestFilter:number; readonly RGBAFormat:number; readonly UnsignedByteType:number;
};
const pkg:string='three';
const three:Three=await import(pkg);
const mode='r2-dawn-starter-economy-visual@1';
const folder=new URL('../art/r2/source/environments/dawn-town/starter-economy/v1/',import.meta.url);
const manifest=readFileSync(new URL('r2-dawn-starter-economy-art-v1.json',folder));
const png=readFileSync(new URL('r2-dawn-starter-economy-alpha-v1.png',folder));

function decode(png:Uint8Array):R2AtlasDecoded {
  const b=Buffer.from(png), width=b.readUInt32BE(16), height=b.readUInt32BE(20);
  assert.deepEqual([width,height,b[24],b[25],b[28]],[512,512,8,6,0]);
  const idat:Uint8Array[]=[];
  for(let i=8;i+12<=b.length;) {
    const n=b.readUInt32BE(i), type=b.toString('ascii',i+4,i+8);
    assert.ok(i+12+n<=b.length);
    if(type==='IDAT') idat.push(b.subarray(i+8,i+8+n));
    if(type==='IEND') break;
    i+=n+12;
  }
  const stride=width*4, length=(stride+1)*height, raw=inflateSync(Buffer.concat(idat),{maxOutputLength:length});
  assert.equal(raw.length,length);
  const rgba=new Uint8Array(stride*height);
  for(let y=0;y<height;y++) {
    const offset=y*stride, line=offset+y, filter=raw[line]!;
    assert.ok(filter<=4);
    for(let x=0;x<stride;x++) {
      const i=offset+x, left=x<4?0:rgba[i-4]!, up=y===0?0:rgba[i-stride]!, prev=x<4||y===0?0:rgba[i-stride-4]!;
      const dl=Math.abs(up-prev),du=Math.abs(left-prev),dp=Math.abs(left+up-2*prev);
      const paeth=dl<=du&&dl<=dp?left:du<=dp?up:prev;
      rgba[i]=raw[line+1+x]!+(filter===0?0:filter===1?left:filter===2?up:filter===3?(left+up)>>1:paeth);
    }
  }
  return {width,height,rgba};
}
const bind=()=>bindR2DawnStarterPropArt(manifest,png,decode);
function need<T>(v:T|null|undefined):T {
  assert.ok(v!=null,'required real reviewed input');
  return v;
}
const art=need(await bind());
const vec=(v:Vector)=>[v.x,v.y,v.z];
const scene=(r:Node)=>need(r.children.find(c=>c.name==='dawn-starter-economy-view'));
const child=(r:Node,name:string)=>need(r.children.find(c=>c.name===name));
function sprite(n:Node):Sprite {
  assert.ok(n instanceof three.Sprite,'expected an actual Three.Sprite');
  return n;
}
const pixel=(t:Tex,u:number,v:number)=>{
  const start=(Math.floor(v*t.image.height)*t.image.width+Math.floor(u*t.image.width))*4;
  return [...t.image.data.subarray(start,start+4)];
};
const fixtures=[
  ['workbench',9.5,4.5,256,128,130,[165,107,83,255],173,137,.88,.48],
  ['potion-vat',12.5,4.5,256,125,131,[167,91,102,255],153,117,.61,.56],
  ['practice-post',15.5,17.5,128,63,50,[152,127,105,255],50,80,.34,.7],
  ['branch',7.5,11.5,128,54,85,[75,54,57,254],92,40,.79,.12],
  ['branch',17.5,17.5,128,54,85,[75,54,57,254],92,40,.79,.12],
  ['pebble',11.5,13.5,128,63,91,[133,147,152,255],80,38,.29,.17],
  ['pebble',23.5,12.5,128,63,91,[133,147,152,255],80,38,.29,.17],
] as const;

const roster=['dawn-one','dawn-two'] as const;
type Port=ReturnType<typeof installDawnStarterEconomy>['seats'][number]['port'];
const source=(p:Port)=>need(dawnStarterEconomyVisualOf(p));
function fixture(fn:(a:Port,b:Port,changes:()=>unknown)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'r2-dawn-art-819-')), path=join(dir,'actual-fresh.sqlite');
  const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new (p:string)=>Parameters<typeof nodeSqliteConnection>[0];
  };
  const db=nodeSqliteConnection(new sqlite.DatabaseSync(path));
  try {
    const ledger={mode:'fresh-first-tool-foraging@2' as const,exactDisposablePath:path,authorizedActors:roster,
      scope:{contentKey:'storybook-r2-preview@1',mapVersion:DAWN_STARTER_ECONOMY_MAP,worldSaveId:'dawn-starter-819-fixture',saveEpoch:'first'}} satisfies Parameters<typeof installDawnStarterEconomy>[0]['ledger'];
    const [a,b]=installDawnStarterEconomy({mode:'in-process-r2-dawn-starter-economy@1',ledger,potionProvisions:roster.map(actorId=>({actorId,jam:0,bottles:0}))},db).seats;
    fn(need(a).port,need(b).port,()=>db.get('SELECT total_changes() AS count',[])?.count);
  } finally {
    db.close();
    unlinkSync(path);rmdirSync(dir);
  }
}
function stepToBranch(p:Port) {
  for(let i=0;i<12;i++) assert.equal(p.move(.25,0).status,'moved');
}
const marks=(node:Node)=>node.children.filter(c=>c.name==='own-unrecorded-source'&&c.visible).map(c=>vec(c.position).slice(0,2));
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);

test('FND819 real public map keeps seven exact floor anchors, with five signed pixel crops, not the editorial bottle',()=>fixture((a,_b,changes)=>{
  const root=new three.Group(), before=changes();
  const draw=mountDawnStarterEconomySceneView(mode,three,root,source(a),art);
  try {
    const board=scene(root), actual=board.children.filter(n=>n instanceof three.Sprite);
    assert.equal(actual.length,7);
    const textureSet=new Set<Tex>(), materialSet=new Set<Mat>();
    for(const [name,x,y,cell,px,py,expected,cw,ch,w,h] of fixtures) {
      const s=sprite(need(actual.find(n=>n.name===name && n.position.x===x && n.position.y===y)));
      const m=s.material,t=m.map;
      textureSet.add(t);materialSet.add(m);
      assert.deepEqual(vec(s.position),[x,y,0]);
      assert.deepEqual([s.center.x,s.center.y],[.5,.1875]);
      const dimension=cell*Math.min(w/cw,h/ch);
      assert.deepEqual(vec(s.scale),[dimension,dimension,1]);
      assert.deepEqual([t.image.width,t.image.height,t.image.data.length],[cell,cell,cell*cell*4]);
      assert.deepEqual([t.magFilter,t.minFilter,t.generateMipmaps,t.flipY,t.premultiplyAlpha,t.colorSpace,t.format,t.type],
        [three.NearestFilter,three.NearestFilter,false,false,false,'srgb',three.RGBAFormat,three.UnsignedByteType]);
      assert.deepEqual([m.transparent,m.depthWrite],[true,false]);
      assert.deepEqual(pixel(t,(px+.5)/cell,1-(py+.5)/cell),expected);
      assert.equal(pixel(t,.01,.01)[3],0);
    }
    assert.deepEqual([textureSet.size,materialSet.size],[5,5]);
    assert.equal([...textureSet].reduce((n,t)=>n+t.image.data.byteLength,0),720896);
    assert.equal(board.children.some(n=>n.name.includes('bottle')),false);
    assert.deepEqual(vec(child(board,'own-body').position),[4.5,12.5,0]);
    assert.equal(draw.reconcile(),'present');
    assert.equal(changes(),before);
  } finally { draw.dispose(); }
}));

test('FND819 actual Three raycast matches the author bottom-up pixel at its anchor and a different bench sample',()=>fixture((a)=>{
  const root=new three.Group(), draw=mountDawnStarterEconomySceneView(mode,three,root,source(a),art);
  try {
    const bench=sprite(child(scene(root),'workbench'));
    const camera=new three.OrthographicCamera(-1,1,1,-1,.1,20);
    camera.position.set(bench.position.x,bench.position.y,5);camera.updateMatrixWorld(true);root.updateMatrixWorld(true);
    const ray=new three.Raycaster();
    function at(screen:XY) {
      ray.setFromCamera(screen,camera);
      return need(need(ray.intersectObject(bench,false)[0]).uv);
    }
    const anchor=at({x:0,y:0});
    near(anchor.x,.5);near(anchor.y,.1875);
    const u=128.5/256,v=1-130.5/256;
    const hit=at({x:(u-bench.center.x)*bench.scale.x,y:(v-bench.center.y)*bench.scale.y});
    near(hit.x,u);near(hit.y,v);
    const actual=bench.material.map.transformUv(hit);
    near(actual.x,u);near(actual.y,v);
    assert.deepEqual(pixel(bench.material.map,actual.x,actual.y),[165,107,83,255]);
  } finally {draw.dispose();}
}));

test('FND819 unavailable or altered source bytes never reach decode; wrong readback and unknown art do not attach',async()=>{
  let decoded=0;
  const counted=(bytes:Uint8Array)=>{decoded++;return decode(bytes);};
  const changed=Buffer.from(manifest), tampered=Buffer.from(png);
  changed[12]^=1;tampered[tampered.length-1]^=1;
  assert.equal(await bindR2DawnStarterPropArt(changed,png,counted),null);
  assert.equal(await bindR2DawnStarterPropArt(manifest,tampered,counted),null);
  assert.equal(await bindR2DawnStarterPropArt(manifest,png.subarray(0,-1),counted),null);
  assert.equal(decoded,0);
  assert.equal(await bindR2DawnStarterPropArt(manifest,png,b=>({...decode(b),height:511})),null);
  assert.equal(await bindR2DawnStarterPropArt(manifest,png,b=>{const p=decode(b);p.rgba[3]=255;return p;}),null);
  const sprites=makeR2DawnStarterPropSprites(three,art);
  assert.equal(sprites.create('berry-editorial-bottle',1,1,1,1),null);
  sprites.dispose();
  fixture((a)=>{
    const root=new three.Group(), sentinel=new three.Group();root.add(sentinel);
    const mine=source(a);
    let reads=0;
    assert.throws(()=>mountDawnStarterEconomySceneView(mode,three,root,{map:mine.map,read:()=>{reads++;return mine.read();}},{...art}),
      /Reviewed Dawn prop art/);
    assert.throws(()=>mountDawnStarterEconomySceneView(mode,{...three,Sprite:undefined},root,mine,art),/explicit Three sprite backend/);
    assert.deepEqual([root.children.length,root.children[0]===sentinel,reads],[1,true,0]);
  });
});

test('FND819 owns caller bytes through hashing and decoder buffers, and each mount owns only its own sprites',async()=>{
  const suppliedM=Buffer.from(manifest), suppliedP=Buffer.from(png);
  const decoded:R2AtlasDecoded[]=[];
  const promise=bindR2DawnStarterPropArt(suppliedM,suppliedP,b=>{const p=decode(b);decoded.push(p);return p;});
  suppliedM.fill(0);suppliedP.fill(0);
  const isolated=need(await promise);
  assert.equal(decoded.length,1);
  decoded[0]!.rgba.fill(0);
  fixture((a,b)=>{
    const first=new three.Group(),second=new three.Group();
    const sentinel=new three.Group();first.add(sentinel);
    const act=mountDawnStarterEconomySceneView(mode,three,first,source(a),isolated);
    const other=mountDawnStarterEconomySceneView(mode,three,second,source(b),isolated);
    const one=scene(first),two=scene(second);
    const ta=sprite(child(one,'workbench')).material.map,tb=sprite(child(two,'workbench')).material.map;
    const sprites=one.children.filter(n=>n instanceof three.Sprite).map(sprite);
    const ms=[...new Set(sprites.map(s=>s.material))];
    let releasedTextures=0,releasedMaterials=0,releasedOther=0;
    for(const m of ms) {
      m.addEventListener('dispose',()=>releasedMaterials++);
      m.map.addEventListener('dispose',()=>releasedTextures++);
    }
    tb.addEventListener('dispose',()=>releasedOther++);
    try {
      assert.notEqual(ta,tb);assert.notEqual(ta.image.data,tb.image.data);
      assert.deepEqual(pixel(ta,128.5/256,1-130.5/256),[165,107,83,255]);
      act.dispose();act.dispose();
      assert.deepEqual([releasedTextures,releasedMaterials,releasedOther],[5,5,0]);
      assert.ok(sprites.every(s=>s.parent===null));
      assert.strictEqual(first.children[0],sentinel);assert.equal(first.children.length,1);
      assert.equal(other.reconcile(),'present');assert.equal(two.parent,second);
    } finally {act.dispose();other.dispose();}
    assert.equal(releasedOther,1);
  });
});

test('FND819 drawn branch remains static when the actual nearby owner gathers; no pack keeps all old boxes',()=>fixture((a,b,changes)=>{
  const root=new three.Group(),otherRoot=new three.Group();
  const mine=source(a),second=source(b), snapshot=second.read();
  const view=mountDawnStarterEconomySceneView(mode,three,root,mine,art);
  const old=mountDawnStarterEconomySceneView(mode,three,otherRoot,second);
  try {
    const tree=scene(root),branch=sprite(child(tree,'branch')), oldTree=scene(otherRoot);
    assert.equal(oldTree.children.filter(n=>n instanceof three.Sprite).length,0);
    assert.deepEqual(vec(child(oldTree,'workbench').position),[9.5,4.5,.24]);
    assert.deepEqual(marks(tree),[]);
    assert.equal(a.gatherOwn('gate-windfall').status,'denied');
    stepToBranch(a);
    const before=changes();
    assert.equal(view.reconcile(),'present');
    assert.deepEqual(vec(child(tree,'own-body').position),[7.5,12.5,0]);
    assert.deepEqual(marks(tree),[[7.5,11.5]]);
    assert.equal(changes(),before);
    assert.equal(a.gatherOwn('gate-windfall').status,'gathered');
    assert.equal(view.reconcile(),'present');
    assert.deepEqual(marks(tree),[]);
    assert.strictEqual(child(tree,'branch'),branch);
    assert.equal(old.reconcile(),'present');assert.deepEqual(second.read(),snapshot);
    assert.deepEqual(vec(child(oldTree,'own-body').position),[4.75,12.5,0]);
  } finally {view.dispose();old.dispose();}
}));

test('FND819 an actual Three root attach failure releases all allocated art and leaves the seat usable',()=>fixture((a)=>{
  let textures=0,materials=0;
  class WatchedTexture extends three.DataTexture {
    constructor(...args:ConstructorParameters<Three['DataTexture']>){ super(...args);this.addEventListener('dispose',()=>textures++); }
  }
  class WatchedMaterial extends three.SpriteMaterial {
    constructor(...args:ConstructorParameters<Three['SpriteMaterial']>){ super(...args);this.addEventListener('dispose',()=>materials++); }
  }
  const instrumented={...three,DataTexture:WatchedTexture,SpriteMaterial:WatchedMaterial};
  const root=new three.Group(),sentinel=new three.Group();root.add(sentinel);
  const fail=()=>{throw new Error('native art attach interrupted');};
  root.addEventListener('childadded',fail);
  assert.throws(()=>mountDawnStarterEconomySceneView(mode,instrumented,root,source(a),art),/native art attach interrupted/);
  root.removeEventListener('childadded',fail);
  assert.deepEqual([textures,materials,root.children.length],[5,5,1]);
  assert.strictEqual(root.children[0],sentinel);
  const next=mountDawnStarterEconomySceneView(mode,three,root,source(a),art);
  try {assert.equal(next.reconcile(),'present');} finally {next.dispose();}
}));

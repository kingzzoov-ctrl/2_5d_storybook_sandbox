import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekBrowserHosts } from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import { buildDawnCreekSceneArtData } from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import { mountDawnCreekLayeredScene, type R2DawnCreekLayeredSceneOptions } from '../client/src/three/r2_dawn_creek_layered_scene.ts';
import { type R2AtlasDecoded } from '../client/src/three/r2_actor_atlas.ts';
import { type R2LayeredArtFiles } from '../client/src/three/r2_layered_actor_art.ts';
import { type KeyboardEventTarget } from '../client/src/net/input.ts';
import { type DawnCreekControlAction, type DawnCreekControlPort } from '../client/src/net/r2_dawn_creek_local_controls.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const assets=new URL('../art/r2/source/humanoids/',import.meta.url);
const files:R2LayeredArtFiles={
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
type Root=R2DawnCreekLayeredSceneOptions['roots']['dawn-town'];
type Sprite={readonly isSprite:true;readonly position:{x:number;y:number;z:number};readonly center:{x:number;y:number};
  readonly material:{map:{image:{data:Uint8Array;width:number;height:number}}}};
type Node={name:string;readonly children:readonly unknown[]};
type Tree=Root & Node;
const pkg:string='three';
const three=await import(pkg) as {Group:new()=>Tree};
function roots() {
  return {'dawn-town':new three.Group(),'creek-bay':new three.Group()};
}
function isNode(n:unknown):n is Node {
  return n!==null&&typeof n==='object'&&'name' in n&&typeof n.name==='string'&&'children' in n&&Array.isArray(n.children);
}
function isSprite(n:unknown):n is Sprite {
  return n!==null&&typeof n==='object'&&'isSprite' in n&&n.isSprite===true;
}
const mode='in-process-r2-dawn-creek-layered-scene@1';
const scope={contentKey:'storybook-r2-preview@1',worldSaveId:'layered-scene-787',saveEpoch:'fixture-one'} as const;
const actors=['reed','birch'] as const;
const terrain=buildDawnCreekSceneArtData();
type Native=Parameters<typeof nodeSqliteConnection>[0];
const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(path:string)=>Native};
function host() {
  const db=nodeSqliteConnection(new sqlite.DatabaseSync(':memory:'));
  createR2CreekBayStore(db,{mode:'create-fresh',storage:{kind:'memory'},actors,readyClaims:[],
    scope:{...scope,chapter:'creek-bay',mapVersion:'creek-bay-graybox@2'}});
  const install=installDawnCreekBrowserHosts('in-process-r2-dawn-creek-browser-host@1',{
    profile:'in-process-r2-dawn-creek-room-binding@1',rooms:{'dawn-town':'layered-town','creek-bay':'layered-creek'},
    passage:{...scope,mode:'in-process-dawn-creek@1',backend:'memory',townVersion:'dawn-town-first-shift@1',
      creekVersion:'creek-bay-graybox@2',authorizedActors:actors,hydraulicOperators:['reed']},
  },db);
  const opened=install.map(own=>own.open());
  const [a,b]=opened;
  if(a?.status!=='connected'||b?.status!=='connected') throw Error('Need true captive host actors');
  return {a:a.port,b:b.port,close:()=>{for(const member of install)member.revoke();db.close();}};
}
type Key=Parameters<KeyboardEventTarget['addEventListener']>[0];
type Handler=Parameters<KeyboardEventTarget['addEventListener']>[1];
class Keyboard implements KeyboardEventTarget {
  readonly listeners=new Map<Key,Set<Handler>>();
  addEventListener(type:Key,h:Handler) {const s=this.listeners.get(type)??new Set<Handler>();s.add(h);this.listeners.set(type,s);}
  removeEventListener(type:Key,h:Handler) {this.listeners.get(type)?.delete(h);}
  emit(type:Key,key='') {this.listeners.get(type)?.forEach(h=>h({key}));}
  count(){return [...this.listeners.values()].reduce((n,s)=>n+s.size,0);}
}
type View=NonNullable<Awaited<ReturnType<typeof mountDawnCreekLayeredScene>>>;
const made=(port:DawnCreekControlPort,keyboard:Keyboard,r:ReturnType<typeof roots>)=>({port,keyboard,roots:r,three,terrain,files,decode});
function body(port:DawnCreekControlPort) {
  const f=port.read();
  if(f.status!=='live'||!f.position)throw Error('No actual owned body');
  return {...f,position:f.position};
}
function walk(v:View,k:Keyboard,port:DawnCreekControlPort,...tiles:(readonly [number,number])[]) {
  for(const [cx,cy] of tiles) {
    for(let i=0;i<250;i++) {
      const {x,y}=body(port).position;
      const dx=Math.sign(cx+.5-x),dy=dx?0:Math.sign(cy+.5-y);
      if(!dx&&!dy)break;
      k.emit('keydown',dx>0?'d':dx<0?'a':dy>0?'s':'w');
      const r=v.sample(); k.emit('blur');
      if(r.status!=='ack'||r.result.status!=='moved') throw Error('Real body was blocked at '+x+','+y);
    }
    eq(body(port).position,{x:cx+.5,y:cy+.5,z:0});
  }
}
function act(v:View,op:DawnCreekControlAction,status:string) {
  const r=v.action(op);
  if(r.status!=='ack')throw Error('Actual host did not acknowledge '+op);
  eq(r.result.status,status);
}
function sprite(root:Tree) {
  const s=root.children.filter(isSprite);
  if(s.length!==1||!s[0])throw Error('Expected exactly one CPU layered actor');
  return s[0];
}
function ground(root:Tree,kind:string) {
  const stage=root.children.find(n=>isNode(n)&&n.name.endsWith(':authored-baseline'));
  if(!isNode(stage)) throw Error('Missing mounted authored terrain');
  ok(stage.children.some(n=>isNode(n)&&n.name===kind));
}
const own=host(), rr=roots(), keys=new Keyboard(), passer=new three.Group();
rr['dawn-town'].add(passer);
const initialOther=own.b.read();
const config=made(own.a,keys,rr);
const first=await mountDawnCreekLayeredScene(mode,config);
if(!first) throw Error('Authentic authored terrain+art did not mount');
const draw=first;
const start=body(own.a).position;
const pixels=sprite(rr['dawn-town']).material.map.image;
const initialTexel=[...pixels.data.slice((23*128+70)*4,(23*128+70)*4+4)];
const repeat=await mountDawnCreekLayeredScene(mode,config);
test('FND787-1 actual four signed files compose approved neutral bytes and terrain using one actor input binding',()=>{
  eq(repeat,null);
  eq(start,{x:4.5,y:12.5,z:0});
  const cast=sprite(rr['dawn-town']);
  eq([cast.position.x,cast.position.y,cast.position.z],[4.5,12.5,0]);
  eq([pixels.width,pixels.height],[128,128]);
  eq(initialTexel,[96,66,54,255]);
  eq(rr['creek-bay'].children.filter(isSprite),[]);
  ground(rr['dawn-town'],'bench-top');ground(rr['creek-bay'],'bridge');ground(rr['creek-bay'],'lamp-cap');
  ok(keys.count()>0);
});

test('FND787-2 true local commands and room crossover move only own layered actor, confirmed terrain retained on both roots',()=>{
  walk(draw,keys,own.a,[10,12],[9,11]); act(draw,'bucket','observed-empty-fountain');
  walk(draw,keys,own.a,[10,12]);act(draw,'choose-workshop','chosen');
  walk(draw,keys,own.a,[10,5]);act(draw,'take-shift','checked-out');
  act(draw,'set-stop','practice-jig');act(draw,'press','practice-jig');act(draw,'finish-shift','first-shift-complete');
  walk(draw,keys,own.a,[25,5],[25,16]);act(draw,'lamp','observed-return-lamp');
  walk(draw,keys,own.a,[10,16],[10,12],[4,12]);act(draw,'sign','personal-bookmark');
  walk(draw,keys,own.a,[2,12]);act(draw,'prepare-crossing','ready');
  eq(draw.reconcile().status,'shown');eq(rr['creek-bay'].children.filter(isSprite).length,0);
  act(draw,'cross','crossed');
  const arrived=draw.reconcile();
  if(arrived.status!=='shown')throw Error('Missing actual receiver-room body sprite');
  eq([arrived.area,arrived.visit,arrived.foot],['creek-bay',1,{x:.5,y:34.5,z:0}]);
  const cast=sprite(rr['creek-bay']);
  eq([cast.position.x,cast.position.y,cast.position.z],[.5,34.5,0]);
  eq(rr['dawn-town'].children.filter(isSprite).length,0);
  ground(rr['dawn-town'],'bench-top');
  walk(draw,keys,own.a,[6,34],[0,34]);act(draw,'prepare-crossing','ready');act(draw,'cross','crossed');
  eq(body(own.a).visit,2);
  eq(rr['dawn-town'].children.filter(isSprite).length,1);
  eq(rr['creek-bay'].children.filter(isSprite).length,0);
  eq(own.b.read(),initialOther);
  draw.dispose();draw.dispose();
  eq(keys.count(),0);
  eq(rr['dawn-town'].children.length,1);ok(rr['dawn-town'].children[0]===passer);
  eq(rr['creek-bay'].children.length,0);
  eq(own.a.read(),{status:'denied',reason:'closed'});
  eq(own.b.read(),initialOther);
});

const failed=host(), isolated=roots(), failedKeys=new Keyboard();
const retain=new three.Group();isolated['creek-bay'].add(retain);
const invalid=made(failed.a,failedKeys,isolated);
const bad=Uint8Array.from(files.face.png);bad[bad.length-1]!^=1;
const absent=await mountDawnCreekLayeredScene(mode,{...invalid,files:{...files,face:{...files.face,png:bad}}});
let deniedTerrain=false;
try {await mountDawnCreekLayeredScene(mode,{...invalid,terrain:{...terrain,creek:{...terrain.creek,width:97}}});}
catch{deniedTerrain=true;}
let released:(()=>void)|undefined;
const gate=new Promise<void>(ready=>{released=ready;});
const delayed=mountDawnCreekLayeredScene(mode,{...invalid,decode:async b=>{await gate;return decode(b);}});
failed.a.close(); released?.();
const retired=await delayed;
test('FND787-3 tampered layers, invalid terrain and retired host during decode never publish partial roots or controls',()=>{
  eq(absent,null);eq(retired,null);ok(deniedTerrain);
  eq(failedKeys.count(),0);
  eq(isolated['dawn-town'].children.length,0);
  eq(isolated['creek-bay'].children.length,1);ok(isolated['creek-bay'].children[0]===retain);
  ok(failed.b.read().status==='live');
});
class InterruptingKeyboard extends Keyboard {
  countOwnedAdds=0;
  failOn=0;
  override addEventListener(type:Key,h:Handler) {
    super.addEventListener(type,h);
    if(++this.countOwnedAdds===this.failOn) throw Error('fixture interrupted registration after attach');
  }
}
for (const failOn of [2,3]) {
  const rollback=host(), sceneRoots=roots(), fragile=new InterruptingKeyboard();
  const retained=new three.Group();
  sceneRoots['dawn-town'].add(retained);
  let unrelated=0;
  fragile.addEventListener('keydown',()=>unrelated++);
  fragile.countOwnedAdds=0;
  fragile.failOn=failOn;
  let interrupted=false;
  const proposed=made(rollback.a,fragile,sceneRoots);
  try {await mountDawnCreekLayeredScene(mode,proposed);}
  catch(error) {interrupted=error instanceof Error&&error.message.includes('interrupted');}
  const afterFailure={count:fragile.count(),oldRoots:sceneRoots['dawn-town'].children.length,
    newRoots:sceneRoots['creek-bay'].children.length, own:rollback.a.read().status, other:rollback.b.read().status};
  fragile.failOn=0;
  const again=await mountDawnCreekLayeredScene(mode,proposed);
  test('FND787-rollback-'+failOn+' partially registered listeners release only owned bindings; same port can remount',()=>{
    ok(interrupted);
    eq(afterFailure,{count:1,oldRoots:1,newRoots:0,own:'live',other:'live'});
    if(!again)throw Error('Failed mount reserved expected usable port');
    eq(again.reconcile().status,'shown');
    again.dispose();
    eq(fragile.count(),1);
    fragile.emit('keydown','a');
    eq(unrelated,1);
    eq(sceneRoots['dawn-town'].children.length,1);
    ok(sceneRoots['dawn-town'].children[0]===retained);
    eq(sceneRoots['creek-bay'].children.length,0);
    eq(rollback.a.read().status,'denied');
    eq(rollback.b.read().status,'live');
  });
  rollback.close();
}
own.close();failed.close();
report('WS-FND-787');

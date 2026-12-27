/** Genuine issued journal viewports over native disposable rooms and the
 * signed #828 CPU stage. No browser, GPU, deployed room or device claim.
 */
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {inflateSync} from 'node:zlib';
import type {R2AtlasDecoded} from '../client/src/three/r2_actor_atlas.ts';
import {mountR2CreekCourierTravellerStage} from '../client/src/three/r2_creek_courier_traveller_stage.ts';
import {nodeSqliteConnection,type SqlConnection} from '../server/src/db/driver.sqlite.ts';
import {createR2CreekBayStore} from '../server/src/db/r2_creek_bay_store.ts';
import {buildDawnCreekSceneArtData} from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import {installDawnCreekJournalLocalSessions} from '../server/src/sim/r2_dawn_creek_local_session.ts';
import {installDawnCreekJournalBrowserHosts} from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import type {DawnCreekJournalPassageOptions} from '../server/src/sim/r2_dawn_creek_passage.ts';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[WS-FND-834] ${gatePassed}/${gateTotal} 通过`));

type XYZ={x:number;y:number;z:number};
type Node={name:string;readonly position:XYZ;readonly parent:Node|null;readonly children:Node[];add(...nodes:Node[]):void};
const pkg:string='three',three:{Group:new()=>Node;Sprite:new(...args:never[])=>Node}=await import(pkg);
type Local=Extract<ReturnType<ReturnType<typeof installDawnCreekJournalLocalSessions>[number]['open']>,{status:'connected'}>['session'];
type Stable=Extract<ReturnType<ReturnType<typeof installDawnCreekJournalBrowserHosts>[number]['open']>,{status:'connected'}>['port'];
type Port=Local|Stable;
type Cell=readonly[number,number];
const mode='r2-creek-courier-detached-traveller@1';
const files=new URL('../art/r2/source/environments/creek-bay/courier-wayfinding/v1/',import.meta.url);
const manifest=readFileSync(new URL('r2-creek-courier-art-v1.json',files));
const png=readFileSync(new URL('r2-creek-courier-alpha-v1.png',files));
const terrain=buildDawnCreekSceneArtData();

function decoder(bytes:Uint8Array):R2AtlasDecoded {
  const b=Buffer.from(bytes),width=b.readUInt32BE(16),height=b.readUInt32BE(20),stride=width*4;
  assert.deepEqual([width,height,b[24],b[25],b[28]],[512,512,8,6,0]);
  const chunks:Uint8Array[]=[];
  for(let i=8;i+12<=b.length;){
    const n=b.readUInt32BE(i),kind=b.toString('ascii',i+4,i+8);
    assert.ok(i+12+n<=b.length);
    if(kind==='IDAT')chunks.push(b.subarray(i+8,i+8+n));
    if(kind==='IEND')break;
    i+=n+12;
  }
  const size=(stride+1)*height,raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:size});
  assert.equal(raw.length,size);
  const rgba=new Uint8Array(stride*height);
  for(let y=0;y<height;y++)for(let x=0;x<stride;x++){
    const i=y*stride+x,r=y*(stride+1),f=raw[r]!;
    const l=x<4?0:rgba[i-4]!,a=y?rgba[i-stride]!:0,c=y&&x>=4?rgba[i-stride-4]!:0;
    const dl=Math.abs(a-c),da=Math.abs(l-c),dc=Math.abs(l+a-2*c);
    assert.ok(f<=4);
    rgba[i]=raw[r+x+1]!+(f===0?0:f===1?l:f===2?a:f===3?(l+a)>>1:dl<=da&&dl<=dc?l:da<=dc?a:c);
  }
  return {width,height,rgba};
}
type MountOptions=Parameters<typeof mountR2CreekCourierTravellerStage>[1];
const mount=(viewport:MountOptions['viewport'],decode:MountOptions['decode']=decoder)=>
  mountR2CreekCourierTravellerStage(mode,{three,terrain,manifest,png,decode,viewport});
type Draw=NonNullable<Awaited<ReturnType<typeof mount>>>;
function need<T>(v:T|null|undefined):T{assert.ok(v!=null);return v;}
const position=(p:XYZ)=>({x:p.x,y:p.y,z:p.z});
function node(v:unknown):Node {assert.ok(v instanceof three.Group);return v;}
const find=(root:Node,name:string)=>need(root.children.find(x=>x.name===name));

const scope={contentKey:'storybook-r2-preview@1',mapVersion:'creek-bay-graybox@2',
  worldSaveId:'r2-creek-courier-traveller-834',saveEpoch:'offline'} as const;
const roster=['birch','alder'] as const;
const options=(path:string):DawnCreekJournalPassageOptions=>({
  mode:'in-process-dawn-creek-journal-passage@1',exactDisposablePath:path,waterPublishers:['alder'],
  passage:{mode:'in-process-dawn-creek@1',backend:'memory',contentKey:scope.contentKey,worldSaveId:scope.worldSaveId,
    saveEpoch:scope.saveEpoch,townVersion:'dawn-town-first-shift@1',creekVersion:scope.mapVersion,
    authorizedActors:roster,hydraulicOperators:['alder']},
});
function sql(p:string){
  const m=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(p:string)=>Parameters<typeof nodeSqliteConnection>[0]};
  return nodeSqliteConnection(new m.DatabaseSync(p));
}
async function fixture(fn:(mem:SqlConnection,archive:SqlConnection,path:string)=>Promise<void>){
  const folder=mkdtempSync(join(tmpdir(),'r2-creek-courier-traveller-834-')), path=join(folder,'real-journal.sqlite');
  const mem=sql(':memory:'), archive=sql(path);
  try {
    createR2CreekBayStore(mem,{mode:'create-fresh',storage:{kind:'memory'},scope:{...scope,chapter:'creek-bay'},actors:roster,
      readyClaims:[{actorId:'alder',claimId:'own-alder-834',revision:4},{actorId:'birch',claimId:'own-birch-834',revision:8}]});
    await fn(mem,archive,path);
  } finally {archive.close();mem.close();unlinkSync(path);rmdirSync(folder);}
}
function nativePorts(mem:SqlConnection,archive:SqlConnection,path:string) {
  return installDawnCreekJournalLocalSessions('in-process-dawn-creek-journal-controls@1',options(path),mem,archive,()=>{}).map(g=>{
    const r=g.open();assert.ok(r.status==='connected');return r.session;
  });
}
function live(p:Port){
  const f=p.read();
  if(f.status!=='live'||f.position===null) throw new Error('Expected genuinely positioned issued traveller');
  return {...f,position:f.position};
}
function request(p:Port,op:string){
  const {ack,visit}=live(p);
  return {seq:ack+1,visit,op};
}
function act(p:Port,op:string,status:string,reason?:string){
  const req=request(p,op),r=p.send(req);
  assert.ok(r.status==='ack');
  assert.deepEqual(r.result,reason===undefined?{status}:{status,reason});
  return req;
}
function walk(p:Port,...cells:Cell[]){
  for(const [cx,cy] of cells){
    const tx=cx+.5,ty=cy+.5;
    let n=410;
    for(;;){
      const {position:{x,y},ack,visit}=live(p);
      if(x===tx&&y===ty)break;
      assert.ok(n-- >0,'Expected native dry road');
      const dx=Math.sign(tx-x),dy=dx?0:Math.sign(ty-y);
      const r=p.send({seq:ack+1,visit,op:'move',x:dx,y:dy});
      assert.ok(r.status==='ack'&&r.result.status==='moved',`Unexpected native wall at ${x},${y}`);
    }
  }
}
function gate(p:Port){
  walk(p,[10,12],[9,11]);act(p,'bucket','observed-empty-fountain');
  walk(p,[10,12]);act(p,'choose-postal','chosen');
  walk(p,[10,5],[25,5]);act(p,'take-shift','checked-out');
  walk(p,[25,16],[16,16]);act(p,'finish-shift','first-shift-complete');
  walk(p,[25,16]);act(p,'lamp','observed-return-lamp');
  walk(p,[10,16],[10,12],[4,12]);act(p,'sign','personal-bookmark');
  walk(p,[2,12]);
}
function show(ui:Draw,p:Port,status:'present'|'pending'='present') {
  const f=live(p),v=ui.refresh();
  assert.deepEqual(v,{status,area:f.area,visit:f.visit,ack:f.ack,foot:f.position});
  const group=node(ui.group),anchor=node(ui.anchor);
  assert.equal(group.children.length,1);
  const area=need(group.children[0]);
  assert.ok(find(area,f.area+':authored-baseline'));
  assert.strictEqual(anchor.parent,area);
  assert.deepEqual(position(anchor.position),f.position);
  return area;
}

test('FND834 real #818 private viewport moves the same signed staging through physical gate, pending cancel, replay, D2 and back',async()=>fixture(async(mem,archive,path)=>{
  const [b,a]=nativePorts(mem,archive,path), aUI=need(await mount(a)), bUI=need(await mount(b));
  const external=new three.Group(), unrelated=new three.Group();
  external.add(unrelated,node(aUI.group),node(bUI.group));
  try {
    const dawn=show(aUI,a), bBefore=live(b), bDawn=show(bUI,b);
    assert.notStrictEqual(dawn,bDawn);
    assert.equal(dawn.children.some(k=>k.name==='creek-bay:courier-wayfinding'),false);
    gate(a);show(aUI,a);
    act(a,'prepare-crossing','ready');
    assert.strictEqual(show(aUI,a,'pending'),dawn);
    const pendingMount=await mount(a);
    pendingMount?.dispose();
    assert.ok(pendingMount===null,'pending first read cannot attach');
    act(a,'cancel-crossing','cancelled');assert.strictEqual(show(aUI,a),dawn);
    act(a,'prepare-crossing','ready');act(a,'witness-minimum','denied','passage-pending');
    assert.strictEqual(show(aUI,a,'pending'),dawn);
    const cross=act(a,'cross','crossed'), creek=show(aUI,a);
    assert.equal(live(a).visit,1);
    assert.deepEqual(position(node(aUI.anchor).position),{x:.5,y:34.5,z:0});
    assert.equal(dawn.parent,null);
    const waymarks=find(creek,'creek-bay:courier-wayfinding');
    assert.equal(waymarks.children.length,4);
    assert.ok(waymarks.children.every(k=>k instanceof three.Sprite));
    const crossed=aUI.view();
    const replay=a.send(cross);assert.ok(replay.status==='ack'&&replay.replayed);
    assert.strictEqual(aUI.refresh(),crossed);
    assert.strictEqual(show(aUI,a),creek);
    walk(a,[6,34],[24,34],[24,20],[28,20],[28,16]);act(a,'accept-courier','saved');show(aUI,a);
    walk(a,[32,16],[32,39],[38,39],[38,49]);act(a,'collect','saved');
    walk(a,[38,45]);act(a,'check','checked');
    walk(a,[48,45],[48,34],[55,34],[55,27],[56,27],[56,21],[57,21]);act(a,'receive','committed');
    show(aUI,a);
    assert.deepEqual(position(node(aUI.anchor).position),{x:57.5,y:21.5,z:0});
    assert.deepEqual(position(find(waymarks,'upper-gate-handoff-board').position),{x:58.5,y:23.5,z:0});
    assert.deepEqual(live(b),bBefore);assert.strictEqual(show(bUI,b),bDawn);
    walk(a,[56,21],[42,21],[42,16],[28,16],[28,20],[24,20],[24,34],[6,34],[0,34]);
    show(aUI,a);act(a,'prepare-crossing','ready');assert.strictEqual(show(aUI,a,'pending'),creek);
    act(a,'cross','crossed');assert.strictEqual(show(aUI,a),dawn);
    assert.equal(live(a).visit,2);assert.equal(creek.parent,null);
    aUI.dispose();aUI.dispose();
    assert.deepEqual(aUI.refresh(),{status:'closed'});
    assert.deepEqual(external.children,[unrelated,node(bUI.group)]);
    assert.equal(a.read().status,'live'); // display does not retire the engine seat
    assert.strictEqual(show(bUI,b),bDawn);
  } finally {aUI.dispose();bUI.dispose();a.close();b.close();}
}));

test('FND834 native viewport moving into a different visit during real art decode never mounts the old one, then a real close detaches only own display',async()=>fixture(async(mem,archive,path)=>{
  const [b,a]=nativePorts(mem,archive,path);
  gate(a);
  let entered=()=>{},resume=()=>{};
  const started=new Promise<void>(f=>{entered=f;}),wait=new Promise<void>(f=>{resume=f;});
  const inFlight=mount(a,async bytes=>{entered();await wait;return decoder(bytes);});
  await started;
  try {
    act(a,'prepare-crossing','ready');act(a,'cross','crossed');
  } finally {resume();}
  const departed=await inFlight;
  departed?.dispose();
  assert.ok(departed===null,'decode must not activate a departed visit');
  const liveUI=need(await mount(a)),container=new three.Group(),sentinel=new three.Group();
  container.add(sentinel,node(liveUI.group));
  try {
    show(liveUI,a);
    a.close();
    assert.deepEqual(liveUI.refresh(),{status:'closed'});
    assert.deepEqual(container.children,[sentinel]);
    assert.equal(node(liveUI.anchor).parent,null);
    const closedMount=await mount(a);
    closedMount?.dispose();
    assert.ok(closedMount===null,'closed read cannot attach');
    assert.equal(b.read().status,'live');
  } finally {liveUI.dispose();a.close();b.close();}
}));

test('FND834 the already-canonical #831 pose reader is compatible; stale and conflicting poses never select another area',async()=>fixture(async(mem,archive,path)=>{
  const [b,a]=installDawnCreekJournalBrowserHosts('in-process-r2-dawn-creek-journal-browser-host@1',{
    profile:'in-process-r2-dawn-creek-journal-room-binding@1',
    rooms:{'dawn-town':'courier-834-town','creek-bay':'courier-834-creek'},journal:options(path),
  },mem,archive,()=>{});
  const open=need(a).open(),other=need(b).open();
  assert.ok(open.status==='connected'&&other.status==='connected');
  const own=open.port,peer=other.port, dawn=live(own);
  // Override is a negative-only fixture replaying one previously genuine
  // snapshot. Successful placement is sourced from the actual leased port.
  let invalid:ReturnType<Stable['read']>|null=null;
  const stage=need(await mount({read:()=>invalid??own.read()}));
  try {
    show(stage,own);gate(own);act(own,'prepare-crossing','ready');act(own,'cross','crossed');
    const creek=show(stage,own),shown=stage.view();
    invalid=dawn;
    assert.strictEqual(stage.refresh(),shown);
    assert.strictEqual(node(stage.group).children[0],creek);
    invalid={...live(own),area:'dawn-town'};
    assert.deepEqual(stage.refresh(),{status:'unavailable'});
    assert.equal(node(stage.group).children.length,0);
    assert.equal(node(stage.anchor).parent,null);
    invalid=null;assert.strictEqual(show(stage,own),creek);
    assert.equal(live(peer).area,'dawn-town');
    stage.dispose();
    assert.equal(live(own).area,'creek-bay');
  } finally {stage.dispose();own.close();peer.close();}
}));

/** Actual isolated local controls, not browser, authentication or public transport. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mountR2CreekJournalTravellerControls} from '../client/src/three/r2_creek_journal_traveller_controls.ts';
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import type {R2AtlasDecoded} from '../client/src/three/r2_actor_atlas.ts';
import {buildDawnCreekSceneArtData} from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import {createDawnCreekPreviewEndpoint} from '../server/src/net/r2_dawn_creek_preview_endpoint.ts';
import {createDawnCreekPreviewFixtureRoutes,previewFixtureOrigin} from '../server/src/net/r2_dawn_creek_preview_routes.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekJournalBrowserHosts } from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import type { DawnCreekJournalPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[WS-FND-840] ${gatePassed}/${gateTotal} 通过`));

const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'sealed-journal-host-840', saveEpoch: 'fresh' } as const;
const roster = ['birch', 'alder'] as const;
const mode = 'in-process-r2-dawn-creek-journal-room-binding@1';
const options = (path: string): DawnCreekJournalPassageOptions => ({
  mode: 'in-process-dawn-creek-journal-passage@1', exactDisposablePath: path, waterPublishers: ['alder'],
  passage: { mode: 'in-process-dawn-creek@1', backend: 'memory', contentKey: scope.contentKey,
    townVersion: 'dawn-town-first-shift@1', creekVersion: scope.mapVersion, worldSaveId: scope.worldSaveId,
    saveEpoch: scope.saveEpoch, authorizedActors: roster, hydraulicOperators: ['alder'] },
});
type Operators=Parameters<Parameters<typeof installDawnCreekJournalBrowserHosts>[4]>[0];
type Cell = readonly [number, number];

function openSqlite(path: string, readOnly = false): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (p: string, o: { readOnly: boolean }) => Native };
  return nodeSqliteConnection(new sqlite.DatabaseSync(path, { readOnly }));
}
async function asyncFixture(run: (memory: SqlConnection, archive: SqlConnection, path: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-journal-host-840-')), path = join(dir, 'journal.sqlite');
  const memory = openSqlite(':memory:'), archive = openSqlite(path);
  let open = true;
  const closeArchive = () => { if (open) { open = false; archive.close(); } };
  try {
    createR2CreekBayStore(memory, { mode: 'create-fresh', storage: { kind: 'memory' },
      scope: { ...scope, chapter: 'creek-bay' }, actors: roster,
      readyClaims: [{ actorId: 'alder', claimId: 'first-alder', revision: 4 },
        { actorId: 'birch', claimId: 'later-birch', revision: 8 }] });
    await run(memory, archive, path);
  } finally { closeArchive(); memory.close(); unlinkSync(path); rmdirSync(dir); }
}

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

type Root={name:string;children:Root[];add(node:Root):void};
const pkg:string='three', three:{Group:new()=>Root}=await import(pkg);
const docFixture={createElement:()=>new ElementFixture()};
class ElementFixture {
  readonly children:ElementFixture[]=[];
  readonly listeners=new Set<()=>void>();
  readonly ownerDocument=docFixture;
  readonly isConnected=false;
  parent:ElementFixture|null=null;textContent='';disabled=false;
  get parentNode(){return this.parent;}
  setAttribute(){}
  appendChild(child:ElementFixture){this.children.push(child);child.parent=this;}
  remove(){if(!this.parent)return;this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;}
  addEventListener(_type:string,fn:()=>void){this.listeners.add(fn);}
  removeEventListener(_type:string,fn:()=>void){this.listeners.delete(fn);}
  press(){if(!this.disabled)this.listeners.forEach(f=>f());}
}
async function settle(check:()=>boolean) {
  for(let i=0;i<100&&!check();i++)await Promise.resolve();
  assert.ok(check(),'captured actual response did not settle');
}
test('FND840 actual own async chapter requests drive the mounted signed stage and finite controls',async()=>
  asyncFixture(async(memory,archive,path)=>{
    const capture:{operators?:Operators}={};
    const seats=installDawnCreekJournalBrowserHosts('in-process-r2-dawn-creek-journal-browser-host@1',{
      profile:mode,rooms:{'dawn-town':'dawn-mounted-own','creek-bay':'creek-mounted-own'},journal:options(path),
    },memory,archive,ops=>{capture.operators=ops;});
    const operator=capture.operators?.[0]?.port;assert.ok(operator);
    const own={},other={},ownCap={},peerCap={};
    const endpoint=createDawnCreekPreviewEndpoint<object>('in-process-r2-preview-endpoint@1',
      {...scope,profile:mode},seats,p=>p===own?{...scope,profile:mode,actorId:'alder'}:
        p===other?{...scope,profile:mode,actorId:'birch'}:null);
    const serve=createDawnCreekPreviewFixtureRoutes('r2-captive-fixture-routes@1',endpoint,[
      {capability:ownCap,principal:own},{capability:peerCap,principal:other},
    ]);
    function call(path:string,command?:unknown,cap=ownCap) {
      return serve(new Request(previewFixtureOrigin+'/__r2_fixture/'+path,{
        method:path==='state'?'GET':'POST',headers:{origin:previewFixtureOrigin,'content-type':'application/json'},
        body:command===undefined?undefined:JSON.stringify(command),
      }),cap);
    }
    assert.equal((await call('open')).status,200);
    assert.equal((await call('open',undefined,peerCap)).status,200);
    const peerFirst=await (await call('state',undefined,peerCap)).json();
    const initial:unknown=await (await call('state')).json();
    const parent=new ElementFixture(), unrelated=new ElementFixture();
    parent.appendChild(unrelated);
    const root=new three.Group(), unrelatedScene=new three.Group();root.add(unrelatedScene);
    let pending:(()=>void)|undefined,hold=false,sends=0,closes=0;
    function releaseAck() {
      const finish=pending;
      assert.ok(finish,'actual server response must have reached its deferred gate');
      pending=undefined;
      finish();
    }
    const host={async send(data:unknown) {
      sends++;
      const reply=await (await call('command',data)).json();
      if(hold)await new Promise<void>(ok=>{pending=ok;});
      return reply;
    },async close(){closes++;await call('close');}};
    const mountOpts={initial,host,keyboard:{addEventListener(){},removeEventListener(){}},
      panel:parent as unknown as HTMLElement,
      scene:{add(group:unknown){
        assert.ok(group instanceof three.Group);root.add(group);
      }},
      art:{three,terrain,manifest,png,decode:decoder}};
    const mount=()=>mountR2CreekJournalTravellerControls('r2-creek-private-journal-traveller@1',mountOpts);
    const mounted=await mount();assert.ok(mounted);const screen=mounted;
    assert.equal(await mount(),null);
    const panel=parent.children[1]!;const [area,status]=panel.children;
    assert.ok(area&&status);
    const trigger=(label:string)=>{
      const b=panel.children.find(x=>x.textContent===label);
      assert.ok(b,label);
      b.press();
      return b;
    };
    function read() {
      const view=screen.view();assert.equal(view.status,'present');
      return view;
    }
    async function walk(...points:Cell[]) {
      for(const [cx,cy] of points) {
        for(let i=0;i<330;i++) {
          const {foot:p}=read(),x=Math.sign(cx+.5-p.x),y=x?0:Math.sign(cy+.5-p.y);
          if(!x&&!y)break;
          screen.startStick(0,0);screen.moveStick(128*x,128*y);
          const step=await screen.sample();
          assert.equal(step.status,'ack');assert.equal(step.result,'moved');
        }
        assert.deepEqual(read().foot,{x:cx+.5,y:cy+.5,z:0});
      }
      screen.release();
    }
    async function action(op:Parameters<typeof screen.action>[0],expected:string) {
      const a=await screen.action(op);assert.equal(a.status,'ack');assert.equal(a.result,expected);
    }
    assert.equal(area.textContent,'晨曦镇');
    await walk([10,12],[9,11]);await action('bucket','observed-empty-fountain');
    await walk([10,12]);await action('choose-postal','chosen');
    await walk([10,5],[25,5]);await action('take-shift','checked-out');
    await walk([25,16],[16,16]);await action('finish-shift','first-shift-complete');
    await walk([25,16]);await action('lamp','observed-return-lamp');
    await walk([10,16],[10,12],[4,12]);await action('sign','personal-bookmark');
    await walk([2,12]);
    trigger('准备过门');
    await settle(()=>screen.view().status==='pending');
    hold=true;
    const before=sends;const crossing=trigger('过门');
    crossing.press();
    assert.equal(sends,before+1);
    assert.equal(status.textContent,'等待确认');
    assert.equal(area.textContent,'晨曦镇');
    await settle(()=>pending!==undefined);
    hold=false;releaseAck();
    await settle(()=>area.textContent==='双叉溪湾');
    assert.equal(read().visit,1);
    assert.deepEqual(read().foot,{x:.5,y:34.5,z:0});
    const traveller=root.children.find(g=>g.name==='dawn-creek:detached-courier-traveller');
    assert.ok(traveller?.children.some(region=>region.children.some(g=>g.name==='creek-bay:courier-wayfinding')));
    trigger('见证最低供水');
    await settle(()=>status.textContent==='操作未获确认');
    await walk([6,34],[24,34],[24,20],[28,20],[28,16]);await action('accept-courier','saved');
    await walk([32,16],[32,39],[38,39],[38,49]);await action('collect','saved');
    await walk([38,45]);await action('check','checked');
    await walk([48,45],[48,34],[55,34],[55,27],[56,27],[56,21],[57,21]);await action('receive','committed');
    trigger('记录送件工作');await settle(()=>status.textContent==='本人记录已确认');
    const workAck=read().ack;
    assert.deepEqual(operator.begin(),{status:'started'});
    for(let i=0;i<4;i++)assert.deepEqual(operator.step(),{status:'trial'});
    assert.deepEqual(operator.openTail(),{status:'trial'});
    for(let i=0;i<96;i++)assert.deepEqual(operator.step(),{status:'trial'});
    assert.equal(operator.installMinimum().status,'commissioned');
    hold=true;
    const witness=trigger('见证最低供水');
    await settle(()=>pending!==undefined);
    assert.equal(read().ack,workAck);
    assert.equal(status.textContent,'等待确认');
    hold=false;releaseAck();
    await settle(()=>status.textContent==='本人记录已确认'&&read().ack===workAck+1);
    hold=true;
    const late=screen.sample();
    await settle(()=>pending!==undefined);
    panel.remove(); // normal parent-driven DOM unmount while a genuine ack is held
    assert.equal(closes,0);
    releaseAck();
    assert.deepEqual(await late,{status:'denied',reason:'closed'});
    assert.equal(closes,1);
    assert.equal(witness.listeners.size,0);
    screen.dispose();screen.dispose();
    assert.deepEqual(screen.view(),{status:'closed'});
    assert.equal(await mount(),null);
    assert.deepEqual(parent.children,[unrelated]);assert.deepEqual(root.children,[unrelatedScene]);
    assert.deepEqual(await (await call('state',undefined,peerCap)).json(),peerFirst);
    let peerCloses=0;
    const peerMount=await mountR2CreekJournalTravellerControls('r2-creek-private-journal-traveller@1',{
      ...mountOpts,initial:peerFirst,host:{async send(data:unknown){
        const actual=await (await call('command',data,peerCap)).json();
        assert.equal(actual.status,'ack');
        return {...actual,frame:peerFirst}; // an obsolete pose must not render after a real new ack
      },async close(){peerCloses++;await call('close',undefined,peerCap);}},
    });
    assert.ok(peerMount);
    assert.deepEqual(await peerMount.sample(),{status:'denied',reason:'closed'});
    assert.deepEqual(peerMount.view(),{status:'closed'});
    assert.equal(peerCloses,1);
    assert.deepEqual(parent.children,[unrelated]);assert.deepEqual(root.children,[unrelatedScene]);
    let detachedSends=0,detachedCloses=0;
    const detachable=await mountR2CreekJournalTravellerControls('r2-creek-private-journal-traveller@1',{
      ...mountOpts,initial:peerFirst,host:{async send(){detachedSends++;return null;},close(){detachedCloses++;}},
    });
    assert.ok(detachable);
    const movedButton=parent.children[1]?.children.find(n=>n.textContent==='见证最低供水');
    assert.ok(movedButton);
    movedButton.remove();unrelated.appendChild(movedButton);
    movedButton.press();
    assert.equal(detachedSends,0);assert.equal(detachedCloses,1);
    assert.equal(movedButton.listeners.size,0);
    assert.deepEqual(detachable.view(),{status:'closed'});
    assert.deepEqual(unrelated.children,[]);
    assert.deepEqual(parent.children,[unrelated]);assert.deepEqual(root.children,[unrelatedScene]);
  }));

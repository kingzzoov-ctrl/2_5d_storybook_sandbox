import {createDawnCreekPreviewFixtureRoutes,previewFixtureOrigin} from '../server/src/net/r2_dawn_creek_preview_routes.ts';
import {bindDawnCreekAsyncControls} from '../client/src/net/r2_dawn_creek_async_controls.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {nodeSqliteConnection} from '../server/src/db/driver.sqlite.ts';
import {createR2CreekBayStore} from '../server/src/db/r2_creek_bay_store.ts';
import {installDawnCreekBrowserHosts} from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import {createDawnCreekPreviewEndpoint} from '../server/src/net/r2_dawn_creek_preview_endpoint.ts';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[WS-FND-813] ${gatePassed}/${gateTotal} 通过`));

test('FND813 delayed real fixture motion, release, crossing and late close never predict',async()=>{
  const scope={contentKey:'storybook-r2-preview@1',worldSaveId:'async-813',saveEpoch:'one'} as const;
  const profile='in-process-r2-dawn-creek-room-binding@1' as const;
  const actors=['alder','birch'] as const;
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const builtin=process.getBuiltinModule('node:sqlite') as {DatabaseSync:new(path:string)=>Native};
  const db=nodeSqliteConnection(new builtin.DatabaseSync(':memory:'));
  try {
    createR2CreekBayStore(db,{mode:'create-fresh',storage:{kind:'memory'},actors,readyClaims:[],
      scope:{...scope,mapVersion:'creek-bay-graybox@2',chapter:'creek-bay'}});
    const seats=installDawnCreekBrowserHosts('in-process-r2-dawn-creek-browser-host@1',{
      profile,rooms:{'dawn-town':'dawn-view','creek-bay':'creek-view'},
      passage:{mode:'in-process-dawn-creek@1',backend:'memory',...scope,townVersion:'dawn-town-first-shift@1',
        creekVersion:'creek-bay-graybox@2',authorizedActors:actors,hydraulicOperators:['alder']},
    },db);
    const a={},b={},stale={};
    const roster=new Map([[a,{...scope,profile,actorId:'alder'}],[b,{...scope,profile,actorId:'birch'}],
      [stale,{...scope,profile,actorId:'alder',saveEpoch:'old'}]]);
    const engine=createDawnCreekPreviewEndpoint<object>('in-process-r2-preview-endpoint@1',{...scope,profile},seats,
      principal=>roster.get(principal)??null);
    const cap={};
    const handle=createDawnCreekPreviewFixtureRoutes('r2-captive-fixture-routes@1',engine,[{capability:cap,principal:a}]);
    const call=(path:string,raw?:string)=>handle(new Request(previewFixtureOrigin+'/__r2_fixture/'+path,{
      method:path==='state'?'GET':'POST',body:raw,headers:{origin:previewFixtureOrigin,'content-type':'application/json'},
    }),cap);
    assert.equal((await call('open')).status,200);
    let barrier:Promise<void>|null=null;
    let transmissions=0,closes=0;
    const controls=bindDawnCreekAsyncControls(await (await call('state')).json(),{
      async send(command) {
        transmissions++;
        const reply=await (await call('command',JSON.stringify(command))).json();
        await barrier;
        return reply;
      },
      async close(){closes++;await call('close');},
    },{addEventListener(){},removeEventListener(){}});
    const read=()=>{
      const frame=controls.view();
      assert.equal(frame.status,'live');assert.ok(frame.position);
      return {frame,p:frame.position};
    };
    function stick(x:number,y:number) {controls.startStick(0,0);controls.moveStick(128*x,128*y);}
    function delay() {
      let unblock:()=>void=()=>{};
      barrier=new Promise<void>(ok=>{unblock=ok;});
      return ()=>{unblock();barrier=null;};
    }
    const resume=delay(), before=read().p;
    stick(1,0);
    const pending=controls.sample();
    assert.deepEqual(read().p,before);
    assert.deepEqual(await controls.sample(),{status:'denied',reason:'busy'});
    assert.equal(transmissions,1);
    controls.release();resume();
    const moved=await pending;
    assert.equal(moved.status,'ack');assert.equal(moved.result,'moved');
    assert.equal(read().p.x,before.x+.25);
    const resting=await controls.sample();
    assert.equal(resting.status,'ack');assert.equal(resting.result,'idle');
    assert.equal(read().p.x,before.x+.25);

    async function walk(...coords:(readonly [number,number])[]) {
      for(const [cx,cy] of coords) {
        for(let i=0;i<200;i++) {
          const {p}=read(),x=Math.sign(cx+.5-p.x),y=x?0:Math.sign(cy+.5-p.y);
          if(!x&&!y)break;
          stick(x,y);
          const ack=await controls.sample();
          assert.equal(ack.status,'ack');assert.equal(ack.result,'moved');
        }
        assert.deepEqual(read().p,{x:cx+.5,y:cy+.5,z:0});
      }
      controls.release();
    }
    async function action(op:Parameters<typeof controls.action>[0],result:string) {
      const ack=await controls.action(op);
      assert.equal(ack.status,'ack');assert.equal(ack.result,result);
    }
    await walk([10,12],[9,11]);await action('bucket','observed-empty-fountain');
    await walk([10,12]);await action('choose-postal','chosen');
    await walk([10,5],[25,5]);await action('take-shift','checked-out');
    await walk([25,16],[16,16]);await action('finish-shift','first-shift-complete');
    await walk([25,16]);await action('lamp','observed-return-lamp');
    await walk([10,16],[10,12],[4,12]);await action('sign','personal-bookmark');
    await walk([2,12]);await action('prepare-crossing','ready');
    const crossing=delay();
    const arrived=controls.action('cross');
    assert.equal(read().frame.area,'dawn-town');
    assert.equal(read().frame.visit,0);
    crossing();
    const cross=await arrived;
    assert.equal(cross.status,'ack');assert.equal(cross.result,'crossed');
    assert.equal(read().frame.area,'creek-bay');assert.equal(read().frame.visit,1);
    const finish=delay(), last=controls.sample();
    controls.dispose();controls.dispose();
    assert.equal(closes,1);
    finish();
    assert.deepEqual(await last,{status:'denied',reason:'closed'});
    assert.deepEqual(controls.view(),{status:'denied',reason:'closed'});
  } finally {db.close();}
});

test('FND813 retains no stale visit, projected private fields or automatic retry', async()=>{
  const f={status:'live',area:'dawn-town',visit:0,ack:0,pending:false,position:{x:1.5,y:2.5,z:0},privateKey:'hidden'};
  let sent=0,closes=0;
  const c=bindDawnCreekAsyncControls(f,{async send(){sent++;return {status:'ack',seq:1,replayed:false,
    frame:{...f,visit:1,ack:1},result:{status:'moved'}};},close(){closes++;}},
    {addEventListener(){},removeEventListener(){}});
  assert.equal('privateKey' in c.view(),false);
  assert.deepEqual(await c.sample(),{status:'denied',reason:'closed'});
  assert.deepEqual(await c.sample(),{status:'denied',reason:'closed'});
  assert.equal(sent,1);assert.equal(closes,1);
});

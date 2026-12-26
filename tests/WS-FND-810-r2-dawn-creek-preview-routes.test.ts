import {createDawnCreekPreviewFixtureRoutes,previewFixtureOrigin} from '../server/src/net/r2_dawn_creek_preview_routes.ts';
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
gateAfter(() => console.log(`[WS-FND-810] ${gatePassed}/${gateTotal} 通过`));

test('FND810 exact fixture requests drive real crossing and refuse out-of-scope requests',async()=>{
  const scope={contentKey:'storybook-r2-preview@1',worldSaveId:'route-810',saveEpoch:'one'} as const;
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
    const caps=[Object.freeze({}),Object.freeze({}),Object.freeze({})] as const;
    for(const capability of [null,'a',1]) {
      assert.throws(()=>Reflect.apply(createDawnCreekPreviewFixtureRoutes,undefined,
        ['r2-captive-fixture-routes@1',engine,[{capability,principal:a}]]),/object identities/);
    }
    const handle=createDawnCreekPreviewFixtureRoutes('r2-captive-fixture-routes@1',engine,[
      {capability:caps[0],principal:a},{capability:caps[1],principal:b},{capability:caps[2],principal:stale},
    ]);
    function request(path:string,raw?:string,method=path==='state'?'GET':'POST',origin=previewFixtureOrigin) {
      return new Request(previewFixtureOrigin+'/__r2_fixture/'+path,{method,body:raw,
        headers:{origin,'content-type':'application/json'}});
    }
    const call=(path:string,raw?:string,cap:object=caps[0])=>handle(request(path,raw),cap);
    assert.equal((await call('open',undefined,{})).status,403);
    assert.equal((await call('open',undefined,caps[2])).status,403);
    assert.equal((await handle(request('open',undefined,'POST','https://other.invalid'),caps[0])).status,403);
    assert.equal((await handle(request('open',undefined,'GET'),caps[0])).status,405);
    assert.equal((await call('open?key=a')).status,404);
    assert.equal((await call('open','{}')).status,400);
    assert.deepEqual(await (await call('open')).json(),{status:'connected'});
    assert.equal((await call('open')).status,403);
    assert.deepEqual(await (await call('open',undefined,caps[1])).json(),{status:'connected'});
    const read=async()=>await (await call('state')).json();
    const other=await (await call('state',undefined,caps[1])).json();
    assert.equal((await call('command',' '.repeat(257))).status,400);
    assert.equal((await call('command',undefined)).status,400);
    const locked=request('command','{}');
    const reader=locked.body?.getReader();
    assert.ok(reader);
    try {
      const rejected=await handle(locked,caps[0]);
      assert.equal(rejected.status,400);
      assert.deepEqual(await rejected.json(),{status:'denied'});
      assert.equal(locked.body?.locked,true);
    } finally {reader.releaseLock();}
    const consumed=request('command','{}');
    await consumed.text();
    assert.equal((await handle(consumed,caps[0])).status,400);
    assert.deepEqual(await (await call('command','{"seq":1,"visit":0,"op":"sign","actorId":"birch"}')).json(),
      {status:'denied',reason:'invalid-request'});
    assert.equal((await read()).ack,0);
    const send=async(op:string,more={})=>{
      const f=await read();
      const r=await (await call('command',JSON.stringify({seq:f.ack+1,visit:f.visit,op,...more}))).json();
      assert.equal(r.status,'ack');
      return r;
    };
    async function walk(...coords:(readonly [number,number])[]) {
      for(const [cx,cy] of coords) {
        for(let i=0;i<200;i++) {
          const {position:p}=await read(),x=Math.sign(cx+.5-p.x),y=x?0:Math.sign(cy+.5-p.y);
          if(!x&&!y)break;
          assert.equal((await send('move',{x,y})).result.status,'moved');
        }
        assert.deepEqual((await read()).position,{x:cx+.5,y:cy+.5,z:0});
      }
    }
    await walk([10,12],[9,11]);assert.equal((await send('bucket')).result.status,'observed-empty-fountain');
    await walk([10,12]);assert.equal((await send('choose-postal')).result.status,'chosen');
    await walk([10,5],[25,5]);assert.equal((await send('take-shift')).result.status,'checked-out');
    await walk([25,16],[16,16]);assert.equal((await send('finish-shift')).result.status,'first-shift-complete');
    await walk([25,16]);assert.equal((await send('lamp')).result.status,'observed-return-lamp');
    await walk([10,16],[10,12],[4,12]);assert.equal((await send('sign')).result.status,'personal-bookmark');
    await walk([2,12]);assert.equal((await send('prepare-crossing')).result.status,'ready');
    const before=await read();
    const cross=JSON.stringify({seq:before.ack+1,visit:before.visit,op:'cross'});
    const entered=await (await call('command',cross)).json();
    assert.equal(entered.result.status,'crossed');
    assert.deepEqual([entered.frame.area,entered.frame.visit],['creek-bay',1]);
    const replay=await (await call('command',cross)).json();
    assert.equal(replay.replayed,true);
    assert.deepEqual(replay.frame,entered.frame);
    assert.deepEqual(await (await call('state',undefined,caps[1])).json(),other);
    let streamController:ReadableStreamDefaultController<Uint8Array>|undefined;
    const init={method:'POST',duplex:'half',headers:{origin:previewFixtureOrigin,'content-type':'application/json'},
      body:new ReadableStream<Uint8Array>({start(c){streamController=c;}})};
    const pending=handle(new Request(previewFixtureOrigin+'/__r2_fixture/command',init),caps[0]);
    assert.deepEqual(await (await call('close')).json(),{status:'closed'});
    assert.ok(streamController);
    streamController.enqueue(new TextEncoder().encode(cross));
    streamController.close();
    assert.equal((await pending).status,403);
    assert.equal((await call('command',cross)).status,403);
    assert.equal((await call('open')).status,403);
    const peer=await (await call('command',JSON.stringify({seq:1,visit:0,op:'move',x:1,y:0}),caps[1])).json();
    assert.equal(peer.result.status,'moved');
    roster.delete(b);
    assert.deepEqual(await (await call('state',undefined,caps[1])).json(),{status:'denied',reason:'closed'});
  } finally {db.close();}
});

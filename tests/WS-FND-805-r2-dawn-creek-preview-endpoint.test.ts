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
gateAfter(() => console.log(`[WS-FND-805] ${gatePassed}/${gateTotal} 通过`));

test('FND805 binds actual fresh seats; crossing, replay, expiry and close belong to one owner',()=>{
  const scope={contentKey:'storybook-r2-preview@1',worldSaveId:'endpoint-805',saveEpoch:'one'} as const;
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
    const unauthorized={status:'denied',reason:'not-authorized'};
    assert.deepEqual(engine.open(stale),unauthorized);
    assert.deepEqual(engine.open({actorId:'alder'}),unauthorized);
    const first=engine.open(a),second=engine.open(b);
    assert.equal(first.status,'connected');assert.equal(second.status,'connected');
    assert.deepEqual(engine.open(a),unauthorized);
    const own=first.endpoint,peer=second.endpoint;
    const read=()=>{
      const f=own.read();
      assert.equal(f.status,'live');assert.ok(f.position);
      return {f,p:f.position};
    };
    const send=(op:string,more={})=>{
      const {f}=read();
      const r=own.dispatch(JSON.stringify({seq:f.ack+1,visit:f.visit,op,...more}));
      assert.equal(r.status,'ack');
      return r;
    };
    for(const raw of ['[1]','{',' '.repeat(257),'{"seq":1,"visit":0,"op":"sign","actorId":"birch"}'])
      assert.deepEqual(own.dispatch(raw),{status:'denied',reason:'invalid-request'});
    assert.equal(read().f.ack,0);
    function walk(...coords:(readonly [number,number])[]) {
      for(const [cx,cy] of coords) {
        for(let i=0;i<200;i++) {
          const {p}=read(),x=Math.sign(cx+.5-p.x),y=x?0:Math.sign(cy+.5-p.y);
          if(!x&&!y)break;
          assert.equal(send('move',{x,y}).result.status,'moved');
        }
        assert.deepEqual(read().p,{x:cx+.5,y:cy+.5,z:0});
      }
    }
    const other=peer.read();
    walk([10,12],[9,11]);assert.equal(send('bucket').result.status,'observed-empty-fountain');
    walk([10,12]);assert.equal(send('choose-postal').result.status,'chosen');
    walk([10,5],[25,5]);assert.equal(send('take-shift').result.status,'checked-out');
    walk([25,16],[16,16]);assert.equal(send('finish-shift').result.status,'first-shift-complete');
    walk([25,16]);assert.equal(send('lamp').result.status,'observed-return-lamp');
    walk([10,16],[10,12],[4,12]);assert.equal(send('sign').result.status,'personal-bookmark');
    walk([2,12]);assert.equal(send('prepare-crossing').result.status,'ready');
    const before=read().f;
    const cross=JSON.stringify({seq:before.ack+1,visit:before.visit,op:'cross'});
    const entered=own.dispatch(cross);
    assert.equal(entered.status,'ack');assert.equal(entered.result.status,'crossed');
    assert.deepEqual([entered.frame.area,entered.frame.visit],['creek-bay',1]);
    const replay=own.dispatch(cross);
    assert.equal(replay.status,'ack');assert.equal(replay.replayed,true);
    assert.deepEqual(replay.frame,entered.frame);
    assert.deepEqual(Object.keys(entered.frame).sort(),['ack','area','pending','position','status','visit']);
    assert.deepEqual(own.dispatch(JSON.stringify({seq:entered.seq+1,visit:0,op:'move',x:1,y:0})),
      {status:'denied',reason:'stale-visit'});
    assert.deepEqual(peer.read(),other);
    roster.delete(a);
    assert.deepEqual(own.dispatch(cross),{status:'denied',reason:'closed'});
    assert.equal(own.close(),false);assert.deepEqual(engine.open(a),unauthorized);
    assert.equal(peer.dispatch(JSON.stringify({seq:1,visit:0,op:'move',x:1,y:0})).status,'ack');
    assert.equal(peer.close(),true);assert.equal(peer.close(),false);
  } finally {db.close();}
});

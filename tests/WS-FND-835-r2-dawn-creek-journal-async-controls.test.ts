/** Actual isolated local controls, not browser, authentication or public transport. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import { bindDawnCreekAsyncControls, bindDawnCreekJournalAsyncControls } from '../client/src/net/r2_dawn_creek_async_controls.ts';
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
gateAfter(() => console.log(`[WS-FND-835] ${gatePassed}/${gateTotal} 通过`));

const scope = { contentKey: 'storybook-r2-preview@1', mapVersion: 'creek-bay-graybox@2',
  worldSaveId: 'sealed-journal-host-835', saveEpoch: 'fresh' } as const;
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
  const dir = mkdtempSync(join(tmpdir(), 'r2-journal-host-835-')), path = join(dir, 'journal.sqlite');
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

test('FND835 async journal controls confirm only actual own chapter operations through the captive request stack',async()=>
  asyncFixture(async(memory,archive,path)=>{
    const capture:{operators?:Operators}={};
    const seats=installDawnCreekJournalBrowserHosts('in-process-r2-dawn-creek-journal-browser-host@1',{
      profile:mode,rooms:{'dawn-town':'dawn-async-own','creek-bay':'creek-async-own'},journal:options(path),
    },memory,archive,ops=>{capture.operators=ops;});
    const operator=capture.operators?.[0]?.port;
    assert.ok(operator);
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
    const keys={addEventListener(){},removeEventListener(){}};
    let sent=0, release:(()=>void)|undefined, pauseAck=false;
    const port={async send(command:unknown) {
      sent++;
      const reply:unknown=await (await call('command',command)).json();
      if(pauseAck)await new Promise<void>(ok=>{release=ok;});
      return reply;
    },async close(){await call('close');}};
    const legacy=bindDawnCreekAsyncControls(initial,{...port,close(){}},keys);
    assert.equal('journalAction' in legacy,false);
    assert.deepEqual(await Reflect.apply(legacy.action,undefined,['record-courier-work']),
      {status:'denied',reason:'invalid-journal-action'});
    legacy.dispose();
    const c=bindDawnCreekJournalAsyncControls('r2-dawn-creek-journal-async@1',initial,port,keys);
    assert.deepEqual(await Reflect.apply(c.journalAction,undefined,['installMinimum']),
      {status:'denied',reason:'invalid-journal-action'});
    assert.equal(sent,0);
    function read() {
      const frame=c.view();assert.equal(frame.status,'live');assert.ok(frame.position);
      return {frame,p:frame.position};
    }
    async function walk(...points:Cell[]) {
      for(const [cx,cy] of points) {
        for(let i=0;i<330;i++) {
          const {p}=read(),x=Math.sign(cx+.5-p.x),y=x?0:Math.sign(cy+.5-p.y);
          if(!x&&!y)break;
          c.startStick(0,0);c.moveStick(128*x,128*y);
          const step=await c.sample();
          assert.equal(step.status,'ack');assert.equal(step.result,'moved');
        }
        assert.deepEqual(read().p,{x:cx+.5,y:cy+.5,z:0});
      }
      c.release();
    }
    async function action(op:Parameters<typeof c.action>[0],expected:string) {
      const a=await c.action(op);assert.equal(a.status,'ack');assert.equal(a.result,expected);
    }
    await walk([10,12],[9,11]);await action('bucket','observed-empty-fountain');
    await walk([10,12]);await action('choose-postal','chosen');
    await walk([10,5],[25,5]);await action('take-shift','checked-out');
    await walk([25,16],[16,16]);await action('finish-shift','first-shift-complete');
    await walk([25,16]);await action('lamp','observed-return-lamp');
    await walk([10,16],[10,12],[4,12]);await action('sign','personal-bookmark');
    await walk([2,12]);await action('prepare-crossing','ready');await action('cross','crossed');
    assert.equal(read().frame.visit,1);
    const tooEarly=await c.journalAction('witness-minimum');
    assert.equal(tooEarly.status,'ack');assert.equal(tooEarly.result,'denied');
    await walk([6,34],[24,34],[24,20],[28,20],[28,16]);await action('accept-courier','saved');
    await walk([32,16],[32,39],[38,39],[38,49]);await action('collect','saved');
    await walk([38,45]);await action('check','checked');
    await walk([48,45],[48,34],[55,34],[55,27],[56,27],[56,21],[57,21]);await action('receive','committed');
    pauseAck=true;
    const before=read().frame.ack, work=c.journalAction('record-courier-work');
    assert.equal(read().frame.ack,before);
    assert.deepEqual(await c.journalAction('witness-minimum'),{status:'denied',reason:'busy'});
    for(let i=0;i<30&&!release;i++)await Promise.resolve();
    assert.ok(release);
    release();pauseAck=false;
    const done=await work;
    assert.equal(done.status,'ack');assert.equal(done.result,'saved');
    assert.deepEqual(Object.keys(done).sort(),['frame','result','seq','status']);
    assert.deepEqual(Object.keys(done.frame).sort(),['ack','area','pending','position','status','visit']);
    assert.equal(done.frame.ack,before+1);
    assert.deepEqual(operator.begin(),{status:'started'});
    for(let i=0;i<4;i++)assert.deepEqual(operator.step(),{status:'trial'});
    assert.deepEqual(operator.openTail(),{status:'trial'});
    for(let i=0;i<96;i++)assert.deepEqual(operator.step(),{status:'trial'});
    assert.equal(operator.installMinimum().status,'commissioned');
    const witness=await c.journalAction('witness-minimum');
    assert.equal(witness.status,'ack');assert.equal(witness.result,'saved');
    c.dispose();
    assert.deepEqual(await c.journalAction('witness-minimum'),{status:'denied',reason:'closed'});
    assert.deepEqual(await (await call('state',undefined,peerCap)).json(),peerFirst);
  }));

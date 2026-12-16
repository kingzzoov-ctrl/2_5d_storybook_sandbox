import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekRoomBindings, type DawnCreekRoomBindingOptions } from '../server/src/sim/r2_dawn_creek_room_binding.ts';

const options: DawnCreekRoomBindingOptions = {
  profile:'in-process-r2-dawn-creek-room-binding@1',
  rooms:{'dawn-town':'town-practice', 'creek-bay':'creek-practice'},
  passage:{mode:'in-process-dawn-creek@1', backend:'memory', contentKey:'storybook-r2-preview@1',
    townVersion:'dawn-town-first-shift@1', creekVersion:'creek-bay-graybox@2',
    worldSaveId:'room-study', saveEpoch:'r2-e1', authorizedActors:['reed','birch'], hydraulicOperators:['birch']},
};
type Binding = ReturnType<typeof installDawnCreekRoomBindings>[number];
type Port = Extract<ReturnType<Binding['redeem']>,{status:'bound'}>['port'];
const deny = <R extends string>(reason:R) => ({status:'denied' as const, reason});
type Cell = readonly [number,number];

function fixture(run:(a:Binding,b:Binding)=>void, o=options) {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new (name:string)=>Native};
  const db=nodeSqliteConnection(new sqlite.DatabaseSync(':memory:'));
  try {
    createR2CreekBayStore(db,{mode:'create-fresh',storage:{kind:'memory'},actors:o.passage.authorizedActors,readyClaims:[],
      scope:{worldSaveId:o.passage.worldSaveId,saveEpoch:o.passage.saveEpoch,contentKey:o.passage.contentKey,
        mapVersion:o.passage.creekVersion,chapter:'creek-bay'}});
    const [a,b]=installDawnCreekRoomBindings(o,db);
    try {run(a!,b!);} finally {a!.revoke(); b!.revoke();}
  } finally {db.close();}
}
function issue(b:Binding) {
  const a=b.issue();
  if (a.status!=='issued') throw new Error('No trusted per-visit issue: '+a.reason);
  return a.ticket;
}
function redeem(b:Binding,ticket:unknown=issue(b)) {
  const a=b.redeem(ticket);
  if (a.status!=='bound') throw new Error('No owned room lease');
  return a;
}
function frame(p:Port) {
  const f=p.read();
  if(f.status!=='live' || !f.position) throw new Error('No actual body');
  return {...f,position:f.position};
}
function action(p:Port,op:string,status:string) {
  const {visit,ack}=frame(p);
  const r=p.send({seq:ack+1,visit,op});
  if(r.status!=='ack') throw new Error('Not evaluated by gameplay session: '+r.reason);
  eq(r.result.status,status);
  return r;
}
function walk(p:Port,...cells:Cell[]) {
  for(const [cx,cy] of cells) {
    const tx=cx+0.5, ty=cy+0.5;
    let budget=350;
    for(;;) {
      const {visit,ack,position:{x,y}}=frame(p);
      if (x===tx && y===ty) break;
      if (!budget--) throw new Error('Walk exceeded allowed steps');
      const dx=Math.sign(tx-x), dy=dx ? 0 : Math.sign(ty-y);
      const r=p.send({seq:ack+1,visit,op:'move',x:dx,y:dy});
      if(r.status!=='ack' || r.result.status!=='moved') throw new Error('Real walk blocked at '+x+','+y);
    }
  }
}
function prepareTone(p:Port) {
  walk(p,[10,12],[9,11]);
  action(p,'bucket','observed-empty-fountain');
  walk(p,[10,12]);
  action(p,'choose-workshop','chosen');
  walk(p,[10,5]);
  action(p,'take-shift','checked-out');
  action(p,'set-stop','practice-jig');
  action(p,'press','practice-jig');
  action(p,'finish-shift','first-shift-complete');
  walk(p,[25,5],[25,16]);
  action(p,'lamp','observed-return-lamp');
  walk(p,[10,16],[10,12],[4,12]);
  action(p,'sign','personal-bookmark');
  walk(p,[2,12]);
  action(p,'prepare-crossing','ready');
}

test('FND769-1 each exact bridge ticket binds one owned room visit and rejects copies/replay/foreign actor or other installation',()=>fixture((host,other)=>{
  const ticket=issue(host);
  eq(host.issue(),deny('ticket-already-issued'));
  eq(host.redeem(null),deny('not-redeemable'));
  eq(host.redeem({...ticket}),deny('not-redeemable'));
  eq(other.redeem(ticket),deny('not-redeemable'));
  fixture(foreign=>eq(foreign.redeem(ticket),deny('not-redeemable')),
    {...options,passage:{...options.passage,worldSaveId:'room-elsewhere',saveEpoch:'other'}});
  const one=redeem(host,ticket);
  eq(one.scope,{profile:options.profile,worldSaveId:'room-study',saveEpoch:'r2-e1',area:'dawn-town',roomId:'town-practice',visit:0});
  eq(host.redeem(ticket),deny('not-redeemable'));
  eq(host.issue(),deny('visit-already-bound'));
  const peer=redeem(other);
  const before=frame(peer.port);
  const own=frame(one.port);
  const cmd={seq:own.ack+1,visit:own.visit,op:'move',x:0,y:1};
  const moved=one.port.send(cmd);
  if(moved.status!=='ack') throw new Error('No actual gameplay ack');
  eq(moved.result.status,'moved');
  const echoed=one.port.send(cmd);
  ok(echoed.status==='ack' && echoed.replayed);
  eq(frame(peer.port),before);
  for(const hidden of ['actorId','open','current','connection','scope','redeem']) ok(!Object.hasOwn(one.port,hidden));
}));

test('FND769-2 genuine crossing invalidates the old lease immediately while successor keeps the same sequence and independent actor',()=>fixture((host,other)=>{
  const {port}=redeem(host), peer=redeem(other).port;
  const before=frame(peer);
  prepareTone(port);
  const crossed=action(port,'cross','crossed');
  eq(crossed.frame.status,'live');
  if(crossed.frame.status!=='live') throw new Error('No live crossing frame');
  eq([crossed.frame.area,crossed.frame.visit],['creek-bay',1]);
  eq(port.read(),deny('closed'));
  eq(port.send({seq:crossed.seq,visit:0,op:'cross'}),deny('closed'));
  port.close(); // stale close must not revoke the new visit
  const newLease=redeem(host);
  eq([newLease.scope.roomId,newLease.scope.visit],['creek-practice',1]);
  eq(frame(newLease.port).ack,crossed.seq);
  eq(newLease.port.send({seq:crossed.seq+1,visit:0,op:'prepare-crossing'}),deny('stale-visit'));
  eq(frame(newLease.port).ack,crossed.seq);
  eq(frame(peer),before);
  action(newLease.port,'prepare-crossing','ready');
  action(newLease.port,'cross','crossed');
  eq(newLease.port.read(),deny('closed'));
  const returned=redeem(host);
  eq([returned.scope.roomId,returned.scope.visit],['town-practice',2]);
  eq(port.read(),deny('closed')); // same room later, different visit
}));

test('FND769-3 revoke pending or active host lease is terminal, closes only own port, does not reopen and leaves other actor live',()=>fixture((host,other)=>{
  const draft=issue(host);
  const peer=redeem(other).port;
  const own=frame(peer);
  host.revoke();
  host.revoke();
  eq(host.redeem(draft),deny('not-redeemable'));
  eq(host.issue(),deny('retired'));
  eq(frame(peer),own);
  prepareTone(peer);
  other.revoke();
  peer.close();
  other.revoke();
  eq(peer.read(),deny('closed'));
  eq(peer.send({seq:1,visit:0,op:'cross'}),deny('closed'));
  eq(other.issue(),deny('retired'));
}));

report('WS-FND-769');

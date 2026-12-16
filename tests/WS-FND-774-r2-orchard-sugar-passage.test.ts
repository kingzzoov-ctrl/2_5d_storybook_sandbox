import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createR2OrchardSugarPassage, type R2OrchardSugarPassageOptions } from '../server/src/sim/r2_orchard_sugar_passage.ts';
import { ORCHARD_NODES as n, ORCHARD_ROADS as orchardRoads } from '../server/src/world/chapters/orchard_valley_scene.ts';
import { SHOAL_ROADS as sugarRoads } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';

const opts: R2OrchardSugarPassageOptions = {
  mode: 'in-process-orchard-sugar-passage@1', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  orchardMap: 'orchard-valley-first-mill@1', sugarMap: 'sugar-tide-shoal-dry-carry@1',
  worldSaveId: 'r2-orchard-sugar-774', saveEpoch: 'e1', authorizedActors: ['birch', 'alder'],
};
type Member = ReturnType<typeof createR2OrchardSugarPassage>[number];
type Port = ReturnType<Member['current']>;
type Orchard = Extract<Port, { area: 'orchard-valley' }>;
type Sugar = Extract<Port, { area: 'sugar-tide-shoal' }>;
type Cell = readonly [number, number];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const stale = deny('stale-visit'), wrong = deny('gate-unavailable'), pending = deny('passage-pending');
const empty = { status: 'custody', depositedLots: 0, flourInEscrow: 0, disposition: 'depositing', discarded: null } as const;
const note = { status: 'private-transfer-rehearsal', key: 'orchard-valley:sugar-transfer-rehearsal' } as const;
const back = (v: readonly Cell[]) => [...v].reverse();
function room() {
  const crew = createR2OrchardSugarPassage(opts);
  const a = crew.find(o => o.actorId === 'alder'), b = crew.find(o => o.actorId === 'birch');
  if (!a || !b) throw new Error('Missing matched private acting ports');
  return { a, b };
}
function orchard(member: Member): Orchard {
  const p = member.current();
  if (p.area !== 'orchard-valley') throw new Error('Expected active Orchard port');
  return p;
}
function sugar(member: Member): Sugar {
  const p = member.current();
  if (p.area !== 'sugar-tide-shoal') throw new Error('Expected active Sugar port');
  return p;
}
function view<P extends Port>(p: P) {
  const v = p.view();
  if (v.status !== 'view' || !v.position) throw new Error('Missing real body');
  return v;
}
function walk(p: Port, ...cells: Cell[]) {
  let { x, y } = view(p).position!;
  for (const [cx, cy] of cells) {
    const tx = cx + .5, ty = cy + .5;
    for (let k = 0; x !== tx || y !== ty; k++) {
      if (k >= 400) throw new Error('No physical path to authored area');
      const dx = Math.sign(tx - x) * Math.min(.25, Math.abs(tx - x));
      const dy = dx === 0 ? Math.sign(ty - y) * Math.min(.25, Math.abs(ty - y)) : 0;
      const r = p.move(dx, dy);
      if (r.status !== 'moved' || !r.position) throw new Error('Real collision stopped ' + x + ',' + y);
      ({x,y} = r.position);
    }
    eq(view(p).position, { x: tx, y: ty, z: 0 });
  }
}
function ticket(p: Port) {
  const r = p.prepare();
  if (r.status !== 'ready') throw new Error('Physical route is unavailable: ' + r.reason);
  return r;
}
function out(m: Member, p: Orchard) {
  eq(ticket(p).cross(), { status: 'crossed', destination: 'sugar-tide-shoal' });
  return sugar(m);
}
function home(m: Member, p: Sugar) {
  eq(ticket(p).cross(), { status: 'crossed', destination: 'orchard-valley' });
  return orchard(m);
}
function farmWalk(p: Orchard) {
  walk(p, n.drying);
  eq(p.observeTerrace('dry-deck').status, 'observed');
  walk(p, [20,16], n.floodedEdge);
  eq(p.observeTerrace('closed-low-terrace').status, 'observed');
  walk(p, [20,16], [18,16], n.farm);
}
function lot(p: Orchard, mill: 'west' | 'east', expected: number) {
  const picked = p.takeBatch(mill);
  if (picked.status !== 'checked-out') throw new Error('Missing real checked-out mill lot');
  ok(!Object.hasOwn(picked, 'hold'));
  eq([picked.trial.grain, picked.trial.flour], [2, 0]);
  eq(p.deposit(), deny('wrong-stage'));
  if (mill === 'west') walk(p, [18,16], n.drying, n.west);
  else walk(p, [26,10], n.east);
  eq(p.mill(mill, 'load').status, 'trial-operation');
  eq(p.mill(mill, 'turn').status, 'trial-operation');
  const complete = p.mill(mill,'weigh');
  if (complete.status !== 'trial-operation') throw new Error('No physical scale acceptance');
  eq([complete.trial.stage, complete.trial.grain, complete.trial.flour], ['weighed',0,1]);
  eq(p.deposit(), deny('out-of-reach'));
  if (mill === 'west') walk(p, n.drying, [18,16], n.farm);
  else walk(p, [26,10]);
  walk(p, n.ferry);
  eq(p.deposit(), { status: 'transfer-lot-deposited', deposited: expected });
  eq(p.deposit(), deny('no-own-lot'));
}
function survey(p: Sugar) {
  walk(p, ...sugarRoads.orchardQuay, ...sugarRoads.approach, ...sugarRoads.gauge);
  eq(p.readShore().status, 'checked-training-gauge');
  walk(p, ...back(sugarRoads.gauge), ...back(sugarRoads.approach));
}
function borrow(p: Sugar) {
  const r = p.takeBatch();
  if (r.status !== 'borrowed-practice-lot') throw new Error('No actual pair in escrow');
  ok(!Object.hasOwn(r, 'hold'));
  eq([r.batch.flour,r.batch.toast],[2,0]);
}

test('FND774-1 installer pins both authored map versions and limits output to private current ports', () => {
  for (const patch of [
    { mode: 'in-process-orchard-sugar-transfer' }, { backend: 'sqlite' }, { orchardMap: 'different' },
    { sugarMap: 'different' }, { contentKey: 'different' }, { worldSaveId: '' }, { saveEpoch: '' },
    { authorizedActors: ['birch', 'birch'] }, { actor: 'alder' }, { position: [34,10] }, { destination: 'external' },
  ]) {
    let error: unknown;
    try { createR2OrchardSugarPassage({ ...opts, ...patch } as R2OrchardSugarPassageOptions); } catch (e) { error = e; }
    ok(error instanceof Error, 'Allowed wrong setup ' + JSON.stringify(patch));
  }
  const { a, b } = room();
  const p = orchard(a), q = orchard(b);
  ok(Object.isFrozen(p));
  for (const key of ['actorId','seat','seats','world','trigger','proof','shared','borrow','receive','reward','unlock']) ok(!Object.hasOwn(p,key));
  eq(p.prepare(), wrong); eq(q.custody(), empty);
  const copy = view(q).position!;
  Object.assign(copy,{x:34.5,y:10.5});
  eq(q.prepare(), wrong, 'Snapshot position is not an acting body');
  eq(p.move(1,0), deny('invalid-probe'));
});

test('FND774-2 physically approach A and quay; abort, replay, round trip and one outstanding port per owner', () => {
  const { a, b } = room(), p = orchard(a), later = orchard(b);
  eq(p.prepare(), wrong);
  walk(p, ...orchardRoads.highOutbound);
  const first = ticket(p);
  ok(first === ticket(p));
  eq(p.move(.25,0), pending); eq(p.view(), pending);
  eq(first.cancel(), {status:'cancelled'});
  eq(view(p).position, { x:34.5,y:10.5,z:0 });
  const again = ticket(p);
  eq(first.cancel(), {status:'cancelled'});
  eq(first.cross(), deny('cancelled'));
  ok(ticket(p) === again);
  walk(later, ...orchardRoads.highOutbound);
  const other = ticket(later);
  ok(other !== again);
  eq(again.cross(), { status:'crossed', destination:'sugar-tide-shoal' });
  eq(other.cancel(), {status:'cancelled'});
  eq(p.view(), stale); eq(p.deposit(), stale);
  const s = sugar(a);
  eq(view(s).position!.z, 0);
  eq([Math.floor(view(s).position!.x),Math.floor(view(s).position!.y)],[10,18]);
  walk(s, ...sugarRoads.orchardQuay);
  eq(s.prepare(), wrong);
  walk(s, ...back(sugarRoads.orchardQuay));
  const backAt = home(a,s);
  eq(s.move(0,.25), stale); eq(s.custody(), stale);
  eq(view(backAt).position, {x:34.5,y:10.5,z:0});
  eq(again.cross(), {status:'crossed',destination:'sugar-tide-shoal'});
  ok(orchard(a) === backAt);
  eq(p.prepare(), stale);
  const v = out(a,backAt);
  ok(v !== s);
  eq(later.custody(), empty);
  eq(view(later).position, {x:34.5,y:10.5,z:0});
});

test('FND774-3 take the physical route with half a pair, finish both mills later and make only your own dry receipt', () => {
  const {a,b} = room();
  const start = orchard(a);
  farmWalk(start);
  eq(start.takeBatch('west').status, 'checked-out');
  walk(start, n.ferry);
  eq(start.prepare(), deny('local-custody-active'));
  walk(start,n.farm);
  eq(start.returnBatch().status, 'returned-sealed');
  lot(start,'west',1);
  let bay = out(a,start);
  survey(bay);
  eq(bay.takeBatch(),deny('awaiting-complete-pair'));
  eq(bay.readTransfer(),deny('no-own-transfer'));
  walk(bay,...back(sugarRoads.orchardQuay));
  const land = home(a,bay);
  const orchardRead = land.view();
  ok(orchardRead.status === 'view' && orchardRead.drySeen && orchardRead.wetSeen);
  walk(land,n.farm);
  lot(land,'east',2);
  bay = out(a,land);
  const sugarRead = bay.view();
  ok(sugarRead.status === 'view' && sugarRead.surveyed && !sugarRead.receiptSigned);
  walk(bay,...sugarRoads.orchardQuay);
  const stranger = orchard(b);
  walk(stranger,...orchardRoads.highOutbound);
  const late = out(b,stranger);
  survey(late);
  eq(late.custody(), empty);
  eq(Reflect.apply(late.takeBatch, bay, [{actorId:'alder', depositedLots:2}]),deny('awaiting-complete-pair'));
  eq(late.readTransfer(),deny('no-own-transfer'));
  borrow(bay);
  walk(bay,...sugarRoads.approach,...sugarRoads.oven);
  const baked = bay.bake();
  if (baked.status !== 'recipe-resealed') throw new Error('Missing true existing recipe');
  eq([baked.batch.flour,baked.batch.toast],[0,1]);
  walk(bay,...sugarRoads.shade);
  eq(bay.checkSeal('shade').status,'checked-dry-seal');
  walk(bay,...sugarRoads.shadeDelivery);
  eq(bay.receive(),note); eq(bay.receive(),note);
  eq(late.receive(),deny('no-own-lot'));
  eq(late.readTransfer(),deny('no-own-transfer'));
  walk(bay,...back(sugarRoads.shadeDelivery),...back(sugarRoads.shade),...back(sugarRoads.oven),...back(sugarRoads.approach),
    ...back(sugarRoads.orchardQuay));
  const came = home(a,bay);
  eq(view(came).position,{x:34.5,y:10.5,z:0});
  const returned = came.view();
  ok(returned.status === 'view' && !returned.evidenceSigned); // no formal first-mill-load or award manufactured by travel
  eq(bay.readTransfer(),stale);
  eq(out(a,came).readTransfer(),note);
  eq(late.custody(),empty);
});

test('FND774-4 no carrying through the ferry: lawful dry return allows travel, wet discard is not undone by return', () => {
  const { a } = room(), p = orchard(a);
  farmWalk(p); lot(p,'east',1);
  walk(p,n.farm); lot(p,'east',2);
  let s = out(a,p);
  survey(s); borrow(s);
  walk(s,...back(sugarRoads.orchardQuay));
  eq(s.prepare(),deny('local-custody-active'));
  walk(s,...sugarRoads.orchardQuay);
  eq(s.returnBatch().status,'returned-practice-lot');
  const returned = s.custody();
  ok(returned.status === 'custody' && returned.flourInEscrow === 2 && returned.disposition === 'depositing');
  walk(s,...back(sugarRoads.orchardQuay));
  s = out(a,home(a,s));
  walk(s,...sugarRoads.orchardQuay);
  borrow(s);
  walk(s,...sugarRoads.approach,...sugarRoads.oven);
  eq(s.bake().status,'recipe-resealed');
  walk(s,...sugarRoads.shade);
  eq(s.checkSeal('shade').status,'checked-dry-seal');
  walk(s,...back(sugarRoads.shade),...sugarRoads.wetTest);
  eq(s.receive(),deny('wet-seal'));
  walk(s,...back(sugarRoads.backupDelivery),...back(sugarRoads.backup),...back(sugarRoads.oven),...back(sugarRoads.approach));
  eq(s.returnBatch().status,'returned-practice-lot');
  walk(s,...back(sugarRoads.orchardQuay));
  const land = home(a,s);
  eq(land.custody(),{status:'custody',depositedLots:2,flourInEscrow:0,disposition:'discarded',discarded:{item:602,count:1}});
  s = out(a,land);
  walk(s,...sugarRoads.orchardQuay);
  eq(s.takeBatch(),deny('awaiting-complete-pair'));
  eq(s.readTransfer(),deny('no-own-transfer'));
});

report('WS-FND-774');

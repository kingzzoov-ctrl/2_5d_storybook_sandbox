import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createOrchardSugarTransfer, type OrchardSugarTransferOptions } from '../server/src/sim/r2_orchard_sugar_transfer.ts';
import { type OrchardSeat } from '../server/src/sim/r2_orchard_valley_preview.ts';
import { type SugarTideSeat } from '../server/src/sim/r2_sugar_tide_shoal_preview.ts';
import { ORCHARD_NODES as orchard } from '../server/src/world/chapters/orchard_valley_scene.ts';
import { SHOAL_ROADS as roads } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';

const options: OrchardSugarTransferOptions = {
  mode: 'in-process-orchard-sugar-transfer', backend: 'memory', worldSaveId: 'mill-shoal-study',
  saveEpoch: 'test-generation', authorizedActors: ['farmer', 'other'],
};
type Trial = ReturnType<typeof createOrchardSugarTransfer>;
type Cell = readonly [number, number];
type Pos = {x: number; y: number};
type Course<Seat> = {
  view(seat: Seat): {status: 'view'; position: Pos | null} | {status: 'denied'};
  move(seat: Seat, dx: number, dy: number): {status: 'moved' | 'blocked'; position: Pos | null} | {status: 'denied'};
};
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const back = (v: readonly Cell[]) => [...v].reverse();
function walk<Seat>(p: Course<Seat>, seat: Seat, ...path: Cell[]) {
  const here = p.view(seat);
  if (here.status !== 'view' || !here.position) throw new Error('Need private engine body');
  let {x,y} = here.position;
  for (const [cx,cy] of path) {
    const tx=cx+0.5, ty=cy+0.5;
    let budget=400;
    while (x!==tx || y!==ty) {
      if (!budget--) throw new Error('Protected path exhausted movement budget');
      const dx=Math.sign(tx-x)*Math.min(0.25,Math.abs(tx-x));
      const dy=dx ? 0 : Math.sign(ty-y)*Math.min(0.25,Math.abs(ty-y));
      const step=p.move(seat,dx,dy);
      if (step.status!=='moved' || !step.position) throw new Error('Engine stopped physical walk at '+x+','+y);
      ({x,y}=step.position);
    }
  }
}
function prepareFarm(p: Trial, s: OrchardSeat) {
  walk(p.orchard,s,orchard.drying);
  eq(p.orchard.observeTerrace(s,'dry-deck').status,'observed');
  walk(p.orchard,s,[20,16],orchard.floodedEdge);
  eq(p.orchard.observeTerrace(s,'closed-low-terrace').status,'observed');
  walk(p.orchard,s,[20,16],[18,16],orchard.farm);
}
function millDeposit(p: Trial, s: OrchardSeat, mill: 'west'|'east', expected: number) {
  const lot=p.orchard.takeFarmTrial(s,mill);
  if (lot.status!=='checked-out') throw new Error('No authorized source lot');
  eq([lot.trial.grain,lot.trial.flour],[2,0]);
  eq(p.orchard.receiveAtFerry(s,lot.hold),deny('wrong-stage'));
  if (mill==='east') walk(p.orchard,s,[26,10],orchard.east);
  else walk(p.orchard,s,[18,16],orchard.drying,orchard.west);
  eq(p.orchard.workMill(s,lot.hold,mill,'load').status,'trial-operation');
  eq(p.orchard.workMill(s,lot.hold,mill,'turn').status,'trial-operation');
  const weighed=p.orchard.workMill(s,lot.hold,mill,'weigh');
  if (weighed.status!=='trial-operation') throw new Error('No measured flour');
  eq([weighed.trial.stage,weighed.trial.grain,weighed.trial.flour],['weighed',0,1]);
  eq(p.orchard.receiveAtFerry(s,lot.hold),deny('out-of-reach'));
  if (mill==='east') walk(p.orchard,s,[26,6],[26,10]);
  else walk(p.orchard,s,orchard.drying,[18,16],orchard.farm);
  walk(p.orchard,s,orchard.ferry);
  eq(p.orchard.receiveAtFerry(s,{...lot.hold}),deny('stale-batch'));
  eq(p.orchard.receiveAtFerry(s,lot.hold),{status:'transfer-lot-deposited',deposited:expected});
  eq(p.orchard.receiveAtFerry(s,lot.hold),deny('stale-batch'));
  const v=p.orchard.view(s);
  ok(v.status==='view' && v.batch===null && !v.evidenceSigned);
  walk(p.orchard,s,orchard.farm);
  return lot.hold;
}
function surveyShoal(p: Trial, s: SugarTideSeat) {
  walk(p.sugar,s,...roads.orchardQuay,...roads.approach,...roads.gauge);
  eq(p.sugar.readTrainingGauge(s).status,'checked-training-gauge');
  walk(p.sugar,s,...back(roads.gauge),...back(roads.approach));
}
function borrow(p: Trial, s: SugarTideSeat) {
  const r=p.sugar.borrowBatch(s);
  if (r.status!=='borrowed-practice-lot') throw new Error('No eligible exact pair');
  eq([r.batch.flour,r.batch.toast],[2,0]);
  return r.hold;
}
function custody(p: Trial,s: SugarTideSeat, lots: number, flour: number, phase: 'depositing'|'held'|'received'|'discarded',
  discarded: {item: number; count: number} | null = null) {
  eq(p.viewCustody(s),{status:'custody',depositedLots:lots,flourInEscrow:flour,disposition:phase,discarded});
}

test('FND761-1 no source or a half pair cannot mint; two distinct weighed lots and the same authorized receiver conserve inputs', () => {
  const p=createOrchardSugarTransfer(options), a=p.orchard.seats[0]!.seat, s=p.sugar.seats[0]!.seat, b=p.sugar.seats[1]!.seat;
  surveyShoal(p,s);
  eq(p.sugar.borrowBatch(s),deny('awaiting-complete-pair'));
  prepareFarm(p,a);
  const one=millDeposit(p,a,'west',1);
  custody(p,s,1,1,'depositing');
  eq(p.sugar.borrowBatch(s),deny('awaiting-complete-pair'));
  const two=millDeposit(p,a,'east',2);
  ok(one!==two);
  eq(p.orchard.takeFarmTrial(a,'west'),deny('wrong-stage'));
  custody(p,s,2,2,'depositing');
  surveyShoal(p,b);
  eq(p.sugar.borrowBatch(b),deny('awaiting-complete-pair'));
  const parcel=borrow(p,s);
  ok(borrow(p,s)===parcel);
  custody(p,s,2,0,'held');
  eq(p.sugar.returnBatch(s,parcel).status,'returned-practice-lot');
  custody(p,s,2,2,'depositing');
  const held=borrow(p,s);
  ok(held!==parcel);
  eq(p.sugar.workOven(s,parcel),deny('stale-batch'));
  eq(p.sugar.workOven(b,held),deny('stale-batch'));
  walk(p.sugar,s,...roads.approach,...roads.oven);
  const cooked=p.sugar.workOven(s,held);
  if(cooked.status!=='recipe-resealed') throw new Error('No actual oven output');
  eq([cooked.batch.flour,cooked.batch.toast],[0,1]);
  eq(p.receive(s,held),deny('need-oven-and-checkpoint'));
  walk(p.sugar,s,...roads.shade);
  eq(p.sugar.checkDrySeal(s,held,'shade').status,'checked-dry-seal');
  eq(p.receive(s,held),deny('out-of-reach'));
  walk(p.sugar,s,...roads.shadeDelivery);
  eq(p.receive(s,{...held}),deny('stale-batch'));
  const receipt=p.receive(s,held);
  if(receipt.status!=='private-transfer-rehearsal') throw new Error('No own physical receipt');
  eq(receipt.key,'orchard-valley:sugar-transfer-rehearsal');
  custody(p,s,2,0,'received');
  const retry=p.receive(s,held);
  ok(retry.status==='private-transfer-rehearsal' && retry.receipt===receipt.receipt);
  eq(p.readReceipt(b,receipt.receipt),deny('stale-receipt'));
  eq(p.readReceipt(s,{...receipt.receipt}),deny('stale-receipt'));
  const foreign=createOrchardSugarTransfer({...options,saveEpoch:'other-epoch'});
  eq(foreign.readReceipt(foreign.sugar.seats[0]!.seat,receipt.receipt),deny('stale-receipt'));
  for(const hidden of ['receiveBatch','readReceipt','arrival','unlock','restoredMill']) ok(!Object.hasOwn(p.sugar,hidden));
});

test('FND761-2 actual wet trip fails even after making toast; discarding consumes the same parcel and cannot remint', () => {
  const p=createOrchardSugarTransfer(options), a=p.orchard.seats[0]!.seat, s=p.sugar.seats[0]!.seat;
  prepareFarm(p,a);
  millDeposit(p,a,'east',1);
  millDeposit(p,a,'east',2);
  surveyShoal(p,s);
  const held=borrow(p,s);
  walk(p.sugar,s,...roads.approach,...roads.oven);
  eq(p.sugar.workOven(s,held).status,'recipe-resealed');
  walk(p.sugar,s,...roads.shade);
  eq(p.sugar.checkDrySeal(s,held,'shade').status,'checked-dry-seal');
  walk(p.sugar,s,...back(roads.shade),...roads.wetTest);
  eq(p.receive(s,held),deny('wet-seal'));
  walk(p.sugar,s,...back(roads.backupDelivery),...back(roads.backup),...back(roads.oven),...back(roads.approach));
  eq(p.sugar.returnBatch(s,held).status,'returned-practice-lot');
  custody(p,s,2,0,'discarded',{item:602,count:1});
  eq(p.sugar.borrowBatch(s),deny('awaiting-complete-pair'));
  eq(p.orchard.takeFarmTrial(a,'east'),deny('wrong-stage'));
  eq(p.receive(s,held),deny('stale-batch'));
});

test('FND761-3 soaked unprocessed flour is waste rather than a returnable pair', () => {
  const p=createOrchardSugarTransfer(options), a=p.orchard.seats[0]!.seat, s=p.sugar.seats[0]!.seat;
  prepareFarm(p,a);
  millDeposit(p,a,'west',1);
  millDeposit(p,a,'west',2);
  surveyShoal(p,s);
  const held=borrow(p,s);
  walk(p.sugar,s,...roads.approach,...roads.oven,...roads.wetTest);
  walk(p.sugar,s,...back(roads.wetTest));
  eq(p.sugar.workOven(s,held),deny('wet-seal'));
  walk(p.sugar,s,...back(roads.oven),...back(roads.approach));
  eq(p.sugar.returnBatch(s,held).status,'returned-practice-lot');
  custody(p,s,2,0,'discarded',{item:163,count:2});
  eq(p.sugar.borrowBatch(s),deny('awaiting-complete-pair'));
});

report('WS-FND-761');

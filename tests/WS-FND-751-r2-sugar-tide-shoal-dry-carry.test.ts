/** FND751: real private batch recipe, dry handling and safe return, not a
 * cold-chain, public upgrade, stock receipt or cross-region food source.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { createSugarTideShoalPreview, type SugarTideBatch, type SugarTidePreviewOptions, type SugarTideSeat } from '../server/src/sim/r2_sugar_tide_shoal_preview.ts';
import { buildSugarTideShoalScene, SHOAL_NODES, SHOAL_ROADS, SHOAL_SHORE_SAMPLE, SHOAL_SITES, SHOAL_WET_SAMPLE,
  SUGAR_TIDE_CONTENT, SUGAR_TIDE_MAP, SUGAR_TIDE_REHEARSAL, type ShoalCell } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';

const options: SugarTidePreviewOptions = {
  mode: 'in-process-sugar-tide-shoal', backend: 'memory', contentKey: SUGAR_TIDE_CONTENT, mapVersion: SUGAR_TIDE_MAP,
  worldSaveId: 'shore-practice', saveEpoch: 'e1', entry: 'orchardQuay', authorizedActors: ['ash', 'flake'],
};
type Preview = ReturnType<typeof createSugarTideShoalPreview>;
const n = SHOAL_NODES, roads = SHOAL_ROADS;
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const back = (path: readonly ShoalCell[]) => [...path].reverse();
const survey = { status: 'checked-training-gauge', hazard: '封闭深沟·低线积水', standingWater: 260 } as const;
const checkout = { stage: 'sealed-flour', wet: false, checkpoint: null, flour: 2, toast: 0, source: 'local-training' } as const;
const baked = { ...checkout, stage: 'sealed-toast', flour: 0, toast: 1 } as const;

function walk(p: Preview, s: SugarTideSeat, ...cells: ShoalCell[]) {
  const v = p.view(s);
  if (v.status !== 'view' || !v.position) throw new Error('Need an actual isolated body');
  let { x, y } = v.position;
  for (const [cx, cy] of cells) {
    const tx = cx + 0.5, ty = cy + 0.5;
    let remaining = 420;
    while (x !== tx || y !== ty) {
      if (remaining-- <= 0) throw new Error('Cannot reach authored tile');
      const dx = x === tx ? 0 : Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx === 0 ? Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y)) : 0;
      const r = p.move(s, dx, dy);
      if (r.status !== 'moved') throw new Error('Blocked promised local route at ' + x + ',' + y + ' to ' + tx + ',' + ty);
      x = r.position.x; y = r.position.y;
    }
  }
}
function borrow(p: Preview, s: SugarTideSeat) {
  const result = p.borrowBatch(s);
  if (result.status !== 'borrowed-practice-lot') throw new Error('Expected screened batch checkout at the desk');
  eq(result.batch, checkout);
  return result.hold;
}
function prepared(p: Preview, s: SugarTideSeat) {
  walk(p, s, ...roads[p.scope.entry], ...roads.approach, ...roads.gauge);
  eq(p.readTrainingGauge(s), survey);
  walk(p, s, ...back(roads.gauge), ...back(roads.approach));
  return borrow(p, s);
}
function oven(p: Preview, s: SugarTideSeat, h: SugarTideBatch) {
  walk(p, s, ...roads.approach, ...roads.oven);
  eq(p.workOven(s, h), { status: 'recipe-resealed', batch: baked });
}
function receive(p: Preview, s: SugarTideSeat, h: SugarTideBatch, checkpoint: 'shade' | 'backup') {
  const r = p.receiveBatch(s, h);
  if (r.status !== 'private-dry-carry-rehearsal') throw new Error('Expected actual local dry handoff');
  eq(r.key, 'sugar-tide-shoal:dry-carry-rehearsal');
  eq(r.key, SUGAR_TIDE_REHEARSAL);
  ok(!JSON.stringify(r).includes('sugar-tide-shoal:preserved-delivery'));
  eq(r.batch, { ...baked, stage: 'received', checkpoint });
  return r.receipt;
}

test('FND751-1 real dry routes from both independent quays, closed deep chocolate and a physically crossable wet sample lane', () => {
  const map = buildSugarTideShoalScene();
  const on = ([x, y]: ShoalCell) => map.tiles[y * map.engineSize + x]!;
  eq([map.width, map.height, map.engineSize], [88, 64, 88]);
  eq(on(SHOAL_SHORE_SAMPLE).base, BaseFluid.CHOCO);
  eq(on(SHOAL_SHORE_SAMPLE).elev, Elevation.DEEP);
  eq(on(SHOAL_WET_SAMPLE).base, BaseFluid.SHALLOW_WATER);
  eq(on(SHOAL_WET_SAMPLE).elev, Elevation.GROUND);
  eq(on(SHOAL_SITES.oven.at).obj, 508);
  eq(on(n.closedRidge).obj, 351);
  eq(on(n.closedSail).obj, 351);
  for (const entry of ['orchardQuay', 'serviceLanding'] as const) {
    const p = createSugarTideShoalPreview({ ...options, entry }), s = p.seats[0]!.seat;
    eq(p.readTrainingGauge(s), denied('out-of-reach'));
    walk(p, s, ...roads[entry], ...roads.approach, ...roads.gauge);
    eq(p.readTrainingGauge(s), survey);
    walk(p, s, [31, 35]);
    for (let i = 0; i < 18; i++) p.move(s, 0.25, 0);
    const edge = p.view(s);
    ok(edge.status === 'view' && edge.position !== null && edge.position.x < 32 && edge.position.z === 0);
    walk(p, s, n.gauge, ...back(roads.gauge), ...roads.oven, ...roads.wetTest);
    walk(p, s, ...back(roads.backupDelivery), ...back(roads.backup), ...back(roads.oven),
      ...back(roads.approach), ...back(roads[entry]));
    const end = p.view(s);
    ok(end.status === 'view' && end.position !== null && end.position.x === n[entry][0] + 0.5
      && end.position.y === n[entry][1] + 0.5 && end.batch === null);
    eq(p.move(s, 0.251, 0), denied('invalid-probe'));
  }
});

test('FND751-2 local ingredient match and oven consume two flour for one separate sealed toast; shade and actual receiving required', () => {
  const p = createSugarTideShoalPreview(options), s = p.seats[0]!.seat;
  eq(p.borrowBatch(s), denied('wrong-stage'));
  const h = prepared(p, s);
  ok(borrow(p, s) === h);
  eq(p.workOven(s, h), denied('out-of-reach'));
  eq(p.receiveBatch(s, h), denied('need-oven-and-checkpoint'));
  const before = p.view(s);
  if (before.status !== 'view' || !before.batch) throw new Error('Need own training lot');
  Reflect.set(before.batch, 'flour', 250);
  Reflect.set(before.batch, 'source', 'orchard-verified');
  oven(p, s, h);
  eq(p.workOven(s, h), denied('wrong-stage'));
  eq(p.checkDrySeal(s, h, 'shade'), denied('out-of-reach'));
  eq(p.receiveBatch(s, h), denied('need-oven-and-checkpoint'));
  walk(p, s, ...roads.shade);
  eq(p.checkDrySeal(s, h, 'shade'), { status: 'checked-dry-seal', checkpoint: 'shade', marker: '阴棚·方格封签' });
  eq(p.receiveBatch(s, h), denied('out-of-reach'));
  walk(p, s, ...roads.shadeDelivery);
  const receipt = receive(p, s, h, 'shade');
  ok(receive(p, s, h, 'shade') === receipt);
  eq(p.readReceipt(s, { ...receipt }), denied('stale-receipt'));
  walk(p, s, ...back(roads.shadeDelivery), ...back(roads.shade), ...back(roads.oven),
    ...back(roads.approach), ...back(roads.serviceLanding));
  eq(p.readReceipt(s, receipt), { status: 'private-dry-carry-rehearsal', key: SUGAR_TIDE_REHEARSAL, receipt });
});

test('FND751-3 actual tray exposure seals failure after a good check; dry alternate retry only through the dispatch rack', () => {
  const p = createSugarTideShoalPreview({ ...options, entry: 'serviceLanding' }), s = p.seats[0]!.seat;
  const h = prepared(p, s);
  oven(p, s, h);
  walk(p, s, ...roads.shade);
  eq(p.checkDrySeal(s, h, 'shade').status, 'checked-dry-seal');
  walk(p, s, ...back(roads.shade), ...roads.wetTest);
  const soaked = p.view(s);
  ok(soaked.status === 'view' && soaked.batch?.wet === true && soaked.batch.checkpoint === 'shade');
  eq(p.receiveBatch(s, h), denied('wet-seal'));
  eq(p.returnBatch(s, h), denied('out-of-reach'));
  walk(p, s, ...back(roads.backupDelivery));
  eq(p.checkDrySeal(s, h, 'backup'), denied('wet-seal'), 'a dry carrier location is not a new seal');
  walk(p, s, ...back(roads.backup), ...back(roads.oven), ...back(roads.approach));
  eq(p.returnBatch(s, h), { status: 'returned-practice-lot' });
  const next = borrow(p, s);
  ok(h !== next);
  eq(p.workOven(s, h), denied('stale-batch'));
  oven(p, s, next);
  walk(p, s, ...roads.backup);
  eq(p.checkDrySeal(s, next, 'backup'), { status: 'checked-dry-seal', checkpoint: 'backup', marker: '干岸·双环封签' });
  walk(p, s, ...roads.backupDelivery);
  receive(p, s, next, 'backup');
});

test('FND751-4 a late actor can do its own alternate; copied, foreign or old-world seats, boxes and receipts cannot authorize it', () => {
  const p = createSugarTideShoalPreview(options), a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  const ah = prepared(p, a);
  oven(p, a, ah);
  walk(p, a, ...roads.shade);
  eq(p.checkDrySeal(a, ah, 'shade').status, 'checked-dry-seal');
  walk(p, a, ...roads.shadeDelivery);
  const ar = receive(p, a, ah, 'shade');
  const bv = p.view(b);
  ok(bv.status === 'view' && bv.batch === null && !bv.receiptSigned && !bv.surveyed);
  eq(p.readReceipt(b, ar), denied('stale-receipt'));
  eq(p.receiveBatch(b, ah), denied('stale-batch'));
  eq(p.borrowBatch({ ...a }), denied('foreign-seat'));
  eq(createSugarTideShoalPreview({ ...options, saveEpoch: 'e2' }).readReceipt(a, ar), denied('foreign-seat'));
  const bh = prepared(p, b);
  eq(p.workOven(b, { ...bh }), denied('stale-batch'));
  oven(p, b, bh);
  walk(p, b, ...roads.backup, ...roads.backupDelivery);
  eq(p.receiveBatch(b, bh), denied('need-oven-and-checkpoint'), 'passing a destination is not route inspection');
  walk(p, b, ...back(roads.backupDelivery));
  eq(p.checkDrySeal(b, bh, 'backup').status, 'checked-dry-seal');
  walk(p, b, ...roads.backupDelivery);
  const br = receive(p, b, bh, 'backup');
  ok(ar !== br);
  eq(p.readReceipt(a, br), denied('stale-receipt'));
  for (const key of ['mintFromOrchard', 'inventory', 'world', 'cool', 'clock', 'npc', 'publicRev', 'unlock']) ok(!Object.hasOwn(p, key));
  for (const extra of [{ backend: 'sqlite' }, { orchardProof: ar }, { mode: 'in-process-preview' },
    { mapVersion: 'legacy' }, { entry: 'bought-boat' }, { authorizedActors: ['same', 'same'] }]) {
    let rejected = false;
    try { createSugarTideShoalPreview({ ...options, ...extra } as SugarTidePreviewOptions); } catch { rejected = true; }
    ok(rejected, 'only exact isolated memory configurations are authorized');
  }
});

report('WS-FND-751');

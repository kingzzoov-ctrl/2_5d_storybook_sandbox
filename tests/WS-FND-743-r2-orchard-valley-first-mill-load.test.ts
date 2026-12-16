import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { createOrchardValleyPreview, type OrchardSeat, type OrchardValleyPreviewOptions } from '../server/src/sim/r2_orchard_valley_preview.ts';
import { buildOrchardValleyScene, ORCHARD_CONTENT, ORCHARD_FIRST_MILL_EVIDENCE, ORCHARD_MAP, ORCHARD_NODES,
  ORCHARD_ROADS, ORCHARD_SITES, type OrchardCell } from '../server/src/world/chapters/orchard_valley_scene.ts';

const options: OrchardValleyPreviewOptions = {
  mode: 'in-process-orchard-valley', backend: 'memory', contentKey: ORCHARD_CONTENT, mapVersion: ORCHARD_MAP,
  worldSaveId: 'orchard-proof', saveEpoch: 'epoch-1', authorizedActors: ['solo'],
};
const n = ORCHARD_NODES;
type Preview = ReturnType<typeof createOrchardValleyPreview>;
const denote = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
function walk(p: Preview, seat: OrchardSeat, ...cells: OrchardCell[]) {
  const view = p.view(seat);
  if (view.status !== 'view' || !view.position) throw new Error('No local body');
  let { x, y } = view.position;
  for (const [cx, cy] of cells) {
    const xx = cx + 0.5, yy = cy + 0.5;
    let left = 192;
    while (x !== xx || y !== yy) {
      if (left-- === 0) throw new Error('Orchard movement never reached its landmark');
      const dx = x === xx ? 0 : Math.sign(xx - x) * Math.min(0.25, Math.abs(xx - x));
      const dy = dx !== 0 ? 0 : Math.sign(yy - y) * Math.min(0.25, Math.abs(yy - y));
      const moved = p.move(seat, dx, dy);
      if (moved.status !== 'moved' || !moved.position) throw new Error('Orchard path blocked at ' + x + ',' + y);
      x = moved.position.x; y = moved.position.y;
    }
  }
}
function survey(p: Preview, s: OrchardSeat) {
  walk(p, s, n.drying);
  eq(p.observeTerrace(s, 'dry-deck'), { status: 'observed', observation: 'dry-deck' });
  walk(p, s, [20, 16], n.floodedEdge);
  eq(p.observeTerrace(s, 'closed-low-terrace'), { status: 'observed', observation: 'closed-low-terrace' });
  walk(p, s, [20, 16], [18, 16], n.farm);
}
function checkout(p: Preview, s: OrchardSeat, mill: 'west' | 'east') {
  const d = p.takeFarmTrial(s, mill);
  if (d.status !== 'checked-out') throw new Error('Need a real sealed checkout');
  eq(d.trial, { stage: 'sealed', mill, grain: 2, flour: 0 });
  return d.hold;
}
function arriveAtMill(p: Preview, s: OrchardSeat, mill: 'west' | 'east') {
  if (mill === 'east') walk(p, s, [26, 10], n.east);
  else walk(p, s, [18, 16], n.drying, n.west);
}
function returnFromMill(p: Preview, s: OrchardSeat, mill: 'west' | 'east') {
  if (mill === 'west') walk(p, s, n.drying, [18, 16], n.farm);
  else walk(p, s, [26, 6], [26, 10]);
  walk(p, s, n.ferry);
}
function localMill(p: Preview, s: OrchardSeat, mill: 'west' | 'east', hold: ReturnType<typeof checkout>) {
  eq(p.workMill(s, hold, mill, 'turn'), denote('wrong-stage'));
  eq(p.workMill(s, hold, mill, 'load'), { status: 'trial-operation', trial: { stage: 'loaded', mill, grain: 2, flour: 0 } });
  eq(p.workMill(s, hold, mill, 'weigh'), denote('wrong-stage'));
  eq(p.workMill(s, hold, mill, 'turn'), { status: 'trial-operation', trial: { stage: 'milled', mill, grain: 0, flour: 1 } });
  eq(p.workMill(s, hold, mill, 'turn'), denote('wrong-stage'));
  eq(p.workMill(s, hold, mill, 'weigh'), { status: 'trial-operation', trial: { stage: 'weighed', mill, grain: 0, flour: 1 } });
}
function transfer(p: Preview, s: OrchardSeat, hold: ReturnType<typeof checkout>) {
  const result = p.receiveAtFerry(s, hold);
  if (result.status !== 'private-trial-evidence') throw new Error('Need actual receipt station and weighed trial: ' + JSON.stringify(result));
  eq(result.key, ORCHARD_FIRST_MILL_EVIDENCE);
  eq([result.trial.stage, result.trial.grain, result.trial.flour], ['received', 0, 1]);
  return result.evidence;
}

test('FND743-1 actual dry ring and two existing mill objects; closed low terrace does not trap the player', () => {
  const sc = buildOrchardValleyScene();
  eq([sc.width, sc.height, sc.engineSize], [48, 30, 48]);
  eq(ITEM_BY_ID.get(163)?.station, 509);
  eq(ITEM_BY_ID.get(163)?.recipe, { 123: 2 });
  for (const site of [ORCHARD_SITES.westMill, ORCHARD_SITES.eastMill]) {
    eq(sc.tiles[site.at[1] * sc.engineSize + site.at[0]]!.obj, 509);
  }
  const p = createOrchardValleyPreview(options), s = p.seats[0]!.seat;
  walk(p, s, ...ORCHARD_ROADS.highOutbound, ...ORCHARD_ROADS.highReturn);
  walk(p, s, n.drying, [20, 16], n.floodedEdge);
  for (let i = 0; i < 15; i++) p.move(s, 0.25, 0);
  const lip = p.view(s);
  ok(lip.status === 'view' && lip.position !== null && lip.position.x < 22);
  walk(p, s, n.floodedEdge, [20, 16], n.drying, n.gate);
  const home = p.view(s);
  ok(home.status === 'view' && home.position?.x === 4.5 && home.position.y === 16.5);
});

test('FND743-2 either real mill can independently yield a solo trial, exact recipe and signed closed receipt', () => {
  for (const mill of ['west', 'east'] as const) {
    const p = createOrchardValleyPreview(options), s = p.seats[0]!.seat;
    eq(p.observeTerrace(s, 'dry-deck'), denote('out-of-reach'));
    eq(p.takeFarmTrial(s, mill), denote('wrong-stage'));
    survey(p, s);
    const hold = checkout(p, s, mill);
    ok(checkout(p, s, mill) === hold);
    eq(p.workMill(s, hold, mill, 'load'), denote('out-of-reach'));
    eq(p.receiveAtFerry(s, hold), denote('wrong-stage'));
    arriveAtMill(p, s, mill);
    localMill(p, s, mill, hold);
    eq(p.receiveAtFerry(s, hold), denote('out-of-reach'));
    returnFromMill(p, s, mill);
    const evidence = transfer(p, s, hold);
    ok(transfer(p, s, hold) === evidence, 'retry reads the same signed receipt');
    eq(p.takeFarmTrial(s, mill), denote('wrong-stage'));
    walk(p, s, ...ORCHARD_ROADS.highReturn);
    eq(p.readEvidence(s, evidence), { status: 'private-trial-evidence', key: ORCHARD_FIRST_MILL_EVIDENCE, evidence });
    for (const misleading of ['inventory', 'unlocks', 'runWater', 'powered', 'publicRev', 'npc', 'currency']) ok(!Object.hasOwn(p, misleading));
  }
});

test('FND743-3 wrong mill, wait order, forged or foreign hold cannot operate, and unused return is final', () => {
  const p = createOrchardValleyPreview({...options, authorizedActors: ['lead', 'late']}), a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  survey(p, a);
  const old = checkout(p, a, 'west');
  eq(p.takeFarmTrial(a, 'east'), denote('wrong-stage'));
  eq(p.returnSealedTrial(a, old), { status: 'returned-sealed' });
  const hold = checkout(p, a, 'west');
  ok(old !== hold);
  eq(p.workMill(a, old, 'west', 'load'), denote('stale-batch'));
  eq(p.workMill(a, {...hold}, 'west', 'load'), denote('stale-batch'));
  eq(p.workMill(b, hold, 'west', 'load'), denote('stale-batch'));
  eq(createOrchardValleyPreview({...options, saveEpoch: 'new'}).workMill(a, hold, 'west', 'load'), denote('foreign-seat'));
  arriveAtMill(p, a, 'east');
  eq(p.workMill(a, hold, 'east', 'load'), denote('wrong-mill'));
  eq(p.workMill(a, hold, 'west', 'load'), denote('out-of-reach'));
  const v = p.view(a);
  ok(v.status === 'view' && v.batch?.grain === 2 && v.batch.stage === 'sealed');
});

test('FND743-4 later actor has to run own physical alternative and cannot replay someone else’s evidence', () => {
  const p = createOrchardValleyPreview({...options, authorizedActors: ['lead', 'late']}), a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  survey(p, a);
  const ah = checkout(p, a, 'west');
  arriveAtMill(p, a, 'west');
  localMill(p, a, 'west', ah);
  returnFromMill(p, a, 'west');
  const ae = transfer(p, a, ah);
  eq(p.readEvidence(b, ae), denote('stale-evidence'));
  eq(p.readEvidence(a, {...ae}), denote('stale-evidence'));
  const before = p.view(b);
  ok(before.status === 'view' && before.batch === null && !before.evidenceSigned);
  survey(p, b);
  const bh = checkout(p, b, 'east');
  arriveAtMill(p, b, 'east');
  localMill(p, b, 'east', bh);
  returnFromMill(p, b, 'east');
  const be = transfer(p, b, bh);
  ok(ae !== be);
  eq(p.readEvidence(a, be), denote('stale-evidence'));
});

test('FND743-5 option gate forbids old content or persistence and never accepts an arbitrary stock argument', () => {
  for (const bad of [{ backend: 'sqlite' }, { dbPath: 'unused' }, { mapVersion: 'dawn-town-first-shift@1' },
    { authorizedActors: ['repeat', 'repeat'] }, { grain: 999 }, { mode: 'in-process-preview' }]) {
    let deniedConfig = false;
    try { createOrchardValleyPreview({...options, ...bad} as OrchardValleyPreviewOptions); }
    catch { deniedConfig = true; }
    ok(deniedConfig);
  }
});

test('FND749 a real Orchard wall blocks a solid sign even inside interaction range', () => {
  const scene = buildOrchardValleyScene();
  eq(scene.tiles[18 * scene.engineSize + 18]!.obj, 351);
  const sign = ORCHARD_SITES.wetSign;
  eq(scene.tiles[sign.at[1] * scene.engineSize + sign.at[0]]!.obj, 516);
  const p = createOrchardValleyPreview(options), s = p.seats[0]!.seat;
  walk(p, s, n.drying);
  eq(p.observeTerrace(s, 'dry-deck'), { status: 'observed', observation: 'dry-deck' });
  walk(p, s, [18, 16], [18, 17]);
  const v = p.view(s);
  if (v.status !== 'view' || v.position === null) throw new Error('No local body at wall anchor');
  ok(Math.hypot(v.position.x - sign.at[0] - 0.5, v.position.y - sign.at[1] - 0.5) < 2.3);
  eq(p.observeTerrace(s, 'closed-low-terrace'), denote('out-of-reach'));
  walk(p, s, [18, 16], [20, 16], n.floodedEdge);
  eq(p.observeTerrace(s, 'closed-low-terrace'), { status: 'observed', observation: 'closed-low-terrace' });
});

report('WS-FND-743');

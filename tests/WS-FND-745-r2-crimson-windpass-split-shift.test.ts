import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createCrimsonWindpassPreview, type CrimsonWindpassPreviewOptions, type WindpassSeat } from '../server/src/sim/r2_crimson_windpass_preview.ts';
import { buildCrimsonWindpassScene, WINDPASS_CONTENT, WINDPASS_MAP, WINDPASS_NODES, WINDPASS_ROADS,
  WINDPASS_SHIFT_EVIDENCE, WINDPASS_SITES, type WindpassCell } from '../server/src/world/chapters/crimson_windpass_scene.ts';

const options: CrimsonWindpassPreviewOptions = {
  mode: 'in-process-crimson-windpass', backend: 'memory', contentKey: WINDPASS_CONTENT,
  mapVersion: WINDPASS_MAP, worldSaveId: 'windpass-study', saveEpoch: 'first', authorizedActors: ['cedar'],
};
const n = WINDPASS_NODES, roads = WINDPASS_ROADS;
type Preview = ReturnType<typeof createCrimsonWindpassPreview>;
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
function walk(p: Preview, s: WindpassSeat, ...cells: WindpassCell[]) {
  const v = p.view(s);
  if (v.status !== 'view' || v.position === null) throw new Error('Missing local body');
  let { x, y } = v.position;
  for (const [gx, gy] of cells) {
    const tx = gx + 0.5, ty = gy + 0.5;
    let limit = 350;
    while (x !== tx || y !== ty) {
      if (limit-- <= 0) throw new Error('Windpass scene did not reach expected physical position');
      const dx = x === tx ? 0 : Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx !== 0 ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const m = p.move(s, dx, dy);
      if (m.status !== 'moved' || !m.position) throw new Error('Walk blocked at ' + x + ',' + y);
      x = m.position.x;
      y = m.position.y;
    }
  }
}
function borrow(p: Preview, s: WindpassSeat) {
  walk(p, s, ...roads.creek);
  const r = p.borrowCalibrator(s);
  if (r.status !== 'borrowed-for-rehearsal') throw new Error('No actual loan desk checkout');
  return r.hold;
}
function sign(p: Preview, s: WindpassSeat, hold: ReturnType<typeof borrow>) {
  const result = p.signShiftRehearsal(s, hold);
  if (result.status !== 'private-shift-rehearsal') throw new Error('No valid local rehearsal: ' + JSON.stringify(result));
  eq(result.key, WINDPASS_SHIFT_EVIDENCE);
  return result.evidence;
}
function doLower(p: Preview, s: WindpassSeat, hold: ReturnType<typeof borrow>) {
  walk(p, s, ...roads.lower);
  eq(p.readMarker(s, hold, 'lower'), { status: 'observed-shape-and-text', marker: {
    station: 'lower', window: 'bridge-morning', motif: 'double-point', label: '桥工晨班·双尖',
  } });
  eq(p.calibrate(s, hold, 'lower', 'double-point'), { status: 'locally-aligned', station: 'lower' });
  walk(p, s, ...[...roads.lower].reverse());
}
function doUpperAndReturn(p: Preview, s: WindpassSeat, hold: ReturnType<typeof borrow>) {
  walk(p, s, ...roads.bath, ...roads.exterior);
  eq(p.readMarker(s, hold, 'upper'), { status: 'observed-shape-and-text', marker: {
    station: 'upper', window: 'bath-dusk', motif: 'triple-circle', label: '汤屋暮班·三圆',
  } });
  eq(p.calibrate(s, hold, 'upper', 'triple-circle'), { status: 'locally-aligned', station: 'upper' });
  walk(p, s, [39, 20], n.exterior);
  eq(p.confirmExteriorReturn(s, hold), { status: 'exterior-confirmed' });
  walk(p, s, [39, 38], n.bath, ...[...roads.bath].reverse());
}

test('FND745-1 dry authored two-way routes and physical station frames; W6/W8/W9 remain closed', () => {
  const scene = buildCrimsonWindpassScene();
  eq([scene.width, scene.height, scene.engineSize], [80, 64, 80]);
  eq([n.lower, n.upper, n.exterior], [[52, 42], [58, 20], [39, 27]]);
  for (const s of [WINDPASS_SITES.lowerMarker, WINDPASS_SITES.upperMarker, WINDPASS_SITES.exteriorMarker]) {
    eq(scene.tiles[s.at[1] * scene.engineSize + s.at[0]]!.obj, 516);
  }
  for (const [x, y] of [n.closedBridge, n.closedCloud, n.closedShrine]) eq(scene.tiles[y * scene.engineSize + x]!.obj, 351);
  const p = createCrimsonWindpassPreview(options), s = p.seats[0]!.seat;
  walk(p, s, ...roads.creek, ...roads.lower);
  for (let i = 0; i < 18; i++) p.move(s, 0.25, 0);
  const wall = p.view(s);
  ok(wall.status === 'view' && wall.position !== null && wall.position.x < 55);
  walk(p, s, n.lower, ...[...roads.bathLower].reverse(), ...roads.exterior,
    ...[...roads.exterior].reverse(), ...[...roads.bath].reverse(), ...[...roads.orchard].reverse(),
    ...roads.orchard, ...[...roads.creek].reverse());
  const end = p.view(s);
  ok(end.status === 'view' && end.position?.x === 18.5 && end.position.y === 55.5);
  eq(p.move(s, 0, 10), denied('invalid-probe'));
});

test('FND745-2 only each actor’s physical reads and distinct shape calibrations plus the exterior route sign one rehearsal', () => {
  const p = createCrimsonWindpassPreview(options), s = p.seats[0]!.seat;
  eq(p.borrowCalibrator(s), denied('out-of-reach'));
  const hold = borrow(p, s);
  eq(p.readMarker(s, hold, 'lower'), denied('out-of-reach'));
  walk(p, s, ...roads.lower);
  eq(p.calibrate(s, hold, 'lower', 'double-point'), denied('not-observed'));
  eq(p.readMarker(s, hold, 'upper'), denied('out-of-reach'));
  const lower = p.readMarker(s, hold, 'lower');
  if (lower.status !== 'observed-shape-and-text') throw new Error('Need visible lower marker');
  Reflect.set(lower.marker, 'motif', 'triple-circle');
  eq(p.calibrate(s, hold, 'lower', 'triple-circle'), denied('wrong-shape'));
  eq(p.calibrate(s, hold, 'lower', 'double-point'), { status: 'locally-aligned', station: 'lower' });
  eq(p.signShiftRehearsal(s, hold), denied('incomplete-rehearsal'));
  walk(p, s, ...[...roads.bathLower].reverse(), ...roads.exterior);
  eq(p.confirmExteriorReturn(s, hold), denied('not-observed'));
  const upper = p.readMarker(s, hold, 'upper');
  if (upper.status !== 'observed-shape-and-text') throw new Error('Need visible upper marker');
  eq([upper.marker.window, upper.marker.motif], ['bath-dusk', 'triple-circle']);
  eq(p.calibrate(s, hold, 'upper', 'double-point'), denied('wrong-shape'));
  eq(p.calibrate(s, hold, 'upper', 'triple-circle'), { status: 'locally-aligned', station: 'upper' });
  eq(p.confirmExteriorReturn(s, hold), denied('out-of-reach'));
  walk(p, s, [39, 20], n.exterior);
  eq(p.confirmExteriorReturn(s, hold), { status: 'exterior-confirmed' });
  eq(p.signShiftRehearsal(s, hold), denied('out-of-reach'));
  walk(p, s, [39, 38], n.bath, ...[...roads.bath].reverse());
  const e = sign(p, s, hold);
  ok(sign(p, s, hold) === e);
  eq(p.borrowCalibrator(s), denied('already-signed'));
  eq(p.readShiftRehearsal(s, {...e}), denied('stale-evidence'));
  for (const prohibited of ['openedBridge', 'weather', 'clock', 'unlock', 'inventory', 'npc', 'publicRev']) {
    ok(!Object.hasOwn(p, prohibited));
  }
});

test('FND745-3 two seats keep own facts; either station order stays solo-feasible and foreign or copied holds fail', () => {
  const p = createCrimsonWindpassPreview({...options, authorizedActors: ['cedar', 'rowan']});
  const a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  const ah = borrow(p, a), bh = borrow(p, b);
  ok(ah !== bh);
  eq(p.readMarker(a, {...ah}, 'lower'), denied('stale-calibrator'));
  eq(p.readMarker(a, bh, 'lower'), denied('stale-calibrator'));
  eq(createCrimsonWindpassPreview({...options, saveEpoch: 'other'}).readMarker(a, ah, 'lower'), denied('foreign-seat'));
  doUpperAndReturn(p, a, ah);
  doLower(p, b, bh);
  eq(p.signShiftRehearsal(a, ah), denied('incomplete-rehearsal'));
  eq(p.signShiftRehearsal(b, bh), denied('incomplete-rehearsal'));
  doLower(p, a, ah);
  const ae = sign(p, a, ah);
  eq(p.readShiftRehearsal(b, ae), denied('stale-evidence'));
  doUpperAndReturn(p, b, bh);
  const be = sign(p, b, bh);
  ok(ae !== be);
});

test('FND745-4 returning the practice tool invalidates both old marks; mode/manifest fail closed', () => {
  for (const extra of [{ backend: 'sqlite' }, { routeAuthority: true }, { mapVersion: 'orchard-valley-first-mill@1' },
    { worldSaveId: '' }, { authorizedActors: ['duplicate', 'duplicate'] }]) {
    let bad = false;
    try { createCrimsonWindpassPreview({...options, ...extra} as CrimsonWindpassPreviewOptions); } catch { bad = true; }
    ok(bad);
  }
  const p = createCrimsonWindpassPreview(options), s = p.seats[0]!.seat;
  const original = borrow(p, s);
  doLower(p, s, original);
  eq(p.returnUnusedCalibrator(s, original), { status: 'rehearsal-returned' });
  const renewed = p.borrowCalibrator(s);
  if (renewed.status !== 'borrowed-for-rehearsal') throw new Error('Cannot borrow at public notice');
  ok(renewed.hold !== original);
  eq(p.readMarker(s, original, 'lower'), denied('stale-calibrator'));
  const v = p.view(s);
  ok(v.status === 'view' && v.aligned.length === 0 && v.seen.length === 0 && !v.returnedViaExterior);
});

report('WS-FND-745');

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createCloudCableIslesPreview, type CloudCableIslesPreviewOptions, type CloudDockSeat } from '../server/src/sim/r2_cloud_cable_isles_preview.ts';
import { buildCloudCableIslesScene, CLOUD_DOCK_CONTENT, CLOUD_DOCK_EVIDENCE, CLOUD_DOCK_MAP, CLOUD_DOCK_NODES,
  CLOUD_DOCK_ROADS, CLOUD_DOCK_SITES, CLOUD_WIND_SCREEN, type CloudDockCell } from '../server/src/world/chapters/cloud_cable_isles_scene.ts';

const options: CloudCableIslesPreviewOptions = {
  mode: 'in-process-cloud-cable-isles', backend: 'memory', entry: 'windEntry',
  contentKey: CLOUD_DOCK_CONTENT, mapVersion: CLOUD_DOCK_MAP, worldSaveId: 'cloud-dry-study', saveEpoch: 'first',
  authorizedActors: ['rill'],
};
const n = CLOUD_DOCK_NODES, roads = CLOUD_DOCK_ROADS;
const reverse = (p: readonly CloudDockCell[]) => [...p].reverse();
type Preview = ReturnType<typeof createCloudCableIslesPreview>;
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
function walk(p: Preview, s: CloudDockSeat, ...nodes: CloudDockCell[]) {
  const v = p.view(s);
  if (v.status !== 'view' || !v.position) throw new Error('No local body');
  let { x, y } = v.position;
  for (const [gx, gy] of nodes) {
    const tx = gx + 0.5, ty = gy + 0.5;
    let limit = 340;
    while (x !== tx || y !== ty) {
      if (limit-- <= 0) throw new Error('Walk did not reach the physical dock');
      const dx = x === tx ? 0 : Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx !== 0 ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const m = p.move(s, dx, dy);
      if (m.status !== 'moved' || !m.position) throw new Error('Walk blocked at ' + x + ',' + y);
      x = m.position.x; y = m.position.y;
    }
  }
}
const clearWind: CloudDockCell = [13, 14];
function kit(p: Preview, s: CloudDockSeat) {
  const r = p.checkout(s);
  if (r.status !== 'empty-practice-checkout') throw new Error('Expected visible issuing dock');
  return r.kit;
}
function check(p: Preview, s: CloudDockSeat, hold: ReturnType<typeof kit>, which: 'windDock' | 'leeDock') {
  if (which === 'windDock') walk(p, s, clearWind);
  const observed = p.observeDock(s, hold, which);
  if (observed.status !== 'observed-posted-indicator') throw new Error('Expected visible dock marker');
  const shape = which === 'windDock' ? 'fan-arrow' : 'stone-square';
  eq(observed.mark.shape, shape);
  ok(observed.mark.label.length > 0);
  eq(p.checkDock(s, hold, which, shape), { status: 'local-empty-check', dock: which });
}
function finish(p: Preview, s: CloudDockSeat, hold: ReturnType<typeof kit>) {
  const receipt = p.signRehearsal(s, hold);
  if (receipt.status !== 'private-two-dock-rehearsal') throw new Error('Both local stops and sheltered return needed');
  eq(receipt.key, CLOUD_DOCK_EVIDENCE);
  eq(receipt.key, 'cloud-cable-isles:two-dock-rehearsal');
  ok(!JSON.stringify(receipt).includes('two-station-relay') && !JSON.stringify(receipt).includes('local-time-handoff'));
  return receipt.receipt;
}

test('FND753-1 both real protected boardwalks return; no optional aerial entry opens', () => {
  const sc = buildCloudCableIslesScene(), at = (x: number, y: number) => sc.tiles[y * sc.engineSize + x]!.obj;
  eq([sc.width, sc.height, sc.engineSize], [64, 40, 64]);
  eq([n.closedDescent, n.closedWhale].map(([x, y]) => at(x, y)), [351, 351]);
  eq(Object.values(CLOUD_DOCK_SITES).map(o => at(...o.at)), [516, 516, 522]);
  const p = createCloudCableIslesPreview(options), s = p.seats[0]!.seat;
  walk(p, s, ...roads.windEntry, ...roads.guardedBackbone, ...reverse(roads.shelteredWalk), ...reverse(roads.windEntry));
  const v = p.view(s);
  ok(v.status === 'view' && v.position?.x === 6.5 && v.position.y === 14.5 && v.position.z === 0);
  eq(p.move(s, 0, -10), denied('invalid-probe'));
  walk(p, s, ...roads.windEntry, ...roads.guardedBackbone.slice(0, 4));
  for (let i = 0; i < 16; i++) p.move(s, 0, -0.25);
  const rim = p.view(s);
  ok(rim.status === 'view' && rim.position !== null && rim.position.y > 15, 'the dry lookout has an actual blocking edge');
});

test('FND753-2 real wind screen denies in-range solid-board reach; only exact authenticated endpoint can be exempt', () => {
  const p = createCloudCableIslesPreview(options), s = p.seats[0]!.seat;
  const scene = buildCloudCableIslesScene();
  eq(scene.tiles[CLOUD_WIND_SCREEN[1] * scene.engineSize + CLOUD_WIND_SCREEN[0]]!.obj, 351);
  walk(p, s, [11, 14], [11, 13]);
  const v = p.view(s);
  if (v.status !== 'view' || v.position === null) throw new Error('Expected real body behind screen');
  eq(v.position, { x: 11.5, y: 13.5, z: 0 });
  eq(Math.hypot(v.position.x - 13.5, v.position.y - 13.5), 2);
  eq(p.checkout(s), denied('out-of-reach'), 'intervening screen blocks otherwise-in-range #516');
  walk(p, s, [11, 14], clearWind);
  const h = kit(p, s);
  check(p, s, h, 'windDock');
  walk(p, s, [13, 14], [11, 14], [11, 13]);
  eq(p.observeDock(s, h, 'windDock'), denied('out-of-reach'));
  eq(p.checkDock(s, h, 'windDock', 'fan-arrow'), denied('out-of-reach'));
});

test('FND753-3 each solo start can read two distinct markers, prove sheltered return, and sign only its origin desk', () => {
  for (const entry of ['windEntry', 'leeEntry'] as const) {
    const p = createCloudCableIslesPreview({...options, entry}), s = p.seats[0]!.seat;
    const home = entry === 'windEntry' ? 'windDock' : 'leeDock';
    const far = home === 'windDock' ? 'leeDock' : 'windDock';
    eq(p.checkout(s), denied('out-of-reach'));
    walk(p, s, ...roads[entry]);
    if (home === 'windDock') walk(p, s, clearWind);
    const h = kit(p, s);
    ok(kit(p, s) === h);
    eq(p.checkDock(s, h, home, home === 'windDock' ? 'fan-arrow' : 'stone-square'), denied('not-observed'));
    check(p, s, h, home);
    eq(p.checkDock(s, h, home, home === 'windDock' ? 'stone-square' : 'fan-arrow'), denied('wrong-indicator'));
    eq(p.checkShelteredReturn(s, h), denied('incomplete-practice'));
    eq(p.observeDock(s, h, far), denied('out-of-reach'));
    if (home === 'windDock') walk(p, s, n.windDock, ...roads.guardedBackbone);
    else walk(p, s, ...reverse(roads.guardedBackbone));
    check(p, s, h, far);
    eq(p.signRehearsal(s, h), denied('incomplete-practice'));
    const outbound = home === 'windDock' ? reverse(roads.shelteredWalk) : [...roads.shelteredWalk];
    if (far === 'windDock') walk(p, s, n.windDock);
    walk(p, s, ...outbound.slice(0, 3));
    eq(p.checkShelteredReturn(s, h), { status: 'sheltered-marker-checked' });
    eq(p.signRehearsal(s, h), denied('out-of-reach'));
    walk(p, s, ...outbound.slice(3));
    if (home === 'windDock') walk(p, s, clearWind);
    const receipt = finish(p, s, h);
    ok(finish(p, s, h) === receipt);
    eq(p.readRehearsal(s, receipt), { status: 'private-two-dock-rehearsal', key: CLOUD_DOCK_EVIDENCE, receipt });
    eq(p.readRehearsal(s, {...receipt}), denied('stale-receipt'));
    for (const feature of ['freight', 'transport', 'weather', 'calendar', 'publicRev', 'npc', 'unlock', 'inventory']) ok(!Object.hasOwn(p, feature));
  }
});

test('FND753-4 private handles, copied/foreign/expired practice and spoofed scope never give shared credit', () => {
  for (const bad of [{ backend: 'sqlite' }, { mapVersion: 'cloud-legacy' }, { entry: 'flight' }, { qualifyRelay: true },
    { authorizedActors: ['duplicate', 'duplicate'] }]) {
    let rejected = false;
    try { createCloudCableIslesPreview({...options, ...bad} as CloudCableIslesPreviewOptions); } catch { rejected = true; }
    ok(rejected);
  }
  const p = createCloudCableIslesPreview({...options, authorizedActors: ['rill', 'lark']}), a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  walk(p, a, ...roads.windEntry, clearWind);
  const first = kit(p, a);
  check(p, a, first, 'windDock');
  eq(p.signRehearsal(b, first), denied('stale-kit'));
  eq(p.observeDock(a, {...first}, 'windDock'), denied('stale-kit'));
  eq(createCloudCableIslesPreview({...options, saveEpoch: 'other'}).signRehearsal(a, first), denied('foreign-seat'));
  eq(p.returnKit(a, first), { status: 'kit-returned' });
  const next = kit(p, a);
  ok(next !== first);
  eq(p.observeDock(a, first, 'windDock'), denied('stale-kit'));
  const v = p.view(a);
  ok(v.status === 'view' && v.checked.length === 0 && !v.returnMarkerChecked && !v.receiptSigned);
});

report('WS-FND-753');

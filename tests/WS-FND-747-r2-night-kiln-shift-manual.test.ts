/** FND747: real dry collision/proximity/LOS and private authored rehearsal.
 * No render, actual light, airflow, carts, inventory, world unlock or saving.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { createNightKilnPreview, type NightKilnPreviewOptions, type NightKilnSeat } from '../server/src/sim/r2_night_kiln_preview.ts';
import {
  buildNightKilnScene, KILN_ARCHIVE_RECORDS, KILN_EMPTY_SOCKET, KILN_NODES, KILN_PROBE_MARKS, KILN_ROADS, KILN_SITES,
  NIGHT_KILN_CONTENT, NIGHT_KILN_EVIDENCE, NIGHT_KILN_MAP, type KilnCell,
} from '../server/src/world/chapters/night_kiln_scene.ts';

const options: NightKilnPreviewOptions = {
  mode: 'in-process-night-kiln', backend: 'memory', contentKey: NIGHT_KILN_CONTENT, mapVersion: NIGHT_KILN_MAP,
  worldSaveId: 'kiln-rehearsal', saveEpoch: 'e1', authorizedActors: ['team-ash', 'team-reed'],
};
type Preview = ReturnType<typeof createNightKilnPreview>;
const n = KILN_NODES, roads = KILN_ROADS;
const denial = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const returnPath = (path: readonly KilnCell[]) => [...path].reverse();
const standAtOriginal = [68, 23] as const;
const standAtHandoff = [70, 23] as const;
function walk(p: Preview, seat: NightKilnSeat, ...cells: KilnCell[]) {
  const start = p.view(seat);
  if (start.status !== 'view' || !start.position) throw new Error('Need actual local seat');
  let { x, y } = start.position;
  for (const [cx, cy] of cells) {
    const tx = cx + 0.5, ty = cy + 0.5;
    let steps = 380;
    while (x !== tx || y !== ty) {
      if (steps-- <= 0) throw new Error('Did not reach physical author point');
      const dx = x === tx ? 0 : Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx !== 0 ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const r = p.move(seat, dx, dy);
      if (r.status !== 'moved' || !r.position) throw new Error('Blocked promised dry path at ' + x + ',' + y);
      x = r.position.x; y = r.position.y;
    }
  }
}
function fresh() {
  const p = createNightKilnPreview(options);
  return { p, a: p.seats[0]!.seat, b: p.seats[1]!.seat };
}
function borrow(p: Preview, s: NightKilnSeat, route: 'lamp-check' | 'sealed-walk') {
  const r = p.borrowKit(s, route);
  if (r.status !== 'borrowed-for-inspection') throw new Error('Need a kit from the actual public desk');
  return r.kit;
}
function survey(p: Preview, s: NightKilnSeat, hold: ReturnType<typeof borrow>) {
  walk(p, s, ...roads.fork);
  eq(p.observe(s, hold, 'dark-cradle'), { status: 'observed', shape: '空灯座·横槽' });
  walk(p, s, ...roads.retreat);
  eq(p.observe(s, hold, 'retreat-mark'), { status: 'observed', shape: '回井灯·双风片' });
}
function sign(p: Preview, s: NightKilnSeat, hold: ReturnType<typeof borrow>) {
  const result = p.signShiftManual(s, hold);
  if (result.status !== 'private-shallow-trial') throw new Error('Expected own paired archive proof: ' + JSON.stringify(result));
  eq(result.key, 'night-kiln:shift-manual');
  eq(result.key, NIGHT_KILN_EVIDENCE);
  return result.proof;
}
function archive(p: Preview, s: NightKilnSeat, hold: ReturnType<typeof borrow>) {
  walk(p, s, ...roads.archive, standAtOriginal);
  eq(p.readArchive(s, hold, 'manual'), { status: 'observed-local-record', record: KILN_ARCHIVE_RECORDS.manual });
  walk(p, s, standAtHandoff);
  eq(p.readArchive(s, hold, 'handoff'), { status: 'observed-local-record', record: KILN_ARCHIVE_RECORDS.handoff });
  return sign(p, s, hold);
}

test('FND747-1 authentic dry 96x64 shallow projection, independent entrance/retreat and closed deep routes', () => {
  const map = buildNightKilnScene();
  eq([map.width, map.height, map.engineSize], [96, 64, 96]);
  eq([n.creek, n.orchard, n.market, n.fork, n.retreat, n.archive], [[14, 11], [5, 30], [25, 28], [42, 31], [38, 13], [69, 23]]);
  const tile = ([x,y]: KilnCell) => map.tiles[y * map.engineSize + x]!;
  eq([tile(n.fork).base, tile(n.fork).floor, tile(n.fork).elev], [BaseFluid.ROCK, 2, Elevation.GROUND]);
  eq(tile(KILN_SITES.retreatLamp.at).obj, 522);
  eq(tile(KILN_SITES.testLever.at).obj, 403);
  eq(tile(KILN_EMPTY_SOCKET).obj, 0);
  for (const marker of Object.values(KILN_PROBE_MARKS)) eq(tile(marker).obj, 516);
  for (const closed of [n.closedDeep, n.closedCoast, n.closedForecourt, n.closedSweets]) eq(tile(closed).obj, 351);
  const { p, a } = fresh();
  walk(p, a, ...roads.creek, ...roads.fork, ...roads.retreat, ...roads.archive, ...roads.eastReturn.slice().reverse(), [61, 41]);
  for (let i = 0; i < 12; i++) p.move(a, 0, 0.25);
  const barrier = p.view(a);
  ok(barrier.status === 'view' && !!barrier.position && barrier.position.y < 43 && barrier.position.z === 0);
  walk(p, a, [61, 41], ...returnPath(roads.protectedEast).slice(1), ...roads.retreat,
    ...roads.returnHigh, ...returnPath(roads.orchard));
  const exited = p.view(a);
  ok(exited.status === 'view' && exited.position?.x === 5.5 && exited.position.y === 30.5);
  walk(p, a, ...roads.orchard, ...returnPath(roads.creek));
  eq(p.move(a, 0, 5), denial('invalid-probe'));
});

test('FND747-2 solo real dark/socket and return lamp reads plus non-audio lever LOS, return and exact separate records', () => {
  const { p, a } = fresh();
  eq(p.borrowKit(a, 'lamp-check'), denial('out-of-reach'));
  walk(p, a, ...roads.creek);
  const k = borrow(p, a, 'lamp-check');
  eq(p.borrowKit(a, 'sealed-walk'), denial('wrong-stage'));
  ok(borrow(p, a, 'lamp-check') === k);
  eq(p.observe(a, k, 'retreat-mark'), denial('out-of-reach'));
  eq(p.checkLampLever(a, k, 'clear-notch'), denial('need-both-marks'));
  survey(p, a, k);
  eq(p.confirmRetreat(a, k), denial('need-safe-work'));
  eq(p.checkLampLever(a, k, 'clear-notch'), denial('out-of-reach'));
  walk(p, a, ...returnPath(roads.retreat));
  eq(p.checkLampLever(a, k, 'blind-recess'), denial('blocked-recess'));
  eq(p.checkLampLever(a, k, 'clear-notch'), { status: 'verified-clear-lamp-line', shape: '净路·右缺口' });
  eq(p.confirmRetreat(a, k), denial('out-of-reach'));
  eq(p.readArchive(a, k, 'manual'), denial('need-retreat'));
  walk(p, a, ...roads.retreat);
  eq(p.confirmRetreat(a, k), { status: 'confirmed-retreat' });
  walk(p, a, ...roads.archive, standAtHandoff);
  eq(p.readArchive(a, k, 'handoff'), denial('need-original'));
  eq(p.readArchive(a, k, 'manual'), denial('out-of-reach'), 'the handoff desk does not stand in for the original');
  eq(p.signShiftManual(a, k), denial('need-archive-pair'));
  walk(p, a, standAtOriginal);
  const original = p.readArchive(a, k, 'manual');
  if (original.status !== 'observed-local-record') throw new Error('Expected an actual local archive reading');
  Reflect.set(original.record, 'version', 'invented');
  eq(p.readArchive(a, k, 'handoff'), denial('out-of-reach'), 'the original is not the other physical desk');
  walk(p, a, standAtHandoff);
  eq(p.readArchive(a, k, 'handoff'), { status: 'observed-local-record', record: KILN_ARCHIVE_RECORDS.handoff });
  const mark = sign(p, a, k);
  ok(sign(p, a, k) === mark);
  walk(p, a, n.archive, ...returnPath(roads.archive), ...roads.returnHigh, ...returnPath(roads.creek));
  eq(p.readShiftManual(a, mark), { status: 'private-shallow-trial', key: NIGHT_KILN_EVIDENCE, proof: mark });
});

test('FND747-3 a later seat carries its own sealed alternative on a protective ground route, not a powered cart', () => {
  const { p, a, b } = fresh();
  walk(p, a, ...roads.creek);
  const k = borrow(p, a, 'lamp-check');
  survey(p, a, k);
  walk(p, a, ...returnPath(roads.retreat));
  eq(p.checkLampLever(a, k, 'clear-notch').status, 'verified-clear-lamp-line');
  walk(p, a, ...roads.retreat);
  eq(p.confirmRetreat(a, k).status, 'confirmed-retreat');
  const aProof = archive(p, a, k);
  eq(p.view(b).status, 'view');
  const before = p.view(b);
  ok(before.status === 'view' && before.rehearsal === null && !before.evidenceSigned);
  eq(p.readShiftManual(b, aProof), denial('stale-proof'));
  walk(p, b, ...roads.creek);
  const ref = borrow(p, b, 'sealed-walk');
  eq(p.observe(b, k, 'dark-cradle'), denial('stale-kit'));
  survey(p, b, ref);
  eq(p.checkLampLever(b, ref, 'clear-notch'), denial('wrong-route'));
  walk(p, b, ...returnPath(roads.retreat), ...roads.protectedEast);
  eq(p.checkSealedWalk(b, ref, 'east'), denial('need-first-checkpoint'));
  walk(p, b, ...returnPath(roads.protectedEast), ...roads.west);
  eq(p.checkSealedWalk(b, ref, 'west'), { status: 'marked-protective-walk', station: 'west' });
  eq(p.checkSealedWalk(b, ref, 'east'), denial('out-of-reach'));
  walk(p, b, ...returnPath(roads.west), ...roads.protectedEast);
  eq(p.checkSealedWalk(b, ref, 'east'), { status: 'marked-protective-walk', station: 'east' });
  eq(p.confirmRetreat(b, ref), denial('out-of-reach'));
  walk(p, b, ...returnPath(roads.protectedEast), ...roads.retreat);
  eq(p.confirmRetreat(b, ref), { status: 'confirmed-retreat' });
  const bProof = archive(p, b, ref);
  ok(aProof !== bProof);
  eq(p.readShiftManual(a, bProof), denial('stale-proof'));
  eq(p.readShiftManual(b, { ...bProof }), denial('stale-proof'));
  for (const forbidden of ['inventory', 'npc', 'setLight', 'poweredCart', 'clock', 'publicRev', 'unlocks', 'world']) {
    ok(!Object.hasOwn(p, forbidden));
  }
});

test('FND747-4 cancelled, copied and cross-world kit cannot supply observations or create a route permit', () => {
  const { p, a, b } = fresh();
  walk(p, a, ...roads.creek);
  const old = borrow(p, a, 'lamp-check');
  eq(p.returnKit(a, old), { status: 'returned-no-stock' });
  const next = borrow(p, a, 'sealed-walk');
  ok(old !== next);
  eq(p.observe(a, old, 'dark-cradle'), denial('stale-kit'));
  eq(p.observe(a, { ...next }, 'dark-cradle'), denial('stale-kit'));
  eq(p.observe(b, next, 'dark-cradle'), denial('stale-kit'));
  eq(createNightKilnPreview(options).observe(a, next, 'dark-cradle'), denial('foreign-seat'));
  eq(createNightKilnPreview({ ...options, saveEpoch: 'e2' }).observe(a, next, 'dark-cradle'), denial('foreign-seat'));
  for (const extra of [{ backend: 'sqlite' }, { dbPath: 'forbidden' }, { mapVersion: 'crimson-windpass-shift-study@1' },
    { authorizedActors: ['same', 'same'] }, { calendar: 1 }, { mode: 'in-process-preview' }]) {
    let blocked = false;
    try { createNightKilnPreview({ ...options, ...extra } as NightKilnPreviewOptions); }
    catch { blocked = true; }
    ok(blocked, 'Only the exact isolated memory mode is permitted');
  }
});

report('WS-FND-747');

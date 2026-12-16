import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { Elevation } from '../shared/types/tile.ts';
import { createSaltTideStraitPreview, type SaltTidePreviewOptions, type SaltTideSeat } from '../server/src/sim/r2_salt_tide_strait_preview.ts';
import { buildSaltTideStraitScene, SALT_TIDE_CONTENT, SALT_TIDE_EVIDENCE, SALT_TIDE_MAP, SALT_TIDE_NODES,
  SALT_TIDE_ROADS, SALT_TIDE_SITES, type SaltTideCell } from '../server/src/world/chapters/salt_tide_strait_scene.ts';

const options: SaltTidePreviewOptions = {
  mode: 'in-process-salt-tide-strait', backend: 'memory', entry: 'riverBank', contentKey: SALT_TIDE_CONTENT,
  mapVersion: SALT_TIDE_MAP, worldSaveId: 'salt-rehearsal', saveEpoch: 'first', authorizedActors: ['marsh'],
};
const n = SALT_TIDE_NODES, roads = SALT_TIDE_ROADS;
type Preview = ReturnType<typeof createSaltTideStraitPreview>;
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const reverse = (a: readonly SaltTideCell[]) => [...a].reverse();

function walk(p: Preview, seat: SaltTideSeat, ...points: SaltTideCell[]) {
  const v = p.view(seat);
  if (v.status !== 'view' || v.position === null) throw new Error('No isolated body');
  let { x, y } = v.position;
  for (const [gx, gy] of points) {
    const tx = gx + 0.5, ty = gy + 0.5;
    let steps = 400;
    while (x !== tx || y !== ty) {
      if (steps-- === 0) throw new Error('Never reached isolated shore marker');
      const dx = x === tx ? 0 : Math.sign(tx - x) * Math.min(0.25, Math.abs(tx - x));
      const dy = dx !== 0 ? 0 : Math.sign(ty - y) * Math.min(0.25, Math.abs(ty - y));
      const moved = p.move(seat, dx, dy);
      if (moved.status !== 'moved' || !moved.position) throw new Error('Shore step blocked at ' + x + ',' + y);
      x = moved.position.x; y = moved.position.y;
    }
  }
}
function prepare(p: Preview, seat: SaltTideSeat) {
  walk(p, seat, ...roads[p.scope.entry], ...roads.gauge);
  eq(p.readShoreMarker(seat, 'closed-gauge'), { status: 'shore-marker', marker: 'closed-gauge' });
  walk(p, seat, ...roads.gaugeRetreat);
  eq(p.readShoreMarker(seat, 'safe-high-bank'), { status: 'shore-marker', marker: 'safe-high-bank' });
  walk(p, seat, ...reverse(roads.highBank));
  return take(p, seat);
}
function take(p: Preview, seat: SaltTideSeat) {
  const result = p.takeTrial(seat);
  if (result.status !== 'trial-checked-out') throw new Error('Expected actual notice desk checkout');
  return result.hold;
}
function headland(p: Preview, s: SaltTideSeat) {
  walk(p, s, ...roads.highBank, ...roads.headland);
}
function island(p: Preview, s: SaltTideSeat) {
  walk(p, s, ...roads.harbor, ...roads.stoneInspection);
}
function land(p: Preview, s: SaltTideSeat) {
  walk(p, s, ...reverse(roads.stoneInspection), ...reverse(roads.harbor));
}
function sign(p: Preview, s: SaltTideSeat, hold: ReturnType<typeof take>) {
  const receipt = p.signRehearsal(s, hold);
  if (receipt.status !== 'private-beacon-rehearsal') throw new Error('Round-trip not verified');
  eq(receipt.key, SALT_TIDE_EVIDENCE);
  eq(receipt.key, 'salt-tide-strait:beacon-rehearsal', 'modern rehearsal has its own stable authored key');
  ok(!JSON.stringify(receipt).includes('salt-tide-strait:beacon-record'), 'no canonical historical archive evidence');
  return receipt.receipt;
}

test('FND748-1 both authored land entries, dry retreat and existing stone inspection route work with other exits physically shut', () => {
  const scene = buildSaltTideStraitScene();
  const tileAt = (x: number, y: number) => scene.tiles[y * scene.engineSize + x]!;
  eq([scene.width, scene.height, scene.engineSize], [104, 72, 104]);
  eq([tileAt(41, 46).elev, tileAt(80, 40).elev, tileAt(80, 42).elev],
    [Elevation.DEEP, Elevation.DEEP, Elevation.GROUND]);
  for (const site of [SALT_TIDE_SITES.headland, SALT_TIDE_SITES.island]) eq(tileAt(...site.at).obj, 522);
  for (const stop of [n.cloudClosed, n.arenaClosed, n.archiveClosed]) eq(tileAt(...stop).obj, 351);
  for (const entry of ['riverBank', 'cliffPath'] as const) {
    const p = createSaltTideStraitPreview({...options, entry}), s = p.seats[0]!.seat;
    walk(p, s, ...roads[entry], ...roads.gauge, [38, 46]);
    for (let i = 0; i < 18; i++) p.move(s, 0.25, 0);
    const blocked = p.view(s);
    ok(blocked.status === 'view' && blocked.position !== null && blocked.position.x < 40);
    walk(p, s, [38, 46], [38, 22], n.highBank, ...roads.headland);
    for (let i = 0; i < 30; i++) p.move(s, 0.25, 0);
    const noDirectBridge = p.view(s);
    ok(noDirectBridge.status === 'view' && noDirectBridge.position !== null && noDirectBridge.position.x < 70);
    walk(p, s, n.headland);
    island(p, s); land(p, s);
    walk(p, s, ...reverse(roads.headland), ...reverse(roads.highBank), ...reverse(roads[entry]));
    const end = p.view(s);
    ok(end.status === 'view' && end.position?.x === SALT_TIDE_NODES[entry][0] + 0.5 &&
      end.position.y === SALT_TIDE_NODES[entry][1] + 0.5);
  }
});

test('FND748-2 an actual solo matched out-and-back needs ◎ there, △ back and same private recall receipt', () => {
  const p = createSaltTideStraitPreview(options), s = p.seats[0]!.seat;
  eq(p.takeTrial(s), denied('wrong-phase'));
  const hold = prepare(p, s);
  ok(take(p, s) === hold);
  eq(p.readLight(s, hold, 'headland'), denied('out-of-reach'));
  headland(p, s);
  eq(p.setLight(s, hold, 'headland', 'ring-out'), denied('marker-not-read'));
  const marker = p.readLight(s, hold, 'headland');
  if (marker.status !== 'observed-at-tower') throw new Error('No real headland fixture');
  eq(marker, { status: 'observed-at-tower', tower: 'headland', marker: { shape: 'ring-out', label: '◎ 陆岬发出' }, observed: null });
  Reflect.set(marker.marker, 'shape', 'triangle-back');
  eq(p.setLight(s, hold, 'headland', 'triangle-back'), denied('wrong-shape'));
  eq(p.setLight(s, hold, 'headland', 'ring-out'), { status: 'private-light-staged', tower: 'headland', shape: 'ring-out' });
  eq(p.setLight(s, hold, 'headland', 'ring-out'), denied('wrong-phase'));
  eq(p.signRehearsal(s, hold), denied('wrong-phase'));
  eq(p.readLight(s, hold, 'island'), denied('out-of-reach'));
  island(p, s);
  eq(p.readLight(s, hold, 'island'), { status: 'observed-at-tower', tower: 'island', marker: { shape: 'triangle-back', label: '△ 白塔应答' }, observed: 'ring-out' });
  eq(p.setLight(s, hold, 'island', 'ring-out'), denied('wrong-shape'));
  eq(p.setLight(s, hold, 'island', 'triangle-back'), { status: 'private-light-staged', tower: 'island', shape: 'triangle-back' });
  eq(p.signRehearsal(s, hold), denied('wrong-phase'));
  land(p, s);
  eq(p.signRehearsal(s, hold), denied('wrong-phase'), 'arrival alone does not observe an inward reply');
  const matched = p.readLight(s, hold, 'headland');
  ok(matched.status === 'observed-at-tower' && matched.observed === 'triangle-back');
  const receipt = sign(p, s, hold);
  ok(sign(p, s, hold) === receipt);
  eq(p.readReceipt(s, receipt), { status: 'private-beacon-rehearsal', key: 'salt-tide-strait:beacon-rehearsal', receipt });
  eq(p.readReceipt(s, {...receipt}), denied('stale-receipt'));
  for (const prohibited of ['archive', 'faultRecord', 'radio', 'tide', 'boat', 'unlock', 'inventory', 'publicRev', 'npc']) {
    ok(!Object.hasOwn(p, prohibited));
  }
});

test('FND748-3 two visits cannot share receipt or outgoing light; island-first view cannot manufacture an answer', () => {
  const p = createSaltTideStraitPreview({...options, authorizedActors: ['marsh', 'kelp']}), a = p.seats[0]!.seat, b = p.seats[1]!.seat;
  const ah = prepare(p, a), bh = prepare(p, b);
  headland(p, a);
  p.readLight(a, ah, 'headland');
  eq(p.setLight(a, ah, 'headland', 'ring-out'), { status: 'private-light-staged', tower: 'headland', shape: 'ring-out' });
  headland(p, b);
  island(p, b);
  eq(p.readLight(b, ah, 'island'), denied('stale-trial'));
  eq(p.readLight(b, {...bh}, 'island'), denied('stale-trial'));
  const own = p.readLight(b, bh, 'island');
  ok(own.status === 'observed-at-tower' && own.observed === null);
  eq(p.setLight(b, bh, 'island', 'triangle-back'), denied('wrong-phase'));
  eq(createSaltTideStraitPreview({...options, saveEpoch: 'other'}).readLight(a, ah, 'headland'), denied('foreign-seat'));
  island(p, a);
  p.readLight(a, ah, 'island');
  p.setLight(a, ah, 'island', 'triangle-back');
  land(p, a);
  p.readLight(a, ah, 'headland');
  const receipt = sign(p, a, ah);
  eq(p.readReceipt(b, receipt), denied('stale-receipt'));
  eq(p.signRehearsal(b, bh), denied('wrong-phase'));
});

test('FND748-4 cancelled trial and invalid map/entry/storage fail closed', () => {
  for (const extra of [{ backend: 'sqlite' }, { mode: 'in-process-preview' }, { mapVersion: 'legacy' }, { entry: 'offshore' },
    { worldSaveId: '' }, { archiveProof: true }]) {
    let rejected = false;
    try { createSaltTideStraitPreview({...options, ...extra} as SaltTidePreviewOptions); } catch { rejected = true; }
    ok(rejected, 'invalid config must fail before creating a scene');
  }
  const p = createSaltTideStraitPreview({...options, entry: 'cliffPath'}), s = p.seats[0]!.seat;
  const old = prepare(p, s);
  eq(p.cancelTrial(s, old), { status: 'trial-cancelled' });
  const next = take(p, s);
  ok(old !== next);
  headland(p, s);
  eq(p.readLight(s, old, 'headland'), denied('stale-trial'));
  eq(p.signRehearsal(s, next), denied('wrong-phase'));
});

report('WS-FND-748');

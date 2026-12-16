import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  WIND_CLOUD_SURVEY, createWindCloudPassage, type WindCloudPassageOptions,
} from '../server/src/sim/r2_wind_cloud_passage.ts';
import {
  CLOUD_DOCK_CONTENT, CLOUD_DOCK_MAP, CLOUD_DOCK_NODES as cloud, CLOUD_DOCK_ROADS as cloudRoad, CLOUD_DOCK_SITES,
  buildCloudCableIslesScene,
} from '../server/src/world/chapters/cloud_cable_isles_scene.ts';
import {
  WINDPASS_MAP, WINDPASS_NODES as wind, WINDPASS_ROADS as windRoad, buildCrimsonWindpassScene, type WindpassCell,
} from '../server/src/world/chapters/crimson_windpass_scene.ts';
import {
  WIND_CLOUD_GRATE as grate, WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_PATHS as path,
  WIND_CLOUD_SITES as sites, WIND_CLOUD_W8 as w8, buildWindCloudPassageScene,
} from '../server/src/world/chapters/wind_cloud_passage_scene.ts';

const opts: WindCloudPassageOptions = {
  mode: 'in-process-wind-cloud-passage@1', contentKey: CLOUD_DOCK_CONTENT, backend: 'memory',
  worldSaveId: 'own-wind-cloud-test', saveEpoch: 2,
  windMap: WIND_CLOUD_PASSAGE_MAP, cloudMap: CLOUD_DOCK_MAP,
  authorizedActors: ['A', 'B', 'late'], grateOperators: ['A', 'B'],
};
type Local = ReturnType<typeof createWindCloudPassage>['members'][number]['local'];
type Visit = ReturnType<Local['current']>;
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const reverse = (steps: readonly WindpassCell[]) => [...steps].reverse();

function position(v: Visit) {
  const p = v.view();
  if (p.status !== 'present' || !p.position) throw Error('Missing current body');
  return p.position;
}
function walk(v: Visit, ...waypoints: WindpassCell[]) {
  for (const [gx, gy] of waypoints) {
    const tx = gx + .5, ty = gy + .5;
    for (let i = 0; i < 260; i++) {
      const { x, y } = position(v);
      if (x === tx && y === ty) break;
      const dx = Math.sign(tx - x) * Math.min(.25, Math.abs(tx - x));
      const dy = dx ? 0 : Math.sign(ty - y) * Math.min(.25, Math.abs(ty - y));
      const moved = v.move(dx, dy);
      if (moved.status !== 'moved') throw Error('Physical trail blocked at ' + [x, y] + ' toward ' + [tx, ty] + ': ' + moved.reason);
    }
    eq(position(v), { x: tx, y: ty, z: 0 });
  }
}
function up(v: Visit) {
  walk(v, ...windRoad.creek, ...windRoad.bath.slice(1), ...windRoad.exterior.slice(1));
}
function prepare(v: Visit) {
  const t = v.prepareCrossing();
  if (t.status !== 'crossing-prepared') throw Error('No physical arrival: ' + t.reason);
  return t.ticket;
}
function cross(v: Visit, to: Visit['land']) {
  const ticket = prepare(v);
  eq(ticket.cross(), { status: 'arrived', land: to });
  return ticket;
}
function bothDocks(v: Visit) {
  walk(v, ...cloudRoad.windEntry);
  walk(v, [11, 14]);
  for (let i = 0; i < 3; i++) eq(v.move(0, -.25).status, 'moved');
  eq(position(v), { x: 11.5, y: 13.75, z: 0 });
  eq(v.readCloudMark('windDock'), denied('out-of-reach')); // direct ray crosses the real screen
  for (let i = 0; i < 3; i++) eq(v.move(0, .25).status, 'moved');
  walk(v, [13, 14]);
  eq(v.readCloudMark('windDock').status, 'mark-read');
  walk(v, ...cloudRoad.shelteredWalk.slice(0, 3));
  eq(v.readCloudMark('returnBay').status, 'mark-read');
  eq(v.fileSurvey(), denied('missing-own-observations')); // still lacks lee mark
  walk(v, ...cloudRoad.shelteredWalk.slice(3));
  walk(v, [50, 24]);
  eq(v.readCloudMark('leeDock'), denied('out-of-reach')); // within sign radius, outside the authored apron
  walk(v, cloud.leeDock);
  eq(v.readCloudMark('leeDock').status, 'mark-read');
  walk(v, ...reverse(cloudRoad.shelteredWalk).slice(1, 3)); // lee dock -> elbow -> return bay
}
function make() {
  const r = createWindCloudPassage(opts);
  return r.members.map(m => m.local) as [Local, Local, Local];
}
function assertThrows(action: () => unknown) {
  let rejected = false;
  try { action(); } catch { rejected = true; }
  ok(rejected);
}

test('FND792-1 historical closed maps unchanged, W8 opens only on copy, and short three-cell gate stays physically blocked', () => {
  const prior = buildCrimsonWindpassScene(), after = buildWindCloudPassageScene(), island = buildCloudCableIslesScene();
  eq(prior.tiles[w8[1] * prior.engineSize + w8[0]]?.obj, 351);
  eq(after.tiles[w8[1] * after.engineSize + w8[0]]?.obj, 0);
  for (const [x, y] of [wind.closedBridge, wind.closedShrine, ...grate.cells])
    eq(after.tiles[y * after.engineSize + x]?.obj, 351);
  for (const [x, y] of [cloud.closedDescent, cloud.closedWhale])
    eq(island.tiles[y * island.engineSize + x]?.obj, 351);
  for (let y = 0; y < prior.height; y++) for (let x = 0; x < prior.width; x++) {
    if (x >= 57 && x <= 71 && y >= 9 && y <= 21) continue;
    eq(after.tiles[y * after.engineSize + x], prior.tiles[y * prior.engineSize + x]);
  }
  const [a] = make(), v = a.current();
  eq(v.prepareCrossing(), denied('out-of-reach'));
  eq(v.readCloudMark('windDock'), denied('different-land'));
  eq(v.move(42, 0), denied('invalid-step'));
  eq(v.move(NaN, 0), denied('invalid-step'));
  up(v);
  eq(v.chooseCourse('short').status, 'course-chosen');
  for (const y of grate.rows) {
    walk(v, [64, 20], [64, y]);
    for (let i = 0; i < 4; i++) v.move(.25, 0);
    ok(position(v).x < grate.x);
  }
  eq(a.journal().walkedCourse, false);
  eq(v.liftGrate('west'), denied('no-grate-duty'));
});

test('FND792-2 detour stays dry both ways, can be chosen at shelter; stale, cancel and replay do not move or award other actor', () => {
  const [a, b] = make(), v = a.current(), other = b.current();
  up(v);
  eq(v.chooseCourse('short').status, 'course-chosen');
  walk(v, ...path.shelter.slice(1, 3));
  eq(v.traceShelter(), denied('choose-shelter'));
  eq(v.chooseCourse('shelter').status, 'course-chosen');
  eq(v.traceShelter().status, 'shelter-marked');
  walk(v, ...path.shelter.slice(3));
  const stale = prepare(v);
  eq(v.move(0, -.25), denied('crossing-pending'));
  ok(other.move(0, -.25).status === 'moved'); // only A is held
  eq(stale.cancel(), { status: 'cancelled' });
  eq(stale.cancel(), { status: 'cancelled' });
  eq(stale.cross(), denied('cancelled'));
  const ticket = cross(v, 'cloud');
  eq(v.move(0, -.25), denied('retired-visit'));
  eq(v.prepareCrossing(), denied('retired-visit'));
  eq(ticket.cancel(), denied('already-crossed'));
  eq(ticket.cross(), { status: 'arrived', land: 'cloud' });
  const c = a.current();
  eq(position(c), { x: 6.5, y: 14.5, z: 0 });
  eq(c.readCloudMark('leeDock'), denied('out-of-reach'));
  bothDocks(c);
  const filed = c.fileSurvey();
  if (filed.status !== 'private-access-survey') throw Error('Own survey missing: ' + filed.reason);
  eq(filed.page.key, WIND_CLOUD_SURVEY);
  const replay = c.fileSurvey();
  ok(replay.status === 'private-access-survey' && replay.page === filed.page);
  eq(b.journal(), { course: null, walkedCourse: false, carriedOwnRoute: false, page: null, sightings: [] });
  walk(c, ...reverse(cloudRoad.shelteredWalk.slice(0, 3)).slice(1), ...reverse(cloudRoad.windEntry).slice(1));
  cross(c, 'wind');
  eq(c.fileSurvey(), denied('retired-visit'));
  eq(ticket.cross(), { status: 'arrived', land: 'cloud' }); // historical receipt only
  const returned = a.current();
  ok(returned !== v && returned.land === 'wind');
  eq(position(returned), { x: 70.5, y: 13.5, z: 0 });
  walk(returned, ...reverse(path.shelter).slice(1));
  eq(a.journal().page, filed.page);
  eq(a.journal().course, 'shelter');
  const fresh = make()[0];
  eq(fresh.journal().page, null); // matching scoped name is not persistent rehydration
  eq(fresh.current().land, 'wind');
});

test('FND792-3 two real operators can open the local grate: reverse toe-in, bystander and late entrance never inherit private proof', () => {
  const [a, b, late] = make(), A = a.current(), B = b.current(), L = late.current();
  for (const v of [A, B, L]) up(v);
  eq(L.volunteerAtUpper(), denied('no-grate-duty'));
  eq(A.volunteerAtUpper().status, 'on-grate-duty');
  eq(B.volunteerAtUpper().status, 'on-grate-duty');
  eq(A.chooseCourse('short').status, 'course-chosen');
  eq(B.chooseCourse('short').status, 'course-chosen');
  eq(A.checkAnchor('east'), denied('out-of-reach'));
  walk(A, sites.west.anchor);
  eq(A.checkAnchor('west').status, 'anchor-checked');
  eq(A.liftGrate('west'), denied('missing-local-checks'));
  walk(B, ...path.shelter.slice(1), [68, 13], [68, 20], sites.east.anchor);
  eq(B.checkAnchor('east').status, 'anchor-checked');
  eq(B.liftGrate('west'), denied('out-of-reach'));
  eq(B.liftGrate('east').status, 'local-grate-opened');
  eq(A.liftGrate('west').status, 'grate-already-open');
  eq(a.journal().walkedCourse, false);
  eq(b.journal().walkedCourse, false);
  walk(B, [64, 20]); // actually crossed in reverse, which is not an outward survey
  eq(b.journal().walkedCourse, false);
  walk(A, ...path.short.slice(1));
  eq(a.journal().walkedCourse, true);
  eq(b.journal().walkedCourse, false);
  walk(L, ...path.short.slice(1)); // physically usable without duty or journal
  const ap = prepare(A), lp = prepare(L);
  eq(lp.cross(), { status: 'arrived', land: 'cloud' });
  eq(ap.cross(), { status: 'arrived', land: 'cloud' });
  ok(a.journal().carriedOwnRoute && !late.journal().carriedOwnRoute && !b.journal().carriedOwnRoute);
  const lc = late.current(), ac = a.current();
  bothDocks(ac);
  eq(ac.fileSurvey().status, 'private-access-survey');
  bothDocks(lc);
  eq(lc.fileSurvey(), denied('missing-own-observations')); // their own 3 marks, but no own selected Wind traverse
  eq(late.journal().sightings.length, 3);
  eq(late.journal().page, null);
  eq(b.journal().sightings.length, 0);
  walk(lc, ...reverse(cloudRoad.shelteredWalk.slice(0, 3)).slice(1), ...reverse(cloudRoad.windEntry).slice(1));
  cross(lc, 'wind');
  const returned = late.current();
  walk(returned, ...reverse(path.shelter).slice(1, 3)); // W8 -> upper bend -> shelter
  eq(returned.chooseCourse('shelter').status, 'course-chosen');
  eq(returned.traceShelter().status, 'shelter-marked');
  walk(returned, ...path.shelter.slice(3));
  cross(returned, 'cloud');
  const lc2 = late.current();
  walk(lc2, ...cloudRoad.windEntry, ...cloudRoad.shelteredWalk.slice(1, 3));
  eq(lc2.fileSurvey().status, 'private-access-survey');
  ok(late.journal().page !== a.journal().page);
});

test('FND792-4 explicit private install only, no old map, untrusted controls or network/reward collaborators', () => {
  for (const bad of [
    { ...opts, windMap: WINDPASS_MAP }, { ...opts, saveEpoch: 0 }, { ...opts, worldSaveId: '' },
    { ...opts, grateOperators: ['absent'] }, { ...opts, authorizedActors: ['A', 'A'] },
    { ...opts, rewards: () => null }, { ...opts, backend: 'sqlite' },
  ]) assertThrows(() => createWindCloudPassage(bad as WindCloudPassageOptions));
  const r = createWindCloudPassage({ ...opts, authorizedActors: ['alone'], grateOperators: [] });
  const local = r.members[0]!.local, v = local.current();
  for (const key of ['send', 'world', 'db', 'reward', 'signal', 'clock', 'dispatch', 'inventory'])
    ok(!Object.hasOwn(r, key) && !Object.hasOwn(v, key) && !Object.hasOwn(local, key));
  up(v);
  eq(v.volunteerAtUpper(), denied('no-grate-duty'));
  walk(v, ...path.shelter.slice(1, 3));
  eq(v.chooseCourse('shelter').status, 'course-chosen');
  eq(v.traceShelter().status, 'shelter-marked');
  walk(v, ...path.shelter.slice(3));
  cross(v, 'cloud');
  bothDocks(local.current());
  eq(local.current().fileSurvey().status, 'private-access-survey');
});
test('FND801-1 real sheltered return lamp allows stepping off, without conferring contact or passage; the structural screen still blocks', () => {
  const [a] = make(), w = a.current(); up(w);
  walk(w, ...path.shelter.slice(1)); cross(w, 'cloud');
  const c = a.current(); walk(c, ...cloudRoad.windEntry);
  let screenBlocked = false;
  for (let i = 0; i < 5; i++) screenBlocked ||= c.move(0, -.25).status === 'denied';
  ok(screenBlocked && position(c).y >= 14);
  const [x, y] = CLOUD_DOCK_SITES.returnBay.at;
  walk(c, ...cloudRoad.shelteredWalk.slice(0, 3), [x, y - 1]);
  eq(c.move(0, .25).status, 'moved');
  eq(c.move(0, .25).status, 'moved');
  eq(position(c), { x: x+.5, y, z: 0 }); // real #522 tile; previously the next step denied and trapped
  eq(c.readCloudMark('returnBay'), denied('out-of-reach'));
  eq(c.prepareCrossing(), denied('out-of-reach'));
  eq(c.move(0, -.25).status, 'moved');
  walk(c, [x, y-1], cloud.returnBay);
  eq(c.readCloudMark('returnBay').status, 'mark-read');
  walk(c, ...reverse(cloudRoad.shelteredWalk.slice(0, 3)).slice(1), ...reverse(cloudRoad.windEntry).slice(1));
  cross(c, 'wind');
  const back = a.current();
  eq(position(back), { x: 70.5, y: 13.5, z: 0 });
  walk(back, ...reverse(path.shelter).slice(1));
  eq(a.journal().page, null);
});

test('FND801-2 actual Wind lever pads permit retreat, not remote work or an unchecked shortcut', () => {
  const [a] = make(), v = a.current(); up(v);
  eq(v.volunteerAtUpper().status, 'on-grate-duty');
  for (const side of ['west', 'east'] as const) {
    if (side === 'east')
      walk(v, ...path.shelter.slice(1), [68, 13], [68, 20]);
    const fixture = sites[side], [x, y] = fixture.at;
    walk(v, fixture.anchor);
    eq(v.move(0, .25).status, 'moved');
    eq(v.move(0, .25).status, 'moved');
    eq(position(v), { x: x+.5, y, z: 0 });
    eq(v.checkAnchor(side), denied('out-of-reach'));
    eq(v.move(0, -.25).status, 'moved');
    walk(v, fixture.anchor);
    if (side === 'west') {
      eq(v.checkAnchor('west').status, 'anchor-checked');
      eq(v.liftGrate('west'), denied('missing-local-checks'));
    }
  }
  const view = v.view();
  ok(view.status === 'present' && view.grateOpen === false);
  eq(a.journal().walkedCourse, false);
});
report('WS-FND-792');

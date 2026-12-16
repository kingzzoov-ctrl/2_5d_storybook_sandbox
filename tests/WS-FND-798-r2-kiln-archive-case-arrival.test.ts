import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import { createKilnArchiveCaseArrival, type KilnArchiveCaseOptions } from '../server/src/sim/r2_kiln_archive_case_arrival.ts';
import { createNightKilnK9Story, createNightKilnShiftStory } from '../server/src/sim/r2_night_kiln_shift_story.ts';
import {
  KILN_NODES as kiln, KILN_ROADS as lanes, type KilnCell,
} from '../server/src/world/chapters/night_kiln_scene.ts';
import { KILN_SHIFT_STORY_MAP, buildNightKilnShiftStoryScene } from '../server/src/world/chapters/night_kiln_shift_story_scene.ts';
import {
  ARCHIVE_CONTENT, ARCHIVE_NODES as archive, ARCHIVE_ROADS as aisles, ARCHIVE_SITES, buildClockworkArchiveScene,
} from '../server/src/world/chapters/clockwork_archive_scene.ts';
import {
  ARCHIVE_FIRST_CASE, CASE_ORIGINALS, CASE_SITES, KILN_ARCHIVE_EXIT, KILN_ARCHIVE_FOYER_MAP, KILN_ARCHIVE_K9_MAP,
  KILN_ARCHIVE_WALK, buildArchiveOpeningScene, buildKilnArchiveWalkScene,
} from '../server/src/world/chapters/kiln_archive_case_scene.ts';

const opts: KilnArchiveCaseOptions = {
  mode: 'in-process-kiln-archive-case@1', backend: 'memory', contentKey: ARCHIVE_CONTENT,
  worldSaveId: 'private-archive-cut-798', saveEpoch: 'e1', kilnMap: KILN_ARCHIVE_K9_MAP, foyerMap: KILN_ARCHIVE_FOYER_MAP,
  authorizedActors: ['worker', 'late', 'reader'], invitedPair: null,
};
const defaultNight = {
  mode: 'in-process-night-kiln-shift-story', backend: 'memory', contentKey: ARCHIVE_CONTENT,
  worldSaveId: opts.worldSaveId, saveEpoch: opts.saveEpoch, mapVersion: KILN_SHIFT_STORY_MAP,
  authorizedActors: opts.authorizedActors, invitedPair: null,
} as const;
type Member = ReturnType<typeof createKilnArchiveCaseArrival>['members'][number]['local'];
type Visit = ReturnType<Member['current']>;
type Position = { x: number; y: number; z: number };
type Walker = {
  view(): { status: string; position?: Position | null };
  move(dx: number, dy: number): { status: string; reason?: string };
};
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const rev = (v: readonly KilnCell[]) => [...v].reverse();
const throws = (act: () => unknown) => { let failed = false; try { act(); } catch { failed = true; } ok(failed); };
function present(v: Walker) {
  const p = v.view();
  if (p.status !== 'view' || !p.position) throw Error('No actual occupied body');
  return p.position;
}
function walk(v: Walker, ...stops: KilnCell[]) {
  for (const [cx, cy] of stops) {
    const tx = cx + .5, ty = cy + .5;
    for (let i = 0; i < 360; i++) {
      const { x, y } = present(v); if (tx === x && ty === y) break;
      const dx = Math.sign(tx - x) * Math.min(.25, Math.abs(tx - x));
      const dy = dx ? 0 : Math.sign(ty - y) * Math.min(.25, Math.abs(ty - y));
      const moved = v.move(dx, dy);
      if (moved.status !== 'moved') throw Error('Actual trail blocked at '+[x,y]+' to '+[tx,ty]+': '+(moved.reason ?? moved.status));
    }
    eq(present(v), { x: tx, y: ty, z: 0 });
  }
}
function atLand<L extends Visit['land']>(m: Member, land: L): Extract<Visit, {land: L}> {
  const v = m.current(); if (v.land !== land) throw Error('Wrong active district');
  return v as Extract<Visit, {land: L}>;
}
function toK6(v: Walker) {
  walk(v, ...lanes.creek, ...lanes.fork.slice(1), ...lanes.retreat.slice(1), ...lanes.archive.slice(1));
}
function ticket(v: Visit) {
  const p = v.prepareCrossing();
  if (p.status !== 'crossing-prepared') throw Error('Missing own physical entry: '+p.reason);
  return p.ticket;
}
function toCase(v: Walker) { walk(v, ...aisles.freight); }
function toBack(v: Walker) { walk(v, ...rev(aisles.freight)); }
const north = [archive.foyer, [24, 20], archive.roster] as const;
const south = [archive.foyer, [24, 20], archive.relief] as const;

test('FND798-1 exact Night Kiln body/map stays identical by default; opt-in terrain is dry K9 only and Archive dial is closed', () => {
  const old = buildNightKilnShiftStoryScene(), candidate = buildKilnArchiveWalkScene();
  const oldFoyer = buildClockworkArchiveScene(), caseFoyer = buildArchiveOpeningScene();
  const i = (x: number, y: number) => y * old.engineSize + x;
  const j = (x: number, y: number) => y * oldFoyer.engineSize + x;
  eq(old.tiles[i(...kiln.closedForecourt)]?.obj, 351);
  eq(candidate.tiles[i(...kiln.closedForecourt)]?.obj, 0);
  eq(candidate.tiles[i(...KILN_ARCHIVE_EXIT.at)]?.obj, KILN_ARCHIVE_EXIT.obj);
  for (const [x, y] of [kiln.closedCoast, kiln.closedDeep, kiln.closedSweets])
    eq(candidate.tiles[i(x, y)]?.obj, 351);
  let changed = 0;
  for (let y = 0; y < old.height; y++) for (let x = 0; x < old.width; x++) {
    if (packTile(old.tiles[i(x, y)]!) === packTile(candidate.tiles[i(x, y)]!)) continue;
    changed++; ok(x >= 74 && x <= 87 && y >= 18 && y <= 24, 'Packed Night tile changed outside K9: ' + [x,y]);
  }
  ok(changed > 0);
  eq(caseFoyer.tiles[j(...archive.closedDial)]?.obj, 351);
  eq(caseFoyer.tiles.flatMap((f, idx) => packTile(f) !== packTile(oldFoyer.tiles[idx]!) ? [idx] : []),
    Object.values(CASE_SITES).map(s => j(...s.at)).sort((l, r) => l - r));
  const plain = createNightKilnShiftStory(defaultNight), seat = plain.seats[0]!.seat;
  ok(!Object.hasOwn(plain, 'verifyK9'));
  const legacy = { view: () => plain.view(seat), move: (dx: number, dy: number) => plain.move(seat, dx, dy) };
  toK6(legacy); walk(legacy, KILN_ARCHIVE_WALK[1]!);
  for (let n = 0; n < 16; n++) legacy.move(.25, 0);
  ok(present(legacy).x < 77, 'Old Night body crossed the K9 extension'); // exact physically closed old extension
  const explicit = { ...defaultNight, mode: 'in-process-night-kiln-k9@1', mapVersion: KILN_ARCHIVE_K9_MAP } as const;
  throws(() => createNightKilnShiftStory(explicit as unknown as typeof defaultNight));
  throws(() => createNightKilnK9Story(defaultNight as unknown as typeof explicit));
  const k9 = createNightKilnK9Story(explicit);
  eq(k9.verifyK9(seat), denied('foreign-seat'));
  eq(k9.verifyK9(k9.story.seats[0]!.seat), denied('out-of-reach'));
});

test('FND798-2 connected #779 keeps actual crate custody and own signed work on the same body through a safe round trip', () => {
  const r = createKilnArchiveCaseArrival(opts);
  const worker = r.members[0]!.local, late = r.members[1]!.local, v = atLand(worker, 'kiln');
  eq(v.prepareCrossing(), denied('no-own-k9'));
  walk(v, ...lanes.creek);
  eq(v.accept('rack').status, 'accepted');
  walk(v, ...lanes.fork);
  eq(v.inspect('dark-socket').status, 'saw-empty-socket');
  walk(v, ...lanes.retreat);
  eq(v.inspect('well-signs').status, 'saw-return-markers');
  walk(v, ...lanes.returnHigh);
  eq(v.takeCrate('solo').status, 'carrying-empty-crate');
  walk(v, ...lanes.fork, ...lanes.retreat.slice(1), ...lanes.archive.slice(1), ...KILN_ARCHIVE_WALK.slice(1));
  eq(v.prepareCrossing(), denied('leave-crate-in-kiln')); // no carrying off private prop
  walk(v, ...rev(KILN_ARCHIVE_WALK).slice(1), ...rev(lanes.archive).slice(1), ...rev(lanes.retreat).slice(1));
  eq(v.markCrate().status, 'checked-empty-crate');
  walk(v, ...lanes.retreat);
  eq(v.deliver().status, 'placed-real-crate');
  eq(v.confirmSafeReturn().status, 'confirmed-own-return');
  walk(v, ...lanes.archive, [68, 23]);
  eq(v.readArchive('manual').status, 'read-physical-original');
  walk(v, [70, 23]);
  eq(v.readArchive('handoff').status, 'read-physical-original');
  const signed = v.fileStory('confirm-return-first');
  if (signed.status !== 'filed-own-shift-story') throw Error('No real #779 record');
  eq(atLand(late, 'kiln').readOwnStory(signed.record), denied('stale-story-record'));
  walk(v, ...KILN_ARCHIVE_WALK);
  const paused = ticket(v);
  eq(v.accept('rack'), denied('crossing-pending'));
  eq(paused.cancel(), { status: 'cancelled' });
  eq(paused.cross(), denied('cancelled'));
  const crossed = ticket(v);
  eq(crossed.cross(), { status: 'arrived', land: 'foyer' });
  eq(v.readOwnStory(signed.record), denied('stale-visit'));
  const c = atLand(worker, 'foyer'); eq(present(c), { x: 5.5, y: 14.5, z: 0 });
  toCase(c);
  eq(c.notice().status, 'posted-inquiry');
  eq(worker.caseBook(), { lead: null, read: [], filed: null });
  eq(c.prepareCrossing(), denied('no-own-freight-footing'));
  toBack(c);
  eq(ticket(c).cross(), { status: 'arrived', land: 'kiln' });
  eq(c.openCase('roster'), denied('stale-visit'));
  eq(crossed.cross(), { status: 'arrived', land: 'foyer' }); // known historic reply only
  const revived = atLand(worker, 'kiln');
  eq(present(revived), { x: 86.5, y: 19.5, z: 0 });
  eq(revived.readOwnStory(signed.record), signed);
  walk(revived, ...rev(KILN_ARCHIVE_WALK).slice(1), ...rev(lanes.archive).slice(1),
    ...lanes.returnHigh.slice(1), ...rev(lanes.creek).slice(1));
});

test('FND798-3 late solo arrival without other proof can file either own physical lead, never draw from another actor or old visit', () => {
  const r = createKilnArchiveCaseArrival(opts);
  const a = r.members[0]!.local, late = r.members[1]!.local, observer = r.members[2]!.local;
  const a0 = atLand(a, 'kiln'), l0 = atLand(late, 'kiln');
  toK6(a0); walk(a0, ...KILN_ARCHIVE_WALK.slice(1));
  const pending = ticket(a0);
  ok(l0.move(0, .25).status === 'moved'); // independent body not held by A
  eq(pending.cross(), { status: 'arrived', land: 'foyer' });
  const a1 = atLand(a, 'foyer'); toCase(a1);
  eq(a1.readOriginal('roster'), denied('open-own-case-first'));
  eq(a1.openCase('roster').status, 'own-case-open');
  eq(a1.readOriginal('roster'), denied('out-of-reach'));
  walk(a1, ...south);
  const extra = a1.readOriginal('returns');
  if (extra.status !== 'read-own-local-original') throw Error('Missing original return slip');
  eq(extra.original, CASE_ORIGINALS.returns);
  eq(a1.fileLead(), denied('out-of-reach'));
  walk(a1, ...rev(south));
  eq(a1.fileLead(), denied('need-own-leading-original'));
  walk(a1, ...north);
  eq(a1.readOriginal('roster').status, 'read-own-local-original');
  walk(a1, ...rev(north));
  const slip = a1.fileLead();
  if (slip.status !== 'own-inquiry-slip') throw Error('No own first case');
  eq(slip.slip.key, ARCHIVE_FIRST_CASE);
  eq(slip.slip.source, CASE_ORIGINALS.roster.source);
  eq(slip.slip.next, CASE_ORIGINALS.roster.next);
  eq(a1.openCase('returns'), denied('first-lead-filed'));
  const retry = a1.fileLead();
  ok(retry.status === 'own-inquiry-slip' && retry.slip === slip.slip);
  eq(late.caseBook(), { lead: null, read: [], filed: null });
  toK6(l0); walk(l0, ...KILN_ARCHIVE_WALK.slice(1));
  eq(ticket(l0).cross(), { status: 'arrived', land: 'foyer' });
  const l1 = atLand(late, 'foyer'); toCase(l1);
  eq(l1.openCase('returns').status, 'own-case-open');
  eq(l1.fileLead(), denied('need-own-leading-original'));
  walk(l1, ...south, [26, 26]);
  eq(l1.readOriginal('returns'), denied('out-of-reach'));
  walk(l1, archive.relief);
  eq(l1.readOriginal('returns').status, 'read-own-local-original');
  walk(l1, ...rev(south));
  const own = l1.fileLead();
  if (own.status !== 'own-inquiry-slip') throw Error('Late visitor still needs their own case');
  eq(own.slip.source, CASE_ORIGINALS.returns.source);
  eq(own.slip.next, CASE_ORIGINALS.returns.next);
  ok(own.slip !== slip.slip);
  eq(observer.caseBook(), { lead: null, read: [], filed: null });
  toBack(l1);
  eq(ticket(l1).cross(), { status: 'arrived', land: 'kiln' });
  eq(late.caseBook().filed, own.slip);
  eq(a.caseBook().filed, slip.slip);
  const fresh = createKilnArchiveCaseArrival(opts).members[1]!.local;
  eq(fresh.caseBook(), { lead: null, read: [], filed: null });
});

test('FND798-4 narrow install with no actor/position overrides, foreign starting place, reward, persistence or clock', () => {
  for (const patch of [
    { view: 'foyer' }, { coords: [86, 19] }, { invitedPair: ['worker', 'absent'] }, { mapVersion: KILN_ARCHIVE_K9_MAP },
    { saveEpoch: '' }, { authorizedActors: ['worker', 'worker'] }, { backend: 'sqlite' }, { kilnMap: KILN_SHIFT_STORY_MAP },
  ]) throws(() => createKilnArchiveCaseArrival({ ...opts, ...patch } as KilnArchiveCaseOptions));
  const r = createKilnArchiveCaseArrival(opts), v = atLand(r.members[0]!.local, 'kiln');
  for (const key of ['seat', 'world', 'authorize', 'positionTo', 'reward', 'commission', 'inventory', 'clock', 'listen', 'power'])
    ok(!Object.hasOwn(r, key) && !Object.hasOwn(v, key));
  eq(v.move(69, 19), denied('invalid-probe'));
  eq(v.prepareCrossing(), denied('no-own-k9'));
});
test('FND798-5 leave real passable relief fixture, without using it as a reading or crossing apron or passing structural walls', () => {
  const m = createKilnArchiveCaseArrival(opts).members[0]!.local, k = atLand(m, 'kiln');
  toK6(k); walk(k, ...KILN_ARCHIVE_WALK.slice(1));
  eq(ticket(k).cross(), { status: 'arrived', land: 'foyer' });
  const f = atLand(m, 'foyer'); toCase(f);
  eq(f.openCase('returns').status, 'own-case-open');
  const [x, y] = ARCHIVE_SITES.relief.pos;
  walk(f, ...south, [x, y - 1]);
  eq(f.move(0, .25).status, 'moved');
  eq(f.move(0, .25).status, 'moved');
  eq(present(f), { x: x+.5, y, z: 0 }); // feet are now inside the lamp tile
  eq(f.readOriginal('returns'), denied('out-of-reach'));
  eq(f.prepareCrossing(), denied('no-own-freight-footing'));
  eq(f.move(0, -.25).status, 'moved'); // old wrapper denied, leaving the body stuck
  walk(f, [x, y - 1]);
  const [noticeX, noticeY] = CASE_SITES.returns.at;
  walk(f, [noticeX, noticeY - 1]);
  let signBlocked = false;
  for (let i = 0; i < 5; i++) signBlocked ||= f.move(0, .25).status === 'blocked';
  ok(signBlocked && present(f).y < noticeY);
  walk(f, [noticeX, noticeY - 1], archive.relief, [27, 26]);
  let wallBlocked = false;
  for (let i = 0; i < 9; i++) wallBlocked ||= f.move(0, .25).status === 'blocked';
  ok(wallBlocked && present(f).y < 28);
  walk(f, [27, 26], ...rev(south));
  toBack(f);
  eq(ticket(f).cross(), { status: 'arrived', land: 'kiln' });
  eq(present(atLand(m, 'kiln')), { x: 86.5, y: 19.5, z: 0 });
});
report('WS-FND-798');

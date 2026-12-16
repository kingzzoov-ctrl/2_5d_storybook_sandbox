/** FND736 uses the real authored tiles with injected same-frame observations.
 * No live clock, spawned bodies, long-running residents, or household writes.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseFluid } from '../shared/types/tile.ts';
import {
  projectR2CreekBayWorkshopContact, R2_CREEK_BAY_ASHUN_ID,
  type R2CreekBayClock, type R2CreekBayContactObservation, type R2CreekBayWorkshopBinding,
} from '../server/src/npc/r2_creek_bay_contact_frame.ts';
import { resolveR2NpcContact } from '../server/src/npc/r2_role_contact.ts';
import { CREEK_BAY_GRAYBOX } from '../server/src/world/chapters/creek_bay_graybox.ts';
import {
  buildCreekBayPreviewTerrain, CREEK_BAY_PREVIEW_MAP_VERSION, CREEK_BAY_WORKSHOP_BOARD,
} from '../server/src/world/chapters/creek_bay_terrain.ts';

const board = CREEK_BAY_WORKSHOP_BOARD;
const role = { kind: 'role', id: board.roleId } as const;
const person = { kind: 'person', id: R2_CREEK_BAY_ASHUN_ID } as const;
const workshop = CREEK_BAY_GRAYBOX.nodes.find((node) => node.id === board.anchor && node.domain === 'public')!;
const binding = {
  chapter: 'creek-bay', contentKey: CREEK_BAY_GRAYBOX.contentKey, mapVersion: CREEK_BAY_PREVIEW_MAP_VERSION,
  anchorId: 'workshop', standAt: workshop.at, board,
} as const satisfies R2CreekBayWorkshopBinding;
const actualTerrain = buildCreekBayPreviewTerrain();
const tileAt = (x: number, y: number) => actualTerrain.cells[y * actualTerrain.engineSize + x]!;
const clock = {
  contentKey: CREEK_BAY_GRAYBOX.contentKey, mapVersion: CREEK_BAY_PREVIEW_MAP_VERSION,
  worldSaveId: 'r2-creek', saveEpoch: 'epoch-1', instanceId: 'preview-a', frame: 24, publicRev: 2,
  segment: 'morning',
} as const satisfies R2CreekBayClock;
const adult = { personId: person.id, stage: 'ADULT', alive: true } as const;
const permit = { roleId: role.id, personId: person.id };
const bodyAt = (x: number, y: number) => ({
  personId: person.id, position: { x: x + 0.5, y: y + 0.5, z: 0 },
  ground: { at: [x, y] as const, tile: tileAt(x, y) },
});
const body = bodyAt(workshop.at[0], workshop.at[1]);
const observedBoard = {
  id: board.id, at: board.at, observedObjectId: tileAt(board.at[0], board.at[1]).obj, accessible: true,
} as const;
const baseline = {
  capture: clock, appointments: [permit], residents: [adult], bodies: [body], workshopSafeForDuty: true,
  publishedBoard: observedBoard,
} as const satisfies R2CreekBayContactObservation;
const atWork = {
  kind: 'role-holder', roleId: role.id, personId: person.id, displayName: '阿榫', anchorId: board.anchor,
} as const;
const ownContact = { kind: 'person-contact', personId: person.id, displayName: '阿榫', anchorId: board.anchor } as const;
const fallback = (reason: 'holder-absent' | 'holder-ineligible' | 'vacant' | 'missing-holder') =>
  ({ kind: 'public-board', roleId: role.id, boardId: board.id, reason } as const);

function read(overrides: Partial<R2CreekBayContactObservation> = {}, now: R2CreekBayClock = clock) {
  return projectR2CreekBayWorkshopContact(now, binding, { ...baseline, ...overrides });
}
function projected(overrides: Partial<R2CreekBayContactObservation> = {}, now: R2CreekBayClock = clock) {
  const result = read(overrides, now);
  if (result.status !== 'projected') throw new Error('Expected a coherent contact frame');
  return result;
}

test('FND736-1 authored adult on early shift and physically at the real dry workshop is the actual role contact', () => {
  eq(observedBoard.observedObjectId, board.obj);
  eq(body.ground.tile.obj, 0, 'physical standing tile comes from the terrain');
  const result = projected();
  eq(result.duty, 'on-duty');
  eq([result.frame, result.publicRev], [24, 2]);
  eq(resolveR2NpcContact(result.snapshot, role), atWork);
  eq(resolveR2NpcContact(result.snapshot, person), ownContact);
  eq(result.snapshot.seats[0]?.publishedBoardId, board.id, 'the public bulletin remains separate from the present incumbent');
});

test('FND736-2 off-shift and unsafe-post observations keep the role fallback without leaking a person position', () => {
  for (const segment of ['day', 'dusk', 'night'] as const) {
    const next = { ...clock, frame: clock.frame + 1, segment };
    const result = projected({ capture: next }, next);
    eq(result.duty, 'off-shift');
    eq(resolveR2NpcContact(result.snapshot, role), fallback('holder-absent'));
    eq(resolveR2NpcContact(result.snapshot, person),
      { kind: 'unavailable', target: 'person', id: person.id, reason: 'person-absent' });
  }
  const closed = projected({ workshopSafeForDuty: false });
  eq(closed.duty, 'unsafe-post');
  eq(resolveR2NpcContact(closed.snapshot, role), fallback('holder-absent'));
});

test('FND736-3 the shift alone cannot turn a missing, remote, obstructed or wrong-elevation body into a contact', () => {
  const missing = projected({ bodies: [] });
  eq(missing.duty, 'missing-body');
  eq(resolveR2NpcContact(missing.snapshot, role), fallback('holder-absent'));
  eq(projected({ bodies: [{ ...body, personId: 'different-person' }] }).duty, 'missing-body');

  const otherPost = CREEK_BAY_GRAYBOX.nodes.find((node) => node.id === 'post-office')!;
  for (const absent of [
    bodyAt(otherPost.at[0], otherPost.at[1]), bodyAt(board.at[0], board.at[1]),
    { ...body, position: { ...body.position, z: 1 } },
    { ...body, position: { ...body.position, x: NaN } },
    { ...body, ground: { ...body.ground, at: board.at } },
    { ...body, ground: { ...body.ground, tile: { ...body.ground.tile, base: BaseFluid.SHALLOW_WATER } } },
  ]) {
    const result = projected({ bodies: [absent] });
    eq(result.duty, 'off-post');
    eq(resolveR2NpcContact(result.snapshot, role), fallback('holder-absent'));
  }
});

test('FND736-4 child, teen, retired, missing resident and unrecognized legacy holder cannot impersonate the adult', () => {
  for (const stage of ['CHILD', 'TEEN', 'RETIRED'] as const) {
    const result = projected({ residents: [{ ...adult, stage }] });
    eq(result.duty, 'ineligible-stage');
    eq(resolveR2NpcContact(result.snapshot, role), fallback('holder-ineligible'));
    eq(result.snapshot.people[0]?.publicAnchorId, null);
  }
  for (const residents of [[], [{ ...adult, alive: false }]]) {
    const result = projected({ residents });
    eq(result.duty, 'missing-resident');
    eq(resolveR2NpcContact(result.snapshot, role), fallback('missing-holder'));
  }
  const legacy = 'npc_carpenter';
  const wrong = projected({ appointments: [{ ...permit, personId: legacy }],
    residents: [{ ...adult, personId: legacy }], bodies: [{ ...body, personId: legacy }] });
  eq(wrong.duty, 'unrecognized-holder');
  eq(resolveR2NpcContact(wrong.snapshot, role), fallback('vacant'));
  eq(resolveR2NpcContact(wrong.snapshot, { kind: 'person', id: legacy }),
    { kind: 'unavailable', target: 'person', id: legacy, reason: 'unknown-target' });
  eq(projected({ appointments: [] }).duty, 'vacant');
});

test('FND736-5 only the genuinely published board works as fallback; a missing board need not erase a present adult', () => {
  for (const publishedBoard of [
    null, { ...observedBoard, id: 'similar-board' }, { ...observedBoard, at: workshop.at },
    { ...observedBoard, observedObjectId: 0 }, { ...observedBoard, accessible: false },
  ]) {
    const result = projected({ bodies: [], publishedBoard });
    eq(result.snapshot.seats[0]?.publishedBoardId, null);
    eq(resolveR2NpcContact(result.snapshot, role),
      { kind: 'unavailable', target: 'role', id: role.id, reason: 'holder-absent' });
  }
  eq(resolveR2NpcContact(projected({ publishedBoard: null }).snapshot, role), atWork);
});

test('FND736-6 another R2 instance/epoch/map or a stale frame/revision cannot supply body or board facts', () => {
  for (const delta of [
    { worldSaveId: 'other-shard' }, { saveEpoch: 'other-epoch' }, { instanceId: 'other-instance' },
    { mapVersion: 'old-map' }, { contentKey: 'overworld-v1' },
  ]) eq(read({ capture: { ...clock, ...delta } }), { status: 'rejected', reason: 'foreign-frame' });
  for (const delta of [{ frame: 23 }, { frame: 25 }, { publicRev: 1 }, { publicRev: 3 }]) {
    eq(read({ capture: { ...clock, ...delta } }), { status: 'rejected', reason: 'stale-frame' });
  }
  eq(read({}, { ...clock, contentKey: 'old-world' }), { status: 'rejected', reason: 'invalid-context' });
  eq(read({}, { ...clock, frame: NaN }), { status: 'rejected', reason: 'invalid-context' });
  eq(projectR2CreekBayWorkshopContact(clock, { ...binding, board: { ...board, at: [0, 0] } }, baseline),
    { status: 'rejected', reason: 'invalid-context' }, 'do not accept a board binding outside the authored stand');
});

test('FND736-7 ambiguous data is not normal absence; deterministic fresh projections contain no raw body or private fields', () => {
  for (const override of [
    { appointments: [permit, permit] }, { residents: [adult, adult] }, { bodies: [body, body] },
  ]) eq(read(override), { status: 'rejected', reason: 'ambiguous-record' });

  const raw = { ...adult, displayName: '别的名字', privateNote: 'not public' };
  const physicallyPresent = { ...body, privateHome: 'not public' };
  const first = projected({ residents: [raw], bodies: [physicallyPresent] });
  eq(first, projected({ residents: [raw], bodies: [physicallyPresent] }));
  eq(Object.keys(first.snapshot.people[0]!).sort(), ['displayName', 'personId', 'publicAnchorId', 'stage']);
  eq(Object.keys(first.snapshot.seats[0]!).sort(), ['actingPersonId', 'publishedBoardId', 'roleId']);
  ok(!Object.is(first.snapshot.people[0], raw), 'no resident object identity leaks');
  Reflect.set(first.snapshot.people[0]!, 'publicAnchorId', 'invented');
  Reflect.set(first.snapshot.seats[0]!, 'publishedBoardId', 'invented');
  eq(resolveR2NpcContact(projected({ residents: [raw], bodies: [physicallyPresent] }).snapshot, role), atWork);
  eq([raw.displayName, physicallyPresent.position.x], ['别的名字', workshop.at[0] + 0.5]);
});

report('WS-FND-736');

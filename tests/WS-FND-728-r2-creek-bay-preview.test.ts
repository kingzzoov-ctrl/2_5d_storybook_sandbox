/**
 * WS-FND-728: in-process engine wiring, not a running game. No socket,
 * timer, disk database, old RoomRuntime, actor AI, persistence, or UX.
 * Run: node tests/WS-FND-728-r2-creek-bay-preview.test.ts
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseFluid, CHUNK_SIZE, Elevation, unpackTile } from '../shared/types/tile.ts';
import { canEnter, isSolidObj } from '../shared/world/passable.ts';
import {
  createR2CreekBayPreview, type R2CreekBayPreviewOptions, type R2CreekBayPreviewSeat,
} from '../server/src/sim/r2_creek_bay_preview.ts';

const options: R2CreekBayPreviewOptions = {
  mode: 'in-process-preview',
  backend: 'memory',
  contentKey: 'storybook-r2-preview@1',
  mapVersion: 'creek-bay-graybox@1',
  worldSaveId: 'creek-bay-preview-a',
  saveEpoch: 'epoch-1',
  authorizedActors: ['alder', 'birch'],
};
type Preview = ReturnType<typeof createR2CreekBayPreview>;

function rejectOptions(overrides: object, text: string): void {
  let caught: unknown;
  try { createR2CreekBayPreview({ ...options, ...overrides }); }
  catch (error) { caught = error; }
  ok(caught instanceof Error && caught.message.includes(text), 'Invalid preview setup must fail before use: ' + text);
}
function view(preview: Preview, seat: R2CreekBayPreviewSeat) {
  const value = preview.view(seat);
  if (value.status !== 'view') throw new Error('Expected scoped view');
  return value;
}
function tiles(preview: Preview, seat: R2CreekBayPreviewSeat) {
  const value = preview.terrain(seat);
  if (value.status !== 'terrain') throw new Error('Expected scoped terrain');
  return value;
}
function cell(data: ReturnType<typeof tiles>, x: number, y: number) {
  const chunk = data.chunks.find(c => c.cx === Math.floor(x / CHUNK_SIZE) && c.cy === Math.floor(y / CHUNK_SIZE));
  const field = chunk?.tiles[(y % CHUNK_SIZE) * CHUNK_SIZE + (x % CHUNK_SIZE)];
  if (field === undefined) throw new Error('Missing authoritative terrain at ' + x + ',' + y);
  return unpackTile(field);
}
function quarterSteps(preview: Preview, seat: R2CreekBayPreviewSeat, n: number, dx: number, dy: number): void {
  for (let i = 0; i < n; i += 1) {
    eq(preview.move(seat, dx, dy).status, 'moved', 'Authoritative road should accept step ' + i);
  }
}

test('FND728-1 neither legacy names, alternate storage, unknown manifests nor missing identity fall back', () => {
  rejectOptions({ mode: 'play' }, 'explicitly opted-in');
  rejectOptions({ backend: 'sqlite' }, 'explicitly opted-in');
  rejectOptions({ dbPath: './legacy-world.db' }, 'explicitly opted-in');
  rejectOptions({ contentKey: 'overworld' }, 'Unknown Creek Bay manifest');
  rejectOptions({ mapVersion: 'historical-v2' }, 'incompatible preview map');
  rejectOptions({ saveEpoch: '' }, 'Missing preview save identity');
  rejectOptions({ authorizedActors: ['alder', 'alder'] }, 'distinct');
  rejectOptions({ authorizedActors: [] }, 'pre-authorized');
});

test('FND728-2 exact authored extent and physical tiles, blocked padding and unopened feature cells', () => {
  const p = createR2CreekBayPreview(options);
  const seat = p.seats[0]!.seat;
  const t = tiles(p, seat);
  eq([t.width, t.height, t.engineSize, t.chunks.length], [96, 72, 96, 36]);
  eq(view(p, seat).position, { x: 6.5, y: 34.5, z: 0 });
  eq(view(p, p.seats[1]!.seat).position, { x: 7.5, y: 34.5, z: 0 });
  for (const [x, y] of [[6, 34], [24, 32], [28, 16], [56, 21], [87, 55], [88, 12]]) {
    const c = cell(t, x!, y!);
    eq([c.elev, c.base, c.floor, c.obj], [Elevation.GROUND, BaseFluid.GRASS, 2, 0]);
  }
  const board = cell(t, 26, 15);
  eq(board.obj, 516);
  ok(isSolidObj(board.obj), 'Only the off-corridor board occupies solid ground');
  for (const [x, y] of [[44, 32], [80, 31], [40, 72], [94, 95]] as const) {
    ok(isSolidObj(cell(t, x, y).obj), 'Optional corridor/boss/padding must not silently open');
  }
  // S1 also crosses a low reference pool. It must stay unpaved and
  // impassable from land, not become a solid block that hides the water.
  for (const [x, y] of [[50, 32], [54, 6]] as const) {
    const wet = cell(t, x, y);
    eq([wet.elev, wet.base, wet.floor, wet.obj], [Elevation.DEEP, BaseFluid.SHALLOW_WATER, 0, 0]);
    eq(canEnter(cell(t, 24, 32), wet, 0), false);
  }
  ok(p.roomId.startsWith('["r2-in-process-preview",'));
});

test('FND728-3 chunks and views are copies, not live world or another actor’s state', () => {
  const p = createR2CreekBayPreview(options);
  const [a, b] = p.seats;
  const av = view(p, a!.seat);
  const bv = view(p, b!.seat);
  eq([av.actorId, bv.actorId], ['alder', 'birch']);
  ok(!Object.hasOwn(av, 'players') && !Object.hasOwn(av, 'requests') && !Object.hasOwn(av, 'seats'));
  eq(av.personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
  eq(bv.personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
  eq(av.available, { waterCompletion: false, economy: false, claim: false });
  eq(bv.guide, { status: 'on-ramp', contactRoleId: 'workshop-guide', contactAnchorId: 'workshop' });
  const first = tiles(p, a!.seat);
  first.chunks.forEach(c => c.tiles.fill(0));
  eq(cell(tiles(p, a!.seat), 26, 15).obj, 516, 'Returned bytes must not mutate the engine');
  eq(p.move(a!.seat, 0.25, 0).status, 'moved');
  eq(view(p, b!.seat).position, { x: 7.5, y: 34.5, z: 0 }, 'Peer position does not change');
});

test('FND728-4 fake or different saved-generation seats do not confer world or view authority', () => {
  const p = createR2CreekBayPreview(options);
  const second = createR2CreekBayPreview({ ...options, saveEpoch: 'epoch-2' });
  const p2 = second.seats[0]!.seat;
  const fake = {} as R2CreekBayPreviewSeat;
  for (const foreign of [p2, fake]) {
    const wanted = { status: 'denied', reason: 'FOREIGN_SEAT' } as const;
    eq(p.move(foreign, 0.25, 0), wanted);
    eq(p.view(foreign), wanted);
    eq(p.terrain(foreign), wanted);
    eq(p.contact(foreign, { kind: 'role', id: 'workshop-guide' }), wanted);
  }
  ok(p.roomId !== second.roomId);
  eq(view(p, p.seats[0]!.seat).position, { x: 6.5, y: 34.5, z: 0 });
  eq(p.move(p.seats[0]!.seat, 10, 0), { status: 'denied', reason: 'INVALID_PROBE' });
});

test('FND728-5 physical collision stops a real body at the uncarved edge', () => {
  const p = createR2CreekBayPreview(options);
  const seat = p.seats[0]!.seat;
  quarterSteps(p, seat, 6, 0, 0.25);
  let blocked = false;
  for (let i = 0; i < 10; i += 1) {
    const result = p.move(seat, 0, 0.25);
    if (result.status === 'blocked') { blocked = true; break; }
  }
  ok(blocked, 'Authoritative engine collision must not move through the protected bank');
  const final = view(p, seat).position;
  eq(final.x, 6.5);
  ok(final.y > 36.25 && final.y < 37, 'Moved within the approach, could not step into the wall');
});

test('FND728-6 real road reaches a real public board, with no person or quest mutation fabricated', () => {
  const p = createR2CreekBayPreview(options);
  const seat = p.seats[0]!.seat;
  const before = p.contact(seat, { kind: 'role', id: 'workshop-guide' });
  if (before.status !== 'located') throw new Error('Expected the real public board to be located');
  eq(before, {
    status: 'located', contact: { kind: 'public-board', roleId: 'workshop-guide', boardId: 'workshop-board', reason: 'vacant' },
    anchorId: 'workshop', position: { x: 26.5, y: 15.5 }, nearby: false,
  });
  // West entry -> stone bridge -> north leg -> workshop. No relocation.
  quarterSteps(p, seat, 72, 0.25, 0);
  quarterSteps(p, seat, 56, 0, -0.25);
  quarterSteps(p, seat, 16, 0.25, 0);
  quarterSteps(p, seat, 16, 0, -0.25);
  eq(view(p, seat).position, { x: 28.5, y: 16.5, z: 0 });
  eq(p.contact(seat, { kind: 'role', id: 'workshop-guide' }), { ...before, nearby: true });
  eq(p.contact(seat, { kind: 'person', id: 'npc_carpenter' }),
    { status: 'unavailable', reason: 'unknown-target' }, 'No legacy NPC projection');
  eq(view(p, seat).public.publicRev, 0);
  eq(view(p, seat).public.minimumSupply, false);
  eq(view(p, seat).personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
  eq(view(p, p.seats[1]!.seat).guide.status, 'on-ramp');
});

report('WS-FND-728');

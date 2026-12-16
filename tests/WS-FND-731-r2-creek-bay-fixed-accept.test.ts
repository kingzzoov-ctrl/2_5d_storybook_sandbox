/** WS-FND-731: in-process, seat-scoped bulletin consent. No water, quests on
 * the network, persistent storage, simulated reward, or player experience.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { type R2Ch01Route } from '../server/src/quests/r2_ch01_progress.ts';
import { R2_FIXED_CREEK_BAY_ID } from '../server/src/quests/r2_fixed_quest.ts';
import {
  createR2CreekBayPreview, type R2CreekBayPreviewOptions, type R2CreekBayPreviewSeat,
} from '../server/src/sim/r2_creek_bay_preview.ts';

const options: R2CreekBayPreviewOptions = {
  mode: 'in-process-preview', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  mapVersion: 'creek-bay-graybox@1', worldSaveId: 'creek-bay-private-preview', saveEpoch: 'epoch-1',
  authorizedActors: ['alder', 'birch'],
};
type Preview = ReturnType<typeof createR2CreekBayPreview>;
const available = { status: 'available', questId: R2_FIXED_CREEK_BAY_ID } as const;
const accepted = (route: R2Ch01Route) => ({ status: 'accepted', questId: R2_FIXED_CREEK_BAY_ID, route } as const);
const guide = { kind: 'role', id: 'workshop-guide' } as const;

function view(preview: Preview, seat: R2CreekBayPreviewSeat) {
  const value = preview.view(seat);
  if (value.status !== 'view') throw new Error('Expected this preview\'s seat view');
  return value;
}

function walk(preview: Preview, seat: R2CreekBayPreviewSeat, n: number, dx: number, dy: number) {
  for (let i = 0; i < n; i += 1) eq(preview.move(seat, dx, dy).status, 'moved', 'Authentic road step ' + i);
}

function reachBoard(preview: Preview, seat: R2CreekBayPreviewSeat) {
  // The actual entry -> stone bridge -> north road -> workshop apron, no teleport.
  const { position } = view(preview, seat);
  walk(preview, seat, (24.5 - position.x) * 4, 0.25, 0);
  walk(preview, seat, 56, 0, -0.25);
  walk(preview, seat, 16, 0.25, 0);
  walk(preview, seat, 16, 0, -0.25);
  eq(view(preview, seat).position, { x: 28.5, y: 16.5, z: 0 });
  const board = preview.contact(seat, guide);
  ok(board.status === 'located' && board.nearby && board.contact.boardId === 'workshop-board');
}

test('FND731-1 an authorized seat can consent only at the real workshop bulletin', () => {
  const p = createR2CreekBayPreview(options);
  const a = p.seats[0]!.seat;
  const initial = view(p, a);
  eq(initial.fixedQuest, available);
  eq(p.acceptFixedCh01(a, 'repair'), { status: 'denied', reason: 'FIXED_BOARD_OUT_OF_REACH' });
  eq(view(p, a).fixedQuest, available);
  reachBoard(p, a);
  eq(view(p, a).fixedQuest, available, 'arrival and read-only contact do not auto-accept');
  const before = view(p, a);
  eq(p.acceptFixedCh01(a, 'repair'), { status: 'accepted', fixedQuest: accepted('repair') });
  const after = view(p, a);
  eq(after.fixedQuest, accepted('repair'));
  eq(after.position, before.position);
  eq(after.public, initial.public);
  eq(after.public.publicRev, 0);
  eq(after.personal, { preparedRoutes: [], contributedRoutes: [], witnessedMinimum: false });
  eq(after.available, { waterCompletion: false, economy: false, claim: false });
  eq(after.guide, before.guide, 'preview consent is not a narrative observation');
});

test('FND731-2 a later-reading second seat keeps its offer and chooses its own route', () => {
  const p = createR2CreekBayPreview(options);
  const [a, b] = p.seats.map(r => r.seat);
  reachBoard(p, a!);
  eq(p.acceptFixedCh01(a!, 'repair').status, 'accepted');
  const bBefore = view(p, b!);
  eq(bBefore.fixedQuest, available, 'other actor has not taken this fixed offer');
  reachBoard(p, b!);
  eq(p.acceptFixedCh01(b!, 'courier'), { status: 'accepted', fixedQuest: accepted('courier') });
  eq(p.acceptFixedCh01(a!, 'repair'), { status: 'unchanged', fixedQuest: accepted('repair') });
  eq(p.acceptFixedCh01(a!, 'ecology'), { status: 'unchanged', fixedQuest: accepted('repair') });
  eq(view(p, b!).fixedQuest, accepted('courier'));
  eq(view(p, b!).public, bBefore.public);
  eq(view(p, b!).personal, bBefore.personal);
  walk(p, a!, 8, 0, 0.25);
  eq(p.acceptFixedCh01(a!, 'ecology'), { status: 'denied', reason: 'FIXED_BOARD_OUT_OF_REACH' });
  eq(view(p, a!).fixedQuest, accepted('repair'), 'private read still works off site');
});

test('FND731-3 forged, other-instance and other-epoch handles cannot read or opt in', () => {
  const p = createR2CreekBayPreview(options);
  const a = p.seats[0]!.seat;
  const same = createR2CreekBayPreview(options);
  const differentEpoch = createR2CreekBayPreview({ ...options, saveEpoch: 'epoch-2' });
  reachBoard(p, a);
  reachBoard(same, same.seats[0]!.seat);
  reachBoard(differentEpoch, differentEpoch.seats[0]!.seat);
  for (const foreign of [{ ...a }, {} as R2CreekBayPreviewSeat, same.seats[0]!.seat, differentEpoch.seats[0]!.seat]) {
    const denied = { status: 'denied', reason: 'FOREIGN_SEAT' } as const;
    eq(p.view(foreign), denied);
    eq(p.acceptFixedCh01(foreign, 'repair'), denied);
  }
  eq(p.acceptFixedCh01(a, 'not-a-route' as R2Ch01Route), { status: 'denied', reason: 'INVALID_ROUTE' });
  eq(view(p, a).fixedQuest, available);
  eq(view(same, same.seats[0]!.seat).fixedQuest, available);
  eq(p.acceptFixedCh01(a, 'ecology'), { status: 'accepted', fixedQuest: accepted('ecology') });
});

test('FND731-4 consent/projection are small copies and a fresh preview keeps no entry', () => {
  const p = createR2CreekBayPreview(options);
  const a = p.seats[0]!.seat;
  reachBoard(p, a);
  const result = p.acceptFixedCh01(a, 'courier');
  if (result.status === 'denied') throw new Error('Expected preview consent');
  eq(Object.keys(result).sort(), ['fixedQuest', 'status']);
  eq(Object.keys(result.fixedQuest).sort(), ['questId', 'route', 'status']);
  Reflect.set(result.fixedQuest, 'route', 'repair');
  const first = view(p, a);
  eq(first.fixedQuest, accepted('courier'));
  ok(!Object.hasOwn(first, 'players') && !Object.hasOwn(first, 'receipts') && !Object.hasOwn(first, 'seats'));
  Reflect.set(first.fixedQuest, 'route', 'ecology');
  eq(view(p, a).fixedQuest, accepted('courier'), 'no leaked state references');

  const fresh = createR2CreekBayPreview(options);
  eq(view(fresh, fresh.seats[0]!.seat).fixedQuest, available, 'a new memory instance does not pull an old ledger');
  eq(fresh.view(a), { status: 'denied', reason: 'FOREIGN_SEAT' });
  eq(view(p, a).fixedQuest, accepted('courier'));
});

report('WS-FND-731');

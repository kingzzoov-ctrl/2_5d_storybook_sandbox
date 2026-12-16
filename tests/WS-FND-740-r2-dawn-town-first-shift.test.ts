import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createDawnTownPreview, type DawnTownPreviewOptions, type DawnTownSeat } from '../server/src/sim/r2_dawn_town_preview.ts';
import { buildDawnTownScene, DAWN_TOWN_CONTENT, DAWN_TOWN_NODES, DAWN_TOWN_ROADS, DAWN_TOWN_SITES, DAWN_TOWN_VERSION, type DawnTownCell } from '../server/src/world/chapters/dawn_town_scene.ts';

const scope: DawnTownPreviewOptions = {
  mode: 'in-process-dawn-town', backend: 'memory', contentKey: DAWN_TOWN_CONTENT, mapVersion: DAWN_TOWN_VERSION,
  worldSaveId: 'dawn-proof', saveEpoch: 'test-epoch', authorizedActors: ['linden', 'reed'],
};
type Preview = ReturnType<typeof createDawnTownPreview>;
const n = DAWN_TOWN_NODES;
const denied = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
function go(p: Preview, seat: DawnTownSeat, ...cells: DawnTownCell[]) {
  const state = p.view(seat);
  if (state.status !== 'view' || !state.position) throw new Error('Missing local body');
  let { x, y } = state.position;
  for (const [cx, cy] of cells) {
    const xx = cx + 0.5, yy = cy + 0.5;
    // Walk orthogonally in quarter steps on the designed route, not a teleport.
    for (const axis of ['x', 'y'] as const) {
      let remaining = 144;
      while ((axis === 'x' ? x : y) !== (axis === 'x' ? xx : yy)) {
        if (remaining-- <= 0) throw new Error('Move never reached its physical landmark');
        const dx = axis === 'x' ? Math.sign(xx - x) * Math.min(0.25, Math.abs(xx - x)) : 0;
        const dy = axis === 'y' ? Math.sign(yy - y) * Math.min(0.25, Math.abs(yy - y)) : 0;
        const next = p.move(seat, dx, dy);
        if (next.status !== 'moved' || !next.position) throw new Error('Authored walk blocked at ' + x + ',' + y);
        x = next.position.x;
        y = next.position.y;
      }
    }
  }
}
function fresh() {
  const p = createDawnTownPreview(scope);
  return { p, a: p.seats[0]!.seat, b: p.seats[1]!.seat };
}
function brief(p: Preview, actor: DawnTownSeat, route: 'workshop' | 'postal') {
  go(p, actor, n.fountain, [9, 11]);
  eq(p.readEmptyFountain(actor), { status: 'observed-empty-fountain' });
  go(p, actor, n.fountain);
  eq(p.chooseFirstShift(actor, route), { status: 'chosen', route });
}
function checkout(p: Preview, seat: DawnTownSeat) {
  const r = p.takeShift(seat);
  if (r.status !== 'checked-out') throw new Error('No checked-out shift: ' + JSON.stringify(r));
  return r.shift;
}
function signed(p: Preview, seat: DawnTownSeat) {
  const value = p.signPersonalBookmark(seat);
  if (value.status !== 'personal-bookmark') throw new Error('No signed bookmark: ' + JSON.stringify(value));
  return value.bookmark;
}

test('FND740-1 named public deck, actual landmarks and both routes with blocked private ground', () => {
  const scene = buildDawnTownScene();
  eq([scene.width, scene.height, scene.engineSize, scene.entry], [32, 24, 32, [4, 12]]);
  eq(Object.values(DAWN_TOWN_SITES).map(s => scene.tiles[s.at[1] * 32 + s.at[0]]!.obj),
    [528, 516, 502, 516, 516, 522, 516]);
  const { p, a } = fresh();
  for (let i = 0; i < 12; i++) p.move(a, 0, -0.25);
  const left = p.view(a);
  ok(left.status === 'view' && left.position !== null && left.position.y > 9,
    'Private/outside terrain blocks actual WorldSim movement');
  go(p, a, n.gate, ...DAWN_TOWN_ROADS.gate, ...DAWN_TOWN_ROADS.workshop);
  go(p, a, ...DAWN_TOWN_ROADS.express, ...DAWN_TOWN_ROADS.outer);
  go(p, a, ...[...DAWN_TOWN_ROADS.outer].reverse(), n.gate);
  const returned = p.view(a);
  ok(returned.status === 'view' && returned.position?.x === 4.5 && returned.position.y === 12.5);
  eq(p.move(a, 10, 0), denied('invalid-probe'));
  eq(p.move(a, NaN, 0), denied('invalid-probe'));
});

test('FND740-2 workshop proof requires locally checking out and operating the practice jig, not crafting', () => {
  const { p, a, b } = fresh();
  eq(p.readEmptyFountain(a), denied('out-of-reach'));
  eq(p.chooseFirstShift(a, 'workshop'), denied('wrong-stage'));
  eq(p.signPersonalBookmark(a), denied('wrong-stage'));
  brief(p, a, 'workshop');
  eq(p.takeShift(a), denied('out-of-reach'));
  go(p, a, n.workshop);
  const loan = checkout(p, a);
  ok(checkout(p, a) === loan, 'same active checkout, no second tool/consumption');
  eq(p.operateWorkshopLever(a, {...loan}, 'set-stop'), denied('stale-shift'));
  eq(p.finishShift(a, loan), denied('wrong-stage'));
  eq(p.operateWorkshopLever(a, loan, 'press'), denied('wrong-stage'));
  eq(p.operateWorkshopLever(a, loan, 'set-stop'), { status: 'practice-jig', position: 'stop-set' });
  go(p, a, [10, 9]);
  eq(p.operateWorkshopLever(a, loan, 'press'), denied('out-of-reach'));
  go(p, a, n.workshop);
  eq(p.operateWorkshopLever(a, loan, 'press'), { status: 'practice-jig', position: 'pressed' });
  eq(p.finishShift(a, loan), { status: 'first-shift-complete', route: 'workshop' });
  eq(p.finishShift(a, loan), denied('stale-shift'));
  eq(p.signPersonalBookmark(a), denied('wrong-stage'));
  const view = p.view(b);
  ok(view.status === 'view' && view.firstShift === null && view.route === null && !view.sawBucket);
  ok(view.status === 'view' && view.publicDesk === 'posted-notice');
  for (const privateGrant of ['inventory', 'items', 'publicRev', 'authorized', 'unlock', 'npc']) ok(!Object.hasOwn(p, privateGrant));
});

test('FND740-3 authentic postal path then lamp and return signing; a second actor cannot inherit or copy', () => {
  const { p, a, b } = fresh();
  brief(p, a, 'postal');
  go(p, a, ...DAWN_TOWN_ROADS.workshop);
  const letter = checkout(p, a);
  eq(p.finishShift(a, letter), denied('out-of-reach'), 'source desk and relay are different physical sites');
  eq(p.operateWorkshopLever(a, letter, 'set-stop'), denied('wrong-route'));
  go(p, a, n.lamp, n.outer);
  eq(p.finishShift(b, letter), denied('stale-shift'));
  eq(p.finishShift(a, {...letter}), denied('stale-shift'));
  eq(p.finishShift(a, letter), { status: 'first-shift-complete', route: 'postal' });
  eq(p.verifyReturnLamp(a), denied('out-of-reach'));
  go(p, a, n.lamp);
  eq(p.verifyReturnLamp(a), { status: 'observed-return-lamp' });
  eq(p.signPersonalBookmark(a), denied('out-of-reach'), 'lamp visit itself does not sign a bookmark');
  go(p, a, ...[...DAWN_TOWN_ROADS.outer].reverse(), n.gate);
  const bookmark = signed(p, a);
  ok(signed(p, a) === bookmark);
  eq(p.readPersonalBookmark(a, bookmark), { status: 'personal-bookmark', bookmark });
  eq(p.readPersonalBookmark(b, bookmark), denied('wrong-stage'));
  eq(p.readPersonalBookmark(a, {...bookmark}), denied('wrong-stage'));
  eq(createDawnTownPreview(scope).readPersonalBookmark(a, bookmark), denied('foreign-seat'));
  eq(createDawnTownPreview({...scope, saveEpoch: 'next-epoch'}).readPersonalBookmark(a, bookmark), denied('foreign-seat'));
});

test('FND740-4 returning an unused sealed packet invalidates that hold; no public or legacy mode', () => {
  for (const bad of [{ backend: 'sqlite' }, { dbPath: 'not-used' }, { mapVersion: 'creek-bay-graybox@1' },
    { authorizedActors: ['same', 'same'] }, { worldSaveId: '' }]) {
    let failed = false;
    try { createDawnTownPreview({...scope, ...bad} as DawnTownPreviewOptions); } catch { failed = true; }
    ok(failed, 'incompatible scope must fail before constructing a preview');
  }
  const { p, a } = fresh();
  brief(p, a, 'postal');
  go(p, a, ...DAWN_TOWN_ROADS.workshop);
  const first = checkout(p, a);
  eq(p.returnUncheckedShift(a, first), { status: 'returned-unconsumed' });
  go(p, a, ...DAWN_TOWN_ROADS.express);
  brief(p, a, 'postal');
  go(p, a, ...DAWN_TOWN_ROADS.workshop);
  const second = checkout(p, a);
  ok(first !== second);
  go(p, a, n.lamp, n.outer);
  eq(p.finishShift(a, first), denied('stale-shift'));
  eq(p.finishShift(a, second), { status: 'first-shift-complete', route: 'postal' });
});

test('FND740-5 two seats can finish different shifts without advancing each other', () => {
  const { p, a, b } = fresh();
  brief(p, a, 'workshop');
  brief(p, b, 'postal');
  go(p, a, n.workshop);
  go(p, b, ...DAWN_TOWN_ROADS.workshop);
  const loan = checkout(p, a), letter = checkout(p, b);
  eq(p.operateWorkshopLever(a, loan, 'set-stop'), { status: 'practice-jig', position: 'stop-set' });
  eq(p.operateWorkshopLever(a, loan, 'press'), { status: 'practice-jig', position: 'pressed' });
  eq(p.finishShift(a, loan), { status: 'first-shift-complete', route: 'workshop' });
  const pending = p.view(b);
  ok(pending.status === 'view' && pending.firstShift === null && !pending.bookmarkSigned);
  go(p, b, n.lamp, n.outer);
  eq(p.finishShift(b, letter), { status: 'first-shift-complete', route: 'postal' });
  go(p, a, n.post, n.lamp);
  go(p, b, n.lamp);
  eq(p.verifyReturnLamp(a), { status: 'observed-return-lamp' });
  eq(p.verifyReturnLamp(b), { status: 'observed-return-lamp' });
  for (const seat of [a, b]) go(p, seat, ...[...DAWN_TOWN_ROADS.outer].reverse(), n.gate);
  const aMark = signed(p, a), bMark = signed(p, b);
  ok(aMark !== bMark);
  eq(p.readPersonalBookmark(b, aMark), denied('wrong-stage'));
});

report('WS-FND-740');

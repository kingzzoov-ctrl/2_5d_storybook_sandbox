import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { installDawnCouncilPreview, type DawnCouncilPreviewOptions } from '../server/src/sim/r2_dawn_council_preview.ts';

const opts: DawnCouncilPreviewOptions = {
  mode: 'in-process-r2-dawn-council@1', contentKey: 'storybook-r2-preview@1',
  mapVersion: 'dawn-town-first-shift@1', scenario: 'authored-corridor',
  worldSaveId: 'council-782', saveEpoch: 'rehearsal-1', authorizedActors: ['reed', 'birch'],
};
type Port = ReturnType<typeof installDawnCouncilPreview>['seats'][number]['port'];
type Cell = readonly [number, number];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
function fresh(scenario = opts.scenario) {
  const host = installDawnCouncilPreview({ ...opts, scenario });
  const [a, b] = host.seats;
  return { host, a: a.port, b: b.port };
}
function to(actor: Port, ...points: Cell[]) {
  for (const [cx, cy] of points) {
    for (let i = 0; i < 150; i++) {
      const p = actor.view().position;
      if (!p) throw new Error('Missing actual player body');
      const ax = cx + .5 - p.x, ay = cy + .5 - p.y;
      if (ax === 0 && ay === 0) break;
      const x = Math.sign(ax) * Math.min(.25, Math.abs(ax)), y = x ? 0 : Math.sign(ay) * Math.min(.25, Math.abs(ay));
      if (actor.move(x, y).status !== 'moved') throw new Error('Actual council road obstructed');
    }
    eq(actor.view().position, { x: cx + .5, y: cy + .5, z: 0 });
  }
}
function offer(actor: Port, target: 'role' | 'person' = 'role') {
  const r = actor.contact(target);
  if (r.status !== 'contact-ready') throw new Error('No authoritative contact: ' + JSON.stringify(r));
  return r;
}
function speech(actor: Port, target: 'role' | 'person' = 'role') {
  const r = actor.talk(offer(actor, target).token);
  if (r.status !== 'guidance') throw new Error('No authored guidance');
  return r;
}

test('FND782-1 real WorldSim frames bring the author to duty, not a planned location, then along the authored patrol', () => {
  const { host, a, b } = fresh();
  const zero = { x: 4.5, y: 12.5, z: 0 };
  eq(a.view().civic.position, zero);
  eq(a.view().civic.frame, 0);
  eq(a.view().civic.onDuty, false);
  eq(a.contact('person'), deny('person-unavailable'));
  eq(speech(a).source, 'public-board');
  eq(host.advance(3), 3);
  eq(a.view().civic.position, zero);
  host.advance(1);
  eq(a.view().civic.position, { x: 4.75, y: 12.5, z: 0 });
  to(a, [10, 12]);
  eq(a.contact('person'), deny('person-unavailable'));
  host.advance(92);
  const post = { x: 10.5, y: 12.5, z: 0 };
  eq(a.view().civic.position, post);
  eq(a.view().civic.onDuty, true);
  eq(a.view().civic, b.view().civic);
  eq(speech(a, 'person').source, 'npc');
  eq(b.contact('role'), deny('out-of-reach'));
  host.advance(68); // day past the morning boundary, first actual leg to the outer lane
  eq(a.view().civic.phase, 'patrol');
  eq(a.view().civic.position, { x: 10.5, y: 13, z: 0 });
  eq(a.contact('person'), deny('person-unavailable'));
  host.advance(156);
  eq(a.view().civic.position, { x: 16.5, y: 16.5, z: 0 });
});

test('FND782-2 shared schedule but independent positively proven suggestions, no caller actor or proof transfer', () => {
  const { host, a, b } = fresh();
  to(a, [10, 12]); to(b, [4, 12], [10, 12]);
  host.advance(96);
  const initial = speech(a);
  eq(initial.source, 'npc'); eq(initial.next, 'inspect-bucket');
  eq(a.inspectBucket(), deny('out-of-reach')); // position near NPC is not the position near the bucket.
  to(a, [9, 11]);
  eq(a.inspectBucket(), { status: 'seen-own-empty-bucket' });
  const yours = offer(a);
  eq(b.talk(yours.token), deny('stale-contact'));
  eq(a.talk({ ...yours.token }), deny('stale-contact'));
  const progressed = a.talk(yours.token);
  ok(progressed.status === 'guidance' && progressed.source === 'npc' && progressed.next === 'read-return-board');
  eq(a.talk(yours.token), deny('stale-contact'));
  eq(speech(b).next, 'inspect-bucket');
  eq(b.view().private, { sawBucket: false, readBoard: false });
  eq(a.view().civic, b.view().civic);

  to(a, [10, 12], [4, 12]);
  eq(a.inspectReturnBoard(), { status: 'read-own-return-board' });
  host.advance(64);
  const sign = speech(a);
  eq(sign.source, 'public-board'); eq(sign.next, 'ready-to-plan');
  eq(a.contact('person'), deny('person-unavailable'));
  to(b, [4, 12]);
  const later = speech(b);
  eq(later.source, 'public-board'); eq(later.next, 'inspect-bucket');
  for (const k of ['quest', 'itemId', 'grant', 'reward', 'actorId']) ok(!(k in sign) && !(k in a));
});

test('FND782-3 hears only current physically reachable offer and repeated talks cannot extend or stop the shared shift', () => {
  const { host, a, b } = fresh();
  to(a, [10, 12]); to(b, [10, 12]);
  host.advance(96);
  const t = offer(a);
  host.advance(1);
  eq(a.talk(t.token), deny('stale-contact'));
  const leave = offer(a);
  to(a, [6, 12]);
  eq(a.talk(leave.token), deny('stale-contact'));
  eq(a.move(8, 0), deny('invalid-probe'));
  to(a, [10, 12]);
  eq(speech(a).source, 'npc');
  const initialHold = a.view().civic.holdUntil;
  ok(initialHold > a.view().civic.frame);
  for (let i = 0; i < 62; i++) {
    speech(i % 2 ? a : b);
    host.advance(1);
    eq(a.view().civic.holdUntil, initialHold);
  }
  eq(a.view().civic.frame, 159);
  const atClose = offer(a);
  host.advance(1);
  eq(a.view().civic.phase, 'patrol');
  eq(a.talk(atClose.token), deny('stale-contact'));
  eq(b.contact('person'), deny('person-unavailable'));
  ok(a.view().civic.position.y > 12.5);
});

test('FND782-4 an actual blocked collision route never claims the resident arrived; authored board remains distinct', () => {
  const { host, a } = fresh('rehearsal-roadblock');
  // Actual player movement also cannot walk straight through the same obstacle.
  for (let i = 0; i < 14; i++) a.move(.25, 0);
  const p = a.view().position;
  ok(p && p.x < 7);
  host.advance(120);
  const now = a.view().civic;
  ok(now.blocked && !now.onDuty && now.position.x < 7);
  eq(a.contact('person'), deny('person-unavailable'));
  to(a, [4, 12]);
  eq(speech(a).source, 'public-board');
  eq(a.inspectReturnBoard(), { status: 'read-own-return-board' });
  eq(speech(a).next, 'inspect-bucket');
});

test('FND782-5 installation is strictly in process and deterministically replays without default/provider or fabricated initial private facts', () => {
  for (const patch of [
    { mode: 'default' }, { scenario: 'network' }, { mapVersion: 'old' }, { worldSaveId: '\0' },
    { authorizedActors: ['reed', 'reed'] }, { seedPrivate: true }, { provider: 'remote' },
  ]) {
    let threw = false;
    try { installDawnCouncilPreview({ ...opts, ...patch } as DawnCouncilPreviewOptions); }
    catch { threw = true; }
    ok(threw, 'Trusted installer accepted unsupported options');
  }
  const x = fresh(), y = fresh();
  for (const n of [96, 64, 160, 240, 160, 96]) {
    x.host.advance(n); y.host.advance(n);
    eq(x.a.view().civic, y.a.view().civic);
  }
  eq(x.a.view().private, { sawBucket: false, readBoard: false });
  ok(x.a.view().civic.onDuty);
});

report('WS-FND-782');

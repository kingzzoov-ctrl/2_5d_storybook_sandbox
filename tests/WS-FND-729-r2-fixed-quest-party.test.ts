/**
 * WS-FND-729: fixed quest acceptance/party isolation. These are trusted
 * fact fixtures, not live capture, real auth, stored receipts or payouts.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createR2Ch01State, decideR2Ch01, type R2Ch01Command, type R2Ch01Fact,
} from '../server/src/quests/r2_ch01_progress.ts';
import {
  captureR2FixedCompletion, createR2FixedState, decideR2FixedQuest, R2_FIXED_CREEK_BAY_ID, r2FixedRewardReadiness,
  type R2FixedAction, type R2FixedAuthority, type R2FixedCompletionDraft,
  type R2FixedParticipation, type R2FixedPartySnapshot,
  type R2FixedProof, type R2FixedRequest,
} from '../server/src/quests/r2_fixed_quest.ts';

const scope = { worldSaveId: 'creek', saveEpoch: 'epoch-1', mapVersion: 'map-1' } as const;
const maps = [scope.mapVersion, 'map-2'];
const target = { source: 'fixed', id: R2_FIXED_CREEK_BAY_ID } as const;
const repair = { kind: 'prepare', route: 'repair' } as const;
const courier = { kind: 'prepare', route: 'courier' } as const;
const join = { kind: 'party', partyId: 'river-crew', expectedPartyRev: 0 } as const;
const leave = { kind: 'party', partyId: null, expectedPartyRev: 1 } as const;

function fixture() {
  let state = createR2FixedState(scope);
  let chapter = createR2Ch01State(scope);
  let exposedMap: string = scope.mapVersion;
  let publicWrites = 0;
  let n = 0;
  function submit(
    actorId: string, action: R2FixedAction,
    options: {
      request?: Partial<R2FixedRequest>;
      authority?: Partial<R2FixedAuthority>;
      proof?: Partial<R2FixedProof>;
    } = {},
  ) {
    const request = {
      scope: { ...scope, mapVersion: exposedMap }, quest: target, requestId: 'click-' + (++n),
      action, ...options.request,
    };
    const proof = {
      id: 'fact-' + n, scope: request.scope, actorId, requestId: request.requestId,
      fixedQuestId: target.id, action, ...options.proof,
    };
    const result = decideR2FixedQuest(state, request, {
      actorId, authorized: true, chapter, compatibleMaps: maps, proof, ...options.authority,
    });
    state = result.state;
    return result;
  }
  function applyChapter(actorId: string, command: R2Ch01Command, verified: R2Ch01Fact) {
    const r = decideR2Ch01(chapter, {
      scope: { ...scope, mapVersion: exposedMap }, requestId: 'chapter-' + (++n), command,
    }, { save: scope, actorId, authorized: true, compatibleMapVersions: maps, verified });
    chapter = r.state;
    publicWrites += r.intents.filter((i) => i.kind === 'public-transition').length;
    return r;
  }
  function restore(actorId: string) {
    eq(applyChapter(actorId, { kind: 'minimum-supply', route: 'repair', expectedPublicRev: 0 },
      { kind: 'minimum-supply', route: 'repair' }).status, 'committed');
  }
  function observeAndRequestReward(actorId: string) {
    const p = state.players.get(actorId);
    if (!p || r2FixedRewardReadiness(state, chapter, actorId) !== 'eligible') {
      throw new Error('Fixture can forward only an eligible actor with their own checkpoints');
    }
    // Simulate receipt of the checked personal facts. Only 724 can make the award intent.
    const prepare = { kind: 'prepare', route: p.route } as const;
    const contribute = { kind: 'contribute', route: p.route } as const;
    const witness = { kind: 'witness' } as const;
    for (const fact of [prepare, contribute, witness]) {
      eq(applyChapter(actorId, fact, fact).status, 'committed');
    }
    const request = { kind: 'claim-first-reward' } as const;
    return applyChapter(actorId, request, request);
  }
  return { submit, restore, observeAndRequestReward, applyChapter,
    version(v: string) { exposedMap = v; },
    restoreImages() { state = structuredClone(state); chapter = structuredClone(chapter); },
    get fixed() { return state; }, get chapter() { return chapter; }, get publicWrites() { return publicWrites; } };
}

const accept = (route: 'repair' | 'courier') => ({ kind: 'accept', route } as const);
const work = (route: 'repair' | 'courier', mode: 'equivalent' | 'original') => ({ kind: 'work', route, mode } as const);
const witness = { kind: 'witness' } as const;
const actor = (actorId: string, active = true, eligible = true) => ({ actorId, active, eligible });
const party = (membershipRev: number, members: R2FixedPartySnapshot['members']): R2FixedPartySnapshot =>
  ({ save: scope, fixedQuestId: target.id, partyId: join.partyId, membershipRev, members });
const teamAction = (membershipRev: number, eventId: string) =>
  ({ kind: 'team-work', partyId: join.partyId, eventId, membershipRev } as const);

function participation(actorId: string, route: 'repair' | 'courier'): R2FixedParticipation {
  return { optInProofId: actorId + '-join', preparationProofId: actorId + '-prepare',
    workProofId: actorId + '-part', route, mode: 'original' };
}
function completionDraft(
  roster: R2FixedPartySnapshot, eventId: string,
  contributions: ReadonlyMap<string, R2FixedParticipation> = new Map(),
): R2FixedCompletionDraft {
  return { ...roster, eventId,
    members: roster.members.map((row) => ({ ...row, contribution: contributions.get(row.actorId) })) };
}
function prepareAndJoin(
  f: ReturnType<typeof fixture>, actorId: string, route: 'repair' | 'courier', roster: R2FixedPartySnapshot,
) {
  eq(f.submit(actorId, accept(route)).status, 'recorded');
  eq(f.submit(actorId, { kind: 'prepare', route }, { proof: { id: actorId + '-prepare' } }).status, 'recorded');
  eq(f.submit(actorId, join, { proof: { id: actorId + '-join' }, authority: { party: roster } }).status, 'recorded');
}

test('FND729-1 A repairs once; later B accepts the same fixed quest, does equivalent work and earns their own intent', () => {
  const f = fixture();
  eq(f.submit('A', accept('repair')).status, 'recorded');
  eq(f.submit('A', repair).status, 'recorded');
  f.restore('A');
  const shared = f.chapter.public;
  eq(f.submit('A', work('repair', 'original')).status, 'recorded');
  eq(f.submit('A', witness).status, 'recorded');
  const a = f.observeAndRequestReward('A');
  eq(a.intents.map((i) => i.kind), ['reward-intent']);
  eq(f.fixed.players.has('B'), false);
  eq(r2FixedRewardReadiness(f.fixed, f.chapter, 'B'), 'not-ready');

  eq(f.submit('B', accept('courier')).status, 'recorded');
  eq(f.submit('B', witness).status, 'denied', 'mere proximity/observation is not work');
  eq(f.submit('B', courier).status, 'recorded');
  eq(f.submit('B', work('courier', 'equivalent')).status, 'recorded');
  eq(f.submit('B', witness).status, 'recorded');
  const b = f.observeAndRequestReward('B');
  const ai = a.intents[0], bi = b.intents[0];
  ok(ai?.kind === 'reward-intent' && bi?.kind === 'reward-intent' && ai.actorId === 'A' && bi.actorId === 'B');
  ok(ai?.key !== bi?.key && ai?.key !== undefined && bi?.key !== undefined);
  eq(f.chapter.public === shared, true, 'private story work does not replace public state');
  eq(f.publicWrites, 1);
});

test('FND729-2 B keeps partial preparation and chosen route after A changes the shared world', () => {
  const f = fixture();
  f.submit('B', accept('courier'));
  f.submit('B', courier, { proof: { id: 'B-packed-parcel' } });
  const b = f.fixed.players.get('B');
  const oldChapter = f.chapter;
  eq(f.submit('B', work('courier', 'equivalent')).status, 'denied', 'no already-complete target exists yet');
  f.restore('A');
  f.submit('A', accept('repair'));

  const stale = f.submit('B', work('courier', 'original'), { authority: { chapter: oldChapter } });
  eq(stale.status, 'denied');
  if (stale.status === 'denied') eq(stale.reason, 'STALE_PUBLIC');
  eq(f.submit('B', accept('repair')).status, 'unchanged');
  eq(f.fixed.players.get('B'), b, 'never erase the half-complete route');
  f.submit('B', work('courier', 'equivalent'));
  eq(f.fixed.players.get('B')?.route, 'courier');
  eq(f.fixed.players.get('B')?.preparedWith, 'B-packed-parcel');
  eq(f.fixed.players.get('B')?.work?.mode, 'equivalent');
  eq(f.publicWrites, 1);
});

test('FND729-3 one team objective credits A and B, not unaccepted, inactive or uninvolved members', () => {
  const f = fixture();
  const roster = party(7, [actor('A'), actor('B'), actor('C'), actor('D', false), actor('E')]);
  const earlier = party(6, [actor('A'), actor('B'), actor('C'), actor('D'), actor('E')]);
  for (const x of ['A', 'B', 'D', 'E']) prepareAndJoin(f, x, x === 'A' ? 'repair' : 'courier', earlier);
  f.restore('A');
  const participants = new Map(['A', 'B', 'C', 'D'].map((x) => [x, participation(x, x === 'A' ? 'repair' : 'courier')]));
  const completion = captureR2FixedCompletion(completionDraft(roster, 'shared-work', participants));
  const expected = teamAction(7, 'shared-work');
  eq(f.submit('A', teamAction(6, 'shared-work'), { proof: { completion } }).status, 'denied',
    'an out-of-date membership revision cannot publish a roster');
  const result = f.submit('A', expected, { proof: { completion } });
  ok(result.status === 'recorded');
  if (result.status === 'recorded') eq(result.actors, ['A', 'B']);
  eq(f.fixed.players.get('B')?.work?.id, 'B-part');
  eq(f.fixed.players.has('C'), false, 'a member without a fixed quest may still accept it later');
  eq(f.fixed.players.get('D')?.work, null, 'disconnected participant not blanket-marked');
  eq(f.fixed.players.get('E')?.work, null, 'opt-in and active membership alone do not prove participation');
  eq(f.submit('B', leave).status, 'recorded');
  eq(f.fixed.players.get('B')?.work?.id, 'B-part', 'leaving cannot erase previously checked work');
  f.submit('A', witness);
  f.submit('B', witness);
  eq(r2FixedRewardReadiness(f.fixed, f.chapter, 'A'), 'eligible');
  eq(r2FixedRewardReadiness(f.fixed, f.chapter, 'B'), 'eligible');
  eq(r2FixedRewardReadiness(f.fixed, f.chapter, 'D'), 'not-ready');
  const a = f.observeAndRequestReward('A').intents[0];
  const b = f.observeAndRequestReward('B').intents[0];
  ok(a?.kind === 'reward-intent' && b?.kind === 'reward-intent' && a.actorId === 'A' && b.actorId === 'B');
  ok(a?.key !== b?.key);

  const newer = party(8, [actor('A'), actor('C'), actor('D')]);
  f.submit('C', accept('courier'));
  f.submit('C', courier, { proof: { id: 'C-prepare' } });
  f.submit('C', join, { proof: { id: 'C-join' }, authority: { party: newer } });
  f.restoreImages();
  const reattested = captureR2FixedCompletion(completionDraft(newer, 'shared-work', participants));
  eq(f.submit('A', teamAction(8, 'shared-work'), { proof: { completion: reattested } }).status,
    'unchanged', 'no new recipients on replay, even if the adapter presents another membership revision');
  eq(f.fixed.players.get('C')?.work, null, 'joining after completion still leaves a separate playable route');
  eq(f.publicWrites, 1);
});

test('FND729-4 a delayed team proof with an old opt-in cannot give work after leave and rejoin', () => {
  const f = fixture();
  const roster = party(4, [actor('A'), actor('B')]);
  for (const x of ['A', 'B']) {
    f.submit(x, accept('repair'));
    f.submit(x, repair, { proof: { id: x + '-prepared' } });
    f.submit(x, join, { authority: { party: roster }, proof: { id: x + '-first-opt-in' } });
  }
  eq(f.submit('B', leave).status, 'recorded');
  const current = party(5, [actor('A'), actor('B')]);
  const stale = f.submit('B', join, { authority: { party: current }, proof: { id: 'B-first-opt-in' } });
  eq(stale.status, 'denied');
  if (stale.status === 'denied') eq(stale.reason, 'STALE_OPT_IN');
  eq(f.fixed.players.get('B')?.party, null);
  eq(f.submit('B', { ...join, expectedPartyRev: 2 }, { authority: { party: current },
    proof: { id: 'B-rejoined' } }).status, 'recorded');
  const draft = completionDraft(current, 'delayed-event', new Map([['B', {
    optInProofId: 'B-first-opt-in', preparationProofId: 'B-prepared',
    workProofId: 'earlier-work', route: 'repair', mode: 'original',
  }]]));
  const delayed = f.submit('A', teamAction(5, draft.eventId), { proof: { completion: captureR2FixedCompletion(draft) } });
  eq(delayed.status, 'recorded', 'a valid objective with no currently eligible proof is sealed without credit');
  if (delayed.status === 'recorded') eq(delayed.actors, []);
  eq(f.fixed.players.get('B')?.preparedWith, 'B-prepared');
  eq(f.fixed.players.get('B')?.work, null);
});

test('FND729-5 finite random offers do not touch a fixed quest with the same displayed/key name', () => {
  const f = fixture();
  const before = f.fixed;
  // This tiny dynamic catalogue shares a label, not an enrolment store.
  const randomOffers = new Set<string>([target.id]);
  eq(randomOffers.delete(target.id), true, 'A exhausts a finite public random offer');
  eq(randomOffers.has(target.id), false, 'B cannot pick up the exhausted random offer');
  const random = f.submit('A', accept('repair'), { request: { quest: { ...target, source: 'dynamic' } } });
  eq(random.status, 'denied');
  if (random.status === 'denied') eq(random.reason, 'NOT_FIXED_QUEST');
  eq(f.fixed === before, true, 'an exhausted dynamic instance never consumes any fixed slot');
  f.submit('A', accept('repair'));
  f.submit('A', repair);
  eq(f.fixed.players.has('B'), false);
  eq(f.submit('B', accept('repair')).status, 'recorded');
});

test('FND729-6 trusted actor/proof/scope, compatible map change and reconnect preserve one reward', () => {
  const f = fixture();
  const wrong = f.submit('A', accept('repair'), { proof: { actorId: 'B' } });
  eq(wrong.status, 'denied');
  eq(f.fixed.players.size, 0);
  const wrongEpoch = f.submit('A', accept('repair'), { request: { scope: { ...scope, saveEpoch: 'epoch-2' } } });
  eq(wrongEpoch.status, 'denied');
  f.submit('A', accept('repair'));
  f.submit('A', repair);
  f.restore('A');
  f.submit('A', work('repair', 'original'));
  f.submit('A', witness);
  f.observeAndRequestReward('A');
  const key = f.chapter.players.get('A')?.firstRewardIntentKey;

  f.version('map-2');
  f.restoreImages();
  eq(f.submit('A', witness).status, 'unchanged');
  eq(r2FixedRewardReadiness(f.fixed, f.chapter, 'A'), 'intent-recorded');
  const claim = { kind: 'claim-first-reward' } as const;
  eq(f.applyChapter('A', claim, claim).intents, []);
  eq(f.chapter.players.get('A')?.firstRewardIntentKey, key);
  eq(f.publicWrites, 1);

  f.version('not-compatible');
  eq(f.submit('A', accept('courier')).status, 'denied');
  eq(f.fixed.players.get('A')?.route, 'repair');
});


test('FND729-7 completion belongs to one epoch, quest, party and event; a live roster cannot rewrite it', () => {
  const f = fixture();
  const live = party(7, [actor('A'), actor('B')]);
  for (const x of ['A', 'B']) prepareAndJoin(f, x, 'repair', live);
  const theEvent = teamAction(7, 'crossing');
  const boundMembers = [
    { ...actor('A'), contribution: { ...participation('A', 'repair') } },
    { ...actor('B', false), contribution: { ...participation('B', 'repair') } },
  ];
  const valid = { ...live, eventId: theEvent.eventId, members: boundMembers };
  const wrongEnvelopes = [
    { ...valid, save: { ...scope, saveEpoch: 'other-epoch' } },
    { ...valid, save: { ...scope, worldSaveId: 'other-shard' } },
    { ...valid, fixedQuestId: 'random-river-offer' },
    { ...valid, partyId: 'other-party' },
    { ...valid, eventId: 'other-objective' },
    { ...valid, membershipRev: 8 },
  ];
  for (const envelope of wrongEnvelopes) {
    const result = f.submit('A', theEvent, { authority: { party: live },
      proof: { completion: captureR2FixedCompletion(envelope) } });
    eq(result.status, 'denied');
    if (result.status === 'denied') eq(result.reason, 'PARTY_MISMATCH');
    eq(f.fixed.appliedTeamEvents.size, 0);
  }

  const captured = captureR2FixedCompletion(valid);
  boundMembers[1]!.active = true;
  boundMembers[0]!.contribution.workProofId = 'later-edit';
  ok(Object.isFrozen(captured) && Object.isFrozen(captured.members)
    && Object.isFrozen(captured.save) && Object.isFrozen(captured.members[0]?.contribution));
  const result = f.submit('A', theEvent, { authority: { party: live }, proof: { completion: captured } });
  eq(result.status, 'recorded');
  if (result.status === 'recorded') eq(result.actors, ['A']);
  eq(f.fixed.players.get('A')?.work?.id, 'A-part', 'deep copy freezes per-member evidence too');
  eq(f.fixed.players.get('B')?.work, null, 'the current same-shaped roster is not the completion roster');
});

test('FND729-8 invalid facts cannot reserve an event; a completed event with zero recipients cannot be backfilled', () => {
  const f = fixture();
  const then = party(3, [actor('A'), actor('B', false)]);
  const event = teamAction(3, 'zero-at-finish');
  const invalid = completionDraft({ ...then, members: [actor('A'), actor('B'), actor('B')] }, event.eventId);
  const malformed = completionDraft(then, event.eventId, new Map([['A', {
    ...participation('A', 'repair'), workProofId: '',
  }]]));
  for (const bad of [undefined, captureR2FixedCompletion(invalid), captureR2FixedCompletion(malformed)]) {
    const prior = f.fixed;
    const result = f.submit('A', event, { proof: { completion: bad } });
    eq(result.status, 'denied');
    if (result.status === 'denied') eq(result.reason, 'UNVERIFIED');
    eq(f.fixed === prior, true);
    eq(f.fixed.appliedTeamEvents.size, 0, 'bad evidence cannot consume the event key');
  }
  const initial = captureR2FixedCompletion(completionDraft(then, event.eventId));
  const result = f.submit('A', event, { proof: { completion: initial } });
  eq(result.status, 'recorded');
  if (result.status === 'recorded') eq(result.actors, []);
  eq([...f.fixed.appliedTeamEvents.values()], ['no-credit']);
  eq(f.fixed.players.size, 0);

  const later = party(4, [actor('A'), actor('B')]);
  for (const x of ['A', 'B']) prepareAndJoin(f, x, 'repair', later);
  const attempts = new Map([['B', participation('B', 'repair')]]);
  f.version('map-2');
  f.restoreImages();
  const recaptured = captureR2FixedCompletion(completionDraft(later, event.eventId, attempts));
  const replay = f.submit('A', teamAction(4, event.eventId), { proof: { completion: recaptured } });
  eq(replay.status, 'unchanged');
  eq(f.fixed.players.get('B')?.work, null);
  eq([...f.fixed.appliedTeamEvents.values()], ['no-credit']);
  eq(f.submit('B', work('repair', 'original')).status, 'recorded', 'legitimate own work remains possible');
});

report('WS-FND-729');

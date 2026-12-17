/**
 * Fixed Creek Bay quest enrolment and team evidence, separate from 724's
 * public transition and reward-intent ledger. This is a pure G1 contract:
 * an adapter must bind the room, actor and verified facts before calling it.
 * Never use a client request as an Authority or a projection as a grant.
 */
import type { R2Ch01RequestScope, R2Ch01Route, R2Ch01Save, R2Ch01State } from './r2_ch01_progress.ts';

export const R2_FIXED_CREEK_BAY_ID = 'creek-bay-first-return';

type WorkMode = 'original' | 'equivalent';
export type R2FixedAction =
  | { readonly kind: 'accept' | 'prepare' | 'switch-unstarted'; readonly route: R2Ch01Route }
  | { readonly kind: 'party'; readonly partyId: string | null; readonly expectedPartyRev: number }
  | { readonly kind: 'work'; readonly route: R2Ch01Route; readonly mode: WorkMode }
  | { readonly kind: 'team-work'; readonly partyId: string; readonly eventId: string; readonly membershipRev: number }
  | { readonly kind: 'witness' };

export interface R2FixedRequest {
  readonly quest: { readonly source: 'fixed' | 'dynamic'; readonly id: string };
  readonly scope: R2Ch01RequestScope;
  readonly requestId: string;
  readonly action: R2FixedAction;
}

export interface R2FixedParticipation {
  readonly optInProofId: string;
  readonly preparationProofId: string;
  readonly workProofId: string;
  readonly route: R2Ch01Route;
  readonly mode: WorkMode;
}

interface R2FixedPartyMember {
  readonly actorId: string;
  readonly active: boolean;
  readonly eligible: boolean;
}

export interface R2FixedPartySnapshot {
  readonly save: R2Ch01Save;
  readonly fixedQuestId: string;
  readonly partyId: string;
  readonly membershipRev: number;
  readonly members: readonly R2FixedPartyMember[];
}

export interface R2FixedCompletionDraft extends Omit<R2FixedPartySnapshot, 'members'> {
  readonly eventId: string;
  readonly members: readonly (R2FixedPartyMember & {
    readonly contribution?: R2FixedParticipation;
  })[];
}

const captured: unique symbol = Symbol('fixed quest completion');
type R2FixedCompletion = R2FixedCompletionDraft & { readonly [captured]: true };

/** Snapshot a trusted event at completion, not at the time a later request arrives.
 * Copy/freeze prevents roster aliasing; only the server adapter can attest authenticity.
 */
export function captureR2FixedCompletion(input: R2FixedCompletionDraft): R2FixedCompletion {
  return Object.freeze({
    ...input, [captured]: true as const,
    save: Object.freeze({ ...input.save }),
    members: Object.freeze(input.members.map((m) => Object.freeze({
      ...m, contribution: m.contribution && Object.freeze({ ...m.contribution }),
    }))),
  });
}

export interface R2FixedProof {
  readonly id: string;
  readonly scope: R2Ch01RequestScope;
  readonly actorId: string;
  readonly requestId: string;
  readonly fixedQuestId: string;
  readonly action: R2FixedAction;
  /** Authoritative objective + roster + per-member evidence captured together. */
  readonly completion?: R2FixedCompletion;
}

export interface R2FixedAuthority {
  readonly actorId: string;
  readonly authorized: boolean;
  readonly compatibleMaps: readonly string[];
  readonly chapter: Pick<R2Ch01State, 'save' | 'public'>;
  readonly proof: R2FixedProof | null;
  /** Current membership is for opt-in only, never for crediting a completed event. */
  readonly party?: R2FixedPartySnapshot;
}

interface R2FixedWork {
  readonly id: string;
  readonly mode: WorkMode;
  readonly via: 'self' | 'team';
}
export interface R2FixedPersonal {
  readonly route: R2Ch01Route;
  readonly acceptedWith: string;
  readonly party: { readonly id: string; readonly optInProofId: string } | null;
  readonly partyRev: number;
  readonly preparedWith: string | null;
  readonly work: R2FixedWork | null;
  readonly witnessedWith: string | null;
}
export interface R2FixedState {
  readonly save: R2Ch01Save;
  readonly lastPublicRev: number;
  readonly players: ReadonlyMap<string, R2FixedPersonal>;
  readonly appliedTeamEvents: ReadonlyMap<string, 'credited' | 'no-credit'>;
}
type Denial =
  | 'WRONG_SAVE' | 'INCOMPATIBLE_MAP' | 'STALE_PUBLIC' | 'NOT_FIXED_QUEST'
  | 'UNAUTHORIZED' | 'UNVERIFIED' | 'NOT_ACCEPTED' | 'WRONG_ROUTE'
  | 'PERSONAL_NOT_READY' | 'PARTY_MISMATCH' | 'STALE_OPT_IN';
export type R2FixedDecision =
  | { readonly status: 'recorded'; readonly state: R2FixedState; readonly actors: readonly string[] }
  | { readonly status: 'unchanged'; readonly state: R2FixedState }
  | { readonly status: 'denied'; readonly state: R2FixedState; readonly reason: Denial };

const sameSave = (a: R2Ch01Save, b: R2Ch01Save): boolean =>
  a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch;
const validId = (id: string): boolean => typeof id === 'string' && id.trim() !== '';
const validRoute = (route: R2Ch01Route): boolean =>
  route === 'repair' || route === 'courier' || route === 'ecology';
const validMode = (mode: WorkMode): boolean => mode === 'original' || mode === 'equivalent';
const validRev = (rev: number): boolean => Number.isSafeInteger(rev) && rev >= 0;
const validMembers = (members: readonly R2FixedPartyMember[]): boolean =>
  new Set(members.map((m) => m.actorId)).size === members.length &&
  members.every((m) => validId(m.actorId) && typeof m.active === 'boolean' && typeof m.eligible === 'boolean');
const validParticipation = (p: R2FixedParticipation): boolean =>
  !!p && validId(p.optInProofId) && validId(p.preparationProofId) && validId(p.workProofId) &&
  validRoute(p.route) && validMode(p.mode);

function actionKey(a: R2FixedAction): string | null {
  switch (a.kind) {
    case 'accept': case 'prepare': case 'switch-unstarted': return validRoute(a.route) ? JSON.stringify([a.kind, a.route]) : null;
    case 'party': return validRev(a.expectedPartyRev) && (a.partyId === null || validId(a.partyId))
      ? JSON.stringify([a.kind, a.partyId, a.expectedPartyRev]) : null;
    case 'work': return validRoute(a.route) && validMode(a.mode) ? JSON.stringify([a.kind, a.route, a.mode]) : null;
    case 'team-work':
      return validId(a.partyId) && validId(a.eventId) && validRev(a.membershipRev)
        ? JSON.stringify([a.kind, a.partyId, a.eventId, a.membershipRev]) : null;
    case 'witness': return 'witness';
    default: return null;
  }
}

export function createR2FixedState(save: R2Ch01Save): R2FixedState {
  if (!validId(save.worldSaveId) || !validId(save.saveEpoch)) throw new Error('Invalid fixed quest save');
  return {
    save: { worldSaveId: save.worldSaveId, saveEpoch: save.saveEpoch },
    lastPublicRev: 0, players: new Map(), appliedTeamEvents: new Map(),
  };
}

export function decideR2FixedQuest(state: R2FixedState, request: R2FixedRequest, auth: R2FixedAuthority): R2FixedDecision {
  const deny = (reason: Denial): R2FixedDecision => ({ status: 'denied', state, reason });
  const unchanged = (): R2FixedDecision => ({ status: 'unchanged', state });
  if (!sameSave(request.scope, state.save) || !sameSave(auth.chapter.save, state.save)) return deny('WRONG_SAVE');
  if (!validId(request.scope.mapVersion) || !auth.compatibleMaps.includes(request.scope.mapVersion)) {
    return deny('INCOMPATIBLE_MAP');
  }
  if (request.quest.source !== 'fixed' || request.quest.id !== R2_FIXED_CREEK_BAY_ID) return deny('NOT_FIXED_QUEST');
  const actorId = auth.actorId;
  if (auth.authorized !== true || !validId(actorId)) return deny('UNAUTHORIZED');
  const pub = auth.chapter.public;
  if (!validRev(pub.publicRev) || pub.publicRev < state.lastPublicRev) return deny('STALE_PUBLIC');
  const a = request.action;
  const key = actionKey(a);
  const proof = auth.proof;
  if (!key || !proof || !validId(request.requestId) || !validId(proof.id)
    || proof.actorId !== actorId || proof.requestId !== request.requestId || proof.fixedQuestId !== request.quest.id
    || !sameSave(proof.scope, state.save) || proof.scope.mapVersion !== request.scope.mapVersion
    || actionKey(proof.action) !== key) return deny('UNVERIFIED');

  const me = state.players.get(actorId);
  const record = (
    people: ReadonlyMap<string, R2FixedPersonal>, actors: readonly string[],
    appliedTeamEvents = state.appliedTeamEvents,
  ): R2FixedDecision => ({
    status: 'recorded', state: { ...state, lastPublicRev: pub.publicRev, players: people, appliedTeamEvents }, actors,
  });
  const recordMine = (p: R2FixedPersonal): R2FixedDecision =>
    record(new Map(state.players).set(actorId, p), [actorId]);
  const canWork = (mode: WorkMode): boolean => validMode(mode) && (mode !== 'equivalent' || pub.minimumSupply);

  if (a.kind === 'accept') {
    return me ? unchanged() : recordMine({
      route: a.route, acceptedWith: proof.id, party: null, partyRev: 0, preparedWith: null, work: null, witnessedWith: null,
    });
  }
  if (a.kind === 'switch-unstarted') {
    if (!me || me.party || me.preparedWith || me.work || me.witnessedWith) return deny('PERSONAL_NOT_READY');
    return me.route === a.route ? unchanged() : recordMine({ ...me, route:a.route, acceptedWith:proof.id });
  }
  if (a.kind === 'team-work') {
    const done = proof.completion;
    if (!done || done[captured] !== true || !validMembers(done.members)
      || !done.members.every((m) => m.contribution === undefined || validParticipation(m.contribution))) {
      return deny('UNVERIFIED');
    }
    if (!sameSave(done.save, state.save) || done.fixedQuestId !== request.quest.id
      || done.partyId !== a.partyId || done.eventId !== a.eventId || done.membershipRev !== a.membershipRev
      || !done.members.some((m) => m.actorId === actorId)) return deny('PARTY_MISMATCH');

    // State is scoped to the world/epoch and one fixed quest. Neither map revision,
    // request/proof ID, nor a new membership revision creates a second event.
    const teamEvent = JSON.stringify([done.partyId, done.eventId]);
    if (state.appliedTeamEvents.has(teamEvent)) return unchanged();
    const next = new Map(state.players);
    const actors: string[] = [];
    for (const member of done.members) {
      const p = member.contribution;
      const personal = state.players.get(member.actorId);
      if (!p || !member.active || !member.eligible || !personal || personal.party?.id !== done.partyId
        || personal.party.optInProofId !== p.optInProofId || personal.route !== p.route
        || !personal.preparedWith || personal.preparedWith !== p.preparationProofId
        || !canWork(p.mode) || personal.work) continue;
      next.set(member.actorId, { ...personal, work: { id: p.workProofId, mode: p.mode, via: 'team' } });
      actors.push(member.actorId);
    }
    // Even an honestly completed event with zero recipients is final. Invalid
    // evidence exits above without changing the ledger or consuming the ID.
    return record(actors.length ? next : state.players, actors.sort(),
      new Map(state.appliedTeamEvents).set(teamEvent, actors.length ? 'credited' : 'no-credit'));
  }

  if (!me) return deny('NOT_ACCEPTED');
  switch (a.kind) {
    case 'party':
      if (a.expectedPartyRev !== me.partyRev) return deny('STALE_OPT_IN');
      const roster = auth.party;
      if (a.partyId !== null && (!roster || !sameSave(roster.save, state.save)
        || roster.fixedQuestId !== request.quest.id || roster.partyId !== a.partyId || !validRev(roster.membershipRev)
        || !validMembers(roster.members) || !roster.members.some((m) => m.actorId === actorId && m.active && m.eligible))) {
        return deny('PARTY_MISMATCH');
      }
      if ((me.party?.id ?? null) === a.partyId) return unchanged();
      return recordMine({ ...me, partyRev: me.partyRev + 1,
        party: a.partyId === null ? null : { id: a.partyId, optInProofId: proof.id } });
    case 'prepare':
      if (a.route !== me.route) return deny('WRONG_ROUTE');
      return me.preparedWith ? unchanged() : recordMine({ ...me, preparedWith: proof.id });
    case 'work':
      if (a.route !== me.route) return deny('WRONG_ROUTE');
      if (!me.preparedWith || !canWork(a.mode)) return deny('PERSONAL_NOT_READY');
      return me.work ? unchanged() : recordMine({ ...me, work: { id: proof.id, mode: a.mode, via: 'self' } });
    case 'witness':
      if (!pub.minimumSupply || !me.work) return deny('PERSONAL_NOT_READY');
      return me.witnessedWith ? unchanged() : recordMine({ ...me, witnessedWith: proof.id });
  }
}

/** 724 stays the only source of the first reward intent. This is not a paid receipt. */
export function r2FixedRewardReadiness(
  state: R2FixedState, chapter: R2Ch01State, actorId: string,
): 'not-ready' | 'eligible' | 'intent-recorded' {
  if (!sameSave(chapter.save, state.save) || !validRev(chapter.public.publicRev)
    || chapter.public.publicRev < state.lastPublicRev) return 'not-ready';
  if (chapter.players.get(actorId)?.firstRewardIntentKey) return 'intent-recorded';
  return chapter.public.minimumSupply && state.players.get(actorId)?.witnessedWith ? 'eligible' : 'not-ready';
}

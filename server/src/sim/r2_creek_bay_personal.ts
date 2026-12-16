import {
  decideR2Ch01, r2Ch01PersonalOf, type R2Ch01Fact, type R2Ch01RequestScope, type R2Ch01State,
} from '../quests/r2_ch01_progress.ts';
import {
  decideR2FixedQuest, R2_FIXED_CREEK_BAY_ID, type R2FixedAction, type R2FixedState,
} from '../quests/r2_fixed_quest.ts';

type WorkMode = 'original' | 'equivalent';
type Prepared = { readonly pickupRequestId: string };
type Delivered = Prepared & { readonly receiptKey: string; readonly mode: WorkMode };
/** Only the captive room's local action handlers construct evidence. Not a DTO. */
export type R2CreekPersonalFact =
  | ({ readonly kind: 'prepare' } & Prepared)
  | ({ readonly kind: 'work' } & Delivered)
  | ({ readonly kind: 'witness'; readonly installedPublicRev: number } & Delivered);

const route = 'courier';
const quest = { source: 'fixed', id: R2_FIXED_CREEK_BAY_ID } as const;
const noChange = { status: 'denied' as const, reason: 'D2_PERSONAL_NOT_READY' as const };
const key = (step: R2CreekPersonalFact['kind'], source: string) =>
  JSON.stringify(['d2-personal', step, source]);

export function projectCreekPersonal(fixed: R2FixedState, actorId: string) {
  const own = fixed.players.get(actorId);
  return {
    prepared: own?.route === route && own.preparedWith !== null,
    work: own?.route === route ? own.work?.mode ?? null : null,
    witnessedMinimum: own?.route === route && own.witnessedWith !== null,
  };
}

/** Plan both actor-private projections against the same base, and publish
 * neither when either contract disagrees. Never issues a claim or a grant. */
export function planCreekPersonal(
  scope: R2Ch01RequestScope, fixed: R2FixedState, chapter: R2Ch01State,
  actorId: string, fact: R2CreekPersonalFact,
) {
  const own = fixed.players.get(actorId), ledger = r2Ch01PersonalOf(chapter, actorId);
  if (own?.route !== route) return noChange;
  const prepId = key('prepare', fact.pickupRequestId);
  if ((own.preparedWith !== null) !== ledger.preparedRoutes.includes(route) ||
      (own.work !== null) !== ledger.contributedRoutes.includes(route) ||
      (own.witnessedWith !== null) !== ledger.witnessedMinimum ||
      (own.preparedWith !== null && own.preparedWith !== prepId)) return noChange;
  let action: R2FixedAction, command: R2Ch01Fact, requestId: string;
  switch (fact.kind) {
    case 'prepare':
      action = command = { kind: 'prepare', route };
      requestId = prepId;
      break;
    case 'work':
    case 'witness': {
      const workId = key('work', fact.receiptKey);
      if (own.preparedWith !== prepId || (own.work !== null &&
          (own.work.id !== workId || own.work.mode !== fact.mode || own.work.via !== 'self'))) return noChange;
      if (fact.kind === 'work') {
        action = { kind: 'work', route, mode: fact.mode };
        command = { kind: 'contribute', route };
        requestId = workId;
      } else {
        if (!chapter.public.minimumSupply || fact.installedPublicRev !== chapter.public.publicRev || !own.work) return noChange;
        action = command = { kind: 'witness' };
        requestId = key('witness', fact.receiptKey);
        if (own.witnessedWith !== null && own.witnessedWith !== requestId) return noChange;
      }
      break;
    }
  }
  const nextFixed = decideR2FixedQuest(fixed, { scope, quest, requestId, action }, {
    actorId, authorized: true, compatibleMaps: [scope.mapVersion], chapter,
    proof: { scope, actorId, id: requestId, requestId, fixedQuestId: quest.id, action },
  });
  const nextChapter = decideR2Ch01(chapter, { scope, requestId, command }, {
    save: chapter.save, actorId, authorized: true, compatibleMapVersions: [scope.mapVersion], verified: command,
  });
  if (nextFixed.status === 'unchanged' && (nextChapter.status === 'replayed' || nextChapter.status === 'unchanged')) {
    return { status: 'unchanged' as const };
  }
  if (nextFixed.status !== 'recorded' || nextFixed.actors.length !== 1 || nextFixed.actors[0] !== actorId ||
      nextChapter.status !== 'committed' || nextChapter.state.public !== chapter.public || nextChapter.intents.length !== 0 ||
      nextChapter.receipt.rewardIntentKey !== null) return noChange;
  return { status: 'recorded' as const, fixed: nextFixed.state, chapter: nextChapter.state };
}

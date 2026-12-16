/**
 * R2 creek-bay: pure, in-memory chapter decisions.
 *
 * See docs/DESIGN-R2-WORLD-STATE-CONTRACT.md §§3–5. Neither this module
 * nor its result is a wire decoder, authority check, inventory mutation,
 * durable receipt, or production adapter. A future caller must bind the
 * actual room and actor, attest to the checked action, and atomically
 * commit any world/inventory changes with the returned state and receipt.
 * In particular, reward-intent is not a successful grant.
 */
export const R2_CH01_CHAPTER = 'creek-bay';
export const R2_CH01_REWARD_RULE = 'creek-bay-first-return';
export const R2_CH01_GRANT_SCOPE = 'chapter-first';

export type R2Ch01Route = 'repair' | 'courier' | 'ecology';
export type R2Ch01Service = 'home-wheel' | 'post-ferry';
type Transition = 'minimum-supply' | R2Ch01Service;

export interface R2Ch01Save {
  readonly worldSaveId: string;
  readonly saveEpoch: string;
}
export interface R2Ch01RequestScope extends R2Ch01Save {
  readonly mapVersion: string;
}

/** Normalized facts only. The attestation, unlike the command, must be server-produced. */
export type R2Ch01Fact =
  | { readonly kind: 'minimum-supply'; readonly route: R2Ch01Route }
  | { readonly kind: 'restore-service'; readonly service: R2Ch01Service }
  | { readonly kind: 'prepare' | 'contribute'; readonly route: R2Ch01Route }
  | { readonly kind: 'witness' | 'claim-first-reward' };

export type R2Ch01Command =
  | ((Extract<R2Ch01Fact, { kind: 'minimum-supply' | 'restore-service' }>) & {
      readonly expectedPublicRev: number;
    })
  | Exclude<R2Ch01Fact, { kind: 'minimum-supply' | 'restore-service' }>;

export interface R2Ch01Request {
  readonly scope: R2Ch01RequestScope;
  readonly requestId: string;
  readonly command: R2Ch01Command;
}

export interface R2Ch01Authority {
  /** Bound by the trusted room context, not copied from the request. */
  readonly save: R2Ch01Save;
  readonly actorId: string;
  /** Authorization for this action in this save, from the verified room context. */
  readonly authorized: boolean;
  /** The room's reviewed set, never the requester's proposal. */
  readonly compatibleMapVersions: readonly string[];
  /** Fact attested for this request, after the real action's checks. */
  readonly verified: R2Ch01Fact | null;
}

export interface R2Ch01Public {
  readonly publicRev: number;
  readonly minimumSupply: boolean;
  readonly supplyRoute: R2Ch01Route | null;
  readonly homeWheel: boolean;
  readonly postFerry: boolean;
  readonly firstService: R2Ch01Service | null;
}
export interface R2Ch01Personal {
  readonly preparedRoutes: readonly R2Ch01Route[];
  readonly contributedRoutes: readonly R2Ch01Route[];
  readonly witnessedMinimum: boolean;
  readonly firstRewardIntentKey: string | null;
}

export interface R2Ch01Receipt {
  readonly receiptKey: string;
  readonly action: R2Ch01Command['kind'];
  readonly resultingPublicRev: number;
  readonly transitionKey: string | null;
  readonly rewardIntentKey: string | null;
}
interface KnownRequest {
  readonly fingerprint: string;
  readonly receipt: R2Ch01Receipt;
}

export interface R2Ch01State {
  readonly save: R2Ch01Save;
  readonly public: R2Ch01Public;
  readonly players: ReadonlyMap<string, R2Ch01Personal>;
  readonly requests: ReadonlyMap<string, KnownRequest>;
}

export type R2Ch01Intent =
  | { readonly kind: 'public-transition'; readonly key: string; readonly transition: Transition }
  | { readonly kind: 'reward-intent'; readonly key: string; readonly actorId: string };

type Denial =
  | 'WRONG_SAVE' | 'INCOMPATIBLE_MAP' | 'UNAUTHORIZED' | 'INVALID_REQUEST'
  | 'REQUEST_CONFLICT' | 'UNVERIFIED' | 'MINIMUM_NOT_RESTORED'
  | 'PERSONAL_NOT_READY' | 'INVALID_PUBLIC_STATE' | 'REVISION_EXHAUSTED';

interface ResultBase {
  /** Internal state, not for transmission to a client. */
  readonly state: R2Ch01State;
  readonly currentPublicRev: number;
}
export type R2Ch01Result =
  | (ResultBase & { readonly status: 'committed'; readonly receipt: R2Ch01Receipt; readonly intents: readonly R2Ch01Intent[] })
  | (ResultBase & { readonly status: 'replayed'; readonly receipt: R2Ch01Receipt; readonly intents: readonly [] })
  | (ResultBase & { readonly status: 'refresh'; readonly reason: 'STALE_PUBLIC_REV'; readonly intents: readonly [] })
  | (ResultBase & { readonly status: 'unchanged'; readonly reason: 'ALREADY_RECORDED'; readonly intents: readonly [] })
  | (ResultBase & { readonly status: 'denied'; readonly reason: Denial; readonly intents: readonly [] });

const EMPTY_PERSONAL: R2Ch01Personal = Object.freeze({
  preparedRoutes: Object.freeze([]),
  contributedRoutes: Object.freeze([]),
  witnessedMinimum: false,
  firstRewardIntentKey: null,
});

function validId(id: string): boolean {
  return typeof id === 'string' && id.trim().length > 0;
}
function isRoute(value: unknown): value is R2Ch01Route {
  return value === 'repair' || value === 'courier' || value === 'ecology';
}
function isService(value: unknown): value is R2Ch01Service {
  return value === 'home-wheel' || value === 'post-ferry';
}
function validRevision(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function createR2Ch01State(save: R2Ch01Save): R2Ch01State {
  if (!validId(save.worldSaveId) || !validId(save.saveEpoch)) throw new Error('Invalid R2 chapter save identity');
  return {
    save: { worldSaveId: save.worldSaveId, saveEpoch: save.saveEpoch },
    public: { publicRev: 0, minimumSupply: false, supplyRoute: null, homeWheel: false, postFerry: false, firstService: null },
    players: new Map(),
    requests: new Map(),
  };
}

export function r2Ch01PersonalOf(state: R2Ch01State, actorId: string): R2Ch01Personal {
  return state.players.get(actorId) ?? EMPTY_PERSONAL;
}

function validPublic(view: R2Ch01Public): boolean {
  if (!validRevision(view.publicRev) ||
      typeof view.minimumSupply !== 'boolean' ||
      typeof view.homeWheel !== 'boolean' ||
      typeof view.postFerry !== 'boolean') return false;
  if (!view.minimumSupply) {
    return view.supplyRoute === null && !view.homeWheel && !view.postFerry && view.firstService === null;
  }
  if (!isRoute(view.supplyRoute)) return false;
  if (!view.homeWheel && !view.postFerry) return view.firstService === null;
  return (view.firstService === 'home-wheel' && view.homeWheel) ||
    (view.firstService === 'post-ferry' && view.postFerry);
}

/** Structural keys: no delimiter collisions and no map/build or requested path in one-time grant scope. */
function scopedKey(state: R2Ch01State, namespace: string, ...values: string[]): string {
  return JSON.stringify([namespace, state.save.worldSaveId, state.save.saveEpoch, ...values]);
}

function factKey(fact: R2Ch01Fact | null): string | null {
  if (!fact || typeof fact !== 'object') return null;
  switch (fact.kind) {
    case 'minimum-supply':
    case 'prepare':
    case 'contribute':
      return isRoute(fact.route) ? JSON.stringify([fact.kind, fact.route]) : null;
    case 'restore-service':
      return isService(fact.service) ? JSON.stringify([fact.kind, fact.service]) : null;
    case 'witness':
    case 'claim-first-reward':
      return JSON.stringify([fact.kind]);
    default:
      return null;
  }
}

/**
 * Proposal with an immutable base. Request replay is checked before public
 * freshness, after save/map/actor authorization. A rejected/refresh request
 * is not a committed decision. The caller should use a new request after
 * refresh. Authorization remains necessary even to re-read one's receipt.
 */
export function decideR2Ch01(
  state: R2Ch01State,
  request: R2Ch01Request,
  authority: R2Ch01Authority,
): R2Ch01Result {
  const current = state.public;
  const base = { state, currentPublicRev: current.publicRev };
  const deny = (reason: Denial): R2Ch01Result => ({ ...base, status: 'denied', reason, intents: [] });
  const unchanged = (): R2Ch01Result => ({ ...base, status: 'unchanged', reason: 'ALREADY_RECORDED', intents: [] });

  const sameSave = (source: R2Ch01Save): boolean => source.worldSaveId === state.save.worldSaveId && source.saveEpoch === state.save.saveEpoch;
  if (!sameSave(request.scope) || !sameSave(authority.save)) {
    return deny('WRONG_SAVE');
  }
  if (!validId(request.scope.mapVersion) || !authority.compatibleMapVersions.includes(request.scope.mapVersion)) {
    return deny('INCOMPATIBLE_MAP');
  }
  if (authority.authorized !== true || !validId(authority.actorId)) return deny('UNAUTHORIZED');
  if (!validPublic(current)) return deny('INVALID_PUBLIC_STATE');

  const command = request.command;
  const action = factKey(command);
  if (!validId(request.requestId) || action === null) return deny('INVALID_REQUEST');
  const expectedRev = command.kind === 'minimum-supply' || command.kind === 'restore-service'
    ? command.expectedPublicRev : null;
  if (expectedRev !== null && !validRevision(expectedRev)) return deny('INVALID_REQUEST');
  // A malformed public command may explicitly pass null at runtime despite the TS type.
  if (expectedRev === null && (command.kind === 'minimum-supply' || command.kind === 'restore-service')) {
    return deny('INVALID_REQUEST');
  }

  const receiptKey = scopedKey(state, 'request', authority.actorId, command.kind, request.requestId);
  const fingerprint = JSON.stringify([action, expectedRev]);
  const cached = state.requests.get(receiptKey);
  if (cached !== undefined) {
    if (cached.fingerprint !== fingerprint) return deny('REQUEST_CONFLICT');
    return { ...base, status: 'replayed', receipt: cached.receipt, intents: [] };
  }
  if (expectedRev !== null && expectedRev !== current.publicRev) {
    return { ...base, status: 'refresh', reason: 'STALE_PUBLIC_REV', intents: [] };
  }

  const actorId = authority.actorId;
  const personal = r2Ch01PersonalOf(state, actorId);
  let nextPublic = current;
  let nextPersonal = personal;
  let transition: Transition | null = null;
  let rewardIntentKey: string | null = null;

  // A new request for an already achieved result is safe and spends nothing;
  // it cannot become a receipt for another player or another repair.
  switch (command.kind) {
    case 'minimum-supply':
      if (current.minimumSupply) return unchanged();
      break;
    case 'restore-service':
      if (!current.minimumSupply) return deny('MINIMUM_NOT_RESTORED');
      if (command.service === 'home-wheel' ? current.homeWheel : current.postFerry) return unchanged();
      break;
    case 'prepare':
      if (personal.preparedRoutes.includes(command.route)) return unchanged();
      break;
    case 'contribute':
      if (personal.contributedRoutes.includes(command.route)) return unchanged();
      break;
    case 'witness':
      if (personal.witnessedMinimum) return unchanged();
      if (!current.minimumSupply) return deny('MINIMUM_NOT_RESTORED');
      break;
    case 'claim-first-reward':
      if (personal.firstRewardIntentKey !== null) return unchanged();
      if (!(current.minimumSupply && personal.witnessedMinimum &&
            personal.preparedRoutes.length > 0 && personal.contributedRoutes.length > 0)) {
        return deny('PERSONAL_NOT_READY');
      }
      break;
  }
  if (factKey(authority.verified) !== action) return deny('UNVERIFIED');

  switch (command.kind) {
    case 'minimum-supply':
      transition = 'minimum-supply';
      nextPublic = { ...current, minimumSupply: true, supplyRoute: command.route };
      break;
    case 'restore-service':
      transition = command.service;
      nextPublic = {
        ...current,
        homeWheel: current.homeWheel || command.service === 'home-wheel',
        postFerry: current.postFerry || command.service === 'post-ferry',
        firstService: current.firstService ?? command.service,
      };
      break;
    case 'prepare':
      nextPersonal = { ...personal, preparedRoutes: [...personal.preparedRoutes, command.route] };
      break;
    case 'contribute':
      // Some legitimate support occurs before another player's preparation.
      // Credit the checked act; the first claim still needs both kinds of fact.
      nextPersonal = { ...personal, contributedRoutes: [...personal.contributedRoutes, command.route] };
      break;
    case 'witness':
      nextPersonal = { ...personal, witnessedMinimum: true };
      break;
    case 'claim-first-reward':
      rewardIntentKey = scopedKey(state, 'grant', actorId, R2_CH01_REWARD_RULE, R2_CH01_GRANT_SCOPE);
      nextPersonal = { ...personal, firstRewardIntentKey: rewardIntentKey };
      break;
  }

  let transitionKey: string | null = null;
  const intents: R2Ch01Intent[] = [];
  if (transition !== null) {
    if (!validRevision(current.publicRev + 1)) return deny('REVISION_EXHAUSTED');
    nextPublic = { ...nextPublic, publicRev: current.publicRev + 1 };
    transitionKey = scopedKey(state, 'transition', R2_CH01_CHAPTER, transition);
    intents.push({ kind: 'public-transition', key: transitionKey, transition });
  }
  if (rewardIntentKey !== null) intents.push({ kind: 'reward-intent', key: rewardIntentKey, actorId });

  const receipt: R2Ch01Receipt = Object.freeze({
    receiptKey,
    action: command.kind,
    resultingPublicRev: nextPublic.publicRev,
    transitionKey,
    rewardIntentKey,
  });
  let players = state.players;
  if (nextPersonal !== personal) players = new Map(state.players).set(actorId, nextPersonal);
  const requests = new Map(state.requests).set(receiptKey, { fingerprint, receipt });
  return {
    state: { save: state.save, public: nextPublic, players, requests },
    status: 'committed',
    currentPublicRev: nextPublic.publicRev,
    receipt,
    intents,
  };
}

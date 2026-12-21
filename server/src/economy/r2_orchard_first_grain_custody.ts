/**
 * Pure proposal for one original Orchard first-mill split at J.
 *
 * No host or storage is installed here. A future native writer must get each
 * fact from its own active transaction and published crop ledger, not from a
 * packet, a recipe, a warehouse balance or the isolated mill rehearsal.
 * This proposal is not a receipt, a reservation, an admission or a bag debit.
 */
import { ORCHARD_FIELDS, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import { R2_REGION_CONTENT_REVISION } from '../world/r2_production_regions.ts';

type Scope = Readonly<{
  installation: string; worldSaveId: string; saveEpoch: string; contentRevision: string;
  roomId: string; mapVersion: string; fieldRevision: string; actorId: string; visit: number;
}>;

type OriginalUnit = Readonly<{
  installation: string; origin: string; actorId: string; roomId: string;
  issueSeq: number; ordinal: 1 | 2; pickupRequest: string; pickupVisit: number;
  state: 'free-in-own-bag' | 'sown' | 'held' | 'unknown';
}>;

type Expected = Readonly<{
  scope: Scope;
  /** Same server-held active admission, not an id from a request. */
  seat: object;
  firstMillOrder: string;
  request: string;
}>;

type Current = Readonly<{
  kind: 'current-native';
  scope: Scope; seat: object;
  /** Opaque original writer/read version, to be rechecked by that writer. */
  version: object;
  desk: Readonly<{
    x: number; y: number; z: number;
    markerX: number; markerY: number; itemId: number;
    intactDryAndReachable: boolean;
    /** Native duty record for the actual keeper operating this very desk. */
    keeper: Readonly<{
      kind: 'current-original-j-keeper'; roomId: string; personId: string; version: object;
    }> | null;
  }>;
  order: Readonly<{
    kind: 'own-accepted-first-mill'; key: string; actorId: string; visit: number; version: object;
  }>;
  split: 'unassigned' | 'recorded' | 'unknown';
  root: Readonly<{
    kind: 'published-original-first-sow';
    origin: string; gatherRequest: string; firstSowRequest: string; publishedThrough: number;
  }>;
  /** Full original unit list, including previously consumed ordinals. */
  units: readonly OriginalUnit[];
  bag: Readonly<{ kind: 'same-owner-canonical'; hotWheat: number; coldWheat: number }> |
       Readonly<{ kind: 'unknown' }>;
}>;

type SourceRead = Current | Readonly<{ kind: 'unknown' }>;
type UnitRef = Readonly<{
  issueSeq: number; ordinal: 1 | 2; pickupRequest: string; pickupVisit: number;
}>;
type Proposal = Readonly<{
  kind: 'proposal-only'; scope: Scope; seat: object; version: object;
  firstMillOrder: string; orderVersion: object; keeperVersion: object;
  request: string; origin: string; publishedThrough: number;
  expectedOwnWheat: number; inventoryDelta: 0;
  west: readonly [UnitRef, UnitRef]; east: readonly [UnitRef, UnitRef]; seed: UnitRef;
}>;
type Result = Proposal |
  Readonly<{ kind: 'unknown'; reason: 'scope' | 'desk' | 'order' | 'ledger' | 'original-units' | 'bag' }> |
  Readonly<{ kind: 'already-recorded' }> |
  Readonly<{ kind: 'need-original-wheat'; missing: number }>;

const key = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const reference = (v: unknown): v is object => v !== null && typeof v === 'object';
const unknown = (reason: Extract<Result, { kind: 'unknown' }>['reason']): Result =>
  Object.freeze({ kind: 'unknown', reason });
function sameScope(a: Scope, b: Scope) {
  return a.installation === b.installation && a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch &&
    a.contentRevision === b.contentRevision && a.roomId === b.roomId && a.mapVersion === b.mapVersion &&
    a.fieldRevision === b.fieldRevision && a.actorId === b.actorId && a.visit === b.visit;
}
function verifiedDesk(desk: Current['desk']) {
  const [x, y] = ORCHARD_NODES.farm;
  const marker = ORCHARD_SITES.farmLedger;
  return desk.intactDryAndReachable === true && desk.z === 0 && Number.isFinite(desk.x) &&
    Number.isFinite(desk.y) && Math.floor(desk.x) === x && Math.floor(desk.y) === y &&
    desk.markerX === marker.at[0] && desk.markerY === marker.at[1] && desk.itemId === marker.obj;
}

/**
 * The future writer must compare the same original scope, admission, version
 * and five free units plus the real keeper and accepted-order versions inside
 * the original write and reserve all five together. A confirmed stored replay
 * is the original writer's job, never a newly generated proposal.
 * Until every actual sow checks the same custody state, the live split must
 * stay closed. Only if the native reservation commits do those five stop
 * being free for ordinary sowing; this module never changes their state.
 */
export function planOriginalOrchardFirstGrainSplit(expected: Expected, read: SourceRead): Result {
  if (read.kind !== 'current-native') return unknown('ledger');
  const { scope, root, bag, desk, order } = read;
  if (!sameScope(expected.scope, scope) || expected.seat !== read.seat ||
      !reference(expected.seat) || !reference(read.version) ||
      ![scope.installation, scope.worldSaveId, scope.saveEpoch, scope.roomId, scope.actorId].every(key) ||
      !scope.roomId.startsWith('r2:orchard:') || !count(scope.visit) || scope.visit < 2 ||
      scope.mapVersion !== ORCHARD_MAP || scope.fieldRevision !== ORCHARD_FIELDS ||
      scope.contentRevision !== R2_REGION_CONTENT_REVISION) return unknown('scope');
  const keeper = desk.keeper;
  if (!verifiedDesk(desk) || keeper?.kind !== 'current-original-j-keeper' ||
      !key(keeper.personId) || keeper.roomId !== scope.roomId ||
      !reference(keeper.version)) return unknown('desk');
  if (!key(expected.request) || !key(expected.firstMillOrder) ||
      order.kind !== 'own-accepted-first-mill' || order.key !== expected.firstMillOrder ||
      order.actorId !== scope.actorId || order.visit !== scope.visit ||
      !reference(order.version)) return unknown('order');
  if (read.split === 'recorded') return Object.freeze({ kind: 'already-recorded' });
  if (read.split !== 'unassigned' || root.kind !== 'published-original-first-sow' ||
      ![root.origin, root.gatherRequest, root.firstSowRequest].every(key) ||
      root.gatherRequest === root.firstSowRequest ||
      !count(root.publishedThrough) || root.publishedThrough < 1) return unknown('ledger');
  if (bag.kind !== 'same-owner-canonical' || !count(bag.hotWheat) ||
      bag.hotWheat !== bag.coldWheat) return unknown('bag');

  if (!Array.isArray(read.units)) return unknown('original-units');
  const free: UnitRef[] = [];
  const pairs = new Map<number, { request: string; visit: number; first: boolean; second: boolean }>();
  const requests = new Set([root.gatherRequest, root.firstSowRequest]);
  for (const u of read.units) {
    if (u.installation !== scope.installation || u.origin !== root.origin || u.actorId !== scope.actorId ||
        u.roomId !== scope.roomId || !count(u.issueSeq) || u.issueSeq < 3 || u.issueSeq > root.publishedThrough ||
        !count(u.pickupVisit) || u.pickupVisit < 2 || u.pickupVisit > scope.visit || !key(u.pickupRequest) ||
        (u.ordinal !== 1 && u.ordinal !== 2) ||
        (u.state !== 'free-in-own-bag' && u.state !== 'sown')) return unknown('original-units');
    let pair = pairs.get(u.issueSeq);
    if (!pair) {
      if (requests.has(u.pickupRequest)) return unknown('original-units');
      requests.add(u.pickupRequest);
      pair = { request: u.pickupRequest, visit: u.pickupVisit, first: false, second: false };
      pairs.set(u.issueSeq, pair);
    }
    if (pair.request !== u.pickupRequest || pair.visit !== u.pickupVisit ||
        (u.ordinal === 1 ? pair.first : pair.second)) return unknown('original-units');
    if (u.ordinal === 1) pair.first = true;
    else pair.second = true;
    if (u.state === 'free-in-own-bag') free.push(Object.freeze({
      issueSeq: u.issueSeq, ordinal: u.ordinal, pickupRequest: u.pickupRequest, pickupVisit: u.pickupVisit,
    }));
  }
  for (const pair of pairs.values()) if (!pair.first || !pair.second) return unknown('original-units');
  if (free.length !== bag.hotWheat) return unknown('bag');
  if (free.length < 5) return Object.freeze({ kind: 'need-original-wheat', missing: 5 - free.length });
  free.sort((a, b) => a.issueSeq - b.issueSeq || a.ordinal - b.ordinal);
  return Object.freeze({
    kind: 'proposal-only', scope: Object.freeze({ ...scope }), seat: read.seat, version: read.version,
    firstMillOrder: expected.firstMillOrder, orderVersion: order.version, keeperVersion: keeper.version,
    request: expected.request, origin: root.origin, publishedThrough: root.publishedThrough,
    expectedOwnWheat: free.length, inventoryDelta: 0,
    west: Object.freeze([free[0]!, free[1]!] as const),
    east: Object.freeze([free[2]!, free[3]!] as const),
    seed: free[4]!,
  });
}

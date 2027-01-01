/**
 * Personal first-curtain journal for the separately selected Dawn waterline edition.
 * No old Dawn phase, general quest writer, inventory, rewards or crossing keys.
 * Pure catalog + canonical parser. Parsing a row grants no file, player, NPC,
 * current-body, physical evidence, commit or first-shift action authority.
 */
export const DAWN_TWO_WATERLINE_MAP_VERSION = 'dawn-town-two-waterlines@1';
export const DAWN_TWO_WATERLINE_FIXED_ID = 'dawn-town:empty-bucket';
export const DAWN_TWO_WATERLINE_JOURNAL_TABLE = 'r2_dawn_own_two_waterlines_v1';
export const DAWN_TWO_WATERLINE_JOURNAL_DDL =
  'CREATE TABLE r2_dawn_own_two_waterlines_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit=0),body TEXT NOT NULL) STRICT';
export const DAWN_TWO_WATERLINE_JOURNAL_EMPTY_BODY =
  '{"a":null,"b":null,"office":null,"pending":null}';

export type DawnTwoWaterlineActionName = 'read-a' | 'read-b' | 'report-at-office';
export type DawnTwoWaterlineAction = Readonly<{
  ref: string; attemptEpoch: string;
}> & (Readonly<{ action: 'read-a' | 'read-b' }> |
  Readonly<{ action: 'report-at-office'; aWet: boolean; bWet: boolean }>);
export type DawnTwoWaterlineOwnScope = Readonly<{
  worldSaveId: string; saveEpoch: string; ownerId: string; installation: string; visit: 0;
}>;
type Turn = Readonly<{
  ref: string; attemptEpoch: string; frame: number; tick: number; turnRef: string; bodyRef: string;
  terrainEpochRef: string;
}>;
type AReceipt = Turn & Readonly<{
  action: 'read-a'; line: 'A'; amount: number; threshold: 200; wet: boolean; sourceRef: string;
}>;
type BReceipt = Turn & Readonly<{
  action: 'read-b'; line: 'B'; amount: number; threshold: 600; wet: boolean; sourceRef: string;
}>;
export type DawnTwoWaterlineReadReceipt = AReceipt | BReceipt;
export type DawnTwoWaterlineOfficeReceipt = Turn & Readonly<{
  action: 'report-at-office'; aRef: string; bRef: string; aWet: boolean; bWet: boolean;
  issuerPersonRef: string; assignmentRef: string; assignmentGeneration: number; dutyRef: string; officeRef: string;
}>;
export type DawnTwoWaterlineReceipt = DawnTwoWaterlineReadReceipt | DawnTwoWaterlineOfficeReceipt;
export type DawnTwoWaterlineJournal = Readonly<{
  a: AReceipt | null; b: BReceipt | null; office: DawnTwoWaterlineOfficeReceipt | null;
  /** Retained intent, never a sample, office receipt, replay permit or success. */
  pending: DawnTwoWaterlineReceipt | null;
}>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const ref = (v: unknown): v is string => typeof v === 'string' && UUID.exec(v)?.[0] === v;
const word = (v: unknown): v is string => typeof v === 'string' && WORD.exec(v)?.[0] === v;
const natural = (v: unknown): v is number => typeof v === 'number' &&
  Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
const boolean = (v: unknown): v is boolean => typeof v === 'boolean';
function exact(v: unknown, keys: readonly string[]): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v) ||
      (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)) return false;
  return Reflect.ownKeys(v).length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(v, key);
    return d !== undefined && Object.hasOwn(d, 'value');
  });
}

export function parseDawnTwoWaterlineOwnScope(v: unknown): DawnTwoWaterlineOwnScope | null {
  try {
    if (!exact(v, ['worldSaveId', 'saveEpoch', 'ownerId', 'installation', 'visit'])) return null;
    const { worldSaveId, saveEpoch, ownerId, installation, visit } = v;
    return word(worldSaveId) && word(saveEpoch) && word(ownerId) && word(installation) && visit === 0 && !Object.is(visit, -0)
      ? Object.freeze({ worldSaveId, saveEpoch, ownerId, installation, visit }) : null;
  } catch { return null; }
}

export function parseDawnTwoWaterlineAction(v: unknown): DawnTwoWaterlineAction | null {
  try {
    if (exact(v, ['ref', 'attemptEpoch', 'action'])) {
      if (!ref(v.ref) || !word(v.attemptEpoch) || (v.action !== 'read-a' && v.action !== 'read-b')) return null;
      return Object.freeze({ ref: v.ref, attemptEpoch: v.attemptEpoch, action: v.action });
    }
    if (!exact(v, ['ref', 'attemptEpoch', 'action', 'aWet', 'bWet']) ||
        !ref(v.ref) || !word(v.attemptEpoch) || v.action !== 'report-at-office' ||
        !boolean(v.aWet) || !boolean(v.bWet)) return null;
    return Object.freeze({ ref: v.ref, attemptEpoch: v.attemptEpoch, action: v.action, aWet: v.aWet, bWet: v.bWet });
  } catch { return null; }
}

const turnKeys = ['action', 'ref', 'attemptEpoch', 'frame', 'tick', 'turnRef', 'bodyRef', 'terrainEpochRef'] as const;
const readKeys = [...turnKeys, 'line', 'amount', 'threshold', 'wet', 'sourceRef'] as const;
const officeKeys = [...turnKeys, 'aRef', 'bRef', 'aWet', 'bWet',
  'issuerPersonRef', 'assignmentRef', 'assignmentGeneration', 'dutyRef', 'officeRef'] as const;
function turn(v: Record<string, unknown>): Turn | null {
  const { ref: request, attemptEpoch, frame, tick, turnRef, bodyRef, terrainEpochRef } = v;
  return ref(request) && word(attemptEpoch) && natural(frame) && frame <= 0xffffffff && natural(tick) && tick === frame &&
    word(turnRef) && word(bodyRef) && word(terrainEpochRef)
    ? { ref: request, attemptEpoch, frame, tick, turnRef, bodyRef, terrainEpochRef } : null;
}

function readSample(v: unknown): DawnTwoWaterlineReadReceipt | null {
  if (!exact(v, readKeys)) return null;
  const t = turn(v);
  const { action, line, amount, threshold, wet, sourceRef } = v;
  // The real fact is a positive current WATER reading. Missing/zero isn't dry.
  if (!t || !natural(amount) || amount < 1 || amount > 1000 || !word(sourceRef)) return null;
  if (action === 'read-a' && line === 'A' && threshold === 200 && wet === (amount >= threshold))
    return Object.freeze({ action, ...t, line, amount, threshold, wet, sourceRef });
  if (action === 'read-b' && line === 'B' && threshold === 600 && wet === (amount >= threshold))
    return Object.freeze({ action, ...t, line, amount, threshold, wet, sourceRef });
  return null;
}
function readOffice(v: unknown): DawnTwoWaterlineOfficeReceipt | null {
  if (!exact(v, officeKeys)) return null;
  const t = turn(v);
  const { action, aRef, bRef, aWet, bWet, issuerPersonRef, assignmentRef, assignmentGeneration, dutyRef, officeRef } = v;
  if (!t || action !== 'report-at-office' || !ref(aRef) || !ref(bRef) || aRef === bRef ||
      !boolean(aWet) || !boolean(bWet) || !word(issuerPersonRef) || !word(assignmentRef) ||
      !natural(assignmentGeneration) || assignmentGeneration < 1 || !word(dutyRef) || !word(officeRef)) return null;
  return Object.freeze({ action, ...t, aRef, bRef, aWet, bWet, issuerPersonRef, assignmentRef, assignmentGeneration, dutyRef, officeRef });
}
function refsDistinct(a: DawnTwoWaterlineReceipt, b: DawnTwoWaterlineReceipt): boolean {
  // This selected same-file cold continuation preserves the native clock.
  // Distinct original feet cannot produce different samples at one frame,
  // even if a later genuine reconnect has minted a new body generation.
  return a.ref !== b.ref && a.turnRef !== b.turnRef && a.frame !== b.frame;
}
function pair(a: AReceipt, b: BReceipt): boolean {
  return refsDistinct(a,b) && a.terrainEpochRef === b.terrainEpochRef && a.sourceRef !== b.sourceRef;
}
function accepts(office: DawnTwoWaterlineOfficeReceipt, a: AReceipt, b: BReceipt): boolean {
  return pair(a,b) && refsDistinct(office,a) && refsDistinct(office,b) &&
    office.frame > a.frame && office.frame > b.frame &&
    office.terrainEpochRef === a.terrainEpochRef &&
    office.aRef === a.ref && office.bRef === b.ref && office.aWet === a.wet && office.bWet === b.wet;
}
function canAppend(s: DawnTwoWaterlineJournal, receipt: DawnTwoWaterlineReceipt): boolean {
  if (s.office) return false;
  if (receipt.action === 'read-a') return s.a === null && (s.b === null || pair(receipt, s.b));
  if (receipt.action === 'read-b') return s.b === null && (s.a === null || pair(s.a, receipt));
  return s.a !== null && s.b !== null && accepts(receipt, s.a, s.b);
}

export function parseDawnTwoWaterlineJournal(rawBody: unknown): DawnTwoWaterlineJournal | null {
  if (typeof rawBody !== 'string' || rawBody.length > 12_288) return null;
  try {
    const data: unknown = JSON.parse(rawBody);
    if (!exact(data, ['a', 'b', 'office', 'pending'])) return null;
    const a = data.a === null ? null : readSample(data.a);
    const b = data.b === null ? null : readSample(data.b);
    const office = data.office === null ? null : readOffice(data.office);
    const pending = data.pending === null ? null : readSample(data.pending) ?? readOffice(data.pending);
    if ((data.a !== null && a?.action !== 'read-a') || (data.b !== null && b?.action !== 'read-b') ||
        (a !== null && a.action !== 'read-a') || (b !== null && b.action !== 'read-b') ||
        (data.office !== null && !office) || (data.pending !== null && !pending)) return null;
    if (a && b && !pair(a,b) || office && (!a || !b || !accepts(office,a,b))) return null;
    const s: DawnTwoWaterlineJournal = Object.freeze({ a, b, office, pending });
    if (pending && !canAppend(s,pending)) return null;
    // Canonical JSON rejects unknown keys, duplicates, coercion and alternate
    // encodings. Bad/missing storage is a refusal, never a new empty journal.
    return JSON.stringify(s) === rawBody ? s : null;
  } catch { return null; }
}

/** The selected native file must supply its positively proved current or
 * terminal frame/tick. Parsed historical bytes are facts at their own frame;
 * a future receipt or a clock mismatch is not eligible history. No authority. */
export function hasDawnTwoWaterlineJournalFrameBound(
  state: DawnTwoWaterlineJournal, frame: unknown, tick: unknown,
): boolean {
  if (!natural(frame) || frame > 0xffffffff || !natural(tick) || tick !== frame) return false;
  return [state.a,state.b,state.office,state.pending].every(r => r===null ||
    natural(r.frame) && r.frame<=frame && natural(r.tick) && r.tick===r.frame);
}

export function dawnTwoWaterlineExactRequest(receipt: DawnTwoWaterlineReceipt, action: DawnTwoWaterlineAction): boolean {
  if (receipt.ref !== action.ref || receipt.attemptEpoch !== action.attemptEpoch || receipt.action !== action.action)
    return false;
  return receipt.action !== 'report-at-office' ||
    action.action === 'report-at-office' && receipt.aWet === action.aWet && receipt.bWet === action.bWet;
}

/** No write or authority. Use only with a real native owner/phase proof. */
export function prepareDawnTwoWaterlineJournal(
  before: DawnTwoWaterlineJournal, evidence: unknown,
): DawnTwoWaterlineJournal | null {
  try {
    if (before.pending !== null) return null;
    const pending = readSample(evidence) ?? readOffice(evidence);
    if (!pending || !canAppend(before,pending)) return null;
    return parseDawnTwoWaterlineJournal(JSON.stringify({
      a: before.a, b: before.b, office: before.office, pending,
    }));
  } catch { return null; }
}

/** Not a replay API. An actual one-use warm native commit ticket is mandatory. */
export function appendDawnTwoWaterlinePreparedJournal(before: DawnTwoWaterlineJournal): DawnTwoWaterlineJournal | null {
  const p = before.pending;
  if (!p || !canAppend(before,p)) return null;
  return parseDawnTwoWaterlineJournal(JSON.stringify({
    a: p.action === 'read-a' ? p : before.a,
    b: p.action === 'read-b' ? p : before.b,
    office: p.action === 'report-at-office' ? p : before.office, pending: null,
  }));
}

/**
 * Useful as a second narrow guard inside the actual Driver authorizer. This
 * verifies only the canonically allowed row change and exact authorized
 * command shape. It does not mint a warm ticket or authorize a cold append.
 */
export function hasDawnTwoWaterlineExactJournalCas(
  beforeBody: unknown, nextBody: unknown, actualAction: unknown,
): boolean {
  const action=parseDawnTwoWaterlineAction(actualAction);
  const before=parseDawnTwoWaterlineJournal(beforeBody), after=parseDawnTwoWaterlineJournal(nextBody);
  if (!action || !before || !after) return false;
  if (before.pending !== null) {
    const exact=appendDawnTwoWaterlinePreparedJournal(before);
    return dawnTwoWaterlineExactRequest(before.pending,action) &&
      exact !== null && JSON.stringify(exact)===nextBody;
  }
  if (after.pending===null || !dawnTwoWaterlineExactRequest(after.pending,action)) return false;
  const exact=prepareDawnTwoWaterlineJournal(before,after.pending);
  return exact !== null && JSON.stringify(exact)===nextBody;
}

/** Redacted consumer projection, never proof of authorized or durable read. */
export function projectDawnTwoWaterlineCommittedReceipt(receipt: DawnTwoWaterlineReceipt) {
  const { ref, attemptEpoch, frame } = receipt;
  return receipt.action === 'report-at-office'
    ? Object.freeze({ ref, attemptEpoch, frame, aRef: receipt.aRef, bRef: receipt.bRef })
    : Object.freeze({ ref, attemptEpoch, frame, amount: receipt.amount, threshold: receipt.threshold, wet: receipt.wet });
}
export function projectDawnTwoWaterlineCommittedProgress(s: DawnTwoWaterlineJournal) {
  const sample = (r: DawnTwoWaterlineReadReceipt | null) => r ? Object.freeze({
    ref: r.ref, attemptEpoch: r.attemptEpoch, frame: r.frame, amount: r.amount, threshold: r.threshold, wet: r.wet,
  }) : null;
  return Object.freeze({
    a: sample(s.a), b: sample(s.b),
    office: s.office ? Object.freeze({
      ref: s.office.ref, attemptEpoch: s.office.attemptEpoch, frame: s.office.frame, aRef: s.office.aRef, bRef: s.office.bRef,
    }) : null,
    firstShiftEligible: s.office !== null, awaitingExactReadback: s.pending !== null,
  });
}

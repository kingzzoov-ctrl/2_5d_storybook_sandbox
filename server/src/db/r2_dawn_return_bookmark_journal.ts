/**
 * Canonical, personal return-landmark and local-bookmark journal for the
 * separately selected Dawn file. Neither a parsed receipt nor its predecessor
 * proves native ownership, physical observation, a commit, light or crossing.
 */
import {
  hasDawnPostalFirstCurtain, parseDawnPostalJournal,
  type DawnPostalReceipt,
} from './r2_dawn_postal_shift_journal.ts';
import {
  parseDawnTwoWaterlineJournal,
} from './r2_dawn_two_waterline_journal.ts';

export const DAWN_BOOKMARK_FIXED_ID = 'dawn-town:first-return-bookmark';
export const DAWN_BOOKMARK_TABLE = 'r2_dawn_own_return_bookmark_v1';
export const DAWN_BOOKMARK_DDL =
  'CREATE TABLE r2_dawn_own_return_bookmark_v1(slot INTEGER PRIMARY KEY CHECK(slot=1),world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,owner_id TEXT NOT NULL,installation TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit=0),body TEXT NOT NULL) STRICT';
export const DAWN_BOOKMARK_EMPTY_BODY = '{"lamp":null,"bookmark":null,"pending":null}';

export type DawnBookmarkSite = 'lamp' | 'west';
export type DawnBookmarkActionName = 'read-lamp' | 'keep-bookmark';
export type DawnBookmarkAction = Readonly<{
  action: DawnBookmarkActionName; ref: string; attemptEpoch: string;
}>;
type ReceiptHead = Readonly<{
  ref: string; attemptEpoch: string; frame: number; tick: number;
  turnRef: string; bodyRef: string; terrainEpochRef: string;
  officeReceiptRef: string; deliveryReceiptRef: string; letterRef: string;
  relayStationRef: string; siteRef: string;
}>;
export type DawnBookmarkLampReceipt = ReceiptHead & Readonly<{action: 'read-lamp'; site: 'lamp'}>;
export type DawnBookmarkWestReceipt = ReceiptHead & Readonly<{action: 'keep-bookmark'; site: 'west'; lampRef: string}>;
export type DawnBookmarkReceipt = DawnBookmarkLampReceipt | DawnBookmarkWestReceipt;
export type DawnBookmarkJournal = Readonly<{
  lamp: DawnBookmarkLampReceipt | null;
  bookmark: DawnBookmarkWestReceipt | null;
  /** This is an intent, not a local receipt or permission to retry or append. */
  pending: DawnBookmarkReceipt | null;
}>;
export type DawnBookmarkRequestLookup =
  Readonly<{status: 'committed'; receipt: DawnBookmarkReceipt}> |
  Readonly<{status: 'pending' | 'conflict' | 'missing'}>;
export type DawnBookmarkPriorScope = Readonly<{
  frame: number; tick: number; terrainEpochRef: string;
  dispatchStationRef: string; relayStationRef: string;
}>;
type Delivery = Extract<DawnPostalReceipt, {action: 'deliver-postal'}>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const TERRAIN = /^[0-9a-f]{64}$/;
const uuid = (v: unknown): v is string => typeof v === 'string' && UUID.exec(v)?.[0] === v;
const word = (v: unknown): v is string => typeof v === 'string' && WORD.exec(v)?.[0] === v;
const terrain = (v: unknown): v is string => typeof v === 'string' && TERRAIN.exec(v)?.[0] === v;
const clockPart = (v: unknown): v is number => typeof v === 'number' &&
  Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff && !Object.is(v, -0);

function exact(v: unknown, keys: readonly string[]): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v) ||
      (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)) return false;
  return Reflect.ownKeys(v).length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(v, key);
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
  });
}

/** A stable local landmark label, never a postal station or native witness. */
export function dawnBookmarkSiteRef(terrainEpochRef: unknown, site: unknown): string | null {
  return terrain(terrainEpochRef) && (site === 'lamp' || site === 'west')
    ? 'dawn-return-' + site + ':' + terrainEpochRef : null;
}

const actionKeys = ['action', 'ref', 'attemptEpoch'] as const;
export function parseDawnBookmarkAction(v: unknown): DawnBookmarkAction | null {
  try {
    if (!exact(v, actionKeys) || (v.action !== 'read-lamp' && v.action !== 'keep-bookmark') ||
        !uuid(v.ref) || !uuid(v.attemptEpoch)) return null;
    return Object.freeze({action: v.action, ref: v.ref, attemptEpoch: v.attemptEpoch});
  } catch { return null; }
}

const lampKeys = [...actionKeys, 'frame', 'tick', 'turnRef', 'bodyRef', 'terrainEpochRef',
  'officeReceiptRef', 'deliveryReceiptRef', 'letterRef', 'relayStationRef', 'siteRef', 'site'] as const;
const westKeys = [...lampKeys, 'lampRef'] as const;
function readReceipt(v: unknown): DawnBookmarkReceipt | null {
  if (!exact(v, lampKeys) && !exact(v, westKeys)) return null;
  const west = Object.hasOwn(v, 'lampRef');
  const {action, ref, attemptEpoch, frame, tick, turnRef, bodyRef, terrainEpochRef,
    officeReceiptRef, deliveryReceiptRef, letterRef, relayStationRef, siteRef, site} = v;
  if (!uuid(ref) || !uuid(attemptEpoch) || !clockPart(frame) || !clockPart(tick) || tick !== frame ||
      !uuid(turnRef) || !word(bodyRef) || !terrain(terrainEpochRef) || !uuid(officeReceiptRef) ||
      !uuid(deliveryReceiptRef) || !uuid(letterRef) || !uuid(relayStationRef) || typeof siteRef !== 'string' ||
      siteRef !== dawnBookmarkSiteRef(terrainEpochRef, site) ||
      ref === turnRef || [officeReceiptRef, deliveryReceiptRef, letterRef, relayStationRef].some(id => id === ref || id === turnRef)) return null;
  const common = {ref, attemptEpoch, frame, tick, turnRef, bodyRef, terrainEpochRef,
    officeReceiptRef, deliveryReceiptRef, letterRef, relayStationRef, siteRef};
  if (!west && action === 'read-lamp' && site === 'lamp') return Object.freeze({action, ...common, site});
  const lampRef = west ? v.lampRef : null;
  if (west && action === 'keep-bookmark' && site === 'west' && uuid(lampRef) && lampRef !== ref && lampRef !== turnRef)
    return Object.freeze({action, ...common, site, lampRef});
  return null;
}

const parsed = new WeakSet<DawnBookmarkJournal>();
function followsLamp(lamp: DawnBookmarkLampReceipt, west: DawnBookmarkWestReceipt): boolean {
  return west.lampRef === lamp.ref && west.frame > lamp.frame &&
    west.ref !== lamp.ref && west.ref !== lamp.turnRef && west.turnRef !== lamp.ref && west.turnRef !== lamp.turnRef &&
    west.terrainEpochRef === lamp.terrainEpochRef && west.officeReceiptRef === lamp.officeReceiptRef &&
    west.deliveryReceiptRef === lamp.deliveryReceiptRef && west.letterRef === lamp.letterRef &&
    west.relayStationRef === lamp.relayStationRef && west.siteRef !== lamp.siteRef;
}
function canAppend(s: DawnBookmarkJournal, receipt: DawnBookmarkReceipt): boolean {
  if (s.bookmark !== null) return false;
  return receipt.action === 'read-lamp'
    ? s.lamp === null : s.lamp !== null && followsLamp(s.lamp, receipt);
}

export function parseDawnBookmarkJournal(raw: unknown): DawnBookmarkJournal | null {
  // Two fixed narrow receipt slots; this cannot encode an open-ended history.
  if (typeof raw !== 'string' || raw.length > 8192) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!exact(data, ['lamp', 'bookmark', 'pending'])) return null;
    const lamp = data.lamp === null ? null : readReceipt(data.lamp);
    const bookmark = data.bookmark === null ? null : readReceipt(data.bookmark);
    const pending = data.pending === null ? null : readReceipt(data.pending);
    if ((!lamp && data.lamp !== null) || (!bookmark && data.bookmark !== null) ||
        (!pending && data.pending !== null)) return null;
    if (lamp && lamp.action !== 'read-lamp') return null;
    if (bookmark && bookmark.action !== 'keep-bookmark') return null;
    if (bookmark && (!lamp || !followsLamp(lamp, bookmark))) return null;
    const state = Object.freeze({lamp, bookmark, pending});
    if ((pending && !canAppend(state, pending)) || JSON.stringify(state) !== raw) return null;
    parsed.add(state);
    return state;
  } catch { return null; }
}

function readBoundHistory(rawCurtain: unknown, rawPostal: unknown, scope: DawnBookmarkPriorScope) {
  try {
    const {frame, tick, terrainEpochRef, dispatchStationRef, relayStationRef} = scope;
    if (!clockPart(frame) || !clockPart(tick) || tick !== frame || !terrain(terrainEpochRef) ||
        !uuid(dispatchStationRef) || !uuid(relayStationRef) || dispatchStationRef === relayStationRef) return null;
    const curtain = parseDawnTwoWaterlineJournal(rawCurtain), postal = parseDawnPostalJournal(rawPostal);
    if (!curtain || !postal || !hasDawnPostalFirstCurtain(postal, rawCurtain, frame, tick)) return null;
    const curtainRows = [curtain.a, curtain.b, curtain.office, curtain.pending];
    if (curtainRows.some(e => e !== null && e.terrainEpochRef !== terrainEpochRef)) return null;
    const postalSite = (e: DawnPostalReceipt) => e.terrainEpochRef === terrainEpochRef &&
      e.stationRef === (e.station === 'office' ? 'dawn-postal-office:' + terrainEpochRef :
        e.station === 'dispatch' ? dispatchStationRef : relayStationRef);
    if (!postal.events.every(postalSite) || (postal.pending !== null && !postalSite(postal.pending))) return null;
    return {curtain, postal, curtainRows, frame, terrainEpochRef, dispatchStationRef, relayStationRef};
  } catch { return null; }
}
function committedDelivery(prior: NonNullable<ReturnType<typeof readBoundHistory>>): Delivery | null {
  const {curtain, postal} = prior;
  const office = curtain.office, last = postal.events.at(-1);
  return curtain.a && curtain.b && office && curtain.pending === null && postal.pending === null &&
    postal.slot.custody === 'relay' && last?.action === 'deliver-postal' &&
    last.letterRef === postal.slot.letterRef && last.officeReceiptRef === office.ref &&
    last.stationRef === prior.relayStationRef ? last : null;
}

/**
 * Positive parsed predecessor, not authority. The caller must obtain all three
 * raw bindings and exact installed station refs from the same current file,
 * and previously prove the original incumbent/physical historic lineage.
 */
export function readDawnBookmarkPostalDelivery(
  rawCurtain: unknown, rawPostal: unknown, scope: DawnBookmarkPriorScope,
): Delivery | null {
  const prior = readBoundHistory(rawCurtain, rawPostal, scope);
  return prior === null ? null : committedDelivery(prior);
}

/** An empty local row may coexist with a normal pending earlier-stage
 * journal. A nonempty row requires both complete, exact predecessor histories.
 * The native file, owner, turn and site witnesses are independently required. */
export function hasDawnBookmarkPrerequisites(
  s: DawnBookmarkJournal, rawCurtain: unknown, rawPostal: unknown, scope: DawnBookmarkPriorScope,
): boolean {
  if (!parsed.has(s)) return false;
  const prior = readBoundHistory(rawCurtain, rawPostal, scope);
  if (prior === null) return false;
  if (!s.lamp && !s.bookmark && !s.pending) return true;
  const arrival = committedDelivery(prior);
  if (arrival === null) return false;
  const used = new Set([prior.dispatchStationRef, prior.relayStationRef, arrival.letterRef]);
  for (const e of prior.curtainRows) if (e) { used.add(e.ref); used.add(e.turnRef); }
  for (const e of prior.postal.events) { used.add(e.ref); used.add(e.turnRef); }
  return [s.lamp, s.bookmark, s.pending].every(e => e === null ||
    e.frame > arrival.frame && e.frame <= prior.frame && e.terrainEpochRef === prior.terrainEpochRef &&
    e.officeReceiptRef === arrival.officeReceiptRef && e.deliveryReceiptRef === arrival.ref &&
    e.letterRef === arrival.letterRef && e.relayStationRef === arrival.stationRef &&
    !used.has(e.ref) && !used.has(e.turnRef));
}

export function dawnBookmarkExactRequest(r: DawnBookmarkReceipt, a: DawnBookmarkAction): boolean {
  return r.action === a.action && r.ref === a.ref && r.attemptEpoch === a.attemptEpoch;
}
export function prepareDawnBookmarkJournal(
  before: DawnBookmarkJournal, evidence: unknown,
): DawnBookmarkJournal | null {
  try {
    if (!parsed.has(before) || before.pending !== null) return null;
    const pending = readReceipt(evidence);
    if (!pending || !canAppend(before, pending)) return null;
    return parseDawnBookmarkJournal(JSON.stringify({lamp: before.lamp, bookmark: before.bookmark, pending}));
  } catch { return null; }
}
/** The native caller still needs the unique exact warm ticket and stage. */
export function appendDawnBookmarkPreparedJournal(before: DawnBookmarkJournal): DawnBookmarkJournal | null {
  if (!parsed.has(before) || before.pending === null || !canAppend(before, before.pending)) return null;
  const pending = before.pending;
  return parseDawnBookmarkJournal(JSON.stringify({
    lamp: pending.action === 'read-lamp' ? pending : before.lamp,
    bookmark: pending.action === 'keep-bookmark' ? pending : before.bookmark,
    pending: null,
  }));
}
/** Byte-exact transition grammar; no SQL, actual turn, or write authority. */
export function hasDawnBookmarkExactJournalCas(beforeRaw: unknown, nextRaw: unknown, actionRaw: unknown): boolean {
  const action = parseDawnBookmarkAction(actionRaw), before = parseDawnBookmarkJournal(beforeRaw),
    next = parseDawnBookmarkJournal(nextRaw);
  if (!action || !before || !next) return false;
  if (before.pending) {
    const appended = appendDawnBookmarkPreparedJournal(before);
    return dawnBookmarkExactRequest(before.pending, action) && appended !== null && JSON.stringify(appended) === nextRaw;
  }
  if (!next.pending || !dawnBookmarkExactRequest(next.pending, action)) return false;
  const prepared = prepareDawnBookmarkJournal(before, next.pending);
  return prepared !== null && JSON.stringify(prepared) === nextRaw;
}

export function lookupDawnBookmarkRequest(s: DawnBookmarkJournal, input: unknown): DawnBookmarkRequestLookup | null {
  const action = parseDawnBookmarkAction(input);
  if (!parsed.has(s) || !action) return null;
  const original = s.lamp?.ref === action.ref ? s.lamp : s.bookmark?.ref === action.ref ? s.bookmark : null;
  if (original) return dawnBookmarkExactRequest(original, action)
    ? Object.freeze({status: 'committed', receipt: original}) : Object.freeze({status: 'conflict'});
  if (s.pending?.ref === action.ref) return Object.freeze({
    status: dawnBookmarkExactRequest(s.pending, action) ? 'pending' : 'conflict',
  });
  return Object.freeze({status: 'missing'});
}

type ReceiptProjectionHead = Readonly<Pick<ReceiptHead,
  'ref' | 'attemptEpoch' | 'frame' | 'officeReceiptRef' | 'deliveryReceiptRef' | 'letterRef' | 'relayStationRef' | 'siteRef'>>;
export type DawnBookmarkLampProjection = ReceiptProjectionHead & Readonly<{action: 'read-lamp'; site: 'lamp'}>;
export type DawnBookmarkWestProjection = ReceiptProjectionHead & Readonly<{action: 'keep-bookmark'; site: 'west'; lampRef: string}>;
export type DawnBookmarkReceiptProjection = DawnBookmarkLampProjection | DawnBookmarkWestProjection;
export function projectDawnBookmarkReceipt(r: DawnBookmarkLampReceipt): DawnBookmarkLampProjection;
export function projectDawnBookmarkReceipt(r: DawnBookmarkWestReceipt): DawnBookmarkWestProjection;
export function projectDawnBookmarkReceipt(r: DawnBookmarkReceipt): DawnBookmarkReceiptProjection;
export function projectDawnBookmarkReceipt(r: DawnBookmarkReceipt): DawnBookmarkReceiptProjection {
  const {ref, attemptEpoch, frame, officeReceiptRef, deliveryReceiptRef, letterRef, relayStationRef, siteRef} = r;
  const head = {ref, attemptEpoch, frame, officeReceiptRef, deliveryReceiptRef, letterRef, relayStationRef, siteRef};
  return r.action === 'read-lamp'
    ? Object.freeze({action: r.action, ...head, site: r.site})
    : Object.freeze({action: r.action, ...head, site: r.site, lampRef: r.lampRef});
}
export function projectDawnBookmarkProgress(s: DawnBookmarkJournal) {
  return parsed.has(s) ? Object.freeze({
    lamp: s.lamp ? projectDawnBookmarkReceipt(s.lamp) : null,
    bookmark: s.bookmark ? projectDawnBookmarkReceipt(s.bookmark) : null,
    awaitingExactReadback: s.pending !== null,
  }) : null;
}

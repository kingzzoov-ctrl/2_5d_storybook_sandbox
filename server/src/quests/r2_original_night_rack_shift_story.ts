import { KILN_ARCHIVE_RECORDS } from '../world/chapters/night_kiln_scene.ts';
import {
  KILN_SHIFT_CRATE, KILN_SHIFT_STORY_KEY, KILN_SHIFT_STORY_MAP, KILN_SHIFT_TEXT,
} from '../world/chapters/night_kiln_shift_story_scene.ts';

export const R2_NIGHT_OLD_STORY_MAP = KILN_SHIFT_STORY_MAP;
export const R2_NIGHT_OLD_REHEARSAL_KEY = KILN_SHIFT_STORY_KEY;
export const R2_NIGHT_OLD_STORY_TEXT = Object.freeze({
  title: KILN_SHIFT_TEXT.title,
  bulletin: KILN_SHIFT_TEXT.bulletin,
  discover: KILN_SHIFT_TEXT.discover,
  rack: KILN_SHIFT_TEXT.routes.rack,
  origin: KILN_SHIFT_TEXT.origin,
  conclusion: KILN_SHIFT_TEXT.conclusion,
});

function storyFact<O extends string, const P extends Readonly<Record<string, string | number>>>(op: O, payload: P) {
  return Object.freeze({ op, payload: Object.freeze(payload) });
}

// These are authored values, not evidence that any native action occurred.
const factsByAction = Object.freeze({
  'accept-rack': storyFact('accept-rack', { route: 'rack' }),
  'inspect-dark-socket': storyFact('inspect-dark-socket', { marker: '无灯·横槽' }),
  'inspect-well-signs': storyFact('inspect-well-signs', { marker: '回井灯·双风片' }),
  'take-crate': storyFact('take-crate', { slot: 0, style: 'solo', before: KILN_SHIFT_CRATE, after: 0 }),
  'mark-crate': storyFact('mark-crate', { mark: '右缺口' }),
  'deliver-crate': storyFact('deliver-crate', { slot: 0, before: 0, after: KILN_SHIFT_CRATE }),
  'confirm-return': storyFact('confirm-return', { marker: '回井灯·双风片' }),
  'read-manual': storyFact('read-manual', KILN_ARCHIVE_RECORDS.manual),
  'read-handoff': storyFact('read-handoff', KILN_ARCHIVE_RECORDS.handoff),
  'file-story': storyFact('file-story', { key: KILN_SHIFT_STORY_KEY, answer: 'confirm-return-first' }),
});
export const R2_NIGHT_OLD_STORY_ACTION_LIMIT = Object.keys(factsByAction).length;

export type R2NightOldAction = keyof typeof factsByAction;
export type R2NightOldStoryFact = (typeof factsByAction)[R2NightOldAction];
export type R2NightOldActionPayload<O extends R2NightOldAction> = (typeof factsByAction)[O]['payload'];
export type R2NightOldStoryStage =
  | 'notice' | 'trace' | 'pick-up' | 'safe-shift' | 'return-to-well'
  | 'compare-records' | 'file-own-copy' | 'filed';
export type R2NightOldCrateState = 'stock' | 'held' | 'checked' | 'rack';

export interface R2NightOldStoryProgress {
  readonly stage: R2NightOldStoryStage;
  readonly darkSeen: boolean;
  readonly wellSeen: boolean;
  /** Checked describes the same held empty prop; it is not a terrain change. */
  readonly crateState: R2NightOldCrateState;
  readonly returnConfirmed: boolean;
  readonly manual: typeof KILN_ARCHIVE_RECORDS.manual | null;
  readonly handoff: typeof KILN_ARCHIVE_RECORDS.handoff | null;
  /** Input positions only. The journal supplies actual receipt identities. */
  readonly takenIndex: number | null;
  readonly deliveredIndex: number | null;
  readonly manualIndex: number | null;
  readonly handoffIndex: number | null;
  readonly filedIndex: number | null;
  /** Logical possibilities only; the actual current site must still be proven. */
  readonly operations: readonly R2NightOldAction[];
}

export function isR2NightOldAction(value: unknown): value is R2NightOldAction {
  return typeof value === 'string' && Object.hasOwn(factsByAction, value);
}

/** The single authored payload for a successful exact operation, not a permit.
 * A caller must prove the same selected native actor, original site, actual
 * prop/custody and same-file receipt; file-story also needs the actual answer.
 */
export function r2NightOldActionFact<O extends R2NightOldAction>(op: O): (typeof factsByAction)[O] {
  if (!isR2NightOldAction(op)) throw new Error('Unknown original Night Kiln rack action');
  return factsByAction[op];
}

function isPlainRecord(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function ownData(record: object, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(record, key);
  return d?.enumerable === true && Object.hasOwn(d, 'value') ? d.value : undefined;
}
function samePayload(input: unknown, canonical: Readonly<Record<string, string | number>>): boolean {
  if (!isPlainRecord(input)) return false;
  const wanted = Object.entries(canonical);
  return Reflect.ownKeys(input).length === wanted.length &&
    wanted.every(([key, value]) => Object.is(ownData(input, key), value));
}

/** Exact envelope only. No accessors, alias payloads, alternate crate,
 * synthetic history or a wrong story answer can become positive facts.
 */
export function validateR2NightOldStoryFact(value: unknown): R2NightOldStoryFact | null {
  try {
    if (!isPlainRecord(value) || Reflect.ownKeys(value).length !== 2) return null;
    const op = ownData(value, 'op');
    if (!isR2NightOldAction(op)) return null;
    const fact = factsByAction[op];
    return samePayload(ownData(value, 'payload'), fact.payload) ? fact : null;
  } catch {
    return null;
  }
}

interface Prefix {
  accepted: boolean;
  darkSeen: boolean;
  wellSeen: boolean;
  takenIndex: number | null;
  checked: boolean;
  deliveredIndex: number | null;
  returnConfirmed: boolean;
  manualIndex: number | null;
  handoffIndex: number | null;
  filedIndex: number | null;
}

function nextLogical(s: Readonly<Prefix>): R2NightOldAction[] {
  if (!s.accepted) return ['accept-rack'];
  if (!s.darkSeen && !s.wellSeen) return ['inspect-dark-socket', 'inspect-well-signs'];
  if (!s.darkSeen) return ['inspect-dark-socket'];
  if (!s.wellSeen) return ['inspect-well-signs'];
  if (s.takenIndex === null) return ['take-crate'];
  if (!s.checked) return ['mark-crate'];
  if (s.deliveredIndex === null) return ['deliver-crate'];
  if (!s.returnConfirmed) return ['confirm-return'];
  if (s.manualIndex === null) return ['read-manual'];
  if (s.handoffIndex === null) return ['read-handoff'];
  if (s.filedIndex === null) return ['file-story'];
  return [];
}

function storyStage(s: Readonly<Prefix>): R2NightOldStoryStage {
  if (!s.accepted) return 'notice';
  if (!s.darkSeen || !s.wellSeen) return 'trace';
  if (s.takenIndex === null) return 'pick-up';
  if (s.deliveredIndex === null) return 'safe-shift';
  if (!s.returnConfirmed) return 'return-to-well';
  if (s.handoffIndex === null) return 'compare-records';
  return s.filedIndex === null ? 'file-own-copy' : 'filed';
}
function crateState(s: Readonly<Prefix>): R2NightOldCrateState {
  if (s.takenIndex === null) return 'stock';
  if (s.deliveredIndex !== null) return 'rack';
  return s.checked ? 'checked' : 'held';
}

/** Only reduce the native journal's already proven chronological facts.
 * A valid empty prefix is not proof of an existing empty journal or file.
 * Wrong, missing, duplicate, sparse or out-of-order rows stay invalid.
 * Repeat receipt lookup, notice viewing and position reads add no facts.
 */
export function reduceR2NightOldStory(facts: unknown): R2NightOldStoryProgress | null {
  try {
    if (!Array.isArray(facts)) return null;
    const count: unknown = Object.getOwnPropertyDescriptor(facts, 'length')?.value;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 ||
        count > R2_NIGHT_OLD_STORY_ACTION_LIMIT || Reflect.ownKeys(facts).length !== count + 1) return null;
    const s: Prefix = {
      accepted: false, darkSeen: false, wellSeen: false, takenIndex: null, checked: false,
      deliveredIndex: null, returnConfirmed: false, manualIndex: null, handoffIndex: null, filedIndex: null,
    };
    for (let i = 0; i < count; ++i) {
      const fact = validateR2NightOldStoryFact(ownData(facts, String(i)));
      if (fact === null || !nextLogical(s).includes(fact.op)) return null;
      switch (fact.op) {
        case 'accept-rack': s.accepted = true; break;
        case 'inspect-dark-socket': s.darkSeen = true; break;
        case 'inspect-well-signs': s.wellSeen = true; break;
        case 'take-crate': s.takenIndex = i; break;
        case 'mark-crate': s.checked = true; break;
        case 'deliver-crate': s.deliveredIndex = i; break;
        case 'confirm-return': s.returnConfirmed = true; break;
        case 'read-manual': s.manualIndex = i; break;
        case 'read-handoff':
          if (s.manualIndex === null || KILN_ARCHIVE_RECORDS.manual.version !== fact.payload.confirms) return null;
          s.handoffIndex = i;
          break;
        case 'file-story': s.filedIndex = i; break;
      }
    }
    return Object.freeze({
      stage: storyStage(s),
      darkSeen: s.darkSeen, wellSeen: s.wellSeen,
      crateState: crateState(s), returnConfirmed: s.returnConfirmed,
      manual: s.manualIndex === null ? null : KILN_ARCHIVE_RECORDS.manual,
      handoff: s.handoffIndex === null ? null : KILN_ARCHIVE_RECORDS.handoff,
      takenIndex: s.takenIndex, deliveredIndex: s.deliveredIndex,
      manualIndex: s.manualIndex, handoffIndex: s.handoffIndex, filedIndex: s.filedIndex,
      operations: Object.freeze(nextLogical(s)),
    });
  } catch {
    return null;
  }
}

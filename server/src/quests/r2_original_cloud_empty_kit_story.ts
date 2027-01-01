import type { CloudOwnOperation, CloudOwnProgress, CloudOwnShape } from '../../../shared/types/r2_original_cloud_empty_kit_private_play.ts';
import {
  CLOUD_DOCK_EVIDENCE, CLOUD_DOCK_MARKS, CLOUD_DOCK_SITES,
  type CloudDockCell,
} from '../world/chapters/cloud_cable_isles_scene.ts';

/** Author semantics only. The native journal must separately prove the actual
 * same owner, kit, file, receipt root, request, frame, site and commit. Neither
 * a pure prefix nor an authored site descriptor is such proof. */
export type R2CloudOldAction = CloudOwnOperation;
export type R2CloudOldShape = CloudOwnShape;
export type R2CloudOldSite = keyof typeof CLOUD_DOCK_SITES;
type R2CloudOldDock = keyof typeof CLOUD_DOCK_MARKS;
type R2CloudOldDockReading = NonNullable<CloudOwnProgress['wind']['observed']>;

export interface R2CloudOldStoryFact {
  readonly op: R2CloudOldAction;
  /** Claimed choice from an actual check request, never an observed label. */
  readonly shape: R2CloudOldShape | null;
}
export interface R2CloudOldSiteFact {
  readonly site: R2CloudOldSite;
  readonly at: CloudDockCell;
  readonly objectId: number;
  readonly shape: R2CloudOldShape | null;
  readonly label: string | null;
}
export interface R2CloudOldStoryProgress {
  readonly stage: Exclude<CloudOwnProgress['stage'], 'unknown'>;
  readonly wind: CloudOwnProgress['wind'];
  readonly lee: CloudOwnProgress['lee'];
  readonly returnLampChecked: boolean;
  /** Input indices only. The journal supplies its real sign/return identities. */
  readonly signedIndex: number | null;
  readonly returnedIndex: number | null;
  /** Logical possibilities only. The real current original station still gates each. */
  readonly operations: readonly R2CloudOldAction[];
}
export const R2_CLOUD_OLD_REHEARSAL_KEY = CLOUD_DOCK_EVIDENCE;

const siteByAction = Object.freeze({
  borrow: 'windDock',
  'observe-wind': 'windDock',
  'check-wind': 'windDock',
  'observe-lee': 'leeDock',
  'check-lee': 'leeDock',
  'check-return-lamp': 'returnBay',
  'sign-local': 'windDock',
  'return-signed-kit': 'windDock',
} as const satisfies Record<R2CloudOldAction, R2CloudOldSite>);

function originalSite(site: R2CloudOldSite, mark: R2CloudOldDockReading | null): R2CloudOldSiteFact {
  const { at, obj } = CLOUD_DOCK_SITES[site];
  return Object.freeze({ site, at, objectId: obj, shape: mark?.shape ?? null, label: mark?.label ?? null });
}
const siteFacts = Object.freeze({
  windDock: originalSite('windDock', CLOUD_DOCK_MARKS.windDock),
  leeDock: originalSite('leeDock', CLOUD_DOCK_MARKS.leeDock),
  // This original marker has no independent authored story text.
  returnBay: originalSite('returnBay', null),
} as const);

export function r2CloudOldActionSite(op: R2CloudOldAction): R2CloudOldSite {
  return siteByAction[op];
}

/** Server-only original mark data for comparing a real observation receipt. */
export function r2CloudOldSiteFact(site: R2CloudOldSite): R2CloudOldSiteFact {
  return siteFacts[site];
}

/** Decode one exact journal fact envelope; no state advance or default answer. */
export function validateR2CloudOldStoryFact(value: unknown): R2CloudOldStoryFact | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const own = Reflect.ownKeys(value);
  if (own.length !== 2 || !own.includes('op') || !own.includes('shape')) return null;
  const rawOp = Object.getOwnPropertyDescriptor(value, 'op');
  const rawShape = Object.getOwnPropertyDescriptor(value, 'shape');
  if (!rawOp || !rawShape || !('value' in rawOp) || !('value' in rawShape)) return null;
  const op: unknown = rawOp.value;
  const shape: unknown = rawShape.value;
  if (!isAction(op)) return null;
  if (op === 'check-wind' || op === 'check-lee') {
    if (shape !== 'fan-arrow' && shape !== 'stone-square') return null;
    return Object.freeze({ op, shape });
  }
  return shape === null ? Object.freeze({ op, shape: null }) : null;
}

function isAction(value: unknown): value is R2CloudOldAction {
  return typeof value === 'string' && Object.hasOwn(siteByAction, value);
}

interface Prefix {
  borrowed: boolean;
  windObserved: boolean;
  windChecked: boolean;
  leeObserved: boolean;
  leeChecked: boolean;
  returnLampChecked: boolean;
  signedIndex: number | null;
  returnedIndex: number | null;
}

function nextLogical(s: Readonly<Prefix>): readonly R2CloudOldAction[] {
  if (!s.borrowed) return ['borrow'];
  if (s.returnedIndex !== null) return [];
  if (s.signedIndex !== null) return ['return-signed-kit'];
  if (s.returnLampChecked) return ['sign-local'];
  if (s.windChecked && s.leeChecked) return ['check-return-lamp'];
  const ops: R2CloudOldAction[] = [];
  if (!s.windChecked) ops.push(s.windObserved ? 'check-wind' : 'observe-wind');
  if (!s.leeChecked) ops.push(s.leeObserved ? 'check-lee' : 'observe-lee');
  return ops;
}

function dockProgress(dock: R2CloudOldDock, seen: boolean, checked: boolean): CloudOwnProgress['wind'] {
  return Object.freeze({ observed: seen ? CLOUD_DOCK_MARKS[dock] : null, checked });
}

/** Reduce the native caller's already verified chronological facts. A valid
 * empty prefix is not proof that a file, owner or journal actually exists.
 * Unknown, malformed or out-of-order rows are never a normal arrival view.
 * Repeated ref lookup is a journal read, not another event in this prefix. */
export function reduceR2CloudOldStory(facts: readonly R2CloudOldStoryFact[]): R2CloudOldStoryProgress | null {
  if (!Array.isArray(facts) || facts.length > Object.keys(siteByAction).length) return null;
  const s: Prefix = {
    borrowed: false, windObserved: false, windChecked: false,
    leeObserved: false, leeChecked: false, returnLampChecked: false,
    signedIndex: null, returnedIndex: null,
  };
  for (let i = 0; i < facts.length; ++i) {
    const fact = validateR2CloudOldStoryFact(facts[i]);
    if (!fact || !nextLogical(s).includes(fact.op)) return null;
    switch (fact.op) {
      case 'borrow':
        s.borrowed = true;
        break;
      case 'observe-wind':
        s.windObserved = true;
        break;
      case 'check-wind':
        if (fact.shape !== CLOUD_DOCK_MARKS.windDock.shape) return null;
        s.windChecked = true;
        break;
      case 'observe-lee':
        s.leeObserved = true;
        break;
      case 'check-lee':
        if (fact.shape !== CLOUD_DOCK_MARKS.leeDock.shape) return null;
        s.leeChecked = true;
        break;
      case 'check-return-lamp':
        // An original observation of a marker, not a route or light-state claim.
        s.returnLampChecked = true;
        break;
      case 'sign-local':
        s.signedIndex = i;
        break;
      case 'return-signed-kit':
        s.returnedIndex = i;
        break;
    }
  }
  return Object.freeze({
    stage: s.returnedIndex !== null ? 'signed-returned'
      : s.signedIndex !== null ? 'signed-held'
      : s.borrowed ? 'borrowed' : 'arrival',
    wind: dockProgress('windDock', s.windObserved, s.windChecked),
    lee: dockProgress('leeDock', s.leeObserved, s.leeChecked),
    returnLampChecked: s.returnLampChecked,
    signedIndex: s.signedIndex, returnedIndex: s.returnedIndex,
    operations: Object.freeze(nextLogical(s)),
  });
}

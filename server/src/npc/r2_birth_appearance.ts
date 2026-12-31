/**
 * A private, deterministic newborn look write-intent for an already authorized
 * R2 lifecycle decision. Never births an actor, inherits equipment, selects art
 * from a provider, or writes to storage. The eventual adapter must make both
 * absence checks and the write part of its authoritative birth transaction.
 */
import {
  projectR2Appearance, type R2AppearanceManifest, type R2LookDescriptor, type R2PartReview, type R2VisualStage,
} from './r2_appearance_projection.ts';

export const R2_BIRTH_LOOK_RULE = 'r2-birth-look-v1';
const SLOTS = ['body', 'skin', 'head', 'hair', 'eyes', 'brows', 'nose', 'mouth'] as const;
type Slot = typeof SLOTS[number];
type Families = Readonly<Record<Slot, string>>;
type KitRef = R2LookDescriptor['manifest'];

export interface R2BirthLookKey {
  readonly edition: 'r2';
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly residentId: string;
  readonly birthReceiptId: string;
}

export interface R2BirthLookAuthority {
  readonly birth: R2BirthLookKey;
  readonly authorized: boolean;
  readonly birthStage: R2VisualStage;
  readonly privateSeed: string;
  readonly ruleVersion: string;
  readonly manifest: KitRef;
}

/** Both indexes must have been read in the same trusted storage observation. */
type AliasRead =
  | { readonly status: 'absent' | 'unavailable' }
  | { readonly status: 'stored'; readonly record: R2BirthLookRecord };
export interface R2BirthLookRead {
  readonly birth: R2BirthLookKey;
  readonly byResident: AliasRead;
  readonly byReceipt: AliasRead;
}

export interface R2BirthLookRecord {
  readonly birth: R2BirthLookKey;
  readonly ruleVersion: string;
  readonly descriptor: R2LookDescriptor & { readonly kept: { readonly kind: 'modular'; readonly families: Families } };
}

/** Explicit birth palette; presence in an art pack alone is not permission to use a family. */
export interface R2BirthPalette {
  readonly manifest: KitRef;
  readonly ruleVersion: string;
  readonly allowed: Readonly<Record<Slot, readonly string[]>>;
}

/** Optional approved hints, not raw family rows. At most two per slot; no parent IDs. */
export interface R2BirthLookHints {
  readonly manifest: KitRef;
  readonly candidates: Readonly<Partial<Record<Slot, readonly string[]>>>;
}

type Refusal = 'unauthorized-birth' | 'wrong-observation' | 'look-read-unavailable'
  | 'alias-conflict' | 'unpinned-catalog' | 'no-compatible-child-look';
export type R2BirthLookDecision =
  | { readonly status: 'denied'; readonly reason: Refusal }
  | { readonly status: 'replay'; readonly record: R2BirthLookRecord }
  | { readonly status: 'write-intent'; readonly requireBothAliasesAbsent: true; readonly record: R2BirthLookRecord };

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._@-]{0,95}$/.test(v);
const cmp = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
function birthLookFields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const birthLookProto = Object.getPrototypeOf(value);
  return (birthLookProto === Object.prototype || birthLookProto === null) && fields.every(field => Object.hasOwn(value, field));
}
// A missing array index is not a reviewed palette or parent hint; every skips holes.
function denseBirthLookIds(value: unknown): value is readonly string[] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !id(value[i])) return false;
  return true;
}
const validBirth = (k: R2BirthLookKey): boolean => birthLookFields(k, ['edition', 'worldSaveId', 'saveEpoch', 'residentId', 'birthReceiptId'])
  && k.edition === 'r2' && [k.worldSaveId, k.saveEpoch, k.residentId, k.birthReceiptId].every(id);
const sameBirth = (a: R2BirthLookKey, b: R2BirthLookKey): boolean => validBirth(a) && validBirth(b) &&
  a.edition === b.edition && a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch
  && a.residentId === b.residentId && a.birthReceiptId === b.birthReceiptId;
const validKit = (r: KitRef): boolean => birthLookFields(r, ['id', 'version']) && id(r.id) && id(r.version);
const sameKit = (a: KitRef, b: KitRef): boolean => validKit(a) && validKit(b) && a.id === b.id && a.version === b.version;
const validSeed = (s: string): boolean => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._@-]{7,63}$/.test(s);

function stableScope(b: R2BirthLookKey): R2LookDescriptor['scope'] {
  return { worldSaveId: b.worldSaveId, saveEpoch: b.saveEpoch, ownerKind: 'npc', ownerId: b.residentId };
}
function packed(
  birth: R2BirthLookKey, ruleVersion: string, manifest: KitRef, families: Families,
): R2BirthLookRecord {
  const { worldSaveId, saveEpoch, residentId, birthReceiptId } = birth;
  return {
    birth: { edition: 'r2', worldSaveId, saveEpoch, residentId, birthReceiptId },
    ruleVersion,
    descriptor: {
      scope: stableScope(birth), manifest: { id: manifest.id, version: manifest.version }, revision: 0,
      kept: { kind: 'modular', families: {
        body: families.body, skin: families.skin, head: families.head, hair: families.hair,
        eyes: families.eyes, brows: families.brows, nose: families.nose, mouth: families.mouth,
      } },
    },
  };
}
function matchesRecord(r: R2BirthLookRecord, birth: R2BirthLookKey): boolean {
  if (!birthLookFields(r, ['birth', 'ruleVersion', 'descriptor']) || !sameBirth(r.birth, birth) || !id(r.ruleVersion)) return false;
  const d = r.descriptor, expected = stableScope(birth);
  return birthLookFields(d, ['scope', 'manifest', 'revision', 'kept']) &&
    birthLookFields(d.scope, ['ownerKind', 'ownerId', 'worldSaveId', 'saveEpoch'])
    && d.scope.ownerKind === expected.ownerKind && d.scope.ownerId === expected.ownerId
    && d.scope.worldSaveId === expected.worldSaveId && d.scope.saveEpoch === expected.saveEpoch
    && d.revision === 0 && validKit(d.manifest) && birthLookFields(d.kept, ['kind', 'families']) && d.kept.kind === 'modular'
    && birthLookFields(d.kept.families, SLOTS) && SLOTS.every(slot => id(d.kept.families[slot]));
}

/** Stable slot-local choice, not a security token or an inherited game stat. */
function indexFor(auth: R2BirthLookAuthority, slot: Slot, size: number): number {
  const b = auth.birth;
  const seed = JSON.stringify([auth.ruleVersion, auth.manifest.id, auth.manifest.version, auth.privateSeed,
    b.edition, b.worldSaveId, b.saveEpoch, b.residentId, b.birthReceiptId, slot]);
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return (hash >>> 0) % size;
}

function paletteParts(manifest: R2AppearanceManifest, palette: R2BirthPalette, slot: Slot): R2PartReview[] {
  const allow = palette.allowed[slot];
  if (!Array.isArray(allow) || allow.length === 0 || allow.length > 128
    || !denseBirthLookIds(allow) || new Set(allow).size !== allow.length) return [];
  const approved = new Set(allow);
  return manifest.parts.filter((part) => part.stage === 'CHILD' && part.slot === slot && approved.has(part.family))
    .sort((a, b) => cmp(a.family, b.family) || cmp(a.rigId, b.rigId));
}

function choose(
  authority: R2BirthLookAuthority, slot: Slot, variants: readonly R2PartReview[], hints: R2BirthLookHints | null,
): R2PartReview {
  const allowedHints = hints && Object.hasOwn(hints.candidates, slot) ? hints.candidates[slot] : undefined;
  const preferences = Array.isArray(allowedHints) && allowedHints.length <= 2 && denseBirthLookIds(allowedHints)
    ? variants.filter((variant) => allowedHints.includes(variant.family)) : [];
  const pool = preferences.length ? preferences : variants;
  return pool[indexFor(authority, slot, pool.length)]!;
}

export function planR2BirthAppearance(
  auth: R2BirthLookAuthority, observed: R2BirthLookRead, manifest: R2AppearanceManifest,
  palette: R2BirthPalette, parentHints: R2BirthLookHints | null,
): R2BirthLookDecision {
  const deny = (reason: Refusal): R2BirthLookDecision => ({ status: 'denied', reason });
  if (!birthLookFields(auth, ['authorized', 'birthStage', 'birth']) || auth.authorized !== true ||
      auth.birthStage !== 'CHILD' || !validBirth(auth.birth)) return deny('unauthorized-birth');
  if (!birthLookFields(observed, ['birth']) || !sameBirth(auth.birth, observed.birth)) return deny('wrong-observation');
  if (!birthLookFields(observed, ['byResident', 'byReceipt']) || !birthLookFields(observed.byResident, []) ||
      !birthLookFields(observed.byReceipt, [])) return deny('look-read-unavailable');
  const residentAliasKnown = Object.hasOwn(observed.byResident, 'status'), receiptAliasKnown = Object.hasOwn(observed.byReceipt, 'status');
  const readIsUnavailable = residentAliasKnown && observed.byResident.status === 'unavailable' ||
    receiptAliasKnown && observed.byReceipt.status === 'unavailable';
  // Preserve an explicit unavailable read over any other uncertain alias.
  if (!readIsUnavailable && (!residentAliasKnown || !receiptAliasKnown ||
      observed.byResident.status === 'stored' && !Object.hasOwn(observed.byResident, 'record') ||
      observed.byReceipt.status === 'stored' && !Object.hasOwn(observed.byReceipt, 'record') ||
      observed.byResident.status === 'absent' && Object.hasOwn(observed.byResident, 'record') ||
      observed.byReceipt.status === 'absent' && Object.hasOwn(observed.byReceipt, 'record'))) return deny('alias-conflict');
  if (!sameBirth(auth.birth, observed.birth)) return deny('wrong-observation');
  const { byResident, byReceipt } = observed;
  if (byResident.status === 'unavailable' || byReceipt.status === 'unavailable') return deny('look-read-unavailable');
  if (byResident.status === 'stored' && byReceipt.status === 'stored') {
    const a = byResident.record, b = byReceipt.record;
    if (!matchesRecord(a, auth.birth) || !matchesRecord(b, auth.birth) || a.ruleVersion !== b.ruleVersion
      || !sameKit(a.descriptor.manifest, b.descriptor.manifest)
      || !SLOTS.every((slot) => a.descriptor.kept.families[slot] === b.descriptor.kept.families[slot])) {
      return deny('alias-conflict');
    }
    return { status: 'replay', record: packed(a.birth, a.ruleVersion, a.descriptor.manifest, a.descriptor.kept.families) };
  }
  if (byResident.status !== 'absent' || byReceipt.status !== 'absent') return deny('alias-conflict');

  if (!birthLookFields(auth, ['ruleVersion', 'privateSeed', 'manifest']) || !birthLookFields(palette, ['ruleVersion', 'manifest', 'allowed']) ||
      auth.ruleVersion !== R2_BIRTH_LOOK_RULE || auth.ruleVersion !== palette.ruleVersion || !validSeed(auth.privateSeed)
      || !validKit(auth.manifest) || !sameKit(auth.manifest, palette.manifest) || !sameKit(auth.manifest, manifest)) {
    return deny('unpinned-catalog');
  }
  // The existing projector reviews the full rig later. Before using the
  // part pool, refuse an incomplete source row rather than throw or choose
  // from a subset that silently discarded a malformed reviewed entry.
  if (!birthLookFields(palette.allowed, SLOTS) || !birthLookFields(manifest, ['parts']) || !Array.isArray(manifest.parts))
    return deny('no-compatible-child-look');
  for (let i = 0; i < manifest.parts.length; i++) {
    const sourcePart = manifest.parts[i];
    if (!Object.hasOwn(manifest.parts, i) || !birthLookFields(sourcePart, ['stage', 'slot', 'family', 'rigId']) ||
        !id(sourcePart.stage) || !id(sourcePart.slot) || !id(sourcePart.family) || !id(sourcePart.rigId))
      return deny('no-compatible-child-look');
  }
  const pools = new Map(SLOTS.map((slot) => [slot, paletteParts(manifest, palette, slot)] as const));
  const hints = parentHints && birthLookFields(parentHints, ['manifest', 'candidates']) &&
    sameKit(parentHints.manifest, auth.manifest) && birthLookFields(parentHints.candidates, []) ? parentHints : null;
  // Find a child body with a complete approved identity on its actual rig.
  const childBodies = (pools.get('body') ?? []).filter((body) => SLOTS.every(
    (slot) => pools.get(slot)?.some((variant) => variant.rigId === body.rigId),
  ));
  if (!childBodies.length) return deny('no-compatible-child-look');
  const body = choose(auth, 'body', childBodies, hints);
  const bySlot = Object.fromEntries(SLOTS.map((slot) => [slot, slot === 'body' ? body : choose(
    auth, slot, pools.get(slot)!.filter((part) => part.rigId === body.rigId), hints,
  )])) as Record<Slot, R2PartReview>;
  const families: Families = {
    body: body.family, skin: bySlot.skin.family, head: bySlot.head.family, hair: bySlot.hair.family,
    eyes: bySlot.eyes.family, brows: bySlot.brows.family, nose: bySlot.nose.family, mouth: bySlot.mouth.family,
  };
  const record = packed(auth.birth, auth.ruleVersion, auth.manifest, families);
  const rendered = projectR2Appearance({
    scope: record.descriptor.scope, authorized: true, stage: 'CHILD', descriptorRevision: 0, visualRevision: 0,
  }, record.descriptor, manifest, null);
  // A fallback image is safe for a viewer, not proof that a family in a fresh
  // birth descriptor is approved. Require the exact selected child variants.
  if (rendered.status !== 'ready' || rendered.visual.kind !== 'modular' || rendered.visual.rigId !== body.rigId) {
    return deny('no-compatible-child-look');
  }
  const layers = rendered.visual.layers;
  if (!SLOTS.every((slot) => layers.some((layer) => layer.slot === slot && layer.visualKey === bySlot[slot].visualKey))) {
    return deny('no-compatible-child-look');
  }
  return { status: 'write-intent', requireBothAliasesAbsent: true, record };
}

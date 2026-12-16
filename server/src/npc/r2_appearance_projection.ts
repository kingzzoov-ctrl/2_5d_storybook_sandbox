/**
 * Resolve reviewed R2 art references from a server-owned, already selected look.
 * Do not construct this authority from a viewer request, animator, or provider.
 * No shipped part list, RNG, birth, inventory mutation, persistence, or wire/UI.
 */
export type R2VisualStage = 'CHILD' | 'TEEN' | 'ADULT';
const BODY = ['body', 'skin', 'head', 'hair', 'eyes', 'brows', 'nose', 'mouth'] as const;
const STYLE = ['outfit', 'accessory'] as const;
const EQUIPMENT = ['headwear', 'hand', 'back', 'feet'] as const;
const REQUIRED = [...BODY, 'outfit'] as const;
const SLOTS = [...BODY, ...STYLE, ...EQUIPMENT] as const;
type BodySlot = typeof BODY[number];
type StyleSlot = typeof STYLE[number];
type EquipSlot = typeof EQUIPMENT[number];
type PartSlot = typeof SLOTS[number];
type RequiredSlot = typeof REQUIRED[number];

export interface R2LookScope {
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly ownerKind: 'npc' | 'player';
  readonly ownerId: string;
}
interface ManifestRef { readonly id: string; readonly version: string }

export interface R2LookDescriptor {
  readonly scope: R2LookScope;
  readonly manifest: ManifestRef;
  readonly revision: number;
  readonly kept:
    | { readonly kind: 'authored'; readonly portraitKey: string }
    | { readonly kind: 'modular'; readonly families: Readonly<Partial<Record<BodySlot, string>>> };
}

/** Separate authorized cosmetic/equipment read. No implied inventory action. */
export interface R2WardrobeView {
  readonly scope: R2LookScope;
  readonly manifest: ManifestRef;
  readonly visualRevision: number;
  readonly style: Readonly<Partial<Record<StyleSlot, string>>>;
  readonly gear: Readonly<Partial<Record<EquipSlot, string>>>;
}

export interface R2LookAuthority {
  readonly scope: R2LookScope;
  readonly authorized: boolean;
  /** Existing server stage, not a stage derived from art or an age threshold here. */
  readonly stage: R2VisualStage;
  readonly descriptorRevision: number;
  readonly visualRevision: number;
}

export interface R2RigReview {
  readonly stage: R2VisualStage;
  readonly id: string;
  /** Per-slot ordered attachment contract, e.g. eye.left then eye.right. */
  readonly anchors: Readonly<Partial<Record<PartSlot, readonly string[]>>>;
  readonly neutral: Readonly<Record<RequiredSlot, string>>;
}

export interface R2PartReview {
  readonly stage: R2VisualStage;
  readonly rigId: string;
  readonly slot: PartSlot;
  readonly family: string;
  readonly visualKey: string;
  readonly anchors: readonly string[];
}

export interface R2AppearanceManifest extends ManifestRef {
  readonly rigs: readonly R2RigReview[];
  readonly parts: readonly R2PartReview[];
  readonly neutralRig: Readonly<Partial<Record<R2VisualStage, string>>>;
  readonly portraits: readonly {
    readonly stage: R2VisualStage;
    readonly portraitKey: string;
    readonly ownerKind: R2LookScope['ownerKind'];
    readonly ownerId: string;
    readonly visualKey: string;
  }[];
}

interface VisualLayer { readonly slot: PartSlot; readonly visualKey: string; readonly anchors: readonly string[] }
export type R2AppearancePlan =
  | { readonly status: 'unavailable'; readonly reason: 'unauthorized' | 'stale-descriptor' | 'manifest-mismatch'
      | 'invalid-manifest' | 'no-stage-rig' }
  | { readonly status: 'ready'; readonly manifest: ManifestRef; readonly stage: R2VisualStage; readonly revision: number;
    readonly visual: { readonly kind: 'authored'; readonly visualKey: string }
      | { readonly kind: 'modular'; readonly rigId: string; readonly layers: readonly VisualLayer[] } };

const stages = ['CHILD', 'TEEN', 'ADULT'] as const;
const visualId = (id: string): boolean => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,95}$/.test(id);
const revision = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const tuple = (...ids: string[]): string => JSON.stringify(ids);
const validScope = (s: R2LookScope): boolean => (s.ownerKind === 'npc' || s.ownerKind === 'player')
  && [s.worldSaveId, s.saveEpoch, s.ownerId].every(visualId);
const sameScope = (a: R2LookScope, b: R2LookScope): boolean =>
  a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch && a.ownerKind === b.ownerKind && a.ownerId === b.ownerId;
const sameRef = (a: ManifestRef, b: ManifestRef): boolean => a.id === b.id && a.version === b.version;
const anchorsValid = (a: readonly string[]): boolean =>
  Array.isArray(a) && a.length > 0 && new Set(a).size === a.length && a.every(visualId);
const anchorsMatch = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((key, index) => key === b[index]);

function indexReviewed(manifest: R2AppearanceManifest) {
  const rigs = new Map<string, R2RigReview>();
  const parts = new Map<string, R2PartReview>();
  const bodyRig = new Map<string, string>();
  const portraits = new Map<string, R2AppearanceManifest['portraits'][number]>();
  for (const rig of manifest.rigs) {
    const key = tuple(rig.stage, rig.id);
    if (!stages.includes(rig.stage) || !visualId(rig.id) || rigs.has(key)
      || !REQUIRED.every((slot) => visualId(rig.neutral[slot]) && anchorsValid(rig.anchors[slot] ?? []))) return null;
    rigs.set(key, rig);
  }
  for (const p of manifest.parts) {
    const key = tuple(p.stage, p.rigId, p.slot, p.family);
    const rigAnchors = rigs.get(tuple(p.stage, p.rigId))?.anchors[p.slot];
    if (!SLOTS.includes(p.slot) || !visualId(p.family) || !visualId(p.visualKey)
      || !rigAnchors || !anchorsValid(rigAnchors) || !anchorsValid(p.anchors) || !anchorsMatch(p.anchors, rigAnchors) || parts.has(key)) return null;
    parts.set(key, p);
    if (p.slot === 'body') {
      const bodyKey = tuple(p.stage, p.family);
      if (bodyRig.has(bodyKey)) return null; // A family cannot select two rigs in one stage.
      bodyRig.set(bodyKey, p.rigId);
    }
  }
  for (const p of manifest.portraits) {
    const key = tuple(p.stage, p.portraitKey);
    if (!stages.includes(p.stage) || !visualId(p.portraitKey) || !visualId(p.visualKey) || !visualId(p.ownerId)
      || (p.ownerKind !== 'npc' && p.ownerKind !== 'player') || portraits.has(key)) return null;
    portraits.set(key, p);
  }
  for (const rig of rigs.values()) {
    if (!REQUIRED.every((slot) => parts.has(tuple(rig.stage, rig.id, slot, rig.neutral[slot])))) return null;
  }
  for (const stage of stages) {
    const fallback = manifest.neutralRig[stage];
    if (fallback !== undefined && !rigs.has(tuple(stage, fallback))) return null;
  }
  return { rigs, parts, bodyRig, portraits };
}

export function projectR2Appearance(
  auth: R2LookAuthority, saved: R2LookDescriptor, manifest: R2AppearanceManifest, wardrobe: R2WardrobeView | null,
): R2AppearancePlan {
  const unavailable = (reason: Extract<R2AppearancePlan, { status: 'unavailable' }>['reason']): R2AppearancePlan =>
    ({ status: 'unavailable', reason });
  if (auth.authorized !== true || !validScope(auth.scope) || !sameScope(auth.scope, saved.scope)) return unavailable('unauthorized');
  if (!stages.includes(auth.stage) || !revision(auth.visualRevision) || !revision(auth.descriptorRevision)
    || auth.descriptorRevision !== saved.revision) return unavailable('stale-descriptor');
  if (!visualId(manifest.id) || !visualId(manifest.version) || !sameRef(manifest, saved.manifest)) {
    return unavailable('manifest-mismatch');
  }
  const index = indexReviewed(manifest);
  if (!index) return unavailable('invalid-manifest');

  const { stage } = auth;
  const ready = (visual: Extract<R2AppearancePlan, { status: 'ready' }>['visual']): R2AppearancePlan => ({
    status: 'ready', manifest: { id: manifest.id, version: manifest.version }, revision: auth.visualRevision,
    stage, visual,
  });
  if (saved.kept.kind === 'authored') {
    const portrait = index.portraits.get(tuple(stage, saved.kept.portraitKey));
    if (portrait && portrait.ownerKind === auth.scope.ownerKind && portrait.ownerId === auth.scope.ownerId) {
      return ready({ kind: 'authored', visualKey: portrait.visualKey });
    }
  }

  const families: Readonly<Partial<Record<BodySlot, string>>> =
    saved.kept.kind === 'modular' ? saved.kept.families : {};
  const selected = families.body === undefined ? undefined : index.bodyRig.get(tuple(stage, families.body));
  const rigId = selected ?? manifest.neutralRig[stage];
  const rig = rigId === undefined ? undefined : index.rigs.get(tuple(stage, rigId));
  if (!rig) return unavailable('no-stage-rig');

  const worn = saved.kept.kind === 'modular' && wardrobe && sameScope(auth.scope, wardrobe.scope)
    && sameRef(manifest, wardrobe.manifest)
    && wardrobe.visualRevision === auth.visualRevision ? wardrobe : null;
  const layers: VisualLayer[] = [];
  const { parts } = index;
  const chosenRig = rig.id;
  function attach(slot: PartSlot, key: string | undefined, neutral?: string): void {
    const p = (key !== undefined ? parts.get(tuple(stage, chosenRig, slot, key)) : undefined)
      ?? (neutral !== undefined ? parts.get(tuple(stage, chosenRig, slot, neutral)) : undefined);
    if (p) layers.push({ slot, visualKey: p.visualKey, anchors: [...p.anchors] });
  }
  for (const slot of BODY) attach(slot, families[slot], rig.neutral[slot]);
  attach('outfit', worn?.style.outfit, rig.neutral.outfit);
  attach('accessory', worn?.style.accessory);
  for (const slot of EQUIPMENT) attach(slot, worn?.gear[slot]);
  return ready({ kind: 'modular', rigId: rig.id, layers });
}

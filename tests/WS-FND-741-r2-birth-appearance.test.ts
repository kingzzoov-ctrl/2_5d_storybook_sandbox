/** FND741: synthetic stage/rig/family catalogue and trusted read fixtures.
 * No living actor, IO, inheritance from outfits, or claim of storage atomicity.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  planR2BirthAppearance, R2_BIRTH_LOOK_RULE, type R2BirthLookAuthority, type R2BirthLookHints,
  type R2BirthLookRead, type R2BirthLookRecord, type R2BirthPalette,
} from '../server/src/npc/r2_birth_appearance.ts';
import {
  projectR2Appearance, type R2AppearanceManifest, type R2RigReview, type R2PartReview,
} from '../server/src/npc/r2_appearance_projection.ts';

const birth = {
  edition: 'r2', worldSaveId: 'synthetic-world', saveEpoch: 'synthetic-epoch',
  residentId: 'synthetic-child', birthReceiptId: 'synthetic-birth-receipt',
} as const;
const ref = { id: 'synthetic-birth-kit', version: 'v1' } as const;
const authority = {
  birth, authorized: true, birthStage: 'CHILD', privateSeed: 'synthetic-private-seed',
  ruleVersion: R2_BIRTH_LOOK_RULE, manifest: ref,
} as const satisfies R2BirthLookAuthority;
const absent = { status: 'absent' } as const;
const lookup = { birth, byResident: absent, byReceipt: absent } as const satisfies R2BirthLookRead;

const anchors = {
  body: ['foot.center'], skin: ['foot.center'], head: ['neck', 'head.center'],
  hair: ['hairline'], eyes: ['eye.left', 'eye.right'], brows: ['eye.left', 'eye.right'],
  nose: ['head.center'], mouth: ['mouth'], outfit: ['wardrobe.chest', 'wardrobe.waist'],
  hand: ['grip.right'],
} as const;
const parts = ['body', 'skin', 'head', 'hair', 'eyes', 'brows', 'nose', 'mouth'] as const;
type FamilySlot = typeof parts[number];
const neutral = {
  body: 'neutral.body', skin: 'neutral.skin', head: 'neutral.head', hair: 'neutral.hair',
  eyes: 'neutral.eyes', brows: 'neutral.brows', nose: 'neutral.nose', mouth: 'neutral.mouth', outfit: 'neutral.outfit',
} as const;
const rig = (id: string, stage: R2RigReview['stage']): R2RigReview =>
  ({ id, stage, anchors, neutral: { ...neutral, body: id + '.neutral.body' } });
const adult = rig('synthetic-adult', 'ADULT');
const child = rig('synthetic-child-rig', 'CHILD');
const other = rig('synthetic-other-child-rig', 'CHILD');

function variant(r: R2RigReview, slot: keyof typeof anchors, family: string): R2PartReview {
  return { stage: r.stage, rigId: r.id, slot, family, visualKey: r.id + '.' + family, anchors: anchors[slot] };
}
function defaults(r: R2RigReview): R2PartReview[] {
  return (Object.keys(r.neutral) as (keyof R2RigReview['neutral'])[]).map((slot) => variant(r, slot, r.neutral[slot]));
}
const allowed = Object.fromEntries(parts.map((slot) => [slot, [slot + '.a', slot + '.b']])) as Record<FamilySlot, string[]>;
const palette: R2BirthPalette = { manifest: ref, ruleVersion: R2_BIRTH_LOOK_RULE, allowed };
const manifest = {
  ...ref, rigs: [adult, child, other], neutralRig: { CHILD: child.id, ADULT: adult.id },
  parts: [
    ...defaults(adult), ...defaults(child), ...defaults(other),
    ...parts.flatMap((slot) => allowed[slot].map((family) => variant(child, slot, family))),
    variant(adult, 'hair', 'adult.only.hair'), variant(other, 'body', 'other.only.body'),
    variant(child, 'hair', 'unapproved.extra.hair'), variant(child, 'hand', 'artifact.held'),
  ],
  portraits: [],
} as const satisfies R2AppearanceManifest;

function plan(
  a: R2BirthLookAuthority = authority, read: R2BirthLookRead = lookup,
  m: R2AppearanceManifest = manifest, p: R2BirthPalette = palette, h: R2BirthLookHints | null = null,
) {
  return planR2BirthAppearance(a, read, m, p, h);
}
function intended(
  a: R2BirthLookAuthority = authority, read: R2BirthLookRead = lookup,
  m: R2AppearanceManifest = manifest, p: R2BirthPalette = palette, h: R2BirthLookHints | null = null,
) {
  const r = plan(a, read, m, p, h);
  if (r.status !== 'write-intent') throw new Error('Expected conditional write intent: ' + JSON.stringify(r));
  eq(r.requireBothAliasesAbsent, true);
  return r.record;
}
const received = (record: R2BirthLookRecord) => ({ status: 'stored', record } as const);
const coherent = (record: R2BirthLookRecord): R2BirthLookRead =>
  ({ birth, byReceipt: received(record), byResident: received(structuredClone(record)) });

test('FND741-1 repeated same trusted birth intent chooses identical stored cosmetic families independent of row order', () => {
  const first = intended();
  const reversed = { ...manifest, rigs: [...manifest.rigs].reverse(), parts: [...manifest.parts].reverse() };
  const reverseAllowed = Object.fromEntries(parts.map((slot) =>
    [slot, [...allowed[slot]].reverse()])) as Record<FamilySlot, string[]>;
  eq(intended(authority, lookup, reversed, { ...palette, allowed: reverseAllowed }), first);
  eq(intended(), first);
  eq(first.birth, birth);
  eq(first.descriptor.scope, { ownerKind: 'npc', ownerId: birth.residentId,
    worldSaveId: birth.worldSaveId, saveEpoch: birth.saveEpoch });
  eq(first.descriptor.kept.kind, 'modular');
  eq(Object.keys(first.descriptor.kept.families).sort(), [...parts].sort());
  for (const slot of parts) ok(allowed[slot].includes(first.descriptor.kept.families[slot]));
  const varied = new Set(Array.from({ length: 24 }, (_, i) => intended({
    ...authority, privateSeed: 'synthetic-choice-' + i,
  }).descriptor.kept.families.hair));
  eq([...varied].sort(), [...allowed.hair].sort(), 'seeded selection uses both approved alternatives; no universal reroll default');
});

test('FND741-2 inherits only eligible bounded identity hints; wardrobe, random URLs and unapproved art stay out', () => {
  const defaultHair = intended().descriptor.kept.families.hair;
  const wantedHair = allowed.hair.find((hair) => hair !== defaultHair)!;
  const hints = {
    manifest: ref, candidates: {
      hair: [wantedHair], mouth: ['adult.only.hair', 'unknown.hint'],
      outfit: ['wardrobe.example'], hand: ['artifact.held'],
    }, parentName: 'private-fake-parent',
  };
  const a = { ...authority, rawParentRows: ['private-family'] };
  const record = intended(a, lookup, manifest, palette, hints);
  eq(record.descriptor.kept.families.hair, wantedHair, 'an eligible bounded hint can change a visual choice');
  ok(allowed.mouth.includes(record.descriptor.kept.families.mouth));
  const data = JSON.stringify(record);
  for (const banned of [authority.privateSeed, 'wardrobe.example', 'artifact.held', 'private-fake-parent', 'private-family']) {
    ok(!data.includes(banned), banned + ' must not be part of the descriptor');
  }
  const unknown = { manifest: ref, candidates: { hair: ['unapproved.extra.hair', 'adult.only.hair'] } };
  eq(intended(authority, lookup, manifest, palette, unknown), intended());
  const overlong = { manifest: ref, candidates: { hair: [wantedHair, wantedHair, wantedHair] } };
  eq(intended(authority, lookup, manifest, palette, overlong), intended());
  const outdated = { ...hints, manifest: { ...ref, version: 'otherwise-incompatible' } };
  eq(intended(authority, lookup, manifest, palette, outdated), intended());
  const h = { manifest: ref, candidates: { hair: ['hair.a', 'hair.b'] } };
  eq(intended(authority, lookup, manifest, palette, h), intended(authority, lookup, manifest, palette, {
    manifest: ref, candidates: { hair: ['hair.b', 'hair.a'] },
  }));
});

test('FND741-3 writer cannot use adult-only or another rig as a CHILD variant, even if 739 has neutral fallbacks', () => {
  const badLooks = [
    { ...palette, allowed: { ...allowed, hair: ['adult.only.hair'] } },
    { ...palette, allowed: { ...allowed, body: ['other.only.body'] } },
    { ...palette, allowed: { ...allowed, eyes: [] } },
  ];
  for (const bad of badLooks) eq(plan(authority, lookup, manifest, bad),
    { status: 'denied', reason: 'no-compatible-child-look' });
  const malformed = { ...manifest, parts: [...manifest.parts, variant(child, 'hair', 'hair.a')] };
  eq(plan(authority, lookup, malformed), { status: 'denied', reason: 'no-compatible-child-look' },
    'duplicate reviewed variant cannot be picked by its input row order');
  const adultOnly = { ...manifest, rigs: [adult], parts: manifest.parts.filter((p) => p.stage === 'ADULT'),
    neutralRig: { ADULT: adult.id } };
  eq(plan(authority, lookup, adultOnly), { status: 'denied', reason: 'no-compatible-child-look' });
});

test('FND741-4 same durable birth on both aliases replays the original descriptor despite changed seed, rule or manifest', () => {
  const record = intended();
  const read = coherent(record);
  const newRef = { ...ref, version: 'v2' };
  const nextAuthority = { ...authority, privateSeed: 'changed-seed-not-used', ruleVersion: 'future-rule', manifest: newRef };
  const result = plan(nextAuthority, read, { ...manifest, ...newRef, rigs: [], parts: [], neutralRig: {} },
    { ...palette, manifest: newRef, ruleVersion: 'future-rule' });
  eq(result, { status: 'replay', record });
  if (result.status !== 'replay') throw new Error('Expected unchanged original descriptor');
  ok(!Object.is(result.record, record));
  Reflect.set(result.record.descriptor.kept.families, 'hair', 'late-mutate');
  eq(plan(authority, read), { status: 'replay', record });
  eq(record.descriptor.manifest, ref);
});

test('FND741-5 one alias, conflicting child/receipt, inconsistent families or uncertain read cannot create a descriptor', () => {
  const base = intended();
  const stored = received(base);
  const conflict = { status: 'denied', reason: 'alias-conflict' } as const;
  eq(plan(authority, { ...lookup, byReceipt: stored }), conflict);
  eq(plan(authority, { ...lookup, byResident: stored }), conflict);
  for (const foreign of [
    { ...birth, birthReceiptId: 'other-receipt' }, { ...birth, residentId: 'other-newborn' },
    { ...birth, saveEpoch: 'other-epoch' },
  ]) eq(plan(authority, { birth, byResident: stored, byReceipt: received({ ...base, birth: foreign }) }), conflict);
  const differentLook: R2BirthLookRecord = {
    ...base, descriptor: { ...base.descriptor, kept: { ...base.descriptor.kept, families: {
      ...base.descriptor.kept.families, hair: 'other-saved-hair',
    } }},
  };
  eq(plan(authority, { birth, byResident: received(differentLook), byReceipt: stored }), conflict);
  const corrupted = received({ ...base, descriptor: null } as unknown as R2BirthLookRecord);
  eq(plan(authority, { birth, byResident: corrupted, byReceipt: corrupted }), conflict);
  eq(plan(authority, { ...lookup, byReceipt: { status: 'unavailable' } }),
    { status: 'denied', reason: 'look-read-unavailable' });
});

test('FND741-6 foreign generation/request and unpinned policy are rejected before deterministic selection', () => {
  eq(plan({ ...authority, authorized: false }), { status: 'denied', reason: 'unauthorized-birth' });
  eq(plan({ ...authority, birthStage: 'ADULT' }), { status: 'denied', reason: 'unauthorized-birth' });
  for (const delta of [{ residentId: 'another' }, { birthReceiptId: 'different' },
    { worldSaveId: 'old' }, { saveEpoch: 'wrong' }]) {
    eq(plan({ ...authority, birth: { ...birth, ...delta } }), { status: 'denied', reason: 'wrong-observation' });
  }
  for (const wrong of [{ privateSeed: '' }, { ruleVersion: 'wrong' }, { manifest: { ...ref, version: 'wrong' } }]) {
    eq(plan({ ...authority, ...wrong }), { status: 'denied', reason: 'unpinned-catalog' });
  }
  eq(plan(authority, lookup, manifest, { ...palette, ruleVersion: 'changed' }), { status: 'denied', reason: 'unpinned-catalog' });
});

test('FND741-7 739 can read the exact newborn families without a public seed or gear; no actual birth or age change', () => {
  const record = intended();
  const result = projectR2Appearance({
    scope: record.descriptor.scope, authorized: true, stage: 'CHILD', descriptorRevision: 0, visualRevision: 5,
  }, record.descriptor, manifest, null);
  if (result.status !== 'ready' || result.visual.kind !== 'modular') throw new Error('Expected exact newborn projection');
  eq(result.stage, 'CHILD');
  eq(result.visual.rigId, child.id);
  eq(result.revision, 5);
  for (const slot of parts) eq(result.visual.layers.find((layer) => layer.slot === slot)?.visualKey,
    child.id + '.' + record.descriptor.kept.families[slot]);
  eq(result.visual.layers.some((layer) => layer.slot === 'hand'), false);
  ok(!JSON.stringify(result).includes(authority.privateSeed));
  eq(Object.keys(record.descriptor).sort(), ['kept', 'manifest', 'revision', 'scope']);
});

report('WS-FND-741');

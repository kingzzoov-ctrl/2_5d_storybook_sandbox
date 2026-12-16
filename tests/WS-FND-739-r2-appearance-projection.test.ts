/** FND739: synthetic manifest, characters and visual keys; no shipped atlas,
 * renderer, wire encoding, actual resident record, or provider call.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  projectR2Appearance, type R2AppearanceManifest, type R2AppearancePlan, type R2LookAuthority,
  type R2LookDescriptor, type R2RigReview, type R2PartReview, type R2WardrobeView,
} from '../server/src/npc/r2_appearance_projection.ts';

const scope = { worldSaveId: 'synthetic-world', saveEpoch: 'synthetic-epoch', ownerKind: 'npc', ownerId: 'synthetic-owner' } as const;
const ref = { id: 'synthetic-kit', version: 'v1' } as const;
const auth = { scope, stage: 'ADULT', authorized: true, descriptorRevision: 2, visualRevision: 9 } as const satisfies R2LookAuthority;
const anchors = {
  body: ['foot.center'], skin: ['foot.center'], head: ['neck', 'head.center'], hair: ['hairline'],
  eyes: ['eye.left', 'eye.right'], brows: ['eye.left', 'eye.right'], nose: ['head.center'], mouth: ['mouth'],
  outfit: ['wardrobe.chest', 'wardrobe.waist'], accessory: ['shoulder.left'], headwear: ['head.center'],
  hand: ['grip.right'], back: ['back.attach'], feet: ['foot.center'],
} as const;
const neutral = {
  body: 'neutral.body', skin: 'neutral.skin', head: 'neutral.head', hair: 'neutral.hair',
  eyes: 'neutral.eyes', brows: 'neutral.brows', nose: 'neutral.nose', mouth: 'neutral.mouth', outfit: 'neutral.outfit',
} as const;

const makeRig = (id: string, stage: R2RigReview['stage'], family: string): R2RigReview =>
  ({ id, stage, anchors, neutral: { ...neutral, body: family } });
const adult = makeRig('synthetic-adult-rig', 'ADULT', 'adult.neutral.body');
const child = makeRig('synthetic-child-rig', 'CHILD', 'child.neutral.body');
const wide = makeRig('synthetic-wide-rig', 'ADULT', 'wide.neutral.body');
const makePart = (rig: R2RigReview, slot: R2PartReview['slot'], family: string): R2PartReview => ({
  stage: rig.stage, rigId: rig.id, slot, family, visualKey: rig.id + '.' + family, anchors: anchors[slot],
});
function neutralParts(rig: R2RigReview) {
  const slots = Object.keys(rig.neutral) as (keyof R2RigReview['neutral'])[];
  return slots.map((slot) => makePart(rig, slot, rig.neutral[slot]));
}
const artistPortrait = {
  ownerKind: scope.ownerKind, ownerId: scope.ownerId, portraitKey: 'synthetic-original',
  stage: 'ADULT', visualKey: 'synthetic-authored-whole',
} as const;
const catalog = {
  ...ref, rigs: [child, adult, wide], neutralRig: { CHILD: child.id, ADULT: adult.id },
  parts: [
    ...neutralParts(adult), ...neutralParts(child), ...neutralParts(wide),
    ...[adult, child].flatMap((r) => [makePart(r, 'body', 'chosen.body'), makePart(r, 'hair', 'chosen.hair')]),
    makePart(wide, 'body', 'wide.body'), makePart(child, 'eyes', 'child.only.eyes'),
    makePart(adult, 'eyes', 'chosen.eyes'), makePart(adult, 'outfit', 'worn.coat'),
    makePart(adult, 'accessory', 'worn.badge'), makePart(adult, 'hand', 'held.tool'),
  ],
  portraits: [artistPortrait],
} as const satisfies R2AppearanceManifest;
const saved = Object.freeze({
  scope, manifest: ref, revision: 2,
  kept: Object.freeze({ kind: 'modular', families: Object.freeze({
    body: 'chosen.body', hair: 'chosen.hair', eyes: 'chosen.eyes',
  }) }),
}) satisfies R2LookDescriptor;
const wardrobe = {
  scope, manifest: ref, visualRevision: auth.visualRevision,
  style: { outfit: 'worn.coat', accessory: 'worn.badge' }, gear: { hand: 'held.tool' },
} as const satisfies R2WardrobeView;
const key = (rig: R2RigReview, family: string) => rig.id + '.' + family;

function projection(a: R2LookAuthority = auth, d: R2LookDescriptor = saved,
  m: R2AppearanceManifest = catalog, w: R2WardrobeView | null = wardrobe) {
  return projectR2Appearance(a, d, m, w);
}
function layers(value: R2AppearancePlan) {
  if (value.status !== 'ready' || value.visual.kind !== 'modular') throw new Error('Expected compatible modular look');
  return value.visual.layers;
}
function visual(value: R2AppearancePlan, slot: R2PartReview['slot']) {
  return layers(value).find((row) => row.slot === slot)?.visualKey;
}

test('FND739-1 pinned chosen parts resolve deterministically despite catalog order or later reads', () => {
  const first = projection();
  ok(first.status === 'ready' && first.stage === 'ADULT' && first.revision === 9);
  eq(visual(first, 'body'), key(adult, 'chosen.body'));
  eq(visual(first, 'hair'), key(adult, 'chosen.hair'));
  eq(visual(first, 'eyes'), key(adult, 'chosen.eyes'));
  eq(visual(first, 'mouth'), key(adult, 'neutral.mouth'));
  eq(layers(first).find((row) => row.slot === 'eyes')?.anchors, ['eye.left', 'eye.right']);
  eq(projection(auth, saved, { ...catalog, rigs: [...catalog.rigs].reverse(), parts: [...catalog.parts].reverse() }), first);
  eq(projection(auth, structuredClone(saved)), first);
  eq(saved.kept.families.hair, 'chosen.hair');
});

test('FND739-2 authoritative stage changes resolve compatible variants, never adult art in place of missing youth', () => {
  const younger = projection({ ...auth, stage: 'CHILD' });
  ok(younger.status === 'ready' && younger.stage === 'CHILD');
  eq(visual(younger, 'body'), key(child, 'chosen.body'));
  eq(visual(younger, 'hair'), key(child, 'chosen.hair'));
  eq(visual(younger, 'eyes'), key(child, 'neutral.eyes'), 'stored adult-only eye selection remains, display falls back');
  eq(visual(younger, 'outfit'), key(child, 'neutral.outfit'), 'neutral compatible coverage is always present when rendering');
  eq(visual(younger, 'hand'), undefined, 'synthetic adult-only gear does not fit child rig');
  eq(projection({ ...auth, stage: 'TEEN' }), { status: 'unavailable', reason: 'no-stage-rig' });
  eq(saved.kept.families.eyes, 'chosen.eyes');
});

test('FND739-3 missing or incompatible parts use the same rig defaults without rerolling the saved families', () => {
  const keep: R2LookDescriptor = { ...saved, kept: { kind: 'modular', families: {
    body: 'wide.body', hair: 'unknown.hair', eyes: 'child.only.eyes', mouth: 'missing.mouth',
  } } };
  const before = structuredClone(keep);
  const projected = projection(auth, keep);
  eq(visual(projected, 'body'), key(wide, 'wide.body'));
  eq(visual(projected, 'head'), key(wide, 'neutral.head'));
  eq(visual(projected, 'hair'), key(wide, 'neutral.hair'));
  eq(visual(projected, 'eyes'), key(wide, 'neutral.eyes'));
  eq(visual(projected, 'outfit'), key(wide, 'neutral.outfit'));
  eq(visual(projected, 'hand'), undefined, 'gear family exists but has no compatible wide variant');
  eq(keep, before);
  const unknownBody: R2LookDescriptor = { ...saved, kept: { kind: 'modular', families: { body: 'missing.body' } } };
  eq(visual(projection(auth, unknownBody), 'body'), key(adult, 'adult.neutral.body'));
});

test('FND739-4 outfit and gear are separate, current and scoped, never selected from the inherited descriptor', () => {
  const fakeDescriptor = {
    ...saved, kept: { ...saved.kept, families: { ...saved.kept.families, outfit: 'worn.coat', hand: 'held.tool' } },
    seed: 'PRIVATE_SEED', genealogy: ['PRIVATE_RELATION'], gear: ['PRIVATE_GEAR'],
  };
  const active = projection(auth, fakeDescriptor, catalog, { ...wardrobe, inventory: ['PRIVATE_STOCK'] } as R2WardrobeView);
  eq(visual(active, 'outfit'), key(adult, 'worn.coat'));
  eq(visual(active, 'hand'), key(adult, 'held.tool'));
  ok(!JSON.stringify(active).includes('PRIVATE_'));
  for (const rejected of [
    null,
    { ...wardrobe, scope: { ...scope, ownerId: 'another-owner' } },
    { ...wardrobe, scope: { ...scope, saveEpoch: 'old-epoch' } },
    { ...wardrobe, scope: { ...scope, ownerKind: 'player' as const } },
    { ...wardrobe, manifest: { ...ref, version: 'old-kit' } },
    { ...wardrobe, visualRevision: auth.visualRevision - 1 },
  ]) {
    const view = projection(auth, fakeDescriptor, catalog, rejected);
    eq(visual(view, 'hair'), key(adult, 'chosen.hair'), 'appearance identity is not equipment state');
    eq(visual(view, 'outfit'), key(adult, 'neutral.outfit'));
    eq(visual(view, 'accessory'), undefined);
    eq(visual(view, 'hand'), undefined);
  }
});

test('FND739-5 exact authored portrait stays whole and belongs only to its reviewed owner and stage', () => {
  const fixed: R2LookDescriptor = { ...saved, kept: { kind: 'authored', portraitKey: artistPortrait.portraitKey } };
  eq(projection(auth, fixed), {
    status: 'ready', manifest: ref, stage: 'ADULT', revision: 9,
    visual: { kind: 'authored', visualKey: artistPortrait.visualKey },
  });
  const young = projection({ ...auth, stage: 'CHILD' }, fixed);
  eq(visual(young, 'body'), key(child, 'child.neutral.body'));
  eq(visual(young, 'outfit'), key(child, 'neutral.outfit'));
  eq(visual(young, 'hand'), undefined);
  const other = { ...scope, ownerId: 'other-npc' };
  const notTheAuthor = projection({ ...auth, scope: other }, { ...fixed, scope: other });
  eq(visual(notTheAuthor, 'body'), key(adult, 'adult.neutral.body'));
  eq(visual(notTheAuthor, 'hand'), undefined);
  eq(fixed.kept, { kind: 'authored', portraitKey: artistPortrait.portraitKey });
});

test('FND739-6 foreign owner/generation or stale descriptor and a wrong manifest never disclose a visual plan', () => {
  for (const other of [
    { ...scope, ownerId: 'B' }, { ...scope, ownerKind: 'player' as const },
    { ...scope, worldSaveId: 'other-world' }, { ...scope, saveEpoch: 'other-epoch' },
  ]) eq(projection({ ...auth, scope: other }), { status: 'unavailable', reason: 'unauthorized' });
  eq(projection({ ...auth, authorized: false }), { status: 'unavailable', reason: 'unauthorized' });
  eq(projection({ ...auth, descriptorRevision: 3 }), { status: 'unavailable', reason: 'stale-descriptor' });
  eq(projection({ ...auth, visualRevision: 0.5 }), { status: 'unavailable', reason: 'stale-descriptor' });
  eq(projection(auth, saved, { ...catalog, version: 'v2' }), { status: 'unavailable', reason: 'manifest-mismatch' });
});

test('FND739-7 malformed manifest variants cannot pick by row order, use bad anchors, or fetch a new image', () => {
  const hair = makePart(adult, 'hair', 'bad.hair');
  const eyes = makePart(adult, 'eyes', 'bad.eyes');
  for (const defects of [
    [catalog.parts[0]!], // duplicate
    [makePart(wide, 'body', 'chosen.body')], // same family+stage would choose a second rig
    [{ ...hair, anchors: ['foot.center'] }],
    [{ ...eyes, anchors: ['eye.right', 'eye.left'] }],
    [{ ...hair, visualKey: 'https://invalid.example/generate' }],
  ]) eq(projection(auth, saved, { ...catalog, parts: [...catalog.parts, ...defects] }),
    { status: 'unavailable', reason: 'invalid-manifest' });
  eq(projection(auth, saved, { ...catalog, neutralRig: { ADULT: child.id, CHILD: child.id } }),
    { status: 'unavailable', reason: 'invalid-manifest' });
});

test('FND739-8 result copies expose only approved visual references and revision, never authority or catalog handles', () => {
  const decorated = { ...catalog, privateProviderConfig: 'PRIVATE_SETTINGS' };
  const result = projection(auth, saved, decorated, wardrobe);
  if (result.status !== 'ready') throw new Error('Expected ready synthetic plan');
  eq(Object.keys(result).sort(), ['manifest', 'revision', 'stage', 'status', 'visual']);
  eq(Object.keys(result.manifest).sort(), ['id', 'version']);
  const first = layers(result)[0]!;
  eq(Object.keys(first).sort(), ['anchors', 'slot', 'visualKey']);
  ok(!Object.is(first.anchors, anchors.body));
  Reflect.set(first.anchors, 0, 'mutated');
  Reflect.set(first, 'visualKey', 'mutated');
  Reflect.set(result.manifest, 'id', 'mutated');
  eq(layers(projection())[0], { slot: 'body', anchors: ['foot.center'], visualKey: key(adult, 'chosen.body') });
  eq(projection().status, 'ready');
});

report('WS-FND-739');

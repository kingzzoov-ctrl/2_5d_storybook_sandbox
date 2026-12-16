/**
 * WS-FND-730 · Malformed alchemy response diagnostics. No provider,
 * filesystem inventory, SQLite, save or network: every forge uses a Stub.
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { MemoryRecipeStore, StubLlmClient } from '../server/src/alchemy/cache.ts';
import { createAlchemyService } from '../server/src/alchemy/index.ts';
import {
  FEW_SHOTS, MAX_RETRY, issueMessages, selfCheckFewShots, validateAlchemyOutput,
} from '../server/src/alchemy/prompt.ts';

const valid = FEW_SHOTS[0]!.output;
// A plain JSON object of the wrong type. Its own non-callable toString shadows
// the inherited default; this must produce an enum issue, not a thrown TypeError.
const wrongObject: unknown = JSON.parse('{"toString":null}');
const malformed = { ...valid, item_category: wrongObject };
const gateMaterials = [156, 126] as const;

test('FND730-1 malformed JSON enum is rejected with a normal diagnostic', () => {
  const result = validateAlchemyOutput(malformed);
  ok(!result.ok && !result.value);
  const issue = result.issues.find((i) => i.path === 'item_category' && i.code === 'ENUM');
  ok(issue && issue.detail.includes('object'), 'reject by type without arbitrary object coercion');
});

test('FND730-2 all scalar diagnostic branches reject non-scalars without stringifying them', () => {
  const invalid = {
    ...valid,
    primary_mechanic: wrongObject,
    secondary_element: [wrongObject],
    logic_synergy_score: wrongObject,
    stat_weights: { ...valid.stat_weights, atk_weight: wrongObject },
    visual_style: {
      ...valid.visual_style,
      base_silhouette: wrongObject, particle_aura: wrongObject,
      primary_color_hex: wrongObject, secondary_color_hex: [wrongObject], outline_color_hex: wrongObject,
    },
  };
  const result = validateAlchemyOutput(invalid);
  ok(!result.ok && !result.value);
  for (const path of [
    'primary_mechanic', 'secondary_element', 'logic_synergy_score', 'stat_weights.atk_weight',
    'visual_style.base_silhouette', 'visual_style.particle_aura', 'visual_style.primary_color_hex',
    'visual_style.secondary_color_hex', 'visual_style.outline_color_hex',
  ]) {
    ok(result.issues.some((i) => i.path === path), 'missing rejection for ' + path);
  }
});

test('FND730-3 validation diagnostics never call a custom coercion hook', () => {
  let invoked = 0;
  const wrong = {
    [Symbol.toPrimitive]() { invoked += 1; return 'counter-example'; },
    toString() { invoked += 1; return 'counter-example'; },
  };
  const result = validateAlchemyOutput({ ...valid, logic_synergy_score: wrong, item_category: [wrong] });
  ok(!result.ok);
  eq(invoked, 0);
});

test('FND730-4 untrusted text snippets in diagnostics are bounded and single-line', () => {
  const raw = '首段' + String.fromCharCode(10, 9, 0x202e) + '坏值'.repeat(100) + '末尾不应被回灌';
  const result = validateAlchemyOutput({
    ...valid, item_name: raw, item_category: raw,
    stat_weights: { ...valid.stat_weights, [raw]: 0 },
    visual_style: { ...valid.visual_style, [raw]: 0 }, [raw]: 0,
  });
  ok(!result.ok && result.issues.length >= 6);
  for (const line of issueMessages(result.issues, result.issues.length)) {
    ok(!line.includes('末尾不应被回灌'), 'raw oversized tail leaked');
    ok(line.length < 256, 'diagnostic too long');
    ok(!line.includes(String.fromCharCode(10)) && !line.includes(String.fromCharCode(9))
      && !line.includes(String.fromCharCode(0x202e)), 'control chars must not reach diagnostic text');
  }
});

test('FND730-5 official few-shots and validated mechanics/visual assets stay accepted', () => {
  eq(selfCheckFewShots(), { ok: true, errors: [] });
  const result = validateAlchemyOutput(valid);
  ok(result.ok && !!result.value);
  eq(result.value?.item_name, valid.item_name);
  eq(result.value?.primary_mechanic, valid.primary_mechanic);
  eq(result.value?.visual_style, valid.visual_style);
});

const correctedStub = new StubLlmClient({ replies: [JSON.stringify(malformed), JSON.stringify(valid)] });
const recoveredStore = new MemoryRecipeStore();
const recovered = await createAlchemyService({
  store: recoveredStore, llm: correctedStub, allowDegrade: false,
}).forge({ itemIds: gateMaterials });
test('FND730-6 malformed first Stub response consumes one normal retry, valid second wins', () => {
  ok(recovered.ok && !recovered.degraded, 'valid replacement should reach normal forge path');
  eq(correctedStub.calls, 2);
  ok(correctedStub.prompts[1]?.includes('item_category [ENUM]'), 'retry gets the normal schema issue');
  eq(recoveredStore.recipeKeys().length, 1, 'only accepted result stored in the fixture');
});

const repeatedBadStub = new StubLlmClient({ reply: JSON.stringify(malformed) });
const rejectedStore = new MemoryRecipeStore();
const rejected = await createAlchemyService({
  store: rejectedStore, llm: repeatedBadStub, allowDegrade: false,
}).forge({ itemIds: gateMaterials });
test('FND730-7 only malformed outputs exhaust the configured retries and publish nothing with fallback off', () => {
  ok(!rejected.ok && rejected.stage === 'LLM');
  eq(repeatedBadStub.calls, MAX_RETRY + 1);
  eq(rejectedStore.recipeKeys().length, 0, 'invalid model products never become accepted recipes');
});

const originalOfflineStub = new StubLlmClient();
const offlineStore = new MemoryRecipeStore();
const offline = await createAlchemyService({
  store: offlineStore, llm: originalOfflineStub,
}).forge({ itemIds: gateMaterials });
test('FND730-8 legacy offline fallback configuration and store behavior are not changed here', () => {
  ok(offline.ok && offline.degraded, 'legacy Stub remains usable with current policy');
  eq(originalOfflineStub.calls, MAX_RETRY + 1);
  eq(offlineStore.recipeKeys().length, 1, 'this fix does not change fallback publication policy');
});

process.exitCode = report('WS-FND-730  炼金校验诊断');

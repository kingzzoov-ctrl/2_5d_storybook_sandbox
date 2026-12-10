/**
 * WS-FND-682 —— 不合格图标走「重试 → 降级」的失败路径(index.ts / degrade.ts 只读,零改动)
 *
 * 为什么要有它:新规则只有在 `generateWithRetry` 真的把它当成校验失败、把原因回灌给 LLM、
 * 三轮仍不合格才降级,而且降级产物自己能过同一套校验时,才算「用户要的:让不合格图标触发重试」
 * 落了地。只测 `validateAlchemyOutput` 返回 ok=false 证明不了这条链路。
 * 全部用内存桩 `StubLlmClient`,不联网、不调真实 LLM。
 *
 * 钉的是:
 *   · 四类不合格图标各自第一轮被拒、第二轮用合格输出补上,`degraded=false`、`attempts=2`;
 *   · 第二轮的提示词里带得出错误码与可操作的中文原因(修复提示传回去了);
 *   · 全部三轮都不合格 ⇒ `degraded=true`、调用 MAX_RETRY+1 次,降级产物自己过 `validateAlchemyOutput`;
 *   · `allowDegrade=false` 时抛错,错误串里带 ICON_* 码;
 *   · LLM 网关常返回 JSON 字符串而不是对象,字符串形态走同一条路;
 *   · 整条 `forge()`:全部不合格 ⇒ 仍然 ok、degraded、立牌有墨点且不是整面色砖。
 *
 * 怎么变红:把 `validateAlchemyOutput` 里调用 `checkIconVisible` 的那一步去掉,第一条就红
 * (修前基线上不合格图标第一轮就被放行);把降级器的图标换成整面实心,第三条与最后一条红。
 *
 * `test()` 不等待 async 回调:全部异步结果在顶层 await 里先收齐,`test()` 里只做同步断言。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type { LLMAlchemyOutputSchema } from '../shared/types/alchemy.ts';
import {
  FEW_SHOTS,
  MAX_RETRY,
  MIN_INK_PIXELS,
  MemoryDewLedger,
  MemoryRecipeStore,
  SILHOUETTE_ART,
  StubLlmClient,
  checkGate,
  createAlchemyService,
  generateWithRetry,
  promptMaterialsOf,
  validateAlchemyOutput,
} from '../server/src/alchemy/index.ts';
import { BaseSilhouette } from '../shared/types/alchemy.ts';

const BLANK = '0'.repeat(16);

function cloneOut(): LLMAlchemyOutputSchema {
  return JSON.parse(JSON.stringify(FEW_SHOTS[0].output)) as LLMAlchemyOutputSchema;
}

function withIcon(art: string[]): LLMAlchemyOutputSchema {
  const o = cloneOut();
  o.visual_style.pixel_icon_16x16 = art;
  return o;
}

const SOLID = Array.from({ length: 16 }, () => '1'.repeat(16));

/** 12 个互不相邻的孤立点,字符 1 / 2 交替。 */
function dots12(): string[] {
  const g = Array.from({ length: 16 }, () => BLANK.split(''));
  let n = 0;
  for (const y of [1, 4, 7, 10]) {
    for (const x of [1, 4, 7, 10, 13]) {
      if (n >= 12) continue;
      g[y][x] = n % 2 === 0 ? '1' : '2';
      n += 1;
    }
  }
  return g.map((r) => r.join(''));
}

const MONO_SWORD = SILHOUETTE_ART[BaseSilhouette.SWORD].map((r) => r.replace(/[1-4]/g, '1'));

function allWhite(): LLMAlchemyOutputSchema {
  const o = cloneOut();
  o.visual_style.primary_color_hex = '#ffffff';
  o.visual_style.secondary_color_hex = '#ffffff';
  o.visual_style.outline_color_hex = '#ffffff';
  return o;
}

const gate = checkGate({ itemIds: [156, 126] });
const input = { materials: promptMaterialsOf([156, 126]), gate, lvProf: 0, useDew: false, allowDegrade: true };

interface BadCase {
  name: string;
  code: string;
  phrase: string;
  bad: LLMAlchemyOutputSchema;
}

const CASES: BadCase[] = [
  { name: '整面实心', code: 'ICON_TOO_SOLID', phrase: '整张图被填满成了一块色砖', bad: withIcon(SOLID) },
  { name: '12 个孤立点', code: 'ICON_SCATTERED', phrase: '图案散成了零碎的点', bad: withIcon(dots12()) },
  { name: '单字符剪影', code: 'ICON_FLAT', phrase: '别整张图只用一个字符', bad: withIcon(MONO_SWORD) },
  { name: '三色全白', code: 'ICON_LOW_CONTRAST', phrase: '图里用到的颜色太接近', bad: allWhite() },
];

/* ── 顶层 await:先收齐异步结果 ── */
const retried = [] as Array<{ c: BadCase; llm: StubLlmClient; out: Awaited<ReturnType<typeof generateWithRetry>> }>;
for (const c of CASES) {
  const llm = new StubLlmClient({ replies: [c.bad, cloneOut()] });
  retried.push({ c, llm, out: await generateWithRetry(llm, input) });
}

const llmAll = new StubLlmClient({ reply: withIcon(SOLID) });
const outAll = await generateWithRetry(llmAll, input);

let errNoDegrade = '';
try {
  await generateWithRetry(new StubLlmClient({ reply: withIcon(SOLID) }), { ...input, allowDegrade: false });
} catch (e) {
  errNoDegrade = e instanceof Error ? e.message : String(e);
}

const llmStr = new StubLlmClient({ replies: [JSON.stringify(withIcon(SOLID)), JSON.stringify(cloneOut())] });
const outStr = await generateWithRetry(llmStr, input);

const llmForge = new StubLlmClient({ reply: withIcon(SOLID) });
const storeForge = new MemoryRecipeStore();
const svc = createAlchemyService({ store: storeForge, llm: llmForge, dewLedger: new MemoryDewLedger() });
const forged = await svc.forge({ itemIds: [112, 126], playerName: '离线玩家' });

test('T1 四类不合格图标:第一轮被拒、第二轮补上,不降级,恰好 2 次调用', () => {
  for (const { c, llm, out } of retried) {
    eq(out.degraded, false, `${c.name}:补上合格输出后不该降级`);
    eq(out.attempts.length, 2, `${c.name}:应是 2 轮`);
    eq(out.attempts[0].ok, false, `${c.name}:第一轮应被拒`);
    ok(
      out.attempts[0].errors.some((e) => e.includes(c.code) && e.includes('visual_style.pixel_icon_16x16')),
      `${c.name}:第一轮错误里要带 ${c.code} 与路径,实际 ${out.attempts[0].errors.join(' | ')}`,
    );
    eq(out.attempts[1].ok, true, `${c.name}:第二轮应通过`);
    eq(llm.calls, 2, `${c.name}:调用次数`);
    eq(out.tokensUsed, 2, `${c.name}:tokensUsed`);
  }
});

test('T2 修复提示:第二轮提示词带得出错误码与可操作的中文原因,第一轮提示词没有', () => {
  for (const { c, llm } of retried) {
    ok(!llm.prompts[0].includes(c.code), `${c.name}:第一轮提示词不该带 ${c.code}`);
    ok(llm.prompts[1].includes(c.code), `${c.name}:第二轮提示词要带 ${c.code}`);
    ok(llm.prompts[1].includes(c.phrase), `${c.name}:第二轮提示词要带原因「${c.phrase}」`);
  }
});

test('T3 三轮都不合格:降级、恰好 MAX_RETRY+1 次调用,降级产物自己过完整校验', () => {
  eq(MAX_RETRY, 2, '重试上限是 2');
  eq(outAll.degraded, true, '应降级');
  eq(llmAll.calls, MAX_RETRY + 1, '调用次数');
  eq(outAll.attempts.length, MAX_RETRY + 1, '轮数');
  for (const a of outAll.attempts) {
    eq(a.ok, false, '每一轮都不合格');
    ok(a.errors.some((e) => e.includes('ICON_TOO_SOLID')), `每一轮的错误都要带 ICON_TOO_SOLID:${a.errors.join(' | ')}`);
  }
  ok(typeof outAll.degradeReason === 'string' && outAll.degradeReason.length > 0, '要有降级原因');
  const v = validateAlchemyOutput(outAll.schema);
  ok(v.ok, `降级产物必须过新校验:${v.issues.map((i) => `${i.path} [${i.code}]`).join(' | ')}`);
  ok(
    outAll.schema.visual_style.pixel_icon_16x16.join('') !== SOLID.join(''),
    '降级产物不能还是那块色砖',
  );
});

test('T4 allowDegrade=false:三轮不合格抛错,错误串里带 ICON_* 码', () => {
  ok(errNoDegrade.includes('ICON_TOO_SOLID'), `实际:${errNoDegrade}`);
  ok(errNoDegrade.includes(String(MAX_RETRY + 1)), `要说明连续 ${MAX_RETRY + 1} 轮:${errNoDegrade}`);
});

test('T5 JSON 字符串形态的回复(HTTP 网关)走同一条重试链', () => {
  eq(outStr.degraded, false);
  eq(outStr.attempts.length, 2);
  eq(outStr.attempts[0].ok, false);
  ok(outStr.attempts[0].errors.some((e) => e.includes('ICON_TOO_SOLID')), outStr.attempts[0].errors.join(' | '));
  ok(llmStr.prompts[1].includes('ICON_TOO_SOLID'), '第二轮提示词带码');
});

test('T6 整条 forge():全部不合格 ⇒ 仍 ok、降级、立牌有墨点且不是整面色砖、产物自己合格', () => {
  if (!forged.ok) throw new Error(`forge 应成功,实际:${forged.message}`);
  eq(forged.degraded, true, '应标记为降级产物');
  eq(llmForge.calls, MAX_RETRY + 1, 'LLM 调用次数');
  ok(forged.icon.raster.inkPixels >= MIN_INK_PIXELS, `立牌墨点 ${forged.icon.raster.inkPixels}`);
  ok(forged.icon.raster.inkPixels < 193, `立牌不能是整面色砖,实际墨点 ${forged.icon.raster.inkPixels}`);
  ok(validateAlchemyOutput(forged.schema).ok, '入库的产物必须过新校验');
  eq(storeForge.size, 1, '降级产物照常入库冠名');
});

report('WS-FND-682');

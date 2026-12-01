/**
 * WS-FND-247 炼金真实 LLM 客户端判据(车道 B)。
 *
 * 全部走本机 127.0.0.1 随机端口的 node:http 假服务器,不外呼网络。
 * 钉住的行为:
 *   · 三个必需环境变量缺任一 ⇒ 回退 StubLlmClient,描述不含 key;
 *   · 非 2xx / 超时 / 非 JSON / choices 缺失 / 连接失败 ⇒ 抛带原因的 Error,且不含 key;
 *   · 隐私:完整 forge 链路里请求体不含玩家名,key 只出现在 Authorization 头;
 *   · 失败可重试:LLM 调用失败走 generateWithRetry 的重试链,最终降级而不是抛出。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { report, results, test } from '../shared/testing/harness.ts';

import { HttpLlmClient, llmClientFromEnv } from '../server/src/alchemy/http_llm.ts';
import { MemoryRecipeStore, StubLlmClient, type LlmClient } from '../server/src/alchemy/cache.ts';
import { createAlchemyService } from '../server/src/alchemy/index.ts';
import { checkGate } from '../server/src/alchemy/gate.ts';
import { itemName, itemTags } from '../shared/constants/items.ts';
import {
  ALCHEMY_JSON_SCHEMA,
  CATEGORY_MECHANIC_ALLOWED,
  COUNTER_EXAMPLES,
  FEW_SHOTS,
  SYSTEM_PROMPT,
  buildCounterExampleMessages,
  buildFewShotMessages,
  buildUserPrompt,
  issueMessages,
  selfCheckFewShots,
  validateAlchemyOutput,
} from '../server/src/alchemy/prompt.ts';

/** 异步版 `test`:harness 的 `test()` 不 await,传 async 进去会静默假绿,所以每条自己 await 并写进 results。 */
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

const KEY = 'sk-test-SECRET-9f3a7c1d';
const PLAYER = '测试玩家甲';

const FULL_ENV: Record<string, string> = {
  ALCHEMY_LLM_BASE_URL: 'http://127.0.0.1:3000/v1',
  ALCHEMY_LLM_MODEL: 'test-model',
  ALCHEMY_LLM_API_KEY: KEY,
};

/* ══════════════ 假服务器 ══════════════ */

interface Captured {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

interface Fake {
  /** 形如 http://127.0.0.1:端口/v1,可直接当 baseUrl */
  baseUrl: string;
  seen: Captured[];
  close: () => Promise<void>;
}

type Handler = (req: Captured, res: http.ServerResponse, nth: number) => void;

async function startFake(handler: Handler): Promise<Fake> {
  const seen: Captured[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const cap: Captured = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      seen.push(cap);
      handler(cap, res, seen.length);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function withFake(handler: Handler, run: (fake: Fake) => Promise<void>): Promise<void> {
  const fake = await startFake(handler);
  try {
    await run(fake);
  } finally {
    await fake.close();
  }
}

function replyChat(res: http.ServerResponse, content: unknown): void {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ id: 'x', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
}

function replyRaw(res: http.ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(text);
}

async function failureOf(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
  return assert.fail('应当抛错,却成功返回了');
}

function clientFor(fake: Fake, timeoutMs = 2000): HttpLlmClient {
  return new HttpLlmClient({ baseUrl: fake.baseUrl, model: 'test-model', apiKey: KEY, timeoutMs });
}

function envWith(name: string, value: string | undefined): Record<string, string | undefined> {
  const e: Record<string, string | undefined> = { ...FULL_ENV };
  if (value === undefined) delete e[name];
  else e[name] = value;
  return e;
}

/* ══════════════ H1~H2 环境变量装配 ══════════════ */

for (const name of Object.keys(FULL_ENV)) {
  for (const [label, value] of [['缺失', undefined], ['空串', ''], ['纯空白', '   ']] as const) {
    test(`H1 ${name} ${label} ⇒ 回退 Stub,描述指明缺项且不含 key`, () => {
      const r = llmClientFromEnv(envWith(name, value));
      assert.equal(r.kind, 'stub');
      assert.ok(r.client instanceof StubLlmClient, '应回退到 StubLlmClient');
      assert.ok(r.description.includes(name), `描述应指明缺的是 ${name}:${r.description}`);
      assert.ok(!r.description.includes(KEY), '描述不得含 key');
    });
  }
}

test('H1 三项全缺 ⇒ 回退 Stub', () => {
  const r = llmClientFromEnv({});
  assert.equal(r.kind, 'stub');
  assert.ok(r.client instanceof StubLlmClient);
  for (const name of Object.keys(FULL_ENV)) assert.ok(r.description.includes(name), `描述应列出 ${name}`);
});

test('H2 三项齐 ⇒ HttpLlmClient,描述含地址 / 模型 / 默认超时且不含 key', () => {
  const r = llmClientFromEnv(FULL_ENV);
  assert.equal(r.kind, 'http');
  assert.ok(r.client instanceof HttpLlmClient);
  assert.ok(r.description.includes('http://127.0.0.1:3000/v1'), r.description);
  assert.ok(r.description.includes('test-model'), r.description);
  assert.ok(r.description.includes('20000ms'), `默认超时应为 20000ms:${r.description}`);
  assert.ok(!r.description.includes(KEY), '描述不得含 key');
});

test('H2 ALCHEMY_LLM_TIMEOUT_MS 合法值被采纳', () => {
  const r = llmClientFromEnv({ ...FULL_ENV, ALCHEMY_LLM_TIMEOUT_MS: '1500' });
  assert.equal(r.kind, 'http');
  assert.ok(r.description.includes('1500ms'), r.description);
  assert.ok(!r.description.includes('20000ms'), r.description);
});

for (const bad of ['abc', '0', '-5', '', '  ', 'NaN', '1.5', '2147483648', '99999999999']) {
  test(`H2 ALCHEMY_LLM_TIMEOUT_MS=${JSON.stringify(bad)} 非法 ⇒ 用默认 20000ms`, () => {
    const r = llmClientFromEnv({ ...FULL_ENV, ALCHEMY_LLM_TIMEOUT_MS: bad });
    assert.equal(r.kind, 'http');
    assert.ok(r.description.includes('20000ms'), r.description);
  });
}

/* ══════════════ H3~H5 请求形状与成功路径 ══════════════ */

await atest('H3 请求形状:POST /chat/completions,Bearer 头,system + few-shot + user,schema 走 response_format', async () => {
  await withFake((_r, res) => replyChat(res, '{"hello":1}'), async (fake) => {
    const out = await clientFor(fake).generateJson('用户提示词甲', ALCHEMY_JSON_SCHEMA);
    assert.equal(out, '{"hello":1}', '应原样返回 choices[0].message.content 字符串');

    assert.equal(fake.seen.length, 1);
    const req = fake.seen[0];
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, `Bearer ${KEY}`);
    assert.match(String(req.headers['content-type']), /application\/json/);

    const body = JSON.parse(req.body);
    assert.equal(body.model, 'test-model');
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[0].content, SYSTEM_PROMPT);
    const last = body.messages[body.messages.length - 1];
    assert.deepEqual(last, { role: 'user', content: '用户提示词甲' });
    const shots = buildFewShotMessages();
    assert.deepEqual(body.messages.slice(1, 1 + shots.length), shots, 'system 之后应紧跟既有 few-shot');
    const counters = buildCounterExampleMessages();
    assert.ok(counters.length >= 4, '应有 2~3 个反例,每个 2 条消息');
    assert.deepEqual(
      body.messages.slice(1 + shots.length, 1 + shots.length + counters.length),
      counters,
      '正例之后应紧跟反例',
    );
    assert.equal(body.messages.length, 2 + shots.length + counters.length, 'messages = system + 正例 + 反例 + user');
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.response_format.json_schema.strict, true);
    assert.deepEqual(body.response_format.json_schema.schema, ALCHEMY_JSON_SCHEMA);
  });
});

await atest('H4 baseUrl 带尾斜杠也命中 /v1/chat/completions', async () => {
  await withFake((_r, res) => replyChat(res, 'ok'), async (fake) => {
    const c = new HttpLlmClient({ baseUrl: `${fake.baseUrl}/`, model: 'm', apiKey: KEY, timeoutMs: 2000 });
    await c.generateJson('p', {});
    assert.equal(fake.seen[0].url, '/v1/chat/completions');
  });
});

/* ══════════════ H5~H9 失败路径:带原因、不含 key ══════════════ */

for (const status of [401, 429, 500, 503]) {
  await atest(`H5 HTTP ${status} ⇒ 抛 Error,含状态码与服务端原因,不含 key`, async () => {
    await withFake((_r, res) => replyRaw(res, status, JSON.stringify({ error: { message: '额度用尽' } })), async (fake) => {
      const err = await failureOf(clientFor(fake).generateJson('p', {}));
      assert.ok(err.message.includes(String(status)), err.message);
      assert.ok(err.message.includes('额度用尽'), `应带服务端给的原因:${err.message}`);
      assert.equal(err.message, `LLM 网关返回 HTTP ${status}:额度用尽`, '应只带提取出的原因,不是整段响应体');
      assert.ok(!err.message.includes(KEY));
    });
  });
}

await atest('H5 服务端 error 是字符串形态 ⇒ 同样提取原因', async () => {
  await withFake((_r, res) => replyRaw(res, 429, JSON.stringify({ error: '请求太频繁' })), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.equal(err.message, 'LLM 网关返回 HTTP 429:请求太频繁');
  });
});

await atest('H5 服务端把 key 回显在错误体里 ⇒ 错误信息仍不含 key', async () => {
  await withFake((_r, res) => replyRaw(res, 401, `Incorrect API key provided: ${KEY}`), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.ok(err.message.includes('401'), err.message);
    assert.ok(!err.message.includes(KEY), `错误信息泄露了 key:${err.message}`);
  });
});

await atest('H5 服务端回显的 key 落在截断边界 ⇒ 先抹后截,不留 key 前缀', async () => {
  await withFake((_r, res) => replyRaw(res, 500, `${'x'.repeat(190)}${KEY}${'y'.repeat(50)}`), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.ok(!err.message.includes(KEY.slice(0, 8)), `错误信息残留了 key 前缀:${err.message}`);
  });
});

await atest('H5 截断边界:恰 200 字原样保留,201 字截断为 200 字 + 省略号', async () => {
  for (const [n, expected] of [[200, 'z'.repeat(200)], [201, `${'z'.repeat(200)}…`]] as const) {
    await withFake((_r, res) => replyRaw(res, 502, 'z'.repeat(n)), async (fake) => {
      const err = await failureOf(clientFor(fake).generateJson('p', {}));
      assert.equal(err.message, `LLM 网关返回 HTTP 502:${expected}`, `${n} 字的服务端原因`);
    });
  }
});

await atest('H5 服务端回超长文本 ⇒ 错误信息被截断并以省略号收尾', async () => {
  await withFake((_r, res) => replyRaw(res, 502, 'z'.repeat(5000)), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.ok(err.message.length < 300, `未截断:${err.message.length} 字`);
    assert.ok(err.message.endsWith('…'), err.message.slice(-10));
  });
});

await atest('H5 服务端回多行文本 ⇒ 错误信息压成单行', async () => {
  await withFake((_r, res) => replyRaw(res, 500, 'line1\n\n  line2   spaced\n'), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.equal(err.message, 'LLM 网关返回 HTTP 500:line1 line2 spaced');
  });
});

await atest('H6 超时 ⇒ 抛 Error,含「超时」与毫秒数,按时返回且不含 key', async () => {
  await withFake(() => { /* 永不应答 */ }, async (fake) => {
    const t0 = Date.now();
    const err = await failureOf(clientFor(fake, 150).generateJson('p', {}));
    const elapsed = Date.now() - t0;
    assert.ok(err.message.includes('超时'), err.message);
    assert.ok(err.message.includes('150'), err.message);
    assert.ok(!err.message.includes(KEY));
    assert.ok(elapsed >= 100 && elapsed < 1500, `应在超时点附近返回,实际 ${elapsed}ms`);
  });
});

await atest('H6 定时器清理:成功 / HTTP 失败 / 连接失败三条路径都清掉自己的超时定时器', async () => {
  const MARK = 54321;
  const made: unknown[] = [];
  const cleared = new Set<unknown>();
  const g = globalThis as unknown as { setTimeout: (...a: unknown[]) => unknown; clearTimeout: (h: unknown) => void };
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  g.setTimeout = (...a: unknown[]) => {
    const h = realSet(...a);
    if (a[1] === MARK) made.push(h);
    return h;
  };
  g.clearTimeout = (h: unknown) => {
    cleared.add(h);
    realClear(h);
  };
  try {
    await withFake((_r, res) => replyChat(res, 'ok'), async (fake) => {
      await clientFor(fake, MARK).generateJson('p', {});
    });
    await withFake((_r, res) => replyRaw(res, 500, 'boom'), async (fake) => {
      await failureOf(clientFor(fake, MARK).generateJson('p', {}));
    });
    const dead = await startFake(() => { /* 不会被调用 */ });
    const client = clientFor(dead, MARK);
    await dead.close();
    await failureOf(client.generateJson('p', {}));
  } finally {
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
  }
  assert.equal(made.length, 3, `三次调用应各建 1 个超时定时器,实际 ${made.length}`);
  for (const h of made) assert.ok(cleared.has(h), '超时定时器没有被清掉(进程会被它拖住直到超时点)');
});

await atest('H7 200 非 JSON 且回显 key ⇒ 错误信息不含 key', async () => {
  await withFake((_r, res) => replyRaw(res, 200, `gateway echo ${KEY}`), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.match(err.message, /不是 JSON/);
    assert.ok(!err.message.includes(KEY), `错误信息泄露了 key:${err.message}`);
  });
});

await atest('H7 200 但不是 JSON ⇒ 抛 Error「不是 JSON」', async () => {
  await withFake((_r, res) => replyRaw(res, 200, '<html>bad gateway</html>'), async (fake) => {
    const err = await failureOf(clientFor(fake).generateJson('p', {}));
    assert.match(err.message, /不是 JSON/);
    assert.ok(!err.message.includes(KEY));
  });
});

const BAD_CHOICES: [string, unknown][] = [
  ['缺 choices', {}],
  ['choices 为空数组', { choices: [] }],
  ['choices[0] 无 message', { choices: [{}] }],
  ['content 为 null', { choices: [{ message: { content: null } }] }],
  ['content 为空串', { choices: [{ message: { content: '' } }] }],
  ['content 不是字符串', { choices: [{ message: { content: { a: 1 } } }] }],
  ['响应体是 JSON null', null],
];
for (const [label, payload] of BAD_CHOICES) {
  await atest(`H8 ${label} ⇒ 抛 Error「choices/content」`, async () => {
    await withFake((_r, res) => replyRaw(res, 200, JSON.stringify(payload)), async (fake) => {
      const err = await failureOf(clientFor(fake).generateJson('p', {}));
      assert.match(err.message, /缺少 choices\[0\]\.message\.content/);
      assert.ok(!err.message.includes(KEY));
    });
  });
}

await atest('H8 多个 choices 取第 0 个', async () => {
  const payload = { choices: [{ message: { content: 'first' } }, { message: { content: 'second' } }] };
  await withFake((_r, res) => replyRaw(res, 200, JSON.stringify(payload)), async (fake) => {
    assert.equal(await clientFor(fake).generateJson('p', {}), 'first');
  });
});

await atest('H9 连接被拒 ⇒ 抛 Error,带底层原因(ECONNREFUSED),不含 key', async () => {
  const fake = await startFake(() => { /* 不会被调用 */ });
  const client = clientFor(fake);
  await fake.close();
  const err = await failureOf(client.generateJson('p', {}));
  assert.match(err.message, /ECONNREFUSED/, `应带底层原因:${err.message}`);
  assert.ok(!err.message.includes(KEY));
});

/* ══════════════ H10~H12 走完整 forge:隐私 + 重试链 ══════════════ */

await atest('H10 隐私:完整 forge 链路,请求体 / URL / 头里没有玩家名,key 只在 Authorization 头', async () => {
  const shot = FEW_SHOTS[0];
  await withFake((_r, res) => replyChat(res, JSON.stringify(shot.output)), async (fake) => {
    const svc = createAlchemyService({ store: new MemoryRecipeStore(), llm: clientFor(fake) });
    const r = await svc.forge({ itemIds: shot.inputIds, playerName: PLAYER, lvProf: 3 });
    assert.equal(r.ok, true, 'forge 应成功');
    if (!r.ok) return;
    assert.equal(r.degraded, false, '真实客户端成功时不应降级');
    assert.equal(r.row.discoverer_name, PLAYER, '冠名只留在本地行里');
    assert.equal(fake.seen.length, 1, '应恰好外发 1 次请求');

    for (const req of fake.seen) {
      const everything = `${req.url}\n${JSON.stringify(req.headers)}\n${req.body}`;
      assert.ok(!everything.includes(PLAYER), '请求里不得出现玩家名');
      assert.ok(!req.body.includes(KEY), '请求体不得含 key');
      assert.ok(!req.url.includes(KEY), 'URL 不得含 key');
      assert.equal(req.headers.authorization, `Bearer ${KEY}`);
      for (const [h, v] of Object.entries(req.headers)) {
        if (h === 'authorization') continue;
        assert.ok(!String(v).includes(KEY), `头 ${h} 不得含 key`);
      }
    }
  });
});

await atest('H11 首次 500 ⇒ 走重试链,第二次成功不降级;重试回灌的原因里不含 key', async () => {
  const shot = FEW_SHOTS[0];
  await withFake(
    (_r, res, nth) => {
      if (nth === 1) replyRaw(res, 500, `upstream failed for ${KEY}`);
      else replyChat(res, JSON.stringify(shot.output));
    },
    async (fake) => {
      const svc = createAlchemyService({ store: new MemoryRecipeStore(), llm: clientFor(fake) });
      const r = await svc.forge({ itemIds: shot.inputIds, playerName: PLAYER });
      assert.equal(r.ok, true);
      if (!r.ok) return;
      assert.equal(r.degraded, false);
      assert.equal(fake.seen.length, 2);
      assert.ok(fake.seen[1].body.includes('HTTP 500'), '第二次请求应回灌上一轮失败原因(含状态码)');
      assert.ok(!fake.seen[1].body.includes(KEY), '回灌的原因里不得含 key');
    },
  );
});

await atest('H12 连续失败 ⇒ 恰好 3 次调用后确定性降级,不抛、不外泄', async () => {
  await withFake((_r, res) => replyRaw(res, 503, 'busy'), async (fake) => {
    const svc = createAlchemyService({ store: new MemoryRecipeStore(), llm: clientFor(fake) });
    const r = await svc.forge({ itemIds: FEW_SHOTS[0].inputIds, playerName: PLAYER });
    assert.equal(r.ok, true, '降级仍应出货');
    if (!r.ok) return;
    assert.equal(r.degraded, true);
    assert.equal(fake.seen.length, 3, 'MAX_RETRY=2 ⇒ 共 3 次调用');
    for (const req of fake.seen) assert.ok(!req.body.includes(PLAYER));
  });
});

/* ══════════════ P1~P6 prompt 强化:反例 / 合理性校验 / 提示词硬约束 ══════════════ */

const BASE = FEW_SHOTS[0];

function outputWith(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...BASE.output, ...patch };
}

function codesOf(raw: unknown): string[] {
  return validateAlchemyOutput(raw).issues.map((i) => i.code);
}

function scriptedLlm(script: (nth: number) => unknown): { client: LlmClient; prompts: string[] } {
  const prompts: string[] = [];
  const client: LlmClient = {
    async generateJson(prompt: string): Promise<unknown> {
      prompts.push(prompt);
      return JSON.stringify(script(prompts.length));
    },
  };
  return { client, prompts };
}

function sortedKey(ids: readonly number[]): string {
  return [...ids].sort((a, b) => a - b).join('_');
}

/* ── P1 反例 few-shot ── */

test('P1 反例数量 2~3,且「硬凑」「材料冲突」两种场景都有', () => {
  assert.ok(COUNTER_EXAMPLES.length >= 2 && COUNTER_EXAMPLES.length <= 3, `实际 ${COUNTER_EXAMPLES.length} 个`);
  const kinds = COUNTER_EXAMPLES.map((c) => c.kind);
  assert.ok(kinds.includes('FORCED_COMBO'), '缺「硬凑组合」反例');
  assert.ok(kinds.includes('CLASHING_MATERIALS'), '缺「材料互相冲突」反例');
});

test('P1 每个反例都通过 validateAlchemyOutput 结构校验:ok、零 issue、机制不被纠正', () => {
  assert.ok(COUNTER_EXAMPLES.length > 0, '反例不能为空');
  for (const c of COUNTER_EXAMPLES) {
    const r = validateAlchemyOutput(c.output);
    assert.equal(r.ok, true, `${c.output.item_name}:${issueMessages(r.issues).join(' / ')}`);
    assert.equal(r.issues.length, 0, `${c.output.item_name} 应零 issue:${issueMessages(r.issues).join(' / ')}`);
    assert.equal(r.corrected, false, `${c.output.item_name} 的机制不应被类别矩阵纠正`);
  }
});

test('P1 反例教的是「诚实压分」:分数 ≤ 0.9 且低于门禁建议值;亲和度 / 建议值与 checkGate 真实值逐位一致', () => {
  assert.ok(COUNTER_EXAMPLES.length > 0, '反例不能为空');
  for (const c of COUNTER_EXAMPLES) {
    const g = checkGate({ itemIds: c.inputIds });
    assert.equal(g.pass, true, `${c.output.item_name} 的材料必须能过门禁:${g.message}`);
    assert.equal(c.affinity, g.affinity, `${c.output.item_name} 的亲和度应取门禁真实值`);
    assert.equal(c.suggestedSLogic, g.suggested_s_logic, `${c.output.item_name} 的建议契合度应取门禁真实值`);
    assert.ok(c.output.logic_synergy_score <= 0.9, `${c.output.item_name} 分数 ${c.output.logic_synergy_score} 不够低`);
    assert.ok(
      c.output.logic_synergy_score < c.suggestedSLogic,
      `${c.output.item_name} 的分数必须低于门禁建议值 ${c.suggestedSLogic},否则教不出「词条匹配但语义说不通就压分」`,
    );
  }
});

test('P1 反例的材料 id 与名字同物品表一致,组合互不重复且不与三个正例重复', () => {
  assert.ok(COUNTER_EXAMPLES.length > 0, '反例不能为空');
  const positive = new Set(FEW_SHOTS.map((f) => sortedKey(f.inputIds)));
  const seen = new Set<string>();
  for (const c of COUNTER_EXAMPLES) {
    assert.ok(c.inputIds.length >= 2 && c.inputIds.length <= 4, `材料数 ${c.inputIds.length} 应为 2~4`);
    assert.equal(c.inputNames.length, c.inputIds.length);
    c.inputIds.forEach((id, i) => assert.equal(c.inputNames[i], itemName(id), `id ${id} 的名字应与物品表一致`));
    const key = sortedKey(c.inputIds);
    assert.ok(!positive.has(key), `反例组合 ${key} 与正例重复`);
    assert.ok(!seen.has(key), `反例组合 ${key} 重复`);
    seen.add(key);
  }
});

test('P1 buildCounterExampleMessages:user/assistant 成对,assistant 是反例原 JSON,user 带亲和度与材料名', () => {
  const msgs = buildCounterExampleMessages();
  assert.ok(msgs.length >= 4, `实际 ${msgs.length} 条`);
  assert.equal(msgs.length, COUNTER_EXAMPLES.length * 2);
  COUNTER_EXAMPLES.forEach((c, i) => {
    const u = msgs[i * 2];
    const a = msgs[i * 2 + 1];
    assert.equal(u.role, 'user');
    assert.equal(a.role, 'assistant');
    assert.deepEqual(JSON.parse(a.content), c.output);
    assert.ok(u.content.includes(c.affinity.toFixed(3)), '用户消息应带门禁亲和度');
    for (const n of c.inputNames) assert.ok(u.content.includes(n), `用户消息应列出材料 ${n}`);
    for (const id of c.inputIds) {
      const line = `词条:${itemTags(id).join('、')}`;
      assert.ok(u.content.includes(line), `用户消息应带材料 #${id} 的真实词条「${line}」,否则模型看不出为什么冲突 / 硬凑`);
    }
  });
});

test('P1 回归钉:正例仍是 3 个且 selfCheckFewShots 通过(WS-06 钉着数量,反例不得并入)', () => {
  assert.equal(FEW_SHOTS.length, 3);
  const r = selfCheckFewShots();
  assert.equal(r.ok, true, r.errors.join(' / '));
});

/* ── P2 合理性校验(可判定) ── */

for (const [label, name] of [['空串', ''], ['纯空白', '   '], ['单字', '炉'], ['17 字过长', '长'.repeat(17)]] as const) {
  test(`P2 名称${label} ⇒ 硬失败 LENGTH(既有校验的回归钉)`, () => {
    const r = validateAlchemyOutput(outputWith({ item_name: name }));
    assert.equal(r.ok, false);
    assert.ok(r.issues.some((i) => i.code === 'LENGTH' && i.path === 'item_name'), codesOf(outputWith({ item_name: name })).join(','));
  });
}

for (const name of ['', '   ']) {
  test(`P2 空名只报一条 LENGTH,不叠加 NAME_NO_TEXT(别白占重试回灌的行数):${JSON.stringify(name)}`, () => {
    const codes = validateAlchemyOutput(outputWith({ item_name: name })).issues.filter((i) => i.path === 'item_name').map((i) => i.code);
    assert.deepEqual(codes, ['LENGTH']);
  });
}

for (const name of ['炉灵', '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳']) {
  test(`P2 边界:${name.length} 字名称仍合格且零 issue`, () => {
    const r = validateAlchemyOutput(outputWith({ item_name: name }));
    assert.equal(r.ok, true, issueMessages(r.issues).join(' / '));
    assert.equal(r.issues.length, 0, issueMessages(r.issues).join(' / '));
  });
}

for (const name of ['？？？？', '。。。。', '12345', '!!!!', '～～～～']) {
  test(`P2 名称不含任何文字 ${JSON.stringify(name)} ⇒ 硬失败 NAME_NO_TEXT`, () => {
    const r = validateAlchemyOutput(outputWith({ item_name: name }));
    assert.equal(r.ok, false);
    assert.ok(codesOf(outputWith({ item_name: name })).includes('NAME_NO_TEXT'), `实际 code:${codesOf(outputWith({ item_name: name })).join(',')}`);
  });
}

test('P2 名称夹数字但含文字不误伤', () => {
  const r = validateAlchemyOutput(outputWith({ item_name: '三号1炉灵' }));
  assert.equal(r.ok, true, issueMessages(r.issues).join(' / '));
  assert.ok(!r.issues.some((i) => i.code === 'NAME_NO_TEXT'));
});

const MATERIAL_NAMES = [...new Set(FEW_SHOTS.flatMap((f) => [...f.inputNames]))];

for (const n of MATERIAL_NAMES) {
  for (const [label, variant] of [['原样', n], ['首尾空白', ` ${n} `], ['带标点', `${n}!`], ['括号包裹', `「${n}」`]] as const) {
    test(`P2 名称直接复制材料名(${label})${n} ⇒ 硬失败 NAME_IS_MATERIAL`, () => {
      const raw = outputWith({ item_name: variant });
      const r = validateAlchemyOutput(raw);
      assert.equal(r.ok, false, '抄材料名必须硬失败');
      assert.ok(codesOf(raw).includes('NAME_IS_MATERIAL'), `实际 code:${codesOf(raw).join(',')}`);
    });
  }
  test(`P2 名称只是含有材料名「${n}」但不等于它 ⇒ 不误伤`, () => {
    for (const variant of [`${n}之魂`, `小${n}`]) {
      const r = validateAlchemyOutput(outputWith({ item_name: variant }));
      assert.equal(r.ok, true, `${variant}:${issueMessages(r.issues).join(' / ')}`);
      assert.ok(!r.issues.some((i) => i.code === 'NAME_IS_MATERIAL'), variant);
    }
  });
}

for (const lore of [
  '攻击力+10的小锤子,敲谁谁都笑出声',
  '防御 20 点的软乎乎外壳,抱着很安心',
  '一碰就造成 15 点伤害,吓你一大跳吧',
]) {
  test(`P2 描述里写进属性数值 ⇒ 硬失败 LORE_HAS_STATS:${lore.slice(0, 8)}…`, () => {
    const raw = outputWith({ lore_description: lore });
    assert.equal(validateAlchemyOutput(raw).ok, false);
    assert.ok(codesOf(raw).includes('LORE_HAS_STATS'), `实际 code:${codesOf(raw).join(',')}`);
  });
}

for (const lore of [
  '它一跑起来,整条走廊都在偷偷打滑。',
  '三只小鸭子排成一排,第一只总在偷笑。',
  '据说它在第 2 个月圆夜才肯醒来,醒来就打哈欠。',
]) {
  test(`P2 正常描述不被误伤:${lore.slice(0, 8)}…`, () => {
    const r = validateAlchemyOutput(outputWith({ lore_description: lore }));
    assert.equal(r.ok, true, issueMessages(r.issues).join(' / '));
    assert.ok(!r.issues.some((i) => i.code === 'LORE_HAS_STATS'));
  });
}

test('P2 三个既有正例仍全部通过新校验(零 issue)', () => {
  for (const fs of FEW_SHOTS) {
    const r = validateAlchemyOutput(fs.output);
    assert.equal(r.ok, true, `${fs.output.item_name}:${issueMessages(r.issues).join(' / ')}`);
    assert.equal(r.issues.length, 0, `${fs.output.item_name}:${issueMessages(r.issues).join(' / ')}`);
  }
});

/* ── P4 新校验走既有重试链(经 createAlchemyService + generateWithRetry,index.ts 只读) ── */

const BAD_CASES: [string, Record<string, unknown>, string][] = [
  ['名称抄材料名', outputWith({ item_name: BASE.inputNames[0] }), 'NAME_IS_MATERIAL'],
  ['名称无文字', outputWith({ item_name: '？？？？' }), 'NAME_NO_TEXT'],
  ['描述写进数值', outputWith({ lore_description: '攻击力+10,防御力+5,好用得不得了' }), 'LORE_HAS_STATS'],
];

for (const [label, bad, code] of BAD_CASES) {
  await atest(`P4 ${label} ⇒ 走重试链:首轮被拒并回灌 ${code},次轮合格不降级`, async () => {
    const llm = scriptedLlm((nth) => (nth === 1 ? bad : BASE.output));
    const svc = createAlchemyService({ store: new MemoryRecipeStore(), llm: llm.client });
    const r = await svc.forge({ itemIds: BASE.inputIds, playerName: PLAYER });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.degraded, false, '次轮合格就不该降级');
    assert.equal(llm.prompts.length, 2, '恰好 1 次重试');
    assert.ok(llm.prompts[1].includes(code), `回灌的错误里应带 ${code}`);
    assert.equal(r.row.item_name, BASE.output.item_name);
  });
}

await atest('P4 连续 3 轮抄材料名 ⇒ 恰好 3 次调用后确定性降级', async () => {
  const llm = scriptedLlm(() => outputWith({ item_name: BASE.inputNames[0] }));
  const svc = createAlchemyService({ store: new MemoryRecipeStore(), llm: llm.client });
  const r = await svc.forge({ itemIds: BASE.inputIds, playerName: PLAYER });
  assert.equal(r.ok, true, '降级仍应出货');
  if (!r.ok) return;
  assert.equal(r.degraded, true);
  assert.equal(llm.prompts.length, 3);
});

/* ── P5 提示词硬约束 ── */

test('P5 SYSTEM_PROMPT 要求名称 / 描述追溯到材料词条', () => {
  assert.ok(SYSTEM_PROMPT.split('\n').some((l) => l.includes('追溯') && l.includes('材料')), '缺「追溯到材料」的要求');
});

test('P5 SYSTEM_PROMPT 明令不得直接拿材料名当产物名', () => {
  const line = SYSTEM_PROMPT.split('\n').find((l) => l.includes('材料名') && /不要|不得|禁止/.test(l));
  assert.ok(line, '缺「不得直接用材料名」的禁令');
});

test('P5 SYSTEM_PROMPT 逐类别列出允许的机制,与 CATEGORY_MECHANIC_ALLOWED 一致且不多列', () => {
  const lines = SYSTEM_PROMPT.split('\n');
  const everyMechanic = new Set(Object.values(CATEGORY_MECHANIC_ALLOWED).flat());
  for (const [cat, mechs] of Object.entries(CATEGORY_MECHANIC_ALLOWED)) {
    const line = lines.find((l) => l.includes(cat));
    assert.ok(line, `没有提到类别 ${cat}`);
    for (const m of mechs) assert.ok(line.includes(m), `${cat} 一行里缺机制 ${m}`);
    for (const m of everyMechanic) {
      if (!mechs.includes(m)) assert.ok(!line.includes(m), `${cat} 一行里不该出现不允许的机制 ${m}`);
    }
  }
});

test('P5 SYSTEM_PROMPT 写明材料互相冲突时怎么办(诚实给低分,不硬编一个和谐的故事)', () => {
  assert.ok(
    SYSTEM_PROMPT.split('\n').some((l) => l.includes('冲突') && l.includes('低分') && l.includes('0.9') && !l.includes('高分')),
    '缺「材料冲突 ⇒ 压到低分(0.9 以下)」的处理说明,或把它写成了高分',
  );
});

test('P5 回归钉:数值铁律与像素说明的措辞保留(WS-06 钉着)', () => {
  assert.ok(/不要输出任何攻击力|不要输出任何属性数值/.test(SYSTEM_PROMPT));
  assert.ok(SYSTEM_PROMPT.includes('pixel_icon_16x16'));
  assert.ok(SYSTEM_PROMPT.includes('"0"'));
  assert.ok(SYSTEM_PROMPT.includes('硬凑'));
});

test('P5 buildUserPrompt 带上「追溯词条、别直接用材料名」的提醒,并点名每个材料名', () => {
  const mats = [
    { id: 1, name: '测试甲料', tags: ['极滑'], value: 1 },
    { id: 2, name: '测试乙料', tags: ['火焰'], value: 1 },
  ];
  const p = buildUserPrompt({ materials: mats, affinity: 0.5, suggestedSLogic: 1.0 });
  assert.ok(p.includes('追溯'), '缺「追溯」提醒');
  const line = p.split('\n').find((l) => l.includes('材料名') && /不要|不得/.test(l));
  assert.ok(line, '缺「不要直接用材料名」的提醒行');
  assert.ok(line.includes('测试甲料') && line.includes('测试乙料'), `提醒行应点名每个材料名:${line}`);
});

test('P5 buildUserPrompt 说明亲和度只是词条匹配,语义冲突 / 硬凑时分数应低于它', () => {
  const p = buildUserPrompt({
    materials: [{ id: 1, name: '测试甲料', tags: ['极滑'], value: 1 }],
    affinity: 0.7,
    suggestedSLogic: 1.065,
  });
  const line = p.split('\n').find((l) => l.includes('冲突') && l.includes('明显低于 1.065'));
  assert.ok(line, '缺「冲突 / 硬凑时低于建议值」的提醒行');
  assert.ok(line.includes('1.065'), `提醒行应点出建议值:${line}`);
});

test('P5 回归钉:重试段仍把上一轮错误回灌', () => {
  const p = buildUserPrompt({
    materials: [{ id: 1, name: '测试甲料', tags: [], value: 1 }],
    affinity: 0.5,
    suggestedSLogic: 1.0,
    attempt: 1,
    previousErrors: ['item_name [NAME_IS_MATERIAL] 示例'],
  });
  assert.ok(p.includes('第 1 次重试'));
  assert.ok(p.includes('× item_name [NAME_IS_MATERIAL] 示例'));
});

/* ── P6 不许动 schema 结构 ── */

test('P6 ALCHEMY_JSON_SCHEMA 与基线逐字节一致(合约:不改 schema 结构)', () => {
  const sha = createHash('sha256').update(JSON.stringify(ALCHEMY_JSON_SCHEMA)).digest('hex');
  assert.equal(sha, '5d21c62f3da9fb22570c8cf7c3e45364893fa279b258e085bc6e412efd535d6e');
});

report('WS-FND-247');

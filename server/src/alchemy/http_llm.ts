/**
 * 炼金 LLM 的 OpenAI 兼容 HTTP 客户端(车道 B)。
 *
 * 协议:`POST ${baseUrl}/chat/completions`,Bearer 鉴权,JSON Schema 走 response_format。
 * 约束:
 *   · 只用全局 fetch,不引入依赖;超时由 AbortController 负责,覆盖「读完响应体」整段;
 *   · 一切失败都抛带原因的 Error,交给 generateWithRetry 重试;用尽后按 allowDegrade 处理(生产装配为明确失败,G73);
 *   · key 只进 Authorization 头 —— 错误信息、描述、日志里一律不出现(服务端回显的也要抹掉);
 *   · 本模块只看得到提示词(材料名 / 词条),玩家名从不进入它的视野。
 */

import { StubLlmClient, type LlmClient } from './cache.ts';
import { SYSTEM_PROMPT, buildCounterExampleMessages, buildFewShotMessages } from './prompt.ts';

export const DEFAULT_TIMEOUT_MS = 20_000;

/** setTimeout 的上限;超过会被 Node 当成 1ms,等于让每次调用立刻超时。 */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** 写进错误信息的服务端原因最多保留的字符数。 */
const REASON_MAX_LEN = 200;

const REQUIRED_ENV = ['ALCHEMY_LLM_BASE_URL', 'ALCHEMY_LLM_MODEL', 'ALCHEMY_LLM_API_KEY'] as const;

export interface HttpLlmConfig {
  /** 形如 `http://127.0.0.1:3000/v1`,尾斜杠可有可无 */
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs?: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** 从非 2xx 的响应体里取服务端给的原因:优先 `error.message`,否则原文。 */
function serverReason(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      const err = parsed.error;
      const message = isRecord(err) ? err.message : err;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch {
    /* 不是 JSON:原样当原因 */
  }
  return text;
}

/** fetch 失败时 err 只是 `fetch failed`,真正的原因(ECONNREFUSED 等)在 cause 里。 */
function describeFetchFailure(err: unknown): string {
  const inner = err instanceof Error && err.cause instanceof Error ? err.cause : err;
  if (!(inner instanceof Error)) return String(inner);
  const code = (inner as { code?: unknown }).code;
  const parts = [typeof code === 'string' ? code : '', inner.message].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(' ') : 'fetch failed';
}

function firstChoiceContent(payload: unknown): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) return undefined;
  const first: unknown = payload.choices[0];
  if (!isRecord(first) || !isRecord(first.message)) return undefined;
  return first.message.content;
}

export class HttpLlmClient implements LlmClient {
  private readonly endpoint: string;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(config: HttpLlmConfig) {
    this.endpoint = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    this.model = config.model;
    this.apiKey = config.apiKey;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async generateJson(prompt: string, schema: object): Promise<unknown> {
    const body = JSON.stringify({
      model: this.model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        ...buildFewShotMessages(),
        ...buildCounterExampleMessages(),
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'alchemy_item', strict: true, schema } },
    });
    const { status, text } = await this.post(body);
    if (status < 200 || status >= 300) {
      throw new Error(`LLM 网关返回 HTTP ${status}:${this.reason(serverReason(text))}`);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`LLM 响应不是 JSON:${this.reason(text)}`);
    }
    const content = firstChoiceContent(payload);
    if (typeof content !== 'string' || content === '') {
      throw new Error('LLM 响应缺少 choices[0].message.content(应为非空字符串)');
    }
    return content;
  }

  private async post(body: string): Promise<{ status: number; text: string }> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    try {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body,
        signal: controller.signal,
      });
      return { status: res.status, text: await res.text() };
    } catch (err) {
      throw new Error(
        timedOut ? `LLM 请求超时(${this.timeoutMs}ms)` : `LLM 请求失败:${this.reason(describeFetchFailure(err))}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** 进错误信息的外来文本:先抹 key、再压成单行、最后截断(顺序不能反,否则截断可能留下 key 的前缀)。 */
  private reason(text: string): string {
    const redacted = this.apiKey === '' ? text : text.split(this.apiKey).join('***');
    const oneLine = redacted.replace(/\s+/g, ' ').trim();
    return oneLine.length > REASON_MAX_LEN ? `${oneLine.slice(0, REASON_MAX_LEN)}…` : oneLine;
  }
}

export interface LlmClientFromEnv {
  client: LlmClient;
  kind: 'http' | 'stub';
  /** 启动日志用的一行描述,绝不含 key */
  description: string;
}

/** 非法值(非正整数 / 超过 setTimeout 上限)一律回默认值。 */
function parseTimeoutMs(raw: string | undefined): number {
  const n = Number((raw ?? '').trim());
  return Number.isSafeInteger(n) && n > 0 && n <= MAX_TIMEOUT_MS ? n : DEFAULT_TIMEOUT_MS;
}

/** 三个必需项齐才建 HttpLlmClient;缺任一回退 StubLlmClient(不外呼;生产装配下新组合的炼金明确失败、不扣料)。 */
export function llmClientFromEnv(env: Record<string, string | undefined>): LlmClientFromEnv {
  const value = (name: string): string => (env[name] ?? '').trim();
  const missing = REQUIRED_ENV.filter((name) => value(name) === '');
  if (missing.length > 0) {
    return {
      client: new StubLlmClient(),
      kind: 'stub',
      description: `炼金 LLM:缺少 ${missing.join('、')},使用 StubLlmClient(不外呼;新组合的 AI 炼金会失败、不扣料)`,
    };
  }
  const baseUrl = value('ALCHEMY_LLM_BASE_URL');
  const model = value('ALCHEMY_LLM_MODEL');
  const timeoutMs = parseTimeoutMs(env.ALCHEMY_LLM_TIMEOUT_MS);
  return {
    client: new HttpLlmClient({ baseUrl, model, apiKey: value('ALCHEMY_LLM_API_KEY'), timeoutMs }),
    kind: 'http',
    description: `炼金 LLM:HttpLlmClient ${baseUrl} 模型 ${model} 超时 ${timeoutMs}ms`,
  };
}

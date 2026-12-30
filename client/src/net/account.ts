/**
 * 账号会话的客户端一侧(G106):注册 / 登录请求,以及本机记住的会话令牌。
 *
 * 令牌按签发它的服务器分开存:`?server=` 能把页面指向任意地址,一台服务器的令牌不能发给另一台。
 */
import { sanitizeUserId, type IdentityStore } from './identity.ts';

export interface StoredAccount {
  userId: string;
  session: string;
}

export type AccountRoute = 'register' | 'login';

export type AccountReply = { ok: true; account: StoredAccount } | { ok: false; error: string };

const KEY_PREFIX = 'sandbox.account:';

/** 联机地址 → 账号接口的根:ws→http、wss→https,路径与查询丢掉。认不出的地址回 null。 */
export function accountBaseOf(wsUrl: string | null): string | null {
  if (wsUrl === null) return null;
  try {
    const u = new URL(wsUrl);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    return `${u.protocol === 'wss:' ? 'https:' : 'http:'}//${u.host}`;
  } catch {
    return null;
  }
}

function accountOf(value: unknown): StoredAccount | null {
  if (typeof value !== 'object' || value === null) return null;
  const { userId, session } = value as { userId?: unknown; session?: unknown };
  const id = sanitizeUserId(userId);
  return id !== null && typeof session === 'string' && session !== '' ? { userId: id, session } : null;
}

export function loadAccount(store: IdentityStore | null, wsUrl: string | null): StoredAccount | null {
  const base = accountBaseOf(wsUrl);
  if (base === null) return null;
  try {
    const raw = store?.getItem(KEY_PREFIX + base) ?? '';
    return raw === '' ? null : accountOf(JSON.parse(raw));
  } catch {
    return null;   /* 存储被禁或内容坏了 ⇒ 当作没登录 */
  }
}

/** 传 null 表示忘掉这台服务器的登录。写不进去回 false,调用方要告诉玩家,否则刷新后又回到登录框。 */
export function saveAccount(
  store: IdentityStore | null, wsUrl: string | null, account: StoredAccount | null,
): boolean {
  const base = accountBaseOf(wsUrl);
  if (base === null || store === null) return false;
  try {
    store.setItem(KEY_PREFIX + base, account === null ? '' : JSON.stringify(account));
    return true;
  } catch {
    return false;
  }
}

/** `invite` 和 `email` 只在注册时随请求发出,登录用不着:服务端按邀请码扣名额;邮箱选填,可留空。 */
export async function requestAccount(
  wsUrl: string | null, route: AccountRoute, name: string, password: string,
  invite = '', email = '', fetcher: typeof fetch = fetch,
): Promise<AccountReply> {
  const base = accountBaseOf(wsUrl);
  if (base === null) return { ok: false, error: 'NO_SERVER' };
  try {
    const res = await fetcher(`${base}/account/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(route === 'register' ? { name, password, invite, email } : { name, password }),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: unknown; error?: unknown };
    const account = body.ok === true ? accountOf(body) : null;
    if (account !== null) return { ok: true, account };
    return { ok: false, error: typeof body.error === 'string' ? body.error : `HTTP_${res.status}` };
  } catch {
    return { ok: false, error: 'NETWORK' };
  }
}

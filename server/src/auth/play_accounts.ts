/**
 * 试玩服的玩家账号(G106):身份由服务端发,客户端自报的 id 单独不算数。
 *
 * 注册、登录、口令散列、限流和封号拒登交给 better-auth(版本在 package.json 里钉死)。
 * 这里只补它没有、或默认不合适的几件事:
 *
 * - 邀请码:前置钩子扣一个名额(这样猜码同样吃限流),注册没成功就在外层退回。不靠后置钩子退:
 *   实测重名时它不运行,名额会白扣。
 * - 来源地址:better-auth 默认信请求自带的 X-Forwarded-For,换个值就绕过限流。这里只认本进程按
 *   真实连接地址填的请求头。加了反向代理后来源地址都一样,限速会变成全站共用,到时要另改。
 * - 跨端口:网页和联机服务端口不同,跨域头和预检由这里回;只放行与联机服务同一主机名的网页。
 * - 认人:`resolve` 直接查会话表,握手因此保持同步。它依赖 better-auth 的表结构,由 WS-FND-920 钉住。
 *
 * userId 在这里生成,前缀 `a_`,不会和浏览器自己生成的 `u_` id 或房主 `u_host` 重合,旧匿名角色因此认领不了。
 * 口令只存散列;**会话令牌在库里是原文**,拿到库文件就能冒用还没过期的会话。
 * 明文 HTTP 下口令和令牌能被抓包,公网部署前要在前面加 TLS。
 *
 * 不复用 `original_local_accounts.ts`:那一套只认直连 TLS、https 同源和邀请码,试玩服是明文 HTTP,
 * 硬接就得放宽它的检查。
 */
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { admin, bearer, username } from 'better-auth/plugins';

type Refusal =
  | 'BAD_NAME' | 'BAD_PASSWORD' | 'BAD_EMAIL' | 'NAME_TAKEN' | 'EMAIL_TAKEN' | 'WRONG_CREDENTIALS'
  | 'BUSY' | 'INVITE_REQUIRED' | 'BANNED';

const STATUS: Record<Refusal, number> = {
  BAD_NAME: 400, BAD_PASSWORD: 400, BAD_EMAIL: 400, NAME_TAKEN: 409, EMAIL_TAKEN: 409,
  WRONG_CREDENTIALS: 401, BUSY: 429, INVITE_REQUIRED: 403, BANNED: 403,
};
/* better-auth 注册时的错误码 → 客户端认的错误码。 */
const SIGNUP_REFUSALS: Record<string, Refusal | undefined> = {
  USERNAME_IS_ALREADY_TAKEN: 'NAME_TAKEN',
  USERNAME_TOO_SHORT: 'BAD_NAME',
  USERNAME_TOO_LONG: 'BAD_NAME',
  INVALID_USERNAME: 'BAD_NAME',
  INVALID_DISPLAY_USERNAME: 'BAD_NAME',
  PASSWORD_TOO_SHORT: 'BAD_PASSWORD',
  PASSWORD_TOO_LONG: 'BAD_PASSWORD',
  INVITE_REQUIRED: 'INVITE_REQUIRED',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'EMAIL_TAKEN',
  INVALID_EMAIL: 'BAD_EMAIL',
};

const NAME_SHAPE = /^[\p{L}\p{N}_]+$/u;
const INVITE_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;
const SESSION_SECONDS = 30 * 24 * 60 * 60;
/* 同时最多处理两个注册/登录,免得 2 核机被口令散列占满。 */
const HASHING_CAP = 2;
const BODY_MAX = 1024;
/* 只用来拼给 better-auth 的请求地址,不对外监听。 */
const BASE = 'http://accounts.invalid';
const ROUTES = new Set(['/account/register', '/account/login', '/account/logout']);
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST',
  'access-control-allow-headers': 'content-type',
} as const;

/** 账号库跟着世界存档走:同目录、同名加后缀。开服脚本和管理命令都用它,免得两边指到两个库。 */
export const accountsPathOf = (savePath: string): string => `${savePath}.accounts.db`;

const normalizeName = (name: string): string => name.normalize('NFKC').toLowerCase();
const refuse = (error: Refusal): [number, object] => [STATUS[error], { ok: false, error }];

/** 浏览器带来的 Origin 要和它访问的联机服务同一主机名(端口可以不同);非浏览器客户端不带 Origin。 */
function pageAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    return new URL(origin).hostname === new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
}

export async function openPlayAccounts(path: string, now: () => number = Date.now) {
  const db = new DatabaseSync(path);
  /* 管理命令是另一个进程,会同时写这个库。 */
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 500;');
  db.exec(`CREATE TABLE IF NOT EXISTS play_invites (
    code TEXT PRIMARY KEY, max_uses INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);`);
  const addInvite = db.prepare('INSERT INTO play_invites (code, max_uses) VALUES (?, ?)');
  const takeInvite = db.prepare('UPDATE play_invites SET used = used + 1 WHERE code = ? AND used < max_uses');
  const returnInvite = db.prepare('UPDATE play_invites SET used = used - 1 WHERE code = ? AND used > 0');
  /* 请求编号 → 它扣掉的邀请码,注册没成功时照此退回。 */
  const held = new Map<string, string>();

  const options = {
    database: db,
    /* 只用来签 cookie,本游戏不用 cookie;认人查库,所以每次启动换一个。 */
    secret: randomBytes(32).toString('base64url'),
    baseURL: BASE,
    basePath: '/account',
    telemetry: { enabled: false },
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 72 },
    session: { expiresIn: SESSION_SECONDS },
    rateLimit: {
      /* 默认只在 NODE_ENV=production 时开,试玩服不设它,要显式打开。 */
      enabled: true,
      customRules: {
        '/sign-up/email': { window: 60, max: 5 },
        '/sign-in/username': { window: 60, max: 10 },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ['x-sandbox-remote'] },
      database: {
        generateId: ({ model }: { model: string }) =>
          (model === 'user' ? 'a_' : '') + randomBytes(12).toString('hex'),
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-up/email') return;
        const code = ctx.headers?.get('x-sandbox-invite') ?? '';
        if (code === '' || Number(takeInvite.run(code).changes) !== 1) {
          throw new APIError('FORBIDDEN', { code: 'INVITE_REQUIRED', message: '需要可用的邀请码' });
        }
        held.set(ctx.headers?.get('x-sandbox-ticket') ?? '', code);
      }),
    },
    plugins: [
      username({
        minUsernameLength: 2,
        maxUsernameLength: 16,
        usernameNormalization: normalizeName,
        usernameValidator: (name: string) => NAME_SHAPE.test(name),
      }),
      /* 只用它的封号字段和「封号者不能登录」;管理接口不对外转发。 */
      admin(),
      bearer(),
    ],
  } satisfies BetterAuthOptions;

  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);

  const findSession = db.prepare(`SELECT s.userId AS userId FROM session s JOIN "user" u ON u.id = s.userId
    WHERE s.token = ? AND s.expiresAt > ? AND COALESCE(u.banned, 0) = 0`);
  const dropSession = db.prepare('DELETE FROM session WHERE token = ?');
  const dropUserSessions = db.prepare('DELETE FROM session WHERE userId = ?');
  const findName = db.prepare('SELECT id FROM "user" WHERE username = ?');
  const markBanned = db.prepare('UPDATE "user" SET banned = ?, banReason = NULL, banExpires = NULL WHERE id = ?');
  let hashing = 0;

  function resolve(session: unknown): string | null {
    if (typeof session !== 'string' || session === '' || session.length > 128) return null;
    const userId = findSession.get(session, new Date(now()).toISOString())?.userId;
    return typeof userId === 'string' ? userId : null;
  }

  function createInvite(uses = 1): string {
    const code = randomBytes(9).toString('base64url');
    addInvite.run(code, uses);
    return code;
  }

  /** 按用户名封号或解封;封号同时删掉会话。没有这个用户名回 false。 */
  function setBanned(name: string, banned: boolean): boolean {
    const id = findName.get(normalizeName(name.trim()))?.id;
    if (typeof id !== 'string') return false;
    markBanned.run(banned ? 1 : 0, id);
    if (banned) dropUserSessions.run(id);
    return true;
  }

  /**
   * 忘记口令:换成随机生成的新口令并删掉旧会话,回新口令;没有这个用户名回 null。
   * 邮箱选填且不验证,没有自助找回,由开服的人把新口令发给本人。封号状态不动。
   * 写法照 better-auth 管理插件的改密(那个接口要管理员会话,这里没有)。
   */
  async function resetPassword(name: string): Promise<string | null> {
    const id = findName.get(normalizeName(name.trim()))?.id;
    if (typeof id !== 'string') return null;
    const password = randomBytes(9).toString('base64url');
    const context = await auth.$context;
    await context.internalAdapter.updatePassword(id, await context.password.hash(password));
    dropUserSessions.run(id);
    return password;
  }

  async function answer(route: string, raw: Buffer, remote: string): Promise<[number, object]> {
    let input: { name?: unknown; password?: unknown; invite?: unknown; email?: unknown; session?: unknown };
    try {
      input = JSON.parse(raw.toString('utf8')) ?? {};
    } catch {
      return [400, { ok: false }];
    }
    if (route === '/account/logout') {
      if (typeof input.session === 'string') dropSession.run(input.session);
      return [200, { ok: true }];
    }
    const registering = route === '/account/register';
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    if (hashing >= HASHING_CAP) return refuse('BUSY');
    hashing += 1;
    const ticket = randomBytes(8).toString('hex');
    let made = false;
    try {
      const headers = new Headers({
        'content-type': 'application/json', origin: BASE,
        'x-sandbox-remote': remote, 'x-sandbox-ticket': ticket,
      });
      if (registering && typeof input.invite === 'string' && INVITE_SHAPE.test(input.invite)) {
        headers.set('x-sandbox-invite', input.invite);
      }
      /* 邮箱选填、不验证。better-auth 要求每个账号有邮箱,没填的给一个收不到信的占位地址。 */
      const typed = typeof input.email === 'string' ? input.email.trim() : '';
      const email = typed === '' ? `${randomBytes(16).toString('hex')}@players.invalid` : typed;
      const body = registering
        ? { email, password, name, username: name }
        : { username: name, password };
      const action = registering ? 'sign-up/email' : 'sign-in/username';
      const out = await auth.handler(new Request(`${BASE}/account/${action}`, {
        method: 'POST', headers, body: JSON.stringify(body),
      }));
      const data = (await out.json().catch(() => null)) as
        { token?: unknown; user?: { id?: unknown }; code?: unknown; message?: unknown } | null;
      if (out.ok && typeof data?.token === 'string' && typeof data.user?.id === 'string') {
        made = true;
        return [200, { ok: true, userId: data.user.id, session: data.token }];
      }
      if (out.status === 429) return refuse('BUSY');
      const code = typeof data?.code === 'string' ? data.code : '';
      if (out.status < 500) {
        if (!registering) return refuse(code === 'BANNED_USER' ? 'BANNED' : 'WRONG_CREDENTIALS');
        /* 入参校验的错误码不分字段,只有报错文字带字段名;别的字段出错仍算未归类。 */
        const badEmail = code === 'VALIDATION_ERROR' && String(data?.message).includes('[body.email]');
        const known = badEmail ? 'BAD_EMAIL' : SIGNUP_REFUSALS[code];
        if (known !== undefined) return refuse(known);
      }
      console.error(`[accounts] ${action} 被拒,未归类:${out.status} ${code}`);
      return [500, { ok: false }];
    } finally {
      const invite = held.get(ticket);
      held.delete(ticket);
      if (invite !== undefined && !made) returnInvite.run(invite);
      hashing -= 1;
    }
  }

  function handleHttp(req: IncomingMessage, res: ServerResponse): boolean {
    const route = (req.url ?? '').split('?')[0]!;
    if (!ROUTES.has(route)) return false;
    const reply = (status: number, body?: object): void => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(status, {
        ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8',
        ...(status === 413 ? { connection: 'close' } : {}),
      });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (!pageAllowed(req.headers.origin, req.headers.host)) {
      reply(403, { ok: false, error: 'BAD_ORIGIN' });
      return true;
    }
    if (req.method === 'OPTIONS') { reply(204); return true; }
    if (req.method !== 'POST') { reply(405, { ok: false }); return true; }
    const remote = req.socket.remoteAddress ?? '';
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (part: Buffer) => {
      size += part.length;
      if (size > BODY_MAX) reply(413, { ok: false });
      else parts.push(part);
    });
    req.on('end', () => {
      if (size > BODY_MAX) return;
      answer(route, Buffer.concat(parts), remote).then(
        ([status, body]) => reply(status, body),
        (error: unknown) => {
          console.error('[accounts] 处理失败', error);
          reply(500, { ok: false });
        },
      );
    });
    req.on('error', () => reply(400, { ok: false }));
    return true;
  }

  return Object.freeze({ handleHttp, resolve, createInvite, setBanned, resetPassword, close: (): void => db.close() });
}

export type PlayAccounts = Awaited<ReturnType<typeof openPlayAccounts>>;

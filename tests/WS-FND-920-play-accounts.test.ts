/**
 * WS-FND-920:试玩服账号(G106)。身份由服务端发;超额用邀请码、换请求头绕限流、别的网页代发都不行。
 * 走真实的 HTTP 处理和临时库文件,不替身 better-auth。
 * 冒名那几条另走真实的联机握手(生产装配 + `startWsServer` + 客户端会话),配置照 `play.ts`:
 * 不强制进房令牌,这时账号会话是唯一挡冒名的一道。
 */
import { createServer, request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { openPlayAccounts } from '../server/src/auth/play_accounts.ts';
import { createSession } from '../client/src/net/session.ts';
import { ClientStateStore } from '../client/src/net/state_store.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';

type Reply = {
  status: number;
  body: { ok?: boolean; error?: string; userId?: string; session?: string };
  cors: string | undefined;
};

const dir = mkdtempSync(join(tmpdir(), 'fnd920-'));
const path = join(dir, 'accounts.db');
let clock = Date.now();
let accounts = await openPlayAccounts(path, () => clock);
const server = createServer((req, res) => {
  if (!accounts.handleHttp(req, res)) { res.writeHead(404); res.end(); }
});
await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
const port = (server.address() as { port: number }).port;

/* `from` 换来源地址(127.0.0.x 都是回环):限流按来源算,各组互不占名额。 */
function call(
  route: string, body: object, from: number,
  headers: Record<string, string> = {}, method = 'POST',
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port, path: route, method, localAddress: `127.0.0.${from}`,
      headers: { 'content-type': 'application/json', ...headers },
    }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (p: Buffer) => parts.push(p));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        resolve({
          status: res.statusCode ?? 0,
          body: text === '' ? {} : JSON.parse(text),
          cors: res.headers['access-control-allow-origin'],
        });
      });
    });
    req.on('error', reject);
    req.end(method === 'POST' ? JSON.stringify(body) : undefined);
  });
}
const register = (name: string, invite: string, from: number, password = 'password-123'): Promise<Reply> =>
  call('/account/register', { name, password, invite }, from);
const login = (name: string, password: string, from: number, headers: Record<string, string> = {}): Promise<Reply> =>
  call('/account/login', { name, password }, from, headers);
const said = (r: Reply): string => `${r.status} ${r.body.error ?? ''}`.trim();

/* 注册:每个来源一分钟 5 次,所以分两个来源。 */
const two = accounts.createInvite(2);
const alice = await register('Alice', two, 2);
const taken = await register('ＡＬＩＣＥ', two, 2);
const bob = await register('bob', two, 2);
const usedUp = await register('carol', two, 2);
const wrongCode = await register('dave', 'nope', 2);

const one = accounts.createInvite(1);
const shortPassword = await register('erin', one, 3, 'short');
const shortName = await register('e', one, 3);
const race = await Promise.all(['f1', 'f2', 'f3'].map((n) => register(n, one, 3)));

/* 登录、登出、封号。 */
const again = await login('alice', 'password-123', 4);
const badPassword = await login('alice', 'wrong-password', 4);
const noSuchUser = await login('nobody', 'wrong-password', 4);
await call('/account/logout', { session: again.body.session }, 4);
const afterLogout = accounts.resolve(again.body.session);
const otherSession = accounts.resolve(alice.body.session);
const banFound = accounts.setBanned('ALICE', true);
const whileBanned = accounts.resolve(alice.body.session);
const bannedLogin = await login('alice', 'password-123', 4);
accounts.setBanned('alice', false);
const unbannedLogin = await login('alice', 'password-123', 4);
const banMissing = accounts.setBanned('nobody', true);

/* 每次换一个 X-Forwarded-For 连猜口令。 */
const guesses: number[] = [];
for (let i = 0; i < 12; i += 1) {
  guesses.push((await login('bob', 'wrong-password', 5, { 'x-forwarded-for': `10.0.0.${i + 1}` })).status);
}

const samePage = await login('bob', 'password-123', 6, { origin: 'http://127.0.0.1:5871' });
const otherPage = await login('bob', 'password-123', 6, { origin: 'http://evil.example' });
const preflight = await call('/account/login', {}, 6, { origin: 'http://127.0.0.1:5871' }, 'OPTIONS');

/* 选填邮箱。新开一个来源,下面正好用满一分钟 5 次的注册额度。 */
const mail = accounts.createInvite(3);
const withEmail = (name: string, email: string): Promise<Reply> =>
  call('/account/register', { name, password: 'password-123', invite: mail, email }, 7);
const gina = await withEmail('gina', 'Gina@Example.com');
const emailTaken = await withEmail('hank', 'gina@example.com');
const emailBad = await withEmail('hank', 'not-an-email');
const blankEmail = await withEmail('hank', '   ');
const noEmail = await register('iris', mail, 7);
const ginaLogin = await login('gina', 'password-123', 7);
const peek = new DatabaseSync(path, { readOnly: true });
const emailOf = (name: string): string => {
  const row = peek.prepare('SELECT email FROM "user" WHERE username = ?').get(name);
  return String(row?.['email'] ?? '');
};
const storedGina = emailOf('gina');
const storedHank = emailOf('hank');
peek.close();

/* 忘记口令:管理员重置。换来源 8,不占前面几组的登录名额。 */
const fresh = await accounts.resetPassword('GINA');
const oldSessionAfterReset = accounts.resolve(gina.body.session);
const oldPasswordLogin = await login('gina', 'password-123', 8);
const newPasswordLogin = await login('gina', String(fresh), 8);
const bobAfterReset = accounts.resolve(bob.body.session);
const resetMissing = await accounts.resetPassword('nobody');

/* 过期与重启。 */
const bobSession = bob.body.session;
clock += 31 * 24 * 3600 * 1000;
const expired = accounts.resolve(bobSession);
clock -= 31 * 24 * 3600 * 1000;
accounts.close();
accounts = await openPlayAccounts(path, () => clock);
const afterRestart = accounts.resolve(bobSession);

/* 冒名:真实握手,配置照 `play.ts`。 */
const game = assemble({
  overworld: true, memory: true, db: null, archiveSink: null, mobs: false, ownerId: 'u_host',
  clock: fixedClock(1_700_000_000_000).clock,
});
const srv = await startWsServer({
  port: 0, room: game.runtime as never, frameMs: 20, requireToken: false, accounts,
});
const pause = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
/** 自报 `claimed`、带 `token`(可不带)连一次,等到第一个结果:进了房还是被拒。 */
const connect = async (claimed: string, token: string | null) => {
  const seat = { outcome: '', state: '', close: (): void => {} };
  const session = createSession({
    url: `ws://127.0.0.1:${srv.port}/ws?userId=${claimed}`,
    store: new ClientStateStore(),
    accountSession: () => token,
    events: {
      onFrame: () => {},
      onState: (s) => { seat.state = s; },
      onWelcome: (w) => { seat.outcome ||= `welcome:${w.playerId}`; },
      onReject: (r) => { seat.outcome ||= `reject:${r.code}`; },
    },
  });
  seat.close = () => session.close();
  for (let i = 0; i < 400 && seat.outcome === ''; i += 1) await pause(25);
  return seat;
};
const aliceId = String(alice.body.userId);
const aliceToken = String(unbannedLogin.body.session);
const bobToken = String(bobSession);
/* 先在原主不在线时冒名:这时没有「该用户已在线」替账号核对挡着。 */
const attempts: string[] = [];
for (const [claimed, token] of [[aliceId, null], [aliceId, bobToken], ['u_host', null], ['u_host', bobToken]] as const) {
  const seat = await connect(claimed, token);
  attempts.push(seat.outcome);
  seat.close();
  await pause(100);
}
const owner = await connect(aliceId, aliceToken);
const intruder = await connect(aliceId, null);
intruder.close();
await pause(200);
const ownerStateAfter = owner.state;
owner.close();
await srv.close();

accounts.close();
server.closeAllConnections();
await new Promise<void>((r) => { server.close(() => r()); });
rmSync(dir, { recursive: true, force: true });

test('FND920-1 带邀请码能注册,id 由服务端发,令牌认得出人', () => {
  eq(said(alice), '200', '注册');
  ok(/^a_[0-9a-f]{24}$/.test(alice.body.userId ?? ''), `userId=${alice.body.userId}`);
  eq(otherSession, alice.body.userId, '按令牌认人');
});

test('FND920-2 ★ 重名不扣邀请名额,名额用完或码不对就拒', () => {
  eq(said(taken), '409 NAME_TAKEN', '全角大写也算重名');
  eq(said(bob), '200', '重名那次的名额退回来了');
  eq(said(usedUp), '403 INVITE_REQUIRED', '两个名额已用完');
  eq(said(wrongCode), '403 INVITE_REQUIRED', '错邀请码');
});

test('FND920-3 ★ 短口令短名字不扣名额;三人抢最后一个只成一个', () => {
  eq(said(shortPassword), '400 BAD_PASSWORD', '短口令');
  eq(said(shortName), '400 BAD_NAME', '短名字');
  eq(race.filter((r) => r.status === 200).length, 1, race.map(said).join(' / '));
});

test('FND920-4 登录认得原账号;错口令和没这个人回同一句', () => {
  eq(again.body.userId, alice.body.userId, '同一个角色');
  eq(said(badPassword), '401 WRONG_CREDENTIALS', '错口令');
  eq(said(noSuchUser), '401 WRONG_CREDENTIALS', '没这个人');
});

test('FND920-5 登出只废这一个令牌', () => {
  eq(afterLogout, null, '登出的废了');
  eq(otherSession, alice.body.userId, '另一台设备的还在');
});

test('FND920-6 ★ 封号:旧令牌失效、不能登录;解封后能登', () => {
  eq(banFound, true, '找到了人');
  eq(whileBanned, null, '旧令牌失效');
  eq(said(bannedLogin), '403 BANNED', '不能登录');
  eq(said(unbannedLogin), '200', '解封后能登');
  eq(banMissing, false, '没这个人');
});

test('FND920-7 ★ 换 X-Forwarded-For 绕不过登录限流', () => {
  eq(guesses, [401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 429, 429], '一分钟 10 次');
});

test('FND920-8 同主机的网页放行,别的网页拒', () => {
  eq(said(samePage), '200', '同主机不同端口');
  eq(samePage.cors, '*', '带跨域头');
  eq(said(otherPage), '403 BAD_ORIGIN', '别的主机');
  eq(preflight.status, 204, '预检');
});

test('FND920-9 令牌会过期,但服务重启不掉线', () => {
  eq(expired, null, '31 天后');
  eq(afterRestart, bob.body.userId, '重启后仍认得');
});

test('FND920-10 邮箱选填:填了存玩家的,留空才给占位地址', () => {
  eq(said(gina), '200', '带邮箱注册');
  eq(storedGina, 'gina@example.com', '存的是玩家的邮箱(转成小写)');
  eq(said(ginaLogin), '200', '照样按用户名登录');
  eq(said(blankEmail), '200', '只敲空格当没填');
  ok(/^[0-9a-f]{32}@players\.invalid$/.test(storedHank), `占位地址=${storedHank}`);
});

test('FND920-11 ★ 邮箱重复或格式错:说得出原因,邀请名额不扣', () => {
  eq(said(emailTaken), '409 EMAIL_TAKEN', '大小写不同也算同一个邮箱');
  eq(said(emailBad), '400 BAD_EMAIL', '格式不对');
  /* 这个码只有 3 个名额:上面两次被拒要是扣了,这一次就轮不到了。 */
  eq(said(noEmail), '200', '被拒两次后名额还够');
});

test('FND920-12 ★ 重置口令:旧口令和旧令牌都失效,新口令进原角色,别人不受影响', () => {
  ok(typeof fresh === 'string' && fresh.length >= 8, '拿到了新口令');
  eq(oldSessionAfterReset, null, '旧令牌失效');
  eq(said(oldPasswordLogin), '401 WRONG_CREDENTIALS', '旧口令不能登录');
  eq(said(newPasswordLogin), '200', '新口令能登录');
  eq(newPasswordLogin.body.userId, gina.body.userId, '还是原来的角色');
  eq(bobAfterReset, bob.body.userId, '别人的令牌还在');
  eq(resetMissing, null, '没这个人');
});

test('FND920-13 ★ 原主不在线时冒名:不带令牌或拿别人的令牌,自报别人的 id 或房主 id 都进不了房', () => {
  eq(attempts, Array(4).fill('reject:AUTH_REQUIRED'), '四种冒法全拒');
});

test('FND920-14 ★ 本人带自己的令牌进得了房;在线时被人冒名,冒名方被拒、本人不掉线', () => {
  eq(owner.outcome, `welcome:${aliceId}`, '本人进房');
  eq(intruder.outcome, 'reject:AUTH_REQUIRED', '冒名方被拒');
  eq(ownerStateAfter, 'live', '本人的连接还在');
});

report('WS-FND-920');

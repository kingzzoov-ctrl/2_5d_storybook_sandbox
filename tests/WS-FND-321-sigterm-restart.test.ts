/**
 * WS-FND-321 · G35:真子进程停机重启——`scripts/play.ts` 收到 SIGTERM 后,同一身份重连落在停机前的位置、主线进度还在;
 * SIGKILL 作对照,证明这份「还在」来自优雅停机的终存,不是周期存档碰巧存到了。
 *
 * ## 为什么必须是真子进程 + 真 WebSocket
 * 前三套(318 / 319 / 320)都在进程内 `assemble()`,「被杀」靠丢库连接模拟。本套把整条生产链走一遍:
 * ```text
 *   起 `scripts/play.ts`(真入口、真端口、真 sqlite 文件)→ 走 HTTP 注册账号(G106:试玩服只认账号会话)→ 真 WS 握手 → 发 `move` 帧走远 → 发 `GATHER` 动作帧采集
 *   → 对子进程发真信号 → 等它退出 → 同一份库再起一个子进程 → 同一身份重连 → 只看下行帧(`decodePacket` / `mainline` / `inventory`)
 * ```
 * 子进程用 `process.execPath` + `process.execArgv` 直接起 node(不经 tsx 包装进程),SIGKILL 才杀得到真服务端。
 *
 * ## 第 13 节订正过的事实(本套如实钉住)
 * 基底 `7986520` 的 `play.ts` 收到 SIGTERM 本来就会 `runtime.close()` 终存,所以「背包终存」那一项**基底上本来就绿**,
 * 只作回归钉,不算有牙项。有牙的是位置(终存不写重连快照)与主线(账本不在存档里)。
 *
 * ## 对照为什么有效(`assertFresh`)
 * 两个场景都要求「从 `开始玩` 到发信号」不超过 28 秒:世界自动存档是 30 秒一次,超过就可能有周期存档把改动存下来,
 * 那样 SIGKILL 对照会假绿、SIGTERM 的「终存才是原因」也证明不了。超时不是跳过,是**明确失败**(夹具无效)。
 *
 * ## 守的是
 *   1  SIGTERM:位置回到停机前走到的地方;主线仍是第 2 步;背包里采到的东西还在(最后一项基底本来就绿)
 *   2  SIGKILL 对照:同样的动作,不给终存机会 ⇒ 主线回第 1 步、采到的东西丢了(丢失有界:最多最近 30 秒)
 *
 * 运行:`tsx tests/WS-FND-321-sigterm-restart.test.ts`(约 1 分钟;只起 `/tmp/g35_321_*` 下的临时库与 18940 起的端口)
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, near, ok, report, results } from '../shared/testing/harness.ts';
import { applyPacket, decodePacket, PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { createRoomState, type RoomState } from '../server/src/net/schema.ts';
import { accountsPathOf, openPlayAccounts } from '../server/src/auth/play_accounts.ts';

const TREE = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const TMP_ROOT = mkdtempSync('/tmp/g35_321_');
const USER = 'g321_player';
const FRESH_LIMIT_MS = 28_000;

/** 主世界出生点南侧 20 格处的一丛黄金小麦(徒手可采);出生点到它西侧 1.2 格处的直线实测可通行。 */
const WHEAT = { cx: 248, cy: 280, itemId: 123 };
const STAND = { x: WHEAT.cx + 0.5 - 1.2, y: WHEAT.cy + 0.5 };

const enc = new TextEncoder();
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs: number): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    if (cond()) return true;
    await sleep(20);
  }
  return cond();
}
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

/* ═══════════════════ 真子进程 ═══════════════════ */

interface Proc {
  readonly child: ChildProcess;
  readonly port: number;
  readonly log: () => string;
  /** 日志里出现「开始玩」的墙钟时刻(服务端就绪)。 */
  readonly readyAt: number;
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}
const live = new Set<ChildProcess>();

/* ★ `--dist` 的作用是让 play.ts 不起 vite dev(dev 模式首屏会撞 8 秒看门狗)。但开发机上若有一份(gitignored 的)`dist/client`,
   play.ts 会改去 `npm run preview:client` 真起 vite preview;本套件要的只是服务端 + 真 WS,不该因「本机有没有构建产物」而红
   (修前这里是一条前置断言,开发机上整套 0/2,干净导出树里 2/2)。
   做法:给子进程一个把 `npm` 解析成「立即成功退出」的桩并放在 PATH 最前面,有没有 `dist/client` 都不会真起任何客户端;
   既不删本机的 dist,也不放宽任何断言。桩放在 TMP_ROOT 下,套件末尾随临时目录一起删。 */
const NPM_STUB_DIR = join(TMP_ROOT, 'stub-bin');
mkdirSync(NPM_STUB_DIR, { recursive: true });
writeFileSync(join(NPM_STUB_DIR, 'npm'), '#!/bin/sh\nexit 0\n');
chmodSync(join(NPM_STUB_DIR, 'npm'), 0o755);

async function startServer(port: number, db: string): Promise<Proc> {
  const child = spawn(process.execPath, [
    ...process.execArgv, 'scripts/play.ts',
    '--port', String(port), '--gm-port', '0', '--dist', '--warmup', '0', '--db', db,
  ], { cwd: TREE, env: { ...process.env, PATH: `${NPM_STUB_DIR}:${process.env.PATH ?? ''}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  live.add(child);
  let text = '';
  child.stdout?.on('data', (d) => { text += String(d); });
  child.stderr?.on('data', (d) => { text += String(d); });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on('exit', (code, signal) => { live.delete(child); resolve({ code, signal }); });
  });
  ok(await until(() => text.includes('开始玩') || child.exitCode !== null, 90_000), `服务端 90 秒内没就绪。日志尾部:${text.slice(-400)}`);
  ok(child.exitCode === null, `服务端启动即退出。日志:${text.slice(-400)}`);
  return { child, port, log: () => text, readyAt: Date.now(), exited };
}

async function stopServer(p: Proc, sig: 'SIGTERM' | 'SIGKILL'): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  p.child.kill(sig);
  const r = await Promise.race([p.exited, sleep(20_000).then(() => null)]);
  if (r === null) { p.child.kill('SIGKILL'); throw new Error(`${sig} 后 20 秒仍未退出`); }
  return r;
}

/* ═══════════════════ 真 WS 客户端 ═══════════════════ */

interface Client {
  readonly ws: WebSocket;
  state: RoomState;
  mainline: { step: number; stepId: string; done: boolean } | null;
  inventory: Record<string, number> | null;
  actionResults: Record<string, unknown>[];
  welcomed: boolean;
  closed: boolean;
  tick(): number;
  pos(): { x: number; y: number } | null;
}
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = enc.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}
interface Account { readonly userId: string; readonly session: string }
/* 往存档旁边的账号库发一张邀请码,再走真 HTTP 注册。第二世沿用同一张会话,不重新登录。 */
async function register(port: number, db: string): Promise<Account> {
  const admin = await openPlayAccounts(accountsPathOf(db));
  const invite = admin.createInvite();
  admin.close();
  const res = await fetch(`http://127.0.0.1:${port}/account/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: USER, password: 'g321-password', invite }),
  });
  const body = await res.json() as { ok?: boolean; userId?: string; session?: string; error?: string };
  ok(body.ok === true && typeof body.userId === 'string' && typeof body.session === 'string', `注册账号失败:${res.status} ${body.error ?? ''}`);
  return { userId: body.userId!, session: body.session! };
}
async function connect(port: number, account: Account): Promise<Client> {
  for (let i = 0; i < 120; i += 1) {
    const ws = await new Promise<WebSocket | null>((resolve) => {
      const w = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${account.userId}`);
      w.binaryType = 'arraybuffer';
      w.addEventListener('open', () => resolve(w));
      w.addEventListener('error', () => resolve(null));
    });
    if (ws === null) { await sleep(250); continue; }
    const c: Client = {
      ws, state: createRoomState('play'), mainline: null, inventory: null, actionResults: [], welcomed: false, closed: false,
      tick: () => c.state.meta.tick,
      pos: () => {
        const p = c.state.players.find((q) => q.id === account.userId);
        return p === undefined ? null : { x: p.x, y: p.y };
      },
    };
    ws.addEventListener('close', () => { c.closed = true; });
    ws.addEventListener('message', (ev: MessageEvent) => {
      if (typeof ev.data === 'string') {
        const f = JSON.parse(ev.data) as Record<string, unknown>;
        if (f.t === 'welcome') c.welcomed = true;
        else if (f.t === 'mainline') c.mainline = f.s as Client['mainline'];
        else if (f.t === 'inventory') c.inventory = f.items as Record<string, number>;
        else if (f.t === 'actionResult') c.actionResults.push(f);
        return;
      }
      const bytes = new Uint8Array(ev.data as ArrayBuffer);
      /* 下行二进制不只有状态包:首字节等于协议版本的才是状态包(`decodePacket` 的入口);
         NPC 帧(0x4e)、地形帧(0x54)等有各自的解码口,本套只看位置,不关心它们,遇到就跳过。 */
      if (bytes.byteLength === 0 || bytes[0] !== PROTOCOL_VERSION) return;
      c.state = applyPacket(c.state, decodePacket(bytes));
    });
    sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null, session: account.session });
    ok(await until(() => c.welcomed && c.mainline !== null && c.inventory !== null && c.pos() !== null, 30_000), '握手后 30 秒内没收齐 welcome / mainline / inventory / 位置');
    return c;
  }
  throw new Error('连不上服务端');
}

/**
 * 走到 `(tx, ty)`:每收到新的服务端帧才发一条 `move`,声明的 tick 取服务端最近一帧的 tick,单步不超过 0.2 格
 * (3.5 格/秒上下,低于 `BASE_MOVE_SPEED`)——只靠合法走路抵达,不借任何传送口。
 */
async function walkTo(c: Client, tx: number, ty: number, budgetMs: number): Promise<void> {
  const start = c.pos()!;
  let cur = { x: start.x, y: start.y };
  let lastTick = c.tick();
  let seq = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    const dx = tx - cur.x;
    const dy = ty - cur.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.02) break;
    const dt = c.tick() - lastTick;
    if (dt >= 1) {
      const s = Math.min(0.11 * dt, 0.2, dist);
      cur = { x: cur.x + (dx / dist) * s, y: cur.y + (dy / dist) * s };
      seq += 1;
      sendJson(c.ws, { t: 'move', tick: c.tick(), x: cur.x, y: cur.y, z: 0, seq });
      lastTick = c.tick();
    }
    await sleep(10);
  }
  await sleep(400);
  const p = c.pos()!;
  ok(Math.hypot(p.x - tx, p.y - ty) < 0.3, `走路没走到:服务端权威位置 (${p.x.toFixed(2)},${p.y.toFixed(2)}),目标 (${tx},${ty})`);
}

/* ═══════════════════ 一次「第一世」:起服 → 走远 → 采集 → 发信号 ═══════════════════ */

interface FirstLife { readonly account: Account; readonly end: { x: number; y: number }; readonly elapsedMs: number; readonly exit: { code: number | null; signal: NodeJS.Signals | null }; readonly log: string }

async function firstLife(port: number, db: string, sig: 'SIGTERM' | 'SIGKILL'): Promise<FirstLife> {
  const p = await startServer(port, db);
  const account = await register(port, db);
  const c = await connect(port, account);
  eq(c.mainline?.step, 1, '前置:新号主线第 1 步');
  const spawnAt = c.pos()!;
  await walkTo(c, STAND.x, STAND.y, 40_000);
  const end = c.pos()!;
  ok(Math.hypot(end.x - spawnAt.x, end.y - spawnAt.y) > 15, `前置:真的走远了(离出生点 ${Math.hypot(end.x - spawnAt.x, end.y - spawnAt.y).toFixed(1)} 格)`);
  sendJson(c.ws, { t: 'action', action: 'GATHER', x: WHEAT.cx, y: WHEAT.cy });
  ok(await until(() => c.actionResults.some((r) => r.action === 'GATHER'), 15_000), '15 秒内没收到 GATHER 回执');
  const res = c.actionResults.find((r) => r.action === 'GATHER')!;
  eq(res.ok, true, `前置:采集成功(回执 ${JSON.stringify(res)})`);
  ok(await until(() => c.mainline?.step === 2, 10_000), `前置:采集后主线推进到第 2 步(现在 ${JSON.stringify(c.mainline)})`);
  ok((c.inventory?.[String(WHEAT.itemId)] ?? 0) >= 1, '前置:背包里有采到的小麦');
  const elapsedMs = Date.now() - p.readyAt;
  const exit = await stopServer(p, sig);
  c.ws.close();
  return { account, end, elapsedMs, exit, log: p.log() };
}

interface SecondLife { readonly pos: { x: number; y: number }; readonly mainline: { step: number; stepId: string; done: boolean }; readonly inventory: Record<string, number> }

async function secondLife(port: number, db: string, account: Account): Promise<SecondLife> {
  const p = await startServer(port, db);
  try {
    const c = await connect(port, account);
    await sleep(500);
    const out: SecondLife = { pos: c.pos()!, mainline: c.mainline!, inventory: c.inventory! };
    c.ws.close();
    return out;
  } finally {
    await stopServer(p, 'SIGTERM').catch(() => undefined);
  }
}

const assertFresh = (l: FirstLife, what: string): void => {
  ok(l.elapsedMs < FRESH_LIMIT_MS, `夹具无效(不是跳过):${what} 从就绪到发信号用了 ${l.elapsedMs} ms ≥ ${FRESH_LIMIT_MS} ms,期间可能已有 30 秒周期存档,对照失去分辨力。机器太忙时请降低负载后重跑`);
};

/* ═══════════════════ 判据 ═══════════════════ */

await atest('FND321-1 ★★ SIGTERM:重启重连落在停机前的位置、主线仍是第 2 步、采到的小麦还在(修前:位置回出生点、主线回第 1 步)', async () => {
  const db = join(TMP_ROOT, 'sigterm.db');
  const a = await firstLife(18941, db, 'SIGTERM');
  assertFresh(a, 'SIGTERM 场景');
  eq(a.exit.code, 0, `SIGTERM 后正常退出(退出码 0;实际 code=${String(a.exit.code)} signal=${String(a.exit.signal)})`);
  ok(a.log.includes('存档统计'), '日志里有收尾的「存档统计」行(`shutdown` 真的跑完了)');
  const b = await secondLife(18942, db, a.account);
  near(b.pos.x, a.end.x, 0.3, '★ 重启后 x 回到停机前走到的位置(修前:出生点)');
  near(b.pos.y, a.end.y, 0.3, '★ 重启后 y 回到停机前走到的位置(修前:出生点)');
  eq(b.mainline.step, 2, '★ 重启后主线仍是第 2 步(修前:第 1 步)');
  ok((b.inventory[String(WHEAT.itemId)] ?? 0) >= 1, '采到的小麦还在(终存的背包账;基底本来就绿,只作回归钉)');
});

await atest('FND321-2 ★ SIGKILL 对照:同样的动作不给终存机会 ⇒ 主线回第 1 步、采到的小麦丢了(丢失有界:最多最近 30 秒)', async () => {
  const db = join(TMP_ROOT, 'sigkill.db');
  const a = await firstLife(18943, db, 'SIGKILL');
  assertFresh(a, 'SIGKILL 场景');
  eq(a.exit.signal, 'SIGKILL', '子进程确实是被 SIGKILL 杀的');
  const b = await secondLife(18944, db, a.account);
  eq(b.mainline.step, 1, '★ 没有终存 ⇒ 主线回第 1 步(这条是对照:它为真,SIGTERM 那条的「第 2 步」才不是周期存档碰巧)');
  eq(b.inventory[String(WHEAT.itemId)] ?? 0, 0, '★ 没有终存 ⇒ 采到的小麦丢了');
});

for (const c of live) { try { c.kill('SIGKILL'); } catch { /* 已退出 */ } }
rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-321');

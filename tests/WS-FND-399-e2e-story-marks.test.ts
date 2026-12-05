/**
 * WS-FND-399 · 协议层端到端(L6 / G48):独立 OS 进程里的主世界 + 文件库 + 真 ws,读 `{t:'npcStory'}` 帧的真实内容。
 *
 * 与 392(同进程内的真 ws)的区别:服务端跑在**另一个进程**里,库是磁盘上的真文件,「杀服务重起」是真的进程退出再起,
 * 进程内的差事账随内存一起没,读回靠 `users.inventory_json.$q`。客户端侧用真解帧器 + 真折叠函数 + 真 `pickNpcMark`
 * 把服务端真帧算成头顶标识,所以断言的是「玩家头顶最终是叹号 / 问号 / 无」,不是帧长什么样。
 *
 * 一个文件两个角色:带 `--server` 参数时它自己就是服务端进程(装配与 `scripts/play.ts` 同一条:`assemble({overworld:true, db})`
 * + `startWsServer({requireToken:false})`);不带参数时它是测试驱动。服务端经 stdin 收几条「人为条件」命令
 * (tp 站到居民身边、give 发材料、fault / heal / retry 制造并解除差事账读失败),响应走 stdout 的 `@@` 行。
 * ⚠️ 与 `scripts/play.ts` 的差别如实写明:play.ts 没有 tp 通道,玩家要靠走位站到居民身边(要写寻路,且主世界有地形碰撞),
 *    本套件改用同一装配的独立进程 + tp;人为条件的次数在末尾打印并计入 findings。关服 = SIGTERM 后先 `rt.saveWorldNow('manual')` 再 `rt.close()` + `db.close()`(显式存档是本套件加的,不是 play.ts shutdown 的逐字复刻)。
 *
 * 守的事:
 *   1  新玩家握手:新居民 3 位头顶叹号(客户端真折叠 + 真 pickNpcMark),旧居民木匠在新路径上无标记;旧帧 `npcQuests` 24 字节原文
 *   2  接下 relay:收话人(厨娘)头顶问号、发布者(邮差)的 relay 叹号熄灭(不是问号);旧帧一帧不多
 *   3  收话人交付:问号熄灭,邮差回到叹号(下一件差事);旧帧仍一帧不多
 *   4  show:接下后画师无标记(背包里没有 121);发料后问号**不靠新帧**、只靠背包帧亮起(deliver / show 只走客户端背包比)
 *   5  交完熄灭;之后账本稳定,200ms 门 0 帧
 *   6  杀服务(SIGTERM)+ 重起同一个库:重连首帧与关服前的最后一帧逐字相同,头顶标识逐位相同
 *   7  读失败局(进程内注入差事账读库失败):0 帧(旧帧照发),读回成功后补发恰好 1 帧,之后不再重发
 *
 * ⚠️ 基线树上本套件红在第 1 步(没有 npcStory 帧);后面各步依赖前面的进程状态,前面红则后面连带红,这是端到端的天然形态。
 * ⚠️ `test()` 不等待 async:本文件用 `atest` 顶层 await 逐条收集结果。端口只取 158xx;临时库放 `/tmp/l6_399_<pid>`。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-399-e2e-story-marks.test.ts
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, results } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { npcTalkQuestCodesOf } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import * as prog from '../client/src/stage/npc_quest_progress.ts';
import { NpcMark, pickNpcMark } from '../client/src/stage/npc_marks.ts';

const SELF = fileURLToPath(import.meta.url);
const T0 = 1_700_000_000_000;

/* ═══════════════════════════ 服务端角色(`--server`) ═══════════════════════════ */

interface Fault { readonly ids: Set<string>; frames: string[] }
type SqliteDb = ReturnType<typeof openNodeSqlite>;

/** 与 304 / 309 / 380 / 430 / 391 同手法:只让差事账读口读 `users` 行时抛错(调用栈含 `restorePlayerQuests` 且 id 在 `ids` 里)。 */
function faultyDb(db: SqliteDb, fault: Fault): DbLike {
  return new Proxy(db, {
    get(target, key): unknown {
      const v: unknown = Reflect.get(target, key, target);
      if (typeof v !== 'function') return v;
      const fn = v as (...x: unknown[]) => unknown;
      if (key !== 'get') return fn.bind(target);
      return (...a: unknown[]): unknown => {
        const k = a[1] as { id?: string } | undefined;
        if (a[0] === 'users' && k?.id !== undefined && fault.ids.has(k.id)) {
          const stack = new Error().stack ?? '';
          if (fault.frames.some((f) => stack.includes(f))) throw new Error('模拟差事账读库失败');
        }
        return fn.apply(target, a);
      };
    },
  }) as unknown as DbLike;
}

interface Cmd {
  readonly id: number;
  readonly cmd: string;
  readonly uid?: string;
  readonly npcId?: string;
  readonly itemId?: number;
  readonly count?: number;
  readonly ids?: readonly string[];
}

async function runServer(): Promise<void> {
  const arg = (k: string): string => {
    const i = process.argv.indexOf(`--${k}`);
    return i >= 0 ? (process.argv[i + 1] ?? '') : '';
  };
  const port = Number(arg('port'));
  const users = arg('users').split(',').filter((u) => u !== '');
  const db = openNodeSqlite(arg('db'));
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  for (const u of users) if (db.get('users', { id: u }) === undefined) repo.createUser(db, { id: u, displayName: u, nowMs: T0 });
  const fault: Fault = { ids: new Set<string>(), frames: ['restorePlayerQuests'] };
  const a = assemble({ overworld: true, mobs: false, db: faultyDb(db, fault) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  await startWsServer({ port, room: rt as never, frameMs: 31, requireToken: false });
  let grantSeq = 0;
  const reply = (id: number, okFlag: boolean, v: unknown): void => {
    process.stdout.write(`@@${JSON.stringify({ id, ok: okFlag, v })}\n`);
  };
  const handle = (c: Cmd): void => {
    try {
      switch (c.cmd) {
        case 'tp': {
          const npc = activeNpcs().find((n) => n.id === c.npcId);
          if (npc === undefined || c.uid === undefined) throw new Error(`tp 参数不对:${String(c.npcId)}`);
          const at = sim.npcWirePositions()?.find((p) => p.id === npc.id) ?? npc.home;
          sim.setPlayerPos(c.uid, at.x + 0.5, at.y + 1.0);
          reply(c.id, true, { x: at.x, y: at.y });
          return;
        }
        case 'give': {
          if (c.uid === undefined || c.itemId === undefined || c.count === undefined) throw new Error('give 参数不对');
          grantSeq += 1;
          const src = `t:q399_${grantSeq}`;
          rt.grantItemSource(c.uid, src);
          const r = rt.applyInventory(c.uid, { ops: [{ itemId: c.itemId, delta: c.count, source: src }] });
          reply(c.id, r.allowed, { allowed: r.allowed });
          return;
        }
        case 'fault': for (const u of c.ids ?? []) fault.ids.add(u); reply(c.id, true, [...fault.ids]); return;
        case 'heal': fault.ids.clear(); reply(c.id, true, []); return;
        case 'retry': reply(c.id, true, rt.restorePlayerQuests(c.uid ?? '')); return;
        case 'marked': reply(c.id, true, rt.exportPlayerLedgers().get(c.uid ?? '')?.mergeStoredQuests !== undefined); return;
        case 'ledger': reply(c.id, true, npcTalkQuestCodesOf(rt.state.roomId, c.uid ?? '')); return;
        default: throw new Error(`未知命令 ${c.cmd}`);
      }
    } catch (e) {
      reply(c.id, false, (e as Error).message);
    }
  };
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buf += chunk;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim() !== '') handle(JSON.parse(line) as Cmd);
    }
  });
  process.on('SIGTERM', () => {
    try { rt.saveWorldNow('manual'); rt.close(); } finally { db.close(); process.exit(0); }
  });
  process.stdout.write('@@READY\n');
}

/* ═══════════════════════════ 测试驱动角色 ═══════════════════════════ */

async function runDriver(): Promise<void> {
  const A = 'q399_a';
  const B = 'q399_b';
  const NEW_PLAYER_RAW = '{"t":"npcStory","s":{"a":["npc_postman","npc_painter","npc_watchman"]}}';
  const POST1_ACCEPTED_RAW = '{"t":"npcStory","s":{"a":["npc_painter","npc_watchman"],"d":["npc_cook"]}}';
  const MAIN1_ACCEPTED_RAW = '{"t":"npcStory","s":{"a":["npc_postman","npc_watchman"],"n":{"npc_painter":[121,3]}}}';
  const OLD_EMPTY_RAW = '{"t":"npcQuests","s":{}}';

  const human = { tp: 0, give: 0, kill: 0, restart: 0, fault: 0, heal: 0, retry: 0 };
  const TMP = `/tmp/l6_399_${process.pid}`;
  mkdirSync(TMP, { recursive: true });
  const dbPath = join(TMP, 'world.db');

  const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
  async function until(cond: () => boolean, budgetMs = 8000): Promise<boolean> {
    const t0 = Date.now();
    while (!cond()) {
      if (Date.now() - t0 >= budgetMs) return false;
      await sleep(10);
    }
    return true;
  }
  async function atest(name: string, fn: () => Promise<void>): Promise<void> {
    try { await fn(); results.push({ name, ok: true }); } catch (err) {
      results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
    }
  }
  const encoder = new TextEncoder();
  const sendJson = (ws: WebSocket, obj: unknown): void => {
    const body = encoder.encode(JSON.stringify(obj));
    const out = new Uint8Array(body.byteLength + 1);
    out[0] = 0x01;
    out.set(body, 1);
    ws.send(out);
  };

  /** 端口只取 158xx(157xx 留给取证车道);逐个试绑,被占就换下一个。 */
  let portCursor = (process.pid * 13) % 100;
  async function freePort(): Promise<number> {
    for (let i = 0; i < 100; i += 1) {
      const port = 15800 + ((portCursor + i) % 100);
      const free = await new Promise<boolean>((resolve) => {
        const s = createServer();
        s.once('error', () => { resolve(false); });
        s.listen(port, () => { s.close(() => { resolve(true); }); });
      });
      if (free) { portCursor = (portCursor + i + 1) % 100; return port; }
    }
    throw new Error('158xx 端口全被占用');
  }

  /* ───── 子进程(服务端角色) ───── */
  interface Child {
    readonly proc: ChildProcessWithoutNullStreams;
    readonly port: number;
    rpc(cmd: string, extra?: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
    exited(): Promise<number | null>;
  }
  async function startChild(): Promise<Child> {
    const port = await freePort();
    const proc = spawn(process.execPath, [...process.execArgv, SELF, '--server', '--port', String(port), '--db', dbPath, '--users', `${A},${B}`], { cwd: process.cwd() });
    const pending = new Map<number, (m: { ok: boolean; v: unknown }) => void>();
    let seq = 0;
    let readyResolve: () => void = () => { /* 占位 */ };
    const ready = new Promise<void>((r) => { readyResolve = r; });
    let exitCode: number | null | undefined;
    const exitWaiters: ((c: number | null) => void)[] = [];
    proc.on('exit', (c) => { exitCode = c; for (const w of exitWaiters) w(c); });
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buf += chunk;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.startsWith('@@')) continue;
        if (line === '@@READY') { readyResolve(); continue; }
        const m = JSON.parse(line.slice(2)) as { id: number; ok: boolean; v: unknown };
        pending.get(m.id)?.(m);
        pending.delete(m.id);
      }
    });
    proc.stderr.resume();
    const child: Child = {
      proc, port,
      rpc(cmd, extra = {}, timeoutMs = 20000): Promise<unknown> {
        seq += 1;
        const id = seq;
        return new Promise<unknown>((resolve, reject) => {
          const t = setTimeout(() => { pending.delete(id); reject(new Error(`rpc ${cmd} 超时`)); }, timeoutMs);
          pending.set(id, (m) => { clearTimeout(t); if (m.ok) resolve(m.v); else reject(new Error(`rpc ${cmd} 失败:${String(m.v)}`)); });
          proc.stdin.write(`${JSON.stringify({ id, cmd, ...extra })}\n`);
        });
      },
      exited(): Promise<number | null> {
        if (exitCode !== undefined) return Promise.resolve(exitCode);
        return new Promise((r) => { exitWaiters.push(r); });
      },
    };
    const t = setTimeout(() => { proc.kill('SIGKILL'); }, 120000);
    await ready;
    clearTimeout(t);
    return child;
  }
  async function killChild(c: Child): Promise<number | null> {
    c.proc.kill('SIGTERM');
    const guard = setTimeout(() => { c.proc.kill('SIGKILL'); }, 60000);
    const code = await c.exited();
    clearTimeout(guard);
    return code;
  }

  /* ───── 客户端侧:真解帧器 + 真折叠 + 真 pickNpcMark ───── */
  interface Story {
    readonly accept: ReadonlySet<string>;
    readonly due: ReadonlySet<string>;
    readonly need: ReadonlyMap<string, readonly [number, number]>;
  }
  const P = prog as unknown as {
    parseNpcStoryFrame?: (raw: unknown) => Story | null;
    storyQuestOffer?: (p: Story | null, id: string, have: (itemId: number) => number) => { canAccept: boolean; canTurnIn: boolean };
  };
  function markOf(raw: string, npcId: string, bag: Record<string, number>): string {
    if (P.parseNpcStoryFrame === undefined || P.storyQuestOffer === undefined) throw new Error('客户端解帧 / 折叠接口缺席');
    const story = P.parseNpcStoryFrame(JSON.parse(raw));
    if (story === null) throw new Error(`真解帧器拒收了服务端真帧:${raw}`);
    const o = P.storyQuestOffer(story, npcId, (id) => bag[String(id)] ?? 0);
    return pickNpcMark({ canTurnIn: o.canTurnIn, canAccept: o.canAccept, hasBounty: false, hasLockedBounty: false });
  }

  interface Wire { t: string; ok?: boolean; effect?: Record<string, unknown>; items?: Record<string, number> }
  function collect(port: number, userId: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${userId}`);
    ws.binaryType = 'arraybuffer';
    const stories: string[] = [];
    const quests: string[] = [];
    const receipts: Wire[] = [];
    const order: string[] = [];
    const state = { bag: {} as Record<string, number>, invFrames: 0 };
    ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
    ws.addEventListener('message', ((ev: { data: unknown }) => {
      if (typeof ev.data !== 'string') return;
      const j = JSON.parse(ev.data) as Wire;
      if (j.t === 'npcStory') { stories.push(ev.data); order.push('npcStory'); }
      else if (j.t === 'npcQuests') { quests.push(ev.data); order.push('npcQuests'); }
      else if (j.t === 'actionResult') { receipts.push(j); order.push('actionResult'); }
      else if (j.t === 'inventory' && j.items !== undefined) { state.bag = { ...j.items }; state.invFrames += 1; }
    }) as never);
    return { ws, stories, quests, receipts, order, state };
  }
  type Conn = ReturnType<typeof collect>;

  async function talk(child: Child, c: Conn, uid: string, npcId: string): Promise<Wire> {
    await child.rpc('tp', { uid, npcId });
    human.tp += 1;
    const before = c.receipts.length;
    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId });
    if (!(await until(() => c.receipts.length > before, 5000))) throw new Error(`搭话 ${npcId} 的回执没到`);
    return c.receipts[before]!;
  }
  const last = (a: readonly string[]): string => a[a.length - 1] ?? '';

  let s1: Child | null = null;
  let conn: Conn | null = null;
  let lastRaw = '';

  /* ── 1 新玩家握手 ── */
  await atest('FND399-1 新玩家握手(独立进程 + 文件库):首帧 71 字节原文;新居民 3 位头顶叹号、镇长与木匠(旧居民)在新路径上无标记;旧帧 24 字节且先于新帧', async () => {
    s1 = await startChild();
    conn = collect(s1.port, A);
    ok(await until(() => conn!.stories.length >= 1 && conn!.quests.length >= 1, 8000), '握手后新旧两帧都到了');
    eq(conn.stories[0], NEW_PLAYER_RAW, '首帧原文逐字');
    eq(Buffer.byteLength(conn.stories[0]!), 71, '71 字节');
    eq(conn.quests[0], OLD_EMPTY_RAW, '旧帧 24 字节原文不变');
    ok(conn.order.indexOf('npcQuests') < conn.order.indexOf('npcStory'), '旧帧先于新帧');
    const raw = conn.stories[0]!;
    eq(['npc_postman', 'npc_painter', 'npc_watchman'].map((id) => markOf(raw, id, conn!.state.bag)), [NpcMark.EXCLAIM, NpcMark.EXCLAIM, NpcMark.EXCLAIM], '邮差 / 画师 / 更夫头顶叹号');
    eq(['npc_mayor', 'npc_carpenter', 'npc_shepherd', 'npc_cook'].map((id) => markOf(raw, id, conn!.state.bag)), [NpcMark.NONE, NpcMark.NONE, NpcMark.NONE, NpcMark.NONE],
      '镇长(relay 收话人但没接)/ 木匠(旧居民,归旧帧管)/ 牧羊娃(门 A 没开)/ 厨娘(收话人但没接)新路径上无标记');
    lastRaw = raw;
  });

  /* ── 2 接下 relay:收话人问号 ── */
  await atest('FND399-2 接下 relay(邮差):收话人(厨娘)头顶问号,邮差自己的叹号熄灭(不是问号);旧帧一帧不多', async () => {
    if (s1 === null || conn === null) throw new Error('前置失败:第 1 步没起来');
    const r = await talk(s1, conn, A, 'npc_postman');
    eq([r.ok, r.effect?.questId, r.effect?.accepted], [true, 'quest_town_post1', true], '前提:真搭话接下了 quest_town_post1');
    ok(await until(() => conn!.stories.length >= 2, 5000), '接下之后新帧到了');
    eq(conn.stories[1], POST1_ACCEPTED_RAW, '帧原文逐字(74 字节)');
    const raw = conn.stories[1]!;
    eq([markOf(raw, 'npc_cook', conn.state.bag), markOf(raw, 'npc_postman', conn.state.bag), markOf(raw, 'npc_mayor', conn.state.bag)],
      [NpcMark.QUESTION, NpcMark.NONE, NpcMark.NONE], '厨娘问号;邮差无标记(不是问号);镇长无标记(不是这条 relay 的收话人)');
    await sleep(300);
    eq(conn.quests.length, 1, '新差事不进旧帧 ⇒ 旧帧仍只有握手那一帧');
    lastRaw = raw;
  });

  /* ── 3 收话人交付 ── */
  await atest('FND399-3 收话人交付:问号熄灭,邮差回到叹号(下一件差事);谢礼落背包;旧帧仍一帧不多', async () => {
    if (s1 === null || conn === null) throw new Error('前置失败');
    const r = await talk(s1, conn, A, 'npc_cook');
    eq([r.ok, r.effect?.turnedIn, r.effect?.rewardItemId, r.effect?.rewardCount], [true, true, 160, 3], '前提:真搭话交付成功,谢礼 160 ×3');
    ok(await until(() => conn!.stories.length >= 3, 5000), '交付之后新帧到了');
    eq(conn.stories[2], NEW_PLAYER_RAW, '交完:与新玩家同形(厨娘熄灭,邮差回到可接 post2)');
    eq(markOf(conn.stories[2]!, 'npc_cook', conn.state.bag), NpcMark.NONE, '厨娘问号熄灭');
    ok(await until(() => (conn!.state.bag['160'] ?? 0) >= 3, 5000), '背包帧里有谢礼 160 ×3');
    await sleep(300);
    eq(conn.quests.length, 1, '旧帧仍只有握手那一帧');
    lastRaw = conn.stories[2]!;
  });

  /* ── 4 show:问号只靠背包 ── */
  await atest('FND399-4 show(画师):接下后无标记;发料后问号亮起且没有新帧(deliver / show 只走客户端背包比)', async () => {
    if (s1 === null || conn === null) throw new Error('前置失败');
    const r = await talk(s1, conn, A, 'npc_painter');
    eq([r.ok, r.effect?.questId, r.effect?.accepted], [true, 'quest_town_main1', true], '前提:真搭话接下了 quest_town_main1');
    ok(await until(() => conn!.stories.length >= 4, 5000), '接下之后新帧到了');
    eq(conn.stories[3], MAIN1_ACCEPTED_RAW, '带 n 的帧原文逐字(85 字节)');
    const raw = conn.stories[3]!;
    eq(markOf(raw, 'npc_painter', conn.state.bag), NpcMark.NONE, '背包里没有 121 ⇒ 画师无标记(已接,不再是叹号)');
    const framesBefore = conn.stories.length;
    const invBefore = conn.state.invFrames;
    await s1.rpc('give', { uid: A, itemId: 121, count: 3 });
    human.give += 1;
    ok(await until(() => (conn!.state.bag['121'] ?? 0) >= 3 && conn!.state.invFrames > invBefore, 5000), '背包帧里有 121 ×3');
    eq(markOf(raw, 'npc_painter', conn.state.bag), NpcMark.QUESTION, '发料后:同一帧、新背包 ⇒ 画师问号');
    await sleep(300);
    eq(conn.stories.length, framesBefore, '发料没有引出任何新 npcStory 帧(问号只靠背包帧)');
    lastRaw = raw;
  });

  /* ── 5 交完熄灭 ── */
  await atest('FND399-5 交完熄灭:画师问号熄灭;稳态 200ms 门 0 帧', async () => {
    if (s1 === null || conn === null) throw new Error('前置失败');
    const r = await talk(s1, conn, A, 'npc_painter');
    eq([r.ok, r.effect?.turnedIn, r.effect?.questNow], [true, true, 'completed'], '前提:真搭话交付成功');
    ok(await until(() => conn!.stories.length >= 5, 5000), '交付之后新帧到了');
    const raw = conn.stories[4]!;
    eq(raw, '{"t":"npcStory","s":{"a":["npc_postman","npc_watchman"]}}', '帧原文逐字:n 消失');
    eq(markOf(raw, 'npc_painter', conn.state.bag), NpcMark.NONE, '画师熄灭(main3 的前置没齐)');
    await sleep(1000);
    eq(conn.stories.length, 5, '稳态:兜底门开了约 5 轮,账本没变 ⇒ 0 帧');
    eq(conn.quests.length, 1, '整个过程旧帧始终只有握手那一帧');
    lastRaw = raw;
  });

  /* ── 6 杀服务重起 ── */
  await atest('FND399-6 杀服务(SIGTERM)+ 重起同一个库:重连首帧与关服前最后一帧逐字相同,头顶标识逐位相同', async () => {
    if (s1 === null || conn === null) throw new Error('前置失败');
    const before = lastRaw;
    const ledgerBefore = await s1.rpc('ledger', { uid: A });
    eq(ledgerBefore, { quest_town_post1: 2, quest_town_main1: 2 }, '前提:关服前账本 = 邮差的 relay 已交、画师的 show 已交(码 2)');
    const code = await killChild(s1);
    human.kill += 1;
    eq(code, 0, '服务端进程干净退出');
    conn.ws.close();
    s1 = await startChild();
    human.restart += 1;
    const ledgerAfter = await s1.rpc('ledger', { uid: A });
    eq(ledgerAfter, {}, '★ 重起后、重连之前:新进程的进程内账本是空的(账本随内存一起没;下面的读回只能来自磁盘上的 $q)');
    conn = collect(s1.port, A);
    ok(await until(() => conn!.stories.length >= 1 && conn!.quests.length >= 1, 10000), '重连握手后新旧两帧都到了');
    eq(await s1.rpc('ledger', { uid: A }), ledgerBefore, '重连握手后进程内账本 = 关服前(差事码随存档读回)');
    eq(conn.stories[0], before, '重连首帧与关服前最后一帧逐字相同(差事码随存档读回)');
    const ids = ['npc_postman', 'npc_painter', 'npc_watchman', 'npc_cook', 'npc_mayor'];
    eq(ids.map((id) => markOf(conn!.stories[0]!, id, {})), ids.map((id) => markOf(before, id, {})), '头顶标识逐位相同');
    lastRaw = conn.stories[0]!;
  });

  /* ── 7 读失败局 ── */
  await atest('FND399-7 ★ 读失败局(进程内注入):0 帧(旧帧照发);读回成功后补发恰好 1 帧;之后不再重发', async () => {
    if (s1 === null) throw new Error('前置失败');
    await s1.rpc('fault', { ids: [B] });
    human.fault += 1;
    const c = collect(s1.port, B);
    try {
      ok(await until(() => c.quests.length >= 1, 8000), '前提:握手完成,旧帧照发(旧读口在读失败局仍报 available)');
      eq(c.quests[0], OLD_EMPTY_RAW, '旧帧原文不变');
      eq(await s1.rpc('marked', { uid: B }), true, '前提:差事账读失败,带「未读回」标记');
      await sleep(800);
      eq(c.stories.length, 0, '读失败局:兜底门开了好几轮,一帧 npcStory 都没有(不替账本编造「可接」)');
      await s1.rpc('heal');
      human.heal += 1;
      await s1.rpc('retry', { uid: B });
      human.retry += 1;
      eq(await s1.rpc('marked', { uid: B }), false, '读回成功 ⇒ 标记清除');
      ok(await until(() => c.stories.length >= 1, 5000), '下一个 200ms 门自然补发首帧');
      eq(c.stories[0], NEW_PLAYER_RAW, '补发的首帧内容');
      await sleep(900);
      eq(c.stories.length, 1, '补发恰好 1 帧,之后不再重发');
    } finally { c.ws.close(); }
  });

  if (conn !== null) (conn as Conn).ws.close();
  if (s1 !== null) await killChild(s1);
  console.log(`  [WS-FND-399] 人为条件累计:${JSON.stringify(human)}(tp = 站到居民身边;give = 代发材料;kill / restart = 杀服务与重起;fault / heal / retry = 差事账读失败注入、解除与重试读回)`);
  rmSync(TMP, { recursive: true, force: true });
  report('WS-FND-399');
}

if (process.argv.includes('--server')) {
  await runServer();
} else {
  await runDriver();
}

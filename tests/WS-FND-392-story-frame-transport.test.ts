/**
 * WS-FND-392 · 运输层真 ws:`{t:'npcStory', s:{a?, d?, n?}}` 帧的推送节拍、指纹与读失败局(L6 / G48)。
 *
 * 口径(与 `{t:'npcQuests'}` 同构,但是另一种帧、另一个指纹、另一个推送函数,旧帧一个字符不动):
 *   - 推送点与背包同三处:握手、动作回执后、200ms 门;
 *   - 握手首帧必发,全空账本也发 `{"t":"npcStory","s":{}}`(23 字节):客户端靠它把断线前的旧标记整表清掉;
 *   - 指纹 = 整个 `s` 的 JSON(a / d / n 全进指纹):任何一组变了才重发,没变不重发;
 *   - 读口缺席 / 返回 null / 一直抛错 ⇒ 一帧都不发,连接与别的下行(旧帧、时钟)照常,异常不外泄;
 *   - 差事账读失败的那一局(`questUnread`)⇒ 读口 null ⇒ 0 帧;读回成功后下一个 200ms 门补发恰好 1 帧。
 *
 * 守的事(起主世界的真 `startWsServer` + 真 `WebSocket`,端口取 158xx):
 *   1  握手首帧:新玩家 71 字节原文;门关(帧间隔 10 分钟)时握手这个推送点只能靠自己;握手顺序 npcQuests → npcStory
 *   2  全空账本握手 ⇒ `s:{}` 23 字节原文
 *   3  动作回执后:回执先于新帧;接下 relay 一帧(74 字节原文)、再搭话内容没变不重发、收话人交付一帧
 *   4  200ms 门:账本在动作之外变了也会补推;稳态 0 帧;只有 n 变了(画师 show 接下 → 交完)也会重发(n 进指纹)
 *   5  读口缺席 / null / 抛错 ⇒ 0 帧,连接开着,旧帧与时钟帧照常,没有未捕获异常
 *   6  ★ 读失败局:0 帧;读库恢复、读回成功后补发恰好 1 帧;之后不再重发
 *   7  重连握手(同一玩家第二条连接):首帧同样必发
 *
 * ⚠️ 基线树上本套件的红是**行为红**(没有这种帧);第 5 条在基线是绿的(没有帧也没有异常),它的牙在变异里(抛错冲垮后面的帧)。
 * ⚠️ `test()` 不等待 async:本文件用 `atest` 顶层 await 逐条收集结果(与 WS-FND-284 同写法),没有把失败吞进回调。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-392-story-frame-transport.test.ts
 * 临时库只放 `/tmp/l6_392_<pid>`。
 */

import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { eq, ok, report, results } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk, setNpcTalkLedger } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs, NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_QUESTS } from '../server/src/npc/story_quest_data.ts';
import { resetStoryWiring } from '../server/src/npc/story_wiring.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;

/** 期望帧原文(字面量:取自第 31 / 33 节真函数读数,不从被测实现取)。 */
const NEW_PLAYER_RAW = '{"t":"npcStory","s":{"a":["npc_postman","npc_painter","npc_watchman"]}}';
const EMPTY_RAW = '{"t":"npcStory","s":{}}';
const POST1_ACCEPTED_RAW = '{"t":"npcStory","s":{"a":["npc_painter","npc_watchman"],"d":["npc_cook"]}}';
const MAIN1_ACCEPTED_RAW = '{"t":"npcStory","s":{"a":["npc_postman","npc_watchman"],"n":{"npc_painter":[121,3]}}}';
const MAIN1_DONE_RAW = '{"t":"npcStory","s":{"a":["npc_postman","npc_watchman"]}}';

const ALL_DONE: Record<string, QuestStatus> = Object.fromEntries([
  ...OVERWORLD_NPCS.filter((n) => n.quest !== undefined).map((n) => n.quest!.id),
  ...STORY_QUESTS.map((q) => q.id),
].map((id) => [id, 'completed' as QuestStatus]));

/* ───────────────────────── 夹具 ───────────────────────── */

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
/** 上行文本帧 = 1 字节 tag(0x01)+ JSON。 */
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}

/** 端口只取 158xx(157xx 留给取证车道);逐个试绑,被占就换下一个。 */
let portCursor = process.pid % 100;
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

type Assembled = ReturnType<typeof assemble>;
interface Wire { t: string; ok?: boolean; effect?: Record<string, unknown> }

/** 一条连接的收集器:只收文本帧,按类型归档;`order` 记下几种关心的帧的到达先后。 */
function collect(port: number, userId: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const stories: string[] = [];
  const quests: string[] = [];
  const receipts: Wire[] = [];
  const order: string[] = [];
  const counts = { clock: 0 };
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    const j = JSON.parse(ev.data) as Wire;
    if (j.t === 'npcStory') { stories.push(ev.data); order.push('npcStory'); }
    else if (j.t === 'npcQuests') { quests.push(ev.data); order.push('npcQuests'); }
    else if (j.t === 'mainline') order.push('mainline');
    else if (j.t === 'actionResult') { receipts.push(j); order.push('actionResult'); }
    else if (j.t === 'clock') counts.clock += 1;
  }) as never);
  return { ws, stories, quests, receipts, order, counts };
}

/** 起真 ws 服务 + 第一条连接。`frameMs` 拉到 10 分钟 ⇒ 200ms 门整个测试期间都不会开(握手 / 回执两个推送点只能靠自己)。 */
async function connect(a: Assembled, userId: string, frameMs: number, onClose?: () => void) {
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: await freePort(), room: a.runtime as never, frameMs, requireToken: false });
  const first = collect(srv.port, userId);
  const close = async (): Promise<void> => {
    first.ws.close();
    await srv.close();
    onClose?.();
    setActiveNpcs(NPCS);
    resetStoryWiring();
  };
  const stand = (npcId: string): void => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(userId, at.x + 0.5, at.y + 1.0);
  };
  return { sim, rt: a.runtime, srv, ...first, stand, close };
}

const assembleMemory = (): Assembled => assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null });

/* ───────────────────────── 1-4 推送节拍 ───────────────────────── */

await atest('FND392-1 握手首帧:新玩家 = 71 字节原文;门关时握手这个推送点只能靠自己;顺序 npcQuests → npcStory;握手后没变化不重发', async () => {
  const u = 'q392_h1';
  const c = await connect(assembleMemory(), u, 600000);
  try {
    ok(await until(() => c.stories.length >= 1, 3000), '握手后收到第一帧 npcStory');
    eq(c.stories[0], NEW_PLAYER_RAW, '新玩家:原文逐字(邮差 / 画师 / 更夫三位可接,名册序)');
    eq(Buffer.byteLength(c.stories[0]!), 71, '新玩家一帧 71 字节');
    const iq = c.order.indexOf('npcQuests');
    const is = c.order.indexOf('npcStory');
    const im = c.order.indexOf('mainline');
    ok(iq >= 0 && is > iq, `握手顺序:旧差事帧(${iq})先于新帧(${is})`);
    ok(im < 0 || im < is, `主线帧(${im})先于新帧(${is}):新帧紧跟 pushMainline`);
    await sleep(500);
    eq(c.stories.length, 1, '握手后什么都没变 ⇒ 仍是 1 帧');
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

await atest('FND392-2 全空账本握手 ⇒ `s:{}` 23 字节原文(表非空世界握手首帧必发,空内容也发)', async () => {
  const u = 'q392_h2';
  const a = assembleMemory();
  setNpcTalkLedger(a.runtime.id, u, { inventory: {}, quests: ALL_DONE });
  const c = await connect(a, u, 600000);
  try {
    ok(await until(() => c.stories.length >= 1, 3000), '握手后收到第一帧(哪怕是空内容)');
    eq(c.stories[0], EMPTY_RAW, '全部做完:原文逐字 = 23 字节的空稀疏表');
    eq(Buffer.byteLength(c.stories[0]!), 23, '23 字节');
    await sleep(500);
    eq(c.stories.length, 1, '仍是 1 帧');
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

await atest('FND392-3 动作回执之后推:回执先于新帧;接下 relay 一帧、同一居民再搭话内容没变不重发、收话人交付再一帧(不靠 200ms 兜底门)', async () => {
  const u = 'q392_a1';
  const c = await connect(assembleMemory(), u, 600000);
  try {
    ok(await until(() => c.stories.length >= 1, 3000), '前提:握手完成');
    c.stand('npc_postman');
    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_postman' });
    ok(await until(() => c.stories.length >= 2, 3000), '接下之后,动作回执后立刻推一帧');
    eq(c.receipts[0]?.ok, true, '前提:搭话成功');
    eq(c.receipts[0]?.effect?.questNow, 'accepted', '前提:回执说已接');
    eq(c.stories[1], POST1_ACCEPTED_RAW, '接下 post1 后的帧原文逐字(74 字节):邮差熄灭,厨娘(收话人)进 d');
    eq(Buffer.byteLength(c.stories[1]!), 74, '74 字节');

    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_postman' });
    ok(await until(() => c.receipts.length >= 2, 3000), '催办搭话:回执到了');
    await sleep(300);
    eq(c.stories.length, 2, '内容没变 ⇒ 不重发');

    c.stand('npc_cook');
    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_cook' });
    ok(await until(() => c.stories.length >= 3, 3000), '收话人交付之后,动作回执后立刻推一帧');
    eq(c.receipts[2]?.effect?.turnedIn, true, '前提:交付成功');
    eq(c.stories[2], NEW_PLAYER_RAW, '交完:厨娘熄灭,邮差回到可接(post2),与新玩家同形');
    const seq = c.order.filter((x) => x === 'npcStory' || x === 'actionResult');
    eq(seq, ['npcStory', 'actionResult', 'npcStory', 'actionResult', 'actionResult', 'npcStory'],
      '先后:握手帧 → [回执 → 新帧] → [回执,无新帧] → [回执 → 新帧](回执永远先于它引起的新帧)');
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

await atest('FND392-4 200ms 门:动作之外账本变了也补推;稳态 0 帧;只有 n 变了(画师 show 接下 → 交完)也重发(n 进指纹)', async () => {
  const u = 'q392_g1';
  const c = await connect(assembleMemory(), u, 20);
  try {
    ok(await until(() => c.stories.length >= 1, 3000), '前提:握手完成');
    await sleep(700);
    eq(c.stories.length, 1, '稳态:兜底门开了好几轮(约 5Hz × 0.7s),内容没变 ⇒ 一帧都不再发');
    setNpcTalkLedger(c.rt.id, u, { inventory: {}, quests: { quest_town_post1: 'accepted' } });
    ok(await until(() => c.stories.length >= 2, 3000), '账本在动作之外变了 ⇒ 兜底门把它补推出去');
    eq(c.stories[1], POST1_ACCEPTED_RAW, '补推的帧内容');
    await sleep(900);
    eq(c.stories.length, 2, '补推之后内容又不变 ⇒ 不再重发');
    setNpcTalkLedger(c.rt.id, u, { inventory: {}, quests: { quest_town_main1: 'accepted' } });
    ok(await until(() => c.stories.length >= 3, 3000), '画师 show 接下 ⇒ 补推');
    eq(c.stories[2], MAIN1_ACCEPTED_RAW, '带 n 的帧原文逐字(85 字节)');
    setNpcTalkLedger(c.rt.id, u, { inventory: {}, quests: { quest_town_main1: 'completed' } });
    ok(await until(() => c.stories.length >= 4, 3000), '★ 只有 n 变了(a 组两帧之间逐字相同)也必须重发:n 进了指纹,客户端靠这一帧熄灭画师头顶的问号');
    eq(c.stories[3], MAIN1_DONE_RAW, 'n 消失后的帧原文逐字');
    await sleep(900);
    eq(c.stories.length, 4, '稳定后不再重发');
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

/* ───────────────────────── 5 读口异常 ───────────────────────── */

await atest('FND392-5 读口缺席 / 返回 null / 一直抛错 ⇒ 一帧都不发,连接与别的下行(旧帧、时钟)照常,异常不外泄', async () => {
  const modes: [string, unknown][] = [
    ['读口缺席', undefined],
    ['读口返回 null', () => null],
    ['读口一直抛错', () => { throw new Error('boom'); }],
  ];
  for (const [mode, impl] of modes) {
    const u = 'q392_s1';
    const crashes: Error[] = [];
    const onCrash = (e: Error): void => { crashes.push(e); };
    process.on('uncaughtException', onCrash);
    const a = assembleMemory();
    (a.runtime as unknown as { npcStoryOf: unknown }).npcStoryOf = impl;
    const c = await connect(a, u, 20);
    try {
      ok(await until(() => c.quests.length >= 1 && c.counts.clock >= 1, 3000), `${mode}:前提:握手完成(旧帧与时钟帧照常到)`);
      await sleep(700);
      eq(c.stories.length, 0, `${mode} ⇒ 一帧 npcStory 都不发`);
      eq(c.ws.readyState, 1, `${mode}:连接还开着`);
      ok(c.counts.clock >= 1, `${mode}:新推送函数之后的推送(时钟)没被冲垮`);
      eq(crashes.map((e) => e.message), [], `${mode}:读口的异常被下发层兜住,没有变成未捕获异常`);
    } finally {
      process.off('uncaughtException', onCrash);
      await c.close();
      forgetNpcTalk(c.rt.id, u);
    }
  }
});

/* ───────────────────────── 6 读失败局 ───────────────────────── */

const TMP_ROOT = ((): string => {
  const dir = `/tmp/l6_392_${process.pid}`;
  mkdirSync(dir, { recursive: true });
  return dir;
})();

/** 注入(与 304 / 309 / 380 / 430 同手法):只让差事账读口读 `users` 行时抛错 —— 调用栈含 `restorePlayerQuests` 且 id 在 `ids` 里才抛。 */
interface Fault { readonly ids: Set<string>; frames: string[] }
type SqliteDb = ReturnType<typeof openNodeSqlite>;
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

await atest('FND392-6 ★ 读失败局:0 帧(旧帧照发);读库恢复、读回成功后补发恰好 1 帧;之后不再重发', async () => {
  const u = 'q392_f1';
  const db = openNodeSqlite(join(TMP_ROOT, 'fail.db'));
  repo.migrate(db, T0);
  repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  repo.createUser(db, { id: u, displayName: u, nowMs: T0 });
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const a = assemble({ overworld: true, mobs: false, db: faultyDb(db, fault), clock: fixedClock(T0) });
  const c = await connect(a, u, 20, () => { a.runtime.close(); db.close(); });
  try {
    ok(await until(() => c.quests.length >= 1, 3000), '前提:握手完成,旧差事帧照发(旧读口在读失败局仍报 available,309 / 430 钉着,不动)');
    eq(c.quests[0], '{"t":"npcQuests","s":{}}', '旧帧在读失败局的原文不变');
    ok(a.runtime.exportPlayerLedgers().get(u)?.mergeStoredQuests !== undefined, '前提:差事账读失败,带「未读回」标记');
    await sleep(700);
    eq(c.stories.length, 0, '读失败局:兜底门开了好几轮,一帧 npcStory 都不发(不替账本编造「可接」)');
    fault.ids.clear();
    a.runtime.restorePlayerQuests(u);
    ok(a.runtime.exportPlayerLedgers().get(u)?.mergeStoredQuests === undefined, '读库恢复、重试读回成功 ⇒ 标记清除');
    ok(await until(() => c.stories.length >= 1, 3000), '读回成功后,下一个 200ms 门自然补发首帧');
    eq(c.stories[0], NEW_PLAYER_RAW, '补发的首帧内容');
    await sleep(900);
    eq(c.stories.length, 1, '补发恰好 1 帧,之后不再重发');
  } finally { await c.close(); forgetNpcTalk(a.runtime.id, u); }
});

/* ───────────────────────── 7 重连握手 ───────────────────────── */

await atest('FND392-7 重连握手:同一玩家第二条连接的首帧同样必发(连接初值是空串,与账本内容无关)', async () => {
  const u = 'q392_r1';
  const c = await connect(assembleMemory(), u, 600000);
  try {
    ok(await until(() => c.stories.length >= 1, 3000), '前提:第一条连接握手完成');
    eq(c.stories[0], NEW_PLAYER_RAW, '前提:首帧内容');
    c.ws.close();
    await sleep(400);
    const second = collect(c.srv.port, u);
    ok(await until(() => second.stories.length >= 1, 3000), '第二条连接握手后也收到首帧(内容与上次相同也必发)');
    eq(second.stories[0], NEW_PLAYER_RAW, '重连首帧内容');
    await sleep(500);
    eq(second.stories.length, 1, '重连后没变化 ⇒ 仍是 1 帧');
    second.ws.close();
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
setActiveNpcs(NPCS);
resetStoryWiring();
report('WS-FND-392');

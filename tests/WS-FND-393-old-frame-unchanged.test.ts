/**
 * WS-FND-393 · 旧帧不变与表空世界(L6 / G48):新帧只做增补,默认 / 设计图世界一帧不发,主世界的 `{t:'npcQuests'}` 字节不动。
 *
 * 口径:
 *   - 默认世界(4 位居民)与设计图世界的差事表为空 ⇒ `npcStoryOf` 恒 null ⇒ 握手、动作回执后、连续多个 200ms 门里
 *     都没有 `{t:'npcStory'}` 帧,下行里别的文本帧(旧差事帧 / 时钟)照常;
 *   - 主世界的 `{t:'npcQuests'}` 帧只有 `t` 与 `s` 两个键(新数据不许塞进旧帧:同帧加键会撞 284:376、
 *     旧客户端 `parseNpcQuestsFrame` 对 `s` 里的陌生码值会整帧作废),18 位旧居民的键集合与 1 / 2 码字节与改前相同;
 *   - 两条帧各管各的:接下一件旧差事(木匠)只多旧帧、新帧不重发;接下一件新差事(画师)只多新帧、旧帧不重发。
 *
 * 守的事(起真 `startWsServer` + 真 `WebSocket`,端口取 158xx):
 *   1  默认世界:0 帧 npcStory,旧帧原文 `{"t":"npcQuests","s":{}}`,时钟帧照发
 *   2  设计图世界:同上
 *   3  主世界旧帧:新玩家 24 字节原文;18 位全已接 / 全已交的帧键集合与码值逐位对拍(307 字节),顶层键恰为 s、t
 *   4  两条帧各管各的(主世界真搭话)
 *
 * ⚠️ 「下行字节与改前逐字节相同」的整段对拍(基线树 vs 改后树的握手转录)另由探针 `/tmp/l6_transcript.ts` 在两棵树上各跑一遍再 diff,
 *    结果写在 findings;本套件只守「新帧不出现」与「旧帧原文」。
 * ⚠️ 基线树上本套件 1 / 2 / 3 是绿的(基线没有新帧、旧帧本来如此),4 在基线红(没有新帧);1 / 2 / 3 的牙在变异
 *    (M2 表空世界仍发帧、M17 新数据塞进旧帧)。
 * ⚠️ `test()` 不等待 async:本文件用 `atest` 顶层 await 逐条收集结果(与 WS-FND-284 同写法)。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-393-old-frame-unchanged.test.ts
 */

import { createServer } from 'node:net';

import { eq, ok, report, results } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { forgetNpcTalk, setNpcTalkLedger } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs, NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';
import { resetStoryWiring } from '../server/src/npc/story_wiring.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { DESIGN_SIZE } from '../shared/world/design.ts';

/** 主世界名册里带固定差事的 18 位(与 284 同一份字面量)。 */
const ALL18 = [
  'npc_carpenter', 'npc_smith', 'npc_cook', 'npc_merchant', 'npc_alchemist', 'npc_farmer',
  'npc_fisher', 'npc_hermit', 'npc_innkeeper', 'npc_miko', 'npc_captain', 'npc_caravan',
  'npc_tamer', 'npc_ruins_guard', 'npc_scholar', 'npc_baker', 'npc_miner', 'npc_geologist',
] as const;
/** 旧居民的 18 条差事 id:取自真名册,不手写(手写的 id 一拼错,账本里就是未知 id、这位居民在下行帧里永远是「可接」,判据照样「像是」在比)。 */
const LEGACY_QUEST_IDS: readonly string[] = OVERWORLD_NPCS.filter((n) => n.quest !== undefined).map((n) => n.quest!.id);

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
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}

/** 端口只取 158xx(157xx 留给取证车道);逐个试绑,被占就换下一个。 */
let portCursor = (process.pid * 7) % 100;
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

async function connect(a: Assembled, userId: string, frameMs: number) {
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: await freePort(), room: a.runtime as never, frameMs, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const types: string[] = [];
  const stories: string[] = [];
  const quests: string[] = [];
  const receipts: Wire[] = [];
  let clock = 0;
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    const j = JSON.parse(ev.data) as Wire;
    types.push(j.t);
    if (j.t === 'npcStory') stories.push(ev.data);
    else if (j.t === 'npcQuests') quests.push(ev.data);
    else if (j.t === 'actionResult') receipts.push(j);
    else if (j.t === 'clock') clock += 1;
  }) as never);
  const close = async (): Promise<void> => {
    ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
    resetStoryWiring();
  };
  const stand = (npcId: string): void => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(userId, at.x + 0.5, at.y + 1.0);
  };
  return { rt: a.runtime, srv, ws, types, stories, quests, receipts, clock: () => clock, stand, close };
}

/** 默认 / 设计图世界要先把进程级的名册与差事表还原成「没灌表」(前一个套件的主世界装配会留下它们)。 */
function cleanWorld(): void { setActiveNpcs(NPCS); resetStoryWiring(); }

async function runPlainWorld(a: Assembled, u: string): Promise<{ types: string[]; stories: number; quests: string[]; clock: number }> {
  const c = await connect(a, u, 20);
  try {
    ok(await until(() => c.quests.length >= 1 && c.clock() >= 1, 3000), '前提:握手完成(旧差事帧与时钟帧到了)');
    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_mayor' });
    ok(await until(() => c.receipts.length >= 1, 3000), '前提:动作回执到了(动作回执后的推送点已经走过)');
    await sleep(900);
    return { types: [...c.types], stories: c.stories.length, quests: [...c.quests], clock: c.clock() };
  } finally {
    await c.close();
    forgetNpcTalk(a.runtime.id, u);
  }
}

await atest('FND393-1 默认世界(差事表空):握手 / 动作回执后 / 约 5 个 200ms 门里 0 帧 npcStory;旧帧原文不变;时钟帧照发', async () => {
  cleanWorld();
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 48 });
  const r = await runPlainWorld(a, 'q393_d1');
  eq(r.stories, 0, '默认世界:一帧 npcStory 都没有');
  ok(!r.types.includes('npcStory'), '文本帧类型序列里没有 npcStory');
  eq(r.quests, ['{"t":"npcQuests","s":{}}'], '默认世界新玩家的旧差事帧原文不变(24 字节,握手后内容没变不重发)');
  ok(r.clock >= 1, '别的下行(时钟)照常');
  ok(r.types.indexOf('npcQuests') >= 0 && r.types.indexOf('mainline') > r.types.indexOf('npcQuests'), '旧帧顺序不变:npcQuests → mainline');
});

await atest('FND393-2 设计图世界(差事表空):同上,0 帧 npcStory,旧帧原文不变', async () => {
  cleanWorld();
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: DESIGN_SIZE, design: true, mobs: false });
  const r = await runPlainWorld(a, 'q393_g1');
  eq(r.stories, 0, '设计图世界:一帧 npcStory 都没有');
  ok(!r.types.includes('npcStory'), '文本帧类型序列里没有 npcStory');
  eq(r.quests.length, 1, '旧差事帧恰 1 帧(握手那一帧,之后没变不重发)');
  eq(JSON.parse(r.quests[0]!), { t: 'npcQuests', s: {} }, '旧差事帧内容不变');
  ok(r.clock >= 1, '别的下行(时钟)照常');
});

const assembleOverworld = (): Assembled => assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null });

await atest('FND393-3 主世界旧帧不变:新玩家 24 字节原文;18 位全已接 / 全已交逐位对拍(307 字节);顶层键恰为 s、t;新数据不进旧帧', async () => {
  const u = 'q393_o1';
  const c = await connect(assembleOverworld(), u, 20);
  try {
    ok(await until(() => c.quests.length >= 1, 3000), '前提:握手完成');
    eq(OVERWORLD_NPCS.filter((n) => n.quest !== undefined).map((n) => n.id), [...ALL18], '前提:带固定差事的 18 位 = ALL18(名册悄悄增减这里要红)');
    eq(c.quests[0], '{"t":"npcQuests","s":{}}', '新玩家:旧帧原文逐字 = 24 字节的空稀疏表(新居民可接不进旧帧)');
    const accepted: Record<string, QuestStatus> = Object.fromEntries(LEGACY_QUEST_IDS.map((id) => [id, 'accepted' as QuestStatus]));
    setNpcTalkLedger(c.rt.id, u, { inventory: {}, quests: accepted });
    ok(await until(() => c.quests.length >= 2, 3000), '18 件旧差事全已接 ⇒ 200ms 门补推旧帧');
    eq(c.quests[1], JSON.stringify({ t: 'npcQuests', s: Object.fromEntries(ALL18.map((id) => [id, 1])) }), '全已接:18 键逐位 = 码 1,键序 = 名册序,原文逐字');
    const done: Record<string, QuestStatus> = Object.fromEntries(LEGACY_QUEST_IDS.map((id) => [id, 'completed' as QuestStatus]));
    setNpcTalkLedger(c.rt.id, u, { inventory: {}, quests: done });
    ok(await until(() => c.quests.length >= 3, 3000), '全已交 ⇒ 补推');
    eq(c.quests[2], JSON.stringify({ t: 'npcQuests', s: Object.fromEntries(ALL18.map((id) => [id, 2])) }), '全已交:18 键逐位 = 码 2,原文逐字');
    eq(Buffer.byteLength(c.quests[2]!), 307, '18 位全已交 307 字节(与改前实测一致)');
    for (const raw of c.quests) {
      eq(Object.keys(JSON.parse(raw) as Record<string, unknown>).sort(), ['s', 't'], `旧帧顶层键恰为 s、t(新数据不许塞进旧帧):${raw.slice(0, 40)}`);
      const s = (JSON.parse(raw) as { s: Record<string, unknown> }).s;
      ok(Object.values(s).every((v) => v === 1 || v === 2), '旧帧的码值只有 1 / 2');
      ok(Object.keys(s).every((k) => (ALL18 as readonly string[]).includes(k)), '旧帧的键只有 18 位旧居民(新居民 id 不进旧帧)');
    }
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

await atest('FND393-4 两条帧各管各的:接下旧差事(木匠)只多旧帧、新帧不重发;接下新差事(画师)只多新帧、旧帧不重发', async () => {
  const u = 'q393_o2';
  const c = await connect(assembleOverworld(), u, 600000);
  try {
    ok(await until(() => c.quests.length >= 1 && c.stories.length >= 1, 3000), '前提:握手完成,两条帧各一帧');
    c.stand('npc_carpenter');
    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_carpenter' });
    ok(await until(() => c.quests.length >= 2, 3000), '接下木匠的旧差事 ⇒ 旧帧多一帧');
    eq(c.quests[1], '{"t":"npcQuests","s":{"npc_carpenter":1}}', '旧帧原文逐字(41 字节)');
    await sleep(300);
    eq(c.stories.length, 1, '木匠没有新差事 ⇒ 新帧不重发(指纹没变)');
    c.stand('npc_painter');
    sendJson(c.ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_painter' });
    ok(await until(() => c.stories.length >= 2, 3000), '接下画师的新差事 ⇒ 新帧多一帧');
    eq(c.stories[1], '{"t":"npcStory","s":{"a":["npc_postman","npc_watchman"],"n":{"npc_painter":[121,3]}}}', '新帧原文逐字(85 字节):画师从 a 移到 n');
    await sleep(300);
    eq(c.quests.length, 2, '画师没有旧差事 ⇒ 旧帧不重发');
  } finally { await c.close(); forgetNpcTalk(c.rt.id, u); }
});

setActiveNpcs(NPCS);
resetStoryWiring();
report('WS-FND-393');

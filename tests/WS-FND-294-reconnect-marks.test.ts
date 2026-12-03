/**
 * WS-FND-294 · 同一玩家断线重连的窗口里,头顶叹号不退回「全亮」(G19-⑨ 取舍②的一个具体后果)。
 *
 * 修前(WS-FND-284 的 `main.ts#onState`):`if (s !== 'live') npcQuestProgress = null;` —— 只要连接不在 live,居民差事进度就清空,
 * 清空后 `staticQuestOffer(null, …)` 回落成「有差事就亮叹号」。重连的窗口(断线 → 退避 → 拨号 → welcome → 握手的 `npcQuests` 帧)
 * 里,已交付的居民因此重新亮起叹号;取证员的真浏览器读数:叹号数 16 → 18 → 16,其中 18 持续 1927~2186 ms(三遍),直到握手帧到才回 16。
 *
 * 修后:断线**不清空**,旧进度留到握手帧整表替换它;只有「换了人」(welcome 的 playerId 与上一次不同)才清空。
 * 判断「同一个人」的是 `stage/npc_quest_progress.ts#foldProgressOnWelcome`(纯函数),`main.ts#onWelcome` 在记下新 playerId **之前**调它。
 * ⚠️ 与「取舍②」的关系:取舍②(帧未到 / 断线 / 无读口 ⇒ 回落成叹号)里,本修只收窄「断线」这一项;
 *    「首次进房、进度帧还没到」与「无读口」的回落一字不动(FND284-7/8/9 与本套件 FND294-3 钉着)。
 *
 * 本套件守这条链的每一环:
 *   1  同身份断线重连(真 session + 假 socket):窗口里每个阶段,已交付的木匠都不亮叹号
 *   2  换人:welcome 的 playerId 变了 ⇒ 旧进度当场清空,不替新玩家说话
 *   3  首次进房、进度帧未到 ⇒ 仍回落成叹号(284 的行为不回归)
 *   4  握手帧整表替换:账本变了 / 服务端重启后账本变空 ⇒ 以帧为准,不与旧进度合并
 *   5  纯函数全表
 *   6  源码钉:main.ts 的 onState 不再清空、onWelcome 先折叠再记 playerId;stage 文件仍不 import 任何别的文件
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-294-reconnect-marks.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import {
  foldProgressOnWelcome, parseNpcQuestsFrame, staticQuestOffer,
  type NpcQuestProgress, type StaticQuestNpc, type StaticQuestOffer,
} from '../client/src/stage/npc_quest_progress.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const encoder = new TextEncoder();

/** 被测三位:木匠 / 铁匠有固定差事,镇长没有。铁匠「已接」且 have = 0 ⇒ 材料不够 ⇒ 不亮,用来证明读的是真进度而不是「全不亮」。 */
const CARP: StaticQuestNpc = { id: 'npc_carpenter', quest: { needItemId: 101, needCount: 6 } };
const SMITH: StaticQuestNpc = { id: 'npc_smith', quest: { needItemId: 102, needCount: 3 } };
const MAYOR: StaticQuestNpc = { id: 'npc_mayor' };
const label = (o: StaticQuestOffer): string => (o.canAccept ? '叹号' : o.canTurnIn ? '问号' : '不亮');
/** [木匠, 铁匠, 镇长] 三位头顶的标识。 */
const look = (p: NpcQuestProgress | null): string[] =>
  [CARP, SMITH, MAYOR].map((n) => label(staticQuestOffer(p, n, () => 0)));
const P = (s: Record<string, number>): NpcQuestProgress => parseNpcQuestsFrame({ t: 'npcQuests', s })!;
const entries = (p: NpcQuestProgress | null): [string, number][] | null => (p === null ? null : [...p.entries()]);

/** 假 socket:只实现 session 用到的那几个口;`send(obj)` = 服务端往下行发一帧 JSON 文本。 */
function fakeSock() {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock = {
    binaryType: 'blob', readyState: 1,
    send(): void { /* 上行不测 */ },
    close(): void { sock.readyState = 3; },
    addEventListener(t: string, fn: (ev: never) => void): void {
      if (!handlers.has(t)) handlers.set(t, []);
      handlers.get(t)?.push(fn as (ev: unknown) => void);
    },
  };
  const fire = (t: string, ev: unknown): void => {
    let payload = ev;
    if (t === 'message') {
      const d = (ev as { data?: unknown }).data;
      payload = { data: sock.binaryType === 'arraybuffer' ? d : new Blob([d as ArrayBuffer]) };
    }
    for (const h of handlers.get(t) ?? []) h(payload);
  };
  const send = (obj: unknown): void => {
    const bytes = encoder.encode(JSON.stringify(obj));
    const buf = new ArrayBuffer(bytes.length);
    new Uint8Array(buf).set(bytes);
    fire('message', { data: buf });
  };
  return { sock, fire, send };
}

const welcome = (playerId: string) =>
  ({ t: 'welcome', playerId, roomId: 'r294', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-294' });

interface Stage { state: string; progress: [string, number][] | null; marks: string[] }
interface Run { stages: Record<string, Stage>; states: string[] }

/**
 * 真 session + 假 socket,把 `main.ts` 的三处接线原样搬过来(onNpcQuests 存 / onWelcome 先折叠再记 playerId / onState 不碰进度;
 * 与 FND294-6 钉住的 main.ts 同形),驱动:首连 live → 首连握手帧 → 断线 → 自动重连 → 重连 welcome → 重连握手帧;每个阶段读一次三位居民的头顶标识。
 */
async function reconnectRun(firstId: string, firstFrame: Record<string, number>, secondId: string, secondFrame: Record<string, number>): Promise<Run> {
  let progress: NpcQuestProgress | null = null;
  let playerId: string | null = null;
  const socks: ReturnType<typeof fakeSock>[] = [];
  const states: string[] = [];
  const stages: Record<string, Stage> = {};
  let state = 'idle';
  const read = (name: string): void => {
    stages[name] = { state, progress: entries(progress), marks: look(progress) };
  };
  const sess = createSession({
    url: 'ws://r294/', chunks: new ClientChunkStore(),
    makeSocket: () => { const f = fakeSock(); socks.push(f); return f.sock as unknown as WebSocketLike; },
    connectTimeoutMs: 0, handshakeTimeoutMs: 0, autoReconnectMs: 10, reconnectMaxMs: 40,
    events: {
      onFrame: () => { /* 快照不测 */ },
      onNpcQuests: (p) => { progress = p; },
      onWelcome: (w) => { progress = foldProgressOnWelcome(progress, playerId, w.playerId); playerId = w.playerId; },
      onState: (s) => { state = s; states.push(s); },
    },
  });
  try {
    socks[0]!.fire('open', {});
    socks[0]!.send(welcome(firstId));
    read('firstWelcome');
    socks[0]!.send({ t: 'npcQuests', s: firstFrame });
    read('firstFrame');
    socks[0]!.fire('close', {});
    read('closed');
    for (let i = 0; i < 300 && socks.length < 2; i += 1) await sleep(10);
    if (socks.length < 2) throw new Error('没等到自动重连拨号(重连没发生,本判据读不到窗口)');
    read('redial');
    socks[1]!.fire('open', {});
    socks[1]!.send(welcome(secondId));
    read('secondWelcome');
    socks[1]!.send({ t: 'npcQuests', s: secondFrame });
    read('secondFrame');
  } finally {
    sess.close();
  }
  return { stages, states };
}

/** 木匠已交付(2)、铁匠已接(1) —— 取证员读数里的账本。 */
const LEDGER = { npc_carpenter: 2, npc_smith: 1 };
const LEDGER_ENTRIES: [string, number][] = [['npc_carpenter', 2], ['npc_smith', 1]];

/* ───────────────────────── 1 同身份断线重连 ───────────────────────── */

await atest('FND294-1 同一玩家断线重连:窗口里每个阶段(断线 / 拨号 / welcome 后帧未到)已交付的木匠都不亮叹号,进度原样留着', async () => {
  const run = await reconnectRun('p1', LEDGER, 'p1', LEDGER);
  const st = run.stages;
  eq(st.firstFrame!.marks, ['不亮', '不亮', '不亮'], '前提:首连握手帧到 ⇒ 木匠已交付不亮、铁匠已接(材料不够)不亮');
  eq(run.states.includes('closed') && run.states.includes('connecting'), true,
    `前提:窗口真的经过了 closed 与 connecting(实得状态序列 ${run.states.join('>')})`);
  eq([st.closed!.state, st.redial!.state], ['closed', 'connecting'], '断线 / 拨号两个阶段的状态');
  eq(st.closed!.marks, ['不亮', '不亮', '不亮'], '断线那一刻:木匠不重新亮叹号');
  eq(st.redial!.marks, ['不亮', '不亮', '不亮'], '重连拨号中:木匠不重新亮叹号');
  eq(st.secondWelcome!.marks, ['不亮', '不亮', '不亮'], '重连 welcome 之后、握手帧到之前(修前约 2 秒的叹号窗口):木匠不重新亮叹号');
  eq(st.closed!.progress, LEDGER_ENTRIES, '断线后进度原样留着(不是 null)');
  eq(st.secondWelcome!.progress, LEDGER_ENTRIES, '同一玩家 welcome 之后进度仍是断线前那份');
  eq(st.secondFrame!.marks, ['不亮', '不亮', '不亮'], '握手帧到:同一账本 ⇒ 仍不亮');
});

/* ───────────────────────── 2 换人 ───────────────────────── */

await atest('FND294-2 换人(重连后 welcome 的 playerId 变了):旧进度当场清空,不替新玩家说话;新玩家的握手帧到了再按他自己的进度亮', async () => {
  const run = await reconnectRun('p1', LEDGER, 'p2', { npc_smith: 2 });
  const st = run.stages;
  eq(st.firstFrame!.progress, LEDGER_ENTRIES, '前提:第一个玩家有进度');
  eq(st.closed!.progress, LEDGER_ENTRIES, '断线本身不清空(同一个连接线程里还没见到新身份)');
  eq(st.secondWelcome!.progress, null, '新 welcome 的 playerId 是 p2 ⇒ p1 的进度当场清空');
  eq(st.secondWelcome!.marks, ['叹号', '叹号', '不亮'], '换人后帧未到 ⇒ 回落成「有差事就亮叹号」(= 首次进房的口径),而不是 p1 的「木匠已交付」');
  eq(st.secondFrame!.progress, [['npc_smith', 2]], '新玩家的握手帧整表替换');
  eq(st.secondFrame!.marks, ['叹号', '不亮', '不亮'], '按 p2 自己的进度:木匠可接、铁匠已交付');
});

/* ───────────────────────── 3 首次进房 ───────────────────────── */

await atest('FND294-3 首次进房、进度帧还没到:仍回落成「有差事就亮叹号」(284 的口径不回归);帧到了才按进度', async () => {
  const run = await reconnectRun('p1', LEDGER, 'p1', LEDGER);
  const st = run.stages;
  eq(st.firstWelcome!.progress, null, '首次 welcome:进度仍是 null(没有上一个连接可留)');
  eq(st.firstWelcome!.marks, ['叹号', '叹号', '不亮'], '首次进房帧未到:有差事的两位亮叹号,没有差事的镇长不亮');
  eq(st.firstFrame!.marks, ['不亮', '不亮', '不亮'], '帧到了才按进度亮灭');
  /* 首次 welcome 之前(状态机还没碰过任何帧)进度同样是 null:折叠不会凭空造出一张表 */
  eq(foldProgressOnWelcome(null, null, 'p1'), null, '纯函数:没有旧进度也没有旧身份 ⇒ null');
  eq(look(foldProgressOnWelcome(null, null, 'p1')), ['叹号', '叹号', '不亮'], '那个 null 读出来就是「有差事就亮叹号」');
});

/* ───────────────────────── 4 握手帧整表替换 ───────────────────────── */

await atest('FND294-4 握手帧到达 = 整表替换:服务端重启后账本变空 ⇒ 木匠回到可接(叹号),不与断线前的进度合并', async () => {
  const run = await reconnectRun('p1', LEDGER, 'p1', {});
  const st = run.stages;
  eq(st.secondWelcome!.marks, ['不亮', '不亮', '不亮'], '握手帧到之前:窗口里显示断线前的进度(已知的取舍:账本其实已空,但 2 秒窗口里不会比断线前更差)');
  eq(st.secondFrame!.progress, [], '空表整表替换(不是把旧进度合进去)');
  eq(st.secondFrame!.marks, ['叹号', '叹号', '不亮'], '账本空 ⇒ 两位都回到可接');
});

await atest('FND294-4b 握手帧整表替换:账本变了(木匠缺席 = 重新可接、铁匠推进到已交付)⇒ 完全以帧为准', async () => {
  const run = await reconnectRun('p1', LEDGER, 'p1', { npc_smith: 2 });
  const st = run.stages;
  eq(st.secondFrame!.progress, [['npc_smith', 2]], '木匠的旧码 2 不残留');
  eq(st.secondFrame!.marks, ['叹号', '不亮', '不亮'], '木匠回到可接(叹号)、铁匠已交付(不亮)');
});

/* ───────────────────────── 5 纯函数全表 ───────────────────────── */

test('FND294-5 foldProgressOnWelcome 全表:只有「有旧进度 ∧ 有旧身份 ∧ 身份没变」才原样留着(同一个对象);其余一律 null', () => {
  const prev = P(LEDGER);
  const empty = P({});
  ok(foldProgressOnWelcome(prev, 'p1', 'p1') === prev, '同身份 ⇒ 原对象(不复制、不改)');
  ok(foldProgressOnWelcome(empty, 'p1', 'p1') === empty, '同身份且旧进度是空表 ⇒ 空表照留(空表是真进度,与 null 不同)');
  eq(foldProgressOnWelcome(prev, 'p1', 'p2'), null, '换人 ⇒ null');
  eq(foldProgressOnWelcome(prev, 'p1', ''), null, '新身份是空串也算换人 ⇒ null');
  eq(foldProgressOnWelcome(prev, null, 'p1'), null, '没有旧身份(从没握过手)⇒ 证明不了是同一个人 ⇒ null');
  eq(foldProgressOnWelcome(null, 'p1', 'p1'), null, '没有旧进度 ⇒ null(不凭空造表)');
  eq(foldProgressOnWelcome(null, null, 'p1'), null, '全空 ⇒ null');
  eq(entries(prev), LEDGER_ENTRIES, '折叠不改传入的进度');
});

/* ───────────────────────── 6 源码钉 ───────────────────────── */

test('FND294-6 main.ts 接线:onState 不再碰进度;onWelcome 在记下新 playerId 之前折叠;进度只有三处赋值;旧「不在 live ⇒ 清空」的说法已改正', () => {
  const raw = src('client/src/main.ts');
  const main = strip(raw);
  ok(!/if \(s !== 'live'\) npcQuestProgress = null;/.test(main), '修前那一行(非 live 即清空)不在了');
  const onState = /onState: \(s, detail\) => \{([\s\S]*?)\n        \},\n/.exec(main);
  ok(onState !== null, '找得到 onState 处理体');
  ok(!onState![1]!.includes('npcQuestProgress'), 'onState 处理体里不碰 npcQuestProgress(断线不清空)');
  ok(/import \{ foldProgressOnWelcome, staticQuestOffer, type NpcQuestProgress \} from '\.\/stage\/npc_quest_progress\.ts';/.test(main),
    'main.ts 从 stage/npc_quest_progress.ts 引入折叠函数(.ts 后缀)');
  const fold = main.indexOf('npcQuestProgress = foldProgressOnWelcome(npcQuestProgress, playerId, w.playerId);');
  const record = main.indexOf('playerId = w.playerId;');
  ok(fold >= 0, 'onWelcome 里有折叠调用:参数依次是 旧进度 / 旧 playerId / 新 playerId');
  ok(record >= 0 && fold < record, '折叠在记下新 playerId 之前(顺序反了 ⇒ 永远拿新 id 比新 id ⇒ 换人也留着)');
  eq(count(main, 'foldProgressOnWelcome('), 1, '折叠函数只在 onWelcome 调一次');
  ok(/let npcQuestProgress: NpcQuestProgress \| null = null;/.test(main), '起手声明仍是 null(帧未到)');
  eq(count(main, 'npcQuestProgress = '), 2, '起手声明之外只有两处赋值:onNpcQuests 整表替换 / onWelcome 折叠(第三处 = 又有人在别处改进度)');
  ok(/onNpcQuests: \(progress\) => \{ npcQuestProgress = progress; \}/.test(main), '握手帧仍是整表替换(不合并)');
  ok(!raw.includes('不在 live ⇒ 清空居民差事进度'), '旧注释里「不在 live ⇒ 清空」的说法已改正(与现实不符的注释当轮改)');
  ok(raw.includes('WS-FND-294'), '新的取舍说明写在代码旁(带本编号)');

  const stage = strip(src('client/src/stage/npc_quest_progress.ts'));
  ok(/export function foldProgressOnWelcome\(/.test(stage), 'stage 文件导出折叠函数');
  ok(!/^\s*import\s/m.test(stage), 'stage/npc_quest_progress.ts 仍不 import 任何别的文件(模块边界不新增边)');
});

report('WS-FND-294');

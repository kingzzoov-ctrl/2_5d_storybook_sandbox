/**
 * WS-FND-311 · 主线进度下行帧 `{t:'mainline'}` + 触屏主线指引一行(G27 客户端半边,V7)。
 *
 * 修前:主线状态机(`server/src/quests/mainline_wiring.ts`)在服务端记账,但没有任何下行帧把「现在到第几步」送到客户端;
 * `client/src/ui/mainline_hud.ts#planMainlineHud` 生产代码 0 import,文案写的是键位(「按 5」「按 N」「按空格」),手机上没有键盘。
 * 玩家屏幕上没有任何主线指引。
 *
 * 修后:服务端经 `opts.room.mainlineOf?(userId)` 读口下发 `{t:'mainline', s:{step, stepId, done, progress}}`
 * (握手后第一帧一定有,之后只在内容变了才发;读口缺席 / 返回 null / 抛错 ⇒ 一帧都不发);
 * 客户端 `session.ts` 校验并落地(坏帧不计数、不崩、旧视图保持),`main.ts` 逐帧把 `planMainlineHud(view, { touch: coarsePointer })`
 * 交给 `ui/mainline_line.ts` 画成一行字。本套件守这条链的每一环:
 *   1-8   服务端(真 ws,读口挂在真 RoomRuntime 上):首帧 / 线格式 / 不重发 / 变了才发(六步走完) / 回执后即时推 / 三种降级 / 恢复 / 逐玩家 / 重连
 *   9-11  客户端解帧(`parseMainlineFrame`)好帧 + 脏帧全表;真会话:坏帧不计数、不崩、旧视图保持
 *   12-16 文案:键盘文案除第 2、4 步外与旧版逐字相同(第 4 步由 WS-FND-316 有意改成不点区名);触屏六步 + 收尾一一对应、互不相同、按钮名真实存在(出处逐个核对);兜底;状态机 → 线格式 → 解帧 → 文案全链
 *   17    DOM 层 `mainline_line.ts`(假 DOM):不碰 document 的构造、幂等挂载、文字没变不碰 DOM、卸载、不吃指针
 *   18-19 接线源码钉:main.ts / ws_server.ts / session.ts / 新文件的依赖方向
 *
 * ⚠️ 诚实边界:全部读数来自 node 内的真 ws + 假 DOM + 源码文本,**没有真浏览器画面**;
 *    17 号只证明 DOM 层的行为与样式串,不证明 390×844 屏上不遮挡(版面数字来自已有元素的常量,见 `mainline_line.ts` 文件头);
 *    1-8 号的读口是挂在 `RoomRuntime` 实例上的**假读口**(`mainlineOf` 的真实现归 g27ledger 车道,未联调)。
 * ⚠️ 期望值不从被测实现取:线格式字节串、六步 / 收尾文案、按钮名、字节数都是本文件里的字面量。
 *    键盘文案的字面量来自改前的 `mainline_hud.ts`(改前代码上这条判据必须是绿的,见 12 号);唯一的有意变更是第 4 步「出发」
 *    (WS-FND-316:不再点设计图世界专属的区名,两句期望值同步改成新文案;其余五步与收尾一字不动)。
 * ⚠️ 新模块(`mainline_feedback.ts` / `mainline_line.ts`)用动态 import 加载:改前代码上没有它们时,
 *    各条判据各自变红(红因可读),而不是整套件加载崩。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-311-mainline-downlink.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import {
  MAINLINE_STEP_IDS, applyEvent, createMainline, mainlineState, onBossProgress, onCraft, onEnterRegion, onGather, onKill, onPlace,
} from '../server/src/quests/mainline.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import * as hud from '../client/src/ui/mainline_hud.ts';

const feedbackMod = await import('../client/src/net/mainline_feedback.ts').then((m) => m, () => null);
const lineMod = await import('../client/src/ui/mainline_line.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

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

/* ───────────────────────── 线格式字面量(期望值,不从实现取) ───────────────────────── */

interface View { step: number; stepId: string; done: boolean; progress: number }
const V1: View = { step: 1, stepId: 'gather', done: false, progress: 0 };
const V3: View = { step: 3, stepId: 'place', done: false, progress: 2 / 6 };
const WIRE_V1 = '{"t":"mainline","s":{"step":1,"stepId":"gather","done":false,"progress":0}}';
const WIRE_DONE = '{"t":"mainline","s":{"step":6,"stepId":"boss","done":true,"progress":1}}';

/** 六步 + 收尾走完的状态机事件(取值与 WS-FND-187 一致)。 */
const EVENTS = [
  onGather(101, 1), onCraft(201), onPlace(305), onEnterRegion('meadow'), onKill('mob_boar'), onBossProgress('boss_jelly_king', 0.4),
];

/* ───────────────────────── 1-8 服务端:真 ws ───────────────────────── */

const encoder = new TextEncoder();
/** 上行文本帧 = 1 字节 tag(0x01)+ JSON。 */
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}
type TextFrame = { t?: string; s?: Record<string, unknown>; [k: string]: unknown };
interface Client { ws: WebSocket; texts: TextFrame[]; raws: string[] }
function connect(port: number, userId: string): Client {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const texts: TextFrame[] = [];
  const raws: string[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    raws.push(ev.data);
    texts.push(JSON.parse(ev.data) as TextFrame);
  }) as never);
  return { ws, texts, raws };
}
const mainlinesOf = (c: Client): TextFrame[] => c.texts.filter((f) => f.t === 'mainline');
const mainlineRawsOf = (c: Client): string[] => c.raws.filter((r) => r.startsWith('{"t":"mainline"'));

/** 起一个真 ws 服务;`mainlineOf` 读口挂在真 `RoomRuntime` 实例上(`undefined` = 读口缺席)。 */
async function rig(impl: unknown, frameMs: number, logs?: string[]) {
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 32 });
  const rt = a.runtime;
  (rt as unknown as { mainlineOf?: unknown }).mainlineOf = impl;
  const srv = await startWsServer({
    port: 0, room: rt as never, frameMs, requireToken: false,
    ...(logs === undefined ? {} : { onLog: (m: string) => { logs.push(m); } }),
  });
  const clients: Client[] = [];
  return {
    srv,
    open: (userId: string): Client => { const c = connect(srv.port, userId); clients.push(c); return c; },
    close: async (): Promise<void> => { for (const c of clients) c.ws.close(); await srv.close(); },
  };
}

await atest('FND311-1 握手后第一帧一定有(广播循环冻结 ⇒ 只可能来自握手那一推);线格式逐字节;读口多带的字段不外泄;客户端解析器认得服务端真发出的帧', async () => {
  const r = await rig(() => ({ ...V1, secret: '不许出现在线上' }), 1_000_000);
  const c = r.open('m1_a');
  try {
    ok(await until(() => mainlinesOf(c).length >= 1), '握手后收到了主线帧');
    await sleep(300);
    eq(mainlinesOf(c).length, 1, '循环冻结:300ms 后仍只有 1 帧');
    eq(mainlineRawsOf(c), [WIRE_V1], '线格式逐字节:{"t":"mainline","s":{step,stepId,done,progress}}(75 字节),读口多带的 secret 没有外泄');
    eq(new TextEncoder().encode(WIRE_V1).length, 75, '字面量自检:第 1 步新玩家一帧 75 字节');
    eq(r.srv.mainlineFramesSent(), 1, '计数 = 1(不恒为 0:「内容不变不重发」才有对照)');
    const iWelcome = c.texts.findIndex((f) => f.t === 'welcome');
    const iMain = c.texts.findIndex((f) => f.t === 'mainline');
    ok(iWelcome >= 0 && iWelcome < iMain, `主线帧在 welcome 之后(welcome ${iWelcome} < mainline ${iMain})`);
    const parsed = need(feedbackMod, 'mainline_feedback.ts').parseMainlineFrame(mainlinesOf(c)[0]);
    eq(parsed, V1, '客户端解析器认得服务端真发出的帧(服务端 ↔ 客户端的契约)');
  } finally {
    await r.close();
  }
});

await atest('FND311-2 内容未变不重发:广播门(约 5Hz)开了好几轮,计数恒为 1', async () => {
  const r = await rig(() => ({ ...V1 }), 20);
  const c = r.open('m2_a');
  try {
    ok(await until(() => mainlinesOf(c).length >= 1), '前提:首帧到了');
    ok(await until(() => r.srv.clockFramesSent() >= 4, 6000), '前提:广播门确实开了好几轮(同一个门里的钟点帧计数在涨)');
    await sleep(300);
    eq(r.srv.mainlineFramesSent(), 1, '内容没变 ⇒ 不再发(计数恒为 1)');
    eq(mainlinesOf(c).length, 1, '客户端也只收到 1 帧');
  } finally {
    await r.close();
  }
});

await atest('FND311-3 变了才发:状态机六步走完 ⇒ 七个不同视图恰好七帧,每次变化恰好一帧,帧内容逐位等于该时刻的视图;最后一帧是 done', async () => {
  let st = createMainline();
  const r = await rig(() => mainlineState(st), 20);
  const c = r.open('m3_a');
  try {
    ok(await until(() => mainlinesOf(c).length >= 1), '前提:首帧到了');
    eq(mainlinesOf(c)[0]!.s, { step: 1, stepId: 'gather', done: false, progress: 0 }, '第 0 步:第 1 步 gather');
    for (let i = 0; i < EVENTS.length; i += 1) {
      st = applyEvent(st, EVENTS[i]!);
      ok(await until(() => mainlinesOf(c).length >= i + 2, 3000), `事件 ${i + 1} 之后收到新帧`);
      await sleep(260);
      eq(mainlinesOf(c).length, i + 2, `事件 ${i + 1} 之后恰好多 1 帧(不是每个广播门都发)`);
      const v = mainlineState(st);
      eq(mainlinesOf(c)[i + 1]!.s, { step: v.step, stepId: v.stepId, done: v.done, progress: v.progress }, `事件 ${i + 1} 之后的帧 == 状态机视图`);
    }
    eq(mainlineRawsOf(c).at(-1), WIRE_DONE, '六步全通的最后一帧逐字节:step 6 / boss / done:true / progress 1');
    eq(mainlinesOf(c).map((f) => f.s!.stepId), ['gather', 'craft', 'place', 'travel', 'hunt', 'boss', 'boss'],
      '七帧的 stepId 序列(第 6 步 boss 出现两次:打 Boss 中 / 全通)');
    eq(r.srv.mainlineFramesSent(), 7, '服务端计数 = 7');
  } finally {
    await r.close();
  }
});

await atest('FND311-4 动作回执之后立刻推(广播循环冻结 ⇒ 200ms 兜底门整个测试期间不开):回执在前、主线帧在后', async () => {
  let view: View = { ...V1 };
  const r = await rig(() => view, 600_000);
  const c = r.open('m4_a');
  try {
    ok(await until(() => mainlinesOf(c).length >= 1), '前提:首帧到了');
    view = { step: 2, stepId: 'craft', done: false, progress: 1 / 6 };
    await sleep(300);
    eq(mainlinesOf(c).length, 1, '对照:视图变了、但没有动作也没有广播门 ⇒ 不会凭空多出一帧');
    sendJson(c.ws, { t: 'action', action: 'PICKUP_ITEM' });
    ok(await until(() => mainlinesOf(c).length >= 2, 3000), '动作回执之后立刻收到新视图的帧(不靠 200ms 兜底门)');
    const iReceipt = c.texts.findIndex((f) => f.t === 'actionResult');
    const iSecond = c.texts.findIndex((f, i) => f.t === 'mainline' && i > c.texts.findIndex((g) => g.t === 'mainline'));
    ok(iReceipt >= 0 && iSecond > iReceipt, `第二帧在动作回执之后(回执 ${iReceipt} < 主线帧 ${iSecond})`);
    eq(mainlinesOf(c)[1]!.s!.stepId, 'craft', '帧里是新视图');
  } finally {
    await r.close();
  }
});

await atest('FND311-5 读口缺席 / 返回 null / 一直抛错 ⇒ 一帧都不发;抛错只记日志;连接与别的下行(钟点帧)照常;异常不外泄', async () => {
  const modes: [string, unknown, boolean][] = [
    ['读口缺席', undefined, false],
    ['读口返回 null', () => null, false],
    ['读口一直抛错', () => { throw new Error('boom311'); }, true],
  ];
  for (const [mode, impl, logged] of modes) {
    const crashes: Error[] = [];
    const onCrash = (e: Error): void => { crashes.push(e); };
    process.on('uncaughtException', onCrash);
    const logs: string[] = [];
    const r = await rig(impl, 20, logs);
    const c = r.open('m5_a');
    try {
      ok(await until(() => r.srv.clockFramesSent() >= 3, 6000), `${mode}:前提:握手完成、广播门开了几轮(钟点帧照常下发 ⇒ 抛错没有冲垮同一个循环里后面的帧)`);
      await sleep(300);
      eq(r.srv.mainlineFramesSent(), 0, `${mode} ⇒ 一帧主线进度都不发`);
      eq(mainlinesOf(c).length, 0, `${mode}:客户端没收到`);
      ok(c.texts.some((f) => f.t === 'clock'), `${mode}:握手那一推里钟点帧照常到(主线读口抛错不影响握手里后面的推送)`);
      eq(c.ws.readyState, 1, `${mode}:连接还开着`);
      eq(crashes.map((e) => e.message), [], `${mode}:读口的异常被下发层兜住,没有变成未捕获异常`);
      const mine = logs.filter((l) => l.includes('mainlineOf'));
      if (logged) {
        ok(mine.length >= 1 && mine.every((l) => l.includes('boom311')), `${mode}:抛错记了日志且带原因(实得 ${mine.length} 条)`);
      } else {
        eq(mine, [], `${mode}:不是错误,不记日志(缺席 / null 是「没有这件事」)`);
      }
    } finally {
      process.off('uncaughtException', onCrash);
      await r.close();
    }
  }
});

await atest('FND311-6 抛错 → null → 恢复:失败的几次不污染指纹,恢复后第一帧照发,且只发一次', async () => {
  let phase: 'throw' | 'null' | 'ok' = 'throw';
  /* 读口在握手那一推里就抛错:若下发层不吞,异常会冒成未捕获异常、整个测试进程崩掉(改坏验证里 S03 就是这样「无汇总行」)。
     这里装上处理器,让「不吞」变成一条可读的红,而不是进程崩。 */
  const crashes: Error[] = [];
  const onCrash = (e: Error): void => { crashes.push(e); };
  process.on('uncaughtException', onCrash);
  const r = await rig(() => {
    if (phase === 'throw') throw new Error('暂时坏了');
    return phase === 'null' ? null : { ...V3 };
  }, 20);
  const c = r.open('m6_a');
  try {
    ok(await until(() => r.srv.clockFramesSent() >= 3, 6000), '前提:门开了几轮');
    eq(r.srv.mainlineFramesSent(), 0, '抛错期间 0 帧');
    phase = 'null';
    await sleep(300);
    eq(r.srv.mainlineFramesSent(), 0, 'null 期间 0 帧');
    phase = 'ok';
    ok(await until(() => mainlinesOf(c).length >= 1, 3000), '恢复后第一帧照发');
    await sleep(400);
    eq(mainlinesOf(c).length, 1, '恢复后内容不变 ⇒ 只发一次');
    eq(mainlinesOf(c)[0]!.s!.step, 3, '帧里是恢复后的视图');
    eq(crashes.map((e) => e.message), [], '抛错的那几轮被下发层兜住,没有变成未捕获异常');
  } finally {
    process.off('uncaughtException', onCrash);
    await r.close();
  }
});

await atest('FND311-7 逐玩家:读口收到的是连接自己的 userId;一个人变了不牵连另一个人(指纹按连接记)', async () => {
  const views: Record<string, View> = { m7_u1: { ...V1 }, m7_u2: { ...V3 } };
  const calls: string[] = [];
  const r = await rig((uid: string) => { calls.push(uid); return views[uid] ?? null; }, 20);
  const c1 = r.open('m7_u1');
  const c2 = r.open('m7_u2');
  try {
    ok(await until(() => mainlinesOf(c1).length >= 1 && mainlinesOf(c2).length >= 1), '两个连接各自握手各收一帧');
    eq([mainlinesOf(c1)[0]!.s!.step, mainlinesOf(c2)[0]!.s!.step], [1, 3], '各收各的视图(不串玩家)');
    eq([...new Set(calls)].sort(), ['m7_u1', 'm7_u2'], '读口只被喂了两个连接自己的 userId');
    views.m7_u1 = { step: 2, stepId: 'craft', done: false, progress: 1 / 6 };
    ok(await until(() => mainlinesOf(c1).length >= 2, 3000), 'u1 变了 ⇒ u1 收到第二帧');
    await sleep(400);
    eq([mainlinesOf(c1).length, mainlinesOf(c2).length], [2, 1], 'u2 的内容没变 ⇒ 不重发(u1 的变化不牵连 u2)');
  } finally {
    await r.close();
  }
});

await atest('FND311-8 重连:同一玩家的新连接指纹从空串起 ⇒ 内容没变也照发首帧', async () => {
  const r = await rig(() => ({ ...V1 }), 1_000_000);
  const first = r.open('m8_a');
  try {
    ok(await until(() => mainlinesOf(first).length >= 1), '前提:第一个连接收到首帧');
    first.ws.close();
    await sleep(250);
    const second = r.open('m8_a');
    ok(await until(() => mainlinesOf(second).length >= 1, 3000), '重连的新连接再收到一帧首帧');
    eq(mainlineRawsOf(second), [WIRE_V1], '新连接的首帧内容 == 同一份视图');
    eq(r.srv.mainlineFramesSent(), 2, '服务端累计 2 帧(每个连接各自的首帧)');
  } finally {
    await r.close();
  }
});

/* ───────────────────────── 9-11 客户端解帧 + 真会话 ───────────────────────── */

test('FND311-9 解帧 parseMainlineFrame:好帧逐字段解出;多余字段不外泄;返回新对象;未知步号 / 步骤 id 照收(HUD 自己兜底)', () => {
  const parse = need(feedbackMod, 'mainline_feedback.ts').parseMainlineFrame;
  eq(parse({ t: 'mainline', s: { step: 1, stepId: 'gather', done: false, progress: 0 } }), V1, '第 1 步');
  eq(parse({ t: 'mainline', s: { step: 6, stepId: 'boss', done: true, progress: 1 } }), { step: 6, stepId: 'boss', done: true, progress: 1 }, '全通');
  const input = { t: 'mainline', s: { step: 2, stepId: 'craft', done: false, progress: 1 / 6, extra: 'x', nested: { a: 1 } } };
  const out = parse(input)!;
  eq(Object.keys(out).sort(), ['done', 'progress', 'step', 'stepId'], '多余字段不进视图');
  ok(out !== (input.s as unknown), '返回新对象:调用方怎么改都碰不到原帧');
  eq(parse({ t: 'mainline', s: { step: 7, stepId: 'rest', done: false, progress: 0.5 } }),
    { step: 7, stepId: 'rest', done: false, progress: 0.5 },
    '服务端将来加第 7 步:不当坏帧(`mainline_hud.ts` 的设计是「加步不让客户端当场失效」,文案按 stepId / step 兜底)');
});

test('FND311-10 解帧脏帧全表:每一种都整帧作废(null),不抛', () => {
  const parse = need(feedbackMod, 'mainline_feedback.ts').parseMainlineFrame;
  const good = { step: 2, stepId: 'craft', done: false, progress: 0.2 };
  const mk = (patch: Record<string, unknown>): unknown => ({ t: 'mainline', s: { ...good, ...patch } });
  const without = (k: string): unknown => { const s: Record<string, unknown> = { ...good }; delete s[k]; return { t: 'mainline', s }; };
  const dirty: [string, unknown][] = [
    ['raw 是 null', null], ['raw 是字符串', 'mainline'], ['raw 是数字', 7], ['raw 是数组', [{ t: 'mainline' }]],
    ['t 不对', { t: 'npcQuests', s: good }], ['缺 t', { s: good }], ['缺 s', { t: 'mainline' }],
    ['s 是 null', { t: 'mainline', s: null }], ['s 是数组', { t: 'mainline', s: [1, 'gather', false, 0] }], ['s 是字符串', { t: 'mainline', s: 'x' }],
    ['缺 step', without('step')], ['缺 stepId', without('stepId')], ['缺 done', without('done')], ['缺 progress', without('progress')],
    ['step 是小数 1.5', mk({ step: 1.5 })], ['step 是字符串 "1"', mk({ step: '1' })], ['step 是 0', mk({ step: 0 })], ['step 是负数', mk({ step: -1 })],
    ['step 是 NaN', mk({ step: Number.NaN })], ['step 是 Infinity', mk({ step: Number.POSITIVE_INFINITY })],
    ['stepId 是空串', mk({ stepId: '' })], ['stepId 是数字', mk({ stepId: 2 })], ['stepId 是 null', mk({ stepId: null })],
    ['done 是字符串 "true"', mk({ done: 'true' })], ['done 是数字 1', mk({ done: 1 })], ['done 是 null', mk({ done: null })],
    ['progress 是负数', mk({ progress: -0.1 })], ['progress 超过 1', mk({ progress: 1.01 })], ['progress 是 NaN', mk({ progress: Number.NaN })],
    ['progress 是 Infinity', mk({ progress: Number.POSITIVE_INFINITY })], ['progress 是字符串 "0.5"', mk({ progress: '0.5' })], ['progress 是 null', mk({ progress: null })],
  ];
  for (const [what, raw] of dirty) eq(parse(raw), null, `脏帧「${what}」⇒ null`);
  eq(parse(mk({ progress: 0 }))?.progress, 0, '边界:progress = 0 合法');
  eq(parse(mk({ progress: 1 }))?.progress, 1, '边界:progress = 1 合法');
  eq(parse(mk({ step: 1 }))?.step, 1, '边界:step = 1 合法');
});

/** 起一个握手完成的会话(假 socket,与 WS-FND-284 同一手法);返回「往里灌一帧下行文本」的函数。 */
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}
function liveSession(events: { onMainline?: (v: never) => void; onDrop?: (r: string) => void }) {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock = {
    binaryType: 'blob',
    readyState: 1,
    send(): void { /* 上行这里不测 */ },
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
  const s = createSession({
    url: 'ws://fnd311/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...(events as object) },
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(encoder.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r311', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd311' });
  return { s, send };
}

test('FND311-11 真会话:好帧 ⇒ onMainline 带视图并计数;坏帧不计数、留痕、不进回调、不把连接判死、旧视图保持原样;好帧清掉上次的错', () => {
  const seen: unknown[] = [];
  const drops: string[] = [];
  let current: unknown = null;
  const { s, send } = liveSession({
    onMainline: ((v: unknown) => { seen.push(v); current = v; }) as never,
    onDrop: (r) => drops.push(r),
  });
  const sess = s as unknown as { mainlineFrames?: number; lastMainlineError?: string | null; state: string };
  eq(sess.state, 'live', '握手完成 ⇒ live');
  eq([sess.mainlineFrames, sess.lastMainlineError], [0, null], '前提:还没收到过这条帧(读数存在且为 0 / null)');

  send({ t: 'mainline', s: { step: 2, stepId: 'craft', done: false, progress: 1 / 6, extra: 1 } });
  eq(seen.length, 1, '好帧 ⇒ onMainline 一次');
  eq(seen[0], { step: 2, stepId: 'craft', done: false, progress: 1 / 6 }, '回调拿到的是校验后的视图(多余字段已剔)');
  eq(sess.mainlineFrames, 1, '计数 = 1');
  const kept = current;

  const bad: [string, unknown][] = [
    ['缺字段', { t: 'mainline', s: { step: 3, stepId: 'place', done: false } }],
    ['step 非整数', { t: 'mainline', s: { step: 2.5, stepId: 'craft', done: false, progress: 0.3 } }],
    ['done 非布尔', { t: 'mainline', s: { step: 3, stepId: 'place', done: 'false', progress: 0.3 } }],
    ['progress 越界', { t: 'mainline', s: { step: 3, stepId: 'place', done: false, progress: 7 } }],
    ['缺 s', { t: 'mainline' }],
  ];
  for (let i = 0; i < bad.length; i += 1) {
    send(bad[i]![1]);
    eq(seen.length, 1, `坏帧「${bad[i]![0]}」不进 onMainline`);
    eq(sess.mainlineFrames, 1, `坏帧「${bad[i]![0]}」不计入已落地帧数`);
    eq(drops.length, i + 1, `坏帧「${bad[i]![0]}」走 onDrop 留痕`);
  }
  ok(current === kept, '旧视图保持原样(同一个对象:坏帧没有冲掉它)');
  ok(sess.lastMainlineError !== null, 'lastMainlineError 记下原因(可拉的证据)');
  /* 不用 includes('主线'):`lastMainlineError` 的正文自带「主线」二字,includes 对「前缀被改成泛泛的『帧解码失败』」不敏感(改坏验证 E09 存活过)。 */
  ok(drops.every((d) => d.startsWith('主线进度帧解码失败:')), `onDrop 的原因以「主线进度帧解码失败:」开头(实得:${drops[0]})`);
  eq(sess.state, 'live', '坏帧不许把连接判死');

  send({ t: 'mainline', s: { step: 3, stepId: 'place', done: false, progress: 2 / 6 } });
  eq(seen.length, 2, '坏帧之后好帧照常');
  eq(sess.mainlineFrames, 2, '计数 = 2');
  eq(sess.lastMainlineError, null, '好帧清掉上一次的错误');
});

/* ───────────────────────── 12-16 文案 ───────────────────────── */

const KEYBOARD_TEXT = [
  '□ 主线 1/6 采集:对着面前的树 / 矿脉 / 灌木按 5(采集),拿到 1 份自然材料',
  /* 第 2 步在 99a27c9(12-20)改为指向实际配方入口;服务端造石刃斧不查工作台(craft.ts 只拦 505),故不再写站位要求。 */
  '□ 主线 2/6 合成:背包同步后，点「制作配方」，做一件材料齐备的工具。暖松石刃斧需要暖松原木×2、云母圆石×2。',
  '□ 主线 3/6 建造:选中背包里的一块,朝面前那格按 Q(放置),放下 1 个方块或家具',
  '□ 主线 4/6 出发:走出出生的营地 / 镇子,踏进另一个区域',
  '□ 主线 5/6 狩猎:出镇靠近果冻怪或野猪(都算)按空格攻击,击杀 1 只野生动物(能驯养的可以放它一马)',
  '□ 主线 6/6 变强:镇右下采甜莓20、蜂蜜5、小麦10磨面,做布丁选中,镇右祭坛按 T 召唤,按住空格打到半血',
];
const KEYBOARD_DONE = '✓ 主线六步全通:采 → 造 → 建 → 打 → 打疼 Boss 都做到了,接下来去炼金台试试 AI 万物炼金';

const TOUCH_TEXT = [
  '□ 主线 1/6 采集:走到树 / 矿脉 / 灌木前,点右侧「采集」钮,拿到 1 份自然材料',
  '□ 主线 2/6 合成:点右侧「合成」钮,在面板里点一件工具来造,例:暖松石刃斧',
  '□ 主线 3/6 建造:点底部快捷栏选中一块,再点右侧「放置」钮,放在面前那格',
  '□ 主线 4/6 出发:按住屏幕拖出摇杆走路,走出出生的营地 / 镇子,进入另一个区域',
  '□ 主线 5/6 狩猎:出镇走近果冻怪或野猪(都算),点右上角「攻」钮,击杀 1 只野生动物',
  '□ 主线 6/6 变强:镇右下采甜莓20、蜂蜜5、小麦10磨面,做布丁,镇右祭坛点提示卡召唤,点「攻」打到半血',
];
const TOUCH_DONE = '✓ 主线六步全通:采造建打都做到了,接下来点右侧「炼」钮试试 AI 万物炼金';
/** 每步文案里应出现的按钮名(`null` = 该步没有文字按钮,说的是摇杆)。 */
const TOUCH_BUTTONS: (string | null)[] = ['采集', '合成', '放置', null, '攻', '攻'];
const STEP_IDS = ['gather', 'craft', 'place', 'travel', 'hunt', 'boss'];
const viewOf = (i: number, done = false): hud.MainlineHudView => ({ step: i + 1, stepId: STEP_IDS[i]!, done, progress: i / 6 });

test('FND311-12 键盘文案除第 2、4 步外与旧版逐字相同:不传第二参 / touch:false / 空选项,六步与收尾都与改前一字不差(第 4 步是 WS-FND-316 有意改的,不点区名)', () => {
  for (let i = 0; i < 6; i += 1) {
    const v = viewOf(i);
    eq(hud.planMainlineHud(v).text, KEYBOARD_TEXT[i]!, `第 ${i + 1} 步:不传第二参 ⇒ 键盘文案(改前字面量)`);
    eq(hud.planMainlineHud(v, { touch: false }).text, KEYBOARD_TEXT[i]!, `第 ${i + 1} 步:touch:false`);
    eq(hud.planMainlineHud(v, {}).text, KEYBOARD_TEXT[i]!, `第 ${i + 1} 步:空选项`);
    eq(hud.planMainlineHud(v).done, false, `第 ${i + 1} 步 done = false`);
  }
  eq(hud.planMainlineHud(viewOf(5, true)).text, KEYBOARD_DONE, '收尾文案(改前字面量)');
  eq(hud.planMainlineHud(viewOf(5, true), { touch: false }).text, KEYBOARD_DONE, '收尾文案:touch:false');
  eq(hud.planMainlineHud(viewOf(5, true)).done, true, '收尾 done = true');
});

test('FND311-13 触屏文案:六步 + 收尾逐句对应(字面量),互不相同、都不同于键盘文案、不含键名、按钮名与该步一致、长度有上界', () => {
  const touch = (v: hud.MainlineHudView): hud.MainlineHudPlan => hud.planMainlineHud(v, { touch: true });
  const texts: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const p = touch(viewOf(i));
    eq(p.text, TOUCH_TEXT[i]!, `第 ${i + 1} 步触屏文案(字面量)`);
    eq(p.done, false, `第 ${i + 1} 步 done = false`);
    texts.push(p.text);
    ok(p.text !== KEYBOARD_TEXT[i], `第 ${i + 1} 步触屏文案不等于键盘文案`);
    ok(!/按 [0-9A-Za-z]|空格|键/.test(p.text), `第 ${i + 1} 步触屏文案不含键名(手机没有键盘):${p.text}`);
    const names = [...p.text.matchAll(/「([^」]+)」/g)].map((m) => m[1]!);
    eq(names, TOUCH_BUTTONS[i] === null ? [] : [TOUCH_BUTTONS[i]!], `第 ${i + 1} 步提到的按钮名`);
    ok(p.text.length <= 60, `第 ${i + 1} 步长度 ${p.text.length} ≤ 60(版面按「最多三行」封顶,见 mainline_line.ts)`);
  }
  const done = touch(viewOf(5, true));
  eq(done.text, TOUCH_DONE, '触屏收尾文案(字面量)');
  eq(done.done, true, '收尾 done = true');
  ok(done.text !== KEYBOARD_DONE, '触屏收尾不等于键盘收尾');
  ok(!/炼金台/.test(done.text) && /「炼」/.test(done.text), '触屏收尾指向「炼」钮,不指向手机上没有的「炼金台」');
  texts.push(done.text);
  eq(new Set(texts).size, 7, '七句触屏文案两两不同');
  eq(hud.MAINLINE_HUD_TOUCH_ROWS.map((r) => [r.stepId, r.order]), hud.MAINLINE_HUD_ROWS.map((r) => [r.stepId, r.order]),
    '触屏表与键盘表的 stepId / order 逐行对应');
  eq(hud.MAINLINE_HUD_TOUCH_ROWS.map((r) => r.stepId), [...MAINLINE_STEP_IDS], '触屏表的步骤 id 序列 == 服务端 MAINLINE_STEP_IDS');
  eq(hud.MAINLINE_HUD_TOUCH_DONE_TEXT, TOUCH_DONE.slice(2), '导出的触屏收尾常量与句首标记之后的文字一致');
});

test('FND311-14 触屏文案里的每个按钮名都是屏幕上真实存在的标签:逐个去源文件里核对出处(改名 / 删钮 ⇒ 红)', () => {
  const allNames = new Set<string>();
  for (const t of [...TOUCH_TEXT, TOUCH_DONE]) for (const m of t.matchAll(/「([^」]+)」/g)) allNames.add(m[1]!);
  eq([...allNames].sort(), ['合成', '攻', '放置', '炼', '采集'], '触屏文案一共引用这五个按钮名,不多不少');
  /* 出处:按钮名 → 源文件里创建它的那一行(正则);文案表自己的注释里也列了同一批出处。 */
  const where: Record<string, [string, RegExp]> = {
    采集: ['client/src/ui/game_hud.ts', /\{ key: 'e', text: '采集', bottom: \d+ \}/],
    合成: ['client/src/ui/touch_actions.ts', /mk\(btnCss\(\d+, \d+\), layer, '合成'\)/],
    放置: ['client/src/ui/touch_actions.ts', /mk\(btnCss\(\d+, \d+\), layer, '放置'\)/],
    攻: ['client/src/ui/touch_bar.ts', /\{ id: 'attack', label: '攻'/],
    炼: ['client/src/ui/alchemy_panel.ts', /el\(S_ENTRY, '炼'\)/],
  };
  for (const name of allNames) {
    const [file, re] = where[name]!;
    ok(re.test(strip(src(file))), `按钮「${name}」在 ${file} 里真实存在`);
  }
  /* 圆钮列在屏幕右侧、「攻」在右上角:文案里的方位词要与源码的锚点一致。 */
  ok(/right:12px;bottom:\$\{d\.bottom\}px/.test(src('client/src/ui/game_hud.ts')), '「采集」钮锚在右侧(right:12px)');
  ok(/const btnCss = [\s\S]{0,400}?right:/.test(src('client/src/ui/touch_actions.ts')) || /function btnCss[\s\S]{0,400}?right:/.test(src('client/src/ui/touch_actions.ts')),
    '「合成」「放置」钮锚在右侧(btnCss 用 right)');
  ok(/x: viewportW - barW - TOUCH_BAR_MARGIN_PX,\s*y: TOUCH_BAR_MARGIN_PX/.test(src('client/src/ui/touch_bar.ts')), '「攻」所在按钮条锚在右上角');
  ok(/right:calc\(12px \+ env\(safe-area-inset-right,0px\)\)/.test(src('client/src/ui/alchemy_panel.ts')), '「炼」入口钮锚在右侧');
});

test('FND311-15 触屏兜底:stepId 优先于步号;未知 stepId 按步号;越界 / null / undefined ⇒ 第 1 步触屏文案;done 照实判;不抛', () => {
  const t = (v: unknown): hud.MainlineHudPlan => hud.planMainlineHud(v as hud.MainlineHudView, { touch: true });
  eq(t({ step: 1, stepId: 'boss', done: false, progress: 0 }).text, TOUCH_TEXT[5]!, 'stepId 与步号冲突 ⇒ 以 stepId 为准');
  eq(t({ step: 4, stepId: 'nope', done: false, progress: 0.5 }).text, TOUCH_TEXT[3]!, '未知 stepId ⇒ 按步号');
  eq(t({ step: 99, stepId: 'nope', done: false, progress: 0 }).text, TOUCH_TEXT[0]!, '越界步号 + 未知 stepId ⇒ 第 1 步(不夹到 6,不谎报)');
  eq(t(null).text, TOUCH_TEXT[0]!, 'null ⇒ 第 1 步');
  eq(t(undefined).text, TOUCH_TEXT[0]!, 'undefined ⇒ 第 1 步');
  eq(t({ step: 2.5, stepId: 7, done: 'yes' }).text, TOUCH_TEXT[0]!, '脏字段 ⇒ 第 1 步,done 非 true 不算全通');
  eq(t({ step: 99, stepId: 'nope', done: true, progress: 1 }), { text: TOUCH_DONE, done: true }, 'done:true 即使步号越界也走触屏收尾');
});

test('FND311-16 全链:状态机视图 → 服务端线格式 JSON → 客户端解帧 → 触屏文案;七个状态七句不同,且与「步骤 id 对应的文案」一致', () => {
  const parse = need(feedbackMod, 'mainline_feedback.ts').parseMainlineFrame;
  let st = createMainline();
  const seen: string[] = [];
  for (let completed = 0; completed <= 6; completed += 1) {
    const v = mainlineState(st);
    /* 与 `ws_server.ts#pushMainline` 同一个拷法:只拷四个字段进线上帧。 */
    const wire = JSON.parse(JSON.stringify({ t: 'mainline', s: { step: v.step, stepId: v.stepId, done: v.done, progress: v.progress } }));
    const w = parse(wire);
    ok(w !== null, `第 ${completed} 个状态的线上帧能解出`);
    const p = hud.planMainlineHud(w!, { touch: true });
    seen.push(p.text);
    eq(p.done, completed === 6, `completed=${completed} 时 done`);
    if (completed < 6) eq(p.text, TOUCH_TEXT[completed]!, `completed=${completed} ⇒ 第 ${completed + 1} 步触屏文案`);
    else eq(p.text, TOUCH_DONE, '六步全通 ⇒ 触屏收尾');
    if (completed < 6) st = applyEvent(st, EVENTS[completed]!);
  }
  eq(new Set(seen).size, 7, '七个状态七句不同');
});

/* ───────────────────────── 17 DOM 层 ───────────────────────── */

class FEl {
  id = '';
  style: Record<string, string> = {};
  children: FEl[] = [];
  parentNode: FEl | null = null;
  attrs: Record<string, string> = {};
  textWrites = 0;
  private txt = '';
  get textContent(): string { return this.txt; }
  set textContent(v: string) { this.txt = v; this.textWrites += 1; }
  appendChild(c: FEl): FEl { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c: FEl): FEl { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
}
function withDoc<T>(fn: () => T): T {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FEl() };
  try { return fn(); } finally { g.document = saved; }
}

test('FND311-17 DOM 层 createMainlineLine(假 DOM):构造不碰 document;幂等挂载;初始隐藏;null 隐藏;文字没变不碰 DOM;完成态换边框色;卸载干净;整层不吃指针且层级低于 HUD', () => {
  const { createMainlineLine } = need(lineMod, 'mainline_line.ts');
  eq(typeof (globalThis as unknown as { document?: unknown }).document, 'undefined', '前提:node 里没有 document');
  const line0 = createMainlineLine();
  line0.update(null);
  line0.dispose();
  /* ↑ 构造 / 未挂载时 update / dispose 都不碰 document、不抛 */
  withDoc(() => {
    const root = new FEl();
    const line = createMainlineLine();
    line.mount(root as unknown as HTMLElement);
    line.mount(root as unknown as HTMLElement);
    eq(root.children.length, 1, '重复 mount 不重复建 DOM');
    const layer = root.children[0]!;
    const card = layer.children[0]!;
    eq([layer.id, card.id], ['mainline_layer', 'mainline_line'], '元素 id');
    eq([card.attrs.role, card.attrs['aria-label']], ['status', '主线指引'], '读屏语义');
    const layerCss = layer.style.cssText!;
    const cardCss = card.style.cssText!;
    ok(/pointer-events:none/.test(layerCss) && /pointer-events:none/.test(cardCss), '整层与卡片都不吃指针(摇杆 / 按钮条 / 圆钮列的命中判定不受影响)');
    ok(/display:none/.test(cardCss), '挂载后默认隐藏(没有数据不画「第 1 步」)');
    const z = Number(/z-index:(\d+)/.exec(layerCss)![1]);
    const hudZ = Number(/const S_ROOT = 'position:fixed;inset:0;pointer-events:none;z-index:(\d+);'/.exec(src('client/src/ui/game_hud.ts'))![1]);
    ok(z < hudZ, `层级 ${z} < 玩家 HUD 根 ${hudZ}(面板打开时盖住它,不是它盖住面板)`);
    const topPx = Number(/top:calc\((\d+)px/.exec(cardCss)![1]);
    const craftTop = Number(/#touch_craft_panel \{\s*top: calc\((\d+)px/.exec(src('client/index.html'))![1]);
    eq(topPx, craftTop, '顶边与窄屏合成面板顶边同一个数(都让到血条卡 62..136 之下)');
    ok(topPx >= 62 + 74, `顶边 ${topPx} ≥ 窄屏血条卡底边 136(index.html top:62 + 实测卡高 74)`);

    line.update(null);
    ok(card.style.display === undefined, 'update(null) 在没画过时不碰 DOM');
    const todo = { text: TOUCH_TEXT[0]!, done: false };
    line.update(todo);
    eq([card.textContent, card.style.display, card.style.borderColor, card.textWrites], [todo.text, 'block', '#f6d9a8', 1], '画一行:文字 / 显示 / 待办边框色');
    line.update({ ...todo });
    eq(card.textWrites, 1, '文字与完成态都没变 ⇒ 不碰 DOM(每帧调用的成本)');
    line.update({ text: TOUCH_TEXT[1]!, done: false });
    eq([card.textContent, card.textWrites], [TOUCH_TEXT[1]!, 2], '文字变了 ⇒ 重画');
    line.update({ text: TOUCH_DONE, done: true });
    eq([card.textContent, card.style.borderColor], [TOUCH_DONE, '#a8e6a1'], '全通 ⇒ 换边框色');
    line.update(null);
    eq(card.style.display, 'none', 'update(null) ⇒ 隐藏');
    line.update({ text: TOUCH_DONE, done: true });
    eq([card.style.display, card.textWrites], ['block', 4], '隐藏后再来同一行 ⇒ 重新显示(隐藏会清掉「上次画的」)');

    line.dispose();
    eq(root.children.length, 0, 'dispose ⇒ 层从容器摘掉');
    line.update(todo);
    line.dispose();
    line.mount(root as unknown as HTMLElement);
    eq(root.children.length, 1, 'dispose 之后可以再 mount');
  });
});

/* ───────────────────────── 18-19 接线源码钉 ───────────────────────── */

const bodyOf = (code: string, head: string): string => {
  const i = code.indexOf(head);
  if (i < 0) return '';
  const j = code.indexOf('\n  }\n', i);
  return code.slice(i, j < 0 ? i + 600 : j);
};

test('FND311-18 main.ts 接线:收帧 → 存;逐帧画(在 alchemyPanel.update 之后、a11y 之前);挂载在 setNpcQuestOfferSource 之后、296 / 305 与 307 两个摘取段之外;卸载在 bountyPanel.dispose 之后;不进 pointerConsumedByUi;onOpened 仍恰好 2 处', () => {
  const main = strip(src('client/src/main.ts'));
  ok(main.includes("import { planMainlineHud } from './ui/mainline_hud.ts';"), 'import planMainlineHud(带 .ts)');
  ok(main.includes("import { createMainlineLine } from './ui/mainline_line.ts';"), 'import createMainlineLine(带 .ts)');
  ok(main.includes("import type { MainlineWire } from './net/mainline_feedback.ts';"), 'import 类型 MainlineWire(带 .ts)');
  ok(main.includes('let mainlineView: MainlineWire | null = null;'), '视图状态起手是 null(帧未到 ⇒ 不画)');
  eq(count(main, 'onMainline: (view) => { mainlineView = view; },'), 1, '回调把帧存进状态(恰好一处)');
  eq(count(main, 'const mainlineLine = createMainlineLine();'), 1, '恰好创建一次');
  eq(count(main, 'mainlineLine.mount(root);'), 1, '恰好挂载一次');
  const upd = 'mainlineLine.update(mainlineView === null ? null : planMainlineHud(mainlineView, { touch: coarsePointer }));';
  eq(count(main, upd), 1, '逐帧更新恰好一处:null ⇒ 隐藏;触屏设备用触屏文案(与 toastActionOf 同一个 coarsePointer 判据)');
  const iAlch = main.indexOf('alchemyPanel.update();');
  const iUpd = main.indexOf(upd);
  const iA11y = main.indexOf('a11y.update({');
  ok(iAlch >= 0 && iUpd > iAlch && iA11y > iUpd, `更新位置:alchemyPanel.update(${iAlch}) < mainlineLine.update(${iUpd}) < a11y.update(${iA11y})`);
  ok(/gameHud\.update\(\{[\s\S]*?\}, nowMs\(\)\);\s*touchActions\.update\(\);\s*alchemyPanel\.update\(\);[\s\S]*?mainlineLine\.update\(/.test(main),
    '更新写在每帧 gameHud.update 那一段里(不是只在某个回调里)');
  ok(/handle\.setNpcQuestOfferSource\(\(n\) => staticQuestOffer\(npcQuestProgress, n, \(id\) => haveDetail\[String\(id\)\] \?\? 0\)\);\s*const mainlineLine = createMainlineLine\(\);\s*mainlineLine\.mount\(root\);/.test(main),
    '挂载紧跟在 setNpcQuestOfferSource 之后(两个被摘取的段之外)');
  const seg = main.slice(main.indexOf('const alchemyPanel = createAlchemyPanel({'), main.indexOf('if (coarsePointer) bountyPanel.mount(root);'));
  ok(seg.length > 500 && !/mainline/i.test(seg), `296 / 305 摘取的那一段(${seg.length} 字符)里没有主线接线`);
  /* 307 摘的是另一段:`const touchActions = createTouchActions({` → `handle.setBountyFactsSource(`。第一版把挂载放在这一段里,307 从 11/11 掉到 3/11(`createMainlineLine is not defined`)。 */
  const seg307 = main.slice(main.indexOf('const touchActions = createTouchActions({'), main.indexOf('handle.setBountyFactsSource('));
  ok(seg307.length > 500 && !/mainline/i.test(seg307), `307 摘取的那一段(${seg307.length} 字符)里没有主线接线`);
  ok(/bountyPanel\.dispose\(\);\s*mainlineLine\.dispose\(\);\s*detachGestures\(\);/.test(main), '卸载链:bountyPanel.dispose → mainlineLine.dispose → detachGestures');
  ok(/alchemyPanel\.dispose\(\);\s*bountyPanel\.dispose\(\);/.test(main), '271 钉着的 alchemyPanel.dispose();bountyPanel.dispose(); 相邻关系未破');
  ok(!/mainlineLine/.test(bodyOf(main, 'function pointerConsumedByUi(')), '不进 pointerConsumedByUi(这一层不吃任何触点)');
  eq(count(main, 'onOpened:'), 2, 'onOpened: 仍恰好 2 处(296 / 305 钉着)');
  ok(!/from '\.\.\/server|from '\.\/server|server\/src/.test(main), 'main.ts 不 import 服务端');
});

test('FND311-19 ws_server / session / 新文件 源码钉:推送恰好三处且都紧跟 pushNpcQuests;首帧指纹起手为空串;指纹比对在;读口可选且不 import quests;线上只拷四个字段;新文件的依赖方向', () => {
  const server = strip(src('server/src/net/ws_server.ts'));
  eq(count(server, 'pushMainline(c);'), 3, '推送恰好三处调用(握手 / 动作回执后 / 200ms 门)');
  eq([...server.matchAll(/pushNpcQuests\(c\);\s*pushMainline\(c\);/g)].length, 3, '三处都紧跟在 pushNpcQuests(c); 之后(284 / 297 钉着的顺序不动)');
  ok(/mainlineSig: '', npcQuestsSig: '', npcSeen: null,/.test(server), '连接上的指纹起手是空串(首帧必发),且 284 钉着的 npcQuestsSig / npcSeen 连续写法未破');
  ok(/mainlineOf\?\(userId: string\):/.test(server), 'WsRoomLike 里读口是可选的');
  ok(/if \(sig === c\.mainlineSig\) return false;/.test(server), '指纹比对在(内容不变不重发)');
  ok(/if \(view === null\) return false;/.test(server), 'null ⇒ 不发');
  ok(/const s = \{ step: view\.step, stepId: view\.stepId, done: view\.done, progress: view\.progress \};/.test(server), '线上帧只拷四个字段');
  ok(server.includes("sendJson(c, { t: 'mainline', s });"), '帧形状 {t:\'mainline\', s}');
  ok(/log\('action', `mainlineOf 抛错/.test(server), '读口抛错只记日志');
  ok(!/from '[^']*quests\//.test(server) && !/import\([^)]*quests\//.test(server), 'ws_server 不 import quests/(net/ 不为只读视图新增对 quests/ 的边)');

  const session = strip(src('client/src/net/session.ts'));
  ok(/w\.t === 'mainline'\) \{\s*applyMainlineFrame\(w\);/.test(session), '客户端按 t === \'mainline\' 分发');
  ok(session.includes('onMainline?: (view: MainlineWire) => void;'), '事件表声明了 onMainline');
  ok(/get mainlineFrames\(\) \{ return mainlineFrames; \}/.test(session) && /get lastMainlineError\(\) \{ return lastMainlineError; \}/.test(session), '两个读数的 getter 在');
  ok(/if \(view === null\) \{[\s\S]*?return;\s*\}\s*lastMainlineError = null;\s*mainlineFrames \+= 1;\s*opts\.events\.onMainline\?\.\(view\);/.test(session),
    '好帧 ⇒ 清错 + 计数 + onMainline;坏帧在计数之前 return');
  ok(session.includes("import { parseMainlineFrame, type MainlineWire } from './mainline_feedback.ts';"), 'session 从同目录 net/ 取解帧(带 .ts)');
  eq(count(session, "t: 'mainline'"), 1, '客户端只在一处声明这条帧的判别式');
  ok(/f\.t !== 'mainline'/.test(strip(src('client/src/net/mainline_feedback.ts'))), '解帧器认的 t 与服务端同名');

  const feedback = strip(src('client/src/net/mainline_feedback.ts'));
  eq([...feedback.matchAll(/^\s*import\s/gm)].length, 0, 'mainline_feedback.ts 不 import 任何文件(与 notice_feedback.ts 同一纪律)');
  const line = strip(src('client/src/ui/mainline_line.ts'));
  eq([...line.matchAll(/^\s*import\s[^;]*;/gm)].map((m) => m[0].trim()), ["import type { MainlineHudPlan } from './mainline_hud.ts';"],
    'mainline_line.ts 只 import 同目录的一个类型(ui/ 没有新增跨目录边)');
  eq([...strip(src('client/src/ui/mainline_hud.ts')).matchAll(/^\s*import\s/gm)].length, 0, 'mainline_hud.ts 仍零 import(纯函数)');
});

report('WS-FND-311');

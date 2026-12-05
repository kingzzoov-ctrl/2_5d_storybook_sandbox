/**
 * WS-FND-397 · 客户端真会话收 `{t:'npcStory'}` 帧(L6 / G48):分发、回调、坏帧留痕、旧回调不受牵连。
 *
 * 缺口:`session.ts` 的文本帧分发是一条 `else if (w.t === …)` 链,链尾 `else` 把未知 `t` 只交给 `onDrop`(「收到未知文本报文」)。
 * 新帧若不在链里加分支,新服务端发来的故事标记会被当成未知报文丢掉,16 位新居民头顶永远没有标记(G48)。
 * 方案:另开一个独立回调 `onNpcStory`(`onNpcQuests` 的签名 / 分支 / 计数一个字符不动:284:575-578 钉着),
 * 好帧 ⇒ 计数 + `onNpcStory(progress)`;坏帧 ⇒ `lastNpcStoryError` + `onDrop`,不抛、不动旧进度、不把连接判死。
 *
 * 守的事(假 socket,与 WS-FND-228 / 284 同一手法,走真 `createSession`):
 *   1  好帧 ⇒ onNpcStory 带整表(空表也递);计数递增;好帧清掉上一次的错
 *   2  坏帧 ⇒ 不进回调、不计数、`lastNpcStoryError` 留痕、`onDrop` 点名「故事」、连接仍 live;坏帧之后好帧照常
 *   3  `onNpcQuests` 仍只收一个参数,且 npcQuests 帧不触发 onNpcStory(两条帧互不牵连)
 *   4  npcStory 帧不触发 onNpcQuests,也不改 `npcQuestsFrames` 计数
 *   5  未知 `t` 仍只走 onDrop(「收到未知文本报文」),不被新分支吞,也不动 npcStory 计数
 *   6  没挂 onNpcStory 的会话(旧调用方)收到好帧不抛、计数照常
 *
 * ⚠️ 基线树上本套件的红是**行为红**:`SessionHandle` 没有 npcStory 读数、分发链里没有新分支 ⇒ 帧落进 onDrop(未知文本报文)。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-397-session-story-frame.test.ts
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';

const encoder = new TextEncoder();
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

interface StoryShape { readonly accept: ReadonlySet<string>; readonly due: ReadonlySet<string>; readonly need: ReadonlyMap<string, readonly [number, number]> }
interface Reading {
  readonly stories: { a: string[]; d: string[]; n: [string, readonly [number, number]][] }[];
  readonly quests: { argc: number; entries: [string, number][] }[];
  readonly drops: string[];
}

/** 起一个握手完成的会话(假 socket);`events` 里的回调由调用方自选(缺席 = 旧调用方)。 */
function liveSession(opts: { story?: boolean; quests?: boolean } = {}) {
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
  const seen: Reading = { stories: [], quests: [], drops: [] };
  const events: Record<string, unknown> = {
    onFrame: () => { /* 实体快照不在这里测 */ },
    onDrop: (r: string) => { seen.drops.push(r); },
  };
  if (opts.story !== false) {
    events.onNpcStory = (p: StoryShape): void => { seen.stories.push({ a: [...p.accept], d: [...p.due], n: [...p.need.entries()] }); };
  }
  if (opts.quests !== false) {
    events.onNpcQuests = (...a: unknown[]): void => { seen.quests.push({ argc: a.length, entries: [...(a[0] as ReadonlyMap<string, number>).entries()] }); };
  }
  const s = createSession({
    url: 'ws://fnd397/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: events as never,
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(encoder.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r397', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd397' });
  return { s, send, seen };
}

/** SessionHandle 上的两个读数(接口缺席时是 undefined,让断言变红而不是抛)。 */
const readings = (s: unknown): { frames: unknown; error: unknown } =>
  ({ frames: (s as { npcStoryFrames?: unknown }).npcStoryFrames, error: (s as { lastNpcStoryError?: unknown }).lastNpcStoryError });

test('FND397-1 好帧 ⇒ onNpcStory 带整表(空表也递);计数递增;好帧清掉上一次的错', () => {
  const { s, send, seen } = liveSession();
  eq(s.state, 'live', '握手完成 ⇒ live');
  eq(readings(s), { frames: 0, error: null }, '前提:还没收到过这条帧');
  send({ t: 'npcStory', s: {} });
  eq(seen.stories, [{ a: [], d: [], n: [] }], '空表也递给上层(全空账本:上层据此把旧标记整表清掉)');
  send({ t: 'npcStory', s: { a: ['npc_postman'], d: ['npc_mayor', 'npc_cook'], n: { npc_painter: [121, 3] } } });
  eq(seen.stories[1], { a: ['npc_postman'], d: ['npc_mayor', 'npc_cook'], n: [['npc_painter', [121, 3]]] }, '好帧 ⇒ 带着整表');
  eq(readings(s).frames, 2, '计数 = 2');
  send({ t: 'npcStory', s: { a: [7] } });
  ok(readings(s).error !== null, '坏帧之后有错');
  send({ t: 'npcStory', s: { a: ['npc_watchman'] } });
  eq(readings(s).error, null, '好帧清掉上一次的错误');
  eq(seen.stories.length, 3, '坏帧之后好帧照常进回调');
});

test('FND397-2 坏帧 ⇒ 不进回调、不计数、留痕、onDrop 点名「故事」、不抛、连接仍 live', () => {
  const { s, send, seen } = liveSession();
  send({ t: 'npcStory', s: { a: ['npc_postman'] } });
  eq(seen.stories.length, 1, '前提:一个好帧');
  const before = JSON.stringify(seen.stories);
  const bad: [string, unknown][] = [
    ['a 含数字', { t: 'npcStory', s: { a: ['x', 7] } }], ['n 件数 0', { t: 'npcStory', s: { n: { p: [118, 0] } } }],
    ['s = 数组', { t: 'npcStory', s: [1] }], ['缺 s', { t: 'npcStory' }], ['s = null', { t: 'npcStory', s: null }],
  ];
  let drops = 0;
  for (const [what, raw] of bad) {
    send(raw);
    drops += 1;
    eq(seen.stories.length, 1, `${what}:坏帧不进 onNpcStory(旧标记保持原样)`);
    eq(readings(s).frames, 1, `${what}:坏帧不计入已落地帧数`);
    ok(readings(s).error !== null, `${what}:lastNpcStoryError 留痕`);
    eq(seen.drops.length, drops, `${what}:坏帧走 onDrop 留痕`);
    ok(seen.drops[drops - 1]!.includes('故事'), `${what}:onDrop 的原因点明是居民故事帧(实得:${seen.drops[drops - 1]})`);
    eq(s.state, 'live', `${what}:坏帧不许把连接判死`);
  }
  eq(JSON.stringify(seen.stories), before, '旧进度原样(回调从未被坏帧调用)');
});

test('FND397-3 onNpcQuests 仍只收一个参数;npcQuests 帧不触发 onNpcStory(两条帧互不牵连)', () => {
  const { s, send, seen } = liveSession();
  send({ t: 'npcQuests', s: { npc_carpenter: 1, npc_smith: 2 } });
  eq(seen.quests, [{ argc: 1, entries: [['npc_carpenter', 1], ['npc_smith', 2]] }], '旧回调:一个参数(284:577 钉着的签名),内容照旧');
  eq(seen.stories, [], 'npcQuests 帧不触发 onNpcStory');
  eq(readings(s).frames, 0, '也不计入 npcStory 帧数');
  eq(s.npcQuestsFrames, 1, '旧计数照旧');
});

test('FND397-4 npcStory 帧不触发 onNpcQuests,也不改 npcQuestsFrames', () => {
  const { s, send, seen } = liveSession();
  send({ t: 'npcStory', s: { a: ['npc_postman'] } });
  eq(seen.quests, [], 'npcStory 帧不触发 onNpcQuests');
  eq([s.npcQuestsFrames, s.lastNpcQuestsError], [0, null], '旧读数不动');
  eq(seen.drops, [], '好的 npcStory 帧不走 onDrop(不被当成未知报文)');
});

test('FND397-5 未知 t 仍只走 onDrop(「收到未知文本报文」);不被新分支吞,也不动 npcStory 计数', () => {
  const { s, send, seen } = liveSession();
  send({ t: 'npcStoryX', s: {} });
  send({ t: 'zzzUnknown' });
  eq(seen.stories, [], '未知 t 不进 onNpcStory');
  eq(readings(s).frames, 0, '不计数');
  eq(seen.drops.length, 2, '两条都走 onDrop');
  ok(seen.drops.every((d) => d.includes('收到未知文本报文')), `原因仍是「收到未知文本报文」(实得:${JSON.stringify(seen.drops)})`);
  eq(s.state, 'live', '未知报文不动连接状态');
});

test('FND397-6 没挂 onNpcStory 的会话(旧调用方)收到好帧不抛,计数照常', () => {
  const { s, send, seen } = liveSession({ story: false });
  send({ t: 'npcStory', s: { a: ['npc_postman'] } });
  eq(readings(s).frames, 1, '计数照常');
  eq(seen.drops, [], '不走 onDrop');
  eq(s.state, 'live', '连接仍 live');
});

report('WS-FND-397');

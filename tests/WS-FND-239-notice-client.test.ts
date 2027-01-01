/**
 * WS-FND-239 · 「击败了……」那句话真的到玩家屏幕上(G10 剩余项,V7,客户端半边;服务端半边是 WS-FND-238)。
 *
 * 238 让服务端把 Boss 击败结算拼成一句话、随 `{t:'notice', lines:[…]}` 下发,但客户端不认这种帧:
 * 落进「未知文本报文」分支被吞,玩家依旧什么也读不到(与 235 之前的 `attackResult` 同一个病)。
 * 沿用 235 的客户端帧处理模式:`parseNoticeFrame`(一行不对整帧作废)→ `session.applyNoticeFrame`(好帧递给上层,
 * 坏帧 `onDrop` 留痕、不判死连接)→ `main.ts` 挂事件并交给飘字条。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 帧解析:形状对才收;多句按先后原样;空数组 / 空句 / 非字符串 / 非数组 / 缺键 ⇒ null;不是 notice 帧 ⇒ null
 *   2 真会话(假 socket):notice 帧到 ⇒ onNotice 带解析后的句子、不再落进「未知报文」(不 onDrop);
 *     坏帧 onDrop 留痕、不把连接判死,之后好帧照常
 *   3 真服务端(真 ws):击败 Boss 之后服务端真发出的 notice 帧能被客户端解析成一句话
 *     (Boss 名、经验、战利品样数都在)
 *   4 session.ts / main.ts 真的接上了(注入验证):删掉 / 改坏任一接线点,判据必须转红;
 *     飘字用「序号」判定有没有新话(而不是比文本:连着两场击败的话可能一字不差)
 *
 * ⚠️ 期望值不从被测实现取:Boss 名与经验来自内容表,帧形状来自 238 的服务端判据钉死的 `{t:'notice', lines}`。
 *
 * 运行:`tsx tests/WS-FND-239-notice-client.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { parseNoticeFrame } from '../client/src/net/notice_feedback.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { BOSS_BY_ID } from '../shared/constants/bosses.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const enc = new TextEncoder();

test('FND239-1 帧解析:形状对才收;多句按先后原样;一行不对整帧作废;不是 notice 帧 ⇒ null', () => {
  eq(parseNoticeFrame({ t: 'notice', lines: ['甲'] }), ['甲'], '一句');
  eq(parseNoticeFrame({ t: 'notice', lines: ['甲', '乙'] }), ['甲', '乙'], '多句按先后原样');
  eq(parseNoticeFrame({ t: 'notice', lines: ['甲'], extra: 1 }), ['甲'], '多余字段不影响');

  eq(parseNoticeFrame({ t: 'notice', lines: ['甲', 2] }), null, '一句不是字符串 ⇒ 整帧作废(不收一半)');
  eq(parseNoticeFrame({ t: 'notice', lines: ['甲', ''] }), null, '有空句 ⇒ 整帧作废');
  eq(parseNoticeFrame({ t: 'notice', lines: ['   '] }), null, '全是空白的句子 ⇒ 整帧作废');
  eq(parseNoticeFrame({ t: 'notice', lines: [] }), null, '空数组 ⇒ null(服务端没话时根本不发帧,收到空的就是协议漂移)');
  eq(parseNoticeFrame({ t: 'notice', lines: '甲' }), null, 'lines 不是数组');
  eq(parseNoticeFrame({ t: 'notice' }), null, '缺 lines');
  eq(parseNoticeFrame({ t: 'notices', lines: ['甲'] }), null, '帧类型不是 notice');
  eq(parseNoticeFrame({ lines: ['甲'] }), null, '缺帧类型');
  eq(parseNoticeFrame(null), null, 'null');
  eq(parseNoticeFrame('notice'), null, '字符串');
  eq(parseNoticeFrame(['notice']), null, '数组');

  const input = { t: 'notice', lines: ['甲'] };
  const out = parseNoticeFrame(input);
  out?.push('乙');
  eq(input.lines, ['甲'], '返回的是副本:调用方怎么改都碰不到原帧');
});

function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

/** 起一个握手完成的会话(假 socket,与 WS-FND-228 / 231 / 235 同一手法);返回「往里灌一帧下行文本」的函数。 */
function liveSession(events: { onNotice?: (lines: string[]) => void; onDrop?: (r: string) => void }) {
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
    url: 'ws://fnd239/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...events },
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(enc.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r239', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd239' });
  return { s, send };
}

test('FND239-2 真会话:notice 帧到 ⇒ onNotice 带解析后的句子、不再落进「未知报文」;坏帧 onDrop 留痕、不把连接判死', () => {
  const seen: string[][] = [];
  const drops: string[] = [];
  const { s, send } = liveSession({ onNotice: (lines) => seen.push(lines), onDrop: (r) => drops.push(r) });
  eq(s.state, 'live', '握手完成 ⇒ live');

  send({ t: 'notice', lines: ['击败了「某某」!经验 +1,战利品 1 样落在脚边'] });
  eq(seen, [['击败了「某某」!经验 +1,战利品 1 样落在脚边']], '好帧 ⇒ 回调带解析后的句子');
  eq(drops, [], '好帧不再被当成「未知文本报文」丢弃(修前每条话都会 onDrop 一条)');

  send({ t: 'notice', lines: ['甲', '乙'] });
  eq(seen.length, 2, '第二帧照常');
  eq(seen[1], ['甲', '乙'], '一帧多句原样递给上层');

  send({ t: 'notice', lines: ['甲', 7] });
  eq(seen.length, 2, '坏帧不递给上层');
  eq(drops.length, 1, '坏帧走 onDrop 留痕');
  ok(drops[0]!.includes('提示帧解码失败'), `onDrop 的原因点明是提示帧(实得:${drops[0]})`);
  eq(s.state, 'live', '坏帧不把连接判死');

  send({ t: 'notice', lines: ['丙'] });
  eq(seen.length, 3, '坏帧之后好帧照常');
});

/* ───────── 真服务端(真 ws)───────── */

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs = 8000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    if (cond()) return true;
    await sleep(15);
  }
  return cond();
}
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}
/** 上行文本帧 = 1 字节 tag(0x01)+ JSON。 */
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = enc.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}

type Rt = ReturnType<typeof assemble>['runtime'];
const BOSS = 'boss_jelly_king';
const SWORD = 711;
const DEF = BOSS_BY_ID.get(BOSS)!;

function altar(): { x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === 'MEADOW');
  if (site === undefined) throw new Error('设计表里没有草甸祭坛');
  return { x: site.x, y: site.y };
}

await atest('FND239-3 真服务端:击败 Boss 之后真发出的 notice 帧能被客户端解析成一句话(Boss 名、经验、战利品样数都在)', async () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt: Rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=a_c239`);
  ws.binaryType = 'arraybuffer';
  const texts: { t?: string; [k: string]: unknown }[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    texts.push(JSON.parse(ev.data) as { t?: string });
  }) as never);
  try {
    ok(await until(() => texts.some((f) => f.t === 'welcome')), '前提:握手完成');
    eq(DEF.exp, 800, '前提:果冻国王的经验来自内容表');
    sim.setProfile('a_c239', { wearing: [SWORD] });
    const at = altar();
    rt.grantItemSource('a_c239', 'seed:734:c239');
    ok(rt.applyInventory('a_c239', { ops: [{ itemId: 734, delta: 1, source: 'seed:734:c239' }] }).allowed, '前提:拿到祭品');
    sim.setPlayerPos('a_c239', at.x + 1, at.y);
    ok(rt.dispatchAction('a_c239', RoomAction.USE_ITEM, { itemId: 734 }).ok, '前提:召出 Boss');
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('a_c239', st.x + 2, st.y);
    st.hp = 1;
    const out = sim.attackMobAuthorized('a_c239', BOSS);
    ok(out.hit?.events.includes(`boss:defeated:${BOSS}`) === true, '前提:最后一刀击败了 Boss');

    ok(await until(() => texts.some((f) => f.t === 'notice')), '服务端下发了 notice 帧');
    const lines = parseNoticeFrame(texts.find((f) => f.t === 'notice'));
    ok(lines !== null, `服务端真发出的帧能被客户端解析(实得:${JSON.stringify(texts.find((f) => f.t === 'notice'))})`);
    eq(lines!.length, 1, '一句话');
    const line = lines![0]!;
    ok(line.includes(`「${DEF.name}」`), `点名 Boss(实得:${line})`);
    ok(line.includes(`经验 +${DEF.exp}`), `写明经验(实得:${line})`);
    ok(line.includes('战利品 3 样'), `写明战利品样数(实得:${line})`);
  } finally {
    ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
  }
});

test('FND239-4 session.ts / main.ts 真的接上了(注入验证):删掉 / 改坏任一接线点,判据必须转红', () => {
  const session = strip(src('../client/src/net/session.ts'));
  const main = strip(src('../client/src/main.ts'));
  const sessionMust: readonly RegExp[] = [
    /import \{[^}]*parseNoticeFrame[^}]*\} from '\.\/notice_feedback\.ts'/,
    /onNotice\?: \(lines: string\[\]\) => void;/,
    /const applyNoticeFrame = \(raw: unknown\): void => \{\s*const lines = parseNoticeFrame\(raw\);\s*if \(lines === null\) \{\s*opts\.events\.onDrop\?\.\('提示帧解码失败:形状不对\(整帧丢弃\)'\);\s*return;\s*\}\s*opts\.events\.onNotice\?\.\(lines\);\s*\};/,
    /else if \(w\.t === 'notice'\) \{\s*applyNoticeFrame\(w\);\s*\}/,
  ];
  const mainMust: readonly RegExp[] = [
    /onNotice: \(lines\) => \{\s*lastNotice = lines\.join\(' '\);\s*noticeSeq \+= 1;\s*\},/,
    /let lastNotice = '';\s*let noticeSeq = 0;/,
    /const toastSeen = \{ talk: '', action: '', hit: '', notice: 0 \};/,
    /const cur = \{ talk: lastNpcTalk, action: actionEntry\.status, hit: lastHit, notice: noticeSeq \};/,
    /\} else if \(cur\.notice !== toastSeen\.notice\) \{\s*toastText = lastNotice;\s*toastRevision \+= 1;\s*\}/,
    /toast: toastText, toastRevision,/,
    /toastSeen\.notice = cur\.notice;/,
  ];
  const detector = (musts: readonly RegExp[]) => (c: string): boolean => musts.every((r) => r.test(c));
  const sessionOk = detector(sessionMust);
  const mainOk = detector(mainMust);
  ok(sessionOk(session), 'session.ts 应当:导入解析函数、声明 onNotice、applyNoticeFrame 坏帧 onDrop / 好帧 onNotice、分派 w.t === \'notice\'');
  ok(mainOk(main), 'main.ts 应当:挂 onNotice(记话 + 序号加一)、飘字用序号判定有没有新话并取 lastNotice');
  for (const r of sessionMust) ok(!sessionOk(session.replace(r, ' XX_removed_XX ')), `session.ts 注入(删掉 ${String(r).slice(0, 60)}…)后判据必须转红`);
  for (const r of mainMust) ok(!mainOk(main.replace(r, ' XX_removed_XX ')), `main.ts 注入(删掉 ${String(r).slice(0, 60)}…)后判据必须转红`);
  /* 具体的几种改坏:只取第一句 / 序号不加 / 比文本不比序号 / 坏帧不留痕 */
  ok(!mainOk(main.replace("lines.join(' ')", 'lines[0]!')), 'main.ts 注入(只取第一句)后判据必须转红');
  ok(!mainOk(main.replace('noticeSeq += 1;', '')), 'main.ts 注入(序号不加)后判据必须转红');
  ok(!mainOk(main.replace('cur.notice !== toastSeen.notice', 'lastNotice !== toastNoticeText')), 'main.ts 注入(改成比文本)后判据必须转红');
  ok(!sessionOk(session.replace("opts.events.onDrop?.('提示帧解码失败:形状不对(整帧丢弃)');", '')), 'session.ts 注入(坏帧不留痕)后判据必须转红');
});

report('WS-FND-239');

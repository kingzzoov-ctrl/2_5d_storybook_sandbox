/**
 * WS-FND-284 · 居民固定差事的逐玩家进度下行 + 头顶叹号 / 问号只在「真能接 / 真能交」时亮(G19-⑨,V4 / V7)。
 *
 * 修前:主世界 18 位居民各带一件固定差事,NPC 帧不收 userId(一帧对所有连接字节相同),完成差事后居民的 `quest` 仍在帧里;
 * 客户端 `foldNpcFacts(npcFacts, n.quest !== undefined, …)` 把「有差事」直接当「可接」⇒ 头顶叹号永远亮着
 * (接下后材料不够时亮、交完之后还亮),还压住悬赏的卷轴与锁。真房间读数:四个时刻(开局 / 接下 / 材料够 / 交差)的 NPC 帧逐字节相同。
 *
 * 修后:服务端另开一条逐玩家的小帧 `{t:'npcQuests', s:{居民id: 1|2}}`(稀疏:1 = 已接,2 = 已完成,缺席 = 可接),
 * 客户端把它与背包明细折成「叹号 / 问号 / 不亮」。本套件守这条链的每一环:
 *   1-4  服务端读口(真房间):账本 → 三态逐位一致;只读;不串玩家 / 房间;非成员 null;重连不变;名册跟 `activeNpcs()` 走
 *   5-6  线上形状:服务端写、客户端读;脏帧整帧作废、留痕、不抛、不把连接判死
 *   7-9  客户端折叠(纯函数):状态 × 材料逐格钉死;真名册 18 位;与悬赏事实合成后的标识 4 × 5 全表 + 「帧未到」行
 *   10   键名 / 码值两端源文本对拍
 *   11-14 真 ws 节拍:握手 / 动作回执后 / 200 ms 门三处都推;内容不变不重发;读口缺席 / null / 抛错一帧都不发且不冲垮连接
 *   15-17 接线:boot / main / session / ws_server 源码文本钉(缺一处就是「做了但玩家看不到」)
 *
 * ⚠️ 诚实边界:15-17 是源码文本钉,不是真浏览器读数;9 号的合成函数 `markOf` 复刻了 `boot.ts` 里那三行的组合方式,
 *    boot 那三行本身由 15 号钉住文本,没有在真 three 场景里执行过。头顶标识实际变化需真浏览器取证。
 * ⚠️ 期望值不从被测实现取:码值、键名、字节数、18 位居民 id、三态表都是本文件里的字面量(来自实现前后的真房间探针读数)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-284-npc-quest-marks.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import {
  forgetNpcTalk, npcQuestStatesOf, npcTalkLedgerOf, npcTalkLedgerSize, setNpcTalkLedger,
} from '../server/src/net/actions/npc_talk.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import {
  NPC_QUEST_ACCEPTED, NPC_QUEST_COMPLETED, parseNpcQuestsFrame, staticQuestOffer,
  type NpcQuestProgress, type StaticQuestNpc,
} from '../client/src/stage/npc_quest_progress.ts';
import { bountyFactsOf, foldNpcFacts, type BountyRowView } from '../client/src/stage/bounty_marks.ts';
import { NpcMark, pickNpcMark, type NpcQuestFacts } from '../client/src/stage/npc_marks.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/** 主世界名册里带固定差事的 18 位(镇长无差事)。字面量:名册若悄悄增减,这里要红。 */
const ALL18 = [
  'npc_carpenter', 'npc_smith', 'npc_cook', 'npc_merchant', 'npc_alchemist', 'npc_farmer',
  'npc_fisher', 'npc_hermit', 'npc_innkeeper', 'npc_miko', 'npc_captain', 'npc_caravan',
  'npc_tamer', 'npc_ruins_guard', 'npc_scholar', 'npc_baker', 'npc_miner', 'npc_geologist',
] as const;
const allAvailable = (): Record<string, string> => Object.fromEntries(ALL18.map((id) => [id, 'available']));

/* ───────────────────────── 1-4 服务端读口 ───────────────────────── */

test('FND284-1 纯读口 npcQuestStatesOf:账本 → 三态;无差事居民不出现;账本里的陌生差事忽略;玩家与房间互不串', () => {
  const three = OVERWORLD_NPCS.filter((n) => ['npc_mayor', 'npc_carpenter', 'npc_smith'].includes(n.id));
  eq(three.map((n) => n.id), ['npc_mayor', 'npc_carpenter', 'npc_smith'], '前提:取到镇长 + 木匠 + 铁匠');
  setNpcTalkLedger('r284', 'u1', {
    inventory: {}, quests: { quest_first_pick: 'accepted', quest_iron_sword: 'completed', quest_nobody: 'completed' },
  });
  try {
    eq(npcQuestStatesOf('r284', 'u1', three) as Record<string, string>, { npc_carpenter: 'accepted', npc_smith: 'completed' },
      '木匠已接、铁匠已完成;镇长没有差事 ⇒ 不出现;账本里的陌生差事 quest_nobody 不产生键');
    eq(npcQuestStatesOf('r284', 'u2', three) as Record<string, string>, { npc_carpenter: 'available', npc_smith: 'available' },
      '同房间另一个玩家没有账本 ⇒ 全是可接(不串玩家)');
    eq(npcQuestStatesOf('r284_other', 'u1', three) as Record<string, string>, { npc_carpenter: 'available', npc_smith: 'available' },
      '同一个玩家在另一个房间没有账本 ⇒ 全是可接(不串房间)');
    eq(npcQuestStatesOf('r284', 'u1', []) as Record<string, string>, {}, '空名册 ⇒ 空表');
  } finally {
    forgetNpcTalk('r284', 'u1');
  }
});

test('FND284-2 真房间(主世界):18 位居民三态与账本逐位一致;只读(账本与条数一个字节都不变)', () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  try {
    rt.join({ userId: 'q284_m1' });
    rt.join({ userId: 'q284_m2' });
    setNpcTalkLedger(rt.id, 'q284_m1', {
      inventory: {}, quests: { quest_first_pick: 'accepted', quest_iron_sword: 'completed', quest_berry_tea: 'accepted' },
    });
    const ledgerBefore = JSON.stringify(npcTalkLedgerOf(rt.id, 'q284_m1'));
    const sizeBefore = npcTalkLedgerSize();
    const got = rt.npcQuestsOf('q284_m1') as Record<string, string> | null;
    eq(Object.keys(got ?? {}).sort(), [...ALL18].sort(), '恰好 18 位带差事的居民,镇长不在里面');
    eq(got, { ...allAvailable(), npc_carpenter: 'accepted', npc_smith: 'completed', npc_cook: 'accepted' },
      '木匠 / 厨娘已接、铁匠已完成,其余 15 位可接');
    /* 没搭过话的成员也要在对账之前读一次:读口若顺手给他建账(哪怕是空账),下面的条数就会多 1。 */
    const fresh = rt.npcQuestsOf('q284_m2') as Record<string, string> | null;
    eq(JSON.stringify(npcTalkLedgerOf(rt.id, 'q284_m1')), ledgerBefore, '读口不改账本');
    eq(npcTalkLedgerSize(), sizeBefore, '读口不新建账本条目(含从没搭过话的那位)');
    eq(fresh, allAvailable(), '另一个成员没搭过话 ⇒ 18 位全是可接(不串玩家)');
  } finally {
    setActiveNpcs(NPCS);
    forgetNpcTalk(rt.id, 'q284_m1');
  }
});

test('FND284-3 真流程:接取 → 材料够 → 交差,账本三态随之变;p1 完成后 p2 仍可接;重连不变;非成员 / 离开后 null', () => {
  const a = assemble({ overworld: true, mobs: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const c = OVERWORLD_NPCS.find((n) => n.id === 'npc_carpenter')!;
  const p1 = 'q284_f1';
  const p2 = 'q284_f2';
  try {
    rt.join({ userId: p1 });
    rt.join({ userId: p2 });
    sim.setPlayerPos(p1, c.home.x + 0.5, c.home.y + 1.5);
    sim.setPlayerPos(p2, c.home.x + 0.5, c.home.y + 1.5);
    const talk = (who: string) => rt.dispatchAction(who, 'NPC_TALK', { npcId: c.id });
    const carpenterOf = (who: string): string | undefined => rt.npcQuestsOf(who)?.npc_carpenter;

    eq([carpenterOf(p1), carpenterOf(p2)], ['available', 'available'], '开局:两人都是可接');
    const r1 = talk(p1);
    eq([r1.ok, r1.effect?.questNow], [true, 'accepted'], 'p1 第一次搭话 = 接下');
    eq([carpenterOf(p1), carpenterOf(p2)], ['accepted', 'available'], 'p1 接下后只有 p1 变了');
    const r2 = talk(p1);
    eq(r2.effect?.questNow, 'accepted', 'p1 材料不够再搭话:仍是已接');
    eq(carpenterOf(p1), 'accepted', '材料不够不改账本');

    rt.grantItemSource(p1, 't:logs');
    rt.applyInventory(p1, { ops: [{ itemId: c.quest!.needItemId, delta: c.quest!.needCount, source: 't:logs' }] });
    eq(carpenterOf(p1), 'accepted', '材料够了但还没交:账本仍是已接(「材料够」是客户端对背包算的,服务端不发)');
    const r3 = talk(p1);
    eq([r3.effect?.questNow, r3.effect?.turnedIn], ['completed', true], 'p1 交差');
    eq([carpenterOf(p1), carpenterOf(p2)], ['completed', 'available'], 'p1 完成后 p2 仍是可接(不串玩家)');
    eq(Object.keys(rt.npcQuestsOf(p1) ?? {}).length, 18, '完成后居民仍在表里(状态是 completed,不是消失)');

    const r4 = talk(p2);
    eq([r4.effect?.questNow, carpenterOf(p2), carpenterOf(p1)], ['accepted', 'accepted', 'completed'], 'p2 此时才接下,p1 的完成态不受影响');

    rt.disconnect(p1);
    rt.join({ userId: p1 });
    eq(carpenterOf(p1), 'completed', '断线重连后账本还在(键 = 房间 + 玩家,不看连接)');

    eq(rt.npcQuestsOf('q284_ghost'), null, '不在成员表里 ⇒ null(不给外人看别人的差事)');
    rt.leave(p2);
    eq(rt.npcQuestsOf(p2), null, '摘掉席位之后 ⇒ null');
  } finally {
    setActiveNpcs(NPCS);
    forgetNpcTalk(rt.id, p1);
    forgetNpcTalk(rt.id, p2);
  }
});

test('FND284-4 名册跟 activeNpcs() 走:默认世界 4 位里 3 位带差事 ⇒ 读口恰好 3 个键,不是写死的 18 位', () => {
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 48 });
  try {
    a.runtime.join({ userId: 'q284_d1' });
    eq(a.runtime.npcQuestsOf('q284_d1') as Record<string, string> | null,
      { npc_farmer: 'available', npc_miner: 'available', npc_ruins_guard: 'available' },
      '默认世界的名册(农夫 / 矿工 / 遗迹守卫有差事,镇长无)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

/* ───────────────────────── 5-6 线上形状:解帧与真会话 ───────────────────────── */

const entries = (p: NpcQuestProgress | null): [string, number][] | null => (p === null ? null : [...p.entries()]);

test('FND284-5 解帧 parseNpcQuestsFrame:好帧逐键解出;任何一格不对整帧作废(不悄悄把那位居民变回可接)', () => {
  eq(entries(parseNpcQuestsFrame({ t: 'npcQuests', s: {} })), [], '空表是合法帧(新玩家:全可接)');
  eq(entries(parseNpcQuestsFrame({ t: 'npcQuests', s: { npc_carpenter: 1, npc_smith: 2 } })),
    [['npc_carpenter', 1], ['npc_smith', 2]], '好帧逐键解出');
  eq(entries(parseNpcQuestsFrame({ t: 'npcQuests', s: { npc_nobody: 2 } })), [['npc_nobody', 2]],
    '名册里没有的居民 id 照收(查表时用不到,忽略即可,不是坏帧)');
  const dirty: [string, unknown][] = [
    ['null', null], ['字符串', 'npcQuests'], ['数字', 3], ['数组', []], ['undefined', undefined],
    ['t 不对', { t: 'ground', s: {} }], ['缺 t', { s: {} }], ['缺 s', { t: 'npcQuests' }],
    ['s = null', { t: 'npcQuests', s: null }], ['s = 数组', { t: 'npcQuests', s: [1] }],
    ['s = 字符串', { t: 'npcQuests', s: 'x' }], ['s = 数字', { t: 'npcQuests', s: 5 }],
    ['码 0', { t: 'npcQuests', s: { a: 0 } }], ['码 3', { t: 'npcQuests', s: { a: 3 } }],
    ['码 -1', { t: 'npcQuests', s: { a: -1 } }], ['码 1.5', { t: 'npcQuests', s: { a: 1.5 } }],
    ['码是字符串 "1"', { t: 'npcQuests', s: { a: '1' } }], ['码 null', { t: 'npcQuests', s: { a: null } }],
    ['码 true', { t: 'npcQuests', s: { a: true } }], ['码是数组 [1]', { t: 'npcQuests', s: { a: [1] } }],
    ['好坏混合(好的在前)', { t: 'npcQuests', s: { a: 1, b: 9 } }],
    ['好坏混合(坏的在前)', { t: 'npcQuests', s: { b: 9, a: 1 } }],
  ];
  for (const [what, raw] of dirty) eq(parseNpcQuestsFrame(raw), null, `脏帧「${what}」⇒ null`);
  /* 居民 id 是线上数据:`constructor` / `toString` 这类键不能撞到原型上。 */
  const proto = parseNpcQuestsFrame(JSON.parse('{"t":"npcQuests","s":{"constructor":1}}'))!;
  eq([proto.get('constructor'), proto.get('toString'), proto.get('npc_carpenter')], [1, undefined, undefined],
    '查表只认线上给的键:没给的居民(含 toString)读出 undefined,不是原型上的函数');
});

const encoder = new TextEncoder();
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

/** 起一个握手完成的会话(假 socket,与 WS-FND-228 同一手法);返回「往里灌一帧下行文本」的函数。 */
function liveSession(events: { onNpcQuests?: (p: NpcQuestProgress) => void; onDrop?: (r: string) => void }) {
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
    url: 'ws://fnd284/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...events },
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(encoder.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r284', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd284' });
  return { s, send };
}

test('FND284-6 真会话:好帧 ⇒ onNpcQuests 带整表(空表也递);坏帧留痕、不进回调、不把连接判死;好帧清掉上次的错', () => {
  const seen: [string, number][][] = [];
  const drops: string[] = [];
  const { s, send } = liveSession({ onNpcQuests: (p) => seen.push([...p.entries()]), onDrop: (r) => drops.push(r) });
  eq(s.state, 'live', '握手完成 ⇒ live');
  eq([s.npcQuestsFrames, s.lastNpcQuestsError], [0, null], '前提:还没收到过这条帧');

  send({ t: 'npcQuests', s: {} });
  eq(seen, [[]], '空表也递给上层(新玩家:上层据此从「帧未到」切到「全可接」)');
  send({ t: 'npcQuests', s: { npc_carpenter: 1, npc_smith: 2 } });
  eq(seen[1], [['npc_carpenter', 1], ['npc_smith', 2]], '好帧 ⇒ 带着整表');
  eq(s.npcQuestsFrames, 2, '计数 = 2');

  send({ t: 'npcQuests', s: { npc_carpenter: 7 } });
  eq(seen.length, 2, '坏帧不进 onNpcQuests(旧进度保持原样)');
  eq(s.npcQuestsFrames, 2, '坏帧不计入已落地帧数');
  ok(s.lastNpcQuestsError !== null, 'lastNpcQuestsError 记下原因(可拉的证据)');
  eq(drops.length, 1, '坏帧走 onDrop 留痕');
  ok(drops[0]!.includes('居民差事'), `onDrop 的原因点明是居民差事帧(实得:${drops[0]})`);
  eq(s.state, 'live', '坏帧不许把连接判死');

  send({ t: 'npcQuests' });
  eq([seen.length, drops.length], [2, 2], '缺 s 的帧同样作废并留痕');

  send({ t: 'npcQuests', s: { npc_cook: 1 } });
  eq(seen.length, 3, '坏帧之后好帧照常');
  eq(s.lastNpcQuestsError, null, '好帧清掉上一次的错误');
});

/* ───────────────────────── 7-9 客户端折叠 ───────────────────────── */

const ACCEPT = { canAccept: true, canTurnIn: false };
const TURN_IN = { canAccept: false, canTurnIn: true };
const NONE = { canAccept: false, canTurnIn: false };
const CARP: StaticQuestNpc = { id: 'npc_carpenter', quest: { needItemId: 101, needCount: 6 } };
const P = (s: Record<string, number>): NpcQuestProgress => parseNpcQuestsFrame({ t: 'npcQuests', s })!;

test('FND284-7 staticQuestOffer 状态 × 材料全表:可接亮叹号;已接且 have ≥ need 亮问号(边界含等号);已接材料不够 / 已完成不亮', () => {
  const probe = (progress: NpcQuestProgress | null, npc: StaticQuestNpc, have: number) => {
    const calls: number[] = [];
    const offer = staticQuestOffer(progress, npc, (id) => { calls.push(id); return have; });
    return { offer, calls };
  };
  /* 帧未到:保持修前的行为(有差事就按可接),不读背包 */
  for (const have of [0, 5, 6, 99]) {
    const r = probe(null, CARP, have);
    eq([r.offer, r.calls], [ACCEPT, []], `帧未到 / have=${have} ⇒ 叹号(修前口径),且不读背包`);
  }
  /* 可接:帧里没有这位(含空表、只有别人) */
  for (const [what, p] of [['空表', P({})], ['只有别人', P({ npc_smith: 1 })]] as const) {
    for (const have of [0, 6, 99]) {
      const r = probe(p, CARP, have);
      eq([r.offer, r.calls], [ACCEPT, []], `可接(${what})/ have=${have} ⇒ 叹号,不读背包`);
    }
  }
  /* 已接:材料 5 不够 / 6 刚好 / 7 有余 */
  const acc = P({ npc_carpenter: NPC_QUEST_ACCEPTED });
  for (const [have, want, label] of [[0, NONE, '不亮'], [5, NONE, '不亮'], [6, TURN_IN, '问号(刚好等于需求,>= 边界)'], [7, TURN_IN, '问号']] as const) {
    const r = probe(acc, CARP, have);
    eq([r.offer, r.calls], [want, [101]], `已接 / have=${have} ⇒ ${label};只按差事要的那件物品 101 查一次`);
  }
  /* 已完成:有再多材料也不亮 */
  const done = P({ npc_carpenter: NPC_QUEST_COMPLETED });
  for (const have of [0, 6, 99]) {
    const r = probe(done, CARP, have);
    eq([r.offer, r.calls], [NONE, []], `已完成 / have=${have} ⇒ 不亮(叹号与问号都没有),不读背包`);
  }
  /* 没有固定差事的居民(镇长):任何进度都不亮 */
  for (const p of [null, P({}), P({ npc_mayor: 1 }), P({ npc_mayor: 2 })]) {
    const r = probe(p, { id: 'npc_mayor' }, 99);
    eq([r.offer, r.calls], [NONE, []], '无差事的居民 ⇒ 不亮');
  }
});

test('FND284-8 真名册 18 位:每位按自己的 needItemId / needCount 判「材料够」(别的物品件数再多也不算)', () => {
  const withQuest = OVERWORLD_NPCS.filter((n) => n.quest !== undefined);
  eq(withQuest.map((n) => n.id), [...ALL18], '前提:名册里带差事的恰好是这 18 位');
  for (const n of withQuest) {
    const q = n.quest!;
    const acc = P({ [n.id]: 1 });
    const only = (itemId: number, k: number) => (id: number): number => (id === itemId ? k : 0);
    eq(staticQuestOffer(acc, n, only(q.needItemId, q.needCount)), TURN_IN, `${n.id}:刚好够 ⇒ 问号`);
    eq(staticQuestOffer(acc, n, only(q.needItemId, q.needCount - 1)), NONE, `${n.id}:差一件 ⇒ 不亮`);
    eq(staticQuestOffer(acc, n, only(q.needItemId + 1, 999)), NONE, `${n.id}:别的物品再多也不算 ⇒ 不亮`);
    eq(staticQuestOffer(null, n, () => 0), ACCEPT, `${n.id}:帧未到 ⇒ 叹号`);
    eq(staticQuestOffer(P({}), n, () => 0), ACCEPT, `${n.id}:新玩家 ⇒ 叹号`);
    eq(staticQuestOffer(P({ [n.id]: 2 }), n, () => 999), NONE, `${n.id}:已完成 ⇒ 不亮`);
  }
});

const brow = (over: Partial<BountyRowView>): BountyRowView => ({
  questId: 'b284', npcId: 'npc_carpenter', category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 1,
  minLevel: 1, leftMs: 60_000, locked: false, why: '', mine: false, itemId: 102, need: 3, ...over,
});
/** 与 `boot.ts` 的 endSpriteFx 同一个组合:静态差事折叠 → 悬赏事实(`foldNpcFacts` 重写四个字段)→ 静态「可交」并入 → 选标识。
 *  `facts` 与 boot 一样是循环外共用的同一个对象,所以连着跑几十格也顺带证明没有上一位的标识留到下一位头上。 */
const facts: NpcQuestFacts = { canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: false };
function markOf(progress: NpcQuestProgress | null, haveMap: Record<number, number>, rows: readonly BountyRowView[]): NpcMark {
  const have = (id: number): number => haveMap[id] ?? 0;
  const offer = staticQuestOffer(progress, CARP, have);
  foldNpcFacts(facts, offer.canAccept, bountyFactsOf(rows, CARP.id, have));
  if (offer.canTurnIn) facts.canTurnIn = true;
  return pickNpcMark(facts);
}

test('FND284-9 头顶标识合成全表:固定差事进度(含「帧未到」)× 悬赏五种情形;优先级不动(问号 > 叹号 > 卷轴 > 锁)', () => {
  const E = NpcMark.EXCLAIM;
  const Q = NpcMark.QUESTION;
  const S = NpcMark.SCROLL;
  const L = NpcMark.LOCK;
  const N = NpcMark.NONE;
  /* 列:悬赏 [无, 有可接, 只有锁, 已接材料不够(have102=2<3), 已接材料够(have102=3)] */
  const cols: [string, BountyRowView[], number][] = [
    ['无悬赏', [], 0],
    ['有可接悬赏', [brow({})], 0],
    ['只有锁', [brow({ locked: true, why: 'LEVEL_TOO_LOW' })], 0],
    ['悬赏已接材料不够', [brow({ mine: true })], 2],
    ['悬赏已接材料够', [brow({ mine: true })], 3],
  ];
  /* 行:固定差事进度;have101 是固定差事要的物品(木匠 101×6) */
  const rows: [string, NpcQuestProgress | null, number, NpcMark[]][] = [
    ['帧未到(有材料也亮叹号)', null, 6, [E, E, E, E, Q]],
    ['没接过(有材料也亮叹号)', P({}), 6, [E, E, E, E, Q]],
    ['已接材料不够', P({ npc_carpenter: 1 }), 5, [N, S, L, N, Q]],
    ['已接材料够', P({ npc_carpenter: 1 }), 6, [Q, Q, Q, Q, Q]],
    ['已完成(有材料也不亮)', P({ npc_carpenter: 2 }), 6, [N, S, L, N, Q]],
  ];
  for (const [rowName, progress, have101, want] of rows) {
    cols.forEach(([colName, bountyRows, have102], i) => {
      eq(markOf(progress, { 101: have101, 102: have102 }, bountyRows), want[i]!, `${rowName} × ${colName}`);
    });
  }
  /* 修前的症状直接对照:已完成 × 无悬赏,修前读 `n.quest !== undefined` ⇒ 叹号;现在不亮 */
  eq(markOf(P({ npc_carpenter: 2 }), { 101: 0 }, []), N, '已完成后头顶不再有叹号(修前:恒亮)');
  eq(markOf(P({ npc_carpenter: 2 }), { 101: 0 }, [brow({})]), S, '已完成后悬赏卷轴不再被叹号压住(修前:被压)');
});

/* ───────────────────────── 10 键名 / 码值两端对拍 ───────────────────────── */

test('FND284-10 键名与码值:服务端写、客户端读,两端源文本必须是同一批(漂移 = 玩家头顶永远是修前的样子,而两端都不报错)', () => {
  const server = strip(src('server/src/net/ws_server.ts'));
  const session = strip(src('client/src/net/session.ts'));
  ok(count(server, "t: 'npcQuests'") === 1, '服务端只在一处写 t:\'npcQuests\'');
  ok(/sendJson\(c, \{ t: 'npcQuests', s \}\);/.test(server), '帧形状 {t, s}(s = 稀疏键值)');
  ok(/const NPC_QUEST_CODE: Readonly<Record<string, number>> = \{ accepted: 1, completed: 2 \};/.test(server),
    '服务端码值表:accepted = 1、completed = 2(available 不发 = 缺席)');
  eq([NPC_QUEST_ACCEPTED, NPC_QUEST_COMPLETED], [1, 2], '客户端码值:已接 = 1、已完成 = 2(与服务端那张表互锁)');
  ok(/w\.t === 'npcQuests'/.test(session), '客户端按 t === \'npcQuests\' 分发');
  ok(count(session, "t: 'npcQuests'") === 1, '客户端只在一处声明这条帧的判别式');
  ok(/\bs: unknown;/.test(session), '客户端声明的键是 s(与服务端同名)');
  ok(count(strip(src('client/src/stage/npc_quest_progress.ts')), "f.t !== 'npcQuests'") === 1, '解帧器认的 t 与服务端同名');
});

/* ───────────────────────── 11-14 真 ws 节拍 ───────────────────────── */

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
/** 上行文本帧 = 1 字节 tag(0x01)+ JSON。 */
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = encoder.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}

interface QuestsWire { t: string; s: Record<string, number> }
interface ReceiptWire { t: string; ok?: boolean; effect?: Record<string, unknown> }

/** 起一个主世界的真 ws 服务,连上一个玩家,收集所有 npcQuests 帧(解析后 + 原文)与动作回执,并记下两者的先后。 */
async function rig(
  userId: string,
  before?: (sim: WorldSim, rt: ReturnType<typeof assemble>['runtime']) => void,
  frameMs = 20,
) {
  const a = assemble({ overworld: true, mobs: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  before?.(sim, a.runtime);
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const frames: QuestsWire[] = [];
  const raws: string[] = [];
  const receipts: ReceiptWire[] = [];
  const order: string[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    const j = JSON.parse(ev.data) as ReceiptWire & Partial<QuestsWire>;
    if (j.t === 'npcQuests') { frames.push(j as QuestsWire); raws.push(ev.data); order.push('npcQuests'); }
    else if (j.t === 'actionResult') { receipts.push(j); order.push('actionResult'); }
  }) as never);
  const close = async (): Promise<void> => { ws.close(); await srv.close(); setActiveNpcs(NPCS); };
  return { sim, rt: a.runtime, srv, ws, frames, raws, receipts, order, close };
}

const CARPENTER = OVERWORLD_NPCS.find((n) => n.id === 'npc_carpenter')!;

await atest('FND284-11 握手那一刻就推:新玩家 = 空表一帧(24 字节);带着旧账本进来 = 首帧就是真进度;握手后没变化不重发', async () => {
  /* 帧间隔拉到 10 分钟 ⇒ 200ms 兜底门整个测试期间都不会开:握手这个推送点只能靠自己。 */
  const fresh = await rig('q284_h1', undefined, 600000);
  try {
    ok(await until(() => fresh.frames.length >= 1, 3000), '握手后收到第一帧(哪怕是空表:客户端靠它从「帧未到」切到「按进度亮」)');
    eq(fresh.raws[0], '{"t":"npcQuests","s":{}}', '新玩家:原文逐字 = 24 字节的空稀疏表');
    eq(Buffer.byteLength(fresh.raws[0]!), 24, '新玩家一帧 24 字节');
    await sleep(500);
    eq(fresh.srv.npcQuestsFramesSent(), 1, '握手后什么都没变 ⇒ 仍是 1 帧');
  } finally {
    await fresh.close();
  }
  const rejoin = await rig('q284_h2', (_sim, rt) => {
    setNpcTalkLedger(rt.id, 'q284_h2', { inventory: {}, quests: { quest_first_pick: 'completed', quest_iron_sword: 'accepted' } });
  }, 600000);
  try {
    ok(await until(() => rejoin.frames.length >= 1, 3000), '重连 / 换设备:握手后收到第一帧');
    eq(rejoin.frames[0]!.s, { npc_carpenter: 2, npc_smith: 1 }, '首帧就是服务端账本的真进度(木匠已完成 = 2、铁匠已接 = 1;其余可接 = 缺席)');
    /* 服务端真帧 ⇒ 客户端真解析器,两端对上 */
    eq(entries(parseNpcQuestsFrame(rejoin.frames[0])), [['npc_carpenter', 2], ['npc_smith', 1]], '客户端真解析器读得出服务端真帧');
    eq(rejoin.srv.npcQuestsFramesSent(), 1, '计数 = 1');
  } finally {
    await rejoin.close();
  }
});

await atest('FND284-12 动作回执之后推:接取 / 交差各一帧且排在回执之后;材料不够再搭话内容没变 ⇒ 不重发(不靠 200ms 兜底门)', async () => {
  const u = 'q284_a1';
  const { sim, rt, srv, ws, frames, raws, receipts, order, close } = await rig(u, undefined, 600000);
  try {
    ok(await until(() => frames.length >= 1, 3000), '前提:握手完成');
    sim.setPlayerPos(u, CARPENTER.home.x + 0.5, CARPENTER.home.y + 1.5);

    sendJson(ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_carpenter' });
    ok(await until(() => frames.length >= 2, 3000), '接下之后,动作回执后立刻推一帧');
    eq(receipts[0]!.ok, true, '前提:搭话成功');
    eq(receipts[0]!.effect?.questNow, 'accepted', '前提:回执说已接');
    eq(raws[1], '{"t":"npcQuests","s":{"npc_carpenter":1}}', '一次接取后的帧原文逐字(41 字节)');
    eq(Buffer.byteLength(raws[1]!), 41, '一次接取一帧 41 字节');
    eq(order, ['npcQuests', 'actionResult', 'npcQuests'], '先发回执、再推进度帧(同 pushInventory:至多晚一拍,不会先于回执)');

    sendJson(ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_carpenter' });
    ok(await until(() => receipts.length >= 2, 3000), '材料不够再搭话:回执到了');
    eq(receipts[1]!.effect?.questNow, 'accepted', '前提:仍是已接');
    await sleep(300);
    eq(srv.npcQuestsFramesSent(), 2, '进度没变 ⇒ 不重发(计数仍是 2)');

    rt.grantItemSource(u, 't:logs');
    rt.applyInventory(u, { ops: [{ itemId: CARPENTER.quest!.needItemId, delta: CARPENTER.quest!.needCount, source: 't:logs' }] });
    sendJson(ws, { t: 'action', action: 'NPC_TALK', npcId: 'npc_carpenter' });
    ok(await until(() => frames.length >= 3, 3000), '交差之后,动作回执后立刻推一帧');
    eq(receipts[2]!.effect?.questNow, 'completed', '前提:回执说已完成');
    eq(raws[2], '{"t":"npcQuests","s":{"npc_carpenter":2}}', '交差后的帧原文逐字(41 字节)');
    eq(srv.npcQuestsFramesSent(), 3, '计数 = 3');
  } finally {
    await close();
    forgetNpcTalk(rt.id, u);
  }
});

await atest('FND284-13 200ms 门:动作之外账本变了(无回执)也会推;稳态内容不变 ⇒ 0 帧;变了只推一帧', async () => {
  const u = 'q284_g1';
  const { rt, srv, frames, close } = await rig(u, undefined, 20);
  try {
    ok(await until(() => frames.length >= 1, 3000), '前提:握手完成');
    await sleep(600);
    eq(srv.npcQuestsFramesSent(), 1, '稳态:兜底门开了好几轮(约 5Hz × 0.6s),内容没变 ⇒ 一帧都不再发(计数恒为 1,不是 0:下面「变了才发」才有对照)');
    setNpcTalkLedger(rt.id, u, { inventory: {}, quests: { quest_first_pick: 'accepted' } });
    ok(await until(() => frames.length >= 2, 3000), '账本在动作之外变了 ⇒ 兜底门把它补推出去');
    eq(frames[1]!.s, { npc_carpenter: 1 }, '补推的帧内容');
    await sleep(900);
    eq(srv.npcQuestsFramesSent(), 2, '补推之后内容又不变 ⇒ 不再重发(共 2 帧)');
  } finally {
    await close();
    forgetNpcTalk(rt.id, u);
  }
});

await atest('FND284-14 读口缺席 / 返回 null / 一直抛错 ⇒ 一帧都不发,连接与别的下行(NPC 表)照常,异常不外泄', async () => {
  const modes: [string, unknown][] = [
    ['读口缺席', undefined],
    ['读口返回 null', () => null],
    ['读口一直抛错', () => { throw new Error('boom'); }],
  ];
  for (const [mode, impl] of modes) {
    const crashes: Error[] = [];
    const onCrash = (e: Error): void => { crashes.push(e); };
    process.on('uncaughtException', onCrash);
    const r = await rig('q284_s1', (_sim, rt) => {
      (rt as unknown as { npcQuestsOf: unknown }).npcQuestsOf = impl;
    }, 20);
    try {
      ok(await until(() => r.srv.npcFramesSent() >= 1, 3000), `${mode}:前提:握手完成(NPC 表照常到)`);
      await sleep(700);
      eq(r.srv.npcQuestsFramesSent(), 0, `${mode} ⇒ 一帧居民差事进度都不发`);
      eq(r.frames.length, 0, `${mode}:客户端没收到`);
      eq(r.ws.readyState, 1, `${mode}:连接还开着`);
      eq(crashes.map((e) => e.message), [], `${mode}:读口的异常被下发层兜住,没有变成未捕获异常`);
    } finally {
      process.off('uncaughtException', onCrash);
      await r.close();
    }
  }
});

/* ───────────────────────── 15-17 接线(源码文本钉) ───────────────────────── */

test('FND284-15 boot.ts 接线:第二参读折叠结果(不再是 n.quest !== undefined);静态「可交」并入而不是覆盖;未注入时的默认 = 帧未到口径', () => {
  const boot = strip(src('client/src/three/boot.ts'));
  ok(/const questOffer = npcQuestOfferFor\(n\);\s*foldNpcFacts\(npcFacts, questOffer\.canAccept, bountyFactsFor\(n\.id\)\);\s*if \(questOffer\.canTurnIn\) npcFacts\.canTurnIn = true;/.test(boot),
    'endSpriteFx 必须:取 questOffer → foldNpcFacts(第二参 = questOffer.canAccept)→ 静态可交并入 canTurnIn');
  ok(!/foldNpcFacts\(\s*npcFacts\s*,\s*n\.quest/.test(boot), 'foldNpcFacts 的第二参不许再读 n.quest(叹号恒亮的根)');
  ok(/let npcQuestOfferFor: \(n: NpcWireDef\) => StaticQuestOffer = \(n\) => staticQuestOffer\(null, n, \(\) => 0\);/.test(boot),
    '未注入时的默认 = 帧未到口径(进度 null ⇒ 有差事就按可接,零回归)');
  ok(/setNpcQuestOfferSource: \(fn: \(n: NpcWireDef\) => StaticQuestOffer\) => void;/.test(boot), 'BootHandle 声明了 setNpcQuestOfferSource');
  ok(/setNpcQuestOfferSource\s*:\s*\(fn\)\s*=>\s*\{\s*npcQuestOfferFor\s*=\s*fn;\s*\}/.test(boot), '实现里真的赋值给 npcQuestOfferFor');
  ok(/import \{ staticQuestOffer, type StaticQuestOffer \} from '\.\.\/stage\/npc_quest_progress\.ts';/.test(boot), 'import 带 .ts 后缀、来自 stage/');
});

test('FND284-16 main.ts 接线:收帧 → 存;换人时清空(WS-FND-294 把裁决时刻从「非 live」挪到重连 welcome:同一玩家留着、换人清空);折叠读与悬赏同一份背包明细', () => {
  const main = strip(src('client/src/main.ts'));
  ok(/let npcQuestProgress: NpcQuestProgress \| null = null;/.test(main), '进度状态起手是 null(帧未到)');
  ok(/onNpcQuests: \(progress\) => \{ npcQuestProgress = progress; \}/.test(main), 'onNpcQuests 把帧存进状态');
  ok(/npcQuestProgress = foldProgressOnWelcome\(npcQuestProgress, playerId, w\.playerId\);/.test(main),
    'welcome 到了 ⇒ 由 foldProgressOnWelcome 裁决旧进度(同一玩家留着 / 换人清空;旧的「状态不是 live ⇒ 清空」已由 WS-FND-294 取代,细则见 tests/WS-FND-294-*)');
  ok(/handle\.setNpcQuestOfferSource\(\(n\) => staticQuestOffer\(npcQuestProgress, n, \(id\) => haveDetail\[String\(id\)\] \?\? 0\)\);/.test(main),
    '折叠函数注入 boot,材料读 haveDetail(与悬赏事实源同一份背包明细,背包变了问号同帧跟着变)');
  ok(count(main, 'setNpcQuestOfferSource(') === 1, '只注入一次');
});

test('FND284-17 session.ts / ws_server.ts 接线:分发与回调;推送恰好三处;首帧指纹起手为空串(空表也必发);读口声明可选', () => {
  const session = strip(src('client/src/net/session.ts'));
  ok(/w\.t === 'npcQuests'\)\s*\{\s*applyNpcQuestsFrame\(w\);/.test(session), 'session 分发分支把帧交给 applyNpcQuestsFrame');
  ok(/opts\.events\.onNpcQuests\?\.\(progress\);/.test(session), '好帧 ⇒ onNpcQuests(progress)');
  ok(/onNpcQuests\?: \(progress: NpcQuestProgress\) => void;/.test(session), '事件表声明了 onNpcQuests');
  ok(/get npcQuestsFrames\(\) \{ return npcQuestsFrames; \}/.test(session) && /get lastNpcQuestsError\(\) \{ return lastNpcQuestsError; \}/.test(session), '两个读数的 getter 在');
  const server = strip(src('server/src/net/ws_server.ts'));
  eq(count(server, 'pushNpcQuests(c);'), 3, '推送恰好三处调用(握手 / 动作回执后 / 200ms 门)');
  ok(/npcQuestsSig: '', npcSeen: null,/.test(server), '连接上的指纹起手是空串(不是 \'{}\' ⇒ 新玩家的空表也会发出第一帧)');
  ok(/npcQuestsOf\?\(userId: string\)/.test(server), 'WsRoomLike 里读口是可选的(测试桩 / 旧房间实现不必有)');
  ok(/if \(sig === c\.npcQuestsSig\) return false;/.test(server), '指纹比对在(内容不变不重发)');
  const room = strip(src('server/src/net/room.ts'));
  /* 第四个实参是房间状态:普通存档房按它取各自的差事账(#791)。 */
  ok(/npcQuestsOf\(userId: string\): Record<string, QuestStatus> \| null \{\s*if \(!this\.members\.has\(userId\)\) return null;\s*return npcQuestStatesOf\(this\.id, userId, activeNpcs\(\), this\.state\);/.test(room),
    'room 读口:成员门 + 用调用者自己的 userId + 名册取 activeNpcs()');
});

report('WS-FND-284');

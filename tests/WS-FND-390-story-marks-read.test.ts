/**
 * WS-FND-390 · 新居民头顶标记的服务端读口 `npcStoryMarksOf`(L6 / G48,V4 / V7)。
 *
 * 缺口:L5 激活了 35 位居民 / 83 条差事,但 16 位新居民在线格式里没有 `quest` 字段,客户端 `staticQuestOffer` 第一行
 * `npc.quest === undefined ⇒ 不亮`,所以他们头顶永远没有叹号 / 问号,65 条新差事只能靠走近按 E 发现(G48)。
 * 客户端不持有差事表,「可接 / 待交」只能由服务端给:`npcStoryMarksOf(roomId, userId, npcs)` 返回
 *   a  有新差事可接(叹号)           d  relay 收话人手里有待送的信(问号)
 *   n  已接的 deliver / show,值 [物品id, 件数](客户端拿背包比,够了才亮问号)
 * 表空(默认 / 设计图世界)⇒ `null`;表非空 ⇒ 恒非 null(哪怕三组全空)。
 *
 * 本套件守:
 *   1    表空 ⇒ null
 *   2    空账本 + 真名册:恰 3 位新居民可接,顺序 = 名册序
 *   3-4  章节门 / requires:前置未齐 ⇒ 不亮(真函数、真 STORY_NPCS),前置齐了 ⇒ 亮
 *   5    旧居民兼发布者(11 位):旧差事未接 / 已接 ⇒ 新帧不出(归旧 `s` 管);旧差事已交 ⇒ 叹号
 *   6    relay:发布者只当发布者,收话人进 d(含自带旧差事的收话人);已交熄灭
 *   7    deliver / show 已接 ⇒ n,值是需求对;不读背包
 *   8    report:只进 a,永不进 d / n
 *   9    全部做完 ⇒ 非 null 且三组全空(握手首帧「清掉旧标记」靠它)
 *   10   只读:账本 JSON、账本条数前后相同;同输入同输出
 *   11   65 个账本状态的不变量扫描:三组互斥、都是名册里的人、d 都是 relay 收话人、n 的值都是真需求对
 *   12   与真 `NPC_TALK` 逐位对拍:a ⇒ 搭话得 ACCEPTED;d ⇒ 搭话交付;n ⇒ 缺料不交、带够才交
 *
 * ⚠️ 期望值不从被测实现取:居民 id、差事 id、需求对都是本文件里的字面量(来自真名册 / 真差事表的读数)。
 * ⚠️ `shared/testing/harness.ts` 的 `test()` 不等待 async,本文件全部同步。
 * ⚠️ 接口缺席(基线树)时用命名空间导入 + 运行时判存在,让每条判据各自变红,而不是整套件在链接期崩掉。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-390-story-marks-read.test.ts
 * 临时库只放 `/tmp/l6_390_<pid>`。
 */

import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import * as npcTalkMod from '../server/src/net/actions/npc_talk.ts';
import {
  forgetNpcTalk, npcTalkLedgerOf, npcTalkLedgerSize, setNpcTalkLedger,
} from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs, NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPCS, STORY_NPC_SPOTS } from '../server/src/npc/story_npcs.ts';
import { STORY_QUESTS } from '../server/src/npc/story_quest_data.ts';
import { resetStoryWiring, setStoryWiring } from '../server/src/npc/story_wiring.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const ROOM = 'r390';
const U = 'q390_u';

/* ───────────────────────── 读口(接口缺席 ⇒ 抛,让判据变红) ───────────────────────── */

interface Marks {
  readonly a: readonly string[];
  readonly d: readonly string[];
  readonly n: Readonly<Record<string, readonly [number, number]>>;
}
type MarksFn = (roomId: string, actorId: string, npcs: ReturnType<typeof activeNpcs>) => Marks | null;
const marksFn = (npcTalkMod as unknown as { npcStoryMarksOf?: MarksFn }).npcStoryMarksOf;

function marksAt(roomId: string, uid: string): Marks | null {
  if (marksFn === undefined) throw new Error('npcStoryMarksOf 没有从 npc_talk.ts 导出(接口缺席)');
  return marksFn(roomId, uid, activeNpcs());
}
function marksOf(quests: Record<string, QuestStatus>, uid = U, room = ROOM): Marks | null {
  setNpcTalkLedger(room, uid, { inventory: {}, quests });
  return marksAt(room, uid);
}

const wireStory = (): void => {
  setActiveNpcs([...OVERWORLD_NPCS, ...STORY_NPCS]);
  setStoryWiring({ table: STORY_QUESTS, spots: STORY_NPC_SPOTS });
};
wireStory();

const LEGACY = OVERWORLD_NPCS.filter((n) => n.quest !== undefined);
const LEGACY_IDS = LEGACY.map((n) => n.quest!.id);
const TABLE_IDS = STORY_QUESTS.map((q) => q.id);
const done = (ids: readonly string[], accepted: readonly string[] = []): Record<string, QuestStatus> => {
  const q: Record<string, QuestStatus> = {};
  for (const id of ids) q[id] = 'completed';
  for (const id of accepted) q[id] = 'accepted';
  return q;
};
const ALL_DONE = done([...LEGACY_IDS, ...TABLE_IDS]);
const inA = (m: Marks | null, id: string): boolean => m !== null && m.a.includes(id);
const inD = (m: Marks | null, id: string): boolean => m !== null && m.d.includes(id);
const inN = (m: Marks | null, id: string): boolean => m !== null && Object.hasOwn(m.n, id);
const inAny = (m: Marks | null, id: string): boolean => inA(m, id) || inD(m, id) || inN(m, id);

/* ───────────────────────── 1-11 纯读口(真名册 / 真差事表) ───────────────────────── */

test('FND390-1 表空(默认 / 设计图世界、没灌表的房间)⇒ null:一帧都不发的依据', () => {
  resetStoryWiring();
  try {
    eq(marksOf({}), null, '差事表为空 ⇒ null');
    eq(marksOf(ALL_DONE), null, '账本里有东西也一样:表空就是表空');
  } finally { wireStory(); }
});

test('FND390-2 空账本 + 真名册(35 位 / 65 条):恰 3 位新居民可接,顺序 = 名册序;relay 收话人 / deliver / show 都不在', () => {
  eq(activeNpcs().length, 35, '前提:名册 35 位');
  eq(STORY_QUESTS.length, 65, '前提:差事表 65 条');
  eq(marksOf({}), { a: ['npc_postman', 'npc_painter', 'npc_watchman'], d: [], n: {} },
    '邮差(post1 relay)、画师(main1 show)、更夫(main2 relay)是仅有的无前置发布者');
});

test('FND390-3 章节门:牧羊娃空账本被门 A 挡住不亮;门 A 开(quest_town_main3 已交)后亮', () => {
  eq(inAny(marksOf({}), 'npc_shepherd'), false, '空账本:门 A 没开');
  eq(inA(marksOf(done(['quest_town_main1'])), 'npc_shepherd'), false, '只交了 main1:门 A 仍没开');
  eq(inA(marksOf(done(['quest_town_main3'])), 'npc_shepherd'), true, '门 A 开:牧羊娃有新差事可接');
});

test('FND390-4 requires 差事 id:画师的 quest_town_main3 要 main1 + main2 + quest_first_pick 全交 —— 前置未齐 ⇒ 不亮(真函数,不是 main1 仍可接的假阳性),前置齐了 ⇒ 亮', () => {
  const painter = (q: Record<string, QuestStatus>): Marks | null => marksOf(q);
  eq(inAny(painter(done(['quest_town_main1'])), 'npc_painter'), false, 'main1 已交,main2 / first_pick 未交 ⇒ 不亮');
  eq(inAny(painter(done(['quest_town_main1', 'quest_town_main2'])), 'npc_painter'), false, 'main1 + main2 已交,first_pick 未交 ⇒ 不亮');
  eq(inAny(painter(done(['quest_town_main1', 'quest_first_pick'])), 'npc_painter'), false, 'first_pick 交了但 main2 没交 ⇒ 不亮');
  eq(inA(painter(done(['quest_town_main1', 'quest_town_main2', 'quest_first_pick'])), 'npc_painter'), true, '三项前置全交 ⇒ 亮叹号(report)');
});

test('FND390-5 旧居民兼发布者(11 位):旧差事未接 / 已接 ⇒ 新帧不出(旧单槽排队首,归旧 `s` 管);旧差事已交 ⇒ 新差事可接', () => {
  const givers = LEGACY.filter((n) => STORY_QUESTS.some((q) => q.giver === n.id));
  eq(givers.length, 11, '前提:11 位旧居民同时是新差事发布者');
  const bad: string[] = [];
  for (const n of givers) {
    const qid = n.quest!.id;
    const base = done([...LEGACY_IDS.filter((id) => id !== qid), ...STORY_QUESTS.filter((q) => q.giver !== n.id).map((q) => q.id)]);
    if (inAny(marksOf(base), n.id)) bad.push(`${n.id} 旧差事未接却进了新帧`);
    if (inAny(marksOf({ ...base, [qid]: 'accepted' }), n.id)) bad.push(`${n.id} 旧差事已接却进了新帧`);
    if (!inA(marksOf({ ...base, [qid]: 'completed' }), n.id)) bad.push(`${n.id} 旧差事已交、新差事该可接却没进 a`);
  }
  eq(bad, [], '11 位旧居民逐位核');
});

test('FND390-6 relay:发布者(更夫)接下后不在任何组,收话人(镇长)进 d;已交熄灭;收话人自带旧差事(厨娘)仍进 d(与搭话一致:relayDueAt 先于旧差事)', () => {
  const m = marksOf(done([], ['quest_town_main2']));
  eq(m, { a: ['npc_postman', 'npc_painter'], d: ['npc_mayor'], n: {} }, '更夫接下 main2:镇长进 d,更夫自己不亮');
  eq(inA(marksOf(done([], ['quest_town_main2'])), 'npc_mayor'), false, '收话人不进 a(relay 的叹号在发布者那里,不在收话人)');
  eq(inD(marksOf(done(['quest_town_main2'])), 'npc_mayor'), false, 'main2 已交 ⇒ 镇长熄灭');
  const post = marksOf(done([], ['quest_town_post1']));
  eq(post, { a: ['npc_painter', 'npc_watchman'], d: ['npc_cook'], n: {} }, '邮差接下 post1:厨娘(自带旧差事 quest_berry_tea)进 d');
  eq(inD(marksOf(done([], ['quest_town_post1', 'quest_berry_tea'])), 'npc_cook'), true, '厨娘旧差事也已接,仍是 d(问号压叹号)');
});

test('FND390-7 deliver / show 已接 ⇒ n,值 = 需求对 [物品id, 件数];服务端不读背包(同一账本给同一结果)', () => {
  const show = marksOf(done([], ['quest_town_main1']));
  eq(show?.n, { npc_painter: [121, 3] }, 'show:画师要露水甜莓(121)×3');
  eq(inA(show, 'npc_painter'), false, '已接的画师不再进 a');
  const deliver = marksOf(done(['quest_town_main3'], ['quest_meadow_main1']));
  eq(deliver?.n?.npc_shepherd, [118, 6], 'deliver:牧羊娃要 118 ×6');
  eq([inA(deliver, 'npc_shepherd'), inD(deliver, 'npc_shepherd')], [false, false], '已接的牧羊娃不进 a / d');
});

test('FND390-8 report:只进 a,永不进 d / n(搭话一次直接完成,没有「已接待交」态)', () => {
  const m = marksOf(done(['quest_town_main1', 'quest_town_main2', 'quest_first_pick']));
  eq([inA(m, 'npc_painter'), inD(m, 'npc_painter'), inN(m, 'npc_painter')], [true, false, false], '画师的 main3 是 report');
  const reports = STORY_QUESTS.filter((q) => q.kind === 'report');
  eq(reports.length, 10, '前提:10 条 report');
  const bad: string[] = [];
  for (let k = 0; k <= STORY_QUESTS.length; k += 1) {
    const m2 = marksOf(done(TABLE_IDS.slice(0, k)));
    for (const q of reports) if (inD(m2, q.giver) || (inN(m2, q.giver) && m2!.n[q.giver]![0] === 0)) bad.push(`${q.id}@${k}`);
  }
  eq(bad, [], 'report 发布者没有进 d,也没有出现伪需求对');
});

test('FND390-9 全部做完 ⇒ 非 null 且三组全空(握手首帧靠它把客户端旧标记整表清掉)', () => {
  eq(marksOf(ALL_DONE), { a: [], d: [], n: {} }, '全交 ⇒ {a:[], d:[], n:{}}');
});

test('FND390-10 只读:账本 JSON、账本条数前后相同;同输入同输出;没有账本的玩家不被「建账」', () => {
  const q = done(['quest_town_main1'], ['quest_town_main2']);
  setNpcTalkLedger(ROOM, U, { inventory: {}, quests: q });
  const before = JSON.stringify(npcTalkLedgerOf(ROOM, U));
  const size0 = npcTalkLedgerSize();
  const m1 = marksAt(ROOM, U);
  const m2 = marksAt(ROOM, U);
  eq(JSON.stringify(npcTalkLedgerOf(ROOM, U)), before, '账本 JSON 前后逐字相同');
  eq(npcTalkLedgerSize(), size0, '账本条数不变');
  eq(JSON.stringify(m1), JSON.stringify(m2), '同输入同输出');
  forgetNpcTalk(ROOM, 'q390_ghost');
  const size1 = npcTalkLedgerSize();
  eq(marksAt(ROOM, 'q390_ghost'), { a: ['npc_postman', 'npc_painter', 'npc_watchman'], d: [], n: {} }, '没有账本的玩家按空账本读');
  eq(npcTalkLedgerSize(), size1, '读一个没有账本的玩家不会给他建账');
});

test('FND390-11 不变量扫描(65 个「前 k 条已交」账本 × 是否接下第 k+1 条):三组互斥、都是名册里的人、d 都是 relay 收话人、n 的值都是真需求对', () => {
  const rosterIds = new Set(activeNpcs().map((n) => n.id));
  const relayTo = new Set(STORY_QUESTS.filter((q) => q.kind === 'relay').map((q) => q.to));
  const problems: string[] = [];
  for (let k = 0; k <= STORY_QUESTS.length; k += 1) {
    for (const accept of [false, true]) {
      if (accept && k === STORY_QUESTS.length) continue;
      const q = done(TABLE_IDS.slice(0, k), accept ? [TABLE_IDS[k]!] : []);
      const m = marksOf(q);
      const tag = `k=${k}${accept ? '+acc' : ''}`;
      if (m === null) { problems.push(`${tag}:表非空却返回 null`); continue; }
      const ids = [...m.a, ...m.d, ...Object.keys(m.n)];
      if (new Set(ids).size !== ids.length) problems.push(`${tag}:同一居民出现在多个组 ${JSON.stringify(ids)}`);
      for (const id of ids) if (!rosterIds.has(id)) problems.push(`${tag}:${id} 不在名册里`);
      for (const id of m.d) if (!relayTo.has(id)) problems.push(`${tag}:${id} 进了 d 却不是任何 relay 的收话人`);
      for (const [id, v] of Object.entries(m.n)) {
        const real = STORY_QUESTS.some((s) => s.giver === id && s.need !== undefined && s.need.itemId === v[0] && s.need.count === v[1]);
        if (!real || !Number.isInteger(v[0]) || !Number.isInteger(v[1]) || v[1] <= 0) problems.push(`${tag}:${id} 的需求对 ${JSON.stringify(v)} 不是真差事的需求`);
      }
    }
  }
  eq(problems, [], '扫描 131 个状态');
});

/* ───────────────────────── 12 与真 NPC_TALK 逐位对拍 ───────────────────────── */

const TMP_ROOT = ((): string => {
  const dir = `/tmp/l6_390_${process.pid}`;
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };
type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
const eff = (o: Out): Record<string, unknown> => (o.effect ?? {}) as Record<string, unknown>;

function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
}
let grantSeq = 0;
function boot(db: SqliteDb) {
  const a = assemble({ overworld: true, mobs: false, db, clock: fixedClock(T0) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const talk = (uid: string, npcId: string): Out => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
    rt.step(null);
    return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId });
  };
  const give = (uid: string, itemId: number, count: number): void => {
    grantSeq += 1;
    const src = `t:q390_${grantSeq}`;
    rt.grantItemSource(uid, src);
    const r = rt.applyInventory(uid, { ops: [{ itemId, delta: count, source: src }] });
    if (!r.allowed) throw new Error(`发料被拒 ${itemId}×${count}:${String(r.rejectCode)}`);
  };
  return { rt, roomId, talk, give, shutdown: (leavers: readonly string[]): void => { for (const u of leavers) rt.leave(u); rt.close(); db.close(); } };
}

test('FND390-12 ★ 与真 NPC_TALK 逐位对拍:a ⇒ 搭话得 ACCEPTED;d ⇒ 搭话交付;n ⇒ 缺料不交、带够才交;交完熄灭', () => {
  const u = 'q390_12';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const r = boot(db);
  try {
    r.rt.join({ userId: u });
    r.rt.step(null);
    const m0 = marksAt(r.roomId, u);
    eq(m0, { a: ['npc_postman', 'npc_painter', 'npc_watchman'], d: [], n: {} }, '真房间、新玩家:与纯读口 2 号同形');
    for (const id of m0!.a) {
      const f = eff(r.talk(u, id));
      eq([id, f.accepted, f.questNow], [id, true, 'accepted'], `a ⇒ 搭话得 ACCEPTED(${id})`);
    }
    const m1 = marksAt(r.roomId, u);
    eq(m1, { a: [], d: ['npc_mayor', 'npc_cook'], n: { npc_painter: [121, 3] } }, '三位都接下后:两位收话人进 d(名册序:镇长在厨娘前),画师进 n');
    for (const id of m1!.d) {
      const f = eff(r.talk(u, id));
      eq([id, f.turnedIn, f.questNow], [id, true, 'completed'], `d ⇒ 搭话交付(${id})`);
    }
    const short = eff(r.talk(u, 'npc_painter'));
    eq([short.turnedIn, short.questNow], [undefined, 'accepted'], 'n ⇒ 没带料搭话:不交(NOT_ENOUGH_ITEMS),仍是已接');
    eq(marksAt(r.roomId, u)?.n, { npc_painter: [121, 3] }, '服务端不看背包:缺料时 n 仍在(客户端拿背包比)');
    r.give(u, 121, 3);
    const full = eff(r.talk(u, 'npc_painter'));
    eq([full.turnedIn, full.questNow], [true, 'completed'], 'n ⇒ 带够才交');
    const end = marksAt(r.roomId, u);
    eq([end!.d, end!.n, inAny(end, 'npc_painter')], [[], {}, false], '交完:d / n 清空,画师不再亮(main3 前置 quest_first_pick 未交)');
  } finally { r.shutdown([u]); forgetNpcTalk(r.roomId, u); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
forgetNpcTalk(ROOM, U);
forgetNpcTalk(ROOM, 'q390_ghost');
resetStoryWiring();
setActiveNpcs(NPCS);
report('WS-FND-390');

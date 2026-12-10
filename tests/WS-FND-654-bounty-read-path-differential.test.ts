/**
 * WS-FND-654 · 悬赏读路径的随机对拍:新读口 / `nextQuestId` / `proposeOne` 的跳过判定,对「旧口径」逐世界逐位相同。
 *
 * 为什么存在:650 用手挑的场景钉金值,652 用手挑的边界钉读口契约;手挑的场景总会漏掉「几个怪因素同时出现」的组合
 * (异形 id + 别房间行 + 主线行 + 空到期 + 终态在册混合)。这里用固定种子随机生成预置行集,逐世界对拍,
 * 旧口径一律是「`listQuests(roomId)` 全读后在 JS 里现算」(改造前 `proposeOne` / `nextQuestId` 的写法,内嵌在本文件里):
 *  1 新读口 `dynamicQuestStats` 的三个字段 = 旧口径现算的三个量(内存与 `node:sqlite` 各一遍);
 *  2 `nextQuestId` = 内嵌的旧实现;
 *  3 `proposeOne` 的跳过判定:旧口径算出 ROOM_FULL / GAP 时必须同样返回,算出两者都不是时必须不返回这两个;
 *    发布成功时单号必须等于旧口径的「下一个序号」;
 *  4 内存与 SQLite 两个实现对同一世界的 `proposeOne` 结果签名相同。
 * 种子项里的 `dynamic.length` 不能在不复制整个提案器的前提下对拍,它由 650 的金值钉住(同一固定种子下发出的单)。
 *
 * 红绿:基线上新读口不存在,1 红;2、3、4 基线本来就绿(行为没改),它们的牙只靠变异。
 *
 * 不联网、不起服务;随机流用 `shared/testing/harness.ts` 的 `mulberry32`,同一份代码每次跑出同一批世界。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-654-bounty-read-path-differential.test.ts`(tsx 加载口径见 `/root/review/.tools/cpv2_driver.sh`)
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type { LivingWorldStore, NpcRow, QuestRow, QuestStatus } from '../server/src/npc/livingworld_types.ts';
import { BOUNTY_TTL_MS, MAX_OPEN_PER_ROOM, MIN_POST_GAP_MS, proposeOne, type ProposeOutcome } from '../server/src/quests/bounty_proposer.ts';
import { nextQuestId } from '../server/src/quests/dynamic_quest.ts';

const ROOM = 'r1';
const PREFIX = `dyn_${ROOM}_`;
const PLANK = 151;
const NOW0 = 8_000_000;
const WORLDS = 240;
const NPCS = ['npc_a', 'npc_b', 'npc_c', 'npc_d'];
const OPEN: readonly QuestStatus[] = ['POSTED', 'ACCEPTED', 'READY_TO_TURN_IN'];
const STATUSES: readonly QuestStatus[] = ['POSTED', 'ACCEPTED', 'READY_TO_TURN_IN', 'SETTLED', 'EXPIRED', 'CANCELLED'];

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};

interface Stats {
  dynamicCount: number;
  dynamicLastExpiresAt: number | null;
  maxSeq: number;
}

function npcRow(npcId: string): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 20, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

/* ── 随机预置行 ── */
const TAILS = ['abc', '00000003x', '1e3', '0x20', '99999999999999999999', '9', '10', '', '٣', '+7'];

function genRows(rng: () => number, now: number): QuestRow[] {
  const pickOf = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;
  const n = Math.floor(rng() * 15);
  /* 此世界「最近一次发布」距现在的距离 D:取在间隔闸的边界点(0、1、GAP-1、GAP、GAP+1)与远近两档上,
     让 GAP / 放行两种结局都有足够多的世界。锚行的 expiresAt - TTL = now - D;同房间、同来源的其它行到期都不晚于锚行,
     所以最近一次发布恰好落在 D 上;别的房间 / 主线行的到期不受这个约束(旧口径必须把它们滤掉,新读口也必须滤掉)。 */
  const D = pickOf([0, 1, MIN_POST_GAP_MS - 1, MIN_POST_GAP_MS, MIN_POST_GAP_MS + 1, 5 * MIN_POST_GAP_MS, 40 * MIN_POST_GAP_MS]);
  const anchorExp = now - D + BOUNTY_TTL_MS;
  const ids = new Set<string>();
  const rows: QuestRow[] = [];
  const pushRow = (id: string, room: string, dynamic: boolean, expiresAt: number | null): void => {
    if (ids.has(id)) return;
    ids.add(id);
    rows.push({
      questId: id, roomId: room, sourceType: dynamic ? 'NPC_DYNAMIC' : 'SCRIPTED_STORY',
      category: 'GATHER_DELIVER', issuerNpcId: dynamic ? pickOf([...NPCS, 'npc_zz', null]) : null, issuerLevel: 20,
      minPlayerLevel: rng() < 0.5 ? 1 : 30, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status: pickOf(STATUSES),
      objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {}, expiresAt,
    });
  };
  if (rng() < 0.8) pushRow(`${PREFIX}${String(1 + Math.floor(rng() * 40)).padStart(8, '0')}`, ROOM, true, anchorExp);
  for (let i = 0; i < n; i += 1) {
    const shape = rng();
    let id: string;
    if (shape < 0.55) id = `${PREFIX}${String(1 + Math.floor(rng() * 40)).padStart(8, '0')}`;
    else if (shape < 0.7) id = `${PREFIX}${pickOf(TAILS)}`;
    else if (shape < 0.8) id = `dyn_r2_${String(1 + Math.floor(rng() * 40)).padStart(8, '0')}`;
    else if (shape < 0.9) id = `dyn_r10_${String(1 + Math.floor(rng() * 40)).padStart(8, '0')}`;
    else id = `story_${1 + Math.floor(rng() * 30)}`;
    const dynamic = rng() < 0.75;
    const room = rng() < 0.85 ? ROOM : 'r2';
    /* 一成为空;进 lastPostMs 的行(本房间 + NPC_DYNAMIC)不晚于锚行,其余行的到期可以比锚行晚(用来抓「没滤房间 / 来源」) */
    const e = rng();
    const expiresAt = e < 0.1 ? null
      : dynamic && room === ROOM ? anchorExp - Math.floor(rng() * 40) * MIN_POST_GAP_MS - pickOf([0, 0, 1])
        : anchorExp + Math.floor(rng() * 3 * MIN_POST_GAP_MS);
    pushRow(id, room, dynamic, expiresAt);
  }
  return rows;
}

function build(kind: 'memory' | 'sqlite', rows: QuestRow[]): LivingWorldStore {
  const store = kind === 'memory'
    ? createMemoryLivingWorldStore()
    : createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:')));
  for (const id of NPCS) {
    store.upsertNpc(npcRow(id));
    store.adjustNpcItem(id, PLANK, 10);
  }
  for (const r of rows) store.upsertQuest(r);
  return store;
}

/* ── 旧口径(改造前的写法,逐行照抄,只把变量名改成本文件的) ── */
function oldNextQuestId(store: LivingWorldStore): string {
  let max = 0;
  for (const q of store.listQuests(ROOM)) {
    if (!q.questId.startsWith(PREFIX)) continue;
    const tail = q.questId.slice(PREFIX.length);
    if (!/^\d+$/.test(tail)) continue;
    const n = Number(tail);
    if (Number.isSafeInteger(n) && n > max) max = n;
  }
  return `${PREFIX}${String(max + 1).padStart(8, '0')}`;
}

function oldStats(store: LivingWorldStore): Stats {
  const all = store.listQuests(ROOM);
  const dynamic = all.filter((q) => q.sourceType === 'NPC_DYNAMIC');
  let last: number | null = null;
  for (const q of dynamic) if (q.expiresAt !== null && (last === null || q.expiresAt > last)) last = q.expiresAt;
  const id = oldNextQuestId(store);
  return { dynamicCount: dynamic.length, dynamicLastExpiresAt: last, maxSeq: Number(id.slice(PREFIX.length)) - 1 };
}

/** 旧 `proposeOne` 开头的两道闸:在册数与发布间隔。返回 null 表示两道都放行。 */
function oldGate(store: LivingWorldStore, nowMs: number): 'ROOM_FULL' | 'GAP' | null {
  const dynamic = store.listQuests(ROOM).filter((q) => q.sourceType === 'NPC_DYNAMIC');
  const open = dynamic.filter((q) => OPEN.includes(q.status));
  if (open.length >= MAX_OPEN_PER_ROOM) return 'ROOM_FULL';
  let lastPostMs = Number.NEGATIVE_INFINITY;
  for (const q of dynamic) if (q.expiresAt !== null) lastPostMs = Math.max(lastPostMs, q.expiresAt - BOUNTY_TTL_MS);
  return nowMs - lastPostMs < MIN_POST_GAP_MS ? 'GAP' : null;
}

function sigOf(out: ProposeOutcome): string {
  if (!out.posted) return `SKIP:${out.skipped}:${JSON.stringify(out.rejected)}`;
  const q = out.quest;
  return [q.questId, q.issuerNpcId, JSON.stringify(q.rewards), JSON.stringify(q.objectives), q.minPlayerLevel, q.expiresAt].join('|');
}

function statsOf(store: LivingWorldStore): Stats {
  const fn = (store as unknown as { dynamicQuestStats?: (r: string, p: string) => Stats }).dynamicQuestStats;
  if (typeof fn !== 'function') throw new Error('读口缺失:LivingWorldStore.dynamicQuestStats 不存在');
  return fn.call(store, ROOM, PREFIX);
}

/* ── 先同步收集,再同步断言(harness 的 test() 不等 async) ── */
const rng = mulberry32(0x654);
interface World {
  rows: QuestRow[];
  now: number;
}
const worlds: World[] = [];
for (let i = 0; i < WORLDS; i += 1) {
  const nowPick = rng();
  const now = nowPick < 0.4 ? NOW0 : nowPick < 0.7 ? NOW0 + Math.floor(rng() * 3) * MIN_POST_GAP_MS + (rng() < 0.5 ? 0 : -1)
    : NOW0 + Math.floor(rng() * 60) * MIN_POST_GAP_MS;
  worlds.push({ rows: genRows(rng, now), now });
}

test('FND654-0 世界生成有覆盖力:三种闸结局(ROOM_FULL / GAP / 放行)都有足够多的世界', () => {
  const tally: Record<string, number> = { ROOM_FULL: 0, GAP: 0, PASS: 0 };
  for (const w of worlds) tally[oldGate(build('memory', w.rows), w.now) ?? 'PASS'] += 1;
  for (const k of Object.keys(tally)) ok((tally[k] ?? 0) >= 15, `结局 ${k} 只有 ${tally[k]} 个世界(共 ${WORLDS}),对拍没有覆盖力`);
});

test('FND654-1 新读口 dynamicQuestStats = 旧口径现算的三个量(内存 / node:sqlite,逐世界)', () => {
  for (const kind of ['memory', 'sqlite'] as const) {
    worlds.forEach((w, i) => {
      const store = build(kind, w.rows);
      eq(statsOf(store), oldStats(store), `${kind} 世界 ${i}:新读口与旧口径不同`);
    });
  }
});

test('FND654-2 nextQuestId = 内嵌的旧实现(内存 / node:sqlite,逐世界)', () => {
  for (const kind of ['memory', 'sqlite'] as const) {
    worlds.forEach((w, i) => {
      const store = build(kind, w.rows);
      eq(nextQuestId(store, ROOM), oldNextQuestId(store), `${kind} 世界 ${i}:nextQuestId 与旧实现不同`);
    });
  }
});

test('FND654-3 proposeOne 的两道闸与旧口径一致;发布成功时单号 = 旧口径的下一个序号', () => {
  let posted = 0;
  let taken = 0;
  for (const kind of ['memory', 'sqlite'] as const) {
    worlds.forEach((w, i) => {
      const store = build(kind, w.rows);
      const gate = oldGate(store, w.now);
      const wantId = oldNextQuestId(store);
      let out: ProposeOutcome;
      try {
        out = proposeOne(store, ROOM, 7, w.now);
      } catch (e) {
        /* 别的房间的行占了本房间前缀下的 id:questId 全局唯一而 nextQuestId 只看本房间,旧口径同样撞 QUEST_ID_TAKEN。
           新口径必须在同一批世界里撞同一个错,且被占的正是旧口径算出的下一个 id。 */
        eq(e instanceof Error ? e.message : String(e), 'QUEST_ID_TAKEN', `${kind} 世界 ${i}:抛了 QUEST_ID_TAKEN 以外的错`);
        ok(gate === null, `${kind} 世界 ${i}:旧口径的闸是 ${gate},不该走到发布`);
        ok(store.getQuest(wantId) !== null, `${kind} 世界 ${i}:撞 id 时旧口径的下一个 id ${wantId} 应已被别的房间的行占着`);
        taken += 1;
        return;
      }
      const tag = out.posted ? 'POSTED' : out.skipped;
      if (gate !== null) eq(tag, gate, `${kind} 世界 ${i}:旧口径的闸是 ${gate},实际 ${tag}`);
      else ok(tag !== 'ROOM_FULL' && tag !== 'GAP', `${kind} 世界 ${i}:旧口径放行,实际被 ${tag} 挡住`);
      if (out.posted) {
        posted += 1;
        eq(out.quest.questId, wantId, `${kind} 世界 ${i}:发布的单号与旧口径的下一个序号不同`);
      }
    });
  }
  ok(posted >= 30, `对拍里真正发出的单只有 ${posted} 张,发布路径没有覆盖力(撞 id 的世界 ${taken} 个)`);
});

/** 抛错也是结局:两个实现必须抛同一个错(QUEST_ID_TAKEN 与别的房间行撞 id 是合法的旧口径结局)。 */
function outcomeOf(store: LivingWorldStore, now: number): string {
  try {
    return sigOf(proposeOne(store, ROOM, 7, now));
  } catch (e) {
    return `THROW:${e instanceof Error ? e.message : String(e)}`;
  }
}

test('FND654-4 内存与 node:sqlite 两个实现对同一世界的 proposeOne 结局(含抛错)相同', () => {
  worlds.forEach((w, i) => {
    const mem = outcomeOf(build('memory', w.rows), w.now);
    const sql = outcomeOf(build('sqlite', w.rows), w.now);
    eq(sql, mem, `世界 ${i}:两个实现的结局不同`);
  });
});

report('WS-FND-654');

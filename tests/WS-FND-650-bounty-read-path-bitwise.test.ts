/**
 * WS-FND-650 · 悬赏读路径改造前后行为逐位不变(`proposeOne` / `nextQuestId`)。
 *
 * 为什么存在:`proposeOne` 把「历史动态任务数」混进随机种子(`dynamic.length`),`nextQuestId` 的序号口径是
 * 「本房间前缀下纯十进制数字尾巴的数值最大值 + 1」。读路径从「全表 `listQuests(roomId)`」改成「按状态读 + 聚合读口」时,
 * 任何一个量差一位,同一份存档就会发出另一张单、或把 id 排错 ⇒ 既有回放漂移。
 *
 * 判据怎么来的:`GOLDEN` 是在**改造前的基线树**上跑出来的(`QFIX650_RECORD=1` 打印),原样贴进来;
 * 之后每次运行都要求内存实现与 SQLite 实现各自算出的签名都等于它。预置行覆盖:三种终态 / 三种在册状态、
 * 两种 `sourceType`、`expiresAt` 为空与非空、别的房间的行、异形 id、间隔恰好差 1 毫秒与恰好等于。
 *
 * 诚实说明:这套判据在改造前的基线上本来就是绿的(行为没变),它的牙只靠变异(`qfix_mutate.py`:改比较符、
 * 改状态过滤、改计数口径、改种子项、改序号口径,都要变红),不靠「基线红」。
 *
 * 不联网、不起服务;SQLite 用 `node:sqlite` 内存库。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-650-bounty-read-path-bitwise.test.ts`(tsx 加载口径见 `/root/review/.tools/cpv2_driver.sh`)
 */
import { createHash } from 'node:crypto';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type { LivingWorldStore, NpcRow, QuestRow, QuestStatus } from '../server/src/npc/livingworld_types.ts';
import { BOUNTY_TTL_MS, MIN_POST_GAP_MS, proposeOne, type ProposeOutcome } from '../server/src/quests/bounty_proposer.ts';
import { nextQuestId } from '../server/src/quests/dynamic_quest.ts';

const ROOM = 'r1';
const NOW = 5_000_000;
const PLANK = 151;
const GAP = MIN_POST_GAP_MS;
const TTL = BOUNTY_TTL_MS;
const HIGH = 30;
const NPCS = ['npc_a', 'npc_b', 'npc_c', 'npc_d'];

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};

function npcRow(npcId: string): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 20, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

interface RowSpec {
  id: string;
  st: QuestStatus;
  exp: number | null;
  src?: QuestRow['sourceType'];
  issuer?: string | null;
  room?: string;
  minLv?: number;
}

function row(r: RowSpec): QuestRow {
  return {
    questId: r.id, roomId: r.room ?? ROOM, sourceType: r.src ?? 'NPC_DYNAMIC', category: 'GATHER_DELIVER',
    issuerNpcId: r.issuer === undefined ? null : r.issuer, issuerLevel: 20, minPlayerLevel: r.minLv ?? 1, difficultyValue: 0,
    rewardValue: 0, maxRewardTier: 1, status: r.st, objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] },
    acceptedBy: null, progress: {}, expiresAt: r.exp,
  };
}

const rid = (n: number): string => `dyn_r1_${String(n).padStart(8, '0')}`;
/** 「在 t 时刻发布」的那一行的 expiresAt。 */
const postedAt = (t: number): number => t + TTL;

interface Scenario {
  name: string;
  rows: RowSpec[];
}

const SCENARIOS: Scenario[] = [
  { name: 'empty', rows: [] },
  {
    name: 'hist12',
    rows: Array.from({ length: 12 }, (_, i) => ({ id: rid(i + 1), st: 'SETTLED' as const, exp: 1_000 + i + 1 })),
  },
  {
    name: 'terminal_mix',
    rows: [
      { id: rid(1), st: 'SETTLED', exp: postedAt(NOW - 5 * GAP), issuer: 'npc_a' },
      { id: rid(2), st: 'EXPIRED', exp: null, issuer: 'npc_b' },
      { id: rid(3), st: 'CANCELLED', exp: postedAt(NOW - 40 * GAP), issuer: 'npc_c' },
      { id: rid(4), st: 'SETTLED', exp: postedAt(NOW - 9 * GAP), issuer: 'npc_a' },
    ],
  },
  {
    name: 'scripted_ignored',
    rows: [
      { id: 'story_1', st: 'SETTLED', exp: postedAt(NOW), src: 'SCRIPTED_STORY' },
      { id: rid(4), st: 'SETTLED', exp: null, src: 'SCRIPTED_STORY' },
      { id: rid(2), st: 'SETTLED', exp: postedAt(NOW - 20 * GAP), issuer: 'npc_a' },
    ],
  },
  {
    name: 'other_room',
    rows: [
      { id: 'dyn_r2_00000001', st: 'POSTED', exp: postedAt(NOW), issuer: 'npc_a', room: 'r2' },
      { id: 'dyn_r2_00000002', st: 'SETTLED', exp: postedAt(NOW), issuer: 'npc_b', room: 'r2' },
      { id: rid(1), st: 'SETTLED', exp: postedAt(NOW - 30 * GAP), issuer: 'npc_c' },
    ],
  },
  { name: 'gap_edge', rows: [{ id: rid(1), st: 'SETTLED', exp: postedAt(NOW - GAP + 1), issuer: 'npc_a' }] },
  { name: 'gap_exact', rows: [{ id: rid(1), st: 'SETTLED', exp: postedAt(NOW - GAP), issuer: 'npc_a' }] },
  { name: 'open1_newbie', rows: [{ id: rid(1), st: 'POSTED', exp: postedAt(NOW - 10 * GAP), issuer: 'npc_a', minLv: 1 }] },
  {
    name: 'open2_high_needs_newbie',
    rows: [
      { id: rid(1), st: 'POSTED', exp: postedAt(NOW - 10 * GAP), issuer: 'npc_a', minLv: HIGH },
      { id: rid(2), st: 'ACCEPTED', exp: postedAt(NOW - 11 * GAP), issuer: 'npc_b', minLv: HIGH },
    ],
  },
  {
    name: 'open2_has_newbie',
    rows: [
      { id: rid(1), st: 'POSTED', exp: postedAt(NOW - 10 * GAP), issuer: 'npc_a', minLv: HIGH },
      { id: rid(2), st: 'POSTED', exp: postedAt(NOW - 11 * GAP), issuer: 'npc_b', minLv: 1 },
    ],
  },
  {
    name: 'open3_full',
    rows: [
      { id: rid(1), st: 'POSTED', exp: postedAt(NOW - 10 * GAP), issuer: 'npc_a' },
      { id: rid(2), st: 'ACCEPTED', exp: postedAt(NOW - 11 * GAP), issuer: 'npc_b' },
      { id: rid(3), st: 'READY_TO_TURN_IN', exp: postedAt(NOW - 12 * GAP), issuer: 'npc_c' },
    ],
  },
  { name: 'open_pastdue_still_open', rows: [{ id: rid(1), st: 'POSTED', exp: NOW - 5, issuer: 'npc_a', minLv: HIGH }] },
  {
    name: 'terminal_issuer_not_busy',
    rows: [
      { id: rid(1), st: 'SETTLED', exp: postedAt(NOW - 10 * GAP), issuer: 'npc_a' },
      { id: rid(2), st: 'EXPIRED', exp: postedAt(NOW - 12 * GAP), issuer: 'npc_b' },
      { id: rid(3), st: 'POSTED', exp: postedAt(NOW - 11 * GAP), issuer: 'npc_c', minLv: HIGH },
    ],
  },
  {
    name: 'weird_ids',
    rows: [
      'dyn_r1_abc', 'dyn_r1_00000007', 'dyn_r10_00000050', 'story_9', 'dyn_r1_', 'dyn_r1_00000003x', 'story_9999', 'dyn_r1_1e3',
      'dyn_r1_0x20', 'dyn_r1_9', 'dyn_r1_10', 'dyn_r1_99999999999999999999',
    ].map((id) => ({ id, st: 'SETTLED' as const, exp: postedAt(NOW - 25 * GAP), src: 'SCRIPTED_STORY' as const })),
  },
];

/** 同一份预置行 → 一次 `nextQuestId` + 一串 `proposeOne`(连发 5 次,看发布顺序、单号、间隔判定)的文本签名。 */
function sigOf(out: ProposeOutcome): string {
  if (!out.posted) return `SKIP:${out.skipped}:${JSON.stringify(out.rejected)}`;
  const q = out.quest;
  return [
    q.questId, q.issuerNpcId, JSON.stringify(q.rewards), JSON.stringify(q.objectives), q.minPlayerLevel, q.difficultyValue,
    q.rewardValue, q.maxRewardTier, q.expiresAt,
  ].join('|');
}

type Engine = () => LivingWorldStore;
const ENGINES: Record<string, Engine> = {
  memory: () => createMemoryLivingWorldStore(),
  sqlite: () => createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:'))),
};

function worldOf(engine: Engine, rows: RowSpec[]): LivingWorldStore {
  const store = engine();
  for (const id of NPCS) {
    store.upsertNpc(npcRow(id));
    store.adjustNpcItem(id, PLANK, 10);
  }
  for (const r of rows) store.upsertQuest(row(r));
  return store;
}

const SEEDS = [1, 7, 3, 11];
const NOWS = [NOW, NOW + 7 * GAP + 11, NOW + TTL + 5 * GAP];

function scenarioSig(engine: Engine, sc: Scenario): string {
  const lines: string[] = [];
  for (const seed of SEEDS) {
    for (const now of NOWS) {
      const w = worldOf(engine, sc.rows);
      lines.push(`seed${seed}@${now - NOW}:next=${nextQuestId(w, ROOM)}`);
      for (let i = 0; i < 5; i += 1) lines.push(sigOf(proposeOne(w, ROOM, seed, now + i * GAP)));
      lines.push(`after=${nextQuestId(w, ROOM)}`);
    }
  }
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

/** 在改造前的基线树上录下来的金值(QFIX650_RECORD=1 打印)。 */
const GOLDEN: Record<string, string> = {
  empty: 'd0ab79a54e77003b',
  hist12: 'b689a3e4d70c6876',
  terminal_mix: '3e410c22ee5737c8',
  scripted_ignored: '1426da7258edb796',
  other_room: 'e4323855b3e4384a',
  gap_edge: '8c00c1523821615a',
  /* 与 other_room 同值是对的:两者都是「本房间恰 1 条历史动态行、已不在 GAP 内」,种子与序号输入相同。 */
  gap_exact: 'e4323855b3e4384a',
  open1_newbie: '7843e7448d614bda',
  open2_high_needs_newbie: '72effa72086d2419',
  open2_has_newbie: 'a36836c444a5bd05',
  open3_full: '9b4e268fef2227aa',
  open_pastdue_still_open: '380e2396ca16d712',
  terminal_issuer_not_busy: 'c0411bc11c371aa3',
  weird_ids: '9193cf0a9f39583d',
};

const record: Record<string, string> = {};
for (const sc of SCENARIOS) {
  const mem = scenarioSig(ENGINES['memory']!, sc);
  const sql = scenarioSig(ENGINES['sqlite']!, sc);
  record[sc.name] = mem;
  test(`FND650-${sc.name} 固定种子 × 预置行:内存 / SQLite 两种实现的签名相同,且等于改造前录下的金值`, () => {
    eq(sql, mem, `${sc.name}:SQLite 与内存实现的签名不同`);
    eq(mem, GOLDEN[sc.name], `${sc.name}:签名漂移 ⇒ 读路径改造改变了 proposeOne / nextQuestId 的行为`);
  });
}

test('FND650-covers 预置矩阵确实覆盖到「发得出单」「ROOM_FULL」「GAP」三种结局(判据要有覆盖力)', () => {
  const seen = new Set<string>();
  for (const sc of SCENARIOS) {
    for (const now of NOWS) {
      const out = proposeOne(worldOf(ENGINES['memory']!, sc.rows), ROOM, 1, now);
      seen.add(out.posted ? 'POSTED' : out.skipped);
    }
  }
  for (const k of ['POSTED', 'ROOM_FULL', 'GAP']) ok(seen.has(k), `矩阵没有覆盖到结局 ${k}(实际:${[...seen].join(',')})`);
  ok(Object.keys(GOLDEN).length === SCENARIOS.length, `金值条数 ${Object.keys(GOLDEN).length} 与场景数 ${SCENARIOS.length} 不符`);
});

/* 没有历史动态行时「最近一次发布」是 -Infinity,不是 0:钟在 0 / 1 / GAP-1 毫秒这种极早时刻也不被间隔闸挡住。
   上面所有场景的钟都 >= NOW(500 万毫秒),区分不出「取 0」与「取 -Infinity」(变异 P08 因此存活过一次,补这条)。
   只有主线行(到期非空)也一样:主线行不算动态发布,不进最近发布时间。 */
const EARLY_NOWS = [0, 1, GAP - 1];
for (const kind of ['memory', 'sqlite'] as const) {
  test(`FND650-early_clock-${kind} 无历史动态行时极早的钟也发得出单(lastPostMs 是 -Infinity,不是 0)`, () => {
    for (const now of EARLY_NOWS) {
      const empty = proposeOne(worldOf(ENGINES[kind]!, []), ROOM, 7, now);
      ok(empty.posted, `${kind}@${now}:空表却被挡住了:${empty.posted ? '' : empty.skipped}`);
      const storyOnly = proposeOne(
        worldOf(ENGINES[kind]!, [{ id: 'story_1', st: 'SETTLED', exp: now + TTL, src: 'SCRIPTED_STORY' }]), ROOM, 7, now,
      );
      ok(storyOnly.posted, `${kind}@${now}:只有主线行却被挡住了:${storyOnly.posted ? '' : storyOnly.skipped}`);
    }
  });
}

if (process.env['QFIX650_RECORD'] === '1') console.log(`RECORD ${JSON.stringify(record)}`);

report('WS-FND-650');

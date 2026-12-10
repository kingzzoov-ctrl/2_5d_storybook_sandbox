/**
 * WS-FND-651 · 悬赏读路径不随 `quests` 总行数线性增长(`proposeOne` / `nextQuestId`)。
 *
 * 为什么存在:`quests` 表只增不减,而 `proposeOne` 开头的 `listQuests(roomId)` 与 `nextQuestId` 的 `listQuests(roomId)`
 * 都是「读全部历史」:SQLite 实现要把每行三列 JSON 解析、建对象、排序,整个过程在世界 tick 里同步执行(`bounty_pump`
 * 每 120 秒无条件调一次)。合成 26.28 万行时单次约 3.7 秒(spill 第 6 节,合成行、单次、带噪)。
 *
 * 判据不数耗时(机器负载 11~17,耗时断言必偶红),只数「读口被调了几次、多少行穿过了读口」:
 *  1 不得再调不带 status 的 `listQuests`(两个函数各自都不得);
 *  2 带 status 的 `listQuests` 至多 3 次(在册三状态各 1 次,与 `expireDue` 同形);
 *  3 经 `listQuests` 返回的行数、以及 SQLite 连接上 `FROM quests` 语句交出的行数,与预置总行数无关
 *    (200 行与 1 万行必须一样)。
 *
 * 红绿:改造前的基线上,1 与 3 红(无状态全表读返回 N 行);改造后绿。读口调用计数不依赖耗时,所以不偶红。
 *
 * 诚实边界:本判据只钉「穿过读口的行数」不随 N 增长,不钉 SQLite 内部扫描的耗时 ——
 * 聚合读口在引擎内部仍是一次 O(N) 扫描(没有覆盖 source_type / expires_at 的索引,新增索引属 schema 变更,不在本车道),
 * 它只是不再解析 JSON、不再建对象、不再排序。耗时随 N 的读数在 findings 里另列,标 [我跑了] 带噪。
 *
 * 不联网、不起服务;SQLite 用 `node:sqlite` 内存库。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-651-bounty-read-not-linear.test.ts`(tsx 加载口径见 `/root/review/.tools/cpv2_driver.sh`)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type { LivingWorldStore, NpcRow, QuestRow, QuestStatus } from '../server/src/npc/livingworld_types.ts';
import { BOUNTY_TTL_MS, MIN_POST_GAP_MS, proposeOne } from '../server/src/quests/bounty_proposer.ts';
import { nextQuestId } from '../server/src/quests/dynamic_quest.ts';

const ROOM = 'r1';
const PLANK = 151;
const SMALL = 200;
const LARGE = 10_000;
/** 预置行都早已结算且早已过了间隔:`proposeOne` 必须发得出单,否则测不到完整路径。 */
const NOW = 900_000_000;

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};

function npcRow(npcId: string): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 20, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

function settled(i: number): QuestRow {
  return {
    questId: `dyn_${ROOM}_${String(i).padStart(8, '0')}`, roomId: ROOM, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER',
    issuerNpcId: 'npc_a', issuerLevel: 20, minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1,
    status: 'SETTLED', objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null,
    progress: {}, expiresAt: 1_000 + i,
  };
}

function seed(store: LivingWorldStore, n: number): void {
  for (const id of ['npc_a', 'npc_b', 'npc_c', 'npc_d']) {
    store.upsertNpc(npcRow(id));
    store.adjustNpcItem(id, PLANK, 10);
  }
  store.atomic(() => {
    for (let i = 1; i <= n; i += 1) store.upsertQuest(settled(i));
  });
}

interface ListCall {
  status: QuestStatus | undefined;
  rows: number;
}

/** 数 `listQuests` 的调用与返回行数;其余方法原样透传(展开 `...inner`,与 267 的 `counting` 同写法)。 */
function counting(inner: LivingWorldStore): { store: LivingWorldStore; calls: ListCall[] } {
  const calls: ListCall[] = [];
  const store: LivingWorldStore = {
    ...inner,
    listQuests: (room, status) => {
      const rows = inner.listQuests(room, status);
      calls.push({ status, rows: rows.length });
      return rows;
    },
  };
  return { store, calls };
}

/** 数 SQLite 连接上 `FROM quests` 语句交出的行数:穿过驱动边界的行数才是「物化成本」的直接度量。 */
function probe(inner: SqlConnection): { conn: SqlConnection; rows: { n: number } } {
  const rows = { n: 0 };
  const isQuests = (sql: string): boolean => /\bFROM\s+quests\b/i.test(sql);
  const conn: SqlConnection = {
    exec: (sql) => inner.exec(sql),
    all: (sql, p) => {
      const r = inner.all(sql, p);
      if (isQuests(sql)) rows.n += r.length;
      return r;
    },
    get: (sql, p) => {
      const r = inner.get(sql, p);
      if (isQuests(sql) && r !== undefined) rows.n += 1;
      return r;
    },
    run: (sql, p) => inner.run(sql, p),
    transaction: (fn) => inner.transaction(fn),
    close: () => inner.close(),
  };
  return { conn, rows };
}

interface Reading {
  posted: boolean;
  postedId: string;
  proposeUnfiltered: number;
  proposeFiltered: number;
  proposeListRows: number;
  nextUnfiltered: number;
  nextFiltered: number;
  nextListRows: number;
  nextId: string;
  connRows: number;
}

function read(kind: 'memory' | 'sqlite', n: number): Reading {
  const p = probe(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:')));
  const inner = kind === 'memory' ? createMemoryLivingWorldStore() : createSqliteLivingWorldStore(p.conn);
  seed(inner, n);
  const { store, calls } = counting(inner);
  p.rows.n = 0;
  calls.length = 0;
  const out = proposeOne(store, ROOM, 7, NOW);
  const proposeCalls = calls.slice();
  const proposeConn = p.rows.n;
  calls.length = 0;
  p.rows.n = 0;
  const nextId = nextQuestId(store, ROOM);
  const nextCalls = calls.slice();
  return {
    posted: out.posted,
    postedId: out.posted ? out.quest.questId : '',
    proposeUnfiltered: proposeCalls.filter((c) => c.status === undefined).length,
    proposeFiltered: proposeCalls.filter((c) => c.status !== undefined).length,
    proposeListRows: proposeCalls.reduce((a, c) => a + c.rows, 0),
    nextUnfiltered: nextCalls.filter((c) => c.status === undefined).length,
    nextFiltered: nextCalls.filter((c) => c.status !== undefined).length,
    nextListRows: nextCalls.reduce((a, c) => a + c.rows, 0),
    nextId,
    // 连接行数只含 nextQuestId 这一段,proposeOne 那一段另记在 proposeConn,两段合起来断言。
    connRows: proposeConn + p.rows.n,
  };
}

for (const kind of ['memory', 'sqlite'] as const) {
  const small = read(kind, SMALL);
  const large = read(kind, LARGE);

  test(`FND651-${kind}-1 夹具前提:预置行早已结算、早过间隔 ⇒ proposeOne 真发出一张单,单号接在预置之后`, () => {
    ok(small.posted && large.posted, `proposeOne 没发出单(small=${small.posted} large=${large.posted}),测不到完整路径`);
    eq(small.postedId, `dyn_${ROOM}_${String(SMALL + 1).padStart(8, '0')}`, `${kind}:200 行预置后的单号`);
    eq(large.postedId, `dyn_${ROOM}_${String(LARGE + 1).padStart(8, '0')}`, `${kind}:1 万行预置后的单号`);
    eq(large.nextId, `dyn_${ROOM}_${String(LARGE + 2).padStart(8, '0')}`, `${kind}:发布之后 nextQuestId 接着 +1`);
  });

  test(`FND651-${kind}-2 proposeOne 与 nextQuestId 都不得再调不带 status 的 listQuests(读全部历史)`, () => {
    eq(large.proposeUnfiltered, 0, `${kind}:proposeOne 对 1 万行预置调了无状态过滤的全表读 ${large.proposeUnfiltered} 次`);
    eq(large.nextUnfiltered, 0, `${kind}:nextQuestId 对 1 万行预置调了无状态过滤的全表读 ${large.nextUnfiltered} 次`);
  });

  test(`FND651-${kind}-3 带 status 的 listQuests 至多 3 次(在册三状态各 1 次),nextQuestId 不再走 listQuests`, () => {
    ok(large.proposeFiltered <= 3, `${kind}:proposeOne 带状态的读 ${large.proposeFiltered} 次,超过 3 次`);
    eq(large.nextFiltered, 0, `${kind}:nextQuestId 不该再经 listQuests 取数`);
  });

  test(`FND651-${kind}-4 经 listQuests 物化的行数与预置总行数无关(200 行 = 1 万行)`, () => {
    eq(large.proposeListRows, small.proposeListRows, `${kind}:proposeOne 物化行数随总行数变化:${small.proposeListRows} → ${large.proposeListRows}`);
    eq(large.nextListRows, small.nextListRows, `${kind}:nextQuestId 物化行数随总行数变化:${small.nextListRows} → ${large.nextListRows}`);
  });

  if (kind === 'sqlite') {
    test('FND651-sqlite-5 SQLite 连接上 FROM quests 语句交出的行数与预置总行数无关(200 行 = 1 万行)', () => {
      eq(large.connRows, small.connRows, `穿过驱动边界的行数随总行数变化:${small.connRows} → ${large.connRows}`);
      ok(large.connRows < 100, `1 万行预置下穿过驱动边界的行数应是个小常数,实际 ${large.connRows}`);
    });
  }
}

// 引用 MIN_POST_GAP_MS / BOUNTY_TTL_MS 钉住「预置行早过间隔」的前提:NOW 必须远大于最大预置 expiresAt + TTL + GAP。
test('FND651-0 夹具常量:NOW 远在全部预置行的发布时刻 + 间隔之后(否则 GAP 会挡住发布、判据测不到读路径)', () => {
  ok(NOW - (1_000 + LARGE - BOUNTY_TTL_MS) >= MIN_POST_GAP_MS, 'NOW 与预置行太近,GAP 会挡住发布');
});

report('WS-FND-651');

/**
 * WS-FND-652 · 新读口 `LivingWorldStore.dynamicQuestStats(roomId, idPrefix)` 的契约(内存 / node:sqlite / better-sqlite3 对拍)。
 *
 * 为什么存在:`proposeOne` 的随机种子含「历史动态任务数」、间隔判定含「最近一次发布时间」,`nextQuestId` 取「前缀下纯十进制尾巴的数值最大值」。
 * 这三个量过去由 `listQuests(roomId)` 全读后在 JS 里现算;换成存储层的聚合读口后,三个量的口径必须与旧口径逐位相同,
 * 否则同一份存档会发出另一张单、或把 id 排错(既有回放漂移)。这里用「旧口径的参考实现」逐用例对拍,并钉几组手算的期望值。
 *
 * 口径(与旧代码逐字一致):
 *  - `dynamicCount`:本房间 `sourceType === 'NPC_DYNAMIC'` 的行数,**全部状态**(终态行也数),不数 SCRIPTED_STORY;
 *  - `dynamicLastExpiresAt`:同口径行里 `expiresAt` 非空者的最大值,没有则 `null`(0 与负数都是合法值,不是「没有」);
 *  - `maxSeq`:本房间**全部来源**的行里,`questId` 以 `idPrefix` 开头、尾巴匹配 `/^\d+$/` 且 `Number.isSafeInteger` 的数值最大值,没有则 0。
 *
 * 用例特意带了会让「字符串 MAX」「LIKE / GLOB 通配」「UTF-16 与码点长度混用」「CAST 饱和」「Number() 宽松解析」各自出错的数据。
 * better-sqlite3 在本机按 Node 22 编译、node24 加载不了:加载失败就只跑前两个引擎(与 211 的做法一致,不为它改环境)。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-652-quest-stats-port-contract.test.ts`(tsx 加载口径见 `/root/review/.tools/cpv2_driver.sh`)
 */
import { createRequire } from 'node:module';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { betterSqlite3Connection, nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type { LivingWorldStore, QuestRow, QuestStatus } from '../server/src/npc/livingworld_types.ts';

interface Stats {
  dynamicCount: number;
  dynamicLastExpiresAt: number | null;
  maxSeq: number;
}

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};

/** 先真造一个实例再认可用:ABI 不符时 `require` 不抛、`new` 才抛。 */
const BetterSqlite3 = ((): (new (path: string) => unknown) | null => {
  try {
    const C = createRequire(import.meta.url)('better-sqlite3') as new (path: string) => { close(): void };
    new C(':memory:').close();
    return C;
  } catch {
    return null;
  }
})();

const ENGINES: Record<string, () => LivingWorldStore> = {
  memory: () => createMemoryLivingWorldStore(),
  sqlite: () => createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:'))),
  ...(BetterSqlite3 === null ? {} : {
    better: () => createSqliteLivingWorldStore(
      betterSqlite3Connection(new BetterSqlite3(':memory:') as Parameters<typeof betterSqlite3Connection>[0]),
    ),
  }),
};

const px = (room: string): string => `dyn_${room}_`;

/** 读口缺失时给一句人话,而不是 `is not a function`。 */
function statsOf(store: LivingWorldStore, room: string, prefix: string): Stats {
  const fn = (store as unknown as { dynamicQuestStats?: (r: string, p: string) => Stats }).dynamicQuestStats;
  if (typeof fn !== 'function') throw new Error('读口缺失:LivingWorldStore.dynamicQuestStats 不存在');
  return fn.call(store, room, prefix);
}

/** 旧口径的参考实现:`listQuests(roomId)` 全读后在 JS 里现算(proposeOne 与 nextQuestId 改造前的写法)。 */
function reference(store: LivingWorldStore, room: string, prefix: string): Stats {
  const rows = store.listQuests(room);
  const dyn = rows.filter((q) => q.sourceType === 'NPC_DYNAMIC');
  let last: number | null = null;
  for (const q of dyn) if (q.expiresAt !== null && (last === null || q.expiresAt > last)) last = q.expiresAt;
  let max = 0;
  for (const q of rows) {
    if (!q.questId.startsWith(prefix)) continue;
    const tail = q.questId.slice(prefix.length);
    if (!/^\d+$/.test(tail)) continue;
    const n = Number(tail);
    if (Number.isSafeInteger(n) && n > max) max = n;
  }
  return { dynamicCount: dyn.length, dynamicLastExpiresAt: last, maxSeq: max };
}

function qrow(
  id: string, room: string, src: QuestRow['sourceType'], exp: number | null, st: QuestStatus,
): QuestRow {
  return {
    questId: id, roomId: room, sourceType: src, category: 'GATHER_DELIVER', issuerNpcId: src === 'NPC_DYNAMIC' ? 'npc_a' : null,
    issuerLevel: 20, minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status: st, objectives: [],
    rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {}, expiresAt: exp,
  };
}

interface Case {
  name: string;
  room: string;
  rows: (room: string) => QuestRow[];
  want?: Stats;
}

const dyn = (id: string, exp: number | null, st: QuestStatus = 'SETTLED', room?: string) =>
  (r: string): QuestRow => qrow(id, room ?? r, 'NPC_DYNAMIC', exp, st);
const story = (id: string, exp: number | null = null, room?: string) =>
  (r: string): QuestRow => qrow(id, room ?? r, 'SCRIPTED_STORY', exp, 'SETTLED');
const C = (name: string, room: string, specs: Array<(r: string) => QuestRow>, want?: Stats): Case =>
  ({ name, room, rows: (r) => specs.map((f) => f(r)), ...(want === undefined ? {} : { want }) });
const W = (dynamicCount: number, dynamicLastExpiresAt: number | null, maxSeq: number): Stats =>
  ({ dynamicCount, dynamicLastExpiresAt, maxSeq });
/** 序号边界用例:全用 SCRIPTED_STORY 行,让 `dynamicCount` / `dynamicLastExpiresAt` 恒为 0 / null,只看 `maxSeq`。 */
const seq = (name: string, tails: string[], want: number): Case =>
  C(name, 'r1', tails.map((t) => story(`dyn_r1_${t}`)), W(0, null, want));

const CASES: Case[] = [
  C('empty', 'r1', [], W(0, null, 0)),
  C('terminal_only', 'r1', [
    dyn('dyn_r1_00000001', 100), dyn('dyn_r1_00000002', 300, 'EXPIRED'), dyn('dyn_r1_00000005', 200, 'CANCELLED'),
  ], W(3, 300, 5)),
  C('exp_all_null', 'r1', [dyn('dyn_r1_00000001', null), dyn('dyn_r1_00000002', null, 'POSTED')], W(2, null, 2)),
  C('exp_zero_is_a_value', 'r1', [dyn('dyn_r1_00000001', 0), dyn('dyn_r1_00000002', null)], W(2, 0, 2)),
  C('exp_negative', 'r1', [dyn('dyn_r1_00000001', -50), dyn('dyn_r1_00000002', -10, 'POSTED')], W(2, -10, 2)),
  C('story_counts_for_seq_only', 'r1', [story('dyn_r1_00000009', 999), dyn('dyn_r1_00000003', 10)], W(1, 10, 9)),
  C('story_exp_ignored', 'r1', [story('story_1', 999), story('dyn_r1_00000004', 888)], W(0, null, 4)),
  C('in_progress_states_count', 'r1', [
    dyn('dyn_r1_00000001', 10, 'POSTED'), dyn('dyn_r1_00000002', 20, 'ACCEPTED'), dyn('dyn_r1_00000003', 30, 'READY_TO_TURN_IN'),
  ], W(3, 30, 3)),
  C('weird_ids_207', 'r1', [
    'dyn_r1_abc', 'dyn_r1_00000007', 'dyn_r10_00000050', 'story_9', 'dyn_r1_', 'dyn_r1_00000003x', 'story_9999', 'dyn_r1_1e3',
    'dyn_r1_0x20', 'dyn_r1_9', 'dyn_r1_10', 'dyn_r1_99999999999999999999',
  ].map((id) => story(id)), W(0, null, 10)),
  seq('seq_lexicographic_trap', ['9', '10'], 10),
  seq('seq_safe_max_ok', ['9007199254740991'], 9007199254740991),
  seq('seq_unsafe_over_by_one', ['9007199254740992', '5'], 5),
  seq('seq_long_zero_pad_ok', ['0000000000009007199254740991'], 9007199254740991),
  seq('seq_long_zero_pad_unsafe', ['0000000000009007199254740992', '3'], 3),
  seq('seq_seventeen_digits', ['10000000000000000', '4'], 4),
  seq('seq_sixteen_digits_big', ['9999999999999999', '6'], 6),
  seq('seq_sixteen_digits_small', ['1000000000000000'], 1000000000000000),
  seq('seq_all_zero_tail', ['0000000000000000000000000'], 0),
  seq('seq_all_zero_then_two', ['0000000000000000000000000', '2'], 2),
  seq('seq_sqlite_cast_saturation', ['9223372036854775808', '9223372036854775807', '8'], 8),
  C('tail_not_plain_decimal', 'r1', [
    'dyn_r1_5\n', 'dyn_r1_ 6', 'dyn_r1_٣', 'dyn_r1_１２', 'dyn_r1_+7', 'dyn_r1_-8', 'dyn_r1_1_000', 'dyn_r1_1.5', 'dyn_r1_00000002',
  ].map((id) => story(id)), W(0, null, 2)),
  C('other_room_rows_do_not_count', 'r1', [dyn('dyn_r1_00000050', 777, 'SETTLED', 'r2'), dyn('dyn_r1_00000002', 5)], W(1, 5, 2)),
  /* 本用例的房间是 r2,两行都归 r2(第二行没有显式房间,取用例房间):动态行 2 条、最近到期 777;前缀是 dyn_r2_,r1 前缀的 id 不占序号。 */
  C('other_room_view', 'r2', [dyn('dyn_r1_00000050', 777, 'SETTLED', 'r2'), dyn('dyn_r1_00000002', 5)], W(2, 777, 0)),
  C('room_underscore_not_a_wildcard', 'r_1', [dyn('dyn_r_1_00000004', 40), dyn('dyn_rX1_00000099', 99)], W(2, 99, 4)),
  C('room_percent_not_a_wildcard', 'r%1', [dyn('dyn_r%1_00000006', 60), dyn('dyn_rZZZ1_00000050', 50)], W(2, 60, 6)),
  C('room_glob_chars_not_wildcards', 'r*[1', [dyn('dyn_r*[1_00000008', 80), dyn('dyn_rab1_00000090', 90)], W(2, 90, 8)),
  C('room_cjk', '房1', [dyn('dyn_房1_00000012', 12), story('dyn_房1_x'), story('dyn_房2_00000099')], W(1, 12, 12)),
  C('room_emoji_code_point_length', '😀', [story('dyn_😀_00000003'), story('dyn_😀_x'), story('dyn_😁_00000090')], W(0, null, 3)),
  C('prefix_longer_room_not_confused', 'r1', [
    dyn('dyn_r1_00000002', 20), story('dyn_r10_00000050'), story('dyn_r1x_00000060'),
  ], W(1, 20, 2)),
];

for (const [label, make] of Object.entries(ENGINES)) {
  for (const c of CASES) {
    test(`FND652-${label}-${c.name} dynamicQuestStats 与旧口径的参考实现逐字段相同`, () => {
      const store = make();
      for (const r of c.rows(c.room)) store.upsertQuest(r);
      const got = statsOf(store, c.room, px(c.room));
      eq(got, reference(store, c.room, px(c.room)), `${label}:${c.name} 与参考实现不同`);
      if (c.want !== undefined) eq(got, c.want, `${label}:${c.name} 与手算期望不同`);
    });
  }

  test(`FND652-${label}-shape 返回恰好三个字段,都是 number(或 null),不是 bigint / 字符串`, () => {
    const store = make();
    store.upsertQuest(qrow('dyn_r1_00000003', 'r1', 'NPC_DYNAMIC', 1234, 'SETTLED'));
    const got = statsOf(store, 'r1', px('r1'));
    eq(Object.keys(got).sort(), ['dynamicCount', 'dynamicLastExpiresAt', 'maxSeq']);
    eq(typeof got.dynamicCount, 'number');
    eq(typeof got.dynamicLastExpiresAt, 'number');
    eq(typeof got.maxSeq, 'number');
    eq(got, W(1, 1234, 3));
  });

  test(`FND652-${label}-readonly 读口只读:调用前后 listQuests 的内容逐字节相同`, () => {
    const store = make();
    for (const r of CASES[1]!.rows('r1')) store.upsertQuest(r);
    const before = JSON.stringify(store.listQuests('r1'));
    statsOf(store, 'r1', px('r1'));
    eq(JSON.stringify(store.listQuests('r1')), before, '读口改动了存储');
  });

  test(`FND652-${label}-live 读口不缓存:upsert 之后立刻反映(新增行、整行替换、改成空到期)`, () => {
    const store = make();
    store.upsertQuest(qrow('dyn_r1_00000001', 'r1', 'NPC_DYNAMIC', 100, 'SETTLED'));
    eq(statsOf(store, 'r1', px('r1')), W(1, 100, 1));
    store.upsertQuest(qrow('dyn_r1_00000002', 'r1', 'NPC_DYNAMIC', 500, 'POSTED'));
    eq(statsOf(store, 'r1', px('r1')), W(2, 500, 2));
    store.upsertQuest(qrow('dyn_r1_00000002', 'r1', 'NPC_DYNAMIC', null, 'SETTLED'));
    eq(statsOf(store, 'r1', px('r1')), W(2, 100, 2), '整行替换后最近到期应回落到 100');
    store.upsertQuest(qrow('dyn_r1_00000002', 'r1', 'SCRIPTED_STORY', 900, 'SETTLED'));
    eq(statsOf(store, 'r1', px('r1')), W(1, 100, 2), '改成主线行后不再计入 dynamicCount,但序号仍占着');
  });
}

test('FND652-engines 至少跑了内存与 node:sqlite 两个引擎', () => {
  ok('memory' in ENGINES && 'sqlite' in ENGINES, '引擎表缺项');
  if (BetterSqlite3 === null) console.log('  [注意] better-sqlite3 不可用,652 只跑了内存与 node:sqlite');
});

report('WS-FND-652');

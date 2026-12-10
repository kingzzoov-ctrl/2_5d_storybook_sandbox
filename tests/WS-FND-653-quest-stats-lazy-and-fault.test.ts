/**
 * WS-FND-653 · 新读口 `dynamicQuestStats` 在「懒 store 缺表」与「读口故障」两种失败语义下的行为。
 *
 * 为什么存在:
 *  1 懒 store(`livingworld_lazy_store.ts`)的读路径约定「库里一张居民表都没有 ⇒ 回答『没有』,不建表」(255-7a 钉着
 *    `listQuests` 等现有读口)。新读口若漏了这条,`proposeOne` / `nextQuestId` 在缺表的库上会建表或抛错;
 *  2 `proposeOne` 在世界 tick 里由泵同步调用,泵约定「库抛错不冒泡、计数、之后恢复」(267-8,现钉在 `listQuests` 上)。
 *    读路径换成新读口后,这条约定必须仍然成立;读口在事务(`postQuest` 的 `atomic`)里抛错也不许留下半截行 / 半截托管。
 *
 * 红绿:基线上新读口不存在,1a / 2 / 3 / 4 红;1b(缺表时 `nextQuestId` / `proposeOne` 不建表)基线本来就绿,是回归守卫。
 *
 * 不联网、不起服务;SQLite 用 `node:sqlite` 内存库。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-653-quest-stats-lazy-and-fault.test.ts`(tsx 加载口径见 `/root/review/.tools/cpv2_driver.sh`)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import { createLazyLivingWorldStore } from '../server/src/db/livingworld_lazy_store.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { migrate } from '../server/src/db/repo.ts';
import type { LivingWorldStore, NpcRow, QuestRow } from '../server/src/npc/livingworld_types.ts';
import { MIN_POST_GAP_MS, proposeOne } from '../server/src/quests/bounty_proposer.ts';
import { createBountyService } from '../server/src/quests/bounty_pump.ts';
import { nextQuestId } from '../server/src/quests/dynamic_quest.ts';

const ROOM = 'r1';
const T0 = 1_000_000;
const PLANK = 151;
const NPCS = ['npc_a', 'npc_b', 'npc_c', 'npc_d'];
const PREFIX = `dyn_${ROOM}_`;

interface Stats {
  dynamicCount: number;
  dynamicLastExpiresAt: number | null;
  maxSeq: number;
}

function statsOf(store: LivingWorldStore): Stats {
  const fn = (store as unknown as { dynamicQuestStats?: (r: string, p: string) => Stats }).dynamicQuestStats;
  if (typeof fn !== 'function') throw new Error('读口缺失:LivingWorldStore.dynamicQuestStats 不存在');
  return fn.call(store, ROOM, PREFIX);
}

function npcRow(npcId: string): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level: 20, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

function qrow(id: string, exp: number | null): QuestRow {
  return {
    questId: id, roomId: ROOM, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER', issuerNpcId: 'npc_a', issuerLevel: 20,
    minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status: 'SETTLED', objectives: [],
    rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {}, expiresAt: exp,
  };
}

function world(): LivingWorldStore {
  const store = createMemoryLivingWorldStore();
  for (const id of NPCS) {
    store.upsertNpc(npcRow(id));
    store.adjustNpcItem(id, PLANK, 10);
  }
  return store;
}

function freshLazy(): { store: LivingWorldStore; tables: () => number } {
  const raw = openNodeSqlite(':memory:');
  migrate(raw, T0);
  return { store: createLazyLivingWorldStore(raw, () => T0), tables: () => raw.tableNames().length };
}

test('FND653-1a 懒 store 缺表:新读口回中性值 {0, null, 0},且不建表', () => {
  const { store, tables } = freshLazy();
  const n0 = tables();
  eq(statsOf(store), { dynamicCount: 0, dynamicLastExpiresAt: null, maxSeq: 0 }, '缺表时读口必须回「没有」');
  eq(tables(), n0, '读口不许建表(255-7a:读不建表)');
});

test('FND653-1b 懒 store 缺表:nextQuestId 回第 1 号、proposeOne 回 NO_ISSUER,都不建表(回归守卫,基线本来就绿)', () => {
  const { store, tables } = freshLazy();
  const n0 = tables();
  eq(nextQuestId(store, ROOM), `${PREFIX}00000001`);
  const out = proposeOne(store, ROOM, 7, T0);
  ok(!out.posted, '缺表的库上没有居民,不可能发布');
  if (!out.posted) eq(out.skipped, 'NO_ISSUER');
  eq(tables(), n0, '读路径不许建表');
});

test('FND653-2 懒 store 有表:写入之后新读口读得到(读口走内层实现,不是永远回中性值)', () => {
  const { store } = freshLazy();
  store.upsertQuest(qrow(`${PREFIX}00000003`, 500));
  store.upsertQuest(qrow(`${PREFIX}00000007`, 900));
  eq(statsOf(store), { dynamicCount: 2, dynamicLastExpiresAt: 900, maxSeq: 7 });
  eq(nextQuestId(store, ROOM), `${PREFIX}00000008`);
});

test('FND653-3 故障隔离:读口前 3 次抛错 ⇒ 泵不冒泡、计数、lastError 带原因;库恢复后接着发布', () => {
  const store = world();
  let failLeft = 3;
  const flaky: LivingWorldStore = {
    ...store,
    dynamicQuestStats: (room, prefix) => {
      if (failLeft > 0) { failLeft -= 1; throw new Error('DISK_FULL'); }
      return store.dynamicQuestStats(room, prefix);
    },
  };
  const clock = { now: T0 };
  const svc = createBountyService(flaky, ROOM, 7, () => clock.now);
  svc.tick();
  ok(svc.stats().errors >= 1, '错误被计数');
  eq(svc.stats().lastError?.includes('DISK_FULL'), true, 'lastError 要带原因');
  eq(store.listQuests(ROOM).length, 0, '故障期间一张都没发');
  for (let i = 1; i <= 4; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    svc.tick();
  }
  ok(store.listQuests(ROOM).length >= 1, '库恢复后又开始发布');
});

test('FND653-4 事务里读口抛错不留半截:postQuest 的 atomic 内(nextQuestId 取序号)读口炸了 ⇒ 没有任务行、库存与托管分毫不动', () => {
  const store = world();
  let calls = 0;
  const flaky: LivingWorldStore = {
    ...store,
    dynamicQuestStats: (room, prefix) => {
      calls += 1;
      if (calls === 2) throw new Error('READ_FAULT_IN_TX');
      return store.dynamicQuestStats(room, prefix);
    },
  };
  const stock = (): number => NPCS.reduce((a, id) => a + store.npcItems(id).reduce((b, st) => b + st.count, 0), 0);
  const before = stock();
  let thrown = '';
  try {
    proposeOne(flaky, ROOM, 7, T0);
  } catch (e) {
    thrown = e instanceof Error ? e.message : String(e);
  }
  ok(calls >= 2, `读口只被调了 ${calls} 次:proposeOne 与 nextQuestId 各该读 1 次,读路径没有走新读口`);
  eq(store.listQuests(ROOM).length, 0, `读口在事务里炸了(${thrown || '被兜住'}):不许留下任务行`);
  eq(stock(), before, '库存总量不变(托管没有凭空多出或丢失)');
  for (const id of NPCS) eq(store.getEscrowByQuest(`${PREFIX}00000001`), null, `${id}:没有托管`);
});

report('WS-FND-653');

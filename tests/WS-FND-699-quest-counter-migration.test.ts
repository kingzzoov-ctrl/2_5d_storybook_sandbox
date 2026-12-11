/**
 * WS-FND-699:动态任务持久计数的迁移与登记(v8,`db/quest_counters.ts` + 懒居民库)。
 *
 * 钉七件事(每条判据在每个可加载的驱动上各跑一遍,`better-sqlite3` 只在能加载它的 Node 上参与):
 *  1 v7 库 + 新程序:第一次写任务才登记 v8;v7 行与 checksum 不变;旧任务行由「该房间第一次写」恰好计一次;
 *  2 读路径(构造 + 读一圈)与居民写入都不建计数表、不登记 v8(255-4a / 7a、277-7、653 钉着的口径原样成立);
 *  3 未知的更新版本(99)照旧被版本护栏拒绝,不建表;
 *  4 v8 checksum 漂移 ⇒ 拒写任务(抛 QUEST_COUNTERS_MIGRATION_DRIFT),不写行、不执行 DDL;
 *  5 迁移自身原子:登记行写入失败 ⇒ 计数表的 DDL 一并回滚,不留「表建了、版本没登记」的半截库;重试成功;
 *  6 迁移幂等:重复调用只登记一次;表被手工删掉而版本行还在 ⇒ 下一次写把表补回来;
 *  7 调用方 `atomic` 回滚会把迁移的 DDL 与登记行一起收回,同一个懒 store 实例的下一次写重新迁移(不信缓存的「已迁移」)。
 */

import { createRequire } from 'node:module';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { betterSqlite3Connection, nodeSqliteConnection, SqliteDb } from '../server/src/db/driver.sqlite.ts';
import { createLazyLivingWorldStore } from '../server/src/db/livingworld_lazy_store.ts';
import { LIVING_WORLD_DDL, migrateLivingWorld } from '../server/src/db/livingworld_schema.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import { QUEST_COUNTERS_DDL, QUEST_COUNTERS_MIGRATION_NAME, migrateQuestCounters } from '../server/src/db/quest_counters.ts';
import {
  LIVING_WORLD_MIGRATION_VERSION, QUEST_COUNTERS_MIGRATION_VERSION, checksumOf, knownMigrationVersions, migrate,
} from '../server/src/db/repo.ts';
import type { NpcRow, QuestRow } from '../server/src/npc/livingworld_types.ts';
import { questIdPrefix } from '../server/src/quests/dynamic_quest.ts';

const T0 = 1_700_000_000_000;
const V7 = LIVING_WORLD_MIGRATION_VERSION;
const V8 = QUEST_COUNTERS_MIGRATION_VERSION;

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};
const DRIVERS: Record<string, () => SqliteDb> = {
  'node:sqlite': () => new SqliteDb(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:'))),
};
try {
  const Better = createRequire(import.meta.url)('better-sqlite3') as new (path: string) => unknown;
  (new Better(':memory:') as { close(): void }).close();
  DRIVERS['better-sqlite3'] = () => new SqliteDb(
    betterSqlite3Connection(new Better(':memory:') as Parameters<typeof betterSqlite3Connection>[0]),
  );
} catch {
  /* 本机 Node 的 ABI 与已编译的 better-sqlite3 不符时加载不了:该驱动跳过,不算红 */
}

function forEachDriver(fn: (drv: string, open: () => SqliteDb) => void): void {
  for (const [drv, open] of Object.entries(DRIVERS)) fn(drv, open);
}

function quest(id: string, room: string, expiresAt: number | null = T0 + 1000): QuestRow {
  return {
    questId: id, roomId: room, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER', issuerNpcId: 'npc_a',
    issuerLevel: 20, minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status: 'POSTED',
    objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {},
    expiresAt,
  };
}

function npc(id: string): NpcRow {
  return {
    npcId: id, roomId: 'r1', name: id, stage: 'ADULT', level: 20, xp: 0, classes: {}, traits: [], parents: [],
    homeRoomId: null, state: {},
  };
}

/** 模拟「旧程序(只认 v7)建出的库」:基线 + v7,里面已有几行动态任务。 */
function legacyV7Db(open: () => SqliteDb): SqliteDb {
  const db = open();
  migrate(db, T0);
  migrateLivingWorld(db, T0);
  const old = createSqliteLivingWorldStore(db.connection());
  old.upsertQuest(quest(`${questIdPrefix('r1')}00000003`, 'r1', T0 + 300));
  old.upsertQuest(quest(`${questIdPrefix('r1')}00000009`, 'r1', T0 + 900));
  old.upsertQuest(quest(`${questIdPrefix('r1')}00000005`, 'r1', T0 + 500));
  return db;
}

const versions = (db: SqliteDb): number[] => db.select('schema_migrations').map((r) => Number(r['version'])).sort((a, b) => a - b);
const counterRows = (db: SqliteDb): Record<string, unknown>[] => db.connection().all('SELECT * FROM quest_counters', []);
const hasCounterTable = (db: SqliteDb): boolean => db.tableNames().includes('quest_counters');
const nowFn = (): number => T0 + 5;

function throwsMsg(fn: () => void): string {
  try {
    fn();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return '';
}

forEachDriver((drv, open) => {
  test(`${drv} · FND699-1 v7 库 + 新程序:第一次写任务才登记 v8;v7 行与 checksum 不变;旧行由重建恰好计一次`, () => {
    const db = legacyV7Db(open);
    const store = createLazyLivingWorldStore(db, nowFn, { questIdPrefix });
    ok(knownMigrationVersions().includes(V8), 'knownMigrationVersions() 含 v8(否则旧库升级后被自己的护栏拒绝)');
    eq(versions(db).includes(V8), false, '夹具:升级前没有 v8');
    const truth = { dynamicCount: 3, dynamicLastExpiresAt: T0 + 900, maxSeq: 9 };
    eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), truth, '升级后第一次写之前:读口走全扫,与旧程序算的一样');
    eq(hasCounterTable(db), false, '读不建表');

    store.upsertQuest(quest(`${questIdPrefix('r1')}00000010`, 'r1', T0 + 100));
    ok(versions(db).includes(V8), '第一次写任务登记了 v8');
    eq(versions(db).filter((v) => v === V8).length, 1, 'v8 只登记一次');
    const v7 = db.select('schema_migrations', { version: V7 })[0];
    eq(v7?.['checksum'], checksumOf(LIVING_WORLD_DDL), 'v7 行与 checksum 原样');
    const v8 = db.select('schema_migrations', { version: V8 })[0];
    eq([v8?.['name'], v8?.['checksum'], v8?.['applied_at']], [QUEST_COUNTERS_MIGRATION_NAME, checksumOf(QUEST_COUNTERS_DDL), T0 + 5], 'v8 行的名字 / checksum / 时间');
    eq(counterRows(db).map((r) => [r['room_id'], r['id_prefix'], r['dyn_count'], r['dyn_last'], r['max_seq']]),
      [['r1', questIdPrefix('r1'), 4, T0 + 900, 10]], '旧的 3 行加新的 1 行:每行恰好计一次');
    eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), { dynamicCount: 4, dynamicLastExpiresAt: T0 + 900, maxSeq: 10 }, '读口读到计数行');
  });

  test(`${drv} · FND699-2 读路径与居民写入都不建计数表、不登记 v8`, () => {
    const db = open();
    migrate(db, T0);
    const n0 = db.tableNames().length;
    const store = createLazyLivingWorldStore(db, nowFn, { questIdPrefix });
    store.getNpc('npc_x');
    store.listQuests('r1');
    eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), { dynamicCount: 0, dynamicLastExpiresAt: null, maxSeq: 0 }, '缺表时读口回中性值');
    eq(db.tableNames().length, n0, '构造 + 读一圈:库表数不变');
    store.upsertNpc(npc('npc_a'));
    eq(db.tableNames().length, n0 + 7, '首次写居民:库表数只多七张(255-4a)');
    eq(hasCounterTable(db), false, '写居民不建计数表');
    eq(versions(db).includes(V8), false, '写居民不登记 v8');
  });

  test(`${drv} · FND699-3 未知的更新版本(99)照旧被护栏拒绝,计数表不建`, () => {
    const db = open();
    migrate(db, T0);
    db.insert('schema_migrations', { version: 99, name: 'future', checksum: 'fnv1a:00000000', applied_at: 1 });
    const msg = throwsMsg(() => migrateQuestCounters(db, T0));
    ok(msg.includes('99'), `迁移函数被护栏拒绝,实得「${msg}」`);
    const store = createLazyLivingWorldStore(db, nowFn, { questIdPrefix });
    ok(throwsMsg(() => store.upsertQuest(quest(`${questIdPrefix('r1')}00000001`, 'r1'))) !== '', '懒 store 写任务同样被拒');
    eq(hasCounterTable(db), false, '没建计数表');
  });

  test(`${drv} · FND699-4 v8 checksum 漂移 ⇒ 拒写任务:不写行、不执行 DDL;修好后照常写`, () => {
    const db = legacyV7Db(open);
    db.insert('schema_migrations', { version: V8, name: QUEST_COUNTERS_MIGRATION_NAME, checksum: 'fnv1a:00000000', applied_at: 1 });
    const store = createLazyLivingWorldStore(db, nowFn, { questIdPrefix });
    const msg = throwsMsg(() => store.upsertQuest(quest(`${questIdPrefix('r1')}00000011`, 'r1')));
    ok(msg.includes('QUEST_COUNTERS_MIGRATION_DRIFT'), `漂移必须拒写并点名,实得「${msg}」`);
    eq(store.getQuest(`${questIdPrefix('r1')}00000011`), null, '拒写 ⇒ 任务行没写进去');
    eq(hasCounterTable(db), false, '漂移时 DDL 不许执行');
    db.exec(`UPDATE schema_migrations SET checksum = '${checksumOf(QUEST_COUNTERS_DDL)}' WHERE version = ${V8}`);
    store.upsertQuest(quest(`${questIdPrefix('r1')}00000011`, 'r1'));
    eq(store.dynamicQuestStats('r1', questIdPrefix('r1')).maxSeq, 11, 'checksum 一致后同一个 store 实例照常写');
  });

  test(`${drv} · FND699-5 迁移自身原子:登记行写入失败 ⇒ DDL 一并回滚,重试成功`, () => {
    const db = legacyV7Db(open);
    db.exec(`CREATE TRIGGER mig_boom BEFORE INSERT ON schema_migrations WHEN NEW.version = ${V8} BEGIN SELECT RAISE(ABORT, 'mig_boom'); END`);
    const msg = throwsMsg(() => migrateQuestCounters(db, T0));
    ok(msg.includes('mig_boom'), `夹具:触发器的错必须原样冒出来,实得「${msg}」`);
    eq(hasCounterTable(db), false, '登记失败 ⇒ 计数表的 DDL 一并回滚(不留半截库)');
    db.exec('DROP TRIGGER mig_boom');
    const r = migrateQuestCounters(db, T0);
    eq([r.applied, r.drift], [true, false], '拿掉故障后重试:登记成功');
    ok(hasCounterTable(db), '重试后计数表在');
  });

  test(`${drv} · FND699-6 迁移幂等;表被手工删掉而版本行还在 ⇒ 下一次写把表补回来`, () => {
    const db = legacyV7Db(open);
    const a = migrateQuestCounters(db, T0);
    const b = migrateQuestCounters(db, T0 + 1);
    eq([a.applied, b.applied, a.drift, b.drift], [true, false, false, false], '第二次不再登记');
    eq(versions(db).filter((v) => v === V8).length, 1, 'v8 仍只有一行');

    const store = createLazyLivingWorldStore(db, nowFn, { questIdPrefix });
    store.upsertQuest(quest(`${questIdPrefix('r1')}00000020`, 'r1'));
    db.exec('DROP TABLE quest_counters');
    eq(store.dynamicQuestStats('r1', questIdPrefix('r1')).maxSeq, 20, '表没了:读口回全扫,不抛');
    store.upsertQuest(quest(`${questIdPrefix('r1')}00000021`, 'r1'));
    ok(hasCounterTable(db), '下一次写把表补回来');
    eq(versions(db).filter((v) => v === V8).length, 1, '补表不重复登记');
    eq(counterRows(db).map((r) => [r['dyn_count'], r['max_seq']]), [[5, 21]], '补回的计数行是全扫重建的真值');
  });

  test(`${drv} · FND699-7 调用方 atomic 回滚把迁移的 DDL 与登记行一起收回;同一实例的下一次写重新迁移`, () => {
    const db = legacyV7Db(open);
    const store = createLazyLivingWorldStore(db, nowFn, { questIdPrefix });
    const msg = throwsMsg(() => store.atomic(() => {
      store.upsertQuest(quest(`${questIdPrefix('r1')}00000030`, 'r1'));
      ok(hasCounterTable(db), '夹具:atomic 里迁移已经发生');
      throw new Error('after_migrate');
    }));
    ok(msg.includes('after_migrate'), `夹具:atomic 的错必须冒出来,实得「${msg}」`);
    eq(hasCounterTable(db), false, 'atomic 回滚 ⇒ 计数表一并收回');
    eq(versions(db).includes(V8), false, 'atomic 回滚 ⇒ v8 登记行一并收回');
    eq(store.getQuest(`${questIdPrefix('r1')}00000030`), null, 'atomic 回滚 ⇒ 任务行一并收回');

    store.upsertQuest(quest(`${questIdPrefix('r1')}00000031`, 'r1'));
    ok(hasCounterTable(db) && versions(db).includes(V8), '同一个实例的下一次写重新迁移(不信缓存的「已迁移」)');
    eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), { dynamicCount: 4, dynamicLastExpiresAt: T0 + 1000, maxSeq: 31 }, '重建的计数是真值');
  });
});

ok(Object.keys(DRIVERS).length >= 1, '至少有一个驱动可用');
report('WS-FND-699');

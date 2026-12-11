/**
 * WS-FND-698:`upsertQuest` 的「写行 + 维护计数」是一个原子单元。
 *
 * 做法:在 `quest_counters` 上挂一个会抛错的 BEFORE INSERT 触发器,模拟计数写入中途失败。钉四件事:
 *  1 事务外:计数写入抛错 ⇒ 任务行一并回滚(不会出现「行写进去了、计数没跟上」);
 *  2 调用方的 `atomic` 内:同一个失败让整个 `atomic` 回滚,此前同事务里写的行与计数也一起收回;
 *  3 失败之后连接干净:不留悬空保存点 / 未结事务,拿掉触发器后下一次 `atomic`(BEGIN IMMEDIATE)与写入照常;
 *  4 没有计数表时 `upsertQuest` 仍是单条写入,不建表、不碰计数。
 *
 * 红绿:去掉保存点的回滚(只 RELEASE、不 ROLLBACK TO)时 1 与 2 变红;见提交说明里的变异记录。
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import type { SqliteDb } from '../server/src/db/driver.sqlite.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import { migrateQuestCounters } from '../server/src/db/quest_counters.ts';
import { migrate } from '../server/src/db/repo.ts';
import type { QuestRow } from '../server/src/npc/livingworld_types.ts';
import { questIdPrefix } from '../server/src/quests/dynamic_quest.ts';

const T0 = 1_700_000_000_000;

function quest(id: string, room: string): QuestRow {
  return {
    questId: id, roomId: room, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER', issuerNpcId: 'npc_a',
    issuerLevel: 20, minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status: 'POSTED',
    objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {},
    expiresAt: T0 + 1000,
  };
}

function open(): SqliteDb {
  const db = openNodeSqlite(':memory:');
  migrate(db, T0);
  migrateQuestCounters(db, T0);
  return db;
}

const countRows = (db: SqliteDb, table: string): number => Number(db.connection().get(`SELECT COUNT(*) AS n FROM ${table}`, [])?.['n']);

/** 对 r2 的计数写入一律失败;r1 不受影响。 */
const BOOM = "CREATE TRIGGER qc_boom BEFORE INSERT ON quest_counters WHEN NEW.room_id = 'r2' BEGIN SELECT RAISE(ABORT, 'qc_boom'); END";

function throws(fn: () => void): string {
  try {
    fn();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return '';
}

test('FND698-1 事务外:计数写入抛错 ⇒ 任务行一并回滚,已有行与计数不动', () => {
  const db = open();
  const store = createSqliteLivingWorldStore(db.connection(), { questIdPrefix });
  store.upsertQuest(quest(`${questIdPrefix('r1')}00000001`, 'r1'));
  db.exec(BOOM);
  const msg = throws(() => store.upsertQuest(quest(`${questIdPrefix('r2')}00000001`, 'r2')));
  ok(msg.includes('qc_boom'), `夹具:触发器的错必须原样冒出来,实得「${msg}」`);
  eq(store.getQuest(`${questIdPrefix('r2')}00000001`), null, '计数失败 ⇒ r2 的任务行不许留下');
  eq(countRows(db, 'quests'), 1, 'quests 里只剩 r1 那一行');
  eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), { dynamicCount: 1, dynamicLastExpiresAt: T0 + 1000, maxSeq: 1 }, 'r1 的计数没被牵连');
});

test('FND698-2 调用方 atomic 内:同一个失败让整个 atomic 回滚(此前同事务写的行与计数一并收回)', () => {
  const db = open();
  const store = createSqliteLivingWorldStore(db.connection(), { questIdPrefix });
  db.exec(BOOM);
  const msg = throws(() => store.atomic(() => {
    store.upsertQuest(quest(`${questIdPrefix('r1')}00000001`, 'r1'));
    store.upsertQuest(quest(`${questIdPrefix('r2')}00000001`, 'r2'));
  }));
  ok(msg.includes('qc_boom'), `夹具:错必须冒出 atomic,实得「${msg}」`);
  eq(countRows(db, 'quests'), 0, 'atomic 回滚 ⇒ r1 那一行也不在');
  eq(countRows(db, 'quest_counters'), 0, 'atomic 回滚 ⇒ r1 的计数行也不在');
});

test('FND698-3 失败之后连接干净:拿掉触发器,下一次 atomic 与写入照常(没有悬空保存点或未结事务)', () => {
  const db = open();
  const store = createSqliteLivingWorldStore(db.connection(), { questIdPrefix });
  db.exec(BOOM);
  throws(() => store.upsertQuest(quest(`${questIdPrefix('r2')}00000001`, 'r2')));
  throws(() => store.atomic(() => store.upsertQuest(quest(`${questIdPrefix('r2')}00000002`, 'r2'))));
  db.exec('DROP TRIGGER qc_boom');
  /* BEGIN IMMEDIATE 在有未结事务时会抛 cannot start a transaction within a transaction */
  store.atomic(() => store.upsertQuest(quest(`${questIdPrefix('r2')}00000003`, 'r2')));
  eq(store.dynamicQuestStats('r2', questIdPrefix('r2')), { dynamicCount: 1, dynamicLastExpiresAt: T0 + 1000, maxSeq: 3 }, '失败的两次没有留下任何痕迹');
  eq(countRows(db, 'quests'), 1, '只有成功的那一行');
});

test('FND698-4 没有计数表:upsertQuest 仍是单条写入,不建表、不登记', () => {
  const db = openNodeSqlite(':memory:');
  migrate(db, T0);
  const store = createSqliteLivingWorldStore(db.connection(), { questIdPrefix });
  store.upsertQuest(quest(`${questIdPrefix('r1')}00000005`, 'r1'));
  ok(!db.tableNames().includes('quest_counters'), '写任务不许顺手建计数表(建表与登记只归懒 store 的迁移)');
  eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), { dynamicCount: 1, dynamicLastExpiresAt: T0 + 1000, maxSeq: 5 }, '读口回全扫');
});

report('WS-FND-698');

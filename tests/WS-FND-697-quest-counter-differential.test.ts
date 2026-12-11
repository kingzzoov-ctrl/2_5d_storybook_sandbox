/**
 * WS-FND-697:动态任务持久计数(`db/quest_counters.ts`)与原聚合口径逐位相同。
 *
 * 钉三件事:
 *  1 对拍:随机序列里每一步 `upsertQuest` 之后,带计数表的 sqlite store = 内存参考实现 = 不带计数表的 sqlite store
 *    (全扫口径)。序列含覆盖写的四种形状:只改状态、改到期、换房间、换来源,以及整行撞 id 重写;
 *  2 读口真的命中计数行:篡改计数行,同前缀的读口回篡改值、不同前缀 / 没有计数行的房间回全扫的真值
 *    (没有这条,「读口永远全扫」的实现也能过 1);
 *  3 没有前缀注入的 store 不会写出错的计数:写口只能删计数行,读口回全扫,结果相同。
 *
 * 红绿:基线上 `quest_counters.ts` 不存在,本文件整体加载失败;树上全绿;变异见提交说明。
 */

import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import type { SqliteDb } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import { migrateQuestCounters } from '../server/src/db/quest_counters.ts';
import { migrate } from '../server/src/db/repo.ts';
import type { LivingWorldStore, QuestRow, QuestStatus } from '../server/src/npc/livingworld_types.ts';
import { questIdPrefix } from '../server/src/quests/dynamic_quest.ts';

const T0 = 1_700_000_000_000;
const WORLDS = 150;
const STEPS = 40;
const ROOMS = ['r1', 'r2'] as const;
const STATUSES: readonly QuestStatus[] = ['POSTED', 'ACCEPTED', 'READY_TO_TURN_IN', 'SETTLED', 'EXPIRED', 'CANCELLED'];
/* 尾巴里混进各种「不是序号」的写法:与 654 同一组,口径不能在计数路径上分叉 */
const TAILS = ['abc', '00000003x', '1e3', '0x20', '99999999999999999999', '9007199254740991', '9007199254740992', '', '٣', '+7', '000'];

function quest(id: string, room: string, dynamic: boolean, status: QuestStatus, expiresAt: number | null): QuestRow {
  return {
    questId: id, roomId: room, sourceType: dynamic ? 'NPC_DYNAMIC' : 'SCRIPTED_STORY', category: 'GATHER_DELIVER',
    issuerNpcId: dynamic ? 'npc_a' : null, issuerLevel: 20, minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0,
    maxRewardTier: 1, status, objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] },
    acceptedBy: null, progress: {}, expiresAt,
  };
}

function openDb(withCounters: boolean): SqliteDb {
  const db = openNodeSqlite(':memory:');
  migrate(db, T0);
  if (withCounters) migrateQuestCounters(db, T0);
  return db;
}

function counterRow(db: SqliteDb, room: string): Record<string, unknown> | undefined {
  return db.connection().get('SELECT * FROM quest_counters WHERE room_id = ?', [room]);
}

function randomId(rng: () => number): string {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;
  const shape = rng();
  const n = String(1 + Math.floor(rng() * 25)).padStart(8, '0');
  if (shape < 0.5) return `${questIdPrefix('r1')}${n}`;
  if (shape < 0.65) return `${questIdPrefix('r1')}${pick(TAILS)}`;
  if (shape < 0.8) return `${questIdPrefix('r2')}${n}`;
  if (shape < 0.9) return `dyn_r10_${n}`;
  return `story_${1 + Math.floor(rng() * 20)}`;
}

/** 一步:新行(可能撞已有 id = 整行覆盖),或对已有行做四种改写之一。 */
function nextRow(rng: () => number, pool: Map<string, QuestRow>): QuestRow {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;
  const existing = [...pool.values()];
  if (existing.length === 0 || rng() < 0.55) {
    const e = rng();
    return quest(
      randomId(rng), pick(ROOMS), rng() < 0.75, pick(STATUSES),
      e < 0.15 ? null : T0 + Math.floor(rng() * 50) * 1000 - (rng() < 0.1 ? 10_000_000 : 0),
    );
  }
  const old = pick(existing);
  const kind = Math.floor(rng() * 4);
  if (kind === 0) return { ...old, status: pick(STATUSES) };
  if (kind === 1) return { ...old, expiresAt: rng() < 0.2 ? null : T0 + Math.floor(rng() * 50) * 1000 };
  if (kind === 2) return { ...old, roomId: old.roomId === 'r1' ? 'r2' : 'r1' };
  return { ...old, sourceType: old.sourceType === 'NPC_DYNAMIC' ? 'SCRIPTED_STORY' : 'NPC_DYNAMIC' };
}

function sameStats(a: LivingWorldStore, b: LivingWorldStore, label: string): void {
  for (const room of ROOMS) {
    const prefixes = [questIdPrefix(room), `${questIdPrefix(room)}0000`, 'dyn_'];
    for (const p of prefixes) eq(a.dynamicQuestStats(room, p), b.dynamicQuestStats(room, p), `${label} 房间 ${room} 前缀 ${p}`);
  }
}

test('FND697-1 随机序列对拍:带计数表的 sqlite = 内存参考实现 = 不带计数表的 sqlite(全扫),含覆盖写四种形状', () => {
  let checked = 0;
  let overwrites = 0;
  for (let w = 0; w < WORLDS; w += 1) {
    const rng = mulberry32(0x6970 + w);
    const counted = createSqliteLivingWorldStore(openDb(true).connection(), { questIdPrefix });
    const plain = createSqliteLivingWorldStore(openDb(false).connection());
    const memory = createMemoryLivingWorldStore();
    const pool = new Map<string, QuestRow>();
    for (let s = 0; s < STEPS; s += 1) {
      const row = nextRow(rng, pool);
      if (pool.has(row.questId)) overwrites += 1;
      pool.set(row.questId, row);
      counted.upsertQuest(row);
      plain.upsertQuest(row);
      memory.upsertQuest(row);
      sameStats(counted, memory, `世界 ${w} 第 ${s} 步 vs 内存`);
      sameStats(counted, plain, `世界 ${w} 第 ${s} 步 vs 全扫`);
      checked += 1;
    }
  }
  ok(overwrites > WORLDS * 5, `夹具有覆盖力:覆盖写只有 ${overwrites} 次`);
  ok(checked === WORLDS * STEPS, '每一步都对拍过');
});

test('FND697-2 读口真的命中计数行:篡改计数行 ⇒ 同前缀回篡改值;不同前缀 / 没有计数行的房间回全扫真值', () => {
  const db = openDb(true);
  const store = createSqliteLivingWorldStore(db.connection(), { questIdPrefix });
  store.upsertQuest(quest(`${questIdPrefix('r1')}00000007`, 'r1', true, 'POSTED', T0 + 5000));
  store.upsertQuest(quest(`${questIdPrefix('r1')}00000003`, 'r1', true, 'SETTLED', T0 + 1000));
  eq(store.dynamicQuestStats('r1', questIdPrefix('r1')), { dynamicCount: 2, dynamicLastExpiresAt: T0 + 5000, maxSeq: 7 });
  ok(counterRow(db, 'r1') !== undefined, '第一次写任务就建出了该房间的计数行');
  eq(counterRow(db, 'r2'), undefined, '没写过任务的房间没有计数行');

  db.exec("UPDATE quest_counters SET dyn_count = 777, max_seq = 888 WHERE room_id = 'r1'");
  eq(store.dynamicQuestStats('r1', questIdPrefix('r1')).dynamicCount, 777, '同前缀:命中计数行,回的是篡改值而不是全扫');
  eq(store.dynamicQuestStats('r1', 'dyn_r1_0000000').maxSeq, 7, '前缀不同:不信计数行,回全扫真值(尾巴 `7` 与 `3` 数值最大 7)');

  /* 绕过 upsertQuest 直接塞一行 r3:没有计数行 ⇒ 不能回零,必须回全扫(「没有行」不等于「没有任务」) */
  db.exec(`INSERT INTO quests (quest_id, room_id, source_type, category, issuer_npc_id, issuer_level, min_player_level,
    difficulty_value, reward_value, max_reward_tier, status, objectives_json, rewards_json, accepted_by, progress_json, expires_at)
    VALUES ('${questIdPrefix('r3')}00000004', 'r3', 'NPC_DYNAMIC', 'GATHER_DELIVER', NULL, 1, 1, 0, 0, 1, 'POSTED', '[]', '{}', NULL, '{}', ${T0})`);
  eq(store.dynamicQuestStats('r3', questIdPrefix('r3')), { dynamicCount: 1, dynamicLastExpiresAt: T0, maxSeq: 4 }, '没有计数行的房间回全扫');
});

test('FND697-3 没有前缀注入的 store:写口只删计数行、不写错计数;读口回全扫,结果与内存实现相同', () => {
  const db = openDb(true);
  const withPrefix = createSqliteLivingWorldStore(db.connection(), { questIdPrefix });
  withPrefix.upsertQuest(quest(`${questIdPrefix('r1')}00000002`, 'r1', true, 'POSTED', T0 + 100));
  ok(counterRow(db, 'r1') !== undefined, '夹具:先有一行计数');

  const blind = createSqliteLivingWorldStore(db.connection());
  const memory = createMemoryLivingWorldStore();
  const rows = [
    quest(`${questIdPrefix('r1')}00000002`, 'r1', true, 'POSTED', T0 + 100),
    quest(`${questIdPrefix('r1')}00000009`, 'r1', true, 'POSTED', T0 + 900),
  ];
  for (const r of rows) memory.upsertQuest(r);
  blind.upsertQuest(rows[1] as QuestRow);
  eq(counterRow(db, 'r1'), undefined, '算不出 max_seq ⇒ 删掉计数行,不留过期值');
  eq(blind.dynamicQuestStats('r1', questIdPrefix('r1')), memory.dynamicQuestStats('r1', questIdPrefix('r1')), '读口回全扫,与内存实现一致');

  /* 下一次带前缀的写按全扫重建,计数回到真值 */
  withPrefix.upsertQuest(quest(`${questIdPrefix('r1')}00000010`, 'r1', true, 'POSTED', T0 + 50));
  eq(counterRow(db, 'r1')?.['max_seq'], 10, '带前缀的写重建出正确的计数行');
  eq(counterRow(db, 'r1')?.['dyn_count'], 3, '三行动态任务');
});

report('WS-FND-697');

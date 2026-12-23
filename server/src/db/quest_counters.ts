/**
 * 动态任务三个聚合量的持久计数(WS-FND-697,收 G69「读路径仍随行数线性」的那一半)。
 *
 * `quests` 只增不减,`dynamicQuestStats` 的聚合 SQL 要扫本房间全部行,耗时随行数线性。
 * 本表每房间落一行:`dyn_count`(动态任务行数)、`dyn_last`(动态任务最晚到期)、`max_seq`(任务序号最大值),
 * 读口命中时是一次主键查找。计数只是加速,**不是正确性的依赖**:没有这张表、或该房间没有计数行、
 * 或行里的前缀与入参不同,读口都回到原聚合 SQL,结果逐位相同(WS-FND-654 的对拍照旧钉着)。
 *
 * ## 为什么 DDL 里一个注释都没有
 * 与 `livingworld_schema.ts` 同一个原因:`checksumOf(QUEST_COUNTERS_DDL)` 会登记进 `schema_migrations`,
 * 之后改一个空格都会让已登记的库判成 checksum 漂移。要改表结构 ⇒ 走新的迁移版本号。
 *
 * ## 为什么不改 `LIVING_WORLD_DDL`、也不用触发器
 * - `LIVING_WORLD_DDL` 的 checksum 已经登记在 v7 里,动它会让每个既有库判成漂移而拒绝启动 ⇒ 独立 DDL、独立版本 v8。
 * - 触发器分不出 `INSERT OR REPLACE` 的「新增」与「覆盖」(覆盖时 AFTER INSERT 照触发、AFTER DELETE 不触发),
 *   内存实现也没有触发器,计数语义会落在两处 ⇒ 维护放在存储层的 `upsertQuest` 里(见 `livingworld_sqlite_store.ts`)。
 *
 * ## 迁移的两处与 `migrateLivingWorld` 不同
 * - 登记发生在**第一次写任务时**(懒 store 的 `upsertQuest`),而不是装配时:读路径与居民写入都不建这张表,
 *   「读不建表、不登记」(WS-FND-255-4a / 7a、277-7、653-1a / 1b)与「首次写居民库表数只多七张」(255-4a)原样成立。
 * - 迁移跑在调用方的 `atomic`(`BEGIN IMMEDIATE`)里,而 `node:sqlite` 适配器在外层已有事务时开不了 `transaction`
 *   ⇒ 这里用 `SAVEPOINT`:事务外它自己起隐式事务、`RELEASE` 即提交,事务内它嵌套并随外层一起回滚。
 *   DDL 与登记行在同一个保存点里,失败整体回滚,不留「表建了、版本没登记」的半截库。
 */

import {
  QUEST_COUNTERS_MIGRATION_VERSION,
  assertMigrationVersionSupported,
  checksumOf,
  readMigrationRows,
} from './repo.ts';
import type { DbLike } from './repo.ts';
import { originalOrdinaryManagedSqlScope,SqliteDb } from './driver.sqlite.ts';

export const QUEST_COUNTERS_MIGRATION_NAME = 'ws_fnd697_quest_counters';

export const QUEST_COUNTERS_TABLE = 'quest_counters';

/**
 * 计数表在不在。读口、写口与懒 store 每次都现查、不缓存:迁移发生在调用方的 `atomic` 里,
 * 事务回滚会把 DDL 一起收回,缓存下来的「在」就成了谎话。`sqlite_master` 只有几十行,一次主键外的小扫描可以忽略。
 */
export const QUEST_COUNTERS_TABLE_EXISTS_SQL =
  "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?";

export const QUEST_COUNTERS_DDL = `CREATE TABLE IF NOT EXISTS quest_counters (
  room_id   TEXT    NOT NULL PRIMARY KEY,
  id_prefix TEXT    NOT NULL,
  dyn_count INTEGER NOT NULL,
  dyn_last  INTEGER,
  max_seq   INTEGER NOT NULL
);
`;

export interface QuestCountersMigrateResult {
  /** 这一次是否真的登记了版本行(已登记则为 false)。 */
  applied: boolean;
  version: number;
  checksum: string;
  /** 已登记同版本但 checksum 不一致 = 漂移;此时 DDL 未执行,调用方必须拒写任务(计数不可信)。 */
  drift: boolean;
}

/**
 * 建计数表并登记 v8。流程与 `migrateLivingWorld` 同形:先读版本 → 过版本护栏 → 判漂移 → 才执行 DDL。
 * 幂等:已登记且 checksum 一致时只重放 `IF NOT EXISTS` 的 DDL(把被手工删掉的表补回来)。
 * 需要真 SQL 引擎(用 `SAVEPOINT`),不适用于 `MemoryDb`。
 */
export function migrateQuestCounters(db: DbLike, nowMs: number): QuestCountersMigrateResult {
  const checksum = checksumOf(QUEST_COUNTERS_DDL);
  const rows = readMigrationRows(db);
  assertMigrationVersionSupported(rows.map((r) => r.version));
  const existing = rows.find((r) => Number(r.version) === QUEST_COUNTERS_MIGRATION_VERSION);
  if (existing && existing.checksum !== checksum) {
    return { applied: false, version: QUEST_COUNTERS_MIGRATION_VERSION, checksum, drift: true };
  }
  const original=db instanceof SqliteDb?originalOrdinaryManagedSqlScope(SqliteDb.prototype.connection.call(db)):null;
  if(original){
    original.savepoint(()=>{
      db.exec(QUEST_COUNTERS_DDL);
      if(existing===undefined)db.insert('schema_migrations',{
        version:QUEST_COUNTERS_MIGRATION_VERSION,name:QUEST_COUNTERS_MIGRATION_NAME,checksum,applied_at:nowMs,
      });
    });
    return {applied:existing===undefined,version:QUEST_COUNTERS_MIGRATION_VERSION,checksum,drift:false};
  }
  db.exec('SAVEPOINT qc_mig');
  try {
    db.exec(QUEST_COUNTERS_DDL);
    if (existing === undefined) {
      db.insert('schema_migrations', {
        version: QUEST_COUNTERS_MIGRATION_VERSION,
        name: QUEST_COUNTERS_MIGRATION_NAME,
        checksum,
        applied_at: nowMs,
      });
    }
    db.exec('RELEASE qc_mig');
  } catch (e) {
    /* 清理失败不许遮住原错误:引擎可能已自动回滚,此时再 ROLLBACK TO 会报「没有这个保存点」。 */
    try {
      db.exec('ROLLBACK TO qc_mig');
      db.exec('RELEASE qc_mig');
    } catch {
      /* 事务已被引擎收回 */
    }
    throw e;
  }
  return { applied: existing === undefined, version: QUEST_COUNTERS_MIGRATION_VERSION, checksum, drift: false };
}

/**
 * 任务 id 的序号:以 `idPrefix` 开头、尾巴匹配 `/^\d+$/` 且在安全整数内,返回数值,否则 `null`。
 * 与内存实现 `dynamicQuestStats` 里的 JS 口径、以及 SQL 聚合里的逐位对应(WS-FND-654 钉着后两者相等)。
 */
export function parseQuestSeq(questId: string, idPrefix: string): number | null {
  if (!questId.startsWith(idPrefix)) return null;
  const tail = questId.slice(idPrefix.length);
  if (!/^\d+$/.test(tail)) return null;
  const n = Number(tail);
  return Number.isSafeInteger(n) ? n : null;
}

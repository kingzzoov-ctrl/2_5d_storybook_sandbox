/**
 * 活态世界七张表的 DDL 与迁移(WS-FND-210)。
 *
 * 表与列的口径见 `npc/livingworld_types.ts` 文件头:驼峰 ↔ 下划线,Record / 数组落成 `*_json` 列。
 * 七张表 = 设计文档 §6.2 的六张 + §3.4 提到却没进清单的冷归档表 `npc_genealogy`。
 *
 * ## 为什么 DDL 里一个注释都没有
 * `checksumOf(LIVING_WORLD_DDL)` 会登记进 `schema_migrations`;之后任何改动(哪怕只改一个空格或注释)
 * 都会让已登记的库判成「checksum 漂移」而拒绝启动。说明文字全部放在这段 TS 注释里。
 * 要改表结构 ⇒ 走新的迁移版本号,不要原地改这份文本。
 *
 * ## 为什么没有外键、CHECK 和枚举约束
 * 内存参考实现(`livingworld_memory_store.ts`)里库存行不要求 NPC 行存在、枚举字段不校验;
 * 两个实现的行为必须一致,多出来的约束会让它们在某些输入上分叉。守恒靠 store 的方法保证
 * (`adjustNpcItem` 不透支、`archiveNpc` 查库存与托管),不靠表约束。
 *
 * ## 为什么 `npc_inventory` / `npc_relations` 用 WITHOUT ROWID
 * 这两张表行很小、主键是复合键且全部读写都按主键走:不带 rowid 少一次 B 树查找,也少一份索引。
 * 其余表行里有 JSON,行较大,保持默认。
 *
 * ## 索引与接口排序的对应
 * - `quests`:`(room_id, status)` ⇒ `listQuests(roomId, status?)`
 * - `quest_escrow`:`UNIQUE(quest_id)` 同时服务 `getEscrowByQuest`;`(npc_id)` 服务 `archiveNpc` 查未结托管
 * - `world_chronicle`:`(room_id, created_at, event_id)` ⇒ `ORDER BY created_at DESC, event_id DESC LIMIT n` 反向扫索引
 * - `npc_genealogy`:`(room_id, archived_at, npc_id)` ⇒ 同上
 * - `npcs`:`(room_id, stage)` ⇒ `listNpcs(roomId, stage?)`
 */

import {
  LIVING_WORLD_MIGRATION_VERSION,
  assertMigrationVersionSupported,
  checksumOf,
  readMigrationRows,
} from './repo.ts';
import type { DbLike } from './repo.ts';

export const LIVING_WORLD_MIGRATION_NAME = 'ws_fnd210_living_world';

/** 七张表名;测试与「旧库升级后表齐了吗」的判据共用。 */
export const LIVING_WORLD_TABLE_NAMES: readonly string[] = [
  'npcs',
  'npc_inventory',
  'npc_relations',
  'quests',
  'quest_escrow',
  'world_chronicle',
  'npc_genealogy',
];

export const LIVING_WORLD_DDL = `
CREATE TABLE IF NOT EXISTS npcs (
  npc_id       TEXT    NOT NULL PRIMARY KEY,
  room_id      TEXT    NOT NULL,
  name         TEXT    NOT NULL,
  stage        TEXT    NOT NULL,
  level        INTEGER NOT NULL,
  xp           INTEGER NOT NULL,
  classes_json TEXT    NOT NULL,
  traits_json  TEXT    NOT NULL,
  parents_json TEXT    NOT NULL,
  home_room_id TEXT,
  state_json   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_npcs_room_stage ON npcs (room_id, stage);

CREATE TABLE IF NOT EXISTS npc_inventory (
  npc_id    TEXT    NOT NULL,
  item_id   INTEGER NOT NULL,
  count     INTEGER NOT NULL,
  meta_json TEXT    NOT NULL DEFAULT '{}',
  PRIMARY KEY (npc_id, item_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS npc_relations (
  npc_id         TEXT NOT NULL,
  target_id      TEXT NOT NULL,
  target_type    TEXT NOT NULL,
  affinity       REAL NOT NULL,
  trust          REAL NOT NULL,
  memory_summary TEXT NOT NULL,
  PRIMARY KEY (npc_id, target_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS quests (
  quest_id         TEXT    NOT NULL PRIMARY KEY,
  room_id          TEXT    NOT NULL,
  source_type      TEXT    NOT NULL,
  category         TEXT    NOT NULL,
  issuer_npc_id    TEXT,
  issuer_level     INTEGER NOT NULL,
  min_player_level INTEGER NOT NULL,
  difficulty_value REAL    NOT NULL,
  reward_value     REAL    NOT NULL,
  max_reward_tier  INTEGER NOT NULL,
  status           TEXT    NOT NULL,
  objectives_json  TEXT    NOT NULL,
  rewards_json     TEXT    NOT NULL,
  accepted_by      TEXT,
  progress_json    TEXT    NOT NULL,
  expires_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_quests_room_status ON quests (room_id, status);

CREATE TABLE IF NOT EXISTS quest_escrow (
  escrow_id  TEXT    NOT NULL PRIMARY KEY,
  quest_id   TEXT    NOT NULL,
  npc_id     TEXT    NOT NULL,
  items_json TEXT    NOT NULL,
  gold       INTEGER NOT NULL,
  locked_at  INTEGER NOT NULL,
  UNIQUE (quest_id)
);
CREATE INDEX IF NOT EXISTS idx_quest_escrow_npc ON quest_escrow (npc_id);

CREATE TABLE IF NOT EXISTS world_chronicle (
  event_id    TEXT    NOT NULL PRIMARY KEY,
  room_id     TEXT    NOT NULL,
  era         TEXT    NOT NULL,
  summary     TEXT    NOT NULL,
  actors_json TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_world_chronicle_room_created ON world_chronicle (room_id, created_at, event_id);

CREATE TABLE IF NOT EXISTS npc_genealogy (
  npc_id        TEXT    NOT NULL PRIMARY KEY,
  room_id       TEXT    NOT NULL,
  name          TEXT    NOT NULL,
  level         INTEGER NOT NULL,
  classes_json  TEXT    NOT NULL,
  parents_json  TEXT    NOT NULL,
  children_json TEXT    NOT NULL,
  bequest_json  TEXT    NOT NULL,
  archived_at   INTEGER NOT NULL,
  epitaph       TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_npc_genealogy_room_archived ON npc_genealogy (room_id, archived_at, npc_id);
`;

/**
 * 只建表,不登记版本。幂等(全是 `IF NOT EXISTS`):跑两次不报错、不清数据。
 *
 * 给「裸连接」用(单测、脚本、store 工厂):它们没有 `schema_migrations`,也不需要漂移检测。
 * 生产路径请用 `migrateLivingWorld`,它在同一个事务里建表并登记版本。
 */
export function ensureLivingWorldTables(target: { exec(sql: string): void }): void {
  target.exec(LIVING_WORLD_DDL);
}

export interface LivingWorldMigrateResult {
  /** 这一次是否真的登记了版本行(已登记则为 false)。 */
  applied: boolean;
  version: number;
  checksum: string;
  /** 已登记同版本但 checksum 不一致 = 漂移(调用方决定是否 fail-closed;此时 DDL 未执行)。 */
  drift: boolean;
}

/**
 * 建七张表并登记迁移版本。做法与 `migrateWorldArchives` 同一套:
 * 先读版本 → 过版本护栏 → 判漂移 → 才执行 DDL,所以漂移的库不会被动一下。
 *
 * 与既有迁移的两处不同:
 * - DDL 与登记行包进同一个事务:没有 `schema_migrations`(没跑过基线迁移)时 `insert` 会失败,
 *   此时 DDL 随事务一起回滚,不会留下「表建了、版本没登记」的半截库。
 * - 不挂进 `bootstrap()`:既有判据把「`bootstrap` 之后是 9 张表」钉死了(见 WS-FND-104/156/165/168),
 *   所以这七张表由宿主显式调用本函数补上,与归档表、起始背包台账同一个模式。
 */
export function migrateLivingWorld(db: DbLike, nowMs: number): LivingWorldMigrateResult {
  const checksum = checksumOf(LIVING_WORLD_DDL);
  const rows = readMigrationRows(db);
  assertMigrationVersionSupported(rows.map((r) => r.version));
  const existing = rows.find((r) => Number(r.version) === LIVING_WORLD_MIGRATION_VERSION);
  if (existing && existing.checksum !== checksum) {
    return { applied: false, version: LIVING_WORLD_MIGRATION_VERSION, checksum, drift: true };
  }
  return db.transaction(() => {
    ensureLivingWorldTables(db);
    if (existing) {
      return { applied: false, version: LIVING_WORLD_MIGRATION_VERSION, checksum, drift: false };
    }
    db.insert('schema_migrations', {
      version: LIVING_WORLD_MIGRATION_VERSION,
      name: LIVING_WORLD_MIGRATION_NAME,
      checksum,
      applied_at: nowMs,
    });
    return { applied: true, version: LIVING_WORLD_MIGRATION_VERSION, checksum, drift: false };
  });
}

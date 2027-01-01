/**
 * WS-07 · SQL 驱动(`DbLike` → 真实 SQL)。**零外部依赖路径可用。**
 *
 * ## 结构:一份 SQL 翻译 + 两个薄适配器
 *
 * ```
 *   repo.ts (仓储逻辑,零依赖)
 *        │  DbLike: insert/update/delete/get/select/count/transaction
 *        ▼
 *   SqliteDb          ← 全部 SQL 生成、白名单、绑参、BLOB 转换都在这里(唯一实现点)
 *        │  SqlConnection: exec/all/get/run/transaction/pragma
 *        ├──────────────┬──────────────────────┐
 *        ▼              ▼                      ▼
 *   better-sqlite3   node:sqlite          测试内存桩
 *   (optionalDep)    (Node 内置,零依赖)
 * ```
 *
 * ## 为什么要把连接抽出来(而不是保留 `Database` 直连)
 *
 * 本文件原来直接持有 `better-sqlite3` 的 `Database`,于是有 169 行 SQL 逻辑
 * **一行都没被执行过** —— 因为 `better-sqlite3` 是 `optionalDependency`,
 * 默认不装,而所有测试都走 `memory_db.ts`。
 * 文件头那句「换驱动只需再写一个同接口实现」也就从未被验证:
 * 没有任何证据表明这个接缝真的够窄。
 *
 * 抽出 `SqlConnection` 之后,`node:sqlite`(**Node 24 内置**)可以驱动同一份
 * SQL 翻译逻辑,于是:
 *   * 那 169 行在测试里真的跑起来了;
 *   * 「换驱动只需薄适配器」从注释变成**可测量的事实**(适配器约 40 行);
 *   * 生产部署不装 `better-sqlite3` 也能跑,只少一些性能与 WAL 调优。
 *
 * 实测两引擎的 API 差异(这就是适配器必须吸收的全部):
 *
 * | 能力 | better-sqlite3 | node:sqlite |
 * | :--- | :--- | :--- |
 * | 设 PRAGMA | `db.pragma('...')` | 只能 `db.exec('PRAGMA ...')` |
 * | 事务 | `db.transaction(fn)` | 无,需手写 BEGIN/COMMIT/ROLLBACK |
 * | BLOB 读回 | `Buffer` | `Uint8Array` |
 * | 绑 `boolean`/`undefined` | 报错 | 报错 |
 *
 * 注意 `import type { Database } from 'better-sqlite3'` 是**类型导入**,
 * 运行时被擦除 —— 所以本文件在没有装该包时照样能被 import。
 */

import type { Database } from 'better-sqlite3';
import { createHash,randomUUID } from 'node:crypto';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import { closeSync, fstatSync, constants as fsConstants, lstatSync, mkdtempSync, openSync, readSync, realpathSync } from 'node:fs';
import { ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL } from './r2_original_archive_case_relay_journal_schema.ts';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readOriginalNightOwnRackShiftOwner,type OriginalNightOwnRackShiftOwner } from '../auth/r2_original_night_rack_shift_owner.ts';
import { readOriginalCloudOwnEmptyKitOwner,type OriginalCloudOwnEmptyKitOwner } from '../auth/r2_original_cloud_empty_kit_owner.ts';
import { DAWN_TWO_WATERLINES_FILE_BASENAME,readOriginalDawnTwoWaterlinesOwner }
  from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import { DAWN_TWO_WATERLINE_JOURNAL_TABLE,hasDawnTwoWaterlineExactJournalCas,type DawnTwoWaterlineAction } from './r2_dawn_two_waterline_journal.ts';
import { DAWN_POSTAL_TABLE,hasDawnPostalExactJournalCas,type DawnPostalAction } from './r2_dawn_postal_shift_journal.ts';
import { DAWN_BOOKMARK_TABLE,hasDawnBookmarkExactJournalCas,type DawnBookmarkAction } from './r2_dawn_return_bookmark_journal.ts';
import { DAWN_WEST_ROUNDTRIP_FORMAT,DAWN_WEST_ROUNDTRIP_TABLE,hasDawnWestRoundtripExactJournalCas,
  type DawnWestRoundtripAction } from './r2_dawn_west_roundtrip_journal.ts';
import {DAWN_CREEK_ORCHARD_FORMAT,ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME} from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import {DAWN_CREEK_ORCHARD_CROSSING_TABLE,hasDawnCreekOrchardExactCrossingJournalCas,
  type DawnCreekOrchardCrossingAction} from './r2_dawn_creek_orchard_crossing_journal.ts';
import {CREEK_ORCHARD_CHAPTER_TABLE,hasDawnCreekOrchardExactChapterJournalCas} from './r2_dawn_creek_orchard_chapter_ledger.ts';
import type {CreekOrchardChapterCommand,CreekOrchardChapterEvidence} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import type { DawnTwoWaterlinesDriverOpenInput,DawnTwoWaterlinesDriverSelection } from './r2_original_dawn_two_waterlines_private_file.ts';
import type {SugarOwnLocalDriverInput,SugarOwnLocalDriverTicket} from './r2_original_sugar_own_local_private_file.ts';
import {readOriginalSugarOwnLocalOwner,SUGAR_OWN_LOCAL_FILE_BASENAME} from '../auth/r2_original_sugar_own_local_owner.ts';
import {SUGAR_OWN_LOCAL_JOURNAL_TABLE,SUGAR_OWN_LOCAL_SLOTS_TABLE,SUGAR_OWN_LOCAL_OVEN_TABLE,SUGAR_OWN_LOCAL_RESIDENTS_TABLE}
  from './r2_original_sugar_own_local_schema.ts';
import {hasSugarOwnExactJournalCas} from './r2_original_sugar_own_local_journal.ts';
import {isSugarLocalExposureAction,sugarUuid,type SugarLocalScope,type SugarLocalCommand,type SugarOwnEvidence}
  from '../quests/r2_original_sugar_own_local.ts';
import type { WindShiftOrderDriverOpenInput,WindShiftOrderDriverSelection } from './r2_original_wind_shift_order_private_file.ts';
import { readOriginalSaltOwnBeaconOwner,type OriginalSaltOwnBeaconOwner } from '../auth/r2_original_salt_beacon_owner.ts';
import { isActualOriginalOwn711NativeMount,originalOwn711NativeMountedWorld,originalOwn711NativeMountedRoom } from '../net/original_ordinary_play_writer_mount.ts';

import { exactOriginalCreekWitnessTable } from './r2_native_creek_witness_schema.ts';
import { ORIGINAL_CREEK_OWN_D2_POST } from '../../../shared/types/r2_original_creek_own_d2_post.ts';
import { PRIVATE_K8_T1_DRY_PAIR,selectK8T1DryScope,type K8T1DryScope } from './r2_k8_t1_dry_allocation_scope.ts';
import { claimSwordSourceResume, readSwordSourceStamp, V1_SWORD_SAVE_MARKER,
  type SwordSaveMode, type SwordSourceStamp } from './v1_sword_issues.ts';
import {
  TABLE_PRIMARY_KEYS,
  createUser,
  migrate,
  checksumOf,readSchemaSql,MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,
  migrateStartingInventoryIfInstalled,
  /* ★ WS-FND-165:房间系统台账(结算幂等键集)的启动漂移检查 —— 与上面两段同一处置。 */
  migrateRoomSystemsIfInstalled,
  type RoomSystemsBootCheck,
  migrateWorldArchives,
  migrateWorldArchivesIfInstalled,
  schemaSqlPath,
  type DbLike,
  type KeyParts,
  type OrderBy,
  type Row,
  type StartingInventoryBootCheck,
  type WorldArchiveBootCheck,
} from './repo.ts';

/** 允许出现的表名白名单 —— 表名不能被绑参,只能白名单。 */
const ALLOWED_TABLES = new Set(Object.keys(TABLE_PRIMARY_KEYS));

function assertTable(table: string): void {
  if (!ALLOWED_TABLES.has(table)) throw new Error(`未登记的表名:${table}`);
}

/** 列名白名单:只允许 `[a-z_][a-z0-9_]*`,表名以外的标识符一律非法。 */
function assertColumn(col: string): void {
  if (!/^[a-z_][a-z0-9_]*$/.test(col)) throw new Error(`非法列名:${col}`);
}

function toSqlValue(v: unknown): unknown {
  /* Uint8Array / Buffer 都能被两个引擎接受,不必再包一层 Buffer.from ——
     后者会把 node:sqlite 的入参类型收窄到 Buffer,徒增耦合。 */
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === undefined) return null;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  return v;
}

function fromSqlValue(v: unknown): unknown {
  /* better-sqlite3 给 Buffer,node:sqlite 给 Uint8Array —— 统一成 Uint8Array,
     与 `packChunkBlob`/`assertChunkBlob` 的期望类型一致。 */
  if (v instanceof Uint8Array) return new Uint8Array(v);
  return v;
}

function normalizeRow(row: Record<string, unknown>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = fromSqlValue(v);
  return out;
}

/* ═══════════════════════════ 1. 连接抽象 ═══════════════════════════ */

/**
 * SQL 引擎需要提供的最小能力。
 *
 * 刻意保持**同步**:`DbLike` 全同步,而 SQLite 本地文件本质同步。
 * 若将来要接网络数据库,应在 `DbLike` 层面引入 async,而不是在这里做假同步。
 */
export interface SqlConnection {
  /** 执行 DDL / 多语句批 / PRAGMA。 */
  exec(sql: string): void;
  /** 绑参查询,返回全部行。 */
  all(sql: string, params: readonly unknown[]): Record<string, unknown>[];
  /** 绑参查询,返回首行或 `undefined`。 */
  get(sql: string, params: readonly unknown[]): Record<string, unknown> | undefined;
  /** 绑参写入,返回受影响行数。 */
  run(sql: string, params: readonly unknown[]): { changes: number; lastInsertRowid: number | bigint };
  /** Node SQLite capability fixed at adapter creation; false means the native property is absent. */
  readonly nativeTransactionStatusSupported?: boolean;
  /** Engine transaction status, including raw BEGIN (for publish-after-commit consumers). */
  isTransactionActive?(): boolean;
  /** 事务:回调抛错则回滚。 */
  transaction<T>(fn: () => T): T;
  close(): void;
}

/** 表/索引自省(两引擎都支持 `sqlite_master` 查询,故放在共用层)。 */
function tableNamesOf(db: SqliteDb): string[] {
  return db
    .raw<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      [],
    )
    .map((r) => r.name);
}

/* ═══════════════════════════ 2. SqliteDb ═══════════════════════════ */

/** 把任意 `SqlConnection` 包装成 `DbLike`。 */
const privateSwordSqliteConfig = Symbol('private-V1-sword-sqlite');
const nativeSwordConnections = new WeakSet<SqlConnection>();
const privateOriginalOrchardNativeRoots=new WeakSet<SqlConnection>();
// Only the actual selected new own #711 file can add to this set. A
// damaged current marker does not turn this raw into old ordinary play.
const originalOwn711SelectedRaws=new WeakSet<SqlConnection>();
/** Identity only, not permission to open or act in the selected file. */
export const isOriginalOrchardPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalOrchardNativeRoots.has(raw);
const privateOriginalNightOwnRackShiftNativeRoots=new WeakSet<SqlConnection>();
/** Genuine adapter identity only, never credential or action authority. */
export const isOriginalNightOwnRackShiftPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalNightOwnRackShiftNativeRoots.has(raw);
const privateOriginalNightOwnRackShiftOpenFiles=new Map<string,object>();
const privateOriginalArchiveCaseRelayNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalDawnCreekKilnArchiveNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalDawnCreekKilnArchivePathLeases=new Map<string,object>();
const privateOriginalDawnCreekKilnArchiveFileLeases=new Map<string,object>();
export const isOriginalDawnCreekKilnArchivePrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalDawnCreekKilnArchiveNativeRoots.has(raw);
const privateOriginalDawnCreekOrchardSugarNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalDawnCreekOrchardSugarPathLeases=new Map<string,object>();
const privateOriginalDawnCreekOrchardSugarFileLeases=new Map<string,object>();
export const isOriginalDawnCreekOrchardSugarPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalDawnCreekOrchardSugarNativeRoots.has(raw);
const privateOriginalArchiveCaseRelayPathLeases=new Map<string,object>();
const privateOriginalArchiveCaseRelayFileLeases=new Map<string,object>();
export const isOriginalArchiveCaseRelayPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalArchiveCaseRelayNativeRoots.has(raw);
const privateOriginalCloudOwnEmptyKitNativeRoots=new WeakSet<SqlConnection>();
/** Genuine adapter identity only, never credential or action authority. */
export const isOriginalCloudOwnEmptyKitPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalCloudOwnEmptyKitNativeRoots.has(raw);
const privateOriginalCloudOwnEmptyKitOpenFiles=new Map<string,object>();
const privateOriginalDawnTwoWaterlinesNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalSugarOwnLocalNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalSugarOwnLocalOpenFiles=new Map<string,object>();
export const isOriginalSugarOwnLocalNativeConnection=(raw:SqlConnection):boolean=>privateOriginalSugarOwnLocalNativeRoots.has(raw);
const privateOriginalDawnWestRoundtripNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalDawnCreekOrchardNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalDawnTwoWaterlinesOpenFiles=new Map<string,object>();
const privateOriginalWindShiftOrderNativeRoots=new WeakSet<SqlConnection>();
const privateOriginalWindShiftOrderOpenFiles=new Map<string,object>();
/** Negative/identity proof only, no original Windpass action or opener. */
export const isOriginalWindShiftOrderPrivateNativeRaw=(raw:SqlConnection)=>privateOriginalWindShiftOrderNativeRoots.has(raw);
export const isOriginalDawnTwoWaterlinesPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalDawnTwoWaterlinesNativeRoots.has(raw);
const privateOriginalSaltOwnBeaconNativeRoots=new WeakSet<SqlConnection>();
/** Genuine adapter identity only, never credential or action authority. */
export const isOriginalSaltOwnBeaconPrivateNativeRaw=(raw:SqlConnection):boolean=>privateOriginalSaltOwnBeaconNativeRoots.has(raw);

export class SqliteDb implements DbLike {
  private conn: SqlConnection;

  /** ★ 审计 P2:最近一次启动期维护(VACUUM)的结果;`null` = 还没跑过。 */
  lastVacuum: VacuumReport | null = null;

  /**
   * @param conn 连接。传 `better-sqlite3` 的 `Database` 会自动适配
   *   (保留旧调用方式),也可直接传 `SqlConnection`。
   */
  constructor(conn: SqlConnection | Database, config?: typeof privateSwordSqliteConfig) {
    this.conn = isSqlConnection(conn) ? conn : betterSqlite3Connection(conn);
    if (nativeSwordConnections.has(this.conn)) throw Error('Cannot rewrap the original private V1 sword connection');
    if (config === privateSwordSqliteConfig) {
      for (const pragma of [
        'PRAGMA main.journal_mode = DELETE',
        'PRAGMA main.synchronous = FULL',
        'PRAGMA foreign_keys = ON',
        'PRAGMA busy_timeout = 5000',
        'PRAGMA temp_store = MEMORY',
        'PRAGMA cache_size = -16000',
      ]) this.conn.exec(pragma);
    } else if(!privateOriginalOrchardNativeRoots.has(this.conn)&&!originalOwn711SelectedRaws.has(this.conn)&&
        !privateOriginalSaltOwnBeaconNativeRoots.has(this.conn)&&!privateOriginalCloudOwnEmptyKitNativeRoots.has(this.conn)&&
        !privateOriginalNightOwnRackShiftNativeRoots.has(this.conn)&&!privateOriginalDawnTwoWaterlinesNativeRoots.has(this.conn)&&
        !privateOriginalArchiveCaseRelayNativeRoots.has(this.conn)&&!privateOriginalWindShiftOrderNativeRoots.has(this.conn)&&
        !privateOriginalSugarOwnLocalNativeRoots.has(this.conn)&&!privateOriginalDawnCreekKilnArchiveNativeRoots.has(this.conn)&&
        !privateOriginalDawnCreekOrchardSugarNativeRoots.has(this.conn)) {
      for (const p of RECOMMENDED_PRAGMAS) this.conn.exec(p);
    }
  }

  /** 逃生通道:自省查询用。业务代码不应调用。 */
  raw<T>(sql: string, params: readonly unknown[] = []): T[] {
    return this.conn.all(sql, params) as T[];
  }

  /**
   * 交出**同一条**底层连接(不是新开的,也不是每次包一层),给要自带表、又需要带参写入的子系统用
   * (目前只有炼金配方库 `alchemy/sqlite_store.ts`:`RecipeStore` 是同步接口,要 `run` / `get` 带参读写)。
   *
   * 为什么不另开连接:同一个文件两条连接会争写锁,而 `:memory:` 下第二条连接是**另一个库**,
   * 配方会写进一个没人读的库里 —— 静默错。为什么不往 `DbLike` 里加方法:`DbLike` 是全仓的库抽象,
   * 为一个子系统扩它会让 `MemoryDb` 也得实现带参 `run`。
   *
   * ⚠️ 调用本方法**零副作用**:不建表、不写库。装配后的库表数被 WS-FND-165 / 156 / 168 钉着,
   * 拿到连接的子系统要建表只能在**第一次写**时就地建,不能在拿连接或构造时建。
   */
  connection(): SqlConnection {
    return this.conn;
  }

  /**
   * 建表 + 迁移登记。`failClosed` 时 checksum 漂移直接抛错。
   *
   * ## 归档迁移也在这里(审计 P1:归档 drift 必须 fail-closed)
   *
   * 改前 `bootstrap()` 只调 `migrate()`:归档那一段 `schema_world_archive.sql`
   * 的 checksum 漂移**只有写归档时**才会碰到,于是「库里的归档表是老 DDL 建的」
   * 这件事可以一直不被发现,直到某次重置。
   *
   * 现在启动就核对一次(`migrateWorldArchivesIfInstalled`):
   *   * 装过归档的库 ⇒ 幂等 DDL + 漂移判定,漂移 ⇒ 拒绝启动;
   *   * 全新的库 ⇒ **不建**那第 10 张表(建表数被既有判据锁在 9 张,见
   *     `schema_world_archive.sql` 文件头);需要「启动即有归档表」的宿主显式调
   *     `bootstrapWorldArchives()`。
   *
   * ## ★ WS-FND-156 起始背包台账也在同一处置里
   * 装过台账的库 ⇒ `checkStartingInventory()`(幂等 DDL + 漂移判定,漂移 ⇒ 拒绝启动);
   * 全新的库 ⇒ 不建那张表(它由**第一次发放**时就地补上,见
   * `schema_starting_inventory.sql` 文件头)。
   */
  bootstrap(nowMs: number, failClosed = true): void {
    const r = migrate(this, nowMs, schemaSqlPath());
    if (r.drift && failClosed) {
      throw new Error('schema_migrations checksum 漂移,拒绝启动(fail-closed)');
    }
    const a = this.checkWorldArchives(nowMs);
    if (a.drift && failClosed) {
      throw new Error(
        'room_world_archives 的迁移 checksum 漂移(schema_world_archive.sql 被改过,'
        + '而库里的表没跟着改)⇒ 拒绝启动(fail-closed):'
        + '归档是回滚原料,带着不确定的结构跑起来,回滚出去的就是坏世界。'
        + '见 docs/WS-07-net-persist.md 的迁移段',
      );
    }
    /* ★ WS-FND-156:起始背包台账的启动检查(装过才查)。
       同一处置:台账是「谁已经领过起始背包」的唯一真值,它的 DDL 漂移会让
       「已领」判断建在一个没人核对过的结构上 ⇒ 拒绝启动而不是等到某次入场。 */
    const s = this.checkStartingInventory(nowMs);
    if (s.drift && failClosed) {
      throw new Error(
        'user_starting_inventory 的迁移 checksum 漂移(schema_starting_inventory.sql 被改过,'
        + '而库里的表没跟着改)⇒ 拒绝启动(fail-closed):'
        + '台账判「已领」靠的是这张表,带着不确定的结构跑起来会重复发或永不发',
      );
    }
    /* ★ WS-FND-165(B1):房间系统台账的启动检查(装过才查)。
       同一处置:这张表记的是「哪几张单已结算 / 房内第几天」,它的 DDL 漂移会让
       「已结算」判断建在一个没人核对过的结构上 ⇒ 拒绝启动,而不是等到某次成交。 */
    const rs = this.checkRoomSystems(nowMs);
    if (rs.drift && failClosed) {
      throw new Error(
        'room_systems_state 的迁移 checksum 漂移(schema_room_systems.sql 被改过,'
        + '而库里的表没跟着改)⇒ 拒绝启动(fail-closed):'
        + '结算幂等靠的是这张表,带着不确定的结构跑起来会让同一张订单再成交一次',
      );
    }
    /* ★ 审计 P2 维护位:启动期检查一次「库是否已经膨胀到该重写」。
       结果落在 `this.lastVacuum` 上 —— 「有没有做、为什么没做」必须可观测。
       注意 VACUUM 是整库重写,**只**在启动期做,不挂写入路径。 */
    this.lastVacuum = maybeVacuum(this);
  }

  /** 归档迁移的启动检查(装过才查;返回值可观测,便于装配层记录/判定)。 */
  checkWorldArchives(nowMs: number): WorldArchiveBootCheck {
    return migrateWorldArchivesIfInstalled(this, nowMs);
  }

  /**
   * ★ WS-FND-165(B1):房间系统台账迁移的启动检查(装过才查;返回值可观测)。
   *
   * 装过 ⇒ 幂等 DDL + checksum 漂移判定(漂移在 `bootstrap` 里 fail-closed);
   * 没装过 ⇒ **不建那张表**(全新库不许在这里多出第 10 张表 —— 建表数被既有判据锁着),
   * 它由第一次存档房间系统状态时就地补上(`saveRoomSystemsState` → `migrateRoomSystems`)。
   */
  checkRoomSystems(nowMs: number): RoomSystemsBootCheck {
    return migrateRoomSystemsIfInstalled(this, nowMs);
  }

  /** ★ WS-FND-156:起始背包台账迁移的启动检查(装过才查;返回值可观测)。 */
  checkStartingInventory(nowMs: number): StartingInventoryBootCheck {
    return migrateStartingInventoryIfInstalled(this, nowMs);
  }

  /**
   * 无条件把归档表建起来(幂等),`failClosed` 时漂移直接抛。
   * 需要「启动即有归档表」的宿主调这个;全新的探针库**不要**调 ——
   * 会多出一张表,把「9 张表」的既有判据打红。
   */
  bootstrapWorldArchives(nowMs: number, failClosed = true): void {
    const r = migrateWorldArchives(this, nowMs);
    if (r.drift && failClosed) {
      throw new Error('room_world_archives 迁移 checksum 漂移,拒绝启动(fail-closed)');
    }
  }

  exec(sql: string): void {
    this.conn.exec(sql);
  }

  insert(table: string, row: Row): void {
    assertTable(table);
    const cols = Object.keys(row);
    for (const c of cols) assertColumn(c);
    const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
    this.conn.run(sql, cols.map((c) => toSqlValue(row[c])));
  }

  update(table: string, key: KeyParts, patch: Row): number {
    assertTable(table);
    const patchCols = Object.keys(patch);
    const keyCols = Object.keys(key);
    for (const c of [...patchCols, ...keyCols]) assertColumn(c);
    if (patchCols.length === 0) return 0;
    const sql =
      `UPDATE ${table} SET ${patchCols.map((c) => `${c} = ?`).join(', ')}` +
      ` WHERE ${keyCols.map((c) => `${c} = ?`).join(' AND ')}`;
    return this.conn.run(sql, [
      ...patchCols.map((c) => toSqlValue(patch[c])),
      ...keyCols.map((c) => toSqlValue(key[c])),
    ]).changes;
  }

  delete(table: string, key: KeyParts): number {
    assertTable(table);
    const keyCols = Object.keys(key);
    for (const c of keyCols) assertColumn(c);
    const sql = `DELETE FROM ${table} WHERE ${keyCols.map((c) => `${c} = ?`).join(' AND ')}`;
    return this.conn.run(sql, keyCols.map((c) => toSqlValue(key[c]))).changes;
  }

  get(table: string, key: KeyParts): Row | undefined {
    return this.select(table, key).slice(0, 1)[0];
  }
  /**
   * 按等值条件取行 + 可选的上界(`limit` / `orderBy`)。
   *
   * 上界必须**下推到 SQL**:改前这里虽有 `limit`,但 `repo.ts` 的 `select` 声明
   * 里根本没有它 ⇒ 「只读最近 N 行」只能把整表取回 JS 再裁(`room_events` 就是
   * 这样长跑的)。现在 `ORDER BY` 的列名与方向都过白名单,`LIMIT` 取整内联。
   */
  select(table: string, where?: KeyParts, limit?: number, orderBy?: OrderBy): Row[] {
    assertTable(table);
    const cols = where ? Object.keys(where) : [];
    for (const c of cols) assertColumn(c);
    if (orderBy) assertColumn(orderBy.column);
    const clause = cols.length > 0 ? ` WHERE ${cols.map((c) => `${c} = ?`).join(' AND ')}` : '';
    const order = orderBy
      ? ` ORDER BY ${orderBy.column} ${orderBy.dir === 'desc' ? 'DESC' : 'ASC'}`
      : '';
    /* LIMIT 取整后内联:它是数字,不构成注入面;而绑参给 LIMIT 在部分引擎上不被接受。 */
    const lim = limit === undefined ? '' : ` LIMIT ${Math.max(0, Math.trunc(limit))}`;
    const rows = this.conn.all(
      `SELECT * FROM ${table}${clause}${order}${lim}`,
      cols.map((c) => toSqlValue(where?.[c])),
    );
    return rows.map(normalizeRow);
  }


  /** 表名列表(自省用,验证 DDL 是否落地)。 */
  tableNames(): string[] {
    return tableNamesOf(this);
  }

  indexNames(): string[] {
    return this.raw<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      [],
    ).map((r) => r.name);
  }

  triggerNames(): string[] {
    return this.raw<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name",
      [],
    ).map((r) => r.name);
  }

  count(table?: string): number {
    if (!table) {
      let n = 0;
      for (const t of this.tableNames()) {
        const row = this.conn.get(`SELECT COUNT(*) AS c FROM ${t}`, []) as { c: number };
        n += row.c;
      }
      return n;
    }
    assertTable(table);
    const row = this.conn.get(`SELECT COUNT(*) AS c FROM ${table}`, []) as { c: number };
    return row.c;
  }
  /**
   * 事务。**支持嵌套**,语义与 `memory_db.ts` 逐条一致(三个后端同一口径):
   *
   * | 情形 | 结果 |
   * | :--- | :--- |
   * | 内层抛错、外层捕获后继续 | 只回滚**内层**写入(外层已做的改动保留) |
   * | 外层抛错 | 连同内层写入一起回滚 |
   * | 嵌套调用 | 不抛错(第 2 层起用 `SAVEPOINT`,而不是再 `BEGIN`) |
   *
   * 三层实现:`better-sqlite3` 的 `transaction()` 自带 savepoint;`node:sqlite`
   * 没有,由适配器手写(`nodeSqliteConnection`);`memory_db` 用每层一份快照。
   */
  transaction<T>(fn: () => T): T {
    return this.conn.transaction(fn);
  }

  close(): void {
    this.conn.close();
  }
}

/** 判定入参是 `SqlConnection` 还是 `better-sqlite3` 的 `Database`。 */
function isSqlConnection(x: SqlConnection | Database): x is SqlConnection {
  return typeof (x as SqlConnection).all === 'function';
}

/* ═══════════════════════════ 3. 两个适配器 ═══════════════════════════ */

/**
 * `better-sqlite3` 适配器(约 40 行 —— 这就是「换驱动」的全部成本)。
 *
 * 它比 `node:sqlite` 多出 `db.pragma()` 与 `db.transaction()`,
 * 所以这里直接转发,不必手写 BEGIN/COMMIT。
 */
export function betterSqlite3Connection(db: Database): SqlConnection {
  return {
    exec: (sql) => db.exec(sql),
    all: (sql, params) => db.prepare(sql).all(...(params as unknown[])) as Record<string, unknown>[],
    get: (sql, params) => db.prepare(sql).get(...(params as unknown[])) as Record<string, unknown> | undefined,
    run: (sql, params) => {
      const info = db.prepare(sql).run(...(params as unknown[]));
      return { changes: info.changes, lastInsertRowid: info.lastInsertRowid };
    },
    /* `better-sqlite3` 的 `transaction()` **自带嵌套处理**(内层自动开 savepoint,
       与 SQLite 的官方语义一致),故直接转发 —— 它就是本仓「嵌套事务」的参考实现。 */
    isTransactionActive: () => (db as Database & { readonly inTransaction?: boolean }).inTransaction ?? true,
    transaction: <T,>(fn: () => T): T => db.transaction(fn)() as T,
    close: () => db.close(),
  };
}

/** `node:sqlite` 的 `DatabaseSync` 的最小结构(避免顶层 import 触发实验性告警)。 */
interface NodeSqliteDb {
  readonly isTransaction?: boolean;
  exec(sql: string): void;
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  };
  close(): void;
}

/**
 * `node:sqlite` 适配器(Node 24 **内置**,零依赖)。
 *
 * 差异都在这几行里被吸收:
 *   * 没有 `pragma()`,因此 `PRAGMA` 走 `exec`;
 *   * 没有 `transaction()`,因此手写 BEGIN/COMMIT/ROLLBACK —— 且**嵌套**时改用
 *     `SAVEPOINT`(SQLite 不允许在事务里再 `BEGIN`;改前第二层会直接抛
 *     `cannot start a transaction within a transaction`,而另外两个后端都能嵌套);
 *   * BLOB 读回是 `Uint8Array`(而非 `Buffer`),由 `normalizeRow` 统一。
 *
 * 加载 `node:sqlite` 会打一条 ExperimentalWarning —— 用
 * `process.getBuiltinModule` 惰性取,避免顶层 import 时任何用法都被警告污染。
 */
const nativeNpcJamSqliteFences = new WeakMap<SqlConnection, { held: boolean }>();

const originalOrdinaryPlayMarker='v1_original_ordinary_play_writer_v1';
const originalOwn711FileMarker='v1_original_own_711_file_v1';
// Residual growth-only catalog objects do not become ordinary or another owner's
// private format merely because the common own-711 installation marker is missing.
const firstHuntGrowthFormatTags=Object.freeze([
  'ordinary_growth_combat_state','ordinary_growth_combat_kill','v1_first_hunt_econ_head','v1_first_hunt_receipt',
]);
const meadowBoboFormatTags=Object.freeze(['v1_meadow_bobo_attempt','v1_meadow_bobo_combat_state','v1_original_bobo_econ_head','v1_meadow_bobo_receipt']);
const residualGrowthFormatTags=Object.freeze([...firstHuntGrowthFormatTags,...meadowBoboFormatTags]);
const meadowBoboSqlSlots=meadowBoboFormatTags.map(()=>'?').join(',');
const MEADOW_BOBO_FORMAT_LOOKUP='SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+
  meadowBoboSqlSlots+') OR tbl_name COLLATE NOCASE IN ('+meadowBoboSqlSlots+') LIMIT 1';
const meadowBoboFormatParams=Object.freeze([...meadowBoboFormatTags,...meadowBoboFormatTags]);
const meadowBoboFormatTagSeen=(raw:SqlConnection):boolean=>raw.get(MEADOW_BOBO_FORMAT_LOOKUP,meadowBoboFormatParams)!==undefined;
const firstHuntGrowthSqlSlots=residualGrowthFormatTags.map(()=>'?').join(',');
const FIRST_HUNT_GROWTH_FORMAT_LOOKUP='SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+
  firstHuntGrowthSqlSlots+') OR tbl_name COLLATE NOCASE IN ('+firstHuntGrowthSqlSlots+') LIMIT 1';
const firstHuntGrowthFormatParams=Object.freeze([...residualGrowthFormatTags,...residualGrowthFormatTags]);
function firstHuntGrowthFormatTagSeen(raw:SqlConnection):boolean{
  return raw.get(FIRST_HUNT_GROWTH_FORMAT_LOOKUP,firstHuntGrowthFormatParams)!==undefined;
}
const originalOrdinaryFormatTags=Object.freeze([originalOrdinaryPlayMarker,originalOwn711FileMarker,...residualGrowthFormatTags]);
const originalOrdinaryFormatSlots=originalOrdinaryFormatTags.map(()=>'?').join(',');
const ORIGINAL_ORDINARY_FORMAT_LOOKUP='SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+
  originalOrdinaryFormatSlots+') OR tbl_name COLLATE NOCASE IN ('+originalOrdinaryFormatSlots+') LIMIT 1';
const originalOrdinaryFormatParams=Object.freeze([...originalOrdinaryFormatTags,...originalOrdinaryFormatTags]);
const originalOrdinaryPlayAdapterMode=Symbol('ordinary play native root');
const originalOwn711NativePhaseMode=Symbol('selected own original 711 native phase');
const originalFormalNativePhaseMode=Symbol('original formal owner native phase');
const originalCreekPairNativePhaseMode=Symbol('original Creek pair native phase');
const originalOrchardChapterNativePhaseMode=Symbol('original Orchard personal chapter native phase');
const originalCreekKilnSouthNativePhaseMode=Symbol('original Creek Kiln South first loop native phase');
const originalNightOwnRackShiftNativePhaseMode=Symbol('original selected solo Night Kiln rack shift native phase');
const originalArchiveCaseRelayNativePhaseMode=Symbol('original selected Clockwork local case relay native phase');
const originalDawnCreekKilnArchiveNativePhaseMode=Symbol('original selected Dawn Creek Kiln Archive native phase');
const originalDawnCreekOrchardSugarNativePhaseMode=Symbol('original selected Dawn Creek Orchard Sugar native phase');
const originalCloudOwnEmptyKitNativePhaseMode=Symbol('original selected solo Cloud empty kit native phase');
const originalDawnTwoWaterlinesNativePhaseMode=Symbol('original selected Dawn two-waterlines native phase');
const originalSugarOwnLocalNativePhaseMode=Symbol('original selected Sugar dry custody native phase');
const originalWindShiftOrderNativePhaseMode=Symbol('original selected Windpass local shift order native phase');
const originalSaltOwnBeaconNativePhaseMode=Symbol('original selected solo Salt beacon native phase');
type OriginalNativePhaseMode=typeof originalOrdinaryPlayAdapterMode|typeof originalFormalNativePhaseMode|
  typeof originalCreekPairNativePhaseMode|typeof originalOrchardChapterNativePhaseMode|typeof originalCreekKilnSouthNativePhaseMode|
  typeof originalOwn711NativePhaseMode|typeof originalSaltOwnBeaconNativePhaseMode|typeof originalCloudOwnEmptyKitNativePhaseMode|
  typeof originalNightOwnRackShiftNativePhaseMode|typeof originalDawnTwoWaterlinesNativePhaseMode|typeof originalArchiveCaseRelayNativePhaseMode|typeof originalWindShiftOrderNativePhaseMode|typeof originalSugarOwnLocalNativePhaseMode|typeof originalDawnCreekKilnArchiveNativePhaseMode|
  typeof originalDawnCreekOrchardSugarNativePhaseMode;
type OriginalOrdinaryAdapterControl={
  held:boolean;protected:boolean;ownPath:(()=>boolean)|null;nativePhase(active:boolean):boolean;protect():boolean;
  nativeControlSource?:()=>boolean;
};
const originalOrdinaryAdapterControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalOwn711NativeControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalOwn711MarkerControls=new WeakMap<SqlConnection,Readonly<{
  write<T>(work:()=>T):T;freeze(next:boolean):boolean;
}>>();
// Original formal room selection only. Reuse phase guards, never ordinary
// action custody, authorizer, allocation claims or an ingress grant.
const originalFormalNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
// Dedicated fresh #854 alone; never lend formal, ordinary or terrain claims.
const originalCreekPairNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
// Existing scoped #845 native file, never a generic Orchard or travel grant.
const originalOrchardChapterNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
// Only the existing independently selected #886 fresh allocation.
const originalCreekKilnSouthNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalNightOwnRackShiftNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalArchiveCaseRelayNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalDawnCreekKilnArchiveNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalDawnCreekOrchardSugarNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalCloudOwnEmptyKitNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalDawnTwoWaterlinesNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalSugarOwnLocalNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalWindShiftOrderNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const originalSaltOwnBeaconNativePhaseControls=new WeakMap<SqlConnection,OriginalOrdinaryAdapterControl>();
const ordinaryRootSqliteActions=[
  'SQLITE_OK','SQLITE_DENY','SQLITE_PRAGMA','SQLITE_ATTACH','SQLITE_DETACH',
  'SQLITE_TRANSACTION','SQLITE_SAVEPOINT','SQLITE_INSERT','SQLITE_UPDATE','SQLITE_DELETE','SQLITE_DROP_TABLE',
  'SQLITE_ALTER_TABLE','SQLITE_CREATE_TEMP_INDEX','SQLITE_CREATE_TEMP_TABLE','SQLITE_CREATE_TEMP_TRIGGER',
  'SQLITE_CREATE_TEMP_VIEW','SQLITE_CREATE_TRIGGER','SQLITE_DROP_TRIGGER',
] as const;
type OrdinaryRootSqliteActions=Record<typeof ordinaryRootSqliteActions[number],number>;
type OrdinaryRootAuthorize=(action:number,a:string|null,b:string|null,database:string|null,origin:string|null)=>number;
// Only the new selected file can enter this native authorizer's terminal
// read-only state. The original ordinary default authorizer is unchanged.
function originalOwn711TerminalReadCodes():ReadonlySet<number>|null{
  const native=process.getBuiltinModule('node:sqlite') as {constants?:Record<string,unknown>}|undefined;
  const names=['SQLITE_SELECT','SQLITE_READ','SQLITE_FUNCTION','SQLITE_RECURSIVE'];
  const codes=names.map(n=>native?.constants?.[n]);
  return codes.every(n=>typeof n==='number'&&Number.isInteger(n))?new Set(codes as number[]):null;
}
const originalOwn711TerminalPragmas=new Set(['database_list','journal_mode','synchronous','locking_mode','foreign_keys',
  'writable_schema','read_uncommitted','ignore_check_constraints','data_version','schema_version','page_count']);
const originalOwn711MetadataPragmas=new Set(['table_list','table_info','table_xinfo','index_list','index_info','index_xinfo',
  'quick_check','integrity_check','foreign_key_check']);
function originalOrdinaryNativeAuthorizer(){
  const native=process.getBuiltinModule('node:sqlite') as {
    DatabaseSync?:{prototype:object};constants?:Partial<OrdinaryRootSqliteActions>;
  }|undefined;
  const p=native?.DatabaseSync?.prototype;
  const member=p&&Object.getOwnPropertyDescriptor(p,'setAuthorizer')?.value;
  if(typeof member!=='function'||!native?.constants)return null;
  const selected=native.constants;
  if(!ordinaryRootSqliteActions.every(k=>Number.isInteger(selected[k])))return null;
  const constants=Object.freeze(Object.fromEntries(ordinaryRootSqliteActions.map(k=>[k,selected[k]]))) as OrdinaryRootSqliteActions;
  return {prototype:p,install:member as (this:NodeSqliteDb,c:OrdinaryRootAuthorize)=>void,constants};
}
/** Existing first-party SQLite stores on the selected normal raw use the
 * same native root AND held status. No untrusted SQL or write lease is returned. */
export function originalOrdinaryManagedSqlScope(conn:SqlConnection):Readonly<{
  root<T>(operation:()=>T):T;savepoint<T>(operation:()=>T):T;
}>|null{
  const gate=originalOrdinaryAdapterControls.get(conn);
  if(!gate)return null;
  if(!hasOriginalNodeSqliteAdapter(conn))throw Error('Selected ordinary native adapter identity is unavailable');
  return Object.freeze({
    root<T>(operation:()=>T):T{
      if(!gate.nativePhase(false))throw Error('Selected native store needs its idle original ordinary root');
      return conn.transaction(operation);
    },
    savepoint<T>(operation:()=>T):T{
      if(!gate.nativePhase(false)&&!gate.nativePhase(true))
        throw Error('Selected native store has no known same ordinary transaction');
      return conn.transaction(operation);
    },
  });
}
const originalOrdinarySafetyPragmas=new Set([
  'locking_mode','journal_mode','synchronous','writable_schema','ignore_check_constraints',
  'read_uncommitted','foreign_keys','temp_store','trusted_schema','query_only','schema_version',
]);

const originalSelfOpenedNodeSqliteAdapters=new WeakSet<SqlConnection>();
const originalSelfOpenedNodeSqliteReads=new WeakMap<SqlConnection,()=>boolean>();
const originalSelfOpenedNodeSqliteNativePhases=new WeakMap<SqlConnection,()=>boolean|null>();

/** Identity of the actual privately self-opened Node SQLite connection.
 * A public structural adapter or a replaced operation is not the original. */
export function hasOriginalNodeSqliteAdapter(conn:SqlConnection):boolean {
  return originalSelfOpenedNodeSqliteAdapters.has(conn)&&
    originalSelfOpenedNodeSqliteReads.get(conn)?.()===true;
}

/** Native SQLite phase of the original privately opened connection only.
 * Unlike the legacy wrapper this never reads or infers from JS savepoint depth.
 * No SQL, rollback, commit, scope or grant is provided here. */
export function readOriginalNodeSqliteNativeTransactionActive(conn:SqlConnection):boolean|null {
  if(!hasOriginalNodeSqliteAdapter(conn))return null;
  return originalSelfOpenedNodeSqliteNativePhases.get(conn)?.()??null;
}

/** Only the self-open native adapter's exact connection supports this stop. */
export function canFenceOriginalOrdinaryNpcJamConnection(conn: SqlConnection): boolean {
  return conn.nativeTransactionStatusSupported === true && nativeNpcJamSqliteFences.has(conn);
}

/** The original jam writer calls this only after its outer transaction exited
 * without confirmed native idle. This is not a rollback or a commit receipt. */
export function fenceOriginalOrdinaryNpcJamConnection(conn: SqlConnection): void {
  const fence = nativeNpcJamSqliteFences.get(conn);
  if (fence !== undefined) fence.held = true;
}

export function nodeSqliteConnection(db: NodeSqliteDb): SqlConnection {
  return buildNativeNodeSqliteConnection(db);
}
function buildNativeNodeSqliteConnection(db:NodeSqliteDb,selected?:OriginalNativePhaseMode):SqlConnection{
  /* 事务嵌套深度:0 = 没有活动事务。>0 时第 N 层用 `SAVEPOINT ws_sp_N`
     (与 `better-sqlite3` 的 `transaction()` 同名语义),而不是再 `BEGIN`。 */
  let txDepth = 0;
  const npcJamFence = { held: false };
  const requireIdleAfterNpcJam = () => {
    if (!npcJamFence.held) return;
    // In particular, all/get may execute statements with RETURNING.
    if (txDepth === 0 && db.isTransaction === false) {
      npcJamFence.held = false;
      return;
    }
    throw Error('Native SQLite held after unconfirmed ordinary NPC jam');
  };
  const formalPhaseSelected=selected===originalFormalNativePhaseMode;
  const creekPairPhaseSelected=selected===originalCreekPairNativePhaseMode;
  const orchardChapterPhaseSelected=selected===originalOrchardChapterNativePhaseMode;
  const creekKilnSouthPhaseSelected=selected===originalCreekKilnSouthNativePhaseMode;
  const own711PhaseSelected=selected===originalOwn711NativePhaseMode;
  const saltOwnBeaconPhaseSelected=selected===originalSaltOwnBeaconNativePhaseMode;
  const cloudOwnEmptyKitPhaseSelected=selected===originalCloudOwnEmptyKitNativePhaseMode;
  const nightOwnRackShiftPhaseSelected=selected===originalNightOwnRackShiftNativePhaseMode;
  const dawnTwoWaterlinesPhaseSelected=selected===originalDawnTwoWaterlinesNativePhaseMode;
  const windShiftOrderPhaseSelected=selected===originalWindShiftOrderNativePhaseMode;
  const archiveCaseRelayPhaseSelected=selected===originalArchiveCaseRelayNativePhaseMode;
  const sugarOwnLocalPhaseSelected=selected===originalSugarOwnLocalNativePhaseMode;
  const dawnCreekKilnArchivePhaseSelected=selected===originalDawnCreekKilnArchiveNativePhaseMode;
  const dawnCreekOrchardSugarPhaseSelected=selected===originalDawnCreekOrchardSugarNativePhaseMode;
  const requiresRealSelfOpenedPhase=formalPhaseSelected||creekPairPhaseSelected||orchardChapterPhaseSelected||creekKilnSouthPhaseSelected||own711PhaseSelected||saltOwnBeaconPhaseSelected||cloudOwnEmptyKitPhaseSelected||nightOwnRackShiftPhaseSelected||dawnTwoWaterlinesPhaseSelected||archiveCaseRelayPhaseSelected||windShiftOrderPhaseSelected||sugarOwnLocalPhaseSelected||dawnCreekKilnArchivePhaseSelected||dawnCreekOrchardSugarPhaseSelected;
  let own711MarkerDepth=0,own711TerminalReadOnly=false;
  const selectedNativeGetter=requiresRealSelfOpenedPhase?Object.getOwnPropertyDescriptor(db,'isTransaction')?.get:undefined;
  const nativePhase=():boolean|undefined=>{
    if(!requiresRealSelfOpenedPhase)return db.isTransaction;
    if(!selectedNativeGetter||Object.getOwnPropertyDescriptor(db,'isTransaction')?.get!==selectedNativeGetter)return undefined;
    const active:unknown=Reflect.apply(selectedNativeGetter,db,[]);
    return typeof active==='boolean'?active:undefined;
  };
  let controlDepth=0;
  const control=(statement:string)=>{
    controlDepth++;
    try{db.exec(statement);}finally{controlDepth--;}
  };
  const ordinary:OriginalOrdinaryAdapterControl|null=(selected===originalOrdinaryPlayAdapterMode||requiresRealSelfOpenedPhase)?{
    held:false,protected:false,ownPath:null,
    ...(dawnTwoWaterlinesPhaseSelected||archiveCaseRelayPhaseSelected||windShiftOrderPhaseSelected||sugarOwnLocalPhaseSelected||dawnCreekKilnArchivePhaseSelected||dawnCreekOrchardSugarPhaseSelected?{nativeControlSource:()=>controlDepth>0}:{}),
    nativePhase(active){return !this.held&&nativePhase()===active&&(active?txDepth>0:txDepth===0);},
    protect(){
      const a=originalOrdinaryNativeAuthorizer();
      if(!a||Object.getPrototypeOf(db)!==a.prototype||!this.nativePhase(false)||this.protected)return false;
      const c=a.constants,self=this,readCodes=own711PhaseSelected?originalOwn711TerminalReadCodes():null;
      if(own711PhaseSelected&&!readCodes)return false;
      const marker=own711PhaseSelected?originalOwn711FileMarker:originalOrdinaryPlayMarker;
      a.install.call(db,(action,arg1,arg2,database,origin)=>{
        // Actual SQLite parse-tree authorization, not string matching or a
        // caller read. No reentrant reads/SQLite calls in this callback.
        if(self.held&&!(controlDepth>0&&(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)))
          return c.SQLITE_DENY;
        const ownMarkerUpdate=own711PhaseSelected&&own711MarkerDepth===1&&action===c.SQLITE_UPDATE&&
          arg1?.toLowerCase()===marker&&database==='main'&&origin===null&&
          (arg2==='phase'||arg2==='frame'||arg2==='cut_json');
        if(own711PhaseSelected&&own711TerminalReadOnly){
          const pragma=action===c.SQLITE_PRAGMA&&arg1!==null&&
            (arg2===null&&originalOwn711TerminalPragmas.has(arg1.toLowerCase())||
              originalOwn711MetadataPragmas.has(arg1.toLowerCase()));
          if(!ownMarkerUpdate&&!pragma&&!readCodes?.has(action)&&
             !(controlDepth>0&&(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)))return c.SQLITE_DENY;
        }
        if(action===c.SQLITE_ATTACH||action===c.SQLITE_DETACH||
            action===c.SQLITE_CREATE_TEMP_INDEX||action===c.SQLITE_CREATE_TEMP_TABLE||
            action===c.SQLITE_CREATE_TEMP_TRIGGER||action===c.SQLITE_CREATE_TEMP_VIEW)return c.SQLITE_DENY;
        if((action===c.SQLITE_CREATE_TRIGGER||action===c.SQLITE_DROP_TRIGGER)&&
            arg2?.toLowerCase()===marker)return c.SQLITE_DENY;
        if((action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)&&controlDepth===0)
          return c.SQLITE_DENY;
        if(action===c.SQLITE_PRAGMA&&arg2!==null&&arg1!==null&&
            originalOrdinarySafetyPragmas.has(arg1.toLowerCase()))return c.SQLITE_DENY;
        if((action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE||action===c.SQLITE_DELETE||
            action===c.SQLITE_DROP_TABLE)&&arg1?.toLowerCase()===marker&&!ownMarkerUpdate)
          return c.SQLITE_DENY;
        if(action===c.SQLITE_ALTER_TABLE&&arg2?.toLowerCase()===marker)
          return c.SQLITE_DENY;
        return c.SQLITE_OK;
      });
      this.protected=true;
      return true;
    },
  }:null;
  const requireSameOrdinaryPath=(gate:OriginalOrdinaryAdapterControl)=>{
    if(gate.held||gate.ownPath?.()!==true){
      gate.held=true;
      throw Error('Original ordinary player file is held or changed');
    }
  };
  const nativeAgrees=(gate:OriginalOrdinaryAdapterControl)=>{
    try{return gate.nativePhase(txDepth>0);}catch{return false;}
  };
  function requireOrdinaryNativePhase(gate:OriginalOrdinaryAdapterControl){
    if(!nativeAgrees(gate)){
      gate.held=true;
      throw Error('Original ordinary JS and native SQLite phases diverged');
    }
    if(txDepth===0)requireSameOrdinaryPath(gate);
  }
  const requireUsable=()=>{
    if(ordinary)requireOrdinaryNativePhase(ordinary);
    requireIdleAfterNpcJam();
  };
  function withOrdinaryNativePhase<T>(call:()=>T):T{
    requireUsable();
    try{
      const out=call();
      if(ordinary)requireOrdinaryNativePhase(ordinary);
      return out;
    }catch(e){
      // SQLite can automatically roll back the entire outer transaction
      // on some errors. A lower caller may catch the error and still try
      // old SQL, so mark before returning control, not at outer COMMIT.
      if(ordinary&&!nativeAgrees(ordinary))ordinary.held=true;
      throw e;
    }
  }
  function originalOrdinaryTransaction<T>(fn:()=>T,gate:OriginalOrdinaryAdapterControl):T{
    if(!gate.nativePhase(false)){
      gate.held=true;
      throw Error('Original ordinary root did not start idle');
    }
    let entered=false,commitAttempted=false;
    try{
      control('BEGIN IMMEDIATE');
      if(nativePhase()!==true){gate.held=true;throw Error('Original ordinary active root is unconfirmed');}
      entered=true;
      txDepth=1;
      const result=fn();
      if(gate.held||nativePhase()!==true)throw Error('Original ordinary root changed before commit');
      requireSameOrdinaryPath(gate);
      commitAttempted=true;
      control('COMMIT');
      if(nativePhase()!==false)throw Error('Original ordinary native COMMIT did not confirm idle');
      requireSameOrdinaryPath(gate);
      return result;
    }catch(e){
      // The engine's known successful rollback on the same entered root
      // drains an ordinary pre-COMMIT error only. A thrown COMMIT, changed
      // transaction or failed rollback never gains permission from idle.
      let known=false;
      try{
        const before=nativePhase();
        if(before===true){
          // Native control cleanup does not imply commit or reopen. While
          // held it is intentionally the only allowed SQLite control call.
          control('ROLLBACK');
          known=entered&&!commitAttempted&&nativePhase()===false;
        }else known=!entered&&!commitAttempted&&before===false;
      }catch{/* retain the original root error */}
      if(!known||commitAttempted)gate.held=true;
      throw e;
    }finally{txDepth=0;}
  }
  function originalOrdinarySavepoint<T>(fn:()=>T,gate:OriginalOrdinaryAdapterControl):T{
    const sp='ws_sp_'+txDepth;
    try{
      requireOrdinaryNativePhase(gate);
      control('SAVEPOINT '+sp);
      if(nativePhase()!==true)throw Error('Original ordinary native savepoint begin is unconfirmed');
    }catch(e){gate.held=true;throw e;}
    txDepth++;
    let releasing=false;
    try{
      const out=fn();
      requireOrdinaryNativePhase(gate);
      releasing=true;
      control('RELEASE '+sp);
      requireOrdinaryNativePhase(gate);
      return out;
    }catch(e){
      let known=false;
      try{
        if(!releasing&&nativePhase()===true){
          control('ROLLBACK TO '+sp);
          if(nativePhase()!==true)throw Error('Original ordinary native savepoint rollback lost its root');
          control('RELEASE '+sp);
          known=nativePhase()===true;
        }
      }catch{/* keep original savepoint error */}
      if(!known||releasing)gate.held=true;
      throw e;
    }finally{txDepth--;}
  }
  const connection: SqlConnection = {
    exec: (sql) => withOrdinaryNativePhase(()=>db.exec(sql)),
    all: (sql, params) => {
      return withOrdinaryNativePhase(()=>db.prepare(sql).all(...(params as unknown[])) as Record<string, unknown>[]);
    },
    get: (sql, params) => {
      return withOrdinaryNativePhase(()=>db.prepare(sql).get(...(params as unknown[])) as Record<string, unknown> | undefined);
    },
    run: (sql, params) => {
      return withOrdinaryNativePhase(()=>db.prepare(sql).run(...(params as unknown[])));
    },
    nativeTransactionStatusSupported: 'isTransaction' in db,
    isTransactionActive: () => {
      if(requiresRealSelfOpenedPhase&&ordinary){
        // A tracked depth alone can neither confirm a root nor start a
        // late SAVEPOINT outside a lost original native transaction.
        requireOrdinaryNativePhase(ordinary);
        return txDepth>0;
      }
      return txDepth > 0 || (db.isTransaction ?? true);
    },
    transaction: <T,>(fn: () => T): T => {
      requireUsable();
      if(ordinary)return txDepth===0?originalOrdinaryTransaction(fn,ordinary):originalOrdinarySavepoint(fn,ordinary);
      const sp = txDepth > 0 ? `ws_sp_${txDepth}` : null;
      if (sp === null) db.exec('BEGIN');
      else db.exec(`SAVEPOINT ${sp}`);
      txDepth += 1;
      try {
        const r = fn();
        if (sp === null) db.exec('COMMIT');
        else db.exec(`RELEASE ${sp}`);
        return r;
      } catch (e) {
        if (sp === null) {
          db.exec('ROLLBACK');
        } else {
          /* 先回到 savepoint,再 `RELEASE` 真正弹出这一层 ——
             只 `ROLLBACK TO` 不 `RELEASE`,savepoint 会一直堆在栈上。 */
          db.exec(`ROLLBACK TO ${sp}`);
          db.exec(`RELEASE ${sp}`);
        }
        throw e;
      } finally {
        txDepth -= 1;
      }
    },
    close: () => {
      if(dawnTwoWaterlinesPhaseSelected)throw Error('Selected Dawn closes only after its exact private terminal decision');
      if(sugarOwnLocalPhaseSelected)throw Error('Selected Sugar closes only after its own exact private terminal decision');
      if(windShiftOrderPhaseSelected)throw Error('Selected Windpass closes only after its exact private terminal decision');
      if(archiveCaseRelayPhaseSelected)throw Error('Selected archive closes only after its exact original terminal decision');
      if(dawnCreekKilnArchivePhaseSelected)throw Error('Selected four-region file closes only after its exact terminal decision');
      if(dawnCreekOrchardSugarPhaseSelected)throw Error('Selected supply-journey file closes only after its exact terminal decision');
      db.close();
    },
  };
  if(ordinary){
    if(formalPhaseSelected)originalFormalNativePhaseControls.set(connection,ordinary);
    else if(creekPairPhaseSelected)originalCreekPairNativePhaseControls.set(connection,ordinary);
    else if(orchardChapterPhaseSelected)originalOrchardChapterNativePhaseControls.set(connection,ordinary);
    else if(creekKilnSouthPhaseSelected)originalCreekKilnSouthNativePhaseControls.set(connection,ordinary);
    else if(nightOwnRackShiftPhaseSelected)originalNightOwnRackShiftNativePhaseControls.set(connection,ordinary);
    else if(archiveCaseRelayPhaseSelected)originalArchiveCaseRelayNativePhaseControls.set(connection,ordinary);
    else if(dawnCreekKilnArchivePhaseSelected)originalDawnCreekKilnArchiveNativePhaseControls.set(connection,ordinary);
    else if(dawnCreekOrchardSugarPhaseSelected)originalDawnCreekOrchardSugarNativePhaseControls.set(connection,ordinary);
    else if(cloudOwnEmptyKitPhaseSelected)originalCloudOwnEmptyKitNativePhaseControls.set(connection,ordinary);
    else if(dawnTwoWaterlinesPhaseSelected)originalDawnTwoWaterlinesNativePhaseControls.set(connection,ordinary);
    else if(sugarOwnLocalPhaseSelected)originalSugarOwnLocalNativePhaseControls.set(connection,ordinary);
    else if(windShiftOrderPhaseSelected)originalWindShiftOrderNativePhaseControls.set(connection,ordinary);
    else if(saltOwnBeaconPhaseSelected)originalSaltOwnBeaconNativePhaseControls.set(connection,ordinary);
    else if(own711PhaseSelected){
      originalOwn711NativeControls.set(connection,ordinary);
      originalOwn711MarkerControls.set(connection,Object.freeze({
        write<T>(work:()=>T):T{
          if(!ordinary.protected||!ordinary.nativePhase(true)||own711MarkerDepth!==0)
            throw Error('Selected 711 marker update requires its actual native root');
          own711MarkerDepth=1;
          try{return work();}finally{own711MarkerDepth=0;}
        },
        freeze(next:boolean){
          if(!ordinary.protected||!ordinary.nativePhase(false)||own711MarkerDepth!==0)return false;
          own711TerminalReadOnly=next;return true;
        },
      }));
    }else originalOrdinaryAdapterControls.set(connection,ordinary);
  }
  nativeNpcJamSqliteFences.set(connection, npcJamFence);
  return connection;
}

/** Only this module's genuine DatabaseSync openers call this helper. In
 * particular, nodeSqliteConnection() keeps its original structural support
 * and NPC jam capability, but it cannot mint the self-opened identity. */
function selfOpenedNodeSqliteConnection(db:NodeSqliteDb,selected?:OriginalNativePhaseMode):SqlConnection {
  const conn=buildNativeNodeSqliteConnection(db,selected);
  try{
    const node=process.getBuiltinModule('node:sqlite') as {DatabaseSync?:{prototype:object}}|undefined;
    const native=node?.DatabaseSync?.prototype;
    if(!native||Object.getPrototypeOf(db)!==native||conn.nativeTransactionStatusSupported!==true)return conn;
    const open=Object.getOwnPropertyDescriptor(db,'isOpen')?.get;
    const phase=Object.getOwnPropertyDescriptor(db,'isTransaction')?.get;
    const location=Object.getOwnPropertyDescriptor(native,'location')?.value;
    const nativeExec=Object.getOwnPropertyDescriptor(native,'exec')?.value;
    const nativePrepare=Object.getOwnPropertyDescriptor(native,'prepare')?.value;
    const nativeClose=Object.getOwnPropertyDescriptor(native,'close')?.value;
    if(!open||!phase||typeof location!=='function'||typeof nativeExec!=='function'||
        typeof nativePrepare!=='function'||typeof nativeClose!=='function')return conn;
    // Native accessors and location unwrap the real receiver. No SQL is
    // prepared or executed. Memory storage is still a real adapter, not file evidence.
    if(Reflect.apply(open,db,[])!==true||typeof Reflect.apply(phase,db,[])!=='boolean')return conn;
    const main=Reflect.apply(location,db,['main']);
    if(main!==null&&typeof main!=='string')return conn;
    const original=Object.freeze({...conn});
    const current=()=>{
      try{
        return Object.getPrototypeOf(db)===native&&Object.getOwnPropertyDescriptor(db,'isOpen')?.get===open&&
          Object.getOwnPropertyDescriptor(db,'isTransaction')?.get===phase&&db.exec===nativeExec&&
          db.prepare===nativePrepare&&db.close===nativeClose&&conn.exec===original.exec&&
          conn.get===original.get&&conn.all===original.all&&conn.run===original.run&&
          conn.close===original.close&&conn.transaction===original.transaction&&
          conn.isTransactionActive===original.isTransactionActive&&conn.nativeTransactionStatusSupported===true&&
          Reflect.apply(open,db,[])===true&&typeof Reflect.apply(phase,db,[])==='boolean';
      }catch{return false;}
    };
    if(current()){
      originalSelfOpenedNodeSqliteAdapters.add(conn);
      originalSelfOpenedNodeSqliteReads.set(conn,current);
      originalSelfOpenedNodeSqliteNativePhases.set(conn,()=>{
        try{
          const active=Reflect.apply(phase,db,[]);
          return typeof active==='boolean'?active:null;
        }catch{return null;}
      });
    }
  }catch{/* Older or unknown native builds keep the original wrapper, without this proof. */}
  return conn;
}

/** Exact private format tag shared by the new optional regional workshops.
 * Reading a tag is never evidence that a private file can be resumed. */
export const R2_PRIVATE_REGIONAL_WORKSHOP_MARKER='r2_private_regional_workshop_native_v1';
export const R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER='r2_original_orchard_own_local_file_v1';
export const R2_ORIGINAL_NIGHT_OWN_RACK_SHIFT_PRIVATE_FILE_MARKER='r2_original_night_rack_shift_file_v1';
export const R2_ORIGINAL_CLOUD_OWN_EMPTY_KIT_PRIVATE_FILE_MARKER='r2_original_cloud_own_empty_kit_file_v1';
export const R2_ORIGINAL_DAWN_TWO_WATERLINES_PRIVATE_FILE_MARKER='r2_original_dawn_two_waterlines_file_v1';
export const R2_ORIGINAL_DAWN_TWO_WATERLINES_INCUMBENT_MARKER='r2_dawn_two_waterline_incumbent_v1';
export const R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER='r2_original_dawn_two_waterlines_postal_file_v1';
export const R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER='r2_original_dawn_two_waterlines_postal_bookmark_file_v1';
export const R2_ORIGINAL_DAWN_WEST_FILE_MARKER='r2_original_dawn_west_roundtrip_file_v1';
export const R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER='r2_original_dawn_creek_orchard_file_v1';
export const R2_ORIGINAL_SUGAR_OWN_LOCAL_FILE_MARKER='r2_original_sugar_own_local_file_v1';
const sugarOwnLocalFormatTags=Object.freeze([R2_ORIGINAL_SUGAR_OWN_LOCAL_FILE_MARKER,SUGAR_OWN_LOCAL_JOURNAL_TABLE,
  SUGAR_OWN_LOCAL_SLOTS_TABLE,SUGAR_OWN_LOCAL_OVEN_TABLE,SUGAR_OWN_LOCAL_RESIDENTS_TABLE]);
const sugarOwnLocalSqlSlots=sugarOwnLocalFormatTags.map(()=>'?').join(',');
const SUGAR_OWN_LOCAL_FORMAT_LOOKUP='SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+sugarOwnLocalSqlSlots+')'+
  ' OR tbl_name COLLATE NOCASE IN ('+sugarOwnLocalSqlSlots+') LIMIT 1';
const sugarOwnLocalSqlParams=Object.freeze([...sugarOwnLocalFormatTags,...sugarOwnLocalFormatTags]);
export const DAWN_POSTAL_STATION_TABLE='r2_dawn_own_postal_stations_v1';
export const R2_ORIGINAL_SALT_OWN_BEACON_PRIVATE_FILE_MARKER='r2_original_salt_own_beacon_file_v1';
const originalFormalFileMarker='r2_formal_original_file_owner_v1';
const originalFormalD2FileMarker='r2_formal_own_creek_d2_file_v1';
const formalOriginalRaw=new WeakSet<SqlConnection>();
const formalOriginalD2Raw=new WeakSet<SqlConnection>();
const K8_T1_DRY_ALLOCATION_MARKER='r2_k8_t1_dry_allocation_v1';
const k8T1DryRaw=new WeakSet<SqlConnection>();
export const R2_ORIGINAL_WIND_SHIFT_ORDER_PRIVATE_FILE_MARKER='r2_original_wind_shift_order_file_v1';
const originalWindShiftOrderTables=Object.freeze([
  'r2_original_wind_shift_order_journal_v1','r2_original_wind_shift_order_incumbents_v1','r2_original_wind_shift_order_appointments_v1',
] as const);
const windShiftOrderFormatTags=Object.freeze([R2_ORIGINAL_WIND_SHIFT_ORDER_PRIVATE_FILE_MARKER,...originalWindShiftOrderTables]);
export const R2_ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_FILE_MARKER='r2_original_dawn_creek_kiln_archive_file_v1';
const DAWN_CREEK_KILN_ARCHIVE_TABLES=Object.freeze([
  R2_ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_FILE_MARKER,'r2_dawn_own_creek_kiln_archive_crossing_v1',
  'r2_dawn_creek_kiln_archive_business_v1','r2_dcka_dawn_incumbent_v1',
]);
const dawnCreekKilnArchiveSqlSlots=DAWN_CREEK_KILN_ARCHIVE_TABLES.map(()=>'?').join(',');
function dawnCreekKilnArchiveFormatTagSeen(raw:SqlConnection):boolean{
  return raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+dawnCreekKilnArchiveSqlSlots+
    ') OR tbl_name COLLATE NOCASE IN ('+dawnCreekKilnArchiveSqlSlots+') LIMIT 1',
    [...DAWN_CREEK_KILN_ARCHIVE_TABLES,...DAWN_CREEK_KILN_ARCHIVE_TABLES])!==undefined;
}
export const R2_ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_MARKER='r2_original_dawn_creek_orchard_sugar_file_v1';
const DAWN_CREEK_ORCHARD_SUGAR_TABLES=Object.freeze([
  R2_ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_MARKER,'r2_dawn_own_creek_orchard_sugar_crossing_v1',
  'r2_dawn_creek_orchard_sugar_business_v1','r2_dcos_dawn_incumbent_v1','r2_dawn_own_creek_orchard_sugar_freight_v1',
  'r2_dcos_origin_residents_v1','r2_dcos_orchard_crop_cut_v1','r2_dcos_sugar_exposure_v1',
  'r2_dcos_sugar_slots_v1','r2_dcos_sugar_oven_v1','r2_dcos_orchard_k_slot_v1',
]);
const dawnCreekOrchardSugarSqlSlots=DAWN_CREEK_ORCHARD_SUGAR_TABLES.map(()=>'?').join(',');
function dawnCreekOrchardSugarFormatTagSeen(raw:SqlConnection):boolean{
  return raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+dawnCreekOrchardSugarSqlSlots+
    ') OR tbl_name COLLATE NOCASE IN ('+dawnCreekOrchardSugarSqlSlots+') LIMIT 1',
    [...DAWN_CREEK_ORCHARD_SUGAR_TABLES,...DAWN_CREEK_ORCHARD_SUGAR_TABLES])!==undefined;
}
const R2_PRIVATE_REGIONAL_MARKERS=Object.freeze([
  ...DAWN_CREEK_KILN_ARCHIVE_TABLES,
  ...DAWN_CREEK_ORCHARD_SUGAR_TABLES,
  ...windShiftOrderFormatTags,
  R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,
  ...sugarOwnLocalFormatTags,
  'r2_night_kiln_joint_host_v1',
  'r2_salt_t3_t4_joint_host_v1',
  'r2_lowlands_sealed_sugar_terrain_v1',
  originalFormalFileMarker,
  originalFormalD2FileMarker,
  K8_T1_DRY_ALLOCATION_MARKER,
  R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER,
  R2_ORIGINAL_SALT_OWN_BEACON_PRIVATE_FILE_MARKER,
  R2_ORIGINAL_CLOUD_OWN_EMPTY_KIT_PRIVATE_FILE_MARKER,
  R2_ORIGINAL_NIGHT_OWN_RACK_SHIFT_PRIVATE_FILE_MARKER,
  ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL,
  R2_ORIGINAL_DAWN_TWO_WATERLINES_PRIVATE_FILE_MARKER,
  DAWN_TWO_WATERLINE_JOURNAL_TABLE,
  R2_ORIGINAL_DAWN_TWO_WATERLINES_INCUMBENT_MARKER,
  R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER,DAWN_POSTAL_TABLE,DAWN_POSTAL_STATION_TABLE,
  R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER,DAWN_BOOKMARK_TABLE,
  R2_ORIGINAL_DAWN_WEST_FILE_MARKER,DAWN_WEST_ROUNDTRIP_TABLE,
  R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER,DAWN_CREEK_ORCHARD_CROSSING_TABLE,CREEK_ORCHARD_CHAPTER_TABLE,
]);
const dawnTwoWaterlineFormatTags=Object.freeze([
  R2_ORIGINAL_DAWN_TWO_WATERLINES_PRIVATE_FILE_MARKER,DAWN_TWO_WATERLINE_JOURNAL_TABLE,
  R2_ORIGINAL_DAWN_TWO_WATERLINES_INCUMBENT_MARKER,
  R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER,DAWN_POSTAL_TABLE,DAWN_POSTAL_STATION_TABLE,
  R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER,DAWN_BOOKMARK_TABLE,
  R2_ORIGINAL_DAWN_WEST_FILE_MARKER,DAWN_WEST_ROUNDTRIP_TABLE,
  R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER,DAWN_CREEK_ORCHARD_CROSSING_TABLE,CREEK_ORCHARD_CHAPTER_TABLE,
]);
const privateRegionalSqlSlots=R2_PRIVATE_REGIONAL_MARKERS.map(()=>'?').join(',');
const dawnTwoWaterlineSqlSlots=dawnTwoWaterlineFormatTags.map(()=>'?').join(',');
const windShiftOrderSqlSlots=windShiftOrderFormatTags.map(()=>'?').join(',');
const R2_PRIVATE_REGIONAL_LOOKUP=
  'SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+privateRegionalSqlSlots+')'+
  ' OR tbl_name COLLATE NOCASE IN ('+dawnTwoWaterlineSqlSlots+')'+
  ' OR tbl_name COLLATE NOCASE IN (?,?)'+
  ' OR tbl_name COLLATE NOCASE IN ('+windShiftOrderSqlSlots+')'+
  ' OR tbl_name COLLATE NOCASE IN ('+sugarOwnLocalSqlSlots+')'+
  ' OR tbl_name COLLATE NOCASE IN ('+dawnCreekKilnArchiveSqlSlots+')'+
  ' OR tbl_name COLLATE NOCASE IN ('+dawnCreekOrchardSugarSqlSlots+') LIMIT 1';
const privateRegionalSqlParams=Object.freeze([...R2_PRIVATE_REGIONAL_MARKERS,...dawnTwoWaterlineFormatTags,
  ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL,...windShiftOrderFormatTags,...sugarOwnLocalFormatTags,...DAWN_CREEK_KILN_ARCHIVE_TABLES,
  ...DAWN_CREEK_ORCHARD_SUGAR_TABLES]);
function windShiftOrderFormatTagSeen(raw:SqlConnection):boolean{
  return raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+windShiftOrderSqlSlots+
    ') OR tbl_name COLLATE NOCASE IN ('+windShiftOrderSqlSlots+') LIMIT 1',
    [...windShiftOrderFormatTags,...windShiftOrderFormatTags])!==undefined;
}
function archiveCaseRelayFormatTagSeen(raw:SqlConnection):boolean{
  return raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?) LIMIT 1',
    [ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL,ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL])!==undefined;
}
const R2_PRIVATE_REGIONAL_REFUSAL='普通世界不能装配已标记的 R2 本地区域专档';
export const R2_PRIVATE_DAWN_RESIDENTS_EDITION='dawn-town-private-first-residents@1';
const privateFreshDawnResidentSources=new WeakSet<SqlConnection>();

/** Same cold read for an already injected native SQLite adapter as for a
 * normal opener. An ambiguous/unreadable schema is not ordinary authority. */
export function assertOrdinaryR2RegionalDb(db:unknown):void{
  if(!(db instanceof SqliteDb))return;
  const raw=SqliteDb.prototype.connection.call(db);
  if(formalOriginalRaw.has(raw)||privateFreshDawnResidentSources.has(raw)||k8T1DryRaw.has(raw)||
      privateOriginalOrchardNativeRoots.has(raw)||privateOriginalSaltOwnBeaconNativeRoots.has(raw)||
      privateOriginalCloudOwnEmptyKitNativeRoots.has(raw)||privateOriginalNightOwnRackShiftNativeRoots.has(raw)||
      privateOriginalDawnTwoWaterlinesNativeRoots.has(raw)||
      privateOriginalArchiveCaseRelayNativeRoots.has(raw)||privateOriginalWindShiftOrderNativeRoots.has(raw)||
      privateOriginalSugarOwnLocalNativeRoots.has(raw)||privateOriginalDawnCreekKilnArchiveNativeRoots.has(raw)||
      privateOriginalDawnCreekOrchardSugarNativeRoots.has(raw)||
      mustHoldOriginalOrdinaryPlayOutsideService(raw)||
      raw.get(R2_PRIVATE_REGIONAL_LOOKUP,privateRegionalSqlParams)!==undefined)
    throw Error(R2_PRIVATE_REGIONAL_REFUSAL);
}

/**
 * 打开一个零依赖 SQLite 库(内存或文件)。
 *
 * `file` 传 `':memory:'` 得临时库。生产部署若不装 `better-sqlite3`,
 * 用这个工厂即可运行全部仓储逻辑。
 */
export function openNodeSqlite(file = ':memory:', purpose: 'general' | 'ordinary-world' = 'general'): SqliteDb {
  const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: new (path: string) => NodeSqliteDb;
  };
  if (!nodeSqlite) throw new Error('当前 Node 不提供 node:sqlite(需 Node >= 22.5)');
  const raw = new nodeSqlite.DatabaseSync(file);
  try {
    // Refuse a known Lowlands file before the wrapper configures WAL or a
    // caller runs bootstrapping. This is a format fence, not an exclusive lock.
    if (purpose === 'ordinary-world' && file !== ':memory:' &&
        raw.prepare('SELECT 1 FROM main.sqlite_master WHERE name COLLATE NOCASE = ? LIMIT 1')
          .get('r2_lowlands_installation_v1') !== undefined) {
      throw new Error('普通世界拒绝使用已登记的 R2 低地专库');
    }
    if (file !== ':memory:' && raw.prepare('SELECT 1 FROM main.sqlite_master WHERE name COLLATE NOCASE = ? LIMIT 1')
      .get(V1_SWORD_SAVE_MARKER) !== undefined) throw Error('V1 sword source save needs its private opener');
    if (file !== ':memory:' && raw.prepare(R2_PRIVATE_REGIONAL_LOOKUP).get(...privateRegionalSqlParams) !== undefined)
      throw Error(R2_PRIVATE_REGIONAL_REFUSAL);
    if(file!==':memory:'&&raw.prepare(ORIGINAL_ORDINARY_FORMAT_LOOKUP).get(...originalOrdinaryFormatParams)!==undefined)
      throw Error('Original ordinary play writer file needs its selected service');
    return new SqliteDb(selfOpenedNodeSqliteConnection(raw));
  } catch (configurationError) {
    /* 包装内的 PRAGMA 失败时，调用方尚未拿到句柄，只有这里能尝试关闭。 */
    try {
      raw.close();
    } catch {
      try { console.warn('[sqlite] 配置失败后，未能确认自开的原生连接已关闭。'); } catch { /* 保留原错误 */ }
    }
    throw configurationError;
  }
}

const nativeSwordDatabases = new WeakSet<SqliteDb>();
export function isV1SwordNativeDb(db: unknown): db is SqliteDb {
  return db instanceof SqliteDb && nativeSwordDatabases.has(db);
}

export const V1_SWORD_SAVE_SUFFIX = '.v1-sword-source.sqlite';

/** Local author-only opener. Never falls back to SQLite's CREATE mode. */
export function openPrivateSwordNodeSqlite(
  input: string, mode: SwordSaveMode, roomId: string,
): { db: SqliteDb; resumedEpoch: number | null } {
  if (!input || /^file:/i.test(input) || input === ':memory:' || !input.endsWith(V1_SWORD_SAVE_SUFFIX) ||
      (mode !== 'create' && mode !== 'resume') || !roomId) {
    throw Error('V1 sword source needs an explicit private local save path and room');
  }
  const node = process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync: {
      new (path: string, opts?: { readOnly?: boolean; open?: boolean }): NodeSqliteDb;
    };
  } | undefined;
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (!node || !((major === 22 && minor >= 16) || major >= 24)) {
    throw Error('Private V1 sword source requires Node 22.16+ or 24+ with native SQLite URI support');
  }
  // The native getter is installed on instances. This capability probe never opens a database.
  const unopened=new node.DatabaseSync(':memory:',{open:false});
  if (!('isTransaction' in unopened)) throw Error('V1 sword source needs native SQLite transaction state');
  const file=resolve(input);
  if (pathToFileURL(file).hostname!=='') throw Error('V1 sword source cannot use a network path');
  const noSidecars=() => ['-wal','-shm','-journal']
    .every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  if (!noSidecars()) throw Error('V1 sword source cannot open a path with existing journal files');
  if (mode==='create') closeSync(openSync(file,'wx',0o600)); // Require an existing directory.

  const original=lstatSync(file,{bigint:true});
  if (!original.isFile() || original.ino===0n || (mode==='create' && original.size!==0n)) throw Error('V1 sword source requires a regular verifiable file');
  const expectedPath=realpathSync(file), url=pathToFileURL(expectedPath);
  if (url.hostname!=='') throw Error('V1 sword source cannot use a network path');
  const uri=(readOnly:boolean) => {
    const next=new URL(url.href);
    next.searchParams.set('mode',readOnly?'ro':'rw');
    return next.href;
  };
  const currentPath=() => {
    const now=lstatSync(file,{bigint:true});
    return now.isFile() && now.dev===original.dev && now.ino===original.ino &&
      realpathSync(file)===expectedPath;
  };
  const checkMain=(c: SqlConnection): void => {
    const main=c.all('PRAGMA database_list',[]).find(r=>r.name==='main');
    if (typeof main?.file!=='string' || !main.file || realpathSync(main.file)!==expectedPath ||
        !currentPath()) throw Error('V1 sword native main is not the selected file');
  };
  const setExclusive=(c: SqlConnection): void => {
    if (c.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive') {
      throw Error('V1 sword source needs exclusive native file locking');
    }
  };
  const checkColdHeader=(): void => {
    // A foreign WAL file or pending recovery never reaches SQLite on resume.
    // See SQLite file format header offsets 18/19: both 1 means rollback journal format.
    const fd=openSync(file,'r');
    try {
      const found=fstatSync(fd,{bigint:true}), bytes=Buffer.alloc(20);
      if (!found.isFile() || found.dev!==original.dev || found.ino!==original.ino ||
          readSync(fd,bytes,0,20,0)!==20 || !bytes.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii')) ||
          bytes[18]!==1 || bytes[19]!==1 || !currentPath() || !noSidecars()) {
        throw Error('V1 sword source resume needs a clean native rollback file');
      }
    } finally {
      closeSync(fd);
    }
  };
  const checkNotLowlands=(c: SqlConnection) => {
    if(firstHuntGrowthFormatTagSeen(c))throw Error('Original first-hunt growth file needs its own selected source');
    if (c.get('SELECT 1 FROM main.sqlite_master WHERE name COLLATE NOCASE = ? LIMIT 1',
      ['r2_lowlands_installation_v1'])!==undefined) throw Error('V1 sword source cannot use R2 Lowlands');
  };
  let previousStamp: SwordSourceStamp | null=null;
  if (mode==='resume') {
    // A wrong existing file never enters a writable SQLite open or general bootstrapping.
    checkColdHeader();
    const probe=new node.DatabaseSync(uri(true),{readOnly:true});
    try {
      const c=nodeSqliteConnection(probe);
      setExclusive(c);
      checkMain(c);
      checkNotLowlands(c);
      previousStamp=readSwordSourceStamp(c,roomId);
      if (previousStamp.epoch>=Number.MAX_SAFE_INTEGER) throw Error('V1 sword writer epoch exhausted');
    } finally {
      probe.close();
    }
  }
  if (!currentPath() || !noSidecars()) throw Error('V1 sword source file changed during preflight');
  const raw=new node.DatabaseSync(uri(false));
  try {
    const c=selfOpenedNodeSqliteConnection(raw);
    setExclusive(c); // Before first access to main on this writer.
    checkMain(c);
    checkNotLowlands(c);
    let resumedEpoch: number | null=null;
    if (previousStamp!==null) {
      const locked=readSwordSourceStamp(c,roomId);
      if (c.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete' ||
          locked.epoch!==previousStamp.epoch||locked.layout!==previousStamp.layout) {
        throw Error('V1 sword source changed after read-only preflight');
      }
      c.exec('PRAGMA main.synchronous = FULL');
      if (c.get('PRAGMA main.synchronous',[])?.synchronous!==2 ||
          c.get('PRAGMA foreign_keys',[])?.foreign_keys!==1) throw Error('Unknown V1 sword source persistence mode');
      // Native first write rechecks the installation inside its root, acquiring the real file lock.
      resumedEpoch=claimSwordSourceResume(c,roomId,previousStamp);
    } else if (c.get('SELECT 1 FROM main.sqlite_master LIMIT 1',[])!==undefined) {
      throw Error('V1 sword source reservation is not empty');
    }
    if (!currentPath()) throw Error('V1 sword source file changed before boot');
    const db=new SqliteDb(c,privateSwordSqliteConfig);
    if (c.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete' ||
        c.get('PRAGMA main.synchronous',[])?.synchronous!==2 ||
        c.get('PRAGMA foreign_keys',[])?.foreign_keys!==1) throw Error('Unknown V1 sword source persistence mode');
    nativeSwordConnections.add(c);
    nativeSwordDatabases.add(db);
    return {db,resumedEpoch};
  } catch (error) {
    try { raw.close(); } catch { /* Keep the original initialization error. */ }
    throw error;
  }
}

/**
 * WAL 自动检查点阈值(页)。
 *
 * 为什么必须**显式**设(审计 P2):`journal_mode = WAL` + `synchronous = NORMAL`
 * 之后,-wal 文件只在 checkpoint 时收缩,而「何时检查点」由 `wal_autocheckpoint`
 * (引擎默认 1000 页)决定。本仓原先只设了前三条 PRAGMA,**没设这一条** ⇒
 * 这个决定交给了引擎默认值:换引擎/换版本就悄悄变了,而它正是长跑里
 * 「-wal 文件涨到几百 MB」的那个开关。
 *
 * 512 页(默认页 4 KiB ⇒ 约 2 MiB 上限)是本仓「32Hz 写入 + 小库」的折中:
 * 比默认更早回收,又不至于每个事务都检查点一次。
 * ⚠️ 单位是**页**不是字节;`better-sqlite3` 与 `node:sqlite` 接受同一语法。
 */
export const WAL_AUTOCHECKPOINT_PAGES = 512;

/**
 * VACUUM 的触发阈值:空闲页占比 ≥ 该百分比才整库重写。
 *
 * 要不要 VACUUM、什么时候做(结论 + 依据):
 *   结论:只在**启动期**做,且只有超过阈值才做;不挂高频写入路径。
 *   依据:VACUUM 把整库重写一遍(临时文件 + 全表拷贝),代价 O(库大小);
 *   而删行(`room_events` 的有界保留、归档裁剪)**只把页放回 freelist**,
 *   文件字节数不会缩 —— 长跑之后会出现「逻辑规模已封顶、文件仍然很大」。
 *   既不能省(否则文件只涨不缩),也不能随便做(每删一次就真空一次,等于把
 *   删行的收益立刻花掉)⇒ 启动期一次 + 阈值挡住空转 = 折中。
 *
 * 未做(留 owner 裁决):`PRAGMA incremental_vacuum` 需要建库时就定下的
 *   `auto_vacuum = INCREMENTAL`(持久属性),事后改等于改库的物理布局。
 */
export const VACUUM_FREELIST_PCT_THRESHOLD = 25;

/** WAL 下推荐的额外 PRAGMA(连接建立后调用一次即可)。 */
export const RECOMMENDED_PRAGMAS: readonly string[] = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA synchronous = NORMAL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA busy_timeout = 5000',
  'PRAGMA temp_store = MEMORY',
  'PRAGMA cache_size = -16000',
  /* ★ 审计 P2:检查点阈值从「引擎默认」变成**本仓的具名常量**。 */
  `PRAGMA wal_autocheckpoint = ${WAL_AUTOCHECKPOINT_PAGES}`,
];

/** 一次启动期维护(VACUUM)的结果。**必须可观测** —— 「默默没做」本身就是缺陷。 */
export interface VacuumReport {
  /** 真的执行了 VACUUM 吗。 */
  ran: boolean;
  /** `ran === false` 的原因:`empty` 空库 / `under-threshold` 没到阈值 /
   *  `in-transaction` 在事务里(SQLite 不允许)/ `failed` 执行抛错。 */
  reason: 'ok' | 'empty' | 'under-threshold' | 'in-transaction' | 'failed';
  /** 空闲页数(`PRAGMA freelist_count`)。 */
  freePages: number;
  /** 库页数(`PRAGMA page_count`)。 */
  pageCount: number;
  /** 空闲页占比(0..100);`pageCount === 0` 时记 0。 */
  freePct: number;
  /** `reason === 'failed'` 时的错误消息。 */
  error?: string;
}

/**
 * 超阈值才 VACUUM。SQLite 不允许在事务里跑 ⇒ 那种情况报 `in-transaction` 而不是
 * 抛错(启动期调用方不该因为「恰好有人开着事务」而崩)。
 */
export function maybeVacuum(
  db: SqliteDb,
  thresholdPct = VACUUM_FREELIST_PCT_THRESHOLD,
): VacuumReport {
  const pragma = (name: string): number => {
    const row = db.raw<Record<string, unknown>>(`PRAGMA ${name}`, [])[0];
    return Number(row?.[name] ?? 0) || 0;
  };
  const freePages = pragma('freelist_count');
  const pageCount = pragma('page_count');
  const freePct = pageCount > 0 ? (freePages / pageCount) * 100 : 0;
  const base = { freePages, pageCount, freePct };
  if (pageCount === 0) return { ran: false, reason: 'empty', ...base };
  if (freePages === 0 || freePct < thresholdPct) {
    return { ran: false, reason: 'under-threshold', ...base };
  }
  try {
    db.exec('VACUUM');
    return { ran: true, reason: 'ok', ...base };
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    if (/within a transaction/i.test(msg)) return { ran: false, reason: 'in-transaction', ...base };
    /* 不静默吞:原因与错误文本一起回给调用方,由它决定记日志还是告警。 */
    return { ran: false, reason: 'failed', error: msg, ...base };
  }
}

const freshR2TerrainBrand=Symbol('fresh-private-r2-terrain-allocation');
export interface FreshR2TerrainAllocation {readonly [freshR2TerrainBrand]:true}
const freshTerrainAllocations=new WeakMap<FreshR2TerrainAllocation,
  {readonly db:SqlConnection;readonly current:()=>boolean;claimed:boolean}>();

const freshR2CreekPairBrand=Symbol('fresh-private-r2-creek-author-pair-allocation');
export interface FreshR2CreekPairAllocation {readonly [freshR2CreekPairBrand]:true}
type CreekPairAllocationProof=Readonly<{
  current(active:boolean):boolean; pristine(active:boolean):boolean;
}>;
const freshCreekPairAllocations=new WeakMap<FreshR2CreekPairAllocation,
  {readonly db:SqlConnection;readonly proof:CreekPairAllocationProof;claimed:boolean}>();
type FreshR2Owner=Readonly<{id:string;displayName:string;nowMs:number}>;
const freshR2DawnResidentsBrand=Symbol('fresh-private-r2-dawn-residents');
export interface FreshR2DawnResidentAllocation {readonly [freshR2DawnResidentsBrand]:true}
type FreshDawnRoot=Readonly<{current(active:boolean):boolean;pristine(active:boolean):boolean}>;
const freshDawnAllocations=new WeakMap<FreshR2DawnResidentAllocation,
  {readonly db:SqlConnection;readonly proof:FreshDawnRoot;claimed:boolean}>();
type OriginalFormalFileChoice=Readonly<{worldNamespace:string;contentRevision:string;worldSaveId:string;saveEpoch:string}>;
const formalOriginalBrand=Symbol('fresh original formal R2 Lowlands writer file');
export type FreshOriginalFormalLowlandsFile=Readonly<{[formalOriginalBrand]:true}>;
export type FormalOriginalFileProof=Readonly<{
  ownerId:string;
  choice:OriginalFormalFileChoice;
  /** Separate selected fresh D2 owner edition, never inferred from old WEST. */
  d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST;
  current(active:boolean):boolean;
}>;
const formalOriginalFiles=new WeakMap<FreshOriginalFormalLowlandsFile,
  {readonly raw:SqlConnection;readonly proof:FormalOriginalFileProof;readonly pristine:()=>boolean;claimed:boolean}>();
const claimedOriginalFormalFiles=new WeakMap<SqlConnection,FormalOriginalFileProof>();

const formalOriginalFileDdl=`CREATE TABLE ${originalFormalFileMarker}(
  slot INTEGER PRIMARY KEY CHECK(slot=1), file_claim TEXT NOT NULL, owner_id TEXT NOT NULL,
  namespace TEXT NOT NULL, revision TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL
) STRICT`;
const formalOriginalD2FileDdl=`CREATE TABLE ${originalFormalD2FileMarker}(
  slot INTEGER PRIMARY KEY CHECK(slot=1), file_claim TEXT NOT NULL,
  edition TEXT NOT NULL CHECK(edition='${ORIGINAL_CREEK_OWN_D2_POST}')
) STRICT`;
const formalOriginalFileKey=(s:unknown):s is string=>
  typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(s);
const sameFormalOriginalChoice=(a:OriginalFormalFileChoice,b:OriginalFormalFileChoice)=>
  a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
  a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

/** Explicit new single-process original Lowlands allocation only. No caller,
 * resume, install, login, route, public fallback or rekey. A positive first
 * native exclusive write is a precondition for handing the raw to its owner. */
export function allocateFreshOriginalFormalLowlandsSqlite(
    directory:string,owner:FreshR2Owner,selected:OriginalFormalFileChoice):
    Readonly<{db:SqliteDb;allocation:FreshOriginalFormalLowlandsFile}> {
  return allocateOriginalFormalLowlandsSqlite(directory,owner,selected);
}
/** Explicit new, physical original D2 own-post selection. No conversion of
 * an already allocated old formal file, legacy save, or existing grant. */
export function allocateFreshOriginalFormalD2OwnSqlite(
    directory:string,owner:FreshR2Owner,selected:OriginalFormalFileChoice,
    edition:typeof ORIGINAL_CREEK_OWN_D2_POST):
    Readonly<{db:SqliteDb;allocation:FreshOriginalFormalLowlandsFile}> {
  if(edition!==ORIGINAL_CREEK_OWN_D2_POST)throw Error('Explicit new original Creek D2 own file required');
  return allocateOriginalFormalLowlandsSqlite(directory,owner,selected,edition);
}
function allocateOriginalFormalLowlandsSqlite(directory:string,owner:FreshR2Owner,selected:OriginalFormalFileChoice,
    d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST):Readonly<{db:SqliteDb;allocation:FreshOriginalFormalLowlandsFile}> {
  const choice=Object.freeze({...selected}),boundOwner=Object.freeze({...owner});
  const ownerId=boundOwner.id,fileClaim=randomUUID();
  if(!formalOriginalFileKey(ownerId)||choice.worldNamespace!=='storybook-r2'||
      choice.contentRevision!=='r2-region-content-set@1'||!formalOriginalFileKey(choice.worldSaveId)||
      !formalOriginalFileKey(choice.saveEpoch))throw Error('Explicit original formal file and owner required');
  const tag='main.'+originalFormalFileMarker,d2Tag='main.'+originalFormalD2FileMarker;
  function physicalNow(raw:SqlConnection,physical:()=>boolean,active:boolean) {
    try{
      const phase=originalFormalNativePhaseControls.get(raw);
      if(!Object.isFrozen(raw)||!phase||raw.isTransactionActive?.()!==active||
          !phase.nativePhase(active)||readOriginalNodeSqliteNativeTransactionActive(raw)!==active||!physical()||
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='wal'||
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted!==0||
          raw.get('PRAGMA writable_schema',[])?.writable_schema!==0||
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return false;
      const databases=raw.all('PRAGMA database_list',[]);
      const main=databases.filter(row=>row.name==='main'&&row.seq===0),temp=databases.filter(row=>row.name==='temp'&&row.seq===1);
      const file=main[0]?.file;
      return main.length===1&&temp.length<=1&&databases.length===main.length+temp.length&&
        typeof file==='string'&&file.length>0&&lstatSync(file,{bigint:true}).nlink===1n&&
        (!temp.length||raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined)&&
        raw.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&physical();
    }catch{return false;}
  }
  function stamped(raw:SqlConnection,physical:()=>boolean,active:boolean) {
    if(!physicalNow(raw,physical,active))return false;
    try{
      const schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
        [originalFormalFileMarker,originalFormalFileMarker]),table=schema[0];
      const rows=raw.all('SELECT slot,file_claim,owner_id,namespace,revision,world_save,save_epoch FROM '+tag+' LIMIT 2',[]),row=rows[0];
      const extra=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
        [originalFormalD2FileMarker,originalFormalD2FileMarker]);
      if(d2Edition===undefined){if(extra.length!==0)return false;}
      else{
        const d=extra[0],receipts=raw.all('SELECT slot,file_claim,edition FROM '+d2Tag+' LIMIT 2',[]),r=receipts[0];
        if(extra.length!==1||d?.type!=='table'||d.name!==originalFormalD2FileMarker||d.tbl_name!==originalFormalD2FileMarker||
           d.sql!==formalOriginalD2FileDdl||receipts.length!==1||r?.slot!==1||r.file_claim!==fileClaim||r.edition!==d2Edition)return false;
      }
      return schema.length===1&&table?.type==='table'&&table.name===originalFormalFileMarker&&
        table.tbl_name===originalFormalFileMarker&&table.sql===formalOriginalFileDdl&&
        rows.length===1&&row?.slot===1&&row.file_claim===fileClaim&&row.owner_id===ownerId&&
        row.namespace===choice.worldNamespace&&row.revision===choice.contentRevision&&
        row.world_save===choice.worldSaveId&&row.save_epoch===choice.saveEpoch&&physicalNow(raw,physical,active);
    }catch{return false;}
  }
  return allocateFreshR2Sqlite(directory,boundOwner,'r2-original-formal-owner-',(db,raw,physical)=>{
    const proof:FormalOriginalFileProof=Object.freeze({
      ownerId,choice,...(d2Edition===undefined?{}:{d2Edition}),
      current(active:boolean){
        try{return formalOriginalRaw.has(raw)&&stamped(raw,physical,active)&&
          raw.get('SELECT id FROM main.users WHERE id=?',[ownerId])?.id===ownerId&&stamped(raw,physical,active);}
        catch{return false;}
      },
    });
    const emptyRoomSide=()=>!raw.get('SELECT 1 FROM main.rooms LIMIT 1',[])&&
      !raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])&&!raw.get('SELECT 1 FROM main.room_chunks LIMIT 1',[])&&
      !raw.get('SELECT 1 FROM main.ai_item_instances LIMIT 1',[])&&
      !raw.get("SELECT 1 FROM main.sqlite_schema WHERE name='r2_lowlands_installation_v1' LIMIT 1",[]);
    const createdUsers=raw.all('SELECT * FROM main.users LIMIT 2',[]);
    if(!proof.current(false)||!emptyRoomSide()||createdUsers.length!==1||createdUsers[0]?.id!==ownerId)
      throw Error('Original formal source is not a confirmed fresh owner file');
    const anotherColdRead=()=>JSON.stringify([
      raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type COLLATE BINARY,name COLLATE BINARY',[]),
      raw.all('SELECT * FROM main.users LIMIT 2',[]),
      raw.all('SELECT * FROM main.schema_migrations ORDER BY version',[]),
    ]);
    const pristineBytes=anotherColdRead();
    function pristine(){
      try{return proof.current(false)&&emptyRoomSide()&&anotherColdRead()===pristineBytes&&proof.current(false);}
      catch{return false;}
    }
    if(!pristine())throw Error('Original formal freshly seeded owner changed');
    const allocation:FreshOriginalFormalLowlandsFile=Object.freeze({[formalOriginalBrand]:true as const});
    formalOriginalFiles.set(allocation,{raw,proof,pristine,claimed:false});
    return Object.freeze({db,allocation});
  },(raw,physical)=>{
    // Preserve the actual own Node adapter methods, not a later replacement
    // behind this exclusive file token. No older allocation freezes its raw.
    Object.freeze(raw);
    if(!physicalNow(raw,physical,false))throw Error('Original formal exclusive root is unavailable');
    formalOriginalRaw.add(raw);
    // Only this new create mode reaches the first write. Positive outer COMMIT
    // while exclusive mode is already active, not a read-only PRAGMA assertion.
    raw.transaction(()=>{
      if(!physicalNow(raw,physical,true)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
        throw Error('Cannot seal an existing or uncertain original formal file');
      raw.exec(formalOriginalFileDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(raw.run('INSERT INTO '+tag+' VALUES(1,?,?,?,?,?,?)',
          [fileClaim,ownerId,choice.worldNamespace,choice.contentRevision,choice.worldSaveId,choice.saveEpoch]).changes!==1)
        throw Error('Original formal exclusive owner stamp was not written');
      if(d2Edition!==undefined){
        raw.exec(formalOriginalD2FileDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(raw.run('INSERT INTO '+d2Tag+' VALUES(1,?,?)',[fileClaim,d2Edition]).changes!==1)
          throw Error('Original formal D2 exclusive own edition stamp was not written');
      }
      if(!stamped(raw,physical,true))throw Error('Original formal exclusive owner stamp was not written');
    });
    if(!stamped(raw,physical,false))throw Error('Original formal owner stamp commit is unconfirmed');
    if(d2Edition!==undefined)formalOriginalD2Raw.add(raw);
  });
}

/** Claim once, prior to constructing any original room, on this exact opened
 * native raw. No login, restart, or transfer authority follows from this proof. */
export function claimFreshOriginalFormalLowlandsFile(
    allocation:FreshOriginalFormalLowlandsFile,raw:SqlConnection,ownerId:string,expected:OriginalFormalFileChoice,
    d2Edition?:typeof ORIGINAL_CREEK_OWN_D2_POST):FormalOriginalFileProof|null {
  const found=formalOriginalFiles.get(allocation);
  if(!found||found.claimed||found.raw!==raw||found.proof.ownerId!==ownerId||found.proof.d2Edition!==d2Edition||
      !sameFormalOriginalChoice(found.proof.choice,expected)||!found.pristine())return null;
  if(claimedOriginalFormalFiles.has(raw)||!hasOriginalNodeSqliteAdapter(raw))return null;
  found.claimed=true;
  claimedOriginalFormalFiles.set(raw,found.proof);
  return found.proof;
}

/** The claimed exact original owner, not a structurally shaped proof or file check. */
export function originalFormalClaimIsCurrent(raw:SqlConnection,proof:FormalOriginalFileProof,active:boolean):boolean {
  return claimedOriginalFormalFiles.get(raw)===proof&&hasOriginalNodeSqliteAdapter(raw)&&proof.current(active);
}

/** Negative routing fence only: this is an actual new D2 allocated raw,
 * even if its later claim/marker/native phase becomes unconfirmed. It is
 * never permission, a valid current owner proof or a public mint. */
export function isOriginalFormalD2SelectedRaw(raw:SqlConnection):boolean {return formalOriginalD2Raw.has(raw);}
/** Positively read the actual selected new D2 native claim, including its
 * own physical file marker and current independent Node transaction phase.
 * No allocation, owner proof, action, permission or mutable token is issued. */
export function isOriginalFormalD2NativeRaw(raw:SqlConnection):boolean {
  try{
    const proof=claimedOriginalFormalFiles.get(raw),active=readOriginalNodeSqliteNativeTransactionActive(raw);
    return formalOriginalD2Raw.has(raw)&&!!proof&&proof.d2Edition===ORIGINAL_CREEK_OWN_D2_POST&&active!==null&&
      raw.isTransactionActive?.()===active&&originalFormalClaimIsCurrent(raw,proof,active)&&
      raw.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(raw)===active;
  }catch{return false;}
}

/** Existing original formal raw/scope phase read only. Null means this is
 * not a raw ever branded by this original formal allocator. A genuine raw
 * with a missing/mismatched claim gets a permanently refusing predicate,
 * rather than silently selecting an old path. No proof, owner or action
 * authority is returned or minted for the caller. */
export function pinClaimedOriginalFormalLowlandsScope(raw:SqlConnection,scope:OriginalFormalFileChoice):((active:boolean)=>boolean)|null {
  const proof=claimedOriginalFormalFiles.get(raw);
  if(!proof&&!formalOriginalRaw.has(raw))return null;
  const expected=Object.freeze({worldNamespace:scope.worldNamespace,contentRevision:scope.contentRevision,
    worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch});
  if(!proof||!sameFormalOriginalChoice(proof.choice,expected))return ()=>false;
  return active=>{
    try{return typeof active==='boolean'&&formalOriginalRaw.has(raw)&&sameFormalOriginalChoice(proof.choice,expected)&&
      originalFormalClaimIsCurrent(raw,proof,active)&&raw.isTransactionActive?.()===active&&
      readOriginalNodeSqliteNativeTransactionActive(raw)===active;}
    catch{return false;}
  };
}

/** Both warm and cold refusal for the old runtimes. A rebuilt/injected
 * SQLite wrapper does not inherit the process brand; the actual main
 * catalog still excludes this one uninstalled format. Unreadable is not old. */
export function mustHoldOriginalFormalLowlandsOutsideService(raw:SqlConnection):boolean {
  if(privateOriginalWindShiftOrderNativeRoots.has(raw)||privateOriginalDawnWestRoundtripNativeRoots.has(raw)||privateOriginalDawnCreekOrchardNativeRoots.has(raw)||formalOriginalRaw.has(raw)||privateOriginalOrchardNativeRoots.has(raw)||privateOriginalSaltOwnBeaconNativeRoots.has(raw)||
     privateOriginalCloudOwnEmptyKitNativeRoots.has(raw)||privateOriginalNightOwnRackShiftNativeRoots.has(raw)||
     privateOriginalArchiveCaseRelayNativeRoots.has(raw)||privateOriginalDawnCreekKilnArchiveNativeRoots.has(raw)||privateOriginalDawnCreekOrchardSugarNativeRoots.has(raw)||mustHoldOriginalOrdinaryPlayOutsideService(raw))return true;
  try{
    if(archiveCaseRelayFormatTagSeen(raw)||dawnCreekKilnArchiveFormatTagSeen(raw)||dawnCreekOrchardSugarFormatTagSeen(raw))return true;
    const tags=[...windShiftOrderFormatTags,...sugarOwnLocalFormatTags,originalFormalFileMarker,originalFormalD2FileMarker,R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER,
      R2_ORIGINAL_SALT_OWN_BEACON_PRIVATE_FILE_MARKER,R2_ORIGINAL_CLOUD_OWN_EMPTY_KIT_PRIVATE_FILE_MARKER,
      R2_ORIGINAL_NIGHT_OWN_RACK_SHIFT_PRIVATE_FILE_MARKER,R2_ORIGINAL_DAWN_WEST_FILE_MARKER,DAWN_WEST_ROUNDTRIP_TABLE,
      R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER,DAWN_CREEK_ORCHARD_CROSSING_TABLE,CREEK_ORCHARD_CHAPTER_TABLE];
    const slots=tags.map(()=>'?').join(',');
    return raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+slots+
      ') OR tbl_name COLLATE NOCASE IN ('+slots+') LIMIT 1',[...tags,...tags])!==undefined;
  }catch{return true;}
}

const originalOrdinaryPlayAllocationBrand=Symbol('fresh original ordinary play allocation');
const originalOrdinaryPlayWriterBrand=Symbol('current original ordinary play file writer');
export type FreshOriginalOrdinaryPlayAllocation=Readonly<{[originalOrdinaryPlayAllocationBrand]:true}>;
export type OriginalOrdinaryPlayWriterLease=Readonly<{[originalOrdinaryPlayWriterBrand]:true}>;
type OriginalOrdinaryPlayPhase='idle'|'active';
export type OriginalOrdinaryPlayWriterView=Readonly<{
  ownerId:string;mainFile:string;identityScope:string;
  edition?:typeof ORIGINAL_OWN_711_FILE_EDITION;
  current(candidate:SqlConnection,phase:OriginalOrdinaryPlayPhase):boolean;
  schedulerIdle():boolean;
  holdUnknown():void;
}>;
type OriginalOrdinaryPlayRoot={
  readonly db:SqliteDb;readonly raw:SqlConnection;readonly ownerId:string;readonly mainFile:string;
  readonly installing:(requireEmpty:boolean)=>boolean;
  readonly sealMounted:()=>OriginalOrdinaryPlayWriterView;
  claimed:boolean;
};
const originalOrdinaryPlayAllocations=new WeakMap<FreshOriginalOrdinaryPlayAllocation,OriginalOrdinaryPlayRoot>();
const originalOrdinaryPlayWriterByLease=new WeakMap<OriginalOrdinaryPlayWriterLease,Readonly<{
  root:OriginalOrdinaryPlayRoot;view:OriginalOrdinaryPlayWriterView;
}>>();
const originalOrdinaryPlayDdl='CREATE TABLE '+originalOrdinaryPlayMarker+'('+
  "slot INTEGER PRIMARY KEY CHECK(slot=1),file_claim TEXT NOT NULL,owner_id TEXT NOT NULL,"+
  "room_id TEXT NOT NULL CHECK(room_id='play'),phase TEXT NOT NULL CHECK(phase IN ('installing','ready'))) STRICT";
const originalOrdinaryPlayKey=(v:unknown):v is string=>
  typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.exec(v)?.[0]===v;
function originalOrdinaryPlayTagSeen(raw:SqlConnection):boolean{
  return raw.get(ORIGINAL_ORDINARY_FORMAT_LOOKUP,originalOrdinaryFormatParams)!==undefined;
}

/** Closed while a selected file has no original normal-service caller. An
 * ordinary owner configuration is not an account or actor admission proof. */
export function mustHoldOriginalOrdinaryPlayOutsideService(raw:SqlConnection):boolean{
  if(originalOrdinaryAdapterControls.has(raw)||originalOwn711SelectedRaws.has(raw)||originalOwn711NativeControls.has(raw)||
    privateOriginalSugarOwnLocalNativeRoots.has(raw)||privateOriginalDawnCreekKilnArchiveNativeRoots.has(raw)||
    privateOriginalDawnCreekOrchardSugarNativeRoots.has(raw))return true;
  try{return originalOrdinaryPlayTagSeen(raw)||dawnCreekKilnArchiveFormatTagSeen(raw)||dawnCreekOrchardSugarFormatTagSeen(raw)||
    raw.get(SUGAR_OWN_LOCAL_FORMAT_LOOKUP,sugarOwnLocalSqlParams)!==undefined;}catch{return true;}
}

/** Actual native create-only allocator for the future explicit normal
 * 'play' assembly. Old files and old injected paths acquire no lease. */
export function allocateFreshOriginalOrdinaryPlaySqlite(directory:string,owner:FreshR2Owner):Readonly<{
  db:SqliteDb;allocation:FreshOriginalOrdinaryPlayAllocation;
}>{
  const bound=Object.freeze({...owner});const ownerId=bound.id;
  if(!originalOrdinaryPlayKey(ownerId)||!Number.isSafeInteger(bound.nowMs)||bound.nowMs<0||
      typeof bound.displayName!=='string'||bound.displayName.length<1||bound.displayName.length>120||
      !originalOrdinaryNativeAuthorizer())throw Error('Selected ordinary writer requires a real owner and native authorizer');
  const fileClaim=randomUUID(),tag='main.'+originalOrdinaryPlayMarker;
  const inspectPhysical=(raw:SqlConnection,physical:()=>boolean,active:boolean):string|null=>{
    const gate=originalOrdinaryAdapterControls.get(raw);
    try{
      if(!gate||!gate.nativePhase(active)||!Object.isFrozen(raw)||!hasOriginalNodeSqliteAdapter(raw)||!physical()||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='wal'||
        raw.get('PRAGMA main.synchronous',[])?.synchronous!==2||
        raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted!==0||
        raw.get('PRAGMA writable_schema',[])?.writable_schema!==0||
        raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return null;
      const list=raw.all('PRAGMA database_list',[]);
      const main=list.filter(x=>x.seq===0&&x.name==='main'),temp=list.filter(x=>x.seq===1&&x.name==='temp');
      const file=main[0]?.file;
      return main.length===1&&temp.length<=1&&list.length===main.length+temp.length&&
        typeof file==='string'&&file.length>0&&lstatSync(file,{bigint:true}).nlink===1n&&
        (!temp.length||raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined)&&
        gate.nativePhase(active)&&physical()?file:null;
    }catch{return null;}
  };
  const tagged=(raw:SqlConnection,physical:()=>boolean,phase:'installing'|'ready',active:boolean,expected?:string)=>{
    try{
      const file=inspectPhysical(raw,physical,active);
      if(file===null||(expected!==undefined&&file!==expected))return false;
      const tables=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
        [originalOrdinaryPlayMarker,originalOrdinaryPlayMarker]);
      const rows=raw.all('SELECT slot,file_claim,owner_id,room_id,phase FROM '+tag+' LIMIT 2',[]);
      const table=tables[0],row=rows[0];
      return tables.length===1&&table?.type==='table'&&table.name===originalOrdinaryPlayMarker&&
        table.tbl_name===originalOrdinaryPlayMarker&&table.sql===originalOrdinaryPlayDdl&&
        rows.length===1&&row?.slot===1&&row.file_claim===fileClaim&&row.owner_id===ownerId&&
        row.room_id==='play'&&row.phase===phase&&inspectPhysical(raw,physical,active)===file;
    }catch{return false;}
  };
  return allocateFreshR2Sqlite(directory,bound,'v1-original-ordinary-play-',(db,raw,physical)=>{
    const gate=originalOrdinaryAdapterControls.get(raw);
    const mainFile=inspectPhysical(raw,physical,false);
    if(!gate||mainFile===null)throw Error('Original ordinary play file lost its new native root');
    const ownerIsCurrent=()=>raw.get('SELECT id FROM main.users WHERE id=?',[ownerId])?.id===ownerId;
    const mountedRoom=(empty:boolean,initial=false)=>{
      const rooms=raw.all('SELECT id,owner_id,status FROM main.rooms LIMIT 2',[]);
      if(empty)return rooms.length===0&&raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])===undefined;
      const room=rooms[0];
      return rooms.length===1&&room?.id==='play'&&room.owner_id===ownerId&&(initial?
        room.status==='OPEN'&&raw.get('SELECT 1 FROM main.room_players LIMIT 1',[])===undefined:
        (room.status==='OPEN'||room.status==='SLEEPING'));
    };
    const installing=(requireEmpty:boolean)=>{
      try{return tagged(raw,physical,'installing',false,mainFile)&&ownerIsCurrent()&&mountedRoom(requireEmpty,true)&&
          tagged(raw,physical,'installing',false,mainFile);}
      catch{return false;}
    };
    const current=(candidate:SqlConnection,phase:OriginalOrdinaryPlayPhase)=>{
      if(candidate!==raw||(phase!=='idle'&&phase!=='active')||gate.held||!gate.protected)return false;
      const active=phase==='active';
      try{
        if(tagged(raw,physical,'ready',active,mainFile)&&ownerIsCurrent()&&mountedRoom(false)&&
            tagged(raw,physical,'ready',active,mainFile))return true;
      }catch{/* unknown root below */}
      return false;
    };
    const sealMounted=():OriginalOrdinaryPlayWriterView=>{ // 不写成函数声明:声明会提升,上面对 gate / mainFile 的判空带不进来
      if(!installing(false))throw Error('Ordinary play original room formation is not confirmed');
      try{
        raw.transaction(()=>{
          if(!tagged(raw,physical,'installing',true,mainFile)||!ownerIsCurrent()||!mountedRoom(false,true)||
            raw.run('UPDATE '+tag+" SET phase='ready' WHERE slot=1 AND file_claim=? AND owner_id=? AND room_id='play' AND phase='installing'",
              [fileClaim,ownerId]).changes!==1||!tagged(raw,physical,'ready',true,mainFile))
            throw Error('Original ordinary play native formation did not seal');
        });
        if(!tagged(raw,physical,'ready',false,mainFile)||!gate.protect()||!current(raw,'idle'))
          throw Error('Original ordinary play readiness is not confirmed');
      }catch(e){gate.held=true;throw e;}
      return Object.freeze({ownerId,mainFile,identityScope:'ordinary:'+fileClaim,current,
        schedulerIdle:()=>gate.protected&&gate.nativePhase(false),holdUnknown(){gate.held=true;}});
    };
    if(!installing(true))throw Error('Original ordinary play fresh owner is not pristine');
    const value=Object.freeze({[originalOrdinaryPlayAllocationBrand]:true as const});
    originalOrdinaryPlayAllocations.set(value,{db,raw,ownerId,mainFile,installing,sealMounted,claimed:false});
    return Object.freeze({db,allocation:value});
  },(raw,physical)=>{
    Object.freeze(raw);
    if(!originalOrdinaryAdapterControls.has(raw)||!hasOriginalNodeSqliteAdapter(raw))
      throw Error('Original ordinary play cannot use other native adapters');
    raw.exec('PRAGMA main.synchronous = FULL');
    if(inspectPhysical(raw,physical,false)===null)throw Error('Original ordinary exclusive SQLite phase is unconfirmed');
    raw.transaction(()=>{
      if(inspectPhysical(raw,physical,true)===null||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
        throw Error('Original ordinary writer will not seal a preexisting source');
      raw.exec(originalOrdinaryPlayDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(raw.run('INSERT INTO '+tag+" VALUES(1,?,?,'play','installing')",[fileClaim,ownerId]).changes!==1||
         !tagged(raw,physical,'installing',true))throw Error('Original ordinary initial file stamp was not written');
    });
    if(!tagged(raw,physical,'installing',false))throw Error('Original ordinary first native write is unconfirmed');
  });
}

/** Native before the one genuine Room constructor. Not an actor/action proof. */
export function originalOrdinaryPlayFormationIsCurrent(allocation:FreshOriginalOrdinaryPlayAllocation,db:SqliteDb,
    ownerId:string):boolean{
  const r=originalOrdinaryPlayAllocations.get(allocation);
  return !!r&&!r.claimed&&r.db===db&&r.ownerId===ownerId&&SqliteDb.prototype.connection.call(db)===r.raw&&r.installing(true);
}

/** One mount per exact physical ordinary original Room. Existing bootstrap
 * alone, unlabeled old dbs and merely structural adapters cannot issue this. */
export function claimMountedOriginalOrdinaryPlayWriter(allocation:FreshOriginalOrdinaryPlayAllocation,
    db:SqliteDb,roomId:'play',ownerId:string):OriginalOrdinaryPlayWriterLease|null{
  const root=originalOrdinaryPlayAllocations.get(allocation);
  if(!root||root.claimed||root.db!==db||roomId!=='play'||root.ownerId!==ownerId||
      SqliteDb.prototype.connection.call(db)!==root.raw||!root.installing(false))return null;
  root.claimed=true;
  const view=root.sealMounted();
  const lease=Object.freeze({[originalOrdinaryPlayWriterBrand]:true as const});
  originalOrdinaryPlayWriterByLease.set(lease,Object.freeze({root,view}));
  return lease;
}

/** Storage custody only. A player's current physical session, role, member
 * generation and action permission are separate required policy evidence. */
export function pinOriginalOrdinaryWriter(lease:OriginalOrdinaryPlayWriterLease,db:SqliteDb,
    raw:SqlConnection,roomId:'play'):OriginalOrdinaryPlayWriterView|null{
  const selected=originalOwn711WriterLeases.get(lease);
  if(selected)return roomId==='play'&&selected.db===db&&selected.raw===raw&&
    SqliteDb.prototype.connection.call(db)===raw&&isOriginalOwn711SelectedWriter(selected.view,raw,'idle')?selected.view:null;
  const saved=originalOrdinaryPlayWriterByLease.get(lease);
  if(!saved||roomId!=='play'||saved.root.db!==db||saved.root.raw!==raw||
      SqliteDb.prototype.connection.call(db)!==raw||!saved.view.current(raw,'idle'))return null;
  return saved.view;
}

/** Exact separate #711 ordinary owner file. It is not the earlier generic
 * selected writer or any of the private item-issue sword editions. */
export const ORIGINAL_OWN_711_FILE_EDITION='v1-original-own-711-mainhand@1' as const;
const own711FileDdl='CREATE TABLE '+originalOwn711FileMarker+'('+
  "slot INTEGER PRIMARY KEY CHECK(slot=1), edition TEXT NOT NULL CHECK(edition='v1-original-own-711-mainhand@1'), "+
  "installation TEXT NOT NULL, owner_id TEXT NOT NULL, room_id TEXT NOT NULL CHECK(room_id='play'), "+
  "identity_scope TEXT NOT NULL, binding_digest TEXT NOT NULL, device TEXT NOT NULL, inode TEXT NOT NULL, "+
  "phase TEXT NOT NULL CHECK(phase IN ('installing','live','terminal')), frame INTEGER, cut_json TEXT, "+
  "CHECK ((phase='terminal' AND frame IS NOT NULL AND frame>=0 AND cut_json IS NOT NULL) OR "+
  "(phase IN ('installing','live') AND frame IS NULL AND cut_json IS NULL))) STRICT";
type Own711Phase='installing'|'live'|'terminal';
export type OriginalOwn711NativeAssetMode='mainhand-core'|'original-acquisition-v1'|'original-first-hunt-growth-v1'|'original-meadow-bobo-v1';
// The no-grant core keeps its exact original marker SQL. Only an explicit
// new acquisition selection has the additional immutable marker field.
const own711AcquisitionFileDdl=own711FileDdl.replace("CHECK ((phase='terminal'",
  "asset_mode TEXT NOT NULL CHECK(asset_mode='original-acquisition-v1'), CHECK ((phase='terminal'");
const ownFirstHuntGrowthFileDdl=own711AcquisitionFileDdl.replace("asset_mode='original-acquisition-v1'","asset_mode='original-first-hunt-growth-v1'");
const ownMeadowBoboFileDdl=own711AcquisitionFileDdl.replace("asset_mode='original-acquisition-v1'","asset_mode='original-meadow-bobo-v1'");
type Own711Sections=Readonly<{world:string;player:string;slot:string;growth?:string}>;
export type OriginalOwn711TerminalCut=Readonly<{
  format:'own-711-terminal@1';installation:string;ownerId:string;frame:number;sections:Own711Sections;
}>;
type Own711NativeRecord=Readonly<{
  raw:SqlConnection;db:SqliteDb;ownerId:string;identityScope:string;bindingDigest:string;
  assetMode:OriginalOwn711NativeAssetMode;installation:string;
  current(phase:Own711Phase,inside:boolean):boolean;
}>;
const own711NativeRecords=new WeakMap<SqlConnection,Own711NativeRecord>();
const originalOwn711WriterLeases=new WeakMap<OriginalOrdinaryPlayWriterLease,Readonly<{
  db:SqliteDb;raw:SqlConnection;view:OriginalOrdinaryPlayWriterView;
}>>();
const originalOwn711WriterViews=new WeakMap<OriginalOrdinaryPlayWriterView,Own711NativeRecord>();
const originalOwn711OwnerRoots=new WeakMap<object,Readonly<{
  raw:SqlConnection;operation:'capture'|'resume';world:object;worldSection:string|null;room:object;playerSection:string|null;current():boolean;
}>>();
export function isOriginalOwn711SelectedRaw(raw:SqlConnection):boolean {
  return originalOwn711SelectedRaws.has(raw);
}
/** Read only a real selected file's immutable acquisition choice; no new
 * action, account/custody claim, raw writer, or legacy import is minted. */
export function readOriginalOwn711NativeAssetMode(raw:SqlConnection,ownerId:string,
    phase:'installing'|'live'|'terminal',inside:boolean):OriginalOwn711NativeAssetMode|null{
  try{
    const r=own711NativeRecords.get(raw);
    return r&&r.raw===raw&&r.ownerId===ownerId&&typeof inside==='boolean'&&
      (phase==='installing'||phase==='live'||phase==='terminal')&&r.current(phase,inside)?r.assetMode:null;
  }catch{return null;}
}
/** Only common physical #711 acquisition mechanics see this capability.
 * Driver mode, file format and public chooser remain separate. */
export function readOriginalOwn711MechanicsMode(raw:SqlConnection,ownerId:string,
    phase:Own711Phase,inside:boolean):'mainhand-core'|'original-acquisition-v1'|null{
  const mode=readOriginalOwn711NativeAssetMode(raw,ownerId,phase,inside);
  return mode==='original-first-hunt-growth-v1'||mode==='original-meadow-bobo-v1'?'original-acquisition-v1':mode;
}
export function readOriginalFirstHuntGrowthIdentity(raw:SqlConnection,ownerId:string,
    phase:Own711Phase,inside:boolean):Readonly<{installation:string;ownerId:string;identityScope:string}>|null{
  try{
    const r=own711NativeRecords.get(raw);
    return r?.assetMode==='original-first-hunt-growth-v1'&&r.ownerId===ownerId&&r.raw===raw&&
      typeof inside==='boolean'&&(phase==='installing'||phase==='live'||phase==='terminal')&&r.current(phase,inside)?
      Object.freeze({installation:r.installation,ownerId,identityScope:r.identityScope}):null;
  }catch{return null;}
}
export function readOriginalMeadowBoboGrowthIdentity(raw:SqlConnection,ownerId:string,
    phase:Own711Phase,inside:boolean):Readonly<{installation:string;ownerId:string;identityScope:string}>|null{
  try{
    const r=own711NativeRecords.get(raw);
    return r?.assetMode==='original-meadow-bobo-v1'&&r.ownerId===ownerId&&r.raw===raw&&
      typeof inside==='boolean'&&(phase==='installing'||phase==='live'||phase==='terminal')&&r.current(phase,inside)?
      Object.freeze({installation:r.installation,ownerId,identityScope:r.identityScope}):null;
  }catch{return null;}
}
export function isOriginalMeadowBoboSelectedRaw(raw:SqlConnection):boolean{
  try{
    const r=own711NativeRecords.get(raw),inside=readOriginalNodeSqliteNativeTransactionActive(raw);
    return r?.assetMode==='original-meadow-bobo-v1'&&typeof inside==='boolean'&&
      (r.current('installing',inside)||r.current('live',inside)||r.current('terminal',inside));
  }catch{return false;}
}
export function isOriginalOwn711InstallingRaw(raw:SqlConnection,ownerId:string,inside:boolean):boolean{
  try{const r=own711NativeRecords.get(raw);return !!r&&r.ownerId===ownerId&&r.current('installing',inside);}
  catch{return false;}
}
export function isOriginalOwn711TerminalRaw(raw:SqlConnection,ownerId:string,inside:boolean):boolean{
  try{const r=own711NativeRecords.get(raw);return !!r&&r.ownerId===ownerId&&r.current('terminal',inside);}
  catch{return false;}
}
/** A genuine actual driver view for the one unpublished selected mount.
 * Installing/terminal aliases carry no ordinary live action permission. */
export function isOriginalOwn711FileWriterPhase(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,
    phase:Own711Phase,inside:boolean):boolean{
  try{
    const r=originalOwn711WriterViews.get(writer);
    return !!r&&r.raw===raw&&writer.edition===ORIGINAL_OWN_711_FILE_EDITION&&
      writer.ownerId===r.ownerId&&(phase==='installing'||phase==='terminal'||phase==='live')&&r.current(phase,inside);
  }catch{return false;}
}
export function matchesOriginalOwn711WriterBinding(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,scope:string,actor:string,digest:string):boolean{
  try{const r=originalOwn711WriterViews.get(writer);return !!r&&r.raw===raw&&r.ownerId===actor&&r.identityScope===scope&&r.bindingDigest===digest&&r.current('live',false);}
  catch{return false;}
}
export function isOriginalOwn711SelectedWriter(writer:OriginalOrdinaryPlayWriterView,raw:SqlConnection,
    phase:OriginalOrdinaryPlayPhase):boolean{
  try{
    return (phase==='idle'||phase==='active')&&isOriginalOwn711FileWriterPhase(writer,raw,'live',phase==='active')&&
      isActualOriginalOwn711NativeMount(writer,raw,'live',phase==='active','any');
  }catch{return false;}
}
/** Read-only root observer. Never a registrar, arbitrary writer or resume grant. */
export function ownsOriginalOwn711FileRoot(token:object,raw:SqlConnection,operation:'capture'|'resume'):boolean{
  try{const r=originalOwn711OwnerRoots.get(token);return !!r&&r.raw===raw&&r.operation===operation&&r.current();}
  catch{return false;}
}
/** Only the actual immutable original terminal World section on the same
 * native World may restore selected cold terrain/time. No caller section
 * string or different World is authority to materialize an image. */
export function ownsOriginalOwn711FileWorldSection(token:object,raw:SqlConnection,world:object,section:string):boolean{
  try{
    const r=originalOwn711OwnerRoots.get(token);
    return !!r&&r.raw===raw&&r.operation==='resume'&&r.world===world&&r.worldSection===section&&r.current();
  }catch{return false;}
}
export function ownsOriginalOwn711FilePlayerSection(token:object,raw:SqlConnection,room:object,section:string):boolean{
  try{
    const r=originalOwn711OwnerRoots.get(token);
    return !!r&&r.raw===raw&&r.operation==='resume'&&r.room===room&&r.playerSection===section&&r.current();
  }catch{return false;}
}
const own711Scope=(v:unknown):v is string=>typeof v==='string'&&/^ordinary-own-711:[0-9a-f]{64}$/.test(v);
const own711Digest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const own711Installation=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const own711Frame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
function own711Sections(v:unknown,growth=false):Own711Sections|null{
  if(!v||typeof v!=='object'||Object.getPrototypeOf(v)!==Object.prototype||
      Object.keys(v).length!==(growth?4:3)||!['world','player','slot',...(growth?['growth']:[])].every(k=>Object.hasOwn(v,k)))return null;
  const s=v as Record<string,unknown>;
  if(![s.world,s.player,s.slot,...(growth?[s.growth]:[])].every(x=>typeof x==='string'&&x.length>0&&x.length<=1_000_000))return null;
  return Object.freeze({world:s.world as string,player:s.player as string,slot:s.slot as string,...(growth?{growth:s.growth as string}:{})});
}
function readOwn711Cut(row:Row,installation:string,ownerId:string,growth=false):OriginalOwn711TerminalCut|null{
  try{
    if(row.phase!=='terminal'||!own711Frame(row.frame)||typeof row.cut_json!=='string'||row.cut_json.length>(growth?4_000_200:3_000_100))return null;
    const v:unknown=JSON.parse(row.cut_json);
    if(!v||typeof v!=='object'||Object.getPrototypeOf(v)!==Object.prototype||Object.keys(v).length!==5)return null;
    const o=v as Record<string,unknown>,sections=own711Sections(o.sections,growth);
    if(o.format!=='own-711-terminal@1'||o.installation!==installation||o.ownerId!==ownerId||o.frame!==row.frame||!sections)return null;
    const exact=Object.freeze({format:'own-711-terminal@1' as const,installation,ownerId,frame:row.frame,sections});
    return JSON.stringify(exact)===row.cut_json?exact:null;
  }catch{return null;}
}
type Own711FileChoice=Readonly<{edition:typeof ORIGINAL_OWN_711_FILE_EDITION;path:string;ownerId:string;
  identityScope:string;bindingDigest:string;accounts:LocalAccountAuthenticator;selectedSession:LocalAuthSession;
  assetMode?:'original-acquisition-v1'|'original-first-hunt-growth-v1'|'original-meadow-bobo-v1';firstHuntSelection?:object;meadowBoboSelection?:object}&
  ({mode:'create';displayName:string;nowMs:number}|{mode:'reopen';installation:string})>;

/** One separately selected original-native file. This storage selection is
 * not an account, action, room or player grant. The actual selected composer
 * must attest its original native Room/World and exact owner cut before
 * publishing a carrier. No legacy file, implicit recovery or relabeling. */
export async function selectOriginalOwn711NativeFile(input:Own711FileChoice){
  const choice=Object.freeze({...input}),{path:file,ownerId,identityScope,bindingDigest}=choice;
  const assetMode:OriginalOwn711NativeAssetMode=choice.assetMode==='original-acquisition-v1'||choice.assetMode==='original-first-hunt-growth-v1'||
      choice.assetMode==='original-meadow-bobo-v1'?choice.assetMode:'mainhand-core';
  const growth=assetMode==='original-first-hunt-growth-v1',bobo=assetMode==='original-meadow-bobo-v1',
    extended=growth||bobo,acquisition=extended||assetMode==='original-acquisition-v1',
    markerDdl=bobo?ownMeadowBoboFileDdl:growth?ownFirstHuntGrowthFileDdl:acquisition?own711AcquisitionFileDdl:own711FileDdl;
  const scopeShape=extended?(bobo?/^ordinary-own-meadow-bobo:[0-9a-f]{64}$/:/^ordinary-own-growth:[0-9a-f]{64}$/):null;
  if(choice.assetMode!==undefined&&choice.assetMode!=='original-acquisition-v1'&&choice.assetMode!=='original-first-hunt-growth-v1'&&choice.assetMode!=='original-meadow-bobo-v1'||
      choice.edition!==ORIGINAL_OWN_711_FILE_EDITION||!originalOrdinaryPlayKey(ownerId)||
      !(scopeShape?(typeof identityScope==='string'&&scopeShape.exec(identityScope)?.[0]===identityScope):own711Scope(identityScope))||
      !own711Digest(bindingDigest)||process.platform==='win32'||
      typeof process.getuid!=='function'||!isAbsolute(file)||basename(file)!==(bobo?'own-meadow-bobo.sqlite':growth?'own-growth.sqlite':'own-711.sqlite')||
      (choice.mode!=='create'&&choice.mode!=='reopen')||
      (choice.mode==='create'?(!own711Frame(choice.nowMs)||typeof choice.displayName!=='string'||
        choice.displayName.length<1||choice.displayName.length>120):!own711Installation(choice.installation))||
      !originalOrdinaryNativeAuthorizer()||!originalOwn711TerminalReadCodes())
    throw Error('Explicit original owner 711 native selection required');
  if((choice.firstHuntSelection!==undefined)!==growth||(choice.meadowBoboSelection!==undefined)!==bobo)
    throw Error('Actual independent growth or Meadow Bobo control selection required');
  const controlCheck=bobo?(await import('../net/original_ordinary_meadow_bobo_operator_selection.ts')).isOriginalMeadowBoboNativeSelection:
    growth?(await import('../net/original_ordinary_first_hunt_operator_selection.ts')).isOriginalFirstHuntNativeSelection:null;
  const selector=bobo?choice.meadowBoboSelection:choice.firstHuntSelection;
  const selectedControl=()=>!extended||!!selector&&controlCheck?.(selector,choice)===true;
  if(!selectedControl())throw Error('Original selected physical control not current');
  // Explicit selected preflight only. These genuine functions must be
  // obtained before opening a file; never import normal Room/action table
  // eagerly through the native driver or accept structural caller proof.
  const [{isActualOriginalOwn711FreshWorld,isActualOriginalOwn711ColdWorldReady,
      isActualOriginalOwn711CapturedWorldSection,isActualOriginalOwn711TerminalWorldCurrent},
    {isActualOriginalOwn711ColdPlayerSection,isActualOriginalOwn711CapturedPlayerSection,isActualOriginalOwn711TerminalPlayerCurrent},
    {readOriginalOwn711SlotImage,readOriginalOwn711TerminalSlotSection,readOriginalOwn711GrantAbsence,readOriginalOwn711SelectedGrantWord},
    {isActualOriginalOwn711TerminalDrain},{isOriginalLocalAccountAuthenticator}]=await Promise.all([import('../sim/world_sim.ts'),import('../net/room.ts'),
      import('../net/original_ordinary_wooden_sword_slot.ts'),import('../net/original_ordinary_play_actor.ts'),import('../auth/original_local_accounts.ts')]);
  const account=choice.accounts,session=choice.selectedSession;
  if(!isOriginalLocalAccountAuthenticator(account)||!selectedControl())throw Error('Original 711 actual selected account owner unavailable');
  const login=account.inspectSession(session),grant=login?.session==='authenticated'?account.readCharacterCustody(identityScope,login.principal):null;
  const digestOf=(c:NonNullable<typeof grant>)=>createHash('sha256').update(JSON.stringify([
    c.principal.issuer,c.principal.audience,c.principal.subject,c.scope,c.actorId,c.binding])).digest('hex');
  if(!login||login.session!=='authenticated'||!grant||grant.actorId!==ownerId||grant.scope!==identityScope||
      grant.role!=='owner'||grant.entitled!==true||grant.principal.issuer!==login.principal.issuer||
      grant.principal.audience!==login.principal.audience||grant.principal.subject!==login.principal.subject||digestOf(grant)!==bindingDigest)
    throw Error('Original 711 exact pre-existing character custody unavailable');
  const ownerSelected=()=>{
    try{
      const now=account.inspectSession(session),c=now?.session==='authenticated'?account.readCharacterCustody(identityScope,now.principal):null;
      return !!now&&now.session==='authenticated'&&now.loginGeneration===login.loginGeneration&&
        now.entitlementRevision===login.entitlementRevision&&now.principal.issuer===login.principal.issuer&&
        now.principal.audience===login.principal.audience&&now.principal.subject===login.principal.subject&&!!c&&
        c.role==='owner'&&c.entitled===true&&c.scope===identityScope&&c.actorId===ownerId&&digestOf(c)===bindingDigest&&selectedControl();
    }catch{return false;}
  };
  if(!ownerSelected())throw Error('Original 711 selected owner changed before physical file');
  const installation=choice.mode==='create'?randomUUID():choice.installation;
  const originalDDL=readSchemaSql(),baselineChecksum=checksumOf(originalDDL),baseDDL=originalDDL.replace(/\r\n/g,'\n');
  const oldConnectionPragmas=[
    'PRAGMA journal_mode = WAL;','PRAGMA synchronous = NORMAL;','PRAGMA foreign_keys = ON;',
    'PRAGMA busy_timeout = 5000;','PRAGMA temp_store = MEMORY;','PRAGMA cache_size = -16000;',
  ].join('\n');
  if(baseDDL.split(oldConnectionPragmas).length!==2)throw Error('Original 711 baseline connection block changed');
  const parent=realpathSync(dirname(file)),dir=lstatSync(parent,{bigint:true}),uid=BigInt(process.getuid());
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!==''||!dir.isDirectory()||
      dir.ino===0n||dir.uid!==uid||(dir.mode&0o077n)!==0n)
    throw Error('Original own 711 needs a canonical owner-only local directory');
  if(choice.mode==='create')closeSync(openSync(file,'wx',0o600));
  const initial=lstatSync(file,{bigint:true}),device=String(initial.dev),inode=String(initial.ino);
  const samePath=()=>{
    try{
      const d=lstatSync(parent,{bigint:true}),n=lstatSync(file,{bigint:true});
      return d.isDirectory()&&d.dev===dir.dev&&d.ino===dir.ino&&d.uid===uid&&(d.mode&0o077n)===0n&&
        n.isFile()&&n.ino!==0n&&n.dev===initial.dev&&n.ino===initial.ino&&n.nlink===1n&&n.uid===uid&&
        (n.mode&0o077n)===0n&&realpathSync(file)===file;
    }catch{return false;}
  };
  const noSidecars=()=>['-wal','-shm','-journal'].every(p=>lstatSync(file+p,{throwIfNoEntry:false})===undefined);
  const cleanHeader=()=>{
    if(!samePath()||!noSidecars())return false;
    const fd=openSync(file,'r');
    try{
      const st=fstatSync(fd,{bigint:true}),bytes=Buffer.alloc(20);
      return st.isFile()&&st.dev===initial.dev&&st.ino===initial.ino&&readSync(fd,bytes,0,20,0)===20&&
        bytes.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))&&bytes[18]===1&&bytes[19]===1&&
        samePath()&&noSidecars();
    }finally{closeSync(fd);}
  };
  const node=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,options?:{open?:boolean;readOnly?:boolean})=>NodeSqliteDb;
  }|undefined;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!node||!((major===22&&minor>=16)||major>=24)||!samePath()||!noSidecars()||
      (choice.mode==='create'?initial.size!==0n:initial.size===0n||!cleanHeader()))
    throw Error('Original own 711 native file preflight unconfirmed');
  const url=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  function mainOnly(raw:SqlConnection){
    if(!samePath())return false;
    const schemas=raw.all('PRAGMA database_list',[]);
    return schemas.filter(r=>r.seq===0&&r.name==='main'&&r.file===file).length===1&&
      schemas.every(r=>r.seq===0&&r.name==='main'||r.seq===1&&r.name==='temp'&&r.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  }
  const tag='main.'+originalOwn711FileMarker;
  function marker(raw:SqlConnection,phase:Own711Phase):Row|null{
    if(!mainOnly(raw))return null;
    const names=raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
      [originalOwn711FileMarker,originalOwn711FileMarker]),schema=names[0];
    if(names.length!==1||schema?.type!=='table'||schema.name!==originalOwn711FileMarker||schema.tbl_name!==originalOwn711FileMarker||
        schema.sql!==markerDdl||typeof schema.rootpage!=='number'||schema.rootpage<1)return null;
    const rows=raw.all('SELECT * FROM '+tag+' LIMIT 2',[]),row=rows[0];
    if(rows.length!==1||!row||row.slot!==1||row.edition!==ORIGINAL_OWN_711_FILE_EDITION||row.installation!==installation||
        row.owner_id!==ownerId||row.room_id!=='play'||row.identity_scope!==identityScope||row.binding_digest!==bindingDigest||
        row.device!==device||row.inode!==inode||row.phase!==phase||
        (acquisition?row.asset_mode!==assetMode:Object.hasOwn(row,'asset_mode'))||
        (phase==='terminal'?readOwn711Cut(row,installation,ownerId,extended)===null:row.frame!==null||row.cut_json!==null))return null;
    return row;
  }
  function baselineCurrent(raw:SqlConnection){
    const names=['schema_migrations','users','rooms','room_players'] as const;
    const normalize=(sql:string)=>sql.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
    for(const name of names){
      const expected=baseDDL.match(new RegExp('^CREATE TABLE IF NOT EXISTS '+name+' \\(\\n[\\s\\S]*?^\\)(?: WITHOUT ROWID)?;','m'))?.[0];
      const actual=raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=?',[name]),row=actual[0];
      if(!expected||actual.length!==1||row?.type!=='table'||row.name!==name||row.tbl_name!==name||
          typeof row.rootpage!=='number'||row.rootpage<1||typeof row.sql!=='string'||normalize(row.sql)!==normalize(expected))
        return false;
      const triggers=raw.all("SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE type='trigger' AND tbl_name COLLATE NOCASE=?",[name]);
      if(name==='rooms'){
        const expected=baseDDL.match(/^CREATE TRIGGER IF NOT EXISTS trg_rooms_status_change\n[\s\S]*?^END;/m)?.[0],
          actual=triggers[0];
        if(!expected||triggers.length!==1||actual?.type!=='trigger'||actual.name!=='trg_rooms_status_change'||
            actual.tbl_name!=='rooms'||actual.rootpage!==0||typeof actual.sql!=='string'||
            actual.sql.replace(/\r\n/g,'\n').trim().replace(/;$/,'').replace('CREATE TRIGGER IF NOT EXISTS ','CREATE TRIGGER ')!==expected.trim().replace(/;$/,'')
              .replace('CREATE TRIGGER IF NOT EXISTS ','CREATE TRIGGER '))return false;
      }else if(triggers.length!==0)return false;
    }
    const migrations=raw.all('SELECT name,checksum FROM main.schema_migrations WHERE version=? LIMIT 2',[MIGRATION_BASELINE_VERSION]);
    return migrations.length===1&&migrations[0]?.name===MIGRATION_BASELINE_NAME&&migrations[0].checksum===baselineChecksum&&
      raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?,?,?) LIMIT 1',
        [originalOrdinaryPlayMarker,V1_SWORD_SAVE_MARKER,originalFormalFileMarker,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER])===undefined&&
      raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+dawnTwoWaterlineSqlSlots+
        ') OR tbl_name COLLATE NOCASE IN ('+dawnTwoWaterlineSqlSlots+') LIMIT 1',
        [...dawnTwoWaterlineFormatTags,...dawnTwoWaterlineFormatTags])===undefined&&!archiveCaseRelayFormatTagSeen(raw)&&
      !windShiftOrderFormatTagSeen(raw)&&!dawnCreekKilnArchiveFormatTagSeen(raw)&&!dawnCreekOrchardSugarFormatTagSeen(raw)&&
      (extended||!firstHuntGrowthFormatTagSeen(raw))&&(bobo||!meadowBoboFormatTagSeen(raw))&&
      raw.get(SUGAR_OWN_LOCAL_FORMAT_LOOKUP,sugarOwnLocalSqlParams)===undefined;
  }
  function ownerRoom(raw:SqlConnection,mode:'before-room'|'mount'|'ordinary'|'terminal'){
    if(!baselineCurrent(raw))return false;
    const users=raw.all('SELECT id FROM main.users LIMIT 2',[]),rooms=raw.all('SELECT id,owner_id,status,max_players,world_seed,party_mode FROM main.rooms LIMIT 2',[]),
      players=raw.all('SELECT room_id,user_id,role FROM main.room_players LIMIT 2',[]);
    if(users.length!==1||users[0]?.id!==ownerId)return false;
    if(mode==='before-room')return rooms.length===0&&players.length===0;
    const room=rooms[0],player=players[0];
    if(rooms.length!==1||room?.id!=='play'||room.owner_id!==ownerId||room.max_players!==1||room.world_seed!==0x5eed||
        room.party_mode!=='NONE'||room.status!=='OPEN'||players.length>1||
        (players.length===1&&(player?.room_id!=='play'||player.user_id!==ownerId||player.role!=='OWNER')))return false;
    if(mode==='mount')return room.status==='OPEN'&&players.length===0;
    if(mode==='terminal')return room.status==='OPEN'&&players.length===1;
    return true;
  }
  let oldTerminal:string|null=null;
  if(choice.mode==='reopen'){
    const reader=new node.DatabaseSync(url('ro'),{readOnly:true});
    try{
      const r=selfOpenedNodeSqliteConnection(reader),row=marker(r,'terminal');
      if(readOriginalNodeSqliteNativeTransactionActive(r)!==false||
          r.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'||!row||!ownerRoom(r,'terminal')||
          r.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok')throw Error('No exact original 711 terminal source');
      oldTerminal=JSON.stringify(row);
    }finally{reader.close();}
  }
  if(!samePath()||!noSidecars()||!selectedControl())throw Error('Original 711 source changed between native reads');
  const nodeDb=new node.DatabaseSync(url('rw'));
  let gate:OriginalOrdinaryAdapterControl|undefined;
  try{
    const raw=selfOpenedNodeSqliteConnection(nodeDb,originalOwn711NativePhaseMode);
    gate=originalOwn711NativeControls.get(raw);
    const selectedMarker=originalOwn711MarkerControls.get(raw);
    if(!gate||!selectedMarker||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)
      throw Error('Original 711 actual native adapter unavailable');
    const control=gate,markerControl=selectedMarker;
    control.ownPath=samePath;Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive')
      throw Error('Original 711 exclusive native root unavailable');
    if(choice.mode==='reopen'){
      const row=marker(raw,'terminal');
      if(!row||JSON.stringify(row)!==oldTerminal||!ownerRoom(raw,'terminal')||
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete')throw Error('Original 711 terminal source changed');
    }else if(!mainOnly(raw)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete')throw Error('Original 711 new file is not empty');
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY; PRAGMA busy_timeout = 5000');
    originalOwn711SelectedRaws.add(raw);
    const db=new SqliteDb(raw);
    let originalFreshOwner:Readonly<Row>|null=null;
    const physical=(inside:boolean)=>{
      try{
        return originalOwn711SelectedRaws.has(raw)&&control.nativePhase(inside)&&hasOriginalNodeSqliteAdapter(raw)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===inside&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&control.nativePhase(inside)&&samePath();
      }catch{return false;}
    };
    if(!physical(false))throw Error('Original 711 native selected file not pinned');
    if(choice.mode==='create'){
      raw.transaction(()=>{
        if(!physical(true)||!selectedControl()||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
          throw Error('Original 711 fresh selected root changed');
        raw.exec(markerDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
        const core=[ORIGINAL_OWN_711_FILE_EDITION,installation,ownerId,'play',identityScope,bindingDigest,device,inode];
        const rows=acquisition?raw.run('INSERT INTO '+tag+" VALUES(1,?,?,?,?,?,?,?,?, 'installing',NULL,NULL,?)",[...core,assetMode]):
          raw.run('INSERT INTO '+tag+" VALUES(1,?,?,?,?,?,?,?,?, 'installing',NULL,NULL)",core);
        if(rows.changes!==1||!marker(raw,'installing')||!physical(true))throw Error('Original 711 initial marker failed');
      });
      if(!marker(raw,'installing')||!physical(false))throw Error('Original 711 installing commit not confirmed');
      raw.transaction(()=>{
        if(!physical(true)||!selectedControl()||!marker(raw,'installing')||raw.all('SELECT name FROM main.sqlite_schema LIMIT 2',[]).length!==1)
          throw Error('Original 711 fresh baseline source changed');
        // Keep every original DDL byte (and the original migration checksum);
        // only this selected format's six connection PRAGMAs are already
        // deliberately configured as the exclusive DELETE/FULL native root.
        raw.exec(baseDDL.replace(oldConnectionPragmas,''));
        db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,
          checksum:baselineChecksum,applied_at:choice.nowMs});
        originalFreshOwner=Object.freeze({...createUser(db,{id:ownerId,displayName:choice.displayName,nowMs:choice.nowMs})});
        if(!ownerRoom(raw,'before-room')||!marker(raw,'installing')||!physical(true))
          throw Error('Original 711 fresh baseline not confirmed');
      });
      if(!ownerRoom(raw,'before-room')||!marker(raw,'installing')||!physical(false))throw Error('Original 711 fresh owner unavailable');
    }
    if(!selectedControl()||!control.protect()||choice.mode==='reopen'&&!markerControl.freeze(true))
      throw Error('Original 711 marker/terminal native protection unavailable');
    const current=(phase:Own711Phase,inside:boolean)=>{
      try{return control.protected&&physical(inside)&&!!marker(raw,phase)&&
        (phase==='installing'?((!extended||selectedControl())&&(ownerRoom(raw,'before-room')||ownerRoom(raw,'mount'))):
          ownerRoom(raw,phase==='terminal'?'terminal':'ordinary'))&&
        !!marker(raw,phase)&&physical(inside);}
      catch{return false;}
    };
    const record:Own711NativeRecord=Object.freeze({raw,db,ownerId,identityScope,bindingDigest,assetMode,installation,current});
    own711NativeRecords.set(raw,record);
    const view:OriginalOrdinaryPlayWriterView=Object.freeze({ownerId,mainFile:file,identityScope,edition:ORIGINAL_OWN_711_FILE_EDITION,
      current:(candidate,phase)=>candidate===raw&&isOriginalOwn711SelectedWriter(view,raw,phase),
      schedulerIdle:()=>current('live',false),holdUnknown(){control.held=true;}});
    originalOwn711WriterViews.set(view,record);
    let lease:OriginalOrdinaryPlayWriterLease|null=null,rootBusy=false,prepared=false,publicationAttempted=false,
      terminalCommitted:string|null=null,terminalDrain:object|null=null;
    const counters=()=>[raw.get('SELECT total_changes() AS n',[])?.n,raw.get('PRAGMA main.schema_version',[])?.schema_version,
      raw.get('PRAGMA main.data_version',[])?.data_version];
    const initialCounters=counters();
    if(!initialCounters.every(n=>own711Frame(n)))throw Error('Original 711 native counters unavailable');
    function sameCounters(prior:readonly unknown[]){
      const now=counters();return prior.every((n,i)=>own711Frame(n)&&n===now[i]);
    }
    function coldCut(inside:boolean){
      if(!current('terminal',inside))return null;
      const row=marker(raw,'terminal');
      return row&&JSON.stringify(row)===oldTerminal?readOwn711Cut(row,installation,ownerId,extended):null;
    }
    function withOwnerRoot<T>(operation:'capture'|'resume',fn:(token:object)=>T,cut?:OriginalOwn711TerminalCut):T{
      const phase=operation==='capture'?'live':'terminal',world=originalOwn711NativeMountedWorld(view,raw,phase,true),
        room=originalOwn711NativeMountedRoom(view,raw,phase,true);
      if(rootBusy||!world||!room||!current(phase,true)||(operation==='resume'&&!cut)||
          (operation==='capture'&&(cut!==undefined||!isActualOriginalOwn711NativeMount(view,raw,phase,true,'offline'))))
        throw Error('Original 711 owner root unavailable');
      rootBusy=true;
      const token=Object.freeze({});
      originalOwn711OwnerRoots.set(token,Object.freeze({raw,operation,world,worldSection:cut?.sections.world??null,
        room,playerSection:cut?.sections.player??null,current:()=>rootBusy&&current(phase,true)&&
        originalOwn711NativeMountedWorld(view,raw,phase,true)===world&&originalOwn711NativeMountedRoom(view,raw,phase,true)===room}));
      try{return fn(token);}finally{originalOwn711OwnerRoots.delete(token);rootBusy=false;}
    }
    function issue():OriginalOrdinaryPlayWriterLease|null{
      if(lease||!isOriginalOwn711SelectedWriter(view,raw,'idle'))return null;
      const l=Object.freeze({[originalOrdinaryPlayWriterBrand]:true as const});
      originalOwn711WriterLeases.set(l,Object.freeze({db,raw,view}));lease=l;return l;
    }
    function activate(from:'installing'|'terminal'){
      const row=marker(raw,from);
      if(!row||!current(from,true)||
          markerControl.write(()=>raw.run("UPDATE "+tag+" SET phase='live',frame=NULL,cut_json=NULL WHERE slot=1 AND phase=? AND installation=?",[from,installation])).changes!==1||
          !current('live',true))throw Error('Original 711 native live marker did not activate');
    }
    const freshReady=(phase:OriginalOrdinaryPlayPhase)=>{
      try{
        if(!ownerSelected())return false;
        const inside=phase==='active',world=originalOwn711NativeMountedWorld(view,raw,'installing',inside),slot=readOriginalOwn711SlotImage(raw,ownerId),
          fresh=raw.get('SELECT * FROM main.users WHERE id=?',[ownerId]);
        return !!world&&!!fresh&&!!originalFreshOwner&&Object.keys(fresh).length===Object.keys(originalFreshOwner).length&&
          Object.entries(originalFreshOwner).every(([k,v])=>fresh[k]===v)&&current('installing',inside)&&ownerRoom(raw,'mount')&&
          isActualOriginalOwn711NativeMount(view,raw,'installing',inside,'empty')&&
          isActualOriginalOwn711FreshWorld(world,raw,inside)&&slot?.itemId===0&&slot.count===0&&slot.revision===0&&slot.receipt===null&&
          readOriginalOwn711GrantAbsence(raw,ownerId)===(acquisition?'empty-v3':'absent-v3')&&
          raw.get('SELECT inventory_json FROM main.users WHERE id=?',[ownerId])?.inventory_json==='{}'&&
          current('installing',inside)&&isActualOriginalOwn711FreshWorld(world,raw,inside);
      }catch{return false;}
    };
    function sealFreshAfterNativeMount(validate:(phase:OriginalOrdinaryPlayPhase)=>boolean){
      if(choice.mode!=='create'||lease||publicationAttempted||!freshReady('idle')||!validate('idle')||!freshReady('idle'))return null;
      publicationAttempted=true;
      try{
        raw.transaction(()=>{
          if(!freshReady('active')||!validate('active')||!freshReady('active'))throw Error('Original 711 native fresh mount changed');
          activate('installing');
        });
        if(!current('live',false))throw Error('Original 711 fresh native marker commit unconfirmed');
        return issue();
      }catch{control.held=true;return null;}
    }
    function prepareColdInOwnerRoot(fn:(token:object,cut:OriginalOwn711TerminalCut)=>boolean){
      if(choice.mode!=='reopen'||publicationAttempted||prepared||!ownerSelected()||!coldCut(false)||!sameCounters(initialCounters)||
          !isActualOriginalOwn711NativeMount(view,raw,'terminal',false,'empty'))return false;
      try{
        const ok=raw.transaction(()=>{
          const cut=coldCut(true);
          if(!cut||!sameCounters(initialCounters)||!isActualOriginalOwn711NativeMount(view,raw,'terminal',true,'empty'))return false;
          const proven=withOwnerRoot('resume',token=>{
            const world=originalOwn711NativeMountedWorld(view,raw,'terminal',true);
            return !!world&&readOriginalOwn711TerminalSlotSection(db,raw,ownerId,token,'resume')===cut.sections.slot&&
              fn(token,cut)&&isActualOriginalOwn711ColdWorldReady(world,raw,cut.sections.world,true)&&
              readOriginalOwn711TerminalSlotSection(db,raw,ownerId,token,'resume')===cut.sections.slot&&
              ownsOriginalOwn711FileRoot(token,raw,'resume');
          },cut);
          if(!sameCounters(initialCounters)||!coldCut(true)||!isActualOriginalOwn711NativeMount(view,raw,'terminal',true,'empty'))
            throw Error('Original 711 cold read attempted a native change');
          return proven;
        });
        const cut=coldCut(false),world=originalOwn711NativeMountedWorld(view,raw,'terminal',false);
        prepared=ok&&ownerSelected()&&!!cut&&!!world&&sameCounters(initialCounters)&&isActualOriginalOwn711ColdWorldReady(world,raw,cut.sections.world,false)&&
          isActualOriginalOwn711NativeMount(view,raw,'terminal',false,'empty');
        return prepared;
      }catch{return false;}
    }
    function resumeInOwnerRoot(fn:(token:object,cut:OriginalOwn711TerminalCut)=>boolean){
      if(choice.mode!=='reopen'||lease||publicationAttempted||!prepared||!ownerSelected()||!coldCut(false)||!sameCounters(initialCounters)||
          !isActualOriginalOwn711NativeMount(view,raw,'terminal',false,'empty'))return null;
      publicationAttempted=true;
      try{
        raw.transaction(()=>{
          const cut=coldCut(true);
          if(!cut||!sameCounters(initialCounters)||!isActualOriginalOwn711NativeMount(view,raw,'terminal',true,'empty'))
            throw Error('Original 711 prepared cold source changed');
          const proven=withOwnerRoot('resume',token=>{
            const world=originalOwn711NativeMountedWorld(view,raw,'terminal',true),room=originalOwn711NativeMountedRoom(view,raw,'terminal',true);
            return !!world&&!!room&&isActualOriginalOwn711ColdWorldReady(world,raw,cut.sections.world,true)&&
              readOriginalOwn711TerminalSlotSection(db,raw,ownerId,token,'resume')===cut.sections.slot&&fn(token,cut)&&
              isActualOriginalOwn711ColdPlayerSection(room,raw,token,cut.sections.player)&&
              isActualOriginalOwn711ColdWorldReady(world,raw,cut.sections.world,true)&&
              readOriginalOwn711TerminalSlotSection(db,raw,ownerId,token,'resume')===cut.sections.slot&&
              ownsOriginalOwn711FileRoot(token,raw,'resume');
          },cut);
          if(!proven||!ownerSelected()||!sameCounters(initialCounters)||!coldCut(true)||
              !isActualOriginalOwn711NativeMount(view,raw,'terminal',true,'offline'))throw Error('Original 711 cold materialization uncertain');
          activate('terminal');
        });
        if(!current('live',false)||!isActualOriginalOwn711NativeMount(view,raw,'live',false,'offline')||
            !markerControl.freeze(false)||!isActualOriginalOwn711NativeMount(view,raw,'live',false,'offline'))
          throw Error('Original 711 live restored root unconfirmed');
        return issue();
      }catch{control.held=true;return null;}
    }
    function captureTerminalInOwnerRoot(known:OriginalOrdinaryPlayWriterLease,frame:number,drain:object,
        fn:(token:object)=>Own711Sections|null):boolean{
      const initialRoom=originalOwn711NativeMountedRoom(view,raw,'live',false);
      if(!lease||known!==lease||terminalCommitted!==null||!own711Frame(frame)||!current('live',false)||!ownerRoom(raw,'terminal')||
          !initialRoom||!isActualOriginalOwn711TerminalDrain(initialRoom,raw,drain,'idle')||
          !isActualOriginalOwn711NativeMount(view,raw,'live',false,'offline'))return false;
      let expected:string|null=null;
      try{
        raw.transaction(()=>{
          if(!current('live',true)||!ownerRoom(raw,'terminal')||!isActualOriginalOwn711TerminalDrain(initialRoom,raw,drain,'active')||
              !isActualOriginalOwn711NativeMount(view,raw,'live',true,'offline'))throw Error('Original 711 terminal owner changed');
          const sections=withOwnerRoot('capture',token=>{
            const world=originalOwn711NativeMountedWorld(view,raw,'live',true),room=originalOwn711NativeMountedRoom(view,raw,'live',true);
            if(!world||!room||world.frame!==frame)return null;
            const result=own711Sections(fn(token),extended);
            return result&&world.frame===frame&&isActualOriginalOwn711CapturedWorldSection(world,raw,token,result.world)&&
              isActualOriginalOwn711CapturedPlayerSection(room,raw,token,result.player)&&
              readOriginalOwn711TerminalSlotSection(db,raw,ownerId,token,'capture',view)===result.slot&&
              ownsOriginalOwn711FileRoot(token,raw,'capture')?result:null;
          });
          if(!sections||!current('live',true)||!ownerRoom(raw,'terminal')||!isActualOriginalOwn711TerminalDrain(initialRoom,raw,drain,'active')||
              !isActualOriginalOwn711NativeMount(view,raw,'live',true,'offline'))
            throw Error('Original 711 terminal cut not proven');
          const cut:OriginalOwn711TerminalCut=Object.freeze({format:'own-711-terminal@1',installation,ownerId,frame,sections});
          const json=JSON.stringify(cut);
          if(json.length>(extended?4_000_200:3_000_100)||markerControl.write(()=>raw.run("UPDATE "+tag+
              " SET phase='terminal',frame=?,cut_json=? WHERE slot=1 AND phase='live' AND installation=?",[frame,json,installation])).changes!==1)
            throw Error('Original 711 terminal marker did not write');
          const row=marker(raw,'terminal');
          if(!row||row.cut_json!==json||!current('terminal',true))throw Error('Original 711 same-root terminal readback failed');
          expected=JSON.stringify(row);
        });
        const row=marker(raw,'terminal');
        if(expected===null||!row||JSON.stringify(row)!==expected||!current('terminal',false)||
            !isActualOriginalOwn711NativeMount(view,raw,'terminal',false,'offline')||!markerControl.freeze(true))
          throw Error('Original 711 terminal commit unconfirmed');
        if(!isActualOriginalOwn711TerminalDrain(initialRoom,raw,drain,'terminal'))throw Error('Original 711 native drain not current');
        terminalCommitted=expected;terminalDrain=drain;
        return terminalConfirmed();
      }catch{control.held=true;return false;}
    }
    const terminalConfirmed=()=>{
      try{
        const row=marker(raw,'terminal');
        const cut=row&&readOwn711Cut(row,installation,ownerId,extended),world=originalOwn711NativeMountedWorld(view,raw,'terminal',false),
          room=originalOwn711NativeMountedRoom(view,raw,'terminal',false),slot=readOriginalOwn711SlotImage(raw,ownerId),
          grant=acquisition?readOriginalOwn711SelectedGrantWord(raw,ownerId,'terminal',false):
            readOriginalOwn711GrantAbsence(raw,ownerId);
        return terminalCommitted!==null&&terminalDrain!==null&&!!row&&!!cut&&!!world&&!!room&&!!slot&&grant!==null&&
          isActualOriginalOwn711TerminalDrain(room,raw,terminalDrain,'terminal')&&JSON.stringify(row)===terminalCommitted&&current('terminal',false)&&
          isActualOriginalOwn711TerminalWorldCurrent(world,raw,cut.sections.world)&&
          isActualOriginalOwn711TerminalPlayerCurrent(room,raw,cut.sections.player)&&
          JSON.stringify([slot.word,grant])===cut.sections.slot&&current('terminal',false);
      }catch{return false;}
    };
    function closeConfirmedTerminalFile(){
      if(!terminalConfirmed())return false;
      try{raw.close();return !hasOriginalNodeSqliteAdapter(raw)&&cleanHeader();}
      catch{return false;}
    }
    function releaseUnpublishedColdFile(){
      if(choice.mode!=='reopen'||publicationAttempted||!coldCut(false)||!sameCounters(initialCounters))return false;
      try{raw.close();return !hasOriginalNodeSqliteAdapter(raw)&&cleanHeader();}
      catch{return false;}
    }
    return Object.freeze({db,raw,ownerId,installation,identityScope,mode:choice.mode,provisionalWriter:view,
      installingCurrent:(phase:OriginalOrdinaryPlayPhase)=>current('installing',phase==='active'),
      current:(phase:OriginalOrdinaryPlayPhase)=>current('live',phase==='active'),
      coldCurrent:(phase:OriginalOrdinaryPlayPhase)=>!!coldCut(phase==='active'),
      sealFreshAfterNativeMount,prepareColdInOwnerRoot,resumeInOwnerRoot,captureTerminalInOwnerRoot,
      terminalConfirmed,closeConfirmedTerminalFile,releaseUnpublishedColdFile});
  }catch(error){
    // An unconfirmed write remains quarantined. A genuinely idle untouched
    // prepublication connection may release its own physical handle only.
    try{if(!gate||gate.nativePhase(false))nodeDb.close();}
    catch{/* Retain the primary native failure. */}
    throw error;
  }
}

/** Explicit, create-only native allocator for a separately approved private
 * terrain installation. No caller-supplied database path, resume or fallback. */
export function allocateFreshR2TerrainSqlite(directory:string,owner:FreshR2Owner):
    Readonly<{db:SqliteDb;allocation:FreshR2TerrainAllocation}> {
  return allocateFreshR2Sqlite(directory,owner,'r2-sealed-terrain-',(db,conn,current)=>{
    const allocation:FreshR2TerrainAllocation=Object.freeze({[freshR2TerrainBrand]:true as const});
    freshTerrainAllocations.set(allocation,{db:conn,current,claimed:false});
    return Object.freeze({db,allocation});
  });
}

/** Connection primitive for the existing original personal Orchard allocator
 * only. It retains the old exclusive terrain file format, without issuing a
 * terrain/W0 token. The chapter owner still controls installation and visits. */
export function allocateFreshOriginalOrchardChapterNativeSqlite(directory:string,owner:FreshR2Owner){
  return allocateFreshR2Sqlite(directory,owner,'r2-sealed-terrain-',(db,raw,physical)=>{
    const gate=originalOrchardChapterNativePhaseControls.get(raw);
    const current=(active:boolean)=>{
      try{
        return !!gate&&Object.isFrozen(raw)&&SqliteDb.prototype.connection.call(db)===raw&&
          gate.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&
          physical()&&gate.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active;
      }catch{return false;}
    };
    if(!current(false))throw Error('Original Orchard chapter requires its self-opened native phase');
    return Object.freeze({db,current});
  },undefined,originalOrchardChapterNativePhaseMode);
}

/** Connection primitive for the already separate #886 South allocator.
 * Same existing private-file format, without issuing a terrain/W0 token
 * or a second character writer. The original South allocation wrapper
 * alone mints its own one-time selection after validating this native raw. */
export function allocateFreshOriginalCreekKilnSouthNativeSqlite(directory:string,owner:FreshR2Owner){
  return allocateFreshR2Sqlite(directory,owner,'r2-sealed-terrain-',(db,raw,physical)=>{
    const gate=originalCreekKilnSouthNativePhaseControls.get(raw);
    const current=(active:boolean)=>{
      try{
        return !!gate&&Object.isFrozen(raw)&&SqliteDb.prototype.connection.call(db)===raw&&
          gate.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&physical()&&
          gate.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active;
      }catch{return false;}
    };
    if(!current(false))throw Error('Original Creek Kiln South needs its self-opened native phase');
    return Object.freeze({db,current});
  },undefined,originalCreekKilnSouthNativePhaseMode);
}

/** Separate unused author entry. Terrain/W0 allocations do not qualify for
 * it, and this token can never select the original terrain/W0 assemblies. */
export function allocateFreshR2CreekPairSqlite(directory:string,owner:FreshR2Owner):
    Readonly<{db:SqliteDb;allocation:FreshR2CreekPairAllocation}> {
  return allocateFreshR2Sqlite(directory,owner,'r2-creek-author-pair-',(db,conn,ownsPhysical)=>{
    function current(active:boolean):boolean{
      try{
        const gate=originalCreekPairNativePhaseControls.get(conn);
        if(!gate||!Object.isFrozen(conn)||!gate.nativePhase(active)||conn.isTransactionActive?.()!==active||
           readOriginalNodeSqliteNativeTransactionActive(conn)!==active||!ownsPhysical())return false;
        const file=conn.all('PRAGMA database_list',[]).find(row=>row.name==='main')?.file;
        return typeof file==='string'&&file!==''&&lstatSync(file,{bigint:true}).nlink===1n&&
          conn.get('PRAGMA main.journal_mode',[])?.journal_mode==='wal'&&
          conn.get('PRAGMA main.synchronous',[])?.synchronous===1&&
          conn.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          conn.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          conn.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&
          conn.isTransactionActive?.()===active&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(conn)===active;
      }catch{return false;}
    }
    // Captured directly after the actual pristine native bootstrap, before the
    // allocating caller can receive the handle. Only read it at installation.
    const snapshot=()=>JSON.stringify([
      conn.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type COLLATE BINARY,name COLLATE BINARY',[]),
      conn.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version',[]),
      conn.all('SELECT * FROM main.users ORDER BY id COLLATE BINARY',[]),
      conn.all('SELECT name,seq FROM main.sqlite_sequence ORDER BY name COLLATE BINARY',[]),
    ]);
    if(!current(false))throw Error('Unknown original Creek pair allocation baseline');
    const baseline=snapshot();
    if(!current(false))throw Error('Original Creek pair allocation changed');
    const proof:CreekPairAllocationProof=Object.freeze({
      current,
      pristine(active:boolean){
        try{return current(active)&&snapshot()===baseline&&current(active);}
        catch{return false;}
      },
    });
    const allocation:FreshR2CreekPairAllocation=Object.freeze({[freshR2CreekPairBrand]:true as const});
    freshCreekPairAllocations.set(allocation,{db:conn,proof,claimed:false});
    return Object.freeze({db,allocation});
  });
}

/** Separately reviewed first-roster file, no existing filename, terrain token or resume. */
export function allocateFreshR2DawnResidentsSqlite(directory:string,owner:FreshR2Owner):
    Readonly<{db:SqliteDb;allocation:FreshR2DawnResidentAllocation}> {
  return allocateFreshR2Sqlite(directory,owner,'r2-dawn-residents-',(db,conn,physical)=>{
    const current=(active:boolean):boolean=>{
      try {
        if(!physical()||conn.isTransactionActive?.()!==active)return false;
        const main=conn.all('PRAGMA database_list',[]).find(r=>r.name==='main')?.file;
        return typeof main==='string'&&main!==''&&lstatSync(main,{bigint:true}).nlink===1n&&
          conn.get('PRAGMA main.journal_mode',[])?.journal_mode==='wal'&&
          conn.get('PRAGMA main.synchronous',[])?.synchronous===1&&
          conn.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          conn.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          conn.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
      } catch {return false;}
    };
    const snapshot=()=>JSON.stringify([
      conn.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema ORDER BY type COLLATE BINARY,name COLLATE BINARY',[]),
      conn.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version',[]),
      conn.all('SELECT * FROM main.users ORDER BY id COLLATE BINARY',[]),
      conn.all('SELECT name,seq FROM main.sqlite_sequence ORDER BY name COLLATE BINARY',[]),
    ]);
    if(!current(false))throw Error('Original dedicated Dawn resident allocation is unknown');
    const baseline=snapshot();
    if(!current(false))throw Error('Original Dawn allocation changed during preflight');
    const proof:FreshDawnRoot=Object.freeze({current,pristine(active:boolean){
      try{return current(active)&&snapshot()===baseline&&current(active);}
      catch{return false;}
    }});
    const allocation:FreshR2DawnResidentAllocation=Object.freeze({[freshR2DawnResidentsBrand]:true as const});
    // Prevent an accidentally injected ordinary adapter even before the
    // first real dedicated installation transaction files its cold marker.
    privateFreshDawnResidentSources.add(conn);
    freshDawnAllocations.set(allocation,{db:conn,proof,claimed:false});
    return Object.freeze({db,allocation});
  });
}

const freshK8T1DryBrand=Symbol('fresh-private-k8-t1-dry-file');
export interface FreshK8T1DryAllocation {readonly [freshK8T1DryBrand]:true}
const k8T1DryAllocations=new WeakMap<FreshK8T1DryAllocation,Readonly<{
  store:SqliteDb;db:SqlConnection;scope:K8T1DryScope;current:(active:boolean)=>boolean;
}>>();
const k8T1AllocationTable='main.'+K8_T1_DRY_ALLOCATION_MARKER;
const k8T1AllocationDdl=`CREATE TABLE ${K8_T1_DRY_ALLOCATION_MARKER} (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision TEXT NOT NULL CHECK(revision='${PRIVATE_K8_T1_DRY_PAIR}'),
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  night_room_id TEXT NOT NULL, salt_room_id TEXT NOT NULL,
  allocated_at INTEGER NOT NULL CHECK(allocated_at>=0),
  CHECK(night_room_id<>salt_room_id)
) STRICT`;

/** Unregistered, create-only identity for this separate K8/T1 native file.
 * A file marker and the returned brand certify allocation only: this creates
 * no room, installs no authoring, assigns no seat/visit, and cannot resume. */
export function allocateFreshK8T1DryPairSqlite(directory:string,owner:FreshR2Owner,selected:K8T1DryScope):
    Readonly<{db:SqliteDb;allocation:FreshK8T1DryAllocation}>{
  const scope=selectK8T1DryScope(selected), frozenOwner=Object.freeze({...owner});
  if(!scope||scope.ownerId!==frozenOwner.id||!Number.isSafeInteger(frozenOwner.nowMs)||frozenOwner.nowMs<0)
    throw Error('No original owner of this newly selected K8/T1 allocation');
  return allocateFreshR2Sqlite(directory,frozenOwner,'r2-k8-t1-dry-pair-',(store,db,ownsPhysical)=>{
    // This raw has not been exposed; freeze only the new edition's adapter.
    Object.freeze(db);
    k8T1DryRaw.add(db);
    const {revision,ownerId,nightRoomId,saltRoomId}=scope,allocatedAt=frozenOwner.nowMs;
    function physical(active:boolean):boolean {
      try{
        if(!Object.isFrozen(db)||!k8T1DryRaw.has(db)||!hasOriginalNodeSqliteAdapter(db)||db.isTransactionActive?.()!==active||
            SqliteDb.prototype.connection.call(store)!==db||!ownsPhysical())return false;
        const files=db.all('PRAGMA database_list',[]),main=files[0],temp=files[1];
        return !!main&&main.name==='main'&&main.seq===0&&typeof main.file==='string'&&main.file!==''&&
          lstatSync(main.file,{bigint:true}).nlink===1n&&
          (files.length===1||(files.length===2&&temp?.name==='temp'&&temp.seq===1))&&
          db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&
          db.get('PRAGMA main.journal_mode',[])?.journal_mode==='wal'&&
          db.get('PRAGMA main.synchronous',[])?.synchronous===1&&
          db.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&db.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          db.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&db.isTransactionActive?.()===active;
      }catch{return false;}
    }
    function current(active:boolean):boolean {
      if(!physical(active)||!exactOriginalCreekWitnessTable(db,K8_T1_DRY_ALLOCATION_MARKER,k8T1AllocationDdl,true,false))
        return false;
      const rows=db.all('SELECT singleton,revision,owner_id,night_room_id,salt_room_id,allocated_at FROM '+
        k8T1AllocationTable+' LIMIT 2',[]),r=rows[0];
      return rows.length===1&&r?.singleton===1&&r.revision===revision&&r.owner_id===ownerId&&
        r.night_room_id===nightRoomId&&r.salt_room_id===saltRoomId&&r.allocated_at===allocatedAt&&physical(active);
    }
    const pristine=()=>db.get('SELECT 1 FROM main.rooms LIMIT 1',[])===undefined&&
      db.get('SELECT 1 FROM main.room_players LIMIT 1',[])===undefined&&
      db.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE=? LIMIT 1',[K8_T1_DRY_ALLOCATION_MARKER])===undefined;
    if(!physical(false)||!pristine())throw Error('Unknown new K8/T1 allocation before format stamp');
    db.transaction(()=>{
      if(!physical(true)||!pristine())throw Error('New K8/T1 allocation is not pristine');
      db.exec(k8T1AllocationDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(db.run('INSERT INTO '+k8T1AllocationTable+' VALUES (1,?,?,?,?,?)',
          [revision,ownerId,nightRoomId,saltRoomId,allocatedAt]).changes!==1||!current(true))
        throw Error('Could not confirm new K8/T1 allocation stamp');
    });
    if(!current(false))throw Error('Unconfirmed K8/T1 private format commit');
    const allocation:FreshK8T1DryAllocation=Object.freeze({[freshK8T1DryBrand]:true as const});
    k8T1DryAllocations.set(allocation,Object.freeze({store,db,scope,current}));
    return Object.freeze({db:store,allocation});
  });
}

/** Recheck the exact issuer, store and both selected ids. No caller-supplied
 * inspector or owner strings can stand in for its process-local allocation. */
export function pinFreshK8T1DryAllocationRead(allocation:FreshK8T1DryAllocation,store:SqliteDb,
    observed:K8T1DryScope):((active:boolean)=>boolean)|null {
  const owned=k8T1DryAllocations.get(allocation),scope=selectK8T1DryScope(observed);
  if(!owned||!scope||owned.store!==store||!Object.isFrozen(owned.db)||
      owned.scope.revision!==scope.revision||owned.scope.ownerId!==scope.ownerId||
      owned.scope.nightRoomId!==scope.nightRoomId||owned.scope.saltRoomId!==scope.saltRoomId)return null;
  const check=(active:boolean)=>{
    try{return SqliteDb.prototype.connection.call(store)===owned.db&&owned.current(active);}
    catch{return false;}
  };
  return check(false)?check:null;
}


/** Warm and cold exclusion, used only by older direct native hosts. It
 * never claims an allocation or provides a writer; an unreadable catalog
 * is not permission to substitute an older room mode on this raw. */
export function assertNotK8T1DryAllocationForOldLowlands(raw:SqlConnection):void {
  if(firstHuntGrowthFormatTagSeen(raw))
    throw Error('Original first-hunt growth file cannot use an older Lowlands room host');
  if(privateOriginalArchiveCaseRelayNativeRoots.has(raw)||archiveCaseRelayFormatTagSeen(raw))
    throw Error('The original archive file cannot use an older Lowlands room host');
  if(privateOriginalWindShiftOrderNativeRoots.has(raw)||windShiftOrderFormatTagSeen(raw))
    throw Error('The original Windpass file cannot use an older Lowlands room host');
  if(privateOriginalSugarOwnLocalNativeRoots.has(raw)||raw.get(SUGAR_OWN_LOCAL_FORMAT_LOOKUP,sugarOwnLocalSqlParams)!==undefined)
    throw Error('The original Sugar local file cannot use an older Lowlands room host');
  if(privateOriginalDawnCreekKilnArchiveNativeRoots.has(raw)||dawnCreekKilnArchiveFormatTagSeen(raw)||
      privateOriginalDawnCreekOrchardSugarNativeRoots.has(raw)||dawnCreekOrchardSugarFormatTagSeen(raw))
    throw Error('The selected four-region file cannot use an older Lowlands room host');
  if(k8T1DryRaw.has(raw)||raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR '+
      'tbl_name COLLATE NOCASE=? LIMIT 1',[K8_T1_DRY_ALLOCATION_MARKER,K8_T1_DRY_ALLOCATION_MARKER])!==undefined)
    throw Error('The dedicated K8/T1 file cannot use an older Lowlands room host');
}

function allocateFreshR2Sqlite<T>(directory:string,owner:FreshR2Owner,
    prefix:'r2-sealed-terrain-'|'r2-creek-author-pair-'|'r2-original-formal-owner-'|'r2-dawn-residents-'|'v1-original-ordinary-play-'|'r2-k8-t1-dry-pair-',
    issue:(db:SqliteDb,conn:SqlConnection,current:()=>boolean)=>T,
    sealOriginalFormalBeforeBootstrap?:(conn:SqlConnection,current:()=>boolean)=>void,
    privateTerrainSelected?:typeof originalOrchardChapterNativePhaseMode|typeof originalCreekKilnSouthNativePhaseMode):T {
  const ordinary=prefix==='v1-original-ordinary-play-';
  const originalFormal=prefix==='r2-original-formal-owner-';
  const originalCreekPair=prefix==='r2-creek-author-pair-';
  const originalOrchardChapter=privateTerrainSelected===originalOrchardChapterNativePhaseMode;
  const originalCreekKilnSouth=privateTerrainSelected===originalCreekKilnSouthNativePhaseMode;
  if(originalOrchardChapter&&prefix!=='r2-sealed-terrain-')
    throw Error('Original Orchard chapter native phase cannot select another allocation');
  if(originalCreekKilnSouth&&prefix!=='r2-sealed-terrain-')
    throw Error('Original Creek Kiln South native phase cannot select another allocation');
  if((originalFormal||ordinary)!==(sealOriginalFormalBeforeBootstrap!==undefined))
    throw Error('Original managed allocation needs its exact native ownership stamp');
  if(!directory||!owner.id||!Number.isSafeInteger(owner.nowMs))throw Error('Explicit fresh R2 terrain allocation required');
  const node=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean})=>NodeSqliteDb;
  }|undefined;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!node||!((major===22&&minor>=16)||major>=24)||
      !('isTransaction' in new node.DatabaseSync(':memory:',{open:false})))
    throw Error('Fresh R2 terrain needs native SQLite URI and transaction support');
  const parent=realpathSync(directory);
  if(pathToFileURL(parent).hostname!=='')throw Error('Fresh R2 terrain requires a local parent directory');
  const dir=mkdtempSync(join(parent,prefix));
  const file=join(dir,ordinary?'world.sqlite':prefix==='r2-k8-t1-dry-pair-'?'kiln-salt.sqlite':'lowlands.sqlite');
  closeSync(openSync(file,'wx',0o600));
  const pinned=lstatSync(file,{bigint:true}), real=realpathSync(file), uri=pathToFileURL(real);
  const sameFile=()=>{
    const n=lstatSync(file,{bigint:true});
    return n.isFile()&&n.ino===pinned.ino&&n.dev===pinned.dev&&realpathSync(file)===real;
  };
  if(!pinned.isFile()||pinned.ino===0n||pinned.size!==0n||uri.hostname!==''||!sameFile()||
      ['-wal','-shm','-journal'].some(s=>lstatSync(file+s,{throwIfNoEntry:false})!==undefined))
    throw Error('Fresh R2 terrain allocation is not the exclusively created local file');
  uri.searchParams.set('mode','rw');
  const raw=new node.DatabaseSync(uri.href);
  try{
    const phase:OriginalNativePhaseMode|undefined=originalFormal?originalFormalNativePhaseMode:
      originalCreekPair?originalCreekPairNativePhaseMode:originalOrchardChapter?originalOrchardChapterNativePhaseMode:
      originalCreekKilnSouth?originalCreekKilnSouthNativePhaseMode:ordinary?originalOrdinaryPlayAdapterMode:undefined;
    const conn=selfOpenedNodeSqliteConnection(raw,phase);
    if(ordinary||originalFormal||originalCreekPair||originalOrchardChapter||originalCreekKilnSouth){
      const gate=(originalFormal?originalFormalNativePhaseControls:originalCreekPair?originalCreekPairNativePhaseControls:
        originalOrchardChapter?originalOrchardChapterNativePhaseControls:
        originalCreekKilnSouth?originalCreekKilnSouthNativePhaseControls:originalOrdinaryAdapterControls).get(conn);
      if(!gate)throw Error(originalFormal?'Original formal native phase was not attached':
        originalCreekPair?'Original Creek pair native phase was not attached':
        originalOrchardChapter?'Original Orchard chapter native phase was not attached':
        originalCreekKilnSouth?'Original Creek Kiln South native phase was not attached':'Original ordinary native phase was not attached');
      gate.ownPath=()=>{
        try{return sameFile()&&lstatSync(file,{bigint:true}).nlink===1n;}
        catch{return false;}
      };
      if(originalCreekPair||originalOrchardChapter||originalCreekKilnSouth)Object.freeze(conn);
      // This selected chapter may write its baseline only after genuine idle
      // Node identity and physical custody are positively known.
      if((originalOrchardChapter||originalCreekKilnSouth)&&(gate.ownPath?.()!==true||!gate.nativePhase(false)||
          readOriginalNodeSqliteNativeTransactionActive(conn)!==false))
        throw Error(originalCreekKilnSouth?'Original Creek Kiln South needs a known idle native file before bootstrap':
          'Original Orchard chapter needs a known idle native file before bootstrap');
    }
    const sameMain=()=>{
      try{
        if(!sameFile())return false;
        const databases=conn.all('PRAGMA database_list',[]);
        const main=databases.find(r=>r.name==='main');
        return !!main&&typeof main.file==='string'&&realpathSync(main.file)===real&&
          databases.every(r=>r.name==='main'||r.name==='temp');
      }catch{return false;}
    };
    const current=()=>{
      try{
        return sameMain()&&conn.nativeTransactionStatusSupported===true&&
          conn.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          conn.get('PRAGMA foreign_keys',[])?.foreign_keys===1;
      }catch{return false;}
    };
    // Original formal writer needs exclusive mode before the first main
    // read or journal initialization. Legacy allocation order is unchanged.
    if(sealOriginalFormalBeforeBootstrap!==undefined&&
        (conn.nativeTransactionStatusSupported!==true||conn.isTransactionActive?.()!==false||
         conn.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'))
      throw Error('Original formal file needs an exclusive native connection before main access');
    if(!sameMain()||conn.nativeTransactionStatusSupported!==true||conn.isTransactionActive?.()!==false||
        (sealOriginalFormalBeforeBootstrap===undefined&&
         conn.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'))
      throw Error('Fresh R2 terrain file does not have an exclusive native connection');
    conn.exec('PRAGMA foreign_keys = ON');
    if(!current()||
        conn.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)
      throw Error('Cannot verify a fresh dedicated R2 native main database');
    const db=new SqliteDb(conn);
    sealOriginalFormalBeforeBootstrap?.(conn,current);
    db.bootstrap(owner.nowMs);
    if(ordinary)db.bootstrapWorldArchives(owner.nowMs);
    createUser(db,owner);
    if(!current()||conn.isTransactionActive?.()!==false)throw Error('Fresh R2 terrain file changed in baseline boot');
    return issue(db,conn,current);
  }catch(error){
    try{raw.close();}catch{/* Keep the primary failure and quarantine the new file. */}
    throw error;
  }
}

/** Claim once, on the same raw SQLite connection before any room schema/install. */
export function claimFreshR2TerrainAllocation(value:FreshR2TerrainAllocation,db:SqlConnection):(()=>boolean)|null {
  const r=freshTerrainAllocations.get(value);
  if(!r||r.claimed||r.db!==db||db.isTransactionActive?.()!==false||!r.current())return null;
  r.claimed=true;
  return r.current;
}

/** Reuse the original native allocator, not a terrain or W0 approval. */
export function claimFreshR2CreekPairAllocation(value:FreshR2CreekPairAllocation,
    db:SqlConnection):CreekPairAllocationProof|null {
  const r=freshCreekPairAllocations.get(value);
  if(!r||r.claimed||r.db!==db||!r.proof.pristine(false))return null;
  r.claimed=true;
  return r.proof;
}


/** Native mechanism for the one new owner-local Orchard file. No other
 * allocator obtains this proof. The selected host still verifies all
 * terminal gameplay bytes before its recovered room becomes writable. */
export function openOriginalOrchardPrivateNativeRoot(input:Readonly<{
    path:string;mode:'create'|'reopen';
    readSelectedTerminal:(schema:readonly Row[],regional:readonly Row[],terminal:readonly Row[],
      physical:Readonly<{device:string;inode:string}>)=>boolean;
  }>) {
  const {path:file,mode,readSelectedTerminal}=input;
  if(process.platform==='win32'||typeof process.getuid!=='function'||!isAbsolute(file)||
     basename(file)!=='orchard-own-local.sqlite'||(mode!=='create'&&mode!=='reopen'))
    throw Error('Explicit owner-only Orchard native file required');
  const parent=realpathSync(dirname(file));
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('The selected Orchard file must be a canonical local path');
  const dir=lstatSync(parent,{bigint:true});
  const uid=BigInt(process.getuid());
  if(!dir.isDirectory()||dir.ino===0n||dir.uid!==uid||(dir.mode&0o077n)!==0n)
    throw Error('Orchard requires an owner-only native save directory');
  if(mode==='create')closeSync(openSync(file,'wx',0o600));
  const f=lstatSync(file,{bigint:true});
  function samePath(){
    try{
      const d=lstatSync(parent,{bigint:true}),now=lstatSync(file,{bigint:true});
      return d.isDirectory()&&d.dev===dir.dev&&d.ino===dir.ino&&d.uid===uid&&(d.mode&0o077n)===0n&&
        now.isFile()&&now.ino!==0n&&now.dev===f.dev&&now.ino===f.ino&&now.nlink===1n&&now.uid===uid&&
        (now.mode&0o077n)===0n&&realpathSync(file)===file;
    }catch{return false;}
  }
  const sidecarsAbsent=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  const physical=Object.freeze({device:String(f.dev),inode:String(f.ino)});
  const node=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean})=>NodeSqliteDb;
  }|undefined;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!node||!((major===22&&minor>=16)||major>=24)||!samePath()||!sidecarsAbsent()||
      (mode==='create'?f.size!==0n:f.size===0n))
    throw Error('Cannot verify the selected Orchard file before SQLite access');
  const url=(access:'rw'|'ro')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  function mainOnly(raw:SqlConnection){
    if(!samePath())return false;
    const roots=raw.all('PRAGMA database_list',[]);
    return roots.filter(v=>v.seq===0&&v.name==='main'&&v.file===file).length===1&&
      roots.every(v=>v.seq===0&&v.name==='main'||v.seq===1&&v.name==='temp'&&v.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  }
  function isSelectedTerminal(raw:SqlConnection){
    if(!mainOnly(raw)||firstHuntGrowthFormatTagSeen(raw)||raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete')return false;
    if(archiveCaseRelayFormatTagSeen(raw))return false;
    if(windShiftOrderFormatTagSeen(raw))return false;
    if(raw.get(SUGAR_OWN_LOCAL_FORMAT_LOOKUP,sugarOwnLocalSqlParams)!==undefined||dawnCreekKilnArchiveFormatTagSeen(raw)||dawnCreekOrchardSugarFormatTagSeen(raw))return false;
    const markers=[R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER];
    const schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
      'WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...markers,...markers]);
    if(schema.length!==2||!markers.every(n=>schema.some(r=>r.name===n&&r.tbl_name===n&&r.type==='table')))return false;
    const regional=raw.all('SELECT * FROM main.'+markers[0]+' LIMIT 2',[]);
    const terminal=raw.all('SELECT * FROM main.'+markers[1]+' LIMIT 2',[]);
    return terminal.length===1&&terminal[0]?.state==='terminal'&&
      readSelectedTerminal(schema,regional,terminal,physical)===true&&mainOnly(raw);
  }
  if(mode==='reopen'){
    const reader=new node.DatabaseSync(url('ro'),{readOnly:true});
    try{
      const read=selfOpenedNodeSqliteConnection(reader);
      if(readOriginalNodeSqliteNativeTransactionActive(read)!==false||!isSelectedTerminal(read)||
         read.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok')
        throw Error('The selected Orchard terminal file is not confirmed');
    }finally{reader.close();}
  }
  if(!samePath()||!sidecarsAbsent())throw Error('The selected Orchard file changed during native preflight');
  const native=new node.DatabaseSync(url('rw'));
  try{
    const raw=selfOpenedNodeSqliteConnection(native,originalOrchardChapterNativePhaseMode);
    const gate=originalOrchardChapterNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)
      throw Error('The private Orchard self-opened native adapter is unavailable');
    gate.ownPath=samePath;
    Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive')
      throw Error('The selected Orchard native connection is not exclusive');
    if(mode==='reopen'){
      if(!isSelectedTerminal(raw))throw Error('Orchard terminal source changed before writable selection');
    }else if(!mainOnly(raw)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'){
      throw Error('The newly created Orchard file is no longer empty');
    }
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    const current=(active:boolean)=>{
      try{
        return privateOriginalOrchardNativeRoots.has(raw)&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&
          raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          gate.nativePhase(active)&&samePath();
      }catch{return false;}
    };
    privateOriginalOrchardNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    if(!current(false))throw Error('The new Orchard native file is not positively pinned');
    return Object.freeze({db,raw,physical,current});
  }catch(error){
    try{native.close();}catch{/* Preserve the native refusal. */}
    throw error;
  }
}

/** Exact native physical file for the explicitly selected original solo Salt
 * beacon. An authentic existing owner preflight is required before I/O.
 * The dedicated File assembles no room or consumer here. */
export function openOriginalSaltOwnBeaconNativeRoot(input:Readonly<{
    path:string;mode:'create'|'reopen';owner:OriginalSaltOwnBeaconOwner;installation:string;
    readSelectedTerminal:(schema:readonly Row[],regional:readonly Row[],terminal:readonly Row[],
      physical:Readonly<{device:string;inode:string}>)=>boolean;
  }>) {
  const {path:file,mode,readSelectedTerminal,owner,installation}=input;
  const source=readOriginalSaltOwnBeaconOwner(owner);
  const uuid=(x:unknown):x is string=>typeof x==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;
  if(!source||!uuid(installation))throw Error('Missing authentic original Salt beacon owner preflight');
  const owned=()=>readOriginalSaltOwnBeaconOwner(owner)===source;
  if(process.platform==='win32'||typeof process.getuid!=='function'||!isAbsolute(file)||
     basename(file)!=='salt-own-beacon.sqlite'||(mode!=='create'&&mode!=='reopen'))
    throw Error('Explicit owner-only Salt beacon native file required');
  const parent=realpathSync(dirname(file));
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('The selected Salt beacon file must be a canonical local path');
  const dir=lstatSync(parent,{bigint:true});
  const uid=BigInt(process.getuid());
  if(!dir.isDirectory()||dir.ino===0n||dir.uid!==uid||(dir.mode&0o077n)!==0n)
    throw Error('Salt beacon requires an owner-only native save directory');
  if(!owned())throw Error('The selected Salt beacon owner changed before native file acquisition');
  if(mode==='create')closeSync(openSync(file,'wx',0o600));
  const f=lstatSync(file,{bigint:true});
  function samePath(){
    try{
      const d=lstatSync(parent,{bigint:true}),now=lstatSync(file,{bigint:true});
      return d.isDirectory()&&d.dev===dir.dev&&d.ino===dir.ino&&d.uid===uid&&(d.mode&0o077n)===0n&&
        now.isFile()&&now.ino!==0n&&now.dev===f.dev&&now.ino===f.ino&&now.nlink===1n&&now.uid===uid&&
        (now.mode&0o077n)===0n&&realpathSync(file)===file;
    }catch{return false;}
  }
  const sidecarsAbsent=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  const physical=Object.freeze({device:String(f.dev),inode:String(f.ino)});
  const node=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean})=>NodeSqliteDb;
  }|undefined;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!node||!((major===22&&minor>=16)||major>=24)||!samePath()||!sidecarsAbsent()||
      (mode==='create'?f.size!==0n:f.size===0n))
    throw Error('Cannot verify the selected Salt beacon file before SQLite access');
  const url=(access:'rw'|'ro')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  function mainOnly(raw:SqlConnection){
    if(!samePath())return false;
    const roots=raw.all('PRAGMA database_list',[]);
    return roots.filter(v=>v.seq===0&&v.name==='main'&&v.file===file).length===1&&
      roots.every(v=>v.seq===0&&v.name==='main'||v.seq===1&&v.name==='temp'&&v.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  }
  function isSelectedTerminal(raw:SqlConnection){
    // A selected Salt file cannot simultaneously carry the original ordinary or #711 tag.
    if(!mainOnly(raw)||originalOrdinaryPlayTagSeen(raw)||raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete')return false;
    if(archiveCaseRelayFormatTagSeen(raw))return false;
    if(windShiftOrderFormatTagSeen(raw))return false;
    if(raw.get(SUGAR_OWN_LOCAL_FORMAT_LOOKUP,sugarOwnLocalSqlParams)!==undefined||dawnCreekKilnArchiveFormatTagSeen(raw)||dawnCreekOrchardSugarFormatTagSeen(raw))return false;
    const markers=[R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,R2_ORIGINAL_SALT_OWN_BEACON_PRIVATE_FILE_MARKER];
    const schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
      'WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...markers,...markers]);
    if(schema.length!==2||!markers.every(n=>schema.some(r=>r.name===n&&r.tbl_name===n&&r.type==='table')))return false;
    const regional=raw.all('SELECT * FROM main.'+markers[0]+' LIMIT 2',[]);
    const terminal=raw.all('SELECT * FROM main.'+markers[1]+' LIMIT 2',[]);
    if(!source)return false;
    const a=regional[0],v=terminal[0];
    // This independent adapter gate must not borrow identity from the
    // higher whole-cut verifier callback. Check the actual same physical
    // edition, exact selected installation, entitled owner/domain and
    // verified terminal image before and after the writable open.
    if(!owned()||regional.length!==1||a?.singleton!==1||a.map_version!==source.edition||
       terminal.length!==1||!v||v.slot!==1||v.state!=='terminal'||v.edition!==source.edition||
       v.installation!==installation||v.owner_id!==source.ownerId||v.room_id!==source.roomId||
       v.world_save!==source.worldSaveId||v.save_epoch!==source.saveEpoch||v.binding_digest!==source.bindingDigest||
       v.map_version!==source.mapVersion||v.visit!==source.visit||v.device!==physical.device||v.inode!==physical.inode||
       !uuid(v.boot)||typeof v.frame!=='number'||!Number.isSafeInteger(v.frame)||v.frame<0||v.frame>0xffffffff||v.tick!==v.frame||
       typeof v.capsule!=='string'||Buffer.byteLength(v.capsule,'utf8')>1400000||
       Buffer.from(v.capsule,'utf8').toString('utf8')!==v.capsule)return false;
    const hash=createHash('sha256').update(JSON.stringify([
      source.edition,installation,source.ownerId,source.roomId,source.worldSaveId,source.saveEpoch,source.bindingDigest,
      source.mapVersion,source.visit,physical.device,physical.inode,v.boot,v.frame,v.tick,v.capsule,
    ])).digest('hex');
    return v.checksum===hash&&readSelectedTerminal(schema,regional,terminal,physical)===true&&owned()&&mainOnly(raw);
  }
  if(mode==='reopen'){
    const reader=new node.DatabaseSync(url('ro'),{readOnly:true});
    try{
      const read=selfOpenedNodeSqliteConnection(reader);
      if(readOriginalNodeSqliteNativeTransactionActive(read)!==false||!isSelectedTerminal(read)||
         read.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok')
        throw Error('The selected Salt beacon terminal file is not confirmed');
    }finally{reader.close();}
  }
  if(!owned()||!samePath()||!sidecarsAbsent())throw Error('The selected Salt beacon file changed during native preflight');
  const native=new node.DatabaseSync(url('rw'));
  try{
    const raw=selfOpenedNodeSqliteConnection(native,originalSaltOwnBeaconNativePhaseMode);
    const gate=originalSaltOwnBeaconNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)
      throw Error('The private Salt beacon self-opened native adapter is unavailable');
    gate.ownPath=samePath;
    Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive')
      throw Error('The selected Salt beacon native connection is not exclusive');
    if(mode==='reopen'){
      if(!isSelectedTerminal(raw))throw Error('Salt beacon terminal source changed before writable selection');
    }else if(!mainOnly(raw)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'){
      throw Error('The newly created Salt beacon file is no longer empty');
    }
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    const current=(active:boolean)=>{
      try{
        return owned()&&privateOriginalSaltOwnBeaconNativeRoots.has(raw)&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&
          raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          gate.nativePhase(active)&&samePath()&&owned();
      }catch{return false;}
    };
    privateOriginalSaltOwnBeaconNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    if(!current(false))throw Error('The new Salt beacon native file is not positively pinned');
    return Object.freeze({db,raw,physical,current});
  }catch(error){
    try{native.close();}catch{/* Preserve the native refusal. */}
    throw error;
  }
}


/** Only the selected original Windpass work-order File can open this native
 * lease. Its physical/source checks do not authorize an ordinary or Dawn
 * opener, and its active turn has one exact journal CAS. */
export async function openOriginalWindShiftOrderNativeRoot(
  input:WindShiftOrderDriverOpenInput,selection:WindShiftOrderDriverSelection,
){
  const [{consumeOriginalWindShiftOrderDriverSelection},{isOriginalWindShiftOrderAppend},
    {ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_CAS,originalWindShiftOrderJournalKey},
    {readOriginalWindShiftOrderOwner,ORIGINAL_WIND_SHIFT_ORDER_FILE_BASENAME},
    {parseWindShiftOrderScope,windShiftOrderRef,windShiftOrderFrame}]=await Promise.all([
      import('./r2_original_wind_shift_order_private_file.ts'),import('./r2_original_wind_shift_order_journal.ts'),
      import('./r2_original_wind_shift_order_journal_schema.ts'),import('../auth/r2_original_wind_shift_order_owner.ts'),
      import('../quests/r2_original_wind_shift_order_story.ts'),
    ]);
  if(!consumeOriginalWindShiftOrderDriverSelection(selection,input))throw Error('Windpass requires its one-use actual File construction');
  const {path:file,mode,scope,owner,selectionCurrent,readPreviousTerminal,markTouched}=input;
  const selectedOwner=readOriginalWindShiftOrderOwner(owner),identity=parseWindShiftOrderScope(scope);
  if(!selectedOwner||!identity||!Object.isFrozen(scope)||selectedOwner.ownerId!==identity.ownerId||
    selectedOwner.roomId!==identity.roomId||selectedOwner.worldSaveId!==identity.worldSaveId||selectedOwner.saveEpoch!==identity.saveEpoch||
    selectedOwner.appointmentVersion!==identity.appointmentVersion||!windShiftOrderRef(identity.installation))
    throw Error('Windpass actual selected owner and file scope do not match');
  const source=selectedOwner;
  const ownerCurrent=()=>input.ownerCurrent()&&readOriginalWindShiftOrderOwner(owner)===source&&source.current();
  if(process.platform==='win32'||typeof process.getuid!=='function'||typeof file!=='string'||!isAbsolute(file)||
    basename(file)!==ORIGINAL_WIND_SHIFT_ORDER_FILE_BASENAME||mode!=='create'&&mode!=='reopen'||!selectionCurrent()||!ownerCurrent())
    throw Error('Windpass requires its selected physical local Unix private file');
  const engine=process.getBuiltinModule('node:sqlite') as {DatabaseSync:new(path:string,opts?:{
    allowExtension?:boolean;open?:boolean;readOnly?:boolean;
  })=>NodeSqliteDb;constants?:Record<string,number>}|undefined;
  const auth=originalOrdinaryNativeAuthorizer(),readCodes=originalOwn711TerminalReadCodes(),ec=engine?.constants;
  if(!engine||!auth||!readCodes||!ec||!['SQLITE_CREATE_INDEX','SQLITE_CREATE_TABLE','SQLITE_CREATE_VIEW','SQLITE_FUNCTION']
    .every(n=>Number.isInteger(ec[n])))throw Error('Windpass requires actual SQLite authorizer and transaction accessors');
  const unloaded=new engine.DatabaseSync(':memory:',{open:false,allowExtension:false});
  if(!Object.getOwnPropertyDescriptor(unloaded,'isTransaction')?.get)
    throw Error('Windpass actual SQLite native transaction getter unavailable');
  const parent=realpathSync(dirname(file)),uid=BigInt(process.getuid()),dir=lstatSync(parent,{bigint:true});
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')throw Error('Windpass private canonical local path only');
  const sameParent=()=>{
    try{
      const d=lstatSync(parent,{bigint:true});
      return d.isDirectory()&&d.ino!==0n&&d.ino===dir.ino&&d.dev===dir.dev&&d.uid===uid&&(d.mode&0o077n)===0n;
    }catch{return false;}
  };
  const clean=()=>{
    try{return ['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);}
    catch{return false;}
  };
  if(!sameParent()||!clean()||!selectionCurrent()||!ownerCurrent())throw Error('Windpass owner-only parent/sidecar/control proof unavailable');
  let native:NodeSqliteDb|null=null,touched=false,inodeKey:string|null=null;
  const key=(dev:bigint,ino:bigint)=>'inode:'+String(dev)+':'+String(ino);
  const lease=Object.freeze({native:()=>native}),pathKey='path:'+file;
  const acquired=privateOriginalWindShiftOrderOpenFiles;
  if(acquired.has(pathKey))throw Error('Windpass private path already claimed or held');
  acquired.set(pathKey,lease);
  const release=()=>{
    if(acquired.get(pathKey)===lease)acquired.delete(pathKey);
    if(inodeKey!==null&&acquired.get(inodeKey)===lease)acquired.delete(inodeKey);
  };
  function noteTouch(){
    if(!sameParent()||!clean()||!ownerCurrent()||!selectionCurrent())return false;
    if(!touched){
      // A control touch may become uncertain while being confirmed. Retain
      // this exact path lease from the first possible touch, even on throw.
      touched=true;
      if(!markTouched())return false;
    }
    return selectionCurrent()&&ownerCurrent()&&acquired.get(pathKey)===lease;
  }
  try{
    if(mode==='create'){
      if(lstatSync(file,{throwIfNoEntry:false})!==undefined||!noteTouch())throw Error('Windpass private exclusive creation unavailable');
      const fd=openSync(file,'wx',0o600);
      try{
        const opened=fstatSync(fd,{bigint:true});
        if(!opened.isFile()||opened.ino===0n||opened.nlink!==1n||opened.uid!==uid||(opened.mode&0o077n)!==0n)
          throw Error('Windpass exclusive created inode not proved');
        inodeKey=key(opened.dev,opened.ino);
        if(acquired.has(inodeKey))throw Error('Windpass private created inode already claimed');
        acquired.set(inodeKey,lease);
      }finally{closeSync(fd);}
    }
    const first=lstatSync(file,{bigint:true}),physical=Object.freeze({device:String(first.dev),inode:String(first.ino)});
    const observedKey=key(first.dev,first.ino);
    if(inodeKey!==null&&observedKey!==inodeKey)throw Error('Windpass exclusive created inode changed');
    if(inodeKey===null){
      if(acquired.has(observedKey))throw Error('Windpass cold inode already claimed or held');
      inodeKey=observedKey;acquired.set(inodeKey,lease);
    }
    const samePath=()=>{
      try{
        const f=lstatSync(file,{bigint:true});
        return sameParent()&&f.isFile()&&f.ino!==0n&&f.ino===first.ino&&f.dev===first.dev&&f.nlink===1n&&
          f.uid===uid&&(f.mode&0o077n)===0n&&realpathSync(file)===file;
      }catch{return false;}
    };
    const uri=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
    const mainOnly=(raw:SqlConnection)=>{
      const rows=raw.all('PRAGMA database_list',[]);
      return samePath()&&rows.filter(v=>v.seq===0&&v.name==='main'&&v.file===file).length===1&&
        rows.every(v=>v.seq===0&&v.name==='main'&&v.file===file||v.seq===1&&v.name==='temp'&&v.file==='')&&
        raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
    };
    const foreign=[V1_SWORD_SAVE_MARKER,originalOrdinaryPlayMarker,originalOwn711FileMarker,...residualGrowthFormatTags,
      ...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>n!==R2_PRIVATE_REGIONAL_WORKSHOP_MARKER&&
        !windShiftOrderFormatTags.some(w=>w===n))];
    const markers=foreign.map(()=>'?').join(',');
    function ownsTerminalIdentity(raw:SqlConnection){
      const row=raw.all('SELECT * FROM main.'+R2_ORIGINAL_WIND_SHIFT_ORDER_PRIVATE_FILE_MARKER+' LIMIT 2',[]);
      const tags=raw.all('SELECT * FROM main.'+R2_PRIVATE_REGIONAL_WORKSHOP_MARKER+' LIMIT 2',[]);
      const h=row[0],v=tags[0];
      return row.length===1&&tags.length===1&&v?.singleton===1&&v.map_version===source.edition&&
        h?.slot===1&&h.state==='terminal'&&h.format===source.format&&h.edition===source.edition&&
        h.map_version===source.mapVersion&&h.installation===scope.installation&&h.owner_id===source.ownerId&&
        h.room_id===source.roomId&&h.world_save===source.worldSaveId&&h.save_epoch===source.saveEpoch&&
        h.appointment_version===source.appointmentVersion&&h.binding_digest===source.bindingDigest&&h.visit===source.visit&&
        h.device===physical.device&&h.inode===physical.inode&&windShiftOrderRef(h.boot)&&windShiftOrderFrame(h.frame)&&
        h.tick===h.frame&&typeof h.capsule==='string'&&h.capsule.length<=1024&&typeof h.checksum==='string'&&
        /^[a-f0-9]{64}$/.exec(h.checksum)?.[0]===h.checksum;
    }
    function terminal(raw:SqlConnection){
      return selectionCurrent()&&ownerCurrent()&&mainOnly(raw)&&
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
        raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+markers+
          ') OR tbl_name COLLATE NOCASE IN ('+markers+') LIMIT 1',[...foreign,...foreign])===undefined&&
        ownsTerminalIdentity(raw)&&readPreviousTerminal(raw,physical)&&samePath()&&ownerCurrent()&&selectionCurrent();
    }
    if(!samePath()||!clean()||!ownerCurrent()||!selectionCurrent()||(mode==='create'?first.size!==0n:first.size===0n))
      throw Error('Windpass exact local selected path is not clean');
    if(mode==='reopen'){
      const fd=openSync(file,'r');
      try{
        const f=fstatSync(fd,{bigint:true}),sig=Buffer.alloc(20);
        if(!f.isFile()||f.dev!==first.dev||f.ino!==first.ino||readSync(fd,sig,0,20,0)!==20||
          !sig.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))||sig[18]!==1||sig[19]!==1||
          !samePath()||!clean()||!selectionCurrent()||!ownerCurrent())throw Error('Windpass exact prior rollback database header required');
      }finally{closeSync(fd);}
      const reader=new engine.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
      try{
        const raw=selfOpenedNodeSqliteConnection(reader);
        if(!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
           raw.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok'||!terminal(raw))
          throw Error('Windpass prior durable terminal not verified read-only');
      }finally{reader.close();}
    }
    if(!samePath()||!clean()||!noteTouch())throw Error('Windpass original operator lost before writable acquisition');
    native=new engine.DatabaseSync(uri('rw'),{allowExtension:false});
    if(!selectionCurrent()||!ownerCurrent()||!samePath()||!clean())throw Error('Windpass physical writable acquisition held');
    const raw=selfOpenedNodeSqliteConnection(native,originalWindShiftOrderNativePhaseMode);
    const gate=originalWindShiftOrderNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
       Object.getPrototypeOf(native)!==auth.prototype)throw Error('Windpass actual SQLite adapter required');
    gate.ownPath=samePath;
    Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'||
      !(mode==='reopen'?terminal(raw):mainOnly(raw)&&raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])===undefined&&
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete')||!selectionCurrent())
      throw Error('Windpass selected new writer phase changed');
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    if(!selectionCurrent()||!ownerCurrent())throw Error('Windpass writer configuration held');
    const c=auth.constants,marker=R2_ORIGINAL_WIND_SHIFT_ORDER_PRIVATE_FILE_MARKER,
      regional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,journal=originalWindShiftOrderTables[0];
    type Phase='install'|'resume'|'admit'|'turn'|'capture';
    let phase:Phase|null=null,cas=false,used=false,transact=false;
    const readPragmas=new Set([...originalOwn711TerminalPragmas,'query_only','trusted_schema']);
    const installTables=new Set([
      'schema_migrations','users','rooms','user_sessions','room_players','room_chunks','ai_alchemy_recipes','ai_item_instances',
      'room_events','room_systems_state','room_chunk_roofs','room_world_state','room_runtime_state','player_equipment_state',
      'npcs',marker,regional,...originalWindShiftOrderTables,
    ]);
    const installWrites=new Set([
      'sqlite_master','sqlite_schema','sqlite_sequence','schema_migrations','users','rooms','room_players','room_events',
      'room_chunks','room_chunk_roofs','room_world_state','npcs',marker,regional,...originalWindShiftOrderTables,
    ]);
    const indexNames=new Set([
      'idx_rooms_status_access','idx_rooms_owner','idx_room_players_user','idx_room_chunks_updated','idx_ai_alchemy_recipes_craft_count',
      'idx_ai_item_instances_owner','idx_ai_item_instances_recipe','idx_user_sessions_user','idx_room_events_room_tick',
    ]);
    const profileColumns=new Set(['inventory_json','updated_at','level','exp','hp','pos_x','pos_y','pos_z','dir','held_item_id','talent_json']);
    const markerColumns=new Set(['state','boot','frame','tick','capsule','checksum']);
    auth.install.call(native,(action,a,b,db,origin)=>{
      const t=a?.toLowerCase()??'';
      if(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)
        return transact&&phase!==null&&gate.nativeControlSource?.()===true&&origin===null?c.SQLITE_OK:c.SQLITE_DENY;
      if(action===c.SQLITE_PRAGMA)
        return origin===null&&(b===null&&readPragmas.has(t)||originalOwn711MetadataPragmas.has(t))?c.SQLITE_OK:c.SQLITE_DENY;
      if(readCodes.has(action)&&!(action===ec.SQLITE_FUNCTION&&['load_extension','readfile','writefile'].includes(b?.toLowerCase()??'')))
        return c.SQLITE_OK;
      if(phase===null||db!=='main'||gate.held)return c.SQLITE_DENY;
      if(phase==='install'){
        if(action===ec.SQLITE_CREATE_TABLE&&origin===null&&(installTables.has(t)||t==='sqlite_sequence'))return c.SQLITE_OK;
        if(action===ec.SQLITE_CREATE_INDEX&&origin===null&&(indexNames.has(t)||
          t.startsWith('sqlite_autoindex_')&&b!==null&&installTables.has(b)))return c.SQLITE_OK;
        if(action===ec.SQLITE_CREATE_VIEW&&origin===null&&t==='v_public_rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_CREATE_TRIGGER&&origin===null&&t==='trg_rooms_status_change'&&b==='rooms')return c.SQLITE_OK;
        if((action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)&&installWrites.has(t)&&
            (origin===null||origin==='trg_rooms_status_change'&&t==='room_events'))return c.SQLITE_OK;
      }
      if(origin!==null)return c.SQLITE_DENY;
      if((phase==='capture'||phase==='resume')&&action===c.SQLITE_UPDATE&&t===marker&&b!==null&&markerColumns.has(b))
        return c.SQLITE_OK;
      if(phase==='capture'&&((action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)&&t==='room_world_state'||
        action===c.SQLITE_UPDATE&&t==='npcs'&&b==='state_json'))return c.SQLITE_OK;
      if((phase==='admit'||phase==='capture')&&(
        (action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)&&(t==='room_players'||t==='player_equipment_state')||
        action===c.SQLITE_UPDATE&&(t==='users'&&b!==null&&profileColumns.has(b)||t==='rooms'&&b==='world_tick')))return c.SQLITE_OK;
      if(phase==='turn'&&cas&&action===c.SQLITE_UPDATE&&t===journal&&b==='body')return c.SQLITE_OK;
      return c.SQLITE_DENY;
    });
    privateOriginalWindShiftOrderNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    const current=(active:boolean)=>{
      try{
        return ownerCurrent()&&native!==null&&acquired.get(pathKey)===lease&&inodeKey!==null&&acquired.get(inodeKey)===lease&&
          privateOriginalWindShiftOrderNativeRoots.has(raw)&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&gate.nativePhase(active)&&samePath()&&ownerCurrent();
      }catch{return false;}
    };
    if(!current(false)||!selectionCurrent())throw Error('Windpass actual selected/File identity held');
    const run=<T,>(next:Phase,work:()=>T):T=>{
      const needsControl=next==='install'||next==='resume';
      if(phase!==null||!current(false)||needsControl&&!selectionCurrent())throw Error('Windpass selected idle native root unavailable');
      phase=next;transact=true;
      try{
        return raw.transaction(()=>{
          if(!current(true)||needsControl&&!selectionCurrent()||next==='resume'&&!terminal(raw))
            throw Error('Windpass selected active native root unavailable');
          const result=work();
          if((typeof result==='object'&&result!==null||typeof result==='function')&&'then' in (result as object))
            throw Error('Windpass native root is synchronous');
          if(!current(true)||needsControl&&!selectionCurrent())throw Error('Windpass selected root changed before commit');
          return result;
        });
      }finally{phase=null;transact=false;cas=false;used=false;}
    };
    const casJournal=(prior:string,next:string)=>{
      if(phase!=='turn'||cas||used||!current(true)||!isOriginalWindShiftOrderAppend(scope,prior,next))return false;
      used=true;cas=true;
      try{return raw.run(ORIGINAL_WIND_SHIFT_ORDER_JOURNAL_CAS,[next,...originalWindShiftOrderJournalKey(scope),prior]).changes===1;}
      finally{cas=false;}
    };
    const close=()=>{
      if(native===null||phase!==null||!current(false)||!ownsTerminalIdentity(raw))return false;
      try{
        native.close();native=null;
        if(!samePath()||!clean()||!ownerCurrent()||acquired.get(pathKey)!==lease||!inodeKey||acquired.get(inodeKey)!==lease)
          return false;
        release();return true;
      }catch{gate.held=true;return false;}
    };
    return Object.freeze({raw,db,physical,current,run,casJournal,close});
  }catch(error){
    // Prior read-only rejection may release a never-touched lease. Any
    // potentially touched path/inode remains held even if opening threw.
    if(!touched)release();
    throw error;
  }
}

/** Only the explicitly selected private Dawn two-waterline file. The full
 * terminal row/catalog validator runs both before writable open and inside
 * the later lifecycle CAS; nothing here makes a room or a generic adapter. */
export async function openOriginalDawnTwoWaterlinesNativeRoot(input:DawnTwoWaterlinesDriverOpenInput,
    selection:DawnTwoWaterlinesDriverSelection) {
  const {consumeDawnTwoWaterlinesDriverSelection,DAWN_TWO_WATERLINES_POSTAL_FORMAT,DAWN_TWO_WATERLINES_BOOKMARK_FORMAT}=
    await import('./r2_original_dawn_two_waterlines_private_file.ts');
  if(!consumeDawnTwoWaterlinesDriverSelection(selection,input))throw Error('Private Dawn requires its own verified one-use file construction');
  const {path:file,mode,owner,installation,format,readSelectedTerminal,operator,west,creekOrchard}=input;
  const paired=format===DAWN_WEST_ROUNDTRIP_FORMAT,trio=format===DAWN_CREEK_ORCHARD_FORMAT;
  const bookmark=paired||trio||format===DAWN_TWO_WATERLINES_BOOKMARK_FORMAT,postal=bookmark||format===DAWN_TWO_WATERLINES_POSTAL_FORMAT;
  if(!postal&&format!=='two-waterlines-v1'||paired!==(west!==undefined)||trio!==(creekOrchard!==undefined)||
     operator!==undefined&&(!bookmark||paired||trio))
    throw Error('Private Dawn exact file format required');
  const operatorProof=operator===undefined?null:await import('../net/r2_dawn_bookmark_operator_selection.ts');
  const selecting=()=>(operator===undefined||operatorProof?.currentDawnBookmarkOperatorConstruction(operator)===true)&&
    (west===undefined||west.current())&&(creekOrchard===undefined||creekOrchard.current());
  let westTouched=false,coTouched=false;
  const noteOperatorTouch=()=>{
    if(west){if(!selecting())return false;westTouched=true;}
    if(creekOrchard){if(!selecting()||!creekOrchard.markTouched())return false;coTouched=true;}
    return operator===undefined||operatorProof?.noteDawnBookmarkOperatorNativeTouch(operator)===true;
  };
  const possiblyTouched=()=>westTouched||coTouched||operator!==undefined&&operatorProof?.didDawnBookmarkOperatorPossiblyTouch(operator)===true;
  if(!selecting())throw Error('Private Dawn actual operator control changed during native preflight');
  const westBasename=paired?(await import('../auth/r2_original_dawn_west_roundtrip_owner.ts')).ORIGINAL_DAWN_WEST_FILE_BASENAME:null;
  if(!selecting())throw Error('Private Dawn actual WEST control changed during physical naming proof');
  const selectedOwner=readOriginalDawnTwoWaterlinesOwner(owner);
  const uuid=(x:unknown):x is string=>typeof x==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;
  if (!selectedOwner||!uuid(installation)||typeof file!=='string'||process.platform==='win32'||
      typeof process.getuid!=='function'||!isAbsolute(file)||
      basename(file)!==(paired?westBasename:trio?ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME:DAWN_TWO_WATERLINES_FILE_BASENAME)||
      (mode!=='create'&&mode!=='reopen')) throw Error('Explicit current private Dawn owner and local native path required');
  const source=selectedOwner;
  const engine=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean;allowExtension?:boolean})=>NodeSqliteDb;
    constants?:Record<string,number>;
  }|undefined;
  const auth=originalOrdinaryNativeAuthorizer(),readCodes=originalOwn711TerminalReadCodes(),ec=engine?.constants;
  const extra=['SQLITE_CREATE_INDEX','SQLITE_CREATE_TABLE','SQLITE_CREATE_VIEW','SQLITE_FUNCTION'] as const;
  if (!engine||!auth||!readCodes||!ec||!extra.every(key=>Number.isInteger(ec[key]))) throw Error('Private Dawn native authorizer available only on supported Node SQLite');
  const opened=new engine.DatabaseSync(':memory:',{open:false,allowExtension:false});
  if (!Object.getOwnPropertyDescriptor(opened,'isTransaction')?.get) throw Error('Private Dawn requires actual Node SQLite native phase');
  const parent=realpathSync(dirname(file)),uid=BigInt(process.getuid());
  if (join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('Private Dawn requires canonical local path');
  const dir=lstatSync(parent,{bigint:true});
  const sameParent=()=>{
    const d=lstatSync(parent,{bigint:true});
    return d.isDirectory()&&d.ino!==0n&&d.ino===dir.ino&&d.dev===dir.dev&&d.uid===uid&&(d.mode&0o077n)===0n;
  };
  const ownerCurrent=()=>readOriginalDawnTwoWaterlinesOwner(owner)===source;
  const clean=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  if (!sameParent()||!ownerCurrent()||!clean()||!selecting()) throw Error('Private Dawn physical save parent is not currently verified');
  let native:NodeSqliteDb|null=null;
  // On an uncertain operator acquisition this lexical lease retains the
  // native handle, if one exists. No reconnect may claim its physical key.
  const lease=Object.freeze({retainedNative:()=>native});
  const keyFor=(device:bigint,inode:bigint)=>JSON.stringify([String(device),String(inode)]);
  let createdKey:string|null=null;
  if(mode==='create'){
    if(operator===undefined&&!paired&&!trio)closeSync(openSync(file,'wx',0o600));
    else{
      if(!sameParent()||!ownerCurrent()||!clean()||!noteOperatorTouch())
        throw Error('Private Dawn actual operator lost before exclusive file creation');
      const fd=openSync(file,'wx',0o600);
      try{
        const created=fstatSync(fd,{bigint:true});
        if(!created.isFile()||created.ino===0n)throw Error('Private Dawn exclusive created physical inode not proved');
        createdKey=keyFor(created.dev,created.ino);
        if(privateOriginalDawnTwoWaterlinesOpenFiles.has(createdKey))throw Error('Private Dawn physical lease already claimed');
        privateOriginalDawnTwoWaterlinesOpenFiles.set(createdKey,lease);
      }finally{closeSync(fd);}
    }
  }
  const first=lstatSync(file,{bigint:true});
  const key=keyFor(first.dev,first.ino);
  if(createdKey!==null&&(createdKey!==key||privateOriginalDawnTwoWaterlinesOpenFiles.get(key)!==lease))
    throw Error('Private Dawn created physical selection changed');
  const physical=Object.freeze({device:String(first.dev),inode:String(first.ino)});
  const samePath=()=>{
    try {
      const f=lstatSync(file,{bigint:true});
      return sameParent()&&f.isFile()&&f.ino!==0n&&f.ino===first.ino&&f.dev===first.dev&&f.nlink===1n&&
        f.uid===uid&&(f.mode&0o077n)===0n&&realpathSync(file)===file;
    } catch { return false; }
  };
  if (!selecting()||!samePath()||!clean()||(mode==='create'?first.size!==0n:first.size===0n))
    throw Error('Private Dawn physical file is not distinct and clean');
  const uri=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  const marker=paired?R2_ORIGINAL_DAWN_WEST_FILE_MARKER:trio?R2_ORIGINAL_DAWN_CREEK_ORCHARD_FILE_MARKER:bookmark?R2_ORIGINAL_DAWN_BOOKMARK_FILE_MARKER:
    postal?R2_ORIGINAL_DAWN_POSTAL_FILE_MARKER:R2_ORIGINAL_DAWN_TWO_WATERLINES_PRIVATE_FILE_MARKER;
  const regional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
  const journal=DAWN_TWO_WATERLINE_JOURNAL_TABLE;
  const incumbent=R2_ORIGINAL_DAWN_TWO_WATERLINES_INCUMBENT_MARKER;
  const mainOnly=(raw:SqlConnection)=>{
    const rows=raw.all('PRAGMA database_list',[]);
    return samePath()&&rows.filter(v=>v.seq===0&&v.name==='main'&&v.file===file).length===1&&
      rows.every(v=>v.seq===0&&v.name==='main'&&v.file===file||v.seq===1&&v.name==='temp'&&v.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  };
  function terminal(raw:SqlConnection) {
    if (!selecting()||!ownerCurrent()||!mainOnly(raw)||originalOrdinaryPlayTagSeen(raw)||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete') return false;
    const foreign=[V1_SWORD_SAVE_MARKER,originalOwn711FileMarker,...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>
      n!==marker&&n!==regional&&n!==journal&&n!==incumbent&&
      (!postal||n!==DAWN_POSTAL_TABLE&&n!==DAWN_POSTAL_STATION_TABLE)&&
      (!bookmark||n!==DAWN_BOOKMARK_TABLE)&&(!paired||n!==DAWN_WEST_ROUNDTRIP_TABLE)&&
      (!trio||n!==DAWN_CREEK_ORCHARD_CROSSING_TABLE&&n!==CREEK_ORCHARD_CHAPTER_TABLE))];
    const slots=foreign.map(()=>'?').join(',');
    if (raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+slots+
      ') OR tbl_name COLLATE NOCASE IN ('+slots+') LIMIT 1',[...foreign,...foreign])!==undefined) return false;
    const tags=raw.all('SELECT * FROM main.'+regional+' LIMIT 2',[]),headers=raw.all('SELECT * FROM main.'+marker+' LIMIT 2',[]);
    const h=headers[0];
    if (tags.length!==1||tags[0]?.singleton!==1||tags[0].map_version!==source.edition||
        headers.length!==1||!h||h.slot!==1||h.state!=='terminal'||h.edition!==source.edition||
        h.installation!==installation||h.owner_id!==source.ownerId||h.room_id!==source.roomId||
        h.world_save!==source.worldSaveId||h.save_epoch!==source.saveEpoch||h.binding_digest!==source.bindingDigest||
        h.visit!==0||h.map_version!==source.mapVersion||h.device!==physical.device||h.inode!==physical.inode||
        !uuid(h.boot)||typeof h.frame!=='number'||!Number.isSafeInteger(h.frame)||h.frame<0||h.frame>0xffffffff||
        h.tick!==h.frame||typeof h.capsule!=='string'||Buffer.byteLength(h.capsule,'utf8')>1048576||
        Buffer.from(h.capsule,'utf8').toString('utf8')!==h.capsule) return false;
    const hash=createHash('sha256').update(JSON.stringify([
      h.edition,h.installation,h.owner_id,h.room_id,h.world_save,h.save_epoch,h.binding_digest,h.map_version,h.visit,
      h.device,h.inode,h.boot,h.frame,h.tick,h.capsule,...(postal?[format]:[]),
    ])).digest('hex');
    return h.checksum===hash&&readSelectedTerminal(raw,physical)===true&&ownerCurrent()&&mainOnly(raw)&&selecting();
  }
  if (mode==='reopen') {
    if(!selecting()||!samePath()||!ownerCurrent())throw Error('Private Dawn operator cold header request is stale');
    const fd=openSync(file,'r');
    try {
      const nativeFile=fstatSync(fd,{bigint:true}),header=Buffer.alloc(20);
      if (!nativeFile.isFile()||nativeFile.dev!==first.dev||nativeFile.ino!==first.ino||
          readSync(fd,header,0,20,0)!==20||!header.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))||
          header[18]!==1||header[19]!==1||!clean()||!samePath()) throw Error('Private Dawn requires a verified rollback SQLite header');
    } finally { closeSync(fd); }
    if(!selecting()||!samePath()||!ownerCurrent())throw Error('Private Dawn operator cold proof request is stale');
    const reader=new engine.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
    try {
      const raw=selfOpenedNodeSqliteConnection(reader);
      if (readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
          raw.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok'||!terminal(raw))
        throw Error('Private Dawn durable terminal is not verified');
    } finally { reader.close(); }
  }
  if (!samePath()||!clean()||!ownerCurrent()||!selecting()) throw Error('Private Dawn ownership changed during native preflight');
  if(createdKey===null){
    if(privateOriginalDawnTwoWaterlinesOpenFiles.has(key))throw Error('Private Dawn file is already claimed');
    privateOriginalDawnTwoWaterlinesOpenFiles.set(key,lease);
  }
  type DawnNativeUse='install'|'turn'|'capture'|'resume'|'admit'|'west-cross'|'co-cross'|'co-chapter';
  let phase:DawnNativeUse|null=null,journalCas:string|null=null,turnCasUsed=false,transact=false,jTerrain=false;
  const close=()=>{
    if (native===null||privateOriginalDawnTwoWaterlinesOpenFiles.get(key)!==lease||phase!==null)
      throw Error('Private Dawn physical close has no exact idle lease');
    native.close();
    native=null;
    privateOriginalDawnTwoWaterlinesOpenFiles.delete(key);
  };
  try {
    if(!samePath()||!clean()||!ownerCurrent()||!noteOperatorTouch())
      throw Error('Private Dawn actual operator lost before writable open');
    native=new engine.DatabaseSync(uri('rw'),{allowExtension:false});
    if(!selecting()||!samePath()||!ownerCurrent())throw Error('Private Dawn writable acquisition not positively confirmed');
    const raw=selfOpenedNodeSqliteConnection(native,originalDawnTwoWaterlinesNativePhaseMode);
    const gate=originalDawnTwoWaterlinesNativePhaseControls.get(raw);
    if (!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
        Object.getPrototypeOf(native)!==auth.prototype) throw Error('Private Dawn actual self-opened adapter unavailable');
    gate.ownPath=samePath;
    Object.freeze(raw);
    if (!selecting()||raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'||
        !(mode==='reopen'?terminal(raw):mainOnly(raw)&&
          raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])===undefined&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete')) throw Error('Private Dawn file changed before writable gate');
    if(!selecting())throw Error('Private Dawn actual operator lost before configuring native writer');
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    if(!selecting())throw Error('Private Dawn native writer configuration unconfirmed for this operator');
    const c=auth.constants;
    const readPragmas=new Set([...originalOwn711TerminalPragmas,'query_only','trusted_schema']);
    const installTables=new Set([
      'schema_migrations','users','rooms','user_sessions','room_players','room_chunks','ai_alchemy_recipes',
      'ai_item_instances','room_events','room_systems_state','room_chunk_roofs','room_world_state',
      'room_runtime_state','player_equipment_state','npcs',marker,regional,journal,incumbent,
    ]);
    const extendedInstallTables=new Set<string>([
      ...(postal?[DAWN_POSTAL_TABLE,DAWN_POSTAL_STATION_TABLE]:[]),...(bookmark?[DAWN_BOOKMARK_TABLE]:[]),
      ...(paired?[DAWN_WEST_ROUNDTRIP_TABLE]:[]),...(trio?[DAWN_CREEK_ORCHARD_CROSSING_TABLE,CREEK_ORCHARD_CHAPTER_TABLE]:[]),
    ]);
    const installWrites=new Set([
      'sqlite_master','sqlite_schema','sqlite_sequence','schema_migrations','users','rooms','room_players','room_events',
      'room_chunks','room_chunk_roofs','room_world_state','npcs',marker,regional,journal,incumbent,
    ]);
    const captureTables=new Set([
      'room_players','room_chunks','room_chunk_roofs','room_world_state','room_runtime_state','player_equipment_state',
    ]);
    const profileColumns=new Set(['inventory_json','updated_at','level','exp','hp','pos_x','pos_y','pos_z','dir','held_item_id','talent_json']);
    const markerColumns=new Set(['state','boot','frame','tick','capsule','checksum']);
    const indexNames=new Set([
      'idx_rooms_status_access','idx_rooms_owner','idx_room_players_user','idx_room_chunks_updated','idx_ai_alchemy_recipes_craft_count',
      'idx_ai_item_instances_owner','idx_ai_item_instances_recipe','idx_user_sessions_user','idx_room_events_room_tick',
    ]);
    auth.install.call(native,(action,a,b,db,origin)=>{
      // Actual SQLite parse-tree action, on the same lexical connection. No
      // reentrant SQL. Generic raw statements have no transaction permission.
      const table=a?.toLowerCase()??'';
      if (action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)
        return transact&&phase!==null&&gate.nativeControlSource?.()===true&&origin===null?c.SQLITE_OK:c.SQLITE_DENY;
      if (action===c.SQLITE_PRAGMA) {
        const pragma=table;
        return origin===null&&(b===null&&readPragmas.has(pragma)||originalOwn711MetadataPragmas.has(pragma))?c.SQLITE_OK:c.SQLITE_DENY;
      }
      if (readCodes.has(action)&&!(action===ec.SQLITE_FUNCTION&&['load_extension','writefile'].includes(b?.toLowerCase()??'')))
        return c.SQLITE_OK;
      if (phase===null||db!=='main'||gate.held) return c.SQLITE_DENY;
      if (phase==='install') {
        if (action===ec.SQLITE_CREATE_TABLE&&origin===null&&(installTables.has(table)||extendedInstallTables.has(table)||table==='sqlite_sequence')) return c.SQLITE_OK;
        if (action===ec.SQLITE_CREATE_INDEX&&origin===null&&(indexNames.has(table)||
            table.startsWith('sqlite_autoindex_')&&b!==null&&installTables.has(b))) return c.SQLITE_OK;
        if (action===ec.SQLITE_CREATE_VIEW&&origin===null&&table==='v_public_rooms') return c.SQLITE_OK;
        if (action===c.SQLITE_CREATE_TRIGGER&&origin===null&&table==='trg_rooms_status_change'&&b==='rooms') return c.SQLITE_OK;
        if (action===c.SQLITE_INSERT&&origin===null&&extendedInstallTables.has(table)) return c.SQLITE_OK;
        if ((action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)&&installWrites.has(table)&&
            (origin===null||origin==='trg_rooms_status_change'&&table==='room_events')) return c.SQLITE_OK;
      }
      if (origin!==null) return c.SQLITE_DENY;
      if ((phase==='capture'||phase==='resume')&&action===c.SQLITE_UPDATE&&table===marker&&b!==null&&markerColumns.has(b))
        return c.SQLITE_OK;
      if (phase==='capture'&&(captureTables.has(table)&&(action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)||
          table==='npcs'&&action===c.SQLITE_UPDATE&&b==='state_json')) return c.SQLITE_OK;
      if ((phase==='capture'||phase==='admit')&&action===c.SQLITE_UPDATE&&
          (table==='users'&&b!==null&&profileColumns.has(b)||table==='rooms'&&b==='world_tick')) return c.SQLITE_OK;
      if (phase==='admit'&&(table==='room_players'||table==='player_equipment_state')&&
          (action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)) return c.SQLITE_OK;
      if ((paired&&phase==='west-cross'||trio&&phase==='co-cross')&&(
          (table==='room_players'||table==='player_equipment_state')&&(action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)||
          action===c.SQLITE_UPDATE&&(table==='users'&&b!==null&&profileColumns.has(b)||table==='rooms'&&b==='world_tick')))
        return c.SQLITE_OK;
      // The @5 chapter scope must stage the actual native gate pages and FLV
      // in the same transaction as its only chapter CAS. No profile/inventory,
      // role, topology, event, or unrelated table write is granted here.
      if(trio&&phase==='co-chapter'&&jTerrain&&
         (table==='room_chunks'||table==='room_chunk_roofs'||table==='room_world_state')&&
         (action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE))return c.SQLITE_OK;
      if ((phase==='turn'||paired&&phase==='west-cross'&&journalCas===DAWN_WEST_ROUNDTRIP_TABLE||
           trio&&phase==='co-cross'&&journalCas===DAWN_CREEK_ORCHARD_CROSSING_TABLE||
           trio&&phase==='co-chapter'&&journalCas===CREEK_ORCHARD_CHAPTER_TABLE)&&journalCas!==null&&
          action===c.SQLITE_UPDATE&&table===journalCas&&b==='body') return c.SQLITE_OK;
      return c.SQLITE_DENY;
    });
    const current=(active:boolean)=>{
      try {
        return ownerCurrent()&&native!==null&&privateOriginalDawnTwoWaterlinesOpenFiles.get(key)===lease&&
          privateOriginalDawnTwoWaterlinesNativeRoots.has(raw)&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&
          raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          gate.nativePhase(active)&&samePath()&&ownerCurrent();
      } catch { return false; }
    };
    privateOriginalDawnTwoWaterlinesNativeRoots.add(raw);
    if(paired)privateOriginalDawnWestRoundtripNativeRoots.add(raw);
    if(trio)privateOriginalDawnCreekOrchardNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    if (!current(false)||!selecting()) throw Error('Private Dawn selected owner/file/native identity cannot be re-observed');
    const run=<T,>(next:DawnNativeUse,work:()=>T):T=>{
      const construction=next==='install'||next==='resume';
      const allowed=()=>!construction||selecting();
      if (phase!==null||next==='west-cross'&&!paired||(next==='co-cross'||next==='co-chapter')&&!trio||!current(false)||!allowed()) throw Error('Private Dawn has no idle selected SQL root');
      phase=next;transact=true;
      try {
        return raw.transaction(()=>{
          if (!current(true)||!allowed()||next==='resume'&&!terminal(raw)) throw Error('Private Dawn active file/terminal check failed');
          const result=work();
          if ((typeof result==='object'&&result!==null||typeof result==='function')&&'then' in (result as object))
            throw Error('Private Dawn refuses async work inside an active root');
          if (!current(true)||!allowed()) throw Error('Private Dawn selected root changed before commit');
          return result;
        });
      } finally { journalCas=null;turnCasUsed=false;jTerrain=false;transact=false;phase=null; }
    };
    const casBody=(table:typeof journal|typeof DAWN_POSTAL_TABLE|typeof DAWN_BOOKMARK_TABLE,expect:string,next:string):boolean=>{
      if (phase!=='turn'||journalCas!==null||turnCasUsed||!current(true)||expect===next) return false;
      turnCasUsed=true;journalCas=table;
      try {
        return raw.run('UPDATE main.'+table+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=?'+
          ' AND installation=? AND visit=0 AND body=?',[next,source.worldSaveId,source.saveEpoch,source.ownerId,installation,expect]).changes===1;
      } finally { journalCas=null; }
    };
    const casJournal=(expect:string,next:string,actualAction:DawnTwoWaterlineAction):boolean=>
      hasDawnTwoWaterlineExactJournalCas(expect,next,actualAction)&&casBody(journal,expect,next);
    const casPostal=(expect:string,next:string,actualAction:DawnPostalAction):boolean=>
      postal&&hasDawnPostalExactJournalCas(expect,next,actualAction)&&casBody(DAWN_POSTAL_TABLE,expect,next);
    const casBookmark=(expect:string,next:string,actualAction:DawnBookmarkAction):boolean=>
      bookmark&&hasDawnBookmarkExactJournalCas(expect,next,actualAction)&&casBody(DAWN_BOOKMARK_TABLE,expect,next);
    const casWestRoundtrip=(expect:string,next:string,action:DawnWestRoundtripAction):boolean=>{
      if(!paired||!west||phase!=='west-cross'||journalCas!==null||turnCasUsed||!current(true)||expect===next||
         !hasDawnWestRoundtripExactJournalCas(expect,next,action))return false;
      turnCasUsed=true;journalCas=DAWN_WEST_ROUNDTRIP_TABLE;
      try{
        return raw.run('UPDATE main.'+DAWN_WEST_ROUNDTRIP_TABLE+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=?'+
          ' AND installation=? AND dawn_room=? AND creek_room=? AND body=?',
          [next,source.worldSaveId,source.saveEpoch,source.ownerId,installation,source.roomId,west.creekRoomId,expect]).changes===1;
      }finally{journalCas=null;}
    };
    const casCreekOrchardCross=(expect:string,next:string,action:DawnCreekOrchardCrossingAction):boolean=>{
      if(!trio||!creekOrchard||phase!=='co-cross'||journalCas!==null||turnCasUsed||!current(true)||expect===next||
         !hasDawnCreekOrchardExactCrossingJournalCas(expect,next,action))return false;
      turnCasUsed=true;journalCas=DAWN_CREEK_ORCHARD_CROSSING_TABLE;
      try{
        return raw.run('UPDATE main.'+DAWN_CREEK_ORCHARD_CROSSING_TABLE+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=?'+
          ' AND owner_id=? AND installation=? AND dawn_room=? AND creek_room=? AND orchard_room=? AND body=?',
          [next,source.worldSaveId,source.saveEpoch,source.ownerId,installation,source.roomId,
           creekOrchard.creekRoomId,creekOrchard.orchardRoomId,expect]).changes===1;
      }finally{journalCas=null;}
    };
    const casCreekOrchardChapter=(expect:string,next:string,command:CreekOrchardChapterCommand,evidence:CreekOrchardChapterEvidence):boolean=>{
      if(!trio||!creekOrchard||phase!=='co-chapter'||journalCas!==null||jTerrain||turnCasUsed||!current(true)||expect===next||
         !hasDawnCreekOrchardExactChapterJournalCas({worldSaveId:source.worldSaveId,saveEpoch:source.saveEpoch,
           ownerId:source.ownerId,installation,creekRoomId:creekOrchard.creekRoomId},expect,next,command,evidence))return false;
      turnCasUsed=true;journalCas=CREEK_ORCHARD_CHAPTER_TABLE;
      try{
        return raw.run('UPDATE main.'+CREEK_ORCHARD_CHAPTER_TABLE+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=?'+
          ' AND owner_id=? AND installation=? AND creek_room=? AND body=?',
          [next,source.worldSaveId,source.saveEpoch,source.ownerId,installation,creekOrchard.creekRoomId,expect]).changes===1;
      }finally{journalCas=null;}
    };
    const withCreekOrchardTerrainStage=<T,>(work:()=>T):T=>{
      if(!trio||phase!=='co-chapter'||journalCas!==null||jTerrain||turnCasUsed||!current(true))
        throw Error('Private @5 actual Creek native terrain stage unavailable');
      jTerrain=true;
      try{return work();}finally{jTerrain=false;}
    };
    return Object.freeze({raw,db,physical,current,run,casJournal,casPostal,casBookmark,casWestRoundtrip,
      casCreekOrchardCross,casCreekOrchardChapter,withCreekOrchardTerrainStage,close});
  } catch (e) {
    if(!possiblyTouched()){
      if (native===null) { if (privateOriginalDawnTwoWaterlinesOpenFiles.get(key)===lease) privateOriginalDawnTwoWaterlinesOpenFiles.delete(key); }
      else try { close(); } catch { /* Native uncertainty keeps the physical lease. */ }
    }
    // An unconfirmed operator acquisition never releases this actual lease
    // or reports that the database was never touched.
    throw e;
  }
}

/** Exact one-use selected original Sugar local file. No room, user, or
 * transport is constructed here. The selected File alone retains this port. */
export async function openOriginalSugarOwnLocalNativeRoot(input:SugarOwnLocalDriverInput,ticket:SugarOwnLocalDriverTicket){
  const {consumeSugarOwnLocalDriverTicket}=await import('./r2_original_sugar_own_local_private_file.ts');
  if(!consumeSugarOwnLocalDriverTicket(ticket,input))throw Error('Private Sugar requires its own current one-use physical selection');
  const {path:file,mode,owner,installation}=input;
  const source=readOriginalSugarOwnLocalOwner(owner);
  const owned=()=>source!==null&&readOriginalSugarOwnLocalOwner(owner)===source;
  if(!source||!sugarUuid(installation)||process.platform==='win32'||typeof process.getuid!=='function'||
    !isAbsolute(file)||basename(file)!==SUGAR_OWN_LOCAL_FILE_BASENAME||mode!=='create'&&mode!=='reopen')
    throw Error('Private Sugar needs its own canonical native path and entitled owner');
  const engine=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean;allowExtension?:boolean})=>NodeSqliteDb;
    constants?:Record<string,number>;
  }|undefined;
  const auth=originalOrdinaryNativeAuthorizer(),readCodes=originalOwn711TerminalReadCodes(),ec=engine?.constants;
  if(!engine||!auth||!ec||!readCodes||!['SQLITE_CREATE_TABLE','SQLITE_CREATE_INDEX','SQLITE_CREATE_VIEW','SQLITE_FUNCTION'].every(k=>Number.isInteger(ec[k])))
    throw Error('Private Sugar exact native authorizer unavailable');
  const probe=new engine.DatabaseSync(':memory:',{open:false,allowExtension:false});
  if(!Object.getOwnPropertyDescriptor(probe,'isTransaction')?.get)throw Error('Private Sugar native phase unavailable');
  const parent=realpathSync(dirname(file)),uid=BigInt(process.getuid()),base=lstatSync(parent,{bigint:true});
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')throw Error('Private Sugar path is not canonical local');
  const sameParent=()=>{
    try{
      const x=lstatSync(parent,{bigint:true});
      return x.isDirectory()&&x.ino!==0n&&x.ino===base.ino&&x.dev===base.dev&&x.uid===uid&&(x.mode&0o077n)===0n;
    }catch{return false;}
  };
  const clean=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  if(!sameParent()||!clean()||!owned()||!input.current())throw Error('Private Sugar parent or operator not verified');
  let native:NodeSqliteDb|null=null,created:string|null=null;
  const lease=Object.freeze({native:()=>native});
  const keyFor=(device:bigint,inode:bigint)=>JSON.stringify([String(device),String(inode)]);
  if(mode==='create'){
    if(!input.current()||!owned()||!sameParent()||!clean()||!input.markTouched())throw Error('Private Sugar create lost its operator');
    const fd=openSync(file,'wx',0o600);
    try{
      const f=fstatSync(fd,{bigint:true});
      if(!f.isFile()||f.ino===0n||f.uid!==uid||f.nlink!==1n||(f.mode&0o077n)!==0n)throw Error('Private Sugar created inode not observed');
      created=keyFor(f.dev,f.ino);
      if(privateOriginalSugarOwnLocalOpenFiles.has(created))throw Error('Private Sugar created inode already claimed');
      privateOriginalSugarOwnLocalOpenFiles.set(created,lease);
    }finally{closeSync(fd);}
  }
  const f=lstatSync(file,{bigint:true}),key=keyFor(f.dev,f.ino);
  const physical=Object.freeze({device:String(f.dev),inode:String(f.ino)});
  const samePath=()=>{
    try{
      const o=lstatSync(file,{bigint:true});
      return sameParent()&&o.isFile()&&o.ino!==0n&&o.ino===f.ino&&o.dev===f.dev&&o.uid===uid&&o.nlink===1n&&
        (o.mode&0o077n)===0n&&realpathSync(file)===file;
    }catch{return false;}
  };
  if(!input.current()||!owned()||!samePath()||!clean()||(mode==='create'?f.size!==0n||created!==key:f.size===0n)||
    created!==null&&privateOriginalSugarOwnLocalOpenFiles.get(key)!==lease)throw Error('Private Sugar physical file changed');
  const uri=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  const mainOnly=(raw:SqlConnection)=>{
    const rows=raw.all('PRAGMA database_list',[]);
    return samePath()&&rows.filter(x=>x.seq===0&&x.name==='main'&&x.file===file).length===1&&
      rows.every(x=>x.seq===0&&x.name==='main'&&x.file===file||x.seq===1&&x.name==='temp'&&x.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  };
  const marker=R2_ORIGINAL_SUGAR_OWN_LOCAL_FILE_MARKER,regional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,
    j=SUGAR_OWN_LOCAL_JOURNAL_TABLE,slots=SUGAR_OWN_LOCAL_SLOTS_TABLE,oven=SUGAR_OWN_LOCAL_OVEN_TABLE,npc=SUGAR_OWN_LOCAL_RESIDENTS_TABLE;
  const forbidden=[originalOrdinaryPlayMarker,originalOwn711FileMarker,V1_SWORD_SAVE_MARKER,...residualGrowthFormatTags,
    ...R2_PRIVATE_REGIONAL_MARKERS.filter(x=>x!==regional&&!sugarOwnLocalFormatTags.some(k=>k===x))];
  const ps=forbidden.map(()=>'?').join(',');
  function terminal(raw:SqlConnection,prior:boolean){
    if(!owned()||!mainOnly(raw)||raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'||
      raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+ps+') OR tbl_name COLLATE NOCASE IN ('+ps+') LIMIT 1',
        [...forbidden,...forbidden])!==undefined)return false;
    const tag=raw.all('SELECT singleton,map_version FROM main.'+regional+' LIMIT 2',[]);
    const a=raw.all('SELECT slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,device,inode,state FROM main.'+marker+' LIMIT 2',[]);
    const h=a[0];
    return tag.length===1&&tag[0]?.singleton===1&&tag[0]?.map_version===source!.edition&&a.length===1&&h?.slot===1&&
      h.edition===source!.edition&&h.installation===installation&&h.owner_id===source!.ownerId&&h.room_id===source!.roomId&&
      h.world_save===source!.worldSaveId&&h.save_epoch===source!.saveEpoch&&h.binding_digest===source!.bindingDigest&&
      h.device===physical.device&&h.inode===physical.inode&&h.state==='terminal'&&
      (prior?input.current()&&input.readSelectedTerminal(raw,physical)&&input.current():input.readCapturedTerminal(raw,physical))&&owned()&&mainOnly(raw);
  }
  if(mode==='reopen'){
    if(privateOriginalSugarOwnLocalOpenFiles.has(key)||!input.current()||!owned()||!samePath())throw Error('Private Sugar cold owner unavailable');
    const fd=openSync(file,'r');
    try{
      const v=fstatSync(fd,{bigint:true}),header=Buffer.alloc(20);
      if(!v.isFile()||v.ino!==f.ino||v.dev!==f.dev||readSync(fd,header,0,20,0)!==20||
        !header.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))||header[18]!==1||header[19]!==1||!clean()||!samePath())
        throw Error('Private Sugar cold SQLite header does not prove rollback format');
    }finally{closeSync(fd);}
    if(!input.current()||!owned()||!samePath()||!clean())throw Error('Private Sugar cold proof became stale');
    const reader=new engine.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
    try{
      const ro=selfOpenedNodeSqliteConnection(reader);
      if(readOriginalNodeSqliteNativeTransactionActive(ro)!==false||
        ro.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok'||!terminal(ro,true))throw Error('Private Sugar cold file is unconfirmed');
    }finally{reader.close();}
    if(privateOriginalSugarOwnLocalOpenFiles.has(key))throw Error('Private Sugar physical lease already used');
    privateOriginalSugarOwnLocalOpenFiles.set(key,lease);
  }
  // No error after a possibly touched real lease may reopen it. Its logical
  // File/transport must hold; only an exact confirmed terminal can release.
  if(!input.current()||!owned()||!samePath()||!clean()||!input.markTouched())throw Error('Private Sugar writer lost its selected file');
  const actual=new engine.DatabaseSync(uri('rw'),{allowExtension:false});
  native=actual;
  const raw=selfOpenedNodeSqliteConnection(actual,originalSugarOwnLocalNativePhaseMode),gate=originalSugarOwnLocalNativePhaseControls.get(raw);
  if(!gate||!input.current()||!owned()||!samePath()||!hasOriginalNodeSqliteAdapter(raw)||
    Object.getPrototypeOf(actual)!==auth.prototype||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)
    throw Error('Private Sugar self-opened writer did not prove native idle');
  gate.ownPath=samePath;Object.freeze(raw);
  if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'||
    !(mode==='reopen'?terminal(raw,true):mainOnly(raw)&&raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])===undefined&&
      raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'))throw Error('Private Sugar writable open did not preserve its selected source');
  raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
  type Use='install'|'resume'|'admit'|'capture'|'chapter'|'native-exposure';
  type Stage='crop'|'bag'|'slot'|'oven';
  let phase:Use|null=null,stage:Stage|null=null,journal=false,casUsed=false,transact=false,mayClose=false;
  const c=auth.constants;
  const readPragmas=new Set([...originalOwn711TerminalPragmas,'query_only','trusted_schema']);
  const tables=new Set(['schema_migrations','users','rooms','user_sessions','room_players','room_chunks','ai_alchemy_recipes','ai_item_instances',
    'room_events','room_systems_state','room_chunk_roofs','room_world_state','room_runtime_state','player_equipment_state',
    marker,regional,j,slots,oven,npc]);
  const installWrites=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','schema_migrations','users','rooms','room_events',
    'room_chunks','room_chunk_roofs','room_world_state',marker,regional,j,slots,oven,npc]);
  const indexes=new Set(['idx_rooms_status_access','idx_rooms_owner','idx_room_players_user','idx_room_chunks_updated','idx_ai_alchemy_recipes_craft_count',
    'idx_ai_item_instances_owner','idx_ai_item_instances_recipe','idx_user_sessions_user','idx_room_events_room_tick']);
  const userColumns=new Set(['inventory_json','updated_at','level','exp','hp','max_hp','pos_x','pos_y','pos_z','dir','state_flag',
    'weapon_id','ai_weapon_recipe_hash','held_item_id','carrying_entity_id','talent_json','home_room_id']);
  const metaColumns=new Set(['state','boot','frame','capsule','checksum']);
  auth.install.call(actual,(action,a,b,db,origin)=>{
    const table=a?.toLowerCase()??'',col=b?.toLowerCase()??'';
    if(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)
      return transact&&phase!==null&&gate.nativeControlSource?.()===true&&origin===null?c.SQLITE_OK:c.SQLITE_DENY;
    if(action===c.SQLITE_PRAGMA)return origin===null&&(b===null&&readPragmas.has(table)||
      originalOwn711MetadataPragmas.has(table))?c.SQLITE_OK:c.SQLITE_DENY;
    if(readCodes.has(action)&&!(action===ec.SQLITE_FUNCTION&&['load_extension','writefile','readfile'].includes(col)))return c.SQLITE_OK;
    if(phase===null||db!=='main'||gate.held)return c.SQLITE_DENY;
    if(phase==='install'){
      if(action===ec.SQLITE_CREATE_TABLE&&origin===null&&(tables.has(table)||table==='sqlite_sequence'))return c.SQLITE_OK;
      if(action===ec.SQLITE_CREATE_INDEX&&origin===null&&(indexes.has(table)||
          table.startsWith('sqlite_autoindex_')&&b!==null&&tables.has(b)))return c.SQLITE_OK;
      if(action===ec.SQLITE_CREATE_VIEW&&origin===null&&table==='v_public_rooms')return c.SQLITE_OK;
      if(action===c.SQLITE_CREATE_TRIGGER&&origin===null&&table==='trg_rooms_status_change'&&b==='rooms')return c.SQLITE_OK;
      if((action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)&&installWrites.has(table)&&
        (origin===null||origin==='trg_rooms_status_change'&&table==='room_events'))return c.SQLITE_OK;
    }
    if(origin!==null)return c.SQLITE_DENY;
    if((phase==='resume'||phase==='capture')&&action===c.SQLITE_UPDATE&&table===marker&&metaColumns.has(col))return c.SQLITE_OK;
    if((phase==='admit'||phase==='resume'||phase==='capture')&&
      (action===c.SQLITE_UPDATE&&table==='users'&&userColumns.has(col)||
       action===c.SQLITE_UPDATE&&table==='rooms'&&col==='world_tick'||
       (action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)&&(table==='room_players'||table==='player_equipment_state')))return c.SQLITE_OK;
    if(phase==='capture'&&action===c.SQLITE_UPDATE&&(table===npc&&col==='body'||
      table==='room_world_state'&&['seed','size_cells','biome','frame','fluid_blob','updated_at'].includes(col)))return c.SQLITE_OK;
    if((phase==='chapter'||phase==='native-exposure')&&journal&&action===c.SQLITE_UPDATE&&table===j&&col==='body')return c.SQLITE_OK;
    if(phase==='chapter'&&action===c.SQLITE_UPDATE&&(
      stage==='crop'&&table==='room_chunks'&&['tiles_blob','version','updated_at'].includes(col)||
      stage==='bag'&&table==='users'&&['inventory_json','updated_at'].includes(col)||
      stage==='slot'&&table===slots&&['revision','lot_ref','item_id','quantity'].includes(col)||
      stage==='oven'&&table===oven&&['state','lot_ref'].includes(col)))return c.SQLITE_OK;
    return c.SQLITE_DENY;
  });
  privateOriginalSugarOwnLocalNativeRoots.add(raw);
  const db=new SqliteDb(raw);
  const current=(active:boolean)=>{
    try{return owned()&&native===actual&&privateOriginalSugarOwnLocalOpenFiles.get(key)===lease&&
      gate.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
      raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
      raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
      raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
      raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&gate.nativePhase(active)&&samePath()&&owned();
    }catch{return false;}
  };
  if(!current(false)||!input.current())throw Error('Private Sugar exclusive native gate not yet confirmed');
  const used=new Set<Stage>();
  const run=<T,>(next:Use,work:()=>T):T=>{
    const constructing=next==='install'||next==='resume',allowed=()=>!constructing||input.current();
    if(phase!==null||!allowed()||!current(false)||mayClose)throw Error('Private Sugar selected writer is not quiet');
    phase=next;transact=true;
    try{
      const out=raw.transaction(()=>{
        if(!allowed()||!current(true)||next==='resume'&&!terminal(raw,true))throw Error('Private Sugar exact active source changed');
        const result=work();
        if((typeof result==='object'&&result!==null||typeof result==='function')&&'then' in (result as object))
          throw Error('Private Sugar selected root refuses asynchronous work');
        if(!allowed()||!current(true)||next==='capture'&&!terminal(raw,false))throw Error('Private Sugar original whole commit unconfirmed');
        return result;
      });
      if(!current(false))throw Error('Private Sugar native COMMIT did not return to same idle source');
      if(next==='capture')mayClose=true;
      return out;
    }finally{transact=false;phase=null;stage=null;journal=false;casUsed=false;used.clear();}
  };
  const withStage=<T,>(kind:Stage,work:()=>T):T=>{
    if(phase!=='chapter'||stage!==null||journal||casUsed||used.has(kind)||!current(true))throw Error('Private Sugar exact mutation stage unavailable');
    stage=kind;used.add(kind);
    try{return work();}finally{stage=null;}
  };
  const casJournal=(scope:SugarLocalScope,before:string,after:string,cmd:SugarLocalCommand,e:SugarOwnEvidence)=>{
    const expectedStages:readonly Stage[]=cmd.action.startsWith('gather-')?['crop','bag']:
      cmd.action==='bake'?['oven','bag']:cmd.action==='mill'?['bag']:
      cmd.action==='park'||cmd.action==='retrieve'||cmd.action==='receive'?['slot','bag']:[];
    if(phase!==(isSugarLocalExposureAction(cmd.action)?'native-exposure':'chapter')||stage!==null||journal||casUsed||!current(true)||
      used.size!==expectedStages.length||!expectedStages.every(v=>used.has(v))||
      scope.installation!==installation||scope.worldSaveId!==source.worldSaveId||scope.saveEpoch!==source.saveEpoch||
      scope.ownerId!==source.ownerId||scope.roomId!==source.roomId||!hasSugarOwnExactJournalCas(scope,before,after,cmd,e))return false;
    casUsed=true;journal=true;
    try{return raw.run('UPDATE main.'+j+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=? AND installation=? '+
      'AND room_id=? AND terrain_epoch=? AND body=?',[after,scope.worldSaveId,scope.saveEpoch,scope.ownerId,installation,
      scope.roomId,scope.terrainEpochRef,before]).changes===1;}finally{journal=false;}
  };
  function close(){
    if(!mayClose||phase!==null||!current(false)||!terminal(raw,false))throw Error('Private Sugar actual terminal physical close unavailable');
    actual.close();native=null;
    if(!owned()||!samePath()||!clean())throw Error('Private Sugar physical close did not retain its exact clean inode');
    privateOriginalSugarOwnLocalOpenFiles.delete(key);
  }
  return Object.freeze({raw,db,physical,current,run,withStage,casJournal,close});
}

/** Exact native physical file for the explicitly selected original solo Cloud
 * empty kit. An authentic existing owner preflight is required before I/O.
 * The dedicated File assembles no room or consumer here. */
export function openOriginalCloudOwnEmptyKitNativeRoot(input:Readonly<{
    path:string;mode:'create'|'reopen';owner:OriginalCloudOwnEmptyKitOwner;installation:string;
    readSelectedTerminal:(schema:readonly Row[],regional:readonly Row[],terminal:readonly Row[],
      physical:Readonly<{device:string;inode:string}>)=>boolean;
  }>) {
  const {path:file,mode,readSelectedTerminal,owner,installation}=input;
  const source=readOriginalCloudOwnEmptyKitOwner(owner);
  const uuid=(x:unknown):x is string=>typeof x==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;
  if(!source||!uuid(installation))throw Error('Missing authentic original Cloud empty kit owner preflight');
  const owned=()=>readOriginalCloudOwnEmptyKitOwner(owner)===source;
  if(process.platform==='win32'||typeof process.getuid!=='function'||!isAbsolute(file)||
     basename(file)!=='cloud-own-empty-kit.sqlite'||(mode!=='create'&&mode!=='reopen'))
    throw Error('Explicit owner-only Cloud empty kit native file required');
  const parent=realpathSync(dirname(file));
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('The selected Cloud empty kit file must be a canonical local path');
  const dir=lstatSync(parent,{bigint:true});
  const uid=BigInt(process.getuid());
  if(!dir.isDirectory()||dir.ino===0n||dir.uid!==uid||(dir.mode&0o077n)!==0n)
    throw Error('Cloud empty kit requires an owner-only native save directory');
  if(!owned())throw Error('The selected Cloud empty kit owner changed before native file acquisition');
  if(mode==='create')closeSync(openSync(file,'wx',0o600));
  const f=lstatSync(file,{bigint:true});
  function samePath(){
    try{
      const d=lstatSync(parent,{bigint:true}),now=lstatSync(file,{bigint:true});
      return d.isDirectory()&&d.dev===dir.dev&&d.ino===dir.ino&&d.uid===uid&&(d.mode&0o077n)===0n&&
        now.isFile()&&now.ino!==0n&&now.dev===f.dev&&now.ino===f.ino&&now.nlink===1n&&now.uid===uid&&
        (now.mode&0o077n)===0n&&realpathSync(file)===file;
    }catch{return false;}
  }
  const sidecarsAbsent=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  const physical=Object.freeze({device:String(f.dev),inode:String(f.ino)});
  const node=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean})=>NodeSqliteDb;
  }|undefined;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!node||!((major===22&&minor>=16)||major>=24)||!samePath()||!sidecarsAbsent()||
      (mode==='create'?f.size!==0n:f.size===0n))
    throw Error('Cannot verify the selected Cloud empty kit file before SQLite access');
  const url=(access:'rw'|'ro')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  function mainOnly(raw:SqlConnection){
    if(!samePath())return false;
    const roots=raw.all('PRAGMA database_list',[]);
    return roots.filter(v=>v.seq===0&&v.name==='main'&&v.file===file).length===1&&
      roots.every(v=>v.seq===0&&v.name==='main'||v.seq===1&&v.name==='temp'&&v.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  }
  function isSelectedTerminal(raw:SqlConnection){
    if(!mainOnly(raw)||originalOrdinaryPlayTagSeen(raw)||raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete')return false;
    // Refuse other registered private formats before opening the file writable.
    const foreign=[V1_SWORD_SAVE_MARKER,...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>
      n!==R2_PRIVATE_REGIONAL_WORKSHOP_MARKER&&n!==R2_ORIGINAL_CLOUD_OWN_EMPTY_KIT_PRIVATE_FILE_MARKER)];
    const marks=foreign.map(()=>'?').join(',');
    if(raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+marks+') OR tbl_name COLLATE NOCASE IN ('+marks+') LIMIT 1',
      [...foreign,...foreign])!==undefined)return false;
    const markers=[R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,R2_ORIGINAL_CLOUD_OWN_EMPTY_KIT_PRIVATE_FILE_MARKER];
    const schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
      'WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...markers,...markers]);
    if(schema.length!==2||!markers.every(n=>schema.some(r=>r.name===n&&r.tbl_name===n&&r.type==='table')))return false;
    const regional=raw.all('SELECT * FROM main.'+markers[0]+' LIMIT 2',[]);
    const terminal=raw.all('SELECT * FROM main.'+markers[1]+' LIMIT 2',[]);
    if(!source)return false;
    const a=regional[0],v=terminal[0];
    // This independent adapter gate must not borrow identity from the
    // higher whole-cut verifier callback. Check the actual same physical
    // edition, exact selected installation, entitled owner/domain and
    // verified terminal image before and after the writable open.
    if(!owned()||regional.length!==1||a?.singleton!==1||a.map_version!==source.edition||
       terminal.length!==1||!v||v.slot!==1||v.state!=='terminal'||v.edition!==source.edition||
       v.installation!==installation||v.owner_id!==source.ownerId||v.room_id!==source.roomId||
       v.world_save!==source.worldSaveId||v.save_epoch!==source.saveEpoch||v.binding_digest!==source.bindingDigest||
       v.map_version!==source.mapVersion||v.visit!==source.visit||v.entry!==source.entry||v.home!==source.home||
       v.device!==physical.device||v.inode!==physical.inode||
       !uuid(v.boot)||typeof v.frame!=='number'||!Number.isSafeInteger(v.frame)||v.frame<0||v.frame>0xffffffff||v.tick!==v.frame||
       typeof v.capsule!=='string'||Buffer.byteLength(v.capsule,'utf8')>1400000||
       Buffer.from(v.capsule,'utf8').toString('utf8')!==v.capsule)return false;
    const hash=createHash('sha256').update(JSON.stringify([
      source.edition,installation,source.ownerId,source.roomId,source.worldSaveId,source.saveEpoch,source.bindingDigest,
      source.mapVersion,source.visit,source.entry,source.home,physical.device,physical.inode,v.boot,v.frame,v.tick,v.capsule,
    ])).digest('hex');
    return v.checksum===hash&&readSelectedTerminal(schema,regional,terminal,physical)===true&&owned()&&mainOnly(raw);
  }
  if(mode==='reopen'){
    const reader=new node.DatabaseSync(url('ro'),{readOnly:true});
    try{
      const read=selfOpenedNodeSqliteConnection(reader);
      if(readOriginalNodeSqliteNativeTransactionActive(read)!==false||!isSelectedTerminal(read)||
         read.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok')
        throw Error('The selected Cloud empty kit terminal file is not confirmed');
    }finally{reader.close();}
  }
  if(!owned()||!samePath()||!sidecarsAbsent())throw Error('The selected Cloud empty kit file changed during native preflight');
  // This lease is process-local duplicate prevention, not a replacement
  // for native file locking or the durable terminal->live compare-and-swap.
  const physicalKey=JSON.stringify([physical.device,physical.inode]),lease=Object.freeze({});
  if(privateOriginalCloudOwnEmptyKitOpenFiles.has(physicalKey))throw Error('Original Cloud empty kit source is already selected');
  privateOriginalCloudOwnEmptyKitOpenFiles.set(physicalKey,lease);
  let native:NodeSqliteDb|null=null;
  const close=()=>{
    if(native===null||privateOriginalCloudOwnEmptyKitOpenFiles.get(physicalKey)!==lease)
      throw Error('Wrong original Cloud selected close source');
    native.close(); // Failed/unknown native close leaves the process claim held.
    privateOriginalCloudOwnEmptyKitOpenFiles.delete(physicalKey);native=null;
  };
  try{
    native=new node.DatabaseSync(url('rw'));
    const raw=selfOpenedNodeSqliteConnection(native,originalCloudOwnEmptyKitNativePhaseMode);
    const gate=originalCloudOwnEmptyKitNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)
      throw Error('The private Cloud empty kit self-opened native adapter is unavailable');
    gate.ownPath=samePath;
    Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive')
      throw Error('The selected Cloud empty kit native connection is not exclusive');
    if(mode==='reopen'){
      if(!isSelectedTerminal(raw))throw Error('Cloud empty kit terminal source changed before writable selection');
    }else if(!mainOnly(raw)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'){
      throw Error('The newly created Cloud empty kit file is no longer empty');
    }
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    const current=(active:boolean)=>{
      try{
        return owned()&&native!==null&&privateOriginalCloudOwnEmptyKitOpenFiles.get(physicalKey)===lease&&
          privateOriginalCloudOwnEmptyKitNativeRoots.has(raw)&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&
          raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          gate.nativePhase(active)&&samePath()&&owned();
      }catch{return false;}
    };
    privateOriginalCloudOwnEmptyKitNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    if(!current(false))throw Error('The new Cloud empty kit native file is not positively pinned');
    return Object.freeze({db,raw,physical,current,close});
  }catch(error){
    if(native===null){if(privateOriginalCloudOwnEmptyKitOpenFiles.get(physicalKey)===lease)
      privateOriginalCloudOwnEmptyKitOpenFiles.delete(physicalKey);}
    else try{close();}catch{/* Preserve the native refusal and physical claim. */}
    throw error;
  }
}

/** Exact native physical file for the explicitly selected original solo Night Kiln
 * empty kit. An authentic existing owner preflight is required before I/O.
 * The dedicated File assembles no room or consumer here. */
export function openOriginalNightOwnRackShiftNativeRoot(input:Readonly<{
    path:string;mode:'create'|'reopen';owner:OriginalNightOwnRackShiftOwner;installation:string;
    readSelectedTerminal:(schema:readonly Row[],regional:readonly Row[],terminal:readonly Row[],
      physical:Readonly<{device:string;inode:string}>)=>boolean;
  }>) {
  const {path:file,mode,readSelectedTerminal,owner,installation}=input;
  const source=readOriginalNightOwnRackShiftOwner(owner);
  const uuid=(x:unknown):x is string=>typeof x==='string'&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;
  if(!source||!uuid(installation))throw Error('Missing authentic original Night Kiln rack shift owner preflight');
  const owned=()=>readOriginalNightOwnRackShiftOwner(owner)===source;
  if(process.platform==='win32'||typeof process.getuid!=='function'||!isAbsolute(file)||
     basename(file)!=='night-own-rack-shift.sqlite'||(mode!=='create'&&mode!=='reopen'))
    throw Error('Explicit owner-only Night Kiln rack shift native file required');
  const parent=realpathSync(dirname(file));
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('The selected Night Kiln rack shift file must be a canonical local path');
  const dir=lstatSync(parent,{bigint:true});
  const uid=BigInt(process.getuid());
  if(!dir.isDirectory()||dir.ino===0n||dir.uid!==uid||(dir.mode&0o077n)!==0n)
    throw Error('Night Kiln rack shift requires an owner-only native save directory');
  if(!owned())throw Error('The selected Night Kiln rack shift owner changed before native file acquisition');
  if(mode==='create')closeSync(openSync(file,'wx',0o600));
  const f=lstatSync(file,{bigint:true});
  function samePath(){
    try{
      const d=lstatSync(parent,{bigint:true}),now=lstatSync(file,{bigint:true});
      return d.isDirectory()&&d.dev===dir.dev&&d.ino===dir.ino&&d.uid===uid&&(d.mode&0o077n)===0n&&
        now.isFile()&&now.ino!==0n&&now.dev===f.dev&&now.ino===f.ino&&now.nlink===1n&&now.uid===uid&&
        (now.mode&0o077n)===0n&&realpathSync(file)===file;
    }catch{return false;}
  }
  const sidecarsAbsent=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  const physical=Object.freeze({device:String(f.dev),inode:String(f.ino)});
  const node=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean})=>NodeSqliteDb;
  }|undefined;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!node||!((major===22&&minor>=16)||major>=24)||!samePath()||!sidecarsAbsent()||
      (mode==='create'?f.size!==0n:f.size===0n))
    throw Error('Cannot verify the selected Night Kiln rack shift file before SQLite access');
  const url=(access:'rw'|'ro')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
  function mainOnly(raw:SqlConnection){
    if(!samePath())return false;
    const roots=raw.all('PRAGMA database_list',[]);
    return roots.filter(v=>v.seq===0&&v.name==='main'&&v.file===file).length===1&&
      roots.every(v=>v.seq===0&&v.name==='main'||v.seq===1&&v.name==='temp'&&v.file==='')&&
      raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
  }
  function isSelectedTerminal(raw:SqlConnection){
    if(!mainOnly(raw)||originalOrdinaryPlayTagSeen(raw)||raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete')return false;
    // Refuse other registered private formats before opening the file writable.
    const foreign=[V1_SWORD_SAVE_MARKER,...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>
      n!==R2_PRIVATE_REGIONAL_WORKSHOP_MARKER&&n!==R2_ORIGINAL_NIGHT_OWN_RACK_SHIFT_PRIVATE_FILE_MARKER)];
    const marks=foreign.map(()=>'?').join(',');
    if(raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+marks+') OR tbl_name COLLATE NOCASE IN ('+marks+') LIMIT 1',
      [...foreign,...foreign])!==undefined)return false;
    const markers=[R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,R2_ORIGINAL_NIGHT_OWN_RACK_SHIFT_PRIVATE_FILE_MARKER];
    const schema=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
      'WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',[...markers,...markers]);
    if(schema.length!==2||!markers.every(n=>schema.some(r=>r.name===n&&r.tbl_name===n&&r.type==='table')))return false;
    const regional=raw.all('SELECT * FROM main.'+markers[0]+' LIMIT 2',[]);
    const terminal=raw.all('SELECT * FROM main.'+markers[1]+' LIMIT 2',[]);
    if(!source)return false;
    const a=regional[0],v=terminal[0];
    // This independent adapter gate must not borrow identity from the
    // higher whole-cut verifier callback. Check the actual same physical
    // edition, exact selected installation, entitled owner/domain and
    // verified terminal image before and after the writable open.
    if(!owned()||regional.length!==1||a?.singleton!==1||a.map_version!==source.edition||
       terminal.length!==1||!v||v.slot!==1||v.state!=='terminal'||v.edition!==source.edition||
       v.installation!==installation||v.owner_id!==source.ownerId||v.room_id!==source.roomId||
       v.world_save!==source.worldSaveId||v.save_epoch!==source.saveEpoch||v.binding_digest!==source.bindingDigest||
       v.map_version!==source.mapVersion||v.visit!==source.visit||v.entry!==source.entry||v.home!==source.home||
       v.device!==physical.device||v.inode!==physical.inode||
       !uuid(v.boot)||typeof v.frame!=='number'||!Number.isSafeInteger(v.frame)||v.frame<0||v.frame>0xffffffff||v.tick!==v.frame||
       typeof v.capsule!=='string'||Buffer.byteLength(v.capsule,'utf8')>1400000||
       Buffer.from(v.capsule,'utf8').toString('utf8')!==v.capsule)return false;
    const hash=createHash('sha256').update(JSON.stringify([
      source.edition,installation,source.ownerId,source.roomId,source.worldSaveId,source.saveEpoch,source.bindingDigest,
      source.mapVersion,source.visit,source.entry,source.home,physical.device,physical.inode,v.boot,v.frame,v.tick,v.capsule,
    ])).digest('hex');
    return v.checksum===hash&&readSelectedTerminal(schema,regional,terminal,physical)===true&&owned()&&mainOnly(raw);
  }
  if(mode==='reopen'){
    const reader=new node.DatabaseSync(url('ro'),{readOnly:true});
    try{
      const read=selfOpenedNodeSqliteConnection(reader);
      if(readOriginalNodeSqliteNativeTransactionActive(read)!==false||!isSelectedTerminal(read)||
         read.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok')
        throw Error('The selected Night Kiln rack shift terminal file is not confirmed');
    }finally{reader.close();}
  }
  if(!owned()||!samePath()||!sidecarsAbsent())throw Error('The selected Night Kiln rack shift file changed during native preflight');
  // This lease is process-local duplicate prevention, not a replacement
  // for native file locking or the durable terminal->live compare-and-swap.
  const physicalKey=JSON.stringify([physical.device,physical.inode]),lease=Object.freeze({});
  if(privateOriginalNightOwnRackShiftOpenFiles.has(physicalKey))throw Error('Original Night Kiln rack shift source is already selected');
  privateOriginalNightOwnRackShiftOpenFiles.set(physicalKey,lease);
  let native:NodeSqliteDb|null=null;
  const close=()=>{
    if(native===null||privateOriginalNightOwnRackShiftOpenFiles.get(physicalKey)!==lease)
      throw Error('Wrong original Night Kiln selected close source');
    native.close(); // Failed/unknown native close leaves the process claim held.
    privateOriginalNightOwnRackShiftOpenFiles.delete(physicalKey);native=null;
  };
  try{
    native=new node.DatabaseSync(url('rw'));
    const raw=selfOpenedNodeSqliteConnection(native,originalNightOwnRackShiftNativePhaseMode);
    const gate=originalNightOwnRackShiftNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false)
      throw Error('The private Night Kiln rack shift self-opened native adapter is unavailable');
    gate.ownPath=samePath;
    Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive')
      throw Error('The selected Night Kiln rack shift native connection is not exclusive');
    if(mode==='reopen'){
      if(!isSelectedTerminal(raw))throw Error('Night Kiln rack shift terminal source changed before writable selection');
    }else if(!mainOnly(raw)||raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined||
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='delete'){
      throw Error('The newly created Night Kiln rack shift file is no longer empty');
    }
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    const current=(active:boolean)=>{
      try{
        return owned()&&native!==null&&privateOriginalNightOwnRackShiftOpenFiles.get(physicalKey)===lease&&
          privateOriginalNightOwnRackShiftNativeRoots.has(raw)&&gate.nativePhase(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&
          raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          gate.nativePhase(active)&&samePath()&&owned();
      }catch{return false;}
    };
    privateOriginalNightOwnRackShiftNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    if(!current(false))throw Error('The new Night Kiln rack shift native file is not positively pinned');
    return Object.freeze({db,raw,physical,current,close});
  }catch(error){
    if(native===null){if(privateOriginalNightOwnRackShiftOpenFiles.get(physicalKey)===lease)
      privateOriginalNightOwnRackShiftOpenFiles.delete(physicalKey);}
    else try{close();}catch{/* Preserve the native refusal and physical claim. */}
    throw error;
  }
}

/** Same genuine native one-time source; never convert another edition's token. */
export function claimFreshR2DawnResidentAllocation(value:FreshR2DawnResidentAllocation,db:SqlConnection):FreshDawnRoot|null {
  const r=freshDawnAllocations.get(value);
  if(!r||r.claimed||r.db!==db||!r.proof.pristine(false))return null;
  r.claimed=true;
  return r.proof;
}

/** A native pin is not a roster or action permission. */
export function isPrivateFreshDawnResidentSource(db:SqlConnection):boolean {
  return privateFreshDawnResidentSources.has(db);
}

/** The original Clockwork local case relay owns a different physical file,
 * raw adapter phase, ordinary-mode exclusion, and canonical CAS. */
export async function openOriginalArchiveCaseRelayNativeRoot(input:import('./r2_original_archive_case_relay_private_file.ts').ArchiveCaseRelayDriverInput,
    ticket:object){
  const {consumeArchiveCaseRelayDriverSelection}=await import('./r2_original_archive_case_relay_private_file.ts');
  if(!consumeArchiveCaseRelayDriverSelection(ticket,input))throw Error('Original archive native file construction is not current');
  const {readOriginalArchiveCaseRelayOwner,ORIGINAL_ARCHIVE_CASE_RELAY_FILE_BASENAME}=
    await import('../auth/r2_original_archive_case_relay_owner.ts');
  const {hasArchiveCaseRelayExactJournalCas}=await import('./r2_original_archive_case_relay_journal.ts');
  const {archiveCaseRelayUuid}=await import('../quests/r2_original_archive_case_relay_story.ts');
  const {path:file,mode,owner,scope,choosing,markTouched,readSelectedTerminal}=input;
  const source=readOriginalArchiveCaseRelayOwner(owner),uidGetter=process.getuid;
  if(!source||!source.current()||!choosing()||source.scope!==scope.scope||source.ownerId!==scope.ownerId||
     source.bindingDigest!==scope.bindingDigest||source.edition!==scope.edition||source.mapVersion!==scope.mapVersion||
     source.format!==scope.format||source.roomId!==scope.roomId||source.worldSaveId!==scope.worldSaveId||
     source.saveEpoch!==scope.saveEpoch||!archiveCaseRelayUuid(scope.installation)||typeof uidGetter!=='function'||
     process.platform==='win32'||!isAbsolute(file)||basename(file)!==ORIGINAL_ARCHIVE_CASE_RELAY_FILE_BASENAME||
     (mode!=='create'&&mode!=='reopen')||!Number.isInteger(fsConstants.O_NOFOLLOW)||fsConstants.O_NOFOLLOW===0)
    throw Error('Original archive requires explicitly selected local owner-only native file');
  const ownerCurrent=()=>readOriginalArchiveCaseRelayOwner(owner)===source&&source.current();
  const engine=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean;allowExtension?:boolean})=>NodeSqliteDb;
    constants?:Record<string,number>;
  }|undefined;
  const auth=originalOrdinaryNativeAuthorizer(),readCodes=originalOwn711TerminalReadCodes(),e=engine?.constants;
  if(!engine||!auth||!readCodes||!e||!['SQLITE_CREATE_INDEX','SQLITE_CREATE_TABLE','SQLITE_CREATE_VIEW','SQLITE_FUNCTION']
    .every(k=>Number.isInteger(e[k])))throw Error('Original archive requires actual Node SQLite native authorizer');
  const probe=new engine.DatabaseSync(':memory:',{open:false,allowExtension:false});
  if(!Object.getOwnPropertyDescriptor(probe,'isTransaction')?.get)throw Error('Original archive native SQLite phase unavailable');
  const parent=realpathSync(dirname(file)),uid=BigInt(uidGetter());
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('Original archive selected path is not canonical/local');
  const parentIdentity=lstatSync(parent,{bigint:true});
  const sameParent=()=>{
    const d=lstatSync(parent,{bigint:true});
    return d.isDirectory()&&d.ino!==0n&&d.ino===parentIdentity.ino&&d.dev===parentIdentity.dev&&d.uid===uid&&(d.mode&0o077n)===0n;
  };
  const clean=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  if(!sameParent()||!clean()||!choosing()||privateOriginalArchiveCaseRelayPathLeases.has(file))
    throw Error('Original archive private path is not currently available');
  let native:NodeSqliteDb|null=null,touched=false,key:string|null=null;
  const lease=Object.freeze({retained:()=>native});
  privateOriginalArchiveCaseRelayPathLeases.set(file,lease);
  let gateRef:OriginalOrdinaryAdapterControl|null=null;
  const physicalKey=(device:bigint,inode:bigint)=>JSON.stringify([String(device),String(inode)]);
  const touch=()=>{
    if(touched||!choosing()||!markTouched())return false;
    touched=true;return true;
  };
  try{
    if(mode==='create'){
      if(!sameParent()||!clean()||!touch())throw Error('Original archive creation authority lost before physical touch');
      const fd=openSync(file,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|fsConstants.O_NOFOLLOW,0o600);
      try{
        const f=fstatSync(fd,{bigint:true});
        if(!f.isFile()||f.ino===0n||f.nlink!==1n||f.uid!==uid||(f.mode&0o077n)!==0n||f.size!==0n)
          throw Error('Original archive exclusive creation not proved');
        key=physicalKey(f.dev,f.ino);
        if(privateOriginalArchiveCaseRelayFileLeases.has(key))throw Error('Original archive physical inode already leased');
        privateOriginalArchiveCaseRelayFileLeases.set(key,lease);
      }finally{closeSync(fd);}
    }
    const first=lstatSync(file,{bigint:true}),k=physicalKey(first.dev,first.ino);
    const physical=Object.freeze({device:String(first.dev),inode:String(first.ino)});
    const samePath=()=>{
      try{
        const f=lstatSync(file,{bigint:true});
        return sameParent()&&f.isFile()&&f.ino!==0n&&f.ino===first.ino&&f.dev===first.dev&&f.nlink===1n&&
          f.uid===uid&&(f.mode&0o077n)===0n&&realpathSync(file)===file;
      }catch{return false;}
    };
    const uri=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
    const mainOnly=(raw:SqlConnection)=>{
      const a=raw.all('PRAGMA database_list',[]);
      return samePath()&&a.filter(r=>r.seq===0&&r.name==='main'&&r.file===file).length===1&&
        a.every(r=>r.seq===0&&r.name==='main'&&r.file===file||r.seq===1&&r.name==='temp'&&r.file==='')&&
        raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
    };
    const foreign=Object.freeze([V1_SWORD_SAVE_MARKER,originalOwn711FileMarker,...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>
      n!==ARCHIVE_CASE_RELAY_MARKER&&n!==ARCHIVE_CASE_RELAY_JOURNAL&&n!==R2_PRIVATE_REGIONAL_WORKSHOP_MARKER)]);
    const slots=foreign.map(()=>'?').join(',');
    const coldExact=(raw:SqlConnection)=>choosing()&&mainOnly(raw)&&!originalOrdinaryPlayTagSeen(raw)&&
      raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
      raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+slots+') OR tbl_name COLLATE NOCASE IN ('+
        slots+') LIMIT 1',[...foreign,...foreign])===undefined&&readSelectedTerminal(raw,physical)&&choosing()&&samePath();
    if(!samePath()||!clean()||!choosing()||(mode==='create'?key!==k||first.size!==0n:first.size===0n))
      throw Error('Original archive save is not the exact chosen local inode');
    if(mode==='reopen'){
      if(privateOriginalArchiveCaseRelayFileLeases.has(k))throw Error('Original archive native file already selected');
      const fd=openSync(file,fsConstants.O_RDONLY|fsConstants.O_NOFOLLOW);
      try{
        const f=fstatSync(fd,{bigint:true}),b=Buffer.alloc(20);
        if(!f.isFile()||f.dev!==first.dev||f.ino!==first.ino||readSync(fd,b,0,20,0)!==20||
          !b.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))||b[18]!==1||b[19]!==1||
          !samePath()||!clean()||!choosing())throw Error('Original archive rollback-format inode is unconfirmed');
      }finally{closeSync(fd);}
      const check=new engine.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
      try{
        const reader=selfOpenedNodeSqliteConnection(check);
        if(Object.getPrototypeOf(check)!==auth.prototype||readOriginalNodeSqliteNativeTransactionActive(reader)!==false||
          reader.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok'||!coldExact(reader))
          throw Error('Original archive prior terminal source not proved read-only');
      }finally{check.close();}
      if(!samePath()||!clean()||!choosing()||privateOriginalArchiveCaseRelayFileLeases.has(k)||!touch())
        throw Error('Original archive authority lost before writable reopen');
      key=k;privateOriginalArchiveCaseRelayFileLeases.set(k,lease);
    }
    if(!touched||!choosing()||!samePath()||!clean()||privateOriginalArchiveCaseRelayFileLeases.get(k)!==lease)
      throw Error('Original archive acquisition is no longer current');
    native=new engine.DatabaseSync(uri('rw'),{allowExtension:false});
    const raw=selfOpenedNodeSqliteConnection(native,originalArchiveCaseRelayNativePhaseMode);
    const gate=originalArchiveCaseRelayNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
      Object.getPrototypeOf(native)!==auth.prototype||!choosing()||!samePath())
      throw Error('Original archive did not acquire actual native exclusive writer');
    gateRef=gate;gate.ownPath=samePath;Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'||
      !(mode==='reopen'?coldExact(raw):mainOnly(raw)&&raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])===undefined&&
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete')||!choosing())
      throw Error('Original archive writable inode differs from sealed preflight');
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');
    const c=auth.constants;
    type Use='install'|'resume'|'admit'|'turn'|'capture';
    let phase:Use|null=null,control=false,journalCas=false,turnCasUsed=false,turnSnapshot=false,turnSnapshotUsed=false;
    const reads=new Set([...originalOwn711TerminalPragmas,'query_only','trusted_schema']);
    const schemaTables=new Set(['schema_migrations','users','rooms','user_sessions','room_players','room_chunks','ai_alchemy_recipes',
      'ai_item_instances','room_events','sqlite_sequence','room_systems_state','room_chunk_roofs','room_world_state',
      'room_runtime_state','player_equipment_state',ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER]);
    const installInsert=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','schema_migrations','users','rooms','room_events',
      'room_chunks','room_chunk_roofs','room_world_state',ARCHIVE_CASE_RELAY_MARKER,ARCHIVE_CASE_RELAY_JOURNAL,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER]);
    const installUpdate=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','room_chunks','room_chunk_roofs','room_world_state']);
    const indexNames=new Set(['idx_rooms_status_access','idx_rooms_owner','idx_room_players_user','idx_room_chunks_updated',
      'idx_ai_alchemy_recipes_craft_count','idx_ai_item_instances_owner','idx_ai_item_instances_recipe','idx_user_sessions_user','idx_room_events_room_tick']);
    const profileCols=new Set(['inventory_json','updated_at','level','exp','hp','pos_x','pos_y','pos_z','dir','held_item_id','talent_json']);
    const markerCols=new Set(['state','boot','terminal']);
    const reconnectCols=new Set(['role','joined_at','last_seen_at','snapshot_blob']);
    auth.install.call(native,(action,a,b,database,origin)=>{
      const table=a?.toLowerCase()??'';
      if(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)
        return origin===null&&control&&phase!==null&&gate.nativeControlSource?.()===true?c.SQLITE_OK:c.SQLITE_DENY;
      if(action===c.SQLITE_PRAGMA)return origin===null&&((b===null&&reads.has(table))||originalOwn711MetadataPragmas.has(table))?
        c.SQLITE_OK:c.SQLITE_DENY;
      if(readCodes.has(action)&&!(action===e.SQLITE_FUNCTION&&['load_extension','writefile','readfile'].includes(b?.toLowerCase()??'')))
        return c.SQLITE_OK;
      if(phase===null||database!=='main'||gate.held)return c.SQLITE_DENY;
      if(phase==='install'){
        if(action===e.SQLITE_CREATE_TABLE&&origin===null&&schemaTables.has(table))return c.SQLITE_OK;
        if(action===e.SQLITE_CREATE_INDEX&&origin===null&&(indexNames.has(table)||
          table.startsWith('sqlite_autoindex_')&&b!==null&&schemaTables.has(b)))return c.SQLITE_OK;
        if(action===e.SQLITE_CREATE_VIEW&&origin===null&&table==='v_public_rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_CREATE_TRIGGER&&origin===null&&table==='trg_rooms_status_change'&&b==='rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_INSERT&&installInsert.has(table)&&
          (origin===null||origin==='trg_rooms_status_change'&&(table==='room_events'||table==='sqlite_sequence')))return c.SQLITE_OK;
        if(action===c.SQLITE_UPDATE&&origin===null&&(installUpdate.has(table)||(table==='rooms'&&b==='status')||
          (table==='users'&&b==='inventory_json')))return c.SQLITE_OK;
      }
      if(origin!==null)return c.SQLITE_DENY;
      if((phase==='install'||phase==='resume'||phase==='capture')&&action===c.SQLITE_UPDATE&&
        table===ARCHIVE_CASE_RELAY_MARKER&&b!==null&&markerCols.has(b))return c.SQLITE_OK;
      if(phase==='capture'&&table==='room_world_state'&&(action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE))return c.SQLITE_OK;
      if(phase==='capture'||phase==='admit'||phase==='turn'&&turnSnapshot){
        if(action===c.SQLITE_UPDATE&&(table==='users'&&b!==null&&profileCols.has(b)||table==='rooms'&&b==='world_tick'||
          table==='room_players'&&b!==null&&reconnectCols.has(b)))return c.SQLITE_OK;
        if(table==='player_equipment_state'&&
          (action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE)||phase==='admit'&&table==='room_players'&&action===c.SQLITE_INSERT)return c.SQLITE_OK;
      }
      if(phase==='turn'&&journalCas&&table===ARCHIVE_CASE_RELAY_JOURNAL&&b==='body'&&action===c.SQLITE_UPDATE)return c.SQLITE_OK;
      return c.SQLITE_DENY;
    });
    privateOriginalArchiveCaseRelayNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    function current(active:boolean){
      try{
        return ownerCurrent()&&native!==null&&privateOriginalArchiveCaseRelayPathLeases.get(file)===lease&&
          privateOriginalArchiveCaseRelayFileLeases.get(k)===lease&&privateOriginalArchiveCaseRelayNativeRoots.has(raw)&&
          gate!.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&gate!.nativePhase(active)&&samePath()&&ownerCurrent();
      }catch{return false;}
    }
    function run<T>(operation:Use,allowed:()=>boolean,work:()=>T):T{
      if(phase!==null||!current(false)||!allowed())throw Error('Original archive root is not available');
      phase=operation;control=true;
      try{
        const value=raw.transaction(()=>{
          if(!current(true)||!allowed())throw Error('Original archive lexical write phase not current');
          const out=work();
          if(out!==null&&(typeof out==='object'||typeof out==='function')&&'then' in (out as object))
            throw Error('Original archive write phase cannot escape asynchronously');
          if(!current(true)||!allowed())throw Error('Original archive phase changed before commit');
          return out;
        });
        if(!current(false))throw Error('Original archive native commit outcome is uncertain');
        return value;
      }finally{phase=null;control=false;journalCas=false;turnCasUsed=false;turnSnapshot=false;turnSnapshotUsed=false;}
    }
    function casJournal(before:string,after:string,command:unknown,evidence:import('../quests/r2_original_archive_case_relay_story.ts').ArchiveCaseRelayEvidence){
      if(phase!=='turn'||journalCas||turnCasUsed||!current(true)||before===after||
        !hasArchiveCaseRelayExactJournalCas(scope,before,after,command,evidence))return false;
      journalCas=true;turnCasUsed=true;
      try{return raw.run('UPDATE main.'+ARCHIVE_CASE_RELAY_JOURNAL+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=? '+
        'AND room_id=? AND installation=? AND body=?',
        [after,scope.worldSaveId,scope.saveEpoch,scope.ownerId,scope.roomId,scope.installation,before]).changes===1&&current(true);}
      finally{journalCas=false;}
    }
    function checkpointTurn<T>(write:()=>T):T{
      if(phase!=='turn'||journalCas||!turnCasUsed||turnSnapshot||turnSnapshotUsed||!current(true))
        throw Error('Original archive actor snapshot requires its one canonical turn CAS');
      turnSnapshot=true;turnSnapshotUsed=true;
      try{return write();}finally{turnSnapshot=false;}
    }
    function closeTerminal(){
      if(phase!==null||native===null||!current(false)||
        raw.get('SELECT state FROM main.'+ARCHIVE_CASE_RELAY_MARKER+' WHERE slot=1 AND installation=? AND owner_id=?',
          [scope.installation,scope.ownerId])?.state!=='terminal')return false;
      try{
        native.close();native=null;
        if(!samePath()||!clean()||!ownerCurrent())return false;
        privateOriginalArchiveCaseRelayFileLeases.delete(k);
        privateOriginalArchiveCaseRelayPathLeases.delete(file);
        return true;
      }catch{gate!.held=true;return false;}
    }
    if(!current(false)||!choosing())throw Error('Original archive native root not positively bound');
    return Object.freeze({raw,db,physical,current,run,casJournal,checkpointTurn,closeTerminal,hold(){gate.held=true;}});
  }catch(error){
    // Once any possible native touch occurred, an uncertain acquisition
    // retains the path/inode and native handle. Never silently retry.
    if(touched){if(gateRef)gateRef.held=true;}
    else if(privateOriginalArchiveCaseRelayPathLeases.get(file)===lease)privateOriginalArchiveCaseRelayPathLeases.delete(file);
    throw error;
  }
}

/** Exact four-room owner source. Existing formats cannot select this inode. */
export async function openOriginalDawnCreekKilnArchiveNativeRoot(input:import('./r2_original_dawn_creek_kiln_archive_private_file.ts').DawnCreekKilnArchiveDriverInput,
    ticket:object){
  const {consumeDawnCreekKilnArchiveDriverSelection}=await import('./r2_original_dawn_creek_kiln_archive_private_file.ts');
  if(!consumeDawnCreekKilnArchiveDriverSelection(ticket,input))throw Error('Original four-region native file construction is not current');
  const {readOriginalDawnCreekKilnArchiveOwner,ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_FILE_BASENAME}=
    await import('../auth/r2_original_dawn_creek_kiln_archive_owner.ts');
  const {DAWN_CREEK_KILN_ARCHIVE_CROSSING_TABLE:crossTable,hasDawnCreekKilnArchiveExactCrossingJournalCas}=
    await import('./r2_dawn_creek_kiln_archive_crossing_journal.ts');
  const {DCKA_BUSINESS_TABLE:businessTable,hasDckaBusinessExactCas}=await import('./r2_dawn_creek_kiln_archive_business_journal.ts');
  const {isDawnCreekKilnArchiveChoiceNonce}=await import('../../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts');
  const {path:file,mode,owner,scope,choosing,markTouched,readSelectedTerminal}=input;
  const source=readOriginalDawnCreekKilnArchiveOwner(owner),uidGetter=process.getuid;
  if(!source||!source.current()||!choosing()||source.scope!==scope.scope||source.ownerId!==scope.ownerId||
     source.bindingDigest!==scope.bindingDigest||source.edition!==scope.edition||source.format!==scope.format||
     source.dawnRoomId!==scope.dawnRoomId||source.creekRoomId!==scope.creekRoomId||source.kilnRoomId!==scope.kilnRoomId||
     source.archiveRoomId!==scope.archiveRoomId||source.worldSaveId!==scope.worldSaveId||
     source.saveEpoch!==scope.saveEpoch||!isDawnCreekKilnArchiveChoiceNonce(scope.installation)||typeof uidGetter!=='function'||
     process.platform==='win32'||!isAbsolute(file)||basename(file)!==ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_FILE_BASENAME||
     (mode!=='create'&&mode!=='reopen')||!Number.isInteger(fsConstants.O_NOFOLLOW)||fsConstants.O_NOFOLLOW===0)
    throw Error('Original four-region requires explicitly selected local owner-only native file');
  const ownerCurrent=()=>readOriginalDawnCreekKilnArchiveOwner(owner)===source&&source.current();
  const engine=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean;allowExtension?:boolean})=>NodeSqliteDb;
    constants?:Record<string,number>;
  }|undefined;
  const auth=originalOrdinaryNativeAuthorizer(),readCodes=originalOwn711TerminalReadCodes(),e=engine?.constants;
  if(!engine||!auth||!readCodes||!e||!['SQLITE_CREATE_INDEX','SQLITE_CREATE_TABLE','SQLITE_CREATE_VIEW','SQLITE_FUNCTION']
    .every(k=>Number.isInteger(e[k])))throw Error('Original four-region requires actual Node SQLite native authorizer');
  const probe=new engine.DatabaseSync(':memory:',{open:false,allowExtension:false});
  if(!Object.getOwnPropertyDescriptor(probe,'isTransaction')?.get)throw Error('Original four-region native SQLite phase unavailable');
  const parent=realpathSync(dirname(file)),uid=BigInt(uidGetter());
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('Original four-region selected path is not canonical/local');
  const parentIdentity=lstatSync(parent,{bigint:true});
  const sameParent=()=>{
    const d=lstatSync(parent,{bigint:true});
    return d.isDirectory()&&d.ino!==0n&&d.ino===parentIdentity.ino&&d.dev===parentIdentity.dev&&d.uid===uid&&(d.mode&0o077n)===0n;
  };
  const clean=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  if(!sameParent()||!clean()||!choosing()||privateOriginalDawnCreekKilnArchivePathLeases.has(file))
    throw Error('Original four-region private path is not currently available');
  let native:NodeSqliteDb|null=null,touched=false,key:string|null=null;
  const lease=Object.freeze({retained:()=>native});
  privateOriginalDawnCreekKilnArchivePathLeases.set(file,lease);
  let gateRef:OriginalOrdinaryAdapterControl|null=null;
  const physicalKey=(device:bigint,inode:bigint)=>JSON.stringify([String(device),String(inode)]);
  const touch=()=>{
    if(touched||!choosing()||!markTouched())return false;
    touched=true;return true;
  };
  try{
    if(mode==='create'){
      if(!sameParent()||!clean()||!touch())throw Error('Original four-region creation authority lost before physical touch');
      const fd=openSync(file,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|fsConstants.O_NOFOLLOW,0o600);
      try{
        const f=fstatSync(fd,{bigint:true});
        if(!f.isFile()||f.ino===0n||f.nlink!==1n||f.uid!==uid||(f.mode&0o077n)!==0n||f.size!==0n)
          throw Error('Original four-region exclusive creation not proved');
        key=physicalKey(f.dev,f.ino);
        if(privateOriginalDawnCreekKilnArchiveFileLeases.has(key))throw Error('Original four-region physical inode already leased');
        privateOriginalDawnCreekKilnArchiveFileLeases.set(key,lease);
      }finally{closeSync(fd);}
    }
    const first=lstatSync(file,{bigint:true}),k=physicalKey(first.dev,first.ino);
    const physical=Object.freeze({device:String(first.dev),inode:String(first.ino)});
    const samePath=()=>{
      try{
        const f=lstatSync(file,{bigint:true});
        return sameParent()&&f.isFile()&&f.ino!==0n&&f.ino===first.ino&&f.dev===first.dev&&f.nlink===1n&&
          f.uid===uid&&(f.mode&0o077n)===0n&&realpathSync(file)===file;
      }catch{return false;}
    };
    const uri=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
    const mainOnly=(raw:SqlConnection)=>{
      const a=raw.all('PRAGMA database_list',[]);
      return samePath()&&a.filter(r=>r.seq===0&&r.name==='main'&&r.file===file).length===1&&
        a.every(r=>r.seq===0&&r.name==='main'&&r.file===file||r.seq===1&&r.name==='temp'&&r.file==='')&&
        raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
    };
    const foreign=Object.freeze([V1_SWORD_SAVE_MARKER,originalOwn711FileMarker,...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>
      !DAWN_CREEK_KILN_ARCHIVE_TABLES.includes(n)&&n!==R2_PRIVATE_REGIONAL_WORKSHOP_MARKER)]);
    const slots=foreign.map(()=>'?').join(',');
    const coldExact=(raw:SqlConnection)=>choosing()&&mainOnly(raw)&&!originalOrdinaryPlayTagSeen(raw)&&
      raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
      raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+slots+') OR tbl_name COLLATE NOCASE IN ('+
        slots+') LIMIT 1',[...foreign,...foreign])===undefined&&readSelectedTerminal(raw,physical)&&choosing()&&samePath();
    if(!samePath()||!clean()||!choosing()||(mode==='create'?key!==k||first.size!==0n:first.size===0n))
      throw Error('Original four-region save is not the exact chosen local inode');
    if(mode==='reopen'){
      if(privateOriginalDawnCreekKilnArchiveFileLeases.has(k))throw Error('Original four-region native file already selected');
      const fd=openSync(file,fsConstants.O_RDONLY|fsConstants.O_NOFOLLOW);
      try{
        const f=fstatSync(fd,{bigint:true}),b=Buffer.alloc(20);
        if(!f.isFile()||f.dev!==first.dev||f.ino!==first.ino||readSync(fd,b,0,20,0)!==20||
          !b.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))||b[18]!==1||b[19]!==1||
          !samePath()||!clean()||!choosing())throw Error('Original four-region rollback-format inode is unconfirmed');
      }finally{closeSync(fd);}
      const check=new engine.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
      try{
        const reader=selfOpenedNodeSqliteConnection(check);
        if(Object.getPrototypeOf(check)!==auth.prototype||readOriginalNodeSqliteNativeTransactionActive(reader)!==false||
          reader.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok'||!coldExact(reader))
          throw Error('Original four-region prior terminal source not proved read-only');
      }finally{check.close();}
      if(!samePath()||!clean()||!choosing()||privateOriginalDawnCreekKilnArchiveFileLeases.has(k)||!touch())
        throw Error('Original four-region authority lost before writable reopen');
      key=k;privateOriginalDawnCreekKilnArchiveFileLeases.set(k,lease);
    }
    if(!touched||!choosing()||!samePath()||!clean()||privateOriginalDawnCreekKilnArchiveFileLeases.get(k)!==lease)
      throw Error('Original four-region acquisition is no longer current');
    native=new engine.DatabaseSync(uri('rw'),{allowExtension:false});
    const raw=selfOpenedNodeSqliteConnection(native,originalDawnCreekKilnArchiveNativePhaseMode);
    const gate=originalDawnCreekKilnArchiveNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
      Object.getPrototypeOf(native)!==auth.prototype||!choosing()||!samePath())
      throw Error('Original four-region did not acquire actual native exclusive writer');
    gateRef=gate;gate.ownPath=samePath;Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'||
      !(mode==='reopen'?coldExact(raw):mainOnly(raw)&&raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])===undefined&&
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete')||!choosing())
      throw Error('Original four-region writable inode differs from sealed preflight');
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');

    const c=auth.constants;
    const marker=R2_ORIGINAL_DAWN_CREEK_KILN_ARCHIVE_FILE_MARKER,regional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
    if(crossTable!==DAWN_CREEK_KILN_ARCHIVE_TABLES[1]||businessTable!==DAWN_CREEK_KILN_ARCHIVE_TABLES[2])
      throw Error('Four-region exact ledger names drifted');
    type Use='install'|'resume'|'admit'|'cross'|'chapter'|'capture';
    let phase:Use|null=null,control=false,casTable:string|null=null,used=false,terrainStage=false;
    const reads=new Set([...originalOwn711TerminalPragmas,'query_only','trusted_schema']);
    const tables=new Set(['schema_migrations','users','rooms','user_sessions','room_players','room_chunks','ai_alchemy_recipes',
      'ai_item_instances','room_events','sqlite_sequence','room_systems_state','room_chunk_roofs','room_world_state',
      'room_runtime_state','player_equipment_state','npcs',regional,...DAWN_CREEK_KILN_ARCHIVE_TABLES]);
    const installInsert=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','schema_migrations','users','rooms','room_events',
      'room_chunks','room_chunk_roofs','room_world_state','npcs',regional,...DAWN_CREEK_KILN_ARCHIVE_TABLES]);
    const installUpdate=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','room_chunks','room_chunk_roofs','room_world_state']);
    const terrainTables=new Set(['room_chunks','room_chunk_roofs','room_world_state']);
    const saveTables=new Set(['room_players','player_equipment_state']);
    const indexNames=new Set(['idx_rooms_status_access','idx_rooms_owner','idx_room_players_user','idx_room_chunks_updated',
      'idx_ai_alchemy_recipes_craft_count','idx_ai_item_instances_owner','idx_ai_item_instances_recipe','idx_user_sessions_user','idx_room_events_room_tick']);
    const profileCols=new Set(['inventory_json','updated_at','level','exp','hp','pos_x','pos_y','pos_z','dir','held_item_id','talent_json']);
    const markerCols=new Set(['state','boot','terminal']);
    const actorCols=new Set(['role','joined_at','last_seen_at','snapshot_blob']);
    auth.install.call(native,(action,a,b,database,origin)=>{
      const table=a?.toLowerCase()??'';
      if(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)
        return origin===null&&control&&phase!==null&&gate.nativeControlSource?.()===true?c.SQLITE_OK:c.SQLITE_DENY;
      if(action===c.SQLITE_PRAGMA)return origin===null&&((b===null&&reads.has(table))||originalOwn711MetadataPragmas.has(table))?
        c.SQLITE_OK:c.SQLITE_DENY;
      if(readCodes.has(action)&&!(action===e.SQLITE_FUNCTION&&['load_extension','writefile','readfile'].includes(b?.toLowerCase()??'')))
        return c.SQLITE_OK;
      if(phase===null||database!=='main'||gate.held)return c.SQLITE_DENY;
      if(phase==='install'){
        if(action===e.SQLITE_CREATE_TABLE&&origin===null&&tables.has(table))return c.SQLITE_OK;
        if(action===e.SQLITE_CREATE_INDEX&&origin===null&&(indexNames.has(table)||
          table.startsWith('sqlite_autoindex_')&&b!==null&&tables.has(b)))return c.SQLITE_OK;
        if(action===e.SQLITE_CREATE_VIEW&&origin===null&&table==='v_public_rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_CREATE_TRIGGER&&origin===null&&table==='trg_rooms_status_change'&&b==='rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_INSERT&&installInsert.has(table)&&
          (origin===null||origin==='trg_rooms_status_change'&&(table==='room_events'||table==='sqlite_sequence')))return c.SQLITE_OK;
        if(action===c.SQLITE_UPDATE&&origin===null&&(installUpdate.has(table)||(table==='rooms'&&b==='status')||
          (table==='users'&&b==='inventory_json')))return c.SQLITE_OK;
      }
      if(origin!==null)return c.SQLITE_DENY;
      const change=action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE;
      if((phase==='install'||phase==='resume'||phase==='capture')&&action===c.SQLITE_UPDATE&&
        table===marker&&b!==null&&markerCols.has(b))return c.SQLITE_OK;
      if(phase==='capture'&&((terrainTables.has(table)&&change)||(table==='npcs'&&action===c.SQLITE_UPDATE&&b==='state_json')))return c.SQLITE_OK;
      if(phase==='chapter'&&terrainStage&&terrainTables.has(table)&&change)return c.SQLITE_OK;
      if(phase==='capture'||phase==='admit'||phase==='cross'){
        if(action===c.SQLITE_UPDATE&&(table==='users'&&b!==null&&profileCols.has(b)||table==='rooms'&&b==='world_tick'||
          table==='room_players'&&b!==null&&actorCols.has(b)))return c.SQLITE_OK;
        if(saveTables.has(table)&&(table!=='room_players'||phase!=='capture')&&action===c.SQLITE_INSERT||
          table==='player_equipment_state'&&action===c.SQLITE_UPDATE)return c.SQLITE_OK;
      }
      if((phase==='chapter'||phase==='cross')&&casTable===table&&b==='body'&&action===c.SQLITE_UPDATE)return c.SQLITE_OK;
      return c.SQLITE_DENY;
    });
    privateOriginalDawnCreekKilnArchiveNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    function current(active:boolean){
      try{
        return ownerCurrent()&&native!==null&&privateOriginalDawnCreekKilnArchivePathLeases.get(file)===lease&&
          privateOriginalDawnCreekKilnArchiveFileLeases.get(k)===lease&&privateOriginalDawnCreekKilnArchiveNativeRoots.has(raw)&&
          gate!.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&gate!.nativePhase(active)&&samePath()&&ownerCurrent();
      }catch{return false;}
    }
    function run<T>(op:Use,allowed:()=>boolean,work:()=>T):T{
      if(phase!==null||!current(false)||!allowed())throw Error('Four-region native writer unavailable');
      phase=op;control=true;
      try{
        const out=raw.transaction(()=>{
          if(!current(true)||!allowed()||op==='resume'&&!coldExact(raw))throw Error('Four-region native phase no longer current');
          const result=work();
          if(result!==null&&(typeof result==='object'||typeof result==='function')&&'then' in (result as object))
            throw Error('Four-region writer cannot escape its native transaction');
          if(!current(true)||!allowed())throw Error('Four-region selected ownership changed before commit');
          return result;
        });
        if(!current(false))throw Error('Four-region native commit outcome uncertain');
        return out;
      }finally{phase=null;control=false;casTable=null;used=false;terrainStage=false;}
    }
    function casCross(before:string,after:string,command:unknown){
      if(phase!=='cross'||casTable!==null||used||terrainStage||!current(true)||before===after||
         !hasDawnCreekKilnArchiveExactCrossingJournalCas(before,after,command))return false;
      casTable=crossTable;used=true;
      try{return raw.run('UPDATE main.'+crossTable+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=? '+
        'AND installation=? AND dawn_room=? AND creek_room=? AND kiln_room=? AND archive_room=? AND body=?',
        [after,scope.worldSaveId,scope.saveEpoch,scope.ownerId,scope.installation,scope.dawnRoomId,scope.creekRoomId,
         scope.kilnRoomId,scope.archiveRoomId,before]).changes===1&&current(true);}
      finally{casTable=null;}
    }
    function casBusiness(before:string,after:string,command:unknown){
      if(phase!=='chapter'||casTable!==null||used||terrainStage||!current(true)||before===after||
        !hasDckaBusinessExactCas(scope,before,after,command))return false;
      casTable=businessTable;used=true;
      const identity=JSON.stringify([scope.worldSaveId,scope.saveEpoch,scope.ownerId,scope.installation,
        scope.dawnRoomId,scope.creekRoomId,scope.kilnRoomId,scope.archiveRoomId]);
      try{return raw.run('UPDATE main.'+businessTable+' SET body=? WHERE slot=1 AND scope=? AND body=?',
        [after,identity,before]).changes===1&&current(true);}
      finally{casTable=null;}
    }
    function withTerrainStage<T>(work:()=>T):T{
      if(phase!=='chapter'||casTable!==null||used||terrainStage||!current(true))throw Error('Four-region actual terrain stage unavailable');
      terrainStage=true;
      try{return work();}finally{terrainStage=false;}
    }
    function closeTerminal(){
      if(phase!==null||native===null||!current(false)||
        raw.get('SELECT state FROM main.'+marker+' WHERE slot=1 AND installation=? AND owner_id=?',
          [scope.installation,scope.ownerId])?.state!=='terminal')return false;
      try{
        native.close();native=null;
        if(!samePath()||!clean()||!ownerCurrent())return false;
        privateOriginalDawnCreekKilnArchiveFileLeases.delete(k);
        privateOriginalDawnCreekKilnArchivePathLeases.delete(file);
        return true;
      }catch{gate!.held=true;return false;}
    }
    if(!current(false)||!choosing())throw Error('Four-region native writer not positively bound');
    return Object.freeze({raw,db,physical,current,run,casCross,casBusiness,withTerrainStage,closeTerminal,hold(){gate.held=true;}});
  }catch(error){
    if(touched){if(gateRef)gateRef.held=true;}
    else if(privateOriginalDawnCreekKilnArchivePathLeases.get(file)===lease)privateOriginalDawnCreekKilnArchivePathLeases.delete(file);
    throw error;
  }
}

/** Exact five-room owner source. Existing formats cannot select this inode. */
export async function openOriginalDawnCreekOrchardSugarNativeRoot(input:import('./r2_original_dawn_creek_orchard_sugar_private_file.ts').DawnCreekOrchardSugarDriverInput,
    ticket:object){
  const {consumeDawnCreekOrchardSugarDriverSelection}=await import('./r2_original_dawn_creek_orchard_sugar_private_file.ts');
  if(!consumeDawnCreekOrchardSugarDriverSelection(ticket,input))throw Error('Original supply-journey native file construction is not current');
  const {readOriginalDawnCreekOrchardSugarOwner,ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_BASENAME}=
    await import('../auth/r2_original_dawn_creek_orchard_sugar_owner.ts');
  const {DAWN_CREEK_ORCHARD_SUGAR_CROSSING_TABLE:crossTable,hasDawnCreekOrchardSugarExactCrossingJournalCas}=
    await import('./r2_dawn_creek_orchard_sugar_crossing_journal.ts');
  const {DCOS_BUSINESS_TABLE:businessTable,dcosBusinessScopeText,hasDcosBusinessExactCas}=await import('./r2_dawn_creek_orchard_sugar_business_journal.ts');
  const {SUPPLY_FREIGHT_TABLE:freightTable,hasSupplyFreightExactCas}=await import('./r2_dawn_creek_orchard_sugar_freight.ts');
  const {isDawnCreekOrchardSugarChoiceNonce}=await import('../../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts');
  const {path:file,mode,owner,scope,choosing,markTouched,readSelectedTerminal}=input;
  const source=readOriginalDawnCreekOrchardSugarOwner(owner),uidGetter=process.getuid;
  if(!source||!source.current()||!choosing()||source.scope!==scope.scope||source.ownerId!==scope.ownerId||
     source.bindingDigest!==scope.bindingDigest||source.edition!==scope.edition||source.format!==scope.format||
     source.dawnRoomId!==scope.dawnRoomId||source.creekRoomId!==scope.creekRoomId||source.orchardRoomId!==scope.orchardRoomId||
     source.ferryRoomId!==scope.ferryRoomId||source.sugarRoomId!==scope.sugarRoomId||source.worldSaveId!==scope.worldSaveId||
     source.saveEpoch!==scope.saveEpoch||!isDawnCreekOrchardSugarChoiceNonce(scope.installation)||typeof uidGetter!=='function'||
     process.platform==='win32'||!isAbsolute(file)||basename(file)!==ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_BASENAME||
     (mode!=='create'&&mode!=='reopen')||!Number.isInteger(fsConstants.O_NOFOLLOW)||fsConstants.O_NOFOLLOW===0)
    throw Error('Original supply-journey requires explicitly selected local owner-only native file');
  const ownerCurrent=()=>readOriginalDawnCreekOrchardSugarOwner(owner)===source&&source.current();
  const engine=process.getBuiltinModule('node:sqlite') as unknown as {
    DatabaseSync:new(path:string,opts?:{open?:boolean;readOnly?:boolean;allowExtension?:boolean})=>NodeSqliteDb;
    constants?:Record<string,number>;
  }|undefined;
  const auth=originalOrdinaryNativeAuthorizer(),readCodes=originalOwn711TerminalReadCodes(),e=engine?.constants;
  if(!engine||!auth||!readCodes||!e||!['SQLITE_CREATE_INDEX','SQLITE_CREATE_TABLE','SQLITE_CREATE_VIEW','SQLITE_FUNCTION']
    .every(k=>Number.isInteger(e[k])))throw Error('Original supply-journey requires actual Node SQLite native authorizer');
  const probe=new engine.DatabaseSync(':memory:',{open:false,allowExtension:false});
  if(!Object.getOwnPropertyDescriptor(probe,'isTransaction')?.get)throw Error('Original supply-journey native SQLite phase unavailable');
  const parent=realpathSync(dirname(file)),uid=BigInt(uidGetter());
  if(join(parent,basename(file))!==file||pathToFileURL(file).hostname!=='')
    throw Error('Original supply-journey selected path is not canonical/local');
  const parentIdentity=lstatSync(parent,{bigint:true});
  const sameParent=()=>{
    const d=lstatSync(parent,{bigint:true});
    return d.isDirectory()&&d.ino!==0n&&d.ino===parentIdentity.ino&&d.dev===parentIdentity.dev&&d.uid===uid&&(d.mode&0o077n)===0n;
  };
  const clean=()=>['-wal','-shm','-journal'].every(s=>lstatSync(file+s,{throwIfNoEntry:false})===undefined);
  if(!sameParent()||!clean()||!choosing()||privateOriginalDawnCreekOrchardSugarPathLeases.has(file))
    throw Error('Original supply-journey private path is not currently available');
  let native:NodeSqliteDb|null=null,touched=false,key:string|null=null;
  const lease=Object.freeze({retained:()=>native});
  privateOriginalDawnCreekOrchardSugarPathLeases.set(file,lease);
  let gateRef:OriginalOrdinaryAdapterControl|null=null;
  const physicalKey=(device:bigint,inode:bigint)=>JSON.stringify([String(device),String(inode)]);
  const touch=()=>{
    if(touched||!choosing())return false;
    touched=true;return markTouched()&&choosing();
  };
  try{
    if(mode==='create'){
      if(!sameParent()||!clean()||!touch())throw Error('Original supply-journey creation authority lost before physical touch');
      const fd=openSync(file,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|fsConstants.O_NOFOLLOW,0o600);
      try{
        const f=fstatSync(fd,{bigint:true});
        if(!f.isFile()||f.ino===0n||f.nlink!==1n||f.uid!==uid||(f.mode&0o077n)!==0n||f.size!==0n)
          throw Error('Original supply-journey exclusive creation not proved');
        key=physicalKey(f.dev,f.ino);
        if(privateOriginalDawnCreekOrchardSugarFileLeases.has(key))throw Error('Original supply-journey physical inode already leased');
        privateOriginalDawnCreekOrchardSugarFileLeases.set(key,lease);
      }finally{closeSync(fd);}
    }
    const first=lstatSync(file,{bigint:true}),k=physicalKey(first.dev,first.ino);
    const physical=Object.freeze({device:String(first.dev),inode:String(first.ino)});
    const samePath=()=>{
      try{
        const f=lstatSync(file,{bigint:true});
        return sameParent()&&f.isFile()&&f.ino!==0n&&f.ino===first.ino&&f.dev===first.dev&&f.nlink===1n&&
          f.uid===uid&&(f.mode&0o077n)===0n&&realpathSync(file)===file;
      }catch{return false;}
    };
    const uri=(access:'ro'|'rw')=>{const u=pathToFileURL(file);u.searchParams.set('mode',access);return u.href;};
    const mainOnly=(raw:SqlConnection)=>{
      const a=raw.all('PRAGMA database_list',[]);
      return samePath()&&a.filter(r=>r.seq===0&&r.name==='main'&&r.file===file).length===1&&
        a.every(r=>r.seq===0&&r.name==='main'&&r.file===file||r.seq===1&&r.name==='temp'&&r.file==='')&&
        raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined;
    };
    const foreign=Object.freeze([V1_SWORD_SAVE_MARKER,originalOwn711FileMarker,...R2_PRIVATE_REGIONAL_MARKERS.filter(n=>
      !DAWN_CREEK_ORCHARD_SUGAR_TABLES.includes(n)&&n!==R2_PRIVATE_REGIONAL_WORKSHOP_MARKER)]);
    const slots=foreign.map(()=>'?').join(',');
    const coldExact=(raw:SqlConnection)=>choosing()&&mainOnly(raw)&&!originalOrdinaryPlayTagSeen(raw)&&!firstHuntGrowthFormatTagSeen(raw)&&
      raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
      raw.get('SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ('+slots+') OR tbl_name COLLATE NOCASE IN ('+
        slots+') LIMIT 1',[...foreign,...foreign])===undefined&&readSelectedTerminal(raw,physical)&&choosing()&&samePath();
    if(!samePath()||!clean()||!choosing()||(mode==='create'?key!==k||first.size!==0n:first.size===0n))
      throw Error('Original supply-journey save is not the exact chosen local inode');
    if(mode==='reopen'){
      if(privateOriginalDawnCreekOrchardSugarFileLeases.has(k))throw Error('Original supply-journey native file already selected');
      const fd=openSync(file,fsConstants.O_RDONLY|fsConstants.O_NOFOLLOW);
      try{
        const f=fstatSync(fd,{bigint:true}),b=Buffer.alloc(20);
        if(!f.isFile()||f.dev!==first.dev||f.ino!==first.ino||readSync(fd,b,0,20,0)!==20||
          !b.subarray(0,16).equals(Buffer.from('SQLite format 3\0','ascii'))||b[18]!==1||b[19]!==1||
          !samePath()||!clean()||!choosing())throw Error('Original supply-journey rollback-format inode is unconfirmed');
      }finally{closeSync(fd);}
      const check=new engine.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
      try{
        const reader=selfOpenedNodeSqliteConnection(check);
        if(Object.getPrototypeOf(check)!==auth.prototype||readOriginalNodeSqliteNativeTransactionActive(reader)!==false||
          reader.get('PRAGMA main.quick_check(1)',[])?.quick_check!=='ok'||!coldExact(reader))
          throw Error('Original supply-journey prior terminal source not proved read-only');
      }finally{check.close();}
      if(!samePath()||!clean()||!choosing()||privateOriginalDawnCreekOrchardSugarFileLeases.has(k)||!touch())
        throw Error('Original supply-journey authority lost before writable reopen');
      key=k;privateOriginalDawnCreekOrchardSugarFileLeases.set(k,lease);
    }
    if(!touched||!choosing()||!samePath()||!clean()||privateOriginalDawnCreekOrchardSugarFileLeases.get(k)!==lease)
      throw Error('Original supply-journey acquisition is no longer current');
    native=new engine.DatabaseSync(uri('rw'),{allowExtension:false});
    const raw=selfOpenedNodeSqliteConnection(native,originalDawnCreekOrchardSugarNativePhaseMode);
    const gate=originalDawnCreekOrchardSugarNativePhaseControls.get(raw);
    if(!gate||!hasOriginalNodeSqliteAdapter(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==false||
      Object.getPrototypeOf(native)!==auth.prototype||!choosing()||!samePath())
      throw Error('Original supply-journey did not acquire actual native exclusive writer');
    gateRef=gate;gate.ownPath=samePath;Object.freeze(raw);
    if(raw.get('PRAGMA main.locking_mode = EXCLUSIVE',[])?.locking_mode!=='exclusive'||
      !(mode==='reopen'?coldExact(raw):mainOnly(raw)&&raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])===undefined&&
        raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete')||!choosing())
      throw Error('Original supply-journey writable inode differs from sealed preflight');
    raw.exec('PRAGMA foreign_keys = ON; PRAGMA main.synchronous = FULL; PRAGMA temp_store = MEMORY');

    const c=auth.constants;
    const marker=R2_ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_MARKER,regional=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
    if(crossTable!==DAWN_CREEK_ORCHARD_SUGAR_TABLES[1]||businessTable!==DAWN_CREEK_ORCHARD_SUGAR_TABLES[2]||freightTable!==DAWN_CREEK_ORCHARD_SUGAR_TABLES[4])
      throw Error('Supply-journey exact ledger names drifted');
    type Use='install'|'resume'|'admit'|'cross'|'chapter'|'capture';
    let phase:Use|null=null,control=false,casTable:string|null=null,terrainStage=false;
    const used=new Set<string>();
    const reads=new Set([...originalOwn711TerminalPragmas,'query_only','trusted_schema']);
    const tables=new Set(['schema_migrations','users','rooms','user_sessions','room_players','room_chunks','ai_alchemy_recipes',
      'ai_item_instances','room_events','sqlite_sequence','room_systems_state','room_chunk_roofs','room_world_state',
      'room_runtime_state','player_equipment_state','npcs',regional,...DAWN_CREEK_ORCHARD_SUGAR_TABLES]);
    const installInsert=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','schema_migrations','users','rooms','room_events',
      'room_chunks','room_chunk_roofs','room_world_state','npcs',regional,...DAWN_CREEK_ORCHARD_SUGAR_TABLES]);
    const installUpdate=new Set(['sqlite_master','sqlite_schema','sqlite_sequence','room_chunks','room_chunk_roofs','room_world_state']);
    const terrainTables=new Set(['room_chunks','room_chunk_roofs','room_world_state']);
    const saveTables=new Set(['room_players','player_equipment_state']);
    const indexNames=new Set(['idx_rooms_status_access','idx_rooms_owner','idx_room_players_user','idx_room_chunks_updated',
      'idx_ai_alchemy_recipes_craft_count','idx_ai_item_instances_owner','idx_ai_item_instances_recipe','idx_user_sessions_user','idx_room_events_room_tick']);
    const profileCols=new Set(['inventory_json','updated_at','level','exp','hp','pos_x','pos_y','pos_z','dir','held_item_id','talent_json']);
    const markerCols=new Set(['state','boot','terminal']);
    const actorCols=new Set(['role','joined_at','last_seen_at','snapshot_blob']);
    auth.install.call(native,(action,a,b,database,origin)=>{
      const table=a?.toLowerCase()??'';
      if(action===c.SQLITE_TRANSACTION||action===c.SQLITE_SAVEPOINT)
        return origin===null&&control&&phase!==null&&gate.nativeControlSource?.()===true?c.SQLITE_OK:c.SQLITE_DENY;
      if(action===c.SQLITE_PRAGMA)return origin===null&&((b===null&&reads.has(table))||originalOwn711MetadataPragmas.has(table))?
        c.SQLITE_OK:c.SQLITE_DENY;
      if(readCodes.has(action)&&!(action===e.SQLITE_FUNCTION&&['load_extension','writefile','readfile'].includes(b?.toLowerCase()??'')))
        return c.SQLITE_OK;
      if(phase===null||database!=='main'||gate.held)return c.SQLITE_DENY;
      if(phase==='install'){
        if(action===e.SQLITE_CREATE_TABLE&&origin===null&&tables.has(table))return c.SQLITE_OK;
        if(action===e.SQLITE_CREATE_INDEX&&origin===null&&(indexNames.has(table)||
          table.startsWith('sqlite_autoindex_')&&b!==null&&tables.has(b)))return c.SQLITE_OK;
        if(action===e.SQLITE_CREATE_VIEW&&origin===null&&table==='v_public_rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_CREATE_TRIGGER&&origin===null&&table==='trg_rooms_status_change'&&b==='rooms')return c.SQLITE_OK;
        if(action===c.SQLITE_INSERT&&installInsert.has(table)&&
          (origin===null||origin==='trg_rooms_status_change'&&(table==='room_events'||table==='sqlite_sequence')))return c.SQLITE_OK;
        if(action===c.SQLITE_UPDATE&&origin===null&&(installUpdate.has(table)||(table==='rooms'&&b==='status')||
          (table==='users'&&b==='inventory_json')))return c.SQLITE_OK;
      }
      if(origin!==null)return c.SQLITE_DENY;
      const change=action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE;
      if((phase==='install'||phase==='resume'||phase==='capture')&&action===c.SQLITE_UPDATE&&
        table===marker&&b!==null&&markerCols.has(b))return c.SQLITE_OK;
      if(phase==='capture'){
        if((terrainTables.has(table)&&change)||(table==='npcs'&&action===c.SQLITE_UPDATE&&b==='state_json'))return c.SQLITE_OK;
        if(table==='room_systems_state'&&(action===c.SQLITE_INSERT||action===c.SQLITE_UPDATE&&
          (b==='day_index'||b==='settled_json'||b==='key_count'||b==='saved_at')))return c.SQLITE_OK;
        if(action===c.SQLITE_UPDATE&&b==='body'&&(table==='r2_dcos_origin_residents_v1'||
          table==='r2_dcos_orchard_crop_cut_v1'||table==='r2_dcos_sugar_exposure_v1'))return c.SQLITE_OK;
      }
      if(phase==='chapter'){
        if(terrainStage&&terrainTables.has(table)&&change)return c.SQLITE_OK;
        if(action===c.SQLITE_UPDATE&&(table==='users'&&(b==='inventory_json'||b==='updated_at')||
          table==='r2_dcos_sugar_slots_v1'&&(b==='revision'||b==='lot')||
          (table==='r2_dcos_sugar_oven_v1'||table==='r2_dcos_orchard_k_slot_v1')&&(b==='state'||b==='lot')))return c.SQLITE_OK;
      }
      if(phase==='capture'||phase==='admit'||phase==='cross'){
        if(action===c.SQLITE_UPDATE&&(table==='users'&&b!==null&&profileCols.has(b)||table==='rooms'&&b==='world_tick'||
          table==='room_players'&&b!==null&&actorCols.has(b)))return c.SQLITE_OK;
        if(saveTables.has(table)&&(table!=='room_players'||phase!=='capture')&&action===c.SQLITE_INSERT||
          table==='player_equipment_state'&&action===c.SQLITE_UPDATE)return c.SQLITE_OK;
      }
      if((phase==='chapter'||phase==='cross')&&casTable===table&&b==='body'&&action===c.SQLITE_UPDATE)return c.SQLITE_OK;
      return c.SQLITE_DENY;
    });
    privateOriginalDawnCreekOrchardSugarNativeRoots.add(raw);
    const db=new SqliteDb(raw);
    function current(active:boolean){
      try{
        return ownerCurrent()&&native!==null&&privateOriginalDawnCreekOrchardSugarPathLeases.get(file)===lease&&
          privateOriginalDawnCreekOrchardSugarFileLeases.get(k)===lease&&privateOriginalDawnCreekOrchardSugarNativeRoots.has(raw)&&
          gate!.nativePhase(active)&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&mainOnly(raw)&&
          raw.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='delete'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===2&&raw.get('PRAGMA foreign_keys',[])?.foreign_keys===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&raw.get('PRAGMA read_uncommitted',[])?.read_uncommitted===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&gate!.nativePhase(active)&&samePath()&&ownerCurrent();
      }catch{return false;}
    }
    function run<T>(op:Use,allowed:()=>boolean,work:()=>T):T{
      if(phase!==null||!current(false)||!allowed())throw Error('Supply-journey native writer unavailable');
      phase=op;control=true;
      try{
        const out=raw.transaction(()=>{
          if(!current(true)||!allowed()||op==='resume'&&!coldExact(raw))throw Error('Supply-journey native phase no longer current');
          const result=work();
          if(result!==null&&(typeof result==='object'||typeof result==='function')&&'then' in (result as object))
            throw Error('Supply-journey writer cannot escape its native transaction');
          if(!current(true)||!allowed())throw Error('Supply-journey selected ownership changed before commit');
          return result;
        });
        if(!current(false))throw Error('Supply-journey native commit outcome uncertain');
        return out;
      }finally{phase=null;control=false;casTable=null;used.clear();terrainStage=false;}
    }
    function casCross(before:string,after:string,command:unknown){
      if(phase!=='cross'||casTable!==null||used.has(crossTable)||terrainStage||!current(true)||before===after||
         !hasDawnCreekOrchardSugarExactCrossingJournalCas(before,after,command))return false;
      casTable=crossTable;used.add(crossTable);
      try{return raw.run('UPDATE main.'+crossTable+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=? '+
        'AND installation=? AND dawn_room=? AND creek_room=? AND orchard_room=? AND ferry_room=? AND sugar_room=? AND body=?',
        [after,scope.worldSaveId,scope.saveEpoch,scope.ownerId,scope.installation,scope.dawnRoomId,scope.creekRoomId,
         scope.orchardRoomId,scope.ferryRoomId,scope.sugarRoomId,before]).changes===1&&current(true);}
      finally{casTable=null;}
    }
    function casBusiness(before:string,after:string,command:unknown){
      if(phase!=='chapter'||casTable!==null||used.has(businessTable)||terrainStage||!current(true)||before===after||
        !hasDcosBusinessExactCas(scope,before,after,command))return false;
      casTable=businessTable;used.add(businessTable);
      const identity=dcosBusinessScopeText(scope);
      try{return raw.run('UPDATE main.'+businessTable+' SET body=? WHERE slot=1 AND scope=? AND body=?',
        [after,identity,before]).changes===1&&current(true);}
      finally{casTable=null;}
    }
    function casFreight(before:string,after:string,event:unknown){
      if((phase!=='chapter'&&phase!=='cross')||casTable!==null||used.has(freightTable)||terrainStage||!current(true)||before===after||
        (phase==='cross'?!used.has(crossTable):!used.has(businessTable))||!hasSupplyFreightExactCas(before,after,event))return false;
      casTable=freightTable;used.add(freightTable);
      try{return raw.run('UPDATE main.'+freightTable+' SET body=? WHERE slot=1 AND world_save=? AND save_epoch=? AND owner_id=? '+
        'AND installation=? AND body=?',[after,scope.worldSaveId,scope.saveEpoch,scope.ownerId,scope.installation,before]).changes===1&&current(true);}
      finally{casTable=null;}
    }
    function withTerrainStage<T>(work:()=>T):T{
      if(phase!=='chapter'||casTable!==null||used.size!==0||terrainStage||!current(true))throw Error('Supply-journey actual terrain stage unavailable');
      terrainStage=true;
      try{return work();}finally{terrainStage=false;}
    }
    function closeTerminal(){
      if(phase!==null||native===null||!current(false)||
        raw.get('SELECT state FROM main.'+marker+' WHERE slot=1 AND installation=? AND owner_id=?',
          [scope.installation,scope.ownerId])?.state!=='terminal')return false;
      try{
        native.close();native=null;
        if(!samePath()||!clean()||!ownerCurrent())return false;
        privateOriginalDawnCreekOrchardSugarFileLeases.delete(k);
        privateOriginalDawnCreekOrchardSugarPathLeases.delete(file);
        return true;
      }catch{gate!.held=true;return false;}
    }
    if(!current(false)||!choosing())throw Error('Supply-journey native writer not positively bound');
    return Object.freeze({raw,db,physical,current,run,casCross,casBusiness,casFreight,withTerrainStage,closeTerminal,hold(){gate.held=true;}});
  }catch(error){
    if(touched){if(gateRef)gateRef.held=true;}
    else if(privateOriginalDawnCreekOrchardSugarPathLeases.get(file)===lease)privateOriginalDawnCreekOrchardSugarPathLeases.delete(file);
    throw error;
  }
}

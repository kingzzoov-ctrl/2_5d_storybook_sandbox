/**
 * 炼金配方库的 SQLite 实现(WS-FND-246)。
 *
 * 作用:让「首次合成之后路线固定」跨重启成立。内存实现(`MemoryRecipeStore`)一重启就归零,
 * 同一材料组合会再烧一次 LLM,还可能换成另一件、丢掉首发现者。
 *
 * 复用 `cache.ts` 的 `SQLITE_DDL` 与 `SQL_UPSERT_RECIPE` / `SQL_BUMP_COUNT` / `SQL_GET_RECIPE`,
 * 表名就是 `alchemy_recipe`,不另起一份 SQL:
 *   - `put` 走 UPSERT:同 hash 已有行时只让 `craft_count` 加一,首发现者的名字 / 类别 / schema / 时间一概保留;
 *     单条语句完成,不存在「先查后插」的竞态窗口。新行的 `craft_count` 恒为 1(SQL 里写死),传入值不参与。
 *   - `bumpCount` 是单条 `craft_count = craft_count + 1`,多个连接交错也不丢计数。
 *
 * ## 建表时机:构造不碰库,第一次写才就地补表
 * 生产装配会把这个库和别的存储挂在同一个连接上,而装配后的库表数是被套件钉死的(WS-FND-165 / 156 / 168)。
 * 所以:
 *   - 构造函数不建表、不写库,装配一个配方库不改变库里的表数;
 *   - `get` 遇到表不存在按「未命中」返回,且不建表(读口不顺手建表,先例 168);
 *   - `put` / `bumpCount` 第一次才 `CREATE TABLE IF NOT EXISTS`(先例 156「第一次发放才就地补表」),此后不再发 DDL;
 *   - 只建配方表与它的两个索引;`SQLITE_DDL` 里的 `alchemy_dew_usage` 属于另一个存储,这里不建。
 *
 * `get` 判表缺失的办法:**捕获「no such table: alchemy_recipe」这一种错误**,不先查 `sqlite_master`。
 * 选它的理由:热路径上少一条查询;且「先查后读」本身有窗口,捕获错误没有。
 * 只匹配本表名,别的表缺失、锁冲突、no such column、磁盘错误等一律原样抛出,不当成「没命中」。
 *
 * 读出必须校验、不静默:`get` 返回 `undefined` 会被上层当成「未知路线」再烧一次 LLM,而 `put` 又不覆盖旧行,
 * 于是坏行永远修不好、每次都重烧;原样返回坏数据则会让「已知路线」发出一件残缺的东西。
 * 所以任何一列缺失、类型不对、JSON 坏掉、类别不在枚举里,都抛出带 recipe_hash 与列名的错误。
 * `put` 对入参做同一套校验(先于建表),坏行进不了库(进了就永远覆盖不掉)。
 *
 * 依赖倒置:连接形状在本文件自己声明(`RecipeSqlConnection`),`db/driver.sqlite.ts` 的 `SqlConnection`
 * 结构上满足它;不 import `db/`,alchemy 不凭空多一条 `alchemy→db` 依赖边。
 *
 * 连接的 PRAGMA(WAL / busy_timeout)由持有连接的一方配置;跨进程共用同一文件时需要它设置 busy_timeout。
 */

import { SQLITE_DDL, SQL_BUMP_COUNT, SQL_GET_RECIPE, SQL_UPSERT_RECIPE, type RecipeKey, type RecipeStore } from './cache.ts';
import { AlchemyCategory, type AlchemyRecipeRow } from '../../../shared/types/alchemy.ts';

/** 本模块需要的最小同步连接形状。 */
export interface RecipeSqlConnection {
  exec(sql: string): void;
  all(sql: string, params: readonly unknown[]): Record<string, unknown>[];
  get(sql: string, params: readonly unknown[]): Record<string, unknown> | undefined;
  run(sql: string, params: readonly unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

const CATEGORIES: ReadonlySet<string> = new Set(Object.values(AlchemyCategory));

const TEXT_COLUMNS = ['discoverer_name', 'item_name', 'item_category', 'llm_schema_json'] as const;

/** 配方表与它的索引;不含 `alchemy_dew_usage`(别的存储的表)。 */
const RECIPE_DDL: readonly string[] = SQLITE_DDL.filter((sql) => sql.includes('alchemy_recipe'));

/** 只读两列、不读 schema 大字段;按 created_at、recipe_hash 升序 ⇒ 列出顺序确定(WS-FND-253)。 */
const SQL_RECIPE_KEYS = 'SELECT recipe_hash, created_at FROM alchemy_recipe ORDER BY created_at ASC, recipe_hash ASC';

/**
 * SQLite 报「表不存在」的文本(已在 node:sqlite 上验证;better-sqlite3 未验证),只认本表。
 * 本模块的 SQL 都不带库名前缀,文本恒为 `no such table: alchemy_recipe`;
 * `\b` 防止把 `alchemy_recipe_xxx` 之类别的表当成本表。
 */
const NO_RECIPE_TABLE = /no such table: alchemy_recipe\b/;

function isNoRecipeTable(e: unknown): boolean {
  return e instanceof Error && NO_RECIPE_TABLE.test(e.message);
}

function corrupt(hash: string, column: string, why: string): Error {
  return new Error(`配方库行损坏:recipe_hash=${hash} 列 ${column} ${why}`);
}

/** 读出与写入共用的校验:通过则返回规范形状的行,否则抛带 recipe_hash 与列名的错误。 */
function checkedRow(hash: string, raw: Record<string, unknown>): AlchemyRecipeRow {
  for (const column of TEXT_COLUMNS) {
    const v = raw[column];
    if (v === undefined) throw corrupt(hash, column, '缺失');
    if (typeof v !== 'string') throw corrupt(hash, column, `不是文本(实际 ${typeof v})`);
  }
  const category = raw.item_category as string;
  if (!CATEGORIES.has(category)) throw corrupt(hash, 'item_category', `不在类别枚举内:${category}`);

  const schemaJson = raw.llm_schema_json as string;
  let parsed: unknown;
  try {
    parsed = JSON.parse(schemaJson);
  } catch (e) {
    throw corrupt(hash, 'llm_schema_json', `不是合法 JSON(${e instanceof Error ? e.message : String(e)})`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw corrupt(hash, 'llm_schema_json', '不是 JSON 对象');
  }

  const count = raw.craft_count;
  if (count === undefined) throw corrupt(hash, 'craft_count', '缺失');
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
    throw corrupt(hash, 'craft_count', `不是正整数:${String(count)}`);
  }

  const createdAt = raw.created_at;
  if (createdAt === undefined) throw corrupt(hash, 'created_at', '缺失');
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw corrupt(hash, 'created_at', `不是有限数:${String(createdAt)}`);
  }

  return {
    recipe_hash: hash,
    discoverer_name: raw.discoverer_name as string,
    item_name: raw.item_name as string,
    item_category: category as AlchemyCategory,
    llm_schema_json: schemaJson,
    craft_count: count,
    created_at: createdAt,
  };
}

export class SqliteRecipeStore implements RecipeStore {
  private conn: RecipeSqlConnection;
  private tableReady: boolean;

  /** 不建表、不写库:装配一个配方库不改变库里的表数。 */
  constructor(conn: RecipeSqlConnection) {
    this.conn = conn;
    this.tableReady = false;
  }

  get(hash: string): AlchemyRecipeRow | undefined {
    let r: Record<string, unknown> | undefined;
    try {
      r = this.conn.get(SQL_GET_RECIPE, [hash]);
    } catch (e) {
      if (isNoRecipeTable(e)) return undefined;
      throw e;
    }
    return r === undefined ? undefined : checkedRow(hash, r);
  }

  put(row: AlchemyRecipeRow): void {
    const r = checkedRow(row.recipe_hash, { ...row });
    this.ensureTable();
    this.conn.run(SQL_UPSERT_RECIPE, [r.recipe_hash, r.discoverer_name, r.item_name, r.item_category, r.llm_schema_json, r.created_at]);
  }

  /** 表缺失时先就地补表再累加:没有行可加,与 `MemoryRecipeStore` 对不存在的 hash 同口径(无返回、不抛、不建行)。 */
  bumpCount(hash: string): void {
    this.ensureTable();
    this.conn.run(SQL_BUMP_COUNT, [hash]);
  }

  /**
   * 列出全部配方的键(WS-FND-253):只读两列,不读 schema 大字段,不建表。
   * 表缺失按「没有配方」返回空数组(与 `get` 的未命中同口径,读口不顺手建表,先例 168);别的错误原样抛出。
   * 行的两列一旦类型不对就抛带 recipe_hash 的错,不静默丢行 ⇒ 不会因为一行坏数据让某件奇物悄悄「消失」。
   */
  recipeKeys(): readonly RecipeKey[] {
    let rows: Record<string, unknown>[];
    try {
      rows = this.conn.all(SQL_RECIPE_KEYS, []);
    } catch (e) {
      if (isNoRecipeTable(e)) return [];
      throw e;
    }
    return rows.map((r) => {
      const hash = r.recipe_hash;
      if (typeof hash !== 'string' || hash === '') throw corrupt(String(hash), 'recipe_hash', '不是非空文本');
      const at = r.created_at;
      if (typeof at !== 'number' || !Number.isFinite(at)) throw corrupt(hash, 'created_at', `不是有限数:${String(at)}`);
      return { recipe_hash: hash, created_at: at };
    });
  }

  /** 第一次写才补表(`IF NOT EXISTS`,库里已有则空转);成功后不再发 DDL。 */
  private ensureTable(): void {
    if (this.tableReady) return;
    for (const ddl of RECIPE_DDL) this.conn.exec(ddl);
    this.tableReady = true;
  }
}

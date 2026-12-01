/**
 * 炼金服务的生产装配(WS-FND-252):把「配方库落 SQLite」(246)与「LLM 客户端走环境变量」(247)接成一个 `AlchemyService`。
 *
 * ## 为什么要有这一层
 * 246、247、250 各自的套件都是绿的,但生产里没人 import 它们 ——
 * `WorldSim` 缺省仍是 `MemoryRecipeStore + StubLlmClient`,于是「首次合成之后路线固定」只在进程内成立,重启即忘,
 * 而且没有任何东西会红。本文件是那条缺失的接线,放在 `alchemy/` 里、由根文件 `index.ts` 调用:
 * 依赖方向是 `index → alchemy`(装配层依赖被装配者),alchemy 自己不 import `db/`。
 *
 * ## 为什么不 import `db/`
 * 连接以结构类型 `RecipeSqlConnection` 传进来(`db/driver.sqlite.ts` 的 `SqlConnection` 结构上满足它),
 * 由装配层从 `SqliteDb.connection()` 取;`db ↔ npc` 已有环,alchemy 不再凭空多一条 `alchemy → db`。
 *
 * ## 取舍
 * - 没有连接(内存模式 / 注入的 `MemoryDb`,它没有底层连接)⇒ 内存配方库:行为与接线前逐位相同,不碰库、不抛。
 * - LLM 三个必需环境变量缺任一 ⇒ Stub(确定性降级,不外呼);描述点名缺哪项,不含 key。
 * - 装配**零副作用**:不建表、不写库。`SqliteRecipeStore` 第一次 `put` 才就地建 `alchemy_recipe`
 *   (装配后的库表数被 WS-FND-165 / 156 / 168 钉着)。
 * - ⚠️ 已知行为:降级产物与 LLM 产物一样会被 `RecipeCache` 入库(`cache.ts` 的 `resolve` 不看 `degraded`)。
 *   接了真网关之后,一次网关故障产出的降级品也会被固定成「已知路线」。这不是本层引入的,也没有在这里改;见 GAME-VISION 的取舍。
 */
import { MemoryRecipeStore, type RecipeStore } from './cache.ts';
import { llmClientFromEnv, type LlmClientFromEnv } from './http_llm.ts';
import { createAlchemyService, type AlchemyService } from './index.ts';
import { createOddityResolver } from './oddity.ts';
import { SqliteRecipeStore, type RecipeSqlConnection } from './sqlite_store.ts';

export interface AlchemyAssemblyInput {
  /** 同步 SQL 连接;`null` = 没有库(内存模式 / 注入的内存库)⇒ 内存配方库。 */
  conn: RecipeSqlConnection | null;
  /** 环境变量(`ALCHEMY_LLM_*`);装配层传 `process.env`,测试传字面量。 */
  env: Readonly<Record<string, string | undefined>>;
}

export interface AlchemyAssembly {
  service: AlchemyService;
  /**
   * 与 `service` 同一个配方库实例。世界要用它做「已知路线」的**同步**命中(`AlchemyService` 没有读库口),
   * 所以装配层必须把它和 `service` 一起交给 `WorldSim`(`WorldSimOptions.alchemy` + `alchemyStore`):
   * 只给 `service` 不给它 ⇒ 世界没有已知路线,每次都走异步 `forge()`(WS-FND-248)。
   */
  recipes: RecipeStore;
  /** 配方库落在哪:`sqlite` = 关库重开后路线仍固定,`memory` = 进程退出即忘。 */
  store: 'sqlite' | 'memory';
  llm: LlmClientFromEnv;
}

export function assembleAlchemy(input: AlchemyAssemblyInput): AlchemyAssembly {
  const llm = llmClientFromEnv(input.env);
  const store: RecipeStore = input.conn === null ? new MemoryRecipeStore() : new SqliteRecipeStore(input.conn);
  return {
    /* ★ WS-FND-253:奇物解析器读的就是这个 `store`(同一个实例)⇒ 炼出来的奇物在库里一落地就能当材料。
       内存库 / SQLite 库都实现了 `recipeKeys`;解析器只读,不建表、不写库,装配仍零副作用。 */
    service: createAlchemyService({ store, llm: llm.client, allowDegrade: true, materials: createOddityResolver(store) }),
    recipes: store,
    store: input.conn === null ? 'memory' : 'sqlite',
    llm,
  };
}

/** 启动摘要里的炼金两行:配方库落在哪、LLM 是网关还是 Stub。绝不含 key(描述来自 `llmClientFromEnv`)。 */
export function alchemySummary(sqlite: boolean, env: Readonly<Record<string, string | undefined>>): string {
  const store = sqlite ? 'SQLite(首次合成后路线跨重启固定)' : '内存(进程退出即忘)';
  return `  炼金配方库:${store}\n  ${llmClientFromEnv(env).description}`;
}

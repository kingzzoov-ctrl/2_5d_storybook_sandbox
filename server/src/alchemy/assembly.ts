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
 * - LLM 三个必需环境变量缺任一 ⇒ Stub(不外呼);描述点名缺哪项,不含 key。本层不许降级,所以这时 AI 炼金每次都明确失败。
 * - 装配**零副作用**:不建表、不写库。`SqliteRecipeStore` 第一次 `put` 才就地建 `alchemy_recipe`
 *   (装配后的库表数被 WS-FND-165 / 156 / 168 钉着)。
 * - 降级(G73,2027-01-01 用户裁决):本层 `allowDegrade: false`,拿不到合格结果就失败,不入库、不发货、不扣料。
 *   `cache.ts` 的 `resolve` 仍不看 `degraded`:自己放开降级的调用方(`WorldSim` 缺省)照旧入库,改前已落库的降级配方也没有清。
 */
import { MemoryRecipeStore, type RecipeStore } from './cache.ts';
import { llmClientFromEnv, type LlmClientFromEnv } from './http_llm.ts';
import type { ForgeDiscoveryState } from './forge_jobs.ts';
import { createAlchemyService, type AlchemyService, type ForgeResult } from './index.ts';
import { createOddityResolver } from './oddity.ts';
import { SqliteRecipeStore, type RecipeSqlConnection } from './sqlite_store.ts';

export interface AlchemyAssemblyInput {
  /** 同步 SQL 连接;`null` = 没有库(内存模式 / 注入的内存库)⇒ 内存配方库。 */
  conn: RecipeSqlConnection | null;
  /** 环境变量(`ALCHEMY_LLM_*`);装配层传 `process.env`,测试传字面量。 */
  env: Readonly<Record<string, string | undefined>>;
}

export interface AlchemyAssembly {
  service: AlchemyService & { discoveryState?(): ForgeDiscoveryState };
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

const ALCHEMY_DRAIN_TIMEOUT_MS = 5_000;

export interface AlchemyDrainReport {
  /** drained 仅表示本装配的 forge Promise 已归来，不表示成功炼成或发货。 */
  readonly status: 'drained' | 'timed-out' | 'interrupted';
  /** 封口时仍无结果的作业数；网关已收到的请求无法由此撤销。 */
  readonly outstanding: number;
}

function createSqliteAlchemyLifecycle(conn: RecipeSqlConnection) {
  let phase: ForgeDiscoveryState = 'open';
  let outstanding = 0;
  let onIdle: (() => void) | undefined;
  let drain: Promise<AlchemyDrainReport> | undefined;

  const assertUnsealed = (): void => {
    if (phase === 'sealed' || phase === 'cutoff') throw new Error('炼金配方库已停止访问');
  };
  /* 只给配方库包这条同步连接。已经在跑的 SQLite 调用会先返回/抛错，
     seal 不跨进它的调用栈；之后的 DDL、读、写一概不触碰底层连接。 */
  const guardedConnection: RecipeSqlConnection = {
    exec: (sql) => { assertUnsealed(); conn.exec(sql); },
    all: (sql, params) => { assertUnsealed(); return conn.all(sql, params); },
    get: (sql, params) => { assertUnsealed(); return conn.get(sql, params); },
    run: (sql, params) => { assertUnsealed(); return conn.run(sql, params); },
  };

  const stopIntake = (): void => { if (phase === 'open') phase = 'draining'; };
  return {
    guardedConnection,
    assertUnsealed,
    discoveryState: (): ForgeDiscoveryState => phase,
    async forge(work: () => Promise<ForgeResult>): Promise<ForgeResult> {
      if (phase !== 'open') throw new Error('服务器正在停机，暂不登记新的炼金');
      outstanding += 1;
      try {
        return await work();
      } finally {
        outstanding -= 1;
        if (outstanding === 0) onIdle?.();
      }
    },
    stopIntake,
    drainAndSeal(): Promise<AlchemyDrainReport> {
      stopIntake();
      return drain ??= new Promise<AlchemyDrainReport>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const seal = (status: AlchemyDrainReport['status']): void => {
          if (phase !== 'draining') return;
          phase = status === 'drained' ? 'sealed' : 'cutoff';
          onIdle = undefined;
          if (timer !== undefined) clearTimeout(timer);
          resolve({ status, outstanding });
        };
        if (outstanding === 0) {
          seal('drained');
          return;
        }
        onIdle = () => seal('drained');
        try {
          timer = setTimeout(() => seal('timed-out'), ALCHEMY_DRAIN_TIMEOUT_MS);
        } catch {
          // 无法安排等待也必须先封口；不把尚在途的作业报成已完成。
          seal('interrupted');
        }
      });
    },
  };
}

const sqliteAlchemyLifecycles = new WeakMap<RecipeSqlConnection, ReturnType<typeof createSqliteAlchemyLifecycle>>();

function lifecycleFor(conn: RecipeSqlConnection) {
  const existing = sqliteAlchemyLifecycles.get(conn);
  if (existing !== undefined) return existing;
  const lifecycle = createSqliteAlchemyLifecycle(conn);
  sqliteAlchemyLifecycles.set(conn, lifecycle);
  return lifecycle;
}

/** 只停止已经装配到该连接的炼金。同步停收，返回供传输收尾后等待并封口的幂等函数。 */
export function beginSqliteAlchemyShutdown(conn: RecipeSqlConnection): (() => Promise<AlchemyDrainReport>) | null {
  const lifecycle = sqliteAlchemyLifecycles.get(conn);
  if (lifecycle === undefined) return null;
  lifecycle.stopIntake();
  return lifecycle.drainAndSeal;
}

export function assembleAlchemy(input: AlchemyAssemblyInput): AlchemyAssembly {
  const llm = llmClientFromEnv(input.env);
  const lifecycle = input.conn === null ? null : lifecycleFor(input.conn);
  const store: RecipeStore = lifecycle === null ? new MemoryRecipeStore() : new SqliteRecipeStore(lifecycle.guardedConnection);
  /* ★ WS-FND-253:奇物解析器与已知路线共同读取同一个 store，仍只在首次存配方时建表。 */
  const service = createAlchemyService({
    store,
    llm: lifecycle === null ? llm.client : {
      generateJson(prompt, schema) {
        // 在途的外呼可能晚回来；封口后只截住新的网关尝试，不假称撤销已送出的请求。
        lifecycle.assertUnsealed();
        return llm.client.generateJson(prompt, schema);
      },
    },
    allowDegrade: false,
    materials: createOddityResolver(store),
  });
  return {
    service: lifecycle === null ? service : {
      ...service,
      discoveryState: lifecycle.discoveryState,
      forge: (req) => lifecycle.forge(() => service.forge(req)),
    },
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

/**
 * `better-sqlite3` 的最小 ambient 类型声明(只写本仓真正用到的成员)。
 *
 * 为什么存在:`better-sqlite3` 是 `optionalDependency`,共享的 `node_modules` 里那份没有可解析的类型声明
 * (tsc 报 TS7016),没装这个包的机器上则报 TS2307。同一处 `import type { Database } from 'better-sqlite3'`
 * 在两种环境下错误码不同,而 `scripts/typecheck-baseline.json` 按「文件 + 错误码」记账,
 * 于是总数不变也会被判成「类型错误比基线增加 1 条」(2026-12-12 第六轮 `verify --all` 就是这样红的)。
 * 用户 2026-12-13 裁决:补 ambient 声明,不去动所有车道树共用的 `node_modules`。
 *
 * 范围:只覆盖 `driver.sqlite.ts#betterSqlite3Connection` 与 `SqlDb` 构造函数入参用到的成员
 * (`exec` / `prepare().all | get | run` / `transaction` / `close`)。要用别的成员(例如 `pragma`)时在这里补,
 * 不要写成 `any`。本文件只有类型,运行时从不 import 它,不影响 Node 22 / Node 24 的任何行为。
 */
declare module 'better-sqlite3' {
  export interface RunResult {
    changes: number;
    lastInsertRowid: number | bigint;
  }

  export interface Statement {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): RunResult;
  }

  export interface Database {
    exec(sql: string): this;
    prepare(sql: string): Statement;
    /** 返回的包装函数调用时开事务;嵌套时由 better-sqlite3 自动开 savepoint。 */
    transaction<F extends (...args: never[]) => unknown>(fn: F): F;
    close(): this;
  }
}

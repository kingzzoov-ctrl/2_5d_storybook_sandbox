/**
 * WS-FND-250 · `SqliteDb.connection()`:把底层 `SqlConnection` 交给「要自带表」的子系统(炼金配方库)。
 *
 * 背景:炼金配方库(`alchemy/cache.ts` 的 `RecipeStore`)是**同步**接口、要带参写入与读回,
 * 而装配层(`index.ts` 的 `createHost`)手里只有 `DbLike` / `SqliteDb`,`SqliteDb.conn` 是 private、`DbLike` 没有带参 `run`。
 * 不交出连接,配方库要么另开第二条连接(同一个文件两条连接 ⇒ 写锁争用,`:memory:` 下甚至是**另一个库**),
 * 要么在 `DbLike` 里为它凭空加方法。⇒ 交出**同一条**连接,是唯一不开新口子、也不分叉的做法。
 *
 * 守的是:
 *   1 形状:交出来的就是 `SqlConnection`(exec / all / get / run / transaction 都在)
 *   2 同一条:经 `connection()` 写的,`SqliteDb` 自己读得到;反之亦然(不是另开的连接)
 *   3 稳定:每次调用交出同一个对象(不是每次包一层新的)
 *   4 隔离:两个库实例各有各的连接,不会因为共用模块级状态而串库
 *   5 零副作用:调用它不建表、不写库 ⇒ 装配后的库表数不变(WS-FND-165 / 156 / 168 钉着表数)
 *   6 落盘:文件库里经它写的行,关库重开后仍在(它确实是那份文件的连接)
 *
 * 运行:`tsx tests/WS-FND-250-sqlitedb-connection.test.ts`(Node 22 不能直接跑 .ts)
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';

test('FND250-1 形状:交出的是 SqlConnection(exec / all / get / run / transaction)', () => {
  const db = openNodeSqlite(':memory:');
  const c = db.connection();
  for (const m of ['exec', 'all', 'get', 'run', 'transaction'] as const) {
    eq(typeof c[m], 'function', `connection().${m} 是函数`);
  }
  db.close();
});

test('FND250-2 同一条连接:经它写的 SqliteDb 读得到,经 SqliteDb 写的它读得到', () => {
  const db = openNodeSqlite(':memory:');
  const c = db.connection();
  c.exec('CREATE TABLE t250 (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  const w = c.run('INSERT INTO t250 (k, v) VALUES (?, ?)', ['甲', 7]);
  eq(w.changes, 1, '带参写入影响 1 行');
  eq(db.raw<{ v: number }>('SELECT v FROM t250 WHERE k = ?', ['甲']), [{ v: 7 }], 'SqliteDb 读得到连接写的行');

  db.exec('CREATE TABLE u250 (k TEXT PRIMARY KEY)');
  db.raw('SELECT 1', []);
  eq(c.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", ['u250']), { name: 'u250' }, '连接读得到 SqliteDb 建的表');
  db.close();
});

test('FND250-3 稳定:每次调用交出同一个对象', () => {
  const db = openNodeSqlite(':memory:');
  ok(db.connection() === db.connection(), '两次调用 === 同一个对象');
  db.close();
});

test('FND250-4 隔离:两个库实例各有各的连接,写一个不串到另一个', () => {
  const a = openNodeSqlite(':memory:');
  const b = openNodeSqlite(':memory:');
  ok(a.connection() !== b.connection(), '两个实例的连接不是同一个对象');
  a.connection().exec('CREATE TABLE only_a250 (k TEXT)');
  eq(b.connection().all("SELECT name FROM sqlite_master WHERE name = 'only_a250'", []), [], '另一个库里没有那张表');
  a.close();
  b.close();
});

test('FND250-5 零副作用:调用 connection() 与读 sqlite_master 都不建表、不改表数', () => {
  const db = openNodeSqlite(':memory:');
  db.bootstrap(1_700_000_000_000);
  const before = db.tableNames().slice();
  eq(before.length, 9, '前提:bootstrap 之后是 9 张表');
  const c = db.connection();
  c.all('SELECT 1 AS one', []);
  eq(db.tableNames().slice(), before, '★ 交出连接并读一次之后,表集合逐项不变');
  db.close();
});

test('FND250-6 落盘:文件库里经连接写的行,关库重开后仍在', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ws250-'));
  try {
    const path = join(dir, 'x.db');
    const first = openNodeSqlite(path);
    first.connection().exec('CREATE TABLE persist250 (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    first.connection().run('INSERT INTO persist250 (k, v) VALUES (?, ?)', ['路线', '固定']);
    first.close();

    const second = openNodeSqlite(path);
    eq(second.connection().get('SELECT v FROM persist250 WHERE k = ?', ['路线']), { v: '固定' }, '重开后读回同一行');
    second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FND250-7 带参读:all / get 按绑定参数过滤(忽略参数会读出全部行)', () => {
  const db = openNodeSqlite(':memory:');
  const c = db.connection();
  c.exec('CREATE TABLE r250 (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  for (const [k, v] of [['甲', 1], ['乙', 2], ['丙', 3]] as const) c.run('INSERT INTO r250 (k, v) VALUES (?, ?)', [k, v]);
  eq(c.all('SELECT k FROM r250 WHERE v >= ? ORDER BY k', [2]).length, 2, 'all 按参数过滤出 2 行');
  eq(c.all('SELECT k FROM r250 WHERE k = ?', ['不存在']), [], 'all 参数没命中 ⇒ 空数组');
  eq(c.get('SELECT v FROM r250 WHERE k = ?', ['乙']), { v: 2 }, 'get 按参数取到对应那一行');
  eq(c.get('SELECT v FROM r250 WHERE k = ?', ['不存在']), undefined, 'get 参数没命中 ⇒ undefined');
  db.close();
});

test('FND250-8 run 回报真实影响行数:改 2 行 = 2、删 0 行 = 0、冲突插入抛错', () => {
  const db = openNodeSqlite(':memory:');
  const c = db.connection();
  c.exec('CREATE TABLE w250 (k TEXT PRIMARY KEY, g INTEGER NOT NULL)');
  c.run('INSERT INTO w250 (k, g) VALUES (?, ?)', ['甲', 1]);
  c.run('INSERT INTO w250 (k, g) VALUES (?, ?)', ['乙', 1]);
  c.run('INSERT INTO w250 (k, g) VALUES (?, ?)', ['丙', 2]);
  eq(c.run('UPDATE w250 SET g = ? WHERE g = ?', [9, 1]).changes, 2, '改 2 行 ⇒ changes = 2');
  eq(c.run('DELETE FROM w250 WHERE k = ?', ['不存在']).changes, 0, '删不存在的 ⇒ changes = 0');
  eq(c.all('SELECT k FROM w250 WHERE g = ? ORDER BY k', [9]).map((r) => r.k), ['乙', '甲'], '改动确实落到那 2 行');
  let threw = false;
  try {
    c.run('INSERT INTO w250 (k, g) VALUES (?, ?)', ['甲', 5]);
  } catch {
    threw = true;
  }
  ok(threw, '主键冲突的插入抛错,不被吞');
  db.close();
});

test('FND250-9 transaction:成功提交、抛错回滚且原样重抛、嵌套内层回滚不带走外层', () => {
  const db = openNodeSqlite(':memory:');
  const c = db.connection();
  c.exec('CREATE TABLE x250 (k TEXT PRIMARY KEY)');
  const keys = (): unknown[] => c.all('SELECT k FROM x250 ORDER BY k', []).map((r) => r.k);

  eq(c.transaction(() => { c.run('INSERT INTO x250 (k) VALUES (?)', ['提交']); return 42; }), 42, '成功时返回回调的返回值');
  eq(keys(), ['提交'], '成功 ⇒ 提交的行在');

  let caught: unknown = null;
  try {
    c.transaction(() => {
      c.run('INSERT INTO x250 (k) VALUES (?)', ['回滚']);
      throw new Error('故意失败');
    });
  } catch (e) {
    caught = e;
  }
  ok(caught instanceof Error && caught.message === '故意失败', '回调抛的错原样重抛(不被吞)');
  eq(keys(), ['提交'], '★ 抛错 ⇒ 回滚的行不在');

  c.transaction(() => {
    c.run('INSERT INTO x250 (k) VALUES (?)', ['外层']);
    try {
      c.transaction(() => {
        c.run('INSERT INTO x250 (k) VALUES (?)', ['内层']);
        throw new Error('内层失败');
      });
    } catch { /* 内层失败被外层吞下,外层继续 */ }
  });
  eq(keys(), ['外层', '提交'], '★ 内层回滚只带走内层,外层照常提交');
  db.close();
});

report('WS-FND-250');

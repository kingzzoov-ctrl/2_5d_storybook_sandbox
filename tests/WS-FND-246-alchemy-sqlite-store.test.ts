/**
 * WS-FND-246 · 炼金配方库落盘(`SqliteRecipeStore`):让「首次合成之后路线固定」跨重启成立。
 *
 * 此前配方库只有内存实现(`MemoryRecipeStore`),进程一重启「全服同一配方只生成一次」就归零:
 * 同一材料组合会再烧一次 LLM,而且可能得到另一件东西、首发现者也丢了。
 * 这里验的是 SQLite 实现的**语义**(与 `cache.ts` 的 `SQL_UPSERT_RECIPE` / `SQL_BUMP_COUNT` / `SQL_GET_RECIPE` 同口径),
 * 全部跑在真实 SQLite(`node:sqlite`)上,文件库用临时目录:
 *   1 往返原样:七个字段逐项相同,`llm_schema_json` 逐字不变(不被 parse / stringify 洗一遍)
 *   2 未命中答 `undefined`,不抛
 *   3 首发现者冠名不被覆盖:同 hash 再 `put` ⇒ 保留第一次的全部字段,只让 `craft_count` 加一
 *   4 `bumpCount` 累加;不存在的 hash 不建行不抛
 *   5 不同 hash 互不干扰(含前缀相同的 hash)
 *   6 跨重启:关库重开后行与计数都在
 *   7 建表幂等:重复构造不丢数据,表与索引齐
 *   8 恶意文本只当数据(全部绑参)
 *   9 损坏行不静默:坏 JSON / 非对象 JSON / 类别不在枚举 / 计数不是正整数 / 时间不是有限数 ⇒ 抛出带 recipe_hash 与列名的错误;邻居行不受影响
 *  10 缺列:连接返回的行少了列 ⇒ 抛出带 recipe_hash 与缺的列名的错误
 *  11 `bumpCount` 是单条原子 UPDATE:在「读与写之间」被另一个连接插进一次累加,也一次不丢
 *  12 `put` 不是先查后插:在「查与插之间」被另一个连接抢先写入,也不抛、不覆盖、计数照加
 *  13 两个连接交错累加同一文件、同一 hash,不丢计数
 *  14 依赖倒置:本模块不 import `db/`,相对导入都带 `.ts`
 *  15 构造不碰库:零次调用连接,构造前后表清单不变(生产装配后的库表数被 WS-FND-165 / 156 / 168 钉死)
 *  16 `get` 缺表按未命中返回且不建表(读口不顺手建表,先例 168)
 *  17 首次 `put` 后恰好多 `alchemy_recipe` 一张表(外加两个索引),不带 `alchemy_dew_usage`;之后再写不再多表
 *  18 缺表时 `bumpCount`:不抛、无返回值、不建行(与 `MemoryRecipeStore` 同口径),并就地补表
 *  19 `put` 坏行先校验后建表:坏行被拒时不建表、不动已有行
 *  20 已有该表的库:重复构造 / 重复 `put` 幂等;DDL 只在第一次写时发(先例 156),此后不再发
 *  21 `get` 只吞本表的「no such table」,别的 SQL 错误原样抛出(含真实库里「表在列缺」)
 *  22 `put` / `bumpCount` 的 SQL 错误不被吞;DDL 失败不记「已建表」,下次写重试
 *
 * 运行:`tsx tests/WS-FND-246-alchemy-sqlite-store.test.ts`(Node 22 不能直接跑 .ts)
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, ok, eq, report, results } from '../shared/testing/harness.ts';
import type { AlchemyCategory, AlchemyRecipeRow } from '../shared/types/alchemy.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { MemoryRecipeStore, SQLITE_DDL } from '../server/src/alchemy/cache.ts';
import { createAlchemyService, FEW_SHOTS, MemoryDewLedger, StubLlmClient } from '../server/src/alchemy/index.ts';
import { SqliteRecipeStore, type RecipeSqlConnection } from '../server/src/alchemy/sqlite_store.ts';

/* ═════════════════════ 真实 SQLite 的小工具 ═════════════════════ */

type NodeSqliteDb = Parameters<typeof nodeSqliteConnection>[0];

const openConns = new Set<SqlConnection>();
const tmpDirs: string[] = [];

function openConn(file: string): SqlConnection {
  const m = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => NodeSqliteDb };
  const conn = nodeSqliteConnection(new m.DatabaseSync(file));
  openConns.add(conn);
  return conn;
}

function closeConn(conn: SqlConnection): void {
  openConns.delete(conn);
  conn.close();
}

/** 一个临时文件库的路径;套件末尾统一删目录。 */
function tmpDbFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ws246-'));
  tmpDirs.push(dir);
  return join(dir, 'recipes.db');
}

function row(hash: string, over: Partial<AlchemyRecipeRow> = {}): AlchemyRecipeRow {
  return {
    recipe_hash: hash,
    discoverer_name: '小明',
    item_name: '会唱歌的蘑菇',
    item_category: 'PRANK_TOY' as AlchemyCategory,
    llm_schema_json: '{"name":"会唱歌的蘑菇","tags":["菌类","乐器"]}',
    craft_count: 1,
    created_at: 1735689600123,
    ...over,
  };
}

/** 抓一次调用抛出的错误文本;没抛返回 `null`。 */
function thrownMessage(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * 包一层连接:武装后,**下一条 SELECT 返回之后**立刻触发 `hook`(一次性)。
 * 模拟「另一个连接恰好插在我的读与写之间」:单条语句的实现不发 SELECT,钩子永远不触发;
 * 先读后写的实现会被钩子在读写之间插一刀,丢更新或撞唯一键。
 */
function withSelectHook(conn: RecipeSqlConnection, hook: () => void): { conn: RecipeSqlConnection; arm: () => void; fired: () => number } {
  let armed = false;
  let fired = 0;
  const after = (sql: string): void => {
    if (armed && /^\s*SELECT/i.test(sql)) {
      armed = false;
      fired += 1;
      hook();
    }
  };
  return {
    conn: {
      exec: (sql) => conn.exec(sql),
      all: (sql, params) => {
        const r = conn.all(sql, params);
        after(sql);
        return r;
      },
      get: (sql, params) => {
        const r = conn.get(sql, params);
        after(sql);
        return r;
      },
      run: (sql, params) => conn.run(sql, params),
    },
    arm: () => {
      armed = true;
    },
    fired: () => fired,
  };
}

const RAW_INSERT = `INSERT INTO alchemy_recipe
  (recipe_hash, discoverer_name, item_name, item_category, llm_schema_json, craft_count, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)`;

/* ═════════════════════ 1~5 基本语义 ═════════════════════ */

test('FND246-1 往返原样:七个字段逐项相同,llm_schema_json 逐字不变(非规范空白 / 中文 / emoji / 换行都不被洗)', () => {
  const store = new SqliteRecipeStore(openConn(':memory:'));
  const schema = '{"b":1,   "a":[1,2],\n  "名":"蘑菇🍄","q":"引号\\"与反斜杠\\\\"}';
  const r = row('116_125_712', { item_name: '蘑菇🍄 "炮"', llm_schema_json: schema, created_at: 1735689600999 });
  store.put(r);
  const got = store.get('116_125_712');
  ok(got !== undefined, '写入后读得到');
  eq(got, r, '七个字段与写入的逐项相同');
  eq(got?.llm_schema_json, schema, 'llm_schema_json 逐字相同');
  eq(typeof got?.craft_count, 'number', 'craft_count 读回是 number 而非 bigint / 字符串');
  eq(typeof got?.created_at, 'number', 'created_at 读回是 number');
  eq(got?.created_at, 1735689600999, 'created_at 是写入的值,不被 Date.now() 改写');
});

test('FND246-2 未命中答 undefined(空库、别的 hash 都一样),不抛', () => {
  const store = new SqliteRecipeStore(openConn(':memory:'));
  eq(store.get('1_2'), undefined, '空库未命中');
  store.put(row('3_4'));
  eq(store.get('1_2'), undefined, '有别的行时仍未命中');
  eq(thrownMessage(() => store.get('1_2')), null, '未命中不抛');
});

test('FND246-3 首发现者冠名不被覆盖:同 hash 再 put ⇒ 保留第一次的全部字段,只让 craft_count 加一', () => {
  const store = new SqliteRecipeStore(openConn(':memory:'));
  const first = row('5_6_7', { discoverer_name: '小明', item_name: '第一件', llm_schema_json: '{"v":1}', created_at: 1000 });
  const second = row('5_6_7', {
    discoverer_name: '小红', item_name: '后来者', item_category: 'CONSUMABLE' as AlchemyCategory, llm_schema_json: '{"v":2}', created_at: 2000,
  });
  store.put(first);
  store.put(second);
  eq(store.get('5_6_7'), { ...first, craft_count: 2 }, '除 craft_count 加一外,与第一次写入逐项相同');
  store.put(second);
  eq(store.get('5_6_7')?.craft_count, 3, '再 put 一次再加一');
  eq(store.get('5_6_7')?.discoverer_name, '小明', '冠名始终是首发现者');
});

test('FND246-4 bumpCount 累加;不存在的 hash 不建行、不抛', () => {
  const store = new SqliteRecipeStore(openConn(':memory:'));
  store.put(row('8_9'));
  store.bumpCount('8_9');
  store.bumpCount('8_9');
  store.bumpCount('8_9');
  eq(store.get('8_9')?.craft_count, 4, '1 + 3 次累加');
  eq(thrownMessage(() => store.bumpCount('404_404')), null, '不存在的 hash 累加不抛');
  eq(store.get('404_404'), undefined, '不存在的 hash 累加不凭空建行');
});

test('FND246-5 不同 hash 互不干扰(含前缀相同、含下划线的 hash)', () => {
  const store = new SqliteRecipeStore(openConn(':memory:'));
  store.put(row('1_2', { item_name: '甲' }));
  store.put(row('1_2_3', { item_name: '乙' }));
  store.put(row('1_22', { item_name: '丙' }));
  store.bumpCount('1_2');
  store.bumpCount('1_2');
  eq(store.get('1_2')?.craft_count, 3, '1_2 加了两次');
  eq(store.get('1_2_3')?.craft_count, 1, '1_2_3 没被带着加');
  eq(store.get('1_22')?.craft_count, 1, '1_22 没被带着加');
  eq(store.get('1_2')?.item_name, '甲', '1_2 的名字没串');
  eq(store.get('1_2_3')?.item_name, '乙', '1_2_3 的名字没串');
  eq(store.get('1_22')?.item_name, '丙', '1_22 的名字没串');
  eq(store.get('1_'), undefined, '前缀不算命中');
});

/* ═════════════════════ 6~8 跨重启、建表、绑参 ═════════════════════ */

test('FND246-6 跨重启:关库重开后行与计数都在(这是「路线固定」的前提)', () => {
  const file = tmpDbFile();
  let conn = openConn(file);
  let store = new SqliteRecipeStore(conn);
  const r = row('116_125_712', { discoverer_name: '首发现者', item_name: '炸裂香菇', llm_schema_json: '{"k":"炸"}', created_at: 1735689601234 });
  store.put(r);
  store.bumpCount('116_125_712');
  store.bumpCount('116_125_712');
  closeConn(conn);

  conn = openConn(file);
  store = new SqliteRecipeStore(conn);
  eq(store.get('116_125_712'), { ...r, craft_count: 3 }, '重开后整行原样,计数 = 1 + 2');
  store.bumpCount('116_125_712');
  closeConn(conn);

  conn = openConn(file);
  store = new SqliteRecipeStore(conn);
  eq(store.get('116_125_712')?.craft_count, 4, '重开后继续累加也持久');
  closeConn(conn);
});

test('FND246-7 建表幂等:同一连接构造两次、文件库重开构造,都不丢数据;表与索引齐', () => {
  const file = tmpDbFile();
  const conn = openConn(file);
  const a = new SqliteRecipeStore(conn);
  a.put(row('2_3'));
  const b = new SqliteRecipeStore(conn);
  eq(b.get('2_3')?.craft_count, 1, '第二次构造不清表');
  closeConn(conn);

  const conn2 = openConn(file);
  new SqliteRecipeStore(conn2);
  new SqliteRecipeStore(conn2);
  eq(new SqliteRecipeStore(conn2).get('2_3')?.item_name, '会唱歌的蘑菇', '重开后多次构造仍不丢行');
  const names = conn2.all("SELECT name FROM sqlite_master WHERE name LIKE '%alchemy%' ORDER BY name", []).map((r) => String(r.name));
  ok(names.includes('alchemy_recipe'), `有 alchemy_recipe 表:${names.join(',')}`);
  ok(names.includes('idx_alchemy_created'), '有 created_at 索引');
  ok(names.includes('idx_alchemy_category'), '有 item_category 索引');
  ok(!names.includes('ai_alchemy_recipes'), '不落到 ai_alchemy_recipes(与 cache.ts 的 DDL 同一张表)');
  closeConn(conn2);
});

test('FND246-8 恶意文本只当数据:引号 / 分号 / 注释符进 hash、名字、schema 都不破表', () => {
  const conn = openConn(':memory:');
  const store = new SqliteRecipeStore(conn);
  const evil = "1_2'); DROP TABLE alchemy_recipe; --";
  store.put(row(evil, { item_name: "x'; DELETE FROM alchemy_recipe; --", discoverer_name: '"; --', llm_schema_json: "{\"s\":\"'; DROP TABLE alchemy_recipe; --\"}" }));
  store.put(row('9_9'));
  eq(store.get(evil)?.item_name, "x'; DELETE FROM alchemy_recipe; --", '恶意 hash 能原样读回');
  eq(store.get('9_9')?.craft_count, 1, '别的行没被删');
  store.bumpCount(evil);
  eq(store.get(evil)?.craft_count, 2, '恶意 hash 也能累加');
  eq(Number(conn.get('SELECT COUNT(*) AS n FROM alchemy_recipe', [])?.n), 2, '表还在、行数没变');
});

/* ═════════════════════ 9~10 损坏行不静默 ═════════════════════ */

test('FND246-9 损坏行不静默:抛出带 recipe_hash 与列名的错误;邻居行不受影响', () => {
  /* 为什么必须抛:返回 undefined 会让调用方当「未知路线」再烧一次 LLM,而 put 又不覆盖旧行 ⇒ 每次都重烧、永远修不好;
     原样返回坏数据会让「已知路线」发出一件残缺的东西。两种都是静默坏掉。 */
  const conn = openConn(':memory:');
  const store = new SqliteRecipeStore(conn);
  store.put(row('1_1', { item_name: '好行' }));
  const okJson = '{"name":"x"}';
  const cases: { hash: string; col: string; vals: unknown[]; why: string }[] = [
    { hash: 'bad_json', col: 'llm_schema_json', vals: ['n', 'PRANK_TOY', '{not json', 1, 1], why: '不是 JSON' },
    { hash: 'json_num', col: 'llm_schema_json', vals: ['n', 'PRANK_TOY', '123', 1, 1], why: 'JSON 但不是对象(数字)' },
    { hash: 'json_null', col: 'llm_schema_json', vals: ['n', 'PRANK_TOY', 'null', 1, 1], why: 'JSON 但不是对象(null)' },
    { hash: 'json_arr', col: 'llm_schema_json', vals: ['n', 'PRANK_TOY', '[1]', 1, 1], why: 'JSON 但不是对象(数组)' },
    { hash: 'bad_cat', col: 'item_category', vals: ['n', 'NOT_A_CATEGORY', okJson, 1, 1], why: '类别不在枚举' },
    { hash: 'cnt_text', col: 'craft_count', vals: ['n', 'PRANK_TOY', okJson, 'abc', 1], why: '计数是文本' },
    { hash: 'cnt_zero', col: 'craft_count', vals: ['n', 'PRANK_TOY', okJson, 0, 1], why: '计数是 0' },
    { hash: 'cnt_frac', col: 'craft_count', vals: ['n', 'PRANK_TOY', okJson, 1.5, 1], why: '计数是小数' },
    { hash: 'time_text', col: 'created_at', vals: ['n', 'PRANK_TOY', okJson, 1, 'yesterday'], why: '时间是文本' },
  ];
  for (const c of cases) {
    conn.run(RAW_INSERT, [c.hash, c.vals[0], 'n', c.vals[1], c.vals[2], c.vals[3], c.vals[4]]);
    const msg = thrownMessage(() => store.get(c.hash));
    ok(msg !== null, `${c.why} ⇒ get 抛错而不是静默返回`);
    ok(msg?.includes(c.hash) === true, `${c.why}:错误里有 recipe_hash「${c.hash}」,实际:${msg}`);
    ok(msg?.includes(c.col) === true, `${c.why}:错误里点名列「${c.col}」,实际:${msg}`);
  }
  eq(store.get('1_1')?.item_name, '好行', '邻居行照常可读');
});

test('FND246-10 缺列:连接返回的行少了列 ⇒ 抛出带 recipe_hash 与缺的列名的错误', () => {
  const partial: RecipeSqlConnection = {
    exec: () => {},
    all: () => [],
    get: () => ({ recipe_hash: 'x_y', discoverer_name: '甲', item_category: 'PRANK_TOY', llm_schema_json: '{}', craft_count: 1, created_at: 1 }),
    run: () => ({ changes: 0, lastInsertRowid: 0 }),
  };
  const msg = thrownMessage(() => new SqliteRecipeStore(partial).get('x_y'));
  ok(msg !== null, '缺 item_name ⇒ 抛');
  ok(msg?.includes('x_y') === true, `错误里有 recipe_hash,实际:${msg}`);
  ok(msg?.includes('item_name') === true, `错误里点名缺的列 item_name,实际:${msg}`);
  ok(msg?.includes('缺失') === true, `缺列与「类型不对」分得开:文案是「缺失」,实际:${msg}`);

  /* 其余各列缺失同理:逐列拿掉一列,都要抛且点名那一列 */
  const full: Record<string, unknown> = {
    recipe_hash: 'x_y', discoverer_name: '甲', item_name: '名', item_category: 'PRANK_TOY', llm_schema_json: '{}', craft_count: 1, created_at: 1,
  };
  for (const col of ['discoverer_name', 'item_name', 'item_category', 'llm_schema_json', 'craft_count', 'created_at']) {
    const { [col]: _dropped, ...rest } = full;
    const conn: RecipeSqlConnection = { ...partial, get: () => rest };
    const m = thrownMessage(() => new SqliteRecipeStore(conn).get('x_y'));
    ok(m !== null && m.includes('x_y') && m.includes(col) && m.includes('缺失'), `缺 ${col} ⇒ 抛出带 recipe_hash、列名与「缺失」,实际:${m}`);
  }

  /* 文本列拿到的不是字符串(例如别的程序往里写了数字 / BLOB):点名那一列,不当成合法值 */
  for (const col of ['discoverer_name', 'item_name', 'item_category', 'llm_schema_json']) {
    for (const bad of [123, null, new Uint8Array([1, 2])]) {
      const conn: RecipeSqlConnection = { ...partial, get: () => ({ ...full, [col]: bad }) };
      const m = thrownMessage(() => new SqliteRecipeStore(conn).get('x_y'));
      ok(m !== null && m.includes('x_y') && m.includes(col) && m.includes('不是文本'), `${col} 为 ${String(bad)} ⇒ 抛出带 recipe_hash、列名与「不是文本」,实际:${m}`);
    }
  }
  /* craft_count / created_at 拿到 bigint 或非数字:同样不放过 */
  for (const col of ['craft_count', 'created_at']) {
    for (const bad of [10n, '3', null]) {
      const conn: RecipeSqlConnection = { ...partial, get: () => ({ ...full, [col]: bad }) };
      const m = thrownMessage(() => new SqliteRecipeStore(conn).get('x_y'));
      ok(m !== null && m.includes('x_y') && m.includes(col), `${col} 为 ${String(bad)}(${typeof bad})⇒ 抛出带 recipe_hash 与列名,实际:${m}`);
    }
  }
});

/* ═════════════════════ 11~13 原子性与并发 ═════════════════════ */

test('FND246-11 bumpCount 是单条原子 UPDATE:读与写之间被别的连接插进一次累加,也一次不丢', () => {
  const file = tmpDbFile();
  const cA = openConn(file);
  const cB = openConn(file);
  const a = new SqliteRecipeStore(cA);
  const b = new SqliteRecipeStore(cB);
  a.put(row('7_8'));
  const hooked = withSelectHook(cA, () => b.bumpCount('7_8'));
  const s = new SqliteRecipeStore(hooked.conn);
  hooked.arm();
  s.bumpCount('7_8');
  const fired = hooked.fired();
  /* 单条 UPDATE:钩子不触发(fired=0),计数 = 1 + 自己 1;若实现里有 SELECT 再写,钩子触发,
     先读后写会把别人那一次覆盖掉 ⇒ 计数 < 1 + 1 + fired */
  eq(a.get('7_8')?.craft_count, 1 + 1 + fired, `起始 1 + 自己 1 + 别人插进来 ${fired} 次,一次不丢`);
  closeConn(cA);
  closeConn(cB);
});

test('FND246-12 put 不是先查后插:查与插之间被别的连接抢先写入,也不抛、不覆盖、计数照加', () => {
  const file = tmpDbFile();
  const cA = openConn(file);
  const cB = openConn(file);
  const a = new SqliteRecipeStore(cA);
  const b = new SqliteRecipeStore(cB);
  const hooked = withSelectHook(cA, () => b.put(row('9_9', { discoverer_name: '小红', item_name: '抢先的' })));
  const s = new SqliteRecipeStore(hooked.conn);
  hooked.arm();
  const msg = thrownMessage(() => s.put(row('9_9', { discoverer_name: '小明', item_name: '后到的' })));
  const fired = hooked.fired();
  eq(msg, null, `put 在竞态下不抛(钩子触发 ${fired} 次)`);
  const got = a.get('9_9');
  eq(got?.craft_count, 1 + fired, '没人被吞:每一次成功的 put 都计一次');
  eq(got?.discoverer_name, fired === 1 ? '小红' : '小明', '冠名属于先落库的那一个');
  eq(got?.item_name, fired === 1 ? '抢先的' : '后到的', '名字也属于先落库的那一个');
  closeConn(cA);
  closeConn(cB);
});

test('FND246-13 两个连接交错累加同一文件、同一 hash,不丢计数;重开后总数仍对', () => {
  const file = tmpDbFile();
  const cA = openConn(file);
  const cB = openConn(file);
  const a = new SqliteRecipeStore(cA);
  const b = new SqliteRecipeStore(cB);
  a.put(row('4_5_6'));
  for (let i = 0; i < 25; i += 1) {
    a.bumpCount('4_5_6');
    b.bumpCount('4_5_6');
  }
  eq(a.get('4_5_6')?.craft_count, 51, 'A 看到 1 + 50');
  eq(b.get('4_5_6')?.craft_count, 51, 'B 看到同一个数');
  closeConn(cA);
  closeConn(cB);
  const cC = openConn(file);
  eq(new SqliteRecipeStore(cC).get('4_5_6')?.craft_count, 51, '重开后仍是 51');
  closeConn(cC);
});

/* ═════════════════════ 14 依赖倒置 ═════════════════════ */

test('FND246-14 依赖倒置:sqlite_store.ts 不 import db/,相对导入都带 .ts', () => {
  const src = readFileSync(fileURLToPath(new URL('../server/src/alchemy/sqlite_store.ts', import.meta.url)), 'utf8');
  const specs = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  ok(specs.length > 0, '前提:读得到导入语句');
  for (const spec of specs) {
    ok(!/(^|\/)db\//.test(spec), `不 import db/:${spec}`);
    if (spec.startsWith('.')) ok(spec.endsWith('.ts'), `相对导入带 .ts:${spec}`);
  }
  ok(!src.includes('\r'), '文件是 LF');
});

/* ═════════════════════ 15~22 建表时机与错误边界(生产装配的前提) ═════════════════════ */

function tableNames(conn: RecipeSqlConnection): string[] {
  return conn
    .all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name", [])
    .map((r) => String(r.name));
}

function indexNames(conn: RecipeSqlConnection): string[] {
  return conn
    .all("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_alchemy%' ORDER BY name", [])
    .map((r) => String(r.name));
}

interface SpyFaults {
  /** 第 nth 次(从 1 数)exec 要抛的错;返回 undefined 表示放行。 */
  exec?: (nth: number) => Error | undefined;
  get?: Error;
  run?: Error;
}

type SpyCall = { kind: 'exec' | 'all' | 'get' | 'run'; sql: string };

/** 记录每一次连接调用,并可按需注入错误;注入的错误发生在转给真实连接之前。 */
function spyConn(inner: RecipeSqlConnection, faults: SpyFaults = {}): { conn: RecipeSqlConnection; calls: SpyCall[]; execSqls: () => string[] } {
  const calls: SpyCall[] = [];
  let execN = 0;
  return {
    conn: {
      exec: (sql) => {
        calls.push({ kind: 'exec', sql });
        execN += 1;
        const fault = faults.exec?.(execN);
        if (fault) throw fault;
        inner.exec(sql);
      },
      all: (sql, params) => {
        calls.push({ kind: 'all', sql });
        return inner.all(sql, params);
      },
      get: (sql, params) => {
        calls.push({ kind: 'get', sql });
        if (faults.get) throw faults.get;
        return inner.get(sql, params);
      },
      run: (sql, params) => {
        calls.push({ kind: 'run', sql });
        if (faults.run) throw faults.run;
        return inner.run(sql, params);
      },
    },
    calls,
    execSqls: () => calls.filter((c) => c.kind === 'exec').map((c) => c.sql),
  };
}

const RECIPE_INDEXES = ['idx_alchemy_category', 'idx_alchemy_created'];

test('FND246-15 构造不碰库:零次连接调用,构造前后表清单不变(含库里已有别的表)', () => {
  const raw = openConn(':memory:');
  raw.exec('CREATE TABLE other_t (id INTEGER PRIMARY KEY)');
  eq(tableNames(raw), ['other_t'], '前提:库里只有别的表');
  const spy = spyConn(raw);
  new SqliteRecipeStore(spy.conn);
  new SqliteRecipeStore(spy.conn);
  eq(spy.calls.length, 0, '构造不发任何 SQL(不 exec / all / get / run)');
  eq(tableNames(raw), ['other_t'], '构造后表清单不变');

  const file = tmpDbFile();
  const c = openConn(file);
  new SqliteRecipeStore(c);
  eq(tableNames(c), [], '空文件库构造后仍是零张表');
  closeConn(c);
});

test('FND246-16 get 缺表按未命中返回且不建表(读口不顺手建表)', () => {
  const raw = openConn(':memory:');
  raw.exec('CREATE TABLE other_t (id INTEGER PRIMARY KEY)');
  const spy = spyConn(raw);
  const store = new SqliteRecipeStore(spy.conn);
  eq(store.get('1_2'), undefined, '缺表 ⇒ 未命中');
  eq(store.get('1_2'), undefined, '再问仍是未命中');
  eq(thrownMessage(() => store.get('3_4_5')), null, '缺表时 get 不抛');
  eq(tableNames(raw), ['other_t'], 'get 之后仍没有 alchemy_recipe,也没有别的新表');
  eq(indexNames(raw), [], '也没建索引');
  ok(spy.calls.every((c) => c.kind === 'get'), 'get 只发读语句,不发 DDL');
  store.put(row('1_2'));
  eq(store.get('1_2')?.craft_count, 1, '缺表 get 之后第一次 put 正常落库');
});

test('FND246-17 首次 put 后恰好多 alchemy_recipe 一张表(外加两个索引),不带 alchemy_dew_usage;再写读不再多表', () => {
  const raw = openConn(':memory:');
  raw.exec('CREATE TABLE other_t (id INTEGER PRIMARY KEY)');
  const store = new SqliteRecipeStore(raw);
  const before = tableNames(raw);
  store.put(row('1_2'));
  const after = tableNames(raw);
  eq(after, [...before, 'alchemy_recipe'].sort(), '首次 put 后恰好多 alchemy_recipe 一张');
  ok(!after.includes('alchemy_dew_usage'), '不顺带建 alchemy_dew_usage(那是别的存储的表)');
  eq(indexNames(raw), RECIPE_INDEXES, '两个索引齐');
  store.put(row('3_4'));
  store.put(row('1_2'));
  store.bumpCount('3_4');
  store.get('9_9');
  eq(tableNames(raw), after, '之后再写再读不再多表');
});

test('FND246-18 缺表时 bumpCount:不抛、无返回值、不建行,与 MemoryRecipeStore 同口径,并就地补表', () => {
  const raw = openConn(':memory:');
  const store = new SqliteRecipeStore(raw);
  const mem = new MemoryRecipeStore();
  let ret: unknown = 'sentinel';
  let memRet: unknown = 'sentinel';
  eq(thrownMessage(() => (ret = store.bumpCount('404_404'))), null, '缺表 bumpCount 不抛');
  eq(thrownMessage(() => (memRet = mem.bumpCount('404_404'))), null, '内存实现对不存在的 hash 也不抛');
  eq(ret, undefined, '返回值是 undefined(接口是 void)');
  eq(ret, memRet, '返回值与内存实现一致');
  eq(store.get('404_404'), undefined, '不凭空建行');
  eq(mem.get('404_404'), undefined, '内存实现同样不建行');
  eq(tableNames(raw), ['alchemy_recipe'], '表已就地补好(bumpCount 是写口)');
  eq(Number(raw.get('SELECT COUNT(*) AS n FROM alchemy_recipe', [])?.n), 0, '补好的表里零行');
  store.put(row('404_404'));
  eq(store.get('404_404')?.craft_count, 1, '之前那次空 bump 没留下计数:首次 put 仍是 1');
});

test('FND246-19 put 坏行先校验后建表:被拒时不建表,也不动已有行', () => {
  const raw = openConn(':memory:');
  const store = new SqliteRecipeStore(raw);
  const bad: { why: string; col: string; r: AlchemyRecipeRow }[] = [
    { why: '类别不在枚举', col: 'item_category', r: row('1_1', { item_category: 'NOT_A_CATEGORY' as unknown as AlchemyCategory }) },
    { why: 'schema 不是 JSON', col: 'llm_schema_json', r: row('1_1', { llm_schema_json: '{坏' }) },
    { why: 'schema 不是对象', col: 'llm_schema_json', r: row('1_1', { llm_schema_json: '[1]' }) },
    { why: '计数不是正整数', col: 'craft_count', r: row('1_1', { craft_count: 0 }) },
    { why: '时间不是有限数', col: 'created_at', r: row('1_1', { created_at: Number.NaN }) },
  ];
  for (const c of bad) {
    const msg = thrownMessage(() => store.put(c.r));
    ok(msg !== null, `${c.why} ⇒ put 抛错`);
    ok(msg?.includes('1_1') === true, `${c.why}:错误里有 recipe_hash,实际:${msg}`);
    ok(msg?.includes(c.col) === true, `${c.why}:错误里点名列「${c.col}」,实际:${msg}`);
    eq(tableNames(raw), [], `${c.why}:被拒的 put 没建表`);
  }
  store.put(row('2_2', { item_name: '好行' }));
  const before = store.get('2_2');
  for (const c of bad) {
    ok(thrownMessage(() => store.put({ ...c.r, recipe_hash: '2_2' })) !== null, `${c.why}:对已有 hash 的坏 put 也抛`);
  }
  eq(store.get('2_2'), before, '已有行原样,坏 put 没把计数加一');
  eq(Number(raw.get('SELECT COUNT(*) AS n FROM alchemy_recipe', [])?.n), 1, '库里仍只有那一行');
});

test('FND246-20 已有该表的库:重复构造 / 重复 put 幂等;DDL 只在第一次写时发,此后不再发', () => {
  const file = tmpDbFile();
  const c1 = openConn(file);
  new SqliteRecipeStore(c1).put(row('1_2', { discoverer_name: '首发现者' }));
  closeConn(c1);

  const c2 = openConn(file);
  const spy = spyConn(c2);
  const s1 = new SqliteRecipeStore(spy.conn);
  const s2 = new SqliteRecipeStore(spy.conn);
  eq(spy.calls.length, 0, '已有表的库上构造两次也不发 SQL');
  eq(s1.get('1_2')?.craft_count, 1, '已有行读得到');
  eq(spy.execSqls().length, 0, '读不发 DDL');

  s1.put(row('1_2', { discoverer_name: '后来者' }));
  const first = spy.execSqls();
  eq(first.length, 3, '第一次写发三条 DDL:一张表 + 两个索引');
  ok(first.every((s) => /IF NOT EXISTS/.test(s)), '全是 IF NOT EXISTS(幂等)');
  ok(!first.some((s) => s.includes('alchemy_dew_usage')), '不含 alchemy_dew_usage');

  for (let i = 0; i < 5; i += 1) {
    s1.put(row('1_2'));
    s1.bumpCount('1_2');
  }
  eq(spy.execSqls().length, 3, '之后再写不再发 DDL');

  s2.bumpCount('1_2');
  eq(spy.execSqls().length, 6, '另一个实例第一次写自己补一次(空转)');
  const got = s2.get('1_2');
  eq(got?.craft_count, 1 + 1 + 10 + 1, '计数 = 原有 1 + put 1 + 循环 10 + bump 1,没被重复建表清零');
  eq(got?.discoverer_name, '首发现者', '冠名始终是首发现者');
  eq(tableNames(c2), ['alchemy_recipe'], '库里仍只有这一张表');
  eq(indexNames(c2), RECIPE_INDEXES, '索引仍是两个');
  closeConn(c2);
});

test('FND246-21 get 只吞本表的 no such table,其他 SQL 错误原样抛出(含真实库里「表在列缺」)', () => {
  const stubGet = (err: unknown): RecipeSqlConnection => ({
    exec: () => {},
    all: () => [],
    get: () => {
      throw err;
    },
    run: () => ({ changes: 0, lastInsertRowid: 0 }),
  });
  eq(new SqliteRecipeStore(stubGet(new Error('no such table: alchemy_recipe'))).get('1_2'), undefined, '本表缺失 ⇒ 未命中');

  /* 抛出物不一定是 Error(驱动 / 桩可能抛 null、字符串、普通对象):判「表缺失」不能因此自己崩成 TypeError,
     也不能把别的东西当成「表缺失」吞掉;一律把原抛出物原样抛回去 */
  const mustThrow: [string, unknown][] = [
    ['别的表缺失', new Error('no such table: alchemy_dew_usage')],
    ['名字带本表前缀的别的表', new Error('no such table: alchemy_recipe_old')],
    ['库被锁', new Error('database is locked')],
    ['列缺失', new Error('no such column: craft_count')],
    ['磁盘错误', new Error('disk I/O error')],
    ['抛出 null', null],
    ['抛出 undefined', undefined],
    ['抛出字符串', 'no such table: alchemy_recipe'],
    ['抛出带同样 message 的普通对象', { message: 'no such table: alchemy_recipe' }],
  ];
  for (const [why, err] of mustThrow) {
    let threw = false;
    let caught: unknown;
    try {
      new SqliteRecipeStore(stubGet(err)).get('1_2');
    } catch (e) {
      threw = true;
      caught = e;
    }
    ok(threw, `${why} ⇒ get 必须抛出,不能当成未命中`);
    ok(Object.is(caught, err), `${why} ⇒ 原样抛出(同一个抛出物),实际:${String(caught)}`);
  }

  const raw = openConn(':memory:');
  raw.exec('CREATE TABLE alchemy_recipe (recipe_hash TEXT PRIMARY KEY, discoverer_name TEXT, item_name TEXT, item_category TEXT, llm_schema_json TEXT, created_at INTEGER)');
  const msg = thrownMessage(() => new SqliteRecipeStore(raw).get('1_2'));
  ok(msg !== null && /no such column/.test(msg), `真实库表在列缺 ⇒ 原样抛出,实际:${msg}`);
  eq(raw.all('PRAGMA table_info(alchemy_recipe)', []).length, 6, 'get 没去改那张旧表');

  const raw2 = openConn(':memory:');
  const store2 = new SqliteRecipeStore(raw2);
  store2.put(row('1_2'));
  raw2.exec('DROP TABLE alchemy_recipe');
  eq(store2.get('1_2'), undefined, '真实库里表被删后 get 答未命中');
});

test('FND246-22 put / bumpCount 的 SQL 错误不被吞;DDL 失败不记「已建表」,下次写重试', () => {
  const diskErr = new Error('disk I/O error');
  const spyRun = spyConn(openConn(':memory:'), { run: diskErr });
  const sRun = new SqliteRecipeStore(spyRun.conn);
  eq(thrownMessage(() => sRun.put(row('1_2'))), 'disk I/O error', 'put 的写入错误原样抛出');
  eq(thrownMessage(() => sRun.bumpCount('1_2')), 'disk I/O error', 'bumpCount 的写入错误原样抛出');

  const raw = openConn(':memory:');
  const spyDdl = spyConn(raw, { exec: (n) => (n === 2 ? new Error('boom') : undefined) });
  const sDdl = new SqliteRecipeStore(spyDdl.conn);
  eq(thrownMessage(() => sDdl.put(row('1_2'))), 'boom', 'DDL 失败时 put 抛出');
  eq(spyDdl.execSqls().length, 2, '第 2 条 DDL 失败即停');
  eq(thrownMessage(() => sDdl.put(row('1_2'))), null, '下次写重试并成功');
  eq(spyDdl.execSqls().length, 5, '重试把三条 DDL 重新发了一遍(没记成「已建表」)');
  eq(sDdl.get('1_2')?.craft_count, 1, '行落库');
  eq(indexNames(raw), RECIPE_INDEXES, '重试后两个索引齐');

  const spyBump = spyConn(openConn(':memory:'), { exec: () => new Error('ddl boom') });
  eq(thrownMessage(() => new SqliteRecipeStore(spyBump.conn).bumpCount('1_2')), 'ddl boom', 'bumpCount 的 DDL 失败不被吞');
});

/* ═════════════════════ 23~24 端到端:关库重开后路线固定 ═════════════════════ */

/** harness 的 `test` 只收同步函数,异步用例的失败它收不到;这里把结果推进同一个 `results`,顶层 await 保证在 `report` 之前跑完。 */
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

/** 一个能过门禁与校验的 LLM 回复(取 few-shot #0 的深拷贝,与 WS-06 同口径)。 */
function validReply(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(FEW_SHOTS[0].output)) as Record<string, unknown>;
}

await atest('FND246-23 ★★ 端到端:真实文件库 + createAlchemyService,关库重开后同一材料组合命中、0 次 LLM、产出同一件、冠名不变', async () => {
  const file = tmpDbFile();

  /* 第一轮:空文件库(零张表)上第一次合成 ⇒ 调一次 LLM,落库 */
  const cold = openConn(file);
  eq(tableNames(cold), [], '前提:空文件库零张表,构造配方库不改它');
  const llm1 = new StubLlmClient({ reply: validReply() });
  const svc1 = createAlchemyService({ store: new SqliteRecipeStore(cold), llm: llm1, dewLedger: new MemoryDewLedger() });
  eq(tableNames(cold), [], '装配服务后仍零张表(读口与构造都不建表)');
  const first = await svc1.forge({ itemIds: [156, 126], playerName: '小明' });
  if (!first.ok) throw new Error(`第一次合成应成功:${first.message}`);
  eq(llm1.calls, 1, '第一次合成调了 1 次 LLM');
  eq(first.fromCache, false, '第一次不是缓存命中');
  eq(first.row.discoverer_name, '小明', '首发现者是小明');
  eq(tableNames(cold), ['alchemy_recipe'], '第一次写落库后恰好多 alchemy_recipe 一张');
  closeConn(cold);

  /* 第二轮:重开同一个文件,全新的服务与全新的 LLM 桩(模拟进程重启) */
  const warm = openConn(file);
  const store2 = new SqliteRecipeStore(warm);
  const llm2 = new StubLlmClient({ reply: { ...validReply(), item_name: '另一件东西' } });
  const svc2 = createAlchemyService({ store: store2, llm: llm2, dewLedger: new MemoryDewLedger() });
  const second = await svc2.forge({ itemIds: [156, 126], playerName: '小红' });
  if (!second.ok) throw new Error(`重开后合成应成功:${second.message}`);
  eq(llm2.calls, 0, '重开后同一材料组合 0 次 LLM');
  eq(second.fromCache, true, '重开后命中缓存');
  eq(second.llmTokensUsed, 0, '命中缓存 llmTokensUsed 为 0');
  eq(second.recipeHash, first.recipeHash, '同一 recipe_hash');
  eq(second.schema, first.schema, '定性产出逐项相同(同一件)');
  /* owner_id 是本次请求者(index.ts 按 playerName 填),本来就因人而异;其余字段都由配方与 hash 派生的种子决定 */
  eq({ ...second.instance, owner_id: '' }, { ...first.instance, owner_id: '' }, '实例属性除 owner_id 外逐项相同(同一件)');
  eq(second.instance.owner_id, '小红', 'owner_id 是本次请求者,不是首发现者');
  eq(second.row.discoverer_name, '小明', '冠名仍是首发现者,没被后来的小红覆盖');
  eq(store2.get(first.recipeHash)?.craft_count, 2, '库里 craft_count = 首次 1 + 重开后命中 1');

  /* 第三次:材料顺序颠倒也是同一个 hash */
  const third = await svc2.forge({ itemIds: [126, 156], playerName: '小刚' });
  if (!third.ok) throw new Error(`第三次合成应成功:${third.message}`);
  eq(third.fromCache, true, '材料顺序颠倒仍命中');
  eq(llm2.calls, 0, '仍是 0 次 LLM');
  eq(store2.get(first.recipeHash)?.craft_count, 3, 'craft_count 累加到 3');
  eq(store2.get(first.recipeHash)?.discoverer_name, '小明', '冠名始终是小明');
  closeConn(warm);

  /* 第四轮:再关再开,计数与冠名都在 */
  const again = openConn(file);
  const row = new SqliteRecipeStore(again).get(first.recipeHash);
  eq(row?.craft_count, 3, '再重开后计数仍是 3');
  eq(row?.discoverer_name, '小明', '再重开后冠名仍是小明');
  closeConn(again);
});

await atest('FND246-24 对照:内存配方库「重启」后同一组合会再烧一次 LLM(没落盘就没有路线固定,23 才有牙)', async () => {
  const llmA = new StubLlmClient({ reply: validReply() });
  const a = await createAlchemyService({ store: new MemoryRecipeStore(), llm: llmA, dewLedger: new MemoryDewLedger() }).forge({ itemIds: [156, 126], playerName: '小明' });
  ok(a.ok, '首次合成成功');
  eq(llmA.calls, 1, '首次调 1 次');
  const llmB = new StubLlmClient({ reply: validReply() });
  const b = await createAlchemyService({ store: new MemoryRecipeStore(), llm: llmB, dewLedger: new MemoryDewLedger() }).forge({ itemIds: [156, 126], playerName: '小红' });
  ok(b.ok, '「重启」后合成成功');
  eq(llmB.calls, 1, '内存库重启后同一组合又调了 1 次 LLM');
  eq(b.ok && b.fromCache, false, '不是缓存命中');
  eq(b.ok && b.row.discoverer_name, '小红', '首发现者被换成了小红(冠名丢了)');
});

/* ═════════════════════ 收尾 ═════════════════════ */

for (const conn of [...openConns]) closeConn(conn);
for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });

report('WS-FND-246');

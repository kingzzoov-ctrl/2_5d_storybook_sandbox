/**
 * WS-FND-210 · 活态世界七张表:迁移、结构、持久化往返、索引、事务锁与性能。
 *
 * 为什么这些判据要对着真库断言:内存参考实现没有表、没有迁移、没有文件,契约套件(WS-FND-211)
 * 只能证明 SQLite 实现的**行为**与它一致;表结构是否齐全、老库升级是否伤到旧数据、关掉再开数据
 * 是否还在、热路径是否走索引,只能在这里钉死。
 *
 * 数字口径:性能用例打印的耗时是 Node 22 headless、`/tmp`(tmpfs)上的数据,不是真机 / 生产机数据。
 * 批量写必须包进 `atomic`:一次事务摊到整批,比每条语句各自提交快(tmpfs + WAL/NORMAL 下实测约 1.2–1.5×,
 * 没有磁盘延迟,不外推到真机;比值见性能用例的打印)。
 *
 * `better-sqlite3` 是 optionalDependency:装了就把每条判据在两个驱动上各跑一遍。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-210-livingworld-schema.test.ts`
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  betterSqlite3Connection, nodeSqliteConnection, SqliteDb, type SqlConnection,
} from '../server/src/db/driver.sqlite.ts';
import { LIVING_WORLD_MIGRATION_VERSION, checksumOf, knownMigrationVersions } from '../server/src/db/repo.ts';
import {
  LIVING_WORLD_DDL, LIVING_WORLD_MIGRATION_NAME, LIVING_WORLD_TABLE_NAMES,
  ensureLivingWorldTables, migrateLivingWorld,
} from '../server/src/db/livingworld_schema.ts';
import { HOT_SQL, createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type {
  ChronicleRow, LivingWorldStore, NpcGenealogyRow, NpcRelationRow, NpcRow, QuestEscrowRow, QuestRow,
} from '../server/src/npc/livingworld_types.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

type R = Record<string, unknown>;
type Open = (file: string) => SqlConnection;
interface Fx { conn: SqlConnection; db: SqliteDb }

const V = LIVING_WORLD_MIGRATION_VERSION;
const TMP_DIR = '/tmp/wt_db';

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};
const BetterSqlite3 = ((): (new (path: string) => unknown) | null => {
  try {
    return createRequire(import.meta.url)('better-sqlite3') as new (path: string) => unknown;
  } catch {
    return null;
  }
})();

const DRIVERS: Record<string, Open> = {
  'node:sqlite': (f) => nodeSqliteConnection(new nodeSqlite.DatabaseSync(f)),
  ...(BetterSqlite3 === null ? {} : {
    'better-sqlite3': (f: string): SqlConnection => {
      if (BetterSqlite3 === null) throw new Error('better-sqlite3 不可用');
      return betterSqlite3Connection(new BetterSqlite3(f) as Parameters<typeof betterSqlite3Connection>[0]);
    },
  }),
};

function forEachDriver(fn: (drv: string, open: Open) => void): void {
  for (const [drv, open] of Object.entries(DRIVERS)) fn(drv, open);
}

/** 连接与 `SqliteDb` 共用同一个 `SqlConnection` 对象:迁移走 `db`,store 走 `conn`,事务计数器在同一处。 */
function openFx(open: Open, file = ':memory:'): Fx {
  const conn = open(file);
  return { conn, db: new SqliteDb(conn) };
}

/** 只有 9 张旧表的老库(`bootstrap` 只建 `schema.sql` 那 9 张,不碰活态世界七张)。 */
function legacyFx(open: Open): Fx {
  const fx = openFx(open);
  fx.db.bootstrap(1000);
  return fx;
}

function seedLegacy(db: SqliteDb): void {
  db.insert('users', { id: 'u1', display_name: '阿狸🦊', created_at: 1, updated_at: 1 });
  db.insert('users', { id: 'u2', display_name: 'Bob', level: 7, exp: 99, created_at: 2, updated_at: 3 });
  db.insert('rooms', { id: 'r1', owner_id: 'u1', name: '小镇', created_at: 1, last_active_at: 2 });
  db.insert('user_sessions', { token: 't1', user_id: 'u1', room_id: 'r1', issued_at: 1, expires_at: 99 });
  db.insert('room_players', { room_id: 'r1', user_id: 'u1', joined_at: 1, last_seen_at: 2 });
  db.insert('room_chunks', { room_id: 'r1', chunk_x: 0, chunk_y: 0, tiles_blob: new Uint8Array(1024).fill(7), updated_at: 3 });
  db.insert('room_events', { room_id: 'r1', tick: 5, kind: 'JOIN', actor_id: 'u1', created_at: 6 });
}

/** BLOB 转成十六进制串,行才能直接深比较 / 排序。 */
function plain(r: R): R {
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? `hex:${Buffer.from(v).toString('hex')}` : v]));
}

/** 整表读出并按行内容排序(WITHOUT ROWID 表没有 rowid,不能靠 rowid 排)。表名只来自常量或 `sqlite_master`。 */
function dumpTable(conn: SqlConnection, name: string): R[] {
  return conn.all(`SELECT * FROM "${name}"`, []).map(plain).sort((a, b) => {
    const x = JSON.stringify(a);
    const y = JSON.stringify(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

const dumpLiving = (conn: SqlConnection): Record<string, R[]> =>
  Object.fromEntries(LIVING_WORLD_TABLE_NAMES.map((t) => [t, dumpTable(conn, t)]));

const schemaRows = (conn: SqlConnection): R[] =>
  conn.all('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name', []);

const livingTablesPresent = (db: SqliteDb): string[] =>
  db.tableNames().filter((t) => LIVING_WORLD_TABLE_NAMES.includes(t));

function rmDb(file: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
}

function tmpFile(tag: string): string {
  mkdirSync(TMP_DIR, { recursive: true });
  const file = `${TMP_DIR}/lw210-${tag.replace(/[^a-z0-9]+/gi, '_')}.db`;
  rmDb(file);
  return file;
}

const mkNpc = (id: string, o: Partial<NpcRow> = {}): NpcRow => ({
  npcId: id, roomId: 'r1', name: `居民-${id}`, stage: 'ADULT', level: 3, xp: 120, classes: { SWORDSMAN: 40 },
  traits: ['慷慨'], parents: [], homeRoomId: null, state: { act: 'idle' }, ...o,
});

const mkChron = (id: string, roomId: string, createdAt: number, o: Partial<ChronicleRow> = {}): ChronicleRow => ({
  eventId: id, roomId, era: '第一纪元', summary: `事件 ${id}`, actors: ['n1'], createdAt, ...o,
});

/* ═════════════════════ 一、迁移 ═════════════════════ */

forEachDriver((drv, open) => {
  test(`${drv} · 迁移:只有 9 张旧表的老库升级后七张新表齐全,旧表数据与结构一行不变,登记 v${V}`, () => {
    const { conn, db } = legacyFx(open);
    seedLegacy(db);
    const oldTables = db.tableNames();
    eq(oldTables.length, 9, '升级前应是 9 张旧表');
    const before = Object.fromEntries(oldTables.map((t) => [t, dumpTable(conn, t)]));
    const schemaBefore = schemaRows(conn);
    ok(Object.values(before).filter((rows) => rows.length > 0).length >= 6, '旧库夹具要真有数据,否则「一行不变」是空话');

    const r = migrateLivingWorld(db, 2000);
    eq([r.applied, r.drift, r.version], [true, false, V]);
    eq(db.tableNames().length, 16, '9 张旧表 + 7 张新表');
    eq(livingTablesPresent(db), [...LIVING_WORLD_TABLE_NAMES].sort());

    for (const t of oldTables.filter((x) => x !== 'schema_migrations')) {
      eq(dumpTable(conn, t), before[t]!, `旧表 ${t} 的数据被动了`);
    }
    const migs = dumpTable(conn, 'schema_migrations');
    eq(migs.length, 2, 'schema_migrations 只多一行');
    eq(migs.filter((m) => m['version'] !== V), before['schema_migrations']!, '旧的登记行被动了');
    eq(migs.find((m) => m['version'] === V), {
      version: V, name: LIVING_WORLD_MIGRATION_NAME, checksum: checksumOf(LIVING_WORLD_DDL), applied_at: 2000,
    });

    /* 结构:旧库里的每个对象(表 / 索引 / 自动索引)原样还在,新增的对象全部属于那七张表 */
    const schemaAfter = schemaRows(conn);
    const afterSet = new Set(schemaAfter.map((x) => JSON.stringify(x)));
    const beforeSet = new Set(schemaBefore.map((x) => JSON.stringify(x)));
    for (const b of schemaBefore) ok(afterSet.has(JSON.stringify(b)), `旧库的结构被改了:${JSON.stringify(b).slice(0, 120)}`);
    for (const a of schemaAfter) {
      if (!beforeSet.has(JSON.stringify(a))) {
        ok(LIVING_WORLD_TABLE_NAMES.includes(a['tbl_name'] as string), `新增了不属于七张新表的对象:${String(a['name'])}`);
      }
    }
  });

  test(`${drv} · 幂等:重复迁移 / 重复建表不报错、不清数据;已登记的版本不重复登记(applied=false,登记行唯一、applied_at 不变)`, () => {
    const { conn, db } = legacyFx(open);
    eq(migrateLivingWorld(db, 2000).applied, true);
    const store = createSqliteLivingWorldStore(conn);
    store.upsertNpc(mkNpc('n1'));
    store.adjustNpcItem('n1', 5, 3);
    store.appendChronicle(mkChron('c1', 'r1', 9));
    const before = dumpLiving(conn);
    for (const at of [3000, 4000]) {
      const r = migrateLivingWorld(db, at);
      eq([r.applied, r.drift], [false, false], `第 ${at} 次迁移`);
    }
    ensureLivingWorldTables(conn);
    ensureLivingWorldTables(db);
    createSqliteLivingWorldStore(conn);
    eq(dumpLiving(conn), before, '重复建表不许动数据');
    const rows = dumpTable(conn, 'schema_migrations').filter((m) => m['version'] === V);
    eq(rows.length, 1, '登记行必须唯一');
    eq(rows[0]!['applied_at'], 2000, '已登记的版本不许被后来的迁移改写');
    eq(store.getNpc('n1'), mkNpc('n1'));
    eq(store.npcItems('n1'), [{ itemId: 5, count: 3 }]);
  });

  test(`${drv} · 版本护栏:库里有不认识的版本(99)⇒ 拒绝且 DDL 未执行;v2..v6 的任意组合照样放行`, () => {
    const a = legacyFx(open);
    a.db.insert('schema_migrations', { version: 99, name: 'future', checksum: 'fnv1a:00000000', applied_at: 1 });
    let msg = '';
    try {
      migrateLivingWorld(a.db, 2000);
    } catch (e) {
      msg = (e as Error).message;
    }
    ok(/不认识/.test(msg), `应被版本护栏拒绝,实得:${msg}`);
    eq(livingTablesPresent(a.db), [], '被拒绝时 DDL 不许执行');

    const b = legacyFx(open);
    for (const v of [2, 3, 4, 5, 6]) b.db.insert('schema_migrations', { version: v, name: `legacy_v${v}`, checksum: 'fnv1a:00000000', applied_at: 1 });
    eq(migrateLivingWorld(b.db, 2000).applied, true);
  });

  test(`${drv} · 漂移:已登记 v${V} 的 checksum 与当前 DDL 不一致 ⇒ drift=true、applied=false、DDL 不执行(被删掉的表不会被悄悄建回)`, () => {
    const { db } = legacyFx(open);
    migrateLivingWorld(db, 2000);
    db.exec('DROP TABLE npc_genealogy');
    db.exec(`UPDATE schema_migrations SET checksum = 'fnv1a:00000000' WHERE version = ${V}`);
    const r = migrateLivingWorld(db, 3000);
    eq([r.drift, r.applied], [true, false]);
    ok(!db.tableNames().includes('npc_genealogy'), '漂移时 DDL 不许执行');
    db.exec(`UPDATE schema_migrations SET checksum = '${checksumOf(LIVING_WORLD_DDL)}' WHERE version = ${V}`);
    const again = migrateLivingWorld(db, 4000);
    eq([again.drift, again.applied], [false, false]);
    ok(db.tableNames().includes('npc_genealogy'), 'checksum 一致后同一份幂等 DDL 能把缺的表补回来(证明上面没执行不是因为 DDL 本身不可执行)');
  });

  test(`${drv} · 裸库(没有 schema_migrations)上迁移失败 ⇒ DDL 随事务回滚,不留「表建了、版本没登记」的半截库`, () => {
    const { db } = openFx(open);
    let threw = false;
    try {
      migrateLivingWorld(db, 1);
    } catch {
      threw = true;
    }
    ok(threw, '没有 schema_migrations 时应抛错');
    eq(livingTablesPresent(db), [], '失败后一张新表都不许留下');
    db.bootstrap(1);
    eq(migrateLivingWorld(db, 2).applied, true, '失败不许污染之后的正常迁移');
  });

  test(`${drv} · repo.ts 登记:已登记 v${V} 的库重走 bootstrap() 不被版本护栏拒绝(没登记 ⇒ 被当成「更新的程序建的库」而 fail-closed)`, () => {
    const { db } = legacyFx(open);
    migrateLivingWorld(db, 2000);
    db.bootstrap(3000);
    eq(db.tableNames().length, 16, '重走 bootstrap 不许动表数');
    eq(migrateLivingWorld(db, 4000).applied, false);
  });
});

test('repo.ts 登记:knownMigrationVersions() 含活态世界版本号,且全集里没有重复版本号', () => {
  const all = knownMigrationVersions();
  ok(all.includes(V), `knownMigrationVersions() 里没有 ${V}`);
  eq(new Set(all).size, all.length, `迁移版本号重复:${all.join(',')}(与别的迁移撞号会让登记行互相覆盖)`);
});

test('DDL 文本被钉住:已登记的库会拿 checksum 判漂移,所以不许原地改;要改表结构请走新的迁移版本号并同步这里', () => {
  eq(checksumOf(LIVING_WORLD_DDL), 'fnv1a:d85efbcc', 'LIVING_WORLD_DDL 被改动了:已登记 v7 的库会判成 checksum 漂移而拒绝启动');
  ok(!/--|\/\*/.test(LIVING_WORLD_DDL), 'DDL 里不许有注释:任何注释改动都会让 checksum 漂移,说明放在 TS 注释里');
});

/* ═════════════════════ 二、表结构 ═════════════════════ */

const EXPECT_COLUMNS: Record<string, string[]> = {
  npcs: ['npc_id', 'room_id', 'name', 'stage', 'level', 'xp', 'classes_json', 'traits_json', 'parents_json', 'home_room_id', 'state_json'],
  npc_inventory: ['npc_id', 'item_id', 'count', 'meta_json'],
  npc_relations: ['npc_id', 'target_id', 'target_type', 'affinity', 'trust', 'memory_summary'],
  quests: ['quest_id', 'room_id', 'source_type', 'category', 'issuer_npc_id', 'issuer_level', 'min_player_level',
    'difficulty_value', 'reward_value', 'max_reward_tier', 'status', 'objectives_json', 'rewards_json', 'accepted_by',
    'progress_json', 'expires_at'],
  quest_escrow: ['escrow_id', 'quest_id', 'npc_id', 'items_json', 'gold', 'locked_at'],
  world_chronicle: ['event_id', 'room_id', 'era', 'summary', 'actors_json', 'created_at'],
  npc_genealogy: ['npc_id', 'room_id', 'name', 'level', 'classes_json', 'parents_json', 'children_json', 'bequest_json',
    'archived_at', 'epitaph'],
};

const EXPECT_PK: Record<string, string[]> = {
  npcs: ['npc_id'],
  npc_inventory: ['npc_id', 'item_id'],
  npc_relations: ['npc_id', 'target_id'],
  quests: ['quest_id'],
  quest_escrow: ['escrow_id'],
  world_chronicle: ['event_id'],
  npc_genealogy: ['npc_id'],
};

/** 接口注释里的排序 / 过滤要求 ⇒ 索引(列顺序就是索引顺序)。 */
const EXPECT_INDEXES: Record<string, { table: string; cols: string[] }> = {
  idx_npcs_room_stage: { table: 'npcs', cols: ['room_id', 'stage'] },
  idx_quests_room_status: { table: 'quests', cols: ['room_id', 'status'] },
  idx_quest_escrow_npc: { table: 'quest_escrow', cols: ['npc_id'] },
  idx_world_chronicle_room_created: { table: 'world_chronicle', cols: ['room_id', 'created_at', 'event_id'] },
  idx_npc_genealogy_room_archived: { table: 'npc_genealogy', cols: ['room_id', 'archived_at', 'npc_id'] },
};

function indexCols(conn: SqlConnection, idx: string): string[] {
  return conn.all(`PRAGMA index_info("${idx}")`, [])
    .sort((a, b) => (a['seqno'] as number) - (b['seqno'] as number))
    .map((r) => r['name'] as string);
}

forEachDriver((drv, open) => {
  test(`${drv} · 结构:七张表的列名 / 主键与 types 文件口径一致;level / xp 是 INTEGER(无硬上限)`, () => {
    const { conn, db } = legacyFx(open);
    migrateLivingWorld(db, 1);
    eq(Object.keys(EXPECT_COLUMNS).sort(), [...LIVING_WORLD_TABLE_NAMES].sort());
    for (const [table, cols] of Object.entries(EXPECT_COLUMNS)) {
      const info = conn.all(`PRAGMA table_info("${table}")`, []);
      eq(info.map((c) => c['name'] as string), cols, `${table} 的列`);
      const pk = info.filter((c) => (c['pk'] as number) > 0).sort((a, b) => (a['pk'] as number) - (b['pk'] as number));
      eq(pk.map((c) => c['name'] as string), EXPECT_PK[table]!, `${table} 的主键`);
    }
    const typeOf = (table: string, col: string): unknown =>
      conn.all(`PRAGMA table_info("${table}")`, []).find((c) => c['name'] === col)?.['type'];
    eq(typeOf('npcs', 'level'), 'INTEGER');
    eq(typeOf('npcs', 'xp'), 'INTEGER');
    eq(typeOf('npc_genealogy', 'level'), 'INTEGER');
  });

  test(`${drv} · 结构:不加内存参考实现没有的约束(无外键、无 CHECK);只有两张小表是 WITHOUT ROWID`, () => {
    const { conn, db } = legacyFx(open);
    migrateLivingWorld(db, 1);
    for (const table of LIVING_WORLD_TABLE_NAMES) {
      eq(conn.all(`PRAGMA foreign_key_list("${table}")`, []), [], `${table} 不许有外键(参考实现里库存行不要求 NPC 行存在)`);
      const sql = String(conn.get('SELECT sql FROM sqlite_master WHERE type = \'table\' AND name = ?', [table])!['sql']);
      ok(!/\bCHECK\b/i.test(sql) && !/\bREFERENCES\b/i.test(sql), `${table} 不许有 CHECK / REFERENCES`);
      eq(/WITHOUT ROWID/i.test(sql), table === 'npc_inventory' || table === 'npc_relations', `${table} 的 WITHOUT ROWID`);
    }
    /* 外键缺席的行为后果:库存行可以先于 NPC 行落库 */
    const store = createSqliteLivingWorldStore(conn);
    eq(store.adjustNpcItem('ghost', 1, 2), 2);
  });

  test(`${drv} · 索引:按接口排序要求建了索引,列顺序正确;quest_escrow.quest_id 有唯一索引`, () => {
    const { conn, db } = legacyFx(open);
    migrateLivingWorld(db, 1);
    for (const [idx, spec] of Object.entries(EXPECT_INDEXES)) {
      const list = conn.all(`PRAGMA index_list("${spec.table}")`, []);
      ok(list.some((r) => r['name'] === idx), `${spec.table} 缺索引 ${idx}`);
      eq(indexCols(conn, idx), spec.cols, `${idx} 的列顺序`);
    }
    const escrowIdx = conn.all('PRAGMA index_list("quest_escrow")', []);
    ok(escrowIdx.some((r) => r['unique'] === 1 && indexCols(conn, r['name'] as string).join() === 'quest_id'),
      'quest_escrow 缺 UNIQUE(quest_id)(「一个任务至多一份托管」靠它守)');
  });

  test(`${drv} · 查询计划:热路径(史册 / 家谱「最新在前」、归档查未结托管)走索引,没有全表扫描与临时排序`, () => {
    const { conn, db } = legacyFx(open);
    migrateLivingWorld(db, 1);
    const cases: Array<[string, string, unknown[], string]> = [
      ['chronicleTop', HOT_SQL.chronicleTop, ['r1', 10], 'idx_world_chronicle_room_created'],
      ['genealogyTop', HOT_SQL.genealogyTop, ['r1', 10], 'idx_npc_genealogy_room_archived'],
      ['escrowByNpc', HOT_SQL.escrowByNpc, ['n1'], 'idx_quest_escrow_npc'],
    ];
    for (const [name, sql, params, idx] of cases) {
      const plan = conn.all(`EXPLAIN QUERY PLAN ${sql}`, params).map((r) => String(r['detail'])).join(' | ');
      ok(plan.includes(idx), `${name} 没走 ${idx}:${plan}`);
      ok(!/\bSCAN\b/.test(plan), `${name} 出现全表扫描:${plan}`);
      ok(!/TEMP B-TREE/i.test(plan), `${name} 出现临时排序:${plan}`);
    }
  });
});

/* ═════════════════════ 三、持久化往返 ═════════════════════ */

const NAMES = ['阿狸🦊', '李白', '𠮷野家', 'Ålex', "O'Brien", '🧙‍♂️法师', '', '東京'];

function nest(depth: number): unknown {
  return depth === 0 ? 'leaf' : { [`k${depth}`]: nest(depth - 1), arr: [depth, null, true], 'z键': 'v' };
}

interface Dataset {
  npcs: NpcRow[]; stock: Array<[string, number, number]>; rels: NpcRelationRow[]; quests: QuestRow[];
  escrows: QuestEscrowRow[]; chron: ChronicleRow[]; archive: NpcGenealogyRow[];
}

function dataset(): Dataset {
  const stages = ['CHILD', 'ADULT', 'RETIRED'] as const;
  const npcs: NpcRow[] = [];
  for (let i = 0; i < 30; i += 1) {
    npcs.push(mkNpc(`n${String(i).padStart(2, '0')}`, {
      roomId: i % 3 === 0 ? 'r2' : 'r1', name: `${NAMES[i % NAMES.length]}·${i}`, stage: stages[i % 3]!,
      level: i === 7 ? 1_000_000_007 : i, xp: i === 8 ? Number.MAX_SAFE_INTEGER : i * 977,
      classes: i % 2 === 0 ? { SWORDSMAN: i, MAGE: 2 } : { RANGER: 5 }, traits: ['慷慨', '🍵'],
      parents: i % 2 === 1 ? ['n00', 'n01'] : [], homeRoomId: i % 4 === 0 ? 'r1' : null,
      state: i === 3
        ? {
          path: Array.from({ length: 5000 }, (_, k) => k * 7 - 100), blob: '长🌟'.repeat(30000), deep: nest(60),
          emptyObj: {}, emptyArr: [], mix: [1, null, true, 'x', { a: 1.5 }],
        }
        : { act: 'idle', need: { hunger: i / 10, rest: 0.25 } },
    }));
  }
  const stock: Array<[string, number, number]> = [];
  for (let i = 0; i < 10; i += 1) for (const item of [1, 2, 10]) stock.push([`n${String(i).padStart(2, '0')}`, item, i + item]);
  /* 目标 id 带上序号 i,保证 (npcId, targetId) 复合键两两不同:键重复时后写覆盖先写,
     「读出与写入的原始行一致」就会变成拿第一次写入去比最后一次写入 */
  const rels: NpcRelationRow[] = Array.from({ length: 40 }, (_, i) => ({
    npcId: `n${String(i % 10).padStart(2, '0')}`, targetId: i % 2 === 0 ? `u:player${i}` : `n${String(10 + i).padStart(2, '0')}`,
    targetType: i % 2 === 0 ? 'PLAYER' : 'NPC', affinity: i - 20, trust: i / 8,
    memorySummary: i === 5 ? '记忆🌟'.repeat(25000) : '帮过忙',
  }));
  const statuses = ['PROPOSED', 'POSTED', 'ACCEPTED', 'READY_TO_TURN_IN', 'SETTLED', 'EXPIRED', 'CANCELLED'] as const;
  const quests: QuestRow[] = Array.from({ length: 12 }, (_, i): QuestRow => ({
    questId: `q${i}`, roomId: i % 2 === 0 ? 'r1' : 'r2', sourceType: i % 5 === 0 ? 'SCRIPTED_STORY' : 'NPC_DYNAMIC',
    category: 'GATHER_DELIVER', issuerNpcId: i % 5 === 0 ? null : `n${String(i).padStart(2, '0')}`, issuerLevel: i * 3,
    minPlayerLevel: i, difficultyValue: i * 12.5, rewardValue: i * 7.25, maxRewardTier: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5,
    status: statuses[i % 7]!,
    objectives: [{ type: 'DELIVER_ITEM', itemId: i, count: i + 1 }, { type: 'REACH_REGION', regionId: `北境·${i}` }],
    rewards: { gold: i * 10, items: [{ itemId: 3, count: i + 1 }], xp: i, affinity: 1, grants: [{ kind: 'RECIPE', id: `r${i}`, tier: 1 }] },
    acceptedBy: i % 3 === 0 ? 'u:alice' : null, progress: i % 2 === 0 ? {} : { '1': i, '0': 1 },
    expiresAt: i % 4 === 0 ? null : 1_700_000_000_000 + i,
  }));
  const escrows: QuestEscrowRow[] = Array.from({ length: 6 }, (_, i) => ({
    escrowId: `e${i}`, questId: `q${i}`, npcId: `n${String(i).padStart(2, '0')}`,
    items: [{ itemId: 3, count: 2 }, { itemId: 9, count: i + 1 }], gold: i * 5, lockedAt: 1_700_000_000_000 + i,
  }));
  const chron: ChronicleRow[] = Array.from({ length: 20 }, (_, i) => mkChron(`c${i}`, i % 2 === 0 ? 'r1' : 'r2', 1_700_000_000_000 + (i % 7), {
    summary: i === 4 ? '史诗🌟'.repeat(20000) : `第 ${i} 件大事 🌟`, actors: i % 3 === 0 ? [] : ['n00', `u:p${i}`],
  }));
  const archive: NpcGenealogyRow[] = ['n26', 'n27', 'n28'].map((id, i) => ({
    npcId: id, roomId: npcs.find((n) => n.npcId === id)!.roomId, name: `故人·${id}🕯️`, level: 40 + i, classes: { ALCHEMIST: 77 },
    parents: ['n00'], children: ['n20', 'n21'], bequest: [{ itemId: 5, count: 1 }], archivedAt: 1_700_000_000_100 + i, epitaph: '一生炼药,安然终老',
  }));
  return { npcs, stock, rels, quests, escrows, chron, archive };
}

/** 一部分写在 atomic 里,归档在 atomic 外(走 SAVEPOINT 路径):两条写入路径都要落盘。 */
function populate(s: LivingWorldStore, d: Dataset): void {
  s.atomic(() => {
    for (const n of d.npcs) s.upsertNpc(n);
    for (const [id, item, count] of d.stock) s.adjustNpcItem(id, item, count);
    for (const r of d.rels) s.upsertRelation(r);
    for (const q of d.quests) s.upsertQuest(q);
    for (const e of d.escrows) s.putEscrow(e);
    for (const c of d.chron) s.appendChronicle(c);
  });
  for (const g of d.archive) s.archiveNpc(g);
}

const ROOMS = ['r1', 'r2'];

function snapshotAll(s: LivingWorldStore, d: Dataset): unknown {
  const ids = d.npcs.map((n) => n.npcId);
  return {
    npcs: ROOMS.map((r) => s.listNpcs(r)),
    items: ids.map((id) => s.npcItems(id)),
    rels: d.rels.map((r) => s.getRelation(r.npcId, r.targetId)),
    quests: ROOMS.map((r) => s.listQuests(r)),
    escrows: d.quests.map((q) => s.getEscrowByQuest(q.questId)),
    chron: ROOMS.map((r) => s.listChronicle(r, 100)),
    gen: ROOMS.map((r) => s.listGenealogy(r, 100)),
    genById: ids.map((id) => s.getGenealogy(id)),
  };
}

/** 读出的每一行都要与**写入时的原始对象**深度一致(不是只与自己的另一次读出一致)。 */
function verifyOriginals(s: LivingWorldStore, d: Dataset): void {
  const archived = new Map(d.archive.map((g) => [g.npcId, g]));
  for (const n of d.npcs) {
    eq(s.getNpc(n.npcId), archived.has(n.npcId) ? null : n, `npc ${n.npcId}`);
    eq(s.getGenealogy(n.npcId), archived.get(n.npcId) ?? null, `genealogy ${n.npcId}`);
  }
  const want = new Map<string, Map<number, number>>();
  for (const [id, item, count] of d.stock) {
    const m = want.get(id) ?? new Map<number, number>();
    m.set(item, (m.get(item) ?? 0) + count);
    want.set(id, m);
  }
  for (const n of d.npcs) {
    const m = want.get(n.npcId) ?? new Map<number, number>();
    eq(s.npcItems(n.npcId), [...m.entries()].sort((a, b) => a[0] - b[0]).map(([itemId, count]) => ({ itemId, count })), `库存 ${n.npcId}`);
  }
  for (const r of d.rels) eq(s.getRelation(r.npcId, r.targetId), r, `relation ${r.npcId}->${r.targetId}`);
  for (const q of d.quests) eq(s.getQuest(q.questId), q, `quest ${q.questId}`);
  for (const e of d.escrows) eq(s.getEscrowByQuest(e.questId), e, `escrow ${e.escrowId}`);
  const chron = new Map(ROOMS.flatMap((r) => s.listChronicle(r, 100)).map((c) => [c.eventId, c]));
  eq(chron.size, d.chron.length, '史册条数');
  for (const c of d.chron) eq(chron.get(c.eventId), c, `chronicle ${c.eventId}`);
}

forEachDriver((writer, openW) => {
  test(`${writer} 写入 → 关闭 → 用每个驱动重开:七张表逐行深比较一致(含中文 / emoji / 超长 JSON),且与写入的原始行一致`, () => {
    const file = tmpFile(`rt-${writer}`);
    const d = dataset();
    eq(new Set(d.rels.map((r) => `${r.npcId}->${r.targetId}`)).size, d.rels.length, '数据集里的关系复合键必须两两不同');
    const w = openFx(openW, file);
    w.db.bootstrap(1000);
    migrateLivingWorld(w.db, 1000);
    const store = createSqliteLivingWorldStore(w.conn);
    populate(store, d);
    verifyOriginals(store, d);
    const snap = snapshotAll(store, d);
    const raw = dumpLiving(w.conn);
    for (const [table, rows] of Object.entries(raw)) ok(rows.length > 0, `${table} 是空的:往返比较会变成空话`);
    w.db.close();

    const bytes = statSync(file).size + (existsSync(`${file}-wal`) ? statSync(`${file}-wal`).size : 0);
    ok(bytes > 300_000, `文件库只有 ${bytes} 字节:超长 JSON 没真正落盘?`);

    for (const [reader, openR] of Object.entries(DRIVERS)) {
      const r = openFx(openR, file);
      const s2 = createSqliteLivingWorldStore(r.conn);
      eq(snapshotAll(s2, d), snap, `${reader} 重开后的 store 快照分叉`);
      verifyOriginals(s2, d);
      eq(dumpLiving(r.conn), raw, `${reader} 重开后的原始行分叉`);
      eq(migrateLivingWorld(r.db, 9999).applied, false, `${reader}:迁移登记应随文件持久化`);
      r.db.close();
    }
    rmDb(file);
  });
});

/* ═════════════════════ 三·五、事务锁 ═════════════════════ */

forEachDriver((drv, open) => {
  test(`${drv} · atomic 用 BEGIN IMMEDIATE:一进 atomic 就持有写锁(另一个连接此时写会被挡),提交 / 回滚后锁立即释放`, () => {
    const file = tmpFile(`lock-${drv}`);
    const a = openFx(open, file);
    a.db.bootstrap(1);
    migrateLivingWorld(a.db, 1);
    const store = createSqliteLivingWorldStore(a.conn);
    const other = open(file);
    /* better-sqlite3 默认会等 5 秒才报忙;归零,「被挡」才是立刻可见的 */
    other.exec('PRAGMA busy_timeout = 0');
    const tryWrite = (id: string): string => {
      try {
        other.run(
          'INSERT INTO world_chronicle (event_id, room_id, era, summary, actors_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [id, 'r1', 'e', 's', '[]', 1],
        );
        return 'ok';
      } catch (e) {
        return (e as Error).message;
      }
    };
    store.atomic(() => {
      /* 回调里一条语句都还没执行:IMMEDIATE 在 BEGIN 时就拿了写锁,DEFERRED 此时还没拿,别的连接照样写得进去 */
      const msg = tryWrite('x1');
      ok(/locked|busy/i.test(msg), `atomic 内另一个连接的写应被挡住(database is locked),实得:${msg}`);
    });
    eq(tryWrite('x2'), 'ok', '提交后锁必须释放');
    try {
      store.atomic(() => { throw new Error('boom'); });
    } catch { /* 预期 */ }
    eq(tryWrite('x3'), 'ok', '回滚后锁必须释放');
    eq(store.listChronicle('r1', 10).map((r) => r.eventId).sort(), ['x2', 'x3'], '被挡住的那一次写不许落库');
    other.close();
    a.db.close();
    rmDb(file);
  });
});

forEachDriver((drv, open) => {
  test(`${drv} · atomic 与旧表同连接:回调里用 db.insert 写旧表,回调抛错时旧表写入随之回滚、成功时一并提交(第二波要把玩家背包、NPC 库存、托管放进同一个原子结算)`, () => {
    const { conn, db } = legacyFx(open);
    migrateLivingWorld(db, 1);
    const store = createSqliteLivingWorldStore(conn);
    const addUser = (id: string): void => db.insert('users', { id, display_name: id, created_at: 1, updated_at: 1 });
    try {
      store.atomic(() => {
        addUser('u-rollback');
        store.upsertNpc(mkNpc('n1'));
        throw new Error('boom');
      });
    } catch { /* 预期 */ }
    eq(db.get('users', { id: 'u-rollback' }), undefined, '旧表写入必须随 atomic 一起回滚');
    eq(store.getNpc('n1'), null);
    store.atomic(() => {
      addUser('u-commit');
      store.upsertNpc(mkNpc('n2'));
    });
    ok(db.get('users', { id: 'u-commit' }) !== undefined, '成功的 atomic 要把旧表写入一并提交');
    eq(store.getNpc('n2'), mkNpc('n2'));
  });
});

/* ═════════════════════ 四、性能 ═════════════════════ */

const BENCH_OPS = 10_000;
const BENCH_ITEMS = 50;

/** 在同一个条目上 +1 / -1 成对出现:永不透支,终态等于初态,返回值之和可精确预期,压测不会变成空转。 */
function benchAdjust(open: Open, mode: 'autocommit' | 'atomic', drv: string): { ms: number; usPerOp: number } {
  const file = tmpFile(`perf-${drv}-${mode}`);
  const { conn, db } = openFx(open, file);
  db.bootstrap(1);
  migrateLivingWorld(db, 1);
  const s = createSqliteLivingWorldStore(conn);
  for (let i = 1; i <= BENCH_ITEMS; i += 1) s.adjustNpcItem('bench', i, 1);
  const run = (): number => {
    let acc = 0;
    for (let i = 0; i < BENCH_OPS; i += 1) acc += s.adjustNpcItem('bench', ((i >> 1) % BENCH_ITEMS) + 1, i % 2 === 0 ? 1 : -1);
    return acc;
  };
  const t0 = performance.now();
  const acc = mode === 'atomic' ? s.atomic(run) : run();
  const ms = performance.now() - t0;
  eq(acc, 3 * (BENCH_OPS / 2), '每一对 +1/-1 返回 2 与 1');
  const items = s.npcItems('bench');
  eq(items.length, BENCH_ITEMS);
  ok(items.every((x) => x.count === 1), '终态必须等于初态');
  db.close();
  rmDb(file);
  return { ms, usPerOp: (ms * 1000) / BENCH_OPS };
}

forEachDriver((drv, open) => {
  test(`${drv} · 性能:${BENCH_OPS} 次 adjustNpcItem,各自 autocommit vs 单个 atomic(Node ${process.version} headless,tmpfs,不是真机 / 生产机数据)`, () => {
    /* 交错取三轮、各取最快一轮:单轮耗时 0.7–0.9 s,背景负载(别的车道在跑 tsc / 套件)会把任意一轮拖慢,
       取最快一轮才不会因为一次抖动把「atomic 更快」判反 */
    let auto = benchAdjust(open, 'autocommit', drv);
    let batch = benchAdjust(open, 'atomic', drv);
    for (let i = 1; i < 3; i += 1) {
      const a = benchAdjust(open, 'autocommit', drv);
      if (a.ms < auto.ms) auto = a;
      const b = benchAdjust(open, 'atomic', drv);
      if (b.ms < batch.ms) batch = b;
    }
    console.log(`  [性能 ${drv}] ${BENCH_OPS} 次 adjustNpcItem:autocommit ${auto.ms.toFixed(1)} ms(${auto.usPerOp.toFixed(2)} μs/op)/ `
      + `单个 atomic ${batch.ms.toFixed(1)} ms(${batch.usPerOp.toFixed(2)} μs/op)/ 比值 ${(auto.ms / batch.ms).toFixed(1)}×`
      + '  [3 轮取最快;Node 22 headless,/tmp 是 tmpfs,不是真机 / 生产机数据]');
    ok(batch.ms < auto.ms, `批量写必须包进 atomic:atomic ${batch.ms.toFixed(1)} ms 应快于 autocommit ${auto.ms.toFixed(1)} ms`);
    ok(batch.usPerOp < 1000, `单个 atomic 内每次调整 ${batch.usPerOp.toFixed(1)} μs,远超预期(是否退化成了全表扫描?)`);
  });
});

/* ═════════════════════ 五、确定性 ═════════════════════ */

test('确定性:存储与迁移源码里没有 Date.now() / new Date() / Math.random()(时间由行里的字段带入)', () => {
  const strip = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  for (const rel of ['../server/src/db/livingworld_sqlite_store.ts', '../server/src/db/livingworld_schema.ts']) {
    const code = strip(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'));
    for (const banned of ['Date.now(', 'new Date(', 'Math.random(', 'performance.now(']) {
      ok(!code.includes(banned), `${rel} 里出现了 ${banned}`);
    }
  }
});

report('WS-FND-210');

/**
 * WS-FND-255 · 居民存档:主世界的居民(快脑)有 SQLite 连接时落进同一个档案库,重启后接着走。
 *
 * 守的是「玩家屏幕上多了什么」:重启服务器后,居民站在上次走到的地方、带着上次采到的东西、等级经验不丢;
 * 而不是全部回到名册出生点、口袋清空(此前 `createNpcLive` 写死内存库,`index.ts` 注释写明「居民的位置不进存档」)。
 *
 *   1 有连接:走动 / 采集 / 升级后,关库、用**新连接**重开(文件库),位置 / 等级 / 经验 / 库存逐位一致
 *     (假世界单测 + 主世界 `assemble({ overworld, dbPath })` 装配各一条)
 *   2 重开后 `seedNpcsFromDefs` 不重发物资、不覆盖已有行
 *   3 没有连接(内存模式 / 注入 MemoryDb)与基线逐位相同:同种子同拍数的内核状态哈希、位置、写回次数;
 *     有连接但全新库时同样逐位相同(落库不改变内核行为)
 *   4 库表数:构造惰性库不建表也不写;首次写居民才就地补七张表并登记 v7;非主世界装配(156 / 165 / 168 同款)一张不多
 *   5 写回节流常量未改,且节流仍然生效(库写次数 = 播种 + persists,不逐拍写)
 *   6 名册变了(改名 / 少一人 / 多一人 / 已退隐者)不崩、不覆盖库行、不写活已退隐者
 *   7 失败语义:缺表读回「没有」且不建表;半缺表愈合;只读时读照常、写原样抛;
 *     启动期库坏 ⇒ 装配层降级为内存居民(与无连接逐位相同);
 *     运行期库坏 ⇒ tick 不抛、居民冻结并如实报数、库恢复后接着走
 *
 * ## 基线读数从哪来
 * `BASE` 里的哈希 / 位置摘要 / persists 是在基线 `6cd28c3`(居民写死内存库)上用同一份假世界、同种子 7、
 * 从第 1 帧连续喂 448 / 1952 / 3200 帧实测的,不读被测实现。
 *
 * ## 为什么惰性库模块用动态导入
 * 实现还没写时,静态 import 会让整个文件加载崩溃、一条用例都跑不出来;这里改成「文件不在 ⇒ 每条用例以
 * 『功能缺失』为由失败」。文件在却有语法 / 导出错误 ⇒ 照常抛出来,不吞。
 *
 * 复现:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-255-resident-persist.test.ts`(Node 24 可直接 `node`)
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { SqliteDb, openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import type { SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { LIVING_WORLD_MIGRATION_VERSION, createUser, migrate } from '../server/src/db/repo.ts';
import { LIVING_WORLD_TABLE_NAMES } from '../server/src/db/livingworld_schema.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { NPC_STORE_RETRY_TICKS, createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLive, NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import {
  NPC_PERSIST_DRIFT, NPC_PERSIST_INTERVAL_MS, NPC_PERSIST_MIN_GAP_MS, seedNpcsFromDefs,
} from '../server/src/npc/npc_sim.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import type {
  ChronicleRow, LivingWorldStore, NpcGenealogyRow, NpcRelationRow, NpcRow, QuestEscrowRow, QuestRow,
} from '../server/src/npc/livingworld_types.ts';
import { dequantizePos, quantizePos } from '../shared/net/delta.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const ROOM = 'r_fnd255';
const SEED = 7;

/* ═════════════════ 惰性居民库(被测新模块)的动态加载 ═════════════════ */

type LazyFactory = (db: SqliteDb, nowMs: () => number) => LivingWorldStore;

const LAZY_URL = new URL('../server/src/db/livingworld_lazy_store.ts', import.meta.url);
const lazyMod: { createLazyLivingWorldStore: LazyFactory } | null = existsSync(fileURLToPath(LAZY_URL))
  ? ((await import(LAZY_URL.href)) as { createLazyLivingWorldStore: LazyFactory })
  : null;

function lazy(db: SqliteDb, nowMs: () => number = () => T0): LivingWorldStore {
  if (lazyMod === null) {
    throw new Error('功能缺失:server/src/db/livingworld_lazy_store.ts 尚不存在(居民存档还没做)');
  }
  return lazyMod.createLazyLivingWorldStore(db, nowMs);
}

/* ═════════════════ 夹具:临时目录、带探针 / 注入故障的连接 ═════════════════ */

const TMP = join(tmpdir(), `fnd255_${process.pid}`);
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
let seq = 0;
const freshPath = (): string => {
  seq += 1;
  return join(TMP, `world_${seq}.db`);
};

/** 注入故障只打居民路径上的三张表(npcs / npc_inventory / npc_genealogy),别的语句照常,装配其余部分不受影响。 */
const RESIDENT_SQL = /\b(npcs|npc_inventory|npc_genealogy)\b/;

interface Probe {
  conn: SqlConnection;
  runs: { sql: string; params: readonly unknown[] }[];
  execs: string[];
  poison: { on: boolean };
}

function probeConn(inner: SqlConnection): Probe {
  const runs: Probe['runs'] = [];
  const execs: string[] = [];
  const poison = { on: false };
  const gate = (sql: string): void => {
    if (poison.on && RESIDENT_SQL.test(sql)) throw new Error('SQLITE_IOERR: disk I/O error (255 注入)');
  };
  const conn: SqlConnection = {
    exec: (sql) => { gate(sql); execs.push(sql); inner.exec(sql); },
    all: (sql, p) => { gate(sql); return inner.all(sql, p); },
    get: (sql, p) => { gate(sql); return inner.get(sql, p); },
    run: (sql, p) => { gate(sql); runs.push({ sql, params: p }); return inner.run(sql, p); },
    transaction: (fn) => inner.transaction(fn),
    close: () => inner.close(),
  };
  return { conn, runs, execs, poison };
}

/** 打开(并迁移)一个文件库,外面包一层探针:数写语句、可注入故障。 */
function openProbed(path: string): { db: SqliteDb; probe: Probe } {
  const raw = openNodeSqlite(path);
  migrate(raw, T0);
  const probe = probeConn(raw.connection());
  return { db: new SqliteDb(probe.conn), probe };
}

/** 重开 = 全新连接、同一个文件(不是同一个连接对象)。 */
function reopen(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  migrate(db, T0);
  return db;
}

function closeQuiet(db: unknown): void {
  try {
    (db as { close(): void } | null)?.close();
  } catch {
    /* 运行时的 close() 已经关过它 */
  }
}

function throwsMsg(fn: () => unknown): string {
  try {
    fn();
    return '';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

interface NpcDbRow {
  npc_id: string;
  stage: string;
  level: number;
  xp: number;
  name: string;
  state_json: string;
}

const npcRows = (db: SqliteDb): NpcDbRow[] => {
  ok(db.tableNames().includes('npcs'), '居民没有落进档案库:库里没有 npcs 表');
  return db.raw<NpcDbRow>('SELECT * FROM npcs ORDER BY npc_id');
};
const invRows = (db: SqliteDb): Record<string, unknown>[] =>
  db.raw<Record<string, unknown>>('SELECT * FROM npc_inventory ORDER BY npc_id, item_id');
const brainOf = (r: NpcDbRow): { x: number; y: number } =>
  (JSON.parse(r.state_json) as { brain: { x: number; y: number } }).brain;
const versionsOf = (db: SqliteDb): number[] => db.select('schema_migrations').map((r) => Number(r.version));
const livingTablesIn = (db: { tableNames(): string[] }): string[] => {
  const names = db.tableNames();
  return LIVING_WORLD_TABLE_NAMES.filter((t) => names.includes(t));
};

/* ═════════════════ 假世界(与 tests/WS-FND-232 同一份手写常量,不读被测实现)═════════════════ */

const SOLID: ReadonlySet<number> = new Set([
  101, 102, 103, 104, 105, 106, 109, 110, 111, 112, 113, 114, 115, 116, 120, 122, 125, 128,
]);
const WSIZE = 200;
const WTOWN = { x: 20, y: 20 };
const WIDS = [101, 118, 121, 102, 105, 123];
const WGRID: [number, number, number][] = [];
for (let i = 0; i < 10; i += 1) {
  for (let j = 0; j < 10; j += 1) WGRID.push([100 + 2 * i, 100 + 2 * j, WIDS[(i * 10 + j) % WIDS.length]!]);
}
const WPROT: [number, number, number][] = [[30, 24, 101], [31, 24, 101], [33, 24, 102], [30, 26, 118]];
const WDEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));

function mkWorld(): { world: NpcLiveWorld; cells: Map<string, number> } {
  const cells = new Map<string, number>();
  for (const [x, y, o] of [...WGRID, ...WPROT]) cells.set(`${x},${y}`, o);
  const world: NpcLiveWorld = {
    mapSize: () => WSIZE,
    townCenter: () => WTOWN,
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE || SOLID.has(cells.get(`${cx},${cy}`) ?? 0);
    },
    resourceAt: (x, y) => cells.get(`${x},${y}`) ?? 0,
    harvestCell: (x, y) => {
      const k = `${x},${y}`;
      const o = cells.get(k);
      if (o === undefined) return { ok: false };
      cells.delete(k);
      return { ok: true, objId: o };
    },
  };
  return { world, cells };
}

/** 基线 6cd28c3 实测:同一份假世界、种子 7、从第 1 帧连续喂到各检查点。 */
const BASE = [
  { frames: 448, persists: 0, hash: 'd7bcd95e', posSha: 'd63b56da396ca2bb' },
  { frames: 1952, persists: 9, hash: '9885daf2', posSha: '101d21d6b5a057b6' },
  { frames: 3200, persists: 15, hash: 'e0368a2f', posSha: '6e336cf4526e0f40' },
] as const;
const BASE_WORLD_REMOVED = 72;

const posSha = (live: NpcLive): string =>
  createHash('sha1').update(JSON.stringify(live.positions())).digest('hex').slice(0, 16);

function stepTo(live: NpcLive, from: number, to: number): number {
  for (let f = from + 1; f <= to; f += 1) live.tick(f);
  return to;
}

function checkpoint(live: NpcLive, c: (typeof BASE)[number], who: string): void {
  eq(live.stats().persists, c.persists, `${who} ${c.frames} 帧:内核 persists 与基线相同`);
  eq(live.stateHash(), c.hash, `${who} ${c.frames} 帧:内核状态哈希与基线逐位相同`);
  eq(posSha(live), c.posSha, `${who} ${c.frames} 帧:居民位置与基线逐位相同`);
}

const ROW: NpcRow = {
  npcId: 'npc_t', roomId: ROOM, name: '测试居民', stage: 'ADULT', level: 1, xp: 0,
  classes: {}, traits: [], parents: [], homeRoomId: null, state: {},
};

/* ═════════════════ 主世界装配夹具 ═════════════════ */

const wireOf = (v: number): number => dequantizePos(quantizePos(v - 0.5));

function overworldOnFile(path: string) {
  const a = assemble({ overworld: true, dbPath: path });
  const sim = a.host as unknown as WorldSim;
  a.runtime.join({ userId: 'p1' });
  const h = OVERWORLD_NPCS[0]!.home;
  sim.setPlayerPos('p1', h.x + 0.5, h.y + 0.5);
  return { a, sim };
}

function ticks(sim: WorldSim, n: number): void {
  for (let i = 0; i < n; i += 1) sim.tick();
}

/* ═════════════════ 1 有连接:关库重开,位置 / 等级 / 经验 / 库存一致 ═════════════════ */

test('FND255-1a ★ 有连接:3200 帧后关库、新连接重开,居民库存 / 位置 / 等级 / 经验逐位一致(假世界)', () => {
  const path = freshPath();
  const { db, probe } = openProbed(path);
  const live1 = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, lazy(db));
  stepTo(live1, 0, 3200);
  const inv1 = WDEFS.map((d) => live1.inventoryOf(d.id));
  ok(probe.runs.length > 0, '夹具:居民确实往库里写了东西');
  const rows1 = npcRows(db);
  eq(rows1.length, WDEFS.length, '每位居民一行');
  ok(rows1.some((r) => r.level > 1 || r.xp > 0), '夹具:3200 帧后应有居民涨过经验(否则「经验一致」是空判据)');
  ok(inv1.some((s) => s.length > 0), '夹具:3200 帧后应有居民采到东西(否则「库存一致」是空判据)');
  const invDb1 = invRows(db);
  db.close();

  const db2 = reopen(path);
  const store2 = lazy(db2);
  const live2 = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, store2);
  WDEFS.forEach((d, i) => eq(live2.inventoryOf(d.id), inv1[i], `${d.id} 重开后库存与关库前逐位一致`));
  const pos2 = live2.positions();
  for (const r of rows1) {
    const p = pos2.find((q) => q.id === r.npc_id)!;
    eq(p.x, brainOf(r).x, `${r.npc_id} 重开后 x 等于库里写回的位置`);
    eq(p.y, brainOf(r).y, `${r.npc_id} 重开后 y 等于库里写回的位置`);
    const row = store2.getNpc(r.npc_id)!;
    eq(row.level, r.level, `${r.npc_id} 等级一致`);
    eq(row.xp, r.xp, `${r.npc_id} 经验一致`);
  }
  const moved = WDEFS.filter((d) => {
    const p = pos2.find((q) => q.id === d.id)!;
    return p.x !== d.home.x + 0.5 || p.y !== d.home.y + 0.5;
  }).length;
  ok(moved >= 4, `重开后走动过的居民不回出生点(实测 ${moved} 人不在出生点,期望 ≥ 4)`);
  eq(npcRows(db2), rows1, '重开装配不得改写居民行(播种不覆盖)');
  eq(invRows(db2), invDb1, '重开装配不得改写库存行(播种不重发)');
  db2.close();
});

test('FND255-1b ★ 主世界装配(overworld + 文件库):关库、重新装配后居民站在上次走到的地方,库里的行逐字不变', () => {
  const path = freshPath();
  const first = overworldOnFile(path);
  ticks(first.sim, 2000);
  first.a.runtime.close();
  closeQuiet(first.a.runtime.db);

  const rdb = openNodeSqlite(path);
  const rows1 = npcRows(rdb);
  const inv1 = invRows(rdb);
  closeQuiet(rdb);
  eq(rows1.length, OVERWORLD_NPCS.length, '主世界每位居民一行');
  const movedInDb = OVERWORLD_NPCS.filter((n) => {
    const b = brainOf(rows1.find((r) => r.npc_id === n.id)!);
    return Math.hypot(b.x - (n.home.x + 0.5), b.y - (n.home.y + 0.5)) > 0.01;
  }).length;
  ok(movedInDb >= 5, `夹具:2000 帧后库里应有走动过的居民(实测 ${movedInDb},期望 ≥ 5)`);

  const second = overworldOnFile(path);
  const pos = second.sim.npcWirePositions();
  ok(pos !== null && pos.length === OVERWORLD_NPCS.length, '重装配后居民下行名册完整');
  let atHome = 0;
  for (const n of OVERWORLD_NPCS) {
    const p = pos!.find((q) => q.id === n.id)!;
    const b = brainOf(rows1.find((r) => r.npc_id === n.id)!);
    eq(p.x, wireOf(b.x), `${n.id} 重装配后 x 是库里写回位置的线上口径`);
    eq(p.y, wireOf(b.y), `${n.id} 重装配后 y 是库里写回位置的线上口径`);
    if (p.x === n.home.x && p.y === n.home.y) atHome += 1;
  }
  ok(atHome <= OVERWORLD_NPCS.length - 5, `重装配后不该多数居民回到出生点(实测 ${atHome} 人在出生点)`);
  const db2 = second.a.runtime.db as SqliteDb;
  eq(npcRows(db2), rows1, '重装配不改写居民行');
  eq(invRows(db2), inv1, '重装配不改写库存行');

  const before = JSON.stringify(pos);
  ticks(second.sim, 400);
  ok(JSON.stringify(second.sim.npcWirePositions()) !== before, '重装配后居民接着走');
  second.a.runtime.close();
  closeQuiet(second.a.runtime.db);
});

/* ═════════════════ 2 播种在持久库上幂等 ═════════════════ */

test('FND255-2 ★ 重开后 seedNpcsFromDefs:不重发物资、不覆盖已有行(等级 / 经验 / 库存都是上次的)', () => {
  const path = freshPath();
  const defs = WDEFS.slice(0, 3);
  const kit = [{ itemId: 101, count: 3 }];
  const { db } = openProbed(path);
  const s1 = lazy(db);
  const r1 = seedNpcsFromDefs(s1, defs, ROOM, () => 0.5, () => kit);
  eq(r1.created.length, 3, '首次播种三人');
  eq(r1.issued, [{ itemId: 101, count: 9 }], '首次发 3×3 件');
  const a = s1.getNpc('npc_w_a')!;
  s1.upsertNpc({ ...a, level: 9, xp: 5 });
  eq(s1.adjustNpcItem('npc_w_a', 101, -1), 2, '夹具:npc_w_a 用掉一件');
  db.close();

  const db2 = reopen(path);
  const s2 = lazy(db2);
  const r2 = seedNpcsFromDefs(s2, defs, ROOM, () => 0.5, () => kit);
  eq(r2.created, [], '重开后不再创建');
  eq(r2.skipped.length, 3, '三人都跳过');
  eq(r2.issued, [], '★ 不重发物资');
  eq(s2.getNpc('npc_w_a')!.level, 9, '★ 已有行不覆盖:等级仍是 9');
  eq(s2.getNpc('npc_w_a')!.xp, 5, '★ 已有行不覆盖:经验仍是 5');
  eq(s2.npcItems('npc_w_a'), [{ itemId: 101, count: 2 }], '★ 库存仍是 2(不是被重发成 5 或 3)');
  eq(s2.npcItems('npc_w_c'), [{ itemId: 101, count: 3 }], '没动过的居民仍是 3');
  db2.close();
});

/* ═════════════════ 3 没有连接 / 全新库:与基线逐位相同 ═════════════════ */

test('FND255-3a 没有连接:与基线逐位相同(同种子同拍数的状态哈希 / 位置 / 写回次数 / 世界被采走的格数)', () => {
  const w = mkWorld();
  const total0 = w.cells.size;
  const live = createNpcLive(w.world, WDEFS, ROOM, SEED);
  let f = 0;
  for (const c of BASE) {
    f = stepTo(live, f, c.frames);
    checkpoint(live, c, '无连接');
  }
  eq(total0 - w.cells.size, BASE_WORLD_REMOVED, '世界被采走的格数与基线相同');
});

test('FND255-3b ★ 有连接但全新库:同种子同拍数与基线逐位相同(落库不改变内核行为)', () => {
  const { db } = openProbed(freshPath());
  const w = mkWorld();
  const total0 = w.cells.size;
  const live = createNpcLive(w.world, WDEFS, ROOM, SEED, lazy(db));
  let f = 0;
  for (const c of BASE) {
    f = stepTo(live, f, c.frames);
    checkpoint(live, c, '全新库');
  }
  eq(total0 - w.cells.size, BASE_WORLD_REMOVED, '世界被采走的格数与基线相同');
  db.close();
});

test('FND255-3c 主世界装配:memory:true 与注入 MemoryDb 两种「无连接」逐位相同,库里一张居民表都不建', () => {
  const run = (useMemoryDb: boolean) => {
    if (!useMemoryDb) return { a: assemble({ overworld: true, memory: true, db: null, archiveSink: null }), mem: null };
    const mem = new MemoryDb();
    migrate(mem, T0);
    createUser(mem, { id: 'u_owner', displayName: 'owner', nowMs: T0 });
    return { a: assemble({ overworld: true, db: mem, archiveSink: null }), mem };
  };
  const out: string[] = [];
  for (const useMem of [false, true]) {
    const { a, mem } = run(useMem);
    const sim = a.host as unknown as WorldSim;
    a.runtime.join({ userId: 'p1' });
    const h = OVERWORLD_NPCS[0]!.home;
    sim.setPlayerPos('p1', h.x + 0.5, h.y + 0.5);
    ticks(sim, 640);
    out.push(JSON.stringify(sim.npcWirePositions()));
    if (mem !== null) eq(livingTablesIn(mem), [], '注入 MemoryDb:没有居民表(没有 SQLite 连接 ⇒ 内存居民)');
  }
  ok(out[0] !== undefined && out[0] !== 'null', '夹具:居民下行有内容');
  eq(out[1], out[0], '注入 MemoryDb 与 memory:true 的居民位置逐位相同');
});

/* ═════════════════ 4 库表数:构造不建表,首次写才建 ═════════════════ */

test('FND255-4a ★ 构造惰性居民库与全部读口都不建表、不写库;首次写居民才补七张表并登记 v7(只登记一次)', () => {
  const { db, probe } = openProbed(freshPath());
  const n0 = db.tableNames().length;
  const e0 = probe.execs.length;
  const r0 = probe.runs.length;
  const s = lazy(db);
  eq(s.getNpc('npc_t'), null, '读:没有');
  eq(s.listNpcs(ROOM), [], '读:没有');
  eq(s.npcItems('npc_t'), [], '读:没有');
  eq(s.getGenealogy('npc_t'), null, '读:没有');
  eq(db.tableNames().length, n0, '★ 构造 + 读之后库表数不变');
  eq(probe.execs.length, e0, '★ 构造 + 读没有发过任何 DDL / exec');
  eq(probe.runs.length, r0, '★ 构造 + 读没有写过任何一行');
  eq(livingTablesIn(db), [], '七张表一张都没有');

  s.upsertNpc(ROW);
  eq(livingTablesIn(db).length, LIVING_WORLD_TABLE_NAMES.length, '首次写居民:七张表就地补齐');
  eq(db.tableNames().length, n0 + LIVING_WORLD_TABLE_NAMES.length, '库表数只多了这七张');
  eq(versionsOf(db).filter((v) => v === LIVING_WORLD_MIGRATION_VERSION).length, 1, 'v7 登记一次');
  const e1 = probe.execs.length;
  s.upsertNpc({ ...ROW, level: 2 });
  s.adjustNpcItem('npc_t', 101, 1);
  eq(probe.execs.length, e1, '建表只在第一次:之后的写不再发 DDL');
  eq(versionsOf(db).filter((v) => v === LIVING_WORLD_MIGRATION_VERSION).length, 1, 'v7 仍只登记一次');
  eq(s.getNpc('npc_t')!.level, 2, '读回写入');
  db.close();
});

test('FND255-4b 装配后的库表数:非主世界装配一张居民表都不多;主世界 + 文件库装配才补七张并登记 v7;MemoryDb 不建', () => {
  const p1 = freshPath();
  const plain = assemble({ dbPath: p1, sizeCells: 16, mobs: false });
  eq(livingTablesIn(plain.runtime.db as SqliteDb), [], '非主世界装配(156 / 165 / 168 同款):居民表一张不多');
  plain.runtime.close();
  closeQuiet(plain.runtime.db);

  const p2 = freshPath();
  const ow = assemble({ overworld: true, dbPath: p2 });
  const db = ow.runtime.db as SqliteDb;
  eq(livingTablesIn(db).length, LIVING_WORLD_TABLE_NAMES.length, '主世界 + 文件库装配:七张表补齐');
  eq(versionsOf(db).filter((v) => v === LIVING_WORLD_MIGRATION_VERSION).length, 1, 'v7 登记一次');
  eq(npcRows(db).length, OVERWORLD_NPCS.length, '播种把名册写进了库');
  ow.runtime.close();
  closeQuiet(ow.runtime.db);
});

/* ═════════════════ 5 写回节流 ═════════════════ */

test('FND255-5 ★ 写回节流:常量未改;库里 npcs 的写次数 = 播种 + 内核 persists(不逐拍写)', () => {
  eq(NPC_PERSIST_INTERVAL_MS, 60000, 'NPC_PERSIST_INTERVAL_MS 未改');
  eq(NPC_PERSIST_DRIFT, 8, 'NPC_PERSIST_DRIFT 未改');
  eq(NPC_PERSIST_MIN_GAP_MS, 15000, 'NPC_PERSIST_MIN_GAP_MS 未改');
  const { db, probe } = openProbed(freshPath());
  const live = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, lazy(db));
  const upserts = (): number => probe.runs.filter((r) => /INTO\s+npcs\b/i.test(r.sql)).length;
  eq(upserts(), WDEFS.length, '播种每人写一行,别的不写');
  let f = 0;
  for (const c of BASE) {
    f = stepTo(live, f, c.frames);
    eq(live.stats().persists, c.persists, `${c.frames} 帧:persists 与基线相同(节流没被放松)`);
    eq(upserts(), WDEFS.length + c.persists, `${c.frames} 帧:库写次数 = 播种 + persists(没有逐拍写)`);
  }
  db.close();
});

/* ═════════════════ 6 名册变了 ═════════════════ */

test('FND255-6 ★ 名册变了(改名 / 少一人 / 多一人 / 已退隐者):不崩、不覆盖库行、不写活已退隐者', () => {
  const path = freshPath();
  const A: readonly NpcDef[] = [WDEFS[0]!, WDEFS[1]!, WDEFS[2]!];
  const { db } = openProbed(path);
  const live1 = createNpcLive(mkWorld().world, A, ROOM, SEED, lazy(db));
  stepTo(live1, 0, 1500);
  db.connection().run("UPDATE npcs SET stage = 'RETIRED' WHERE npc_id = ?", ['npc_w_e']);
  const eBefore = db.raw<NpcDbRow>('SELECT * FROM npcs WHERE npc_id = ?', ['npc_w_e']);
  const eInvBefore = db.raw<Record<string, unknown>>('SELECT * FROM npc_inventory WHERE npc_id = ? ORDER BY item_id', ['npc_w_e']);
  db.close();

  const B: readonly NpcDef[] = [{ ...WDEFS[1]!, name: '改名后的居民' }, WDEFS[2]!, WDEFS[4]!];
  const db2 = reopen(path);
  const store2 = lazy(db2);
  let live2: NpcLive | null = null;
  eq(throwsMsg(() => { live2 = createNpcLive(mkWorld().world, B, ROOM, SEED, store2); }), '', '名册变了不许崩');
  const l2 = live2 as unknown as NpcLive;
  eq(throwsMsg(() => stepTo(l2, 0, 800)), '', '名册变了之后连续跑 800 帧不许崩');
  eq(l2.positions().map((p) => p.id), B.map((d) => d.id), '下行名册按新名册的顺序');
  eq(store2.getNpc('npc_w_a')!.name, '居民npc_w_a', '改名:已有行不被覆盖(库里仍是旧名)');
  ok(store2.getNpc('npc_w_d') !== null, '多一人:新居民播种进库');
  const c = store2.getNpc('npc_w_c');
  ok(c !== null && c.stage !== 'RETIRED', '少一人:被拿掉的居民行还在库里,没被删也没被退隐');
  const eAfter = db2.raw<NpcDbRow>('SELECT * FROM npcs WHERE npc_id = ?', ['npc_w_e']);
  eq(eAfter, eBefore, '★ 已退隐者的行逐字不变(没被写活、没被写回脑状态)');
  eq(db2.raw<Record<string, unknown>>('SELECT * FROM npc_inventory WHERE npc_id = ? ORDER BY item_id', ['npc_w_e']), eInvBefore,
    '★ 已退隐者的库存不变');
  const e = l2.positions().find((p) => p.id === 'npc_w_e')!;
  eq([e.x, e.y], [WDEFS[2]!.home.x + 0.5, WDEFS[2]!.home.y + 0.5], '已退隐者不走动:留在出生点');
  db2.close();
});

/* ═════════════════ 7 失败语义 ═════════════════ */

test('FND255-7a ★ 缺表:读回「没有」且不建表;写负库存与内存实现同一个错', () => {
  const { db } = openProbed(freshPath());
  const n0 = db.tableNames().length;
  const s = lazy(db);
  eq(s.listNpcs(ROOM, 'ADULT'), [], '缺表:listNpcs 没有');
  eq(s.listGenealogy(ROOM, 5), [], '缺表:listGenealogy 没有');
  eq(s.getRelation('a', 'b'), null, '缺表:getRelation 没有');
  eq(s.getQuest('q'), null, '缺表:getQuest 没有');
  eq(s.listQuests(ROOM), [], '缺表:listQuests 没有');
  eq(s.getEscrowByQuest('q'), null, '缺表:getEscrowByQuest 没有');
  eq(s.listChronicle(ROOM, 5), [], '缺表:listChronicle 没有');
  eq(db.tableNames().length, n0, '★ 读了一圈仍没建表');
  ok(throwsMsg(() => s.adjustNpcItem('npc_t', 101, -1)).includes('INSUFFICIENT_STOCK'),
    '缺表时扣不存在的库存:与内存实现同一个错(不透支)');
  db.close();
});

test('FND255-7b 半缺表愈合:已有的行照样读得到,缺的表补回来,丢了的数据不编造', () => {
  const { db } = openProbed(freshPath());
  const s1 = lazy(db);
  s1.upsertNpc(ROW);
  s1.adjustNpcItem('npc_t', 101, 2);
  db.connection().exec('DROP TABLE npc_inventory');
  const s2 = lazy(db);
  eq(s2.getNpc('npc_t')?.name, '测试居民', '半缺表:npcs 里已有的行照样读得到(播种不会把它当成「没有」而覆盖)');
  ok(db.tableNames().includes('npc_inventory'), '读到半缺表时把缺的补回来');
  eq(s2.npcItems('npc_t'), [], '丢了的库存就是丢了,不编造');
  eq(s2.adjustNpcItem('npc_t', 101, 1), 1, '补回来的表可写');
  db.close();
});

test('FND255-7c ★ 只读库:读照常;写原样抛(带只读原因)且不留半截表;启动期构造居民会抛(由装配层降级)', () => {
  const { db } = openProbed(freshPath());
  db.connection().exec('PRAGMA query_only = ON');
  const s = lazy(db);
  eq(s.getNpc('npc_t'), null, '只读:读照常');
  const msg = throwsMsg(() => s.upsertNpc(ROW));
  ok(/readonly|read-only|query_only/i.test(msg), `只读:写原样抛,带只读原因(实测「${msg}」)`);
  eq(livingTablesIn(db), [], '只读:没留下半截表');
  ok(throwsMsg(() => createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, lazy(db))) !== '',
    '启动期库不可写:createNpcLive 抛出(不假装成功),装配层据此降级');
  db.close();
});

test('FND255-7d ★ 启动期库坏(居民表读写都 I/O 错):装配不抛,降级为内存居民,居民照常走,库里不留居民表', () => {
  const path = freshPath();
  const { db, probe } = openProbed(path);
  createUser(db, { id: 'u_owner', displayName: 'owner', nowMs: T0 });
  probe.poison.on = true;
  let a: ReturnType<typeof assemble> | null = null;
  eq(throwsMsg(() => { a = assemble({ overworld: true, db }); }), '', '★ 居民库坏不许拖垮装配');
  const asm = a as unknown as ReturnType<typeof assemble>;
  const sim = asm.host as unknown as WorldSim;
  asm.runtime.join({ userId: 'p1' });
  const h = OVERWORLD_NPCS[0]!.home;
  sim.setPlayerPos('p1', h.x + 0.5, h.y + 0.5);
  const start = JSON.stringify(sim.npcWirePositions());
  ok(start !== 'null', '降级后仍挂着活居民(不是退回静态表)');
  eq(throwsMsg(() => ticks(sim, 1200)), '', '★ 降级后 tick 不抛');
  ok(JSON.stringify(sim.npcWirePositions()) !== start, '降级后居民照常走');
  probe.poison.on = false;
  eq(livingTablesIn(db), [], '库里不留居民表');
  closeQuiet(db);
});

test('FND255-7e ★ 运行期库故障:tick 不抛,居民冻结在最后位置并如实报数;库恢复后接着走、写回继续进库', () => {
  const { db, probe } = openProbed(freshPath());
  const live = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, lazy(db));
  const upserts = (): number => probe.runs.filter((r) => /INTO\s+npcs\b/i.test(r.sql)).length;
  let f = 0;
  f = stepTo(live, f, 1200);
  eq(live.storeHealth().failures, 0, '健康时失败计数为 0');
  eq(live.storeHealth().failing, false, '健康时不在故障态');
  const before = JSON.stringify(live.positions());
  probe.poison.on = true;
  eq(throwsMsg(() => { f = stepTo(live, f, f + 800); }), '', '★ 库故障不许从 tick 抛出去(world_sim 的 tick 外面没有 try/catch)');
  eq(JSON.stringify(live.positions()), before, '故障期居民冻结在最后一次好读数上(不瞬移、不乱跳)');
  const h = live.storeHealth();
  ok(h.failing && h.failures > 0, `故障被如实计数(实测 failing=${String(h.failing)} failures=${h.failures})`);
  ok(/disk I\/O/.test(h.lastError ?? ''), `故障原因可读(实测「${String(h.lastError)}」)`);
  probe.poison.on = false;
  const u0 = upserts();
  f = stepTo(live, f, f + 1600);
  ok(JSON.stringify(live.positions()) !== before, '库恢复后居民接着走');
  eq(live.storeHealth().failing, false, '库恢复后退出故障态');
  ok(upserts() > u0, '库恢复后写回继续进库');
  db.close();
});

/* ═════════════════ 8 惰性库的路由 / 迁移漂移 / 退避(第一轮改坏里存活的缺陷补的判据,只加不改旧的)═════════════════ */

type Outcome = { ok: unknown } | { err: string };

function outcome(fn: () => unknown): Outcome {
  try {
    return { ok: fn() ?? null };
  } catch (e) {
    return { err: e instanceof Error ? e.message : String(e) };
  }
}

const npcRow = (id: string, stage: NpcRow['stage'], room: string = ROOM): NpcRow => ({
  ...ROW, npcId: id, roomId: room, stage, name: `居民${id}`,
});
const questRow = (id: string, status: QuestRow['status']): QuestRow => ({
  questId: id, roomId: ROOM, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER', issuerNpcId: 'n1', issuerLevel: 7,
  minPlayerLevel: 2, difficultyValue: 120, rewardValue: 90, maxRewardTier: 2, status,
  objectives: [{ type: 'DELIVER_ITEM', itemId: 11, count: 5 }],
  rewards: { gold: 30, items: [{ itemId: 3, count: 2 }], xp: 15, affinity: 4, grants: [] },
  acceptedBy: null, progress: { '0': 2 }, expiresAt: 1_700_000_000_000,
});
const escrowRow = (id: string, questId: string, npcId: string): QuestEscrowRow => ({
  escrowId: id, questId, npcId, items: [{ itemId: 3, count: 2 }], gold: 30, lockedAt: 1000,
});
const chronicleRow = (id: string, at: number): ChronicleRow => ({
  eventId: id, roomId: ROOM, era: '第一纪元', summary: `事件 ${id}`, actors: ['n1'], createdAt: at,
});
const genealogyRow = (id: string, at: number): NpcGenealogyRow => ({
  npcId: id, roomId: ROOM, name: `故人-${id}`, level: 9, classes: { ALCHEMIST: 77 }, parents: ['p1'], children: ['c1'],
  bequest: [{ itemId: 5, count: 1 }], archivedAt: at, epitaph: '一生炼药',
});
const relationRow = (): NpcRelationRow => ({
  npcId: 'n1', targetId: 'u:alice', targetType: 'PLAYER', affinity: 12, trust: 3, memorySummary: '帮过忙',
});

/** 同一份操作序列;惰性库与内存参考实现各跑一遍,逐步比对。顺序是有意的:首个写入口是归档(全新库上)。 */
const SCRIPT: [string, (s: LivingWorldStore) => unknown][] = [
  ['getNpc 空', (s) => s.getNpc('n1')],
  ['listNpcs 空', (s) => s.listNpcs(ROOM)],
  ['npcItems 空', (s) => s.npcItems('n1')],
  ['listQuests 空', (s) => s.listQuests(ROOM)],
  ['listChronicle 空', (s) => s.listChronicle(ROOM, 5)],
  ['listGenealogy 空', (s) => s.listGenealogy(ROOM, 5)],
  ['★ 全新库上第一次写是 archiveNpc', (s) => s.archiveNpc(genealogyRow('n1', 10))],
  ['deleteEscrow 不存在', (s) => s.deleteEscrow('e1')],
  ['upsert n1 ADULT', (s) => s.upsertNpc(npcRow('n1', 'ADULT'))],
  ['upsert n2 RETIRED', (s) => s.upsertNpc(npcRow('n2', 'RETIRED'))],
  ['upsert n3 CHILD', (s) => s.upsertNpc(npcRow('n3', 'CHILD'))],
  ['upsert n4 别的房间', (s) => s.upsertNpc(npcRow('n4', 'ADULT', 'r_other'))],
  ['listNpcs 全部', (s) => s.listNpcs(ROOM)],
  ['listNpcs RETIRED', (s) => s.listNpcs(ROOM, 'RETIRED')],
  ['listNpcs ADULT', (s) => s.listNpcs(ROOM, 'ADULT')],
  ['listNpcs CHILD', (s) => s.listNpcs(ROOM, 'CHILD')],
  ['listNpcs 别的房间', (s) => s.listNpcs('r_other')],
  ['adjust +3', (s) => s.adjustNpcItem('n1', 101, 3)],
  ['adjust -1', (s) => s.adjustNpcItem('n1', 101, -1)],
  ['adjust -5 透支', (s) => s.adjustNpcItem('n1', 101, -5)],
  ['adjust 0', (s) => s.adjustNpcItem('n1', 101, 0)],
  ['adjust -2 到 0', (s) => s.adjustNpcItem('n1', 101, -2)],
  ['npcItems n1 已空', (s) => s.npcItems('n1')],
  ['upsertRelation', (s) => s.upsertRelation(relationRow())],
  ['getRelation', (s) => s.getRelation('n1', 'u:alice')],
  ['getRelation 无', (s) => s.getRelation('n1', 'u:bob')],
  ['upsertQuest q1 POSTED', (s) => s.upsertQuest(questRow('q1', 'POSTED'))],
  ['upsertQuest q2 SETTLED', (s) => s.upsertQuest(questRow('q2', 'SETTLED'))],
  ['listQuests POSTED', (s) => s.listQuests(ROOM, 'POSTED')],
  ['listQuests 全部', (s) => s.listQuests(ROOM)],
  ['getQuest q1', (s) => s.getQuest('q1')],
  ['getQuest 无', (s) => s.getQuest('q9')],
  ['putEscrow e1', (s) => s.putEscrow(escrowRow('e1', 'q1', 'n1'))],
  ['putEscrow 同任务重复', (s) => s.putEscrow(escrowRow('e2', 'q1', 'n1'))],
  ['getEscrowByQuest q1', (s) => s.getEscrowByQuest('q1')],
  ['adjust n1 +1', (s) => s.adjustNpcItem('n1', 101, 1)],
  ['archive n1 库存未清', (s) => s.archiveNpc(genealogyRow('n1', 20))],
  ['adjust n1 -1', (s) => s.adjustNpcItem('n1', 101, -1)],
  ['archive n1 托管未结', (s) => s.archiveNpc(genealogyRow('n1', 20))],
  ['deleteEscrow e1', (s) => s.deleteEscrow('e1')],
  ['appendChronicle ×3', (s) => {
    s.appendChronicle(chronicleRow('c1', 1));
    s.appendChronicle(chronicleRow('c2', 2));
    s.appendChronicle(chronicleRow('c3', 3));
  }],
  ['listChronicle 2', (s) => s.listChronicle(ROOM, 2)],
  ['atomic 提交', (s) => s.atomic(() => {
    s.upsertNpc(npcRow('n5', 'ADULT'));
    return s.getNpc('n5')?.npcId;
  })],
  ['atomic 回滚', (s) => s.atomic(() => {
    s.upsertNpc(npcRow('n6', 'ADULT'));
    throw new Error('回滚我');
  })],
  ['回滚后 getNpc n6', (s) => s.getNpc('n6')],
  ['atomic 嵌套', (s) => s.atomic(() => s.atomic(() => 1))],
  ['archive n1 成功', (s) => s.archiveNpc(genealogyRow('n1', 20))],
  ['getNpc n1 已归档', (s) => s.getNpc('n1')],
  ['getGenealogy n1', (s) => s.getGenealogy('n1')],
  ['listGenealogy', (s) => s.listGenealogy(ROOM, 5)],
  ['archive n1 再来', (s) => s.archiveNpc(genealogyRow('n1', 30))],
];

test('FND255-8a ★ 惰性库与内存参考实现逐步一致(读空 → 首写是归档 → 列表按 stage 过滤 → 库存 → 托管 → 归档拒绝顺序 → 事务)', () => {
  const { db } = openProbed(freshPath());
  const lz = lazy(db);
  const mem = createMemoryLivingWorldStore();
  const labels = SCRIPT.map(([l]) => l);
  const a = SCRIPT.map(([, fn]) => outcome(() => fn(lz)));
  const b = SCRIPT.map(([, fn]) => outcome(() => fn(mem)));
  labels.forEach((l, i) => eq(a[i]!, b[i]!, `${l}:惰性库与内存参考实现一致`));
  const at = (label: string): Outcome => a[labels.indexOf(label)]!;
  const idsOf = (label: string): string[] => ((at(label) as { ok: NpcRow[] }).ok).map((r) => r.npcId);
  /* 下面这些不依赖内存实现的对拍,直接钉住期望:对拍与被测同时漏掉同一件事时,这里仍会红。 */
  eq(at('★ 全新库上第一次写是 archiveNpc'), { err: 'NPC_NOT_FOUND' }, '全新库上第一次写就是归档:先建表,再如实报「没有这个居民」(不是空指针)');
  eq(at('deleteEscrow 不存在'), { err: 'ESCROW_NOT_FOUND' }, '删不存在的托管:ESCROW_NOT_FOUND');
  eq(idsOf('listNpcs 全部'), ['n1', 'n2', 'n3'], '全部:本房间三人,别的房间那位不在');
  eq(idsOf('listNpcs RETIRED'), ['n2'], '★ stage 过滤:只要 RETIRED');
  eq(idsOf('listNpcs ADULT'), ['n1'], '★ stage 过滤:只要 ADULT');
  eq(idsOf('listNpcs CHILD'), ['n3'], '★ stage 过滤:只要 CHILD');
  eq(idsOf('listNpcs 别的房间'), ['n4'], '房间隔离');
  eq(at('archive n1 库存未清'), { err: 'INVENTORY_NOT_EMPTY' }, '归档拒绝顺序:先查库存');
  eq(at('archive n1 托管未结'), { err: 'ESCROW_OUTSTANDING' }, '归档拒绝顺序:再查托管');
  eq(at('atomic 嵌套'), { err: 'NESTED_ATOMIC' }, 'atomic 不可嵌套');
  eq(at('回滚后 getNpc n6'), { ok: null }, '★ atomic 回调抛错 ⇒ 回滚:n6 没落库');
  eq(at('archive n1 再来'), { err: 'ALREADY_ARCHIVED' }, '已归档再归档');
  ok(a.filter((o) => 'err' in o).length >= 8, `夹具:序列里要有足够多的失败分支(实测 ${a.filter((o) => 'err' in o).length},期望 ≥ 8),否则对拍是空判据`);
  db.close();
});

test('FND255-8b ★ 全新库上每个写入口都能当「第一次写」:各自建出七张表并登记 v7,结果与内存参考实现一致', () => {
  const FIRST: [string, (s: LivingWorldStore) => unknown][] = [
    ['upsertNpc', (s) => s.upsertNpc(npcRow('n1', 'ADULT'))],
    ['adjustNpcItem', (s) => s.adjustNpcItem('n1', 101, 1)],
    ['upsertRelation', (s) => s.upsertRelation(relationRow())],
    ['upsertQuest', (s) => s.upsertQuest(questRow('q1', 'POSTED'))],
    ['putEscrow', (s) => s.putEscrow(escrowRow('e1', 'q1', 'n1'))],
    ['deleteEscrow', (s) => s.deleteEscrow('e1')],
    ['appendChronicle', (s) => s.appendChronicle(chronicleRow('c1', 1))],
    ['archiveNpc', (s) => s.archiveNpc(genealogyRow('n1', 10))],
    ['atomic', (s) => s.atomic(() => 7)],
  ];
  for (const [name, fn] of FIRST) {
    const { db } = openProbed(freshPath());
    const got = outcome(() => fn(lazy(db)));
    const want = outcome(() => fn(createMemoryLivingWorldStore()));
    eq(got, want, `${name}:全新库上做第一次写,结果与内存参考实现一致(不许是空指针)`);
    eq(livingTablesIn(db).length, LIVING_WORLD_TABLE_NAMES.length, `${name}:第一次写之后七张表齐了`);
    eq(versionsOf(db).filter((v) => v === LIVING_WORLD_MIGRATION_VERSION).length, 1, `${name}:v7 登记一次`);
    db.close();
  }
});

test('FND255-8c ★ atomic 当第一次写:提交落库、回调抛错整体回滚并原样重抛(全新库)', () => {
  const { db } = openProbed(freshPath());
  const s = lazy(db);
  eq(s.atomic(() => {
    s.upsertNpc(ROW);
    s.adjustNpcItem('npc_t', 101, 2);
    return '提交了';
  }), '提交了', '全新库上 atomic 是第一个写入口:先建表再开事务');
  eq(livingTablesIn(db).length, LIVING_WORLD_TABLE_NAMES.length, '七张表齐了');
  eq(s.getNpc('npc_t')?.name, '测试居民', '提交的行读得回');
  eq(s.npcItems('npc_t'), [{ itemId: 101, count: 2 }], '提交的库存读得回');
  eq(throwsMsg(() => s.atomic(() => {
    s.adjustNpcItem('npc_t', 101, 5);
    throw new Error('回滚我');
  })), '回滚我', '回调抛的错原样重抛');
  eq(s.npcItems('npc_t'), [{ itemId: 101, count: 2 }], '★ 回滚:库存仍是 2,不是 7');
  eq(throwsMsg(() => s.atomic(() => s.atomic(() => 1))), 'NESTED_ATOMIC', '嵌套仍抛 NESTED_ATOMIC');
  db.close();
});

test('FND255-8d ★ 迁移 checksum 漂移 ⇒ 拒写(LIVING_WORLD_MIGRATION_DRIFT),不建表、反复写反复拒;读照常回「没有」', () => {
  const { db } = openProbed(freshPath());
  db.insert('schema_migrations', {
    version: LIVING_WORLD_MIGRATION_VERSION, name: 'ws_fnd210_living_world', checksum: 'fnv1a:deadbeef', applied_at: T0,
  });
  const s = lazy(db);
  eq(s.getNpc('npc_t'), null, '漂移库:读仍回「没有」');
  const m1 = throwsMsg(() => s.upsertNpc(ROW));
  ok(m1.includes('LIVING_WORLD_MIGRATION_DRIFT'), `漂移 ⇒ 拒写,错因可读(实测「${m1}」)`);
  eq(livingTablesIn(db), [], '★ 拒写时一张居民表都没建');
  const m2 = throwsMsg(() => s.adjustNpcItem('npc_t', 101, 1));
  ok(m2.includes('LIVING_WORLD_MIGRATION_DRIFT'), '再写一次仍拒(不因为第一次失败就放行)');
  eq(livingTablesIn(db), [], '第二次拒写之后仍没有居民表');
  eq(versionsOf(db).filter((v) => v === LIVING_WORLD_MIGRATION_VERSION).length, 1, '登记行仍只有那一条(坏的),没有被覆盖或追加');
  db.close();
});

test('FND255-8e ★ 读路径只在第一次建内层:库里表已在时,第一次读补一次 DDL,之后的读一条 DDL 都不发', () => {
  const path = freshPath();
  const first = openProbed(path);
  lazy(first.db).upsertNpc(ROW);
  first.db.close();

  const { db, probe } = openProbed(path);
  const s = lazy(db);
  const e0 = probe.execs.length;
  eq(s.getNpc('npc_t')?.name, '测试居民', '重开后读得到');
  eq(probe.execs.length - e0, 1, '第一次读:内层工厂幂等补表,发一条 DDL');
  const e1 = probe.execs.length;
  for (let i = 0; i < 5; i += 1) {
    s.getNpc('npc_t');
    s.listNpcs(ROOM);
    s.npcItems('npc_t');
  }
  eq(probe.execs.length, e1, '★ 之后 15 次读一条 DDL 都不发(每个 8Hz 拍都读库,不能每次读都发 DDL)');
  db.close();
});

test('FND255-8f ★ 内存居民路径不吞错:世界口抛错原样从 tick 冒出去(与存档接线之前逐位相同)', () => {
  const w = mkWorld();
  const world: NpcLiveWorld = {
    ...w.world,
    players: () => {
      throw new Error('255 世界口爆炸');
    },
  };
  const live = createNpcLive(world, WDEFS, ROOM, SEED);
  eq(throwsMsg(() => stepTo(live, 0, 8)), '255 世界口爆炸', '★ 内存库路径没有兜底:错误照旧冒出去,不被计成「库故障」');
  eq(live.storeHealth(), { failing: false, failures: 0, lastError: null }, '内存居民恒为健康读数');
});

test('FND255-8g ★ 故障态退避:常量 8;90 个到点拍里只重试 ceil(90 / 9) = 10 次(不逐拍、不隔拍砸坏库)', () => {
  eq(NPC_STORE_RETRY_TICKS, 8, 'NPC_STORE_RETRY_TICKS 未改');
  const { db, probe } = openProbed(freshPath());
  const live = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, lazy(db));
  let f = stepTo(live, 0, 1200);
  eq(live.storeHealth().failures, 0, '前置:健康');
  probe.poison.on = true;
  const due = 90;
  f = stepTo(live, f, f + due * 4);
  eq(live.storeHealth().failures, Math.ceil(due / (NPC_STORE_RETRY_TICKS + 1)),
    '★ 第 1、10、19……个到点拍各试一次,中间 8 拍跳过;失败计数 = 试的次数');
  eq(live.storeHealth().failing, true, '仍在故障态');
  probe.poison.on = false;
  db.close();
});

/* ═════════════════ 9 第二轮改坏里存活的缺陷补的判据(名册视图 / 健康读数是副本 / 告警只记一行 / 迁移时钟),只加不改旧的 ═════════════════ */

/** 临时接管 `console.warn`,把告警行收下来(用完一定还原)。 */
function captureWarn<T>(fn: () => T): { value: T; lines: string[] } {
  const orig = console.warn;
  const lines: string[] = [];
  console.warn = (...a: unknown[]): void => {
    lines.push(a.map((x) => String(x)).join(' '));
  };
  try {
    return { value: fn(), lines };
  } finally {
    console.warn = orig;
  }
}

test('FND255-9a ★ 名册外的居民是看不见的:库里躺着名册已拿掉的人(ADULT),他不走、不采、不写回', () => {
  const path = freshPath();
  const A: readonly NpcDef[] = [WDEFS[0]!, WDEFS[1]!, WDEFS[2]!];
  const { db } = openProbed(path);
  const live1 = createNpcLive(mkWorld().world, A, ROOM, SEED, lazy(db));
  stepTo(live1, 0, 3200);
  const cRow = (d: SqliteDb): NpcDbRow[] => d.raw<NpcDbRow>('SELECT * FROM npcs WHERE npc_id = ?', ['npc_w_c']);
  const cInv = (d: SqliteDb): Record<string, unknown>[] =>
    d.raw<Record<string, unknown>>('SELECT * FROM npc_inventory WHERE npc_id = ? ORDER BY item_id', ['npc_w_c']);
  const rowBefore = cRow(db);
  const invBefore = cInv(db);
  eq(rowBefore.length, 1, '夹具:npc_w_c 在库里有一行');
  eq(rowBefore[0]!.stage, 'ADULT', '夹具:npc_w_c 不是 RETIRED(只是名册里没有他了)');
  ok(invBefore.length > 0, '夹具:npc_w_c 在名册还有他的时候采到过东西(否则「库存不变」是空判据)');
  db.close();

  const B: readonly NpcDef[] = [WDEFS[1]!, WDEFS[2]!, WDEFS[4]!];
  const db2 = reopen(path);
  const live2 = createNpcLive(mkWorld().world, B, ROOM, SEED, lazy(db2));
  stepTo(live2, 0, 3200);
  eq(cRow(db2), rowBefore, '★ 名册外的人的行逐字不变(没被内核载入、没被写回新位置)');
  eq(cInv(db2), invBefore, '★ 名册外的人的库存逐字不变(没在后台继续采集)');
  eq(live2.positions().map((p) => p.id), B.map((d) => d.id), '下行名册只有名册里的人');
  db2.close();
});

test('FND255-9b ★ storeHealth 交出的是副本:调用方改它不会改到内部读数', () => {
  const live = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED);
  const h = live.storeHealth();
  h.failures = 99;
  h.failing = true;
  h.lastError = '被调用方改了';
  eq(live.storeHealth(), { failing: false, failures: 0, lastError: null }, '★ 内部读数没被外面的改动污染');
});

test('FND255-9c ★ 告警只记一行:进入故障态一行(带原因)、恢复一行(带累计失败数),退避重试期间不刷屏', () => {
  const { db, probe } = openProbed(freshPath());
  const live = createNpcLive(mkWorld().world, WDEFS, ROOM, SEED, lazy(db));
  let f = stepTo(live, 0, 1200);
  probe.poison.on = true;
  const down = captureWarn(() => stepTo(live, f, f + 90 * 4));
  f = down.value;
  ok(live.storeHealth().failures >= 5, `夹具:故障期里撞过多次坏库才有「不刷屏」可言(实测 ${live.storeHealth().failures} 次)`);
  const downLines = down.lines.filter((l) => l.includes('居民库出错'));
  eq(downLines.length, 1, `★ 撞了 ${live.storeHealth().failures} 次坏库,「居民库出错」只记一行`);
  ok(downLines[0]!.includes('disk I/O'), '告警里带原因');
  probe.poison.on = false;
  const up = captureWarn(() => stepTo(live, f, f + 200));
  const upLines = up.lines.filter((l) => l.includes('居民库恢复'));
  eq(upLines.length, 1, '恢复只记一行');
  ok(upLines[0]!.includes(`累计失败 ${live.storeHealth().failures}`), '恢复的那一行带累计失败数');
  eq(up.lines.filter((l) => l.includes('居民库出错')).length, 0, '恢复之后不再有「出错」告警');
  db.close();
});

test('FND255-9d ★ 启动期降级会如实告警:一行,说明「居民库不可用 / 降级」并带原因(不静默吞)', () => {
  const { db, probe } = openProbed(freshPath());
  createUser(db, { id: 'u_owner', displayName: 'owner', nowMs: T0 });
  probe.poison.on = true;
  const cap = captureWarn(() => assemble({ overworld: true, db }));
  probe.poison.on = false;
  const lines = cap.lines.filter((l) => l.includes('居民库不可用'));
  eq(lines.length, 1, '★ 降级告警恰好一行');
  ok(lines[0]!.includes('降级'), '告警里说明发生了降级');
  ok(lines[0]!.includes('disk I/O'), '告警里带原因');
  closeQuiet(db);
});

test('FND255-9e ★ 迁移登记的时间取装配注入的时钟(不是 0、也不是墙上时钟)', () => {
  const CLK = T0 + 123_456;
  const a = assemble({ overworld: true, dbPath: freshPath(), clock: { nowMs: () => CLK } });
  const db = a.runtime.db as SqliteDb;
  const row = db.select('schema_migrations').find((r) => Number(r.version) === LIVING_WORLD_MIGRATION_VERSION);
  ok(row !== undefined, '夹具:主世界 + 文件库装配已登记 v7');
  eq(Number(row!.applied_at), CLK, '★ v7 的登记时间就是注入时钟给的那一刻');
  a.runtime.close();
  closeQuiet(db);
});

/* ═════════════════ 收尾 ═════════════════ */

rmSync(TMP, { recursive: true, force: true });
report('WS-FND-255 居民存档');

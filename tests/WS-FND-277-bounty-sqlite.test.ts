/**
 * WS-FND-277 · 悬赏装配在 SQLite 居民库(生产路径)上的判据(GAME-VISION G19 ⑦)。
 *
 * 为什么要有这一套:264 / 265 / 267 / 271 的提案器、板、泵全跑在**内存居民库**上,而生产装配
 * (`index.ts`:`archiveDb instanceof SqliteDb` ⇒ `createLazyLivingWorldStore` ⇒ `createNpcLive` ⇒
 * `createBountyService(live.livingStore(), ...)`)用的是 SQLite。两种库的差别可能出在:
 * 事务边界(`postQuest` 一个事务里「居民库存 → 托管 → 任务行」)、`listQuests` 的顺序与字段往返
 * (`expiresAt` 的 null / 数值、`objectives` / `rewards` 的 JSON)、名册视图、惰性建表、重启后读回。
 *
 * 判据分层:
 *   1..5   同种子同库存下 SQLite 与内存库逐项相等;发布即锁定;到期退款;泵 N 拍;长跑对拍;
 *   6..8   重启往返(文件库关库重开)、惰性建表、字段往返与抛错约定;
 *   9..12  库故障:读写全断、发布中途写失败、退款中途写失败、库句柄被关(真 node:sqlite 抛错);
 *   13     名册视图(库里名册外的人不能当发布者);
 *   14..15 完整 `assemble({ overworld: true, db: <SqliteDb 文件库> })`:出单、重启不连发、重启后到期扫除。
 *
 * 判据名前缀带尾随空格(`FND277-1 ` 与 `FND277-10 ` 不会互相误匹配)。
 *
 * 没验到的(如实写):better-sqlite3(本机没验过)、Node v24(本机跑的是 tsx + Node v22 的 node:sqlite)、
 * 真浏览器、读档 / 回滚 / 崩溃下居民库与世界存档的跨库不一致(R1,不在本车道)、多进程并发写。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-277-bounty-sqlite.test.ts
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { SqliteDb, openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import type { SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { LIVING_WORLD_MIGRATION_VERSION, createUser, migrate } from '../server/src/db/repo.ts';
import { LIVING_WORLD_TABLE_NAMES } from '../server/src/db/livingworld_schema.ts';
import { createLazyLivingWorldStore } from '../server/src/db/livingworld_lazy_store.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { assemble } from '../server/src/index.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import type { ItemStack, LivingWorldStore, NpcRow, QuestRow } from '../server/src/npc/livingworld_types.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { BOUNTY_TTL_MS, MAX_OPEN_PER_ROOM, MIN_POST_GAP_MS, proposeOne } from '../server/src/quests/bounty_proposer.ts';
import { EXPIRE_EVERY_MS, createBountyService } from '../server/src/quests/bounty_pump.ts';
import { expireDue } from '../server/src/quests/dynamic_quest.ts';

/* ═════════════════ 夹具:临时目录、居民、库存、账本 ═════════════════ */

const ROOM = 'r277';
const ROOM_MAIN = 'room_main';
const T0 = 1_000_000;
const NPCS = ['npc_a', 'npc_b', 'npc_c', 'npc_d'];
/** 每位居民的出生库存:三种精炼品,件数都高于自留量 `KEEP_PER_ITEM = 3`,提案器才有东西可托管。 */
const STOCK: readonly ItemStack[] = [{ itemId: 151, count: 10 }, { itemId: 152, count: 8 }, { itemId: 153, count: 7 }];
/** 全房「居民库存 + 托管」按 itemId 的总账:守恒就是这张表不变。 */
const INITIAL: Record<number, number> = { 151: 40, 152: 32, 153: 28 };
const INITIAL_INV: Record<string, ItemStack[]> = Object.fromEntries(
  NPCS.map((id) => [id, STOCK.map((s) => ({ ...s }))]),
);
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

const TMP = join(fileURLToPath(new URL('../.tmp/', import.meta.url)), `fnd277_${process.pid}`);
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
let seq = 0;
const freshPath = (): string => {
  seq += 1;
  return join(TMP, `world_${seq}.db`);
};

function closeQuiet(db: unknown): void {
  try {
    (db as { close(): void } | null)?.close();
  } catch {
    /* 运行时的 close() 已经关过它 */
  }
}

function npcRow(npcId: string, level: number, roomId: string): NpcRow {
  return {
    npcId, roomId, name: npcId, stage: 'ADULT', level, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

function seedWorld(store: LivingWorldStore): LivingWorldStore {
  for (const id of NPCS) {
    store.upsertNpc(npcRow(id, 20, ROOM));
    for (const s of STOCK) store.adjustNpcItem(id, s.itemId, s.count);
  }
  return store;
}

const memWorld = (): LivingWorldStore => seedWorld(createMemoryLivingWorldStore());

interface SqlWorld {
  db: SqliteDb;
  store: LivingWorldStore;
}

/** 与生产装配同款:`openNodeSqlite` + `migrate` + 惰性居民库(`index.ts` 里用的就是它)。 */
function sqlWorld(path: string, seeded = true): SqlWorld {
  const db = openNodeSqlite(path);
  migrate(db, T0);
  const store = createLazyLivingWorldStore(db, () => T0);
  return { db, store: seeded ? seedWorld(store) : store };
}

/** 重开 = 全新连接、同一个文件(不是同一个连接对象)。 */
function reopen(path: string): SqlWorld {
  return sqlWorld(path, false);
}

function ledger(store: LivingWorldStore): Record<number, number> {
  const t: Record<number, number> = {};
  const add = (s: ItemStack): void => {
    t[s.itemId] = (t[s.itemId] ?? 0) + s.count;
  };
  for (const id of NPCS) for (const s of store.npcItems(id)) add(s);
  for (const q of store.listQuests(ROOM)) {
    const e = store.getEscrowByQuest(q.questId);
    if (e !== null) for (const s of e.items) add(s);
  }
  return t;
}

const invs = (store: LivingWorldStore): Record<string, ItemStack[]> =>
  Object.fromEntries(NPCS.map((id) => [id, store.npcItems(id)]));

const countRows = (db: SqliteDb, table: string): number =>
  Number(db.raw<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]!.n);

/** 发布者库存应该是「出生库存减去托管走的那几叠」,别人分毫不动;归零的行会被删。 */
function expectedInv(issuer: string, taken: readonly ItemStack[]): Record<string, ItemStack[]> {
  return Object.fromEntries(NPCS.map((id) => [id, STOCK
    .map((s) => ({
      itemId: s.itemId,
      count: s.count - (id === issuer ? (taken.find((t) => t.itemId === s.itemId)?.count ?? 0) : 0),
    }))
    .filter((s) => s.count > 0)]));
}

function post(store: LivingWorldStore, seed: number, at = T0): QuestRow {
  const out = proposeOne(store, ROOM, seed, at);
  if (!out.posted) throw new Error(`夹具:种子 ${seed} 没出单:${JSON.stringify(out)}`);
  return out.quest;
}

function pumpRig(store: LivingWorldStore, seed = 7, at = T0): {
  clock: { now: number };
  svc: ReturnType<typeof createBountyService>;
} {
  const clock = { now: at };
  return { clock, svc: createBountyService(store, ROOM, seed, () => clock.now) };
}

/** tick 一次,吞掉泵的 `console.warn`;返回抛出的错误信息(应为空串)与告警行。 */
function tickQuiet(svc: { tick(): void }): { thrown: string; lines: string[] } {
  const lines: string[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]): void => {
    lines.push(a.map(String).join(' '));
  };
  let thrown = '';
  try {
    svc.tick();
  } catch (e) {
    thrown = e instanceof Error ? e.message : String(e);
  } finally {
    console.warn = orig;
  }
  return { thrown, lines };
}

function throwsMsg(fn: () => unknown): string {
  try {
    fn();
    return '';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/* ═════════════════ 1 同种子同库存:SQLite 与内存库逐项相等 ═════════════════ */

test('FND277-1 ★ 同种子同库存:SQLite(:memory: 与文件库)上 proposeOne 的出单与内存库逐项相等', () => {
  for (const seed of SEEDS) {
    const mem = memWorld();
    const a = sqlWorld(':memory:');
    const b = sqlWorld(freshPath());
    const m = proposeOne(mem, ROOM, seed, T0);
    ok(m.posted, `夹具:种子 ${seed} 在内存库上必须出单(实际 ${JSON.stringify(m)})`);
    eq(proposeOne(a.store, ROOM, seed, T0), m, `种子 ${seed}::memory: 库的出单与内存库逐项相等`);
    eq(proposeOne(b.store, ROOM, seed, T0), m, `种子 ${seed}:文件库的出单与内存库逐项相等`);
    const q = mem.listQuests(ROOM)[0]!;
    for (const [label, w] of [[':memory:', a], ['文件库', b]] as const) {
      eq(w.store.listQuests(ROOM), mem.listQuests(ROOM), `种子 ${seed}:${label} listQuests 读回与内存库相等`);
      eq(w.store.getEscrowByQuest(q.questId), mem.getEscrowByQuest(q.questId), `种子 ${seed}:${label} 托管读回相等`);
      eq(invs(w.store), invs(mem), `种子 ${seed}:${label} 全员库存相等`);
    }
    closeQuiet(a.db);
    closeQuiet(b.db);
  }
  /* 字面量钉:种子 7、T0 的首单,从 SQLite 读回的每个字段(不是只对拍,免得两边一起错)。 */
  const w = sqlWorld(freshPath());
  post(w.store, 7);
  const q = w.store.listQuests(ROOM)[0]!;
  eq(q.questId, 'dyn_r277_00000001', 'questId 方案');
  eq(q.sourceType, 'NPC_DYNAMIC');
  eq(q.status, 'POSTED');
  eq(q.roomId, ROOM);
  eq(q.expiresAt, T0 + BOUNTY_TTL_MS, 'expiresAt 是发布时刻加有效期的**数值**(不是 null、不是 undefined)');
  eq(q.acceptedBy, null);
  eq(q.progress, {});
  ok(NPCS.includes(q.issuerNpcId!), '发布者是成年居民');
  ok(q.objectives.length > 0 && q.rewards.items.length > 0, 'objectives / rewards 的 JSON 读回非空');
  closeQuiet(w.db);
});

/* ═════════════════ 2 发布即锁定 ═════════════════ */

test('FND277-2 ★ 发布即锁定:发布者库存恰好少了报酬、托管恰好有、全房逐 itemId 对账守恒(SQLite 文件库)', () => {
  for (const seed of SEEDS) {
    const { db, store } = sqlWorld(freshPath());
    eq(ledger(store), INITIAL, `种子 ${seed} 夹具:出生总账`);
    const q = post(store, seed);
    const esc = store.getEscrowByQuest(q.questId);
    ok(esc !== null, `种子 ${seed}:发布后必须有托管`);
    eq(esc!.items, q.rewards.items, `种子 ${seed}:托管的物品就是报酬`);
    eq(esc!.npcId, q.issuerNpcId, `种子 ${seed}:托管记在发布者名下`);
    eq(esc!.gold, 0);
    eq(esc!.lockedAt, T0, `种子 ${seed}:锁定时刻是发布时刻`);
    eq(invs(store), expectedInv(q.issuerNpcId!, q.rewards.items), `种子 ${seed}:发布者库存少了恰好报酬,别人没动`);
    eq(ledger(store), INITIAL, `种子 ${seed}:发布后逐 itemId 总账不变`);
    eq(countRows(db, 'quest_escrow'), 1, `种子 ${seed}:托管真的落进了 quest_escrow 表`);
    eq(countRows(db, 'quests'), 1, `种子 ${seed}:任务行真的落进了 quests 表`);
    const taken = q.rewards.items.reduce((n, s) => n + s.count, 0);
    eq(Number(db.raw<{ n: number }>('SELECT sum(count) AS n FROM npc_inventory')[0]!.n), 100 - taken,
      `种子 ${seed}:npc_inventory 表里的件数少了恰好报酬`);
    closeQuiet(db);
  }
});

/* ═════════════════ 3 到期退款 ═════════════════ */

test('FND277-3 ★ 到期 expireDue 退款:到期前一毫秒不退、到期即原路退回、总账与逐人库存守恒、再扫不二次退还', () => {
  for (const seed of SEEDS) {
    const { db, store } = sqlWorld(freshPath());
    const q = post(store, seed);
    const due = q.expiresAt!;
    eq(expireDue(store, ROOM, due - 1), { refunded: [], orphaned: [] }, `种子 ${seed}:差 1 毫秒不到期`);
    eq(store.getQuest(q.questId)!.status, 'POSTED');
    ok(store.getEscrowByQuest(q.questId) !== null, `种子 ${seed}:没到期托管还在`);
    eq(expireDue(store, ROOM, due), { refunded: [q.questId], orphaned: [] }, `种子 ${seed}:到期即退`);
    eq(store.getQuest(q.questId)!.status, 'EXPIRED');
    eq(store.getEscrowByQuest(q.questId), null, `种子 ${seed}:托管已释放`);
    eq(countRows(db, 'quest_escrow'), 0, `种子 ${seed}:quest_escrow 表里没有残留`);
    eq(invs(store), INITIAL_INV, `种子 ${seed}:退款后每位居民的库存回到出生值(不多不少)`);
    eq(ledger(store), INITIAL, `种子 ${seed}:退款后总账不变`);
    eq(expireDue(store, ROOM, due + 1_000_000), { refunded: [], orphaned: [] }, `种子 ${seed}:再扫是幂等的`);
    eq(invs(store), INITIAL_INV, `种子 ${seed}:再扫不二次退还`);
    closeQuiet(db);
  }
});

/* ═════════════════ 4 泵:首拍、封顶、间隔 ═════════════════ */

test('FND277-4 ★ 泵在 SQLite 上跑 N 拍:首拍出单、间隔不足不发、MAX_OPEN_PER_ROOM 封顶、失败计数为 0', () => {
  for (const [label, w] of [['SQLite :memory:', sqlWorld(':memory:')], ['SQLite 文件库', sqlWorld(freshPath())]] as const) {
    const { clock, svc } = pumpRig(w.store);
    svc.tick();
    eq(w.store.listQuests(ROOM, 'POSTED').length, 1, `${label}:首拍出 1 张`);
    eq(svc.stats().posted, 1);
    eq(svc.host.nowMs(), clock.now, `${label}:动作层读到的时钟就是泵用的时钟`);
    eq(svc.host.board.list('p1', 1, clock.now).length, 1, `${label}:板上看得到`);
    for (let i = 0; i < 4; i += 1) svc.tick();
    eq(w.store.listQuests(ROOM).length, 1, `${label}:同一毫秒连 tick 5 次只发 1 张`);
    clock.now = T0 + MIN_POST_GAP_MS - 1;
    svc.tick();
    eq(w.store.listQuests(ROOM).length, 1, `${label}:差 1 毫秒不发`);
    clock.now = T0 + MIN_POST_GAP_MS;
    svc.tick();
    eq(w.store.listQuests(ROOM).length, 2, `${label}:间隔够了发第 2 张`);
    for (let i = 2; i <= MAX_OPEN_PER_ROOM + 1; i += 1) {
      clock.now = T0 + i * MIN_POST_GAP_MS;
      svc.tick();
    }
    eq(w.store.listQuests(ROOM, 'POSTED').length, MAX_OPEN_PER_ROOM, `${label}:全房未结单封顶`);
    eq(w.store.listQuests(ROOM).length, MAX_OPEN_PER_ROOM, `${label}:封顶之后没有偷发`);
    const st = svc.stats();
    eq(st.posted, MAX_OPEN_PER_ROOM);
    eq(st.errors, 0, `${label}:失败计数为 0`);
    eq(st.lastError, null);
    ok((st.skipped['ROOM_FULL'] ?? 0) >= 1, `${label}:封顶之后提案器回 ROOM_FULL(实测 ${JSON.stringify(st.skipped)})`);
    eq(ledger(w.store), INITIAL, `${label}:总账不变`);
    closeQuiet(w.db);
  }
});

test('FND277-5 ★ 长跑对拍:200 拍(跨过两个有效期)每一拍 SQLite 与内存库的任务行逐项相等、总账不变、计数相同', () => {
  const sql = sqlWorld(freshPath());
  const sp = pumpRig(sql.store);
  const memStore = memWorld();
  const mp = pumpRig(memStore);
  for (let i = 0; i < 200; i += 1) {
    const t = T0 + i * EXPIRE_EVERY_MS;
    mp.clock.now = t;
    sp.clock.now = t;
    mp.svc.tick();
    sp.svc.tick();
    eq(sql.store.listQuests(ROOM), memStore.listQuests(ROOM), `第 ${i} 拍:任务行与内存库逐项相等`);
    eq(ledger(sql.store), INITIAL, `第 ${i} 拍:SQLite 总账不变`);
  }
  eq(sp.svc.stats(), mp.svc.stats(), '200 拍后泵的计数与内存库相同');
  const st = sp.svc.stats();
  ok(st.posted >= 5, `夹具:长跑里至少发过 5 张(实测 ${st.posted}),否则没跨过到期再发布的循环`);
  ok(st.expired >= 3, `夹具:长跑里至少到期退过 3 张(实测 ${st.expired})`);
  eq(st.errors, 0);
  eq(invs(sql.store), invs(memStore), '长跑后全员库存与内存库相等');
  closeQuiet(sql.db);
});

/* ═════════════════ 6 重启往返 ═════════════════ */

test('FND277-6 ★ 重启往返(文件库):关库重开 + 重建居民库与泵 ⇒ 板上的单还在、expiresAt 不变、不连发、托管还在、到期照退', () => {
  const path = freshPath();
  const a = sqlWorld(path);
  const clockA = { now: T0 };
  const pumpA = createBountyService(a.store, ROOM, 7, () => clockA.now);
  pumpA.tick();
  const q1 = a.store.listQuests(ROOM)[0]!;
  const esc1 = a.store.getEscrowByQuest(q1.questId)!;
  const invAfterPost = invs(a.store);
  a.db.close();

  /* 重启一:5 秒后(墙钟口径,与上一个进程无关)。 */
  const b = reopen(path);
  eq(b.store.listQuests(ROOM), [q1], '重开后板上的单原样读回');
  eq(b.store.listQuests(ROOM)[0]!.expiresAt, T0 + BOUNTY_TTL_MS, 'expiresAt 不变(数值,不是 null)');
  eq(b.store.getEscrowByQuest(q1.questId), esc1, '托管物仍在');
  eq(invs(b.store), invAfterPost, '居民库存读回与关库前一致');
  const clockB = { now: T0 + 5_000 };
  const pumpB = createBountyService(b.store, ROOM, 7, () => clockB.now);
  pumpB.tick();
  eq(pumpB.stats().posted, 0, '★ 新实例首拍不会因为重启立刻连发');
  eq(pumpB.stats().skipped['GAP'], 1, '首拍的节流来自库里读回的 expiresAt(上次发布时间由它反推)');
  eq(b.store.listQuests(ROOM).length, 1);
  eq(ledger(b.store), INITIAL, '重启后总账不变');
  /* 新泵自己的节流从它首拍(T0 + 5s)起算,所以要等到首拍之后满一个间隔;提案器那一道(距上一张 T0 满间隔)此时也早已放行。 */
  clockB.now = T0 + 5_000 + MIN_POST_GAP_MS - 1;
  pumpB.tick();
  eq(b.store.listQuests(ROOM).length, 1, '新泵首拍之后差 1 毫秒不发');
  clockB.now = T0 + 5_000 + MIN_POST_GAP_MS;
  pumpB.tick();
  const list = b.store.listQuests(ROOM);
  eq(list.map((q) => q.questId), ['dyn_r277_00000001', 'dyn_r277_00000002'], '间隔够了才发下一张,id 接着数、不撞号');
  eq(list[0], q1, '第一张单没被改动');
  eq(ledger(b.store), INITIAL);
  const q2 = list[1]!;
  b.db.close();

  /* 重启二:第一张单到期的那一刻。新实例首拍就扫到期,不靠上一个实例的内存计时器。 */
  const c = reopen(path);
  const clockC = { now: q1.expiresAt! };
  const pumpC = createBountyService(c.store, ROOM, 7, () => clockC.now);
  pumpC.tick();
  eq(pumpC.stats().expired, 1, '重启后第一拍就清掉到期单');
  eq(c.store.getQuest(q1.questId)!.status, 'EXPIRED');
  eq(c.store.getEscrowByQuest(q1.questId), null);
  eq(c.store.getQuest(q2.questId), q2, '没到期的那张原样保留');
  eq(ledger(c.store), INITIAL, '重启 + 到期退款之后总账不变');
  closeQuiet(c.db);
});

/* ═════════════════ 7 惰性建表 ═════════════════ */

test('FND277-7 ★ 惰性建表:没有居民时泵只读不写、库里一张居民表都不建、不登记迁移;第一次写居民才就地建七张表并登记 v7', () => {
  const db = openNodeSqlite(freshPath());
  migrate(db, T0);
  const living = (): string[] => LIVING_WORLD_TABLE_NAMES.filter((t) => db.tableNames().includes(t));
  const versions = (): number[] => db.select('schema_migrations').map((r) => Number(r.version));
  const v0 = versions();
  eq(living(), [], '夹具:迁移后库里没有居民表');
  const store = createLazyLivingWorldStore(db, () => T0);
  const { clock, svc } = pumpRig(store);
  for (let i = 0; i < 4; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    eq(tickQuiet(svc).thrown, '', '空库上泵不抛');
  }
  eq(svc.stats().errors, 0, '空库上泵没有失败');
  ok((svc.stats().skipped['NO_ISSUER'] ?? 0) >= 1, `空库上提案器回 NO_ISSUER(实测 ${JSON.stringify(svc.stats().skipped)})`);
  eq(living(), [], '★ 读路径不建表(156 / 165 / 168 钉的库表数不受影响)');
  eq(versions(), v0, '读路径不登记迁移');
  store.upsertNpc(npcRow('npc_a', 20, ROOM));
  eq([...living()].sort(), [...LIVING_WORLD_TABLE_NAMES].sort(), '第一次写居民才建出全部居民表');
  ok(versions().includes(LIVING_WORLD_MIGRATION_VERSION), '并登记了居民表迁移');
  closeQuiet(db);
});

/* ═════════════════ 8 字段往返与抛错约定 ═════════════════ */

test('FND277-8 ★ 字段往返与抛错约定:任务行(expiresAt 为 null / 数值、objectives / rewards / progress)、排序、托管、库存不足,SQLite 与内存库一致', () => {
  const quest = (over: Partial<QuestRow> & Pick<QuestRow, 'questId'>): QuestRow => ({
    roomId: ROOM, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER', issuerNpcId: 'npc_a', issuerLevel: 20,
    minPlayerLevel: 1, difficultyValue: 20, rewardValue: 16, maxRewardTier: 1, status: 'POSTED',
    objectives: [{ type: 'DELIVER_ITEM', itemId: 121, count: 2 }],
    rewards: { gold: 0, items: [{ itemId: 151, count: 1 }], xp: 0, affinity: 0, grants: [] },
    acceptedBy: null, progress: {}, expiresAt: T0 + BOUNTY_TTL_MS,
    ...over,
  });
  const rows: QuestRow[] = [
    quest({
      questId: 'dyn_r277_00000003', status: 'ACCEPTED', acceptedBy: 'p1', progress: { '0': 2, '1': 1 },
      difficultyValue: 20.5, rewardValue: 16.25,
      objectives: [
        { type: 'DELIVER_ITEM', itemId: 121, count: 2 }, { type: 'KILL_MOB', mobId: 'slime', count: 3 },
        { type: 'REACH_REGION', regionId: 'r_a' },
      ],
      rewards: {
        gold: 5, items: [{ itemId: 151, count: 2 }, { itemId: 152, count: 1 }], xp: 7, affinity: 3,
        grants: [{ kind: 'SKILL', id: 'sk', tier: 2 }],
      },
      expiresAt: 1_700_000_000_000 + BOUNTY_TTL_MS,
    }),
    quest({ questId: 'story_main_1', sourceType: 'SCRIPTED_STORY', issuerNpcId: null, category: 'EXPLORE', expiresAt: null }),
    quest({ questId: 'dyn_r277_00000001' }),
  ];
  const mem = createMemoryLivingWorldStore();
  const w = sqlWorld(freshPath(), false);
  for (const s of [mem, w.store]) {
    s.upsertNpc(npcRow('npc_a', 20, ROOM));
    s.adjustNpcItem('npc_a', 151, 10);
    for (const r of rows) s.upsertQuest(structuredClone(r));
  }
  eq(w.store.listQuests(ROOM).map((q) => q.questId), ['dyn_r277_00000001', 'dyn_r277_00000003', 'story_main_1'],
    'listQuests 按 questId 升序(插入顺序是 3、story、1)');
  eq(w.store.listQuests(ROOM), mem.listQuests(ROOM), 'listQuests 整体读回与内存库相等');
  for (const r of rows) eq(w.store.getQuest(r.questId), r, `${r.questId}:getQuest 读回等于写入的那一行`);
  eq(w.store.getQuest('story_main_1')!.expiresAt, null, '主线行的 expiresAt 读回是 null(不是 undefined / 0)');
  eq(w.store.listQuests(ROOM, 'ACCEPTED').map((q) => q.questId), ['dyn_r277_00000003'], '按状态过滤');
  eq(w.store.listQuests('别的房间'), [], '别的房间读不到');
  const esc = {
    escrowId: 'esc_x', questId: 'dyn_r277_00000003', npcId: 'npc_a', items: [{ itemId: 151, count: 2 }, { itemId: 152, count: 1 }],
    gold: 5, lockedAt: T0,
  };
  mem.putEscrow(structuredClone(esc));
  w.store.putEscrow(structuredClone(esc));
  eq(w.store.getEscrowByQuest(esc.questId), esc, '托管整行读回等于写入的那一行');
  eq(w.store.getEscrowByQuest(esc.questId), mem.getEscrowByQuest(esc.questId));
  const dupMem = throwsMsg(() => mem.putEscrow(structuredClone(esc)));
  const dupSql = throwsMsg(() => w.store.putEscrow(structuredClone(esc)));
  ok(dupMem.includes('ESCROW_EXISTS'), `夹具:内存库重复托管抛 ESCROW_EXISTS(实测 ${dupMem})`);
  eq(dupSql, dupMem, '重复托管:SQLite 与内存库抛同一个错');
  const shortMem = throwsMsg(() => mem.adjustNpcItem('npc_a', 151, -11));
  const shortSql = throwsMsg(() => w.store.adjustNpcItem('npc_a', 151, -11));
  ok(shortMem.includes('INSUFFICIENT_STOCK'), `夹具:内存库库存不足抛 INSUFFICIENT_STOCK(实测 ${shortMem})`);
  eq(shortSql, shortMem, '库存不足:SQLite 与内存库抛同一个错');
  eq(w.store.npcItems('npc_a'), [{ itemId: 151, count: 10 }], '抛错后库存分毫未动');
  closeQuiet(w.db);
});

/* ═════════════════ 9..12 库故障 ═════════════════ */

interface Gate {
  /** off:放行;all:居民 / 任务 / 托管 / 库存相关语句一律 I/O 错;quest_row / escrow_row:只让写任务行 / 写托管的那条语句失败。 */
  mode: 'off' | 'all' | 'quest_row' | 'escrow_row';
  hits: number;
}

/** 包一层可注入故障的连接(与 255 的 probeConn 同一做法);故障语句抛错,别的语句照常。 */
function gatedWorld(path: string): { db: SqliteDb; store: LivingWorldStore; gate: Gate } {
  const raw = openNodeSqlite(path);
  migrate(raw, T0);
  const inner = raw.connection();
  const gate: Gate = { mode: 'off', hits: 0 };
  const guard = (sql: string, isWrite: boolean): void => {
    const hit = gate.mode === 'all'
      ? /\b(quests|quest_escrow|npc_inventory|npcs)\b/.test(sql)
      : gate.mode === 'quest_row'
        ? isWrite && /INTO quests\b/.test(sql)
        : gate.mode === 'escrow_row' ? isWrite && /INTO quest_escrow\b/.test(sql) : false;
    if (hit) {
      gate.hits += 1;
      throw new Error('SQLITE_IOERR: disk I/O error (277 注入)');
    }
  };
  const conn: SqlConnection = {
    exec: (sql) => inner.exec(sql),
    all: (sql, p) => { guard(sql, false); return inner.all(sql, p); },
    get: (sql, p) => { guard(sql, false); return inner.get(sql, p); },
    run: (sql, p) => { guard(sql, true); return inner.run(sql, p); },
    transaction: (fn) => inner.transaction(fn),
    close: () => inner.close(),
  };
  const db = new SqliteDb(conn);
  return { db, store: seedWorld(createLazyLivingWorldStore(db, () => T0)), gate };
}

test('FND277-9 ★ 库故障(读写全断):泵不抛、失败计数增加、同刻连 tick 只各试一次(不砸库)、每周期试一次、恢复后接着发布', () => {
  const { db, store, gate } = gatedWorld(freshPath());
  const { clock, svc } = pumpRig(store);
  gate.mode = 'all';
  for (let i = 0; i < 5; i += 1) {
    const r = tickQuiet(svc);
    eq(r.thrown, '', `故障期间第 ${i + 1} 次 tick 不抛(世界帧不被拖垮)`);
  }
  eq(svc.stats().errors, 2, '首拍到期扫描与提案各失败 1 次;同一毫秒的后 4 次 tick 一次都不再碰库');
  eq(gate.hits, 2, '库一共只被撞了 2 次');
  ok(svc.stats().lastError?.includes('SQLITE_IOERR') === true, `lastError 带原因(实测 ${svc.stats().lastError})`);
  eq(svc.stats().posted, 0);
  clock.now = T0 + EXPIRE_EVERY_MS;
  eq(tickQuiet(svc).thrown, '');
  eq(svc.stats().errors, 3, '过了一个到期扫描周期:只重试到期扫描(提案间隔还没到)');
  gate.mode = 'off';
  clock.now = T0 + MIN_POST_GAP_MS;
  eq(tickQuiet(svc).thrown, '');
  eq(svc.stats().posted, 1, '库恢复后接着发布');
  eq(svc.stats().errors, 3, '恢复后不再增加失败');
  eq(store.listQuests(ROOM).length, 1);
  eq(ledger(store), INITIAL, '故障前后总账不变');
  closeQuiet(db);
});

test('FND277-10 ★ 事务原子(发布中途写失败):扣了库存、写了托管之后写任务行失败 ⇒ 整体回滚,库存 / 托管 / 任务行都不留半截,恢复后照常发布', () => {
  for (const mode of ['quest_row', 'escrow_row'] as const) {
    const w = gatedWorld(freshPath());
    const { clock, svc } = pumpRig(w.store);
    w.gate.mode = mode;
    const r = tickQuiet(svc);
    eq(r.thrown, '', `${mode}:泵不抛`);
    eq(w.gate.hits, 1, `${mode}:故障语句恰好被撞 1 次(前面的写已经执行过了)`);
    eq(svc.stats().errors, 1, `${mode}:失败计数 1`);
    eq(svc.stats().posted, 0);
    ok(svc.stats().lastError?.startsWith('proposeOne:') === true, `${mode}:lastError 标明哪一步(实测 ${svc.stats().lastError})`);
    eq(invs(w.store), INITIAL_INV, `${mode}:★ 居民库存分毫未动(扣库存被回滚)`);
    eq(countRows(w.db, 'quest_escrow'), 0, `${mode}:★ 没有残留的托管行`);
    eq(countRows(w.db, 'quests'), 0, `${mode}:没有任务行`);
    eq(Number(w.db.raw<{ n: number }>('SELECT sum(count) AS n FROM npc_inventory')[0]!.n), 100, `${mode}:库存表总件数不变`);
    w.gate.mode = 'off';
    clock.now = T0 + MIN_POST_GAP_MS;
    eq(tickQuiet(svc).thrown, '');
    eq(svc.stats().posted, 1, `${mode}:恢复后照常发布`);
    eq(w.store.listQuests(ROOM)[0]!.questId, 'dyn_r277_00000001', `${mode}:失败的那次没有烧掉任务 id`);
    eq(ledger(w.store), INITIAL, `${mode}:恢复后总账不变`);
    closeQuiet(w.db);
  }
});

test('FND277-11 ★ 事务原子(退款中途写失败):退了库存、删了托管之后关单失败 ⇒ 整体回滚(没有退一半),恢复后恰好退一次', () => {
  const w = gatedWorld(freshPath());
  const { clock, svc } = pumpRig(w.store);
  svc.tick();
  const q = w.store.listQuests(ROOM)[0]!;
  const esc = w.store.getEscrowByQuest(q.questId);
  const invAfterPost = invs(w.store);
  ok(esc !== null, '夹具:发布后有托管');
  w.gate.mode = 'quest_row';
  clock.now = q.expiresAt!;
  eq(tickQuiet(svc).thrown, '', '到期那一刻库故障:泵不抛');
  ok(svc.stats().errors >= 1, `失败计数增加(实测 ${svc.stats().errors})`);
  eq(w.store.getQuest(q.questId)!.status, 'POSTED', '关单失败 ⇒ 仍是 POSTED');
  eq(w.store.getEscrowByQuest(q.questId), esc, '★ 托管还在(删托管被回滚)');
  eq(invs(w.store), invAfterPost, '★ 居民库存没有被多退(退款被回滚)');
  eq(ledger(w.store), INITIAL, '故障后总账不变');
  w.gate.mode = 'off';
  clock.now = q.expiresAt! + EXPIRE_EVERY_MS;
  eq(tickQuiet(svc).thrown, '');
  eq(svc.stats().expired, 1, '恢复后的下一个扫描周期退款');
  eq(w.store.getQuest(q.questId)!.status, 'EXPIRED');
  eq(w.store.getEscrowByQuest(q.questId), null);
  eq(invs(w.store), INITIAL_INV, '恰好退回一次:库存回到出生值');
  clock.now += EXPIRE_EVERY_MS;
  eq(tickQuiet(svc).thrown, '');
  eq(invs(w.store), INITIAL_INV, '再扫不二次退还');
  eq(ledger(w.store), INITIAL);
  closeQuiet(w.db);
});

test('FND277-12 ★ 库句柄被关(真 node:sqlite 抛错):泵不抛、失败计数持续增加;重开库重建泵(= 进程重启)后恢复并清掉到期单', () => {
  const path = freshPath();
  const a = sqlWorld(path);
  const { clock, svc } = pumpRig(a.store);
  svc.tick();
  const q = a.store.listQuests(ROOM)[0]!;
  a.db.close();
  for (let i = 1; i <= 6; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    eq(tickQuiet(svc).thrown, '', `库句柄已关,第 ${i} 次 tick 不抛`);
  }
  ok(svc.stats().errors >= 6, `失败计数持续增加(实测 ${svc.stats().errors})`);
  ok((svc.stats().lastError ?? '').length > 0, 'lastError 非空');
  eq(svc.stats().posted, 1, '句柄关着不可能再发布');
  const b = reopen(path);
  const clockB = { now: q.expiresAt! + 1_000 };
  const pumpB = createBountyService(b.store, ROOM, 7, () => clockB.now);
  eq(tickQuiet(pumpB).thrown, '');
  eq(pumpB.stats().errors, 0, '重开库后新泵没有失败');
  eq(pumpB.stats().expired, 1, '重开后清掉故障期间到期的单');
  eq(b.store.getQuest(q.questId)!.status, 'EXPIRED');
  ok(Object.keys(pumpB.stats().skipped).length + pumpB.stats().posted >= 1, '同一拍里提案器也跑了');
  eq(ledger(b.store), INITIAL, '关库 / 重开之后总账不变');
  closeQuiet(b.db);
});

/* ═════════════════ 13 名册视图 ═════════════════ */

function ghostRig(path: string): { db: SqliteDb; lazy: LivingWorldStore; view: LivingWorldStore } {
  const db = openNodeSqlite(path);
  migrate(db, T0);
  const lazy = createLazyLivingWorldStore(db, () => T0);
  const defs: NpcDef[] = NPCS.map((id, i) => ({ id, name: `居民${id}`, home: { x: 100 + 4 * i, y: 100 }, lines: ['一', '二', '三'] }));
  const world: NpcLiveWorld = {
    mapSize: () => 200, townCenter: () => ({ x: 20, y: 20 }), townRadius: () => 20, players: () => [], blocked: () => false,
  };
  const live = createNpcLive(world, defs, ROOM, 7, lazy);
  const view = live.livingStore();
  for (const id of NPCS) view.upsertNpc({ ...view.getNpc(id)!, level: 20 });
  /* 名册外的人:直接写进库(改名册 / 回滚代码后库里会躺着这种人),名册视图看不见他。 */
  lazy.upsertNpc(npcRow('npc_ghost', 20, ROOM));
  lazy.adjustNpcItem('npc_ghost', 151, 10);
  return { db, lazy, view };
}

test('FND277-13 ★ 名册视图(居民库在 SQLite 上):库里名册外的人不能当发布者、他的库存不被托管;名册里的人有货就照常发布', () => {
  const g = ghostRig(freshPath());
  eq(g.view.listNpcs(ROOM).map((r) => r.npcId).sort(), [...NPCS], '视图只让调用方看见名册里的人');
  ok(g.lazy.listNpcs(ROOM).some((r) => r.npcId === 'npc_ghost'), '夹具:库里确实躺着名册外的人(下一层看得见)');
  const { clock, svc } = pumpRig(g.view);
  for (let i = 0; i < 6; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    eq(tickQuiet(svc).thrown, '');
  }
  eq(svc.stats().posted, 0, '名册里没人有货、幽灵有货:一张都不发');
  eq(g.lazy.listQuests(ROOM), [], '库里没有任务行');
  eq(g.db.raw('SELECT count FROM npc_inventory WHERE npc_id = ? AND item_id = ?', ['npc_ghost', 151]), [{ count: 10 }],
    '幽灵的库存分毫未动(没被托管)');
  g.view.adjustNpcItem('npc_b', 151, 10);
  clock.now = T0 + 6 * MIN_POST_GAP_MS;
  eq(tickQuiet(svc).thrown, '');
  eq(svc.stats().posted, 1, '名册里的人有货就发布(判据不是恒空)');
  eq(g.lazy.listQuests(ROOM)[0]!.issuerNpcId, 'npc_b');
  eq(g.db.raw('SELECT count FROM npc_inventory WHERE npc_id = ? AND item_id = ?', ['npc_ghost', 151]), [{ count: 10 }]);
  closeQuiet(g.db);

  /* 正对照:没有名册视图、直接用惰性库时,幽灵是唯一有货的人,会被选中。 */
  const hit: string[] = [];
  for (let seed = 1; seed <= 30; seed += 1) {
    const raw = ghostRig(':memory:');
    const out = proposeOne(raw.lazy, ROOM, seed, T0);
    if (out.posted) hit.push(out.quest.issuerNpcId!);
    closeQuiet(raw.db);
  }
  ok(hit.length >= 1, '正对照:去掉名册视图,幽灵会被选为发布者');
  ok(hit.every((id) => id === 'npc_ghost'), `正对照:发出的单全部来自幽灵(实测 ${JSON.stringify(hit)})`);
});

/* ═════════════════ 14..15 完整 assemble ═════════════════ */

type Asm = ReturnType<typeof assemble>;

/** 注入的是 `SqliteDb` 文件库(生产同款:`archiveDb instanceof SqliteDb` 走惰性居民库)。 */
function assembled(path: string, clock: { now: number }): { a: Asm; db: SqliteDb; sim: WorldSim } {
  const db = openNodeSqlite(path);
  migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) createUser(db, { id: 'u_owner', displayName: 'owner', nowMs: T0 });
  const a = assemble({ overworld: true, db, clock: { nowMs: () => clock.now } });
  return { a, db, sim: a.host as unknown as WorldSim };
}

/** 时钟按模拟时间推进:每个快帧 1/32 秒。 */
function stepper(a: Asm, clock: { now: number }): (n: number) => void {
  let prev: ReturnType<Asm['runtime']['cloneState']> | null = null;
  return (n) => {
    for (let i = 0; i < n; i += 1) {
      clock.now += 1000 / 32;
      a.runtime.step(prev);
      prev = a.runtime.cloneState();
    }
  };
}

/** 库里某物品的「居民库存 + 托管」总量。 */
function grandOf(db: SqliteDb, itemId: number): number {
  let n = Number(db.raw<{ n: number }>('SELECT coalesce(sum(count), 0) AS n FROM npc_inventory WHERE item_id = ?', [itemId])[0]!.n);
  for (const r of db.raw<{ items_json: string }>('SELECT items_json FROM quest_escrow')) {
    for (const s of JSON.parse(r.items_json) as ItemStack[]) if (s.itemId === itemId) n += s.count;
  }
  return n;
}

const STOCK_ITEM = 151;
const CLOCK0 = 10_000_000;

test('FND277-14 ★ 完整 assemble({ overworld, db: SqliteDb 文件库 }):悬赏板接上、推进模拟帧后板上出单,expiresAt 是墙钟口径,托管落库', () => {
  const clock = { now: CLOCK0 };
  const { a, db, sim } = assembled(freshPath(), clock);
  const port = sim.bountyBoardPort();
  ok(port !== null, '★ 装配后 bountyBoardPort() 非 null');
  a.runtime.join({ userId: 'p1' });
  const side = createLazyLivingWorldStore(db, () => clock.now);
  const adults = side.listNpcs(ROOM_MAIN, 'ADULT');
  ok(adults.length >= 10, `夹具:居民已落进文件库(实测成年居民 ${adults.length})`);
  for (const r of adults) side.adjustNpcItem(r.npcId, STOCK_ITEM, 10);
  eq(port!.board.list('p1', 20, port!.nowMs()).length, 0, '推进之前板上没有单');
  const step = stepper(a, clock);
  step(1);
  const postedAt = Math.trunc(clock.now);
  const rows = port!.board.list('p1', 20, port!.nowMs());
  eq(rows.length, 1, '★ 推进 1 帧后板上出 1 张单(居民库存先于首拍备好)');
  const q = side.listQuests(ROOM_MAIN)[0]!;
  eq(q.sourceType, 'NPC_DYNAMIC');
  eq(q.status, 'POSTED');
  ok(OVERWORLD_NPCS.some((n) => n.id === q.issuerNpcId), `发布者是主世界名册里的居民(实测 ${q.issuerNpcId})`);
  eq(q.expiresAt, postedAt + BOUNTY_TTL_MS, '★ expiresAt = 发布时的墙钟 + 有效期(不是居民内核自己数的 clockMs)');
  eq(rows[0]!.questId, q.questId, '板上的单就是库里的那张');
  eq(rows[0]!.expiresAt, q.expiresAt, '板行的 expiresAt 与库里一致');
  eq(port!.nowMs(), postedAt, '动作层读到的时钟是墙钟口径');
  eq(rows[0]!.objectives, q.objectives, '板行带「要交付什么」,与库里的 objectives 一致');
  const esc = side.getEscrowByQuest(q.questId);
  ok(esc !== null, '托管落进了库');
  eq(esc!.items, q.rewards.items, '托管就是报酬');
  eq(esc!.npcId, q.issuerNpcId, '托管记在发布者名下');
  eq(countRows(db, 'quests'), 1, '任务行真的在 quests 表里');
  eq(countRows(db, 'quest_escrow'), 1, '托管真的在 quest_escrow 表里');
  step(640);
  eq(countRows(db, 'quests'), 1, '20 秒模拟时间内(远小于发布间隔)不会再发');
  a.runtime.close();
  closeQuiet(db);
});

test('FND277-15 ★ 完整 assemble 的重启:5 秒后重装配 ⇒ 板上的单还在、expiresAt 不变、不连发;到期之后重装配 ⇒ 首拍清掉到期单并退款', () => {
  const path = freshPath();
  const clock = { now: CLOCK0 };
  const first = assembled(path, clock);
  first.a.runtime.join({ userId: 'p1' });
  const side0 = createLazyLivingWorldStore(first.db, () => clock.now);
  for (const r of side0.listNpcs(ROOM_MAIN, 'ADULT')) side0.adjustNpcItem(r.npcId, STOCK_ITEM, 10);
  stepper(first.a, clock)(1);
  const postedAt = Math.trunc(clock.now);
  const q = side0.listQuests(ROOM_MAIN)[0]!;
  ok(q !== undefined, '夹具:首装配出了单');
  const grandBefore = grandOf(first.db, STOCK_ITEM);
  first.a.runtime.close();
  closeQuiet(first.db);

  /* 重启一:5 秒后。 */
  clock.now = postedAt + 5_000;
  const r1 = assembled(path, clock);
  const port1 = r1.sim.bountyBoardPort();
  ok(port1 !== null, '重装配后悬赏板接上');
  r1.a.runtime.join({ userId: 'p1' });
  const rows = port1!.board.list('p1', 20, port1!.nowMs());
  eq(rows.map((r) => r.questId), [q.questId], '重装配后板上还是那一张单');
  eq(rows[0]!.expiresAt, q.expiresAt, '★ expiresAt 不变(墙钟口径,与上一个进程的 clockMs 无关)');
  const step1 = stepper(r1.a, clock);
  step1(1);
  step1(320);
  eq(countRows(r1.db, 'quests'), 1, '★ 重启后不会因为首拍立刻连发');
  eq(grandOf(r1.db, STOCK_ITEM), grandBefore, '托管物仍在,居民库存没有被多扣');
  r1.a.runtime.close();
  closeQuiet(r1.db);

  /* 重启二:第一张单到期之后。 */
  clock.now = q.expiresAt! + 1_000;
  const r2 = assembled(path, clock);
  r2.a.runtime.join({ userId: 'p1' });
  stepper(r2.a, clock)(1);
  const side2 = createLazyLivingWorldStore(r2.db, () => clock.now);
  eq(side2.getQuest(q.questId)!.status, 'EXPIRED', '★ 重启后第一拍就清掉到期单');
  eq(side2.getEscrowByQuest(q.questId), null, '到期单的托管已释放');
  ok(grandOf(r2.db, STOCK_ITEM) >= grandBefore, `退款之后居民库存 + 托管的总量不少于关服前(之前 ${grandBefore},现在 ${grandOf(r2.db, STOCK_ITEM)})`);
  r2.a.runtime.close();
  closeQuiet(r2.db);
});

/* ═════════════════ 收尾 ═════════════════ */

rmSync(TMP, { recursive: true, force: true });
report('WS-FND-277');

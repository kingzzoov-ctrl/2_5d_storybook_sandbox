/**
 * WS-FND-275 · 奇物取名的批量读口(G18 ②:冷读开销随「配方数 × 背包里的奇物数」增长)
 *
 * 背景:WS-FND-262 让背包帧带 `names`,实现是 `inventoryOf` 对背包里每件奇物各调一次 `itemNameOf`,
 * 而奇物解析器每次调用都「列全部配方键 + 逐键 fnv1a32 建 id 索引」(O(配方数))⇒ 名字缓存失效的那一读付 N × O(配方数)。
 * 改前实测(探针 /root/review/.tools/oddbatch_cold_read.mts,配方 1 万行、背包 20 件奇物):
 * 内存库冷读 48~87 ms、SQLite `:memory:` 冷读 830~1275 ms。
 *
 * 修法(炼金侧批量取名端口,沿既有取名链路一路往下挂;shared / world_sim 一行不动):
 *   解析器 `many(ids)` → `materialInfosOf(ids, resolver)` → 服务 `materialInfos(ids)` → 路线端口 `itemNamesOf(ids)` → `inventoryOf`
 * 整批只列一次配方键、只建一次 id 索引。
 *
 * 本文件守的是:
 *   a 语义:批量取名与逐件取名在同一批数据上逐项相等
 *     (撞号改判 / 未认得 / 坏 schema 行 / 孤儿行 / 链上奇物 / 重复 id / 空批 / 超大批 / 内存库与 SQLite 两种配方库)
 *   b 次数:一批 N 件奇物只触发 1 次「列全部配方键」—— 用计数桩数次数,不靠计时;对照:逐件取名触发 N 次(证明计数桩有牙)
 *   c 房间:`inventoryOf` 的 names 三种情形、缓存(有效期 / 全认得才缓存 / 键)与 262 一致;只带单件口的端口仍逐件问
 *   d 源码接线:缓存键、有效期常量、批量口与单件口并存,room.ts 仍没有对 alchemy/** 的 import
 *
 * 不联网;不起端口。
 *
 * 运行:`node tests/WS-FND-275-odd-batch.test.ts`
 */
import { readFileSync } from 'node:fs';
import { eq, mulberry32, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomRuntime } from '../server/src/net/room.ts';
import { createAlchemyService } from '../server/src/alchemy/index.ts';
import { MemoryRecipeStore, buildRecipeRow, type RecipeKey, type RecipeStore } from '../server/src/alchemy/cache.ts';
import { createForgeJobBook, createForgeRoute, forgedItemIdOf, FORGED_ITEM_ID_BASE } from '../server/src/alchemy/forge_jobs.ts';
import { createOddityResolver } from '../server/src/alchemy/oddity.ts';
import { materialInfoOf, materialInfosOf, type MaterialInfo, type MaterialResolver } from '../server/src/alchemy/materials.ts';
import { FEW_SHOTS } from '../server/src/alchemy/prompt.ts';
import { SqliteRecipeStore, type RecipeSqlConnection } from '../server/src/alchemy/sqlite_store.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { ITEM_BY_ID, ITEM_LIST } from '../shared/constants/items.ts';
import type { AlchemyRecipeRow } from '../shared/types/alchemy.ts';

/* ═════════════ 夹具 ═════════════ */

async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}

type Rt = ReturnType<typeof assemble>['runtime'];
type Inv = { items: Record<number, number>; capacity: number; names?: Record<number, string> };
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
function invOf(rt: Rt, userId: string): Inv {
  const v = rt.inventoryOf(userId);
  if (v === null) throw new Error(`${userId} 不在成员表里`);
  return v as Inv;
}
const byNum = (a: number, b: number): number => a - b;

/** 可炼金的内容表材料(价值 > 0):配方哈希里只能放这些,否则解析器不认这一行。 */
const GOOD_MATERIALS: number[] = ITEM_LIST.map((i) => i.id).filter((id) => (materialInfoOf(id)?.value ?? 0) > 0).sort(byNum);
/** 前 `count` 个两件配方的哈希(a<b,互不相同)。 */
function pairHashes(count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < GOOD_MATERIALS.length && out.length < count; i += 1) {
    for (let j = i + 1; j < GOOD_MATERIALS.length && out.length < count; j += 1) out.push(`${GOOD_MATERIALS[i]}_${GOOD_MATERIALS[j]}`);
  }
  return out;
}

/** 造一行配方:schema 取 `FEW_SHOTS[0].output`(合法形状),只换名字。 */
function recipeRow(hash: string, name: string, createdAt: number): AlchemyRecipeRow {
  const base = FEW_SHOTS[0]!.output;
  return buildRecipeRow({
    recipe_hash: hash,
    discoverer_name: '测试员',
    item_category: base.item_category,
    item_name: name,
    schema: { ...base, item_name: name },
    created_at: createdAt,
  });
}

/**
 * 计数桩:包一层内存配方库,数「列全部配方键」(`recipeKeys`,奇物解析器一次建索引的全量遍历)与 `get` 的次数。
 * 一批 N 件奇物该只触发 1 次 `recipeKeys`;逐件取名触发 N 次。
 */
class CountingStore implements RecipeStore {
  keysCalls = 0;
  getCalls = 0;
  readonly inner = new MemoryRecipeStore();
  get(hash: string): AlchemyRecipeRow | undefined { this.getCalls += 1; return this.inner.get(hash); }
  put(row: AlchemyRecipeRow): void { this.inner.put(row); }
  bumpCount(hash: string): void { this.inner.bumpCount(hash); }
  recipeKeys(): readonly RecipeKey[] { this.keysCalls += 1; return this.inner.recipeKeys(); }
  reset(): void { this.keysCalls = 0; this.getCalls = 0; }
}

/* 一份有牙的数据:撞号对 / 链上奇物 / 坏 schema 行 / 输入里有认不出材料的孤儿行 / 批量的普通奇物。 */
const H_PAIR = '108_112';
const H_OLD = '104_225_226';
const H_NEW = '101_361_730'; /* 与 H_OLD 派生同一个奇物 id(WS-FND-253 实测的真撞号对) */
const H_BAD = '101_102';
const H_ORPHAN = '99999_108'; /* 输入 99999 既不在内容表、也不是库里的奇物 */
const H_NONE = '7_7'; /* 库里没有这一行 */
const ID_PAIR = forgedItemIdOf(H_PAIR);
const H_CHAIN = `${ID_PAIR}_108`; /* 输入里有一件奇物 ⇒ 解析要递归 */
const ID_OLD = forgedItemIdOf(H_OLD);
const ID_CHAIN = forgedItemIdOf(H_CHAIN);
const ID_BAD = forgedItemIdOf(H_BAD);
const ID_ORPHAN = forgedItemIdOf(H_ORPHAN);
const ID_NONE = forgedItemIdOf(H_NONE);
const LOW_UNKNOWN = FORGED_ITEM_ID_BASE - 1; /* 低于奇物基数、又不在内容表:谁都不认 */
const SAND = 108; /* 琉璃石英砂(内容表) */
const ORE = 112; /* 黄铜矿石(内容表) */
const WOOD = 101;

const idOfRow = (r: AlchemyRecipeRow): number => forgedItemIdOf(r.recipe_hash);

function worldRows(bulkN: number): { rows: AlchemyRecipeRow[]; bulk: AlchemyRecipeRow[] } {
  const special: AlchemyRecipeRow[] = [
    recipeRow(H_PAIR, '星尘罐', 5),
    recipeRow(H_OLD, '先到者', 100),
    recipeRow(H_NEW, '后到者', 200),
    recipeRow(H_CHAIN, '链上奇物', 9),
    { ...recipeRow(H_BAD, '坏行', 7), llm_schema_json: '{这不是 json' },
    recipeRow(H_ORPHAN, '孤儿', 8),
  ];
  const taken = new Set(special.map((r) => r.recipe_hash));
  const bulk: AlchemyRecipeRow[] = [];
  for (const h of pairHashes(bulkN + 10)) {
    if (taken.has(h) || bulk.length >= bulkN) continue;
    bulk.push(recipeRow(h, `奇物${bulk.length}`, 1000 + bulk.length));
  }
  return { rows: [...special, ...bulk], bulk };
}

/** 对批里每个 id 各调一次单件口,凑出「认得的 id → 信息」:批量口必须与它逐项相等。 */
function perItem<V>(ids: readonly number[], one: (id: number) => V | undefined): Map<number, V> {
  const out = new Map<number, V>();
  for (const id of ids) {
    const v = one(id);
    if (v !== undefined) out.set(id, v);
  }
  return out;
}
/** Map → 按 id 升序的 `[id, JSON]` 数组,供 `eq` 逐项比较(不依赖 harness 对 Map 的处理)。 */
function dump<V>(m: ReadonlyMap<number, V>): Array<[number, string]> {
  return [...m.entries()].sort((x, y) => x[0] - y[0]).map(([id, v]): [number, string] => [id, JSON.stringify(v)]);
}

const STUB_LLM = { generateJson: async (_prompt: string, _schema: unknown): Promise<unknown> => ({}) };
const serviceOf = (store: RecipeStore) =>
  createAlchemyService({ store, llm: STUB_LLM, allowDegrade: true, materials: createOddityResolver(store) });
const routeOf = (svc: unknown, store: RecipeStore | null = null) =>
  createForgeRoute({ service: () => svc as never, store: () => store, book: createForgeJobBook(), nowMs: () => 0 });

type NodeSqliteDb = Parameters<typeof nodeSqliteConnection>[0];
/** 真 SQLite(node:sqlite),照 WS-FND-253 的开法;套件各自独立,不互相 import。 */
function openConn(file: string): SqlConnection {
  const m = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => NodeSqliteDb };
  return nodeSqliteConnection(new m.DatabaseSync(file));
}
/** 包一层连接,数「列全部配方键」那条 SQL(= 对配方表的一次全量扫描)跑了几次。 */
function countingConn(conn: SqlConnection): { conn: RecipeSqlConnection; keyScans: () => number } {
  let n = 0;
  return {
    conn: {
      exec: (sql) => conn.exec(sql),
      all: (sql, params) => {
        if (sql.includes('SELECT recipe_hash, created_at FROM alchemy_recipe')) n += 1;
        return conn.all(sql, params);
      },
      get: (sql, params) => conn.get(sql, params),
      run: (sql, params) => conn.run(sql, params),
    },
    keyScans: () => n,
  };
}

/* ═════════════ a 语义:批量取名与逐件取名逐项相等 ═════════════ */

await atest('FND275-1 解析器批量口 many 与逐件取名在同一批数据上逐项相等(撞号 / 坏行 / 孤儿 / 链上奇物 / 认不出的 / 内容表 id 都在批里)', async () => {
  const { rows, bulk } = worldRows(60);
  const store = new CountingStore();
  rows.forEach((r) => store.put(r));
  const resolver = createOddityResolver(store);
  ok(resolver.many !== undefined, '★ 奇物解析器带批量口 many');
  eq(forgedItemIdOf(H_NEW), ID_OLD, '前置:H_NEW 与 H_OLD 撞同一个奇物 id');
  const ids = [ID_PAIR, ID_OLD, ID_CHAIN, ID_BAD, ID_ORPHAN, ID_NONE, LOW_UNKNOWN, SAND, ORE, ...bulk.slice(0, 30).map(idOfRow)];
  const many = resolver.many!(ids);
  eq(dump(many), dump(perItem(ids, resolver)), '★ 批量 ≡ 对批里每个 id 各调一次单件口');
  eq(many.get(ID_PAIR)?.name, '星尘罐', '普通奇物取入库名');
  eq(many.get(ID_OLD)?.name, '先到者', '★ 撞号:先入库者拥有这个 id,后到的 H_NEW 抢不走');
  eq(many.get(ID_CHAIN)?.name, '链上奇物', '输入里有奇物的链上奇物(递归)取入库名');
  const absent: Array<[string, number]> = [
    ['坏 schema 行', ID_BAD],
    ['输入里有认不出材料的孤儿行', ID_ORPHAN],
    ['库里没有这一行', ID_NONE],
    ['低于奇物基数且不在内容表', LOW_UNKNOWN],
    ['内容表 id(解析器从不碰)', SAND],
  ];
  for (const [label, id] of absent) eq(many.has(id), false, `★ ${label} ⇒ 不在批量结果里(不是 undefined 值,也不是空名)`);
  eq(many.size, 3 + 30, '认得的恰好是 3(普通 / 撞号 / 链上) + 30 件批量奇物');
});

await atest('FND275-2 撞号:批量取名按「先到先得」裁决,与入库顺序 / 列键顺序无关;同刻取 hash 字典序最小', async () => {
  const cases: Array<[number, number, string]> = [
    [100, 200, '先到者'], /* H_OLD 先入库 */
    [300, 200, '后到者'], /* H_NEW 更早 */
    [150, 150, [H_OLD, H_NEW].sort()[0] === H_OLD ? '先到者' : '后到者'], /* 同刻 ⇒ 字典序最小的 hash */
  ];
  for (const order of [[0, 1], [1, 0]]) {
    for (const [oldAt, newAt, winner] of cases) {
      const spec = [recipeRow(H_OLD, '先到者', oldAt), recipeRow(H_NEW, '后到者', newAt)];
      const st = new MemoryRecipeStore();
      for (const i of order) st.put(spec[i]!);
      const r = createOddityResolver(st);
      const label = `入库顺序 ${order.join('')} / created_at ${oldAt},${newAt}`;
      eq(r.many!([ID_OLD]).get(ID_OLD)?.name, winner, `★ ${label}:撞号归先到者`);
      eq(dump(r.many!([ID_OLD])), dump(perItem([ID_OLD], r)), `${label}:批量 ≡ 逐件`);
    }
  }
});

await atest('FND275-3 重复 id:批里同一个 id 出现多次 ⇒ 结果里只一份,不丢、不重;与逐件逐项相等', async () => {
  const { rows } = worldRows(20);
  const store = new CountingStore();
  rows.forEach((r) => store.put(r));
  const r = createOddityResolver(store);
  const ids = [ID_PAIR, ID_PAIR, ID_OLD, ID_PAIR, ID_OLD, ID_BAD, ID_BAD];
  store.reset();
  const many = r.many!(ids);
  /* 每解析一个 id 对库 `get` 一次(这三件的输入都是内容表材料,不递归)⇒ 去重后恰好 3 次;不去重的实现是 7 次,结果表却一模一样,只有数次数看得出。 */
  eq(store.getCalls, 3, '★ 重复 id 只解析一次:7 个 id(3 个互不相同)对配方库只 get 3 次(批量口不去重时这里是 7)');
  eq(many.size, 2, '★ 重复的 id 在结果里各只一份(丢掉重复 id 的实现这里是 0)');
  eq([...many.keys()].sort(byNum), [ID_PAIR, ID_OLD].sort(byNum), '两个认得的 id 都在');
  eq(dump(many), dump(perItem(ids, r)), '与逐件逐项相等');
  const mixed = [SAND, SAND, ID_PAIR, ID_PAIR, SAND];
  eq(dump(materialInfosOf(mixed, r)), dump(perItem(mixed, (id) => materialInfoOf(id, r))), '服务层 materialInfosOf:内容表 id 与奇物 id 都重复也逐项相等');
  eq(materialInfosOf(mixed, r).size, 2, '内容表一份、奇物一份');
  const route = routeOf(serviceOf(store));
  const names = route.itemNamesOf!([ID_PAIR, ID_PAIR, SAND, SAND]);
  eq(dump(names), dump(perItem([ID_PAIR, ID_PAIR, SAND, SAND], (id) => route.itemNameOf!(id))), '路线端口 itemNamesOf 重复 id 也与逐件逐项相等');
});

await atest('FND275-4 空批 / 没有奇物的批:各层都回空表(或只含内容表物品)、不抛、一次配方库也不读', async () => {
  const { rows } = worldRows(20);
  const store = new CountingStore();
  rows.forEach((r) => store.put(r));
  const r = createOddityResolver(store);
  const svc = serviceOf(store);
  const route = routeOf(svc);
  store.reset();
  eq(r.many!([]).size, 0, '解析器 many 空批');
  eq(materialInfosOf([], r).size, 0, 'materialInfosOf 空批');
  eq(svc.materialInfos([]).size, 0, '服务 materialInfos 空批');
  eq(route.itemNamesOf!([]).size, 0, '路线端口 itemNamesOf 空批');
  eq(store.keysCalls, 0, '★ 空批不读配方库');
  const noOdd = [SAND, ORE, LOW_UNKNOWN];
  eq(r.many!(noOdd).size, 0, '解析器 many:全是内容表 / 低于基数 ⇒ 空');
  eq(materialInfosOf(noOdd, r).size, 2, 'materialInfosOf:只剩两件内容表物品');
  eq(svc.materialInfos(noOdd).size, 2, '服务 materialInfos 同');
  eq(dump(route.itemNamesOf!(noOdd)), dump(perItem(noOdd, (id) => route.itemNameOf!(id))), '路线端口与逐件逐项相等');
  eq([...route.itemNamesOf!(noOdd).values()].sort(), [ITEM_BY_ID.get(SAND)!.name, ITEM_BY_ID.get(ORE)!.name].sort(), '内容表物品给原名');
  eq(store.keysCalls, 0, '★ 整批没有一件 ≥ 奇物基数的 id ⇒ 一次键也不列(与单件口的早退同口径)');
  const bare: RecipeStore = { get: () => undefined, put: () => undefined, bumpCount: () => undefined };
  eq(createOddityResolver(bare).many!([ID_PAIR]).size, 0, '库不支持 recipeKeys(手搓桩)⇒ 什么奇物都不认,不抛');
});

await atest('FND275-5 超大批:400 件奇物 + 700 个认不出的 + 100 个重复 ⇒ 与逐件逐项相等,且只列一次配方键', async () => {
  const { rows, bulk } = worldRows(400);
  const store = new CountingStore();
  rows.forEach((r) => store.put(r));
  const r = createOddityResolver(store);
  const known = bulk.map(idOfRow);
  const stored = new Set(rows.map(idOfRow));
  const unknown: number[] = [];
  for (let i = 0; unknown.length < 700; i += 1) {
    const id = forgedItemIdOf(`8_${i}`);
    if (!stored.has(id)) unknown.push(id);
  }
  const ids = [...known, ...unknown, ...known.slice(0, 100), SAND, LOW_UNKNOWN, ID_OLD, ID_CHAIN];
  ok(ids.length >= 1000, `前置:批够大(实测 ${ids.length})`);
  store.reset();
  const many = r.many!(ids);
  eq(store.keysCalls, 1, '★ 超大批也只列一次配方键');
  eq(many.size, new Set([...known, ID_OLD, ID_CHAIN]).size, '认得的 = 400 件批量奇物 + 撞号 + 链上(按 id 去重)');
  eq(dump(many), dump(perItem(ids, r)), '★ 逐项相等(逐件那边会列 1100 多次键,只为对账)');
  for (const id of unknown.slice(0, 50)) eq(many.has(id), false, `认不出的 ${id} 不在结果里`);
});

await atest('FND275-6 SQLite 配方库:批量取名与逐件取名逐项相等(撞号 / 坏行 / 孤儿 / 链上),且与内存库的批量结果逐位相同', async () => {
  const { rows: allRows, bulk } = worldRows(60);
  /* 坏 schema 行进不了 SQLite:`SqliteRecipeStore.put` 先过 `checkedRow`,schema 不是合法 JSON 就抛「配方库行损坏」。
     所以 SQLite 这一侧的库里没有 H_BAD 那一行(ID_BAD 在批里照旧出现,走「库里没有这一行 ⇒ 不认」);内存库那一侧也用同一份行,逐位对账才公平。 */
  const rows = allRows.filter((r) => r.recipe_hash !== H_BAD);
  const conn = openConn(':memory:');
  try {
    const sq = new SqliteRecipeStore(conn);
    rows.forEach((r) => sq.put(r));
    const mem = new MemoryRecipeStore();
    rows.forEach((r) => mem.put(r));
    const rs = createOddityResolver(sq);
    const rm = createOddityResolver(mem);
    const ids = [ID_PAIR, ID_OLD, ID_CHAIN, ID_BAD, ID_ORPHAN, ID_NONE, LOW_UNKNOWN, SAND, ID_PAIR, ...bulk.slice(0, 30).map(idOfRow)];
    const many = rs.many!(ids);
    eq(dump(many), dump(perItem(ids, rs)), '★ SQLite:批量 ≡ 逐件');
    eq(dump(many), dump(rm.many!(ids)), '★ SQLite 与内存库的批量结果逐位相同');
    eq(many.get(ID_OLD)?.name, '先到者', 'SQLite:撞号归先到者');
    eq(many.has(ID_BAD), false, 'SQLite:坏 schema 行不认');
    eq(many.size, 3 + 30, 'SQLite:认得的恰好 33 个');
  } finally {
    conn.close();
  }
});

/* ═════════════ 服务层 materialInfosOf / 路线端口 itemNamesOf ═════════════ */

const FAKE: MaterialInfo = { name: '冒牌', tags: ['冒牌'], value: 999 };

await atest('FND275-7 materialInfosOf:内容表优先;整批表外 id 只交给解析器 many 一次(去重保序);全是内容表 ⇒ 不碰解析器;无 many 的解析器逐件回退;无解析器 ⇒ 只有内容表', async () => {
  ok(ITEM_BY_ID.has(SAND) && ITEM_BY_ID.has(ORE), '前置:108 / 112 是内容表物品');
  ok(!ITEM_BY_ID.has(LOW_UNKNOWN) && !ITEM_BY_ID.has(ID_PAIR), '前置:LOW_UNKNOWN 与奇物 id 不在内容表');
  const seen: number[][] = [];
  const greedy: MaterialResolver = Object.assign((_id: number): MaterialInfo | undefined => FAKE, {
    many: (ids: readonly number[]): Map<number, MaterialInfo> => {
      seen.push([...ids]);
      return new Map(ids.map((id): [number, MaterialInfo] => [id, FAKE]));
    },
  });
  const out = materialInfosOf([SAND, LOW_UNKNOWN, ORE, ID_PAIR, SAND, LOW_UNKNOWN], greedy);
  eq(out.get(SAND)?.name, ITEM_BY_ID.get(SAND)!.name, '★ 内容表优先:解析器想认领 108 也不行');
  eq(out.get(ORE)?.name, ITEM_BY_ID.get(ORE)!.name, '★ 内容表优先:112 同');
  eq(out.get(LOW_UNKNOWN)?.name, '冒牌', '表外 id 听解析器的');
  eq(seen, [[LOW_UNKNOWN, ID_PAIR]], '★ many 只被调一次,只收表外 id,去重且保持首次出现的顺序');
  eq(out.size, 4, '两件内容表 + 两件表外');

  seen.length = 0;
  const only = materialInfosOf([SAND, ORE, SAND], greedy);
  eq(seen.length, 0, '★ 全是内容表物品 ⇒ 解析器一次也不碰');
  eq(only.size, 2, '内容表两件');

  const { rows } = worldRows(10);
  const store = new CountingStore();
  rows.forEach((r) => store.put(r));
  const base = createOddityResolver(store);
  const asked: number[] = [];
  const plain: MaterialResolver = (id) => { asked.push(id); return base(id); };
  ok(plain.many === undefined, '前置:手搓解析器没有 many');
  const ids = [SAND, ID_PAIR, ID_PAIR, ID_BAD, LOW_UNKNOWN, ID_OLD];
  const viaPlain = materialInfosOf(ids, plain);
  eq(asked, [ID_PAIR, ID_BAD, LOW_UNKNOWN, ID_OLD], '★ 无 many ⇒ 表外 id 去重后逐件问单件口,各一次');
  eq(dump(viaPlain), dump(perItem(ids, (id) => materialInfoOf(id, base))), '★ 无 many 的回退与逐件 materialInfoOf 逐项相等');

  eq(dump(materialInfosOf([SAND, ID_PAIR, SAND], undefined)).map((x) => x[0]), [SAND], '无解析器 ⇒ 只有内容表物品');
});

await atest('FND275-8 路线端口 itemNamesOf:服务有 materialInfos ⇒ 整批走它、不逐件问;只带 materialInfo 的手搓桩 ⇒ 逐件回退逐项相等;什么都没有 ⇒ 空表不抛', async () => {
  const infoOf = (id: number): MaterialInfo | undefined => (id % 2 === 0 ? { name: `名${id}`, tags: [], value: 1 } : undefined);
  const mapOf = (ids: readonly number[]): Map<number, MaterialInfo> => perItem(ids, infoOf);
  const ids = [2, 3, 4, 2, 6];
  const wantNames: Array<[number, string]> = [[2, '"名2"'], [4, '"名4"'], [6, '"名6"']];

  const batchSeen: number[][] = [];
  let singleCalls = 0;
  const both = {
    materialInfo: (id: number) => { singleCalls += 1; return infoOf(id); },
    materialInfos: (xs: readonly number[]) => { batchSeen.push([...xs]); return mapOf(xs); },
  };
  const r1 = routeOf(both);
  eq(dump(r1.itemNamesOf!(ids)), wantNames, '服务有 materialInfos:名字取 info.name,认不出的不在表里,重复 id 一份');
  eq(batchSeen.length, 1, '★ materialInfos 整批只被问一次');
  eq(singleCalls, 0, '★ 有批量口就不逐件问 materialInfo');

  const asked: number[] = [];
  const single = { materialInfo: (id: number) => { asked.push(id); return infoOf(id); } };
  const r2 = routeOf(single);
  const got2 = r2.itemNamesOf!(ids);
  eq(asked, [2, 3, 4, 6], '★ 只带单件口 ⇒ 去重后逐件问,各一次');
  eq(dump(got2), wantNames, '手搓桩:回退结果与批量口给的逐项相等');
  eq(dump(got2), dump(perItem(ids, (id) => r2.itemNameOf!(id))), '手搓桩:与 itemNameOf 逐件的结果逐项相等');

  const r3 = routeOf({});
  eq(r3.itemNamesOf!(ids).size, 0, '服务既没有 materialInfos 也没有 materialInfo ⇒ 空表,不抛');
  eq(r3.itemNameOf!(2), undefined, '对照:单件口同样恒 undefined');
});

/* ═════════════ b 次数:一批 N 件奇物只列一次配方键 ═════════════ */

await atest('FND275-9 调用次数:一批 N 件奇物只触发 1 次「列全部配方键」(服务层 / 路线端口);对照逐件取名触发 N 次 ⇒ 计数桩有牙', async () => {
  const { rows, bulk } = worldRows(200);
  const store = new CountingStore();
  rows.forEach((r) => store.put(r));
  const svc = serviceOf(store);
  const route = routeOf(svc, store);
  const pick = (n: number): number[] => Array.from({ length: n }, (_, i) => idOfRow(bulk[i * 5]!));
  for (const n of [1, 2, 5, 20]) {
    const ids = pick(n);
    eq(new Set(ids).size, n, `前置:${n} 个 id 互不相同`);
    store.reset();
    eq(svc.materialInfos(ids).size, n, `服务 materialInfos(${n} 件)全认得`);
    eq(store.keysCalls, 1, `★ 服务层:${n} 件奇物只列 1 次配方键`);
    store.reset();
    eq(route.itemNamesOf!(ids).size, n, `路线端口 itemNamesOf(${n} 件)全认得`);
    eq(store.keysCalls, 1, `★ 路线端口:${n} 件奇物只列 1 次配方键`);
  }
  const ids20 = pick(20);
  store.reset();
  for (const id of ids20) svc.materialInfo(id);
  eq(store.keysCalls, 20, '★ 对照:逐件 materialInfo 20 件 ⇒ 列 20 次(计数桩看得见「每件奇物各扫一遍」)');
  store.reset();
  for (const id of ids20) route.itemNameOf!(id);
  eq(store.keysCalls, 20, '★ 对照:逐件 itemNameOf 20 件 ⇒ 列 20 次');
});

await atest('FND275-10 SQLite 下的全量扫描次数:20 件奇物的一批只对配方表跑 1 次「列键」SQL;对照逐件 20 次', async () => {
  const { rows: allRows, bulk } = worldRows(200);
  /* 坏 schema 行进不了 SQLite(`SqliteRecipeStore.put` 的 `checkedRow` 会抛「配方库行损坏」),这条只数扫描次数,与坏行无关 ⇒ 排除。 */
  const rows = allRows.filter((r) => r.recipe_hash !== H_BAD);
  const conn = openConn(':memory:');
  try {
    const counted = countingConn(conn);
    const sq = new SqliteRecipeStore(counted.conn);
    rows.forEach((r) => sq.put(r));
    const svc = serviceOf(sq);
    const ids = Array.from({ length: 20 }, (_, i) => idOfRow(bulk[i * 5]!));
    const t0 = counted.keyScans();
    eq(svc.materialInfos(ids).size, 20, '20 件全认得');
    eq(counted.keyScans() - t0, 1, '★ SQLite:一批只扫一次配方表');
    const t1 = counted.keyScans();
    for (const id of ids) svc.materialInfo(id);
    eq(counted.keyScans() - t1, 20, '★ 对照:逐件 ⇒ 扫 20 次');
  } finally {
    conn.close();
  }
});

/* ═════════════ c 房间:inventoryOf 经批量口 ═════════════ */

const H = pairHashes(4);
const ODD = H.map((h) => forgedItemIdOf(h));
const NAMES = ['星尘罐', '月光糖浆', '余烬流光杖', '雾灯花'];

function clearBag(rt: Rt, userId: string): void {
  for (const id of rt.authoritativeItemIds(userId)) {
    rt.applyInventory(userId, { ops: [{ itemId: id, delta: -rt.authoritativeItemCount(userId, id) }] });
  }
}

let seedSeq = 0;
/** 塞东西进背包 —— 走生产同一条路:先 `grantItemSource` 再 `applyInventory`。 */
function seed(rt: Rt, userId: string, itemId: number, n = 1): void {
  const src = `seed275:${userId}:${itemId}:${seedSeq += 1}`;
  rt.grantItemSource(userId, src);
  const r = rt.applyInventory(userId, { ops: [{ itemId, delta: n, source: src }] });
  ok(r.allowed, `前置:应能塞进 ${n} 件 ${itemId}(${r.rejectCode ?? '-'})`);
}

/** 把炼金服务与它的配方库装进世界(与 WS-FND-262 同法:换世界既有的两个成员)。 */
function installAlchemy(a: ReturnType<typeof assemble>, store: RecipeStore): void {
  const sim = a.host as unknown as { alchemy: unknown; alchemyStore: unknown };
  sim.alchemy = serviceOf(store);
  sim.alchemyStore = store;
}

/** 带可拨动时钟(从墙钟毫秒起)的真房间 + 装好炼金的计数配方库(库空)。 */
function makeRoom(users: readonly string[]) {
  const clock = { t: 0 };
  const a = assemble({ roomId: 'r_oddbatch', ownerId: 'p1', clock: { nowMs: () => clock.t }, sizeCells: 24, mobs: false, rng: mulberry32(11) });
  for (const u of users) a.runtime.join({ userId: u });
  for (const u of users) clearBag(a.runtime, u);
  const store = new CountingStore();
  installAlchemy(a, store);
  clock.t = 1_700_000_000_000;
  return { clock, rt: a.runtime, store };
}

type Port = {
  itemNameOf?: (id: number) => string | undefined;
  itemNamesOf?: (ids: readonly number[]) => Map<number, string>;
};
const realPort = (rt: Rt): Port => (rt.worldSaveHost as unknown as { alchemyForgePort(): Port }).alchemyForgePort();

/** 换掉房间宿主上的炼金端口(其余成员原样透传):`undefined` = 宿主根本没有这个成员。 */
function withPort(rt: Rt, port: (() => unknown) | undefined): void {
  const host = rt.worldSaveHost;
  if (host === null) throw new Error('前置:房间应有宿主');
  rt.worldSaveHost = new Proxy(host, {
    get(t, k) {
      if (k === 'alchemyForgePort') return port;
      const v = Reflect.get(t, k, t) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  }) as never;
}

/** 包一层真端口,记下单件口 / 批量口各被问过什么(其余照真端口答);`batch` / `single` 决定端口带不带这个口。 */
function spyPort(rt: Rt, opts: { batch: boolean; single: boolean }): { batches: number[][]; singles: number[] } {
  const real = realPort(rt);
  const batches: number[][] = [];
  const singles: number[] = [];
  const port: Port = {};
  if (opts.single) port.itemNameOf = (id) => { singles.push(id); return real.itemNameOf?.(id); };
  if (opts.batch) port.itemNamesOf = (ids) => { batches.push([...ids]); return real.itemNamesOf!(ids); };
  withPort(rt, () => port);
  return { batches, singles };
}

await atest('FND275-11 真房间冷读:背包 20 件奇物、配方库 400 行 ⇒ 一次冷读只列一次配方键,热读零次,到期再冷读一次;对照:只带单件口的端口逐件问要列 20 次', async () => {
  const { clock, rt, store } = makeRoom(['p1']);
  const { rows, bulk } = worldRows(400);
  rows.forEach((r) => store.put(r));
  const picked = Array.from({ length: 20 }, (_, i) => bulk[(i * 7) % bulk.length]!);
  const ids = picked.map(idOfRow);
  eq(new Set(ids).size, 20, '前置:20 件奇物 id 互不相同');
  for (const id of ids) seed(rt, 'p1', id, 1);
  const want: Record<number, string> = {};
  for (const r of picked) want[idOfRow(r)] = r.item_name;
  store.reset();
  eq(invOf(rt, 'p1').names, want, '★ 冷读:20 件奇物名字全对');
  eq(store.keysCalls, 1, '★ 冷读:20 件奇物只列一次配方键(改前是 20 次)');
  for (let i = 0; i < 5; i += 1) {
    clock.t += 200;
    eq(invOf(rt, 'p1').names, want, `热读第 ${i + 1} 拍名字不变`);
  }
  eq(store.keysCalls, 1, '★ 热读零次:有效期内命中缓存,不再读配方库');
  clock.t += 10_000;
  eq(invOf(rt, 'p1').names, want, '到期后再冷读,名字仍对');
  eq(store.keysCalls, 2, '到期再冷读恰好多列一次');

  clock.t += 10_000;
  spyPort(rt, { batch: false, single: true });
  const before = store.keysCalls;
  eq(invOf(rt, 'p1').names, want, '对照:端口只带单件口 ⇒ 名字同样全对');
  eq(store.keysCalls - before, 20, '★ 对照:只带单件口的端口逐件问 ⇒ 列 20 次(证明上面的 1 次来自批量口,不是别的原因)');
});

await atest('FND275-12 names 三种情形不变:没奇物 / 全认不出 / 没接端口或端口没有取名口 ⇒ 都不带 names 键(不是空表);部分认得 ⇒ 只含认得的', async () => {
  const keysOf = (v: object): string[] => Object.keys(v).sort();

  { /* 没有奇物:只有内容表物品 */
    const { rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    seed(rt, 'p1', WOOD, 3);
    const spy = spyPort(rt, { batch: true, single: true });
    const inv = invOf(rt, 'p1');
    eq(keysOf(inv), ['capacity', 'items'], '★ 没有奇物 ⇒ 帧只有 items / capacity');
    eq(has(inv, 'names'), false, '★ 没有奇物 ⇒ 不带 names 键(不是空表,也不是 undefined 值)');
    eq(spy.batches.length + spy.singles.length, 0, '没有奇物 ⇒ 连端口都不问');
  }
  { /* 全认不出:配方没入库 */
    const { rt } = makeRoom(['p1']);
    seed(rt, 'p1', ODD[0]!, 1);
    seed(rt, 'p1', ODD[1]!, 1);
    const inv = invOf(rt, 'p1');
    eq(keysOf(inv), ['capacity', 'items'], '★ 全认不出 ⇒ 不带 names 键');
    eq(has(inv, 'names'), false, '★ 不是空表');
  }
  { /* 没接炼金端口 / 端口没有任何取名口 */
    const { rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    seed(rt, 'p1', ODD[0]!, 1);
    withPort(rt, undefined);
    eq(keysOf(invOf(rt, 'p1')), ['capacity', 'items'], '★ 宿主没有 alchemyForgePort ⇒ 不带 names、不抛');
    withPort(rt, () => undefined);
    eq(keysOf(invOf(rt, 'p1')), ['capacity', 'items'], '★ alchemyForgePort() 回 undefined ⇒ 不带 names、不抛');
    withPort(rt, () => ({}));
    eq(keysOf(invOf(rt, 'p1')), ['capacity', 'items'], '★ 端口既没有 itemNamesOf 也没有 itemNameOf ⇒ 不带 names、不抛');
  }
  { /* 部分认得 */
    const { rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    seed(rt, 'p1', ODD[0]!, 1);
    seed(rt, 'p1', ODD[1]!, 1);
    seed(rt, 'p1', WOOD, 1);
    const inv = invOf(rt, 'p1');
    eq(inv.names, { [ODD[0]!]: NAMES[0]! }, '★ 部分认得 ⇒ names 只含认得的那件(内容表物品不进、认不出的不留空串 / undefined)');
    eq(has(inv.names!, String(ODD[1]!)), false, '认不出的那件根本没有这个键');
  }
});

await atest('FND275-13 端口形态:批量口手搓只回一部分 ⇒ 只收背包里的、认不全不缓存;只带单件口 ⇒ 逐件问且结果相同;两个口都带 ⇒ 只走批量口', async () => {
  const sorted = [ODD[0]!, ODD[1]!].sort(byNum);

  { /* 只带单件口(批量口出现之前的端口形态) */
    const { rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    store.put(recipeRow(H[1]!, NAMES[1]!, 2));
    seed(rt, 'p1', ODD[1]!, 1);
    seed(rt, 'p1', ODD[0]!, 1);
    const spy = spyPort(rt, { batch: false, single: true });
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '★ 只带单件口 ⇒ 结果与批量口相同');
    eq(spy.singles, sorted, '逐件问,按升序,每件一次');
  }
  { /* 两个口都带:批量口优先 */
    const { rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    store.put(recipeRow(H[1]!, NAMES[1]!, 2));
    seed(rt, 'p1', ODD[1]!, 1);
    seed(rt, 'p1', ODD[0]!, 1);
    const spy = spyPort(rt, { batch: true, single: true });
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '两个口都带 ⇒ 名字全对');
    eq(spy.batches, [sorted], '★ 批量口恰好被问一次,整批 = 背包里全部奇物 id(升序)');
    eq(spy.singles, [], '★ 有批量口就不逐件问单件口');
  }
  { /* 批量口手搓:只回一件认得的,外加一个背包里没有的多余 id */
    const { rt } = makeRoom(['p1']);
    seed(rt, 'p1', ODD[0]!, 1);
    seed(rt, 'p1', ODD[1]!, 1);
    let calls = 0;
    withPort(rt, () => ({
      itemNamesOf: (ids: readonly number[]) => {
        calls += 1;
        return new Map<number, string>([[ids[0]!, '只认一件'], [ODD[3]!, '背包里没有']]);
      },
    }));
    eq(invOf(rt, 'p1').names, { [sorted[0]!]: '只认一件' }, '★ 只收背包里的奇物:批量口多回的 id 不进 names,没回的不留键');
    invOf(rt, 'p1');
    eq(calls, 2, '★ 没认全 ⇒ 不缓存:第二次读照旧去问');
  }
});

await atest('FND275-14 缓存不变:有效期内命中(只问一次)、差 1ms 到期仍命中、到期那一刻重取;没认全不缓存、认全后才开始缓存', async () => {
  { /* 有效期 */
    const { clock, rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    seed(rt, 'p1', ODD[0]!, 1);
    const spy = spyPort(rt, { batch: true, single: true });
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '首读认得');
    eq(spy.batches, [[ODD[0]!]], '首读整批问一次');
    for (let i = 0; i < 5; i += 1) invOf(rt, 'p1');
    eq(spy.batches.length, 1, '★ 背包没变、全认得 ⇒ 之后的读不再问端口(缓存有牙:删掉缓存这里会是 6)');
    store.put(recipeRow(H[0]!, NAMES[3]!, 1));
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '有效期内仍给旧名(已知取舍:已认得的名字被改写,最多陈旧一个有效期)');
    clock.t += 9_999;
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '★ 差 1ms 到期仍用缓存(有效期不是 0 / 不是更短)');
    eq(spy.batches.length, 1, '差 1ms 到期不重取');
    clock.t += 1;
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[3]! }, '★ 到期那一刻就重取,拿到新名(陈旧有上限;有效期被放大 / 删掉的缓存会在这里给旧名)');
    eq(spy.batches.length, 2, '到期重取恰好多问一次');
    eq(spy.singles, [], '全程没有逐件问');
  }
  { /* 没认全不缓存;认全后才开始缓存 */
    const { rt, store } = makeRoom(['p1']);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    seed(rt, 'p1', ODD[0]!, 1);
    seed(rt, 'p1', ODD[1]!, 1);
    const spy = spyPort(rt, { batch: true, single: false });
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '一件认得、一件不认得');
    invOf(rt, 'p1');
    eq(spy.batches.length, 2, '★ 有一件没认出 ⇒ 第二次读照旧整批再问,不缓存半张表');
    store.put(recipeRow(H[1]!, NAMES[1]!, 2));
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '★ 配方入库后的下一次读就两件都认得');
    eq(spy.batches.length, 3, '入库后那一读问了一次');
    invOf(rt, 'p1');
    eq(spy.batches.length, 3, '★ 认全了之后开始缓存:再读不问');
  }
});

await atest('FND275-15 缓存键不变:换了一件奇物(个数不变)⇒ 重取;同一集合换个拿取顺序 ⇒ 仍命中;两个玩家各用各的缓存', async () => {
  const { rt, store } = makeRoom(['p1', 'p2']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  store.put(recipeRow(H[1]!, NAMES[1]!, 2));
  const sorted = [ODD[0]!, ODD[1]!].sort(byNum);

  seed(rt, 'p1', ODD[0]!, 1);
  const spy = spyPort(rt, { batch: true, single: false });
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '背包里是 X');
  clearBag(rt, 'p1');
  seed(rt, 'p1', ODD[1]!, 1);
  eq(invOf(rt, 'p1').names, { [ODD[1]!]: NAMES[1]! }, '★ 丢掉 X、换成 Y(个数不变、同一时刻)⇒ names 是 Y 的名字,不是 X 的(缓存键 = 奇物 id 集合)');
  eq(spy.batches, [[ODD[0]!], [ODD[1]!]], '换了奇物 ⇒ 重取了一次');

  seed(rt, 'p1', ODD[0]!, 1);
  invOf(rt, 'p1');
  const afterBoth = spy.batches.length;
  clearBag(rt, 'p1');
  seed(rt, 'p1', ODD[1]!, 1);
  seed(rt, 'p1', ODD[0]!, 1);
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '同一集合、换了拿取顺序 ⇒ 名字不变');
  eq(spy.batches.length, afterBoth, '★ 同一集合换顺序仍命中缓存(键是排序后的 id 串)');
  eq(spy.batches[afterBoth - 1], sorted, '整批按升序传给批量口');

  seed(rt, 'p2', ODD[0]!, 1);
  eq(invOf(rt, 'p2').names, { [ODD[0]!]: NAMES[0]! }, 'p2 拿同样的奇物也认得');
  eq(spy.batches.length, afterBoth + 1, '★ p2 用自己的缓存(第一次读要问一次),不蹭 p1 的');
  invOf(rt, 'p2');
  eq(spy.batches.length, afterBoth + 1, 'p2 再读命中自己的缓存');
});

/* ═════════════ d 源码接线 ═════════════ */

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const importSpecifiers = (raw: string): string[] => [...raw.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);

/** 取 `marker` 之后第一个 `openAfter`(以 `{` 结尾)开的花括号块的内部文本。 */
function blockAfter(code: string, marker: string, openAfter: string): string {
  const at = code.indexOf(marker);
  if (at < 0) throw new Error(`找不到锚点:${marker}`);
  const open = code.indexOf(openAfter, at);
  if (open < 0) throw new Error(`锚点 ${marker} 之后找不到 ${openAfter}`);
  const start = open + openAfter.length - 1;
  let depth = 0;
  for (let i = start; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) return code.slice(start + 1, i);
    }
  }
  throw new Error(`锚点 ${marker} 之后的花括号不配对`);
}

test('FND275-16 源码:inventoryOf 经批量口 itemNamesOf 取名、单件口 itemNameOf 作回退并存;缓存键 / 有效期不变;room.ts 仍没有对 alchemy/** 的 import', () => {
  const raw = src('../server/src/net/room.ts');
  const code = strip(raw);
  const bad = importSpecifiers(raw).filter((s) => /(^|\/)alchemy\//.test(s));
  eq(bad, [], '★ room.ts 的 import 里不许出现 alchemy/**(net → alchemy 边不新增)');
  const body = blockAfter(code, 'inventoryOf(userId: string)', '| null {');
  eq(/namer\?\.itemNamesOf\?\.\(oddIds\)/.test(body), true, '★ inventoryOf 把整批奇物 id 一次交给端口的 itemNamesOf');
  eq(/namer\?\.itemNameOf\?\.\(id\)/.test(body), true, '单件口 itemNameOf 仍在(手搓端口的回退)');
  eq(/const key = oddIds\.join\(','\)/.test(body), true, '★ 缓存键 = 排序后的奇物 id 串,没变');
  eq(/RoomRuntime\.ODDITY_NAMES_TTL_MS/.test(body), true, '命中判断用有效期常量');
  eq(/Object\.keys\(names\)\.length === 0 \? \{\} : \{ names \}/.test(body), true, '没有名字 ⇒ 不带 names 键(不是空表)');
  eq(/static readonly ODDITY_NAMES_TTL_MS = 10_000;/.test(code), true, '★ 有效期常量字面量仍是 10_000');
  eq(RoomRuntime.ODDITY_NAMES_TTL_MS, 10_000, '★ 有效期 10 秒,没动');
  const lit = body.match(/\b(10_?000_?000)\b/);
  ok(lit !== null, 'inventoryOf 里仍有奇物段下界的字面量');
  eq(Number(lit![1]!.replace(/_/g, '')), FORGED_ITEM_ID_BASE, '字面量与 FORGED_ITEM_ID_BASE 同值');
});

report('WS-FND-275');

/**
 * WS-FND-253 —— 奇物当炼金材料:「用上一次炼出来的东西继续炼」这条链要认得奇物的真名 / 标签 / 价值。
 *
 * 背景:未知路线炼出的奇物 id 是 `FORGED_ITEM_ID_BASE + fnv1a32(recipeHash) % SPAN`(`forge_jobs.ts`),
 * 不在内容表 `ITEM_BY_ID` 里。修前门禁 `checkGate` 用 `ITEM_BY_ID.has` 把它当「未知物品」直接拒,
 * 根本到不了提示词;`itemName / itemTags / itemValue` 对它也只回 `未知物品#id` / 空 / 0。
 *
 * 修法(`shared/**` 冻结,不动):在 `alchemy/**` 里加**可选**的材料解析器 `MaterialResolver`,
 * 内容表优先、解析器兜底;不注入时走原来的路径,行为逐位不变。
 *
 * 判据走真装配(`assemble()` + `rt.dispatchAction`,夹具照 WS-FND-248 搬来,套件各自独立不互相 import),
 * LLM 一律是**记录 prompt 并返回合法 JSON** 的脚本化桩,不外呼网络。
 */

import { RoomAction } from '../server/src/net/room.ts';
import { assemble } from '../server/src/index.ts';
import { mulberry32 } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { createAlchemyService, productTags, promptMaterialsOf } from '../server/src/alchemy/index.ts';
import { MemoryRecipeStore, buildRecipeRow, type RecipeStore } from '../server/src/alchemy/cache.ts';
import { createForgeJobBook, createForgeRoute, forgedItemIdOf, FORGED_ITEM_ID_BASE } from '../server/src/alchemy/forge_jobs.ts';
import { FEW_SHOTS } from '../server/src/alchemy/prompt.ts';
import { materialValues, effectiveValue } from '../server/src/alchemy/attributes.ts';
import { carrierTagsOf, checkGate, collectTags, mechanicTagsOf, resonanceTagsOf } from '../server/src/alchemy/gate.ts';
import { assembleAlchemy } from '../server/src/alchemy/assembly.ts';
import { SqliteRecipeStore, type RecipeSqlConnection } from '../server/src/alchemy/sqlite_store.ts';
import { materialInfoOf, materialNameOf, memoResolver, type MaterialResolver } from '../server/src/alchemy/materials.ts';
import { createOddityResolver, oddityIdIndex, MAX_ODDITY_CHAIN_DEPTH, ODDITY_TAG } from '../server/src/alchemy/oddity.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import type { AlchemyRecipeRow } from '../shared/types/alchemy.ts';

let total = 0;
let passed = 0;

function eq<T>(actual: T, expected: T, what: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${what}:期望 ${JSON.stringify(expected)},实得 ${JSON.stringify(actual)}`);
  }
}

function ok(cond: boolean, what: string): void {
  if (!cond) throw new Error(what);
}

const asyncQueue: Array<{ name: string; fn: () => Promise<void> }> = [];
function ta(name: string, fn: () => Promise<void>): void {
  asyncQueue.push({ name, fn });
}
async function runAsyncQueue(): Promise<void> {
  console.log('[WS-FND-253] 奇物当炼金材料:真名 / 标签 / 价值反查');
  for (const { name, fn } of asyncQueue) {
    total += 1;
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      console.log(`  ✗ ${name}\n      ${(e as Error).message}`);
    }
  }
}

/* ───────────────────────── 内容层 id ───────────────────────── */

const WALL = 351;          /* 暖松原木圆墙 */
const DOOR = 363;          /* 温馨圆拱小木门 */
const CORE_FURNACE = 536;  /* 【AI核心】万物奇想炼金炉(ALCHEMY_LAB 必需件) */
const CORE_SHELF = 537;    /* 全服奇物发现博物架(ALCHEMY_LAB 必需件) */
const SAND = 108;          /* 琉璃石英砂 [沙材,透明,折射]:自带载体 + 机制两维 */
const COPPER_ORE = 112;    /* 黄铜矿石 [金属,导电,机械]:同样两维齐备 */

/* ───────────────────────── 夹具(照 WS-FND-248 搬)───────────────────────── */

type Fixture = {
  rt: ReturnType<typeof assemble>['runtime'];
  sim: WorldSim;
  actor: string;
};

function makeRoom(): Fixture {
  const owner = 'p1';
  const a = assemble({
    roomId: 'r_alchemy_oddity',
    ownerId: owner,
    clock: { nowMs: () => 0 },
    sizeCells: 24,
    mobs: false,
    rng: mulberry32(11),
  });
  a.runtime.join({ userId: owner });
  /* 入场会发起始背包,本套件以「空背包」为前提,先清掉。 */
  for (const id of a.runtime.authoritativeItemIds(owner)) {
    a.runtime.applyInventory(owner, { ops: [{ itemId: id, delta: -a.runtime.authoritativeItemCount(owner, id) }] });
  }
  const sim = a.host as unknown as WorldSim;

  /* 封闭小屋 9×9:墙 351、南墙开门 363、核心件 536 / 537 ⇒ 识别为 ALCHEMY_LAB。 */
  const x0 = 3, y0 = 3, w = 9;
  for (let dy = 0; dy < w; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const edge = dx === 0 || dy === 0 || dx === w - 1 || dy === w - 1;
      sim.setCell(x0 + dx, y0 + dy, edge ? { obj: WALL, floor: 1, elev: 1 } : { floor: 1, elev: 1 });
    }
  }
  sim.setCell(x0 + 3, y0 + w - 1, { obj: DOOR, floor: 1, elev: 1 });
  sim.setCell(6, 6, { obj: CORE_FURNACE });
  sim.setCell(8, 7, { obj: CORE_SHELF });
  const at = { x: x0 + 4 + 0.5, y: y0 + 4 + 0.5 };

  sim.addPlayer(owner, at.x, at.y);
  /* 站位判定与房间识别挂在慢帧(2Hz)⇒ 推满两轮。 */
  for (let i = 0; i < 25; i += 1) sim.tick();
  return { rt: a.runtime, sim, actor: owner };
}

/** 塞东西进背包 —— 走生产同一条路:先 `grantItemSource` 再 `applyInventory`。 */
function seed(fx: Fixture, itemId: number, n: number): void {
  for (let left = n, i = 0; left > 0; left -= 40, i += 1) {
    const part = Math.min(40, left);
    const src = `seed:${fx.actor}:${itemId}:${n}:${i}`;
    fx.rt.grantItemSource(fx.actor, src);
    const r = fx.rt.applyInventory(fx.actor, { ops: [{ itemId, delta: part, source: src }] });
    ok(r.allowed, `前置:应能塞进 ${part} 件 ${itemId}`);
  }
}

const disp = (fx: Fixture, payload: Record<string, unknown>) =>
  fx.rt.dispatchAction(fx.actor, RoomAction.USE_ALCHEMY_FURNACE, payload);

type Eff = Record<string, unknown>;
const effOf = (r: { effect?: unknown }): Eff => (r.effect ?? {}) as Eff;

/** 让后台 promise 链跑完。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((r) => setImmediate(r));
}

/* G73:没配模型时装配层不再出降级品。要「装配层自建的服务」成功炼一炉时,
   只换网关那一头(环境变量 + 全局 fetch),装配与服务都不手工换。 */
async function withFakeGateway(run: () => Promise<void>, status = 200, body = ''): Promise<void> {
  const env = { ALCHEMY_LLM_BASE_URL: 'http://gateway.invalid/v1', ALCHEMY_LLM_MODEL: 'test-model', ALCHEMY_LLM_API_KEY: 'sk-test' };
  const saved = Object.keys(env).map((k) => [k, process.env[k]] as const);
  const realFetch = globalThis.fetch;
  const reply = body || JSON.stringify({ choices: [{ message: { content: JSON.stringify(FEW_SHOTS[0]!.output) } }] });
  Object.assign(process.env, env);
  globalThis.fetch = async () => new Response(reply, { status });
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** 记录 prompt 并按序返回合法 JSON 的桩:形状取自 prompt.ts 的 `FEW_SHOTS[0].output`,只换名字。不联网。 */
function recordingLlm(names: readonly string[]) {
  const prompts: string[] = [];
  return {
    prompts,
    generateJson: async (prompt: string, _schema: unknown): Promise<unknown> => {
      const i = prompts.length;
      prompts.push(prompt);
      return { ...FEW_SHOTS[0]!.output, item_name: names[Math.min(i, names.length - 1)]! };
    },
  };
}

type Llm = ReturnType<typeof recordingLlm>;

/** 把脚本化炼金服务与它的配方库装进世界(与 248 同法:换世界既有的两个成员)。`materials` 缺省 = 不注入。 */
function installAlchemy(
  fx: Fixture,
  llm: Llm,
  materialsOf?: (store: MemoryRecipeStore) => MaterialResolver,
): MemoryRecipeStore {
  const store = new MemoryRecipeStore();
  const service = createAlchemyService({
    store,
    llm,
    allowDegrade: true,
    ...(materialsOf === undefined ? {} : { materials: materialsOf(store) }),
  });
  const sim = fx.sim as unknown as { alchemy: unknown; alchemyStore: unknown };
  sim.alchemy = service;
  sim.alchemyStore = store;
  return store;
}

const NAME_A = '星屑电纹棱光法杖';
const NAME_B = '余烬流光复合杖';

/** 走一遍「炼 A」:投 [108,112] → brewing → flush → collect。返回 A 的 id 与入库名。 */
async function forgeFirstOddity(fx: Fixture): Promise<{ id: number; name: string }> {
  seed(fx, SAND, 1);
  seed(fx, COPPER_ORE, 1);
  const r1 = disp(fx, { itemIds: [SAND, COPPER_ORE], orderId: 'o-1' });
  ok(r1.ok === true, `前置:第一炉应被接受(实测:${r1.kind} ${r1.reason ?? '-'})`);
  eq(effOf(r1).phase, 'brewing', '前置:第一炉 phase');
  await flush();
  const c1 = disp(fx, { collect: true });
  ok(c1.ok === true, `前置:第一次 collect 应成功(实测:${c1.kind} ${c1.reason ?? '-'})`);
  const res = (effOf(c1).results ?? []) as Eff[];
  eq(res.length, 1, '前置:第一炉应有 1 条结果');
  ok(res[0]!.ok === true, `前置:第一炉应炼成(实测:${JSON.stringify(res[0])})`);
  const id = res[0]!.itemId as number;
  ok(id >= FORGED_ITEM_ID_BASE, `前置:产物应是奇物 id(≥${FORGED_ITEM_ID_BASE}),实得 ${id}`);
  return { id, name: res[0]!.itemName as string };
}

/* ───────────────────────── 判据 ───────────────────────── */

ta('奇物当材料:forge A → A 进包 → [A,108] 再炼,第二次交给 LLM 的 prompt 里有 A 的真名、没有「未知物品#」', async () => {
  const fx = makeRoom();
  const llm = recordingLlm([NAME_A, NAME_B]);
  const store = installAlchemy(fx, llm, createOddityResolver);
  const a = await forgeFirstOddity(fx);
  eq(a.name, NAME_A, '前置:A 的入库名应是桩给的名字(否则桩的 JSON 没过校验、走了降级)');
  eq(llm.prompts.length, 1, '前置:到此只调过 1 次 LLM');
  eq(store.size, 1, '前置:配方库 1 行');

  seed(fx, SAND, 1);
  const r2 = disp(fx, { itemIds: [a.id, SAND], orderId: 'o-2' });
  ok(r2.ok === true, `第二炉(奇物当材料)应被接受(实测:${r2.kind} ${r2.reason ?? '-'})`);
  eq(effOf(r2).phase, 'brewing', '第二炉 phase');
  await flush();
  const c2 = disp(fx, { collect: true });
  ok(c2.ok === true, `第二次 collect 应成功(实测:${c2.kind} ${c2.reason ?? '-'})`);

  eq(llm.prompts.length, 2, '第二炉应调 1 次 LLM');
  const p2 = llm.prompts[1]!;
  ok(p2.includes(`#${a.id} ${NAME_A}`), `第二次 prompt 里应有「#${a.id} ${NAME_A}」,实得:\n${p2}`);
  ok(!p2.includes('未知物品#'), `第二次 prompt 里不应再有「未知物品#」,实得:\n${p2}`);
});

ta('缺省(不注入解析器)与修前逐位相同:奇物当材料仍被门禁按「未知物品」拒,不调 LLM、不扣料、不占炉位', async () => {
  const fx = makeRoom();
  const llm = recordingLlm([NAME_A, NAME_B]);
  installAlchemy(fx, llm);
  const a = await forgeFirstOddity(fx);

  seed(fx, SAND, 1);
  const r2 = disp(fx, { itemIds: [a.id, SAND], orderId: 'o-2' });
  eq(r2.ok, false, '缺省世界里奇物当材料应被拒');
  eq(r2.kind, 'INVALID', '拒绝类别');
  ok(String(r2.reason).includes(`投料含未知物品:${a.id}`), `拒因应是门禁的「投料含未知物品:${a.id}」,实得 ${r2.reason}`);
  await flush();
  eq(llm.prompts.length, 1, '被拒的提交不该多调 LLM');
  eq(fx.rt.authoritativeItemCount(fx.actor, a.id), 1, 'A 仍在包里');
  eq(fx.rt.authoritativeItemCount(fx.actor, SAND), 1, '108 没被扣');
  const c = disp(fx, { collect: true });
  eq(effOf(c).phase, 'idle', '没有在炉 job');
});

/* ───────────────────────── 配方行 / 解析器夹具 ───────────────────────── */

const SAND_NAME = ITEM_BY_ID.get(SAND)!.name;
/** 「108+112」炼出来的奇物 id(NAME_A 那件);判据里反复用到。 */
const ODD_ID = forgedItemIdOf('108_112');

/** 造一行配方:schema 取 `FEW_SHOTS[0].output`(合法形状),只换名字;`schemaOver` 用来造坏 / 变形的 schema。 */
function recipeRow(hash: string, name: string, createdAt: number, schemaOver: Record<string, unknown> = {}): AlchemyRecipeRow {
  const base = FEW_SHOTS[0]!.output;
  return buildRecipeRow({
    recipe_hash: hash,
    discoverer_name: '测试员',
    item_category: base.item_category,
    item_name: name,
    schema: { ...base, item_name: name, ...schemaOver },
    created_at: createdAt,
  });
}

function storeOf(rows: readonly AlchemyRecipeRow[]): MemoryRecipeStore {
  const s = new MemoryRecipeStore();
  for (const r of rows) s.put(r);
  return s;
}

type NodeSqliteDb = Parameters<typeof nodeSqliteConnection>[0];

/** 真 SQLite(node:sqlite),照 WS-FND-246 的开法;套件各自独立,不互相 import。 */
function openConn(file: string): SqlConnection {
  const m = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (path: string) => NodeSqliteDb };
  return nodeSqliteConnection(new m.DatabaseSync(file));
}

const alchemyTables = (conn: SqlConnection): number =>
  conn.all("SELECT name FROM sqlite_master WHERE name LIKE '%alchemy%'", []).length;

/** 投 ids → flush → collect,返回第一条结果(只给未知路线用:已知 / 模板路线同步出货,没有邮箱结果)。 */
async function forgeVia(fx: Fixture, ids: number[], orderId: string): Promise<Eff> {
  const r = disp(fx, { itemIds: ids, orderId });
  ok(r.ok === true, `前置:提交应被接受(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(effOf(r).phase, 'brewing', '前置:未知路线应回 brewing');
  await flush();
  const c = disp(fx, { collect: true });
  ok(c.ok === true, `前置:collect 应成功(实测:${c.kind} ${c.reason ?? '-'})`);
  const res = (effOf(c).results ?? []) as Eff[];
  eq(res.length, 1, '前置:应恰有 1 条结果');
  return res[0]!;
}

/* ───────────────────────── 解析器本体 ───────────────────────── */

ta('解析器:名字取配方行;标签 = 输入材料标签 ∪ 产物标签 ∪「奇物」(去重有序);价值 = 输入价值的 T_eff 取整', async () => {
  const store = storeOf([recipeRow('108_112', NAME_A, 100)]);
  const info = createOddityResolver(store)(ODD_ID);
  ok(info !== undefined, '应认得这件奇物');
  eq(info!.name, NAME_A, 'name');
  const tags = [...info!.tags];
  for (const t of [ODDITY_TAG, '沙材', '透明', '折射', '金属', '导电']) ok(tags.includes(t), `标签应含「${t}」,实得 ${tags.join('、')}`);
  for (const t of productTags(FEW_SHOTS[0]!.output)) ok(tags.includes(t), `标签应含产物标签「${t}」,实得 ${tags.join('、')}`);
  eq(new Set(tags).size, tags.length, '标签不重复');
  eq(JSON.stringify(tags), JSON.stringify([...tags].sort()), '标签有序(确定性)');
  /* 108 / 112 的价值都是 25:幂平均 25 × (1 + 0.12×(2−1)) = 28。 */
  eq(info!.value, 28, 'value = round(T_eff([25, 25]))');
  eq(info!.value, Math.round(effectiveValue(materialValues([SAND, COPPER_ORE]))), 'value 与既有 T_eff 算法同口径');
  ok(info!.value >= Math.min(...materialValues([SAND, COPPER_ORE])), '价值不低于输入里最小的一件');
});

ta('解析器:认不出就不认(坏 schema / 坏 hash / 输入里有认不出或价值为 0 的材料 / 内容表 id / 库没有列键口)', async () => {
  const good = recipeRow('108_112', NAME_A, 1);
  ok(createOddityResolver(storeOf([good]))(ODD_ID) !== undefined, '前置:对照行应能认出');
  eq(ITEM_BY_ID.get(218)?.value, 0, '前置:218 是价值 0 的开关件');

  const badSchema: Array<[string, AlchemyRecipeRow]> = [
    ['schema 不是合法 JSON', { ...good, llm_schema_json: '{坏' }],
    ['schema 是 JSON null', { ...good, llm_schema_json: 'null' }],
    ['schema 是字符串', { ...good, llm_schema_json: '"x"' }],
    ['schema 缺 visual_style', { ...good, llm_schema_json: JSON.stringify({ item_category: 'WEAPON_STAFF', primary_mechanic: 'SLASH_WAVE', secondary_element: 'NONE' }) }],
    ['visual_style 里没有 base_silhouette', { ...good, llm_schema_json: JSON.stringify({ ...FEW_SHOTS[0]!.output, visual_style: {} }) }],
    ['primary_mechanic 不是文本', { ...good, llm_schema_json: JSON.stringify({ ...FEW_SHOTS[0]!.output, primary_mechanic: 7 }) }],
    ['item_category 不是文本', { ...good, llm_schema_json: JSON.stringify({ ...FEW_SHOTS[0]!.output, item_category: 7 }) }],
    ['secondary_element 不是文本', { ...good, llm_schema_json: JSON.stringify({ ...FEW_SHOTS[0]!.output, secondary_element: 7 }) }],
    ['visual_style 是 null', { ...good, llm_schema_json: JSON.stringify({ ...FEW_SHOTS[0]!.output, visual_style: null }) }],
  ];
  for (const [why, row] of badSchema) {
    eq(createOddityResolver(storeOf([row]))(ODD_ID), undefined, `${why} ⇒ 不认`);
  }

  /* '0108_112' 的前导零写法数值上是合法内容表 id,但 `recipeHash()` 永远不会产出它 ⇒ 必须不认。 */
  const badHash = ['108', '101_102_103_104_105', '108_abc', '108_0', '108_-5', '108_012', '0108_112', '108_99999999', '108_218'];
  for (const h of badHash) {
    const id = forgedItemIdOf(h);
    eq(createOddityResolver(storeOf([recipeRow(h, NAME_A, 1)]))(id), undefined, `hash「${h}」 ⇒ 不认`);
  }

  const resolve = createOddityResolver(storeOf([good]));
  eq(resolve(FORGED_ITEM_ID_BASE + 1), undefined, '库里没有的奇物段 id ⇒ 不认');
  eq(resolve(SAND), undefined, '内容表 id 不归解析器管');

  const noKeys: RecipeStore = { get: () => undefined, put: () => {}, bumpCount: () => {} };
  eq(createOddityResolver(noKeys)(ODD_ID), undefined, '库没有 recipeKeys ⇒ 什么奇物都不认(与不注入等价)');

  const tripwire: RecipeStore = {
    get: () => undefined, put: () => {}, bumpCount: () => {},
    recipeKeys: () => { throw new Error('内容表段的 id 不该去列配方库'); },
  };
  eq(createOddityResolver(tripwire)(SAND), undefined, '内容表段 id 不碰配方库');

  /* 列键与读行之间行被删(并发 / 手工清库):不抛,按「认不出」处理,门禁照旧回「未知物品」。 */
  const vanished: RecipeStore = {
    get: () => undefined, put: () => {}, bumpCount: () => {},
    recipeKeys: () => [{ recipe_hash: '108_112', created_at: 1 }],
  };
  eq(createOddityResolver(vanished)(ODD_ID), undefined, '列键里有、读行时没了 ⇒ 不认且不抛');
});

ta('内容表优先:解析器永远碰不到内容表 id;materialInfoOf / promptMaterialsOf 对内容表物品与修前一致', async () => {
  let calls = 0;
  const greedy: MaterialResolver = () => { calls += 1; return { name: '冒牌', tags: ['冒牌'], value: 999 }; };
  const def = ITEM_BY_ID.get(SAND)!;
  const info = materialInfoOf(SAND, greedy)!;
  eq(info.name, def.name, '名字取内容表');
  eq(JSON.stringify(info.tags), JSON.stringify(def.tags), '标签取内容表');
  eq(info.value, def.value, '价值取内容表');
  eq(calls, 0, '内容表 id 不问解析器');
  const pm = promptMaterialsOf([SAND, COPPER_ORE], greedy);
  eq(JSON.stringify(pm), JSON.stringify(promptMaterialsOf([SAND, COPPER_ORE])), '内容表物品:有无解析器逐位相同');
  eq(pm[0]!.name, def.name, 'prompt 材料名');
  eq(calls, 0, 'promptMaterialsOf 也不问解析器');
  eq(materialNameOf(SAND, greedy), def.name, 'materialNameOf 取内容表');
});

ta('缺省不变:不注入解析器时奇物一律「未知物品」(名 / 标签 / 价值 / 门禁 / 数值算法),内容表输入的门禁输出与是否带解析器无关', async () => {
  eq(materialNameOf(ODD_ID), `未知物品#${ODD_ID}`, 'materialNameOf 缺省');
  eq(materialInfoOf(ODD_ID), undefined, 'materialInfoOf 缺省');
  const pm = promptMaterialsOf([ODD_ID]);
  eq(JSON.stringify(pm), JSON.stringify([{ id: ODD_ID, name: `未知物品#${ODD_ID}`, tags: [], value: 0 }]), 'promptMaterialsOf 缺省');
  let threw = '';
  try { materialValues([ODD_ID]); } catch (e) { threw = (e as Error).message; }
  eq(threw, `未知物品 ID: ${ODD_ID}`, 'materialValues 缺省仍抛原文');

  const g = checkGate({ itemIds: [ODD_ID, SAND] });
  eq(g.pass, false, '缺省门禁');
  eq(g.code, 'UNKNOWN_ITEM', '缺省门禁 code');
  eq(g.message, `投料含未知物品:${ODD_ID}。(未进入亲和度判定)`, '缺省门禁文案逐字不变');

  const emptyStore = new MemoryRecipeStore();
  const variants: Array<[string, MaterialResolver | undefined]> = [
    ['undefined', undefined],
    ['恒不认', () => undefined],
    ['空库的奇物解析器', createOddityResolver(emptyStore)],
    ['贪心(只对内容表外生效)', () => ({ name: '冒牌', tags: ['金属', '导电'], value: 50 })],
  ];
  const inputs = [
    { itemIds: [SAND, COPPER_ORE] },
    { itemIds: [101, 102, 103] },
    { itemIds: [218, SAND] },
    { itemIds: [SAND, SAND] },
    { itemIds: [SAND] },
    { itemIds: [102, 130], offerDew: true, hasDewInBag: true },
    { itemIds: [101, 130], offerDew: true, hasDewInBag: true, dewAlreadyUsed: true },
  ];
  for (const input of inputs) {
    const base = JSON.stringify(checkGate(input));
    for (const [label, r] of variants) {
      eq(JSON.stringify(checkGate({ ...input, materials: r })), base, `内容表输入 ${JSON.stringify(input.itemIds)} 在「${label}」下与缺省逐位相同`);
    }
  }
});

/* ───────────────────────── 门禁 ───────────────────────── */

ta('门禁:认得奇物 ⇒ 放行,材料名 / 共鸣标签 / 亲和度都走解析结果;材料位按 id 升序', async () => {
  const resolve = createOddityResolver(storeOf([recipeRow('108_112', NAME_A, 100)]));
  const g = checkGate({ itemIds: [ODD_ID, SAND], materials: resolve });
  ok(g.pass, `应放行(实测:${g.code} ${g.message})`);
  eq(g.code, 'PASS', 'code');
  eq(g.k, 2, 'k');
  eq(JSON.stringify(g.materialIds), JSON.stringify([SAND, ODD_ID]), '材料位升序');
  eq(g.materialNames[0], SAND_NAME, '内容表物品取原名');
  eq(g.materialNames[1], NAME_A, '奇物取真名');
  ok(g.resonanceTags.includes('沙材'), `108 与 A 共享「沙材」,共鸣应含它,实得 ${g.resonanceTags.join('、')}`);
  ok(g.carrierHits.length > 0 && g.mechanicHits.length > 0, '载体 / 机制两维都命中');
  /* 108 只有 [沙材,透明,折射];「金属」「导电」只可能来自奇物 A 的输入标签 ⇒ 钉住「奇物自己的载体 / 机制也进了命中」。 */
  ok(g.carrierHits.includes('金属'), `载体命中应含奇物带来的「金属」,实得 ${g.carrierHits.join('、')}`);
  ok(g.mechanicHits.includes('导电'), `机制命中应含奇物带来的「导电」,实得 ${g.mechanicHits.join('、')}`);
  ok(g.affinity > 0, `亲和度应 > 0,实得 ${g.affinity}`);
});

ta('门禁:解析出的价值 ≤ 0 ⇒ NON_ALCHEMABLE(与内容表 value=0 的开关件同口径);认不出的 id 仍按未知物品拒', async () => {
  for (const value of [0, -3]) {
    const fake: MaterialResolver = (id) => (id === ODD_ID ? { name: '假奇物', tags: ['金属', '导电'], value } : undefined);
    const g = checkGate({ itemIds: [ODD_ID, SAND], materials: fake });
    eq(g.pass, false, `价值 ${value} 不该放行`);
    eq(g.code, 'NON_ALCHEMABLE', `价值 ${value} 的 code`);
    ok(g.message.includes('假奇物'), `拒因应点名「假奇物」,实得 ${g.message}`);
  }
  const resolve = createOddityResolver(storeOf([recipeRow('108_112', NAME_A, 1)]));
  /* 「认不出」必须是库里确实没有的奇物段 id;151212035 恰好就是 ODD_ID(108_112 派生),不能拿它当对照。 */
  const UNKNOWN_ODD = FORGED_ITEM_ID_BASE + 1;
  ok(UNKNOWN_ODD !== ODD_ID, '前置:对照 id 不是 A');
  const other = checkGate({ itemIds: [ODD_ID, UNKNOWN_ODD, SAND], materials: resolve });
  eq(other.code, 'UNKNOWN_ITEM', '含认不出的 id');
  ok(other.message.includes(String(UNKNOWN_ODD)) && !other.message.includes(String(ODD_ID)), `只点名认不出的那个,实得 ${other.message}`);
  eq(checkGate({ itemIds: [218, SAND], materials: resolve }).code, 'NON_ALCHEMABLE', '内容表里 value=0 的开关件照旧被拦');
});

ta('记忆:一次门禁里同一个奇物 id 只问解析器一次;每次门禁各自记忆(不跨调用);memoResolver 连未命中也记;不给解析器仍是 undefined', async () => {
  const store = new MemoryRecipeStore();
  const base = createOddityResolver(store);
  let calls = 0;
  const counting: MaterialResolver = (id) => { if (id === ODD_ID) calls += 1; return base(id); };
  eq(checkGate({ itemIds: [ODD_ID, SAND], materials: counting }).code, 'UNKNOWN_ITEM', '库里还没有 ⇒ 拒');
  eq(calls, 1, '一次门禁只问一次(未命中也记)');
  store.put(recipeRow('108_112', NAME_A, 1));
  const g = checkGate({ itemIds: [ODD_ID, SAND], materials: counting });
  ok(g.pass, `库里后来有了,同一个解析器第二次门禁应放行(不被上一次的未命中缓存住),实测:${g.code}`);
  eq(calls, 2, '第二次门禁又问一次(记忆不跨调用),且仍只问一次');

  let n = 0;
  const m = memoResolver((id) => { n += 1; return id === 7 ? { name: 'x', tags: [], value: 1 } : undefined; })!;
  m(7); m(7); m(8); m(8);
  eq(n, 2, '命中与未命中各只问一次');
  eq(memoResolver(undefined), undefined, '不给解析器 ⇒ undefined(缺省路径)');
});

/* ───────────────────────── 撞号 ───────────────────────── */

ta('撞号:两个真实配方派生同一个奇物 id ⇒ created_at 更早者拥有它;同刻取 hash 字典序最小;与列键 / 入库顺序无关', async () => {
  const pairs: Array<[string, string]> = [['101_361_730', '104_225_226'], ['603_739', '106_318_354']];
  for (const [h1, h2] of pairs) {
    const id = forgedItemIdOf(h1);
    eq(forgedItemIdOf(h2), id, `前置:「${h1}」与「${h2}」撞同一个奇物 id`);
    for (const order of [[h1, h2], [h2, h1]]) {
      for (const earlier of [h1, h2]) {
        const keys = order.map((h) => ({ recipe_hash: h, created_at: h === earlier ? 100 : 200 }));
        eq(oddityIdIndex(keys).get(id)?.recipe_hash, earlier, `先到者「${earlier}」拥有 id(列键顺序 ${order.join(' ')})`);
      }
      const tie = order.map((h) => ({ recipe_hash: h, created_at: 100 }));
      eq(oddityIdIndex(tie).get(id)?.recipe_hash, [h1, h2].sort()[0], `同刻取字典序最小(列键顺序 ${order.join(' ')})`);
    }
  }
});

ta('撞号:解析结果按先到者;后入库的撞号配方抢不走已存在奇物的名字(内存库与 SQLite 库一致)', async () => {
  const [hOld, hNew] = ['104_225_226', '101_361_730']; /* hNew 字典序更小,但入库更晚 */
  const id = forgedItemIdOf(hOld);
  eq(forgedItemIdOf(hNew), id, '前置:撞号');
  const rows = [recipeRow(hOld, NAME_A, 100), recipeRow(hNew, NAME_B, 200)];
  const conn = openConn(':memory:');
  try {
    const mem = createOddityResolver(storeOf(rows))(id);
    const memRev = createOddityResolver(storeOf([...rows].reverse()))(id);
    const sq = new SqliteRecipeStore(conn);
    for (const r of rows) sq.put(r);
    const sqlite = createOddityResolver(sq)(id);
    for (const [label, info] of [['内存', mem], ['内存(反序入库)', memRev], ['SQLite', sqlite]] as const) {
      eq(info?.name, NAME_A, `${label}:先入库的 ${hOld} 拥有这个 id,名字不被后来者替换`);
    }
    eq(JSON.stringify(sqlite), JSON.stringify(mem), 'SQLite 与内存的解析结果逐位相同');
  } finally {
    conn.close();
  }
});

/* ───────────────────────── 两种 RecipeStore ───────────────────────── */

ta('MemoryRecipeStore.recipeKeys:只含 recipe_hash / created_at、不动 get / put / bump 计数、返回副本', async () => {
  const s = storeOf([recipeRow('108_112', NAME_A, 5)]);
  const before = [s.getCount, s.putCount, s.bumpCountCalls, s.size].join(',');
  const ks = s.recipeKeys();
  eq(ks.length, 1, '条数');
  eq(JSON.stringify(Object.keys(ks[0]!).sort()), JSON.stringify(['created_at', 'recipe_hash']), '只有两列(不带 schema 大字段)');
  ks[0]!.created_at = -1;
  eq(s.recipeKeys()[0]!.created_at, 5, '返回的是副本,改它不影响库');
  eq([s.getCount, s.putCount, s.bumpCountCalls, s.size].join(','), before, '读键不计入任何计数');
});

ta('SqliteRecipeStore.recipeKeys:表缺失回空且不建表;按 created_at、hash 升序;别的错误原样抛;坏行抛带 hash 的错;解析结果与内存库一致', async () => {
  const conn = openConn(':memory:');
  try {
    const store = new SqliteRecipeStore(conn);
    eq(store.recipeKeys().length, 0, '表还没建 ⇒ 空');
    eq(alchemyTables(conn), 0, 'recipeKeys 不建表');
    const rows = [recipeRow('108_112', NAME_A, 300), recipeRow('104_225_226', NAME_B, 100), recipeRow('101_361_730', '第三件', 100)];
    for (const r of rows) store.put(r);
    eq(
      JSON.stringify(store.recipeKeys().map((k) => `${k.recipe_hash}@${k.created_at}`)),
      JSON.stringify(['101_361_730@100', '104_225_226@100', '108_112@300']),
      '升序:先 created_at,再 recipe_hash',
    );
    const mem = storeOf(rows);
    for (const h of ['108_112', '104_225_226', '101_361_730']) {
      const id = forgedItemIdOf(h);
      eq(JSON.stringify(createOddityResolver(store)(id)), JSON.stringify(createOddityResolver(mem)(id)), `「${h}」两种库解析一致`);
    }
  } finally {
    conn.close();
  }

  const stub = (all: RecipeSqlConnection['all']): RecipeSqlConnection => ({
    exec: () => {}, get: () => undefined, run: () => ({ changes: 0, lastInsertRowid: 0 }), all,
  });
  const thrown = (c: RecipeSqlConnection): string => {
    try { new SqliteRecipeStore(c).recipeKeys(); } catch (e) { return (e as Error).message; }
    return '';
  };
  eq(new SqliteRecipeStore(stub(() => { throw new Error('no such table: alchemy_recipe'); })).recipeKeys().length, 0, '本表缺失 ⇒ 空');
  eq(thrown(stub(() => { throw new Error('database is locked'); })), 'database is locked', '锁冲突原样抛');
  eq(thrown(stub(() => { throw new Error('no such table: alchemy_other'); })), 'no such table: alchemy_other', '别的表缺失原样抛');
  const m1 = thrown(stub(() => [{ recipe_hash: '108_112', created_at: 'x' }]));
  ok(m1.includes('108_112') && m1.includes('created_at'), `created_at 类型坏 ⇒ 抛带 hash 与列名的错,实得「${m1}」`);
  const m2 = thrown(stub(() => [{ recipe_hash: '', created_at: 1 }]));
  ok(m2.includes('recipe_hash'), `空 hash ⇒ 抛,实得「${m2}」`);
  const m3 = thrown(stub(() => [{ recipe_hash: 12, created_at: 1 }]));
  ok(m3.includes('recipe_hash'), `hash 不是文本 ⇒ 抛,实得「${m3}」`);
  for (const bad of [Infinity, NaN]) {
    const m4 = thrown(stub(() => [{ recipe_hash: '108_112', created_at: bad }]));
    ok(m4.includes('108_112') && m4.includes('created_at'), `created_at 为 ${String(bad)} ⇒ 抛带 hash 与列名的错,实得「${m4}」`);
  }
});

/* ───────────────────────── 链与服务 ───────────────────────── */

ta('链:奇物的输入里还有奇物时逐层解析,深度到 MAX_ODDITY_CHAIN_DEPTH 为止,更深的认不出', async () => {
  const rows: AlchemyRecipeRow[] = [recipeRow('108_112', NAME_A, 1)];
  const ids: number[] = [ODD_ID];
  for (let i = 1; i <= MAX_ODDITY_CHAIN_DEPTH; i += 1) {
    const hash = `${SAND}_${ids[i - 1]!}`;
    rows.push(recipeRow(hash, `链${i}`, i + 1));
    ids.push(forgedItemIdOf(hash));
  }
  const resolve = createOddityResolver(storeOf(rows));
  for (let i = 0; i < MAX_ODDITY_CHAIN_DEPTH; i += 1) {
    const info = resolve(ids[i]!);
    ok(info !== undefined, `第 ${i} 层应认得`);
    ok(info!.value >= 28, `第 ${i} 层价值应 ≥ 28,实得 ${info!.value}`);
  }
  eq(resolve(ids[MAX_ODDITY_CHAIN_DEPTH]!), undefined, `第 ${MAX_ODDITY_CHAIN_DEPTH} 层超过上限 ⇒ 不认`);
  eq(checkGate({ itemIds: [ids[MAX_ODDITY_CHAIN_DEPTH]!, SAND], materials: resolve }).code, 'UNKNOWN_ITEM', '过深的奇物被门禁按未知物品拒');
});

ta('链:自指配方(奇物 id 恰是自己的输入 id)判为认不出,且只读 1 次库行(环检测在第一次回到自己时就截断,不靠深度上限空转)', async () => {
  /* `108_806229222` 的派生 id 恰好就是 806229222(仓外探针 probe_oddity_fixpoint.mts 暴力搜出的 108 的唯一不动点):
     这是撞号 / 手工改库才可能出现的真环,不是构造出来的假想。 */
  const SELF = 806229222;
  const hash = `${SAND}_${SELF}`;
  eq(forgedItemIdOf(hash), SELF, '前置:配方 108_806229222 派生的奇物 id 就是 806229222(不动点)');
  const mem = storeOf([recipeRow(hash, NAME_A, 1)]);
  let reads = 0;
  const counting: RecipeStore = {
    get: (h) => { reads += 1; return mem.get(h); },
    put: (r) => mem.put(r),
    bumpCount: (h) => mem.bumpCount(h),
    recipeKeys: () => mem.recipeKeys(),
  };
  const resolve = createOddityResolver(counting);
  eq(resolve(SELF), undefined, '自指配方不认');
  eq(reads, 1, '环检测在第一次回到自己时截断:只读 1 次库行(没有环检测会读满链深上限次)');
  eq(checkGate({ itemIds: [SELF, SAND], materials: resolve }).code, 'UNKNOWN_ITEM', '门禁按未知物品拒');
});

ta('服务级:注入后 forge([A,108]) 的数值算法吃到奇物价值([25, 28]);不注入则门禁拒、不调 LLM;materialValues 同', async () => {
  const mk = (withResolver: boolean) => {
    const store = new MemoryRecipeStore();
    const llm = recordingLlm([NAME_A, NAME_B]);
    const svc = createAlchemyService({ store, llm, allowDegrade: true, ...(withResolver ? { materials: createOddityResolver(store) } : {}) });
    return { store, llm, svc };
  };
  const on = mk(true);
  const first = await on.svc.forge({ itemIds: [SAND, COPPER_ORE], playerName: '甲' });
  ok(first.ok, `前置:第一炉应成功(${first.ok ? '' : first.message})`);
  if (!first.ok) return;
  eq(forgedItemIdOf(first.recipeHash), ODD_ID, '前置:A 的 id');
  const second = await on.svc.forge({ itemIds: [ODD_ID, SAND], playerName: '甲' });
  ok(second.ok, `第二炉应成功(${second.ok ? '' : second.message})`);
  if (!second.ok) return;
  eq(second.recipeHash, `${SAND}_${ODD_ID}`, '第二炉的配方键');
  eq(JSON.stringify(second.breakdown.powerMean.values), JSON.stringify([25, 28]), '数值算法的输入价值');
  eq(second.gate.materialNames[1], NAME_A, '门禁里的材料名');
  eq(on.llm.prompts.length, 2, '共 2 次 LLM');
  eq(JSON.stringify(materialValues([ODD_ID], createOddityResolver(on.store))), JSON.stringify([28]), 'materialValues 带解析器');

  const off = mk(false);
  const f1 = await off.svc.forge({ itemIds: [SAND, COPPER_ORE], playerName: '甲' });
  ok(f1.ok, '前置:缺省服务第一炉也成功');
  const f2 = await off.svc.forge({ itemIds: [ODD_ID, SAND], playerName: '甲' });
  eq(f2.ok, false, '缺省服务:奇物当材料被拒');
  eq(f2.ok ? '' : f2.stage, 'GATE', '拒在门禁');
  eq(f2.ok ? '' : f2.gate.code, 'UNKNOWN_ITEM', '门禁 code');
  eq(off.llm.prompts.length, 1, '被拒的不再调 LLM');
  eq(off.svc.preview([ODD_ID, SAND]).code, 'UNKNOWN_ITEM', '缺省服务 preview 也拒');
  eq(on.svc.preview([ODD_ID, SAND]).pass, true, '注入服务 preview 放行');
});

/* ───────────────────────── 世界级 ───────────────────────── */

ta('已知路线:[A,108] 炼成 B 后再投同一组 ⇒ 0 次 LLM、route=known、同一件 B、craftCount 累加;料与产物账平', async () => {
  const fx = makeRoom();
  const llm = recordingLlm([NAME_A, NAME_B]);
  const store = installAlchemy(fx, llm, createOddityResolver);
  const a = await forgeFirstOddity(fx);

  seed(fx, SAND, 1);
  const rb = await forgeVia(fx, [a.id, SAND], 'o-2');
  eq(rb.ok, true, `第二炉应炼成(实测:${JSON.stringify(rb)})`);
  eq(rb.itemName, NAME_B, 'B 的名字');
  const b = rb.itemId as number;
  ok(b >= FORGED_ITEM_ID_BASE && b !== a.id, 'B 是另一个奇物 id');
  eq(fx.rt.authoritativeItemCount(fx.actor, a.id), 0, 'A 被扣');
  eq(fx.rt.authoritativeItemCount(fx.actor, SAND), 0, '108 被扣');
  eq(fx.rt.authoritativeItemCount(fx.actor, b), 1, 'B 进包');
  eq(store.size, 2, '配方库 2 行');

  seed(fx, a.id, 1);
  seed(fx, SAND, 1);
  const calls = llm.prompts.length;
  const r2 = disp(fx, { itemIds: [a.id, SAND], orderId: 'o-3' });
  ok(r2.ok === true, `第三炉应被接受(实测:${r2.kind} ${r2.reason ?? '-'})`);
  const e = effOf(r2);
  eq(e.phase, 'done', 'phase');
  eq(e.route, 'known', 'route');
  eq(e.itemId, b, '同一件 B');
  eq(e.itemName, NAME_B, 'B 的名字');
  eq(e.craftCount, 2, 'craftCount 累加');
  eq(llm.prompts.length, calls, '已知路线 0 次 LLM');
  eq(fx.rt.authoritativeItemCount(fx.actor, b), 2, 'B 现有 2 件');
});

ta('第二次 prompt 里奇物那一行带真名、「奇物」标签与它输入材料的标签', async () => {
  const fx = makeRoom();
  const llm = recordingLlm([NAME_A, NAME_B]);
  installAlchemy(fx, llm, createOddityResolver);
  const a = await forgeFirstOddity(fx);
  seed(fx, SAND, 1);
  await forgeVia(fx, [a.id, SAND], 'o-2');
  const line = llm.prompts[1]!.split('\n').find((l) => l.includes(`#${a.id} `));
  ok(line !== undefined, '第二次 prompt 里应有奇物那一行');
  ok(line!.includes(`#${a.id} ${NAME_A}（词条:`), `行里应是「#id 真名（词条:」,实得 ${line}`);
  for (const t of [ODDITY_TAG, '金属', '导电', '沙材']) ok(line!.includes(t), `词条应含「${t}」,实得 ${line}`);
});

ta('缺料提示:背包里没有奇物 A 时提示说出 A 的真名;缺省世界仍写「未知物品(#id)」;内容表物品写原名', async () => {
  for (const injected of [true, false]) {
    const fx = makeRoom();
    const llm = recordingLlm([NAME_A, NAME_B]);
    installAlchemy(fx, llm, injected ? createOddityResolver : undefined);
    const a = await forgeFirstOddity(fx);
    fx.rt.applyInventory(fx.actor, { ops: [{ itemId: a.id, delta: -1 }] });
    eq(fx.rt.authoritativeItemCount(fx.actor, a.id), 0, '前置:A 已不在包里');
    eq(fx.rt.authoritativeItemCount(fx.actor, SAND), 0, '前置:108 也没有(第一炉已扣)');
    const r = disp(fx, { itemIds: [SAND, a.id], orderId: 'o-short' });
    const label = injected ? '注入' : '缺省';
    eq(r.ok, false, `${label}:缺料应被拒`);
    eq(r.kind, 'INVALID', `${label}:拒绝类别`);
    const reason = String(r.reason);
    ok(reason.includes('材料不足'), `${label}:应是「材料不足」,实得 ${reason}`);
    ok(reason.includes(`${SAND_NAME}(#${SAND})缺 1 件`), `${label}:内容表物品写原名,实得 ${reason}`);
    ok(reason.includes(`${injected ? NAME_A : '未知物品'}(#${a.id})缺 1 件`), `${label}:奇物应写「${injected ? NAME_A : '未知物品'}」,实得 ${reason}`);
    eq(llm.prompts.length, 1, `${label}:缺料不调 LLM`);
  }
});

ta('promptMaterialsOf 带解析器:奇物的名字 / 标签 / 价值取解析结果,内容表物品仍取内容表;缺省仍是「未知物品#id」/ 空 / 0', async () => {
  const resolve = createOddityResolver(storeOf([recipeRow('108_112', NAME_A, 100)]));
  const pm = promptMaterialsOf([SAND, ODD_ID], resolve);
  eq(pm[0]!.name, SAND_NAME, '内容表物品名');
  const odd = pm[1]!;
  eq(odd.id, ODD_ID, '奇物 id');
  eq(odd.name, NAME_A, '奇物名');
  eq(odd.value, 28, '奇物价值');
  ok(odd.tags.includes(ODDITY_TAG) && odd.tags.includes('导电'), `奇物标签应含「${ODDITY_TAG}」与「导电」,实得 ${odd.tags.join('、')}`);
  const unresolved = promptMaterialsOf([FORGED_ITEM_ID_BASE + 1], resolve)[0]!;
  eq(unresolved.name, `未知物品#${FORGED_ITEM_ID_BASE + 1}`, '解析器也不认 ⇒ 回落老口径的名字');
  eq(unresolved.tags.length, 0, '解析器也不认 ⇒ 空标签');
  eq(unresolved.value, 0, '解析器也不认 ⇒ 价值 0');
});

/* ───────────────────────── 标签读口 / 化学反应 / 记忆 ───────────────────────── */

ta('标签读口:carrierTagsOf / mechanicTagsOf / resonanceTagsOf / collectTags 带解析器时认得奇物的标签,缺省时奇物一律无标签,内容表 id 不受解析器影响', async () => {
  const resolve = createOddityResolver(storeOf([recipeRow('108_112', NAME_A, 100)]));
  const carriers = carrierTagsOf(ODD_ID, resolve);
  for (const t of ['沙材', '金属']) ok(carriers.includes(t), `载体应含「${t}」,实得 ${carriers.join('、')}`);
  const mechanics = mechanicTagsOf(ODD_ID, resolve);
  for (const t of ['透明', '折射', '导电']) ok(mechanics.includes(t), `机制应含「${t}」,实得 ${mechanics.join('、')}`);
  eq(carrierTagsOf(ODD_ID).length, 0, '缺省:奇物没有载体标签');
  eq(mechanicTagsOf(ODD_ID).length, 0, '缺省:奇物没有机制标签');

  const shared = resonanceTagsOf([SAND, ODD_ID], resolve);
  for (const t of ['沙材', '透明', '折射']) ok(shared.includes(t), `共鸣应含「${t}」,实得 ${shared.join('、')}`);
  eq(resonanceTagsOf([SAND, ODD_ID]).length, 0, '缺省:奇物没有标签 ⇒ 无共鸣');

  const all = collectTags([SAND, ODD_ID], resolve);
  ok(all.includes(ODDITY_TAG) && all.includes('导电'), `collectTags 应含「${ODDITY_TAG}」与「导电」,实得 ${all.join('、')}`);
  eq(JSON.stringify(collectTags([SAND, ODD_ID])), JSON.stringify(collectTags([SAND])), '缺省:奇物对 collectTags 毫无贡献');

  eq(JSON.stringify(collectTags([SAND, COPPER_ORE], resolve)), JSON.stringify(collectTags([SAND, COPPER_ORE])), '内容表 id:collectTags 有无解析器相同');
  eq(JSON.stringify(carrierTagsOf(SAND, resolve)), JSON.stringify(carrierTagsOf(SAND)), '内容表 id:载体有无解析器相同');
  eq(JSON.stringify(mechanicTagsOf(SAND, resolve)), JSON.stringify(mechanicTagsOf(SAND)), '内容表 id:机制有无解析器相同');
  eq(JSON.stringify(resonanceTagsOf([SAND, COPPER_ORE], resolve)), JSON.stringify(resonanceTagsOf([SAND, COPPER_ORE])), '内容表 id:共鸣有无解析器相同');
});

ta('化学反应与记忆:奇物的输入标签进了反应判定(导电 + 高弹 ⇒ 雷纹弹簧),奇物价值进了数值算法,一次 forge 只问一次解析器', async () => {
  const SPRINGY = 124; /* 弹簧跳跳菇 [菌类,高弹,击退] v=32:自带载体,不带导电 */
  const store = new MemoryRecipeStore();
  const llm = recordingLlm([NAME_A, NAME_B]);
  const base = createOddityResolver(store);
  let asked = 0;
  const counting: MaterialResolver = (id) => { if (id === ODD_ID) asked += 1; return base(id); };
  const svc = createAlchemyService({ store, llm, allowDegrade: true, materials: counting });

  const first = await svc.forge({ itemIds: [SAND, COPPER_ORE], playerName: '甲' });
  ok(first.ok, `前置:第一炉应成功(${first.ok ? '' : first.message})`);
  eq(asked, 0, '第一炉的材料全是内容表物品,不该问解析器');

  /* rng 恒 0 ⇒ 第一条两标签齐备的反应规则必中;只有「导电」来自奇物的输入标签,「高弹」来自 124。 */
  const second = await svc.forge({ itemIds: [ODD_ID, SPRINGY], playerName: '甲', rng: () => 0 });
  ok(second.ok, `第二炉应成功(${second.ok ? '' : second.message})`);
  if (!second.ok) return;
  eq(second.reaction?.id, 'SPRING_COIL', '奇物带来的「导电」应与 124 的「高弹」凑成雷纹弹簧');
  eq(JSON.stringify(second.breakdown.powerMean.values), JSON.stringify([32, 28]), '数值算法输入价值(升序材料位:124 → 奇物)');
  eq(asked, 1, '一次 forge 里同一个奇物 id 只问解析器一次(门禁 / 提示词 / 标签 / 数值共用一份记忆)');
});

ta('缺料提示:内容表优先于端口的取名读口(端口给内容表物品报别的名字也不改原名),奇物才取端口给的名', async () => {
  const fx = makeRoom();
  installAlchemy(fx, recordingLlm([NAME_A, NAME_B]), createOddityResolver);
  const a = await forgeFirstOddity(fx);
  fx.rt.applyInventory(fx.actor, { ops: [{ itemId: a.id, delta: -1 }] });
  eq(fx.rt.authoritativeItemCount(fx.actor, SAND), 0, '前置:108 已被第一炉扣光');
  /* 世界的端口是现取的:换成一个对任何 id 都报「冒牌名」的读口,内容表物品的名字仍应取内容表。 */
  const sim = fx.sim as unknown as { alchemyForgePort: () => Record<string, unknown> };
  const real = sim.alchemyForgePort();
  sim.alchemyForgePort = () => ({ ...real, itemNameOf: () => '冒牌名' });
  const r = disp(fx, { itemIds: [SAND, a.id], orderId: 'o-prio' });
  eq(r.ok, false, '缺料应被拒');
  const reason = String(r.reason);
  ok(reason.includes(`${SAND_NAME}(#${SAND})缺 1 件`), `内容表物品应写原名而不是「冒牌名」,实得 ${reason}`);
  ok(reason.includes(`冒牌名(#${a.id})缺 1 件`), `奇物应取端口读口给的名,实得 ${reason}`);
});

/* ───────────────────────── 读口:服务 / 路由 ───────────────────────── */

ta('服务读口 materialInfo:内容表优先、其次注入的解析器、都不认回 undefined;缺省(不注入)时奇物不认、内容表物品照常', async () => {
  const store = storeOf([recipeRow('108_112', NAME_A, 100)]);
  const on = createAlchemyService({ store, llm: recordingLlm([NAME_A]), materials: createOddityResolver(store) });
  eq(on.materialInfo?.(ODD_ID)?.name, NAME_A, '注入:奇物取真名');
  eq(on.materialInfo?.(SAND)?.name, SAND_NAME, '注入:内容表物品取原名');
  eq(on.materialInfo?.(FORGED_ITEM_ID_BASE + 1), undefined, '注入:库里没有的 id ⇒ undefined');
  const off = createAlchemyService({ store, llm: recordingLlm([NAME_A]) });
  eq(off.materialInfo?.(ODD_ID), undefined, '缺省:奇物不认');
  eq(off.materialInfo?.(SAND)?.name, SAND_NAME, '缺省:内容表物品照常');
});

ta('路由读口 itemNameOf:服务有读口 ⇒ 说出奇物真名;内容表物品给原名;认不出 / 服务没有读口(手搓桩)⇒ undefined', async () => {
  const store = storeOf([recipeRow('108_112', NAME_A, 100)]);
  const svc = createAlchemyService({ store, llm: recordingLlm([NAME_A]), materials: createOddityResolver(store) });
  const routeOf = (service: Parameters<typeof createForgeRoute>[0]['service'] extends () => infer S ? S : never) =>
    createForgeRoute({ service: () => service, store: () => store, book: createForgeJobBook(), nowMs: () => 0 });
  const real = routeOf(svc);
  eq(real.itemNameOf?.(ODD_ID), NAME_A, '奇物真名');
  eq(real.itemNameOf?.(SAND), SAND_NAME, '内容表物品原名');
  eq(real.itemNameOf?.(FORGED_ITEM_ID_BASE + 1), undefined, '认不出 ⇒ undefined');
  const bare = routeOf({ forge: svc.forge, preview: svc.preview });
  eq(bare.itemNameOf?.(ODD_ID), undefined, '服务没有 materialInfo ⇒ undefined(不抛)');
});

/* ───────────────────────── 装配 ───────────────────────── */

ta('装配:assembleAlchemy 给出的服务认得自己配方库里的奇物(内存库与 SQLite 库两种),装配与 preview 都不建表', async () => {
  const conn = openConn(':memory:');
  try {
    const cases = [
      ['内存', assembleAlchemy({ conn: null, env: {} })],
      ['SQLite', assembleAlchemy({ conn, env: {} })],
    ] as const;
    for (const [label, asm] of cases) {
      eq(asm.service.preview([ODD_ID, SAND]).code, 'UNKNOWN_ITEM', `${label}:库里还没有这件奇物 ⇒ 未知物品`);
      if (label === 'SQLite') eq(alchemyTables(conn), 0, 'SQLite:装配与 preview 不建表');
      asm.recipes.put(recipeRow('108_112', NAME_A, 100));
      const g = asm.service.preview([ODD_ID, SAND]);
      ok(g.pass, `${label}:库里有了就应放行(实测:${g.code} ${g.message})`);
      ok(g.materialNames.includes(NAME_A), `${label}:材料名应是奇物真名,实得 ${g.materialNames.join('、')}`);
    }
  } finally {
    conn.close();
  }
});

ta('生产装配的世界(不手工换服务):炼出奇物 A 之后 [A,108] 能再炼,A 与 108 被扣、产物入包', () => withFakeGateway(async () => {
  const fx = makeRoom();
  const a = await forgeFirstOddity(fx);
  seed(fx, SAND, 1);
  const rb = await forgeVia(fx, [a.id, SAND], 'o-2');
  eq(rb.ok, true, `第二炉应炼成(实测:${JSON.stringify(rb)})`);
  const b = rb.itemId as number;
  ok(b >= FORGED_ITEM_ID_BASE && b !== a.id, 'B 是另一个奇物 id');
  eq(fx.rt.authoritativeItemCount(fx.actor, a.id), 0, 'A 被扣');
  eq(fx.rt.authoritativeItemCount(fx.actor, SAND), 0, '108 被扣');
  eq(fx.rt.authoritativeItemCount(fx.actor, b), 1, 'B 进包');
}));

runAsyncQueue().then(() => {
  console.log(`\n[WS-FND-253] ${passed}/${total} 通过`);
  process.exit(passed === total ? 0 : 1);
});

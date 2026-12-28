/**
 * WS-FND-262 · 背包下行补发奇物名字(V2「AI 万物炼金」支柱;WS-FND-260 留下的服务端那一半)。
 *
 * 背景(WS-FND-260 的取证):背包下行 `{t:'inventory', items, capacity}` 只有 id → 件数,奇物的名字只在炼金回执里;
 * 而 `DROP_ITEM` / `PICKUP_ITEM` 只验背包账面、不验内容表 ⇒ 奇物能经「丢 / 拾」流进别人的背包,
 * 那个人永远收不到炼金回执,名字只能显示「未命名奇物」。客户端兜底(名字表 + localStorage)只补得了「自己炼的、刷新后」那一半。
 *
 * 本文件守的是「玩家屏幕上多了什么」的工程前提(没有真浏览器读数,见汇报):
 *   a 真房间:背包里有已入库配方的奇物 ⇒ 帧带 `names`(键 = 奇物 id、值 = 入库名);只有内容表物品 ⇒ 不带 `names` 键;
 *     配方没入库 ⇒ 该 id 不出现(不写空串 / undefined);没接炼金端口 ⇒ 不带、不抛;边界 `≥ FORGED_ITEM_ID_BASE` 才取名
 *   b 别人丢给你的奇物:A 真的炼出奇物(真炉子 + 脚本化 LLM)→ DROP → B 真的 PICKUP ⇒ B 的背包帧带那件奇物的名字
 *   c 真 WS(`startWsServer` 端口 0)+ 真 `createSession`:`names` 原样到达 `InventoryFrame`;没有奇物时键不出现;
 *     奇物先进包、配方后入库 ⇒ 下一帧就认得(陈旧不错配)
 *   d 客户端:`main.ts` 的 `onInventory` 函数体原样取出来执行(带 names ⇒ 面板 learnNames 恰好一次;不带 ⇒ 不调用);
 *     面板没挂载(桌面端不挂炼金面板)时 learnNames 不抛;`oddityStore` 递给面板,单机(url 为 null)不存
 *   e 源码接线:room.ts 没有对 `alchemy/**` 的 import(net → alchemy 边不得新增),inventoryOf 经可选 itemNameOf 取名,
 *     阈值字面量与 `FORGED_ITEM_ID_BASE` 同值;ws_server 带 names;session 的 InventoryFrame 有 names
 *   f 性能:`pushInventory` 按约 5Hz 对每条连接调一次 `inventoryOf`,而奇物解析器每次调用都重建 `oddityIdIndex(recipeKeys())`
 *     ⇒ 背包里每件奇物各重建一次索引会让一次读 ≈ O(配方数 × 奇物数)。判据:背包 20 件奇物、配方库 1 万行,
 *     **背包没变时连续读**的耗时中位数有上限。
 *     (WS-FND-275 起已改为整批一次,此处是改前记录:上面「每件奇物各重建一次索引」描述的是改前的取证现象,不是现状。)
 *
 * 面板「重画」本身(learnNames → render)由 WS-FND-260 的假 DOM 判据守,这里不重复造一份假 DOM。
 * 不联网;端口一律 0。
 *
 * 运行:`node tests/WS-FND-262-oddity-names-downlink.test.ts`
 */
import { readFileSync } from 'node:fs';
import { eq, mulberry32, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction, RoomRuntime } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { createAlchemyService } from '../server/src/alchemy/index.ts';
import { MemoryRecipeStore, buildRecipeRow } from '../server/src/alchemy/cache.ts';
import { FORGED_ITEM_ID_BASE, forgedItemIdOf } from '../server/src/alchemy/forge_jobs.ts';
import { createOddityResolver } from '../server/src/alchemy/oddity.ts';
import { materialInfoOf } from '../server/src/alchemy/materials.ts';
import { FEW_SHOTS } from '../server/src/alchemy/prompt.ts';
import { ITEM_LIST } from '../shared/constants/items.ts';
import { createSession, type InventoryFrame } from '../client/src/net/session.ts';
import { createAlchemyPanel } from '../client/src/ui/alchemy_panel.ts';
import { parseOwnInventory } from '../client/src/ui/inventory.ts';

/* ═════════════ 夹具 ═════════════ */

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs = 3000): Promise<boolean> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 >= budgetMs) return false;
    await sleep(5);
  }
  return true;
}
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}
/** 让后台 promise 链跑完(炼金在后台异步入库)。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((r) => setImmediate(r));
}

type Rt = ReturnType<typeof assemble>['runtime'];
type Inv = { items: Record<number, number>; capacity: number; names?: Record<number, string> };
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
function invOf(rt: Rt, userId: string): Inv {
  const v = rt.inventoryOf(userId);
  if (v === null) throw new Error(`${userId} 不在成员表里`);
  return v as Inv;
}

/** 可炼金的内容表材料(价值 > 0):配方哈希里只能放这些,否则解析器不认这一行。 */
const GOOD_MATERIALS: number[] = ITEM_LIST.map((i) => i.id).filter((id) => (materialInfoOf(id)?.value ?? 0) > 0).sort((a, b) => a - b);
/** 前 `count` 个两件配方的哈希(a<b,互不相同)。 */
function pairHashes(count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < GOOD_MATERIALS.length && out.length < count; i += 1) {
    for (let j = i + 1; j < GOOD_MATERIALS.length && out.length < count; j += 1) out.push(`${GOOD_MATERIALS[i]}_${GOOD_MATERIALS[j]}`);
  }
  return out;
}
const H = pairHashes(4);
const ODD = H.map((h) => forgedItemIdOf(h));
const NAMES = ['星尘罐', '月光糖浆', '余烬流光杖', '雾灯花'];
const WOOD = 101;
const IRON = 102;

/** 造一行配方:schema 取 `FEW_SHOTS[0].output`(合法形状),只换名字。 */
function recipeRow(hash: string, name: string, createdAt: number) {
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

/** 脚本化 LLM(不联网):合法 JSON,只换名字。 */
const scriptedLlm = (name: string) => ({
  generateJson: async (_prompt: string, _schema: unknown): Promise<unknown> => ({ ...FEW_SHOTS[0]!.output, item_name: name }),
});

/** 把炼金服务与它的配方库装进世界(与 WS-FND-253 同法:换世界既有的两个成员)。 */
function installAlchemy(a: ReturnType<typeof assemble>, store: MemoryRecipeStore, llm = scriptedLlm('未用到')): void {
  const service = createAlchemyService({ store, llm, allowDegrade: true, materials: createOddityResolver(store) });
  const sim = a.host as unknown as { alchemy: unknown; alchemyStore: unknown };
  sim.alchemy = service;
  sim.alchemyStore = store;
}

function clearBag(rt: Rt, userId: string): void {
  for (const id of rt.authoritativeItemIds(userId)) {
    rt.applyInventory(userId, { ops: [{ itemId: id, delta: -rt.authoritativeItemCount(userId, id) }] });
  }
}

let seedSeq = 0;
/** 塞东西进背包 —— 走生产同一条路:先 `grantItemSource` 再 `applyInventory`。 */
function seed(rt: Rt, userId: string, itemId: number, n = 1): void {
  const src = `seed262:${userId}:${itemId}:${seedSeq += 1}`;
  rt.grantItemSource(userId, src);
  const r = rt.applyInventory(userId, { ops: [{ itemId, delta: n, source: src }] });
  ok(r.allowed, `前置:应能塞进 ${n} 件 ${itemId}(${r.rejectCode ?? '-'})`);
}

/** 空背包的真房间 + 已装好的炼金(配方库空)。 */
function makeRoom(users: readonly string[]) {
  const a = assemble({ roomId: 'r_oddnames', ownerId: 'p1', clock: { nowMs: () => 0 }, sizeCells: 24, mobs: false, rng: mulberry32(11) });
  for (const u of users) a.runtime.join({ userId: u });
  for (const u of users) clearBag(a.runtime, u);
  const store = new MemoryRecipeStore();
  installAlchemy(a, store);
  return { a, rt: a.runtime, store };
}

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

/* ═════════════ a 真房间:inventoryOf 的补发规则 ═════════════ */

await atest('FND262-1 真房间:背包有已入库的奇物 ⇒ 帧带 names(键 = 奇物 id、值 = 入库名);同包的内容表物品不进 names', async () => {
  const { rt, store } = makeRoom(['p1']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', WOOD, 3);
  seed(rt, 'p1', ODD[0]!, 1);
  const inv = invOf(rt, 'p1');
  eq(inv.items, { [WOOD]: 3, [ODD[0]!]: 1 }, '前置:背包 = 3 个木板 + 1 件奇物');
  eq(inv.names, { [ODD[0]!]: NAMES[0]! }, '★ names 只含奇物,值 = 入库名');
});

await atest('FND262-2 真房间:背包里只有内容表物品 ⇒ 帧不带 names 键(不是空对象、不是 undefined 值)', async () => {
  const { rt, store } = makeRoom(['p1']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', WOOD, 3);
  seed(rt, 'p1', IRON, 2);
  const inv = invOf(rt, 'p1');
  eq(Object.keys(inv).sort(), ['capacity', 'items'], '★ 帧只有 items / capacity 两个键(配方库里有奇物配方也不补发:包里没有)');
});

await atest('FND262-3 真房间:配方没入库(查不到名)⇒ 该 id 不出现在 names 里,既不是空串也不是 undefined;全查不到 ⇒ 整个键不出现', async () => {
  const { rt, store } = makeRoom(['p1']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', ODD[0]!, 1);
  seed(rt, 'p1', ODD[1]!, 1);
  const mixed = invOf(rt, 'p1');
  eq(mixed.names, { [ODD[0]!]: NAMES[0]! }, '★ 一件有名一件没有:只给有名的');
  ok(!has(mixed.names!, String(ODD[1]!)), '没入库的那件不留键(哪怕值是空串 / undefined)');
  ok(Object.values(mixed.names!).every((v) => typeof v === 'string' && v !== ''), 'names 的值全是非空串');
  rt.applyInventory('p1', { ops: [{ itemId: ODD[0]!, delta: -1 }] });
  const onlyUnknown = invOf(rt, 'p1');
  eq(Object.keys(onlyUnknown.items).map(Number), [ODD[1]!], '前置:包里只剩那件没入库的奇物');
  eq(Object.keys(onlyUnknown).sort(), ['capacity', 'items'], '★ 全查不到 ⇒ names 键整个不出现');
});

await atest('FND262-4 真房间:边界 —— 只有 id ≥ FORGED_ITEM_ID_BASE 的才去取名;内容表段(< 基数)的物品连问都不问', async () => {
  const { rt } = makeRoom(['p1']);
  const asked: number[] = [];
  withPort(rt, () => ({ itemNameOf: (id: number) => { asked.push(id); return `名${id}`; } }));
  const below = FORGED_ITEM_ID_BASE - 1;
  const at = FORGED_ITEM_ID_BASE;
  const above = FORGED_ITEM_ID_BASE + 1;
  for (const id of [WOOD, below, at, above]) seed(rt, 'p1', id, 1);
  const inv = invOf(rt, 'p1');
  eq(Object.keys(inv.items).map(Number).sort((x, y) => x - y), [WOOD, below, at, above], '前置:四种物品都在包里');
  eq(inv.names, { [at]: `名${at}`, [above]: `名${above}` }, '★ 恰好等于基数的算奇物(≥),基数 - 1 与内容表物品不算');
  ok(asked.every((id) => id >= FORGED_ITEM_ID_BASE), `取名端口只被问过奇物段的 id,实问 ${JSON.stringify(asked)}`);
});

await atest('FND262-5 真房间:没接炼金端口 / 端口没有 itemNameOf ⇒ 不带 names、不抛,背包本身照给', async () => {
  const { rt } = makeRoom(['p1']);
  seed(rt, 'p1', WOOD, 2);
  seed(rt, 'p1', ODD[0]!, 1);
  withPort(rt, undefined);
  const noPort = invOf(rt, 'p1');
  eq(Object.keys(noPort).sort(), ['capacity', 'items'], '宿主没有 alchemyForgePort ⇒ 不带 names');
  eq(noPort.items, { [WOOD]: 2, [ODD[0]!]: 1 }, '背包照给');
  withPort(rt, () => ({}));
  const noNamer = invOf(rt, 'p1');
  eq(Object.keys(noNamer).sort(), ['capacity', 'items'], '端口没有 itemNameOf ⇒ 不带 names');
  withPort(rt, () => ({ itemNameOf: () => undefined }));
  eq(Object.keys(invOf(rt, 'p1')).sort(), ['capacity', 'items'], '端口什么都认不出 ⇒ 不带 names');
  eq(rt.inventoryOf('stranger'), null, '不在成员表里 ⇒ 仍是 null(不给外人看别人的包)');
});

await atest('FND262-6 真房间:新奇物入库后下一次读就认得(陈旧不错配):先进包后入库;后一件入库不影响前一件', async () => {
  const { rt, store } = makeRoom(['p1']);
  seed(rt, 'p1', ODD[0]!, 1);
  eq(Object.keys(invOf(rt, 'p1')).sort(), ['capacity', 'items'], '前置:配方还没入库 ⇒ 不带 names');
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '★ 入库后下一次读就带上(背包一件没动)');
  seed(rt, 'p1', ODD[1]!, 1);
  store.put(recipeRow(H[1]!, NAMES[1]!, 2));
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '★ 第二件入库后两件都认得,不错配');
});

/* ═════════════ b 别人丢给你的奇物:A 真炼 → DROP → B 真拾 ═════════════ */

const WALL = 351;          /* 暖松原木圆墙 */
const DOOR = 363;          /* 温馨圆拱小木门 */
const CORE_FURNACE = 536;  /* 【AI核心】万物奇想炼金炉 */
const CORE_SHELF = 537;    /* 全服奇物发现博物架 */
const SAND = 108;          /* 琉璃石英砂 */
const COPPER_ORE = 112;    /* 黄铜矿石 */
type Eff = Record<string, unknown>;
const effOf = (r: { effect?: unknown }): Eff => (r.effect ?? {}) as Eff;
/** 炼金炉动作:载荷按宽类型传(与 WS-FND-253 的 `disp` 同法;`ActionPayload` 的窄类型里没有 `itemIds` / `collect`)。 */
const furnace = (rt: Rt, userId: string, payload: Record<string, unknown>) => rt.dispatchAction(userId, RoomAction.USE_ALCHEMY_FURNACE, payload);

/** 封闭小屋(照 WS-FND-253 搬)+ 两个玩家:p1 在屋中央,p2 站在他南边一格。 */
function makeLab() {
  const a = assemble({ roomId: 'r_oddnames_lab', ownerId: 'p1', clock: { nowMs: () => 0 }, sizeCells: 24, mobs: false, rng: mulberry32(11) });
  a.runtime.join({ userId: 'p1' });
  a.runtime.join({ userId: 'p2' });
  for (const u of ['p1', 'p2']) clearBag(a.runtime, u);
  const sim = a.host as unknown as WorldSim;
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
  sim.addPlayer('p1', at.x, at.y);
  sim.addPlayer('p2', at.x, at.y + 1);
  /* 站位判定与房间识别挂在慢帧(2Hz)⇒ 推满两轮。 */
  for (let i = 0; i < 25; i += 1) sim.tick();
  const store = new MemoryRecipeStore();
  installAlchemy(a, store, scriptedLlm(NAMES[2]!));
  return { a, rt: a.runtime, sim, store };
}

await atest('FND262-7 别人丢给你的奇物:A 真炼 → A 丢 → B 拾,B 的背包帧带那件奇物的真名(这是客户端兜底补不到的那一半)', async () => {
  const { rt, store } = makeLab();
  seed(rt, 'p1', SAND, 1);
  seed(rt, 'p1', COPPER_ORE, 1);
  const r1 = furnace(rt, 'p1', { itemIds: [SAND, COPPER_ORE], orderId: 'o-1' });
  ok(r1.ok === true, `前置:A 投炉应被接受(实测:${r1.kind} ${r1.reason ?? '-'})`);
  await flush();
  const c1 = furnace(rt, 'p1', { collect: true });
  ok(c1.ok === true, `前置:A 取回应成功(实测:${c1.kind} ${c1.reason ?? '-'})`);
  const res = (effOf(c1).results ?? []) as Eff[];
  ok(res.length === 1 && res[0]!.ok === true, `前置:A 应炼成 1 件(实测:${JSON.stringify(res)})`);
  const id = res[0]!.itemId as number;
  const name = res[0]!.itemName as string;
  ok(id >= FORGED_ITEM_ID_BASE, `前置:产物应是奇物 id,实得 ${id}`);
  eq(name, NAMES[2]!, '前置:入库名 = 脚本化 LLM 给的名字(否则校验没过、走了降级)');
  eq(store.size, 1, '前置:配方库 1 行');

  eq(invOf(rt, 'p1').names, { [id]: name }, 'A 刷新页面后(只剩背包帧)也认得自己炼的奇物');
  const before = invOf(rt, 'p2');
  eq(Object.keys(before).sort(), ['capacity', 'items'], '★ 补发只给持有者:B 的包里还没有这件 ⇒ B 的帧不带 names');

  const d = rt.dispatchAction('p1', RoomAction.DROP_ITEM, { itemId: id, count: 1 });
  ok(d.ok === true, `前置:A 丢奇物应成功(实测:${d.kind} ${d.reason ?? '-'})`);
  eq(Object.keys(invOf(rt, 'p1')).sort(), ['capacity', 'items'], 'A 丢掉之后包里没有奇物 ⇒ A 的帧不再带 names');
  const p = rt.dispatchAction('p2', RoomAction.PICKUP_ITEM, { itemId: id });
  ok(p.ok === true, `前置:B 拾取应成功(实测:${p.kind} ${p.reason ?? '-'})`);

  const after = invOf(rt, 'p2');
  eq(after.items, { [id]: 1 }, 'B 的包里有了那件奇物');
  eq(after.names, { [id]: name }, '★ B 从没收到过炼金回执,但下一帧背包就带着那件奇物的真名');
});

/* ═════════════ c 真 WS + 真 createSession ═════════════ */

function openSession(port: number, userId: string) {
  const frames: InventoryFrame[] = [];
  const session = createSession({
    url: `ws://127.0.0.1:${port}/ws?userId=${userId}`,
    events: { onFrame: () => undefined, onInventory: (inv) => { frames.push(inv); } },
  });
  return { frames, session };
}

await atest('FND262-8 真 WS:names 原样到达 InventoryFrame;没有奇物时键不出现;配方后入库 ⇒ 下一帧就认得;别人的帧不受影响', async () => {
  const { rt, store } = makeRoom(['p1']);
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const c1 = openSession(srv.port, 'c1');
  const c2 = openSession(srv.port, 'c2');
  try {
    ok(await until(() => c1.frames.length >= 1 && c2.frames.length >= 1), '进场后两人都该收到背包帧');
    ok(!has(c1.frames[0]!, 'names'), '★ 起始包里没有奇物 ⇒ 到达的帧没有 names 键');

    seed(rt, 'c1', ODD[0]!, 1);
    store.put(recipeRow(H[0]!, NAMES[0]!, 1));
    ok(await until(() => c1.frames.length >= 2), '背包变了 ⇒ 再收到一帧');
    const f1 = c1.frames[1]!;
    eq(f1.names, { [ODD[0]!]: NAMES[0]! }, '★ names 原样到达:键 = 奇物 id(十进制串),值 = 入库名');
    eq(Object.keys(f1).sort(), ['capacity', 'items', 'names', 't'], '帧的键集合 = 修前三个 + names');

    seed(rt, 'c1', ODD[1]!, 1);
    ok(await until(() => c1.frames.length >= 3), '又进一件(配方还没入库)⇒ 再收到一帧');
    eq(c1.frames[2]!.names, { [ODD[0]!]: NAMES[0]! }, '没入库的那件不在 names 里(不是空串)');
    store.put(recipeRow(H[1]!, NAMES[1]!, 2));
    ok(await until(() => c1.frames.length >= 4), '★ 背包一件没动、配方入库 ⇒ 帧的内容变了,必须再发一帧(去重指纹把 names 算进去了)');
    eq(c1.frames[3]!.names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '★ 入库后下一帧两件都认得');

    await sleep(500);
    ok(c2.frames.every((f) => !has(f, 'names')), '★ 补发只给持有者:同一时刻在线的 c2 包里没有奇物,他的帧始终没有 names 键');
  } finally {
    c1.session.close();
    c2.session.close();
    await srv.close();
  }
});

/* ═════════════ d 客户端 ═════════════ */

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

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

const MAIN_CODE = strip(src('../client/src/main.ts'));
const onInventoryBody = (): string => blockAfter(MAIN_CODE, 'onInventory: (inv) => {', 'onInventory: (inv) => {');

interface OnInvOut { bag: { id: number; count: number }[]; bagCapacity: number; bagFromServer: boolean }
/** 把 main.ts 里 onInventory 的真实函数体原样执行:它用到的外层变量在这里声明,面板换成调用方给的对象。 */
function runOnInventory(body: string, inv: unknown, panel: unknown): OnInvOut {
  const f = new Function(
    'inv', 'alchemyPanel', 'parseOwnInventory',
    `let bag = [], bagCapacity = 0, bagFromServer = false, haveDetail = {}, lastItemId = 0, desktopCraftWelcome = null, rawOwnActionBag = null;\n${body}\nreturn { bag, bagCapacity, bagFromServer };`,
  );
  return (f as (i: unknown, p: unknown, q: unknown) => OnInvOut)(inv, panel, parseOwnInventory);
}
const invFrame = (names?: Record<string, string>) => ({
  t: 'inventory', items: { [WOOD]: 3, [ODD[0]!]: 1 }, capacity: 160, ...(names === undefined ? {} : { names }),
});
const PANEL_PORTS = { bag: () => [], nameOf: () => undefined, brew: () => true, collect: () => true, say: () => undefined };

test('FND262-9 客户端:带 names 的背包帧 ⇒ onInventory 让面板 learnNames 恰好一次、收到服务端给的那张表;背包解析不受影响', () => {
  const calls: unknown[] = [];
  const out = runOnInventory(onInventoryBody(), invFrame({ [String(ODD[0]!)]: NAMES[0]! }), { learnNames: (t: unknown) => { calls.push(t); } });
  eq(calls, [{ [String(ODD[0]!)]: NAMES[0]! }], '★ learnNames 恰好一次,参数就是帧里的 names');
  eq(out.bag, [{ id: WOOD, count: 3 }, { id: ODD[0]!, count: 1 }], '背包解析(按 id 升序)不变');
  eq(out.bagCapacity, 160, '容量照收');
  eq(out.bagFromServer, true, '「背包以服务端为准」的开关照开');
});

test('FND262-10 客户端:不带 names 的背包帧 ⇒ 不调用 learnNames', () => {
  const calls: unknown[] = [];
  runOnInventory(onInventoryBody(), invFrame(), { learnNames: (t: unknown) => { calls.push(t); } });
  eq(calls, [], '★ 没有 names ⇒ 面板一次都不碰(不重画、不写存储)');
});

test('FND262-11 客户端:面板没挂载(桌面端不挂炼金面板)时收到 names 不抛,名字照样学到', () => {
  const panel = createAlchemyPanel(PANEL_PORTS as never);
  ok(panel.nameOf(ODD[0]!) !== NAMES[0]!, '前置:学之前面板不认这件奇物的名字');
  runOnInventory(onInventoryBody(), invFrame({ [String(ODD[0]!)]: NAMES[0]! }), panel);
  eq(panel.nameOf(ODD[0]!), NAMES[0]!, '★ 真面板(未挂载)学到了服务端补发的名字');
});

/** 内存存储:记下写了几次。 */
class MemStore {
  readonly m = new Map<string, string>();
  sets = 0;
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.sets += 1; this.m.set(k, v); }
}

test('FND262-12 客户端:oddityStore 递给面板后,服务端补发的名字刷新后还在;单机(serverUrl 为 null)不存', () => {
  const online = new MemStore();
  const url = 'ws://h:8791/ws?userId=u1';
  const p1 = createAlchemyPanel({ ...PANEL_PORTS, oddityStore: { storage: online, serverUrl: url, userId: 'u1' } } as never);
  p1.learnNames({ [String(ODD[0]!)]: NAMES[0]! });
  eq(online.sets, 1, '联机:学到新名字写一次存储');
  eq([...online.m.keys()], ['alchemy-oddity-names:v1:ws://h:8791/ws|u1'], '键 = 服务端地址(去掉查询串)+ userId');
  const p2 = createAlchemyPanel({ ...PANEL_PORTS, oddityStore: { storage: online, serverUrl: url, userId: 'u1' } } as never);
  eq(p2.nameOf(ODD[0]!), NAMES[0]!, '★ 重建面板(= 刷新页面)后名字还在');

  const solo = new MemStore();
  const p3 = createAlchemyPanel({ ...PANEL_PORTS, oddityStore: { storage: solo, serverUrl: null, userId: 'u1' } } as never);
  p3.learnNames({ [String(ODD[0]!)]: NAMES[0]! });
  eq(solo.sets, 0, '★ 单机(url 为 null)一次都不写');
  eq(p3.nameOf(ODD[0]!), NAMES[0]!, '单机也认得本场学到的名字(只是不存)');
});

test('FND262-13 main.ts 接线(注入验证):createAlchemyPanel 的实参带 oddityStore = { identityStore, url, identity.userId };三个名字确是文件里的真声明', () => {
  eq(/\bconst identityStore\b/.test(MAIN_CODE), true, 'main.ts 里有 identityStore 的声明');
  eq(/\bconst identity = resolveUserId\(/.test(MAIN_CODE), true, 'main.ts 里有 identity 的声明');
  eq(/\bconst url = serverUrlFromLocation\(/.test(MAIN_CODE), true, 'main.ts 里有 url 的声明(单机为 null)');
  const args = blockAfter(MAIN_CODE, 'createAlchemyPanel({', 'createAlchemyPanel({');
  eq(
    /oddityStore:\s*\{\s*storage:\s*identityStore\s*,\s*serverUrl:\s*url\s*,\s*userId:\s*identity\.userId\s*\}/.test(args),
    true,
    '★ 面板实参里有 oddityStore:{ storage: identityStore, serverUrl: url, userId: identity.userId }',
  );
  eq(/nameOf:\s*\(id\)\s*=>\s*ITEM_BY_ID\.get\(id\)\?\.name/.test(args), true, '249 钉着的 nameOf 一行没动');
});

/* ═════════════ e 源码接线 ═════════════ */

const importSpecifiers = (raw: string): string[] => [...raw.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);

test('FND262-14 源码:room.ts 没有对 alchemy/** 的 import(net → alchemy 边不新增);inventoryOf 经可选 itemNameOf 取名,阈值字面量 = FORGED_ITEM_ID_BASE', () => {
  const raw = src('../server/src/net/room.ts');
  const bad = importSpecifiers(raw).filter((s) => /(^|\/)alchemy\//.test(s));
  eq(bad, [], '★ room.ts 的 import 里不许出现 alchemy/**');
  const body = blockAfter(strip(raw), 'inventoryOf(userId: string', '| null {');
  eq(/alchemyForgePort\?\.\(\)/.test(body), true, 'inventoryOf 经 worldSaveHost?.alchemyForgePort?.() 取端口');
  eq(/itemNameOf\?\.\(/.test(body), true, 'inventoryOf 经可选的 itemNameOf 取名');
  const lit = body.match(/\b(10_?000_?000)\b/);
  ok(lit !== null, 'inventoryOf 里有奇物段下界的字面量');
  eq(Number(lit![1]!.replace(/_/g, '')), FORGED_ITEM_ID_BASE, '★ 字面量与 forge_jobs.ts 的 FORGED_ITEM_ID_BASE 同值(room.ts 不能 import 它,同值靠这条判据守)');
});

test('FND262-15 源码:ws_server 的背包帧带 names(三处类型 + sendJson);session 的 InventoryFrame 有可选 names', () => {
  const ws = strip(src('../server/src/net/ws_server.ts'));
  const sendLine = ws.split('\n').find((l) => l.includes("t: 'inventory'"));
  ok(sendLine !== undefined, '找得到背包帧的 sendJson 行');
  eq(/\bnames\b/.test(sendLine!), true, '★ sendJson 的背包帧带 names');
  eq((ws.match(/names\?:\s*Record<number,\s*string>/g) ?? []).length >= 2, true, 'ws_server 的接口方法签名与局部变量类型都带 names?');
  const frame = blockAfter(strip(src('../client/src/net/session.ts')), 'export interface InventoryFrame', '{');
  eq(/\bnames\?:\s*Record<string,\s*string>/.test(frame), true, '★ InventoryFrame 有 names?: Record<string, string>');
});

/* ═════════════ f 性能 ═════════════
 * 取证(只读探针 /tmp/probe262b.mts,内存配方库,本机一次一次现算,背包里 N 件奇物、库里 R 行,单位 ms / 次「全背包取名」):
 *   R=10000:N=1 → 2.91(一次建索引的量级);N=5 → 12.45;N=20 → 56.79(= 每件奇物各重建一次索引,≈ N × 2.9)
 *   R=1000:N=20 → 3.52
 * `pushInventory` 约 5Hz 对每条连接调 `inventoryOf`,所以「每次读都付 N × O(R)」不能落地。
 * 判据取「背包没变时连续读」的中位数:一次建索引(≈3ms)或有正确失效的缓存(≈0)都远低于上限,
 * 每件奇物重建一次(≈57ms)远高于上限;中位数 + 预热一次,免得偶发的 GC / 调度抖动红灯。
 * (WS-FND-275 起已改为整批一次,此处是改前记录:上面「每件奇物各重建一次索引」的读数是改前取证,不是现状。)
 */
const PERF_ROWS = 10_000;
const PERF_ODDS = 20;
const PERF_MEDIAN_CAP_MS = 20;

await atest(`FND262-16 性能:背包 ${PERF_ODDS} 件奇物、配方库 ${PERF_ROWS} 行,背包没变时连续读 inventoryOf 的中位数 ≤ ${PERF_MEDIAN_CAP_MS}ms`, async () => {
  const a = assemble({ roomId: 'r_oddnames_perf', ownerId: 'p1', clock: { nowMs: () => 0 }, sizeCells: 24, mobs: false, rng: mulberry32(11) });
  a.runtime.join({ userId: 'p1' });
  clearBag(a.runtime, 'p1');
  const store = new MemoryRecipeStore();
  const hashes = pairHashes(PERF_ROWS);
  eq(hashes.length, PERF_ROWS, '前置:造得出这么多互不相同的配方');
  hashes.forEach((h, i) => store.put(recipeRow(h, `奇物${i}`, i + 1)));
  installAlchemy(a, store);
  const bagHashes = Array.from({ length: PERF_ODDS }, (_, i) => hashes[(i * 37) % hashes.length]!);
  const ids = bagHashes.map((h) => forgedItemIdOf(h));
  eq(new Set(ids).size, PERF_ODDS, '前置:20 件奇物 id 互不相同');
  for (const id of ids) seed(a.runtime, 'p1', id, 1);

  const warm = invOf(a.runtime, 'p1');
  eq(Object.keys(warm.names ?? {}).length, PERF_ODDS, '前置:20 件奇物都认得(别靠「不取名」换速度)');
  const times: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    const t0 = performance.now();
    const inv = invOf(a.runtime, 'p1');
    times.push(performance.now() - t0);
    eq(Object.keys(inv.names ?? {}).length, PERF_ODDS, '每次读都带齐 20 个名字');
  }
  times.sort((x, y) => x - y);
  const median = times[3]!;
  ok(median <= PERF_MEDIAN_CAP_MS, `中位数 ${median.toFixed(2)}ms 超过上限 ${PERF_MEDIAN_CAP_MS}ms(7 次:${times.map((t) => t.toFixed(1)).join(' / ')})`);
});

/* ═════════════ g 名字缓存的新鲜度(f 的代价:缓存不许让名字陈旧错配)═════════════ */

/** 带可拨动时钟的真房间 + 已装好的炼金(配方库空)。 */
function makeClockRoom() {
  const clock = { t: 0 };
  const a = assemble({ roomId: 'r_oddnames_clock', ownerId: 'p1', clock: { nowMs: () => clock.t }, sizeCells: 24, mobs: false, rng: mulberry32(11) });
  a.runtime.join({ userId: 'p1' });
  clearBag(a.runtime, 'p1');
  const store = new MemoryRecipeStore();
  installAlchemy(a, store);
  return { clock, rt: a.runtime, store };
}

/** 包一层真端口,记下 itemNameOf 被问过哪些 id(其余照真端口答)。 */
function spyPort(rt: Rt): number[] {
  const host = rt.worldSaveHost as unknown as { alchemyForgePort(): { itemNameOf?: (id: number) => string | undefined } };
  const real = host.alchemyForgePort();
  const asked: number[] = [];
  withPort(rt, () => ({ itemNameOf: (id: number) => { asked.push(id); return real.itemNameOf?.(id); } }));
  return asked;
}

await atest('FND262-17 缓存:背包没变、全认得 ⇒ 后续读不再问炼金端口;有效期内库里改名不立刻反映,过了有效期才反映(已知取舍,陈旧有上限)', async () => {
  const { clock, rt, store } = makeClockRoom();
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', ODD[0]!, 1);
  const asked = spyPort(rt);
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '首读认得');
  eq(asked.length, 1, '首读问了一次端口');
  for (let i = 0; i < 5; i += 1) invOf(rt, 'p1');
  eq(asked.length, 1, '★ 背包没变、全认得 ⇒ 之后的读不再问端口(缓存有牙:删掉缓存这里会是 6)');
  store.put(recipeRow(H[0]!, NAMES[3]!, 1));
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '有效期内仍给旧名(已知取舍:已认得的名字被改写,最多陈旧一个有效期)');
  clock.t += RoomRuntime.ODDITY_NAMES_TTL_MS - 1;
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '差 1ms 到期仍用缓存');
  clock.t += 1;
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[3]! }, '★ 到期那一刻就重取,拿到新名(陈旧有上限)');
  eq(asked.length, 2, '到期重取恰好多问一次');
});

await atest('FND262-18 缓存按奇物 id 集合失效:丢掉 X、拿进 Y ⇒ names 是 Y 的名字,不是 X 的;两个玩家各用各的缓存;没奇物 ⇒ 旧缓存不漏出来', async () => {
  const { rt, store } = makeRoom(['p1', 'p2']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  store.put(recipeRow(H[1]!, NAMES[1]!, 2));
  seed(rt, 'p1', ODD[0]!, 1);
  seed(rt, 'p2', ODD[1]!, 1);
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, 'p1 认得自己的');
  eq(invOf(rt, 'p2').names, { [ODD[1]!]: NAMES[1]! }, '★ p2 认得自己的(缓存按玩家分开,p1 的名字不串给 p2)');
  rt.applyInventory('p1', { ops: [{ itemId: ODD[0]!, delta: -1 }] });
  seed(rt, 'p1', ODD[1]!, 1);
  eq(invOf(rt, 'p1').names, { [ODD[1]!]: NAMES[1]! }, '★ p1 换了一件奇物 ⇒ 名字表整张换掉,没有 X 的残留');
  rt.applyInventory('p1', { ops: [{ itemId: ODD[1]!, delta: -1 }] });
  eq(Object.keys(invOf(rt, 'p1')).sort(), ['capacity', 'items'], '★ p1 没有奇物了 ⇒ names 键不出现(旧缓存不漏出来)');
  seed(rt, 'p1', ODD[0]!, 1);
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '再拿回 X ⇒ 认得 X');
});

await atest('FND262-19 缓存不缓存「没认出」:有一件认不出 ⇒ 每次读都重新问(入库后下一次读就认得);认全了才开始缓存', async () => {
  const { rt, store } = makeRoom(['p1']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', ODD[0]!, 1);
  seed(rt, 'p1', ODD[1]!, 1);
  const asked = spyPort(rt);
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '一件认得、一件不认得');
  invOf(rt, 'p1');
  eq(asked.length, 4, '★ 有一件没认出 ⇒ 第二次读两件都重新问(共 4 次),不缓存半张表');
  store.put(recipeRow(H[1]!, NAMES[1]!, 2));
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]!, [ODD[1]!]: NAMES[1]! }, '★ 配方入库后的下一次读就两件都认得');
  eq(asked.length, 6, '入库后那一读问了两次');
  invOf(rt, 'p1');
  eq(asked.length, 6, '认全了之后开始缓存:再读不问');
});

/* ═════════════ h 改坏验证补的判据(只追加):缓存的真时钟 / 引用隔离 / 面板重画 ═════════════
 * 改坏验证(/root/review/.tools/mutate_oddserver.py)首轮存活的四条:
 *   N19 有效期被改成 1 小时 —— FND262-17 用 `RoomRuntime.ODDITY_NAMES_TTL_MS` 符号推进时钟,常量改多大它都跟着走,钉不住「陈旧有上限」
 *   N20 / N21 缓存与返回值共用同一个对象 —— 没有判据改写返回值再读一次
 *   N22 缓存时间戳记成 0 —— 夹具时钟恒从 0 起,恰好与 0 重合;生产时钟是墙钟毫秒(≈1.7e12),那样缓存永远过期、性能判据却照样绿(它的时钟恒 0)
 * 另有 N37(learnNames 之后不重画)只被 260 的假 DOM 判据抓住,262 自己没牙 ⇒ 补一条源码钉,行为判据仍归 FND260-13。 */

await atest('FND262-20 缓存按真时钟工作:时钟不从 0 起(生产是墙钟毫秒)、背包没变 ⇒ 广播节拍(200ms)内的读全部命中;一分钟后必须重取、拿到新名', async () => {
  const { clock, rt, store } = makeClockRoom();
  clock.t = 1_700_000_000_000;
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', ODD[0]!, 1);
  const asked = spyPort(rt);
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, '首读认得');
  for (let i = 0; i < 10; i += 1) {
    clock.t += 200;
    eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[0]! }, `第 ${i + 1} 拍(+${(i + 1) * 200}ms)仍是同一张表`);
  }
  eq(asked.length, 1, '★ 2 秒内 10 次读全部命中缓存,端口只被问过一次(时间戳记成 0 时这里会是 11)');
  store.put(recipeRow(H[0]!, NAMES[3]!, 1));
  clock.t += 60_000;
  eq(invOf(rt, 'p1').names, { [ODD[0]!]: NAMES[3]! }, '★ 一分钟后必须重取、给新名(有效期被放到 1 小时的缓存会在这里给旧名)');
  eq(asked.length, 2, '到期重取恰好多问一次');
});

await atest('FND262-21 缓存不漏引用:调用方改写返回的 names(首次那份、命中那份)都不会污染缓存', async () => {
  const { rt, store } = makeRoom(['p1']);
  store.put(recipeRow(H[0]!, NAMES[0]!, 1));
  seed(rt, 'p1', ODD[0]!, 1);
  const want = { [ODD[0]!]: NAMES[0]! };
  const r1 = invOf(rt, 'p1');
  eq(r1.names, want, '首读认得');
  r1.names![ODD[0]!] = '被改写1';
  const r2 = invOf(rt, 'p1');
  eq(r2.names, want, '★ 改写首次返回的那份,第二次读(命中)仍是原名(缓存与首次返回共用对象时这里会是「被改写1」)');
  r2.names![ODD[0]!] = '被改写2';
  const r3 = invOf(rt, 'p1');
  eq(r3.names, want, '★ 改写命中返回的那份,第三次读仍是原名(命中时把缓存对象原样交出时这里会是「被改写2」)');
});

test('FND262-22 源码:面板 learnNames 学完立刻重画(行为判据在 WS-FND-260 的 FND260-13;这里钉源码,免得 262 自己对「学了不重画」没牙)', () => {
  const panel = strip(src('../client/src/ui/alchemy_panel.ts'));
  const body = blockAfter(panel, 'learnNames(table) {', 'learnNames(table) {');
  const learn = body.search(/names\.learnTable\(table\)/);
  const draw = body.search(/\brender\(\)/);
  ok(learn >= 0, 'learnNames 里调用 names.learnTable(table)');
  ok(draw >= 0, '★ learnNames 里调用 render()(没有它 ⇒ 面板开着时名字学到了、屏幕上不变)');
  ok(learn < draw, '先学、后重画(顺序反了 ⇒ 重画的是旧名字表)');
});

report('WS-FND-262');

/**
 * WS-FND-313 · G27 遗留缺口:炼金炉「模板路线」出货后必须把「合成出了 itemId」推给世界总线。
 *
 * ## 这套判据在守什么
 *
 * WS-FND-310 只在 `craft.ts`(工作台合成)的成功点推了 `noteCraftSuccess`。炼金炉的模板路线
 * (`{ itemIds }` 命中内容表配方 ⇒ `brewTemplateProduct`)与工作台合成是**同一类事实**
 * 「该玩家用材料合成出了内容表里的某件东西」,但修前它不推 ⇒ 玩家在炼金炉里炼出工具
 * (如 #201 暖松石刃斧:101×2 + 106×2,正好是起始背包)时,主线第 2 步「合成」不推进。
 *
 * ## 判据表
 * | 编号 | 判什么 |
 * | :--- | :--- |
 * | FND313-1  | 模板路线炼出工具 #201 ⇒ 总线上恰 1 条 `mainline_craft`,载荷 = 谁 + 真产出物 201(不是材料 101) |
 * | FND313-2  | 端到端:先采集到第 2 步,炼出 #201 ⇒ `mainlineOf` 2 → 3(修前卡在第 2 步) |
 * | FND313-3  | 炼出**非工具**(#153 窑烧红砖块)⇒ 事件照发、itemId = 153,但主线仍停在第 2 步 |
 * | FND313-4  | 没做第 1 步就炼工具 ⇒ 事件发了,状态机按顺序不推进(仍在第 1 步),不崩 |
 * | FND313-5  | 材料不足 ⇒ 被拒、0 条事件、背包一件没动 |
 * | FND313-6  | 同一 orderId 重放 ⇒ 第二次被拒、不多发事件、不多扣料 |
 * | FND313-7  | 世界侧判重(重放)⇒ 整笔回滚(`ok:false`)、0 条事件、材料退回 |
 * | FND313-8  | 世界侧**非**重放拒绝(陈列记不上)⇒ 产物照发(`ok:true`)⇒ 事件照发 |
 * | FND313-9  | 产物收不下(背包装满,#159 扣 2 发 10)⇒ 退回材料、被拒、0 条事件 |
 * | FND313-10 | 未知路线(discovering → collect 的 discovered)与已知路线(known)都**不**推 `mainline_craft` |
 * | FND313-11 | 宿主没有 `noteCraftSuccess`(老世界源)⇒ 不抛、回执与有该方法的宿主逐字相同、不推事件;没有世界源 ⇒ 不抛 |
 * | FND313-12 | 旧形态 `{ itemId }`(键盘热键 3 发的就是它,不经 `submitForge`)炼出工具 #201 ⇒ 恰 1 条 `mainline_craft`,采集后 `mainlineOf` 2 → 3 |
 * | FND313-13 | 旧形态的失败分支一律不推:材料不足 / 同 orderId 重放 / 世界侧判重回滚 |
 * | FND313-14 | 旧形态 + 宿主没有 `noteCraftSuccess` ⇒ 不抛、回执与有该方法的宿主逐字相同、不推事件 |
 *
 * 推送只有一处:`brewTemplateProduct` 的成功出口(新旧两种形态共用)。第一版只加在 `submitForge`,
 * FND313-12 在那一版上是红的(旧形态仍卡在第 2 步),所以判据 12~14 是后补的。
 *
 * ## 夹具里的人为条件(如实写)
 * - 房间走生产入口 `assemble()` + `rt.dispatchAction(USE_ALCHEMY_FURNACE)`,不用假读口。
 * - 炼金室 = 封闭小屋 9×9(墙 351、南墙开门 363)+ 536 / 537,与 WS-FND-248 同一手法;
 *   站位判定挂在慢帧(2Hz)⇒ 搭完要推满 25 帧。
 * - 老宿主 / 世界侧拒绝用 `Proxy` 遮住宿主的某个成员(方法绑回真宿主,状态仍落在真宿主上);
 *   这是**桩**,不是生产里真有的宿主形态。
 * - 未知路线用脚本化 LLM 桩(恒抛错 ⇒ 离线降级),不联网。
 * - 世界尺寸 48,不开怪,没有设计图分区。
 * - 每条断言读总线前都先 `sim.advance(1)`:事件在帧末才进历史,不推帧「0 条」会恒真。
 */

import { test, ok, eq, report, results, mulberry32 } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { createAlchemyService } from '../server/src/alchemy/index.ts';
import { MemoryRecipeStore } from '../server/src/alchemy/cache.ts';

const ME = 'p1';
/** 201 暖松石刃斧:TOOL,配方 101×2 + 106×2(主线第 2 步认它)。 */
const AXE = 201;
/** 153 窑烧红砖块:REFINED(非工具),配方 107×2,模板路线命中它自己。 */
const BRICK = 153;
/** 101 暖松原木 / 106、107 配方材料。 */
const LOG = 101;
const MAT_B = 106;
const CLAY = 107;
/** 108 琉璃石英砂 / 112 黄铜矿石:两样合起来不是内容表任何配方(WS-FND-248 的未知路线材料)。 */
const SAND = 108;
const COPPER_ORE = 112;
/** 116 魔能原料 / 155 黄铜金属锭 ⇒ 159 四色魔能线芯(recipe {116:1,155:1},output 10;收不下判据用)。 */
const MAGIC_ORE = 116;
const BRASS_INGOT = 155;
const COIL = 159;
const AXE_MATS = [LOG, LOG, MAT_B, MAT_B];

const WALL = 351;
const DOOR = 363;
const CORE_FURNACE = 536;
const CORE_SHELF = 537;

type BusLike = {
  countOf(kind: string): number;
  history(limit?: number): readonly { event: { kind: string; source: string; payload?: unknown }; handlers: number }[];
};

type LabSim = {
  addPlayer(id: string, x: number, y: number): unknown;
  tick(): unknown;
  advance(n: number): number;
  setCell(x: number, y: number, f: { obj?: number; floor?: number; elev?: number }): void;
  bus: BusLike;
};

type RoomRt = ReturnType<typeof assemble>['runtime'];

let giveSeq = 0;

/** 塞东西进背包 —— 走生产同一条路(先 `grantItemSource` 再 `applyInventory`);单帧净变化有上限 ⇒ 分批、每批一张凭证。 */
function give(rt: RoomRt, itemId: number, n: number): void {
  for (let left = n; left > 0; left -= 40) {
    const part = Math.min(40, left);
    giveSeq += 1;
    const src = `g313:${giveSeq}`;
    rt.grantItemSource(ME, src);
    const r = rt.applyInventory(ME, { ops: [{ itemId, delta: part, source: src }] });
    ok(r.allowed, `测试前置:应能塞进 ${part} 件 ${itemId}(被拒说明容量 / 守恒层先坏了)`);
  }
}

/** 造一个真装配的房间,玩家站在封闭炼金室里(536 + 537),背包清空。 */
function makeLab(): { rt: RoomRt; sim: LabSim } {
  const a = assemble({
    roomId: 'r_g313',
    ownerId: 'u_owner',
    clock: { nowMs: () => 0 },
    sizeCells: 48,
    mobs: false,
    rng: mulberry32(5),
  });
  a.runtime.join({ userId: ME, asGuest: false });
  /* 入场发起始背包(占容量)⇒ 本套件以「空背包」为前提,先清掉。 */
  for (const id of a.runtime.authoritativeItemIds(ME)) {
    a.runtime.applyInventory(ME, { ops: [{ itemId: id, delta: -a.runtime.authoritativeItemCount(ME, id) }] });
  }
  const sim = a.host as unknown as LabSim;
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
  sim.addPlayer(ME, x0 + 4 + 0.5, y0 + 4 + 0.5);
  /* 第一帧:房间把订阅挂到世界总线上(订阅必须早于第一次 advance)。 */
  a.runtime.step(null);
  /* 站位判定与房间识别挂在慢帧(2Hz)⇒ 推满两轮,否则 `lastRoomEffects` 是空的。 */
  for (let i = 0; i < 25; i += 1) sim.tick();
  return { rt: a.runtime, sim };
}

function recordsOf(sim: { bus: unknown }, kind: string): ReturnType<BusLike['history']> {
  return (sim.bus as BusLike).history().filter((r) => r.event.kind === kind);
}

/** 先推一帧让事件落进历史,再数总线上的 `mainline_craft`。 */
function craftEvents(sim: LabSim): ReturnType<BusLike['history']> {
  sim.advance(1);
  return recordsOf(sim, MAINLINE_BUS_KIND.craft);
}

/** 模板路线(`{ itemIds }`)提交一炉。 */
const forge = (rt: RoomRt, itemIds: number[], extra: Record<string, unknown> = {}) => {
  /* 报文声明成 `Record<string, unknown>`:`ActionPayload` 不列 `itemIds` / `collect`(WS-FND-248 的 `disp` 同手法),
     直接写对象字面量会被多余属性检查拒掉。 */
  const payload: Record<string, unknown> = { itemIds, ...extra };
  return rt.dispatchAction(ME, RoomAction.USE_ALCHEMY_FURNACE, payload);
};

const effOf = (r: { effect?: unknown }): Record<string, unknown> => (r.effect ?? {}) as Record<string, unknown>;

const countOf = (rt: RoomRt, itemId: number): number => rt.authoritativeItemCount(ME, itemId);

/** 采一格自然材料(世界侧成功点):主线 1 → 2。格子放在炼金室外面,不碰房间识别。 */
function gatherOnce(rt: RoomRt, sim: LabSim): void {
  sim.setCell(12, 12, { obj: LOG });
  ok(rt.dispatchAction(ME, RoomAction.BREAK_BLOCK, { x: 12, y: 12 }).ok, '前置:采集成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 2, '前置:采集后 → 第 2 步');
  eq(rt.mainlineOf(ME)?.stepId, 'craft', '前置:第 2 步 = 合成');
}

/**
 * 遮住宿主的若干成员(桩)。方法绑回真宿主 ⇒ 状态仍落在真宿主上;`overrides` 里给的键原样返回
 * (值可以是 `undefined` = 「老宿主没有这个成员」)。用完立刻还原。
 */
function withHost<T>(rt: RoomRt, overrides: Record<string, unknown>, fn: () => T): T {
  const holder = rt as unknown as { worldSaveHost: object | null };
  const real = holder.worldSaveHost as object;
  holder.worldSaveHost = new Proxy(real, {
    get(target, prop) {
      if (typeof prop === 'string' && prop in overrides) return overrides[prop];
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  try {
    return fn();
  } finally {
    holder.worldSaveHost = real;
  }
}

/* ══════════════════════ 模板路线成功 ══════════════════════ */

test('FND313-1 ★★ 模板路线炼出工具 #201 ⇒ 总线上恰 1 条 mainline_craft,itemId 是真产出物 201', () => {
  const { rt, sim } = makeLab();
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.craft), 0, '前置:一条合成事件都没有');
  const r = forge(rt, AXE_MATS);
  ok(r.ok, `前置:炼金成功(kind=${r.kind} reason=${r.reason ?? '-'})`);
  eq(effOf(r).route, 'template', '前置:走的是模板路线');
  eq(effOf(r).itemId, AXE, '前置:产出 201');
  const recs = craftEvents(sim);
  eq(recs.length, 1, '★ 修前 0 条(模板路线不推 noteCraftSuccess)');
  eq(recs[0]!.event.payload, { userId: ME, itemId: AXE }, '载荷 = 谁 + 真产出物(不是材料 101)');
  eq(recs[0]!.event.source, ME, '发出者 = 炼制者');
});

test('FND313-2 ★★ 端到端:采集 → 模板路线炼出 #201,mainlineOf 2 → 3(修前卡在第 2 步「合成」)', () => {
  const { rt, sim } = makeLab();
  gatherOnce(rt, sim);
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  ok(forge(rt, AXE_MATS).ok, '前置:炼金成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 3, '★ 炼出工具后 → 第 3 步');
  eq(rt.mainlineOf(ME)?.stepId, 'place', '第 3 步 = 建造');
});

test('FND313-3 模板路线炼出非工具 #153 ⇒ 事件照发且 itemId = 153,状态机不因它推进(仍在第 2 步)', () => {
  ok(ITEM_BY_ID.get(BRICK)?.category !== ITEM_BY_ID.get(AXE)?.category, '前置:#153 与 #201 不同类别(#201 = TOOL)');
  const { rt, sim } = makeLab();
  gatherOnce(rt, sim);
  give(rt, CLAY, 2);
  const r = forge(rt, [CLAY, CLAY]);
  ok(r.ok, `前置:炼金成功(kind=${r.kind} reason=${r.reason ?? '-'})`);
  eq(effOf(r).route, 'template', '前置:走的是模板路线');
  eq(effOf(r).itemId, BRICK, '前置:产出 153');
  const recs = craftEvents(sim);
  eq(recs.length, 1, '事件照发(是否算第 2 步由状态机按类别判,不是这一层)');
  eq(recs[0]!.event.payload, { userId: ME, itemId: BRICK }, '载荷 = 真产出物 153(不是材料 107)');
  eq(rt.mainlineOf(ME)?.step, 2, '非工具 ⇒ 仍停在第 2 步');
  eq(rt.mainlineOf(ME)?.stepId, 'craft');
});

test('FND313-4 没做第 1 步就炼工具 ⇒ 事件发了,状态机按顺序不推进(仍在第 1 步),不崩', () => {
  const { rt, sim } = makeLab();
  eq(rt.mainlineOf(ME)?.step, 1, '前置:一步没做');
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  ok(forge(rt, AXE_MATS).ok, '前置:炼金成功');
  eq(craftEvents(sim).length, 1, '事件照发');
  eq(rt.mainlineOf(ME)?.step, 1, '没完成采集 ⇒ 合成事件不越级推进');
  eq(rt.mainlineOf(ME)?.stepId, 'gather');
});

/* ══════════════════════ 失败分支:一律不推 ══════════════════════ */

test('FND313-5 材料不足 ⇒ 被拒、0 条事件、背包一件没动', () => {
  const { rt, sim } = makeLab();
  give(rt, LOG, 2);
  give(rt, MAT_B, 1);
  const r = forge(rt, AXE_MATS);
  eq(r.ok, false, '缺 1 件 106 ⇒ 被拒');
  ok((r.reason ?? '').includes('材料不足'), `拒因是材料不足(实测:${r.reason ?? '-'})`);
  eq(craftEvents(sim).length, 0, '★ 失败不推');
  eq(countOf(rt, LOG), 2, '101 没动');
  eq(countOf(rt, MAT_B), 1, '106 没动');
  eq(countOf(rt, AXE), 0, '没有产物');
});

test('FND313-6 同一 orderId 重放 ⇒ 第二次被拒,总线上仍只有第一次那 1 条,不多扣料', () => {
  const { rt, sim } = makeLab();
  give(rt, LOG, 4);
  give(rt, MAT_B, 4);
  const first = forge(rt, AXE_MATS, { orderId: 'o313-replay' });
  ok(first.ok, `前置:第一次成功(kind=${first.kind} reason=${first.reason ?? '-'})`);
  const again = forge(rt, AXE_MATS, { orderId: 'o313-replay' });
  eq(again.ok, false, '★ 同单号第二次被拒');
  ok((again.reason ?? '').includes('重放'), `拒因含「重放」(实测:${again.reason ?? '-'})`);
  eq(craftEvents(sim).length, 1, '★ 重放被拒不推:仍只有第一次那 1 条');
  eq(countOf(rt, AXE), 1, '只有 1 件产物');
  eq(countOf(rt, LOG), 2, '第二次没扣 101');
  eq(countOf(rt, MAT_B), 2, '第二次没扣 106');
});

test('FND313-7 世界侧判重(重放)⇒ 整笔回滚 ok:false、0 条事件、材料退回、产物收回', () => {
  const { rt, sim } = makeLab();
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  const r = withHost(rt, { brewAtFurnace: () => ({ ok: false, reason: '订单已结算过(重放)', display: [] }) },
    () => forge(rt, AXE_MATS));
  eq(r.ok, false, '世界侧判重 ⇒ 整笔失败');
  ok((r.reason ?? '').includes('已回滚'), `回执说明已回滚(实测:${r.reason ?? '-'})`);
  eq(craftEvents(sim).length, 0, '★ 回滚的一炉不推');
  eq(countOf(rt, AXE), 0, '产物已收回');
  eq(countOf(rt, LOG), 2, '101 已退回');
  eq(countOf(rt, MAT_B), 2, '106 已退回');
});

test('FND313-8 世界侧非重放拒绝(陈列记不上)⇒ 产物照发 ok:true ⇒ 事件照发(事实以出货为准)', () => {
  const { rt, sim } = makeLab();
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  const r = withHost(rt, { brewAtFurnace: () => ({ ok: false, reason: '材料件数 1 不在 [2,4]', display: [] }) },
    () => forge(rt, AXE_MATS));
  ok(r.ok, `产物照发(实测:${r.kind} ${r.reason ?? '-'})`);
  eq(countOf(rt, AXE), 1, '产物真的入包');
  const recs = craftEvents(sim);
  eq(recs.length, 1, '出了货就是合成出了东西 ⇒ 推');
  eq(recs[0]!.event.payload, { userId: ME, itemId: AXE }, '载荷 = 真产出物 201');
});

test('FND313-9 产物收不下 ⇒ 材料退回、被拒、0 条事件', () => {
  const { rt, sim } = makeLab();
  const cap = rt.inventoryOf(ME)?.capacity ?? 0;
  ok(cap > 4, `前置:背包容量可读(实测 ${cap})`);
  /* 159 四色魔能线芯:recipe {116:1, 155:1} + output 10 ⇒ 扣 2 发 10,净 +8;背包先装满到容量 ⇒ 收不下。
     (炼金路线要求 2~4 件材料,所以不能用单材料的 165。) */
  give(rt, MAGIC_ORE, 1);
  give(rt, BRASS_INGOT, 1);
  give(rt, LOG, cap - 2);
  const total = (): number => Object.values(rt.inventoryOf(ME)?.items ?? {}).reduce((s, n) => s + n, 0);
  eq(total(), cap, '前置:背包正好装满');
  const r = forge(rt, [MAGIC_ORE, BRASS_INGOT]);
  eq(r.ok, false, '产物收不下 ⇒ 被拒');
  ok((r.reason ?? '').includes('产物收不下'), `拒因是产物收不下(实测:${r.reason ?? '-'})`);
  eq(craftEvents(sim).length, 0, '★ 收不下退回的一炉不推');
  eq(countOf(rt, MAGIC_ORE), 1, '材料已退回(116 仍 1 件)');
  eq(countOf(rt, BRASS_INGOT), 1, '材料已退回(155 仍 1 件)');
  eq(countOf(rt, COIL), 0, '没有产物入包');
  eq(total(), cap, '背包总量与炼前一致');
});

/* ══════════════════════ 已知 / 未知路线:不推 ══════════════════════ */

const asyncQueue: Array<{ name: string; fn: () => Promise<void> }> = [];
function testAsync(name: string, fn: () => Promise<void>): void {
  asyncQueue.push({ name, fn });
}

/** 让后台 promise 链跑完(多让几轮宏任务,足够覆盖 forge 内部的若干层 await)。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((r) => setImmediate(r));
}

/** 把脚本化炼金服务(LLM 恒抛错 ⇒ 离线降级,不联网)与配方库装进世界(与 WS-FND-248 同手法)。 */
function installAlchemy(sim: LabSim): void {
  const llm = {
    generateJson: async (_prompt: string, _schema: unknown): Promise<unknown> => {
      throw new Error('脚本化桩:不联网');
    },
  };
  const store = new MemoryRecipeStore();
  const service = createAlchemyService({ store, llm, allowDegrade: true });
  const holder = sim as unknown as { alchemy: unknown; alchemyStore: unknown };
  holder.alchemy = service;
  holder.alchemyStore = store;
}

testAsync('FND313-10 ★ 未知路线(discovering → collect 的 discovered)与已知路线(known)都不推 mainline_craft', async () => {
  const { rt, sim } = makeLab();
  installAlchemy(sim);
  const mix = [SAND, COPPER_ORE];

  /* 未知路线:提交 → brewing(材料不预扣)。 */
  give(rt, SAND, 1);
  give(rt, COPPER_ORE, 1);
  const sub = forge(rt, mix, { orderId: 'o313-1' });
  ok(sub.ok, `前置:提交成功(kind=${sub.kind} reason=${sub.reason ?? '-'})`);
  eq(effOf(sub).route, 'discovering', '前置:走的是未知路线');
  eq(craftEvents(sim).length, 0, '★ discovering 不推');

  /* 取回:结算发奇物 ⇒ route = discovered,id ≥ 10_000_000。 */
  await flush();
  const collectPayload: Record<string, unknown> = { collect: true };
  const got = rt.dispatchAction(ME, RoomAction.USE_ALCHEMY_FURNACE, collectPayload);
  ok(got.ok, `前置:collect 成功(kind=${got.kind} reason=${got.reason ?? '-'})`);
  const settled = (effOf(got).results as Array<Record<string, unknown>> | undefined)?.[0];
  eq(settled?.route, 'discovered', '前置:取回的是未知路线结果');
  eq(settled?.ok, true, '前置:结算成功(奇物真的发了)');
  const oddId = settled?.itemId;
  ok(typeof oddId === 'number' && oddId >= 10_000_000, `前置:奇物 id 在内容表之外(实测 ${String(oddId)})`);
  eq(craftEvents(sim).length, 0, '★ discovered 不推');

  /* 已知路线:同一材料组合再投 ⇒ 配方库命中,同步出同一件奇物。 */
  give(rt, SAND, 1);
  give(rt, COPPER_ORE, 1);
  const known = forge(rt, mix, { orderId: 'o313-2' });
  ok(known.ok, `前置:已知路线成功(kind=${known.kind} reason=${known.reason ?? '-'})`);
  eq(effOf(known).route, 'known', '前置:走的是已知路线');
  eq(effOf(known).itemId, oddId, '前置:出的是同一件奇物');
  eq(craftEvents(sim).length, 0, '★ known 不推');
});

/* ══════════════════════ 老宿主 / 没有世界源 ══════════════════════ */

test('FND313-11 宿主没有 noteCraftSuccess(老世界源)⇒ 不抛、回执与有该方法的宿主逐字相同、不推事件;没有世界源 ⇒ 不抛', () => {
  /* 对照:正常宿主上同一炉的回执。 */
  const ref = makeLab();
  give(ref.rt, LOG, 2);
  give(ref.rt, MAT_B, 2);
  const refOut = forge(ref.rt, AXE_MATS);
  ok(refOut.ok, '前置:对照房间炼金成功');

  const { rt, sim } = makeLab();
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  /* A 宿主存在但缺这个可选方法(与 FND310-13 同口径)。 */
  const a = withHost(rt, { noteCraftSuccess: undefined }, () => forge(rt, AXE_MATS));
  ok(a.ok, `★ 宿主缺 noteCraftSuccess 时炼金仍成功(kind=${a.kind} reason=${a.reason ?? '-'};去掉 typeof 守卫会抛 TypeError)`);
  eq(JSON.stringify(a.effect), JSON.stringify(refOut.effect), '★ 回执与有该方法的宿主逐字相同(不因守卫缺席而变形)');
  eq(countOf(rt, AXE), 1, '产物照发');
  eq(craftEvents(sim).length, 0, 'A 没有方法可调 ⇒ 不假装推过');

  /* B 房间没有世界源(`host === null`):炼金入口先拒(NOT_IMPLEMENTED),不抛。 */
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  const holder = rt as unknown as { worldSaveHost: unknown };
  const real = holder.worldSaveHost;
  holder.worldSaveHost = null;
  let b: ReturnType<typeof forge>;
  try {
    b = forge(rt, AXE_MATS);
  } finally {
    holder.worldSaveHost = real;
  }
  eq(b.ok, false, 'B 没有世界源 ⇒ 被拒');
  eq(b.kind, 'NOT_IMPLEMENTED', 'B 与 `ctx.host === null` 的既有契约一致');
  eq(craftEvents(sim).length, 0, 'B 没有世界 ⇒ 没有总线可推');
});

/* ══════════════════════ 旧形态 { itemId }(键盘热键 3)══════════════════════ */

/** 旧形态 `{ itemId }`:键盘热键 3 发的就是它(`main.ts` 把「最近碰过的物品」当 itemId);不经 `submitForge`,直接进 `brewTemplateProduct`。 */
const legacy = (rt: RoomRt, itemId: number, extra: Record<string, unknown> = {}) => {
  const payload: Record<string, unknown> = { itemId, ...extra };
  return rt.dispatchAction(ME, RoomAction.USE_ALCHEMY_FURNACE, payload);
};

test('FND313-12 ★★ 旧形态 { itemId } 炼出工具 #201 ⇒ 恰 1 条 mainline_craft、载荷是真产出物;采集后 mainlineOf 2 → 3', () => {
  const { rt, sim } = makeLab();
  gatherOnce(rt, sim);
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  const r = legacy(rt, AXE);
  ok(r.ok, `前置:旧形态炼金成功(kind=${r.kind} reason=${r.reason ?? '-'})`);
  eq(effOf(r).itemId, AXE, '前置:产出 201');
  eq(countOf(rt, AXE), 1, '前置:产物真的入包');
  const recs = craftEvents(sim);
  eq(recs.length, 1, '★ 修前 0 条(旧形态不经 submitForge,推送只加在了模板路线的提交入口)');
  eq(recs[0]!.event.payload, { userId: ME, itemId: AXE }, '载荷 = 谁 + 真产出物(不是材料 101)');
  eq(recs[0]!.event.source, ME, '发出者 = 炼制者');
  eq(rt.mainlineOf(ME)?.step, 3, '★ 炼出工具后 → 第 3 步(修前卡在第 2 步)');
});

test('FND313-13 旧形态的失败分支一律不推:材料不足 / 同 orderId 重放 / 世界侧判重回滚', () => {
  /* 材料不足 */
  const a = makeLab();
  give(a.rt, LOG, 2);
  give(a.rt, MAT_B, 1);
  const short = legacy(a.rt, AXE);
  eq(short.ok, false, '缺 1 件 106 ⇒ 被拒');
  eq(craftEvents(a.sim).length, 0, '★ 材料不足不推');
  eq(countOf(a.rt, AXE), 0, '没有产物');

  /* 同一 orderId 重放:第一次成功推 1 条,第二次被拒、不再推 */
  const b = makeLab();
  give(b.rt, LOG, 4);
  give(b.rt, MAT_B, 4);
  const first = legacy(b.rt, AXE, { orderId: 'o313-legacy' });
  ok(first.ok, `前置:第一次成功(kind=${first.kind} reason=${first.reason ?? '-'})`);
  const again = legacy(b.rt, AXE, { orderId: 'o313-legacy' });
  eq(again.ok, false, '★ 同单号第二次被拒');
  eq(craftEvents(b.sim).length, 1, '★ 重放被拒不推:仍只有第一次那 1 条');
  eq(countOf(b.rt, AXE), 1, '只有 1 件产物');

  /* 世界侧判重(重放)⇒ 整笔回滚 */
  const c = makeLab();
  give(c.rt, LOG, 2);
  give(c.rt, MAT_B, 2);
  const rolled = withHost(c.rt, { brewAtFurnace: () => ({ ok: false, reason: '订单已结算过(重放)', display: [] }) },
    () => legacy(c.rt, AXE));
  eq(rolled.ok, false, '世界侧判重 ⇒ 整笔失败');
  eq(craftEvents(c.sim).length, 0, '★ 回滚的一炉不推');
  eq(countOf(c.rt, AXE), 0, '产物已收回');
});

test('FND313-14 旧形态 + 宿主没有 noteCraftSuccess(老世界源)⇒ 不抛、回执与有该方法的宿主逐字相同、不推事件', () => {
  const ref = makeLab();
  give(ref.rt, LOG, 2);
  give(ref.rt, MAT_B, 2);
  const refOut = legacy(ref.rt, AXE);
  ok(refOut.ok, '前置:对照房间旧形态炼金成功');

  const { rt, sim } = makeLab();
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  const a = withHost(rt, { noteCraftSuccess: undefined }, () => legacy(rt, AXE));
  ok(a.ok, `★ 宿主缺 noteCraftSuccess 时旧形态炼金仍成功(kind=${a.kind} reason=${a.reason ?? '-'};去掉 typeof 守卫会抛 TypeError)`);
  eq(JSON.stringify(a.effect), JSON.stringify(refOut.effect), '★ 回执与有该方法的宿主逐字相同');
  eq(countOf(rt, AXE), 1, '产物照发');
  eq(craftEvents(sim).length, 0, '没有方法可调 ⇒ 不假装推过');
});

/* ══════════════════════ 收尾 ══════════════════════ */

async function runAsync(): Promise<void> {
  for (const { name, fn } of asyncQueue) {
    try {
      await fn();
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
    }
  }
}

runAsync().then(() => {
  report('WS-FND-313');
});

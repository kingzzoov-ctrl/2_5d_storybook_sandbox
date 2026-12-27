/**
 * WS-FND-310 · G27 服务端半边:主线三处**生产断点**的接线 + 主线读口 `mainlineOf`。
 *
 * ## 这套判据在守什么
 *
 * `WS-FND-189` 证明了「世界侧成功点 → 总线 → 状态机」这条链**在模拟层**是通的(直接调 `sim.breakBlock` /
 * `sim.placeBlock` / `sim.noteCraftSuccess`)。但线上玩家走的是 `RoomRuntime.dispatchAction`,
 * 那里有三处断点让主线**静静停住**(没有报错,玩家只看到 HUD 不动):
 *
 * ```text
 * ① 合成:`CRAFT` 成功后没人调 `sim.noteCraftSuccess`            ⇒ 主线卡在第 2 步「合成」
 * ② 放置:`PLACE_BLOCK` 调 `placeBlock` 时没传 `actorId`          ⇒ 世界侧不发 mainline_place,卡在第 3 步「建造」
 * ③ 重置:`rebuildWorld()` 里 `new EventBus()`,订阅随旧总线消失   ⇒ 重置 / 读档后主线与派对播报都不再推进
 * ```
 * 另有对接口 ④:`RoomRuntime.mainlineOf?(userId)`,给下行帧读某玩家的主线进度。
 *
 * ## 判据一览(含「修前」读数;改前副本 /tmp/g27ledger_base 上实跑)
 *
 * | 编号 | 断言 | 守的缺陷 |
 * |---|---|---|
 * | FND310-1 | CRAFT 工具(201)成功 ⇒ 总线上恰 1 条 mainline_craft,载荷 itemId = 201(真产出物) | ① 与「传成材料 / 配方表」 |
 * | FND310-2 | CRAFT 非工具(151)成功 ⇒ 事件照发,itemId = 151(不是材料 101);状态机不因它推进 | ① 载荷取值 / 「房间只转发不判定」 |
 * | FND310-3 | CRAFT 缺料失败 ⇒ 0 条 | ① 成功点位置(失败分支在它之前 return) |
 * | FND310-4 | PLACE_BLOCK 成功 ⇒ 恰 1 条 mainline_place,载荷 objId = 101 | ② |
 * | FND310-5 | PLACE_BLOCK 失败(格已有物件)⇒ 不多发 | ② 成功点位置 |
 * | FND310-6 | 经房间走线上同一条路:采集 → 合成 → 放置,`mainlineOf` 1 → 4 | ①②④ 端到端 |
 * | FND310-7 | 重置后:玩家已有进度不被清,**之后的事件仍被记账**(模拟层) | ③ |
 * | FND310-8 | 重置 3 次后订阅数 = 开局订阅数、明细逐项相同;重置后事件只被**一个**处理器收到 | ③ 不丢订阅 + 不双挂 |
 * | FND310-9 | 重置前已入队未投递的事件不漏进新世代(护栏;修前也绿) | ③ `reset()` 要清队列 |
 * | FND310-10 | 读档路径(`restoreWorldFromDb`,另一个 `rebuildWorld` 调用点)同样保留订阅与进度 | ③ |
 * | FND310-11 | 房间侧:重置后 `party_broadcast` 仍送得到房间,且每条只记一次 | ③ 房间挂的那条订阅 |
 * | FND310-12 | `mainlineOf` 读口:成员得到视图;非成员 / 宿主无读口 / 未挂账本 ⇒ `null`;玩家之间互不串 | ④ |
 * | FND310-13 | 宿主没有 `noteCraftSuccess`(老世界源)或没有世界源(`host === null`)时 CRAFT 照常成功、不抛、不推事件 | ① 两道守卫 |
 * | FND310-14 | 装配出来的房间:开局订阅 = 主线六条 + `party_broadcast` + `story_boss_witness` 各一条;重置 3 次后逐项相同;重置后一次采集只被 1 个处理器收到 | ③④ 整体不双挂 |
 *
 * ## 夹具里的人为条件(如实写)
 * - 模拟层判据(7 / 8 / 9)用 `new WorldSim` + `attachMainline(sim.bus)`(与 189 同款),不经房间。
 * - 房间层判据用生产入口 `assemble()`;玩家由 `sim.addPlayer` 直接放进世界(生产里由第一次移动建刚体)。
 * - 世界尺寸 48:没有设计图分区,换区事件不会混进来。
 */

import { test, ok, eq, report, mulberry32 } from '../shared/testing/harness.ts';
import { assemble, createHost } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { attachMainline, MAINLINE_BUS_KIND, type MainlineWiring } from '../server/src/quests/mainline_wiring.ts';
import { MemoryDb } from '../server/src/db/memory_db.ts';
import { migrate, createUser, createRoom, type DbLike } from '../server/src/db/repo.ts';

const ME = 'p1';
const OTHER = 'p2';
/** 201 暖松石刃斧:TOOL,配方 101×2 + 106×2(第 2 步认它)。 */
const AXE = 201;
/** 151 精刨松木板:REFINED(非工具),配方 101×1(第 2 步不认它)。 */
const PLANK = 151;
/** 101 暖松原木:NATURAL(第 1 步认),也是建材。 */
const LOG = 101;
/** 另一种配方材料(与 AXE 配方同表)。 */
const MAT_B = 106;

const ROOM = 'room_g310';
const SEED = 310;
const T0 = 1_700_000_000_000;

/** 总线的最小形状(`subs` 是私有字段,这里只为**读**它而窄化,不改行为)。 */
type BusLike = {
  readonly subscriptionCount: number;
  readonly subs: readonly { pattern: string }[];
  countOf(kind: string): number;
  history(limit?: number): readonly { event: { kind: string; source: string; payload?: unknown }; handlers: number }[];
  snapshot(): { pending: number; subs: number };
};

type MainlineViewLike = { step: number; stepId: string; done: boolean; progress: number };

/** 房间夹具里 host(= WorldSim)用到的那几个口。 */
type RoomSim = {
  addPlayer(id: string, x: number, y: number): unknown;
  advance(n: number): number;
  setCell(x: number, y: number, f: { obj?: number }): void;
  resetWorld(o: { seed: number }): { applied: boolean };
  attachMainlineView(h: null): void;
  mainlineOf(userId: string): MainlineViewLike | null;
  bus: BusLike;
};

type RoomRt = ReturnType<typeof assemble>['runtime'];

let giveSeq = 0;

/** 塞东西进背包 —— 走生产同一条路(先 `grantItemSource` 再 `applyInventory`)。 */
function give(rt: RoomRt, itemId: number, n: number): void {
  giveSeq += 1;
  const src = `g310:${giveSeq}`;
  rt.grantItemSource(ME, src);
  const r = rt.applyInventory(ME, { ops: [{ itemId, delta: n, source: src }] });
  ok(r.allowed, `测试前置:应能塞进 ${n} 件 ${itemId}(被拒说明容量 / 守恒层先坏了)`);
}

function makeRoom(): { rt: RoomRt; sim: RoomSim } {
  const a = assemble({
    roomId: 'r_g310',
    ownerId: 'u_owner',
    clock: { nowMs: () => 0 },
    sizeCells: 48,
    mobs: false,
    rng: mulberry32(5),
  });
  a.runtime.join({ userId: ME, asGuest: false });
  a.runtime.join({ userId: OTHER, asGuest: false });
  /* 入场发起始背包(占容量)⇒ 本套件的判据以「空背包」为前提,先清掉。 */
  for (const id of a.runtime.authoritativeItemIds(ME)) {
    a.runtime.applyInventory(ME, { ops: [{ itemId: id, delta: -a.runtime.authoritativeItemCount(ME, id) }] });
  }
  const sim = a.host as unknown as RoomSim;
  sim.addPlayer(ME, 4.5, 4.5);
  /* 第一帧:房间把 party_broadcast 订阅挂到世界总线上(订阅必须早于第一次 advance)。 */
  a.runtime.step(null);
  return { rt: a.runtime, sim };
}

function recordsOf(sim: { bus: unknown }, kind: string): ReturnType<BusLike['history']> {
  return (sim.bus as BusLike).history().filter((r) => r.event.kind === kind);
}

/** 订阅明细(按 pattern 排序拼成串),用来断言「逐项相同」而不只是总数相同。 */
function patterns(bus: BusLike): string {
  return bus.subs.map((s) => s.pattern).sort().join(',');
}

/**
 * **现读** `sim.bus`,不缓存引用:修前 `rebuildWorld` 会换掉总线对象,缓存下来的那一份是**旧总线**,
 * 它的订阅数永远不变 ⇒ 拿它断言「重置后订阅还在」在修前也是绿的(判据没有牙;FND310-8 第一版就踩了这个坑)。
 */
function busOf(sim: { bus: unknown }): BusLike {
  return sim.bus as BusLike;
}

/** 模拟层夹具:真 WorldSim + 主线订阅器(与 WS-FND-189 同款),玩家 p1 在场。 */
function scene(): { sim: WorldSim; wire: MainlineWiring } {
  const sim = new WorldSim({ sizeCells: 48, mobs: false, wiring: false, seed: SEED });
  const wire = attachMainline(sim.bus);
  sim.addPlayer(ME, 4.5, 4.5);
  return { sim, wire };
}

/** 采一格自然材料(世界侧成功点)并投递当帧事件。 */
function gatherOnce(sim: WorldSim): void {
  sim.setCell(10, 10, { obj: LOG });
  ok(sim.breakBlock(10, 10, ME).ok === true, '前置:这一格的自然材料真的被采掉');
  sim.tick();
}

/* ══════════════════════ ① 合成 ══════════════════════ */

test('FND310-1 ★★ CRAFT 工具成功 ⇒ 总线上恰 1 条 mainline_craft,itemId 是真产出物 201', () => {
  const { rt, sim } = makeRoom();
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.craft), 0, '前置:一条合成事件都没有');
  const r = rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE });
  ok(r.ok, `前置:合成成功(kind=${r.kind} reason=${r.reason ?? '-'})`);
  sim.advance(1);
  const recs = recordsOf(sim, MAINLINE_BUS_KIND.craft);
  eq(recs.length, 1, '★ 修前 0 条(没人调 noteCraftSuccess)');
  eq(recs[0]!.event.payload, { userId: ME, itemId: AXE }, '载荷 = 谁 + 真产出物(不是材料 101)');
  eq(recs[0]!.event.source, ME, '发出者 = 合成者');
});

test('FND310-2 CRAFT 非工具成功 ⇒ 事件照发且 itemId = 151(不是材料 101);状态机不因它推进', () => {
  const { rt, sim } = makeRoom();
  sim.setCell(10, 10, { obj: LOG });
  ok(rt.dispatchAction(ME, RoomAction.BREAK_BLOCK, { x: 10, y: 10 }).ok, '前置:采集成功');
  sim.advance(1);
  give(rt, LOG, 1);
  const r = rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: PLANK });
  ok(r.ok, `前置:合成木板成功(kind=${r.kind} reason=${r.reason ?? '-'})`);
  sim.advance(1);
  const recs = recordsOf(sim, MAINLINE_BUS_KIND.craft);
  eq(recs.length, 1, '房间只转发、不判定:非工具也推一条');
  eq(recs[0]!.event.payload, { userId: ME, itemId: PLANK }, '载荷取回执里的真产出物 151');
  eq(rt.mainlineOf(ME)?.step, 2, '「算不算第 2 步」由状态机按内容表判:木板不是工具 ⇒ 仍停在第 2 步');
});

test('FND310-3 CRAFT 缺料失败 ⇒ 一条都不发(成功点在失败分支之后)', () => {
  const { rt, sim } = makeRoom();
  give(rt, LOG, 1);
  const r = rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE });
  eq(r.ok, false, '前置:材料不足,合成被拒');
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.craft), 0, '失败不许漏出一条「好像合成了」');
});

/* ══════════════════════ ② 放置 ══════════════════════ */

test('FND310-4 ★★ PLACE_BLOCK 成功 ⇒ 总线上恰 1 条 mainline_place,载荷 objId = 101', () => {
  const { rt, sim } = makeRoom();
  give(rt, LOG, 1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.place), 0, '前置:一条放置事件都没有');
  const r = rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, { x: 12, y: 12, itemId: LOG });
  ok(r.ok, `前置:放置成功(kind=${r.kind} reason=${r.reason ?? '-'})`);
  sim.advance(1);
  const recs = recordsOf(sim, MAINLINE_BUS_KIND.place);
  eq(recs.length, 1, '★ 修前 0 条(动作层只传三参 ⇒ 世界侧 actorId 为 undefined ⇒ 不发)');
  eq(recs[0]!.event.payload, { userId: ME, objId: LOG }, '载荷 = 谁 + 放下的 objId');
});

test('FND310-5 PLACE_BLOCK 失败(该格已有物件)⇒ 不多发', () => {
  const { rt, sim } = makeRoom();
  give(rt, LOG, 2);
  ok(rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, { x: 12, y: 12, itemId: LOG }).ok, '前置:第一次放置成功');
  const again = rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, { x: 12, y: 12, itemId: LOG });
  eq(again.ok, false, '前置:同一格第二次放置被世界拒绝');
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.place), 1, '只有成功的那一次发了事件');
});

/* ══════════════════════ ①②④ 端到端 ══════════════════════ */

test('FND310-6 ★★ 经房间走线上同一条路:采集 → 合成 → 放置,mainlineOf 1 → 2 → 3 → 4', () => {
  const { rt, sim } = makeRoom();
  eq(rt.mainlineOf(ME)?.step, 1, '前置:一步没做');
  eq(rt.mainlineOf(ME)?.stepId, 'gather');

  sim.setCell(10, 10, { obj: LOG });
  ok(rt.dispatchAction(ME, RoomAction.BREAK_BLOCK, { x: 10, y: 10 }).ok, '采集成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 2, '采集后 → 第 2 步(这一段线上本来就通)');

  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  ok(rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE }).ok, '合成工具成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 3, '★ 合成工具后 → 第 3 步(修前卡在第 2 步「合成」)');
  eq(rt.mainlineOf(ME)?.stepId, 'place');

  give(rt, LOG, 1);
  ok(rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, { x: 12, y: 12, itemId: LOG }).ok, '放置成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 4, '★ 放置后 → 第 4 步(修前卡在第 3 步「建造」)');
  eq(rt.mainlineOf(ME)?.stepId, 'travel');
  eq(rt.mainlineOf(OTHER)?.step, 1, '另一个玩家没做任何事 ⇒ 不串账');
});

/* ══════════════════════ ③ 重置 / 读档 ══════════════════════ */

test('FND310-7 ★★ 重置后:玩家已有进度不被清,之后的事件仍被记账(修前:订阅随旧总线消失)', () => {
  const { sim, wire } = scene();
  gatherOnce(sim);
  eq(wire.mainlineOf(ME).step, 2, '前置:已采集,在第 2 步');

  eq(sim.resetWorld({ seed: 7 }).applied, true, '前置:世界重置真的生效');
  eq(wire.mainlineOf(ME).step, 2, '★ 已有进度没被清(不许新建一份账本)');

  sim.noteCraftSuccess(ME, AXE);
  sim.tick();
  eq(wire.mainlineOf(ME).step, 3, '★ 重置后合成事件仍被记账(修前停在 2:订阅在旧总线上)');
  const recs = recordsOf(sim, MAINLINE_BUS_KIND.craft);
  eq(recs.length, 1, '重置后总线上只有这一条');
  eq(recs[0]!.handlers, 1, '★ 这条事件只被**一个**处理器收到(不双倍记账)');
});

test('FND310-8 ★★ 重置 3 次后订阅数 = 开局订阅数、明细逐项相同,不双挂也不丢', () => {
  const { sim } = scene();
  const startCount = busOf(sim).subscriptionCount;
  const startPatterns = patterns(busOf(sim));
  eq(
    startPatterns,
    Object.values(MAINLINE_BUS_KIND).sort().join(','),
    '前置:开局订阅 = 主线六种事件各一条',
  );
  for (let i = 0; i < 3; i += 1) {
    eq(sim.resetWorld({ seed: 11 + i }).applied, true, `前置:第 ${i + 1} 次重置生效`);
    eq(busOf(sim).subscriptionCount, startCount, `★ 第 ${i + 1} 次重置后订阅总数不变(修前 0)`);
    eq(patterns(busOf(sim)), startPatterns, `第 ${i + 1} 次重置后订阅明细逐项相同(没双挂)`);
  }
});

test('FND310-9 护栏:重置前已入队未投递的事件不漏进新世代(bus.reset 要清队列)', () => {
  const { sim, wire } = scene();
  gatherOnce(sim);
  sim.noteCraftSuccess(ME, AXE);
  eq(busOf(sim).snapshot().pending, 1, '前置:合成事件已入队、尚未投递');
  eq(sim.resetWorld({ seed: 7 }).applied, true, '前置:重置生效');
  eq(busOf(sim).snapshot().pending, 0, '队列属于上一世代 ⇒ 随重置清掉');
  sim.tick();
  eq(wire.mainlineOf(ME).step, 2, '上一世代入队的合成事件没有在新世代被记账');
  eq(recordsOf(sim, MAINLINE_BUS_KIND.craft).length, 0, '投递日志也是新世代的');
});

/** 造一个「有房主 + 房间」的库(与 WS-FND-164 同款前提)。 */
function freshDb(): MemoryDb {
  const db = new MemoryDb();
  migrate(db, T0);
  createUser(db, { id: 'u_owner', displayName: 'owner', nowMs: T0 });
  createRoom(db, { id: ROOM, ownerId: 'u_owner', worldSeed: SEED, nowMs: T0 });
  return db;
}

test('FND310-10 读档路径(restoreWorldFromDb,另一个 rebuildWorld 调用点)同样保留订阅与进度', () => {
  const db = freshDb();
  const sim = createHost({ roomId: ROOM, worldSeed: SEED, sizeCells: 64, mobs: false }, db as DbLike) as unknown as WorldSim;
  sim.addPlayer(ME, 4.5, 4.5);
  const startCount = busOf(sim).subscriptionCount;
  const startPatterns = patterns(busOf(sim));
  ok(startCount >= 6, `前置:装配层挂上了主线订阅(实得 ${startCount})`);

  sim.setCell(20, 20, { obj: LOG });
  const rep = sim.saveToDb(db, ROOM, T0 + 1);
  ok(rep.chunksSaved > 0, `前置:存档写出了脏块(实得 ${rep.chunksSaved})`);
  gatherOnce(sim);
  eq(sim.mainlineOf(ME)?.step, 2, '前置:已采集,在第 2 步');

  const back = sim.restoreWorldFromDb(db, ROOM);
  eq(back.applied, true, `前置:读档真的走了 rebuildWorld(reason=${back.reason})`);
  eq(busOf(sim).subscriptionCount, startCount, '★ 读档后订阅总数不变(修前 0)');
  eq(patterns(busOf(sim)), startPatterns, '读档后订阅明细逐项相同');
  eq(sim.mainlineOf(ME)?.step, 2, '读档后玩家已有进度还在');

  sim.noteCraftSuccess(ME, AXE);
  sim.tick();
  eq(sim.mainlineOf(ME)?.step, 3, '★ 读档后合成事件仍被记账');
});

test('FND310-11 房间挂的 party_broadcast 订阅重置后仍在:每条只记一次(不丢也不双挂)', () => {
  const { rt, sim } = makeRoom();
  const room = rt as unknown as { partyBroadcastTotal: number };
  const emit = (text: string): number => {
    const t0 = room.partyBroadcastTotal;
    (sim.bus as unknown as { emit(k: string, p: Record<string, string>): void }).emit('party_broadcast', { kind: 'g310', text });
    rt.step(null);
    return room.partyBroadcastTotal - t0;
  };
  eq(emit('重置前'), 1, '前置:重置前每条记一次');
  for (let i = 0; i < 3; i += 1) {
    eq(sim.resetWorld({ seed: 21 + i }).applied, true, `前置:第 ${i + 1} 次重置生效`);
    rt.step(null);
    rt.step(null);
    eq(emit(`重置后 ${i + 1}`), 1, `★ 第 ${i + 1} 次重置后仍记一次(修前 0:房间的 worldBusAttached 已是 true,不会重挂)`);
  }
});

/* ══════════════════════ ④ 读口 ══════════════════════ */

test('FND310-12 mainlineOf:成员得视图;非成员 / 宿主无读口 / 未挂账本 ⇒ null;玩家互不串', () => {
  const { rt, sim } = makeRoom();
  eq(rt.mainlineOf(ME), { step: 1, stepId: 'gather', done: false, progress: 0 }, '成员:新玩家一步没做');
  eq(rt.mainlineOf('ghost'), null, '非成员 ⇒ null(不给外人看,也不替他编造「第 1 步」)');

  sim.setCell(10, 10, { obj: LOG });
  ok(rt.dispatchAction(ME, RoomAction.BREAK_BLOCK, { x: 10, y: 10 }).ok, '前置:p1 采集成功');
  sim.advance(1);
  eq(rt.mainlineOf(ME)?.step, 2, 'p1 推进了');
  eq(rt.mainlineOf(OTHER)?.step, 1, 'p2 没动:按玩家分账');

  /* 宿主没有读口(老世界源):用原型链造一个把 mainlineOf 遮成 undefined 的宿主,房间必须回 null 而不是抛错。 */
  const holder = rt as unknown as { worldSaveHost: unknown };
  const real = holder.worldSaveHost;
  holder.worldSaveHost = Object.create(real as object, { mainlineOf: { value: undefined } });
  eq(rt.mainlineOf(ME), null, '宿主缺读口 ⇒ null(如实「读不了」)');
  holder.worldSaveHost = real;
  eq(rt.mainlineOf(ME)?.step, 2, '还原后读口恢复');

  /* 世界没挂账本(没经 createHost 装配的手搓世界,或被摘掉;这里用摘掉模拟):世界回 null,房间原样透出。 */
  sim.attachMainlineView(null);
  eq(sim.mainlineOf(ME), null, '未挂账本 ⇒ 世界侧 null');
  eq(rt.mainlineOf(ME), null, '未挂账本 ⇒ 房间侧 null,不编造「第 1 步」');
});

/* ══════════════════════ ① 两道守卫 / ③④ 整体不双挂 ══════════════════════ */

test('FND310-13 宿主没有 noteCraftSuccess(老世界源)或没有世界源 ⇒ CRAFT 照常成功、不抛、不推事件', () => {
  const { rt, sim } = makeRoom();
  const holder = rt as unknown as { worldSaveHost: unknown };
  const real = holder.worldSaveHost;

  /* A 宿主存在但缺这个可选方法:用原型链把它遮成 undefined(与 FND310-12 同一手法)。 */
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  holder.worldSaveHost = Object.create(real as object, { noteCraftSuccess: { value: undefined } });
  const a = rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE });
  holder.worldSaveHost = real;
  ok(a.ok, `★ 宿主缺 noteCraftSuccess 时合成仍成功(kind=${a.kind} reason=${a.reason ?? '-'};去掉 typeof 守卫会抛 TypeError)`);
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.craft), 0, 'A 没有方法可调 ⇒ 不假装推过');

  /* B 房间没有世界源(`host === null`):合成不依赖世界,照常成功。 */
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  holder.worldSaveHost = null;
  const b = rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE });
  holder.worldSaveHost = real;
  ok(b.ok, `★ 没有世界源时合成仍成功(kind=${b.kind} reason=${b.reason ?? '-'};去掉 host !== null 守卫会抛 TypeError)`);
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.craft), 0, 'B 没有世界 ⇒ 没有总线可推');

  /* C 还原后恢复:同一套守卫放行时事件照发。 */
  give(rt, LOG, 2);
  give(rt, MAT_B, 2);
  ok(rt.dispatchAction(ME, RoomAction.CRAFT, { itemId: AXE }).ok, '还原后合成成功');
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.craft), 1, '还原后事件照发(守卫没有把正常路径也挡掉)');
});

test('FND310-14 ★★ 装配出来的房间:订阅 = 主线六条 + party_broadcast + story_boss_witness 各一条;重置 3 次逐项相同;重置后一次采集只被 1 个处理器收到', () => {
  const { rt, sim } = makeRoom();
  const expected = [...Object.values(MAINLINE_BUS_KIND), 'party_broadcast', 'story_boss_witness'].sort().join(',');
  eq(patterns(busOf(sim)), expected, '前置:开局订阅明细(装配层只挂一次主线订阅器,房间只挂一次播报,装配层只挂一次章末 Boss 见证订阅)');
  const startCount = busOf(sim).subscriptionCount;
  eq(startCount, 8, '前置:开局订阅总数 8');

  for (let i = 0; i < 3; i += 1) {
    eq(sim.resetWorld({ seed: 31 + i }).applied, true, `前置:第 ${i + 1} 次重置生效`);
    rt.step(null);
    rt.step(null);
    eq(busOf(sim).subscriptionCount, startCount, `★ 第 ${i + 1} 次重置(并推 2 帧)后订阅总数 = 开局(修前 0;重订阅写坏会 > 8)`);
    eq(patterns(busOf(sim)), expected, `第 ${i + 1} 次重置后订阅明细逐项相同`);
  }

  sim.setCell(10, 10, { obj: LOG });
  ok(rt.dispatchAction(ME, RoomAction.BREAK_BLOCK, { x: 10, y: 10 }).ok, '前置:重置后采集成功');
  sim.advance(1);
  const recs = recordsOf(sim, MAINLINE_BUS_KIND.gather);
  eq(recs.length, 1, '重置后总线上只有这一条采集事件(日志属于新世代)');
  eq(recs[0]!.handlers, 1, '★ 这条事件只被 1 个处理器收到(双挂订阅器会是 2)');
  eq(rt.mainlineOf(ME)?.step, 2, '重置后采集仍被记账:第 1 步 → 第 2 步');
});

test('FND310-15 玩家放置不能把另一名玩家挤走，失败不扣料、不写格也不推进主线', () => {
  const {rt,sim} = makeRoom();
  give(rt, LOG, 1);
  sim.addPlayer(OTHER, 12.5, 11.7);
  const target = {x:12, y:12, itemId:LOG};
  const denied = rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, target);
  ok(!denied.ok && denied.kind === 'INVALID' && denied.reason?.includes('压到') === true, '拒绝边缘相交');
  eq(rt.authoritativeItemCount(ME, LOG), 1, '拒绝后背包不变');
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.place), 0, '没有放置事件');
  sim.addPlayer(OTHER, 12.5, 11.5);
  ok(rt.dispatchAction(ME, RoomAction.PLACE_BLOCK, target).ok, '让出足够空间后原格仍可放');
  eq(rt.authoritativeItemCount(ME, LOG), 0, '成功只扣一件');
  sim.advance(1);
  eq(sim.bus.countOf(MAINLINE_BUS_KIND.place), 1, '只记成功一次');
});

test('FND310-16 原生预检与署名写格都查实心物件的真实半径，角外、相切与软物件照常', () => {
  const sim = new WorldSim({sizeCells:24,mobs:false,wiring:false});
  sim.addPlayer(ME, 11.8, 11.8);
  const body = sim.physics.bodies.get(ME)!;
  const check = (obj: number, allowed: boolean, what: string) => {
    eq(sim.blockPlacementError(12,12,obj) === null, allowed, what + ' 扣料前');
    eq(sim.placeBlock(12,12,obj,ME).ok, allowed, what + ' 写格前');
    eq(sim.blockAt(12,12), allowed ? obj : 0, what + ' 写入结果');
    if (allowed) sim.setCell(12,12,{obj:0});
  };
  check(LOG,false,'本人圆面压到斜角');
  body.x=11.74;body.y=11.74;
  check(LOG,true,'包围盒相交但圆面未进格');
  body.x=11.5;body.y=12.5;body.radius=.5;
  check(LOG,true,'精确相切');
  body.x=11.55;
  check(LOG,false,'实际半径比默认玩家大');
  check(517,true,'非阻挡物仅相邻');
  body.x=12.5;
  check(517,false,'非阻挡物仍守原中心占位');
});

report('WS-FND-310');

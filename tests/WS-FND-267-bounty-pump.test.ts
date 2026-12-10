/**
 * WS-FND-267 · 悬赏板的世界挂钩(`WorldSim.attachBounty` / `bountyBoardPort` / tick 里的一行)。
 *
 * 守的是编排层与玩法层的边界:`world_sim.ts` 只声明结构化的 `BountyHook`(与 `NpcLiveHook` 同构),
 * 不 import `quests/`;实现由装配层(`index.ts`)造出来再挂上。这里只验钩子本身:
 *   1. 没挂钩 ⇒ `bountyBoardPort()` 为 null(动作层据此回 NOT_IMPLEMENTED);挂了 ⇒ 原样返回钩子的 host;摘掉 ⇒ 又是 null;
 *   2. `sim.tick()` 每拍恰好调钩子的 `tick()` 一次;没挂 / 摘掉后一次也不调;
 *   3. 钩子在居民 tick 之后(同一拍里居民先动、悬赏泵后跑),顺序不许反。
 *   4..23 验泵本体(`quests/bounty_pump.ts`)与 `index.ts` 装配:首拍发布、节流与封顶、到期退款守恒、重启首拍就扫、故障隔离、
 *     不嵌套 atomic、代码里没有墙钟与随机,`index.ts` 用墙钟口径装配(不是居民内核自己数的 clockMs)、真装配共库、
 *     小数时钟、两道节流闸、孤儿单;18..23 是改坏验证后追加的:周期设计值钉字面量、故障告警节流、skipped 累计、
 *     stats() 是快照、种子进提案器、`index.ts` 的种子来自世界种子(23 是源码钉,不是行为判据)。
 *
 * 编号说明:方案(`plan_bounty_board.md`)里写的是 264,但 264 已被「提案器」占用,悬赏车道统一顺延 +3。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-267-bounty-pump.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { assemble } from '../server/src/index.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import type { BountyBoardPort, BountyHostPort } from '../server/src/npc/bounty_port.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import { BOUNTY_TTL_MS, MAX_OPEN_PER_ROOM, MIN_POST_GAP_MS } from '../server/src/quests/bounty_proposer.ts';
import { EXPIRE_EVERY_MS, createBountyService } from '../server/src/quests/bounty_pump.ts';

/** 一个什么都不做的板端口:本套件只关心挂钩,不关心板的行为。 */
function nullBoard(): BountyBoardPort {
  return {
    list: () => [],
    accept: () => ({ ok: false, reason: 'QUEST_NOT_FOUND' }),
    turnIn: () => ({ ok: false, reason: 'QUEST_NOT_FOUND' }),
    issuerOf: () => null,
  };
}

function hostPort(): BountyHostPort {
  return { board: nullBoard(), nowMs: () => 1_000 };
}

test('FND267-1 bountyBoardPort():没挂 ⇒ null;挂了 ⇒ 原样返回钩子的 host;摘掉 ⇒ 又是 null', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  eq(sim.bountyBoardPort(), null, '没挂悬赏钩子 ⇒ null');
  const host = hostPort();
  sim.attachBounty({ host, tick: () => undefined });
  ok(sim.bountyBoardPort() === host, '挂了 ⇒ 原样返回钩子的 host(同一个对象,不拷贝)');
  sim.attachBounty(null);
  eq(sim.bountyBoardPort(), null, '摘掉之后 ⇒ null');
});

test('FND267-2 sim.tick() 每拍恰好调一次钩子的 tick();没挂 / 摘掉后一次也不调', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  let n = 0;
  const hook = { host: hostPort(), tick: (): void => { n += 1; } };
  sim.tick();
  eq(n, 0, '没挂时 tick 不调');
  sim.attachBounty(hook);
  sim.tick();
  eq(n, 1, '挂上后一拍调 1 次');
  sim.tick();
  sim.tick();
  eq(n, 3, '三拍共 3 次(不是每拍多调,也不是按慢帧才调)');
  sim.attachBounty(null);
  sim.tick();
  eq(n, 3, '摘掉后不再调');
});

test('FND267-3 同一拍里居民 tick 先、悬赏 tick 后(泵可能读居民库存,顺序反了会读到上一拍的库)', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  const order: string[] = [];
  sim.attachNpcLive({
    tick: () => { order.push('npc'); },
    wirePositions: () => [],
    nearestWire: () => null,
    engage: () => false,
  });
  sim.attachBounty({ host: hostPort(), tick: () => { order.push('bounty'); } });
  sim.tick();
  eq(order, ['npc', 'bounty'], '一拍内的调用顺序');
});

/* ── 泵本体(`quests/bounty_pump.ts`):夹具照方案,居民与库存都在内存库里 ── */
const ROOM = 'r1';
const T0 = 1_000_000;
const PLANK = 151; // 精刨松木板 16
const NPCS = ['npc_a', 'npc_b', 'npc_c', 'npc_d'];

function npcRow(npcId: string, level: number, roomId: string): NpcRow {
  return {
    npcId, roomId, name: npcId, stage: 'ADULT', level, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

function world(): LivingWorldStore {
  const store = createMemoryLivingWorldStore();
  for (const id of NPCS) {
    store.upsertNpc(npcRow(id, 20, ROOM));
    store.adjustNpcItem(id, PLANK, 10);
  }
  return store;
}

/** 全房 PLANK 总量:四个人的库存 + 他们名下全部托管。守恒就是这个数不变。 */
function totalPlank(store: LivingWorldStore): number {
  let n = 0;
  for (const id of NPCS) for (const st of store.npcItems(id)) if (st.itemId === PLANK) n += st.count;
  for (const q of store.listQuests(ROOM)) {
    const e = store.getEscrowByQuest(q.questId);
    if (e) for (const st of e.items) if (st.itemId === PLANK) n += st.count;
  }
  return n;
}

const rig = (): { store: LivingWorldStore; clock: { now: number }; svc: ReturnType<typeof createBountyService> } => {
  const store = world();
  const clock = { now: T0 };
  return { store, clock, svc: createBountyService(store, ROOM, 7, () => clock.now) };
};

test('FND267-4 首次 tick 就发布一张;板端口与时钟口径来自同一处', () => {
  const { store, clock, svc } = rig();
  svc.tick();
  eq(store.listQuests(ROOM, 'POSTED').length, 1);
  eq(svc.stats().posted, 1);
  eq(svc.host.nowMs(), clock.now, '动作层读到的时钟就是泵用的时钟');
  eq(svc.host.board.list('p1', 1, clock.now).length, 1, '板上看得到');
});

test('FND267-5 节流:同刻与间隔不足不重复发布,间隔够了才发下一张;全房封顶', () => {
  const { store, clock, svc } = rig();
  for (let i = 0; i < 5; i += 1) svc.tick();
  eq(store.listQuests(ROOM).length, 1, '同一毫秒连 tick 5 次只发 1 张');
  clock.now = T0 + MIN_POST_GAP_MS - 1;
  svc.tick();
  eq(store.listQuests(ROOM).length, 1, '差 1 毫秒不发');
  clock.now = T0 + MIN_POST_GAP_MS;
  svc.tick();
  eq(store.listQuests(ROOM).length, 2, '间隔够了发第 2 张');
  for (let i = 2; i <= MAX_OPEN_PER_ROOM + 1; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    svc.tick();
  }
  eq(store.listQuests(ROOM, 'POSTED').length, MAX_OPEN_PER_ROOM, '全房未结单封顶');
});

test('FND267-6 到期:单被关成 EXPIRED、托管退回、全房 PLANK 总量不变', () => {
  const { store, clock, svc } = rig();
  eq(totalPlank(store), 40);
  svc.tick();
  const first = store.listQuests(ROOM)[0]!;
  eq(first.status, 'POSTED');
  ok(store.getEscrowByQuest(first.questId), '发布后有托管');
  eq(totalPlank(store), 40, '发布后总量不变');
  clock.now = (first.expiresAt ?? 0) + EXPIRE_EVERY_MS;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'EXPIRED');
  ok(!store.getEscrowByQuest(first.questId), '托管已释放');
  ok(svc.stats().expired >= 1, `expired 计数:${JSON.stringify(svc.stats())}`);
  eq(totalPlank(store), 40, '到期退款后总量不变(不多不少)');
});

test('FND267-7 重启:新实例的第一次 tick 就扫到期,不靠上一个实例的内存计时器', () => {
  const store = world();
  const before = createBountyService(store, ROOM, 7, () => T0);
  before.tick();
  const q = store.listQuests(ROOM)[0]!;
  eq(q.expiresAt, T0 + BOUNTY_TTL_MS);
  const after = createBountyService(store, ROOM, 7, () => T0 + BOUNTY_TTL_MS + 1);
  after.tick();
  eq(store.getQuest(q.questId)?.status, 'EXPIRED', '重启后第一拍就清掉到期单');
  eq(totalPlank(store), 40);
});

test('FND267-8 故障隔离:库抛错不冒泡、计数、之后恢复', () => {
  const store = world();
  let failLeft = 3;
  const flaky: LivingWorldStore = {
    ...store,
    listQuests: (room, status) => {
      if (failLeft > 0) { failLeft -= 1; throw new Error('DISK_FULL'); }
      return store.listQuests(room, status);
    },
  };
  const clock = { now: T0 };
  const svc = createBountyService(flaky, ROOM, 7, () => clock.now);
  svc.tick();
  ok(svc.stats().errors >= 1, '错误被计数');
  eq(svc.stats().lastError?.includes('DISK_FULL'), true, 'lastError 要带原因');
  eq(store.listQuests(ROOM).length, 0, '故障期间一张都没发');
  for (let i = 1; i <= 4; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    svc.tick();
  }
  ok(store.listQuests(ROOM).length >= 1, '库恢复后又开始发布');
});

test('FND267-9 不嵌套:泵自己的写入从不在别的 atomic 里再开 atomic,且 tick 进入时不在 atomic 里', () => {
  const store = world();
  let depth = 0;
  let maxDepth = 0;
  const probe: LivingWorldStore = {
    ...store,
    atomic: <T>(fn: () => T): T => {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
      try { return store.atomic(fn); } finally { depth -= 1; }
    },
  };
  const clock = { now: T0 };
  const svc = createBountyService(probe, ROOM, 7, () => clock.now);
  for (let i = 0; i < 6; i += 1) {
    clock.now = T0 + i * MIN_POST_GAP_MS;
    eq(depth, 0, 'tick 进入时必须不在任何 atomic 里');
    svc.tick();
  }
  ok(maxDepth >= 1, '夹具前提:确实用到了 atomic');
  eq(maxDepth, 1, 'atomic 从未嵌套');
});

test('FND267-10 代码里没有墙钟与随机;index.ts 注入墙钟口径而不是居民内核的 clockMs', () => {
  const strip = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  const pump = strip(readFileSync(new URL('../server/src/quests/bounty_pump.ts', import.meta.url), 'utf8'));
  for (const banned of [/Date\.now/, /Math\.random/, /new Date\(/, /performance\.now/, /clockMs/]) {
    ok(!banned.test(pump), `bounty_pump.ts 的代码里出现 ${banned}`);
  }
  const index = strip(readFileSync(new URL('../server/src/index.ts', import.meta.url), 'utf8'));
  ok(/attachBounty\(\s*createBountyService\([\s\S]*?deps\.clock\?\.nowMs\(\) \?\? Date\.now\(\)/.test(index),
    'index.ts 必须用 deps.clock?.nowMs() ?? Date.now() 装配悬赏服务(与惰性居民库同口径)');
  ok(!/createBountyService\([^)]*clockMs/.test(index), '不许把居民内核自己数的 clockMs 当悬赏时钟');
});

/* ── 真装配:`assemble()` 是本仓唯一被断言覆盖的装配入口,测试手动 `attachBounty` 绕过了它,所以这里走真入口 ── */
test('FND267-11 真装配:主世界的 host 有悬赏端口;设计图 / 空世界没有(动作层据此回 NOT_IMPLEMENTED)', () => {
  const main = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const mainSim = main.host as unknown as WorldSim;
  const port = mainSim.bountyBoardPort();
  ok(port !== null, '主世界装配后 bountyBoardPort() 必须非空(否则悬赏动作永远 NOT_IMPLEMENTED)');
  ok(Array.isArray(port?.board.list('p1', 1, port.nowMs())), '板端口能列(不抛)');
  const plain = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 32 });
  eq((plain.host as unknown as WorldSim).bountyBoardPort(), null, '非主世界不挂悬赏板(居民也只在主世界活)');
});

test('FND267-12 真装配:悬赏时钟来自注入的 deps.clock(墙钟口径),主世界跑几秒不抛、板端口始终可用', () => {
  const clock = { now: 5_000_000 };
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null, clock: { nowMs: () => clock.now } });
  const sim = a.host as unknown as WorldSim;
  eq(sim.bountyBoardPort()?.nowMs(), 5_000_000, '端口时钟 = 注入的 deps.clock');
  clock.now = 5_000_000 + 123_456;
  eq(sim.bountyBoardPort()?.nowMs(), 5_000_000 + 123_456, '端口时钟跟着注入的时钟走(不是装配时冻结的一个值)');
  a.runtime.join({ userId: 'p1' });
  let prev: ReturnType<typeof a.runtime.cloneState> | null = null;
  for (let i = 0; i < 32 * 3; i += 1) { a.runtime.step(prev); prev = a.runtime.cloneState(); }
  ok(sim.bountyBoardPort() !== null, '跑 3 秒后端口仍在');
});

test('FND267-13 小数毫秒时钟:泵取整后再交给内核(内核要求安全整数),不抛、不计错、照常发布', () => {
  const store = world();
  const svc = createBountyService(store, ROOM, 7, () => T0 + 0.5);
  svc.tick();
  eq(svc.stats().errors, 0, `小数时钟不该触发内核的 BAD_NOW:${JSON.stringify(svc.stats())}`);
  eq(svc.stats().posted, 1, '照常发布');
  ok(Number.isSafeInteger(svc.host.nowMs()), '交给动作层的时钟也是整数');
});

test('FND267-14 到期扫描每 EXPIRE_EVERY_MS 一次:两次扫描之间到期的单要等下一次扫描,不是每拍都扫', () => {
  const { store, clock, svc } = rig();
  svc.tick();
  const first = store.listQuests(ROOM)[0]!;
  const due = first.expiresAt ?? 0;
  clock.now = due - 10_000;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'POSTED', '前提:这一拍扫了,但还没到期');
  clock.now = due + 1;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'POSTED', '距上次扫描才 10 秒:本拍不扫,到期单要等一等(每拍都扫会在这里红)');
  clock.now = due - 10_000 + EXPIRE_EVERY_MS;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'EXPIRED', '满一个扫描周期就必须清掉(周期被拉长会在这里红)');
});

test('FND267-16 泵自己的两道闸:同一毫秒连 tick 5 次,提案器只被问 1 次、到期只扫 1 轮(提案器内部的 GAP 会遮住泵的闸,所以数调用而不是数发布)', () => {
  const store = world();
  /* qfix 之后提案器与到期扫描读库的形状一样(都是带 status 的 listQuests),不能再按「有没有 status 参数」分两道闸;
     改按调用栈里的函数名归属:栈上有 expireDue 的算到期扫描,有 proposeOne 的算提案器。
     函数改名会让归属落空,下面两条夹具前提(首拍两边都 >= 1)会先红,不会悄悄变成空转。 */
  let scans = 0;
  let asks = 0;
  const prevStackLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = 64;
  const counting: LivingWorldStore = {
    ...store,
    listQuests: (room, status) => {
      const stack = new Error().stack ?? '';
      if (stack.includes('expireDue')) scans += 1;
      else if (stack.includes('proposeOne')) asks += 1;
      return store.listQuests(room, status);
    },
  };
  const svc = createBountyService(counting, ROOM, 7, () => T0);
  let asksAfterFirst = 0;
  let scansAfterFirst = 0;
  try {
    svc.tick();
    /* 差分而不是绝对值:发布一张单内部也会读库,所以只比「首拍之后」的增量。 */
    asksAfterFirst = asks;
    scansAfterFirst = scans;
    for (let i = 0; i < 4; i += 1) svc.tick();
  } finally {
    Error.stackTraceLimit = prevStackLimit;
  }
  ok(asksAfterFirst >= 1, '夹具前提:首拍提案器确实读了库');
  ok(scansAfterFirst >= 1, '夹具前提:首拍到期扫描确实读了库');
  eq(asks, asksAfterFirst, '同一毫秒再 tick 4 次:提案器一次都不该再被问(泵的提案闸被去掉,这里每拍至少多读 1 次)');
  eq(scans, scansAfterFirst, '同一毫秒再 tick 4 次:到期一轮都不该再扫(泵的到期闸被去掉会多读)');
  eq(svc.stats().skipped, {}, '被泵挡在门外的拍不会出现在提案器的跳过计数里');
});

test('FND267-17 孤儿单:托管丢失的到期单只能关单,泵累计 orphaned 并 warn 点名,不计入 expired,不冒泡', () => {
  const { store, clock, svc } = rig();
  svc.tick();
  const q = store.listQuests(ROOM)[0]!;
  const escrow = store.getEscrowByQuest(q.questId);
  ok(escrow !== null, '前提:发布后有托管');
  store.deleteEscrow(escrow!.escrowId);
  clock.now = (q.expiresAt ?? 0) + EXPIRE_EVERY_MS;
  const warns: string[] = [];
  const realWarn = console.warn;
  console.warn = (...a: unknown[]): void => { warns.push(a.map(String).join(' ')); };
  try {
    svc.tick();
  } finally {
    console.warn = realWarn;
  }
  eq(svc.stats().orphaned, 1, 'orphaned 计数');
  eq(svc.stats().expired, 0, '孤儿单没有退款,不能算进 expired');
  eq(svc.stats().errors, 0, '孤儿是数据异常,不是被隔离的异常');
  eq(store.getQuest(q.questId)?.status, 'EXPIRED', '单仍被关掉(板上不能留一张永远不到期的单)');
  ok(warns.some((w) => w.includes(q.questId)), `warn 必须点名孤儿单 ${q.questId}:${JSON.stringify(warns)}`);
});

test('FND267-15 真装配:泵与居民共用同一个库 —— 主世界模拟几分钟后,板上出现的单来自名册里的居民', () => {
  const clock = { now: 10_000_000 };
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null, clock: { nowMs: () => clock.now } });
  const sim = a.host as unknown as WorldSim;
  a.runtime.join({ userId: 'p1' });
  let prev: ReturnType<typeof a.runtime.cloneState> | null = null;
  const TICKS_PER_S = 32;
  let rows: ReturnType<BountyBoardPort['list']> = [];
  for (let s = 0; s < 240 && rows.length === 0; s += 1) {
    for (let i = 0; i < TICKS_PER_S; i += 1) {
      clock.now += 1000 / TICKS_PER_S;
      a.runtime.step(prev);
      prev = a.runtime.cloneState();
    }
    const port = sim.bountyBoardPort()!;
    rows = port.board.list('p1', 20, port.nowMs());
  }
  ok(rows.length >= 1, '模拟 240 秒内板上必须出现悬赏(泵若读的是另一个空库,没有发布者,永远是空板)');
  const ids = new Set(OVERWORLD_NPCS.map((n) => n.id));
  for (const r of rows) ok(ids.has(r.issuerNpcId), `发布者 ${r.issuerNpcId} 不在居民名册里`);
});

/* ── 改坏验证后追加(P01 / P13 / P18 / P19 / P25 / P31 存活):只追加,旧断言一条没动 ── */
test('FND267-18 到期扫描周期钉字面量 30 秒:满 30_000 毫秒才扫、差 1 毫秒不扫(旧判据全用导入的常量,常量被悄悄改大时整体跟着改,抓不住)', () => {
  eq(EXPIRE_EVERY_MS, 30_000, '设计值是 30 秒');
  const { store, clock, svc } = rig();
  svc.tick();
  const first = store.listQuests(ROOM)[0]!;
  const due = first.expiresAt ?? 0;
  const scanAt = due - 5_000;
  clock.now = scanAt;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'POSTED', '前提:这一拍扫了,但还没到期');
  clock.now = scanAt + 29_999;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'POSTED', '距上次扫描 29_999 毫秒:不扫');
  clock.now = scanAt + 30_000;
  svc.tick();
  eq(store.getQuest(first.questId)?.status, 'EXPIRED', '距上次扫描满 30_000 毫秒:必须扫(周期被拉长到分钟级会在这里红)');
});

test('FND267-19 故障告警节流:库一直坏时 warn 只在第 1 次与每 20 次各打一条(每次都打会刷屏),计数照常累计', () => {
  const store = world();
  const broken: LivingWorldStore = {
    ...store,
    listQuests: () => { throw new Error('DISK_FULL'); },
  };
  const clock = { now: T0 };
  const svc = createBountyService(broken, ROOM, 7, () => clock.now);
  const warns: string[] = [];
  const realWarn = console.warn;
  console.warn = (...a: unknown[]): void => { warns.push(a.map(String).join(' ')); };
  try {
    /* 每拍间隔 ≥ 提案间隔,到期闸与提案闸同拍都开:每拍 2 次错误,10 拍共 20 次。 */
    for (let i = 0; i < 10; i += 1) {
      clock.now = T0 + i * MIN_POST_GAP_MS;
      svc.tick();
    }
  } finally {
    console.warn = realWarn;
  }
  eq(svc.stats().errors, 20, '每次被隔离的异常都计数');
  eq(warns.length, 2, `warn 只在第 1 次与第 20 次打:${JSON.stringify(warns)}`);
  ok(warns.every((w) => w.includes('DISK_FULL')), 'warn 要带原因');
});

test('FND267-20 skipped 累计:提案器没发出单时按原因计数(库里没有居民 ⇒ NO_ISSUER),不记进 posted / errors', () => {
  const empty = createMemoryLivingWorldStore();
  const clock = { now: T0 };
  const svc = createBountyService(empty, ROOM, 7, () => clock.now);
  svc.tick();
  clock.now = T0 + MIN_POST_GAP_MS;
  svc.tick();
  eq(svc.stats().skipped, { NO_ISSUER: 2 }, '两次被提案器跳过,原因计数各 +1');
  eq(svc.stats().posted, 0, '没发出单');
  eq(svc.stats().errors, 0, '跳过不是故障');
});

test('FND267-21 stats() 是快照:调用方改它,不影响泵自己的计数', () => {
  const { svc } = rig();
  svc.tick();
  const snap = svc.stats();
  eq(snap.posted, 1, '前提:首拍发布了一张');
  snap.posted = 999;
  snap.skipped.HACK = 5;
  eq(svc.stats().posted, 1, '改快照的 posted 不得穿透到泵的计数');
  eq(svc.stats().skipped, {}, '改快照的 skipped 不得穿透到泵的计数');
});

test('FND267-22 种子真的进了提案器:不同种子发出不同的单,同种子逐位相同', () => {
  const sig = (seed: number): string => {
    const store = world();
    const svc = createBountyService(store, ROOM, seed, () => T0);
    svc.tick();
    const q = store.listQuests(ROOM)[0];
    ok(q !== undefined, `种子 ${seed} 首拍没发出单`);
    return JSON.stringify([q!.issuerNpcId, q!.objectives, q!.rewards]);
  };
  const sigs = [1, 2, 3, 4, 5, 6, 7, 8].map(sig);
  ok(new Set(sigs).size > 1, '八个种子发出的单必须不全相同(种子被固定成常量时只会有一种)');
  eq(sig(7), sig(7), '同种子同世界逐位相同(确定性)');
});

test('FND267-23 源码钉:index.ts 的悬赏种子来自世界种子(不是行为判据:真装配下居民随机流也随种子变,行为上隔离不出这一处,所以钉文本)', () => {
  const strip = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  const index = strip(readFileSync(new URL('../server/src/index.ts', import.meta.url), 'utf8'));
  ok(/createBountyService\(\s*live\.livingStore\(\),\s*roomId,\s*\(sim\.worldSeed \^ 0x[0-9a-f]+\) >>> 0,/.test(index),
    'index.ts 必须把 (sim.worldSeed ^ 常量) >>> 0 作为悬赏种子(固定成 0 会让所有世界的悬赏流相同)');
});

report('WS-FND-267');

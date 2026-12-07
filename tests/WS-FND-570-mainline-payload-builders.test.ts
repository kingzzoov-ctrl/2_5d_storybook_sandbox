/**
 * WS-FND-570 · 主线六个负载构造器的形状与端到端推进(b4 覆盖缺口 #1)。
 *
 * 缺口:`quests/mainline_wiring.ts` 的六个负载构造器(`gatherPayload` / `craftPayload` / `placePayload` /
 * `enterRegionPayload` / `killPayload` / `bossProgressPayload`)在全部套件里零提及。生产里发事件的一端
 * (`world_sim.ts`)与收事件的一端(`eventOf`)靠「键名」对齐;键名漂开时事件照发、订阅照收,
 * 但 `eventOf` 读不到字段 ⇒ 返回 `null` ⇒ 主线卡在某一步,没有任何东西报错。
 * `WS-FND-189` 钉的是世界侧成功点的接线,`WS-FND-310` 钉的是订阅条数,都不钉构造器本身。
 *
 * 判据:
 *   1 六个构造器的键名与键序固定,值原样带出
 *   2 六条事件种类串两两不同,且都带 `mainline_` 前缀(通配订阅 `mainline_*` 能一次全收)
 *   3 ★ 每一步单独验:账本停在第 k 步,用构造器造的事件发一次 ⇒ 恰好推进到 k+1
 *   4 ★ 六步连发:同一条真总线 + 真订阅器,依次发六条 ⇒ 完成 6 步
 *   5 对照:同一步用键名写错的负载 ⇒ 不推进(证明 3 里的推进是构造器的键名对上了,不是订阅器放行了一切)
 *   6 userId 为空 / 非字符串的负载 ⇒ 不建账
 *
 * 取样 id 取自 `WS-FND-189` 已钉住的冻结表事实(101 自然材料、201 工具、305 地砖、camp 区、mob_boar、boss_jelly_king)。
 * 测试回调全部同步(harness 的 `test()` 不等待 async)。
 *
 * 运行:`node tests/WS-FND-570-mainline-payload-builders.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { EventBus } from '../server/src/events/bus.ts';
import { MAINLINE_STEP_COUNT } from '../server/src/quests/mainline.ts';
import {
  MAINLINE_BUS_KIND,
  attachMainline,
  bossProgressPayload,
  craftPayload,
  enterRegionPayload,
  gatherPayload,
  killPayload,
  placePayload,
} from '../server/src/quests/mainline_wiring.ts';

const U = 'u_p570';
const NAT_WOOD = 101;
const TOOL_AXE = 201;
const FLOOR_BRICK = 305;
const REGION_CAMP = 'camp';
const MOB_BOAR = 'mob_boar';
const BOSS_JELLY = 'boss_jelly_king';

type Payload = Record<string, number | string | boolean>;

/** 六步各自「用构造器造的」事件,下标 = 该事件应当推进的那一步(0 起)。 */
const STEP_EVENTS: readonly { kind: string; make: (userId: string) => Payload }[] = [
  { kind: MAINLINE_BUS_KIND.gather, make: (u) => gatherPayload(u, NAT_WOOD, 1) },
  { kind: MAINLINE_BUS_KIND.craft, make: (u) => craftPayload(u, TOOL_AXE) },
  { kind: MAINLINE_BUS_KIND.place, make: (u) => placePayload(u, FLOOR_BRICK) },
  { kind: MAINLINE_BUS_KIND.enterRegion, make: (u) => enterRegionPayload(u, REGION_CAMP) },
  { kind: MAINLINE_BUS_KIND.kill, make: (u) => killPayload(u, MOB_BOAR) },
  { kind: MAINLINE_BUS_KIND.bossProgress, make: (u) => bossProgressPayload(u, BOSS_JELLY, 0.3) },
];

/** 同一份取样的「键名写错」版本:字段齐全、只有某一个键名不对。 */
const WRONG_KEY_EVENTS: readonly { kind: string; payload: Payload }[] = [
  { kind: MAINLINE_BUS_KIND.gather, payload: { userId: U, item: NAT_WOOD, count: 1 } },
  { kind: MAINLINE_BUS_KIND.craft, payload: { userId: U, item: TOOL_AXE } },
  { kind: MAINLINE_BUS_KIND.place, payload: { userId: U, id: FLOOR_BRICK } },
  { kind: MAINLINE_BUS_KIND.enterRegion, payload: { userId: U, region: REGION_CAMP } },
  { kind: MAINLINE_BUS_KIND.kill, payload: { userId: U, mob: MOB_BOAR } },
  { kind: MAINLINE_BUS_KIND.bossProgress, payload: { userId: U, bossId: BOSS_JELLY, ratio: 0.3 } },
];

function scene(): { bus: EventBus; wire: ReturnType<typeof attachMainline> } {
  const bus = new EventBus();
  const wire = attachMainline(bus);
  return { bus, wire };
}

/** 发一条并投递(生产里是 `WorldSim.tick()` 每帧 `drain()` 一次)。 */
function emitAndDeliver(bus: EventBus, kind: string, payload: Payload): void {
  bus.emit(kind, payload, U);
  bus.drain();
}

test('FND570-1 六个负载构造器:键名与键序固定,值原样带出', () => {
  const g = gatherPayload('u', 101, 3);
  eq(Object.keys(g), ['userId', 'itemId', 'count'], 'gather 键序');
  eq(g, { userId: 'u', itemId: 101, count: 3 }, 'gather 值');
  const c = craftPayload('u', 201);
  eq(Object.keys(c), ['userId', 'itemId'], 'craft 键序');
  eq(c, { userId: 'u', itemId: 201 }, 'craft 值');
  const p = placePayload('u', 305);
  eq(Object.keys(p), ['userId', 'objId'], 'place 键序');
  eq(p, { userId: 'u', objId: 305 }, 'place 值');
  const r = enterRegionPayload('u', 'camp');
  eq(Object.keys(r), ['userId', 'regionId'], 'enterRegion 键序');
  eq(r, { userId: 'u', regionId: 'camp' }, 'enterRegion 值');
  const k = killPayload('u', 'mob_boar');
  eq(Object.keys(k), ['userId', 'mobId'], 'kill 键序');
  eq(k, { userId: 'u', mobId: 'mob_boar' }, 'kill 值');
  const b = bossProgressPayload('u', 'boss_jelly_king', 0.25);
  eq(Object.keys(b), ['userId', 'bossId', 'hpRatio'], 'bossProgress 键序');
  eq(b, { userId: 'u', bossId: 'boss_jelly_king', hpRatio: 0.25 }, 'bossProgress 值');
});

test('FND570-2 六条事件种类串两两不同,且都带 mainline_ 前缀', () => {
  const kinds = Object.values(MAINLINE_BUS_KIND);
  eq(kinds.length, MAINLINE_STEP_COUNT, '种类数 = 步数');
  eq(new Set(kinds).size, kinds.length, '两两不同');
  for (const k of kinds) ok(k.startsWith('mainline_'), `${k} 带 mainline_ 前缀`);
});

test('FND570-3 ★ 每一步单独验:账本停在第 k 步,构造器造的事件发一次 ⇒ 恰好推进到 k+1', () => {
  eq(STEP_EVENTS.length, MAINLINE_STEP_COUNT, '前提:样本数 = 步数');
  for (let k = 0; k < MAINLINE_STEP_COUNT; k += 1) {
    const { bus, wire } = scene();
    eq(wire.restore(U, k), k, `前提:账本回填到已完成 ${k} 步`);
    const ev = STEP_EVENTS[k]!;
    emitAndDeliver(bus, ev.kind, ev.make(U));
    eq(wire.completedOf(U), k + 1, `★ 第 ${k + 1} 步的事件(${ev.kind})让进度 ${k} → ${k + 1}`);
  }
});

test('FND570-4 ★ 六步连发:同一条总线 + 订阅器,依次发六条 ⇒ 完成 6 步', () => {
  const { bus, wire } = scene();
  for (let i = 0; i < STEP_EVENTS.length; i += 1) {
    const ev = STEP_EVENTS[i]!;
    emitAndDeliver(bus, ev.kind, ev.make(U));
    eq(wire.completedOf(U), i + 1, `发完第 ${i + 1} 条后已完成 ${i + 1} 步`);
  }
  const v = wire.mainlineOf(U);
  eq(v.done, true, '六步全通');
  eq(wire.size, 1, '只有这一位玩家落过账');
});

test('FND570-5 对照:键名写错的负载不推进(证明 3 里的推进来自键名对上,不是订阅器放行一切)', () => {
  for (let k = 0; k < MAINLINE_STEP_COUNT; k += 1) {
    const { bus, wire } = scene();
    wire.restore(U, k);
    const bad = WRONG_KEY_EVENTS[k]!;
    emitAndDeliver(bus, bad.kind, bad.payload);
    eq(wire.completedOf(U), k, `第 ${k + 1} 步:键名写错(${bad.kind})⇒ 仍停在 ${k}`);
  }
});

test('FND570-6 userId 为空串 / 非字符串的负载不建账', () => {
  const { bus, wire } = scene();
  emitAndDeliver(bus, MAINLINE_BUS_KIND.gather, gatherPayload('', NAT_WOOD, 1));
  emitAndDeliver(bus, MAINLINE_BUS_KIND.gather, { userId: 7, itemId: NAT_WOOD, count: 1 });
  emitAndDeliver(bus, MAINLINE_BUS_KIND.gather, { itemId: NAT_WOOD, count: 1 });
  eq(wire.size, 0, '三条都没建账');
  eq(wire.completedOf(''), 0, '空 userId 查不到进度');
});

report('WS-FND-570');

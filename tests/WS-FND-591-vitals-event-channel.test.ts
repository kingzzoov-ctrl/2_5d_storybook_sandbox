/**
 * WS-FND-591 · 战斗层「事件型伤害 / 致盲」通道里没有任何套件按名字提到的出口:
 * `EVENT_STRIKE_RULES` / `eventStrikeRule` / `EVENT_BLIND_RULES` / `collectEventStrikes` / `collectEventBlinds`。
 *
 * 为什么单拎出来测:这些出口只被 `world_sim.ts` 的编排间接调用,WS-FND-71 的 FND71-12 经整条 WorldSim
 * 驱动小狸猫,只断言「玩家被致盲、零伤害、血量满」,不钉半径 2.0 / 时长 3.0 / 事件圈几何;
 * `scorpion_ambush` 的 1.5× 只在 WS-FND-142 的注释里出现,不是断言。它们错了玩家屏幕上看到的就是:
 *   - 蝎子沙下伏击、穿山甲撞墙眩晕波及的范围不对(站在圈边的人该疼不疼 / 不该疼却疼);
 *   - 伏击伤害不是 1.5 倍(沙下突袭比普攻疼,是设计);
 *   - 小狸猫的迷雾果致盲时长与它自己 `mem.blindSec` 不是同一个数(玩家瞎的时间和动画对不上);
 *   - 零伤害的 `tanuki_ambush` 一旦被塞进伤害表,玩家会看到「被打中 0 点」的飘字,且污染 `hitCount`;
 *   - 表里的事件名与 AI 真正发出的事件名漂移 ⇒ 「蝎子伏击不疼」「小狸猫扔了果子不瞎」,而表本身看着没错。
 *
 * 守住的是六条语义:
 *   1. 两张规则表的值(伤害表两条:蝎子 1.5× / 半径 2.0,穿山甲 1.0× / 半径 1.5;致盲表一条:小狸猫 半径 2.0 / 3.0 秒);
 *   2. `eventStrikeRule` 查表:未登记(含零伤害的 tanuki_ambush)⇒ null;每次返回新对象,改返回值不污染表;
 *   3. 零伤害事件不得进伤害通道,伤害事件不得进致盲通道(两条通道互斥);
 *   4. `collectEventStrikes` / `collectEventBlinds` 的几何字段(CIRCLE、z=0、zTolerance=1.6、warnSec=0、其余 0)、
 *      未登记事件 / `posOf` 返回 null 的跳过口径、事件顺序、`levelOf` 逐事件取;
 *   5. 事件名与真实 AI 同源:用真实 `TanukiAi` / `ScorpionAi` / `PangolinAi` 驱动出事件,喂给收集函数;
 *      致盲秒数 = 小狸猫自己写进 `rt.mem.blindSec` 的数;致盲半径覆盖触发它的那名玩家;
 *   6. 端到端:真实事件 → `collectEventStrikes` → `resolveStrikes`:边界(半径 + `MOB_HIT_RADIUS_SLACK`)内外、
 *      高度闸、倍率进伤害。
 *
 * 运行:`tsx tests/WS-FND-591-vitals-event-channel.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  EVENT_BLIND_RULES,
  EVENT_STRIKE_RULES,
  MOB_HIT_RADIUS_SLACK,
  collectEventBlinds,
  collectEventStrikes,
  eventStrikeRule,
  mobHitDamage,
  resolveStrikes,
  warnHitsPlayer,
} from '../server/src/combat/vitals.ts';
import {
  SCORPION_BURROW_SEC,
  TANUKI_REVEAL_DISTANCE,
  createMobAi,
  type MobRuntime,
  type MobWorld,
  type WorldPlayer,
} from '../server/src/mobs/behaviors.ts';
import { MobFsm } from '../server/src/mobs/fsm.ts';
import { circleWarn } from '../server/src/mobs/geometry.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { BASE_MOVE_SPEED, DT, secondsToTicks } from '../shared/types/physics.ts';

type Ev = { source: string; kind: string };

/** 事件圈的期望几何:CIRCLE,圆心取生物位置,高度 0 ± 1.6,其余字段全 0。 */
function circleOf(cx: number, cy: number, radius: number) {
  return {
    kind: 'CIRCLE' as const, cx, cy, radius, innerRadius: 0, centerDeg: 0, halfDeg: 0,
    halfLen: 0, halfWidth: 0, spinDegPerSec: 0, z: 0, zTolerance: 1.6, warnSec: 0,
  };
}

/** 内存版 `MobWorld`(接口桩;AI 本身是真实的)。 */
function stubWorld(players: WorldPlayer[], wallEverywhere = false): MobWorld & { events: string[] } {
  const events: string[] = [];
  return {
    events,
    probe: () => wallEverywhere,
    players: () => players,
    groundItems: () => [],
    consumeGroundItem: () => 0,
    setFloor: () => {},
    placeObj: () => {},
    spawnItem: () => {},
    emit: (kind: string) => { events.push(kind); },
  };
}

function playerAt(x: number, y: number, z = 0): WorldPlayer {
  return { id: 'p1', x, y, z, facingDeg: 0, afk: false, heldItem: 0, wearing: [], playingInstrument: false };
}

function runtimeOf(mobId: string, x: number, y: number): MobRuntime {
  const def = MOB_BY_ID.get(mobId)!;
  const fsm = new MobFsm(mobId, {
    homeX: x, homeY: y, speed: BASE_MOVE_SPEED, aggroRadius: 8, attackRadius: 1.5,
    makeTelegraph: (self) => circleWarn(self.x, self.y, 1.5, 0.8),
  }, mulberry32(1));
  return {
    id: mobId, def, x, y, z: 0, hp: def.hp, maxHp: def.hp, facingDeg: 0, mem: {}, fsm,
    alive: true, warns: [], anchorX: 0, anchorY: 0,
  };
}

/* ─────────────────────────── 1 / 2 规则表与查表 ─────────────────────────── */

test('FND591-1 ★ 两张规则表的值:伤害表两条、致盲表一条,顺序与字段都钉死', () => {
  eq(EVENT_STRIKE_RULES.length, 2, '伤害型事件只有两种(蝎子伏击 / 穿山甲撞墙眩晕)');
  eq(
    EVENT_STRIKE_RULES.map((r) => ({ kind: r.kind, mul: r.mul, radius: r.radius })),
    [
      { kind: 'scorpion_ambush', mul: 1.5, radius: 2.0 },
      { kind: 'pangolin_wall_stun', mul: 1.0, radius: 1.5 },
    ],
    '★ 蝎子 1.5× / 半径 2.0;穿山甲 1.0× / 半径 1.5',
  );
  eq(EVENT_BLIND_RULES.length, 1, '致盲型事件只有一种(小狸猫迷雾果)');
  eq(
    EVENT_BLIND_RULES.map((r) => ({ kind: r.kind, radius: r.radius, sec: r.sec })),
    [{ kind: 'tanuki_ambush', radius: 2.0, sec: 3.0 }],
    '★ 小狸猫致盲:半径 2.0、3.0 秒',
  );
  ok(EVENT_STRIKE_RULES[0].mul > EVENT_STRIKE_RULES[1].mul, '沙下伏击(突袭)的倍率高于撞墙波及');
});

test('FND591-2 ★ eventStrikeRule:登记的事件给 {mul, radius};未登记(含零伤害的 tanuki_ambush)一律 null', () => {
  eq(eventStrikeRule('scorpion_ambush'), { mul: 1.5, radius: 2.0 }, '蝎子伏击');
  eq(eventStrikeRule('pangolin_wall_stun'), { mul: 1.0, radius: 1.5 }, '穿山甲撞墙眩晕');
  for (const k of ['tanuki_ambush', 'boar_wall_stun', 'mimic_ambush', '', 'SCORPION_AMBUSH', 'scorpion_ambush ', 'toString', '__proto__', 'constructor']) {
    eq(eventStrikeRule(k), null, `★ 「${k}」不在伤害表 ⇒ null(该事件不造成伤害)`);
  }
});

test('FND591-3 eventStrikeRule 每次返回新对象:改返回值不污染规则表,返回值不带 kind', () => {
  const a = eventStrikeRule('scorpion_ambush')!;
  eq(Object.keys(a).sort(), ['mul', 'radius'], '只有 mul / radius 两个字段');
  a.mul = 99;
  a.radius = 99;
  eq(EVENT_STRIKE_RULES[0].mul, 1.5, '★ 改返回值的 mul 不污染表');
  eq(EVENT_STRIKE_RULES[0].radius, 2.0, '★ 改返回值的 radius 不污染表');
  const b = eventStrikeRule('scorpion_ambush')!;
  ok(a !== b, '两次查询是两个对象');
  eq(b, { mul: 1.5, radius: 2.0 }, '再查仍是表里的值');
});

/* ─────────────────────────── 3 两条通道互斥 ─────────────────────────── */

test('FND591-4 ★ 零伤害事件不进伤害通道、伤害事件不进致盲通道', () => {
  const pos = (): { x: number; y: number } => ({ x: 1, y: 1 });
  eq(collectEventStrikes([{ source: 't1', kind: 'tanuki_ambush' }], pos, () => 3), [],
    '★ tanuki_ambush 是零伤害状态事件:进了伤害通道玩家会看到「被打中 0 点」并污染 hitCount');
  eq(collectEventBlinds([{ source: 's1', kind: 'scorpion_ambush' }], pos), [], '蝎子伏击不致盲');
  eq(collectEventBlinds([{ source: 'g1', kind: 'pangolin_wall_stun' }], pos), [], '穿山甲撞墙不致盲');
  const killKinds = EVENT_STRIKE_RULES.map((r) => r.kind);
  for (const b of EVENT_BLIND_RULES) ok(!killKinds.includes(b.kind), `致盲表的 ${b.kind} 不在伤害表里`);
});

/* ─────────────────────────── 4 收集函数的几何与跳过口径 ─────────────────────────── */

test('FND591-5 ★ collectEventStrikes 的输出:CIRCLE 几何字段、等级、倍率逐字钉死', () => {
  const out = collectEventStrikes(
    [{ source: 'sc1', kind: 'scorpion_ambush' }, { source: 'pa1', kind: 'pangolin_wall_stun' }],
    (id) => (id === 'sc1' ? { x: 3.5, y: -4.25 } : { x: 10, y: 20 }),
    (id) => (id === 'sc1' ? 5 : 2),
  );
  eq(out.length, 2, '两条事件两个攻击');
  eq(out[0], {
    attackerId: 'sc1', attackerLevel: 5, mul: 1.5, warn: circleOf(3.5, -4.25, 2.0),
  }, '★ 蝎子:圆心取生物位置、半径 2.0、倍率 1.5、等级取 levelOf(source)');
  eq(out[1], {
    attackerId: 'pa1', attackerLevel: 2, mul: 1.0, warn: circleOf(10, 20, 1.5),
  }, '★ 穿山甲:半径 1.5、倍率 1.0');
});

test('FND591-6 ★ collectEventStrikes 的跳过口径与顺序:未登记事件 / posOf 为 null 跳过,其余保持事件顺序', () => {
  const evs: Ev[] = [
    { source: 'a', kind: 'boar_wall_stun' },
    { source: 'b', kind: 'scorpion_ambush' },
    { source: 'ghost', kind: 'pangolin_wall_stun' },
    { source: 'c', kind: 'pangolin_wall_stun' },
    { source: 'd', kind: 'tanuki_ambush' },
    { source: 'e', kind: 'scorpion_ambush' },
  ];
  const known: Record<string, { x: number; y: number }> = { a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, c: { x: 2, y: 0 }, d: { x: 3, y: 0 }, e: { x: 4, y: 0 } };
  const levels: string[] = [];
  const out = collectEventStrikes(evs, (id) => known[id] ?? null, (id) => { levels.push(id); return id.charCodeAt(0); });
  eq(out.map((s) => s.attackerId), ['b', 'c', 'e'], '★ 未登记(a、d)与 posOf=null(ghost)被跳过,其余按事件顺序');
  eq(out.map((s) => s.attackerLevel), [98, 99, 101], '★ levelOf 逐事件按各自 source 取(不是第一条的等级套全部)');
  ok(!levels.includes('ghost'), '位置查不到的生物不会被拿去查等级');
  eq(collectEventStrikes([], () => ({ x: 0, y: 0 }), () => 1), [], '空事件 ⇒ 空');
  const dup = collectEventStrikes(
    [{ source: 'b', kind: 'scorpion_ambush' }, { source: 'b', kind: 'scorpion_ambush' }],
    () => ({ x: 0, y: 0 }), () => 1,
  );
  eq(dup.length, 2, '同一生物同帧两条同名事件:收集不去重(去重是 resolveStrikes 的 attacker→player 键)');
});

test('FND591-7 ★ collectEventBlinds 的输出与跳过口径:几何、秒数、顺序', () => {
  const out = collectEventBlinds(
    [
      { source: 'x', kind: 'scorpion_ambush' },
      { source: 't1', kind: 'tanuki_ambush' },
      { source: 'ghost', kind: 'tanuki_ambush' },
      { source: 't2', kind: 'tanuki_ambush' },
    ],
    (id) => (id === 't1' ? { x: 7.5, y: 8.5 } : id === 't2' ? { x: -1, y: 2 } : id === 'x' ? { x: 0, y: 0 } : null),
  );
  eq(out.length, 2, '★ 非致盲事件(x)与位置查不到的生物(ghost)被跳过');
  eq(out[0], { attackerId: 't1', sec: 3.0, warn: circleOf(7.5, 8.5, 2.0) }, '★ 小狸猫致盲:CIRCLE 半径 2.0、3.0 秒');
  eq(out[1], { attackerId: 't2', sec: 3.0, warn: circleOf(-1, 2, 2.0) }, '第二只按事件顺序');
  ok(!('attackerLevel' in out[0]) && !('mul' in out[0]), '致盲结果不带等级与倍率(它不是伤害)');
  eq(collectEventBlinds([], () => ({ x: 0, y: 0 })), [], '空事件 ⇒ 空');
});

/* ─────────────────────────── 5 与真实 AI 同源 ─────────────────────────── */

test('FND591-8 ★ 小狸猫:真实 TanukiAi 发出 tanuki_ambush;致盲秒数 = 它自己写进 mem.blindSec 的数;致盲圈盖住触发者', () => {
  const rt = runtimeOf('mob_tanuki', 0, 0);
  const world = stubWorld([playerAt(TANUKI_REVEAL_DISTANCE, 0)]);
  createMobAi(rt.def).tick(rt, world, DT);
  ok(world.events.includes('tanuki_ambush'), '前置:玩家站在恰好现形距离上 ⇒ 真实 AI 发出 tanuki_ambush');
  const blinds = collectEventBlinds(world.events.map((kind) => ({ source: rt.id, kind })), () => ({ x: rt.x, y: rt.y }));
  eq(blinds.length, 1, '★ 真实事件名能被致盲通道认出(表里事件名与 AI 同源)');
  near(blinds[0].sec, rt.mem.blindSec as number, 0, '★ 玩家致盲秒数 = 小狸猫自己写进 mem.blindSec 的数(注释声称同一个数,这里用代码保证)');
  ok(blinds[0].warn.radius >= TANUKI_REVEAL_DISTANCE, '致盲半径不小于现形距离');
  ok(warnHitsPlayer(blinds[0].warn, TANUKI_REVEAL_DISTANCE, 0, 0), '★ 触发现形的那名玩家(恰好站在现形距离上)一定被致盲圈盖住');
  ok(!warnHitsPlayer(blinds[0].warn, blinds[0].warn.radius + MOB_HIT_RADIUS_SLACK + 0.01, 0, 0), '圈外的人不瞎');
  eq(collectEventStrikes(world.events.map((kind) => ({ source: rt.id, kind })), () => ({ x: rt.x, y: rt.y }), () => 1), [],
    '★ 同一批真实事件走伤害通道:零伤害');
});

test('FND591-9 ★ 蝎子:真实 ScorpionAi 潜伏满 SCORPION_BURROW_SEC 发出 scorpion_ambush;端到端边界 = 半径 2.0 + 宽容', () => {
  const rt = runtimeOf('mob_scorpion', 10, 10);
  const world = stubWorld([]);
  const ai = createMobAi(rt.def);
  const frames = secondsToTicks(SCORPION_BURROW_SEC);
  for (let i = 0; i < frames - 1; i += 1) ai.tick(rt, world, DT);
  eq(world.events.includes('scorpion_ambush'), false, '潜伏未满不伏击');
  ai.tick(rt, world, DT);
  ok(world.events.includes('scorpion_ambush'), '前置:潜伏满 ⇒ 真实 AI 发出 scorpion_ambush');
  const strikes = collectEventStrikes(world.events.map((kind) => ({ source: rt.id, kind })), () => ({ x: rt.x, y: rt.y }), () => 4);
  eq(strikes.length, 1, '★ 真实事件名能被伤害通道认出');
  const edge = 2.0 + MOB_HIT_RADIUS_SLACK;
  const at = (dx: number, dz = 0) => resolveStrikes(strikes, [{ id: 'p1', x: 10 + dx, y: 10, z: dz }]).results;
  eq(at(edge).length, 1, `★ 距离恰好 ${edge}(半径 2.0 + 宽容)⇒ 命中`);
  eq(at(edge + 0.01).length, 0, '★ 再远 0.01 ⇒ 不命中');
  eq(at(0.5)[0].rawDamage, mobHitDamage(4, 1.5), '★ 伤害 = mobHitDamage(等级 4, 倍率 1.5)');
  ok(mobHitDamage(4, 1.5) > mobHitDamage(4, 1.0), '前置:1.5 倍确实比普攻疼(判据不是空转)');
  eq(at(0.5, 1.6).length, 1, '高度差恰好 1.6 ⇒ 命中');
  eq(at(0.5, 1.61).length, 0, '★ 高度差 1.61(玩家跳在半空)⇒ 不命中');
  const twice = resolveStrikes([...strikes, ...strikes], [{ id: 'p1', x: 10.5, y: 10, z: 0 }]).results;
  eq(twice.length, 1, '同一帧两条同名伏击:同一个 attacker→player 只结算一次');
});

test('FND591-10 ★ 穿山甲:真实 PangolinAi 撞墙发出 pangolin_wall_stun;端到端边界 = 半径 1.5 + 宽容,倍率 1.0', () => {
  const rt = runtimeOf('mob_pangolin', 20, 20);
  const world = stubWorld([playerAt(25, 20)], true);
  createMobAi(rt.def).tick(rt, world, DT);
  ok(world.events.includes('pangolin_wall_stun'), '前置:滚向玩家撞到墙 ⇒ 真实 AI 发出 pangolin_wall_stun');
  const strikes = collectEventStrikes(world.events.map((kind) => ({ source: rt.id, kind })), () => ({ x: rt.x, y: rt.y }), () => 3);
  eq(strikes.length, 1, '★ 真实事件名能被伤害通道认出');
  const edge = 1.5 + MOB_HIT_RADIUS_SLACK;
  const at = (dx: number) => resolveStrikes(strikes, [{ id: 'p1', x: 20 + dx, y: 20, z: 0 }]).results;
  eq(at(edge).length, 1, `★ 距离恰好 ${edge}(半径 1.5 + 宽容)⇒ 命中`);
  eq(at(edge + 0.01).length, 0, '★ 再远 0.01 ⇒ 不命中');
  eq(at(1.0)[0].rawDamage, mobHitDamage(3, 1.0), '★ 伤害 = mobHitDamage(等级 3, 倍率 1.0)(撞墙波及不加成)');
  ok(1.5 < 2.0, '前置:穿山甲圈比蝎子圈小(同一距离 1.9,蝎子打得到、穿山甲打不到)');
  const sc = collectEventStrikes([{ source: 's', kind: 'scorpion_ambush' }], () => ({ x: 20, y: 20 }), () => 3);
  eq(resolveStrikes(sc, [{ id: 'p1', x: 21.9, y: 20, z: 0 }]).results.length, 1, '距离 1.9:蝎子打得到');
  eq(at(1.9).length, 0, '距离 1.9:穿山甲打不到');
});

report('WS-FND-591');

/**
 * WS-FND-218 · 怪的地盘由宿主强制。
 *
 * 守的是三条「机制」,不是「各物种凑巧守规矩」:
 *   1. 拴绳:有家的怪(营地怪)不管哪个 AI 写位置,宿主在 AI 之后统一把位置夹回拴绳圈里,并召回它(放弃仇恨、走回家);
 *   2. 仇恨:离仇恨目标太远 ⇒ 放弃追击、直走回活动区域;回家途中无视玩家,AI 的位移与预警一律作废;
 *   3. 安全区:怪走不进城镇安全区(判定与刷怪同一个 `inSafeZone`)。
 * 玩家一概不限制 —— 这里没有任何一条是对玩家的。
 *
 * 起因:`leash_probe`(23 物种 × 3 场景,营地拴绳 16)实测 4 个物种越过拴绳 —— 史莱姆朝全图最近的甜莓走(30 格)、
 * 野猪冲锋 6 格、穿山甲无视野地一路滚向最近的玩家(71 格)、蝠鲼的滑翔路径写死绝对坐标(一刷出来就被拽到地图左上角)。
 * 根因只有一个:拴绳只写在 FSM 里,而宿主在 FSM 之后还允许 AI 自己写位置、写了就以 AI 为准。
 *
 * 每个场景都带一个「没拴绳 / 没安全区」的对照组:对照组必须真的越界,否则场景本身没有牙。
 *
 * 运行:`tsx tests/WS-FND-218-mob-territory.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { MobBehavior, type MobDef } from '../shared/types/entities.ts';
import { BASE_MOVE_SPEED } from '../shared/types/physics.ts';
import { ITEM, type GroundItem, type MobRuntime, type WorldPlayer } from '../server/src/mobs/behaviors.ts';
import { DISENGAGE_DISTANCE, GRAZE_RADIUS, MobFsm, MobFsmState } from '../server/src/mobs/fsm.ts';
import { circleWarn } from '../server/src/mobs/geometry.ts';
import { CAMP_LEASH, type MobCamp } from '../server/src/mobs/camps.ts';
import { MOB_AI_DT_SEC, MobHost, type MobHostWorld } from '../server/src/mobs/host.ts';
import { TOWN_SAFE_RADIUS, isInsideSafeRadius, setTownRadiusProvider } from '../server/src/mobs/spawner.ts';
import { FAST_PER_SLOW, WorldSim } from '../server/src/sim/world_sim.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const HOME = { x: 200.5, y: 200.5 };
const LEASH = 16;
const EPS = 1e-6;
const WORLD_SIZE = 512;
const ZONE = { x: 300.5, y: 300.5, r: TOWN_SAFE_RADIUS };

interface Stub {
  world: MobHostWorld;
  players: WorldPlayer[];
  items: GroundItem[];
}

/** 假世界:一整块平地;给了 `zone` 才有安全区判定(与 `WorldSim` 的适配器同一个纯几何 `isInsideSafeRadius`)。 */
function stubWorld(zone?: { x: number; y: number; r: number }): Stub {
  const players: WorldPlayer[] = [];
  const items: GroundItem[] = [];
  const world: MobHostWorld = {
    probe: (x, y) => x < 0 || y < 0 || x >= WORLD_SIZE || y >= WORLD_SIZE,
    players: () => players,
    groundItems: () => items,
    consumeGroundItem: (itemId, count) => {
      const i = items.findIndex((g) => g.id === itemId);
      if (i < 0) return 0;
      const take = Math.min(count, items[i]!.count);
      items[i] = { ...items[i]!, count: items[i]!.count - take };
      if (items[i]!.count === 0) items.splice(i, 1);
      return take;
    },
    setFloor: () => {},
    placeObj: () => {},
    spawnItem: () => {},
    frame: () => 0,
    ...(zone === undefined ? {} : { inSafeZone: (x: number, y: number) => isInsideSafeRadius(x, y, zone.x, zone.y, zone.r) }),
  };
  return { world, players, items };
}

function player(x: number, y: number): WorldPlayer {
  return { id: 'p1', x, y, z: 0, facingDeg: 0, afk: false, heldItem: 0, wearing: [], playingInstrument: false };
}

/** 只走 FSM 追击、AI 不写位置的敌对怪:id 不在 AI 工厂里 ⇒ `DefaultMobAi`(只做避障转向,不碰位置与预警)。 */
function hunterDef(): MobDef {
  return { ...MOB_BY_ID.get('mob_scorpion')!, id: 'mob_test_hunter', behavior: MobBehavior.HOSTILE };
}

type Kind = 'slime' | 'boar' | 'pangolin' | 'manta';
const SPECIES: Record<Kind, string> = {
  slime: 'mob_slime_green', boar: 'mob_boar', pangolin: 'mob_pangolin', manta: 'mob_sky_manta',
};

interface Trace {
  h: MobHost;
  rt: MobRuntime;
  maxDist: number;
  minDist: number;
  /** 整帧都在回家路上(帧初与帧末都在 homing)的帧数。 */
  homeSteps: number;
  /** 其中离家的距离反而变大的帧数 —— 必须是 0。 */
  badHomeSteps: number;
  /** 第一次被拴绳拦下之后,离家最近到过多少格(没被拦过 = Infinity)。「走回家」要看进展,不能只看「没变远」。 */
  minAfterClamp: number;
  /** FSM 与运行时位置的最大偏差:宿主夹完位置之后两边必须仍然一致,否则下一帧怪会瞬移回 FSM 的老位置。 */
  maxDrift: number;
}

/**
 * 四个越界物种的复现场景(都复刻 `leash_probe` 里实测越界的那一幕),按宿主 8Hz 的 AI 节拍跑 `seconds` 秒。
 *  - slime:    世界另一头(30 格外)有甜莓,史莱姆有果就吃果、不看距离;
 *  - boar:     起点在拴绳圈内 0.5 格,玩家在外面 10 格 ⇒ 圈边起冲 6 格;
 *  - pangolin: 玩家在 60 格外,穿山甲没有视野,一路滚向最近的玩家;
 *  - manta:    没有玩家,只看它自己的滑翔路径。
 */
function runScenario(kind: Kind, leash: number | undefined, seconds = 40): Trace {
  const { world, players, items } = stubWorld();
  const h = new MobHost(world, { rng: mulberry32(1) });
  const id = `${SPECIES[kind]}#1`;
  const start = kind === 'boar' ? { x: HOME.x + LEASH - 0.5, y: HOME.y } : HOME;
  h.addMob(id, MOB_BY_ID.get(SPECIES[kind])!, start.x, start.y, {
    anchorX: HOME.x, anchorY: HOME.y, ...(leash === undefined ? {} : { leash }),
  });
  if (kind === 'slime') {
    players.push(player(HOME.x, HOME.y + 60));
    items.push({ id: ITEM.BERRY, x: HOME.x + 30, y: HOME.y, count: 3 });
  } else if (kind === 'boar') {
    players.push(player(HOME.x + LEASH + 9.5, HOME.y));
  } else if (kind === 'pangolin') {
    players.push(player(HOME.x + 60, HOME.y));
  }
  const rt = h.runtimeOf(id)!;
  let maxDist = 0;
  let minDist = Infinity;
  let homeSteps = 0;
  let badHomeSteps = 0;
  let minAfterClamp = Infinity;
  let maxDrift = 0;
  for (let f = 0; f < Math.round(seconds / MOB_AI_DT_SEC); f += 1) {
    const wasHoming = rt.fsm.homing;
    const d0 = Math.hypot(rt.x - HOME.x, rt.y - HOME.y);
    h.tickMobs([id], MOB_AI_DT_SEC);
    const d1 = Math.hypot(rt.x - HOME.x, rt.y - HOME.y);
    maxDist = Math.max(maxDist, d1);
    minDist = Math.min(minDist, d1);
    maxDrift = Math.max(maxDrift, Math.abs(rt.x - rt.fsm.x), Math.abs(rt.y - rt.fsm.y));
    if (h.totals.leashClamped > 0) minAfterClamp = Math.min(minAfterClamp, d1);
    if (wasHoming && rt.fsm.homing) {
      homeSteps += 1;
      if (d1 > d0 + EPS) badHomeSteps += 1;
    }
  }
  return { h, rt, maxDist, minDist, homeSteps, badHomeSteps, minAfterClamp, maxDrift };
}

/* ═════════════════════ 拴绳:宿主的硬闸 ═════════════════════ */

test('FND218-1 拴绳是宿主的硬闸:史莱姆 / 野猪 / 穿山甲的 AI 自己写位置,40 秒内也出不了拴绳圈', () => {
  for (const kind of ['slime', 'boar', 'pangolin'] as const) {
    const free = runScenario(kind, undefined);
    ok(free.maxDist > LEASH + 2, `前置[${kind}]:没拴绳时这个场景确实会把它带出圈外(最远 ${free.maxDist.toFixed(1)} 格)`);
    const tied = runScenario(kind, LEASH);
    ok(tied.maxDist <= LEASH + EPS, `★[${kind}] 拴绳 ${LEASH} ⇒ 最远只到 ${tied.maxDist.toFixed(3)} 格`);
    ok(tied.maxDist > LEASH - 2, `[${kind}] 它确实被带到了圈边(${tied.maxDist.toFixed(1)} 格),不是原地没动`);
    ok(tied.h.totals.leashClamped > 0, `[${kind}] 宿主记了拦截次数(${tied.h.totals.leashClamped})`);
    ok(tied.maxDrift < EPS, `★[${kind}] 夹完位置 FSM 与运行时仍一致(最大偏差 ${tied.maxDrift}):不同步的话,下一帧怪会瞬移回 FSM 的老位置`);
  }
});

test('FND218-2 回家途中 AI 的位移作废:被召回的怪只走回家的路,不会被 AI 再拽出去', () => {
  for (const kind of ['slime', 'boar', 'pangolin'] as const) {
    const t = runScenario(kind, LEASH);
    ok(t.homeSteps > 10, `前置[${kind}]:确实有「整帧都在回家」的帧(${t.homeSteps})`);
    eq(t.badHomeSteps, 0, `★[${kind}] 回家途中每一帧离家的距离都不增(AI 每帧都想把它朝甜莓 / 玩家拽)`);
    ok(t.minAfterClamp <= GRAZE_RADIUS + 1,
      `★[${kind}] 被拦下之后真的走回了家(最近到离家 ${t.minAfterClamp.toFixed(2)} 格)—— 只看「不增」不够:被 AI 顶在圈边一动不动也满足`);
  }
});

/* ═════════════════════ 仇恨:离目标太远 ⇒ 回活动区域(FSM)═════════════════════ */

function chaser(leash?: number): MobFsm {
  return new MobFsm('m', {
    homeX: 0, homeY: 0, speed: BASE_MOVE_SPEED, aggroRadius: 8, attackRadius: 1.5,
    makeTelegraph: (s) => circleWarn(s.x, s.y, 1.5, 0.8),
    ...(leash === undefined ? {} : { leash }),
  }, mulberry32(1));
}

test('FND218-3 仇恨:离目标太远 ⇒ 放弃,拴着绳的怪走回活动区域(回家途中无视玩家);没拴绳的怪照旧', () => {
  const tied = chaser(20);
  tied.x = 8;                                              /* 在拴绳圈里(8 < 20),是目标太远而不是出了圈 */
  tied.setState(MobFsmState.ALERT_FLEE_OR_CHASE);
  tied.tick({ x: tied.x + DISENGAGE_DISTANCE + 1, y: 0 }, () => false);
  eq(tied.state, MobFsmState.IDLE_GRAZE, '目标超出脱战距离 ⇒ 放弃追击');
  eq(tied.homing, true, '★ 放弃之后直走回家(不是原地闲逛)');
  let realerted = false;
  let steps = 0;
  while (Math.hypot(tied.x, tied.y) > GRAZE_RADIUS && steps < 4000) {
    tied.tick({ x: tied.x + 2, y: 0 }, () => false);       /* 玩家贴在身后 2 格 */
    if (tied.state !== MobFsmState.IDLE_GRAZE) realerted = true;
    steps += 1;
  }
  ok(!realerted, '★ 回家途中无视玩家');
  ok(Math.hypot(tied.x, tied.y) <= GRAZE_RADIUS, `走回了家(离家 ${Math.hypot(tied.x, tied.y).toFixed(2)} 格)`);

  const loose = chaser();
  loose.x = 8;
  loose.setState(MobFsmState.ALERT_FLEE_OR_CHASE);
  loose.tick({ x: loose.x + DISENGAGE_DISTANCE + 1, y: 0 }, () => false);
  eq(loose.state, MobFsmState.IDLE_GRAZE, '没拴绳的怪同样放弃');
  eq(loose.homing, false, '没拴绳 ⇒ 与旧行为一致,不强制回家');

  const alone = chaser(20);                                /* 玩家都下线了:没有目标 */
  alone.x = 8;
  alone.setState(MobFsmState.ALERT_FLEE_OR_CHASE);
  alone.tick(null, () => false);
  eq(alone.homing, true, '没有目标了,拴着绳的怪也回家');
});

test('FND218-4 拴绳下限:再短的拴绳也垫到 GRAZE_RADIUS + 1,非法值 = 不拴', () => {
  eq(chaser(2).leash, GRAZE_RADIUS + 1, '★ leash=2 垫底到 5(再短,怪一出门就算「离家太远」、一进门又算「到家」,会在门口来回抖)');
  for (const bad of [0, -3, NaN, Infinity]) eq(chaser(bad).leash, Infinity, `非法拴绳 ${bad} ⇒ 不拴`);
});

/* ═════════════════════ 安全区:怪走不进去 ═════════════════════ */

test('FND218-5 安全区:追人的怪(FSM 追击与 AI 直滚两条路)都走不进城镇安全区', () => {
  for (const kind of ['hunter', 'pangolin'] as const) {
    const run = (withZone: boolean): { h: MobHost; inside: number; minD: number; state: string; dropped: number } => {
      const { world, players } = stubWorld(withZone ? ZONE : undefined);
      const h = new MobHost(world, { rng: mulberry32(1) });
      const def = kind === 'hunter' ? hunterDef() : MOB_BY_ID.get('mob_pangolin')!;
      const id = `${def.id}#1`;
      h.addMob(id, def, ZONE.x + ZONE.r + 3, ZONE.y);      /* 区外 3 格,家就在这儿、没拴绳 */
      players.push(player(ZONE.x + ZONE.r - 4, ZONE.y));   /* 区内、离区边 4 格 */
      const rt = h.runtimeOf(id)!;
      let inside = 0;
      let minD = Infinity;
      let dropped = 0;
      for (let f = 0; f < Math.round(30 / MOB_AI_DT_SEC); f += 1) {
        const before = rt.fsm.state;
        h.tickMobs([id], MOB_AI_DT_SEC);
        if (before === MobFsmState.ALERT_FLEE_OR_CHASE && rt.fsm.state === MobFsmState.IDLE_GRAZE) dropped += 1;
        minD = Math.min(minD, Math.hypot(rt.x - ZONE.x, rt.y - ZONE.y));
        if (isInsideSafeRadius(rt.x, rt.y, ZONE.x, ZONE.y, ZONE.r)) inside += 1;
      }
      return { h, inside, minD, state: rt.fsm.state, dropped };
    };
    const open = run(false);
    ok(open.inside > 0, `前置[${kind}]:世界没给安全区判定时它会冲进区里(${open.inside} 帧在区内)`);
    const guarded = run(true);
    eq(guarded.inside, 0, `★[${kind}] 有安全区判定 ⇒ 没有一帧在区内(最近 ${guarded.minD.toFixed(2)} 格,区半径 ${ZONE.r})`);
    ok(guarded.h.totals.safeZoneClamped > 0, `[${kind}] 宿主记了拦截次数(${guarded.h.totals.safeZoneClamped})`);
    if (kind === 'hunter') {
      eq(guarded.dropped, 0,
        '★[hunter] 被区边挡住的怪没有一帧丢过仇恨(追击 → 闲逛):只看最后一帧会被「丢了又重新索敌」的奇偶碰巧放过');
      eq(guarded.state, MobFsmState.ALERT_FLEE_OR_CHASE,
        '★[hunter] 被区边挡住的怪还在追:没拴绳的怪没有家可回,丢仇恨只会下一帧重新索敌、白白每帧重挑一次闲逛点');
    }
  }
});

test('FND218-6 起点已在安全区内的怪不被瞬移、也不被冻住(闸只管「从区外迈进区内」)', () => {
  const { world, players } = stubWorld(ZONE);
  const h = new MobHost(world, { rng: mulberry32(1) });
  const id = 'mob_test_hunter#1';
  h.addMob(id, hunterDef(), ZONE.x + 10, ZONE.y);          /* 区内 */
  players.push(player(ZONE.x + 4, ZONE.y));                /* 6 格外,在敌对怪的警戒半径 8 之内 */
  const rt = h.runtimeOf(id)!;
  const gap = (): number => Math.hypot(rt.x - players[0]!.x, rt.y - players[0]!.y);
  const before = gap();
  let maxStep = 0;
  for (let f = 0; f < 24; f += 1) {
    const x0 = rt.x;
    const y0 = rt.y;
    h.tickMobs([id], MOB_AI_DT_SEC);
    maxStep = Math.max(maxStep, Math.hypot(rt.x - x0, rt.y - y0));
  }
  ok(before - gap() >= 3, `区内的怪照常追人(距离 ${before.toFixed(1)} → ${gap().toFixed(1)})`);
  ok(maxStep <= BASE_MOVE_SPEED * MOB_AI_DT_SEC + EPS, `没有瞬移(单帧最大位移 ${maxStep.toFixed(3)})`);
  eq(h.totals.safeZoneClamped, 0, '区内走动不算拦截');
});

test('FND218-7 接进 WorldSim:安全区判定与刷怪同源(镇心 + 半径),穿山甲一路滚向镇里的玩家也进不去', () => {
  const sim = new WorldSim({ sizeCells: 200, townCenter: { x: 100, y: 100 }, seed: 7, rng: mulberry32(7) });
  sim.addPlayer('p1', 100.5, 100.5);                       /* 站在镇心 */
  sim.addMob('mob_pangolin#1', 'MEADOW', 128.5, 100.5);    /* 离镇心 28 格(区外 4 格),离玩家 28 < AOI 唤醒距离 32 */
  let inside = 0;
  let sampled = 0;
  for (let i = 0; i < 40 * 32; i += 1) {
    sim.tick();
    for (const w of sim.listWildlife()) {
      sampled += 1;
      if (isInsideSafeRadius(w.x, w.y, 100, 100, TOWN_SAFE_RADIUS)) inside += 1;
    }
  }
  ok(sampled > 0, `前置:穿山甲一直在场(采样 ${sampled} 次)`);
  eq(inside, 0, `★ 40 秒里没有一个采样点在安全区内(半径 ${TOWN_SAFE_RADIUS})`);
  ok(sim.mobHost.totals.safeZoneClamped > 0, `宿主真的拦过(${sim.mobHost.totals.safeZoneClamped} 次)`);
});

/* ═════════════════════ 蝠鲼:路径跟着自己的家走 ═════════════════════ */

test('FND218-8 蝠鲼:滑翔路径是相对自己的家的偏移,在拴绳里自在滑翔,不靠拴绳兜底', () => {
  const leash = CAMP_LEASH[0]!;
  const t = runScenario('manta', leash);                      /* 云海的营地都是层 0(只放蝠鲼):拴绳 = 层 0 那一档 */
  eq(t.h.totals.leashClamped, 0, '★ 全程没碰过拴绳(路径本来就在家附近;写死绝对坐标会被拽到地图原点、靠拴绳硬拦在圈边)');
  ok(t.maxDist <= leash, `最远 ${t.maxDist.toFixed(1)} 格,在拴绳 ${leash} 之内`);
  ok(t.maxDist - t.minDist >= 5, `确实在滑翔(离家的距离在 ${t.minDist.toFixed(1)} ~ ${t.maxDist.toFixed(1)} 之间变化)`);
});

/* ═════════════════════ 起点已在圈外(读档恢复)与云海营地端到端 ═════════════════════ */

test('FND218-9 起点已在拴绳圈外的怪(读档恢复 / 被挤出去)不被瞬移到圈边、也不被冻住:自己走回家', () => {
  for (const kind of ['hunter', 'pangolin'] as const) {
    const { world, players } = stubWorld();
    const h = new MobHost(world, { rng: mulberry32(1) });
    const def = kind === 'hunter' ? hunterDef() : MOB_BY_ID.get('mob_pangolin')!;
    const id = `${def.id}#1`;
    h.addMob(id, def, HOME.x + LEASH + 14, HOME.y, { anchorX: HOME.x, anchorY: HOME.y, leash: LEASH });   /* 圈外 14 格 */
    players.push(player(HOME.x + 200, HOME.y));            /* 玩家在警戒半径之外:猎人闲逛;穿山甲没有视野,照样朝他滚 */
    const rt = h.runtimeOf(id)!;
    const start = Math.hypot(rt.x - HOME.x, rt.y - HOME.y);
    let maxStep = 0;
    let farthest = 0;
    let nearest = Infinity;
    for (let f = 0; f < Math.round(40 / MOB_AI_DT_SEC); f += 1) {
      const x0 = rt.x;
      const y0 = rt.y;
      h.tickMobs([id], MOB_AI_DT_SEC);
      maxStep = Math.max(maxStep, Math.hypot(rt.x - x0, rt.y - y0));
      const d = Math.hypot(rt.x - HOME.x, rt.y - HOME.y);
      farthest = Math.max(farthest, d);
      nearest = Math.min(nearest, d);
    }
    ok(maxStep <= 2, `★[${kind}] 没有被瞬移到圈边(单帧最大位移 ${maxStep.toFixed(3)} 格;「超出就贴到圈边」的写法第一帧就跳 ${(start - LEASH).toFixed(0)} 格)`);
    ok(farthest <= start + EPS, `★[${kind}] 从来没比起点更远(最远 ${farthest.toFixed(2)} ≤ 起点 ${start.toFixed(2)})`);
    ok(nearest <= GRAZE_RADIUS + 1, `★[${kind}] 没有被冻住:自己走回了家(最近到离家 ${nearest.toFixed(2)} 格)`);
  }
});

/** 以 (cx,cy) 为心、半径 r 的整数格圆盘(营地的落脚格)。 */
function disc(cx: number, cy: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) if (dx * dx + dy * dy <= r * r) out.push([cx + dx, cy + dy]);
  }
  return out;
}

test('FND218-10 云海营地(只放蝠鲼)接进 WorldSim:刷得出、留得住 —— 不被拽去地图原点、不被离场撤掉再重刷', () => {
  const camp: MobCamp = {
    id: 'camp_test_manta', tier: 0, region: 'skysea', biome: 'SKYSEA',
    x: 150.5, y: 100.5, radius: 6, leash: CAMP_LEASH[0]!,
    roster: [{ mobId: 'mob_sky_manta', count: 3 }],
    cells: disc(150, 100, 6),
  };
  /* townCenter 挪到角落:默认的世界正中会让 24 格安全区罩住营地。 */
  const sim = new WorldSim({ sizeCells: 200, townCenter: { x: 10, y: 10 }, camps: [camp], seed: 7, rng: mulberry32(7) });
  sim.addPlayer('p1', 125.5, 100.5);                       /* 离营地 25 格:营地醒着,又不贴脸 */
  let fewest = Infinity;
  let farthest = 0;
  for (let s = 0; s < 120; s += 1) {                       /* 60 秒(慢帧 2Hz) */
    for (let i = 0; i < FAST_PER_SLOW; i += 1) sim.tick();
    if (s < 6) continue;                                   /* 前 3 秒是刷怪窗口 */
    const w = sim.listWildlife();
    fewest = Math.min(fewest, w.length);
    for (const m of w) farthest = Math.max(farthest, Math.hypot(m.x - camp.x, m.y - camp.y));
  }
  eq(fewest, 3, '★ 60 秒里始终是 3 只(刷出来就被拽走、撤场、重刷的话,中途会少)');
  eq(sim.despawnedFarMobs, 0, '★ 一次「离所有玩家太远」的撤场都没有');
  ok(farthest <= camp.leash, `最远 ${farthest.toFixed(1)} 格,在拴绳 ${camp.leash} 之内`);
  eq(sim.mobHost.totals.leashClamped, 0, '★ 全程没碰过拴绳:滑翔路径本来就在家附近,不靠兜底');
  eq(sim.mobHost.totals.safeZoneClamped, 0, '没碰过安全区');
});

/* ═════════════════════ 禁入区的半径随房间配置变 ═════════════════════ */

test('FND218-11 禁入区半径随房间配置变:怪闯不进的是配置里的那个圈(调大 / 调小都对),不是写死的 24', () => {
  const ROOM = 'r_territory_radius';
  const C = 100;
  for (const radius of [40, 12]) {
    /* 与 `index.ts` 的装配同一条路:半径经 `setTownRadiusProvider` 注入、按房间号取(MODIFY_TOWN 改的就是它)。 */
    setTownRadiusProvider((id) => (id === ROOM ? radius : TOWN_SAFE_RADIUS));
    try {
      const sim = new WorldSim({ sizeCells: 200, townCenter: { x: C, y: C }, roomId: ROOM, seed: 7, rng: mulberry32(7) });
      sim.addPlayer('p1', C + radius - 2, C);                       /* 站在区内、离区边 2 格 */
      sim.addMob('mob_pangolin#1', 'MEADOW', C + radius + 20, C);    /* 区外 20 格,离玩家 22 < AOI 唤醒距离 32 */
      let sampled = 0;
      let nearest = Infinity;
      for (let i = 0; i < 40 * 32; i += 1) {
        sim.tick();
        for (const w of sim.listWildlife()) {
          sampled += 1;
          nearest = Math.min(nearest, Math.hypot(w.x - C, w.y - C));
        }
      }
      ok(sampled > 0, `前置[半径 ${radius}]:穿山甲一直在场(采样 ${sampled} 次)`);
      ok(nearest > radius - 1e-6, `★[半径 ${radius}] 没有一个采样点在配置的安全区里(最近 ${nearest.toFixed(3)} 格)`);
      ok(nearest < radius + 0.1, `★[半径 ${radius}] 它确实一路滚到了区边(最近 ${nearest.toFixed(3)} 格),不是被别的什么早早拦住`);
    } finally {
      setTownRadiusProvider(null);
    }
  }
});

test('FND218-12 拴绳圈与安全区贴着或重叠(安全半径被调大后营地怪的圈会被罩进去):闯区与出圈同一步发生时,两道闸都要守', () => {
  /* 全在 x 轴上:穿山甲每个 AI 节拍朝区里的玩家滚 1.125 格(FSM 的闲逛再把它往家的方向拽 0.225 格)。
       贴着:拴绳圈离安全区最近的一点只差 0.5 格 ⇒ 一步之内先出圈、再进区,圈先到 —— 只取区的比例就会把怪停在圈外;
       重叠:圈的一部分在区里面 ⇒ 一步之内先进区、后出圈,区先到 —— 拴着绳的怪也不许进区(营地怪全有拴绳)。 */
  const cases = [
    { name: '贴着(圈先到)', homeDx: ZONE.r + LEASH + 0.5, startDx: ZONE.r + 0.6 },
    { name: '重叠(区先到)', homeDx: ZONE.r + 10, startDx: ZONE.r + 2 },
  ];
  for (const c of cases) {
    const { world, players } = stubWorld(ZONE);
    const h = new MobHost(world, { rng: mulberry32(1) });
    const home = { x: ZONE.x + c.homeDx, y: ZONE.y };
    const id = 'mob_pangolin#1';
    h.addMob(id, MOB_BY_ID.get('mob_pangolin')!, ZONE.x + c.startDx, ZONE.y, { anchorX: home.x, anchorY: home.y, leash: LEASH });
    players.push(player(ZONE.x + ZONE.r - 4, ZONE.y));       /* 区里、离区边 4 格 */
    const rt = h.runtimeOf(id)!;
    let maxHome = 0;
    let inside = 0;
    for (let f = 0; f < Math.round(40 / MOB_AI_DT_SEC); f += 1) {
      h.tickMobs([id], MOB_AI_DT_SEC);
      maxHome = Math.max(maxHome, Math.hypot(rt.x - home.x, rt.y - home.y));
      if (isInsideSafeRadius(rt.x, rt.y, ZONE.x, ZONE.y, ZONE.r)) inside += 1;
    }
    ok(maxHome <= LEASH + EPS, `★[${c.name}] 没出拴绳圈(最远 ${maxHome.toFixed(3)} 格,拴绳 ${LEASH})`);
    eq(inside, 0, `★[${c.name}] 没有一帧在安全区里`);
    ok(h.totals.safeZoneClamped + h.totals.leashClamped > 0,
      `[${c.name}] 宿主真的拦过(区 ${h.totals.safeZoneClamped} 次 / 圈 ${h.totals.leashClamped} 次)`);
  }
});

test('FND825 creature facing follows retained FSM displacement, not blocked or idle intent', () => {
  function run(dx: number, dy: number, blocked: boolean) {
    const { world, players } = stubWorld();
    const h = new MobHost(blocked ? { ...world, probe: () => true } : world, { rng: mulberry32(1) });
    const id = 'facing#1';
    h.addMob(id, hunterDef(), HOME.x, HOME.y);
    const rt = h.runtimeOf(id)!;
    rt.facingDeg = 37;
    players.push(player(HOME.x + dx, HOME.y + dy));
    let steps = 0, still = 0;
    for (let i = 0; i < 16; i++) {
      const { x, y, facingDeg } = rt;
      eq(h.tickMobs([id], MOB_AI_DT_SEC)[0]?.error, null);
      if (Math.hypot(rt.x - x, rt.y - y) > EPS) {
        steps++;
        const actual = Math.atan2(rt.y - y, rt.x - x) * 180 / Math.PI;
        ok(Number.isFinite(rt.facingDeg) && Math.abs(rt.facingDeg - actual) < EPS,
          'Facing must be finite and follow the actual displacement');
      } else {
        still++;
        eq(rt.facingDeg, facingDeg, 'No confirmed displacement leaves the heading alone');
      }
    }
    if (blocked) {
      eq(steps, 0);
      eq(rt.facingDeg, 37);
    } else {
      ok(steps > 0 && still > 0, 'Fixture exercises movement and a still frame');
      ok(Math.abs(rt.facingDeg - Math.atan2(dy, dx) * 180 / Math.PI) < EPS, 'Fixture walks its axis');
    }
  }
  run(8, 0, false);
  run(0, -8, false);
  run(8, 0, true);
});

test('FND825 actual bamboo creature owns its aim even when it repeats the prior value', () => {
  function setup() {
    const {world,players}=stubWorld();
    const h=new MobHost({...world,probe:(x,y)=>x>HOME.x+.7&&Math.abs(y-HOME.y)<.10},{rng:mulberry32(1)});
    const id='bamboo-facing#1',def=MOB_BY_ID.get('mob_samurai_bamboo');
    if(!def)throw new Error('Missing real bamboo species');
    h.addMob(id,def,HOME.x,HOME.y);
    const rt=h.runtimeOf(id)!;
    const target=player(HOME.x+8,HOME.y);
    players.push(target);
    return {h,id,rt,target};
  }
  const a=setup(),b=setup();
  let divergent=false;
  for(let i=0;i<20;i++) {
    const {x,y}=a.rt;
    eq(a.h.tickMobs([a.id],MOB_AI_DT_SEC)[0]?.error,null);
    if(Math.hypot(a.rt.x-x,a.rt.y-y)>EPS) {
      const step=Math.atan2(a.rt.y-y,a.rt.x-x)*180/Math.PI;
      const aim=Math.atan2(a.target.y-a.rt.y,a.target.x-a.rt.x)*180/Math.PI;
      if(Math.abs(step-aim)>10) {
        eq(a.rt.facingDeg,aim);
        b.rt.facingDeg=aim; // real same-value assignment during the identical tick
        eq(b.h.tickMobs([b.id],MOB_AI_DT_SEC)[0]?.error,null);
        eq([b.rt.x,b.rt.y],[a.rt.x,a.rt.y]);
        eq(b.rt.facingDeg,aim);
        divergent=true;
        break;
      }
    }
    eq(b.h.tickMobs([b.id],MOB_AI_DT_SEC)[0]?.error,null);
  }
  ok(divergent,'Real species must aim separately on a visibly steered move');
});

report('WS-FND-218');

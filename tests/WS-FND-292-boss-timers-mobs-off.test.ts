/**
 * WS-FND-292 —— `mobs: false` 的世界里,Boss 副本的时间驱动计时(破防眩晕倒计时 / 阶段切换 / P2 时间护盾「8 秒未破盾则回血」)必须照常流失。
 *
 * ## 症状(探针复现 → 本套件用真世界钉死)
 *
 * `bossRaid.tickBosses(dt)` 是这些计时的**唯一**推进点(`bosses/runtime.ts`:「时间走 `tickBosses(dt)`」),
 * 而全仓只有 `world_sim.ts#tick` 里一处调用,且它写在 `if (this.mobsOn) { … if (aiDue) { … if (bossDue) {…} } }` 里面。
 * 召唤 / 伤害 / 破防三个入口(`summonBoss` / `damageBoss` / `tryBreakBoss`)却**没有** `mobsOn` 守卫 ⇒
 * `mobs: false` 的世界里 Boss 一旦被召唤:
 *   · 破防后的眩晕 `stunnedSec` 永远停在起点(果冻王 6 秒),Boss 永远「四脚朝天」,全队暴击加成永不结束;
 *   · P2 时间护盾 `shieldSec` 永远停在 8 秒、`healedBack` 永远 0 ⇒ 「8 秒内未切断供能则回血」永不发生;
 *   · 血量到了阶段阈值也不会切阶段(阶段切换同样只在 `tickBosses` 里)。
 * 修前探针读数(裸 `WorldSim`,`sizeCells: 48`,240 帧):mobs:false `tickBosses` 调用 0 次、`stunnedSec` 恒 6、`shieldSec` 恒 8、
 * 回血 0;mobs:true 调用 60 次、`stunnedSec` 归 0、护盾回血 12540。
 *
 * ⚠️ 生产里 `scripts/play.ts` 对所有世界一律传 `mobs: true`(`assemble({ …, mobs: true })`),所以这是**休眠缺陷 / 测试装配缺陷**,
 *    不是线上现象:`mobs:false` 只在 `new WorldSim` / `assemble` 的测试与显式关怪装配里出现(与 WS-FND-289 同族)。
 *
 * ## 判据
 *
 * 期望值一律写**字面量**(不取被测模块的导出常量,取了就是同义反复):
 *   8Hz 块 = 每 4 个快帧一次,每次 0.125 秒(32Hz ÷ 4 = 8Hz ⇒ 0.125s)。
 *   果冻王破防眩晕 6 秒(`BREAK_STUN_SEC`)⇒ 48 个块 = 192 帧期满。
 *   时间巨像 P2 护盾 8 秒、护盾血量 = 15% maxHp、回血 = 20% maxHp(`phases.ts`);2 人副本 maxHp = 62700 ⇒
 *   受伤 40% 后 hp = 37620,护盾 shieldHp = 9405,回血 12540 ⇒ 50160;护盾 64 个块 = 256 帧后归零并回血。
 * 且 `mobs:false` 与 `mobs:true` 两种装配下,**同一个 Boss、同一个场景、同一个推进帧数**的读数序列与整个 `BossState` 必须逐项相等
 * —— `mobs:true` 一侧同时是「修复不许让它多推进 / 少推进」的负对照(同族的 4 倍速缺陷见 `tests/WS-FND-71` FND71-11)。
 *
 * ## 夹具
 *
 * 裸 `new WorldSim`(与 `WS-FND-289` / `WS-05` 同写法,不经房间、不外呼、不占端口);`rng` 注入固定种子。
 * 场景搭建一律走 `bossRaid` 的真入口(`summon` / `damage` / `tryBreak` / 一次手动 `tickBosses` 切阶段,与 WS-05 W5-47 同写法),
 * 之后**只用 `sim.tick()`** 推进。
 *
 * ⚠️ 诚实边界:这是服务端世界层的读数,不是真浏览器 / 真 ws;`mobs:true` 的世界里可能刷怪,
 *    序列相等本身就证明了「该世界在这几百帧里没有额外改写这些计时器」,判据里同时断言了 `hitCount === 0`。
 *
 * 运行:`tsx tests/WS-FND-292-boss-timers-mobs-off.test.ts`(Node 22 不能直接跑 .ts)
 */
import { test, ok, eq, near, report, mulberry32 } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { makeMemoryOfferingPort } from '../server/src/bosses/runtime.ts';
import type { BossTickReport } from '../server/src/bosses/runtime.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const JELLY = 'boss_jelly_king';
const CHRONOS = 'boss_chronos_colossus';

/** 两个玩家:p1 是施术者 / 站场的人,p2 是被整蛊的人(判据 9 用)。 */
function scene(mobs: boolean): WorldSim {
  const sim = new WorldSim({ sizeCells: 48, mobs, rng: mulberry32(7) });
  sim.addPlayer('p1', 24.5, 24.5);
  sim.addPlayer('p2', 25.5, 24.5);
  return sim;
}

/** 祭坛召唤(走 `bossRaid.summon` 真入口:祭品由内存口扣)。 */
function summon(sim: WorldSim, bossId: string, itemId: number): void {
  const port = makeMemoryOfferingPort({ p1: { [itemId]: 1 } });
  const r = sim.bossRaid.summon(
    { bossId, itemId, hasAltar: true, altarX: 200, altarY: 200, townCenterX: 0, townCenterY: 0, playerCount: 2, alreadyAlive: false, ownerId: 'p1' },
    port,
  );
  eq(r.ok, true, `前置:${bossId} 召唤落地`);
}

/** 果冻王:打到 P3 阈值以下 → 手动一次 tickBosses 切阶段 → 吸气口喂食破防 ⇒ 眩晕 6 秒起算。 */
function jellyBroken(sim: WorldSim): void {
  summon(sim, JELLY, 734);
  const st = sim.bossRaid.stateOf(JELLY)!;
  sim.bossRaid.damage(JELLY, Math.round(st.hp * 0.85));
  sim.bossRaid.tickBosses(0.5);
  const br = sim.bossRaid.tryBreak(JELLY, { phaseIndex: 2, suctionActive: true, feedItem: 228, lit: true, distanceToMouth: 1.5, mouthRadius: 3 });
  eq(br.ok, true, '前置:果冻王破防成功');
  eq(sim.bossRaid.stateOf(JELLY)!.stunnedSec, 6, '前置:眩晕起点 6 秒');
}

/** 时间巨像:打 40% → 手动一次 tickBosses 切到 P2(切换帧不递减)⇒ 护盾 8 秒起算、护盾血量 9405。 */
function chronosShielded(sim: WorldSim): void {
  summon(sim, CHRONOS, 741);
  const st = sim.bossRaid.stateOf(CHRONOS)!;
  eq(st.maxHp, 62700, '前置:2 人副本时间巨像 maxHp');
  sim.bossRaid.damage(CHRONOS, Math.round(st.maxHp * 0.4));
  eq(st.hp, 37620, '前置:受伤 40% 后 hp');
  sim.bossRaid.tickBosses(0.5);
  eq(st.phaseIndex, 1, '前置:已切到 P2');
  eq(st.shieldSec, 8, '前置:护盾窗口 8 秒起算');
  eq(st.shieldHp, 9405, '前置:护盾血量 = 15% maxHp');
}

/** 222 充气大锤(`stunSec` 2.5)整蛊 p2;`impulse: 0` ⇒ 不击退。落点同 WS-FND-289。 */
function prankStun(sim: WorldSim): void {
  const r = sim.applyPrankToTarget('p1', 'p2', { toyId: 222, stunSec: 2.5, impulse: 0, moveTiles: 0, flag: '' });
  eq(r.applied, true, '前置:整蛊落地');
  ok(sim.vitals.stunOf('p2') > 0, '前置:p2 被定住');
}

interface Spy {
  bossCalls: number;
  bossDts: number[];
  timerCalls: number;
  timerDts: number[];
}

/** 给 `tickBosses` 与 `vitals.stepTimers` 挂旁路计数(只记账,行为照旧)。 */
function spy(sim: WorldSim): Spy {
  const rec: Spy = { bossCalls: 0, bossDts: [], timerCalls: 0, timerDts: [] };
  const origBoss = sim.bossRaid.tickBosses.bind(sim.bossRaid);
  sim.bossRaid.tickBosses = (dt: number): BossTickReport => {
    rec.bossCalls += 1;
    rec.bossDts.push(dt);
    return origBoss(dt);
  };
  const origTimers = sim.vitals.stepTimers.bind(sim.vitals);
  sim.vitals.stepTimers = (dt: number): void => {
    rec.timerCalls += 1;
    rec.timerDts.push(dt);
    origTimers(dt);
  };
  return rec;
}

/** 返回 [推进前, 第 1 帧后, …, 第 n 帧后] 的读数(下标 = 已推进的帧数)。 */
function series(mobs: boolean, setup: (sim: WorldSim) => void, read: (sim: WorldSim) => number, ticks: number): number[] {
  const sim = scene(mobs);
  setup(sim);
  const out = [read(sim)];
  for (let i = 0; i < ticks; i += 1) {
    sim.tick();
    out.push(read(sim));
  }
  eq(sim.hitCount, 0, '前置:这几百帧里没有任何怪 / Boss 技能打中玩家(否则读数会被命中改写,序列不可比)');
  return out;
}

/** 逐项近似比较(迭代减法与闭式在浮点上差一两个 ulp,不是容差放水:eps 比一个块的 0.125 小 8 个数量级)。 */
function nearSeries(actual: number[], expected: number[], what: string): void {
  eq(actual.length, expected.length, `${what}:序列长度`);
  for (let i = 0; i < expected.length; i += 1) near(actual[i]!, expected[i]!, 1e-9, `${what}:第 ${i} 帧`);
}

/** 果冻王眩晕:每 4 帧(一个 8Hz 块)少 0.125 秒,下限 0。 */
const expectJellyStun = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => Math.max(0, 6 - 0.125 * Math.floor(i / 4)));
/** 时间巨像护盾(手动切阶段、切换帧不递减 ⇒ 起点 8 秒):每块少 0.125 秒,下限 0。 */
const expectShield = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => Math.max(0, 8 - 0.125 * Math.floor(i / 4)));
/** 回血:护盾 64 块 = 256 帧后归零,当帧回 20% maxHp = 12540。 */
const expectHp = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => (i >= 256 ? 50160 : 37620));
const expectHealed = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => (i >= 256 ? 12540 : 0));

const stunnedOf = (sim: WorldSim): number => sim.bossRaid.stateOf(JELLY)!.stunnedSec;
const shieldOf = (sim: WorldSim): number => sim.bossRaid.stateOf(CHRONOS)!.shieldSec;
const hpOf = (sim: WorldSim): number => sim.bossRaid.stateOf(CHRONOS)!.hp;
const healedOf = (sim: WorldSim): number => sim.bossRaid.stateOf(CHRONOS)!.healedBack;

/** 整个 `BossState` 的结构化快照(含 hp / 阶段 / 计时 / 施法计数 / 分身),用来比两种装配是否逐项相等。 */
const stateJson = (sim: WorldSim, bossId: string): string => JSON.stringify(sim.bossRaid.stateOf(bossId));

/* ═════════════════════ 眩晕(a) ═════════════════════ */

test('FND292-1 ★ mobs:false 破防眩晕:每个 8Hz 块少 0.125 秒、192 帧期满归零,期满那一块 lastBossTick.stunEnded 含该 Boss', () => {
  const sim = scene(false);
  jellyBroken(sim);
  const got = [stunnedOf(sim)];
  const endedAt: number[] = [];
  /* `lastBossTick` 只在 8Hz 块上被换成新的报告对象,块与块之间的 3 帧保持原样 ⇒ 用对象身份判断「这一帧有没有新报告」,
     否则期满那一块的报告会在随后 3 帧被重复数(判据自身的计数口径,不是放宽期望)。 */
  let seenReport = sim.lastBossTick;
  for (let i = 0; i < 240; i += 1) {
    sim.tick();
    got.push(stunnedOf(sim));
    if (sim.lastBossTick !== seenReport) {
      seenReport = sim.lastBossTick;
      if (seenReport.stunEnded.includes(JELLY)) endedAt.push(i + 1);
    }
  }
  nearSeries(got, expectJellyStun(240), '★ mobs:false 的 stunnedSec 逐帧序列(修前:恒为 6,一格不降)');
  eq(stunnedOf(sim), 0, '★ 240 帧(7.5 秒)后眩晕必须已期满');
  eq(sim.bossRaid.stateOf(JELLY)!.critBonus, 0, '★ 期满后全队暴击加成清零');
  eq(endedAt, [192], '★ stunEnded 只在期满那一块(第 192 帧)出现一次(修前:lastBossTick 永远是初值,一次都没有)');
  eq(sim.hitCount, 0, '前置:没有任何命中');
});

test('FND292-2 ★ mobs:true 破防眩晕(负对照):同一序列,不多推进也不少推进', () => {
  nearSeries(series(true, jellyBroken, stunnedOf, 240), expectJellyStun(240), '★ mobs:true 的 stunnedSec 逐帧序列');
});

test('FND292-3 ★ 眩晕场景:mobs:false 与 mobs:true 逐帧序列逐项相等,期末整个 BossState 逐字相等', () => {
  const off = series(false, jellyBroken, stunnedOf, 240);
  const on = series(true, jellyBroken, stunnedOf, 240);
  console.log(`  读数 mobs:false stunnedSec 前 12 项: ${off.slice(0, 12).join(', ')}`);
  console.log(`  读数 mobs:true  stunnedSec 前 12 项: ${on.slice(0, 12).join(', ')}`);
  console.log(`  读数 期满帧: mobs:false=${off.findIndex((v) => v === 0)} mobs:true=${on.findIndex((v) => v === 0)}(-1 = 没期满)`);
  nearSeries(off, on, '★ mobs:false 对 mobs:true');
  const a = scene(false);
  const b = scene(true);
  jellyBroken(a);
  jellyBroken(b);
  for (let i = 0; i < 240; i += 1) {
    a.tick();
    b.tick();
  }
  eq(stateJson(a, JELLY), stateJson(b, JELLY), '★ 240 帧后整个 BossState 两种装配逐字相等');
});

/* ═════════════════════ 时间护盾回血(b) ═════════════════════ */

test('FND292-4 ★ mobs:false 时间护盾:shieldSec 每块少 0.125、256 帧归零,当帧回血 12540,之后不再变', () => {
  const sim = scene(false);
  chronosShielded(sim);
  const shield = [shieldOf(sim)];
  const hp = [hpOf(sim)];
  const healed = [healedOf(sim)];
  for (let i = 0; i < 288; i += 1) {
    sim.tick();
    shield.push(shieldOf(sim));
    hp.push(hpOf(sim));
    healed.push(healedOf(sim));
  }
  nearSeries(shield, expectShield(288), '★ mobs:false 的 shieldSec 逐帧序列(修前:恒为 8)');
  eq(hp, expectHp(288), '★ mobs:false 的 hp 逐帧序列:第 256 帧起 37620 → 50160(修前:恒为 37620,「8 秒未破盾则回血」永不发生)');
  eq(healed, expectHealed(288), '★ mobs:false 的 healedBack 逐帧序列:恰在第 256 帧 +12540、只回一次');
  eq(sim.hitCount, 0, '前置:没有任何命中');
});

test('FND292-5 ★ mobs:true 时间护盾(负对照):同一序列,不多推进也不少推进', () => {
  nearSeries(series(true, chronosShielded, shieldOf, 288), expectShield(288), '★ mobs:true 的 shieldSec 逐帧序列');
  eq(series(true, chronosShielded, hpOf, 288), expectHp(288), '★ mobs:true 的 hp 逐帧序列');
  eq(series(true, chronosShielded, healedOf, 288), expectHealed(288), '★ mobs:true 的 healedBack 逐帧序列');
});

test('FND292-6 ★ 护盾场景:mobs:false 与 mobs:true 每一帧的整个 BossState 逐字相等(含 phaseSec / castCd / casts / pointerDeg)', () => {
  const a = scene(false);
  const b = scene(true);
  chronosShielded(a);
  chronosShielded(b);
  const bad: number[] = [];
  for (let i = 1; i <= 288; i += 1) {
    a.tick();
    b.tick();
    if (stateJson(a, CHRONOS) !== stateJson(b, CHRONOS)) bad.push(i);
  }
  eq(bad, [], '★ 两种装配的 BossState 在每一帧都逐字相等(列出的是不相等的帧号)');
  console.log(`  读数 288 帧后 casts: mobs:false=${a.bossRaid.stateOf(CHRONOS)!.casts} mobs:true=${b.bossRaid.stateOf(CHRONOS)!.casts}`);
  ok(a.bossRaid.stateOf(CHRONOS)!.casts > 0, '前置:施法计数确实在走(否则「相等」是两边都停着)');
});

test('FND292-7 ★ 阶段切换也由 sim.tick 驱动:mobs:false 不手动 tickBosses,第 4 帧切 P2、护盾起算,第 260 帧回血;两种装配逐帧相等', () => {
  const run = (mobs: boolean): { phase: number[]; shield: number[]; hp: number[]; switchedAt: number[] } => {
    const sim = scene(mobs);
    summon(sim, CHRONOS, 741);
    const st = sim.bossRaid.stateOf(CHRONOS)!;
    sim.bossRaid.damage(CHRONOS, Math.round(st.maxHp * 0.4));
    eq(st.phaseIndex, 0, '前置:受伤后尚未切阶段(阶段切换只发生在 tickBosses 里)');
    const phase = [st.phaseIndex];
    const shield = [st.shieldSec];
    const hp = [st.hp];
    const switchedAt: number[] = [];
    /* 同 FND292-1:`lastBossTick` 只在 8Hz 块上换新对象,用对象身份判断「这一帧有没有新报告」,避免同一份报告被重复数。 */
    let seenReport = sim.lastBossTick;
    for (let i = 0; i < 268; i += 1) {
      sim.tick();
      phase.push(st.phaseIndex);
      shield.push(st.shieldSec);
      hp.push(st.hp);
      if (sim.lastBossTick !== seenReport) {
        seenReport = sim.lastBossTick;
        if (seenReport.phaseSwitched.includes(CHRONOS)) switchedAt.push(i + 1);
      }
    }
    return { phase, shield, hp, switchedAt };
  };
  const off = run(false);
  const on = run(true);
  /* 第 4 帧(第 1 块)切 P2 并起算 8 秒(切换帧不递减);之后每块 -0.125,第 65 块 = 第 260 帧归零并回血 12540。
     回血后 hp = 50160 / 62700 = 0.8,高于 P2 阈值 0.65 ⇒ 下一块(第 264 帧)`tickBoss` 按血量比把阶段切回 P1(这是
     `phases.ts#tickBoss` 的真实语义,不是缺陷):phaseIndex 在第 264 帧回 0,`phaseSwitched` 在第 4 与第 264 帧各出现一次。 */
  const expPhase = Array.from({ length: 269 }, (_, i) => (i >= 4 && i < 264 ? 1 : 0));
  const expShield = Array.from({ length: 269 }, (_, i) => (i < 4 ? 0 : Math.max(0, 8 - 0.125 * (Math.floor(i / 4) - 1))));
  const expHp = Array.from({ length: 269 }, (_, i) => (i >= 260 ? 50160 : 37620));
  eq(off.phase, expPhase, '★ mobs:false 的 phaseIndex 逐帧序列(修前:恒为 0,永不切阶段)');
  nearSeries(off.shield, expShield, '★ mobs:false 的 shieldSec 逐帧序列');
  eq(off.hp, expHp, '★ mobs:false 的 hp 逐帧序列');
  eq(off.switchedAt, [4, 264], '★ lastBossTick.phaseSwitched 只在第 4 帧(切 P2)与第 264 帧(回血后按血量比切回 P1)各出现一次');
  eq(on.phase, expPhase, '负对照:mobs:true 的 phaseIndex 逐帧序列');
  nearSeries(on.shield, expShield, '负对照:mobs:true 的 shieldSec 逐帧序列');
  eq(on.hp, expHp, '负对照:mobs:true 的 hp 逐帧序列');
  eq(on.switchedAt, [4, 264], '负对照:mobs:true 的 phaseSwitched 只在第 4 帧(切 P2)与第 264 帧(回血后切回 P1)各出现一次');
});

/* ═════════════════════ 节拍:每个 8Hz 块只推一次(c) ═════════════════════ */

test('FND292-8 ★ 节拍与量纲:tickBosses 只在每第 4 帧调用恰好 1 次、dt 恒为 0.125;mobs:false 与 mobs:true 同,不出现「一块推两次」', () => {
  for (const mobs of [false, true]) {
    const tag = `mobs:${String(mobs)}`;
    const sim = scene(mobs);
    jellyBroken(sim);
    const rec = spy(sim);
    const inc: number[] = [];
    for (let f = 1; f <= 240; f += 1) {
      const before = rec.bossCalls;
      sim.tick();
      inc.push(rec.bossCalls - before);
    }
    const expected = Array.from({ length: 240 }, (_, i) => ((i + 1) % 4 === 0 ? 1 : 0));
    eq(inc, expected, `★ ${tag}:每帧的 tickBosses 调用增量(第 4 / 8 / … 帧为 1,其余为 0;修前 mobs:false 全为 0)`);
    eq(rec.bossCalls, 60, `★ ${tag}:240 帧共调用 60 次(= 7.5 秒 × 8Hz)`);
    eq([...new Set(rec.bossDts)], [0.125], `★ ${tag}:dt 只有 0.125 一个取值(不是 SIM_SLOW_DT = 0.5,也不是快帧 1/32)`);
  }
});

/* ═════════════════════ 与 289 的玩家计时器同块 (d) ═════════════════════ */

test('FND292-9 ★ 与 WS-FND-289 的玩家计时器同块不冲突:同一世界里 Boss 眩晕与玩家眩晕各自逐帧等于单独存在时的序列,stepTimers / tickBosses 每块各恰 1 次', () => {
  for (const mobs of [false, true]) {
    const tag = `mobs:${String(mobs)}`;
    /* 单独存在时的基准:只有 Boss 眩晕 / 只有玩家眩晕。 */
    const bossAlone = series(mobs, jellyBroken, stunnedOf, 120);
    const playerAlone = series(mobs, prankStun, (s) => s.vitals.stunOf('p2'), 120);
    /* 同一个世界里两者并存。 */
    const sim = scene(mobs);
    jellyBroken(sim);
    prankStun(sim);
    const rec = spy(sim);
    const boss = [stunnedOf(sim)];
    const player = [sim.vitals.stunOf('p2')];
    const bossInc: number[] = [];
    const timerInc: number[] = [];
    for (let f = 1; f <= 120; f += 1) {
      const b0 = rec.bossCalls;
      const t0 = rec.timerCalls;
      sim.tick();
      boss.push(stunnedOf(sim));
      player.push(sim.vitals.stunOf('p2'));
      bossInc.push(rec.bossCalls - b0);
      timerInc.push(rec.timerCalls - t0);
    }
    nearSeries(boss, bossAlone, `★ ${tag}:并存时 Boss 眩晕序列 = 单独存在时`);
    nearSeries(player, playerAlone, `★ ${tag}:并存时玩家眩晕序列 = 单独存在时`);
    const expected = Array.from({ length: 120 }, (_, i) => ((i + 1) % 4 === 0 ? 1 : 0));
    eq(bossInc, expected, `★ ${tag}:tickBosses 每块恰 1 次`);
    eq(timerInc, expected, `★ ${tag}:vitals.stepTimers 每块恰 1 次(Boss 修复不许让 289 的玩家计时器重复推进)`);
    eq([...new Set(rec.timerDts)], [0.125], `★ ${tag}:stepTimers 的 dt 仍是 0.125`);
    eq(sim.hitCount, 0, `前置:${tag} 没有任何命中`);
  }
});

/* ═════════════════════ 没有 Boss 时的开销 (e) ═════════════════════ */

test('FND292-10 ★ 没有 Boss:mobs:false 每块只做一次空 tickBosses(与 mobs:true 同),不造出状态、不改任何东西', () => {
  for (const mobs of [false, true]) {
    const tag = `mobs:${String(mobs)}`;
    const sim = scene(mobs);
    eq(sim.bossRaid.size, 0, `前置:${tag} 没有在场 Boss`);
    const rec = spy(sim);
    const reports: BossTickReport[] = [];
    for (let i = 0; i < 64; i += 1) {
      sim.tick();
      reports.push(sim.lastBossTick);
    }
    eq(rec.bossCalls, 16, `★ ${tag}:64 帧 = 16 块 ⇒ tickBosses 恰 16 次(修前 mobs:false 为 0 次)`);
    eq(sim.bossRaid.size, 0, `★ ${tag}:空转不凭空造出 Boss`);
    eq(sim.bossRaid.aliveIds(), [], `★ ${tag}:aliveIds 仍为空`);
    eq(sim.bossRaid.snapshots(), [], `★ ${tag}:snapshots 仍为空`);
    eq(sim.lastBossTick, { ticked: 0, phaseSwitched: [], stunEnded: [] }, `★ ${tag}:lastBossTick 是空报告`);
    ok(reports.every((r) => r.ticked === 0 && r.phaseSwitched.length === 0 && r.stunEnded.length === 0), `★ ${tag}:每一帧的报告都是空的`);
  }
  /* 开销读数(只打印不断言:毫秒级计时在并行负载下有噪声)。`tickBosses` 本身没有 size === 0 的早退,
     空转 = 一次 aliveIds()(空数组 + sort)+ 两个空数组 + 一个报告对象。 */
  const sim = scene(false);
  const N = 200000;
  const t0 = performance.now();
  for (let i = 0; i < N; i += 1) sim.bossRaid.tickBosses(0.125);
  const us = ((performance.now() - t0) * 1000) / N;
  console.log(`  读数 空 Boss 运行时 tickBosses 单次 ≈ ${us.toFixed(3)} µs;mobs:false 每秒 8 次 ⇒ ≈ ${(us * 8).toFixed(2)} µs/秒`);
});

report('WS-FND-292-boss-timers-mobs-off');

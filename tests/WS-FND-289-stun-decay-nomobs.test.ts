/**
 * WS-FND-289 —— `mobs: false` 的世界里,玩家计时器(眩晕 / 无敌帧 / 回血延迟 / 致盲)必须照常流失。
 *
 * ## 症状(读码推断 → 本套件用真世界复现)
 *
 * `vitals.stepTimers(dt)` 是这四个计时器的**唯一**流失点,全仓只有 `world_sim.ts#resolveMobStrikes`
 * 里两处调用;而 `resolveMobStrikes` 只在 `tick` 的 `if (this.mobsOn) { if (aiDue) { … } }` 里被调。
 * 于是 `mobs: false` 的世界(`design` / `plain` / 一批测试装配)里没有任何代码推进这些计时器:
 *   · 整蛊把人眩晕后 `vitals.stunOf` 永远 > 0 ⇒ `applyPlayerMove` 一直拒绝 MOVE(`STUNNED`),被整蛊的人再也动不了;
 *   · 受击后无敌帧永不结束、回血延迟永不走完 ⇒ 被打一次之后再也不掉血、再也不回血;
 *   · 致盲永不消退 ⇒ 视野半径永远减半。
 *
 * ## 判据
 *
 * 期望值一律写**字面量**(不取被测模块的导出常量,取了就是同义反复):
 *   8Hz 块 = 每 4 个快帧一次,每次 0.125 秒(32Hz ÷ 4 = 8Hz ⇒ 0.125s)。
 *   整蛊玩具 222 的 `stunSec` = 2.5(`prank/toys.ts`)⇒ 20 个块 = 80 帧期满。
 *   受击无敌帧 0.35 秒、回血延迟 6 秒、回血 1 点/秒(`combat/vitals.ts` 的三个常量)。
 * 且 `mobs:false` 与 `mobs:true` 两种装配下,**同一个玩家、同一个时长、同一个推进帧数**的读数序列必须逐项相等
 * —— `mobs:true` 一侧同时是「修复不许让它多推进 / 少推进」的负对照(历史上这里出过 4 倍速缺陷,见 FND71-11)。
 *
 * ## 夹具
 *
 * 裸 `new WorldSim`(与 `WS-FND-71` 同写法,不经房间、不外呼、不占端口);`rng` 注入固定种子。
 * 整蛊走世界侧真入口 `applyPrankToTarget`(`USE_ITEM` 221..255 分支的落点,与 `WS-FND-261` 的 222 同一条路),
 * 受击走 `vitals.applyDamage`(PvP / Boss 技能的真落账口)。
 *
 * ⚠️ 诚实边界:这是服务端世界层的读数,不是真浏览器 / 真 ws;`mobs:true` 的世界里可能刷怪,
 *    序列相等本身就证明了「该世界在这几百帧里没有额外改写这些计时器」,判据里同时断言了 `hitCount === 0`。
 *
 * 运行:`tsx tests/WS-FND-289-stun-decay-nomobs.test.ts`(Node 22 不能直接跑 .ts)
 */
import { test, ok, eq, near, report, mulberry32 } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

/** 两个玩家:p1 是施术者 / 受害者(视判据而定),p2 是被整蛊的人。 */
function scene(mobs: boolean): WorldSim {
  const sim = new WorldSim({ sizeCells: 24, mobs, rng: mulberry32(7) });
  sim.addPlayer('p1', 12.5, 12.5);
  sim.addPlayer('p2', 13.5, 12.5);
  return sim;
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
  eq(sim.hitCount, 0, '前置:这几百帧里没有任何怪打中玩家(否则计时器会被命中改写,序列不可比)');
  return out;
}

/** 222 充气大锤(`stunSec` 2.5);`impulse: 0` ⇒ 不击退,免得位移干扰与计时器无关的读数。 */
const prankStun = (sim: WorldSim): void => {
  const r = sim.applyPrankToTarget('p1', 'p2', { toyId: 222, stunSec: 2.5, impulse: 0, moveTiles: 0, flag: '' });
  eq(r.applied, true, '前置:整蛊落地');
  ok(sim.vitals.stunOf('p2') > 0, '前置:p2 被定住');
};
const hurt = (sim: WorldSim): void => {
  const r = sim.vitals.applyDamage('p1', 10);
  eq(r.applied, 10, '前置:p1 挨了 10 点');
};
const blind = (sim: WorldSim): void => {
  eq(sim.vitals.applyBlind('p1', 2), 2, '前置:p1 被致盲 2 秒');
};

const stunOfP2 = (sim: WorldSim): number => sim.vitals.stunOf('p2');
const iframeOfP1 = (sim: WorldSim): number => sim.vitals.get('p1')!.iframeSec;
const hpOfP1 = (sim: WorldSim): number => sim.vitals.get('p1')!.hp;
const blindOfP1 = (sim: WorldSim): number => sim.vitals.blindOf('p1');

/** 逐项近似比较(迭代减法与闭式在浮点上差一两个 ulp,不是容差放水:eps 比一个块的 0.125 小 8 个数量级)。 */
function nearSeries(actual: number[], expected: number[], what: string): void {
  eq(actual.length, expected.length, `${what}:序列长度`);
  for (let i = 0; i < expected.length; i += 1) near(actual[i]!, expected[i]!, 1e-9, `${what}:第 ${i} 帧`);
}

/** 眩晕:每 4 帧(一个 8Hz 块)少 0.125 秒,下限 0。 */
const expectStun = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => Math.max(0, 2.5 - 0.125 * Math.floor(i / 4)));
/** 无敌帧:0.35 秒起步,同样每块 0.125。 */
const expectIframe = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => Math.max(0, 0.35 - 0.125 * Math.floor(i / 4)));
/** 致盲:2 秒起步。 */
const expectBlind = (n: number): number[] => Array.from({ length: n + 1 }, (_, i) => Math.max(0, 2 - 0.125 * Math.floor(i / 4)));

/* ═════════════════════ 眩晕 ═════════════════════ */

test('FND289-1 ★ mobs:false 眩晕:每个 8Hz 块少 0.125 秒、80 帧期满归零,期满后 NORMAL 且移动闸放行', () => {
  const sim = scene(false);
  prankStun(sim);
  eq(sim.bodyStateOf('p2'), 'STUNNED', '前置:眩晕中身体状态 STUNNED');
  eq(sim.applyPlayerMove('p2', 13.5, 12.5), false, '前置:眩晕中 MOVE 被拒');
  eq(sim.lastMoveRejection, 'STUNNED', '前置:拒绝原因是 STUNNED');
  const got = [sim.vitals.stunOf('p2')];
  for (let i = 0; i < 120; i += 1) {
    sim.tick();
    got.push(sim.vitals.stunOf('p2'));
  }
  eq(got, expectStun(120), '★ mobs:false 的 stunOf 逐帧序列(修前:恒为 2.5,一格不降)');
  eq(sim.vitals.stunOf('p2'), 0, '★ 120 帧(3.75 秒)后眩晕必须已期满');
  eq(sim.bodyStateOf('p2'), 'NORMAL', '★ 期满后身体状态回 NORMAL');
  sim.applyPlayerMove('p2', 13.5, 12.5);
  ok(sim.lastMoveRejection !== 'STUNNED', '★ 期满后移动闸不再因 STUNNED 拒绝');
});

test('FND289-2 ★ mobs:true 眩晕(负对照):同一序列,不多推进也不少推进', () => {
  eq(series(true, prankStun, stunOfP2, 120), expectStun(120), '★ mobs:true 的 stunOf 逐帧序列');
});

test('FND289-3 ★ 眩晕:mobs:false 与 mobs:true 逐 tick 序列逐项相等(前 120 帧)', () => {
  const off = series(false, prankStun, stunOfP2, 120);
  const on = series(true, prankStun, stunOfP2, 120);
  console.log(`  读数 mobs:false stunOf 前 20 项: ${off.slice(0, 20).join(', ')}`);
  console.log(`  读数 mobs:true  stunOf 前 20 项: ${on.slice(0, 20).join(', ')}`);
  console.log(`  读数 期满帧: mobs:false=${off.findIndex((v) => v === 0)} mobs:true=${on.findIndex((v) => v === 0)}(-1 = 没期满)`);
  eq(off, on, '★ 两种装配的 stunOf 序列必须逐项相等');
});

/* ═════════════════════ 无敌帧 ═════════════════════ */

test('FND289-4 ★ mobs:false 无敌帧:0.35 秒按块流失(第 12 帧归零),不是永久无敌', () => {
  const got = series(false, hurt, iframeOfP1, 40);
  eq(got[0], 0.35, '前置:挨打后无敌帧 0.35 秒');
  nearSeries(got, expectIframe(40), '★ mobs:false 的 iframeSec 序列(修前:恒为 0.35)');
  eq(got[40], 0, '★ 40 帧后无敌帧必须已结束');
});

test('FND289-5 ★ 无敌帧:mobs:false 与 mobs:true 逐 tick 序列逐项相等', () => {
  eq(series(false, hurt, iframeOfP1, 40), series(true, hurt, iframeOfP1, 40), '★ 两种装配的 iframeSec 序列');
});

/* ═════════════════════ 回血延迟 ═════════════════════ */

test('FND289-6 ★ mobs:false 回血延迟:6 秒内不回血,第 48 个块起每块回 0.125(1 点/秒)', () => {
  const got = series(false, hurt, hpOfP1, 260);
  const hp0 = got[0]!;
  ok(hp0 < 100, `前置:p1 掉了血(实得 ${hp0})`);
  /* 块序号 k = floor(帧/4);sinceHurt = 0.125k,k≥48 才 ≥ 6;此时无敌帧早已结束(k≥3)。 */
  const expected = Array.from({ length: 261 }, (_, i) => hp0 + 0.125 * Math.max(0, Math.floor(i / 4) - 47));
  nearSeries(got, expected, '★ mobs:false 的 hp 序列(修前:恒为受伤后的值,永不回血)');
  near(got[191]!, hp0, 1e-9, '★ 第 191 帧(第 47 块,延迟未满)仍未回血');
  ok(got[260]! > hp0, '★ 第 260 帧必须已经回了血');
});

test('FND289-7 ★ 回血延迟:mobs:false 与 mobs:true 逐 tick 序列逐项相等', () => {
  eq(series(false, hurt, hpOfP1, 260), series(true, hurt, hpOfP1, 260), '★ 两种装配的 hp 序列');
});

/* ═════════════════════ 致盲 ═════════════════════ */

test('FND289-8 ★ mobs:false 致盲:2 秒按块流失(64 帧归零),视野半径随之 16 → 32', () => {
  const sim = scene(false);
  blind(sim);
  eq(sim.viewRadiusOf('p1'), 16, '前置:致盲 ⇒ 视野减半(16)');
  const got = [sim.vitals.blindOf('p1')];
  for (let i = 0; i < 80; i += 1) {
    sim.tick();
    got.push(sim.vitals.blindOf('p1'));
  }
  eq(got, expectBlind(80), '★ mobs:false 的 blindOf 逐帧序列(修前:恒为 2)');
  eq(sim.viewRadiusOf('p1'), 32, '★ 致盲消退后视野恢复(32)');
});

test('FND289-9 ★ 致盲:mobs:false 与 mobs:true 逐 tick 序列逐项相等', () => {
  eq(series(false, blind, blindOfP1, 80), series(true, blind, blindOfP1, 80), '★ 两种装配的 blindSec 序列');
});

/* ═════════════════════ 节拍与量纲 ═════════════════════ */

test('FND289-10 ★ 节拍与量纲:前 3 帧不动,第 4 帧恰好少 0.125,第 8 帧恰好少 0.25(两种装配同)', () => {
  for (const mobs of [false, true]) {
    const s = series(mobs, prankStun, stunOfP2, 8);
    const tag = `mobs:${String(mobs)}`;
    eq(s.slice(0, 4), [2.5, 2.5, 2.5, 2.5], `${tag}:第 0..3 帧不在 8Hz 块上,不得流失(每帧推进会在这里露馅)`);
    eq(s[4], 2.375, `${tag}:第 4 帧(第一个 8Hz 块)恰好少 0.125(不是 0.5 = SIM_SLOW_DT,也不是 0.25 = 推进两次)`);
    eq(s.slice(5, 8), [2.375, 2.375, 2.375], `${tag}:第 5..7 帧不得流失`);
    eq(s[8], 2.25, `${tag}:第 8 帧恰好少 0.25`);
  }
});

/* ═════════════════════ beginFrame ═════════════════════ */

test('FND289-11 ★ 每个 8Hz 块清一次「本帧已命中」集合:隔了块之后同一攻击者能再打同一个人(两种装配同)', () => {
  /* `applyHit` 的 oncePerFrame 键是 `攻击者→玩家`,只由 `beginFrame()` 清空。
     `mobs:false` 的世界里没有生物 AI 去调 `applyHit`,但宿主 / 测试可以直接调;
     此时若 8Hz 块里漏了 `beginFrame()`,集合永不清空,第二次命中会被静默吞掉(不报错,只是再也打不中)。 */
  for (const mobs of [false, true]) {
    const tag = `mobs:${String(mobs)}`;
    const sim = scene(mobs);
    const first = sim.vitals.applyHit('m1', 'p1', 1, 1.0, 0, 0);
    ok(first.applied > 0, `${tag}:前置:第一击落地(实得 applied=${first.applied})`);
    const again = sim.vitals.applyHit('m1', 'p1', 1, 1.0, 0, 0);
    eq(again.applied, 0, `${tag}:前置:同一帧同一攻击者再打同一人不作数`);
    eq(again.blockedByIframe, false, `${tag}:前置:挡下它的是 oncePerFrame 集合,不是无敌帧(无敌帧挡下会标 blockedByIframe)`);
    for (let i = 0; i < 16; i += 1) sim.tick();
    near(sim.vitals.get('p1')!.iframeSec, 0, 1e-9, `${tag}:前置:16 帧(4 个块)后 0.35 秒无敌帧已结束`);
    const later = sim.vitals.applyHit('m1', 'p1', 1, 1.0, 0, 0);
    ok(later.applied > 0, `${tag}:★ 过了 8Hz 块后同一攻击者必须能再次命中(实得 applied=${later.applied},blockedByIframe=${String(later.blockedByIframe)})`);
  }
});

report('WS-FND-289-stun-decay-nomobs');

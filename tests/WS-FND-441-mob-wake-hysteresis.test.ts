/**
 * WS-FND-441 · 怪的唤醒迟滞(GAME-VISION G28)。
 *
 * 守的是「醒着的怪保持到更远才睡,睡着的怪进了唤醒半径才醒」。修前 `aoi.update()` 的唤醒与休眠共用同一个
 * 32 格半径(契约写明「无迟滞,离开立即冻结」)⇒ 玩家在 32 格边界上来回走一步,怪就反复睡醒;营地 38 格开张、
 * 玩家从营地跟前退几步到 32~38 格,醒着的怪立刻站桩。
 *
 * 口径(协调者 2026-12-04 裁定,逐条有判据):
 *   · 唤醒半径 = `AOI_WAKE_DISTANCE`(32,不动,含边界);
 *   · 入睡半径 = 唤醒半径 + 余量(`AOI_SLEEP_DISTANCE`),**只作用于已经醒着的怪**:醒着的怪出了入睡半径才睡(含边界);
 *   · 睡着的怪进了唤醒半径才醒:带内(32~入睡半径)的睡着的怪**不醒**;
 *   · **初始状态口径**:新登记的怪(不在 `activeMobs`)按唤醒判据 ⇒ 32~38 圈里新刷出来的怪睡着,这是预期不是缺陷
 *     (WS-FND-306 的 FND306-7 钉的就是它,本套件 FND441-5 / 10 再钉一次);
 *   · 余量取 6 = `CAMP_WAKE_DIST`(38)− `AOI_WAKE_DISTANCE`(32):入睡半径与营地开张半径对齐,FND441-1 钉这条等式。
 *
 * 基线上 `AOI_SLEEP_DISTANCE` 还不存在:判据用「应有的入睡半径」(= 营地开张半径)继续跑,
 * 基线才是行为红(怪被睡掉)而不是缺常量红。
 *
 * 运行:`tsx tests/WS-FND-441-mob-wake-hysteresis.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import * as aoiNs from '../server/src/mobs/aoi.ts';
import { AoiManager, AOI_WAKE_DISTANCE } from '../server/src/mobs/aoi.ts';
import { CAMP_WAKE_DIST, type MobCamp } from '../server/src/mobs/camps.ts';
import { FAST_PER_SLOW, WorldSim } from '../server/src/sim/world_sim.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const rawSleep = (aoiNs as unknown as Record<string, unknown>)['AOI_SLEEP_DISTANCE'];
const rawMargin = (aoiNs as unknown as Record<string, unknown>)['AOI_SLEEP_MARGIN'];
const SLEEP: number = typeof rawSleep === 'number' ? rawSleep : CAMP_WAKE_DIST;

type Step = { woke: string[]; slept: string[] };

/** 把唯一的玩家放到 (px, py) 后跑一次 AOI 更新。 */
function put(a: AoiManager, px: number, py = 0): Step {
  a.setPlayers([{ id: 'p', x: px, y: py, afk: false }]);
  return a.update();
}

function managerWith(...mobs: [string, number, number][]): AoiManager {
  const a = new AoiManager();
  for (const [id, x, y] of mobs) a.registerMob(id, x, y);
  return a;
}

/* ═════════════════════ 1 常量口径 ═════════════════════ */

test('FND441-1 入睡半径 = 唤醒半径 + 余量,余量 = 营地开张半径 − 唤醒半径(入睡半径与营地开张半径对齐)', () => {
  ok(typeof rawSleep === 'number', '★ 导出了 AOI_SLEEP_DISTANCE(修前没有)');
  ok(typeof rawMargin === 'number', '★ 导出了 AOI_SLEEP_MARGIN(修前没有)');
  eq(AOI_WAKE_DISTANCE, 32, '唤醒半径一个字没动(306 / 231 钉着)');
  ok(typeof rawMargin === 'number' && rawMargin > 0, `★ 余量 > 0(迟滞带非空;实际 ${String(rawMargin)})`);
  eq(rawSleep, AOI_WAKE_DISTANCE + (rawMargin as number), '★ AOI_SLEEP_DISTANCE = AOI_WAKE_DISTANCE + AOI_SLEEP_MARGIN');
  eq(rawSleep, CAMP_WAKE_DIST, `★ 入睡半径 = 营地开张半径 ${CAMP_WAKE_DIST}:营地开着时,醒着的怪不会因为玩家退几步就站桩`);
});

/* ═════════════════════ 2 带内保持 ═════════════════════ */

test('FND441-2 ★ 迟滞带内保持:醒着的怪,玩家退到 33 / 36 / 入睡半径(含边界)仍醒着,入睡半径外才睡', () => {
  const a = managerWith(['m', 0, 0]);
  put(a, 31);
  ok(a.isActive('m'), '前置:玩家 31 格(唤醒半径内):怪醒着');
  for (const d of [AOI_WAKE_DISTANCE + 1, 36, SLEEP]) {
    const r = put(a, d);
    ok(a.isActive('m'), `★ 玩家退到 ${d} 格(迟滞带内,含入睡半径本身):醒着的怪保持醒着(修前在 32 格外立刻睡)`);
    eq(r.slept, [], `★ 玩家 ${d} 格:本拍没有怪睡`);
  }
  const r = put(a, SLEEP + 1e-6);
  ok(!a.isActive('m'), `★ 玩家 ${SLEEP}+1e-6 格(入睡半径外):睡`);
  eq(r.slept, ['m'], '★ 本拍恰好睡了这一只');
});

/* ═════════════════════ 3 睡着的怪进了唤醒半径才醒 ═════════════════════ */

test('FND441-3 ★ 睡着的怪进了唤醒半径才醒:从 50 格走来,经过入睡半径 / 36 / 32+ε 都不醒,32 格(含边界)才醒', () => {
  const a = managerWith(['m', 0, 0]);
  put(a, 31);
  put(a, 50);
  ok(!a.isActive('m'), '前置:醒过一次、玩家走远后睡着');
  for (const d of [SLEEP, 36, AOI_WAKE_DISTANCE + 1e-6]) {
    const r = put(a, d);
    ok(!a.isActive('m'), `★ 玩家走到 ${d} 格(迟滞带内):睡着的怪不醒(入睡半径只管醒着的怪)`);
    eq(r.woke, [], `玩家 ${d} 格:本拍没有怪醒`);
  }
  const r = put(a, AOI_WAKE_DISTANCE);
  ok(a.isActive('m'), '★ 玩家走到 32 格(唤醒半径含边界):醒');
  eq(r.woke, ['m'], '★ 本拍恰好醒了这一只');
});

/* ═════════════════════ 4 边界抖动 ═════════════════════ */

test('FND441-4 ★ 边界抖动不反复睡醒:唤醒边界 ±0.01 抖 40 次只醒 1 次、睡 0 次;入睡边界 ±0.01 抖 40 次只睡 1 次、醒 0 次', () => {
  const EPS = 0.01;

  const a = managerWith(['m', 0, 0]);
  put(a, 40);
  ok(!a.isActive('m'), '前置:玩家 40 格,怪睡着');
  let wakes = 0;
  let sleeps = 0;
  for (let i = 0; i < 40; i += 1) {
    const r = put(a, AOI_WAKE_DISTANCE + (i % 2 === 0 ? EPS : -EPS));
    wakes += r.woke.length;
    sleeps += r.slept.length;
  }
  eq(wakes, 1, `★ 唤醒边界 ±${EPS} 抖 40 次:只醒 1 次(修前 20 次)`);
  eq(sleeps, 0, `★ 唤醒边界 ±${EPS} 抖 40 次:睡 0 次(修前 20 次)`);
  ok(a.isActive('m'), '抖完之后怪醒着');

  const b = managerWith(['m', 0, 0]);
  put(b, 30);
  ok(b.isActive('m'), '前置:玩家 30 格,怪醒着');
  wakes = 0;
  sleeps = 0;
  for (let i = 0; i < 40; i += 1) {
    const r = put(b, SLEEP + (i % 2 === 0 ? EPS : -EPS));
    wakes += r.woke.length;
    sleeps += r.slept.length;
  }
  eq(sleeps, 1, `★ 入睡边界 ±${EPS} 抖 40 次:只睡 1 次`);
  eq(wakes, 0, `★ 入睡边界 ±${EPS} 抖 40 次:醒 0 次(睡着的怪只在唤醒半径内才醒,不会因为回到入睡半径内就醒)`);
  ok(!b.isActive('m'), '抖完之后怪睡着');
});

/* ═════════════════════ 5 初始状态口径 ═════════════════════ */

test('FND441-5 ★ 初始状态口径:新登记的怪(不在 activeMobs)按唤醒半径判 ⇒ 迟滞带里新登记的怪睡着', () => {
  for (const d of [AOI_WAKE_DISTANCE + 0.5, 35, SLEEP - 0.1, SLEEP]) {
    const a = new AoiManager();
    a.setPlayers([{ id: 'p', x: d, y: 0, afk: false }]);
    a.registerMob('m', 0, 0);
    const r = a.update();
    ok(!a.isActive('m'), `★ 玩家先站在 ${d} 格、怪后登记:睡着(新登记的怪按唤醒半径 ${AOI_WAKE_DISTANCE} 判)`);
    eq(r.woke, [], `★ 玩家 ${d} 格:登记后第一拍没有怪醒`);
  }

  const b = managerWith(['m', 0, 0]);
  put(b, 60);
  put(b, 35);
  ok(!b.isActive('m'), '★ 怪先登记、玩家从 60 格走到 35 格(迟滞带):没醒过的怪不醒');

  const c = new AoiManager();
  c.setPlayers([{ id: 'p', x: 35, y: 0, afk: false }]);
  c.moveMob('ghost', 0, 0);
  c.update();
  ok(!c.isActive('ghost'), '★ moveMob 对未登记 id 的重新登记同口径:带内的新登记怪睡着');
});

/* ═════════════════════ 6 多只怪 / 多个玩家 ═════════════════════ */

test('FND441-6 ★ 多只怪分在不同区块、各由各的玩家管:全部保持,只有出了入睡半径的那一只睡', () => {
  const a = managerWith(['m1', 0, 0], ['m2', 200, 0], ['m3', 400, 200]);
  const at = (d1: number, d2: number, d3: number): Step => {
    a.setPlayers([
      { id: 'p1', x: d1, y: 0, afk: false },
      { id: 'p2', x: 200 + d2, y: 0, afk: false },
      { id: 'p3', x: 400, y: 200 + d3, afk: false },
    ]);
    return a.update();
  };
  at(31, 31, 31);
  for (const id of ['m1', 'm2', 'm3']) ok(a.isActive(id), `前置:${id} 醒着`);
  const r = at(35, 35, 35);
  for (const id of ['m1', 'm2', 'm3']) ok(a.isActive(id), `★ 三个玩家都退到 35 格:${id} 保持醒着(不是只对第一只 / 第一个区块生效)`);
  eq(r.slept, [], '★ 本拍没有怪睡');
  const r2 = at(SLEEP + 2, 35, 35);
  ok(!a.isActive('m1'), '★ p1 退出入睡半径:m1 睡');
  ok(a.isActive('m2') && a.isActive('m3'), '★ 别的怪不受牵连');
  eq(r2.slept, ['m1'], '★ 本拍恰好睡了 m1');

  const b = managerWith(['m', 0, 0]);
  const two = (da: number, db: number): void => {
    b.setPlayers([{ id: 'A', x: da, y: 0, afk: false }, { id: 'B', x: db, y: 0, afk: false }]);
    b.update();
  };
  two(30, 90);
  ok(b.isActive('m'), '前置:A 在 30 格,怪醒着');
  two(35, 90);
  ok(b.isActive('m'), '★ A 退到迟滞带、B 在 90 格:由 A 保持醒着');
  two(SLEEP + 2, 90);
  ok(!b.isActive('m'), '★ A 也退出入睡半径:睡');
});

/* ═════════════════════ 7 远跳 / afk / 怪自己走 ═════════════════════ */

test('FND441-7 ★ 醒着的怪必须每拍都被检查出圈:玩家瞬移到怪不在其 32 格区块包围盒内的远处,怪睡(迟滞不能让 activeMobs 里的怪逃过检查)', () => {
  const a = managerWith(['m', 0.5, 0.5]);
  put(a, 31);
  ok(a.isActive('m'), '前置:醒着');
  const r = put(a, 80);
  ok(!a.isActive('m'), '★ 玩家瞬移到 80 格外(怪所在的区块不在玩家 32 格覆盖的区块里):睡');
  eq(r.slept, ['m'], '★ 本拍恰好睡了这一只');
});

test('FND441-8 afk 玩家不提供「保持醒着」的能量:醒着的怪,玩家在迟滞带内转 afk ⇒ 睡', () => {
  const a = managerWith(['m', 0, 0]);
  put(a, 31);
  a.setPlayers([{ id: 'p', x: 35, y: 0, afk: false }]);
  a.update();
  ok(a.isActive('m'), '前置:玩家 35 格(迟滞带):怪保持醒着');
  a.setPlayers([{ id: 'p', x: 35, y: 0, afk: true }]);
  a.update();
  ok(!a.isActive('m'), '★ 同一位置转 afk:睡(手册 §2.4:打盹不维持生态模拟)');
});

test('FND441-9 ★ 怪自己走出唤醒半径(玩家不动、moveMob 挪怪):迟滞带内保持醒着,出了入睡半径睡', () => {
  const a = managerWith(['m', 30, 0]);
  a.setPlayers([{ id: 'p', x: 0, y: 0, afk: false }]);
  a.update();
  ok(a.isActive('m'), '前置:怪离玩家 30 格,醒着');
  a.moveMob('m', 35, 0);
  a.update();
  ok(a.isActive('m'), '★ 怪走到 35 格(迟滞带):保持醒着');
  a.moveMob('m', SLEEP + 2, 0);
  a.update();
  ok(!a.isActive('m'), `★ 怪走到 ${SLEEP + 2} 格(入睡半径外):睡`);
  a.moveMob('m', 35, 0);
  a.update();
  ok(!a.isActive('m'), '★ 又走回 35 格(迟滞带):睡着的怪不醒');
});

test('FND441-11 ★ 入睡半径按欧氏距离判(不是棋盘距离 / 包围盒):对角 (26.5,26.5)=37.48 格保持醒着,对角 (27,27)=38.18 格睡', () => {
  const a = managerWith(['m', 0, 0]);
  put(a, 20, 20);
  ok(a.isActive('m'), '前置:玩家 (20,20) = 28.3 格:怪醒着');
  a.setPlayers([{ id: 'p', x: 26.5, y: 26.5, afk: false }]);
  a.update();
  ok(a.isActive('m'), `★ 玩家 (26.5,26.5) 离怪 ${Math.hypot(26.5, 26.5).toFixed(2)} 格(≤ 入睡半径 ${SLEEP}):保持醒着(两轴都 < ${SLEEP})`);
  a.setPlayers([{ id: 'p', x: 27, y: 27, afk: false }]);
  const r = a.update();
  ok(!a.isActive('m'), `★ 玩家 (27,27) 离怪 ${Math.hypot(27, 27).toFixed(2)} 格(> 入睡半径 ${SLEEP}):睡(两轴都 < ${SLEEP},按棋盘距离 / 包围盒会误判为圈内)`);
  eq(r.slept, ['m'], '★ 本拍恰好睡了这一只');
});

/* ═════════════════════ 10 真 WorldSim:营地来回走 ═════════════════════ */

function disc(cx: number, cy: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dy = -r; dy <= r; dy += 1) {
    for (let dx = -r; dx <= r; dx += 1) if (dx * dx + dy * dy <= r * r) out.push([cx + dx, cy + dy]);
  }
  return out;
}

function slow(sim: WorldSim, n: number): void {
  for (let i = 0; i < n * FAST_PER_SLOW; i += 1) sim.tick();
}

test('FND441-10 ★ 真 WorldSim、营地怪:35 格外开张时睡着(初始状态口径);玩家走进 29 格 ⇒ 醒;退回 35 格 ⇒ 保持醒着继续动;走开 50 格 ⇒ 睡;再回 35 格 ⇒ 不醒', () => {
  const camp: MobCamp = {
    id: 'camp_t441', tier: 0, region: 'meadow', biome: 'MEADOW',
    x: 150.5, y: 100.5, radius: 1, leash: 12,
    roster: [{ mobId: 'mob_sheep', count: 3 }],
    cells: disc(150, 100, 1),
  };
  const sim = new WorldSim({
    sizeCells: 200, townCenter: { x: 10, y: 10 }, seed: 7, rng: mulberry32(7), combatRng: mulberry32(8), camps: [camp],
  });
  sim.addPlayer('p1', 115.5, 100.5);
  slow(sim, 6);
  const ids = sim.listWildlife().map((w) => w.id);
  eq(ids.length, 3, `前置:营地在 ${CAMP_WAKE_DIST} 格内开张,刷出 3 只`);
  for (const id of ids) ok(!sim.aoi.isActive(id), `★ 初始状态口径:${id} 新刷在 32~38 圈里 ⇒ 睡着(站桩是预期,FND306-7 同口径)`);

  sim.setPlayerPos('p1', 121.5, 100.5);
  slow(sim, 3);
  for (const id of ids) ok(sim.aoi.isActive(id), `前置:玩家走到离营地 29 格 ⇒ ${id} 醒`);

  /* 怪在营地圈里自己闲逛(拴绳只在追击时夹回,管不住闲逛范围;探针逐慢帧查实:拴绳 2 格与 12 格的轨迹逐字相同),
     所以不能假定「玩家站在 35 格,怪全程在 32~38 带里」—— 有的怪会溜达到 38 格外,按迟滞本来就该睡。
     改成逐只按「此刻离玩家多远」核对口径:离玩家 ≤ 入睡半径 − 0.5 的醒着的怪必须保持醒着,> 入睡半径 + 0.5 的必须睡
     (0.5 格余量避开一个 8Hz 块内怪的位移),并要求带内样本数足够 ⇒ 判据确实测到了迟滞带,不是空过。 */
  const MARGIN = 0.5;
  const observe = (): { id: string; d: number; awake: boolean }[] => {
    const p = sim.physics.bodies.get('p1');
    if (p === undefined) throw new Error('夹具:physics.bodies 里没有 p1');
    return sim.listWildlife().map((w) => ({ id: w.id, d: Math.hypot(w.x - p.x, w.y - p.y), awake: sim.aoi.isActive(w.id) }));
  };

  sim.setPlayerPos('p1', 115.5, 100.5);
  const ticks0 = sim.mobHost.totals.ticks;
  let heldInBand = 0;
  for (let s = 1; s <= 6; s += 1) {
    slow(sim, 1);
    for (const o of observe()) {
      if (o.d <= SLEEP - MARGIN) {
        ok(o.awake, `★ 玩家退回 35 格后第 ${s} 个慢帧:${o.id} 离玩家 ${o.d.toFixed(1)} 格(≤ 入睡半径 ${SLEEP}):保持醒着(修前在 ${AOI_WAKE_DISTANCE} 格外立刻站桩)`);
        if (o.d > AOI_WAKE_DISTANCE + MARGIN && o.awake) heldInBand += 1;
      } else if (o.d > SLEEP + MARGIN) {
        ok(!o.awake, `★ 玩家退回 35 格后第 ${s} 个慢帧:${o.id} 离玩家 ${o.d.toFixed(1)} 格(> 入睡半径 ${SLEEP}):睡`);
      }
    }
  }
  ok(heldInBand >= 6, `★ 6 个慢帧里累计有 ${heldInBand} 次「怪在 ${AOI_WAKE_DISTANCE}~${SLEEP} 带里仍醒着」的观测(须 ≥ 6:判据确实踩进了迟滞带)`);
  const ticked = sim.mobHost.totals.ticks - ticks0;
  ok(ticked >= 6, `★ 退回 35 格后醒着的怪仍被 8Hz 块推进(6 个慢帧里推进 ${ticked} 次)`);
  eq(sim.listWildlife().length, 3, '怪数仍是 3(没有撤场 / 重刷)');

  sim.setPlayerPos('p1', 100.5, 100.5);
  slow(sim, 3);
  for (const o of observe()) ok(!o.awake, `★ 玩家走开到 50 格(入睡半径外):${o.id}(离玩家 ${o.d.toFixed(1)} 格)睡`);

  /* 睡着的怪不会动,它们的位置此刻固定;再把玩家放回 35 格,离它们 > 唤醒半径 + 0.5 的必须一直睡(不会因进了入睡半径就醒)。 */
  sim.setPlayerPos('p1', 115.5, 100.5);
  const sleepers = observe().filter((o) => o.d > AOI_WAKE_DISTANCE + MARGIN);
  ok(sleepers.some((o) => o.d <= SLEEP), `前置:至少有一只睡着的怪停在 ${AOI_WAKE_DISTANCE}~${SLEEP} 格带里(${sleepers.map((o) => o.d.toFixed(1)).join(',')})`);
  slow(sim, 6);
  const after = new Map(observe().map((o) => [o.id, o]));
  for (const o of sleepers) {
    ok(after.get(o.id)?.awake === false, `★ 睡着之后再走回 35 格:${o.id}(离玩家 ${o.d.toFixed(1)} 格,迟滞带或带外)不醒(只有进了 ${AOI_WAKE_DISTANCE} 格才醒)`);
  }
});

process.exitCode = report('WS-FND-441') > 0 ? 1 : 0;

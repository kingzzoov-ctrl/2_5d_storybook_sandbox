/**
 * WS-FND-871 —— 做完第 3 步时人已经在镇外,第 4 步要能过。
 *
 * 修前:换区事件只在 `regionAt` 的 id 变化那一刻发。先走出镇子再放方块的人,
 * 提示一直叫他「走出营地 / 镇子」,可他已经在外面,在原区里走多久都不算。
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { attachMainline, MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';
import { DESIGN_SIZE } from '../shared/world/design.ts';

const ME = 'u871';
/* 按 x 分三条带:营地 < 60 ≤ 镇子 < 100 ≤ 草甸。 */
function walkAfter(done: number, x: number) {
  const sim = new WorldSim({ sizeCells: DESIGN_SIZE, mobs: false, wiring: false, seed: 871,
    regionAt: (cx: number) => (cx < 60 ? 'camp' : cx < 100 ? 'town' : 'meadow') });
  const wire = attachMainline(sim.bus);
  sim.attachMainlineView(wire);
  sim.addPlayer(ME, x, 90.5);
  wire.restore(ME, done);
  eq(sim.applyPlayerMove(ME, x + 0.1, 90.5), true, '移动要被接受');
  sim.tick();
  return { done: wire.completedOf(ME), events: sim.bus.countOf(MAINLINE_BUS_KIND.enterRegion) };
}

test('FND871-1 第 3 步做完时已在镇外:同一区里走一步就过第 4 步', () => {
  eq(walkAfter(3, 120.5).done, 4, '已完成步数');
});

test('FND871-2 还在镇子 / 营地里走动不算', () => {
  for (const x of [80.5, 30.5]) {
    const r = walkAfter(3, x);
    eq(r.done, 3, `x=${x}`);
    eq(r.events, 0, `x=${x} 不发事件`);
  }
});

test('FND871-3 没卡在第 4 步时,同区走动不发事件、步数不变', () => {
  for (const done of [0, 2, 4, 5]) {
    const r = walkAfter(done, 120.5);
    eq(r.done, done, `done=${done}`);
    eq(r.events, 0, `done=${done} 不发事件`);
  }
});

report('WS-FND-871');

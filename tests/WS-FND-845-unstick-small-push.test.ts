/**
 * WS-FND-845:刚放下的方块只压进身体一点时,人只退回压进去的那一点。
 *
 * 这里用无归属的三参放置模拟已有重叠，只拒「中心点落在目标格」，身体半径压进邻格是放行的。
 * 玩家正式放置会在扣料前和写格前拒绝压入（WS-FND-310）。改前推出只按中心所在格找落点,
 * 从北侧压进 0.05 格会被横着挪出 0.75 格(手机触屏放置时在浏览器里见过挪位)。
 */
import { ok, report, test } from '../shared/testing/harness.ts';
import { DEFAULT_PLAYER_RADIUS } from '../server/src/physics/world.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';

const CELL = 12;
const R = DEFAULT_PLAYER_RADIUS;
const PRESS = 0.05;

/** 人站在 (x,y),往 (CELL,CELL) 放一块挡人的方块,走一拍物理,返回人的新位置。 */
function afterPlace(x: number, y: number): { x: number; y: number } {
  const sim = new WorldSim({ sizeCells: 24, mobs: false, wiring: false });
  sim.addPlayer('p1', x, y);
  ok(sim.placeBlock(CELL, CELL, 106).ok, `(${x},${y}) 放置应成功`);
  ok(sim.physics.isSolidCell(CELL, CELL), '前提:放下的方块挡人');
  sim.physics.step();
  const body = sim.physics.bodies.get('p1')!;
  return { x: body.x, y: body.y };
}

function expectAt(from: readonly [number, number], to: readonly [number, number], label: string): void {
  const got = afterPlace(from[0], from[1]);
  ok(Math.abs(got.x - to[0]) < 1e-3 && Math.abs(got.y - to[1]) < 1e-3,
    `${label}:应到 (${to[0]},${to[1]}),实到 (${got.x.toFixed(4)},${got.y.toFixed(4)})`);
}

/* 每一侧取三个横向位置:靠格子两头时,按中心格找落点和按被压的方块找落点差得最远。 */
for (const along of [CELL + 0.2, CELL + 0.6, CELL + 0.95]) {
  test(`FND845 北、南两侧压进一点只退回一点(x=${along.toFixed(2)})`, () => {
    expectAt([along, CELL - R + PRESS], [along, CELL - R], '北侧');
    expectAt([along, CELL + 1 + R - PRESS], [along, CELL + 1 + R], '南侧');
  });
  test(`FND845 西、东两侧压进一点只退回一点(y=${along.toFixed(2)})`, () => {
    expectAt([CELL - R + PRESS, along], [CELL - R, along], '西侧');
    expectAt([CELL + 1 + R - PRESS, along], [CELL + 1 + R, along], '东侧');
  });
}

test('FND845 没压到身体的放置不挪人', () => {
  expectAt([CELL + 0.6, CELL - R - PRESS], [CELL + 0.6, CELL - R - PRESS], '没压到');
});

/** 下面两条是圆心已经在实心格里的情况:先摆好地形,再把人直接挪进 (CELL,CELL),走一拍物理。 */
function stepInside(x: number, y: number, prepare: (sim: WorldSim) => void): { x: number; y: number } {
  const sim = new WorldSim({ sizeCells: 24, mobs: false, wiring: false });
  sim.addPlayer('p1', CELL + 0.5, CELL - 3);
  ok(sim.placeBlock(CELL, CELL, 106).ok, '前提:脚下那格放得下方块');
  prepare(sim);
  const body = sim.physics.bodies.get('p1')!;
  body.x = x;
  body.y = y;
  sim.physics.step();
  return { x: body.x, y: body.y };
}

function near(got: { x: number; y: number }, x: number, y: number, label: string): void {
  ok(Math.hypot(got.x - x, got.y - y) < 1e-6, `${label}:应到 (${x},${y}),实际 (${got.x},${got.y})`);
}

test('FND845 圆心在实心格里、四个斜角都是墙时仍能从边上出来', () => {
  const got = stepInside(CELL + 0.9, CELL + 0.8, (sim) => {
    for (const x of [CELL - 1, CELL + 1]) {
      for (const y of [CELL - 1, CELL + 1]) ok(sim.placeBlock(x, y, 106).ok, `斜角墙 (${x},${y}) 应放得下`);
    }
  });
  near(got, CELL + 1 + R, CELL + 1 - R, '东侧');
});

test('FND845 最近的一侧是深水时不往水里推', () => {
  const got = stepInside(CELL + 0.2, CELL + 0.4, (sim) => {
    sim.setCell(CELL - 1, CELL, { elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER });
  });
  near(got, CELL + 0.2, CELL - R, '北侧');
});

test('FND845 靠地图边缘脱困时整个圆留在图内,下一拍仍能站稳', () => {
  const sim = new WorldSim({ sizeCells: 24, mobs: false, wiring: false });
  sim.addPlayer('p1', CELL, CELL - 3);
  sim.setCell(0, CELL, { obj: 106 });
  ok(sim.physics.isSolidCell(0, CELL), '地图西缘有实心格');
  const body = sim.physics.bodies.get('p1')!;
  body.x = 0.1;
  body.y = CELL + 0.2;
  for (let step = 1; step <= 2; step++) {
    sim.physics.step();
    near(body, R, CELL - R, '西缘向北后横向收进地图');
    ok(body.x >= R, '圆边不越界');
  }
});

test('FND845 水中墙不能把人推出到无桥深水,有桥时仍选最近侧', () => {
  for (const bridge of [false, true]) {
    const got = stepInside(CELL + 0.2, CELL + 0.4, (sim) => {
      const water = { elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0 };
      sim.setCell(CELL, CELL, { ...water, obj: 106 });
      sim.setCell(CELL - 1, CELL, { ...water, obj: bridge ? 380 : 0 });
      ok(sim.physics.isSolidCell(CELL, CELL), '水中仍有墙');
    });
    if (bridge) near(got, CELL - R, CELL + 0.4, '就近上西桥');
    else near(got, CELL + 0.2, CELL - R, '走北面干地');
  }
});

report('WS-FND-845-unstick-small-push');

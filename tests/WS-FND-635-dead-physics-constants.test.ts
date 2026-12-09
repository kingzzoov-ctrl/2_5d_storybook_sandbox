/**
 * WS-FND-635 · 物理层两个「全仓零读取」的死常量被删除后,行为必须与删除前逐位相同:
 * `BELT_POWERED_BONUS`(1.0)、`SUBSTEP_SPEED_THRESHOLD`(6.0)。
 *
 * 为什么删而不接:
 *   - `SUBSTEP_SPEED_THRESHOLD` 的值与真实规则对不上。真实规则是
 *     `clampInt(ceil(vmax·dt / 0.25), 1, MAX_SUBSTEPS)`:单帧位移超过 0.25 格才拆,
 *     DT = 1/32 下边界是 8 / 16 / 24 格/秒;6.0 既不是 8(32Hz),也不是 5(WS-02 写的 20Hz)。
 *     硬接成「速度 > 6 即拆」会让 6~8 格/秒的实体从 1 个子步变成 2 个,属于改玩法。
 *   - `BELT_POWERED_BONUS` 没有同义字面量可换:通电只是「需电的地砖通电才推」的开关,没有倍率乘法;
 *     硬乘 1.0 只会造一个没有语义的乘法。
 *
 * 钉什么:
 *   1. 两个常量不再从 `physics/world.ts` 导出(删除判据:基线红、树绿);
 *   2. 子步数随速度的完整边界表(含 6.0~8.0 区间仍是 1、对角速度、负速度、多刚体取最大):
 *      「误把 6.0 接成阈值」会在 6.001 / 5.6×5.6 这几行变红;
 *   3. 加速带 317 与 330(通电 / 断电)逐帧 vx 的精确读数:
 *      「误把通电倍率乘进推力」会在第 1 帧变红。
 *   2、3 两组在删除前后都应绿 —— 它们是「删除不改行为」的对拍,期望值取自基线实测。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-635-dead-physics-constants.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import * as physWorld from '../server/src/physics/world.ts';
import { DT } from '../shared/types/physics.ts';
import { floorSlotOfId } from '../server/src/world/chunk.ts';

const { PhysicsWorld, FLAT_TERRAIN, MAX_SUBSTEPS, BELT_FORCE } = physWorld;
type PhysTerrain = physWorld.PhysTerrain;

const BOUNDS = { minX: -50, minY: -50, maxX: 50, maxY: 50 };

/** 在平地上按给定速度各放一个刚体(互相隔 3 格,免得两两碰撞干扰),走一帧,读回子步数。 */
function substepsFor(vels: ReadonlyArray<readonly [number, number]>): number {
  const w = new PhysicsWorld({ terrain: FLAT_TERRAIN, bounds: BOUNDS });
  vels.forEach(([vx, vy], i) => {
    w.spawn(`b${i}`, { x: i * 3, y: 0, z: 0, vx, vy, mass: 1, radius: 0.35 });
  });
  w.step();
  return w.lastReport.substeps;
}

/** 每个格子都是同一块地砖、朝向 `face`(0 北 1 东 2 南 3 西)、`powered` 固定的地形;返回单刚体连走 `frames` 帧的逐帧 vx / vy。 */
function beltTrace(itemId: number, powered: boolean, face: number, frames: number): { vx: number[]; vy: number[] } {
  const slot = floorSlotOfId(itemId);
  const terrain: PhysTerrain = {
    floorSlotAt: () => slot,
    objIdAt: () => 0,
    elevAt: () => 1,
    faceDirAt: () => face,
    poweredAt: () => powered,
  };
  const w = new PhysicsWorld({ terrain, bounds: BOUNDS, hazards: true });
  w.spawn('a', { x: 0, y: 0, z: 0, vx: 0, vy: 0, mass: 1, radius: 0.35 });
  const out = { vx: [] as number[], vy: [] as number[] };
  for (let i = 0; i < frames; i += 1) {
    w.step();
    const b = w.bodies.get('a')!;
    out.vx.push(b.vx);
    out.vy.push(b.vy);
  }
  return out;
}

/** 朝东的逐帧 vx(635-5 的原口径)。 */
function beltVx(itemId: number, powered: boolean, frames: number): number[] {
  return beltTrace(itemId, powered, 1, frames).vx;
}

test('FND635-1 ★ BELT_POWERED_BONUS 已删除:零读取的「额外推力倍率」不再作为导出存在', () => {
  ok(!('BELT_POWERED_BONUS' in physWorld), '★ physics/world.ts 不得再导出 BELT_POWERED_BONUS');
  /* 前置:同一命名空间里相邻的、真有读取的常量还在,免得「整个模块导入失败」冒充删除成功 */
  ok('BELT_REQUIRES_POWER' in physWorld, '前置:BELT_REQUIRES_POWER 仍在');
  ok('BELT_FORCE' in physWorld, '前置:BELT_FORCE 仍在');
});

test('FND635-2 ★ SUBSTEP_SPEED_THRESHOLD 已删除:与真实子步规则对不上的 6.0 不再作为导出存在', () => {
  ok(!('SUBSTEP_SPEED_THRESHOLD' in physWorld), '★ physics/world.ts 不得再导出 SUBSTEP_SPEED_THRESHOLD');
  ok('MAX_SUBSTEPS' in physWorld, '前置:MAX_SUBSTEPS 仍在');
  eq(MAX_SUBSTEPS, 4, '前置:MAX_SUBSTEPS = 4');
});

test('FND635-3 ★ 子步数边界表:拆分口径是「单帧位移 > 0.25 格」,边界 = 8 / 16 / 24 格/秒(与 6.0 无关)', () => {
  eq(DT, 1 / 32, '前置:DT = 1/32(边界表的换算前提)');
  const table: ReadonlyArray<readonly [number, number]> = [
    [0, 1],
    [6, 1], // ★ 6.0 恰在旧死常量上:仍是 1 个子步
    [6.001, 1], // ★ 若把 6.0 接成「速度 > 6 即拆」,这一行会变 2
    [7.99, 1],
    [8, 1], // 8 × DT = 0.25 恰在边界上:不拆
    [8.001, 2],
    [16, 2],
    [16.001, 3],
    [24, 3],
    [24.001, 4],
    [32, 4],
    [1e6, 4], // 钳到 MAX_SUBSTEPS
  ];
  for (const [v, want] of table) {
    eq(substepsFor([[v, 0]]), want, `速度 ${v} 格/秒 ⇒ ${want} 个子步`);
  }
});

test('FND635-4 子步数按合速度与「最快刚体」决定:对角、负速度、多刚体', () => {
  eq(substepsFor([[5.6, 5.6]]), 1, '对角 (5.6, 5.6) 合速度 ≈ 7.92 ⇒ 1(两个分量各自都 < 6,合速度也 < 8)');
  eq(substepsFor([[6, 6]]), 2, '★ 对角 (6, 6) 合速度 ≈ 8.49 ⇒ 2(两个分量恰是 6.0,若按分量与 6.0 比会误判成别的值)');
  eq(substepsFor([[-20, 0]]), 3, '负速度 -20 ⇒ 3(按模,不按符号)');
  eq(substepsFor([[3, 0], [0, -20]]), 3, '两刚体 3 与 20 ⇒ 取最快者 ⇒ 3');
  eq(substepsFor([[-20, 0], [3, 0]]), 3, '★ 最快者排在前面也取它(不是取遍历到的最后一个刚体的速度)');
  eq(substepsFor([[3, 0], [3, 0]]), 1, '两刚体都慢 ⇒ 1');
});

test('FND635-5 ★ 加速带逐帧 vx 精确读数:317 常开、330 通电才推、330 断电全 0(通电只是开关,没有倍率)', () => {
  eq(BELT_FORCE.get(317), 10.0, '前置:317 推力 10');
  eq(BELT_FORCE.get(330), 6.0, '前置:330 推力 6');
  eq(
    beltVx(317, false, 6),
    [10, 25.725, 45.29486078125, 55.51045042069238, 60.843052059916545, 63.626703444351804],
    '317 朝东 6 帧 vx(逐位)',
  );
  const on = beltVx(330, true, 6);
  eq(
    on,
    [6, 11.7, 22.259249999999998, 36.19952446874999, 51.743988926824784, 64.40505238082957],
    '330 通电朝东 6 帧 vx(逐位)',
  );
  eq(on[0], BELT_FORCE.get(330), '★ 330 通电第 1 帧恰为 BELT_FORCE[330]:没有「额外推力」倍率');
  eq(beltVx(330, false, 6), [0, 0, 0, 0, 0, 0], '330 断电 6 帧 vx 全 0');
});

test('FND635-6 330 通电四个朝向的逐帧推力与东向逐位对称(北 vy = -东 vx、南 vy = 东 vx、西 vx = -东 vx,另一轴恒 0)', () => {
  const zero6 = [0, 0, 0, 0, 0, 0];
  /* `+ 0` 把 -0 抹成 0:北 / 西向的另一轴是 `0 * 推力`,符号位不是判据要钉的东西 */
  const norm = (a: readonly number[]): number[] => a.map((v) => v + 0);
  const east = beltTrace(330, true, 1, 6);
  const neg = (a: readonly number[]): number[] => a.map((v) => -v);
  const north = beltTrace(330, true, 0, 6);
  const south = beltTrace(330, true, 2, 6);
  const west = beltTrace(330, true, 3, 6);
  eq(norm(east.vy), zero6, '东向 vy 恒 0');
  eq(norm(north.vx), zero6, '北向 vx 恒 0');
  eq(norm(north.vy), norm(neg(east.vx)), '★ 北向 vy = -东向 vx(逐位)');
  eq(norm(south.vx), zero6, '南向 vx 恒 0');
  eq(norm(south.vy), norm(east.vx), '★ 南向 vy = 东向 vx(逐位)');
  eq(norm(west.vy), zero6, '西向 vy 恒 0');
  eq(norm(west.vx), norm(neg(east.vx)), '★ 西向 vx = -东向 vx(逐位)');
});

test('FND635-7 ★ 高速刚体走一帧后的位移与速度逐位钉死:子步必须把 dt 均分(sdt = dt / 子步数)', () => {
  /* 期望值取自删除前基线的实测(与删除后逐行相同);只看子步数钉不住「每个子步该走多长」:
     若子步不再均分 dt,子步数照旧、单帧位移却会翻倍。 */
  const oneFrame = (vx: number): { x: number; vx: number; substeps: number } => {
    const w = new PhysicsWorld({ terrain: FLAT_TERRAIN, bounds: BOUNDS });
    w.spawn('a', { x: 0, y: 0, z: 0, vx, vy: 0, mass: 1, radius: 0.35 });
    w.step();
    const b = w.bodies.get('a')!;
    return { x: b.x, vx: b.vx, substeps: w.lastReport.substeps };
  };
  const table: ReadonlyArray<{ v: number; substeps: number; x: number; vx: number }> = [
    { v: 4, substeps: 1, x: 0.09, vx: 2.88 },
    { v: 8, substeps: 1, x: 0.18, vx: 5.76 },
    { v: 16, substeps: 2, x: 0.3096, vx: 8.2944 },
    { v: 20, substeps: 3, x: 0.33575999999999995, vx: 7.464959999999999 },
    { v: 30, substeps: 4, x: 0.44071559999999993, vx: 8.062156799999999 },
    { v: 1000, substeps: 4, x: 14.690520000000001, vx: 268.73856 },
  ];
  for (const row of table) {
    eq(oneFrame(row.v), { x: row.x, vx: row.vx, substeps: row.substeps }, `★ 初速 ${row.v} 格/秒走一帧:位移 / 速度 / 子步数逐位`);
  }
});

report('WS-FND-635');

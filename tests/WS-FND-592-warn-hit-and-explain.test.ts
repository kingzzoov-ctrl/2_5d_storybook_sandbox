/**
 * WS-FND-592 · 战斗层「预警几何命中」与「未命中说明」:`warnHitsPlayer` 的五种形状、高度闸、`MOB_HIT_RADIUS_SLACK`,
 * 以及 `explainMiss` 的分支与数字自洽。
 *
 * 为什么单拎出来测:`warnHitsPlayer` 是 Boss 预警(`world_sim.ts` 的 bossStrikes)与怪物预警结算的**唯一**命中判定,
 * 但全套件里只有 FND142-12 用 `circleWarn` 驱动过 `resolveStrikes`;扇形 / 环 / 旋转矩形 / 指针四支以及 0.25 格宽容
 * 没有任何直接断言(WS-04 / WS-FND-511 钉的是 `geometry.ts` 的 `insideWarn`,那是另一份独立实现、宽容口径也不同)。
 * 它错了玩家屏幕上看到的就是:红圈画在一处、伤害判在另一处 ——
 *   - 野猪冲锋走廊(centerDeg = 26.57° 这类非轴对齐角)站在红区里却不疼(历史上真出过:按轴对齐判 RECT);
 *   - Boss 旋转指针「背后也挨打」或「擦边不挨打」;环形预警的空心里也挨打 / 环边上不挨打;
 *   - 扇形跨 ±180° 接缝时命中错侧;高空吐息(z = 2 层)地面上的人也挨打。
 * `explainMiss` 是调试 / 日志用的「为什么没打中」说明,函数头注释立的契约是「一句话里数字互相打架比不解释更糟」;
 * 读码与探针(cg3_findings 第 29、32 节)发现它有两处违约,本套件把契约钉成判据:
 *   D1 指针:玩家沿轴在半长内、横向偏出半宽时没有「横向」分支,一律报「沿轴 2.000 > 半长 4」(2 > 4 不成立);
 *   D2 扇形:玩家在轴线负侧时打印带符号的方位差「-40.0° > 半角 30°」(-40 > 30 不成立)。
 *
 * 守住的是八条语义:
 *   1. `MOB_HIT_RADIUS_SLACK` = 0.25,圆 / 环外沿 / 扇形半径 / 矩形与指针的半长半宽都按「几何值 + 宽容」判,边界内外各一例;
 *   2. 高度闸先于形状:|pz − z| ≤ zTolerance 才继续(含抬高的 Boss 预警、自定义容差、零容差);
 *   3. 环:内沿 = max(0, 内径 − 宽容),内径小于宽容时圆心也在环里;
 *   4. 扇形:方位差用 atan2 + 回绕到 [−180,180],≤ 半角命中;宽容只放宽半径、不放宽方位;
 *   5. 矩形:投到**本地轴**再判(非轴对齐角必须判对),长轴 = halfLen、短轴 = halfWidth 不得对调;
 *   6. 指针:背后(沿轴 < 0)不算;自旋速度不参与判定(调用方每帧给当前角);未知形状 ⇒ false;
 *   7. 随机性质:几何内(`insideWarn3D`)的点必被命中(宽容只会放宽),命中的点不会超出「外接半径 + 宽容」,宽容确实起作用;
 *   8. `explainMiss`:高度先于形状、前缀与形状一致、每一支的数字与 `warnHitsPlayer` 的判定一致(含 D1 / D2 的两个回归)。
 *
 * 运行:`tsx tests/WS-FND-592-warn-hit-and-explain.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import { MOB_HIT_RADIUS_SLACK, explainMiss, warnHitsPlayer } from '../server/src/combat/vitals.ts';
import {
  circleWarn,
  insideWarn3D,
  makeWarn,
  pointerWarn,
  rectWarn,
  ringWarn,
  sectorWarn,
  type WarnGeom,
} from '../server/src/mobs/geometry.ts';

const DEG = Math.PI / 180;
const S = MOB_HIT_RADIUS_SLACK;
type P = [number, number];

const polar = (d: number, deg: number): P => [d * Math.cos(deg * DEG), d * Math.sin(deg * DEG)];
const hit = (g: WarnGeom, p: P, z = 0): boolean => warnHitsPlayer(g, p[0], p[1], z);
const why = (g: WarnGeom, p: P, z = 0): string => explainMiss(g, p[0], p[1], z);
const nums = (s: string, re: RegExp): number[] | null => {
  const m = re.exec(s);
  return m === null ? null : m.slice(1).map(Number);
};

function oneOfEach(): [string, WarnGeom][] {
  return [
    ['CIRCLE', circleWarn(0, 0, 2)],
    ['RING', ringWarn(0, 0, 1, 3)],
    ['SECTOR', sectorWarn(0, 0, 3, 0, 60)],
    ['RECT', rectWarn(0, 0, 3, 1, 0)],
    ['POINTER', pointerWarn(0, 0, 4, 1, 0, 0)],
  ];
}

/** 随机几何(参数范围取自生产里的量级:半径 1~6、半宽 0.3~2、角度任意圈数)。 */
function randomGeom(rnd: () => number, kind: number): WarnGeom {
  const cx = (rnd() - 0.5) * 40;
  const cy = (rnd() - 0.5) * 40;
  const radius = 1 + rnd() * 5;
  const centerDeg = (rnd() - 0.5) * 720;
  switch (kind) {
    case 0: return circleWarn(cx, cy, radius);
    case 1: return ringWarn(cx, cy, radius * (0.2 + rnd() * 0.6), radius);
    case 2: return sectorWarn(cx, cy, radius, centerDeg, 5 + Math.floor(rnd() * 170));
    case 3: return rectWarn(cx, cy, 1 + rnd() * 5, 0.3 + rnd() * 1.7, centerDeg);
    default: return pointerWarn(cx, cy, 1 + rnd() * 5, 0.6 + rnd() * 3, centerDeg, 0);
  }
}

/** 命中集合的外接半径上界(含宽容):矩形 / 指针取带宽容的对角线,其余取半径 + 宽容。 */
function outerBound(g: WarnGeom): number {
  if (g.kind === 'RECT' || g.kind === 'POINTER') return Math.hypot(g.halfLen + S, g.halfWidth + S);
  return g.radius + S;
}

function randomPoint(rnd: () => number, g: WarnGeom): P {
  const d = rnd() * (outerBound(g) + 1.5);
  const a = rnd() * 360;
  const [dx, dy] = polar(d, a);
  return [g.cx + dx, g.cy + dy];
}

/* ─────────────────────────── 1 宽容常量 ─────────────────────────── */

test('FND592-1 ★ MOB_HIT_RADIUS_SLACK = 0.25:命中宽容半径(正数,吸收圆边缘的浮点时有时无)', () => {
  near(S, 0.25, 1e-12, '宽容半径 0.25 格');
  ok(S > 0, '必须为正:为 0 则圆边缘会因浮点而「时有时无」(玩家感知不到的 1 厘米差)');
});

/* ─────────────────────────── 2 高度闸 ─────────────────────────── */

test('FND592-2 ★ 高度闸先于形状:|pz − z| ≤ zTolerance 才继续;抬高的预警、自定义容差、零容差', () => {
  for (const [name, g] of oneOfEach()) {
    const p: P = [1.5, 0];
    ok(hit(g, p, 0), `前置:${name} 在 (1.5,0) 水平命中`);
    eq(hit(g, p, 1.6), true, `${name}:高度差恰好 1.6(默认容差)⇒ 命中`);
    eq(hit(g, p, 1.61), false, `★ ${name}:高度差 1.61 ⇒ 不命中(玩家跳在半空)`);
    eq(hit(g, p, -1.6), true, `${name}:低于预警 1.6 ⇒ 命中`);
    eq(hit(g, p, -1.61), false, `★ ${name}:低于预警 1.61 ⇒ 不命中`);
    const high = { ...g, z: 4 };
    eq(hit(high, p, 4), true, `${name}:高空预警(z=4)同高的人命中`);
    eq(hit(high, p, 2.5), true, `${name}:高空预警下方 1.5 ⇒ 命中`);
    eq(hit(high, p, 2.3), false, `★ ${name}:高空预警下方 1.7 ⇒ 不命中`);
    eq(hit(high, p, 0), false, `★ ${name}:高空吐息(z=4)地面上的人不挨打`);
    const tight = { ...g, zTolerance: 0.5 };
    eq(hit(tight, p, 0.5), true, `${name}:容差 0.5 恰好 ⇒ 命中`);
    eq(hit(tight, p, 0.51), false, `★ ${name}:容差 0.5 超出 0.01 ⇒ 不命中(容差读的是几何自带的值)`);
    const zero = { ...g, zTolerance: 0 };
    eq(hit(zero, p, 0), true, `${name}:零容差同高 ⇒ 命中`);
    eq(hit(zero, p, 0.001), false, `${name}:零容差差 0.001 ⇒ 不命中`);
  }
});

/* ─────────────────────────── 3 圆与环 ─────────────────────────── */

test('FND592-3 ★ 圆:半径 + 宽容的边界;位置平移不变', () => {
  const g = circleWarn(0, 0, 2);
  eq(hit(g, [2.25, 0]), true, '距离恰好 2.25(半径 2 + 宽容 0.25)⇒ 命中');
  eq(hit(g, [2.2501, 0]), false, '★ 2.2501 ⇒ 不命中');
  eq(hit(g, [0, -2.25]), true, '各个方向同口径:负 y 方向 2.25');
  eq(hit(g, [0, 0]), true, '圆心命中');
  eq(hit(g, polar(2.2, 135)), true, '斜向 2.2 命中');
  eq(hit(g, polar(2.3, 135)), false, '斜向 2.3 不命中');
  const moved = circleWarn(10, -7, 2);
  eq(hit(moved, [12.25, -7]), true, '圆心在 (10,-7):东侧 2.25 命中');
  eq(hit(moved, [12.2501, -7]), false, '圆心在 (10,-7):东侧 2.2501 不命中');
  eq(hit(moved, [0, 0]), false, '原点离它很远');
});

test('FND592-4 ★ 环:外沿 = 外径 + 宽容、内沿 = max(0, 内径 − 宽容);内径小于宽容时圆心也在环里', () => {
  const g = ringWarn(0, 0, 2, 4);
  eq(hit(g, [4.25, 0]), true, '外沿 4.25 命中');
  eq(hit(g, [4.2501, 0]), false, '★ 外沿 4.2501 不命中');
  eq(hit(g, [1.75, 0]), true, '内沿 1.75(内径 2 − 宽容 0.25)命中');
  eq(hit(g, [1.7499, 0]), false, '★ 内沿 1.7499 不命中(环里面是空的)');
  eq(hit(g, [0, 0]), false, '★ 圆心不在环里(空心)');
  eq(hit(g, [3, 0]), true, '环身中部命中');
  eq(hit(ringWarn(0, 0, 0.1, 3), [0, 0]), true, '内径 0.1 < 宽容:max(0, 0.1 − 0.25) = 0 ⇒ 圆心命中');
  eq(hit(ringWarn(0, 0, 0, 3), [0, 0]), true, '内径 0:圆心命中');
  eq(hit(ringWarn(0, 0, 0.3, 3), [0, 0]), false, '★ 内径 0.3:圆心(距离 0 < 0.05)不命中');
  eq(hit(ringWarn(0, 0, 0.3, 3), [0.05, 0]), true, '内径 0.3:距离 0.05 恰好够内沿');
});

/* ─────────────────────────── 4 扇形 ─────────────────────────── */

test('FND592-5 ★ 扇形:半径 + 宽容;方位差 ≤ 半角命中、宽容不放宽方位;跨 ±180° 接缝与多圈角度', () => {
  const g = sectorWarn(0, 0, 5, 0, 30);
  eq(hit(g, [5.25, 0]), true, '轴线上距离 5.25(半径 5 + 宽容)命中');
  eq(hit(g, [5.2501, 0]), false, '★ 轴线上 5.2501 不命中');
  eq(hit(g, polar(3, 29)), true, '方位 +29° 命中');
  eq(hit(g, polar(3, -29)), true, '★ 方位 −29° 命中(负侧)');
  eq(hit(g, polar(3, 31)), false, '方位 +31° 不命中');
  eq(hit(g, polar(3, -31)), false, '★ 方位 −31° 不命中(负侧)');
  eq(hit(g, [-3, 0]), false, '背后不命中');
  eq(hit(g, polar(0.1, 40)), false, '★ 贴近圆心但方位在扇外:宽容只放宽半径,不放宽方位');
  /* 差恰好等于半角的整角边界(判的是 ≤) */
  eq(hit(sectorWarn(0, 0, 5, 0, 90), [0, 2]), true, '半角 90°:(0,2) 恰好在边 ⇒ 命中');
  eq(hit(sectorWarn(0, 0, 5, 0, 90), [0, -2]), true, '半角 90°:(0,−2) 恰好在边 ⇒ 命中');
  eq(hit(sectorWarn(0, 0, 5, 0, 45), [2, 2]), true, '半角 45°:(2,2) 恰好在边 ⇒ 命中');
  eq(hit(sectorWarn(0, 0, 5, 0, 180), [-2, 0]), true, '半角 180°(整圆):背后命中');
  /* ±180° 接缝与多圈 */
  eq(hit(sectorWarn(0, 0, 5, 170, 30), polar(3, -170)), true, '★ 朝 170°、玩家 −170°(差 20°,跨接缝)命中');
  eq(hit(sectorWarn(0, 0, 5, 170, 30), polar(3, -140)), false, '★ 朝 170°、玩家 −140°(差 50°)不命中');
  eq(hit(sectorWarn(0, 0, 5, -170, 30), polar(3, 170)), true, '朝 −170°、玩家 170° 命中');
  eq(hit(sectorWarn(0, 0, 5, 725, 30), polar(3, 10)), true, '★ 朝 725°(两圈多 5°)、玩家 10°(差 5°)命中');
  eq(hit(sectorWarn(0, 0, 5, 725, 30), polar(3, 50)), false, '朝 725°、玩家 50°(差 45°)不命中');
  eq(hit(sectorWarn(0, 0, 5, -725, 30), polar(3, -10)), true, '朝 −725°、玩家 −10° 命中');
  /* 窄扇形 */
  eq(hit(sectorWarn(0, 0, 5, 0, 1), polar(3, 0.9)), true, '半角 1°:0.9° 命中');
  eq(hit(sectorWarn(0, 0, 5, 0, 1), polar(3, 2)), false, '半角 1°:2° 不命中');
});

/* ─────────────────────────── 5 矩形 ─────────────────────────── */

test('FND592-6 ★ 矩形:半长半宽各加宽容,长短轴不得对调', () => {
  const g = rectWarn(0, 0, 3, 0.6, 0);
  eq(hit(g, [3.25, 0]), true, '沿长轴 3.25(半长 3 + 宽容)命中');
  eq(hit(g, [3.2501, 0]), false, '★ 沿长轴 3.2501 不命中');
  eq(hit(g, [-3.25, 0]), true, '长轴反方向同口径');
  eq(hit(g, [0, 0.85]), true, '垂直长轴 0.85(半宽 0.6 + 宽容)命中');
  eq(hit(g, [0, -0.85]), true, '垂直长轴负侧 0.85 命中');
  eq(hit(g, [0, 0.8501]), false, '★ 垂直长轴 0.8501 不命中');
  eq(hit(g, [3.25, 0.85]), true, '角上(两轴都用满宽容)命中');
  eq(hit(g, [2.5, 0.5]), true, '走廊里命中');
  eq(hit(g, [0, 2.0]), false, '★ 长短轴没有对调:沿短轴 2.0 远超半宽 0.6 + 宽容,不命中(对调后会命中,细长走廊退化成方块)');
  eq(hit(g, [0, 3.0]), false, '沿短轴 3.0 不命中');
});

test('FND592-7 ★ 矩形旋转:投到本地轴再判(非轴对齐角必须判对;野猪冲锋走廊 26.57° 的历史回归)', () => {
  const g45 = rectWarn(0, 0, 3, 0.6, 45);
  eq(hit(g45, polar(2.9, 45)), true, '朝 45°:沿长轴 2.9 命中');
  eq(hit(g45, polar(-2.9, 45)), true, '朝 45°:长轴反向 2.9 命中');
  eq(hit(g45, polar(3.3, 45)), false, '朝 45°:沿长轴 3.3 不命中');
  eq(hit(g45, [2.9, 0]), false, '★ 朝 45°:轴对齐的 (2.9,0) 垂直距离 2.05 ⇒ 不命中(按轴对齐判会误中)');
  const side = (along: number, across: number): P => {
    const [ax, ay] = polar(along, 45);
    const [bx, by] = polar(across, 135);
    return [ax + bx, ay + by];
  };
  eq(hit(g45, side(2, 0.5)), true, '朝 45°:沿轴 2、横向 0.5(在半宽内)命中');
  eq(hit(g45, side(2, 0.8)), true, '朝 45°:横向 0.8(在半宽 + 宽容 0.85 内)命中');
  eq(hit(g45, side(2, 0.9)), false, '★ 朝 45°:横向 0.9 不命中');
  eq(hit(g45, side(2, -0.9)), false, '朝 45°:横向 −0.9 不命中');
  eq(hit(rectWarn(0, 0, 3, 0.6, 90), [0, 2.9]), true, '朝 90°:沿 y 轴 2.9 命中');
  eq(hit(rectWarn(0, 0, 3, 0.6, 90), [1, 0]), false, '朝 90°:沿 x 轴 1 不命中');
  /* 野猪冲锋走廊:`rectOf(rt, 6, 1.2, 26.57)` 的几何,历史上按轴对齐判导致「站在冲锋路径上却不疼」 */
  const boar = rectWarn(10, 10, 3, 0.6, 26.57);
  for (const along of [-3, -1.5, 0, 0.76, 1.5, 3]) {
    const [dx, dy] = polar(along, 26.57);
    eq(hit(boar, [10 + dx, 10 + dy]), true, `★ 野猪走廊中心线上沿轴 ${along} 的玩家必须被命中`);
  }
  eq(hit(boar, [12.9, 10]), false, '走廊外的 (12.9,10)(垂直距离约 1.3)不命中');
  eq(hit(boar, [10, 10]), true, '矩形中心命中');
});

/* ─────────────────────────── 6 指针与未知形状 ─────────────────────────── */

test('FND592-8 ★ 指针:背后不算;半长 / 半宽各加宽容;自旋速度不参与判定', () => {
  const g = pointerWarn(0, 0, 4, 1, 0, 0); /* 半长 4、半宽 0.5 */
  eq(hit(g, [0, 0]), true, '中心点命中(沿轴 0 满足 ≥ 0)');
  eq(hit(g, [2, 0]), true, '沿轴 2 命中');
  eq(hit(g, [4.25, 0]), true, '沿轴 4.25(半长 4 + 宽容)命中');
  eq(hit(g, [4.26, 0]), false, '★ 沿轴 4.26 不命中');
  eq(hit(g, [-1, 0]), false, '★ 背后 1 格不命中(指针只朝正向延伸)');
  eq(hit(g, [-0.0001, 0]), false, '★ 背后 0.0001 也不命中(判的是 along ≥ 0)');
  eq(hit(g, [2, 0.75]), true, '横向 0.75(半宽 0.5 + 宽容)命中');
  eq(hit(g, [2, -0.75]), true, '横向负侧 0.75 命中');
  eq(hit(g, [2, 0.76]), false, '★ 横向 0.76 不命中');
  eq(hit(g, [2, -0.76]), false, '★ 横向负侧 0.76 不命中');
  eq(hit(g, [4.2, 1]), false, '沿轴在半长 + 宽容内、横向 1 越界 ⇒ 不命中');
  const up = pointerWarn(0, 0, 4, 1, 90, 0);
  eq(hit(up, [0, 2]), true, '朝 90°:沿 +y 2 命中');
  eq(hit(up, [2, 0]), false, '朝 90°:沿 +x 2 不命中');
  eq(hit(up, [0, -2]), false, '朝 90°:沿 −y 2(背后)不命中');
  /* 自旋速度不参与:每帧由调用方(bossStrikes → skillWarnGeoms)给「当前角」 */
  let diff = 0;
  for (let x = -5; x <= 5; x += 0.5) {
    for (let y = -2; y <= 2; y += 0.25) {
      if (hit(pointerWarn(0, 0, 4, 1, 30, 0), [x, y]) !== hit(pointerWarn(0, 0, 4, 1, 30, 90), [x, y])) diff += 1;
    }
  }
  eq(diff, 0, '★ 自旋 90°/s 与自旋 0 在 21×17 个采样点上判定逐点相同(判定只读 centerDeg)');
});

test('FND592-9 未知形状 ⇒ false(fail-closed:不给未知几何放行);高度合法也不放行', () => {
  const weird = makeWarn({ kind: 'BLOB' as WarnGeom['kind'], radius: 100 });
  eq(hit(weird, [0, 0]), false, '未知 kind 站在中心也不命中');
  eq(hit(weird, [1, 1], 0.5), false, '高度合法同样不命中');
});

/* ─────────────────────────── 7 随机性质 ─────────────────────────── */

test('FND592-10 ★ 随机性质:几何内必命中(宽容只放宽)、命中不超出外接半径 + 宽容、宽容确实起作用', () => {
  const rnd = mulberry32(5921);
  const perKind = 800;
  const inside = [0, 0, 0, 0, 0];
  const hits = [0, 0, 0, 0, 0];
  const widened = [0, 0, 0, 0, 0];
  let badInside = '';
  let badOuter = '';
  for (let k = 0; k < 5; k += 1) {
    for (let i = 0; i < perKind; i += 1) {
      const g = randomGeom(rnd, k);
      const p = randomPoint(rnd, g);
      const z = (rnd() - 0.5) * 0.8;
      const h = hit(g, p, z);
      const geo = insideWarn3D(g, p[0], p[1], z, 0);
      if (geo) {
        inside[k] += 1;
        if (!h) badInside ||= `${g.kind} (${p[0].toFixed(4)},${p[1].toFixed(4)}) 在几何内却未命中`;
      }
      if (h) {
        hits[k] += 1;
        if (!geo) widened[k] += 1;
        const d = Math.hypot(p[0] - g.cx, p[1] - g.cy);
        if (d > outerBound(g) + 1e-9) badOuter ||= `${g.kind} 距离 ${d.toFixed(4)} 超出外接 ${outerBound(g).toFixed(4)} 仍命中`;
      }
    }
  }
  eq(badInside, '', `★ 凡 insideWarn3D 为真的点,warnHitsPlayer 必为真(首个违例:${badInside || '无'})`);
  eq(badOuter, '', `★ 命中的点不超出「外接半径 + 宽容」(首个违例:${badOuter || '无'})`);
  for (let k = 0; k < 5; k += 1) {
    ok(inside[k] >= 100, `前置:第 ${k} 类形状有 ${inside[k]} 个几何内采样点(≥ 100),性质不是空转`);
    ok(hits[k] > inside[k] - 1, `第 ${k} 类命中数 ${hits[k]} ≥ 几何内数 ${inside[k]}`);
    ok(widened[k] >= 1, `★ 第 ${k} 类有 ${widened[k]} 个点「几何外却命中」(宽容确实在放宽,≥ 1)`);
  }
  console.log(`  读数:几何内 ${inside.join('/')};命中 ${hits.join('/')};被宽容多放进来 ${widened.join('/')}(圆 / 环 / 扇 / 矩 / 指针)`);
});

/* ─────────────────────────── 8 explainMiss ─────────────────────────── */

test('FND592-11 ★ explainMiss:高度先于形状;各形状的前缀与分支文字(读真实输出逐字钉)', () => {
  eq(why(circleWarn(0, 0, 2), [0, 0], 2), '高度不符:玩家 z=2,预警 z=0 ±1.6(差 2.00)', '高度不符:带玩家 z、预警 z 与容差、差值两位小数');
  eq(why(circleWarn(0, 0, 2), [99, 99], 2).startsWith('高度不符'), true, '★ 水平也不对时,高度先说(与 warnHitsPlayer 的闸门同序)');
  eq(why({ ...circleWarn(0, 0, 2), z: 4 }, [0, 0], 0), '高度不符:玩家 z=0,预警 z=4 ±1.6(差 4.00)', '抬高的预警:预警 z 如实报');
  eq(why(circleWarn(0, 0, 2), [5, 0]), '圆未命中:距离 5.000 > 半径 2(+0.25)', '圆:距离、半径、宽容');
  eq(why(ringWarn(0, 0, 2, 4), [4.3, 0]), '环未命中:距离 4.300 超出外径 4', '环:超出外径');
  eq(why(ringWarn(0, 0, 2, 4), [1.7, 0]), '环未命中:距离 1.700 落在内径 2 之内(环内部是空的)', '环:落在内径之内');
  eq(why(sectorWarn(0, 0, 5, 0, 30), [5.3, 0]), '扇形未命中:距离 5.300 超出半径 5', '扇形:先判距离');
  eq(why(sectorWarn(0, 0, 5, 0, 30), polar(3, 40)), '扇形未命中:方位差 40.0° > 半角 30°(玩家方位 40.0°,扇形朝 0.0°)', '扇形:方位差、半角、玩家方位、扇形朝向');
  eq(why(rectWarn(0, 0, 3, 0.6, 0), [3.3, 0]), '矩形未命中:沿长轴 3.300 > 半长 3', '矩形:沿长轴');
  eq(why(rectWarn(0, 0, 3, 0.6, 0), [0, 0.9]), '矩形未命中:垂直长轴 0.900 > 半宽 0.6(玩家偏出走廊)', '矩形:垂直长轴');
  eq(why(rectWarn(0, 0, 3, 0.6, 0), [3.5, 2]).startsWith('矩形未命中:沿长轴'), true, '矩形两轴都越界:先报沿长轴');
  eq(why(pointerWarn(0, 0, 4, 1, 0, 0), [-1, 0]), '指针未命中:玩家在攻击方向背后(沿轴 -1.000 < 0)', '指针:背后');
  eq(why(pointerWarn(0, 0, 4, 1, 0, 0), [4.3, 0]), '指针未命中:沿轴 4.300 > 半长 4', '指针:沿轴超半长');
  eq(why(makeWarn({ kind: 'BLOB' as WarnGeom['kind'] }), [0, 0]), '未知形状 BLOB', '未知形状');
});

test('FND592-12 ★ D2 扇形方位差不打印负数(「-40.0° > 半角 30°」数字自相矛盾);D1 指针横向越界要说「横向」不是「沿轴」', () => {
  const g = sectorWarn(0, 0, 5, 0, 30);
  const neg = why(g, polar(3, -40));
  eq(neg, '扇形未命中:方位差 40.0° > 半角 30°(玩家方位 -40.0°,扇形朝 0.0°)', '★ 轴线负侧:方位差按绝对值打印,玩家方位仍带符号');
  ok(!neg.includes('方位差 -'), '★ 方位差一栏不得出现负号');
  const wrap = why(sectorWarn(0, 0, 5, 170, 30), polar(3, -140));
  eq(wrap, '扇形未命中:方位差 50.0° > 半角 30°(玩家方位 -140.0°,扇形朝 170.0°)', '跨接缝的未命中:差 50°(绝对值),玩家方位 −140°');

  const p = pointerWarn(0, 0, 4, 1, 0, 0); /* 半长 4、半宽 0.5 */
  for (const [pt, across] of [[[2, 2], 2], [[2, -2], 2], [[2, 0.76], 0.76], [[4.2, 1], 1]] as [P, number][]) {
    const m = why(p, pt);
    ok(!hit(p, pt), `前置:(${pt}) 不命中`);
    ok(!m.includes('沿轴'), `★ (${pt}) 沿轴在半长 + 宽容内、真正的原因是横向,不得报「沿轴」:${m}`);
    const v = nums(m, /^指针未命中:横向 ([\d.]+) > 半宽 ([\d.]+)/);
    ok(v !== null, `★ (${pt}) 要报「横向 X > 半宽 Y」:${m}`);
    if (v !== null) {
      near(v[0], across, 1e-3, `(${pt}) 横向按绝对值打印`);
      near(v[1], 0.5, 1e-12, '半宽 0.5 如实报');
      ok(v[0] > v[1], '数字不自相矛盾(横向 > 半宽)');
    }
  }
  const far = why(p, [4.3, 0.2]);
  ok(far.includes('沿轴') && !far.includes('横向'), `沿轴越界仍报「沿轴」:${far}`);

  /* 沿轴恰好为 0(玩家与指针起点在同一条横线上)而横向偏出:「背后」的定义是沿轴 < 0,0 不算背后。
     若把背后判定从 `< 0` 放宽成 `<= 0`,这一点会谎称「在攻击方向背后(沿轴 0.000 < 0)」,数字自相矛盾。 */
  ok(!hit(p, [0, 2]), '前置:沿轴 0、横向 2 不命中');
  const edge = why(p, [0, 2]);
  ok(!edge.includes('背后'), `★ 沿轴恰好为 0 不是背后,不得报「背后」:${edge}`);
  const ev = nums(edge, /^指针未命中:横向 ([\d.]+) > 半宽 ([\d.]+)/);
  ok(ev !== null, `★ 沿轴 0、横向偏出要报「横向 X > 半宽 Y」:${edge}`);
  if (ev !== null) near(ev[0], 2, 1e-3, '沿轴 0 处横向 2 如实报');
});

test('FND592-13 ★ 随机性质:凡 warnHitsPlayer 为假,explainMiss 的前缀与形状一致、每一支的数字都与判定自洽', () => {
  type Branch = [string, RegExp, (v: number[]) => boolean];
  const BRANCHES: Record<string, Branch[]> = {
    CIRCLE: [['圆', /^圆未命中:距离 ([\d.]+) > 半径 ([\d.]+)/, (v) => v[0] > v[1]]],
    RING: [
      ['环外', /^环未命中:距离 ([\d.]+) 超出外径 ([\d.]+)/, (v) => v[0] > v[1]],
      ['环内', /^环未命中:距离 ([\d.]+) 落在内径 ([\d.]+) 之内/, (v) => v[0] < v[1]],
    ],
    SECTOR: [
      ['扇远', /^扇形未命中:距离 ([\d.]+) 超出半径 ([\d.]+)/, (v) => v[0] > v[1]],
      ['扇角', /^扇形未命中:方位差 ([\d.]+)° > 半角 ([\d.]+)°/, (v) => v[0] >= v[1] && v[0] <= 180],
    ],
    RECT: [
      ['矩沿', /^矩形未命中:沿长轴 ([\d.]+) > 半长 ([\d.]+)/, (v) => v[0] > v[1]],
      ['矩横', /^矩形未命中:垂直长轴 ([\d.]+) > 半宽 ([\d.]+)/, (v) => v[0] > v[1]],
    ],
    POINTER: [
      ['指背', /^指针未命中:玩家在攻击方向背后\(沿轴 (-[\d.]+) < 0\)/, (v) => v[0] <= 0],
      ['指沿', /^指针未命中:沿轴 ([\d.]+) > 半长 ([\d.]+)/, (v) => v[0] > v[1]],
      ['指横', /^指针未命中:横向 ([\d.]+) > 半宽 ([\d.]+)/, (v) => v[0] > v[1]],
    ],
  };
  const rnd = mulberry32(5922);
  const seen: Record<string, number> = {};
  let bad = '';
  let misses = 0;
  for (let i = 0; i < 6000; i += 1) {
    const g = randomGeom(rnd, i % 5);
    const p = randomPoint(rnd, g);
    if (hit(g, p, 0)) continue;
    misses += 1;
    const m = why(g, p, 0);
    const branches = BRANCHES[g.kind];
    let matched = false;
    for (const [key, re, pred] of branches) {
      const v = nums(m, re);
      if (v === null) continue;
      matched = true;
      seen[key] = (seen[key] ?? 0) + 1;
      if (!pred(v)) bad ||= `${g.kind} (${p[0].toFixed(3)},${p[1].toFixed(3)}) 数字自相矛盾:${m}`;
      break;
    }
    if (!matched) bad ||= `${g.kind} (${p[0].toFixed(3)},${p[1].toFixed(3)}) 说明文字不属于该形状的任何已知分支:${m}`;
  }
  eq(bad, '', `★ 每条未命中说明都属于对应形状、数字与判定自洽(首个违例:${bad || '无'})`);
  const wanted = ['圆', '环外', '环内', '扇远', '扇角', '矩沿', '矩横', '指背', '指沿', '指横'];
  for (const k of wanted) ok((seen[k] ?? 0) >= 5, `前置:分支「${k}」被随机采样走到 ${seen[k] ?? 0} 次(≥ 5),不是空转`);
  console.log(`  读数:未命中 ${misses} 条;分支分布 ${wanted.map((k) => `${k}=${seen[k] ?? 0}`).join(' ')}`);
});

report('WS-FND-592');

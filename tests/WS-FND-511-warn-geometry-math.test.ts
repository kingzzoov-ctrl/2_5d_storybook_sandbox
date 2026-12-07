/**
 * WS-FND-511 · 预警几何内核里「没有任何套件按名字提到」的角度与外接圆函数。
 *
 * 为什么单拎出来测:`wrapDeg` / `angleDiffDeg` / `angleToDeg` / `makeWarn` / `rayWarn` / `warnBoundsRadius` /
 * `rejectByBounds` 在 WS-04 / WS-05 里只经 `insideWarn` 的几条边界间接跑到,没有一条套件直接断言它们。
 * 它们错了玩家屏幕上看到的就是:红色预警圈画在一处、伤害判在另一处(射线反向或偏半个身位),
 * 或者 Boss 的矩形 / 指针预警「角上站着的人明明在红区里却不挨打」(粗筛把它错杀)。
 *
 * 守住的是五条语义:
 *   1. `wrapDeg` 落在 (-180,180],正好 ±180 都归 +180,整圈倍数归 0,且与输入同余;
 *   2. `angleDiffDeg` 是跨 ±180 接缝的最短夹角,对称,落在 [0,180];
 *   3. `angleToDeg` 是「从 from 看向 to」的方向角(参数顺序、y 在前 x 在后、度不是弧度);
 *   4. `rayWarn` 是以 (cx,cy) 为起点、沿 dirDeg 伸出 length 的细矩形:起点在内、身后在外、末端 ±1e-6 分内外;
 *   5. `rejectByBounds` 只许剔除「必然不在几何内」的点(不得错杀矩形 / 指针的角),`warnBoundsRadius` 对矩形与指针取对角线。
 *
 * 运行:`tsx tests/WS-FND-511-warn-geometry-math.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  angleDiffDeg, angleToDeg, circleWarn, DEG, insideWarn, insideWarn3D, makeWarn, pointerWarn, rayWarn,
  rectWarn, rejectByBounds, ringWarn, sectorWarn, warnBoundsRadius, WarnShape, wrapDeg,
} from '../server/src/mobs/geometry.ts';
import type { WarnGeom } from '../server/src/mobs/geometry.ts';

/** 以 (cx,cy) 为原点、沿 dirDeg 方向走 s、再向「左手边」(逆时针 90°)偏 side 的点。 */
const along = (cx: number, cy: number, dirDeg: number, s: number, side = 0): { x: number; y: number } => ({
  x: cx + s * Math.cos(dirDeg * DEG) - side * Math.sin(dirDeg * DEG),
  y: cy + s * Math.sin(dirDeg * DEG) + side * Math.cos(dirDeg * DEG),
});

/* ═════════════════════ wrapDeg / angleDiffDeg / angleToDeg ═════════════════════ */

test('FND511-1 wrapDeg:落在 (-180,180];正好 ±180 都归 +180;整圈倍数归 0;与输入同余(3000 个随机值)', () => {
  const table: Array<[number, number]> = [
    [0, 0], [180, 180], [-180, 180], [179.999, 179.999], [-179.999, -179.999], [190, -170], [-190, 170],
    [360, 0], [-360, 0], [540, 180], [-540, 180], [750, 30], [-725, -5], [359, -1], [-359, 1], [1000000, -80],
  ];
  for (const [input, want] of table) {
    near(wrapDeg(input), want, 1e-9, `★ wrapDeg(${input}) 应为 ${want},实得 ${wrapDeg(input)}`);
  }
  const rnd = mulberry32(511);
  let bad = '';
  for (let i = 0; i < 3000; i += 1) {
    const deg = (rnd() - 0.5) * 20000;
    const w = wrapDeg(deg);
    const m = (((w - deg) % 360) + 360) % 360;
    if (!(w > -180 && w <= 180)) bad ||= `值域:wrapDeg(${deg})=${w}`;
    if (!(m < 1e-6 || 360 - m < 1e-6)) bad ||= `同余:wrapDeg(${deg})=${w},差 ${m}`;
  }
  eq(bad, '', `★ 随机值上 wrapDeg 的值域与同余全部成立(首个违例:${bad || '无'})`);
});

test('FND511-2 angleDiffDeg:跨 ±180 接缝取最短夹角,对称,落在 [0,180]', () => {
  const table: Array<[number, number, number]> = [
    [350, 10, 20], [10, 350, 20], [0, 180, 180], [180, 0, 180], [90, -90, 180], [-170, 170, 20],
    [45, 45, 0], [720, 0, 0], [1, 359, 2], [0, 90, 90],
  ];
  for (const [a, b, want] of table) {
    near(angleDiffDeg(a, b), want, 1e-9, `★ angleDiffDeg(${a},${b}) 应为 ${want},实得 ${angleDiffDeg(a, b)}`);
  }
  const rnd = mulberry32(5110);
  let bad = '';
  for (let i = 0; i < 3000; i += 1) {
    const a = rnd() * 360;
    const b = rnd() * 360;
    const d = angleDiffDeg(a, b);
    const gap = Math.abs(a - b);
    const want = Math.min(gap, 360 - gap);
    if (Math.abs(d - want) > 1e-9) bad ||= `最短夹角:(${a},${b}) 得 ${d} 应为 ${want}`;
    if (Math.abs(d - angleDiffDeg(b, a)) > 1e-9) bad ||= `对称:(${a},${b})`;
    if (!(d >= 0 && d <= 180)) bad ||= `值域:(${a},${b}) 得 ${d}`;
  }
  eq(bad, '', `★ 随机角对上最短夹角 / 对称 / 值域全部成立(首个违例:${bad || '无'})`);
});

test('FND511-3 angleToDeg:从 from 看向 to 的方向角(度),y 在前 x 在后,原点可平移,同点为 0', () => {
  near(angleToDeg(0, 0, 1, 0), 0, 1e-9, '+x 方向 0°');
  near(angleToDeg(0, 0, 0, 1), 90, 1e-9, '★ +y 方向 90°(不是弧度 1.5708)');
  near(angleToDeg(0, 0, -1, 0), 180, 1e-9, '-x 方向 180°');
  near(angleToDeg(0, 0, 0, -1), -90, 1e-9, '-y 方向 -90°');
  near(angleToDeg(0, 0, 1, 1), 45, 1e-9, '对角 45°');
  near(angleToDeg(5, 5, 4, 5), 180, 1e-9, '★ 原点平移:从 (5,5) 看 (4,5) 是 180°');
  near(angleToDeg(5, 5, 5, 4), -90, 1e-9, '从 (5,5) 看 (5,4) 是 -90°');
  near(angleToDeg(10, 20, 10, 30), 90, 1e-9, '★ 参数顺序是 (fromX, fromY, toX, toY):看正上方 90°');
  near(angleToDeg(0, 0, 3, -4), -53.13010235, 1e-6, '3-4-5 三角形 -53.13°');
  near(angleToDeg(7, 7, 7, 7), 0, 1e-9, '同一点不出 NaN,回退 0°');
  const rnd = mulberry32(5111);
  let bad = '';
  for (let i = 0; i < 2000; i += 1) {
    const cx = (rnd() - 0.5) * 200;
    const cy = (rnd() - 0.5) * 200;
    const ang = (rnd() - 0.5) * 720;
    const dist = 0.5 + rnd() * 40;
    const p = along(cx, cy, ang, dist);
    const back = angleToDeg(cx, cy, p.x, p.y);
    if (angleDiffDeg(back, ang) > 1e-6) bad ||= `往返:ang=${ang} 得 ${back}`;
  }
  eq(bad, '', `★ 沿某方向走出去再看回来,方向角往返一致(首个违例:${bad || '无'})`);
});

/* ═════════════════════ makeWarn / rayWarn ═════════════════════ */

test('FND511-4 makeWarn:无参 = 圆形全零 + zTolerance 1.6;patch 覆盖对应字段;每次返回新对象', () => {
  const d = makeWarn();
  eq(d.kind, WarnShape.CIRCLE, '默认是圆');
  for (const k of ['cx', 'cy', 'radius', 'innerRadius', 'centerDeg', 'halfDeg', 'halfLen', 'halfWidth', 'spinDegPerSec', 'z', 'warnSec'] as const) {
    eq(d[k], 0, `默认 ${k} = 0`);
  }
  eq(d.zTolerance, 1.6, '默认 z 容差 1.6');
  const p = makeWarn({ kind: WarnShape.RING, radius: 7, innerRadius: 2, zTolerance: 0.25, z: 2 });
  eq(p.kind, WarnShape.RING, 'patch 覆盖 kind');
  eq(p.radius, 7, 'patch 覆盖 radius');
  eq(p.innerRadius, 2, 'patch 覆盖 innerRadius');
  eq(p.zTolerance, 0.25, '★ patch 覆盖 zTolerance(patch 在默认之后展开)');
  eq(p.z, 2, 'patch 覆盖 z');
  eq(p.cx, 0, '没写进 patch 的字段仍是默认');
  const a = makeWarn();
  a.radius = 9;
  eq(makeWarn().radius, 0, '★ 改一个返回值不污染下一次(不是共享的单例)');
});

test('FND511-5 rayWarn:起点在内、身后在外、末端与两侧 ±1e-6 分内外(7 个朝向)', () => {
  for (const dir of [0, 90, 45, 180, -90, 135, 270]) {
    const g = rayWarn(10, 20, 6, 2, dir);
    const hit = (s: number, side: number): boolean => {
      const p = along(10, 20, dir, s, side);
      return insideWarn(g, p.x, p.y);
    };
    ok(hit(0, 0), `★[${dir}°] 射线起点 (10,20) 在内`);
    ok(hit(0.001, 0), `[${dir}°] 起点前一点在内`);
    ok(hit(3, 0), `[${dir}°] 射线中段在内`);
    ok(hit(6 - 1e-6, 0), `★[${dir}°] 末端前 1e-6 在内`);
    ok(!hit(6 + 1e-6, 0), `★[${dir}°] 末端后 1e-6 在外(长度是 length,不是 length 的一半或两倍)`);
    ok(!hit(-1e-6, 0), `★[${dir}°] 起点身后 1e-6 在外(射线单向,不向身后延伸)`);
    ok(hit(3, 1 - 1e-6) && hit(3, -(1 - 1e-6)), `[${dir}°] 两侧半宽内 1e-6 在内`);
    ok(!hit(3, 1 + 1e-6) && !hit(3, -(1 + 1e-6)), `★[${dir}°] 两侧半宽外 1e-6 在外(宽 2 ⇒ 半宽 1)`);
  }
  const g = rayWarn(10, 20, 6, 2, 30);
  eq(g.kind, WarnShape.RECT, '射线是有向矩形');
  eq(g.halfLen, 3, '半长 = length / 2');
  eq(g.halfWidth, 1, '半宽 = width / 2');
  eq(g.centerDeg, 30, '长轴角 = 朝向');
  eq(g.warnSec, 0.5, '★ 默认预警 0.5 秒(射线比圆 / 扇的 0.8 短)');
  eq(rayWarn(0, 0, 4, 2, 0, 0.9).warnSec, 0.9, '显式预警秒数被采用');
});

/* ═════════════════════ warnBoundsRadius / rejectByBounds ═════════════════════ */

test('FND511-6 warnBoundsRadius:圆 / 扇 / 环取外径;矩形与指针取对角线(不是半长)', () => {
  near(warnBoundsRadius(circleWarn(0, 0, 5)), 5, 1e-12, '圆取半径');
  near(warnBoundsRadius(sectorWarn(0, 0, 7, 30, 40)), 7, 1e-12, '扇取半径');
  near(warnBoundsRadius(ringWarn(0, 0, 2, 9)), 9, 1e-12, '★ 环取外径(不是内径)');
  const r = rectWarn(0, 0, 3, 4, 0);
  near(warnBoundsRadius(r), 5, 1e-12, `★ 矩形 半长 3、半宽 4 ⇒ 对角线 5(实得 ${warnBoundsRadius(r)};rectWarn 把 radius 设成半长 3,取错就是 3)`);
  const p = pointerWarn(0, 0, 6, 16, 0, 90);
  near(warnBoundsRadius(p), 10, 1e-12, `★ 指针 长 6、半宽 8 ⇒ 对角线 10(实得 ${warnBoundsRadius(p)})`);
});

test('FND511-7 rejectByBounds:矩形 / 指针的角不被错杀(72 个朝向);圈外与高度外才剔除', () => {
  let bad = '';
  for (let ang = 0; ang < 360; ang += 5) {
    const rect = rectWarn(2, -3, 3, 4, ang);
    const ptr = pointerWarn(2, -3, 6, 8, ang, 0);
    for (const [sl, sw] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const rp = along(2, -3, ang, sl * 3 * (1 - 1e-9), sw * 4 * (1 - 1e-9));
      if (!insideWarn3D(rect, rp.x, rp.y, 0)) bad ||= `前置:矩形角 (${sl},${sw}) 朝 ${ang}° 本该在内`;
      if (rejectByBounds(rect, rp.x, rp.y, 0)) bad ||= `矩形角 (${sl},${sw}) 朝 ${ang}° 被粗筛错杀`;
    }
    for (const sw of [1, -1]) {
      const pp = along(2, -3, ang, 6 * (1 - 1e-9), sw * 4 * (1 - 1e-9));
      if (!insideWarn3D(ptr, pp.x, pp.y, 0, 0)) bad ||= `前置:指针远端角 ${sw} 朝 ${ang}° 本该在内`;
      if (rejectByBounds(ptr, pp.x, pp.y, 0)) bad ||= `指针远端角 ${sw} 朝 ${ang}° 被粗筛错杀`;
    }
  }
  eq(bad, '', `★ 72 个朝向上矩形四角与指针远端两角都不被粗筛错杀(首个违例:${bad || '无'})`);
  const c = circleWarn(0, 0, 5);
  eq(rejectByBounds(c, 0, 0, 0), false, '圈心、同高 ⇒ 不剔除');
  eq(rejectByBounds(c, 5.05, 0, 0), true, '★ 外接圆外 ⇒ 剔除');
  eq(rejectByBounds(c, 4.95, 0, 0), false, '外接圆内 ⇒ 不剔除');
  eq(rejectByBounds(c, 0, 0, 1.7), true, '★ 圈心正上方但高度超出容差 ⇒ 剔除(高度先于距离)');
  eq(rejectByBounds(c, 0, 0, 1.5), false, '高度在容差内 ⇒ 不剔除');
});

test('FND511-8 粗筛不错杀(随机):任何「精确判定在内」的点,粗筛都不得剔除;五类几何各 6000 个点', () => {
  const rnd = mulberry32(5112);
  const r = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
  const makers: Array<[string, () => WarnGeom]> = [
    ['圆', () => circleWarn(r(-5, 5), r(-5, 5), r(0.5, 8))],
    ['环', () => { const inn = r(0.2, 3); return ringWarn(r(-5, 5), r(-5, 5), inn, inn + r(0.5, 6)); }],
    ['扇', () => sectorWarn(r(-5, 5), r(-5, 5), r(1, 9), r(-360, 360), r(5, 175))],
    ['矩形', () => rectWarn(r(-5, 5), r(-5, 5), r(0.5, 8), r(0.2, 5), r(-360, 360))],
    ['指针', () => pointerWarn(r(-5, 5), r(-5, 5), r(2, 10), r(1, 5), r(-360, 360), r(-180, 180))],
    ['射线', () => rayWarn(r(-5, 5), r(-5, 5), r(2, 12), r(0.5, 4), r(-360, 360))],
  ];
  for (const [label, make] of makers) {
    let inside = 0;
    let bad = '';
    for (let i = 0; i < 6000; i += 1) {
      const g = make();
      g.z = r(-1, 1);
      const px = r(-14, 14);
      const py = r(-14, 14);
      const pz = r(-3, 3);
      const t = r(0, 6);
      if (insideWarn3D(g, px, py, pz, t)) {
        inside += 1;
        if (rejectByBounds(g, px, py, pz)) bad ||= `点 (${px.toFixed(3)},${py.toFixed(3)},${pz.toFixed(3)}) t=${t.toFixed(2)} 在内却被剔除`;
      }
    }
    eq(bad, '', `★[${label}] 精确判定在内的点从不被粗筛剔除(首个违例:${bad || '无'})`);
    ok(inside >= 30, `前置[${label}]:6000 个点里有 ${inside} 个在内(≥ 30),判据不是空转`);
  }
});

test('FND511-9 默认 z 容差 1.6 在整条判定链上生效:1.59 命中、1.61 不中;patch 的 z / 容差一并生效', () => {
  const c = circleWarn(0, 0, 5);
  ok(insideWarn3D(c, 0, 0, 1.59) && insideWarn3D(c, 0, 0, -1.59), '★ 高 / 低 1.59 都在默认容差内');
  ok(!insideWarn3D(c, 0, 0, 1.61) && !insideWarn3D(c, 0, 0, -1.61), '★ 高 / 低 1.61 都超出默认容差');
  const high = makeWarn({ kind: WarnShape.CIRCLE, radius: 5, z: 2 });
  ok(insideWarn3D(high, 0, 0, 2), '高空预警(z=2)命中同高目标');
  ok(!insideWarn3D(high, 0, 0, 0), '★ 高空预警(云鲸吐息 z=2)不砸地面目标(差 2 > 1.6)');
  const tight = makeWarn({ kind: WarnShape.CIRCLE, radius: 5, zTolerance: 0.5 });
  ok(insideWarn3D(tight, 0, 0, 0.4) && !insideWarn3D(tight, 0, 0, 0.6), 'patch 的 z 容差 0.5:0.4 中、0.6 不中');
});

test('FND511-10 粗筛的相对容差:矩形角点恰好压在外接圆上(整数半长半宽 1..30 的 900 组)也不被剔除', () => {
  /* 角点 (a,b) 的 d² = a²+b²,而外接圆半径取 hypot(a,b),它的平方在浮点里常常比 a²+b² 小一个 ulp:
     没有 (1 + GEOM_EPS) 的容差,这些「正好在边上」的角会被粗筛错杀,而精确判定(带同样容差)明明判在内。 */
  let bad = '';
  let tight = 0;
  for (let a = 1; a <= 30; a += 1) {
    for (let b = 1; b <= 30; b += 1) {
      const g = rectWarn(0, 0, a, b, 0);
      if (!insideWarn3D(g, a, b, 0)) bad ||= `前置:矩形 ${a}x${b} 的角点 (${a},${b}) 本该在内`;
      if (rejectByBounds(g, a, b, 0)) bad ||= `矩形半长 ${a} 半宽 ${b} 的角点 (${a},${b}) 被粗筛错杀`;
      const r = warnBoundsRadius(g);
      if (r * r < a * a + b * b) tight += 1;
    }
  }
  eq(bad, '', `★ 压在外接圆上的角点都不被错杀(首个违例:${bad || '无'})`);
  ok(tight >= 10, `前置:900 组里有 ${tight} 组的 r² 在浮点里小于 a²+b²(≥ 10),容差确实在起作用,判据不是空转`);
});

report('WS-FND-511');

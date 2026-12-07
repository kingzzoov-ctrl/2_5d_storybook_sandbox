/**
 * WS-FND-510 · 怪的地盘两道闸的纯几何:`leashClampT`(拴绳圈)与 `zoneEntryClampT`(禁入区)。
 *
 * 为什么单拎出来测:这两个函数在 218 里只经宿主整条链路间接跑到,没有任何套件按名字提到它们;
 * 链路里 AI 与 FSM 的位移会把几何本身的偏差掩盖掉(例如拴绳多放 0.3 格、区边多退半步,都被「怪在圈里」的粗判据放过)。
 * 这里只喂线段,逐条守住:
 *   - 拴绳:终点在圈里 ⇒ 1;从圈内走出去 ⇒ 停在圈边(比例是出圈的那一点,取较大的根);
 *     起点已在圈外(读档恢复 / 被挤出去)⇒ 调用方把 limit 垫到起点离家距离,只许「不更远」,不许瞬移到圈边;
 *   - 禁入区:起点已在区里 ⇒ 1;从区外迈进去 ⇒ 停在区边之外、离边 ≤ 0.01 格;返回的点永远在区外;
 *     判定函数是唯一事实源,不是圆形的区(矩形)也一样守住。
 *
 * 运行:`tsx tests/WS-FND-510-territory-clamp.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { leashClampT, zoneEntryClampT } from '../server/src/mobs/territory.ts';

const EPS = 1e-9;
const near = (a: number, b: number, eps = EPS): boolean => Math.abs(a - b) <= eps;

/* ═════════════════════ 拴绳圈 ═════════════════════ */

test('FND510-1 拴绳:终点在圈里 ⇒ 1(含正好在圈上);没动 ⇒ 1,不是 NaN', () => {
  eq(leashClampT(0, 0, 3, 4, 0, 0, 10), 1, '终点在圈里');
  eq(leashClampT(0, 0, 10, 0, 0, 0, 10), 1, '★ 终点正好在圈上:省掉开方的快路,算「在圈里」');
  eq(leashClampT(20, 0, 20, 0, 0, 0, 10), 1, '★ 没动(起终点相同且在圈外):a=0 ⇒ 1,不能除零出 NaN');
});

test('FND510-2 拴绳:从圈内走出去 ⇒ 停在圈边,比例是出圈的那一点(解析值)', () => {
  const t1 = leashClampT(5, 0, 15, 0, 0, 0, 10);
  ok(near(t1, 0.5), `★ 圈心在原点、(5,0)→(15,0)、半径 10 ⇒ 出圈在 x=10 ⇒ t=0.5(实得 ${t1})`);
  /* 斜线、圈心不在原点:(100.5,200.5)→(106.5,208.5) 全长 10,半径 5 ⇒ 走 5 格出圈 ⇒ t=0.5。 */
  const t2 = leashClampT(100.5, 200.5, 106.5, 208.5, 100.5, 200.5, 5);
  ok(near(t2, 0.5), `★ 圈心平移后结果不变(实得 ${t2}):取的是出圈的那个根,不是入圈的那个`);
  /* 穿过圆心走到对面:起点在圈内,较小的根在起点身后(负),较大的根才是出口。 */
  const t3 = leashClampT(-4, 0, 16, 0, 0, 0, 10);
  ok(near(t3, 0.7), `穿过圈心走到对面 ⇒ 出圈在 x=10 ⇒ t=0.7(实得 ${t3})`);
});

test('FND510-3 拴绳:起点已在圈外(limit 被垫到起点离家距离)⇒ 朝外 / 切向冻住,朝里放行,穿过圈心只到对面圈边', () => {
  const limit = 14;                                         /* 调用方:max(拴绳, 起点离家距离) = 14 */
  eq(leashClampT(14, 0, 16, 0, 0, 0, limit), 0, '★ 朝外:一步都不许更远(t=0,不是 1,也不是瞬移)');
  eq(leashClampT(14, 0, 14, 2, 0, 0, limit), 0, '★ 沿切线走:离家变远了一点点,也冻住');
  eq(leashClampT(14, 0, 12, 0, 0, 0, limit), 1, '朝里走(终点离家 12 ≤ 14)⇒ 放行');
  const t = leashClampT(14, 0, -15, 0, 0, 0, limit);
  ok(near(t, 28 / 29), `★ 一路穿过圈心走到对面 ⇒ 停在对面圈边 x=-14 ⇒ t=28/29(实得 ${t}):取较大根`);
});

test('FND510-4 拴绳:随机线段(起点在圈内)⇒ 返回点永不出圈;出圈的那一段里它是「最远的点」', () => {
  const rnd = mulberry32(510);
  const LIMIT = 10;
  let exited = 0;
  for (let i = 0; i < 400; i += 1) {
    const ang = rnd() * 2 * Math.PI;
    const rad = Math.sqrt(rnd()) * 9;
    const sx = rad * Math.cos(ang);
    const sy = rad * Math.sin(ang);
    const ex = (rnd() - 0.5) * 60;
    const ey = (rnd() - 0.5) * 60;
    const t = leashClampT(sx, sy, ex, ey, 0, 0, LIMIT);
    ok(t >= 0 && t <= 1, `[#${i}] t 在 [0,1] 内(实得 ${t})`);
    const d = Math.hypot(sx + (ex - sx) * t, sy + (ey - sy) * t);
    ok(d <= LIMIT + EPS, `★[#${i}] 返回点离家 ${d.toFixed(6)} ≤ 拴绳 ${LIMIT}`);
    if (t < 1) {
      exited += 1;
      ok(d >= LIMIT - 1e-6, `★[#${i}] 停在圈边而不是半路(离家 ${d.toFixed(6)})`);
      const tq = Math.min(1, t + 1e-3);
      const dq = Math.hypot(sx + (ex - sx) * tq, sy + (ey - sy) * tq);
      ok(dq > LIMIT, `★[#${i}] 再往前一点就出圈(${dq.toFixed(6)} > ${LIMIT}):t 是最大的可走比例`);
    }
  }
  ok(exited > 300, `前置:这批随机线段里确实多数出了圈(${exited}/400),判据不是空转`);
});

/* ═════════════════════ 禁入区 ═════════════════════ */

const CENTER = { x: 10, y: 0, r: 3 };
const inCircle = (x: number, y: number): boolean => Math.hypot(x - CENTER.x, y - CENTER.y) <= CENTER.r;

test('FND510-5 禁入区:起点已在区里 ⇒ 1(不瞬移、不冻住);整条线段都在区外 ⇒ 1;没动 ⇒ 1', () => {
  eq(zoneEntryClampT(inCircle, 10, 0, 40, 0), 1, '★ 起点在区里:闸只管「从区外迈进区内」,区内的怪照旧走');
  eq(zoneEntryClampT(inCircle, 0, 20, 20, 20), 1, '整条线段离区很远 ⇒ 1');
  eq(zoneEntryClampT(inCircle, 0, 0, 0, 0), 1, '★ 没动(steps=0):不进循环,直接 1');
});

test('FND510-6 禁入区:从区外迈进去 ⇒ 停在区边之外、离边 ≤ 0.01 格(终点在区里或穿过去都一样)', () => {
  for (const [label, x1] of [['终点在区里', 10], ['整个穿过去', 20]] as const) {
    const t = zoneEntryClampT(inCircle, 0, 0, x1, 0);
    const px = x1 * t;
    ok(!inCircle(px, 0), `★[${label}] 返回点 x=${px.toFixed(4)} 在区外`);
    ok(7 - px < 0.01 && px <= 7, `★[${label}] 停在区边 x=7 的外侧、离边 ${(7 - px).toFixed(4)} 格 < 0.01(半步长的 1/256 量级)`);
  }
  /* 斜着进:从 (3,-4) 朝圆心 (10,0) 走,入区点在离圆心 3 格处。 */
  const t = zoneEntryClampT(inCircle, 3, -4, 10, 0);
  const px = 3 + 7 * t;
  const py = -4 + 4 * t;
  ok(!inCircle(px, py), '斜着进:返回点在区外');
  ok(Math.hypot(px - CENTER.x, py - CENTER.y) - CENTER.r < 0.01, `★ 斜着进:离区边 ${(Math.hypot(px - CENTER.x, py - CENTER.y) - CENTER.r).toFixed(4)} 格 < 0.01`);
});

test('FND510-7 禁入区:随机线段(起点在区外)⇒ 返回点永远不在区里;截住的点就贴在区边', () => {
  const rnd = mulberry32(5100);
  const cx = 50;
  const cy = 50;
  const r = 8;
  const zone = (x: number, y: number): boolean => Math.hypot(x - cx, y - cy) <= r;
  let hits = 0;
  for (let i = 0; i < 1000; i += 1) {
    let sx = rnd() * 100;
    let sy = rnd() * 100;
    while (zone(sx, sy)) { sx = rnd() * 100; sy = rnd() * 100; }
    const ex = rnd() * 100;
    const ey = rnd() * 100;
    const t = zoneEntryClampT(zone, sx, sy, ex, ey);
    const px = sx + (ex - sx) * t;
    const py = sy + (ey - sy) * t;
    ok(t >= 0 && t <= 1, `[#${i}] t 在 [0,1] 内(实得 ${t})`);
    ok(!zone(px, py), `★[#${i}] 返回点在区外`);
    if (t < 1) {
      hits += 1;
      const gap = Math.hypot(px - cx, py - cy) - r;
      ok(gap >= 0 && gap < 0.01, `★[#${i}] 截在区边:离边 ${gap.toFixed(5)} 格(0 ≤ · < 0.01)`);
    }
  }
  ok(hits >= 20, `前置:这批随机线段里至少 20 条真被区截住(${hits}/1000),判据不是空转`);
});

test('FND510-8 禁入区的判定是唯一事实源:矩形区(不是圆)也守得住,函数里没有写死圆', () => {
  const rect = (x: number, y: number): boolean => x >= 20 && x <= 30 && y >= -5 && y <= 5;
  const t = zoneEntryClampT(rect, 0, 0, 40, 0);
  const px = 40 * t;
  ok(!rect(px, 0), `返回点 x=${px.toFixed(4)} 在矩形外`);
  ok(20 - px < 0.01 && px < 20, `★ 停在矩形左边 x=20 的外侧、离边 ${(20 - px).toFixed(4)} 格 < 0.01`);
  eq(zoneEntryClampT(rect, 0, 10, 40, 10), 1, '从矩形上方擦过(y=10 在 [-5,5] 之外)⇒ 1');
});

test('FND510-9 禁入区:比两个采样点还薄的区(宽 0.8)也截得住;短于一个步长的一步迈进区也截得住', () => {
  /* 薄墙 x ∈ [21.1, 21.9]:0.5 格一采样必有一点(21.5)落进去;采样稀了(步长放大)整条线段会从墙上漏过去,
     而「返回点在区外」这种判据对漏过去的线段照样为真,所以必须断言它停在墙的**前面**。 */
  const wall = (x: number, _y: number): boolean => x >= 21.1 && x <= 21.9;
  const t = zoneEntryClampT(wall, 0, 0, 40, 0);
  const px = 40 * t;
  ok(t < 1, `★ 薄墙截住了(t=${t}),没有整条漏过去`);
  ok(!wall(px, 0) && px < 21.1 && 21.1 - px < 0.01, `★ 停在薄墙前 x=21.1 的外侧、离边 ${(21.1 - px).toFixed(4)} 格 < 0.01`);
  /* 一步只有 0.3 格,从区外 (6.9,0) 迈到区内 (7.2,0):步数必须向上取整到 1,向下取整会得到 0 步、循环不进、直接放行。 */
  const t2 = zoneEntryClampT(inCircle, 6.9, 0, 7.2, 0);
  const px2 = 6.9 + 0.3 * t2;
  ok(t2 < 1, `★ 短于一个步长的一步也被截住(t=${t2})`);
  ok(!inCircle(px2, 0) && 7 - px2 < 0.01, `★ 停在区边 x=7 的外侧、离边 ${(7 - px2).toFixed(4)} 格 < 0.01`);
});

report('WS-FND-510');

/**
 * WS-FND-576 · 居民立牌平滑(`stage/npc_glide.ts`)里 WS-FND-223 只用范围不等式、没钉到字面量的部分。
 *
 * 为什么单拎出来测:223 用「60Hz 单帧位移 ≤ 0.15 格」「5 秒后落后 ≤ 1.1 格」这类范围钉 τ,
 * 用 6.1 格 / 5.9 格两个点钉传送阈值;三个导出常量 `NPC_GLIDE_TAU_SEC` / `NPC_GLIDE_TELEPORT_CELLS` /
 * `NPC_GLIDE_SNAP_CELLS` 没有一条套件按名字提到。下面这些改坏 223 抓不到(变异实测,见 cg4_findings.md 第 6 节),玩家屏幕上却会变样:
 *   · τ 小幅改动(0.12 → 0.13)过得了 223(改到 0.2 才红)⇒ 居民拖尾 / 一顿一顿的程度悄悄变了;传送阈值 6 → 6.05 同理(夹在 6.1 / 5.9 两点之间);
 *   · 吸附 / 传送的边界取舍(`<=` 改 `<`、`>` 改 `>=`):223 看不见(SNAP 阈值改成 0.2 或 0 则被 223 的「2 秒后恰好到位」抓到,不在此列);
 *   · 剩余距离用 `|dx| + |dy|` 或 `max(|dx|, |dy|)` 代替 `hypot` ⇒ 斜着走的居民在传送 / 吸附阈值上提前或延后一帧;
 *   · 「坏读数先判、再自愈、再看 dt、再看距离」的顺序被换掉 ⇒ 卡顿帧(dt=0)里居民被传送,或坏目标把立牌毒成 NaN。
 *
 * 守住的是七条语义:
 *   1 三个常量按字面量钉住(0.12 s / 6 格 / 0.01 格);返回的就是传进去的那个对象(热路径不分配)
 *   2 每帧走掉剩余距离的 `1 - exp(-dt / 0.12)`:dt = τ 走 1 - 1/e,dt = τ/2、2τ 同理;x 与 y 按同一比例走(方向不偏)
 *   3 吸附:剩余距离 ≤ 0.01 格(欧氏距离,含斜向)一帧落在目标上,略大于 0.01 格仍是滑
 *   4 传送:剩余距离 > 6 格(欧氏距离,含斜向、含负方向)一帧到位,恰好 6 格仍是滑
 *   5 检查顺序:目标坏 ⇒ 不动(哪怕立牌自己也是坏数);立牌坏 ⇒ 落到目标(哪怕 dt 也是坏数);dt 坏 / 非正 ⇒ 不动(哪怕目标在吸附 / 传送范围)
 *   6 收敛:从 5.9 格外滑过来,逐帧单调靠近、绝不过冲,约 46 帧(0.77 秒)后恰好落在目标上;大帧(100 秒)一步到位
 *   7 阈值上的「恰好等于」:剩余距离恰好 0.01 格吸附(含等号),恰好 6 格仍是滑(从 0 出发,浮点无误差)
 *
 * 读真实导出:全部来自 `stage/npc_glide.ts`;期望值一律是字面量(`1 - 1/e` 等),不从被测模块取。
 *
 * 不钉的东西(钉了就是把实现写成期望):
 *   · 与 boot.ts 的接线(WS-FND-223 的 FND223-6 已钉)。
 *
 * 运行:`tsx tests/WS-FND-576-npc-glide-constants.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  NPC_GLIDE_SNAP_CELLS,
  NPC_GLIDE_TAU_SEC,
  NPC_GLIDE_TELEPORT_CELLS,
  glideNpcInto,
  type NpcShown,
} from '../client/src/stage/npc_glide.ts';

/** 1 - 1/e、1 - e^-0.5、1 - e^-2:字面量,不用 Math.exp 现算(现算等于把被测公式抄了一遍) */
const K_TAU = 0.6321205588285577;
const K_HALF_TAU = 0.3934693402873666;
const K_TWO_TAU = 0.8646647167633873;

const DT = 1 / 60;

function at(x: number, y: number): NpcShown {
  return { x, y };
}

test('FND576-1 三个常量按字面量钉住;返回的就是传进去的那个对象(原地改、不分配)', () => {
  /* 设计档:改它们是设计决定,改的人必须同时改这里(与 WS-FND-166 的 PANEL_ALPHA_MIN 同一做法)。 */
  eq(NPC_GLIDE_TAU_SEC, 0.12, '追赶时间常数 0.12 秒');
  eq(NPC_GLIDE_TELEPORT_CELLS, 6, '传送阈值 6 格');
  eq(NPC_GLIDE_SNAP_CELLS, 0.01, '吸附阈值 0.01 格');

  const shown = at(10, 5);
  ok(glideNpcInto(shown, 11, 5, DT) === shown, '正常滑行返回传入的对象');
  ok(glideNpcInto(shown, Number.NaN, 5, DT) === shown, '坏目标返回传入的对象');
  ok(glideNpcInto(shown, 11, 5, -1) === shown, '坏 dt 返回传入的对象');
  ok(glideNpcInto(shown, shown.x, shown.y, DT) === shown, '已在目标上返回传入的对象');
  ok(glideNpcInto(shown, 100, 100, DT) === shown, '传送返回传入的对象');
  const poisoned = at(Number.NaN, Number.NaN);
  ok(glideNpcInto(poisoned, 3, 4, DT) === poisoned, '自愈返回传入的对象');
});

test('FND576-2 每帧走掉剩余距离的 1 - exp(-dt / 0.12):dt = τ 走 1 - 1/e;τ/2、2τ 同理;x 与 y 同一比例', () => {
  const a = at(10, 5);
  glideNpcInto(a, 11, 5, 0.12);
  near(a.x, 10 + K_TAU, 1e-12, 'dt = 0.12:走掉 1 - 1/e(τ 不是 0.12 就对不上)');
  eq(a.y, 5, 'y 方向无剩余距离 ⇒ y 不动');

  const b = at(10, 5);
  glideNpcInto(b, 11, 5, 0.06);
  near(b.x, 10 + K_HALF_TAU, 1e-12, 'dt = 0.06:走掉 1 - e^-0.5');

  const c = at(10, 5);
  glideNpcInto(c, 11, 5, 0.24);
  near(c.x, 10 + K_TWO_TAU, 1e-12, 'dt = 0.24:走掉 1 - e^-2');

  /* 斜向:x、y 各走各自剩余距离的同一个比例 ⇒ 方向不偏 */
  const d = at(10, 5);
  glideNpcInto(d, 12, 9, 0.12);
  near(d.x, 10 + 2 * K_TAU, 1e-12, '斜向 x 走 2 × (1 - 1/e)');
  near(d.y, 5 + 4 * K_TAU, 1e-12, '斜向 y 走 4 × (1 - 1/e)');
  near((d.y - 5) / (d.x - 10), 2, 1e-12, '位移方向与到目标的方向一致(斜率 4/2 = 2)');

  /* 四个象限 + 负方向:各自朝目标走,比例相同 */
  const cases: Array<[number, number]> = [[3, 2], [-3, 2], [3, -2], [-3, -2], [0, -4], [-4, 0]];
  for (const [dx, dy] of cases) {
    const s = at(20, 30);
    glideNpcInto(s, 20 + dx, 30 + dy, 0.12);
    near(s.x - 20, dx * K_TAU, 1e-12, `目标偏移 (${dx},${dy}):x 走 ${dx} × K`);
    near(s.y - 30, dy * K_TAU, 1e-12, `目标偏移 (${dx},${dy}):y 走 ${dy} × K`);
  }
});

test('FND576-3 吸附:欧氏剩余距离 ≤ 0.01 格一帧落在目标上;略大于 0.01 格仍是滑(轴向与斜向、正负方向)', () => {
  const snapCases: Array<[number, number, string]> = [
    [0.0099, 0, '轴向 0.0099'], [-0.0099, 0, '轴向 -0.0099'], [0, 0.0099, 'y 轴向 0.0099'], [0, -0.0099, 'y 轴向 -0.0099'],
    [0.007, 0.007, '斜向 (0.007,0.007) 欧氏 0.0099'], [-0.007, 0.007, '斜向 (-0.007,0.007)'],
    [0.0001, 0, '轴向 0.0001'],
  ];
  for (const [dx, dy, tag] of snapCases) {
    const s = at(10, 5);
    glideNpcInto(s, 10 + dx, 5 + dy, DT);
    eq([s.x, s.y], [10 + dx, 5 + dy], `${tag} ⇒ 一帧落在目标上`);
  }
  const glideCases: Array<[number, number, string]> = [
    [0.0101, 0, '轴向 0.0101'], [-0.0101, 0, '轴向 -0.0101'], [0, 0.0101, 'y 轴向 0.0101'], [0, -0.0101, 'y 轴向 -0.0101'],
    [0.0075, 0.0075, '斜向 (0.0075,0.0075) 欧氏 0.0106(曼哈顿 0.015)'], [-0.0075, -0.0075, '斜向 (-0.0075,-0.0075)'],
    [0.02, 0, '轴向 0.02'],
  ];
  for (const [dx, dy, tag] of glideCases) {
    const s = at(10, 5);
    glideNpcInto(s, 10 + dx, 5 + dy, DT);
    ok(!(s.x === 10 + dx && s.y === 5 + dy), `${tag} ⇒ 不吸附(这一帧只走一小段)`);
    ok(Math.abs(s.x - 10) <= Math.abs(dx) && Math.abs(s.y - 5) <= Math.abs(dy), `${tag} ⇒ 没有过冲`);
    ok(s.x !== 10 || s.y !== 5 || (dx === 0 && dy === 0), `${tag} ⇒ 确实动了`);
  }
});

test('FND576-4 传送:欧氏剩余距离 > 6 格一帧到位;恰好 6 格仍是滑(轴向与斜向、正负方向)', () => {
  const tpCases: Array<[number, number, string]> = [
    [6.001, 0, '轴向 6.001'], [-6.001, 0, '轴向 -6.001'], [0, 6.001, 'y 轴向 6.001'], [0, -6.001, 'y 轴向 -6.001'],
    [4, 4.5, '斜向 (4,4.5) 欧氏 6.02(最大分量只有 4.5)'], [-4, -4.5, '斜向 (-4,-4.5)'], [30, -25, '远距离斜向'],
  ];
  for (const [dx, dy, tag] of tpCases) {
    const s = at(10, 5);
    glideNpcInto(s, 10 + dx, 5 + dy, DT);
    eq([s.x, s.y], [10 + dx, 5 + dy], `${tag} ⇒ 一帧到位`);
  }
  const slideCases: Array<[number, number, string]> = [
    [6, 0, '轴向恰好 6'], [-6, 0, '轴向恰好 -6'], [0, 6, 'y 轴向恰好 6'], [5.999, 0, '轴向 5.999'],
    [3.5, 4.5, '斜向 (3.5,4.5) 欧氏 5.70(曼哈顿 8,会被误判成传送)'], [-3.5, -4.5, '斜向 (-3.5,-4.5)'],
    [3, 4, '斜向 (3,4) 欧氏 5(3-4-5)'],
  ];
  for (const [dx, dy, tag] of slideCases) {
    const s = at(10, 5);
    glideNpcInto(s, 10 + dx, 5 + dy, DT);
    ok(!(s.x === 10 + dx && s.y === 5 + dy), `${tag} ⇒ 仍是滑(不传送)`);
    ok(Math.abs(s.x - 10) <= Math.abs(dx) && Math.abs(s.y - 5) <= Math.abs(dy), `${tag} ⇒ 没有过冲`);
    ok(s.x !== 10 || dx === 0, `${tag} ⇒ x 方向确实动了`);
    ok(s.y !== 5 || dy === 0, `${tag} ⇒ y 方向确实动了`);
  }
});

test('FND576-5 检查顺序:目标坏 ⇒ 不动;立牌坏 ⇒ 落到目标;dt 坏 / 非正 ⇒ 不动(哪怕目标在吸附 / 传送范围)', () => {
  const nan = Number.NaN;
  const inf = Number.POSITIVE_INFINITY;

  /* 目标坏优先于一切:立牌自己也是坏数时,不能「自愈」到一个坏目标上 */
  for (const [tx, ty] of [[nan, 5], [5, nan], [inf, 5], [5, -inf], [nan, nan]] as const) {
    const s = at(nan, 7);
    glideNpcInto(s, tx, ty, DT);
    eq([s.x, s.y], [nan, 7], `立牌是坏数、目标 (${tx},${ty}) 也是坏数 ⇒ 立牌原样不动(没有把 NaN 当成目标写回)`);
  }

  /* 立牌坏、目标好:落到目标,x 或 y 任一坏都整体落位;dt 是坏数也要落(自愈在 dt 检查之前) */
  const heal: Array<[number, number]> = [[nan, 5], [10, nan], [inf, 5], [10, -inf], [nan, nan]];
  for (const [sx, sy] of heal) {
    for (const dt of [DT, nan, 0, -1, inf]) {
      const s = at(sx, sy);
      glideNpcInto(s, 11.5, 6.5, dt);
      eq([s.x, s.y], [11.5, 6.5], `立牌 (${sx},${sy}) dt=${dt} ⇒ 自愈到目标 (11.5,6.5)`);
    }
  }
  /* 自愈不分距离:目标远在 100 格外也直接落位,不被「传送」之外的逻辑拦住 */
  const farHeal = at(nan, nan);
  glideNpcInto(farHeal, 100, -100, DT);
  eq([farHeal.x, farHeal.y], [100, -100], '自愈到远处目标');

  /* dt 坏或非正:不动 —— 哪怕目标在传送范围(卡顿帧里不许把居民传送过去),哪怕目标在吸附范围 */
  for (const dt of [nan, 0, -0, -0.5, -inf, inf]) {
    const far = at(10, 5);
    glideNpcInto(far, 40, 5, dt);
    eq([far.x, far.y], [10, 5], `dt=${dt}:目标在 30 格外也不传送`);
    const near1 = at(10, 5);
    glideNpcInto(near1, 10.005, 5, dt);
    eq([near1.x, near1.y], [10, 5], `dt=${dt}:目标在吸附范围内也不吸附`);
    const mid = at(10, 5);
    glideNpcInto(mid, 12, 5, dt);
    eq([mid.x, mid.y], [10, 5], `dt=${dt}:普通目标也不动`);
  }
});

test('FND576-6 收敛:从 5.9 格外滑过来逐帧单调靠近、不过冲,约 46 帧后恰好落在目标上;大帧一步到位', () => {
  const s = at(10, 5);
  const target = { x: 13.54, y: 9.72 }; /* 欧氏距离 sqrt(3.54² + 4.72²) = 5.9 */
  let prev = Math.hypot(target.x - s.x, target.y - s.y);
  near(prev, 5.9, 1e-9, '前提:起点离目标 5.9 格(在传送阈值之内)');
  let landedAt = -1;
  for (let f = 1; f <= 120; f += 1) {
    glideNpcInto(s, target.x, target.y, DT);
    const d = Math.hypot(target.x - s.x, target.y - s.y);
    ok(d <= prev + 1e-12, `第 ${f} 帧:离目标的距离 ${d} 不得大于上一帧 ${prev}(逐帧靠近)`);
    ok(s.x <= target.x + 1e-12 && s.y <= target.y + 1e-12, `第 ${f} 帧:没有过冲`);
    prev = d;
    if (landedAt < 0 && s.x === target.x && s.y === target.y) landedAt = f;
  }
  ok(landedAt >= 40 && landedAt <= 52, `落在目标上的帧数应约 46(τ 与吸附阈值共同决定),实得 ${landedAt}`);
  eq([s.x, s.y], [target.x, target.y], '之后一直恰好在目标上');

  /* 第一帧就走掉 1 - exp(-(1/60)/0.12) 的比例:与「约 46 帧」互相印证 τ */
  const first = at(10, 5);
  glideNpcInto(first, 15, 5, DT);
  near(first.x, 10 + 5 * (1 - Math.exp(-DT / 0.12)), 1e-12, '60Hz 一帧走掉剩余距离的 12.97%(字面公式,常数 0.12 写在这里,不取被测模块的)');
  ok(first.x > 10.6 && first.x < 10.7, `60Hz 一帧 5 格走约 0.648 格,实得 ${first.x - 10}`);

  /* 大帧(切后台回来的 100 秒):在传送阈值内的目标一步到位,且不过冲 */
  const big = at(10, 5);
  glideNpcInto(big, 13, 9, 100);
  eq([big.x, big.y], [13, 9], 'dt = 100 秒:5 格外的目标一步到位');
});

test('FND576-7 阈值上恰好等于:剩余距离恰好 0.01 格 ⇒ 吸附(含等号);恰好 6 格 ⇒ 仍是滑(从原点出发,浮点无误差)', () => {
  const snap = at(0, 0);
  glideNpcInto(snap, 0.01, 0, DT);
  eq([snap.x, snap.y], [0.01, 0], '剩余距离恰好 0.01 ⇒ 一帧落在目标上');
  const snapY = at(0, 0);
  glideNpcInto(snapY, 0, -0.01, DT);
  eq([snapY.x, snapY.y], [0, -0.01], '负方向恰好 0.01 同理');
  const edge = at(0, 0);
  glideNpcInto(edge, 6, 0, DT);
  ok(edge.x > 0 && edge.x < 6, `剩余距离恰好 6 格 ⇒ 仍是滑(这一帧只走一小段),实得 x=${edge.x}`);
  near(edge.x, 6 * (1 - Math.exp(-DT / 0.12)), 1e-12, '且走的比例就是 1 - exp(-dt / 0.12)');
});

report('WS-FND-576');

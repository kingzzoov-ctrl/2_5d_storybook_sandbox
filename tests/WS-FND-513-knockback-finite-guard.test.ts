/**
 * WS-FND-513 · `knockbackDirection` 的有限性守卫:Infinity / -Infinity / NaN 都不许外泄成「方向」。
 *
 * 为什么单拎出来测:守卫原先写成 `!(len > 0)`,它只把 NaN 挡成「没有方向」;`Math.hypot` 遇到任一 ±Infinity
 * 返回 Infinity,`Infinity > 0` 为真,于是守卫放行,返回 `len = Infinity`、`dirX = dx / Infinity` 或 `Infinity / Infinity = NaN`。
 * `hitKnockbackOf` 只看 `dir.len === 0`,Infinity 不等于 0,于是返回 `applied: true、cells: 1、dirX: NaN`,
 * 调用方(`world_sim.ts` 的两处)据此把一个 NaN 位移写进受击者,下一帧位置变 NaN。
 * WS-FND-512 的 FND512-2 只钉了 NaN,注释里明说 Infinity 没钉;本套件补上,基线上红、修后绿。
 *
 * | 判据 | 守的是 | 改坏会怎样 |
 * | :-- | :-- | :-- |
 * | FND513-1 | 终点 / 起点是 ±Infinity、Infinity 与自身相减得 NaN、有限坐标相减溢出:len 0、方向零 | 守卫退回 `!(len > 0)` ⇒ 红 |
 * | FND513-2 | NaN 仍然挡得住(与 512 同口径,这里再钉一遍,防修成只挡 Infinity) | 只挡 Infinity ⇒ 红 |
 * | FND513-3 | 有限重合点:len 0、方向零,不编造方向 | 重合改成默认朝某方向 ⇒ 红 |
 * | FND513-4 | 正常方向:单位向量、len = 距离、远离攻击者;守卫没有误伤大坐标与极小位移 | 守卫写成 `len > 1` 之类 ⇒ 红 |
 * | FND513-5 | `hitKnockbackOf` 经它的输出:非有限几何 ⇒ applied false、cells 0、dirX / dirY 为 0 | 返回 applied 真或 NaN 方向 ⇒ 红 |
 * | FND513-6 | `hitKnockbackOf` 对任何几何输入,输出的 cells / dirX / dirY 恒有限 | 任一出口漏非有限 ⇒ 红 |
 *
 * 运行:`tsx tests/WS-FND-513-knockback-finite-guard.test.ts`(Node 22 不能直接跑 .ts;本机带 tsx 的 NODE_OPTIONS,见任务书 §3)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { hitKnockbackOf, knockbackDirection } from '../server/src/combat/damage.ts';

const INF = Number.POSITIVE_INFINITY;
const NINF = Number.NEGATIVE_INFINITY;
const HUGE = 1.7e308;

/** 一组「几何上没有方向」的输入;每项 [标签, fromX, fromY, toX, toY]。 */
const NO_DIRECTION: ReadonlyArray<readonly [string, number, number, number, number]> = [
  ['终点 X = +Infinity', 0, 0, INF, 1],
  ['终点 Y = -Infinity', 0, 0, 1, NINF],
  ['起点 X = -Infinity', NINF, 0, 1, 1],
  ['起点 Y = +Infinity', 0, INF, 1, 1],
  ['两端同为 +Infinity(相减得 NaN)', INF, 0, INF, 0],
  ['Infinity 与 NaN 并存', INF, Number.NaN, 0, 0],
  ['有限坐标相减溢出为 Infinity', -HUGE, 0, HUGE, 0],
];

const isZeroDir = (r: { dirX: number; dirY: number; len: number }): boolean =>
  Object.is(r.len, 0) && Object.is(r.dirX, 0) && Object.is(r.dirY, 0);

test('FND513-1 ★ knockbackDirection:±Infinity / 相减得 NaN / 有限溢出 ⇒ 没有方向(len 0、方向零)', () => {
  for (const [label, fx, fy, tx, ty] of NO_DIRECTION) {
    const r = knockbackDirection(fx, fy, tx, ty);
    ok(isZeroDir(r), `★[${label}] 必须是 {dirX:0, dirY:0, len:0};实得 ${JSON.stringify({ dirX: String(r.dirX), dirY: String(r.dirY), len: String(r.len) })}`);
  }
});

test('FND513-2 knockbackDirection:NaN 仍然挡得住(防修成只挡 Infinity)', () => {
  for (const [label, fx, fy, tx, ty] of [
    ['NaN 终点 X', 0, 0, Number.NaN, 1],
    ['NaN 终点 Y', 0, 0, 1, Number.NaN],
    ['NaN 起点 X', Number.NaN, 0, 1, 1],
    ['NaN 起点 Y', 0, Number.NaN, 1, 1],
    ['全 NaN', Number.NaN, Number.NaN, Number.NaN, Number.NaN],
  ] as const) {
    const r = knockbackDirection(fx, fy, tx, ty);
    ok(isZeroDir(r), `★[${label}] 必须是 {0,0,0};实得 ${JSON.stringify({ dirX: String(r.dirX), dirY: String(r.dirY), len: String(r.len) })}`);
  }
});

test('FND513-3 knockbackDirection:有限重合点 ⇒ len 0、方向零(不编造方向);-0 与 +0 视为重合', () => {
  for (const [label, p] of [['原点', [0, 0]], ['一般点', [7, -3]], ['远点', [1e9, -1e9]], ['正负零', [-0, 0]]] as const) {
    const r = knockbackDirection(p[0], p[1], p[0] === 0 ? 0 : p[0], p[1]);
    ok(isZeroDir(r), `★[${label}] 重合 ⇒ {0,0,0};实得 ${JSON.stringify({ dirX: String(r.dirX), dirY: String(r.dirY), len: String(r.len) })}`);
  }
});

test('FND513-4 knockbackDirection:正常方向不被守卫误伤(单位向量、len = 距离、远离攻击者;大坐标与极小位移也通过)', () => {
  const a = knockbackDirection(0, 0, 3, 4);
  eq([a.dirX, a.dirY, a.len], [0.6, 0.8, 5], '★ (0,0)→(3,4)');
  const b = knockbackDirection(5, 5, 2, 9);
  eq([b.dirX, b.dirY, b.len], [-0.6, 0.8, 5], '★ 攻击者在 (5,5)、受击者在 (2,9):向左上推');
  const far = knockbackDirection(1e12, 1e12, 1e12 + 3, 1e12 + 4);
  ok(far.len > 0 && Number.isFinite(far.dirX) && Number.isFinite(far.dirY), `★ 大坐标:方向有限且 len>0,实得 ${far.dirX} / ${far.dirY} / ${far.len}`);
  const tiny = knockbackDirection(0, 0, 1e-12, 0);
  eq([tiny.dirX, tiny.dirY], [1, 0], '★ 极小但非零的位移仍是单位方向(守卫不能卡 len > 某个阈值)');
  ok(Math.abs(tiny.len - 1e-12) < 1e-24, `极小位移的 len 保持原值,实得 ${tiny.len}`);
});

test('FND513-5 ★ hitKnockbackOf 经它:非有限 / 溢出几何 ⇒ applied false、cells 0、方向零(修前:applied 真、cells 1、dirX NaN)', () => {
  for (const [label, fx, fy, tx, ty] of NO_DIRECTION) {
    const p = hitKnockbackOf({ damage: 20, targetMass: 1, fromX: fx, fromY: fy, toX: tx, toY: ty });
    eq(p.applied, false, `★[${label}] applied 必须为假`);
    eq(p.cells, 0, `★[${label}] cells 必须为 0(零副作用)`);
    ok(Object.is(p.dirX, 0) && Object.is(p.dirY, 0), `★[${label}] 方向必须清零;实得 dirX=${String(p.dirX)} dirY=${String(p.dirY)}`);
  }
  const ok20 = hitKnockbackOf({ damage: 20, targetMass: 1, fromX: 0, fromY: 0, toX: 3, toY: 4 });
  eq([ok20.applied, ok20.cells, ok20.dirX, ok20.dirY], [true, 1, 0.6, 0.8], '★ 正常输入:20 点伤害恰 1 格、方向 (0.6, 0.8)');
});

test('FND513-6 hitKnockbackOf:任何几何输入(含 ±Infinity / NaN / 溢出),输出的 cells / dirX / dirY 恒有限', () => {
  const vals = [0, 1, -1, 3.5, 1e-12, 1e12, HUGE, -HUGE, INF, NINF, Number.NaN];
  let bad = '';
  let n = 0;
  for (const fx of vals) for (const fy of vals) for (const tx of vals) for (const ty of [0, 2, INF, NINF, Number.NaN, HUGE]) {
    n += 1;
    const p = hitKnockbackOf({ damage: 20, targetMass: 1, fromX: fx, fromY: fy, toX: tx, toY: ty });
    if (!Number.isFinite(p.cells) || !Number.isFinite(p.dirX) || !Number.isFinite(p.dirY)) {
      bad ||= `(${fx},${fy})→(${tx},${ty}) 输出 cells=${p.cells} dirX=${p.dirX} dirY=${p.dirY} applied=${p.applied}`;
    }
    if (p.applied && !(Math.abs(Math.hypot(p.dirX, p.dirY) - 1) < 1e-9)) {
      bad ||= `(${fx},${fy})→(${tx},${ty}) applied 却不是单位方向:${p.dirX},${p.dirY}`;
    }
  }
  ok(n > 1000, `前置:枚举了 ${n} 组输入`);
  eq(bad, '', `★ 全部输出有限且 applied 时必为单位向量(首个违例:${bad || '无'})`);
});

report('WS-FND-513');

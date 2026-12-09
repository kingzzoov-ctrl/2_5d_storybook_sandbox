/**
 * WS-FND-645 · 自适应渲染分辨率(`stage/adaptive_quality.ts`)里 WS-FND-199 只用「取自被测常量」或单点带过的部分。
 *
 * 为什么单拎出来测:199 的期望值有两处取自被测实现 ——
 *   · 199-2 用 `LOW_FPS` / `LOW_FPS - 0.1` 当输入与期望 ⇒ 常量被改成 31 或 29 时断言仍真,阈值 30 没人按字面量钉;
 *   · 199-3 的期望是 `[...PIXEL_RATIO_STEPS]` ⇒ 表里 1.25 被改成 1.3、或哪一档被删,这条同步变真。
 * 另外 199 没碰的边界(下面逐条是改坏 199 抓不到、玩家屏幕上却会变样的地方):
 *   · 容差 `1e-9` 两侧:挂在档位上方一丁点(1.5 + 5e-10)算「就在 1.5 档」⇒ 该降到 1.25;
 *   · 起点在两档之间或高于顶档(dpr=3 → 2、1.3 → 1.25、1.1 → 1)与低于底档(0.9 不被抬升);
 *   · 非顶档遇好帧也不动档位(199-3 只在底档验过「不升」);
 *   · 「低 → 好 → 低」不连续就不降;坏读数夹在两个低帧之间既不打断也不累计;
 *   · 底档降不动时 `lowStreak` 仍清零(否则面板里的连续低帧数在底档永远涨上去)。
 *
 * 守住的是八条语义:
 *   1 三个常量与档位表按字面量钉住(表 `[2, 1.5, 1.25, 1]`、30 FPS、2 个窗口)
 *   2 每一档降一次的去向(2 → 1.5 → 1.25 → 1 → 1),降档后连续计数清零
 *   3 阈值边界:30 不算卡、30.000001 不算卡、29.999999 算卡;0.001 是低帧而不是「后台」
 *   4 坏读数(-Infinity / -0 / 小负数 / 0)在任意档位、任意累计下原样返回
 *   5 起点不在档位上的去向表(逐项字面量)与 `1e-9` 容差两侧
 *   6 连续性:低 → 好 → 低 不降;坏读数夹在中间不打断也不累计;降档后重新数两个窗口
 *   7 一路低帧的完整轨迹(含底档的计数来回 0 / 1)与「低好交替」永不降档
 *   8 返回的是新对象、只有 `ratio` 与 `lowStreak` 两个字段;调用不改档位表
 *
 * 读真实导出:全部来自 `stage/adaptive_quality.ts`;期望值一律是字面量,不从被测模块取。
 *
 * 不钉的东西(钉了就是把实现写成期望):
 *   · 与 boot.ts 的接线(WS-FND-199 的 FND199-6 已钉);
 *   · 契约外输入(`current` 为 NaN、`lowStreak` 为 NaN / 负数):boot 里像素比恒为有限正数、连续计数从 0 起步,
 *     这些只在 findings 里记了读数,不进判据。
 *
 * 运行:`tsx tests/WS-FND-645-adaptive-quality-edges.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { PIXEL_RATIO_STEPS, LOW_FPS, LOW_WINDOWS, adaptPixelRatio } from '../client/src/stage/adaptive_quality.ts';

/** 把一串帧率依次喂进去,返回每一步的 [ratio, lowStreak](沿用上一步的输出当下一步输入)。 */
function run(start: number, fpsList: readonly number[], streak0 = 0): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let r = start;
  let s = streak0;
  for (const f of fpsList) {
    const n = adaptPixelRatio(r, f, s);
    r = n.ratio;
    s = n.lowStreak;
    out.push([r, s]);
  }
  return out;
}

/** 再差一个低帧窗口就降档:输入连续计数 1(= LOW_WINDOWS - 1,由 FND645-1 钉住)。 */
function dropFrom(ratio: number): number {
  return adaptPixelRatio(ratio, 10, 1).ratio;
}

test('FND645-1 三个常量与档位表按字面量钉住(不取自被测实现)', () => {
  /* 设计档:改它们是设计决定,改的人必须同时改这里(与 WS-FND-166 的 PANEL_ALPHA_MIN 同一做法)。 */
  eq([...PIXEL_RATIO_STEPS], [2, 1.5, 1.25, 1], '档位表 2 → 1.5 → 1.25 → 1(从高到低)');
  eq(LOW_FPS, 30, '低于 30 FPS 算卡');
  eq(LOW_WINDOWS, 2, '连续 2 个统计窗口才降档');
});

test('FND645-2 每一档降一次的去向(逐档字面量);降档那一步连续计数清零', () => {
  eq(adaptPixelRatio(2, 10, 1), { ratio: 1.5, lowStreak: 0 }, '2 → 1.5');
  eq(adaptPixelRatio(1.5, 10, 1), { ratio: 1.25, lowStreak: 0 }, '1.5 → 1.25');
  eq(adaptPixelRatio(1.25, 10, 1), { ratio: 1, lowStreak: 0 }, '1.25 → 1');
  eq(adaptPixelRatio(1, 10, 1), { ratio: 1, lowStreak: 0 }, '1 已是底档:不动,计数仍清零');
  /* 连续计数不止 1 进来也是同一结果:`streak < LOW_WINDOWS` 的边界 —— 2 与 5 都已够数 */
  eq(adaptPixelRatio(2, 10, 2), { ratio: 1.5, lowStreak: 0 }, '计数 2 进来 ⇒ 立即降');
  eq(adaptPixelRatio(2, 10, 5), { ratio: 1.5, lowStreak: 0 }, '计数 5 进来 ⇒ 立即降(一次只降一档)');
  /* 计数 0 进来只累计到 1,不降 */
  eq(adaptPixelRatio(1.5, 10, 0), { ratio: 1.5, lowStreak: 1 }, '计数 0 → 1,不降');
});

test('FND645-3 阈值边界:恰在 30 上不算卡;差一点算卡;0.001 是低帧不是后台', () => {
  eq(adaptPixelRatio(2, 30, 1), { ratio: 2, lowStreak: 0 }, '恰好 30 ⇒ 好帧,清零');
  eq(adaptPixelRatio(2, 30.000001, 1), { ratio: 2, lowStreak: 0 }, '30.000001 ⇒ 好帧');
  eq(adaptPixelRatio(2, 29.999999, 1), { ratio: 1.5, lowStreak: 0 }, '29.999999 ⇒ 算卡,第二个低窗口降档');
  eq(adaptPixelRatio(2, 29.999999, 0), { ratio: 2, lowStreak: 1 }, '29.999999 ⇒ 算卡,第一个低窗口累计');
  eq(adaptPixelRatio(2, 0.001, 1), { ratio: 1.5, lowStreak: 0 }, '0.001 > 0 ⇒ 是真的卡,不是后台/没统计出来');
  eq(adaptPixelRatio(2, 29.5, 1).ratio, 1.5, '29.5 算卡(挡住「阈值被改成 29」)');
  eq(adaptPixelRatio(2, 30.5, 1).lowStreak, 0, '30.5 不算卡(挡住「阈值被改成 31」)');
});

test('FND645-4 坏读数(≤ 0 或非有限)在任意档位、任意累计下原样返回', () => {
  /* 199-5 只用 ratio=2 / streak=1 验了 0、-1、NaN、+Infinity;这里补 -Infinity、-0、小负数,并换档位与累计 */
  const bads = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, Number.NaN, 0, -0, -1, -0.001];
  for (const f of bads) {
    for (const [r, s] of [[2, 0], [1.5, 1], [1.25, 5], [1, 0]] as const) {
      eq(adaptPixelRatio(r, f, s), { ratio: r, lowStreak: s }, `fps=${String(f)} ratio=${r} streak=${s}`);
    }
  }
});

test('FND645-5 起点不在档位上的去向表;`1e-9` 容差两侧', () => {
  /* 从 `fps=10、计数 1` 进来(会降档),列「当前像素比 → 降后」。推导:取表里第一个 < 当前 - 1e-9 的档。 */
  const table: ReadonlyArray<readonly [number, number]> = [
    [3, 2], // dpr=3 没被夹时:一步到顶档 2,不是 1.5
    [2.5, 2],
    [2, 1.5],
    [1.9, 1.5],
    [1.75, 1.5],
    [1.5, 1.25],
    [1.4, 1.25],
    [1.3, 1.25],
    [1.25, 1],
    [1.1, 1],
    [1, 1], // 底档
    [0.9, 0.9], // 低于底档:没有更低的档,原样(不被抬升到 1)
    [0.5, 0.5],
  ];
  for (const [from, to] of table) {
    eq(dropFrom(from), to, `${from} → ${to}`);
  }

  /* 容差:当前比某档高不到 1e-9 ⇒ 仍算「站在那一档」⇒ 该降到再下一档。
     1.5 + 5e-10 - 1e-9 = 1.4999999995 < 1.5 不成立 ⇒ 1.5 不算更低 ⇒ 取 1.25。 */
  eq(dropFrom(1.5 + 5e-10), 1.25, '1.5 + 5e-10 仍算站在 1.5 档 ⇒ 1.25');
  eq(dropFrom(1.5 - 5e-10), 1.25, '1.5 - 5e-10 仍算站在 1.5 档 ⇒ 1.25');
  /* 比某档高出 2e-9(超过容差):1.5 + 2e-9 - 1e-9 = 1.500000001 > 1.5 ⇒ 1.5 算更低 ⇒ 落到 1.5。 */
  eq(dropFrom(1.5 + 2e-9), 1.5, '1.5 + 2e-9 已不算站在 1.5 档 ⇒ 吸到 1.5');
  /* 恰在容差线上:current = 档位 + 1e-9 时,current - 1e-9 在浮点上恰等于该档位(node 实测
     (1.5+1e-9)-1e-9 === 1.5、(1.25+1e-9)-1e-9 === 1.25、(2+1e-9)-1e-9 === 2、(1+1e-9)-1e-9 === 1 均为 true)。
     取档用严格小于:该档位 < 该档位 为假 ⇒ 这一档不算更低 ⇒ 取再下一档。改成 `<=` 就会吸到该档位本身。 */
  eq(dropFrom(1.5 + 1e-9), 1.25, '1.5 + 1e-9 恰在容差线上 ⇒ 1.5 不算更低(严格小于)⇒ 1.25');
  eq(dropFrom(2 + 1e-9), 1.5, '2 + 1e-9 恰在容差线上 ⇒ 2 不算更低 ⇒ 1.5');
  eq(dropFrom(1.25 + 1e-9), 1, '1.25 + 1e-9 恰在容差线上 ⇒ 1.25 不算更低 ⇒ 1');
  eq(dropFrom(1 + 1e-9), 1 + 1e-9, '1 + 1e-9 恰在容差线上 ⇒ 1 不算更低 ⇒ 没有更低的档 ⇒ 原样');
  /* 底档上方的小偏差:1 + 1e-10 在容差内 ⇒ 没有更低的档 ⇒ 原样;1 + 1e-8 超出 ⇒ 落到 1 */
  eq(dropFrom(1 + 1e-10), 1 + 1e-10, '1 + 1e-10 站在底档 ⇒ 原样');
  eq(dropFrom(1 + 1e-8), 1, '1 + 1e-8 已不算站在底档 ⇒ 吸到 1');
});

test('FND645-6 好帧不改档位(各档);降档之后重新数两个窗口', () => {
  for (const r of [2, 1.5, 1.25, 1]) {
    eq(adaptPixelRatio(r, 60, 1), { ratio: r, lowStreak: 0 }, `${r} 档遇 60 FPS ⇒ 不动,清零`);
    eq(adaptPixelRatio(r, 30, 0), { ratio: r, lowStreak: 0 }, `${r} 档遇恰好 30 ⇒ 不动`);
  }
  /* 降档后计数清零,下一个低窗口只累计:10,10 → 降;再 10 → 只累计;再 10 → 再降 */
  eq(run(2, [10, 10, 10, 10]), [[2, 1], [1.5, 0], [1.5, 1], [1.25, 0]], '每降一档都要重新凑够两个低窗口');
  /* 降档后来一个好帧:计数仍是 0(不是负数),下一个低窗口从 1 数起 */
  eq(run(2, [10, 10, 60, 10, 10]), [[2, 1], [1.5, 0], [1.5, 0], [1.5, 1], [1.25, 0]], '降档后插一个好帧不影响重新计数');
});

test('FND645-7 连续性:低 → 好 → 低 不降;坏读数夹在中间既不打断也不累计', () => {
  eq(run(2, [10, 60, 10]), [[2, 1], [2, 0], [2, 1]], '低 → 好 → 低:好帧把计数清零,第二个低帧只算第一个');
  eq(run(2, [10, 60, 10, 60, 10, 60, 10, 60]),
    [[2, 1], [2, 0], [2, 1], [2, 0], [2, 1], [2, 0], [2, 1], [2, 0]], '低好交替永远凑不够两个 ⇒ 一直不降');
  /* 后台 / 没统计出来的窗口(0、NaN、-Infinity)夹在两个低窗口之间:计数停在 1,不清零也不 +1 ⇒ 下一个低窗口刚好凑够 */
  eq(run(2, [10, Number.NaN, 0, Number.NEGATIVE_INFINITY, 10]),
    [[2, 1], [2, 1], [2, 1], [2, 1], [1.5, 0]], '坏读数既不打断(不清零)也不累计(不 +1)');
  /* 一次没累计过就来坏读数:仍是 0 */
  eq(run(2, [Number.NaN, 0]), [[2, 0], [2, 0]], '没累计时坏读数停在 0');
});

test('FND645-8 一路低帧的完整轨迹(含底档计数 0 / 1 来回);低帧过后帧率恢复也不升回去', () => {
  /* 推导:每两个低窗口降一档;到 1 后 `find` 找不到更低的档,只清零不动 */
  eq(run(2, [10, 10, 10, 10, 10, 10, 10, 10, 10]),
    [[2, 1], [1.5, 0], [1.5, 1], [1.25, 0], [1.25, 1], [1, 0], [1, 1], [1, 0], [1, 1]],
    '2 → 1.5 → 1.25 → 1,到底后计数在 0 / 1 之间来回,像素比停在 1');
  /* 降到 1.25 后帧率恢复到 120:不升回 1.5 或 2 */
  eq(run(2, [10, 10, 10, 10, 120, 120, 120]),
    [[2, 1], [1.5, 0], [1.5, 1], [1.25, 0], [1.25, 0], [1.25, 0], [1.25, 0]], '只降不升');
});

test('FND645-9 返回新对象、只有 ratio / lowStreak 两个字段;调用不改档位表', () => {
  const a = adaptPixelRatio(2, 60, 0);
  const b = adaptPixelRatio(2, 60, 0);
  ok(a !== b, '每次调用返回新对象(不共享模块级对象)');
  eq(Object.keys(a).sort(), ['lowStreak', 'ratio'], '字段恰为 ratio 与 lowStreak');
  a.lowStreak = 99;
  eq(adaptPixelRatio(2, 60, 0), { ratio: 2, lowStreak: 0 }, '改了上一次的返回值,不影响下一次');
  for (let i = 0; i < 30; i += 1) adaptPixelRatio(2, 10, i % 3);
  eq([...PIXEL_RATIO_STEPS], [2, 1.5, 1.25, 1], '调用若干次后档位表不变');
});

report('WS-FND-645');

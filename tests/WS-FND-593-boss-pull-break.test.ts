/**
 * WS-FND-593 · Boss 破防「合力拽出」`pullBreakReady`:单人拉力封顶 / 负值 / 非数字、人数先于合力、阈值边界、数组长度不齐。
 *
 * 为什么单拎出来测:WS-05 的 W5-26 只钉了「2 人合力 2.0 成立 / 1 人 too_few / 4 人成立 / 5 人 too_many / 未挂稳不算 /
 * [0.5, 0.5] force_low」几个整数点,`PULL_FORCE_PER_PLAYER`(单人封顶 1.0)、`PULL_MAX_PLAYERS`、
 * `PULL_FORCE_THRESHOLD` 没有按名字提到,封顶 / 负值 / 非数字 / 长度不齐也没有断言。
 * 它错了玩家屏幕上看到的就是 Boss 战的关键门开错:
 *   - 单人拉力不封顶 ⇒ 一个人拉 5.0 就等于两人合力,「2~4 人合力拽出」的协作被一个人架空;
 *   - 负值不记 0 ⇒ 反向发力的人把合力拉低(或拉高),门判反;
 *   - 非数字(未发力的玩家上报 NaN / undefined)让合力变成 NaN,而 `NaN < 2.0` 为假,`force_low` 被绕过 ⇒
 *     法老蝎在没有人真正发力时被「拽出沙面」(读码 + 探针见 cg3_findings 第 36、37 节;修前 `[NaN, 1]` 返回 ok:true);
 *   - 人数 / 合力两个判定的先后次序错 ⇒ 面板上提示「合力不足」而真正原因是人太多 / 人太少。
 *
 * 守住的是七条语义:
 *   1. 四个常量的值:人数 2~4、单人封顶 1.0、合力阈值 2.0;
 *   2. 单人拉力夹到 [0, 1.0]:超量封顶、负值与 -Infinity 记 0、Infinity 封顶;
 *   3. 非数字(NaN / undefined)记 0 且**仍计入人数**(已挂稳且共线、只是没出力),合力永远是有限数;
 *   4. 判定次序:too_few → too_many → force_low → pulled_out;too_many 时合力照常累计;
 *   5. 阈值边界:恰好 2.0 成立、差 1e-9 不成立,3 / 4 人的合力口径同上;
 *   6. 只统计「挂稳 且 共线」的下标;三个数组长度不齐时只算三者都有值的下标,多出来的尾巴不算;
 *   7. 随机性质:人数恰为合格下标数、合力有限且在 [0, 人数 × 封顶] 内、ok ⇔「人数合格 且 合力 ≥ 阈值」、
 *      reason 与 (人数, 合力) 一一对应、增大任一合法拉力不会让成立变成不成立;入参不被改写。
 *
 * 不钉的:`CRAB_UNCONTROLLED_DISTANCE` / `CRAB_SHATTER_SPEED` 的边界 WS-05:519-535 已用字面数字钉过;
 * `PULL_COOP_WINDOW_SEC` / `WHALE_CRYSTAL_WINDOW_SEC` 全仓零读取:它们是留给「构造破防输入的调用方」的契约参数,
 * `pullBreakReady` / `whaleBreakReady` 本身不读窗口秒数(原因写在 `breaks.ts` 两个常量的定义处注释),钉值没有行为意义。
 *
 * 运行:`tsx tests/WS-FND-593-boss-pull-break.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  PULL_FORCE_PER_PLAYER,
  PULL_FORCE_THRESHOLD,
  PULL_MAX_PLAYERS,
  PULL_MIN_PLAYERS,
  pullBreakReady,
  type PullInput,
} from '../server/src/bosses/breaks.ts';

const all = (n: number): boolean[] => Array.from({ length: n }, () => true);

/** 缺省 `anchored` / `aligned` 全真(每个人都挂稳且共线)。 */
function pull(forces: readonly number[], anchored?: readonly boolean[], aligned?: readonly boolean[]) {
  return pullBreakReady({
    forces,
    anchored: anchored ?? all(forces.length),
    aligned: aligned ?? all(forces.length),
  });
}

const NAN = Number.NaN;
const UNDEF = undefined as unknown as number;

/* ─────────────────────────── 1 常量 ─────────────────────────── */

test('FND593-1 ★ 四个常量:人数 2~4、单人封顶 1.0、合力阈值 2.0;阈值恰好等于最少人数 × 单人封顶', () => {
  eq(PULL_MIN_PLAYERS, 2, '最少 2 人(单人拽不出来)');
  eq(PULL_MAX_PLAYERS, 4, '最多 4 人(手册:2~4 名玩家同时抛出飞索)');
  near(PULL_FORCE_PER_PLAYER, 1.0, 1e-12, '单人有效拉力封顶 1.0');
  near(PULL_FORCE_THRESHOLD, 2.0, 1e-12, '合力阈值 2.0');
  near(PULL_FORCE_THRESHOLD, PULL_MIN_PLAYERS * PULL_FORCE_PER_PLAYER, 1e-12,
    '★ 阈值 = 最少人数 × 单人封顶:两个人必须都拉满才拽得出来(封顶是协作的前提)');
});

/* ─────────────────────────── 2 封顶 / 负值 ─────────────────────────── */

test('FND593-2 ★ 单人拉力封顶:一个人拉 5.0 不等于两个人;超量部分被丢掉', () => {
  const big = pull([5, 0]);
  eq(big, { ok: false, totalForce: 1, pullers: 2, reason: 'force_low' }, '★ [5, 0]:封顶 1.0 + 0 = 1.0 ⇒ force_low');
  const two = pull([5, 5]);
  eq(two, { ok: true, totalForce: 2, pullers: 2, reason: 'pulled_out' }, '[5, 5] ⇒ 各封顶 1.0,合力 2.0 恰好成立');
  eq(pull([1.5, 0.6]), { ok: false, totalForce: 1.6, pullers: 2, reason: 'force_low' }, '★ [1.5, 0.6] ⇒ 1.0 + 0.6 = 1.6 不成立');
  const nine = pull([3, 0.9]);
  near(nine.totalForce, 1.9, 1e-12, '★ [3, 0.9] ⇒ 1.0 + 0.9 = 1.9');
  eq(nine.ok, false, '1.9 < 2.0 不成立(没封顶会是 3.9 而成立)');
  eq(pull([Infinity, 1]), { ok: true, totalForce: 2, pullers: 2, reason: 'pulled_out' }, 'Infinity 封顶到 1.0,合力 2.0 成立');
  eq(pull([Infinity, 0.5]).totalForce, 1.5, '★ Infinity 不会把合力变成 Infinity');
  eq(pull([0.4, 0.4, 0.4]).totalForce, 1.2000000000000002, '未封顶的小拉力原样累加(浮点和,不做取整)');
});

test('FND593-3 ★ 负值与 -Infinity 记 0:反向发力不抵消别人的力,也不倒贴', () => {
  eq(pull([-5, 3]), { ok: false, totalForce: 1, pullers: 2, reason: 'force_low' }, '★ [-5, 3] ⇒ 0 + 1.0 = 1.0(负值记 0,不是 -5 + 1)');
  eq(pull([-5, -5]), { ok: false, totalForce: 0, pullers: 2, reason: 'force_low' }, '[-5, -5] ⇒ 合力 0');
  eq(pull([-Infinity, 1]).totalForce, 1, '-Infinity 记 0');
  eq(pull([-0.0001, 1, 1]).totalForce, 2, '★ 三人里一人 -0.0001:记 0,另两人拉满 ⇒ 合力 2.0');
  eq(pull([-0.0001, 1, 1]).ok, true, '三人里一人反向、另两人拉满 ⇒ 仍成立(人数 3 在 2~4 内)');
  ok(Object.is(pull([-0, 1]).totalForce, 1), '-0 不污染合力');
});

/* ─────────────────────────── 3 非数字 ─────────────────────────── */

test('FND593-4 ★ 非数字(NaN / undefined)记 0 且仍计入人数:合力永远有限,force_low 不会被绕过', () => {
  const cases: [string, readonly number[]][] = [
    ['[NaN, 1]', [NAN, 1]],
    ['[1, NaN]', [1, NAN]],
    ['[NaN, NaN]', [NAN, NAN]],
    ['[1, undefined]', [1, UNDEF]],
    ['[undefined, undefined]', [UNDEF, UNDEF]],
  ];
  for (const [name, forces] of cases) {
    const r = pull(forces);
    ok(Number.isFinite(r.totalForce), `★ ${name}:合力是有限数(修前是 NaN,序列化成 null):${r.totalForce}`);
    eq(r.ok, false, `★ ${name}:没有人真正拉满两份力 ⇒ 不成立(修前 NaN < 2.0 为假,被误判成立)`);
    eq(r.reason, 'force_low', `★ ${name}:原因是合力不足`);
    eq(r.pullers, 2, `${name}:两个人都挂稳且共线,仍计入人数`);
  }
  near(pull([NAN, 1]).totalForce, 1, 1e-12, '[NaN, 1] ⇒ 0 + 1.0');
  near(pull([NAN, NAN]).totalForce, 0, 1e-12, '[NaN, NaN] ⇒ 0');
  const three = pull([NAN, 1, 1]);
  eq(three, { ok: true, totalForce: 2, pullers: 3, reason: 'pulled_out' }, '三人里一人上报 NaN、另两人拉满 ⇒ 合力 2.0 成立(NaN 的人不拖垮别人)');
  eq(pull([NAN]).reason, 'too_few', '单人 NaN:人数不足先于合力');
});

/* ─────────────────────────── 4 判定次序 ─────────────────────────── */

test('FND593-5 ★ 判定次序 too_few → too_many → force_low → pulled_out;too_many 时合力照常累计', () => {
  eq(pull([]), { ok: false, totalForce: 0, pullers: 0, reason: 'too_few' }, '空 ⇒ too_few');
  eq(pull([1]), { ok: false, totalForce: 1, pullers: 1, reason: 'too_few' }, '★ 单人拉满:人数不足,不是 force_low(先判人数)');
  eq(pull([0.1]).reason, 'too_few', '单人弱:同样 too_few');
  eq(pull([1, 1, 1, 1, 1]), { ok: false, totalForce: 5, pullers: 5, reason: 'too_many' }, '★ 5 人拉满:too_many,合力照常累计 5');
  eq(pull([0.1, 0.1, 0.1, 0.1, 0.1]).reason, 'too_many', '★ 5 人且合力很弱:原因是人太多,不是 force_low(人数先于合力)');
  eq(pull([0.1, 0.1]).reason, 'force_low', '2 人弱 ⇒ force_low');
  eq(pull([1, 1]).reason, 'pulled_out', '2 人拉满 ⇒ pulled_out');
  const six = pull([1, 1, 1, 1, 1, 1]);
  eq(six.pullers, 6, '6 人:人数如实报');
  eq(six.ok, false, '6 人不成立');
});

/* ─────────────────────────── 5 阈值边界 ─────────────────────────── */

test('FND593-6 ★ 阈值边界:恰好 2.0 成立、差 1e-9 不成立;3 / 4 人同口径', () => {
  eq(pull([1, 1]).ok, true, '恰好 2.0 成立(判的是 < 阈值才失败)');
  const just = pull([1, 1 - 1e-9]);
  eq(just.ok, false, '★ 2.0 − 1e-9 不成立(阈值不带容差)');
  eq(just.reason, 'force_low', '原因 force_low');
  eq(pull([0.7, 0.7, 0.7]).ok, true, '3 人合力 2.1 成立');
  eq(pull([0.5, 0.5, 0.5]).ok, false, '3 人合力 1.5 不成立');
  eq(pull([0.5, 0.5, 0.5, 0.5]), { ok: true, totalForce: 2, pullers: 4, reason: 'pulled_out' }, '★ 4 人各 0.5 合力恰好 2.0 成立(上限人数也能靠合力拽出)');
  eq(pull([0.49, 0.5, 0.5, 0.5]).ok, false, '4 人合力 1.99 不成立');
  eq(pull([1, 1, 1, 1]).ok, true, '4 人拉满成立(人数上限内)');
});

/* ─────────────────────────── 6 挂稳 / 共线 / 长度 ─────────────────────────── */

test('FND593-7 ★ 只统计「挂稳 且 共线」的下标;没统计的人既不计人数也不计拉力', () => {
  eq(pull([1, 1, 1], [true, true, false]), { ok: true, totalForce: 2, pullers: 2, reason: 'pulled_out' }, '★ 三人其一未挂稳 ⇒ 另两人 2.0 成立');
  eq(pull([1, 1, 1], [true, true, true], [true, true, false]), { ok: true, totalForce: 2, pullers: 2, reason: 'pulled_out' }, '三人其一不共线(侧拉)⇒ 另两人成立');
  eq(pull([1, 1, 1], [true, false, false]), { ok: false, totalForce: 1, pullers: 1, reason: 'too_few' }, '三人只一人挂稳 ⇒ too_few,合力只算那一人');
  eq(pull([1, 1], [false, false]), { ok: false, totalForce: 0, pullers: 0, reason: 'too_few' }, '两人都没挂稳 ⇒ 0 人');
  eq(pull([1, 1], [true, true], [false, false]), { ok: false, totalForce: 0, pullers: 0, reason: 'too_few' }, '两人都不共线 ⇒ 0 人');
  eq(pull([1, 1, 1, 1, 1], [true, true, true, true, false]).reason, 'pulled_out', '★ 5 人上报但一人没挂稳 ⇒ 按 4 人算,成立(人数上限只数有效人)');
  eq(pull([1, 1, 1, 1, 1, 1], [true, true, true, true, false, false]).pullers, 4, '6 人上报两人没挂稳 ⇒ 4 人');
});

test('FND593-8 ★ 三个数组长度不齐:只算 forces 的下标且三者都有值;多出来的尾巴不算', () => {
  eq(pull([1], [true, true], [true, true]), { ok: false, totalForce: 1, pullers: 1, reason: 'too_few' }, '★ forces 短于 anchored:只有 1 个下标 ⇒ too_few');
  eq(pull([1, 1], [true], [true, true]), { ok: false, totalForce: 1, pullers: 1, reason: 'too_few' }, '★ anchored 短:缺的那位按「没挂稳」');
  eq(pull([1, 1], [true, true], [true]), { ok: false, totalForce: 1, pullers: 1, reason: 'too_few' }, '★ aligned 短:缺的那位按「不共线」');
  eq(pull([1, 1], [true, true, true, true], [true, true, true, true]), { ok: true, totalForce: 2, pullers: 2, reason: 'pulled_out' }, '★ anchored / aligned 比 forces 长:多出来的尾巴不凭空多出人');
  eq(pull([1, 1], [], []), { ok: false, totalForce: 0, pullers: 0, reason: 'too_few' }, '两个布尔数组都空 ⇒ 0 人');
});

/* ─────────────────────────── 7 随机性质 ─────────────────────────── */

test('FND593-9 ★ 随机性质:人数 / 合力 / ok / reason 互相自洽;增大合法拉力不会让成立变成不成立;入参不被改写', () => {
  const rnd = mulberry32(5931);
  const SPECIAL = [NAN, UNDEF, Infinity, -Infinity, 0, -0, 1, 2, -1];
  const reasons: Record<string, number> = { too_few: 0, too_many: 0, force_low: 0, pulled_out: 0 };
  let bad = '';
  let monoChecked = 0;
  for (let i = 0; i < 4000; i += 1) {
    const n = Math.floor(rnd() * 8);
    const forces: number[] = [];
    for (let k = 0; k < n; k += 1) forces.push(rnd() < 0.15 ? SPECIAL[Math.floor(rnd() * SPECIAL.length)] : (rnd() - 0.2) * 2.4);
    const lenA = rnd() < 0.15 ? Math.floor(rnd() * (n + 2)) : n;
    const lenB = rnd() < 0.15 ? Math.floor(rnd() * (n + 2)) : n;
    const anchored = Array.from({ length: lenA }, () => rnd() < 0.85);
    const aligned = Array.from({ length: lenB }, () => rnd() < 0.85);
    const snap = JSON.stringify([forces, anchored, aligned]);
    const input: PullInput = { forces, anchored, aligned };
    const r = pullBreakReady(input);
    const tag = `#${i} ${snap}`;
    if (JSON.stringify([forces, anchored, aligned]) !== snap) bad ||= `${tag} 入参被改写`;
    let want = 0;
    for (let k = 0; k < n; k += 1) if (anchored[k] && aligned[k]) want += 1;
    if (r.pullers !== want) bad ||= `${tag} 人数 ${r.pullers} ≠ 合格下标数 ${want}`;
    if (!Number.isFinite(r.totalForce)) bad ||= `${tag} 合力不是有限数 ${r.totalForce}`;
    if (r.totalForce < 0 || r.totalForce > want * PULL_FORCE_PER_PLAYER + 1e-9) bad ||= `${tag} 合力 ${r.totalForce} 超出 [0, ${want}]`;
    const cnt = want >= PULL_MIN_PLAYERS && want <= PULL_MAX_PLAYERS;
    if (r.ok !== (cnt && r.totalForce >= PULL_FORCE_THRESHOLD)) bad ||= `${tag} ok=${r.ok} 与 (人数合格 ${cnt}, 合力 ${r.totalForce}) 不一致`;
    const wantReason = want < PULL_MIN_PLAYERS ? 'too_few'
      : want > PULL_MAX_PLAYERS ? 'too_many'
        : r.totalForce < PULL_FORCE_THRESHOLD ? 'force_low' : 'pulled_out';
    if (r.reason !== wantReason) bad ||= `${tag} reason=${r.reason},期望 ${wantReason}`;
    reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;

    /* 单调:全是有限数时,把任一人的拉力加大,成立不会变成不成立 */
    if (r.ok && forces.every((f) => Number.isFinite(f)) && n > 0) {
      const j = Math.floor(rnd() * n);
      const bigger = forces.map((f, k) => (k === j ? f + Math.abs(f) + 0.5 : f));
      const r2 = pullBreakReady({ forces: bigger, anchored, aligned });
      monoChecked += 1;
      if (!r2.ok) bad ||= `${tag} 加大第 ${j} 人的拉力后由成立变不成立`;
    }
  }
  eq(bad, '', `★ 4000 组随机输入全部自洽(首个违例:${bad || '无'})`);
  for (const k of Object.keys(reasons)) ok(reasons[k] >= 100, `前置:reason「${k}」被采样走到 ${reasons[k]} 次(≥ 100),性质不是空转`);
  ok(monoChecked >= 100, `前置:单调性检查跑了 ${monoChecked} 次(≥ 100)`);
  console.log(`  读数:reason 分布 ${Object.entries(reasons).map(([k, v]) => `${k}=${v}`).join(' ')};单调性检查 ${monoChecked} 次`);
});

report('WS-FND-593');

/**
 * WS-FND-684 —— 钉死 `MIN_INK_PIXELS` 与 `EMPTY_ART` 的口径不变,以及「结构层 / 校验层」的分层
 *
 * 为什么要有它:用户裁决选的是「改 validateAlchemyOutput,让不合格图标触发重试」,不是改结构校验。
 * `validatePixelMatrix` 同时被 `buildIcon`(脏缓存行回退)、`selfCheckArt`、`validateAlchemyOutput`
 * 三处共用,WS-06 钉着 `MIN_INK_PIXELS === 12`。若有人为了「让新规则生效」去放宽 / 收紧
 * 它,或把新规则塞进 `validatePixelMatrix`,`buildIcon` 的回退行为就会悄悄变:
 * 已入库的整面实心图标会被回退成规范美术,或者 11 个点的废图反而被放行。
 * 所以这里把三件事钉死:
 *   · 常量与边界:12 放行、11 拒绝,且原因码仍是 EMPTY_ART,文案仍带「非透明像素仅 N 个」;
 *   · EMPTY_ART 只在没有别的结构问题时才出现(结构问题优先);
 *   · 分层:整面实心 / 12 孤立点 / 单字符在结构层仍然 ok(`buildIcon` 照原样使用它们),
 *     只有 `validateAlchemyOutput` 这一层才拒绝 —— 新判定不许渗进结构层。
 *
 * 怎么变红:改 `MIN_INK_PIXELS`、把 `<` 改成 `<=`、去掉 `problems.length === 0` 条件、
 * 把 `checkIconVisible` 的规则并进 `validatePixelMatrix`,都会让对应用例红;
 * 去掉 `validateAlchemyOutput` 里对 `checkIconVisible` 的调用会让分层用例红。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseSilhouette } from '../shared/types/alchemy.ts';
import {
  MIN_INK_PIXELS,
  SILHOUETTE_ART,
  buildIcon,
  describePixelProblems,
  selfCheckArt,
  validatePixelMatrix,
} from '../server/src/alchemy/pixel_icon.ts';
import { FEW_SHOTS, validateAlchemyOutput } from '../server/src/alchemy/prompt.ts';

const BLANK = '0'.repeat(16);
const STYLE = { primary_color_hex: '#4d5a66', secondary_color_hex: '#9fd7c8', outline_color_hex: '#161d24' };

/** 互不相邻的点位:行 1/4/7/10 × 列 1/4/7/10/13,按顺序取前 n 个,字符 1 / 2 交替。 */
function dots(n: number): string[] {
  const g = Array.from({ length: 16 }, () => BLANK.split(''));
  let k = 0;
  for (const y of [1, 4, 7, 10]) {
    for (const x of [1, 4, 7, 10, 13]) {
      if (k >= n) continue;
      g[y][x] = k % 2 === 0 ? '1' : '2';
      k += 1;
    }
  }
  return g.map((r) => r.join(''));
}

const SOLID = Array.from({ length: 16 }, () => '1'.repeat(16));
const MONO_SWORD = SILHOUETTE_ART[BaseSilhouette.SWORD].map((r) => r.replace(/[1-4]/g, '1'));

function outWith(art: readonly string[]): Record<string, unknown> {
  const base = FEW_SHOTS[0].output;
  return { ...base, visual_style: { ...base.visual_style, pixel_icon_16x16: [...art] } };
}

test('K1 MIN_INK_PIXELS 仍是 12;11 个点 EMPTY_ART,12 个点放行;全透明 EMPTY_ART', () => {
  eq(MIN_INK_PIXELS, 12, '常量不许动');
  const c11 = validatePixelMatrix(dots(11));
  eq(c11.ok, false);
  eq(c11.problems.map((p) => p.code), ['EMPTY_ART']);
  eq(c11.inkPixels, 11);
  ok(c11.problems[0].detail.includes('非透明像素仅 11 个,少于 12'), `文案:${c11.problems[0].detail}`);

  const c12 = validatePixelMatrix(dots(12));
  eq(c12.ok, true, '恰好 12 个点放行(结构层)');
  eq(c12.problems, []);
  eq(c12.inkPixels, 12);

  const empty = validatePixelMatrix(Array.from({ length: 16 }, () => BLANK));
  eq(empty.problems.map((p) => p.code), ['EMPTY_ART']);
  eq(empty.inkPixels, 0);
});

test('K2 EMPTY_ART 只在没有别的结构问题时才出现:结构问题优先', () => {
  const short = dots(3).slice(0, 10);
  eq(validatePixelMatrix(short).problems.map((p) => p.code), ['ROW_COUNT'], '行数不对时不叠加 EMPTY_ART');
  const bad = dots(3);
  bad[2] = '00Z0000000000000';
  eq(validatePixelMatrix(bad).problems.map((p) => p.code), ['BAD_CHAR'], '非法字符时不叠加 EMPTY_ART');
  eq(validatePixelMatrix('x').problems.map((p) => p.code), ['NOT_ARRAY']);
  eq(describePixelProblems(validatePixelMatrix(dots(11)), 4).startsWith('[EMPTY_ART] '), true, '回灌文案格式');
});

test('K3 分层:整面实心 / 12 孤立点 / 单字符在结构层仍 ok,validateAlchemyOutput 才拒绝', () => {
  const cases: Array<[string, readonly string[], string]> = [
    ['整面实心', SOLID, 'ICON_TOO_SOLID'],
    ['12 孤立点', dots(12), 'ICON_SCATTERED'],
    ['单字符剪影', MONO_SWORD, 'ICON_FLAT'],
  ];
  for (const [name, art, code] of cases) {
    eq(validatePixelMatrix(art).ok, true, `${name}:结构层不许拒(新规则不进 validatePixelMatrix)`);
    const r = validateAlchemyOutput(outWith(art));
    eq(r.ok, false, `${name}:校验层必须拒`);
    ok(r.issues.some((i) => i.code === code), `${name}:应带 ${code},实际 ${r.issues.map((i) => i.code).join(',')}`);
    ok(!r.issues.some((i) => i.code === 'PIXEL_MATRIX'), `${name}:不该冒充结构错误`);
  }
});

test('K4 buildIcon 回退行为不变:结构合法就原样用(含整面实心),结构不合法回退规范美术', () => {
  const solid = buildIcon(SOLID, BaseSilhouette.SWORD, STYLE);
  eq(solid.check.ok, true);
  eq(solid.raster.inkPixels, 256, '整面实心在 buildIcon 里照旧原样光栅化(本车道不动 buildIcon)');

  const tiny = buildIcon(dots(11), BaseSilhouette.SWORD, STYLE);
  eq(tiny.check.ok, false);
  eq(tiny.check.problems.map((p) => p.code), ['EMPTY_ART']);
  eq(tiny.raster.inkPixels, 68, '11 个点回退到 SWORD 规范美术(68 个墨点)');

  const dotted = buildIcon(dots(12), BaseSilhouette.SWORD, STYLE);
  eq(dotted.raster.inkPixels, 12, '12 个点结构合法,原样使用');

  const missing = buildIcon(undefined, BaseSilhouette.HAT, STYLE);
  eq(missing.check.ok, false);
  eq(missing.raster.inkPixels, 131, '缺矩阵回退到 HAT 规范美术(131 个墨点)');
});

test('K5 九个规范美术的结构自检仍绿', () => {
  const r = selfCheckArt();
  ok(r.ok, `selfCheckArt:${r.errors.join(' / ')}`);
  for (const s of Object.values(BaseSilhouette)) {
    eq(validatePixelMatrix(SILHOUETTE_ART[s as BaseSilhouette]).ok, true, `${s}`);
  }
});

report('WS-FND-684');

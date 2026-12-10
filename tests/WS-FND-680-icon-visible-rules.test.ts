/**
 * WS-FND-680 —— 合成产物图标「可见合格」的逐规则判据(validateAlchemyOutput 的图标一步)
 *
 * 为什么要有它:`validatePixelMatrix` 只管形状(16×16、字符在调色盘内、非透明点 ≥ 12),
 * 12 个孤立点、整面实心方块、三色全白都能过它,玩家拿到的是一粒灰尘、一块色砖或一团隐形
 * (用户原话:「生成出来的东西是空白的不可见的」)。本套件钉四条补充规则与它们的错误码:
 *   · ICON_TOO_SOLID    非透明像素 > 192(整面填满成色砖);
 *   · ICON_SCATTERED    最大 8 连通块 < 全部非透明像素的 50%(散成碎点);
 *   · ICON_FLAT         实际用到的非透明字符种数 < 2(单字符纯色剪影);
 *   · ICON_LOW_CONTRAST 已用到的主 / 副 / 描边色两两 RGB 距离 < 40(三色全白 / 同色 / 近同色)。
 *
 * 读数一律经真入口 `validateAlchemyOutput`,阈值在这里写字面量而不是 import 常量:
 * 常量被改动(放宽)时本套件要红,而不是跟着一起变。
 *
 * 怎么变红:把任一阈值放宽 / 收紧一格、把 8 连通改成 4 连通、把「已用字符」改成「全部字符」、
 * 把 `<` 改成 `<=`、把结构校验提到新规则之后,都会让对应用例红(变异清单见本车道 findings)。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseSilhouette } from '../shared/types/alchemy.ts';
import { SILHOUETTE_ART } from '../server/src/alchemy/pixel_icon.ts';
import { FEW_SHOTS, issueMessages, validateAlchemyOutput } from '../server/src/alchemy/prompt.ts';

interface Colors {
  primary: string;
  secondary: string;
  outline: string;
}

/** 三色两两距离都远大于 40(最近一对约 105)。 */
const GOOD: Colors = { primary: '#4d5a66', secondary: '#9fd7c8', outline: '#161d24' };
const ICON_PATH = 'visual_style.pixel_icon_16x16';
const BLANK = '0'.repeat(16);
const SWORD: readonly string[] = SILHOUETTE_ART[BaseSilhouette.SWORD];

/** 以 few-shot #0 为底,只换图标与三色;不改 FEW_SHOTS 本身。 */
function outWith(art: readonly string[], colors: Colors = GOOD): Record<string, unknown> {
  const base = FEW_SHOTS[0].output;
  return {
    ...base,
    visual_style: {
      ...base.visual_style,
      primary_color_hex: colors.primary,
      secondary_color_hex: colors.secondary,
      outline_color_hex: colors.outline,
      pixel_icon_16x16: [...art],
    },
  };
}

function iconIssues(art: readonly string[], colors: Colors = GOOD) {
  return validateAlchemyOutput(outWith(art, colors)).issues.filter((i) => i.path === ICON_PATH);
}

function iconCodes(art: readonly string[], colors: Colors = GOOD): string[] {
  return iconIssues(art, colors).map((i) => i.code);
}

/** 在空白画布上按 (行, 列, 字符) 点格子。 */
function grid(cells: ReadonlyArray<readonly [number, number, string]>): string[] {
  const g = Array.from({ length: 16 }, () => BLANK.split(''));
  for (const [y, x, c] of cells) g[y][x] = c;
  return g.map((r) => r.join(''));
}

/** 互不相邻(8 邻域)的 20 个点位:行 1/4/7/10 × 列 1/4/7/10/13。 */
const DOT_POS: Array<readonly [number, number]> = [];
for (const y of [1, 4, 7, 10]) for (const x of [1, 4, 7, 10, 13]) DOT_POS.push([y, x]);

/** n 个孤立点,字符 1 / 2 交替(两种字符,免得同时触发 ICON_FLAT)。 */
function isolatedDots(n: number): string[] {
  return grid(DOT_POS.slice(0, n).map(([y, x], i) => [y, x, i % 2 === 0 ? '1' : '2'] as const));
}

/** 第 14 行一条 blobLen 长的 '3' 横线 + dotCount 个孤立 '1' 点(与横线隔 4 行,互不相邻)。 */
function blobPlusDots(blobLen: number, dotCount: number): string[] {
  const cells: Array<readonly [number, number, string]> = [];
  for (let x = 0; x < blobLen; x += 1) cells.push([14, x, '3']);
  DOT_POS.slice(0, dotCount).forEach(([y, x]) => cells.push([y, x, '1']));
  return grid(cells);
}

/** 剪影里的字符整体换成别的(只换 1~4,保留 0)。 */
function remap(art: readonly string[], map: Record<string, string>): string[] {
  return art.map((r) => r.replace(/[1-4]/g, (c) => map[c] ?? c));
}

test('R0 合格样本放行:三个 few-shot 与九个规范美术(默认配色)都没有 ICON_* 问题', () => {
  FEW_SHOTS.forEach((fs, i) => {
    const r = validateAlchemyOutput(fs.output);
    eq(r.ok, true, `few-shot #${i} 应通过`);
  });
  for (const s of Object.values(BaseSilhouette)) {
    eq(iconCodes(SILHOUETTE_ART[s as BaseSilhouette]), [], `规范美术 ${s} 不该被拒`);
  }
});

test('R1 ICON_TOO_SOLID:整面实心被拒;恰好 192 放行、193 被拒', () => {
  const solid = Array.from({ length: 16 }, () => '1'.repeat(16));
  eq(iconCodes(solid), ['ICON_TOO_SOLID', 'ICON_FLAT'], '整面单字符实心:又满又只有一种字符');

  const mixed = Array.from({ length: 16 }, (_, y) => String(1 + (y % 3)).repeat(16));
  eq(iconCodes(mixed), ['ICON_TOO_SOLID'], '整面三色条纹也是色砖');

  const at192 = [...Array.from({ length: 12 }, () => '1'.repeat(15) + '2'), ...Array.from({ length: 4 }, () => BLANK)];
  eq(at192.join('').replace(/0/g, '').length, 192, '夹具自检:192 个非透明点');
  eq(iconCodes(at192), [], '恰好 192 不算满');

  const at193 = [...at192];
  at193[12] = '1' + '0'.repeat(15);
  eq(at193.join('').replace(/0/g, '').length, 193, '夹具自检:193 个非透明点');
  eq(iconCodes(at193), ['ICON_TOO_SOLID'], '193 超限');
});

test('R2 ICON_SCATTERED:孤立点被拒;主体占比恰好 50% 放行、不到被拒;对角相连算同一块', () => {
  eq(iconCodes(isolatedDots(12)), ['ICON_SCATTERED'], '12 个孤立点(刚好够 MIN_INK_PIXELS)');
  eq(iconCodes(isolatedDots(20)), ['ICON_SCATTERED'], '20 个孤立点');

  eq(iconCodes(blobPlusDots(12, 12)), [], '最大块 12 / 共 24 = 50%,放行');
  eq(iconCodes(blobPlusDots(11, 13)), ['ICON_SCATTERED'], '最大块 11 / 共 24 < 50%,被拒');

  /* 窄带 [49%, 50%):5×5 实心块(25 个 '3')+ 26 个互不相邻的孤立 '1' 点 = 51 个墨点,25 / 51 ≈ 0.490。
   * 把下沿从 0.5 挪到 0.49 就会放行它;只靠随机对拍抓这一格是靠运气,所以这里钉一条确定性用例。
   * 点位取偶数行 × 偶数列且列 ≥ 6:彼此隔一格、离块也隔一格,不会被 8 邻域并进任何块。 */
  const band: Array<readonly [number, number, string]> = [];
  for (let y = 0; y < 5; y += 1) for (let x = 0; x < 5; x += 1) band.push([y, x, '3']);
  let bandDots = 0;
  for (let y = 0; y < 16 && bandDots < 26; y += 2) {
    for (let x = 6; x < 16 && bandDots < 26; x += 2) {
      band.push([y, x, '1']);
      bandDots += 1;
    }
  }
  const bandArt = grid(band);
  eq(bandArt.join('').replace(/0/g, '').length, 51, '夹具自检:共 51 个墨点(块 25 + 点 26)');
  eq(iconCodes(bandArt), ['ICON_SCATTERED'], '最大块 25 / 共 51 ≈ 49.0% < 50%,被拒');

  const diagonal = grid(Array.from({ length: 16 }, (_, i) => [i, i, i % 2 === 0 ? '1' : '3'] as const));
  eq(iconCodes(diagonal), [], '16 格对角线是 8 连通的一整块,不能当碎片');
});

test('R3 ICON_FLAT:单字符被拒;两种字符放行(含高光 4 算一种)', () => {
  eq(iconCodes(remap(SWORD, { '1': '1', '2': '1', '3': '1', '4': '1' })), ['ICON_FLAT'], '剪影整体只用 1');
  eq(iconCodes(remap(SWORD, { '1': '3', '2': '3', '3': '3', '4': '3' })), ['ICON_FLAT'], '剪影整体只用 3');
  eq(iconCodes(remap(SWORD, { '1': '1', '2': '1', '3': '3', '4': '1' })), [], '1 + 3 两种,放行');
  eq(iconCodes(remap(SWORD, { '1': '1', '2': '4', '3': '4', '4': '4' })), [], '1 + 4 两种,放行(4 计入种数)');
});

test('R4 ICON_LOW_CONTRAST:三色全白 / 同色 / 近同色被拒;恰好 40 放行、39 被拒', () => {
  const white = { primary: '#ffffff', secondary: '#ffffff', outline: '#ffffff' };
  eq(iconCodes(SWORD, white), ['ICON_LOW_CONTRAST'], '三色全白');
  const detail = iconIssues(SWORD, white)[0].detail;
  ok(detail.includes('主色与副色') && detail.includes('主色与描边色') && detail.includes('副色与描边色'), `三对都该点名:${detail}`);

  eq(iconCodes(SWORD, { primary: '#8f6b3f', secondary: '#8f6b3f', outline: '#8f6b3f' }), ['ICON_LOW_CONTRAST'], '三色同色');
  eq(iconCodes(SWORD, { primary: '#808080', secondary: '#8a8a8a', outline: '#848484' }), ['ICON_LOW_CONTRAST'], '近同色(最远一对约 17)');
  eq(iconCodes(SWORD, { primary: '#5b6570', secondary: '#5b6570', outline: '#1a1f25' }), ['ICON_LOW_CONTRAST'], '只有主 = 副');

  eq(iconCodes(SWORD, { primary: '#000000', secondary: '#280000', outline: '#ffffff' }), [], '主副相距恰好 40,放行');
  const at39 = iconIssues(SWORD, { primary: '#000000', secondary: '#270000', outline: '#ffffff' });
  eq(at39.map((i) => i.code), ['ICON_LOW_CONTRAST'], '主副相距 39,被拒');
  ok(at39[0].detail.includes('39.0'), `原因里要给出实测距离 39.0:${at39[0].detail}`);

  eq(iconCodes(SWORD, { primary: '#FFFFFF', secondary: '#FFF', outline: '#ffffff' }), ['ICON_LOW_CONTRAST'], '大写 / 三位写法归一后同样被拒');
});

test('R5 只比「实际用到」的颜色:没画副色时副色再接近主色也不拦;高光 4 贴近副色不算低对比', () => {
  const noSecondary = remap(SWORD, { '1': '1', '2': '1', '3': '3', '4': '1' });
  eq(iconCodes(noSecondary, { primary: '#5b6570', secondary: '#5b6570', outline: '#1a1f25' }), [], '图里没有字符 2');

  eq(iconCodes(SWORD, { primary: '#303030', secondary: '#f0f0f0', outline: '#000000' }), [], '副色近白,键 4(副色向白 lerp)与它只差约 9,仍不算低对比');
});

test('R6 结构校验优先:行数 / 非法字符 / EMPTY_ART 只报 PIXEL_MATRIX,不叠加 ICON_*', () => {
  eq(iconCodes(SWORD.slice(0, 10)), ['PIXEL_MATRIX'], '行数不对');
  const illegal = [...SWORD];
  illegal[4] = '000000341Z000000';
  eq(iconCodes(illegal), ['PIXEL_MATRIX'], '非法字符');
  const eleven = grid(DOT_POS.slice(0, 11).map(([y, x]) => [y, x, '1'] as const));
  const issues = iconIssues(eleven);
  eq(issues.map((i) => i.code), ['PIXEL_MATRIX'], '11 个点:结构层的废图');
  ok(issues[0].detail.includes('EMPTY_ART'), `原因里仍是 EMPTY_ART:${issues[0].detail}`);
});

test('R7 多个问题一并报出,带稳定路径与可操作的中文原因;重试提示素材里带得出码', () => {
  const mixed = Array.from({ length: 16 }, (_, y) => String(1 + (y % 3)).repeat(16));
  const white = { primary: '#ffffff', secondary: '#ffffff', outline: '#ffffff' };
  const r = validateAlchemyOutput(outWith(mixed, white));
  eq(r.ok, false);
  const icon = r.issues.filter((i) => i.path === ICON_PATH);
  eq(icon.map((i) => i.code), ['ICON_TOO_SOLID', 'ICON_LOW_CONTRAST'], '色砖 + 三色全白同时报');
  ok(icon[0].detail.includes('256') && icon[0].detail.includes('192'), `要给出实测数与上限:${icon[0].detail}`);
  ok(/[一-龥]{8,}/.test(icon[1].detail), '原因要是中文长句');

  const msgs = issueMessages(r.issues, 6);
  ok(msgs.some((m) => m.includes('ICON_TOO_SOLID')) && msgs.some((m) => m.includes('ICON_LOW_CONTRAST')), `重试提示素材应带码:${msgs.join(' | ')}`);
  ok(r.value === undefined, '不合格时不给规范化产物');
});

test('R8 颜色非法时不崩:HEX 照报,涉及非法色的比较跳过,其余照比', () => {
  const o = outWith(SWORD, { primary: 'zzz', secondary: '#999999', outline: '#999999' });
  const r = validateAlchemyOutput(o);
  eq(r.ok, false);
  const codes = r.issues.map((i) => i.code);
  ok(codes.includes('HEX'), `非法色要报 HEX:${codes.join(',')}`);
  const icon = r.issues.filter((i) => i.path === ICON_PATH);
  eq(icon.map((i) => i.code), ['ICON_LOW_CONTRAST'], '副色与描边色相同照样被拒');
  ok(!icon[0].detail.includes('主色'), `涉及非法主色的比较不该出现:${icon[0].detail}`);
});

test('R9 放行时原样透传图标:校验不改写矩阵', () => {
  const r = validateAlchemyOutput(outWith(SWORD));
  eq(r.ok, true);
  eq(r.value?.visual_style.pixel_icon_16x16, [...SWORD], '矩阵逐行不变');
});

report('WS-FND-680');

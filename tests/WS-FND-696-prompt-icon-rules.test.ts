/**
 * WS-FND-696 —— `SYSTEM_PROMPT` 的「像素立牌怎么画」一节写明 `checkIconVisible` 的四条规则
 *
 * 为什么要有它:`validateAlchemyOutput` 会拒绝整面实心 / 散点 / 单字符 / 近同色的图标(WS-FND-680~684),
 * 被拒后由 `generateWithRetry` 把错误回灌重试。但系统提示词只教了「画一圈轮廓、里面填色」,
 * 没告诉模型这四条红线,首轮被拒的概率因此偏高(每多一轮就多一次 LLM 调用和一次 token 花费)。
 * 把四条规则写进提示词,是用户 12-10 对 iconfix 待裁项②的倾向。
 *
 * 钉死的行为:
 *   · 四条规则各占一行,都在「【像素立牌怎么画】」与「【输出格式】」之间;
 *   · 每行带的数字就是 `checkIconVisible` 实际用的常量(不是另抄一份):
 *     `ICON_MAX_INK_PIXELS` / `ICON_MIN_MAIN_BLOB_SHARE` / `ICON_MIN_PALETTE_KEYS` / `ICON_MIN_COLOR_DISTANCE`;
 *   · 提示词源码里引用的是常量标识符,不是字面数字(否则常量一改,提示词悄悄说假话);
 *   · 措辞与比较方向一致:「不超过 N」⇒ 恰为 N 放行、N+1 拒绝;「至少占 P」⇒ 恰为 P 放行;「至少 K 种」⇒ K 放行、K−1 拒绝;
 *   · 新增的行不抢先命中 WS-06 / WS-FND-247 里「按行找类别名 / 机制名」的断言(那些断言取第一个命中行)。
 *
 * 怎么变红:删掉任一条规则行 ⇒ A2 红;把提示词里的数字改成字面量 ⇒ A3 红;把「不超过」写成「少于」之类 ⇒ A4 ~ A6 红;
 * 把新行插到类别表之前并带上类别名 ⇒ A7 红。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  CATEGORY_MECHANIC_ALLOWED,
  ICON_MAX_INK_PIXELS,
  ICON_MIN_COLOR_DISTANCE,
  ICON_MIN_MAIN_BLOB_SHARE,
  ICON_MIN_PALETTE_KEYS,
  SYSTEM_PROMPT,
  checkIconVisible,
} from '../server/src/alchemy/prompt.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROMPT_SRC = readFileSync(join(ROOT, 'server/src/alchemy/prompt.ts'), 'utf8');

const HEAD = '【像素立牌怎么画】';
const TAIL = '【输出格式】';
const COLORS = { primary: '#ff0000', secondary: '#00ff00', outline: '#0000ff' };

/** 「像素立牌怎么画」一节的全部行(不含两个标题行)。 */
function iconSection(): string[] {
  const lines = SYSTEM_PROMPT.split('\n');
  const a = lines.indexOf(HEAD);
  const b = lines.indexOf(TAIL);
  if (a < 0 || b < 0 || b <= a) return [];
  return lines.slice(a + 1, b);
}

/** 在空白 16×16 上按 [行, 列, 字符] 落点。 */
function grid(cells: ReadonlyArray<readonly [number, number, string]>): string[] {
  const g = Array.from({ length: 16 }, () => '0'.repeat(16).split(''));
  for (const [y, x, ch] of cells) g[y][x] = ch;
  return g.map((r) => r.join(''));
}

/** 找出提示词一节里含全部关键词的行(要求恰好一行)。 */
function ruleLine(...keys: string[]): string {
  const hit = iconSection().filter((l) => keys.every((k) => l.includes(k)));
  eq(hit.length, 1, `含 ${keys.join(' + ')} 的规则行必须恰好一行`);
  return hit[0] ?? '';
}

test('A1 两个标题行各出现一次,且「像素立牌怎么画」在「输出格式」之前', () => {
  const lines = SYSTEM_PROMPT.split('\n');
  eq(lines.filter((l) => l === HEAD).length, 1, '像素立牌标题');
  eq(lines.filter((l) => l === TAIL).length, 1, '输出格式标题');
  ok(iconSection().length >= 5, `这一节应不止原来的 4 行(现 ${iconSection().length} 行)`);
});

test('A2 四条规则各占一行,每行带的数字就是 checkIconVisible 用的常量', () => {
  const ink = ruleLine('涂满', String(ICON_MAX_INK_PIXELS));
  ok(ink.includes('不超过'), '涂满那条要写「不超过」');
  const blob = ruleLine('连', `${Math.round(ICON_MIN_MAIN_BLOB_SHARE * 100)}%`);
  ok(blob.includes('至少'), '连成一块那条要写「至少」');
  const keys = ruleLine('颜色字符', `${ICON_MIN_PALETTE_KEYS} 种`);
  ok(keys.includes('至少'), '字符种数那条要写「至少」');
  const dist = ruleLine('拉开', String(ICON_MIN_COLOR_DISTANCE));
  ok(dist.includes('不小于'), '色距那条要写「不小于」');
  /* 四行互不相同,防「一行凑四个关键词」 */
  eq(new Set([ink, blob, keys, dist]).size, 4, '四行互不相同');
});

test('A3 提示词源码引用的是常量标识符,不是字面数字', () => {
  const start = PROMPT_SRC.indexOf('export const SYSTEM_PROMPT = [');
  const end = PROMPT_SRC.indexOf("].join('\\n');", start);
  ok(start >= 0 && end > start, '能在源码里切出 SYSTEM_PROMPT 数组');
  const body = PROMPT_SRC.slice(start, end);
  for (const id of ['ICON_MAX_INK_PIXELS', 'ICON_MIN_MAIN_BLOB_SHARE', 'ICON_MIN_PALETTE_KEYS', 'ICON_MIN_COLOR_DISTANCE']) {
    ok(body.includes(id), `提示词源码里必须引用 ${id}`);
  }
  /* 四个常量必须定义在提示词之前,否则模板字符串求值时撞暂时性死区 */
  for (const id of ['ICON_MAX_INK_PIXELS', 'ICON_MIN_MAIN_BLOB_SHARE', 'ICON_MIN_PALETTE_KEYS', 'ICON_MIN_COLOR_DISTANCE']) {
    const def = PROMPT_SRC.indexOf(`export const ${id} =`);
    ok(def >= 0 && def < start, `${id} 必须定义在 SYSTEM_PROMPT 之前`);
  }
});

test('A4 「不超过 N 个点」:恰为 N 放行,N+1 拒绝(ICON_TOO_SOLID)', () => {
  const cells = (n: number): Array<readonly [number, number, string]> => {
    const out: Array<readonly [number, number, string]> = [];
    for (let i = 0; i < n; i += 1) out.push([Math.floor(i / 16), i % 16, i % 2 === 0 ? '1' : '3']);
    return out;
  };
  const at = checkIconVisible(grid(cells(ICON_MAX_INK_PIXELS)), COLORS);
  eq(at.some((p) => p.code === 'ICON_TOO_SOLID'), false, `恰为 ${ICON_MAX_INK_PIXELS} 个点放行`);
  const over = checkIconVisible(grid(cells(ICON_MAX_INK_PIXELS + 1)), COLORS);
  eq(over.some((p) => p.code === 'ICON_TOO_SOLID'), true, `${ICON_MAX_INK_PIXELS + 1} 个点拒绝`);
});

test('A5 「最大一块至少占 P」:恰为 P 放行(ICON_SCATTERED 只在低于 P 时报)', () => {
  /* 两块各 8 个点、互不相邻:最大块占 8/16 = 0.5,恰在下沿 */
  const rowA = Array.from({ length: 8 }, (_, x) => [0, x, x % 2 === 0 ? '1' : '3'] as const);
  const rowB = Array.from({ length: 8 }, (_, x) => [8, x, x % 2 === 0 ? '1' : '3'] as const);
  eq(ICON_MIN_MAIN_BLOB_SHARE, 0.5, '本用例按 0.5 构造,常量变了要同步改构造');
  const at = checkIconVisible(grid([...rowA, ...rowB]), COLORS);
  eq(at.some((p) => p.code === 'ICON_SCATTERED'), false, '恰占 0.5 放行');
  /* 三块 8 / 8 / 8:最大块占 1/3,拒绝 */
  const rowC = Array.from({ length: 8 }, (_, x) => [15, x, x % 2 === 0 ? '1' : '3'] as const);
  const under = checkIconVisible(grid([...rowA, ...rowB, ...rowC]), COLORS);
  eq(under.some((p) => p.code === 'ICON_SCATTERED'), true, '占 1/3 拒绝');
});

test('A6 「至少 K 种颜色字符」:K 种放行,K−1 种拒绝(ICON_FLAT)', () => {
  eq(ICON_MIN_PALETTE_KEYS, 2, '本用例按 2 构造,常量变了要同步改构造');
  const body = (chars: string): string[] => {
    const cells: Array<readonly [number, number, string]> = [];
    for (let y = 2; y < 8; y += 1) for (let x = 2; x < 8; x += 1) cells.push([y, x, chars[(y + x) % chars.length]]);
    return grid(cells);
  };
  eq(checkIconVisible(body('13'), COLORS).some((p) => p.code === 'ICON_FLAT'), false, '两种字符放行');
  eq(checkIconVisible(body('1'), COLORS).some((p) => p.code === 'ICON_FLAT'), true, '一种字符拒绝');
});

test('A7 新增的行不抢先命中「按行找类别名 / 机制名」的断言', () => {
  const lines = SYSTEM_PROMPT.split('\n');
  const sectionStart = lines.indexOf(HEAD);
  for (const [cat, mechs] of Object.entries(CATEGORY_MECHANIC_ALLOWED)) {
    const first = lines.findIndex((l) => l.includes(cat));
    ok(first >= 0 && first < sectionStart, `类别 ${cat} 的第一个命中行必须在像素立牌一节之前`);
    for (const m of mechs) {
      ok(!iconSection().some((l) => l.includes(m)), `像素立牌一节里不该出现机制名 ${m}`);
    }
  }
});

test('A8 负对照:数值铁律与像素说明的原有措辞仍在(WS-06 / WS-FND-247 钉着)', () => {
  ok(SYSTEM_PROMPT.includes('pixel_icon_16x16'), 'pixel_icon_16x16');
  ok(SYSTEM_PROMPT.includes('"0"'), '透明字符');
  ok(SYSTEM_PROMPT.includes('硬凑'), '硬凑');
  ok(/不要输出任何攻击力|不要输出任何属性数值/.test(SYSTEM_PROMPT), '数值铁律');
  ok(SYSTEM_PROMPT.length > 600, '长度');
});

report('WS-FND-696');

/**
 * WS-FND-683 —— 「可见合格」新规则对独立参考实现的随机对拍 + 对称性质
 *
 * 为什么要有它:WS-FND-680 / 681 都是挑出来的样本,边界(恰好 192 / 193、主体占比恰好 50%、
 * 色距恰好 40 / 39)与规则之间的相互作用(同一张图同时踩中几条)靠人想不全。
 * 这里用定种子的随机矩阵与随机三色,把真入口 `validateAlchemyOutput` 在图标这一步给出的
 * 错误码序列,与一份**独立写的**参考实现逐位对比:
 *   · 参考实现不用 prompt.ts 的任何函数,连通块用并查集(prompt.ts 用栈式 DFS),
 *     占比比较用整数 `2 * 最大块 < 非透明数`(prompt.ts 用 `blob < 0.5 * ink`),
 *     色距用整数平方和(prompt.ts 同样用平方和,但参考实现自己解析十六进制);
 *   · 性质:八个二面体对称变换(镜像 / 转置 / 旋转)不改变结果,因为四条规则都与朝向无关。
 * 另断言各类结果的样本量下限,防止生成器退化成「全是合格」或「全是废图」而把对拍变成空转。
 *
 * 怎么变红:把 8 连通改成 4 连通、把 `<` 改成 `<=`、把 192 / 0.5 / 2 / 40 任一阈值挪一格、
 * 把高光 4 计入色距、颜色缺省时不跳过比较,都会让逐位对拍红;
 * 去掉 `checkIconVisible` 的调用会让整套件红。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { FEW_SHOTS, validateAlchemyOutput } from '../server/src/alchemy/prompt.ts';

const ICON_PATH = 'visual_style.pixel_icon_16x16';
const N = 16;
const SAMPLES = 3000;
const SEED = 20261210;

/** 定种子伪随机(mulberry32),同种子同序列。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = mulberry32(SEED);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

type Grid = string[][];
type Tri = readonly [string, string, string];

const blankGrid = (): Grid => Array.from({ length: N }, () => new Array<string>(N).fill('0'));
const rows = (g: Grid): string[] => g.map((r) => r.join(''));

/** 非透明字符的候选子集:覆盖单字符 / 两字符 / 全部四字符。 */
function charSet(): string[] {
  const all = ['1', '2', '3', '4'];
  const k = int(1, 4);
  const chosen: string[] = [];
  while (chosen.length < k) {
    const c = pick(all);
    if (!chosen.includes(c)) chosen.push(c);
  }
  return chosen;
}

/** 六类生成器:稀疏点、致密填充、贴 192 边界、实心块 + 散点、对角线 / 线条、纯随机密度。 */
function genMatrix(): string[] {
  const chars = charSet();
  const g = blankGrid();
  const mode = int(0, 5);
  if (mode === 0) {
    const n = int(0, 30);
    for (let i = 0; i < n; i += 1) g[int(0, N - 1)][int(0, N - 1)] = pick(chars);
  } else if (mode === 1) {
    for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) g[y][x] = pick(chars);
  } else if (mode === 2) {
    for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) g[y][x] = pick(chars);
    const target = int(184, 200);
    let ink = N * N;
    while (ink > target) {
      const y = int(0, N - 1);
      const x = int(0, N - 1);
      if (g[y][x] !== '0') {
        g[y][x] = '0';
        ink -= 1;
      }
    }
  } else if (mode === 3) {
    const w = int(2, 9);
    const h = int(2, 9);
    const y0 = int(0, N - h);
    const x0 = int(0, N - w);
    for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) g[y][x] = pick(chars);
    const dots = int(0, 24);
    for (let i = 0; i < dots; i += 1) g[int(0, N - 1)][int(0, N - 1)] = pick(chars);
  } else if (mode === 4) {
    const lines = int(1, 3);
    for (let l = 0; l < lines; l += 1) {
      let y = int(0, N - 1);
      let x = int(0, N - 1);
      const dy = pick([-1, 0, 1]);
      const dx = pick([-1, 0, 1]);
      const len = int(4, 16);
      for (let i = 0; i < len; i += 1) {
        if (y < 0 || x < 0 || y >= N || x >= N) break;
        g[y][x] = pick(chars);
        y += dy;
        x += dx;
      }
    }
  } else {
    const p = 0.03 + rnd() * 0.9;
    for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) if (rnd() < p) g[y][x] = pick(chars);
  }
  return rows(g);
}

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');
const hexOf = (r: number, g: number, b: number): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
const randColor = (): [number, number, number] => [int(0, 255), int(0, 255), int(0, 255)];

/** 三色:全随机 / 近似同色 / 单通道恰好贴着 40 的一对 / 全白或全同色。 */
function genColors(): Tri {
  const m = int(0, 3);
  if (m === 0) {
    const [a, b, c] = [randColor(), randColor(), randColor()];
    return [hexOf(...a), hexOf(...b), hexOf(...c)];
  }
  if (m === 1) {
    const base = randColor();
    const near = (): string => hexOf(...(base.map((v) => Math.min(255, Math.max(0, v + int(-14, 14)))) as [number, number, number]));
    return [near(), near(), near()];
  }
  if (m === 2) {
    const r = int(0, 200);
    const d = int(38, 42);
    const p = hexOf(r, 90, 90);
    const s = hexOf(r + d, 90, 90);
    const o = hexOf(int(0, 255), int(0, 255), int(0, 255));
    return pick([[p, s, o], [o, p, s], [s, o, p]] as Tri[]);
  }
  const one = hexOf(...randColor());
  return pick([[one, one, one], ['#ffffff', '#ffffff', '#ffffff'], ['#000000', '#000000', '#000000']] as Tri[]);
}

/* ── 独立参考实现:不引用 prompt.ts 的任何规则函数 ── */

const ALLOWED = '01234';

function structurallyBad(art: readonly string[]): boolean {
  if (art.length !== N) return true;
  for (const r of art) {
    if (r.length !== N) return true;
    for (const ch of r) if (!ALLOWED.includes(ch)) return true;
  }
  return false;
}

function refCodes(art: readonly string[], tri: Tri): string[] {
  if (structurallyBad(art)) return ['PIXEL_MATRIX'];
  let ink = 0;
  const used = new Set<string>();
  for (const r of art) {
    for (const ch of r) {
      if (ch !== '0') {
        ink += 1;
        used.add(ch);
      }
    }
  }
  if (ink < 12) return ['PIXEL_MATRIX'];

  const out: string[] = [];
  if (ink > 192) out.push('ICON_TOO_SOLID');

  /* 并查集;只向右、下、右下、左下四个方向并,覆盖全部 8 邻接 */
  const parent = Array.from({ length: N * N }, (_, i) => i);
  const find = (a: number): number => {
    let x = a;
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      if (art[y][x] === '0') continue;
      for (const [dy, dx] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const ny = y + dy;
        const nx = x + dx;
        if (ny >= N || nx < 0 || nx >= N || art[ny][nx] === '0') continue;
        parent[find(y * N + x)] = find(ny * N + nx);
      }
    }
  }
  const size = new Map<number, number>();
  let best = 0;
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      if (art[y][x] === '0') continue;
      const root = find(y * N + x);
      const s = (size.get(root) ?? 0) + 1;
      size.set(root, s);
      if (s > best) best = s;
    }
  }
  if (best * 2 < ink) out.push('ICON_SCATTERED');

  if (used.size < 2) out.push('ICON_FLAT');

  const rgb = (h: string): [number, number, number] => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const keyed: Array<[string, [number, number, number]]> = [['1', rgb(tri[0])], ['2', rgb(tri[1])], ['3', rgb(tri[2])]];
  const live = keyed.filter(([k]) => used.has(k));
  let lowContrast = false;
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      const a = live[i][1];
      const b = live[j][1];
      const d2 = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      if (d2 < 1600) lowContrast = true;
    }
  }
  if (lowContrast) out.push('ICON_LOW_CONTRAST');
  return out;
}

function outWith(art: readonly string[], tri: Tri): Record<string, unknown> {
  const base = FEW_SHOTS[0].output;
  return {
    ...base,
    visual_style: {
      ...base.visual_style,
      primary_color_hex: tri[0],
      secondary_color_hex: tri[1],
      outline_color_hex: tri[2],
      pixel_icon_16x16: [...art],
    },
  };
}

function realResult(art: readonly string[], tri: Tri): { ok: boolean; codes: string[]; paths: string[] } {
  const r = validateAlchemyOutput(outWith(art, tri));
  const icon = r.issues.filter((i) => i.path === ICON_PATH);
  return { ok: r.ok, codes: icon.map((i) => i.code), paths: icon.map((i) => i.path) };
}

/* ── 顶层先把样本与读数收齐(同步),test() 里只做断言 ── */

interface Sample {
  art: string[];
  tri: Tri;
  real: { ok: boolean; codes: string[]; paths: string[] };
  ref: string[];
}

const samples: Sample[] = [];
for (let i = 0; i < SAMPLES; i += 1) {
  let art = genMatrix();
  /* 约 3% 注入结构错误,钉「结构不合法只报 PIXEL_MATRIX、不叠加 ICON_*」 */
  if (rnd() < 0.03) {
    const bad = [...art];
    const kind = int(0, 2);
    if (kind === 0) bad[int(0, N - 1)] = bad[0].slice(0, int(1, N - 1));
    else if (kind === 1) bad[int(0, N - 1)] = 'Z' + bad[0].slice(1);
    else bad.pop();
    art = bad;
  }
  const tri = genColors();
  samples.push({ art, tri, real: realResult(art, tri), ref: refCodes(art, tri) });
}

const countOf = (code: string): number => samples.filter((s) => s.ref.includes(code)).length;

test('P1 逐位对拍:真入口的图标错误码序列 = 独立参考实现(3000 个随机样本)', () => {
  const diffs: string[] = [];
  samples.forEach((s, i) => {
    if (JSON.stringify(s.real.codes) !== JSON.stringify(s.ref)) {
      diffs.push(`#${i} 真=${s.real.codes.join(',') || '无'} 参=${s.ref.join(',') || '无'} ink=${s.art.join('').replace(/0/g, '').length} 色=${s.tri.join('/')}`);
    }
  });
  eq(diffs.slice(0, 5), [], `不一致 ${diffs.length} 个(只列前 5)`);
});

test('P2 ok 当且仅当参考实现没有任何图标问题;所有图标问题都挂在同一条路径上', () => {
  const bad: string[] = [];
  samples.forEach((s, i) => {
    if (s.real.ok !== (s.ref.length === 0)) bad.push(`#${i} ok=${s.real.ok} 参考问题=${s.ref.join(',') || '无'}`);
    if (s.real.paths.some((p) => p !== ICON_PATH)) bad.push(`#${i} 路径不对`);
  });
  eq(bad.slice(0, 5), [], `违规 ${bad.length} 个(只列前 5)`);
});

test('P3 样本量:每类结果都有足够多的样本,对拍不是空转', () => {
  const stat = {
    合格: samples.filter((s) => s.ref.length === 0).length,
    PIXEL_MATRIX: countOf('PIXEL_MATRIX'),
    ICON_TOO_SOLID: countOf('ICON_TOO_SOLID'),
    ICON_SCATTERED: countOf('ICON_SCATTERED'),
    ICON_FLAT: countOf('ICON_FLAT'),
    ICON_LOW_CONTRAST: countOf('ICON_LOW_CONTRAST'),
  };
  const multi = samples.filter((s) => s.ref.length >= 2).length;
  const nearSolid = samples.filter((s) => {
    const ink = s.art.join('').replace(/[^1-4]/g, '').length;
    return !structurallyBad(s.art) && (ink === 192 || ink === 193);
  }).length;
  console.log(`[WS-FND-683] 样本分布 ${JSON.stringify(stat)} 同时 ≥2 个问题=${multi} 墨点恰为 192/193=${nearSolid}`);
  ok(stat.合格 >= 300, `合格样本太少:${stat.合格}`);
  ok(stat.PIXEL_MATRIX >= 40, `结构不合法样本太少:${stat.PIXEL_MATRIX}`);
  ok(stat.ICON_TOO_SOLID >= 150, `ICON_TOO_SOLID 样本太少:${stat.ICON_TOO_SOLID}`);
  ok(stat.ICON_SCATTERED >= 150, `ICON_SCATTERED 样本太少:${stat.ICON_SCATTERED}`);
  ok(stat.ICON_FLAT >= 150, `ICON_FLAT 样本太少:${stat.ICON_FLAT}`);
  ok(stat.ICON_LOW_CONTRAST >= 150, `ICON_LOW_CONTRAST 样本太少:${stat.ICON_LOW_CONTRAST}`);
  ok(multi >= 100, `多问题并发样本太少:${multi}`);
  ok(nearSolid >= 10, `贴着 192 边界的样本太少:${nearSolid}`);
});

test('P4 对称性质:八个二面体变换(镜像 / 转置 / 旋转)都不改变图标错误码', () => {
  const flipH = (a: readonly string[]): string[] => a.map((r) => [...r].reverse().join(''));
  const flipV = (a: readonly string[]): string[] => [...a].reverse();
  const transpose = (a: readonly string[]): string[] => Array.from({ length: N }, (_, x) => a.map((r) => r[x]).join(''));
  const ops: Array<[string, (a: readonly string[]) => string[]]> = [
    ['水平镜像', flipH],
    ['垂直镜像', flipV],
    ['转置', transpose],
    ['旋转 90', (a) => flipH(transpose(a))],
    ['旋转 180', (a) => flipV(flipH(a))],
    ['旋转 270', (a) => flipV(transpose(a))],
    ['反转置', (a) => flipV(flipH(transpose(a)))],
  ];
  const bad: string[] = [];
  samples.slice(0, 600).forEach((s, i) => {
    if (structurallyBad(s.art)) return;
    for (const [name, f] of ops) {
      const t = realResult(f(s.art), s.tri);
      if (JSON.stringify(t.codes) !== JSON.stringify(s.real.codes)) bad.push(`#${i} ${name}: ${t.codes.join(',') || '无'} ≠ ${s.real.codes.join(',') || '无'}`);
    }
  });
  eq(bad.slice(0, 5), [], `违规 ${bad.length} 个(只列前 5)`);
});

test('P5 三色顺序置换:只改变「哪一对太近」的说明,不改变错误码是否出现', () => {
  const bad: string[] = [];
  samples.slice(0, 600).forEach((s, i) => {
    if (structurallyBad(s.art)) return;
    const perms: Tri[] = [
      [s.tri[1], s.tri[0], s.tri[2]],
      [s.tri[2], s.tri[1], s.tri[0]],
    ];
    for (const p of perms) {
      /* 置换后字符 1/2/3 对应的颜色变了,所以只在三个字符都用到时,色距码才与置换无关 */
      const used = new Set(s.art.join('').replace(/0/g, ''));
      if (!(used.has('1') && used.has('2') && used.has('3'))) continue;
      const t = realResult(s.art, p);
      if (t.codes.includes('ICON_LOW_CONTRAST') !== s.real.codes.includes('ICON_LOW_CONTRAST')) bad.push(`#${i}`);
    }
  });
  eq(bad.slice(0, 5), [], `违规 ${bad.length} 个(只列前 5)`);
});

report('WS-FND-683');

/**
 * WS-FND-681 —— 「可见合格」新规则对既有图标零误杀,且 iconaudit 放行清单全部被拒
 *
 * 为什么要有它:新规则(WS-FND-680)的阈值是拿既有图标标定出来的,而「作者手绘的图标被新规则
 * 误杀」会直接变成线上事故:降级器是 LLM 全失败时的最后一道兜底,它的产物若过不了
 * `validateAlchemyOutput`,下游(缓存、入库、立牌)就没有可用产物。所以这里把全部既有图标来源
 * 逐个送进真入口,要求一个 ICON_* 问题都没有:
 *   · 九个剪影规范美术 × 默认三色 × 降级器全部取色(TAG_COLOR 全部 + DEFAULT_COLOR);
 *   · 三个 few-shot、全部 COUNTER_EXAMPLES;
 *   · 降级器对每个载体 / 机制标签、以及任意两个标签的有序组合的真实产物。
 * 另一侧钉住 iconaudit 第 42 节证明「修前被放行」的坏样本:修后必须 ok=false 且带 ICON_* 码。
 *
 * 怎么变红:把任一阈值收紧到贴着参照极值(如把墨点上沿降到 120、色距下限升到 70、
 * 连通占比下限升到 0.7)、把 8 连通改成 4 连通、把键 4 计入色距比较,都会让第一条红;
 * 把规则整体短路掉(不调用 checkIconVisible)会让第二条红。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseSilhouette, CARRIER_TAGS, MECHANIC_TAGS } from '../shared/types/alchemy.ts';
import {
  DEFAULT_OUTLINE,
  DEFAULT_PRIMARY,
  DEFAULT_SECONDARY,
  SILHOUETTE_ART,
} from '../server/src/alchemy/pixel_icon.ts';
import {
  COUNTER_EXAMPLES,
  FEW_SHOTS,
  selfCheckFewShots,
  validateAlchemyOutput,
} from '../server/src/alchemy/prompt.ts';
import { DEFAULT_COLOR, TAG_COLOR, degradeGenerate } from '../server/src/alchemy/degrade.ts';

interface Colors {
  primary: string;
  secondary: string;
  outline: string;
}

const ICON_PATH = 'visual_style.pixel_icon_16x16';
const ALL_SILHOUETTES = Object.values(BaseSilhouette) as BaseSilhouette[];
const DEFAULT_TRIPLE: Colors = { primary: DEFAULT_PRIMARY, secondary: DEFAULT_SECONDARY, outline: DEFAULT_OUTLINE };

/** 以 few-shot #0 为底,只换图标与三色。 */
function outWith(art: readonly string[], c: Colors): Record<string, unknown> {
  const base = FEW_SHOTS[0].output;
  return {
    ...base,
    visual_style: {
      ...base.visual_style,
      primary_color_hex: c.primary,
      secondary_color_hex: c.secondary,
      outline_color_hex: c.outline,
      pixel_icon_16x16: [...art],
    },
  };
}

function iconCodes(art: readonly string[], c: Colors): string[] {
  return validateAlchemyOutput(outWith(art, c)).issues.filter((i) => i.path === ICON_PATH).map((i) => i.code);
}

/** 降级器的单个材料入参:只读 id / name / tags / value。 */
const M = (tags: string[]) => ({ id: 1, name: '甲乙', tags, value: 1 });

test('Z1 规范美术 × 默认三色 × 降级器全部取色:一个 ICON_* 问题都没有', () => {
  const triples: Array<[string, Colors]> = [
    ['默认三色', DEFAULT_TRIPLE],
    ['DEFAULT_COLOR', DEFAULT_COLOR],
    ...Object.entries(TAG_COLOR).map(([tag, c]) => [`TAG_COLOR.${tag}`, c] as [string, Colors]),
  ];
  let total = 0;
  const bad: string[] = [];
  for (const [label, c] of triples) {
    for (const s of ALL_SILHOUETTES) {
      total += 1;
      const codes = iconCodes(SILHOUETTE_ART[s], c);
      if (codes.length > 0) bad.push(`${label} × ${s}: ${codes.join(',')}`);
    }
  }
  ok(total >= 207, `样本量不能缩水(至少 23 组配色 × 9 剪影),实际 ${total}`);
  eq(bad, [], '被误杀的既有图标');
});

test('Z2 三个 few-shot 与全部反例 few-shot 的图标不被拒;few-shot 自检仍绿', () => {
  const sc = selfCheckFewShots();
  ok(sc.ok, `selfCheckFewShots 应通过:${sc.errors.join(' / ')}`);
  ok(COUNTER_EXAMPLES.length >= 3, `反例至少 3 个,实际 ${COUNTER_EXAMPLES.length}`);
  const bad: string[] = [];
  const all = [...FEW_SHOTS.map((f) => f.output), ...COUNTER_EXAMPLES.map((c) => c.output)];
  for (const o of all) {
    const issues = validateAlchemyOutput(o).issues.filter((i) => i.path === ICON_PATH);
    if (issues.length > 0) bad.push(`${o.item_name}: ${issues.map((i) => i.code).join(',')}`);
  }
  eq(bad, [], '被误杀的 few-shot / 反例');
});

test('Z3 降级器真实产物:每个单标签、每个有序双标签,都通过完整校验', () => {
  const tags: string[] = [...CARRIER_TAGS, ...MECHANIC_TAGS];
  ok(tags.length >= 10, `标签表不能是空的,实际 ${tags.length}`);
  const bad: string[] = [];
  let n = 0;
  for (const a of tags) {
    for (const b of [null, ...tags]) {
      const mats = b === null ? [M([a])] : [M([a]), M([b])];
      for (const aff of [0.7, Number.NaN]) {
        n += 1;
        const out = degradeGenerate({ materials: mats, affinity: aff, suggestedSLogic: 1 }).output;
        const r = validateAlchemyOutput(out);
        if (!r.ok) bad.push(`${a}+${b ?? '-'}/${aff}: ${r.issues.map((i) => i.code).join(',')}`);
      }
    }
  }
  ok(n >= tags.length * 2, `样本量不能缩水,实际 ${n}`);
  eq(bad, [], '降级产物过不了新校验');
});

test('Z4 iconaudit 第 42 节「修前被放行」的坏样本:修后全部被拒且带 ICON_* 码', () => {
  const blank = '0'.repeat(16);
  const sword = SILHOUETTE_ART[BaseSilhouette.SWORD];
  const mono = (k: string): string[] => sword.map((r) => r.replace(/[1-4]/g, k));
  const dots = (n: number): string[] => {
    const g = Array.from({ length: 16 }, () => blank.split(''));
    const pos: Array<[number, number]> = [];
    for (const y of [1, 4, 7, 10]) for (const x of [1, 4, 7, 10, 13]) pos.push([y, x]);
    pos.slice(0, n).forEach(([y, x], i) => { g[y][x] = i % 2 === 0 ? '1' : '2'; });
    return g.map((r) => r.join(''));
  };
  const GOOD: Colors = { primary: '#4d5a66', secondary: '#9fd7c8', outline: '#161d24' };
  const cases: Array<[string, readonly string[], Colors, string]> = [
    ['整面实心方块', Array.from({ length: 16 }, () => '1'.repeat(16)), GOOD, 'ICON_TOO_SOLID'],
    ['12 个孤立点', dots(12), GOOD, 'ICON_SCATTERED'],
    ['13 个孤立点', dots(13), GOOD, 'ICON_SCATTERED'],
    ['剪影只用字符 1', mono('1'), GOOD, 'ICON_FLAT'],
    ['剪影只用字符 3', mono('3'), GOOD, 'ICON_FLAT'],
    ['三色全白', sword, { primary: '#ffffff', secondary: '#ffffff', outline: '#ffffff' }, 'ICON_LOW_CONTRAST'],
    ['三色同色', sword, { primary: '#8f6b3f', secondary: '#8f6b3f', outline: '#8f6b3f' }, 'ICON_LOW_CONTRAST'],
    ['主色 = 副色', sword, { primary: '#5b6570', secondary: '#5b6570', outline: '#1a1f25' }, 'ICON_LOW_CONTRAST'],
    ['描边 = 主色', sword, { primary: '#5b6570', secondary: '#b9c4cf', outline: '#5b6570' }, 'ICON_LOW_CONTRAST'],
    ['近同色(距离约 17)', sword, { primary: '#808080', secondary: '#8a8a8a', outline: '#848484' }, 'ICON_LOW_CONTRAST'],
  ];
  const escaped: string[] = [];
  for (const [label, art, c, want] of cases) {
    const r = validateAlchemyOutput(outWith(art, c));
    const codes = r.issues.filter((i) => i.path === ICON_PATH).map((i) => i.code);
    if (r.ok || !codes.includes(want)) escaped.push(`${label}: ok=${r.ok} codes=${codes.join(',') || '无'}(应含 ${want})`);
  }
  eq(escaped, [], '仍被放行或码不对的坏样本');
});

report('WS-FND-681');

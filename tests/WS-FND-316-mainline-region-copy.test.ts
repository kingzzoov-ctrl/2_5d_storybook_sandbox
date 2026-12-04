/**
 * WS-FND-316 · 主线第 4 步「出发」文案不点区名(G32 遗留,V7)。
 *
 * 修前:`client/src/ui/mainline_hud.ts` 第 4 步两句(键盘 / 触屏)写的是「走出中央营地,踏进另一个区(草原 / 竹林 / 矿丘 / 农田 / 遗迹 ...)」,
 * 这是 `shared/world/design.ts#REGIONS`(设计图世界)的叫法;生产世界(`shared/world/overworld.ts#REGION_DEFS`)的区名是
 * 晨曦镇(出生区)/ 晨曦草甸 / 金秋河谷 / ... / 发条遗迹 / 灯塔岛,**没有「矿丘」「农田」,出生区也不叫「中央营地」**。
 * `scripts/play.ts --world design` 仍能起设计图世界,所以文案必须对两个世界都不说谎。
 *
 * 修后:第 4 步改成不列区名的中性写法(「走出出生的营地 / 镇子,踏进另一个区域」)。
 * 服务端第 4 步认的是两张表区 id 的并集(`MAINLINE_REGION_IDS`,WS-FND-314),文案若点名就只能对一个世界说真话;
 * client 里也不抄第二份区名表(`mainline_hud.ts` 仍零 import)。
 *
 * 本套件守:
 *   1 第 4 步(键盘 / 触屏,经 `planMainlineHud` 与导出的文案表两条路)不含「矿丘」「农田」「中央营地」
 *   2 两张权威区名表(设计图 + 生产)里的**任何**区名都不出现在第 4 步文案里(两个世界都不说谎);前提也在这里钉:生产表没有那三个词
 *   3 七句键盘 + 七句触屏(六步 + 收尾)全文都不含任何区名(别处将来补文案时不许把区名带回来)
 *   4 触屏第 4 步仍说「摇杆」那层意思、仍没有文字按钮名、两个版本长度 ≤ 60(版面按「最多三行」封顶,见 mainline_line.ts)
 *   5 client 源码(去注释)里没有任何区名字面量,也没有 import ⇒ 没有手抄第二份区名表
 *
 * ⚠️ 诚实边界:全部读数来自纯函数与源码文本,**没有真浏览器画面**;第 4 步措辞是否「好读」是主观判断,这里只钉「不说谎」与版面上界。
 * ⚠️ 其余五步与收尾文案「一字不动」由 WS-FND-311 的 FND311-12 / FND311-13 字面量钉着(本套件不重复抄一份)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-316-mainline-region-copy.test.ts
 */

import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { REGIONS } from '../shared/world/design.ts';
import { REGION_DEFS } from '../shared/world/overworld.ts';
import {
  MAINLINE_HUD_DONE_TEXT,
  MAINLINE_HUD_ROWS,
  MAINLINE_HUD_TOUCH_DONE_TEXT,
  MAINLINE_HUD_TOUCH_ROWS,
  planMainlineHud,
  type MainlineHudView,
} from '../client/src/ui/mainline_hud.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

const DESIGN_NAMES: readonly string[] = REGIONS.map((r) => r.name);
const PROD_NAMES: readonly string[] = REGION_DEFS.map((r) => r.name);
const ALL_NAMES: readonly string[] = [...new Set([...DESIGN_NAMES, ...PROD_NAMES])];
const OLD_ONLY = ['矿丘', '农田', '中央营地'] as const;

const STEP_IDS = ['gather', 'craft', 'place', 'travel', 'hunt', 'boss'];
const viewOf = (i: number, done = false): MainlineHudView => ({ step: i + 1, stepId: STEP_IDS[i]!, done, progress: i / 6 });
const kb = (i: number): string => planMainlineHud(viewOf(i)).text;
const tc = (i: number): string => planMainlineHud(viewOf(i), { touch: true }).text;
/** 第 4 步的四条读路径:planMainlineHud × 键盘 / 触屏,加两张导出表的 hint。 */
const STEP4: readonly [string, string][] = [
  ['键盘 planMainlineHud', kb(3)],
  ['触屏 planMainlineHud', tc(3)],
  ['键盘 MAINLINE_HUD_ROWS', MAINLINE_HUD_ROWS[3]!.hint],
  ['触屏 MAINLINE_HUD_TOUCH_ROWS', MAINLINE_HUD_TOUCH_ROWS[3]!.hint],
];

test('FND316-1 第 4 步(键盘 / 触屏 × 函数 / 导出表)不含「矿丘」「农田」「中央营地」(这三个词在生产世界里不存在)', () => {
  for (const [what, text] of STEP4) {
    for (const w of OLD_ONLY) ok(!text.includes(w), `${what} 不含「${w}」(实得:${text})`);
  }
});

test('FND316-2 两张权威区名表里的任何区名都不出现在第 4 步文案里(设计图世界与生产世界都不说谎);前提:区名表读到的就是任务里说的那些', () => {
  /* 前提钉住,免得区名表被改空 / 改名后本判据恒真。 */
  ok(DESIGN_NAMES.length >= 12 && PROD_NAMES.length >= 11, `两张表都读到了(设计图 ${DESIGN_NAMES.length} 个 / 生产 ${PROD_NAMES.length} 个)`);
  for (const w of OLD_ONLY) ok(DESIGN_NAMES.includes(w), `前提:设计图区名表里有「${w}」`);
  for (const w of OLD_ONLY) ok(!PROD_NAMES.some((n) => n.includes(w)), `前提:生产区名表里没有「${w}」(也没有以它为子串的区名)`);
  ok(PROD_NAMES.includes('晨曦镇') && PROD_NAMES.includes('发条遗迹'), '前提:生产区名表里有出生区「晨曦镇」与「发条遗迹」');
  for (const [what, text] of STEP4) {
    for (const n of ALL_NAMES) ok(!text.includes(n), `${what} 不含区名「${n}」(点了设计图名 ⇒ 生产世界说谎;点了生产名 ⇒ 设计图世界说谎;实得:${text})`);
  }
});

test('FND316-3 七句键盘 + 七句触屏文案(六步 + 收尾)全文都不含任何区名', () => {
  const all: [string, string][] = [];
  for (let i = 0; i < 6; i += 1) { all.push([`键盘第 ${i + 1} 步`, kb(i)]); all.push([`触屏第 ${i + 1} 步`, tc(i)]); }
  all.push(['键盘收尾', planMainlineHud(viewOf(5, true)).text], ['触屏收尾', planMainlineHud(viewOf(5, true), { touch: true }).text]);
  all.push(['导出键盘收尾', MAINLINE_HUD_DONE_TEXT], ['导出触屏收尾', MAINLINE_HUD_TOUCH_DONE_TEXT]);
  eq(all.length, 16, '前提:16 句都读到了');
  for (const [what, text] of all) for (const n of ALL_NAMES) ok(!text.includes(n), `${what} 不含区名「${n}」(实得:${text})`);
});

test('FND316-4 第 4 步版面与按钮名:触屏仍说摇杆、没有文字按钮名、两版长度 ≤ 60、仍是「出发」那一步、键盘与触屏两句不同', () => {
  const k = kb(3);
  const t = tc(3);
  ok(t.includes('按住屏幕拖出摇杆'), `触屏第 4 步保留「按住屏幕拖出摇杆」(311 钉着:第 4 步没有文字按钮,说的是摇杆;实得:${t})`);
  eq([...t.matchAll(/「([^」]+)」/g)].map((m) => m[1]), [], '触屏第 4 步没有「」按钮名');
  ok(!/按 [0-9A-Za-z]|空格|键/.test(t), '触屏第 4 步不含键名');
  ok(k.length <= 60, `键盘第 4 步长度 ${k.length} ≤ 60`);
  ok(t.length <= 60, `触屏第 4 步长度 ${t.length} ≤ 60`);
  ok(k.startsWith('□ 主线 4/6 出发:') && t.startsWith('□ 主线 4/6 出发:'), '两版都以「□ 主线 4/6 出发:」起头');
  ok(k !== t, '键盘与触屏第 4 步两句不同');
  ok(/出生/.test(k) && /出生/.test(t), '两版都用「出生」指代出发点(不点世界专属的区名)');
  ok(/另一个区域/.test(k) && /另一个区域/.test(t), '两版都说「另一个区域」');
});

test('FND316-5 client 里没有手抄第二份区名表:mainline_hud.ts 去注释后不含任何区名字面量,也零 import', () => {
  const code = strip(src('client/src/ui/mainline_hud.ts'));
  for (const n of ALL_NAMES) ok(!code.includes(n), `mainline_hud.ts(去注释)不含区名「${n}」`);
  eq([...code.matchAll(/^\s*import\s/gm)].length, 0, 'mainline_hud.ts 仍零 import(纯函数;区名只从服务端 / shared 的权威表来,不在 client 抄一份)');
});

report('WS-FND-316');

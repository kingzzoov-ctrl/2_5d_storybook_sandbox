/**
 * WS-FND-909:手机上「炼」「悬」两个浮钮要整个在屏内、不压顶部按钮栏;竖着拿时不压主线提示卡。
 *
 * 两钮按离底边的固定距离摆,屏一矮就往上顶。2026-12-28 实拍改前:568×320 两钮在屏外,
 * 667×325、844×340 压在按钮栏右端,320×568 的「悬」压住主线提示末尾。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const HTML = read('../client/index.html');
const SIZE = 56;

/** 浮钮的内联定位:源码里 `const S_ENTRY` 起头那段的 right / bottom。 */
function inline(file: string): { right: number; bottom: number } {
  const src = read(file);
  const at = src.indexOf('const S_ENTRY');
  const head = src.slice(at, at + 400);
  const right = /right:calc\((\d+)px/.exec(head);
  const bottom = /bottom:calc\((\d+)px/.exec(head);
  if (at < 0 || right === null || bottom === null) throw new Error(`${file} 里读不到浮钮定位`);
  return { right: Number(right[1]), bottom: Number(bottom[1]) };
}

const ENTRIES = {
  alchemy_entry: inline('../client/src/ui/alchemy_panel.ts'),
  bounty_entry: inline('../client/src/ui/bounty_panel.ts'),
};
type Id = keyof typeof ENTRIES;

/* 只从 <style> 里取段:注释掉的规则、放进脚本里的样式,浏览器都不会让它生效。
   先去掉网页注释和脚本,再取样式块,最后剥注释(走到这步只剩样式注释)。 */
const MARKUP = HTML.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, ' ');
const CSS = stripComments([...MARKUP.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
  .map((m) => m[1]!).join('\n'));
const MEDIA = [...CSS.matchAll(/@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)]
  .map((m) => ({ query: m[1]!.trim(), inner: m[2]! }));

/** 本判据量的就是触屏;别的条件直接报错,不猜。 */
function applies(query: string, vw: number, vh: number): boolean {
  return query.split(/\s+and\s+/).every((cond) => {
    if (cond === '(pointer: coarse)') return true;
    const m = /^\((max|min)-(width|height):\s*(\d+)px\)$/.exec(cond);
    if (m === null) throw new Error(`不认这个媒体条件:${cond}`);
    const size = m[2] === 'width' ? vw : vh;
    return m[1] === 'max' ? size <= Number(m[3]) : size >= Number(m[3]);
  });
}

interface Rect { l: number; t: number; r: number; b: number }

/** 内联定位打底,成立的媒体段按源码顺序用 `!important` 覆盖(后写的赢)。 */
function rectOf(id: Id, vw: number, vh: number): Rect {
  const pos: { left: number | null; top: number | null; right: number | null; bottom: number | null } =
    { left: null, top: null, right: ENTRIES[id].right, bottom: ENTRIES[id].bottom };
  // 矮窄屏的媒体段会把钮缩小,宽高也得跟着样式走,否则量的是不存在的大钮。
  const size = { width: SIZE, height: SIZE };
  for (const block of MEDIA) {
    if (!applies(block.query, vw, vh)) continue;
    for (const rule of block.inner.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!rule[1]!.split(',').some((s) => s.trim() === `#${id}`)) continue;
      for (const d of rule[2]!.matchAll(/(?:^|;)\s*(left|right|top|bottom)\s*:\s*([^;]+?)\s*!important/g)) {
        pos[d[1] as keyof typeof pos] = d[2] === 'auto' ? null : Number(/(\d+)px/.exec(d[2]!)![1]);
      }
      for (const d of rule[2]!.matchAll(/(?:^|;)\s*(width|height)\s*:\s*(\d+)px\s*!important/g)) {
        size[d[1] as keyof typeof size] = Number(d[2]);
      }
    }
  }
  const l = pos.left ?? vw - pos.right! - size.width;
  const t = pos.top ?? vh - pos.bottom! - size.height;
  return { l, t, r: l + size.width, b: t + size.height };
}

const hit = (a: Rect, b: Rect): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
/** 顶部按钮栏:真浏览器量得离右 8、离上 8、332×44。 */
const toolbar = (vw: number): Rect => ({ l: vw - 340, t: 8, r: vw - 8, b: 52 });
const LANDSCAPE = [
  [568, 320], [667, 375], [740, 360], [844, 390], [932, 430], [568, 270], [667, 325], [844, 340],
] as const;
/** 又矮又窄:按离底边的固定距离摆,两钮会顶出屏外。 */
const SHORT_NARROW = [[320, 320], [390, 343], [479, 292]] as const;
const PORTRAIT = [[320, 568], [360, 640], [390, 844]] as const;
/** 竖着拿时主线提示卡两行的最低下沿。 */
const MAINLINE_BOTTOM = 192;
/** 矮的宽屏上,「合成」「放置」那一列的左缘离屏右 132(844×340 实拍)。 */
const ACTION_COLUMN = 132;

test('FND909-1 前提:两钮的内联定位读到了,页面里有按屏高分档的规则', () => {
  eq(ENTRIES.alchemy_entry.bottom, 308, '「炼」');
  eq(ENTRIES.bounty_entry.bottom, 372, '「悬」');
  ok(MEDIA.some((b) => b.query.includes('max-height')), '有按屏高分档的媒体段');
});

test('FND909-2 ★ 横着拿:两钮整个在屏内,不压按钮栏,互不相压', () => {
  for (const [vw, vh] of LANDSCAPE) {
    const a = rectOf('alchemy_entry', vw, vh);
    const b = rectOf('bounty_entry', vw, vh);
    for (const [name, r] of [['炼', a], ['悬', b]] as const) {
      ok(r.l >= 0 && r.t >= 0 && r.r <= vw && r.b <= vh, `${vw}×${vh}「${name}」出屏:${JSON.stringify(r)}`);
      ok(!hit(r, toolbar(vw)), `${vw}×${vh}「${name}」压按钮栏:${JSON.stringify(r)}`);
    }
    ok(!hit(a, b), `${vw}×${vh} 两钮相压`);
  }
});

test('FND909-3 ★ 矮的宽屏:两钮在「合成」「放置」那一列左边', () => {
  for (const [vw, vh] of [[667, 325], [844, 340]] as const) {
    for (const id of ['alchemy_entry', 'bounty_entry'] as const) {
      ok(rectOf(id, vw, vh).r <= vw - ACTION_COLUMN, `${vw}×${vh} ${id} 伸进了那一列`);
    }
  }
});

test('FND909-4 ★ 竖着拿:两钮都在主线提示卡下面,互不相压', () => {
  for (const [vw, vh] of PORTRAIT) {
    const a = rectOf('alchemy_entry', vw, vh);
    const b = rectOf('bounty_entry', vw, vh);
    ok(a.t >= MAINLINE_BOTTOM && b.t >= MAINLINE_BOTTOM, `${vw}×${vh} 顶进提示卡:炼 ${a.t} 悬 ${b.t}`);
    ok(!hit(a, b), `${vw}×${vh} 两钮相压`);
  }
});

test('FND909-5 够高的竖屏保持原位', () => {
  eq(rectOf('alchemy_entry', 390, 844).t, 844 - ENTRIES.alchemy_entry.bottom - SIZE, '「炼」没动');
  eq(rectOf('bounty_entry', 390, 844).t, 844 - ENTRIES.bounty_entry.bottom - SIZE, '「悬」没动');
});

test('FND909-6 ★ 又矮又窄:两钮整个在屏内,不压按钮栏,互不相压', () => {
  for (const [vw, vh] of SHORT_NARROW) {
    const a = rectOf('alchemy_entry', vw, vh);
    const b = rectOf('bounty_entry', vw, vh);
    for (const [name, r] of [['炼', a], ['悬', b]] as const) {
      ok(r.l >= 0 && r.t >= 0 && r.r <= vw && r.b <= vh, `${vw}×${vh}「${name}」出屏:${JSON.stringify(r)}`);
      ok(!hit(r, toolbar(vw)), `${vw}×${vh}「${name}」压按钮栏:${JSON.stringify(r)}`);
    }
    ok(!hit(a, b), `${vw}×${vh} 两钮相压`);
  }
});

report('WS-FND-909');

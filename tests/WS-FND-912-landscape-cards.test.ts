/**
 * WS-FND-912:手机横着拿时,主线提示卡和目标卡要让开右侧动作钮和正中的主角(G105 第 2 步)。
 *
 * 2026-12-28 无头浏览器实拍:667 宽及以下主线卡伸到动作钮底下;矮屏上主线卡横在主角身上;
 * 568×320 的目标卡盖住主角头顶。这里按 `client/index.html` 的样式推算,不开浏览器。
 * 尺子只认加减法的 `calc` 和外面套的一层 `min()`,别的写法直接报错,不猜。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
const CSS = read('../client/index.html').replace(/\/\*[\s\S]*?\*\//g, ' ');
const LINE = read('../client/src/ui/mainline_line.ts');

/* 主线卡自带左距 8px;没设 border-box 时,左右内边距和边框要另加。 */
const CARD_LEFT = 8;
const CARD_EXTRA = LINE.includes('box-sizing:border-box') ? 0 : 24;
/* 右侧动作钮列的左缘 = 屏宽 − 132(右距 76 + 钮宽 56,四种窄横屏实测一致)。 */
const ACTIONS_FROM_RIGHT = 132;
/* 主角画在屏幕正中,左右各留 28px。 */
const HERO_HALF = 28;
/* 血量卡在 ≤640 宽时占 x 10..230(实测)。 */
const ME_RIGHT = 230;

function mediaBlocks(): { query: string; body: string }[] {
  const out: { query: string; body: string }[] = [];
  for (let at = CSS.indexOf('@media'); at >= 0; at = CSS.indexOf('@media', at + 1)) {
    const open = CSS.indexOf('{', at);
    let depth = 1;
    let i = open + 1;
    for (; i < CSS.length && depth > 0; i += 1) {
      if (CSS[i] === '{') depth += 1;
      else if (CSS[i] === '}') depth -= 1;
    }
    out.push({ query: CSS.slice(at + '@media'.length, open).trim(), body: CSS.slice(open + 1, i - 1) });
  }
  return out;
}
const BLOCKS = mediaBlocks();

function applies(query: string, vw: number, vh: number): boolean {
  return query.split(/\s+and\s+/).every((c) => {
    if (c === '(pointer: coarse)') return true;
    if (c === '(orientation: landscape)') return vw > vh;
    if (c === '(orientation: portrait)') return vw <= vh;
    const m = /^\((min|max)-(width|height):\s*(\d+)px\)$/.exec(c);
    if (!m) throw new Error(`尺子不认这个媒体条件:${c}`);
    const size = m[2] === 'width' ? vw : vh;
    return m[1] === 'min' ? size >= Number(m[3]) : size <= Number(m[3]);
  });
}

/** 这个视口下媒体段给 `#id` 的某条声明,后写的赢;没有就是 null。 */
function css(id: string, prop: string, vw: number, vh: number): string | null {
  let value: string | null = null;
  for (const b of BLOCKS) {
    if (!b.body.includes(`#${id}`) || !applies(b.query, vw, vh)) continue;
    for (const rule of b.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!rule[1]!.split(',').some((s) => s.trim() === `#${id}`)) continue;
      for (const decl of rule[2]!.split(';')) {
        const colon = decl.indexOf(':');
        if (decl.slice(0, colon).trim() === prop) value = decl.slice(colon + 1).replace('!important', '').trim();
      }
    }
  }
  return value;
}

/** 只认 px、vw 的加减;安全区按 0 算。 */
function len(value: string | null, vw: number): number {
  if (value === null) throw new Error('这个视口下没有这条声明');
  const noEnv = value.replace(/env\([^)]*\)/g, '0px');
  const least = /^min\((.*)\)$/.exec(noEnv);
  if (least) return Math.min(...least[1]!.split(',').map((part) => len(part.trim(), vw)));
  const flat = noEnv.replace(/calc|[()]/g, ' ').trim();
  let total = 0;
  let sign = 1;
  for (const token of flat.split(/\s+/)) {
    if (token === '+') sign = 1;
    else if (token === '-') sign = -1;
    else {
      const m = /^(\d+(?:\.\d+)?)(px|vw)$/.exec(token);
      if (!m) throw new Error(`尺子不认这个长度:${value}`);
      total += sign * (m[2] === 'vw' ? (Number(m[1]) * vw) / 100 : Number(m[1]));
      sign = 1;
    }
  }
  return total;
}

/* 页面样式给了 border-box,max-width / max-height 就含内边距和边框,不能再另加。 */
const borderBox = (vw: number, vh: number): boolean => css('mainline_line', 'box-sizing', vw, vh) === 'border-box';
const cardRight = (vw: number, vh: number): number =>
  CARD_LEFT + len(css('mainline_line', 'max-width', vw, vh), vw) + (borderBox(vw, vh) ? 0 : CARD_EXTRA);

test('FND912-1 ★ 窄横屏:主线卡右端收在右侧动作钮左边', () => {
  for (const [vw, vh] of [[568, 270], [568, 320], [667, 325], [667, 375]] as const) {
    const right = cardRight(vw, vh);
    ok(right <= vw - ACTIONS_FROM_RIGHT, `${vw}x${vh}:卡右端 ${right},钮左缘 ${vw - ACTIONS_FROM_RIGHT}`);
  }
});

test('FND912-2 ★ 矮横屏:主线卡停在主角左边', () => {
  for (const [vw, vh] of [[568, 320], [667, 325], [667, 375], [740, 360], [844, 340], [844, 390], [932, 430]] as const) {
    const right = cardRight(vw, vh);
    ok(right <= vw / 2 - HERO_HALF, `${vw}x${vh}:卡右端 ${right},主角左缘 ${vw / 2 - HERO_HALF}`);
  }
});

test('FND912-3 ★ 568×320:目标卡在血量卡和主角右边、动作钮左边', () => {
  const left = len(css('gh_target', 'left', 568, 320), 568);
  const width = len(css('gh_target', 'width', 568, 320), 568);
  ok(left >= ME_RIGHT, `目标卡左端 ${left} 压进血量卡`);
  ok(left >= 568 / 2 + HERO_HALF, `目标卡左端 ${left} 压在主角头上`);
  ok(left + width <= 568 - ACTIONS_FROM_RIGHT, `目标卡右端 ${left + width} 进了动作钮列`);
  ok(width >= 100, `目标卡窄到放不下名字:${width}`);
});

test('FND912-4 竖着拿:主线卡不套这两条限宽', () => {
  for (const [vw, vh] of [[320, 568], [390, 844]] as const) {
    eq(css('mainline_line', 'max-width', vw, vh), null, `${vw}x${vh}`);
  }
});

test('FND912-5 ★ 限宽以后卡高仍放得下提示:矮屏四行,其余窄屏三行', () => {
  for (const [vw, vh, lines] of [[568, 270, 4], [568, 320, 4], [667, 375, 4], [844, 390, 4], [667, 600, 3]] as const) {
    const inner = len(css('mainline_line', 'max-height', vw, vh), vw) - (borderBox(vw, vh) ? 12 : 0);
    ok(inner >= lines * 16, `${vw}x${vh}:正文高 ${inner},要 ${lines} 行`);
  }
});

/* 这一档目标卡仍横过屏幕正中(主角遮挡记在缺口表),这里只要它让开血量卡和动作钮。 */
test('FND912-6 ★ 480～559 宽的横屏:目标卡让开血量卡和右侧动作钮', () => {
  for (const [vw, vh] of [[480, 270], [540, 320]] as const) {
    const left = len(css('gh_target', 'left', vw, vh), vw);
    const width = len(css('gh_target', 'width', vw, vh), vw);
    ok(left >= ME_RIGHT, `${vw}x${vh}:目标卡左端 ${left} 压进血量卡`);
    ok(left + width <= vw - ACTIONS_FROM_RIGHT, `${vw}x${vh}:目标卡右端 ${left + width} 进了动作钮列`);
    ok(width >= 100, `${vw}x${vh}:目标卡窄到放不下名字:${width}`);
  }
});

report('WS-FND-912');

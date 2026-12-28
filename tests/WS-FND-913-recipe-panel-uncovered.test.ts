/**
 * WS-FND-913:手机上开着配方面板时,压在它上面的网页控件要收起;横着拿时背包和配方面板都不被状态卡压住。
 *
 * 2026-12-28 无头浏览器 568×320 实拍:配方面板开着时,右侧动作钮和快捷栏盖住列表,「炼」「悬」盖住标题,
 * 血量卡和主线提示卡盖住材料清单。原来的收起规则只认背包(WS-FND-906)。
 * 尺子只认本判据用到的几种屏幕条件,别的条件直接报错,不猜。
 */
import { readFileSync } from 'node:fs';
import { ok, report, test } from '../shared/testing/harness.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/* 注释掉的规则和代码不算生效。 */
const stripComments = (s: string): string =>
  s.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

interface Rule { query: string; selectors: string[]; body: string }

/** 按花括号配对切出样式规则;`@media` 段里的规则带上它的屏幕条件。 */
function rulesOf(css: string, query: string): Rule[] {
  const out: Rule[] = [];
  let at = 0;
  for (let open = css.indexOf('{'); open >= 0; open = css.indexOf('{', at)) {
    let depth = 1;
    let end = open + 1;
    for (; end < css.length && depth > 0; end += 1) {
      if (css[end] === '{') depth += 1;
      else if (css[end] === '}') depth -= 1;
    }
    const head = css.slice(at, open).trim();
    const body = css.slice(open + 1, end - 1);
    if (head.startsWith('@media')) out.push(...rulesOf(body, head.slice('@media'.length).trim()));
    else out.push({ query, selectors: head.split(',').map((s) => s.trim()), body });
    at = end;
  }
  return out;
}

const page = stripComments(read('../client/index.html'));
const RULES = rulesOf(page.split('<style>').slice(1).map((p) => p.split('</style>')[0]!).join('\n'), '');

/** 本判据量的就是触屏,所以 `pointer: coarse` 恒成立。 */
function applies(query: string, vw: number, vh: number): boolean {
  if (query === '') return true;
  return query.split(/\s+and\s+/).every((cond) => {
    if (cond === '(pointer: coarse)') return true;
    const m = /^\((min|max)-(width|height):\s*(\d+)px\)$/.exec(cond);
    if (!m) throw new Error(`尺子不认这个媒体条件:${cond}`);
    const have = m[2] === 'width' ? vw : vh;
    return m[1] === 'max' ? have <= Number(m[3]) : have >= Number(m[3]);
  });
}

const hidden = (cls: string, sel: string, vw: number, vh: number): boolean => RULES.some((r) =>
  r.selectors.includes(`body.${cls} ${sel}`)
  && /display:\s*none\s*!important/.test(r.body)
  && applies(r.query, vw, vh));

const LANDSCAPE = [[568, 320], [667, 375], [844, 390], [932, 430]] as const;
const PORTRAIT = [[320, 568], [390, 844]] as const;
const CONTROLS = ['#touch_actions', '#gh_hotbar', '#gh_dismantle', '#alchemy_entry', '#bounty_entry',
  '[data-action-key="e"]', '[data-action-key="f"]'];
const CARDS = ['#gh_me', '#gh_target', '#mainline_line'];

test('FND913-1 ★ 配方面板开着:右侧动作钮、快捷栏、「炼」「悬」都收起', () => {
  for (const [vw, vh] of [...LANDSCAPE, ...PORTRAIT]) {
    for (const sel of CONTROLS) ok(hidden('recipe-open', sel, vw, vh), `${vw}×${vh} ${sel}`);
  }
});

test('FND913-2 按钮栏不收,否则关不上面板', () => {
  for (const cls of ['bag-open', 'recipe-open']) {
    for (const [vw, vh] of [...LANDSCAPE, ...PORTRAIT]) {
      ok(!hidden(cls, '#touch_bar', vw, vh), `${cls} ${vw}×${vh}`);
    }
  }
});

test('FND913-3 ★ 横着拿:背包、配方面板开着时三张状态卡收起', () => {
  for (const cls of ['bag-open', 'recipe-open']) {
    for (const [vw, vh] of LANDSCAPE) {
      for (const sel of CARDS) ok(hidden(cls, sel, vw, vh), `${cls} ${vw}×${vh} ${sel}`);
    }
  }
});

test('FND913-4 竖着拿:状态卡照常显示', () => {
  for (const cls of ['bag-open', 'recipe-open']) {
    for (const [vw, vh] of PORTRAIT) {
      for (const sel of CARDS) ok(!hidden(cls, sel, vw, vh), `${cls} ${vw}×${vh} ${sel}`);
    }
  }
});

test('FND913-5 ★ 只在手机上、配方面板开着时打这个标记', () => {
  const main = stripComments(read('../client/src/main.ts'));
  ok(main.includes("classList.toggle('recipe-open', coarsePointer && panel === UiPanel.RECIPE_TREE)"),
    'main.ts 里没有按配方面板开合打标记');
});

report('WS-FND-913');

/**
 * WS-FND-930:手机上画架、音高、组队面板(画在画布上)开着时,压在它们上面的网页控件要收起;
 * 背包、配方面板开着时说话提示钮也要收起。
 *
 * 2026-12-30 无头浏览器实量:568×270 开组队面板,面板范围内 3294/8580 个采样点被网页节点截走。
 * 页面认面板开合只靠按钮栏那颗钮的高亮色,所以这里真的挂一条按钮栏、真的切面板,核对样式里写的色值认得出来。
 */
import { readFileSync } from 'node:fs';
import { layoutEaselPanel, layoutPartyPanel } from '../client/src/ui/panel_layout.ts';
import { UiPanel } from '../client/src/ui/state_machine.ts';
import { layoutTouchBar, TouchBar, touchButtons } from '../client/src/ui/touch_bar.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/* 注释掉的规则不算生效。 */
const page = read('../client/index.html').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

interface Rule { query: string; head: string; body: string }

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
    else out.push({ query, head, body });
    at = end;
  }
  return out;
}

/** 只在最外层的逗号处切:括号、方括号、引号里的逗号不算。 */
function topSplit(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let last = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i]!;
    if (quote !== '') { if (c === quote) quote = ''; continue; }
    if (c === '"') quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth -= 1;
    else if (c === ',' && depth === 0) { out.push(s.slice(last, i)); last = i + 1; }
  }
  out.push(s.slice(last));
  return out.map((x) => x.replace(/\s+/g, ' ').trim());
}

const RULES = rulesOf(page.split('<style>').slice(1).map((p) => p.split('</style>')[0]!).join('\n'), '');
const HIDING = RULES.filter((r) => /(^|;|\s)display:\s*none\s*!important/.test(r.body));

/** 本判据量的就是触屏,所以 `pointer: coarse` 恒成立;别的条件不认识就报错,不猜。 */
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

/** `body:has(…) 目标` 这类规则:拆出它认的面板、认的色值、收起的目标。 */
const CANVAS_RULES = HIDING.filter((r) => r.head.startsWith('body:has(')).map((r) => {
  let depth = 1;
  let end = 'body:has('.length;
  for (; end < r.head.length && depth > 0; end += 1) {
    if (r.head[end] === '(') depth += 1;
    else if (r.head[end] === ')') depth -= 1;
  }
  const has = r.head.slice(0, end);
  const rest = r.head.slice(end).trim();
  return {
    query: r.query,
    panels: [...has.matchAll(/data-touch-id="panel:([A-Z_]+)"/g)].map((m) => m[1]!),
    color: /\[style\*="([^"]+)"\]/.exec(has)?.[1] ?? '',
    targets: rest.startsWith(':is(') && rest.endsWith(')') ? topSplit(rest.slice(4, -1)) : [rest],
  };
});

const LANDSCAPE = [[568, 270], [568, 320], [667, 325], [667, 375], [740, 360], [844, 340], [844, 390], [932, 430]] as const;
const PORTRAIT = [[320, 568], [390, 844]] as const;
const BAR_BUT_CLOSE = '#touch_bar > :not([data-touch-id="close"])';
const CONTROLS = ['#touch_actions', '#alchemy_entry', '#bounty_entry', '#nameplates', '#gh_prompt', '#gh_hotbar',
  '#gh_dismantle', '#gh_bobo_altar_read', '[data-action-key="e"]', '[data-action-key="f"]'];
const CARDS = ['#gh_me', '#gh_target', '#mainline_line'];
const CANVAS_PANELS = touchButtons().map((b) => b.id).filter((id) => id.startsWith('panel:'))
  .map((id) => id.slice('panel:'.length))
  .filter((p) => p !== UiPanel.INVENTORY && p !== UiPanel.RECIPE_TREE);

const canvasHidden = (vw: number, vh: number): string[] =>
  CANVAS_RULES.filter((r) => applies(r.query, vw, vh)).flatMap((r) => r.targets);
const classHidden = (cls: string, sel: string, vw: number, vh: number): boolean =>
  HIDING.some((r) => applies(r.query, vw, vh) && topSplit(r.head).includes(`body.${cls} ${sel}`));

test('FND930-1 前提:默认顶栏在这些横屏尺寸上确实压着画架面板', () => {
  for (const [w, h] of LANDSCAPE) {
    const bar = layoutTouchBar(w, h).bar;
    const p = layoutEaselPanel(w, h).panel;
    ok(bar.x < p.x + p.w && bar.x + bar.w > p.x && bar.y < p.y + p.h && bar.y + bar.h > p.y, `${w}x${h}`);
  }
});

test('FND930-2 样式认的面板 = 顶栏里除背包、配方外的全部面板', () => {
  ok(CANVAS_RULES.length > 0, '没有画布面板的收起规则');
  for (const r of CANVAS_RULES) eq([...r.panels].sort(), [...CANVAS_PANELS].sort(), r.query);
});

test('FND930-3 ★ 真挂一条顶栏:样式认的色值只出现在开着的那颗钮上', () => {
  interface Stub { style: Record<string, string>; dataset: Record<string, string> }
  const made: Stub[] = [];
  const doc = {
    defaultView: null,
    createElement: () => {
      const e = { style: {}, dataset: {}, setAttribute() {}, appendChild() {}, addEventListener() {} };
      made.push(e);
      return e;
    },
  };
  const bar = new TouchBar(() => {});
  bar.mount({ ownerDocument: doc, appendChild() {} } as unknown as HTMLElement);
  const buttons = made.filter((e) => e.dataset.touchId !== undefined);
  eq(buttons.length, touchButtons().length, '按钮都挂上了');
  ok(CANVAS_RULES.every((r) => r.color !== ''), '规则里要写明认哪个色值');
  for (const panel of [...CANVAS_PANELS, UiPanel.NONE] as UiPanel[]) {
    bar.setActivePanel(panel);
    for (const { color } of CANVAS_RULES) {
      const lit = buttons.filter((b) => Object.values(b.style).join(';').includes(color)).map((b) => b.dataset.touchId);
      eq(lit, panel === UiPanel.NONE ? [] : [`panel:${panel}`], `开着 ${panel}`);
    }
  }
});

test('FND930-4 ★ 三个画布面板开着:浮着的控件和名牌收起;状态卡只在会压到面板的高度收', () => {
  for (const [w, h] of [...LANDSCAPE, ...PORTRAIT]) {
    const got = canvasHidden(w, h);
    for (const sel of CONTROLS) ok(got.includes(sel), `${w}x${h} ${sel}`);
    ok(!got.includes('#touch_bar'), `${w}x${h} 顶栏整条收掉就关不上面板了`);
  }
  for (const sel of CARDS) {
    for (const [w, h] of [...LANDSCAPE, [320, 568] as const]) ok(canvasHidden(w, h).includes(sel), `${w}x${h} ${sel}`);
    ok(!canvasHidden(390, 844).includes(sel), `390x844 碰不到,不该收 ${sel}`);
  }
  const src = ['ui/touch_actions.ts', 'ui/alchemy_panel.ts', 'ui/bounty_panel.ts', 'ui/mainline_hud.ts',
    'ui/mainline_line.ts', 'ui/game_hud.ts', 'three/boot.ts', 'main.ts'].map((f) => read(`../client/src/${f}`)).join('\n');
  for (const sel of [...CONTROLS, ...CARDS].filter((s) => s.startsWith('#'))) ok(src.includes(`'${sel.slice(1)}'`), `源码里没有 ${sel}`);
});

test('FND930-5 顶栏:横屏只留「关」,竖屏照常', () => {
  for (const [w, h] of LANDSCAPE) ok(canvasHidden(w, h).includes(BAR_BUT_CLOSE), `${w}x${h}`);
  for (const [w, h] of PORTRAIT) ok(!canvasHidden(w, h).includes(BAR_BUT_CLOSE), `${w}x${h}`);
});

test('FND930-6 ★ 背包、配方开着:说话提示钮收起', () => {
  for (const cls of ['bag-open', 'recipe-open']) {
    for (const [w, h] of [...LANDSCAPE, ...PORTRAIT]) ok(classHidden(cls, '#gh_prompt', w, h), `${cls} ${w}x${h}`);
  }
});

test('FND930-7 竖屏开配方只留「关」;开背包顶栏照常', () => {
  for (const [w, h] of PORTRAIT) {
    ok(classHidden('recipe-open', BAR_BUT_CLOSE, w, h), `recipe-open ${w}x${h}`);
    ok(!classHidden('bag-open', BAR_BUT_CLOSE, w, h), `bag-open ${w}x${h}`);
  }
});

test('FND930-8 ★ 568×270 开组队:挪过的「关」不压任何一档,也不压当前档文字', () => {
  const [w, h] = [568, 270] as const;
  const party = layoutPartyPanel(w, h, 4);
  const close = layoutTouchBar(w, h).buttons.find((b) => b.id === 'close')!.rect;
  const overRows = (r: { x: number; y: number; w: number; h: number }): boolean =>
    party.rows.some((p) => r.x < p.x + p.w && r.x + r.w > p.x && r.y < p.y + p.h && r.y + r.h > p.y);
  ok(overRows(close), '前提:默认位置的「关」压着一档');
  const rule = RULES.find((r) => r.head.startsWith('body:has(') && r.head.includes('panel:PARTY')
    && r.head.endsWith('#touch_bar > [data-touch-id="close"]') && applies(r.query, w, h));
  ok(rule !== undefined, '568×270 没有挪「关」的规则');
  eq(/\[style\*="([^"]+)"\]/.exec(rule!.head)?.[1], CANVAS_RULES[0]!.color, '认的色值和收起规则一致');
  for (const decl of [/left:\s*auto\s*!important/, /right:\s*env\(safe-area-inset-right, 0px\)\s*!important/,
    /top:\s*env\(safe-area-inset-top, 0px\)\s*!important/]) ok(decl.test(rule!.body), `贴右上角 ${decl}`);
  const width = Number(/(?:^|;|\s)width:\s*(\d+)px\s*!important/.exec(rule!.body)?.[1]);
  ok(width >= 40, '触区宽不小于 40px');
  const moved = { x: w - width, y: 0, w: width, h: close.h };
  ok(!overRows(moved), '不压任何一档');
  ok(moved.x >= party.title.x + party.title.w, '不压当前档文字');
});

report('WS-FND-930');

/**
 * WS-FND-226 · 触屏 HUD 版面不相交(G10 的版面半边):手机上各个卡片、按钮、面板、快捷栏互相不压。
 *
 * 真浏览器取证(2026-11-30,四个视口 390×844 / 360×640 / 412×915 / 844×390)量出的相交:
 *   - 合成面板盖住血条卡(179×44px);面板盖住血条卡里的血条与文字
 *   - HUD 飘字条、NPC 提示卡压到「合成 / 放置」圆钮(35×52、35×36px),点提示卡真命中的是放置钮
 *   - 飘字条与提示卡互相压(195×8px);合成飘字(touch_notice)与飘字条互相压
 *   - 「采集」钮离快捷栏只有 3px
 *   - 近期还发现:拾取提示卡「点这里拾取「云朵棉花」×2」右端的「×2」被「放置」钮压住(228 的真浏览器取证)
 *
 * 判据怎么量:不靠浏览器。真实的 `createGameHud` / `createTouchActions` 往假 DOM 里挂控件,
 * 取每个元素真实的内联样式串(以及 index.html 里窄屏的覆盖规则),用一把小尺子把
 * `calc()` / `min()` / `env()` / `vw` 算成像素,按「最坏尺寸」(卡片取 max-width × max-height)得到矩形,
 * 再要求任意两个元素的矩形不相交、都在屏内、「采集」钮离快捷栏至少 8px。
 * 样式一改回去(或谁又往这块地方塞了东西),这里就红。
 *
 * ⚠️ 期望值不从被测实现取:四个视口、8px 余量、卡片「最坏两行 56px」的假设、血条卡实测高 74px 都是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-226-touch-layout.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { HOTBAR_SLOTS, createGameHud, hotbarCellPx } from '../client/src/ui/game_hud.ts';
import { createTouchActions } from '../client/src/ui/touch_actions.ts';
import { createAlchemyPanel } from '../client/src/ui/alchemy_panel.ts';
import { createBountyPanel } from '../client/src/ui/bounty_panel.ts';
import { layoutTouchBar } from '../client/src/ui/touch_bar.ts';

/* ───────────── 假 DOM(与 WS-FND-216 同一手法;只留挂载用得到的部分)───────────── */
interface FakeEv {
  target: FakeEl; defaultPrevented: boolean; stopped: boolean;
  preventDefault(): void; stopPropagation(): void;
}
type FakeHandler = (ev: FakeEv) => void;
interface FakeDoc { createElement(tag: string): FakeEl }
interface DomRect { left: number; top: number; right: number; bottom: number }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  scrollTop = 0;
  removed = false;
  rect: DomRect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private handlers = new Map<string, FakeHandler[]>();
  readonly ownerDocument: FakeDoc;
  constructor(ownerDocument: FakeDoc) { this.ownerDocument = ownerDocument; }
  get textContent(): string { return this.text; }
  set textContent(v: string) {
    this.text = v;
    if (v === '') { this.children = []; this.scrollTop = 0; }
  }
  appendChild(c: FakeEl): FakeEl { c.parent = this; this.children.push(c); return c; }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  replaceChildren(...cs: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...cs);
  }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
  addEventListener(type: string, fn: FakeHandler): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): DomRect { return this.rect; }
  remove(): void { this.removed = true; }
  closest(): FakeEl | null { return null; }
}

function walk(e: FakeEl, f: (x: FakeEl) => void): void { f(e); e.children.forEach((c) => walk(c, f)); }
function findEl(root: FakeEl, pred: (x: FakeEl) => boolean, what: string): FakeEl {
  let hit: FakeEl | null = null;
  walk(root, (x) => { if (hit === null && pred(x)) hit = x; });
  if (hit === null) throw new Error(`假 DOM 里找不到 ${what}`);
  return hit;
}

/** 真实控件全部挂上(血条卡 / 目标卡 / 飘字条 / 提示卡 / 快捷栏 / 采集拾取钮 + 合成放置钮 / 合成面板 / 合成飘字)。 */
function mountAll(): FakeEl {
  const doc: FakeDoc = { createElement: () => new FakeEl(doc) };
  const root = new FakeEl(doc);
  createGameHud().mount(root as unknown as HTMLElement, { onAction: () => undefined });
  createTouchActions({
    have: () => ({}),
    craft: () => undefined,
    status: () => '动作入口:待命',
    placeView: () => ({ connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 }),
    sendAction: () => true,
    say: () => undefined,
  }).mount(root as unknown as HTMLElement);
  /* ★ 炼金入口钮(WS-FND-249)也要进相交判据:修前 226 只挂了上面几件,249 加的「炼」钮压住 NPC 提示卡
     (真浏览器 390×844 / 360×640 相交 56×30px)却没有任何判据拦它。面板用全局 `document` 造元素,挂载期间临时设上、挂完还原。 */
  const g = globalThis as unknown as { document?: unknown };
  const savedDocument = g.document;
  g.document = doc;
  try {
    createAlchemyPanel({
      bag: () => [],
      nameOf: () => undefined,
      brew: () => true,
      collect: () => true,
      say: () => undefined,
    }).mount(root as unknown as HTMLElement);
    /* ★ 悬赏板接线(WS-FND-268):悬赏入口钮也要进相交判据(与炼金钮同一教训:新入口钮最容易压住既有元素)。
       端口全是假的:这里只量版面,不发请求。 */
    createBountyPanel({
      list: () => true,
      accept: () => true,
      turnIn: () => true,
      nameOf: () => undefined,
      have: () => 0,
      /* WS-FND-272:发布者端口是必填的;这里只量版面,恒回兜底。226 只挂载、不打开面板,1 Hz 定时器不会起,所以不用注入定时器端口。 */
      issuerOf: () => ({ name: '某位居民', hint: '' }),
      say: () => undefined,
    }).mount(root as unknown as HTMLElement);
  } finally {
    g.document = savedDocument;
  }
  return root;
}

/* ───────────── 一把小尺子:样式串 → 像素 ───────────── */
/** 把 `calc()` / `min()` / `max()` / `env()` / `vw` / `vh` / `px` 写成的长度算成像素(安全区一律按 0)。 */
function px(expr: string, vw: number, vh: number): number {
  let e = expr.replace(/!important/g, '').trim();
  e = e.replace(/env\([^()]*\)/g, '0');
  e = e.replace(/(-?\d+(?:\.\d+)?)vw/g, (_m, n: string) => `(${n}*${vw}/100)`);
  e = e.replace(/(-?\d+(?:\.\d+)?)vh/g, (_m, n: string) => `(${n}*${vh}/100)`);
  e = e.replace(/(\d+(?:\.\d+)?)px/g, '$1');
  e = e.replace(/calc\(/g, '(').replace(/min\(/g, 'Math.min(').replace(/max\(/g, 'Math.max(');
  if (!/^[0-9+\-*/().,\sMathminx]*$/.test(e)) throw new Error(`尺子不认这个长度表达式:${expr} → ${e}`);
  const v = new Function(`return (${e});`)() as unknown;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`长度算不出数:${expr} → ${e}`);
  return v;
}
/** 取样式串里某条声明的值(`padding-right` 不会被当成 `right`)。 */
function decl(css: string, name: string): string | null {
  const m = new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(css);
  return m === null ? null : m[1]!.trim();
}

const HTML = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');

/** 一条媒体规则里的一条「选择器们 { 声明 }」;`ids` 只收 `#id` 选择器(版面覆盖都是按 id 写的)。 */
interface MediaRule { ids: string[]; body: string }
interface MediaBlock { query: string; rules: MediaRule[] }

/** 取出样式里所有 `@media` 段:先去注释,再按花括号配对(段里还有一层花括号)。 */
function mediaBlocks(source: string): MediaBlock[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const out: MediaBlock[] = [];
  const re = /@media([^{]+)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
      i += 1;
    }
    const inner = css.slice(re.lastIndex, i - 1);
    const rules: MediaRule[] = [];
    const rr = /([^{}]+)\{([^{}]*)\}/g;
    let r: RegExpExecArray | null;
    while ((r = rr.exec(inner)) !== null) {
      const ids = r[1]!.split(',').map((x) => x.trim()).filter((x) => x.startsWith('#')).map((x) => x.slice(1));
      rules.push({ ids, body: r[2]! });
    }
    out.push({ query: m[1]!.trim(), rules });
    re.lastIndex = i;
  }
  return out;
}

/** 这个视口下条件成不成立:只认 `(max-width: Npx)` / `(min-width: Npx)` / `(pointer: coarse)`,以及传了屏高时的 `(max-height: Npx)` / `(min-height: Npx)`(本判据量的就是触屏);别的条件 ⇒ 尺子直接报错,不猜。 */
function mediaApplies(query: string, vw: number, vh?: number): boolean {
  return query.split(/\s+and\s+/).every((cond) => {
    const m = /^\(\s*([a-z-]+)\s*:\s*([^)]+?)\s*\)$/.exec(cond.trim());
    if (m === null) throw new Error(`尺子不认这个媒体条件:${cond}`);
    const name = m[1]!;
    const val = m[2]!;
    if (name === 'max-width') return vw <= parseFloat(val);
    if (name === 'min-width') return vw >= parseFloat(val);
    /* 横屏版面按屏高分档。没传屏高就落到下面的报错,不许猜。 */
    if (name === 'max-height' && vh !== undefined) return vh <= parseFloat(val);
    if (name === 'min-height' && vh !== undefined) return vh >= parseFloat(val);
    if (name === 'pointer' && val === 'coarse') return true;
    throw new Error(`尺子不认这个媒体条件:${cond}`);
  });
}

const MEDIA = mediaBlocks(HTML);

/** 某个元素在这个视口下的某条声明:先按源码顺序看 index.html 里所有成立的媒体段的 `!important` 覆盖(后写的赢),没有再看内联样式。 */
function effective(id: string, css: string, prop: string, vw: number, vh: number): string | null {
  let val: string | null = null;
  for (const b of MEDIA) {
    if (!mediaApplies(b.query, vw, vh)) continue;
    for (const r of b.rules) {
      if (!r.ids.includes(id)) continue;
      const d = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;!]+?)\\s*!important`).exec(r.body);
      if (d !== null) val = d[1]!;
    }
  }
  return val ?? decl(css, prop);
}

interface Rect { l: number; t: number; r: number; b: number }
/** 面积为正的相交才算(贴边不算)。 */
const hit = (a: Rect, b: Rect): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const overlapOf = (a: Rect, b: Rect): string =>
  `${(Math.min(a.r, b.r) - Math.max(a.l, b.l)).toFixed(1)}×${(Math.min(a.b, b.b) - Math.max(a.t, b.t)).toFixed(1)}px`;

/** 血条卡实测高(真浏览器:74px);目标卡按「名字 + 血条 + 内边距」估 50px。 */
const ME_CARD_H = 74;
const TARGET_CARD_H = 50;
/** 浮在屏上的文字卡最坏两行:2×18 行高 + 上下内边距 16 + 边框 4。 */
const CARD_WORST_H = 56;
/** 快捷栏:格间距 4、外框 14 与 game_hud 同值(390 宽实测 362 = 8×40+28+14);高 = 格 + 53(手持字 / 背包字 / 内边距)。 */
const HOTBAR_GAP = 4;
const HOTBAR_FRAME = 14;
const HOTBAR_EXTRA_H = 53;

/** 贴边定位 + 给定宽高 ⇒ 矩形;右锚 / 左 50% 居中 / 左锚,上锚 / 下锚都认。 */
function anchored(id: string, css: string, vw: number, vh: number, w: number, h: number): Rect {
  const get = (p: string): string | null => effective(id, css, p, vw, vh);
  const left = get('left');
  const right = get('right');
  const top = get('top');
  const bottom = get('bottom');
  const tf = get('transform');
  if (tf !== null && /translate/.test(tf) && left !== '50%') {
    throw new Error(`${id} 的 left 不是 50% 却还带着 ${tf}(居中用的平移没撤掉,实际位置会偏半个宽度)`);
  }
  if (left === '50%' && !(right !== null && right !== 'auto') && (tf === null || !/translateX\(-50%\)/.test(tf))) {
    throw new Error(`${id} 的 left:50% 却没有 translateX(-50%)(居中用的平移被撤掉了,实际位置会偏半个宽度)`);
  }
  let l: number;
  if (right !== null && right !== 'auto') l = vw - px(right, vw, vh) - w;
  else if (left === '50%') l = vw / 2 - w / 2;
  else if (left !== null && left !== 'auto') l = px(left, vw, vh);
  else throw new Error(`${id} 没有水平定位:${css}`);
  let t: number;
  if (top !== null && top !== 'auto') t = px(top, vw, vh);
  else if (bottom !== null) t = vh - px(bottom, vw, vh) - h;
  else throw new Error(`${id} 没有垂直定位:${css}`);
  return { l, t, r: l + w, b: t + h };
}

/** 一个视口下所有元素的最坏矩形。 */
function layoutAt(root: FakeEl, vw: number, vh: number): Record<string, Rect> {
  const byId = (id: string): FakeEl => findEl(root, (x) => x.id === id, `#${id}`);
  const css = (e: FakeEl): string => e.style.cssText ?? '';
  const num = (e: FakeEl, p: string): number => {
    const v = decl(css(e), p);
    if (v === null) throw new Error(`${e.id || JSON.stringify(e.dataset)} 缺 ${p}:${css(e)}`);
    return px(v, vw, vh);
  };
  const L: Record<string, Rect> = {};

  const button = (name: string, e: FakeEl): void => {
    const w = num(e, 'width');
    const h = num(e, 'height');
    const right = num(e, 'right');
    const bottom = num(e, 'bottom');
    L[name] = { l: vw - right - w, t: vh - bottom - h, r: vw - right, b: vh - bottom };
  };
  button('采集钮', findEl(root, (x) => x.dataset.actionKey === 'e', '采集钮'));
  button('拾取钮', findEl(root, (x) => x.dataset.actionKey === 'f', '拾取钮'));
  button('合成钮', findEl(root, (x) => x.dataset.touchAction === 'craft', '合成钮'));
  button('放置钮', findEl(root, (x) => x.dataset.touchAction === 'place', '放置钮'));
  /* 入口钮的横屏位置由 index.html 的媒体覆盖决定(竖屏 bottom 308 会顶进横屏右上触摸条),所以按 id 走 effective,不能只读内联样式。 */
  const entry = byId('alchemy_entry');
  const entryW = px(effective('alchemy_entry', css(entry), 'width', vw, vh) ?? '0', vw, vh);
  const entryH = px(effective('alchemy_entry', css(entry), 'height', vw, vh) ?? '0', vw, vh);
  L['炼金入口钮'] = anchored('alchemy_entry', css(entry), vw, vh, entryW, entryH);
  /* ★ 悬赏入口钮(WS-FND-268):竖屏叠在炼金钮正上方、横屏放它左边,位置同样由 index.html 的媒体覆盖决定,所以也按 id 走 effective。 */
  const bounty = byId('bounty_entry');
  const bountyW = px(effective('bounty_entry', css(bounty), 'width', vw, vh) ?? '0', vw, vh);
  const bountyH = px(effective('bounty_entry', css(bounty), 'height', vw, vh) ?? '0', vw, vh);
  L['悬赏入口钮'] = anchored('bounty_entry', css(bounty), vw, vh, bountyW, bountyH);

  const cell = hotbarCellPx(vw);
  const hw = HOTBAR_SLOTS * cell + (HOTBAR_SLOTS - 1) * HOTBAR_GAP + HOTBAR_FRAME;
  const hh = cell + HOTBAR_EXTRA_H;
  L['快捷栏'] = { l: (vw - hw) / 2, t: vh - 8 - hh, r: (vw + hw) / 2, b: vh - 8 };

  const me = byId('gh_me');
  const meW = px(effective('gh_me', css(me), 'width', vw, vh) ?? '0', vw, vh);
  L['血条卡'] = anchored('gh_me', css(me), vw, vh, meW, ME_CARD_H);
  const tg = byId('gh_target');
  const tgW = px(effective('gh_target', css(tg), 'width', vw, vh) ?? '0', vw, vh);
  L['目标卡'] = anchored('gh_target', css(tg), vw, vh, tgW, TARGET_CARD_H);

  const tb = layoutTouchBar(vw, vh).bar;
  L['触摸条'] = { l: tb.x, t: tb.y, r: tb.x + tb.w, b: tb.y + tb.h };

  const textCard = (name: string, id: string): void => {
    const e = byId(id);
    const w = px(effective(id, css(e), 'max-width', vw, vh) ?? effective(id, css(e), 'width', vw, vh) ?? '0', vw, vh);
    const mh = effective(id, css(e), 'max-height', vw, vh);
    const h = mh === null ? CARD_WORST_H : px(mh, vw, vh);
    L[name] = anchored(id, css(e), vw, vh, w, h);
  };
  textCard('NPC提示卡', 'gh_prompt');
  textCard('飘字条', 'gh_toast');
  textCard('合成飘字', 'touch_notice');

  /* 合成面板(打开时):宽取 width,高取 max-height(列表很长时就是这么高) */
  const pn = byId('touch_craft_panel');
  const pw = px(effective('touch_craft_panel', css(pn), 'width', vw, vh) ?? '0', vw, vh);
  const ph = px(effective('touch_craft_panel', css(pn), 'max-height', vw, vh) ?? '0', vw, vh);
  L['合成面板'] = anchored('touch_craft_panel', css(pn), vw, vh, pw, ph);
  return L;
}

const VIEWPORTS: readonly (readonly [number, number])[] = [[390, 844], [360, 640], [412, 915], [844, 390]];

test('FND226-1 尺子自检:长度表达式算得对;相交判定贴边不算、面积为正才算', () => {
  eq(px('calc(8px + env(safe-area-inset-left,0px))', 390, 844), 8, 'calc + env(安全区按 0)');
  eq(px('min(calc(100vw - 148px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)),320px)', 390, 844), 242, '窄屏取 vw - 148');
  eq(px('min(calc(100vw - 148px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)),320px)', 844, 390), 320, '宽屏取 320 上限');
  eq(px('min(46vw,220px)', 390, 844), 179.4, 'min + vw');
  eq(px('max(120px, calc(100vh - 444px))', 360, 640), 196, 'max + vh');
  eq(decl('padding-right:3px;right:12px', 'right'), '12px', 'padding-right 不会被当成 right');
  ok(hit({ l: 0, t: 0, r: 10, b: 10 }, { l: 5, t: 5, r: 15, b: 15 }), '真相交 ⇒ 命中');
  ok(!hit({ l: 0, t: 0, r: 10, b: 10 }, { l: 10, t: 0, r: 20, b: 10 }), '只是贴边 ⇒ 不算');
  ok(MEDIA.some((b) => b.rules.some((r) => r.ids.includes('gh_me'))), '前提:index.html 里读得到窄屏的血条卡规则(没读到 ⇒ 尺子对窄屏是瞎的)');
  const syn = mediaBlocks('/* 注释 { } */ @media (pointer: coarse) and (min-width: 641px) { #a, #b { left: 1px !important; } .c { top: 2px; } }');
  eq(syn.length, 1, '一段媒体查询');
  eq(syn[0]!.query, '(pointer: coarse) and (min-width: 641px)', '条件原文');
  eq(syn[0]!.rules.map((r) => r.ids), [['a', 'b'], []], '选择器按逗号拆开;只认 # 开头的(.c 不算)');
  eq([mediaApplies('(max-width: 640px)', 640), mediaApplies('(max-width: 640px)', 641)], [true, false], 'max-width 含边界');
  eq([mediaApplies('(pointer: coarse) and (min-width: 641px)', 641), mediaApplies('(pointer: coarse) and (min-width: 641px)', 640)], [true, false], 'min-width 含边界,and 要全成立');
  eq(effective('gh_me', 'top:10px;', 'top', 390, 844), '62px', '窄屏血条卡被挪到 62px(触摸条下面)');
  eq(effective('gh_me', 'top:10px;', 'top', 844, 390), '10px', '宽屏不覆盖');
});

test('FND226-2 四个视口(竖屏三种 + 横屏)下,所有元素最坏尺寸两两不相交', () => {
  const root = mountAll();
  const bad: string[] = [];
  for (const [vw, vh] of VIEWPORTS) {
    const L = layoutAt(root, vw, vh);
    const names = Object.keys(L);
    /* ★ 悬赏板接线(WS-FND-268):多了「悬赏入口钮」,元素计数 13 → 14(原断言是 13,这里只换数,不放宽)。 */
    eq(names.length, 14, `${vw}×${vh}:14 个元素都量到了(少一个 ⇒ 那个元素没被检查)`);
    for (let i = 0; i < names.length; i += 1) {
      for (let j = i + 1; j < names.length; j += 1) {
        const a = L[names[i]!]!;
        const b = L[names[j]!]!;
        if (hit(a, b)) bad.push(`${vw}×${vh} ${names[i]} × ${names[j]} 相交 ${overlapOf(a, b)}`);
      }
    }
  }
  eq(bad, [], '不许有任何两个元素相交');
});

test('FND226-3 都在屏内;「采集 / 放置」下排钮离快捷栏至少 8px(修前只有 3px);合成面板至少放得下两行配方;圆钮两行对齐', () => {
  const root = mountAll();
  const out: string[] = [];
  for (const [vw, vh] of VIEWPORTS) {
    const L = layoutAt(root, vw, vh);
    for (const [name, r] of Object.entries(L)) {
      if (r.l < 0 || r.t < 0 || r.r > vw || r.b > vh) out.push(`${vw}×${vh} ${name} 出屏 ${JSON.stringify(r)}`);
    }
    for (const n of ['采集钮', '放置钮']) {
      const gap = L['快捷栏']!.t - L[n]!.b;
      if (gap < 8) out.push(`${vw}×${vh} ${n} 离快捷栏只有 ${gap.toFixed(1)}px`);
    }
    /* 两列两行圆钮要对齐成网格:采集与放置同一行、拾取与合成同一行(各自的 bottom 写在两个文件里,改一边忘另一边就错开)。 */
    if (L['采集钮']!.t !== L['放置钮']!.t) out.push(`${vw}×${vh} 采集钮与放置钮不在同一行(${L['采集钮']!.t} vs ${L['放置钮']!.t})`);
    if (L['拾取钮']!.t !== L['合成钮']!.t) out.push(`${vw}×${vh} 拾取钮与合成钮不在同一行(${L['拾取钮']!.t} vs ${L['合成钮']!.t})`);
    /* 面板让出位置之后不能被压成一条缝:标题 + 状态行占 74px,剩下的至少要放得下两行配方(2×48px)。 */
    const panelH = L['合成面板']!.b - L['合成面板']!.t;
    if (panelH - 74 < 96) out.push(`${vw}×${vh} 合成面板只剩 ${panelH.toFixed(0)}px 高:扣掉标题与状态行(74px)后放不下两行配方(96px)`);
  }
  eq(out, [], '出屏 / 余量不足');
});

test('FND226-5 text cards clear touch controls on compact landscape and at the breakpoint', () => {
  const root = mountAll();
  const labels = Object.keys(layoutAt(root, 667, 375));
  const cards = labels.slice(10, 13);
  const buttons = labels.slice(0, 6);
  eq(cards.length, 3, 'all three text cards');
  for (const [w, h] of [[640, 640], [641, 375], [667, 375]] as const) {
    const L = layoutAt(root, w, h);
    for (const c of cards) {
      const card = L[c]!;
      ok(card.l >= 0 && card.r <= w, `${w}x${h} ${c} outside viewport`);
      for (const b of buttons) {
        ok(!hit(card, L[b]!), `${w}x${h} ${c} overlaps ${b}: ${overlapOf(card, L[b]!)}`);
      }
    }
  }
});

test('FND226-6 compact landscape keeps both status cards clear of each other and the toolbar', () => {
  const root = mountAll();
  for (const [w, h] of [[641, 375], [667, 375], [825, 390], [826, 390]] as const) {
    const layout = Object.values(layoutAt(root, w, h));
    const me = layout[7]!, target = layout[8]!, toolbar = layout[9]!;
    ok(target.r - target.l >= 120, `${w}x${h} target name and health bar need usable width`);
    ok(target.l - me.r >= 8, `${w}x${h} player and target cards need an 8px gap`);
    ok(toolbar.l - target.r >= 8, `${w}x${h} target card must not overlap toolbar`);
  }
});

test('FND226-4 三张文字卡都带最大高度(两行封顶)与最大宽度:内容再长也不会涨到压住别的东西', () => {
  const root = mountAll();
  for (const id of ['gh_prompt', 'gh_toast', 'touch_notice']) {
    const e = findEl(root, (x) => x.id === id, `#${id}`);
    const c = e.style.cssText ?? '';
    ok(decl(c, 'max-height') !== null, `#${id} 没有 max-height:${c}`);
    ok(decl(c, 'max-width') !== null, `#${id} 没有 max-width:${c}`);
    const mh = decl(c, 'max-height');
    ok(mh !== null && px(mh, 390, 844) >= CARD_WORST_H, `#${id} 的 max-height 不能小于两行(${CARD_WORST_H}px),否则两行台词被裁掉:${c}`);
    ok(/overflow:\s*hidden/.test(c), `#${id} 超出最大高度要裁掉(overflow:hidden):${c}`);
    ok(decl(c, 'line-height') === '18px', `#${id} 行高必须是 18px(两行封顶 56px 的假设来自它):${c}`);
  }
  const toastCss = findEl(root, (x) => x.id === 'gh_toast', '#gh_toast').style.cssText ?? '';
  eq(decl(toastCss, 'width'), 'max-content', '飘字条要按内容收缩宽度(left:50% 的收缩宽度只有半屏,台词会被挤成窄窄几行)');
});

/* ★ G57(2026-12-05 EV6 读数):`overflow:hidden` 裁在内边距外沿,不是内容区外沿。
   文字直接放在带 8px 内边距的卡里时,可见高 = 56 − 上下边框 4 − 上内边距 8 = 44px,比两行(36px)多 8px,
   第 3 行的上半截就从下内边距里露出来。本条量「装文字的那个元素实际能露多高」,文字放哪一层都按此算。 */
test('FND226-7 ★ 三张文字卡只露整两行,第 3 行不从下内边距露半截', () => {
  const doc: FakeDoc = { createElement: () => new FakeEl(doc) };
  const root = new FakeEl(doc);
  const hud = createGameHud();
  hud.mount(root as unknown as HTMLElement, { onAction: () => undefined });
  const base = { me: null, target: null, bag: [], bagCapacity: 24, heldItemId: 0, online: true, offlineText: '' };
  const check = (id: string, text: string): void => {
    const card = findEl(root, (x) => x.id === id, `#${id}`);
    const holder = findEl(card, (x) => x.textContent === text, `${id} 里装「${text}」的元素`);
    const css = holder.style.cssText ?? '';
    const cap = Number.parseFloat(String(decl(css, 'max-height')));
    eq(holder === card ? cap - 4 - 8 : cap, 36, `${id}:装文字的元素应正好露两行(2×18px)`);
    eq(decl(css, 'overflow'), 'hidden', `${id}:装文字的元素要自己裁掉多余行`);
    ok(holder === card || !/padding|border/.test(css), `${id}:装文字的元素不能再带内边距或边框`);
  };
  hud.update({ ...base, prompt: '提示卡的字', toast: '飘字条的字' }, 1000);
  check('gh_toast', '飘字条的字');
  check('gh_prompt', '提示卡的字');
  /* 祭坛卡只在提示卡空着时才出字,所以另起一次更新。 */
  hud.update({ ...base, prompt: '', originalBoboAltarRead: '祭坛卡的字', toast: '飘字条的字' }, 1000);
  check('gh_bobo_altar_read', '祭坛卡的字');
});

report('WS-FND-226');

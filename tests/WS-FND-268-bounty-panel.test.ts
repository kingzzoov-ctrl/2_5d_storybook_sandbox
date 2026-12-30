/**
 * WS-FND-268 · 悬赏面板(`ui/bounty_panel.ts`,方案 T6;入口钮另在 WS-FND-226 的相交判据里量版面)。
 *
 * 守的是「玩家在手机上点悬赏钮之后屏幕上出什么、点哪里会发什么」:
 *  1 一行悬赏的人话:接取 / 锁定 / 已接且够 / 已接但不够,四种各一条;到期、背包名表里没有的物品、没见过的拒绝码都不露机器码;
 *  2 屏幕上画出来的就是这些话(行状态 → DOM 文本),空板有一句人话;
 *  3 行数上限:服务端一次最多回 8 行,面板再兜一次底,多给也只画前 8 行;
 *  4 入口钮:id、文字、尺寸、竖屏位置,以及 index.html 里的横屏覆盖(版面相交由 WS-FND-226 看守,这里钉数字来源);
 *  5 点击流:点钮 ⇒ 发 LIST ⇒ 点「接取」发 ACCEPT、点「交付」发 TURN_IN;锁定 / 材料不够的行点了没有任何动作;回执刷新后重画;
 *  6 收起与重开:「关」钮收起不重发 LIST;重开立刻按最新背包数重画;
 *  7 连接断了:说人话,不假装发出去了;成功发出时不乱说话;
 *  8 触摸热区:入口钮、行、行里每个按钮(含灰着的)、「关」钮都不小于 48px;
 *  9 命中判定 hitAt:入口钮认;面板只在「打开着」时认;
 * 10 事件不穿透、挂两次只有一个入口钮、卸载干净、面板源码不 import net/ three/(请求能力走注入端口)。
 *
 * ⚠️ 期望值不从被测实现取:48px、8 行、文案、入口钮数字都是本文件里的字面量(拒绝码文案只对拍 `BOUNTY_REASON_TEXT` 这张表本身,表由 WS-FND-269 守)。
 * ⚠️ 假 DOM 比 226 的更小(只留这个面板用得到的),同一手法:面板用全局 `document`,所以每个用例整段包在 `withDoc` 里。
 * ⚠️ 标识文件 `client/src/stage/bounty_marks.ts` 在本树里是 WS-FND-268 的临时桩(真文件在 WS-FND-269 车道),本文件只读它的类型与拒绝码表。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-268-bounty-panel.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { bountyRowText, createBountyPanel, type BountyPanel, type BountyPanelPorts } from '../client/src/ui/bounty_panel.ts';
import { BOUNTY_REASON_TEXT, type BountyRowView } from '../client/src/stage/bounty_marks.ts';

/* ───────────── 假 DOM:只留面板用得到的部分 ───────────── */
interface Ev { stopPropagation(): void; preventDefault(): void }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  removed = false;
  /** 最近一次 `fire` 里处理函数有没有调过 stopPropagation / preventDefault。 */
  stopped = false;
  prevented = false;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private handlers = new Map<string, Array<(ev: Ev) => void>>();
  get textContent(): string { return this.text; }
  set textContent(v: string) { this.text = v; if (v === '') this.children = []; }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  appendChild(c: FakeEl): FakeEl { c.parent = this; this.children.push(c); return c; }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  remove(): void {
    this.removed = true;
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  /** 触发处理函数,返回挂了几个(0 = 点了没反应)。 */
  fire(type: string): number {
    this.stopped = false;
    this.prevented = false;
    const hs = this.handlers.get(type) ?? [];
    for (const h of hs) h({ stopPropagation: () => { this.stopped = true; }, preventDefault: () => { this.prevented = true; } });
    return hs.length;
  }
  allText(): string { return [this.text, ...this.children.map((c) => c.allText())].join('|'); }
  findAll(pred: (e: FakeEl) => boolean): FakeEl[] {
    const out: FakeEl[] = pred(this) ? [this] : [];
    for (const c of this.children) out.push(...c.findAll(pred));
    return out;
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null { return this.findAll(pred)[0] ?? null; }
}

function withDoc<T>(fn: () => T): T {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FakeEl() };
  try { return fn(); } finally { g.document = saved; }
}

function must<T>(v: T | null, what: string): T {
  if (v === null) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}
const byId = (root: FakeEl, id: string): FakeEl => must(root.find((e) => e.id === id), `#${id}`);
const byText = (root: FakeEl, text: string): FakeEl => must(root.find((e) => e.textContent === text), `文字「${text}」`);

/** 取样式串里某条声明的值(`margin-right` 不会被当成 `right`)。 */
function decl(css: string, name: string): string | null {
  const m = new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(css);
  return m === null ? null : m[1]!.trim();
}
const cssOf = (e: FakeEl): string => e.style.cssText ?? '';

const LOG = 101;
const row = (over: Partial<BountyRowView> = {}): BountyRowView => ({
  questId: 'dyn_r1_00000001', npcId: 'npc_smith', category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 2, minLevel: 1,
  leftMs: 600_000, locked: false, why: '', mine: false, itemId: LOG, need: 5, ...over,
});
const nameOf = (id: number): string | undefined => (id === LOG ? '暖松原木' : undefined);
const ports = (over: Partial<BountyPanelPorts> = {}): BountyPanelPorts => ({
  list: () => true, accept: () => true, turnIn: () => true, nameOf, have: () => 0, say: () => undefined,
  /* WS-FND-272:发布者端口与 1 Hz 定时器端口。268 不测方位(那是 272 的事),所以发布者恒为兜底、定时器空转:
     打开面板会起定时器,用真 `setInterval` 会让没卸载的用例把 node 进程挂住,所以夹具一律注入空转的。 */
  issuerOf: () => ({ name: '某位居民', hint: '' }), setTicker: () => 0, clearTicker: () => undefined, ...over,
});
function mounted(over: Partial<BountyPanelPorts> = {}): { panel: BountyPanel; root: FakeEl } {
  const root = new FakeEl();
  const panel = createBountyPanel(ports(over));
  panel.mount(root as unknown as HTMLElement);
  return { panel, root };
}
/** 不含机器码 / 脏值:3 个以上大写字母带下划线的词、undefined、NaN。 */
const MACHINE = /[A-Z]{3,}_[A-Z_]+|undefined|NaN/;

test('FND268-1 一行悬赏的人话:四种状态各一条;到期 / 没名字的物品 / 没见过的拒绝码都不露机器码', () => {
  const open = bountyRowText(row({ minLevel: 3 }), 0, nameOf);
  eq(open.action, 'ACCEPT');
  eq(open.actionLabel, '接取');
  eq(open.title, '交付 暖松原木 ×5');
  eq(open.tier, '报酬品阶:二阶', '品阶取 rewardTier(行里 difficultyTier 是 1,不能读成一阶)');
  eq(open.deadline, '约剩 10 分钟');
  eq(open.hint, '门槛 Lv.3');

  const locked = bountyRowText(row({ locked: true, why: 'LEVEL_TOO_LOW', minLevel: 10 }), 0, nameOf);
  eq(locked.action, null);
  eq(locked.actionLabel, '接不了');
  eq(locked.hint, '需要 Lv.10');

  const enough = bountyRowText(row({ mine: true }), 5, nameOf);
  eq(enough.action, 'TURN_IN');
  eq(enough.actionLabel, '交付');
  eq(enough.hint, '回到发布者身边点交付');

  const short = bountyRowText(row({ mine: true }), 3, nameOf);
  eq(short.action, null);
  eq(short.actionLabel, '材料不够');
  eq(short.hint, '还差 2 件');

  /* 已接的单即使带着锁标,也按「已接」处理:锁标说的是「能不能接」,接都接了就只剩够不够交。 */
  eq(bountyRowText(row({ mine: true, locked: true, why: 'LEVEL_TOO_LOW' }), 5, nameOf).action, 'TURN_IN', '已接优先于锁定');

  /* 锁定的原因:有表的走表(表本身由 WS-FND-269 守),没见过的码与空码一律「暂时不能接」,不回显。 */
  const expired = bountyRowText(row({ locked: true, why: 'QUEST_EXPIRED' }), 0, nameOf);
  eq(expired.hint, BOUNTY_REASON_TEXT.QUEST_EXPIRED, '过期的单走拒绝码表');
  ok(/[一-龥]/.test(expired.hint) && expired.hint !== 'QUEST_EXPIRED', `过期原因要是中文:${expired.hint}`);
  eq(bountyRowText(row({ locked: true, why: 'SOMETHING_NEW' }), 0, nameOf).hint, '暂时不能接', '没见过的码不回显');
  eq(bountyRowText(row({ locked: true, why: '' }), 0, nameOf).hint, '暂时不能接', '锁着却没给原因');

  /* 剩余时间:向上取整到分钟;≤ 0 就是已到期。 */
  eq(bountyRowText(row({ leftMs: 0 }), 0, nameOf).deadline, '已到期');
  eq(bountyRowText(row({ leftMs: -5 }), 0, nameOf).deadline, '已到期');
  eq(bountyRowText(row({ leftMs: 1 }), 0, nameOf).deadline, '约剩 1 分钟', '不足一分钟按一分钟说,不能说「0 分钟」');
  eq(bountyRowText(row({ leftMs: 61_000 }), 0, nameOf).deadline, '约剩 2 分钟');
  eq(bountyRowText(row({ leftMs: 120_000 }), 0, nameOf).deadline, '约剩 2 分钟');

  /* 背包名表里没有的物品不许显示 undefined。 */
  eq(bountyRowText(row({ itemId: 999 }), 0, nameOf).title, '交付 物品 999 ×5');

  const all = [open, locked, enough, short, expired, bountyRowText(row({ itemId: 999, rewardTier: 9 }), 0, nameOf)];
  for (const t of all) {
    /* 只查真正上屏的五个字段:`action` 是内部枚举('ACCEPT' / 'TURN_IN'),只决定点击发哪条请求,从不画出来。 */
    const text = [t.title, t.tier, t.deadline, t.actionLabel, t.hint].join(' ');
    ok(!MACHINE.test(text), `屏幕上出现了机器码或脏值:${text}`);
  }
});

test('FND268-2 屏幕上画出来的就是这些话:四行的字都在,空板有一句人话,没有英文机器码', () => {
  withDoc(() => {
    const { panel, root } = mounted({ have: (id) => (id === LOG ? 3 : 0) });
    ok(root.allText().includes('板上暂时没有悬赏'), '没有任何行时要有一句人话');
    panel.setRows([
      row({ questId: 'q_open', minLevel: 3 }),
      row({ questId: 'q_lock', locked: true, why: 'LEVEL_TOO_LOW', minLevel: 10, need: 6 }),
      row({ questId: 'q_odd', locked: true, why: 'SOMETHING_NEW', need: 7 }),
      row({ questId: 'q_short', mine: true, need: 5 }),
    ]);
    const all = root.allText();
    for (const s of ['接取', '接不了', '材料不够', '门槛 Lv.3', '需要 Lv.10', '暂时不能接', '还差 2 件', '报酬品阶:二阶', '约剩 10 分钟', '交付 暖松原木 ×5', '交付 暖松原木 ×6', '交付 暖松原木 ×7']) {
      ok(all.includes(s), `屏幕上缺「${s}」:${all}`);
    }
    ok(!MACHINE.test(all), `屏幕上出现了机器码或脏值:${all}`);
    ok(!all.includes('SOMETHING_NEW'), '没见过的拒绝码不许回显');
    ok(!all.includes('板上暂时没有悬赏'), '有行时不许再说「没有悬赏」');
    panel.setRows([]);
    ok(root.allText().includes('板上暂时没有悬赏'), '清空后要回到那一句人话');
  });
});

test('FND268-3 行数上限:一次给 12 张也只画前 8 张;恰好 8 张全画', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    const rows = (n: number): BountyRowView[] => Array.from({ length: n }, (_, i) => row({ questId: `q${i}`, need: i + 1 }));
    const titles = (): Set<string> => new Set(root.findAll((e) => e.textContent.startsWith('交付 暖松原木 ×')).map((e) => e.textContent));
    panel.setRows(rows(12));
    eq(root.findAll((e) => e.textContent === '接取').length, 8, '12 张只画 8 个接取钮');
    const t = titles();
    for (let n = 1; n <= 8; n += 1) ok(t.has(`交付 暖松原木 ×${n}`), `前 8 张里缺第 ${n} 张:${[...t].join(',')}`);
    for (let n = 9; n <= 12; n += 1) ok(!t.has(`交付 暖松原木 ×${n}`), `第 ${n} 张不该画出来`);
    panel.setRows(rows(8));
    eq(root.findAll((e) => e.textContent === '接取').length, 8, '恰好 8 张全画');
    panel.setRows(rows(9));
    eq(root.findAll((e) => e.textContent === '接取').length, 8, '9 张仍只画 8');
  });
});

test('FND268-4 入口钮:id / 文字 / 尺寸 / 竖屏位置;index.html 里有横屏覆盖(带 !important,数字与竖屏错开)', () => {
  withDoc(() => {
    const { root } = mounted();
    const entry = byId(root, 'bounty_entry');
    const css = cssOf(entry);
    eq(entry.textContent, '悬', '文字是「悬」');
    eq(decl(css, 'width'), '56px', `入口钮要 56 宽:${css}`);
    eq(decl(css, 'height'), '56px', `入口钮要 56 高:${css}`);
    eq(decl(css, 'position'), 'absolute');
    ok(/^calc\(12px\b/.test(decl(css, 'right') ?? ''), `竖屏 right 与炼金钮同列(12px):${css}`);
    ok(/^calc\(372px\b/.test(decl(css, 'bottom') ?? ''), `竖屏 bottom:炼金钮(bottom 308..364)正上方 8px:${css}`);
    ok(/env\(safe-area-inset-right/.test(decl(css, 'right') ?? '') && /env\(safe-area-inset-bottom/.test(decl(css, 'bottom') ?? ''), `要让出刘海 / 手势条的安全区:${css}`);
    eq(decl(css, 'pointer-events'), 'auto', '入口钮自己要接收点击');
    const layer = must(entry.parent, '入口钮所在的图层');
    eq(decl(cssOf(layer), 'pointer-events'), 'none', '图层本身不许拦截(否则整屏的点击都被它吃掉)');
    eq(decl(cssOf(layer), 'position'), 'fixed');
  });
  const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const block = /@media \(pointer: coarse\) and \(min-width: 641px\) \{[\s\S]*?\n  \}/.exec(html)?.[0] ?? '';
  ok(block !== '', '前提:读得到横屏 / 宽屏触屏的媒体段');
  const body = /#bounty_entry\s*\{([^}]*)\}/.exec(block)?.[1] ?? '';
  ok(body !== '', '横屏块里缺 #bounty_entry 的规则');
  ok(/^calc\(80px\s*\+\s*env\(safe-area-inset-right,\s*0px\)\)\s*!important$/.test(decl(body, 'right') ?? ''), `横屏 right:炼金钮左边 12px(80px),带 !important:${body}`);
  ok(/^calc\(244px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)\s*!important$/.test(decl(body, 'bottom') ?? ''), `横屏 bottom:与炼金钮同一行(244px),带 !important:${body}`);
});

test('FND268-5 点击流:点钮发 LIST;行出来后接取 / 交付各发一条;灰着的行点了没有任何动作;回执刷新后重画', () => {
  withDoc(() => {
    const calls: string[] = [];
    const { panel, root } = mounted({
      list: () => { calls.push('list'); return true; },
      accept: (id) => { calls.push(`accept:${id}`); return true; },
      turnIn: (id) => { calls.push(`turnIn:${id}`); return true; },
      have: (id) => (id === LOG ? 5 : 0),
      say: (t) => { calls.push(`say:${t}`); },
    });
    const entry = byId(root, 'bounty_entry');
    const card = byId(root, 'bounty_panel');
    eq(calls, [], '挂载本身不发任何请求');
    eq(panel.isOpen(), false);
    eq(entry.fire('pointerdown'), 1, '入口钮挂的是 pointerdown');
    eq(calls, ['list']);
    eq(panel.isOpen(), true);
    eq(card.style.display, 'block');
    panel.setRows([
      row({ questId: 'q_open' }),
      row({ questId: 'q_lock', locked: true, why: 'LEVEL_TOO_LOW', minLevel: 10 }),
      row({ questId: 'q_short', mine: true, need: 9 }),
      row({ questId: 'q_mine', mine: true, need: 5 }),
    ]);
    eq(byText(root, '接取').fire('click'), 1);
    eq(byText(root, '接不了').fire('click'), 0, '锁定行不许挂点击处理');
    eq(byText(root, '材料不够').fire('click'), 0, '材料不够的行不许挂点击处理');
    eq(byText(root, '交付').fire('click'), 1);
    eq(calls, ['list', 'accept:q_open', 'turnIn:q_mine'], '各发一条,发对 op、对 id,成功发出时不说话');

    /* 回执回来:调用方拿新列表 setRows,面板要按新内容重画(接过的单变成「已接」)。 */
    panel.setRows([row({ questId: 'q_open', mine: true, need: 5 })]);
    eq(root.find((e) => e.textContent === '接取'), null, '旧的接取钮要被换掉');
    ok(root.find((e) => e.textContent === '交付') !== null, '接下之后这一行变成「交付」');
    eq(root.findAll((e) => e.textContent.startsWith('交付 暖松原木 ×')).length, 1, '行数跟着新列表走');

    entry.fire('pointerdown');
    eq(panel.isOpen(), false);
    eq(card.style.display, 'none');
    eq(calls.length, 3, '收起不重发 LIST');
    entry.fire('pointerdown');
    eq(calls.filter((c) => c === 'list').length, 2, '再打开要重新要一次列表');
    panel.close();
    eq(panel.isOpen(), false);
    eq(card.style.display, 'none');
  });
});

test('FND268-6 「关」钮收起且不重发 LIST;重开立刻按最新背包数重画(材料够了不用等下一次轮询)', () => {
  withDoc(() => {
    const calls: string[] = [];
    let haveN = 3;
    const { panel, root } = mounted({
      list: () => { calls.push('list'); return true; },
      have: () => haveN,
      say: (t) => { calls.push(`say:${t}`); },
    });
    const entry = byId(root, 'bounty_entry');
    const card = byId(root, 'bounty_panel');
    entry.fire('pointerdown');
    panel.setRows([row({ mine: true, need: 5 })]);
    ok(root.find((e) => e.textContent === '材料不够') !== null, '前提:3 件不够 5 件');
    eq(byText(root, '关').fire('click'), 1, '「关」钮挂的是 click');
    eq(panel.isOpen(), false);
    eq(card.style.display, 'none');
    eq(calls, ['list'], '关闭不发 LIST、不说话');
    haveN = 5;
    entry.fire('pointerdown');
    ok(root.find((e) => e.textContent === '交付') !== null, '重开时按最新背包数重画:够了就是「交付」');
    eq(root.find((e) => e.textContent === '材料不够'), null);
  });
});

test('FND268-7 连接断了:说人话,不假装发出去了;发出去了就不乱说', () => {
  withDoc(() => {
    const said: string[] = [];
    const { panel, root } = mounted({
      list: () => false, accept: () => false, turnIn: () => false, have: (id) => (id === LOG ? 5 : 0), say: (t) => { said.push(t); },
    });
    byId(root, 'bounty_entry').fire('pointerdown');
    eq(said.filter((t) => t.includes('连接断了')).length, 1, `打开时 LIST 发不出去要提示一次:${JSON.stringify(said)}`);
    eq(panel.isOpen(), true, '断线也能打开面板(只是提示)');
    panel.setRows([row({ questId: 'q_open' }), row({ questId: 'q_mine', mine: true })]);
    byText(root, '接取').fire('click');
    eq(said.filter((t) => t.includes('连接断了')).length, 2, '接取发不出去也要提示');
    byText(root, '交付').fire('click');
    eq(said.filter((t) => t.includes('连接断了')).length, 3, '交付发不出去也要提示');
    for (const t of said) ok(!MACHINE.test(t), `提示里不许有机器码:${t}`);
  });
  withDoc(() => {
    const said: string[] = [];
    const { panel, root } = mounted({ say: (t) => { said.push(t); } });
    byId(root, 'bounty_entry').fire('pointerdown');
    panel.setRows([row({ questId: 'q_open' })]);
    byText(root, '接取').fire('click');
    eq(said, [], '都发出去了就不说话');
  });
});

test('FND268-8 触摸热区:入口钮 / 行 / 行里每个按钮(含灰着的)/ 「关」钮都不小于 48px', () => {
  withDoc(() => {
    const { panel, root } = mounted({ have: (id) => (id === LOG ? 5 : 0) });
    panel.setRows([
      row({ questId: 'q_open' }),
      row({ questId: 'q_lock', locked: true, why: 'LEVEL_TOO_LOW', minLevel: 10 }),
      row({ questId: 'q_short', mine: true, need: 9 }),
      row({ questId: 'q_mine', mine: true, need: 5 }),
    ]);
    const px = (css: string, name: string): number => Number(new RegExp(`(?:^|;)${name}:(\\d+)px`).exec(css)?.[1] ?? 0);
    const entry = byId(root, 'bounty_entry');
    ok(px(cssOf(entry), 'width') >= 48 && px(cssOf(entry), 'height') >= 48, `入口钮热区不足:${cssOf(entry)}`);
    for (const label of ['接取', '接不了', '材料不够', '交付', '关']) {
      const btn = byText(root, label);
      const css = cssOf(btn);
      ok(px(css, 'min-height') >= 48, `「${label}」min-height 不足 48px:${css}`);
      ok(px(css, 'min-width') >= 48, `「${label}」min-width 不足 48px:${css}`);
      if (label !== '关') {
        const box = must(btn.parent, `「${label}」所在的行`);
        ok(px(cssOf(box), 'min-height') >= 48, `「${label}」所在的行 min-height 不足 48px:${cssOf(box)}`);
      }
    }
  });
});

test('FND268-9 hitAt:入口钮认;面板只在「打开着」时认(关着时即使矩形还在也不认)', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    const entry = byId(root, 'bounty_entry');
    const card = byId(root, 'bounty_panel');
    entry.rect = { left: 300, top: 500, right: 356, bottom: 556 };
    card.rect = { left: 8, top: 56, right: 348, bottom: 400 };
    ok(panel.hitAt(330, 530), '入口钮内要认');
    for (const [x, y] of [[290, 530], [366, 530], [330, 490], [330, 566]] as const) ok(!panel.hitAt(x, y), `入口钮外 (${x},${y}) 不该认`);
    ok(!panel.hitAt(100, 100), '没打开时面板区域不拦截(否则左上一大块的点击都被吃掉)');
    entry.fire('pointerdown');
    ok(panel.hitAt(100, 100), '打开后面板区域要拦截');
    for (const [x, y] of [[2, 100], [355, 100], [100, 50], [100, 410]] as const) ok(!panel.hitAt(x, y), `面板外 (${x},${y}) 不该认`);
    panel.close();
    ok(!panel.hitAt(100, 100), '收起后不拦截');
    ok(panel.hitAt(330, 530), '收起后入口钮仍认');
  });
  const root = new FakeEl();
  eq(createBountyPanel(ports()).hitAt(1, 1), false, '没挂载时什么都不认');
  eq(root.children.length, 0);
});

test('FND268-10 事件不穿透;挂两次只有一个入口钮;卸载干净;面板源码不 import net/ three/', () => {
  withDoc(() => {
    const { panel, root } = mounted({ have: (id) => (id === LOG ? 5 : 0) });
    panel.mount(root as unknown as HTMLElement);
    eq(root.findAll((e) => e.id === 'bounty_entry').length, 1, '挂两次只有一个入口钮');
    const entry = byId(root, 'bounty_entry');
    entry.fire('pointerdown');
    ok(entry.stopped && entry.prevented, '点入口钮不许穿透到下面的画布(要 stopPropagation + preventDefault)');
    const card = byId(root, 'bounty_panel');
    card.fire('pointerdown');
    ok(card.stopped, '点面板空白处不许穿透到画布');
    panel.setRows([row({ questId: 'q_open' })]);
    const btn = byText(root, '接取');
    btn.fire('click');
    ok(btn.stopped, '点行内按钮不许穿透');

    panel.dispose();
    eq(root.find((e) => e.id === 'bounty_entry'), null, '卸载后入口钮不在树里');
    eq(panel.isOpen(), false);
    eq(panel.hitAt(330, 530), false, '卸载后什么都不认');
    panel.setRows([row()]);
    panel.dispose();
  });
  const src = readFileSync(new URL('../client/src/ui/bounty_panel.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!);
  eq(imports, ['../stage/bounty_marks.ts'], '面板只 import 标识文件;请求能力一律走注入端口,不 import net/ three/');
});

/* ★ 改坏验证第一轮存活的四条(P14 / T12 / C09 / E08)补的判据:只追加,上面十条一字未动。 */
test('FND268-11 补判据:图层叠放层级不低于炼金面板 / 挂载后面板默认收起 / 拒绝码只认码表自有的键 / 卸载后可重挂且不留幽灵命中', () => {
  withDoc(() => {
    const { root } = mounted();
    /* 炼金面板的图层是 z-index:22;悬赏图层沉到它下面或别的 UI 下面,「悬」钮看得见却点不到。 */
    const layer = must(byId(root, 'bounty_entry').parent, '入口钮所在的图层');
    ok(Number(decl(cssOf(layer), 'z-index')) >= 22, `图层 z-index 不能低于炼金面板的 22:${cssOf(layer)}`);
    /* 玩家还没点「悬」,面板不许已经摊在屏幕上(挂载后的初始状态,与 isOpen() 一致)。 */
    eq(byId(root, 'bounty_panel').style.display, 'none', '挂载后面板默认收起');
  });
  withDoc(() => {
    /* 服务端给的 why 是线上数据:`constructor` / `__proto__` 这类串不许从原型链上取出一个函数 / 对象当原因文案。 */
    for (const why of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const t = bountyRowText(row({ locked: true, why }), 0, nameOf);
      eq(t.hint, '暂时不能接', `why=${why} 不是码表里的键,要说「暂时不能接」`);
      eq(typeof t.hint, 'string');
    }
  });
  withDoc(() => {
    const { panel, root } = mounted();
    const entry = byId(root, 'bounty_entry');
    entry.rect = { left: 300, top: 500, right: 356, bottom: 556 };
    ok(panel.hitAt(330, 530), '前提:卸载前入口钮认命中');
    panel.dispose();
    eq(panel.hitAt(330, 530), false, '卸载后旧入口钮的位置不再认命中(不留幽灵命中)');
    const root2 = new FakeEl();
    panel.mount(root2 as unknown as HTMLElement);
    eq(root2.findAll((e) => e.id === 'bounty_entry').length, 1, '卸载后还能重新挂载到新的根上');
    byId(root2, 'bounty_entry').fire('pointerdown');
    eq(panel.isOpen(), true, '重挂后的入口钮是活的');
  });
});

/* G105:同 WS-FND-249 的 FND249-28,底色带透明度时后面的卡片和主线字会从面板底下透上来。 */
test('FND268-12 面板底色不透明,底下的卡片和主线字不透上来', () => {
  withDoc(() => {
    const { root } = mounted();
    const bg = decl(cssOf(byId(root, 'bounty_panel')), 'background') ?? '';
    ok(/^#[0-9a-f]{6}$/i.test(bg), `面板底色应是不带透明度的 #rrggbb,实得「${bg}」`);
  });
});

report('WS-FND-268');

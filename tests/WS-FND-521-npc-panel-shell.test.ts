/**
 * WS-FND-521 · 任务面板的壳(`ui/npc_panel_shell.ts`)+ `npc_panel.ts` 的可选入参 `rewardKnown`。
 *
 * 守的是「玩家跟居民说完话之后屏幕上写什么、点哪里会怎样」,全部钉**导出行为**(不钉源码文本):
 *  1 `receiptFactsOf`:服务端 `NPC_TALK` 回执 → 面板事实。不是搭话回执 ⇒ `null`;状态取动作后的 `questNow`;奖励两项缺一不算
 *  2 `realKeyHint`:纯函数文案里的「按 Y」服务端没有对应动作,展示层换成玩家真能按的(键盘 T / 触屏点提示卡),触屏不留「点提示卡 接下」的空格
 *  3 `planNpcPanel` 的 `rewardKnown`:缺省与此字段出现之前逐字相同;`false` ⇒ 四种状态都不写假奖励(不出现「物品 #0 ×0」)
 *  4 `panelViewOf`:件数取客户端实时背包而不是回执里动作**前**的 `have`;奖励取回执或壳里记住的;relay / report 没有需求物
 *  5 `markerFootnote`:脚注「有事找你」与头顶标识同源,`?` 压过 `!`,按 y→x→id 排序,最多 4 位,读口抛错当没事
 *  6 `createNpcPanel`(假 DOM):先摆内容再宣布展开;非搭话回执不弹;别的面板展开 ⇒ 收起;Esc / 关钮收起;文字没变不碰 DOM;卸载干净
 *
 * 被测模块动态加载:文件不存在 ⇒ 每条红在「功能缺失」而不是加载崩(基线上就是这样红的)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-521-npc-panel-shell.test.ts
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  NPC_PANEL_ACCEPT_HINT, NPC_PANEL_COMPLETED_HINT, NPC_PANEL_IDLE_HINT, NPC_PANEL_IDLE_TEXT,
  NPC_PANEL_NOT_READY_HINT, NPC_PANEL_TURNIN_HINT, planNpcPanel, type NpcPanelInput,
} from '../client/src/ui/npc_panel.ts';
import type { NpcPanelPorts, NpcOfferFacts, PanelViewContext, ReceiptFacts } from '../client/src/ui/npc_panel_shell.ts';

type Shell = typeof import('../client/src/ui/npc_panel_shell.ts');
const SHELL_URL = new URL('../client/src/ui/npc_panel_shell.ts', import.meta.url);
/* 文件在却有语法 / 导出错误 ⇒ 照常抛出来,不吞(与 255 / 269 同一纪律)。 */
const shell: Shell | null = existsSync(fileURLToPath(SHELL_URL)) ? ((await import(SHELL_URL.href)) as Shell) : null;

function S(): Shell {
  if (shell === null) {
    ok(false, '功能缺失:client/src/ui/npc_panel_shell.ts 尚不存在(任务面板还没接进生产路径)');
    throw new Error('功能缺失');
  }
  return shell;
}

/* ───────────── 假 DOM:只留面板用得到的部分(手法同 268) ───────────── */
interface Ev { stopPropagation(): void; preventDefault(): void }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  stopped = false;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private handlers = new Map<string, Array<(ev: Ev) => void>>();
  get textContent(): string { return this.text; }
  set textContent(v: string) { this.text = v; if (v === '') this.children = []; }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  /* 面板给终章手记行设 role="status"。逐元素保存,以免空方法掩盖角色丢失。 */
  private readonly attrs = new Map<string, string>();
  setAttribute(name: string, value: string): void { this.attrs.set(name, String(value)); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  appendChild(c: FakeEl): FakeEl { c.parent = this; this.children.push(c); return c; }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  remove(): void {
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  fire(type: string): number {
    this.stopped = false;
    const hs = this.handlers.get(type) ?? [];
    for (const h of hs) h({ stopPropagation: () => { this.stopped = true; }, preventDefault: () => { /* 不记 */ } });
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

/** 假的键盘目标:记着挂了几个监听,能按一下某个键。 */
function fakeKeys(): {
  target: NonNullable<NpcPanelPorts['keyTarget']>;
  press: (key: string) => void;
  count: () => number;
} {
  const fns = new Set<(ev: { key: string }) => void>();
  return {
    target: {
      addEventListener: (_t, fn) => { fns.add(fn); },
      removeEventListener: (_t, fn) => { fns.delete(fn); },
    },
    press: (key) => { for (const f of [...fns]) f({ key }); },
    count: () => fns.size,
  };
}

/* ───────────── 夹具 ───────────── */
const NAMES: Record<number, string> = { 101: '暖松原木', 202: '蜜糖' };
const nameOf = (id: number): string | undefined => NAMES[id];
const NPCS = [
  { id: 'carpenter', name: '木匠', x: 3, y: 4 },
  { id: 'baker', name: '面包师', x: 9, y: 2 },
  { id: 'miller', name: '磨坊主', x: 1, y: 8 },
  { id: 'mayor', name: '镇长', x: 5, y: 5 },
];
const NO_OFFER: NpcOfferFacts = { canAccept: false, canTurnIn: false };

/** 服务端 `NPC_TALK` 回执 effect(恒有的六项)。 */
const talk = (over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ npcId: 'carpenter', npc: '木匠', line: '来啦', x: 3, y: 4, distance: 1, ...over });
/** 带固定差事的回执(动作前 available、动作后 accepted:第一次说话就接下)。 */
const withQuest = (over: Record<string, unknown> = {}): Record<string, unknown> =>
  talk({ questId: 'q1', questTitle: '修篱笆', questStatus: 'available', questNow: 'accepted', needItemId: 101, needCount: 5, have: 0, ...over });

function ctxOf(over: Partial<PanelViewContext> = {}, bag: Record<number, number> = {}): PanelViewContext {
  return { rewards: new Map(), itemName: nameOf, have: (id) => bag[id] ?? 0, touch: false, ...over };
}
function facts(effect: Record<string, unknown>): ReceiptFacts {
  const f = S().receiptFactsOf(effect);
  if (f === null) throw new Error('夹具回执应当解得出事实');
  return f;
}

/** 装一块挂好的面板:假根、假键盘、可调的背包 / 别的面板是否展开 / 头顶标识。 */
function rig(over: Partial<NpcPanelPorts> = {}) {
  const sh = S();
  const root = new FakeEl();
  const keys = fakeKeys();
  const st = { shown: 0, others: false, bag: {} as Record<number, number>, cardAtShow: '' };
  const offers: Record<string, NpcOfferFacts> = {
    baker: { canAccept: true, canTurnIn: false },
    miller: { canAccept: false, canTurnIn: true },
  };
  const ports: NpcPanelPorts = {
    itemName: nameOf,
    have: (id) => st.bag[id] ?? 0,
    npcs: () => NPCS,
    offerOf: (n) => offers[n.id] ?? NO_OFFER,
    touch: false,
    othersOpen: () => st.others,
    onShow: () => { st.shown += 1; st.cardAtShow = root.allText(); },
    keyTarget: keys.target,
    ...over,
  };
  const panel = sh.createNpcPanel(ports);
  panel.mount(root as unknown as HTMLElement);
  const card = byId(root, 'npc_panel_card');
  card.rect = { left: 8, top: 144, right: 328, bottom: 300 };
  return { sh, root, keys, st, offers, panel, card };
}

/* ═════════════════ 1 回执 → 事实 ═════════════════ */

test('FND521-1 receiptFactsOf:不是搭话回执 ⇒ null;状态取动作后的 questNow;奖励两项缺一不算', () => {
  const f = S().receiptFactsOf;
  for (const bad of [undefined, null, 'x', 7, {}, { npcId: 'a' }, { npc: '甲' }, { npcId: 'a', npc: '   ' }, { npcId: '', npc: '甲' }]) {
    eq(f(bad), null, `不是搭话回执不弹面板:${JSON.stringify(bad)}`);
  }
  eq(f(talk()), { npcId: 'carpenter', npcName: '木匠', quest: null }, '没有 questId(如镇长)⇒ quest 为 null');
  eq(f(withQuest()), {
    npcId: 'carpenter', npcName: '木匠',
    quest: { id: 'q1', title: '修篱笆', needItemId: 101, needCount: 5, status: 'accepted', reward: null },
  }, '带差事的回执');
  eq(f(withQuest({ questNow: undefined, questStatus: 'available' }))?.quest?.status, 'available', '没有 questNow 就退动作前的 questStatus');
  eq(f(withQuest({ questNow: 'completed', questStatus: 'accepted' }))?.quest?.status, 'completed', '动作后优先:交差成功那一下 questNow 是 completed');
  eq(f(withQuest({ questNow: 'bogus', questStatus: 'accepted' }))?.quest?.status, 'accepted', 'questNow 不认识 ⇒ 退 questStatus');
  eq(f(withQuest({ questNow: 'bogus', questStatus: 'bogus' }))?.quest?.status, 'unknown', '都不认识 ⇒ unknown,不猜');
  const relay = f(withQuest({ needItemId: undefined, needCount: undefined }));
  eq(relay?.quest?.needItemId, null, 'relay / report 没有需求物 ⇒ needItemId 为 null');
  eq(relay?.quest?.needCount, 0);
  eq(f(withQuest({ needItemId: Number.NaN }))?.quest?.needItemId, null, '需求物 id 不是有限数 ⇒ null');
  eq(f(withQuest({ questNow: 'completed', rewardItemId: 202, rewardCount: 3 }))?.quest?.reward, { itemId: 202, count: 3 }, '交差成功的回执带真奖励');
  for (const [item, count] of [[202, undefined], [undefined, 3], [202, 0], [202, -1], [202, Number.NaN], [202, '3'], ['202', 3]] as const) {
    eq(f(withQuest({ rewardItemId: item, rewardCount: count }))?.quest?.reward, null, `奖励半条 / 非法不算:${String(item)}×${String(count)}`);
  }
});

/* ═════════════════ 2 键位换成玩家真能按的 ═════════════════ */

test('FND521-2 realKeyHint:键盘「按 Y」→「按 T」,触屏 → 「点提示卡」且不留空格', () => {
  const k = S().realKeyHint;
  eq(k(NPC_PANEL_ACCEPT_HINT, false), '按 T 接下这个任务');
  eq(k(NPC_PANEL_ACCEPT_HINT, true), '点提示卡接下这个任务');
  eq(k(NPC_PANEL_TURNIN_HINT, true), '点提示卡交任务并领奖');
  eq(k(NPC_PANEL_NOT_READY_HINT, true), '点提示卡交任务(物品还不够,先去凑齐)');
  eq(k(NPC_PANEL_IDLE_HINT, false), NPC_PANEL_IDLE_HINT, '本来就是 T 的不变');
  eq(k(NPC_PANEL_IDLE_HINT, true), '点提示卡再跟他聊一句');
  eq(k('还差 2 件', true), '还差 2 件', '没有键位的文案原样');
  for (const h of [NPC_PANEL_ACCEPT_HINT, NPC_PANEL_TURNIN_HINT, NPC_PANEL_NOT_READY_HINT, NPC_PANEL_COMPLETED_HINT, NPC_PANEL_IDLE_HINT]) {
    ok(!k(h, false).includes('Y'), `键盘文案不许再出现 Y(服务端没有这条动作):${k(h, false)}`);
    ok(!k(h, true).includes('按 ') && !k(h, true).includes('点提示卡 '), `触屏文案没有「按 」也没有「点提示卡 」:${k(h, true)}`);
  }
});

/* ═════════════════ 3 planNpcPanel 的 rewardKnown ═════════════════ */

test('FND521-3 planNpcPanel.rewardKnown:缺省 / true 与原来逐字相同;false ⇒ 四种状态都不写假奖励', () => {
  const quest = { id: 'q1', title: '修篱笆', needItemId: 101, needCount: 5, rewardItemId: 202, rewardCount: 3 };
  /* `NpcPanelInput.itemName` 要求返回 string(查不到的兜底由调用方给);`status` 的 'unknown' 是「运行时不认识的值」,类型上不在联合里,按字符串数组收窄。 */
  const base = { npc: { id: 'carpenter', name: '木匠' }, quest, itemName: (id: number): string => nameOf(id) ?? `物品 #${id}` };
  const statuses = ['available', 'accepted', 'completed', 'unknown'] as string[] as NpcPanelInput['status'][];
  for (const status of statuses) {
    const plain = planNpcPanel({ ...base, status, have: 5 });
    const explicit = planNpcPanel({ ...base, status, have: 5, rewardKnown: true });
    eq(JSON.stringify(explicit), JSON.stringify(plain), `${status}:rewardKnown 缺省与 true 逐字相同`);
    ok(plain.rows.join('\n').includes('蜜糖'), `${status}:知道奖励就写出来`);
  }
  const zero = { ...base, quest: { ...quest, rewardItemId: 0, rewardCount: 0 } };
  for (const status of statuses) {
    const v = planNpcPanel({ ...zero, status, have: 5, rewardKnown: false });
    const text = [v.title, ...v.rows, v.hint].join('\n');
    ok(!text.includes('物品 #0') && !text.includes('×0') && !text.includes('奖励:'), `${status}:不知道奖励 ⇒ 不写「物品 #0 ×0」:${text}`);
  }
  eq(planNpcPanel({ ...zero, status: 'available', have: 0, rewardKnown: false }).rows, ['需要:暖松原木 ×5']);
  eq(planNpcPanel({ ...zero, status: 'accepted', have: 5, rewardKnown: false }).rows, ['进度:5/5 暖松原木', '够了:交给他就能领到谢礼']);
  eq(planNpcPanel({ ...zero, status: 'completed', have: 5, rewardKnown: false }).rows, ['已完成:修篱笆', '奖励已发(不会重复发)']);
  eq(planNpcPanel({ ...zero, status: 'accepted', have: 2, rewardKnown: false }).rows, ['进度:2/5 暖松原木', '还差 3 件 暖松原木'], '还差几件与奖励无关,照写');
});

/* ═════════════════ 4 事实 → 三段 ═════════════════ */

test('FND521-4 panelViewOf:件数取实时背包;奖励取回执或壳记住的;relay 没有需求物', () => {
  const v = S().panelViewOf;
  eq(v(facts(talk()), ctxOf()), { title: '木匠', rows: [NPC_PANEL_IDLE_TEXT], hint: '按 T 再跟他聊一句' }, '没有差事 ⇒ 「没什么要你做的」');

  const acc = v(facts(withQuest({ have: 0 })), ctxOf({}, { 101: 2 }));
  eq(acc.title, '木匠 · 修篱笆');
  eq(acc.rows.slice(0, 2), ['进度:2/5 暖松原木', '还差 3 件 暖松原木'], '件数取客户端实时背包(2),不取回执里动作前的 have(0)');
  eq(acc.hint, '按 T 交任务(物品还不够,先去凑齐)');
  ok(!acc.rows.join('\n').includes('奖励') && !acc.rows.join('\n').includes('物品 #0'), '没见过交差回执 ⇒ 不写奖励,更不写「物品 #0」');

  const enough = v(facts(withQuest()), ctxOf({}, { 101: 5 }));
  eq(enough.rows.slice(0, 2), ['进度:5/5 暖松原木', '够了:交给他就能领到谢礼']);
  eq(enough.hint, '按 T 交任务并领奖');

  const done = v(facts(withQuest({ questNow: 'completed', rewardItemId: 202, rewardCount: 3 })), ctxOf());
  eq(done.rows, ['已完成:修篱笆', '奖励已发:蜜糖 ×3(不会重复发)'], '回执自带真奖励 ⇒ 写出来');
  eq(done.hint, '按 T 再跟他聊一句');

  const remembered = ctxOf({ rewards: new Map([['q1', { itemId: 202, count: 3 }]]) }, { 101: 5 });
  eq(v(facts(withQuest()), remembered).rows, ['进度:5/5 暖松原木', '够了:交给他就能拿到 蜜糖 ×3'], '壳里记着这条任务的奖励 ⇒ 再搭话仍写真奖励');
  eq(v(facts(withQuest({ questStatus: 'available', questNow: 'available' })), remembered).rows, ['需要:暖松原木 ×5', '奖励:蜜糖 ×3']);
  eq(remembered.rewards.size, 1, '纯函数不改传入的小表');

  const noName = v(facts(withQuest()), ctxOf({ itemName: () => undefined }, { 101: 1 }));
  ok(noName.rows[0]!.includes('物品 #101'), `查不到名字 ⇒ 物品 #id,不空着:${noName.rows[0]}`);

  const relay = v(facts(withQuest({ questTitle: '送信', needItemId: undefined, needCount: undefined })), ctxOf());
  eq(relay, { title: '木匠 · 送信', rows: ['差事已接下,照他说的去办。'], hint: '按 T 再跟他聊一句' }, 'relay / report 没有需求物:不写「需要」');
  eq(v(facts(withQuest({ questTitle: ' ', needItemId: undefined, needCount: undefined, questNow: 'completed' })), ctxOf()).title, '木匠 · 未命名差事');
  eq(v(facts(withQuest({ needItemId: undefined, needCount: undefined, questNow: 'bogus', questStatus: 'bogus' })), ctxOf()).rows,
    ['(这个差事的状态看不懂,先按没接处理。)']);

  const touch = v(facts(withQuest()), ctxOf({ touch: true }, { 101: 5 }));
  eq(touch.hint, '点提示卡交任务并领奖', '触屏的键位是「点提示卡」');
  eq(JSON.stringify(v(facts(withQuest()), ctxOf())), JSON.stringify(v(facts(withQuest()), ctxOf())), '同输入同输出');
});

/* ═════════════════ 5 脚注 ═════════════════ */

test('FND521-5 markerFootnote:与头顶同源;? 压过 !;y→x→id 排序;最多 4 位;读口抛错当没事', () => {
  const f = S().markerFootnote;
  const offerOf = (m: Record<string, NpcOfferFacts>) => (n: { id: string }): NpcOfferFacts => m[n.id] ?? NO_OFFER;
  eq(f(NPCS, offerOf({ baker: { canAccept: true, canTurnIn: false }, miller: { canAccept: false, canTurnIn: true } }), 'carpenter'),
    '有事找你:!面包师、?磨坊主', '按 y 升序(面包师 y=2 在前),叹号问号各按头顶的记号');
  eq(f(NPCS, offerOf({ baker: { canAccept: true, canTurnIn: true } }), 'carpenter'), '有事找你:?面包师', '又能接又能交 ⇒ 问号压过叹号');
  eq(f(NPCS, offerOf({ carpenter: { canAccept: true, canTurnIn: false } }), 'carpenter'), '', '正在看的这位不重复列(他的事上面已经写了)');
  eq(f(NPCS, offerOf({}), 'carpenter'), '', '没有人有事 ⇒ 空串(面板不画脚注)');
  eq(f([], offerOf({}), 'x'), '');
  eq(f(null as unknown as [], offerOf({}), 'x'), '', '居民表坏了 ⇒ 空串,不抛');

  const six = Array.from({ length: 6 }, (_, i) => ({ id: `n${i + 1}`, name: `N${i + 1}`, x: 0, y: i + 1 }));
  const allOn = (): NpcOfferFacts => ({ canAccept: true, canTurnIn: false });
  eq(f(six, allOn, 'none'), '有事找你:!N1、!N2、!N3、!N4…等 6 位', '最多列 4 位,其余折成「等 N 位」');
  eq(f(six.slice(0, 4), allOn, 'none'), '有事找你:!N1、!N2、!N3、!N4', '恰好 4 位不写「等」');
  eq(f(six, allOn, 'none', 2), '有事找你:!N1、!N2…等 6 位', 'cap 可调');
  eq(f(six.slice(0, 2), (n) => { if (n.id === 'n1') throw new Error('读口坏了'); return allOn(); }, 'none'), '有事找你:!N2', '一位的读口抛错 ⇒ 当没事,别的照列');
  const tie = [{ id: 'b', name: '乙', x: 1, y: 1 }, { id: 'a', name: '甲', x: 1, y: 1 }, { id: 'c', name: '丙', x: 0, y: 1 }];
  eq(f(tie, allOn, 'none'), '有事找你:!丙、!甲、!乙', '同 y 按 x,再按 id');
  const input = [...tie];
  f(input, allOn, 'none');
  eq(input.map((n) => n.id), ['b', 'a', 'c'], '不改传入的居民表顺序');
});

/* ═════════════════ 6 DOM 壳 ═════════════════ */

test('FND521-6a createNpcPanel 挂载:收起着、不认命中、挂两次只有一层', () => {
  withDoc(() => {
    const r = rig();
    eq(r.root.findAll((e) => e.id === 'npc_panel').length, 1);
    r.panel.mount(r.root as unknown as HTMLElement);
    eq(r.root.findAll((e) => e.id === 'npc_panel').length, 1, '挂两次也只有一层');
    eq(r.panel.isOpen(), false);
    eq(r.panel.hitAt(100, 200), false, '收起着不吃任何触点(手指按下去摇杆照常起手)');
    eq(r.keys.count(), 1, '键盘监听只挂一个');
    const diary = r.card.children[1]!;
    const title = r.card.children[0]!;
    eq(diary.getAttribute('role'), 'status', '手记行在挂载时声明状态区');
    eq(title.getAttribute('role'), null, '属性不跨元素');
    title.setAttribute('role', 'heading');
    title.setAttribute('role', 'note');
    eq(title.getAttribute('role'), 'note', '同名覆盖');
    eq(diary.getAttribute('role'), 'status', '兄弟元素更新不覆盖手记');
  });
});

test('FND521-6b onTalk:非搭话回执不弹;搭话回执先摆内容再宣布展开,只在收起 → 展开那一刻宣布', () => {
  withDoc(() => {
    const r = rig();
    eq(r.panel.onTalk({}), false);
    eq(r.panel.onTalk(null), false);
    eq(r.panel.isOpen(), false);
    eq(r.st.shown, 0, '没弹就没宣布');

    eq(r.panel.onTalk(withQuest({ have: 0 })), true);
    eq(r.panel.isOpen(), true);
    eq(r.card.style.display, 'block');
    eq(r.st.shown, 1);
    ok(r.st.cardAtShow.includes('木匠 · 修篱笆'), `宣布展开的那一刻内容已经摆好(装配根此时收别的面板,不该看到半成品):${r.st.cardAtShow}`);
    ok(r.card.allText().includes('进度:0/5 暖松原木'), r.card.allText());
    eq(r.panel.hitAt(100, 200), true, '展开着,面板区域内认命中');
    eq(r.panel.hitAt(600, 200), false, '面板区域外不认');
    eq(r.panel.hitAt(100, 143), false, '上缘之外不认');

    r.panel.onTalk(withQuest({ have: 0 }));
    eq(r.st.shown, 1, '已展开时再搭话只换内容,不重复宣布');
    r.panel.close();
    eq(r.card.style.display, 'none');
    eq(r.panel.hitAt(100, 200), false, '收起后不再认命中');
    r.panel.onTalk(withQuest({ have: 0 }));
    eq(r.st.shown, 2, '收起后再展开 ⇒ 再宣布一次');
  });
});

test('FND521-6c update:别的面板展开 ⇒ 收起;背包变了件数跟着变;文字没变不碰 DOM', () => {
  withDoc(() => {
    const r = rig();
    r.panel.update();
    eq(r.panel.isOpen(), false, '没开着的 update 什么都不做');

    r.panel.onTalk(withQuest({ have: 0 }));
    /* 卡片子节点依次是 标题、终章手记行、正文…:手记行插在正文前面以后,正文是第 3 个。 */
    const firstRow = must(byId(r.root, 'npc_panel_card').children[2]!.children[0] ?? null, '正文第一行');
    r.panel.update();
    /* 这里要比对象本身:`eq` 是深比较,重画出的内容相同的新节点也会判等,拦不住「每帧都重画」。 */
    ok(byId(r.root, 'npc_panel_card').children[2]!.children[0] === firstRow, '背包没变 ⇒ 同一个节点(文字没变不碰 DOM)');

    r.st.bag[101] = 5;
    r.panel.update();
    ok(r.card.allText().includes('进度:5/5 暖松原木') && r.card.allText().includes('够了'), `背包变了面板同帧跟着变:${r.card.allText()}`);
    ok(byId(r.root, 'npc_panel_card').children[2]!.children[0] !== firstRow, '内容变了才重画');

    r.st.others = true;
    r.panel.update();
    eq(r.panel.isOpen(), false, '合成 / 炼金 / 悬赏任一张展开 ⇒ 本面板收起(同一时刻只展开一张)');
    eq(r.card.style.display, 'none');
    r.st.others = false;
    r.panel.update();
    eq(r.panel.isOpen(), false, '别的面板收起了也不自己弹回来');
    eq(r.st.shown, 1);
  });
});

test('FND521-6d 关闭:Esc 收起、别的键不理、关钮按下即收并挡住冒泡、热区不小于 48px', () => {
  withDoc(() => {
    const r = rig();
    r.keys.press('Escape');
    eq(r.panel.isOpen(), false, '没开着时 Esc 什么都不做');
    r.panel.onTalk(withQuest());
    r.keys.press('Enter');
    r.keys.press('t');
    eq(r.panel.isOpen(), true, '别的键不关');
    r.keys.press('Escape');
    eq(r.panel.isOpen(), false, 'Esc 关');

    r.panel.onTalk(withQuest());
    const close = must(r.card.find((e) => e.textContent === '关'), '关钮');
    ok(/min-height:48px/.test(close.style.cssText ?? '') && /min-width:48px/.test(close.style.cssText ?? ''), '关钮热区不小于 48px');
    eq(close.fire('pointerdown'), 1, '关钮挂了按下处理');
    eq(close.stopped, true, '按下即挡住冒泡:否则同一次按下还会落到 window 上的摇杆监听');
    eq(r.panel.isOpen(), false);
  });
});

test('FND521-6e 奖励记忆与脚注:交差回执记下奖励,之后再搭话仍写真奖励;脚注与头顶同源', () => {
  withDoc(() => {
    const r = rig();
    r.panel.onTalk(withQuest({ have: 5 }));
    ok(!r.card.allText().includes('奖励'), `没见过交差回执 ⇒ 不写奖励:${r.card.allText()}`);
    ok(r.card.allText().includes('有事找你:!面包师、?磨坊主'), `脚注列出头顶有记号的居民(正在看的木匠不列):${r.card.allText()}`);

    r.panel.onTalk(withQuest({ questStatus: 'accepted', questNow: 'completed', rewardItemId: 202, rewardCount: 3 }));
    ok(r.card.allText().includes('奖励已发:蜜糖 ×3(不会重复发)'), r.card.allText());
    r.panel.onTalk(withQuest({ questStatus: 'completed', questNow: 'completed' }));
    ok(r.card.allText().includes('奖励已发:蜜糖 ×3(不会重复发)'), `同一任务再搭话回执不带奖励,壳记着:${r.card.allText()}`);
    r.panel.onTalk(withQuest({ questId: 'q2', questTitle: '别的差事', questStatus: 'completed', questNow: 'completed' }));
    ok(r.card.allText().includes('奖励已发(不会重复发)') && !r.card.allText().includes('蜜糖'), `没见过的任务不借用别人的奖励:${r.card.allText()}`);

    r.offers.baker = NO_OFFER;
    r.offers.miller = NO_OFFER;
    r.panel.update();
    ok(!r.card.allText().includes('有事找你'), `头顶都熄了 ⇒ 脚注跟着没了:${r.card.allText()}`);
    r.offers.baker = { canAccept: true, canTurnIn: false };
    r.panel.update();
    ok(r.card.allText().includes('有事找你:!面包师'), `头顶又亮了 ⇒ 脚注同帧跟着亮:${r.card.allText()}`);
  });
});

test('FND521-6f 触屏提示写「点提示卡」;卸载干净且能重挂', () => {
  withDoc(() => {
    const t = rig({ touch: true });
    t.panel.onTalk(withQuest({ have: 0 }));
    ok(t.card.allText().includes('点提示卡交任务(物品还不够,先去凑齐)') && !t.card.allText().includes('按 Y'), t.card.allText());

    const r = rig();
    r.panel.onTalk(withQuest());
    ok(r.card.allText().includes('按 T 交任务(物品还不够,先去凑齐)') && !r.card.allText().includes('按 Y'), r.card.allText());
    r.panel.dispose();
    eq(r.root.findAll((e) => e.id === 'npc_panel').length, 0, '卸载后根上不留层');
    eq(r.keys.count(), 0, '卸载摘掉键盘监听(第二次 main() 不叠加)');
    eq(r.panel.isOpen(), false);
    eq(r.panel.hitAt(100, 200), false, '卸载后不留幽灵命中');
    r.panel.update();
    const root2 = new FakeEl();
    r.panel.mount(root2 as unknown as HTMLElement);
    eq(root2.findAll((e) => e.id === 'npc_panel').length, 1, '卸载后能重新挂到新根上');
    eq(r.keys.count(), 1);
    eq(r.panel.onTalk(withQuest()), true, '重挂后还是活的');
    r.panel.dispose();
  });
});

report('WS-FND-521');

/**
 * WS-FND-287 · 热键栏同名奇物的格内角标(WS-FND-278 留下的触屏缺口,V2「AI 万物炼金」支柱)。
 *
 * 修前:278 已让同名奇物的 title 与「手持:」行带后缀「名字·id 尾 4 位」,但触屏没有 title 气泡,
 * 不手持时两格 DOM 去掉 title 后逐字节相同、图标都只写「奇」⇒ 肉眼分不出;想分只能点一格再读「手持:」,
 * 而点按本身会改变手持物。(取证员 390×844 实测:两格图标区逐像素 diff 为 0,长按 800ms 也没有任何 tooltip 元素。)
 *
 * 修后:`hotbarLabelsOf` 给出了后缀的那些格,在格子左上角画一个小角标,文字是后缀的末 4 位。
 * 名字唯一的格子一个节点都不加。本文件守的是「玩家屏幕上多了什么」:
 *   1 同名两格各有角标、文字互不相同,且等于各自 title 的末 4 位(不手持时两格 DOM 的唯一差别就是角标文字)
 *   2 名字唯一的格子没有角标节点,整格 DOM 与改前逐字节相同(基线串来自改前代码的真实读数);同名格摘掉角标节点后也与改前一致
 *   3 丢掉其中一件 / 搭档只是手持物 / 回执晚到:角标随后缀规则(同 278)消失 / 出现
 *   4 背包增删无关物品、搭档被挤进溢出区:可见格角标不变(参与计数的是整包加手持物,与 title 同一张表)
 *   5 重建签名覆盖角标文字:只有名字变了(背包帧不变)也要重建,否则角标过期
 *   6 角标样式:pointer-events:none、不改格子尺寸、画在数量角标的对角、各屏宽下装得进格子且与数量角标不相交
 *   7 最坏情形:16 字名 + 9 位后缀,角标仍只取末 4 位;撞尾号被加长时两格角标可能相同,区分靠 title(已知取舍,钉住)
 *   8 源码钉:角标文字只从 `hotbarLabelsOf` 那张表里切,不另算尾号
 *
 * 判据怎么量:不靠浏览器。真实的 `createGameHud` 往假 DOM(与 WS-FND-278 / 249 / 226 同一手法)里挂控件、读 DOM。
 * 版面一条按「每个数字当 0.6em 满宽」的保守上界估;真字体下的实际宽度没验(见汇报「没验到的」)。
 */

import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { MAX_ITEM_NAME_LEN } from '../server/src/alchemy/prompt.ts';
import * as hud from '../client/src/ui/game_hud.ts';
import { ODDITY_ID_MIN, ODDITY_SUFFIX_DIGITS } from '../client/src/ui/alchemy_panel.ts';

/* 角标两个新导出用命名空间取:改前不存在时得到 undefined,在用例里以 TypeError 变红,而不是整份套件因链接失败读不到任何输出。 */
const { createGameHud, HOTBAR_SLOTS, hotbarCellPx, hotbarLabelsOf, itemIconStyle, itemLabelOf, hotbarBadgeOf, hotbarBadgeStyle } = hud;

/* ── 夹具:奇物 id 形如 151212035(实测);尾 4 位是后缀的来源 ── */
const ODD_A = 151212035; // 尾 4 位 2035
const ODD_B = 187407881; // 尾 4 位 7881
const ODD_C = 199999999; // 与 A / B 不同名的无关奇物
const ODD_D = 187402035; // 尾 4 位与 A 相同(2035),第 5 位不同:逼后缀加长到 5 位
const ODD_F = 251212035; // 与 A 只有第 9 位不同:逼后缀加长到整串 9 位
const SAME = '回声铃铛';
const OTHER = '星尘罐';
const THIRD = '月光糖浆';

type NameOf = (id: number) => string | undefined;
type Bag = { id: number; count: number }[];

/** 内容表里 id 升序的非奇物 id:背包按 id 升序,它们永远排在奇物前面;名字全表唯一。 */
const PLAIN = [...ITEM_BY_ID.keys()].filter((id) => id < ODDITY_ID_MIN).sort((a, b) => a - b);
const P = (n: number): number => PLAIN[n]!;
const bagOf = (ids: readonly number[]): Bag => ids.map((id) => ({ id, count: 1 }));
const portOf = (m: Record<number, string>): NameOf => (id) => m[id];

/* ═════════════ 假 DOM:与 WS-FND-278 同一手法,多一个「按下」派发 ═════════════ */

interface Ev { preventDefault(): void; stopPropagation(): void }
interface Doc { createElement(tag: string): El; defaultView: { innerWidth: number } }

class El {
  id = '';
  title = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  children: El[] = [];
  parent: El | null = null;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private readonly listeners = new Map<string, ((ev: Ev) => void)[]>();
  readonly ownerDocument: Doc;
  constructor(doc: Doc) { this.ownerDocument = doc; }
  get textContent(): string { return this.text; }
  set textContent(v: string) { this.text = v; if (v === '') this.children = []; }
  appendChild(c: El): El { c.parent = this; this.children.push(c); return c; }
  append(...cs: El[]): void { for (const c of cs) this.appendChild(c); }
  setAttribute(): void { /* 不看 aria */ }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    const l = this.listeners.get(type) ?? [];
    l.push(fn);
    this.listeners.set(type, l);
  }
  fire(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ preventDefault: () => undefined, stopPropagation: () => undefined });
  }
  getBoundingClientRect() { return this.rect; }
}

function rig(itemName?: NameOf, vw = 390) {
  const doc: Doc = { createElement: () => new El(doc), defaultView: { innerWidth: vw } };
  const root = new El(doc);
  const selected: number[] = [];
  const h = createGameHud();
  h.mount(root as unknown as HTMLElement, {
    onAction: () => undefined,
    onSelectItem: (id: number) => { selected.push(id); },
    ...(itemName === undefined ? {} : { itemName }),
  });
  const byId = (id: string): El => {
    const hit: El[] = [];
    const go = (e: El): void => { if (e.id === id) hit.push(e); e.children.forEach(go); };
    go(root);
    return hit[0]!;
  };
  return {
    selected,
    update: (bag: Bag, held: number): void => h.update(
      { me: null, target: null, prompt: '', toast: '', bag, bagCapacity: 24, heldItemId: held, online: true, offlineText: '' } as never, 0),
    cells: (): El[] => byId('gh_hotbar').children[1]!.children,
    titles: (): string[] => byId('gh_hotbar').children[1]!.children.map((c) => c.title),
    held: (): string => byId('gh_hotbar').children[0]!.textContent,
    press: (i: number): void => byId('gh_hotbar').children[1]!.children[i]!.fire('pointerdown'),
  };
}

/** 角标节点靠 `data-hotbar-badge` 认(与样式串解耦:样式被改坏时,找得到节点才能量出样式的毛病)。 */
const isBadge = (e: El): boolean => e.dataset['hotbarBadge'] !== undefined;
const badgeNode = (cell: El): El | undefined => cell.children.find(isBadge);
const badgeTexts = (cells: readonly El[]): (string | null)[] => cells.map((c) => badgeNode(c)?.textContent ?? null);

/** 逐节点序列化(title + 样式串 + 文本 + 子节点);可摘掉角标节点、可抹掉 title,用来与改前基线对拍。 */
const ser = (e: El, opt: { skipBadge?: boolean; noTitle?: boolean } = {}): string =>
  `<div title=${JSON.stringify(opt.noTitle === true ? '' : e.title)} style=${JSON.stringify(e.style['cssText'] ?? '')}>`
  + `${JSON.stringify(e.textContent)}${e.children.filter((c) => !(opt.skipBadge === true && isBadge(c))).map((c) => ser(c, opt)).join('')}</div>`;

/* ═════════════ 改前基线(改前代码的真实读数:390 宽、格 40px;图标样式用现成的 itemIconStyle,不手抄图集坐标) ═════════════ */

const CELL_OFF = 'position:relative;width:40px;height:40px;border-radius:8px;background:rgba(255,248,236,.16);border:2px solid rgba(246,217,168,.45);cursor:pointer;';
const CELL_ON = 'position:relative;width:40px;height:40px;border-radius:8px;background:rgba(255,248,236,.95);border:2px solid #ffd166;box-shadow:0 0 0 2px #3e2723;cursor:pointer;';
const CELL_EMPTY = 'position:relative;width:40px;height:40px;border-radius:8px;background:rgba(255,248,236,.16);border:2px solid rgba(246,217,168,.45);';
const ICON_ODD = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;box-sizing:border-box;font-size:20px;font-weight:800;color:#3e2723;background:#f6d9a8;border-radius:6px;';
const COUNT = 'position:absolute;right:2px;bottom:0;font-size:12px;font-weight:800;color:#fff;text-shadow:0 1px 0 #3e2723,1px 0 0 #3e2723,-1px 0 0 #3e2723,0 -1px 0 #3e2723;';
const iconPlain = (id: number): string => `position:absolute;inset:0;${itemIconStyle(id, 36)}`;
const div = (title: string, css: string, text: string, kids: readonly string[] = []): string =>
  `<div title=${JSON.stringify(title)} style=${JSON.stringify(css)}>${JSON.stringify(text)}${kids.join('')}</div>`;

/* ═════════════ 版面小尺子:按样式串里的 left/right/top/bottom 与字号估角标 / 数量角标在格内的矩形 ═════════════ */

const num = (css: string, prop: string): number | null => {
  const m = new RegExp(`(?:^|;)${prop}:(-?\\d+(?:\\.\\d+)?)(?:px)?(?:;|$)`).exec(css);
  return m === null ? null : Number(m[1]);
};
interface Box { x0: number; y0: number; x1: number; y1: number }
/** 绝对定位元素在「格子内框(边长 innerPx)」里的矩形;`w` / `h` 是调用方给的保守宽高估计。 */
function boxOf(css: string, innerPx: number, w: number, h: number): Box {
  const l = num(css, 'left'); const r = num(css, 'right'); const t = num(css, 'top'); const b = num(css, 'bottom');
  ok((l !== null) !== (r !== null), `水平方向恰有 left / right 之一:${css}`);
  ok((t !== null) !== (b !== null), `垂直方向恰有 top / bottom 之一:${css}`);
  const x0 = l !== null ? l : innerPx - (r ?? 0) - w;
  const y0 = t !== null ? t : innerPx - (b ?? 0) - h;
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}
const hits = (p: Box, q: Box): boolean => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
/** 角标估宽:4 个数字各按 0.6em 满宽 + 左右内边距各 2px;估高 = 行高。 */
const badgeBox = (css: string, innerPx: number): Box => {
  const f = num(css, 'font-size')!;
  return boxOf(css, innerPx, ODDITY_SUFFIX_DIGITS * 0.6 * f + 4, num(css, 'line-height') ?? f);
};
/** 数量角标估框:`digits` 位数字各按 0.6em 满宽(字号 12px)、高按 1.5 倍行高(比浏览器的 normal 保守)。 */
const countBox = (innerPx: number, digits: number): Box => boxOf(COUNT, innerPx, digits * 0.6 * 12, 18);

/* ═════════════ 判据 ═════════════ */

test('FND287-0 前提:夹具真实(尾号 / 奇物段 / 内容表名字唯一 / 390 宽一格 40px / 后缀位数)', () => {
  eq(String(ODD_A).slice(-4), '2035', 'A 尾 4 位');
  eq(String(ODD_B).slice(-4), '7881', 'B 尾 4 位');
  eq(String(ODD_D).slice(-4), String(ODD_A).slice(-4), 'D 与 A 尾 4 位相同(逼后缀加长)');
  eq(String(ODD_F).slice(-8), String(ODD_A).slice(-8), 'F 与 A 只有第 9 位不同(逼后缀加长到整串)');
  ok([ODD_A, ODD_B, ODD_C, ODD_D, ODD_F].every((id) => id >= ODDITY_ID_MIN), '夹具都在奇物段');
  ok(PLAIN.length >= 10, `内容表非奇物物品至少 10 件(实际 ${PLAIN.length}),溢出判据要 8 件铺底 + 2 件奇物`);
  eq(new Set(PLAIN.slice(0, 10).map((id) => itemLabelOf(id))).size, 10, '内容表前 10 件名字互不相同(它们是「名字唯一」的对照物)');
  eq(hotbarCellPx(390), 40, '390 宽的手机一格 40px(WS-FND-226 实测)');
  eq(ODDITY_SUFFIX_DIGITS, 4, '后缀位数口径(278 / 260):id 尾 4 位');
});

test('FND287-1 ★ 同名两件:两格各画一个角标,文字 = 各自 id 尾 4 位 = 各自 title 的末 4 位且互不相同;不手持时两格 DOM 的唯一差别就是角标文字', () => {
  const port = portOf({ [ODD_A]: SAME, [ODD_B]: SAME });
  for (const held of [0, ODD_A, ODD_B]) {
    const r = rig(port);
    r.update([{ id: ODD_A, count: 1 }, { id: ODD_B, count: 1 }], held);
    const cells = r.cells();
    eq(badgeTexts(cells.slice(0, 2)), ['2035', '7881'], `手持 ${held}:A / B 两格的角标文字`);
    eq(badgeTexts(cells.slice(2)), Array.from({ length: HOTBAR_SLOTS - 2 }, () => null), `手持 ${held}:空格没有角标`);
    eq(r.titles().slice(0, 2), [`${SAME}·2035`, `${SAME}·7881`], `手持 ${held}:title 仍是 278 的写法`);
    for (const [i, id] of [[0, ODD_A], [1, ODD_B]] as const) {
      const badge = badgeNode(cells[i]!)!;
      eq(badge.textContent, cells[i]!.title.slice(-4), `手持 ${held}:第 ${i} 格角标 = title 末 4 位`);
      eq(badge.textContent, String(id).slice(-ODDITY_SUFFIX_DIGITS), `手持 ${held}:第 ${i} 格角标 = 自己 id 的尾 4 位`);
      eq(cells[i]!.children[0]!.textContent, '奇', `手持 ${held}:图标仍是「奇」(角标是加在图标之外的节点)`);
      eq(cells[i]!.children[cells[i]!.children.length - 1] === badge, true, `手持 ${held}:角标节点排在图标之后`);
    }
  }
  const r0 = rig(port);
  r0.update([{ id: ODD_A, count: 1 }, { id: ODD_B, count: 1 }], 0);
  const [a, b] = r0.cells() as [El, El];
  const noTitleA = ser(a, { noTitle: true });
  const noTitleB = ser(b, { noTitle: true });
  ok(noTitleA !== noTitleB, '★ 不手持、去掉 title 后两格 DOM 不再逐字节相同(改前相同 = 取证员读到的缺口)');
  eq(noTitleA.replace('"2035"', '"7881"'), noTitleB, '两格 DOM 的唯一差别就是角标文字');
});

test('FND287-2 ★ 名字唯一的格子没有角标节点,整格 DOM 与改前逐字节相同;同名格摘掉角标节点后也与改前一致(角标纯加法)', () => {
  /* 场景一:四种物品名字全唯一(P0×3 未手持 / P1×1 手持 / 奇物 A×2 / 奇物 B×1,A、B 各自起不同名字) */
  const port1 = portOf({ [ODD_A]: OTHER, [ODD_B]: THIRD });
  const r1 = rig(port1);
  r1.update([{ id: P(0), count: 3 }, { id: P(1), count: 1 }, { id: ODD_A, count: 2 }, { id: ODD_B, count: 1 }], P(1));
  const base1 = [
    div(itemLabelOf(P(0)), CELL_OFF, '', [div('', iconPlain(P(0)), ''), div('', COUNT, '3')]),
    div(itemLabelOf(P(1)), CELL_ON, '', [div('', iconPlain(P(1)), '')]),
    div(OTHER, CELL_OFF, '', [div('', ICON_ODD, '奇'), div('', COUNT, '2')]),
    div(THIRD, CELL_OFF, '', [div('', ICON_ODD, '奇')]),
    ...Array.from({ length: HOTBAR_SLOTS - 4 }, () => div('', CELL_EMPTY, '')),
  ];
  eq(r1.cells().map((c) => ser(c)), base1, '全唯一:8 格 DOM 与改前逐字节相同');
  eq(badgeTexts(r1.cells()), Array.from({ length: HOTBAR_SLOTS }, () => null), '全唯一:没有任何角标节点');

  /* 场景二:A / B 同名,P0 与 C 名字唯一:唯一的格仍与改前逐字节相同,同名两格摘掉角标节点后与改前一致 */
  const port2 = portOf({ [ODD_A]: SAME, [ODD_B]: SAME, [ODD_C]: OTHER });
  const r2 = rig(port2);
  r2.update([{ id: P(0), count: 3 }, { id: ODD_A, count: 2 }, { id: ODD_B, count: 1 }, { id: ODD_C, count: 1 }], 0);
  const c2 = r2.cells();
  eq(ser(c2[0]!), div(itemLabelOf(P(0)), CELL_OFF, '', [div('', iconPlain(P(0)), ''), div('', COUNT, '3')]), '同名组之外的内容表物品:整格与改前相同');
  eq(ser(c2[3]!), div(OTHER, CELL_OFF, '', [div('', ICON_ODD, '奇')]), '同名组之外的奇物:整格与改前相同(没有角标)');
  eq(ser(c2[1]!, { skipBadge: true }), div(`${SAME}·2035`, CELL_OFF, '', [div('', ICON_ODD, '奇'), div('', COUNT, '2')]), '同名格 A:摘掉角标后与改前相同(数量角标仍在)');
  eq(ser(c2[2]!, { skipBadge: true }), div(`${SAME}·7881`, CELL_OFF, '', [div('', ICON_ODD, '奇')]), '同名格 B:摘掉角标后与改前相同');
  eq(c2[1]!.children.length, 3, 'A 格 = 图标 + 数量角标 + 角标');
  eq(c2[2]!.children.length, 2, 'B 格 = 图标 + 角标');
  eq(c2[1]!.children[1]!.style['cssText'], COUNT, '数量角标样式一字不改');
});

test('FND287-3 ★ 丢掉其中一件 ⇒ 另一件的角标随之消失;搭档只是手持物也算;回到同名 ⇒ 角标回来(后缀规则同 278)', () => {
  const names = new Map<number, string>([[ODD_A, SAME], [ODD_B, SAME], [ODD_C, OTHER]]);
  const r = rig((id) => names.get(id));
  r.update(bagOf([ODD_A, ODD_B, ODD_C]), 0);
  eq(badgeTexts(r.cells().slice(0, 3)), ['2035', '7881', null], '前提:三件在包,A / B 同名有角标,C 唯一没有');

  r.update(bagOf([ODD_A, ODD_C]), 0);
  eq(badgeTexts(r.cells().slice(0, 2)), [null, null], '★ 丢掉 B:A 不再同名 ⇒ 角标消失(C 本来就没有)');
  eq(r.titles().slice(0, 2), [SAME, OTHER], '丢掉 B:title 回到原名(角标与 title 同进退)');

  r.update(bagOf([ODD_B, ODD_C]), 0);
  eq(badgeTexts(r.cells().slice(0, 2)), [null, null], '改丢 A:B 的角标也消失');

  r.update(bagOf([ODD_A, ODD_B, ODD_C]), 0);
  eq(badgeTexts(r.cells().slice(0, 3)), ['2035', '7881', null], 'B 回来 ⇒ A / B 的角标回来');

  /* 搭档只是手持物(不在背包里,快照错位):它参与计数,与 title 一致 */
  r.update(bagOf([ODD_A]), ODD_B);
  eq(badgeTexts(r.cells().slice(0, 1)), ['2035'], '搭档 B 只在手上:A 仍同名 ⇒ 角标在');
  eq(r.titles()[0], `${SAME}·2035`, '同上:title 带后缀');
  r.update(bagOf([ODD_A]), 0);
  eq(badgeTexts(r.cells().slice(0, 1)), [null], '手持换空 ⇒ 搭档没了 ⇒ 角标消失');
  eq(r.titles()[0], SAME, '同上:title 回原名');
});

test('FND287-4 ★ 背包增删无关物品 / 搭档被挤进溢出区:可见格角标不变(与 title 同一张表:参与计数的是整包加手持物)', () => {
  const port = portOf({ [ODD_A]: SAME, [ODD_B]: SAME, [ODD_C]: OTHER });
  const EXPECT: Record<string, string> = { [`${SAME}·2035`]: '2035', [`${SAME}·7881`]: '7881' };
  const variants: [string, number[]][] = [
    ['只有 A / B', [ODD_A, ODD_B]],
    ['顺序倒过来', [ODD_B, ODD_A]],
    ['前面多一件内容表物品', [P(0), ODD_A, ODD_B]],
    ['前面 6 件(A 第 7 格、B 第 8 格,都可见)', [...PLAIN.slice(0, 6), ODD_A, ODD_B]],
    ['前面 7 件(A 最后一个可见格、B 在溢出区)', [...PLAIN.slice(0, 7), ODD_A, ODD_B]],
    ['夹着一件不同名奇物 C', [ODD_A, ODD_C, ODD_B]],
    ['内容表物品 + 不同名奇物', [P(3), ODD_A, ODD_B, ODD_C]],
    ['前面 8 件(A / B 都在溢出区,可见格全是名字唯一的内容表物品)', [...PLAIN.slice(0, 8), ODD_A, ODD_B]],
  ];
  for (const [what, ids] of variants) {
    const r = rig(port);
    r.update(bagOf(ids), 0);
    const cells = r.cells();
    const visibleSame = ids.slice(0, HOTBAR_SLOTS).filter((id) => id === ODD_A || id === ODD_B).length;
    let found = 0;
    cells.forEach((c, i) => {
      const exp = EXPECT[c.title];
      if (exp === undefined) {
        eq(badgeNode(c) === undefined, true, `${what}:第 ${i} 格(title「${c.title}」)名字唯一 ⇒ 没有角标`);
      } else {
        found += 1;
        eq(badgeNode(c)?.textContent, exp, `${what}:第 ${i} 格 title「${c.title}」的角标`);
      }
    });
    eq(found, visibleSame, `${what}:可见的同名格数量`);
  }
});

test('FND287-5 ★ 重建签名覆盖角标文字:背包帧一个字没变、只有名字变了(回执晚到 / 改名)也要重建,否则角标过期;内容没变不重建', () => {
  const names = new Map<number, string>();
  const r = rig((id) => names.get(id));
  const bag: Bag = [{ id: ODD_A, count: 1 }, { id: ODD_B, count: 1 }];

  r.update(bag, 0);
  eq(badgeTexts(r.cells().slice(0, 2)), [null, null], '回执还没到:名字回退成 #id,彼此不同 ⇒ 不加后缀 ⇒ 没有角标');
  eq(r.titles().slice(0, 2), [`#${ODD_A}`, `#${ODD_B}`], '前提:回退名');

  names.set(ODD_A, SAME);
  names.set(ODD_B, SAME);
  r.update(bag, 0);
  eq(badgeTexts(r.cells().slice(0, 2)), ['2035', '7881'], '★ 回执到了(背包帧没变):两格同名 ⇒ 角标出现(签名里没有名字就停在旧 DOM 上)');

  const before = r.cells()[0]!;
  r.update(bag, 0);
  ok(r.cells()[0] === before, '内容没变 ⇒ 不重建(每帧重建会吞掉点击)');

  names.set(ODD_B, OTHER);
  r.update(bag, 0);
  eq(badgeTexts(r.cells().slice(0, 2)), [null, null], '★ 只有 B 改名(背包帧没变):A 的角标随之消失');
  eq(r.titles().slice(0, 2), [SAME, OTHER], '同上:title 同步');

  names.set(ODD_B, SAME);
  r.update(bag, 0);
  eq(badgeTexts(r.cells().slice(0, 2)), ['2035', '7881'], 'B 改回同名 ⇒ 角标回来');
});

test('FND287-6 角标样式:pointer-events:none、不改格子尺寸、画在数量角标的对角、各屏宽下装得进格子且与数量角标不相交', () => {
  const port = portOf({ [ODD_A]: SAME, [ODD_B]: SAME });
  for (const vw of [320, 360, 390, 430, 768]) {
    const cellPx = hotbarCellPx(vw);
    const r = rig(port, vw);
    r.update([{ id: ODD_A, count: 2 }, { id: ODD_B, count: 1 }], 0);
    const cells = r.cells();
    for (const [i, cell] of [[0, cells[0]!], [1, cells[1]!]] as const) {
      const css = badgeNode(cell)!.style['cssText'] ?? '';
      eq(cell.style['cssText']!.startsWith(`position:relative;width:${cellPx}px;height:${cellPx}px;`), true, `${vw} 宽 第 ${i} 格:格子尺寸仍是 ${cellPx}px(热区不变)`);
      ok(css.includes('pointer-events:none;'), `${vw} 宽 第 ${i} 格:角标 pointer-events:none(不吞点击)`);
      ok(css.includes('position:absolute;'), `${vw} 宽 第 ${i} 格:角标绝对定位,不占格内流`);
      eq(num(css, 'line-height'), num(css, 'font-size'), `${vw} 宽 第 ${i} 格:行高显式写出且等于字号(不写则浏览器按 normal ≈1.2 倍字号算,角标变高、可能压到格子下半部,版面估框就是瞎的)`);
      eq(css, hotbarBadgeStyle(cellPx), `${vw} 宽 第 ${i} 格:样式串 = hotbarBadgeStyle(格边长)`);
      const inner = cellPx - 4;
      const bb = badgeBox(css, inner);
      ok(bb.x0 >= 0 && bb.y0 >= 0 && bb.x1 <= inner && bb.y1 <= inner, `${vw} 宽 第 ${i} 格:角标估框 ${JSON.stringify(bb)} 装得进内框 ${inner}px`);
    }
    /* A 格有数量角标(×2):两个角标估框不相交;角标在左上、数量在右下 */
    const countCss = cells[0]!.children[1]!.style['cssText'] ?? '';
    eq(countCss, COUNT, `${vw} 宽:A 格第二个子节点是数量角标(样式一字不改)`);
    const bbA = badgeBox(badgeNode(cells[0]!)!.style['cssText'] ?? '', cellPx - 4);
    ok(!hits(bbA, countBox(cellPx - 4, 3)), `${vw} 宽:角标 ${JSON.stringify(bbA)} 与 3 位数量角标 ${JSON.stringify(countBox(cellPx - 4, 3))} 不相交`);
    const badgeCss = badgeNode(cells[0]!)!.style['cssText'] ?? '';
    ok(num(badgeCss, 'left') !== null && num(badgeCss, 'top') !== null && num(badgeCss, 'right') === null && num(badgeCss, 'bottom') === null,
      `${vw} 宽:角标锚在左上,数量角标锚在右下(对角)`);
  }
  /* 格子边长取遍 30..46(hotbarCellPx 的上下限):纯样式也装得下 */
  for (let px = 30; px <= 46; px += 1) {
    const css = hotbarBadgeStyle(px);
    const inner = px - 4;
    const bb = badgeBox(css, inner);
    ok(bb.x0 >= 0 && bb.y0 >= 0 && bb.x1 <= inner && bb.y1 <= inner, `格 ${px}px:角标估框 ${JSON.stringify(bb)} 装得进内框 ${inner}px`);
    ok(!hits(bb, countBox(inner, 3)), `格 ${px}px:与 3 位数量角标不相交`);
    ok((num(css, 'font-size') ?? 0) >= 8, `格 ${px}px:角标字号不小于 8px`);
  }
  ok((num(hotbarBadgeStyle(40), 'font-size') ?? 0) >= 11, '390 宽(格 40px):角标字号不小于 11px(取证员要在手机上读得出)');
});

test('FND287-7 最坏情形:16 字名 + 9 位后缀,角标仍只取末 4 位;撞尾号被加长时两格角标可能相同,区分靠 title(已知取舍,钉住)', () => {
  const longName = '回声铃铛'.repeat(4);
  eq(Array.from(longName).length, MAX_ITEM_NAME_LEN, '前提:名字取满服务端上限');
  const port = portOf({ [ODD_A]: longName, [ODD_F]: longName, [ODD_B]: longName, [ODD_D]: longName });

  /* A / F 只差第 9 位 ⇒ 278 把后缀加长到整串 9 位 */
  const rf = rig(port);
  rf.update([{ id: ODD_A, count: 1 }, { id: ODD_F, count: 1 }], 0);
  const lf = hotbarLabelsOf(bagOf([ODD_A, ODD_F]), 0, port);
  eq(lf.get(ODD_A), `${longName}·${ODD_A}`, '前提:A 的后缀是整串 9 位');
  eq(lf.get(ODD_F), `${longName}·${ODD_F}`, '前提:F 的后缀是整串 9 位');
  eq(badgeTexts(rf.cells().slice(0, 2)), ['2035', '2035'], '9 位后缀:角标仍只取末 4 位 ⇒ 两格角标相同(尾号撞了)');
  ok(rf.titles()[0] !== rf.titles()[1], '……但 title 仍可区分(整串 9 位)');
  eq(rf.held(), '', '前提:没手持');
  rf.update([{ id: ODD_A, count: 1 }, { id: ODD_F, count: 1 }], ODD_F);
  eq(rf.held(), `手持:${longName}·${ODD_F}`, '……且手持行也能区分');
  eq(badgeNode(rf.cells()[0]!)!.style['cssText'], badgeNode(rf.cells()[1]!)!.style['cssText'], '角标样式与名字长短无关(不撑格)');

  /* A / D 尾 4 位相同、第 5 位不同 ⇒ 后缀加长到 5 位,角标仍取末 4 位 */
  const rd = rig(port);
  rd.update([{ id: ODD_A, count: 1 }, { id: ODD_D, count: 1 }], 0);
  eq(rd.titles().slice(0, 2), [`${longName}·12035`, `${longName}·02035`], '前提:后缀加长到 5 位,保留前导 0');
  eq(badgeTexts(rd.cells().slice(0, 2)), ['2035', '2035'], '5 位后缀:角标取末 4 位 ⇒ 两格相同,区分靠 title');

  /* 同名组里尾号没撞的两件:仍各自末 4 位、互不相同(撞尾号是少数) */
  const rb = rig(port);
  rb.update([{ id: ODD_A, count: 1 }, { id: ODD_B, count: 1 }], 0);
  eq(badgeTexts(rb.cells().slice(0, 2)), ['2035', '7881'], '尾号没撞:16 字名下两格角标互不相同');
});

test('FND287-8 源码钉:角标文字只从 hotbarLabelsOf 那张表里切(不另算尾号);位数取自炼金面板的同一个常量', () => {
  const SRC = readFileSync(new URL('../client/src/ui/game_hud.ts', import.meta.url), 'utf8');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const count = (sub: string): number => CODE.split(sub).length - 1;
  eq(count('disambiguateNames('), 1, '后缀只在 hotbarLabelsOf 里算一次(角标不另起一份)');
  eq(count('hotbarLabelsOf('), 2, 'hotbarLabelsOf 只有「定义 + update 里那一次调用」(角标不另算一张表)');
  ok(CODE.includes('hotbarBadgeOf(label, itemLabelOf(it.id, nameOf))'), '格子循环里角标文字 = hotbarBadgeOf(该格的 title 文字, 不带后缀的名字)');
  ok(/const label = shownNames\.get\(it\.id\)!;/.test(CODE), '该格 label 取自 shownNames(update 里 hotbarLabelsOf 的返回值),title 与角标共用');
  const fn = /export function hotbarBadgeOf[\s\S]*?\n}\n/.exec(CODE);
  ok(fn !== null, '找得到 hotbarBadgeOf 的函数体');
  ok(fn![0].includes('label.slice(-ODDITY_SUFFIX_DIGITS)'), 'hotbarBadgeOf 只对 label 做末位切片');
  ok(!/String\(|idTail|\.id\b|ODDITY_ID_MIN/.test(fn![0]), 'hotbarBadgeOf 不碰 id(不另算尾号)');
  ok(/import \{[^}]*ODDITY_SUFFIX_DIGITS[^}]*\} from '\.\/alchemy_panel\.ts'/.test(CODE), '位数常量来自 alchemy_panel(与 278 / 260 同一口径)');
  eq(count('dataset.hotbarBadge'), 1, '角标节点带 data-hotbar-badge 标记(给取证 / 判据认节点用)');
});

test('FND287-9 点按带角标的格仍选中它自己(监听挂在格子上,同名两格各选各的)', () => {
  const r = rig(portOf({ [ODD_A]: SAME, [ODD_B]: SAME }));
  r.update([{ id: ODD_A, count: 1 }, { id: ODD_B, count: 1 }], 0);
  r.press(0);
  r.press(1);
  r.press(0);
  eq(r.selected, [ODD_A, ODD_B, ODD_A], '按第 0 / 1 / 0 格依次选中 A / B / A');
});

test('FND287-10 纯函数 hotbarBadgeOf:label 与不带后缀的名字相同 ⇒ null;否则取 label 末 4 位(含 5 位 / 9 位加长后缀、名字里带「·」的唯一物品)', () => {
  eq(hotbarBadgeOf(`${SAME}·2035`, SAME), '2035', '4 位后缀');
  eq(hotbarBadgeOf(`${SAME}·12035`, SAME), '2035', '5 位后缀只取末 4 位');
  eq(hotbarBadgeOf(`${SAME}·151212035`, SAME), '2035', '9 位后缀只取末 4 位');
  eq(hotbarBadgeOf(`${SAME}·0035`, SAME), '0035', '前导 0 保留');
  eq(hotbarBadgeOf(OTHER, OTHER), null, '名字唯一(label 无后缀)⇒ null');
  eq(hotbarBadgeOf('甲·乙丙丁戊', '甲·乙丙丁戊'), null, '名字本身带「·」的唯一物品 ⇒ null(不能靠找「·」判后缀)');
  eq(hotbarBadgeOf('#7', '#7'), null, '回退名 #id ⇒ null');
  const labels = hotbarLabelsOf(bagOf([ODD_A, ODD_B, ODD_C]), 0, portOf({ [ODD_A]: SAME, [ODD_B]: SAME, [ODD_C]: OTHER }));
  const port = portOf({ [ODD_A]: SAME, [ODD_B]: SAME, [ODD_C]: OTHER });
  eq([ODD_A, ODD_B, ODD_C].map((id) => hotbarBadgeOf(labels.get(id)!, itemLabelOf(id, port))), ['2035', '7881', null], '与 hotbarLabelsOf 串起来:同名两件有、唯一的没有');
});

report('WS-FND-287');

/**
 * WS-FND-278 · 热键栏 / 手持提示里的同名奇物区分(G18 ③,V2「AI 万物炼金」支柱,WS-FND-249 / 260 留下的尾巴)。
 *
 * 修前:炼出的奇物每件有独立物品 id,名字却可能相同(LLM 起名会撞;离线降级取名器是确定性的、也会撞)。
 * 炼金面板已按 WS-FND-260 给同名奇物加「·id 尾 4 位」后缀,可热键栏的每格 title 与「手持:」仍只印名字 ⇒
 * 背包里有两件「月光糖浆」时,玩家把鼠标 / 手指停在两格上读到同一个 title,分不出哪格是哪件。
 * (改前读数:格1 title="月光糖浆"、格2 title="月光糖浆"、手持提示="手持:月光糖浆")
 *
 * 本文件守的是「玩家屏幕上多了什么」:
 *   1 纯函数 `hotbarLabelsOf`:同名的不同奇物 id 各带一个由 id 决定的后缀;名字唯一的物品一个字不变;
 *     与炼金面板的 `disambiguateNames` 同一规则(同一件奇物在面板和热键栏写法一致)
 *   2 真实 `createGameHud` 驱动假 DOM:每格 title、「手持:」、重建签名三处走同一张表,同一件物品三处后缀一致
 *   3 后缀稳定:只由「这件奇物自己的 id + 整个背包里是否还有同名的另一件」决定,
 *     与背包顺序、无关物品的拾取 / 丢弃、同名搭档被挤进溢出区都无关
 *   4 版面:后缀加进「手持:」那一行,最坏情形(16 字名 + 9 位后缀)仍不超过热键栏的宽度(不会撑宽 / 折行)
 *
 * 判据怎么量:不靠浏览器。真实的 `createGameHud` 往假 DOM(与 WS-FND-249 / 226 同一手法)里挂控件、读 title / textContent。
 * 版面一条按「每个字都当 12px 满宽」的保守上界估;真字体下的实际宽度没验(见汇报「没验到的」)。
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { MAX_ITEM_NAME_LEN } from '../server/src/alchemy/prompt.ts';
import { createGameHud, type GameHudEvents, TOAST_MS, HOTBAR_SLOTS, hotbarCellPx, hotbarLabelsOf, itemLabelOf } from '../client/src/ui/game_hud.ts';
import { disambiguateNames, ODDITY_ID_MIN } from '../client/src/ui/alchemy_panel.ts';

/* ── 夹具:奇物 id 形如 151212035(实测);尾 4 位是后缀的来源 ── */
const ODD_A = 151212035; // 尾 4 位 2035
const ODD_E = 170003333; // 尾 4 位 3333
const ODD_B = 187407881; // 尾 4 位 7881
const ODD_D = 187402035; // 尾 4 位与 A 相同(2035),第 5 位不同:逼后缀加长
const ODD_C = 199999999; // 与 A / B 不同名的无关奇物
const ODD_F = 251212035; // 与 A 只有第 9 位不同:逼后缀加长到整串 9 位(版面最坏情形)
const SAME = '月光糖浆';
const OTHER = '星尘罐';

type NameOf = (id: number) => string | undefined;
type Bag = { id: number; count: number }[];

/** 内容表里 id 升序的非奇物 id:背包按 id 升序,它们永远排在奇物前面。 */
const PLAIN = [...ITEM_BY_ID.keys()].filter((id) => id < ODDITY_ID_MIN).sort((a, b) => a - b);
const P = (n: number): number => PLAIN[n]!;
const bagOf = (ids: readonly number[]): Bag => ids.map((id) => ({ id, count: 1 }));
const portOf = (m: Record<number, string>): NameOf => (id) => m[id];
const NAMES_AB: Record<number, string> = { [ODD_A]: SAME, [ODD_B]: SAME };
const lab = (ids: readonly number[], held: number, nameOf?: NameOf): Map<number, string> => hotbarLabelsOf(bagOf(ids), held, nameOf);

/* ═════════════ 假 DOM:与 WS-FND-249 的 hudRig 同一手法,多一个「按下」派发 ═════════════ */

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
  /* 与浏览器一致:父元素读到的是自己加后代的文字(文字卡的字装在卡内的一层里,G57)。 */
  get textContent(): string { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this.text = v; this.children = []; }
  appendChild(c: El): El { c.parent = this; this.children.push(c); return c; }
  append(...cs: El[]): void { for (const c of cs) this.appendChild(c); }
  setAttribute(): void { /* 不看 aria */ }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    const l = this.listeners.get(type) ?? [];
    l.push(fn);
    this.listeners.set(type, l);
  }
  /** 派发 pointerdown(热键栏每格挂的就是它);没挂处理的格子(空格)什么也不发生。 */
  tap(): void { for (const fn of this.listeners.get('pointerdown') ?? []) fn({ preventDefault() { /* 桩 */ }, stopPropagation() { /* 桩 */ } }); }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
}

function rig(itemName?: NameOf, selected: number[] = [], events: GameHudEvents = {}) {
  const doc: Doc = { createElement: () => new El(doc), defaultView: { innerWidth: 390 } };
  const root = new El(doc);
  const hud = createGameHud();
  hud.mount(root as unknown as HTMLElement, {
    ...events,
    onAction: () => undefined,
    onSelectItem: (id) => { selected.push(id); },
    ...(itemName === undefined ? {} : { itemName }),
  });
  type V = Parameters<typeof hud.update>[0];
  const byId = (id: string): El => {
    const hit: El[] = [];
    const go = (e: El): void => { if (e.id === id) hit.push(e); e.children.forEach(go); };
    go(root);
    if (hit[0] === undefined) throw new Error(`假 DOM 里没有 #${id}`);
    return hit[0];
  };
  const cells = (): El[] => byId('gh_hotbar').children[1]!.children;
  return {
    update: (bag: Bag, held: number): void => hud.update(
      { me: null, target: null, prompt: '', toast: '', bag, bagCapacity: 24, heldItemId: held, online: true, offlineText: '' } as V,
      0,
    ),
    cells, hud, byId,
    titles: (): string[] => cells().map((c) => c.title),
    icons: (): string[] => cells().map((c) => c.children[0]?.textContent ?? ''),
    held: (): string => byId('gh_hotbar').children[0]!.textContent,
    bagText: (): string => byId('gh_hotbar').children[2]!.textContent,
    tap: (i: number): void => cells()[i]!.tap(),
  };
}

/* ═════════════════════════════════ 判据 ═════════════════════════════════ */

test('FND278-0 前提:夹具的奇物 id 在奇物段内、尾数与注释一致;内容表前 9 件名字互不相同;390 宽一格 40px(尺子不瞎)', () => {
  eq(HOTBAR_SLOTS, 8, '本文件的溢出判据按 8 格写');
  for (const id of [ODD_A, ODD_E, ODD_B, ODD_D, ODD_C, ODD_F]) ok(id >= ODDITY_ID_MIN, `${id} 应 ≥ ODDITY_ID_MIN(${ODDITY_ID_MIN})`);
  eq(String(ODD_A).slice(-4), '2035', 'A 尾 4 位');
  eq(String(ODD_B).slice(-4), '7881', 'B 尾 4 位');
  eq(String(ODD_E).slice(-4), '3333', 'E 尾 4 位');
  eq(String(ODD_D).slice(-4), '2035', 'D 与 A 尾 4 位相同(逼后缀加长)');
  eq(String(ODD_F).slice(-8), String(ODD_A).slice(-8), 'F 与 A 只有第 9 位不同(逼后缀加长到整串)');
  ok(PLAIN.length >= 9, `内容表非奇物物品至少 9 件(实际 ${PLAIN.length}),溢出判据要 7 件铺底 + 2 件奇物`);
  eq(new Set(PLAIN.slice(0, 9).map((id) => itemLabelOf(id))).size, 9, '内容表前 9 件名字互不相同(它们是「名字唯一」的对照物)');
  eq(hotbarCellPx(390), 40, '390 宽的手机一格 40px(WS-FND-226 实测)');
});

test('FND278-1 基线:单件物品的名字函数 itemLabelOf 仍只回名字(同名两件读到同一个名字 —— 修前热键栏两格 title 相同的根源)', () => {
  const port = portOf(NAMES_AB);
  eq(itemLabelOf(ODD_A, port), SAME, 'A 的名字');
  eq(itemLabelOf(ODD_B, port), SAME, 'B 的名字(与 A 相同)');
  eq(itemLabelOf(ODD_A), `#${ODD_A}`, '没有端口、内容表也没有 ⇒ #id(与修前一字不差)');
  eq(itemLabelOf(P(0), port), ITEM_BY_ID.get(P(0))!.name, '内容表物品走内容表');
});

test('FND278-2 同名两件:每格 title 与「手持:」都带后缀且互不相同(改前两格 title 相同)', () => {
  const r = rig(portOf(NAMES_AB));
  r.update(bagOf([P(0), ODD_A, ODD_B]), ODD_B);
  eq(r.titles().slice(0, 3), [ITEM_BY_ID.get(P(0))!.name, `${SAME}·2035`, `${SAME}·7881`], '同名两格各带自己 id 尾 4 位;名字唯一的内容表物品不变');
  ok(r.titles()[1] !== r.titles()[2], '★ 两件同名奇物的 title 必须不同');
  eq(r.titles().slice(3), ['', '', '', '', ''], '空格仍是空 title');
  eq(r.held(), `手持:${SAME}·7881`, '手持提示带的是手上那件的后缀');
});

test('FND278-3 名字唯一的物品一个字不变(与改前 itemLabelOf 逐字节相同):内容表物品 / 唯一名的奇物 / 没名字的奇物(#id)', () => {
  const port = portOf({ [ODD_A]: OTHER, [ODD_B]: SAME });
  const ids = [P(0), P(1), ODD_A, ODD_B, ODD_C];
  const map = lab(ids, P(1), port);
  for (const id of ids) eq(map.get(id), itemLabelOf(id, port), `物品 ${id} 名字唯一 ⇒ 与改前逐字节相同`);
  eq(map.get(ODD_C), `#${ODD_C}`, '端口不认得的奇物仍是 #id');
  const r = rig(port);
  r.update(bagOf(ids), P(1));
  eq(r.titles().slice(0, 5), ids.map((id) => itemLabelOf(id, port)), 'DOM 里每格 title 与改前一字不差');
  eq(r.held(), `手持:${itemLabelOf(P(1), port)}`, '手持提示与改前一字不差');
});

test('FND278-4 三件同名:三个互不相同的后缀,各自由 id 尾 4 位决定', () => {
  const port = portOf({ [ODD_A]: SAME, [ODD_E]: SAME, [ODD_B]: SAME });
  const map = lab([ODD_A, ODD_E, ODD_B], 0, port);
  eq([map.get(ODD_A), map.get(ODD_E), map.get(ODD_B)], [`${SAME}·2035`, `${SAME}·3333`, `${SAME}·7881`], '三件三个后缀');
  eq(new Set(map.values()).size, 3, '互不相同');
  const r = rig(port);
  r.update(bagOf([ODD_A, ODD_E, ODD_B]), ODD_E);
  eq(r.titles().slice(0, 3), [`${SAME}·2035`, `${SAME}·3333`, `${SAME}·7881`], 'DOM 三格 title');
  eq(r.held(), `手持:${SAME}·3333`, '手持提示');
});

test('FND278-5 不同名不误加:id 尾数相同但名字不同 ⇒ 都不加;同名且尾数相同 ⇒ 后缀加长到分得开,且与炼金面板同一结果', () => {
  const diff = lab([ODD_A, ODD_D], 0, portOf({ [ODD_A]: SAME, [ODD_D]: OTHER }));
  eq([diff.get(ODD_A), diff.get(ODD_D)], [SAME, OTHER], '★ 尾 4 位相同但名字不同 ⇒ 谁都不加后缀');
  const same = lab([ODD_A, ODD_D], 0, portOf({ [ODD_A]: SAME, [ODD_D]: SAME }));
  eq([same.get(ODD_A), same.get(ODD_D)], [`${SAME}·12035`, `${SAME}·02035`], '同名且尾 4 位相同 ⇒ 这一组一起加长到 5 位(保留前导 0)');
  const panel = disambiguateNames([{ id: ODD_A, name: SAME }, { id: ODD_D, name: SAME }]);
  eq([same.get(ODD_A), same.get(ODD_D)], panel, '★ 与炼金面板的 disambiguateNames 同一结果(同一件奇物在面板和热键栏写法一致)');
});

test('FND278-6 nameOf 认不出名字时的退化:没端口 / 端口回 undefined / 空串 / 空白 ⇒ 与改前一致;兜底「未命名奇物」撞名 ⇒ 才加后缀', () => {
  const bag = bagOf([P(0), ODD_A, ODD_B]);
  const expectBefore = bag.map((b) => itemLabelOf(b.id));
  eq(expectBefore.slice(1), [`#${ODD_A}`, `#${ODD_B}`], '前提:没端口时奇物写 #id,彼此不同');
  const rigs: [string, NameOf | undefined][] = [
    ['没有端口', undefined],
    ['端口恒回 undefined', () => undefined],
    ['端口回空串', () => ''],
    ['端口回空白', () => '   '],
  ];
  for (const [what, port] of rigs) {
    const r = rig(port);
    r.update(bag, ODD_A);
    eq(r.titles().slice(0, 3), expectBefore, `${what}:title 与改前一致(#id 彼此不同 ⇒ 不加后缀)`);
    eq(r.held(), `手持:#${ODD_A}`, `${what}:「手持:」与改前一致`);
    eq([...hotbarLabelsOf(bag, ODD_A, port).values()], expectBefore, `${what}:纯函数与改前一致`);
  }
  const fallback: NameOf = (id) => (id >= ODDITY_ID_MIN ? '未命名奇物' : undefined);
  const r2 = rig(fallback);
  r2.update(bag, ODD_B);
  eq(r2.titles().slice(1, 3), ['未命名奇物·2035', '未命名奇物·7881'], '装配根的兜底端口(奇物统一回「未命名奇物」)让两件撞名 ⇒ 带后缀才分得开');
  eq(r2.held(), '手持:未命名奇物·7881', '手持提示同理');
});

test('FND278-7 奇物撞了内容表物品的名字:内容表物品原名不变,奇物让步加后缀', () => {
  const plainName = ITEM_BY_ID.get(P(0))!.name;
  const map = lab([P(0), ODD_A], 0, portOf({ [ODD_A]: plainName }));
  eq(map.get(P(0)), plainName, '内容表物品永远原名');
  eq(map.get(ODD_A), `${plainName}·2035`, '撞名的奇物加后缀');
});

test('FND278-8 同一件算一件:同 id 出现两次 / 手持恰是背包里那件 ⇒ 不加后缀', () => {
  const port = portOf(NAMES_AB);
  eq(hotbarLabelsOf([{ id: ODD_A }, { id: ODD_A }], 0, port).get(ODD_A), SAME, '背包里同 id 两行(同一件)⇒ 不加');
  eq(lab([ODD_A], ODD_A, port).get(ODD_A), SAME, '手持就是背包里这一件 ⇒ 不加');
  eq(lab([ODD_A, ODD_B], ODD_A, port).size, 2, '手持与背包重合不产生多余条目');
});

test('FND278-9 后缀稳定(纯函数):背包顺序、无关物品、不同名的奇物进出都不改变同名两件的后缀', () => {
  const port = portOf({ ...NAMES_AB, [ODD_C]: OTHER });
  const plains8 = PLAIN.slice(0, 8);
  const variants: number[][] = [
    [ODD_A, ODD_B],
    [ODD_B, ODD_A],
    [P(0), ODD_A, ODD_B],
    [...plains8, ODD_A, ODD_B],
    [ODD_A, ODD_C, ODD_B],
    [P(3), ODD_A, ODD_B, ODD_C],
  ];
  for (const ids of variants) {
    const m = lab(ids, 0, port);
    eq([m.get(ODD_A), m.get(ODD_B)], [`${SAME}·2035`, `${SAME}·7881`], `背包 ${JSON.stringify(ids)} 里 A / B 的后缀不变`);
  }
  eq(lab([ODD_A, ODD_B], 0, port).get(ODD_A), lab([ODD_A, ODD_B], 0, port).get(ODD_A), '同一输入反复算结果相同(确定性)');
});

test('FND278-10 后缀稳定(DOM):拾取 / 丢弃一件无关物品后,同一件奇物的 title 与「手持:」不变,物品换格也不变', () => {
  const r = rig(portOf({ ...NAMES_AB, [ODD_C]: OTHER }));
  r.update(bagOf([ODD_A, ODD_B]), ODD_A);
  eq(r.titles().slice(0, 2), [`${SAME}·2035`, `${SAME}·7881`], '起点');
  eq(r.held(), `手持:${SAME}·2035`, '起点的手持');
  r.update(bagOf([P(0), ODD_A, ODD_B]), ODD_A);
  eq(r.titles().slice(1, 3), [`${SAME}·2035`, `${SAME}·7881`], '拾取一件内容表物品:A / B 右移一格,后缀不变');
  eq(r.held(), `手持:${SAME}·2035`, '手持提示不变');
  r.update(bagOf([P(0), ODD_A, ODD_B, ODD_C]), ODD_A);
  eq(r.titles().slice(1, 3), [`${SAME}·2035`, `${SAME}·7881`], '再拾取一件不同名的奇物:后缀不变');
  eq(r.titles()[3], OTHER, '不同名的那件仍是原名');
  r.update(bagOf([ODD_A, ODD_B]), ODD_A);
  eq(r.titles().slice(0, 2), [`${SAME}·2035`, `${SAME}·7881`], '全部丢掉无关物品:回到起点,后缀仍不变');
});

test('FND278-11 三处一致:手持提示、每格 title 对同一件物品写法相同(手持换成谁,「手持:」就是谁那一格的 title)', () => {
  const r = rig(portOf({ ...NAMES_AB, [ODD_C]: OTHER }));
  const ids = [P(0), ODD_A, ODD_B, ODD_C];
  for (let i = 0; i < ids.length; i += 1) {
    r.update(bagOf(ids), ids[i]!);
    eq(r.held(), `手持:${r.titles()[i]!}`, `手持第 ${i} 格那件:「手持:」与该格 title 同一写法`);
  }
  eq(r.titles()[1] !== r.titles()[2], true, '前提:A / B 两格 title 不同');
});

test('FND278-12 手持物不在背包里也参与计数;没选(0)⇒ 不显示、不进表;空背包 ⇒ 全空格', () => {
  const port = portOf(NAMES_AB);
  const m = lab([ODD_A], ODD_B, port);
  eq([m.get(ODD_A), m.get(ODD_B)], [`${SAME}·2035`, `${SAME}·7881`], '手持 B 不在背包(快照错位)⇒ 仍与 A 区分');
  const r = rig(port);
  r.update(bagOf([ODD_A]), ODD_B);
  eq(r.titles()[0], `${SAME}·2035`, 'DOM:背包里的 A 带后缀');
  eq(r.held(), `手持:${SAME}·7881`, 'DOM:手持的 B 带后缀');
  r.update(bagOf([ODD_A]), 0);
  eq(r.held(), '', '没选手持物 ⇒ 不显示');
  eq(r.titles()[0], SAME, '手持清掉后 A 没有同名搭档 ⇒ 回到原名');
  eq(lab([], 0, port).size, 0, '★ 空背包 + 没选 ⇒ 表是空的(0 不是物品)');
  const empty = rig(port);
  empty.update([], 0);
  eq(empty.titles(), Array(HOTBAR_SLOTS).fill(''), '空背包:8 个空格');
  eq(empty.held(), '', '空背包:没有手持提示');
});

test('FND278-13 栏位溢出:溢出区的同名搭档也参与计数 ⇒ 可见这件的后缀不因搭档被挤出去而消失 / 出现', () => {
  const port = portOf(NAMES_AB);
  const six = PLAIN.slice(0, 6);
  const r = rig(port);
  r.update(bagOf([...six, ODD_A, ODD_B]), ODD_A);
  eq([r.titles()[6], r.titles()[7]], [`${SAME}·2035`, `${SAME}·7881`], '起点:6 件铺底 + A + B 刚好 8 格,两件都可见');
  r.update(bagOf([...six, P(6), ODD_A, ODD_B]), ODD_A);
  eq(r.titles()[7], `${SAME}·2035`, '★ 拾取一件无关物品,B 被挤进溢出区:可见的 A 后缀不变');
  eq(r.held(), `手持:${SAME}·2035`, '手持提示不变');
  ok(r.bagText().includes('另有 1 种在包里'), '溢出提示照旧:另有 1 种在包里');
  r.update(bagOf([...six, ODD_A, ODD_B]), ODD_A);
  eq(r.titles()[6], `${SAME}·2035`, '丢掉那件无关物品,B 回到可见区:A 后缀仍不变');
  r.update(bagOf([...six, P(6), ODD_A]), ODD_A);
  eq(r.titles()[7], SAME, 'B 真的没了(不是被挤出去)⇒ A 没有同名搭档 ⇒ 回到原名');
  const m = lab([...PLAIN.slice(0, 8), ODD_A, ODD_B], 0, port);
  eq([m.get(ODD_A), m.get(ODD_B)], [`${SAME}·2035`, `${SAME}·7881`], '纯函数:两件都在溢出区时标签表里也有(整包参与)');
});

test('FND278-14 重建:名字晚到 / 搭档改名 / 溢出区搭档改名,后缀随之出现或消失(重建签名覆盖整个背包)', () => {
  const names = new Map<number, string>();
  const port: NameOf = (id) => names.get(id) ?? (id >= ODDITY_ID_MIN ? '未命名奇物' : undefined);
  const r = rig(port);
  const bag = bagOf([ODD_A, ODD_B]);
  r.update(bag, 0);
  eq(r.titles().slice(0, 2), ['未命名奇物·2035', '未命名奇物·7881'], '两件都还没学到名字 ⇒ 撞名 ⇒ 带后缀');
  names.set(ODD_A, SAME);
  r.update(bag, 0);
  eq(r.titles().slice(0, 2), [SAME, '未命名奇物'], 'A 学到名字 ⇒ 两件不再同名 ⇒ 后缀都消失(背包帧没变,名字变了也重建)');
  names.set(ODD_B, SAME);
  r.update(bag, 0);
  eq(r.titles().slice(0, 2), [`${SAME}·2035`, `${SAME}·7881`], 'B 也学到同一个名字 ⇒ 后缀重新出现');

  /* ★ 搭档在溢出区:可见格的名字、手持物、背包帧都没变,只有溢出区那件改名 —— 签名只看可见格就会停在旧后缀上 */
  const names2 = new Map<number, string>([[ODD_A, SAME], [ODD_B, OTHER]]);
  const r2 = rig((id) => names2.get(id));
  const bag2 = bagOf([...PLAIN.slice(0, 7), ODD_A, ODD_B]);
  r2.update(bag2, 0);
  eq(r2.titles()[7], SAME, '前提:B 在溢出区且名字不同 ⇒ A 原名');
  names2.set(ODD_B, SAME);
  r2.update(bag2, 0);
  eq(r2.titles()[7], `${SAME}·2035`, '★ 溢出区的 B 改成同名 ⇒ 可见的 A 要重建出后缀');
});

test('FND278-15 带后缀的格子照样点得动、传出的是原物品 id;图标字不被后缀污染(奇物仍是「奇」)', () => {
  const selected: number[] = [];
  const r = rig(portOf(NAMES_AB), selected);
  r.update(bagOf([P(0), ODD_A, ODD_B]), 0);
  r.tap(1);
  r.tap(2);
  r.tap(5);
  eq(selected, [ODD_A, ODD_B], '点两格带后缀的奇物 ⇒ 选中的是它们各自的 id(空格不发事件)');
  eq(r.icons().slice(1, 3), ['奇', '奇'], '奇物格的图标字仍是「奇」');
  const solo = rig(portOf(NAMES_AB));
  solo.update(bagOf([ODD_A]), 0);
  eq(solo.icons()[0], '奇', '单件时图标字也是「奇」(与有没有后缀无关)');
});

test('FND278-16 纯函数:入参(冻结)不被改;与炼金面板对同一组奇物给出同一串写法', () => {
  const port = portOf({ [ODD_A]: SAME, [ODD_E]: SAME, [ODD_B]: SAME });
  const bag = Object.freeze([Object.freeze({ id: ODD_A }), Object.freeze({ id: ODD_E }), Object.freeze({ id: ODD_B })]);
  const out = hotbarLabelsOf(bag, 0, port);
  eq(bag.map((b) => b.id), [ODD_A, ODD_E, ODD_B], '入参没被改');
  const panel = disambiguateNames([ODD_A, ODD_E, ODD_B].map((id) => ({ id, name: SAME })));
  eq([ODD_A, ODD_E, ODD_B].map((id) => out.get(id)), panel, '热键栏与炼金面板同一规则同一结果');
});

test('FND278-17 版面:「手持:」那一行最坏情形(16 字名 + 撞到整串 9 位的后缀)按每字 12px 满宽估仍不超过热键栏宽度(390 宽)', () => {
  const longName = '月'.repeat(MAX_ITEM_NAME_LEN);
  const port = portOf({ [ODD_A]: longName, [ODD_F]: longName });
  const r = rig(port);
  r.update(bagOf([ODD_A, ODD_F]), ODD_A);
  const held = r.held();
  eq(held, `手持:${longName}·${ODD_A}`, '前提:最坏情形下后缀撞到整串 9 位');
  const GAP = 4;
  const FRAME = 14; /* 与 game_hud 的 HOTBAR_GAP_PX / HOTBAR_FRAME_PX 同值(WS-FND-226 也按这两个数量) */
  const barW = HOTBAR_SLOTS * hotbarCellPx(390) + (HOTBAR_SLOTS - 1) * GAP + FRAME;
  eq(barW, 362, '前提:390 宽热键栏 362px(WS-FND-226 实测)');
  const worst = Array.from(held).length * 12;
  ok(worst <= barW, `「手持:」最坏估宽 ${worst}px 超过热键栏 ${barW}px ⇒ 会折行把栏撑高`);
  eq(r.titles()[0], `${longName}·${ODD_A}`, 'title 不占版面(悬停提示),只记写法');
  const typical = rig(portOf(NAMES_AB));
  typical.update(bagOf([ODD_A, ODD_B]), ODD_A);
  ok(Array.from(typical.held()).length * 12 < barW / 2, '常见情形(4 字名 + 4 位后缀)只占栏宽不到一半');
});

test('FND278-18 手持物在溢出区 / 不在背包里:只有它改名(可见 8 格的名字一个没变)也要重建「手持:」(重建签名不能只看可见格的名字)', () => {
  /* 改前的签名把手持物的名字单独拼进去,手持物无论在不在可见格里改名都会重建;改后签名取整张显示名表,不能把手持物切掉。 */
  const names = new Map<number, string>([[ODD_A, SAME], [ODD_B, OTHER]]);
  const r = rig((id) => names.get(id));
  const bag = bagOf([...PLAIN.slice(0, 7), ODD_A, ODD_B]); /* A 在第 8 格(可见),B 是第 9 种(溢出区);手持 B */
  r.update(bag, ODD_B);
  eq(r.held(), `手持:${OTHER}`, '前提:手持溢出区的 B,名字「星尘罐」');
  eq(r.titles()[7], SAME, '前提:可见的 A 没有同名搭档 ⇒ 原名');
  names.set(ODD_B, '银河糖');
  r.update(bag, ODD_B);
  eq(r.titles()[7], SAME, '可见格的名字确实一个没变(这条判据只量手持物)');
  eq(r.held(), '手持:银河糖', '★ 手持物在溢出区、只有它改名 ⇒ 「手持:」也要换成新名字');

  /* 手持物根本不在背包里(快照错位):背包已满 8 格,它排在显示名表的最后一项 */
  const names2 = new Map<number, string>([[ODD_B, OTHER]]);
  const r2 = rig((id) => names2.get(id));
  const bag2 = bagOf(PLAIN.slice(0, 8));
  r2.update(bag2, ODD_B);
  eq(r2.held(), `手持:${OTHER}`, '前提:手持不在背包里的 B');
  names2.set(ODD_B, '银河糖');
  r2.update(bag2, ODD_B);
  eq(r2.held(), '手持:银河糖', '★ 手持物不在背包里、只有它改名 ⇒ 「手持:」也要换成新名字');
});

test('谈话卡拒绝只显示本地提示，不落入普通点击，重复点按可再次显示', () => {
  let fallbacks = 0, calls = 0;
  let reason: 'talk-sync' | 'talk-changed' = 'talk-sync';
  const { hud, byId } = rig(undefined, [], {
    onGuardedPrompt: (_offer, talk) => { ok(talk != null, '传入实际画出的居民'); calls++; return reason; },
    onPrompt: () => { fallbacks++; },
  });
  const prompt = byId('gh_prompt'), toast = byId('gh_toast');
  Object.defineProperty(prompt, 'isConnected', { value: true });
  const text = '与木匠说话';
  const draw = (t: number, note = '') => hud.update({
    me: null, target: null, prompt: text, talkPrompt: { text, npcId: 'npc_carpenter', welcome: null },
    toast: note, bag: [], bagCapacity: 20, heldItemId: 0, online: true, offlineText: '',
  }, t);
  draw(0);
  prompt.tap();
  draw(1);
  ok(toast.textContent.includes('同步'), '居民尚未同步');
  draw(1 + TOAST_MS);
  eq(toast.style.display, 'none', '到时收起');
  prompt.tap();
  draw(2 + TOAST_MS);
  eq(toast.style.display, 'block', '重复相同原因也能重现');
  reason = 'talk-changed';
  prompt.tap();
  draw(3 + TOAST_MS);
  ok(toast.textContent.includes('靠近'), '目标改变提示重新靠近');
  draw(3 + 2 * TOAST_MS);
  eq(toast.style.display, 'none', '先让前一次提示消失');
  prompt.textContent = '已变';
  prompt.tap();
  draw(4 + 2 * TOAST_MS);
  eq(toast.style.display, 'block', '实画文字已变，重新显示提示');
  ok(toast.textContent.includes('靠近'), '实画变化也提醒重新靠近');
  eq(calls, 3, '实画文字不同不调守卫');
  prompt.tap();
  draw(5 + 2 * TOAST_MS, '个人回执');
  eq(toast.textContent, '个人回执', '同帧新回执优先');
  draw(6 + 2 * TOAST_MS, '个人回执');
  eq(toast.textContent, '个人回执', '旧提示不补弹');
  eq(fallbacks, 0, '全程没有普通点击');
});

test('FND278-19 同字新提示重新计时，单纯重画不能续时', () => {
  const { hud, byId } = rig(undefined, []);
  const toast = byId('gh_toast');
  const draw = (t: number, toastRevision: number, line = '命中') => hud.update({
    me: null, target: null, prompt: '', toast: line, toastRevision,
    bag: [], bagCapacity: 20, heldItemId: 0, online: true, offlineText: '',
  }, t);
  eq(TOAST_MS, 3500);
  draw(0, 1);
  draw(1000, 2);
  draw(TOAST_MS, 2);
  eq(toast.style.display, 'block', '同字新提示从第二次收到时算');
  draw(1000 + TOAST_MS, 2);
  eq(toast.style.display, 'none');
  draw(1001 + TOAST_MS, 3);
  eq(toast.style.display, 'block', '过期后同字仍重现');
  eq(toast.textContent, '命中');
  draw(1002 + TOAST_MS, 3, '');
  eq(toast.style.display, 'none');
});

report('WS-FND-278');

/**
 * WS-FND-260 · 奇物名字的两个缺口(V2「AI 万物炼金」支柱,WS-FND-249 / 253 留下的尾巴)。
 *
 * 缺口 1 · 同名奇物在面板里是两行同名:
 *   两个不同配方可能产出同名奇物(LLM 起名会撞;离线降级取名器是确定性的、也会撞),
 *   它们的 id 不同(`forgedItemIdOf(配方哈希)`),可面板按 id 列行、行上只写名字 ⇒ 玩家分不出哪行是哪个,
 *   点错一行就把另一件奇物投进炉子。真浏览器取证已看到(桩 LLM 给 A / B / C 取了同一个名字)。
 *
 * 本文件守的是「玩家屏幕上多了什么」:
 *   1 纯函数 `disambiguateNames`:同名的奇物各自带一个由 **id 本身**决定的后缀(同一个 id 永远同一个后缀,
 *     与行序、背包里还有谁无关);不同名不加;内容表物品永远不加;后缀撞了才加长;入参不被改
 *   2 面板渲染:同名奇物两行文字不同、重建面板后同一个 id 仍是同一后缀、点哪行投的就是哪个 id、不同名不加后缀
 *
 * 缺口 2 · 刷新页面后奇物名字表清空(背包下行 `{t:'inventory'}` 只有 id → 件数,名字只在炼金回执里):
 *   3 纯函数 `oddityNamesKey`:存储键只由「服务端地址(去掉查询串与片段)+ userId」决定,缺一个就不存
 *   4 面板:回执记名 → 重建面板(相当于刷新)→ 名字仍在;换号 / 换服不串;存储读抛 / 写抛 / 写满 / 脏数据 ⇒ 不崩、退回空表;
 *     没变不写、被拒 / 内容表物品不写、同 id 换名以新名为准、至多 500 条挤最旧;`learnNames` 落点(服务端补发名字表)
 *   5 两份常量对拍:客户端 `ODDITY_ID_MIN` = 服务端 `FORGED_ITEM_ID_BASE`;服务端起名上限 ≤ 客户端容忍上限
 *
 * ⚠️ 期望值不从被测实现取:后缀格式、id、期望文案都是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-260-oddity-names.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import * as Panel from '../client/src/ui/alchemy_panel.ts';
import { ODDITY_ID_MIN, ODDITY_NAME_MAX_LEN, createAlchemyPanel } from '../client/src/ui/alchemy_panel.ts';
import { FORGED_ITEM_ID_BASE } from '../server/src/alchemy/forge_jobs.ts';
import { MAX_ITEM_NAME_LEN } from '../server/src/alchemy/prompt.ts';

/* ── 夹具:奇物 id 形如 151212035(实测);尾 4 位是后缀的来源 ── */
const ODD_A = 151212035; // 尾 4 位 2035
const ODD_B = 187407881; // 尾 4 位 7881
const ODD_C = 199999999; // 与 A / B 不同名
const ODD_D = 187402035; // 尾 4 位与 A 相同(2035),但第 5 位不同:逼后缀加长
const ODD_E = 170003333; // 尾 4 位 3333
const SAME = '月光糖浆';

type Entry = { readonly id: number; readonly name: string };
type DisambiguateFn = (entries: readonly Entry[]) => string[];

/** 命名空间取用:函数还不存在时红因是这里的断言(功能缺失),而不是「加载崩」。 */
const labels = (entries: readonly Entry[]): string[] => {
  const fn = (Panel as unknown as { disambiguateNames?: DisambiguateFn }).disambiguateNames;
  ok(typeof fn === 'function', '功能缺失:alchemy_panel.ts 没有导出 disambiguateNames(同名奇物没有区分后缀的纯函数)');
  return fn!(entries);
};

test('FND260-0 前提:夹具的 id 都在奇物段内,且尾 4 位与本文件注释写的一致(尺子不瞎)', () => {
  for (const id of [ODD_A, ODD_B, ODD_C, ODD_D, ODD_E]) ok(id >= ODDITY_ID_MIN, `${id} 应 ≥ ODDITY_ID_MIN(${ODDITY_ID_MIN})`);
  eq(String(ODD_A).slice(-4), '2035', 'A 尾 4 位');
  eq(String(ODD_B).slice(-4), '7881', 'B 尾 4 位');
  eq(String(ODD_D).slice(-4), '2035', 'D 与 A 尾 4 位相同(用来逼后缀加长)');
  eq(String(ODD_E).slice(-4), '3333', 'E 尾 4 位');
  eq(ODDITY_ID_MIN, FORGED_ITEM_ID_BASE, '★ 客户端奇物下界与服务端 forge_jobs.ts 的 FORGED_ITEM_ID_BASE 是两份常量,必须相等(差了就有奇物被当内容表物品)');
  eq(ODDITY_ID_MIN, 10_000_000, '下界字面量:本文件的边界判据都按它写');
  ok(MAX_ITEM_NAME_LEN <= ODDITY_NAME_MAX_LEN, `★ 服务端起名上限(${MAX_ITEM_NAME_LEN})不得超过客户端容忍上限(${ODDITY_NAME_MAX_LEN}),否则合法的名字会被当脏数据丢掉`);
});

test('FND260-1 纯函数:同名奇物各带一个由 id 决定的后缀;不同名不加;内容表物品永远不加', () => {
  eq(
    labels([{ id: ODD_A, name: SAME }, { id: ODD_B, name: SAME }]),
    ['月光糖浆·2035', '月光糖浆·7881'],
    '★ 两件同名奇物 ⇒ 名字 + 「·」+ id 尾 4 位,两行必须不同',
  );
  eq(
    labels([{ id: ODD_A, name: SAME }, { id: ODD_C, name: '星尘罐' }]),
    ['月光糖浆', '星尘罐'],
    '不同名 ⇒ 一个后缀都不加',
  );
  eq(
    labels([{ id: 101, name: '木板' }, { id: ODD_A, name: '木板' }]),
    ['木板', '木板·2035'],
    '奇物与内容表物品同名 ⇒ 内容表的保持原名、奇物带后缀(内容表名字全表唯一,实测 329 件 0 个重名组)',
  );
  eq(
    labels([{ id: ODD_A, name: SAME }, { id: ODD_B, name: SAME }, { id: ODD_E, name: SAME }]),
    ['月光糖浆·2035', '月光糖浆·7881', '月光糖浆·3333'],
    '三件同名 ⇒ 三个后缀互不相同',
  );
  eq(labels([]), [], '空入参 ⇒ 空');
  eq(labels([{ id: ODD_A, name: SAME }]), ['月光糖浆'], '只有一件 ⇒ 不加后缀');
});

test('FND260-2 纯函数:后缀只由 id 决定 —— 行序打乱、混进别的物品,同一个 id 仍是同一后缀', () => {
  const pair = labels([{ id: ODD_A, name: SAME }, { id: ODD_B, name: SAME }]);
  const swapped = labels([{ id: ODD_B, name: SAME }, { id: ODD_A, name: SAME }]);
  eq(swapped, [pair[1], pair[0]], '★ 两行调换顺序 ⇒ 每个 id 的标签跟着 id 走,不跟着行号走');
  const mixed = labels([
    { id: 101, name: '木板' }, { id: ODD_B, name: SAME }, { id: ODD_C, name: '星尘罐' }, { id: ODD_A, name: SAME },
  ]);
  eq(mixed, ['木板', '月光糖浆·7881', '星尘罐', '月光糖浆·2035'], '混进别的物品 ⇒ A / B 仍是 2035 / 7881');
});

test('FND260-3 纯函数:尾 4 位撞了 ⇒ 这一组一起加长到能分开为止(不许两行仍然同名)', () => {
  eq(
    labels([{ id: ODD_A, name: SAME }, { id: ODD_D, name: SAME }]),
    ['月光糖浆·12035', '月光糖浆·02035'],
    '★ 尾 4 位同为 2035 ⇒ 加长到 5 位(保留前导 0);两行不同',
  );
  eq(
    labels([{ id: ODD_A, name: SAME }, { id: ODD_D, name: SAME }, { id: ODD_C, name: '星尘罐' }]),
    ['月光糖浆·12035', '月光糖浆·02035', '星尘罐'],
    '撞的只是同名那一组;别的名字不受牵连',
  );
});

test('FND260-14 纯函数边界:同一个 id 重复出现不算两件;奇物段下界(恰好 10_000_000)算奇物、9_999_999 不算', () => {
  eq(labels([{ id: ODD_A, name: SAME }, { id: ODD_A, name: SAME }]), [SAME, SAME], '★ 同一个 id 出现两次(同一件)⇒ 不加后缀(按 id 去重,不按行数)');
  eq(
    labels([{ id: 10_000_000, name: SAME }, { id: 10_000_001, name: SAME }]),
    ['月光糖浆·0000', '月光糖浆·0001'],
    '★ 恰好 10_000_000(配方哈希余 0 的那件)也是奇物,带后缀(保留前导 0)',
  );
  eq(
    labels([{ id: 9_999_999, name: SAME }, { id: ODD_A, name: SAME }]),
    [SAME, '月光糖浆·2035'],
    '★ 比下界小 1 的不是奇物 ⇒ 原名;奇物让步加后缀',
  );
});

test('FND260-4 纯函数:入参(冻结)不被改、返回与入参等长等序', () => {
  const entries: readonly Entry[] = Object.freeze([
    Object.freeze({ id: ODD_A, name: SAME }), Object.freeze({ id: 101, name: '木板' }), Object.freeze({ id: ODD_B, name: SAME }),
  ]);
  const out = labels(entries);
  eq(out.length, entries.length, '等长');
  eq(out, ['月光糖浆·2035', '木板', '月光糖浆·7881'], '等序');
});

/* ═════════════ 面板渲染:最小假 DOM 驱动真实壳代码(与 WS-FND-249 同一手法)═════════════ */

interface FakeEv { stopPropagation(): void; preventDefault(): void }

class FakeStyle {
  private readonly m = new Map<string, string>();
  get cssText(): string { return [...this.m].map(([k, v]) => `${k}:${v}`).join(';'); }
  set cssText(v: string) {
    this.m.clear();
    for (const d of v.split(';')) {
      const i = d.indexOf(':');
      if (i > 0) this.m.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
  get display(): string { return this.m.get('display') ?? ''; }
  set display(v: string) { this.m.set('display', v); }
  get opacity(): string { return this.m.get('opacity') ?? ''; }
  set opacity(v: string) { this.m.set('opacity', v); }
}

class FakeEl {
  readonly style = new FakeStyle();
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private own = '';
  private readonly handlers = new Map<string, ((ev: FakeEv) => void)[]>();
  set textContent(v: string) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.own = v;
  }
  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join(''); }
  get ownText(): string { return this.own; }
  append(...cs: FakeEl[]): void { for (const c of cs) { c.parent = this; this.children.push(c); } }
  replaceChildren(...cs: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...cs);
  }
  remove(): void {
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  addEventListener(type: string, fn: (ev: FakeEv) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  /** 派发事件:先在自己身上跑,没人 stopPropagation 就冒泡到祖先。 */
  fire(type: string): void {
    const path: FakeEl[] = [];
    for (let e: FakeEl | null = this; e !== null; e = e.parent) path.push(e);
    let stopped = false;
    const ev: FakeEv = { stopPropagation: () => { stopped = true; }, preventDefault: () => {} };
    for (const e of path) {
      for (const h of e.handlers.get(type) ?? []) h(ev);
      if (stopped) break;
    }
  }
  tap(): void { this.fire('pointerdown'); }
  click(): void { this.fire('click'); }
}

const walk = (n: FakeEl): FakeEl[] => [n, ...n.children.flatMap(walk)];

const ACTION = 'USE_ALCHEMY_FURNACE';
type Receipt = { ok: boolean; action: string; effect?: Record<string, unknown> | null };
type Bag = { id: number; count: number }[];

/** 已知配方的同步出货回执(§2):奇物的名字就是从这种回执里学到的。 */
const knownDone = (itemId: number, itemName: string): Receipt => ({
  ok: true, action: ACTION, effect: { phase: 'done', route: 'known', itemId, itemName, count: 1, craftCount: 2, note: null },
});
/** 取回回执(§2):`results[]` 里带名字。 */
const collected = (itemId: number, itemName: string): Receipt => ({
  ok: true, action: ACTION,
  effect: { phase: 'done', results: [{ jobId: 'j1', ok: true, route: 'discovered', itemId, itemName, firstDiscovery: true, message: '炼成了' }] },
});

const BUILTIN = new Map<number, string>([[101, '木板'], [102, '铁锭']]);

interface PanelRig {
  readonly panel: ReturnType<typeof createAlchemyPanel>;
  readonly brewCalls: number[][];
  rows(): FakeEl[];
  nameAt(i: number): string;
  subAt(i: number): string;
  button(text: string): FakeEl;
}

/** 存储端口(`window.localStorage` 的最小子集);面板对它只读写自己那一把键。 */
interface StoreLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
/** 内存存储:记下写了几次,判据据此看「没变就不写」。 */
class MemStore {
  readonly m = new Map<string, string>();
  sets = 0;
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  setItem(k: string, v: string): void { this.sets += 1; this.m.set(k, v); }
}
interface PanelStore { readonly storage: StoreLike | null; readonly serverUrl: string | null; readonly userId: string }
/** 与 main.ts 的真实形态一致:地址是带 `?userId=` 的那一份,键里查询串不该出现。 */
const SERVER = 'ws://h:8791/ws?userId=u1';
const USER = 'u1';
const KEY = 'alchemy-oddity-names:v1:ws://h:8791/ws|u1';
const storeOf = (storage: StoreLike | null, userId = USER): PanelStore => ({ storage, serverUrl: SERVER, userId });

/** 建面板 → 喂回执 → 点开 → 交给 fn;无论成败都还原全局。定时器换成空桩(不让真定时器拖住进程)。 */
function withPanel(bag: Bag, receipts: readonly Receipt[], fn: (r: PanelRig) => void, store?: PanelStore): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { document: g.document, setTimeout: g.setTimeout, clearTimeout: g.clearTimeout };
  g.document = { createElement: () => new FakeEl() };
  g.setTimeout = () => 0;
  g.clearTimeout = () => {};
  try {
    const brewCalls: number[][] = [];
    const root = new FakeEl();
    const panel = createAlchemyPanel({
      bag: () => bag,
      nameOf: (id) => BUILTIN.get(id),
      brew: (ids) => { brewCalls.push([...ids]); return true; },
      collect: () => true,
      say: () => {},
      ...(store === undefined ? {} : { oddityStore: store }),
    });
    panel.mount(root as unknown as HTMLElement);
    for (const r of receipts) panel.onResult(r);
    walk(root).find((e) => e.ownText === '炼' || e.ownText === '炼中')!.tap();
    const list = (): FakeEl => root.children[0]!.children[1]!.children[1]!;
    fn({
      panel,
      brewCalls,
      rows: () => list().children,
      nameAt: (i) => list().children[i]!.children[0]!.children[0]!.textContent,
      subAt: (i) => list().children[i]!.children[0]!.children[1]!.textContent,
      button: (text) => walk(root).find((e) => e.ownText === text)!,
    });
    panel.dispose();
  } finally {
    g.document = saved.document;
    g.setTimeout = saved.setTimeout;
    g.clearTimeout = saved.clearTimeout;
  }
}

/** 同名两件奇物(A / B)+ 一件不同名的奇物(C)+ 内容表木板,名字全部来自回执(真实路径)。 */
const LEARN: readonly Receipt[] = [knownDone(ODD_A, SAME), collected(ODD_B, SAME), knownDone(ODD_C, '星尘罐')];
const BAG: Bag = [{ id: 101, count: 3 }, { id: ODD_A, count: 1 }, { id: ODD_B, count: 2 }, { id: ODD_C, count: 1 }];

const rowNames = (r: PanelRig): string[] => r.rows().map((_, i) => r.nameAt(i));
/** 名字里不许漏出内部占位(与 WS-FND-249 的 `clean` 同口径)。 */
const clean = (line: string): boolean => !/undefined|null|NaN|\[object/.test(line);

test('FND260-5 面板:同名两件奇物渲染成两行 ⇒ 两行文字不同;不同名的行不加后缀', () => {
  withPanel(BAG, LEARN, (r) => {
    eq(r.rows().length, 4, '背包 4 种 ⇒ 4 行');
    const names = rowNames(r);
    eq(names, ['木板', '月光糖浆·2035', '月光糖浆·7881', '星尘罐'], '★ 两件「月光糖浆」各带自己的后缀;木板 / 星尘罐原样');
    eq(new Set(names).size, names.length, '★ 没有任何两行同名(玩家分得出)');
    eq(r.subAt(2), '持有 2', '后缀只动名字,不动副标题(持有数)');
  });
});

test('FND260-6 面板:重建面板(相当于刷新 / 重排)⇒ 同一个 id 仍是同一后缀', () => {
  let first: string[] = [];
  withPanel(BAG, LEARN, (r) => { first = rowNames(r); });
  withPanel(BAG, LEARN, (r) => { eq(rowNames(r), first, '同一份背包重建面板 ⇒ 逐行相同'); });
  const reversed: Bag = [...BAG].reverse();
  withPanel(reversed, LEARN, (r) => {
    eq(rowNames(r), [...first].reverse(), '★ 背包顺序反过来 ⇒ 每个 id 的标签跟着 id 走(不是跟着行号走)');
  });
  const lessB: Bag = BAG.filter((b) => b.id !== ODD_B);
  withPanel(lessB, LEARN, (r) => {
    eq(rowNames(r), ['木板', '月光糖浆', '星尘罐'], '另一件同名奇物用完了 ⇒ 这一行恢复原名(同名才加后缀,不同名不加)');
  });
});

test('FND260-7 面板:点哪一行投的就是哪个 id(后缀对应的是真 id,不是行号)', () => {
  withPanel(BAG, LEARN, (r) => {
    const at = rowNames(r).indexOf('月光糖浆·7881');
    ok(at >= 0, '前提:找得到「月光糖浆·7881」那一行');
    r.rows()[at]!.click();
    r.rows()[at]!.click();
    r.button('投炉').tap();
    eq(r.brewCalls, [[ODD_B, ODD_B]], '★ 点「·7881」两次 ⇒ 投的是 B(187407881)两件,不是 A');
  });
  withPanel(BAG, LEARN, (r) => {
    const at = rowNames(r).indexOf('月光糖浆·2035');
    r.rows()[at]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.brewCalls, [[ODD_A, 101]], '点「·2035」再点木板 ⇒ 投的是 A + 木板');
  });
});

/* ═════════════ 缺口 2:刷新后名字不丢(localStorage 按「服务端地址 + userId」存 id → 名字)═════════════
 * 依据(只读取证):背包下行 `{t:'inventory', items, capacity}` 只有 id → 件数,没有名字;名字只在炼金回执里;
 * 而 `DROP_ITEM` / `PICKUP_ITEM` 只验背包账面、不验内容表 ⇒ 奇物能流到别人的背包,别人的客户端永远收不到那条回执。
 * 所以只靠回执 + 本地存储补不全(别人丢给你的奇物仍无名),正解是服务端在背包下行里补发名字(本车道只给补丁文本);
 * 这里守的是客户端自洽的兜底:自己炼出来的奇物,刷新后名字还在。 */

const FALLBACK_ROWS = ['木板', '未命名奇物·2035', '未命名奇物·7881', '未命名奇物·9999'];
const ALL_NAMES = ['木板', '月光糖浆·2035', '月光糖浆·7881', '星尘罐'];

/** 读不了也写不了的存储(手机私密模式 / 被策略禁用)。 */
class ThrowStore {
  getItem(): string | null { throw new Error('SecurityError'); }
  setItem(): void { throw new Error('SecurityError'); }
}
/** 能读但写满了:`setItem` 抛配额错。 */
class FullStore extends MemStore {
  override setItem(): void { this.sets += 1; throw new Error('QuotaExceededError'); }
}

const keyOf = (url: string | null, uid: string): string | null => {
  const fn = (Panel as unknown as { oddityNamesKey?: (u: string | null, id: string) => string | null }).oddityNamesKey;
  ok(typeof fn === 'function', '功能缺失:alchemy_panel.ts 没有导出 oddityNamesKey(存储键的纯函数)');
  return fn!(url, uid);
};

test('FND260-8 纯函数 oddityNamesKey:键只由「服务端地址(去掉查询串)+ userId」决定;缺一个就没有键', () => {
  eq(keyOf(SERVER, USER), KEY, '★ 带 ?userId= 的地址 ⇒ 键里没有查询串');
  eq(keyOf('ws://h:8791/ws', USER), KEY, '地址不带查询串 ⇒ 同一把键');
  eq(keyOf('ws://h:8791/ws?userId=u1&x=1#a', USER), KEY, '多余的查询串与片段也不进键');
  eq(keyOf('ws://h:8791/ws#a', USER), KEY, '★ 只有片段、没有查询串 ⇒ 片段也不进键');
  eq(keyOf('ws://h:8791/ws#a?b', USER), KEY, '★ 片段里带问号 ⇒ 仍从第一个 # 或 ? 截断');
  ok(keyOf('ws://h:8791/ws', 'u2') !== KEY, '换 userId ⇒ 换键(两个号不共用名字表)');
  ok(keyOf('ws://other:8791/ws', USER) !== KEY, '换服务端 ⇒ 换键(奇物 id 是各服自己的)');
  eq(keyOf(null, USER), null, '没有服务端地址(单机)⇒ 没有键');
  eq(keyOf('', USER), null, '空地址 ⇒ 没有键');
  eq(keyOf('?userId=u1', USER), null, '去掉查询串后地址为空 ⇒ 没有键');
  eq(keyOf(SERVER, ''), null, '空 userId ⇒ 没有键');
  ok(!KEY.includes('?'), '前提:键里不含查询串');
});

test('FND260-9 面板:回执记名 → 重建面板(相当于刷新)→ 名字仍在;换号 / 换服 / 没存储 ⇒ 不串、退回「未命名奇物」', () => {
  const mem = new MemStore();
  withPanel(BAG, LEARN, (r) => { eq(rowNames(r), ALL_NAMES, '前提:第一场(有回执)名字都在'); }, storeOf(mem));
  eq(
    JSON.parse(mem.m.get(KEY) ?? 'null'),
    { [String(ODD_A)]: SAME, [String(ODD_B)]: SAME, [String(ODD_C)]: '星尘罐' },
    '★ 回执记下的名字写进了存储(只存奇物,不存内容表物品)',
  );
  eq([...mem.m.keys()], [KEY], '只写了这一把键');

  withPanel(BAG, [], (r) => {
    eq(rowNames(r), ALL_NAMES, '★ 重建面板(刷新)、没有任何回执 ⇒ 名字仍在');
    eq(r.panel.nameOf(ODD_A), SAME, '对外查名函数(热键栏用)也读得到');
    eq(r.panel.nameOf(ODD_C), '星尘罐', '另一件也读得到');
  }, storeOf(mem));

  withPanel(BAG, [], (r) => { eq(rowNames(r), FALLBACK_ROWS, '对照:没有存储 ⇒ 刷新后就是「未命名奇物」(修前现状)'); });
  withPanel(BAG, [], (r) => { eq(rowNames(r), FALLBACK_ROWS, '★ 换 userId ⇒ 读不到别人的名字表'); }, storeOf(mem, 'u2'));
  withPanel(BAG, [], (r) => {
    eq(rowNames(r), FALLBACK_ROWS, '★ 换服务端 ⇒ 读不到别的服的名字表');
  }, { storage: mem, serverUrl: 'ws://other:8791/ws?userId=u1', userId: USER });

  const offline = new MemStore();
  withPanel(BAG, LEARN, (r) => { eq(rowNames(r), ALL_NAMES, '单机(没有服务端地址):本场照样记名'); }, { storage: offline, serverUrl: null, userId: USER });
  eq([offline.sets, offline.m.size], [0, 0], '★ 没有地址 ⇒ 一次都不写(不造「null|u1」这种串键)');
  withPanel(BAG, LEARN, (r) => { eq(rowNames(r), ALL_NAMES, '没有存储对象:本场照样记名、不抛'); }, storeOf(null));
});

test('FND260-10 存储坏了(读抛 / 写抛 / 写满 / 读到 undefined)⇒ 不崩、退回空表,本场照样记得住名字', () => {
  const cases: [string, StoreLike][] = [
    ['读写都抛', new ThrowStore()],
    ['写满', new FullStore()],
    ['getItem 返回 undefined', { getItem: () => undefined as unknown as null, setItem: () => {} }],
  ];
  for (const [label, st] of cases) {
    withPanel(BAG, LEARN, (r) => { eq(rowNames(r), ALL_NAMES, `${label}:本场(有回执)名字照样在`); }, storeOf(st));
    withPanel(BAG, [], (r) => { eq(rowNames(r), FALLBACK_ROWS, `${label}:读不到 ⇒ 空表 ⇒「未命名奇物」(不崩)`); }, storeOf(st));
  }
});

test('FND260-11 读到脏数据 ⇒ 不崩、坏条目丢掉、好条目保留、一行话里不漏占位;再学新名时写回干净的表', () => {
  const namesFor = (raw: string): { a: string | undefined; b: string | undefined; small: string | undefined; big: string | undefined } => {
    const mem = new MemStore();
    mem.m.set(KEY, raw);
    let got = { a: undefined as string | undefined, b: undefined as string | undefined, small: undefined as string | undefined, big: undefined as string | undefined };
    withPanel(BAG, [], (r) => {
      got = { a: r.panel.nameOf(ODD_A), b: r.panel.nameOf(ODD_B), small: r.panel.nameOf(777), big: r.panel.nameOf(1_000_000_000) };
      for (const n of rowNames(r)) ok(clean(n), `脏数据下行名里不许漏占位,实得「${n}」(原文 ${raw.slice(0, 40)})`);
    }, storeOf(mem));
    return got;
  };
  const NONE = '未命名奇物';
  for (const raw of ['not json{', '', '[]', 'null', '123', '"str"', 'true', '{"__proto__":{"a":1}}', '{"abc":"x"}', '{"-151212035":"x"}', '{"151212035.5":"x"}']) {
    const g = namesFor(raw);
    eq([g.a, g.b], [NONE, NONE], `「${raw}」⇒ 当空表`);
  }
  eq(namesFor('{"151212035":123}').a, NONE, '名字不是字符串 ⇒ 丢');
  eq(namesFor('{"151212035":""}').a, NONE, '空名 ⇒ 丢');
  eq(namesFor('{"151212035":"   "}').a, NONE, '全空白名 ⇒ 丢');
  eq(namesFor(`{"151212035":"${'长'.repeat(1000)}"}`).a, NONE, '★ 超长名(远超服务端 16 字上限)⇒ 丢,不把垃圾画上屏');
  eq(namesFor('{"1e9":"x"}').big, NONE, '★ 键必须是纯十进制整数("1e9" 不认)');
  eq(namesFor('{"101":"改名木板","777":"小id"}').small, undefined, '★ 存储里的小 id 一律不读(内容表优先,存储不许改内容表物品的名字)');
  const mixed = namesFor('{"151212035":"月光糖浆","bad":"x","187407881":7}');
  eq([mixed.a, mixed.b], [SAME, NONE], '好坏混杂 ⇒ 好的留、坏的丢');
  eq(namesFor('{"151212035":"  月光糖浆  "}').a, SAME, '名字去首尾空白');

  const oneName = (raw: string, id: number): string | undefined => {
    const mem = new MemStore();
    mem.m.set(KEY, raw);
    let got: string | undefined;
    withPanel(BAG, [], (r) => { got = r.panel.nameOf(id); }, storeOf(mem));
    return got;
  };
  eq(oneName('{"10000000":"下界奇物"}', 10_000_000), '下界奇物', '★ 恰好 10_000_000(哈希余 0 的那件)读得进');
  eq(oneName('{"9999999":"差一个"}', 9_999_999), undefined, '★ 9_999_999 不读(既不是奇物、也不许存储给它起名)');
  const n32 = '甲'.repeat(32);
  eq(oneName(`{"151212035":"${n32}"}`, ODD_A), n32, '★ 恰好 32 字读得进(上限含)');
  eq(oneName(`{"151212035":"${'甲'.repeat(33)}"}`, ODD_A), NONE, '★ 33 字丢');
  eq(oneName(`{"151212035":"  ${n32}  "}`, ODD_A), n32, '长度按去掉首尾空白之后算');

  const dirty = new MemStore();
  dirty.m.set(KEY, '{"151212035":123,"x":"y","999":"小id"}');
  withPanel(BAG, [knownDone(ODD_B, SAME)], () => {}, storeOf(dirty));
  eq(JSON.parse(dirty.m.get(KEY) ?? 'null'), { [String(ODD_B)]: SAME }, '★ 脏表之后学到新名 ⇒ 写回的是干净的表(坏条目不被带回去)');
  const part = new MemStore();
  part.m.set(KEY, '{"151212035":"月光糖浆","bad":1}');
  withPanel(BAG, [knownDone(ODD_C, '星尘罐')], () => {}, storeOf(part));
  eq(JSON.parse(part.m.get(KEY) ?? 'null'), { [String(ODD_A)]: SAME, [String(ODD_C)]: '星尘罐' }, '好条目保留 + 新名并入');
});

test('FND260-12 不乱写:没变不写、被拒 / 没名字 / 内容表物品不写;同 id 换名以新名为准;上限 500 挤掉最旧', () => {
  const m1 = new MemStore();
  withPanel(BAG, [LEARN[0]!, LEARN[0]!, LEARN[0]!], () => {}, storeOf(m1));
  eq(m1.sets, 1, '★ 同一条回执喂三次 ⇒ 只写一次(第二次起没变)');

  const m2 = new MemStore();
  const rejected: Receipt = { ok: false, action: ACTION, effect: null };
  const brewing: Receipt = { ok: true, action: ACTION, effect: { phase: 'brewing', route: 'discovering', jobId: 'j', itemName: null } };
  withPanel(BAG, [rejected, knownDone(101, '木板'), brewing, knownDone(ODD_A, '  ')], () => {}, storeOf(m2));
  eq([m2.sets, m2.m.size], [0, 0], '★ 被拒 / 内容表物品 / 炼制中 / 空名 ⇒ 一次都不写');

  const m3 = new MemStore();
  withPanel(BAG, [knownDone(ODD_A, '旧名'), knownDone(ODD_A, '新名')], (r) => {
    eq(r.panel.nameOf(ODD_A), '新名', '同 id 换名 ⇒ 以后到的为准');
  }, storeOf(m3));
  eq(JSON.parse(m3.m.get(KEY) ?? 'null'), { [String(ODD_A)]: '新名' }, '存储里也是新名');
  eq(m3.sets, 2, '换名算一次变化 ⇒ 共写两次');

  const m5 = new MemStore();
  withPanel(BAG, [knownDone(101, '木板'), knownDone(ODD_A, SAME)], () => {}, storeOf(m5));
  eq(JSON.parse(m5.m.get(KEY) ?? 'null'), { [String(ODD_A)]: SAME }, '★ 同批回执里有内容表物品 ⇒ 存储里只有奇物(内容表物品的名字不进存储)');

  const m6 = new MemStore();
  const idAt = (i: number): number => ODDITY_ID_MIN + 7000 + i;
  const seq: Receipt[] = [];
  for (let i = 0; i < 500; i += 1) seq.push(knownDone(idAt(i), `名${i}`));
  seq.push(knownDone(idAt(0), '改名'));
  seq.push(knownDone(idAt(500), '名500'));
  withPanel([], seq, () => {}, storeOf(m6));
  const s6 = JSON.parse(m6.m.get(KEY) ?? '{}') as Record<string, string>;
  eq(Object.keys(s6).length, 500, '学满 500 件后换名一次、再学新的一件 ⇒ 仍是 500 条');
  eq(s6[String(idAt(0))], '改名', '★ 换过名的那件挪到「最新」⇒ 没被挤掉,且是新名');
  eq(s6[String(idAt(1))], undefined, '★ 被挤掉的是没动过的最早一件(第 2 个学到的)');

  const m4 = new MemStore();
  const many: Receipt[] = [];
  /* id 从大到小学:最早学到的 id 最大。若实现误成「挤 id 最小的」,下面两条断言会反过来 ⇒ 变红。 */
  for (let i = 0; i < 510; i += 1) many.push(knownDone(ODDITY_ID_MIN + 5000 - i, `名${i}`));
  withPanel([], many, () => {}, storeOf(m4));
  const stored = JSON.parse(m4.m.get(KEY) ?? '{}') as Record<string, string>;
  eq(Object.keys(stored).length, 500, '★ 存储里至多 500 条');
  eq(stored[String(ODDITY_ID_MIN + 5000 - 509)], '名509', '最新学到的在(它的 id 是最小的)');
  eq(stored[String(ODDITY_ID_MIN + 5000)], undefined, '★ 最早学到的被挤掉(它的 id 是最大的)');
  eq(stored[String(ODDITY_ID_MIN + 5000 - 9)], undefined, '前 10 个最早学到的都被挤掉');
  eq(stored[String(ODDITY_ID_MIN + 5000 - 10)], '名10', '第 11 个起都在');
});

test('FND260-13 面板 learnNames:服务端补发的名字表一次学一批;已展开 ⇒ 立刻重画;只认合格条目;垃圾入参不崩', () => {
  const mem = new MemStore();
  withPanel(BAG, [], (r) => {
    const ln = (r.panel as unknown as { learnNames?: (t: unknown) => void }).learnNames;
    ok(typeof ln === 'function', '功能缺失:面板没有 learnNames(服务端补发名字表的落点)');
    eq(rowNames(r), FALLBACK_ROWS, '前提:学之前都是「未命名奇物」');
    ln!.call(r.panel, { [String(ODD_A)]: SAME, [String(ODD_B)]: '星尘罐', bad: 'x', 777: 5, [String(ODD_C)]: '' });
    eq(rowNames(r), ['木板', '月光糖浆', '星尘罐', '未命名奇物'], '★ 学完立刻重画(面板开着);坏条目 / 空名不学');
    for (const junk of [null, undefined, 5, 'x', [], [1, 2], true]) ln!.call(r.panel, junk);
    eq(rowNames(r), ['木板', '月光糖浆', '星尘罐', '未命名奇物'], '垃圾入参 ⇒ 不崩、不改');
  }, storeOf(mem));
  eq(JSON.parse(mem.m.get(KEY) ?? 'null'), { [String(ODD_A)]: SAME, [String(ODD_B)]: '星尘罐' }, '学到的名字也进了存储(刷新后还在)');
  withPanel(BAG, [], (r) => { eq(rowNames(r), ['木板', '月光糖浆', '星尘罐', '未命名奇物'], '重建面板 ⇒ 服务端补发过的名字仍在'); }, storeOf(mem));
});

report('WS-FND-260');

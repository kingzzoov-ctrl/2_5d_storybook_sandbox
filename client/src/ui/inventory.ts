/**
 * WS-09 / 背包分类视图 —— 纯数据层(不 import three)。
 *
 * 按 `ItemCategory`(12 类)分页展示,支持搜索、排序、格子↔物品 ID 双射。
 *
 * ## 容量与布局(WS-FND-02:容量**不再**等于内容数量)
 *
 * 曾经的写法是 `INVENTORY_SLOTS = TOTAL_ITEM_COUNT`,把「背包能装多少」和
 * 「内容表有多少」绑成一个数。后果是加一件物品会同时踩三个坑:
 *   1. `SLOTS = 330` 时 `330 / 16 = 20.625` 行 —— **半行**,网格最后一行残缺;
 *   2. 行数不再是整数,依赖行数的布局取整全部错位;
 *   3. `SLOTS_PER_PAGE` 曾等于 320,320 件时正好 1 页 ⇒ **分页代码路径从未被执行**;
 *      加到 330 件时页数突然变 2,潜伏的分页 bug 才第一次暴露。
 *
 * 现在容量**由布局反推**:`行数 = ceil(内容数 / 每行格数) + 固定余量`,
 * `容量 = 行数 × 每行格数` ⇒ 恒为每行格数的整数倍,半行在数学上不可能出现。
 * 余量行还让小批量扩容(±16 件以内)完全不改变行数与既有槽位。
 *
 * 分页同样**主动降级**:`SLOTS_PER_PAGE` 明显小于容量,日常测试就会走到分页路径,
 * 而不是等到某次扩容才首次执行。
 *
 * 三条硬规则:
 *  1. **容量断言**:`INVENTORY_SLOTS % SLOTS_PER_ROW === 0` 且 `>= TOTAL_ITEM_COUNT`;
 *  2. **ID 双射**:`slotOf(itemId)` 与 `itemAt(slot)` 互为逆,不依赖 Map 顺序;
 *  3. **分类计数闭合**:Σ 各分类 itemCount === TOTAL_ITEM_COUNT(否则说明有物品 category 不在 12 类里)。
 */

import {
  ITEM_LIST,
  ITEM_TABLES,
  TOTAL_ITEM_COUNT,
  itemName,
  itemTags,
  itemValue,
} from '../../../shared/constants/items.ts';
import { ItemCategory, type ItemDef } from '../../../shared/types/entities.ts';

/** 每行 16 格(与 16×16 Chunk 呼应,UI 网格整齐) */
export const SLOTS_PER_ROW = 16;

/** 容量余量行数:内容扩到 +16 件以内时行数不变,既有槽位保持稳定 */
export const INVENTORY_SPARE_ROWS = 1;

/** 每页行数(10 行 = 160 格,刻意小于总容量,让分页路径日常被走到) */
export const SLOTS_PER_PAGE_ROWS = 10;

/** 一页显示的格子数 = 160。**严格小于** `INVENTORY_SLOTS`,分页非退化。 */
export const SLOTS_PER_PAGE = SLOTS_PER_ROW * SLOTS_PER_PAGE_ROWS;

/** 布局推导结果(纯数据,便于测试喂任意 count) */
export interface SlotLayout {
  /** 内容所需的行数(向上取整) */
  contentRows: number;
  /** 含余量的总行数 */
  rows: number;
  /** 总格数 = `rows × slotsPerRow`,恒为 `slotsPerRow` 的整数倍 */
  slots: number;
  /** 每页行数 */
  pageRows: number;
  /** 每页格数 */
  pageSlots: number;
  /** 总页数(至少 1) */
  pageCount: number;
  /** `slots` 是否为每行格数的整数倍(无半行) */
  rowAligned: boolean;
  /** 容量是否装得下全部内容 */
  fits: boolean;
}

/**
 * 由「内容数量」推导「可容纳的布局」—— **纯函数**,不读任何模块常量。
 *
 * 这是整个解耦的核心:容量是**输出**,内容数量只是**输入**。
 * 测试可直接喂 `count = 330 / 336 / 100000` 验证布局规则性,无需改动真实常量。
 *
 * @param count       内容件数(<=0 时按 1 行处理)
 * @param slotsPerRow 每行格数(<=0 时按 1 处理,避免除零)
 * @param spareRows   固定余量行数
 * @param pageRows    每页行数
 */
export function computeSlotLayout(
  count: number,
  slotsPerRow: number,
  spareRows: number,
  pageRows: number = SLOTS_PER_PAGE_ROWS,
): SlotLayout {
  const spr = Math.max(1, Math.trunc(slotsPerRow));
  const spare = Math.max(0, Math.trunc(spareRows));
  const pr = Math.max(1, Math.trunc(pageRows));
  const n = Math.max(0, Math.trunc(count));
  const contentRows = Math.ceil(n / spr);
  const rows = Math.max(1, contentRows + spare);
  const slots = rows * spr;
  const pageSlots = spr * pr;
  const pageCount = Math.max(1, Math.ceil(slots / pageSlots));
  return {
    contentRows,
    rows,
    slots,
    pageRows: pr,
    pageSlots,
    pageCount,
    rowAligned: slots % spr === 0,
    fits: slots >= n,
  };
}

/**
 * 当前内容表对应的布局。
 * `TOTAL_ITEM_COUNT = 320` ⇒ `contentRows = 20`、`rows = 21`、`slots = 336`、`pageCount = 3`。
 */
export const INVENTORY_LAYOUT: SlotLayout = computeSlotLayout(
  TOTAL_ITEM_COUNT,
  SLOTS_PER_ROW,
  INVENTORY_SPARE_ROWS,
);

/** 背包总行数(含余量行)= 21 */
export const INVENTORY_ROWS = INVENTORY_LAYOUT.rows;

/**
 * 背包总格数 = 336。
 *
 * 注意它**不再等于** `TOTAL_ITEM_COUNT`(320):容量由 21 行 × 16 格决定,
 * 内容数量只影响行数下界。336 是 16 的整数倍,永无半行。
 */
export const INVENTORY_SLOTS = INVENTORY_LAYOUT.slots;

/**
 * 背包**容量**能铺满的总页数 = ceil(336 / 160) = 3。
 *
 * 与 `buildView().pageCount` 的区别(两者都合法,含义不同):
 *  - `INVENTORY_PAGE_COUNT` 是**容量页数**,由布局决定,是页数的**上界**;
 *  - `buildView().pageCount` 是**内容页数**,由过滤后剩多少件决定,永远 `<= INVENTORY_PAGE_COUNT`。
 *
 * 用内容页数而不是容量页数来渲染,是为了让「筛选后只剩 15 件」时不显示 2 个空页;
 * 容量页数则用于校验分页逻辑本身非退化(≥2),二者不能混用。
 */
export const INVENTORY_PAGE_COUNT = INVENTORY_LAYOUT.pageCount;

/** 12 个分类的固定展示顺序(与手册 §3 分表顺序一致) */
export const CATEGORY_ORDER: readonly string[] = [
  ItemCategory.NATURAL,
  ItemCategory.REFINED,
  ItemCategory.TOOL,
  ItemCategory.PRANK_TOY,
  ItemCategory.FLOOR,
  ItemCategory.BUILDING,
  ItemCategory.AUTOMATION,
  ItemCategory.FURNITURE,
  ItemCategory.FOOD,
  ItemCategory.WEARABLE,
  ItemCategory.COMBAT,
  ItemCategory.AI_CRAFTED,
];

/** 分类中文名(UI 页签) */
export const CATEGORY_LABEL: Record<string, string> = {
  NATURAL: '自然矿物',
  REFINED: '半成品',
  TOOL: '工具专精',
  PRANK_TOY: '整蛊玩具',
  FLOOR: '地表铺装',
  BUILDING: '建筑构件',
  AUTOMATION: '电路物流',
  FURNITURE: '家具设备',
  FOOD: '料理时装',
  WEARABLE: '时装头饰',
  COMBAT: '战斗祭品',
  AI_CRAFTED: '炼金造物',
};

/** 分类配色(UI 页签底色),与 RARITY_LABEL 的色名体系一致 */
export const CATEGORY_COLOR: Record<string, string> = {
  NATURAL: '#7FBF6A',
  REFINED: '#C9A227',
  TOOL: '#8C8C94',
  PRANK_TOY: '#E8654F',
  FLOOR: '#6FA8DC',
  BUILDING: '#B98A5A',
  AUTOMATION: '#5FC9C1',
  FURNITURE: '#A9744F',
  FOOD: '#F09BB4',
  WEARABLE: '#B58BE0',
  COMBAT: '#D9534F',
  AI_CRAFTED: '#FFD34D',
};

export interface InventorySlot {
  /** 0 .. INVENTORY_SLOTS−1(容量 336;下标 ≥ 内容数者为空格) */
  slot: number;
  row: number;
  col: number;
  item: ItemDef;
  /** Only the live backpack has actual quantities. */
  ownedCount?: number;
  /** 排序/过滤时是否可见 */
  visible: boolean;
}

export interface CategoryBucket {
  category: string;
  label: string;
  color: string;
  /** 该分类全部物品的 ID */
  itemIds: number[];
  /** 该分类占用的格子索引 */
  slots: number[];
  firstSlot: number;
}

export interface InventoryView {
  slots: InventorySlot[];
  buckets: CategoryBucket[];
  /** 当前激活分类,null / 'ALL' 表示全部 */
  activeCategory: string | null;
  query: string;
  /** 当前页(0 起) */
  page: number;
  pageCount: number;
  /** 过滤后可见格子数 */
  visibleCount: number;
  owned?: Readonly<{ state: 'waiting' } | { state: 'shown'; total: number; capacity: number }>;
}

export interface OwnInventorySnapshot {
  readonly items: readonly Readonly<{ id: number; count: number; label: string | null }>[];
  readonly total: number;
  readonly capacity: number;
}

/** A complete frame pinned by the actual mobile connection owner. */
export interface OwnInventoryFrameView {
  readonly snapshot: OwnInventorySnapshot;
  stillCurrent(): boolean;
}

/* ───────────────────── 索引构建 ───────────────────── */

/** 物品 ID → 背包格位(稳定:按 ITEM_LIST 顺序) */
const SLOT_OF: Map<number, number> = new Map();
for (let i = 0; i < ITEM_LIST.length; i += 1) SLOT_OF.set(ITEM_LIST[i].id, i);

export function slotOf(itemId: number): number {
  const s = SLOT_OF.get(itemId);
  return s === undefined ? -1 : s;
}

/**
 * 格位 → 物品。
 *
 * 上界取 `min(容量, 内容数)`:容量(336)大于内容数(320)是**设计目标**而非错误,
 * 多出来的 16 个空格合法存在但无物品,返回 null。这样「容量 ≥ 内容数」的余量
 * 才真的能被 UI 画成空格,而不是越界。
 */
export function itemAt(slot: number): ItemDef | null {
  if (!Number.isInteger(slot) || slot < 0) return null;
  if (slot >= INVENTORY_SLOTS || slot >= ITEM_LIST.length) return null;
  return ITEM_LIST[slot];
}

/** 某格位是否为「容量内的空格」(扩容余量),供 UI 画空槽 */
export function isEmptySlot(slot: number): boolean {
  return Number.isInteger(slot) && slot >= 0 && slot < INVENTORY_SLOTS && itemAt(slot) === null;
}

/* ───────────────────── 背包格位**状态**(第七轮审计 P1) ───────────────────── */

/**
 * ## 为什么"谁在哪一格"必须是一份**状态**,而不是 `ITEM_LIST` 的下标
 *
 * 修前:`buildView()` 每帧从静态 `ITEM_LIST` 重建 ⇒ 格子内容 = `ITEM_LIST[i]`,
 * 与玩家的任何操作**无关**。于是 `DragController.drop()` 成交之后:
 * ```
 * lastMove = '第 3 格 → 第 9 格'   ← 提示行变了
 * invView.slots[9].item            ← 还是原来那件(什么都没搬)
 * ```
 * 「提示说搬了、格子没动」比"没搬"更坏:它让玩家以为功能正常。
 *
 * ⇒ 布局(每行几格 / 容量 / 分页)仍由内容数量推导(那是 `computeSlotLayout` 的事),
 *   但**每一格里放哪件**是独立的可变状态:`slotItemIds`(下标 = 格位,值 = 物品 id)。
 *   初始时它就是 `ITEM_LIST` 的 id 序列 ⇒ 未操作前的表现与修前逐字段相同。
 */
const ITEM_BY_ID: Map<number, ItemDef> = new Map<number, ItemDef>(
  ITEM_LIST.map((it) => [it.id, it] as [number, ItemDef]),
);

/** 物品 id → 定义(内容表里没有则为 `null`)。 */
export function itemById(itemId: number): ItemDef | null {
  return ITEM_BY_ID.get(itemId) ?? null;
}

/** 初始格位状态:`slotItemIds[i] = ITEM_LIST[i].id`(可变副本,不是内容表的别名)。 */
export function defaultSlotItemIds(): number[] {
  return ITEM_LIST.map((it) => it.id);
}

/** 一次格位搬运的结果(与 `DragController.drop()` 的返回同形)。 */
export interface SlotMove {
  fromSlot: number;
  toSlot: number;
  /** 被搬走的**物品 id**(搬之前那一格里的东西) */
  itemId: number;
  /** 搬了几件(两格内容互换,故这里恒 1;留着是为了与 `drop()` 同形) */
  count: number;
}

/**
 * ★ 第十轮 P1:背包格位搬运的**上行口径** —— 常量 `'local-only'`。
 *
 * ## 修的是什么
 *
 * 第七轮把「拖拽成交」变成了**真的改格位状态**(`applySlotMove`),这修好了
 * 「提示说搬了、格子没动」。但**另一半**没人看:`drop()` 走完这条路**一条报文都不发**
 * ⇒
 * ```
 * 玩家视角:我把 3 号格的东西搬到 9 号格了(提示也这么写)
 * 真相    :只改了本机的 `slotItemIds`;服务端的背包/归属**一件没动**,
 *           刷新或重连之后格子回到 `ITEM_LIST` 的顺序
 * ```
 * 而客户端**没有**能表达它的动作:`RoomAction` 里没有 `MOVE_ITEM`
 * (最接近的 `DROP_ITEM` 是"丢到世界里",语义完全不同),快照里也**没有**
 * 服务端的格子布局 ⇒ 客户端**造不出**一条等价的报文。
 *
 * ## 为什么是一个**常量**而不是一句注释
 *
 * 注释不会红,而这条性质必须有判据:「拖拽**不发报文**」必须能被断言成
 * `dragUplink === 'local-only'`,并且 UI 不许暗示成交(见 `boot.ts` 的
 * `lastMove` 文案里的「本地整理」+ `PLAY.md`)。谁哪天真的接上一条同步动作,
 * 这个常量就必须改,改不动就会被判据抓住。
 */
export const DRAG_UPLINK = 'local-only' as const;

/** 拖拽上行的取值域(目前只有一个:`local-only`)。 */
export type DragUplink = typeof DRAG_UPLINK;

/**
 * 把 `fromSlot` 的**内容**搬到 `toSlot`(两格内容互换)。
 *
 * ## 为什么是"互换"而不是"覆盖"
 * 覆盖会**销毁**目标格里的东西 —— 背包里凭空少一件,而没有任何东西会报错。
 * 互换是唯一可逆、且不需要服务端确认就能自洽的做法(真正的归属仍以服务端为准,
 * 这一步只是**视图层**的搬运;调用点在 `three/boot.ts` 的 `onUiPointerUp`)。
 *
 * ## 非法输入返回 `null`(不改任何东西)
 * 越界 / 同一格 / 空格 → `null`。空格搬运在 UI 上应当表现为"取消",
 * 而不是"把空气搬到另一格"。
 */
export function applySlotMove(
  itemIds: readonly number[],
  fromSlot: number,
  toSlot: number,
): { itemIds: number[]; moved: SlotMove } | null {
  if (!Number.isInteger(fromSlot) || !Number.isInteger(toSlot)) return null;
  if (fromSlot < 0 || toSlot < 0) return null;
  if (fromSlot >= itemIds.length || toSlot >= itemIds.length) return null;
  if (fromSlot === toSlot) return null;
  const itemId = itemIds[fromSlot];
  if (itemId === undefined || itemId <= 0) return null;
  const next = [...itemIds];
  next[fromSlot] = itemIds[toSlot] ?? 0;
  next[toSlot] = itemId;
  return { itemIds: next, moved: { fromSlot, toSlot, itemId, count: 1 } };
}

/** 格位状态里某一格现在放着什么(`null` = 空)。 */
export function slotItemOf(itemIds: readonly number[], slot: number): ItemDef | null {
  if (!Number.isInteger(slot) || slot < 0 || slot >= itemIds.length) return null;
  const id = itemIds[slot];
  return id === undefined || id <= 0 ? null : itemById(id);
}

/**
 * 格位状态的**指纹**(自检口径用)。
 *
 * 只报"成交了没有"是不够的:`lastMove` 是文案,文案对了格子仍可能没动(修前就是这样)。
 * 指纹让"格子内容真的变了"成为一个**可读的数**。
 */
export function slotFingerprint(itemIds: readonly number[], take = 8): string {
  return itemIds.slice(0, Math.max(0, take)).join(',');
}

export function categoryOf(itemId: number): string | null {
  const s = slotOf(itemId);
  return s < 0 ? null : ITEM_LIST[s].category;
}

/** 构建 12 个分类桶;计数不闭合时抛错(开发期早失败) */
export function buildBuckets(): CategoryBucket[] {
  const map = new Map<string, CategoryBucket>();
  const ensure = (c: string): CategoryBucket => {
    let b = map.get(c);
    if (!b) {
      b = {
        category: c,
        label: CATEGORY_LABEL[c] ?? c,
        color: CATEGORY_COLOR[c] ?? '#888888',
        itemIds: [],
        slots: [],
        firstSlot: -1,
      };
      map.set(c, b);
    }
    return b;
  };
  for (const c of CATEGORY_ORDER) ensure(c);

  for (let i = 0; i < ITEM_LIST.length; i += 1) {
    const it = ITEM_LIST[i];
    const b = ensure(it.category);
    if (b.firstSlot < 0) b.firstSlot = i;
    b.itemIds.push(it.id);
    b.slots.push(i);
  }

  const out: CategoryBucket[] = [];
  let sum = 0;
  for (const c of CATEGORY_ORDER) {
    const b = map.get(c);
    if (!b) continue;
    sum += b.itemIds.length;
    out.push(b);
  }
  if (sum !== TOTAL_ITEM_COUNT) {
    throw new Error(`分类计数不闭合:Σ=${sum} ≠ ${TOTAL_ITEM_COUNT}(有物品 category 不在 12 类中)`);
  }
  return out;
}

/** 分类桶缓存(模块级常量计算一次) */
export const BUCKETS: readonly CategoryBucket[] = buildBuckets();

export function bucketOf(category: string): CategoryBucket | null {
  return BUCKETS.find((b) => b.category === category) ?? null;
}

export function categoryCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const b of BUCKETS) out[b.category] = b.itemIds.length;
  return out;
}

/** 十大分表(手册 §3.1~§3.10)与 12 分类的交叉索引,供文档与 UI 页签副标题 */
export function tableOf(itemId: number): { key: string; title: string } | null {
  for (const t of ITEM_TABLES) {
    if (itemId >= t.range[0] && itemId <= t.range[1]) return { key: t.key, title: t.title };
  }
  return null;
}

/* ───────────────────── 过滤与排序 ───────────────────── */

export interface FilterOptions {
  category?: string | null;
  query?: string;
  tag?: string;
  minValue?: number;
  /**
   * 格位状态(下标 = 格位,值 = 物品 id)。省略 ⇒ 退回 `ITEM_LIST` 的下标口径
   * (未操作前的表现与修前逐字段相同;见 `applySlotMove`)。
   */
  slotItemIds?: readonly number[];
}

/** 关键词匹配:命中中文名、ID 字符串、任一词条或说明 */
export function matchesQuery(item: ItemDef, query: string): boolean {
  const q = (query ?? '').trim().toLowerCase();
  if (q === '') return true;
  if (String(item.id) === q) return true;
  if (item.name.toLowerCase().includes(q)) return true;
  for (const t of item.tags) if (t.toLowerCase().includes(q)) return true;
  return item.note.toLowerCase().includes(q);
}

export function filterItems(opts: FilterOptions = {}): InventorySlot[] {
  const cat = opts.category && opts.category !== 'ALL' ? opts.category : null;
  const q = opts.query ?? '';
  const tag = opts.tag ?? '';
  const minV = opts.minValue ?? Number.NEGATIVE_INFINITY;
  const out: InventorySlot[] = [];
  const arrangement = opts.slotItemIds;
  for (let i = 0; i < ITEM_LIST.length; i += 1) {
    /* ★ 第七轮 P1:这一格现在放的是哪件 —— 有格位状态时**它才是真值**
       (否则拖拽成交之后格子内容还是 `ITEM_LIST[i]`,提示说搬了、格子没动)。 */
    const item = arrangement === undefined ? ITEM_LIST[i] : slotItemOf(arrangement, i);
    if (item === null) continue;
    const ok = (!cat || item.category === cat)
      && matchesQuery(item, q)
      && (!tag || item.tags.includes(tag))
      && item.value >= minV;
    if (!ok) continue;
    out.push({
      slot: i,
      row: Math.floor(i / SLOTS_PER_ROW),
      col: i % SLOTS_PER_ROW,
      item,
      visible: true,
    });
  }
  return out;
}

/** 排序键:0=格位 1=ID 2=价值降序 3=名称 4=分类 */
export const SortKey = {
  SLOT: 0,
  ID: 1,
  VALUE_DESC: 2,
  NAME: 3,
  CATEGORY: 4,
} as const;
export type SortKey = (typeof SortKey)[keyof typeof SortKey];

export function sortSlots(slots: readonly InventorySlot[], key: SortKey): InventorySlot[] {
  const out = [...slots];
  out.sort((a, b) => {
    if (key === SortKey.ID) return a.item.id - b.item.id;
    if (key === SortKey.VALUE_DESC) return b.item.value - a.item.value || a.item.id - b.item.id;
    if (key === SortKey.NAME) return a.item.name.localeCompare(b.item.name, 'zh-Hans-CN');
    if (key === SortKey.CATEGORY) {
      const ca = CATEGORY_ORDER.indexOf(a.item.category);
      const cb = CATEGORY_ORDER.indexOf(b.item.category);
      return ca - cb || a.item.id - b.item.id;
    }
    return a.slot - b.slot;
  });
  return out;
}

/**
 * 生成整页视图。复杂度 O(320)。
 */
export function buildView(opts: FilterOptions & { sort?: SortKey; page?: number } = {}): InventoryView {
  const filtered = sortSlots(filterItems(opts), opts.sort ?? SortKey.SLOT);
  const pageCount = Math.max(1, Math.ceil(filtered.length / SLOTS_PER_PAGE));
  const rawPage = Math.trunc(opts.page ?? 0);
  const page = Math.min(pageCount - 1, Math.max(0, rawPage));
  const slice = filtered.slice(page * SLOTS_PER_PAGE, (page + 1) * SLOTS_PER_PAGE);
  return {
    slots: slice,
    buckets: [...BUCKETS],
    activeCategory: opts.category ?? null,
    query: opts.query ?? '',
    page,
    pageCount,
    visibleCount: filtered.length,
  };
}

/** One complete native inventory display. Invalid counts do not become a zero. */
export function parseOwnInventory(
  items: unknown, capacity: unknown, names: unknown,
): OwnInventorySnapshot | null {
  const packet = (x: unknown): x is Record<string, unknown> =>
    typeof x === 'object' && x !== null && !Array.isArray(x) &&
    (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
  if (!packet(items) || typeof capacity !== 'number' || !Number.isSafeInteger(capacity) || capacity <= 0) return null;
  const rows: Array<OwnInventorySnapshot['items'][number]> = [];
  const labels = packet(names) ? names : null;
  let total = 0;
  for (const [key, count] of Object.entries(items)) {
    const id = Number(key);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== key ||
        typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) return null;
    total += count;
    if (!Number.isSafeInteger(total)) return null;
    const label = labels !== null && Object.hasOwn(labels, key) ? labels[key] : null;
    const candidate = typeof label === 'string' ? label.trim() : '';
    rows.push(Object.freeze({ id, count, label: candidate !== '' && candidate.length <= 64 &&
      !/[\x00-\x1f\x7f\u2028\u2029]/.test(candidate) ? candidate : null }));
  }
  return Object.freeze({ items: Object.freeze(rows.sort((a, b) => a.id - b.id)), total, capacity });
}

/** Read-only, sorted native stacks; no fabricated server slot or item source. */
export function buildOwnInventoryView(
  snapshot: OwnInventorySnapshot | null, opts: Pick<FilterOptions, 'category' | 'query'> & { page?: number } = {},
): InventoryView {
  const category = opts.category ?? null, query = opts.query ?? '';
  const buckets: CategoryBucket[] = BUCKETS.map((b) => ({
    category: b.category, label: b.label, color: b.color, itemIds: [], slots: [], firstSlot: -1,
  }));
  const slots: InventorySlot[] = [];
  for (const [slot, row] of (snapshot?.items ?? []).entries()) {
    const known = itemById(row.id);
    const item: ItemDef = known ?? {
      id: row.id, name: row.label ?? `物品 ${row.id}`, category: ItemCategory.AI_CRAFTED, tags: [], value: 0, note: '',
    };
    // Only real catalog categories or native alchemy's established ID range
    // can assign a tab. Unindexed old IDs still appear under "全部".
    const tab = known?.category ?? (row.id >= 10_000_000 ? ItemCategory.AI_CRAFTED : null);
    const bucket = tab === null ? undefined : buckets.find((b) => b.category === tab);
    if (bucket !== undefined) {
      if (bucket.firstSlot < 0) bucket.firstSlot = slot;
      bucket.itemIds.push(row.id);
      bucket.slots.push(slot);
    }
    if ((category !== null && category !== 'ALL' && category !== tab) || !matchesQuery(item, query)) continue;
    slots.push({ slot, row: Math.floor(slot / SLOTS_PER_ROW), col: slot % SLOTS_PER_ROW, item, visible: true, ownedCount: row.count });
  }
  const pageCount = Math.max(1, Math.ceil(slots.length / SLOTS_PER_PAGE));
  const page = Math.max(0, Math.min(pageCount - 1, Math.trunc(opts.page ?? 0)));
  return {
    slots: slots.slice(page * SLOTS_PER_PAGE, (page + 1) * SLOTS_PER_PAGE),
    buckets, activeCategory: category, query, page, pageCount, visibleCount: slots.length,
    owned: snapshot === null ? { state: 'waiting' } :
      { state: 'shown', total: snapshot.total, capacity: snapshot.capacity },
  };
}

/** 格子内容摘要(悬停提示) */
export function slotTooltip(itemId: number): string {
  const s = slotOf(itemId);
  if (s < 0) return `未知物品#${itemId}`;
  const it = ITEM_LIST[s];
  const t = tableOf(it.id);
  return `#${it.id} ${itemName(it.id)}|分类:${CATEGORY_LABEL[it.category] ?? it.category}`
    + `|价值:${itemValue(it.id)}|词条:${itemTags(it.id).join('、')}`
    + (t ? `|手册:§${t.key} ${t.title}` : '')
    + `|${it.note}`;
}

/** 背包占用比例(与 entities.statsAtLevel 的 carrySlots 对齐) */
export function usedSlotRatio(filled: number): number {
  return Math.max(0, Math.min(1, filled / INVENTORY_SLOTS));
}
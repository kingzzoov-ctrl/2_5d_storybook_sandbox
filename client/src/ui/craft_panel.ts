/**
 * 触屏合成面板的纯逻辑(阶段 A)。
 *
 * 键盘入口是 N(`net/action_binding.ts` 的 `ENTRY_KEYS.n`),手机没有键盘 ⇒ 玩家背着木头
 * 也只能干看。本文件回答材料是否齐备、配方工位是什么、点一下该发什么。
 *
 * ⚠️ 材料检查只问服务端使用的 `matchRecipeByTags`。工位是配方信息,
 * 不代服务器判断房间、角色权限、库存容量或最终合成结果。
 *
 * ⚠️ 本文件顶层**不碰 DOM**:判据在 node 里直接 import 它(`tests/WS-FND-216-*`)。
 */
import { ITEM_BY_ID, matchRecipeByTags, satisfiesAnyTagSlot, type ItemDef } from '../../../shared/constants/items.ts';
import type { HaveDetail } from '../net/have_ledger.ts';

/** 面板上的一行。 */
export interface CraftRow {
  itemId: number;
  name: string;
  /** 一次合成的产出件数(与服务端同取内容表 `output`,至少 1)。 */
  output: number;
  /** 背包材料够不够(只管材料;505 高级锻造台的解锁闸在服务端判,被拒时回执会带理由)。 */
  craftable: boolean;
  /** 缺少材料的理由(全用物品名);材料齐备时为空串。 */
  reason: string;
  /** 配方的人话:「暖松原木×1」「任意染料×1」。 */
  needs: string;
  /** 内容表的工位提示，不代表玩家已经满足服务器条件。 */
  stationHint: string | null;
}

/** 点一下的结局:要么带着可直接交给 `ActionEntry.craft` 的入参去发,要么不发并说清为什么。 */
export type CraftTapOutcome =
  | { send: true; input: { itemId: number; have: Record<string, number> } }
  | { send: false; reason: string };

/** 内容表里所有「有配方」的产物,编号升序(模块加载时算一次)。 */
const RECIPE_DEFS: readonly ItemDef[] = [...ITEM_BY_ID.values()]
  .filter((d) => d.recipe !== undefined || d.recipeAnyTag !== undefined)
  .sort((a, b) => a.id - b.id);

function nameOf(id: number): string {
  return ITEM_BY_ID.get(id)?.name ?? `物品${id}`;
}

/**
 * 把 `matchRecipeByTags` 的理由里的 `#编号` 换成物品名。
 * 理由文本仍由内容层那一份产出(不在这里再拼一遍缺料算术),这里只负责「给人读」。
 */
function readable(reason: string): string {
  return reason.replace(/#(\d+)/g, (_m, id: string) => nameOf(Number(id)));
}

/**
 * 配方的人话。留白槽的「代表件」(确定件里本身就能顶替某个槽的那几个键)归槽管,
 * 不再单列 —— 与 `matchRecipeByTags` 同一语义,否则「七彩颜料水球」会显示成
 * 既要某染料又要任意染料。
 */
function needsText(def: ItemDef): string {
  const slots = def.recipeAnyTag ?? [];
  const parts: string[] = [];
  for (const [k, n] of Object.entries(def.recipe ?? {})) {
    const id = Number(k);
    if (n <= 0 || slots.some((s) => satisfiesAnyTagSlot(id, s))) continue;
    parts.push(`${nameOf(id)}×${n}`);
  }
  for (const s of slots) parts.push(`任意${s.join('/')}×1`);
  return parts.join(' + ');
}

function stationHintOf(def: ItemDef): string | null {
  if (def.station === undefined) return null;
  const station = `配方工位：${nameOf(def.station)}`;
  // D-11 只在服务端核验。普通工位只展示内容表，不暗示位置或持有要求。
  return def.station === 505 ? `${station} · 需在大师锻造房内` : station;
}

/** 背包里有没有这份配方会用到的材料(没有就不必在手机小屏上列出来)。 */
function touchesBag(def: ItemDef, ownedIds: readonly number[]): boolean {
  return ownedIds.some((id) =>
    (def.recipe?.[id] ?? 0) > 0
    || (def.recipeAnyTag ?? []).some((s) => satisfiesAnyTagSlot(id, s)));
}

/**
 * 面板要列的行:**所有**能合成的 + 背包里有部分材料的(让玩家知道还差什么)。
 * 可合成的排前面,两组内都按编号升序 —— 手指够得着的在最上面,且刷新不跳序。
 */
export function craftRows(have: HaveDetail): CraftRow[] {
  return rowsOfCraft(have, '');
}

/** Explicit search can show recipes even with none of their materials owned. */
export function searchCraftRows(have: HaveDetail, input: string): CraftRow[] {
  return rowsOfCraft(have, input.trim().slice(0, 48).toLowerCase());
}

function rowsOfCraft(have: HaveDetail, search: string): CraftRow[] {
  const ownedIds = Object.entries(have).filter(([, n]) => n > 0).map(([k]) => Number(k));
  const exactId = /^#?([1-9]\d*)$/.exec(search)?.[1];
  const terms = search === '' ? [] : search.split(/\s+/);
  const can: CraftRow[] = [];
  const blocked: CraftRow[] = [];
  for (const def of RECIPE_DEFS) {
    let needsForQuery: string | null = null;
    if (search !== '') {
      if (exactId !== undefined && String(def.id) !== exactId) continue;
      needsForQuery = needsText(def);
      if (exactId === undefined) {
        const haystack = `#${def.id} ${def.name} ${needsForQuery} ${stationHintOf(def) ?? ''}`.toLowerCase();
        if (!terms.every((term) => haystack.includes(term))) continue;
      }
    }
    const m = matchRecipeByTags(def.id, have);
    if (search === '' && !m.ok && !touchesBag(def, ownedIds)) continue;
    const needs = needsForQuery ?? needsText(def);
    const showsOnlyTwoWheat = def.id === 163 && def.station === 509 && m.ok
      && m.consumed[123] === 2 && have[123] === 2;
    const row: CraftRow = {
      itemId: def.id,
      name: def.name,
      output: Math.max(1, Math.trunc(def.output ?? 1)),
      craftable: m.ok,
      reason: m.ok ? '' : readable(m.reason ?? '材料不足'),
      needs: showsOnlyTwoWheat ? `${needs} · 当前显示只有 2 粒，磨一份需 2 粒；想留种，先凑到 3 粒。` : needs,
      stationHint: stationHintOf(def),
    };
    (m.ok ? can : blocked).push(row);
  }
  return [...can, ...blocked];
}

/** 面板顶上的一行说明:任何背包都**非空**,不让玩家面对一块空白。 */
export function craftSummary(have: HaveDetail): string {
  const rows = craftRows(have);
  const n = rows.filter((r) => r.craftable).length;
  if (n > 0) return `${n} 种配方材料齐备 · 点选尝试合成`;
  if (rows.length > 0) return '材料还不够 · 看灰色项还差什么';
  return '背包里的材料拼不出任何配方 · 先去采集一些';
}

/**
 * 点某一行的结局。`have` 递出的是**副本**:账本是 main.ts 的活对象,
 * 把引用递给下游,下游一改账本就被悄悄带偏。
 */
export function craftTap(itemId: number, have: HaveDetail): CraftTapOutcome {
  const def = ITEM_BY_ID.get(itemId);
  if (def === undefined) return { send: false, reason: `没有编号为 ${itemId} 的物品` };
  const m = matchRecipeByTags(itemId, have);
  if (!m.ok) return { send: false, reason: `${def.name}:${readable(m.reason ?? '材料不足')}` };
  return { send: true, input: { itemId, have: { ...have } } };
}

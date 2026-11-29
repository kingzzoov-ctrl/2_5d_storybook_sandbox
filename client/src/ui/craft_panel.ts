/**
 * 触屏合成面板的纯逻辑(阶段 A)。
 *
 * 键盘入口是 N(`net/action_binding.ts` 的 `ENTRY_KEYS.n`),手机没有键盘 ⇒ 玩家背着木头
 * 也只能干看。本文件回答三个问题:当前背包能合成哪些、不能合成的差什么、点一下该发什么。
 *
 * ⚠️ 「能不能合成」**只**问 `matchRecipeByTags`(服务端 `server/src/net/actions/craft.ts`
 * 用的同一个函数)。面板自己再写一遍配方匹配 = 第二份实现,迟早与服务端漂开:
 * 面板亮着、点下去被拒,比没有面板更糟。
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
  /** 不能合成的理由(全用物品名);可合成时为空串。 */
  reason: string;
  /** 配方的人话:「暖松原木×1」「任意染料×1」。 */
  needs: string;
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

/** 背包里有没有这份配方会用到的材料(没有就不必在手机小屏上列出来)。 */
function touchesBag(def: ItemDef, ownedIds: readonly number[]): boolean {
  return ownedIds.some((id) =>
    (def.recipe !== undefined && id in def.recipe)
    || (def.recipeAnyTag ?? []).some((s) => satisfiesAnyTagSlot(id, s)));
}

/**
 * 面板要列的行:**所有**能合成的 + 背包里有部分材料的(让玩家知道还差什么)。
 * 可合成的排前面,两组内都按编号升序 —— 手指够得着的在最上面,且刷新不跳序。
 */
export function craftRows(have: HaveDetail): CraftRow[] {
  const ownedIds = Object.entries(have).filter(([, n]) => n > 0).map(([k]) => Number(k));
  const can: CraftRow[] = [];
  const blocked: CraftRow[] = [];
  for (const def of RECIPE_DEFS) {
    const m = matchRecipeByTags(def.id, have);
    if (!m.ok && !touchesBag(def, ownedIds)) continue;
    const row: CraftRow = {
      itemId: def.id,
      name: def.name,
      output: Math.max(1, Math.trunc(def.output ?? 1)),
      craftable: m.ok,
      reason: m.ok ? '' : readable(m.reason ?? '材料不足'),
      needs: needsText(def),
    };
    (m.ok ? can : blocked).push(row);
  }
  return [...can, ...blocked];
}

/** 面板顶上的一行说明:任何背包都**非空**,不让玩家面对一块空白。 */
export function craftSummary(have: HaveDetail): string {
  const rows = craftRows(have);
  const n = rows.filter((r) => r.craftable).length;
  if (n > 0) return `能合成 ${n} 种 · 点一下合成一份`;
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

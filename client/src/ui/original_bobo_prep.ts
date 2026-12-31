/** 原首战 CMB-04.A 的只读备料页与现有普通 CRAFT 意图。
 * 不授予工位、制作、献祭、入场或奖励权限；不造物品，不把回执当背包。
 */
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { ORIGINAL_TOAST_OVEN } from '../../../shared/net/original_toast_oven.ts';
import type { HaveDetail } from '../net/have_ledger.ts';
import { craftTap } from './craft_panel.ts';

export const ORIGINAL_BOBO_PREP_ITEM = 734;
const EXPECTED = [[121, 20], [128, 5], [163, 5]] as const;

/** 由装配根从同一真实欢迎/本人整包和当前原炉脚位读回。 */
export interface OriginalBoboPrepView {
  readonly welcome: object | null;
  readonly bagFrame: object | null;
  readonly have: HaveDetail | null;
  readonly siteKey: string | null;
  readonly waiting: boolean;
}

function exactRecipe() {
  const def = ITEM_BY_ID.get(ORIGINAL_BOBO_PREP_ITEM), recipe = def?.recipe;
  // 内容表不再是这份作者原稿时，只收起尝试，不另造第二套配方。
  return def !== undefined && def.station === ORIGINAL_TOAST_OVEN.id && recipe !== undefined
    && def.recipeAnyTag === undefined && (def.output ?? 1) === 1
    && Object.keys(recipe).length === EXPECTED.length
    && EXPECTED.every(([id, n]) => recipe[id] === n) ? def : null;
}

export function sameOriginalBoboPrepView(a: OriginalBoboPrepView | null, b: OriginalBoboPrepView | null): boolean {
  return a === b || (a !== null && b !== null && a.welcome === b.welcome && a.bagFrame === b.bagFrame
    && a.have === b.have && a.siteKey === b.siteKey && a.waiting === b.waiting);
}

/** 一个原请求未确认时不重按同一份备料读数。只读当前数目，不给请求对号。 */
export function originalBoboPrepMaterialStamp(have: HaveDetail): string {
  return [...EXPECTED.map(([id]) => id), ORIGINAL_BOBO_PREP_ITEM].map((id) => have[String(id)] ?? 0).join(':');
}

/** 只返回旧 craftTap 的一份物品输入；容量、权限、制作结果仍归旧服务端。 */
export function originalBoboPrepRequest(view: OriginalBoboPrepView) {
  if (exactRecipe() === null || view.welcome === null || view.bagFrame === null
      || view.have === null || view.siteKey === null || view.waiting) return null;
  const out = craftTap(ORIGINAL_BOBO_PREP_ITEM, view.have);
  return out.send ? out.input : null;
}

/** Read the current complete bag, including wheat that has not yet been milled.
 * Neither raw wheat nor a pending craft counts as flour. */
export function originalBoboPrepGoal(view: OriginalBoboPrepView) {
  const flour = ITEM_BY_ID.get(163), pudding = exactRecipe()?.recipe;
  if (view.welcome === null || view.bagFrame === null || view.have === null || !pudding ||
      flour?.station !== 509 || flour.recipe?.[123] !== 2 || Object.keys(flour.recipe).length !== 1 ||
      flour.recipeAnyTag !== undefined || (flour.output ?? 1) !== 1) return null;
  const have = view.have;
  const count = (id: number) => Object.hasOwn(have, id) ? have[id]! : 0;
  if (![121, 123, 128, 163, ORIGINAL_BOBO_PREP_ITEM].every(id =>
    Number.isSafeInteger(count(id)) && count(id) >= 0) || count(ORIGINAL_BOBO_PREP_ITEM) !== 0) return null;
  const berry = Math.max(0, pudding[121]! - count(121));
  const honey = Math.max(0, pudding[128]! - count(128));
  const toMill = Math.max(0, pudding[163]! - count(163));
  const wheat = count(123), need = toMill * flour.recipe[123];
  const shortage = Math.max(0, need - wheat);
  const milling = toMill === 0 ? '面粉已够，不必再磨。' :
    `还要磨 ${toMill} 份面粉，共需小麦 ${need} 粒。包中 ${wheat} 粒，` +
    (shortage ? `还差 ${shortage} 粒。` : '小麦够用。') +
    (wheat <= need ? '想留种，另备 1 粒。' : '');
  let hint: string;
  if (view.waiting) hint = '布丁制作待确认，先看背包';
  else if (berry) hint = `草甸采甜莓，还差 ${berry} 颗 · 合成→首战备料`;
  else if (shortage) hint = `金穗农庄找小麦，还差 ${shortage} 粒 · 再磨 ${toMill} 份面粉`;
  else if (toMill) hint = `「合成」搜 #163，还要磨 ${toMill} 份面粉` + (wheat === need ? ' · 留种另备 1 粒' : '');
  else if (honey) hint = `糖屋外环找蜂蜜，还差 ${honey} 份 · 合成→首战备料`;
  else if (view.siteKey === null) hint = `材料齐，去糖屋红砖炉旁 (${ORIGINAL_TOAST_OVEN.x},${ORIGINAL_TOAST_OVEN.y})`;
  else hint = '材料齐，点「合成」→「首战备料」尝试做布丁';
  return { hint, milling };
}

export function originalBoboPrepLines(view: OriginalBoboPrepView): string[] {
  const def = exactRecipe();
  if (def === null) return ['原祭品配方尚未核对；本卡不提供制作尝试。'];
  const lines = EXPECTED.map(([id, n]) => {
    const name = ITEM_BY_ID.get(id)?.name ?? `#${id}`;
    const owned = view.have === null ? null : (view.have[String(id)] ?? 0);
    return `${name}：${owned === null ? '待同步' : owned}/${n}${owned === null || owned >= n ? '' : `，还差 ${n - owned}`}`;
  });
  const goal = originalBoboPrepGoal(view);
  if (goal && !view.waiting) lines.push(goal.milling);
  lines.push(`本人包中布丁：${view.have === null ? '待同步' : (view.have[String(ORIGINAL_BOBO_PREP_ITEM)] ?? 0)} 份`);
  lines.push(
    '甜莓：原草甸浆果灌木。采集实际入自己背包才算。',
    '面粉：原小麦 2 粒磨 1 份；从零备 5 份需 10 粒。镇西南/金穗农庄，原磨坊 (155,259)。',
    '蜂蜜：旧岛姜饼糖屋外环，原采点 (291,405)、(310,419)、(279,412)、(257,415)、(256,376)。当前是否有货以现场为准。',
    `原炉：姜饼糖屋红砖炉 (${ORIGINAL_TOAST_OVEN.x},${ORIGINAL_TOAST_OVEN.y})。布丁入包后，第六步可跟箭头去草甸祭坛 (212,312)。无箭头时沿大路回镇。`,
    '工位只是本卡的实地引导，仍走原合成；不授予新许可，也不承诺原料、路况或产出。',
  );
  if (view.have === null) lines.push('等本次本人真实整包同步；不把旧画面或回执当现货。');
  else if (view.waiting) lines.push('上次尝试待核；不自动重发。请读实际背包与原合成状态，有新备料或新连接后再核。');
  else if (view.siteKey === null) lines.push('请在原炉相邻同层可站格站稳，等当前地块同步。');
  else if (originalBoboPrepRequest(view) === null) lines.push('本次本人材料还不齐；不发送。');
  else lines.push('材料齐，当前原炉脚位已核。可明确尝试一份，实际结果仍由原服务端判。');
  return lines;
}

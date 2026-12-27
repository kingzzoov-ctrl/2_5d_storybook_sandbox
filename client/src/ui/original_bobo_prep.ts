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

export function originalBoboPrepLines(view: OriginalBoboPrepView): string[] {
  const def = exactRecipe();
  if (def === null) return ['原祭品配方尚未核对；本卡不提供制作尝试。'];
  const lines = EXPECTED.map(([id, n]) => {
    const name = ITEM_BY_ID.get(id)?.name ?? `#${id}`;
    const owned = view.have === null ? null : (view.have[String(id)] ?? 0);
    return `${name}：${owned === null ? '待同步' : owned}/${n}${owned === null || owned >= n ? '' : `，还差 ${n - owned}`}`;
  });
  lines.push(`本人包中布丁：${view.have === null ? '待同步' : (view.have[String(ORIGINAL_BOBO_PREP_ITEM)] ?? 0)} 份`);
  lines.push(
    '甜莓：原草甸浆果灌木。采集实际入自己背包才算。',
    '面粉：原小麦 2 粒磨 1 份；从零备 5 份需 10 粒。镇西南/金穗农庄，原磨坊 (155,259)。',
    '蜂蜜：旧岛姜饼糖屋外环，原采点 (291,405)、(310,419)、(279,412)、(257,415)、(256,376)。当前是否有货以现场为准。',
    `原炉：姜饼糖屋红砖炉 (${ORIGINAL_TOAST_OVEN.x},${ORIGINAL_TOAST_OVEN.y})。制好后沿原路返回草甸祭坛 (212,312)。`,
    '工位只是本卡的实地引导，仍走原合成；不授予新许可，也不承诺原料、路况或产出。',
  );
  if (view.have === null) lines.push('等本次本人真实整包同步；不把旧画面或回执当现货。');
  else if (view.waiting) lines.push('上次尝试待核；不自动重发。请读实际背包与原合成状态，有新备料或新连接后再核。');
  else if (view.siteKey === null) lines.push('请在原炉相邻同层可站格站稳，等当前地块同步。');
  else if (originalBoboPrepRequest(view) === null) lines.push('本次本人材料还不齐；不发送。');
  else lines.push('材料齐，当前原炉脚位已核。可明确尝试一份，实际结果仍由原服务端判。');
  return lines;
}

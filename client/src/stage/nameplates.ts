/**
 * 头顶名牌的纯规则:G37 层序 + 怪头顶名字加血条(WS-FND-330 / 331,V4 / V7 客户端画面车道)。
 *
 * `three/boot.ts#updateNameplates` 把「你 / NPC / 其他玩家」的名牌画成 DOM 标签(不占 draw call,每帧用相机投影)。
 * 修前怪没有头顶名牌也没有血条:玩家只能靠 HUD 目标卡(`main.ts#nearestWildlife`,10 格内最近一只)看怪的血。
 * 本文件只放**可被 node 断言的纯部分**:画谁、写什么字、血条多满、名牌层的样式串;DOM 建删与摆放仍在 `boot.ts`,
 * 并且怪牌与另外三种牌走**同一个**队列(「你」先摆、防重叠、夹进屏幕、快捷栏下沿不画),没有另起一套摆放。
 *
 * 依赖方向:`client/src/stage` 只依赖 `shared`(WS-FND-244 钉着),所以这里读内容表 `MOB_BY_ID` 是合法的,
 * 而 `ui/game_hud.ts#hpRatio` 在 `ui/`、这里不能 import ⇒ `mobHpRatio` 自带一份同口径实现,331-7 逐点钉它与 `hpRatio` 同值。
 *
 * ## 层序(G37):名牌 19 > 主线行 18,仍低于 HUD 根 20 与各面板层 22
 *
 * 全部落在根层叠上下文里直接比较(`#app` 只有 `position:relative`、没有 z-index,不创建层叠上下文):
 * ```
 *  18  主线行 #mainline_layer           (ui/mainline_line.ts)  ← 修前是 19,盖住名牌
 *  19  名牌层 #nameplates               (本文件 NAMEPLATE_LAYER_CSS)  ← 修前是 15
 *  20  HUD 根 #gamehud、#ui_overlay 画布 (背包 / 配方等画在 canvas 上的面板)
 *  22  合成 / 放置面板、炼金面板、悬赏面板
 *  25  摇杆   26  触屏按钮条   30  读屏提示条   100  错误覆盖层
 * ```
 * 为什么是 19 而不是更高:整数层号下 19 与 20 之间没有空位;名牌若取 21 以上就会盖住血条卡 / 目标卡 / 飘字 / 快捷栏与 canvas 面板,
 * 那是新的回归。为什么不是「与主线行同层靠 DOM 先后」:名牌层在 `boot()` 里建、主线层在 `main.ts` 里挂,先后取决于装配顺序,换个顺序就翻。
 * 名牌层内部(`zIndex` 1 / 2,「你」在上)只是层内次序,不参与上表的跨层比较。
 *
 * ## 怪牌的取舍(都是我定的,没有手册依据;数字没有按真机量过)
 *
 * - 范围 `MOB_PLATE_RANGE = 14` 格:比目标卡的 10 格略大,因为这里是「视野内都标」而不是「只标最近一只」;屏幕外的由 `boot.ts` 的投影范围再挡一遍。
 * - 每帧最多取最近的 `MOB_PLATE_SCAN_MAX = 12` 个去投影,屏幕上最终最多画 `MOB_PLATE_MAX = 6` 个:
 *   后者由 `boot.ts` 按「真摆进队列的」数,所以被快捷栏挡掉 / 在屏幕外的候选不占名额,会由下一只近的补上。
 * - 血条只在「受伤(hp < maxHp)」或「离玩家 `MOB_PLATE_BAR_NEAR = 8` 格内」时出现:远处满血的怪只画名字,版面上少一半的条。
 * - 已驯养的(`tameOwnerId` 非空,立牌键是 `pet:`)不画:它们不是敌人,也有自己的族;已死 / 血量坏数(hp 非有限或 <= 0)的不画;
 *   Boss 不在 `wildlife` 里(独立的 `bossSprites` 表、键 `boss:<id>`,另有 `ui/boss_hud.ts` 血条),本文件天然碰不到。
 * - 敌对 = `MobBehavior.HOSTILE / HOSTILE_ELITE`,与服务端 `mobs/behaviors.ts#isHostile` 同口径(服务端不能 import,这里再写一份;口径变了要两处一起改)。
 *   淘气 / 宝箱怪 / 可驯养 / 坐骑 / 打不死的都按「非敌对」画:我没读到淘气 / 宝箱怪会主动攻击的代码,不替它们编一个「危险」标记。
 */

import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { MobBehavior } from '../../../shared/types/entities.ts';

/** 名牌层(`#nameplates`)的样式串。层号见上表;`boot.ts` 只在创建时写这一次,运行期不许另改。 */
export const NAMEPLATE_LAYER_CSS = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:19;';

/** G37：改层号只是改变哪一行被挡。按本帧实测卡片留白，名牌和指引才都读得清。
 * y 是名牌下边；优先排在指引下方（上面是体力卡），很矮的屏幕再试上方。
 * 原来不相交的牌不动。不改层号、文字或玩家输入命中区。 */
export function clearMainlineY(
  cx: number, y: number, w: number, h: number,
  card: { left: number; right: number; top: number; bottom: number } | undefined,
  placed: readonly { l: number; r: number; t: number; b: number }[],
  bottomLimit: number, preferAbove = false,
): number | null {
  if (!card || card.right <= card.left || card.bottom <= card.top) return y;
  // DOM 的 offsetWidth/Height 与 transform 各有一次取整，边界留 1px 余量。
  const l = cx - w / 2 - 1;
  const r = cx + w / 2 + 1;
  if (r <= card.left || l >= card.right || y + 1 <= card.top || y - h - 1 >= card.bottom) return y;

  // 每次只越过真正挡住本列的一块牌，单向走，至多跨过 placed.length 块。
  for (const below of [!preferAbove, preferAbove]) {
    let next = below ? Math.ceil(card.bottom) + 4 + h : Math.floor(card.top) - 4;
    for (let i = 0; i <= placed.length && next <= bottomLimit && next >= h; i++) {
      const blocker = placed.find(p => l < p.r && r > p.l && next - h - 1 < p.b && next + 1 > p.t);
      if (!blocker) return next;
      next = below ? Math.ceil(blocker.b) + 2 + h : Math.floor(blocker.t) - 2;
    }
  }
  return null; // 极矮视口里两侧都没有一整行。只避让这一帧，下帧重新测。
}

/** 让名牌避开一组界面卡片(G93,WS-FND-892)。压上任何一块就按上面那套办法换位;
 * 换位时把全部卡片和已摆的牌一起当障碍,免得躲开一块又落到另一块上。两侧都放不下 ⇒ `null`。 */
export function clearHudY(
  cx: number, y: number, w: number, h: number,
  cards: readonly { left: number; right: number; top: number; bottom: number }[],
  placed: readonly PlateBox[],
  bottomLimit: number, residentAvoid?: PlateBox,
): number | null {
  const blockers = [...placed, ...cards.map((c) => ({ l: c.left, r: c.right, t: c.top, b: c.bottom }))];
  // G92. A resident name can land on the local player even after clearing
  // the interface. Keep the body out of the shared stack for other kinds.
  if (residentAvoid) blockers.push(residentAvoid);
  let next = y;
  for (const card of cards) {
    const moved = clearMainlineY(cx, next, w, h, card, blockers, bottomLimit);
    if (moved === null) return null;
    next = moved;
  }
  if (residentAvoid) {
    const { l: left, r: right, t: top, b: bottom } = residentAvoid;
    // Prefer an overhead label, then try below the feet, avoiding the
    // mainline, HUD and previously placed names in either direction.
    return clearMainlineY(cx, next, w, h, { left, right, top, bottom }, blockers, bottomLimit, true);
  }
  return next;
}

/** 名牌层里一块已经占住的屏幕框(像素):别的牌子,或给怪牌让开的主角身体。 */
export interface PlateBox { l: number; r: number; t: number; b: number }

/** `y` 是名牌下边:压到已占的框上就往上错一格(牌高 + 2px),最多八次。 */
export function stackPlateY(cx: number, y: number, w: number, h: number, placed: readonly PlateBox[]): number {
  let next = y;
  for (let tries = 0; tries < 8; tries += 1) {
    if (!placed.some((r) => cx - w / 2 < r.r && cx + w / 2 > r.l && next - h < r.b && next > r.t)) break;
    next -= h + 2;
  }
  return next;
}

/** 离玩家多少格以内才画怪牌(含边界)。 */
export const MOB_PLATE_RANGE = 14;
/** 满血的怪离玩家多少格以内才显示血条(含边界);受伤的怪任何距离都显示。 */
export const MOB_PLATE_BAR_NEAR = 8;
/** 屏幕上最多画几个怪牌(由 `boot.ts` 按真摆进队列的数)。 */
export const MOB_PLATE_MAX = 6;
/** 每帧最多取最近的几只去投影(候选上限;比 `MOB_PLATE_MAX` 大,给「被快捷栏 / 屏幕外挡掉」留替补)。 */
export const MOB_PLATE_SCAN_MAX = 12;

/**
 * 怪牌样式:字色 / 底色与 me / npc 牌同一家族(`#fff8ec` / `rgba(62,39,35,.78)`),只有边框色区分。
 * 敌对用怪立牌色 `#ff8a5c`(`stage/entity_sprites.ts` 的 `ENTITY_SPRITE_COLOR.mob`),非敌对用主线完成色 `#a8e6a1`(`ui/mainline_line.ts` 的 `C_DONE`);
 * 都不与 me `#ffd166` / player `#9bd3ff` / npc `#f6d9a8` 撞色(331-8 钉着)。
 */
export const MOB_PLATE_STYLE = {
  hostile: 'color:#fff8ec;background:rgba(62,39,35,.78);border-color:#ff8a5c;',
  calm: 'color:#fff8ec;background:rgba(62,39,35,.78);border-color:#a8e6a1;',
} as const;

/** 血条轨道:与 HUD 的 `S_BAR`(`ui/game_hud.ts`)同一个底色 `rgba(0,0,0,.35)`,只是更细。 */
export const MOB_PLATE_BAR_TRACK_CSS =
  'height:5px;min-width:36px;margin:2px 0 1px;border-radius:3px;background:rgba(0,0,0,.35);overflow:hidden;';
/** 血条填充:与 HUD 目标卡的怪血条同一个 `#ffb347`;`min-width:2px` 保证 1 点血也有一小截、不被舍成 0 宽。 */
export const MOB_PLATE_BAR_FILL_CSS = 'height:100%;width:0;min-width:2px;border-radius:3px;background:#ffb347;';

/** 血量比例,夹在 [0,1];`maxHp <= 0` 或 hp 非有限 ⇒ 0。与 `ui/game_hud.ts#hpRatio` 逐点同值(331-7)。 */
export function mobHpRatio(hp: number, maxHp: number): number {
  if (!(maxHp > 0) || !Number.isFinite(hp)) return 0;
  return Math.max(0, Math.min(1, hp / maxHp));
}

/** 怪列表里本模块要读的字段(`shared/types/wire.ts#WildlifeState` 的子集,结构兼容)。 */
export interface MobPlateSource {
  id: string;
  mobId: string;
  hp: number;
  maxHp: number;
  tameOwnerId: string;
}

/** 一块怪牌的计划。 */
export interface MobPlate {
  /** 怪的实例 id(`boot.ts` 拼 `mob:<id>` 去取立牌)。 */
  id: string;
  /** 牌上的字:内容表中文名;内容表里没有时退回 `mobId`。 */
  text: string;
  /** 敌对(见文件头)。 */
  hostile: boolean;
  /** 血条比例;`null` = 不画血条。 */
  ratio: number | null;
  /** 离玩家的格距(由近到远排序用)。 */
  dist: number;
}

/**
 * 选中态(WS-FND-484,G10 / V5 剩项):玩家点中的那只怪,牌上字前缀「◎ 」。
 * 前缀与 HUD 目标卡(`ui/game_hud.ts#TARGET_SELECTED_PREFIX`)是同一个字面 —— `stage/` 不许 import `ui/`,所以两处各持一份,由 484-1 / 484-10 钉住一致。
 */
export const MOB_PLATE_SELECTED_PREFIX = '◎ ';

/**
 * 当前选中的怪实例 id;`null` = 没选。
 * 为什么是模块级读口而不是 `planMobPlates` 的入参:`boot.ts` 是 cbatch 车道独占,本车道改不了它对 `planMobPlates(…)` 的那一次调用
 * (331 钉着「每帧只调一次」);`main.ts` 每 tick 把「有效的选中」写进来,`boot.ts` 照旧调用就自动画出选中牌。
 */
let selectedMobId: string | null = null;

/** 写选中的怪 id;`null` 与空串都算「没选」。失效的 id(不在册 / 已死 / 驯养 / 没有立牌)不在这里判,`planMobPlates` 照常跳过。 */
export function setSelectedMob(id: string | null): void {
  selectedMobId = id === null || id === '' ? null : id;
}

/** 读回选中的怪 id;没选 ⇒ `null`。 */
export function selectedMob(): string | null {
  return selectedMobId;
}

/**
 * 算出本帧该给哪些怪画头顶牌:范围内、活着、非宠物、有立牌的怪,由近到远,同距离按 id 升序(逐帧稳定),最多 `MOB_PLATE_SCAN_MAX` 个。
 *
 * - `origin`:玩家立牌的格坐标;`posOf(id)`:该怪立牌的格坐标,**没有立牌 / 不可见给 `null`**(那就不画,不去猜位置)。
 *   两者必须同一口径(都是立牌的 `position.x / y`,格心 +0.5),否则距离会系统性偏半格。
 * - `posOf` 返回的对象可以是调用方复用的草稿对象:本函数读完 `x / y` 立刻丢弃引用。
 * - 只给 14 格内的怪建对象(逐帧的分配量与「近处有几只怪」成正比,不与整张怪表成正比)。
 * 纯函数:不读 DOM、不读相机;屏幕范围 / 快捷栏下沿由 `boot.ts#placeNameplate` 判。
 */
export function planMobPlates(
  list: readonly MobPlateSource[],
  origin: { x: number; y: number },
  posOf: (id: string) => { x: number; y: number } | null,
): MobPlate[] {
  const out: MobPlate[] = [];
  for (const w of list) {
    if (typeof w.tameOwnerId === 'string' && w.tameOwnerId !== '') continue;
    if (!Number.isFinite(w.hp) || w.hp <= 0) continue;
    const p = posOf(w.id);
    if (p === null) continue;
    const dist = Math.hypot(p.x - origin.x, p.y - origin.y);
    /* 选中的怪不受 14 格限制:玩家点中之后它走远了,牌不能凭空消失(失效的在上面几道闸已经跳过)。 */
    const selected = selectedMobId !== null && w.id === selectedMobId;
    if (!selected && !(dist <= MOB_PLATE_RANGE)) continue;
    const def = MOB_BY_ID.get(w.mobId);
    const hostile = def !== undefined
      && (def.behavior === MobBehavior.HOSTILE || def.behavior === MobBehavior.HOSTILE_ELITE);
    const showBar = w.maxHp > 0 && (selected || w.hp < w.maxHp || dist <= MOB_PLATE_BAR_NEAR);
    const name = def === undefined ? w.mobId : def.name;
    out.push({
      id: w.id,
      text: selected ? `${MOB_PLATE_SELECTED_PREFIX}${name}` : name,
      hostile,
      ratio: showBar ? mobHpRatio(w.hp, w.maxHp) : null,
      dist,
    });
  }
  /* 选中的排第一:`boot.ts` 按这个顺序摆进队列、最多 `MOB_PLATE_MAX` 块,置顶就不会被近处的怪挤掉;其余仍由近到远。 */
  out.sort((a, b) => {
    const sa = selectedMobId !== null && a.id === selectedMobId ? 0 : 1;
    const sb = selectedMobId !== null && b.id === selectedMobId ? 0 : 1;
    return (sa - sb) || (a.dist - b.dist) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  if (out.length > MOB_PLATE_SCAN_MAX) out.length = MOB_PLATE_SCAN_MAX;
  return out;
}

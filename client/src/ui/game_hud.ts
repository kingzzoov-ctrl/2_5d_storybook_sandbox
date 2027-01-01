/**
 * 玩家 HUD:屏幕上给**玩家**看的那几样东西(血条、目标、提示、飘字)。
 *
 * 与 `#status` / `#hint` / `#hud` 的分工:那三块是**诊断面板**(连接、帧率、拒因),
 * 默认收起,按 ` 或带 `?debug=1` 才出现;本文件画的是任何时候都在的游戏界面。
 * 只读权威快照算出的视图,不持有任何游戏状态。
 */

import {
  ATLAS_CELL, ATLAS_IMAGE_H, ATLAS_IMAGE_W, cellCoordsOf, cellIndexFromId,
} from '../stage/assembly_math.ts';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { ODDITY_ID_MIN, ODDITY_SUFFIX_DIGITS, disambiguateNames } from './alchemy_panel.ts';
import type { PromptAction } from '../stage/prank_target.ts';
import { TAP_MAX_MS, TAP_MAX_TRAVEL_PX } from '../net/touch_intent.ts';
import { samePhoneRestPrompt, type PhoneRestPrompt } from './phone_rest.ts';

/** 与显示的文字同一次决策所得的付费动作;只作界面意图证据,不代表服务端许可。 */
export interface GameHudOfferPrompt {
  readonly text: string;
  readonly action: Extract<PromptAction, { kind: 'offer' }>;
  readonly owner: Readonly<{ session: object; epoch: number; roomId: string; actorId: string }>;
}

/** 触屏本次实画的谈话意图；没有当前欢迎证据的预显卡仍不可发动作。 */
export interface GameHudTalkPrompt {
  readonly text: string;
  readonly npcId: string;
  readonly welcome: object | null;
}

/** The named original prank actually painted; null bag means its action is not yet current. */
export interface GameHudPrankPrompt {
  readonly text: string;
  readonly targetId: string;
  readonly toyId: number;
  readonly bag: object | null;
}

/** HUD 一帧的输入。字段缺失一律用 `null`,不编数字。 */
export interface GameHudView {
  /** 本地玩家;`null` = 权威第一帧还没到 */
  me: { name: string; level: number; hp: number; maxHp: number } | null;
  /** 当前目标(最近的生物,或玩家点选的那只);`null` = 附近没有。
   *  `selected` 为真 = 这是玩家点中的目标(WS-FND-484):名字前挂「◎ 」,让人看得出「打的是我点的那只」而不是最近的。
   *  可选字段,缺省 = 未选中,旧调用点不用改。 */
  target: { name: string; hp: number; maxHp: number; selected?: boolean } | null;
  /** 情境提示(如「按 T 与镇长说话」);空串 = 不显示 */
  prompt: string;
  /** 有验证要求的献祭:一并绘制文字和动作证据,不能将证据贴到另一条普通提示上。 */
  offerPrompt?: GameHudOfferPrompt;
  talkPrompt?: GameHudTalkPrompt;
  prankPrompt?: GameHudPrankPrompt;
  /** Only the actually rendered native bedside rest affordance. */
  restPrompt?: PhoneRestPrompt | null;
  /** Passive original altar preparation clue; never an actionable prompt. */
  originalBoboAltarRead?: string;
  /** 最近一条反馈(动作回执 / 台词);空串 = 不显示 */
  toast: string;
  /** Advances for a selected notice or actual nonempty attack receipt, never just for a redraw. */
  toastRevision?: number;
  /** 背包明细(按物品 id 升序);来自服务端的 `inventory` 帧 */
  bag: readonly { id: number; count: number }[];
  /** 背包总件数容量(0 = 还不知道) */
  bagCapacity: number;
  /** 手上选中的物品 id(0 = 没选) */
  heldItemId: number;
  /** 触屏「点地放置」模式开着(WS-FND-484):手持行补一句「点地放置中」,让人看得出下一次轻点空地会放东西而不是攻击。
   *  可选字段,缺省 = 没开,旧调用点不用改。 */
  placeMode?: boolean;
  /** The current own center's map chunk is not evidenced yet; no passability verdict. */
  footTerrainUnconfirmed?: boolean;
  /** 是否在线;离线时血条位置显示连接状态 */
  online: boolean;
  /** 离线/连接中时的那句话 */
  offlineText: string;
}

/** 飘字停留时长(毫秒)。 */
export const TOAST_MS = 3500;

/** 血量比例,夹在 [0,1];`maxHp <= 0` 视为 0(不除零)。 */
export function hpRatio(hp: number, maxHp: number): number {
  if (!(maxHp > 0) || !Number.isFinite(hp)) return 0;
  return Math.max(0, Math.min(1, hp / maxHp));
}

/**
 * 目标卡里「这是你点中的那只」的前缀(WS-FND-484)。
 * 与 `stage/nameplates.ts#MOB_PLATE_SELECTED_PREFIX` 是同一个字面量、各自定义一份:
 * `ui/` 不 import `stage/` 的运行期值(依赖边不变),两处一致由 484-1 钉住。
 */
export const TARGET_SELECTED_PREFIX = '◎ ';

/** 目标卡的名字:选中的挂前缀,没选中原样返回(与改前逐字一致)。纯函数。 */
export function targetNameOf(name: string, selected: boolean): string {
  return selected ? `${TARGET_SELECTED_PREFIX}${name}` : name;
}

/**
 * 手持行那句话:「手持:<名字>」;点放模式开着时补「(点地放置中)」,让玩家看得出下一次轻点空地会放东西而不是攻击。
 * 不在点放模式时必须与改前同一写法(WS-FND-278 钉着 `手持:` + 名字)。纯函数。
 */
export function heldLineOf(name: string, placeMode: boolean): string {
  return placeMode ? `手持:${name}(点地放置中)` : `手持:${name}`;
}

/** 仅当前已欢迎的本人整包；事件处理时也要重新读取，不能只信画面。 */
interface TouchHotbarSnapshot {
  readonly owner: GameHudOfferPrompt['owner'];
  /** Exact accepted welcome object; that can change even with the same physical seat tuple. */
  readonly welcome?: object;
  readonly bag: GameHudView['bag'];
}

function sameHotbarOwner(a: TouchHotbarSnapshot['owner'], b: TouchHotbarSnapshot['owner']): boolean {
  return a.session === b.session && a.epoch === b.epoch && a.roomId === b.roomId && a.actorId === b.actorId;
}

// These four already-supported, non-prank foods have only the original self-use action here.
const PHONE_SELF_MEAL_LABEL = {603:'吃果派',604:'喝菇汤',605:'吃海鲜',606:'吃肉排'} as const;
export type PhoneSelfMealId = keyof typeof PHONE_SELF_MEAL_LABEL;
export function isPhoneSelfMealId(itemId:number|undefined):itemId is PhoneSelfMealId {
  return itemId!==undefined&&Object.prototype.hasOwnProperty.call(PHONE_SELF_MEAL_LABEL,itemId);
}

/** One actual, selected phone-bag view, never an acknowledgement of a drink. */
export interface PhoneTeaPaint {
  readonly welcome: object;
  readonly selection: object;
  readonly bag: GameHudView['bag'];
  readonly count: number;
  readonly verify: boolean;
  /** The original tea has no tag; other selected uses have their own exact drawing. */
  readonly itemId?: 165 | 602 | 612 | PhoneSelfMealId;
  readonly reselect?: true;
  readonly dropFoot?: Readonly<{ x: number; y: number }>;
  readonly confirmDrop?: true;
}

export function samePhoneTeaPaint(a: PhoneTeaPaint | null, b: PhoneTeaPaint | null): boolean {
  return a !== null && b !== null && a.welcome === b.welcome && a.selection === b.selection &&
    a.bag === b.bag && a.count === b.count && a.verify === b.verify &&
    a.itemId === b.itemId && a.reselect === b.reselect && a.confirmDrop === b.confirmDrop &&
    a.dropFoot?.x === b.dropFoot?.x && a.dropFoot?.y === b.dropFoot?.y;
}

type TalkMiss = 'talk-changed' | 'talk-sync';

/** HUD 上玩家能点的东西。 */
export interface GameHudEvents {
  /** 情境提示卡被点(手机上它就是互动键) */
  onPrompt?: () => void;
  /** true 或谈话未发送的原因都终止分派。只传实际写进卡片的意图。 */
  onGuardedPrompt?: (offer: GameHudOfferPrompt | null, talk?: GameHudTalkPrompt | null, prank?: GameHudPrankPrompt | null) => boolean | TalkMiss;
  readPhoneRest?: () => PhoneRestPrompt | null;
  onPhoneRest?: (painted: PhoneRestPrompt) => void;
  /** 快捷栏某一格被点(传物品 id) */
  onSelectItem?: (itemId: number) => void;
  /** 只选手机快栏当前真包里的物件，不调用原点放开关。 */
  onSelectTouchItem?: (itemId: number, physicalMeal?: true) => void;
  /** 只供普通触屏宿主，未给时旧八格与点击行为不变。 */
  readTouchHotbar?: () => TouchHotbarSnapshot | null;
  readPhoneTea?: () => PhoneTeaPaint | null;
  onPhoneTea?: (painted: PhoneTeaPaint) => void;
  canPlacePhoneTea?: (rect: Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>) => boolean;
  /** 触屏互动按钮被点(传对应的键名 `e` 采集 / `f` 拾取);不给 ⇒ 不显示按钮(键盘设备) */
  onAction?: (key: 'e' | 'f') => void;
  /** 单独的「拆除」按钮，不复用采集或根据目标类型分派。仅触屏宿主提供。 */
  onDismantle?: () => void;
  /** 物品 id → 显示名(热键栏 title / 「手持:」共用);不给 ⇒ 只查内容表 */
  itemName?: (itemId: number) => string | undefined;
}

/** 快捷栏格数。 */
export const HOTBAR_SLOTS = 8;
/** 快捷栏一格的最大边长(CSS 像素);窄屏按屏宽缩小,见 `hotbarCellPx`。 */
const HOTBAR_CELL_MAX_PX = 46;
/** 快捷栏格子的最小边长:再小图标就看不清了。 */
const HOTBAR_CELL_MIN_PX = 30;
/** 快捷栏格间距 / 外框内边距+边框 / 两侧留白(CSS 像素),与下面的样式串同一份数。 */
const HOTBAR_GAP_PX = 4;
const HOTBAR_FRAME_PX = 14;
const HOTBAR_SIDE_MARGIN_PX = 12;

/**
 * 按屏宽算快捷栏一格的边长:8 格 + 7 道间距 + 外框 + 两侧留白必须塞进屏宽。
 * 390 宽的手机算出 40(固定 46 会超出 ~30px,最后一格被屏幕边缘截掉)。
 */
export function hotbarCellPx(viewportW: number): number {
  if (!Number.isFinite(viewportW) || viewportW <= 0) return HOTBAR_CELL_MAX_PX;
  const room = viewportW - 2 * HOTBAR_SIDE_MARGIN_PX - HOTBAR_FRAME_PX - (HOTBAR_SLOTS - 1) * HOTBAR_GAP_PX;
  return Math.max(HOTBAR_CELL_MIN_PX, Math.min(HOTBAR_CELL_MAX_PX, Math.floor(room / HOTBAR_SLOTS)));
}

/** 物品图标的内联样式(图集里没有这件 ⇒ 空串,格子只显示底色)。 */
export function itemIconStyle(itemId: number, px: number): string {
  const cell = cellIndexFromId(itemId);
  if (cell < 0) return '';
  const { col, row } = cellCoordsOf(cell);
  const k = px / ATLAS_CELL;
  return `background-image:url(atlas_sprites.png);background-repeat:no-repeat;`
    + `background-size:${ATLAS_IMAGE_W * k}px ${ATLAS_IMAGE_H * k}px;`
    + `background-position:-${col * px}px -${row * px}px;image-rendering:pixelated;`;
}

/**
 * 单件物品的显示名(不带区分后缀):调用方给的查名端口优先(奇物的名字只在回执里),
 * 其次内容表,都没有 ⇒ `#id`(与修前一字不差)。端口回空串 / 空白视为没有。
 * 热键栏 title / 「手持:」/ 重建签名**不直接用它**,一律走 `hotbarLabelsOf`(同名奇物要带后缀才分得开)。
 */
export function itemLabelOf(itemId: number, nameOf?: (id: number) => string | undefined): string {
  const named = nameOf?.(itemId);
  if (typeof named === 'string' && named.trim() !== '') return named;
  return ITEM_BY_ID.get(itemId)?.name ?? `#${itemId}`;
}

/**
 * 热键栏 title / 「手持:」/ 重建签名共用的显示名表(纯,不改入参):物品 id → 屏上写的名字。
 *
 * 为什么需要:炼出的奇物每件有独立 id,名字却可能相同(LLM 起名会撞),热键栏只印名字 ⇒ 玩家分不出哪格是哪件。
 * 规则复用面板的 `disambiguateNames`(`alchemy_panel.ts`,WS-FND-260 钉着):同名的奇物各写成「名字·id 尾 4 位」,
 * 名字唯一的物品、内容表物品一个字不变;所以热键栏与炼金面板里同一件奇物写法一致。
 *
 * 参与计数的是**整个背包 + 手持物**,不是只有前 `HOTBAR_SLOTS` 格:背包按 id 升序,拾取一件小 id 的无关物品会把
 * 奇物整体右移一格,若只数可见格,恰在边界上的同名那件被挤出去就会让这件的后缀凭空消失 / 出现。
 * 数整个背包 ⇒ 后缀只由「这件奇物自己的 id + 背包里是否还有同名的另一件」决定,与无关物品、与排序位置都无关
 * (代价:可见的奇物可能带着一个搭档在溢出区的后缀,那恰好也提示了「另有 N 种在包里」)。
 * 手持物不在背包里(快照错位)也参与,保证「手持:」与格子写法一致;`heldItemId <= 0`(没选)不是物品,不进表。
 * 同一个 id 出现多次按一件算(`disambiguateNames` 按 id 去重)。
 */
export function hotbarLabelsOf(
  bag: readonly { readonly id: number }[],
  heldItemId: number,
  nameOf?: (id: number) => string | undefined,
): Map<number, string> {
  const ids = [...new Set([...bag.map((b) => b.id), ...(heldItemId > 0 ? [heldItemId] : [])])];
  const shown = disambiguateNames(ids.map((id) => ({ id, name: itemLabelOf(id, nameOf) })));
  return new Map(ids.map((id, i) => [id, shown[i]!]));
}

/**
 * 热键栏格内角标的文字(纯):该格的显示名 `label`(取自 `hotbarLabelsOf` 那张表)与不带后缀的名字 `baseName`
 * 相同 ⇒ 名字唯一、没有后缀 ⇒ `null`(不画角标);不同 ⇒ 带了「·id 尾几位」后缀 ⇒ 取 `label` 的末 `ODDITY_SUFFIX_DIGITS` 位。
 *
 * 为什么存在:触屏没有 title 气泡,同名两件奇物的格子不手持时图标都只写「奇」,肉眼分不出(WS-FND-278 留下的缺口);
 * 把后缀的尾号直接画在格子里就能分开。尾号**只从 `label` 里切**、不碰 id:角标与 title / 「手持:」永远是同一张表的同一个后缀,
 * 不会另算出一份而彼此对不上。后缀被 278 的规则加长到 5 位 / 9 位(同名组里尾 4 位撞了)时仍只取末 4 位,
 * 这时两格角标可能相同,区分靠 title 与「手持:」(已知取舍,WS-FND-287 钉着)。
 * 不能靠找「·」判后缀:名字本身可以带「·」。
 */
export function hotbarBadgeOf(label: string, baseName: string): string | null {
  return label === baseName ? null : label.slice(-ODDITY_SUFFIX_DIGITS);
}

/**
 * 格内角标的样式串(纯):锚在格子**左上角**,数量角标锚在右下角(`right:2px;bottom:0`)⇒ 两者对角,
 * 4 位尾号 + 3 位数量也不会相交;图标主体在中间,左上角只盖掉图标的一角。
 * 深色小药丸 + 金色字:与数量角标(白字描边)配色不同,一眼分得出「这是尾号、那是数量」。
 * 字号随格边长缩放(30px 的窄屏格 8px、390 宽的 40px 格 11px、46px 格 12px),宽度估计 4 位数字 × 0.6em + 内边距 4px
 * 始终装得进格子内框;`line-height` 取字号本身,保证到数量角标上沿之前收住。
 * `pointer-events:none`:角标不吞点击,按在它上面仍落到格子上(选中的是这一格的物品)。
 */
export function hotbarBadgeStyle(cellPx: number): string {
  const font = Math.floor(cellPx * 0.28);
  return `position:absolute;left:1px;top:0;padding:0 2px;font-size:${font}px;line-height:${font}px;font-weight:800;`
    + 'color:#ffd166;background:rgba(62,39,35,.88);border-radius:4px;white-space:nowrap;pointer-events:none;';
}

/**
 * 图集外的物品在格子里的兜底:居中一个字 + 一块主色底(修前这类格子只剩半透明底色,看上去是空格)。
 * 图集里有 ⇒ `null`(老图标一点不变);奇物 ⇒ 「奇」;其余 ⇒ 名字首字,没有名字(`#id`)⇒ 「?」。
 */
export function iconFallback(itemId: number, label: string, px: number): { text: string; style: string } | null {
  if (cellIndexFromId(itemId) >= 0) return null;
  const first = label.startsWith('#') ? undefined : Array.from(label.trim())[0];
  const text = itemId >= ODDITY_ID_MIN ? '奇' : (first ?? '?');
  const font = Math.max(14, Math.round(px * 0.55));
  return {
    text,
    style: 'display:flex;align-items:center;justify-content:center;box-sizing:border-box;'
      + `font-size:${font}px;font-weight:800;color:#3e2723;background:#f6d9a8;border-radius:6px;`,
  };
}

export interface GameHud {
  mount: (root: HTMLElement, events?: GameHudEvents) => void;
  /** 这个屏幕点是不是落在提示卡上(给「UI 先于摇杆/攻击」的互斥判定用)。 */
  hitAt: (x: number, y: number) => boolean;
  update: (view: GameHudView, nowMs: number) => void;
  /** Remove the temporary physical hotbar key observers when the ordinary HUD is torn down. */
  disposeTouchHotbarKeys: () => void;
}

const S_ROOT = 'position:fixed;inset:0;pointer-events:none;z-index:20;'
  + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans SC',sans-serif;color:#fff8ec;";
const S_CARD = 'position:absolute;background:rgba(62,39,35,.82);border:2px solid #f6d9a8;'
  + 'border-radius:14px;padding:8px 12px;box-shadow:0 3px 0 rgba(62,39,35,.5);';
/** 文字卡两行封顶:2×18 行高 + 内边距 16 + 边框 4 = 56px;版面判据 WS-FND-226 按这个最坏高度量。 */
const S_TEXT_CAP = 'max-height:56px;overflow:hidden;line-height:18px;';
/** 卡里装文字的一层,不带内边距,正好裁在两行处。只靠卡本身的 `overflow:hidden` 会裁在内边距外沿,第 3 行从下内边距露半截。 */
const S_TEXT_LINES = 'max-height:36px;overflow:hidden;';
const S_BAR = 'height:12px;border-radius:6px;background:rgba(0,0,0,.35);overflow:hidden;margin-top:5px;';

type PhoneTeaExposure = { readonly paint: PhoneTeaPaint };
type PhoneRestExposure = { readonly prompt: PhoneRestPrompt };

type PhoneTeaElements = {
  card: HTMLElement; content: HTMLElement; healthText: HTMLElement; button: HTMLDivElement; verify: HTMLElement;
};

export function createGameHud(): GameHud {
  let els: {
    meName: HTMLElement; meFill: HTMLElement; meText: HTMLElement; meMap: HTMLElement;
    target: HTMLElement; targetName: HTMLElement; targetFill: HTMLElement;
    prompt: HTMLElement; altarRead: HTMLElement; toast: HTMLElement;
    promptLine: HTMLElement; altarLine: HTMLElement; toastLine: HTMLElement;
    hotbar: HTMLElement; bagText: HTMLElement; heldText: HTMLElement; pageButton: HTMLButtonElement | null;
    actionBtns: HTMLElement[];
    tea: PhoneTeaElements | null;
  } | null = null;
  let hotbarSig = '';
  let hotbarPage = 0;
  let paintedPage = 0;
  let paintedHotbar: TouchHotbarSnapshot | null = null;
  let readTouchHotbar: GameHudEvents['readTouchHotbar'];
  let onSelect: GameHudEvents['onSelectItem'];
  let onSelectTouch: GameHudEvents['onSelectTouchItem'];
  const currentPaintedHotbar = (): TouchHotbarSnapshot | null => {
    const live = readTouchHotbar?.();
    return live != null && paintedHotbar !== null && hotbarPage === paintedPage &&
      sameHotbarOwner(live.owner, paintedHotbar.owner) && live.welcome === paintedHotbar.welcome &&
      live.bag === paintedHotbar.bag ? live : null;
  };
  let readPhoneTea: GameHudEvents['readPhoneTea'];
  let canPlacePhoneTea: GameHudEvents['canPlacePhoneTea'];
  // Object identity belongs to one drawing only, even if the same tea is shown again later.
  let teaExposure: PhoneTeaExposure | null = null;
  const teaFits = (tea: PhoneTeaElements): boolean => {
    const rect = tea.button.getBoundingClientRect(), card = tea.card.getBoundingClientRect();
    // Preserve the full HP readout: 24px padding plus the new 46px column.
    return tea.card.clientWidth >= 130 && tea.healthText.offsetWidth <= tea.card.clientWidth - 70 &&
      rect.width >= 44 && rect.height >= 44 &&
      canPlacePhoneTea?.({ left: rect.left, right: rect.right, top: card.top, bottom: card.bottom }) === true;
  };
  const currentTeaExposure = (): PhoneTeaExposure | null => {
    const ui = els?.tea, exposure = teaExposure;
    return !keysDisposed && ui != null && exposure !== null && !exposure.paint.verify &&
      ui.button.isConnected && ui.button.parentNode === ui.card && ui.button.style.visibility === 'visible' &&
      samePhoneTeaPaint(exposure.paint, readPhoneTea?.() ?? null) && teaFits(ui) ? exposure : null;
  };
  let nameOf: ((itemId: number) => string | undefined) | undefined;
  let lastToast = '';
  let lastToastRevision = 0;
  let toastUntil = 0;
  let paintedOffer: GameHudOfferPrompt | null = null;
  let paintedTalk: GameHudTalkPrompt | null = null;
  let missedTalk: TalkMiss | null = null;
  let paintedPrank: GameHudPrankPrompt | null = null;
  let paintedRest: PhoneRestExposure | null = null;

  type PageKey = 'Space:0' | 'Enter:0' | 'NumpadEnter:3';
  /** Null welcome means the button swallowed a real first down but never admitted its action. */
  type PagePress = { readonly button: HTMLButtonElement; readonly welcome: object | null; retired: boolean };
  const pagePresses = new Map<PageKey, PagePress>();
  let keyDocument: Document | null = null;
  let keysDisposed = false;
  const pageKey = (ev: KeyboardEvent): PageKey | null => {
    if (!ev.isTrusted) return null;
    if (ev.code === 'Space' && ev.location === 0) return 'Space:0';
    if (ev.code === 'Enter' && ev.location === 0) return 'Enter:0';
    if (ev.code === 'NumpadEnter' && ev.location === 3) return 'NumpadEnter:3';
    return null;
  };
  const pagePressMoved = (press: PagePress, ev: KeyboardEvent, welcome: object | undefined): boolean =>
    press.retired || ev.target !== press.button || press.button !== els?.pageButton || !press.button.isConnected ||
    press.button.ownerDocument.activeElement !== press.button ||
    (welcome !== undefined && welcome !== press.welcome);
  const retirePagePresses = (button?: HTMLButtonElement): void => {
    for (const press of pagePresses.values()) {
      if (button === undefined || button === press.button) press.retired = true;
    }
  };
  const onPageWindowBlur = (): void => { retirePagePresses(); };
  const stopPageKeyObservers = (): void => {
    const doc = keyDocument;
    keyDocument = null;
    if (doc === null) return;
    doc.removeEventListener('keydown', onHeldPageKeyDown, true);
    doc.removeEventListener('keyup', onHeldPageKeyUp, true);
    doc.defaultView?.removeEventListener('blur', onPageWindowBlur);
  };
  function onHeldPageKeyDown(ev: KeyboardEvent): void {
    const key = pageKey(ev);
    if (key === null) return;
    const press = pagePresses.get(key);
    if (press === undefined) return;
    if (!ev.repeat) {
      // A true new down supersedes the old hold; it is not evidence that we received its keyup.
      pagePresses.delete(key);
      if (pagePresses.size === 0) stopPageKeyObservers();
      return;
    }
    const welcome = readTouchHotbar?.()?.welcome;
    const moved = pagePressMoved(press, ev, welcome);
    if (!moved && welcome === press.welcome && press.button.style.display !== 'none') return;
    if (moved) press.retired = true;
    // Only this redirected or no-longer-admitted repeat: no browser activation or world key handler.
    ev.preventDefault();
    ev.stopPropagation();
  }
  function onHeldPageKeyUp(ev: KeyboardEvent): void {
    const key = pageKey(ev);
    if (key === null) return;
    const press = pagePresses.get(key);
    if (press === undefined) return;
    // Native Space release can click its new, already-active target. Cancel only that stale default,
    // not propagation; other consumers may still observe the real release.
    if (key === 'Space:0' && ev.key === ' ' && pagePressMoved(press, ev, readTouchHotbar?.()?.welcome)) {
      ev.preventDefault();
    }
    pagePresses.delete(key);
    if (pagePresses.size === 0) stopPageKeyObservers();
  }

  function mountPageButton(bar: HTMLElement): HTMLButtonElement {
    // Same native keyboard/AT activation and same bottom row as the original page control.
    const doc = bar.ownerDocument;
    const b = doc.createElement('button');
    b.type = 'button';
    b.id = 'gh_hotbar_page';
    b.style.cssText = 'display:none;min-height:24px;padding:0 8px;border:1px solid #f6d9a8;'
      + 'border-radius:8px;background:rgba(62,39,35,.82);color:#fff8ec;font:inherit;font-size:12px;'
      + 'white-space:nowrap;cursor:pointer;pointer-events:auto;touch-action:manipulation;';
    b.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
    const keepActivationLocal = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Enter' && ev.key !== ' ' && ev.code !== 'Space') return;
      ev.stopPropagation();
      if (keysDisposed || ev.type !== 'keydown' || ev.repeat || ev.defaultPrevented || ev.isComposing || ev.target !== b ||
          doc.activeElement !== b || b !== els?.pageButton || !b.isConnected || b.parentNode !== bar ||
          b.style.display === 'none') return;
      const key = pageKey(ev), painted = paintedHotbar;
      if (key === null || (key === 'Space:0' ? ev.key !== ' ' : ev.key !== 'Enter') ||
          painted?.welcome === undefined || painted.bag.length <= HOTBAR_SLOTS) return;
      const live = currentPaintedHotbar();
      const admitted = live?.welcome !== undefined && live.bag.length > HOTBAR_SLOTS ? live.welcome : null;
      // The old button swallowed this physical down even if a fresh pack or welcome invalidated its paint.
      // Record only its cleanup in that gap; don't arm a native click now or at release after repaint.
      if (admitted === null) ev.preventDefault();
      pagePresses.set(key, { button: b, welcome: admitted, retired: admitted === null });
      if (keyDocument !== null) return;
      // Only while physical keys genuinely started on a focused, previously painted phone button are outstanding.
      keyDocument = doc;
      doc.addEventListener('keydown', onHeldPageKeyDown, true);
      doc.addEventListener('keyup', onHeldPageKeyUp, true);
      doc.defaultView?.addEventListener('blur', onPageWindowBlur);
    };
    b.addEventListener('keydown', keepActivationLocal);
    b.addEventListener('keyup', keepActivationLocal);
    b.addEventListener('blur', () => { retirePagePresses(b); });
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (b !== els?.pageButton || !b.isConnected || b.parentNode !== bar || b.style.display === 'none') return;
      const live = currentPaintedHotbar();
      if (live === null) return;
      const pages = Math.ceil(live.bag.length / HOTBAR_SLOTS);
      if (pages > 1) hotbarPage = (paintedPage + 1) % pages;
    });
    bar.appendChild(b);
    return b;
  }

  function mountPhoneTea(card: HTMLElement, content: HTMLElement, healthText: HTMLElement,
    drink: NonNullable<GameHudEvents['onPhoneTea']>): PhoneTeaElements {
    const doc = card.ownerDocument;
    const box = 'position:absolute;right:6px;top:50%;transform:translateY(-50%);width:44px;height:44px;visibility:hidden;';
    // Match the existing touch-only gather and pickup controls, not the native keyboard pagers.
    const button = doc.createElement('div');
    button.id = 'gh_drink_tea';
    button.setAttribute('role', 'button');
    button.setAttribute('aria-label', '饮用暖心甜莓果茶');
    button.textContent = '喝茶';
    button.style.cssText = box + 'display:grid;place-items:center;border:2px solid #f6d9a8;border-radius:9px;'
      + 'background:#3e2723;color:#fff8ec;font:700 13px system-ui,sans-serif;pointer-events:auto;touch-action:none;';
    const verify = doc.createElement('div');
    verify.style.cssText = box + 'display:grid;place-items:center;text-align:center;font:700 12px/14px system-ui,sans-serif;';
    verify.setAttribute('role', 'status');
    verify.setAttribute('aria-label', '饮用结果未确认，请核对当前背包和血条');
    verify.textContent = '核对背包';
    card.appendChild(button);
    card.appendChild(verify);

    type TeaTouch = { readonly pointer: number; readonly exposure: PhoneTeaExposure };
    let touch: TeaTouch | null = null;
    const inside = (ev: PointerEvent): boolean => {
      const rect = button.getBoundingClientRect();
      return ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom;
    };
    button.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.isTrusted || !ev.isPrimary || ev.button !== 0 || (ev.pointerType !== 'touch' && ev.pointerType !== 'pen')) return;
      const exposure = currentTeaExposure();
      touch = exposure === null ? null : { pointer: ev.pointerId, exposure };
    });
    const cancel = (ev: PointerEvent): void => { if (touch?.pointer === ev.pointerId) touch = null; };
    button.addEventListener('pointercancel', cancel);
    button.addEventListener('lostpointercapture', cancel);
    button.addEventListener('pointermove', (ev) => {
      if (touch !== null && touch.pointer === ev.pointerId && (!inside(ev) || touch.exposure !== currentTeaExposure())) cancel(ev);
    });
    button.addEventListener('pointerleave', cancel);
    button.addEventListener('pointerup', (ev) => {
      const pressed = touch;
      if (pressed === null || pressed.pointer !== ev.pointerId) return;
      touch = null;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.isTrusted && ev.isPrimary && inside(ev) && pressed.exposure === currentTeaExposure()) {
        drink(pressed.exposure.paint);
      }
    });
    return { card, content, healthText, button, verify };
  }

  return {
    mount(root, events): void {
      if (els !== null) return;
      const doc = root.ownerDocument;
      const mk = (css: string, parent: HTMLElement): HTMLElement => {
        const e = doc.createElement('div');
        e.style.cssText = css;
        parent.appendChild(e);
        return e;
      };
      const layer = mk(S_ROOT, root);
      layer.id = 'gamehud';

      const me = mk(`${S_CARD}top:10px;left:10px;width:min(46vw,220px);`, layer);
      me.id = 'gh_me';
      readPhoneTea = events?.readPhoneTea;
      canPlacePhoneTea = events?.canPlacePhoneTea;
      const drink = events?.onPhoneTea;
      const teaMount = readPhoneTea !== undefined && canPlacePhoneTea !== undefined && drink !== undefined ? drink : null;
      const meContent = teaMount === null ? me : mk('', me);
      const meName = mk('font-size:14px;font-weight:700;', meContent);
      const meBar = mk(S_BAR + 'position:relative;', meContent);
      const meFill = mk('height:100%;background:#ff7a7a;border-radius:6px;width:0;', meBar);
      // Reuse the existing bar's footprint without changing the HP readout,
      // touch drink sizing or any hit target. This only overlays small text.
      const meMap = mk('position:absolute;inset:0;text-align:center;font:700 10px/12px system-ui,sans-serif;'
        + 'color:#fff8ec;text-shadow:0 1px 2px #3e2723,0 0 2px #3e2723;pointer-events:none;'
        + 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', meBar);
      meMap.setAttribute('role','status');
      const meText = mk('font-size:12px;margin-top:3px;opacity:.9;' + (teaMount === null ? '' : 'width:max-content;white-space:nowrap;'), meContent);
      const tea = teaMount === null ? null : mountPhoneTea(me, meContent, meText, teaMount);

      const target = mk(`${S_CARD}top:10px;left:50%;transform:translateX(-50%);width:min(40vw,240px);`
        + 'text-align:center;display:none;', layer);
      target.id = 'gh_target';
      const targetName = mk('font-size:13px;font-weight:700;', target);
      const targetFill = mk('height:100%;background:#ffb347;border-radius:6px;width:0;', mk(S_BAR, target));

      /* ★ WS-FND-226 版面分工(手机上这几张卡此前互相压、也压按钮):
         - 飘字条(NPC 台词最长约 42 字)要整行宽 ⇒ 放在两列圆钮的**上方**(bottom:244 = 钮列顶边 236 + 8),
           `width:max-content` 才会按 max-width 折行(`left:50%` 的收缩宽度只有半屏,修前就是这样被压成 195px 宽的);
         - 提示卡很短 ⇒ 靠左放在圆钮列**左边的带**里(右缘离圆钮 8px),与飘字条、合成飘字上下叠开;
         三张卡都两行封顶并裁掉多余(S_TEXT_CAP),内容再长也涨不到压住别的东西。
         横屏的挪位在 `client/index.html` 的 `(pointer: coarse) and (min-width: 641px)` 段。 */
      const toast = mk(`${S_CARD}${S_TEXT_CAP}bottom:244px;left:50%;transform:translateX(-50%);`
        + 'width:max-content;max-width:92vw;font-size:13px;text-align:center;display:none;', layer);
      const prompt = mk(`${S_CARD}${S_TEXT_CAP}bottom:124px;left:calc(8px + env(safe-area-inset-left,0px));`
        + 'max-width:calc(100vw - 148px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));'
        + 'font-size:14px;font-weight:700;text-align:center;background:rgba(255,248,236,.94);'
        + 'color:#3e2723;border-color:#3e2723;display:none;', layer);

      // Share the old prompt's reserved position only while that prompt is empty.
      // This is a separate read-only element, never registered as a prompt action.
      const altarRead = mk(`${S_CARD}${S_TEXT_CAP}bottom:124px;left:calc(8px + env(safe-area-inset-left,0px));`
        + 'max-width:calc(100vw - 148px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));'
        + 'font-size:13px;text-align:center;white-space:pre-line;pointer-events:auto;cursor:default;display:none;', layer);
      altarRead.id = 'gh_bobo_altar_read';
      altarRead.setAttribute('role', 'status');
      altarRead.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
      altarRead.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
      // Do not suppress pointerup/move: an existing joystick that started outside must finish normally.
      toast.id = 'gh_toast';
      prompt.id = 'gh_prompt';
      const toastLine = mk(S_TEXT_LINES, toast);
      const promptLine = mk(S_TEXT_LINES, prompt);
      const altarLine = mk(S_TEXT_LINES, altarRead);
      prompt.style.pointerEvents = 'auto';
      prompt.style.cursor = 'pointer';
      const restLabel = (rest: PhoneRestPrompt): string => rest.waiting ? '休息待确认' : '床边休息';
      const sameRestExposure = (ev: PointerEvent) => {
        const shown = paintedRest;
        if (keysDisposed || shown === null || shown.prompt.waiting || !prompt.isConnected ||
            prompt.style.display === 'none' || prompt.textContent !== restLabel(shown.prompt) ||
            !samePhoneRestPrompt(shown.prompt, events?.readPhoneRest?.() ?? null)) return null;
        const rect = prompt.getBoundingClientRect(), viewport = prompt.ownerDocument.defaultView;
        return viewport !== null && rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.top >= 0 &&
          rect.right <= viewport.innerWidth && rect.bottom <= viewport.innerHeight &&
          ev.clientX >= rect.left && ev.clientX <= rect.right &&
          ev.clientY >= rect.top && ev.clientY <= rect.bottom ? shown : null;
      };
      type RestPress = { pointer: number; type: string; shown: PhoneRestExposure; x: number; y: number; at: number };
      let restPress: RestPress | null = null;
      const cancelRest = (ev: PointerEvent) => {
        if (restPress?.pointer === ev.pointerId) restPress = null;
      };
      const restMoved = (ev: PointerEvent, p: RestPress) =>
        Math.hypot(ev.clientX - p.x, ev.clientY - p.y) > TAP_MAX_TRAVEL_PX;
      prompt.addEventListener('pointercancel', cancelRest);
      prompt.addEventListener('lostpointercapture', cancelRest);
      prompt.addEventListener('pointerleave', cancelRest);
      prompt.addEventListener('pointermove', (ev) => {
        const p = restPress;
        if (p !== null && p.pointer === ev.pointerId && (restMoved(ev, p) || sameRestExposure(ev) !== p.shown)) cancelRest(ev);
      });
      prompt.addEventListener('pointerup', (ev) => {
        const p = restPress;
        if (p === null || p.pointer !== ev.pointerId) return;
        restPress = null;
        ev.preventDefault();
        ev.stopPropagation();
        const ms = ev.timeStamp - p.at;
        if (ev.isTrusted && ev.isPrimary && ev.button === 0 && ev.pointerType === p.type &&
            ms >= 0 && ms <= TAP_MAX_MS && !restMoved(ev, p) && sameRestExposure(ev) === p.shown) {
          events?.onPhoneRest?.(p.shown.prompt);
        }
      });
      prompt.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        if (paintedRest !== null) {
          ev.stopPropagation();
          if (!ev.isTrusted || !ev.isPrimary || ev.button !== 0 ||
              (ev.pointerType !== 'touch' && ev.pointerType !== 'pen')) return;
          const shown = sameRestExposure(ev);
          restPress = shown === null ? null : { pointer: ev.pointerId, type: ev.pointerType,
            shown, x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
          return; // A stale bedside card never falls through to talk, pickup, an offering or a prank.
        }
        const visible = prompt.isConnected && prompt.style.display !== 'none';
        const shown = visible && paintedOffer?.text === prompt.textContent ? paintedOffer : null;
        const talk = visible && paintedTalk?.text === prompt.textContent ? paintedTalk : null;
        const prank = visible && paintedPrank?.text === prompt.textContent ? paintedPrank : null;
        if (paintedPrank !== null && prank === null) return;
        // A second touch still has button 0; only auxiliary mouse/pen buttons are not talk gestures.
        if (paintedTalk !== null && (ev.pointerType === 'mouse' || ev.pointerType === 'pen') && ev.button > 0) {
          ev.stopPropagation();
          return;
        }
        if (paintedTalk !== null && talk === null) {
          if (visible) missedTalk = 'talk-changed';
          return;
        }
        if (prank !== null) {
          events?.onGuardedPrompt?.(shown, talk, prank);
          return; // No unguarded fallback from the old named prank card.
        }
        const result = events?.onGuardedPrompt?.(shown, talk);
        if (result === 'talk-sync' || result === 'talk-changed') {
          missedTalk = result;
          return;
        }
        if (result !== true) events?.onPrompt?.();
      });
      onSelect = events?.onSelectItem;
      nameOf = events?.itemName;

      /* 快捷栏:默认前 8 种。触屏有已同步整包时，才能翻到其余物品。 */
      const bar = mk('position:absolute;bottom:8px;left:50%;transform:translateX(-50%);'
        + 'display:flex;flex-direction:column;align-items:center;gap:3px;pointer-events:auto;', layer);
      bar.id = 'gh_hotbar';
      const heldText = mk('font-size:12px;font-weight:700;text-shadow:0 1px 2px #3e2723,0 0 4px #3e2723;', bar);
      const hotbar = mk(`display:flex;gap:${HOTBAR_GAP_PX}px;padding:5px;border-radius:12px;`
        + 'background:rgba(62,39,35,.82);border:2px solid #f6d9a8;', bar);
      const bagText = mk('font-size:11px;opacity:.9;text-shadow:0 1px 2px #3e2723;', bar);
      onSelectTouch = events?.onSelectTouchItem;
      readTouchHotbar = onSelect === undefined && onSelectTouch === undefined ? undefined : events?.readTouchHotbar;
      // 与原背包计数共用底行，不拿掉任一物品格；宽触屏的父容器禁止 pointer-events。
      const pageButton = readTouchHotbar === undefined ? null : mountPageButton(bar);

      /* 采集与拾取保留自己的按键槽；旧槽 e 的触屏回调是采集，不是键盘拆除。 */
      const actionBtns: HTMLElement[] = [];
      const onAction = events?.onAction;
      if (onAction !== undefined) {
        const defs: readonly { key: 'e' | 'f'; text: string; bottom: number }[] = [
          { key: 'e', text: '采集', bottom: 116 },
          { key: 'f', text: '拾取', bottom: 180 },
        ];
        for (const d of defs) {
          const b = mk(`position:absolute;right:12px;bottom:${d.bottom}px;width:56px;height:56px;`
            + 'border-radius:50%;display:flex;align-items:center;justify-content:center;'
            + 'font-size:15px;font-weight:800;background:rgba(255,248,236,.94);color:#3e2723;'
            + 'border:3px solid #3e2723;box-shadow:0 3px 0 rgba(62,39,35,.5);'
            + 'pointer-events:auto;cursor:pointer;-webkit-user-select:none;user-select:none;', layer);
          b.textContent = d.text;
          b.setAttribute('role', 'button');
          b.setAttribute('aria-label', d.text);
          b.dataset.actionKey = d.key;
          b.addEventListener('pointerdown', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            // A second finger is still a valid gather contact.
            if (d.key === 'e' && (ev.pointerType === 'mouse' || ev.pointerType === 'pen') && ev.button > 0) return;
            onAction(d.key);
          });
          actionBtns.push(b);
        }
      }

      const onDismantle = events?.onDismantle;
      if (onDismantle !== undefined) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.id = 'gh_dismantle';
        b.textContent = '拆除';
        b.dataset.actionKey = 'dismantle';
        b.setAttribute('aria-label', '拆除面前那格');
        b.style.cssText = 'position:absolute;right:calc(12px + env(safe-area-inset-right,0px));'
          + 'bottom:calc(244px + env(safe-area-inset-bottom,0px));width:48px;height:48px;'
          + 'border-radius:50%;font-family:inherit;font-size:15px;font-weight:800;color:#3e2723;background:rgba(255,248,236,.94);'
          + 'border:3px solid #3e2723;box-shadow:0 3px 0 rgba(62,39,35,.5);'
          + 'pointer-events:auto;cursor:pointer;touch-action:manipulation;';
        // 竖窄屏在拆除左侧留 8px，不让文字卡盖钮；宽屏的旧文字布局由 index.html 保持。
        toast.style.left = 'calc(8px + env(safe-area-inset-left,0px))';
        toast.style.transform = 'none';
        toast.style.maxWidth = 'min(92vw, calc(100vw - 76px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)))';
        b.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
        b.addEventListener('keydown', (ev) => {
          // 保留原生按钮键盘/读屏激活，但不要把同一次空格冒泡成全局攻击。
          if (ev.key === ' ' || ev.code === 'Space' || ev.key === 'Enter') ev.stopPropagation();
        });
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (b.isConnected && b.parentNode === layer && layer.parentNode === root) onDismantle();
        });
        layer.appendChild(b);
        actionBtns.push(b);
      }

      els = { meName, meFill, meText, meMap, target, targetName, targetFill, prompt, altarRead, toast, promptLine, altarLine, toastLine, hotbar, bagText, heldText, pageButton, actionBtns, tea };
    },

    hitAt(x, y): boolean {
      if (els === null) return false;
      const inside = (el: HTMLElement): boolean => {
        const r = el.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      };
      return (els.prompt.style.display !== 'none' && inside(els.prompt))
        || (els.altarRead.style.display !== 'none' && inside(els.altarRead)) || inside(els.hotbar)
        || (els.pageButton !== null && els.pageButton.style.display !== 'none' && inside(els.pageButton))
        || (els.tea !== null && els.tea.button.style.visibility === 'visible' && inside(els.tea.button))
        || els.actionBtns.some(inside);
    },

    update(view, nowMs): void {
      if (els === null) return;
      if (view.me === null || !view.online) {
        els.meName.textContent = view.online ? '进入世界中…' : view.offlineText;
        els.meFill.style.width = '0';
        els.meText.textContent = '';
      } else {
        els.meName.textContent = `Lv.${view.me.level} ${view.me.name}`;
        els.meFill.style.width = `${(hpRatio(view.me.hp, view.me.maxHp) * 100).toFixed(1)}%`;
        els.meText.textContent = `${Math.max(0, Math.round(view.me.hp))} / ${Math.round(view.me.maxHp)}`;
      }

      const mapText = view.online && view.me !== null && view.footTerrainUnconfirmed === true ? '脚下地图待核' : '';
      if (els.meMap.textContent !== mapText) {
        els.meMap.textContent = mapText;
        if (mapText !== '') els.meMap.setAttribute('aria-label','脚下地图尚未证实，画面可能保留旧图；这不是通行判定。');
        else els.meMap.removeAttribute('aria-label');
      }

      if (els.tea !== null) {
        const tea = els.tea;
        const live = view.online && view.me !== null && !keysDisposed ? readPhoneTea?.() ?? null : null;
        const next = live !== null && teaFits(tea) ? live : null;
        // Retiring a drawing always destroys its identity, including a temporary hide with the same bag.
        if (next === null) teaExposure = null;
        else if (!samePhoneTeaPaint(teaExposure?.paint ?? null, next)) teaExposure = { paint: next };
        const toast = next?.itemId === 602, mint = next?.itemId === 612, bottle = next?.itemId === 165;
        const selectedMeal = next?.itemId;
        const mealId = isPhoneSelfMealId(selectedMeal) ? selectedMeal : undefined;
        const confirming = next?.confirmDrop === true;
        const useText = mealId === undefined
          ? (bottle ? confirming ? '确认放' : '放空瓶' : mint ? '喝薄荷' : toast ? '吃吐司' : '喝茶')
          : PHONE_SELF_MEAL_LABEL[mealId];
        if (tea.button.textContent !== useText) {
          tea.button.textContent = useText;
          tea.button.setAttribute('aria-label', mealId !== undefined
            ? ('食用' + (nameOf?.(mealId) ?? '所选料理'))
            : bottle
            ? confirming ? '把一个空瓶放到脚下，其他玩家也能捡' : '准备在脚下放一个空瓶'
            : mint ? '饮用冰爽薄荷净化饮' : toast ? '食用黄金麦香厚吐司' : '饮用暖心甜莓果茶');
        }
        const reselect = next?.reselect === true;
        const verifyText = mealId !== undefined ? reselect ? '重选料理' : '核对料理'
          : bottle ? reselect ? '重选空瓶' : '核对空瓶'
          : mint ? reselect ? '重选薄荷' : '核对薄荷'
            : toast ? reselect ? '重选吐司' : '查包或重连' : '核对背包';
        if (tea.verify.textContent !== verifyText) {
          tea.verify.textContent = verifyText;
          tea.verify.setAttribute('aria-label', mealId !== undefined
            ? reselect ? '背包数量已变化；如要再用，请重新选择同种料理'
              : '食用结果未确认，请核对当前背包'
            : bottle
            ? reselect ? '背包数量已变化；如要再放一个，请从当前背包重新选择空瓶'
              : '放空瓶的结果未确认，请核对当前背包或脚下'
            : mint
            ? reselect ? '背包数量已变化；如要再喝一份，请从当前背包重新选择薄荷净化饮'
              : '薄荷净化饮的结果未确认，请核对当前背包；仍不明时可重连后再确认'
            : !toast ? '饮用结果未确认，请核对当前背包和血条'
              : reselect ? '背包数量已变化；如要再吃一份，请从当前背包重新选择吐司'
                : '食用结果未确认，请核对当前背包；仍不明时可重连后再确认');
        }
        tea.button.style.visibility = next !== null && !next.verify ? 'visible' : 'hidden';
        tea.verify.style.visibility = next?.verify === true ? 'visible' : 'hidden';
        tea.content.style.marginRight = next !== null ? '46px' : '';
        els.meName.style.whiteSpace = next !== null ? 'nowrap' : '';
        els.meName.style.overflow = next !== null ? 'hidden' : '';
        els.meName.style.textOverflow = next !== null ? 'ellipsis' : '';
      }

      if (view.target === null) {
        els.target.style.display = 'none';
      } else {
        els.target.style.display = 'block';
        els.targetName.textContent = targetNameOf(view.target.name, view.target.selected === true);
        els.targetFill.style.width = `${(hpRatio(view.target.hp, view.target.maxHp) * 100).toFixed(1)}%`;
      }

      /* 快捷栏只在内容变了的时候重建(每帧重建会吞掉点击)。 */
      const cellPx = hotbarCellPx(els.hotbar.ownerDocument.defaultView?.innerWidth ?? 0);
      const liveHotbar = view.online ? readTouchHotbar?.() : undefined;
      const currentHotbar = liveHotbar != null && liveHotbar.bag === view.bag ? liveHotbar : null;
      const welcomeChanged = currentHotbar?.welcome !== paintedHotbar?.welcome;
      if (welcomeChanged || currentHotbar === null || paintedHotbar === null ||
          !sameHotbarOwner(currentHotbar.owner, paintedHotbar.owner)) hotbarPage = 0;
      if (els.pageButton !== null) {
        // Losing the last extra page must not leak a held Space by hiding a focused native button.
        const losingPage = els.pageButton.style.display !== 'none' &&
          (currentHotbar === null || currentHotbar.bag.length <= HOTBAR_SLOTS);
        if (welcomeChanged || losingPage) {
          const parent = els.pageButton.parentElement;
          if (parent !== null) {
            retirePagePresses(els.pageButton);
            els.pageButton.remove();
            els.pageButton = mountPageButton(parent);
          }
        }
      }
      const bagReady = readTouchHotbar === undefined || currentHotbar !== null;
      const bag = bagReady ? view.bag : [];
      const pages = Math.max(1, Math.ceil(bag.length / HOTBAR_SLOTS));
      paintedPage = hotbarPage = Math.min(hotbarPage, pages - 1);
      // 内容相同可复用节点，但点击证据始终更新到实际用于本帧的整包。
      paintedHotbar = currentHotbar;
      /* 名字也进签名:奇物的名字只在回执里,回执可能晚于背包帧到 ⇒ 名字变了要重建(否则 title / 「手持:」停在旧名字上)。
         签名里写的是带后缀的显示名,且覆盖整个背包(不止可见 8 格):后缀由整包里的同名关系决定,
         溢出区的某件改名 / 到齐会改变可见奇物的后缀,签名不看它就会停在旧后缀上。 */
      const shownNames = hotbarLabelsOf(bag, bagReady ? view.heldItemId : 0, nameOf);
      const labels = [...shownNames.values()].join(',');
      const touchPageSig = readTouchHotbar === undefined ? '' : `|${bagReady}|${view.online}|${paintedPage}`;
      const sig = `${cellPx}|${view.heldItemId}|${view.bagCapacity}|${bag.map((b) => `${b.id}x${b.count}`).join(',')}|${labels}${touchPageSig}`;
      if (sig !== hotbarSig || welcomeChanged) {
        hotbarSig = sig;
        const doc = els.hotbar.ownerDocument;
        els.hotbar.textContent = '';
        for (let i = 0; i < HOTBAR_SLOTS; i += 1) {
          const index = paintedPage * HOTBAR_SLOTS + i;
          const it = bag[index];
          const cell = doc.createElement('div');
          const on = it !== undefined && it.id === view.heldItemId;
          cell.style.cssText = `position:relative;width:${cellPx}px;height:${cellPx}px;`
            + `border-radius:8px;background:rgba(255,248,236,${on ? '.95' : '.16'});`
            + `border:2px solid ${on ? '#ffd166' : 'rgba(246,217,168,.45)'};`
            + (on ? 'box-shadow:0 0 0 2px #3e2723;' : '') + (it === undefined ? '' : 'cursor:pointer;');
          if (it !== undefined) {
            const icon = doc.createElement('div');
            const label = shownNames.get(it.id)!;
            const fb = iconFallback(it.id, label, cellPx - 4);
            icon.style.cssText = `position:absolute;inset:0;${fb === null ? itemIconStyle(it.id, cellPx - 4) : fb.style}`;
            if (fb !== null) icon.textContent = fb.text;
            cell.appendChild(icon);
            if (it.count > 1) {
              const n = doc.createElement('div');
              n.textContent = String(it.count);
              n.style.cssText = 'position:absolute;right:2px;bottom:0;font-size:12px;font-weight:800;'
                + 'color:#fff;text-shadow:0 1px 0 #3e2723,1px 0 0 #3e2723,-1px 0 0 #3e2723,0 -1px 0 #3e2723;';
              cell.appendChild(n);
            }
            /* 同名奇物的尾号角标:文字只从 label(hotbarLabelsOf 那张表)里切,名字唯一的格子不加节点(DOM 与改前逐字相同)。 */
            const badgeText = hotbarBadgeOf(label, itemLabelOf(it.id, nameOf));
            if (badgeText !== null) {
              const badge = doc.createElement('div');
              badge.dataset.hotbarBadge = '';
              badge.textContent = badgeText;
              badge.style.cssText = hotbarBadgeStyle(cellPx);
              cell.appendChild(badge);
            }
            cell.title = label;
            const id = it.id;
            cell.addEventListener('pointerdown', (ev) => {
              ev.preventDefault();
              if (readTouchHotbar === undefined) { onSelect?.(id); return; }
              if (!cell.isConnected || cell.parentNode !== els?.hotbar) return;
              const live = currentPaintedHotbar();
              if (live === null) return;
              const actual = live.bag[index];
              if (actual === undefined || actual.id !== id || !Number.isSafeInteger(id) || id <= 0 ||
                  !Number.isSafeInteger(actual.count) || actual.count <= 0) return;
              if (live.welcome !== undefined) {
                if (isPhoneSelfMealId(id)) {
                  const physical = ev.isTrusted && ev.isPrimary && ev.button === 0 &&
                    (ev.pointerType === 'touch' || ev.pointerType === 'pen');
                  onSelectTouch?.(id, physical ? true : undefined);
                } else onSelectTouch?.(id);
              } else if (onSelectTouch === undefined) onSelect?.(id);
            });
          }
          els.hotbar.appendChild(cell);
        }
        const total = bag.reduce((a, b) => a + b.count, 0);
        const more = bag.length > HOTBAR_SLOTS ? ` · 另有 ${bag.length - HOTBAR_SLOTS} 种在包里` : '';
        els.bagText.textContent = !bagReady ? (view.online ? '正在同步背包…' : '')
          : view.bagCapacity > 0 ? `背包 ${total} / ${view.bagCapacity} 件${more}` : '';
        if (els.pageButton !== null) {
          const canPage = currentHotbar !== null && pages > 1;
          els.bagText.style.display = canPage ? 'none' : '';
          els.pageButton.style.display = canPage ? 'block' : 'none';
          if (canPage) {
            const next = (paintedPage + 1) % pages + 1;
            const capacity = view.bagCapacity > 0 ? ` / ${view.bagCapacity}` : '';
            els.pageButton.textContent = `背包 ${total}${capacity} 件 · ${paintedPage + 1}/${pages} 翻页 ›`;
            els.pageButton.setAttribute('aria-label', `背包第 ${paintedPage + 1} 页，共 ${pages} 页。显示第 ${next} 页`);
          }
        }
        els.heldText.textContent = bagReady && view.heldItemId > 0
          ? heldLineOf(shownNames.get(view.heldItemId)!, view.placeMode === true)
          : '';
      }

      const rest = !keysDisposed && view.online && view.offerPrompt === undefined && view.talkPrompt === undefined
        ? view.restPrompt ?? null : null;
      const hadRest = paintedRest !== null;
      if (rest === null) paintedRest = null;
      else if (!samePhoneRestPrompt(paintedRest?.prompt ?? null, rest)) paintedRest = { prompt: rest };
      const promptText = rest === null ? view.offerPrompt?.text ?? view.prompt
        : rest.waiting ? '休息待确认' : '床边休息';
      els.prompt.style.display = promptText === '' ? 'none' : rest === null ? 'block' : 'grid';
      if (rest !== null || hadRest) {
        els.prompt.style.minHeight = rest === null ? '' : '44px';
        els.prompt.style.minWidth = rest === null ? '' : '44px';
        els.prompt.style.boxSizing = rest === null ? '' : 'border-box';
        els.prompt.style.placeItems = rest === null ? '' : 'center';
        els.prompt.style.touchAction = rest === null ? '' : 'none';
        if (rest === null) {
          els.prompt.removeAttribute('role');
          els.prompt.removeAttribute('aria-disabled');
        } else {
          els.prompt.setAttribute('role', rest.waiting ? 'status' : 'button');
          els.prompt.setAttribute('aria-disabled', String(rest.waiting));
        }
      }
      els.promptLine.textContent = promptText;
      const altarText = !keysDisposed && view.online && promptText === '' && rest === null
        && view.offerPrompt === undefined && view.talkPrompt === undefined ? view.originalBoboAltarRead ?? '' : '';
      if (els.altarLine.textContent !== altarText) els.altarLine.textContent = altarText;
      els.altarRead.style.display = altarText === '' ? 'none' : 'block';
      paintedOffer = promptText === '' ? null : view.offerPrompt ?? null;
      const talk = view.talkPrompt;
      paintedTalk = paintedOffer === null && promptText !== '' && talk !== undefined && talk.text === promptText
        ? talk : null;
      const prank = view.prankPrompt;
      paintedPrank = rest === null && paintedOffer === null && paintedTalk === null && promptText !== '' &&
        prank !== undefined && prank.text === promptText ? prank : null;

      const revision = view.toastRevision ?? 0;
      if (view.toast !== lastToast || revision !== lastToastRevision) {
        lastToast = view.toast;
        lastToastRevision = revision;
        toastUntil = view.toast === '' ? 0 : nowMs + TOAST_MS;
        els.toastLine.textContent = view.toast;
      } else if (missedTalk !== null && !keysDisposed) {
        // 本地点击提示只消费一次。同帧新回执优先，重复点旧卡仍可再次提示。
        toastUntil = nowMs + TOAST_MS;
        els.toastLine.textContent = missedTalk === 'talk-sync'
          ? '居民信息还在同步，请稍后再点' : '说话目标已变，请靠近后再点';
      }
      missedTalk = null;
      els.toast.style.display = nowMs < toastUntil ? 'block' : 'none';
    },

    disposeTouchHotbarKeys() {
      keysDisposed = true;
      pagePresses.clear();
      stopPageKeyObservers();
    },
  };
}

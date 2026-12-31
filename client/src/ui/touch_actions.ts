/**
 * 触屏「合成 / 放置」入口的 DOM 薄壳。
 *
 * 手机没有 N(合成)/ Q(放在面前)键,而这两步正是主线「采集 → 合成 → 建造 → 打怪」的中间两步。
 * 「能不能合成 / 点了发什么 / 放在哪一格」全在纯逻辑里(`craft_panel.ts` / `place_tap.ts`,
 * node 里有判据 WS-FND-216 / 217);本文件只管:摆按钮、画面板、把手指的点击翻成那两个纯函数的调用。
 * ⚠️ 这里不许再写一遍「能不能合成 / 能不能放」的判断 —— DOM 层多判一遍,
 * 迟早与键盘链路、服务端漂开(面板亮着、点下去被拒)。
 *
 * 版式沿用 `game_hud.ts` 的写法(内联 cssText、pointerdown + stopPropagation、56px 圆钮),
 * 新钮放在既有「采集 / 拾取」圆钮左边的第二列(同一组 bottom 值):
 * 竖屏 390×844 与横屏 844×390 都不与既有圆钮、快捷栏、右上角触摸条相交。
 * 面板贴左、宽度让出右侧两列按钮(≈148px),所以打开时也不盖住动作键。
 */
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { ENTRY_IDLE_STATUS, panelStatusOf, type EntryOutcome } from '../net/action_entry.ts';
import { ACTION_KEYS, cellUnder } from '../net/action_target.ts';
import { facingLabel } from './screen_facing.ts';
import type { HaveDetail } from '../net/have_ledger.ts';
import { TAP_MAX_MS, TAP_MAX_TRAVEL_PX } from '../net/touch_intent.ts';
import { craftRows, craftSummary, craftTap, searchCraftRows, type CraftRow } from './craft_panel.ts';
import { originalBoboPrepLines, originalBoboPrepRequest, sameOriginalBoboPrepView,
  type OriginalBoboPrepView } from './original_bobo_prep.ts';
import { placeTap, type PlaceTapOutcome, type PlaceView } from './place_tap.ts';

type PlaceRequest = Extract<PlaceTapOutcome, { send: true }>['request'];
type DropRequest = { action: string; x: number; y: number; itemId: number; count: 1 };
/** 手指挪开超过这么多像素就算拖走,不丢。 */
const DROP_SLOP_PX = 12;
type DesktopCraftOwner = Readonly<{ session: object; epoch: number; roomId: string; actorId: string }>;
type ReadDesktopCraftOwner = () => DesktopCraftOwner | null;
type TouchCraftPaint = Readonly<{ welcome: object; have: HaveDetail }>;
type BoboPrepElements = { section: HTMLElement; toggle: HTMLButtonElement; details: HTMLElement;
  lines: HTMLElement; make: HTMLButtonElement };

const sameDesktopOwner = (a: DesktopCraftOwner | null, b: DesktopCraftOwner | null): boolean =>
  a !== null && b !== null && a.session === b.session && a.epoch === b.epoch &&
  a.roomId === b.roomId && a.actorId === b.actorId;

/** 装配根(main.ts)递进来的端口:本文件不读任何全局,也不碰会话。 */
export interface TouchActionsPorts {
  /** 背包明细账本的当前值;只有换了新对象才重算配方行。 */
  have: () => HaveDetail;
  /** 发 `CRAFT`:与键盘 N 是同一个 `ActionEntry.craft`。 */
  craft: (input: { itemId: number; have: Record<string, number> }) => unknown;
  /** Original mobile preparation card: current own bag and original oven hint only. */
  originalBoboPrep?: Readonly<{ read: () => OriginalBoboPrepView; attempt: (painted: OriginalBoboPrepView) => string }>;
  /** Current physical welcome/foot from the host view, not a recipe or item. */
  originalOven?: Readonly<{read:()=>object|null;relight:(painted:object)=>'sent'|'not-sent'|'waiting'|'unknown'}>;
  /** Same selected item and floor-under-foot request as keyboard 4. */
  sow?: () => Pick<EntryOutcome, 'sent' | 'status'>;
  /**
   * 最近一次动作的状态行(`ActionEntry.status`:已发 / 回执 ✓ / ✗ 理由)。
   * 交的是**原始值**:悬赏板轮询回执的让位由本文件的 `paintStatus` 经 `panelStatusOf` 做(WS-FND-312),
   * 装配根不要在端口里预先过滤 —— WS-FND-216 钉着 main.ts 里 `status: () => actionEntry.status` 这一行。
   */
  status: () => string;
  /** 放置判定所需的视图(联机态 / 本机位置 / 朝向 / 手持物)。 */
  placeView: () => PlaceView;
  /** 与键盘 Q 是同一个 `session.sendAction`。 */
  sendAction: (request: PlaceRequest | DropRequest) => boolean;
  /** 写进 main 的 `lastAction`(调试 HUD / 自检读它)。 */
  say: (text: string) => void;
}

export interface TouchActions {
  mount: (root: HTMLElement) => void;
  /** Fine pointers mount only crafting, with live, connection-bound ownership. */
  mountDesktopCraft: (root: HTMLElement, readOwner: ReadDesktopCraftOwner) => void;
  /** Online touch crafting and drops share this welcome. Offline preview has none. */
  setTouchCraftWelcomeSource: (readWelcome: () => object | null) => void;
  /** Native touch recipe search owns the text key, including capture-phase bindings. */
  ownsRecipeSearchKey: (target: EventTarget | null) => boolean;
  /** Stops the window's capture-phase NPC binding before a desktop panel key reaches its target. */
  ownsDesktopKey: (target: EventTarget | null) => boolean;
  /** 屏幕点是否落在本组控件上(给「UI 先于摇杆 / 攻击」的互斥判定用)。 */
  hitAt: (x: number, y: number) => boolean;
  /** 每个 HUD 帧调一次:背包换了才重算,没换就几乎零开销。 */
  update: () => void;
  /** 合成面板此刻是否展开(与炼金 / 悬赏面板同形;给装配根做互斥判断)。 */
  isOpen: () => boolean;
  /**
   * 收起合成面板(幂等;关着时无副作用、不通知订阅者)。与 ✕ 钮同一条 `setOpen(false)` 路径:只改显示,
   * 配方行 / 摘要 / 徽标与背包快照都不动,重开后与收起前逐行相同(「点了不能合成」的那句理由 `note` 沿用
   * `setOpen` 既有口径:每次开合都清,与是否被互斥收起无关)。
   * 合成面板没有「选中的配方」这个状态:点一行即合成(能合成就直接发 `CRAFT`),所以没有未提交的选择可丢。
   */
  close: () => void;
  /**
   * 登记「收起 → 展开」通知(只在那一刻同步调,收起 / ✕ / `close()` 都不调;可登记多个)。
   * 装配根(main.ts)用它让炼金 / 悬赏面板收起:合成面板的矩形 [8,144,250,536] 与炼金 [8,56,226,488] / 悬赏 [8,56,226,515]
   * 重叠 25724~51448 px²,叠着开时重叠区命中后挂载的那张(WS-FND-296 真浏览器取证 §E)。
   * 互斥放在装配根接线层,面板模块之间不互相 import(`ui/` 的依赖边不变)。
   */
  subscribeOpened: (fn: () => void) => void;
  dispose: () => void;
}

/** 飘字停留时长(毫秒),与 `game_hud.TOAST_MS` 同量级。 */
const NOTICE_MS = 3500;

const S_ROOT = 'position:fixed;inset:0;pointer-events:none;z-index:22;'
  + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans SC',sans-serif;color:#fff8ec;";
const S_CARD = 'position:absolute;background:rgba(62,39,35,.92);border:2px solid #f6d9a8;'
  + 'border-radius:14px;box-shadow:0 3px 0 rgba(62,39,35,.5);box-sizing:border-box;';
/** 圆钮:与 `game_hud` 的「采集 / 拾取」同尺寸同配色;位置用 right / bottom 参数。 */
const btnCss = (right: number, bottom: number): string =>
  `position:absolute;right:calc(${right}px + env(safe-area-inset-right,0px));`
  + `bottom:calc(${bottom}px + env(safe-area-inset-bottom,0px));width:56px;height:56px;`
  + 'border-radius:50%;display:flex;align-items:center;justify-content:center;'
  + 'font-size:15px;font-weight:800;background:rgba(255,248,236,.94);color:#3e2723;'
  + 'border:3px solid #3e2723;box-shadow:0 3px 0 rgba(62,39,35,.5);'
  + 'pointer-events:auto;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:none;';
/** 一行配方:≥48px 高,整行都是点击热区(≥44×44 的硬要求)。 */
const S_ROW = 'min-height:48px;box-sizing:border-box;padding:6px 10px;display:flex;flex-direction:column;'
  + 'justify-content:center;border-top:1px solid rgba(246,217,168,.25);cursor:pointer;';

function desktopButton(doc: Document, label = ''): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.textContent = label;
  return button;
}

// Local hint from the same item definitions as the server. Only the server can authorize sowing.
function selectedSeedName(itemId: number, have: HaveDetail): string | null {
  const count = have[String(itemId)] ?? 0;
  if (!Number.isSafeInteger(count) || count < 1) return null;
  const item = ITEM_BY_ID.get(itemId);
  return item !== undefined && /播种|耕种/.test(item.note ?? '') ? item.name : null;
}

export function createTouchActions(ports: TouchActionsPorts): TouchActions {
  let els: {
    layer: HTMLElement; craftBtn: HTMLElement; placeBtn: HTMLElement | null; dropBtn: HTMLElement | null; badge: HTMLElement;
    panel: HTMLElement; summary: HTMLElement; list: HTMLElement; status: HTMLElement;
    sowButton: HTMLButtonElement | null;
    relight: HTMLButtonElement | null;
    boboPrep: BoboPrepElements | null;
    recipeSearch: HTMLInputElement | null;
    close: HTMLElement; notice: HTMLElement;
  } | null = null;
  let open = false;
  let readDesktopOwner: ReadDesktopCraftOwner | undefined;
  let desktopOpenedFor: DesktopCraftOwner | null = null;
  let desktopSubmitted = false;
  let readTouchCraftWelcome: (() => object | null) | undefined;
  let paintedTouchCraft: TouchCraftPaint | null = null;
  let paintedOven:object|null=null,ovenPress:object|null=null;
  let prepExpanded = false, paintedPrep: OriginalBoboPrepView | null = null;
  type PrepPress = Readonly<{ pointer: number; paint: OriginalBoboPrepView; x: number; y: number; at: number }>;
  let prepPress: PrepPress | null = null;
  let prepPointerClick = false;
  const paintBoboPrep = (): void => {
    const card = els?.boboPrep, port = ports.originalBoboPrep;
    if (card == null || port === undefined) return;
    const show = open && prepExpanded;
    const next = show ? port.read() : null;
    if (sameOriginalBoboPrepView(paintedPrep, next)) return;
    paintedPrep = next;
    prepPress = null;
    card.toggle.setAttribute('aria-expanded', String(show));
    card.details.hidden = !show;
    card.details.style.display = show ? 'block' : 'none';
    if (paintedPrep === null) {
      card.make.hidden = true;
      card.make.disabled = true;
      card.make.style.display = 'none';
      return;
    }
    const text = originalBoboPrepLines(paintedPrep).join('\n');
    if (card.lines.textContent !== text) card.lines.textContent = text;
    const canAttempt = originalBoboPrepRequest(paintedPrep) !== null;
    card.make.hidden = !canAttempt;
    card.make.disabled = !canAttempt;
    card.make.style.display = canAttempt ? 'block' : 'none';
  };
  const paintOven=()=>{
    if (els?.relight==null) return;
    const next=open?ports.originalOven?.read()??null:null;
    if (next!==paintedOven) ovenPress=null;
    paintedOven=next;
    const show=next!==null;
    if (els.relight.hidden===show) {
      els.relight.hidden=!show;
      els.relight.style.display=show?'block':'none';
    }
  };
  type SearchPress = Readonly<{
    pointer: number; row: HTMLElement; paint: TouchCraftPaint;
    x: number; y: number; at: number;
  }>;
  let searchPress: SearchPress | null = null;
  let suppressSearchClick = false;
  const touchCraftRows = new WeakMap<HTMLElement, { paint: TouchCraftPaint; itemId: number }>();
  /** 「收起 → 展开」通知的订阅者(装配根登记,用来收起占同一位置的炼金 / 悬赏面板;WS-FND-307)。 */
  const openedSubs: Array<() => void> = [];
  /** 点了「不能合成」的行时的理由(不发报文,所以状态行得由本文件自己说话)。 */
  let note = '';
  /**
   * 状态行上一次展示的「非悬赏」状态(WS-FND-312 / G31)。`ActionEntry.status` 是全局唯一的一行,
   * 悬赏板 20 秒一次的 `LIST` 轮询回执会把它改写成键值串;本面板问的是「我刚才点的合成怎么样了」,
   * 悬赏轮询与此无关,所以悬赏串到达时保持这一条(取舍与兜底文案见 `panelStatusOf`)。
   * 初值是入口的初始文案:从没有过非悬赏状态时与「没有任何动作发生过」逐字相同。
   */
  let lastShown = ENTRY_IDLE_STATUS;
  let lastHave: HaveDetail | null = null;
  let rows: readonly CraftRow[] = [];
  let summary = '';
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  const flash = (text: string): void => {
    if (els === null) return;
    els.notice.textContent = text;
    els.notice.style.display = 'block';
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { if (els !== null) els.notice.style.display = 'none'; }, NOTICE_MS);
  };

  /**
   * 状态行:本地理由优先(没发报文就没有回执可读),否则读 `ActionEntry.status` 经 `panelStatusOf` 过滤后的值
   * (悬赏板的轮询回执让位给上一条非悬赏状态,WS-FND-312)。
   * ⚠️ 「记 `lastShown`」必须排在「面板是否展开」的判断**之前**:`update()` 每个 HUD 帧都会走到这里,
   * 面板收起期间到达的合成回执才记得下来,重开时显示的才是关着时最后一条合成状态;
   * 记在展开判断之后,关着时到达的回执会被后来的悬赏串盖过而漏记。
   * 悬赏串当帧就让位,所以只要「合成回执」与「随后的悬赏回执」不落在同一个 HUD 帧里,就不会丢。
   */
  const paintStatus = (): void => {
    if (els === null) return;
    lastShown = readDesktopOwner !== undefined && !desktopSubmitted
      ? '点选配方尝试合成' : panelStatusOf(ports.status(), lastShown);
    if (!open) return;
    const text = note !== '' ? note : lastShown;
    if (els.status.textContent !== text) els.status.textContent = text;
  };

  const paintList = (): void => {
    if (els === null) return;
    const doc = els.list.ownerDocument;
    const keep = els.list.scrollTop;
    const desktop = readDesktopOwner !== undefined;
    const touchWelcome = desktop ? null : (readTouchCraftWelcome?.() ?? null);
    const touchPaint: TouchCraftPaint | null = touchWelcome !== null && lastHave !== null && lastHave === ports.have()
      ? { welcome: touchWelcome, have: lastHave } : null;
    const onlineTouch = !desktop && readTouchCraftWelcome !== undefined;
    const query = onlineTouch ? (els.recipeSearch?.value.trim() ?? '') : '';
    const searched = query === '' ? null : searchCraftRows(touchPaint?.have ?? {}, query);
    const visibleRows = searched === null ? (onlineTouch && touchPaint === null ? [] : rows)
      : touchPaint === null ? searched.map((row) => ({ ...row, craftable: false })) : searched;
    paintedTouchCraft = null;
    searchPress = null;
    const focused = desktop && doc.activeElement?.parentElement === els.list
      ? doc.activeElement.getAttribute('data-craft-id') : null;
    let focusAgain: HTMLElement | undefined;
    if (els.sowButton === null && els.recipeSearch === null && els.relight===null && els.boboPrep===null) els.list.textContent = '';
    else {
      // Preserve the real field, original preparation card and independent worksite/sow buttons on redraw.
      for (const child of Array.from(els.list.children))
        if (child !== els.sowButton && child !== els.recipeSearch && child!==els.relight
            && child!==els.boboPrep?.section) child.remove();
    }
    for (const r of visibleRows) {
      const row = desktop ? desktopButton(doc) : doc.createElement('div');
      row.style.cssText = S_ROW + (desktop
        ? 'width:100%;align-items:flex-start;text-align:left;border-radius:0;'
          + 'border-left:0;border-right:0;border-bottom:0;background:none;color:inherit;font:inherit;'
        : '') + (r.craftable ? '' : 'opacity:.55;');
      row.setAttribute('role', 'button');
      row.setAttribute('aria-disabled', r.craftable ? 'false' : 'true');
      row.dataset.craftId = String(r.itemId);
      row.dataset.craftable = r.craftable ? '1' : '0';
      const title = doc.createElement(desktop ? 'span' : 'div');
      title.style.cssText = 'font-size:15px;font-weight:800;';
      title.textContent = r.output > 1 ? `${r.name} ×${r.output}` : r.name;
      const sub = doc.createElement(desktop ? 'span' : 'div');
      sub.style.cssText = 'font-size:12px;opacity:.85;';
      sub.textContent = r.craftable ? r.needs : query === '' ? r.reason :
        `${r.needs} · ${touchPaint === null ? '背包尚未同步' : r.reason}`;
      row.append(title, sub);
      if (r.stationHint !== null) {
        const station = doc.createElement(desktop ? 'span' : 'div');
        station.style.cssText = 'font-size:12px;opacity:.85;';
        station.textContent = r.stationHint;
        row.appendChild(station);
      }
      els.list.appendChild(row);
      if (touchPaint !== null) touchCraftRows.set(row, { paint: touchPaint, itemId: r.itemId });
      if (focused === row.dataset.craftId) focusAgain = row;
    }
    els.list.scrollTop = keep;
    els.summary.textContent = query === '' ? (onlineTouch && touchPaint === null ? '背包尚未同步 · 可先搜索配方' : summary)
      : visibleRows.length === 0 ? '没有匹配的原配方' : touchPaint === null
        ? `${visibleRows.length} 个配方 · 背包尚未同步`
        : `${visibleRows.length} 个配方 · ${visibleRows.filter((r) => r.craftable).length} 个材料齐备`;
    paintedTouchCraft = touchPaint;
    if (focused !== null) (focusAgain ?? els.close).focus({ preventScroll: true });
  };

  /** 背包换了新对象才重算(`craftRows` 要扫全部配方,不能每帧跑)。 */
  const refresh = (): void => {
    const have = ports.have();
    if (have === lastHave) return;
    if (readDesktopOwner !== undefined && lastHave !== null) {
      const ids = Object.keys(have);
      const old = lastHave;
      if (ids.length === Object.keys(old).length && ids.every((id) => old[id] === have[id])) {
        lastHave = have;
        return;
      }
    }
    lastHave = have;
    rows = craftRows(have);
    summary = craftSummary(have);
    if (els === null) return;
    const n = rows.filter((r) => r.craftable).length;
    els.badge.textContent = String(n);
    els.badge.style.display = n > 0 ? 'flex' : 'none';
    if (open) paintList();
  };

  const setOpen = (next: boolean): void => {
    if (els === null) return;
    if (readDesktopOwner !== undefined) {
      const owner = next ? readDesktopOwner() : null;
      if (next && owner === null) return;
      desktopOpenedFor = owner;
      desktopSubmitted = false;
      els.craftBtn.setAttribute('aria-expanded', String(next));
      if (next) refresh();
    }
    open = next;
    ovenPress=null;
    if (!open) { prepExpanded = false; prepPress = null; prepPointerClick = false; }
    paintOven();
    paintBoboPrep();
    if (!open) {
      paintedTouchCraft = null;
      searchPress = null;
      els.recipeSearch?.blur?.();
    }
    note = '';
    els.panel.style.display = open ? 'flex' : 'none';
    els.craftBtn.style.borderColor = open ? '#ff9f43' : '#3e2723';
    if (open) { paintList(); paintStatus(); for (const fn of openedSubs) fn(); }
  };

  const onCraftRow = (itemId: number, have: HaveDetail = ports.have()): void => {
    const out = craftTap(itemId, have);
    if (!out.send) { note = out.reason; paintStatus(); return; }
    note = '';
    if (readDesktopOwner !== undefined) {
      if (!sameDesktopOwner(desktopOpenedFor, readDesktopOwner())) return;
      desktopSubmitted = true;
    }
    ports.craft(out.input);
    paintStatus();
  };

  const attemptBoboPrep = (paint: OriginalBoboPrepView): void => {
    const card = els?.boboPrep, port = ports.originalBoboPrep;
    if (!open || !prepExpanded || card == null || port === undefined || card.make.hidden || card.make.disabled
        || !card.make.isConnected || paintedPrep !== paint || originalBoboPrepRequest(paint) === null) return;
    const text = port.attempt(paint); // Main rechecks the exact current welcome/bag/foot before old CRAFT.
    note = '';
    flash(text);
    ports.say(text);
    paintBoboPrep();
    paintStatus();
  };
  const onSow = (): void => {
    const sow = ports.sow;
    if (!open || els === null || sow === undefined) return;
    const view = ports.placeView();
    let sent = false;
    let text: string;
    if (!view.connected) text = '播种：尚未联机';
    else if (view.me === null || !Number.isFinite(view.me.x) || !Number.isFinite(view.me.y)) {
      text = '播种：还没有本人的位置';
    } else {
      const seed = selectedSeedName(view.heldItemId, ports.have());
      if (seed === null) text = '播种：先在快捷栏选一件背包里的种子';
      else {
        const out = sow();
        sent = out.sent;
        text = sent ? `已发送${seed}的播种请求，等待确认` : out.status;
      }
    }
    note = sent ? '' : text;
    paintStatus();
    flash(text);
    ports.say(text);
  };

  const onPlace = (): void => {
    const view = ports.placeView();
    const out = placeTap(view);
    if (!out.send) { flash(out.reason); ports.say(out.reason); return; }
    const sent = ports.sendAction(out.request);
    const text = sent
      ? `${ACTION_KEYS.q.label} → 格(${out.cell.x},${out.cell.y}) 朝向 ${facingLabel(view.facing)}`
      : `${ACTION_KEYS.q.label} ✗ 链路没写进去(socket 未开)`;
    flash(text);
    ports.say(text);
  };

  // A transfer must refer to the same inventory, item and tile at both ends
  // of a tap. The ordinary phone already supplies a per-welcome identity.
  const readDrop = () => {
    const view = ports.placeView(), bag = ports.have(), itemId = view.heldItemId;
    const welcome = readTouchCraftWelcome?.() ?? null;
    const count = bag[String(itemId)];
    if (!view.connected || view.placementReady === false || welcome === null || view.me === null ||
        !Number.isFinite(view.me.x) || !Number.isFinite(view.me.y)) return null;
    return { welcome, bag, itemId, count, cell: cellUnder(view.me) };
  };
  type DropStart = ReturnType<typeof readDrop>;
  const onDrop = (start: DropStart): void => {
    const now = readDrop();
    const label = ACTION_KEYS.g.label;
    let text: string;
    if (start === null || now === null) {
      text = `${label} ✗ 人物和背包尚未同步,请稍后再点`;
    } else if (now.welcome !== start.welcome || now.bag !== start.bag || now.itemId !== start.itemId ||
        now.count !== start.count || now.cell.x !== start.cell.x || now.cell.y !== start.cell.y) {
      text = `${label} ✗ 手持物、背包或站位已变，请确认后再点`;
    } else if (!Number.isSafeInteger(now.itemId) || now.itemId <= 0 || !Number.isSafeInteger(now.count) || !(now.count > 0)) {
      text = `${label} ✗ 手上没有东西:先在快捷栏点一件物品`;
    } else if (now.itemId === 165) {
      // Only phoneBottleDrop owns the extra confirmation and unresolved request.
      text = `${label} ✗ 请在快捷栏选空瓶，再用「放空瓶」确认`;
    } else {
      const { cell, itemId, count: have } = now;
      const sent = ports.sendAction({ action: ACTION_KEYS.g.action, x: cell.x, y: cell.y, itemId, count: 1 });
      text = sent
        ? `丢下 1 件 ${ITEM_BY_ID.get(itemId)?.name ?? itemId}(原有 ${have})→ 格(${cell.x},${cell.y})`
        : `${label} ✗ 链路没写进去(socket 未开)`;
    }
    flash(text);
    ports.say(text);
  };

  const actions = {
    mount(root: HTMLElement, readOwner?: ReadDesktopCraftOwner): void {
      if (els !== null) return;
      readDesktopOwner = readOwner;
      const desktop = readOwner !== undefined;
      if (desktop) lastHave = null; // The new badge must be painted from this mount's first ready bag.
      const doc = root.ownerDocument;
      const mk = (css: string, parent: HTMLElement, text = ''): HTMLElement => {
        const e = doc.createElement('div');
        e.style.cssText = css;
        if (text !== '') e.textContent = text;
        parent.appendChild(e);
        return e;
      };
      /* 按钮与既有「采集 / 拾取」同一套手势处理:pointerdown 即触发,并挡住冒泡,
         否则同一次按下还会落到 window 上的摇杆监听,「想合成,结果角色走了一步」。 */
      const press = (el: HTMLElement, fn: () => void): void => {
        el.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); fn(); });
      };
      const layer = mk(S_ROOT, root);
      layer.id = desktop ? 'desktop_craft_actions' : 'touch_actions';

      const craftBtn = desktop ? desktopButton(doc, '制作配方') : mk(btnCss(76, 180), layer, '合成');
      if (desktop) {
        craftBtn.style.cssText = S_CARD + 'right:12px;bottom:112px;min-height:44px;padding:6px 12px;'
          + 'font:700 15px system-ui,sans-serif;color:inherit;pointer-events:auto;cursor:pointer;';
        craftBtn.hidden = true;
        craftBtn.setAttribute('aria-controls', 'desktop_craft_panel');
        craftBtn.setAttribute('aria-expanded', 'false');
        layer.appendChild(craftBtn);
      } else craftBtn.dataset.touchAction = 'craft';
      craftBtn.setAttribute('role', 'button');
      craftBtn.setAttribute('aria-label', desktop ? '制作配方' : '合成面板');
      const badge = mk('position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;border-radius:10px;'
        + 'display:none;align-items:center;justify-content:center;font-size:12px;font-weight:800;'
        + 'background:#ff7a7a;color:#fff;border:2px solid #3e2723;box-sizing:border-box;padding:0 4px;', craftBtn);
      if (desktop) {
        craftBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        craftBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (els?.craftBtn !== craftBtn || !craftBtn.isConnected || craftBtn.hidden) return;
          setOpen(!open);
          if (open && els?.craftBtn === craftBtn) els.close.focus({ preventScroll: true });
        });
      } else press(craftBtn, () => setOpen(!open));

      const placeBtn = desktop ? null : mk(btnCss(76, 116), layer, '放置');
      if (placeBtn !== null) {
        placeBtn.dataset.touchAction = 'place';
        placeBtn.setAttribute('role', 'button');
        placeBtn.setAttribute('aria-label', ACTION_KEYS.q.label);
        press(placeBtn, onPlace);
      }

      /* 面板贴左、让出右侧两列按钮;**不**贴底:左下角是浮动摇杆的拇指区,面板压在那里,打开面板时手指落下就被 UI 吃掉、
         摇杆起不来。
         顶边固定在 y=92:横屏血条卡底边是 y=84,面板正好落在它下方;竖屏下血条卡被顶部触摸条
         挤到 y=62..136,面板会盖住它的下半截(实测相交 179×44px,面板开着时看不到血条)。
         这是已知取舍:固定偏移无法同时贴合两种朝向,根治要像 `touch_bar.layoutTouchBar`
         那样按视口算布局。
         高度取 100vh-200px 且不超过 400px:竖屏 844 高时底边在 y≈492,横屏 390 高时在 y≈282
         (快捷栏顶在 y=283,横屏只差 1px),两种朝向的左下角都留出拇指区。 */
      const panel = mk(S_CARD + (desktop
        ? 'right:12px;bottom:164px;width:min(340px,calc(100vw - 24px));'
          + 'max-height:min(400px,max(86px,calc(100vh - 176px)));'
        : 'left:calc(8px + env(safe-area-inset-left,0px));'
          + 'top:calc(92px + env(safe-area-inset-top,0px));'
          + 'width:min(calc(100vw - 148px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)),320px);'
          + 'max-height:min(calc(100vh - 200px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px)),400px);')
        + 'display:none;flex-direction:column;pointer-events:auto;', layer);
      panel.id = desktop ? 'desktop_craft_panel' : 'touch_craft_panel';
      panel.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
      const head = mk('display:flex;align-items:center;gap:6px;padding:2px 2px 2px 10px;flex:none;', panel);
      const summaryEl = mk('flex:1;font-size:13px;font-weight:700;', head);
      const closeStyle = 'width:44px;height:44px;flex:none;display:flex;align-items:center;justify-content:center;'
        + 'font-size:20px;font-weight:800;cursor:pointer;';
      const close = desktop ? desktopButton(doc, '✕') : mk(closeStyle, head, '✕');
      if (desktop) {
        close.style.cssText = closeStyle + 'border:0;background:none;color:inherit;';
        head.appendChild(close);
        const dismiss = (): void => {
          if (els?.craftBtn !== craftBtn || !craftBtn.isConnected) return;
          setOpen(false);
          craftBtn.focus();
        };
        close.addEventListener('click', (ev) => { ev.stopPropagation(); dismiss(); });
        layer.addEventListener('keydown', (ev) => {
          if (els?.layer !== layer || !layer.isConnected) return;
          // Let native Tab and the first Enter/Space activate the focused button, not the world.
          ev.stopPropagation();
          if (ev.key === 'Escape' && open) { ev.preventDefault(); dismiss(); }
          else if (ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) ev.preventDefault();
        });
        // Keyup still reaches InputSource to release movement held before focusing this card.
      } else {
        close.dataset.touchAction = 'craft-close';
        press(close, () => setOpen(false));
      }
      close.setAttribute('role', 'button');
      close.setAttribute('aria-label', '关闭合成面板');
      /* 列表自己滚;用 click 触发(滚动手势不会误合成),pointerdown 已在面板上挡掉冒泡。 */
      const list = mk('flex:1 1 auto;overflow-y:auto;min-height:0;touch-action:pan-y;'
        + 'overscroll-behavior:contain;-webkit-overflow-scrolling:touch;', panel);
      const oven=ports.originalOven;
      const relight=oven===undefined?null:desktopButton(doc,'重新点火 · 姜饼糖屋');
      if (relight!==null) {
        relight.hidden=true;
        relight.style.cssText='display:none;width:calc(100% - 16px);min-height:44px;margin:0 8px 4px;'
          +'border:1px solid #f6d9a8;border-radius:8px;background:#6c3f2c;color:inherit;font:inherit;cursor:pointer;';
        relight.addEventListener('pointerdown',ev=>{
          ev.stopPropagation();
          ovenPress=ev.isTrusted&&ev.isPrimary&&ev.button===0?paintedOven:null;
        });
        relight.addEventListener('pointercancel',()=>{ovenPress=null;});
        relight.addEventListener('keydown',ev=>{
          if (ev.key!==' '&&ev.key!=='Enter') return;
          ev.stopPropagation();
          if (ev.isTrusted&&ev.repeat) ev.preventDefault();
        });
        relight.addEventListener('click',ev=>{
          ev.stopPropagation();
          const paint=paintedOven,press=ovenPress;ovenPress=null;
          const native=ev.isTrusted&&(ev.detail>0?paint===press:doc.activeElement===relight);
          if (!native||!open||els?.relight!==relight||relight.hidden||!relight.isConnected||relight.parentNode!==list||
              paint===null||oven===undefined||paint!==oven.read()) return;
          const result=oven.relight(paint);
          note='';
          flash(result==='not-sent'?'没有发送。请在炉旁重新查看。':
            result==='unknown'?'炉火结果未确认。没有耗料。':'等原炉回执，不消耗材料。');
          paintStatus();
        });
        list.appendChild(relight);
      }
      let boboPrep: BoboPrepElements | null = null;
      if (!desktop && ports.originalBoboPrep !== undefined) {
        const section = mk('margin:4px 8px;border:1px solid #f6d9a8;border-radius:8px;', list);
        const toggle = desktopButton(doc, '首战备料 · 波波布丁');
        toggle.style.cssText = 'width:100%;min-height:44px;border:0;border-radius:8px;'
          + 'font:inherit;font-weight:800;color:inherit;background:#6c3f2c;cursor:pointer;';
        toggle.setAttribute('aria-expanded', 'false');
        section.appendChild(toggle);
        const details = mk('display:none;padding:6px 8px;', section);
        details.hidden = true;
        const lines = mk('font-size:12px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere;', details);
        const make = desktopButton(doc, '尝试制作一份 #734');
        make.style.cssText = 'display:none;width:100%;min-height:44px;margin-top:6px;border:1px solid #f6d9a8;'
          + 'border-radius:8px;font:inherit;font-weight:800;color:#3e2723;background:#ffe9b8;cursor:pointer;';
        make.hidden = true; make.disabled = true;
        details.appendChild(make);
        boboPrep = { section, toggle, details, lines, make };
        toggle.addEventListener('click', ev => {
          ev.stopPropagation();
          if (!open || els?.boboPrep?.toggle !== toggle || !toggle.isConnected) return;
          prepExpanded = !prepExpanded;
          prepPress = null;
          paintBoboPrep(); // Opening this page never crafts.
        });
        const actualButton = () => open && prepExpanded && els?.boboPrep?.make === make
          && section.parentNode === list && details.parentNode === section
          && make.isConnected && make.parentNode === details && !make.hidden && !make.disabled;
        const travel = (down: PrepPress, ev: PointerEvent) => Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
        make.addEventListener('pointerdown', ev => {
          ev.stopPropagation();
          prepPress = null;
          prepPointerClick = true;
          const paint = paintedPrep;
          if (ev.isTrusted && ev.isPrimary && ev.button === 0 && actualButton() && paint !== null)
            prepPress = { pointer: ev.pointerId, paint, x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
        });
        make.addEventListener('pointermove', ev => {
          ev.stopPropagation();
          const down = prepPress;
          if (down !== null && down.pointer === ev.pointerId && travel(down, ev) > TAP_MAX_TRAVEL_PX) prepPress = null;
        });
        make.addEventListener('pointercancel', ev => {
          ev.stopPropagation();
          if (prepPress?.pointer === ev.pointerId) prepPress = null;
        });
        make.addEventListener('pointerup', ev => {
          ev.stopPropagation();
          const down = prepPress;
          if (down === null || down.pointer !== ev.pointerId) return;
          prepPress = null;
          const elapsed = ev.timeStamp - down.at, d = travel(down, ev), rect = make.getBoundingClientRect();
          if (!ev.isTrusted || !ev.isPrimary || ev.button !== 0 || !actualButton() || paintedPrep !== down.paint
              || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > TAP_MAX_MS || !Number.isFinite(d) || d > TAP_MAX_TRAVEL_PX
              || ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom) return;
          ev.preventDefault();
          attemptBoboPrep(down.paint); // A physical tap has exactly one sending edge.
        });
        for (const control of [toggle, make]) control.addEventListener('keydown', ev => {
          if (ev.key !== ' ' && ev.key !== 'Enter') return;
          ev.stopPropagation();
          prepPointerClick = false;
          if (ev.isTrusted && ev.repeat) ev.preventDefault();
        });
        make.addEventListener('click', ev => {
          ev.stopPropagation();
          const priorPointer = prepPointerClick;
          prepPointerClick = false;
          // Pointer activation already used pointerup. A genuine focused non-pointer activation can still work.
          if (priorPointer || ev.detail !== 0 || !ev.isTrusted || doc.activeElement !== make
              || !actualButton() || paintedPrep === null) return;
          attemptBoboPrep(paintedPrep);
        });
      }
      let sowButton: HTMLButtonElement | null = null;
      if (!desktop && ports.sow !== undefined) {
        const sow = doc.createElement('button');
        sow.type = 'button';
        sow.dataset.touchAction = 'sow';
        sow.textContent = '在脚下播种所选种子';
        sow.style.cssText = S_ROW + 'width:100%;border:1px solid #f6d9a8;border-radius:8px;'
          + 'font:inherit;font-weight:700;color:inherit;background:rgba(246,217,168,.12);';
        // Leave pointerdown to the panel and native scrolling; only a click may sow.
        sow.addEventListener('keydown', (ev) => {
          if (ev.key === ' ' || ev.code === 'Space' || ev.key === 'Enter') ev.stopPropagation();
          // Preserve native first activation, but do not re-submit sowing on a held Enter.
          if (ev.isTrusted === true && ev.repeat && ev.key === 'Enter') ev.preventDefault();
        });
        sow.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (sow.isConnected && sow.parentNode === list) onSow();
        });
        list.appendChild(sow);
        sowButton = sow;
      }
      const hasSearch = () => (els?.recipeSearch?.value.trim() ?? '') !== '';
      const searchRow = (ev: Event) => (ev.target as HTMLElement).closest<HTMLElement>('[data-craft-id]');
      const searchTravel = (down: SearchPress, ev: PointerEvent) => Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
      list.addEventListener('pointerdown', (ev) => {
        suppressSearchClick = hasSearch();
        if (!suppressSearchClick) return;
        searchPress = null;
        if (!ev.isTrusted || !ev.isPrimary || ev.button !== 0 ||
            (ev.pointerType !== 'touch' && ev.pointerType !== 'pen')) return;
        const row = searchRow(ev), paint = paintedTouchCraft;
        if (open && row?.parentNode === list && paint !== null && touchCraftRows.get(row)?.paint === paint)
          searchPress = { pointer: ev.pointerId, row, paint, x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
      });
      list.addEventListener('pointermove', (ev) => {
        const down = searchPress;
        if (down !== null && down.pointer === ev.pointerId && searchTravel(down, ev) > TAP_MAX_TRAVEL_PX)
          searchPress = null;
      });
      list.addEventListener('pointercancel', (ev) => {
        if (searchPress?.pointer === ev.pointerId) searchPress = null;
      });
      list.addEventListener('pointerup', (ev) => {
        const down = searchPress;
        if (down === null || down.pointer !== ev.pointerId) return;
        searchPress = null;
        const row = down.row, paint = paintedTouchCraft, elapsed = ev.timeStamp - down.at, travel = searchTravel(down, ev);
        if (!hasSearch() || !open || els?.list !== list || !row.isConnected || row.parentNode !== list ||
            !ev.isTrusted || !ev.isPrimary || row !== searchRow(ev) || !Number.isFinite(elapsed) ||
            elapsed < 0 || elapsed > TAP_MAX_MS || !Number.isFinite(travel) || travel > TAP_MAX_TRAVEL_PX ||
            paint === null || paint !== down.paint ||
            paint.welcome !== readTouchCraftWelcome?.() || paint.have !== ports.have()) return;
        const rect = row.getBoundingClientRect(), recipe = touchCraftRows.get(row);
        if (recipe === undefined || recipe.paint !== paint || ev.clientX < rect.left || ev.clientX > rect.right ||
            ev.clientY < rect.top || ev.clientY > rect.bottom) return;
        ev.preventDefault();
        ev.stopPropagation();
        onCraftRow(recipe.itemId, paint.have);
      });
      list.addEventListener('click', (ev) => {
        // Search sends from the one confirmed physical up, never from a later click.
        if (hasSearch() || (suppressSearchClick && ev.detail > 0)) {
          suppressSearchClick = false;
          ev.stopPropagation();
          return;
        }
        const row = (ev.target as HTMLElement).closest<HTMLElement>('[data-craft-id]');
        if (desktop) {
          ev.stopPropagation();
          if (!open || els?.list !== list || !row?.isConnected || row.parentNode !== list ||
              row.dataset.craftable !== '1') return;
        } else if (readTouchCraftWelcome !== undefined) {
          const paint = paintedTouchCraft;
          if (!open || els?.list !== list || row === null || !row.isConnected || row.parentNode !== list ||
              paint === null || paint.welcome !== readTouchCraftWelcome() || paint.have !== ports.have()) return;
          const recipe = touchCraftRows.get(row);
          if (recipe === undefined || recipe.paint !== paint) return;
          onCraftRow(recipe.itemId, paint.have);
          return;
        }
        if (row !== null) onCraftRow(Number(row.dataset.craftId));
      });
      const status = mk('flex:none;font-size:12px;padding:6px 10px;min-height:30px;box-sizing:border-box;'
        + 'border-top:1px solid rgba(246,217,168,.45);color:#ffe9b8;', panel);
      if (desktop) status.setAttribute('aria-live', 'polite');

      /* ★ WS-FND-226:合成飘字靠左放进圆钮列左边的带里,叠在提示卡(bottom:124)上方、飘字条(bottom:244)下方;
         两行封顶并裁掉多余(理由写不下的部分状态行里还有一份)。修前它贴右 + 60vw 宽,压着飘字条与圆钮。 */
      const notice = mk(`${S_CARD}left:calc(8px + env(safe-area-inset-left,0px));`
        + 'bottom:calc(186px + env(safe-area-inset-bottom,0px));'
        + 'max-width:calc(100vw - 148px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));'
        + 'max-height:56px;overflow:hidden;line-height:18px;padding:6px 10px;'
        + 'font-size:13px;text-align:center;display:none;', layer);
      notice.id = 'touch_notice';

      /* 最后挂:前面几个子节点的次序不变;层级压在本层其余控件之下,展开的面板盖住它而不是反过来。 */
      const dropBtn = desktop ? null : mk(btnCss(140, 180) + 'z-index:-1;', layer, '丢下');
      if (dropBtn !== null) {
        dropBtn.dataset.touchAction = 'drop';
        dropBtn.setAttribute('role', 'button');
        dropBtn.setAttribute('aria-label', ACTION_KEYS.g.label);
        let from: { id: number; x: number; y: number; start: DropStart } | null = null;
        // Touch capture can defer pointerleave until after release. Check
        // the actual hit target too, including rounded edges and overlays.
        const inside = (ev: PointerEvent) => ev.isTrusted && ev.isPrimary &&
          doc.elementFromPoint(ev.clientX, ev.clientY) === dropBtn;
        const strayed = (ev: PointerEvent): boolean => from === null || ev.pointerId !== from.id || !inside(ev)
          || Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > DROP_SLOP_PX;
        dropBtn.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (from !== null || open || els?.dropBtn !== dropBtn || ev.button !== 0 || !inside(ev)) { from = null; return; }
          from = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, start: readDrop() };
        });
        dropBtn.addEventListener('pointermove', (ev) => { if (from?.id === ev.pointerId && strayed(ev)) from = null; });
        for (const cancel of ['pointercancel', 'pointerleave', 'lostpointercapture']) {
          dropBtn.addEventListener(cancel, () => { from = null; });
        }
        dropBtn.addEventListener('pointerup', (ev) => {
          const press = from;
          const ok = ev.button === 0 && !strayed(ev);
          from = null;
          if (press !== null && ok && els?.dropBtn === dropBtn && !open) onDrop(press.start);
        });
      }
      els = { layer, craftBtn, placeBtn, dropBtn, badge, panel, summary: summaryEl, list, sowButton, relight, boboPrep, recipeSearch: null, status, close, notice };
    },

    mountDesktopCraft(root: HTMLElement, readOwner: ReadDesktopCraftOwner): void {
      actions.mount(root, readOwner);
    },
    setTouchCraftWelcomeSource(readWelcome: () => object | null): void {
      readTouchCraftWelcome = readWelcome;
      paintedTouchCraft = null;
      if (els !== null && readDesktopOwner === undefined && els.recipeSearch === null) {
        const input = els.panel.ownerDocument.createElement('input');
        input.type = 'search';
        input.maxLength = 48;
        input.placeholder = '搜产物、编号或材料';
        input.setAttribute('aria-label', '写下配方产物、编号或材料');
        input.style.cssText = 'display:block;width:calc(100% - 16px);min-height:44px;margin:0 8px 4px;padding:6px 8px;box-sizing:border-box;'
          + 'font:16px system-ui,sans-serif;color:#3e2723;background:#fff8ec;border:1px solid #f6d9a8;border-radius:6px;';
        // The native text field still owns its defaults (IME, selection, keyboard).
        // Its keys must not bubble to adventure, drop, hotbar or crafting bindings.
        input.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter' && !ev.isComposing) {
            ev.preventDefault();
            input.blur();
            if (els?.recipeSearch === input && input.value.trim() !== '') {
              const first = els.list.querySelector<HTMLElement>('[data-craft-id]');
              if (first !== null) {
                const viewport = els.list.getBoundingClientRect();
                els.list.scrollTop += Math.max(0, first.getBoundingClientRect().top - viewport.top);
              }
            }
          }
        });
        input.addEventListener('input', () => {
          if (els?.recipeSearch !== input || !open || !input.isConnected) return;
          note = '';
          els.list.scrollTop = 0;
          paintList();
          paintStatus();
        });
        els.recipeSearch = input;
        els.list.insertBefore(input, els.list.children[0] ?? null);
        if (open) paintList();
      }
    },
    ownsRecipeSearchKey(target) {
      return open && ((els?.recipeSearch != null && target === els.recipeSearch)
        || (els?.boboPrep != null && (target === els.boboPrep.toggle || target === els.boboPrep.make)));
    },
    isOpen() { return open; },
    close() { if (open) setOpen(false); },
    subscribeOpened(fn) { openedSubs.push(fn); },
    ownsDesktopKey(target) {
      return readDesktopOwner !== undefined && els !== null &&
        target instanceof Node && els.layer.contains(target);
    },

    hitAt(x, y): boolean {
      if (els === null) return false;
      const inside = (el: HTMLElement): boolean => {
        const r = el.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      };
      return (!els.craftBtn.hidden && inside(els.craftBtn)) ||
        (els.placeBtn !== null && inside(els.placeBtn)) || (els.dropBtn !== null && inside(els.dropBtn))
        || (open && inside(els.panel));
    },

    update(): void {
      if (els === null) return;
      if (readDesktopOwner !== undefined) {
        const owner = readDesktopOwner();
        if (open && !sameDesktopOwner(desktopOpenedFor, owner)) setOpen(false);
        const hidden = owner === null;
        if (els.craftBtn.hidden !== hidden) els.craftBtn.hidden = hidden;
        if (hidden) return;
      }
      refresh();
      paintOven();
      paintBoboPrep();
      // FULL may make the welcome usable after the bag already triggered a paint.
      if (readDesktopOwner === undefined && readTouchCraftWelcome !== undefined) {
        const welcome = readTouchCraftWelcome();
        const badgeDisplay = welcome !== null && lastHave === ports.have() && rows[0]?.craftable === true ? 'flex' : 'none';
        if (els.badge.style.display !== badgeDisplay) els.badge.style.display = badgeDisplay;
        if (open && (paintedTouchCraft?.welcome ?? null) !== welcome) paintList();
      }
      paintStatus();
    },

    dispose(): void {
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      els?.layer.remove();
      els = null;
      readDesktopOwner = undefined;
      desktopOpenedFor = null;
      paintedTouchCraft = null;
      paintedOven=null;ovenPress=null;
      prepExpanded=false;paintedPrep=null;prepPress=null;prepPointerClick=false;
    },
  } satisfies TouchActions;
  return actions;
}

/**
 * ★ WS-FND-166:**触屏按钮条** —— 面板/攻击的**屏幕入口**(手机没有键盘)。
 *
 * ## 为什么必须有它(实测:手机上整个 UI 不可达)
 *
 * 面板键位表 `ui/panel_keys.ts#PANEL_KEYS` 全是字母键(`i/r/h/p/m`),
 * 而手机**没有键盘** ⇒ 背包 / 配方 / 画架 / 音高 / 模式面板在真机上
 * **一个都打不开**;攻击又只挂在 `mousedown`(见 `net/touch_intent.ts`)。
 * "功能写了但玩家到不了"是本仓记过的形态;这里补的就是那一步。
 *
 * ## 单一事实源
 *
 * 面板按钮**从 `PANEL_KEYS` 派生**(键位表改了按钮自动跟着变),
 * 标签从 `PANEL_LABEL` 取 —— 不在这里手抄第二份面板清单。
 * `tests/WS-FND-166` 会逐条断言:「每个 `PANEL_KEYS` 里的面板都有触屏按钮」。
 *
 * ## 分层
 *
 * ```
 * ui/panel_keys.ts    面板清单 + 人读名字(唯一一处)
 * ui/touch_bar.ts     布局(纯)+ 命中(纯)+ DOM 层(构造不碰 document)
 * main.ts             接线:点「攻」→ attackNearest;点面板 → boot 的开合
 * ```
 */

import { layoutInventoryPanel, layoutRecipePanel, type PanelRect } from './panel_layout.ts';
import { fitPanelRect } from './panel_layout.ts';
import { inRect } from './panel_hit.ts';
import { PANEL_KEYS, PANEL_LABEL } from './panel_keys.ts';
import { UiPanel } from './state_machine.ts';

/** 按钮 id:「攻」/「关」是两个动作,其余是**打开某个面板** */
export type TouchButtonId = 'attack' | 'close' | `panel:${UiPanel}`;

export interface TouchButton {
  id: TouchButtonId;
  /** 按钮上的短标签(1 个汉字 —— 360px 宽的屏上放得下 7 个按钮) */
  label: string;
  /** 无障碍名(读屏用;也是判据里"这个按钮干什么"的可读证据) */
  aria: string;
  /** 按钮底部的小字名称(可选;`label` 仍是 1 个字,新玩家看不懂单字时靠它) */
  caption?: string;
}

/** 触屏最小可点尺寸(iOS HIG 的 44pt 档位) */
export const TOUCH_BUTTON_SIZE_PX = 44;
/** 按钮间距 */
export const TOUCH_BUTTON_GAP_PX = 4;
/** 按钮条离视口边缘的留白 */
export const TOUCH_BAR_MARGIN_PX = 8;
/** 按钮宽度的**舒适下限**(低于它 ⇒ `comfortable === false`,玩家会按到隔壁) */
export const TOUCH_BUTTON_MIN_W_PX = 32;
/**
 * 按钮宽度的**硬下限**(★ WS-FND-166)。
 *
 * 7 个按钮 × 32 + 间距 = 248px,在 200px 的极窄分屏里放不下 ——
 * 那时若坚持 32,后面的按钮会**从右边界出去**(而命中用同一个矩形 ⇒ 点不到)。
 * 硬下限之下(`< 7×16`)才允许裁剪,并由 `clipped` 如实报出来。
 */
export const TOUCH_BUTTON_HARD_MIN_W_PX = 16;

/**
 * 面板按钮的短标签表(`PANEL_KEYS` 的**每个**面板都要有一个)。
 *
 * 用 `PANEL_LABEL` 的第一个字(`背包`→`背`、`音高`→`音`),于是名字只有一处来源;
 * 表里缺一个 ⇒ 判据会红(`WS-FND-166`,负对照:删掉一项后判据必须转假)。
 */
export function shortLabelOf(panel: UiPanel): string {
  const full = PANEL_LABEL[panel] ?? String(panel);
  return full.slice(0, 1);
}

/** 触屏按钮清单:攻击 + **每个面板**(从 `PANEL_KEYS` 派生,去重)+ 关闭 */
export function touchButtons(): TouchButton[] {
  const seen = new Set<UiPanel>();
  const panels: UiPanel[] = [];
  for (const p of Object.values(PANEL_KEYS)) {
    if (p === UiPanel.NONE || seen.has(p)) continue;
    seen.add(p);
    panels.push(p);
  }
  return [
    { id: 'attack', label: '攻', aria: '攻击', caption: '攻击' },
    ...panels.map((p): TouchButton => ({
      id: `panel:${p}`,
      label: shortLabelOf(p),
      aria: `打开${PANEL_LABEL[p] ?? String(p)}面板`,
      caption: (PANEL_LABEL[p] ?? String(p)).replace(/[((].*$/, ''),
    })),
    { id: 'close', label: '关', aria: '关闭面板', caption: '关闭' },
  ];
}

export interface TouchBarLayout {
  /** 整条(纯容器;按钮都在它里面) */
  bar: PanelRect;
  buttons: { id: TouchButtonId; rect: PanelRect }[];
  /** 实际按钮尺寸(窄屏会缩到 `TOUCH_BUTTON_HARD_MIN_W_PX`) */
  buttonW: number;
  buttonH: number;
  /** 按钮宽 ≥ `TOUCH_BUTTON_MIN_W_PX`(低于它拇指会按到隔壁 —— 如实报,不假装达标) */
  comfortable: boolean;
  /** 连硬下限都放不下 ⇒ 条子被裁(今天只有 < 7×16+留白 的视口会走到) */
  clipped: boolean;
}

/**
 * 按钮条布局。
 *
 * ## 位置为什么是**右上角**
 *
 * `#status` 在左上(条目多、窄屏上很高),`#hint` 在底部(窄屏上会折行成好几行),
 * 右下角是背包面板。右上角是窄屏上唯一一块"没有常驻东西"的地方。
 *
 * ## 为什么宽度是**算出来的**
 *
 * 7 个按钮 × 44 + 间距 = 340 > 320(小屏可用宽)⇒ 必须能缩。
 * `fitPanelRect` 是**全仓唯一的**夹取入口(与各面板同一条口径),
 * 于是"按钮条永远在屏内"与"面板永远在屏内"是同一条判据。
 */
export function layoutTouchBar(
  viewportW: number,
  viewportH: number,
  buttons: readonly TouchButton[] = touchButtons(),
): TouchBarLayout {
  const n = Math.max(1, buttons.length);
  const availW = Math.max(1, viewportW - TOUCH_BAR_MARGIN_PX * 2);
  /* ★ 先算"放得下多宽",再夹进 [硬下限, 44]:极窄分屏里宁可按钮小一点,
     也不许后面的按钮跑到视口外(命中用同一个矩形 ⇒ 那就永远点不到)。 */
  const fitW = Math.floor((availW - TOUCH_BUTTON_GAP_PX * (n - 1)) / n);
  const buttonW = Math.max(
    TOUCH_BUTTON_HARD_MIN_W_PX,
    Math.min(TOUCH_BUTTON_SIZE_PX, fitW),
  );
  const buttonH = TOUCH_BUTTON_SIZE_PX;
  const barW = buttonW * n + TOUCH_BUTTON_GAP_PX * (n - 1);
  const baseH = buttonH;
  const fit = fitPanelRect({
    x: viewportW - barW - TOUCH_BAR_MARGIN_PX,
    y: TOUCH_BAR_MARGIN_PX,
    w: barW,
    h: baseH,
  }, viewportW, viewportH);
  const bar = fit.rect;
  const rects: { id: TouchButtonId; rect: PanelRect }[] = [];
  for (let i = 0; i < buttons.length; i += 1) {
    rects.push({
      id: buttons[i]!.id,
      rect: {
        x: bar.x + i * (buttonW + TOUCH_BUTTON_GAP_PX),
        y: bar.y,
        w: buttonW,
        h: Math.min(buttonH, bar.h),
      },
    });
  }
  return {
    bar,
    buttons: rects,
    buttonW,
    buttonH,
    comfortable: buttonW >= TOUCH_BUTTON_MIN_W_PX,
    clipped: fit.scrollable,
  };
}

/**
 * 横着拿时给打开的面板让位(G105 第 4 步)。
 *
 * 一横排按钮固定在右上角,背包、配方面板打开后标题和分类标签会被它盖住(2026-12-28 568×320 实拍)。
 * 只在横屏且确实相交时改排:挪到面板左右两侧较宽的一边,一排放不下就折成几列。
 * 两侧都放不下时(配方界面的详情框和背包格子几乎占满整个宽度)只留「关」,放在 `avoid` 的右上角,
 * 其余按钮收起:那一角是格子标题行的空处,分类标签从它下面开始。
 * 竖屏、不相交时原样返回。画法与点按判定必须取同一份结果,否则按钮挪了、命中还留在原处。
 */
export function layoutTouchBarClearOf(
  viewportW: number,
  viewportH: number,
  avoid: readonly PanelRect[],
  buttons: readonly TouchButton[] = touchButtons(),
): TouchBarLayout {
  const base = layoutTouchBar(viewportW, viewportH, buttons);
  if (viewportW <= viewportH) return base;
  const b = base.bar;
  /* 逐块判相交:平板上详情框和格子一上一下离得远,按外接矩形判会误以为压住了。 */
  const hit = avoid.filter((r) => b.x < r.x + r.w && b.x + b.w > r.x
    && b.y < r.y + r.h && b.y + b.h > r.y);
  if (hit.length === 0) return base;
  const leftSpace = Math.min(...avoid.map((r) => r.x)) - TOUCH_BAR_MARGIN_PX - TOUCH_BUTTON_GAP_PX;
  const rightSpace = viewportW - Math.max(...avoid.map((r) => r.x + r.w))
    - TOUCH_BAR_MARGIN_PX - TOUCH_BUTTON_GAP_PX;
  const step = TOUCH_BUTTON_SIZE_PX + TOUCH_BUTTON_GAP_PX;
  const cols = Math.min(
    buttons.length,
    Math.floor((Math.max(leftSpace, rightSpace) + TOUCH_BUTTON_GAP_PX) / step),
  );
  const w = cols * step - TOUCH_BUTTON_GAP_PX;
  const h = Math.ceil(buttons.length / cols) * step - TOUCH_BUTTON_GAP_PX;
  if (cols < 1 || h + TOUCH_BAR_MARGIN_PX > viewportH) {
    const close = buttons.find((button) => button.id === 'close');
    if (close === undefined) return base;
    /* 即便此时只有详情与顶栏相交,「关」也放在已为它留白的背包标题。 */
    const corner = avoid.reduce((best, r) => (r.x + r.w > best.x + best.w ? r : best));
    const rect = {
      x: corner.x + corner.w - TOUCH_BUTTON_SIZE_PX,
      y: corner.y,
      w: TOUCH_BUTTON_SIZE_PX,
      h: TOUCH_BUTTON_SIZE_PX,
    };
    return {
      bar: rect,
      buttons: [{ id: close.id, rect }],
      buttonW: TOUCH_BUTTON_SIZE_PX,
      buttonH: TOUCH_BUTTON_SIZE_PX,
      comfortable: true,
      clipped: false,
    };
  }
  const x = rightSpace >= leftSpace ? viewportW - TOUCH_BAR_MARGIN_PX - w : TOUCH_BAR_MARGIN_PX;
  const y = TOUCH_BAR_MARGIN_PX;
  return {
    bar: { x, y, w, h },
    buttons: buttons.map((button, i) => ({
      id: button.id,
      rect: {
        x: x + (i % cols) * step,
        y: y + Math.floor(i / cols) * step,
        w: TOUCH_BUTTON_SIZE_PX,
        h: TOUCH_BUTTON_SIZE_PX,
      },
    })),
    buttonW: TOUCH_BUTTON_SIZE_PX,
    buttonH: TOUCH_BUTTON_SIZE_PX,
    comfortable: true,
    clipped: false,
  };
}

/** 命中了哪个按钮(`null` = 没命中) */
export function hitTouchBar(L: TouchBarLayout, px: number, py: number): TouchButtonId | null {
  for (const b of L.buttons) {
    if (inRect(b.rect, px, py)) return b.id;
  }
  return null;
}

/* ─────────────────────────── DOM 层 ───────────────────────────
   ⚠ 构造**不碰 document**(node 里 import 必须不抛);
   样式内联(与本文件同目录的 `joystick_ui.ts` 同一条纪律:客户端零构建)。 */

const S_LAYER = 'position:absolute;inset:0;z-index:26;pointer-events:none;'
  + 'contain:layout style;-webkit-user-select:none;user-select:none;';

const S_BUTTON_BASE = 'position:absolute;box-sizing:border-box;display:flex;'
  + 'align-items:center;justify-content:center;border-radius:9px;'
  + 'font:13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif;'
  + 'color:#e8eefc;background:rgba(18,24,38,.82);border:1px solid rgba(120,150,210,.34);'
  + 'pointer-events:auto;cursor:pointer;touch-action:none;'
  + '-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;'
  + '-webkit-tap-highlight-color:transparent;';

const S_BUTTON_ACTIVE = 'background:rgba(168,240,200,.24);border-color:rgba(168,240,200,.75);';

/**
 * 按钮条的 DOM 层。
 *
 * **构造不碰 `document`** —— 所有 DOM 访问都在 `mount(el)` 里
 * (理由与 `ui/joystick_ui.ts` 相同:node 里 import 本模块必须不抛)。
 */
export class TouchBar {
  private layer: HTMLDivElement | null = null;
  private els: { id: TouchButtonId; el: HTMLDivElement }[] = [];
  private view: Window | null = null;
  private readonly onPick: (id: TouchButtonId) => void;
  private activePanel: UiPanel = UiPanel.NONE;
  private panelLayoutPending = false;
  private readonly onResize = (): void => { this.relayout(); };
  private readonly buttons: readonly TouchButton[];

  constructor(onPick: (id: TouchButtonId) => void, buttons: readonly TouchButton[] = touchButtons()) {
    this.onPick = onPick;
    this.buttons = buttons;
  }

  get mounted(): boolean {
    return this.layer !== null;
  }

  /** 已经画出几个按钮(自检口径:0 = 手机上一个面板入口都没有) */
  get buttonCount(): number {
    return this.els.length;
  }

  /** 当前视口下的布局(未挂载时 `null`) */
  layoutNow(): TouchBarLayout | null {
    if (this.layer === null) return null;
    return this.layoutFor(this.view?.innerWidth ?? 0, this.view?.innerHeight ?? 0);
  }

  /** 画法与点按判定共用的布局:背包、配方面板开着时给它让位(`layoutTouchBarClearOf`)。 */
  private layoutFor(vw: number, vh: number): TouchBarLayout {
    /* 让位只看面板的左右和顶边,配方面板给 1 行就够。 */
    const avoid = this.activePanel === UiPanel.INVENTORY ? [layoutInventoryPanel(vw, vh).panel]
      : this.activePanel === UiPanel.RECIPE_TREE
        ? [layoutRecipePanel(vw, vh, 1).panel, layoutInventoryPanel(vw, vh, true).panel] : [];
    const layout = layoutTouchBarClearOf(vw, vh, avoid, this.buttons);
    /* 与窄屏配方页的样式一致,主线提示下的旧按钮不再吞点按。 */
    if (this.activePanel === UiPanel.RECIPE_TREE && vw <= 640) {
      const close = layout.buttons.find((b) => b.id === 'close');
      if (close) return { ...layout, bar: close.rect, buttons: [close] };
    }
    return layout;
  }

  mount(el: HTMLElement): void {
    if (this.layer !== null) return;
    if (el === null || el === undefined || typeof el.appendChild !== 'function') return;
    const doc = el.ownerDocument;
    if (doc === null || typeof doc.createElement !== 'function') return;
    this.view = doc.defaultView;

    const layer = doc.createElement('div');
    /* 纯容器:整层不吃指针事件,只有**按钮**吃(不给世界拖动添麻烦) */
    layer.setAttribute('aria-hidden', 'false');
    layer.style.cssText = S_LAYER;
    layer.id = 'touch_bar';

    for (const b of this.buttons) {
      const btn = doc.createElement('div');
      btn.style.cssText = S_BUTTON_BASE;
      btn.textContent = b.label;
      if (b.caption !== undefined && b.caption !== '') {
        /* 小字名称作为子元素贴在按钮底部,不碰 `textContent` 里的单字标签。 */
        const cap = doc.createElement('span');
        cap.textContent = b.caption;
        cap.style.cssText = 'position:absolute;left:0;right:0;bottom:2px;text-align:center;'
          + 'font-size:9px;line-height:1;opacity:.85;pointer-events:none;white-space:nowrap;overflow:hidden;';
        btn.appendChild(cap);
      }
      btn.setAttribute('role', 'button');
      btn.setAttribute('aria-label', b.aria);
      btn.dataset.touchId = b.id;
      /* `pointerdown` 而不是 `click`:手机上有 300ms 的点击延迟,
         而且 `click` 会被长按/拖动吃掉 —— 攻击按钮不能"看运气"。 */
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        // 只让主键或指尖攻击；摇杆占用首指时，第二指的 button 仍为 0。
        if (b.id === 'attack' && ev.button !== 0) return;
        this.onPick(b.id);
      });
      layer.appendChild(btn);
      this.els.push({ id: b.id, el: btn });
    }
    el.appendChild(layer);
    this.layer = layer;
    this.view?.addEventListener('resize', this.onResize);
    this.relayout();
    /* ★ 首帧后再摆一次:mount 时机可能早于容器定尺(实测拿到 0 宽)⇒ 只靠 resize 不会恢复。 */
    const raf = this.view?.requestAnimationFrame;
    if (typeof raf === 'function') raf(() => { this.relayout(); });
    /* 手机旋转 / 地址栏收缩:两者都**不一定**触发 `resize`(iOS 上尤其)。 */
    this.view?.addEventListener('orientationchange', this.onResize);
  }

  /** 命中查询(与 `hitTouchBar` 同一份布局) */
  hitAt(px: number, py: number): TouchButtonId | null {
    const L = this.layoutNow();
    return L === null ? null : hitTouchBar(L, px, py);
  }

  /** 高亮"当前打开的面板"(玩家一眼能看出按哪个会关掉) —— ⚠️ 样式只改颜色(见下面的注释),面板换了再按布局重摆一次 */
  setActivePanel(panel: UiPanel): void {
    if (panel !== this.activePanel) this.panelLayoutPending = true;
    this.activePanel = panel;
    for (const { id, el } of this.els) {
      const on = id === `panel:${panel}`;
      /* ★★ 2026-11-22(w84):**不许**写 `el.style.cssText = …` —— 那会把 `relayout()`
         刚写进去的 `width/height/left/top` **一起抹掉**。实测后果:`main.ts` 开局调一次
         本方法,7 个按钮立刻全缩成 15×15、叠在左上角(手机上按不到,而且 `hitAt()`
         用的是纯函数矩形,与 DOM 已经对不上 ⇒ 点了也没反应)。⇒ 只改**颜色**这两条属性。 */
      el.style.background = on ? 'rgba(168, 240, 200, 0.24)' : 'rgba(18, 24, 38, 0.82)';
      el.style.borderColor = on ? 'rgba(168, 240, 200, 0.75)' : 'rgba(120, 150, 210, 0.34)';
    }
    // 颜色或几何写入中断时,画布下一帧会再次提交同一面板。
    if (this.panelLayoutPending) {
      this.relayout();
      this.panelLayoutPending = false;
    }
  }

  get active(): UiPanel {
    return this.activePanel;
  }

  /** 视口变化 ⇒ 重新摆按钮(与面板同一条 `fitPanelRect` 口径) */
  relayout(): void {
    if (this.layer === null) return;
    const vw = this.view?.innerWidth ?? 0;
    const vh = this.view?.innerHeight ?? 0;
    /* ★★ 2026-11-22(w84):**视口没就绪就别写样式**。
       `relayout()` 是唯一把几何写进 DOM 的地方,而它只有 `resize` 一个重摆触发源;
       若首帧拿到 0 宽的视口,写下去就是 15×15 叠在左上角的**退化布局**,且**不会自己恢复**
       (实测:7 个按钮 rect 全 `[0,0,15,15]`,手机上等于一个都按不到)。
       ⇒ 0 / 非有限一律跳过,等有效视口再摆(`mount()` 里补了一帧 rAF 与 orientationchange)。 */
    if (!Number.isFinite(vw) || !Number.isFinite(vh) || vw <= 0 || vh <= 0) return;
    const L = this.layoutFor(vw, vh);
    for (const { id, el } of this.els) {
      const r = L.buttons.find((button) => button.id === id)?.rect;
      /* 让位布局可能只剩「关」:没排到的钮藏起来。用 visibility,不动 cssText 里的 display。 */
      el.style.visibility = r === undefined ? 'hidden' : 'visible';
      if (r === undefined) continue;
      el.style.width = `${r.w}px`;
      el.style.height = `${r.h}px`;
      el.style.left = `${r.x}px`;
      el.style.top = `${r.y}px`;
    }
  }

  dispose(): void {
    this.view?.removeEventListener('resize', this.onResize);
    const layer = this.layer;
    if (layer !== null) {
      if (typeof layer.remove === 'function') layer.remove();
      else layer.parentElement?.removeChild(layer);
    }
    this.layer = null;
    this.els = [];
    this.view = null;
  }
}

/** 工厂(与 `boot()` / `createSession()` / `createJoystickUI()` 同形) */
export function createTouchBar(
  onPick: (id: TouchButtonId) => void,
  buttons: readonly TouchButton[] = touchButtons(),
): TouchBar {
  return new TouchBar(onPick, buttons);
}

/** 面板按钮 id 的构造/解析(唯一一处:`panel:${UiPanel}`) */
export function panelButtonId(panel: UiPanel): TouchButtonId {
  return `panel:${panel}`;
}

/** 从按钮 id 取回面板(不是面板按钮 ⇒ `null`) */
export function panelOfButtonId(id: TouchButtonId): UiPanel | null {
  if (!id.startsWith('panel:')) return null;
  const p = id.slice('panel:'.length) as UiPanel;
  return Object.values(UiPanel).includes(p) ? p : null;
}
